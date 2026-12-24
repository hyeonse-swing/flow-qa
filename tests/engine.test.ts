import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { runSuite } from '../src/engine.ts';
import { CaseSelectionError } from '../src/case-selection.ts';
import type { Config, Suite } from '../src/schema.ts';

const config: Config = {
  schemaVersion: 'flow-qa/config-1', targets: { local: { url: 'http://127.0.0.1:1', description: '' } }, timeoutMs: 1_000, retries: 0,
};

function suite(title: string, question = true): Suite {
  return {
    schemaVersion: 'flow-qa/suite-1', id: 'sample', title: 'Sample',
    requirements: [{ id: 'R1', text: 'First requirement' }],
    cases: [{ id: 'C1', title, requirementIds: ['R1'], preconditions: [], questions: question ? ['Which user?'] : [],
      steps: question ? [{ type: 'open', path: '/' }] : [{ type: 'assertUrl', expected: 'http://127.0.0.1:1/' }] }],
  };
}

test('every invocation creates a unique run and never reuses a previous report', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const first = await runSuite({ workspace, suite: suite('question'), config, targetName: 'local' });
  writeFileSync(path.join(first.runDir, 'raw-stale-report.json'), JSON.stringify({ status: 'passed' }));
  const second = await runSuite({ workspace, suite: suite('question'), config, targetName: 'local' });
  assert.notEqual(first.runDir, second.runDir);
  assert.equal(second.report.status, 'blocked');
  assert.equal(second.report.cases[0]?.status, 'blocked');
  assert.equal(second.report.cases[0]?.attempts.length, 0);
  assert.equal(JSON.parse(readFileSync(path.join(second.runDir, 'qa-report.json'), 'utf8')).runId, second.report.runId);
  assert.match(readFileSync(path.join(second.runDir, 'suite.sha256'), 'utf8'), /^[a-f0-9]{64}\n$/);
  assert.ok(readFileSync(path.join(second.runDir, 'qa-report.md'), 'utf8').includes('blocked'));
  assert.equal(readFileSync(path.join(workspace, '.flowqa', 'runs', '.gitignore'), 'utf8'), '*\n');
});

test('missing configured model blocks only agent cases while preparing deterministic execution', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const mixed: Suite = {
    ...suite('normal'),
    cases: [
      { id: 'C1', title: 'normal', requirementIds: ['R1'], preconditions: [], questions: [], steps: [{ type: 'assertUrl', expected: 'http://127.0.0.1:1/' }] },
      { id: 'C2', title: 'agent', requirementIds: ['R1'], preconditions: [], questions: [], steps: [{ type: 'assertAgent', instruction: 'See heading' }] },
    ],
  };
  const abort = new AbortController();
  abort.abort();
  const result = await runSuite({ workspace, suite: mixed, config, targetName: 'local', signal: abort.signal });
  assert.equal(result.report.status, 'interrupted');
  assert.equal(result.report.cases[0]?.status, 'error');
  assert.equal(result.report.cases[1]?.status, 'blocked');
  const generated = readFileSync(path.join(result.runDir, 'suite.e2e.ts'), 'utf8');
  assert.match(generated, /test\.skip\("\[C2\] agent"/);
  assert.match(generated, /test\("\[C1\] normal"/);
});

test('direct runSuite reports an oversized title before generating an engine test', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const result = await runSuite({ workspace, suite: suite('주'.repeat(180), false), config, targetName: 'local' });
  assert.equal(result.report.status, 'error');
  assert.equal(result.report.cases[0]?.status, 'error');
  assert.match(result.report.errors.join(' '), /512 UTF-8 bytes after NFC normalization/);
  assert.match(readFileSync(path.join(result.runDir, 'qa-report.json'), 'utf8'), /Shorten the case title or ID/);
  assert.equal(existsSync(path.join(result.runDir, 'suite.e2e.ts')), false);
});

test('direct runSuite rejects a stale source before launching e2e and still writes the report', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  writeFileSync(path.join(workspace, 'flow.md'), 'changed');
  const stale: Suite = { ...suite('question'), source: { file: 'flow.md', sha256: '0'.repeat(64) } };
  const result = await runSuite({ workspace, suite: stale, config, targetName: 'local' });
  assert.equal(result.report.status, 'error');
  assert.match(result.report.errors.join(' '), /STALE_SUITE/);
  assert.ok(readFileSync(path.join(result.runDir, 'qa-report.json'), 'utf8').includes('STALE_SUITE'));
});

test('rerun ancestry is written even when the selected execution ends in an error', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const parentRunId = '0192f3a0-0000-7000-8000-000000000002';
  const abort = new AbortController(); abort.abort();
  const result = await runSuite({ workspace, suite: suite('question'), config, targetName: 'local',
    parentRunId, signal: abort.signal });
  assert.equal(result.report.parentRunId, parentRunId);
  assert.equal(result.report.status, 'interrupted');
  assert.equal(JSON.parse(readFileSync(path.join(result.runDir, 'qa-report.json'), 'utf8')).parentRunId, parentRunId);
  assert.match(readFileSync(path.join(result.runDir, 'qa-report.md'), 'utf8'), /Prepared from run/);
});

function nativeSuite(): Suite {
  return { ...suite('native'), platform: 'mobile', cases: [{ id: 'C1', title: 'native', requirementIds: ['R1'],
    preconditions: [], questions: [], steps: [{ type: 'assertVisible', locator: { by: 'text', value: 'Ready' }, visible: true }] }] };
}

const nativeConfig: Config = { ...config, targets: { phone: { kind: 'mobile', platform: 'android', bundleId: 'com.example.app', device: 'R58N123', description: '' } } };

test('run compilation selects the Android Settings foreground launch for its configured target', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const abort = new AbortController();
  abort.abort();
  const settingsConfig: Config = { ...nativeConfig, targets: { phone: {
    kind: 'mobile', platform: 'android', bundleId: 'com.android.settings', device: 'emulator-5580', description: '',
  } } };
  const result = await runSuite({ workspace, suite: nativeSuite(), config: settingsConfig, targetName: 'phone', signal: abort.signal });
  assert.equal(result.report.status, 'interrupted');
  const source = readFileSync(path.join(result.runDir, 'suite.e2e.ts'), 'utf8');
  assert.match(source, /await device\.home\(\);\n  await device\.openApp\("com\.android\.settings"\);/);
  assert.match(source, /await device\.foregroundApp\(\)/);
  assert.doesNotMatch(source, /await app\.open\(\)/);
});

test('suite and target platform mismatch blocks before subprocess with zero attempts', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const result = await runSuite({ workspace, suite: nativeSuite(), config, targetName: 'local' });
  assert.equal(result.report.status, 'blocked');
  assert.equal(result.report.cases[0]?.status, 'blocked');
  assert.equal(result.report.cases[0]?.attempts.length, 0);
  assert.match(result.report.cases[0]?.reason ?? '', /suite platform does not match/);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
});

test('missing or unavailable native device blocks before subprocess with zero attempts', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const missing = { ...nativeConfig, targets: { phone: { kind: 'mobile', platform: 'android', bundleId: 'com.example.app', description: '' } } } as unknown as Config;
  const first = await runSuite({ workspace, suite: nativeSuite(), config: missing, targetName: 'phone' });
  assert.equal(first.report.status, 'blocked');
  assert.equal(first.report.cases[0]?.attempts.length, 0);
  assert.match(first.report.cases[0]?.reason ?? '', /explicit device/);
  const second = await runSuite({ workspace, suite: nativeSuite(), config: nativeConfig, targetName: 'phone', listMobileDevices: async () => [] });
  assert.equal(second.report.status, 'blocked');
  assert.equal(second.report.cases[0]?.attempts.length, 0);
  assert.deepEqual(second.report.target, { name: 'phone', kind: 'mobile', platform: 'android', bundleId: 'com.example.app', device: 'R58N123' });
  assert.equal(existsSync(path.join(second.runDir, 'e2e.stdout.log')), false);
});

test('native config binds mobile engine and agent tools to the ready physical device without launching', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const abort = new AbortController();
  const suiteWithAgent: Suite = { ...nativeSuite(), cases: [{ ...nativeSuite().cases[0]!, steps: [{ type: 'assertAgent', instruction: 'Ready' }] }] };
  const withAgent: Config = { ...nativeConfig, agent: { baseURL: 'https://model.example/v1', model: 'test-model' } };
  const inventory = async () => {
    abort.abort();
    return [{ platform: 'android', id: 'android:R58N123', name: 'Pixel 9', identifiers: { serial: 'R58N123' }, booted: true }];
  };
  const blocked = await runSuite({ workspace, suite: suiteWithAgent, config: withAgent, targetName: 'phone', allowAgentPageData: false,
    listMobileDevices: async () => { throw new Error('Blocked case should not inventory devices'); } });
  assert.equal(blocked.report.status, 'blocked');
  assert.match(blocked.report.cases[0]?.reason ?? '', /require permission to send test page data/);
  const result = await runSuite({ workspace, suite: suiteWithAgent, config: withAgent, targetName: 'phone', signal: abort.signal, listMobileDevices: inventory, allowAgentPageData: true });
  assert.equal(result.report.status, 'interrupted');
  assert.equal(result.report.cases[0]?.attempts.length, 0);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
  const source = readFileSync(path.join(result.runDir, 'e2e.config.ts'), 'utf8');
  assert.match(source, /import \{ mobile \} from/);
  assert.match(source, /import \{ mobileTools \} from/);
  assert.match(source, /engine: withoutLocalScreenshots\(engine\)/);
  assert.match(source, /tools: mobileTools\(engine\)/);
  assert.match(source, /device: "Pixel 9"/);
  assert.match(source, /bundleId: "com\.example\.app"/);
  assert.match(source, new RegExp(`session: "${result.report.runId}"`));
  assert.doesNotMatch(source, /@e2e-dev\/web|web\(\)|url:/);

  const typed = `import type { E2EConfig } from 'e2e';\n${source
    .replaceAll(import.meta.resolve('@e2e-dev/mobile/tools'), '@e2e-dev/mobile/tools')
    .replaceAll(import.meta.resolve('@e2e-dev/mobile'), '@e2e-dev/mobile')
    .replaceAll(import.meta.resolve('@ai-sdk/openai-compatible'), '@ai-sdk/openai-compatible')
    .replaceAll(import.meta.resolve('../src/evidence-policy.ts'), '../src/evidence-policy.js')
    .replace(/};\s*$/, '} satisfies E2EConfig;')}`;
  const fileName = path.resolve('tests/.generated-mobile-config.ts');
  const compilerOptions: ts.CompilerOptions = { module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext,
    target: ts.ScriptTarget.ES2023, strict: true, skipLibCheck: true, noEmit: true, types: ['node'] };
  const host = ts.createCompilerHost(compilerOptions);
  const original = host.getSourceFile.bind(host);
  host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) => path.resolve(name) === fileName
    ? ts.createSourceFile(name, typed, languageVersion, true)
    : original(name, languageVersion, onError, shouldCreateNewSourceFile);
  const program = ts.createProgram([fileName], compilerOptions, host);
  assert.deepEqual(ts.getPreEmitDiagnostics(program).map((diagnostic) => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), []);
});

test('missing simulator app blocks before native execution and reports installation recovery', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const udid = '01234567-89AB-CDEF-0123-456789ABCDEF';
  const configWithApp: Config = { ...nativeConfig, targets: {
    phone: { kind: 'mobile', platform: 'ios', bundleId: 'com.example.missing', device: udid, description: '' },
  } };
  let checks = 0;
  const options = {
    workspace, suite: nativeSuite(), config: configWithApp, targetName: 'phone',
    listMobileDevices: async () => [{ platform: 'ios', id: udid, name: 'QA iPhone', booted: true }],
    checkMobileApp: async () => { checks++; return 'missing' as const; },
  };
  const result = await runSuite(options);
  assert.equal(checks, 1);
  assert.equal(result.report.status, 'blocked');
  assert.deepEqual(result.report.cases.map(({ status, attempts }) => [status, attempts.length]), [['blocked', 0]]);
  assert.match(result.report.cases[0]?.reason ?? '', /com\.example\.missing.*not installed.*Install it/);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
  assert.equal(existsSync(path.join(result.runDir, 'raw')), false);
  assert.deepEqual(JSON.parse(readFileSync(path.join(result.runDir, 'qa-report.json'), 'utf8')).target,
    { name: 'phone', kind: 'mobile', platform: 'ios', bundleId: 'com.example.missing', device: udid });
});

function selectiveSuite(): Suite {
  return { ...suite('selected'), requirements: [{ id: 'R1', text: 'Runnable' }, { id: 'R2', text: 'Unresolved' }, { id: 'R3', text: 'Agent' }],
    cases: [
      { id: 'C1', title: 'selected', requirementIds: ['R1'], preconditions: [], questions: [], steps: [{ type: 'assertUrl', expected: '/selected-only' }] },
      { id: 'C2', title: 'unselected question', requirementIds: ['R2'], preconditions: [], questions: ['Who?'], steps: [{ type: 'open', path: '/excluded-question' }] },
      { id: 'C3', title: 'unselected agent', requirementIds: ['R3'], preconditions: [], questions: [], steps: [{ type: 'assertAgent', instruction: 'excluded-agent-sentinel' }] },
    ] };
}

test('invalid selected IDs fail before creating any run directory', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  for (const caseIds of [[], ['C1', 'C1'], ['missing']]) {
    await assert.rejects(runSuite({ workspace, suite: selectiveSuite(), config, targetName: 'local', caseIds }), CaseSelectionError);
  }
  assert.equal(existsSync(path.join(workspace, '.flowqa')), false);
});

test('an invalid complete suite still creates an error report for an ordinary full run', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const invalid = { ...selectiveSuite(), cases: [] } as unknown as Suite;
  const result = await runSuite({ workspace, suite: invalid, config, targetName: 'local' });
  assert.equal(result.report.status, 'error');
  assert.equal(result.report.selection, undefined);
  assert.ok(existsSync(path.join(result.runDir, 'qa-report.json')));
});

test('selected blocked case emits only its own result without launching e2e and retains full source snapshot', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const original = selectiveSuite();
  const snapshot = `${JSON.stringify(original, null, 2)}\n`;
  const result = await runSuite({ workspace, suite: original, config, targetName: 'local', caseIds: ['C2'] });
  assert.equal(result.report.status, 'blocked');
  assert.deepEqual(result.report.selection, { caseIds: ['C2'], totalCases: 3 });
  assert.deepEqual(result.report.cases.map((item) => [item.id, item.status]), [['C2', 'blocked']]);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
  assert.equal(readFileSync(path.join(result.runDir, 'suite.json'), 'utf8'), snapshot);
  assert.equal(readFileSync(path.join(result.runDir, 'suite.sha256'), 'utf8'), `${createHash('sha256').update(snapshot).digest('hex')}\n`);
  const generated = readFileSync(path.join(result.runDir, 'suite.e2e.ts'), 'utf8');
  assert.match(generated, /test\.skip\("\[C2\] unselected question"/);
  assert.doesNotMatch(generated, /\[C1\]|\[C3\]|selected-only|excluded-agent-sentinel/);
  assert.match(readFileSync(path.join(result.runDir, 'qa-report.md'), 'utf8'), /Selected 1 \/ 3 cases; full suite not evaluated/);
  assert.deepEqual(JSON.parse(readFileSync(path.join(result.runDir, 'qa-report.json'), 'utf8')).selection, result.report.selection);
  assert.equal(JSON.stringify(original), JSON.stringify(selectiveSuite()));

  const agentBlocked = await runSuite({ workspace, suite: original, config, targetName: 'local', caseIds: ['C3'] });
  assert.equal(agentBlocked.report.status, 'blocked');
  assert.deepEqual(agentBlocked.report.cases.map((item) => [item.id, item.status]), [['C3', 'blocked']]);
  assert.match(agentBlocked.report.cases[0]?.reason ?? '', /agent model/);
  assert.equal(existsSync(path.join(agentBlocked.runDir, 'e2e.stdout.log')), false);
});

test('pre-aborted selected run compiles only selected steps and reports only selected error', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  const abort = new AbortController();
  abort.abort();
  const result = await runSuite({ workspace, suite: selectiveSuite(), config, targetName: 'local', caseIds: ['C1'], signal: abort.signal });
  assert.equal(result.report.status, 'interrupted');
  assert.deepEqual(result.report.cases.map((item) => [item.id, item.status]), [['C1', 'error']]);
  assert.deepEqual(result.report.selection, { caseIds: ['C1'], totalCases: 3 });
  const generated = readFileSync(path.join(result.runDir, 'suite.e2e.ts'), 'utf8');
  assert.match(generated, /selected-only/);
  assert.doesNotMatch(generated, /\[C2\]|\[C3\]|excluded-question|excluded-agent-sentinel/);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
});

test('source verification still checks the original full suite before a selected run', async () => {
  const workspace = mkdtempSync(path.join(os.tmpdir(), 'flow-qa-engine-'));
  writeFileSync(path.join(workspace, 'flow.md'), 'changed');
  const stale: Suite = { ...selectiveSuite(), source: { file: 'flow.md', sha256: '0'.repeat(64) } };
  const result = await runSuite({ workspace, suite: stale, config, targetName: 'local', caseIds: ['C1'] });
  assert.equal(result.report.status, 'error');
  assert.deepEqual(result.report.cases.map((item) => item.id), ['C1']);
  assert.deepEqual(result.report.selection, { caseIds: ['C1'], totalCases: 3 });
  assert.match(result.report.errors.join(' '), /STALE_SUITE/);
  assert.equal(existsSync(path.join(result.runDir, 'suite.e2e.ts')), false);
  assert.equal(existsSync(path.join(result.runDir, 'e2e.stdout.log')), false);
});
