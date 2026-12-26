import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type { RunSuiteOptions, RunSuiteResult } from '../src/engine.ts';
import { runJourney } from '../src/journey.ts';
import { readJourneyMedia } from '../src/journey-media.ts';
import { failureReport } from '../src/report.ts';
import { configSchema } from '../src/schema.ts';
import { readSuite, sha256 } from '../src/workspace.ts';

const exec = promisify(execFile);
const bin = fileURLToPath(new URL('../bin/flow-qa.mjs', import.meta.url));

const config = configSchema.parse({
  schemaVersion: 'flow-qa/config-1',
  retries: 2,
  targets: {
    admin: { url: 'https://admin.example.test' },
    app: { kind: 'mobile', platform: 'ios', bundleId: 'com.example.app', device: 'Test simulator' },
    web: { url: 'https://web.example.test' },
  },
});
const check = { type: 'assertText', locator: { by: 'testId', value: 'result' }, expected: 'Approved {{id}}' };
const input = {
  schemaVersion: 'flow-qa/journey-1', id: 'benefit-check', title: 'Benefit handoff',
  values: { id: 'ORDER-9' },
  case: { id: 'TC-42', title: 'Use the benefit', phases: [
    { target: 'admin', title: 'Issue in admin', platform: 'web', steps: [{ type: 'open', path: '/orders/{{id}}' }, check] },
    { target: 'app', title: 'Accept in app', platform: 'mobile', assertionTimeoutMs: 8_000,
      steps: [{ type: 'launchApp' }, check] },
    { target: 'web', title: 'Check in web', platform: 'web', steps: [check] },
  ] },
};

function simulatedRun(options: RunSuiteOptions, failed = false): RunSuiteResult {
  const testCase = options.suite.cases[0]!;
  const status = failed ? 'failed' : 'passed';
  const error = { code: 'ASSERTION_FAILED', message: 'The approval did not appear.' };
  return { runDir: options.workspace, report: {
    schemaVersion: 'flow-qa/report-1', runId: 'run', suiteId: options.suite.id, suiteHash: 'hash',
    target: { name: options.targetName, url: '' }, status, startedAt: '', finishedAt: '', errors: [],
    cases: [{ id: testCase.id, title: testCase.title, status, expected: [], attempts: [{
      index: 0, status, startedAt: '', durationMs: 100, secondaryErrors: [], artifacts: [],
      steps: testCase.steps.map((step, index) => ({
        api: step.type, label: step.type, sourceStepIndex: index, status: failed && index === 1 ? 'failed' : 'passed',
        ...(failed && index === 1 ? { error } : {}),
      })),
      ...(failed ? { error } : {}),
    }] }],
  } };
}

test('a journey reuses its data across ordered targets and stops at the first failed phase', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-test-'));
  const calls: RunSuiteOptions[] = [];
  try {
    const { runDir, report } = await runJourney(input, {
      workspace, config, out: 'result', locale: 'en', record: false, signal: new AbortController().signal,
    }, async options => {
      calls.push(options);
      return simulatedRun(options, options.targetName === 'app');
    });
    assert.deepEqual(calls.map(call => call.targetName), ['admin', 'app']);
    assert.ok(calls.every(call => call.config.retries === 0));
    assert.deepEqual(calls[0]?.suite.cases[0]?.steps[0], { type: 'open', path: '/orders/ORDER-9' });
    assert.equal(calls[1]?.assertionTimeoutMs, 8_000);
    assert.equal((calls[1]?.suite.cases[0]?.steps[1] as { expected: string }).expected, 'Approved ORDER-9');
    assert.equal(report.status, 'failed');
    assert.deepEqual(report.phases.map(phase => phase.status), ['passed', 'failed', 'not-run']);
    assert.equal(report.phases[1]?.steps[1]?.status, 'failed');
    assert.match(await readFile(join(runDir, 'qa-report.md'), 'utf8'), /Accept in app · app — failed[\s\S]*Step 2 · assertText — failed/);
    const saved = await readFile(join(runDir, 'suite.json'));
    assert.equal(report.suiteHash, createHash('sha256').update(saved).digest('hex'));
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('a target mismatch is detected before any phase runs', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-test-'));
  const invalid = structuredClone(input);
  invalid.case.phases[2]!.target = 'app';
  try {
    await assert.rejects(runJourney(invalid, {
      workspace, config, locale: 'en', record: false, signal: new AbortController().signal,
    }, async () => { throw new Error('Started a phase before validating all targets'); }), /Platform mismatch in phase 3/);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('the portable report embeds only local video bytes that match the attempt digest', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'flowqa-journey-video-'));
  try {
    const body = Buffer.from('local video fixture');
    const sha256 = createHash('sha256').update(body).digest('hex');
    await mkdir(join(directory, 'raw', 'results'), { recursive: true });
    await writeFile(join(directory, 'raw', 'results', 'phase.webm'), body);
    await writeFile(join(directory, 'raw', 'report.json'), JSON.stringify({
      run: { results: [{ attempts: [{ index: 0, startedAt: '2026-01-01T00:00:00.000Z',
        steps: [{ startedAt: '2026-01-01T00:00:00.500Z' }],
        artifacts: [
          { kind: 'video', path: '../outside.webm', size: body.length, sha256 },
          { kind: 'video', path: 'phase.webm', size: body.length, sha256: 'a'.repeat(64) },
          { kind: 'video', path: 'phase.webm', size: body.length, sha256, startedAt: '2026-01-01T00:00:00.100Z' },
        ],
      }] }] },
    }));
    const result = await readJourneyMedia(directory, 0, { bytes: body.length, clips: 1 });
    assert.deepEqual(result.stepTimes, [500]);
    assert.deepEqual(result.clips, [{ mediaType: 'video/webm', sha256, startMs: 100, data: body.toString('base64') }]);
    assert.equal(result.warnings.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('a missing or unregistered target stops before any phase runs or creates output', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-missing-'));
  try {
    for (const missingTarget of ['unregistered', 'toString']) {
      const invalid = structuredClone(input);
      invalid.case.phases[1]!.target = missingTarget;
      let ran = false;
      await assert.rejects(runJourney(invalid, {
        workspace, config, out: `out-${missingTarget}`, locale: 'en', record: false, signal: new AbortController().signal,
      }, async () => { ran = true; throw new Error('must not run'); }), new RegExp(`Unknown target in phase 2: ${missingTarget}`));
      assert.equal(ran, false);
      await assert.rejects(stat(join(workspace, `out-${missingTarget}`)), { code: 'ENOENT' });
    }
    await exec(process.execPath, [bin, 'init', '--workspace', workspace]);
    const cliJourney = structuredClone(input);
    cliJourney.case.phases[0]!.target = 'demo';
    cliJourney.case.phases[1]!.target = 'ghost-app';
    cliJourney.case.phases[1]!.platform = 'web';
    cliJourney.case.phases[1]!.steps = [{ type: 'open', path: '/' }, check];
    await writeFile(join(workspace, 'cases/missing-target-journey.json'), JSON.stringify(cliJourney));
    await assert.rejects(exec(process.execPath, [bin, 'journey', 'cases/missing-target-journey.json', '--out', 'cli-out', '--workspace', workspace]), (error: unknown) => {
      const result = error as { code: number; stderr: string };
      assert.equal(result.code, 2);
      assert.match(result.stderr, /Unknown target in phase 2: ghost-app/);
      return true;
    });
    await assert.rejects(stat(join(workspace, 'cli-out')), { code: 'ENOENT' });
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('a timeout in the middle segment stops remaining phases and saves a valid report', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-timeout-'));
  try {
    // 1) Step/attempt timeout in phase 2 with a 3rd unrun step in phase 2 and unrun phase 3.
    const multiStep = structuredClone(input);
    multiStep.case.phases[1]!.steps = [
      { type: 'launchApp' },
      check,
      { type: 'assertText', locator: { by: 'testId', value: 'done' }, expected: 'Done' },
    ];
    const calls: string[] = [];
    const { runDir, report } = await runJourney(multiStep, {
      workspace, config, out: 'step-timeout', locale: 'en', record: false, signal: new AbortController().signal,
    }, async options => {
      calls.push(options.targetName);
      if (options.targetName !== 'app') return simulatedRun(options, false);
      const testCase = options.suite.cases[0]!;
      const timeoutError = { code: 'TIMEOUT', message: 'Assertion timed out after 8000ms.' };
      return { runDir: options.workspace, report: {
        schemaVersion: 'flow-qa/report-1', runId: 'run', suiteId: options.suite.id, suiteHash: 'hash',
        target: { name: options.targetName, kind: 'mobile', platform: 'ios', bundleId: 'com.example.app', device: 'Test simulator' },
        status: 'failed', startedAt: '', finishedAt: '', errors: [],
        cases: [{ id: testCase.id, title: testCase.title, status: 'failed', expected: [], attempts: [{
          index: 0, status: 'timed-out', startedAt: '', durationMs: 8000, secondaryErrors: [], artifacts: [],
          steps: [
            { api: 'launchApp', label: 'launchApp', sourceStepIndex: 0, status: 'passed' },
            { api: 'assertText', label: 'assertText', sourceStepIndex: 1, status: 'timed-out', error: timeoutError },
          ],
        }] }],
      } };
    });
    assert.deepEqual(calls, ['admin', 'app']);
    assert.equal(report.status, 'failed');
    assert.equal(report.phases[0]?.status, 'passed');
    assert.equal(report.phases[1]?.status, 'failed');
    assert.equal(report.phases[1]?.error, 'Assertion timed out after 8000ms.');
    assert.deepEqual(report.phases[1]?.steps.map(s => s.status), ['passed', 'timed-out', 'not-run']);
    assert.equal(report.phases[2]?.status, 'not-run');
    assert.deepEqual(report.phases[2]?.steps.map(s => s.status), ['not-run']);
    assert.ok(Date.parse(report.finishedAt) >= Date.parse(report.startedAt));
    assert.match(await readFile(join(runDir, 'qa-report.md'), 'utf8'), /Step 2 · assertText — timed-out · Assertion timed out after 8000ms\./);
    assert.deepEqual(JSON.parse(await readFile(join(runDir, 'qa-report.json'), 'utf8')), report);

    // 2) Overall engine timeout in phase 2 with --record keeps phase 1 clip and marks phase 2 error + warning.
    const recordedCalls: string[] = [];
    const clipBody = Buffer.from('phase-1-webm');
    const clipHash = createHash('sha256').update(clipBody).digest('hex');
    const { runDir: recordedRunDir, report: engineTimeoutReport } = await runJourney(input, {
      workspace, config, out: 'engine-timeout', locale: 'en', record: true, signal: new AbortController().signal,
    }, async options => {
      recordedCalls.push(options.targetName);
      if (options.targetName === 'admin') {
        const phaseDir = join(options.workspace, 'phase-0');
        await mkdir(join(phaseDir, 'raw', 'results'), { recursive: true });
        await writeFile(join(phaseDir, 'raw', 'results', 'clip.webm'), clipBody);
        await writeFile(join(phaseDir, 'raw', 'report.json'), JSON.stringify({
          run: { results: [{ attempts: [{ index: 0, startedAt: '2026-01-01T00:00:00.000Z',
            steps: [{ startedAt: '2026-01-01T00:00:00.100Z' }, { startedAt: '2026-01-01T00:00:00.200Z' }],
            artifacts: [{ kind: 'video', path: 'clip.webm', size: clipBody.length, sha256: clipHash, startedAt: '2026-01-01T00:00:00.000Z' }],
          }] }] },
        }));
        return { ...simulatedRun(options, false), runDir: phaseDir };
      }
      return { runDir: options.workspace, report: failureReport({
        suite: options.suite, runId: randomUUID(), suiteHash: 'hash',
        target: { name: options.targetName, kind: 'mobile', platform: 'ios', bundleId: 'com.example.app', device: 'Test simulator' },
        startedAt: '', finishedAt: '', blockedReasons: new Map(),
      }, 'error', 'The e2e run exceeded its overall time limit. No raw report was found for this run.') };
    });
    assert.deepEqual(recordedCalls, ['admin', 'app']);
    assert.equal(engineTimeoutReport.status, 'error');
    assert.equal(engineTimeoutReport.phases[0]?.clips.length, 1);
    const privateReport = await readFile(join(recordedRunDir, 'qa-report.json'), 'utf8');
    const shared = await readFile(join(recordedRunDir, 'qa-report.share.json'), 'utf8');
    assert.ok(privateReport.includes(clipBody.toString('base64')));
    assert.ok(!shared.includes(clipBody.toString('base64')));
    assert.doesNotMatch(shared, /clip|warning|title|ORDER-9/);
    assert.deepEqual(JSON.parse(shared).phases.map((phase: { status: string }) => phase.status), engineTimeoutReport.phases.map(phase => phase.status));
    assert.equal(engineTimeoutReport.phases[1]?.status, 'error');
    assert.match(engineTimeoutReport.phases[1]?.error ?? '', /exceeded its overall time limit/);
    assert.match(engineTimeoutReport.phases[1]?.warnings[0] ?? '', /did not start a recording/);
    assert.equal(engineTimeoutReport.phases[2]?.status, 'not-run');
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('shared values stay isolated across cases and runs without leaking or recursive expansion', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-values-'));
  try {
    const journeyA = {
      schemaVersion: 'flow-qa/journey-1', id: 'journey-a', title: 'Journey A',
      values: { id: 'ORDER-A', onlyA: '{{id}}-literal' },
      case: { id: 'TC-A', title: 'Case A', phases: [
        { target: 'admin', title: 'Admin A', platform: 'web', steps: [{ type: 'open', path: '/a/{{id}}' }, { type: 'assertText', locator: { by: 'testId', value: 'v' }, expected: '{{onlyA}}' }] },
        { target: 'web', title: 'Web A', platform: 'web', steps: [{ type: 'assertText', locator: { by: 'testId', value: 'v' }, expected: '{{id}}' }] },
      ] },
    };
    const journeyB = {
      schemaVersion: 'flow-qa/journey-1', id: 'journey-b', title: 'Journey B',
      values: { id: 'ORDER-B' },
      case: { id: 'TC-B', title: 'Case B', phases: [
        { target: 'admin', title: 'Admin B', platform: 'web', steps: [{ type: 'open', path: '/b/{{id}}' }, { type: 'assertText', locator: { by: 'testId', value: 'v' }, expected: '{{id}}' }] },
        { target: 'web', title: 'Web B', platform: 'web', steps: [{ type: 'assertText', locator: { by: 'testId', value: 'v' }, expected: '{{id}}' }] },
      ] },
    };
    const snapshotA = JSON.stringify(journeyA);
    const snapshotB = JSON.stringify(journeyB);
    const seen = new Map<string, string[]>();
    await Promise.all([
      runJourney(journeyA, { workspace, config, out: 'out-a', locale: 'en', record: false, signal: new AbortController().signal }, async options => {
        const list = seen.get(options.suite.id) ?? [];
        list.push(JSON.stringify(options.suite.cases[0]!.steps));
        seen.set(options.suite.id, list);
        return simulatedRun(options, false);
      }),
      runJourney(journeyB, { workspace, config, out: 'out-b', locale: 'en', record: false, signal: new AbortController().signal }, async options => {
        const list = seen.get(options.suite.id) ?? [];
        list.push(JSON.stringify(options.suite.cases[0]!.steps));
        seen.set(options.suite.id, list);
        return simulatedRun(options, false);
      }),
    ]);
    assert.equal(JSON.stringify(journeyA), snapshotA);
    assert.equal(JSON.stringify(journeyB), snapshotB);
    assert.match(seen.get('journey-a')!.join(' '), /\/a\/ORDER-A/);
    assert.match(seen.get('journey-a')!.join(' '), /\{\{id\}\}-literal/);
    assert.doesNotMatch(seen.get('journey-a')!.join(' '), /ORDER-B/);
    assert.match(seen.get('journey-b')!.join(' '), /\/b\/ORDER-B/);
    assert.doesNotMatch(seen.get('journey-b')!.join(' '), /ORDER-A|literal/);

    // A later journey referencing a value only defined in Journey A must fail before any phase runs.
    const leakingAttempt = structuredClone(journeyB);
    leakingAttempt.case.phases[0]!.steps[1] = { type: 'assertText', locator: { by: 'testId', value: 'v' }, expected: '{{onlyA}}' };
    let ran = false;
    await assert.rejects(runJourney(leakingAttempt, {
      workspace, config, out: 'out-leak', locale: 'en', record: false, signal: new AbortController().signal,
    }, async () => { ran = true; throw new Error('must not run'); }), /Unknown journey value: onlyA/);
    assert.equal(ran, false);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('journey reports work with CLI report, fail cleanly on rerun/reruns, and do not disrupt regular suite reruns', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flowqa-journey-compat-'));
  const qa = (...args: string[]) => exec(process.execPath, [bin, ...args, '--workspace', workspace, '--lang', 'en']);
  try {
    await qa('init');
    // Save a journey file inside cases/ alongside the regular task-flow suite.
    await writeFile(join(workspace, 'cases/benefit-handoff.json'), JSON.stringify(input, null, 2));
    const { runDir: defaultJourneyDir, report } = await runJourney(input, {
      workspace, config, locale: 'en', record: false, signal: new AbortController().signal,
    }, async options => simulatedRun(options, options.targetName === 'app'));
    const { runDir: customJourneyDir } = await runJourney(input, {
      workspace, config, out: 'benefit-result', locale: 'en', record: false, signal: new AbortController().signal,
    }, async options => simulatedRun(options, false));

    // CLI report displays both default and --out journey reports cleanly.
    const failedReportOutput = (await qa('report', `.flowqa/journeys/${report.runId}`)).stdout;
    assert.match(failedReportOutput, /# QA results/);
    assert.match(failedReportOutput, /app · failed/);
    assert.doesNotMatch(failedReportOutput, /Benefit handoff|Accept in app/);
    assert.match((await qa('report', `.flowqa/journeys/${report.runId}`, '--private')).stdout, /Accept in app · app — failed/);
    const passedReportOutput = (await qa('report', 'benefit-result')).stdout;
    assert.match(passedReportOutput, /Result: passed/);
    assert.ok(defaultJourneyDir.endsWith(report.runId));
    assert.ok(customJourneyDir.endsWith('benefit-result'));

    // Before .flowqa/runs exists, rerun and reruns on a journey report fail cleanly (no raw ENOENT).
    for (const targetDir of [`.flowqa/journeys/${report.runId}`, 'benefit-result']) {
      await assert.rejects(qa('rerun', targetDir), (error: unknown) => {
        const result = error as { code: number; stderr: string };
        assert.equal(result.code, 2);
        assert.match(result.stderr, /Journey runs are not supported by rerun/);
        return true;
      });
      await assert.rejects(qa('reruns', targetDir), (error: unknown) => {
        const result = error as { code: number; stderr: string };
        assert.equal(result.code, 2);
        assert.match(result.stderr, /Journey runs do not support reruns/);
        return true;
      });
    }

    // Create a normal failed run in .flowqa/runs and verify regular rerun --dry-run and reruns work
    // even with cases/benefit-handoff.json and .flowqa/journeys/ present in the same workspace.
    const suite = await readSuite(join(workspace, 'cases/task-flow.json'));
    const normalRunId = randomUUID();
    const normalRunDir = join(workspace, '.flowqa', 'runs', normalRunId);
    await mkdir(normalRunDir, { recursive: true });
    const normalReport = failureReport({
      suite, runId: normalRunId, suiteHash: sha256(`${JSON.stringify(suite, null, 2)}\n`),
      target: { name: 'demo', url: 'http://127.0.0.1:4178' },
      startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), blockedReasons: new Map(),
    }, 'failed', 'Failed case');
    normalReport.cases[0]!.status = 'passed';
    normalReport.cases[1]!.status = 'failed';
    normalReport.cases[2]!.status = 'passed';
    await writeFile(join(normalRunDir, 'qa-report.json'), JSON.stringify(normalReport));
    assert.equal((await qa('rerun', `.flowqa/runs/${normalRunId}`, '--dry-run')).stdout.trim(), 'Target: demo\nCases: TC-002');
    assert.match((await qa('reruns', `.flowqa/runs/${normalRunId}`)).stdout, /No runs were prepared/);

    // Even when .flowqa/runs exists, rerun on a journey report (or copied into .flowqa/runs) gives the clear journey error.
    await assert.rejects(qa('rerun', `.flowqa/journeys/${report.runId}`), /Journey runs are not supported by rerun/);
    const copiedJourneyId = randomUUID();
    const copiedJourneyDir = join(workspace, '.flowqa', 'runs', copiedJourneyId);
    await mkdir(copiedJourneyDir, { recursive: true });
    await writeFile(join(copiedJourneyDir, 'qa-report.json'), await readFile(join(defaultJourneyDir, 'qa-report.json')));
    await assert.rejects(qa('rerun', `.flowqa/runs/${copiedJourneyId}`), /Journey runs are not supported by rerun/);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});
