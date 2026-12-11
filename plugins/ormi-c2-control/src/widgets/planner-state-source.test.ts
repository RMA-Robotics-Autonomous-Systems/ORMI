import { describe, expect, it } from "bun:test";

import { PlannerStateCode } from "../types/planner-state";
import { latestPlannerState } from "./planner-state-source";

/** A `centralized_msgs/msg/PlannerStates` message as rosbridge delivers it. */
function plannerMsg(
	entries: { planner_id: string; state: number; plan_version?: number[] }[],
): { planners: unknown[] } {
	return {
		planners: entries.map((e) => ({
			plan_version: [],
			mission_id: "m1",
			...e,
		})),
	};
}

/** Build a size-1 buffered sources map from a list of buffer tails. */
function sourcesOf(...buffers: unknown[][]): Map<string, { data: unknown[] }> {
	const map = new Map<string, { data: unknown[] }>();
	buffers.forEach((data, i) => map.set(`topic-${i}`, { data }));
	return map;
}

describe("latestPlannerState", () => {
	it("returns an empty map for an empty sources map", () => {
		expect(latestPlannerState(new Map())).toEqual({});
	});

	it("returns an empty map when the buffer tail is null/undefined", () => {
		expect(latestPlannerState(sourcesOf([null]))).toEqual({});
		expect(latestPlannerState(sourcesOf([undefined]))).toEqual({});
	});

	it("parses the PlannerStates message", () => {
		const sources = sourcesOf([
			plannerMsg([
				{ planner_id: "m1:s1:1", state: PlannerStateCode.PLAN_FAILED },
			]),
		]);
		expect(latestPlannerState(sources)).toEqual({
			"m1:s1:1": { missionId: "m1", state: "failed", planVersion: null },
		});
	});

	it("reads the LAST element of a multi-element buffer", () => {
		const sources = sourcesOf([
			plannerMsg([
				{ planner_id: "m1:s1:1", state: PlannerStateCode.NONE },
			]),
			plannerMsg([
				{
					planner_id: "m1:s1:1",
					state: PlannerStateCode.PLANNED,
					plan_version: [1],
				},
			]),
		]);
		expect(latestPlannerState(sources)).toEqual({
			"m1:s1:1": { missionId: "m1", state: "planned", planVersion: 1 },
		});
	});

	it("keeps the last NON-EMPTY map: garbage never blanks a good map", () => {
		const sources = sourcesOf(
			[
				plannerMsg([
					{ planner_id: "ok:s:1", state: PlannerStateCode.PLANNED },
				]),
			],
			[{ data: "not a PlannerStates" }],
		);
		expect(latestPlannerState(sources)).toEqual({
			"ok:s:1": { missionId: "m1", state: "planned", planVersion: null },
		});
	});

	it("returns an empty map when no source carries a parseable payload", () => {
		expect(latestPlannerState(sourcesOf([{ data: "garbage" }]))).toEqual(
			{},
		);
	});
});
