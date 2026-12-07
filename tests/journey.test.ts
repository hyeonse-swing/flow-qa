import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { RunSuiteOptions, RunSuiteResult } from '../src/engine.ts';
import { runJourney } from '../src/journey.ts';
import { readJourneyMedia } from '../src/journey-media.ts';
import { configSchema } from '../src/schema.ts';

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
