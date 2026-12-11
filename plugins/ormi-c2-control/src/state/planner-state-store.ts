"use client";

/**
 * Planner-state store: the last per-planner map from
 * `/multi_robot/planner/state`, read per mission.
 *
 * The topic lists every planner the planner node holds, and a planner is one
 * step of a mission (carrying its `mission_id`), so a widget reads its own
 * mission's state through {@link usePlannerState}, which folds that mission's
 * planners with {@link missionPlannerState}.
 *
 * Read through `useSyncExternalStore` with an identity-stable, change-fresh
 * snapshot — same contract as the selection store (`state/selection-store.ts`)
 * and the transform store. The per-mission snapshot is a primitive
 * (`PlannerState | null`), so it is naturally reference-stable while unchanged.
 *
 * ⚠ Do NOT replace this with a `useMemo` keyed on a version counter that reads
 * the module store: the React Compiler (enabled in the web app) strips the
 * no-op version read and freezes the memo on its first result (the trap
 * documented in AGENTS.md "React Compiler + external mutable stores").
 */

import { useCallback, useSyncExternalStore } from "react";

import {
	PlannerState,
	PlannerStateMap,
	missionPlannerState,
	plannerStateSignature,
} from "../types/planner-state";

/** planner_id → last planner entry. */
let states: PlannerStateMap = {};

/** Signature of the current `states` map — the content-change detector. */
let statesSig = "";

/**
 * `Date.now()` of the last publish — including identical republishes, which
 * prove the planner is still reporting even though they change no content.
 *
 * This store only ever replaced the map; nothing expired, so a mission the
 * planner had stopped reporting kept rendering its last planning badge forever.
 * Readers poll this on their own ticker (see the feedback store's
 * `useFeedbackFreshness`) rather than being notified, so an unchanged topic does
 * not re-render every consumer at topic rate.
 */
let updatedAt: number | null = null;

/** Past this age with no publish, the planner's state is shown as stale. */
export const PLANNER_STALE_AFTER_MS = 15_000;

/** Subscribers notified on every change. */
const listeners = new Set<() => void>();

/** planner_ids already reported as carrying no mission, so each logs once. */
const reportedPlannerIds = new Set<string>();

/**
 * Log every planner that carries no `mission_id`. MAF always sends one, so
 * this is a broken contract: such a planner is folded into no mission's
 * state, and the console is the only place that says why its mission's
 * planning line is blank.
 *
 * @param map - The parsed per-planner map.
 */
function reportPlannersWithoutMission(map: PlannerStateMap): void {
	for (const [plannerId, entry] of Object.entries(map)) {
		if (entry.missionId != null) continue;
		if (reportedPlannerIds.has(plannerId)) continue;
		reportedPlannerIds.add(plannerId);
		console.error(
			`[c2] planner "${plannerId}" carries no mission_id; its state is shown on no mission.`,
		);
	}
}

/** Notify all subscribers. */
function emit(): void {
	for (const listener of listeners) listener();
}

/**
 * Publish a freshly parsed per-planner map.
 *
 * A pure no-op (no swap, no notification) when the incoming map is identical to
 * the stored one — the planner topic republishes continuously, so identical
 * republishes MUST NOT churn consumers. The map is replaced wholesale (the
 * planner publishes its full list every tick, so a planner absent from the new
 * map is gone).
 *
 * @param map - The parsed per-planner map.
 */
export function publishPlannerState(map: PlannerStateMap): void {
	const sig = plannerStateSignature(map);
	updatedAt = Date.now();
	if (sig === statesSig) return;
	reportPlannersWithoutMission(map);
	states = map;
	statesSig = sig;
	emit();
}

/**
 * Read a mission's last planner state outside React.
 *
 * @param missionId - The mission id to read. When falsy, returns null (there is
 *   no meaningful "latest" planner state without a selected mission).
 * @returns The mission's planner state, or null when unknown.
 */
export function getPlannerState(
	missionId: string | null | undefined,
): PlannerState | null {
	if (!missionId) return null;
	return missionPlannerState(states, missionId);
}

/**
 * When the planner state was last published, outside React.
 * @returns The `Date.now()` of the last publish, or null when none has arrived.
 */
export function getPlannerStateUpdatedAt(): number | null {
	return updatedAt;
}

/**
 * Subscribe to store changes (the `useSyncExternalStore` subscribe arg).
 * @param listener - Change callback.
 * @returns Unsubscribe function.
 */
export function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/**
 * React hook: a mission's last planner state, re-rendering on change.
 *
 * The snapshot is a primitive (`PlannerState | null`), naturally reference-
 * stable while unchanged and fresh after each change. The per-id `getSnapshot`
 * is built with `useCallback` keyed on `missionId` so it closes over the right
 * id while staying stable across renders.
 *
 * ⚠ Do NOT key this on a version counter read inside a `useMemo` — the React
 * Compiler strips the dead read and freezes the result (AGENTS.md "React
 * Compiler + external mutable stores").
 *
 * @param missionId - The mission id (or null/undefined → null).
 * @returns The mission's planner state, or null.
 */
export function usePlannerState(
	missionId: string | null | undefined,
): PlannerState | null {
	const get = useCallback(() => getPlannerState(missionId), [missionId]);
	return useSyncExternalStore(subscribe, get, get);
}

/**
 * Test-only: reset all module-level state. Not used in production code; exported
 * so unit tests can isolate the otherwise module-level store between cases.
 */
export function __resetPlannerStateStore(): void {
	states = {};
	statesSig = "";
	updatedAt = null;
	listeners.clear();
}
