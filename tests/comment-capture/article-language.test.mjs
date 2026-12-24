import test from "node:test";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { launchApp, openFrontPages, STORIES, waitFor } from "./harness.mjs";

const headline = [
	"The city council has approved funding to reopen the public library next month",
	"La bibliothèque municipale ouvrira ses portes mercredi prochain après plusieurs années de travaux",
	"RGB",
	"The city council will release the plans for the next library",
];
const stories = headline.map((title, i) => ({
	source: "hn", id: 9210 + i, title, url: "https://city.example.org/news/" + i,
	site: "city.example.org", time: 1789430400, descendants: i + 1,
	...(i === 3 && { articleLanguage: "fr-CA" }),
}));
const topic = { id: "story:city-council", kind: "story", label: "City council" };
const index = { version: 1, generatedAt: new Date().toISOString(), topics: [topic],
	pages: stories.map((s) => ({ key: s.url.slice(8), topicIds: [topic.id] })) };

for (const sidebar of [false, true]) {
	test(`${sidebar ? "Sidebar" : "Reader"} Content filters cached Front Pages by article language and keeps unknown and saved links`, async (t) => {
		const app = await launchApp({
			sharedStore: true, topHosts: [new URL(STORIES[0].url).hostname],
			settings: { sources: { hn: true }, frontPageMode: "sources", autoOpenSidebar: true, sourceRefreshMinutes: 0, updateCheck: false },
			values: {
				"HNewhere:frontpage_feed:/hn/front/": { timestamp: Date.now(), stories },
				"HNewhere:queue": [{ ...stories[1], key: stories[1].url.slice(8), addedAt: Date.now() }],
			},
			responses: [{ match: (url) => url === "https://topics.backchnnl.app/api/topics", json: index }],
		});
		t.after(() => app.browser.close());
		if (sidebar) await app.page.goto(STORIES[0].url);
		else await app.page.goto("https://backchnnl.app/");
		const page = sidebar ? await openFrontPages(app.page) : app.page;
		page.setDefaultTimeout(6000);
		const list = page.locator("#app-list-body");
		const titles = list.locator(".browse-title-link");
		await titles.first().waitFor();
		const shown = () => titles.allTextContents().then((rows) => rows.sort());
		assert.deepEqual(await shown(), [headline[0], headline[2]].sort());
		await page.locator("#app-rail-search").click();
		const input = page.locator("#app-search-input");
		const results = page.locator("#app-search-results");
		await input.fill("RGB");
		await results.getByText("RGB", { exact: true }).waitFor();
		await input.fill("bibliothèque");
		await results.getByText(headline[1], { exact: true }).waitFor();
		assert.equal(await results.locator(".app-search-group-name").allTextContents().then(names => names.includes("Articles")), false);
		await page.keyboard.press("Escape");
		await page.getByRole("tab", { name: "By topic", exact: true }).click();
		const card = list.locator(".app-topic-row").filter({ hasText: topic.label });
		await card.waitFor();
		assert.match(await card.textContent(), /4 comments/);
		const previewed = ({ url }) => app.requests.some((request) => request.url === url);
		assert(await waitFor(() => previewed(stories[0]) && previewed(stories[2])));
		async function settings() {
			await page.locator("#settings-toggle").click();
			await page.locator('[data-settings-section="content"]').click();
			const select = page.getByLabel("Article language", { exact: true });
			await select.locator('option[value="fr"]').waitFor({ state: "attached" });
			return select;
		}
		let select = await settings();
		assert.equal(await select.inputValue(), "system");
		if (sidebar) assert.equal(await app.page.locator("#setting-article-language").count(), 0);
		const requestStart = app.requests.length;
		await select.selectOption("fr");
		assert(await waitFor(() => app.store.get("HNewhere:settings").articleLanguage === "fr"));
		await page.locator("#app-settings-close").click();
		assert(await waitFor(async () => /9 comments/.test(await card.textContent())));
		assert(!app.requests.slice(requestStart).some(({url}) => stories.some(story => story.url === url) || /hacker-news\.firebaseio|news\.ycombinator\.com\/news/.test(url)), JSON.stringify(app.requests.slice(requestStart).map(({url}) => url)));
		await page.getByRole("tab", { name: "By link", exact: true }).click();
		assert(await waitFor(async () => (await shown()).length === 3));
		assert.deepEqual(await shown(), [headline[1], headline[2], headline[3]].sort());
		select = await settings();
		assert.equal(await select.inputValue(), "fr");
		await select.selectOption("all");
		assert(await waitFor(() => app.store.get("HNewhere:settings").articleLanguage === "all"));
		await page.locator("#app-settings-close").click();
		assert(await waitFor(async () => (await shown()).length === 4));
		assert.deepEqual(app.store.get("HNewhere:queue").map((row) => row.url), [stories[1].url]);
		assert.deepEqual(app.context.pages(), sidebar ? [app.page, page] : [page]);
		assert.deepEqual(app.errors, []);
	});
}

test("the language of each title is worked out once, also with thousands of saved links", async (t) => {
	const script = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const source = script.replace("function articleTextLanguage(text) {", "$&\n\t\twindow.judged = (window.judged || 0) + 1;")
		.replace("init().catch(console.error);", "globalThis.titleLanguage = inferArticleLanguage;");
	const app = await launchApp({ source, settings: { sources: { hn: true }, updateCheck: false } });
	t.after(() => app.browser.close());
	await app.page.goto("https://backchnnl.app/");
	await app.page.waitForFunction(() => window.titleLanguage);
	const result = await app.page.evaluate((titles) => {
		const passes = [1, 2, 3].map(() => titles.map((title) => window.titleLanguage(title)));
		return { judged: window.judged, languages: passes.map((pass) => [...new Set(pass)]), same: passes.every((pass) => pass.join() === passes[0].join()) };
	}, Array.from({ length: 6000 }, (_, i) => `${headline[i % 2]} ${i}`));
	assert.equal(result.judged, 6000);
	assert.deepEqual(result.languages, [["en", "fr"], ["en", "fr"], ["en", "fr"]]);
	assert(result.same);
});

test("Article language uses publisher evidence, excludes post languages and stays local in Account sync", async (t) => {
	const script = await readFile(new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const source = script.replace("init().catch(console.error);", `globalThis.testLanguage = {
		baseArticleLanguage, preferredArticleLanguage, articleInLanguage, mastodonTrendStory, bskyFeedStories, lemmyStory,
		pageLookMetadata, parseSharedTopicIndex, accountSettingsShape, visibleAppTopicArticle
	}; init().catch(console.error);`);
	const app = await launchApp({ source, settings: { sources: { hn: true }, updateCheck: false } });
	t.after(() => app.browser.close());
	await app.page.goto("https://backchnnl.app/");
	await app.page.locator("#settings-toggle").waitFor();
	const observed = await app.page.evaluate(({ stories, index }) => {
		const h = globalThis.testLanguage;
		const title = "RGB";
		const url = stories[2].url;
		const row = h.mastodonTrendStory({ url, title, language: "pt_BR" });
		const article = h.parseSharedTopicIndex(index);
		const looks = { [url.slice(8)]: { articleLanguage: "fr-CA" } };
		const [bsky] = h.bskyFeedStories([{ post: { uri: "at://did:plc:test/app.bsky.feed.post/one",
			embed: { external: { uri: url, title } }, record: { langs: ["pt"], text: stories[1].title } } }]);
		const lemmy = h.lemmyStory({ post: { id: 7, name: title, url, body: stories[1].title, language_id: 3 } });
		const doc = new DOMParser().parseFromString('<html lang="de-DE"><meta property="og:locale" content="es_ES"></html>', "text/html");
		const english = { id: "en", url: stories[0].url, title: stories[0].title, excerpt: "", discussions: [] };
		const french = { id: "fr", url, title, excerpt: "", discussions: [], articleLanguage: "fr" };
		const brief = { group: { id: "story:library", label: "Library" }, local: { sources: [{ ...french, id: "local", articleLanguage: undefined }] },
			remote: { sources: [english, french], sections: [{ paragraphs: [{ text: "One", sourceIds: ["en"] }, { text: "Two", sourceIds: ["fr"] }] }],
				method: "synthesis", timeline: [], images: [] }, hidden: [], settings: { sources: { hn:true }, hiddenTopics: [], articleLanguage: "en" } };
		const publicBrief = h.visibleAppTopicArticle({ ...brief, publicSection: true });
		const savedBrief = h.visibleAppTopicArticle({ ...brief, publicSection: false });
		return {
			codes: ["en, fr", "und", "zh_Hant_TW"].map(h.baseArticleLanguage),
			card: [row.articleLanguage, h.articleInLanguage(row, "fr", null, looks), h.articleInLanguage(row, "en")],
			posts: [bsky, lemmy].map(post => h.articleInLanguage(post, "en")),
			index: h.articleInLanguage({ title, url }, "en", article),
			document: h.pageLookMetadata(doc, "it").articleLanguage,
			portable: h.accountSettingsShape({ articleLanguage: "fr", hiddenTopics: ["Music"] }),
			brief: [publicBrief.sources.map(s => s.id), publicBrief.sections[0].paragraphs.map(p => p.text), savedBrief.sources.map(s => s.id)],
		};
	}, { stories, index: { ...index, pages: index.pages.map(p => ({ ...p, language: "fr" })) } });
	assert.deepEqual(observed, { codes: ["", "", "zh"], card: ["pt", true, false], posts: [true, true], index: false,
		document: "de", portable: { hiddenTopics: ["Music"] }, brief: [["en"], ["One"], ["en", "fr"]] });
});

test("Reader remembers an opened publisher's document language and reprojects the cached timeline on reload", async (t) => {
	const story = stories[0];
	const app = await launchApp({ sharedStore: true,
		settings: { sources: { hn: true }, frontPageMode: "sources", sourceRefreshMinutes: 0, updateCheck: false, articleLanguage: "en" },
		values: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: Date.now(), stories: [story, stories[2]] } },
		pages: { [story.url]: { html: '<!doctype html><html lang="fr-CA"><meta property="og:locale" content="en_US"><article><h1>Une nouvelle bibliothèque</h1></article></html>' } },
	});
	t.after(() => app.browser.close());
	const { page } = app;
	page.setDefaultTimeout(8000);
	await page.goto("https://backchnnl.app/");
	const title = page.locator("#app-list-body .browse-title-link").filter({ hasText: story.title });
	await title.click();
	assert(await waitFor(() => app.store.get("HNewhere:looks")?.[story.url.slice(8)]?.articleLanguage === "fr", 6000));
	await title.waitFor({ state: "detached" });
	await page.reload();
	await page.locator("#app-list-body").getByText("RGB", { exact: true }).waitFor();
	assert.equal(await title.count(), 0);
	assert.equal(app.store.get("HNewhere:frontpage_feed:/hn/front/").stories.length, 2);
});

test("By link applies language declarations when the topic index arrives after the feed", async (t) => {
	const { promise: gate, resolve: deliverIndex } = Promise.withResolvers();
	t.after(deliverIndex);
	const feed = stories.slice(0, 2).map((s, i) => ({ ...s, title: i ? "XYZ" : "ABC" }));
	// Hold the first Sidebar count after the Timeline appears.
	const script = await readFile(new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const source = script.replace("async function paintAppCounts(recent = false) {", `async function paintAppCounts(recent = false) {
		if (!window.releaseCount && appState?.ui.shadow.querySelector("#app-list-body .app-row")) {
			await new Promise((resolve) => { window.releaseCount = resolve; });
		}`);
	assert.notEqual(source, script);
	const app = await launchApp({ source, sharedStore: true,
		settings: { sources: { hn:true }, frontPageMode: "sources", sourceRefreshMinutes: 0, updateCheck: false, articleLanguage: "en" },
		values: { "HNewhere:frontpage_feed:/hn/front/": { timestamp: Date.now(), stories: feed } },
		responses: [{ match: (url) => url === "https://topics.backchnnl.app/api/topics", gate, json: {
			...index, pages: index.pages.slice(0, 2).map((page, i) => ({ ...page, language: i ? "en" : "fr" })),
		} }],
	});
	t.after(() => app.browser.close());
	await app.page.goto("https://backchnnl.app/");
	const list = app.page.locator("#app-list-body");
	await list.getByRole("link", { name: "ABC", exact: true }).waitFor({ timeout: 6000 });
	await app.page.waitForFunction(() => !!window.releaseCount, null, { timeout: 6000 });
	await list.evaluate(el => {
		window.timelineGaps = 0;
		new MutationObserver(() => {
			if (!el.querySelector(".browse-title-link")) window.timelineGaps++;
		}).observe(el, { childList: true });
	});
	deliverIndex();
	await list.getByRole("link", { name: "ABC", exact: true }).waitFor({ state: "detached", timeout: 6000 });
	await list.getByRole("link", { name: "XYZ", exact: true }).waitFor({ timeout: 6000 });
	assert.equal(await app.page.evaluate(() => { window.releaseCount(); return window.timelineGaps; }), 0);
	assert.deepEqual(await list.locator(".browse-title-link").allTextContents(), ["XYZ"]);
});
