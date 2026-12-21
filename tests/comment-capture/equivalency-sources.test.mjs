import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { discussionRowMetrics, frontPageHTML, launchApp, openFrontPages, STORIES, waitFor } from "./harness.mjs";
import inventory from "../equivalency/inventory.json" with { type: "json" };

const article = STORIES[0].url;
const reader = "https://backchnnl.app/";
const ids = inventory.sources.map(source => source.adapter);
const allSources = Object.fromEntries(ids.map((id) => [id, true]));
const host = new URL(article).hostname;
const at = "2026-01-02T03:04:05Z";
const wikiPage = "Talk:Public libraries";
const did = "did:plc:fixture";
const bskyURI = `at://${did}/app.bsky.feed.post/`;
const feedURL = (id) => `https://framed.example.com/${id}-listing`;

function reply(endpoint, json, query = {}) {
  return {
    match(address) {
      const url = new URL(address);
      return url.origin + url.pathname === endpoint &&
        Object.entries(query).every(([key, value]) => url.searchParams.get(key) === value);
    },
    json,
  };
}

function redditPost(url) {
  return {
    id: "library", title: "Public libraries", url, subreddit: "books", author: "reader",
    permalink: "/r/books/comments/library/public_libraries/", num_comments: 1, score: 12, created_utc: 1767323045,
  };
}

function lobstersPost(url) {
  return {
    short_id: "lib", title: "Library catalogs", url, comments_url: "https://lobste.rs/s/lib",
    submitter_user: "reader", comment_count: 1, created_at: at,
  };
}

function lemmyPost(url) {
  return {
    post: { id: 15, name: "Library catalog discussion", url, published: at },
    counts: { comments: 1 }, community: { name: "books" }, creator: { name: "reader" },
  };
}

function bskyPost(id, text, url) {
  return {
    uri: bskyURI + id, record: { text, createdAt: at }, author: { did, handle: "reader.example" },
    embed: { external: { uri: url, title: "A library tour" } }, indexedAt: at, replyCount: id === "root" ? 1 : 0,
  };
}

const hnListing = {
  match: (url) => url === "https://news.ycombinator.com/news",
  text: frontPageHTML([STORIES[0]]),
};
const redditAPI = "https://www.reddit.com";
const lemmyAPI = "https://lemmy.world/api/v3";
const bskyAPI = "https://public.api.bsky.app/xrpc/app.bsky.feed.";
const constellation = "https://constellation.microcosm.blue";
const wikiAPI = "https://en.wikipedia.org/w/api.php";
const hn = "Hacker News reader at the library";
const reddit = "Reddit reader at the library";
const x = "X reader at the library";
const bluesky = "Bluesky reader at the library";
const lobsters = "Lobsters reader at the library";
const wikipedia = "Wikipedia reader at the library";
const hypothesis = "Hypothes.is reader at the library";
const mastodon = "Mastodon reader at the library";
const lemmy = "Lemmy reader at the library";
const blRoot = bskyPost("root", bluesky, article);
const wikiTitle = { pageid: 23, title: wikiPage };
const redditListing = (post) => ({ data: { children: [{ kind: "t3", data: post }] } });

const discussionResponses = [
  hnListing,
  reply("https://hacker-news.firebaseio.com/v0/item/9001.json", {
    ...STORIES[0], type: "story", descendants: 1, kids: [900100],
  }),
  reply("https://hacker-news.firebaseio.com/v0/item/900100.json", {
    id: 900100, type: "comment", by: "reader", parent: 9001, text: hn, time: STORIES[0].time,
  }),
  reply(redditAPI + "/api/info.json", redditListing(redditPost(article))),
  reply(redditAPI + "/search.json", redditListing(redditPost(article))),
  reply(redditAPI + "/r/books/comments/library.json", [
    redditListing(redditPost(article)), { data: { children: [{ kind: "t1", data: {
      id: "publicnote", body: reddit, author: "reader", parent_id: "t3_library", link_id: "t3_library", replies: "",
    } }] } },
  ]),
  reply("https://cdn.syndication.twimg.com/tweet-result", {
    id_str: "101", user: { screen_name: "reader" }, text: x, entities: { urls: [{ expanded_url: article }] },
  }, { id: "101" }),
  reply(constellation + "/links/all", { links: { "app.bsky.feed.post": { ".embed.external.uri": { records: 1 } } } }, { target: article }),
  reply(constellation + "/xrpc/blue.microcosm.links.getBacklinks", { records: [{ did, collection: "app.bsky.feed.post", rkey: "root" }] }, { subject: article }),
  reply(bskyAPI + "getPosts", { posts: [blRoot] }, { uris: blRoot.uri }),
  reply(bskyAPI + "getPostThread", { thread: { post: blRoot, replies: [{ post: bskyPost("reply", "Bluesky reply", article) }] } }, { uri: blRoot.uri }),
  reply(`https://lobste.rs/domains/${host}.json`, [lobstersPost(article)]),
  reply("https://lobste.rs/s/lib.json", { ...lobstersPost(article), comments: [{ short_id: "note", comment: lobsters, commenting_user: "reader" }] }),
  reply(wikiAPI, { query: { exturlusage: [{ ...wikiTitle, url: article, ns: 1 }] } }, { list: "exturlusage", eunamespace: "1|3|4|5" }),
  reply(wikiAPI, { query: { pages: [{ ...wikiTitle, revisions: [{ timestamp: at }] }] } }, { prop: "revisions", titles: wikiPage }),
  reply(wikiAPI, { discussiontoolspageinfo: { threaditemshtml: [{
    type: "comment", id: "library", author: "Reader", timestamp: at, html: `<p>${wikipedia} <a href="${article}">Citation</a></p>`,
  }] } }, { action: "discussiontoolspageinfo", page: wikiPage }),
  reply("https://api.hypothes.is/api/search", { rows: [{ id: "note", text: hypothesis, uri: article, created: at, user: "acct:reader@hypothes.is" }] }),
  reply(`https://www.tootfinder.ch/rest/api/search/${host}`, [{ id: "13", url: "https://social.example/@reader/13", content: mastodon, created_at: at, card: { url: article } }]),
  reply(lemmyAPI + "/search", { posts: [lemmyPost(article)] }, { type_: "Url", q: article }),
  reply(lemmyAPI + "/comment/list", { comments: [
    { comment: { id: 16, path: "0.16", content: lemmy, published: at }, creator: { name: "reader" } },
  ] }, { post_id: "15" }),
];

const xSearch = `<!doctype html><html><body><a data-testid="AppTabBar_Profile_Link" href="/reader">Profile</a>
  <article data-testid="tweet"><div data-testid="User-Name"><a href="/reader">Reader</a></div>
  <div data-testid="tweetText">Library article <a href="${article}">link</a></div>
  <a href="/reader/status/101"><time datetime="${at}">January 2</time></a></article></body></html>`;

const comments = [
  ["hn:900100", hn], ["reddit:publicnote", reddit], ["x:101", x], ["bsky:did:plc:fixture/root", bluesky],
  ["lobsters:note", lobsters], ["wikipedia:library", wikipedia], ["hypothesis:note", hypothesis],
  ["mastodon:https://social.example/@reader/13", mastodon], ["lemmy:16", lemmy],
];

for (const surface of ["Sidebar", "Reader"]) {
  test(`${surface} discovers and displays article discussions from nine enabled sources`, { timeout: 60000 }, async () => {
    const sidebar = surface === "Sidebar";
    const app = await launchApp({
      topHosts: [host, "x.com"], sharedStore: true, tabs: true, handler: "Tampermonkey",
      settings: { sources: allSources, autoOpenSidebar: true, frontPageMode: "sources", updateCheck: false },
      responses: discussionResponses,
    });
    try {
      await app.context.route("https://x.com/search?**", (route) => route.fulfill({ contentType: "text/html", body: xSearch }));
      await app.page.goto(sidebar ? article : reader);
      if (!sidebar) await app.page.locator(`#app-list-body .browse-title-link[href="${article}"]`).first().click();
      const observed = () => app.page.locator("#comments-content .comment[data-comment-id]").evaluateAll(
        (nodes) => Object.fromEntries(nodes.map((node) => [node.dataset.commentId, node.querySelector(".md")?.textContent || node.textContent])),
      );
      await waitFor(async () => {
        const displayed = await observed();
        return comments.every(([key, body]) => displayed[key]?.includes(body));
      }, 25000);
      const displayed = await observed();
      for (const [key, body] of comments) {
        assert(displayed[key]?.includes(body), `${surface} did not display ${key}. Displayed keys: ${Object.keys(displayed).join(", ")}`);
        if (!sidebar) {
          const row = app.page.locator(`#comments-content .comment[data-comment-id="${key}"]`);
          assert.deepEqual(await discussionRowMetrics(row), {
            source: key.split(":")[0], visible: true, centered: true, aligned: true, collapseIcons: 0,
          }, key);
        }
      }
      assert.deepEqual(app.errors, []);
    } finally {
      await app.browser.close();
    }
  });
}

const standalone = inventory.sources.filter(source => source.webFeed).map(source => source.adapter);
const technology = { hn: "front", reddit: "subreddits", bsky: "feed", lobsters: "front", lemmy: "community" };

test("Each registered source has the expected standalone and Technology feed eligibility", async () => {
  const path = process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url);
  const original = await readFile(path, "utf8");
  const init = "init().catch(console.error);";
  assert(original.includes(init), "userscript initialization entry point");
  const source = original.replace(init, "window.catalog = { registeredSourceIds, frontPageFeedsForView };");
  const app = await launchApp({ source });
  try {
    await app.page.goto(reader);
    await app.page.waitForFunction(() => Boolean(window.catalog));
    const plans = await app.page.evaluate(() => {
      const plans = {};
      for (const id of window.catalog.registeredSourceIds()) {
        plans[id] = {};
        for (const mode of ["sources", "topics"]) {
          const settings = { sources: { [id]: true }, frontPageMode: mode, frontPageTopics: ["technology"] };
          plans[id][mode] = window.catalog.frontPageFeedsForView(settings)
            .map(({ source, kind, topic }) => [source, kind, topic || ""]);
        }
      }
      return plans;
    });
    assert.deepEqual(Object.keys(plans).sort(), [...ids].sort(), "every workbook source is registered");
    for (const id of ids) {
      const front = standalone.includes(id) ? [[id, "front", ""]] : [];
      assert.deepEqual(plans[id].sources, front, id + " standalone feed");
      const topics = technology[id] ? [[id, technology[id], "technology"]] : front;
      assert.deepEqual(plans[id].topics, topics, id + " Technology feed or standalone fallback");
    }
  } finally {
    await app.browser.close();
  }
});

const feedResponses = [
  { ...hnListing, text: frontPageHTML([STORIES[1]]) },
  reply(redditAPI + "/r/popular.json", redditListing(redditPost(feedURL("reddit")))),
  reply(redditAPI + "/r/technology%2BFuturology.json", redditListing(redditPost(feedURL("technology-reddit")))),
  reply("https://lobste.rs/hottest.json", [lobstersPost(feedURL("lobsters"))]),
  reply(lemmyAPI + "/post/list", { posts: [lemmyPost(feedURL("technology-lemmy"))] }, { community_name: "technology@lemmy.world" }),
  reply(lemmyAPI + "/post/list", { posts: [lemmyPost(feedURL("lemmy"))] }),
  reply("https://mastodon.social/api/v1/trends/links", [{ url: feedURL("mastodon"), title: "Library news" }]),
  reply(bskyAPI + "getFeed", { feed: [{ post: bskyPost("feed", "A library tour", feedURL("bsky")) }] }),
];

for (const surface of ["Sidebar", "Reader"]) {
  for (const mode of ["sources", "topics"]) {
    const interest = mode === "topics";
    const name = interest ? "Technology" : "standalone";
    test(`${surface} lists the expected articles from ${name} source feeds`, { timeout: 30000 }, async () => {
      const sidebar = surface === "Sidebar";
      const app = await launchApp({
        topHosts: [host], sharedStore: true, handler: "Tampermonkey", responses: feedResponses,
        settings: { sources: { ...allSources, x: false }, autoOpenSidebar: true, frontPageMode: mode,
          frontPageTopics: ["technology"], frontPageIncludeTopLinks: false, updateCheck: false },
      });
      try {
        await app.page.goto(sidebar ? article : reader);
        const timeline = sidebar ? await openFrontPages(app.page) : app.page;
        const urls = interest
          ? [STORIES[1].url, feedURL("technology-reddit"), feedURL("technology-lemmy"), feedURL("lobsters"), feedURL("bsky")]
          : [STORIES[1].url, feedURL("reddit"), feedURL("lemmy"), feedURL("lobsters"), feedURL("mastodon")];
        const list = timeline.locator("#app-list-body");
        const links = () => list.locator(".browse-title-link").evaluateAll((nodes) => nodes.map((a) => a.href).sort());
        await waitFor(async () => (await links()).length >= urls.length, 10000);
        assert.deepEqual(await links(), urls.sort());
        assert.deepEqual(app.errors, []);
      } finally {
        await app.browser.close();
      }
    });
  }
}
