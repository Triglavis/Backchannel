# Equivalency coverage

On pull requests and pushes to main, **Equivalency coverage** publishes a GitHub Actions summary and an **equivalency-report** artifact. Open `coverage.md` to compare surfaces and inspect the assertions for a workflow. `coverage.json` contains the same inventory and observed case results for tooling.

The protection rules for `main` require `regression (chromium)`, `regression (firefox)`, `regression (webkit)` and `Account Worker`. Each browser check requires every shard for that browser to pass. The Account check verifies the public contract and cross-profile sync. The private Services project runs the server tests. Keep these check names stable when updating the matrix.

`inventory.json` is the CI copy of the Backchannel equivalency workbook. It includes Features, Settings, Sources, Editions, State sharing and QA. The two status columns describe the userscript Sidebar and web Reader. CI evidence records what ran on the current revision. A fixture can prove one part of a workflow while the rest still needs a device or a live account.

## Updating coverage

1. When changing a workflow, update its acceptance check and affected surfaces in `inventory.json`. Keep its ID stable across renames. For a new workflow, add a row even if the initial acceptance check is manual. The tests compare the source registry, standalone feed availability, Settings sections and shared preference keys with the inventory.
2. Add or update the behavior test. In `evidence.json`, list its exact file, runtime test name, surfaces and the specific assertion it makes. Browser cases run on Chromium, Firefox and WebKit by default. Use `engines` for a genuinely engine-specific test. Source proofs also identify `feeds` or `discussions`.
3. For an acknowledged product gap, record the product status and acceptance check. An explicit `test.todo` may be linked with `"todo": true`. CI lists it as open. A skipped or missing required test fails the coverage check. The check also catches removing a previously tested surface or engine from an existing workflow.
4. Read the open rows in the report for device sign-in, extension permissions, background delivery and release checks. Record those results with their device, build and date in the QA workbook.

The browser matrix runs the public userscript against offline fixtures.

## Running locally

From the repository root, run `node --test tests/equivalency/coverage.test.mjs` to validate the inventory, mappings and reporting rules. With the existing Playwright test dependencies and browsers installed, run `EQUIVALENCY_RESULTS="$PWD/build/results" npm --prefix tests run test:capture` to record browser results. Generate the report with `node tests/equivalency/report.mjs build/results build/report`. CI compares browser obligations against the base commit. Native and packaged extension workflows are verified separately.
