import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const scriptPath = process.env.BC_SCRIPT || new URL("../../HNewhere.user.js", import.meta.url);
const source = await readFile(scriptPath, "utf8");
const position = source.indexOf("function redditReadPath(");
const start = source.lastIndexOf("// #region hnewhere-test-export", position);
const end = source.indexOf("// #endregion hnewhere-test-export", position);
assert(start >= 0 && end > start, "Reddit transport test exports are missing");
const { publicRedditJSON, redditReadPath } = new Function(`${source.slice(start, end)}; return { publicRedditJSON, redditReadPath };`)();

test("the Reddit bridge normalizes combined listings without enlarging the allowed paths", () => {
  const expected = "/r/science%2Bspace.json?limit=100";
  assert.equal(redditReadPath("/r/science+space.json?limit=100"), expected);
  assert.equal(redditReadPath("/r/science%2bspace.json?limit=100"), expected);
  assert.equal(redditReadPath(expected), expected);
  assert.equal(redditReadPath("/r/science%252Bspace.json?limit=100"), null);
  assert.equal(redditReadPath("/r/science%2Fspace.json?limit=100"), null);
});

test("the Reddit bridge opens search only for one article address", () => {
  const search = (query, extra = "") => "/search/?type=posts&q=" + encodeURIComponent(query) + extra;
  for (const path of [search("url:www.example.com/article"), search("url:www.example.com/watch?v=abc&part=two"), "/duplicates/abc123.json?limit=100"]) {
    assert.equal(redditReadPath(path), path);
  }
  for (const path of [
    search("example"), search("url:www.example.com/article OR author:someone"), search("author:someone"), search("url:"),
    search("url:www.example.com/article", "&sort=new"), "/search/?q=url%3Awww.example.com", "/search/?type=users&q=url%3Awww.example.com",
    "/search?type=posts&q=url%3Awww.example.com", "/r/news/search/?type=posts&q=url%3Awww.example.com",
    "/duplicates/abc123.json?limit=101", "/duplicates/abc123.json?after=t3_abc", "/duplicates/abc123", "/duplicates/abc%2F123.json",
  ]) assert.equal(redditReadPath(path), null, path);
});

test("the signed-in bridge preserves deeply nested discussion replies", () => {
  let node = { kind: "t1", data: { id: "leaf", body: "deep reply", author: "reader", replies: "" } };
  for (let index = 0; index < 12; index++) {
    node = { kind: "t1", data: { id: `level${index}`, body: "reply", author: "reader", replies: { kind: "Listing", data: { children: [node] } } } };
  }
  const result = publicRedditJSON([{ data: { children: [] } }, { data: { children: [node] } }]);
  assert.match(JSON.stringify(result), /deep reply/);
});

test("the bridge still bounds large responses and excludes private fields", () => {
  const sanitized = publicRedditJSON({ data: { children: [{ kind: "t1", data: { id: "ok", body: "public", access_token: "private-value" } }] } });
  assert.doesNotMatch(JSON.stringify(sanitized), /private-value/);
  assert.throws(() => publicRedditJSON({ data: { children: [{ data: { body: "x".repeat(2000001) } }] } }), /too large/);
});
