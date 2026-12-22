import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const engines = ["chromium", "firefox", "webkit"];
export const surfaces = ["manager-sidebar", "manager-reader"];
export const sections = ["features", "settings", "sources", "editions", "stateSharing", "qa"];
const states = ["Present", "Partial", "Check", "Gap", "N/A"];

export function validate(inventory, evidence, root, {columns = surfaces, lanes = {}} = {}) {
  assert.deepEqual(inventory.surfaces, columns, "Review the reporting columns when a surface changes");
  const supportedSurfaces = {browser:surfaces, ...Object.fromEntries(Object.entries(lanes).map(([id, lane]) => [id, lane.surfaces]))};
  const ids = new Map();
  const adapters = new Set();
  for (const section of sections) {
    assert.ok(inventory[section]?.length, `Empty inventory section: ${section}`);
    for (const row of inventory[section]) {
      assert.match(row.id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      assert.ok(row.name?.trim() && !ids.has(row.id), `Missing name or duplicate ID: ${row.id}`);
      ids.set(row.id, section);
      if (["features", "settings"].includes(section)) {
        assert.ok(row.area && row.check && row.states?.length === columns.length && row.states.every(s => states.includes(s)), row.id);
      } else if (section === "sources") {
        assert.ok(typeof row.webFeed === "boolean" && row.check, row.id);
        assert.ok(row.adapter && !adapters.has(row.adapter), `Missing or duplicate source adapter: ${row.id}`);
        adapters.add(row.adapter);
      } else if (section === "qa") {
        assert.ok(row.expected && row.surfaces && row.recorded && /^P[012]$/.test(row.priority), row.id);
      } else assert.ok(section === "editions" ? row.family : row.check, row.id);
    }
  }
  for (const [id, proofs] of Object.entries(evidence)) {
    assert.ok(ids.has(id) && Array.isArray(proofs) && proofs.length, `Orphan or empty evidence: ${id}`);
    const duplicates = new Set();
    for (const proof of proofs) {
      const lane = proof.lane ?? "browser";
      assert.ok(Object.hasOwn(supportedSurfaces, lane) && proof.surfaces?.length && proof.surfaces.every(s => supportedSurfaces[lane].includes(s)), `Invalid lane/surface: ${id}`);
      assert.ok(proof.test?.trim() && proof.scope?.trim(), `Missing test name or assertion scope: ${id}`);
      assert.ok(proof.todo === undefined || (proof.todo === true && lane === "browser"), `Invalid TODO marker: ${id}`);
      assert.ok(!proof.engines || (lane === "browser" && proof.engines.length && proof.engines.every(e => engines.includes(e))), `Invalid engines: ${id}`);
      assert.ok(ids.get(id) === "sources" ? ["feeds","discussions"].includes(proof.part) : !proof.part, `Invalid source evidence category: ${id}`);
      const filePattern = lane === "browser" ? /^tests\/comment-capture\/[\w.-]+\.test\.mjs$/ : lanes[lane].files;
      assert.match(proof.file, filePattern, `File outside the test lane: ${id}`);
      if (root) {
        assert.ok(existsSync(join(root, proof.file)), `Missing test file for ${id}: ${proof.file}`);
      }
      const row = inventory[ids.get(id)].find(r => r.id === id);
      for (const surface of proof.surfaces) {
        assert.notEqual(row.states?.[columns.indexOf(surface)], "N/A", `Test assigned to an inapplicable surface: ${id}/${surface}`);
        for (const runtime of proof.engines ?? (lane === "browser" ? engines : [lane])) {
          const key = [surface, proof.part, runtime, proof.file, proof.test].join("\t");
          assert.ok(!duplicates.has(key), `Duplicate test assignment: ${id}/${key}`);
          duplicates.add(key);
        }
      }
    }
  }
}

export function parseRun(text) {
  const raw = text.trimEnd().split("\n").filter(Boolean);
  const lines = [];
  for (const [i, line] of raw.entries()) {
    try { lines.push(JSON.parse(line)); }
    catch (error) {
      if (i !== raw.length - 1 || text.endsWith("\n")) throw error;
      // A stopped worker can leave its last event truncated.
    }
  }
  const complete = lines.at(-1)?.complete === true;
  const cases = new Map();
  for (const sample of lines) {
    if (sample.complete) continue;
    assert.ok(sample.file && sample.test && ["pass", "fail", "skip", "todo"].includes(sample.outcome), "Invalid case result");
    const key = sample.file + "\n" + sample.test;
    cases.set(key, cases.has(key) ? "ambiguous" : sample.outcome);
  }
  return { complete: complete && cases.size > 0, cases };
}

export function readRuns(dir, parts = Number(process.env.EQUIVALENCY_SHARDS ?? 1)) {
  assert(Number.isSafeInteger(parts) && parts >= 1, "Invalid shard count");
  return Object.fromEntries(engines.map(engine => {
    const cases = new Map();
    let complete = true;
    for (let i = 1; i <= parts; i++) {
      const path = join(dir, engine + (parts > 1 ? "-" + i : "") + ".jsonl");
      const run = parseRun(existsSync(path) ? readFileSync(path, "utf8") : "");
      complete &&= run.complete;
      for (const [id, outcome] of run.cases) {
        if (cases.has(id)) complete = false;
        cases.set(id, cases.has(id) ? "ambiguous" : outcome);
      }
    }
    return [engine, {complete, cases}];
  }));
}

function observe(proof, runs, extraRuns) {
  const lane = proof.lane ?? "browser";
  if (lane !== "browser") {
    const { status, cases } = extraRuns[lane];
    if (status === "unavailable") return { [lane]: "unavailable" };
    if (status !== "passed" && status !== "failed") return { [lane]: "incomplete" };
    const result = cases.has(proof.test) ? "pass" : status === "passed" ? "missing" : "failed";
    return { [lane]: result };
  }
  return Object.fromEntries((proof.engines ?? engines).map(engine => {
    const run = runs[engine];
    const result = run.cases.get(proof.file + "\n" + proof.test);
    return [engine, result ?? (run.complete ? "missing" : "incomplete")];
  }));
}

// A fixture may exercise only part of the acceptance check. Keep its scope with the result.
export function evaluate(inventory, evidence, runs, extraRuns = {}) {
  const problems = new Set();
  for (const engine of engines) if (!runs[engine].complete) problems.add(`${engine}: missing or incomplete test run`);
  for (const [lane, run] of Object.entries(extraRuns)) {
    if (!["passed", "unavailable"].includes(run.status) || (run.status === "passed" && !run.cases.size)) problems.add(`${lane}: failed or missing test run`);
  }
  const rows = [];
  for (const section of sections) {
    for (const item of inventory[section]) {
      const proofs = (evidence[item.id] ?? []).map(proof => {
        const results = observe(proof, runs, extraRuns);
        for (const [lane, outcome] of Object.entries(results)) {
          if (outcome === "incomplete" || (outcome === "todo" && proof.todo)) continue;
          if (!["pass", "unavailable"].includes(outcome)) problems.add(`${lane} · ${outcome} · ${proof.file} · ${proof.test}`);
        }
        return { ...proof, results };
      });
      rows.push({ section, ...item, proofs });
    }
  }
  return { rows, problems: [...problems].sort() };
}

export function verdict(row, surface, part, columns = surfaces) {
  const state = row.states?.[columns.indexOf(surface)];
  if (state === "N/A") return "N/A";
  const proofs = row.proofs.filter(p => (!surface || p.surfaces.includes(surface)) && (!part || p.part === part));
  const outcomes = proofs.flatMap(p => Object.values(p.results));
  if (proofs.some(p => Object.values(p.results).some(out => !["pass", "unavailable","incomplete"].includes(out) && !(p.todo && out === "todo")))) return "Broken test coverage";
  if (outcomes.includes("incomplete")) return "Run incomplete";
  if (outcomes.includes("todo")) return "Open TODO";
  if (outcomes.includes("pass")) return "Fixture evidence";
  if (state === "Gap") return "Product gap";
  if (outcomes.includes("unavailable")) return "Lane unavailable";
  if (row.section === "editions") return "Host check open";
  if (row.section === "qa") return "QA check open";
  return "No mapped test";
}

// Compare obligations per workflow, surface, capability and engine, allowing a replacement test.
export function obligations(inventory, evidence) {
  const keys = new Set();
  for (const section of sections) for (const row of inventory[section]) {
    for (const proof of (evidence[row.id] ?? []).filter(p => !p.todo)) for (const surface of proof.surfaces) {
      for (const lane of proof.engines ?? (proof.lane && proof.lane !== "browser" ? [proof.lane] : engines)) {
        keys.add(JSON.stringify([row.id, surface, proof.part ?? "", lane]));
      }
    }
  }
  return keys;
}
