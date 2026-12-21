import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";

const directory = fileURLToPath(new URL(".", import.meta.url));
const native = existsSync(new URL("../../Apple/Package.swift", import.meta.url));
const tests = readdirSync(directory).filter((file) => file.endsWith(".test.mjs") && (native || file !== "native-source-actions.test.mjs")).sort().map((file) => join(directory, file));
if (!tests.length) throw new Error("No comment-capture tests found");
const engines = process.env.CAPTURE_ENGINES?.split(",").filter(Boolean) || ["chromium", "firefox", "webkit"];
if (!engines.length) throw new Error("No browser engines selected");
const concurrency = Math.max(1, Math.min(4, Number(process.env.CAPTURE_CONCURRENCY) || 1));
let failed = false;
for (const engine of engines) {
  if (!["chromium", "firefox", "webkit"].includes(engine)) throw new Error(`Unsupported browser: ${engine}`);
  console.log(`\nComment and discussion capture: ${engine}`);
  const flags = ["--test", `--test-concurrency=${concurrency}`];
  if (process.env.EQUIVALENCY_RESULTS) {
    mkdirSync(process.env.EQUIVALENCY_RESULTS, { recursive: true });
    flags.push("--test-reporter=spec", "--test-reporter-destination=stdout",
      `--test-reporter=${new URL("../equivalency/reporter.mjs", import.meta.url).href}`,
      `--test-reporter-destination=${join(process.env.EQUIVALENCY_RESULTS, engine + ".jsonl")}`);
  }
  const result = spawnSync(process.execPath, [...flags, ...tests], {
    env: { ...process.env, ENGINE: engine },
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;
