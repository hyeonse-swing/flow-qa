import assert from 'node:assert/strict';
import test from 'node:test';
import type { CaptureSnapshotResult, Rect } from 'agent-device';
import { defineEngine, type LocatorExpression, type OperationContext } from 'e2e/engine';
import { withIosSimulatorTaps } from '../src/ios-simulator-tap.ts';

const full = { x: 0, y: 0, width: 393, height: 852 };
const clipped = { x: 0, y: 131.25, width: 320, height: 348.75 };
const onDisplay = { x: 0, y: 131.25, width: 393, height: 589.5 };
const legacy = { x: 0, y: 0, width: 320, height: 480 };
const button = { x: 40, y: 170, width: 240, height: 100 };
const displayedButton = { x: 49.125, y: 340.03125, width: 294.75, height: 122.8125 };
const bundleId = 'dev.flowqa.ios-tap';
const query: LocatorExpression = { kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'finish', exact: true } } };

async function engineFor(app: Rect, visible = true) {
  const taps: unknown[] = [];
  let screenshots = 0;
  let nextRef = 0;
  const engine = defineEngine({
    name: 'mobile', version: 'test', spiVersion: 1, platform: 'ios',
    observe: async () => ({ root: { ref: { id: 'root', revision: '' } }, viewport: full }),
    async locate() {
      return [{ role: 'button', name: 'Finish', testId: 'finish', rect: button, ref: { id: String(++nextRef), revision: '' } }];
    },
    async perform(ref) { taps.push(ref.id); },
    actions: ['tap'],
    async performAt(point) { taps.push(point); },
    pointerActions: ['tap'],
  });
  const wrapped = withIosSimulatorTaps(engine, 'test-session', bundleId, name => {
    assert.equal(name, 'test-session-0');
    return { capture: {
      async snapshot({ raw, depth } = {}) {
        return {
          appBundleId: bundleId, presentedSurface: 'unknown', identifiers: {},
          nodes: [
            { type: 'Application', index: 0, depth: 0, rect: raw ? legacy : app },
            ...(raw ? [{ type: 'Window', index: 1, depth: 1, rect: legacy }] : []),
            ...(!depth ? [{ type: 'Button', index: 2, depth: 2, label: 'Finish', identifier: 'finish',
              rect: app === onDisplay ? displayedButton : button, hittable: visible }] : []),
          ],
        } as CaptureSnapshotResult;
      },
      async screenshot(options = {}) {
        screenshots++;
        return { path: options.path!, logicalWidth: full.width, logicalHeight: full.height, displayRotation: 'portrait', identifiers: {} };
      },
    } };
  });
  const signal = new AbortController().signal;
  const operation: OperationContext = { runId: 'run', attemptId: 'attempt', origin: 'test', timeoutMs: 3000, signal };
  await wrapped.init!({ signal, runId: 'run', targetName: 'ios', projectRoot: '.', app: { bundleId },
    env: {}, headed: false, workerSlot: 0, log() {} });
  const [node] = await wrapped.locate!(query, operation);
  return {
    taps,
    screenshots: () => screenshots,
    tap: () => wrapped.perform!(node!.ref, { kind: 'tap' }, operation),
  };
}

test('letterboxed iOS button is sent once to its on-display centre', async () => {
  const fixture = await engineFor(clipped);
  await fixture.tap();
  assert.deepEqual(fixture.taps, [{ x: 197, y: 401 }]);
  assert.equal(fixture.screenshots(), 1);
});

test('letterboxed iOS also reconciles a projected snapshot in display points', async () => {
  const fixture = await engineFor(onDisplay);
  await fixture.tap();
  assert.deepEqual(fixture.taps, [{ x: 197, y: 401 }]);
});

test('full-screen iOS uses a fresh native locator tap without conversion', async () => {
  const fixture = await engineFor(full);
  await fixture.tap();
  assert.deepEqual(fixture.taps, ['2']);
  assert.equal(fixture.screenshots(), 0);
});

test('letterboxed iOS tap does not dispatch when the element is no longer hittable', async () => {
  const fixture = await engineFor(clipped, false);
  await assert.rejects(fixture.tap(), { code: 'NODE_STALE' });
  assert.deepEqual(fixture.taps, []);
});
