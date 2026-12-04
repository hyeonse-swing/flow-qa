import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [device] = process.argv.slice(2);
assert.match(device ?? '', /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i,
  'Run npm run smoke:ios-tap -- <booted iPhone simulator UDID>.');
assert.equal(process.platform, 'darwin');
const cli = process.env.FLOWQA_BIN || fileURLToPath(new URL('../bin/flow-qa.mjs', import.meta.url));
const bundleId = `dev.flowqa.taps.${randomUUID().replaceAll('-', '')}`;
const temp = await mkdtemp(join(tmpdir(), 'flowqa-native-tap-'));
const app = join(temp, 'TapFixture.app');
const workspace = join(temp, 'workspace');
const source = fileURLToPath(new URL('../tests/fixtures/ios-tap/Fixture.swift', import.meta.url));
const simctl = (...args) => execFileSync('xcrun', ['simctl', ...args], { encoding: 'utf8', timeout: 30_000 });
const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim();
const cases = {
  schemaVersion: 'flow-qa/suite-1', platform: 'mobile', id: 'simulator-tap', title: 'Tap two controls exactly once',
  requirements: [{ id: 'R1', text: 'Both buttons react to their own tap.' }],
  cases: [{ id: 'C1', title: 'Tap by identifier and by role', requirementIds: ['R1'], steps: [
    { type: 'launchApp' },
    { type: 'assertText', locator: { by: 'testId', value: 'audit-result' }, expected: 'Ready' },
    { type: 'click', locator: { by: 'testId', value: 'finish-audit' } },
    { type: 'assertText', locator: { by: 'testId', value: 'audit-result' }, expected: 'First 1' },
    { type: 'click', locator: { by: 'role', value: 'button', name: 'Confirm' } },
    { type: 'assertText', locator: { by: 'testId', value: 'audit-result' }, expected: 'Completed 1,1' },
  ] }],
};

let installed = false;
try {
  await mkdir(app);
  await mkdir(join(workspace, 'cases'), { recursive: true });
  const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
  execFileSync('xcrun', ['--sdk', 'iphonesimulator', 'swiftc', '-parse-as-library', '-sdk', sdk,
    '-target', `${arch}-apple-ios18.0-simulator`, source, '-o', join(app, 'TapFixture')], { stdio: 'inherit', timeout: 60_000 });
  await writeFile(join(workspace, 'flowqa.config.json'), JSON.stringify({ schemaVersion: 'flow-qa/config-1',
    targets: { ios: { kind: 'mobile', platform: 'ios', bundleId, device } }, timeoutMs: 25_000, retries: 0 }));
  await writeFile(join(workspace, 'cases', 'tap.json'), JSON.stringify(cases));
  const runsRoot = join(workspace, '.flowqa', 'runs');
  const seen = new Set();
  const evidence = [];
  for (const mode of ['letterboxed', 'fullscreen']) {
    await writeFile(join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>TapFixture</string>
<key>CFBundleIdentifier</key><string>${bundleId}</string>
<key>CFBundleName</key><string>Flow QA Tap Fixture</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>${mode === 'fullscreen' ? '2' : '1'}</string>
<key>MinimumOSVersion</key><string>18.0</string>
<key>LSRequiresIPhoneOS</key><true/>
<key>UISupportedInterfaceOrientations</key><array><string>UIInterfaceOrientationPortrait</string></array>
${mode === 'fullscreen' ? '<key>UILaunchScreen</key><dict/>' : ''}
</dict></plist>`);
    simctl('install', device, app);
    installed = true;
    let exit = 0;
    try {
      execFileSync(process.execPath, [cli, 'run', 'cases/tap.json', '--target', 'ios', '--workspace', workspace, '--lang', 'en'],
        { encoding: 'utf8', timeout: 120_000, stdio: ['ignore', 'pipe', 'inherit'] });
    } catch (error) { exit = error.status ?? 2; }
    const runs = (await readdir(runsRoot)).filter(id => !id.startsWith('.') && !seen.has(id));
    assert.equal(runs.length, 1, mode);
    const [runId] = runs;
    seen.add(runId);
    const report = JSON.parse(await readFile(join(runsRoot, runId, 'qa-report.json'), 'utf8'));
    const [result] = report.cases;
    assert.equal(exit, 0, `${mode}: ${result?.attempts.at(-1)?.error?.message ?? report.errors.join(', ')}`);
    assert.equal(report.status, 'passed', mode);
    assert.deepEqual(result.attempts[0].steps.map(step => step.status), Array(6).fill('passed'), mode);
    evidence.push({ mode, status: report.status, runId, steps: 6 });
    simctl('uninstall', device, bundleId);
    installed = false;
  }
  console.log(JSON.stringify({ simulator: device, results: evidence }, null, 2));
} finally {
  try { if (installed) simctl('uninstall', device, bundleId); }
  finally { await rm(temp, { recursive: true, force: true }); }
}
