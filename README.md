# Flow QA

[![npm version](https://img.shields.io/npm/v/%40ihyeon%2Fflow-qa?label=npm)](https://www.npmjs.com/package/@ihyeon/flow-qa) · [npm package: @ihyeon/flow-qa](https://www.npmjs.com/package/@ihyeon/flow-qa)

**English** · [한국어](https://github.com/hyeonse-swing/flow-qa/blob/main/README.ko.md)

Flow QA turns a user flow into reviewable test cases, runs them in a real browser, and ties the results to evidence in a QA report. When an expected outcome is unclear, it keeps the question visible and blocks that case instead of guessing.

Flow QA works standalone on any target URL; when pairing it with other `@ihyeon` packages, see the [@ihyeon QA Suite compatibility hub](https://qa.hyeonse.dev/).

Flow QA is available as a CLI and a web UI bound to `127.0.0.1`. Provide a target URL and describe the screen behavior; access to the application's source code or database is optional. The UI starts in English. Use the language switch in the top bar for Korean; the choice is saved in this browser. See the [architecture](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/architecture.md) and [UI guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md) for the details.

![Flow QA local demo](https://raw.githubusercontent.com/hyeonse-swing/flow-qa/main/docs/media/flow-qa-demo.png)


## Try the local demo

Node.js `^22.22.3 || ^24.8.0 || >=26.0.0` is supported (the latest security-patched releases — `22.23.5+`, `24.22.3+`, or `26.13.1+` — are recommended). Install Chromium before the first web run:

```sh
npm install -g @ihyeon/flow-qa
flow-qa browser install
flow-qa ui --demo
```

The default install includes only the web runner and local UI. Optional add-on peer packages are installed only when you need native mobile runs (`npm install @e2e-dev/mobile@0.12.5 agent-device@0.21.35`) or AI agent `act`/`assertAgent` steps (`npm install ai @ai-sdk/openai-compatible`). For global CLI installs, pass `-g` with the same package names.

Open the printed local UI address, then follow **Case library → Load → Review → Run QA**. The command starts a separate local demo app and workspace; no API key is needed. Results are saved under `.flowqa/ui-demo-en/` in the current directory. If Chromium lacks system libraries, use `flow-qa browser install --with-deps`. See the [UI guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md).

Upgrade Node itself before installing Flow QA; an npm package update does not patch the runtime. The latest security patches follow the [November 11, 2026 Node.js security release](https://nodejs.org/en/blog/vulnerability/november-2026-security-releases/). Node 23 and 25 are not supported. With nvm, run `nvm install 24.22.3` and `nvm use 24.22.3`, then restart any running Flow QA process.

To work from source or reproduce the checks, use the Node 24 LTS version pinned in `.nvmrc` (with nvm: `nvm install` and `nvm use`):

```sh
npm ci
npx playwright install chromium
npm run ui:demo
npm run check
npm run demo:smoke
```

`demo:smoke` uses real Chromium to check a passing run, an intentionally wrong assertion, and an unreachable app. It does not establish model quality or authenticated behavior in another service. Package checks and release evidence are recorded in the [release notes](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/releases.md).

## Connect your own app

An AI assistant can use the packaged [Flow QA skill](https://github.com/hyeonse-swing/flow-qa/blob/main/skills/flow-qa/SKILL.md) and [AI guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ai.md) to review cases and choose a local run or external browser-agent handoff. With a project-local install, copy the complete folder using `mkdir -p .agents/skills && cp -R node_modules/@ihyeon/flow-qa/skills/flow-qa .agents/skills/flow-qa`; then ask your assistant to use the `flow-qa` skill for a specific flow. The copied skill includes its own reference, and the package exposes [llms.txt](https://github.com/hyeonse-swing/flow-qa/blob/main/llms.txt) for discovery. Use `npx --no-install flow-qa --help` with the local install.

Start with a test workspace and test data: a run can click and enter text in the connected app.

```sh
flow-qa init my-qa
flow-qa connect preview --url https://preview.example.test --workspace my-qa
flow-qa ui --workspace my-qa
```

The CLI also supports `flow-qa validate cases/my-flow.json --workspace my-qa`, `flow-qa generate cases/my-flow.json --workspace my-qa`, then `flow-qa run cases/my-flow.json --target preview --workspace my-qa`. Run `flow-qa --help` for all commands. Target and model URLs require HTTPS; HTTP is allowed only on loopback.
The generated test title, `[ID] title`, supports up to 512 UTF-8 bytes after NFC normalization. If validation flags a case title, shorten the title or its case ID.

CLI product messages default to English; `--lang en|ko` overrides the optional `FLOW_QA_LANG` environment variable. Saved report files keep English product wording and unchanged status codes; the UI can download report Markdown with labels in the selected UI language.

Describe the initial state, actions, screen elements, and expected result in `flows/my-flow.md`. To prepare a prompt for an AI you already use, run `flow-qa plan flows/my-flow.md --prompt-only --workspace my-qa`, save its JSON response as `cases/my-flow.json`, then review and validate it. To connect an OpenAI-compatible planner directly:

```sh
flow-qa model planner --url http://localhost:11434/v1 --model your-model-id --workspace my-qa
flow-qa plan flows/my-flow.md --workspace my-qa
```

For authenticated models, add `--key-env FLOW_QA_API_KEY` to the model command and provide that environment variable to the process. The config stores the variable's name, not its value. The flow is sent to the planner endpoint you chose. Natural-language browser action (`act`) and model judgment (`assertAgent`) require both a **separately configured** `agent` model that supports tools and images and the optional AI runtime add-on (`npm install ai @ai-sdk/openai-compatible`). Fixed clicks, inputs, assertions, and OpenAI-compatible `plan` runs do not require the AI add-on.

`flow-qa doctor --workspace my-qa` checks local dependencies and whether configured model-key environment variables are present. It does not print key values or call the model server; a present key does not confirm remote authentication.

To let an external coding agent use **its own browser tools** for an already reviewed web suite, run `flow-qa agent-handoff cases/my-flow.json --target preview --workspace my-qa`. Give the resulting private folder and its `AGENT_PROMPT.md` to the agent. It starts as `not-run`, contains a standalone JSON contract and result template, and makes no model or `e2e` call. After the agent returns observations and evidence files, use `flow-qa agent-review <folder> <result.json>` to check the response. The findings remain labeled as agent-supplied observations, separate from engine-backed reports. See the [handoff guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/agent-handoff.md).

## Run selected cases

From `0.4.0`, choose cases under **Scenario → Review, then run → Cases to run**. Every case starts selected. Clear or change the selection, review it, then run against your target. Selecting cases never edits the saved suite or implicitly runs prerequisite cases. Each case must establish its own starting state.

The CLI supports repeated IDs: `flow-qa run cases/task-flow.json --target demo --case TC-001 --case TC-003`. Omit `--case` to run the complete suite. Reports and comparisons label partial runs explicitly; a selected-run pass does not evaluate omitted cases. See the [UI guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md#run-selected-cases).

From `0.5.0`, open a detailed report and choose **Prepare failed/error cases** to load its unchanged saved suite with only `failed` and `error` cases selected. Preparation never starts a run: review the cases and target, then run explicitly. Changed or missing case/source files block preparation; a changed or missing target must be selected again. See [preparing failed cases](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md#prepare-failed-cases).

When the saved suite, target, and selected cases still match that preparation, the new report records the original run ID. Open or compare the original from the detailed report. If you change those inputs, the new result is saved as an independent run. An unavailable original is identified without hiding the new report.

From an original report, **Find reruns of this run** shows directly linked runs across the full saved history. Use **Load more** for older matches or **Show all runs** to clear the relation.

In the CLI, `flow-qa reruns .flowqa/runs/<original-run-id> --workspace my-qa` lists direct reruns with their status and saved directory. Pass a listed directory to `flow-qa report` or compare it with the original using `flow-qa compare` and the same `--workspace`. The command checks the saved reports and skips incomplete entries.

Direct reruns are ordered by their saved finish and start times. Add `--dry-run` to `flow-qa rerun <run-directory>` to print the registered target and failing case IDs before execution. Previewing makes no target requests and creates no new report.

Run `flow-qa rerun .flowqa/runs/<original-run-id> --workspace my-qa` to execute only its failed and errored cases against the original registered target. The new report records the original run ID, so `reruns` and `compare` can show what changed. A report with no failed or errored cases prints a message and exits successfully without creating another run. If the saved cases, source flow, or target changed, the command stops before starting a run. Each case must establish its own starting state.

Keep rerunnable case JSON in the workspace's `cases/` tree, for example `cases/checkout/refunds.json`. CLI commands and the UI case library accept case files up to 16 MiB. When a full run and a partial rerun have the same suite hash and target, `compare` includes authored-step differences for cases recorded in both reports and marks unselected cases as `not included`.

From `0.8.0`, **Detailed report** supports case/error-text search, status filters, and **Failed/error only**. Use **At least 2 attempts** (0.8.7) to see only cases with multiple recorded attempts. Counts distinguish displayed matches from all recorded cases. Markdown/JSON downloads and failed/error preparation retain the full report scope. To save just the filtered IDs in the displayed order, choose **Download visible case IDs** (0.8.6). See [report case exploration](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md#explore-cases-in-a-report).

## Compare recorded runs

From `0.10.0`, runs with the same suite definition show the last commonly passed authored step and the first differing observed step for each case. The comparison selects each case's last attempt and identifies later steps that did not run. Earlier reports without verified authored-step links show an explanation alongside the existing case status comparison.

From `0.6.0`, **Run history** searches all valid saved reports by suite ID, run ID, or target name, combined with the run-status filter. Results load 50 at a time; use **Load more** for older results and **Refresh history** to update the list while keeping your filters. Older reports support the same downloads and failed-case preparation. From `0.7.0`, choose **Use as baseline** and **Use as current** on any history rows to compare older runs, retaining the pair through searches and refreshes. See [history search and paging](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md#search-run-history).

In **Run history → Compare two runs**, select two reports from the same suite and target to see passed-to-failed, failed-to-passed, other status changes, unchanged, added, and missing cases. Filter the comparison or download all results as Markdown/JSON. Changed test definitions and incomplete runs carry explicit warnings; observed status changes do not prove a product defect was introduced or fixed. See the [UI guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/ui.md#compare-two-runs).

## Cross-environment journeys

Use `flow-qa journey` for one case that moves between registered web and mobile targets. The report identifies the failing target and step and marks later phases as not run. Add `--record` to capture the execution and hand `suite.json` and `qa-report.json` to Demo Video for an English or Korean captioned MP4. [Journey format and commands](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/journeys.md)

## Mobile targets

Version `0.2.0` adds user-configured iOS and Android targets. Choose **Mobile** in the scenario screen to prepare cases before choosing an app. Later, register the platform, installed app's bundle/package ID, and device in **Connections**, then select that target for execution. Saving settings does not install an app or start a test.

Authoring, validating, generating, and connecting mobile targets work with the default install. Before executing mobile runs, install the optional mobile peer packages (`npm install @e2e-dev/mobile@0.12.5 agent-device@0.21.35`, or with `-g` for a global CLI install).

The CLI equivalents are `plan flow.md --platform mobile --prompt-only` and `connect my-ios --platform ios --bundle-id com.example.app --device "QA iPhone"`; replace the example app and device with your own. Existing web targets and suites remain supported. See the [mobile guide](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/mobile.md) for setup, native steps, and verification limits.

## Design choices and result interpretation

- Every case references requirement IDs and a runnable case needs an explicit assertion. The schema accepts a fixed vocabulary including `open`, `click`, `fill`, `act`, `assertVisible`, `assertText`, `assertUrl`, and `assertAgent`. It never executes arbitrary JavaScript or shell commands returned by a model.
- Unresolved assumptions go into `questions` and block that case. `preconditions` are descriptive; Flow QA does not prepare accounts, inventory, or login state automatically.
- Generated cases record a hash of their source flow. If the flow changes, validation, compilation, and execution stop until the cases are redesigned. Planning and execution are separate actions; editing inputs does not call a model.
- Each run gets a fresh `.flowqa/runs/<run-id>/` directory with `qa-report.share.json` and private engine output (`qa-report.json`/`qa-report.md`). Reports distinguish passed, failed, passed after retry, blocked, error, and skipped cases. A failed assertion is an observation, not proof of a product defect.
- Cancellation records an interrupted run. Canceling generation prevents a late response from changing the draft, but does not guarantee cancellation of a provider's processing or charges. The UI shows token use and estimated cost only when the engine supplies them; there is no overall cost cap.

### Sharing, recordings, and model access

Share `qa-report.share.json`, the default `flow-qa report <run-directory>` output, or the UI's shareable downloads. They keep authored IDs, outcomes, and step statuses. Use non-personal suite, target, and case IDs. `flow-qa report <run-directory> --private` opens local details. The private `suite.json` and `qa-report.json` pair is the input for Demo Video and saved-run tooling.

Screenshots are disabled by default. Use `flow-qa run … --failure-screenshots` or `runSuite({ …, failureScreenshots: true })` for a reviewed test surface. The engine's masking covers recognized secure fields. Text such as names and addresses can still appear in screenshots, recorded video, or diagnostics. `journey --record` explicitly captures local clips and embeds them in the private `qa-report.json`. Use synthetic accounts and data and inspect all frames before sharing a video.

Run directories under `.flowqa/runs/` and `.flowqa/journeys/`, and any journey `--out` directory you choose, can contain private snapshots, evidence, logs, and video. Keep them out of Git, shared CI artifacts, and cloud sync. Set your retention period and delete the entire run directory, copies, and backups after that period. Flow QA keeps local records until you delete them.

A configured planner receives a reduced scenario prompt. It drops fenced code and common identifiers, removes link credentials and query/fragment values, and retains task wording. Review the prompt with `flow-qa plan … --prompt-only` and use synthetic data. Natural-language `act` and `assertAgent` can send test screen text or images to the configured model. Set `FLOWQA_ALLOW_AGENT_PAGE_DATA=1` for a reviewed test workspace or pass `allowAgentPageData: true` to `runSuite`. Confirm the provider's retention controls before allowing the call.

![QA report from three real passing cases](https://raw.githubusercontent.com/hyeonse-swing/flow-qa/main/docs/media/flow-qa-report.png)

## Programmatic API

From `0.15.0`, `@ihyeon/flow-qa` exports a typed programmatic API with TypeScript declarations (supporting both ESM `import` and CommonJS `require('@ihyeon/flow-qa')` on Node.js `^22.22.3 || ^24.8.0 || >=26.0.0`):

```ts
import {
  validateSuite,
  parseSuite,
  compileSuite,
  runSuite,
  readSavedReport,
  prepareRerunSelection,
  compareReports,
  renderMarkdown,
} from '@ihyeon/flow-qa';

const result = validateSuite(unknownJson);
if (result.ok) {
  const script = compileSuite(result.suite);
}
```

Importing `@ihyeon/flow-qa` does not eagerly load Playwright, `e2e`, mobile runtimes, or model packages. Additional exported helpers include `parseConfig`, `validateConfig`, `initWorkspace`, `readConfig`, `writeConfig`, `readSuite`, `verifySuiteSource`, `selectCases`, `runJourney`, `compareCaseSteps`, `renderComparisonMarkdown`, `buildPlanningPrompt`, `planFlow`, `createAgentHandoff`, and `reviewAgentHandoff`.

## Compatibility

- **Node.js**: `^22.22.3 || ^24.8.0 || >=26.0.0` (verified in CI on each floor plus `24.22.3` and `26.13.1`; lower 22.x/24.x releases are excluded by `e2e` and `@e2e-dev/mobile` engine constraints, and odd majors 23 and 25 are unsupported). Use the latest security-patched release (`22.23.5+`, `24.22.3+`, or `26.13.1+`).
- **OS**: Linux (`ubuntu-latest`), macOS (`macos-latest`), and Windows (`windows-latest`) are verified in CI, including CLI/API tests, Chromium web runs, per-step comparison (`stepComparison`), and packed-consumer installs.
- **Module formats**: CLI (`flow-qa`), ESM `import`, and CommonJS `require('@ihyeon/flow-qa')` with bundled TypeScript `.d.ts` declarations.
- **Browsers**: Web runs use Playwright Chromium (`flow-qa browser install`; add `--with-deps` on Linux when system libraries are missing). Do not install with `--omit=optional`: the underlying `e2e` engine relies on platform-native `oxc` bindings distributed as transitive optional dependencies.
- **iOS / Android**: iOS Simulator requires macOS with Xcode (`xcrun simctl`) and a booted simulator with the target app installed. Android Emulator requires Android SDK Platform-Tools (`adb`) and a booted emulator with the target app installed. Flow QA checks readiness before a run and does not auto-install SDKs, devices, or apps.
- **Not verified**: physical iOS/Android devices, Firefox/WebKit browsers, live third-party authenticated services, and remote model output quality.

## Implementation and credits

Flow QA owns the flow and case schema, planner integration, compilation, run orchestration, result interpretation, and local UI. [tester-army/e2e](https://github.com/tester-army/e2e) and related packages provide the browser test engine. The UI uses style tokens and preference utilities from [Hyeonse Design System](https://github.com/hyeonse-swing/hyeonse-design-system); this project's workflow screens are its own implementation. See the [third-party notices](https://github.com/hyeonse-swing/flow-qa/blob/main/THIRD_PARTY_NOTICES.md) and [architecture](https://github.com/hyeonse-swing/flow-qa/blob/main/docs/architecture.md) for those boundaries.
