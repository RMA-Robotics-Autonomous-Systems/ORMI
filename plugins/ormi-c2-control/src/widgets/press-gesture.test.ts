import { describe, expect, test } from "bun:test";

import {
	LONG_PRESS_MS,
	PRESS_SLOP_PX,
	PressTracker,
	pressActsAsClick,
	type PressPointer,
} from "./press-gesture";

function finger(
	x: number,
	y: number,
	options: Partial<PressPointer> = {},
): PressPointer {
	return {
		pointerId: 1,
		isPrimary: true,
		pointerType: "touch",
		clientX: x,
		clientY: y,
		...options,
	};
}

describe("PressTracker", () => {
	test("a short, still press is a clean tap", () => {
		const t = new PressTracker();
		t.down(finger(100, 100), 0);
		t.move(finger(103, 104));
		expect(t.up(finger(103, 104), 120)).toBe("tap");
		expect(t.outcomeOf(1)).toBe("tap");
	});

	test("moving past the slop makes a drag, even when it comes back", () => {
		const t = new PressTracker();
		t.down(finger(100, 100), 0);
		t.move(finger(100 + PRESS_SLOP_PX + 1, 100));
		t.move(finger(100, 100));
		expect(t.up(finger(100, 100), 150)).toBe("drag");
	});

	test("a second finger makes the press a pinch, never a tap", () => {
		const t = new PressTracker();
		t.down(finger(100, 100), 0);
		t.down(finger(200, 200, { pointerId: 2, isPrimary: false }), 10);
		// The second finger lifting is not the press ending.
		expect(
			t.up(finger(200, 200, { pointerId: 2, isPrimary: false }), 80),
		).toBe(null);
		expect(t.up(finger(101, 100), 120)).toBe("multi");
	});

	test("a still finger becomes a long press at the threshold, once", () => {
		const t = new PressTracker();
		t.down(finger(100, 100), 0);
		expect(t.longPressDue(LONG_PRESS_MS - 1)).toBe(false);
		expect(t.longPressDue(LONG_PRESS_MS)).toBe(true);
		t.markLongPress();
		expect(t.longPressDue(LONG_PRESS_MS + 100)).toBe(false);
		expect(t.up(finger(100, 100), LONG_PRESS_MS + 200)).toBe("long-press");
	});

	test("movement or a second finger rules a long press out", () => {
		const moved = new PressTracker();
		moved.down(finger(0, 0), 0);
		moved.move(finger(PRESS_SLOP_PX + 1, 0));
		expect(moved.canBecomeLongPress()).toBe(false);
		expect(moved.longPressDue(LONG_PRESS_MS * 2)).toBe(false);

		const pinch = new PressTracker();
		pinch.down(finger(0, 0), 0);
		pinch.down(finger(50, 50, { pointerId: 2, isPrimary: false }), 5);
		expect(pinch.longPressDue(LONG_PRESS_MS * 2)).toBe(false);
	});

	test("a pen long-presses like a finger; a mouse never does", () => {
		const pen = new PressTracker();
		pen.down(finger(0, 0, { pointerType: "pen" }), 0);
		expect(pen.longPressDue(LONG_PRESS_MS)).toBe(true);

		const mouse = new PressTracker();
		mouse.down(finger(0, 0, { pointerType: "mouse" }), 0);
		expect(mouse.canBecomeLongPress()).toBe(false);
		expect(mouse.longPressDue(LONG_PRESS_MS * 4)).toBe(false);
	});

	test("a still press held past the threshold without a menu is slow, not a tap", () => {
		const t = new PressTracker();
		t.down(finger(0, 0), 0);
		expect(t.up(finger(0, 0), LONG_PRESS_MS + 50)).toBe("slow");
	});

	test("the outcome is forgotten when the same pointer goes down again", () => {
		const t = new PressTracker();
		t.down(finger(0, 0), 0);
		t.up(finger(0, 0), 50);
		t.down(finger(0, 0), 100);
		expect(t.outcomeOf(1)).toBeUndefined();
	});

	test("a cancelled press (the browser took the touch) is classified like a release", () => {
		const t = new PressTracker();
		t.down(finger(0, 0), 0);
		t.move(finger(40, 0));
		expect(t.up(finger(40, 0), 60)).toBe("drag");
	});
});

describe("pressActsAsClick", () => {
	test("a mouse release is always a click", () => {
		expect(pressActsAsClick("mouse", undefined)).toBe(true);
		expect(pressActsAsClick("mouse", "drag")).toBe(true);
	});

	test("a finger or a pen clicks only on a clean tap", () => {
		for (const type of ["touch", "pen"]) {
			expect(pressActsAsClick(type, "tap")).toBe(true);
			for (const outcome of [
				"drag",
				"multi",
				"long-press",
				"slow",
				undefined,
			] as const)
				expect(pressActsAsClick(type, outcome)).toBe(false);
		}
	});
});
