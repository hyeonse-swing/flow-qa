import { constants } from 'node:fs';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir, access, stat, lstat, readdir, realpath, open } from 'node:fs/promises';
import { resolve, dirname, basename, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { localeFromEnv, localized, localizeProductMessage, type Locale } from './i18n.ts';
import type { RunSuiteOptions } from './engine.ts';
import type { QAReport } from './report.ts';
import type { Suite } from './schema.ts';

const help: Record<Locale, string> = {
  en: `Flow QA — turn user flows into repeatable tests and evidence-backed QA reports

Usage: flow-qa <command> [arguments] [options]

  init [directory]                    Create configuration and a local example (preserve existing files)
  connect <name> --url <url>           Register a test target
  connect <name> --platform ios|android --bundle-id <id> --device <name-or-id>
                                      Register an installed mobile app (setup can wait until execution)
  model <planner|agent> --url <base> --model <id> [--key-env ENV_NAME]
  plan <flow.md> [--platform web|mobile] [--out cases.json]
                                      Plan cases before target setup; produce a prompt if no model is configured
  plan <flow.md> --prompt-only         Create a prompt for your current AI tool
  validate <cases.json>               Check case structure and assertions
  generate <cases.json> [--target <name>] [--out test.ts]
                                      Generate target-aware e2e code (without --target: target-neutral)
  run <cases.json> --target <name>     Run against a registered target and save a QA report
      [--case <id> ...]               Run only the selected case IDs (repeat --case for more)
      [--failure-screenshots]        Save private screenshots for a reviewed test surface
  journey <suite.json> [--record] [--out directory]
                                      Run one case across multiple registered targets
  agent-handoff <cases.json> --target <name> [--case <id> ...] [--out directory]
                                      Prepare an unrun bundle for an external browser agent
  agent-review <handoff-dir> <result.json>
                                      Check agent-supplied findings and evidence references
  report <run-directory> [--private]  View a shareable QA summary or private report
  rerun <run-directory> [--dry-run]   Rerun failed/error cases from a saved report
  reruns <run-directory>              List runs prepared from a saved report
  compare <run-a> <run-b>              Compare case results and authored steps
  ui [--demo] [--port 4310]           Start the local QA UI
  browser install [--with-deps]       Install this package's Playwright Chromium
  doctor                              Check the local engine and connections

Common: --workspace <directory> (default: current directory), --lang en|ko, --version, --help
First step: flow-qa init
Local example: flow-qa ui --demo
`,
  ko: `Flow QA — 유저 플로우에서 반복 가능한 테스트와 QA 리포트까지

사용법: flow-qa <command> [arguments] [options]

  init [directory]                    설정과 로컬 예제 생성 (기존 파일 보존)
  connect <name> --url <url>           테스트 대상 등록
  connect <name> --platform ios|android --bundle-id <id> --device <name-or-id>
                                      설치된 모바일 앱 등록 (실행 전까지 설정 가능)
  model <planner|agent> --url <base> --model <id> [--key-env ENV_NAME]
  plan <flow.md> [--platform web|mobile] [--out cases.json]
                                      대상 설정 전에 케이스 설계; 모델 미연결 시 프롬프트 생성
  plan <flow.md> --prompt-only         현재 사용하는 AI에 전달할 프롬프트 생성
  validate <cases.json>               케이스 구조와 검증 조건 확인
  generate <cases.json> [--target <name>] [--out test.ts]
                                      대상별 e2e 코드 생성 (--target 생략 시 대상 중립)
  run <cases.json> --target <name>     연결한 대상에서 실행하고 QA 리포트 저장
      [--case <id> ...]               선택한 케이스만 실행 (--case를 반복해 여러 개 선택)
      [--failure-screenshots]        검토한 테스트 화면의 비공개 스크린샷 저장
  journey <suite.json> [--record] [--out directory]
                                      여러 등록 대상을 오가며 케이스 하나 실행
  agent-handoff <cases.json> --target <name> [--case <id> ...] [--out directory]
                                      외부 브라우저 에이전트에 전달할 미실행 묶음 준비
  agent-review <handoff-dir> <result.json>
                                      에이전트 관찰 결과와 증거 파일 참조 검사
  report <run-directory> [--private]  공유용 QA 요약 또는 비공개 리포트 보기
  rerun <run-directory> [--dry-run]   저장된 실행의 실패·오류 케이스 재실행
  reruns <run-directory>              저장된 리포트에서 시작한 재실행 찾기
  compare <run-a> <run-b>             케이스 결과와 원본 단계 비교
  ui [--demo] [--port 4310]           로컬 QA 화면 실행
  browser install [--with-deps]       패키지의 Playwright Chromium 설치
  doctor                             로컬 엔진과 연결 설정 확인

공통: --workspace <directory> (기본: 현재 폴더), --lang en|ko, --version, --help
첫 시작: flow-qa init
로컬 예제: flow-qa ui --demo
`,
};

function required(value: string | undefined, label: string, locale: Locale): string {
  if (!value) throw new Error(localized(locale, `${label} is required. See --help.`, `${label}이 필요합니다. --help를 참고하세요.`));
  return value;
}
function safeText(value: unknown): string { return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' '); }
async function cliVersion(): Promise<string> {
  const manifestPath = new URL(import.meta.url.endsWith('.js') ? '../../package.json' : '../package.json', import.meta.url);
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as { version?: unknown };
  if (typeof manifest.version !== 'string' || !manifest.version) throw new Error('Could not read package version.');
  return manifest.version;
}
async function writeOutput(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, { flag: 'wx', mode: 0o600 });
}
export function playwrightInstallInvocation(withDeps = false): { command: string; args: string[] } {
  const packageFile = fileURLToPath(import.meta.resolve('playwright/package.json'));
  return { command: process.execPath, args: [resolve(dirname(packageFile), 'cli.js'), 'install', 'chromium', ...(withDeps ? ['--with-deps'] : [])] };
}
async function installBrowser(withDeps: boolean, locale: Locale): Promise<void> {
  const { command, args } = playwrightInstallInvocation(withDeps);
  if (!(await stat(args[0]!)).isFile()) throw new Error(localized(locale, 'Could not find the installed Playwright CLI.', '설치된 Playwright CLI를 찾지 못했습니다.'));
  await new Promise<void>((done, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', shell: false });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? done() : reject(new Error(localized(locale, `Chromium installation did not complete (exit: ${code ?? signal ?? 'unknown'}).`, `Chromium 설치가 완료되지 않았습니다 (종료: ${code ?? signal ?? 'unknown'}).`))));
  });
}
async function installedVersion(name: string, locale: Locale): Promise<string> {
  let directory = dirname(fileURLToPath(import.meta.resolve(name)));
  for (let depth = 0; depth < 6; depth++) {
    try {
      const value = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8')) as { name?: string; version?: string };
      if (value.name === name && typeof value.version === 'string') return value.version;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error(localized(locale, `Could not find installed ${name} package information.`, `설치된 ${name} 패키지 정보를 찾지 못했습니다.`));
}
async function optionalInstalledVersion(name: string, locale: Locale): Promise<string | undefined> {
  try { return await installedVersion(name, locale); }
  catch (error) {
    const code = (error as { code?: unknown })?.code;
    if (code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND') return undefined;
    throw error;
  }
}
async function chromiumInstalled(): Promise<boolean> {
  try {
    const { chromium } = await import('playwright');
    const executable = chromium.executablePath();
    if (!(await stat(executable)).isFile()) return false;
    await access(executable, constants.X_OK);
    return true;
  } catch { return false; }
}

const SAFE_CASE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}$/;

async function safeWorkspaceDirectory(workspace: string, parts: string[], message = 'Invalid workspace path.'): Promise<string> {
  let directory = workspace;
  for (const part of parts) {
    directory = join(directory, part);
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) {
      throw new Error(message);
    }
  }
  return directory;
}

async function readSafeFile(directory: string, name: string, limit: number): Promise<string> {
  const path = join(directory, name);
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > limit || await realpath(path) !== path) {
    throw new Error('Invalid saved file path or size.');
  }
  const noFollow = process.platform === 'win32' ? 0 : constants.O_NOFOLLOW;
  const handle = await open(path, constants.O_RDONLY | noFollow);
  try {
    const opened = await handle.stat();
    if (!opened.isFile() || opened.size > limit) throw new Error('Invalid saved file path or size.');
    return await handle.readFile('utf8');
  } finally { await handle.close(); }
}

function savedFlowName(suite: Suite, roots: readonly string[]): string | undefined {
  if (!suite.source) return undefined;
  const file = suite.source.file;
  const relative = /^(?:\.\/)?flows\/([^/\\]+)$/.exec(file);
  const name = relative?.[1] ?? (roots.includes(dirname(file)) ? basename(file) : undefined);
  if (!name || !SAFE_CASE_NAME.test(name) || name.includes('..') || !name.endsWith('.md')) {
    throw new Error('Invalid source flow path.');
  }
  return name;
}

async function isJourneyReportDir(canonicalWorkspace: string, selectedDir: string): Promise<boolean> {
  try {
    const info = await lstat(selectedDir);
    if (!info.isDirectory() || info.isSymbolicLink()) return false;
    const canonicalDir = await realpath(selectedDir);
    if (canonicalDir !== canonicalWorkspace && !canonicalDir.startsWith(`${canonicalWorkspace}${sep}`)) return false;
    const { MAX_SAVED_REPORT_BYTES } = await import('./report.ts');
    const parsed = JSON.parse(await readSafeFile(canonicalDir, 'qa-report.json', MAX_SAVED_REPORT_BYTES)) as { schemaVersion?: unknown };
    return parsed?.schemaVersion === 'flow-qa/journey-report-1';
  } catch { return false; }
}

function journeyRerunError(command: 'rerun' | 'reruns', locale: Locale): Error {
  return new Error(command === 'rerun'
    ? localized(locale, 'Journey runs are not supported by rerun. Run flow-qa journey with the journey file instead.', '여정 실행은 rerun을 지원하지 않습니다. 여정 파일로 flow-qa journey를 다시 실행하세요.')
    : localized(locale, 'Journey runs do not support reruns history.', '여정 실행은 재실행 이력을 지원하지 않습니다.'));
}

async function savedRunPath(workspace: string, input: string | undefined, locale: Locale, command: 'rerun' | 'reruns') {
  const { RUN_ID } = await import('./report.ts');
  const canonicalWorkspace = await realpath(workspace);
  const selectedDir = resolve(workspace, required(input, localized(locale, 'Run directory', '실행 폴더'), locale));
  let root: string;
  try {
    root = await safeWorkspaceDirectory(canonicalWorkspace, ['.flowqa', 'runs'],
      localized(locale, 'Invalid workspace run path.', '작업 공간의 실행 경로가 유효하지 않습니다.'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      if (await isJourneyReportDir(canonicalWorkspace, selectedDir)) throw journeyRerunError(command, locale);
      throw new Error(localized(locale, 'Choose a saved run in this workspace.', '이 작업 공간에 저장된 실행을 선택하세요.'));
    }
    throw error;
  }
  const id = basename(selectedDir);
  let info;
  try { info = await lstat(selectedDir); } catch {
    throw new Error(localized(locale, 'Choose a saved run in this workspace.', '이 작업 공간에 저장된 실행을 선택하세요.'));
  }
  if (!RUN_ID.test(id) || !info.isDirectory() || info.isSymbolicLink() || await realpath(selectedDir) !== join(root, id)) {
    if (await isJourneyReportDir(canonicalWorkspace, selectedDir)) throw journeyRerunError(command, locale);
    throw new Error(localized(locale, 'Choose a saved run in this workspace.', '이 작업 공간에 저장된 실행을 선택하세요.'));
  }
  return { canonicalWorkspace, root, id };
}

async function readArchivedRun(root: string, id: string): Promise<QAReport | undefined> {
  const { MAX_SAVED_REPORT_BYTES, parseArchivedReportEnvelope } = await import('./report.ts');
  const directory = join(root, id);
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || await realpath(directory) !== directory) return undefined;
  const report = parseArchivedReportEnvelope(JSON.parse(await readSafeFile(directory, 'qa-report.json', MAX_SAVED_REPORT_BYTES)));
  return report?.runId === id ? report : undefined;
}

async function executeRun(options: Omit<RunSuiteOptions, 'signal'>, locale: Locale, rerun = false): Promise<void> {
  const [{ runSuite }, { isOptionalDependencyMessage }] = await Promise.all([
    import('./engine.ts'), import('./optional-deps.ts'),
  ]);
  const controller = new AbortController();
  const interrupt = () => controller.abort();
  process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
  try {
    const { report, runDir } = await runSuite({ ...options, signal: controller.signal });
    if (report.selection) console.log(localized(locale,
      `${rerun ? 'Selected rerun' : 'Selected run'}: ${report.selection.caseIds.length}/${report.selection.totalCases} cases; the full suite was not evaluated.`,
      `${rerun ? '선택 재실행' : '선택 실행'}: ${report.selection.totalCases}개 중 ${report.selection.caseIds.length}개. 전체 케이스를 검증한 결과가 아닙니다.`));
    console.log(localized(locale,
      `Run result: ${report.status}\nShareable report: ${resolve(runDir, 'qa-report.share.json')}\nRaw result: ${resolve(runDir, 'qa-report.json')}`,
      `실행 결과: ${report.status}\n공유용 리포트: ${resolve(runDir, 'qa-report.share.json')}\n원본 결과: ${resolve(runDir, 'qa-report.json')}`));
    if (report.status === 'blocked') {
      const optionalReason = report.cases.map((item) => item.reason).find(isOptionalDependencyMessage);
      if (optionalReason) console.error(`Flow QA: ${safeText(localizeProductMessage(optionalReason, locale))}`);
    }
    process.exitCode = report.status === 'passed' ? 0 : report.status === 'interrupted' ? 130 : 1;
  } finally { process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); }
}

export async function main(args: string[]): Promise<void> {
  let locale = localeFromEnv();
  try {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, strict: true, options: {
      workspace: { type: 'string' }, url: { type: 'string' }, model: { type: 'string' },
      'key-env': { type: 'string' }, out: { type: 'string' }, target: { type: 'string' },
      case: { type: 'string', multiple: true }, record: { type: 'boolean' },
      private: { type: 'boolean' }, 'failure-screenshots': { type: 'boolean' },
      platform: { type: 'string' }, 'bundle-id': { type: 'string' }, device: { type: 'string' },
      'prompt-only': { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
      'dry-run': { type: 'boolean' }, demo: { type: 'boolean' }, port: { type: 'string' }, 'with-deps': { type: 'boolean' }, lang: { type: 'string' },
    } });
    if (values.lang !== undefined) {
      if (values.lang !== 'en' && values.lang !== 'ko') throw new Error(localized(locale, 'Unsupported language. Use en or ko.', '지원하지 않는 언어입니다. en 또는 ko를 사용하세요.'));
      locale = values.lang;
    }
    const [command, arg, second] = positionals;
    const workspace = resolve(values.workspace ?? '.');
    if (values.version) {
      if (command) throw new Error(localized(locale, 'This option is not supported for the command. See --help.', '이 명령에서 사용할 수 없는 옵션입니다. --help를 참고하세요.'));
      if (!values.help) { console.log(await cliVersion()); return; }
    }
    if (!command || (values.help && command !== 'ui')) { console.log(help[locale]); return; }
    if (values.platform !== undefined && command !== 'connect' && command !== 'plan' ||
        (values['bundle-id'] !== undefined || values.device !== undefined) && command !== 'connect') {
      throw new Error(localized(locale, 'Platform and device options are only supported by connect and plan. See --help.', '플랫폼·기기 옵션은 connect와 plan에서만 사용할 수 있습니다. --help를 참고하세요.'));
    }
    if (values['dry-run'] && command !== 'rerun' || values.case !== undefined && command !== 'run' && command !== 'agent-handoff' || values.demo && command !== 'ui' || values.port && command !== 'ui' ||
      values.record && command !== 'journey' || values.private && command !== 'report' ||
      values['failure-screenshots'] && command !== 'run' && command !== 'rerun' ||
      values['with-deps'] && (command !== 'browser' || arg !== 'install')) throw new Error(localized(locale, 'This option is not supported for the command. See --help.', '이 명령에서 사용할 수 없는 옵션입니다. --help를 참고하세요.'));
    if (command === 'ui') {
      if (arg || second) throw new Error(localized(locale, 'The ui command does not accept positional arguments.', 'ui 명령에는 위치 인자를 사용할 수 없습니다.'));
      const forwarded = [
        ...(values.workspace ? ['--workspace', values.workspace] : []),
        ...(values.port ? ['--port', values.port] : []),
        ...(values.demo ? ['--demo'] : []),
        ...(values.help ? ['--help'] : []),
        '--lang', locale,
      ];
      await (await import('./ui/entry.ts')).main(forwarded);
      return;
    }
    if (command === 'browser') {
      if (arg !== 'install' || second) throw new Error(localized(locale, 'The browser command only supports install. See --help.', 'browser 명령은 install만 지원합니다. --help를 참고하세요.'));
      await installBrowser(Boolean(values['with-deps']), locale);
      return;
    }
    if (command === 'init') {
      const { initWorkspace } = await import('./workspace.ts');
      const dir = resolve(workspace, arg ?? '.');
      const files = await initWorkspace(dir);
      console.log(localized(locale, `Workspace: ${dir}\nCreated: ${files.join(', ') || 'none (existing files preserved)'}`, `워크스페이스: ${dir}\n생성: ${files.join(', ') || '없음 (기존 파일 보존)'}`)); return;
    }
    if (command === 'connect') {
      const [{ idSchema, targetSchema }, { readConfig, withConfigLock, writeConfig }, { registrationTarget, targetLabel }] = await Promise.all([
        import('./schema.ts'), import('./workspace.ts'), import('./targets.ts'),
      ]);
      const name = idSchema.parse(required(arg, localized(locale, 'Target name', '대상 이름'), locale));
      const platform = values.platform ?? 'web';
      if (!['web', 'ios', 'android'].includes(platform)) throw new Error(localized(locale, 'Target platform must be web, ios, or android.', '대상 플랫폼은 web, ios, android 중 하나여야 합니다.'));
      if (platform === 'web' && (values['bundle-id'] !== undefined || values.device !== undefined) || platform !== 'web' && values.url !== undefined) {
        throw new Error(localized(locale, 'Use --url for web, or --bundle-id and --device for a mobile app.', '웹은 --url, 모바일 앱은 --bundle-id와 --device를 사용하세요.'));
      }
      const target = targetSchema.parse(platform === 'web'
        ? { url: required(values.url, '--url', locale) }
        : { kind: 'mobile', platform, bundleId: required(values['bundle-id'], '--bundle-id', locale), device: required(values.device, '--device', locale) });
      const saved = await withConfigLock(workspace, async () => {
        const config = await readConfig(workspace);
        config.targets[name] = registrationTarget(target, config.targets[name]);
        await writeConfig(workspace, config);
        return config.targets[name]!;
      });
      console.log(localized(locale, `Target ${name} saved: ${targetLabel(saved)}. No app has been launched.`, `대상 ${name} 저장: ${targetLabel(saved)}. 앱은 실행하지 않았습니다.`)); return;
    }
    if (command === 'model') {
      if (arg !== 'planner' && arg !== 'agent') throw new Error(localized(locale, 'Model role must be planner or agent.', '모델 종류는 planner 또는 agent여야 합니다.'));
      const [{ modelSchema }, { readConfig, withConfigLock, writeConfig }] = await Promise.all([
        import('./schema.ts'), import('./workspace.ts'),
      ]);
      const base = { baseURL: required(values.url, '--url', locale), model: required(values.model, '--model', locale), ...(values['key-env'] ? { apiKeyEnv: values['key-env'] } : {}) };
      const connection = modelSchema.parse(base);
      await withConfigLock(workspace, async () => {
        const config = await readConfig(workspace);
        config[arg] = connection;
        await writeConfig(workspace, config);
      });
      console.log(localized(locale, `${arg} model connection saved. No model call has been made. API key values are not saved in the configuration file.`, `${arg} 모델 연결 설정 저장. 실제 호출 전입니다. API 키 값은 설정 파일에 저장하지 않습니다.`)); return;
    }
    if (command === 'plan') {
      const platform = values.platform ?? 'web';
      if (platform !== 'web' && platform !== 'mobile') throw new Error(localized(locale, 'Planning platform must be web or mobile.', '설계 플랫폼은 web 또는 mobile이어야 합니다.'));
      const [{ readConfig, sha256, writeJSON }, { buildPlanningPrompt, planFlow }] = await Promise.all([
        import('./workspace.ts'), import('./planner.ts'),
      ]);
      const flowPath = resolve(workspace, required(arg, localized(locale, 'Flow file', '플로우 파일'), locale));
      const flow = await readFile(flowPath, 'utf8');
      if (Buffer.byteLength(flow) > 128_000) throw new Error(localized(locale, 'The flow file must be 128 KB or smaller.', '플로우 파일은 128 KB 이하여야 합니다.'));
      const config = await readConfig(workspace);
      const stem = basename(flowPath).replace(/\.[^.]+$/, '');
      if (values['prompt-only'] || !config.planner) {
        const output = resolve(workspace, values.out ?? `planning/${stem}.prompt.md`);
        await writeOutput(output, buildPlanningPrompt(flow, platform));
        console.log(localized(locale, `Planning prompt: ${output}\nSend it to your AI tool, save the returned JSON under cases/, then run validate → generate → run.`, `설계 프롬프트: ${output}\n연결된 AI에 전달하고 응답 JSON을 cases/에 저장한 뒤 validate → generate → run을 실행하세요.`)); return;
      }
      const output = resolve(workspace, values.out ?? `cases/${stem}.json`);
      try { await access(output); throw new Error(localized(locale, 'The output file already exists. Use --out to choose a new path.', '출력 파일이 이미 있습니다. --out으로 새 경로를 지정하세요.')); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      const suite = await planFlow(flow, config.planner, { platform });
      const sourceDirectory = dirname(flowPath);
      const inWorkspaceFlows = sourceDirectory === join(workspace, 'flows')
        || sourceDirectory === join(await realpath(workspace), 'flows');
      const sourceFile = inWorkspaceFlows ? `flows/${basename(flowPath)}` : arg!;
      suite.source = { file: sourceFile, sha256: sha256(flow) };
      await writeJSON(output, suite, true);
      console.log(localized(locale, `Cases created: ${output}\n${suite.cases.filter((c) => c.questions.length).length} of ${suite.cases.length} cases have open questions.`, `케이스 생성: ${output}\n${suite.cases.length}개 중 확인 질문이 있는 케이스 ${suite.cases.filter((c) => c.questions.length).length}개`)); return;
    }
    if (command === 'agent-review') {
      const { reviewAgentHandoff } = await import('./agent-handoff.ts');
      const handoff = resolve(workspace, required(arg, localized(locale, 'Handoff directory', '전달 묶음 폴더'), locale));
      const result = resolve(workspace, required(second, localized(locale, 'Agent result file', '에이전트 결과 파일'), locale));
      console.log(await reviewAgentHandoff(handoff, result)); return;
    }
    if (command === 'journey') {
      if (second !== undefined || values.target !== undefined) {
        throw new Error(localized(locale, 'Journey targets are set in the case file.', '여정의 대상은 케이스 파일에서 지정하세요.'));
      }
      const [{ readConfig, readSuiteText }, { runJourney }, { isOptionalDependencyMessage }] = await Promise.all([
        import('./workspace.ts'), import('./journey.ts'), import('./optional-deps.ts'),
      ]);
      const source = resolve(workspace, required(arg, localized(locale, 'Journey file', '여정 파일'), locale));
      const input: unknown = JSON.parse(await readSuiteText(source));
      const controller = new AbortController();
      const interrupt = () => controller.abort();
      process.once('SIGINT', interrupt); process.once('SIGTERM', interrupt);
      try {
        const { report, runDir } = await runJourney(input, {
          workspace, config: await readConfig(workspace), record: Boolean(values.record), locale, signal: controller.signal,
          ...(values.out === undefined ? {} : { out: values.out }),
        });
        console.log(localized(locale,
          `Journey result: ${report.status}\nShareable report: ${resolve(runDir, 'qa-report.share.json')}\nRun directory: ${runDir}`,
          `여정 결과: ${report.status}\n공유용 리포트: ${resolve(runDir, 'qa-report.share.json')}\n실행 폴더: ${runDir}`));
        if (report.status === 'blocked') {
          const optionalReason = report.phases.map((phase) => phase.error).find(isOptionalDependencyMessage);
          if (optionalReason) console.error(`Flow QA: ${safeText(localizeProductMessage(optionalReason, locale))}`);
        }
        process.exitCode = report.status === 'passed' ? 0 : report.status === 'interrupted' ? 130 : 1;
      } finally { process.off('SIGINT', interrupt); process.off('SIGTERM', interrupt); }
      return;
    }
    if (command === 'validate' || command === 'generate' || command === 'run' || command === 'agent-handoff') {
      const { readConfig, readSuite, verifySuiteSource } = await import('./workspace.ts');
      const suitePath = resolve(workspace, required(arg, localized(locale, 'Case file', '케이스 파일'), locale));
      if (command === 'agent-handoff' && (await stat(suitePath)).size > 1_000_000) throw new Error('The case file must be 1 MB or smaller for an external agent handoff.');
      const suite = await readSuite(suitePath);
      await verifySuiteSource(suite, workspace);
      if (command === 'validate') {
        console.log(localized(locale, `${suite.id}: ${suite.cases.length} valid cases. Blocked by questions: ${suite.cases.filter((c) => c.questions.length).length}`, `${suite.id}: ${suite.cases.length}개 케이스 유효. 질문으로 차단된 케이스: ${suite.cases.filter((c) => c.questions.length).length}`)); return;
      }
      if (command === 'generate') {
        const { compileSuite } = await import('./compiler.ts');
        const output = resolve(workspace, values.out ?? `generated/${suite.id}.e2e.ts`);
        const targetName = values.target;
        const target = targetName === undefined ? undefined : (await readConfig(workspace)).targets[targetName];
        if (targetName !== undefined && !target) throw new Error(localized(locale, `Target not found: ${targetName}`, `대상을 찾지 못했습니다: ${targetName}`));
        if (target && (suite.platform ?? 'web') !== (target.kind === 'mobile' ? 'mobile' : 'web')) {
          throw new Error(localized(locale, 'The case platform and selected target do not match.', '케이스 플랫폼과 선택한 대상이 일치하지 않습니다.'));
        }
        await writeOutput(output, compileSuite(suite, target));
        console.log(localized(locale,
          `Test script (${targetName ? `target: ${targetName}` : 'target-neutral; use --target to match a run'}): ${output}`,
          `실행 스크립트 (${targetName ? `대상: ${targetName}` : '대상 중립; 실행과 일치시키려면 --target 사용'}): ${output}`)); return;
      }
      if (command === 'agent-handoff') {
        const [{ CaseSelectionError, selectCases }, { createAgentHandoff }] = await Promise.all([
          import('./case-selection.ts'), import('./agent-handoff.ts'),
        ]);
        const config = await readConfig(workspace);
        const targetName = required(values.target, '--target', locale);
        const target = config.targets[targetName];
        if (!target) throw new Error(localized(locale, `Target not found: ${targetName}`, `대상을 찾지 못했습니다: ${targetName}`));
        let caseIds: string[] | undefined;
        try { caseIds = selectCases(suite, values.case).selection?.caseIds; }
        catch (error) {
          if (error instanceof CaseSelectionError) throw new Error(localizeProductMessage('Select one or more unique cases from this suite.', locale));
          throw error;
        }
        const directory = await createAgentHandoff({ workspace, suite, targetName, target,
          ...(caseIds ? { caseIds } : {}), ...(values.out ? { out: values.out } : {}) });
        console.log(localized(locale,
          `External agent handoff: ${directory}\nNo test has run. Review request.json and case values before sharing; give AGENT_PROMPT.md to your agent.`,
          `외부 에이전트 전달 묶음: ${directory}\n테스트는 실행되지 않았습니다. 공유 전에 request.json과 케이스 값을 검토하고 AGENT_PROMPT.md를 에이전트에 전달하세요.`));
        return;
      }
      const { CaseSelectionError, selectCases } = await import('./case-selection.ts');
      const config = await readConfig(workspace);
      const targetName = values.target ?? (Object.keys(config.targets).length === 1 ? Object.keys(config.targets)[0] : undefined);
      let caseIds: string[] | undefined;
      try { caseIds = selectCases(suite, values.case).selection?.caseIds; }
      catch (error) {
        if (error instanceof CaseSelectionError) throw new Error(localizeProductMessage('Select one or more unique cases from this suite.', locale));
        throw error;
      }
      await executeRun({ workspace, suite, config, targetName: required(targetName, '--target', locale),
        ...(values['failure-screenshots'] ? { failureScreenshots: true } : {}),
        ...(caseIds ? { caseIds } : {}) }, locale);
      return;
    }
    if (command === 'report') {
      const runDirectory = resolve(workspace, required(arg, localized(locale, 'Run directory', '실행 폴더'), locale));
      if (!values.private) {
        const { renderSharedReport, shareSavedReport } = await import('./privacy.ts');
        let summary;
        try { summary = shareSavedReport(JSON.parse(await readSafeFile(await realpath(runDirectory), 'qa-report.json', 80 * 1024 * 1024))); }
        catch { /* Older Markdown-only records have no safe summary. */ }
        console.log(summary ? renderSharedReport(summary, locale).trimEnd() : localized(locale,
          'Saved report has no shareable summary. Use --private to read the local Markdown.',
          '저장된 리포트에 공유용 요약이 없습니다. --private으로 로컬 Markdown을 읽을 수 있습니다.'));
        return;
      }
      const { renderSavedMarkdown } = await import('./report.ts');
      let content = await readFile(resolve(runDirectory, 'qa-report.md'), 'utf8');
      try { content = renderSavedMarkdown(JSON.parse(await readFile(resolve(runDirectory, 'qa-report.json'), 'utf8')), content, locale); }
      catch { /* Preserve the saved Markdown when normalized JSON is absent or malformed. */ }
      console.log(content.replace(/\u001b/g, '')); return;
    }
    if (command === 'rerun') {
      if (positionals.length !== 2 || values.target !== undefined || values.out !== undefined ||
        values.url !== undefined || values.model !== undefined || values['key-env'] !== undefined || values['prompt-only']) {
        throw new Error(localized(locale, 'rerun accepts one run directory and the saved target.', 'rerun에는 실행 폴더 하나와 저장된 대상만 사용할 수 있습니다.'));
      }
      const { canonicalWorkspace, root: runsRoot, id: originalId } = await savedRunPath(workspace, arg, locale, 'rerun');
      let previous: QAReport | undefined;
      try { previous = await readArchivedRun(runsRoot, originalId); }
      catch { /* Invalid or unsafe saved run. */ }
      if (!previous || previous.runId !== originalId) {
        if (await isJourneyReportDir(canonicalWorkspace, join(runsRoot, originalId))) throw journeyRerunError('rerun', locale);
        throw new Error(localized(locale, 'This is not a valid saved run.', '유효한 저장 실행이 아닙니다.'));
      }
      const [{ configSchema }, { readSuite, sha256 }, { prepareRerunSelection }, { savedCaseFilePath, savedCaseFiles }] = await Promise.all([
        import('./schema.ts'), import('./workspace.ts'), import('./rerun.ts'), import('./saved-suites.ts'),
      ]);
      const casesRoot = await safeWorkspaceDirectory(canonicalWorkspace, ['cases']);
      const matches: { file: string; suite: Suite }[] = [];
      const flowRoots = [join(canonicalWorkspace, 'flows'), join(workspace, 'flows')];
      for await (const file of savedCaseFiles(casesRoot)) {
        try {
          const path = await savedCaseFilePath(casesRoot, file);
          if (!path) continue;
          const suite = await readSuite(path, true);
          savedFlowName(suite, flowRoots);
          if (suite.id === previous.suiteId) matches.push({ file, suite });
        } catch { /* Invalid or unsafe case files are absent from the saved library. */ }
      }
      if (matches.length !== 1) {
        throw new Error(localized(locale,
          matches.length ? 'Multiple saved case files match this report.' : 'No saved case file matches this report.',
          matches.length ? '이 보고서와 일치하는 케이스 파일이 여러 개입니다.' : '이 보고서와 일치하는 케이스 파일이 없습니다.'));
      }
      const suite = matches[0]!.suite;
      const flowName = savedFlowName(suite, flowRoots);
      if (flowName) {
        const flowRoot = await safeWorkspaceDirectory(canonicalWorkspace, ['flows']);
        const flow = await readSafeFile(flowRoot, flowName, 128 * 1024);
        if (sha256(flow) !== suite.source!.sha256) {
          throw new Error(localized(locale, 'The source flow changed. Save the cases again.', '원본 플로우가 변경됐습니다. 케이스를 다시 저장하세요.'));
        }
      }
      const config = configSchema.parse(JSON.parse(await readSafeFile(canonicalWorkspace, 'flowqa.config.json', 256 * 1024)));
      const prepared = prepareRerunSelection(previous, suite, config);
      if (!prepared.targetMatches && (prepared.caseIds.length || values['dry-run'])) {
        throw new Error(localized(locale, 'The selected target changed. Review it again.', '실행 대상 설정이 변경됐습니다. 다시 확인하세요.'));
      }
      if (values['dry-run']) {
        console.log(localized(locale, `Target: ${prepared.targetName}`, `실행 대상: ${prepared.targetName}`));
      }
      if (prepared.caseIds.length === 0) {
        console.log(localizeProductMessage('No failed or errored cases are available to rerun.', locale));
        return;
      }
      if (values['dry-run']) {
        console.log(localized(locale, `Cases: ${prepared.caseIds.join(', ')}`, `케이스: ${prepared.caseIds.join(', ')}`));
        return;
      }
      await executeRun({ workspace: canonicalWorkspace, suite, config, targetName: prepared.targetName,
        caseIds: prepared.caseIds, parentRunId: originalId,
        ...(values['failure-screenshots'] ? { failureScreenshots: true } : {}),
      }, locale, true);
      return;
    }
    if (command === 'reruns') {
      if (second) throw new Error(localized(locale, 'reruns accepts one run directory.', 'reruns에는 실행 폴더 하나만 지정하세요.'));
      const { RUN_ID } = await import('./report.ts');
      const { canonicalWorkspace, root, id: originalId } = await savedRunPath(workspace, arg, locale, 'reruns');
      let original: QAReport | undefined;
      try { original = await readArchivedRun(root, originalId); } catch { /* Invalid saved run. */ }
      if (!original) {
        if (await isJourneyReportDir(canonicalWorkspace, join(root, originalId))) throw journeyRerunError('reruns', locale);
        throw new Error(localized(locale, 'This is not a valid saved run.', '유효한 저장 실행이 아닙니다.'));
      }
      const matches: { id: string; status: QAReport['status']; finished: number; started: number }[] = [];
      for (const id of await readdir(root)) {
        if (!RUN_ID.test(id) || id === originalId) continue;
        try {
          const report = await readArchivedRun(root, id);
          if (report?.parentRunId !== originalId) continue;
          const startTime = Date.parse(report.startedAt);
          const finishTime = Date.parse(report.finishedAt);
          const started = Number.isFinite(startTime) ? startTime : -Infinity;
          matches.push({ id, status: report.status, started, finished: Number.isFinite(finishTime) ? finishTime : started });
        } catch { /* Incomplete or unsafe saved run. */ }
      }
      matches.sort((a, b) => b.finished - a.finished || b.started - a.started || a.id.localeCompare(b.id));
      if (!matches.length) {
        console.log(localized(locale, 'No runs were prepared from this report.', '이 리포트에서 시작한 재실행이 없습니다.'));
        return;
      }
      for (const item of matches) console.log(`${item.status}\t.flowqa/runs/${item.id}`);
      return;
    }
    if (command === 'compare') {
      const [{ targetSchema }, { isReportSelectionValid }, { sameReportTarget }, { compareCaseSteps }] = await Promise.all([
        import('./schema.ts'), import('./case-selection.ts'), import('./targets.ts'), import('./step-comparison.ts'),
      ]);
      const load = async (dir: string | undefined) => {
        const data = JSON.parse(await readFile(resolve(workspace, required(dir, localized(locale, 'Run directory', '실행 폴더'), locale), 'qa-report.json'), 'utf8'));
        if (!Array.isArray(data.cases) || typeof data.suiteHash !== 'string' || typeof data.suiteId !== 'string') throw new Error(localized(locale, 'This is not a valid QA report.', '유효한 QA 리포트가 아닙니다.'));
        if (!data.target || typeof data.target.name !== 'string') throw new Error(localized(locale, 'This is not a valid QA report.', '유효한 QA 리포트가 아닙니다.'));
        const { name: _targetName, ...identity } = data.target;
        if (!targetSchema.safeParse(identity).success) throw new Error(localized(locale, 'This is not a valid QA report.', '유효한 QA 리포트가 아닙니다.'));
        if (!isReportSelectionValid(data.cases, data.selection)
          || !data.cases.every((item: { status?: unknown }) => ['passed', 'failed', 'flaky', 'blocked', 'skipped', 'error'].includes(item.status as string))) {
          throw new Error(localized(locale, 'This is not a valid QA report.', '유효한 QA 리포트가 아닙니다.'));
        }
        return data as QAReport;
      };
      const before = await load(arg), after = await load(second);
      if (before.runId && before.runId === after.runId) {
        throw new Error(localized(locale, 'A comparison needs two different runs.', '서로 다른 두 실행을 선택해야 합니다.'));
      }
      const sameSelection = JSON.stringify(before.cases.map((item) => item.id).sort()) === JSON.stringify(after.cases.map((item) => item.id).sort());
      const sameSuiteAndTarget = before.suiteId === after.suiteId && Boolean(before.suiteHash.trim())
        && before.suiteHash === after.suiteHash && sameReportTarget(before.target, after.target);
      const comparable = sameSuiteAndTarget && sameSelection;
      console.log(comparable ? localized(locale, 'Comparing the same suite, target and case selection (check external data state separately)', '동일 명세·대상·케이스 범위 비교 (외부 데이터 상태는 별도 확인)') : localized(locale, 'Suite, target or case selection differs; no direct regression verdict is made.', '명세·대상 또는 케이스 범위가 달라 직접적인 회귀 판정은 하지 않습니다.'));
      if (before.selection || after.selection) console.log(localized(locale, 'This comparison includes selected cases only; omitted cases were not evaluated.', '이 비교에는 선택 실행이 포함되어 있습니다. 미선택 케이스는 검증되지 않았습니다.'));
      const previous = new Map(before.cases.map((item) => [item.id, item]));
      const current = new Map(after.cases.map((item) => [item.id, item]));
      for (const id of new Set([...previous.keys(), ...current.keys()])) {
        const baselineCase = previous.get(id);
        const currentCase = current.get(id);
        console.log(`${safeText(id)}: ${safeText(baselineCase?.status ?? localized(locale, 'not included', '미포함'))} → ${safeText(currentCase?.status ?? localized(locale, 'not included', '미포함'))}`);
        if (!sameSuiteAndTarget || !baselineCase || !currentCase) continue;
        const steps = compareCaseSteps(baselineCase, currentCase, true);
        if (steps.availability !== 'compared') continue;
        const common = steps.lastCommonPassedStepIndex === undefined ? localized(locale, 'none', '없음') : String(steps.lastCommonPassedStepIndex + 1);
        const difference = steps.firstDifferenceStepIndex === undefined ? localized(locale, 'none', '없음') : String(steps.firstDifferenceStepIndex + 1);
        console.log(localized(locale, `  Last common passed step: ${common}; first differing step: ${difference}`, `  마지막 공통 성공 단계: ${common}, 첫 결과 차이 단계: ${difference}`));
      }
      return;
    }
    if (command === 'doctor') {
      const [{ configSchema }, { readConfig }, { targetLabel }, { AGENT_INSTALL_COMMAND, MOBILE_INSTALL_COMMAND }] = await Promise.all([
        import('./schema.ts'), import('./workspace.ts'), import('./targets.ts'), import('./optional-deps.ts'),
      ]);
      const config = configSchema.parse(await readConfig(workspace));
      const keyStatus = (apiKeyEnv: string | undefined) => !apiKeyEnv
        ? localized(locale, 'key environment variable not configured', '키 환경 변수 미지정')
        : localized(locale, `${apiKeyEnv}: ${process.env[apiKeyEnv] ? 'set' : 'missing'}`, `${apiKeyEnv}: ${process.env[apiKeyEnv] ? '설정됨' : '누락'}`);
      for (const pkg of ['e2e', '@e2e-dev/web', 'playwright']) {
        console.log(`${pkg}: ${await installedVersion(pkg, locale)}`);
      }
      const mobileVersion = await optionalInstalledVersion('@e2e-dev/mobile', locale);
      const agentDeviceVersion = await optionalInstalledVersion('agent-device', locale);
      console.log(`@e2e-dev/mobile: ${mobileVersion && agentDeviceVersion
        ? mobileVersion
        : mobileVersion
          ? localized(locale, `${mobileVersion} (agent-device missing; install with: ${MOBILE_INSTALL_COMMAND})`, `${mobileVersion} (agent-device 미설치; 설치: ${MOBILE_INSTALL_COMMAND})`)
          : localized(locale, `not installed (optional; for mobile runs: ${MOBILE_INSTALL_COMMAND})`, `미설치 (선택 항목; 모바일 실행 시: ${MOBILE_INSTALL_COMMAND})`)}`);
      const aiVersion = await optionalInstalledVersion('ai', locale);
      const openAiCompatVersion = await optionalInstalledVersion('@ai-sdk/openai-compatible', locale);
      console.log(`ai: ${aiVersion && openAiCompatVersion
        ? aiVersion
        : aiVersion
          ? localized(locale, `${aiVersion} (@ai-sdk/openai-compatible missing; install with: ${AGENT_INSTALL_COMMAND})`, `${aiVersion} (@ai-sdk/openai-compatible 미설치; 설치: ${AGENT_INSTALL_COMMAND})`)
          : localized(locale, `not installed (optional; for act/assertAgent runs: ${AGENT_INSTALL_COMMAND})`, `미설치 (선택 항목; act/assertAgent 실행 시: ${AGENT_INSTALL_COMMAND})`)}`);
      const hasChromium = await chromiumInstalled();
      console.log(localized(locale, `Node: ${process.version}\nChromium: ${hasChromium ? 'installed' : 'missing (flow-qa browser install)'}\nTargets: ${Object.keys(config.targets).join(', ') || 'none'}\nPlanner model: ${config.planner ? 'configured' : 'not configured (prompt handoff available)'}\nAgent model: ${config.agent ? 'configured' : 'not configured (deterministic tests available)'}`, `Node: ${process.version}\nChromium: ${hasChromium ? '설치됨' : '미설치 (flow-qa browser install)'}\n대상: ${Object.keys(config.targets).join(', ') || '없음'}\n설계 모델: ${config.planner ? '연결 설정됨' : '미연결 (프롬프트 전달 가능)'}\n실행 모델: ${config.agent ? '연결 설정됨' : '미연결 (고정 조작 테스트 가능)'}`));
      if (config.planner) console.log(localized(locale, `Planner API key: ${keyStatus(config.planner.apiKeyEnv)}`, `설계 모델 API 키: ${keyStatus(config.planner.apiKeyEnv)}`));
      if (config.agent) console.log(localized(locale, `Agent API key: ${keyStatus(config.agent.apiKeyEnv)}`, `실행 모델 API 키: ${keyStatus(config.agent.apiKeyEnv)}`));
      const nativeTargets = Object.entries(config.targets).filter(([, target]) => target.kind === 'mobile');
      if (nativeTargets.length) {
        for (const [name, target] of nativeTargets) console.log(localized(locale, `Mobile target ${name}: ${targetLabel(target)}`, `모바일 대상 ${name}: ${targetLabel(target)}`));
        console.log(localized(locale, 'Mobile app/device readiness is checked when you run. Saving a target does not install or launch an app.', '모바일 앱·기기 준비 상태는 실행할 때 확인합니다. 대상 저장만으로 앱을 설치하거나 실행하지 않습니다.'));
      }
      return;
    }
    throw new Error(localized(locale, `Unknown command: ${command}`, `알 수 없는 명령: ${command}`));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Flow QA: ${safeText(localizeProductMessage(message, locale))}`); process.exitCode = 2;
  }
}
