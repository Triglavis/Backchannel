import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { frontPageHTML, launchApp, openFrontPages, openSettings, showAllFrontPages, waitFor } from "./harness.mjs";
import { reinstatement, otherDevelopments } from "./leadership-fixture.mjs";

const catalogURL = "https://topics.backchnnl.app/api/topics";
const fallbackCatalogURL = "https://backchannel-topics.triglavis-llc.workers.dev/api/topics";
const topicHosts = new Set([new URL(catalogURL).hostname, new URL(fallbackCatalogURL).hostname]);
const topicReportURL = "https://topics.backchnnl.app/api/topic-reports";
const catalogKey = "HNewhere:shared_topic_index";
const catalogRevision = Number(/const SHARED_TOPIC_CACHE_REVISION = (\d+);/.exec(readFileSync(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8"))[1]);
const catalogTag = 'W/"topics-v1-test"';
const catalogHeaders = "content-type: application/json\netag: " + catalogTag;
const readerIndexStore = ["backchannel-topic-index", "index", "current"];
const now = Math.floor(Date.now() / 1000);

function catalogRequests(requests) {
	return requests.filter((each) => topicHosts.has(new URL(each.url).hostname) && new URL(each.url).pathname === "/api/topics");
}

function readerIndex(page, change = null) {
	return page.evaluate(([[name, store, key], change]) => new Promise((resolve) => {
		const open = indexedDB.open(name);
		open.onupgradeneeded = () => open.result.createObjectStore(store);
		open.onerror = () => resolve(null);
		open.onsuccess = () => {
			const db = open.result;
			if (!db.objectStoreNames.contains(store)) {
				db.close();
				resolve(null);
				return;
			}
			const tx = db.transaction(store, "readwrite");
			const objects = tx.objectStore(store);
			const read = objects.get(key);
			read.onsuccess = () => {
				const record = read.result ?? null;
				if (change === "forget") objects.delete(key);
				else if (typeof change === "number" && record) objects.put({ ...record, fetchedAt: record.fetchedAt - change }, key);
				tx.oncomplete = () => {
					db.close();
					resolve(record && { ...record, data: JSON.parse(record.text) });
				};
			};
		};
	}), [readerIndexStore, change]);
}
const guide = {
	source: "hn", id: 9360, time: now - 60, descendants: 3,
	url: "https://framed.example.com/post/260?v=1",
	title: "A guide to fine-grained extension permissions",
};
const report = {
	source: "lemmy", id: 9361, time: now - 120, descendants: 2,
	url: "https://plain.example.org/post/261",
	title: "Extension access disappears after switching profiles",
};
const unrelated = {
	...guide, id: 9362, url: "https://plain.example.org/post/262",
	title: "The hillside observatory repairs its telescope",
};
const frontPageWithUnrelated = {
	"HNewhere:frontpage_feed:technology/hn/front/": {
		timestamp: now * 1000, stories: [guide, unrelated].map((story) => ({ ...story, topic: "technology" })),
	},
};
const imported = {
	...guide, url: guide.url + "&utm_source=bookmark-export#example",
};
const unknown = {
	url: "https://framed.example.com/post/260?v=2",
	title: "Imported link outside the public index",
};
const catalog = {
	version: 1, generatedAt: new Date().toISOString(),
	topics: [
		{ id: "topic:permissions", label: "Extension permissions", kind: "topic" },
		{ id: "topic:privacy", label: "Browser privacy", kind: "topic" },
	],
	pages: [
		{ key: "framed.example.com/post/260?v=1", topicIds: ["topic:permissions", "topic:privacy"] },
		{ key: "plain.example.org/post/261", topicIds: ["topic:permissions"] },
	],
};

function launchTopics({ status = 200, stored = {}, ...options } = {}) {
	const feed = (stories) => ({ timestamp: now * 1000, stories: stories.map((story) => ({ ...story, topic: "technology" })) });
	const pageKey = (each) => new URL(each.url).hostname + new URL(each.url).pathname + new URL(each.url).search;
	return launchApp({
		sharedStore: true,
		settings: {
			updateCheck: false, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
			frontPageMode: "topics", frontPageTopics: ["technology"],
		},
		values: {
			"HNewhere:app_panes": { list: true, discussion: true },
			"HNewhere:collection_filed": true,
			"HNewhere:collected_migrated": true,
			"HNewhere:collected": [imported, unknown].map((entry) => ({
				...entry, key: pageKey(entry), addedAt: now * 1000,
			})),
			"HNewhere:queue": [{ ...guide, key: pageKey(guide), addedAt: now * 1000 }],
			"HNewhere:frontpage_feed:technology/hn/front/": feed([guide]),
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": feed([report]),
			...stored,
		},
		extraStories: [{ ...guide, comments: 3 }],
		responses: [{ match: (url) => url === catalogURL, status, json: catalog }],
		...options,
	});
}

function rail(page, view) {
	return page.locator('#app-rail [data-app-view="' + view + '"]');
}

function topic(list, label) {
	return list.locator(".app-topic-row").filter({ hasText: label });
}

function topicArticleURL(id) {
	return catalogURL + "/article?id=" + encodeURIComponent(id);
}

function expectTopicRequests(app, urls) {
	const requests = app.requests.filter(({ url }) => topicHosts.has(new URL(url).hostname));
	const fixed = new Set([catalogURL, fallbackCatalogURL].flatMap((url) => [url + "/placement", url + "/comment-grades"]));
	for (const { url, method, anonymous, hasBody } of requests.filter(({ url }) => fixed.has(url))) {
		assert.deepEqual([method, anonymous, hasBody], ["GET", true, undefined], "a file everyone downloads is a fixed anonymous GET of " + url);
	}
	assert.deepEqual(requests.filter(({ url }) => !fixed.has(url)).map(({ url, method, anonymous, hasBody }) => [url, method, anonymous, hasBody]),
		urls.map((url) => [url, "GET", true, undefined]));
}

function requestsContaining(app, values) {
	return app.requests.filter(({ url }) => values.some((value) => decodeURIComponent(url).includes(value)));
}

async function returnToTopicCardsOnPhone(page) {
	await page.locator('#app[data-stage="article"]:not([data-moving]) .app-topic-article').waitFor();
	await page.locator("#app-bar-back").click();
	await page.locator('#app[data-stage="list"]:not([data-moving])').waitFor();
}

async function expectLinkTitles(list, titles) {
	await list.getByRole("link", { name: titles[0], exact: true }).first().waitFor();
	const rows = list.locator(".browse-title-link");
	await rows.nth(titles.length - 1).waitFor();
	assert.deepEqual((await rows.allTextContents()).sort(), [...titles].sort());
}

const topicSources = (page) => page.locator(".app-topic-sources");
const topicHeading = (page) => page.locator(".app-topic-article h1");

async function expectSourceTitles(page, titles) {
	const sources = topicSources(page);
	await sources.getByRole("link", { name: titles[0], exact: true }).first().waitFor();
	assert.deepEqual((await sources.locator(".app-topic-source-title").allTextContents()).sort(), [...titles].sort());
}

async function expectTopicMembers(list, card, titles) {
	await card.click();
	await expectSourceTitles(list.page(), titles);
	assert.equal(await card.getAttribute("aria-current"), "true");
}

async function openTopicLinkManagement(card) {
	const page = card.page();
	await card.click({ button: "right" });
	await page.getByRole("menuitem", { name: "Select links", exact: true }).click();
	await page.getByRole("button", { name: "Close selection", exact: true }).click();
}

const topicPhoto = "https://upload.wikimedia.org/wikipedia/commons/thumb/0/00/Subject.jpg/250px-Subject.jpg";
const imageCredit = "https://commons.wikimedia.org/wiki/File:Subject.jpg";
const previewPNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=", "base64");

async function expectTopicPhoto(group, subject) {
	const picture = group.locator("img.app-topic-picture");
	await picture.waitFor();
	assert(await waitFor(() => picture.evaluate((node) => node.naturalWidth > 0)));
	assert.match(await picture.getAttribute("src"), /^data:image\/webp;base64,/);
	assert.match(await picture.getAttribute("title"), subject);
}

test("equivalent topics share a cached source image and count each discussion once", async () => {
	const articlePreview = "https://framed.example.com/article-preview.png";
	const artwork = { url: topicPhoto, source: imageCredit, credit: "Example author · CC BY 4.0", subject: "Browser extension" };
	const first = "topic:permissions";
	const second = "topic:browser-extension-permissions";
	const fixture = {
		...catalog,
		topics: [
			{ ...catalog.topics[0], image: artwork },
			{ id: second, label: "Browser extension permissions", kind: "topic", image: { ...artwork, url: articlePreview } },
			{ ...catalog.topics[1], image: { ...artwork, url: articlePreview } },
		],
		pages: [
			{ ...catalog.pages[0], topicIds: [first, second, "topic:privacy"], posts: [["hn:9360", 100], ["lemmy:9999", 4]] },
			{ ...catalog.pages[1], topicIds: [first, second], posts: [["lemmy:9361", 100], ["lemmy:9999", 4], ["lobsters:abc", 40]] },
		],
	};
	const app = await launchTopics({
		stored: { "HNewhere:app_browse_topics": true, "HNewhere:looks": {
			[catalog.pages[0].key]: { image: articlePreview, at: now * 1000 },
		} },
		responses: [
			{ match: (url) => url === catalogURL, json: fixture },
			{ match: (url) => url === report.url, headers: "content-type: text/html",
				text: '<html><head><meta property="og:image" content="' + articlePreview + '"></head></html>' },
		],
	});
	try {
		const { page, context } = app;
		await context.route(topicPhoto, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		await context.route(articlePreview, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		page.setDefaultTimeout(7000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const merged = topic(list, /extension permissions/i);
		await merged.first().waitFor();
		assert.equal(await merged.count(), 1);
		assert.match(await merged.locator(".app-topic-name").textContent(), /^[^#]/);
		await merged.getByText("9 comments", { exact: true }).waitFor();
		assert.equal(await topic(list, "Browser privacy").count(), 0);
		assert.equal(await list.getByRole("link", { name: guide.title, exact: true }).count(), 0);
		const image = merged.locator('img[src="' + articlePreview + '"]');
		await image.waitFor();
		assert.equal(await image.getAttribute("referrerpolicy"), "no-referrer");
		assert(await waitFor(() => image.evaluate((node) => node.naturalWidth > 0)));
		assert.deepEqual(await image.evaluate((node) => [node.naturalWidth, node.getBoundingClientRect().width,
			node.getBoundingClientRect().height, getComputedStyle(node).objectFit]), [1, 60, 60, "cover"]);
		assert.equal(app.requests.filter(({ url }) => url === report.url).length, 0);
		await openTopicLinkManagement(merged);
		await list.getByRole("link", { name: guide.title }).waitFor();
		await list.getByRole("link", { name: report.title }).waitFor();
		const heading = page.locator("#app-list-topic");
		assert.equal(await heading.getByRole("link", { name: /image credit/i }).count(), 0);
		assert.match(await heading.locator(".app-topic-picture").getAttribute("title"), /framed\.example\.com/);
		await heading.getByText("9 comments", { exact: true }).waitFor();
		const firstLink = list.getByRole("link", { name: guide.title });
		await firstLink.click({ modifiers: ["Shift"] });
		await page.locator("#app-selection-actions").click();
		await page.getByRole("menuitem", { name: "Mark selected as read" }).click();
		await firstLink.waitFor({ state: "hidden" });
		await loadHiddenLinks(page).waitFor();
		await page.getByRole("button", { name: "Back to topics" }).click();
		await heading.waitFor({ state: "hidden" });
		await list.getByRole("link", { name: report.title, exact: true }).waitFor();
		assert.equal(await merged.count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("saved topic counts use current public threads and update as the Queue refreshes", async () => {
	const fixture = {
		...catalog,
		pages: [
			{ ...catalog.pages[0], posts: [["hn:9360", 9]] },
			{ ...catalog.pages[1], posts: [["lemmy:9361", 21]] },
		],
	};
	const queue = [guide, report].map((entry, index) => ({
		...entry, descendants: 2, addedAt: now * 1000, key: catalog.pages[index].key,
	}));
	const app = await launchTopics({
		stored: {
			"HNewhere:queue": queue,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [] },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		},
		extraStories: [{ ...guide, comments: 18 }],
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(7000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "queue").click();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const group = topic(page.locator("#app-list-body"), "Extension permissions");
		await group.getByText("39 comments", { exact: true }).waitFor();
		await expectTopicPhoto(group, /source code/i);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a broken exact topic image gives way to a subject photo and its credit", async () => {
	const fixture = { ...catalog, topics: [
		{ ...catalog.topics[0], image: {
			url: topicPhoto, source: imageCredit, credit: "Example author · CC BY 4.0", subject: "Browser extension",
		} },
		catalog.topics[1],
	] };
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, json: fixture }] });
	try {
		const { page, context } = app;
		page.setDefaultTimeout(5000);
		await context.route(topicPhoto, (route) => route.fulfill({ status: 404, body: "" }));
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const group = topic(page.locator("#app-list-body"), "Extension permissions");
		await expectTopicPhoto(group, /source code/i);
		await group.click();
		await expectTopicPhoto(group, /source code/i);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("specific story cards show an icon when the only artwork is generic or broken", async () => {
	const topics = [
		{ id: "story:trade", label: "First-day IPO trading for Oak Systems", kind: "story" },
		{ id: "story:reporting", label: "Market operators adopt new accounting rules", kind: "story" },
		{ id: "story:morning", label: "An unusual morning in Vardum", kind: "story", illustration: "4d".repeat(32) },
		{ id: "story:change", label: "What happened to Lintrest", kind: "story", imageCurated: true,
			image: { url: topicPhoto, source: imageCredit, credit: "Example author · CC BY 4.0", subject: "Lintrest" } },
	];
	const pages = [];
	const stories = [];
	for (const group of topics) {
		for (const suffix of ["first", "second"]) {
			const key = "sample.example.org/" + group.id.slice(6) + "/" + suffix;
			pages.push({ key, topicIds: [group.id] });
			stories.push({ ...guide, id: 9480 + stories.length, title: group.label + " (" + suffix + ")",
				url: "https://" + key, topic: "technology" });
		}
	}
	const app = await launchTopics({
		stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		},
		responses: [
			{ match: (url) => url === catalogURL, json: { ...catalog, topics, pages } },
			{ match: (url) => new URL(url).hostname === "en.wikipedia.org", status: 503 },
		],
	});
	try {
		const { page, context } = app;
		await context.route(topicPhoto, (route) => route.fulfill({ status: 404, body: "" }));
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		for (const { label } of topics) await topic(list, label).waitFor();
		const broken = topic(list, topics[3].label);
		await broken.locator("img.app-topic-picture").waitFor({ state: "detached" });
		const pictures = list.locator(".app-topic-picture");
		assert.equal(await pictures.count(), 0);
		const unknown = topic(list, topics[2].label);
		for (const { label } of topics) {
			const icon = topic(list, label).locator(".app-topic-media .app-topic-icon svg");
			assert.equal(await icon.isVisible(), true);
		}
		assert.notEqual(await unknown.locator(".app-topic-icon").innerHTML(), await broken.locator(".app-topic-icon").innerHTML());
		assert.match(await unknown.locator(".app-topic-media").getAttribute("title"), /Vardum/);
		await unknown.click();
		await topicSources(page).getByRole("link", { name: topics[2].label + " (first)", exact: true }).waitFor();
		assert.equal(await unknown.locator(".app-topic-icon svg").isVisible(), true);
		assert.equal(await page.getByRole("link", { name: /image credit/i }).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader asks Wikipedia for photos as wide as a topic's cover on its screen, and asks again when a saved photo is narrower", async () => {
	const url = "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/Flag_of_Iran_%28official%29.svg/960px-Flag_of_Iran_%28official%29.svg.png";
	const file = "File:Flag of Iran (official).svg";
	const stories = [
		{ ...guide, url: "https://framed.example.com/post/271", title: "Iran war escalates after renewed air strikes", topic: "technology" },
		{ ...report, url: "https://plain.example.org/post/272", title: "Airstrikes intensify as Iran war enters a new phase", topic: "technology" },
	];
	const id = "topic:iran-war";
	const isQuery = (value, host, title) => {
		const request = new URL(value);
		return request.hostname === host && request.searchParams.get("titles")?.split("|").includes(title);
	};
	const responses = [
		{ match: (value) => value === catalogURL, json: { ...catalog, topics: [{ id, label: "Iran War", kind: "topic", curated: true }],
			pages: stories.map(({ url: link }) => ({ key: link.replace(/^https:\/\//, ""), topicIds: [id] })) } },
		{ match: (value) => isQuery(value, "en.wikipedia.org", "Iran"), json: { query: { pages: [{ ns: 0, pageid: 14579, title: "Iran", pageimage: "Flag_of_Iran_(official).svg" }] } } },
		{ match: (value) => isQuery(value, "commons.wikimedia.org", file), json: { query: { pages: [
			{ ns: 6, title: file, imagerepository: "local", imageinfo: [{
				thumburl: url, descriptionurl: "https://commons.wikimedia.org/wiki/File:Flag_of_Iran_(official).svg", thumbwidth: 960, thumbheight: 548,
				extmetadata: { Artist: { value: "SiBr4" }, LicenseShortName: { value: "Public domain" } },
			}] },
		] } } },
	];
	const open = async (options, saved) => {
		const app = await launchTopics({ ...options, responses, stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
			...(saved && { "HNewhere:wikipedia_topic_images": saved }),
		} });
		try {
			await app.context.route(url, (route) => route.fulfill({ contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="731"><path fill="#239f40" d="M0 0h1280v731H0z"/></svg>' }));
			await app.page.goto("https://backchnnl.app/");
			await app.page.locator("#app-list-body .app-topic-picture[data-loaded]").first().waitFor({ timeout: 5000 });
			await app.page.waitForTimeout(300);
			let box = 0;
			if (options.phone) {
				await app.page.locator("#app-list-body .app-topic-row").first().tap();
				const cover = app.page.locator("#app-article-body .app-topic-illustration img").first();
				await cover.waitFor({ timeout: 5000 });
				await app.page.locator('#app[data-stage="article"]:not([data-moving])').waitFor({ timeout: 5000 });
				assert.equal(await cover.getAttribute("src"), url, "the cover reuses the list's photo");
				box = (await cover.boundingBox()).width;
			}
			return { box, widths: app.requests.filter(({ url: value }) => isQuery(value, "commons.wikimedia.org", file)).map(({ url: value }) => new URL(value).searchParams.get("iiurlwidth")),
				saved: app.store.get("HNewhere:wikipedia_topic_images") };
		} finally {
			await app.browser.close();
		}
	};
	const phone = await open({ phone: true, viewport: { width: 390, height: 844 }, scale: 3, hasTouch: true });
	assert(phone.box > 330 && phone.box <= 390, "the cover fills the phone's column: " + phone.box);
	assert.deepEqual(phone.widths, ["1280"], "a 390-point screen at 3x needs 1170 pixels: Wikimedia's next size is 1280");
	const desktop = await open({ viewport: { width: 1280, height: 800 } }, phone.saved);
	assert.deepEqual(desktop.widths, [], "a saved photo at least as wide as this screen needs is used as is");
	assert.deepEqual((await open({ viewport: { width: 1280, height: 800 } })).widths, ["960"], "720 points at 1x needs 720 pixels: Wikimedia's next size is 960");
	const older = phone.saved.map(([key, entry]) => [key, { images: entry.images, expires: entry.expires }]);
	const again = await open({ phone: true, viewport: { width: 390, height: 844 }, scale: 3, hasTouch: true }, older);
	assert.deepEqual(again.widths, ["1280"], "a photo saved before sizes were recorded is asked for again");
});

test("Reader gets a Wikipedia image for a published subject topic and caches its credit", async () => {
	const url = "https://thumb.wikimedia.org/wikipedia/commons/thumb/b/be/Flag_of_Iran_%28official%29.svg/250px-Flag_of_Iran_%28official%29.svg.png";
	const file = "File:Flag of Iran (official).svg";
	const source = "https://commons.wikimedia.org/wiki/File:Flag_of_Iran_(official).svg";
	const subject = "Iran";
	const historical = "File:Iran–Iraq War.jpg";
	const stories = [
		{ ...guide, url: "https://framed.example.com/post/271?key=private-query", title: "Iran war escalates after renewed air strikes", topic: "technology" },
		{ ...report, url: "https://plain.example.org/post/272", title: "Airstrikes intensify as Iran war enters a new phase", topic: "technology" },
	];
	const id = "topic:iran-war";
	const subjectCatalog = { ...catalog,
		topics: [{ id, label: "Iran War", kind: "topic", curated: true }],
		pages: stories.map(({ url }) => ({ key: url.replace(/^https:\/\//, ""), topicIds: [id] })),
	};
	const isQuery = (value, host, title) => {
		const request = new URL(value);
		return request.hostname === host && request.searchParams.get("titles")?.split("|").includes(title);
	};
	const app = await launchTopics({
		stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		},
		responses: [
			{ match: (url) => url === catalogURL, json: subjectCatalog },
			{ match: (url) => isQuery(url, "en.wikipedia.org", subject), json: { query: { pages: [
				{ ns: 0, pageid: 14579, title: "Iran", pageimage: "Flag_of_Iran_(official).svg" },
				{ ns: 0, title: "List of wars involving Iran" },
			], redirects: [{ from: "Iran War", to: "List of wars involving Iran" }] } } },
			{ match: (url) => new URL(url).hostname === "en.wikipedia.org" && new URL(url).searchParams.get("gsrsearch") === "Iran War",
				json: { query: { pages: [{ ns: 0, index: 1, title: "Iran–Iraq War", pageimage: "Iran–Iraq_War.jpg" }] } } },
			{ match: (url) => isQuery(url, "commons.wikimedia.org", file), json: { query: { pages: [
				{ ns: 6, title: file, imagerepository: "local", imageinfo: [{
					thumburl: url + "?utm_source=commons.wikimedia.org", descriptionurl: source, thumbwidth: 240, thumbheight: 137,
					extmetadata: { Artist: { value: '<a href="/wiki/User:SiBr4">SiBr4</a>' }, LicenseShortName: { value: "Public domain" } },
				}] },
			] } } },
		],
	});
	try {
		const { page, context, requests } = app;
		let releaseImage;
		const waiting = new Promise((resolve) => { releaseImage = resolve; });
		await context.route(url, async (route) => {
			await waiting;
			await route.fulfill({ contentType: "image/png", body: previewPNG });
		});
		await page.goto("https://backchnnl.app/");
		const group = topic(page.locator("#app-list-body"), "Iran");
		await group.waitFor({ timeout: 5000 });
		const picture = group.locator(".app-topic-picture");
		await picture.waitFor({ timeout: 5000 });
		assert.equal(await picture.getAttribute("src"), url);
		assert.equal(await picture.getAttribute("data-loaded"), null);
		const icon = group.locator(".app-topic-icon svg");
		assert.equal(await icon.isVisible(), true);
		releaseImage();
		await picture.locator("xpath=self::*[@data-loaded]").waitFor();
		assert.equal(await icon.isVisible(), false);
		assert.equal(await picture.getAttribute("referrerpolicy"), "no-referrer");
		await group.click();
		const headingPhoto = group.locator("img[data-loaded]");
		await headingPhoto.waitFor();
		assert.match(await headingPhoto.getAttribute("title"), /iran.*sibr4.*public domain/i);
		const toWikipedia = () => requests.filter(({ url }) => isQuery(url, "en.wikipedia.org", subject));
		assert.equal(toWikipedia().length, 1);
		assert.equal(toWikipedia()[0].anonymous, true);
		assert.doesNotMatch(decodeURIComponent(toWikipedia()[0].url), /private-query|framed\.example|renewed air strikes/);
		assert(await waitFor(() => app.store.has("HNewhere:wikipedia_topic_images")));
		assert.equal(requests.some(({ url }) => isQuery(url, "commons.wikimedia.org", historical)), false);
		await page.reload();
		await picture.locator("xpath=self::*[@data-loaded]").waitFor({ timeout: 5000 });
		assert.equal(toWikipedia().length, 1);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("prominent topics get article photos through Wikipedia search, differing filenames, and alternate files", async () => {
	const french = "French Revolution";
	const origins = "French Revolution Origins";
	const talks = "Iran Nuclear Talks";
	const ai = "Artificial intelligence research";
	const articles = [
		{ ns: 0, title: french, pageimage: "Prise_de_la_Bastille.jpg", images: [{ title: "File:French Revolution festival.jpg" }] },
		{ ns: 0, title: "Artificial intelligence", images: [{ title: "File:Artificial intelligence exhibition.jpg" }] },
		{ ns: 0, title: talks, missing: true },
	];
	const wikiImage = (name) => "https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/" + name.replaceAll(" ", "_") + "/250px-photo.jpg";
	const files = [
		["Prise de la Bastille.jpg", "Storming of the Bastille"],
		["French Revolution festival.jpg", "A festival during the French Revolution"],
		["Lausanne diplomats.jpg", "Diplomats in Lausanne"],
		["Artificial intelligence exhibition.jpg", "Visitors at an artificial intelligence exhibition"],
		["Unrelated conference.jpg", "An unrelated conference"],
	];
	const topics = [french, origins, talks, ai].map((label, index) => ({ label, id: "topic:fixture-" + index, kind: "topic" }));
	const stories = topics.flatMap(({ label }, index) => Array.from({ length: 3 }, (_, number) => ({
		...guide,
		id: 9700 + index * 10 + number,
		url: "https://sample.example.org/fixture/" + index + "/" + number,
		title: label + " coverage " + number,
		topic: "technology",
	})));
	const pages = stories.map(({ url }, index) => ({ key: new URL(url).host + new URL(url).pathname, topicIds: [topics[Math.floor(index / 3)].id] }));
	const wiki = (url) => new URL(url).hostname === "en.wikipedia.org";
	const app = await launchTopics({
		stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		},
		responses: [
			{ match: (url) => url === catalogURL, json: { ...catalog, topics, pages } },
			{ match: (url) => wiki(url) && new URL(url).searchParams.has("titles"), json: {
				query: { pages: articles, redirects: [{ from: origins, to: french }, { from: ai, to: "Artificial intelligence" }] },
			} },
			{ match: (url) => wiki(url) && new URL(url).searchParams.has("gsrsearch"), json: { query: { pages: [
				{ ns: 0, index: 1, title: "Nuclear disarmament", pageimage: "Unrelated_conference.jpg" },
				{ ns: 0, index: 2, title: "Iran nuclear deal", pageimage: "Lausanne_diplomats.jpg" },
			] } } },
			{ match: (url) => new URL(url).hostname === "commons.wikimedia.org", json: { query: { pages: files.map(([name, description]) => ({
				ns: 6, title: "File:" + name, imagerepository: "local", imageinfo: [{
					thumburl: wikiImage(name), descriptionurl: "https://commons.wikimedia.org/wiki/File:" + name.replaceAll(" ", "_"),
					thumbwidth: 240, thumbheight: 180,
					extmetadata: { Artist: { value: "Fixture artist" }, LicenseShortName: { value: "Public domain" },
						ImageDescription: { value: description } },
				}],
			})) } } },
		],
	});
	try {
		const { page, context } = app;
		await context.route(/^https:\/\/thumb\.wikimedia\.org\//, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		await page.goto("https://backchnnl.app/");
		const rows = page.locator("#app-list-body .app-topic-row");
		for (const [index, { label }] of topics.entries()) {
			const row = rows.filter({ has: page.locator(".app-topic-name", { hasText: new RegExp("^" + label + "$") }) });
			const image = row.locator("img[data-loaded]");
			await image.waitFor({ timeout: 4500 });
			assert.equal(await image.getAttribute("src"), wikiImage(files[index][0]));
		}
		const searches = app.requests.filter(({ url }) => wiki(url) && new URL(url).searchParams.has("gsrsearch"));
		assert(searches.some(({ url }) => new URL(url).searchParams.get("gsrsearch") === talks));
		assert.equal(searches.some(({ url }) => decodeURIComponent(url).includes("sample.example.org")), false);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a link path can disambiguate an ambiguous programming topic for imagery", async () => {
	const rust = { id: "story:rust-algorithms", label: "Persistent data algorithms in Rust", kind: "story" };
	const article = { ...guide, url: "https://framed.example.com/posts/algorithms-in-rust", title: "Algorithms for persistent data" };
	const fixture = { ...catalog, topics: [rust], pages: [
		{ key: "framed.example.com/posts/algorithms-in-rust", topicIds: [rust.id] },
		{ ...catalog.pages[1], topicIds: [rust.id] },
	] };
	const app = await launchTopics({
		stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": {
				timestamp: now * 1000, stories: [{ ...article, topic: "technology" }],
			},
		},
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		await expectTopicPhoto(topic(page.locator("#app-list-body"), "Rust"), /rust source code/i);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("renamed shared topics preserve old filters and resolve in universal search", async () => {
	const title = "Extensions adopt new access controls";
	const oldLabel = "Extension permissions";
	const renamed = { id: "story:permissions", label: title, kind: "story", aliases: [oldLabel] };
	const fixture = {
		...catalog, topics: [renamed],
		pages: catalog.pages.map((item) => ({ ...item, topicIds: [renamed.id] })),
	};
	const app = await launchTopics({
		stored: {
			"HNewhere:settings": {
				updateCheck: false, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
				frontPageMode: "topics", frontPageTopics: ["technology"], hiddenTopics: [oldLabel],
			},
		},
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(7000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await list.getByText("No links match your topic filters.").waitFor();
		const settings = await openTopicFilters(page);
		await settings.getByRole("button", { name: "Show again, " + oldLabel }).click();
		await settings.getByRole("button", { name: "Close settings" }).click();
		await list.getByRole("link", { name: report.title }).waitFor();
		await page.locator("#app-rail-search").click();
		await page.locator("#app-search-input").fill(oldLabel);
		await page.getByRole("button", { name: title + " Front Pages · 2 links", exact: true }).click();
		await topicHeading(page).getByText(title, { exact: true }).waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("story groups stay separate when the same subject is used as a filter alias", async () => {
	const announcement = { id: "story:release", label: "Example Browser ships per-site permissions", kind: "story", aliases: ["Example Browser"] };
	const lawsuit = { id: "story:lawsuit", label: "Example Browser faces a patent lawsuit", kind: "story", aliases: ["Example Browser"] };
	const fixture = { ...catalog, topics: [announcement, lawsuit], pages: [
		{ ...catalog.pages[0], topicIds: [announcement.id] },
		{ ...catalog.pages[1], topicIds: [lawsuit.id] },
	] };
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, json: fixture }] });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		for (const { title } of [guide, report]) {
			await list.getByRole("link", { name: title, exact: true }).waitFor({ timeout: 5000 });
		}
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader keeps the topic index in its own storage, not the userscript manager's", async () => {
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, json: catalog, headers: catalogHeaders }] });
	try {
		const { page, requests } = app;
		const list = page.locator("#app-list-body");
		await page.goto("https://backchnnl.app/");
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		const kept = await readerIndex(page);
		assert.deepEqual(kept.data, catalog);
		assert.equal(kept.etag, catalogTag);
		assert.equal(app.store.has(catalogKey), false);
		await page.reload();
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		await page.waitForTimeout(500);
		assert.equal(catalogRequests(requests).length, 1);
		assert.equal(app.store.has(catalogKey), false);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader checks an expired topic index with its ETag and keeps it when unchanged", async () => {
	const responses = [{ match: (url) => url === catalogURL, json: catalog, headers: catalogHeaders }];
	const app = await launchTopics({ responses, stored: { "HNewhere:app_browse_topics": true } });
	try {
		const { page, requests } = app;
		const list = page.locator("#app-list-body");
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		await topic(list, "Extension permissions").first().waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		const aged = (await readerIndex(page, 4 * 60 * 60 * 1000)).fetchedAt - 4 * 60 * 60 * 1000;
		responses.unshift({ match: (url) => url === catalogURL, status: 304, text: "", headers: "etag: " + catalogTag });
		await page.reload();
		await showAllFrontPages(page);
		await topic(list, "Extension permissions").first().waitFor({ timeout: 5000 });
		assert(await waitFor(() => catalogRequests(requests).length === 2));
		assert.equal(catalogRequests(requests)[1].headers?.["If-None-Match"], catalogTag);
		assert(await waitFor(async () => (await readerIndex(page)).fetchedAt > aged + 60 * 60 * 1000));
		assert.deepEqual((await readerIndex(page)).data, catalog);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Clear cache removes the Reader's topic index, including from the Sidebar on another site", async () => {
	const app = await launchTopics({
		topHosts: [new URL(guide.url).hostname],
		responses: [{ match: (url) => url === catalogURL, json: catalog, headers: catalogHeaders }],
		stored: {
			"HNewhere:settings": {
				updateCheck: false, autoOpenSidebar: true, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
				frontPageMode: "topics", frontPageTopics: ["technology"],
			},
		},
	});
	try {
		const { page, requests, store } = app;
		const list = page.locator("#app-list-body");
		const feeds = [...store].filter(([key]) => key.startsWith("HNewhere:frontpage_feed:"));
		const clearCache = async () => {
			await page.locator("#settings-cache-clear").click();
			await page.locator("#settings-cache-clear", { hasText: "Cache cleared" }).waitFor({ timeout: 5000 });
			for (const [key, value] of feeds) store.set(key, value);
		};
		await page.goto("https://backchnnl.app/");
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		await page.locator("#app-rail #settings-toggle").click();
		await clearCache();
		assert(await waitFor(async () => (await readerIndex(page)) === null));

		await page.reload();
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		assert.equal(catalogRequests(requests).length, 2);

		await page.goto(guide.url);
		await page.locator("#comments-content .comment[data-comment-id]").first().waitFor({ timeout: 10000 });
		const clearedAt = Date.now();
		await openSettings(page);
		await clearCache();
		await page.goto("https://backchnnl.app/");
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		assert(await waitFor(() => catalogRequests(requests).length === 3));
		assert(await waitFor(async () => (await readerIndex(page))?.fetchedAt >= clearedAt));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("A topic index saved by an earlier release moves into Reader's storage", async () => {
	const app = await launchTopics({
		responses: [{ match: (url) => url === catalogURL, status: 503, json: {} }],
		stored: { [catalogKey]: { revision: catalogRevision, fetchedAt: Date.now(), data: catalog } },
	});
	try {
		const { page, requests } = app;
		await page.goto("https://backchnnl.app/");
		await page.locator("#app-list-body").getByRole("link", { name: guide.title, exact: true }).waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		assert.deepEqual((await readerIndex(page)).data, catalog);
		assert(await waitFor(() => !app.store.has(catalogKey)));
		assert.equal(catalogRequests(requests).length, 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader replaces a topic index database that has no table", async () => {
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, json: catalog, headers: catalogHeaders }] });
	try {
		const { page, requests } = app;
		const link = page.locator("#app-list-body").getByRole("link", { name: guide.title, exact: true });
		await page.goto("https://backchnnl.app/");
		await link.waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		await page.evaluate((name) => new Promise((resolve) => {
			indexedDB.deleteDatabase(name).onsuccess = () => {
				const open = indexedDB.open(name);
				open.onsuccess = () => {
					open.result.close();
					resolve();
				};
			};
		}), readerIndexStore[0]);
		assert.equal(await readerIndex(page), null);
		await page.reload();
		await link.waitFor({ timeout: 5000 });
		assert(await waitFor(async () => Boolean(await readerIndex(page))));
		assert.deepEqual((await readerIndex(page)).data, catalog);
		await page.reload();
		await link.waitFor({ timeout: 5000 });
		await page.waitForTimeout(500);
		assert.equal(catalogRequests(requests).length, 2);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("The daily cleanup removes a topic index an earlier release saved, on any site", async () => {
	const app = await launchTopics({
		topHosts: [new URL(guide.url).hostname],
		stored: { [catalogKey]: { revision: catalogRevision, fetchedAt: Date.now(), data: catalog }, "HNewhere:last_sweep": 0 },
	});
	try {
		await app.page.goto(guide.url);
		assert(await waitFor(() => !app.store.has(catalogKey), 25000));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

async function openTopicFilters(page) {
	await openSettings(page);
	await page.getByRole("button", { name: "Content", exact: true }).click();
	return page.getByRole("dialog", { name: "Settings" });
}

test("topic filters hide the tabs for a single link and can be undone after reload", async () => {
	const app = await launchTopics();
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		const guideLink = list.getByRole("link", { name: guide.title, exact: true });
		const reportLink = list.getByRole("link", { name: report.title, exact: true });
		await page.goto("https://backchnnl.app/");
		await guideLink.waitFor();
		await reportLink.waitFor();
		await rail(page, "collection").click();
		await guideLink.waitFor();

		const settings = await openTopicFilters(page);
		await settings.getByRole("button", {name:"Add filter"}).click();
		const search = settings.getByRole("searchbox", { name: "Topic or URL" });
		await search.fill("PRIV brows");
		const matches = settings.getByRole("group", { name: "Matching topics" });
		await matches.getByRole("button", { name: "Hide Browser privacy", exact: true }).click();
		const tags = settings.getByRole("listbox", { name: "Hidden topics and links", exact: true });
		await tags.getByRole("button", { name: "Show again, Browser privacy", exact: true }).waitFor();
		assert.equal(await search.isVisible(), false);
		assert.equal(await settings.locator("#settings-topic-search").inputValue(), "");
		assert.equal(await matches.isVisible(), false);
		await settings.getByRole("button", {name:"Add filter"}).click();
		await search.fill("no such topic");
		await settings.getByText("No matching topics.", { exact: true }).waitFor();
		await search.press("Escape");
		assert.equal(await search.isVisible(), false);
		assert.equal(await settings.locator("#settings-topic-search").inputValue(), "");
		assert.equal(await settings.isVisible(), true);
		await settings.getByRole("button", { name: "Close settings" }).click();
		assert(await waitFor(() => rail(page, "all").locator(".rail-badge").textContent().then((count) => count === "1")));
		await guideLink.waitFor();
		await showAllFrontPages(page, true);
		await guideLink.waitFor({ state: "detached" });
		await reportLink.waitFor();

		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		await page.getByRole("button", { name: "Mark all as read" }).click();
		assert(await waitFor(() => Number(app.store.get("HNewhere:seen_comments")?.["lemmy:9361"]) > 0));
		assert.equal(app.store.get("HNewhere:seen_comments")?.["hn:9360"], undefined);

		await rail(page, "source:hn").click();
		await list.getByText("No links match your topic filters.").waitFor();
		await rail(page, "collection").click();
		await guideLink.waitFor();
		await rail(page, "queue").click();
		await guideLink.waitFor();

		await page.reload();
		await list.getByText("No links match your topic filters.").waitFor();
		await openTopicFilters(page);
		await settings.getByRole("button", { name: "Show again, Browser privacy", exact: true }).click();
		await settings.getByRole("button", { name: "Show again, Browser privacy", exact: true }).waitFor({ state: "detached" });
		await settings.getByRole("button", { name: "Close settings" }).click();
		await guideLink.waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Content manages hidden links alongside sources and Settings search opens the hidden list", async () => {
	const app = await launchTopics({ stored: { "HNewhere:hidden_stories": [{
		key: "framed.example.com/post/260?v=1", url: guide.url, title: guide.title,
		site: "framed.example.com", hiddenAt: now * 1000,
	}] } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const front = page.locator("#app-list-body");
		const hidden = front.getByRole("link", { name: guide.title, exact: true });
		await front.getByRole("link", { name: report.title, exact: true }).waitFor();
		assert.equal(await hidden.count(), 0);
		await page.locator("#settings-toggle").click();
		await page.getByRole("button", { name: "Content", exact: true }).click();
		const settings = page.getByRole("dialog", { name: "Settings" });
		const links = settings.getByRole("listbox", { name: "Hidden topics and links" });
		const pane = settings.locator("#app-settings-content");
		assert.equal(await pane.getAttribute("aria-label"), "Content");
		assert(await settings.locator("#setting-source-refresh").isVisible());
		assert(await links.isVisible());
		await settings.getByRole("button", { name: "Close settings" }).click();
		await page.locator("#app-rail-search").click();
		await page.locator("#app-search-input").fill("hidden links");
		await page.locator(".app-search-item", { hasText: "Hidden links" }).click();
		await links.getByText(guide.title, { exact: true }).click();
		assert.equal(await page.locator("#app-settings-modal").getAttribute("data-section"), "content");
		const filters = settings.locator("#settings-topic-filters");
		assert.match(await filters.locator("#settings-topic-hint").getAttribute("class"), /\bsources-subhint\b/);
		assert.equal(await filters.getByRole("group", { name: "Filters", exact: true }).locator("#settings-topic-hint").textContent(), "Choose which topics and links to hide from Front\u00a0Pages.");
		assert.equal(await pane.getAttribute("aria-label"), "Content");
		assert.equal(await filters.getByRole("heading", { name: "Filters", exact: true })
			.evaluate((heading) => getComputedStyle(heading).borderTopWidth), "0px");
		await settings.getByRole("button", { name: "Show selected item again" }).click();
		await links.getByText("Nothing hidden yet.").waitFor();
		await settings.getByRole("button", { name: "Close settings" }).click();
		await hidden.waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a broad topic filter also hides more specifically grouped links", async () => {
	const app = await launchTopics({
		stored: {
			"HNewhere:settings": {
				updateCheck: false, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
				frontPageMode: "topics", frontPageTopics: ["technology"], hiddenTopics: ["Technology"],
			},
		},
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await list.getByText("No links match your topic filters.").waitFor();
		assert.equal(await list.locator(".app-row").count(), 0);
		assert.equal(app.requests.filter(({ url }) => url === catalogURL).length, 0);
		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("indexed headlines still contribute inferred subjects to Filters", async () => {
	const headline = { ...guide, title: "The generational garbage collector", topic: "technology" };
	const storyTopic = { id: "story:collector", label: headline.title, kind: "story" };
	const fixture = { ...catalog, topics: [...catalog.topics, storyTopic], pages: [
		{ ...catalog.pages[0], topicIds: [storyTopic.id] }, catalog.pages[1],
	] };
	const app = await launchTopics({
		stored: { "HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [headline] } },
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const headlineLink = list.getByRole("link", { name: headline.title, exact: true });
		await headlineLink.waitFor();
		const settings = await openTopicFilters(page);
		await settings.getByRole("button", {name:"Add filter"}).click();
		await settings.getByRole("searchbox", { name: "Topic or URL" }).fill("Programming");
		await settings.getByRole("button", { name: "Hide Programming", exact: true }).click({ timeout: 5000 });
		await settings.getByRole("button", { name: "Close settings" }).click();
		await list.getByRole("link", { name: report.title, exact: true }).waitFor();
		await headlineLink.waitFor({ state: "detached", timeout: 5000 });
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("an inferred topic stays hidden as its group shrinks and is editable from another tab", async () => {
	const first = { ...guide, topic: "technology", title: "Ceramic glazes for beginners" };
	const second = { ...report, topic: "technology", title: "Firing ceramic glazes without defects" };
	const feedKey = "HNewhere:frontpage_feed:technology/hn/front/";
	const otherFeedKey = "HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world";
	const feed = (stories) => ({ timestamp: now * 1000, stories });
	const app = await launchTopics({ status: 503, stored: { [feedKey]: feed([first]), [otherFeedKey]: feed([second]) } });
	try {
		const other = await app.context.newPage();
		for (const page of [app.page, other]) page.setDefaultTimeout(5000);
		await Promise.all([app.page, other].map((page) => page.goto("https://backchnnl.app/")));
		const list = (page) => page.locator("#app-list-body");
		await Promise.all([app.page, other].map((page) => list(page).getByRole("link", { name: first.title }).waitFor()));
		const topicLabel = "Ceramic Glazes";
		await app.page.getByRole("tab", { name: "By topic", exact: true }).click();
		const ceramics = topic(list(app.page), topicLabel);
		await ceramics.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		await expectTopicPhoto(ceramics, /glazed pottery/i);
		const restore = (settings) => settings.getByRole("button", { name: "Show again, " + topicLabel });
		const settings = await openTopicFilters(app.page);
		await settings.getByRole("button", {name:"Add filter"}).click();
		const search = settings.getByRole("searchbox", { name: "Topic or URL" });
		await search.fill("ceramic");
		await settings.getByRole("button", { name: "Hide " + topicLabel, exact: true }).waitFor();
		await search.press("Enter");
		await restore(settings).waitFor();

		const otherSettings = await openTopicFilters(other);
		await restore(otherSettings).waitFor();
		app.store.set(otherFeedKey, feed([]));
		await app.page.reload();
		await list(app.page).getByText("No links match your topic filters.").waitFor();
		assert.equal(await list(app.page).getByRole("link", { name: first.title }).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Sidebar Front Pages edits hidden topics and links in its private Settings panel", async () => {
	const app = await launchTopics({
		topHosts: [new URL(guide.url).hostname],
		stored: {
			"HNewhere:settings": {
				updateCheck: false, autoOpenSidebar: true, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
				frontPageMode: "topics", frontPageTopics: ["technology"], hiddenTopics: ["Browser privacy"],
			},
		},
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto(guide.url);
		await page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
		assert.equal(await page.locator("#browse-tab-all").count(), 0);

		const settings = await openTopicFilters(page);
		assert.equal(await settings.getByRole("button", { name: "Show again, Browser privacy", exact: true }).count(), 0);
		assert.equal(await settings.getByRole("listbox", { name: "Hidden topics and links" }).count(), 0);
		assert(await waitFor(() => page.frame("backchannel-sidebar-settings")));
		const filters = page.frame("backchannel-sidebar-settings");
		const showTopic = filters.getByRole("button", { name: "Show again, Browser privacy", exact: true });
		await showTopic.click();
		await filters.getByRole("button", {name:"Add filter"}).click();
		const search = filters.getByRole("searchbox", { name: "Topic or URL" });
		await search.fill("Browser privacy");
		await filters.getByRole("button", { name: "Hide Browser privacy", exact: true }).click();
		await showTopic.click();
		await showTopic.waitFor({ state: "hidden" });
		const hidden = "https://private.example.org/a-saved-address";
		await filters.getByRole("button", { name: "Add filter", exact: true }).click();
		const url = filters.getByRole("searchbox", { name: "Topic or URL" });
		await url.fill(hidden);
		await url.press("Enter");
		await filters.getByRole("option").filter({ hasText: hidden }).click();
		await filters.getByRole("button", { name: "Show selected item again" }).click();
		await filters.getByText("Nothing hidden yet.").waitFor();
		await settings.getByRole("button", { name: "Close settings" }).click();
		await page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
		assert.deepEqual(app.context.pages(), [page]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("By topic shows groups and By link restores the eligible individual links", async () => {
	const hidden = { ...unrelated, id: 9363, url: "https://plain.example.org/hidden", title: "A hidden observatory notice" };
	const app = await launchTopics({ stored: {
		"HNewhere:frontpage_feed:technology/hn/front/": {
			timestamp: now * 1000, stories: [guide, unrelated, hidden].map((story) => ({ ...story, topic: "technology" })),
		},
		"HNewhere:hidden_stories": [{ ...hidden, key: "plain.example.org/hidden" }],
	} });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		await list.getByRole("link", { name: unrelated.title, exact: true }).waitFor();
		const links = page.locator("#app-all-links-tab");
		const topics = page.locator("#app-topics-tab");
		assert.deepEqual(await page.locator("#app-list-view [role=tab]").allTextContents(), ["By topic", "By link"]);
		await topics.click();
		const group = topic(list, "Extension permissions");
		await group.waitFor();
		assert.equal(await list.getByText("Other links").count(), 0);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await expectTopicMembers(list, group, [guide.title, report.title]);
		await links.click();
		await list.getByRole("link", { name: unrelated.title, exact: true }).waitFor();
		assert.deepEqual(new Set(await list.locator(".browse-title-link").allTextContents()), new Set([guide.title, report.title, unrelated.title]));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("topic cards show only the discussion count for multiple articles", async () => {
	const secondReport = { ...guide, id: 9364, title: "More extension permissions for profiles",
		url: "https://m.plain.example.org/post/263" };
	const fixture = { ...catalog, pages: [...catalog.pages,
		{ key: "m.plain.example.org/post/263", topicIds: ["topic:permissions"] },
	] };
	const app = await launchTopics({ stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": {
			timestamp: now * 1000, stories: [guide, secondReport].map((story) => ({ ...story, topic: "technology" })),
		},
	}, responses: [{ match: (url) => url === catalogURL, json: fixture }] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const group = topic(page.locator("#app-list-body"), "Extension permissions");
		await group.getByText("8 comments", { exact: true }).waitFor();
		await expectTopicMembers(page.locator("#app-list-body"), group, [guide.title, report.title, secondReport.title]);
		assert.equal(await group.getByText(/\bpublishers?$/).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("the link-selection byline stays inside its pane above the links on desktop and phone", async () => {
	const label = "Researchers publish " + "a detailed regional comparison of the findings and ".repeat(5) + "interoperability".repeat(8);
	const story = { id: "story:long-heading", kind: "story", label, curated: true };
	const rows = Array.from({ length: 32 }, (_, i) => ({
		...guide, id: 21300 + i, title: "Regional report " + (i + 1), url: "https://library.example/region/" + i, topic: "technology",
	}));
	const fixture = { ...catalog, topics: [story], pages: rows.map(({ url }) => ({ key: url.slice(8), topicIds: [story.id] })) };
	const app = await launchTopics({ stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: rows },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
	}, responses: [{ match: (url) => url === catalogURL, json: fixture }] });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const header = page.locator("#app-list-topic");
		for (const viewport of [{ width: 1100, height: 680 }, { width: 320, height: 580 }]) {
			await page.setViewportSize(viewport);
			await openTopicLinkManagement(page.locator('[data-shared-topic="story:long-heading"]'));
			await header.locator(".app-topic-meta").getByText("96 comments", { exact: true }).waitFor();
			assert.equal(await page.locator("#app-list-body .browse-title-link").count(), rows.length);
			const geometry = await header.evaluate((bar) => {
				const rect = bar.getBoundingClientRect();
				const title = bar.querySelector("strong");
				const bounds = title.getBoundingClientRect();
				const meta = bar.querySelector(".app-topic-meta").getBoundingClientRect();
				const list = bar.getRootNode().getElementById("app-list-body").getBoundingClientRect();
				return { width: rect.width, height: rect.height, scrollWidth: bar.scrollWidth, titleTop: bounds.top - rect.top,
					titleWidth: bounds.width, metaBottom: meta.bottom - rect.top, linksBelow: list.top >= rect.bottom - 1,
					listHeight: list.height, label: title.textContent, hint: title.title };
			});
			assert(geometry.width > 0 && geometry.scrollWidth <= geometry.width + 1 &&
				geometry.titleTop >= 0 && geometry.metaBottom <= geometry.height + 1, JSON.stringify(geometry));
			assert(geometry.linksBelow && geometry.listHeight > 100 && geometry.height <= 105, JSON.stringify(geometry));
			assert.equal(geometry.label, label);
			assert.equal(geometry.hint, geometry.label);
			await header.getByRole("button", { name: "Back to topics", exact: true }).click();
		}
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("public Topics scopes normal link rows and preserves their discussions and local-only imports", async () => {
	const app = await launchTopics();
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		const linksTab = page.getByRole("tab", { name: "By link", exact: true });
		const topicsTab = page.getByRole("tab", { name: "By topic", exact: true });
		const permissions = topic(list, "Extension permissions");
		const guideLink = list.getByRole("link", { name: guide.title, exact: true });
		const reportLink = list.getByRole("link", { name: report.title, exact: true });
		await page.goto("https://backchnnl.app/");
		await guideLink.waitFor();
		await topicsTab.waitFor();
		assert.equal(await linksTab.getAttribute("aria-selected"), "true");
		await linksTab.press("ArrowRight");
		await permissions.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		assert.equal(await topic(list, "Browser privacy").count(), 0);
		assert.equal(await topicsTab.getAttribute("aria-selected"), "true");
		assert(await topicsTab.evaluate((button) => button.getRootNode().activeElement === button));
		await expectTopicMembers(list, permissions, [guide.title, report.title]);
		await linksTab.click();
		await guideLink.waitFor();
		await reportLink.waitFor();
		await guideLink.click();
		await page.locator("#comments-content")
			.getByText("Comment 1 on " + guide.title, { exact: false }).waitFor();
		assert.equal(await page.getByRole("button", { name: "Mark all as read" }).isVisible(), true);

		await showAllFrontPages(page);
		await topicsTab.click();
		await permissions.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		await rail(page, "source:hn").click();
		await guideLink.waitFor();
		assert.equal(await reportLink.count(), 0);
		assert.equal(await permissions.count(), 0);
		assert.equal(await page.getByRole("button", { name: "Back to topics" }).isVisible(), false);

		await rail(page, "queue").click();
		await guideLink.waitFor();
		await rail(page, "collection").click();
		const saved = list.locator(".reader-collection-row");
		await saved.getByRole("link", { name: unknown.title, exact: true }).waitFor();
		await saved.getByRole("link", { name: guide.title, exact: true }).waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		await guideLink.click({ modifiers: ["Shift"] });
		assert(await waitFor(() => page.locator("#app-selection-count").textContent().then((value) => value === "1 selected")));
		assert.equal(await topicsTab.count(), 0);
		await page.getByRole("button", { name: "Close selection" }).click();
		assert.equal(await page.locator("#app-selection-bar").isVisible(), false);

		expectTopicRequests(app, [catalogURL, topicArticleURL("topic:permissions")]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Headlines is an opt-in pill in the Front Pages Interests picker", async () => {
	const general = { ...unrelated, source: "lemmy" };
	const another = { ...general, id: 9363, url: "https://plain.example.org/post/263", title: "City adds a new evening bus route" };
	const cached = (stories) => ({ timestamp: now * 1000, stories });
	const app = await launchTopics({ stored: {
		"HNewhere:frontpage_feed:/lemmy/front/": cached([general, another]),
		"HNewhere:frontpage_feed:world/lemmy/community/world@lemmy.world": cached([]),
		"HNewhere:frontpage_feed:world/lemmy/community/europe@feddit.org": cached([]),
	} });
	try {
		const { page } = app;
		page.setDefaultTimeout(6000);
		const list = page.locator("#app-list-body");
		const generalLink = list.getByRole("link", { name: general.title, exact: true });
		const reportLink = list.getByRole("link", { name: report.title, exact: true });
		const unread = page.getByRole("button", { name: "Filter and sort", exact: true });
		const all = rail(page, "all");
		const top = rail(page, "top-stories");
		const technology = rail(page, "topic:technology");
		const settings = page.getByRole("dialog", { name: "Settings" });
		const openSources = async () => {
			await page.locator("#settings-toggle").click();
			await page.getByRole("button", { name: "Content", exact: true }).click();
		};
		await page.goto("https://backchnnl.app/");
		await reportLink.waitFor();
		assert.equal(await generalLink.count(), 0);
		await openSources();
		const chooser = settings.getByRole("radiogroup", { name: "Front Pages" });
		assert.deepEqual(await chooser.getByRole("radio").evaluateAll((radios) => radios.map((radio) => radio.labels[0].textContent)),
			["Top links from your sources", "Interests"]);
		assert(await chooser.getByRole("radio", { name: "Interests" }).isChecked());
		const interests = chooser.getByRole("group", { name: "Followed interests" });
		const headlines = interests.getByRole("button", { name: "Headlines", exact: true });
		await headlines.waitFor();
		assert.equal(await headlines.getAttribute("aria-pressed"), "false");
		assert.equal(await interests.getByRole("button").first().textContent(), "Headlines");
		assert.equal(await top.count(), 0);
		await headlines.press("Space");
		assert.equal(await headlines.getAttribute("aria-pressed"), "true");
		assert(await waitFor(() => app.store.get("HNewhere:settings").frontPageIncludeTopLinks === true));
		await settings.getByRole("button", { name: "Close settings" }).click();
		await generalLink.waitFor();
		await reportLink.waitFor();

		await page.reload();
		await generalLink.waitFor();
		await reportLink.waitFor();
		await top.waitFor();
		assert.equal(await top.getAttribute("aria-label"), "Headlines");
		assert(await waitFor(async () => await top.locator(".rail-badge").textContent() === "3"));
		assert((await top.boundingBox()).y < (await technology.boundingBox()).y);
		await top.click();
		await generalLink.waitFor();
		assert.equal(await reportLink.count(), 0);
		assert.equal(await top.getAttribute("aria-pressed"), "true");
		assert.equal(await list.locator(".timeline-link.is-unread").count(), 3);
		assert.equal(await top.locator(".rail-badge").textContent(), "3");
		assert.equal(await all.locator(".rail-badge").textContent(), "4");
		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		await technology.click();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await topic(list, "Extension permissions").locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		assert.equal(await generalLink.count(), 0);
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await top.click();
		await generalLink.waitFor();
		await page.locator("#app-mark-read").click();
		assert(await waitFor(() => app.store.get("HNewhere:seen_comments")?.["lemmy:9362"]));
		assert.equal(app.store.get("HNewhere:seen_comments")?.["lemmy:9361"], undefined);
		await openSources();
		assert.equal(await headlines.getAttribute("aria-pressed"), "true");
		await headlines.click();
		assert(await waitFor(() => app.store.get("HNewhere:settings").frontPageIncludeTopLinks === false));
		await settings.getByRole("button", { name: "Close settings" }).click();
		await top.waitFor({ state: "detached" });
		await reportLink.waitFor();
		assert.equal(await unread.getAttribute("data-unread"), "true");
		assert.equal(await all.locator(".rail-badge").textContent(), "1");
		await showAllFrontPages(page);
		await list.getByRole("link", { name: guide.title }).waitFor();
		assert.equal(await generalLink.count(), 0);

		await openSources();
		const world = chooser.getByRole("button", { name: "World", exact: true });
		await world.click();
		assert(await waitFor(() => app.store.get("HNewhere:settings").frontPageTopics.includes("world")));
		const lemmy = settings.locator("#setting-source-lemmy");
		await lemmy.uncheck();
		assert(await waitFor(() => app.store.get("HNewhere:settings").sources.lemmy === false));
		assert(await waitFor(() => world.evaluate((chip) => chip.classList.contains("is-uncovered"))));
		assert.equal(await world.getAttribute("aria-pressed"), "true");
		assert.deepEqual(app.store.get("HNewhere:settings").frontPageTopics, ["technology", "world"]);
		await lemmy.click();
		assert(await waitFor(() => lemmy.isChecked()));
		assert(await waitFor(() => world.evaluate((chip) => !chip.classList.contains("is-uncovered"))));
		assert.equal(await world.getAttribute("aria-pressed"), "true");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

for (const surface of ["phone", "Sidebar"]) {
	test(`${surface} Front Pages puts Headlines first when selected in Interests`, async () => {
		const general = { ...unrelated, source: "lemmy" };
		const app = await launchTopics({
			viewport: { width: 390, height: 844 }, hasTouch: true, topHosts: [new URL(guide.url).hostname],
			stored: {
				"HNewhere:settings": {
					updateCheck: false, autoOpenSidebar: true, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true },
					frontPageMode: "topics", frontPageTopics: ["technology"], frontPageIncludeTopLinks: true,
				},
				"HNewhere:frontpage_feed:/lemmy/front/": { timestamp: now * 1000, stories: [general] },
			},
		});
		try {
			const direct = surface === "phone";
			await app.page.goto(direct ? "https://backchnnl.app/" : guide.url);
			const page = direct ? app.page : await openFrontPages(app.page);
			page.setDefaultTimeout(6000);
			const list = page.locator("#app-list-body");
			const generalLink = list.getByRole("link", { name: general.title, exact: true });
			const interestLink = list.getByRole("link", { name: report.title, exact: true });
			const interests = page.locator("#app-rail-sources .rail-button");
			const pick = async (name) => {
				await page.locator("#app-show-sidebar").click();
				await interests.and(page.getByRole("button", { name, exact: true })).click();
				await page.locator("#app-rail").waitFor({ state: "hidden" });
			};
			await generalLink.waitFor();
			await interestLink.waitFor();
			await page.locator("#app-show-sidebar").click();
			assert.equal(await interests.first().getAttribute("aria-label"), "Headlines");
			await page.locator('#app-rail [data-app-view="all"]').click();
			await generalLink.waitFor();
			await pick("Technology");
			await generalLink.waitFor({ state: "hidden" });
			await interestLink.waitFor();
			await pick("Headlines");
			await generalLink.waitFor();
			assert.equal(await interestLink.count(), 0);
			assert.equal(await page.locator("#app-list-heading-text").textContent(), "Headlines");
			assert.equal(await rail(page, "top-stories").getAttribute("aria-pressed"), "true");
			assert.equal(app.store.get("HNewhere:settings").frontPageMode, "topics");
			assert.equal(app.store.get("HNewhere:settings").frontPageIncludeTopLinks, true);
			assert.deepEqual(app.errors, []);
		} finally {
			await app.browser.close();
		}
	});
}

test("Front Page Topics gives recent stories with more publishers a higher position", async () => {
	const groups = [
		{ id: "story:lakes", label: "Lakes reopen after the flood", time: now - 5 * 86400, publishers: ["oak.example.org", "maple.example.com", "beech.example.net"] },
		{ id: "story:repairs", label: "Bridge repairs close the avenue", time: now - 3600, publishers: ["one.example.org", "m.one.example.org", "amp.one.example.org"] },
		{ id: "story:weather", label: "New weather satellite reaches orbit", time: now - 3600, publishers: ["journal.example.org", "agency.example.net"] },
	];
	const articles = groups.flatMap(({ id, label, time, publishers }) => publishers.map((publisher, index) => ({
		id: id + index, source: "hn", time, title: label + ` (${index + 1})`, descendants: 12,
		url: `https://${publisher}/${id.slice(6)}-${index}`, topicIds: [id],
	})));
	const index = { version: 1, generatedAt: catalog.generatedAt,
		topics: groups.map(({ id, label }) => ({ id, label, kind: "story" })),
		pages: articles.map(({ url, topicIds }) => ({ key: url.slice("https://".length), topicIds })),
	};
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources", sources: { hn: true } },
		stored: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories: articles } },
		responses: [{ match: (url) => url === catalogURL, json: index }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: articles.at(-1).title, exact: true }).waitFor();
		const allLinks = await list.locator(".browse-title-link").allTextContents();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await topic(list, groups[0].label).waitFor();
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [groups[2], groups[1], groups[0]].map(({ label }) => label));
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await list.getByRole("link", { name: articles.at(-1).title, exact: true }).waitFor();
		assert.deepEqual(await list.locator(".browse-title-link").allTextContents(), allLinks);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Front Page Topics keeps ongoing coverage above newer quiet and older crowded stories", async (t) => {
	const events = [
		{ id: "story:quiet-satellite", label: "Weather satellite enters orbit", hours: [1, 1], comments: 0, hosts: ["sky.example", "orbit.example"] },
		{ id: "story:ongoing-bridge", label: "Bridge closes during emergency repairs", hours: [62, 65, 73, 87], comments: 4, hosts: ["daily.example", "public.example", "metro.example", "civil.example"] },
		{ id: "story:stale-flood", label: "Flood cleanup ends at lakeside park", hours: [216, 216, 216, 216, 216, 216], comments: 900, hosts: ["lake.example", "park.example", "water.example", "city.example", "regional.example", "oak.example"] },
	];
	const stories = events.flatMap(({ id, label, hours, comments, hosts }) => hours.map((age, index) => ({
		id: id + index, source: "hn", time: now - age * 3600, title: label + ` (${index + 1})`, descendants: comments,
		url: `https://${hosts[index]}/news/${id.slice(6)}`, topicIds: [id],
	})));
	const index = {
		version: 1, generatedAt: catalog.generatedAt,
		topics: events.map(({ id, label }) => ({ id, label, kind: "story" })),
		pages: stories.map(({ url, topicIds }) => ({ key: url.slice("https://".length), topicIds })),
	};
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources", sources: { hn: true } },
		stored: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories } },
		responses: [{ match: (url) => url === catalogURL, json: index }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	const list = page.locator("#app-list-body");
	await topic(list, events[2].label).waitFor();
	assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [events[1], events[0], events[2]].map(({ label }) => label));
	assert.deepEqual(app.errors, []);
});

test("Front Page Topics credits an additional article while ignoring equivalent publisher URLs", async (t) => {
	const mirrors = { id: "story:mirror-documents", label: "Court releases public documents", kind: "story" };
	const reports = { id: "story:second-report", label: "Council approves transit expansion", kind: "story" };
	const topics = [mirrors, reports];
	const stories = [
		[mirrors, "https://daily.example/court", 3600],
		[mirrors, "https://m.daily.example/court", 3600],
		[mirrors, "https://amp.daily.example/court", 3600],
		[mirrors, "https://radio.example/court", 3600],
		[reports, "https://daily.example/council", 3610],
		[reports, "https://daily.example/transit-update", 3610],
		[reports, "https://radio.example/council", 3610],
	].map(([topic, url, age], id) => ({ id: 9500 + id, source: "hn", time: now - age, title: `${topic.label} (${id})`, url, topicIds: [topic.id], descendants: 0 }));
	const index = { version: 1, generatedAt: catalog.generatedAt, topics,
		pages: stories.map(({ url, topicIds }) => ({ key: url.slice("https://".length), topicIds })) };
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources", sources: { hn: true } },
		stored: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories } },
		responses: [{ match: (url) => url === catalogURL, json: index }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	const list = page.locator("#app-list-body");
	await list.locator(".app-topic-name").first().waitFor();
	assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [reports, mirrors].map(({ label }) => label));
	assert.deepEqual(app.errors, []);
});

test("switching Front Pages modes can reuse the other mode's existing front feed cache", async () => {
	const general = "HNewhere:frontpage_feed:/hn/front/";
	const technology = "HNewhere:frontpage_feed:technology/hn/front/";
	const cached = { timestamp: now * 1000, stories: [guide] };
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources", frontPageTopics: ["technology"], sources: { hn: true } },
		stored: { [general]: cached, [technology]: null },
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const link = page.locator("#app-list-body").getByRole("link", { name: guide.title, exact: true });
		await link.waitFor();
		await page.locator("#settings-toggle").click();
		await page.getByRole("button", { name: "Content", exact: true }).click();
		const settings = page.getByRole("dialog", { name: "Settings" });
		await settings.getByRole("radio", { name: "Interests" }).check();
		assert(await waitFor(() => app.store.get("HNewhere:settings").frontPageMode === "topics"));
		await settings.getByRole("button", { name: "Close settings" }).click();
		await rail(page, "topic:technology").click();
		await link.waitFor();

		app.store.delete(general);
		app.store.set(technology, { ...cached, stories: [{ ...guide, topic: "technology" }] });
		await page.locator("#settings-toggle").click();
		await page.getByRole("button", { name: "Content", exact: true }).click();
		await settings.getByRole("radio", { name: "Top links from your sources" }).check();
		assert(await waitFor(() => app.store.get("HNewhere:settings").frontPageMode === "sources"));
		await settings.getByRole("button", { name: "Close settings" }).click();
		await rail(page, "topic:technology").waitFor();
		await showAllFrontPages(page);
		await link.waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a pending source change preserves a later followed-interest edit", async () => {
	const slowSets = { prefix: "HNewhere:settings", ms: 900, armed: false };
	const app = await launchTopics({ slowSets });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.locator("#settings-toggle").click();
		await page.getByRole("button", { name: "Content", exact: true }).click();
		const settings = page.getByRole("dialog", { name: "Settings" });
		const technology = settings.getByRole("button", { name: "Technology", exact: true });
		await technology.waitFor();
		slowSets.armed = true;
		await settings.locator("#setting-source-lemmy").uncheck();
		assert(await waitFor(() => !slowSets.armed));
		await technology.click();
		assert(await waitFor(() => slowSets.completed && !app.store.get("HNewhere:settings").frontPageTopics.includes("technology")));
		assert.equal(app.store.get("HNewhere:settings").sources.lemmy, false);
		assert.equal(await technology.getAttribute("aria-pressed"), "false");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("indexed Bluesky discussion counts do not double-count cached interest-feed totals", async () => {
	const firstPost = "at://did:plc:first/app.bsky.feed.post/a";
	const secondPost = "at://did:plc:second/app.bsky.feed.post/b";
	const feedName = "at://did:plc:cndfx4udwgvpjaakvxvh7wm5/app.bsky.feed.generator/flipboard-tech";
	const index = { ...catalog, pages: [
		{ ...catalog.pages[0], posts: [["bsky:" + firstPost, 7], ["bsky:" + secondPost, 6]] },
		catalog.pages[1],
	] };
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "topics", frontPageTopics: ["technology"], sources: { bsky: true, lemmy: true } },
		stored: { ["HNewhere:frontpage_feed:technology/bsky/feed/" + feedName]: { timestamp: now * 1000, stories: [
			{ ...guide, source: "bsky", id: firstPost, topic: "technology", descendants: 13 },
		] } },
		responses: [{ match: (url) => url === catalogURL, json: index }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const group = topic(page.locator("#app-list-body"), "Extension permissions");
		await group.waitFor();
		assert.equal(await group.locator(".app-topic-meta").textContent(), "15 comments");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("right-clicking a topic row opens its menu and can select its links", async () => {
	const app = await launchTopics({ stored: frontPageWithUnrelated });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const group = topic(list, "Extension permissions");
		const guideLink = list.getByRole("link", { name: guide.title, exact: true });
		const otherLink = list.getByRole("link", { name: unrelated.title, exact: true });
		const menu = page.locator("#app-row-menu");
		await otherLink.waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await group.waitFor();
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await list.evaluate(body => {
			body.addEventListener("contextmenu", event => { body.contextMenuEvent = event; }, {capture:true, once:true});
		});
		await group.locator(".app-topic-media").click({ button: "right" });
		await menu.waitFor();
		assert.equal(await list.evaluate(body => body.contextMenuEvent.defaultPrevented), true);
		assert.equal(await menu.getAttribute("aria-label"), "This topic");
		assert.equal(await guideLink.count(), 0);
		await page.keyboard.press("Escape");
		await menu.waitFor({ state: "hidden" });
		assert(await group.evaluate((row) => row.getRootNode().activeElement === row));

		await group.locator(".app-topic-meta").click({ button: "right" });
		await menu.getByRole("menuitem", { name: "Select links" }).click();
		await page.locator("#app-selection-bar").waitFor();
		assert.equal(await page.locator("#app-selection-count").textContent(), "2 selected");
		assert(await list.getByRole("checkbox", { name: `Select ${guide.title}`, exact: true }).isChecked());
		assert(await list.getByRole("checkbox", { name: `Select ${report.title}`, exact: true }).isChecked());
		assert.equal(await otherLink.count(), 0);
		assert.equal(await page.locator(".app-topic-article").count(), 0);
		expectTopicRequests(app, [catalogURL]);
		await page.getByRole("button", { name: "Close selection" }).click();
		const back = page.getByRole("button", { name: "Back to topics", exact: true });
		await back.click();
		await expectTopicStatus(group, "Read");
		assert(await waitFor(() => group.evaluate((row) => row.getRootNode().activeElement === row)));

		await group.press("Shift+F10");
		await menu.getByRole("menuitem", { name: "Open", exact: true }).click();
		await page.locator("#app-article-body .app-topic-article").waitFor();
		await expectSourceTitles(page, [guide.title, report.title]);
		assert.equal(await back.isVisible(), false);
		await page.keyboard.press("Escape");
		assert(await waitFor(() => group.evaluate((row) => row.getRootNode().activeElement === row)));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

const coverageURL = catalogURL + "/coverage";
const coverageTopic = { id: "story:extension-permissions", label: "Extension permissions", kind: "story" };
const furtherLink = {
	url: "https://another.example.com/extension-permissions", title: "Changes to extension prompts",
	domain: "another.example.com", postedAt: new Date(now * 1000).toISOString(),
	posts: [{ id: "lobsters:prompts", source: "lobsters", community: "", title: "Extension prompts on Lobsters",
		url: "https://lobste.rs/s/prompts/extension_prompts", postedAt: null, comments: 7 }],
};
const coverageFixture = {
	version: 1, topic: coverageTopic, links: [
		{ url: guide.url, title: guide.title, domain: "framed.example.com", postedAt: new Date(guide.time * 1000).toISOString(),
			posts: [{ id: "hn:9360", source: "hn", community: "", title: "Extension permissions on HN",
				url: "https://news.ycombinator.com/item?id=9360", postedAt: null, comments: 3 },
			{ id: "hn:9359", source: "hn", community: "", title: "Earlier extension permissions discussion",
				url: "https://news.ycombinator.com/item?id=9359", postedAt: null, comments: 13 }] },
		{ url: report.url, title: report.title, domain: "plain.example.org", postedAt: new Date(report.time * 1000).toISOString(),
			posts: [{ id: "lemmy:9361", source: "lemmy", community: "!technology@lemmy.world", title: "Extension access on Lemmy",
				url: "https://lemmy.world/post/9361", postedAt: null, comments: 40 }] },
		furtherLink,
	],
};
const coverageIndex = {
	...catalog, topics: [coverageTopic], pages: [...catalog.pages, { key: "another.example.com/extension-permissions" }]
		.map(({ key }) => ({ key, topicIds: [coverageTopic.id] })),
};
const coverageWithImage = {
	...coverageFixture,
	topic: { ...coverageTopic, image: {
		url: topicPhoto, source: imageCredit, credit: "Example author · CC BY 4.0", subject: "Browser extension",
	} },
};
const coverageIndexWithImage = { ...coverageIndex, topics: [coverageWithImage.topic] };

function coverageResponse(id, options = { json: coverageFixture }, offset = null) {
	return {
		match: (url) => {
			if (!url.startsWith(coverageURL + "?")) return false;
			const params = new URL(url).searchParams;
			return params.get("id") === id && params.get("offset") === (offset === null ? null : String(offset));
		},
		...options,
	};
}

const loadHiddenLinks = (page) => page.getByRole("button", { name: "Load hidden links about this topic", exact: true });

async function openPermissionsTopic(page) {
	await page.goto("https://backchnnl.app/");
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	const list = page.locator("#app-list-body");
	await topic(list, coverageTopic.label).click();
	const sources = topicSources(page);
	await sources.getByRole("link", { name: report.title, exact: true }).waitFor();
	return sources;
}

test("an outdated topic catalog explains an empty hidden-link result and keeps keyboard focus", async () => {
	const detail = coverageResponse(coverageTopic.id);
	const app = await launchTopics({ stored: { "HNewhere:settings": {
		updateCheck: false, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true }, hiddenTopics: ["Ceramic Glazes"],
		frontPageMode: "topics", frontPageTopics: ["technology"],
	} }, responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex }, detail,
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(3500);
		const sources = await openPermissionsTopic(page);
		const before = await sources.locator(".app-topic-source-title").allTextContents();
		const result = sources.getByRole("status").filter({ hasText: /no (?:additional|more|hidden) links/i });
		const changed = [[200, coverageFixture.links.slice(0, 2)], [200, []],
			[200, [{ ...furtherLink, title: "New ceramic glazes tested in a studio" }]], [404, []], [410, []]];
		for (const [i, [status, links]] of changed.entries()) {
			detail.status = status;
			detail.json = { ...coverageFixture, links };
			if (i) {
				await page.keyboard.press("Escape");
				await topic(page.locator("#app-list-body"), coverageTopic.label).click();
			}
			await loadHiddenLinks(page).press("Enter");
			await result.waitFor();
			assert.equal(await loadHiddenLinks(page).count(), 0);
			assert.deepEqual(await sources.locator(".app-topic-source-title").allTextContents(), before);
			assert(await waitFor(() => result.evaluate((node) => node.getRootNode().activeElement === node)));
			assert.equal(app.requests.filter(({ url }) => url.startsWith(coverageURL)).length, i + 1);
		}
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("public share variants of a visible topic link do not offer a hidden-links button", async () => {
	const key = "www.nytimes.com/2026/11/22/climate/summit.html";
	const article = { ...guide, url: "https://" + key + "?lang=en&edition=us&unlocked_article_code=example" };
	const index = { ...coverageIndex, pages: [
		{ key: key + "?edition=us&lang=en&unlocked_article_code=example", topicIds: [coverageTopic.id] },
		coverageIndex.pages[1],
		{ key: key + "?edition=us&lang=en&smid=mobile-share", topicIds: [coverageTopic.id] },
		{ key: key + "?edition=us&lang=en", topicIds: [coverageTopic.id] },
	] };
	const app = await launchTopics({ stored: {
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [{ ...article, topic: "technology" }] },
	}, responses: [{ match: (url) => url === catalogURL, json: index }] });
	try {
		const sources = await openPermissionsTopic(app.page);
		assert.equal(await app.page.locator("#app-list-topic").isVisible(), false);
		assert.deepEqual(new Set(await sources.locator(".app-topic-source-title").allTextContents()), new Set([article.title, report.title]));
		assert.equal(await loadHiddenLinks(app.page).count(), 0);
		assert.equal(app.requests.filter(({ url }) => url.startsWith(coverageURL)).length, 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a distinct topic URL keeps its query and combines discussions from its public share variants", async () => {
	const base = "https://www.nytimes.com/edition?issue=2";
	const [hn, lemmy] = [coverageFixture.links[0].posts[0], coverageFixture.links[1].posts[0]];
	const first = { ...furtherLink, url: base + "&smid=ios", posts: [
		{ ...hn, id: "hn:9481", url: "https://news.ycombinator.com/item?id=9481", comments: 11 },
	] };
	const second = { ...first, url: base + "&smid=android", posts: [first.posts[0],
		{ ...lemmy, id: "lemmy:9482", url: "https://lemmy.world/post/9482", comments: 13 },
	] };
	const article = { ...guide, url: "https://www.nytimes.com/edition?issue=1" };
	const index = { ...coverageIndex, pages: [
		{ key: article.url.slice(8), topicIds: [coverageTopic.id] }, coverageIndex.pages[1],
		...[first, second].map(({ url }) => ({ key: url.slice(8), topicIds: [coverageTopic.id] })),
	] };
	const app = await launchTopics({ stored: {
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [{ ...article, topic: "technology" }] },
	}, responses: [{ match: (url) => url === catalogURL, json: index },
		coverageResponse(coverageTopic.id, { json: { ...coverageFixture, links: [first, second] } }),
	] });
	try {
		app.page.setDefaultTimeout(3500);
		const sources = await openPermissionsTopic(app.page);
		await loadHiddenLinks(app.page).press("Enter");
		const additional = sources.getByRole("link", { name: furtherLink.title, exact: true });
		await additional.first().waitFor();
		assert.equal(await additional.count(), 1);
		assert.equal(new URL(await additional.getAttribute("href")).searchParams.get("issue"), "2");
		assert(await waitFor(() => additional.evaluate((node) => node.getRootNode().activeElement === node)));
		const threads = additional.locator("..").locator(".app-topic-source-threads");
		await threads.locator("summary").click();
		assert.equal(await threads.locator(".app-topic-thread-original").count(), 2);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a topic offers only the hidden links left by the reader’s filters", async () => {
	const muted = { ...furtherLink, url: "https://another.example.com/ceramic-glazes/investigation" };
	const index = { ...coverageIndex, pages: [
		...coverageIndex.pages.slice(0, 2), { key: muted.url.slice(8), topicIds: [coverageTopic.id] },
	] };
	const app = await launchTopics({ stored: { "HNewhere:settings": {
		updateCheck: false, sourceRefreshMinutes: 0, sources: { hn: true, lemmy: true }, hiddenTopics: ["Ceramic Glazes"],
		frontPageMode: "topics", frontPageTopics: ["technology"],
	} }, responses: [{ match: (url) => url === catalogURL, json: index }] });
	try {
		const sources = await openPermissionsTopic(app.page);
		assert.equal(await app.page.locator("#app-list-topic").isVisible(), false);
		assert.equal(await loadHiddenLinks(app.page).count(), 0);
		assert.equal(await sources.locator(".app-topic-source-title").count(), 2);
		assert.equal(app.requests.filter(({ url }) => url.startsWith(coverageURL)).length, 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("loading a filtered Collection topic reveals its private saved link locally", async () => {
	const saved = ["Firing ceramic glazes without defects", "Ceramic glazes for beginners", "Drying ceramic glazes in the studio"]
		.map((title, i) => {
			const key = "private" + i + ".example.org/notes?draft=" + i;
			return { title, key, url: "https://" + key, previewOnOpen: true, addedAt: now * 1000, checkedAt: now * 1000,
				...(i < 2 ? { foundAt: now * 1000 } : {}) };
		});
	const app = await launchTopics({ stored: { "HNewhere:collected": saved } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "collection").click();
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: saved[2].title, exact: true }).waitFor();
		await page.getByRole("button", { name: "Filter and sort Collection" }).click();
		await page.getByRole("menuitemradio", { name: "New discussions" }).click();
		await list.getByRole("link", { name: saved[2].title, exact: true }).waitFor({ state: "hidden" });
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const group = topic(list, /ceramic glazes/i);
		const localId = await group.getAttribute("data-shared-topic");
		assert(localId);
		await group.click();
		await page.locator("#app-article-body .app-topic-article").waitFor();
		assert.equal(new URL(page.url()).searchParams.has("topic"), false);
		const sources = page.locator(".app-topic-sources");
		await sources.getByRole("button", { name: "Load hidden links about this topic" }).press("Enter");
		const revealed = sources.getByRole("link", { name: saved[2].title, exact: true });
		await revealed.waitFor();
		assert.equal(await revealed.getAttribute("href"), saved[2].url);
		assert.deepEqual(new Set(await sources.locator(".app-topic-source-title").allTextContents()), new Set(saved.map(({ title }) => title)));
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		assert.equal(await group.getAttribute("aria-current"), "true");
		expectTopicRequests(app, [catalogURL]);
		assert.deepEqual(requestsContaining(app, [localId, ...saved.map(({ url }) => new URL(url).hostname)]), []);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a partial coverage failure keeps its links and retries only the unfinished request", async () => {
	const other = { ...coverageTopic, id: "story:another-extension-report" };
	const last = { ...furtherLink, url: "https://archive.example.org/permissions", title: "Archive of extension changes" };
	const index = { ...coverageIndex, topics: [coverageTopic, other], pages: [
		...coverageIndex.pages.slice(0, 2).map((row) => ({ ...row, topicIds: [coverageTopic.id, other.id] })),
		coverageIndex.pages[2], { key: last.url.slice(8), topicIds: [other.id] },
	] };
	const retry = coverageResponse(other.id, { status: 503, delay: 250 });
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: index }, coverageResponse(coverageTopic.id), retry,
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		await loadHiddenLinks(page).press("Enter");
		const loading = sources.getByRole("button", { name: "Loading hidden links…" });
		await loading.waitFor();
		assert(await loading.isDisabled());
		await loading.evaluate((button) => button.click());
		await sources.getByRole("status").getByText(/some hidden links couldn’t be loaded/i).waitFor();
		await expectSourceTitles(page, [guide.title, report.title, furtherLink.title]);
		Object.assign(retry, { status: 200, delay: 0, json: { ...coverageFixture, topic: other, links: [last] } });
		await loadHiddenLinks(page).press("Enter");
		const lastLink = sources.getByRole("link", { name: last.title, exact: true });
		await lastLink.waitFor();
		assert(await waitFor(() => lastLink.evaluate((node) => node.getRootNode().activeElement === node)));
		await expectSourceTitles(page, [guide.title, report.title, furtherLink.title, last.title]);
		const calls = app.requests.filter(({ url }) => url.startsWith(coverageURL)).map(({ url }) => new URL(url).searchParams.get("id"));
		assert.equal(calls.filter((id) => id === coverageTopic.id).length, 1);
		assert.equal(calls.filter((id) => id === other.id).length, 2);
		assert.equal(await loadHiddenLinks(page).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader loads additional topic sources in the article without navigating", async () => {
	const preview = "https://another.example.com/preview.png";
	const app = await launchTopics({ stored: { "HNewhere:looks": {
		"another.example.com/extension-permissions": { image: preview, at: now * 1000 },
	} }, responses: [
		{ match: (url) => url === catalogURL, json: coverageIndexWithImage },
		coverageResponse(coverageTopic.id, { json: coverageWithImage }),
	] });
	try {
		const { page, context } = app;
		page.setDefaultTimeout(5000);
		await context.route(preview, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		await context.route(topicPhoto, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		const sources = await openPermissionsTopic(page);
		const titles = sources.locator(".app-topic-source-title");
		const visible = await titles.allTextContents();
		const load = loadHiddenLinks(page);
		await load.waitFor();
		await page.waitForURL((url) => url.searchParams.get("topic") === coverageTopic.id);
		const topicAddress = page.url();
		assert(await sources.locator(":scope > :last-child").getByRole("button", { name: "Load hidden links about this topic" }).isVisible());
		assert.deepEqual(new Set(visible), new Set([guide.title, report.title]));
		assert.equal(await page.locator("#app-list-body").getByRole("link", { name: /image credit/i }).count(), 0);
		assert.equal(app.requests.some(({ url }) => url.startsWith(coverageURL)), false);

		await load.press("Enter");
		const additional = sources.getByRole("link", { name: furtherLink.title, exact: true });
		await additional.waitFor();
		await expectSourceTitles(page, [...visible, furtherLink.title]);
		assert.equal(await load.count(), 0);
		assert.equal(page.url(), topicAddress);
		assert.equal(await page.getByRole("button", { name: "Back to links", exact: true }).count(), 0);
		assert.equal(await page.locator("#app-list-body .browse-title-link").count(), 0);
		assert(await waitFor(() => additional.evaluate((link) => link.getRootNode().activeElement === link)));
		await page.keyboard.press("Escape");
		await topic(page.locator("#app-list-body"), coverageTopic.label).waitFor();
		assert.equal(await additional.count(), 0);
		const requests = app.requests.filter(({ url }) => url.startsWith(coverageURL));
		assert.equal(requests.length, 1);
		assert(requests.every(({ method, anonymous, hasBody }) => method === "GET" && anonymous && !hasBody));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("an unread topic can reveal its read links without asking for public coverage", async () => {
	const earlier = { ...guide, id: 9359, url: furtherLink.url, title: furtherLink.title };
	const app = await launchTopics({
		stored: {
			"HNewhere:seen_comments": { "hn:9359": now - 60 },
			"HNewhere:frontpage_feed:technology/hn/front/": {
				timestamp: now * 1000,
				stories: [guide, earlier].map((story) => ({ ...story, topic: "technology" })),
			},
		},
		responses: [{ match: (url) => url === catalogURL, json: coverageIndex }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		const earlierLink = sources.getByRole("link", { name: earlier.title, exact: true });
		assert.equal(await earlierLink.count(), 0);
		await loadHiddenLinks(page).click();
		await earlierLink.waitFor();
		await expectSourceTitles(page, [guide.title, report.title, earlier.title]);
		assert.equal(app.requests.filter(({ url }) => url.startsWith(coverageURL)).length, 0);
		assert.equal(await rail(page, "all").locator(".rail-badge").textContent(), "2", "the Sidebar counts unread links independently of the topic read state");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a merged topic loads additional links from each equivalent topic", async () => {
	const older = { ...coverageTopic, id: "story:extension-access" };
	const another = { ...furtherLink, url: "https://archive.example.com/permissions", title: "An archive of extension changes", posts: [] };
	const index = { ...coverageIndex, topics: [coverageTopic, older], pages: [
		...coverageIndex.pages.slice(0, 2).map(({ key }) => ({ key, topicIds: [coverageTopic.id, older.id] })),
		coverageIndex.pages[2],
		{ key: "archive.example.com/permissions", topicIds: [older.id] },
	] };
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: index },
		coverageResponse(coverageTopic.id),
		coverageResponse(older.id, { json: { ...coverageFixture, topic: older, links: [...coverageFixture.links.slice(0, 2), another] } }),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		await loadHiddenLinks(page).click();
		await sources.getByRole("link", { name: another.title, exact: true }).waitFor();
		await expectSourceTitles(page, [guide.title, report.title, furtherLink.title, another.title]);
		assert.equal(await sources.locator(".app-topic-source-title").count(), 4);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a topic keeps an explicitly hidden link out of the additional rows", async () => {
	const app = await launchTopics({
		stored: { "HNewhere:hidden_stories": [{ ...furtherLink, key: "another.example.com/extension-permissions" }] },
		responses: [
			{ match: (url) => url === catalogURL, json: coverageIndex }, coverageResponse(coverageTopic.id),
		],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		assert.equal(await page.locator("#app-list-topic").isVisible(), false);
		assert.deepEqual(new Set(await sources.locator(".app-topic-source-title").allTextContents()), new Set([guide.title, report.title]));
		assert.equal(await loadHiddenLinks(page).count(), 0);
		assert.equal(app.requests.some(({ url }) => url.startsWith(coverageURL)), false);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a narrow phone loads additional sources in the article and returns to its topic card", async () => {
	const app = await launchTopics({ viewport: { width: 320, height: 740 }, hasTouch: true, responses: [
		{ match: (url) => url === catalogURL, json: coverageIndexWithImage },
		coverageResponse(coverageTopic.id, { json: coverageWithImage }),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
		const load = loadHiddenLinks(page);
		await load.waitFor();
		const box = await load.boundingBox();
		assert(box.x >= 0 && box.x + box.width <= 320);
		await load.tap();
		await sources.getByRole("link", { name: furtherLink.title, exact: true }).waitFor();
		await returnToTopicCardsOnPhone(page);
		await topic(page.locator("#app-list-body"), coverageTopic.label).waitFor();
		assert.equal(await page.locator("#app-list-topic").isVisible(), false);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a single visible story stays a link and hides the topic tabs", async () => {
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex }, coverageResponse(coverageTopic.id),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await openPermissionsTopic(page);
		const list = page.locator("#app-list-body");
		await rail(page, "source:hn").click();
		const row = list.locator(".browse-row").filter({ hasText: guide.title });
		await row.getByRole("link", { name: guide.title, exact: true }).waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		assert.equal(await list.getAttribute("role"), "region");
		await row.click({ button: "right" });
		assert.equal(await page.getByRole("menuitem", { name: "All coverage", exact: true }).count(), 0);
		assert.equal(await loadHiddenLinks(page).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("an unavailable additional link request keeps the topic readable while it is retried", async () => {
	const response = coverageResponse(coverageTopic.id, { status: 0, delay: 500 });
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, json: coverageIndex }, response] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		await loadHiddenLinks(page).click();
		await sources.getByRole("button", { name: /loading hidden links/i }).waitFor();
		await sources.getByRole("link", { name: guide.title, exact: true }).waitFor();
		await sources.getByRole("status").getByText(/couldn’t load hidden links/i).waitFor();
		assert.deepEqual(new Set(await sources.locator(".app-topic-source-title").allTextContents()), new Set([guide.title, report.title]));
		Object.assign(response, { status: 200, json: coverageFixture, delay: 0 });
		await loadHiddenLinks(page).click();
		await sources.getByRole("link", { name: furtherLink.title, exact: true }).waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a direct topic link opens its group in the current view", async () => {
	const app = await launchTopics({ stored: { "HNewhere:app_panes": { list: false, discussion: true } }, responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex },
		coverageResponse(coverageTopic.id),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/?topic=" + coverageTopic.id);
		assert.equal(await page.locator("#app-list-topic").isVisible(), false);
		await page.locator("#app-article-body .app-topic-article").getByRole("heading", { name: coverageTopic.label, exact: true }).waitFor();
		await loadHiddenLinks(page).waitFor();
		assert(await waitFor(() => app.requests.some(({ url }) => url === topicArticleURL(coverageTopic.id)), 5000), "the published article is requested");
		expectTopicRequests(app, [catalogURL, topicArticleURL(coverageTopic.id)]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader follows the canonical continuation when loading hidden topic links", async () => {
	const canonical = { ...coverageTopic, id: "story:extension-access" };
	const generatedAt = new Date(now * 1000).toISOString();
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex },
		coverageResponse(coverageTopic.id, { json: { ...coverageFixture, topic: canonical, generatedAt, links: coverageFixture.links.slice(0, 1), nextOffset: 1 } }),
		coverageResponse(canonical.id, { json: { ...coverageFixture, topic: canonical, generatedAt, links: coverageFixture.links.slice(1), nextOffset: null } }, 1),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		await loadHiddenLinks(page).click();
		await sources.getByRole("link", { name: furtherLink.title, exact: true }).waitFor();
		const requests = app.requests.filter(({ url }) => url.startsWith(coverageURL + "?")).map(({ url }) => {
			const query = new URL(url).searchParams;
			return [query.get("id"), query.get("offset")];
		});
		assert.deepEqual(requests, [[coverageTopic.id, null], [canonical.id, "1"]]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader refuses to append a repeating or changed coverage continuation", async () => {
	const generatedAt = new Date(now * 1000).toISOString();
	const first = { ...coverageFixture, generatedAt, links: coverageFixture.links.slice(0, 1), nextOffset: 1 };
	const second = { ...coverageFixture, generatedAt, links: coverageFixture.links.slice(1), nextOffset: null };
	const invalid = coverageResponse(coverageTopic.id, { json: { ...second, nextOffset: 1 } }, 1);
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex },
		coverageResponse(coverageTopic.id, { json: first }),
		invalid,
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const sources = await openPermissionsTopic(page);
		const status = sources.getByRole("status").getByText(/couldn’t load hidden links/i);
		await loadHiddenLinks(page).click();
		await status.waitFor();
		assert.equal(await sources.getByRole("link", { name: furtherLink.title, exact: true }).count(), 0);
		invalid.json = { ...second, generatedAt: new Date((now + 1) * 1000).toISOString() };
		await loadHiddenLinks(page).click();
		await status.waitFor();
		assert.equal(await sources.getByRole("link", { name: furtherLink.title, exact: true }).count(), 0);
		assert.equal(app.requests.filter(({ url }) => url.startsWith(coverageURL + "?")).length, 4);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Reader stops requesting hidden links after leaving the topic", async () => {
	const generatedAt = new Date(now * 1000).toISOString();
	const app = await launchTopics({ responses: [
		{ match: (url) => url === catalogURL, json: coverageIndex },
		coverageResponse(coverageTopic.id, { json: { ...coverageFixture, generatedAt, links: coverageFixture.links.slice(0, 1), nextOffset: 1 } }),
		coverageResponse(coverageTopic.id, { delay: 700, json: { ...coverageFixture, generatedAt, links: coverageFixture.links.slice(1, 2), nextOffset: 2 } }, 1),
		coverageResponse(coverageTopic.id, { json: { ...coverageFixture, generatedAt, links: coverageFixture.links.slice(2), nextOffset: null } }, 2),
	] });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const requested = (offset) => app.requests.some(({ url }) => coverageResponse(coverageTopic.id, {}, offset).match(url));
		const sources = await openPermissionsTopic(page);
		await loadHiddenLinks(page).click();
		assert(await waitFor(() => requested(1)));
		await page.keyboard.press("Escape");
		await topic(page.locator("#app-list-body"), coverageTopic.label).waitFor();
		assert.equal(await waitFor(() => requested(2), 900), false);
		assert.equal(await sources.getByRole("link", { name: furtherLink.title, exact: true }).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("reviewed standalone links and separately curated topics survive local regrouping", async () => {
	const label = "Lunar radio observatory extends its mission";
	const stories = Array.from({ length: 5 }, (_, i) => ({
		...guide, title: label + " — " + "ABCDE"[i], id: 9815 + i,
		url: "https://lunar" + i + ".example.org/mission", topic: "technology",
	}));
	const ids = ["story:lunar-mission", "story:lunar-mission-split"];
	const image = { url: topicPhoto, source: imageCredit, subject: "Radio telescope", credit: "Example author · CC BY 4.0" };
	const fixture = {
		...catalog, topics: ids.map((id, i) => ({ id, label, kind: "story", curated: true, image, ...(i ? { imageCurated: true } : {}) })),
		pages: stories.map(({ url }, i) => ({ key: new URL(url).host + "/mission", reviewed: true,
			topicIds: i ? [ids[i > 2 ? 1 : 0]] : [] })),
	};
	const app = await launchTopics({
		stored: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:app_list_width": 220,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		}, responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page, context } = app;
		await context.route(topicPhoto, (route) => route.fulfill({ contentType: "image/png", body: previewPNG }));
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const groups = topic(list, label);
		await groups.first().waitFor();
		assert.equal(await groups.count(), 2);
		const cover = list.locator(`[data-shared-topic="${ids[1]}"] img[src="${topicPhoto}"]`);
		await cover.waitFor();
		assert.equal(await groups.locator(`img[src="${topicPhoto}"]`).count(), 1);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		for (const [i, id] of ids.entries()) {
			await openTopicLinkManagement(list.locator(`[data-shared-topic="${id}"]`));
			await list.locator(".browse-title-link").getByText(stories[i * 2 + 1].title, { exact: true }).waitFor();
			assert.deepEqual(new Set(await list.locator(".browse-title-link").allTextContents()),
				new Set(stories.slice(i * 2 + 1, i * 2 + 3).map(({ title }) => title)));
			const header = await page.locator("#app-list-topic").evaluate((bar) => ({
				width: bar.clientWidth, scrollWidth: bar.scrollWidth, titleWidth: bar.querySelector("strong").getBoundingClientRect().width,
			}));
			assert(header.titleWidth >= 96 && header.scrollWidth === header.width);
			await page.getByRole("button", { name: "Back to topics", exact: true }).click();
		}
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await expectLinkTitles(list, stories.map(({ title }) => title));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("right-clicking a link in a topic reports the link and the displayed assignment", async () => {
	const token = "r".repeat(43);
	const reportToken = "v1.fixture.report-proof";
	const privateVariant = { ...unknown, url: "https://framed.example.com:9443/post/260?v=1" };
	const fixture = { ...catalog, topics: [catalog.topics[0], { ...catalog.topics[1], aliases: ["Site tracking"] }] };
	const app = await launchTopics({
		hasTouch: true, viewport: { width: 390, height: 844 },
		stored: {
			"HNewhere:account_sync": { token, expiresAt: Date.now() + 600_000 },
			"HNewhere:collected": [{ ...privateVariant, key: "framed.example.com/post/260?v=1", addedAt: now * 1000 }],
		},
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	const submitted = [];
	const mintRequests = [];
	try {
		const { page, context } = app;
		page.setDefaultTimeout(5000);
		await context.route("https://backchnnl.app/account/topic-report-token", async (route) => {
			mintRequests.push(route.request().headers().authorization);
			if (mintRequests.length === 1) return route.fulfill({ status: 404, json: { error: "not-found" } });
			return route.fulfill({ json: { token: reportToken } });
		});
		await context.route(topicReportURL, async (route) => {
			const request = route.request();
			const headers = {
				"Access-Control-Allow-Origin": "https://backchnnl.app",
				"Access-Control-Allow-Methods": "POST",
				"Access-Control-Allow-Headers": "Authorization, Content-Type",
			};
			if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
			submitted.push({ authorization: request.headers().authorization, method: request.method(), body: request.postDataJSON() });
			await route.fulfill({ status: submitted.length === 1 ? 503 : 204, headers });
		});
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await openTopicLinkManagement(topic(list, "Extension permissions"));
		const row = list.locator(".browse-row").filter({ hasText: guide.title });
		await row.click({ button: "right" });
		const menu = page.locator("#app-row-menu");
		await menu.getByRole("menuitem", { name: "Report incorrect topic…" }).click();
		const dialog = page.getByRole("dialog", { name: "Report incorrect topic" });
		await dialog.getByText(guide.title, { exact: true }).waitFor();
		await dialog.getByText(guide.url, { exact: true }).waitFor();
		await dialog.getByText("Extension permissions", { exact: true }).waitFor();
		assert.deepEqual(submitted, []);
		const suggestion = dialog.getByRole("combobox", { name: "Suggested topic (optional)" });
		assert.deepEqual(await suggestion.evaluate((field) => [getComputedStyle(field).fontSize, field.offsetHeight]), ["16px", 44]);
		await suggestion.fill("#site tracking");
		const option = dialog.getByRole("option", { name: "Browser privacy", exact: true });
		await option.waitFor();
		await suggestion.press("Escape");
		await option.waitFor({ state: "hidden" });
		assert.equal(await suggestion.inputValue(), "#site tracking");
		await suggestion.press("ArrowDown");
		await suggestion.press("Enter");
		assert.equal(await suggestion.inputValue(), "Browser privacy");
		await suggestion.fill("#site tracking");
		await option.tap();
		assert.equal(await suggestion.inputValue(), "Browser privacy");
		assert.deepEqual(submitted, []);
		const send = dialog.getByRole("button", { name: "Send report" });
		await send.click();
		await dialog.getByRole("status").getByText("Couldn’t send the report. Try again.").waitFor();
		assert.equal(await suggestion.inputValue(), "Browser privacy");
		await suggestion.fill("Browser extension APIs");
		await dialog.getByRole("listbox", { name: "Matching topics" }).waitFor({ state: "hidden" });
		await send.click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByText("Link reported for topic review.", { exact: true }).waitFor();
		assert.deepEqual(mintRequests, ["Bearer " + token, "Bearer " + token]);
		assert.deepEqual(submitted, ["Browser privacy", "Browser extension APIs"].map((suggestedTopic, i) => ({
			authorization: "Bearer " + (i ? reportToken : token), method: "POST",
			body: { url: guide.url, topic: "Extension permissions", suggestedTopic },
		})));
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor();
		assert(await waitFor(() => row.locator(".browse-title-link").evaluate((button) => button.getRootNode().activeElement === button)));

		await page.locator("#app-show-sidebar").click();
		await rail(page, "collection").click();
		await list.locator(".browse-row").filter({ hasText: privateVariant.title }).click({ button: "right" });
		await menu.waitFor();
		assert.equal(await menu.getByRole("menuitem", { name: "Report incorrect topic…" }).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("the row menu offers topic reporting to signed-out readers and links to Account settings", async () => {
	const app = await launchTopics();
	try {
		const { page, context } = app;
		page.setDefaultTimeout(5000);
		const requests = [];
		await context.route(topicReportURL, async (route) => {
			requests.push(route.request().method());
			await route.abort();
		});
		await page.goto("https://backchnnl.app/");
		const row = page.locator("#app-list-body .browse-row").filter({ hasText: guide.title });
		await row.click({ button: "right" });
		await page.getByRole("menuitem", { name: "Report incorrect topic…" }).click();
		const dialog = page.getByRole("dialog", { name: "Report incorrect topic" });
		await dialog.getByRole("button", { name: "Sign in", exact: true }).click();
		await dialog.waitFor({ state: "hidden" });
		await page.getByRole("dialog", { name: "Settings" }).waitFor();
		assert.equal(await page.locator("#app-settings-modal").getAttribute("data-section"), "account");
		assert.deepEqual(requests, []);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("universal search opens multi-link topics and opens single links directly", async () => {
	const app = await launchTopics({
		stored: { "HNewhere:queue": [{ ...report, key: catalog.pages[1].key, addedAt: now * 1000 }] },
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const reportLink = list.getByRole("link", { name: report.title, exact: true });
		await reportLink.waitFor();
		await page.getByRole("tab", { name: "By link", exact: true, selected: true }).waitFor();
		const destination = [
			["Front Pages", "2 links", "Front Pages"],
			["Collection", "1 link", "Collection"],
			["Queue", "1 link", "Queue"],
		];
		for (const [scope, count, title] of destination) {
			await page.locator("#app-rail-search").click();
			const search = page.locator("#app-search-input");
			await search.waitFor();
			await search.fill("extension perm");
			const result = page.getByRole("button", { name: "Extension permissions " + scope + " · " + count, exact: true });
			await result.locator(".app-topic-icon svg").waitFor();
			await result.click();
			await page.locator("#app-list-title").getByText(title, { exact: true }).waitFor();
			const rowSelector = scope === "Collection" ? ".reader-collection-row" : ".browse-row:not(.reader-collection-row)";
			const article = scope === "Queue" ? report : guide;
			const link = list.locator(rowSelector).getByRole("link", { name: article.title, exact: true });
			await link.waitFor();
			if (scope === "Front Pages") {
				await topicHeading(page).getByText("Extension permissions", { exact: true }).waitFor();
				await page.locator("#app-article-body .app-topic-article").waitFor();
			} else {
				await page.locator("#app-list-topic").waitFor({ state: "hidden" });
				const openedURL = await link.getAttribute("href");
				const original = page.locator("#app-article-open");
				assert(await waitFor(async () => await original.getAttribute("href") === openedURL),
					scope + " opened " + await original.getAttribute("href") + " instead of " + openedURL);
				assert.equal(await page.locator(".app-topic-article").count(), 0);
			}
			await reportLink.waitFor({ state: scope === "Collection" ? "detached" : "visible" });
			const topics = page.getByRole("tab", { name: "By topic", exact: true });
			if (scope === "Front Pages") assert.equal(await topics.getAttribute("aria-selected"), "false");
			else assert.equal(await topics.count(), 0);
			assert.equal(await page.locator("#app-search-page").isVisible(), false);
		}
		expectTopicRequests(app, [catalogURL, topicArticleURL("topic:permissions")]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("universal search can find a local Collection topic with the public index unavailable", async () => {
	const bookmarks = [
		{ title: "Ceramic glazes for beginners", url: "https://pottery.example/clay/a", key: "pottery.example/clay/a", addedAt: now * 1000 },
		{ title: "Firing ceramic glazes without defects", url: "https://studio.example/firing/b", key: "studio.example/firing/b", addedAt: now * 1000 },
	];
	const app = await launchTopics({ status: 503, stored: { "HNewhere:collected": bookmarks } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.locator("#app-rail-search").click();
		await page.locator("#app-search-input").fill("ceramic glazes");
		const result = page.getByRole("button", { name: "Ceramic Glazes Collection · 2 links", exact: true });
		await result.waitFor();
		const privateHosts = bookmarks.map(({ url }) => new URL(url).hostname);
		assert.deepEqual(requestsContaining(app, privateHosts), []);
		expectTopicRequests(app, [catalogURL]);
		await result.click();
		await topicHeading(page).getByText("Ceramic Glazes", { exact: true }).waitFor();
		await page.locator("#app-article-body .app-topic-article").waitFor();
		for (const { title } of bookmarks) {
			await page.locator("#app-list-body").getByRole("link", { name: title, exact: true }).waitFor();
		}
		expectTopicRequests(app, [catalogURL]);
		for (const { url, method, anonymous, hasBody } of requestsContaining(app, privateHosts)) {
			assert(bookmarks.some((bookmark) => bookmark.url === url), url);
			assert.deepEqual([method, anonymous, hasBody], ["GET", true, undefined]);
		}
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("the upgraded index refreshes an older cache and keeps its groups when offline", async () => {
	const app = await launchTopics({ status: 503, stored: { [catalogKey]: { fetchedAt: Date.now(), data: catalog } } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		assert(await waitFor(() => app.requests.some(({ url }) => url === catalogURL)));
		await topic(list, "Extension permissions").waitFor();
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("offline Collection regroups stale automatic assignments while preserving reviewed links and discussion counts", async () => {
	const links = [
		["Selene reaches Ceres orbit", "https://orbit.example/31"],
		["Selene enters orbit around Ceres", "https://space.example/32"],
		["Selene enters Ceres orbit for its science survey", "https://mission.example/33"],
		["Oral histories from the library", "https://shelves.example/34"],
		["An interview with the archivist", "https://library.example/35"],
	];
	const story = { id: "story:stale-access", kind: "story", label: "Access to this page has been denied" };
	const coverage = { id: "coverage:stale-host", kind: "coverage", label: "reuters.com" };
	const curated = { id: "story:editorial", kind: "story", label: "Access Denied", curated: true };
	const pages = links.map(([, url], i) => ({
		key: new URL(url).host + new URL(url).pathname, topicIds: i < 3 ? [story.id, coverage.id] : [curated.id],
		reviewed: i >= 2, posts: i === 0 ? [["hn:9840", 12]] : i === 1 ? [["lemmy:9841", 31]] : [],
	}));
	await withBookmarkTopics(links, async (list, app) => {
		const group = list.locator('.app-topic-row[data-shared-topic^="reader-story:"]');
		assert.equal(await group.count(), 1, (await list.locator(".app-topic-name").allTextContents()).join(", "));
		await group.getByText("43 comments", { exact: true }).waitFor();
		const editorial = list.locator('[data-shared-topic="story:editorial"]');
		await editorial.getByText("Access Denied", { exact: true }).waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 2);
		await expectTopicMembers(list, group, links.slice(0, 2).map(([title]) => title));
		await expectTopicMembers(list, editorial, links.slice(3).map(([title]) => title));
		assert(app.requests.some(({ url }) => url === catalogURL), "The old cache revision prompts an index refresh");
	}, { stored: {
		[catalogKey]: { revision: 11, fetchedAt: Date.now(), data: { ...catalog, topics: [story, coverage, curated], pages } },
	} });
});

test("recovering the shared index keeps the current topic open and restores focus to its new row", async () => {
	const article = { ...guide, title: "Browser adds hardware passkeys for account sign-in", points: 30, by: "fixture" };
	const other = { ...unrelated, title: "Browser adds hardware passkeys for account sign-in this week", points: 30, by: "fixture" };
	const published = { id: "story:browser-passkeys", label: article.title, kind: "story" };
	const fixture = { ...catalog, topics: [published], pages: [
		{ ...catalog.pages[0], topicIds: [published.id] },
		{ key: "plain.example.org/post/262", topicIds: [published.id] },
	] };
	let catalogCalls = 0;
	const app = await launchApp({
		settings: { sources: { hn: true }, frontPageMode: "sources", sourceRefreshMinutes: 0, updateCheck: false },
		values: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories: [article, other] } },
		responses: [
			{ match: (url) => url === catalogURL && ++catalogCalls === 1, status: 503 },
			{ match: (url) => url === catalogURL, json: fixture },
			{ match: (url) => url === "https://news.ycombinator.com/news",
				headers: "content-type: text/html", text: frontPageHTML([article, other]) },
		],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const list = page.locator("#app-list-body");
		const group = topic(list, published.label);
		assert.match(await group.getAttribute("data-shared-topic"), /^reader-story:/);
		await group.click();
		await topicSources(page).getByRole("link", { name: article.title, exact: true }).waitFor();
		await page.evaluate(() => {
			const now = Date.now;
			Date.now = () => now() + 61_000;
		});
		await page.locator("#app-list-sync").evaluate((button) => button.onclick());
		await topicSources(page).getByRole("link", { name: article.title, exact: true }).waitFor();
		await page.keyboard.press("Escape");
		assert.equal(await group.getAttribute("data-shared-topic"), published.id);
		assert(await waitFor(() => group.evaluate((node) => node.getRootNode().activeElement === node)));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("mark all as read in a topic marks the current group", async () => {
	const app = await launchTopics({ stored: frontPageWithUnrelated });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await expectLinkTitles(list, [guide.title, report.title, unrelated.title]);
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const group = topic(list, "Extension permissions");
		await group.waitFor();
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await openTopicLinkManagement(group);
		await expectLinkTitles(list, [guide.title, report.title]);
		await page.getByRole("button", { name: "Mark all as read" }).click();
		assert(await waitFor(() => ["hn:9360", "lemmy:9361"].every((id) => Number(app.store.get("HNewhere:seen_comments")?.[id]) > 0)));
		assert.equal(app.store.get("HNewhere:seen_comments")?.["hn:9362"], undefined);
		await loadHiddenLinks(page).waitFor();
		await page.getByRole("button", { name: "Back to topics" }).click();
		await expectLinkTitles(list, [unrelated.title]);
		assert.equal(await page.getByRole("tablist", { name: "Link view", exact: true }).count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("clearing read Queue entries in a topic keeps the other queued links", async () => {
	const queue = [guide, report, unrelated].map((entry) => ({
		...entry, addedAt: now * 1000, readAt: now * 1000,
		key: new URL(entry.url).hostname + new URL(entry.url).pathname + new URL(entry.url).search,
	}));
	const app = await launchTopics({ stored: { "HNewhere:queue": queue } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "queue").click();
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: guide.title }).waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await openTopicLinkManagement(topic(list, "Extension permissions"));
		await list.getByRole("link", { name: guide.title, exact: true }).waitFor();
		await list.getByRole("button", { name: "clear read" }).click();
		assert(await waitFor(() => app.store.get("HNewhere:queue")?.length === 1));
		assert.deepEqual(app.store.get("HNewhere:queue").map(({ url }) => url), [unrelated.url]);
		await list.getByRole("link", { name: unrelated.title, exact: true }).waitFor();
	} finally {
		await app.browser.close();
	}
});

test("mark-read stays scoped while a topic list is still visible during navigation", async () => {
	const app = await launchTopics({ stored: frontPageWithUnrelated });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		const link = list.getByRole("link", { name: guide.title });
		await link.waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await openTopicLinkManagement(topic(list, "Extension permissions"));
		await link.waitFor();
		const stillShowingTopic = await page.getByRole("button", { name: "Back to topics" }).evaluate((button) => {
			const shadow = button.getRootNode();
			button.click();
			const stillShowingTopic = shadow.getElementById("app-list-body").hasAttribute("data-topic-rows");
			shadow.getElementById("app-mark-read").click();
			return stillShowingTopic;
		});
		assert.equal(stillShowingTopic, true);
		assert(await waitFor(() => ["hn:9360", "lemmy:9361"].every((id) => Number(app.store.get("HNewhere:seen_comments")?.[id]) > 0)));
		assert.equal(app.store.get("HNewhere:seen_comments")?.["hn:9362"], undefined);
	} finally {
		await app.browser.close();
	}
});

test("an empty source on a phone leaves the other filter chips tappable", async () => {
	const app = await launchTopics({
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		stored: {
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": {
				timestamp: now * 1000, stories: [],
			},
		},
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		const pick = async (view) => {
			await page.locator("#app-show-sidebar").tap();
			await page.locator(`#app-rail-sources [data-app-view="${view}"]`).tap();
		};
		await pick("source:lemmy");
		const list = page.locator("#app-list-body");
		await list.locator(".browse-empty").waitFor();
		await pick("source:hn");
		await list.getByRole("link", { name: guide.title }).waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).waitFor({ state: "hidden", timeout: 5000 });
		await list.getByRole("link", { name: guide.title, exact: true }).tap();
		await page.locator('#app[data-stage="article"]').waitFor();
	} finally {
		await app.browser.close();
	}
});

test("Topics can use the same public index when the custom domain is unreachable", async () => {
	const app = await launchTopics({
		responses: [
			{ match: (url) => url === catalogURL, status: 0 },
			{ match: (url) => url === fallbackCatalogURL, json: catalog },
		],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await topic(page.locator("#app-list-body"), "Extension permissions").waitFor();
		expectTopicRequests(app, [catalogURL, fallbackCatalogURL]);
	} finally {
		await app.browser.close();
	}
});

test("Collection finds subjects in unindexed bookmark titles and URL paths without sending the bookmarks", async () => {
	const bookmarks = [
		{ url: "https://guides.example/saving-pages", title: "Preserving Offline Web Archives" },
		{ url: "https://tools.example/offline-web-archives.html", title: "Saved page" },
		{ url: "https://news.example/study", title: "Clinical trials for a new treatment" },
		{ url: "https://bookmarks.example/719", title: "Lucky find" },
	];
	const app = await launchTopics({
		status: 503,
		stored: {
			"HNewhere:collected": bookmarks.map(({ url, title }) => ({
				key: new URL(url).host + new URL(url).pathname, url, title, addedAt: now * 1000,
			})),
		},
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "collection").click();
		const list = page.locator("#app-list-body");
		await expectLinkTitles(list, bookmarks.map(({ title }) => title));
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const archives = topic(list, "Offline Web Archives");
		await archives.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		await expectTopicPhoto(archives, /library shelves/i);
		assert.equal(await list.locator(".app-topic-row").count(), 1);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await archives.click();
		await topicSources(page).getByRole("link", { name: bookmarks[0].title }).waitFor();
		assert.deepEqual(new Set(await topicSources(page).locator(".app-topic-source-title").allTextContents()), new Set([
			bookmarks[0].title, bookmarks[1].title,
		]));
		expectTopicRequests(app, [catalogURL]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Collection matches a saved headline to the exact public topic before aliases", async () => {
	const additional = { url: "https://library.example/browser-privacy-guide", title: "A practical Browser Privacy guide" };
	const alias = { id: "topic:archive", label: "Archive management", kind: "topic", aliases: ["Browser privacy"] };
	const fixture = { ...catalog, topics: [...catalog.topics, alias], pages: [
		catalog.pages[0], { ...catalog.pages[1], topicIds: [...catalog.pages[1].topicIds, alias.id] },
	] };
	const app = await launchTopics({
		stored: {
			"HNewhere:collected": [imported, additional].map(({ url, title }) => ({
				key: new URL(url).host + new URL(url).pathname + new URL(url).search, url, title, addedAt: now * 1000, previewOnOpen: true,
			})),
		},
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "collection").click();
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: additional.title }).waitFor();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const privacy = topic(list, "Browser privacy");
		await privacy.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		assert.equal(await privacy.count(), 1);
		await privacy.click();
		await topicSources(page).getByRole("link", { name: additional.title }).waitFor();
		assert.deepEqual(new Set(await topicSources(page).locator(".app-topic-source-title").allTextContents()), new Set([imported.title, additional.title]));
		expectTopicRequests(app, [catalogURL, topicArticleURL("topic:privacy")]);
		assert.deepEqual(requestsContaining(app, [new URL(additional.url).hostname, "utm_source=bookmark-export"]), []);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Collection groups different wording with cached page metadata and specific subject cues", async () => {
	const bookmarks = [
		{ url: "https://guides.example/posts/762", title: "The easiest way to sign in" },
		{ url: "https://identity.example/articles/891", title: "Passwordless login from a hardware key" },
		{ url: "https://cities.example/articles/829", title: "Reconnecting neighborhoods" },
		{ url: "https://civic.example/category/urban-planning/404", title: "A closer look at this proposal" },
		{ url: "https://bookmarks.example/719", title: "Lucky find" },
	].map((entry) => ({ ...entry, key: new URL(entry.url).host + new URL(entry.url).pathname, addedAt: now * 1000 }));
	const app = await launchTopics({
		status: 503,
		slowGets: { key: "HNewhere:queue", armed: true, afterRead: true, delays: [2600, 2600, 2600, 2600] },
		stored: {
			"HNewhere:collected": bookmarks,
			"HNewhere:looks": {
				[bookmarks[0].key]: { description: "Configure passkeys for a safer account login.", at: now * 1000 },
				[bookmarks[2].key]: { section: "Urban planning", at: now * 1000 },
			},
		},
	});
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const collection = rail(page, "collection").and(page.locator(":enabled"));
		await collection.waitFor();
		assert.equal(await rail(page, "queue").isVisible(), true, "the saved Queue is visible before Collection can be clicked");
		await collection.click();
		const list = page.locator("#app-list-body");
		await expectLinkTitles(list, bookmarks.map(({ title }) => title));
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const authentication = topic(list, "Authentication");
		await authentication.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor({ timeout: 5000 });
		const urbanPlanning = topic(list, /Urban planning/i);
		await urbanPlanning.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 2);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await expectTopicMembers(list, authentication, bookmarks.slice(0, 2).map(({ title }) => title));
		await expectTopicMembers(list, urbanPlanning, bookmarks.slice(2, 4).map(({ title }) => title));
		expectTopicRequests(app, [catalogURL]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("unrelated links outside the public index retain specific titles across views", async () => {
	const app = await launchTopics({ status: 503, stored: { "HNewhere:app_browse_topics": true } });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		const list = page.locator("#app-list-body");
		const guideLink = list.getByRole("link", { name: guide.title, exact: true });
		const reportLink = list.getByRole("link", { name: report.title, exact: true });
		await guideLink.waitFor();
		await reportLink.waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		await rail(page, "source:hn").click();
		await reportLink.waitFor({ state: "hidden" });
		await guideLink.waitFor();
		await rail(page, "queue").click();
		await guideLink.waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Unread groups closely matching headlines from different publishers without the shared index", async () => {
	const first = { ...guide, title: "Northern observatory captures first images of distant ringed planet" };
	const second = { ...report, title: first.title + " tonight" };
	const other = { ...guide, id: 9380, url: "https://other.example/76", title: "Northern observatory closes to visitors for winter repairs" };
	const feed = (stories) => ({ timestamp: now * 1000, stories: stories.map((story) => ({ ...story, topic: "technology" })) });
	const app = await launchTopics({
		status: 503,
		stored: {
			"HNewhere:frontpage_feed:technology/hn/front/": feed([first, other]),
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": feed([second]),
		},
	});
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await expectLinkTitles(list, [first.title, second.title, other.title]);
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const coverage = topic(list, first.title);
		await coverage.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor({ timeout: 5000 });
		await expectTopicMembers(list, coverage, [first.title, second.title]);
		assert.equal(await list.locator(".app-topic-row").count(), 1);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Front Pages and saved lists reserve topic cards for shared coverage and keep incidental phrases as links", async () => {
	const titles = [
		"Harbor authority reopens Tidewater Bridge after safety inspection",
		"Tidewater Bridge reopens after safety inspection by harbor authority",
		"El observatorio Mirador descubre un anillo alrededor de Neptuno",
		"Un anillo alrededor de Neptuno descubierto por el observatorio Mirador",
		"An irrigation district measures the water used by data centers",
		"An illustrator sketches the façades of abandoned data centers",
		"Québec revises the timetable for retiring fossil fuels",
		"A ceramics workshop catalogs pigments derived from fossil fuels",
		"Las reservas de la costa reciben una nueva especie",
		"Una biblioteca reconstruye la historia de la cerámica",
		"Ce lundi les libraires ouvrent une annexe",
		"Le musée annonce ce lundi sa collection textile",
		"Um satélite percorre o litoral enquanto isso muda a cartografia",
		"A orquestra ensaia enquanto isso agrada ao público",
		"Thieves deploy ransomware against municipal utilities",
		"A photojournalist examines the human cost of online surveillance",
		"Building community gardens after the floods in Seville",
		"Removing community gardens for a new railway in Hamburg",
	];
	const rows = titles.map((title, i) => ({ ...guide, id: 10010 + i, title, topic: "technology",
		url: "https://publisher" + i + ".example/news/" + i, descendants: i + 1 }));
	const app = await launchTopics({ status: 503, stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:app_unread_filters": { "source:hn": false },
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: rows },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		"HNewhere:collected": rows.map((row) => ({ ...row, key: row.url.slice(8), addedAt: now * 1000 })),
		"HNewhere:queue": rows.map((row) => ({ ...row, key: row.url.slice(8), addedAt: now * 1000 })),
	} });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		for (const view of ["all", "source:hn", "queue", "collection"]) {
			const [previous] = await list.locator(".app-topic-row").elementHandles();
			await rail(page, view).click();
			if (previous) await previous.waitForElementState("hidden");
			await page.getByRole("tab", { name: "By link", exact: true }).click();
			await expectLinkTitles(list, titles);
			await page.getByRole("tab", { name: "By topic", exact: true }).click();
			await list.locator(".app-topic-row").first().waitFor({ timeout: 5000 });
			const labels = await list.locator(".app-topic-name").allTextContents();
			assert.equal(labels.length, 2, view + " " + labels.join(", "));
			assert.equal(await list.locator(".browse-title-link").count(), 0, view);
			for (const members of [titles.slice(0, 2), titles.slice(2, 4)]) {
				const label = labels.find((label) => members.includes(label));
				assert(label, view + " " + members.join(", "));
				await expectTopicMembers(list, topic(list, label), members);
			}
		}
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("a published person's name stays available as a filter when the stories describe different events", async () => {
	const person = { id: "topic:mira-vale", kind: "topic", label: "Mira Vale" };
	const rows = [
		{ ...guide, title: "Sculptor Mira Vale donates early prints to a local library", topic: "technology" },
		{ ...report, title: "A chess coach interviews Mira Vale about her tournament debut", topic: "technology" },
	];
	const fixture = { ...catalog, topics: [person], pages: catalog.pages.map((entry) => ({ ...entry, topicIds: [person.id] })) };
	const app = await launchTopics({ stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [rows[0]] },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [rows[1]] },
	}, responses: [{ match: (url) => url === catalogURL, json: fixture }] });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		const list = page.locator("#app-list-body");
		await list.locator(".app-topic-row, .browse-title-link").first().waitFor();
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), []);
		assert.deepEqual(new Set(await list.locator(".browse-title-link").allTextContents()), new Set(rows.map((row) => row.title)));
		assert.equal(await page.getByRole("tab", { name: "By topic", exact: true }).isVisible(), false);
		const settings = await openTopicFilters(page);
		await settings.getByRole("button", {name:"Add filter"}).click();
		await settings.getByRole("searchbox", { name: "Topic or URL" }).fill(person.label);
		await settings.getByRole("button", { name: "Hide " + person.label, exact: true }).waitFor();
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Front Pages assigns overlapping published coverage to one visible card per link", async () => {
	const titles = [
		"City council votes to repair the north bridge",
		"Town approves funding for north bridge repairs",
		"Bridge budget clears final council vote",
		"North bridge traffic is rerouted while repairs proceed",
		"Transit agency publishes bridge closure detours",
	];
	const rows = titles.map((title, i) => ({ ...guide, id: 10110 + i, title, topic: "technology",
		url: "https://publisher" + i + ".example/dispatch/" + i, descendants: i + 1 }));
	const definitions = [0, 3].map((i) => ({ id: "story:bridge-" + i, kind: "story", label: titles[i] }));
	const fixture = { ...catalog, topics: definitions, pages: rows.map(({ url }, i) => ({
		key: url.slice(8), topicIds: definitions.filter((_, n) => n ? i >= 2 : i <= 2).map(({ id }) => id),
	})) };
	const extra = { url: "https://transit.example/closure-map", title: "Map of temporary bridge detours", posts: [] };
	fixture.pages.push({ key: extra.url.slice(8), topicIds: [definitions[1].id] });
	const app = await launchTopics({ stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: rows },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
	}, responses: [{ match: (url) => url === catalogURL, json: fixture }, coverageResponse(definitions[1].id, { json: {
		version: 1, topic: definitions[1], links: [...rows.slice(2).map(({ title, url }) => ({ title, url, posts: [] })), extra],
	} })] });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		await showAllFrontPages(page);
		const list = page.locator("#app-list-body");
		await topic(list, titles[0]).waitFor();
		assert.equal(await list.locator(".app-topic-row").count(), 2);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		const members = [titles.slice(0, 3), titles.slice(3)];
		for (const [i, group] of definitions.entries()) {
			const card = list.locator(`[data-shared-topic="${group.id}"]`).filter({ hasText: group.label });
			await card.click();
			await expectSourceTitles(page, members[i]);
			if (group === definitions[1]) {
				await loadHiddenLinks(page).click();
				await topicSources(page).getByRole("link", { name: extra.title, exact: true }).waitFor();
				await expectSourceTitles(page, [...members[i], extra.title]);
			}
			await page.keyboard.press("Escape");
		}
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await expectLinkTitles(list, titles);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Topics put separate developments under specific headlines with or without a legacy subject bucket", async () => {
	const rows = [
		["Iran war escalates after renewed air strikes", 50],
		["Airstrikes intensify as Iran war enters a new phase", 26],
		["Iran blocks the Strait of Hormuz to commercial shipping", 20],
		["Strait of Hormuz blockade halts commercial shipping", 17],
		["Iran posts national football fixtures for spring", 2],
		["Reports: Hackers breach FBI National Crime Information Center database", 67],
		["FBI National Crime Information Center database compromised in reported breach", 48],
	].map(([title, descendants], index) => ({
		...guide, title, descendants, id: 9800 + index, url: "https://publisher" + index + ".example.org/coverage", topic: "technology",
	}));
	const subject = { id: "topic:iran", kind: "topic", label: "Iran" };
	const seeded = {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: rows },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
	};
	for (const published of [false, true]) {
		const fixture = { ...catalog, topics: published ? [subject] : [], pages: published ? rows.slice(0, 5)
			.map(({ url }) => ({ key: new URL(url).host + new URL(url).pathname, topicIds: [subject.id] })) : [] };
		const app = await launchTopics({ stored: seeded, responses: [{ match: (url) => url === catalogURL, json: fixture }] });
		try {
			const { page } = app;
			await page.goto("https://backchnnl.app/");
			await showAllFrontPages(page);
			const list = page.locator("#app-list-body");
			const expected = [[0, 1, 76], [3, 2, 37], [5, 6, 115]];
			for (const [lead, other, count] of expected) {
				const card = topic(list, rows[lead].title);
				await card.getByText(count + " comments", { exact: true }).waitFor({ timeout: 5000 });
				assert.equal(await list.locator(".app-topic-row").count(), 3);
				await card.click();
				await topicHeading(page).getByText(rows[lead].title, { exact: true }).waitFor();
				await expectSourceTitles(page, [rows[lead].title, rows[other].title]);
			}
			await list.locator(".app-topic-row").first().waitFor();
			assert.equal(await list.getByText("Iran", { exact: true }).count(), 0);
			assert.equal(await list.locator(".browse-title-link").count(), 0);
			await page.getByRole("tab", { name: "By link", exact: true }).click();
			await expectLinkTitles(list, rows.map(({ title }) => title));
			assert.deepEqual(app.errors, []);
		} finally {
			await app.browser.close();
		}
	}
});

test("a local story headline retains reported uncertainty when another member states the event as fact", async () => {
	const certain = { ...guide, title: "Northbridge national crime database hacked", topic: "technology" };
	const qualified = { ...report, title: "Northbridge national crime database reportedly hacked", topic: "technology" };
	const app = await launchTopics({ status: 503, stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [certain] },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [qualified] },
	} });
	try {
		await app.page.goto("https://backchnnl.app/");
		const list = app.page.locator("#app-list-body");
		await list.locator(".app-topic-name").first().waitFor({ timeout: 5000 });
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [qualified.title]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Topics gives a shared change of status one headline across differently worded reports", async () => {
	const titles = [
		"The U.S. has officially lost its measles elimination status",
		"US loses measles elimination status: what it means for the world",
		"The United States lost its measles elimination status",
		"Measles is no longer considered eliminated in the US and Mexico",
		"Canada has lost its measles elimination status",
		"The US could lose its measles elimination status",
		"The US regains its measles elimination status",
		"The US loses its rubella elimination status",
		"The U.S. hasn't lost its measles elimination status",
		"Has the U.S. lost its measles elimination status?",
	];
	const rows = titles.map((title, i) => ({
		...guide, title, id: 9950 + i, url: "https://publisher" + i + ".example/story", topic: "technology", descendants: i + 1,
	}));
	const app = await launchTopics({ status: 503, stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: rows },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
	} });
	try {
		await app.page.goto("https://backchnnl.app/");
		const list = app.page.locator("#app-list-body");
		await list.locator(".app-topic-row").first().waitFor();
		const headings = await list.locator(".app-topic-name").allTextContents();
		assert.equal(headings.length, 1, headings.join(", "));
		assert(titles.slice(0, 3).some((title) => title === headings[0]), headings[0]);
		await list.getByText("10 comments", { exact: true }).waitFor();
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await expectTopicMembers(list, list.locator(".app-topic-row"), titles.slice(0, 4));
		await app.page.getByRole("tab", { name: "By link", exact: true }).click();
		await expectLinkTitles(list, titles);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Unread keeps standalone links in their original rows with an empty shared index", async () => {
	const stories = [
		{ ...guide, title: "Language models can revise their own weights" },
		{ ...guide, id: 9370, url: "https://example.com/p/12", title: "The generational garbage collector" },
		{ ...guide, id: 9371, url: "https://example.org/p/59", title: "Has anyone seen this?" },
		{ ...guide, id: 9374, url: "https://example.net/p/86", title: "Show HN: A faster way to turn audio into MIDI" },
		{ ...guide, id: 9375, url: "https://example.net/p/92", title: "Show HN: Deterministic search for OpenStreetMap data" },
	];
	const football = { ...report, source: "reddit", id: "topic931", title: "Starter released after roster change", site: "r/fantasyfootball" };
	const app = await launchApp({
		sharedStore: true,
		settings: { sources: { hn: true, reddit: true }, frontPageMode: "sources", sourceRefreshMinutes: 0, updateCheck: false },
		values: {
			"HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories },
			"HNewhere:frontpage_feed:/reddit/front/": { timestamp: now * 1000, stories: [football] },
		},
		responses: [{ match: (url) => url === catalogURL, status: 503 }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		await list.getByRole("link", { name: football.title }).waitFor();
		assert(await waitFor(async () => {
			const linkThumb = await list.locator(".browse-thumb-wrap").first().boundingBox();
			return linkThumb?.width === 60 && linkThumb.height === 60;
		}));
		for (const { title } of stories) {
			await list.locator(".browse-row").getByRole("link", { name: title, exact: true }).waitFor();
		}
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("feed tags, communities, and preview descriptions reach the topic classifier", async () => {
	const releases = [{ short_id: "fg931", url: "https://example.com/p/23", title: "Version 0.6.0", tags: ["compilers"], created_at: new Date().toISOString(), score: 10 }];
	const posts = [{ post: { id: 9373, url: "https://example.org/p/34", name: "A visitor this morning", published: new Date().toISOString() }, community: { name: "birding" }, counts: { score: 15 } }];
	const links = [{ url: "https://example.net/p/46", title: "A glimpse of the future", description: "Marine researchers studied reef bleaching near the coast.", history: [{ accounts: "5", day: String(now), uses: "12" }] }];
	const app = await launchApp({
		sharedStore: true,
		settings: { sources: { hn: false, lobsters: true, lemmy: true, mastodon: true }, frontPageMode: "sources", updateCheck: false },
		values: { "HNewhere:app_browse_topics": true },
		responses: [
			{ match: (url) => url === catalogURL, status: 503 },
			{ match: (url) => url === "https://lobste.rs/hottest.json", json: releases },
			{ match: (url) => url.startsWith("https://lemmy.world/api/v3/post/list"), json: { posts } },
			{ match: (url) => url.startsWith("https://mastodon.social/api/v1/trends/links"), json: links },
		],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		const list = page.locator("#app-list-body");
		for (const title of [releases[0].title, posts[0].post.name, links[0].title]) {
			await list.getByRole("link", { name: title, exact: true }).waitFor();
		}
		const mastodonLink = list.locator(".browse-row").filter({ hasText: links[0].title });
		assert.equal(await mastodonLink.getByText(/12\+? comments/).count(), 0);
		assert.equal(await list.locator(".app-topic-row").count(), 0);
		const settings = await openTopicFilters(page);
		await settings.getByRole("button", {name:"Add filter"}).click();
		const search = settings.getByRole("searchbox", { name: "Topic or URL" });
		for (const label of ["Programming", "Animals", "Environment"]) {
			await search.fill(label);
			await settings.getByRole("button", { name: "Hide " + label, exact: true }).waitFor();
		}
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Collection groups corroborated subjects and keeps unrelated repeated words as separate links", async () => {
	const bookmarks = [
		{ title: "Repairing magnetic latches after a humid summer", url: "https://home.example/entry/271" },
		{ title: "The latch inside my cabinet stopped holding the magnetic plate", url: "https://repairs.example/entry/328" },
		{ title: "The magnetic personality effect", url: "https://thoughts.example/entry/371" },
		{ title: "Project README", url: "https://github.com/acme/magpie" },
		{ title: "Tracking issue", url: "https://github.com/acme/magpie/issues/27" },
		{ title: "Auditors ask suppliers to disclose costs from government travel", url: "https://audit.example/audits/401" },
		{ title: "Hospitals must disclose infection numbers in government filings", url: "https://health.example/filings/423" },
	].map((entry) => ({ ...entry, key: new URL(entry.url).host + new URL(entry.url).pathname, addedAt: now * 1000 }));
	const app = await launchTopics({ status: 503, stored: {
		"HNewhere:collected": bookmarks,
		"HNewhere:looks": { [bookmarks[1].key]: { description: "Reattaching magnetic latches to cabinet doors.", at: now * 1000 } },
	} });
	try {
		const { page } = app;
		await page.goto("https://backchnnl.app/");
		await rail(page, "collection").click();
		const list = page.locator("#app-list-body");
		await expectLinkTitles(list, bookmarks.map(({ title }) => title));
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const latches = topic(list, /Latch/);
		await latches.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor({ timeout: 5000 });
		const project = topic(list, "acme/magpie");
		await project.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		assert.equal(await topic(list, "Disclose · Government").count(), 0);
		assert.equal(await list.locator(".app-topic-row").count(), 2);
		assert.equal(await list.locator(".browse-title-link").count(), 0);
		await expectTopicMembers(list, latches, bookmarks.slice(0, 2).map(({ title }) => title));
		await expectTopicMembers(list, project, bookmarks.slice(3, 5).map(({ title }) => title));
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

async function withBookmarkTopics(links, check, { responses = [], prepare, stored = {}, grouped = true, byLink = links } = {}) {
	const bookmarks = links.map(([title, url]) => ({
		title, url, key: new URL(url).host + new URL(url).pathname, addedAt: now * 1000, previewOnOpen: true,
	}));
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, status: 503 }, ...responses], stored: {
		"HNewhere:collected": bookmarks, ...stored,
	} });
	try {
		await prepare?.(app);
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await rail(page, "collection").click();
		const list = page.locator("#app-list-body");
		const rows = list.locator(".reader-collection-row .browse-title-link");
		await rows.nth(bookmarks.length - 1).waitFor();
		const visible = await rows.evaluateAll((nodes) => nodes.map((node) => [node.textContent, node.href]));
		assert.deepEqual(visible.sort(), [...byLink].sort());
		if (grouped) {
			await page.getByRole("tab", { name: "By topic", exact: true }).click();
			await list.locator(".app-topic-row").first().waitFor();
			assert.equal(await list.locator(".browse-title-link").count(), 0);
		}
		await check(list, app);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
}

test("Collection names a shared development from the member headlines and excludes the earlier milestone", async () => {
	const links = [
		["Spacecraft reaches Mercury on second-ever mission to enter its orbit", "https://www.theguardian.com/science/2026/nov/20/spacecraft-mercury-second-ever-mission-orbit-bepicolombo"],
		["BepiColombo finally reaches Mercury after eight-year odyssey", "https://www.nature.com/articles/d41586-026-03803-8"],
		["BepiColombo entering orbit around Mercury", "https://www.esa.int/media/about-us/directorates/science/bepicolombo-entering-orbit-around-mercury"],
		["BepiColombo begins Mercury arrival with MTM separation success", "https://www.esa.int/ga/articles/about-us/directorates/operations/bepicolombo-begins-mercury-arrival-with-mtm-separation-success"],
	];
	await withBookmarkTopics(links, async (list, app) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), ["BepiColombo entering orbit around Mercury"]);
		const photo = list.locator(".app-topic-row img[data-loaded]");
		await photo.waitFor();
		assert.equal(await photo.getAttribute("src"), topicPhoto);
		assert.match(await photo.getAttribute("title"), /BepiColombo.*Example author/);
		await list.locator(".app-topic-row").click();
		await topicSources(list.page()).getByRole("link", { name: links[0][0], exact: true }).waitFor();
		assert.deepEqual(new Set(await topicSources(list.page()).locator(".app-topic-source-title").allTextContents()), new Set(links.slice(0, 3).map(([title]) => title)));
		const queries = app.requests.filter(({ url }) => new URL(url).hostname === "en.wikipedia.org")
			.flatMap(({ url }) => (new URL(url).searchParams.get("titles") || new URL(url).searchParams.get("gsrsearch")).split("|"));
		assert(queries.includes("BepiColombo"));
		assert(queries.every((query) => /^(?:BepiColombo|Mercury)$/i.test(query)));
		assert.equal(app.requests.some(({ url }) => links.some(([, bookmark]) => decodeURIComponent(url).includes(bookmark))), false);
	}, {
		prepare: ({ context }) => context.route(topicPhoto, (route) => route.fulfill({ contentType: "image/png", body: previewPNG })),
		responses: [
			{ match: (url) => new URL(url).hostname === "en.wikipedia.org", json: { query: { pages: [
				{ ns: 0, title: "BepiColombo", pageimage: "Subject.jpg" },
			] } } },
			{ match: (url) => new URL(url).hostname === "commons.wikimedia.org", json: { query: { pages: [
				{ ns: 6, title: "File:Subject.jpg", imagerepository: "local", imageinfo: [{
					thumburl: topicPhoto, descriptionurl: imageCredit, thumbwidth: 240, thumbheight: 180,
					extmetadata: { Artist: { value: "Example author" }, LicenseShortName: { value: "Public domain" } },
				}] },
			] } } },
		],
	});
});

test("Collection groups a shared technique while leaving different actors, milestones and placeholder titles ungrouped", async () => {
	const links = [
		["Vesta reaches Mars after the long voyage", "https://vesta.example/1"],
		["Psyche reaches Mars to study the canyons", "https://psyche.example/2"],
		["Hesper Systems opens its initial public offering", "https://markets.example/3"],
		["Hesper Systems closes its initial public offering", "https://finance.example/4"],
		["Access Denied", "https://denied.example/5"],
		["Access Denied", "https://gated.example/6"],
		["reuters.com", "https://reuters.com/7"],
		["reuters.com", "https://reuters.com/8"],
		["Save What Matters", "https://reader.example/9"],
		["Save What Matters", "https://reader.example/10"],
		["Access to this page has been denied", "https://denied.example/13"],
		["Access to this page has been denied", "https://denied.example/14"],
		["Ananke launches Vela from Florida", "https://launch.example/15"],
		["Ananke launches Corvus from Florida", "https://space.example/16"],
		["Yarrow announces opening of its Toronto exchange", "https://market.example/17"],
		["Yarrow announces closing of its Toronto exchange", "https://ledger.example/18"],
		["Vireo enters Jupiter orbit", "https://archive.example/2014/11/20/vireo-jupiter"],
		["Vireo enters orbit around Jupiter", "https://science.example/2026/nov/20/vireo-enters-orbit"],
		["Firing ceramic glazes without defects", "https://studio.example/11"],
		["Ceramic glazes for beginners", "https://pottery.example/12"],
	];
	await withBookmarkTopics(links, async (list) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), ["Ceramic Glazes"]);
		await expectTopicMembers(list, topic(list, "Ceramic Glazes"), links.slice(-2).map(([title]) => title));
	});
});

test("Collection preserves a descriptive title that begins with an access error phrase", async () => {
	const links = [
		["Access Denied: An oral history of censorship", "https://books.example/19"],
		["Writing an oral history of censorship", "https://essays.example/20"],
	];
	await withBookmarkTopics(links, async (list) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), ["Oral History of Censorship"]);
	});
});

test("Collection can group a shared technique that contains an ordinary action word", async () => {
	const links = [
		["Adapting open source licenses for teaching", "https://lessons.example/21"],
		["Comparing open source licenses across libraries", "https://legal.example/22"],
	];
	await withBookmarkTopics(links, async (list) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), ["Open Source Licenses"]);
	});
});

test("attribution and auxiliary phrases do not make Topics from unrelated saved links", async () => {
	const links = [
		["Wildflowers flourish on fallow farmland, study finds", "https://botany.example/81"],
		["Short naps boost recall, study finds", "https://sleep.example/82"],
		["The turbine has been rebuilt after flooding", "https://engineering.example/83"],
		["An heirloom has been returned to its owner", "https://museum.example/84"],
		["Coastal wetlands are shrinking, according to researchers", "https://coast.example/85"],
		["Heat pumps outlast oil boilers, according to researchers", "https://energy.example/86"],
		["A painter lost her favorite brush at a fair", "https://studio.example/87"],
		["A dog lost her favorite ball on the beach", "https://pets.example/88"],
	];
	await withBookmarkTopics(links, async (list, app) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), []);
		assert.deepEqual(new Set(await list.locator(".browse-title-link").allTextContents()), new Set(links.map(([title]) => title)));
		assert.equal(await app.page.getByRole("tab", { name: "By topic", exact: true }).isVisible(), false);
	}, { grouped: false, stored: { "HNewhere:app_browse_topics": true, [catalogKey]: { fetchedAt: Date.now(), data: {
		...catalog, topics: [{ id: "topic:boilerplate", kind: "topic", label: "Study Finds" }],
		pages: links.slice(0, 2).map(([, url]) => ({ key: new URL(url).host + new URL(url).pathname, topicIds: ["topic:boilerplate"] })),
	} } } });
});

test("private bookmarks group the same accreditation change and keep other decisions separate", async () => {
	const links = [
		["Northbridge Academy has lost its engineering accreditation", "https://college.example/31"],
		["Northbridge Academy loses engineering accreditation", "https://education.example/32"],
		["Westhaven Academy loses engineering accreditation", "https://press.example/33"],
		["Northbridge Academy retains engineering accreditation", "https://archive.example/34"],
		["Northbridge Academy loses its status as a teaching hospital", "https://observer.example/35"],
		["Northbridge Academy loses its status as a music conservatory", "https://arts.example/36"],
	];
	await withBookmarkTopics(links, async (list) => {
		const headings = await list.locator(".app-topic-name").allTextContents();
		assert.equal(headings.length, 1, headings.join(", "));
		assert(links.slice(0, 2).some(([title]) => title === headings[0]), headings[0]);
		await list.locator(".app-topic-row").click();
		await topicSources(list.page()).getByRole("link", { name: links[0][0], exact: true }).waitFor();
		assert.deepEqual(new Set(await topicSources(list.page()).locator(".app-topic-source-title").allTextContents()), new Set(links.slice(0, 2).map(([title]) => title)));
	});
});

test("a published status change and newly imported coverage open as one topic with its existing ID", async () => {
	const links = [
		["US loses its measles elimination status", "https://science.example/41"],
		["The United States lost measles elimination status", "https://medicine.example/42"],
		["The U.S. has officially lost control of measles", "https://press.example/43"],
		["Measles is no longer considered eliminated in the US and Mexico", "https://news.example/44"],
		["The US has lost its measles-free status", "https://reviewed.example/45"],
	];
	const story = { id: "story:public-announcement", kind: "story", label: links[0][0] };
	const pages = links.map(([, url], i) => ({ key: new URL(url).host + new URL(url).pathname,
		topicIds: i < 2 ? [story.id] : [], reviewed: i === 4 }));
	await withBookmarkTopics(links, async (list) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [story.label]);
		const card = list.locator('[data-shared-topic="story:public-announcement"]');
		await card.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		await card.click();
		await topicSources(list.page()).getByRole("link", { name: links[3][0], exact: true }).waitFor();
		assert.deepEqual(new Set(await topicSources(list.page()).locator(".app-topic-source-title").allTextContents()), new Set(links.slice(0, 4).map(([title]) => title)));
	}, { stored: { [catalogKey]: { fetchedAt: Date.now(), data: { ...catalog, topics: [story], pages } } } });
});

test("a status headline covers early reporting and keeps its explanatory follow-up on the original link", async () => {
	const links = [
		["US loses measles elimination status: what it means for the world", "https://science.example/2026/11/17/report"],
		["The U.S. has lost measles elimination status. Here's what that means and who is most at risk.", "https://news.example/2026/11/17/bulletin"],
		["The U.S. just lost its measles elimination status. What now?", "https://health.example/2026/11/17/coverage"],
		["US has lost measles elimination status, global health authorities say", "https://radio.example/2026/11/14/report"],
		["‘I’m heartbroken’: experts dismayed as US loses long-held measles elimination status", "https://paper.example/2026/11/18/reaction"],
		["The U.S. lost its measles elimination status in 1991", "https://archive.example/2026/11/15/retrospective"],
		["The U.S. loses its provisional measles elimination status", "https://archive.example/2026/11/16/provisional"],
	];
	await withBookmarkTopics(links, async (list) => {
		const headings = await list.locator(".app-topic-name").allTextContents();
		assert.equal(headings.length, 1, headings.join(", "));
		assert.match(headings[0], /^(?:The U\.S\. (?:has |just )?lost|US loses) (?:its )?measles elimination status$/);
		await list.locator(".app-topic-meta").getByText(/^\d+ comments?$/).waitFor();
		await list.locator(".app-topic-row").click();
		await topicSources(list.page()).getByRole("link", { name: links[3][0], exact: true }).waitFor();
		assert.deepEqual(new Set(await topicSources(list.page()).locator(".app-topic-source-title").allTextContents()), new Set(links.slice(0, 5).map(([title]) => title)));
	});
});

test("Collection uses meaningful saved discussions and disregards access-page descriptions", async () => {
	const links = [
		["Access Denied", "https://bulletin.example/23"], ["Access Denied", "https://chronicle.example/24"],
		["Access Denied", "https://journal.example/25"], ["Access Denied", "https://weekly.example/26"],
	];
	const discussions = ["Selene reaches Ceres orbit", "Selene enters orbit around Ceres"].map((title, i) => ({
		...guide, key: "hn:" + (9900 + i), id: 9900 + i, title, url: links[i][1], addedAt: now * 1000,
	}));
	await withBookmarkTopics(links, async (list) => {
		const headings = await list.locator(".app-topic-name").allTextContents();
		assert.equal(headings.length, 1, headings.join(", "));
		assert.match(headings[0], /^Selene.*Ceres/);
		const rows = topicSources(list.page()).locator(".app-topic-source-title");
		await list.locator(".app-topic-row").click();
		await topicSources(list.page()).getByRole("link", { name: discussions[0].title, exact: true }).waitFor();
		assert.deepEqual(new Set(await rows.allTextContents()), new Set(discussions.map(({ title }) => title)));
	}, { byLink: [...discussions.map(({ title, url }) => [title, url]), ...links.slice(2)], stored: {
		"HNewhere:favorites": [...discussions, { ...discussions[0], key: "hn:9902", id: 9902, title: "An apparent coincidence" }],
		"HNewhere:looks": Object.fromEntries(links.slice(2).map(([, url]) => [
			new URL(url).host + new URL(url).pathname, { description: "Save What Matters", at: now * 1000 },
		])),
	} });
});

async function withEventFeed(articles, check, shared = null) {
	const stories = articles.map(([title, url, description], i) => ({ ...guide, id: 30100 + i,
		topic: "technology", title, url, description, time: Date.UTC(2026, 10, 22, 18) / 1000 - 60 * i,
	}));
	const app = await launchTopics({ responses: [{ match: (url) => url === catalogURL, status: shared ? 200 : 503, json: shared }], stored: {
		"HNewhere:app_browse_topics": true,
		"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories },
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [] },
		...(shared ? { [catalogKey]: { fetchedAt: Date.now(), data: shared } } : {}),
	} });
	try {
		await app.page.goto("https://backchnnl.app/");
		const list = app.page.locator("#app-list-body");
		await list.locator(".app-topic-row, .browse-title-link").first().waitFor();
		await check(list, app.page);
		const byLink = app.page.getByRole("tab", { name: "By link", exact: true });
		if (await byLink.isVisible()) await byLink.click();
		const urls = [...new Set(articles.map(([, url]) => url))];
		const rows = list.locator(".browse-title-link");
		await rows.nth(urls.length - 1).waitFor();
		assert.deepEqual((await rows.evaluateAll((nodes) => nodes.map((row) => row.href))).sort(), urls.sort());
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
}

const summitReports = [
	["Cop31 climate talks break down as key deal rejected", "https://www.theguardian.com/environment/2026/nov/22/cop31-climate-talks-set-to-end-in-deep-division-as-key-deal-rejected"],
	["Global climate summit collapses as countries fail to agree on moving away from fossil fuels", "https://www.cnn.com/2026/11/22/climate/cop31-summit-collapses-in-fossil-fuel-failure"],
	["COP31 climate talks fail to reach deal amid fossil fuel and money rows", "https://www.bbc.com/news/articles/cqwy06zrd26lo"],
	["COP31 climate talks collapse as EU and others reject deal", "https://www.rte.ie/news/world/2026/1122/1600166-cop31-turkey/"],
	["‘Disappointing’: Delegates react after COP31 climate talks end without deal", "https://www.aljazeera.com/news/2026/11/22/countries-react-after-cop31-climate-talks-end-in-collapse"],
	["U.N. Climate Talks Collapse in a Bitter Clash Over Fossil Fuels", "https://www.nytimes.com/2026/11/22/climate/cop31-climate-summit-ends-climate.html"],
	["Cop31 ends with no deal as longest climate summit ever collapses into disarray", "https://www.yahoo.com/news/science/articles/cop31-fails-reach-climate-deal-124907599.html"],
	["COP31 Declared a Failure as Declaration Text Excludes Mention of Fossil Fuels", "https://truthout.org/video/cop31-declared-a-failure-as-declaration-text-excludes-mention-of-fossil-fuels/"],
];
const summitControls = [
	["Cop31 live: EU and others reject deal as longest climate summit ever faces collapse", "https://www.theguardian.com/environment/live/2026/nov/22/cop31-climate-crisis-talks-turkey-latest-news-updates"],
	["New COP31 draft deal tabled as countries race to salvage climate talks", "https://www.euronews.com/2026/11/22/new-cop31-draft-deal-tabled-as-countries-scramble-to-salvage-climate-talks"],
	["International UN talks on controlling use of autonomous weapons collapse", "https://www.theguardian.com/technology/2026/nov/21/international-talks-control-ai-autonomous-weapons-collapse"],
];

async function expectFeedEvent(list, page, reports, selector = '[data-shared-topic^="reader-story:"]') {
	const cards = list.locator(selector);
	await cards.first().waitFor();
	assert.equal(await cards.count(), 1, (await cards.allTextContents()).join("\n"));
	const label = await cards.locator(".app-topic-name").textContent();
	assert(reports.some(([title]) => title === label), label);
	await cards.click();
	await expectSourceTitles(page, reports.map(([title]) => title));
}

test("unindexed reports about a failed summit share a member headline and exclude preliminary negotiations", async () => {
	await withEventFeed([...summitControls, ...summitReports], (list, page) => expectFeedEvent(list, page, summitReports));
});

test("Reader reunites local perspectives and split published IDs for one reinstatement", async () => {
	const reports = reinstatement.map((title, i) => [title, "https://source" + i + ".example/report"]);
	const controls = otherDevelopments.map((title, i) => [title, "https://separate" + i + ".example/other"]);
	const topics = [0, 4].map((i) => ({ id: "story:published-" + i, kind: "story", label: reinstatement[i] }));
	const pages = [0, 3, 4, 5].map((i) => ({ key: "source" + i + ".example/report", topicIds: [topics[i < 4 ? 0 : 1].id] }));
	for (const index of [undefined, { ...catalog, topics, pages }]) {
		await withEventFeed([...reports, ...controls], (list, page) =>
			expectFeedEvent(list, page, reports, index ? '[data-shared-topic="story:published-0"]' : '[data-shared-topic^="reader-story:"]'), index);
	}
});

const originalDecision = { id: "story:1959193c8e642359f6a4d9ff1bf8a9e0", kind: "story", label: "Nvidia reinstates Jensen Huang as CEO" };
const decisionReports = [
	["Vance personally pushed for Huang’s reinstatement", "https://thehill.com/homenews/administration/6237807-trump-vance-reinstate-nvidia-ceo/"],
	[originalDecision.label, "https://www.nbcnews.com/tech/tech-news/nvidia-reinstates-jensen-huang-rcna610864"],
	["Nvidia CEO's reinstatement criticized as governance failure", "https://en.killbait.com/nvidia-ceo-s-reinstatement-criticized-as-governance-failure.html"],
	["Jensen Huang reinstated as Nvidia CEO", "https://www.theguardian.com/technology/2026/nov/23/jensen-huang-reinstated-as-nvidia-chief-executive"],
	["Stocks Surge After Jensen Huang Is Reinstated as Nvidia CEO", "https://www.nytimes.com/2026/11/22/business/nvidia-stock-huang-ai-sp500-markets.html"],
];
const decisionControls = [
	["Nvidia reinstates Jensen Huang as CFO", "https://finance.example/2026/11/23/decision"],
	["Jensen Huang reinstated as Nvidia CFO", "https://other.example/2026/11/23/decision"],
	["Jensen Huang reinstated as Nvidia CEO in 2012", "https://archive.example/2012/11/23/leadership"],
];
function decisionPage([, url], id) {
	const { host, pathname, search } = new URL(url);
	return { key: host + pathname.replace(/\/$/, "") + search, topicIds: [id] };
}

test("a published decision with market and political coverage includes newly seen reports of that decision", async () => {
	const pages = decisionReports.slice(0, 3).map((report) => decisionPage(report, originalDecision.id));
	await withEventFeed([...decisionReports, ...decisionControls], async (list, page) => {
		page.setDefaultTimeout(5000);
		const labels = await list.locator(".app-topic-name").allTextContents();
		assert.deepEqual(labels.filter((label) => /CEO/.test(label)), [originalDecision.label], labels.join("\n"));
		const current = list.locator('[data-shared-topic="' + originalDecision.id + '"]');
		await expectTopicMembers(list, current, decisionReports.map(([title]) => title));
		assert.equal(new URL(page.url()).searchParams.get("topic"), originalDecision.id);
		await expectTopicMembers(list, topic(list, "CFO"), decisionControls.slice(0, 2).map(([title]) => title));
	}, { ...catalog, topics: [originalDecision], pages });
});

test("Queue and Collection reunite a cached split edition and keep its read state, discussion counts, and link order", async (t) => {
	const former = { id: "story:1099e68c5cf78837dce755e5836e8dc4", label: decisionReports[3][0], kind: "story" };
	const pages = decisionReports.map((report, i) => ({
		...decisionPage(report, i < 3 ? originalDecision.id : former.id), posts: [["hn:" + (30300 + i), i + 1]],
	}));
	const saved = [...decisionReports, ...decisionControls].map(([title, url], i) => ({
		...guide, id: 30300 + i, key: new URL(url).host + new URL(url).pathname, url, title,
		addedAt: now * 1000 - i * 1000, time: Date.UTC(2026, 10, 23) / 1000 - i, descendants: i + 1,
	}));
	const app = await launchTopics({ status: 503, stored: {
		[catalogKey]: { revision: 12, fetchedAt: Date.now(), data: { ...catalog, topics: [former, originalDecision], pages } },
		"HNewhere:topic_visits": { [former.id]: true }, "HNewhere:collected": saved, "HNewhere:queue": saved,
	} });
	t.after(() => app.browser.close());
	const { page } = app;
	const list = page.locator("#app-list-body");
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	for (const view of ["queue", "collection"]) {
		await rail(page, view).click();
		const links = list.locator(view === "collection" ? ".reader-collection-row .browse-title-link" : ".browse-title-link");
		await links.nth(saved.length - 1).waitFor();
		const order = await links.allTextContents();
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const current = list.locator('[data-shared-topic="' + originalDecision.id + '"]');
		await current.waitFor();
		const labels = await list.locator(".app-topic-name").allTextContents();
		assert.deepEqual(labels.filter((label) => /CEO/.test(label)), [originalDecision.label], view + " " + labels.join("\n"));
		await current.getByText("15 comments", { exact: true }).waitFor();
		await expectTopicStatus(current, "Read");
		await expectTopicMembers(list, current, decisionReports.map(([title]) => title));
		assert.equal(new URL(page.url()).searchParams.get("topic"), originalDecision.id);
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		await links.nth(saved.length - 1).waitFor();
		assert.deepEqual(await links.allTextContents(), order, view);
	}
	assert.equal(app.store.get("HNewhere:topic_visits")[originalDecision.id], true);
	assert.deepEqual(app.errors, []);
});

test("a locally visited event stays read after its members become part of wider public coverage", async (t) => {
	const stories = decisionReports.map(([title, url], i) => ({ ...guide, id: 30600 + i, title, url, topic: "technology", time: now - i }));
	const pages = decisionReports.map((report) => decisionPage(report, originalDecision.id));
	let online = false;
	const feed = (stories) => ({ timestamp: now * 1000, stories });
	const key = "HNewhere:frontpage_feed:technology/hn/front/";
	const app = await launchTopics({ stored: {
		"HNewhere:app_browse_topics": true, [key]: feed(stories.slice(3)),
		"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": feed([]),
	}, responses: [
		{ match: (url) => url === catalogURL && !online, status: 503 },
		{ match: (url) => url === catalogURL, json: { ...catalog, topics: [originalDecision], pages } },
	] });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	const card = page.locator("#app-list-body .app-topic-row");
	await page.goto("https://backchnnl.app/");
	await card.waitFor();
	const localId = await card.getAttribute("data-shared-topic");
	assert.match(localId, /^reader-story:/);
	await card.click();
	await expectSourceTitles(page, decisionReports.slice(3).map(([title]) => title));
	assert(await waitFor(() => app.store.get("HNewhere:topic_visits")?.[localId]));
	online = true;
	app.store.set(key, feed(stories));
	await page.goto("https://backchnnl.app/");
	await page.locator("#app-list-body").getByText("All caught up.", { exact: true }).waitFor();
	await showAllFrontPages(page);
	await card.waitFor();
	assert.equal(await card.getAttribute("data-shared-topic"), originalDecision.id);
	assert.equal(await card.getAttribute("aria-description"), "Read");
	assert.equal(app.store.get("HNewhere:topic_visits")[originalDecision.id], true);
	assert.deepEqual(app.errors, []);
});

test("new accreditation reports join published reaction coverage while a reversal and a different college stay separate", async () => {
	const decision = { id: "story:engineering-accreditation", kind: "story", label: "Northbridge Academy loses engineering accreditation" };
	const reports = [
		["Students discuss the consequences for their engineering degrees", "https://campus.example/2026/11/23/degrees"],
		["Engineering faculty criticizes the board’s decision", "https://journal.example/2026/11/23/faculty"],
		["Northbridge Academy has lost its engineering accreditation", "https://college.example/2026/11/23/accreditation"],
		["Northbridge Academy loses its engineering accreditation", "https://education.example/2026/11/23/decision"],
	];
	const controls = [
		["Northbridge Academy regains engineering accreditation", "https://board.example/2026/11/23/other"],
		["Westhaven Academy loses engineering accreditation", "https://other.example/2026/11/23/college"],
		["Northbridge Academy lost engineering accreditation in 2012", "https://archive.example/2012/11/23/college"],
	];
	const pages = reports.slice(0, 2).map((report) => decisionPage(report, decision.id));
	await withBookmarkTopics([...reports, ...controls], async (list) => {
		assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [decision.label]);
		await expectTopicMembers(list, list.locator('[data-shared-topic="' + decision.id + '"]'), reports.map(([title]) => title));
	}, { stored: { [catalogKey]: { fetchedAt: Date.now(), data: { ...catalog, topics: [decision], pages } } } });
});

test("Reader matches reinstatement at the named employer and separates speculation and other employers", async () => {
	const reports = [
		["Harbor Labs reinstates Mira Vale as CEO", "https://board.example.org/decision"],
		["Critics respond as Mira Vale reinstated at Harbor Labs", "https://press.example.org/reaction"],
	];
	const controls = [
		["Mira Vale reinstated at Meridian Labs", "https://other.example.org/company"],
		["Could Mira Vale be reinstated at Harbor Labs?", "https://outlook.example.org/preview"],
	];
	await withEventFeed([...controls, ...reports], (list, page) => expectFeedEvent(list, page, reports));
});

test("new reports join the published summit outcome while a reviewed link stays separate", async () => {
	const published = { id: "story:summit-result", kind: "story", label: summitReports[5][0] };
	const anchor = new URL(summitReports[5][1]);
	const reviewed = new URL(summitReports[4][1]);
	const data = { ...catalog, topics: [published], pages: [
		{ key: anchor.hostname + anchor.pathname, topicIds: [published.id] },
		{ key: "public.example/another-report", topicIds: [published.id] },
		{ key: reviewed.hostname + reviewed.pathname, reviewed: true, topicIds: [] },
	] };
	await withEventFeed([...summitControls, ...summitReports], (list, page) =>
		expectFeedEvent(list, page, summitReports.filter(([, url]) => url !== reviewed.href), '[data-shared-topic="story:summit-result"]'), data);
});

test("an overseas policy proposal groups its independently worded reports and excludes other developments in that industry", async () => {
	const reports = [
		["Trump wants to ban US companies from building overseas data centers as bans slow development — also considers putting a ‘tremendous tax’ in lieu of prohibition.", "https://www.tomshardware.com/tech-industry/data-centers/trump-wants-to-ban-us-companies-from-building-overseas-data-centers-as-bans-slow-development-also-considers-putting-a-tremendous-tax-in-lieu-of-prohibition"],
		["Trump threatens ‘tremendous penalties’ on companies that build AI data centers overseas", "https://www.nbcnews.com/business/corporations/trump-data-centers-overseas-penalties-rcna610445"],
		["Trump vows to stop U.S. companies from building data centers abroad, threatens ‘tremendous tax’", "https://www.cnbc.com/2026/11/20/trump-data-centers-ai-companies-tax.html"],
		["US tech companies that build AI data centers in other countries will be penalized, Trump says", "https://apnews.com/article/trump-artificial-intelligence-data-centers-f1ac03b73d13445400eeed8631d9d879"],
	];
	const controls = [
		["Meta reconsiders 2030 net-zero goal amid record emissions from AI data centers", "https://arstechnica.com/ai/2026/11/meta-reconsiders-2030-net-zero-goal-amid-record-emissions-from-ai-data-centers/"],
		["Southeast Asia’s data center boom leaned on Chinese demand. New U.S. rules put that pipeline at risk", "https://www.cnbc.com/2026/11/18/nvidia-us-ai-chip-export-controls-data-centers-.html"],
	];
	await withEventFeed([...controls, ...reports], (list, page) => expectFeedEvent(list, page, reports));
});

test("article milestones, subsidiary election details and shared post headers cannot join distinct feed stories", async () => {
	const articles = [
		["Etsy says it will not use sellers' content to train AI after they revolt over policy changes", "https://www.engadget.com/2324090/etsy-not-use-seller-content-train-ai/"],
		["AI data center power demand will double by 2030 thanks to $4 trillion in spending, adding an entire Great Britain to energy strain — 93 large ‘AI factories’ with projected capacity of around 50 GW.", "https://www.tomshardware.com/tech-industry/data-centers/ai-data-center-power-demand-will-double-by-2030-thanks-to-usd4-trillion-in-spending-adding-an-entire-great-britain-to-energy-strain-93-large-ai-factories-with-projected-capacity-of-around-50-gigawatts"],
		["Army plans to detonate toxic explosives in Iowa by Tuesday without EPA permit", "https://www.iowapublicradio.org/ipr-news/2026-11-22/army-detonation-toxic-explosives-iowa-tuesday-epa-permit"],
		["U.S. Army delays planned detonation of unstable explosives in Iowa that could send toxic dust into Illinois", "https://www.cbsnews.com/chicago/news/army-lead-azide-detonation-iowa-toxic-dust-plume/"],
		["House Democrats to start new Congress with largest majority this century", "https://www.ft.com/content/9d2983a7-196d-4164-a0c1-e262f32fd8c9"],
		["Republican chair of the House Rules Committee loses reelection in Democrats’ largest majority this century", "https://www.cnn.com/2026/11/22/politics/virginia-foxx-loses-reelection-chuck-hubbard"],
		["Cross-posted from https://lemmy.world/c/environment | Trees return to the uplands", "https://woods.example/uplands"],
		["Cross-posted from https://lemmy.world/c/environment | Smog keeps buses indoors", "https://city.example/smog"],
		["En directo desde la red de noticias de la mañana | Cortes en el metro", "https://local.example/metro"],
		["En directo desde la red de noticias de la mañana | Abren los colegios", "https://radio.example/colegios"],
	];
	await withEventFeed(articles, async (list) => {
		assert.deepEqual(await list.locator('[data-shared-topic^="reader-story:"] .app-topic-name').allTextContents(), []);
	});
});

test("reports of the same death reconcile automatic story IDs and keep another person and another age separate", async () => {
	const reports = [
		["Tom Jackson, Broncos star and ESPN ‘Sunday NFL Countdown’ analyst, dead at 75", "https://www.wjtv.com/nfl/tom-jackson-broncos-star-and-espn-sunday-nfl-countdown-analyst-dead-at-75/"],
		["Tom Jackson, Former NFL Player And Longtime ESPN Analyst, Dead At 75 - TVLine", "https://www.tvline.com/2324393/tom-jackson-dead-espn-denver-broncos-obituary/"],
		["Tom Jackson, Denver Broncos’ All-Pro Linebacker and ESPN Analyst, Dies at 75", "https://bit.ly/3V6EAXt"],
		["Former ESPN analyst and NFL linebacker Tom Jackson dies at 75 years old", "https://sports.yahoo.com/nfl/breaking-news/article/former-espn-analyst-and-nfl-linebacker-tom-jackson-dies-at-75-years-old-153737490.html"],
		["Tom Jackson, former Broncos star and Hall of Fame broadcaster at ESPN, dies at 75 | CNN", "https://www.cnn.com/2026/11/22/sport/tom-jackson-dies-broncos-espn"],
	];
	const controls = [
		["Tom Watson, former NFL player and longtime analyst, dies at 75", "https://sports.example/another-player"],
		["Tom Jackson, former college analyst, dies at 82", "https://local.example/another-person"],
		["Tom Jackson, former Broncos star and ESPN analyst, retires at 75", "https://broadcast.example/retirement"],
		["Tom Jackson, whose former teammate dies at 75, recalls their first game", "https://sports.example/teammate"],
		["What if Tom Jackson dies at 75?", "https://fiction.example/story"],
	];
	const topics = [0, 2].map((n) => ({ id: "story:obituary-" + n, kind: "story", label: reports[n][0] }));
	const pages = reports.slice(0, 4).map(([, url], n) => {
		const page = new URL(url);
		return { key: page.hostname + page.pathname.replace(/\/$/, ""), topicIds: [topics[Math.floor(n / 2)].id] };
	});
	await withEventFeed([...reports, ...controls], (list, page) => expectFeedEvent(list, page, reports, ".app-topic-row"), { ...catalog, topics, pages });
});

test("a shared secondary discussion caption cannot connect articles with unrelated main headlines", async () => {
	const caption = "Morning dispatch from the Sunday edition of the public radio network";
	const power = "https://regional.example/hydroelectric-turbine";
	const birds = "https://journal.example/nesting-grounds";
	const articles = [["Engineers rebuild the hydroelectric turbine", power], ["Seabirds return to their nesting grounds", birds],
		[caption, power], [caption, birds]];
	await withEventFeed(articles, async (list) => {
		assert.deepEqual(await list.locator('[data-shared-topic^="reader-story:"] .app-topic-name').allTextContents(), []);
	});
});

test("a status headline omits a publisher’s follow-up question and keeps the original article title in the group", async () => {
	const reports = [
		["The US has officially lost control of measles", "https://www.vox.com/health/510836/us-measles-cases-deaths-elimination-status"],
		["The U.S. has lost its measles elimination status for the first time in 26 years. Does that mean you’re more at risk?", "https://health.yahoo.com/article/the-us-has-lost-its-measles-elimination-status-for-the-first-time-in-26-years-does-that-mean-youre-more-at-risk-000556981.html"],
		["The U.S. Just Lost Its Measles Elimination Status. Here’s Why That’s Such A Big Deal.", "https://www.huffpost.com/entry/us-lost-measles-elimination-status-doctors_l_6af23fdde4b0779b5f33a1f4"],
		["After 26 years, the US has lost its measles elimination status", "https://www.cnn.com/2026/11/13/health/us-measles-elimination-status"],
		["US has lost measles elimination status, global health authorities say", "https://www.npr.org/2026/11/14/nx-s1-6041119/us-measles-elimination-status-vaccines-cdc-paho"],
		["The U.S. Has Lost its Measles-Elimination Status. Here's What That Means", "https://time.com/article/2026/11/17/us-loses-measles-elimination-status-what-it-means/"],
		["The U.S. Has Lost Its Measles-Elimination Status, Data Suggests", "https://www.nytimes.com/2026/11/10/health/measles-united-states-elimination-rfk.html"],
	];
	await withEventFeed(reports, async (list) => {
		const card = list.locator('[data-shared-topic^="reader-story:"]');
		await card.first().waitFor();
		assert.equal(await card.count(), 1);
		assert.doesNotMatch(await card.locator(".app-topic-name").textContent(), /\?/);
		await card.click();
		await topicSources(list.page()).getByRole("link", { name: reports[1][0], exact: true }).waitFor();
	});
});

test("an intact member headline leads coverage when a second feed cuts off a quotation", async () => {
	const reports = [
		["El-Sayed would pass Medicare for All as ‘TrumpCare’: ‘I don’t really care what it’s called", "https://thehill.com/homenews/senate/6235945-abdul-el-sayed-trumpcare-medicare-all/"],
		["‘Let’s Get to Work,’ Says El-Sayed After President Signals Openness to Trumpcare for All | “I don’t really care what it’s called. I care that the people of this country finally have the unmet promise of guaranteed healthcare,” said the Democratic senator-elect from Michigan.", "https://www.commondreams.org/news/trumpcare"],
	];
	await withEventFeed(reports, async (list) => {
		const card = list.locator('[data-shared-topic^="reader-story:"]');
		await card.first().waitFor();
		assert.equal(await card.count(), 1);
		assert.equal(await card.locator(".app-topic-name").textContent(), reports[1][0].split(" | ")[0]);
		await card.click();
		await topicSources(list.page()).getByRole("link", { name: reports[0][0], exact: true }).waitFor();
	});
});

test("an explicitly different agenda or hypothetical outcome stays outside a numbered meeting’s reports", async () => {
	const reports = [
		["G20 trade talks break down as fisheries deal rejected", "https://coastal.example/2026/11/22/g20-negotiations"],
		["Trade summit collapses over fishing subsidies in Brazil", "https://policy.example/2026/11/22/g20-trade-collapse"],
	];
	const controls = [
		["G20 security negotiations collapse after a vote on naval inspections", "https://defense.example/2026/11/22/g20-security-negotiations"],
		["Could G20 trade talks break down over fisheries?", "https://opinion.example/2026/11/22/g20-possible-scenarios"],
	];
	await withEventFeed([...controls, ...reports], (list, page) => expectFeedEvent(list, page, reports));
});

async function expectTopicStatus(card, status) {
	await card.waitFor();
	assert(await waitFor(() => card.evaluate((button, expected) => {
		if (!button.isConnected || button.getAttribute("aria-description") !== expected) return false;
		const dot = getComputedStyle(button, "::before");
		const visible = dot.backgroundColor !== "rgba(0, 0, 0, 0)";
		return visible === (expected !== "Read") && parseFloat(dot.flexBasis) === 7 && parseFloat(dot.height) === 7;
	}, status)), "Expected the topic to display its " + status.toLowerCase() + " status");
}

test("opening a topic clears its unread dot across Reader views and reloads while its links stay unread", async () => {
	const saved = [guide, report].map((story, index) => ({ ...story, key: catalog.pages[index].key, addedAt: now * 1000 }));
	const app = await launchTopics({ colorScheme: "light", stored: { "HNewhere:queue": saved, "HNewhere:collected": saved } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		const group = topic(list, "Extension permissions");
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		await expectTopicStatus(group, "Unread");
		await group.press("Shift+F10");
		await page.getByRole("menu", { name: "This topic" }).waitFor();
		await page.keyboard.press("Escape");
		await expectTopicStatus(group, "Unread");
		await group.press("Enter");
		await expectSourceTitles(page, [guide.title, report.title]);
		assert.equal(await group.getAttribute("aria-current"), "true");
		assert.equal(await rail(page, "all").locator(".rail-badge").textContent(), "2", "the Sidebar counts unread links independently of the topic read state");
		await page.keyboard.press("Escape");
		await expectTopicStatus(group, "Read");
		const checkView = async (view, heading) => {
			const previous = await group.elementHandle();
			if (view === "all") await showAllFrontPages(page);
			else await rail(page, view).click();
			await page.locator("#app-list-title").getByText(heading, { exact: true }).waitFor();
			assert(await waitFor(() => previous.evaluate((row) => !row.isConnected)));
			await expectTopicStatus(group, "Read");
		};
		await checkView("all", "Front Pages");
		await checkView("queue", "Queue");
		await checkView("collection", "Collection");
		await page.reload();
		await expectTopicStatus(group, "Read");
		await page.getByRole("button", { name: "Filter and sort", exact: true }).click();
		await page.getByRole("menuitemradio", { name: "Unread only", exact: true }).click();
		await list.getByText("All caught up.", { exact: true }).waitFor();
		await showAllFrontPages(page);
		await expectTopicStatus(group, "Read");
		assert.equal(await rail(page, "all").locator(".rail-badge").textContent(), "2", "the Sidebar counts unread links independently of the topic read state");
		await page.evaluate(() => {
			const today = Date.now;
			Date.now = () => today() + 120 * 86_400_000;
		});
		await checkView("collection", "Collection");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

const observatory = { id: "story:telescope-mirror", label: "Observatory mirror repairs", kind: "story" };

function launchTwoVisitTopics({ stored, redirects, ...options } = {}) {
	const mirror = { ...guide, id: 9363, url: "https://optics.example.org/mirror", title: "New mirror arrives at the hilltop observatory" };
	const fixture = { ...catalog, redirects, topics: [...catalog.topics, observatory], pages: [...catalog.pages,
		{ key: "plain.example.org/post/262", topicIds: [observatory.id] },
		{ key: "optics.example.org/mirror", topicIds: [observatory.id] },
	] };
	return launchTopics({
		...options,
		stored: {
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [guide, unrelated, mirror].map((story) => ({ ...story, topic: "technology" })) },
			...stored,
		},
		responses: [{ match: (url) => url === catalogURL, json: fixture }],
	});
}

test("Unread keeps the last opened topic until another opens and preserves unread links", async (t) => {
	const app = await launchTwoVisitTopics({ viewport: { width: 390, height: 844 }, hasTouch: true });
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	const list = page.locator("#app-list-body");
	const byTopic = page.getByRole("tab", { name: "By topic", exact: true });
	const first = topic(list, "Extension permissions");
	const second = topic(list, observatory.label);
	await byTopic.click();
	await first.click();
	await topicHeading(page).getByText("Extension permissions").waitFor();
	await returnToTopicCardsOnPhone(page);
	await expectTopicStatus(first, "Read");
	await second.click();
	await topicHeading(page).getByText(observatory.label).waitFor();
	await returnToTopicCardsOnPhone(page);
	assert.equal(await first.count(), 0);
	await expectTopicStatus(second, "Read");
	await page.reload();
	await list.getByText("All caught up.", { exact: true }).waitFor();
	assert.equal(await byTopic.getAttribute("aria-selected"), "true");
	assert.equal(await list.locator(".app-topic-row").count(), 0);
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await list.getByRole("link", { name: guide.title, exact: true }).waitFor();
	assert.equal(await list.locator(".app-row.is-unread").count(), 4);
	assert.deepEqual(app.errors, []);
});

test("a visit to a former public topic survives its redirect and a later catalog without aliases", async (t) => {
	const old = "story:former-observatory-coverage";
	const otherAlias = "story:older-mirror-report";
	const redirects = { [old]: observatory.id, [otherAlias]: observatory.id };
	const seen = { "hn:9360": now - 60 };
	const visitsKey = "HNewhere:topic_visits";
	const app = await launchTwoVisitTopics({ redirects, stored: {
		[visitsKey]: { [old]: true }, "HNewhere:seen_comments": seen, "HNewhere:app_browse_topics": true,
	} });
	t.after(() => app.browser.close());
	const { page } = app;
	const list = page.locator("#app-list-body");
	await page.goto("https://backchnnl.app/");
	await showAllFrontPages(page);
	const canonical = list.locator('[data-shared-topic="' + observatory.id + '"]');
	await canonical.waitFor();
	assert.equal(await canonical.getAttribute("aria-description"), "Read");
	await expectTopicStatus(topic(list, "Extension permissions"), "Unread");
	assert.equal(app.store.get(visitsKey)[observatory.id], true);
	assert.equal(app.store.get(visitsKey)[otherAlias], undefined);

	delete redirects[old];
	delete redirects[otherAlias];
	await readerIndex(page, "forget");
	await page.reload();
	await showAllFrontPages(page);
	await expectTopicStatus(canonical, "Read");
	await expectTopicStatus(topic(list, "Extension permissions"), "Unread");
	assert.deepEqual((await readerIndex(page)).data.redirects, {});
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await list.getByRole("link", { name: unrelated.title, exact: true }).waitFor();
	assert.equal(await list.locator(".app-row.is-unread").count(), 3);
	assert.deepEqual(app.store.get("HNewhere:seen_comments"), seen);
	assert.deepEqual(app.errors, []);
});

test("direct and search visits mark their own topics independently of earlier article reads", async () => {
	let releaseVisit;
	const slowSets = { prefix: "HNewhere:topic_visits", wait: new Promise((resolve) => { releaseVisit = resolve; }), armed: false };
	const app = await launchTwoVisitTopics({ slowSets, colorScheme: "dark", stored: { "HNewhere:seen_comments": { "hn:9362": now - 60, "hn:9363": now - 60 } } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		await page.goto("https://backchnnl.app/?topic=topic:permissions");
		await topicHeading(page).getByText("Extension permissions").waitFor();
		await showAllFrontPages(page);
		await page.getByRole("tab", { name: "By topic" }).click();
		await expectTopicStatus(topic(list, "Extension permissions"), "Read");
		const other = topic(list, observatory.label);
		await expectTopicStatus(other, "Unread");
		await page.locator("#app-rail-search").click();
		await page.locator("#app-search-input").fill("observatory mirror");
		slowSets.armed = true;
		await page.getByRole("button", { name: "Observatory mirror repairs Front Pages · 2 links", exact: true }).click();
		await topicHeading(page).getByText(observatory.label).waitFor();
		assert(await waitFor(() => !slowSets.armed));
		await page.keyboard.press("Escape");
		await showAllFrontPages(page, true);
		await list.getByText("All caught up.", { exact: true }).waitFor();
		await showAllFrontPages(page);
		await expectTopicStatus(other, "Read");
		releaseVisit();
		assert(await waitFor(() => app.store.get("HNewhere:topic_visits")?.[observatory.id]));
		await showAllFrontPages(page, true);
		assert.equal(await rail(page, "all").locator(".rail-badge").textContent(), "2", "reading topics leaves the two unread links in the Sidebar count");
		assert.deepEqual(app.errors, []);
	} finally {
		releaseVisit();
		await app.browser.close();
	}
});

test("a visited local story keeps its read state when the same coverage is published between Reader sessions", async () => {
	const first = { ...guide, title: "Browser adds hardware passkeys for account sign-in" };
	const second = { ...report, title: first.title + " this week" };
	const published = { id: "story:browser-passkeys", label: first.title, kind: "story" };
	const index = { ...catalog, topics: [published], pages: catalog.pages.map(({ key }) => ({ key, topicIds: [published.id] })) };
	let online = false;
	const app = await launchTopics({
		stored: {
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: [{ ...first, topic: "technology" }] },
			"HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world": { timestamp: now * 1000, stories: [{ ...second, topic: "technology" }] },
		},
		responses: [{ match: (url) => url === catalogURL && !online, status: 503 }, { match: (url) => url === catalogURL, json: index }],
	});
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		const list = page.locator("#app-list-body");
		const group = topic(list, published.label);
		await page.goto("https://backchnnl.app/");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		assert.match(await group.getAttribute("data-shared-topic"), /^reader-story:/);
		await group.click();
		await topicSources(page).getByRole("link", { name: first.title, exact: true }).waitFor();
		await page.keyboard.press("Escape");
		await expectTopicStatus(group, "Read");
		online = true;
		await page.reload();
		await list.getByText("All caught up.", { exact: true }).waitFor();
		await showAllFrontPages(page);
		assert.equal(await group.getAttribute("data-shared-topic"), published.id);
		await expectTopicStatus(group, "Read");
		published.label = "Browser adds hardware passkeys for secure logins";
		await readerIndex(page, "forget");
		await page.reload();
		await showAllFrontPages(page);
		await expectTopicStatus(topic(list, published.label), "Read");
		const different = { ...published, id: "story:passkey-followup" };
		const another = { ...second, id: 9364, url: "https://plain.example.org/new-coverage", title: "Researchers audit shared accounts" };
		index.topics = [different];
		index.pages = [catalog.pages[0].key, "plain.example.org/new-coverage"].map((key) => ({ key, topicIds: [different.id] }));
		app.store.set("HNewhere:frontpage_feed:technology/lemmy/community/technology@lemmy.world", { timestamp: now * 1000, stories: [{ ...another, topic: "technology" }] });
		await readerIndex(page, "forget");
		await page.reload();
		const followup = topic(list, different.label);
		assert.equal(await followup.getAttribute("data-shared-topic"), different.id);
		await expectTopicStatus(followup, "Unread");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("overlapping topic visits from two Reader tabs preserve both read indicators after reload", async () => {
	const slowSets = { prefix: "HNewhere:topic_visits", ms: 700, armed: false };
	const app = await launchTwoVisitTopics({ slowSets });
	try {
		const first = app.page;
		const second = await first.context().newPage();
		for (const page of [first, second]) {
			page.setDefaultTimeout(5000);
			await page.goto("https://backchnnl.app/");
			await page.getByRole("tab", { name: "By topic", exact: true }).click();
		}
		const firstList = first.locator("#app-list-body");
		const secondList = second.locator("#app-list-body");
		await expectTopicStatus(topic(firstList, "Extension permissions"), "Unread");
		await expectTopicStatus(topic(secondList, observatory.label), "Unread");
		slowSets.armed = true;
		await topic(firstList, "Extension permissions").click();
		assert(await waitFor(() => !slowSets.armed));
		await topic(secondList, observatory.label).click();
		await topicSources(first).getByRole("link", { name: guide.title, exact: true }).waitFor();
		await topicSources(second).getByRole("link", { name: unrelated.title, exact: true }).waitFor();
		assert(await waitFor(() => app.store.get("HNewhere:topic_visits")?.[observatory.id]));
		await first.keyboard.press("Escape");
		await first.waitForURL((url) => !url.searchParams.has("topic"));
		await first.reload();
		await firstList.getByText("All caught up.", { exact: true }).waitFor();
		await showAllFrontPages(first);
		await expectTopicStatus(topic(firstList, "Extension permissions"), "Read");
		await expectTopicStatus(topic(firstList, observatory.label), "Read");
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});

test("Front Page Topics puts a well-discussed topic from yesterday above a newer one with two small threads", async (t) => {
	const events = [
		{ id: "story:small-new", label: "Library extends weekend hours", hours: [1, 1], comments: 2, hosts: ["town.example", "notes.example"] },
		{ id: "story:big-earlier", label: "Transit strike halts the morning commute", hours: [30, 30, 30], comments: 300, hosts: ["metro.example", "daily.example", "radio.example"] },
	];
	const stories = events.flatMap(({ id, label, hours, comments, hosts }) => hours.map((age, index) => ({
		id: id + index, source: "hn", time: now - age * 3600, title: label + ` (${index + 1})`, descendants: comments,
		url: `https://${hosts[index]}/news/${id.slice(6)}`, topicIds: [id],
	})));
	const index = {
		version: 1, generatedAt: catalog.generatedAt,
		topics: events.map(({ id, label }) => ({ id, label, kind: "story" })),
		pages: stories.map(({ url, topicIds }) => ({ key: url.slice("https://".length), topicIds })),
	};
	const app = await launchTopics({
		settings: { updateCheck: false, sourceRefreshMinutes: 0, frontPageMode: "sources", sources: { hn: true } },
		stored: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: now * 1000, stories } },
		responses: [{ match: (url) => url === catalogURL, json: index }],
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	const list = page.locator("#app-list-body");
	await topic(list, events[0].label).waitFor();
	assert.deepEqual(await list.locator(".app-topic-name").allTextContents(), [events[1].label, events[0].label]);
	assert.deepEqual(app.errors, []);
});

test("Settings lists hidden topics without a leading #", async () => {
	const app = await launchApp({ sharedStore: true, settings: { updateCheck: false, hiddenTopics: ["Browser privacy", "#Tagged topic"] } });
	try {
		const { page } = app;
		page.setDefaultTimeout(5000);
		await page.goto("https://backchnnl.app/");
		await page.getByRole("button", { name: "Open Backchannel settings" }).click();
		const settings = page.getByRole("dialog", { name: "Settings" });
		await settings.getByRole("button", { name: "Content", exact: true }).click();
		const chips = settings.locator("#settings-hidden-list .restore-topic");
		await chips.first().waitFor();
		assert.deepEqual(await chips.evaluateAll((nodes) => nodes.map((node) => node.textContent.trim())), ["Browser privacy", "Tagged topic"]);
		assert.deepEqual(app.errors, []);
	} finally {
		await app.browser.close();
	}
});
