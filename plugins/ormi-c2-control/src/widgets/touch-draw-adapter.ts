/**
 * terra-draw's MapLibre adapter, with a finger's release taken as a click
 * only when it was a clean tap.
 *
 * What terra-draw 1.31.2 does with a touch (its base adapter, read from the
 * shipped source):
 * - it listens for pointer events on the map canvas and follows the
 *   PRIMARY pointer only (`isPrimary`), whatever its `pointerType`;
 * - a press that moves less than `minPixelDragDistanceDrawing` (8 px while
 *   a shape is being drawn, 1 px before its first point) and is released
 *   is a click, however long it was held;
 * - a press that moves further is a drag; the draw modes ignore a drag
 *   (they are not `editable`), so MapLibre pans the map, and the release
 *   ends the drag without adding a point;
 * - in select mode a drag that starts on a handle disables the map's pan
 *   and moves the handle.
 *
 * So a one-finger drag already pans while Draw is armed. What it did not
 * rule out: a pinch whose first finger barely moved (its release was a
 * click, and added a point where the operator was zooming), a finger held
 * still for a while (a point on release, after the operator had changed
 * their mind), and a long press that opened the menu (a point under the
 * menu). Here the release of a finger or a pen reaches terra-draw as a
 * click only when {@link pressActsAsClick} says it was a clean tap; any
 * other release is dropped and terra-draw is put back to rest, with the
 * map's pan restored. A drag's release always goes through: it ends a
 * handle drag, never adds a point. A mouse is untouched.
 */

import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";

import { type PressOutcome, pressActsAsClick } from "./press-gesture";

type AdapterConfig = ConstructorParameters<
	typeof TerraDrawMapLibreGLAdapter
>[0];

/** The base adapter's drag state (`TerraDrawBaseAdapter._dragState`). */
type DragState = "not-dragging" | "pre-dragging" | "dragging";

/**
 * A MapLibre adapter that asks how each finger's press ended before taking
 * its release as a click.
 */
export class TouchAwareMapLibreAdapter extends TerraDrawMapLibreGLAdapter<unknown> {
	private readonly outcomeOf: (pointerId: number) => PressOutcome | undefined;

	/**
	 * @param config - The MapLibre adapter's own config.
	 * @param outcomeOf - How a pointer's last press ended
	 *   (`PressTracker.outcomeOf`), classified before terra-draw sees the
	 *   release.
	 */
	constructor(
		config: AdapterConfig,
		outcomeOf: (pointerId: number) => PressOutcome | undefined,
	) {
		super(config);
		this.outcomeOf = outcomeOf;
	}

	protected override getDrawEventFromEvent(
		event: PointerEvent | MouseEvent,
		isContextMenu?: boolean,
	) {
		if (
			event.type === "pointerup" &&
			"pointerType" in event &&
			(this._dragState as DragState) !== "dragging" &&
			!pressActsAsClick(
				event.pointerType,
				this.outcomeOf(event.pointerId),
			)
		) {
			// Not a click: leave terra-draw at rest, as a release would.
			this._dragState = "not-dragging";
			this.setDraggability(true);
			return null;
		}
		return super.getDrawEventFromEvent(event, isContextMenu);
	}
}
