import { describe, expect, it } from "bun:test";

import {
	PlannerStateCode,
	missionPlannerState,
	parsePlannerState,
	plannerBelongsToMission,
	plannerMissionId,
	plannerStateFromCode,
	plannerStateSignature,
} from "./planner-state";

/** A `centralized_msgs/msg/PlannerState` as rosbridge delivers it. */
function planner(
	planner_id: string,
	state: number,
	plan_version: number[] = [],
): { planner_id: string; state: number; plan_version: number[] } {
	return { planner_id, state, plan_version };
}

/** A `centralized_msgs/msg/PlannerStates` message. */
function states(...planners: unknown[]): { planners: unknown[] } {
	return { planners };
}

const MISSION = "3f2a9c1e-7b44-4d0a-9e61-0c5d8b2f1a77";
const OTHER = "8d1b0f3c-2a5e-4f9b-b7c2-6e4a9d0c3b15";

describe("plannerStateFromCode", () => {
	it("maps the three declared constants", () => {
		expect(plannerStateFromCode(PlannerStateCode.NONE)).toBe("planning");
		expect(plannerStateFromCode(PlannerStateCode.PLANNED)).toBe("planned");
		expect(plannerStateFromCode(PlannerStateCode.PLAN_FAILED)).toBe(
			"failed",
		);
	});

	it("returns null for any other value, 2 included", () => {
		expect(plannerStateFromCode(2)).toBeNull();
		expect(plannerStateFromCode(4)).toBeNull();
		expect(plannerStateFromCode(255)).toBeNull();
	});
});

describe("parsePlannerState", () => {
	it("returns an empty map for null, a string and a message without planners", () => {
		expect(parsePlannerState(null)).toEqual({});
		expect(parsePlannerState(undefined)).toEqual({});
		expect(parsePlannerState('{"planners":[]}')).toEqual({});
		expect(parsePlannerState({})).toEqual({});
		expect(parsePlannerState({ planners: "nope" })).toEqual({});
	});

	it("returns an empty map for the empty list the planner sends when idle", () => {
		expect(parsePlannerState(states())).toEqual({});
	});

	it("parses every planner with its state and plan version", () => {
		expect(
			parsePlannerState(
				states(
					planner(`${MISSION}:s1:1`, PlannerStateCode.PLANNED, [3]),
					planner(`${MISSION}:s2:2`, PlannerStateCode.NONE),
					planner(`${OTHER}:s1:1`, PlannerStateCode.PLAN_FAILED),
				),
			),
		).toEqual({
			[`${MISSION}:s1:1`]: { state: "planned", planVersion: 3 },
			[`${MISSION}:s2:2`]: { state: "planning", planVersion: null },
			[`${OTHER}:s1:1`]: { state: "failed", planVersion: null },
		});
	});

	it("skips entries without a planner id or with an undeclared state", () => {
		expect(
			parsePlannerState(
				states(
					{ state: PlannerStateCode.PLANNED, plan_version: [] },
					planner("", PlannerStateCode.PLANNED),
					{ planner_id: 42, state: PlannerStateCode.PLANNED },
					planner("a:s:1", 2),
					{ planner_id: "b:s:1", state: "1" },
					null,
					planner("c:s:1", PlannerStateCode.PLANNED, [1]),
				),
			),
		).toEqual({ "c:s:1": { state: "planned", planVersion: 1 } });
	});

	it("does not read the old mission_id field", () => {
		expect(
			parsePlannerState(
				states({
					mission_id: MISSION,
					state: PlannerStateCode.PLANNED,
				}),
			),
		).toEqual({});
	});

	it("reads a malformed plan_version as no version", () => {
		const map = parsePlannerState(
			states(
				{ planner_id: "a", state: 1, plan_version: 3 },
				{ planner_id: "b", state: 1, plan_version: [1.5] },
				{ planner_id: "c", state: 1, plan_version: [1, 2] },
				{ planner_id: "d", state: 1 },
			),
		);
		expect(Object.values(map).map((e) => e.planVersion)).toEqual([
			null,
			null,
			null,
			null,
		]);
	});
});

describe("plannerBelongsToMission", () => {
	it("matches a step planner of the mission", () => {
		expect(plannerBelongsToMission(`${MISSION}:s1:4`, MISSION)).toBe(true);
		expect(plannerBelongsToMission(MISSION, MISSION)).toBe(true);
	});

	it("does not match another mission or a longer id sharing the prefix", () => {
		expect(plannerBelongsToMission(`${OTHER}:s1:4`, MISSION)).toBe(false);
		expect(plannerBelongsToMission("m10:s1:1", "m1")).toBe(false);
	});
});

describe("missionPlannerState", () => {
	const map = parsePlannerState(
		states(
			planner(`${MISSION}:s1:1`, PlannerStateCode.PLANNED, [2]),
			planner(`${MISSION}:s2:2`, PlannerStateCode.NONE),
			planner(`${OTHER}:s1:1`, PlannerStateCode.PLAN_FAILED),
		),
	);

	it("is planning while any of the mission's planners is solving", () => {
		expect(missionPlannerState(map, MISSION)).toBe("planning");
	});

	it("is failed when any of the mission's planners failed", () => {
		expect(missionPlannerState(map, OTHER)).toBe("failed");
		const both = parsePlannerState(
			states(
				planner(`${MISSION}:s1:1`, PlannerStateCode.PLAN_FAILED),
				planner(`${MISSION}:s2:2`, PlannerStateCode.NONE),
			),
		);
		expect(missionPlannerState(both, MISSION)).toBe("failed");
	});

	it("is planned when every planner of the mission has a plan", () => {
		const done = parsePlannerState(
			states(planner(`${MISSION}:s1:1`, PlannerStateCode.PLANNED, [1])),
		);
		expect(missionPlannerState(done, MISSION)).toBe("planned");
	});

	it("is null for a mission without a planner", () => {
		expect(missionPlannerState(map, "unknown")).toBeNull();
		expect(missionPlannerState({}, MISSION)).toBeNull();
	});
});

describe("plannerStateSignature", () => {
	const a = { state: "planned" as const, planVersion: 1 };
	const b = { state: "planning" as const, planVersion: null };

	it("is identical for identical maps regardless of key order", () => {
		expect(plannerStateSignature({ x: a, y: b })).toBe(
			plannerStateSignature({ y: b, x: a }),
		);
	});

	it("differs when a state or a plan version changes", () => {
		const base = plannerStateSignature({ x: a });
		expect(
			plannerStateSignature({ x: { ...a, state: "failed" } }),
		).not.toBe(base);
		expect(plannerStateSignature({ x: { ...a, planVersion: 2 } })).not.toBe(
			base,
		);
	});

	it("differs when a planner is added or removed", () => {
		expect(plannerStateSignature({ x: a })).not.toBe(
			plannerStateSignature({ x: a, y: b }),
		);
	});

	it("is empty for an empty map", () => {
		expect(plannerStateSignature({})).toBe("");
	});
});

describe("plannerMissionId", () => {
	const mission = "3f2b8c1e-9a4d-4e6f-8b21-0c5d7e9f1a2b";

	it("reads the mission uuid off a step planner id", () => {
		expect(plannerMissionId(`${mission}:step-2:0`)).toBe(mission);
		expect(plannerMissionId(mission.toUpperCase())).toBe(mission);
	});

	it("names no mission when the id does not start with a uuid", () => {
		expect(plannerMissionId("planner_1")).toBeNull();
		expect(plannerMissionId("m1:step:0")).toBeNull();
		expect(plannerMissionId("")).toBeNull();
	});
});
