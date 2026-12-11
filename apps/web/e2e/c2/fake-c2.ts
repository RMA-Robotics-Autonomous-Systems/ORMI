import type { Page, Request, Route } from "@playwright/test";

/**
 * An in-memory C2 for the end-to-end suite.
 *
 * The C2 plugin talks to Mission Control over REST only
 * (`plugins/ormi-c2-control/src/datasource/rest.ts`), on two base URLs: the
 * command service (`missionControlUrl`, `:5001`) and the map/mission database
 * (`dbUrl`, `:5000`). Both are routed here through `page.route`, so the browser
 * never opens a socket to a C2. The hosts are under `.invalid`, which never
 * resolves, so a request that somehow escaped the route still could not reach
 * a real C2 (or a robot linked to one).
 *
 * Every request is recorded. A request to a path this fake does not implement
 * is answered with a 501 AND recorded in {@link FakeC2.unhandled}; the specs
 * assert that list is empty, so an unmocked call fails the test by name
 * instead of degrading quietly.
 *
 * It answers the C2 contract of MAF #63, #168 and #182, as the C2 db server
 * (`fog/command-control/src/backend/mongodb-server/mongodb-server.js`) and the
 * C2 node's REST handler (`c2_ros2_rest_api`, `MissionHandler.cpp` and
 * `init_mission_body.hpp`) implement it, error codes and bodies included:
 *  - both services want the token on every request, reads included; only
 *    `:5000 GET /health` is open. A request without it is a 401, recorded in
 *    {@link FakeC2.unauthorized};
 *  - `:5000` errors are `{"error":{"code","message"}}`, `:5001` errors are
 *    `{"status":"error","code","message"}`, and both services answer some
 *    successes with plain text, as the real ones do;
 *  - mission ids are UUIDs, and `initialize` takes exactly `action`,
 *    `mission_id`, `graph_ref` and `vehicles`.
 */

/** Base URL of the fake command service (`missionControlUrl`). */
export const FAKE_MISSION_CONTROL_URL = "http://c2-e2e.invalid:5001";
/** Base URL of the fake database service (`dbUrl`). */
export const FAKE_DB_URL = "http://c2-e2e.invalid:5000";
/** A token that is obviously not a credential. */
export const FAKE_C2_TOKEN = "e2e-fake-token-not-a-secret";

/** A GeoJSON position, `[lng, lat]`. */
export type Position = [number, number];

/** A stored MapDB feature, as the C2 returns it. */
export interface FakeFeature {
	type: "Feature";
	properties: {
		feature_id: string;
		name: string;
		feature_type: string;
		[key: string]: unknown;
	};
	geometry: { type: string; coordinates: unknown };
}

/** One recorded request. */
export interface RecordedRequest {
	method: string;
	/** Path relative to the service, query included. */
	path: string;
	/** `command` (`:5001`) or `db` (`:5000`). */
	service: "command" | "db";
	/** Parsed JSON body, or the raw text, or null. */
	body: unknown;
	headers: Record<string, string>;
}

/** A request the fake answers with an error instead of serving it. */
interface InjectedFailure {
	method: string;
	path: string | RegExp;
	status: number;
	message: string;
}

/** What the fake holds for one map. */
interface FakeMap {
	name: string;
	/** Its collection slug; two names that fold to one slug clash. */
	collection: string;
	crs: string;
	features: FakeFeature[];
}

const CORS_HEADERS = {
	"access-control-allow-origin": "*",
	"access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
	"access-control-allow-headers": "Content-Type, Authorization, X-C2-Token",
	"access-control-max-age": "600",
};

/**
 * One answer of the fake: a JSON body, or a string sent as plain text (the
 * real services answer several successes with text, which the plugin reads).
 */
interface Answer {
	status: number;
	body: unknown;
}

/** The nil UUID, which both C2 services refuse as a mission id. */
const NIL_UUID = "00000000-0000-0000-0000-000000000000";
/** A canonical 8-4-4-4-12 UUID. */
const UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * A document id `POST /missions` accepts: a mission UUID, or its `:graph` /
 * `:assets` sibling. The real db server accepts any `:<suffix>`; the fake
 * takes only the two the plugin writes, so a stray suffix fails a spec.
 */
const DOCUMENT_ID_RE =
	/^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(:graph|:assets)?$/i;

/** Whether `id` is a mission UUID that is not the nil one. */
function isMissionUuid(id: unknown): id is string {
	return (
		typeof id === "string" &&
		UUID_RE.test(id) &&
		id.toLowerCase() !== NIL_UUID
	);
}

/** Whether `id` is a document id `POST /missions` stores. */
function isDocumentId(id: unknown): id is string {
	if (typeof id !== "string") return false;
	const match = DOCUMENT_ID_RE.exec(id);
	return match !== null && isMissionUuid(match[1]);
}

/** The db server's collection slug for a map name (`collectionForName`). */
function collectionForName(name: string): string {
	return `map_${name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9_]+/g, "_")
		.replace(/^_+|_+$/g, "")}`;
}

/** Whether a body carries a key the db server's operator guard refuses. */
function hasOperatorKeys(value: unknown, depth = 0): boolean {
	if (depth > 12 || value === null || typeof value !== "object") return false;
	if (Array.isArray(value))
		return value.some((v) => hasOperatorKeys(v, depth + 1));
	for (const [key, child] of Object.entries(value)) {
		if (key.startsWith("$") || key.includes(".")) return true;
		if (hasOperatorKeys(child, depth + 1)) return true;
	}
	return false;
}

/** Whether `value` is a plain JSON object. */
function isObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A `:5000` error answer: `{"error":{"code","message"}}`. */
function dbError(status: number, code: string, message: string): Answer {
	return { status, body: { error: { code, message } } };
}

/** A `:5001` error answer: `{"status":"error","code","message"}`. */
function commandError(status: number, code: string, message: string): Answer {
	return { status, body: { status: "error", code, message } };
}

/** The `:5000` refusal of a body carrying `$` or `.` keys. */
const BAD_KEYS = dbError(
	400,
	"INVALID_BODY",
	'field names must not start with "$" or contain "."',
);

/**
 * The token a request presents: `X-C2-Token` first, else a bearer
 * `Authorization`, as both services read it.
 */
function presentedToken(headers: Record<string, string>): string {
	const header = headers["x-c2-token"];
	if (header) return header.trim();
	const auth = headers["authorization"] ?? "";
	return auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
}

/** Bounds of a set of positions, in the C2's registry shape. */
function boundsOf(features: FakeFeature[]) {
	const positions: Position[] = [];
	const walk = (value: unknown) => {
		if (
			Array.isArray(value) &&
			typeof value[0] === "number" &&
			typeof value[1] === "number"
		) {
			positions.push([value[0], value[1]]);
			return;
		}
		if (Array.isArray(value)) value.forEach(walk);
	};
	for (const f of features) walk(f.geometry.coordinates);
	if (positions.length === 0) return undefined;
	return {
		minLon: Math.min(...positions.map((p) => p[0])),
		minLat: Math.min(...positions.map((p) => p[1])),
		maxLon: Math.max(...positions.map((p) => p[0])),
		maxLat: Math.max(...positions.map((p) => p[1])),
	};
}

/**
 * The fake C2: an in-memory map store plus a request log.
 */
export class FakeC2 {
	/** Every request the page sent to either C2 service, in order. */
	readonly requests: RecordedRequest[] = [];
	/** Requests to paths this fake does not implement. Must stay empty. */
	readonly unhandled: RecordedRequest[] = [];
	/** Requests refused for a missing or wrong token. Must stay empty. */
	readonly unauthorized: RecordedRequest[] = [];
	/**
	 * The mission last accepted by `initialize`: the C2 node's fallback target
	 * for a `change_status` that names none.
	 */
	private initializedMissionId: string | null = null;
	private readonly maps = new Map<string, FakeMap>();
	/**
	 * The `missions` collection: missions and their `:graph` / `:assets`
	 * sibling documents, keyed by `mission_id`, in insertion order.
	 */
	private readonly missions = new Map<string, Record<string, unknown>>();
	private readonly failures: InjectedFailure[] = [];

	/**
	 * Add a map and its features.
	 * @param name - Map name.
	 * @param features - Features stored on it (deep-copied).
	 */
	seedMap(name: string, features: FakeFeature[]): void {
		this.maps.set(name, {
			name,
			collection: collectionForName(name),
			crs: "EPSG:4326",
			features: structuredClone(features),
		});
	}

	/**
	 * Store a document in the `missions` collection (a mission, or its
	 * `:graph` / `:assets` sibling), as `POST /missions` would.
	 * @param doc - The document (deep-copied); `mission_id` is its key and
	 *   must be one `POST /missions` accepts (a UUID, or `<uuid>:graph` /
	 *   `<uuid>:assets`).
	 * @throws When the id is one the C2 would refuse, so a fixture cannot
	 *   hold a document the real C2 never could.
	 */
	seedMissionDocument(doc: Record<string, unknown>): void {
		if (!isDocumentId(doc.mission_id))
			throw new Error(
				`seedMissionDocument: the C2 refuses the mission_id ${JSON.stringify(doc.mission_id)}; use a UUID, or <uuid>:graph / <uuid>:assets`,
			);
		this.missions.set(doc.mission_id, structuredClone(doc));
	}

	/**
	 * A document of the `missions` collection, as the fake holds it now.
	 * @param missionId - Its `mission_id` (`"<id>:graph"` for a graph).
	 * @returns The document, or undefined.
	 */
	missionDocument(missionId: string): Record<string, unknown> | undefined {
		return this.missions.get(missionId);
	}

	/**
	 * A stored feature, as the fake holds it now.
	 * @param mapName - Map name.
	 * @param featureId - The feature's `feature_id`.
	 * @returns The feature, or undefined.
	 */
	feature(mapName: string, featureId: string): FakeFeature | undefined {
		return this.maps
			.get(mapName)
			?.features.find((f) => f.properties.feature_id === featureId);
	}

	/**
	 * The recorded requests whose method and path match.
	 * @param method - HTTP method.
	 * @param path - A path prefix or a regular expression.
	 * @returns Matching requests, in order.
	 */
	requestsTo(method: string, path: string | RegExp): RecordedRequest[] {
		return this.requests.filter(
			(r) =>
				r.method === method &&
				(typeof path === "string"
					? r.path.startsWith(path)
					: path.test(r.path)),
		);
	}

	/**
	 * Make the next request that matches fail once: it is recorded, answered
	 * with an error, and changes nothing in the store. Later matching
	 * requests are served normally.
	 *
	 * @param method - HTTP method.
	 * @param path - A path prefix or a regular expression.
	 * @param options - The status (500) and the error message to answer with.
	 */
	failNext(
		method: string,
		path: string | RegExp,
		options: { status?: number; message?: string } = {},
	): void {
		this.failures.push({
			method,
			path,
			status: options.status ?? 500,
			message: options.message ?? "Injected failure",
		});
	}

	/**
	 * Route both C2 services of a page to this fake.
	 * @param page - The page under test.
	 */
	async install(page: Page): Promise<void> {
		await page.route(`${FAKE_DB_URL}/**`, (route, request) =>
			this.handle(route, request, "db"),
		);
		await page.route(`${FAKE_MISSION_CONTROL_URL}/**`, (route, request) =>
			this.handle(route, request, "command"),
		);
	}

	private async handle(
		route: Route,
		request: Request,
		service: "command" | "db",
	): Promise<void> {
		const method = request.method();
		if (method === "OPTIONS") {
			await route.fulfill({ status: 204, headers: CORS_HEADERS });
			return;
		}
		const url = new URL(request.url());
		const path = `${url.pathname}${url.search}`;
		const text = request.postData();
		let body: unknown = text ?? null;
		if (text) {
			try {
				body = JSON.parse(text);
			} catch {
				/* keep the raw text */
			}
		}
		// `allHeaders`, not `headers`: the latter leaves out headers Chromium
		// treats as security-related, and the token is what is checked here.
		const headers = await request.allHeaders();
		const recorded: RecordedRequest = {
			method,
			path,
			service,
			body,
			headers,
		};
		this.requests.push(recorded);

		const failure = this.failures.findIndex(
			(f) =>
				f.method === method &&
				(typeof f.path === "string"
					? path.startsWith(f.path)
					: f.path.test(path)),
		);
		if (failure !== -1) {
			const [injected] = this.failures.splice(failure, 1);
			await this.reply(route, {
				status: injected!.status,
				body: {
					error: { code: "E2E_INJECTED", message: injected!.message },
				},
			});
			return;
		}

		// Both services check the token before routing, as the real ones do.
		const open =
			service === "db" && method === "GET" && url.pathname === "/health";
		if (!open && presentedToken(headers) !== FAKE_C2_TOKEN) {
			this.unauthorized.push(recorded);
			const message =
				"Missing or invalid API token. Send X-C2-Token: <token> (or Authorization: Bearer <token>).";
			await this.reply(
				route,
				service === "db"
					? dbError(401, "UNAUTHORIZED", message)
					: commandError(401, "UNAUTHORIZED", message),
			);
			return;
		}

		const answer =
			service === "db"
				? this.answerDb(method, url, body)
				: this.answerCommand(method, url.pathname, body);
		if (!answer) {
			this.unhandled.push(recorded);
			await this.reply(route, {
				status: 501,
				body: {
					error: {
						code: "E2E_UNMOCKED",
						message: `The e2e fake C2 does not implement ${method} ${path}`,
					},
				},
			});
			return;
		}
		await this.reply(route, answer);
	}

	/** Send an answer: a string as plain text, anything else as JSON. */
	private async reply(route: Route, answer: Answer): Promise<void> {
		const isText = typeof answer.body === "string";
		await route.fulfill({
			status: answer.status,
			headers: {
				...CORS_HEADERS,
				"content-type": isText
					? "text/plain; charset=utf-8"
					: "application/json",
			},
			body: isText
				? (answer.body as string)
				: JSON.stringify(answer.body),
		});
	}

	/** A map's registry row, as `GET /maps` lists it. */
	private registryRow(map: FakeMap) {
		return {
			name: map.name,
			collection: map.collection,
			crs: map.crs,
			bounds: boundsOf(map.features) ?? null,
			feature_count: map.features.length,
		};
	}

	/**
	 * The `:5000` routes the map and its neighbours call.
	 * @returns The response, or undefined for an unimplemented route.
	 */
	private answerDb(
		method: string,
		url: URL,
		body: unknown,
	): Answer | undefined {
		const { pathname } = url;
		const parts = pathname
			.split("/")
			.filter(Boolean)
			.map(decodeURIComponent);

		if (method === "GET" && pathname === "/health") {
			return { status: 200, body: { status: "ok" } };
		}
		if (method === "GET" && pathname === "/maps") {
			return {
				status: 200,
				body: {
					maps: [...this.maps.values()].map((m) =>
						this.registryRow(m),
					),
				},
			};
		}
		if (method === "POST" && pathname === "/maps") {
			return this.createMap(body);
		}
		if (
			parts[0] === "maps" &&
			parts.length >= 3 &&
			parts[2] === "features"
		) {
			const map = this.maps.get(parts[1] ?? "");
			if (!map)
				return {
					status: 404,
					// The db server's map routes still answer this legacy shape.
					body: { error: "map not found" },
				};
			if (method === "GET" && parts.length === 3) {
				return {
					status: 200,
					body: {
						type: "FeatureCollection",
						features: structuredClone(map.features),
					},
				};
			}
			if (method === "POST" && parts.length === 3) {
				return this.addFeatures(map, body);
			}
			const featureId = parts[3];
			if (method === "PUT" && parts.length === 4 && featureId) {
				if (hasOperatorKeys(body)) return BAD_KEYS;
				const input = isObject(body) ? body : {};
				// The path names the feature: the db server pins it over the body.
				const feature = structuredClone({
					...input,
					properties: {
						...(isObject(input.properties) ? input.properties : {}),
						feature_id: featureId,
					},
				}) as unknown as FakeFeature;
				const at = map.features.findIndex(
					(f) => f.properties.feature_id === featureId,
				);
				if (at >= 0) map.features[at] = feature;
				else map.features.push(feature);
				return {
					status: 200,
					body: {
						matched: at >= 0 ? 1 : 0,
						feature,
						map: this.registryRow(map),
					},
				};
			}
			if (method === "DELETE" && parts.length === 4 && featureId) {
				const before = map.features.length;
				map.features = map.features.filter(
					(f) => f.properties.feature_id !== featureId,
				);
				if (map.features.length === before)
					return dbError(
						404,
						"FEATURE_NOT_FOUND",
						`no feature '${featureId}' in map '${map.name}'`,
					);
				return {
					status: 200,
					body: { deleted: 1, map: this.registryRow(map) },
				};
			}
		}
		if (parts[0] === "missions") {
			if (method === "GET" && parts.length === 1) {
				// Every document of the collection, siblings included: the db
				// server's `Mission.find({})` filters nothing, and the plugin
				// drops the `:graph` / `:assets` rows itself.
				return {
					status: 200,
					body: [...this.missions.values()].map((doc) =>
						structuredClone(doc),
					),
				};
			}
			if (method === "GET" && parts.length === 2 && parts[1]) {
				// The decoded id must match exactly: `<uuid>:graph` arrives
				// with its colon raw or as %3A, and both decode to the key.
				const doc = this.missions.get(parts[1]);
				if (!doc)
					return dbError(
						404,
						"MISSION_NOT_FOUND",
						`no mission with mission_id '${parts[1]}'`,
					);
				return { status: 200, body: structuredClone(doc) };
			}
			if (method === "POST" && parts.length === 1) {
				return this.saveMission(body);
			}
			if (method === "DELETE" && parts.length === 2 && parts[1]) {
				if (!this.missions.delete(parts[1]))
					return dbError(
						404,
						"MISSION_NOT_FOUND",
						`no mission with mission_id '${parts[1]}'`,
					);
				return { status: 200, body: "Mission deleted successfully!" };
			}
			if (
				method === "GET" &&
				parts.length === 3 &&
				parts[2] === "contacts"
			) {
				return { status: 200, body: [] };
			}
		}
		if (method === "GET" && pathname === "/Vehicles") {
			return { status: 200, body: [] };
		}
		if (method === "GET" && pathname === "/planner/status") {
			return {
				status: 200,
				body: { loaded_map: null, mode: "idle", has_graph: false },
			};
		}
		if (method === "GET" && pathname === "/planner/graph") {
			return {
				status: 200,
				body: { type: "FeatureCollection", features: [] },
			};
		}
		return undefined;
	}

	/** `POST /missions`: store a mission or one of its siblings. */
	private saveMission(body: unknown): Answer {
		if (!isObject(body))
			return dbError(400, "INVALID_BODY", "mission object required");
		const id = body.mission_id;
		if (typeof id !== "string" || id.trim().length === 0)
			return dbError(
				400,
				"INVALID_MISSION_ID",
				"mission_id must be a non-empty string",
			);
		if (!isDocumentId(id))
			return dbError(
				400,
				"INVALID_MISSION_ID",
				'mission_id must be a non-nil UUID (8-4-4-4-12), optionally followed by ":graph" or ":assets" for a mission\'s companion documents',
			);
		if (hasOperatorKeys(body)) return BAD_KEYS;
		const doc = structuredClone(body);
		delete doc._id;
		delete doc.__v;
		// Replace, never merge: the stored document is what was sent.
		this.missions.set(id, doc);
		return { status: 200, body: "Mission saved successfully!" };
	}

	/** `POST /maps`: register an empty map. */
	private createMap(body: unknown): Answer {
		const rawName = isObject(body) ? body.name : undefined;
		if (rawName !== undefined && typeof rawName !== "string")
			return { status: 400, body: { error: "name must be a string" } };
		const name = (rawName ?? "").trim();
		if (!name) return { status: 400, body: { error: "name required" } };
		if (this.maps.has(name))
			return { status: 409, body: { error: "map already exists" } };
		const collection = collectionForName(name);
		const clash = [...this.maps.values()].find(
			(m) => m.collection === collection,
		);
		if (clash)
			return dbError(
				409,
				"MAP_COLLECTION_EXISTS",
				`map '${clash.name}' already uses collection '${collection}'`,
			);
		if (hasOperatorKeys(body)) return BAD_KEYS;
		const crs =
			isObject(body) && typeof body.crs === "string"
				? body.crs
				: "epsg:4326";
		const map: FakeMap = { name, collection, crs, features: [] };
		this.maps.set(name, map);
		return { status: 201, body: this.registryRow(map) };
	}

	/**
	 * `POST /maps/:name/features`: one feature, or `{ features: [...] }`.
	 * A `feature_id` already on the map, or repeated in the batch, refuses
	 * the whole write.
	 */
	private addFeatures(map: FakeMap, body: unknown): Answer {
		if (hasOperatorKeys(body)) return BAD_KEYS;
		const raw =
			isObject(body) && Array.isArray(body.features)
				? (body.features as unknown[])
				: [body];
		const docs = raw.map((input) => {
			const feature = structuredClone(
				isObject(input) ? input : {},
			) as unknown as FakeFeature;
			feature.properties = {
				...(isObject(feature.properties) ? feature.properties : {}),
				feature_id:
					typeof feature.properties?.feature_id === "string" &&
					feature.properties.feature_id
						? feature.properties.feature_id
						: crypto.randomUUID(),
			} as FakeFeature["properties"];
			return feature;
		});
		const ids = docs.map((d) => d.properties.feature_id);
		const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
		const dup =
			repeated ??
			ids.find((id) =>
				map.features.some((f) => f.properties.feature_id === id),
			);
		if (dup !== undefined)
			return dbError(
				409,
				"DUPLICATE_FEATURE_ID",
				`feature_id '${dup}' already exists in map '${map.name}'`,
			);
		map.features.push(...docs);
		return {
			status: 201,
			body: { inserted: docs, map: this.registryRow(map) },
		};
	}

	/**
	 * The `:5001` command route, `POST /mission_control`, as the C2 node's
	 * `MissionHandler` answers it. Nothing reaches a robot: an accepted
	 * command only answers the node's success text.
	 * @returns The response, or undefined for an unimplemented route.
	 */
	private answerCommand(
		method: string,
		pathname: string,
		body: unknown,
	): Answer | undefined {
		if (method !== "POST" || pathname !== "/mission_control")
			return undefined;
		// No body, or one that is not JSON: `extract_json` rejects it.
		if (body === null || typeof body === "string")
			return commandError(
				400,
				"INVALID_JSON",
				"request body is not valid JSON",
			);
		if (!isObject(body) || typeof body.action !== "string")
			return commandError(
				400,
				"MISSING_FIELD",
				"'action' is required and must be a string ('initialize' or 'change_status')",
			);
		if (body.action === "initialize") return this.initialize(body);
		if (body.action === "change_status") return this.changeStatus(body);
		return commandError(
			400,
			"UNKNOWN_ACTION",
			"action must be 'initialize' or 'change_status'",
		);
	}

	/**
	 * `initialize`: exactly `{action, mission_id, graph_ref, vehicles}`, in
	 * the order and with the codes of `init_mission_body.hpp`. The fake also
	 * wants `graph_ref` to be the mission's own `<mission_id>:graph`, which
	 * the node does not check but the planner reads it by.
	 */
	private initialize(body: Record<string, unknown>): Answer {
		const known = new Set([
			"action",
			"mission_id",
			"graph_ref",
			"vehicles",
		]);
		const unknown = Object.keys(body).find((key) => !known.has(key));
		if (unknown !== undefined)
			return commandError(
				400,
				"UNKNOWN_FIELD",
				`'${unknown}' is not a field of initialize (it takes mission_id, graph_ref and vehicles)`,
			);
		const missionId = body.mission_id;
		if (typeof missionId !== "string")
			return commandError(
				400,
				"MISSING_FIELD",
				"'mission_id' is required and must be a string (a UUID)",
			);
		if (!UUID_RE.test(missionId))
			return commandError(
				400,
				"INVALID_MISSION_ID",
				"'mission_id' is not a UUID (expected 8-4-4-4-12)",
			);
		if (missionId.toLowerCase() === NIL_UUID)
			return commandError(
				400,
				"INVALID_MISSION_ID",
				"'mission_id' is the nil UUID, which addresses no mission",
			);
		const graphRef = body.graph_ref;
		if (typeof graphRef !== "string" || graphRef.trim().length === 0)
			return commandError(
				400,
				"GRAPH_NOT_READY",
				"this mission has no behaviour graph ('graph_ref' is missing or empty)",
			);
		if (graphRef !== `${missionId}:graph`)
			return commandError(
				400,
				"E2E_GRAPH_REF_MISMATCH",
				`graph_ref '${graphRef}' is not '${missionId}:graph'`,
			);
		const vehicles = body.vehicles;
		if (!Array.isArray(vehicles))
			return commandError(
				400,
				"MISSING_FIELD",
				"'vehicles' is required and must be an array of agent ids",
			);
		const seen = new Set<string>();
		for (const vehicle of vehicles) {
			if (typeof vehicle !== "string" || !UUID_RE.test(vehicle))
				return commandError(
					400,
					"INVALID_VEHICLES",
					"'vehicles' must hold agent ids (UUID strings) only",
				);
			if (seen.has(vehicle))
				return commandError(
					400,
					"INVALID_VEHICLES",
					`'vehicles' names ${vehicle} twice`,
				);
			seen.add(vehicle);
		}
		this.initializedMissionId = missionId;
		return { status: 200, body: "Mission initialized successfully!" };
	}

	/** `change_status`, with the node's fallback to the last initialized mission. */
	private changeStatus(body: Record<string, unknown>): Answer {
		const state = body.requested_state;
		if (typeof state !== "number" || !Number.isInteger(state))
			return commandError(
				400,
				"MISSING_FIELD",
				"'requested_state' is required and must be an integer in [0,5] (0 INIT, 1 APPROVE, 2 START, 3 PAUSE, 4 STOP, 5 DELETE)",
			);
		let missionId = "";
		if (body.mission_id !== undefined && body.mission_id !== null) {
			if (typeof body.mission_id !== "string")
				return commandError(
					400,
					"INVALID_MISSION_ID",
					"'mission_id' must be a UUID string when present",
				);
			missionId = body.mission_id;
		}
		if (state < 0 || state > 5)
			return commandError(
				400,
				"INVALID_REQUESTED_STATE",
				"requested_state must be an integer in [0,5] (0 INIT, 1 APPROVE, 2 START, 3 PAUSE, 4 STOP, 5 DELETE)",
			);
		if (missionId && !isMissionUuid(missionId))
			return commandError(
				400,
				"INVALID_MISSION_ID",
				"mission_id is not a UUID (expected 8-4-4-4-12)",
			);
		if (!missionId && !this.initializedMissionId)
			return commandError(
				409,
				"NO_TARGET_MISSION",
				"no mission_id was supplied and no mission has been initialized through this node; the command was NOT sent",
			);
		return { status: 200, body: "Mission status change requested" };
	}
}
