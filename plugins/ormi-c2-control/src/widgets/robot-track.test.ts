import { describe, expect, it } from "bun:test";

import {
	BREADCRUMB_MAX_JUMP_M,
	appendBreadcrumb,
	parseAutonomyTrajectory,
} from "./robot-track";

describe("parseAutonomyTrajectory", () => {
	/** A `geographic_msgs/GeoPoint` as rosbridge delivers it (NaN altitude → null). */
	const geo = (longitude: unknown, latitude: unknown) => ({
		latitude,
		longitude,
		altitude: null,
	});

	/** An `autonomy_msgs/msg/AutonomyTrajectory` as rosbridge delivers it. */
	const msg = (points: unknown[]) => ({
		autonomy_objective_id: {
			uuid: [
				18, 52, 86, 120, 154, 188, 222, 240, 17, 34, 51, 68, 85, 102,
				119, 136,
			],
		},
		points,
	});

	it("reads points as [longitude, latitude] in driving order", () => {
		expect(
			parseAutonomyTrajectory(
				msg([
					geo(4.39, 50.84),
					geo(4.3905, 50.8405),
					geo(4.391, 50.841),
				]),
			),
		).toEqual([
			[4.39, 50.84],
			[4.3905, 50.8405],
			[4.391, 50.841],
		]);
	});

	it("ignores altitude, whether NaN, null or a number", () => {
		expect(
			parseAutonomyTrajectory(
				msg([
					{ latitude: 50.84, longitude: 4.39, altitude: Number.NaN },
					{ latitude: 50.841, longitude: 4.391, altitude: 12.5 },
				]),
			),
		).toEqual([
			[4.39, 50.84],
			[4.391, 50.841],
		]);
	});

	it("drops invalid points and needs two valid ones", () => {
		expect(
			parseAutonomyTrajectory(
				msg([
					geo(4.39, 50.84),
					geo(200, 50),
					geo("4.391", 50.841),
					geo(4.391, Number.NaN),
					null,
					[4.391, 50.841],
				]),
			),
		).toBeNull();
		expect(
			parseAutonomyTrajectory(
				msg([geo(4.39, 50.84), geo(4.39, 95), geo(4.391, 50.841)]),
			),
		).toEqual([
			[4.39, 50.84],
			[4.391, 50.841],
		]);
	});

	it("returns null for an empty plan and for junk", () => {
		expect(parseAutonomyTrajectory(msg([]))).toBeNull();
		expect(parseAutonomyTrajectory(null)).toBeNull();
		expect(parseAutonomyTrajectory("[]")).toBeNull();
		expect(parseAutonomyTrajectory({ points: "nope" })).toBeNull();
	});
});

describe("appendBreadcrumb", () => {
	/** ~0.111 m of latitude per 1e-6 degree. */
	const at = (dLatMicro: number): [number, number] => [
		4.39,
		50.84 + dLatMicro * 1e-6,
	];

	it("starts a trail with the first fix", () => {
		expect(appendBreadcrumb([], at(0))).toEqual([at(0)]);
	});

	it("drops fixes closer than 0.5 m and returns the same array", () => {
		const trail = [at(0)];
		// 3e-6 deg ≈ 0.33 m.
		expect(appendBreadcrumb(trail, at(3))).toBe(trail);
	});

	it("keeps a fix 0.5 m or more away (measured from the last KEPT point)", () => {
		let trail: [number, number][] = [at(0)];
		trail = appendBreadcrumb(trail, at(3)); // 0.33 m → dropped
		trail = appendBreadcrumb(trail, at(6)); // 0.67 m from the kept one → kept
		expect(trail).toEqual([at(0), at(6)]);
	});

	it("never mutates the input", () => {
		const trail: [number, number][] = [at(0)];
		const next = appendBreadcrumb(trail, at(10));
		expect(trail).toHaveLength(1);
		expect(next).not.toBe(trail);
	});

	it("caps the length, dropping the oldest points", () => {
		let trail: [number, number][] = [];
		for (let i = 0; i < 10; i++) {
			trail = appendBreadcrumb(trail, at(i * 10), { maxPoints: 4 });
		}
		expect(trail).toEqual([at(60), at(70), at(80), at(90)]);
	});

	it("restarts after a jump instead of drawing across the map", () => {
		const far: [number, number] = [
			4.39,
			50.84 + (BREADCRUMB_MAX_JUMP_M + 50) / 111_195,
		];
		expect(appendBreadcrumb([at(0), at(10)], far)).toEqual([far]);
	});

	it("ignores a non-geographic fix", () => {
		const trail = [at(0)];
		expect(appendBreadcrumb(trail, [Number.NaN, 50])).toBe(trail);
		expect(appendBreadcrumb(trail, [500, 50])).toBe(trail);
	});
});
