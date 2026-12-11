"use client";

import { useEffect } from "react";

import { type SelItem, subscribeReveal } from "../state/editor-selection-store";
import { EDITOR_PANEL_ID_ATTRIBUTE } from "./editor-keys";

/** How long a row revealed by "Show in list" stays marked. */
export const REVEAL_MARK_MS = 2000;

/** The attribute a revealed row carries while it is marked. */
export const REVEALED_ATTRIBUTE = "data-revealed";

/**
 * The selector of the row that lists an item in the Assets panel: an asset
 * in the mission's tree (`data-tree-item-id`, from `@workspace/ui`'s tree
 * view) or a map feature in the map's layer list (`data-map-feature-id`).
 * @param item - The item.
 * @returns The selector, or null for a kind no list shows.
 */
export function listRowSelector(item: SelItem): string | null {
	const id = JSON.stringify(item.id);
	if (item.kind === "asset") return `[data-tree-item-id=${id}]`;
	if (item.kind === "map-feature") return `[data-map-feature-id=${id}]`;
	return null;
}

/**
 * React hook: "Show in list" from the map's menu. The row of the item is
 * scrolled into view in this panel, focused when it takes focus, and marked
 * for {@link REVEAL_MARK_MS}. Nothing is selected.
 * @param panelId - The panel's id ({@link EDITOR_PANEL_ID_ATTRIBUTE}).
 */
export function useRevealInList(panelId: string): void {
	useEffect(() => {
		const timers = new Set<ReturnType<typeof setTimeout>>();
		const unsubscribe = subscribeReveal(({ item, from }) => {
			if (from !== "map") return;
			const selector = listRowSelector(item);
			if (!selector) return;
			const panel = document.querySelector(
				`[${EDITOR_PANEL_ID_ATTRIBUTE}=${JSON.stringify(panelId)}]`,
			);
			const row = panel?.querySelector<HTMLElement>(selector);
			if (!row) return;
			row.scrollIntoView({ block: "nearest" });
			if (row.tabIndex >= 0) row.focus({ preventScroll: true });
			row.setAttribute(REVEALED_ATTRIBUTE, "");
			const timer = setTimeout(() => {
				timers.delete(timer);
				row.removeAttribute(REVEALED_ATTRIBUTE);
			}, REVEAL_MARK_MS);
			timers.add(timer);
		});
		return () => {
			unsubscribe();
			for (const timer of timers) clearTimeout(timer);
		};
	}, [panelId]);
}
