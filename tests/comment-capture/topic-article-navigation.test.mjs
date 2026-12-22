import assert from "node:assert/strict";
import test from "node:test";
import { launchApp, openFrontPages, STORIES, waitFor } from "./harness.mjs";

const base = "https://backchnnl.app/";
const api = "https://topics.backchnnl.app/api/topics";
const now = Math.floor(Date.now() / 1000);
const topics = [
	{ id: "story:harbor-bridge", kind: "story", label: "Harbor bridge reopens after overnight inspections", curated: true },
	{ id: "story:observatory", kind: "story", label: "Observatory opens a new telescope dome", curated: true },
];
const reports = [
	["Inspectors clear the harbor bridge for traffic", "harbor.example/bridge", 0],
	["City lifts the bridge closure on Monday", "metro.example/traffic", 0],
	["The new telescope dome opens at Hill Observatory", "space.example/telescope", 1],
	["Astronomers open a telescope dome to students", "campus.example/dome", 1],
].map(([title, path, topic], i) => ({
	source: "hn", id: 89101 + i, title, url: "https://" + path, topic, time: now - i - 1, descendants: i + 3,
}));
const extra = {
	id: "p3", title: "Shipping resumes past the bridge", url: "https://port.example/shipping",
	publisher: "port.example", excerpt: "The port reopened the shipping lane on Monday.",
	publishedAt: null, sharedAt: null, discussions: [],
};
const summaries = ["Traffic resumed after the engineers inspected the bridge.", "Students observed the first light from the new dome."];
const articleURL = (topic) => api + "/article?id=" + encodeURIComponent(topic.id);
const card = (page, index) => page.locator('[data-shared-topic="' + topics[index].id + '"]');
const articlePane = (page) => page.locator("#app-article-body .app-topic-article");
const traffic = (app) => app.requests.filter(({ url }) => url.startsWith(api + "/article"));
const member = (page, i) => page.locator("#app-list-body").getByRole("link", { name: reports[i].title, exact: true });

function responseFor(i, more = []) {
	const sources = reports.filter((story) => story.topic === i).map((story, j) => ({
		id: "s" + (j + 1), title: story.title, url: story.url, publisher: new URL(story.url).hostname,
		excerpt: story.title + ".", publishedAt: null, sharedAt: new Date(story.time * 1000).toISOString(), discussions: [],
	}));
	return {
		version: 1, topic: topics[i], generatedAt: new Date().toISOString(), method: "synthesis",
		sources: [...sources, ...more],
		sections: [{ heading: "What happened", paragraphs: [{ text: summaries[i], sourceIds: sources.map(({ id }) => id) }] }],
		timeline: [{ date: sources[0].sharedAt, kind: "shared", text: sources[0].title, sourceIds: [sources[0].id] }],
	};
}

async function openReader({ sharedStore = false, accentColor, phone, phoneWidth = 320, hidden, more = [], responses = [], local = reports, catalogTopics = topics, byTopic = true,
	redirects, sourceEnabled = true, sources = { hn: sourceEnabled }, refreshMinutes = 0, seen = {}, indexRoute = {} } = {}) {
	const pages = reports.map(({ url, topic }) => ({ key: url.slice(8), topicIds: [topics[topic].id] }));
	for (const story of local.filter(({ topic, url }) => catalogTopics[topic] && !pages.some((page) => page.key === url.slice(8)))) {
		pages.push({ key: story.url.slice(8), topicIds: [catalogTopics[story.topic].id] });
	}
	for (const { url } of more) pages.push({ key: url.slice(8), topicIds: [topics[0].id] });
	const fixture = { version: 1, generatedAt: new Date().toISOString(), topics: catalogTopics, pages, redirects };
	const app = await launchApp({
		sharedStore,
		...(phone && { viewport: { width: phoneWidth, height: 720 }, hasTouch: true }),
		settings: {
			sources, accentColor, updateCheck: false, sourceRefreshMinutes: refreshMinutes,
			frontPageMode: "topics", frontPageTopics: ["technology"],
		},
		values: {
			"HNewhere:app_browse_topics": byTopic,
			"HNewhere:seen_comments": seen,
			"HNewhere:app_panes": { list: true, discussion: true },
			"HNewhere:frontpage_feed:technology/hn/front/": {
				timestamp: Date.now(), stories: local.map((story) => ({ ...story, topic: "technology" })),
			},
			...(hidden && { "HNewhere:hidden_stories": [{ key: hidden.url.slice(8), url: hidden.url, title: hidden.title }] }),
		},
		responses: [
			Object.assign(indexRoute, { match: (url) => url === api, json: fixture }), ...responses,
			...topics.map((topic, i) => ({ match: (url) => url === articleURL(topic), json: responseFor(i, i === 0 ? more : []) })),
		],
	});
	app.page.setDefaultTimeout(8000);
	return app;
}

async function screenshotPixels(locator) {
	const screenshot = await locator.screenshot({ animations: "disabled", scale: "css" });
	return locator.page().evaluate(async (png) => {
		const image = new Image();
		image.src = "data:image/png;base64," + png;
		await image.decode();
		const canvas = document.createElement("canvas");
		canvas.width = image.naturalWidth;
		canvas.height = image.naturalHeight;
		const context = canvas.getContext("2d");
		context.drawImage(image, 0, 0);
		const { width, height } = canvas;
		return { width, height, pixels: Array.from(context.getImageData(0, 0, width, height).data) };
	}, screenshot.toString("base64"));
}

async function assertPaintedDivider(header, viewportWidth, color) {
	const { width, height, pixels } = await screenshotPixels(header);
	assert.equal(width, viewportWidth);
	const rule = pixels.slice((height - 1) * width * 4);
	assert(rule.every((channel, index) => channel === color[index % 4]), "the theme's divider is painted across the full header");
}

for (const width of [320, 390]) test(`a ${width}px phone topic card exposes its own menu and matches the article discussion header`, async (t) => {
	const app = await openReader({ phone: true, phoneWidth: width, responses: topicItemResponses() });
	t.after(() => app.browser.close());
	const { page } = app;
	const verifyPaint = width === 320 && process.env.ENGINE === "webkit";
	await page.emulateMedia({ reducedMotion: "reduce" });
	await page.goto(base);
	const topic = card(page, 0);
	await topic.waitFor();
	assert.equal(await topic.locator("..").locator(".browse-more").count(), 0);
	const touch = { pointerType:"touch", isPrimary:true, clientX:80, clientY:180, bubbles:true };
	await topic.dispatchEvent("pointerdown", touch);
	await topic.dispatchEvent("pointermove", { ...touch, clientX:82 });
	const menu = page.getByRole("menu", { name: "This topic" });
	await menu.waitFor({ timeout:3000 });
	await topic.dispatchEvent("pointerup", touch);
	assert.deepEqual(await menu.getByRole("menuitem").allTextContents(), ["Open", "Open in new tab", "View links", "Select links", "Copy link"]);
	await menu.getByRole("menuitem", { name: "Open", exact: true }).tap();
	await articlePane(page).waitFor();
	await page.locator("#app-bar-discussion").tap();
	const measure = (header) => header.evaluate((element) => {
		const { width, height, x } = element.getBoundingClientRect();
		const { borderBottomWidth } = getComputedStyle(element);
		const title = element.querySelector("h2");
		return { width, height, x, borderBottomWidth,
			titleX: title.getBoundingClientRect().x, fontSize: getComputedStyle(title).fontSize };
	});
	const topicHeader = page.locator(".app-topic-discussion-head");
	await topicHeader.waitFor();
	const sources = topicHeader.getByRole("button", { name: "Discussion sources" });
	const compose = topicHeader.getByRole("button", { name: "Comment and note composer" });
	await compose.waitFor({ timeout: 3000 });
	assert((await compose.boundingBox()).x > (await sources.boundingBox()).x);
	const iconStyle = (button) => button.evaluate((element) => {
		const { backgroundColor, boxShadow, color } = getComputedStyle(element);
		return { backgroundColor, boxShadow, color };
	});
	assert.equal(await topicHeader.getByRole("searchbox").count(), 0);
	const sort = topicHeader.locator(".app-discussion-sort button.settings-select-toggle");
	await sort.waitFor();
	const topicMetrics = await measure(topicHeader);
	assert.equal(topicMetrics.width, width);
	assert(topicMetrics.height >= 44 && topicMetrics.height <= 60, JSON.stringify(topicMetrics));
	assert.equal(await topicHeader.locator(".discussion-close").count(), 0);
	const tabs = await topicHeader.locator(".discussion-switch").boundingBox();
	const middle = await sort.boundingBox();
	assert(tabs.x + tabs.width < (await sources.boundingBox()).x);
	assert(middle.x > (await sources.boundingBox()).x && middle.x < (await compose.boundingBox()).x);
	assert(Math.abs(middle.y + middle.height/2 - tabs.y - tabs.height/2) <= 1);
	if (verifyPaint) await assertPaintedDivider(topicHeader, width, [220, 220, 210, 255]);
	const idle = await iconStyle(compose);
	await sources.tap();
	assert.equal(await sources.getAttribute("aria-expanded"), "true");
	const pressed = await iconStyle(sources);
	await sources.tap();
	await compose.tap();
	const composer = page.locator(".app-topic-discussions .composer-text");
	await composer.waitFor();
	assert.equal(await compose.getAttribute("aria-expanded"), "true");
	assert.notDeepEqual(pressed, idle);
	assert.deepEqual(await iconStyle(compose), pressed);
	await compose.tap();
	await composer.waitFor({ state: "hidden" });
	assert.equal(await compose.getAttribute("aria-expanded"), "false");
	await topicHeader.getByRole("heading", { name: "Discussion", exact: true }).tap();
	assert.deepEqual(await iconStyle(compose), idle);
	await page.locator("#app-bar-discussion").tap();
	await page.locator("#app-bar-back").tap();
	await page.getByRole("tab", { name: "By link", exact: true }).tap();
	const link = member(page, 0);
	assert.equal(await page.locator("#app-list-body .browse-more").count(), 0);
	await link.tap();
	await page.locator("#app-bar-discussion").tap();
	const articleHeader = page.locator("#panel > header");
	await articleHeader.getByRole("heading", { name: "Discussion", exact: true }).waitFor();
	assert.equal(await articleHeader.getByRole("searchbox").count(), 0);
	await articleHeader.locator(".app-discussion-sort button.settings-select-toggle").waitFor();
	assert.deepEqual(topicMetrics, await measure(articleHeader));
	if (verifyPaint) await assertPaintedDivider(articleHeader, width, [221, 221, 221, 255]);
	assert.deepEqual(app.errors, []);
});

test("the phone Topic Article Discussion divider follows the selected Style theme", async (t) => {
	const width = 390;
	const app = await openReader({ phone: true, phoneWidth: width });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
	await page.goto(base);
	await card(page, 0).tap();
	await articlePane(page).waitFor();
	await page.locator("#app-bar-discussion").tap();
	const header = page.locator(".app-topic-discussion-head");
	await page.locator("#app-bar-expand").tap();
	const style = page.locator("#app-bar-view");
	for (const [theme, channels] of [
		["Gray", [97, 97, 100]], ["Night", [44, 44, 44]], ["Sepia", [224, 211, 180]],
		["White", [228, 228, 228]], ["Paper", [220, 220, 210]], ["Auto", [44, 44, 44]],
	]) {
		await style.tap();
		await page.locator("#app-view-menu").getByRole("button", { name: theme, exact: true }).tap();
		await style.tap();
		const color = await header.evaluate((node) => getComputedStyle(node).borderBottomColor);
		assert.equal(color, "rgb(" + channels.join(", ") + ")", theme + " colors the Discussion divider");
		if (theme === "Gray" && process.env.ENGINE === "webkit") {
			await assertPaintedDivider(header, width, [...channels, 255]);
		}
	}
	assert.deepEqual(app.errors, []);
});

test("Topic Article controls follow the reading area and Discussion uses the Appearance accent", async t => {
	const app = await openReader({ accentColor: "#6334b2" });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto(base);
	await card(page, 0).click();
	const discussion = page.locator(".app-topic-discussions");
	await discussion.waitFor();
	assert.equal(await discussion.evaluate(el => getComputedStyle(el).getPropertyValue("--accent").trim()), "#6334b2");
	for (const width of [1600, 1040]) {
		await page.setViewportSize({ width, height: 760 });
		assert(await waitFor(async () => {
			const box = await page.locator(".app-topic-reading").boundingBox();
			const controls = await page.locator("#app-article-controls").boundingBox();
			return controls.x >= box.x && controls.x + controls.width <= box.x + box.width &&
				controls.y >= box.y && controls.y + controls.height <= box.y + box.height;
		}, 2000));
	}
	const save = page.locator("#app-article-actions [data-item-action=save]");
	await save.click();
	assert(await waitFor(async () => /unsave/i.test(await save.textContent()), 2000));
	await page.locator('[data-app-view="collection"]').click();
	await page.locator(".reader-collection-row .browse-title-link").filter({ hasText: topics[0].label }).click();
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	assert.equal(new URL(page.url()).searchParams.get("topic"), topics[0].id);
	assert.deepEqual(app.errors, []);
});

test("restore web Topic Article and give an explicit link priority", async t => {
	const app = await openReader({ sharedStore: true });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto(base);
	await card(page, 0).click();
	const heading = index => articlePane(page).getByRole("heading", { name: topics[index].label, exact: true });
	await heading(0).waitFor();
	await page.evaluate(() => history.replaceState(history.state, "", "/"));
	await page.reload();
	await heading(0).waitFor();
	await page.goto(base + "?topic=" + encodeURIComponent(topics[1].id));
	await heading(1).waitFor();
	assert.deepEqual(app.errors, []);
});

test("opening a topic keeps the Reader list in place and only marks that topic read", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	const sibling = await card(page, 1).elementHandle();
	assert.equal(traffic(app).length, 0);
	await card(page, 0).click();
	const article = articlePane(page);
	await article.getByText(summaries[0], { exact: false }).first().waitFor();
	await article.getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	assert.equal(new URL(page.url()).searchParams.get("topic"), topics[0].id);
	assert(await sibling.evaluate((node) => node.isConnected));
	assert.equal(await card(page, 0).getAttribute("aria-current"), "true");
	assert.equal(await card(page, 0).getAttribute("aria-description"), "Read");
	assert.equal(await card(page, 1).getAttribute("aria-description"), "Unread");
	assert.equal(await member(page, 0).count(), 0);
	assert.deepEqual(app.store.get("HNewhere:seen_comments"), {});
	assert.equal(await article.getByRole("link", { name: reports[0].title, exact: true }).getAttribute("href"), reports[0].url);
	assert.deepEqual(traffic(app).map(({ url, method, anonymous, data }) => [url, method, anonymous, data]),
		[[articleURL(topics[0]), "GET", true, undefined]]);
	assert.equal(await page.locator("#app-article-actions [data-item-action=save]").getAttribute("data-save-url"), page.url());
	assert.equal(await page.locator("#next-up").isVisible(), false);
	assert(await page.locator("#app-view-toggle").isVisible());
	await page.keyboard.press("Escape");
	await article.waitFor({ state: "detached" });
	assert.equal(new URL(page.url()).searchParams.has("topic"), false);
	assert(await card(page, 0).evaluate((node) => node.getRootNode().activeElement === node));
	assert.deepEqual(app.errors, []);
});

test("a late topic brief cannot replace the next topic or a member article", async (t) => {
	let delivered;
	const completed = new Promise((resolve) => { delivered = resolve; });
	const app = await openReader({ responses: [{
		match: (url) => url === articleURL(topics[0]), delay: 1100,
		get json() { delivered(); return responseFor(0); },
	}] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).click();
	assert(await waitFor(() => traffic(app).length === 1));
	await card(page, 1).click();
	await articlePane(page).getByText(summaries[1], { exact: false }).first().waitFor();
	assert.equal(await card(page, 0).count(), 0, "the previously opened topic leaves Unread");
	assert.equal(await card(page, 1).getAttribute("aria-current"), "true");
	await page.getByRole("tab", { name: "By link" }).click();
	await member(page, 2).click();
	await completed;
	assert(await waitFor(async () => (await page.locator("#app-article-open").getAttribute("href")) === reports[2].url));
	assert.equal(await articlePane(page).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a direct topic link opens the phone reading stage and returns to the focused topic card", async (t) => {
	const app = await openReader({ phone: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=story:harbor-bridge");
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	await page.locator('#app[data-stage="article"]').waitFor();
	assert.equal(await page.locator("#app-bar-view").isVisible(), false);
	await page.locator("#app-bar-expand").tap();
	assert(await page.locator("#app-bar-view").isVisible());
	await page.locator("#app-bar-expand").tap();
	assert.equal(await page.locator("#app-bar-view").isVisible(), false);
	assert.equal(await page.locator("#app-bar-open").isVisible(), false);
	await page.locator("#app-bar-back").tap();
	await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
	assert.equal(await member(page, 0).count(), 0);
	assert.equal(new URL(page.url()).searchParams.has("topic"), false);
	assert(await waitFor(() => card(page, 0).evaluate((node) => node.getRootNode().activeElement === node)));
	await card(page, 1).tap();
	await page.locator('#app[data-stage="article"]').waitFor();
	assert.deepEqual(app.errors, []);
});

test("a shared former topic address opens its current brief without any local membership", async (t) => {
	const old = "story:harbor-before-the-inspection";
	const app = await openReader({ phone: true, local: [], sourceEnabled: false, redirects: { [old]: topics[0].id } });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(old) + "&lang=en");
	const article = articlePane(page);
	await article.getByText(summaries[0], { exact: false }).first().waitFor();
	await page.locator('#app[data-stage="article"]').waitFor();
	await article.getByRole("heading", { name: "Sources", exact: true }).waitFor();
	assert.equal(await article.getByRole("link", { name: reports[0].title, exact: true }).getAttribute("href"), reports[0].url);
	const address = new URL(page.url());
	assert.equal(address.searchParams.get("topic"), topics[0].id);
	assert.equal(address.searchParams.get("lang"), "en");
	await page.locator("#app-bar-back").tap();
	await page.locator("#app-onboarding").waitFor();
	assert.equal(new URL(page.url()).searchParams.has("topic"), false);
	assert.deepEqual(app.errors, []);
});

const interests = ["world", "us", "business", "technology", "entertainment", "sports", "science", "health"];
const harborWeek = { id: "storyline:harbor-week", name: "Harbor bridge week: inspections, closure and reopening" };
const placementURL = api + "/placement";
function placementFixture({ nodes = [[harborWeek.id, "storyline", harborWeek.name, -1, 3, 1]], stories, pages = [] } = {}) {
	return {
		version: 1, generatedAt: new Date().toISOString(), interests, nodes,
		stories: stories || [[topics[0].id, topics[0].label, 0, 3, 1, "harbor bridge"]],
		pages: [...pages, ...reports.filter(({ topic }) => topic === 0).map(({ url }) => [url.slice(8), 0])],
	};
}
function eventArticle(event = harborWeek) {
	return { ...responseFor(0), topic: { id: event.id, kind: "storyline", label: event.name } };
}
const placementTraffic = (app) => app.requests.filter(({ url }) => url === placementURL);

test("an event's Topic Article opens from its address with its placement name", async (t) => {
	const app = await openReader({
		responses: [
			{ match: (url) => url === placementURL, json: placementFixture() },
			{ match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() },
		],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(harborWeek.id));
	await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	assert.deepEqual(traffic(app).map(({ url }) => new URL(url).searchParams.get("id")), [harborWeek.id]);
	assert.equal(new URL(page.url()).searchParams.get("topic"), harborWeek.id);
	assert.deepEqual(app.errors, []);
});

test("an old topic address opens the topic or event that now holds it", async (t) => {
	const old = "storyline:old-harbor-week";
	const app = await openReader({
		responses: [
			{ match: (url) => url === placementURL, json: { ...placementFixture(), redirects: [[old, harborWeek.id], ["theme:gone", "theme:not-placed"]] } },
			{ match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() },
		],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(old));
	await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	assert.deepEqual(traffic(app).map(({ url }) => new URL(url).searchParams.get("id")), [harborWeek.id]);
	assert(await waitFor(() => new URL(page.url()).searchParams.get("topic") === harborWeek.id, 3000), page.url());
	assert.deepEqual(app.errors, []);
});

async function waitForTopicCache(page, names) {
	assert(await waitFor(() => page.evaluate(async (names) => {
		for (const name of names) {
			const record = await new Promise((resolve, reject) => {
				const open = indexedDB.open("backchannel-topic-" + name);
				open.onupgradeneeded = () => open.transaction.abort();
				open.onerror = () => resolve(null);
				open.onsuccess = () => {
					const db = open.result;
					const read = db.transaction(name).objectStore(name).get("current");
					read.onsuccess = () => resolve(read.result);
					read.onerror = () => reject(read.error);
					db.close();
				};
			});
			if (!record?.etag || !record.text || record.fetchedAt < performance.timeOrigin) return false;
		}
		return true;
	}, names)), "topic data and ETags are committed before navigating away");
}

async function ageTopicCache(page, names, shift) {
	await page.evaluate(({ names, shift }) => Promise.all(names.map(name =>
		new Promise((resolve, reject) => {
			const open = indexedDB.open("backchannel-topic-" + name);
			open.onerror = () => reject(open.error);
			open.onsuccess = () => {
				const db = open.result;
				const transaction = db.transaction(name, "readwrite");
				const store = transaction.objectStore(name);
				const read = store.get("current");
				read.onsuccess = () => store.put({ ...read.result, fetchedAt: read.result.fetchedAt - shift,
					...(read.result.until ? { until: read.result.until - shift } : {}) }, "current");
				transaction.oncomplete = () => resolve();
				transaction.onabort = () => reject(transaction.error);
				db.close();
			};
		}))), { names, shift });
}

test("the placement file is kept with its ETag and revalidated after three hours", async (t) => {
	const route = { match: (url) => url === placementURL, json: placementFixture(), headers: 'content-type: application/json\r\netag: W/"placement-v1-1"' };
	const app = await openReader({
		responses: [route, { match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	const openEvent = async () => {
		await page.goto(base + "?topic=" + encodeURIComponent(harborWeek.id));
		await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	};
	await openEvent();
	await waitForTopicCache(page, ["placement"]);
	assert.equal(placementTraffic(app).length, 1);
	await openEvent();
	assert.equal(placementTraffic(app).length, 1, "a fresh stored copy is used without a request");
	await ageTopicCache(page, ["placement"], 4 * 60 * 60 * 1000);
	Object.assign(route, { status: 304, text: "", json: undefined });
	await openEvent();
	await waitForTopicCache(page, ["placement"]);
	const requests = placementTraffic(app);
	assert.equal(requests.length, 2);
	assert.equal(requests[1].headers["If-None-Match"], 'W/"placement-v1-1"');
	assert.deepEqual(app.errors, []);
});

test("the topics index and placement file are kept until the time the Worker names for the next ones, then revalidated", async (t) => {
	const next = () => "\r\nx-topics-next-update: " + new Date(Date.now() + 60 * 60 * 1000).toISOString();
	const placement = { match: (url) => url === placementURL, json: placementFixture(), get headers() { return 'content-type: application/json\r\netag: W/"placement-v1-1"' + next(); } };
	const index = { get headers() { return 'content-type: application/json\r\netag: W/"topics-v1-1"' + next(); } };
	const app = await openReader({ indexRoute: index,
		responses: [placement, { match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	const indexTraffic = () => app.requests.filter(({ url }) => url === api);
	const openEvent = async () => {
		await page.goto(base + "?topic=" + encodeURIComponent(harborWeek.id));
		await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	};
	const stores = ["index", "placement"];
	await openEvent();
	await waitForTopicCache(page, stores);
	assert.deepEqual([indexTraffic().length, placementTraffic(app).length], [1, 1]);
	await openEvent();
	assert.deepEqual([indexTraffic().length, placementTraffic(app).length], [1, 1], "fresh stored copies are used without a request");
	await ageTopicCache(page, stores, 70 * 60 * 1000);
	for (const route of [index, placement]) Object.assign(route, { status: 304, text: "", json: undefined });
	await openEvent();
	await waitForTopicCache(page, stores);
	assert.deepEqual([indexTraffic().length, placementTraffic(app).length], [2, 2], "copies past the named time are revalidated, though fetched under three hours ago");
	assert.equal(indexTraffic()[1].headers["If-None-Match"], 'W/"topics-v1-1"');
	assert.equal(placementTraffic(app)[1].headers["If-None-Match"], 'W/"placement-v1-1"');
	await openEvent();
	assert.deepEqual([indexTraffic().length, placementTraffic(app).length], [2, 2], "an unchanged answer carries the next time forward");
	assert.deepEqual(app.errors, []);
});

const topicTrail = (page) => articlePane(page).getByRole("navigation", { name: "Topic trail" });
const crumbTexts = (page) => topicTrail(page).locator(":scope > .app-topic-crumb, :scope > .app-topic-crumb-more").allTextContents();
const placementRoute = (fixture, route = {}) => ({ match: (url) => url === placementURL, json: placementFixture(fixture), ...route });

async function openStoryWithTrail(fixture, route, options = {}) {
	const app = await openReader({ ...options, responses: [placementRoute(fixture, route), ...(options.responses || [])] });
	const { page } = app;
	await page.goto(base);
	await card(page, 0).click();
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	return app;
}

test("a story's Topic Article shows its interest and its event above the title", async (t) => {
	const app = await openStoryWithTrail();
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology", harborWeek.name]);
	const order = await topicTrail(page).evaluate((nav) => {
		const title = nav.closest("header").querySelector("h1");
		return { before: Boolean(nav.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING), title: title.textContent };
	});
	assert.equal(order.before, true, "the trail precedes the title");
	assert(!(await crumbTexts(page)).includes(order.title), "no crumb repeats the title");
	assert.deepEqual(app.errors, []);
});

test("the trail ends with a hanging slash so the title reads as its last crumb", async (t) => {
	const app = await openStoryWithTrail();
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	const parts = await topicTrail(page).evaluate((nav) => [...nav.children].map((node) => [node.className, node.textContent]));
	assert.deepEqual(parts, [
		["app-topic-crumb", "Technology"], ["app-topic-crumb-sep", "/"],
		["app-topic-crumb", harborWeek.name], ["app-topic-crumb-sep", "/"],
	]);
	assert.equal(await topicTrail(page).locator(".app-topic-crumb-sep[aria-hidden=\"true\"]").count(), 2);
	assert.deepEqual(app.errors, []);
});

test("an event named like the story's own title is left out of that story's trail", async (t) => {
	const app = await openStoryWithTrail({ nodes: [[harborWeek.id, "storyline", topics[0].label, -1, 3, 1]] });
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology"]);
	assert.deepEqual(app.errors, []);
});

test("an event's Topic Article trail shows its interest", async (t) => {
	const app = await openReader({
		responses: [placementRoute(), { match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(harborWeek.id));
	await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology"]);
	assert.deepEqual(app.errors, []);
});

test("a topic outside the placement file shows no trail", async (t) => {
	const app = await openReader({ responses: [placementRoute()] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 1).click();
	await articlePane(page).getByRole("heading", { name: topics[1].label, exact: true }).waitFor();
	assert(await waitFor(() => placementTraffic(app).length > 0));
	await page.waitForTimeout(300);
	assert.equal(await topicTrail(page).count(), 0);
	assert.equal(await articlePane(page).locator("header.bc-reader-head > :first-child").evaluate((node) => node.tagName), "H1");
	assert.deepEqual(app.errors, []);
});

test("a redirected story ID finds its trail", async (t) => {
	const old = "story:harbor-before-the-inspection";
	const app = await openReader({ redirects: { [old]: topics[0].id }, responses: [placementRoute()] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(old));
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology", harborWeek.name]);
	assert.deepEqual(app.errors, []);
});

test("the trail appears when the placement file arrives after the brief", async (t) => {
	const app = await openStoryWithTrail(undefined, { delay: 1500 });
	t.after(() => app.browser.close());
	const { page } = app;
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	assert.equal(await topicTrail(page).count(), 0, "the brief paints before the placement file arrives");
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology", harborWeek.name]);
	assert.equal(traffic(app).length, 1, "the article was not reopened");
	assert.deepEqual(app.errors, []);
});

test("a placement file that fails to load leaves the brief without a trail", async (t) => {
	const app = await openStoryWithTrail(undefined, { status: 503, text: "" });
	t.after(() => app.browser.close());
	const { page } = app;
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	assert(await waitFor(() => placementTraffic(app).length > 0));
	await page.waitForTimeout(300);
	assert.equal(await topicTrail(page).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a long trail compacts to first, an ellipsis and last", async (t) => {
	const app = await openStoryWithTrail({
		nodes: [["theme:harbor", "theme", "Harbor works", -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"]],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology", "…", harborWeek.name]);
	await topicTrail(page).getByRole("button", { name: "More levels" }).click();
	const menu = page.locator("#app-row-menu");
	await menu.getByRole("menuitem", { name: "Harbor works", exact: true }).waitFor();
	assert(await menu.evaluate((node) => node.classList.contains("dropdown")));
	assert.equal(await topicTrail(page).getByRole("button", { name: "More levels" }).getAttribute("aria-expanded"), "true");
	assert.deepEqual(app.errors, []);
});

test("crumbs are plain links with no rule beneath the trail", async (t) => {
	const app = await openStoryWithTrail();
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	const crumb = topicTrail(page).locator(".app-topic-crumb").first();
	const rest = await crumb.evaluate((node) => {
		const style = getComputedStyle(node);
		return { size: style.fontSize, weight: style.fontWeight, line: style.textDecorationLine, rule: getComputedStyle(node.parentElement).borderBottomWidth };
	});
	assert.deepEqual(rest, { size: "12px", weight: "400", line: "none", rule: "0px" });
	await crumb.hover();
	const hovered = await crumb.evaluate((node) => {
		const probe = document.createElement("span");
		probe.style.color = "var(--reader-link)";
		node.parentElement.append(probe);
		const accent = getComputedStyle(probe).color;
		probe.remove();
		return { line: getComputedStyle(node).textDecorationLine, color: getComputedStyle(node).color, accent };
	});
	assert.equal(hovered.line, "underline");
	assert.equal(hovered.color, hovered.accent);
	assert.deepEqual(app.errors, []);
});

const eventRoute = (event = harborWeek, kind = "storyline") => ({
	match: (url) => url === api + "/article?id=" + encodeURIComponent(event.id),
	json: { ...responseFor(0), topic: { id: event.id, kind, label: event.name } },
});

test("a followed interest crumb selects its rail view with By topic on", async (t) => {
	const app = await openReader({ byTopic: false, responses: [placementRoute()] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	await topicTrail(page).getByRole("button", { name: "Technology", exact: true }).click();
	await articlePane(page).waitFor({ state: "detached" });
	const rail = page.locator('#app-rail [data-app-view="topic:technology"]');
	assert.equal(await rail.getAttribute("aria-pressed"), "true");
	assert.equal(await page.locator("#app-topics-tab").getAttribute("aria-selected"), "true");
	assert.equal(new URL(page.url()).searchParams.has("topic"), false);
	await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
	assert.equal(await page.getByRole("menuitemradio", { name: "Unread only" }).getAttribute("aria-checked"), "true");
	await page.getByRole("menuitemradio", { name: "All items" }).click();
	await card(page, 0).click();
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	await topicTrail(page).getByRole("button", { name: "Technology", exact: true }).click();
	await articlePane(page).waitFor({ state: "detached" });
	assert.equal(await rail.getAttribute("aria-pressed"), "true");
	assert.deepEqual(app.errors, []);
});

test("an interest crumb the user doesn't follow is plain text", async (t) => {
	const app = await openStoryWithTrail({
		nodes: [[harborWeek.id, "storyline", harborWeek.name, -1, 6, 1]],
		stories: [[topics[0].id, topics[0].label, 0, 6, 1, "harbor bridge"]],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Science", harborWeek.name]);
	const science = topicTrail(page).locator(".app-topic-crumb").first();
	assert.deepEqual(await science.evaluate((node) => ({ tag: node.tagName, role: node.getAttribute("role"), cursor: getComputedStyle(node).cursor })),
		{ tag: "SPAN", role: null, cursor: "default" });
	assert.equal(await topicTrail(page).getByRole("button", { name: "Science" }).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("an event crumb opens the event's Topic Article", async (t) => {
	const app = await openStoryWithTrail(undefined, undefined, { responses: [eventRoute()] });
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).getByRole("button", { name: harborWeek.name, exact: true }).click();
	await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	await topicTrail(page).waitFor();
	assert.deepEqual(await crumbTexts(page), ["Technology"]);
	assert.deepEqual(traffic(app).map(({ url }) => new URL(url).searchParams.get("id")), [topics[0].id, harborWeek.id]);
	assert.equal(new URL(page.url()).searchParams.get("topic"), harborWeek.id);
	assert.deepEqual(app.errors, []);
});

test("a crumb in the … menu opens its level", async (t) => {
	const theme = { id: "theme:harbor", name: "Harbor works" };
	const app = await openStoryWithTrail({
		nodes: [[theme.id, "theme", theme.name, -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"]],
	}, undefined, { responses: [eventRoute(theme, "theme")] });
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).getByRole("button", { name: "More levels" }).click();
	await page.locator("#app-row-menu").getByRole("menuitem", { name: theme.name, exact: true }).click();
	await articlePane(page).getByRole("heading", { name: theme.name, exact: true }).waitFor();
	await page.locator("#app-row-menu").waitFor({ state: "hidden" });
	assert.deepEqual(traffic(app).map(({ url }) => new URL(url).searchParams.get("id")), [topics[0].id, theme.id]);
	assert.deepEqual(app.errors, []);
});

test("a shared topic keeps By link selected and returns desktop keyboard focus to that list", async (t) => {
	const app = await openReader({ byTopic: false });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	const tab = page.getByRole("tab", { name: "By link", selected: true });
	await tab.waitFor();
	await member(page, 2).waitFor();
	await page.keyboard.press("Escape");
	await articlePane(page).waitFor({ state: "detached" });
	assert(await tab.evaluate((node) => node.getRootNode().activeElement === node));
	assert.deepEqual(app.errors, []);
});

test("a published article still opens from its URL when all of its local members have been read", async (t) => {
	const members = reports.filter(({ topic }) => topic === 0);
	const seen = Object.fromEntries(members.map((member) => ["hn:" + member.id, now]));
	const app = await openReader({ phone: true, seen });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	assert.deepEqual(traffic(app).map(({ url }) => url), [articleURL(topics[0])]);
	assert.deepEqual(app.store.get("HNewhere:seen_comments"), seen);
	assert.deepEqual(app.errors, []);
});

test("a direct link can reveal previously read local sources while its public brief is unavailable", async (t) => {
	const seen = Object.fromEntries(reports.slice(0, 2).map((member) => ["hn:" + member.id, now]));
	const app = await openReader({ seen, responses: [{ match: (url) => url === articleURL(topics[0]), status: 503 }] });
	t.after(() => app.browser.close());
	await app.page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	const sources = articlePane(app.page).locator(".app-topic-sources");
	await sources.getByRole("button", { name: "Load hidden links about this topic" }).click();
	await sources.getByRole("link", { name: reports[0].title, exact: true }).waitFor();
	assert.equal(app.requests.some(({ url }) => url.startsWith(api + "/coverage")), false);
	assert.deepEqual(app.store.get("HNewhere:seen_comments"), seen);
	assert.deepEqual(app.errors, []);
});

for (const phone of [false, true]) {
	test(`a topic preserves its filtered ${phone ? "phone" : "desktop"} list and scroll position`, async (t) => {
		const moreTopics = Array.from({ length: 18 }, (_, i) => ({
			id: "story:project-" + i, label: "Project " + i + " wins a local grant", curated: true, kind: "story",
		}));
		const moreStories = moreTopics.flatMap((topic, i) => [0, 1].map((j) => ({
			...reports[j], topic: i + topics.length, id: 93000 + i * 2 + j, time: now - 10 - i * 2 - j,
			url: "https://publisher" + j + ".example/project-" + i, title: topic.label + " in district " + j,
		})));
		const app = await openReader({ phone, local: [...reports, ...moreStories], catalogTopics: [...topics, ...moreTopics] });
		t.after(() => app.browser.close());
		const { page } = app;
		await page.goto(base);
		const filter = page.locator(phone ? "#app-rail-interests" : '#app-rail [data-app-view="topic:technology"]');
		await filter.click();
		if (phone) await page.locator("#app-list-body").getByRole("button", { name: "Technology", exact: true }).click();
		const target = page.locator('[data-shared-topic="' + moreTopics[12].id + '"]');
		await target.scrollIntoViewIfNeeded();
		const offset = () => target.evaluate((node, phone) => phone ? window.scrollY : node.closest("#app-list-body").scrollTop, phone);
		const before = await offset();
		assert(before > 0);
		await target.press("Enter");
		await articlePane(page).getByRole("heading", { name: moreTopics[12].label, exact: true }).waitFor();
		if (phone) {
			await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
			await page.locator("#app-bar-back").tap();
			await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
		} else {
			assert.equal(await offset(), before);
			await page.keyboard.press("Escape");
		}
		assert.equal(await filter.getAttribute("aria-pressed"), "true");
		assert.equal(await offset(), before);
		assert(await target.evaluate((node) => node.getRootNode().activeElement === node));
		assert.deepEqual(app.errors, []);
	});
}

test("hidden sources are excluded from the brief, timeline and list of sources", async (t) => {
	const dto = responseFor(0, [extra]);
	dto.sections[0].paragraphs.push({ text: "A previously hidden dispatch reports confidential cargo figures.", sourceIds: [extra.id] });
	dto.timeline.push({ date: new Date().toISOString(), kind: "shared", text: "Hidden shipping dispatch", sourceIds: [extra.id] });
	const app = await openReader({ hidden: extra, more: [extra], responses: [{ match: (url) => url === articleURL(topics[0]), json: dto }] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).click();
	const article = articlePane(page);
	await article.getByText(summaries[0], { exact: false }).first().waitFor();
	await article.getByRole("heading", { name: "Sources", exact: true }).waitFor();
	assert.equal(await article.getByRole("group", { name: "Topic article views" }).count(), 0);
	assert.doesNotMatch(await article.textContent(), /confidential cargo|shipping dispatch|shipping lane|port\.example|Shipping resumes/i);
	assert.deepEqual(app.errors, []);
});

const sidebarArticle = STORIES[0].url;
const launchedList = (page) => page.locator("#app-list-body");

for (const surface of ["desktop", "phone", "Sidebar"]) {
	test(`changing timeline mode preserves the ${surface} scroll offset`, async (t) => {
		const catalogTopics = Array.from({ length: 18 }, (_, i) => ({
			id: "story:project-" + i, label: "Project " + i + " wins a local grant", curated: true, kind: "story",
		}));
		const local = catalogTopics.flatMap((topic, i) => [0, 1].map((j) => ({
			...reports[j], topic: i, id: 93000 + i * 2 + j, time: now - 10 - i * 2 - j,
			url: "https://publisher" + j + ".example/project-" + i, title: topic.label + " in district " + j,
		})));
		const sidebar = surface === "Sidebar";
		const phone = surface === "phone";
		const app = sidebar ? await openSidebarHome({ local, catalogTopics }) :
			await openReader({ local, catalogTopics, byTopic: false, phone });
		t.after(() => app.browser.close());
		const page = sidebar ? await openFrontPages(app.page) : app.page;
		if (!sidebar) await page.goto(base);
		const list = launchedList(page);
		const tab = (mode) => page.getByRole("tab", { name: mode, exact: true });
		await tab("By topic").waitFor();
		await list.getByRole("link", { name: local[0].title, exact: true }).waitFor();
		const offset = () => list.evaluate((node, phone) => phone ? window.scrollY : node.scrollTop, phone);
		await list.evaluate((node, phone) => {
			if (phone) window.scrollTo(0, 30);
			else node.scrollTop = 440;
		}, phone);
		const before = await offset();
		assert.equal(before, phone ? 30 : 440);
		await tab("By topic").click();
		await list.locator(".app-topic-row").first().waitFor();
		assert.equal(await offset(), before, "switching to groups keeps the viewport in place");
		const topicsEnd = await list.evaluate((node) => node.scrollHeight - node.clientHeight);
		await tab("By link").click();
		await list.getByRole("link", { name: local[0].title, exact: true }).waitFor();
		assert.equal(await offset(), before, "switching back to links keeps the viewport in place");
		if (!phone) {
			const linksEnd = await list.evaluate((node) => node.scrollHeight - node.clientHeight);
			const startWithTopics = topicsEnd > linksEnd;
			if (startWithTopics) {
				await tab("By topic").click();
				await list.locator(".app-topic-row").first().waitFor();
			}
			await list.evaluate((node) => { node.scrollTop = node.scrollHeight; });
			await tab(startWithTopics ? "By link" : "By topic").click();
			await list.locator(startWithTopics ? ".browse-row" : ".app-topic-row").first().waitFor();
			const end = await list.evaluate((node) => node.scrollHeight - node.clientHeight);
			assert(end > 0);
			assert.equal(await offset(), end, "the shorter timeline stops at its last visible row");
		}
		assert.deepEqual(app.errors, []);
	});
}

const substantiveRelated = "The inspection report is worth reading in full: the crews checked every bearing on the eastern span, " +
	"replaced two expansion joints that had been flagged in the spring survey, and ran a load test with loaded trucks before the " +
	"city lifted the closure, which is why the reopening slipped from Saturday night to Monday morning.";
const topicComments = {
	89101: ["Inspectors reopened two lanes first, then the rest after the load test.", "The overnight checks found nothing structural.", substantiveRelated],
	89102: ["Monday traffic was lighter than expected."],
};
function topicItemResponses() {
	const responses = [];
	for (const story of reports) {
		const texts = topicComments[story.id] || [];
		const kids = texts.map((_, k) => story.id * 100 + k + 1);
		responses.push({ match: (url) => url === "https://hacker-news.firebaseio.com/v0/item/" + story.id + ".json",
			json: { id: story.id, type: "story", by: "poster", title: story.title, url: story.url, score: 40, time: story.time, descendants: kids.length, kids } });
		texts.forEach((text, k) => responses.push({ match: (url) => url === "https://hacker-news.firebaseio.com/v0/item/" + (story.id * 100 + k + 1) + ".json",
			json: { id: story.id * 100 + k + 1, type: "comment", by: "reader" + k, text, time: now - 600 * (k + 1), parent: story.id, kids: [] } }));
	}
	return responses;
}

async function openSidebarHome({ byTopic = false, catalogStatus = 200, catalogGate, local = reports, values = {}, responses = [], placement = placementRoute(), collected = null, engine, catalogTopics = topics } = {}) {
	const pages = local.map(({ id, url, topic }) => ({ key: url.slice(8), topicIds: [catalogTopics[topic].id], posts: [["hn:" + id, (topicComments[id] || []).length]] }));
	const app = await launchApp({
		...(engine ? { engine } : {}),
		topHosts: [new URL(sidebarArticle).hostname], sharedStore: true,
		settings: {
			sources: { hn: true }, autoOpenSidebar: true, updateCheck: false, sourceRefreshMinutes: 0,
			frontPageMode: "topics", frontPageTopics: ["technology"],
		},
		values: {
			...values,
			"HNewhere:app_browse_topics": byTopic,
			"HNewhere:frontpage_feed:technology/hn/front/": {
				timestamp: Date.now(), stories: local.map((story) => ({ ...story, topic: "technology" })),
			},
			"HNewhere:queue": [{ ...reports[2], key: reports[2].url.slice(8), addedAt: now * 1000 }],
			"HNewhere:collection_filed": true,
			"HNewhere:collected_migrated": true,
			"HNewhere:collected": collected || [{ ...reports[3], key: reports[3].url.slice(8), addedAt: now * 1000 }],
		},
		responses: [
			{ match: (url) => url === api, status: catalogStatus, gate: catalogGate, json: { version: 1, generatedAt: new Date().toISOString(), topics: catalogTopics, pages } },
			placement, ...topicItemResponses(), ...responses,
		],
	});
	app.page.setDefaultTimeout(8000);
	await app.page.goto(sidebarArticle);
	await app.page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	return app;
}

async function openSidebarLibrary(page) {
	await page.locator("#sidebar-library").click();
	await page.locator("#panel.browsing").waitFor();
	await page.locator("#browse-tab-collection").waitFor();
}

test("Reader launched from the Sidebar shows By link | By topic when a topic has two links", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	await page.locator("#app-list-view").waitFor();
	assert.equal(await page.locator("#app-all-links-tab").getAttribute("aria-selected"), "true");
	await page.locator("#app-topics-tab").click();
	await launchedList(page).locator(".app-topic-row").first().waitFor();
	const names = await launchedList(page).locator(".app-topic-name").allTextContents();
	assert(names.includes(topics[0].label), names.join(" | "));
	assert.equal(await page.locator("#app-topics-tab").getAttribute("aria-selected"), "true");
	assert.deepEqual(app.errors, []);
});

test("By link restores the rows in Reader launched from the Sidebar", async (t) => {
	const app = await openSidebarHome({ byTopic: true });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	await launchedList(page).locator(".app-topic-row").first().waitFor();
	await page.locator("#app-all-links-tab").click();
	await launchedList(page).locator(".browse-row").first().waitFor();
	assert.equal(await launchedList(page).locator(".app-topic-row").count(), 0);
	assert.deepEqual(app.errors, []);
});

test("Reader remembers By topic across launches from the Sidebar", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const first = await openFrontPages(app.page);
	await first.locator("#app-topics-tab").click();
	await launchedList(first).locator(".app-topic-row").first().waitFor();
	await first.close();
	const page = await openFrontPages(app.page);
	await launchedList(page).locator(".app-topic-row").first().waitFor();
	assert.equal(await page.locator("#app-topics-tab").getAttribute("aria-selected"), "true");
	assert.deepEqual(app.errors, []);
});

test("Queue and Collection never show the Sidebar's topic tabs", async (t) => {
	const app = await openSidebarHome({ byTopic: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await openSidebarLibrary(page);
	for (const tab of ["queue", "collection"]) {
		await page.locator("#browse-tab-" + tab).click();
		await page.waitForTimeout(300);
		assert.equal(await page.locator("#app-list-view").count(), 0, tab);
	}
	assert.deepEqual(app.errors, []);
});

test("Reader launched from the Sidebar lists Front Pages when the index is unavailable", async (t) => {
	const app = await openSidebarHome({ byTopic: true, catalogStatus: 503 });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	await launchedList(page).locator(".browse-row, .app-topic-row").first().waitFor();
	assert.deepEqual(app.errors, []);
});

const sidebarTopic = (page) => page.locator("#comments-content .sidebar-topic");

test("Reader launched from the Sidebar retains a published topic submission when its comments are unavailable", async (t) => {
	const article = responseFor(0);
	const id = 89140;
	article.sources[0].discussions.push({ source: "hn", url: "https://news.ycombinator.com/item?id=" + id,
		title: "Harbor approaches", comments: 381 });
	const app = await openSidebarHome({ byTopic: true, responses: [
		{ match: (url) => url === articleURL(topics[0]), json: article },
		{ match: (url) => url === "https://hacker-news.firebaseio.com/v0/item/" + id + ".json", status: 503 },
	] });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	await card(page, 0).click();
	await articlePane(page).getByText(summaries[0], { exact: false }).first().waitFor();
	await page.locator(".app-topic-discussions").getByText(topicComments[89101][0], { exact: false }).first().waitFor();
	await page.getByRole("button", { name: "Discussion sources", exact: true }).click();
	const row = page.locator('#app-topic-discussion-sources .source-menu-entry').filter({ has: page.locator('[data-discussion-key="hn:' + id + '"]') });
	assert.equal(await row.count(), 1);
	assert.equal(await row.locator(".source-menu-count").textContent(), "381");
});

test("Sidebar opens a published topic brief, citations and sources in Reader and preserves the original discussion", async (t) => {
	const article = responseFor(0);
	const excerpt = "Every eastern bearing passed the final inspection.";
	const source = article.sources[0];
	source.excerpt = excerpt;
	const references = { sourceIds: [source.id], citations: [{ sourceId: source.id, excerpt }] };
	article.changes = [{ text: "The latest inspection covers both lanes.", ...references }];
	article.timeline = [{ date: "2026-12-01", kind: "event", text: "Engineers cleared the eastern span.", ...references }];
	const { promise: gate, resolve: deliverBrief } = Promise.withResolvers();
	const app = await openSidebarHome({ byTopic: true, responses: [
		{ match: (url) => url === articleURL(topics[0]), json: article, gate },
	] });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	await card(page, 0).click();
	const brief = articlePane(page);
	await brief.getByRole("heading", { name: topics[0].label }).waitFor();
	const loading = brief.getByRole("status").filter({ hasText: "Loading the brief…" });
	await loading.locator(".browse-skeleton-bar").first().waitFor();
	deliverBrief();
	await brief.getByText(summaries[0], { exact: false }).first().waitFor();
	assert.equal(await loading.count(), 0);
	await brief.getByRole("heading", { name: "What changed" }).waitFor();
	await brief.getByText(article.changes[0].text, { exact: false }).first().waitFor();
	const timeline = brief.getByRole("list", { name: "Timeline" });
	assert.equal(await timeline.locator("time").getAttribute("datetime"), article.timeline[0].date);
	await timeline.getByText(article.timeline[0].text, { exact: false }).first().waitFor();
	await timeline.getByRole("button", { name: "Source 1, " + source.publisher }).click();
	const inspector = brief.getByRole("dialog");
	assert.equal(await inspector.locator("blockquote").textContent(), excerpt);
	assert.equal(await inspector.getByRole("link", { name: "Open original in a new tab" }).getAttribute("href"), source.url);
	await inspector.getByRole("button", { name: "Close source" }).click();
	const sources = brief.getByRole("list", { name: "Sources" });
	assert.equal(await sources.getByRole("listitem").count(), 2);
	await sources.getByRole("button", { name: "Source 1, " + source.publisher }).click();
	assert.equal(await inspector.locator(".app-topic-source-excerpt").textContent(), excerpt);
	await inspector.getByRole("button", { name: "Close source" }).click();
	await sources.getByRole("link", { name: source.title, exact: true }).waitFor();
	await page.close();
	assert.equal(app.page.url(), sidebarArticle);
	await app.page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	assert.deepEqual(app.errors, []);
});

for (const surface of ["Reader", "Sidebar"]) test(surface + " timeline keeps both modes usable while loading and places two sentences beside square topic art", async (t) => {
	const photo = "https://media.example.org/bridge-deck.jpg";
	const sentences = "Crews inspected the bearings before dawn. Inspectors reopened the span on Monday.";
	const local = reports.map((story, i) => i ? story : { ...story, description: sentences + " Commuters returned the following morning.",
		url: "https://harbor.example.org/bridge", site: "r/engineering", publisher: "Harbor Gazette", image: photo });
	let release;
	const gate = new Promise((resolve) => { release = resolve; });
	t.after(() => release());
	const app = surface === "Reader" ? await openReader({ byTopic: false, local, indexRoute: { gate } })
		: await openSidebarHome({ byTopic: false, local, catalogGate: gate });
	t.after(() => app.browser.close());
	await app.context.route(photo, (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="green"/></svg>' }));
	const page = surface === "Reader" ? app.page : await openFrontPages(app.page);
	if (surface === "Reader") await page.goto(base);
	const root = page.locator("#app-list");
	const links = root.getByRole("tab", { name: "By link", exact: true });
	const topicsTab = root.getByRole("tab", { name: "By topic", exact: true });
	const linkRow = root.locator(".timeline-link").filter({ has: page.getByRole("link", { name: reports[0].title, exact: true }) });
	await linkRow.locator(".timeline-publisher").getByText("Harbor Gazette").waitFor();
	assert.equal(await linkRow.locator(".timeline-heading .item-age").count(), 1);
	assert(await waitFor(() => linkRow.evaluate((node) => {
		const box = node.querySelector(".browse-thumb-wrap").getBoundingClientRect();
		const inset = box.left - node.getBoundingClientRect().left - parseFloat(getComputedStyle(node).paddingLeft);
		return inset >= 11 && getComputedStyle(node, "::before").width === "7px" &&
			box.width === 60 && box.height === 60 && Math.abs(box.y - node.querySelector(".timeline-heading").getBoundingClientRect().y) < 2 &&
			node.querySelector(".browse-comments-total").getBoundingClientRect().y >= box.bottom;
	})));
	assert.equal(await linkRow.locator(".timeline-description").textContent(), sentences);
	await topicsTab.click({ timeout: 3000 });
	assert.equal(await topicsTab.getAttribute("aria-selected"), "true");
	await links.click({ timeout: 3000 });
	assert.equal(await links.getAttribute("aria-selected"), "true");
	await topicsTab.click();
	release();
	const row = root.locator('.app-topic-row[data-shared-topic="story:harbor-bridge"]');
	const art = row.locator(".app-topic-media:has(img[data-loaded])");
	await art.waitFor();
	let measure;
	assert(await waitFor(async () => {
		measure = await row.evaluate((node) => {
			const media = node.querySelector(".app-topic-media");
			const photo = media.getBoundingClientRect();
			const summary = node.querySelector(".timeline-description");
			return { width: photo.width, height: photo.height, right: photo.right, summaryX: summary.getBoundingClientRect().x,
				dot: parseFloat(getComputedStyle(node, "::before").width), inset: photo.left - node.getBoundingClientRect().left - parseFloat(getComputedStyle(node).paddingLeft), text: summary.textContent };
		});
		return measure.width === 60 && Math.abs(measure.width - measure.height) < 1 &&
			measure.dot === 7 && measure.inset >= measure.dot + 4 && measure.summaryX >= measure.right + 8;
	}), JSON.stringify(measure));
	assert.equal(measure.text, sentences);
	assert.equal(await topicsTab.getAttribute("aria-selected"), "true");
	await links.click();
	await linkRow.getByRole("link", { name: /comments/ }).waitFor();
	assert.deepEqual(app.errors, []);
});

test("By topic loads publisher photos for visible cards without first opening By link", async (t) => {
	const local = reports.map((story, i) => ({ ...story, url: "https://media.example.org/report-" + i }));
	const app = await openReader({ local, responses: local.map((story) => ({
		match: (url) => url === story.url, headers: "content-type: text/html",
		text: `<head><meta property="og:image" content="/photo-${story.topic}.jpg"></head>`,
	})) });
	t.after(() => app.browser.close());
	await app.context.route("https://media.example.org/photo-*.jpg", (route) => route.fulfill({
		contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="green"/></svg>',
	}));
	await app.page.goto(base);
	for (const i of [0, 1]) {
		await app.page.locator(`#app-list .app-topic-picture[data-loaded][src$="/photo-${i}.jpg"]`).first().waitFor();
	}
	assert.deepEqual(app.errors, []);
});

test("Reader recovers missing link and topic art and incomplete YouTube headlines", async (t) => {
	const video = "https://youtu.be/abcdefgh_01";
	const pageURL = "https://harbor.example.org/bridge";
	const image = "https://harbor.example.org/front.jpg";
	const local = reports.map((story, i) => i === 0 ? { ...story, url: pageURL }
		: i === 2 ? { ...story, url: video, title: "YOUTUBE -" } : story);
	const embed = "https://www.youtube.com/oembed?url=" + encodeURIComponent("https://www.youtube.com/watch?v=abcdefgh_01") + "&format=json";
	const app = await openReader({ byTopic: false, local, responses: [
		{ match: (url) => url === pageURL, headers: "content-type: text/html", text: '<head><link rel="image_src" href="/front.jpg"></head>' },
		{ match: (url) => url === embed, json: { title: "A new telescope at the observatory" } },
	] });
	t.after(() => app.browser.close());
	for (const url of [image, "https://i.ytimg.com/vi/abcdefgh_01/hqdefault.jpg"]) {
		await app.context.route(url, (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"><rect width="200" height="150" fill="green"/></svg>' }));
	}
	await app.page.goto(base);
	const list = app.page.locator("#app-list");
	await list.getByRole("link", { name: "A new telescope at the observatory" }).waitFor();
	await list.locator('.browse-thumb[src="' + image + '"]').first().waitFor();
	await list.locator('.browse-thumb[src*="/vi/abcdefgh_01/"]').first().waitFor();
	await list.getByRole("tab", { name: "By topic", exact: true }).click();
	await list.locator('.app-topic-picture[src="' + image + '"]').first().waitFor();
	assert.equal(app.requests.filter(({ url }) => url === embed).length, 1);
	assert.deepEqual(app.errors, []);
});

test("By link uses the Mastodon provider and resolves publications for links without a provider", async (t) => {
	const listing = [
		{ url: "https://gazette.example.org/report", title: "Local bridge reopens", provider_name: "Harbor Gazette" },
		{ url: "https://www.theguardian.com/world/article", title: "New international agreement" },
		{ url: "https://archive.example.org/records", title: "The collection of letters" },
	];
	const app = await launchApp({
		settings: { sources: { mastodon: true }, frontPageMode: "sources", frontPageIncludeTopLinks: false, updateCheck: false },
		responses: [{ match: (url) => url.startsWith("https://mastodon.social/api/v1/trends/links?"), json: listing }],
	});
	t.after(() => app.browser.close());
	await app.page.goto(base);
	for (const [index, expected] of ["Harbor Gazette", "The Guardian", "Example"].entries()) {
		const row = app.page.locator("#app-list-body .timeline-link").filter({ hasText: listing[index].title });
		await row.locator(".timeline-publisher").getByText(expected, { exact: true }).waitFor({ timeout: 7000 });
	}
	assert.deepEqual(app.errors, []);
});

test("the Sidebar never mounts Front Pages previews on a publisher", async (t) => {
	const pageURL = "https://harbor.example.org/publication";
	const otherURL = "https://campus.example.org/publication";
	const publicText = "The eastern span reopened after the inspections. Crews now monitor it daily.";
	const restrictedText = "Do not show this description.";
	const storedText = "Private browsing session preview.";
	const privateImage = "https://media.example.org/private-visit.jpg";
	const otherImage = "https://media.example.org/restricted.jpg";
	const local = reports.map((story, i) => ({ ...story, url: i === 0 ? pageURL : i === 2 ? otherURL : story.url }));
	const app = await openSidebarHome({ byTopic: true, local, values: {
		"HNewhere:looks": { [pageURL.slice(8)]: { at: Date.now(), site: "Private subscriber view", description: storedText, image: privateImage } },
	}, responses: [
		{ match: (url) => url === pageURL, text: '<html lang="en"><head><meta property="og:site_name" content="Harbor Gazette"><meta name="description" content="' + publicText + ' A third sentence."></head></html>',
			headers: "content-type: text/html" },
		{ match: (url) => url === otherURL, text: '<head><meta name="robots" content="nosnippet, noimageindex"><meta property="og:site_name" content="Campus Observer"><meta name="description" content="' + restrictedText + '"><meta property="og:image" content="' + otherImage + '"></head>',
			headers: "content-type: text/html" },
	] });
	t.after(() => app.browser.close());
	const page = app.page;
	await openSidebarLibrary(page);
	const list = page.locator("#browse-view");
	assert.equal(await list.locator(".timeline-link, .app-topic-row").count(), 0);
	assert.equal(await list.getByText(publicText).count(), 0);
	assert.equal(await list.getByText(restrictedText).count(), 0);
	assert.equal(await list.getByText(storedText).count(), 0);
	assert.equal(await list.getByText("Private subscriber view").count(), 0);
	assert.equal(await list.locator('img[src="' + privateImage + '"],img[src="' + otherImage + '"]').count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a related view whose threads won't load says so under its notice", async (t) => {
	const app = await openRelatedView({ posts: [["hn:89199", 5, 0]] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#comments-content .no-discussion").filter({ hasText: "No discussion of this topic could be loaded." }).waitFor();
	assert.equal(await page.locator("#comments-content .comment").count(), 0);
	assert.equal(await page.locator("#comments-content .sidebar-topic .settings-notice").textContent(), relatedNotice);
	assert.deepEqual(app.errors, []);
});


test("the Sidebar keeps the placement file in script storage and revalidates it", async (t) => {
	const app = await openQuietPage({ placementOptions: { headers: 'content-type: application/json\r\netag: W/"placement-v1-7"' } });
	t.after(() => app.browser.close());
	const { page } = app;
	const related = page.locator("#hn-submit-button[data-hnewhere-related]");
	await related.waitFor();
	assert.equal(placementTraffic(app).length, 1);
	const stored = app.store.get("HNewhere:topic_placement");
	assert.equal(stored?.etag, 'W/"placement-v1-7"');
	assert.equal(typeof stored?.text, "string");
	await page.reload();
	await related.waitFor();
	assert.equal(placementTraffic(app).length, 1, "a fresh stored copy is used on the next visit");
	app.store.set("HNewhere:topic_placement", { ...stored, fetchedAt: Date.now() - 4 * 60 * 60 * 1000 });
	Object.assign(app.placementRoute, { status: 304, text: "", json: undefined });
	await page.reload();
	await related.waitFor();
	const requests = placementTraffic(app);
	assert.equal(requests.length, 2);
	assert.equal(requests[1].headers["If-None-Match"], 'W/"placement-v1-7"');
	assert.deepEqual(app.errors, []);
});


const quietArticle = "https://quiet.example.com/2026/12/harbor-bridge";
const quietTitle = "Harbor bridge reopens after the overnight inspections";

async function openQuietPage({ reliable = 1, posts = [["hn:89101", 2, 0], ["hn:89102", 1, 0]], title = quietTitle, script = "", values = {}, theme = null, placementOptions } = {}) {
	const fixture = theme ? {
		nodes: [["theme:harbor-works", "theme", theme, -1, 3, 1, []], [harborWeek.id, "storyline", harborWeek.name, 0, 3, reliable, posts]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge reopens overnight inspections"]],
	} : {
		nodes: [[harborWeek.id, "storyline", harborWeek.name, -1, 3, reliable, posts]],
		stories: [[topics[0].id, topics[0].label, 0, 3, 1, "harbor bridge reopens overnight inspections"]],
	};
	const route = placementRoute(fixture, placementOptions);
	const app = await launchApp({
		topHosts: [new URL(quietArticle).hostname], sharedStore: true,
		settings: { sources: { hn: true }, updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "topics", frontPageTopics: ["technology"] },
		values,
		pages: { [quietArticle]: { html: `<!doctype html><title>${title}</title><article><h1>${quietTitle}</h1><p>The bridge carried traffic again on Monday after a night of checks.</p></article>${script}` } },
		responses: [route, ...topicItemResponses()],
	});
	app.placementRoute = route;
	app.page.setDefaultTimeout(8000);
	await app.page.goto(quietArticle);
	return app;
}

test("a page with no discussion offers its event's discussion from the (BC) button", async (t) => {
	const app = await openQuietPage();
	t.after(() => app.browser.close());
	const { page } = app;
	const button = page.locator("#hn-submit-button[data-hnewhere-related]");
	await button.waitFor();
	assert.equal(await button.evaluate((node) => getComputedStyle(node).opacity), "1");
	assert.match(await button.getAttribute("aria-label"), /3 comments on the same event/);
	await button.click();
	const notice = page.locator("#comments-content .sidebar-topic .settings-notice");
	await notice.waitFor();
	assert.equal(await notice.textContent(), relatedNotice);
	assert.equal(await sidebarTopic(page).getByRole("navigation").count(), 0);
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	assert.equal(await page.locator("#hn-related-count").count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a page whose event isn't reliable shows nothing new", async (t) => {
	const app = await openQuietPage({ reliable: 0 });
	t.after(() => app.browser.close());
	const { page } = app;
	const button = page.locator("#hn-submit-button");
	await button.waitFor();
	assert(await waitFor(() => placementTraffic(app).length > 0));
	await page.waitForTimeout(400);
	assert.equal(await button.getAttribute("data-hnewhere-related"), null);
	await button.click();
	await page.locator("#comments-content .no-discussion").waitFor({ state: "attached" });
	await page.waitForTimeout(400);
	assert.equal(await sidebarTopic(page).count(), 0);
	assert.deepEqual(app.errors, []);
});

async function openExtendedPage({ reliable = 1, reducedMotion = false, posts = [["hn:89101", 3, 0], ["hn:89102", 1, 0]], article = sidebarArticle, responses = [] } = {}) {
	const fixture = {
		nodes: [[harborWeek.id, "storyline", harborWeek.name, -1, 3, reliable, posts]],
		pages: [[article.slice(8), 0]],
	};
	const app = await launchApp({
		topHosts: [new URL(article).hostname], sharedStore: true,
		settings: { sources: { hn: true }, autoOpenSidebar: true, updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "topics", frontPageTopics: ["technology"] },
		responses: [placementRoute(fixture), ...topicItemResponses(), ...responses],
	});
	app.page.setDefaultTimeout(8000);
	if (reducedMotion) await app.page.emulateMedia({ reducedMotion: "reduce" });
	await app.page.goto(article);
	await app.page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	return app;
}

const extendedLink = (page) => page.locator("#sidebar-discussion-tools .sidebar-extended-link");

test("Extended discussion opens the page's event and Discussion returns", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	await extendedLink(page).waitFor();
	assert.equal(await extendedLink(page).textContent(), "Extended discussion");
	const before = await page.locator("#comments-content .comment[data-comment-id]").count();
	await extendedLink(page).click();
	await sidebarTopic(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	assert.equal(await sidebarTopic(page).locator(".settings-notice").count(), 0);
	assert.equal(await extendedLink(page).isVisible(), false);
	await page.locator(".header-wordmark .wordmark-where").click();
	await sidebarTopic(page).waitFor({ state: "detached" });
	await waitFor(async () => (await page.locator("#comments-content .comment[data-comment-id]").count()) >= before);
	await extendedLink(page).waitFor();
	assert.deepEqual(app.errors, []);
});

test("no Extended discussion when the page's event isn't reliable", async (t) => {
	const app = await openExtendedPage({ reliable: 0 });
	t.after(() => app.browser.close());
	const { page } = app;
	assert(await waitFor(() => placementTraffic(app).length > 0));
	await page.waitForTimeout(500);
	assert.equal(await extendedLink(page).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("Extended discussion moves instantly under reduced motion", async (t) => {
	const app = await openExtendedPage({ reducedMotion: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await extendedLink(page).click();
	const running = await page.locator("#comments-content").evaluate((body) => body.getAnimations().length);
	assert.equal(running, 0);
	await sidebarTopic(page).waitFor();
	assert.deepEqual(app.errors, []);
});

const relatedLine = (page) => page.locator("#comments-content .comment .comment-related");

test("a substantive related comment joins the page's Best order with its Related line", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	const related = page.locator("#comments-content .comment").filter({ hasText: substantiveRelated.slice(0, 60) });
	await related.first().waitFor();
	assert.equal(await related.first().locator(".comment-related").textContent(), "Related: " + topics[0].label);
	assert.equal(await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).count(), 0, "short related comments stay out");
	const roots = await page.locator("#comments-content .top-level-comments > .comment").evaluateAll((nodes) => nodes.map((node) => Boolean(node.querySelector(":scope .comment-related"))));
	assert.equal(roots[0], false, "the page's own comment leads");
	assert(roots.slice(0, 5).filter(Boolean).length <= 1);
	assert(roots.slice(0, 20).filter(Boolean).length <= 3);
	assert.deepEqual(app.errors, []);
});

test("Related discussions in Sources turns related comments off", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	const related = page.locator("#comments-content .comment").filter({ hasText: substantiveRelated.slice(0, 60) }).first();
	await related.waitFor();
	await page.locator("#sidebar-discussion-tools").getByRole("button", { name: "Sources", exact: true }).click();
	const group = page.locator("#source-menu .source-group-head").filter({ hasText: "Related discussions" });
	await group.waitFor();
	await group.locator("input").uncheck();
	await related.waitFor({ state: "hidden" });
	assert(await page.locator("#comments-content .comment[data-comment-id]:visible").count() > 0, "the page's own comments stay");
	assert.deepEqual(app.errors, []);
});

test("the page's own discussion is never shown as related", async (t) => {
	const app = await openExtendedPage({ posts: [["hn:" + STORIES[0].id, STORIES[0].comments, 0], ["hn:89101", 3, 0]] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#comments-content .comment").filter({ hasText: substantiveRelated.slice(0, 60) }).first().waitFor();
	const labelled = await page.locator("#comments-content .comment").evaluateAll((nodes) =>
		nodes.filter((node) => node.querySelector(":scope .comment-related") && String(node.dataset.commentId || "").startsWith("hn:9001")).length);
	assert.equal(labelled, 0);
	assert.deepEqual(app.errors, []);
});

const pageCommentIds = (page) => page.locator("#comments-content .comment[data-comment-id]:visible").evaluateAll((nodes) => nodes.map((node) => node.dataset.commentId));
const sourcesButton = (page) => page.locator("#sidebar-discussion-tools").getByRole("button", { name: "Sources", exact: true });

test("a Sources filter on the page neither blanks a topic view nor is lost on return", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	const related = page.locator("#comments-content .comment").filter({ hasText: substantiveRelated.slice(0, 60) }).first();
	await related.waitFor();
	await sourcesButton(page).click();
	await page.locator("#source-menu .source-group-head").filter({ hasText: "Related discussions" }).locator("input").uncheck();
	await related.waitFor({ state: "hidden" });
	await sourcesButton(page).click();
	await extendedLink(page).click();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	await page.locator(".header-wordmark .wordmark-where").click();
	await sidebarTopic(page).waitFor({ state: "detached" });
	await page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	await page.waitForTimeout(500);
	assert.equal(await related.isVisible(), false, "the page's own Sources choice comes back");
	assert.deepEqual(app.errors, []);
});

test("Sync inside a topic view leaves the page's own discussion as it was", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#comments-content .comment").filter({ hasText: substantiveRelated.slice(0, 60) }).first().waitFor();
	await extendedLink(page).click();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	const sync = page.locator("#browse-home-sync");
	await sync.click();
	await waitFor(async () => (await sync.getAttribute("aria-busy")) !== "true", 10000);
	await page.waitForTimeout(800);
	await page.locator(".header-wordmark .wordmark-where").click();
	await sidebarTopic(page).waitFor({ state: "detached" });
	await page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	await page.waitForTimeout(800);
	assert.equal(await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).count(), 0, "no topic thread joins the page");
	assert.deepEqual(app.errors, []);
});

test("a topic view does not outlive a soft navigation", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const { page } = app;
	await extendedLink(page).click();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	await page.evaluate((next) => history.pushState({}, "", next), STORIES[7].url);
	await page.locator('#comments-content .comment[data-story-id="9008"]').first().waitFor({ timeout: 20000 });
	await page.waitForTimeout(500);
	assert.equal(await sidebarTopic(page).count(), 0);
	assert.equal(await page.locator("#panel").evaluate((panel) => panel.classList.contains("topic-view")), false);
	assert.equal(await page.locator("#panel").evaluate((panel) => panel.classList.contains("trail-elsewhere")), false, "the new page's discussion is not a topic view");
	assert.deepEqual(app.errors, []);
});

test("a switched-off source never supplies related discussions", async (t) => {
	const app = await openQuietPage({ posts: [["reddit:t3_offsource", 50, 0], ["hn:89101", 2, 0], ["hn:89102", 1, 0]] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#hn-submit-button[data-hnewhere-related]").waitFor();
	assert.match(await page.locator("#hn-submit-button").getAttribute("aria-label"), /\b3 comments on the same event/);
	await page.locator("#hn-submit-button").click();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	assert.equal(app.requests.some(({ url }) => /offsource/.test(url)), false);
	assert.deepEqual(app.errors, []);
});

function longThreadResponses(id, count) {
	const kids = Array.from({ length: count }, (_, k) => id * 100 + k + 1);
	return [
		{ match: (url) => url === "https://hacker-news.firebaseio.com/v0/item/" + id + ".json",
			json: { id, type: "story", by: "poster", title: "Harbor bridge follow-up " + id, url: "https://follow.example.org/" + id, score: 20, time: now - 3600, descendants: count, kids } },
		...kids.map((kid, k) => ({ match: (url) => url === "https://hacker-news.firebaseio.com/v0/item/" + kid + ".json",
			json: { id: kid, type: "comment", by: "long" + k, text: "Thread " + id + " reply " + k + ". " + substantiveRelated, time: now - 900 * (k + 1), parent: id, kids: [] } })),
	];
}

test("a resize after the (BC) button is replaced keeps its regular look", async (t) => {
	const app = await openQuietPage();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#hn-submit-button[data-hnewhere-related]").click();
	await page.locator("#comments-content .sidebar-topic").waitFor();
	await page.locator("#minimize").click();
	await page.locator("#hn-submit-button[data-hnewhere-related]").waitFor();
	await page.setViewportSize({ width: 1180, height: 760 });
	await page.waitForTimeout(400);
	assert.equal(await page.locator("#hn-submit-button[data-hnewhere-related]").evaluate((node) => getComputedStyle(node).opacity), "1");
	assert.deepEqual(app.errors, []);
});

test("with few comments of its own, a page takes at most one related comment near the top", async (t) => {
	const article = STORIES[2].url;
	const app = await openExtendedPage({
		article, posts: [["hn:89150", 2, 0], ["hn:89151", 2, 0]],
		responses: [...longThreadResponses(89150, 2), ...longThreadResponses(89151, 2)],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#comments-content .comment .comment-related").first().waitFor();
	await page.waitForTimeout(800);
	const roots = await page.locator("#comments-content .top-level-comments > .comment").evaluateAll((nodes) => nodes.map((node) => Boolean(node.querySelector(":scope .comment-related"))));
	assert(roots.slice(0, 5).filter(Boolean).length <= 1, JSON.stringify(roots));
	assert.deepEqual(app.errors, []);
});

test("a page whose title settles late still finds its event", async (t) => {
	const app = await openQuietPage({ title: "Loading", script: `<script>setTimeout(() => { document.title = ${JSON.stringify(quietTitle)}; }, 400);</script>` });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#hn-submit-button").waitFor();
	await page.waitForTimeout(1500);
	await page.locator("#hn-submit-button").click();
	await page.locator("#comments-content .sidebar-topic .settings-notice").waitFor();
	assert.deepEqual(app.errors, []);
});

test("a stored placement file from before event discussions is downloaded again", async (t) => {
	const old = placementFixture({ stories: [[topics[0].id, topics[0].label, 0, 3, 1, "harbor bridge reopens overnight inspections"]] });
	const app = await openQuietPage({ values: { "HNewhere:topic_placement": { revision: 1, fetchedAt: Date.now(), etag: "", text: JSON.stringify(old) } } });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#hn-submit-button[data-hnewhere-related]").waitFor();
	assert.equal(placementTraffic(app).length, 1);
	assert.deepEqual(app.errors, []);
});


test("the phone rail offers Interests after Collection and no pills row", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	const interests = page.locator("#app-rail-interests");
	await interests.waitFor();
	assert.equal(await interests.getAttribute("aria-label"), "Interests");
	const order = await page.locator("#app-rail").evaluate((rail) => [...rail.querySelectorAll("#app-rail-search, [data-app-view], #app-rail-interests, #settings-toggle")]
		.filter((node) => node.getClientRects().length).sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
		.map((node) => node.dataset.appView || node.id));
	assert.deepEqual(order.slice(-2), ["app-rail-interests", "settings-toggle"], order.join(" "));
	assert(order.indexOf("all") < order.indexOf("app-rail-interests"));
	assert.equal(await page.locator("#app-list-tags").isVisible(), false);
	assert.deepEqual(app.errors, []);
});


test("desktop Reader keeps its rail filters and shows no Interests item", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator('#app-rail [data-app-view="topic:technology"]').waitFor();
	assert.equal(await page.locator("#app-rail-interests").isVisible(), false);
	assert.deepEqual(app.errors, []);
});

const iconTip = (page) => page.locator(".app-tip.icon-tip");

test("an icon button in Reader shows its name in a tooltip and keeps its title", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	const sync = page.locator("#app-list-sync");
	await sync.hover();
	await iconTip(page).waitFor();
	assert.equal((await iconTip(page).textContent()).split("\n")[0], "Sync");
	const [tipBox, syncBox] = await Promise.all([iconTip(page).boundingBox(), sync.boundingBox()]);
	assert(tipBox.y >= syncBox.y + syncBox.height, "the tip sits below the button");
	await page.mouse.move(5, 600);
	await iconTip(page).waitFor({ state: "hidden" });
	assert.equal(await sync.getAttribute("title"), "Sync");
	assert.deepEqual(app.errors, []);
});

test("a topic row opens its contextual menu from the keyboard without a More button", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).hover();
	assert.equal(await page.locator("#app-list-body .browse-more").count(), 0);
	await card(page, 0).press("Shift+F10");
	await page.getByRole("menu", { name: "This topic" }).waitFor();
	assert.deepEqual(app.errors, []);
});

test("an icon button in the Sidebar shows its name in a tooltip", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#minimize").hover();
	await iconTip(page).waitFor();
	assert.equal(await iconTip(page).textContent(), "Minimize");
	assert.deepEqual(app.errors, []);
});

const syncedLine = /^Last synced (just now|\d+ minutes? ago)$/;

test("the phone title menu shows when the view last synced, as a line you can't choose", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator("#app-list-heading-button").click();
	const menu = page.locator("#app-row-menu");
	const line = menu.locator(".app-menu-label");
	await line.waitFor();
	assert.match(await line.textContent(), syncedLine);
	assert.equal(await line.getAttribute("role"), null);
	assert(!(await menu.getByRole("menuitem").allTextContents()).some((text) => text.startsWith("Last synced")));
	const names = await menu.locator(":scope > *").evaluateAll((nodes) => nodes.map((node) => node.textContent));
	assert.match(names[0], syncedLine);
	assert.equal(names[1], "Sync");
	assert.deepEqual(app.errors, []);
});

test("the desktop Sync tooltip in Reader says when the view last synced", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator("#app-list-sync").hover();
	await iconTip(page).waitFor();
	assert.match(await iconTip(page).textContent(), /^Sync\nLast synced (just now|\d+ minutes? ago)$/);
	assert.deepEqual(app.errors, []);
});

test("the Sidebar Sync tooltip identifies discussion sync", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const { page } = app;
	const sync = page.locator("#browse-home-sync");
	await sync.waitFor();
	await sync.hover();
	await iconTip(page).waitFor();
	assert.match(await iconTip(page).textContent(), /^Sync/);
	assert.deepEqual(app.errors, []);
});


async function openSourcesReader({ phone = false } = {}) {
	const synced = now * 1000;
	const older = (now - 3 * 3600) * 1000;
	const app = await launchApp({
		...(phone && { viewport: { width: 390, height: 844 }, hasTouch: true }),
		settings: { sources: { hn: true, lemmy: true }, updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources" },
		values: {
			"HNewhere:app_panes": { list: true, discussion: true },
			"HNewhere:frontpage_feed:/hn/front/": { timestamp: synced, status: "ok", lastSuccessAt: synced, stories: reports.slice(0, 3) },
			"HNewhere:frontpage_feed:/lemmy/front/": { timestamp: older, status: "ok", lastSuccessAt: older,
				stories: reports.slice(3, 6).map((story, i) => ({ ...story, source: "lemmy", id: 98100 + i })) },
		},
		responses: [{ match: (url) => url === api, json: { version: 1, generatedAt: new Date().toISOString(), topics, pages: [] } }],
	});
	app.page.setDefaultTimeout(8000);
	return app;
}

test("the Sync tooltip follows a view switch before the list repaints", async (t) => {
	const app = await openSourcesReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await page.locator("#app-list-body .browse-title-link").first().waitFor();
	await page.locator('#app-rail [data-app-view="source:lemmy"]').waitFor();
	const text = await page.locator("#app-list-sync").evaluate((sync) => {
		const shadow = sync.getRootNode();
		shadow.querySelector('#app-rail [data-app-view="source:lemmy"]').click();
		sync.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, composed: true, pointerType: "mouse" }));
		return shadow.querySelector(".app-tip.icon-tip").textContent;
	});
	assert.equal(text, "Sync\nLast synced 3 hours ago");
	assert.deepEqual(app.errors, []);
});

test("an icon tooltip goes away when its button leaves the page", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator("#app-list-sync").hover();
	await iconTip(page).waitFor();
	await page.locator("#app-list-sync").evaluate((sync) => sync.remove());
	await iconTip(page).waitFor({ state: "hidden", timeout: 2000 });
	assert.deepEqual(app.errors, []);
});

test("a button named only by its title keeps its name while its tooltip shows", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator("#app-list-sync").evaluate((sync) => {
		const probe = document.createElement("button");
		probe.type = "button";
		probe.id = "zz-title-only";
		probe.title = "Title-only control";
		probe.innerHTML = '<svg width="16" height="16"><circle cx="8" cy="8" r="6"/></svg>';
		sync.after(probe);
	});
	const probe = page.locator("#zz-title-only");
	await probe.hover();
	await iconTip(page).waitFor();
	assert.equal(await page.getByRole("button", { name: "Title-only control", exact: true }).count(), 1);
	await page.mouse.move(5, 600);
	await iconTip(page).waitFor({ state: "hidden" });
	assert.equal(await probe.getAttribute("title"), "Title-only control");
	assert.equal(await probe.getAttribute("aria-label"), null);
	assert.deepEqual(app.errors, []);
});

test("hovering a button whose tooltip came from keyboard focus hides the native tooltip too", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.keyboard.press("Shift");
	const sync = page.locator("#app-list-sync");
	await sync.focus();
	await iconTip(page).waitFor();
	await sync.hover();
	assert.equal(await sync.getAttribute("title"), null);
	await page.mouse.move(5, 600);
	await sync.evaluate((node) => node.blur());
	await iconTip(page).waitFor({ state: "hidden" });
	assert.equal(await sync.getAttribute("title"), "Sync");
	assert.deepEqual(app.errors, []);
});

test("the phone Reader no longer carries the filter pills row", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	assert.equal(await page.locator("#app-list-tags").count(), 0);
	assert.deepEqual(app.errors, []);
});

const interestRows = (page) => page.locator("#app-list-body .app-interest-card");

async function openInterestsPage(page) {
	await page.locator("#app-rail-interests").click();
	await page.locator("#app-list-heading-text").filter({ hasText: "Interests" }).waitFor();
	await interestRows(page).first().waitFor();
}



test("the Interests page title menu offers Sync and when it last synced", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await openInterestsPage(page);
	await page.locator("#app-list-heading-button").click();
	const menu = page.locator("#app-row-menu");
	await menu.locator(".app-menu-label").waitFor();
	const names = await menu.locator(":scope > *").evaluateAll((nodes) => nodes.map((node) => node.textContent));
	assert.match(names[0], syncedLine);
	assert.deepEqual(names.slice(1), ["Sync"]);
	assert.deepEqual(app.errors, []);
});

test("widening past the phone layout on the Interests page goes to Front Pages", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await openInterestsPage(page);
	await page.setViewportSize({ width: 1200, height: 800 });
	await page.locator('#app-rail [data-app-view="all"][aria-pressed="true"]').waitFor();
	assert.equal(await interestRows(page).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("the Sync tooltip shows its last-synced line as a hint below the label", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await page.locator("#app-list-sync").hover();
	const hint = iconTip(page).locator("span");
	await hint.waitFor();
	assert.match(await hint.textContent(), syncedLine);
	const colors = await hint.evaluate((node) => ({ hint: getComputedStyle(node).color, label: getComputedStyle(node.parentElement).color }));
	assert.notEqual(colors.hint, colors.label, JSON.stringify(colors));
	assert.deepEqual(app.errors, []);
});

test("the phone Interests page shows each Front Page as a card led by its top story", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await openInterestsPage(page);
	assert.deepEqual(await interestRows(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label").replace(/\u00a0/g, " "))), ["Technology", "Hacker News"]);
	assert.equal(await page.locator("#app-rail-interests").getAttribute("aria-pressed"), "true");
	assert.equal(await page.locator('#app-rail [data-app-view="all"]').getAttribute("aria-pressed"), "false");
	const technology = interestRows(page).first();
	const headline = await technology.locator(".app-interest-headline").textContent();
	await technology.click();
	await page.locator("#app-list-heading-text").filter({ hasText: "Technology" }).waitFor();
	await page.locator("#app-list-body .app-topic-name").first().waitFor();
	assert.equal(await page.locator("#app-list-body .app-topic-name").first().textContent(), headline);
	assert.equal(await page.locator("#app-rail-interests").getAttribute("aria-pressed"), "true");
	assert.deepEqual(app.errors, []);
});

test("an Interests card lays its eyebrow and headline over the picture at the larger size", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await openInterestsPage(page);
	const box = await interestRows(page).first().evaluate((node) => {
		const rect = (element) => element.getBoundingClientRect();
		const cardBox = rect(node);
		const eyebrow = node.querySelector(".app-interest-eyebrow");
		const icon = eyebrow.querySelector("svg, .rail-hn");
		const label = eyebrow.querySelector("span:last-child");
		const headline = node.querySelector(".app-interest-headline");
		const art = node.querySelector(".app-interest-art");
		const inside = (inner) => inner.top >= cardBox.top && inner.bottom <= cardBox.bottom && inner.left >= cardBox.left && inner.right <= cardBox.right;
		return {
			height: cardBox.height, width: cardBox.width,
			eyebrowInside: inside(rect(eyebrow)), headlineInside: inside(rect(headline)), artFills: rect(art).height >= cardBox.height - 1,
			sameLine: Math.abs((rect(icon).top + rect(icon).bottom) / 2 - (rect(label).top + rect(label).bottom) / 2) < 3,
			headlineSize: parseFloat(getComputedStyle(headline).fontSize), topicSize: parseFloat(getComputedStyle(document.body).fontSize),
		};
	});
	assert(box.height >= 120, JSON.stringify(box));
	assert(box.width >= 340, JSON.stringify(box));
	assert(box.eyebrowInside && box.headlineInside && box.artFills, JSON.stringify(box));
	assert(box.sameLine, JSON.stringify(box));
	assert(box.headlineSize >= 17, JSON.stringify(box));
	assert.deepEqual(app.errors, []);
});

test("an Interests card without a photo shows the Front Page's own icon as its art", async (t) => {
	const app = await openSourcesReader({ phone: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await page.locator("#app-list-body .browse-title-link").first().waitFor();
	await openInterestsPage(page);
	const hn = interestRows(page).filter({ has: page.locator(".rail-hn") }).first();
	await hn.locator(".app-interest-art .rail-hn").waitFor();
	assert.equal(await hn.locator(".app-topic-picture").count(), 0);
	assert.match(await hn.locator(".app-interest-headline").textContent(), /\S/);
	const colors = await hn.locator(".app-interest-eyebrow .rail-hn").evaluate((node) => ({ background: getComputedStyle(node).backgroundColor, text: getComputedStyle(node).color }));
	assert.notEqual(colors.background, colors.text, JSON.stringify(colors));
	const backgrounds = await interestRows(page).evaluateAll((cards) => cards.map((card) => getComputedStyle(card).backgroundColor));
	assert.equal(backgrounds.length, 2);
	assert.notEqual(backgrounds[0], backgrounds[1], JSON.stringify(backgrounds));
	assert.deepEqual(app.errors, []);
});

test("By topic cards and Interests cards show topic titles without a leading #", async (t) => {
	const app = await openReader({ phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	const names = await page.locator("#app-list-body .app-topic-name").allTextContents();
	assert(names.length > 0);
	assert(names.every((name) => !name.startsWith("#")), names.join(" | "));
	await openInterestsPage(page);
	const headlines = await interestRows(page).locator(".app-interest-headline").allTextContents();
	assert(headlines.length > 0);
	assert(headlines.every((headline) => !headline.startsWith("#")), headlines.join(" | "));
	assert.deepEqual(app.errors, []);
});

test("Extended discussion keeps its own small link style inside the header tools", async (t) => {
	const app = await openExtendedPage();
	t.after(() => app.browser.close());
	const link = app.page.locator(".sidebar-extended-link");
	await link.waitFor();
	const style = await link.evaluate((node) => {
		const computed = getComputedStyle(node);
		const box = node.getBoundingClientRect();
		return { size: computed.fontSize, radius: computed.borderTopLeftRadius, height: box.height, scroll: node.scrollWidth, client: node.clientWidth };
	});
	assert.equal(style.size, "12px", JSON.stringify(style));
	assert.equal(style.radius, "0px", JSON.stringify(style));
	assert(style.height < 24, JSON.stringify(style));
	assert(style.scroll <= style.client + 1, JSON.stringify(style));
	assert.deepEqual(app.errors, []);
});

test("the (BC) button on a page with a related event turns green without a ring or badge", async (t) => {
	const app = await openQuietPage();
	t.after(() => app.browser.close());
	const { page } = app;
	const button = page.locator("#hn-submit-button[data-hnewhere-related]");
	await button.waitFor();
	const style = await button.evaluate((node) => ({ opacity: getComputedStyle(node).opacity, outline: getComputedStyle(node).outlineStyle, variant: node.dataset.hnewhereVariant,
		color: getComputedStyle(node).backgroundColor, title: node.title }));
	assert.deepEqual([style.opacity, style.outline, style.variant], ["1", "none", "active"], JSON.stringify(style));
	const green = async () => {
		const [r, g, b] = (await button.evaluate((node) => getComputedStyle(node).backgroundColor)).match(/\d+/g).map(Number);
		return g > r + 30 && g > b + 20;
	};
	assert(await waitFor(green, 2000), "the button takes the green accent");
	assert.match(style.title, /comments on the same event/);
	assert.equal(await page.locator("#hn-related-count").count(), 0);
	assert.deepEqual(app.errors, []);
});

const relatedNotice = "No discussions found for this page. Showing discussions from the Backchannel topic about " + harborWeek.name + ".";

async function openRelatedView(options) {
	const app = await openQuietPage(options);
	await app.page.locator("#hn-submit-button[data-hnewhere-related]").click();
	await app.page.locator("#comments-content .sidebar-topic .settings-notice").waitFor();
	return app;
}

test("the related notice names its Backchannel topic and keeps half its margins", async (t) => {
	const app = await openRelatedView();
	t.after(() => app.browser.close());
	const notice = app.page.locator("#comments-content .sidebar-topic .settings-notice");
	assert.equal(await notice.textContent(), relatedNotice);
	await notice.waitFor({state:"visible"});
	const layout = await notice.evaluate((node) => ({ children: node.parentElement.children.length, above: node.offsetHeight && Math.round((node.getBoundingClientRect().top - node.parentElement.getBoundingClientRect().top) * node.offsetHeight / node.getBoundingClientRect().height) }));
	assert.deepEqual(layout, { children: 1, above: 6 });
	assert.deepEqual(app.errors, []);
});

test("Discussion stays reachable after opening the Backchannel tab from a related view", async (t) => {
	const app = await openRelatedView();
	t.after(() => app.browser.close());
	const { page } = app;
	await openSidebarLibrary(page);
	await page.locator("#panel.browsing").waitFor();
	await page.locator(".header-wordmark .wordmark-where").click({ timeout: 3000 });
	await page.locator("#panel:not(.browsing)").waitFor();
	assert.equal(await page.locator("#comments-content .sidebar-topic .settings-notice").textContent(), relatedNotice);
	assert.deepEqual(app.errors, []);
});

test("the topic named in the related notice opens its Topic Article in Reader", async (t) => {
	const app = await openRelatedView();
	t.after(() => app.browser.close());
	const link = app.page.locator("#comments-content .sidebar-topic-alert a");
	assert.equal(await link.locator("strong").textContent(), harborWeek.name);
	assert.equal(await link.getAttribute("href"), "https://backchnnl.app/?topic=" + encodeURIComponent(harborWeek.id));
	assert.equal(await link.getAttribute("target"), "_blank");
	assert.deepEqual(app.errors, []);
});

test("a Topic Article's trail stays on one line in Reader", async (t) => {
	const theme = { id: "theme:harbor-long", name: "Harbor district infrastructure works, closures, inspections and the long argument over who pays" };
	const longEvent = "Harbor bridge week: every inspection, every lane closure and the full reopening timeline for commuters";
	const app = await openStoryWithTrail({
		nodes: [[theme.id, "theme", theme.name, -1, 3, 1], [harborWeek.id, "storyline", longEvent, 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge reopens overnight inspections"]],
	}, undefined, { phone: true, phoneWidth: 390 });
	t.after(() => app.browser.close());
	const { page } = app;
	await topicTrail(page).waitFor();
	const fit = await topicTrail(page).evaluate((nav) => {
		const crumbs = [...nav.querySelectorAll(":scope > .app-topic-crumb")];
		const clipped = (crumb) => {
			const text = document.createRange();
			text.selectNodeContents(crumb);
			const style = getComputedStyle(crumb);
			return text.getBoundingClientRect().width - (crumb.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
		};
		return { height: nav.getBoundingClientRect().height, line: crumbs[0].getBoundingClientRect().height, overflow: nav.scrollWidth - nav.clientWidth,
			first: clipped(crumbs[0]), last: clipped(crumbs.at(-1)) };
	});
	assert(fit.height <= fit.line + 1, JSON.stringify(fit));
	assert(fit.overflow <= 1, JSON.stringify(fit));
	assert(fit.first < 1 / 64, "the first crumb keeps its whole label: " + JSON.stringify(fit));
	assert(fit.last > 1, JSON.stringify(fit));
	assert.deepEqual(app.errors, []);
});

test("closing and reopening the Sidebar on a related-event page shows the event's comments again", async (t) => {
	const app = await openRelatedView();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	await page.locator("#minimize").click();
	await page.locator("#hn-submit-button[data-hnewhere-related]").click();
	await page.locator("#comments-content .comment").filter({ hasText: topicComments[89101][0] }).waitFor();
	assert.equal(await page.locator("#comments-content .no-discussion").count(), 0);
	assert.deepEqual(app.errors, []);
});

test("the Sidebar's no-discussion message is padded like its other empty states", async (t) => {
	const app = await openQuietPage({ posts: [] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.locator("#hn-submit-button").click();
	const message = page.locator("#comments-content .no-discussion");
	await message.waitFor({ state: "visible" });
	assert.equal(await page.locator("#panel.browsing").count(), 0);
	assert.deepEqual(app.context.pages(), [page]);
	await page.locator("#sidebar-library").click();
	await page.locator("#panel.browsing").waitFor();
	await page.locator("#sidebar-library").click();
	await message.waitFor({ state: "visible" });
	assert.equal(await message.evaluate((node) => getComputedStyle(node).paddingLeft), "12px");
	assert.deepEqual(app.errors, []);
});

test("the Sidebar library fits Queue and Collection on one row without a second timeline", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const { page } = app;
	await openSidebarLibrary(page);
	const tabs = await page.locator("#browse-view .browse-home-nav [data-browse-view]").evaluateAll((nodes) => nodes.filter((node) => !node.hidden).map((node) => node.dataset.browseView));
	const labels = await page.locator("#browse-view .browse-home-nav [data-browse-view]").evaluateAll((nodes) => nodes.filter((node) => !node.hidden).map((node) => node.textContent.replace(/\s+/g, " ").trim()));
	assert.deepEqual(labels, ["Queue", "Collection"]);
	assert.equal(await page.locator("#browse-home-filters").isVisible(), false);
	for (const tab of ["queue", "collection"]) {
		await page.locator("#browse-tab-" + tab).click();
		await page.locator("#browse-tab-" + tab + ".is-current").waitFor();
		const row = await page.locator("#browse-view .browse-home-nav").evaluate((nav) => {
			const box = nav.getBoundingClientRect();
			return { overflow: nav.scrollWidth - nav.clientWidth, right: Math.round(box.right), tabsRight: Math.round(Math.max(...[...nav.querySelectorAll("[data-browse-view]")].filter((each) => !each.hidden).map((each) => each.getBoundingClientRect().right))) };
		});
		assert(row.overflow <= 0 && row.tabsRight <= row.right, `every tab fits on the row with ${tab} selected: ` + JSON.stringify(row));
	}
	assert.deepEqual(tabs, ["queue", "collection"]);
	assert.deepEqual(app.errors, []);
});

test("By topic sits left of By link in Reader launched from the Sidebar", async (t) => {
	const app = await openSidebarHome({ byTopic: true });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	const order = () => page.locator("#app-list-view [role='tab']").evaluateAll((tabs) => tabs.map((tab) => tab.id));
	await card(page, 0).waitFor();
	await page.locator("#app-topics-tab").focus();
	await page.keyboard.press("ArrowRight");
	assert.equal(await page.locator("#app-all-links-tab").getAttribute("aria-selected"), "true");
	await page.keyboard.press("ArrowLeft");
	assert.equal(await page.locator("#app-topics-tab").getAttribute("aria-selected"), "true");
	assert.deepEqual(await order(), ["app-topics-tab", "app-all-links-tab"]);
	assert.deepEqual(app.errors, []);
});

test("the Sidebar Collection uses the same row layout as its Queue", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const { page } = app;
	const measure = async (row) => {
		let found = null;
		await waitFor(async () => {
			found = await row.evaluate((node) => {
				const title = node.querySelector(".browse-title-link");
				const style = getComputedStyle(title);
				return { size: style.fontSize, weight: style.fontWeight, color: style.color, decoration: style.textDecorationLine, padding: getComputedStyle(node).padding,
					state: { connected: node.isConnected, root: node.getRootNode().nodeName, display: getComputedStyle(node).display, rows: node.parentElement?.children.length } };
			}).catch((error) => ({ error: String(error).slice(0, 160) }));
			return Boolean(found?.size);
		}, 5000);
		assert(found?.size, "a drawn row to measure: " + JSON.stringify(found));
		const { state, ...styles } = found;
		return styles;
	};
	await openSidebarLibrary(page);
	assert(await waitFor(() => page.frame("backchannel-saved-list")));
	const queue = await measure(page.frame("backchannel-saved-list").locator(".browse-row").first());
	await page.locator("#browse-tab-collection").click();
	assert(await waitFor(() => page.frames().some((frame) => frame.name() === "backchannel-saved-list"), 5000));
	const frame = page.frames().find((each) => each.name() === "backchannel-saved-list");
	const row = frame.locator(".browse-row").first();
	await row.waitFor();
	const saved = await measure(row);
	assert.deepEqual(saved, queue);
	assert.deepEqual(app.errors, []);
});

for (const phone of [false, true]) test("Timeline filter sorts topics and links independently of unread status on " + (phone ? "phone" : "desktop"), async (t) => {
	const indexRoute = {};
	const app = await openReader({ phone, indexRoute });
	t.after(() => app.browser.close());
	const { page } = app;
	indexRoute.json.pages[0].publishedAt = now - 3 * 86400;
	indexRoute.json.pages[2].publishedAt = now - 86400;
	await page.goto(base);
	await card(page, 1).waitFor();
	const filter = page.getByRole("button", { name: "Filter and sort", exact: true });
	const choose = async (name) => {
		await filter.click();
		await page.getByRole("menuitemradio", { name, exact: true }).click();
		assert.equal(await filter.getAttribute("aria-expanded"), "false");
	};
	const first = page.locator("#app-list-body .app-topic-row").first();
	const check = async (index) => assert(await waitFor(async () => await first.getAttribute("data-shared-topic") === topics[index].id, 4000));
	const original = await first.getAttribute("data-shared-topic");
	await choose("Oldest first");
	await check(0);
	await choose("Newest first");
	await check(1);
	await choose("Title A–Z");
	await check(0);
	await choose("Most comments");
	await check(1);
	assert.equal(await filter.getAttribute("data-unread"), "true");
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	const links = page.locator("#app-list-body .timeline-link .browse-title-link");
	await links.first().waitFor();
	assert.deepEqual(await links.allTextContents(), reports.map((row) => row.title).reverse());
	await choose("All items");
	await choose("Newest first");
	assert(await waitFor(async () => await links.first().textContent() === reports[0].title, 4000));
	assert.equal(await filter.getAttribute("data-unread"), "false");
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	await check(1);
	await choose("Popular");
	assert(await waitFor(async () => await first.getAttribute("data-shared-topic") === original, 4000));
	assert.deepEqual(app.errors, []);
});

for (const phone of [false, true]) test("Timeline columns stay aligned with unavailable artwork and dated sources on " + (phone ? "phone" : "desktop"), async (t) => {
	const indexRoute = {};
	const local = reports.map((row, i) => i === 2 ? { ...row, descendants: 1711 } : row);
	const app = await openReader({ phone, indexRoute, local });
	t.after(() => app.browser.close());
	const { page } = app;
	indexRoute.json.pages[2].publishedAt = now - 2 * 86400;
	indexRoute.json.pages[2].publisher = "Observatory Gazette";
	indexRoute.json.pages[3].publishedAt = now - 4 * 86400;
	await app.context.route("**/favicon.ico", (route) => route.abort());
	await page.goto(base);
	const topic = card(page, 1);
	await topic.waitFor();
	assert.equal(await topic.locator("time").textContent(), "2 days ago");
	assert.equal(await topic.locator(".timeline-publisher").textContent(), "Science");
	const measure = async (row) => row.evaluate((node) => {
		const rect = (selector) => node.querySelector(selector).getBoundingClientRect();
		const art = rect(".browse-thumb-wrap, .app-topic-media");
		const stats = rect(".app-topic-stat");
		const heading = rect(".timeline-heading");
		return [art.width, art.height, Math.abs(art.top - heading.top) < 2, stats.top >= art.bottom,
			stats.left >= art.left && stats.right <= art.right, node.scrollWidth <= node.clientWidth + 1];
	});
	assert.deepEqual(await measure(topic), [60, 60, true, true, true, true]);
	assert(await topic.locator(".app-topic-stat").evaluate((comments) => {
		const stat = comments.getBoundingClientRect();
		const art = comments.closest(".timeline-art").querySelector(".app-topic-media").getBoundingClientRect();
		const count = comments.querySelector("span");
		return count.textContent === "1.7K" && Math.abs(stat.left + stat.width / 2 - art.left - art.width / 2) < 1 &&
			count.getBoundingClientRect().left - comments.querySelector("svg").getBoundingClientRect().right <= 3;
	}));
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	const row = page.locator("#app-list-body .timeline-link").filter({ hasText: reports[2].title });
	const fallback = row.locator(".browse-thumb-wrap");
	await fallback.waitFor();
	assert(await fallback.evaluate((node) => {
		const style = getComputedStyle(node, "::before");
		return style.display === "grid" && style.content !== "none" && style.opacity !== "0";
	}));
	assert.deepEqual(await measure(row), [60, 60, true, true, true, true]);
	assert.equal(await row.locator(".timeline-publisher").textContent(), "Observatory Gazette");
	assert.equal(await fallback.getAttribute("data-initials"), "OG");
	assert.deepEqual(app.errors, []);
});

test("By topic cards show only the comment count under the preview", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	const meta = card(page, 0).locator(".timeline-art .app-topic-meta");
	assert.equal(await meta.textContent(), "7 comments");
	assert.equal(await meta.locator(".app-topic-stat").count(), 1);
	assert(await meta.locator("svg").isVisible());
	assert.equal(await meta.locator(".app-topic-stat-unit").evaluate((node) => node.getBoundingClientRect().width <= 1), true);
	assert.deepEqual(app.errors, []);
});

test("the Sidebar's Collection groups new discussion activity above saved pages", async (t) => {
	const app = await openSidebarHome({ collected: [
		{ ...reports[2], key: reports[2].url.slice(8), addedAt: now * 1000, foundAt: now * 1000, count: 4 },
		{ ...reports[3], key: reports[3].url.slice(8), addedAt: now * 1000 - 60000 },
	] });
	t.after(() => app.browser.close());
	const { page } = app;
	await openSidebarLibrary(page);
	await page.locator("#browse-tab-collection").click();
	assert(await waitFor(() => page.frames().some((frame) => frame.name() === "backchannel-saved-list"), 5000));
	const frame = page.frames().find((each) => each.name() === "backchannel-saved-list");
	await frame.locator(".browse-row").first().waitFor();
	const order = await frame.locator("#browse-list > *").evaluateAll((nodes) => nodes.map((node) => node.matches("h2") ? "# " + node.textContent : node.querySelector(".browse-title-link")?.textContent));
	assert.deepEqual(order, ["# New discussion activity", reports[2].title, "# Saved pages", reports[3].title]);
	assert.deepEqual(app.errors, []);
});

test("the Sidebar's Collection frame lays out at its final size while it loads", async (t) => {
	const app = await openSidebarHome();
	t.after(() => app.browser.close());
	const { page } = app;
	await openSidebarLibrary(page);
	await page.evaluate(() => {
		window.savedListSizes = [];
		const root = document.querySelector("[data-hnewhere-sidebar]").shadowRoot;
		const size = (host) => {
			const display = getComputedStyle(host).display;
			const box = host.getBoundingClientRect();
			return { display, width: Math.round(box.width), height: Math.round(box.height) };
		};
		new MutationObserver((records) => {
			for (const record of records) for (const node of record.addedNodes) {
				if (node.nodeType === 1 && node.matches(".sidebar-saved-list")) {
					window.savedListSizes.push(size(node));
					new MutationObserver(() => window.savedListSizes.push(size(node))).observe(node, { attributes: true });
				}
			}
		}).observe(root, { childList: true, subtree: true });
	});
	await page.locator("#browse-tab-collection").click();
	assert(await waitFor(() => page.frames().some((frame) => frame.name() === "backchannel-saved-list"), 5000));
	const frame = page.frames().find((each) => each.name() === "backchannel-saved-list");
	await frame.locator(".browse-row").first().waitFor();
	await page.waitForTimeout(100);
	const sizes = await page.evaluate(() => window.savedListSizes);
	assert(sizes.length >= 2, JSON.stringify(sizes));
	assert(sizes.every(({ display }) => display !== "none"), JSON.stringify(sizes));
	assert.deepEqual(sizes[0], sizes.at(-1), "the frame never changes size when it is revealed");
	assert(await page.locator(".sidebar-saved-list").evaluate((host) => getComputedStyle(host).visibility === "visible"));
	assert.equal(await page.locator("#browse-list > .browse-empty").count(), 0, "the loading line is gone once the rows show");
	assert.deepEqual(app.errors, []);
});

for (const engine of ["webkit", "chromium"]) {
	test(`the Sidebar's Collection frame follows the Sidebar's zoom without overflowing in ${engine}`, { skip: (process.env.ENGINE || engine) !== engine }, async (t) => {
		const app = await openSidebarHome({ engine });
		t.after(() => app.browser.close());
		const { page } = app;
		await openSidebarLibrary(page);
		const collectionFrame = async () => {
			let found = null;
			await waitFor(async () => {
				for (const each of page.frames()) {
					if (each.name() !== "backchannel-saved-list" || each.isDetached()) continue;
					if (await each.evaluate(() => document.title === "Collection" && Boolean(document.querySelector(".browse-row"))).catch(() => false)) found = each;
				}
				return Boolean(found);
			}, 5000);
			assert(found, "the Collection frame shows its rows");
			return found;
		};
		const measure = async () => {
			const frame = await collectionFrame();
			await page.waitForTimeout(150);
			const inside = await frame.evaluate(() => {
				const root = document.documentElement;
				const menus = [...document.querySelectorAll(".browse-row [aria-haspopup]")];
				return {
					innerWidth, clientWidth: root.clientWidth,
					menuRight: Math.round(Math.max(...menus.map((menu) => menu.getBoundingClientRect().right))),
					scale: Math.round(devicePixelRatio * (Number(getComputedStyle(root).zoom) || 1) * 100) / 100,
				};
			});
			return inside;
		};
		await page.locator("#browse-tab-collection").click();
		const plain = await measure();
		await page.locator("#browse-tab-queue").click();
		await page.locator("#panel").evaluate((panel) => panel.style.setProperty("zoom", "1.25"));
		await page.locator("#browse-tab-collection").click();
		await page.waitForTimeout(100);
		const zoomed = await measure();
		assert.equal(plain.clientWidth, plain.innerWidth, JSON.stringify(plain));
		assert.equal(plain.scale, 1, JSON.stringify(plain));
		assert.equal(zoomed.clientWidth, zoomed.innerWidth, "the frame lays out at the width it shows: " + JSON.stringify(zoomed));
		assert(zoomed.menuRight <= zoomed.innerWidth, JSON.stringify(zoomed));
		assert.equal(zoomed.scale, 1.25, "the rows scale with the rest of the Sidebar: " + JSON.stringify(zoomed));
		assert.deepEqual(app.errors, []);
	});
}

test("By topic shows one card for a topic that spans two events", async (t) => {
	const saga = { id: "theme:harbor-and-dome", name: "Harbor bridge and observatory openings" };
	const open = topics.map((topic) => ({ ...topic, curated: false }));
	const sagaArticle = { ...responseFor(0), topic: { id: saga.id, kind: "topic", label: saga.name } };
	const app = await openReader({ catalogTopics: open, responses: [
		{ match: (url) => url === api + "/article?id=" + encodeURIComponent(saga.id), json: sagaArticle },
		placementRoute({
		nodes: [[saga.id, "theme", saga.name, -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1],
			["storyline:dome-week", "storyline", "Observatory dome week", 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 2, 3, 1, "telescope dome"]],
		pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
	})] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	const sagaCard = page.locator('#app-list-body [data-shared-topic="' + saga.id + '"]');
	await sagaCard.waitFor();
	assert.equal(await page.locator("#app-list-body [data-shared-topic]").count(), 1, "the topic's two stories make one card");
	assert.equal(await card(page, 0).count(), 0);
	assert.equal(await card(page, 1).count(), 0);
	assert.match(await sagaCard.textContent(), new RegExp(saga.name));
	assert.equal(await sagaCard.locator(".app-topic-meta").textContent(), "18 comments");
	await sagaCard.click();
	await articlePane(page).getByRole("heading", { name: saga.name, exact: true }).waitFor();
	assert.equal(new URL(page.url()).searchParams.get("topic"), saga.id, "the card opens the topic's own article");
	assert.deepEqual(app.errors, []);
});

test("By topic regroups the whole front page when the placement file arrives after later feeds", async (t) => {
	const saga = { id: "theme:harbor-and-dome", name: "Harbor bridge and observatory openings" };
	const posts = reports.filter(({ topic }) => topic === 1).map((story, i) => ({
		post: { id: 9400 + i, url: story.url, name: story.title, published: new Date(story.time * 1000).toISOString() },
		community: { name: "technology" }, counts: { score: 20, comments: story.descendants },
	}));
	const placement = placementFixture({
		nodes: [[saga.id, "theme", saga.name, -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1],
			["storyline:dome-week", "storyline", "Observatory dome week", 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 2, 3, 1, "telescope dome"]],
		pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
	});
	let release;
	const gate = new Promise((resolve) => { release = resolve; });
	const app = await openReader({ catalogTopics: topics.map((topic) => ({ ...topic, curated: false })), sources: { hn: true, lemmy: true }, refreshMinutes: 5,
		local: reports.filter(({ topic }) => topic === 0), responses: [
			{ match: (url) => url.startsWith("https://lemmy.world/api/v3/post/list"), delay: 300, json: { posts } },
			{ match: (url) => url === placementURL, gate, json: placement },
		] });
	t.after(() => { release(); return app.browser.close(); });
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await card(page, 1).waitFor();
	assert.equal(placementTraffic(app).length, 1, "the placement file is asked for and held back while both events show");
	release();
	await page.locator('#app-list-body [data-shared-topic="' + saga.id + '"]').waitFor({ timeout: 5000 });
	assert.equal(await page.locator("#app-list-body [data-shared-topic]").count(), 1, "the later feed's event joins the topic card");
	assert.deepEqual(app.errors, []);
});

test("By topic folds a story into its topic's card when one copy of its links is missing from the placement file", async (t) => {
	const saga = { id: "theme:harbor-and-dome", name: "Harbor bridge and observatory openings" };
	const copy = { ...reports[0], id: 89201, title: "Harbor bridge reopens to traffic, city says", url: "https://short.example/bridge", time: now - 9 };
	const app = await openReader({ catalogTopics: topics.map((topic) => ({ ...topic, curated: false })), local: [...reports, copy], more: [copy], responses: [placementRoute({
		nodes: [[saga.id, "theme", saga.name, -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1],
			["storyline:dome-week", "storyline", "Observatory dome week", 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 2, 3, 1, "telescope dome"]],
		pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
	})] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	const sagaCard = page.locator('#app-list-body [data-shared-topic="' + saga.id + '"]');
	await sagaCard.waitFor();
	assert.equal(await page.locator("#app-list-body [data-shared-topic]").count(), 1, "the story with an unplaced copy joins the topic card");
	await sagaCard.click({ button: "right" });
	await page.getByRole("menuitem", { name: "View links", exact: true }).click();
	const links = page.locator("#app-list-body .browse-title-link");
	await links.nth(4).waitFor();
	assert.deepEqual(new Set(await links.allTextContents()), new Set([...reports, copy].map((row) => row.title)));
	assert.deepEqual(app.errors, []);
});

test("Front Pages prioritizes topics with a report from the Sidebar publisher", async t => {
	const local = reports.map(story => ({ ...story, url: story.url.replace(".example/", ".example.org/") }));
	const app = await openReader({ local });
	t.after(() => app.browser.close());
	for (const index of [1, 0]) {
		const site = new URL(local[index * 2].url).hostname;
		await app.page.goto(base + "?view=front-pages#site=" + site);
		await card(app.page, 0).waitFor();
		await card(app.page, 1).waitFor();
		assert.equal(await app.page.locator("#app-list-body [data-shared-topic]").first().getAttribute("data-shared-topic"), topics[index].id);
		await app.page.goto("about:blank");
	}
	assert.deepEqual(app.errors, []);
});

test("By topic keeps separate cards for stories whose events have no shared topic", async (t) => {
	const open = topics.map((topic) => ({ ...topic, curated: false }));
	const app = await openReader({ catalogTopics: open, responses: [placementRoute({
		nodes: [[harborWeek.id, "storyline", harborWeek.name, -1, 3, 1], ["storyline:dome-week", "storyline", "Observatory dome week", -1, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 0, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 1, 3, 1, "telescope dome"]],
		pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
	})] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 0).waitFor();
	await card(page, 1).waitFor();
	assert.equal(await page.locator("#app-list-body [data-shared-topic]").count(), 2);
	assert.deepEqual(app.errors, []);
});

test("Front Pages launched from the Sidebar opens the parent topic of two events in Reader", async (t) => {
	const saga = { id: "theme:harbor-and-dome", name: "Harbor bridge and observatory openings" };
	const app = await openSidebarHome({ byTopic: true, responses: [
		{ match: (url) => url === articleURL(saga), json: eventArticle(saga) },
	], catalogTopics: topics.map((topic) => ({ ...topic, curated: false })), placement: placementRoute({
		nodes: [[saga.id, "theme", saga.name, -1, 3, 1], [harborWeek.id, "storyline", harborWeek.name, 0, 3, 1],
			["storyline:dome-week", "storyline", "Observatory dome week", 0, 3, 1]],
		stories: [[topics[0].id, topics[0].label, 1, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 2, 3, 1, "telescope dome"]],
		pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
	}) });
	t.after(() => app.browser.close());
	const page = await openFrontPages(app.page);
	const row = launchedList(page).locator('.app-topic-row[data-shared-topic="' + saga.id + '"]');
	await row.waitFor();
	assert.equal(await launchedList(page).locator(".app-topic-row").count(), 1);
	await row.click();
	const brief = articlePane(page);
	await brief.getByRole("heading", { name: saga.name, exact: true }).waitFor();
	await brief.getByText(summaries[0]).first().waitFor();
	assert(traffic(app).some(({ url }) => url === articleURL(saga)));
	await page.close();
	assert.equal(app.page.url(), sidebarArticle);
	assert.equal(await app.page.locator("#panel.browsing").count(), 0);
	assert.deepEqual(app.errors, []);
});

test("a story inside a multi-story event opens the event's Topic Article instead of its own", async (t) => {
	const app = await openReader({ responses: [
		{ match: (url) => url === api + "/article?id=" + encodeURIComponent(harborWeek.id), json: eventArticle() },
		placementRoute({
			nodes: [[harborWeek.id, "storyline", harborWeek.name, -1, 3, 1]],
			stories: [[topics[0].id, topics[0].label, 0, 3, 1, "harbor bridge"], [topics[1].id, topics[1].label, 0, 3, 1, "telescope dome"]],
			pages: reports.filter(({ topic }) => topic === 1).map(({ url }) => [url.slice(8), 1]),
		}),
	] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	assert(await waitFor(() => placementTraffic(app).length > 0, 5000));
	await page.waitForTimeout(300);
	await page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	await articlePane(page).getByRole("heading", { name: harborWeek.name, exact: true }).waitFor();
	assert.equal(new URL(page.url()).searchParams.get("topic"), harborWeek.id);
	assert.deepEqual(traffic(app).map(({ url }) => new URL(url).searchParams.get("id")), [harborWeek.id], "the story's own article is never requested");
	assert.deepEqual(app.errors, []);
});

test("a story alone in its event keeps its own Topic Article", async (t) => {
	const app = await openReader({ responses: [placementRoute()] });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	assert(await waitFor(() => placementTraffic(app).length > 0, 5000));
	await page.waitForTimeout(300);
	await page.goto(base + "?topic=" + encodeURIComponent(topics[0].id));
	await articlePane(page).getByRole("heading", { name: topics[0].label, exact: true }).waitFor();
	assert.equal(new URL(page.url()).searchParams.get("topic"), topics[0].id);
	assert.deepEqual(app.errors, []);
});

test("Unread only defaults on and remembers a Front Pages override across reloads", async (t) => {
	const app = await openReader({ sharedStore: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 1).waitFor();
	const filter = page.getByRole("button", { name: "Filter and sort", exact: true });
	const choice = name => page.getByRole("menuitemradio", { name, exact: true });
	await filter.click();
	assert.equal(await choice("Unread only").getAttribute("aria-checked"), "true");
	await choice("All items").click();
	assert(await waitFor(() => app.store.get("HNewhere:app_unread_filters")?.all === false));
	await page.reload();
	await card(page, 1).waitFor();
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await member(page, 0).waitFor();
	await filter.click();
	assert.equal(await choice("All items").getAttribute("aria-checked"), "true");
	await choice("Unread only").click();
	assert(await waitFor(() => app.store.get("HNewhere:app_unread_filters")?.all === true));
	assert.deepEqual(app.errors, []);
});

test("Front Pages counts unread articles across Timeline modes and filters", async (t) => {
	const app = await openReader();
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 1).waitFor();
	const badge = page.locator('[data-app-badge="all"]').first();
	const list = page.locator("#app-list-body");
	const check = async (selector, unreadRows, unreadArticles = unreadRows) => {
		assert(await waitFor(async () => await list.locator(selector + ".is-unread").count() === unreadRows &&
			await badge.textContent() === String(unreadArticles)));
	};
	await check(".app-topic-row", 2, 4);
	await card(page, 1).click();
	await check(".app-topic-row", 1, 4);
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await check(".timeline-link", 4);
	await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
	await page.getByRole("menuitemradio", { name: "All items", exact: true }).click();
	await member(page, 0).click();
	await check(".timeline-link", 3);
	assert.equal(await list.locator(".timeline-link").count(), 4);
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	await check(".app-topic-row", 1, 3);
	assert.equal(await list.locator(".app-topic-row").count(), 2);
	assert.deepEqual(app.errors, []);
});

test("Popular ranks public feeds by fresh discussion and distinct topic coverage", async (t) => {
	const local = reports.map((row, i) => ({ ...row, time: now - 60, descendants: [4, 5, 6, 2][i] }));
	local.push({ ...local[2], title: "A third report on the observatory", id: 89105, url: "https://new.example/third", descendants: 0 });
	local.push({ ...local[0], title: "A very old busy link", id: 89106, url: "https://old.example/past", topic: -1, time: now - 864000, descendants: 5000 });
	const app = await openReader({ local });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 1).waitFor();
	const list = page.locator("#app-list-body");
	assert.equal(await list.locator(".app-topic-row").first().getAttribute("data-shared-topic"), topics[1].id);
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await member(page, 0).waitFor();
	const titles = list.locator(".timeline-link .browse-title-link");
	assert.equal(await titles.first().textContent(), local[2].title);
	assert.equal(await titles.last().textContent(), local[5].title);
	await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
	assert.equal(await page.getByRole("menuitemradio", { name: "Popular", exact: true }).getAttribute("aria-checked"), "true");
	await page.getByRole("menuitemradio", { name: "Most comments", exact: true }).click();
	assert(await waitFor(async () => await titles.first().textContent() === local[5].title));
	assert.deepEqual(app.errors, []);
});

test("Mark all as read in By topic clears topic badges without reading the links", async (t) => {
	const app = await openReader({ sharedStore: true });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.goto(base);
	await card(page, 1).waitFor();
	const badges = async (expected) => {
		assert.equal(await page.locator('[data-app-badge="all"]').first().textContent(), "4");
		for (const view of ["source:hn", "topic:technology"]) {
			const badge = page.locator(`[data-app-badge="${view}"]`).first();
			await badge.waitFor({ state: "attached" });
			assert(await waitFor(async () => await badge.textContent() === expected), view);
		}
	};
	await badges("2");
	await page.locator("#app-mark-read").click();
	await page.getByText("All caught up.", { exact: true }).waitFor();
	await badges("");
	await page.reload();
	await page.getByText("All caught up.", { exact: true }).waitFor();
	await badges("");
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await member(page, 1).waitFor();
	await badges("4");
	assert.deepEqual(app.errors, []);
});

for (const mode of ["dark", "light"]) test("Selected Timeline placeholders keep contrasting artwork in " + mode, async t => {
	const app = await openReader({ accentColor: mode === "dark" ? "#ffd245" : "#703ad4" });
	t.after(() => app.browser.close());
	const { page } = app;
	await page.emulateMedia({ colorScheme: mode, reducedMotion: "reduce" });
	await app.context.route("**/favicon.ico", route => route.abort());
	await page.goto(base);
	const contrast = (icon, pseudo = null) => icon.evaluate((element, pseudo) => {
		const style = getComputedStyle(element, pseudo);
		const luminance = color => {
			const channels = color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255)
				.map(n => n <= .04045 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4);
			return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
		};
		const a = luminance(style.backgroundColor), b = luminance(style.color);
		return !style.backgroundColor.startsWith("rgba") && style.opacity === "1" &&
			(Math.max(a, b) + .05) / (Math.min(a, b) + .05) >= 4.5;
	}, pseudo);
	await card(page, 0).click();
	const topicIcon = page.locator("#app-list-body .app-topic-row[aria-current] .app-topic-icon").first();
	await topicIcon.waitFor({ state: "attached" });
	assert(await contrast(topicIcon));
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await member(page, 0).click();
	const initials = page.locator("#app-list-body .app-row.is-open .browse-thumb-wrap[data-initials]").first();
	await initials.waitFor({ state: "attached" });
	assert(await contrast(initials, "::before"));
	assert.deepEqual(app.errors, []);
});
