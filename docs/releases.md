# Releases and verification

## 0.15.0 — Programmatic API with TypeScript declarations, semver dependency ranges, and Windows CI

- Added a typed programmatic entrypoint (`@ihyeon/flow-qa`, exporting `dist/src/index.js` and `dist/src/index.d.ts` via `exports`, `main`, and `types`) covering `parseSuite`, `validateSuite`, `parseConfig`, `validateConfig`, `initWorkspace`, `readConfig`, `writeConfig`, `readSuite`, `verifySuiteSource`, `selectCases`, `compileSuite`, `runSuite`, `runJourney`, `readSavedReport`, `prepareRerunSelection`, `compareReports`, `compareCaseSteps`, `renderMarkdown`, `renderComparisonMarkdown`, `buildPlanningPrompt`, `planFlow`, `createAgentHandoff`, and `reviewAgentHandoff`. The entrypoint has no top-level `await`, supports both ESM `import` and CommonJS `require('@ihyeon/flow-qa')` on supported Node.js versions, avoids eager imports of engine/Playwright/mobile/AI packages, and passes consumer `tsc --noEmit` with `strict: true` and `skipLibCheck: false`.
- Widened 6 direct runtime dependencies (`@ai-sdk/openai-compatible`, `@e2e-dev/web`, `ai`, `e2e`, `playwright`, `zod`) from exact pins to semver `^` ranges so consumer `node_modules` deduplicate cleanly, while keeping `@e2e-dev/mobile` (`0.12.5`) and `agent-device` (`0.21.35`) exact-pinned together so readiness checks and the native engine share one `agent-device` daemon version. All 8 packages remain in `dependencies` because `e2e` relies on `oxc-parser`/`oxc-transform` native platform bindings installed as transitive `optionalDependencies`, which `npm install --omit=optional` would strip. Web runs now avoid resolving `@e2e-dev/mobile`, and missing mobile/AI runtime packages produce localized guidance instead of raw `ERR_MODULE_NOT_FOUND` errors.
- Audited and hardened Windows portability across `src/`, `tests/`, and `scripts/` (guarding POSIX-only `O_NOFOLLOW`, `chmod`, and `stat().mode` checks, canonicalizing UI static asset directories via `realpathSync` for Windows 8.3 short paths, using `file://` URLs with `--import`, using directory junctions and `.cmd` shims where needed, and adding Korean + space workspace path regression coverage), and added `windows-latest` (Node `24.22.3`) to the GitHub Actions `verify` matrix.

## 0.14.0 — CLI version flag, lazy command loading, verified Node.js floors, and journey hardening

- Added `flow-qa --version` / `-v` to print the bare package version and exit 0, updated CLI help text, and added tests covering both flags and command rejection.
- Lazy-loaded CLI command modules, mobile runtime checks in `engine.ts`, and Playwright lookup in the local UI server so `--version`, `--help`, `validate`, `report`, `reruns`, `rerun --dry-run`, and web-only runs avoid eager imports of unrelated modules. Cold `flow-qa --help` latency dropped by roughly half while keeping all eight runtime dependencies intact so existing web, mobile, and agent features work without manual installs.
- Widened `engines.node` from `^22.23.5 || ^24.22.3 || >=26.13.1` to `^22.22.3 || ^24.8.0 || >=26.0.0`, matching the lowest dependency-supported floors of `e2e` and `@e2e-dev/mobile` and verified against the full test suite on each floor (`22.22.3`, `24.8.0`, `26.0.0`) as well as `24.22.3` and `26.13.1` in CI. README continues to recommend the latest security-patched releases.
- Hardened `flow-qa journey`: captured step-only timeout/failure errors in `phase.error`, made `rerun` and `reruns` fail cleanly with journey-specific guidance instead of a raw `ENOENT` or ambiguous path error, and added regression tests for missing/unregistered targets, middle-segment timeouts, cross-case value isolation, and report/rerun compatibility.
- Added a concise Compatibility section to `README.md` and `README.ko.md`.

## 0.12.3 — tap the visible element in legacy iPhone simulator layouts

On a local portrait simulator, deterministic clicks now convert legacy 320×480 app coordinates to the visible position when the window, display and element geometry identify the offset. Full-screen apps retain the usual element tap. The simulator regression runs the same UIKit fixture in both modes and verifies the state after each of two taps.

## 0.12.2 — reopen nested case files and compare partial reruns

The CLI and local UI find cases in subfolders of `cases/` while keeping saved suite, source, and target checks. Case files up to 16 MiB can be opened and rerun, including suites larger than 1 MiB written by the CLI. Comparisons show the first differing authored step for common cases when the suite and target match, even when a rerun omitted other cases.

## 0.12.1 — keep run history stable when an archive changes

The local UI orders saved runs by the report's recorded finish time and start time. Adding a note or copying an archive leaves the order and pagination unchanged. Undated reports remain available at the end of the list.

## 0.12.0 — preview failed cases and order reruns by execution time

`flow-qa rerun <saved-run> --dry-run` verifies the saved suite and target, then prints the target name and the failed or errored case IDs. The preview makes no target requests and writes no reports. `reruns` orders children by recorded finish time, start time and run ID. Undated legacy reports remain in the list.

## 0.11.0 — rerun failed cases from the CLI

`flow-qa rerun <saved-run> --workspace <workspace>` runs the failed or errored cases from an original report against its unchanged registered target. It shares the local UI's checks for the saved suite, selected cases, and target identity. The new report retains `parentRunId`, and `reruns` lists it. A report without failed or errored cases exits successfully with an informational message and creates no run. Changed definitions, source flows, targets, and unsafe saved paths stop before execution.

## 0.10.8 — Concurrent configuration updates

CLI `connect` and `model` commands and the local UI's target and model settings now lock the same canonical configuration file before reading and saving it. Concurrent commands that update different targets or model roles retain every successful change. The lock is stored in the private `.flowqa` directory beside the actual configuration file, including when a CLI workspace uses a symlink to that file. A terminated writer releases its SQLite lock automatically, so another command can retry. Each save still replaces the complete JSON file after it is written.

## 0.10.1 — Hyeonse Design System 0.5.0

The local UI packages the CSS, preference module, and MIT license from the public Hyeonse Design System 0.5.0 archive. The installed Flow QA package serves byte-identical copies of these files.

## 0.10.0 — First differing authored step

Run comparisons now identify the last common passed step and first differing observed step when both reports share one suite definition and the engine's source positions uniquely identify authored commands. The generated setup call is counted separately. The selected attempt is the last recorded attempt on each side, and a terminal failure marks subsequent authored steps as not run. The local UI and complete JSON/Markdown downloads carry the same judgment. Old reports, changed definitions, missing attempts, and uncertain links retain the existing case status comparison with a reason for unavailable step detail.

The local e2e 0.22.0 fixture runs the same suite twice against a local web target. It verifies two identical assertion labels around a navigation, a second-attempt failure, and the fourth step left unrun. See `scripts/step-comparison-smoke.mjs` and its ignored `output/step-comparison-smoke/` evidence.

## 0.9.13 — Hyeonse Design System 0.4.8

The local UI now uses Hyeonse Design System 0.4.8 tokens, CSS controls, and preference helpers. The build copies only the two CSS files, the preference module, and the design system's MIT license into the Flow QA npm tarball. Installed consumers do not fetch the design-system archive or need Git for it. The included font files retain their original source and licenses.

On 2026-11-19, local Node.js 24.22.3 checks passed: 140 tests, type checking, UI syntax and design-system audit, all eight Chromium UI smoke scripts, and the installed-tarball smoke with three real runs. The package check found 46 files, a 257,876-byte tarball, and no bundled dependency packages. The temporary consumer had Git blocked and no installed design-system package; the local UI served byte-identical copies of the three design-system assets. This does not establish behavior on a physical device or in another service.

## 0.9.10 — Archived report comparison

`flow-qa compare` rejects an archived case with an unknown status instead of showing it as a normal transition. The English and Korean installation examples use the current public release.

## 0.9.9 — Android emulator missing-app preflight

Android's `adb shell pm path` returns exit code 1 with no output when a package is absent. The preflight now treats that exact response as a confirmed missing app, so a run is blocked before starting the native engine with zero attempts and a usable installation instruction. Diagnostic output, other exit codes, and unavailable ADB remain unknown and keep the engine result visible. A booted Android 16 emulator reproduced the prior error/one-attempt report for an absent package and the installed Settings app was exercised separately. The focused test uses an isolated ADB stub for the distinct responses.

## 0.9.8 — block a native run when the selected simulator lacks the app

Before launching a test on a booted iOS simulator or Android emulator, Flow QA checks whether the registered app ID is installed. A confirmed missing app now produces a blocked report with zero attempts and an installation instruction. It no longer appears as an engine error after a failed launch. When the local query cannot confirm installation, the native engine still decides the result; physical device behavior is unchanged. No app is installed by this check.

The direct `agent-device` dependency matches the version used by `@e2e-dev/mobile` (0.21.35). Previously, the first native run replaced the 0.21.22 readiness daemon with 0.21.35 and the next run could be blocked by a version conflict. A regression check keeps the two declared versions aligned.

On 2026-11-18, an iOS 18.6 simulator launched its installed Settings app and passed the Korean title assertion twice in the same local daemon state. A missing bundle returned a blocked report with no native process or test attempt. The fresh tarball consumer repeated the blocked and passing cases. The local 135-test check, package check, and package smoke passed. Android, physical devices, and a published npm version were not tested in this local verification.

## 0.9.7 — reopen archived reports and compare repeated web runs

The CLI and local UI render archived normalized reports in both English and Korean. A passing run saved by an older release now reads consistently in either language. The original Markdown snapshot stays available on disk.

Web target registration and run comparisons recognize a bare origin and the same origin with a single final slash. Re-registering an existing target preserves its original URL spelling. Mobile targets and URL paths retain their existing identity. The packaged skill also shows how to use the full accessible name of a link in a browser case.

## 0.9.6 — show diagnosis guidance only for nonpassing runs

Passing Markdown reports no longer include the generic **Possible causes** section or its Korean failure wording. Failed, blocked, interrupted, and error reports retain the existing guidance; report JSON and other Markdown sections are unchanged. A focused regression checks passing and failed reports in English and Korean. Re-rendering the saved healthy and assertion-failure reports confirmed that only the healthy report loses the footer; the failed report remains byte-for-byte identical.

## 0.9.5 — identify the installed CLI version

The packaged skill now uses `npm ls @ihyeon/flow-qa --depth=0` to check the project’s installed version. The CLI’s `--help` lists available commands.

## 0.9.4 — show partial external review scope

When a handoff selects a subset with `--case`, `agent-review` now prints the selected count against the original suite count and explicitly labels cases outside the handoff as unevaluated. A selected case's `observed-passed` result remains an observation about that case only. The reviewer also rejects inconsistent selection totals in a handoff request. Existing request and result JSON shapes are unchanged. A three-case local suite reproduced the previous ambiguous summary with one selected case before this fix. The same saved request and result now show the two unevaluated cases. Local Node.js 24.22.1 checks passed 125 tests, type checking, UI checks, the package audit, and a fresh installed-package smoke that covers both full and selected handoffs.

## 0.9.3 — show reviewed expectations in external observations

The `agent-review` summary now pairs each reported assertion with the case's reviewed expectation and locator, the external agent's observed detail, and its evidence path. The case title appears above its observations. This makes a failed observation identifiable from the summary without finding the matching step in `request.json`. Untrusted text is rendered as Markdown code spans with enough backticks to preserve literal values, including pipes, angle brackets, and backticks; line breaks and control characters are displayed as escapes. The handoff and result JSON contracts and their validation rules are unchanged.

The 2026-11-18 follow-up finding and sharing guidance are recorded in the [handoff guide](agent-handoff.md). On Node.js 24.22.1, `npm run check` passed 124 tests, type checking and UI checks; `npm run check:package` passed for an 83-file tarball; and `npm run smoke:package` installed that tarball and passed its browser and synthetic agent-result checks. The compiled CLI also reviewed the existing independent agent's recorded failed and passing handoffs from 2026-11-17, showing the reviewed expectation beside each observation. These checks used local fixtures and existing evidence. Registry publication and remote CI are verified after the main push.

## 0.9.2 — copied-skill installation and agent result contract

An independent agent used a generated handoff to observe a real browser failure, then returned an observed-failed case with an explanatory `reason`. The exported JSON Schema allowed that field while `agent-review` already rejected it. Generated schemas and prompts now describe the existing per-status rules: observed outcomes put the explanation in assertion observations and omit the blocking reason; blocked and unverified outcomes retain their distinct reason/observation limits. The result schema version and runtime interpretation are unchanged.

The portable skill also identifies the scoped npm package `@ihyeon/flow-qa` and local CLI invocation so a new project does not try to install the binary name as an unscoped package. Focused status-contract regression checks, the full 124-test check, type/UI checks, package checks, and installed-package smoke passed locally. Public package and end-to-end evidence are verified separately for this source.

## 0.9.1 — portable AI integration guidance

The npm package now includes `skills/flow-qa/` with a self-contained integration skill and workflow reference, `docs/ai.md`, and `llms.txt`. A consumer can copy the whole skill folder from the installed package into a project-local agent directory, without global installation or a new model API. Instructions use the installed CLI and distinguish planning, case review, external agent observations, and native runner reports. Runtime behavior and public result formats are unchanged.

Package checks assert that the skill and references survive packing and installation. Local tarball consumer checks executed `init`, `plan --prompt-only`, `validate`, `agent-handoff`, and `agent-review` with an unverified result template; this does not claim a real external target or model run. Remote CI and registry publication are verified separately for this version.

## 0.9.0: hand web QA to an external agent

`agent-handoff` exports a validated web suite, clean registered target, selection identity, portable prompt, JSON result schema/template, and evidence directory. The recipient uses its own browser tools without installing or invoking Flow QA or the e2e runtime. Creating the bundle opens no browser and calls no model. Source changes, unsupported mobile suites, unsafe target URLs, existing outputs, and symlinked output parents are rejected.

`agent-review` validates the request hash, exact case scope, ordered assertion observations through the first mismatch, and regular evidence files inside the bundle. Unresolved cases remain blocked/unverified. Untrusted agent descriptions render as literals. The output explicitly describes external agent observations and is not imported into engine-backed reports or execution history. Evidence existence and structure do not authenticate execution. See [the handoff guide](agent-handoff.md).

Validation uses unit and installed-package checks with e2e/Playwright imports blocked on this path. A separate local synthetic-app check used an external agent's existing Playwright CLI to observe a failed expectation, then a matching result after fixture repair, while retaining an unresolved case as blocked. Model APIs, customer services, and native devices were not used. Remote CI, registry consumer checks, and publication status are verified separately.

The alpha entries below are historical release records. They document earlier package versions and checks.

## 0.8.9: report unavailable display-preference storage

Display settings now warns in English or Korean when browser storage cannot be read or written. Choices still apply in the current tab. A successful later change or reset clears the warning and saves the full selection. Cross-tab synchronization ignores unrelated session-storage events.

A dedicated Chromium regression check covers blocked reads/writes, recovery, reload persistence, cross-tab updates, keyboard controls, system reduced motion, and a 390px Korean layout. The installed-package smoke also exercises a failed write followed by a successful save and reload. Storage failures are injected in the browser fixture; no real browser policy or device permission is changed.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-16 (Asia/Seoul): `npm run check` passed 118 tests, type checking and UI checks; all eight `smoke:ui` scripts passed; `check:package` and `smoke:package` passed, including seven real browser cases and the installed preference recovery check. No model calls, real service logins, or native-device tests were performed.

## 0.8.8: update test-engine dependencies

Update `e2e` to 0.22.0, `@e2e-dev/mobile` to 0.12.5, and Zod to 4.6.7. The installed dependency tree now uses `@modelcontextprotocol/server` 2.4.0 and Zod 4.6.7, including in a fresh npm consumer. This removes the reported high-severity findings in the installed package without relying on root-only npm overrides. Browser and mobile case schemas and Flow QA report formats are unchanged.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-16 (Asia/Seoul): `npm run check` passed 118 tests, type checking and UI checks; `npm run demo:smoke` classified a real Chromium pass, intended assertion failure and stopped app as expected; `npm run check:package` passed; and `npm run smoke:package` installed a fresh tarball and passed seven browser cases with selected-run, comparison and UI checks. `npm audit --omit=dev --audit-level=high` and the same audit in a separate fresh tarball consumer reported zero vulnerabilities. No native app or model call was exercised.

## 0.8.7: filter cases with multiple attempts

In a detailed report, check **At least 2 attempts** to inspect only cases with two or more recorded attempts. The filter starts off and combines with case search, status, and sorting. It includes cases by attempt count regardless of outcome or missing timing. Choose **Download visible case IDs** to save the matching list.

Resetting filters or opening a different report clears the checkbox; reopening the same report preserves it. Status-option counts, full Markdown/JSON downloads, and failed/error preparation still use the whole report.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-13 (Asia/Seoul): 118 tests, type checking, UI checks, the report-explorer browser smoke, and package checks passed. Browser fixtures checked the two-attempt boundary, missing timing, combined filters, persistence/reset, full downloads and rerun scope, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and verified that the downloaded ID list included a three-attempt case and excluded a single-attempt case with the same status.

- Package: [`@ihyeon/flow-qa@0.8.7`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.7)
- Release: [GitHub 0.8.7](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.7)

## 0.8.6: download the visible case IDs

Use **Download visible case IDs** in a detailed report to save a UTF-8 text list for a QA handoff. The list follows the current search, status filter, and case order. Each line contains only the original ID. If no cases match, the button is disabled. If a visible legacy ID contains a line break, filter it out or use the full JSON report.

Markdown and JSON still export the full opened report in its recorded order. Downloading an ID list does not change case selection or start a run.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-13 (Asia/Seoul): 118 tests, type checking, the UI design-system check, the report-explorer browser smoke, and the package checks passed. Chromium downloaded real files and checked their names and contents for filtered, sorted, partial, and Unicode cases. Zero matches and multiline IDs disabled the TXT button. A fresh tarball installation ran seven passing browser cases and checked the filtered TXT download while the JSON export kept the complete report.

- Package: [`@ihyeon/flow-qa@0.8.6`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.6)
- Release: [GitHub 0.8.6](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.6)

## 0.8.5: copy case IDs from detailed reports

Each case in the detailed report now has a **Copy case ID** button. It copies only the recorded ID and shows success or failure beside that case, with English and Korean messages. If clipboard access is blocked or unavailable, the message explains how to copy the ID manually from the heading.

Only the clicked button is disabled while copying. Feedback from a previous report, language, navigation state, or removed row is ignored. Filtering, sorting, downloads, evidence links, failed/error preparation, and recorded results keep their existing behavior.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-10 (Asia/Seoul): 118 tests, type checking, UI syntax/design-system audit, the report-explorer browser smoke, and package checks passed. Browser fixtures covered exact-ID copying after filters/sorting, success, rejection, missing Clipboard API, pending-button isolation, stale detached/navigation responses, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and verified the copy action in the installed UI. Clipboard writes were stubbed to avoid changing the host clipboard; OS clipboard permissions were not tested. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.5`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.5)
- Release: [GitHub 0.8.5](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.5)

## 0.8.4: find cases with repeated attempts

Detailed reports now offer **Case order → Most attempts first**. Cases sort by the number of saved attempts, keeping equal counts in their original order and placing zero-attempt cases last. Timing availability does not affect this order, and the view does not infer retries or change recorded outcomes. English and Korean labels are available.

The option works with the existing search/status filters and preserves the same report-navigation and reset behavior. Downloads keep the complete original report, evidence links retain their indices, and failed/error preparation keeps its full scope.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-09 (Asia/Seoul): 118 tests, type checking, UI syntax/design-system audit, the report-explorer browser smoke, and package checks passed. Browser fixtures covered attempt-count ordering, stable ties, zero attempts, invalid timing independence, search/status combinations, full exports, original evidence indices, rerun scope, persistence/reset behavior, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and verified attempt ordering and reset in the installed UI. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.4`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.4)
- Release: [GitHub 0.8.4](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.4)

## 0.8.3: find slow cases by recorded attempt time

Detailed reports now offer **Case order → Longest attempt time first**. The view sorts by the sum of valid recorded attempt durations, keeps equal totals in their original order, and places unknown or invalid totals after all valid totals, including zero. **Recorded order** restores the original order; **Reset filters** also resets sorting. English and Korean labels are available.

Sorting combines with case search and status filters, survives navigation, language changes, refreshes, and reopening the same report, and resets only when another report opens successfully. Complete downloads, evidence indices, and failed/error preparation keep their original data and scope.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-07 (Asia/Tokyo): 118 tests, type checking, UI syntax/design-system audit, the report-explorer browser smoke, and package checks passed. Browser fixtures covered descending totals, stable ties, valid zero, unknown/invalid timing, recorded-order restoration, filters, full exports, original evidence links, rerun scope, persistence/reset behavior, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and verified sorting and reset in the installed UI. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.3`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.3)
- Release: [GitHub 0.8.3](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.3)

## 0.8.2: show total recorded attempt time per case

Detailed report cases now show **Total attempt time**, summing saved attempt durations in milliseconds. The total includes all recorded attempts and supports English/Korean labels. No attempts, incomplete/invalid timing, or a non-finite sum omits the total; a valid measured zero remains visible. This is recorded attempt time, not overall elapsed run time. Search/filter behavior, report exports, and execution remain unchanged.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-07 (Asia/Tokyo): 118 tests, type checking, UI syntax/design-system audit, the report-explorer browser smoke, and package checks passed. Browser fixtures covered single/multiple attempt totals, valid zero, no attempts, missing/negative/string/null timing, overflow, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and checked the total against the recorded duration in the installed UI. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.2`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.2)
- Release: [GitHub 0.8.2](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.2)

## 0.8.1: show recorded attempt counts in report headings

Detailed report case headings now show their recorded attempt count, including zero, with English singular/plural and Korean labels. This makes repeated or absent attempts visible before reading the attempt details. The count uses only the saved attempt list; case status, search/filter behavior, evidence links, report exports, and execution remain unchanged.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-07 (Asia/Tokyo): 118 tests, type checking, UI syntax/design-system audit, the report-explorer browser smoke, and package checks passed. The existing report smoke now covers zero, one, and two recorded attempts, English singular/plural, Korean labels, and 390px layout alongside report filtering/export/evidence checks. A fresh tarball installation ran seven passing browser cases and verified the attempt count in the installed UI. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.1`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.1)
- Release: [GitHub 0.8.1](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.1)

## 0.8.0: explore cases and errors within a report

Detailed reports now support case-content search and status filters, including **Failed/error only**. Search covers IDs, titles, reasons, expectations, attempt/secondary errors, and step labels/errors. Status choices show counts from the complete open report, while the match count describes displayed cases. Partial-run scope and report-level warnings remain visible; empty reports are distinguished from filters with no matches.

Filters persist through navigation, language changes, polling, and reopening the same report. Opening a different report successfully resets them; a failed load preserves the existing view. Downloads and failed/error preparation continue to use every recorded case, and evidence URLs retain original attempt/artifact indices. No report, execution, or API schema changes are introduced. Installation examples now use this release.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-06: 118 tests, type checking, UI syntax/design-system audit, all existing UI checks, and the real Chromium demo passed. A dedicated browser smoke covered all six case statuses, case/expectation/error/step search, intersecting filters, complete Markdown/JSON exports, original evidence indices, full failed/error preparation scope, same/new/unreadable report transitions, partial and empty reports, draft/review preservation, English/Korean, and a 390px layout. A fresh tarball installation ran seven passing browser cases and exercised the installed report filter UI and complete JSON download. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.8.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.8.0)
- Release: [GitHub 0.8.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.8.0)

## 0.7.0: compare archived runs directly from history

History rows now offer **Use as baseline** and **Use as current**, so older runs found by search or paging can be compared. The chosen pair stays available through query/status changes, history refresh, polling, navigation, and language changes. Selected row actions expose their pressed state, and changing a selection or swapping roles clears the old comparison and exports until compared again.

A read-only summary lookup validates selected runs outside the recent 50 using the existing safe JSON report loader; comparison does not require a saved Markdown file. A confirmed deleted, invalid, or unsafe report clears its selection and comparison. Temporary request failures preserve the pair, and stale validation responses cannot change a newer selection. Choosing reports preserves the scenario draft, review state, and open detailed report, and never starts QA execution.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-06: 118 tests, type checking, UI syntax/design-system audit, all existing UI checks, and the real Chromium demo passed. A dedicated browser smoke used 61 synthetic records to verify comparison beyond the latest 50, JSON-only reports, row selection, filtering/paging, polling, navigation/language preservation, swaps, temporary failures, stale missing-file responses after changing away and back to the same selection, deleted archived files, and a 390px layout. A fresh tarball installation ran seven passing browser cases and verified archived summary lookup and comparison. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.7.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.7.0)
- Release: [GitHub 0.7.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.7.0)

## 0.6.0: search and page through the full run history

Run-history search and status filters now cover every valid saved report instead of only the latest 50. **Load more** appends up to 50 older matches, and **Refresh history** restarts the list with the same filters. Loaded counts, end-of-results, loading, and retry messages make the current scope explicit. Opening an older report supports the existing downloads and failed/error-case preparation.

The read-only `/api/runs` endpoint applies search and status before pagination, reuses the safe report loader, and uses a bounded cursor tied to the normalized filters. Ordering is by run-directory modification time with a UUID tie-breaker; new records ahead of the cursor do not duplicate earlier pages. External changes to an existing directory's modification time can reorder it, so this remains a live view rather than a snapshot. `/api/state` and comparison selectors retain their most recent 50-report contract.

The UI retains loaded pages through navigation and language changes, ignores late responses for previous queries, and preserves rows/cursors on a failed append. A first page updates when recent records change; multiple loaded pages stay visible with refresh guidance. Updates arriving during a pending first-page request trigger a follow-up refresh. Search and paging preserve the open report and scenario draft.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-06: 118 tests, type checking, UI syntax/design-system audit, existing demo and UI checks passed. A dedicated Chromium smoke created 72 synthetic reports to check older-record search, combined filters, page boundaries, retry, duplicate prevention, polling/query races, old-report download/preparation, English/Korean, and 390px layout. A fresh tarball installation verified full-history search and paging beyond 50 alongside the existing seven passing browser cases. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.6.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.6.0)
- Release: [GitHub 0.6.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.6.0)

## 0.5.0: prepare failed cases from a report

Adds **Prepare failed/error cases** to detailed reports. It loads the unchanged saved suite, selects only recorded `failed` and `error` cases in suite order, and opens Scenario with a fresh review requirement. Passed, flaky, blocked, and skipped cases are excluded. Preparation is read-only and never starts a run or calls a model. Unsaved drafts require confirmation; failed preparation and late responses after navigation preserve the draft.

Preparation requires one matching saved suite, the exact parsed suite snapshot hash, a valid linked source, and coherent full/partial report IDs. Missing, changed, or ambiguous inputs stop preparation with guidance. A changed or missing target is cleared for explicit selection; even a matching target requires renewed review. Existing execution-time checks remain in force. The next run writes its own ordinary selected-scope report; the original report remains unchanged, and no persistent parent-run link is added.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-03: 117 tests, type checking, UI syntax and design-system audit, and demo/UI checks passed. The dedicated Chromium smoke covered all six case statuses, unsaved-draft acceptance/cancellation, changed suite and target, navigation during a delayed response, English/Korean, and a 390px layout. It executed two prepared cases successfully with zero requests from the excluded sentinel. A fresh tarball installation prepared a synthetic failed report and ran that selection in a real browser, alongside full-run/comparison checks (seven passing browser cases). The existing import smoke now waits for save completion before asserting download readiness. No model calls, external logins, or native-device runs were used.

- Package: [`@ihyeon/flow-qa@0.5.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.5.0)
- Release: [GitHub 0.5.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.5.0)

## 0.4.0: run selected cases

Adds case selection to the execution panel and repeated `--case <id>` flags to CLI runs. Selecting or clearing cases resets UI review, and execution still requires the reviewed file and target fingerprints. Unknown, duplicate, and empty selections are rejected. Selection is preserved across navigation, language changes, and polling, while a new draft starts with all cases selected.

Each run retains the full original suite snapshot/hash and verifies its source, while compiling and assessing only the chosen cases. Partial reports add explicit `selection` metadata to `flow-qa/report-1`; unselected cases are neither executed nor reported as passed/skipped. Selected blocked/error/interrupted cases retain their normal meaning. History, report downloads, and comparisons display the partial scope; comparisons warn when selected case sets differ. Existing full runs and their report shape are preserved.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-03: 115 tests, type checking, UI syntax and design-system audit, and existing demo/UI checks passed. The dedicated Chromium smoke ran two selected cases successfully, confirmed zero requests from an excluded sentinel case, and kept a selected unresolved-question case blocked without attempts. It covered review invalidation, bulk selection, navigation/language preservation, 390px layout, original snapshot/hash preservation, and report/comparison scope. A fresh tarball install executed two full runs plus a one-case partial run (seven passing browser cases) and compared their reports. No model calls or native-device execution were used.

- Package: [`@ihyeon/flow-qa@0.4.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.4.0)
- Release: [GitHub 0.4.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.4.0)

## 0.3.0: compare recorded runs

Adds a two-run comparison workspace to Run history. Select a baseline and current report, swap their direction, filter by case transition, open either detailed report, and export the complete comparison as Markdown or JSON. Cases are matched by ID, with distinct categories for passed-to-failed, failed-to-passed, other changes, equal statuses, added, and missing. Flaky, blocked, skipped, and execution-error results retain their meaning.

The read-only comparison endpoint requires the same suite ID and recorded target settings, rejects ambiguous case IDs, and uses the existing safe report loader. Suite changes, reversed dates, and interrupted/error runs are explicitly flagged. Mobile comparisons also warn that recorded device selectors do not establish physical device identity. Comparisons describe saved outcomes, not proof of a regression or fixed defect. Shared Markdown hides URLs and links under the existing report policy; JSON retains recorded metadata. Selections remain across navigation, language changes, and history updates; selection changes or disappeared runs invalidate old exports, and late responses cannot replace a newer comparison. The existing report format is unchanged.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-02: 101 tests, type checking, UI syntax and design-system audit, existing browser/demo checks, and comparison UI checks using synthetic report fixtures. All 36 terminal-status combinations, compatibility gates, URL/link hiding, English/Korean exports, filtering, polling, navigation, 390px layout, late responses, and stale downloads were covered. A fresh tarball installation ran two real Chromium demo runs (six passing cases) and compared their saved reports. No model calls or native-device execution were used.

- Package: [`@ihyeon/flow-qa@0.3.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.3.0)
- Release: [GitHub 0.3.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.3.0)

## 0.2.9: search run history

Adds Search runs to run history, matching suite IDs, run IDs, and target names with case-insensitive partial search. Surrounding whitespace is ignored, and the search combines with the existing status filter. Clearing the query preserves the selected status. The current query stays through navigation, language changes, and automatic history updates; open reports and downloads remain available. Search covers only the most recent 50 reports already loaded by the UI.

Locally verified on macOS with Node.js 24.22.1 on 2026-11-02: 92 tests, type checking, UI syntax and design-system audit, and real Chromium search checks using report fixtures alongside a real passing run. All three fields, Korean target names, case and whitespace handling, combined status filtering, empty results, clearing, navigation, language changes, new reports, filtered report opening and download, and a 390px viewport passed. Existing UI and demo checks, package validation, and a fresh tarball installation with three passing browser cases also passed. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.9`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.9)
- Release: [GitHub 0.2.9](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.9)

## 0.2.8: expand and collapse all case details

Adds Expand all cases and Collapse all cases to Scenario case review. The controls appear when cases are available and change only the case details. Individual toggles, the first-case-open default on loading, and expansion state across language changes and navigation remain available. Bulk actions preserve the draft, JSON editor disclosure, review confirmation, and execution readiness.

Locally verified on macOS with Node.js 24.22.1 on 2026-10-28: 92 tests, type checking, UI syntax and design-system audit, and real Chromium checks for empty and loaded reviews, bulk and individual toggles, mixed expansion state across language changes, keyboard activation, navigation, unchanged draft/review state, and a 390px viewport. Existing UI and demo checks, package validation, and a fresh tarball installation with three passing browser cases also passed. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.8`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.8)
- Release: [GitHub 0.2.8](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.8)

## 0.2.7: filter run history by status

Adds a Run status selector to run history for passed, failed, blocked, error, and interrupted reports. All statuses restores the loaded list, and a separate message explains when the selected status has no matches. The selected status stays through navigation, language changes, and automatic report updates. This filters the UI's existing most recent 50 reports and preserves the open report, downloads, and scenario review state.

Locally verified on macOS with Node.js 24.22.1 on 2026-10-26: 92 tests, type checking, UI syntax and design-system audit, and real Chromium filter checks for all five statuses using report fixtures alongside a real passing run. Empty results, restoring all reports, English/Korean selection, navigation, newly saved reports, filtered report opening and download, and a 390px viewport passed. Existing UI and demo checks, package validation, and a fresh tarball installation with three passing browser cases also passed. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.7`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.7)
- Release: [GitHub 0.2.7](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.7)

## 0.2.6: search the case library

Adds a search field to the case library. Filter saved suites by title, suite ID, or file name with case-insensitive partial matching; surrounding whitespace is ignored. Clearing the query restores the full list. English and Korean labels and no-match guidance are included. The current query stays through navigation, language changes, and automatic library updates. Existing case loading, unsaved-draft confirmation, review, and execution behavior stays in place.

Locally verified on macOS with Node.js 24.22.1 on 2026-10-26: 92 tests, type checking, UI syntax and design-system audit, real Chromium search checks for all three fields, Korean text, no matches, clearing, navigation, language changes, newly saved files, filtered loading, and a 390px viewport. Existing UI and demo checks, package validation, and a fresh tarball install with three passing browser cases also passed. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.6`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.6)
- Release: [GitHub 0.2.6](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.6)

## 0.2.5: update the Node.js security baseline

Raises the Node.js requirement to `^24.22.1 || >=26.12.1` for the [October 21, 2026 security release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases), including fixes in TLS, DNS, HTTP, and Brotli. Vulnerable Node 24/26 versions and the unsupported Node 25 line no longer satisfy the package engine requirement. Local development and all release jobs use Node 24.22.1 from `.nvmrc`.

Upgrade Node itself and restart Flow QA; installing this package does not replace an existing Node process. With nvm, run `nvm install 24.22.1` and `nvm use 24.22.1` before installing Flow QA. The locked Undici dependency is also updated from 7.30.0 to 7.30.1 for its [security fixes](https://github.com/nodejs/undici/releases/tag/v7.30.1). Application behavior and direct dependency versions remain unchanged.

The separate MCP server SDK findings in `npm audit` remain in the pinned e2e dependency. Flow QA invokes `e2e run`, not the MCP server command; upgrading that runner requires separate compatibility validation and is outside this Node security patch.

Locally verified on macOS with Node.js 24.22.1 on 2026-10-22: 92 tests, type checking, UI syntax and design-system audit, real Chromium UI and demo checks, package validation, and a fresh tarball install with three passing browser cases. The engine range rejects older Node 24/26 versions and Node 25, and all release jobs read the same runtime pin. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.5`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.5)
- Release: [GitHub 0.2.5](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.5)

## 0.2.4: confirm before replacing unsaved cases

Loading a library suite, importing valid case files, or starting a new JSON draft now asks before discarding unsaved content. Cancel preserves the current draft and selected import files. New JSON drafts keep the scenario text; unchanged saved cases, flow-only JSON resets, and ordinary screen navigation stay quiet. Failed imports still report validation errors without replacing the draft. Existing save, review, generation, and execution behavior remains unchanged.

Locally verified on macOS with Node.js 24.14.1 on 2026-10-21: 92 tests, type checking, UI syntax and design-system audit, real Chromium confirmation acceptance/cancellation in English and Korean, preserved inputs and import selections, unchanged navigation and validation errors, and a fresh package install with three passing browser cases. Existing file download, re-import, and browser leave-page checks passed without model calls.

- Package: [`@ihyeon/flow-qa@0.2.4`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.4)
- Release: [GitHub 0.2.4](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.4)

## 0.2.3: download saved case files

Adds separate case JSON and source Markdown download buttons to case review. Saved cases can be reused without finding workspace files manually; source-less cases offer JSON only. Unsaved or outdated drafts are excluded. The source text and hash remain compatible with file import, while existing save, review, and execution gates stay in place.

Locally verified on macOS with Node.js 24.14.1 on 2026-10-20: 92 tests, type checking, UI syntax and design-system audit, real Chromium downloads and re-import with unchanged source hashes, JSON-only downloads for source-less cases, disabled controls for unsaved edits, and a fresh package install with three passing browser cases. Existing demo pass/failure/blocked classifications and English/Korean UI checks passed without model calls.

- Package: [`@ihyeon/flow-qa@0.2.3`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.3)
- Release: [GitHub 0.2.3](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.3)

## 0.2.2: warn before leaving an unsaved draft

Requests the browser's confirmation before a refresh or tab close would discard an unsaved scenario or TC draft. Imported and manually edited cases are covered, including scenario edits to a saved case without a linked source. Unchanged saved cases stay quiet, and successful saving clears the warning. The browser controls the prompt; this does not add automatic saving or change review and execution gates.

Locally verified on macOS with Node.js 24.14.1 on 2026-10-20: 92 tests, type checking, UI syntax and design-system audit, a real Chromium reload prompt that preserves input when dismissed, clean/saved/imported/edited draft checks, existing browser and UI smoke tests, and a fresh tarball install with three passing browser cases. No model calls were used.

- Package: [`@ihyeon/flow-qa@0.2.2`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.2)
- Release: [GitHub 0.2.2](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.2)

## 0.2.1: import case files from the UI

Adds a file picker for a TC JSON file and its optional source Markdown. Import checks the suite and source hash before replacing the current draft, preserves unresolved review questions, and creates a separate copy when saved. Source text retains its line endings and trailing whitespace. This does not import error-to-test provenance metadata; original bundles remain separate. See [case file import](ui.md#import-existing-case-files).

Locally verified on macOS with Node.js 24.14.1 on 2026-10-15: 92 tests, type checking, UI syntax and design-system audit, real Chromium import/save/retry checks in English and Korean, existing demo pass/failure/blocked classifications, and a fresh tarball install with three passing browser cases. No model calls or native-device runs were used for this patch.

- Package: [`@ihyeon/flow-qa@0.2.1`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.1)
- Release: [GitHub 0.2.1](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.1)

## 0.2.0: configurable mobile targets

Adds native iOS/Android target settings, mobile case authoring before device setup, platform-aware compilation and execution, and app/device identity in review and reports. Users register an installed app and a prepared device when ready; no product-specific app is bundled. Existing web settings and suites remain readable. Node.js 24.8 or later is required by the mobile runtime. Actual native-device success requires a user-selected app and device. See [mobile setup and verification limits](mobile.md).

Locally verified on macOS with Node.js 24.14.1 on 2026-10-12: 89 tests, type checking, UI syntax and design-system audit, package build and fresh tarball installation. Chromium smoke preserved web pass/failure/unavailable classifications and English/Korean UI behavior. The installed package can create a mobile prompt, validate and compile mobile cases before target setup, and save iOS/Android settings. Native generated code was type-checked against the installed SDK; device selection and blocking were tested with inventory fixtures. These checks did not execute a native app or call a model.

- Package: [`@ihyeon/flow-qa@0.2.0`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.2.0)
- Release: [GitHub 0.2.0](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.2.0)

## Automated npm and GitHub releases

A push to `main` publishes only when `package.json` changes to a new plain `X.Y.Z` version. Pull requests and pushes without a version change run verification without publishing. The package and lockfile versions must agree; the version must increase, and registry errors stop the release. Rerunning a successful publication skips the existing immutable npm version.

The `publish` job in [ci.yml](../.github/workflows/ci.yml) waits for the full verification matrix on Ubuntu and macOS, then publishes through npm trusted publishing (OIDC). It uses the `latest` tag, requires the registry's `gitHead` to match the workflow commit, and checks the published package with a fresh consumer installation, two full Chromium demo runs plus a one-case selected run prepared from a synthetic failed report (seven cases), and comparison of their saved reports. The commit check also applies when retrying an already published version. No npm token is stored in GitHub secrets. After the published package passes its consumer smoke check, a separate job creates the matching GitHub tag and release at the exact verified commit. It preserves existing releases and rejects a tag pointing to another commit. Rerunning an older release does not replace a newer latest release.

For the next release, update the release notes and current installation examples, then bump the version before committing and pushing:

```sh
npm version patch --no-git-tag-version
npm run check
```

Push the version change to `main` and check the **Verify release** workflow. A successful verification job alone does not confirm publication: the publish job and its registry smoke check must also pass. GitHub release completion is reported by the separate release job. Retry a transient failure by rerunning the same workflow; do not reuse a published version for different package contents.

The npm trusted publisher is configured for GitHub repository `hyeonse-swing/flow-qa`, workflow `ci.yml`, with direct publishing allowed. See [npm's trusted publishing documentation](https://docs.npmjs.com/trusted-publishers/) for account setup.

## 0.1.3

- `doctor` reports whether each configured planner or agent key environment variable is present, missing, or not configured. English and Korean diagnostics show no credential values and make no model requests. The command remains informational.
- At this release, CLI target and model configuration updates wrote a private temporary file, synchronized it, and replaced the configuration only after the new JSON was complete. Existing initialization and exclusive case-file creation behavior were preserved. This protected against partially written configuration during process interruption. Concurrent CLI updates were not serialized at this release, and rename durability after power loss was not guaranteed.
- CI runs the existing test, browser, UI, and package-install checks on Ubuntu and macOS before publishing. Successful npm publication and its consumer smoke check now also create the corresponding GitHub release.

- Package: [`@ihyeon/flow-qa@0.1.3`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.1.3)
- Release: [GitHub 0.1.3](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.1.3)
- Verification: [GitHub Actions](https://github.com/hyeonse-swing/flow-qa/actions/workflows/ci.yml)

## 0.1.2

Adds version-gated npm publishing from GitHub Actions and npm links in both README languages. Runtime behavior is unchanged from 0.1.1.

- Package: [`@ihyeon/flow-qa@0.1.2`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.1.2)
- Verification and publication: [GitHub Actions](https://github.com/hyeonse-swing/flow-qa/actions/workflows/ci.yml)

## 0.1.1

This release uses plain semver and the npm `latest` dist-tag. It includes the runtime fixes documented in the historical entry below, with no additional runtime changes. The existing runtime passed 47 tests and the browser checks recorded there. Version 0.1.1 metadata, package contents, and a fresh consumer installation were also verified: the installed `flow-qa` command worked and all three Chromium demo cases passed without model calls.

- Package target: [`@ihyeon/flow-qa@0.1.1`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.1.1), npm `latest` dist-tag
- Source and package: [GitHub release](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.1.1)
- Public checks: [GitHub Actions](https://github.com/hyeonse-swing/flow-qa/actions/workflows/ci.yml)

Use the matching source revision when checking this historical package:

```sh
FLOWQA_PACKAGE_SPEC=@ihyeon/flow-qa@0.1.1 npm run smoke:package
```

## Historical: 0.1.0-alpha.3

This maintenance release keeps the existing CLI, UI, and case schema. It tightens result validation, bounds UI shutdown, and checks the command that npm installs for consumers.

- A result marked `passed` must contain a single first attempt that passed. A passing retry must have a consistent `flaky` history. Contradictory histories are rejected instead of producing a misleading success report.
- UI shutdown stops accepting connections immediately, allows existing requests up to one second to finish, and then closes remaining HTTP connections. An incomplete JSON request can no longer hold shutdown open. Planner cancellation responses and run cancellation are preserved.
- Consumer smoke checks verify npm's installed `flow-qa` command and invoke it offline for help, workspace initialization, validation, and runtime diagnostics. The installed UI still runs three real Chromium cases.

Both runtime fixes have regression tests that failed before the changes and passed afterward. Verification uses local test data and no model calls; it does not establish external authentication or model quality.

Checked on macOS with Node.js 24.14.1 on 2026-10-12: all 47 tests, type checking, UI syntax, and the design-system audit passed. Real Chromium checks preserved normal pass, intentional assertion failure, and unreachable-app classifications. The bilingual UI smoke passed, including report downloads and a 390px viewport. The runtime dependency audit reported zero known vulnerabilities at that time.

- Package: [`@ihyeon/flow-qa@0.1.0-alpha.3`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.1.0-alpha.3)
- Source and package: [GitHub alpha release](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.1.0-alpha.3)
- Public checks: [GitHub Actions](https://github.com/hyeonse-swing/flow-qa/actions/workflows/ci.yml)

To reproduce this release's checks from its source:

```sh
npm ci
npm run check
npm run qa -- browser install
npm run demo:smoke
npm run smoke:ui
npm run check:package
npm run smoke:package
FLOWQA_PACKAGE_SPEC=@ihyeon/flow-qa@0.1.0-alpha.3 npm run smoke:package
```

## Historical: 0.1.0-alpha.2

This update replaces the introductory video link with two UI screenshots. Runtime behavior is unchanged from alpha.1. Media files are not included in the npm tarball.

The verification record and reproduction commands below describe alpha.2. Use its matching source tag when reproducing that historical release.

This public alpha provides a local CLI and UI, structured case validation, browser-run orchestration, and QA reports linked to evidence. Its bundled to-do app demo runs without a model.

- Package: [`@ihyeon/flow-qa@0.1.0-alpha.2`](https://www.npmjs.com/package/@ihyeon/flow-qa/v/0.1.0-alpha.2), with the `alpha` dist-tag
- Source and package: [GitHub alpha release](https://github.com/hyeonse-swing/flow-qa/releases/tag/v0.1.0-alpha.2)
- Public checks: [GitHub Actions](https://github.com/hyeonse-swing/flow-qa/actions/workflows/ci.yml)

### Local evidence

Checked on macOS with Node.js 24.14.1 on 2026-10-08. The English-default and Korean UI share the same execution and data contracts.

| Check | Observed result |
| --- | --- |
| Types, unit tests, UI static checks | 45 tests, type checking, JavaScript syntax, and the design-system token audit passed |
| Real Chromium | Three normal cases passed; an intentional assertion failure and an unreachable app were classified separately |
| Package contents | Compiled CLI, UI, demo, and bundled design system included; workspace data, run results, and secret files excluded |
| Tarball in a fresh consumer workspace | Installed with Git execution disabled; CLI, UI, fonts, and the three actual cases passed |
| Language behavior in Chromium | English first visit, Korean switching, persisted preference, cross-tab sync, preserved edits and review, live run completion, localized Markdown downloads, and 390px viewport passed |
| Runtime dependency audit | `npm audit --omit=dev` found no known vulnerabilities at the time of the check |

These browser checks used a locally installed Chromium. They do not prove first install on a clean OS, authenticated behavior in another service, or real-model quality and cost. Dependency audit results are time-sensitive.

### Reproduce

```sh
npm ci
npm run check
npm run qa -- browser install
npm run demo:smoke
npm run smoke:ui
npm run check:package
npm run smoke:package
```

`check:package` checks the distribution file list and required resources. `smoke:package` installs the tarball into a temporary consumer workspace, then checks the CLI, UI, and real browser run. It writes results to `output/package/tarball-smoke.json`, outside the published package.

Check the published registry version separately. The script requires the installed package name and version to match the current `package.json` exactly.

```sh
FLOWQA_PACKAGE_SPEC=@ihyeon/flow-qa@0.1.0-alpha.2 npm run smoke:package
```

Registry results are written to `output/package/registry-smoke.json`. GitHub CI checks types and tests, Chromium pass/fail/blocked cases, and tarball installation on Linux; its artifacts contain the check results. Confirm publication and CI independently on the package page and the workflow run for the relevant commit.

### Scope and credits

This alpha does not provide login-session setup, a model-spending cap, scheduled CI runs, or a shared team server. Case planning and natural-language browser action use separately configured OpenAI-compatible APIs; local demo checks do not establish model quality or behavior in an external authenticated app. The UI library lists only top-level `cases/*.json` and linked `flows/*.md` files.

The browser engine is `e2e@0.16.0` with `@e2e-dev/web@0.11.1`. The design system is fetched from a pinned public HTTPS source and bundled with the npm package, so consumers do not need GitHub authentication to install it. See the [third-party notices](../THIRD_PARTY_NOTICES.md) for component licenses.
