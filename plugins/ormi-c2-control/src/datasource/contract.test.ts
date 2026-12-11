import { afterEach, describe, expect, it } from "bun:test";
import type { RemoteCallDefinition } from "@workspace/ormi-core/datasources";

import { C2ControlSettings } from "../types/c2-types";
import {
	C2Call,
	findUnsafeMongoKey,
	isAcceptedDocumentId,
	isAcceptedMissionId,
	isRejectedMissionId,
	requiresC2Auth,
} from "./remote-calls";
import {
	C2ErrorCode,
	c2ResultCode,
	extractErrorCode,
	interpretC2Response,
	storedDocumentOf,
} from "./response";
import { executeC2Call } from "./rest";

/**
 * The concrete backend contract (auth fails closed, JSON error codes, request
 * constraints). Old-backend shapes stay covered in `response.test.ts`.
 */

const settings = {
	id: "ds1",
	title: "C2",
	enable: true,
	missionControlUrl: "http://c2:5001",
	dbUrl: "http://c2:5000",
	missionControlToken: "tok",
} as C2ControlSettings;
const def = (name: string) =>
	({ name, datasource_id: "ds1" }) as RemoteCallDefinition;

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});
function stub(status = 200, body = "ok") {
	const calls: { url: string; init: RequestInit }[] = [];
	globalThis.fetch = (async (url: string, init: RequestInit) => {
		calls.push({ url, init });
		return new Response(body, { status });
	}) as unknown as typeof fetch;
	return calls;
}

describe("requiresC2Auth", () => {
	it(":5001 needs the token on every request", () => {
		expect(requiresC2Auth("command", "POST")).toBe(true);
		expect(requiresC2Auth("command", "GET")).toBe(true);
	});
	it(":5000 needs it on every request, reads included", () => {
		for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE", undefined]) {
			expect(requiresC2Auth("db", m)).toBe(true);
		}
	});
});

describe("token on the wire", () => {
	it("sends X-C2-Token + Bearer on a :5000 mutation", async () => {
		const calls = stub();
		await executeC2Call(settings, def(C2Call.MissionsDelete), {
			mission_id: "m1",
		}).result;
		const h = calls[0]!.init.headers as Record<string, string>;
		expect(h["X-C2-Token"]).toBe("tok");
		expect(h.Authorization).toBe("Bearer tok");
	});
	it("sends it on every :5000 read: missions, maps, features, feedback, contacts", async () => {
		for (const [name, request] of [
			[C2Call.MissionsList, {}],
			[C2Call.MissionsGet, { mission_id: "m1:graph" }],
			[C2Call.MapsList, {}],
			[C2Call.MapFeaturesList, { name: "RMA" }],
			[C2Call.FeedbackLatest, {}],
			[C2Call.MissionContacts, { mission_id: "m1" }],
			[C2Call.VehiclesList, {}],
		] as const) {
			const calls = stub(200, "[]");
			await executeC2Call(settings, def(name), request).result;
			const h = calls[0]!.init.headers as Record<string, string>;
			expect(h["X-C2-Token"]).toBe("tok");
			expect(h.Authorization).toBe("Bearer tok");
		}
	});
});

describe("error codes — both current shapes", () => {
	it("reads :5001's {status,code,message}", () => {
		expect(
			extractErrorCode({
				status: "error",
				code: "NO_TARGET_MISSION",
				message: "x",
			}),
		).toBe("NO_TARGET_MISSION");
	});
	it("reads :5000's {error:{code,message}}", () => {
		expect(
			extractErrorCode({
				error: { code: "MISSION_NOT_FOUND", message: "x" },
			}),
		).toBe("MISSION_NOT_FOUND");
	});
	it("is null for the legacy {error:'text'} and plain text", () => {
		expect(extractErrorCode({ error: "text" })).toBeNull();
		expect(extractErrorCode("text")).toBeNull();
	});
	it("c2ResultCode is null on success", () => {
		expect(c2ResultCode({ success: true, data: { code: "X" } })).toBeNull();
		expect(
			c2ResultCode({
				success: false,
				data: { code: "NO_TARGET_MISSION" },
			}),
		).toBe(C2ErrorCode.NoTargetMission);
	});
});

describe("legible failures", () => {
	it("409 NO_TARGET_MISSION says the command was NOT applied", () => {
		const out = interpretC2Response(409, "Conflict", "", {
			status: "error",
			code: "NO_TARGET_MISSION",
			message: "no mission",
		});
		expect(out.success).toBe(false);
		expect(out.error).toContain("NOT applied");
		expect(out.code).toBe("NO_TARGET_MISSION");
	});
	it("401 UNAUTHORIZED points at the datasource token setting", () => {
		const out = interpretC2Response(401, "Unauthorized", "", {
			status: "error",
			code: "UNAUTHORIZED",
			message: "bad token",
		});
		expect(out.error).toContain("C2 auth token");
	});
	it("503 AUTH_NOT_CONFIGURED points at the SERVER, not the mission", () => {
		const out = interpretC2Response(503, "Unavailable", "", {
			error: { code: "AUTH_NOT_CONFIGURED", message: "x" },
		});
		expect(out.error).toContain("C2 server");
		expect(out.error).not.toContain("mission config");
		expect(out.error).not.toContain("fix the errors");
	});
	it("a bare 503 with no code is NOT reported as an auth problem", () => {
		const out = interpretC2Response(503, "Service Unavailable", "", null);
		expect(out.error).toBe("HTTP 503: Service Unavailable");
	});
	it("a 200 carrying {status:'error'} is a failure", () => {
		const out = interpretC2Response(200, "OK", "", {
			status: "error",
			code: "PUBLISH_FAILED",
			message: "publish failed",
		});
		expect(out.success).toBe(false);
	});
});

describe("request constraints (refused before the fetch)", () => {
	it("rejects the nil UUID and empty ids", () => {
		expect(
			isRejectedMissionId("00000000-0000-0000-0000-000000000000"),
		).toBe(true);
		expect(isRejectedMissionId("")).toBe(true);
		expect(isRejectedMissionId(undefined)).toBe(true);
		expect(isRejectedMissionId("m1")).toBe(false);
	});

	it("an untargeted lifecycle command never reaches the network", async () => {
		const calls = stub();
		const r = await executeC2Call(settings, def(C2Call.MissionStop), {})
			.result;
		expect(r.success).toBe(false);
		expect(calls).toHaveLength(0);
	});

	it("refuses initialize for a mission id that is not a UUID", async () => {
		const calls = stub();
		const r = await executeC2Call(settings, def(C2Call.MissionInit), {
			mission_id: "mission-1700000000000-abc",
			vehicles: ["rover-1"],
		}).result;
		expect(r.error).toContain("no valid id");
		expect(calls).toHaveLength(0);
	});

	it("refuses initialize with no vehicles", async () => {
		const calls = stub();
		for (const vehicles of [[], undefined, [""]]) {
			const r = await executeC2Call(settings, def(C2Call.MissionInit), {
				mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77",
				vehicles,
			}).result;
			expect(r.error).toContain("no vehicles");
		}
		expect(calls).toHaveLength(0);
	});

	it("sends initialize as exactly {action, mission_id, graph_ref, vehicles}", async () => {
		const calls = stub();
		await executeC2Call(settings, def(C2Call.MissionInit), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77",
			vehicles: ["rover-1", "rover-2"],
			// A stray field from a caller never reaches the wire.
			mission_config: { behavior: 0 },
		}).result;
		expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
			action: "initialize",
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77",
			graph_ref: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
			vehicles: ["rover-1", "rover-2"],
		});
	});

	it("refuses a mission save whose id the C2 does not accept", async () => {
		const calls = stub();
		const r = await executeC2Call(settings, def(C2Call.MissionsSave), {
			mission: { mission_id: "m1", name: "x" },
		}).result;
		expect(r.error).toContain('"m1"');
		expect(calls).toHaveLength(0);
		for (const id of [
			"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77",
			"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
			"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:assets",
		]) {
			const ok = await executeC2Call(settings, def(C2Call.MissionsSave), {
				mission: { mission_id: id },
			}).result;
			expect(ok.success).toBe(true);
		}
		expect(
			isAcceptedDocumentId("00000000-0000-0000-0000-000000000000:graph"),
		).toBe(false);
		expect(
			isAcceptedMissionId(
				"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77".toUpperCase(),
			),
		).toBe(true);
	});

	it("finds $-prefixed and dotted keys at any depth", () => {
		expect(findUnsafeMongoKey({ a: { $set: 1 } })).toBe("a.$set");
		expect(findUnsafeMongoKey({ list: [{ "x.y": 1 }] })).toBe(
			"list[0].x.y",
		);
		expect(findUnsafeMongoKey({ _id: "ok", a: [1, 2] })).toBeNull();
	});

	it("refuses a save carrying an injection-shaped key", async () => {
		const calls = stub();
		const r = await executeC2Call(settings, def(C2Call.MissionsSave), {
			mission: {
				mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77",
				$where: "1",
			},
		}).result;
		expect(r.error).toContain("$where");
		expect(calls).toHaveLength(0);
	});
});

describe("map write conflicts (409)", () => {
	it("DUPLICATE_FEATURE_ID names the feature and the map", async () => {
		stub(
			409,
			'{"error":{"code":"DUPLICATE_FEATURE_ID","message":"duplicate feature_id"}}',
		);
		const r = await executeC2Call(settings, def(C2Call.MapFeaturesAdd), {
			name: "RMA",
			feature: { type: "Feature", properties: { feature_id: "wp-7" } },
		}).result;
		expect(r.success).toBe(false);
		expect(r.error).toBe(
			'Not saved. Map "RMA" already has a feature with id "wp-7".',
		);
		expect(c2ResultCode(r)).toBe(C2ErrorCode.DuplicateFeatureId);
	});

	it("MAP_COLLECTION_EXISTS names the map", async () => {
		stub(
			409,
			'{"error":{"code":"MAP_COLLECTION_EXISTS","message":"exists"}}',
		);
		const r = await executeC2Call(settings, def(C2Call.MapsCreate), {
			name: "Zone A",
		}).result;
		expect(r.error).toBe(
			'Map "Zone A" was not created: its name matches an existing map. Choose another name.',
		);
	});

	it("UNKNOWN_FIELD names the refused field", () => {
		const out = interpretC2Response(400, "Bad Request", "", {
			status: "error",
			code: "UNKNOWN_FIELD",
			message: "unknown field",
			field: "mission_config",
		});
		expect(out.error).toContain('"mission_config"');
	});

	it("map feature writes refuse $ and dotted keys before the fetch", async () => {
		const calls = stub();
		for (const name of [C2Call.MapFeaturesAdd, C2Call.MapFeaturesUpdate]) {
			const r = await executeC2Call(settings, def(name), {
				name: "RMA",
				featureId: "f1",
				feature: { properties: { "a.b": 1 } },
			}).result;
			expect(r.error).toContain("properties.a.b");
		}
		expect(calls).toHaveLength(0);
	});
});

describe("single-document read (GET /missions/:mission_id)", () => {
	it("percent-encodes the colon and carries the token", async () => {
		const calls = stub(
			200,
			'{"mission_id":"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph","graph":{}}',
		);
		await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
		}).result;
		expect(calls[0]!.url).toBe(
			"http://c2:5000/missions/3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77%3Agraph",
		);
		expect(calls[0]!.init.method).toBe("GET");
	});

	it("a 200 is the document", async () => {
		stub(
			200,
			'{"mission_id":"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph","graph":{"version":3}}',
		);
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
		}).result;
		const read = storedDocumentOf(r);
		expect(read.kind).toBe("found");
		if (read.kind === "found")
			expect(read.document.mission_id).toBe(
				"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
			);
	});

	it("a 404 MISSION_NOT_FOUND is 'missing', not a failure and not an empty document", async () => {
		stub(404, '{"error":{"code":"MISSION_NOT_FOUND","message":"no"}}');
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
		}).result;
		expect(r.success).toBe(true);
		expect(storedDocumentOf(r)).toEqual({ kind: "missing" });
	});

	it("a 404 with another code is a failure, not 'missing'", async () => {
		stub(404, '{"error":{"code":"ROUTE_NOT_FOUND","message":"no"}}');
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "m1:graph",
		}).result;
		expect(storedDocumentOf(r).kind).toBe("failed");
	});

	it("a non-JSON 404 (a C2 without the route) is a failure", async () => {
		stub(404, "Cannot GET /missions/x");
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
		}).result;
		expect(storedDocumentOf(r).kind).toBe("failed");
	});

	it("a 401 is a failure, never 'missing'", async () => {
		stub(401, '{"error":{"code":"UNAUTHORIZED","message":"no"}}');
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:assets",
		}).result;
		const read = storedDocumentOf(r);
		expect(read.kind).toBe("failed");
		if (read.kind === "failed") expect(read.error).toContain("auth token");
	});

	it("a document under another id is a failure", async () => {
		stub(200, '{"mission_id":"3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77"}');
		const r = await executeC2Call(settings, def(C2Call.MissionsGet), {
			mission_id: "3f2b8c1e-9a4d-4e7f-8b21-6c5d0e9a1b77:graph",
		}).result;
		expect(storedDocumentOf(r).kind).toBe("failed");
	});
});
