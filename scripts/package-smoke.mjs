import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = process.cwd();
const expected = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const npmCLI = process.env.npm_execpath;
assert.ok(npmCLI, 'Run via npm run smoke:package.');
const temp = await mkdtemp(path.join(tmpdir(), 'flowqa-package-'));
const artifacts = path.join(root, 'output', 'package');
await mkdir(artifacts, { recursive: true });
function command(args, cwd, options = {}) {
  const result = spawnSync(process.execPath, args, { cwd, encoding: 'utf8', timeout: 180_000, ...options });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${args[0]} failed: ${result.stderr}\n${result.stdout}`);
  return result.stdout;
}
let child;
let stopped;
let report;
let browser;
try {
  const supplied = process.env.FLOWQA_PACKAGE_SPEC;
  let packageSpec = supplied;
  if (!packageSpec) {
    const packed = command([npmCLI, 'pack', '--json', '--ignore-scripts', '--pack-destination', temp], root);
    packageSpec = path.join(temp, JSON.parse(packed)[0].filename);
  }
  const consumer = path.join(temp, 'consumer');
  await mkdir(consumer);
  await writeFile(path.join(consumer, 'package.json'), '{"name":"flowqa-consumer-smoke","private":true}');
  // A consumer must not need Git to install the bundled design system.
  const guards = path.join(temp, 'no-git'); await mkdir(guards);
  await writeFile(path.join(guards, 'git'), '#!/bin/sh\necho "Git must not run during consumer installation" >&2\nexit 93\n', { mode: 0o755 });
  await writeFile(path.join(guards, 'git.cmd'), '@echo off\r\necho Git must not run during consumer installation 1>&2\r\nexit /b 93\r\n');
  command([npmCLI, 'install', '--omit=dev', '--no-audit', '--no-fund', '--registry=https://registry.npmjs.org', packageSpec], consumer, {
    env: { ...process.env, PATH: `${guards}${path.delimiter}${process.env.PATH}` },
  });
  const installed = path.join(consumer, 'node_modules', '@ihyeon', 'flow-qa');
  for (const relative of ['docs/ai.md', 'llms.txt', 'skills/flow-qa/SKILL.md', 'skills/flow-qa/references/workflow.md']) {
    assert.ok((await stat(path.join(installed, relative))).isFile(), `Installed AI guide missing: ${relative}`);
  }
  const bin = path.join(installed, 'dist', 'bin', 'flow-qa.mjs');
  const metadata = JSON.parse(await readFile(path.join(installed, 'package.json'), 'utf8'));
  assert.equal(metadata.name, expected.name, 'Installed package name must match this release.');
  assert.equal(metadata.version, expected.version, 'Installed package version must match this release.');
  assert.equal(Object.hasOwn(metadata.dependencies ?? {}, '@hyeonse/design-system'), false, 'Installed consumers must not fetch the design-system source archive.');
  await assert.rejects(stat(path.join(consumer, 'node_modules', '@hyeonse', 'design-system')), { code: 'ENOENT' });
  for (const optionalPkg of ['@e2e-dev/mobile', 'agent-device', 'ai', '@ai-sdk/openai-compatible']) {
    assert.equal(Object.hasOwn(metadata.dependencies ?? {}, optionalPkg), false, `Optional peer ${optionalPkg} must not be in dependencies.`);
    assert.equal(metadata.peerDependenciesMeta?.[optionalPkg]?.optional, true, `Optional peer ${optionalPkg} must be marked optional.`);
    await assert.rejects(stat(path.join(consumer, 'node_modules', ...optionalPkg.split('/'))), { code: 'ENOENT' });
  }
  const designSystemAssets = path.join(installed, 'dist', 'src', 'ui', 'design-system');
  for (const asset of ['tokens.css', 'components.css', 'preferences.js', 'LICENSE']) {
    assert.ok((await stat(path.join(designSystemAssets, asset))).isFile(), `Missing copied design-system asset: ${asset}`);
  }
  const shim = path.join(consumer, 'node_modules', '.bin', process.platform === 'win32' ? 'flow-qa.cmd' : 'flow-qa');
  assert.ok((await stat(shim)).isFile(), 'npm must install the documented flow-qa command.');
  if (process.platform !== 'win32') assert.equal(await realpath(shim), await realpath(bin));
  const cli = (...args) => command([npmCLI, 'exec', '--offline', '--no', '--', 'flow-qa', ...args], consumer);
  assert.equal(cli('--version').trim(), expected.version);
  assert.equal(cli('-v').trim(), expected.version);
  assert.match(cli('--help'), /Usage:/);
  assert.match(cli('--help', '--lang', 'ko'), /사용법/);
  cli('init', 'workspace');
  const doctor = cli('doctor', '--workspace', 'workspace');
  assert.match(doctor, /e2e/);
  assert.match(doctor, /@e2e-dev\/mobile: not installed \(optional; for mobile runs: npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35\)/);
  assert.match(doctor, /ai: not installed \(optional; for act\/assertAgent runs: npm install ai @ai-sdk\/openai-compatible\)/);
  assert.match(cli('browser', 'install', '--help'), /browser install/);
  cli('validate', 'cases/task-flow.json', '--workspace', 'workspace');
  // The installed agent handoff and review path must not load the e2e engine or Playwright.
  const blockedImports = path.join(temp, 'block-qa-runtime.mjs');
  await writeFile(blockedImports, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^(?:e2e|playwright|agent-device|@e2e-dev\\/)/.test(specifier)) throw new Error('Blocked runtime import: ' + specifier);
  return nextResolve(specifier, context);
}});\n`);
  const handoffArgs = ['--import', pathToFileURL(blockedImports).href, bin];
  const handoffOutput = command([...handoffArgs, 'agent-handoff', 'cases/task-flow.json', '--target', 'demo', '--out', 'bundle', '--workspace', 'workspace'], consumer);
  assert.match(handoffOutput, /No test has run/);
  const bundle = path.join(consumer, 'workspace', 'bundle');
  const handoffRequest = JSON.parse(await readFile(path.join(bundle, 'request.json'), 'utf8'));
  assert.equal(handoffRequest.execution, 'not-run');
  assert.equal(handoffRequest.suite.cases.length, 3);
  const handoffReview = command([...handoffArgs, 'agent-review', bundle, path.join(bundle, 'agent-result.template.json'), '--workspace', 'workspace'], consumer);
  assert.match(handoffReview, /unverified: 3/);
  assert.doesNotMatch(handoffReview, /Selected from original suite:/);
  command([...handoffArgs, 'agent-handoff', 'cases/task-flow.json', '--target', 'demo', '--case', 'TC-001', '--out', 'selected-bundle', '--workspace', 'workspace'], consumer);
  const selectedBundle = path.join(consumer, 'workspace', 'selected-bundle');
  const selectedReview = command([...handoffArgs, 'agent-review', selectedBundle, path.join(selectedBundle, 'agent-result.template.json'), '--workspace', 'workspace'], consumer);
  assert.match(selectedReview, /Selected from original suite: 1 of 3 cases\. Cases outside this handoff \(not evaluated here\): 2\./);
  const agentResult = JSON.parse(await readFile(path.join(bundle, 'agent-result.template.json'), 'utf8'));
  agentResult.cases[0] = { id: 'TC-001', status: 'observed-failed', observations: [
    { stepIndex: 3, outcome: 'mismatch', detail: 'The synthetic package check found no task in the list.', evidence: 'evidence/package-smoke.txt' },
  ] };
  await writeFile(path.join(bundle, 'evidence', 'package-smoke.txt'), 'Synthetic observation for installed-package report formatting.');
  const agentResultFile = path.join(bundle, 'agent-result.json');
  await writeFile(agentResultFile, JSON.stringify(agentResult));
  const observedReview = command([...handoffArgs, 'agent-review', bundle, agentResultFile, '--workspace', 'workspace'], consumer);
  assert.match(observedReview, /Observed passed: 0 · observed failed: 1 · blocked: 0 · unverified: 2/);
  assert.match(observedReview, /Assertion step 3: mismatch\n  - Expected: text containing `First QA run` at testId `task-list`/);
  assert.match(observedReview, /Observed: `The synthetic package check found no task in the list\.`/);
  // Installed consumers can author mobile cases before any app or device is configured.
  cli('plan', 'flows/task-flow.md', '--platform', 'mobile', '--prompt-only', '--workspace', 'workspace');
  const mobileSuite = {
    schemaVersion: 'flow-qa/suite-1', platform: 'mobile', id: 'mobile-smoke', title: 'Mobile package smoke',
    requirements: [{ id: 'REQ-1', text: 'The installed app opens to its home screen.' }],
    cases: [{ id: 'CASE-1', title: 'Home screen', requirementIds: ['REQ-1'], steps: [
      { type: 'launchApp' }, { type: 'assertVisible', locator: { by: 'text', value: 'Home' } },
    ] }],
  };
  await writeFile(path.join(consumer, 'workspace', 'cases', 'mobile-smoke.json'), JSON.stringify(mobileSuite));
  cli('validate', 'cases/mobile-smoke.json', '--workspace', 'workspace');
  cli('generate', 'cases/mobile-smoke.json', '--out', 'generated/mobile-smoke.test.ts', '--workspace', 'workspace');
  assert.match(await readFile(path.join(consumer, 'workspace', 'generated', 'mobile-smoke.test.ts'), 'utf8'), /@e2e-dev\/mobile/);
  cli('connect', 'my-ios', '--platform', 'ios', '--bundle-id', 'com.example.app', '--device', 'QA iPhone', '--workspace', 'workspace');
  cli('connect', 'my-android', '--platform', 'android', '--bundle-id', 'com.example.app', '--device', 'emulator-5554', '--workspace', 'workspace');
  assert.match(cli('doctor', '--workspace', 'workspace'), /Mobile target my-android:/);
  const mobileBlocked = spawnSync(process.execPath, [npmCLI, 'exec', '--offline', '--no', '--', 'flow-qa', 'run', 'cases/mobile-smoke.json', '--target', 'my-ios', '--workspace', 'workspace'], { cwd: consumer, encoding: 'utf8', timeout: 60_000 });
  assert.equal(mobileBlocked.status, 1);
  assert.match(mobileBlocked.stdout, /Run result: blocked/);
  assert.match(mobileBlocked.stderr, /npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35/);
  assert.doesNotMatch(mobileBlocked.stderr, /ERR_MODULE_NOT_FOUND/);
  child = spawn(process.execPath, [bin, 'ui', '--demo', '--port', '0'], { cwd: consumer, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; let errors = '';
  child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { errors += chunk; });
  stopped = new Promise(resolve => child.once('exit', resolve));
  const deadline = Date.now() + 15_000;
  let url;
  while (!url && Date.now() < deadline && child.exitCode === null) {
    url = output.match(/Flow QA: (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
    if (!url) await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(url, `Installed UI did not start: ${errors}`);
  const get = async route => { const response = await fetch(url + route); assert.equal(response.status, 200, route); return response; };
  const html = await (await get('/')).text();
  assert.match(html, /Flow QA/);
  assert.match(html, /<html lang="en"/);
  await get('/i18n.js');
  for (const asset of ['tokens.css', 'components.css', 'preferences.js']) {
    const served = Buffer.from(await (await get(`/design-system/${asset}`)).arrayBuffer());
    assert.deepEqual(served, await readFile(path.join(designSystemAssets, asset)), `Installed UI must serve the copied ${asset}.`);
  }
  assert.match(await (await get('/design-system/init.js')).text(), /flowqa-display-preferences/);
  await get('/fonts/dm-sans.woff2');
  const state = await (await get('/api/state')).json();
  const suite = await (await get('/api/suite?file=task-flow.json')).json();
  const response = await fetch(url + '/api/run', { method: 'POST', headers: { 'content-type': 'application/json', 'x-flowqa-token': state.csrfToken }, body: JSON.stringify({ suite: 'task-flow.json', suiteHash: suite.suiteHash, targetName: 'demo', targetURL: state.targets[0].url }) });
  assert.equal(response.status, 202);
  let finalState;
  const runDeadline = Date.now() + 90_000;
  do {
    await new Promise(resolve => setTimeout(resolve, 500));
    finalState = await (await get('/api/state')).json();
  } while (finalState.active && Date.now() < runDeadline);
  assert.equal(finalState.active, null, 'Installed demo timed out.');
  assert.ok(finalState.lastRunId, finalState.lastError);
  report = (await (await get('/api/report?runId=' + finalState.lastRunId)).json()).report;
  assert.equal(report.status, 'passed', JSON.stringify(report.errors));
  assert.equal(report.cases.filter(item => item.status === 'passed').length, 3);
  // Exercise the compiled comparison endpoint with two reports from real runs.
  const rerun = await fetch(url + '/api/run', { method: 'POST', headers: { 'content-type': 'application/json', 'x-flowqa-token': state.csrfToken }, body: JSON.stringify({ suite: 'task-flow.json', suiteHash: suite.suiteHash, targetName: 'demo', targetURL: state.targets[0].url }) });
  assert.equal(rerun.status, 202);
  const comparisonDeadline = Date.now() + 90_000;
  do {
    await new Promise(resolve => setTimeout(resolve, 500));
    finalState = await (await get('/api/state')).json();
  } while (finalState.active && Date.now() < comparisonDeadline);
  assert.equal(finalState.active, null, 'Second installed demo timed out.');
  assert.ok(finalState.lastRunId && finalState.lastRunId !== report.runId,
    JSON.stringify({ previousRunId: report.runId, lastRunId: finalState.lastRunId, lastError: finalState.lastError }));
  const comparisonRoute = '/api/comparison?' + new URLSearchParams({ baseline: report.runId, current: finalState.lastRunId });
  const compared = await (await get(comparisonRoute)).json();
  assert.equal(compared.comparison.schemaVersion, 'flow-qa/comparison-1');
  assert.equal(compared.comparison.baseline.runId, report.runId);
  assert.equal(compared.comparison.current.runId, finalState.lastRunId);
  assert.equal(compared.comparison.current.status, 'passed');
  assert.deepEqual(compared.comparison.counts, { 'newly-failed': 0, 'now-passed': 0, changed: 0, unchanged: 3, added: 0, missing: 0 });
  assert.deepEqual(compared.comparison.warnings, []);
  const installedStepComparison = compared.comparison.cases.find(item => item.id === 'TC-001')?.stepComparison;
  assert.equal(installedStepComparison?.availability, 'compared', 'Installed runs must retain source links for authored steps.');
  assert.equal(installedStepComparison?.lastCommonPassedStepIndex, 3);
  assert.equal(installedStepComparison?.firstDifferenceStepIndex, undefined);
  assert.ok(compared.markdown.includes(report.runId) && compared.markdown.includes(finalState.lastRunId));
  assert.match(compared.markdown, /Last common passed step: 4/);
  const koreanComparison = await fetch(url + comparisonRoute, { headers: { 'Accept-Language': 'ko' } });
  assert.equal(koreanComparison.status, 200);
  assert.match((await koreanComparison.json()).markdown, /비교/);
  // A synthetic failed report exercises preparation in the installed package;
  // the prepared selection then performs a real browser run.
  const failedFixture = { ...report, runId: randomUUID(), status: 'failed', cases: report.cases.map(item => ({ ...item, status: item.id === 'TC-002' ? 'failed' : 'passed' })) };
  const repeatedCase = failedFixture.cases.find(item => item.id === 'TC-003');
  repeatedCase.attempts = [...repeatedCase.attempts, { ...repeatedCase.attempts[0], index: 1 }, { ...repeatedCase.attempts[0], index: 2 }];
  const fixtureDir = path.join(consumer, '.flowqa/ui-demo-en/.flowqa/runs', failedFixture.runId);
  await mkdir(fixtureDir, { recursive: true });
  await writeFile(path.join(fixtureDir, 'qa-report.json'), JSON.stringify(failedFixture));
  await writeFile(path.join(fixtureDir, 'qa-report.md'), '# Synthetic failed report for package verification\n');
  // Exercise report exploration through the installed UI, preserving complete exports.
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#connection-label').textContent.includes('connected'));
  await page.locator('[data-view="history"]').click();
  await page.locator('#compare-baseline').selectOption(report.runId);
  await page.locator('#compare-current').selectOption(finalState.lastRunId);
  await page.locator('#compare-btn').click();
  await page.waitForFunction(() => !document.querySelector('#comparison-json').disabled);
  assert.match(await page.locator('.comparison-case').first().textContent(), /Last common passed step: 4/);
  const installedDownload = async selector => {
    const pending = page.waitForEvent('download');
    await page.locator(selector).click();
    return readFile(await (await pending).path(), 'utf8');
  };
  const installedComparisonJSON = JSON.parse(await installedDownload('#comparison-json'));
  assert.equal(installedComparisonJSON.cases.find(item => item.id === 'TC-001').stepComparison.lastCommonPassedStepIndex, 3);
  assert.match(await installedDownload('#comparison-md'), /Last common passed step: 4/);
  await page.locator(`#history-list [data-run-id="${failedFixture.runId}"] [data-action="view-report"]`).click();
  await page.waitForFunction(id => document.querySelector('#report-heading').textContent.includes(id), failedFixture.runId);
  await page.locator('#report-case-sort').selectOption('duration-desc');
  const sortedCaseIds = [...failedFixture.cases].sort((a, b) => b.attempts.reduce((sum, item) => sum + item.durationMs, 0) - a.attempts.reduce((sum, item) => sum + item.durationMs, 0)).map(item => item.id);
  assert.deepEqual((await page.locator('#report-content .case-report h3').allTextContents()).map(heading => heading.split(' · ')[0]), sortedCaseIds);
  await page.locator('#report-case-sort').selectOption('attempts-desc');
  assert.deepEqual((await page.locator('#report-content .case-report h3').allTextContents()).map(heading => heading.split(' · ')[0]), ['TC-003', 'TC-001', 'TC-002']);
  const downloadIds = async () => {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Download visible case IDs', exact: true }).click();
    const file = await pending;
    assert.equal(file.suggestedFilename(), `${failedFixture.runId}-case-ids.txt`);
    return readFile(await file.path(), 'utf8');
  };
  await page.locator('#report-case-status').selectOption('passed');
  assert.equal(await downloadIds(), 'TC-003\nTC-001\n');
  const repeated = page.getByRole('checkbox', { name: 'At least 2 attempts', exact: true });
  await repeated.check();
  assert.equal(await downloadIds(), 'TC-003\n', 'The installed UI includes a case with three recorded attempts.');
  await page.locator('#report-case-status').selectOption('failed-error');
  assert.equal(await page.locator('#report-content .case-report').count(), 0);
  assert.equal(await page.locator('#report-case-ids-download').isDisabled(), true);
  await repeated.uncheck();
  assert.equal(await downloadIds(), 'TC-002\n');
  assert.equal(await page.locator('#report-content .case-report').count(), 1);
  assert.match(await page.locator('#report-content .case-report h3').textContent(), / · 1 attempt$/);
  assert.equal(await page.locator('#report-content .case-attempt-time').textContent(), `Total attempt time: ${failedFixture.cases.find(item => item.id === 'TC-002').attempts[0].durationMs}ms`);
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
    async writeText(text) { window.copiedCaseId = text; }
  } }));
  await page.getByRole('button', { name: 'Copy case ID TC-002', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.case-id-copy-status').textContent === 'Case ID copied.');
  assert.equal(await page.evaluate(() => window.copiedCaseId), 'TC-002');
  await page.locator('#report-case-search').fill('TC-003');
  assert.equal(await page.locator('#report-content .case-report').count(), 0);
  assert.equal(await page.locator('#report-case-ids-download').isDisabled(), true);
  const fullDownload = page.waitForEvent('download');
  await page.locator('#report-json').click();
  const downloadedReport = JSON.parse(await readFile(await (await fullDownload).path(), 'utf8'));
  assert.equal(downloadedReport.schemaVersion, 'flow-qa/share-1');
  assert.deepEqual(downloadedReport.cases.map(({ id, status }) => ({ id, status })), failedFixture.cases.map(({ id, status }) => ({ id, status })));
  assert.doesNotMatch(JSON.stringify(downloadedReport), /127\.0\.0\.1|title|expected|artifacts/);
  await page.locator('#report-case-reset').click();
  assert.equal(await page.locator('#report-content .case-report').count(), 3);
  assert.equal(await page.locator('#report-case-sort').inputValue(), 'recorded');
  assert.deepEqual((await page.locator('#report-content .case-report h3').allTextContents()).map(heading => heading.split(' · ')[0]), failedFixture.cases.map(item => item.id));
  // Exercise storage failure and recovery in the actual installed UI.
  await page.locator('[data-view="settings"]').click();
  await page.evaluate(() => {
    const original = Storage.prototype.setItem;
    window.failPreferenceWrite = true;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'flowqa-display-preferences' && window.failPreferenceWrite) throw new DOMException('Fixture storage unavailable', 'QuotaExceededError');
      return original.call(this, key, value);
    };
  });
  await page.locator('input[name="accent"][value="forest"]').check();
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'forest');
  assert.equal(await page.locator('#preferences-storage-status').isVisible(), true);
  assert.match(await page.locator('#preferences-storage-status').textContent(), /only.*tab/i);
  await page.evaluate(() => { window.failPreferenceWrite = false; });
  await page.locator('input[name="theme"][value="dark"]').check();
  assert.equal(await page.locator('#preferences-storage-status').isHidden(), true);
  await page.reload();
  await page.waitForFunction(() => document.documentElement.dataset.themePreference === 'dark');
  assert.equal(await page.locator('html').getAttribute('data-accent'), 'forest');
  await browser.close(); browser = null;
  const prepared = await (await get('/api/rerun?runId=' + failedFixture.runId)).json();
  assert.equal(prepared.originRunId, failedFixture.runId);
  assert.equal(prepared.file, 'task-flow.json');
  assert.deepEqual(prepared.caseIds, ['TC-002']);
  assert.equal(prepared.targetMatches, true);
  assert.equal((await (await get('/api/state')).json()).active, null, 'Preparation never starts a run.');
  const partialRun = await fetch(url + '/api/run', { method: 'POST', headers: { 'content-type': 'application/json', 'x-flowqa-token': state.csrfToken }, body: JSON.stringify({ suite: prepared.file, suiteHash: prepared.suiteHash, targetName: prepared.targetName, targetFingerprint: prepared.targetFingerprint, caseIds: prepared.caseIds }) });
  assert.equal(partialRun.status, 202);
  const partialDeadline = Date.now() + 90_000;
  do {
    await new Promise(resolve => setTimeout(resolve, 500));
    finalState = await (await get('/api/state')).json();
  } while (finalState.active && Date.now() < partialDeadline);
  assert.equal(finalState.active, null, 'Installed selected run timed out.');
  const partial = await (await get('/api/report?runId=' + finalState.lastRunId)).json();
  assert.equal(partial.report.status, 'passed');
  assert.equal(partial.report.suiteHash, report.suiteHash);
  assert.deepEqual(partial.report.selection, { caseIds: ['TC-002'], totalCases: 3 });
  assert.deepEqual(partial.report.cases.map(item => item.id), ['TC-002']);
  assert.match(partial.markdown, /[Ss]elected|[Pp]artial/);
  const partialComparison = await (await get('/api/comparison?' + new URLSearchParams({ baseline: report.runId, current: partial.report.runId }))).json();
  assert.ok(partialComparison.comparison.warnings.includes('partial-run'));
  assert.ok(partialComparison.comparison.warnings.includes('selection-changed'));
  assert.equal(partialComparison.comparison.counts.missing, 2);
  assert.equal(partialComparison.comparison.counts.unchanged, 1);
  // Old report search must work beyond the recent-50 state summary after install.
  let oldestId; let olderCurrentId;
  for (let index = 0; index < 55; index++) {
    const runId = randomUUID();
    if (index === 0) oldestId = runId;
    if (index === 1) olderCurrentId = runId;
    const dir = path.join(consumer, '.flowqa/ui-demo-en/.flowqa/runs', runId);
    const at = new Date(Date.UTC(2026, 0, 1, 0, 0, index));
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, 'qa-report.json'), JSON.stringify({ ...failedFixture, runId, suiteId: index < 2 ? 'archived-comparison' : `archived-fixture-${index}`, startedAt: at.toISOString(), finishedAt: at.toISOString() }));
    await utimes(dir, at, at);
  }
  assert.equal((await (await get('/api/state')).json()).runs.some(item => item.runId === oldestId), false);
  const archived = await (await get('/api/runs?' + new URLSearchParams({ query: oldestId.toUpperCase(), status: 'failed' }))).json();
  assert.deepEqual(archived.runs.map(item => item.runId), [oldestId]);
  assert.equal(archived.nextCursor, null);
  const archivedSummary = await (await get('/api/run-summary?runId=' + oldestId)).json();
  assert.equal(archivedSummary.run.runId, oldestId);
  const archivedComparison = await (await get('/api/comparison?' + new URLSearchParams({ baseline: oldestId, current: olderCurrentId }))).json();
  assert.equal(archivedComparison.comparison.baseline.runId, oldestId);
  assert.equal(archivedComparison.comparison.current.runId, olderCurrentId);
  assert.match(archivedComparison.markdown, new RegExp(oldestId));
  const firstPage = await (await get('/api/runs?limit=50')).json();
  assert.equal(firstPage.runs.length, 50);
  assert.ok(firstPage.nextCursor);
  const secondPage = await (await get('/api/runs?' + new URLSearchParams({ limit: '50', cursor: firstPage.nextCursor }))).json();
  assert.ok(secondPage.runs.some(item => item.runId === oldestId));
  const listedIds = [...firstPage.runs, ...secondPage.runs].map(item => item.runId);
  assert.equal(new Set(listedIds).size, listedIds.length);
  assert.equal(secondPage.nextCursor, null);
  const installedRuns = path.join(consumer, '.flowqa/ui-demo-en/.flowqa/runs');
  const priorRuns = new Set(await readdir(installedRuns));
  const originalPath = `.flowqa/runs/${failedFixture.runId}`;
  const cliRerun = cli('rerun', originalPath, '--workspace', '.flowqa/ui-demo-en');
  assert.match(cliRerun, /Selected rerun: 1\/3 cases/);
  const newRuns = (await readdir(installedRuns)).filter(id => !priorRuns.has(id) && /^[a-f0-9-]{36}$/.test(id));
  assert.equal(newRuns.length, 1);
  const cliChild = JSON.parse(await readFile(path.join(installedRuns, newRuns[0], 'qa-report.json'), 'utf8'));
  assert.equal(cliChild.parentRunId, failedFixture.runId);
  assert.deepEqual(cliChild.selection, { caseIds: ['TC-002'], totalCases: 3 });
  assert.deepEqual(cliChild.cases.map(item => [item.id, item.status]), [['TC-002', 'passed']]);
  assert.match(cli('reruns', originalPath, '--workspace', '.flowqa/ui-demo-en'), new RegExp(newRuns[0]));
  assert.match(cli('compare', originalPath, `.flowqa/runs/${newRuns[0]}`, '--workspace', '.flowqa/ui-demo-en'), /omitted cases were not evaluated/);
  assert.match(cli('rerun', `.flowqa/runs/${newRuns[0]}`, '--workspace', '.flowqa/ui-demo-en'), /No failed or errored cases/);
  assert.equal((await readdir(installedRuns)).length, priorRuns.size + 1);
  const evidence = { package: metadata.name, version: metadata.version, source: supplied ? 'npm registry' : 'packed tarball', node: process.version, platform: process.platform, gitRequired: false, commandShim: 'flow-qa', tests: 7, runs: 4, comparison: true, selectiveRun: true, rerunPreparation: 'synthetic failed report to real selected run', cliRerunLinked: true, fullHistorySearch: true, historyPagination: true, archiveSummary: true, archiveComparison: true, reportExplorer: true, preferenceStorageFailure: true, preferenceStorageRecovery: true, reportAttemptCount: true, reportAttemptTime: true, reportDurationSort: true, reportAttemptSort: true, repeatedAttemptFilter: true, visibleCaseIdDownload: true, reportCopyCaseId: true, clipboardWrites: 'stubbed', filteredReportExportComplete: true, status: report.status, modelCalls: 0, verifiedAt: new Date().toISOString() };
  await writeFile(path.join(artifacts, supplied ? 'registry-smoke.json' : 'tarball-smoke.json'), JSON.stringify(evidence, null, 2) + '\n');
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  if (browser) await browser.close();
  if (child && child.exitCode === null) {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 12_000);
    await stopped; clearTimeout(force);
  }
  await rm(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
