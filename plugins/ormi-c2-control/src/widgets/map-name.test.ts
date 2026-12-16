import { describe, expect, it } from "bun:test";

import {
	checkNewMapName,
	mapCollectionForName,
	newMapNameMessage,
} from "./map-name";

describe("mapCollectionForName", () => {
	it("folds the way the C2's db server does", () => {
		expect(mapCollectionForName("test")).toBe("map_test");
		expect(mapCollectionForName("Test")).toBe("map_test");
		expect(mapCollectionForName("  Test  ")).toBe("map_test");
		expect(mapCollectionForName("My Map")).toBe("map_my_map");
		expect(mapCollectionForName("my-map")).toBe("map_my_map");
		expect(mapCollectionForName("my -- map")).toBe("map_my_map");
		expect(mapCollectionForName("__Zone_A__")).toBe("map_zone_a");
		expect(mapCollectionForName("Zone_A_2")).toBe("map_zone_a_2");
		expect(mapCollectionForName("Café")).toBe("map_caf");
		expect(mapCollectionForName("!!!")).toBe("map_");
	});
});

describe("checkNewMapName", () => {
	const maps = [{ name: "test", collection: "map_test" }, { name: "Zone A" }];

	it("refuses an empty or blank name", () => {
		expect(checkNewMapName("", maps)).toEqual({
			ok: false,
			reason: "empty",
		});
		expect(checkNewMapName("   ", maps)).toEqual({
			ok: false,
			reason: "empty",
		});
	});

	it("accepts a new name, trimmed", () => {
		expect(checkNewMapName("  North field ", maps)).toEqual({
			ok: true,
			name: "North field",
		});
		expect(checkNewMapName("anything", [])).toEqual({
			ok: true,
			name: "anything",
		});
	});

	it("names the existing map a different case folds onto", () => {
		expect(checkNewMapName("Test", maps)).toEqual({
			ok: false,
			reason: "exists",
			existing: "test",
		});
	});

	it("refuses the exact name", () => {
		expect(checkNewMapName("test", maps)).toEqual({
			ok: false,
			reason: "exists",
			existing: "test",
		});
	});

	it("folds an entry without a stored collection from its name", () => {
		expect(checkNewMapName("zone-a", maps)).toEqual({
			ok: false,
			reason: "exists",
			existing: "Zone A",
		});
	});

	it("compares the stored collection, not the name, when there is one", () => {
		// A map created under an older folding keeps its own collection.
		const legacy = [{ name: "Old", collection: "map_legacy" }];
		expect(checkNewMapName("legacy", legacy)).toEqual({
			ok: false,
			reason: "exists",
			existing: "Old",
		});
		expect(checkNewMapName("old", legacy)).toEqual({
			ok: true,
			name: "old",
		});
	});
});

describe("newMapNameMessage", () => {
	it("says which map a name matches", () => {
		expect(
			newMapNameMessage({
				ok: false,
				reason: "exists",
				existing: "test",
			}),
		).toBe("A map named “test” already exists.");
	});

	it("says nothing for a valid or empty name", () => {
		expect(newMapNameMessage({ ok: true, name: "x" })).toBeNull();
		expect(newMapNameMessage({ ok: false, reason: "empty" })).toBeNull();
	});
});
