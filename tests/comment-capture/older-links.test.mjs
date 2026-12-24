import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { frontPageHTML, launchApp, openSettings, showAllFrontPages, waitFor } from "./harness.mjs";

const HOME = "https://backchnnl.app/";
const FEED = "HNewhere:frontpage_feed:/hn/front/";
const DAY = 24 * 60 * 60 * 1000;
const OPTIONS = { timeout: 30000 };
const SCRIPT = process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url);

const link = (title, id) => ({
	source: "hn", id, title, url: `https://plain.example.org/older/${id}`, site: "plain.example.org",
	by: "reader", points: 10, score: 10, comments: 3, descendants: 3, time: Math.floor(Date.now() / 1000) - id,
});
const listed = link("Listed now", 7100);
const fresh = link("Listed since the refresh", 7200);
const older = [[0.5, "Listed this morning"], [2, "Listed two days ago"], [6, "Listed six days ago"], [10, "Listed ten days ago"], [20, "Listed twenty days ago"], [31, "Listed a month ago"]]
	.map(([days, title], at) => ({ days, story: link(title, 7101 + at) }));
const within = (days) => [listed.title, ...older.filter((each) => each.days < days).map((each) => each.story.title)];

async function launch(t, { settings, values, ...options } = {}) {
	const app = await launchApp({
		sharedStore: true,
		settings: { sources: { hn: true }, frontPageMode: "sources", updateCheck: false, sourceRefreshMinutes: 0, ...settings },
		values: {
			[FEED]: {
				timestamp: Date.now(), lastSuccessAt: Date.now(), status: "ok", stories: [listed],
				history: older.map(({ days, story }) => ({ story, lastListed: Date.now() - days * DAY })),
			},
			...values,
		},
		responses: [{ match: (url) => url === "https://news.ycombinator.com/news", text: frontPageHTML([fresh]) }],
		...options,
	});
	const { page } = app;

	t.after(() => app.browser.close());
	page.setDefaultTimeout(5000);

	const titles = () => page.locator("#app-list-body .browse-title-link").allTextContents();
	const control = page.getByRole("button", { name: /^Keep older links/ });

	return {
		...app, control,
		async start() {
			await page.goto(HOME);
			await showAllFrontPages(page);
		},
		async shows(expected, message) {
			const wanted = JSON.stringify([...expected].sort());

			assert(await waitFor(async () => JSON.stringify((await titles()).sort()) === wanted, 5000), `${message}: ${JSON.stringify(await titles())}`);
		},
		async content() {
			await openSettings(page);
			await page.locator('[data-settings-section="content"]').click();
		},
		async keep(choice) {
			await this.content();
			await control.click();
			await page.getByRole("option", { name: choice, exact: true }).click();
			await page.locator("#app-settings-close").click();
		},
	};
}

test("Front Pages keeps older links for a week, or as long as one chooses", OPTIONS, async (t) => {
	const app = await launch(t);
	const unread = app.page.locator('#app-rail [data-app-view="all"] .rail-badge');

	await app.start();
	await app.shows(within(7), "a week without a choice");
	await app.content();
	assert.match(await app.control.innerText(), /1 week/);
	await app.control.click();
	assert.deepEqual(await app.page.getByRole("listbox", { name: "Keep older links" }).getByRole("option").allInnerTexts(), ["1 day", "3 days", "1 week", "2 weeks", "30 days"]);
	await app.page.keyboard.press("Escape");
	await app.page.locator("#app-settings-close").click();

	for (const [choice, days] of [["1 day", 1], ["30 days", 30], ["3 days", 3], ["2 weeks", 14]]) {
		await app.keep(choice);
		await app.shows(within(days), choice);
		assert.equal(app.store.get("HNewhere:settings").linkRetentionDays, days);
		assert(await waitFor(async () => (await unread.textContent()) === String(within(days).length)), `the badge counts ${choice}: ${await unread.textContent()}`);
	}

	await app.start();
	await app.shows(within(14), "the choice is kept");
	assert.deepEqual(app.errors, []);
});

test("with a shorter time the next refresh clears older links from the device", OPTIONS, async (t) => {
	const app = await launch(t);

	await app.start();
	await app.keep("1 day");
	await app.shows(within(1), "1 day");
	await app.page.locator("#app-list-sync").click();
	await app.shows([fresh.title, ...within(1)], "after the refresh");
	assert.deepEqual(app.store.get(FEED).history.map((row) => row.story.title), within(1));
	await app.keep("30 days");
	await app.page.locator("#app-list-body").getByText(fresh.title, { exact: true }).waitFor();
	await app.shows([fresh.title, ...within(1)], "a longer time only counts from then on");
	assert.deepEqual(app.errors, []);
});

test("saved and queued links stay, however short the time", OPTIONS, async (t) => {
	const { story } = older[4];
	const queue = [{ ...story, addedAt: Date.now() - 20 * DAY }];
	const collected = [{ key: story.url.slice(8), url: story.url, title: story.title, site: story.site, addedAt: Date.now() - 20 * DAY }];
	const app = await launch(t, { settings: { linkRetentionDays: 1 }, values: { "HNewhere:queue": queue, "HNewhere:collected": collected } });

	await app.start();
	await app.shows(within(1), "1 day");
	await app.page.locator("#app-list-sync").click();
	await app.shows([fresh.title, ...within(1)], "after the refresh");
	await app.page.locator('#app-rail [data-app-view="queue"]').click();
	await app.shows([story.title], "the queue");
	assert.deepEqual(app.store.get("HNewhere:queue").map((row) => row.url), [story.url]);
	assert.deepEqual(app.store.get("HNewhere:collected").map((row) => row.url), [story.url]);
	assert.deepEqual(app.errors, []);
});

test("after a longer break the last listing is there until the new one arrives", OPTIONS, async (t) => {
	let arrive;
	const app = await launch(t, {
		values: { [FEED]: { timestamp: Date.now() - 9 * DAY, lastSuccessAt: Date.now() - 9 * DAY, status: "ok", stories: [listed], history: [{ story: older[0].story, lastListed: Date.now() - 10 * DAY }] } },
		responses: [{ match: (url) => url === "https://news.ycombinator.com/news", text: frontPageHTML([fresh]), gate: new Promise((resolve) => { arrive = resolve; }) }],
	});

	await app.start();
	await app.shows([listed.title], "the last listing");
	await app.page.locator("#app-list-sync").click();
	await app.page.waitForTimeout(300);
	await app.shows([listed.title], "while the refresh runs");
	arrive();
	await app.shows([fresh.title], "the new listing");
	assert.deepEqual(app.errors, []);
});

test("a selection ends when the links under it may go", OPTIONS, async (t) => {
	const app = await launch(t);
	const bar = app.page.getByRole("group", { name: "Selected links", exact: true });

	await app.start();
	await app.page.locator("#app-list-body .browse-row", { hasText: "Listed six days ago" }).click({ button: "right" });
	await app.page.getByRole("menuitem", { name: "Select link", exact: true }).click();
	await bar.waitFor();
	await app.keep("1 day");
	await app.shows(within(1), "1 day");
	await bar.waitFor({ state: "hidden" });
	assert.deepEqual(app.errors, []);
});

for (const value of [0, 5, "soon"]) test(`a stored time of ${JSON.stringify(value)} counts as a week`, OPTIONS, async (t) => {
	const app = await launch(t, { settings: { linkRetentionDays: value } });

	await app.start();
	await app.shows(within(7), "a week");
	await app.content();
	assert.match(await app.control.innerText(), /1 week/);
});

test("the time counts for links looked up elsewhere too, and stays on its device in Account sync", OPTIONS, async (t) => {
	const source = (await readFile(SCRIPT, "utf8")).replace("init().catch(console.error);", "globalThis.olderLinks = { cachedFrontPageStories, accountSettingsShape }; init().catch(console.error);");
	const app = await launch(t, { source });

	await app.start();
	const { story } = older[3];
	const found = await app.page.evaluate(async ({ url }) => {
		const { cachedFrontPageStories, accountSettingsShape } = globalThis.olderLinks;
		const settings = { sources: { hn: true }, frontPageMode: "sources" };
		const known = async (days) => (await cachedFrontPageStories([url], { ...settings, linkRetentionDays: days })).length;

		return { week: await known(7), month: await known(30), synced: accountSettingsShape({ linkRetentionDays: 30, sourceRefreshMinutes: 15 }) };
	}, story);

	assert.deepEqual(found, { week: 0, month: 1, synced: { sourceRefreshMinutes: 15 } });
});
