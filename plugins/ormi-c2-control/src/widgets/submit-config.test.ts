import { describe, expect, it } from "bun:test";

import { MissionBehavior } from "../types/c2-types";
import { missionConfigSignature } from "./control-actions";
import type { MissionDraft } from "./mission-editor-helpers";
import { graphSubmitBlock, planSubmit, submitMessage } from "./submit-config";

/**
 * P0 #1 — Submit used to ship the STORED config while reporting the DRAFT as
 * submitted. These cases pin the precedence that fixes it.
 */

/** A minimal, valid-shaped draft. */
function draft(overrides: Partial<MissionDraft> = {}): MissionDraft {
	return {
		mission_id: "m1",
		name: "Recon",
		behavior: MissionBehavior.NAVIGATE,
		vehicles: ["agent-1"],
		objective: {
			geometries: [
				{
					geometry: {
						geometry_type: "Point",
						coordinates: [[4.39, 50.84]],
					},
				},
			],
		},
		...overrides,
	} as MissionDraft;
}

describe("planSubmit", () => {
	it("ships the operator's live draft, not the stored config", () => {
		const edited = draft({ name: "Recon (edited)" });
		const stored = draft({ name: "Recon" });
		const out = planSubmit({
			missionId: "m1",
			draft: edited,
			dirty: true,
			stored,
		});
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect(out.plan.source).toBe("draft");
		expect(out.plan.config.name).toBe("Recon (edited)");
		expect(out.plan.unsaved).toBe(true);
	});

	it("cleans the draft exactly as the editor's save path does", () => {
		// JSON-Forms materializes `arrival_time: { earliest: "" }`; the C2
		// crashes on a partial time block, so the empty one must be pruned
		// before submitting. The retired `transit` block is dropped outright.
		const withEmptyBlocks = draft({
			objective: { geometries: [], arrival_time: { earliest: "" } },
			transit: { desired_vehicle_constraints: { max_speed: 2 } },
		} as Partial<MissionDraft>);
		const out = planSubmit({
			missionId: "m1",
			draft: withEmptyBlocks,
			dirty: true,
			stored: null,
		});
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect("transit" in out.plan.config).toBe(false);
		expect("arrival_time" in out.plan.config.objective).toBe(false);
	});

	it("produces a config whose signature matches the dirty-gate's", () => {
		// The panel records `missionConfigSignature(submitted)` as
		// `lastSubmittedSig` and compares it against the DRAFT's signature. If
		// cleaning were not idempotent the two would never agree and Submit would
		// stay enabled forever after a submit.
		const d = draft({
			objective: { geometries: [], arrival_time: {} },
		} as Partial<MissionDraft>);
		const out = planSubmit({
			missionId: "m1",
			draft: d,
			dirty: false,
			stored: null,
		});
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect(missionConfigSignature(out.plan.config)).toBe(
			missionConfigSignature(d),
		);
	});

	it("uses the stored config only when no draft is loaded", () => {
		const stored = draft({ name: "Stored" });
		const out = planSubmit({
			missionId: "m1",
			draft: null,
			dirty: false,
			stored,
		});
		expect(out.ok).toBe(true);
		if (!out.ok) return;
		expect(out.plan.source).toBe("stored");
		expect(out.plan.unsaved).toBe(false);
	});

	it("surfaces a fetch failure instead of fabricating a stub (#12)", () => {
		// The old path fell through to `newMissionStub`, which has no geometries,
		// so a backend outage was reported to the operator as "this mission config
		// cannot be submitted — fix the errors below" against a valid mission.
		const out = planSubmit({
			missionId: "m1",
			draft: null,
			dirty: false,
			stored: null,
			listError: "HTTP 503: Service Unavailable",
		});
		expect(out.ok).toBe(false);
		if (out.ok) return;
		expect(out.error).toContain("HTTP 503");
		expect(out.error).toContain("Could not read");
	});

	it("distinguishes a missing mission from a failed fetch", () => {
		const out = planSubmit({
			missionId: "m-404",
			draft: null,
			dirty: false,
			stored: null,
			listError: null,
		});
		expect(out.ok).toBe(false);
		if (out.ok) return;
		expect(out.error).toContain("not saved on the C2");
		expect(out.error).not.toContain("Could not read");
	});

	it("prefers the draft even when the list fetch failed", () => {
		// A draft is self-sufficient; a transport failure we never needed must not
		// block a submit the operator can perfectly well make.
		const out = planSubmit({
			missionId: "m1",
			draft: draft(),
			dirty: true,
			stored: null,
			listError: "HTTP 503",
		});
		expect(out.ok).toBe(true);
	});
});

describe("submitMessage", () => {
	it("says the submitted config is not yet saved", () => {
		const message = submitMessage({
			config: draft(),
			source: "draft",
			unsaved: true,
		});
		expect(message).toContain("unsaved edits");
	});

	it("distinguishes a saved-draft submit from a stored-config submit", () => {
		expect(
			submitMessage({ config: draft(), source: "draft", unsaved: false }),
		).toContain("your current edits");
		expect(
			submitMessage({
				config: draft(),
				source: "stored",
				unsaved: false,
			}),
		).toContain("saved version");
	});
});

describe("graphSubmitBlock refuses a mission whose graph cannot run", () => {
	const withGraph = (extra: Record<string, unknown>) =>
		({ ...draft(), ...extra }) as MissionDraft;

	it("allows a saved graph that compiles", () => {
		expect(
			graphSubmitBlock(
				withGraph({ graph_ref: "m1:graph", graph_compiles: true }),
			),
		).toBeNull();
	});

	it("refuses a mission with no saved graph", () => {
		expect(graphSubmitBlock(draft())).toContain(
			"no behaviour graph to run",
		);
		expect(
			graphSubmitBlock(
				withGraph({ graph_ref: "  ", graph_compiles: true }),
			),
		).toContain("no behaviour graph to run");
	});

	it("refuses a graph that does not compile, or never said", () => {
		for (const graph_compiles of [false, undefined, "true"]) {
			expect(
				graphSubmitBlock(
					withGraph({ graph_ref: "m1:graph", graph_compiles }),
				),
			).toContain("graph editor");
		}
	});

	it("returns only the reason, for the caller to put its outcome in front of", () => {
		// Submit saves first, so a refusal here lands on work that IS on disk.
		// The reason must not claim an outcome of its own; the caller states
		// which of the two happened ("Saved, but not submitted.") and appends
		// this as the next sentence.
		for (const config of [
			draft(),
			withGraph({ graph_ref: "m1:graph", graph_compiles: false }),
		]) {
			const reason = graphSubmitBlock(config)!;
			expect(reason).not.toBeNull();
			expect(reason[0]).toBe(reason[0]!.toUpperCase());
			expect(reason).not.toMatch(/submitted\.|saved\./i);
			expect(reason).not.toContain("—");
		}
	});
});
