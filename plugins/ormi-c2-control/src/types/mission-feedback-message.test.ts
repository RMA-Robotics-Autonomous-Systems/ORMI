import { describe, expect, it } from "bun:test";

import { MissionStatus } from "./c2-types";
import { describeFeedbackIssue } from "./issue-labels";
import { parseMissionFeedbackMessage } from "./mission-feedback-message";
import {
	feedbackSignature,
	parseFeedbackDocument,
	programChainOf,
} from "./mission-feedback";

/**
 * `c2_msgs/msg/MissionFeedback` fixtures built field by field from the `.msg`
 * files, in the shapes the two transports deliver: Foxglove (CDR) hands typed
 * arrays, `bigint` int64 and real NaN; rosbridge (JSON) hands base64 for a
 * `uint8[]`, plain numbers, and `null` where the robot sent NaN.
 */

const MISSION = "8c0f3a8e-1111-4a3b-9c55-0123456789ab";
const MISSION_BYTES = [
	0x8c, 0x0f, 0x3a, 0x8e, 0x11, 0x11, 0x4a, 0x3b, 0x9c, 0x55, 0x01, 0x23,
	0x45, 0x67, 0x89, 0xab,
];
const OTHER = "aaaaaaaa-0000-0000-0000-000000000001";

/** `builtin_interfaces/Time`, whole seconds. */
const at = (sec: number) => ({ sec, nanosec: 0 });
/** `geographic_msgs/GeoPoint`, altitude NaN as the fog sends it. */
const geo = (latitude: number, longitude: number) => ({
	latitude,
	longitude,
	altitude: Number.NaN,
});

/** A `MissionTaskProgress` the robot has not reported on yet. */
function quietTask(vehicle_id: string) {
	return {
		vehicle_id,
		task_id: "",
		has_waypoints: false,
		waypoints: [],
		current_waypoint_index: new BigInt64Array(0),
		state: new Uint8Array(0),
		est: [],
		dispatched_at: [],
		started_at: [],
		ended_at: [],
		eta_end: [],
		last_edge_feedback_at: [],
		position: [],
		speed_mps: Number.NaN,
		distance_to_next_m: Number.NaN,
		remaining_m: Number.NaN,
		progress: Number.NaN,
	};
}

/** A running mission as Foxglove decodes it: two chains, a running task. */
function foxgloveRunning() {
	return {
		mission_id: { uuid: new Uint8Array(MISSION_BYTES) },
		date: at(1789723200),
		behavior: 1,
		status: MissionStatus.STARTED,
		requested_status: 2,
		issue: new Uint8Array([0]),
		issue_detail: [],
		plan_version: new BigInt64Array([3n]),
		planner_run_id: ["run-1"],
		has_status_history: true,
		status_history: [
			{ status: MissionStatus.PLANNED, at: at(1789723100) },
			{ status: MissionStatus.STARTED, at: at(1789723150) },
		],
		started_at: [at(1789723150)],
		ended_at: [],
		tasks: [
			{
				vehicle_id: "es",
				task_id: "t-es",
				has_waypoints: true,
				waypoints: [
					{
						coordinates: geo(50.0, 4.9876),
						orientation: Number.NaN,
						average_speed: 1,
						waypoint_id: "prim-0",
						objective_id: ["obj-0"],
						stop: [false],
						eta: [],
						reached_at: [at(1789723160)],
					},
					{
						coordinates: geo(50.1235, 4.9877),
						orientation: 1.5,
						average_speed: 0.8,
						waypoint_id: "prim-1",
						objective_id: [],
						stop: [true],
						eta: [at(1789723253)],
						reached_at: [],
					},
				],
				current_waypoint_index: new BigInt64Array([1n]),
				state: new Uint8Array([1]),
				est: [at(1789723140)],
				dispatched_at: [at(1789723140)],
				started_at: [at(1789723150)],
				ended_at: [],
				eta_end: [at(1789723253)],
				last_edge_feedback_at: [at(1789723199)],
				position: [geo(50.123456789012, 4.987654321098)],
				speed_mps: 0,
				distance_to_next_m: 4.2,
				remaining_m: 42,
				progress: 1 / 3,
			},
			quietTask("fr"),
		],
		program: [
			{
				chains: [
					{
						chain: 1,
						agents: ["ge"],
						state: 2, // GATED
						step_index: 0,
						step_id: "go",
						steps: [
							{
								step_id: "go",
								kind: 1,
								wait_node: "wait-go",
								mode: 2,
								gate_nodes: ["when", "contact"],
							},
						],
						done_steps: [],
						gate: [
							{
								node_ids: ["when", "contact"],
								wait_node: "wait-go",
								mode: 2,
								waited_s: 12.25,
								conditions: [
									{
										node_id: "when",
										op: "ElapsedSeconds",
										key: "",
										threshold: 30,
										negate: false,
										holds: false,
										value: new Int32Array(0),
									},
									{
										node_id: "contact",
										op: "ContactsFound",
										key: "",
										threshold: 2,
										negate: false,
										holds: false,
										value: new Int32Array([1]),
									},
								],
							},
						],
						contact: [],
						listening: [],
					},
					{
						chain: 0,
						agents: ["es", "fr"],
						state: 5, // RUNNING
						step_index: 1,
						step_id: "home",
						steps: [
							{
								step_id: "cover",
								kind: 1,
								wait_node: "",
								mode: 1,
								gate_nodes: [],
							},
							{
								step_id: "home",
								kind: 1,
								wait_node: "",
								mode: 1,
								gate_nodes: [],
							},
						],
						done_steps: ["cover"],
						gate: [],
						contact: [],
						listening: [],
					},
				],
			},
		],
	};
}

/** A refused mission as rosbridge's JSON encoding hands it over. */
function rosbridgeVehicleBusy() {
	return {
		mission_id: { uuid: btoa(String.fromCharCode(...MISSION_BYTES)) },
		date: at(1789723200),
		behavior: 0,
		status: MissionStatus.PLANNED_FAILED,
		requested_status: 1,
		issue: btoa(String.fromCharCode(13)),
		issue_detail: [
			{
				code: "VEHICLE_BUSY",
				message: "robot-1 and robot-2 are used by another mission",
				conflicts: [
					{ vehicle_id: "robot-1", mission_id: OTHER },
					{ vehicle_id: "robot-2", mission_id: OTHER.toUpperCase() },
				],
			},
		],
		plan_version: [],
		planner_run_id: [],
		has_status_history: true,
		status_history: [],
		started_at: [],
		ended_at: [],
		tasks: [],
		// Compiled, with no agent: an empty program, not an absent one.
		program: [{ chains: [] }],
	};
}

describe("parseMissionFeedbackMessage: a running mission (Foxglove)", () => {
	const fb = parseMissionFeedbackMessage(foxgloveRunning())!;

	it("reads the mission id bytes as the canonical UUID string", () => {
		expect(fb.mission_id).toBe(MISSION);
	});

	it("reads the envelope, int64 as bigint and times as ISO-8601", () => {
		expect(fb.status).toBe(MissionStatus.STARTED);
		expect(fb.behavior).toBe(1);
		expect(fb.requested_status).toBe(2);
		expect(fb.date).toBe("2026-09-18T09:20:00Z");
		expect(fb.issue).toBe(0);
		expect(fb.plan_version).toBe(3);
		expect(fb.planner_run_id).toBe("run-1");
		expect(fb.started_at).toBe("2026-09-18T09:19:10Z");
		expect(fb.ended_at).toBeUndefined();
		expect(fb.status_history).toEqual([
			{ status: MissionStatus.PLANNED, at: "2026-09-18T09:18:20Z" },
			{ status: MissionStatus.STARTED, at: "2026-09-18T09:19:10Z" },
		]);
		expect(fb.issue_code).toBeUndefined();
		expect(fb.issue_conflicts).toBeUndefined();
	});

	it("reads a running task and its waypoints", () => {
		const t = fb.tasks[0]!;
		expect(t).toMatchObject({
			vehicle_id: "es",
			task_id: "t-es",
			has_waypoints: true,
			state: 1,
			current_waypoint_index: 1,
			est: "2026-09-18T09:19:00Z",
			eta_end: "2026-09-18T09:20:53Z",
			position: [50.123456789012, 4.987654321098],
			positionLngLat: [4.987654321098, 50.123456789012],
			speed_mps: 0,
			distance_to_next_m: 4.2,
			remaining_m: 42,
		});
		expect(t.progress).toBeCloseTo(1 / 3);
		expect(t.waypoints).toEqual([
			{
				coordinates: [50.0, 4.9876],
				lngLat: [4.9876, 50.0],
				eta: null,
				orientation: null,
				average_speed: 1,
				waypoint_id: "prim-0",
				objective_id: "obj-0",
				stop: false,
				reached_at: "2026-09-18T09:19:20Z",
			},
			{
				coordinates: [50.1235, 4.9877],
				lngLat: [4.9877, 50.1235],
				eta: "2026-09-18T09:20:53Z",
				orientation: 1.5,
				average_speed: 0.8,
				waypoint_id: "prim-1",
				stop: true,
			},
		]);
	});

	it("keeps a zero speed a zero, and a task not reported on without values", () => {
		expect(fb.tasks[0]!.speed_mps).toBe(0);
		expect(fb.tasks[1]).toEqual({
			vehicle_id: "fr",
			est: null,
			has_waypoints: false,
			waypoints: [],
		});
	});

	it("reads the program as one entry per chain, in chain order", () => {
		const program = fb.program!;
		expect(program.map((c) => c.chain)).toEqual([0, 1]);
		expect(program[0]).toEqual({
			chain: 0,
			agents: ["es", "fr"],
			state: "RUNNING",
			step_index: 1,
			step_id: "home",
			steps: [
				{
					step_id: "cover",
					kind: "STEP",
					wait_node: "",
					mode: "all",
					gate_nodes: [],
				},
				{
					step_id: "home",
					kind: "STEP",
					wait_node: "",
					mode: "all",
					gate_nodes: [],
				},
			],
			done_steps: ["cover"],
		});
		expect(program[0]!.steps).toHaveLength(2);
		expect(program[1]!.state).toBe("GATED");
		expect(program[1]!.steps[0]!.mode).toBe("any");
		expect(program[1]!.gate).toEqual({
			node_ids: ["when", "contact"],
			wait_node: "wait-go",
			mode: "any",
			waited_s: 12.25,
			conditions: [
				{
					node_id: "when",
					op: "ElapsedSeconds",
					key: "",
					threshold: 30,
					negate: false,
					holds: false,
				},
				{
					node_id: "contact",
					op: "ContactsFound",
					key: "",
					threshold: 2,
					negate: false,
					holds: false,
					value: 1,
				},
			],
		});
		expect(programChainOf(program, "fr")?.chain).toBe(0);
		expect(programChainOf(program, "nobody")).toBeUndefined();
	});

	it("reads an On contact chain: what it listens to, and the contact it visits", () => {
		const msg = foxgloveRunning();
		msg.program[0]!.chains = [
			{
				...msg.program[0]!.chains[1]!,
				state: 6, // LISTENING
				steps: [
					{
						step_id: "on",
						kind: 2,
						wait_node: "",
						mode: 1,
						gate_nodes: [],
					},
				],
				gate: [],
				listening: [
					{
						node: "on",
						source_step: "sweep",
						taken: 2,
						found: 3,
						source_done: true,
					},
				] as never,
				contact: [
					{ uid: "c1", node: "on", position: geo(50.84, 4.0) },
				] as never,
			},
		];
		const chain = parseMissionFeedbackMessage(msg)!.program![0]!;
		expect(chain.state).toBe("LISTENING");
		expect(chain.steps[0]!.kind).toBe("ON_CONTACT");
		expect(chain.listening).toEqual({
			node: "on",
			source_step: "sweep",
			taken: 2,
			found: 3,
			source_done: true,
		});
		expect(chain.contact).toEqual({
			uid: "c1",
			lat: 50.84,
			lon: 4.0,
			node: "on",
		});
	});

	it("drops a chain whose state is not one of the message's constants", () => {
		const msg = foxgloveRunning();
		msg.program[0]!.chains[0]!.state = 0;
		expect(parseMissionFeedbackMessage(msg)!.program).toHaveLength(1);
	});
});

describe("parseMissionFeedbackMessage: an issue with its detail (rosbridge JSON)", () => {
	const fb = parseMissionFeedbackMessage(rosbridgeVehicleBusy())!;

	it("decodes the base64 uuid and the base64 issue byte", () => {
		expect(fb.mission_id).toBe(MISSION);
		expect(fb.issue).toBe(13);
	});

	it("reads code, message and conflicts out of issue_detail", () => {
		expect(fb.issue_code).toBe("VEHICLE_BUSY");
		expect(fb.issue_message).toBe(
			"robot-1 and robot-2 are used by another mission",
		);
		expect(fb.issue_conflicts).toEqual([
			{ vehicle_id: "robot-1", mission_id: OTHER },
			{ vehicle_id: "robot-2", mission_id: OTHER },
		]);
		expect(describeFeedbackIssue(fb)!.label).toBe("Vehicle busy");
	});

	it("tells an empty program and an empty kept history from absent ones", () => {
		expect(fb.program).toEqual([]);
		expect(fb.status_history).toEqual([]);
		expect(fb.plan_version).toBeUndefined();
		expect(fb.planner_run_id).toBeUndefined();
	});

	it("reads an issue without conflicts as having none", () => {
		const msg = rosbridgeVehicleBusy();
		msg.issue = btoa(String.fromCharCode(24));
		msg.issue_detail = [{ code: "EDGE_LOST", message: "", conflicts: [] }];
		const lost = parseMissionFeedbackMessage(msg)!;
		expect(lost.issue).toBe(24);
		expect(lost.issue_code).toBe("EDGE_LOST");
		expect(lost.issue_message).toBeUndefined();
		expect(lost.issue_conflicts).toBeUndefined();
	});

	it("reads an absent issue as null, not as 'no issue'", () => {
		const msg = rosbridgeVehicleBusy();
		msg.issue = "";
		msg.issue_detail = [];
		const none = parseMissionFeedbackMessage(msg)!;
		expect(none.issue).toBeNull();
		expect(describeFeedbackIssue(none)).toBeNull();
	});
});

describe("parseMissionFeedbackMessage: unknown numbers (NaN, or null after a JSON relay)", () => {
	function withUnknowns(unknown: number | null) {
		const msg = foxgloveRunning();
		const t = msg.tasks[0]! as Record<string, unknown>;
		t.speed_mps = unknown;
		t.distance_to_next_m = unknown;
		t.remaining_m = unknown;
		t.progress = unknown;
		(t.waypoints as Record<string, unknown>[])[1]!.orientation = unknown;
		(t.waypoints as Record<string, unknown>[])[1]!.average_speed = unknown;
		(msg.program[0]!.chains[0]!.gate as unknown) = [
			{
				node_ids: [],
				wait_node: "",
				mode: 1,
				waited_s: unknown,
				conditions: [],
			},
		];
		return parseMissionFeedbackMessage(msg)!;
	}

	it.each([
		["NaN", Number.NaN],
		["null", null],
	])("reads %s as unknown, never as 0", (_, unknown) => {
		const fb = withUnknowns(unknown);
		const t = fb.tasks[0]!;
		expect(t.speed_mps).toBeUndefined();
		expect(t.distance_to_next_m).toBeUndefined();
		expect(t.remaining_m).toBeUndefined();
		expect(t.progress).toBeUndefined();
		expect(t.waypoints[1]!.orientation).toBeNull();
		expect(t.waypoints[1]!.average_speed).toBeUndefined();
		// The first chain of the message is chain 1, sorted second.
		expect(fb.program![1]!.gate!.waited_s).toBeNull();
	});

	it("drops a waypoint whose coordinates are unknown", () => {
		const msg = foxgloveRunning();
		msg.tasks[0]!.waypoints[0]!.coordinates = geo(Number.NaN, Number.NaN);
		expect(
			parseMissionFeedbackMessage(msg)!.tasks[0]!.waypoints,
		).toHaveLength(1);
	});
});

describe("parseMissionFeedbackMessage: lists that may be missing", () => {
	it("has_status_history false: no history, not an empty one", () => {
		const msg = foxgloveRunning();
		msg.has_status_history = false;
		msg.status_history = [];
		const fb = parseMissionFeedbackMessage(msg)!;
		expect(fb.status_history).toBeUndefined();
		expect("status_history" in fb).toBe(false);
	});

	it("has_waypoints true with no waypoint is a route of none", () => {
		const msg = foxgloveRunning();
		msg.tasks[0]!.waypoints = [];
		const t = parseMissionFeedbackMessage(msg)!.tasks[0]!;
		expect(t.has_waypoints).toBe(true);
		expect(t.waypoints).toEqual([]);
	});

	it("no program yet is undefined", () => {
		const msg = foxgloveRunning();
		msg.program = [];
		expect(parseMissionFeedbackMessage(msg)!.program).toBeUndefined();
	});
});

describe("parseMissionFeedbackMessage: ids and junk", () => {
	it("accepts the uuid as a plain byte array and int64 as a number", () => {
		const msg = foxgloveRunning() as Record<string, unknown>;
		msg.mission_id = { uuid: [...MISSION_BYTES] };
		msg.plan_version = [7];
		const fb = parseMissionFeedbackMessage(msg)!;
		expect(fb.mission_id).toBe(MISSION);
		expect(fb.plan_version).toBe(7);
	});

	it("accepts Foxglove's `nsec` spelling of a time", () => {
		const msg = foxgloveRunning() as Record<string, unknown>;
		msg.date = { sec: 1789723200, nsec: 500_000_000 };
		expect(parseMissionFeedbackMessage(msg)!.date).toBe(
			"2026-09-18T09:20:00.500Z",
		);
	});

	it("refuses a message without a readable mission id", () => {
		expect(parseMissionFeedbackMessage(null)).toBeNull();
		expect(parseMissionFeedbackMessage("text")).toBeNull();
		expect(
			parseMissionFeedbackMessage({
				...foxgloveRunning(),
				mission_id: { uuid: [1, 2, 3] },
			}),
		).toBeNull();
	});
});

describe("the topic and the stored document agree", () => {
	it("the document the coordination stores parses into the same model", () => {
		// The same mission as `foxgloveRunning`, as `toDocument` writes it.
		const doc = {
			behavior: 1,
			date: "2026-09-18T09:20:00Z",
			issue: 0,
			mission_id: MISSION,
			plan_version: 3,
			planner_run_id: "run-1",
			requested_status: 2,
			schema: 2,
			started_at: "2026-09-18T09:19:10Z",
			status: 5,
			status_history: [
				{ at: "2026-09-18T09:18:20Z", status: 1 },
				{ at: "2026-09-18T09:19:10Z", status: 5 },
			],
			tasks: [
				{
					current_waypoint_index: 1,
					dispatched_at: "2026-09-18T09:19:00Z",
					distance_to_next_m: 4.2,
					est: "2026-09-18T09:19:00Z",
					eta_end: "2026-09-18T09:20:53Z",
					last_edge_feedback_at: "2026-09-18T09:19:59Z",
					position: [50.123456789012, 4.987654321098],
					progress: 1 / 3,
					remaining_m: 42,
					speed_mps: 0,
					started_at: "2026-09-18T09:19:10Z",
					state: 1,
					task_id: "t-es",
					vehicle_id: "es",
					waypoints: [
						{
							average_speed: 1,
							coordinates: [50.0, 4.9876],
							objective_id: "obj-0",
							reached_at: "2026-09-18T09:19:20Z",
							stop: false,
							waypoint_id: "prim-0",
						},
						{
							average_speed: 0.8,
							coordinates: [50.1235, 4.9877],
							eta: "2026-09-18T09:20:53Z",
							orientation: 1.5,
							stop: true,
							waypoint_id: "prim-1",
						},
					],
				},
				{ vehicle_id: "fr" },
			],
			program: {
				es: {
					chain: 0,
					done_steps: ["cover"],
					state: "RUNNING",
					step_id: "home",
					step_index: 1,
					steps: [
						{
							gate_nodes: [],
							kind: "STEP",
							mode: "all",
							step_id: "cover",
							wait_node: "",
						},
						{
							gate_nodes: [],
							kind: "STEP",
							mode: "all",
							step_id: "home",
							wait_node: "",
						},
					],
					steps_total: 2,
				},
				fr: {
					chain: 0,
					done_steps: ["cover"],
					state: "RUNNING",
					step_id: "home",
					step_index: 1,
					steps: [
						{
							gate_nodes: [],
							kind: "STEP",
							mode: "all",
							step_id: "cover",
							wait_node: "",
						},
						{
							gate_nodes: [],
							kind: "STEP",
							mode: "all",
							step_id: "home",
							wait_node: "",
						},
					],
					steps_total: 2,
				},
				ge: {
					chain: 1,
					done_steps: [],
					gate: {
						conditions: [
							{
								holds: false,
								key: "",
								negate: false,
								node_id: "when",
								op: "ElapsedSeconds",
								threshold: 30.0,
							},
							{
								holds: false,
								key: "",
								negate: false,
								node_id: "contact",
								op: "ContactsFound",
								threshold: 2,
								value: 1,
							},
						],
						mode: "any",
						node_ids: ["when", "contact"],
						wait_node: "wait-go",
						waited_s: 12.25,
					},
					state: "GATED",
					step_id: "go",
					step_index: 0,
					steps: [
						{
							gate_nodes: ["when", "contact"],
							kind: "STEP",
							mode: "any",
							step_id: "go",
							wait_node: "wait-go",
						},
					],
					steps_total: 1,
				},
			},
		};
		const fromTopic = parseMissionFeedbackMessage(foxgloveRunning())!;
		const fromStore = parseFeedbackDocument(doc)!;
		expect(fromStore).toEqual(fromTopic);
		expect(feedbackSignature(fromStore)).toBe(feedbackSignature(fromTopic));
	});

	it("a program change alone changes the store signature", () => {
		const a = parseMissionFeedbackMessage(foxgloveRunning())!;
		const msg = foxgloveRunning();
		msg.program[0]!.chains[0]!.gate[0]!.waited_s = 13.25;
		const b = parseMissionFeedbackMessage(msg)!;
		expect(feedbackSignature(a)).not.toBe(feedbackSignature(b));
	});
});
