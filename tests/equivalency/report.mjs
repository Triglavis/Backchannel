import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { engines, evaluate, obligations, readRuns, sections, surfaces, validate, verdict } from "./coverage.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const directory = "tests/equivalency";
const read = name => JSON.parse(readFileSync(join(root, directory, name), "utf8"));
const labels = {
  features: "Features", settings: "Settings", sources: "Sources", editions: "Editions",
  stateSharing: "State sharing", qa: "QA checklist",
};
const surfaceLabels = ["Manager Sidebar", "Manager Reader", "Safari Discussion", "Safari ext. Reader", "Native Mac", "Native iPhone", "Native iPad"];
const safe = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll("|","\\|").replaceAll("\n"," ");
const line = values => "| " + values.map(safe).join(" | ") + " |";
const table = columns => [line(columns), line(columns.map(() => "---"))];

function compareBase(sha, inventory, evidence) {
  const changes = { added: [], removed: [], lost: [], lostApple: false };
  if (!sha || /^0+$/.test(sha)) return changes;
  if (!/^[0-9a-f]{40,64}$/i.test(sha)) throw new Error("Invalid comparison revision");
  const apple = process.env.EQUIVALENCY_REPO === "Apple";
  const cwd = apple ? join(root, "Apple") : root;
  const baseline = apple ? "Integration/extra/" + directory : directory;
  const git = args => execFileSync("git", args, { cwd, encoding: "utf8" });
  git(["cat-file", "-e", sha + "^{commit}"]);
  const tracked = pathname => spawnSync("git", ["cat-file", "-e", sha + ":" + pathname], { cwd }).status === 0;
  changes.lostApple = tracked(apple ? "Package.swift" : "Apple/Package.swift") && process.env.APPLE_NATIVE === "unavailable";
  if (!tracked(baseline + "/inventory.json")) return changes;
  const before = file => JSON.parse(git(["show", sha + ":" + baseline + "/" + file]));
  const old = before("inventory.json");
  const previous = obligations(old, before("evidence.json"));
  const current = obligations(inventory, evidence);
  const byId = data => new Map(sections.flatMap(section => data[section].map(r => [r.id, r])));
  const oldRows = byId(old);
  const rows = byId(inventory);
  changes.added = [...rows.keys()].filter(id => !oldRows.has(id));
  changes.removed = [...oldRows.keys()].filter(id => !rows.has(id));
  for (const key of previous) {
    const [id, surface] = JSON.parse(key);
    if (rows.has(id) && rows.get(id).states?.[surfaces.indexOf(surface)] !== "N/A" && !current.has(key)) changes.lost.push(JSON.parse(key).filter(Boolean).join(" / "));
  }
  return changes;
}

function report() {
  const [inputDir, outputDir] = process.argv.slice(2);
  if (!inputDir || !outputDir) throw new Error("Usage: node tests/equivalency/report.mjs RESULTS_DIRECTORY REPORT_DIRECTORY");
  const inventory = read("inventory.json");
  const evidence = read("evidence.json");
  validate(inventory, evidence, root);
  const runs = readRuns(resolve(inputDir));
  const apple = {};
  for (const lane of ["native", "packaged_safari", "mac_ui", "iphone_ui", "ipad_ui"]) {
    const values = JSON.parse(process.env["APPLE_" + lane.toUpperCase() + "_CASES"] || "[]");
    if (!Array.isArray(values) || values.some(name => typeof name !== "string")) throw new Error("Invalid case list for " + lane);
    apple[lane] = { status: process.env["APPLE_" + lane.toUpperCase()] || "missing", cases: new Set(values) };
  }
  const { rows, problems } = evaluate(inventory, evidence, runs, apple);
  const changes = compareBase(process.env.EQUIVALENCY_BASE, inventory, evidence);
  problems.push(...changes.lost.map(label => "Previously tested coverage removed: " + label));
  if (changes.lostApple) problems.push("Previously available native source tree is missing");
  if (process.env.APPLE_BUILDS && !["passed","unavailable"].includes(process.env.APPLE_BUILDS)) problems.push("Unsigned native builds: " + process.env.APPLE_BUILDS);
  for (const job of ["REGRESSION_JOB", "ACCOUNT_JOB", "APPLE_JOB"]) {
    if (process.env[job] && process.env[job] !== "success") problems.push(job + ": " + process.env[job]);
  }
  const automated = rows.filter(row => row.proofs.some(proof => !proof.todo)).length;
  const observed = rows.filter(row => row.proofs.some(proof => Object.values(proof.results).includes("pass"))).length;
  const summary = [process.env.GITHUB_ACTIONS === "true" ? "# Backchannel equivalency" : "# Backchannel equivalency · local run", "",
    `${inventory.features.length} feature workflows · ${inventory.settings.length} Settings checks · ${inventory.sources.length} sources · ${inventory.editions.length} editions and contexts · ${inventory.stateSharing.length} sharing checks · ${inventory.qa.length} QA scenarios.`, "",
    `**${observed} of ${rows.length} inventory entries have at least one observed passing assertion in this run.** ${rows.length-automated} entries still have no mapped executable assertion. The table breaks out coverage by surface.`, "",
    ...table(["Feature and Settings workflows", "Passing fixture evidence", "Broken coverage", "Run incomplete", "Open TODO", "Product gap without evidence", "Lane unavailable", "No mapped test", "N/A"])];
  for (const [index,surface] of surfaces.entries()) {
    const counts = new Map();
    for (const row of rows.filter(r => r.states)) {
      const result = verdict(row,surface);
      counts.set(result,(counts.get(result) ?? 0)+1);
    }
    summary.push(line([surfaceLabels[index], ...["Fixture evidence","Broken test coverage","Run incomplete","Open TODO","Product gap","Lane unavailable","No mapped test","N/A"].map(k => counts.get(k) ?? 0)]));
  }
  summary.push("", "A passing fixture covers the assertions named in the report. Open the **equivalency-report** artifact for each workflow, the original acceptance check, per-engine results and open device checks.", "",
    ...table(["Test lane", "Observed in this run"]));
  for (const engine of engines) {
    const run = runs[engine];
    const counts = {};
    for (const value of run.cases.values()) counts[value] = (counts[value] ?? 0) + 1;
    summary.push(line([engine, (run.complete ? "Complete" : "Incomplete") + " · " + Object.entries(counts).map(([s,n]) => n+" "+s).join(", ")]));
  }
  for (const [lane,run] of Object.entries(apple)) summary.push(line([{native:"Native Swift, AppKit and WebKit fixtures on Mac",packaged_safari:"Packaged Safari bridge fixture",mac_ui:"Native macOS UI tests",iphone_ui:"iPhone simulator layout tests",ipad_ui:"iPad simulator layout tests"}[lane], run.status+" · "+run.cases.size+" passing named cases"]));
  summary.push(line(["Unsigned macOS / iOS builds",process.env.APPLE_BUILDS || "Unreported"]),line(["Account contract",process.env.ACCOUNT_JOB || "Unreported"]));
  summary.push("", "Live provider sign-in, installed Safari permissions, physical iPhone/iPad behavior, and signed updates have separate QA entries.");
  if (changes.added.length || changes.removed.length) summary.push("", "Inventory changes", "", "Added: " + (changes.added.join(", ") || "none"), "", "Retired: " + (changes.removed.join(", ") || "none"));
  if (problems.length) summary.push("", `**${problems.length} CI coverage problems.**`, "", ...problems.slice(0,12).map(s => "- "+safe(s)));

  const full = [...summary];
  for (const section of sections) {
    full.push("", "## "+labels[section],"");
    const group=rows.filter(r => r.section===section);
    if (section==="features" || section==="settings") {
      full.push(...table(["Workflow",...surfaceLabels]));
      for (const row of group) full.push(line([row.name,...surfaces.map((s,i) => row.states[i]==="N/A" ? "N/A" : row.states[i]+" · "+verdict(row,s))]));
    } else if (section==="sources") {
      full.push(...table(["Source","Capability",...surfaceLabels]));
      for (const row of group) for (const part of ["feeds","discussions"]) full.push(line([row.name,part,...surfaces.map(s => verdict(row,s,part))]));
    } else {
      full.push(...table(["Workflow / host","Scope","Evidence from this run"]));
      for (const row of group) full.push(line([row.name,row.surfaces || row.family || "Cross-installation",verdict(row)]));
    }
  }
  full.push("", "## Assertions and open checks", "");
  for (const row of rows) {
    full.push("### "+safe(row.name),"", "ID: `"+row.id+"`", "");
    if (row.check || row.expected) full.push("Acceptance check — "+safe(row.check || row.expected), "");
    if (row.recorded) full.push("Workbook assessment — "+safe(row.recorded), "");
    for (const p of row.proofs) full.push(`- ${safe(p.scope)} (${safe(p.surfaces.join(", "))}). ${Object.entries(p.results).map(([k,v]) => k+"="+v).join(", ")}. \`${safe(p.file)}\` · ${safe(p.test)}`);
    if (!row.proofs.length) full.push("No mapped CI assertion.");
    full.push("");
  }
  mkdirSync(outputDir,{recursive:true});
  writeFileSync(join(outputDir,"coverage.md"),full.join("\n")+"\n");
  const lanes = Object.fromEntries(Object.entries(apple).map(([name, lane]) => [name, { status:lane.status, passed:lane.cases.size }]));
  for (const [name, lane] of Object.entries(runs)) lanes[name]={ complete:lane.complete, cases:lane.cases.size };
  for (const row of rows) {
    const bySurface = part => Object.fromEntries(surfaces.map(s => [s,verdict(row,s,part)]));
    if (row.states) row.coverage=bySurface();
    else if (row.section === "sources") row.coverage={ feeds:bySurface("feeds"), discussions:bySurface("discussions") };
    else row.coverage=verdict(row);
  }
  writeFileSync(join(outputDir,"coverage.json"),JSON.stringify({revision:process.env.GITHUB_SHA, changes, problems, lanes, rows},null,2)+"\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary.join("\n")+"\n");
  console.log(summary.join("\n"));
  if (problems.length) process.exitCode=1;
}

try { report(); } catch (error) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,"## Equivalency report failed\n\n"+safe(error.message)+"\n");
  console.error(error);
  process.exitCode=1;
}
