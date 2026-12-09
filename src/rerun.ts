import { isReportSelectionValid } from './case-selection.ts';
import type { QAReport } from './report.ts';
import type { Config, Suite } from './schema.ts';
import { targetFingerprint } from './targets.ts';
import { sha256 } from './workspace.ts';

export interface PreparedRerunSelection {
  caseIds: string[];
  targetName: string;
  targetFingerprint: string;
  targetMatches: boolean;
}

/** Keep CLI and UI reruns tied to the same saved suite, cases, and target. */
export function prepareRerunSelection(previous: QAReport, suite: Suite, settings: Config): PreparedRerunSelection {
  if (sha256(`${JSON.stringify(suite, null, 2)}\n`) !== previous.suiteHash) {
    throw new Error('The saved case file changed since this run. Review it before rerunning.');
  }
  const available = new Set(suite.cases.map((item) => item.id));
  if (previous.cases.some((item) => !item.id.trim() || !available.has(item.id)) ||
    new Set(previous.cases.map((item) => item.id)).size !== previous.cases.length ||
    (!previous.selection && previous.cases.length !== suite.cases.length)) {
    throw new Error('The report cases do not match the saved case file.');
  }
  if (previous.selection && (previous.selection.totalCases !== suite.cases.length ||
    !isReportSelectionValid(previous.cases, previous.selection))) {
    throw new Error('The report selection does not match the saved case file.');
  }
  const failing = new Set(previous.cases.filter((item) => item.status === 'failed' || item.status === 'error').map((item) => item.id));
  const caseIds = suite.cases.filter((item) => failing.has(item.id)).map((item) => item.id);
  const targetName = previous.target.name;
  const expectedFingerprint = targetFingerprint(previous.target);
  const currentTarget = Object.hasOwn(settings.targets, targetName) ? settings.targets[targetName] : undefined;
  return { caseIds, targetName, targetFingerprint: expectedFingerprint,
    targetMatches: Boolean(currentTarget &&
      (suite.platform ?? 'web') === (currentTarget.kind === 'mobile' ? 'mobile' : 'web') &&
      targetFingerprint(currentTarget) === expectedFingerprint) };
}
