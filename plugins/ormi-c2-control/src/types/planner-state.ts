/**
 * Planner-state parser for `/multi_robot/planner/state`
 * (`centralized_msgs/msg/PlannerStates`, published by the planner at 1 Hz).
 *
 * ```
 * PlannerState[] planners
 *   string     planner_id    # as in CreatePlanner
 *   string     mission_id    # the mission this planner serves
 *   uint8      state         # NONE = 0, PLANNED = 1, PLAN_FAILED = 3
 *   int32[<=1] plan_version  # empty while the planner has no plan
 * ```
 *
 * A reader ignores any other `state` value (the message says so). The list is
 * always complete, so a planner missing from it is gone.
 *
 * A planner is one STEP of a mission, not the mission: the C2 creates one per
 * step and deletes it once the step's plan is accepted. Each carries the
 * mission it serves in `mission_id` (MAF #185), and
 * {@link missionPlannerState} folds a mission's planners into one state. The
 * mission is never read out of `planner_id`: its format is not a contract.
 */

/**
 * A planner's state, normalized to a string union.
 *  - `planning`: accepted or being solved, no plan yet (`NONE`).
 *  - `planned`: a plan is available (`PLANNED`).
 *  - `failed`: the solve failed or gave no usable plan (`PLAN_FAILED`).
 */
export type PlannerState = "planning" | "planned" | "failed";

/** The `centralized_msgs/msg/PlannerState` state constants. */
export enum PlannerStateCode {
	NONE = 0,
	PLANNED = 1,
	PLAN_FAILED = 3,
}

/** One planner, as parsed from the message. */
export interface PlannerEntry {
	/**
	 * The mission it serves (lower case), or null when the message carried an
	 * empty `mission_id`, which MAF never sends: such a planner belongs to no
	 * mission and the store reports it.
	 */
	missionId: string | null;
	/** The planner's state. */
	state: PlannerState;
	/** The version of the plan GetPlan would return now, or null when none. */
	planVersion: number | null;
}

/** planner_id → planner entry. */
export type PlannerStateMap = Record<string, PlannerEntry>;

/**
 * Map a `PlannerState.state` constant to its {@link PlannerState}, or null for
 * any other value (ignored, per the message definition).
 *
 * @param code - The `state` field.
 * @returns The normalized state, or null when undeclared.
 */
export function plannerStateFromCode(code: number): PlannerState | null {
	switch (code) {
		case PlannerStateCode.NONE:
			return "planning";
		case PlannerStateCode.PLANNED:
			return "planned";
		case PlannerStateCode.PLAN_FAILED:
			return "failed";
		default:
			return null;
	}
}

/**
 * Parse a `centralized_msgs/msg/PlannerStates` message into a per-planner map.
 *
 * Never throws: a missing or non-array `planners` gives an empty map, and an
 * entry without a non-empty string `planner_id` or with an undeclared `state`
 * is skipped. `plan_version` is a 0-or-1 element array; anything else reads as
 * "no plan version".
 *
 * @param raw - The message.
 * @returns A `planner_id → entry` map (possibly empty).
 */
export function parsePlannerState(raw: unknown): PlannerStateMap {
	if (raw == null || typeof raw !== "object") return {};
	const planners = (raw as { planners?: unknown }).planners;
	if (!Array.isArray(planners)) return {};

	const map: PlannerStateMap = {};
	for (const entry of planners) {
		if (entry == null || typeof entry !== "object") continue;
		const { planner_id, mission_id, state, plan_version } = entry as {
			planner_id?: unknown;
			mission_id?: unknown;
			state?: unknown;
			plan_version?: unknown;
		};
		if (typeof planner_id !== "string" || planner_id === "") continue;
		if (typeof state !== "number") continue;
		const normalized = plannerStateFromCode(state);
		if (normalized == null) continue;
		const version =
			Array.isArray(plan_version) &&
			plan_version.length === 1 &&
			Number.isInteger(plan_version[0])
				? (plan_version[0] as number)
				: null;
		const missionId =
			typeof mission_id === "string" && mission_id.trim() !== ""
				? mission_id.trim().toLowerCase()
				: null;
		map[planner_id] = {
			missionId,
			state: normalized,
			planVersion: version,
		};
	}
	return map;
}

/**
 * Fold a mission's planners into one state: `failed` when any of its planners
 * failed, else `planning` when any is still solving, else `planned` when any
 * has a plan, else null (no planner for that mission).
 *
 * @param map - The per-planner map.
 * @param missionId - The mission id.
 * @returns The mission's planner state, or null.
 */
export function missionPlannerState(
	map: PlannerStateMap,
	missionId: string,
): PlannerState | null {
	let planning = false;
	let planned = false;
	const wanted = missionId.toLowerCase();
	for (const entry of Object.values(map)) {
		if (entry.missionId !== wanted) continue;
		if (entry.state === "failed") return "failed";
		if (entry.state === "planning") planning = true;
		else planned = true;
	}
	if (planning) return "planning";
	return planned ? "planned" : null;
}

/**
 * A stable content signature of a per-planner map: identical maps yield an
 * identical string. Lets the store dedupe identical republishes.
 *
 * @param map - The per-planner map.
 * @returns A stable signature string.
 */
export function plannerStateSignature(map: PlannerStateMap): string {
	return Object.entries(map)
		.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
		.map(
			([id, e]) =>
				`${id}:${e.missionId ?? ""}:${e.state}:${e.planVersion ?? ""}`,
		)
		.join("|");
}
