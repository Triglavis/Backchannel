import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launchApp, waitFor } from "./harness.mjs";

const url = "https://backchnnl.app/";
const scriptPath = process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url);
const now = Math.floor(Date.now() / 1000);
const FEED = "HNewhere:frontpage_feed:";
const feeds = {
	technology: FEED + "technology/hn/front/",
	world: FEED + "world/lemmy/community/world@lemmy.world",
	europe: FEED + "world/lemmy/community/europe@feddit.org",
};

function link(name, n, story = {}) {
	return {
		source: name === "technology" ? "hn" : "lemmy", id: 7000 + n, topic: name === "technology" ? name : "world",
		title: `${name} headline number ${n}`, url: `https://plain.example.org/${name}/${n}`,
		time: now - n * 60, descendants: n, score: 10, ...story,
	};
}

function feed(...stories) {
	return { timestamp: now * 1000, status: "ok", stories };
}

const railway = [
	link("world", 21, { title: "Parliament approves coastal railway budget after marathon session" }),
	link("europe", 31, { title: "Parliament approves the coastal railway budget following marathon session", url: "https://framed.example.com/europe/31" }),
];
const queued = link("technology", 41, { title: "A queued link", addedAt: now * 1000 });
const kept = { key: "plain.example.org/kept/51", url: "https://plain.example.org/kept/51", title: "A saved page", site: "plain.example.org", addedAt: now * 1000 };
const listsFor = (grouped) => [
	["topic:world", grouped ? railway[0].title : "world headline number 22", kept.title],
	["source:hn", "technology headline number 1", railway[0].title],
	["queue", queued.title, "technology headline number 1"],
	["collection", kept.title, queued.title],
	["all", grouped ? railway[0].title : "europe headline number 32", kept.title],
];

async function launchReader(t, { settings, values, grouped = false, ...options } = {}) {
	const app = await launchApp({
		sharedStore: true,
		settings: {
			sources: { hn: true, lemmy: true }, frontPageMode: "topics", frontPageTopics: ["technology", "world"],
			updateCheck: false, sourceRefreshMinutes: 0, ...settings,
		},
		values: {
			[feeds.technology]: feed(...[1, 2, 3].map((n) => link("technology", n))),
			[feeds.world]: feed(railway[0], link("world", 22)),
			[feeds.europe]: feed(railway[1], link("europe", 32)),
			"HNewhere:queue": [queued],
			"HNewhere:collected": [kept],
			"HNewhere:app_browse_topics": grouped,
			...values,
		},
		...options,
	});
	t.after(() => app.browser.close());
	app.page.setDefaultTimeout(5000);
	await app.page.goto(url);
	await listed(app.page, listsFor(grouped).at(-1)[1]);
	await settled(app);
	return app;
}

const listBody = (page) => page.locator("#app-list-body");
const listed = (page, title) => listBody(page).getByText(title, { exact: true }).first().waitFor();
const openList = (page, view) => page.locator(`#app-rail [data-app-view="${view}"]`).click();

async function settled(app) {
	let reads = -1;
	while (reads !== app.reads.length) {
		reads = app.reads.length;
		await new Promise((resolve) => setTimeout(resolve, 400));
	}
}

function watchRows(page) {
	return listBody(page).evaluate((list) => {
		window.rowSwaps?.watcher.disconnect();
		const rows = ".app-row, .app-topic-list-row, .reader-collection-row";
		const isRow = (node) => node.matches?.(rows) && !node.matches("[class*=skeleton]");
		const swaps = window.rowSwaps = { count: 0, titles: new Set() };
		swaps.watcher = new MutationObserver((changes) => {
			if (changes.some((change) => change.target === list && [...change.removedNodes].some(isRow))) swaps.count++;
			for (const row of list.querySelectorAll(rows)) swaps.titles.add(row.textContent.trim());
		});
		swaps.watcher.observe(list, { childList: true, subtree: true });
	});
}

const rowSwaps = (page) => page.evaluate(() => window.rowSwaps.count);
const titlesShown = (page) => page.evaluate(() => [...window.rowSwaps.titles].join("\n"));

for (const grouped of [false, true]) {
	const mode = grouped ? "By topic" : "All links";
	const lists = listsFor(grouped);

	test(`${mode}: lists that were open before show at once while storage is slow`, { timeout: 40000 }, async (t) => {
		const app = await launchReader(t, { grouped });
		for (const [view, title] of lists) {
			await openList(app.page, view);
			await listed(app.page, title);
			await settled(app);
		}
		let release;
		app.slowGets.hold = new Promise((resolve) => { release = resolve; });
		for (const [view, title, gone] of lists) {
			await openList(app.page, view);
			await listed(app.page, title);
			assert.equal(await listBody(app.page).getByText(gone, { exact: true }).count(), 0, `${view} replaces the list before it`);
		}
		assert.equal(await listBody(app.page).locator(".app-topic-row").count(), grouped ? 1 : 0);
		app.slowGets.hold = null;
		release();
		await settled(app);
		await listed(app.page, lists.at(-1)[1]);
		assert.deepEqual(app.errors, []);
	});

	test(`${mode}: switching lists and refreshing take saved feeds from memory and swap the rows once`, { timeout: 40000 }, async (t) => {
		const app = await launchReader(t, { grouped });
		const feedReads = () => app.reads.filter((key) => key.startsWith(FEED));
		for (const [view, title] of lists) {
			await watchRows(app.page);
			app.reads.length = 0;
			await openList(app.page, view);
			await listed(app.page, title);
			await settled(app);
			assert.equal(await rowSwaps(app.page), 1, `${view} swaps its rows once`);
			assert.deepEqual(feedReads(), [], `${view} reads no saved feed`);
			if (view !== "queue" && view !== "collection") {
				for (const key of ["queue", "collected", "seen_comments", "hidden_stories"]) {
					assert.equal(app.reads.filter((read) => read === "HNewhere:" + key).length, 1, `${view} checks ${key} once`);
				}
			}
		}
		app.reads.length = 0;
		const requests = app.requests.length;
		await app.page.locator("#app-list-sync").click();
		assert(await waitFor(() => app.requests.slice(requests).filter((request) => request.url.includes("/api/v3/post/list")).length >= 2));
		assert(await waitFor(async () => await app.page.locator("#app-list-sync").getAttribute("aria-busy") === null, 12000));
		await settled(app);
		assert.deepEqual(feedReads(), [], "a refresh compares new feeds with the ones in memory");
		assert.deepEqual(app.errors, []);
	});
}

test("a refresh opens Reddit's tab without reading the saved feeds again", { timeout: 40000 }, async (t) => {
	const app = await launchReader(t, {
		handler: "Userscripts", tabs: true, topHosts: ["www.reddit.com"],
		settings: { sources: { hn: true, lemmy: true, reddit: true } },
		values: { "HNewhere:reddit_read_window_notice": 2 },
	});
	await app.context.route("https://www.reddit.com/**", (route) => {
		const { pathname } = new URL(route.request().url());
		return route.fulfill({
			contentType: pathname.startsWith("/api/") ? "application/json" : "text/html",
			body: pathname === "/api/me.json" ? '{"data":{"name":"fixture"}}' : pathname.startsWith("/api/") ? '{"data":{"children":[]}}' : "<title>Reddit</title>",
		});
	});
	const opened = app.context.waitForEvent("page");
	app.reads.length = 0;
	await app.page.locator("#app-list-sync").click();
	const tab = await opened;
	assert.deepEqual(app.reads.filter((key) => key.startsWith(FEED)), []);
	await tab.waitForURL("https://www.reddit.com/#backchannel_read=1&**");
	assert(await waitFor(async () => await app.page.locator("#app-list-sync").getAttribute("aria-busy") === null, 20000));
	assert.deepEqual(app.errors, []);
});

for (const grouped of [false, true]) test(`a short list appears in the same frame as its lit button ${grouped ? "by topic" : "by link"}`, { timeout: 30000 }, async (t) => {
	const app = await launchReader(t, { grouped });
	for (const [view] of listsFor(grouped)) {
		await openList(app.page, view);
		await settled(app);
	}
	for (const [view, title] of [["queue", queued.title], ["source:hn", "technology headline number 1"], ["collection", kept.title]]) {
		const first = await listBody(app.page).evaluate(async (list, [view, title, world]) => {
			const rail = list.getRootNode().querySelector("#app-rail");
			const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
			const seen = [];
			while (seen.length < 8 && !seen.includes("true with its rows")) {
				rail.querySelector('[data-app-view="topic:world"]').click();
				while (!list.innerText.includes(world)) await frame();
				await new Promise((resolve) => setTimeout(resolve, 60));
				const button = rail.querySelector(`[data-app-view="${view}"]`);
				button.click();
				await frame();
				seen.push(`${button.getAttribute("aria-pressed")} ${list.innerText.includes(title) ? "with its rows" : "without its rows"}`);
			}
			return seen;
		}, [view, title, listsFor(grouped)[0][1]]);
		assert.equal(first.at(-1), "true with its rows", `${view}: ${first}`);
	}
	assert.deepEqual(app.errors, []);
});

test("on a phone a long list lights up its button and moves the Sidebar before the rows are worked out", { timeout: 40000 }, async (t) => {
	const original = await readFile(scriptPath, "utf8");
	const source = original.replace("async function renderTimelineView(list, isCurrentList, {", "async function renderTimelineView(list, isCurrentList, options) {\n\t\tfor (const until = performance.now() + (window.busyFor || 0); performance.now() < until;);\n\t\treturn showTimelineView(list, isCurrentList, options);\n\t}\n\n\tasync function showTimelineView(list, isCurrentList, {");
	assert.notEqual(source, original);
	const app = await launchReader(t, {
		source, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
		values: { [feeds.technology]: feed(...Array.from({ length: 600 }, (_, i) => link("technology", i + 1, { time: now - 90000 - i * 60, descendants: 0, score: 0 }))) },
	});
	await app.page.locator("#app-show-sidebar").click();
	await app.page.locator("#app-show-sidebar[aria-expanded=true]").waitFor({ state: "attached" });
	await app.page.waitForTimeout(600);
	const first = await listBody(app.page).evaluate(async (list) => {
		const root = list.getRootNode();
		const button = root.querySelector('#app-rail [data-app-view="topic:world"]');
		const row = list.querySelector(".app-row");
		window.busyFor = 600;
		const at = performance.now();
		button.click();
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const seen = { after: performance.now() - at, lit: button.getAttribute("aria-pressed"), closing: root.querySelector("#app").hasAttribute("data-sidebar-closing"), oldRows: row.isConnected };
		window.busyFor = 0;
		return seen;
	});
	assert(first.after < 400, `the first frame came after ${Math.round(first.after)} ms`);
	assert.deepEqual([first.lit, first.closing, first.oldRows], ["true", true, true]);
	await listed(app.page, "world headline number 22");
	assert.equal(await listBody(app.page).getByText("technology headline number 1", { exact: true }).count(), 0);
	assert.deepEqual(app.errors, []);
});

const openWatched = (page, view) => listBody(page).evaluate(async (list, view) => {
	const root = list.getRootNode();
	const tabs = root.querySelector("#app-list-view");
	const said = new Set();
	const tabsShown = [];
	const observer = new MutationObserver((changes) => {
		const text = list.innerText.replace(/\s+/g, " ");
		for (const each of ["All caught up.", "Nothing", "No saved pages", "Could not load", "unavailable"]) if (text.includes(each)) said.add(each);
		if (changes.some(({ target }) => target === tabs)) tabsShown.push(!tabs.hidden);
	});
	observer.observe(list, { childList: true, subtree: true });
	observer.observe(tabs, { attributeFilter: ["hidden"] });
	root.querySelector(`#app-rail [data-app-view="${view}"]`).click();
	await new Promise((resolve) => setTimeout(resolve, 1200));
	observer.disconnect();
	return { said: [...said], tabsShown: tabsShown.filter((shown, i) => shown !== tabsShown[i - 1]), visible: !tabs.hidden };
}, view);

for (const failed of [false, true]) test(failed ? "an earlier failure is not repeated while a source is being asked again" : "a source that never loaded is not called empty while it loads", { timeout: 30000 }, async (t) => {
	const { promise: gate, resolve: answer } = Promise.withResolvers();
	t.after(answer);
	const earlier = now * 1000 - 3600000;
	const app = await launchReader(t, {
		settings: { sources: { hn: true, lemmy: true, reddit: true }, frontPageMode: "sources", sourceRefreshMinutes: 5 },
		values: {
			[FEED + "/hn/front/"]: feed(link("technology", 1)),
			[FEED + "/lemmy/front/"]: feed(link("europe", 32)),
			...failed && { [FEED + "/reddit/front/"]: {
			timestamp: earlier, lastAttemptAt: earlier, lastSuccessAt: earlier - 3600000, status: "unavailable", retryAt: earlier + 60000,
			stories: [link("world", 61, { source: "reddit", id: "abc61", title: "A saved Reddit headline", topic: undefined })],
		} } },
		responses: [
			{ match: (each) => /reddit\.com/.test(each), gate, status: 503, json: {} },
			{ match: (each) => each.includes("topics.backchnnl.app"), status: 404, json: {} },
		],
	});
	assert.deepEqual((await openWatched(app.page, "source:reddit")).said, []);
	if (failed) await listed(app.page, "A saved Reddit headline");
	assert.deepEqual(app.errors, []);
});

for (const grouped of [false, true]) for (const view of ["topic:world", "queue"]) test(`${grouped ? "By topic" : "By link"} keeps both tabs in ${view.split(":").at(-1)} until the topic index arrives`, { timeout: 30000 }, async (t) => {
	const { promise: gate, resolve: answer } = Promise.withResolvers();
	t.after(answer);
	const app = await launchReader(t, {
		grouped: false,
		values: { "HNewhere:queue": [queued, link("technology", 42, { title: "Another queued link", addedAt: now * 1000 - 1 })] },
		responses: [{ match: (each) => each.includes("topics.backchnnl.app"), gate, status: 404, json: {} }],
	});
	if (grouped) await app.page.locator("#app-topics-tab").click();
	const { said, tabsShown, visible } = await openWatched(app.page, view);
	assert.deepEqual([said, visible], [[], true]);
	assert.deepEqual(tabsShown, view === "queue" ? [false, true] : []);
	assert.deepEqual(app.errors, []);
});

for (const view of ["queue", "collection"]) test(`a link saved to the ${view} in another tab is there without the list being called empty first`, { timeout: 30000 }, async (t) => {
	const app = await launchReader(t, { values: { "HNewhere:queue": [], "HNewhere:collected": [] } });
	const { said } = await openWatched(app.page, view);
	assert.deepEqual(said, [view === "queue" ? "Nothing" : "No saved pages"]);
	await openList(app.page, "all");
	await settled(app);
	app.store.set(view === "queue" ? "HNewhere:queue" : "HNewhere:collected", [view === "queue" ? queued : kept]);
	assert.deepEqual((await openWatched(app.page, view)).said, []);
	await listed(app.page, view === "queue" ? queued.title : kept.title);
	assert.deepEqual(app.errors, []);
});

test("a list shows what another Reader tab refreshed", { timeout: 40000 }, async (t) => {
	const posts = [];
	const app = await launchReader(t, { responses: [{ match: (each) => each.startsWith("https://lemmy.world/api/v3/post/list"), get json() { return { posts }; } }] });
	const other = await app.context.newPage();
	other.setDefaultTimeout(5000);
	await other.goto(url);
	await listed(other, "world headline number 22");
	posts.push({
		post: { id: 7090, name: "Refreshed in the other tab", url: "https://plain.example.org/world/90", published: new Date().toISOString() },
		community: { name: "world", actor_id: "https://lemmy.world/c/world" }, creator: { name: "reader" }, counts: { comments: 4, score: 5 },
	});
	await other.locator("#app-list-sync").click();
	await listed(other, "Refreshed in the other tab");
	assert(await waitFor(async () => await other.locator("#app-list-sync").getAttribute("aria-busy") === null, 12000));
	await app.page.bringToFront();
	await openList(app.page, "topic:world");
	await listed(app.page, "Refreshed in the other tab");
	assert.deepEqual(app.errors, []);
});

test("a cache cleared in another tab also empties the feeds kept in memory", { timeout: 40000 }, async (t) => {
	const app = await launchReader(t);
	app.store.set(feeds.world, feed(link("world", 95, { title: "Saved after the cache was cleared" })));
	app.store.set("HNewhere:cache_cleared", Date.now());
	await openList(app.page, "topic:world");
	await listed(app.page, "Saved after the cache was cleared");
	assert.equal(await listBody(app.page).getByText("world headline number 22", { exact: true }).count(), 0);
	assert.deepEqual(app.errors, []);
});

test("links hidden, queued and saved in one list are up to date in the first rows of the next", { timeout: 40000 }, async (t) => {
	const app = await launchReader(t);
	const act = async (title, action) => {
		await listBody(app.page).locator(".app-row", { hasText: title }).click({ button: "right" });
		await app.page.getByRole("menuitem", { name: action, exact: true }).click();
	};
	for (const [view, title] of listsFor(false)) {
		await openList(app.page, view);
		await listed(app.page, title);
		await settled(app);
	}
	await openList(app.page, "source:hn");
	await listed(app.page, "technology headline number 1");
	await act("technology headline number 1", "Hide");
	assert(await waitFor(async () => await listBody(app.page).getByText("technology headline number 1", { exact: true }).count() === 0));
	await act("technology headline number 2", "Queue");
	assert(await waitFor(() => app.store.get("HNewhere:queue").length === 2));
	await act("technology headline number 3", "Save");
	assert(await waitFor(() => app.store.get("HNewhere:collected").length === 2));
	for (const [view, expected, gone] of [
		["queue", "technology headline number 2"], ["collection", "technology headline number 3"],
		["source:hn", "technology headline number 2", "technology headline number 1"],
	]) {
		await watchRows(app.page);
		await openList(app.page, view);
		await listed(app.page, expected);
		await settled(app);
		assert.equal(await rowSwaps(app.page), 1, `the first rows of ${view} are already right`);
		if (gone) assert(!(await titlesShown(app.page)).includes(gone), "a hidden link never comes back for a moment");
	}
	assert.deepEqual(app.errors, []);
});

test("sources that answer close together appear in one step", { timeout: 40000 }, async (t) => {
	const communities = ["world@lemmy.world", "europe@feddit.org", "politics@lemmy.world", "news@lemmy.world", "technology@lemmy.world", "games@lemmy.world"];
	const responses = communities.map((name, n) => ({
		match: (each) => each.startsWith("https://lemmy.world/api/v3/post/list") && each.includes(encodeURIComponent(name)),
		delay: 100 + 20 * n,
		json: { posts: [{
			post: { id: 7100 + n, name: "Refreshed link " + n, url: "https://plain.example.org/refreshed/" + n, published: new Date().toISOString() },
			community: { name: name.split("@")[0], actor_id: `https://${name.split("@")[1]}/c/${name.split("@")[0]}` }, creator: { name: "reader" }, counts: { comments: 4, score: 5 },
		}] },
	}));
	const app = await launchReader(t, { settings: { frontPageTopics: ["world", "us", "technology", "entertainment"] }, responses });
	const requests = app.requests.length;
	await watchRows(app.page);
	await app.page.locator("#app-list-sync").click();
	for (const n of communities.keys()) await listed(app.page, "Refreshed link " + n);
	assert(await waitFor(async () => await app.page.locator("#app-list-sync").getAttribute("aria-busy") === null, 12000));
	await settled(app);
	assert.equal(app.requests.slice(requests).filter((request) => request.url.includes("/api/v3/post/list")).length, communities.length);
	const swaps = await rowSwaps(app.page);
	assert(swaps <= 3, `seven sources answered within 200 ms, and the list swapped its rows ${swaps} times`);
	assert.deepEqual(app.errors, []);
});

test("lists built from feeds that were replaced leave the memory", { timeout: 60000, skip: ![undefined, "chromium"].includes(process.env.ENGINE) && "only Chromium can collect garbage on request" }, async (t) => {
	const original = await readFile(scriptPath, "utf8");
	const source = original.replace("() => mergeFrontPageFeeds(feeds, results))", "() => { const list = mergeFrontPageFeeds(feeds, results); (window.lists ??= []).push(new WeakRef(list)); return list; })");
	assert.notEqual(source, original);
	let round = 0;
	const app = await launchReader(t, {
		source, launchOptions: { args: ["--js-flags=--expose-gc"] },
		responses: [{ match: (each) => each.startsWith("https://lemmy.world/api/v3/post/list"), get json() {
			return { posts: [{
				post: { id: 7200 + round, name: "Round " + round, url: "https://plain.example.org/round/" + round, published: new Date().toISOString() },
				community: { name: "world", actor_id: "https://lemmy.world/c/world" }, creator: { name: "reader" }, counts: { comments: 4, score: 5 },
			}] };
		} }],
	});
	for (round = 1; round <= 4; round++) {
		await openList(app.page, round % 2 ? "topic:world" : "all");
		await app.page.locator("#app-list-sync").click();
		await listed(app.page, "Round " + round);
		assert(await waitFor(async () => await app.page.locator("#app-list-sync").getAttribute("aria-busy") === null, 12000));
		await settled(app);
	}
	const left = async () => app.page.evaluate(async () => {
		for (let i = 0; i < 4; i++) {
			gc();
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
		return [window.lists.length, window.lists.filter((list) => list.deref()).length];
	});
	const [built, kept] = await left();
	assert(built >= 8, `${built} lists were built`);
	assert(kept <= 2, `${kept} of ${built} lists are still in memory`);
	assert.deepEqual(app.errors, []);
});

test("related headlines are found by comparing only those that share words", { timeout: 40000 }, async (t) => {
	const original = await readFile(scriptPath, "utf8");
	const source = original.replace("function readerStorySimilarity(headline, other) {", "$&\n\t\twindow.compared = (window.compared || 0) + 1;")
		.replace("init().catch(console.error);", "globalThis.headlines = { readerArticleCoverage, relatedReaderArticles, readerStorySimilarity };");
	const app = await launchApp({ source, settings: { sources: { hn: true }, updateCheck: false } });
	t.after(() => app.browser.close());
	await app.page.goto(url);
	await app.page.waitForFunction(() => window.headlines);
	const result = await app.page.evaluate((time) => {
		const { readerArticleCoverage, relatedReaderArticles, readerStorySimilarity } = window.headlines;
		const places = ["Lisbon", "Oslo", "Quito", "Nairobi", "Hanoi", "Perth", "Tampere", "Cusco"];
		const things = ["ferry terminal", "city library", "solar plant", "tram line", "water museum", "flood barrier", "night market", "botanical garden"];
		const verbs = ["paints", "studies", "counts", "maps", "tests", "films", "lends", "mends"];
		const stories = [];
		for (const [p, place] of places.entries()) for (const [n, thing] of things.entries()) for (const title of p === n ? [
			`${place} council approves new ${thing} budget after long debate`,
			`Council in ${place} approves ${thing} budget following debate`,
			`Regional Daily | ${place} opens rebuilt ${thing} to visitors this spring | Local news`,
			`Regional Daily | Visitors return as ${place} opens rebuilt ${thing} this spring | Local news`,
			`${place} aquarium reopens`, `Aquarium reopens in ${place}`,
		] : [`${place} ${verbs[(p + n) % 8]} its ${thing}`, `How a ${thing} changed ${place}`, `${thing} ${verbs[(p * n) % 8]} number ${p * 8 + n}`]) {
			stories.push({ source: "hn", id: stories.length + 1, title, url: `https://site${stories.length}.example.com/story`, time: time - (stories.length % 3) * 50000, descendants: 1 });
		}
		const coverage = () => readerArticleCoverage(stories, { sources: { hn: true } }, new Set());
		const related = (match) => {
			const all = coverage();
			window.compared = 0;
			const found = stories.map(({ url }) => relatedReaderArticles(all, url, 20, match).map((each) => [each.url || each.story?.url, each.score]));
			return { found, compared: window.compared };
		};
		return { every: related((a, b) => readerStorySimilarity(a, b)), shared: related(readerStorySimilarity) };
	}, now);
	assert(result.every.found.flat().length >= 30, `the headlines contain ${result.every.found.flat().length} related stories`);
	assert.deepEqual(result.shared.found, result.every.found);
	assert(result.shared.compared * 10 < result.every.compared, `${result.shared.compared} comparisons instead of ${result.every.compared}`);
});
