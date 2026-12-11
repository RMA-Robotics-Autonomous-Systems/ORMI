import { describe, expect, test } from "bun:test";

import { listRowSelector } from "./reveal-in-list";

describe("listRowSelector", () => {
	test("an asset is its row in the mission's tree", () => {
		expect(
			listRowSelector({ kind: "asset", missionId: "m", id: "wp-1" }),
		).toBe('[data-tree-item-id="wp-1"]');
	});

	test("a map feature is its row in the layer list", () => {
		expect(
			listRowSelector({ kind: "map-feature", map: "site", id: "g-1" }),
		).toBe('[data-map-feature-id="g-1"]');
	});

	test("an id with quotes stays one attribute value", () => {
		expect(
			listRowSelector({ kind: "map-feature", map: "site", id: 'a"b' }),
		).toBe('[data-map-feature-id="a\\"b"]');
	});

	test("nodes and links are in no list", () => {
		expect(
			listRowSelector({ kind: "node", missionId: "m", id: "n" }),
		).toBeNull();
		expect(
			listRowSelector({ kind: "edge", missionId: "m", id: "e" }),
		).toBeNull();
	});
});
