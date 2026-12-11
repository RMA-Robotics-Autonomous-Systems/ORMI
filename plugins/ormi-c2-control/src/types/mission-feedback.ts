import {
	MissionStatus,
	MissionStatusRequest,
	MissionBehavior,
} from "./c2-types";
import { uuidToString } from "./uuid";

/**
 * A mission's feedback, as ORMI keeps it.
 *
 * It reaches ORMI two ways, and each has its own contract:
 *
 *  - the `/multi_robot/mission_feedback` topic, a typed `c2_msgs/MissionFeedback`
 *    (`parseMissionFeedbackMessage`, `mission-feedback-message.ts`);
 *  - the C2 REST server's stored snapshot, the document of
 *    `RuntimeDB.MissionFeedback`, which the coordination writes from that same
 *    message (`mission_feedback_wire.hpp` `toDocument`) and which keeps the
 *    JSON shape: ISO-8601 UTC times, `[lat, lon]` pairs, a flat
 *    `issue_code` / `issue_message` / `issue_conflicts`, and a `program` keyed
 *    by agent ({@link parseFeedbackDocument}).
 *
 * Both map into the one model below, so no consumer knows which it came from.
 *
 * Conventions of the model:
 *  - A value the producer did not send stays `undefined` (or `null` where the
 *    field says so), never a zero, so the UI shows "n/a" and not 0.
 *  - Times are ISO-8601 UTC strings (`2026-09-18T09:20:00Z`).
 *  - Positions keep the C2's `[latitude, longitude]` order next to a
 *    GeoJSON/MapLibre `[longitude, latitude]` copy (`lngLat`, `positionLngLat`).
 *  - `mission_id` is the canonical lowercase hyphenated UUID string
 *    (`uuidToString`), whatever the wire spelt.
 */

/** A `status_history` entry: the mission entered `status` at `at`. */
export interface StatusHistoryEntry {
	status: MissionStatus;
	/** ISO-8601 UTC time, or null when the producer left it out. */
	at: string | null;
}

/**
 * `task_msgs` `TaskState` (`task_msgs/json/Enums.hpp`), carried as the
 * per-task `state`.
 */
export enum TaskState {
	STOPPED = 0,
	STARTED = 1,
	PAUSED = 2,
	COMPLETED = 3,
	ABORTED = 4,
	DELETED = 5,
}

export interface FeedbackWaypoint {
	/** Raw C2 order: [latitude, longitude]. */
	coordinates: [number, number];
	/** GeoJSON/MapLibre order: [longitude, latitude]. */
	lngLat: [number, number];
	/** Planned speed, m/s; undefined when unknown. */
	average_speed?: number;
	/** ISO-8601; null when there is no real estimate. */
	eta?: string | null;
	/** null when the waypoint has no orientation. */
	orientation?: number | null;
	/** The waypoint's own unique primitive id. */
	waypoint_id?: string;
	/** The objective (leg) this waypoint belongs to. */
	objective_id?: string;
	/** True for a stop point; absent means the producer did not say. */
	stop?: boolean;
	/** When the robot reached this waypoint (ISO-8601); absent = not yet. */
	reached_at?: string | null;
}

export interface FeedbackTask {
	vehicle_id: string;
	/** Estimated start (ISO-8601); null when unknown. */
	est?: string | null;
	/**
	 * False when the task has no route at all: `waypoints` is then empty, and
	 * that emptiness says nothing. True with an empty `waypoints` is a route of
	 * no waypoint.
	 */
	has_waypoints: boolean;
	/** In driving order. */
	waypoints: FeedbackWaypoint[];
	task_id?: string;
	/** {@link TaskState} (0-5); absent until the robot reports. */
	state?: number;
	/** Index (0-based) of the waypoint the robot is driving to. */
	current_waypoint_index?: number;
	dispatched_at?: string | null;
	started_at?: string | null;
	ended_at?: string | null;
	/** Raw C2 order: [latitude, longitude]. */
	position?: [number, number];
	/** GeoJSON order of {@link position}: [longitude, latitude]. */
	positionLngLat?: [number, number];
	speed_mps?: number;
	distance_to_next_m?: number;
	remaining_m?: number;
	/** Task progress, 0..1. */
	progress?: number;
	eta_end?: string | null;
	last_edge_feedback_at?: string | null;
}

/** One `issue_conflicts` entry: `vehicle_id` is leased by `mission_id`. */
export interface FeedbackIssueConflict {
	vehicle_id: string;
	/** "" when the producer left it out. */
	mission_id: string;
}

export interface MissionFeedback {
	/** Canonical lowercase hyphenated UUID (or the id as sent, when not one). */
	mission_id: string;
	behavior?: MissionBehavior;
	status: MissionStatus;
	requested_status?: MissionStatusRequest;
	/** When this feedback was made (ISO-8601). */
	date?: string;
	/** `MissionIssue`; 0 = no issue; null when the producer did not say. */
	issue: number | null;
	tasks: FeedbackTask[];
	plan_version?: number;
	planner_run_id?: string;
	/**
	 * Status changes, oldest first. Undefined when the producer keeps no
	 * history; an empty array is a kept history with nothing in it.
	 */
	status_history?: StatusHistoryEntry[];
	started_at?: string | null;
	ended_at?: string | null;
	// --- issue detail: present only next to the `issue` it explains ---
	/**
	 * Stable machine-readable reason. Known codes: `"VEHICLE_BUSY"` (issue 13),
	 * `"EDGE_SILENT"`, `"EDGE_RESTARTED"`, `"TASK_RECOVERED"` (issue 15, warn;
	 * the latter two mean the task was re-sent and the mission PAUSED),
	 * `"TASK_DISPLACED"`, `"EDGE_TASK_LOST"` (issue 22, fail) and
	 * `"EDGE_LOST"` (issue 24, fail). Unknown codes are kept as-is.
	 */
	issue_code?: string;
	/** Human-readable explanation of the current issue. */
	issue_message?: string;
	/** `VEHICLE_BUSY` only: which vehicles are held by which missions. */
	issue_conflicts?: FeedbackIssueConflict[];
	/**
	 * Where every chain of the mission's behaviour graph is, one entry per
	 * chain, in chain order. Undefined until the graph has compiled; an empty
	 * array is a compiled program with no agent.
	 */
	program?: ProgramChain[];
}

/** A chain's state in the fog's program executor. */
export type ProgramStepState =
	| "WAITING"
	| "GATED"
	| "PLANNING"
	| "READY"
	| "RUNNING"
	| "LISTENING"
	| "DONE"
	| "FAILED";

/** Every {@link ProgramStepState}, in `MissionChainProgress` constant order (1..8). */
export const PROGRAM_STATES: readonly ProgramStepState[] = [
	"WAITING",
	"GATED",
	"PLANNING",
	"READY",
	"RUNNING",
	"LISTENING",
	"DONE",
	"FAILED",
];

/** One condition of the gate a chain waits at. */
export interface ProgramGateCondition {
	/** The graph node behind it: a condition node, or the step whose `done`. */
	node_id: string;
	op: string;
	key: string;
	threshold: number;
	negate: boolean;
	/** Whether this condition holds right now. */
	holds: boolean;
	/** ContactsFound: the mission's count so far. */
	value?: number;
}

/** One step of a chain. */
export interface ProgramChainStep {
	/** The step's node: an action, or an On contact node. */
	step_id: string;
	kind: "STEP" | "ON_CONTACT";
	/** The Hold until in front of it; "" when none. */
	wait_node: string;
	/** Whether that Hold until needs all of its inputs, or any one. */
	mode: "all" | "any";
	/** What is wired into the gate, in condition order. */
	gate_nodes: string[];
}

/** The gate a chain waits at. */
export interface ProgramGate {
	node_ids: string[];
	/** The Hold until node the chain is held at. */
	wait_node: string;
	/** Whether the gate needs all of its conditions, or any one. */
	mode: "all" | "any";
	/** Run time spent at the gate (paused time excluded); null until START. */
	waited_s: number | null;
	conditions: ProgramGateCondition[];
}

/** The steps some robots run together, and where they are in them. */
export interface ProgramChain {
	/** The chain's index in the program. */
	chain: number;
	/** The agents running it; an agent is in one chain only. */
	agents: string[];
	/** Index of the current step in `steps` (a chain may loop back). */
	step_index: number;
	/** Graph node of the current step (the last one once DONE); "" when none. */
	step_id: string;
	state: ProgramStepState;
	/** The whole chain. */
	steps: ProgramChainStep[];
	/** The steps of this chain that have completed at least once. */
	done_steps: string[];
	/** The contact the chain is visiting (from an On contact node). */
	contact?: { uid: string; lon: number; lat: number; node: string };
	/** At an On contact node: how many of its Coverage's contacts it took. */
	listening?: {
		node: string;
		source_step: string;
		taken: number;
		found: number;
		/** The Coverage is done: once every contact is taken, it moves on. */
		source_done: boolean;
	};
	/** Present while the chain waits at its gate. */
	gate?: ProgramGate;
}

/**
 * The chain an agent runs.
 *
 * @param program - `MissionFeedback.program`.
 * @param agentId - The agent.
 * @returns Its chain, or undefined when no chain lists it.
 */
export function programChainOf(
	program: readonly ProgramChain[] | undefined,
	agentId: string,
): ProgramChain | undefined {
	return program?.find((c) => c.agents.includes(agentId));
}

/**
 * A signature of a parsed feedback's PLAN: mission id, status, issue, plan
 * version, and per task the vehicle, task id and waypoint geometry (coordinates,
 * orientation, speed, id, stop flag). Identical plans yield an identical string.
 *
 * It deliberately EXCLUDES everything that moves while the plan does not:
 * waypoint `eta` (recomputed every second while a mission runs), `reached_at`,
 * and every per-task progress/timing field, so a consumer that only draws the
 * plan can key on it and not rebuild once a second. The store's change detector
 * is {@link feedbackSignature}, which includes all of those.
 *
 * @param fb - The parsed feedback.
 * @returns A stable signature string for the plan.
 */
export function feedbackPlanSignature(fb: MissionFeedback): string {
	const tasks = fb.tasks
		.map(
			(t) =>
				`${t.vehicle_id}:${t.task_id ?? ""}:${t.est ?? ""}:${t.has_waypoints ? "" : "-"}${t.waypoints
					.map(
						(w) =>
							`${w.lngLat[0]},${w.lngLat[1]},${w.orientation ?? ""},${w.average_speed ?? ""}` +
							`,${w.waypoint_id ?? ""},${w.stop ?? ""}`,
					)
					.join(";")}`,
		)
		.join("|");
	return (
		`${fb.mission_id}|${fb.status}|${fb.issue ?? ""}|${tasks}` +
		`|${fb.plan_version ?? ""}|${fb.planner_run_id ?? ""}`
	);
}

/**
 * A signature of EVERYTHING a feedback renders: the plan
 * ({@link feedbackPlanSignature}) plus waypoint `eta` / `reached_at`, every
 * per-task progress and timing field, the status history, the issue detail and
 * the program.
 *
 * This is the per-mission store's content-change detector: the timeline, the
 * "now playing" strip and the graph's live marks must re-render when a robot
 * passes a waypoint, its ETA moves or a chain moves on, which a plan-only
 * signature would hide.
 *
 * @param fb - The parsed feedback.
 * @returns A stable signature string for the whole rendered content.
 */
export function feedbackSignature(fb: MissionFeedback): string {
	const progress = fb.tasks
		.map(
			(t) =>
				t.waypoints
					.map((w) => `${w.eta ?? ""}/${w.reached_at ?? ""}`)
					.join(";") +
				`#${t.state ?? ""},${t.current_waypoint_index ?? ""},` +
				`${t.dispatched_at ?? ""},${t.started_at ?? ""},${t.ended_at ?? ""},` +
				`${t.position?.join(",") ?? ""},${t.speed_mps ?? ""},` +
				`${t.distance_to_next_m ?? ""},${t.remaining_m ?? ""},${t.progress ?? ""},` +
				`${t.eta_end ?? ""},${t.last_edge_feedback_at ?? ""}`,
		)
		.join("|");
	const history =
		fb.status_history == null
			? "-"
			: fb.status_history
					.map((h) => `${h.status}@${h.at ?? ""}`)
					.join(",");
	return (
		`${feedbackPlanSignature(fb)}||${progress}` +
		`|${fb.started_at ?? ""}|${fb.ended_at ?? ""}|${history}` +
		`|${fb.issue_code ?? ""}|${fb.issue_message ?? ""}|` +
		(fb.issue_conflicts ?? [])
			.map((c) => `${c.vehicle_id}@${c.mission_id}`)
			.join(",") +
		// `date` is what feedback sorts and ages on, and `requested_status`
		// is rendered; omitting either left the store holding a stale copy.
		`|${fb.date ?? ""}|${fb.requested_status ?? ""}` +
		`|${fb.program ? JSON.stringify(fb.program) : "-"}`
	);
}

// ============================================================================
// Shared value readers (also used by the typed-message parser)
// ============================================================================

/** A finite number, else undefined. */
export function finite(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value)
		? value
		: undefined;
}

/** A finite non-negative integer, else undefined. */
export function nonNegativeInt(value: unknown): number | undefined {
	const n = finite(value);
	return n != null && Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** A non-empty string, else undefined. */
export function nonEmpty(value: unknown): string | undefined {
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** The strings of an array (anything else dropped); [] when not an array. */
export function strings(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((n): n is string => typeof n === "string")
		: [];
}

/** Clamp a progress to 0..1: a producer rounding to 1.0000001 must not draw a bar wider than its track. */
export function clampProgress(value: number | undefined): number | undefined {
	return value != null ? Math.min(1, Math.max(0, value)) : undefined;
}

/**
 * Assign only the keys whose value is not undefined, so an absent value is an
 * absent key (and `toEqual` expectations name exactly what was sent).
 */
export function defined<T extends object>(target: T, extra: Partial<T>): T {
	for (const [key, value] of Object.entries(extra)) {
		if (value !== undefined)
			(target as Record<string, unknown>)[key] = value;
	}
	return target;
}

// ============================================================================
// The stored document (`RuntimeDB.MissionFeedback`, served by the C2 REST server)
// ============================================================================

interface RawWaypoint {
	coordinates?: unknown;
	average_speed?: unknown;
	eta?: unknown;
	orientation?: unknown;
	waypoint_id?: unknown;
	objective_id?: unknown;
	stop?: unknown;
	reached_at?: unknown;
}

interface RawTask {
	vehicle_id?: unknown;
	est?: unknown;
	waypoints?: unknown;
	task_id?: unknown;
	state?: unknown;
	current_waypoint_index?: unknown;
	dispatched_at?: unknown;
	started_at?: unknown;
	ended_at?: unknown;
	position?: unknown;
	speed_mps?: unknown;
	distance_to_next_m?: unknown;
	remaining_m?: unknown;
	progress?: unknown;
	eta_end?: unknown;
	last_edge_feedback_at?: unknown;
}

/** The stored document's keys, as the coordination writes them. */
export interface FeedbackDocument {
	mission_id?: unknown;
	behavior?: unknown;
	status?: unknown;
	requested_status?: unknown;
	date?: unknown;
	issue?: unknown;
	tasks?: unknown;
	plan_version?: unknown;
	planner_run_id?: unknown;
	status_history?: unknown;
	started_at?: unknown;
	ended_at?: unknown;
	issue_code?: unknown;
	issue_message?: unknown;
	issue_conflicts?: unknown;
	program?: unknown;
}

/**
 * An optional document time: a non-empty string, `null` for an explicit null,
 * else undefined (absent / wrong type).
 */
function docTime(value: unknown): string | null | undefined {
	if (value === null) return null;
	return nonEmpty(value);
}

/** A `[lat, lon]` pair of finite numbers, else undefined. */
function latLon(value: unknown): [number, number] | undefined {
	if (!Array.isArray(value) || value.length < 2) return undefined;
	const lat = finite(value[0]);
	const lon = finite(value[1]);
	return lat != null && lon != null ? [lat, lon] : undefined;
}

/** Parse `status_history`, dropping malformed entries. */
function docStatusHistory(value: unknown): StatusHistoryEntry[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: StatusHistoryEntry[] = [];
	for (const entry of value) {
		if (entry == null || typeof entry !== "object") continue;
		const e = entry as { status?: unknown; at?: unknown };
		const status = finite(e.status);
		if (status == null) continue;
		out.push({
			status: status as MissionStatus,
			at: nonEmpty(e.at) ?? null,
		});
	}
	return out;
}

/** Parse `issue_conflicts`, dropping entries without a string `vehicle_id`. */
function docIssueConflicts(
	value: unknown,
): FeedbackIssueConflict[] | undefined {
	if (!Array.isArray(value)) return undefined;
	const out: FeedbackIssueConflict[] = [];
	for (const entry of value) {
		if (entry == null || typeof entry !== "object") continue;
		const e = entry as { vehicle_id?: unknown; mission_id?: unknown };
		const vehicle = nonEmpty(e.vehicle_id);
		if (!vehicle) continue;
		out.push({
			vehicle_id: vehicle,
			mission_id: uuidToString(e.mission_id) ?? "",
		});
	}
	return out;
}

/** A document gate or step `mode`. */
function docMode(value: unknown): "all" | "any" {
	return value === "any" ? "any" : "all";
}

/**
 * Parse the document's `program`, keyed by agent, into one entry per chain.
 *
 * Every agent of a chain carries the same entry (the chain's), so the agents
 * are grouped on `chain` and the first entry of each chain is the chain's.
 * An entry whose state is not a known one, or without a step index, is
 * dropped.
 */
function docProgram(value: unknown): ProgramChain[] | undefined {
	if (value == null || typeof value !== "object" || Array.isArray(value))
		return undefined;
	const byChain = new Map<number, ProgramChain>();
	for (const [agent, entry] of Object.entries(value)) {
		if (entry == null || typeof entry !== "object") continue;
		const e = entry as Record<string, unknown>;
		const state = e.state as ProgramStepState;
		const stepIndex = nonNegativeInt(e.step_index);
		if (!PROGRAM_STATES.includes(state) || stepIndex == null) continue;
		const chainIndex = nonNegativeInt(e.chain) ?? 0;
		const known = byChain.get(chainIndex);
		if (known) {
			known.agents.push(agent);
			continue;
		}
		const chain: ProgramChain = {
			chain: chainIndex,
			agents: [agent],
			step_index: stepIndex,
			step_id: nonEmpty(e.step_id) ?? "",
			state,
			steps: (Array.isArray(e.steps) ? e.steps : [])
				.filter(
					(st): st is Record<string, unknown> =>
						st != null && typeof st === "object",
				)
				.map((st) => ({
					step_id: nonEmpty(st.step_id) ?? "",
					kind:
						st.kind === "ON_CONTACT"
							? ("ON_CONTACT" as const)
							: ("STEP" as const),
					wait_node: nonEmpty(st.wait_node) ?? "",
					mode: docMode(st.mode),
					gate_nodes: strings(st.gate_nodes),
				})),
			done_steps: strings(e.done_steps),
		};
		const contact = e.contact as Record<string, unknown> | undefined;
		if (contact != null && typeof contact === "object") {
			const lon = finite(contact.lon);
			const lat = finite(contact.lat);
			if (lon != null && lat != null) {
				chain.contact = {
					uid: nonEmpty(contact.uid) ?? "",
					lon,
					lat,
					node: nonEmpty(contact.node) ?? "",
				};
			}
		}
		const listening = e.listening as Record<string, unknown> | undefined;
		if (listening != null && typeof listening === "object") {
			chain.listening = {
				node: nonEmpty(listening.node) ?? "",
				source_step: nonEmpty(listening.source_step) ?? "",
				taken: nonNegativeInt(listening.taken) ?? 0,
				found: nonNegativeInt(listening.found) ?? 0,
				source_done: listening.source_done === true,
			};
		}
		const gate = e.gate as Record<string, unknown> | undefined;
		if (gate != null && typeof gate === "object") {
			const conditions = Array.isArray(gate.conditions)
				? gate.conditions
				: [];
			chain.gate = {
				node_ids: strings(gate.node_ids),
				wait_node: nonEmpty(gate.wait_node) ?? "",
				mode: docMode(gate.mode),
				waited_s: finite(gate.waited_s) ?? null,
				conditions: conditions
					.filter(
						(c): c is Record<string, unknown> =>
							c != null && typeof c === "object",
					)
					.map((c) =>
						defined<ProgramGateCondition>(
							{
								node_id: nonEmpty(c.node_id) ?? "",
								op: nonEmpty(c.op) ?? "",
								key: nonEmpty(c.key) ?? "",
								threshold: finite(c.threshold) ?? 0,
								negate: c.negate === true,
								holds: c.holds === true,
							},
							{ value: finite(c.value) },
						),
					),
			};
		}
		byChain.set(chainIndex, chain);
	}
	return [...byChain.values()].sort((a, b) => a.chain - b.chain);
}

/** Parse one document task. */
function docTask(t: RawTask): FeedbackTask {
	const position = latLon(t.position);
	const hasWaypoints = Array.isArray(t.waypoints);
	return defined<FeedbackTask>(
		{
			vehicle_id: nonEmpty(t.vehicle_id) ?? "",
			est: docTime(t.est) ?? null,
			has_waypoints: hasWaypoints,
			waypoints: (hasWaypoints ? (t.waypoints as unknown[]) : [])
				.filter(
					(w): w is RawWaypoint => w != null && typeof w === "object",
				)
				.flatMap((w) => {
					const coordinates = latLon(w.coordinates);
					if (!coordinates) return [];
					const [lat, lng] = coordinates;
					return [
						defined<FeedbackWaypoint>(
							{
								coordinates: [lat, lng],
								lngLat: [lng, lat],
								eta: docTime(w.eta) ?? null,
								orientation: finite(w.orientation) ?? null,
							},
							{
								average_speed: finite(w.average_speed),
								waypoint_id: nonEmpty(w.waypoint_id),
								objective_id: nonEmpty(w.objective_id),
								stop:
									typeof w.stop === "boolean"
										? w.stop
										: undefined,
								reached_at: docTime(w.reached_at),
							},
						),
					];
				}),
		},
		{
			task_id: nonEmpty(t.task_id),
			state: nonNegativeInt(t.state),
			current_waypoint_index: nonNegativeInt(t.current_waypoint_index),
			dispatched_at: docTime(t.dispatched_at),
			started_at: docTime(t.started_at),
			ended_at: docTime(t.ended_at),
			position,
			positionLngLat: position ? [position[1], position[0]] : undefined,
			speed_mps: finite(t.speed_mps),
			distance_to_next_m: finite(t.distance_to_next_m),
			remaining_m: finite(t.remaining_m),
			progress: clampProgress(finite(t.progress)),
			eta_end: docTime(t.eta_end),
			last_edge_feedback_at: docTime(t.last_edge_feedback_at),
		},
	);
}

/**
 * Parse a stored feedback document (`RuntimeDB.MissionFeedback`, as the C2 REST
 * server returns it) into the model.
 *
 * A key the document does not carry stays absent, and a value of the wrong type
 * is dropped rather than coerced: a wrong value on the screen is worse than
 * "n/a".
 *
 * @param raw - The document, or its JSON text.
 * @returns The feedback, or null if it can't be parsed or lacks a mission id.
 */
export function parseFeedbackDocument(
	raw: string | FeedbackDocument | null | undefined,
): MissionFeedback | null {
	if (raw == null) return null;

	let obj: FeedbackDocument;
	try {
		obj =
			typeof raw === "string"
				? (JSON.parse(raw) as FeedbackDocument)
				: raw;
	} catch {
		return null;
	}
	if (!obj || typeof obj !== "object" || typeof obj.mission_id !== "string")
		return null;
	const missionId = uuidToString(obj.mission_id);
	if (!missionId) return null;

	const tasks = (Array.isArray(obj.tasks) ? obj.tasks : [])
		.filter((t): t is RawTask => t != null && typeof t === "object")
		.map(docTask);

	return defined<MissionFeedback>(
		{
			mission_id: missionId,
			status: (finite(obj.status) ?? MissionStatus.NONE) as MissionStatus,
			issue: nonNegativeInt(obj.issue) ?? null,
			tasks,
		},
		{
			behavior: finite(obj.behavior) as MissionBehavior | undefined,
			requested_status: finite(obj.requested_status) as
				MissionStatusRequest | undefined,
			date: nonEmpty(obj.date),
			plan_version: finite(obj.plan_version),
			planner_run_id: nonEmpty(obj.planner_run_id),
			status_history: docStatusHistory(obj.status_history),
			started_at: docTime(obj.started_at),
			ended_at: docTime(obj.ended_at),
			issue_code: nonEmpty(obj.issue_code),
			issue_message: nonEmpty(obj.issue_message),
			issue_conflicts: docIssueConflicts(obj.issue_conflicts),
			program: docProgram(obj.program),
		},
	);
}
