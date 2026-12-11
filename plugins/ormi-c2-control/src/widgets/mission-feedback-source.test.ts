import { describe, expect, it } from "bun:test";

import { MissionStatus } from "../types/c2-types";
import {
	latestFeedback,
	publishNewFeedbackMessages,
} from "./mission-feedback-source";

/** A minimal typed `c2_msgs/msg/MissionFeedback` for `missionId`. */
function feedbackMsg(missionId: string, status = MissionStatus.NONE) {
	return {
		mission_id: { uuid: missionId },
		date: { sec: 1789723200, nanosec: 0 },
		behavior: 0,
		status,
		requested_status: 0,
		issue: [],
		issue_detail: [],
		plan_version: [],
		planner_run_id: [],
		has_status_history: false,
		status_history: [],
		started_at: [],
		ended_at: [],
		tasks: [],
		program: [],
	};
}

/** Build a size-1 buffered sources map from a list of buffer tails. */
function sourcesOf(...buffers: unknown[][]): Map<string, { data: unknown[] }> {
	const map = new Map<string, { data: unknown[] }>();
	buffers.forEach((data, i) => map.set(`topic-${i}`, { data }));
	return map;
}

describe("latestFeedback", () => {
	it("returns null for an empty sources map", () => {
		expect(latestFeedback(new Map())).toBeNull();
	});

	it("returns null when the buffer tail is null/undefined", () => {
		expect(latestFeedback(sourcesOf([null]))).toBeNull();
		expect(latestFeedback(sourcesOf([undefined]))).toBeNull();
	});

	it("parses a typed message", () => {
		const result = latestFeedback(sourcesOf([feedbackMsg("m1")]));
		expect(result?.mission_id).toBe("m1");
		expect(result?.status_history).toBeUndefined();
	});

	it("reads the LAST element of a multi-element buffer", () => {
		const sources = sourcesOf([feedbackMsg("old"), feedbackMsg("new")]);
		expect(latestFeedback(sources)?.mission_id).toBe("new");
	});

	it("returns the last successfully-parsed candidate across sources", () => {
		// First source parses; second carries no id and must not blank the result.
		const sources = sourcesOf(
			[feedbackMsg("ok")],
			[{ ...feedbackMsg("x"), mission_id: { uuid: [] } }],
		);
		expect(latestFeedback(sources)?.mission_id).toBe("ok");
	});

	it("returns null when no source carries a parseable mission id", () => {
		const sources = sourcesOf([{ foo: "bar" }] as unknown[]);
		expect(latestFeedback(sources)).toBeNull();
	});
});

describe("publishNewFeedbackMessages (freshness)", () => {
	it("publishes an IDENTICAL republish, so the store's updatedAt moves", () => {
		const seen = new WeakSet<object>();
		const got: string[] = [];
		const publish = (fb: { mission_id: string }) => got.push(fb.mission_id);
		const msg = () => feedbackMsg("m", 5);

		publishNewFeedbackMessages(sourcesOf([msg()]), seen, publish);
		// Same content, new message (a new buffer array, as the provider makes).
		publishNewFeedbackMessages(sourcesOf([msg()]), seen, publish);
		expect(got).toEqual(["m", "m"]);
	});

	it("does not re-publish when no new message arrived", () => {
		const seen = new WeakSet<object>();
		const got: string[] = [];
		const publish = (fb: { mission_id: string }) => got.push(fb.mission_id);
		const sources = sourcesOf([feedbackMsg("m")]);
		publishNewFeedbackMessages(sources, seen, publish);
		publishNewFeedbackMessages(sources, seen, publish); // a re-render
		expect(got).toEqual(["m"]);
	});

	it("hands over every unseen message of a deeper buffer, in order", () => {
		const seen = new WeakSet<object>();
		const got: string[] = [];
		const publish = (fb: { mission_id: string }) => got.push(fb.mission_id);
		const a = feedbackMsg("a");
		const b = feedbackMsg("b");
		const c = feedbackMsg("c");
		publishNewFeedbackMessages(sourcesOf([a, b]), seen, publish);
		publishNewFeedbackMessages(sourcesOf([a, b, c]), seen, publish);
		expect(got).toEqual(["a", "b", "c"]);
	});

	it("ignores a value that is not a message", () => {
		const seen = new WeakSet<object>();
		const got: string[] = [];
		const publish = (fb: { mission_id: string }) => got.push(fb.mission_id);
		publishNewFeedbackMessages(
			sourcesOf(["text", 42, feedbackMsg("m")]),
			seen,
			publish,
		);
		expect(got).toEqual(["m"]);
	});
});
