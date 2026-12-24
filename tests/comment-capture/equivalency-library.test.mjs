import assert from "node:assert/strict";
import test from "node:test";
import { launchApp, STORIES, waitFor } from "./harness.mjs";

test("Reader welcome saves the chosen source and interest across a reload", async (t) => {
	const app = await launchApp({
		sharedStore: true,
		settings: { sources: {}, frontPageTopics: [], sourceRefreshMinutes: 0, updateCheck: false },
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(6000);
	await page.goto("https://backchnnl.app/");
	const welcome = page.getByRole("region", { name: "Welcome" });
	const start = welcome.getByRole("button", { name: "Start reading" });
	await start.waitFor();
	assert(await start.isDisabled());
	await welcome.getByRole("checkbox", { name: "Hacker News" }).check();
	await welcome.getByRole("radio", { name: "Interests" }).check();
	await welcome.getByRole("button", { name: "Technology" }).click();
	await start.click();
	const technology = page.locator('#app-rail [data-app-view="topic:technology"]');
	await technology.waitFor();
	await page.reload();
	await technology.click();
	assert.equal(await welcome.isVisible(), false);
	const saved = app.store.get("HNewhere:settings");
	assert.deepEqual(Object.entries(saved.sources).filter(([, enabled]) => enabled).map(([id]) => id), ["hn"]);
	assert.deepEqual(saved.frontPageTopics, ["technology"]);
	assert.equal(saved.frontPageMode, "topics");
});

test("Sidebar Clear read removes only read Queue links and keeps private titles inside the saved-list frame", async (t) => {
	const publisher = STORIES[0].url;
	const queue = ["First read", "Still unread", "Last read"].map((title, index) => ({
		key: `books.example.org/${index}`, url: `https://books.example.org/${index}`,
		id: 9010 + index, source: "hn", title, addedAt: Date.now() - 5000,
		...(index !== 1 && { readAt: Date.now() - 1000 }),
	}));
	const app = await launchApp({
		sharedStore: true, topHosts: [new URL(publisher).hostname],
		settings: { autoOpenSidebar: true, sourceRefreshMinutes: 0, updateCheck: false },
		values: { "HNewhere:queue": queue },
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(6000);
	async function openQueue() {
		await page.goto(publisher);
		await page.locator("#sidebar-more").click();
		await page.locator("#sidebar-library").click();
		await page.getByRole("tab", { name: "Queue", exact: true }).click();
		assert(await waitFor(() => page.frame("backchannel-saved-list")));
		return page.frame("backchannel-saved-list");
	}
	const frame = await openQueue();
	for (const { title } of queue) {
		await frame.getByRole("link", { name: title, exact: true }).waitFor();
		assert.equal(await page.getByText(title, { exact: true }).count(), 0);
	}
	await frame.getByRole("button", { name: "Clear read" }).click();
	assert(await waitFor(() => app.store.get("HNewhere:queue").length === 1));
	assert.equal(app.store.get("HNewhere:queue")[0].url, queue[1].url);
	const reopened = await openQueue();
	await reopened.getByRole("link", { name: queue[1].title, exact: true }).waitFor();
	assert.deepEqual(await reopened.locator(".browse-title-link").allTextContents(), [queue[1].title]);
	assert.equal(await reopened.getByRole("button", { name: "Clear read" }).count(), 0);
	assert.deepEqual(app.context.pages(), [page]);
});
