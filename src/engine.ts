import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { selectCases } from './case-selection.ts';
import { compileSuiteWithStepMap, type CompiledStepMap } from './compiler.ts';
import type { CheckMobileApp, ListMobileDevices } from './mobile-runtime.ts';
import { assertOptionalDependency, OptionalDependencyError, resolveOptionalPackage } from './optional-deps.ts';
import { sharedReport } from './privacy.ts';
import { failureReport, normalizeReport1, renderMarkdown, stoppedReport, type QAReport } from './report.ts';
import { configSchema, suiteSchema, type Config, type Suite, type Target } from './schema.ts';
import { reportTarget, targetKind, type ReportTarget } from './targets.ts';
import { verifySuiteSource } from './workspace.ts';

export interface RunSuiteOptions {
  workspace: string;
  suite: Suite;
  config: Config;
  targetName: string;
  caseIds?: readonly string[];
  /** The verified run used to prepare this exact case selection. */
  parentRunId?: string;
  signal?: AbortSignal;
  /** Keep private screenshots for test data whose visual contents have been reviewed. */
  failureScreenshots?: boolean;
  /** Allow an agent model to receive observations from the selected test surface. */
  allowAgentPageData?: boolean;
  /** @internal Record attempt media for a local journey report. */
  recordVideo?: boolean;
  /** @internal Maximum wait for an assertion during a target handoff. */
  assertionTimeoutMs?: number;
  /** @internal A read-only inventory seam for device-free tests. */
  listMobileDevices?: ListMobileDevices;
  /** @internal A read-only installed-app seam for device-free tests. */
  checkMobileApp?: CheckMobileApp;
}

export interface RunSuiteResult { runDir: string; report: QAReport }

const TEST_FILE = 'suite.e2e.ts';
const CONFIG_FILE = 'e2e.config.ts';

class BlockedRun extends Error {}

function agentCase(testCase: Suite['cases'][number]): boolean {
  return testCase.steps.some((step) => step.type === 'act' || step.type === 'assertAgent');
}

function packageModule(specifier: string): string {
  return import.meta.resolve(specifier);
}

function compiledTest(suite: Suite, target: Target): { source: string; stepMap: CompiledStepMap } {
  const compiled = compileSuiteWithStepMap(suite, target);
  const mobile = target.kind === 'mobile';
  const engineImport = mobile
    ? compiled.source.replace("from '@e2e-dev/mobile'", () => `from ${JSON.stringify(resolveOptionalPackage('@e2e-dev/mobile', 'mobile'))}`)
    : compiled.source.replace("from '@e2e-dev/web'", () => `from ${JSON.stringify(packageModule('@e2e-dev/web'))}`);
  return { ...compiled, source: engineImport.replace("from 'e2e'", () => `from ${JSON.stringify(packageModule('e2e'))}`) };
}

function generatedConfig(suite: Suite, config: Config, options: RunSuiteOptions, agentAvailable: boolean, runId: string, sdkDevice?: string, iosSimulator = false): string {
  const { targetName, recordVideo, assertionTimeoutMs = 3_000 } = options;
  const target = config.targets[targetName];
  if (!target) throw new Error(`Target not found: ${targetName}`);
  const mobile = target.kind === 'mobile';
  const lines = mobile
    ? [`import { mobile } from ${JSON.stringify(resolveOptionalPackage('@e2e-dev/mobile', 'mobile'))};`]
    : [`import { web } from ${JSON.stringify(packageModule('@e2e-dev/web'))};`];
  if (mobile) {
    if (agentAvailable) lines.push(`import { mobileTools } from ${JSON.stringify(resolveOptionalPackage('@e2e-dev/mobile/tools', 'mobile'))};`);
    lines.push(`const engine = mobile({ platform: ${JSON.stringify(target.platform)}, device: ${JSON.stringify(sdkDevice ?? target.device)}, session: ${JSON.stringify(runId)} });`);
  }
  if (mobile && iosSimulator) {
    lines.push(`import { withIosSimulatorTaps } from ${JSON.stringify(new URL(import.meta.url.endsWith('.ts') ? './ios-simulator-tap.ts' : './ios-simulator-tap.js', import.meta.url).href)};`);
    lines.push(`const targetEngine = withIosSimulatorTaps(engine, ${JSON.stringify(runId)}, ${JSON.stringify(target.bundleId)});`);
  }
  if (agentAvailable) lines.push(`import { createOpenAICompatible } from ${JSON.stringify(resolveOptionalPackage('@ai-sdk/openai-compatible', 'agent'))};`);
  const agent = config.agent;
  const agents = agentAvailable && agent ? `,
  agents: { default: { model: createOpenAICompatible({
    name: 'flow-qa',
    baseURL: ${JSON.stringify(agent.baseURL)},
    fetch: (input, init) => fetch(input, { ...init, redirect: 'error' }),
    ${agent.apiKeyEnv ? `apiKey: process.env[${JSON.stringify(agent.apiKeyEnv)}],` : ''}
  }).chatModel(${JSON.stringify(agent.model)})${mobile ? ', tools: mobileTools(engine)' : ''} } }` : '';
  const rawEngine = mobile ? iosSimulator ? 'targetEngine' : 'engine' : 'web()';
  if (!options.failureScreenshots) {
    lines.push(`import { withoutLocalScreenshots } from ${JSON.stringify(new URL(import.meta.url.endsWith('.ts') ? './evidence-policy.ts' : './evidence-policy.js', import.meta.url).href)};`);
  }
  const engine = options.failureScreenshots ? rawEngine : `withoutLocalScreenshots(${rawEngine})`;
  const targetConfig = mobile
    ? `{ name: ${JSON.stringify(targetName)}, engine: ${engine}, app: { bundleId: ${JSON.stringify(target.bundleId)} } }`
    : `{ name: ${JSON.stringify(targetName)}, engine: ${engine}, app: { url: ${JSON.stringify(target.url)} } }`;
  lines.push(`export default {
  projectId: ${JSON.stringify(suite.id)},
  targets: [${targetConfig}],
  tests: [${JSON.stringify(TEST_FILE)}],
  output: 'raw',
  reporters: ['list'],
  workers: 1,
  cache: 'off',
  trace: 'off',${recordVideo ? "\n  video: 'on'," : ''}
  timeout: ${config.timeoutMs},
  assertionTimeout: ${Math.min(assertionTimeoutMs, config.timeoutMs)},
  retries: ${config.retries}${agents}
};`);
  return `${lines.join('\n')}\n`;
}

function wholeRunLimit(caseCount: number, timeoutMs: number, retries: number): number {
  return Math.min(30 * 60_000, Math.max(90_000, caseCount * (timeoutMs + 5_000) * (retries + 1) + 60_000));
}

export async function ownedDirectory(parent: string, name: string): Promise<string> {
  const directory = path.join(parent, name);
  try { await mkdir(directory, { mode: 0o700 }); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error(`Run records path is not a regular directory: ${directory}`);
  return directory;
}

function stopChild(child: ReturnType<typeof spawn>, force = false): void {
  const signal = force ? 'SIGKILL' : 'SIGTERM';
  if (force && child.pid && process.platform !== 'win32') {
    try { process.kill(-child.pid, signal); return; } catch { /* process group already exited */ }
  }
  try { child.kill(signal); } catch { /* process already exited */ }
}

async function runChild(cliPath: string, runDir: string, testFile: string, configFile: string, maxMs: number, signal?: AbortSignal): Promise<{ code: number | null; signal: NodeJS.Signals | null; error?: string; interrupted: boolean; timedOut: boolean }> {
  const stdout = createWriteStream(path.join(runDir, 'e2e.stdout.log'), { mode: 0o600 });
  const stderr = createWriteStream(path.join(runDir, 'e2e.stderr.log'), { mode: 0o600 });
  stdout.on('error', () => undefined);
  stderr.on('error', () => undefined);
  let interrupted = false;
  let timedOut = false;
  let launchError: string | undefined;
  const child = spawn(process.execPath, [cliPath, 'run', testFile, '--config', configFile, '--output', 'raw', '--workers', '1'], {
    cwd: runDir,
    shell: false,
    detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, E2E_TELEMETRY_DISABLED: process.env.E2E_TELEMETRY_DISABLED ?? '1' },
  });
  child.stdout?.pipe(stdout);
  child.stderr?.pipe(stderr);
  let forceTimer: NodeJS.Timeout | undefined;
  const terminate = () => {
    stopChild(child);
    forceTimer ??= setTimeout(() => stopChild(child, true), 5_000);
    forceTimer.unref();
  };
  const onAbort = () => { interrupted = true; terminate(); };
  signal?.addEventListener('abort', onAbort, { once: true });
  if (signal?.aborted) onAbort();
  const timeout = setTimeout(() => { timedOut = true; terminate(); }, maxMs);
  timeout.unref();
  const exit = await new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
    child.once('error', (error) => { launchError = error.message; });
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timeout);
  // Keep the grace timer: an exited CLI can leave a browser process in its group.
  signal?.removeEventListener('abort', onAbort);
  return { ...exit, ...(launchError ? { error: launchError } : {}), interrupted, timedOut };
}

function blockedCases(suite: Suite, config: Config, allowAgentPageData: boolean): Map<string, string> {
  const blocked = new Map<string, string>();
  const missingAgent = config.agent === undefined || (config.agent.apiKeyEnv !== undefined && !process.env[config.agent.apiKeyEnv]);
  for (const testCase of suite.cases) {
    if (testCase.questions.length) blocked.set(testCase.id, `Unresolved questions: ${testCase.questions.join('; ')}`);
    else if (missingAgent && agentCase(testCase)) blocked.set(testCase.id, 'The agent model or its API key environment variable is missing, so this case was not run.');
    else if (!allowAgentPageData && agentCase(testCase)) blocked.set(testCase.id, 'Agent cases require permission to send test page data to the configured model (FLOWQA_ALLOW_AGENT_PAGE_DATA=1).');
  }
  return blocked;
}

function runnableSuite(suite: Suite, blocked: ReadonlyMap<string, string>): Suite {
  return {
    ...suite,
    cases: suite.cases.map((testCase) => blocked.has(testCase.id) && !testCase.questions.length
      ? { ...testCase, questions: [blocked.get(testCase.id)!] }
      : testCase),
  };
}

/** Run one immutable suite snapshot through the locally installed e2e CLI. */
export async function runSuite(options: RunSuiteOptions): Promise<RunSuiteResult> {
  // A malformed selection must not leave a run directory behind.
  const selected = selectCases(options.suite, options.caseIds);
  if (options.parentRunId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.parentRunId)) {
    throw new Error('Invalid parent run ID.');
  }
  const allowAgentPageData = options.allowAgentPageData ?? process.env.FLOWQA_ALLOW_AGENT_PAGE_DATA === '1';
  let executionSuite = selected.suite;
  let selection = selected.selection;
  const workspace = await realpath(options.workspace);
  const qaRoot = await ownedDirectory(workspace, '.flowqa');
  const runsRoot = await ownedDirectory(qaRoot, 'runs');
  try { await writeFile(path.join(runsRoot, '.gitignore'), '*\n', { flag: 'wx', mode: 0o600 }); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const actualRunsRoot = await realpath(runsRoot);
  if (!actualRunsRoot.startsWith(`${workspace}${path.sep}`)) throw new Error('The run records directory points outside the workspace.');
  const runId = randomUUID();
  const runDir = path.join(actualRunsRoot, runId);
  await mkdir(runDir, { recursive: false, mode: 0o700 });
  const startedAt = new Date().toISOString();
  const suiteSnapshot = `${JSON.stringify(options.suite, null, 2)}\n`;
  const suiteHash = createHash('sha256').update(suiteSnapshot).digest('hex');
  await writeFile(path.join(runDir, 'suite.json'), suiteSnapshot, { mode: 0o600 });
  await writeFile(path.join(runDir, 'suite.sha256'), `${suiteHash}\n`, { mode: 0o600 });
  let report: QAReport;
  let blocked = new Map<string, string>();
  let target: ReportTarget = { name: options.targetName, url: '' };
  let releaseMobileDevice: (() => void) | undefined;
  let stepMap: CompiledStepMap | undefined;
  const context = () => ({ suite: executionSuite, selection, runId, parentRunId: options.parentRunId, suiteHash, target, startedAt, finishedAt: new Date().toISOString(), blockedReasons: blocked });
  const blockAll = (suite: Suite, reason: string): never => {
    for (const testCase of suite.cases) if (!blocked.has(testCase.id)) blocked.set(testCase.id, reason);
    throw new BlockedRun(reason);
  };
  try {
    const suite = suiteSchema.parse(options.suite);
    await verifySuiteSource(suite, workspace);
    ({ suite: executionSuite, selection } = selectCases(suite, options.caseIds));
    const rawTarget = options.config?.targets?.[options.targetName] as unknown;
    if (rawTarget && typeof rawTarget === 'object' && !Array.isArray(rawTarget)) {
      const raw = rawTarget as Record<string, unknown>;
      if (raw.kind === 'mobile' && (typeof raw.device !== 'string' || !raw.device.trim())) {
        if ((raw.platform === 'ios' || raw.platform === 'android') && typeof raw.bundleId === 'string') {
          target = { name: options.targetName, kind: 'mobile', platform: raw.platform, bundleId: raw.bundleId, device: '' };
        }
        blocked = blockedCases(executionSuite, options.config, allowAgentPageData);
        blockAll(executionSuite, 'A mobile target requires an explicit device.');
      }
    }
    const config = configSchema.parse(options.config);
    const selectedTarget = config.targets[options.targetName];
    if (!selectedTarget) throw new Error(`Target not found: ${options.targetName}`);
    target = reportTarget(options.targetName, selectedTarget);
    blocked = blockedCases(executionSuite, config, allowAgentPageData);
    if ((suite.platform ?? 'web') !== targetKind(selectedTarget)) blockAll(executionSuite, 'The suite platform does not match the selected target.');
    const runnable = executionSuite.cases.filter((testCase) => !blocked.has(testCase.id));
    let sdkDevice: string | undefined;
    let iosSimulator = false;
    if (selectedTarget.kind === 'mobile') {
      try { assertOptionalDependency('mobile'); }
      catch (error) {
        if (error instanceof OptionalDependencyError) blockAll(executionSuite, error.message);
        throw error;
      }
      const mobileRuntime = await import('./mobile-runtime.ts');
      if (runnable.length > 0 && !options.signal?.aborted) {
        const readiness = await mobileRuntime.mobileReadiness(selectedTarget, options.listMobileDevices);
        if (!readiness.ready) blockAll(executionSuite, readiness.reason);
        else {
          sdkDevice = readiness.sdkDevice;
          releaseMobileDevice = mobileRuntime.acquireMobileDevice(selectedTarget.platform, readiness.deviceId);
          if (!releaseMobileDevice) blockAll(executionSuite, 'Selected mobile device is in use.');
          if (!options.signal?.aborted && await (options.checkMobileApp ?? mobileRuntime.checkMobileApp)(selectedTarget, readiness.sdkDevice) === 'missing') {
            blockAll(executionSuite, `Selected app ${selectedTarget.bundleId} is not installed on the selected ${selectedTarget.platform === 'ios' ? 'simulator' : 'emulator'}. Install it on that device and retry.`);
          }
        }
      }
      iosSimulator = selectedTarget.platform === 'ios' && process.platform === 'darwin'
        && mobileRuntime.isIosSimulatorId(sdkDevice ?? selectedTarget.device);
    }
    const agentAvailable = runnable.some(agentCase);
    if (agentAvailable) {
      try { assertOptionalDependency('agent'); }
      catch (error) {
        if (error instanceof OptionalDependencyError) blockAll(executionSuite, error.message);
        throw error;
      }
    }
    const executable = runnableSuite(executionSuite, blocked);
    const testFile = path.join(runDir, TEST_FILE);
    const configFile = path.join(runDir, CONFIG_FILE);
    const compiled = compiledTest(executable, selectedTarget);
    stepMap = compiled.stepMap;
    await writeFile(testFile, compiled.source, { mode: 0o600 });
    await writeFile(path.join(runDir, 'step-map.json'), `${JSON.stringify({ ...stepMap, suiteHash }, null, 2)}\n`, { mode: 0o600 });
    await writeFile(configFile, generatedConfig(suite, config, options, agentAvailable, runId, sdkDevice, iosSimulator), { mode: 0o600 });
    if (options.signal?.aborted) {
      report = failureReport(context(), 'interrupted', 'An interrupt signal arrived before the run started.');
    } else if (runnable.length === 0) {
      report = failureReport(context(), 'blocked', 'There are no runnable cases.');
      report.errors = [];
    } else {
      const cliPath = path.join(path.dirname(fileURLToPath(packageModule('e2e'))), 'cli', 'bin.js');
      if (!(await stat(cliPath)).isFile()) throw new Error('Could not find the installed e2e CLI executable.');
      const child = await runChild(cliPath, runDir, testFile, configFile, wholeRunLimit(runnable.length, config.timeoutMs, config.retries), options.signal);
      const reason = child.interrupted ? 'The e2e run stopped after an interrupt signal.'
        : child.timedOut ? 'The e2e run exceeded its overall time limit.'
        : child.error ? `Could not start the e2e process: ${child.error}` : undefined;
      let raw: unknown;
      let readError: string | undefined;
      try { raw = JSON.parse(await readFile(path.join(runDir, 'raw', 'report.json'), 'utf8')); }
      catch (error) { readError = error instanceof Error ? error.message : String(error); }
      if (raw !== undefined) {
        try {
          const reportContext = { ...context(), rawDir: path.join(runDir, 'raw'), testFile, stepMap };
          report = reason === undefined ? normalizeReport1(raw, reportContext)
            : stoppedReport(raw, reportContext, child.interrupted ? 'interrupted' : 'error', reason);
        }
        catch (error) {
          if (reason === undefined) throw error;
          readError = error instanceof Error ? error.message : String(error);
          report = failureReport(context(), child.interrupted ? 'interrupted' : 'error', `${reason} Could not parse the raw report: ${readError}`);
        }
      } else if (reason !== undefined) {
        report = failureReport(context(), child.interrupted ? 'interrupted' : 'error', `${reason} No raw report was found for this run.`);
      } else {
        throw new Error(`The e2e raw report for this run is missing or unreadable (exit: ${child.code ?? child.signal ?? 'unknown'}). ${readError ?? ''}`);
      }
      if (reason === undefined) {
        if (child.signal !== null) throw new Error(`The e2e process exited after signal ${child.signal}.`);
        if (child.code !== 0 && report.status === 'passed') throw new Error(`The e2e process exited with ${child.code ?? child.signal ?? 'unknown'}, but the raw report says passed.`);
        if (child.code === 0 && (report.status === 'error' || report.status === 'interrupted')) report.errors.push('The e2e exit status and report result disagree.');
      }
    }
  } catch (error) {
    const status = options.signal?.aborted ? 'interrupted' : (error instanceof BlockedRun || error instanceof OptionalDependencyError) ? 'blocked' : 'error';
    if (error instanceof OptionalDependencyError) {
      for (const testCase of executionSuite.cases) if (!blocked.has(testCase.id)) blocked.set(testCase.id, error.message);
    }
    report = failureReport(context(), status, error instanceof Error ? error.message : String(error));
    if (status === 'blocked') report.errors = [];
  } finally {
    releaseMobileDevice?.();
  }
  await writeFile(path.join(runDir, 'qa-report.json'), `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  await writeFile(path.join(runDir, 'qa-report.share.json'), `${JSON.stringify(sharedReport(report), null, 2)}\n`, { mode: 0o600 });
  await writeFile(path.join(runDir, 'qa-report.md'), renderMarkdown(report), { mode: 0o600 });
  return { runDir, report };
}
