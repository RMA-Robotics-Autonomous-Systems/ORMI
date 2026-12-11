"use client";

import { ControlElement, VerticalLayout } from "@jsonforms/core";
import {
	RemoteCallDefinition,
	useAvailableRemoteCalls,
	useRemoteCall,
} from "@workspace/ormi-core/datasources";
import { WidgetDefinition } from "@workspace/ormi-core/widgets";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@workspace/ui/components/alert-dialog";
import { Badge } from "@workspace/ui/components/badge";
import { Button, buttonVariants } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { ScrollArea } from "@workspace/ui/components/scroll-area";
import { Copy, ListPlus, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { c2DatasourceProperty } from "../datasource/datasource-select";
import { C2Call } from "../datasource/remote-calls";
import {
	C2ErrorCode,
	c2ResultCode,
	storedDocumentOf,
} from "../datasource/response";
import {
	MissionConfigIssue,
	validateMissionConfig,
} from "../types/mission-config-validation";
import {
	useSelectedMission,
	setSelectedMission,
} from "../state/selection-store";
import { clearMissionHistory } from "../state/mission-history-store";
import { publishMissionNames } from "../state/c2-catalog-store";
import {
	MissionRow,
	duplicateMissionDocuments,
	newMissionStub,
	normalizeMissions,
} from "./mission-list";
import { graphDocId } from "./mission-graph";
import { assetsDocId } from "./mission-assets";
import { MissionConfigIssueList } from "./step-issue-list";
import { PanelEmptyState } from "./panel-empty-state";
import { useContainerSize } from "./responsive";
import { useAsyncAction } from "./use-async-action";

/**
 * Mission browser widget.
 *
 * Lists stored mission definitions via `c2.missions.list` (fetch-on-mount), and
 * lets the operator select / create / duplicate / delete missions through the
 * C2 CRUD remote calls (`c2.missions.save` / `c2.missions.delete`).
 *
 * These are imperative one-shot remote calls with no live list subscription, so
 * the list is **refetched after every write**.
 *
 * Selecting a row writes the C2 selection store so the display widgets
 * (feedback, log, fleet, map) follow the active mission.
 *
 * This is a **command** widget — it gates on a C2 datasource via
 * `WIDGET_LIST_WITH_DATASOURCE` and surfaces remote-call errors inline (it never
 * blanks: command widgets do not gate on offline telemetry).
 */

/** Props for the MissionBrowser widget. */
interface MissionBrowserProps extends Record<string, unknown> {
	title: string;
	/** Pin to a specific C2 datasource id; empty → first available. */
	datasource_id?: string;
}

/** Resolve a C2 call definition by name from the available remote calls. */
function findCall(
	calls: RemoteCallDefinition[],
	name: string,
): RemoteCallDefinition | undefined {
	return calls.find((call) => call.name === name);
}

/** The `mission_id` of a mission document, or null. */
function missionIdOf(mission: unknown): string | null {
	const id =
		mission != null && typeof mission === "object"
			? (mission as { mission_id?: unknown }).mission_id
			: undefined;
	return typeof id === "string" && id ? id : null;
}

/** Inner body once the CRUD call definitions are resolved. */
function MissionBrowserBody(props: {
	listDef: RemoteCallDefinition;
	getDef?: RemoteCallDefinition;
	saveDef?: RemoteCallDefinition;
	deleteDef?: RemoteCallDefinition;
}) {
	const list = useRemoteCall<Record<string, never>, unknown>(props.listDef);
	const get = useRemoteCall<{ mission_id: string }, unknown>(
		props.getDef ?? props.listDef,
	);
	const save = useRemoteCall<{ mission: unknown }, unknown>(
		props.saveDef ?? props.listDef,
	);
	const del = useRemoteCall<{ mission_id: string }, unknown>(
		props.deleteDef ?? props.listDef,
	);

	const active = useSelectedMission();
	const [rootRef, { size }] = useContainerSize<HTMLDivElement>();
	const [rows, setRows] = useState<MissionRow[]>([]);
	const [error, setError] = useState<string | null>(null);
	/** The last saved mission's config check, and the config it ran on. */
	const [checked, setChecked] = useState<{
		missionId: string | null;
		issues: MissionConfigIssue[];
		config: unknown;
	}>({ missionId: null, issues: [], config: null });
	const [loading, setLoading] = useState(true);
	// In-flight guard for the write actions (create / duplicate / delete). One
	// latch across all of them — a write is in progress, so every action button is
	// disabled and re-entrant clicks are dropped. `pending` carries the action key
	// (`"save"` for create/duplicate; `"delete:<id>"` per row) so the clicked row's
	// Delete shows its own spinner. `busy` is the any-action-pending mirror used to
	// disable the whole toolbar/list.
	const { pending, run } = useAsyncAction<string>();
	const busy = pending !== null;
	const [newName, setNewName] = useState("");
	/**
	 * Pending delete confirmation, driving the AlertDialog. `null` when idle.
	 *
	 * Delete used to fire on the click, from a 28px ghost button sitting beside
	 * Duplicate in a dense list — one mis-aim permanently removed a mission, and
	 * there is no undo anywhere in this plugin. The mission map already confirms
	 * its destructive actions this way; same component, same shape.
	 */
	const [confirmDelete, setConfirmDelete] = useState<MissionRow | null>(null);

	const { execute: executeList } = list;
	const { execute: executeGet } = get;

	/** Fetch (or refetch) the mission list. */
	const refetch = useCallback(async () => {
		setLoading(true);
		const result = await executeList({});
		setLoading(false);
		if (!result.success) {
			setError(result.error ?? "Could not load the missions.");
			return;
		}
		setError(null);
		const nextRows = normalizeMissions(result.data);
		setRows(nextRows);
		publishMissionNames(nextRows);
	}, [executeList]);

	// Fetch-on-mount (and when the list call definition changes).
	useEffect(() => {
		let cancelled = false;
		void (async () => {
			const result = await executeList({});
			if (cancelled) return;
			setLoading(false);
			if (!result.success) {
				setError(result.error ?? "Could not load the missions.");
				return;
			}
			setError(null);
			const nextRows = normalizeMissions(result.data);
			setRows(nextRows);
			publishMissionNames(nextRows);
		})();
		return () => {
			cancelled = true;
		};
	}, [executeList]);

	/** Save a mission object then refetch (write → refetch). */
	const saveAndRefetch = useCallback(
		(mission: unknown, selectId?: string) => {
			if (!props.saveDef) {
				setError("This C2 cannot save missions.");
				return;
			}
			return run("save", async () => {
				// Draft-save: the browser has no UI to add vehicles/geometries
				// (that is the mission map's job), so a saved mission is a
				// draft. We still validate and surface the issues advisory-style so
				// the operator sees what is incomplete, but we do NOT block the
				// save — the real planner-crash gate stays HARD at the control
				// panel's Submit (`c2.mission.init`).
				setChecked({
					missionId: missionIdOf(mission),
					issues: validateMissionConfig(mission),
					config: mission,
				});
				const result = await save.execute({ mission });
				if (!result.success) {
					setError(result.error ?? "Could not save the mission.");
					return;
				}
				setError(null);
				// Keep the advisory issues visible: the draft saved, but they tell
				// the operator what still needs filling in (in the editor) before
				// it can be started.
				if (selectId) setSelectedMission(selectId);
				await refetch();
			});
		},
		[props.saveDef, save, refetch, run],
	);

	/** Create a minimal new mission (a stub — authoring is the editor's job). */
	const handleCreate = useCallback(async () => {
		const name = newName.trim() || "New mission";
		const stub = newMissionStub(name);
		setNewName("");
		await saveAndRefetch(stub, stub.mission_id);
	}, [newName, saveAndRefetch]);

	/** Duplicate an existing mission as a fresh copy. */
	const handleDuplicate = useCallback(
		(row: MissionRow) => {
			if (!props.saveDef || !props.getDef) {
				setError("This C2 cannot save missions.");
				return;
			}
			// One guarded action (a double click must not copy the graph twice),
			// and the map + assets and the graph come too, written first so the
			// copy's graph_ref never names a document that is not there.
			return run("save", async () => {
				// Each sibling is read on its own; a 404 means the mission has
				// none, a failed read stops the copy (a copy without its graph
				// would look complete and run nothing).
				const readDocument = async (id: string) =>
					storedDocumentOf(await executeGet({ mission_id: id }));
				const [graphRead, assetsRead] = await Promise.all([
					readDocument(graphDocId(row.mission_id)),
					readDocument(assetsDocId(row.mission_id)),
				]);
				for (const [read, what] of [
					[graphRead, "graph"],
					[assetsRead, "map and assets"],
				] as const) {
					if (read.kind === "failed") {
						setError(
							`"${row.name}" was not duplicated. Could not read its ${what}: ${read.error}`,
						);
						return;
					}
				}
				const copy = duplicateMissionDocuments(
					row.raw,
					graphRead.kind === "found" ? graphRead.document : null,
					assetsRead.kind === "found" ? assetsRead.document : null,
					`${row.name} (copy)`,
				);
				if (copy.assets) {
					const written = await save.execute({
						mission: copy.assets,
					});
					if (!written.success) {
						setError(
							`"${row.name}" was not duplicated. Could not copy its map and assets: ${written.error ?? "the request failed"}`,
						);
						return;
					}
				}
				if (copy.graph) {
					const written = await save.execute({ mission: copy.graph });
					if (!written.success) {
						setError(
							`"${row.name}" was not duplicated. Could not copy its graph: ${written.error ?? "the request failed"}`,
						);
						return;
					}
				}
				setChecked({
					missionId: missionIdOf(copy.mission),
					issues: validateMissionConfig(copy.mission),
					config: copy.mission,
				});
				const result = await save.execute({ mission: copy.mission });
				if (!result.success) {
					setError(
						`"${row.name}" was not duplicated: ${result.error ?? "the request failed"}`,
					);
					return;
				}
				setError(null);
				setSelectedMission(String(copy.mission.mission_id));
				await refetch();
			});
		},
		[props.saveDef, props.getDef, executeGet, save, run, refetch],
	);

	/** Delete a mission then refetch. */
	const handleDelete = useCallback(
		(row: MissionRow) => {
			if (!props.deleteDef) {
				setError("This C2 cannot delete missions.");
				return;
			}
			return run(`delete:${row.mission_id}`, async () => {
				const result = await del.execute({
					mission_id: row.mission_id,
				});
				if (!result.success) {
					// CODE BRANCH — 404 MISSION_NOT_FOUND (was a false 200): the
					// mission is already gone, so the operator's intent holds.
					// Reconcile the list instead of reporting a failure against a
					// row that should simply disappear.
					if (c2ResultCode(result) === C2ErrorCode.MissionNotFound) {
						setError(`"${row.name}" was already deleted.`);
						if (active === row.mission_id) setSelectedMission(null);
						await refetch();
						return;
					}
					// Lead with what failed and on which mission; the
					// transport's detail follows, never first.
					setError(
						`Could not delete "${row.name}": ${result.error ?? "the request failed"}`,
					);
					return;
				}
				setError(null);
				// The mission's behaviour graph and its map + assets are
				// SIBLING DOCUMENTS in this same collection (`":graph"`,
				// `":assets"`), so deleting the mission alone would leave them
				// behind forever: nothing lists them (`normalizeMissions`
				// filters them out), nothing reads them, and no surface exists
				// from which to remove them. A 404 here is swallowed rather
				// than reported: the operator asked to delete a mission and the
				// mission is gone.
				await del.execute({ mission_id: graphDocId(row.mission_id) });
				await del.execute({ mission_id: assetsDocId(row.mission_id) });
				// Its steps were on a mission that no longer exists.
				clearMissionHistory(row.mission_id);
				if (active === row.mission_id) setSelectedMission(null);
				await refetch();
			});
		},
		[props.deleteDef, del, refetch, active, run],
	);

	/** Ask before deleting; {@link handleDelete} runs only on confirmation. */
	const requestDelete = useCallback((row: MissionRow) => {
		setConfirmDelete(row);
	}, []);

	const narrow = size === "xs";
	return (
		<div
			ref={rootRef}
			className={`h-full min-w-0 flex flex-col gap-2 text-sm ${narrow ? "p-2" : "p-3"}`}
		>
			{/* Header: count on the left, refresh pinned right. */}
			<div className="flex items-center gap-2 shrink-0 min-w-0">
				<Badge variant="secondary">{rows.length} missions</Badge>
				<div className="ml-auto flex shrink-0 items-center gap-1">
					<Button
						size="icon-sm"
						variant="ghost"
						className="any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
						onClick={() => void refetch()}
						disabled={loading}
						title="Refresh missions"
						aria-label="Refresh missions"
					>
						<RefreshCw className={loading ? "animate-spin" : ""} />
					</Button>
				</div>
			</div>

			{/* Create: its own row, so the name field keeps a usable width
			    instead of being squeezed beside the header at narrow widths. */}
			<form
				className="flex items-center gap-2 shrink-0 min-w-0"
				onSubmit={(event) => {
					event.preventDefault();
					void handleCreate();
				}}
			>
				<Input
					value={newName}
					onChange={(event) => setNewName(event.target.value)}
					placeholder="New mission name"
					aria-label="New mission name"
					className="h-8 min-w-0 flex-1 text-xs any-pointer-coarse:h-11"
					disabled={busy || !props.saveDef}
				/>
				<Button
					type="submit"
					size="sm"
					variant="outline"
					className="shrink-0 any-pointer-coarse:min-h-11"
					disabled={busy || !props.saveDef}
					title="Create mission"
					aria-label="Create mission"
				>
					{pending === "save" ? (
						<Loader2 className="animate-spin" />
					) : (
						<ListPlus />
					)}
					{narrow ? null : "New"}
				</Button>
			</form>

			{error && (
				<div className="text-xs text-destructive bg-destructive/10 p-2 rounded-md shrink-0">
					{error}
				</div>
			)}
			<MissionConfigIssueList
				missionId={checked.missionId}
				issues={checked.issues}
				config={checked.config}
				title="Not ready to start:"
			/>

			{/* Mission list. Radix wraps the content in a `display: table`
			    div that grows to its widest row, so `truncate` never engaged
			    and the per-row actions were pushed out of the panel; forcing it
			    to block keeps every row at the viewport's width. */}
			{rows.length === 0 ? (
				<PanelEmptyState>
					{loading ? "Loading missions…" : "No missions stored."}
				</PanelEmptyState>
			) : (
				<ScrollArea className="flex-1 min-h-0 [&_[data-radix-scroll-area-viewport]>div]:!block">
					<ul
						className="flex flex-col gap-1 pr-2"
						aria-label="Missions"
					>
						{rows.map((row) => {
							const selected = active === row.mission_id;
							// Selection is carried by the border and background
							// alone, so selecting a row never shifts its content.
							return (
								<li
									key={row.mission_id}
									className={`border rounded-md pr-2 flex items-center gap-1 min-w-0 transition-colors ${
										selected
											? "border-primary bg-primary/5"
											: "hover:bg-muted/50"
									}`}
								>
									<button
										type="button"
										aria-pressed={selected}
										className="flex-1 min-w-0 self-stretch p-2 text-left any-pointer-coarse:min-h-11 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
										onClick={() =>
											setSelectedMission(row.mission_id)
										}
									>
										<span
											className="block font-medium truncate"
											title={row.name}
										>
											{row.name}
										</span>
										{!narrow && (
											<span
												className="block text-[11px] text-muted-foreground truncate"
												title={row.mission_id}
											>
												{row.mission_id}
											</span>
										)}
									</button>
									<Button
										size="icon-sm"
										variant="ghost"
										className="any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
										disabled={busy || !props.saveDef}
										title="Duplicate"
										aria-label={`Duplicate "${row.name}"`}
										onClick={() => {
											void handleDuplicate(row);
										}}
									>
										<Copy />
									</Button>
									<Button
										size="icon-sm"
										variant="ghost"
										className="text-destructive hover:text-destructive any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
										disabled={busy || !props.deleteDef}
										title="Delete"
										aria-label={`Delete "${row.name}"`}
										onClick={() => {
											requestDelete(row);
										}}
									>
										{pending ===
										`delete:${row.mission_id}` ? (
											<Loader2 className="animate-spin" />
										) : (
											<Trash2 />
										)}
									</Button>
								</li>
							);
						})}
					</ul>
				</ScrollArea>
			)}

			{/* Destructive-action confirmation — same pattern as the mission map. */}
			<AlertDialog
				open={confirmDelete != null}
				onOpenChange={(open) => {
					if (!open) setConfirmDelete(null);
				}}
			>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete mission?</AlertDialogTitle>
						<AlertDialogDescription>
							&quot;{confirmDelete?.name}&quot; and its graph and
							assets will be deleted. This cannot be undone.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<AlertDialogCancel>Cancel</AlertDialogCancel>
						<AlertDialogAction
							className={buttonVariants({
								variant: "destructive",
							})}
							onClick={() => {
								const row = confirmDelete;
								setConfirmDelete(null);
								if (row) void handleDelete(row);
							}}
						>
							Delete
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</div>
	);
}

/**
 * Host: resolves the `c2.missions.*` definitions from the available remote calls
 * (optionally pinned to a datasource). Renders a placeholder until a C2
 * datasource exposing the list call exists.
 */
const MissionBrowserWidget: React.FC<MissionBrowserProps> = (props) => {
	const { calls } = useAvailableRemoteCalls(
		props.datasource_id?.trim()
			? { datasource_id: props.datasource_id.trim() }
			: undefined,
	);

	const listDef = useMemo(
		() => findCall(calls, C2Call.MissionsList),
		[calls],
	);
	const getDef = useMemo(() => findCall(calls, C2Call.MissionsGet), [calls]);
	const saveDef = useMemo(
		() => findCall(calls, C2Call.MissionsSave),
		[calls],
	);
	const deleteDef = useMemo(
		() => findCall(calls, C2Call.MissionsDelete),
		[calls],
	);

	if (!listDef) {
		return (
			<PanelEmptyState>
				No C2 datasource. Add a C2 Control datasource.
			</PanelEmptyState>
		);
	}

	return (
		<MissionBrowserBody
			listDef={listDef}
			getDef={getDef}
			saveDef={saveDef}
			deleteDef={deleteDef}
		/>
	);
};

/**
 * Widget definition for the mission browser widget.
 * @returns Widget definition.
 */
export function MissionBrowserDefinition(): WidgetDefinition<MissionBrowserProps> {
	// The mission-control page seeds its panels by calling this factory from
	// OUTSIDE render, so it must stay hook-free. It returns JSX (`icon`), which
	// is enough for the React Compiler to take it for a component and give it a
	// `useMemoCache` call — the dev build does exactly that, and the page then
	// dies on "Invalid hook call" before it can apply its layout. Opt out.
	"use no memo";
	return {
		id: "c2-mission-browser-widget",
		name: "C2 Mission Browser",
		description: "Browse and manage C2 missions",
		titleProp: "title",
		icon: <ListPlus />,

		schema: {
			type: "object",
			properties: {
				title: { type: "string", title: "Title" },
				datasource_id: c2DatasourceProperty(),
			},
			required: ["title"],
		},

		uischema: {
			type: "VerticalLayout",
			elements: [
				{
					type: "Control",
					scope: "#/properties/title",
				} as ControlElement,
				{
					type: "Control",
					scope: "#/properties/datasource_id",
				} as ControlElement,
			],
		} as VerticalLayout,

		data: {
			title: "Missions",
		},
		Component: MissionBrowserWidget,
	} as WidgetDefinition<MissionBrowserProps>;
}
