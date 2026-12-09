import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Target } from './schema.ts';

export type MobileTarget = Extract<Target, { kind: 'mobile' }>;

export interface MobileDevice {
  platform: string;
  id: string;
  name: string;
  booted?: boolean;
  identifiers?: { udid?: string; serial?: string };
  claimedBy?: { session: string; workspace: string };
}

export type ListMobileDevices = (platform: MobileTarget['platform']) => Promise<readonly MobileDevice[]>;
export type MobileReadiness = { ready: true; deviceId: string; sdkDevice: string } | { ready: false; reason: string };
export type CheckMobileApp = (target: MobileTarget, sdkDevice: string) => Promise<'installed' | 'missing' | 'unknown'>;

const INVENTORY_TIMEOUT_MS = 10_000;
const IOS_UDID = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i;
const ANDROID_EMULATOR = /^emulator-\d+$/;
const activeDevices = new Set<string>();
const execFileAsync = promisify(execFile);

export function isIosSimulatorId(value: string): boolean { return IOS_UDID.test(value); }

// agent-device's --device name lookup is case-insensitive and treats _ as a space.
const normalizedName = (value: string): string => value.replaceAll('_', ' ').replace(/\s+/g, ' ').trim().toLowerCase();

export const MOBILE_PACKAGES_MISSING_MESSAGE = 'Mobile runtime packages (@e2e-dev/mobile, agent-device) are not installed. Reinstall @ihyeon/flow-qa to run mobile tests.';

class MissingMobilePackagesError extends Error {}

function isModuleNotFound(error: unknown): boolean {
  const code = (error as { code?: unknown })?.code;
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND';
}

async function localDevices(platform: MobileTarget['platform']): Promise<readonly MobileDevice[]> {
  // Resolve both packages only when a user starts a native run. Listing devices
  // reads the local inventory; it does not boot a simulator or install an app.
  try {
    await import('@e2e-dev/mobile');
    const { createAgentDeviceClient } = await import('agent-device');
    return createAgentDeviceClient().devices.list({ platform });
  } catch (error) {
    if (isModuleNotFound(error)) throw new MissingMobilePackagesError(MOBILE_PACKAGES_MISSING_MESSAGE);
    throw error;
  }
}

async function boundedInventory(list: ListMobileDevices, platform: MobileTarget['platform']): Promise<readonly MobileDevice[]> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      list(platform),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Mobile device inventory timed out.')), INVENTORY_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** A read-only gate before e2e's prepare hook, which otherwise may boot a device. */
export async function mobileReadiness(target: MobileTarget, listDevices: ListMobileDevices = localDevices): Promise<MobileReadiness> {
  let inventory: readonly MobileDevice[];
  try { inventory = await boundedInventory(listDevices, target.platform); }
  catch (error) {
    if (error instanceof MissingMobilePackagesError) return { ready: false, reason: error.message };
    return { ready: false, reason: 'Mobile runtime or device inventory is unavailable.' };
  }

  const platformDevices = inventory.filter((device) => device.platform === target.platform);
  const ids = platformDevices.filter((device) => device.id === target.device
    || device.identifiers?.udid === target.device || device.identifiers?.serial === target.device);
  const matches = ids.length ? ids : platformDevices.filter((device) => device.name === target.device);
  if (matches.length > 1) return { ready: false, reason: 'Selected mobile device name is ambiguous. Use an ID.' };
  const selected = matches[0];
  if (!selected || selected.booted !== true) return { ready: false, reason: 'Selected mobile device is unavailable or not booted.' };
  if (selected.claimedBy) return { ready: false, reason: 'Selected mobile device is in use.' };
  // The installed mobile engine recognizes only simulator UDIDs and emulator
  // serials as IDs. Other identifiers must be passed as an unambiguous name.
  const nativeId = target.platform === 'ios' ? selected.identifiers?.udid ?? selected.id : selected.identifiers?.serial ?? selected.id;
  const acceptsId = target.platform === 'ios' ? isIosSimulatorId(nativeId) : ANDROID_EMULATOR.test(nativeId);
  const sdkDevice = acceptsId ? nativeId : selected.name;
  if (!sdkDevice || (!acceptsId && platformDevices.filter((device) => normalizedName(device.name) === normalizedName(selected.name)).length > 1)) {
    return { ready: false, reason: 'Selected mobile device cannot be uniquely addressed by this runtime.' };
  }
  return { ready: true, deviceId: selected.id, sdkDevice };
}

/** Check only virtual devices whose installed apps can be queried without launching the app. */
export async function checkMobileAppWith(
  target: MobileTarget,
  sdkDevice: string,
  runCommand: (file: string, args: readonly string[], options: { timeout: number; maxBuffer: number }) => Promise<{ stdout: string }> = execFileAsync,
): Promise<'installed' | 'missing' | 'unknown'> {
  if (target.platform === 'ios' && isIosSimulatorId(sdkDevice)) {
    try {
      await runCommand('xcrun', ['simctl', 'get_app_container', sdkDevice, target.bundleId, 'app'], { timeout: 10_000, maxBuffer: 64 * 1024 });
      return 'installed';
    } catch (error) {
      const result = error as { code?: number | string; stderr?: string };
      return result.code === 2 && /No such file or directory/i.test(result.stderr ?? '') ? 'missing' : 'unknown';
    }
  }
  if (target.platform === 'android' && ANDROID_EMULATOR.test(sdkDevice)) {
    try {
      const { stdout } = await runCommand('adb', ['-s', sdkDevice, 'shell', 'pm', 'path', target.bundleId], { timeout: 10_000, maxBuffer: 64 * 1024 });
      return stdout.split(/\r?\n/).some((line) => line.startsWith('package:')) ? 'installed' : stdout.trim() === '' ? 'missing' : 'unknown';
    } catch (error) {
      // Android's `pm path` exits 1 with no output when a package is absent.
      // ADB and package-manager failures include diagnostics or another code.
      const result = error as { code?: number | string; stdout?: string; stderr?: string };
      return result.code === 1 && !result.stdout?.trim() && !result.stderr?.trim() ? 'missing' : 'unknown';
    }
  }
  return 'unknown';
}

/** Check only virtual devices whose installed apps can be queried without launching the app. */
export const checkMobileApp: CheckMobileApp = (target, sdkDevice) => checkMobileAppWith(target, sdkDevice);

/** Avoid simultaneous runs on the same device within this process. */
export function acquireMobileDevice(platform: MobileTarget['platform'], deviceId: string): (() => void) | undefined {
  const key = JSON.stringify([platform, deviceId]);
  if (activeDevices.has(key)) return undefined;
  activeDevices.add(key);
  return () => { activeDevices.delete(key); };
}
