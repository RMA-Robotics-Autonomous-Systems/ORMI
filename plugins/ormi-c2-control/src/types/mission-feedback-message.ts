import {
	MissionBehavior,
	MissionStatus,
	MissionStatusRequest,
} from "./c2-types";
import {
	FeedbackIssueConflict,
	FeedbackTask,
	FeedbackWaypoint,
	MissionFeedback,
	PROGRAM_STATES,
	ProgramChain,
	ProgramChainStep,
	ProgramGate,
	ProgramGateCondition,
	StatusHistoryEntry,
	clampProgress,
	defined,
	finite,
	nonEmpty,
	strings,
} from "./mission-feedback";
import { uuidToString } from "./uuid";

/**
 * `/multi_robot/mission_feedback` (`c2_msgs/msg/MissionFeedback`) → the
 * feedback model of `mission-feedback.ts`.
 *
 * The `.msg` files of `c2_msgs` are the contract. Their conventions, and what
 * each transport makes of them:
 *
 *  - An optional value is an array of 0 or 1 elements (`uint8[<=1] issue`,
 *    `int64[<=1] plan_version`, `MissionProgramProgress[<=1] program`, ...).
 *    Foxglove hands a typed array for a numeric one (`Uint8Array`,
 *    `BigInt64Array`), rosbridge a plain array, except a `uint8[]`, which
 *    rosbridge's JSON encoding sends as base64 text (CBOR: a `Uint8Array`).
 *  - An unknown float is NaN. Foxglove keeps NaN; a JSON relay turns it into
 *    `null`. Both read as unknown.
 *  - `int64` arrives as a `bigint` (Foxglove) or a `number` (rosbridge).
 *  - A list that may be missing has its own `has_` flag
 *    (`has_status_history`, `has_waypoints`): false is "missing", which the
 *    model keeps apart from "empty".
 *  - Times are `builtin_interfaces/Time` (`{sec, nanosec}`; Foxglove's reader
 *    may name it `nsec`), turned into the model's ISO-8601 strings.
 *  - Positions are `geographic_msgs/GeoPoint`; the altitude is NaN and unused.
 *  - `mission_id` is a `unique_identifier_msgs/UUID`, turned into the canonical
 *    string every other id in the plugin is compared against.
 */

// ============================================================================
// Wire value readers
// ============================================================================

/** Decode base64 text to bytes, or null when it is not base64. */
function base64Bytes(value: string): number[] | null {
	if (value === "") return [];
	if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
	try {
		const binary = atob(value);
		const out: number[] = [];
		for (let i = 0; i < binary.length; i++) out.push(binary.charCodeAt(i));
		return out;
	} catch {
		return null;
	}
}

/**
 * The elements of a wire array: a plain array, a typed array, or (for a
 * `uint8[]` through a JSON bridge) base64 text. [] for anything else.
 */
function elements(value: unknown): readonly unknown[] {
	if (Array.isArray(value)) return value;
	if (ArrayBuffer.isView(value) && !(value instanceof DataView)) {
		return Array.from(value as unknown as ArrayLike<unknown>);
	}
	if (typeof value === "string") return base64Bytes(value) ?? [];
	return [];
}

/** The value of an optional (`T[<=1]`) field, or undefined when it is empty. */
function optional(value: unknown): unknown {
	const list = elements(value);
	return list.length > 0 ? list[0] : undefined;
}

/** An integer from a `number` or a `bigint`, else undefined. */
function int(value: unknown): number | undefined {
	if (typeof value === "bigint") {
		const n = Number(value);
		return Number.isSafeInteger(n) ? n : undefined;
	}
	const n = finite(value);
	return n != null && Number.isInteger(n) ? n : undefined;
}

/** A non-negative integer from a `number` or a `bigint`, else undefined. */
function index(value: unknown): number | undefined {
	const n = int(value);
	return n != null && n >= 0 ? n : undefined;
}

/** A float; NaN, null and anything not a finite number read as unknown. */
function float(value: unknown): number | undefined {
	return finite(value);
}

/** A record, or undefined. */
function record(value: unknown): Record<string, unknown> | undefined {
	return value != null && typeof value === "object" && !Array.isArray(value)
		? (value as Record<string, unknown>)
		: undefined;
}

/** The records of a wire array. */
function records(value: unknown): Record<string, unknown>[] {
	return elements(value).flatMap((v) => {
		const r = record(v);
		return r ? [r] : [];
	});
}

/**
 * A `builtin_interfaces/Time` as ISO-8601 UTC, whole seconds written without a
 * fraction (the stored document's spelling).
 */
function time(value: unknown): string | undefined {
	const t = record(value);
	if (!t) return undefined;
	const sec = int(t.sec);
	const nanosec = int(t.nanosec ?? t.nsec) ?? 0;
	if (sec == null) return undefined;
	const date = new Date(sec * 1000 + Math.floor(nanosec / 1e6));
	if (Number.isNaN(date.getTime())) return undefined;
	return date.toISOString().replace(".000Z", "Z");
}

/** An optional (`Time[<=1]`) time. */
function optionalTime(value: unknown): string | undefined {
	return time(optional(value));
}

/** A `geographic_msgs/GeoPoint` as `[lat, lon]`, else undefined. */
function geoPoint(value: unknown): [number, number] | undefined {
	const p = record(value);
	if (!p) return undefined;
	const lat = float(p.latitude);
	const lon = float(p.longitude);
	return lat != null && lon != null ? [lat, lon] : undefined;
}

/** An optional boolean (`bool[<=1]`); a bridge may send it as 0 / 1. */
function optionalBool(value: unknown): boolean | undefined {
	const v = optional(value);
	if (typeof v === "boolean") return v;
	if (typeof v === "number") return v !== 0;
	return undefined;
}

// ============================================================================
// Messages
// ============================================================================

/** `MissionWaypointProgress`; undefined when its coordinates are not usable. */
function waypoint(w: Record<string, unknown>): FeedbackWaypoint | undefined {
	const coordinates = geoPoint(w.coordinates);
	if (!coordinates) return undefined;
	const [lat, lng] = coordinates;
	return defined<FeedbackWaypoint>(
		{
			coordinates: [lat, lng],
			lngLat: [lng, lat],
			eta: optionalTime(w.eta) ?? null,
			orientation: float(w.orientation) ?? null,
		},
		{
			average_speed: float(w.average_speed),
			waypoint_id: nonEmpty(w.waypoint_id),
			objective_id: nonEmpty(optional(w.objective_id)),
			stop: optionalBool(w.stop),
			reached_at: optionalTime(w.reached_at),
		},
	);
}

/** `MissionTaskProgress`. */
function task(t: Record<string, unknown>): FeedbackTask {
	const hasWaypoints = t.has_waypoints === true;
	const position = geoPoint(optional(t.position));
	return defined<FeedbackTask>(
		{
			vehicle_id: nonEmpty(t.vehicle_id) ?? "",
			est: optionalTime(t.est) ?? null,
			has_waypoints: hasWaypoints,
			waypoints: hasWaypoints
				? records(t.waypoints).flatMap((w) => {
						const parsed = waypoint(w);
						return parsed ? [parsed] : [];
					})
				: [],
		},
		{
			task_id: nonEmpty(t.task_id),
			state: index(optional(t.state)),
			current_waypoint_index: index(optional(t.current_waypoint_index)),
			dispatched_at: optionalTime(t.dispatched_at),
			started_at: optionalTime(t.started_at),
			ended_at: optionalTime(t.ended_at),
			position,
			positionLngLat: position ? [position[1], position[0]] : undefined,
			speed_mps: float(t.speed_mps),
			distance_to_next_m: float(t.distance_to_next_m),
			remaining_m: float(t.remaining_m),
			progress: clampProgress(float(t.progress)),
			eta_end: optionalTime(t.eta_end),
			last_edge_feedback_at: optionalTime(t.last_edge_feedback_at),
		},
	);
}

/** `MissionChainStep.mode` / `MissionGateProgress.mode`: `MODE_ANY = 2`. */
function mode(value: unknown): "all" | "any" {
	return int(value) === 2 ? "any" : "all";
}

/** `MissionGateCondition`. */
function gateCondition(c: Record<string, unknown>): ProgramGateCondition {
	return defined<ProgramGateCondition>(
		{
			node_id: nonEmpty(c.node_id) ?? "",
			op: nonEmpty(c.op) ?? "",
			key: nonEmpty(c.key) ?? "",
			threshold: float(c.threshold) ?? 0,
			negate: c.negate === true,
			holds: c.holds === true,
		},
		{ value: int(optional(c.value)) },
	);
}

/** `MissionGateProgress`. */
function gate(g: Record<string, unknown>): ProgramGate {
	return {
		node_ids: strings(g.node_ids),
		wait_node: nonEmpty(g.wait_node) ?? "",
		mode: mode(g.mode),
		waited_s: float(g.waited_s) ?? null,
		conditions: records(g.conditions).map(gateCondition),
	};
}

/** `MissionChainStep`. */
function chainStep(s: Record<string, unknown>): ProgramChainStep {
	return {
		step_id: nonEmpty(s.step_id) ?? "",
		// KIND_ON_CONTACT = 2; KIND_STEP = 1.
		kind: int(s.kind) === 2 ? "ON_CONTACT" : "STEP",
		wait_node: nonEmpty(s.wait_node) ?? "",
		mode: mode(s.mode),
		gate_nodes: strings(s.gate_nodes),
	};
}

/**
 * `MissionChainProgress`; undefined when its state is not one of the
 * message's constants (`WAITING = 1` .. `FAILED = 8`).
 */
function chain(c: Record<string, unknown>): ProgramChain | undefined {
	const stateConstant = int(c.state);
	const state =
		stateConstant != null ? PROGRAM_STATES[stateConstant - 1] : undefined;
	if (!state) return undefined;
	const out: ProgramChain = {
		chain: index(c.chain) ?? 0,
		agents: strings(c.agents),
		step_index: index(c.step_index) ?? 0,
		step_id: nonEmpty(c.step_id) ?? "",
		state,
		steps: records(c.steps).map(chainStep),
		done_steps: strings(c.done_steps),
	};
	const g = record(optional(c.gate));
	if (g) out.gate = gate(g);
	const contact = record(optional(c.contact));
	const contactAt = contact ? geoPoint(contact.position) : undefined;
	if (contact && contactAt) {
		out.contact = {
			uid: nonEmpty(contact.uid) ?? "",
			lat: contactAt[0],
			lon: contactAt[1],
			node: nonEmpty(contact.node) ?? "",
		};
	}
	const listening = record(optional(c.listening));
	if (listening) {
		out.listening = {
			node: nonEmpty(listening.node) ?? "",
			source_step: nonEmpty(listening.source_step) ?? "",
			taken: index(listening.taken) ?? 0,
			found: index(listening.found) ?? 0,
			source_done: listening.source_done === true,
		};
	}
	return out;
}

/** `MissionProgramProgress[<=1]`; undefined when absent. */
function program(value: unknown): ProgramChain[] | undefined {
	const p = record(optional(value));
	if (!p) return undefined;
	return records(p.chains)
		.flatMap((c) => {
			const parsed = chain(c);
			return parsed ? [parsed] : [];
		})
		.sort((a, b) => a.chain - b.chain);
}

/** `MissionStatusChange[]`, dropping an entry without a status. */
function statusHistory(value: unknown): StatusHistoryEntry[] {
	return records(value).flatMap((h) => {
		const status = int(h.status);
		return status == null
			? []
			: [{ status: status as MissionStatus, at: time(h.at) ?? null }];
	});
}

/** `VehicleConflict[]`, dropping an entry without a vehicle. */
function conflicts(value: unknown): FeedbackIssueConflict[] {
	return records(value).flatMap((c) => {
		const vehicle = nonEmpty(c.vehicle_id);
		return vehicle
			? [
					{
						vehicle_id: vehicle,
						mission_id: uuidToString(c.mission_id) ?? "",
					},
				]
			: [];
	});
}

/**
 * Parse one `c2_msgs/msg/MissionFeedback` into the feedback model.
 *
 * @param value - The message as the transport decoded it.
 * @returns The feedback, or null when it is not a message or its `mission_id`
 *   is not an id.
 */
export function parseMissionFeedbackMessage(
	value: unknown,
): MissionFeedback | null {
	const msg = record(value);
	if (!msg) return null;
	const missionId = uuidToString(msg.mission_id);
	if (!missionId) return null;

	const detail = record(optional(msg.issue_detail));
	const issueConflicts = detail ? conflicts(detail.conflicts) : [];

	return defined<MissionFeedback>(
		{
			mission_id: missionId,
			status: (int(msg.status) ?? MissionStatus.NONE) as MissionStatus,
			issue: index(optional(msg.issue)) ?? null,
			tasks: records(msg.tasks).map(task),
		},
		{
			behavior: int(msg.behavior) as MissionBehavior | undefined,
			requested_status: int(msg.requested_status) as
				MissionStatusRequest | undefined,
			date: time(msg.date),
			plan_version: int(optional(msg.plan_version)),
			planner_run_id: nonEmpty(optional(msg.planner_run_id)),
			status_history:
				msg.has_status_history === true
					? statusHistory(msg.status_history)
					: undefined,
			started_at: optionalTime(msg.started_at),
			ended_at: optionalTime(msg.ended_at),
			issue_code: detail ? nonEmpty(detail.code) : undefined,
			issue_message: detail ? nonEmpty(detail.message) : undefined,
			issue_conflicts:
				issueConflicts.length > 0 ? issueConflicts : undefined,
			program: program(msg.program),
		},
	);
}
