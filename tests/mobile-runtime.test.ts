import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { acquireMobileDevice, checkMobileApp, checkMobileAppWith, mobileReadiness, type MobileDevice } from '../src/mobile-runtime.ts';
import { targetSchema } from '../src/schema.ts';

const target = targetSchema.parse({ kind: 'mobile', platform: 'ios', bundleId: 'com.example.app', device: 'iPhone' });
if (target.kind !== 'mobile') throw new Error('Expected mobile test target.');

test('readiness and the native engine use the same agent-device daemon version', () => {
  const flow = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const mobile = JSON.parse(readFileSync(new URL('../node_modules/@e2e-dev/mobile/package.json', import.meta.url), 'utf8'));
  assert.equal(flow.dependencies['@e2e-dev/mobile'], undefined);
  assert.equal(flow.dependencies['agent-device'], undefined);
  assert.equal(flow.dependencies['ai'], undefined);
  assert.equal(flow.dependencies['@ai-sdk/openai-compatible'], undefined);
  assert.equal(flow.peerDependencies['@e2e-dev/mobile'], mobile.version);
  assert.equal(flow.peerDependencies['agent-device'], mobile.dependencies['agent-device']);
  assert.equal(flow.peerDependenciesMeta['@e2e-dev/mobile']?.optional, true);
  assert.equal(flow.peerDependenciesMeta['agent-device']?.optional, true);
  assert.equal(flow.peerDependenciesMeta['ai']?.optional, true);
  assert.equal(flow.peerDependenciesMeta['@ai-sdk/openai-compatible']?.optional, true);
  assert.equal(flow.devDependencies['@e2e-dev/mobile'], mobile.version);
  assert.equal(flow.devDependencies['agent-device'], mobile.dependencies['agent-device']);
});

test('Android app preflight classifies adb package responses across platforms', async () => {
  const android = targetSchema.parse({ kind: 'mobile', platform: 'android', bundleId: 'com.example.missing', device: 'emulator-5580' });
  if (android.kind !== 'mobile') throw new Error('Expected Android target.');
  const stub = async (_file: string, args: readonly string[]) => {
    const bundleId = args.at(-1);
    if (bundleId === 'com.example.installed') return { stdout: 'package:/data/app/installed.apk\r\n' };
    if (bundleId === 'com.example.empty') return { stdout: '' };
    if (bundleId === 'com.example.missing') throw Object.assign(new Error('exit 1'), { code: 1, stdout: '', stderr: '' });
    if (bundleId === 'com.example.error') throw Object.assign(new Error('offline'), { code: 1, stdout: '', stderr: 'device offline\n' });
    throw Object.assign(new Error('exit 2'), { code: 2, stdout: '', stderr: '' });
  };
  const status = (bundleId: string) => checkMobileAppWith({ ...android, bundleId }, 'emulator-5580', stub);
  assert.equal(await status('com.example.installed'), 'installed');
  assert.equal(await status('com.example.missing'), 'missing');
  assert.equal(await status('com.example.empty'), 'missing');
  assert.equal(await status('com.example.error'), 'unknown');
  assert.equal(await status('com.example.exit2'), 'unknown');
});

test('Android app preflight recognizes adb package absence without hiding command failures', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'flow-qa-adb-'));
  const originalPath = process.env.PATH;
  const windows = process.platform === 'win32';
  const adb = join(directory, 'adb');
  const run = promisify(execFile);
  let check = checkMobileApp;
  try {
    writeFileSync(adb, `#!/usr/bin/env node
const [flag, device, shell, manager, operation, bundleId, ...extra] = process.argv.slice(2);
if (flag !== '-s' || device !== 'emulator-5580' || shell !== 'shell' || manager !== 'pm' || operation !== 'path' || extra.length)
  process.exit(3);
if (bundleId === 'com.example.installed') console.log('package:/data/app/installed.apk');
else if (bundleId === 'com.example.error') {
  console.error('device offline');
  process.exitCode = 1;
} else if (bundleId === 'com.example.missing') process.exitCode = 1;
else if (bundleId !== 'com.example.empty') process.exitCode = 2;
`);
    if (windows) {
      // Start a real child process without requiring an installed Android SDK or a shell shim.
      check = (target, device) => checkMobileAppWith(target, device, (file, args, options) => {
        assert.equal(file, 'adb');
        return run(process.execPath, [adb, ...args], options);
      });
    } else {
      chmodSync(adb, 0o755);
      process.env.PATH = [directory, originalPath].filter(Boolean).join(delimiter);
    }
    const android = targetSchema.parse({ kind: 'mobile', platform: 'android', bundleId: 'com.example.missing', device: 'emulator-5580' });
    if (android.kind !== 'mobile') throw new Error('Expected Android target.');
    const status = (bundleId: string) => check({ ...android, bundleId }, 'emulator-5580');
    assert.equal(await status('com.example.installed'), 'installed');
    assert.equal(await status('com.example.missing'), 'missing');
    assert.equal(await status('com.example.empty'), 'missing');
    assert.equal(await status('com.example.error'), 'unknown');
    assert.equal(await status('com.example.exit2'), 'unknown');
  } finally {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('read-only readiness requires the explicitly named booted device', async () => {
  let calls = 0;
  const list = async (platform: string): Promise<MobileDevice[]> => {
    calls++;
    assert.equal(platform, 'ios');
    return [{ platform: 'ios', id: 'UDID-1', name: 'iPhone', booted: true }];
  };
  assert.deepEqual(await mobileReadiness(target, list), { ready: true, deviceId: 'UDID-1', sdkDevice: 'iPhone' });
  assert.equal(calls, 1);
  assert.deepEqual(await mobileReadiness({ ...target, device: 'UDID-1' }, list), { ready: true, deviceId: 'UDID-1', sdkDevice: 'iPhone' });
  assert.deepEqual(await mobileReadiness({ ...target, device: 'missing' }, list),
    { ready: false, reason: 'Selected mobile device is unavailable or not booted.' });
  assert.deepEqual(await mobileReadiness(target, async () => [{ platform: 'ios', id: 'UDID-1', name: 'iPhone', booted: false }]),
    { ready: false, reason: 'Selected mobile device is unavailable or not booted.' });
});

test('readiness blocks ambiguous names, claims and unavailable inventory', async () => {
  const duplicate = [
    { platform: 'ios', id: 'UDID-1', name: 'iPhone', booted: true },
    { platform: 'ios', id: 'UDID-2', name: 'iPhone', booted: true },
  ];
  assert.deepEqual(await mobileReadiness(target, async () => duplicate),
    { ready: false, reason: 'Selected mobile device name is ambiguous. Use an ID.' });
  assert.deepEqual(await mobileReadiness({ ...target, device: 'UDID-2' }, async () => duplicate),
    { ready: false, reason: 'Selected mobile device cannot be uniquely addressed by this runtime.' });
  assert.deepEqual(await mobileReadiness(target, async () => [{ ...duplicate[0]!, claimedBy: { session: 'other', workspace: '/tmp/other' } }]),
    { ready: false, reason: 'Selected mobile device is in use.' });
  assert.deepEqual(await mobileReadiness(target, async () => { throw new Error('No SDK'); }),
    { ready: false, reason: 'Mobile runtime or device inventory is unavailable.' });
});

test('SDK selector uses supported simulator IDs or a unique physical-device name', async () => {
  const iosId = '01234567-89AB-CDEF-0123-456789ABCDEF';
  assert.deepEqual(await mobileReadiness(target, async () => [{ platform: 'ios', id: iosId, name: 'iPhone', booted: true }]),
    { ready: true, deviceId: iosId, sdkDevice: iosId });
  const android = targetSchema.parse({ kind: 'mobile', platform: 'android', bundleId: 'com.example.app', device: 'R58N123' });
  if (android.kind !== 'mobile') throw new Error('Expected Android target.');
  const phone: MobileDevice = { platform: 'android', id: 'android:R58N123', name: 'Pixel 9', identifiers: { serial: 'R58N123' }, booted: true };
  assert.deepEqual(await mobileReadiness(android, async () => [phone]),
    { ready: true, deviceId: phone.id, sdkDevice: 'Pixel 9' });
  assert.deepEqual(await mobileReadiness(android, async () => [phone, { ...phone, id: 'android:R58N456', identifiers: { serial: 'R58N456' } }]),
    { ready: false, reason: 'Selected mobile device cannot be uniquely addressed by this runtime.' });
  assert.deepEqual(await mobileReadiness(android, async () => [phone, { ...phone, id: 'android:R58N456', name: 'pixel_9', identifiers: { serial: 'R58N456' } }]),
    { ready: false, reason: 'Selected mobile device cannot be uniquely addressed by this runtime.' });
  const emulator = { ...phone, id: 'emulator-5554', name: 'Pixel', identifiers: { serial: 'emulator-5554' } };
  assert.deepEqual(await mobileReadiness({ ...android, device: 'emulator-5554' }, async () => [emulator]),
    { ready: true, deviceId: 'emulator-5554', sdkDevice: 'emulator-5554' });
});

test('in-process lock uses canonical platform and device ID and releases', () => {
  const release = acquireMobileDevice('ios', 'UDID-1');
  assert.ok(release);
  assert.equal(acquireMobileDevice('ios', 'UDID-1'), undefined);
  const androidRelease = acquireMobileDevice('android', 'UDID-1');
  assert.ok(androidRelease);
  release();
  const reacquired = acquireMobileDevice('ios', 'UDID-1');
  assert.ok(reacquired);
  reacquired();
  androidRelease();
});
