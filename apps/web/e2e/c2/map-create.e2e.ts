import { expect, test, type Page } from "@playwright/test";

import { blockExternalRequests, openMissionControl } from "./c2-page";
import { FakeC2 } from "./fake-c2";

/**
 * Creating a map from the C2 mission map's New map dialog, against the fake
 * C2: a name the C2 would fold onto an existing map is named in the dialog
 * before anything is sent, a refusal stays in the dialog, and a created map
 * is selected and confirmed.
 */

const MAP_NAME = "test";

interface Harness {
	fake: FakeC2;
	refused: string[];
}

async function openSite(page: Page, baseURL: string): Promise<Harness> {
	const fake = new FakeC2();
	fake.seedMap(MAP_NAME, []);
	const refused = await blockExternalRequests(page, baseURL);
	await fake.install(page);
	await openMissionControl(page, MAP_NAME);
	await expect
		.poll(() => fake.requestsTo("GET", "/maps").length)
		.toBeGreaterThan(0);
	await page.getByRole("radio", { name: "Map editor", exact: true }).click();
	return { fake, refused };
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

/** Open the New map dialog; the name field has the focus. */
async function openNewMap(page: Page) {
	await page.getByRole("button", { name: "New map", exact: true }).click();
	const dialog = page.getByRole("dialog", { name: "New map" });
	await expect(dialog).toBeVisible();
	await expect(dialog.getByLabel("Name")).toBeFocused();
	return dialog;
}

test.describe("C2 mission map: New map", () => {
	test("a name that folds onto an existing map is named, and nothing is sent", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const dialog = await openNewMap(page);
		const create = dialog.getByRole("button", {
			name: "Create",
			exact: true,
		});

		await expect(create).toBeDisabled();
		await dialog.getByLabel("Name").fill("Test");
		await expect(dialog.getByRole("alert")).toHaveText(
			"A map named “test” already exists.",
		);
		await expect(create).toBeDisabled();
		await dialog.getByLabel("Name").press("Enter");
		await expect(dialog).toBeVisible();

		await dialog.getByRole("button", { name: "Cancel" }).click();
		await expect(dialog).toBeHidden();
		expect(harness.fake.requestsTo("POST", "/maps")).toEqual([]);
		expectNoStrayRequests(harness);
	});

	test("a refusal from the C2 stays in the dialog, with the name kept", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const dialog = await openNewMap(page);
		harness.fake.failNext("POST", "/maps", {
			status: 409,
			message: "map already exists",
		});
		await dialog.getByLabel("Name").fill("Quarry");
		await dialog
			.getByRole("button", { name: "Create", exact: true })
			.click();

		await expect(dialog.getByRole("alert")).toContainText(
			"map already exists",
		);
		await expect(dialog).toBeVisible();
		await expect(dialog.getByLabel("Name")).toHaveValue("Quarry");
		expect(harness.fake.requestsTo("POST", "/maps")).toHaveLength(1);

		// Editing the name clears the refusal; a second Create goes through.
		await dialog.getByLabel("Name").fill("Quarry 2");
		await expect(dialog.getByRole("alert")).toBeHidden();
		await dialog
			.getByRole("button", { name: "Create", exact: true })
			.click();
		await expect(dialog).toBeHidden();
		expectNoStrayRequests(harness);
	});

	test("a created map is selected and confirmed", async ({
		page,
		baseURL,
	}) => {
		const harness = await openSite(page, baseURL!);
		const dialog = await openNewMap(page);
		await dialog.getByLabel("Name").fill("  Quarry ");
		await dialog.getByLabel("Name").press("Enter");

		await expect(dialog).toBeHidden();
		const posts = harness.fake.requestsTo("POST", "/maps");
		expect(posts).toHaveLength(1);
		expect(posts[0]!.body).toMatchObject({ name: "Quarry" });
		await expect(
			page
				.getByRole("status")
				.filter({ hasText: "Map “Quarry” created" }),
		).toBeVisible();
		await expect(
			page.getByRole("combobox").filter({ hasText: "Quarry (0)" }),
		).toBeVisible();
		await expect
			.poll(
				() =>
					harness.fake.requestsTo("GET", "/maps/Quarry/features")
						.length,
			)
			.toBeGreaterThan(0);
		expectNoStrayRequests(harness);
	});
});
