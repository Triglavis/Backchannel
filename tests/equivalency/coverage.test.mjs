import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { engines, evaluate, obligations, parseRun, readRuns, sections, surfaces, validate, verdict } from "./coverage.mjs";
import inventory from "./inventory.json" with { type: "json" };
import evidence from "./evidence.json" with { type: "json" };

const root = fileURLToPath(new URL("../../", import.meta.url));
const product = readFileSync(join(root, "HNewhere.user.js"), "utf8");

test("every inventory row and mapped assertion identifies a valid surface and CI lane", () => {
  validate(inventory, evidence, root);
});

test("Settings sections and default preference keys in the product are accounted for", () => {
  const sectionsInProduct = [...product.matchAll(/<button\b[^>]*data-settings-section="([a-z]+)"/g)].map(m => m[1]);
  const sectionsInInventory = inventory.settings.map(row => row.area.split(" · ")[1].toLowerCase()).filter(s => s !== "navigation");
  assert.deepEqual(new Set(sectionsInProduct), new Set(sectionsInInventory), "Update the inventory when a Settings section changes");
  const defaults = /\bconst DEFAULT_SETTINGS = \{([\s\S]+?)\n\s*\};/.exec(product);
  assert.ok(defaults, "Settings default declaration not found");
  const keys = [...defaults[1].matchAll(/^\s*(\w+):/gm)].map(m => m[1]).sort();
  const covered = [...inventory.features, ...inventory.settings].flatMap(row => row.preferenceKeys ?? []).sort();
  assert.deepEqual(covered, keys, "Link each shared preference to its owning workflow");
});

test("the Node reporter distinguishes passing, failed, skipped and unfinished tests", t => {
  const dir = mkdtempSync(join(tmpdir(), "bc-report-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = join(dir, "fixture.mjs");
  writeFileSync(fixture, "import test from 'node:test'; test('p',()=>{}); test('f',()=>{throw Error('failure')}); test.skip('s'); test.todo('t');");
  // The parent is also a node:test worker. The child needs its own runner.
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ["--test", "--test-reporter="+new URL("reporter.mjs", import.meta.url), fixture], { encoding: "utf8", env });
  assert.equal(result.status, 1, result.stderr);
  const observed = parseRun(result.stdout);
  assert.equal(observed.complete,true);
  assert.deepEqual([...observed.cases.values()], ["pass","fail","skip","todo"]);
  assert.equal(parseRun(result.stdout.split('{"complete":true}')[0] + '{"file":').complete, false);
  assert.equal(parseRun('{"complete":true}\n').complete, false);
});

const item = { id: "example", name: "Example workflow", states: surfaces.map(() => "Present") };
const fixtureInventory = Object.fromEntries(sections.map(section => [section, section === "features" ? [item] : []]));
const sample = { file: "tests/comment-capture/example.test.mjs", test: "exercises the workflow", surfaces: ["manager-reader"], scope: "Checks the Reader workflow." };
function observe(outcome, proof = sample) {
  const runs = Object.fromEntries(engines.map(engine => [engine, {
    complete: true, cases: new Map(outcome ? [[sample.file+"\n"+sample.test, outcome]] : []),
  }]));
  return evaluate(fixtureInventory, { example: [proof] }, runs);
}

test("a skipped, failed, missing or unplanned TODO case cannot satisfy automated coverage", () => {
  for (const outcome of ["skip","fail",null,"todo"]) {
    const result = observe(outcome);
    assert.equal(result.problems.length, 3);
    assert.equal(verdict(result.rows[0],"manager-reader"),"Broken test coverage");
  }
  const result = observe("todo",{ ...sample, todo: true });
  assert.equal(result.problems.length,0);
  assert.equal(verdict(result.rows[0],"manager-reader"),"Open TODO");
  assert.equal(verdict(observe("pass").rows[0],"manager-sidebar"),"No mapped test");
  assert.equal(verdict(observe("pass").rows[0],"manager-reader"),"Fixture evidence");
});

test("a browser pass cannot satisfy another surface or a different source capability", () => {
  assert.equal(verdict(observe("pass").rows[0],"manager-sidebar"),"No mapped test");
  const feed = observe("pass",{ ...sample, part:"feeds" }).rows[0];
  assert.equal(verdict(feed,"manager-reader","discussions"),"No mapped test");
});

test("removing an engine, surface or replacing executable coverage with a TODO drops an obligation", () => {
  const required = (...proofs) => obligations(fixtureInventory, { example: proofs });
  assert.equal(required(sample).size,3);
  assert.equal(required({ ...sample, engines:["firefox"] }).size,1);
  assert.equal(required({ ...sample, surfaces:["manager-reader","manager-sidebar"] }).size,6);
  assert.equal(required({ ...sample, todo:true }).size,0);
  assert.deepEqual(required(sample),required({ ...sample, test:"replacement behavior check" }));
});

test("the Actions report publishes open checks and fails when a browser artifact is lost", t => {
  const dir = mkdtempSync(join(tmpdir(), "bc-matrix-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // Mock runner events for the report itself. These never become product evidence.
  for (const engine of engines) {
    const events = new Set();
    for (const p of Object.values(evidence).flat()) {
      if ((p.lane ?? "browser") !== "browser" || !(p.engines ?? engines).includes(engine)) continue;
      events.add(JSON.stringify({ file:p.file, test:p.test, outcome:p.todo ? "todo" : "pass" }));
    }
    writeFileSync(join(dir,engine+".jsonl"),[...events,'{"complete":true}'].join("\n")+"\n");
  }
  const env = { GITHUB_STEP_SUMMARY: join(dir,"summary.md") };
  const run = () => spawnSync(process.execPath, [join(root,"tests/equivalency/report.mjs"),dir,dir], { env, encoding:"utf8" });
  const pass=run();
  assert.equal(pass.status,0,pass.stderr);
  assert.match(readFileSync(env.GITHUB_STEP_SUMMARY,"utf8"),/Open TODO/);
  const output=JSON.parse(readFileSync(join(dir,"coverage.json")));
  assert.equal(output.rows.length,sections.reduce((count,s) => count+inventory[s].length,0));
  assert.deepEqual(output.problems,[]);
  rmSync(join(dir,"webkit.jsonl"));
  assert.equal(run().status,1);
  assert.match(readFileSync(join(dir,"coverage.md"),"utf8"),/webkit: missing or incomplete test run/);
});

test("browser shards must all finish and provide disjoint results", t => {
  const dir = mkdtempSync(join(tmpdir(), "bc-parts-"));
  t.after(() => rmSync(dir, {recursive:true,force:true}));
  const event = test => JSON.stringify({file:sample.file, test, outcome:"pass"})+"\n";
  const end = '{"complete":true}\n';
  writeFileSync(join(dir,"webkit-1.jsonl"),event("first")+end);
  const read = () => readRuns(dir,2).webkit;
  assert.equal(read().complete,false);
  const second = join(dir,"webkit-2.jsonl");
  writeFileSync(second,event("second"));
  assert.equal(read().complete,false);
  writeFileSync(second,event("first")+end);
  assert.equal(read().complete,false);
  writeFileSync(second,event("second")+end);
  assert.equal(read().complete,true);
  assert.equal(read().cases.size,2);
});
