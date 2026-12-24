import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import { discussionRowMetrics, launchApp, STORIES } from "./harness.mjs";

const origin = "https://discussions.backchnnl.app";
const article = "https://journal.example.org/article";
const now = Date.now();

function record(source, kind, id, properties) {
  return { source, kind, id, publishedAt: now, observedAt: now, ...properties };
}

const post = record("reddit", "thread", "abc", {
  threadId: "abc", permalink: "https://www.reddit.com/r/science/comments/abc", title: "Indexed post", articleUrl: article,
});
const root = record("reddit", "comment", "def", {
  threadId: "abc", permalink: "https://www.reddit.com/comments/abc/_/def/", parentId: null, body: "Indexed discussion",
});
const reply = record("reddit", "comment", "ghi", {
  threadId: "abc", permalink: "https://www.reddit.com/comments/abc/_/ghi/", parentId: "def", body: "Indexed reply",
});

const shipped = () => readFile(new URL("../../HNewhere.user.js", import.meta.url), "utf8");

async function withIndex() {
  const script = await shipped();
  const off = "const DISCUSSION_INDEX_ORIGIN = null;";
  assert.equal(script.split(off).length, 2, "the script ships with the index off");
  return script.replace(off, `const DISCUSSION_INDEX_ORIGIN = ${JSON.stringify(origin)};`);
}

async function readerFixture(answer, storage = new Map(), script = null) {
  script ??= await withIndex();
  const entry = script.lastIndexOf("\n\tif (isSidebarSettingsPage) {");
  assert.ok(entry > 0);
  const requests = [];
  const settings = { sources: { reddit: true, x: true } };
  const context = vm.createContext({
    GM: {
      info: { scriptHandler: "Tampermonkey" },
      getValue: async (key, defaultValue) => key === "HNewhere:settings" ? settings : storage.get(key) ?? defaultValue,
      setValue: async () => {},
      xmlHttpRequest(options) {
        const url = new URL(options.url);
        requests.push({ url, anonymous: options.anonymous });
        queueMicrotask(() => {
          const { status = 404, data = {}, finalUrl = url.href } = answer(url) || {};
          options.onload({ status, finalUrl, responseText: JSON.stringify(data) });
        });
      },
    },
    URL, URLSearchParams, AbortController, console, crypto, setTimeout, clearTimeout, setInterval, clearInterval,
    location: new URL("https://backchnnl.app/"), document: { querySelector() { return null; } },
    addEventListener() {}, removeEventListener() {},
  });
  vm.runInContext("window = top = self = globalThis;", context);
  const sources = vm.runInContext(script.slice(0, entry) + `
    return { reddit: getSource("reddit"), x: getSource("x"),
      topic: (thread, published) => readAppTopicComments({
        published: new Set(published ? [thread.key] : []), revisions: new Map(), hnItems: new Map(), controller: new AbortController(),
      }, thread, 20, true, () => true),
    };
  })();`, context);
  return { ...sources, requests };
}

test("the shipped Reader looks for Reddit and X discussions without asking an index", async () => {
  const { reddit, x, topic, requests } = await readerFixture((url) => url.hostname === "www.reddit.com" && !url.pathname.includes("/comments/")
    ? { status: 200, data: { data: { children: [] } } } : { status: 503 }, new Map(), await shipped());
  await reddit.discover(article);
  await reddit.loadThread({ id: "abc", key: "reddit:abc", commentCount: 1 }).catch(() => {});
  await x.discover(article);
  await topic({ source: "x", id: "42", key: "x:42", articleURL: article, commentCount: 2 }, true);
  assert.ok(requests.some(({ url }) => url.hostname === "www.reddit.com"), "the live sources are still asked");
  assert.deepEqual(requests.filter(({ url }) => url.hostname.endsWith("backchnnl.app")).map(({ url }) => url.href), []);
});

test("the Reader resolves both sources in the shared v1 discussion contract", async () => {
  const examples = JSON.parse(await readFile(new URL("../../contracts/v1/discussions.json", import.meta.url)));
  for (const source of ["reddit", "x"]) {
    const { listing, detail } = examples[source];
    const fixture = await readerFixture((url) => {
      assert.equal(url.origin, origin);
      if (url.pathname === "/v1/discussions") {
        assert.equal(url.searchParams.get("source"), source);
        assert.equal(url.searchParams.get("url"), detail.thread.articleUrl);
        return { status: 200, data: listing };
      }
      assert.equal(url.pathname, "/v1/threads/" + source + "/" + detail.thread.id);
      return { status: 200, data: detail };
    });
    const [discussion] = await fixture[source].discover(detail.thread.articleUrl);
    assert.equal(discussion.key, source + ":" + detail.thread.id);
    const thread = await fixture[source].loadThread(discussion);
    const [first, nested] = detail.comments;
    const parent = await thread.getComment(source + ":" + first.id);
    assert.deepEqual([...parent.replyKeys], [source + ":" + nested.id]);
    assert.ok(fixture.requests.every(({anonymous}) => anonymous === true));
  }
});

test("the Reader finds a first-party Reddit discussion and loads its nested indexed replies", async () => {
  const { reddit, requests } = await readerFixture((url) => {
    if (url.origin !== origin) return { status: 403 };
    if (url.pathname === "/v1/discussions") return { status: 200, data: { threads: [post], nextCursor: null } };
    if (url.searchParams.has("cursor")) return { status: 200, data: { thread: post, comments: [reply], nextCursor: null } };
    return { status: 200, data: { thread: post, comments: [root], nextCursor: 2 } };
  });
  const [discussion] = await reddit.discover(article + "?utm_source=newsletter#section");
  assert.equal(discussion.key, "reddit:abc");
  assert.equal(discussion.title, "Indexed post");
  const reader = await reddit.loadThread(discussion);
  assert.deepEqual([...reader.rootKeys], ["reddit:def"]);
  assert.deepEqual([...(await reader.getComment("reddit:def")).replyKeys], ["reddit:ghi"]);
  assert.equal((await reader.getComment("reddit:ghi")).parentKey, "reddit:def");
  assert.equal(requests[0].url.searchParams.get("url"), article);
  assert.equal(requests[0].url.searchParams.get("source"), "reddit");
  assert.ok(requests.every(({ url, anonymous }) => url.origin === origin && anonymous === true));
});

test("X discovery and Topic Articles show a known post and its replies from the index", async () => {
  const post = record("x", "thread", "42", { threadId: "42", permalink: "https://x.com/ann/status/42",
    articleUrl: article, author: "Display name", body: "An indexed public post" });
  const reply = record("x", "comment", "43", { threadId: "42", permalink: "https://x.com/bob/status/43",
    parentId: "42", body: "A reply <script>safe text</script>" });
  const unrelated = { ...reply, id: "50", threadId: "99", permalink: "https://x.com/bob/status/50" };
  const cachedRoot = { source: "x", key: "x:42", replyKeys: [], bodyHTML: "An earlier public post" };
  const cacheKey = "HNewhere:thread_cache:x:" + new URL(article).host + new URL(article).pathname;
  const cached = new Map([[cacheKey, { version: 1, at: now, rootKeys: ["x:42"], rootTimes: [],
    comments: { [cachedRoot.key]: cachedRoot } }]]);
  const { x, topic, requests } = await readerFixture((url) => {
    if (url.origin !== origin) return { status: 503 };
    if (url.pathname === "/v1/discussions") {
      return { status: 200, data: { threads: [post, { ...post, articleUrl: article + "-another" }], nextCursor: null } };
    }
    assert.equal(url.pathname, "/v1/threads/x/42");
    return { status: 200, data: { thread: post, comments: [unrelated, reply], nextCursor: null } };
  }, cached);
  const discussions = await x.discover(article);
  assert.deepEqual([...discussions].map(({ key }) => key), ["x:42"]);
  const [discussion] = discussions;
  const reader = await x.loadThread(discussion);
  assert.deepEqual([...reader.rootKeys], ["x:42"]);
  assert.deepEqual([...(await reader.getComment("x:42")).replyKeys], ["x:43"]);
  assert.equal((await reader.getComment("x:42")).author, "ann");
  assert.equal(await reader.getComment("x:50"), null);
  const known = { source: "x", id: "42", key: "x:42", articleURL: article, commentCount: 2 };
  const loaded = await topic(known, true);
  assert.deepEqual([...loaded.comments].map(({ comment }) => comment.key), ["x:43"]);
  assert.doesNotMatch(loaded.comments[0].comment.bodyHTML, /<script>/);
  assert.ok(requests.every(({ url, anonymous }) => url.origin === origin && anonymous === true));
  requests.length = 0;
  assert.equal((await topic(known, false)).comments.length, 0);
  assert.equal(requests.length, 0, "unpublished topic membership stays local");
});

test("a miss keeps the Reddit adapter available and sensitive URLs never go to the index", async () => {
  const { reddit, requests } = await readerFixture((url) => {
    if (url.origin === origin) return { status: 503 };
    if (url.hostname === "www.reddit.com") {
      if (!url.pathname.includes("/comments/")) return { status: 200, data: { data: { children: [] } } };
      return { status: 200, data: [{ data: { children: [] } }, { data: { children: [{
        kind: "t1", data: { id: "legacy", link_id: "t3_abc", parent_id: "t3_abc", body: "Provider reply" },
      }] } }] };
    }
  });
  const discussion = { id: "abc", key: "reddit:abc", commentCount: 1 };
  const result = await reddit.loadThread(discussion);
  assert.deepEqual([...result.rootKeys], ["reddit:legacy"]);
  assert.deepEqual(requests.map(({ url }) => url.hostname), ["discussions.backchnnl.app", "www.reddit.com"]);
  requests.length = 0;
  await reddit.discover(article + "?token=private#secret");
  assert.ok(!requests.some(({ url }) => url.origin === origin));
});

test("the web Reader displays indexed Reddit and X replies together", { timeout: 30000 }, async (t) => {
  const articleUrl = STORIES[0].url;
  const reddit = { ...post, articleUrl };
  const x = record("x", "thread", "1042", { threadId: "1042", permalink: "https://x.com/ann/status/1042",
    articleUrl, author: "Display name", body: "Indexed original X post" });
  const xReply = record("x", "comment", "1043", { threadId: "1042", permalink: "https://x.com/bob/status/1043",
    parentId: "1042", body: "Indexed X reply" });
  const app = await launchApp({
    source: await withIndex(),
    handler: "Tampermonkey", settings: { sources: { hn: true, reddit: true, x: true }, updateCheck: false },
    responses: [
      { match: (url) => url.startsWith(origin + "/v1/discussions") && new URL(url).searchParams.get("source") === "reddit",
        json: { threads: [reddit], nextCursor: null } },
      { match: (url) => url.startsWith(origin + "/v1/discussions") && new URL(url).searchParams.get("source") === "x",
        json: { threads: [x], nextCursor: null } },
      { match: (url) => url.startsWith(origin + "/v1/threads/reddit/abc?"),
        json: { thread: reddit, comments: [root, reply], nextCursor: null } },
      { match: (url) => url.startsWith(origin + "/v1/threads/x/1042?"),
        json: { thread: x, comments: [xReply], nextCursor: null } },
    ],
  });
  t.after(() => app.browser.close());
  const { page, requests } = app;
  await page.goto("https://backchnnl.app/");
  await page.locator(".browse-title-link").filter({ hasText: STORIES[0].title }).first().click();
  const body = page.locator("#comments-content");
  for (const [id, label] of [["reddit:ghi", "Indexed reply"], ["x:1043", "Indexed X reply"]]) {
    const row = body.locator(`[data-comment-id="${id}"]`);
    await row.waitFor({ timeout: 15000 });
    assert.match(await row.innerText(), new RegExp(label));
    assert.deepEqual(await discussionRowMetrics(row), {
      source: id.split(":")[0], visible: true, centered: true, aligned: true, collapseIcons: 0,
    });
  }
  assert.ok(requests.filter(({ url }) => url.startsWith(origin)).every(({ anonymous }) => anonymous === true));
  assert.ok(!requests.some(({ url }) => new URL(url).hostname === "www.reddit.com" && new URL(url).pathname.startsWith("/comments/")));
});
