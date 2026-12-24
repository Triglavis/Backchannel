import { relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));

// Keep the evidence small. Test output and fixture payloads stay in the regular job log.
export default async function* results(events) {
  for await (const { type, data } of events) {
    if (type === "test:summary" && !data.file) {
      yield JSON.stringify({ complete: true }) + "\n";
    }
    if (!["test:pass", "test:fail"].includes(type) || !data.file) continue;
    let outcome = type === "test:pass" ? "pass" : "fail";
    if (data.skip) outcome = "skip";
    if (data.todo) outcome = "todo";
    yield JSON.stringify({ file: relative(root, data.file), test: data.name, outcome }) + "\n";
  }
}
