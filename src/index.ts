import { constants } from 'node:fs';
import { lstat, open } from 'node:fs/promises';
import path from 'node:path';
import { MAX_SAVED_REPORT_BYTES, parseArchivedReportEnvelope, type QAReport } from './report.ts';
import { configSchema, suiteSchema, type Config, type Suite } from './schema.ts';

export interface ValidationIssue {
  path: string;
  message: string;
}

export type SuiteValidationResult =
  | { ok: true; suite: Suite }
  | { ok: false; issues: ValidationIssue[] };

export type ConfigValidationResult =
  | { ok: true; config: Config }
  | { ok: false; issues: ValidationIssue[] };

/** Parse and return a Flow QA suite (`flow-qa/suite-1`), throwing on validation errors. */
export function parseSuite(input: unknown): Suite {
  return suiteSchema.parse(input);
}

/** Validate an unknown value against the Flow QA suite schema without throwing. */
export function validateSuite(input: unknown): SuiteValidationResult {
  const parsed = suiteSchema.safeParse(input);
  if (parsed.success) return { ok: true, suite: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '$',
      message: issue.message,
    })),
  };
}

/** Parse and return a Flow QA workspace config (`flow-qa/config-1`), throwing on validation errors. */
export function parseConfig(input: unknown): Config {
  return configSchema.parse(input);
}

/** Validate an unknown value against the Flow QA config schema without throwing. */
export function validateConfig(input: unknown): ConfigValidationResult {
  const parsed = configSchema.safeParse(input);
  if (parsed.success) return { ok: true, config: parsed.data };
  return {
    ok: false,
    issues: parsed.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.') || '$',
      message: issue.message,
    })),
  };
}

/** Safely read and validate a saved `qa-report.json` from a run directory (or direct JSON path). */
export async function readSavedReport(runDirOrFile: string): Promise<QAReport> {
  const info = await lstat(runDirOrFile);
  if (info.isSymbolicLink()) throw new Error('Invalid saved report path.');
  const reportFile = info.isDirectory() ? path.join(runDirOrFile, 'qa-report.json') : runDirOrFile;
  const fileInfo = info.isDirectory() ? await lstat(reportFile) : info;
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size > MAX_SAVED_REPORT_BYTES) {
    throw new Error('Invalid saved report file or size.');
  }
  const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;
  const handle = await open(reportFile, constants.O_RDONLY | noFollow);
  let text: string;
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > MAX_SAVED_REPORT_BYTES) {
      throw new Error('Invalid saved report file or size.');
    }
    text = await handle.readFile('utf8');
  } finally {
    await handle.close();
  }
  let raw: unknown;
  try { raw = JSON.parse(text); }
  catch { throw new Error('This is not a valid QA report.'); }
  const report = parseArchivedReportEnvelope(raw);
  if (!report) throw new Error('This is not a valid QA report.');
  return report;
}

export type {
  Case,
  Config,
  Locator,
  ModelConnection,
  PlannerConnection,
  Step,
  Suite,
  Target,
} from './schema.ts';

export {
  CONFIG_FILE,
  MAX_SUITE_BYTES,
  SuiteSizeError,
  initWorkspace,
  readConfig,
  readSuite,
  sha256,
  verifySuiteSource,
  writeConfig,
} from './workspace.ts';

export {
  CaseSelectionError,
  isReportSelectionValid,
  selectCases,
  type RunSelection,
} from './case-selection.ts';

export {
  compileSuite,
  compileSuiteWithStepMap,
  expectedChecks,
  needsAgent,
  type CompiledStepMap,
} from './compiler.ts';

export {
  runSuite,
  type RunSuiteOptions,
  type RunSuiteResult,
} from './engine.ts';

export {
  runJourney,
  type JourneyReport,
} from './journey.ts';

export type {
  CheckMobileApp,
  ListMobileDevices,
  MobileDevice,
  MobileTarget,
} from './mobile-runtime.ts';

export {
  MAX_SAVED_REPORT_BYTES,
  isSavedReport,
  parseArchivedReportEnvelope,
  renderMarkdown,
  renderSavedMarkdown,
  type QAArtifact,
  type QAAttempt,
  type QAAttemptStatus,
  type QACase,
  type QACaseStatus,
  type QAError,
  type QAReport,
  type QAStatus,
} from './report.ts';

export {
  prepareRerunSelection,
  type PreparedRerunSelection,
} from './rerun.ts';

export {
  ComparisonError,
  compareReports,
  comparisonCategories,
  renderComparisonMarkdown,
  type ComparisonCase,
  type ComparisonCaseSnapshot,
  type ComparisonCategory,
  type ComparisonRun,
  type ComparisonWarning,
  type RunComparison,
} from './run-comparison.ts';

export {
  compareCaseSteps,
  type ObservedStepStatus,
  type StepComparison,
  type StepComparisonReason,
} from './step-comparison.ts';

export {
  sameReportTarget,
  targetFingerprint,
  targetKind,
  targetLabel,
  type ReportTarget,
} from './targets.ts';

export {
  PlannerError,
  buildPlanningPrompt,
  planFlow,
  type PlanningPlatform,
} from './planner.ts';

export {
  createAgentHandoff,
  reviewAgentHandoff,
  type AgentHandoffRequest,
  type AgentResult,
} from './agent-handoff.ts';

export type { Locale } from './i18n.ts';
