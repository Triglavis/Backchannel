import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { discussionRowMetrics, fillComposer, launchApp, openComposer, waitFor } from "./harness.mjs";

const api = "https://topics.backchnnl.app/api/topics";
const now = Math.floor(Date.now() / 1000);
const topic = { id: "story:harbor-inspection", label: "Harbor inspection findings", kind: "story", curated: true };
const stories = [
	{ id: 9741, title: "Inspectors publish the harbor report", url: "https://maritime.example/inspection", comments: 35 },
	{ id: 9742, title: "Operators discuss the harbor findings", url: "https://journal.example/findings", comments: 8 },
].map((story) => ({ ...story, source: "hn", time: now - 60, descendants: story.comments, topic: "technology" }));
const threadURL = (id) => "https://news.ycombinator.com/item?id=" + id;
const hnItem = (id) => "https://hacker-news.firebaseio.com/v0/item/" + id + ".json";
const address = "https://backchnnl.app/?topic=" + encodeURIComponent(topic.id);

async function openTopic(t, { accentColor, phone, commentSort = "best", discussion = true, compose = false, viewport, brief = ["Inspectors published the harbor report."], extraSources = [], responses = [], signedIn = false, local = stories, threads = [], indexedPosts = [], values = {}, enabled = {}, holdURL, topHosts } = {}) {
	const sources = stories.map((story, i) => ({ id: "s" + i, title: story.title, url: story.url,
		publisher: new URL(story.url).hostname, excerpt: story.title + ".", publishedAt: null, sharedAt: null,
		discussions: [{ source: "hn", url: threadURL(story.id), title: story.title, comments: story.comments }] }));
	sources[0].discussions.push({ source: "reddit", title: "Reddit discussion", url: "https://www.reddit.com/r/ports/comments/abcde/harbor/", comments: 9000 });
	sources[0].discussions.push({ source: "x", title: "Harbor update on X", url: "https://x.com/ports/status/123456", comments: 8000 });
	for (const { sourceIndex = 0, ...thread } of threads) {
		const source = sources[sourceIndex];
		if (thread.provenance === "publisher") (source.publisherDiscussions ||= []).push(thread);
		else source.discussions.push(thread);
	}
	sources.push(...extraSources);
	const article = { version: 1, topic, generatedAt: new Date().toISOString(), method: "synthesis", sources,
		sections: [{ heading: "What happened", paragraphs: brief.map((text) => ({ text, sourceIds: ["s0","s1"] })) }], timeline: [] };
	const app = await launchApp({
		...(viewport || phone ? { viewport: viewport || { width: 360, height: 740 } } : {}),
		hasTouch: Boolean(phone),
		topHosts,
		sharedStore: true,
		settings: { accentColor, commentSort, sources: { hn: true, reddit: signedIn, x: signedIn, ...Object.fromEntries(threads.map(({ source }) => [source, true])), ...enabled },
			updateCheck: false, sourceRefreshMinutes: 0,
			frontPageMode: "topics", frontPageTopics: ["technology"] },
		values: { "HNewhere:source_account:hn": "signed-in", ...values, "HNewhere:app_browse_topics": true,
			"HNewhere:frontpage_feed:technology/hn/front/": { timestamp: now * 1000, stories: local } },
		extraStories: stories,
		responses: [
			{ match: (url) => url === api, json: { version: 1, generatedAt: article.generatedAt, topics: [topic],
				pages: stories.map(({ url }, i) => ({ key: url.slice(8), topicIds: [topic.id], posts: indexedPosts[i] })) } },
			{ match: (url) => url === api + "/article?id=" + encodeURIComponent(topic.id), json: article }, ...responses,
		],
	});
	t.after(() => app.browser.close());
	app.page.setDefaultTimeout(5000);
	if (holdURL) await app.page.addInitScript((url) => {
		const get = window.__gmXHR;
		window.__gmXHR = async (request) => {
			const result = await get(request);
			if (request.url === url && !window.__topicResponseReleased) await new Promise((resolve) => {
				window.__releaseTopicResponse = () => { window.__topicResponseReleased = true; resolve(); };
			});
			return result;
		};
	}, holdURL);
	await app.page.goto(address);
	const aside = app.page.locator(".app-topic-discussions");
	if (phone) {
		await app.page.locator('#app[data-stage="article"]:not([data-moving]) .app-topic-article').waitFor();
		if (discussion) await openPhoneDiscussion(app.page, compose);
	}
	return { ...app, aside };
}

async function openPhoneDiscussion(page, compose = false) {
	await page.locator('#app[data-stage="article"]:not([data-moving]) #app-bar-discussion').tap();
	await page.locator('#app[data-stage="discussion"]:not([data-moving]) .app-topic-discussions').waitFor();
	if (compose) await page.locator("#app-bar-compose").tap();
}

async function commentAction(button, name = "Focus comment", method = "click") {
	await button[method]();
	await button.page().getByRole("menuitem", { name, exact:true })[method === "tap" ? "tap" : "click"]();
}

const feedList = (aside) => aside.getByRole("list", { name: "Comments across discussions" });
const threadDetail = (aside) => aside.getByRole("region", { name: "Thread comments" });
const threadContent = (detail) => detail.locator(".app-topic-thread-content");
const inspectionSources = count => Array.from({length: count}, (_, i) => ({
	id: "ref" + i, publisher: "Survey station " + i, title: "Measurements from station " + i,
	url: "https://station" + i + ".example/harbor", discussions: [],
}));

test("Topic Article keeps publisher citations link-only and uses published thread permalinks", async t => {
	const known = "https://www.reddit.com/r/science/comments/real1";
	const cited = "https://x.com/Reporter/status/818172";
	const { page, aside, requests } = await openTopic(t, {
		indexedPosts: [[["reddit:real1", 7, known], ["x:123", 3, "https://x.com/Reporter/status/999"]]],
		threads: [{ source: "x", url: cited, title: "The publisher cited this post", provenance: "publisher", comments: null }],
		enabled: { reddit: true, x: true }
	});
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	const indexed = page.locator('.app-topic-thread-title[data-topic-thread="' + known + '"]');
	await indexed.waitFor({ state: "attached" });
	assert.equal(await indexed.getAttribute("href"), known);
	assert.equal(await page.locator('.app-topic-thread-title[data-topic-thread*="/status/999"]').count(), 0);
	const reference = page.locator('.app-topic-thread-title[data-topic-thread="' + cited + '"]');
	assert.equal(await reference.getAttribute("href"), cited);
	await asideSources(aside).click();
	assert.equal(await aside.locator('[data-discussion-key="x:818172"]').count(), 0);
	assert.equal(requests.some(({url}) => url.includes("818172")), false);
});

test("topic Sources keeps indexed Reddit submissions and counts when only other replies can load", async (t) => {
	const { aside } = await openTopic(t, {
		enabled: { reddit: true, lemmy: true },
		indexedPosts: [
			[["reddit:abcde", 9010], ["reddit:cafe", 1200], ["lemmy:120", 0], ["x:123456", 8000]],
			[["reddit:cafe", 1100]],
		],
		responses: [{ match: (url) => url.includes("photon-reddit.com"), status: 503 }],
	});
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	await asideSources(aside).click();
	const menu = aside.getByRole("group", { name: "Filter discussions by source" });
	assert.equal(await menu.locator("[data-discussion-key]").count(), 5);
	assert.equal(await menu.locator('[data-discussion-key="reddit:cafe"]').locator("..").locator(".source-menu-count").textContent(), "1200");
	assert.equal(await menu.locator('[data-discussion-key="reddit:cafe"]').count(), 1);
	assert.equal(await aside.locator('[data-comment-key^="reddit:"]').count(), 0);
});

test("the phone Discussion button opens Topic Article replies over the current reading position", async (t) => {
	const {page, aside} = await openTopic(t, {phone: true, discussion: false, extraSources: inspectionSources(22)});
	const toggle = page.locator("#app-bar-discussion");
	assert(await toggle.isVisible());
	assert(await waitFor(async () => await toggle.locator(".rail-badge").textContent() === "43"));
	assert.equal(await aside.isVisible(), false);
	await page.locator(".app-topic-sources > ol > li").nth(12).evaluate(node => node.scrollIntoView({block: "start"}));
	const articleTop = await page.evaluate(() => window.scrollY);
	assert(articleTop > 0);
	await toggle.tap();
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	assert.equal(await toggle.getAttribute("aria-pressed"), "true");
	await page.locator('#app[data-stage="discussion"]:not([data-moving])').waitFor();
	assert(await aside.evaluate(node => getComputedStyle(node).position === "fixed" &&
		Math.abs(node.getBoundingClientRect().bottom - window.innerHeight) < 1), "the discussion surface reaches the bottom of the viewport");
	assert.equal(await page.locator('meta[name="theme-color"]').getAttribute("content"), "");
	assert(await toggle.isHidden());
	await aside.locator(".app-discussion-close").tap();
	await aside.waitFor({state: "hidden"});
	assert(Math.abs(await page.evaluate(() => window.scrollY) - articleTop) <= 1, "closing Discussion keeps the article at the same visible position");
});

for (const phone of [false, true]) test(`Topic Notes uses the discussion column on ${phone ? "phone" : "desktop"}`, async t => {
	const { aside, errors } = await openTopic(t, { phone });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	await aside.getByRole("button", { name: "Notes", exact: true }).click();
	const pad = aside.getByRole("region", { name: "Article notes" });
	const editor = pad.getByRole("textbox", { name: "Formatted article notes" });
	await editor.waitFor();
	assert(await waitFor(() => editor.evaluate(el => el.matches(":focus"))));
	const box = await editor.boundingBox(), column = await aside.boundingBox();
	assert(box.width >= column.width - 2 && box.height >= column.height - 160, JSON.stringify({ box, column }));
	assert.equal(await editor.evaluate(el => getComputedStyle(el).borderTopWidth), "0px");
	assert(await aside.locator(".app-discussion-actions").isHidden());
	await editor.pressSequentially("Observations from the harbor");
	await pad.getByRole("combobox", { name: "Note format" }).selectOption("markdown");
	assert.equal(await pad.getByRole("textbox", { name: "Markdown article notes" }).inputValue(), "Observations from the harbor");
	await aside.getByRole("button", { name: "Discussion", exact: true }).click();
	await feedList(aside).waitFor();
	assert.deepEqual(errors, []);
});

test("desktop Topic Articles and their discussions can scroll independently", async (t) => {
	const {page, aside} = await openTopic(t, {viewport: {width: 1440, height: 630}, extraSources: inspectionSources(22)});
	const heading = page.locator(".app-topic-article h1");
	const replies = feedList(aside).getByRole("listitem");
	await replies.nth(12).waitFor();
	const before = (await heading.boundingBox()).y;
	await replies.nth(12).evaluate(node => node.scrollIntoView({block: "center"}));
	assert.equal((await heading.boundingBox()).y, before);
	const reply = replies.nth(12);
	const replyY = (await reply.boundingBox()).y;
	await page.locator(".app-topic-sources > ol > li").nth(12).evaluate(node => node.scrollIntoView({block: "center"}));
	assert.equal((await reply.boundingBox()).y, replyY);
});

async function sourceThread(page, url) {
	const action = page.locator('.app-topic-sources [data-topic-thread="' + url + '"]').first();
	const group = action.locator("xpath=ancestor::details");
	if (!(await group.evaluate((node) => node.open))) await group.locator("summary").click();
	return action;
}

for (const phone of [false, true]) {
	test(`the ${phone ? "phone" : "desktop"} topic opens straight to real replies across discussions`, async (t) => {
		const { page, context, requests, store, errors, aside } = await openTopic(t, { phone });
		const list = feedList(aside);
		await list.getByText(/Comment 1 on Inspectors/).waitFor();
		await list.getByText(/Comment 1 on Operators/).waitFor();
		assert.equal(await aside.locator("[data-topic-thread], h3").count(), 0);
		const locator = list.getByRole("listitem").filter({ hasText: /Comment 1 on Operators/ });
		await locator.getByText("commenter1", { exact: true }).waitFor();
		assert(await locator.locator("time[datetime]").count());
		const native = locator.locator(".app-topic-comment-meta").getByRole("link", { name: "Open comment on Hacker News in a new tab" });
		assert.equal(await native.getAttribute("href"), threadURL(stories[1].id * 100));
		assert.equal(await native.getAttribute("target"), "_blank");
		const replies = list.getByRole("listitem");
		assert(await waitFor(async () => await replies.count() >= 20), "a busy topic opens with enough comments to read");
		const items = requests.filter(({ url }) => new URL(url).hostname === "hacker-news.firebaseio.com");
		assert(items.length > 2 && items.every(({ method, anonymous, hasBody }) => method === "GET" && anonymous && hasBody === undefined));
		assert.equal(await aside.getByRole("button", { name: "Show more comments" }).count(), 0);
		const firstPage = await replies.count();
		assert(firstPage < stories.reduce((sum, story) => sum + story.comments, 0));
		await replies.last().evaluate((item) => item.scrollIntoView({ block: "start" }));
		assert(await waitFor(async () => (await replies.count()) > firstPage), "scrolling the discussion loads the next comments");
		const keys = await list.locator(".app-topic-comment-source").evaluateAll((nodes) => nodes.map((node) => node.href));
		assert.equal(new Set(keys).size, keys.length);
		const anchor = locator.getByRole("button", { name: "Comment actions" });
		await anchor.scrollIntoViewIfNeeded();
		await anchor.focus();
		const scroller = aside.locator(".app-topic-discussion-scroll");
		const position = await scroller.evaluate((node) => node.scrollTop);
		await commentAction(anchor);
		const detail = threadDetail(aside);
		await threadContent(detail).getByText(/Comment 1 on Operators/).waitFor();
		const banner = detail.locator(".app-topic-focus-banner");
		const source = banner.getByRole("link", { name: "Hacker News" });
		assert.equal(await source.getAttribute("href"), threadURL(stories[1].id));
		assert.equal(await source.getAttribute("target"), "_blank");
		assert(await aside.locator(".reader-discussion-tools").getByText("Focus mode", { exact: true }).isVisible());
		assert.match(await banner.locator(".filter-banner-quote").textContent(), /commenter1.*Comment 1 on Operators/);
		const clear = aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" });
		assert.equal(await banner.getByRole("button").count(), 0);
		const size = await clear.boundingBox();
		assert(size.width > 80 && size.height >= 28);
		const appearance = await banner.evaluate((focus) => {
			const quote = getComputedStyle(focus.querySelector(".filter-banner-quote"));
			const head = getComputedStyle(focus.querySelector(".filter-banner-head"));
			return { quoteRule: quote.borderLeftWidth, divider: getComputedStyle(focus).borderBottomWidth,
				sharedFont: quote.fontFamily === head.fontFamily, fontSize: quote.fontSize };
		});
		assert.deepEqual(appearance, { quoteRule: "2px", divider: "1px", sharedFont: true, fontSize: "12px" });
		const body = threadContent(detail).locator(".app-topic-comment-body").first();
		assert.equal(await body.evaluate((element) => getComputedStyle(element).fontSize), phone ? "15px" : "13px");
		assert.equal(await detail.getByRole("heading").count(), 0);
		assert.equal(page.url(), address);
		assert.equal(context.pages().length, 1);
		assert.deepEqual(store.get("HNewhere:seen_comments") || {}, {});
		assert.equal(requests.some(({ url }) => new URL(url).hostname === "hn.algolia.com"), false);
		await clear.click();
		await detail.waitFor({ state: "hidden" });
		assert(await waitFor(() => anchor.evaluate((node) => node.getRootNode().activeElement === node)));
		assert.equal(await scroller.evaluate((node) => node.scrollTop), position);
		await commentAction(anchor);
		await threadContent(detail).getByText(/Comment 1 on Operators/).waitFor();
		await page.keyboard.press("Escape");
		await detail.waitFor({ state: "hidden" });
		assert(await anchor.evaluate((node) => node.getRootNode().activeElement === node));
		if (phone) {
			await aside.locator(".app-discussion-close").tap();
			await page.locator('#app[data-stage="article"]:not([data-moving])').waitFor();
			await page.locator("#app-bar-back").tap();
			await page.locator('#app[data-stage="list"] [data-shared-topic="' + topic.id + '"]').waitFor();
		}
		assert.deepEqual(errors, []);
	});
}

test("scrolling one busy topic thread reaches its final comment without duplicates or eager requests for the whole thread", async (t) => {
	const comments = Array.from({ length: 131 }, (_, i) => ({ id: 8800000 + i, by: "pilot", type: "comment",
		parent: stories[0].id, time: now - i, text: "Harbor log entry " + (i + 1) }));
	const { aside, requests, errors } = await openTopic(t, { responses: [
		{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, kids: comments.map(({ id }) => id) } },
		{ match: (url) => url === hnItem(stories[1].id), json: { id: stories[1].id, kids: [] } },
		...comments.map((comment) => ({ match: (url) => url === hnItem(comment.id), json: comment })),
	] });
	const list = feedList(aside);
	const items = list.getByRole("listitem");
	const reads = () => requests.filter(({ url }) => /\/item\/8800\d+\.json$/.test(url));
	assert(await waitFor(async () => await items.count() >= 20));
	assert(reads().length < comments.length / 2, "opening the topic requests only its first batch");
	while (await items.count() < comments.length) {
		const previous = await items.count();
		await items.last().evaluate((node) => node.scrollIntoView({ block: "start" }));
		assert(await waitFor(async () => await items.count() > previous), "scrolling past " + previous + " comments uncovers more");
	}
	const links = await list.locator(".app-topic-comment-source").evaluateAll((nodes) => nodes.map((node) => node.href));
	assert.deepEqual(new Set(links), new Set(comments.map(({ id }) => threadURL(id))));
	assert.equal(links.length, comments.length);
	assert.equal(reads().length, comments.length, "a comment is fetched once across scrolls");
	assert.deepEqual(errors, []);
});

test("Newest waits for another source before showing a Topic Article’s first comments", async t => {
	const thread = { source: "lemmy", url: "https://lemmy.world/post/15192", title: "Harbor inspection", comments: 1 };
	const { aside, page } = await openTopic(t, { commentSort: "newest", threads: [thread], holdURL: hnItem(9741), responses: [
		{ match: url => url === hnItem(9742), json: { id: 9742, kids: [] } },
		{ match: url => new URL(url).searchParams.get("post_id") === "15192", json: { comments: [{
			comment: { id: 920040, path: "0.920040", content: "Early report" }, creator: { name: "observer" },
			counts: { score: 5 },
		}] } },
	] });
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	await page.waitForTimeout(500);
	assert.equal(await bodies.count(), 0);
	await page.evaluate(() => window.__releaseTopicResponse());
	await bodies.filter({ hasText: "Early report" }).waitFor();
	await bodies.filter({ hasText: /Comment 1 on Inspectors/ }).waitFor();
});

test("Best ranks a slower core discussion ahead of the first reply batch from a side story", async (t) => {
	const hnText = "I inspected the harbor last week. The inspection log recorded 2.4 m of clearance at low tide, which explains why the pilot moved the berth.";
	const thread = { source: "lemmy", url: "https://lemmy.world/post/15192", title: "Memes about the harbor inspection", comments: 120 };
	const sideReplies = [
		"Is this The Onion? I had to check twice.",
		"I’m so sick of this timeline.",
		"What a joke.",
		"Well, there goes my coffee.",
		"Glad everyone's having a normal one.",
		"The comments here are better than the headline.",
		"What timeline is this?",
		"I see the circus is back in town.",
	];
	const { aside, errors } = await openTopic(t, { threads: [thread], responses: [
		{ match: (url) => url === hnItem(9741), delay: 800, json: { id: 9741, kids: [982401] } },
		{ match: (url) => url === hnItem(9742), json: { id: 9742, kids: [] } },
		{ match: (url) => url === hnItem(982401), json: { id: 982401, type: "comment", by: "pilot", time: now - 600, text: hnText } },
		{ match: (url) => new URL(url).searchParams.get("post_id") === "15192", json: { comments: sideReplies.map((content, i) => ({
			comment: { id: 920040 + i, path: "0." + (920040 + i), content }, creator: { name: "observer" },
			counts: { score: 100 - i },
		})) } },
	] });
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	await bodies.filter({ hasText: hnText }).waitFor();
	assert.equal(await bodies.first().textContent(), hnText);
	assert.equal(await bodies.count(), sideReplies.length + 1);
	assert.deepEqual(errors, []);
});

test("Best previews grounded replies and holds reactions while another platform is still pending", async (t) => {
	const reaction = "I’m so sick of this timeline.";
	const finding = "The harbor inspection found the east berth was obstructed by a broken mooring cable.";
	const official = "The harbor inspection measured 3 m of clearance because a mooring cable was suspended across the channel.";
	const thread = { source: "lemmy", url: "https://lemmy.world/post/15193", title: "Harbor inspection report", comments: 2 };
	const { aside, page, errors } = await openTopic(t, { threads: [thread], holdURL: hnItem(9741), responses: [
		{ match: (url) => url === hnItem(9741), json: { id: 9741, kids: [982402] } },
		{ match: (url) => url === hnItem(9742), json: { id: 9742, kids: [] } },
		{ match: (url) => url === hnItem(982402), json: { id: 982402, type: "comment", by: "pilot", time: now - 200, text: official } },
		{ match: (url) => new URL(url).searchParams.get("post_id") === "15193", json: { comments: [reaction, finding].map((content, i) => ({
			comment: { id: 920060 + i, path: "0." + (920060 + i), content }, creator: { name: "observer" },
			counts: { score: 100 - i },
		})) } },
	] });
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	const sources = aside.locator('.page-header-disclosure');
	await aside.locator('.discussion-loading .discussion-progress-label').waitFor();
	assert.notEqual(await sources.getAttribute('aria-busy'), 'true');
	await bodies.filter({ hasText: finding }).waitFor();
	assert.deepEqual(await bodies.allTextContents(), [finding]);
	assert.equal(await aside.locator('.discussion-loading').count(), 0);
	assert.equal(await sources.getAttribute('aria-busy'), 'true');
	assert(await sources.isEnabled());
	assert.equal(await aside.locator('.app-topic-feed-status').isVisible(), false);
	await page.evaluate(() => window.__releaseTopicResponse());
	assert(await waitFor(async () => await bodies.count() === 3));
	assert.deepEqual(await bodies.allTextContents(), [finding, official, reaction]);
	assert.notEqual(await sources.getAttribute('aria-busy'), 'true');
	assert.deepEqual(errors, []);
});

test("Best uses the brief to lift a factual explanation when the headline's words are absent", async (t) => {
	const reaction = "Ridiculous stuff, really.";
	const explanation = "The pier audit measured 2.4 m of clearance at the east berth because a mooring cable sagged into the passage.";
	const comments = [reaction, "The timeline just gets dumber.", "I can't believe this.", "What a day.", explanation];
	const thread = { source: "lemmy", url: "https://lemmy.world/post/15194", title: "Notes from the pilots", comments: comments.length };
	const { aside, errors } = await openTopic(t, { local: [], enabled: { hn: false }, threads: [thread],
		brief: ["The pier audit reports that a faulty mooring cable blocked the east berth."], responses: [
			{ match: (url) => new URL(url).searchParams.get("post_id") === "15194", json: { comments: comments.map((content, i) => ({
				comment: { id: 920080 + i, path: "0." + (920080 + i), content }, creator: { name: "observer" },
				counts: { score: 100 - i },
			})) } },
		] });
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	assert(await waitFor(async () => await bodies.count() === comments.length));
	assert.equal(await bodies.first().textContent(), explanation);
	assert.deepEqual(errors, []);
});

test("Best appends a slow discussion after the comments already visible", async (t) => {
	const threads = [
		{ source: "lemmy", url: "https://lemmy.world/post/15190", title: "Dock inspection logs", comments: 20 },
		{ source: "lemmy", url: "https://lemmy.world/post/15191", title: "Port survey observations", comments: 10 },
	];
	const comments = (id, scores) => ({ comments: scores.map((score, i) => ({
		comment: { id: id + i, path: "0." + (id + i), content: "Inspection finding " + (id + i) + " identifies a change the port recorded during the overnight survey." },
		creator: { name: "pilot" }, counts: { score },
	})) });
	const { aside, page, errors } = await openTopic(t, { threads, enabled: { hn: false },
		holdURL: "https://lemmy.world/api/v3/comment/list?post_id=15191&type_=All&sort=Top&limit=50&page=1",
		responses: [
			{ match: (url) => new URL(url).searchParams.get("post_id") === "15190", json: comments(920010, [20, 10]) },
			{ match: (url) => new URL(url).searchParams.get("post_id") === "15191", json: comments(920020, [300, 600]) },
		],
	});
	const items = feedList(aside).getByRole("listitem");
	const keys = () => items.evaluateAll((nodes) => nodes.map((node) => node.dataset.commentKey));
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	await items.nth(1).waitFor();
	const first = await keys();
	assert.deepEqual(first, ["lemmy:920010", "lemmy:920011"]);
	const focus = items.first().getByRole("button", { name: "Comment actions" });
	await focus.focus();
	await page.evaluate(() => window.__releaseTopicResponse());
	await items.nth(3).waitFor();
	assert.deepEqual(await keys(), [...first, "lemmy:920021", "lemmy:920020"]);
	assert(await focus.evaluate((node) => node.getRootNode().activeElement === node));
	assert.deepEqual(errors, []);
});

test("new batches in Best follow the comments already reached", async (t) => {
	const threads = Array.from({ length: 16 }, (_, i) => ({ source: "lemmy", url: "https://lemmy.world/post/" + (15200 + i),
		title: "Dock " + i, comments: 40 - i, sourceIndex: i % 2 }));
	const responses = threads.map((_, i) => ({
		delay: i >= 8 ? 120 : 0,
		match: (url) => new URL(url).searchParams.get("post_id") === String(15200 + i),
		json: { comments: Array.from({ length: i < 8 ? 3 : 8 }, (_, j) => {
			const id = 910000 + 10 * i + j;
			return { comment: { id, path: "0." + id, content: "Report " + id }, creator: { name: "pilot" },
				counts: { score: 100 * i - j } };
		}) },
	}));
	const { aside, requests } = await openTopic(t, { threads, responses, enabled: { hn: false } });
	const items = feedList(aside).getByRole("listitem");
	const keys = () => items.evaluateAll((nodes) => nodes.map((node) => node.dataset.commentKey));
	const reads = () => requests.filter(({ url }) => url.includes("/comment/list?")).length;
	assert(await waitFor(async () => await items.count() === 24));
	const first = await keys();
	await items.last().evaluate((node) => node.scrollIntoView({ block: "start" }));
	assert(await waitFor(() => reads() > 8));
	await items.first().evaluate((node) => node.scrollIntoView({ block: "start" }));
	assert(await waitFor(async () => await items.count() === 48), "one scroll asks for one more page");
	const second = await keys();
	assert.equal(new Set(second).size, second.length);
	assert.deepEqual(second.slice(0, first.length), first, "scrolling keeps the full previous page in place");
	assert(await waitFor(() => reads() === threads.length));
	let reached = second;
	const total = responses.reduce((sum, { json }) => sum + json.comments.length, 0);
	while (reached.length < total) {
		await items.last().evaluate((node) => node.scrollIntoView({ block: "start" }));
		assert(await waitFor(async () => await items.count() > reached.length));
		const page = await keys();
		assert.deepEqual(page.slice(0, reached.length), reached);
		reached = page;
	}
	assert.equal(new Set(reached).size, total);
});

test("the same conversation reported by two outlets supplies each reply once", async (t) => {
	const { aside, requests } = await openTopic(t, { threads: [
		{ sourceIndex: 1, source: "hn", url: threadURL(stories[0].id), title: "Updated harbor report discussion", comments: 900 },
		{ source: "hn", url: threadURL(stories[1].id), title: stories[1].title, comments: 500 },
	] });
	const list = feedList(aside);
	await list.getByText(/Comment 1 on Operators/).waitFor();
	await list.getByText(/Comment 1 on Inspectors/).waitFor();
	assert.equal(await list.getByText(/Comment 1 on Inspectors/).count(), 1);
	assert.equal(requests.filter(({ url }) => url === hnItem(stories[0].id)).length, 1);
	assert.equal(await aside.getByText("Updated harbor report discussion", { exact: true }).count(), 0);
});

for (const phone of [false, true]) test(`the ${phone ? "phone" : "desktop"} topic composer stays at the bottom while reading replies`, async (t) => {
	const { page, aside } = await openTopic(t, { phone, compose: true, viewport: phone ? { width: 320, height: 590 } : undefined });
	const scroller = aside.locator(".app-topic-discussion-scroll");
	const field = aside.getByRole("textbox", { name: /Add a comment/ });
	const reply = feedList(aside).getByRole("listitem").nth(10);
	await reply.waitFor();
	if (!phone) await openComposer(page);
	const position = () => field.evaluate((node) => {
		const footer = node.closest(".app-compose-bar");
		const scroller = node.closest(".app-topic-discussion-scroll").getBoundingClientRect();
		return { bottom: footer.getBoundingClientRect().bottom, viewport: Math.min(innerHeight, scroller.bottom),
			footerAfterReplies: Boolean((footer.closest(".compose-area") || footer).previousElementSibling), width: node.clientWidth };
	});
	for (const index of [2, 10]) {
		await feedList(aside).getByRole("listitem").nth(index).evaluate((node) => node.scrollIntoView({ block: "center" }));
		assert(await waitFor(async () => {
			const { bottom, viewport, footerAfterReplies, width } = await position();
			return footerAfterReplies && viewport - bottom >= 0 && viewport - bottom < 90 && width > 180;
		}), "the shared field is reachable at the bottom of the discussion");
	}
	if (!phone) assert(await scroller.evaluate((node) => node.scrollTop > 0));
	await fillComposer(field, "What did the port operators decide?");
	await aside.getByRole("button", { name: "Add a comment", exact: true }).click();
	const menu = aside.getByRole("group", { name: "Choose a discussion" });
	await menu.waitFor();
	const menuBox = await menu.boundingBox();
	const fieldBox = await field.boundingBox();
	assert(menuBox.y >= 0 && menuBox.y + menuBox.height <= fieldBox.y + 1,
		"the discussion choices open above the field " + JSON.stringify({ menuBox, fieldBox }));
});

test("writing in a phone topic keeps the page hidden behind the keyboard area", async (t) => {
	const { page, aside } = await openTopic(t, { phone: true, compose: true, viewport: { width: 390, height: 844 } });
	const field = aside.getByRole("textbox", { name: /Add a comment/ });
	const paper = page.locator(".sheet-paper");
	await field.evaluate((node) => node.blur());
	assert(await waitFor(async () => await paper.count() === 0), "nothing extra is drawn while reading");
	await field.tap();
	assert(await waitFor(async () => await paper.count() === 1));
	const cover = await paper.evaluate((node) => {
		const sheet = node.nextElementSibling, style = getComputedStyle(node), panel = getComputedStyle(sheet), box = node.getBoundingClientRect();
		return { sheet: sheet.classList.contains("app-topic-discussions"), position: style.position, layer: style.zIndex === panel.zIndex, color: style.backgroundColor === panel.backgroundColor,
			lap: sheet.getBoundingClientRect().bottom - box.top, below: box.bottom - innerHeight, clip: panel.clipPath };
	});
	assert(cover.sheet && cover.layer && cover.color && cover.position === "absolute" && cover.lap > 0 && cover.below > 440, JSON.stringify(cover));
	assert.match(cover.clip, /^inset\(.+ 0px 0px\)$/);
	await field.evaluate((node) => node.blur());
	assert(await waitFor(async () => await paper.count() === 0));
});

test("a delayed comment page arrives in the phone discussion after leaving and reopening it", async (t) => {
	const ids = Array.from({ length: 60 }, (_, i) => 8600100 + i);
	const extraSources = Array.from({ length: 16 }, (_, i) => ({ id: "ref" + i, publisher: "Survey station " + i,
		title: "Measurements from station " + i, url: "https://station" + i + ".example/harbor", discussions: [] }));
	const { page, aside } = await openTopic(t, { phone: true, viewport: { width: 390, height: 640 }, extraSources, holdURL: hnItem(ids[24]), responses: [
		{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, kids: ids } },
		{ match: (url) => url === hnItem(stories[1].id), json: { id: stories[1].id, kids: [] } },
		...ids.map((id) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", by: "pilot", time: now,
			text: "The water level at survey marker " + id + " was checked against the reading taken on the previous tide." } })),
	] });
	const items = feedList(aside).getByRole("listitem");
	assert(await waitFor(async () => await items.count() === 24));
	await items.last().evaluate((node) => node.scrollIntoView({ block: "end" }));
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	await aside.locator(".app-discussion-close").tap();
	await aside.waitFor({state: "hidden"});
	await page.evaluate(() => window.__releaseTopicResponse());
	await openPhoneDiscussion(page);
	assert(await waitFor(async () => await items.count() >= 48));
	await items.nth(24).scrollIntoViewIfNeeded();
	assert((await items.nth(24).boundingBox()).y < 640);
});

test("scrolling continues through available replies while another discussion is still loading", async (t) => {
	const { page, aside } = await openTopic(t, { holdURL: hnItem(stories[1].id) });
	const items = feedList(aside).getByRole("listitem");
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	assert(await waitFor(async () => await items.count() >= 24));
	await items.last().evaluate((node) => node.scrollIntoView({ block: "start" }));
	assert(await waitFor(async () => await items.count() > 24), "a pending source does not stall reading another");
	await page.evaluate(() => window.__releaseTopicResponse());
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
});

test("a slow conversation lets earlier comments appear and cannot overwrite an open thread", async (t) => {
	const { page, aside } = await openTopic(t, { holdURL: hnItem(stories[1].id) });
	const list = feedList(aside);
	await list.getByText(/Comment 1 on Inspectors/).waitFor();
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	assert.equal(await list.getByText(/Comment 1 on Operators/).count(), 0);
	const trigger = list.getByRole("button", { name: "Comment actions" }).first();
	await commentAction(trigger);
	const detail = threadDetail(aside);
	await threadContent(detail).getByText(/Comment 1 on Inspectors/).waitFor();
	await page.evaluate(() => window.__releaseTopicResponse());
	assert(await threadContent(detail).getByText(/Comment 1 on Inspectors/).isVisible());
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	const items = list.getByRole("listitem");
	if (!(await list.getByText(/Comment 1 on Operators/).count())) await items.last().evaluate((node) => node.scrollIntoView({ block: "start" }));
	await list.getByText(/Comment 1 on Operators/).waitFor();
	assert.equal(page.url(), address);
});

test("phone Back closes a discussion before leaving a public topic with no local members", async (t) => {
	const local = [{ ...stories[0], id: 9750, title: "Autumn harvest sets a new record", url: "https://orchard.example/harvest" }];
	const { page, aside } = await openTopic(t, { phone: true, local });
	const entry = feedList(aside).getByRole("listitem").filter({ hasText: /Comment 1 on Operators/ });
	await commentAction(entry.getByRole("button", { name: "Comment actions" }), "Focus comment", "tap");
	assert.equal(await page.locator("#app-list-topic").isVisible(), false);
	const detail = threadDetail(aside);
	await threadContent(detail).getByText(/Comment 1 on Operators/).waitFor();
	await aside.getByRole("button", {name:"Show all comments"}).tap();
	await detail.waitFor({ state: "hidden" });
	await aside.locator(".app-discussion-close").tap();
	await page.locator('#app[data-stage="article"] .app-topic-article').waitFor();
	assert.equal(page.url(), address);
	await page.locator("#app-bar-back").tap();
	await page.locator('#app[data-stage="list"]').waitFor();
	assert.equal(new URL(page.url()).searchParams.has("topic"), false);
});

test("an unavailable and an empty conversation give way to replies from another known thread listed with zero", async (t) => {
	let available = false;
	const thread = { source: "lemmy", url: "https://lemmy.world/post/112233", title: "Harbor thread", comments: 0 };
	const reply = "The pilot boat followed the narrower channel.";
	const { page, context, aside, requests } = await openTopic(t, { threads: [thread], responses: [
		{ match: (url) => !available && url === hnItem(stories[0].id), status: 503 },
		{ match: (url) => url === hnItem(stories[1].id), json: { id: stories[1].id, kids: [] } },
		{ match: (url) => url.includes("/api/v3/comment/list?post_id=112233"), json: { comments: [
			{ comment: { id: 2, path: "0.2", content: reply }, creator: { name: "pilot" } }] } },
	] });
	await feedList(aside).getByText(reply, { exact: true }).waitFor();
	await aside.getByRole("button", { name: "Discussion sources" }).click();
	const sourceChoice = aside.locator(".source-menu-entry").filter({ has:page.locator('.discussion-thread-link[href="' + thread.url + '"]') });
	assert.equal(await sourceChoice.locator(".source-menu-count").textContent(), "1");
	await sourceChoice.getByRole("checkbox").press("Escape");
	assert.equal(await aside.getByText("Comments couldn’t be loaded.", { exact: true }).count(), 0);
	assert(requests.filter(({ url }) => url.includes("/api/v3/comment/list?post_id=112233")).every(({ anonymous }) => anonymous));
	const first = await sourceThread(page, threadURL(stories[0].id));
	await first.click();
	const detail = threadDetail(aside);
	await detail.getByText("Comments couldn’t be loaded.", {exact:true}).waitFor();
	assert.equal(await detail.getByRole("button", { name: "Retry comments" }).count(), 0);
	const opened = context.waitForEvent("page");
	const banner = detail.locator(".app-topic-focus-banner");
	assert.equal(await banner.textContent(), "Only showing 1 discussion: Hacker\u00a0News");
	assert.equal(await detail.getByRole("heading").count(), 0);
	await banner.getByRole("link", { name: "Hacker News" }).click();
	const original = await opened;
	await original.waitForURL(threadURL(stories[0].id));
	assert.equal(await original.evaluate(() => window.opener), null);
	await original.close();
	await page.bringToFront();
	available = true;
	await asideSources(aside).click();
	await aside.getByRole("button", {name: "Refresh discussions"}).click();
	await threadContent(detail).getByText(/Comment 1 on Inspectors/).waitFor();
	await banner.getByRole("button", { name: "Show all discussions" }).click();
	assert(await first.evaluate((node) => node.getRootNode().activeElement === node));
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	const second = await sourceThread(page, threadURL(stories[1].id));
	await second.click();
	await threadContent(detail).getByText("No comments yet.", { exact: true }).waitFor();
	assert(await aside.locator(".app-discussion-sort").isHidden(), "comments in the hidden feed do not count");
	await detail.getByRole("button", { name: "Show all discussions" }).click();
	await aside.locator(".app-discussion-sort").waitFor();
});

test("a feed with only failed reads can retry and distinguishes an empty thread", async (t) => {
	let fail = true;
	const { page, aside } = await openTopic(t, { responses: [
		{ match: (url) => fail && url === hnItem(stories[0].id), status: 503 },
		{ match: (url) => stories.some((story) => url === hnItem(story.id)), json: { kids: [] } },
	] });
	await aside.getByText("Comments couldn’t be loaded.", { exact: true }).waitFor();
	const tools = aside.locator(".app-discussion-sort");
	assert(await tools.isHidden(), "failed reads leave no empty tools row");
	fail = false;
	assert.equal(await aside.getByRole("button", {name: "Retry comments"}).count(), 0);
	await page.evaluate(() => {
		const request = window.__gmXHR;
		const gate = new Promise(resolve => window.finishRefresh = resolve);
		window.__gmXHR = async options => {
			if (options.url.includes("hacker-news.firebaseio.com/v0/item/")) await gate;
			return request(options);
		};
	});
	await asideSources(aside).click();
	await aside.getByRole("button", {name: "Refresh discussions"}).click();
	assert(await waitFor(async () => await asideSources(aside).getAttribute("aria-busy") === "true", 2000));
	await page.evaluate(() => window.finishRefresh());
	await aside.getByText("No comments yet.", { exact: true }).waitFor();
	assert.notEqual(await asideSources(aside).getAttribute("aria-busy"), "true");
	assert.equal(await aside.locator(".app-topic-comment-body").count(), 0);
	assert(await tools.isHidden());
	assert(await asideSources(aside).isVisible());
});

test("automatic comments avoid social sessions even when those sources are enabled", async (t) => {
	const { page, context, aside, requests } = await openTopic(t, { signedIn: true });
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	assert.equal(context.pages().length, 1);
	assert.deepEqual(requests.filter(({ url }) => /(^|\.)reddit\.com$|^x\.com$/.test(new URL(url).hostname) || decodeURIComponent(url).includes(stories[0].url)), []);
	const x = await sourceThread(page, "https://x.com/ports/status/123456");
	await context.route("https://x.com/ports/status/123456", (route) => route.fulfill({ contentType: "text/html", body: "<p>Original post</p>" }));
	const opened = context.waitForEvent("page");
	await x.click();
	const original = await opened;
	await original.waitForURL("https://x.com/ports/status/123456");
	assert.equal(page.url(), address);
	await original.close();
});

test("a private Collection topic loads its known saved discussion IDs without sending bookmark URLs", async (t) => {
	const bookmarks = stories.map((story, i) => ({ ...story, url: "https://private" + i + ".example/notes?draft=" + i,
		title: ["Ceramic glazes for beginners", "Firing ceramic glazes without defects"][i] }));
	const app = await launchApp({ sharedStore: true, extraStories: bookmarks,
		settings: { sources: { hn: true, reddit: true }, updateCheck: false, sourceRefreshMinutes: 0 },
		values: {
			"HNewhere:collection_filed": true, "HNewhere:collected_migrated": true,
			"HNewhere:collected": bookmarks.map(({ url, title }) => ({ key: url.slice(8), url, title, addedAt: now * 1000, previewOnOpen: true })),
			"HNewhere:favorites": [...bookmarks.map((story) => ({ ...story, key: "hn:" + story.id, kind: "discussion",
				page: story.url.slice(8), permalink: threadURL(story.id), addedAt: now * 1000 })),
				{ ...bookmarks[0], source: "reddit", id: "priv007", key: "reddit:priv007", kind: "discussion",
					page: bookmarks[0].url.slice(8), permalink: "https://www.reddit.com/r/clay/comments/priv007/glazes/", addedAt: now * 1000 }],
		},
		responses: [{ match: (url) => url === api, status: 503 }],
	});
	t.after(() => app.browser.close());
	const { page, requests } = app;
	page.setDefaultTimeout(5000);
	await page.goto("https://backchnnl.app/");
	await page.locator('#app-rail [data-app-view="collection"]').click();
	await page.getByRole("tab", { name: "By topic", exact: true }).click();
	const card = page.locator(".app-topic-row").filter({ hasText: /ceramic glazes/i });
	const id = await card.getAttribute("data-shared-topic");
	await card.click();
	const aside = page.locator(".app-topic-discussions");
	const list = feedList(aside);
	await list.getByText(/Comment 1 on Ceramic glazes/i).waitFor();
	await list.getByText(/Comment 1 on Firing ceramic glazes/i).waitFor();
	assert(requests.filter(({ url }) => url.startsWith("https://hacker-news.firebaseio.com/")).every(({ anonymous }) => anonymous));
	assert.equal(page.url(), "https://backchnnl.app/");
	const placementRequests = requests.filter(({ url }) => url === api + "/placement");
	assert(placementRequests.every(({ method, anonymous, hasBody }) => method === "GET" && anonymous === true && hasBody === undefined));
	assert.deepEqual(requests.filter(({ url }) => url.startsWith(api) && url !== api + "/placement").map(({ url, method, anonymous, hasBody }) =>
		[url, method, anonymous, hasBody]), [[api, "GET", true, undefined]]);
	assert.equal(await page.locator('.app-topic-sources [data-topic-thread*="priv007"]').count(), 1);
	assert.equal(requests.some(({ url }) => [id, "priv007", ...bookmarks.map((story) => new URL(story.url).hostname)]
		.some((value) => decodeURIComponent(url).includes(value))), false);
});

test("the feed includes public Lobsters, Lemmy and Bluesky replies from their known permalinks", async (t) => {
	const threads = [
		{ source: "lobsters", url: "https://lobste.rs/s/h8r12/inspection", title: "Lobsters harbor thread", comments: 3 },
		{ source: "lemmy", url: "https://lemmy.world/post/112233", title: "Lemmy harbor thread", comments: 4 },
		{ source: "bsky", url: "https://bsky.app/profile/port.example/post/3lbview", title: "Port observer's thread", comments: 5 },
	];
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + did + "/app.bsky.feed.post/3lbview";
	const post = (uri, text) => ({ uri, author: { did, handle: "port.example" }, record: { text } });
	const expected = ["Lobsters inspection reply", "Lemmy inspection reply", "Bluesky inspection reply"];
	const { aside, requests } = await openTopic(t, { threads, enabled: { hn: false }, responses: [
		{ match: (url) => url === "https://lobste.rs/s/h8r12.json", json: { comments: [
			{ short_id: "entry", commenting_user: "shipwright", comment: "<p>" + expected[0] + "</p>" }] } },
		{ match: (url) => url.includes("/api/v3/comment/list?post_id=112233"), json: { comments: [
			{ comment: { id: 2, path: "0.2", content: expected[1] }, creator: { name: "captain" } }] } },
		{ match: (url) => url === "https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=port.example", json: { did } },
		{ match: (url) => url.includes("/app.bsky.feed.getPostThread?") && new URL(url).searchParams.get("uri") === uri,
			json: { thread: { post: post(uri, "An observer explains the inspection."), replies: [{post: post(uri + "r", expected[2])}] } } },
	] });
	const list = feedList(aside);
	for (const [index, thread] of threads.entries()) {
		const row = list.getByRole("listitem").filter({ hasText: expected[index] });
		await row.getByText(expected[index], { exact: true }).waitFor();
		const metrics = { source: thread.source, visible: true, centered: true, aligned: true, collapseIcons: 0 };
		assert.deepEqual(await discussionRowMetrics(row), metrics);
		await commentAction(row.getByRole("button", { name: "Comment actions" }));
		const detail = threadDetail(aside);
		await threadContent(detail).getByText(expected[index], { exact: true }).waitFor();
		assert.deepEqual(await discussionRowMetrics(detail.locator("[data-comment-key]").filter({ hasText: expected[index] })), metrics);
		assert.equal(await detail.locator(".app-topic-focus-banner .app-discussion-byline a").getAttribute("href"), thread.url);
		await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	}
	assert.equal(await aside.getByText("An observer explains the inspection.", { exact: true }).count(), 0);
	assert(requests.filter(({ url }) => /public\.api\.bsky\.app|lobste\.rs|lemmy\.world/.test(url)).every(({ method, anonymous, hasBody }) => method === "GET" && anonymous && hasBody === undefined));

	assert.equal(requests.some(({ url }) => decodeURIComponent(url).includes(stories[0].url)), false);
});
async function readTopicThread(t, discussion, responses, values = {}) {
	const script = await readFile(process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url), "utf8");
	const app = await launchApp({ sharedStore: true, values, responses,
		source: script.replace("init().catch(console.error);", "Object.assign(globalThis, { __readTopicThread: readAppTopicComments, __forgetTopicItems: forgetSyncedItems });") });
	t.after(() => app.browser.close());
	await app.page.goto("https://backchnnl.app/");
	await app.page.evaluate((discussion) => {
		window.__topicDiscussion = discussion;
		window.__topicPanel = { controller: new AbortController(), published: new Set([discussion.key]), actors: new Map(), revisions: new Map(), hnItems: new Map() };
	}, discussion);
	const read = (limit, automatic = true) => app.page.evaluate(async ([limit, automatic]) => {
		const data = await window.__readTopicThread(window.__topicPanel, window.__topicDiscussion, limit, automatic, () => true);
		return data && { more: data.more, failed: data.failed, deferred: data.deferred, rows: data.comments.map(({ comment, parent, depth }) => [comment.key, parent, depth]) };
	}, [limit, automatic]);
	return { ...app, read };
}

test("successive Hacker News reads retain the frontier through missing, deleted and deeply nested replies", async (t) => {
	const id = 9790, first = 979000, absent = 978900;
	const discussion = { source: "hn", key: "hn:" + id, id, rootKeys: [], commentCount: 81 };
	const responses = [
		{ match: (url) => url === hnItem(id), json: { id, type: "story", kids: [absent, first, first] } },
		{ match: (url) => url === hnItem(absent), text: "null" },
		...Array.from({ length: 81 }, (_, i) => ({
			match: (url) => url === hnItem(first + i),
			json: { id: first + i, type: "comment", by: "harborpilot", text: "Pier sounding " + i, time: now + i,
				parent: i ? first + i - 1 : id, kids: i === 80 ? [] : [first + i + 1], deleted: i === 0 },
		})),
	];
	const { read, requests } = await readTopicThread(t, discussion, responses);
	let previous = [];
	for (const limit of [8, 24, 48, 72, 100]) {
		const data = await read(limit);
		assert.equal(data.rows.length, Math.min(limit, 80));
		assert.deepEqual(data.rows.slice(0, previous.length), previous);
		assert.equal(data.more, limit < 80);
		previous = data.rows;
	}
	assert.deepEqual(previous.at(-1), ["hn:979080", "hn:979079", 80]);
	assert.equal(requests.filter(({ url }) => url.startsWith("https://hacker-news.firebaseio.com/")).length, 83);
});

test("sync forgets a Hacker News item being fetched before its old revision can refill the new reader", async (t) => {
	const discussion = { source: "hn", key: "hn:9700", id: 9700, rootKeys: [], commentCount: 1 };
	const id = 970000;
	let changed = false;
	const { read, page, requests } = await readTopicThread(t, discussion, [
		{ match: (url) => url === hnItem(9700), json: { id: 9700, type: "story", kids: [id] } },
		{ match: (url) => url === hnItem(id) && !changed, delay: 250, json: { id, type: "comment", parent: 9700, text: "Before sync" } },
		{ match: (url) => url === hnItem(id), json: { id, type: "comment", parent: 9700, text: "After sync" } },
	]);
	const previous = read(8);
	assert(await waitFor(() => requests.some(({ url }) => url === hnItem(id))));
	changed = true;
	const latest = await page.evaluate(async () => {
		const p = window.__topicPanel, d = window.__topicDiscussion;
		window.__forgetTopicItems([d], Array.from(p.hnItems.get(d.key) || []));
		p.revisions.set(d.key, 1);
		return (await window.__readTopicThread(p, d, 8, true, () => true, true)).comments[0].comment.bodyHTML;
	});
	assert.equal(latest, "After sync");
	assert.equal(await previous, null);
});

test("a partly failed Hacker News batch keeps successful siblings and retries only its failed child", async (t) => {
	const discussion = { source: "hn", key: "hn:9800", id: 9800, rootKeys: [], commentCount: 9 };
	const keys = [980010, 980011, 980012, 980013, 980014, 980015, 980016, 980017, 980018];
	let failed = false;
	const { read, requests } = await readTopicThread(t, discussion, [
		{ match: (url) => url === hnItem(9800), json: { id: 9800, type: "story", kids: keys } },
		{ match: (url) => url === hnItem(keys[1]) && !failed, get status() { failed = true; return 503; } },
		...keys.map((id) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", parent: 9800, text: "Dock comment " + id } })),
	]);
	const preview = await read(8);
	assert.equal(preview.rows.length, 8);
	const full = await read(18);
	assert.deepEqual(new Set(full.rows.map(([key]) => key)), new Set(keys.map((id) => "hn:" + id)));
	assert.equal(full.more, false);
	for (const id of keys) assert.equal(requests.filter(({ url }) => url === hnItem(id)).length, id === keys[1] ? 2 : 1);
});

test("a mostly deleted Hacker News thread bounds a single read and resumes after the inspected replies", async (t) => {
	const discussion = { source: "hn", key: "hn:9810", id: 9810, rootKeys: [], commentCount: 100 };
	const keys = Array.from({ length: 100 }, (_, i) => 981000 + i);
	const { read, requests } = await readTopicThread(t, discussion, [
		{ match: (url) => url === hnItem(9810), json: { id: 9810, type: "story", kids: keys } },
		...keys.map((id, i) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", parent: 9810, deleted: i < 95, text: "Dock comment " + id } })),
	]);
	const preview = await read(8);
	assert.equal(preview.rows.length, 0);
	assert(preview.more);
	assert(preview.deferred);
	assert(requests.length < 40, "a short preview inspects a bounded set of deleted comments");
	const full = await read(48);
	assert.equal(full.rows.length, 5);
	assert.equal(full.more, false);
	assert.equal(new Set(requests.map(({ url }) => url)).size, requests.length);
});

test("the inline thread keeps its continuation when an entire portion was removed", async (t) => {
	const keys = Array.from({ length: 191 }, (_, i) => 982000 + i);
	const { page, aside } = await openTopic(t, { responses: [
		{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, type: "story", kids: keys } },
		...keys.map((id, i) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", deleted: i < 190, text: "The final harbor report." } })),
	] });
	await (await sourceThread(page, threadURL(stories[0].id))).click();
	const detail = threadDetail(aside), more = detail.getByRole("button", { name: "Show more replies" });
	await detail.locator(".app-topic-thread-content:not([aria-busy])").waitFor();
	assert(await more.isVisible(), "the reader can pass an initial block of removed comments");
	for (let i = 0; i < 5 && await more.isVisible(); i++) {
		await more.click();
		await detail.locator(".more-replies:not([aria-busy])").waitFor({ state: "attached" });
	}
	await threadContent(detail).getByText("The final harbor report.", { exact: true }).waitFor();
	assert.equal(await more.isVisible(), false);
});

test("published archive pages reach hundreds of replies once across overlapping timestamp boundaries and a retry", async (t) => {
	const discussion = { source: "reddit", id: "dock01", key: "reddit:dock01", commentCount: 1200 };
	const rows = Array.from({ length: 221 }, (_, i) => ({
		id: "port" + i, parent_id: i && i % 3 ? "t1_port" + (i - i % 3) : "t3_dock01", link_id: "t3_dock01",
		created_utc: now + Math.floor(i / 3), author: "mariner", score: i % 9, body: "Tide gauge " + i,
	}));
	let args, fail = false;
	const archive = {
		match(url) { const parsed = new URL(url); args = parsed.searchParams; return parsed.pathname === "/api/comments/search"; },
		get status() { return fail && args.has("after") ? 503 : 200; },
		get json() {
			const limit = Number(args.get("limit"));
			if (limit > 100) return { error: "limit must be <=100" };
			const items = rows.filter((row) => !args.has("after") || row.created_utc > Number(args.get("after")));
			if (args.get("sort") !== "asc") items.reverse();
			return { data: items.slice(0, limit) };
		},
	};
	const { read, requests } = await readTopicThread(t, discussion, [archive]);
	const early = await read(8);
	assert.equal(early.rows.length, 8);
	fail = true;
	const partial = await read(120);
	assert(partial?.failed && partial.more, "the failed continuation can be retried");
	assert(partial.rows.length > early.rows.length, "all available replies survive a failed next page");
	fail = false;
	for (const limit of [120, 180, 240]) {
		const data = await read(limit);
		assert(data, "the archive continuation succeeds within the provider's page limit");
		assert.equal(data.rows.length, Math.min(limit, 221));
		assert.deepEqual(data.rows.slice(0, early.rows.length), early.rows);
		assert.equal(data.more, limit < 221);
		assert.equal(new Set(data.rows.map(([key]) => key)).size, data.rows.length);
		if (!data.more) assert.deepEqual(data.rows.find(([key]) => key === "reddit:port220"), ["reddit:port220", "reddit:port219", 1]);
	}
	const hits = requests.filter(({ url }) => new URL(url).hostname === "arctic-shift.photon-reddit.com");
	assert.equal(new Set(hits.map(({ url }) => url)).size, hits.length - 1, "only the failed archive page repeats");
	assert(hits.length <= 14 && hits.every(({ url, anonymous }) => anonymous && Number(new URL(url).searchParams.get("limit")) <= 100));
	assert.equal(requests.some(({ url }) => /^(?:www\.)?reddit\.com$/.test(new URL(url).hostname)), false);
});

test("a full second of archived Reddit comments switches to bounded branches without skipping timestamp ties", async (t) => {
	const discussion = { source: "reddit", id: "dock22", key: "reddit:dock22", commentCount: 500 };
	const rows = Array.from({ length: 121 }, (_, i) => ({ id: "tie" + i, link_id: "t3_dock22", body: "Report " + i, author: "pilot",
		parent_id: i === 118 ? "t1_tie0" : i === 119 ? "t1_tie118" : "t3_dock22", created_utc: now + (i === 120 ? 1 : 0) }));
	const node = (i, replies = "") => ({ kind: "t1", data: { ...rows[i], replies } });
	const more = (ids, count) => ({ kind: "more", data: { children: ids, count } });
	let args;
	const arc = {
		match(url) { const parsed = new URL(url); args = parsed; return parsed.hostname === "arctic-shift.photon-reddit.com"; },
		get json() {
			const query = args.searchParams;
			if (args.pathname.endsWith("/search")) {
				return { data: rows.filter((row) => !query.has("after") || row.created_utc > Number(query.get("after"))).slice(0, Number(query.get("limit"))) };
			}
			if (args.pathname.endsWith("/ids")) return { data: query.get("ids").split(",").map((id) => rows.find((row) => row.id === id)) };
			if (query.has("parent_id")) return { data: [node(118, { data: { children: [node(119)] } })] };
			return { data: [node(0, { data: { children: [more(["tie118"], 2)] } }), more(rows.slice(1, 118).concat(rows[120]).map(({ id }) => id), 118)] };
		},
	};
	const { read, requests } = await readTopicThread(t, discussion, [arc]);
	await read(8);
	await read(90);
	const full = await read(160);
	assert.equal(full.rows.length, 121);
	assert.deepEqual(full.rows.find(([key]) => key === "reddit:tie119"), ["reddit:tie119", "reddit:tie118", 2]);
	assert.equal(full.more, false);
	assert.equal(new Set(requests.map(({ url }) => url)).size, requests.length);
	assert(requests.length <= 8 && requests.every(({ anonymous }) => anonymous));
});

test("Lemmy page limits use the paged listing and preserve parents across pages", async (t) => {
	const discussion = { source: "lemmy", id: 77885, key: "lemmy:77885", commentCount: 400 };
	const rows = Array.from({ length: 325 }, (_, i) => ({ comment: { id: i + 1, post_id: discussion.id,
		path: i === 324 ? "0.1.325" : "0." + (i + 1), content: "Quay depth " + i }, creator: { name: "pilot" } }));
	let args;
	const listing = {
		match(url) { const parsed = new URL(url); args = parsed.searchParams; return parsed.pathname === "/api/v3/comment/list"; },
		get json() {
			const size = Number(args.get("limit")), page = Number(args.get("page") || 1);
			return { comments: args.has("max_depth") ? rows.slice(0, 300) : rows.slice((page - 1) * size, page * size) };
		},
	};
	const { read, requests } = await readTopicThread(t, discussion, [listing]);
	for (const limit of [8, 48, 128, 256, 400]) {
		const data = await read(limit);
		assert.equal(data.rows.length, Math.min(limit, 325));
		assert.equal(data.more, limit < 325);
		if (!data.more) assert.deepEqual(data.rows.at(-1), ["lemmy:325", "lemmy:1", 1]);
	}
	const pages = requests.filter(({ url }) => new URL(url).pathname === "/api/v3/comment/list");
	assert.equal(new Set(pages.map(({ url }) => url)).size, pages.length);
	assert(pages.every(({ url, anonymous }) => anonymous && Number(new URL(url).searchParams.get("limit")) <= 50));
});

test("Lemmy exhausts the last supported listing page without offering a failing continuation", async (t) => {
	const discussion = { source: "lemmy", id: 1199, key: "lemmy:1199", commentCount: 12000 };
	let args;
	const { read, requests } = await readTopicThread(t, discussion, [{
		match(url) { const parsed = new URL(url); args = parsed.searchParams; return parsed.pathname === "/api/v3/comment/list"; },
		get status() { return Number(args.get("page")) > 100 ? 400 : 200; },
		get json() {
			const limit = Number(args.get("limit")), page = Number(args.get("page"));
			return { comments: Array.from({ length: limit }, (_, i) => {
				const id = (page - 1) * limit + i + 1;
				return { comment: { id, post_id: 1199, path: "0." + id, content: "Port " + id }, creator: { name: "pilot" } };
			}) };
		},
	}]);
	let data;
	for (let i = 0; i < 40; i++) {
		data = await read(5500);
		if (!data?.deferred) break;
	}
	assert.equal(data?.rows.length, 5000);
	assert.equal(data.more, false);
	assert.equal(requests.length, 100);
});

test("overlapping feed and detail reads share a busy Lobsters story payload", async (t) => {
	const discussion = { source: "lobsters", key: "lobsters:dock55", id: "dock55", commentCount: 125 };
	const comments = Array.from({ length: 125 }, (_, i) => ({ short_id: "c" + i, commenting_user: "pilot", comment: "<p>Port " + i + "</p>",
		parent_comment: i === 124 ? "c0" : null }));
	const { read, requests } = await readTopicThread(t, discussion, [
		{ match: (url) => url === "https://lobste.rs/s/dock55.json", delay: 80, json: { short_id: discussion.id, comments } },
	]);
	const [preview, detail, next] = await Promise.all([read(8), read(48, false), read(24)]);
	assert.equal(preview.rows.length, 8);
	assert.deepEqual(detail.rows.slice(0, 24), next.rows);
	const full = await read(160);
	assert.equal(full.rows.length, 125);
	assert.deepEqual(full.rows.at(-1), ["lobsters:c124", "lobsters:c0", 1]);
	assert.equal(full.more, false);
	assert.equal(requests.filter(({ url }) => url === "https://lobste.rs/s/dock55.json").length, 1);
});

test("Bluesky continues a deep reply branch at the last returned post and stops at a blocked branch", async (t) => {
	const actor = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + actor + "/app.bsky.feed.post/port";
	const discussion = { source: "bsky", id: uri + 0, key: "bsky:" + uri + 0, actor, rkey: "port0", articleURL: stories[0].url };
	let args;
	const provider = {
		match(url) { const parsed = new URL(url); args = parsed.searchParams; return parsed.pathname.endsWith("app.bsky.feed.getPostThread"); },
		get json() {
			const start = Number(args.get("uri").slice(uri.length)), depth = Number(args.get("depth"));
			if (start === 27) return { thread: { $type: "app.bsky.feed.defs#blockedPost", uri: uri + start, blocked: true } };
			let node;
			for (let i = Math.min(27, start + depth); i >= start; i--) {
				node = { post: { uri: uri + i, replyCount: 1, author: { did: actor, handle: "port.example" }, record: { text: "Reading " + i } },
					...(node ? { replies: [node] } : {}) };
			}
			return { thread: node };
		},
	};
	const { read, requests } = await readTopicThread(t, discussion, [provider]);
	for (const limit of [4, 12, 24, 30]) {
		const data = await read(limit);
		assert.equal(data.rows.length, Math.min(27, limit));
		assert.equal(data.more, limit < 27);
	}
	const hits = requests.filter(({ url }) => new URL(url).pathname.endsWith("app.bsky.feed.getPostThread"));
	assert.equal(new Set(hits.map(({ url }) => new URL(url).searchParams.get("uri"))).size, hits.length);
	assert(hits.every(({ anonymous }) => anonymous));
});

test("Bluesky opens a partly returned branch once to collect its omitted siblings", async (t) => {
	const actor = "did:plc:abcdefghijklmnopqrstuvwx";
	const base = "at://" + actor + "/app.bsky.feed.post/";
	const make = (id, count, replies = []) => ({ post: { uri: base + id, replyCount: count, author: { did: actor, handle: "port.example" },
		record: { text: "Harbor " + id } }, replies });
	const discussion = { source: "bsky", key: "bsky:" + base + "rdf", id: base + "rdf", articleURL: stories[0].url, actor, rkey: "rdf" };
	const { read, requests } = await readTopicThread(t, discussion, [
		{ match: (url) => new URL(url).searchParams.get("uri") === base + "rdf", json: { thread: make("rdf", 1, [make("a", 2, [make("b", 0)])]) } },
		{ match: (url) => new URL(url).searchParams.get("uri") === base + "a", json: { thread: make("a", 2, [make("b", 0), make("c", 0)]) } },
	]);
	const full = await read(8);
	assert.equal(full.rows.length, 3);
	assert.deepEqual(full.rows.at(-1), ["bsky:" + actor + "/c", "bsky:" + actor + "/a", 1]);
	assert.equal(full.more, false);
	assert.equal(requests.length, 2);
});

test("an incomplete local X snapshot traverses all saved replies and exhausts its inaccessible continuation", async (t) => {
	const discussion = { source: "x", key: "x:12", id: "12", articleURL: stories[0].url };
	const records = Array.from({ length: 63 }, (_, i) => ({
		source: "x", id: String(12 + i), key: "x:" + (12 + i), author: "port", bodyHTML: "Tide report " + i,
		replyKeys: i === 62 ? ["x:999"] : ["x:" + (13 + i)],
	}));
	const values = { "HNewhere:thread_cache:x:maritime.example/inspection": { version: 1, at: Date.now(),
		rootKeys: ["x:12"], rootTimes: [], incomplete: true, rootMore: { ids: ["unknown"], count: 77 },
		comments: Object.fromEntries(records.map((comment) => [comment.key, comment])) } };
	const { read, requests } = await readTopicThread(t, discussion, [], values);
	assert.equal((await read(8)).rows.length, 8);
	const full = await read(100);
	assert.equal(full.rows.length, 62);
	assert.equal(full.more, false);
	assert.deepEqual(full.rows.at(-1), ["x:74", "x:73", 61]);
	assert.equal(requests.some(({ url }) => /(^|\.)x\.com$/.test(new URL(url).hostname)), false);
});

test("published Reddit replies load by post ID from the anonymous archive without a social session", async (t) => {
	const getArchive = (url) => new URL(url).hostname === "arctic-shift.photon-reddit.com";
	const supplied = "The archive lists the change in tidal height.";
	const { aside, requests, context } = await openTopic(t, { signedIn: true, enabled: { hn: false, x: false },
		responses: [{ match: getArchive, json: { data: [
			{ id: "tide1", link_id: "t3_abcde", author: "surveyor", created_utc: now, body: supplied },
			{ id: "outside", link_id: "t3_other", author: "wrong-thread", body: "From an unrelated submission." },
		] } }] });
	await feedList(aside).getByText(supplied, { exact: true }).waitFor();
	assert.equal(await aside.getByText("From an unrelated submission.").count(), 0);
	const arctic = requests.filter(({ url }) => getArchive(url));
	assert.equal(arctic.length, 1);
	const endpoint = new URL(arctic[0].url);
	assert.equal(endpoint.pathname, "/api/comments/search");
	assert.equal(endpoint.searchParams.get("link_id"), "abcde");
	assert(Number(endpoint.searchParams.get("limit")) > 0 && Number(endpoint.searchParams.get("limit")) <= 50);
	assert.equal(arctic[0].anonymous, true);
	assert.equal(arctic[0].method, "GET");
	assert.equal(arctic[0].hasBody, undefined);
	assert.equal(requests.some(({ url }) => /(^|\.)reddit\.com$/.test(new URL(url).hostname) || decodeURIComponent(url).includes(stories[0].url)), false);
	assert.equal(context.pages().length, 1);
});

test("cached X replies remain available without accessing X or showing the original post", async (t) => {
	const root = { source: "x", key: "x:123456", id: "123456", author: "ports", bodyHTML: "Original X post", replyKeys: ["x:123459"] };
	const reply = { source: "x", key: "x:123459", id: "123459", author: "pilot", createdAt: now, bodyHTML: "An actual saved X reply", replyKeys: [] };
	const values = { "HNewhere:thread_cache:x:maritime.example/inspection": { version: 1, at: Date.now(),
		rootKeys: [root.key], rootTimes: [], comments: { [root.key]: root, [reply.key]: reply } } };
	const { aside, requests } = await openTopic(t, { signedIn: true, enabled: { hn: false, reddit: false }, values });
	const row = feedList(aside).getByRole("listitem").filter({ hasText: "An actual saved X reply" });
	await row.getByText("An actual saved X reply").waitFor();
	assert.equal(await aside.getByText("Original X post").count(), 0);
	assert.equal(await row.getByRole("link", { name: "Open comment on X in a new tab" }).getAttribute("href"), "https://x.com/pilot/status/123459");
	await commentAction(row.getByRole("button", { name: "Comment actions" }));
	await threadContent(threadDetail(aside)).getByText("An actual saved X reply").waitFor();
	assert.equal(requests.some(({ url }) => /(^|\.)x\.com$/.test(new URL(url).hostname)), false);
});

test("a Bluesky post with zero replies never appears as a comment", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const thread = { source: "bsky", url: "https://bsky.app/profile/" + did + "/post/rootonly", title: "Shared harbor report", comments: 1 };
	const uri = "at://" + did + "/app.bsky.feed.post/rootonly";
	const { aside, requests } = await openTopic(t, { threads: [thread], enabled: { hn: false }, responses: [
		{ match: (url) => url.includes("app.bsky.feed.getPostThread") && new URL(url).searchParams.get("uri") === uri,
			json: { thread: { post: { uri, author: { did, handle: "port.example" }, record: { text: "Here is the original article." }, replyCount: 0 }, replies: [] } } },
	] });
	await aside.getByText("No comments yet.", { exact: true }).waitFor();
	assert.equal(await aside.locator(".app-topic-comment-body").count(), 0);
	assert.equal(await aside.getByText("Here is the original article.").count(), 0);
	assert.equal(requests.filter(({ url }) => url.startsWith("https://public.api.bsky.app/")).length, 1);
});


test("the first page samples every enabled discussion source even when a provider reported zero replies", async (t) => {
	const additional = Array.from({ length: 8 }, (_, i) => ({ source: "hn", url: threadURL(71000 + i),
		title: "Harbor survey from station " + i, comments: 120 - i }));
	const responses = additional.flatMap((_, i) => {
		const id = 71000 + i;
		const kids = Array.from({ length: 9 }, (_, j) => id * 100 + j);
		return [{ match: (url) => url === hnItem(id), json: { id, kids } },
			...kids.map((kid) => ({ match: (url) => url === hnItem(kid), json: { id: kid, by: "observer", time: now, text: "Reading " + kid } }))];
	});
	const text = "The harbor launch found the missing measurement.";
	const { aside, requests } = await openTopic(t, { phone: true, threads: [...additional,
		{ source: "lemmy", url: "https://lemmy.world/post/112233", title: "Independent checks", comments: 0 }], responses: [...responses,
		{ match: (url) => url.includes("/api/v3/comment/list?post_id=112233"), json: { comments: [
			{ comment: { id: 74, path: "0.74", content: text }, creator: { name: "pilot" }, counts: { score: 33 } }] } },
	] });
	await feedList(aside).getByText(text, { exact: true }).waitFor();
	assert(requests.some(({ url }) => url.includes("/api/v3/comment/list?post_id=112233")));
});

const harborBrief = [
	"Inspectors surveyed each entrance to the harbor at low tide. They used soundings from the pilot boat to check the measurements recorded by the shore stations.",
	"The first report covers the north entrance. The current there moves sand across the navigation channel between surveys, so the published depth can change throughout the season.",
	"The second report compares the observations made across the channel. The pilots will make another pass at high tide before the harbor authority revises its charts.",
];

test("a sparse topic checks a bounded group of public posts and continues when the reader reaches the discussion", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const threads = Array.from({ length: 10 }, (_, i) => ({ source: "bsky", url: "https://bsky.app/profile/" + did + "/post/root" + i,
		title: "Shared harbor report " + i, comments: 0 }));
	const asPost = (uri, text) => ({ uri, author: { did, handle: "port.example" }, record: { text } });
	const responses = threads.map((thread, i) => {
		const uri = "at://" + did + "/app.bsky.feed.post/root" + i;
		return { match: (url) => new URL(url).searchParams.get("uri") === uri,
			json: { thread: { post: asPost(uri, thread.title), replies: i === 8 ? [{ post: asPost(uri + "reply", "A reply to the ninth known thread.") }] : [] } } };
	});
	const { page, aside, requests } = await openTopic(t, { phone: true, viewport: { width: 320, height: 320 }, brief: harborBrief, threads, enabled: { hn: false }, responses });
	const sent = () => requests.filter(({ url }) => url.includes("app.bsky.feed.getPostThread"));
	await aside.getByText("No replies found in the discussions checked.", { exact: true }).waitFor();
	assert.equal(sent().length, 8);
	assert.equal(await aside.locator(".app-topic-comment-body").count(), 0);
	await page.mouse.move(120, 174);
	await page.mouse.wheel(0, 180);
	await feedList(aside).getByText("A reply to the ninth known thread.", { exact: true }).waitFor();
	assert(sent().length > 8 && sent().length <= 10);
});

test("a visible empty feed waits for another scroll before checking more sparse discussions", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const threads = Array.from({ length: 27 }, (_, i) => ({ source: "bsky", comments: 0, title: "Survey " + i,
		url: "https://bsky.app/profile/" + did + "/post/check" + String(i).padStart(2, "0") }));
	const responses = threads.map((thread, i) => {
		const uri = "at://" + did + "/app.bsky.feed.post/" + thread.url.split("/").pop();
		const post = (uri, text) => ({ uri, author: { did, handle: "port.example" }, record: { text } });
		return { match: (url) => new URL(url).searchParams.get("uri") === uri, json: { thread: { post: post(uri, thread.title),
			replies: i === 25 ? [{ post: post(uri + "r", "A surveyor replied to the later report.") }] : [] } } };
	});
	const { page, aside, requests } = await openTopic(t, { phone: true, viewport: { width: 320, height: 320 }, brief: harborBrief, threads, enabled: { hn: false }, responses });
	const checked = () => requests.filter(({ url }) => url.includes("app.bsky.feed.getPostThread")).length;
	const status = aside.getByText("No replies found in the discussions checked.", { exact: true });
	await status.waitFor();
	await page.mouse.move(120, 174);
	await page.mouse.wheel(0, 180);
	assert(await waitFor(() => checked() >= 16));
	assert.equal(await waitFor(() => checked() > 16, 600), false, "an unmoving page does not scan every empty discussion");
	for (const expected of [24, 27]) {
		if (checked() >= expected) continue;
		await status.scrollIntoViewIfNeeded();
		const rect = await status.boundingBox();
		await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
		await page.mouse.wheel(0, 250);
		assert(await waitFor(() => checked() >= expected));
	}
	await feedList(aside).getByText("A surveyor replied to the later report.", { exact: true }).waitFor();
});

test("a hidden member and deleted comments do not appear in the feed or its source requests", async (t) => {
	const removed = 976001, placeholder = 976002, useful = 976003;
	const hidden = stories[1];
	const { aside, requests } = await openTopic(t, { values: { "HNewhere:hidden_stories": [{ key: hidden.url.slice(8), url: hidden.url, title: hidden.title }] },
		responses: [
			{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, kids: [removed, placeholder, useful] } },
			{ match: (url) => url === hnItem(removed), json: { id: removed, deleted: true, by: "gone", text: "Deleted for privacy." } },
			{ match: (url) => url === hnItem(placeholder), json: { id: placeholder, by: "gone", text: "<p>[removed]</p>" } },
			{ match: (url) => url === hnItem(useful), json: { id: useful, by: "salvor", text: "<p>The channel was marked at high tide.</p>" } },
		] });
	const list = feedList(aside);
	await list.getByText("The channel was marked at high tide.").waitFor();
	assert.equal(await list.getByRole("listitem").count(), 1);
	assert.equal(requests.some(({ url }) => url === hnItem(hidden.id)), false);
	assert.doesNotMatch(await list.textContent(), /Deleted for privacy|\[removed\]|gone/);
});

for (const [name, values] of [
	["off tier", { "HNewhere:reddit_tier": { tier: "off", timestamp: Date.now() } }],
	["cooldown", { "HNewhere:reddit_poll": { until: Date.now() + 600000, status: "limited" } }],
]) {
	test("Reddit's " + name + " suppresses archive traffic while another source still supplies replies", async (t) => {
		const { aside, requests } = await openTopic(t, { signedIn: true, values });
		await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
		assert.equal(requests.some(({ url }) => /reddit\.com$/.test(new URL(url).hostname)), false);
	});
}

test("a comment request finishing after opening a source article leaves that article in place", async (t) => {
	const { page, aside } = await openTopic(t, { holdURL: hnItem(stories[1].id) });
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	await page.getByRole("tab", { name: "By link", exact: true }).click();
	await page.locator("#app-list-body").getByRole("link", { name: stories[0].title, exact: true }).click();
	assert(await waitFor(async () => (await page.locator("#app-article-open").getAttribute("href")) === stories[0].url));
	await page.evaluate(() => window.__releaseTopicResponse());
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	assert.equal(await page.locator(".app-topic-discussions").count(), 0);
	assert.equal(await page.locator("#app-article-open").getAttribute("href"), stories[0].url);
});

test("a public front-page Reddit post opens its archive when the Worker lists only its article", async (t) => {
	const posted = { ...stories[1], source: "reddit", id: "port002", key: stories[1].url.slice(8), site: "r/technology",
		permalink: "https://www.reddit.com/r/technology/comments/port002/harbor/", descendants: 100, kind: "discussion" };
	const values = { "HNewhere:frontpage_feed:technology/reddit/subreddits/technology+Futurology": { timestamp: Date.now(), stories: [posted] } };
	const { page, aside, requests } = await openTopic(t, { signedIn: true, values, responses: [
		{ match: (url) => new URL(url).hostname === "arctic-shift.photon-reddit.com" && new URL(url).searchParams.get("link_id") === "port002",
			json: { data: [{ id: "berth", link_id: "t3_port002", author: "pilot", body: "The berth was open during inspection." }] } },
	] });
	await (await sourceThread(page, posted.permalink)).waitFor();
	await feedList(aside).getByText("The berth was open during inspection.", { exact: true }).waitFor();
	const reads = requests.filter(({ url }) => new URL(url).searchParams.get("link_id") === "port002");
	assert.equal(reads.length, 1);
	assert(reads[0].anonymous && reads[0].method === "GET" && reads[0].hasBody === undefined);
	assert.equal(requests.some(({ url }) => decodeURIComponent(url).includes(stories[1].url)), false);
});

test("a missing comment response is reported as unavailable", async (t) => {
	const { aside } = await openTopic(t, { responses: [
		{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, kids: [978012] } },
		{ match: (url) => url === hnItem(978012), status: 503 },
		{ match: (url) => url === hnItem(stories[1].id), json: { id: stories[1].id, kids: [] } },
	] });
	await aside.getByText("Comments couldn’t be loaded.", { exact: true }).waitFor();
	assert.equal(await aside.locator(".app-topic-comment-body").count(), 0);
});

test("clearing focus after a full Reddit read restores the original archived reply and focus", async (t) => {
	const raw = (id, body) => ({ id, body, link_id: "t3_abcde", parent_id: "t3_abcde", author: "bridgepilot", created_utc: now });
	const archived = Array.from({ length: 12 }, (_, i) => raw("saved" + i, "Archived observation " + i));
	const children = Array.from({ length: 10 }, (_, i) => ({ kind: "t1", data: raw("full" + i, "Full conversation reply " + i) }));
	const { aside, page } = await openTopic(t, { signedIn: true, enabled: { hn: false, x: false }, responses: [
		{ match: (url) => url.includes("/api/comments/search?"), json: { data: archived } },
		{ match: (url) => url.includes("/api/comments/tree?"), json: { data: children } },
		{ match: (url) => new URL(url).hostname === "www.reddit.com" && url.includes("/comments/abcde/") && url.includes(".json"), json: [null, { data: { children } }] },
	] });
	const list = feedList(aside);
	const original = list.getByRole("listitem").filter({ hasText: "Archived observation 0" }).getByRole("button", { name: "Comment actions" });
	await original.focus();
	const keys = await list.locator(".app-topic-comment-source").evaluateAll((links) => links.map((link) => link.href));
	await commentAction(original);
	const detail = threadDetail(aside);
	await threadContent(detail).getByText("Archived observation 0", { exact: true }).waitFor();
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	await list.waitFor();
	assert.deepEqual(await list.locator(".app-topic-comment-source").evaluateAll((links) => links.map((link) => link.href)), keys);
	assert(await original.evaluate((node) => node.getRootNode().activeElement === node));
});

const asideSort = (aside) => aside.getByRole("button", { name: /^Sort (Best|Oldest|Newest)$/ });
const asideSources = (aside) => aside.getByRole("button", { name: /discussion sources/i });

test("the topic header matches the regular discussion header's controls and alignment", async (t) => {
	const { page, aside } = await openTopic(t, { viewport: {width: 1600, height: 850} });
	const measure = (button) => {
		const bar = button.closest("aside, header");
		const sort = bar.querySelector(".settings-select-toggle");
		const left = sort.getBoundingClientRect(), right = button.getBoundingClientRect();
		const heading = bar.querySelector("h2")?.getBoundingClientRect();
		const inset = bar.getBoundingClientRect().left + parseFloat(getComputedStyle(bar).paddingLeft);
		const size = (node, box) => [box.width, box.height, getComputedStyle(node).borderTopLeftRadius, getComputedStyle(node).borderTopWidth];
		const compose = bar.querySelector("#app-bar-compose").getBoundingClientRect();
		const noSearch = !bar.querySelector("input[type=search]");
		const aligned = (a, b) => a.right <= b.left && Math.abs((a.top + a.bottom - b.top - b.bottom) / 2) <= 2;
		return { buttons: [size(sort, left), size(button, right)],
			headerAligned: !bar.querySelector(".discussion-close") && aligned(heading, right) && Math.abs(heading.left - inset) < 1,
			toolsAligned: noSearch && aligned(right, left) && aligned(left, compose) && left.width === right.width && left.height === right.height };
	};
	const sources = asideSources(aside);
	await asideSort(aside).waitFor();
	const topic = await sources.evaluate(measure);
	const divider = aside.locator(".app-topic-divider");
	assert.equal(await divider.evaluate(node => getComputedStyle(node, "::after").content), "none");
	const box = await divider.boundingBox();
	const header = await sources.evaluate(button => {
		const rect = button.closest("header").getBoundingClientRect();
		return {left: rect.left, right: rect.right};
	});
	const panel = await aside.boundingBox();
	assert(Math.abs(header.left - box.x - box.width / 2) <= 1, JSON.stringify({header, box}));
	assert(Math.abs(header.right - panel.x - panel.width) <= 1);
	await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
	await page.mouse.down();
	await page.mouse.move(box.x - 30, box.y + box.height/2, {steps: 4});
	await page.mouse.up();
	assert((await divider.boundingBox()).x < box.x - 15);
	const regular = await launchApp({ sharedStore: true, settings: { sources: { hn: true }, frontPageMode: "sources", updateCheck: false } });
	t.after(() => regular.browser.close());
	await regular.page.goto("https://backchnnl.app/");
	await regular.page.locator("#app-list-body .browse-title-link").first().click();
	await regular.page.locator("#comments-content .comment[data-comment-id]").first().waitFor();
	await regular.page.locator("#panel .page-header-disclosure[aria-busy=true]").waitFor({ state: "hidden" });
	await regular.page.locator("#panel .discussion-loading").waitFor({ state: "hidden" });
	const sidebar = await regular.page.locator("#app-discussion-meta .page-header-disclosure:visible").evaluate(measure);
	assert.deepEqual(topic.buttons, sidebar.buttons);
	for (const metrics of [topic, sidebar]) {
		assert(metrics.headerAligned);
		assert(metrics.toolsAligned);
	}
	assert(await sources.evaluate((button) => button.textContent.trim() === "" && Boolean(button.title)));
});

for (const [width, withoutPopover, paper] of [[1280, false, "paper"], [320, false, "night"], [320, true, "sepia"]]) {
	test(`the topic Sources menu fits at ${width}px in ${paper}${withoutPopover ? " without native popovers" : ""} and its last discussion is reachable`, async (t) => {
		const threads = Array.from({ length: 16 }, (_, i) => ({ source: "hn", url: threadURL(92000 + i),
			title: "Harbor inspection report from the coast guard, field office " + (i + 1), comments: 1 }));
		const { page, aside } = await openTopic(t, { phone: width === 320, threads, values: { "HNewhere:reader_page": paper } });
		if (withoutPopover) {
			await page.addInitScript(() => { delete HTMLElement.prototype.showPopover; });
			await page.reload();
			await openPhoneDiscussion(page);
		}
		await page.setViewportSize({ width, height: width === 320 ? 450 : 600 });
		await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
		const sources = asideSources(aside);
		assert(await aside.locator(".discussion-switch").evaluate(tabs => {
			const header = tabs.closest("header");
			const start = header.getBoundingClientRect().left + parseFloat(getComputedStyle(header).paddingLeft);
			return Math.abs(tabs.getBoundingClientRect().left - start) < 1 &&
				tabs.getBoundingClientRect().right <= header.querySelector(".app-discussion-actions").getBoundingClientRect().left;
		}));
		await sources.click();
		const menu = aside.getByRole("group", { name: "Filter discussions by source" });
		if (withoutPopover) assert(await page.locator("#app-bar-back").isHidden(), "the floating Back button yields to the open menu");
		const revealLast = async () => {
			if (width === 320) {
				const settled = () => menu.evaluate(el => Promise.all(el.getAnimations({subtree:true}).map(a => a.finished.catch(()=>{}))));
				await menu.locator('[data-next="source:hn"]').click();
				await settled();
				const lastThread = menu.locator(".source-level:visible .source-next").last();
				await lastThread.scrollIntoViewIfNeeded();
				await lastThread.click();
				await settled();
			} else await menu.getByRole("button", { name: /Hacker News discussions/ }).click();
		};
		await revealLast();
		const last = menu.getByRole("checkbox").last();
		await menu.evaluate((el) => { el.scrollTop = el.scrollHeight; });
		const geometry = await menu.evaluate((el) => {
			const pane = el.closest(".app-topic-discussion-scroll").getBoundingClientRect();
			const box = el.getBoundingClientRect(), last = [...el.querySelectorAll("input")].filter(node=>node.getClientRects().length).at(-1).getBoundingClientRect();
			const hit = el.getRootNode().elementFromPoint(last.x + last.width / 2, last.y + last.height / 2);
			let edgesReachable = true;
			for (let y = box.top + 14; y < box.bottom - 6; y += 12) {
				for (const x of [box.left + 16, box.right - 16]) edgesReachable &&= el.contains(el.getRootNode().elementFromPoint(x, y));
			}
			return { width: Math.round(box.width), within: box.left >= Math.max(0, pane.left) && box.right <= Math.min(innerWidth, pane.right) + 1 &&
				box.top >= Math.max(0, pane.top) && box.bottom <= Math.min(innerHeight, pane.bottom) + 1,
				usable: edgesReachable && el.contains(hit) && el.scrollWidth <= el.clientWidth + 1 };
		});
		assert.deepEqual(geometry, { width: width === 320 ? 208 : 280, within: true, usable: true });
		await last.uncheck();
		assert.equal(await last.isChecked(), false);
		await last.press("Escape");
		assert(await menu.isHidden());
		if (withoutPopover) assert(await aside.locator(".app-discussion-close").isVisible());
		assert(await sources.evaluate((el) => el.matches(":focus")));
		await sources.press("Enter");
		if (width === 320) await revealLast();
		assert(!(await last.isChecked()));
		if (width === 320) assert(await menu.locator(".menu-back:visible").evaluate(el => el.matches(":focus")));
		else assert(await last.evaluate((input) => input.matches(":focus")));
		assert(await waitFor(() => last.evaluate((input) => {
			const row = input.getBoundingClientRect();
			return input.getRootNode().elementFromPoint(row.x + row.width / 2, row.y + row.height / 2) === input;
		})), "the focused discussion is still reachable after reopening the menu");
	});
}

test("scrolling phone comments dismisses Sources and keeps the discussion toolbar visible", async (t) => {
	const { page, aside } = await openTopic(t, { phone: true });
	const toggle = asideSources(aside);
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	await toggle.click();
	const menu = aside.getByRole("group", { name: "Filter discussions by source" });
	await menu.waitFor();
	await toggle.evaluate((el) => el.closest(".app-topic-discussion-scroll").scrollBy(0, 160));
	assert(await toggle.evaluate(el => el.getBoundingClientRect().top >= el.closest(".app-topic-discussion-scroll").getBoundingClientRect().top));
	await menu.waitFor({ state: "hidden" });
	assert.equal(await toggle.getAttribute("aria-expanded"), "false");
});

test("Best places the leading HN, Reddit and Lemmy replies together across article links", async (t) => {
	const lemmy = { sourceIndex: 1, source: "lemmy", url: "https://lemmy.world/post/112233", title: "Pilot reports", comments: 2 };
	const { aside } = await openTopic(t, { signedIn: true, enabled: { x: false }, threads: [lemmy],
		values: { "HNewhere:seen_comments": { "hn:9741": now - 300 } }, responses: [
			{ match: (url) => url === hnItem(9741), json: { id: 9741, kids: [982101, 982102] } },
			{ match: (url) => url === hnItem(9742), json: { id: 9742, kids: [] } },
			{ match: (url) => url === hnItem(982101), json: { id: 982101, type: "comment", by: "pilot", time: now - 600, text: "First HN sounding" } },
			{ match: (url) => url === hnItem(982102), json: { id: 982102, type: "comment", by: "pilot", time: now - 120, text: "Second HN sounding" } },
			{ match: (url) => new URL(url).searchParams.get("link_id") === "abcde", json: { data: [
				{ id: "bridge", link_id: "t3_abcde", parent_id: "t3_abcde", author: "surveyor", body: "Reddit bridge survey", score: 9000, created_utc: now - 700 },
				{ id: "wharf", link_id: "t3_abcde", parent_id: "t1_bridge", author: "sailor", body: "Reddit wharf correction", score: 19000, created_utc: now - 500 },
			] } },
			{ match: (url) => new URL(url).searchParams.get("post_id") === "112233", json: { comments: [
				{ comment: { id: 81, path: "0.81", content: "Lemmy berth question" }, creator: { name: "captain" }, counts: { score: 0 } },
				{ comment: { id: 82, path: "0.81.82", content: "Lemmy berth measurements" }, creator: { name: "pilot" }, counts: { score: 2 } },
			] } },
		] });
	const list = feedList(aside);
	const bodies = () => list.locator(".app-topic-comment-body").allTextContents();
	assert(await waitFor(async () => (await bodies()).length === 6));
	const best = await bodies();
	assert.deepEqual(new Set(best.slice(0, 3)), new Set(["First HN sounding", "Reddit wharf correction", "Lemmy berth measurements"]));
	await asideSort(aside).click();
	await aside.getByRole("menuitemcheckbox", { name: "Prioritize unread comments" }).click();
	assert(await waitFor(async () => (await bodies())[0] === "Second HN sounding"));
	await asideSort(aside).click();
	await aside.getByRole("menuitemcheckbox", { name: "Prioritize unread comments" }).click();
	assert(await waitFor(async () => (await bodies()).join() === best.join()));
});

test("Best uses Lobsters votes, Bluesky likes and replies, and replies observed in an X snapshot", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + did + "/app.bsky.feed.post/";
	const sky = (id, text, likes, replies) => ({ post: { uri: uri + id, author: { did, handle: "port.example" },
		record: { text, createdAt: new Date((now - 600) * 1000).toISOString() }, likeCount: likes, replyCount: replies } });
	const x = (id, bodyHTML, replyKeys) => ({ source: "x", id, key: "x:" + id, bodyHTML, author: "pilot", score: null, createdAt: now - 500, replyKeys });
	const saved = [x("123456", "Original harbor post", ["x:123457", "x:123458"]), x("123457", "X harbor notice", []),
		x("123458", "X harbor answer", ["x:123459"]), x("123459", "X follow-up", [])];
	const { aside } = await openTopic(t, { signedIn: true, enabled: { hn: false, reddit: false }, threads: [
		{ source: "lobsters", url: "https://lobste.rs/s/h8r12/inspection", title: "Harbor surveying tools", comments: 2 },
		{ sourceIndex: 1, source: "bsky", url: "https://bsky.app/profile/" + did + "/post/report", title: "Sailors report", comments: 3 },
	], values: { "HNewhere:thread_cache:x:maritime.example/inspection": { version: 1, at: Date.now(), rootKeys: [saved[0].key], rootTimes: [],
		comments: Object.fromEntries(saved.map((row) => [row.key, row])) } }, responses: [
		{ match: (url) => url === "https://lobste.rs/s/h8r12.json", json: { comments: [
			{ short_id: "question", commenting_user: "pilot", comment: "<p>Lobsters survey question</p>", score: 1 },
			{ short_id: "answer", parent_comment: "question", commenting_user: "engineer", comment: "<p>Lobsters corrected calculation</p>", score: 4 },
		] } },
		{ match: (url) => new URL(url).searchParams.get("uri") === uri + "report", json: { thread: { ...sky("report", "Harbor report", 40, 3), replies: [
			sky("sky1", "Bluesky passing mention", 0, 0), sky("sky2", "Bluesky chart", 7, 0),
			{ ...sky("sky3", "Bluesky chart discussion", 7, 4), replies: [
				{ $type: "app.bsky.feed.defs#blockedPost", uri: uri + "hidden", blocked: true, author: { did } },
			] },
		] } } },
	] });
	const list = feedList(aside);
	assert(await waitFor(async () => (await list.locator(".app-topic-comment-source").evaluateAll((nodes) =>
		new Set(nodes.map((link) => new URL(link.href).hostname)).size)) === 3));
	const bodies = await list.locator(".app-topic-comment-body").allTextContents();
	assert.deepEqual(new Set(bodies.slice(0, 3)), new Set(["Lobsters corrected calculation", "Bluesky chart discussion", "X harbor answer"]));
});

test("several discussions on one platform leave room for a smaller source's second reply in Best", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + did + "/app.bsky.feed.post/";
	const sky = (id, text, likes) => ({ post: { uri: uri + id, author: { did, handle: "port.example" }, record: { text }, likeCount: likes } });
	const threads = ["port1", "port2", "port3", "port4"].map((id, i) => ({ sourceIndex: i % 2, source: "lobsters",
		url: "https://lobste.rs/s/" + id + "/harbor", title: "Survey " + id, comments: 1 }));
	threads.push({ sourceIndex: 1, source: "bsky", url: "https://bsky.app/profile/" + did + "/post/inlet", title: "Inlet observer", comments: 2 });
	const results = [];
	for (const reverse of [false, true]) {
		const { aside } = await openTopic(t, { threads: reverse ? [...threads].reverse() : threads, enabled: { hn: false },
			responses: [
				{ match: (url) => new URL(url).searchParams.get("uri") === uri + "inlet", delay: reverse ? 0 : 100,
					json: { thread: { ...sky("inlet", "Inlet report", 0), replies: [
						sky("upper", "Upper inlet soundings", 7), sky("lower", "Lower inlet soundings", 6),
					] } } },
				...["port1", "port2", "port3", "port4"].map((id) => ({ match: (url) => url === "https://lobste.rs/s/" + id + ".json",
					delay: reverse && id === "port1" ? 100 : 0, json: { comments: [
						{ short_id: id + "c", commenting_user: "pilot", comment: "<p>Survey reply on " + id + "</p>", score: 40 },
					] } })),
			] });
		const bodies = feedList(aside).locator(".app-topic-comment-body");
		assert(await waitFor(async () => (await bodies.count()) === 6));
		results.push(await bodies.allTextContents());
	}
	assert.deepEqual(results[0], results[1], "changing source and response order keeps the same settled ranking");
	assert(results[0].indexOf("Lower inlet soundings") < results[0].findLastIndex((body) => body.includes("Survey reply")),
		"the second Bluesky reply competes with leaders from four separate Lobsters conversations");
});

test("Best surfaces evidence ahead of a highly liked reaction with Hacker News disabled", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + did + "/app.bsky.feed.post/";
	const sky = (id, text, likes, time) => ({ post: { uri: uri + id, author: { did, handle: "port.example" },
		record: { text, createdAt: new Date((now + time) * 1000).toISOString() }, likeCount: likes } });
	const reaction = "Well, duh!";
	const evidence = "I inspected the harbor last week. The inspection log recorded 2.4 m of clearance at low tide, which explains why the pilot moved the berth.";
	const correction = "The harbor reopened Monday.";
	const { aside } = await openTopic(t, { local: [], enabled: { hn: false }, threads: [
		{ source: "bsky", url: "https://bsky.app/profile/" + did + "/post/evidence", title: "Harbor inspection log", comments: 3 },
	], responses: [
		{ match: (url) => new URL(url).searchParams.get("uri") === uri + "evidence", json: {
			thread: { ...sky("evidence", "Harbor inspection", 15, -500), replies: [
				sky("reaction", reaction, 200, -100), sky("correction", correction, 4, -200), sky("results", evidence, 1, -300),
			] },
		} },
	] });
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	assert(await waitFor(async () => (await bodies.count()) === 3));
	assert.deepEqual(await bodies.allTextContents(), [evidence, correction, reaction]);
	await asideSort(aside).click();
	await aside.getByRole("menuitemradio", { name: "Newest" }).click();
	assert(await waitFor(async () => (await bodies.first().textContent()) === reaction));
});

test("Best lowers thread housekeeping and preserves it in the original thread", async (t) => {
	const redirect = "Comments moved to " + threadURL(9742) + ".";
	const edit = "Had to shorten the end of the title to fit the limit.";
	const correction = "The harbor reopened Monday.";
	const { aside, page } = await openTopic(t, { responses: [
		{ match: (url) => url === hnItem(9741), json: { id: 9741, kids: [982301, 982302, 982303] } },
		{ match: (url) => url === hnItem(9742), json: { id: 9742, kids: [] } },
		...[
			[982301, redirect], [982302, edit], [982303, correction],
		].map(([id, text]) => ({ match: (url) => url === hnItem(id), json: {
			id, type: "comment", by: "pilot", time: now - 200, text,
		} })),
	] });
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	assert(await waitFor(async () => (await bodies.count()) === 3));
	assert.deepEqual(await bodies.allTextContents(), [correction, redirect, edit]);
	await (await sourceThread(page, threadURL(9741))).click();
	const detail = threadDetail(aside);
	assert(await waitFor(async () => (await threadContent(detail).locator(".app-topic-comment-body").allTextContents())[0] === redirect));
});

test("Best compares engagement across discussions on the same site and preserves HN's native order", async (t) => {
	const did = "did:plc:abcdefghijklmnopqrstuvwx";
	const uri = "at://" + did + "/app.bsky.feed.post/";
	const sky = (id, likes, age) => ({ post: { uri: uri + id, author: { did, handle: "port.example" },
		record: { text: id, createdAt: new Date((now - age) * 1000).toISOString() }, likeCount: likes } });
	const lemmy = (id, score, replies, content, age) => ({ comment: { id, path: "0." + id, content,
		published: new Date((now - age) * 1000).toISOString() }, creator: { name: "pilot" }, counts: { score, child_count: replies } });
	const hn = (id, text, age, kids = []) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", by: "pilot", time: now - age, text, kids } });
	const { aside } = await openTopic(t, { threads: [
		...["small", "large"].map((id, sourceIndex) => ({ sourceIndex, source: "bsky", url: "https://bsky.app/profile/" + did + "/post/" + id,
			title: "Observer " + id, comments: sourceIndex + 1 })),
		...[112231, 112232, 112233].map((id, i) => ({ sourceIndex: i % 2, source: "lemmy", url: "https://lemmy.world/post/" + id,
			title: "Survey " + id, comments: 1 })),
	], responses: [
		{ match: (url) => url === hnItem(9741), json: { id: 9741, kids: [982201] } },
		{ match: (url) => url === hnItem(9742), json: { id: 9742, kids: [982202, 982203] } },
		hn(982201, "Quiet HN leader", 10), hn(982202, "Active HN leader", 1000, [982204]), hn(982203, "Active HN runner-up", 100, [982205, 982206]),
		hn(982204, "Recorded fathoms", 50), hn(982205, "First follow-up", 50), hn(982206, "Second follow-up", 50),
		{ match: (url) => new URL(url).searchParams.get("uri") === uri + "small", json: { thread: { ...sky("small", 0, 10), replies: [sky("Unliked", 0, 10)] } } },
		{ match: (url) => new URL(url).searchParams.get("uri") === uri + "large", json: { thread: { ...sky("large", 50, 1500),
			replies: [sky("Acclaimed", 23, 1500), sky("Liked", 16, 1000)] } } },
		{ match: (url) => new URL(url).searchParams.get("post_id") === "112231", json: { comments: [lemmy(301, 3, 0, "Unremarkable survey", 10)] } },
		{ match: (url) => new URL(url).searchParams.get("post_id") === "112232", json: { comments: [lemmy(302, 524, 0, "Endorsed survey", 300)] } },
		{ match: (url) => new URL(url).searchParams.get("post_id") === "112233", json: { comments: [lemmy(303, 524, 77, "Discussed survey", 500)] } },
	] });
	const bodies = feedList(aside).locator(".app-topic-comment-body");
	assert(await waitFor(async () => (await bodies.count()) === 12));
	const sorted = await bodies.allTextContents();
	for (const [higher, lower] of [["Active HN leader", "Quiet HN leader"], ["Active HN leader", "Active HN runner-up"],
		["Acclaimed", "Liked"], ["Liked", "Unliked"], ["Discussed survey", "Endorsed survey"], ["Endorsed survey", "Unremarkable survey"]]) {
		assert(sorted.indexOf(higher) < sorted.indexOf(lower), higher + " should precede " + lower + " in " + sorted.join(", "));
	}
});

test("topic sorting uses comment dates and the saved per-discussion unread timestamps", async (t) => {
	const ids = [981011, 981012, 981021, 981022];
	const dates = [now - 100, now - 500, now - 300, now - 200];
	const names = ["Bridge survey", "Earlier inspection", "Port reopening", "Updated clearance"];
	const { aside, page, store } = await openTopic(t, { phone: true, values: {
		"HNewhere:seen_comments": { "hn:9741": now - 350, "hn:9742": now - 250 },
	}, responses: [
		...stories.map((story, i) => ({ match: (url) => url === hnItem(story.id), json: { id: story.id, kids: ids.slice(i * 2, i * 2 + 2) } })),
		...ids.map((id, i) => ({ match: (url) => url === hnItem(id), json: { id, type: "comment", by: "surveyor", time: dates[i], text: names[i] } })),
	] });
	const list = feedList(aside);
	const bodies = () => list.locator(".app-topic-comment-body").allTextContents();
	await list.getByText("Updated clearance").waitFor();
	const sort = asideSort(aside);
	assert(await sort.count(), "the Topic Article exposes its own Discussion sort");
	await sort.press("ArrowDown");
	await aside.getByRole("menuitemradio", { name: "Oldest" }).click();
	assert(await waitFor(async () => (await bodies()).join() === ["Earlier inspection", "Port reopening", "Updated clearance", "Bridge survey"].join()));
	await sort.press("Enter");
	await page.keyboard.press("End");
	const unread = aside.getByRole("menuitemcheckbox", { name: "Prioritize unread comments" });
	assert(await unread.evaluate((button) => button.matches(":focus")));
	await unread.press("Space");
	assert(await waitFor(async () => (await bodies()).join() === ["Updated clearance", "Bridge survey", "Earlier inspection", "Port reopening"].join()));
	await sort.click();
	await aside.getByRole("menuitemradio", { name: "Newest" }).click();
	assert(await waitFor(async () => (await bodies()).join() === ["Bridge survey", "Updated clearance", "Port reopening", "Earlier inspection"].join()));
	assert.equal(store.get("HNewhere:settings").commentSort, "newest");
	assert.equal(store.get("HNewhere:settings").newCommentsFirst, true);
	await page.reload();
	await openPhoneDiscussion(page);
	await feedList(aside).getByText("Updated clearance").waitFor();
	await sort.click();
	assert.equal(await unread.getAttribute("aria-checked"), "true");
	assert.equal(await aside.getByRole("menuitemradio", { name: "Newest" }).getAttribute("aria-checked"), "true");
	await page.keyboard.press("Escape");
	assert(await sort.evaluate((button) => button.matches(":focus")));
	assert.deepEqual(store.get("HNewhere:seen_comments"), { "hn:9741": now - 350, "hn:9742": now - 250 });
});

test("topic Sources retains focus on a flat source when comment counts arrive", async (t) => {
	const id = 98150;
	const title = "Harbor field notes from the coast guard detail about inspections and findings. ".repeat(4).trim();
	const threads = Array.from({ length: 5 }, (_, i) => ({ source: "hn", url: threadURL(id + i),
		title: i === 0 ? title : "Harbor field notes " + (i + 1), comments: i === 0 ? 3 : 1 }));
	const kids = [981501, 981502, 981503, 981504];
	const { aside, page, errors } = await openTopic(t, { phone: true, threads, holdURL: hnItem(id), responses: [
		{ match: (url) => url === hnItem(id), json: { id, kids } },
		...kids.map((key) => ({ match: (url) => url === hnItem(key), json: { id: key, type: "comment", by: "pilot", time: now, text: "Field observation " + key } })),
	] });
	await feedList(aside).getByText(/Comment 1 on Inspectors/).waitFor();
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	const trigger = asideSources(aside);
	await trigger.press("Enter");
	const menu = aside.getByRole("group", { name: "Filter discussions by source" });
	await menu.locator('[data-next="source:hn"]').click();
	await menu.locator('[data-next="hn:98150"]').click();
	const leaf = menu.getByRole("checkbox", { name: "Show comments", exact: true });
	assert(await leaf.isVisible(), "Hacker News threads are directly visible in Sources");
	const entry = menu.locator(".source-menu-entry").filter({ has: page.getByRole("checkbox", { name: "Show comments", exact: true }) });
	const lines = await entry.locator(".choice-label").evaluate((label) => {
		const height = label.getBoundingClientRect().height;
		return Math.round(height / parseFloat(getComputedStyle(label).lineHeight));
	});
	assert.equal(lines, 1);
	const initialCount = entry.getByRole("link");
	assert.equal(await entry.locator(".source-menu-count").textContent(), "3");
	await initialCount.focus();
	await page.evaluate(() => window.__releaseTopicResponse());
	const updatedCount = entry.getByRole("link");
	await updatedCount.waitFor();
	assert(await waitFor(async () => await entry.locator(".source-menu-count").textContent() === "4"));
	assert(await updatedCount.evaluate((link) => link.matches(":focus")));
	await updatedCount.press("Escape");
	assert(await trigger.evaluate((button) => button.matches(":focus")));
	await trigger.press("Enter");
	await menu.locator('[data-next="source:hn"]').click();
	await menu.locator('[data-next="hn:98150"]').click();
	assert(await leaf.isVisible());
	assert(await menu.locator(".menu-back:visible").evaluate(link => link.matches(":focus")));
	assert.equal(await menu.getByRole("button", {name:"Show all discussions"}).count(),0);
	assert.deepEqual(errors, []);
});

test("topic Sources filters all, platforms and individual threads and syncs the chosen discussions", async (t) => {
	let revised = false;
	const update = 981032;
	const published = "An updated sounding from the selected discussion.";
	const { aside, page, requests, errors } = await openTopic(t, { phone: true, responses: [
		{ match: (url) => revised && url === hnItem(stories[1].id), json: { id: stories[1].id, kids: [update] } },
		{ match: (url) => url === hnItem(update), json: { type: "comment", id: update, by: "pilot", time: now, text: published } },
	] });
	const list = feedList(aside);
	await list.getByText(/Comment 1 on Operators/).waitFor();
	const sources = asideSources(aside);
	assert(await sources.count(), "the Topic Article exposes its own discussion source picker");
	await sources.press("Enter");
	const group = aside.getByRole("group", { name: "Filter discussions by source" });
	const all = group.getByRole("button", {name:"Show all discussions",exact:true});
	const hn = group.locator('[data-next="source:hn"]');
	await hn.tap();
	const platform = group.getByRole("checkbox", { name: "Show all threads" });
	await platform.uncheck();
	await aside.getByText("No discussions selected.").waitFor();
	assert(await aside.locator(".app-discussion-sort").isHidden());
	await group.locator('[data-next="hn:9742"]').tap();
	await group.getByRole("checkbox", { name: "Show comments" }).check();
	await group.locator(".menu-back:visible").tap();
	assert(await platform.evaluate((box) => box.indeterminate));
	await group.locator(".menu-back:visible").tap();
	assert(await all.isVisible());
	const heights = await group.locator(".source-next, .source-menu-actions button").evaluateAll(nodes =>
		nodes.map(node => node.getBoundingClientRect().height).filter(Boolean));
	assert(heights.length >= 3 && heights.every(height => height === heights[0]), JSON.stringify(heights));
	await list.getByText(/Comment 1 on Operators/).waitFor();
	assert.equal(await list.getByText(/Comment 1 on Inspectors/).count(), 0);
	const before = requests.filter(({ url }) => url === hnItem(stories[0].id)).length;
	revised = true;
	await group.getByRole("button", { name: "Refresh discussions" }).click();
	await list.getByText(published).waitFor();
	assert.equal(requests.filter(({ url }) => url === hnItem(stories[0].id)).length, before);
	if (await group.isVisible()) await all.press("Escape");
	assert(await sources.evaluate((button) => button.matches(":focus")));
	const filtered = aside.locator(".app-topic-feed .app-discussion-focus-banner");
	assert.equal(await filtered.getByRole("link", { name: "Hacker News" }).getAttribute("href"), threadURL(stories[1].id));
	const focus = list.getByRole("listitem").filter({ hasText: published }).getByRole("button", { name: "Comment actions" });
	await commentAction(focus, "Focus comment", "tap");
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).tap();
	assert(await waitFor(() => focus.evaluate((button) => button.matches(":focus"))));
	assert.equal(await list.getByText(/Comment 1 on Inspectors/).count(), 0);
	await filtered.getByRole("button", { name: "Show all discussions" }).tap();
	await list.getByText(/Comment 1 on Inspectors/).waitFor();
	assert(await list.getByText(published).isVisible());
	assert.equal(await aside.evaluate((element) => element.scrollWidth > element.clientWidth + 1), false);
	assert.deepEqual(errors, []);
});

test("mixed Topic Article comments have inline replies and menu actions for focusing and saving", async (t) => {
	const { aside, store } = await openTopic(t);
	const feed = feedList(aside);
	const row = feed.getByRole("listitem").filter({ hasText: /Comment 2 on Operators/ });
	const byline = row.locator(".comment-attribution");
	await byline.locator(".comment-more").waitFor();
	assert.equal(await byline.locator("button:visible").count(), 1);
	assert(await byline.evaluate((node) => node.nextElementSibling.matches(".app-topic-comment-body")));
	await commentAction(byline.locator(".comment-more"), "Reply");
	await row.getByRole("textbox").fill("A reply started in the mixed feed");
	await commentAction(byline.locator(".comment-more"), "Close reply");
	await commentAction(byline.locator(".comment-more"), "Save comment");
	assert(await waitFor(() => store.get("HNewhere:favorites")?.some((item) =>
		item.focus === "hn:974201" && item.parent === "9742" && item.page === "journal.example/findings")));
	assert.equal(await byline.locator(".toggle").count(), 0);
	const gutter = row.locator(".comment-gutter");
	await gutter.hover();
	assert.equal(await gutter.evaluate(node => getComputedStyle(node, "::before").content), "none");
	await gutter.click();
	await row.locator(".app-topic-comment-body").waitFor({ state: "hidden" });
	await byline.click();
	assert(await row.locator(".app-topic-comment-body").isVisible());
	assert(await feed.isVisible());
});

test("Focus keeps the selected comment, its ancestors and its replies", async (t) => {
	const [story, parent, selected, child, sibling, other] = [9742, 974200, 974201, 974202, 974203, 974204];
	const earlier = Array.from({ length: 18 }, (_, i) => ({ id: 974210 + i, parent: story, text: "Earlier comment " + i }));
	const siblings = Array.from({ length: 12 }, (_, i) => ({ id: 974230 + i, parent: sibling, text: "Other reply " + i }));
	const responses = [
		{ match: (url) => url === hnItem(story), json: { id: story, kids: [...earlier.map(({ id }) => id), parent, other] } },
		{ match: (url) => url === hnItem(9741), json: { id: 9741, kids: [] } },
		...[...earlier, { id: parent, parent: story, text: "Root context", kids: [selected, sibling] },
			{ id: selected, parent, text: "Selected comment", kids: [child] },
			{ id: child, parent: selected, text: "Reply to selected comment" },
			{ id: sibling, parent, text: "Sibling outside focus", kids: siblings.map(({ id }) => id) },
			...siblings,
			{ id: other, parent: story, text: "Unrelated root" }]
			.map((item) => ({ match: (url) => url === hnItem(item.id), json: { ...item, type: "comment", by: "reader", time: now } })),
	];
	const { aside, page } = await openTopic(t, { responses, values: { "HNewhere:collapsed_comments": ["hn:" + parent] } });
	const feed = feedList(aside);
	await feed.getByText("Reply to selected comment", { exact: true }).waitFor();
	const focus = feed.locator('[data-comment-key="hn:' + selected + '"]').getByRole("button", { name: "Comment actions" });
	await commentAction(focus);
	const detail = threadDetail(aside);
	const visible = () => detail.locator(".app-topic-comment-body:visible").allTextContents();
	await threadContent(detail).getByText("Reply to selected comment", { exact: true }).waitFor();
	assert.deepEqual(await visible(), ["Root context", "Selected comment", "Reply to selected comment"]);
	const tree = detail.locator("li[data-comment-key]");
	assert.deepEqual(await tree.evaluateAll(nodes => nodes.map(node => [
		node.dataset.branch, node.classList.contains("has-children"), getComputedStyle(node).borderTopWidth,
		getComputedStyle(node,"::before").display, node.querySelectorAll(".branch-rail").length,
	])), [["0",true,"0px","none",0],["1",true,"0px","block",0],["2",false,"0px","block",0]]);
	await tree.nth(1).locator(".comment-gutter").click();
	await tree.nth(2).waitFor({state:"detached"});
	assert.equal(await tree.nth(1).evaluate(node=>node.classList.contains("has-children")), false);
	await tree.nth(1).locator(".comment-gutter").click();
	await tree.nth(2).waitFor();
	assert.equal(await detail.getByRole("button", { name: "Show more replies" }).count(), 0);
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	await feed.waitFor();
	assert.equal(await feed.locator('[data-comment-key="hn:' + parent + '"] .app-topic-comment-body').isVisible(), false);
	assert(await focus.evaluate((button) => button.getRootNode().activeElement === button));
	assert.equal(page.url(), address);
});

test("thread controls target the chosen comment, preserve drafts, and save under its source article", async (t) => {
	const { aside, store, page, errors } = await openTopic(t, { values: { "HNewhere:comment_draft:9742": "Draft from the Reader discussion" } });
	const root = feedList(aside).getByRole("listitem").filter({ hasText: /Comment 2 on Operators/ });
	await commentAction(root.getByRole("button", { name: "Comment actions" }));
	const detail = threadDetail(aside);
	const row = detail.getByRole("listitem").filter({ hasText: /Comment 2 on Operators/ });
	await row.waitFor();
	assert.equal(await detail.getByRole("listitem").count(), 1);
	const actions = row.locator(".comment-more");
	assert(await row.evaluate((li) => li.matches(":focus")));
	await commentAction(actions, "Reply");
	const field = row.getByRole("textbox");
	await field.fill("Comment draft for the second port report");
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	assert(await root.getByRole("button", { name: "Comment actions" }).evaluate((button) => button.matches(":focus")));
	await commentAction(root.getByRole("button", { name: "Comment actions" }));
	await commentAction(actions, "Reply");
	await field.waitFor();
	assert(await waitFor(async () => (await field.inputValue()) === "Comment draft for the second port report"));
	await commentAction(actions, "Close reply");
	await commentAction(row.locator(".comment-more"), "Save comment");
	assert(await waitFor(() => store.get("HNewhere:favorites")?.some((item) => item.focus === "hn:974201" && item.parent === "9742" && item.url === stories[1].url && item.page === "journal.example/findings")));
	await row.getByRole("button", { name: "Collapse comment" }).click();
	assert.equal(await row.locator(".app-topic-comment-body").isVisible(), false);
	assert(await waitFor(() => store.get("HNewhere:collapsed_comments")?.includes("hn:974201")));
	await row.getByRole("button", { name: "Expand comment" }).press("Enter");
	const topDraft = detail.getByRole("textbox", { name: /Add a comment/ });
	assert(await waitFor(async () => (await topDraft.innerText()) === "Draft from the Reader discussion"));
	assert.equal(await topDraft.evaluate((node) => getComputedStyle(node.closest(".compose-field")).display), "grid");
	await fillComposer(topDraft, "Local note on the harbor findings");
	await detail.getByRole("button", { name: "Keep a note" }).click();
	assert(await waitFor(() => store.get("HNewhere:notes:url:journal.example/findings")?.notes?.some((note) => note.text === "Local note on the harbor findings")));
	assert(await waitFor(() => !store.get("HNewhere:comment_draft:9742")));
	assert.equal(page.url(), address);
	assert.deepEqual(errors, []);
});

test("the thread vote and reply controls address the selected Hacker News item", async (t) => {
	const comment = 974201;
	const { aside, page, context, store } = await openTopic(t, { responses: [{ match: (url) => url === threadURL(stories[1].id),
		text: '<a id="up_974201" href="vote?id=974201&amp;how=up">up</a>' }] });
	await context.route("https://news.ycombinator.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<p>Fixture discussion</p>" }));
	const origin = feedList(aside).getByRole("listitem").filter({ hasText: /Comment 2 on Operators/ });
	await origin.locator(".reader-comment-vote:not(.hidden)").waitFor({ state: "attached" });
	await origin.locator(".comment-more").click();
	await page.getByRole("menuitem", { name: "Upvote on Hacker News" }).waitFor();
	await page.keyboard.press("Escape");
	assert.equal(await origin.locator(".comment-vote-slot .vote-button").count(), 0);
	await commentAction(origin.getByRole("button", { name: "Comment actions" }));
	const row = threadDetail(aside).getByRole("listitem").filter({ hasText: /Comment 2 on Operators/ });
	await row.waitFor();
	await commentAction(row.locator(".comment-more"), "Reply");
	const composer = row.locator(".comment-composer");
	await composer.getByRole("textbox").fill("A reply for this harbor survey");
	const popup = context.waitForEvent("page");
	await composer.getByRole("button", { name: "Post reply", exact: true }).click();
	const helper = await popup;
	await helper.waitForURL((url) => url.hostname === "news.ycombinator.com" && url.pathname === "/reply" && url.searchParams.get("id") === String(comment));
	assert([...store.values()].some((value) => value?.storyID === "9742" && value.parentId === String(comment) && value.text === "A reply for this harbor survey"));
	await helper.close();
	await page.bringToFront();
	const votePopup = context.waitForEvent("page");
	await commentAction(row.locator(".comment-more"), "Upvote on Hacker News");
	const voter = await votePopup;
	await voter.waitForURL((url) => url.hostname === "news.ycombinator.com" && url.searchParams.get("id") === String(comment));
	assert([...store.values()].some((value) => value?.kind === "vote" && value.storyID === "9742" && value.item === String(comment)));
	await voter.close();
});

test("the mixed topic message bar sends the written comment to the chosen empty discussion", async (t) => {
	let submitted;
	const message = "Question for the original inspection report";
	const { aside, context, store, errors } = await openTopic(t, { topHosts: ["news.ycombinator.com"], responses: [
		{ match: (url) => url === hnItem(stories[0].id), json: { id: stories[0].id, kids: [] } },
	] });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	const draft = aside.getByRole("textbox", { name: /Add a comment/ });
	await openComposer(aside.page());
	assert(await draft.isVisible(), "the mixed feed's message field opens from its toggle");
	const send = aside.getByRole("button", { name: "Add a comment", exact: true });
	assert(await send.isVisible());
	assert(await send.isDisabled());
	await fillComposer(draft, message);
	assert.equal(await send.innerText(), "Comment");
	assert(await send.isEnabled());
	await send.press("Enter");
	const chooser = aside.getByRole("group", { name: "Choose a discussion" });
	const choice = chooser.getByRole("button", { name: new RegExp(stories[0].title) });
	assert(await chooser.getByRole("button").first().evaluate((node) => node.matches(":focus")));
	await choice.press("Escape");
	assert(await send.evaluate((node) => node.matches(":focus")));
	assert.equal(await draft.innerText(), message);
	await send.press("Enter");
	await context.route("https://news.ycombinator.com/**", (route) => {
		const request = route.request();
		if (request.method() === "POST") {
			submitted = Object.fromEntries(new URLSearchParams(request.postData()));
			return route.fulfill({ contentType: "text/html", body: '<div class="commtext">Question for the original inspection report</div>' });
		}
		const id = new URL(request.url()).searchParams.get("id");
		return route.fulfill({ contentType: "text/html", body: '<form action="/comment" method="post"><input name="parent" value="' + id + '"><textarea name="text"></textarea></form>' });
	});
	await choice.press("Enter");
	assert(await waitFor(() => submitted));
	assert.deepEqual(submitted, { parent: "9741", text: message });
	assert(await waitFor(async () => (await draft.innerText()) === ""));
	assert(await waitFor(() => ![...store.values()].includes(message)));
	assert(await feedList(aside).isVisible());
	assert.deepEqual(errors, []);
});

test("a topic draft survives an immediate reload after opening and leaving a thread", async (t) => {
	const { aside, page, errors } = await openTopic(t, { phone: true, compose: true, viewport: { width: 320, height: 480 } });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	const draft = aside.getByRole("textbox", { name: /Add a comment/ });
	const text = "Keep this before the next save timer";
	const entered = await draft.evaluate((field, message) => {
		const box = field.closest(".compose-box");
		const pane = field.closest("aside");
		field.focus();
		field.textContent = message;
		field.dispatchEvent(new Event("input", { bubbles: true }));
		const send = box.querySelector(".compose-send-comment");
		send.focus();
		send.click();
		const target = box.querySelector(".compose-target");
		target.focus();
		target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		pane.querySelector(".comment-more").click();
		[...pane.getRootNode().querySelectorAll("#app-row-menu button")].find(button => button.textContent === "Focus comment").click();
		pane.querySelector('.reader-discussion-tools button[aria-label="Show all comments"]').click();
		return !pane.querySelector(".app-topic-thread-detail") && field.textContent === message;
	}, text);
	assert(entered);
	await page.reload();
	await openPhoneDiscussion(page, true);
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	assert(await waitFor(async () => (await draft.innerText()) === text, 1500));
	const edit = "Keep the latest change while the field still has focus";
	await fillComposer(draft, edit);
	await page.reload();
	await openPhoneDiscussion(page, true);
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	assert(await waitFor(async () => (await draft.innerText()) === edit, 1500));
	assert.deepEqual(errors, []);
});

test("the mixed topic message bar keeps its draft and saves a note to the selected article", async (t) => {
	const { aside, page, store, errors } = await openTopic(t);
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	await openComposer(page);
	const field = aside.getByRole("textbox", { name: /Add a comment/ });
	assert(await field.isVisible(), "the desktop feed offers the message bar");
	await fillComposer(field, "A local note about the operator interviews");
	await commentAction(feedList(aside).getByRole("button", { name: "Comment actions" }).first(), "Focus comment", "click");
	await threadDetail(aside).waitFor();
	await openComposer(page);
	assert.equal(await threadDetail(aside).getByRole("textbox", { name: /Add a comment/ }).innerText(), "");
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	assert.equal(await field.innerText(), "A local note about the operator interviews");
	assert(await waitFor(() => [...store.values()].includes("A local note about the operator interviews")));
	await page.reload();
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	await openComposer(page);
	assert(await waitFor(async () => (await field.innerText()) === "A local note about the operator interviews"));
	const save = aside.getByRole("button", { name: "Keep a note" });
	const choices = aside.getByRole("group", { name: "Choose a source article" });
	await save.click();
	await choices.waitFor();
	await field.press("ControlOrMeta+a");
	await field.press("ArrowRight");
	await field.press("!");
	assert(await choices.isHidden(), "editing a draft dismisses the pending note destination");
	await save.click();
	await choices.getByRole("button", { name: new RegExp(stories[1].title) }).click();
	assert(await waitFor(() => store.get("HNewhere:notes:url:journal.example/findings")?.notes?.some((note) => note.text === "A local note about the operator interviews!")));
	assert(await waitFor(async () => (await field.innerText()) === ""));
	assert(!store.get("HNewhere:notes:url:maritime.example/inspection")?.notes?.length);
	assert.deepEqual(errors, []);
});

test("the phone message bar keeps its app-sized typography, Aa colors and draft", async (t) => {
	const { aside, page, errors } = await openTopic(t, { accentColor: "#6334b2", phone: true, compose: true, values: { "HNewhere:reader_font": "georgia" } });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	const field = aside.getByRole("textbox", { name: /Add a comment/ });
	const send = aside.getByRole("button", { name: "Add a comment", exact: true });
	const destination = aside.getByRole("group", { name: "Choose a discussion" });
	assert(await page.locator("#app-bar").isHidden());
	const appearance = page.getByRole("button", { name: "Style settings", exact: true }).filter({ visible: true });
	assert(await aside.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), "the blank field fits on a phone");
	await fillComposer(field, "Keep the harbor report draft while filtering");
	for (const [paper, background, ink] of [
		["night", "rgb(18, 18, 18)", "rgb(216, 216, 216)"],
		["sepia", "rgb(244, 236, 216)", "rgb(59, 46, 30)"],
	]) {
		await aside.locator(".app-discussion-close").tap();
		if (await page.locator("#app-bar-expand").getAttribute("aria-expanded") === "false") await page.locator("#app-bar-expand").tap();
		await appearance.tap();
		await page.locator('[data-reader-page="' + paper + '"]').tap();
		if (paper === "night") {
			await page.locator("#app-zoom-in").tap();
			await page.locator("#app-zoom-in").tap();
		}
		await appearance.tap();
		await openPhoneDiscussion(page, true);
		const style = await field.evaluate((node) => {
			const box = node.closest(".compose-box");
			const comment = box.querySelector(".compose-send-comment");
			const article = node.closest("article");
			return {
				paper: getComputedStyle(box.querySelector(".compose-field")).backgroundColor, ink: getComputedStyle(node).color,
				comment: getComputedStyle(comment).backgroundColor, label: getComputedStyle(comment).color,
				face: getComputedStyle(node).fontFamily, articleFace: getComputedStyle(article).fontFamily,
				placeholder: getComputedStyle(node, "::before").color, secondary: getComputedStyle(article.querySelector(".bc-reader-byline")).color,
				size: parseFloat(getComputedStyle(node).fontSize),
			};
		});
		assert.deepEqual([style.paper, style.ink], [background, ink]);
		const tab = aside.locator('.discussion-switch [aria-pressed="true"]');
		assert.deepEqual([style.comment, style.label], await tab.evaluate(el =>
			[getComputedStyle(el).backgroundColor, getComputedStyle(el).color]));
		const [r, g, b] = style.comment.match(/\d+/g).map(Number);
		assert(b > r && r > g, "the composer uses the selected purple across light and dark paper");
		assert.match(style.articleFace, /Georgia/);
		assert.notEqual(style.face, style.articleFace);
		assert.equal(style.placeholder, style.secondary);
		assert.equal(style.size, 16);
		await send.tap();
		assert.equal(await destination.evaluate((node) => getComputedStyle(node).backgroundColor), background);
		assert.equal(await destination.getByRole("button").first().evaluate((node) => getComputedStyle(node).color), ink);
		assert(await aside.evaluate((node) => node.scrollWidth <= node.clientWidth + 1), "the destination list fits on a phone");
		await send.tap();
		assert(await destination.isHidden());
	}
	await send.press("Enter");
	assert(await destination.getByRole("button").first().evaluate((node) => node.matches(":focus")));
	const sources = asideSources(aside);
	await sources.press("Enter");
	assert(await destination.isHidden());
	const group = aside.getByRole("group", { name: "Filter discussions by source" });
	await group.locator('[data-next="source:hn"]').tap();
	await group.locator('[data-next="hn:9741"]').tap();
	const excluded = group.getByRole("checkbox", { name: "Show comments" });
	await excluded.uncheck();
	await excluded.press("Escape");
	assert(await sources.evaluate((node) => node.matches(":focus")));
	assert.equal(await field.innerText(), "Keep the harbor report draft while filtering");
	assert(await aside.getByRole("button", {name:"Keep a note"}).isHidden());
	assert(await aside.locator("#topic-discussion-notes").isVisible());
	assert.deepEqual(errors, []);
});

test("a read-only source offers a note-only message bar and saves directly to its article", async (t) => {
	const { aside, page, store, errors } = await openTopic(t, { enabled: { hn: false }, values: { "HNewhere:comment_draft:112233": "Separate Hacker News draft" }, threads: [{
		source: "lemmy", url: "https://lemmy.world/post/112233", title: "Port community findings", comments: 0,
	}], responses: [{ match: (url) => url.includes("/api/v3/comment/list?post_id=112233"), json: { comments: [] } }] });
	await aside.getByText("No comments yet.", { exact: true }).waitFor();
	const draft = aside.getByRole("textbox", { name: /Keep a note/ });
	await openComposer(page);
	assert(await waitFor(() => draft.isVisible(), 3000), "a note can be written in the mixed feed once its composer opens");
	await fillComposer(draft, "An observation from the port community");
	assert.equal(await aside.getByRole("button", { name: "Add a comment", exact: true }).isVisible(), false);
	await aside.getByRole("button", { name: "Keep a note" }).click();
	assert(await waitFor(() => store.get("HNewhere:notes:url:maritime.example/inspection")?.notes?.some((note) => note.text === "An observation from the port community")));
	const thread = await sourceThread(page, "https://lemmy.world/post/112233");
	await thread.click();
	const detail = threadDetail(aside);
	await threadContent(detail).getByText("No comments yet.", { exact: true }).waitFor();
	const noteDraft = detail.getByRole("textbox", { name: /Keep a note/ });
	await openComposer(page);
	assert.equal(await noteDraft.innerText(), "", "a read-only thread has its own note draft");
	await fillComposer(noteDraft, "Continue this port note later");
	await detail.getByRole("button", { name: "Show all discussions" }).click();
	await thread.click();
	assert(await waitFor(async () => await noteDraft.innerText() === "Continue this port note later"));
	assert.equal(store.get("HNewhere:comment_draft:112233"), "Separate Hacker News draft");
	assert.deepEqual(errors, []);
});

test("a source discussion can load the next replies and resume there after focusing a comment", async (t) => {
	const { aside, page } = await openTopic(t);
	await (await sourceThread(page, threadURL(stories[0].id))).click();
	const detail = threadDetail(aside);
	await threadContent(detail).getByText(/Comment 16 on Inspectors/).waitFor();
	const more = detail.getByRole("button", { name: "Show more replies", exact: true });
	assert(await more.count(), "the inline thread exposes unread portions of a long conversation");
	await more.click();
	await threadContent(detail).getByText(/Comment 17 on Inspectors/).waitFor();
	await threadContent(detail).getByText(/Comment 1 on Inspectors/).waitFor();
	const trigger = detail.getByRole("listitem").filter({ hasText: /Comment 17 on Inspectors/ }).getByRole("button", { name: "Comment actions" });
	await commentAction(trigger);
	assert.equal(await more.count(), 0);
	await aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments" }).click();
	await threadContent(detail).getByText(/Comment 1 on Inspectors/).waitFor();
	assert(await trigger.evaluate((button) => button.matches(":focus")));
	assert(await more.isVisible());
	await detail.getByRole("button", { name: "Show all discussions" }).click();
	await feedList(aside).waitFor();
});

test("sync in an open topic thread reloads comments beyond the mixed feed preview", async (t) => {
	let revised = false;
	const changed = 974111;
	const { aside, page } = await openTopic(t, { responses: [{ match: (url) => revised && url === hnItem(changed),
		json: { id: changed, type: "comment", by: "editor", text: "Revised after the hydrographic survey.", time: now } }] });
	await (await sourceThread(page, threadURL(stories[0].id))).click();
	const detail = threadDetail(aside);
	await threadContent(detail).getByText(/Comment 12 on Inspectors/).waitFor();
	revised = true;
	await asideSources(aside).click();
	await aside.getByRole("group", { name: "Filter discussions by source" }).getByRole("button", { name: "Refresh discussions" }).click();
	assert(await waitFor(async () => (await threadContent(detail).getByText("Revised after the hydrographic survey.").count()) === 1), "sync retrieves fresh bodies throughout the inline discussion");
});

for (const phone of [false, true]) {
	test(`sync keeps a ${phone ? "phone" : "desktop"} topic thread at its expanded and focused reply`, async (t) => {
		let revised = false;
		const first = 974100;
		const selected = 974123;
		const updatedFirst = "An updated opening observation";
		const updatedSelection = "The selected comment, updated after the survey";
		const { aside, page, errors } = await openTopic(t, { phone, discussion: false, responses: [
			{ match: (url) => revised && url === hnItem(first), json: { id: first, type: "comment", by: "editor", text: updatedFirst, time: now } },
			{ match: (url) => revised && url === hnItem(selected), json: { id: selected, type: "comment", by: "editor", text: updatedSelection, time: now } },
		] });
		await (await sourceThread(page, threadURL(stories[0].id))).click();
		if (phone) await page.locator('#app[data-stage="discussion"]:not([data-moving])').waitFor();
		const detail = threadDetail(aside);
		await threadContent(detail).getByText(/Comment 16 on Inspectors/).waitFor();
		await detail.getByRole("button", { name: "Show more replies", exact: true }).click();
		const row = detail.locator('[data-comment-key="hn:' + selected + '"]');
		await row.evaluate((element) => element.scrollIntoView({ block: "center" }));
		const offset = () => row.evaluate((element) => element.getBoundingClientRect().top - element.closest(".app-topic-discussion-scroll").getBoundingClientRect().top);
		const before = await offset();
		await commentAction(row.getByRole("button", { name: "Comment actions" }));
		const clear = aside.locator(".reader-discussion-tools").getByRole("button", { name: "Show all comments", exact: true });
		await clear.waitFor();
		revised = true;
		await asideSources(aside).click();
		await aside.getByRole("group", { name: "Filter discussions by source" }).getByRole("button", { name: "Refresh discussions" }).click();
		assert(await waitFor(async () => (await detail.getByText(updatedSelection, { exact: true }).count()) ||
			(await detail.getByText(updatedFirst, { exact: true }).count())), "the updated thread has rendered");
		assert(await clear.isVisible(), "the focused reply remains selected during Sync");
		assert(await row.getByText(updatedSelection, { exact: true }).isVisible(), "the focused reply is updated in place");
		await clear.click();
		await detail.getByText(/Comment 32 on Inspectors/).waitFor();
		assert(Math.abs(await offset() - before) <= 8, "clearing Focus returns to the expanded reply at the same position");
		assert.deepEqual(errors, []);
	});
}

test("topic thread sync keeps unavailable replies while applying confirmed changes", async (t) => {
	let phase = "initial";
	const story = stories[0].id;
	const first = 974100, unavailable = 974119, removed = 974122, slow = 978701;
	const changed = "Harbor maintenance observation after an edit. ".repeat(18).trim();
	const kids = Array.from({ length: 35 }, (_, index) => first + index).filter((id) => id !== removed);
	const { aside, page, errors } = await openTopic(t, { holdURL: hnItem(slow), responses: [
		{ match: (url) => phase === "offline" && url === hnItem(story), status: 503 },
		{ match: (url) => phase === "partial" && url === hnItem(story), json: { id: story, type: "story", kids: [slow, ...kids] } },
		{ match: (url) => url === hnItem(slow), json: { id: slow, type: "comment", parent: story, by: "pilot", text: "A later update", time: now } },
		{ match: (url) => phase === "partial" && url === hnItem(unavailable), status: 503 },
		{ match: (url) => phase === "partial" && url === hnItem(first), json: { id: first, type: "comment", parent: story, by: "editor", text: changed, time: now } },
		{ match: (url) => phase === "deleted" && url === hnItem(story), json: { id: story, type: "story", kids: [unavailable] } },
		{ match: (url) => phase === "deleted" && url === hnItem(unavailable), text: "null" },
	] });
	await (await sourceThread(page, threadURL(story))).click();
	const detail = threadDetail(aside);
	await detail.getByRole("button", { name: "Show more replies", exact: true }).click();
	await detail.getByText(/Comment 32 on Inspectors/).waitFor();
	const sync = async () => {
		await asideSources(aside).click();
		await aside.getByRole("group", { name: "Filter discussions by source" }).getByRole("button", { name: "Refresh discussions" }).click();
	};
	phase = "offline";
	await sync();
	assert(await waitFor(async () => !await detail.locator('[aria-busy="true"]').count()));
	assert.equal(await detail.getByRole("button", {name: "Retry comments"}).count(), 0);
	assert(await detail.getByText(/Comment 32 on Inspectors/).isVisible(), "an unavailable discussion retains the previously loaded replies");
	phase = "partial";
	await sync();
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	const anchor = detail.getByText(/Comment 18 on Inspectors/);
	await anchor.evaluate((element) => element.scrollIntoView({ block: "start" }));
	const offset = () => anchor.evaluate((element) => element.getBoundingClientRect().top - element.closest(".app-topic-discussion-scroll").getBoundingClientRect().top);
	const before = await offset();
	await page.evaluate(() => window.__releaseTopicResponse());
	await detail.getByText(changed, { exact: true }).waitFor();
	assert(Math.abs(await offset() - before) <= 8, "the comment being read holds its place when earlier comments change height");
	assert(await detail.locator('[data-comment-key="hn:' + unavailable + '"]').isVisible(), "a temporary failure keeps the previous copy of the reply");
	assert.equal(await detail.locator('[data-comment-key="hn:' + removed + '"]').count(), 0, "a reply removed from the source discussion is no longer shown");
	phase = "deleted";
	await sync();
	await detail.getByText("No comments available here.", { exact: true }).waitFor();
	assert.equal(await detail.getByRole("listitem").count(), 0, "confirmed removals clear the discussion even when no other replies remain");
	assert.deepEqual(errors, []);
});

test("a pending thread sync leaves a newly opened topic discussion selected", async (t) => {
	let revised = false;
	const story = stories[0].id, late = 978702;
	const { aside, page, errors } = await openTopic(t, { holdURL: hnItem(late), responses: [
		{ match: (url) => revised && url === hnItem(story), json: { id: story, type: "story", kids: [late] } },
		{ match: (url) => url === hnItem(late), json: { id: late, type: "comment", parent: story, by: "pilot", text: "A late update to the first discussion", time: now } },
	] });
	await (await sourceThread(page, threadURL(story))).click();
	const detail = threadDetail(aside);
	await detail.getByText(/Comment 1 on Inspectors/).waitFor();
	revised = true;
	await asideSources(aside).click();
	await aside.getByRole("group", { name: "Filter discussions by source" }).getByRole("button", { name: "Refresh discussions" }).click();
	await page.waitForFunction(() => typeof window.__releaseTopicResponse === "function");
	await (await sourceThread(page, threadURL(stories[1].id))).click();
	const second = detail.getByText(/Comment 1 on Operators/);
	await second.waitFor();
	await page.evaluate(() => window.__releaseTopicResponse());
	const lateUpdate = detail.getByText("A late update to the first discussion", { exact: true });
	assert.equal(await waitFor(() => lateUpdate.count(), 400), false);
	assert(await second.isVisible());
	assert.deepEqual(errors, []);
});

test("syncing an opened Reddit thread updates its reply in the mixed topic feed", async (t) => {
	let revised = false;
	const old = "A pilot's original observation";
	const edited = "A pilot's updated observation";
	const record = (body) => ({ id: "observation", body, link_id: "t3_abcde", parent_id: "t3_abcde", author: "bridgepilot", created_utc: now });
	const children = () => [{ kind: "t1", data: record(revised ? edited : old) }];
	const { aside, page, errors } = await openTopic(t, { signedIn: true, enabled: { x: false }, responses: [
		{ match: (url) => url.includes("/api/comments/search?"), json: { data: [record(old)] } },
		{ match: (url) => url.includes("/api/comments/tree?"), get json() { return { data: children() }; } },
		{ match: (url) => new URL(url).origin === "https://www.reddit.com" && new URL(url).pathname === "/r/ports/comments/abcde.json",
			get json() { return [{ data: { children: [{ kind: "t3", data: { id: "abcde" } }] } }, { data: { children: children() } }]; } },
		...stories.map(({ id }) => ({ match: (url) => url === hnItem(id), json: { id, type: "story", kids: [id * 100] } })),
	] });
	const list = feedList(aside);
	await list.getByText(old, { exact: true }).waitFor();
	await list.getByText(/Comment 1 on Operators/).waitFor();
	const order = () => list.getByRole("listitem").evaluateAll((items) => items.map((item) => item.dataset.commentKey));
	const before = await order();
	await (await sourceThread(page, "https://www.reddit.com/r/ports/comments/abcde/harbor/")).click();
	const detail = threadDetail(aside);
	await detail.getByText(old, { exact: true }).waitFor();
	revised = true;
	await asideSources(aside).click();
	await aside.getByRole("group", { name: "Filter discussions by source" }).getByRole("button", { name: "Refresh discussions" }).click();
	await detail.getByText(edited, { exact: true }).waitFor();
	await detail.getByRole("button", { name: "Show all discussions" }).click();
	assert(await list.getByText(edited, { exact: true }).isVisible(), "the mixed feed reflects the refreshed Reddit reply");
	assert.deepEqual(await order(), before);
	assert.deepEqual(errors, []);
});

test("a wide Topic Article opens both composers from its discussion header", async (t) => {
	const { aside, page, errors } = await openTopic(t, { viewport: { width: 1400, height: 820 } });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	const check = async (prefix) => {
		const toggle = aside.locator("header #app-bar-compose");
		const bar = page.locator(`#${prefix}`);
		await toggle.waitFor();
		assert.equal(await toggle.getAttribute("aria-controls"), prefix);
		assert.equal(await bar.isVisible(), false);
		assert.equal(await aside.locator(".compose-area .compose-toggle").count(), 0);
		await toggle.click();
		await bar.waitFor();
		assert.equal(await toggle.getAttribute("aria-expanded"), "true");
		await toggle.click();
		await bar.waitFor({ state: "hidden" });
		assert.equal(await toggle.getAttribute("aria-expanded"), "false");
	};
	await check("app-topic-feed-compose");
	await commentAction(aside.locator(".comment-more").first());
	await aside.locator(".app-topic-thread-detail").waitFor();
	await check("app-topic-thread-compose");
	assert.deepEqual(errors, []);
});

test("Topic discussion sorting yields to Focus mode and returns on exit", async t => {
	const { page, aside, errors } = await openTopic(t);
	const list = feedList(aside);
	await list.getByText(/Comment 1 on Inspectors/).waitFor();
	assert.equal(await aside.getByRole("searchbox").count(), 0);
	await asideSort(aside).waitFor();
	await commentAction(list.locator(".comment-more").first());
	const detail = threadDetail(aside);
	await detail.locator(".app-topic-comment-body").first().waitFor();
	await aside.locator(".reader-discussion-tools .focus-mode-badge").waitFor();
	assert(await aside.locator(".app-discussion-sort").isHidden());
	await aside.getByRole("button", { name: "Notes", exact: true }).click();
	await aside.getByRole("textbox", { name: "Formatted article notes" }).waitFor();
	assert(await detail.isHidden());
	await aside.getByRole("button", { name: "Discussion", exact: true }).click();
	await detail.waitFor();
	await page.locator("#app-toggle-discussion").click();
	await aside.waitFor({ state: "hidden", timeout: 2500 });
	await page.locator("#app-toggle-discussion").click();
	await detail.waitFor();
	await aside.locator(".focus-mode-badge").click();
	assert(await aside.locator(".app-discussion-sort").isVisible());
	assert.deepEqual(errors, []);
});

test("Compact phone discussion fits a single row of controls and returns to the topic article", async t => {
	const { page, aside, errors } = await openTopic(t, { phone: true });
	await page.setViewportSize({ width: 300, height: 640 });
	await feedList(aside).getByText(/Comment 1 on Operators/).waitFor();
	assert.equal(await aside.getByRole("searchbox").count(), 0);
	const sort = asideSort(aside);
	const compose = aside.locator("#app-bar-compose");
	const bounds = await Promise.all([asideSources(aside), sort, compose].map(button => button.boundingBox()));
	assert(bounds.every(b => b && b.x >= 0 && b.x + b.width <= 300 && b.y === bounds[0].y), JSON.stringify(bounds));
	await sort.tap();
	const menu = aside.getByRole("menu", {name: "Sort", exact: true});
	await menu.waitFor();
	const box = await menu.boundingBox();
	assert(box.x >= 0 && box.x + box.width <= 300);
	await menu.getByRole("menuitemradio", {name: "Newest"}).tap();
	await aside.getByRole("button", {name: "Sort Newest"}).waitFor();
	await aside.locator(".app-discussion-close").tap();
	await page.locator('#app[data-stage="article"]:not([data-moving]) .app-topic-article').waitFor();
	assert.deepEqual(errors, []);
});
