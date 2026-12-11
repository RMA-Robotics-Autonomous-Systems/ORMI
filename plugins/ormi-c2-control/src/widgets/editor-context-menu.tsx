"use client";

import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@workspace/ui/components/dropdown-menu";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** One action of an editor context menu. */
export interface EditorMenuItem {
	/** Stable key. */
	id: string;
	label: string;
	icon?: ReactNode;
	/** Shown in the destructive colour. */
	destructive?: boolean;
	onSelect: () => void;
}

/** An open editor context menu: where, about what, and what it offers. */
export interface EditorMenuState {
	/** Viewport CSS pixels of the press or the right-click. */
	clientX: number;
	clientY: number;
	/**
	 * What it was opened in (a mission, a map and mode): a caller shows the
	 * menu only while that is still what it shows.
	 */
	scope?: string;
	/** What the menu is about (a feature's or a node's name). */
	title: string;
	items: EditorMenuItem[];
}

/**
 * The context menu of the C2 editor's canvases: the actions a right-click
 * offers on a map feature or a graph node, opened by a right-click or by a
 * long press (`press-gesture.ts`). Every action in it is also reachable
 * without it (a click, a toolbar or card button, a key).
 *
 * A Radix dropdown anchored on an empty point at the press, offset so the
 * finger that opened it is not over its first item. Radix owns its keys:
 * arrows move, Enter picks, Escape closes (and, being a `role="menu"`, the
 * editor's own Escape leaves it alone: `editorKeyAction` `inPopup`).
 *
 * @param props.menu - The open menu, or null for none.
 * @param props.onClose - Called when it closes, picked or dismissed.
 */
export function EditorContextMenu(props: {
	menu: EditorMenuState | null;
	onClose: () => void;
}) {
	const { menu, onClose } = props;
	if (!menu || typeof document === "undefined") return null;
	return createPortal(
		<DropdownMenu
			open
			modal={false}
			onOpenChange={(open) => {
				if (!open) onClose();
			}}
		>
			<DropdownMenuTrigger asChild>
				<span
					aria-hidden
					style={{
						position: "fixed",
						left: menu.clientX,
						top: menu.clientY,
						width: 0,
						height: 0,
					}}
				/>
			</DropdownMenuTrigger>
			<DropdownMenuContent
				aria-label={`Actions for ${menu.title}`}
				side="bottom"
				align="start"
				sideOffset={12}
				alignOffset={12}
				className="min-w-44"
				onCloseAutoFocus={(event) => event.preventDefault()}
			>
				<DropdownMenuLabel className="max-w-64 truncate text-xs text-muted-foreground">
					{menu.title}
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				{menu.items.map((item) => (
					<DropdownMenuItem
						key={item.id}
						variant={item.destructive ? "destructive" : "default"}
						className="any-pointer-coarse:min-h-11"
						onSelect={() => item.onSelect()}
					>
						{item.icon}
						{item.label}
					</DropdownMenuItem>
				))}
			</DropdownMenuContent>
		</DropdownMenu>,
		document.body,
	);
}
