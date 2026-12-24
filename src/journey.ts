import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { ownedDirectory, runSuite, type RunSuiteResult } from './engine.ts';
import { localized, localizeProductMessage, type Locale } from './i18n.ts';
import { maxJourneyClips, maxJourneyVideoBytes, readJourneyMedia, type JourneyClip } from './journey-media.ts';
import { sharedReport } from './privacy.ts';
import type { QAAttempt, QAStatus } from './report.ts';
import { idSchema, stepSchema, suiteSchema, type Config, type Step } from './schema.ts';
import { targetKind } from './targets.ts';
import { sha256 } from './workspace.ts';

const caption = z.string().trim().min(1).max(160).refine(value => !/[\p{Cc}\p{Cf}]/u.test(value));
const phaseSchema = z.object({
  target: idSchema,
  title: caption,
  platform: z.enum(['web', 'mobile']),
  assertionTimeoutMs: z.number().int().min(100).max(60_000).optional(),
  steps: z.array(stepSchema).min(1).max(100),
}).strict();
const journeySchema = z.object({
  schemaVersion: z.literal('flow-qa/journey-1'),
  id: idSchema,
  title: caption,
  values: z.record(idSchema, z.string().max(2048)).optional(),
  case: z.object({ id: idSchema, title: caption, phases: z.array(phaseSchema).min(2).max(12) }).strict(),
}).strict();
type Journey = z.infer<typeof journeySchema>;

interface JourneyStep {
  number: number;
  type: Step['type'];
  status: string;
  startMs?: number;
  error?: string;
}

interface JourneyPhase {
  target: string;
  title: string;
  platform: 'web' | 'mobile';
  status: QAStatus | 'not-run';
  steps: JourneyStep[];
  clips: JourneyClip[];
  warnings: string[];
  error?: string;
}

export interface JourneyReport {
  schemaVersion: 'flow-qa/journey-report-1';
  runId: string;
  suiteId: string;
  suiteHash: string;
  caseId: string;
  status: QAStatus;
  startedAt: string;
  finishedAt: string;
  recorded: boolean;
  phases: JourneyPhase[];
}

function replaceValues(step: Step, values: Journey['values']): Step {
  const expand = (value: string) => value.replace(/\{\{([A-Za-z0-9][A-Za-z0-9_-]{0,79})\}\}/g, (_match, key: string) => {
    if (!values || !Object.hasOwn(values, key)) throw new Error('Unknown journey value: ' + key);
    return values[key]!;
  });
  if (step.type === 'open') return { ...step, path: expand(step.path) };
  if (step.type === 'assertUrl') return { ...step, expected: expand(step.expected) };
  if (step.type === 'act' || step.type === 'assertAgent') return { ...step, instruction: expand(step.instruction) };
  if ('locator' in step) {
    const locator = step.locator.by === 'role'
      ? { ...step.locator, ...(step.locator.name === undefined ? {} : { name: expand(step.locator.name) }) }
      : { ...step.locator, value: expand(step.locator.value) };
    if (step.type === 'assertText') return { ...step, locator, expected: expand(step.expected) };
    if (step.type === 'fill') return { ...step, locator, value: expand(step.value) };
    return { ...step, locator };
  }
  return step;
}

function recordedSteps(configured: JourneyStep[], attempt?: QAAttempt, times: (number | undefined)[] = []): JourneyStep[] {
  const observed = new Map<number, QAAttempt['steps'][number]>();
  const offsets = new Map<number, number | undefined>();
  attempt?.steps.forEach((result, index) => {
    if (result.sourceStepIndex === undefined) return;
    observed.set(result.sourceStepIndex, result);
    offsets.set(result.sourceStepIndex, times[index]);
  });
  return configured.map((step, index) => {
    const result = observed.get(index);
    if (!result) return step;
    const startMs = offsets.get(index);
    return { ...step, status: result.status, ...(startMs === undefined ? {} : { startMs }),
      ...(result.error ? { error: result.error.message } : {}) };
  });
}

function markdown(report: JourneyReport, journey: Journey, locale: Locale): string {
  const label = (english: string, korean: string) => localized(locale, english, korean);
  const plain = (value: string) => value.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ').replace(/[\\|\x60*_<>[\]]/g, '\\$&');
  const lines = ['# ' + plain(journey.title), '',
    '- ' + label('Case', '케이스') + ': ' + plain(journey.case.id + ' · ' + journey.case.title),
    '- ' + label('Result', '결과') + ': ' + report.status, ''];
  for (const [index, phase] of report.phases.entries()) {
    lines.push('## ' + (index + 1) + '. ' + plain(phase.title) + ' · ' + phase.target + ' — ' + phase.status, '');
    if (phase.error) lines.push('- ' + label('Error', '오류') + ': ' + plain(localizeProductMessage(phase.error, locale)));
    for (const step of phase.steps) {
      lines.push('- ' + label('Step', '단계') + ' ' + step.number + ' · ' + step.type + ' — ' + step.status
        + (step.error ? ' · ' + plain(step.error) : ''));
    }
    for (const warning of phase.warnings) lines.push('- ' + label('Recording', '녹화') + ': ' + plain(warning));
    lines.push('');
  }
  return lines.join('\n');
}

async function journeyRoot(workspace: string): Promise<string> {
  const root = await ownedDirectory(await ownedDirectory(workspace, '.flowqa'), 'journeys');
  try { await writeFile(join(root, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  return root;
}

export async function runJourney(input: unknown, options: {
  workspace: string; config: Config; out?: string; record: boolean; locale: Locale; signal: AbortSignal;
}, runPhase: typeof runSuite = runSuite): Promise<{ runDir: string; report: JourneyReport }> {
  const journey = journeySchema.parse(input);
  // Validate all configured targets and compiled phases before performing the first write in an app.
  const plans = journey.case.phases.map((phase, index) => {
    const target = Object.hasOwn(options.config.targets, phase.target) ? options.config.targets[phase.target] : undefined;
    if (!target) throw new Error('Unknown target in phase ' + (index + 1) + ': ' + phase.target);
    if (targetKind(target) !== phase.platform) throw new Error('Platform mismatch in phase ' + (index + 1) + ': ' + phase.target);
    const suite = suiteSchema.parse({
      schemaVersion: 'flow-qa/suite-1', platform: phase.platform, id: journey.id, title: journey.title,
      requirements: [{ id: 'journey-check', text: phase.title }],
      cases: [{ id: journey.case.id, title: journey.case.title, requirementIds: ['journey-check'],
        steps: phase.steps.map(step => replaceValues(step, journey.values)) }],
    });
    return { ...phase, suite };
  });

  const runId = randomUUID();
  const workspace = await realpath(options.workspace);
  const runDir = options.out !== undefined ? resolve(workspace, options.out) : join(await journeyRoot(workspace), runId);
  await mkdir(runDir, { mode: 0o700 });
  const snapshot = JSON.stringify(journey, null, 2) + '\n';
  await writeFile(join(runDir, 'suite.json'), snapshot, { flag: 'wx', mode: 0o600 });
  const report: JourneyReport = {
    schemaVersion: 'flow-qa/journey-report-1', runId, suiteId: journey.id, suiteHash: sha256(snapshot), caseId: journey.case.id,
    startedAt: new Date().toISOString(), finishedAt: '', status: 'passed', recorded: options.record,
    phases: plans.map(({ target, title, platform, steps }) => ({
      target, title, platform, status: 'not-run', warnings: [], clips: [],
      steps: steps.map((step, index) => ({ number: index + 1, type: step.type, status: 'not-run' })),
    })),
  };
  const scratch = await mkdtemp(join(tmpdir(), 'flowqa-journey-'));
  const budget = { bytes: maxJourneyVideoBytes, clips: maxJourneyClips };
  try {
    for (const [index, plan] of plans.entries()) {
      const phase = report.phases[index]!;
      if (options.signal.aborted) {
        phase.status = report.status = 'interrupted';
        phase.error = 'Interrupted before this phase started.';
        break;
      }
      let result: RunSuiteResult;
      try {
        result = await runPhase({
          workspace: scratch, suite: plan.suite, config: { ...options.config, retries: 0 },
          targetName: plan.target, recordVideo: options.record, signal: options.signal,
          ...(plan.assertionTimeoutMs === undefined ? {} : { assertionTimeoutMs: plan.assertionTimeoutMs }),
        });
      } catch (error) {
        phase.status = report.status = options.signal.aborted ? 'interrupted' : 'error';
        phase.error = (error as Error).message;
        break;
      }
      const test = result.report.cases[0];
      const attempt = test?.attempts.at(-1);
      phase.status = result.report.status;
      const error = attempt?.error?.message || attempt?.steps.find(step => step.error)?.error?.message || test?.reason || result.report.errors[0];
      if (error) phase.error = error;
      const media = options.record && attempt ? await readJourneyMedia(result.runDir, attempt.index, budget) : undefined;
      if (media) {
        phase.clips = media.clips;
        phase.warnings = media.warnings;
      } else if (options.record) {
        phase.warnings.push('The engine did not start a recording for this phase.');
      }
      phase.steps = recordedSteps(phase.steps, attempt, media?.stepTimes);
      if (phase.status !== 'passed') {
        report.status = phase.status;
        break;
      }
    }
    report.finishedAt = new Date().toISOString();
    await writeFile(join(runDir, 'qa-report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(join(runDir, 'qa-report.share.json'), JSON.stringify(sharedReport(report), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    await writeFile(join(runDir, 'qa-report.md'), markdown(report, journey, options.locale), { flag: 'wx', mode: 0o600 });
    return { runDir, report };
  } finally { await rm(scratch, { recursive: true, force: true }); }
}
