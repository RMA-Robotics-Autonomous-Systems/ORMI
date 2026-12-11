"use client";

import { ControlElement, VerticalLayout } from "@jsonforms/core";
import {
	RemoteCallDefinition,
	useAvailableRemoteCalls,
	useRemoteCall,
} from "@workspace/ormi-core/datasources";
import { WidgetDefinition } from "@workspace/ormi-core/widgets";
import { Badge } from "@workspace/ui/components/badge";
import { Button } from "@workspace/ui/components/button";
import { Input } from "@workspace/ui/components/input";
import { Label } from "@workspace/ui/components/label";
import { ScrollArea } from "@workspace/ui/components/scroll-area";
import {
	TreeView,
	type TreeDataItem,
} from "@workspace/ui/components/tree-view";
import {
	Boxes,
	Crosshair,
	Download,
	Loader2,
	MapPin,
	Radar,
	Save,
	Square,
	Trash2,
} from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useState } from "react";

import { c2DatasourceProperty } from "../datasource/datasource-select";
import { C2Call } from "../datasource/remote-calls";
import { storedDocumentOf } from "../datasource/response";
import {
	focusAsset,
	selectAsset,
	useSelectedAsset,
} from "../state/asset-focus-store";
import {
	adoptStoredAssets,
	editMissionAssets,
	hasMissionAssets,
	useMissionAssets,
	useMissionAssetsDirty,
} from "../state/mission-assets-store";
import {
	focusContact,
	selectContact,
	useMissionContacts,
	useSelectedContact,
} from "../state/mission-contacts-store";
import { useMissionGraph } from "../state/mission-graph-store";
import { saveMissionWithGraph } from "../state/mission-save";
import { useMissionUndoState } from "../state/mission-history-store";
import { redoMission, undoMission } from "../state/mission-undo";
import {
	editorKeyAction,
	editorPanelProps,
	shouldHandleEditorKey,
	trackEditorPanels,
} from "./editor-keys";
import { useActiveMap, useSelectedMission } from "../state/selection-store";
import type { C2Feature } from "../types/c2-types";
import { normalizeMapFeatures } from "./map-registry";
import { assetTree, importableAssets, renameAsset } from "./mission-asset-tree";
import {
	assetId,
	assetsDocId,
	findAsset,
	importAsset,
	removeAsset,
} from "./mission-assets";
import { ContactDetails } from "./contact-details";
import { contactName } from "./mission-contacts";
import { MissionContactsWatch } from "./mission-contacts-watch";
import { MapLayersSection } from "./map-layers-section";
import { useRevealInList } from "./reveal-in-list";
import { generateMissionId } from "./mission-list";
import { PanelEmptyState } from "./panel-empty-state";
import { useContainerSize } from "./responsive";
import { useAsyncAction } from "./use-async-action";

/**
 * The open mission's assets, as a tree.
 *
 * A mission is a map, its assets and a graph. This panel lists the assets —
 * waypoints, zones, cues — with the graph nodes that use each one, and the
 * map's own ones that can be imported (as a copy, under a new id). Picking an
 * asset here selects it on the mission map (which flies to it) and in the
 * graph editor (which selects the nodes that use it); picking one on the map
 * selects it here (`state/asset-focus-store.ts`).
 *
 * It edits the same working copy as the map and the graph editor
 * (`state/mission-assets-store.ts`): a rename, a delete or an import is
 * unsaved until Save mission, from here or from either of them.
 *
 * Under them, the mission's CONTACTS: what its robots' sensors found, as the
 * fog stores them (`state/mission-contacts-store.ts`). Read-only — a contact
 * is a report, not something the operator authors. Picking one shows all it
 * says below the tree and on the map, which flies to it.
 */

/** Props for the mission-assets widget. */
interface MissionAssetsProps extends Record<string, unknown> {
	title: string;
	/** Pin to a specific C2 datasource id; empty → first available. */
	datasource_id?: string;
}

const GROUP_ICON = { waypoint: MapPin, zone: Square, cue: Crosshair };

/**
 * The one group word that needs a gloss: "cue" is defined nowhere else on
 * screen. Dropped at `xs`, where the tree would only truncate it.
 */
const GROUP_HINT: Partial<Record<"waypoint" | "zone" | "cue", string>> = {
	cue: "suspected spots",
};

/** A row "Show in list" brought into view, marked for a moment. */
const REVEAL_RING_CLASS =
	"[&_[data-revealed]]:rounded-sm [&_[data-revealed]]:ring-2 [&_[data-revealed]]:ring-ring";

/** Resolve a C2 call definition by name from the available remote calls. */
function findCall(
	calls: RemoteCallDefinition[],
	name: string,
): RemoteCallDefinition | undefined {
	return calls.find((call) => call.name === name);
}

function MissionAssetsBody(props: {
	listDef: RemoteCallDefinition;
	getDef: RemoteCallDefinition;
	saveDef?: RemoteCallDefinition;
	featuresListDef?: RemoteCallDefinition;
	contactsDef?: RemoteCallDefinition;
}) {
	const [rootRef, { size }] = useContainerSize<HTMLDivElement>();
	const narrow = size === "xs";
	const missionId = useSelectedMission();
	const contacts = useMissionContacts(missionId);
	const selectedContactUid = useSelectedContact(missionId);
	const assets = useMissionAssets(missionId);
	const dirty = useMissionAssetsDirty(missionId);
	const graph = useMissionGraph(missionId);
	const selected = useSelectedAsset(missionId);
	const activeMap = useActiveMap();
	const missionUndo = useMissionUndoState(missionId);

	// The panel's own keys (`editor-keys.ts`): a key pressed here is not the
	// map's nor the node editor's. Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z (or
	// Ctrl+Y) take a step in the mission's history, as in the other panels.
	const panelId = useId();
	useEffect(() => trackEditorPanels(), []);
	useRevealInList(panelId);
	const canUndo = missionUndo.canUndo;
	const canRedo = missionUndo.canRedo;
	useEffect(() => {
		if (!missionId) return;
		const onKeyDown = (event: KeyboardEvent) => {
			if (!shouldHandleEditorKey(event, panelId)) return;
			const target =
				event.target instanceof Element ? event.target : null;
			const action = editorKeyAction(
				{
					key: event.key,
					ctrlKey: event.ctrlKey,
					metaKey: event.metaKey,
					altKey: event.altKey,
					shiftKey: event.shiftKey,
					inPopup:
						target?.closest('[role="listbox"],[role="menu"]') !=
						null,
				},
				{ canUndo, canRedo },
			);
			if (action !== "undo" && action !== "redo") return;
			event.preventDefault();
			if (action === "undo") undoMission(missionId);
			else redoMission(missionId);
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [missionId, panelId, canUndo, canRedo]);

	const missionsList = useRemoteCall<Record<string, never>, unknown>(
		props.listDef,
	);
	const missionsGet = useRemoteCall<{ mission_id: string }, unknown>(
		props.getDef,
	);
	const missionsSave = useRemoteCall<{ mission: unknown }, unknown>(
		props.saveDef ?? props.listDef,
	);
	const featuresList = useRemoteCall<{ name: string }, unknown>(
		props.featuresListDef ?? props.listDef,
	);
	const { execute: executeMissionsList } = missionsList;
	const { execute: executeMissionsGet } = missionsGet;
	const { execute: executeFeaturesList } = featuresList;
	const { pending, run } = useAsyncAction<string>();
	// Messages belong to the mission they are about: another mission opened
	// here does not show them.
	const [message, setMessage] = useState<{
		missionId: string;
		text: string;
		error: boolean;
	} | null>(null);
	const setError = useCallback(
		(text: string | null) =>
			setMessage(
				text && missionId ? { missionId, text, error: true } : null,
			),
		[missionId],
	);
	const setNotice = useCallback(
		(text: string | null) =>
			setMessage(
				text && missionId ? { missionId, text, error: false } : null,
			),
		[missionId],
	);
	const shown = message && message.missionId === missionId ? message : null;
	const error = shown?.error ? shown.text : null;
	const notice = shown && !shown.error ? shown.text : null;
	const [library, setLibrary] = useState<{
		map: string;
		features: C2Feature[];
	} | null>(null);

	// The mission's assets, when no other panel has loaded them yet.
	useEffect(() => {
		if (!missionId || hasMissionAssets(missionId)) return;
		let cancelled = false;
		void (async () => {
			// A 404 is "no assets stored yet"; a failed read loads nothing.
			const read = storedDocumentOf(
				await executeMissionsGet({
					mission_id: assetsDocId(missionId),
				}),
			);
			if (cancelled) return;
			if (read.kind === "failed") {
				setError(`Could not load the mission's assets: ${read.error}`);
				return;
			}
			if (!hasMissionAssets(missionId))
				adoptStoredAssets(
					missionId,
					read.kind === "found" ? read.document : null,
					activeMap ?? "",
				);
		})();
		return () => {
			cancelled = true;
		};
	}, [missionId, executeMissionsGet, activeMap, setError]);

	// The map's own waypoints, zones and cues: what can be imported.
	const mapName = assets?.map ?? "";
	useEffect(() => {
		if (!mapName || !props.featuresListDef) return;
		let cancelled = false;
		void (async () => {
			const result = await executeFeaturesList({ name: mapName });
			if (cancelled || !result.success) return;
			setLibrary({
				map: mapName,
				features: importableAssets(normalizeMapFeatures(result.data)),
			});
		})();
		return () => {
			cancelled = true;
		};
	}, [mapName, props.featuresListDef, executeFeaturesList]);

	const groups = useMemo(
		() => (assets ? assetTree(assets, graph) : []),
		[assets, graph],
	);

	const show = useCallback(
		(featureId: string) => {
			if (!missionId) return;
			selectContact(null);
			focusAsset({ missionId, featureId });
		},
		[missionId],
	);

	const showContact = useCallback(
		(uid: string) => {
			if (!missionId) return;
			selectAsset(null);
			focusContact({ missionId, uid });
		},
		[missionId],
	);

	const importOne = useCallback(
		(feature: C2Feature) => {
			if (!missionId) return;
			const id = generateMissionId();
			editMissionAssets(
				missionId,
				(current) =>
					importAsset(
						current.map ? current : { ...current, map: mapName },
						feature,
						id,
					).assets,
				{ label: `Import ${feature.properties?.name || "asset"}` },
			);
			selectContact(null);
			selectAsset({ missionId, featureId: id });
			setNotice(null);
		},
		[missionId, mapName, setNotice],
	);

	const data = useMemo<TreeDataItem[]>(() => {
		// The hint is dropped where the row would only truncate it.
		const hint = (text: string | undefined) =>
			narrow || !text ? "" : `: ${text}`;
		const tree: TreeDataItem[] = groups.map((group) => ({
			id: `group:${group.type}`,
			name: `${group.label} (${group.leaves.length})${hint(
				GROUP_HINT[group.type],
			)}`,
			icon: GROUP_ICON[group.type],
			children: group.leaves.map((leaf) => ({
				id: leaf.featureId,
				name:
					leaf.usedBy.length > 0
						? `${leaf.name} · used ${leaf.usedBy.length}×`
						: `${leaf.name} · unused`,
				icon: GROUP_ICON[group.type],
			})),
		}));
		// Only where contacts can be read (or were, by another widget).
		if (props.contactsDef || contacts.loaded)
			tree.push({
				id: "group:contacts",
				name: contacts.loaded
					? `Contacts (${contacts.contacts.length})`
					: "Contacts",
				icon: Radar,
				children: contacts.contacts.map((contact) => ({
					id: `contact:${contact.uid}`,
					name:
						contact.visits.length > 0
							? `${contactName(contact)} · visited`
							: contactName(contact),
					icon: Radar,
				})),
			});
		if (library && library.map === mapName && library.features.length > 0) {
			tree.push({
				id: "group:library",
				// Names the set; the import action is on each row.
				name: `On map ${mapName} (${library.features.length})`,
				icon: Download,
				children: library.features.map((feature) => ({
					id: `library:${assetId(feature)}`,
					name: `${String(feature.properties?.name ?? assetId(feature))} · ${String(feature.properties?.feature_type)}`,
					icon: Download,
					actions: (
						<Button
							size="icon-sm"
							variant="ghost"
							className="any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
							title="Import into mission"
							aria-label="Import into mission"
							onClick={(event) => {
								event.stopPropagation();
								importOne(feature);
							}}
						>
							<Download />
						</Button>
					),
				})),
			});
		}
		return tree;
	}, [
		groups,
		contacts,
		props.contactsDef,
		library,
		mapName,
		importOne,
		narrow,
	]);

	const save = useCallback(() => {
		if (!missionId) return;
		if (!props.saveDef) {
			setError("This C2 cannot save missions.");
			return;
		}
		return run("save", async () => {
			const result = await saveMissionWithGraph(missionId, {
				list: () => executeMissionsList({}),
				get: (documentId) =>
					executeMissionsGet({ mission_id: documentId }),
				save: (doc) => missionsSave.execute({ mission: doc }),
			});
			if (!result.ok) {
				setError(result.error);
				return;
			}
			setError(null);
			setNotice(
				result.keptDirty
					? "Saved. Newer edits are still unsaved."
					: "Mission saved.",
			);
		});
	}, [
		missionId,
		props.saveDef,
		run,
		executeMissionsList,
		executeMissionsGet,
		missionsSave,
		setError,
		setNotice,
	]);

	if (!missionId) {
		// No mission: the map's own features are still listed by layer, so
		// one covered by another can be picked and edited from here.
		return (
			<div
				className={`h-full min-w-0 flex flex-col gap-2 p-3 text-sm ${REVEAL_RING_CLASS}`}
				{...editorPanelProps("assets", panelId)}
			>
				<p className="shrink-0 text-xs text-muted-foreground">
					Select a mission to see its assets.
				</p>
				<ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
					<MapLayersSection />
				</ScrollArea>
			</div>
		);
	}
	if (!assets) {
		return <PanelEmptyState>{error ?? "Loading assets…"}</PanelEmptyState>;
	}

	const selectedContact = selectedContactUid
		? contacts.contacts.find(
				(contact) => contact.uid === selectedContactUid,
			)
		: undefined;
	const selectedFeature =
		!selectedContact && selected ? findAsset(assets, selected) : undefined;
	const treeSelection = selectedContact
		? `contact:${selectedContact.uid}`
		: selected;
	const selectedUses =
		groups
			.flatMap((group) => group.leaves)
			.find((leaf) => leaf.featureId === selected)?.usedBy ?? [];

	return (
		<div
			ref={rootRef}
			className={`h-full min-w-0 flex flex-col gap-2 text-sm ${narrow ? "p-2" : "p-3"} ${REVEAL_RING_CLASS}`}
			{...editorPanelProps("assets", panelId)}
		>
			{props.contactsDef && (
				<MissionContactsWatch
					missionId={missionId}
					def={props.contactsDef}
				/>
			)}
			<div className="flex items-center gap-2 shrink-0 min-w-0">
				<Boxes className="size-4 shrink-0 text-muted-foreground" />
				<span className="truncate min-w-0">
					Map <b>{assets.map || "n/a"}</b>
				</span>
				{/* One badge per thing the tree lists, so the counts and the
				    list agree. */}
				<Badge variant="secondary">
					{assets.features.length} asset
					{assets.features.length === 1 ? "" : "s"}
				</Badge>
				{contacts.loaded && (
					<Badge variant="secondary">
						{contacts.contacts.length} contact
						{contacts.contacts.length === 1 ? "" : "s"}
					</Badge>
				)}
				{dirty && <Badge variant="outline">unsaved</Badge>}
				<div className="ml-auto flex shrink-0 items-center gap-1">
					{/* Outline, not filled: the mission's ONE filled Save is the
					    graph editor's. Both write the same three documents. */}
					<Button
						size="sm"
						variant="outline"
						className="any-pointer-coarse:min-h-11"
						disabled={pending !== null || !props.saveDef}
						onClick={() => void save()}
					>
						{pending === "save" ? (
							<Loader2 className="animate-spin" />
						) : (
							<Save />
						)}
						Save mission
					</Button>
				</div>
			</div>
			{error && (
				<div className="text-xs text-destructive bg-destructive/10 p-2 rounded-md shrink-0 break-words">
					{error}
				</div>
			)}
			{notice && !error && (
				<div className="text-xs text-muted-foreground shrink-0 break-words">
					{notice}
				</div>
			)}
			{/* Radix wraps the viewport's content in a `display: table` div that
			    grows to its widest row, so the tree rows' `truncate` never
			    engaged; forcing it to block keeps every row at the panel's
			    width. */}
			<ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
				{/* Keyed per mission and selection: the tree's selection is its
				    own (uncontrolled), so an asset picked on the map re-seeds
				    it. `expandAll` with a starting id opens every group. */}
				<TreeView
					key={`${missionId}:${treeSelection ?? ""}`}
					// Every row (branch and leaf carry `group`) under a finger.
					className="p-0 any-pointer-coarse:[&_.group]:min-h-11"
					data={data}
					expandAll
					initialSelectedItemId={treeSelection ?? "group:waypoint"}
					onSelectChange={(item) => {
						if (!item || item.id.startsWith("group:")) return;
						if (item.id.startsWith("library:")) return;
						if (item.id.startsWith("contact:")) {
							showContact(item.id.slice("contact:".length));
							return;
						}
						show(item.id);
					}}
				/>
				{assets.features.length === 0 && (
					<p className="pb-2 text-xs text-muted-foreground">
						No assets. Draw one on the mission map or import one
						from the map.
					</p>
				)}
				{contacts.error && (
					<p className="pb-2 text-xs text-warning-text">
						Contacts could not be read: {contacts.error}
					</p>
				)}
				{/* The map's other layers (roads, geofences, risk areas): the
				    mission's waypoints, zones and cues are the tree above. */}
				<MapLayersSection className="border-t pt-2" />
			</ScrollArea>
			{/* Same Radix `display: table` trap as the tree above: the
			    contact's fact list and its measurement table are `w-full` /
			    `break-all`, both of which need a block box to size against. */}
			{selectedContact && (
				<ScrollArea className="max-h-[45%] border-t shrink-0 [&_[data-radix-scroll-area-viewport]>div]:!block">
					<div className="pt-2">
						<ContactDetails
							contact={selectedContact}
							onShow={() => showContact(selectedContact.uid)}
							onClose={() => selectContact(null)}
						/>
					</div>
				</ScrollArea>
			)}
			{selectedFeature && (
				<div className="flex flex-col gap-1.5 border-t pt-2 shrink-0">
					<div className="flex items-center gap-2">
						<Label className="text-[11px]">
							{String(selectedFeature.properties?.feature_type)}
						</Label>
						{/* Keyed on the stored name too: a rename made elsewhere
						    (the map) re-seeds it, so a blur here cannot put
						    the old name back. */}
						<Input
							key={`${selected}:${String(selectedFeature.properties?.name ?? "")}`}
							className="h-7 flex-1 any-pointer-coarse:h-11"
							defaultValue={String(
								selectedFeature.properties?.name ?? "",
							)}
							aria-label="Asset name"
							onBlur={(event) => {
								const name = event.target.value.trim();
								if (!name) {
									event.target.value = String(
										selectedFeature.properties?.name ?? "",
									);
									return;
								}
								editMissionAssets(
									missionId,
									(current) =>
										renameAsset(
											current,
											selected as string,
											name,
										),
									{ label: `Rename ${name}` },
								);
							}}
						/>
						<Button
							size="icon-sm"
							variant="ghost"
							className="text-destructive any-pointer-coarse:min-h-11 any-pointer-coarse:min-w-11"
							title={
								selectedUses.length > 0
									? `Remove from mission (used by ${selectedUses.length} graph node${selectedUses.length === 1 ? "" : "s"})`
									: "Remove from mission"
							}
							aria-label="Remove asset"
							onClick={() => {
								editMissionAssets(
									missionId,
									(current) =>
										removeAsset(
											current,
											selected as string,
										),
									{
										label: `Delete ${selectedFeature.properties?.name || "asset"}`,
									},
								);
								selectAsset(null);
							}}
						>
							<Trash2 />
						</Button>
					</div>
					<span className="text-[11px] text-muted-foreground">
						{selectedUses.length > 0
							? `Used by ${selectedUses.length} graph node${selectedUses.length === 1 ? "" : "s"}.`
							: "Not used by any graph node."}
					</span>
				</div>
			)}
		</div>
	);
}

/** Resolve the call definitions, then render the panel. */
const MissionAssetsWidget: React.FC<MissionAssetsProps> = (props) => {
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
	const featuresListDef = useMemo(
		() => findCall(calls, C2Call.MapFeaturesList),
		[calls],
	);
	const contactsDef = useMemo(
		() => findCall(calls, C2Call.MissionContacts),
		[calls],
	);
	if (!listDef || !getDef) {
		return (
			<PanelEmptyState>
				No C2 datasource. Add a C2 Control datasource.
			</PanelEmptyState>
		);
	}
	return (
		<MissionAssetsBody
			listDef={listDef}
			getDef={getDef}
			saveDef={saveDef}
			featuresListDef={featuresListDef}
			contactsDef={contactsDef}
		/>
	);
};

/**
 * Widget definition for the mission-assets panel.
 * @returns Widget definition.
 */
export function MissionAssetsDefinition(): WidgetDefinition<MissionAssetsProps> {
	// The mission-control page seeds its panels by calling this factory from
	// OUTSIDE render, so it must stay hook-free. It returns JSX (`icon`), which
	// is enough for the React Compiler to take it for a component and give it a
	// `useMemoCache` call — the dev build does exactly that, and the page then
	// dies on "Invalid hook call" before it can apply its layout. Opt out.
	"use no memo";
	return {
		id: "c2-mission-assets-widget",
		name: "C2 Mission Assets",
		description: "The open mission's waypoints, zones, cues and contacts.",
		titleProp: "title",
		icon: <Boxes />,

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
			title: "Assets",
		},
		Component: MissionAssetsWidget,
	} as WidgetDefinition<MissionAssetsProps>;
}
