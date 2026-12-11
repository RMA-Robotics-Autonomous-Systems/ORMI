import { afterEach, describe, expect, it } from "bun:test";

import { PlannerStateCode, parsePlannerState } from "../types/planner-state";
import {
	__resetPlannerStateStore,
	getPlannerState,
	publishPlannerState,
	subscribe,
} from "./planner-state-store";

const MISSION = "3f2a9c1e-7b44-4d0a-9e61-0c5d8b2f1a77";

/** A `centralized_msgs/msg/PlannerStates` message, parsed. */
function published(...planners: [string, number][]) {
	return parsePlannerState({
		planners: planners.map(([planner_id, state]) => ({
			planner_id,
			mission_id: planner_id.split(":")[0],
			state,
			plan_version: [],
		})),
	});
}

afterEach(() => __resetPlannerStateStore());

describe("planner-state store", () => {
	it("reads a mission's state from its step planners", () => {
		publishPlannerState(
			published([`${MISSION}:survey:1`, PlannerStateCode.NONE]),
		);
		expect(getPlannerState(MISSION)).toBe("planning");
		expect(getPlannerState("another-mission")).toBeNull();
		expect(getPlannerState(null)).toBeNull();
	});

	it("drops a mission whose planner left the list", () => {
		publishPlannerState(
			published([`${MISSION}:survey:1`, PlannerStateCode.PLAN_FAILED]),
		);
		expect(getPlannerState(MISSION)).toBe("failed");
		publishPlannerState(published());
		expect(getPlannerState(MISSION)).toBeNull();
	});

	it("notifies only on a content change", () => {
		let calls = 0;
		subscribe(() => calls++);
		const msg = published([`${MISSION}:survey:1`, PlannerStateCode.NONE]);
		publishPlannerState(msg);
		publishPlannerState(
			published([`${MISSION}:survey:1`, PlannerStateCode.NONE]),
		);
		expect(calls).toBe(1);
	});
});
