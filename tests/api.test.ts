import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import {
  buildPlanningPrompt,
  compareReports,
  compileSuite,
  initWorkspace,
  parseConfig,
  parseSuite,
  prepareRerunSelection,
  readConfig,
  readSavedReport,
  readSuite,
  renderComparisonMarkdown,
  renderMarkdown,
  runSuite,
  selectCases,
  sha256,
  validateConfig,
  validateSuite,
  type QAReport,
} from '../src/index.ts';
import { failureReport } from '../src/report.ts';

const exec = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/flow-qa.mjs', import.meta.url));
const indexUrl = new URL('../src/index.ts', import.meta.url).href;

test('programmatic API validates, parses, compiles, reads saved reports, and compares runs', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flowqa-api-'));
  try {
    await initWorkspace(dir);
    const config = await readConfig(dir);
    const parsedConfig = parseConfig(config);
    assert.equal(parsedConfig.schemaVersion, 'flow-qa/config-1');
    assert.equal(validateConfig(config).ok, true);
    const invalidConfig = validateConfig({ schemaVersion: 'flow-qa/config-1', targets: { bad: { url: 'ftp://invalid.test' } } });
    assert.equal(invalidConfig.ok, false);
    if (!invalidConfig.ok) assert.ok(invalidConfig.issues.length > 0);

    const suite = await readSuite(join(dir, 'cases', 'task-flow.json'));
    assert.equal(parseSuite(suite).id, 'task-flow');
    const valid = validateSuite(suite);
    assert.equal(valid.ok, true);
    const invalid = validateSuite({ schemaVersion: 'flow-qa/suite-1', id: 'bad', title: 'Bad', requirements: [], cases: [] });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.ok(invalid.issues.some((issue) => issue.path === 'requirements'));

    const selected = selectCases(suite, ['TC-002']);
    assert.deepEqual(selected.selection, { caseIds: ['TC-002'], totalCases: 3 });
    assert.match(compileSuite(selected.suite), /\[TC-002\]/);
    assert.match(buildPlanningPrompt('# Login flow\nClick Sign in.', 'web'), /flow-qa\/suite-1/);

    const suiteHash = sha256(`${JSON.stringify(suite, null, 2)}\n`);
    const baselineId = randomUUID();
    const currentId = randomUUID();
    const mkReport = (runId: string, failedSecond: boolean, at: string): QAReport => {
      const report = failureReport({
        suite, runId, suiteHash,
        target: { name: 'demo', url: 'http://127.0.0.1:4178' },
        startedAt: at, finishedAt: at, blockedReasons: new Map(),
      }, failedSecond ? 'failed' : 'passed', 'Failure');
      report.errors = [];
      report.cases.forEach((item, index) => {
        const failed = failedSecond && index === 1;
        item.status = failed ? 'failed' : 'passed';
        delete item.reason;
        item.attempts = [{
          index: 0, status: failed ? 'failed' : 'passed', startedAt: at, durationMs: 25,
          secondaryErrors: [], steps: [], artifacts: [],
        }];
      });
      return report;
    };
    const baselineDir = join(dir, '.flowqa', 'runs', baselineId);
    const currentDir = join(dir, '.flowqa', 'runs', currentId);
    await mkdir(baselineDir, { recursive: true });
    await mkdir(currentDir, { recursive: true });
    const baseline = mkReport(baselineId, true, '2026-12-01T00:00:00.000Z');
    const current = mkReport(currentId, false, '2026-12-01T00:01:00.000Z');
    await writeFile(join(baselineDir, 'qa-report.json'), JSON.stringify(baseline));
    await writeFile(join(currentDir, 'qa-report.json'), JSON.stringify(current));

    const loadedBaseline = await readSavedReport(baselineDir);
    const loadedByFile = await readSavedReport(join(currentDir, 'qa-report.json'));
    assert.equal(loadedBaseline.runId, baselineId);
    assert.equal(loadedByFile.runId, currentId);
    assert.match(renderMarkdown(loadedBaseline, 'en'), /QA results/);

    const prepared = prepareRerunSelection(loadedBaseline, suite, config);
    assert.deepEqual(prepared.caseIds, ['TC-002']);
    assert.equal(prepared.targetMatches, true);

    const comparison = compareReports(loadedBaseline, loadedByFile);
    assert.equal(comparison.counts['now-passed'], 1);
    assert.equal(comparison.counts.unchanged, 2);
    assert.match(renderComparisonMarkdown(comparison, 'ko'), /QA 실행 비교/);

    const malformedDir = join(dir, 'malformed-run');
    await mkdir(malformedDir);
    await writeFile(join(malformedDir, 'qa-report.json'), '{"bad":true}');
    await assert.rejects(readSavedReport(malformedDir), /not a valid QA report/);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('importing the programmatic entrypoint does not eagerly load optional or engine runtimes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flowqa-api-lazy-'));
  try {
    const hook = join(dir, 'block-heavy.mjs');
    await writeFile(hook, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^(?:e2e|playwright|agent-device|ai|@ai-sdk\\/|@e2e-dev\\/)/.test(specifier)) {
    const error = new Error('Blocked runtime import: ' + specifier);
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  }
  return nextResolve(specifier, context);
}});\n`);
    const script = `const api = await import(${JSON.stringify(indexUrl)});
const res = api.validateSuite({ schemaVersion: 'flow-qa/suite-1', id: 's', title: 'S',
  requirements: [{ id: 'R1', text: 'Check' }],
  cases: [{ id: 'C1', title: 'Case', requirementIds: ['R1'], steps: [{ type: 'assertUrl', expected: '/' }] }] });
if (!res.ok) throw new Error('Expected valid suite');
console.log(api.compileSuite(res.suite).includes('[C1]') ? 'OK' : 'FAIL');`;
    const result = await exec(process.execPath, ['--import', pathToFileURL(hook).href, '--input-type=module', '-e', script]);
    assert.equal(result.stdout.trim(), 'OK');
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('Korean and space workspace paths work across CLI and programmatic API', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flowqa-unicode-'));
  const workspace = join(root, '한글 작업 공간', '검증 프로젝트 01');
  const qa = (...args: string[]) => exec(process.execPath, [bin, ...args, '--workspace', workspace]);
  try {
    await mkdir(workspace, { recursive: true });
    await qa('init');
    assert.match((await qa('validate', 'cases/task-flow.json')).stdout, /3 valid cases/);
    await qa('generate', 'cases/task-flow.json', '--out', 'generated/검증 스크립트.e2e.ts');
    assert.match(await readFile(join(workspace, 'generated', '검증 스크립트.e2e.ts'), 'utf8'), /\[TC-001\]/);
    await qa('agent-handoff', 'cases/task-flow.json', '--target', 'demo', '--out', '전달 묶음');
    assert.match((await qa('agent-review', '전달 묶음', '전달 묶음/agent-result.template.json')).stdout, /unverified: 3/);

    const config = await readConfig(workspace);
    const suite = await readSuite(join(workspace, 'cases', 'task-flow.json'));
    const blockedSuite = { ...suite, cases: suite.cases.map((item) => ({ ...item, questions: ['확인 필요'] })) };
    const { runDir, report } = await runSuite({ workspace, suite: blockedSuite, config, targetName: 'demo' });
    assert.equal(report.status, 'blocked');
    const saved = await readSavedReport(runDir);
    assert.equal(saved.runId, report.runId);
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

test('missing optional mobile and AI packages report clear guidance without raw ERR_MODULE_NOT_FOUND', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flowqa-omit-optional-'));
  try {
    await initWorkspace(dir);
    const hook = join(dir, 'block-optional.mjs');
    await writeFile(hook, `import { registerHooks } from 'node:module';
registerHooks({ resolve(specifier, context, nextResolve) {
  if (/^(?:@e2e-dev\\/mobile(?:\\/|$)|agent-device(?:\\/|$)|ai(?:\\/|$)|@ai-sdk\\/openai-compatible(?:\\/|$))/.test(specifier)) {
    const error = new Error("Cannot find package '" + specifier + "'");
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  }
  return nextResolve(specifier, context);
}});\n`);
    const hookUrl = pathToFileURL(hook).href;

    const doctorEn = await exec(process.execPath, ['--import', hookUrl, bin, 'doctor', '--workspace', dir, '--lang', 'en']);
    assert.match(doctorEn.stdout, /@e2e-dev\/mobile: not installed \(optional; for mobile runs: npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35\)/);
    assert.match(doctorEn.stdout, /ai: not installed \(optional; for act\/assertAgent runs: npm install ai @ai-sdk\/openai-compatible\)/);
    const doctorKo = await exec(process.execPath, ['--import', hookUrl, bin, 'doctor', '--workspace', dir, '--lang', 'ko']);
    assert.match(doctorKo.stdout, /@e2e-dev\/mobile: 미설치 \(선택 항목; 모바일 실행 시: npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35\)/);
    assert.match(doctorKo.stdout, /ai: 미설치 \(선택 항목; act\/assertAgent 실행 시: npm install ai @ai-sdk\/openai-compatible\)/);

    const mobileCaseFile = join(dir, 'cases', 'mobile-optional.json');
    await writeFile(mobileCaseFile, JSON.stringify({
      schemaVersion: 'flow-qa/suite-1', platform: 'mobile', id: 'mob-cli', title: 'Mob CLI',
      requirements: [{ id: 'R1', text: 'Open' }],
      cases: [{ id: 'C1', title: 'Open', requirementIds: ['R1'], preconditions: [], questions: [],
        steps: [{ type: 'launchApp' }, { type: 'assertVisible', locator: { by: 'text', value: 'Home' }, visible: true }] }],
    }));
    await exec(process.execPath, ['--import', hookUrl, bin, 'connect', 'phone', '--platform', 'ios', '--bundle-id', 'com.example.app', '--device', 'iPhone', '--workspace', dir]);
    await assert.rejects(
      exec(process.execPath, ['--import', hookUrl, bin, 'run', 'cases/mobile-optional.json', '--target', 'phone', '--workspace', dir, '--lang', 'en']),
      (error: unknown) => {
        const err = error as { code: number; stdout: string; stderr: string };
        assert.equal(err.code, 1);
        assert.match(err.stdout, /Run result: blocked/);
        assert.match(err.stderr, /npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35/);
        assert.doesNotMatch(err.stderr, /ERR_MODULE_NOT_FOUND/);
        return true;
      },
    );
    await assert.rejects(
      exec(process.execPath, ['--import', hookUrl, bin, 'run', 'cases/mobile-optional.json', '--target', 'phone', '--workspace', dir, '--lang', 'ko']),
      (error: unknown) => {
        const err = error as { code: number; stdout: string; stderr: string };
        assert.equal(err.code, 1);
        assert.match(err.stdout, /실행 결과: blocked/);
        assert.match(err.stderr, /다음 명령으로 설치하세요: npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35/);
        return true;
      },
    );

    const aiCaseFile = join(dir, 'cases', 'ai-optional.json');
    await writeFile(aiCaseFile, JSON.stringify({
      schemaVersion: 'flow-qa/suite-1', id: 'ai-cli', title: 'AI CLI',
      requirements: [{ id: 'R1', text: 'Act' }],
      cases: [{ id: 'C1', title: 'Act', requirementIds: ['R1'], preconditions: [], questions: [],
        steps: [{ type: 'assertAgent', instruction: 'See heading' }] }],
    }));
    await exec(process.execPath, ['--import', hookUrl, bin, 'model', 'agent', '--url', 'http://127.0.0.1:11434/v1', '--model', 'demo-model', '--workspace', dir]);
    await assert.rejects(
      exec(process.execPath, ['--import', hookUrl, bin, 'run', 'cases/ai-optional.json', '--target', 'demo', '--workspace', dir, '--lang', 'en'], { env: { ...process.env, FLOWQA_ALLOW_AGENT_PAGE_DATA: '1' } }),
      (error: unknown) => {
        const err = error as { code: number; stdout: string; stderr: string };
        assert.equal(err.code, 1);
        assert.match(err.stdout, /Run result: blocked/);
        assert.match(err.stdout, /^Shareable report: .*qa-report\.share\.json$/m);
        assert.match(err.stdout, /^Raw result: .*qa-report\.json$/m);
        assert.match(err.stderr, /npm install ai @ai-sdk\/openai-compatible/);
        assert.doesNotMatch(err.stderr, /ERR_MODULE_NOT_FOUND/);
        return true;
      },
    );

    const script = `import { runSuite, renderMarkdown, validateSuite, compileSuite } from ${JSON.stringify(indexUrl)};
const workspace = ${JSON.stringify(dir)};
const mobileSuite = {
  schemaVersion: 'flow-qa/suite-1', platform: 'mobile', id: 'mob', title: 'Mob',
  requirements: [{ id: 'R1', text: 'Open' }],
  cases: [{ id: 'C1', title: 'Open', requirementIds: ['R1'], preconditions: [], questions: [],
    steps: [{ type: 'launchApp' }, { type: 'assertVisible', locator: { by: 'text', value: 'Home' }, visible: true }] }],
};
const mobileConfig = {
  schemaVersion: 'flow-qa/config-1',
  targets: { phone: { kind: 'mobile', platform: 'ios', bundleId: 'com.example.app', device: 'iPhone', description: '' } },
  timeoutMs: 5000, retries: 0,
};
const mobileResult = await runSuite({ workspace, suite: mobileSuite, config: mobileConfig, targetName: 'phone' });
const agentSuite = {
  schemaVersion: 'flow-qa/suite-1', id: 'ai-suite', title: 'AI',
  requirements: [{ id: 'R1', text: 'Act' }],
  cases: [{ id: 'C1', title: 'Act', requirementIds: ['R1'], preconditions: [], questions: [],
    steps: [{ type: 'assertAgent', instruction: 'See heading' }] }],
};
const agentConfig = {
  schemaVersion: 'flow-qa/config-1',
  targets: { web: { url: 'http://127.0.0.1:4178', description: '' } },
  agent: { baseURL: 'http://127.0.0.1:11434/v1', model: 'demo-model' },
  timeoutMs: 5000, retries: 0,
};
const agentResult = await runSuite({ workspace, suite: agentSuite, config: agentConfig, targetName: 'web', allowAgentPageData: true });
const webSuite = {
  schemaVersion: 'flow-qa/suite-1', id: 'web-suite', title: 'Web',
  requirements: [{ id: 'R1', text: 'Open' }],
  cases: [{ id: 'C1', title: 'Open', requirementIds: ['R1'], preconditions: [], questions: [],
    steps: [{ type: 'assertUrl', expected: '/' }] }],
};
const validated = validateSuite(webSuite);
if (!validated.ok) throw new Error('Expected valid web suite');
const compiled = compileSuite(validated.suite);
const abort = new AbortController(); abort.abort();
const webResult = await runSuite({ workspace, suite: webSuite, config: agentConfig, targetName: 'web', signal: abort.signal });
console.log(JSON.stringify({
  mobileStatus: mobileResult.report.status,
  mobileReason: mobileResult.report.cases[0]?.reason,
  mobileKo: renderMarkdown(mobileResult.report, 'ko'),
  agentStatus: agentResult.report.status,
  agentReason: agentResult.report.cases[0]?.reason,
  agentKo: renderMarkdown(agentResult.report, 'ko'),
  webStatus: webResult.report.status,
  webCompiled: compiled.includes('@e2e-dev/web'),
}));`;
    const runOutput = await exec(process.execPath, ['--import', hookUrl, '--input-type=module', '-e', script]);
    const summary = JSON.parse(runOutput.stdout) as {
      mobileStatus: string; mobileReason: string; mobileKo: string;
      agentStatus: string; agentReason: string; agentKo: string; webStatus: string; webCompiled: boolean;
    };
    assert.equal(summary.mobileStatus, 'blocked');
    assert.match(summary.mobileReason, /npm install @e2e-dev\/mobile@0\.12\.5 agent-device@0\.21\.35/);
    assert.doesNotMatch(summary.mobileReason, /ERR_MODULE_NOT_FOUND/);
    assert.match(summary.mobileKo, /다음 명령으로 설치하세요: npm install @e2e\\-dev\/mobile@0\\\.12\\\.5 agent\\-device@0\\\.21\\\.35/);
    assert.equal(summary.agentStatus, 'blocked');
    assert.match(summary.agentReason, /npm install ai @ai-sdk\/openai-compatible/);
    assert.doesNotMatch(summary.agentReason, /ERR_MODULE_NOT_FOUND/);
    assert.match(summary.agentKo, /다음 명령으로 설치하세요: npm install ai @ai\\-sdk\/openai\\-compatible/);
    assert.equal(summary.webStatus, 'interrupted');
    assert.equal(summary.webCompiled, true);
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});
