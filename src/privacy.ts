import { localized, type Locale } from './i18n.ts';
import type { JourneyReport } from './journey.ts';
import { parseArchivedReportEnvelope, RUN_ID, type QAReport } from './report.ts';
import type { RunComparison } from './run-comparison.ts';

const redacted = '[redacted]';
const publicId = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const authoredStep = /^(open|launchApp|back|swipe|act|click|fill|assertVisible|assertText|assertUrl|assertAgent)$/;
const stepResult = /^(passed|failed|blocked|timed-out|cancelled|interrupted|not-run|skipped)$/;
const runResult = /^(passed|failed|blocked|error|interrupted|not-run)$/;
const dateTime = /^\d{4}-\d{2}-\d{2}T[\d:.]{8,12}(?:Z|[+-]\d{2}:\d{2})$/;

function kept(value: unknown, pattern: RegExp, fallback = redacted): string {
  return typeof value === 'string' && pattern.test(value) ? value : fallback;
}

/** Planning may leave the workspace. Keep functional descriptions and app-relative route shape. */
export function redactPlanningFlow(flow: string): string {
  return flow
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n[ \t]*\1[ \t]*(?=\r?$)|(?![\s\S]))/gm, '[code omitted]')
    .replace(/\bhttps?:\/\/[^\s<>"'`]+/gi, '[URL omitted]')
    .replace(/(^|[\s(`"'])(\/(?!\/)[^\s<>"'`)]*)/gm, (_match, prefix: string, route: string) => {
      const pathname = route.split(/[?#]/, 1)[0]!;
      return prefix + pathname.replace(/\/(?:[0-9]+|[a-z0-9_-]*\d[a-z0-9_-]*|[^/]*%[\da-f]{2}[^/]*)(?=\/|$)/gi, '/:id');
    })
    .replace(/^[^\n]*\b(?:authorization|api[ _-]?key|access[ _-]?token|refresh[ _-]?token|password|secret|cookie|customer[ _-]?id|user[ _-]?id|order[ _-]?id|비밀번호|인증\s*토큰|고객\s*번호|주문\s*번호)["'` \t]*[:=][^\n]*/gim, '[private field omitted]')
    .replace(/\b(?:Bearer|Basic)\s+[a-z\d._~+/=-]{8,}/gi, redacted)
    .replace(/[a-z\d.!#$%&'*+/=?^_`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)+/gi, redacted)
    .replace(/(?<![\p{L}\d])\+?\d(?:[ .()-]*\d){6,14}(?![\p{L}\d])/gu, redacted);
}

/** Build a shareable summary from run facts. Free text, URLs and artifacts stay in the private report. */
export function sharedReport(report: QAReport | JourneyReport) {
  const header = {
    schemaVersion: 'flow-qa/share-1',
    runId: kept(report.runId, RUN_ID), suiteId: kept(report.suiteId, publicId), status: kept(report.status, runResult),
    startedAt: kept(report.startedAt, dateTime, ''), finishedAt: kept(report.finishedAt, dateTime, ''),
  };
  if (report.schemaVersion === 'flow-qa/journey-report-1') {
    return {
      ...header, kind: 'journey', caseId: kept(report.caseId, publicId),
      phases: report.phases.map(phase => ({
        target: kept(phase.target, publicId), platform: kept(phase.platform, /^(web|mobile)$/),
        status: kept(phase.status, runResult),
        steps: phase.steps.map((step, index) => ({
          number: index + 1, type: kept(step.type, authoredStep), status: kept(step.status, stepResult),
        })),
      })),
    } as const;
  }
  return {
    ...header, kind: 'run',
    ...(report.parentRunId ? { parentRunId: kept(report.parentRunId, RUN_ID) } : {}),
    target: kept(report.target.name, publicId),
    ...(report.selection ? { selection: { totalCases: report.selection.totalCases, selectedCases: report.selection.caseIds.length } } : {}),
    cases: report.cases.map(item => ({
      id: kept(item.id, publicId), status: kept(item.status, /^(passed|failed|flaky|blocked|skipped|error)$/),
      attempts: item.attempts.map((attempt, index) => ({
        number: index + 1, status: kept(attempt?.status, stepResult),
        steps: (Array.isArray(attempt?.steps) ? attempt.steps : []).map(step => ({
          status: kept(step?.status, stepResult),
          ...(Number.isSafeInteger(step?.sourceStepIndex) ? { number: step.sourceStepIndex! + 1 } : {}),
        })),
      })),
    })),
  } as const;
}

type SharedReport = ReturnType<typeof sharedReport>;

export function renderSharedReport(report: SharedReport, locale: Locale): string {
  const t = (en: string, ko: string) => localized(locale, en, ko);
  const lines = [`# ${t('QA results', 'QA 결과')}: ${report.suiteId}`, '',
    `- ${t('Run', '실행')}: ${report.runId}`,
    `- ${t('Result', '결과')}: ${report.status}`];
  if (report.kind === 'journey') {
    lines.push(`- ${t('Case', '케이스')}: ${report.caseId}`, '');
    for (const phase of report.phases) {
      lines.push(`- ${phase.target} · ${phase.status}`);
      for (const step of phase.steps) lines.push(`  - ${t('Step', '단계')} ${step.number} · ${step.type} · ${step.status}`);
    }
  } else {
    lines.push(`- ${t('Target', '대상')}: ${report.target}`);
    if (report.selection) lines.push(`- ${t('Selected', '선택')} ${report.selection.selectedCases} / ${report.selection.totalCases}`);
    lines.push('');
    for (const item of report.cases) {
      lines.push(`- ${item.id} · ${item.status}`);
      for (const attempt of item.attempts) lines.push(`  - ${t('Attempt', '시도')} ${attempt.number} · ${attempt.status}`);
    }
  }
  return lines.join('\n') + '\n';
}

export function shareSavedReport(raw: unknown): SharedReport | undefined {
  const normal = parseArchivedReportEnvelope(raw);
  if (normal) return sharedReport(normal);
  if (!raw || typeof raw !== 'object' || !('schemaVersion' in raw) || raw.schemaVersion !== 'flow-qa/journey-report-1') return;
  const journey = raw as JourneyReport;
  if (!Array.isArray(journey.phases) || !RUN_ID.test(journey.runId) ||
      !journey.phases.every(phase => phase && Array.isArray(phase.steps) && phase.steps.every(step => step && typeof step === 'object'))) return;
  return sharedReport(journey);
}

export function sharedComparison(comparison: RunComparison): RunComparison {
  const safeRun = (run: RunComparison['baseline']): RunComparison['baseline'] => ({
    ...run, runId: kept(run.runId, RUN_ID), suiteId: kept(run.suiteId, publicId), suiteHash: '',
    startedAt: kept(run.startedAt, dateTime, ''), finishedAt: kept(run.finishedAt, dateTime, ''),
    target: { name: kept(run.target.name, publicId), url: '' },
    ...(run.selection ? { selection: { ...run.selection, caseIds: run.selection.caseIds.map(id => kept(id, publicId)) } } : {}),
  });
  return {
    ...comparison, baseline: safeRun(comparison.baseline), current: safeRun(comparison.current),
    cases: comparison.cases.map(item => ({
      ...item, id: kept(item.id, publicId),
      baseline: item.baseline && { title: '', status: item.baseline.status, expected: [] },
      current: item.current && { title: '', status: item.current.status, expected: [] },
    })),
  };
}
