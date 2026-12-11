/**
 * Press gestures on the C2 editor's canvases (the mission map and the node
 * editor), read from pointer events so a finger, a pen and a mouse are one
 * code path.
 *
 * Two questions are answered here, and nowhere else:
 * - **Is this a long press?** A primary pointer (finger or pen) held for
 *   {@link LONG_PRESS_MS} without moving more than {@link PRESS_SLOP_PX}
 *   and without a second pointer joining it (a pinch). It opens the same
 *   context menu a right-click opens.
 * - **Was that a clean tap?** A primary press released within
 *   {@link LONG_PRESS_MS}, within {@link PRESS_SLOP_PX} of where it went
 *   down, with no second pointer. Only a clean tap may add a point while
 *   Draw is armed (`touch-draw-adapter.ts`): a held finger, a pinch whose
 *   first finger barely moved, or a press that became a menu is never one.
 *
 * {@link PressTracker} is pure (the clock is handed in) and unit-tested;
 * {@link attachPressGestures} wires it to an element.
 */

/** How long a still press takes to become a long press. */
export const LONG_PRESS_MS = 500;

/**
 * How far (CSS pixels) a press may move and still be a tap or a long press.
 * Above it the press is a drag: a pan, or a handle being moved.
 */
export const PRESS_SLOP_PX = 10;

/** How a primary press ended. */
export type PressOutcome = "tap" | "drag" | "long-press" | "multi" | "slow";

/** The part of a pointer event the tracker reads. */
export interface PressPointer {
	pointerId: number;
	isPrimary: boolean;
	pointerType: string;
	clientX: number;
	clientY: number;
}

interface ActivePress {
	pointerId: number;
	pointerType: string;
	x: number;
	y: number;
	at: number;
	moved: boolean;
	multi: boolean;
	longPressed: boolean;
}

/**
 * Follows one primary press at a time and classifies how it ends.
 */
export class PressTracker {
	private press: ActivePress | null = null;
	private readonly outcomes = new Map<number, PressOutcome>();

	/**
	 * A pointer went down.
	 * @param event - The pointer.
	 * @param now - The time, in milliseconds.
	 */
	down(event: PressPointer, now: number): void {
		if (!event.isPrimary) {
			if (this.press) this.press.multi = true;
			return;
		}
		this.outcomes.delete(event.pointerId);
		this.press = {
			pointerId: event.pointerId,
			pointerType: event.pointerType,
			x: event.clientX,
			y: event.clientY,
			at: now,
			moved: false,
			multi: false,
			longPressed: false,
		};
	}

	/**
	 * A pointer moved.
	 * @param event - The pointer.
	 */
	move(event: PressPointer): void {
		const press = this.press;
		if (!press || event.pointerId !== press.pointerId) return;
		if (
			Math.hypot(event.clientX - press.x, event.clientY - press.y) >
			PRESS_SLOP_PX
		)
			press.moved = true;
	}

	/**
	 * Whether the press under way has become a long press by `now`: held,
	 * still, alone, by a finger or a pen (a mouse has its right button).
	 * @param now - The time, in milliseconds.
	 * @returns True once, at the moment it qualifies; the caller then calls
	 *   {@link markLongPress}.
	 */
	longPressDue(now: number): boolean {
		const press = this.press;
		if (!press || !this.canBecomeLongPress()) return false;
		return now - press.at >= LONG_PRESS_MS;
	}

	/**
	 * Whether the press under way may still become a long press: a finger
	 * or a pen, still, alone, and not one already.
	 * @returns False with no press under way.
	 */
	canBecomeLongPress(): boolean {
		const press = this.press;
		if (!press || press.longPressed || press.moved || press.multi)
			return false;
		return press.pointerType !== "mouse";
	}

	/** The press under way opened a menu: it is not a tap any more. */
	markLongPress(): void {
		if (this.press) this.press.longPressed = true;
	}

	/**
	 * A pointer went up, or was cancelled.
	 * @param event - The pointer.
	 * @param now - The time, in milliseconds.
	 * @returns How the primary press ended; null for any other pointer.
	 */
	up(event: PressPointer, now: number): PressOutcome | null {
		const press = this.press;
		if (!press || event.pointerId !== press.pointerId) return null;
		this.move(event);
		this.press = null;
		const outcome: PressOutcome = press.longPressed
			? "long-press"
			: press.multi
				? "multi"
				: press.moved
					? "drag"
					: now - press.at >= LONG_PRESS_MS
						? "slow"
						: "tap";
		this.outcomes.set(event.pointerId, outcome);
		return outcome;
	}

	/**
	 * How the last press of a pointer ended, once it has.
	 * @param pointerId - The pointer.
	 * @returns The outcome, or undefined while it is down or unknown.
	 */
	outcomeOf(pointerId: number): PressOutcome | undefined {
		return this.outcomes.get(pointerId);
	}

	/**
	 * The press under way: where it went down and on what.
	 * @returns Its pointer id, or null with none.
	 */
	activePointerId(): number | null {
		return this.press?.pointerId ?? null;
	}
}

/**
 * Whether a press may act as a click: a mouse always may (its own button
 * decides), a finger or a pen only on a clean tap.
 * @param pointerType - The event's `pointerType`.
 * @param outcome - How the press ended.
 * @returns True when it is a click.
 */
export function pressActsAsClick(
	pointerType: string,
	outcome: PressOutcome | undefined,
): boolean {
	if (pointerType === "mouse") return true;
	return outcome === "tap";
}

/** Where a long press or a right-click asked for a menu. */
export interface MenuRequest {
	/** Viewport CSS pixels. */
	clientX: number;
	clientY: number;
	/** The element the press went down on. */
	target: Element | null;
}

/** What {@link attachPressGestures} reports. */
export interface PressGestureHandlers {
	/** A long press (finger or pen), or a right-click. */
	onMenu: (request: MenuRequest) => void;
	/**
	 * Whether a right-click there should open the menu; the browser's own
	 * menu is kept away either way. Defaults to always.
	 */
	acceptsContextMenu?: (request: MenuRequest) => boolean;
}

/** How long after a long press its trailing click or context menu is ignored. */
const AFTER_LONG_PRESS_MS = 800;

/**
 * Track the presses on an element: open a menu on a long press or a
 * right-click, and keep a {@link PressTracker} other listeners can read.
 *
 * The listeners are on the capture phase, so the tracker has classified a
 * release before any listener on a child (terra-draw's, on the map canvas)
 * sees it. After a long press, the click and the browser's context menu
 * that may follow the same press are swallowed: the menu is the answer.
 *
 * @param element - The element (the map's canvas container, the graph's
 *   canvas).
 * @param handlers - What to call.
 * @returns The tracker, and a function that detaches everything.
 */
export function attachPressGestures(
	element: HTMLElement,
	handlers: PressGestureHandlers,
): { tracker: PressTracker; detach: () => void } {
	const tracker = new PressTracker();
	let timer: ReturnType<typeof setTimeout> | null = null;
	let downTarget: Element | null = null;
	let last = { x: 0, y: 0 };
	let longPressedAt = Number.NEGATIVE_INFINITY;

	const stopTimer = () => {
		if (timer !== null) clearTimeout(timer);
		timer = null;
	};
	const fire = () => {
		timer = null;
		if (!tracker.longPressDue(performance.now())) return;
		tracker.markLongPress();
		longPressedAt = performance.now();
		handlers.onMenu({
			clientX: last.x,
			clientY: last.y,
			target: downTarget,
		});
	};
	const onDown = (event: PointerEvent) => {
		tracker.down(event, performance.now());
		if (!event.isPrimary) {
			stopTimer();
			return;
		}
		downTarget = event.target instanceof Element ? event.target : null;
		last = { x: event.clientX, y: event.clientY };
		stopTimer();
		if (event.pointerType !== "mouse")
			timer = setTimeout(fire, LONG_PRESS_MS);
	};
	const onMove = (event: PointerEvent) => {
		if (event.pointerId !== tracker.activePointerId()) return;
		tracker.move(event);
		if (!tracker.canBecomeLongPress()) stopTimer();
	};
	const onUp = (event: PointerEvent) => {
		if (event.pointerId === tracker.activePointerId()) stopTimer();
		tracker.up(event, performance.now());
	};
	const recentlyLongPressed = () =>
		performance.now() - longPressedAt < AFTER_LONG_PRESS_MS;
	const onClick = (event: MouseEvent) => {
		if (!recentlyLongPressed()) return;
		event.preventDefault();
		event.stopPropagation();
	};
	const onContextMenu = (event: MouseEvent) => {
		// A device that answers a long press with its own context menu
		// event: the long press already opened ours.
		if (recentlyLongPressed()) {
			event.preventDefault();
			return;
		}
		const request = {
			clientX: event.clientX,
			clientY: event.clientY,
			target: event.target instanceof Element ? event.target : null,
		};
		if (
			handlers.acceptsContextMenu &&
			!handlers.acceptsContextMenu(request)
		)
			return;
		event.preventDefault();
		handlers.onMenu(request);
	};

	const capture = { capture: true } as const;
	element.addEventListener("pointerdown", onDown, capture);
	element.addEventListener("pointermove", onMove, capture);
	element.addEventListener("pointerup", onUp, capture);
	element.addEventListener("pointercancel", onUp, capture);
	element.addEventListener("click", onClick, capture);
	element.addEventListener("contextmenu", onContextMenu, capture);
	return {
		tracker,
		detach: () => {
			stopTimer();
			element.removeEventListener("pointerdown", onDown, capture);
			element.removeEventListener("pointermove", onMove, capture);
			element.removeEventListener("pointerup", onUp, capture);
			element.removeEventListener("pointercancel", onUp, capture);
			element.removeEventListener("click", onClick, capture);
			element.removeEventListener("contextmenu", onContextMenu, capture);
		},
	};
}
