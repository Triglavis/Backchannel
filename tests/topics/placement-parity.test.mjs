import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { titleTerms } from "../../topics/grouping.mjs";
import { buildPlacement, placePage } from "../../topics/placement.mjs";

const NOW = Date.UTC(2026, 11, 1);
const source = readFileSync(new URL("../../HNewhere.user.js", import.meta.url), "utf8");

function slice(start, end = "\n\t}\n") {
  const from = source.indexOf(start);
  if (from < 0) throw new Error("missing " + start);
  return source.slice(from, source.indexOf(end, from) + end.length);
}

const device = new Function([
  slice("\tconst TOPICS = [", "\n\t];\n"),
  slice("\tconst SOURCE_KEY_SEPARATOR = ", ";\n"),
  slice("\tfunction parseSourceKey(key) {"),
  slice("\tconst TOPIC_PLACEMENT_MIN_SHARED = ", ";\n"),
  slice("\tconst TOPIC_PLACEMENT_EVENT_POSTS = ", ";\n"),
  slice("\tconst PLACEMENT_SHARE_PARAMETER = ", ";\n"),
  slice("\tconst PLACEMENT_STOP_WORDS = ", "\n\t).split(/\\s+/));\n"),
  slice("\tfunction isSharedTopicId(id) {"),
  slice("\tfunction placementTitleTerms(title) {"),
  slice("\tfunction placementShareFreeKey(key) {"),
  slice("\tfunction parseTopicPlacement(data) {"),
  slice("\tfunction placeTopicPage(placement, { key = \"\", title = \"\" } = {}) {"),
  "return { placementTitleTerms, parseTopicPlacement, placeTopicPage };",
].join("\n"))();

function fixture() {
  const titles = [
    "Samsung cuts consumer GPU supply as memory goes to datacenters",
    "Board partners confirm fewer gaming GPUs this quarter",
    "Memory makers raise contract prices again",
    "Utility asks regulators to cap datacenter hookups",
  ];
  const stories = titles.map((label, n) => ({
    id: "story:Q" + n, label,
    pages: [{ key: "outlet" + n + ".example/2026/12/story-" + n }, { key: "wire" + n + ".example/a/" + n + "?smid=nytcore-ios-share" }],
  }));
  const index = {
    version: 1, generatedAt: new Date(NOW).toISOString(),
    topics: stories.map(({ id, label }) => ({ id, label, kind: "story" })),
    pages: stories.flatMap(({ id, pages }) => pages.map(({ key }) => ({ key, topicIds: [id] }))),
  };
  const nodes = [{ id: "storyline:M", level: "storyline", parent_id: null, interest: "technology", name: "Memory makers put datacenter orders first" }];
  const parents = stories.map(({ id }, n) => ({ story_id: id, storyline_id: n < 3 ? "storyline:M" : null, interest: "technology" }));
  const pageTitles = new Map(stories.flatMap(({ pages, label }) => pages.map(({ key }) => [key, label])));
  return JSON.parse(buildPlacement({ index, nodes, parents, titles: pageTitles, generatedAt: NOW }));
}

test("the device's title terms match the Worker's", () => {
  for (const title of [
    "Samsung cuts consumer GPU supply as memory goes to datacenters",
    "What the new law means for you — and why it's coming now",
    "Ünïcödé café: 3 numbers 2026, a b c and the U.S.",
    "Introducing the developer update: better releases today",
  ]) {
    assert.deepEqual(device.placementTitleTerms(title), titleTerms(title), title);
  }
});

test("the device places a page where the Worker does", () => {
  const raw = fixture();
  const parsed = device.parseTopicPlacement(raw);
  const cases = [
    { key: "outlet0.example/2026/12/story-0" },
    { key: "wire1.example/a/1" },
    { key: "wire2.example/a/2?smid=nytcore-ios-share" },
    { key: "unknown.example/x", title: "Samsung GPU supply cuts hit consumer cards" },
    { key: "unknown.example/y", title: "Memory makers raise contract prices" },
    { key: "unknown.example/z", title: "Two words" },
    { title: "Regulators cap datacenter hookups, utility asks" },
  ];
  for (const page of cases) {
    const worker = placePage(raw, page);
    const mine = device.placeTopicPage(parsed, page);
    assert.deepEqual(mine && { story: mine.story, path: mine.path, openingNode: mine.openingNode, storyReliable: mine.storyReliable }, worker, JSON.stringify(page));
  }
});
