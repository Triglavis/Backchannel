import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const script = read("HNewhere.user.js");
const site = read("site/index.html");
const security = read("SECURITY.md");

test("the release and support links use the project owner while the install identity stays stable", () => {
  assert.match(script, /^\/\/ @namespace\s+https:\/\/github.com\/twalichiewicz\/HNewhere$/m);
  for (const key of ["updateURL", "downloadURL"]) {
    assert.equal(script.match(new RegExp("^// @" + key + "\\s+(\\S+)", "m"))?.[1],
      "https://raw.githubusercontent.com/Triglavis/Backchannel/main/HNewhere.user.js");
  }
  for (const text of [script, site, security, read("README.md")]) {
    assert.doesNotMatch(text, /twalichiewicz\/Backchannel/i);
  }
  const version = script.match(/^\/\/ @version\s+(\S+)/m)[1];
  assert.ok(security.includes("| " + version + " "));
});

test("disclosures identify discussion lookup data, preview hosts and download checks", () => {
  for (const endpoint of ["discussions.backchnnl.app", "/v1/discussions", "/v1/threads/", "publish.x.com/oembed",
    "www.youtube.com/oembed", "i.ytimg.com", "/app-downloads.json"]) {
    assert.ok(script.includes(endpoint), endpoint);
    assert.ok(security.includes(endpoint), endpoint);
  }
  for (const text of [script, site]) {
    const policy = text.split('class="privacy-meta">')[1].split("</div>")[0];
    for (const detail of ["discussions.backchnnl.app", "including the path", "thread ID", "tracking parameters", "video ID", "platform name"]) {
      assert.ok(policy.includes(detail), detail);
    }
  }
});
