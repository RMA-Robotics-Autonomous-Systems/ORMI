import {
	type CDPSession,
	expect,
	type Locator,
	type Page,
	test,
} from "@playwright/test";

import {
	blockExternalRequests,
	jumpTo,
	openMissionControl,
	renderedAt,
	toLngLat,
	toScreen,
	waitForIdleMap,
} from "./c2-page";
import { FakeC2, type FakeFeature, type Position } from "./fake-c2";
import {
	graphNodes,
	graphPanel,
	nodeButton,
	openMission,
} from "./mission-harness";

/**
 * The C2 editor under a finger, driven with REAL touch input: Chrome's
 * `Input.dispatchTouchEvent` over CDP, which goes through the browser's own
 * touch pipeline (pointer events with `pointerType: "touch"`, touch events,
 * and the click the gesture detector derives from a tap), the way AGENTS.md
 * asks on-screen touch work to be verified. Never a synthetic click.
 *
 * The context has `hasTouch: true`, which turns on Chrome's touch emulation.
 * That alone is what makes `(any-pointer: coarse)` match, so the coarse
 * sizes are measured under it with nothing else overridden (asserted in the
 * first test, so a Chrome that stops doing this fails loudly). Its limits:
 * the mouse is still present (a desktop with a touchscreen, which is also a
 * real target), and the emulated digitiser has no contact area or pressure.
 */

test.use({ hasTouch: true });

const MAP_NAME = "e2e-site";
const FEATURE_ID = "e2e-geofence-0001";
const SITE: Position = [4.396, 50.844];
const SITE_ZOOM = 17.5;

function offset(dxMetres: number, dyMetres: number): Position {
	const mPerDegLat = 111_320;
	const mPerDegLng = mPerDegLat * Math.cos((SITE[1] * Math.PI) / 180);
	const round = (v: number) => Math.round(v * 1e7) / 1e7;
	return [
		round(SITE[0] + dxMetres / mPerDegLng),
		round(SITE[1] + dyMetres / mPerDegLat),
	];
}

const CORNERS: Position[] = [
	offset(-120, -80),
	offset(120, -90),
	offset(140, 40),
	offset(0, 100),
	offset(-130, 60),
];

function siteBoundary(): FakeFeature {
	return {
		type: "Feature",
		properties: {
			feature_id: FEATURE_ID,
			name: "Site boundary",
			feature_type: "geofence",
		},
		geometry: { type: "Polygon", coordinates: [[...CORNERS, CORNERS[0]!]] },
	};
}

/** Corners of a new area inside the site, clear of the boundary. */
const PIT: Position[] = [offset(-70, -45), offset(-10, -45), offset(-10, 15)];

type Point = { x: number; y: number };

/** Real touch input, through the browser's own touch pipeline. */
class Finger {
	private constructor(
		private readonly cdp: CDPSession,
		private readonly page: Page,
	) {}

	static async on(page: Page): Promise<Finger> {
		return new Finger(await page.context().newCDPSession(page), page);
	}

	private async send(
		type: "touchStart" | "touchMove" | "touchEnd" | "touchCancel",
		points: Point[],
	): Promise<void> {
		await this.cdp.send("Input.dispatchTouchEvent", {
			type,
			touchPoints: points.map((p, id) => ({
				x: Math.round(p.x),
				y: Math.round(p.y),
				id,
			})),
		});
	}

	/** A quick, still tap. */
	async tap(at: Point): Promise<void> {
		await this.send("touchStart", [at]);
		await this.send("touchEnd", []);
		// The click Chrome derives from the tap arrives after the release.
		await this.page.waitForTimeout(80);
	}

	/** A tap on the middle of an element. */
	async tapOn(target: Locator): Promise<void> {
		const box = await target.boundingBox();
		expect(box, "the element to tap is laid out").not.toBeNull();
		await this.tap({
			x: box!.x + box!.width / 2,
			y: box!.y + box!.height / 2,
		});
	}

	/** A finger held still for `ms`, then lifted. */
	async hold(at: Point, ms = 750): Promise<void> {
		await this.send("touchStart", [at]);
		await this.page.waitForTimeout(ms);
		await this.send("touchEnd", []);
		await this.page.waitForTimeout(80);
	}

	/** One finger dragged in small steps. */
	async drag(from: Point, to: Point, steps = 14): Promise<void> {
		await this.send("touchStart", [from]);
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			await this.send("touchMove", [
				{
					x: from.x + (to.x - from.x) * t,
					y: from.y + (to.y - from.y) * t,
				},
			]);
			await this.page.waitForTimeout(16);
		}
		await this.send("touchEnd", []);
		await this.page.waitForTimeout(80);
	}

	/**
	 * A pinch: the first finger stays put, the second moves away from it, as
	 * an operator zooms in with a thumb planted.
	 */
	async pinchOpen(anchor: Point, second: Point, spread = 120): Promise<void> {
		await this.send("touchStart", [anchor]);
		await this.send("touchStart", [anchor, second]);
		const steps = 12;
		for (let i = 1; i <= steps; i++) {
			const t = i / steps;
			await this.send("touchMove", [
				anchor,
				{ x: second.x + spread * t, y: second.y + spread * t },
			]);
			await this.page.waitForTimeout(16);
		}
		await this.send("touchEnd", [anchor]);
		await this.send("touchEnd", []);
		await this.page.waitForTimeout(80);
	}
}

interface Harness {
	fake: FakeC2;
	refused: string[];
}

async function openSite(
	page: Page,
	baseURL: string,
	options: { assets?: boolean } = {},
): Promise<Harness> {
	const fake = new FakeC2();
	fake.seedMap(MAP_NAME, [siteBoundary()]);
	const refused = await blockExternalRequests(page, baseURL);
	await fake.install(page);
	await openMissionControl(page, MAP_NAME, options);
	await expect
		.poll(() => fake.requestsTo("GET", `/maps/${MAP_NAME}/features`).length)
		.toBeGreaterThan(0);
	await waitForIdleMap(page);
	await jumpTo(page, SITE, SITE_ZOOM);
	const [centre] = await toScreen(page, [SITE]);
	await expect
		.poll(async () =>
			(await renderedAt(page, centre!, "c2-features")).some(
				(hit) => hit.properties.feature_id === FEATURE_ID,
			),
		)
		.toBe(true);
	return { fake, refused };
}

function editCard(page: Page): Locator {
	return page.getByPlaceholder("Feature name").locator("xpath=..");
}

function drawButton(page: Page): Locator {
	return page.getByRole("button", { name: "Draw", exact: true });
}

function finishButton(page: Page): Locator {
	return page
		.getByRole("status", { name: "Draw", exact: true })
		.getByRole("button", { name: "Finish", exact: true });
}

function featureMenu(page: Page, name: string): Locator {
	return page.getByRole("menu", { name: `Actions for ${name}` });
}

/** The map's camera centre, `[lng, lat]`. */
async function mapCentre(page: Page): Promise<Position> {
	return page.evaluate(() => {
		const c = (
			window as unknown as {
				__e2eMap: { getCenter(): { lng: number; lat: number } };
			}
		).__e2eMap.getCenter();
		return [c.lng, c.lat] as Position;
	});
}

function last<T>(items: T[]): T {
	expect(items.length).toBeGreaterThan(0);
	return items[items.length - 1]!;
}

function near(a: Position, b: Position, tolerance = 1e-5): boolean {
	return (
		Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance
	);
}

function outerRing(body: unknown): Position[] {
	const feature = body as FakeFeature;
	expect(feature.geometry.type).toBe("Polygon");
	return (feature.geometry.coordinates as Position[][])[0]!;
}

function expectNoStrayRequests({ fake, refused }: Harness): void {
	expect(
		fake.unhandled.map((r) => `${r.method} ${r.path}`),
		"C2 requests the fake does not implement",
	).toEqual([]);
	expect(
		fake.unauthorized.map((r) => `${r.method} ${r.path}`),
		"C2 requests without the token",
	).toEqual([]);
	expect(refused, "requests to hosts outside the test").toEqual([]);
}

function expectNoWrites(fake: FakeC2): void {
	for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
		expect(
			fake.requestsTo(method, "/").map((r) => r.path),
			`${method} requests`,
		).toEqual([]);
	}
}

/** Switch to the map editor and choose a polygon type for the next draw. */
async function prepareAreaDraw(page: Page, finger: Finger): Promise<void> {
	await finger.tapOn(
		page.getByRole("radio", { name: "Map editor", exact: true }),
	);
	await expect(
		page.getByRole("radio", { name: "Map editor", exact: true }),
	).toHaveAttribute("data-state", "on");
	await finger.tapOn(
		page.getByRole("combobox", { name: "Feature type to draw" }),
	);
	await finger.tapOn(
		page.getByRole("option", { name: "Risk (area)", exact: true }),
	);
	await expect(
		page.getByRole("radio", { name: "Polygon", exact: true }),
	).toHaveAttribute("data-state", "on");
}

async function armDraw(page: Page, finger: Finger): Promise<void> {
	await finger.tapOn(drawButton(page));
	await expect(drawButton(page)).toHaveAttribute("aria-pressed", "true");
	await expect(finishButton(page)).toBeDisabled();
}

/** Tap three corners, Finish, name it, Save: exactly one POST of those corners. */
async function drawPitByTouch(
	page: Page,
	finger: Finger,
	fake: FakeC2,
): Promise<void> {
	for (const point of await toScreen(page, PIT)) await finger.tap(point);
	await expect(finishButton(page)).toBeEnabled();
	await finger.tapOn(finishButton(page));
	await expect(editCard(page)).toBeVisible();
	await page.getByPlaceholder("Feature name").fill("Spoil heap");
	await finger.tapOn(
		editCard(page).getByRole("button", { name: "Save", exact: true }),
	);
	await expect
		.poll(
			() => fake.requestsTo("POST", `/maps/${MAP_NAME}/features`).length,
		)
		.toBe(1);
	await page.waitForTimeout(300);
	expect(fake.requestsTo("POST", `/maps/${MAP_NAME}/features`)).toHaveLength(
		1,
	);
	const ring = outerRing(
		last(fake.requestsTo("POST", `/maps/${MAP_NAME}/features`)).body,
	);
	// The three tapped corners and the closing position, nothing else.
	expect(ring).toHaveLength(PIT.length + 1);
	for (const [i, corner] of PIT.entries())
		expect(near(ring[i]!, corner), `corner ${i} where it was tapped`).toBe(
			true,
		);
}

/** Height and width of an element's box. */
async function sizeOf(
	target: Locator,
): Promise<{ width: number; height: number }> {
	await expect(target).toBeVisible();
	return target.evaluate((el) => {
		const r = el.getBoundingClientRect();
		return { width: r.width, height: r.height };
	});
}

test.describe("C2 editor under a finger: the map", () => {
	test("the touch emulation is a coarse pointer, and the key controls are 44 px", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!, { assets: true });
		const finger = await Finger.on(page);
		expect(
			await page.evaluate(
				() => matchMedia("(any-pointer: coarse)").matches,
			),
			"hasTouch makes Chrome report a coarse pointer",
		).toBe(true);

		const tall = async (name: string, target: Locator) => {
			const size = await sizeOf(target);
			expect(size.height, `${name} height`).toBeGreaterThanOrEqual(44);
			return size;
		};
		const square = async (name: string, target: Locator) => {
			const size = await tall(name, target);
			expect(size.width, `${name} width`).toBeGreaterThanOrEqual(44);
		};

		await tall(
			"Map editor toggle",
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		await finger.tapOn(
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		await tall("Draw", drawButton(page));
		await square("Snap", page.getByRole("button", { name: "Snap" }));
		await tall(
			"Feature type to draw",
			page.getByRole("combobox", { name: "Feature type to draw" }),
		);
		await square(
			"a layer's hide toggle",
			page.getByRole("button", { name: /^(Hide|Show) / }).first(),
		);
		await square(
			"a feature's checkbox area",
			page
				.getByRole("checkbox", { name: "Select Site boundary" })
				.locator("xpath=ancestor::label"),
		);
		await tall(
			"a feature row",
			page.locator(`[data-map-feature-id="${FEATURE_ID}"]`),
		);

		await armDraw(page, finger);
		await tall("Finish", finishButton(page));
		await finger.tapOn(drawButton(page));
		await expect(drawButton(page)).toHaveAttribute("aria-pressed", "false");

		const [centre] = await toScreen(page, [SITE]);
		await finger.tap(centre!);
		await expect(editCard(page)).toBeVisible();
		await tall(
			"edit card Save",
			editCard(page).getByRole("button", { name: "Save", exact: true }),
		);
		await square(
			"edit card Delete",
			page.getByRole("button", { name: "Delete feature" }),
		);
		await tall("edit card name", page.getByPlaceholder("Feature name"));
		expectNoWrites(harness.fake);
		expectNoStrayRequests(harness);
	});

	test("a tap on a feature opens it for editing", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const finger = await Finger.on(page);
		await finger.tapOn(
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		const [centre] = await toScreen(page, [SITE]);
		await finger.tap(centre!);
		await expect(editCard(page)).toBeVisible();
		await expect(page.getByText("Editing Site boundary")).toBeVisible();
		expectNoWrites(harness.fake);
		expectNoStrayRequests(harness);
	});

	test("a long press opens the feature's menu; Delete asks, then deletes once", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const { fake } = harness;
		const finger = await Finger.on(page);
		await finger.tapOn(
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		const [centre] = await toScreen(page, [SITE]);
		const before = await mapCentre(page);

		await finger.hold(centre!);
		const menu = featureMenu(page, "Site boundary");
		await expect(menu).toBeVisible();
		for (const item of [
			"Edit",
			"Add to selection",
			"Show in list",
			"Delete",
		])
			await expect(
				menu.getByRole("menuitem", { name: item, exact: true }),
			).toBeVisible();
		// The press was a menu, not a click: nothing opened, nothing moved.
		await expect(editCard(page)).toBeHidden();
		expect(near(await mapCentre(page), before, 1e-9)).toBe(true);
		// The menu sits beside the finger, not under it.
		const box = (await menu.boundingBox())!;
		expect(
			centre!.x < box.x || centre!.y < box.y,
			"the finger is outside the menu",
		).toBe(true);

		await finger.tapOn(
			menu.getByRole("menuitem", { name: "Delete", exact: true }),
		);
		const dialog = page.getByRole("alertdialog");
		await expect(dialog).toBeVisible();
		await expect(dialog).toContainText("Site boundary");
		expectNoWrites(fake);
		await finger.tapOn(
			dialog.getByRole("button", { name: "Delete", exact: true }),
		);
		await expect
			.poll(
				() =>
					fake.requestsTo("DELETE", `/maps/${MAP_NAME}/features/`)
						.length,
			)
			.toBe(1);
		expect(fake.feature(MAP_NAME, FEATURE_ID)).toBeUndefined();
		expect(fake.requestsTo("PUT", `/maps/${MAP_NAME}/features/`)).toEqual(
			[],
		);
		// After the long press the map is not left in a drag: a drag pans.
		await expect(dialog).toHaveCount(0);
		const panFrom = await mapCentre(page);
		await finger.drag(centre!, { x: centre!.x + 150, y: centre!.y + 40 });
		await waitForIdleMap(page);
		expect(near(await mapCentre(page), panFrom, 1e-6)).toBe(false);
		expectNoStrayRequests(harness);
	});

	test("the same menu opens on a right-click, and Escape closes it", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		await page
			.getByRole("radio", { name: "Map editor", exact: true })
			.click();
		const [centre] = await toScreen(page, [SITE]);
		await page.mouse.click(centre!.x, centre!.y, { button: "right" });
		const menu = featureMenu(page, "Site boundary");
		await expect(menu).toBeVisible();
		await expect(
			menu.getByRole("menuitem", { name: "Edit", exact: true }),
		).toBeFocused();
		await page.keyboard.press("Escape");
		await expect(menu).toHaveCount(0);
		await expect(editCard(page)).toBeHidden();

		// Edit from the menu opens it, as a click does.
		await page.mouse.click(centre!.x, centre!.y, { button: "right" });
		await featureMenu(page, "Site boundary")
			.getByRole("menuitem", { name: "Edit", exact: true })
			.click();
		await expect(page.getByText("Editing Site boundary")).toBeVisible();
		expectNoWrites(harness.fake);
		expectNoStrayRequests(harness);
	});

	test("Show in list brings the feature's row into view in the Assets panel", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!, { assets: true });
		const finger = await Finger.on(page);
		await finger.tapOn(
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		const [centre] = await toScreen(page, [SITE]);
		await finger.hold(centre!);
		await finger.tapOn(
			featureMenu(page, "Site boundary").getByRole("menuitem", {
				name: "Show in list",
				exact: true,
			}),
		);
		const row = page.locator(`[data-map-feature-id="${FEATURE_ID}"]`);
		await expect(row).toHaveAttribute("data-revealed", "");
		await expect(row).toBeInViewport();
		// Nothing was opened or selected by it.
		await expect(editCard(page)).toBeHidden();
		expectNoWrites(harness.fake);
		expectNoStrayRequests(harness);
	});

	test("with Draw armed, a one-finger drag pans and a pinch zooms, and neither adds a point", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const { fake } = harness;
		const finger = await Finger.on(page);
		await prepareAreaDraw(page, finger);
		await armDraw(page, finger);

		await test.step("a drag pans", async () => {
			const [centre] = await toScreen(page, [SITE]);
			const before = await mapCentre(page);
			await finger.drag(
				{ x: centre!.x - 60, y: centre!.y + 60 },
				{ x: centre!.x + 140, y: centre!.y + 100 },
			);
			await waitForIdleMap(page);
			expect(near(await mapCentre(page), before, 1e-6)).toBe(false);
			await expect(drawButton(page)).toHaveAttribute(
				"aria-pressed",
				"true",
			);
			await expect(finishButton(page)).toBeDisabled();
		});

		await test.step("a pinch with one finger planted zooms", async () => {
			const zoom = () =>
				page.evaluate(() =>
					(
						window as unknown as { __e2eMap: { getZoom(): number } }
					).__e2eMap.getZoom(),
				);
			const before = await zoom();
			const [centre] = await toScreen(page, [SITE]);
			await finger.pinchOpen(
				{ x: centre!.x - 80, y: centre!.y - 80 },
				{ x: centre!.x + 20, y: centre!.y + 20 },
			);
			await waitForIdleMap(page);
			expect(await zoom()).not.toBe(before);
			await expect(finishButton(page)).toBeDisabled();
		});

		await test.step("a held finger adds nothing", async () => {
			const [centre] = await toScreen(page, [SITE]);
			await finger.hold({ x: centre!.x + 30, y: centre!.y + 30 }, 900);
			await expect(finishButton(page)).toBeDisabled();
			await expect(drawButton(page)).toHaveAttribute(
				"aria-pressed",
				"true",
			);
		});

		// Back on the site: tap, tap, tap and Finish draw exactly those three.
		await jumpTo(page, SITE, SITE_ZOOM);
		await drawPitByTouch(page, finger, fake);
		expectNoStrayRequests(harness);
	});

	test("tap, tap, tap, then Finish draws a polygon that POSTs once", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const finger = await Finger.on(page);
		await prepareAreaDraw(page, finger);
		await armDraw(page, finger);
		await drawPitByTouch(page, finger, harness.fake);
		expect(
			harness.fake.requestsTo("PUT", `/maps/${MAP_NAME}/features/`),
		).toEqual([]);
		expectNoStrayRequests(harness);
	});

	test("a vertex handle dragged by touch reshapes the feature, and Save PUTs it", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const { fake } = harness;
		const finger = await Finger.on(page);
		await finger.tapOn(
			page.getByRole("radio", { name: "Map editor", exact: true }),
		);
		const [centre] = await toScreen(page, [SITE]);
		await finger.tap(centre!);
		await expect(page.getByText("Editing Site boundary")).toBeVisible();
		await waitForIdleMap(page);
		const [corner] = await toScreen(page, [CORNERS[2]!]);
		await expect
			.poll(async () =>
				(await renderedAt(page, corner!, "td-")).some(
					(hit) => hit.properties.selectionPoint === true,
				),
			)
			.toBe(true);

		const before = await mapCentre(page);
		const to = { x: corner!.x + 70, y: corner!.y - 50 };
		await finger.drag(corner!, to);
		await waitForIdleMap(page);
		// The handle moved, not the map.
		expect(near(await mapCentre(page), before, 1e-9)).toBe(true);
		const landed = await toLngLat(page, to);

		const save = editCard(page).getByRole("button", {
			name: "Save",
			exact: true,
		});
		await expect(save).toBeEnabled();
		await finger.tapOn(save);
		await expect
			.poll(
				() =>
					fake.requestsTo("PUT", `/maps/${MAP_NAME}/features/`)
						.length,
			)
			.toBe(1);
		const put = last(fake.requestsTo("PUT", `/maps/${MAP_NAME}/features/`));
		expect(put.path).toBe(
			`/maps/${MAP_NAME}/features/${encodeURIComponent(FEATURE_ID)}`,
		);
		const ring = outerRing(put.body);
		expect(ring).toHaveLength(CORNERS.length + 1);
		expect(
			near(ring[2]!, landed, 2e-5),
			"corner 2 where it was dropped",
		).toBe(true);
		for (const i of [0, 1, 3, 4])
			expect(
				near(ring[i]!, CORNERS[i]!, 1e-7),
				`corner ${i} unchanged`,
			).toBe(true);
		expect(fake.requestsTo("POST", `/maps/${MAP_NAME}/features`)).toEqual(
			[],
		);
		expectNoStrayRequests(harness);
	});
});

test.describe("C2 editor under a finger: the node editor", () => {
	test("a long press on a node opens its menu, and a drag pans the canvas or moves the node", async ({
		page,
		baseURL,
	}) => {
		const harness = await openMission(page, baseURL!);
		const finger = await Finger.on(page);

		await finger.tapOn(nodeButton(page, "Condition"));
		await expect(graphNodes(page)).toHaveCount(1);
		const node = graphNodes(page).first();
		await expect(node).toBeVisible();
		await page.waitForTimeout(500);

		await test.step("44 px under a finger", async () => {
			expect(
				(await sizeOf(nodeButton(page, "Condition"))).height,
			).toBeGreaterThanOrEqual(44);
			const reload = await sizeOf(
				graphPanel(page).getByRole("button", { name: "Reload graph" }),
			);
			expect(reload.height).toBeGreaterThanOrEqual(44);
			expect(reload.width).toBeGreaterThanOrEqual(44);
			const missionsRow = page
				.getByRole("list", { name: "Missions" })
				.getByRole("button", { name: "Recon north", exact: true });
			expect((await sizeOf(missionsRow)).height).toBeGreaterThanOrEqual(
				44,
			);
		});

		await test.step("a long press opens the node's menu", async () => {
			const box = (await node.boundingBox())!;
			await finger.hold({
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
			});
			const menu = page.getByRole("menu", { name: /^Actions for / });
			await expect(menu).toBeVisible();
			for (const item of ["Duplicate", "Delete"])
				await expect(
					menu.getByRole("menuitem", { name: item, exact: true }),
				).toBeVisible();
			await finger.tapOn(
				menu.getByRole("menuitem", { name: "Duplicate", exact: true }),
			);
			await expect(menu).toHaveCount(0);
			await expect(graphNodes(page)).toHaveCount(2);
		});

		const transform = () =>
			graphPanel(page)
				.locator(".react-flow__viewport")
				.evaluate((el) => (el as HTMLElement).style.transform);

		await test.step("a drag on empty canvas pans", async () => {
			const pane = (await graphPanel(page)
				.locator(".react-flow__pane")
				.boundingBox())!;
			const before = await transform();
			const from = {
				x: pane.x + pane.width * 0.5,
				y: pane.y + pane.height * 0.85,
			};
			// Empty canvas: nothing under the start of the drag.
			expect(
				await page.evaluate(
					({ x, y }) =>
						document
							.elementFromPoint(x, y)
							?.closest(".react-flow__node") == null,
					from,
				),
			).toBe(true);
			await finger.drag(from, { x: from.x - 120, y: from.y - 60 });
			await expect.poll(transform).not.toBe(before);
		});

		await test.step("a drag on a node moves it, not the canvas", async () => {
			const first = graphNodes(page).first();
			const before = await transform();
			const box = (await first.boundingBox())!;
			const from = {
				x: box.x + box.width / 2,
				y: box.y + box.height / 2,
			};
			await finger.drag(from, { x: from.x + 90, y: from.y + 70 });
			await expect.poll(transform).toBe(before);
			const after = (await first.boundingBox())!;
			expect(Math.abs(after.x - box.x)).toBeGreaterThan(40);
		});

		expect(
			harness.fake.unhandled.map((r) => `${r.method} ${r.path}`),
		).toEqual([]);
		expect(
			harness.fake.unauthorized.map((r) => `${r.method} ${r.path}`),
		).toEqual([]);
		expect(harness.refused).toEqual([]);
	});
});
