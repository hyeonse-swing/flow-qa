import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentDeviceClient, type CaptureSnapshotResult, type Rect } from 'agent-device';
import { defineEngine, EngineError, type EngineHandle, type LocatorExpression, type OperationContext, type SemanticNode } from 'e2e/engine';

type Size = { width: number; height: number };
type Transform = { scale: number; top: number; window: Rect; coordinates: 'app' | 'display' };
type TapClient = { capture: Pick<ReturnType<typeof createAgentDeviceClient>['capture'], 'snapshot' | 'screenshot'> };

// In iPhone compatibility mode XCTest reports a 320x480 window. The ordinary
// snapshot clips that window at the on-display top inset but keeps node bounds
// in app points. Require both observations and the measured display to agree.
export function legacyTapTransform(app: Rect, window: Rect, display: Size): Transform | undefined {
  if (window.x !== 0 || window.y !== 0 || window.width !== 320 || window.height !== 480
    || app.x !== 0 || app.y <= 0) return;
  const scale = display.width / window.width;
  const top = (display.height - window.height * scale) / 2;
  if (!Number.isFinite(top) || scale < 1 || top <= 0 || !near(top, app.y)) return;
  if (near(app.width, display.width) && near(app.height, window.height * scale)) {
    return { scale, top, window, coordinates: 'display' };
  }
  if (near(app.width, window.width) && near(app.y + app.height, window.height)) {
    return { scale, top, window, coordinates: 'app' };
  }
}

function toDisplay(rect: Rect, transform: Transform): Rect {
  const { scale, top } = transform;
  return { x: rect.x * scale, y: top + rect.y * scale, width: rect.width * scale, height: rect.height * scale };
}

function translatedTapPoint(rect: Rect, transform: Transform) {
  const display = transform.coordinates === 'app' ? toDisplay(rect, transform) : rect;
  const x = display.x + display.width / 2;
  const y = display.y + display.height / 2;
  if (!Object.values(rect).every(Number.isFinite) || rect.width <= 0 || rect.height <= 0
    || x < 0 || y < transform.top || x >= transform.window.width * transform.scale
    || y >= transform.top + transform.window.height * transform.scale) return;
  return { x: Math.round(x), y: Math.round(y) };
}

function application(snapshot: CaptureSnapshotResult, bundleId: string): Rect | undefined {
  if (snapshot.appBundleId !== bundleId || snapshot.presentedSurface === 'presented'
    || (snapshot.keyboard && snapshot.keyboard.kind !== 'absent')) return;
  return snapshot.nodes.find(node => node.type === 'Application' && node.depth === 0)?.rect;
}

function near(a: number, b: number): boolean { return Math.abs(a - b) <= 1; }

function sameRect(a: Rect | undefined, b: Rect): boolean {
  return a !== undefined && near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);
}

function stale(): EngineError {
  return new EngineError('NODE_STALE', 'The iOS tap target moved or changed before dispatch.', { retryable: true });
}

/** Keep e2e's ordinary selector tap unless this local simulator shows the legacy transform. */
export function withIosSimulatorTaps(engine: EngineHandle, session: string, bundleId: string,
  clientFor: (session: string) => TapClient = name => createAgentDeviceClient({ session: name, daemonLifecycle: 'attach' })): EngineHandle {
  const { capabilities: _capabilities, ...hooks } = engine;
  const locate = engine.locate!;
  const perform = engine.perform!;
  const performAt = engine.performAt!;
  let client: TapClient;
  let previous: { expression: LocatorExpression; node: SemanticNode } | undefined;
  let display: Size | undefined;

  return defineEngine({
    ...hooks,
    async init(info) {
      client = clientFor(`${session}-${info.workerSlot}`);
      display = undefined;
      await engine.init?.(info);
    },
    async locate(expression, operation) {
      const matches = await locate(expression, operation);
      previous = matches.length === 1 ? { expression, node: matches[0]! } : undefined;
      return matches;
    },
    async perform(ref, action, operation) {
      const initial = previous;
      if (action.kind !== 'tap' || operation.origin !== 'test' || initial?.node.ref.id !== ref.id
        || !initial.node.rect || initial.node.states?.disabled || initial.node.states?.hidden
        || initial.node.role === 'switch' || initial.node.role === 'checkbox') return perform(ref, action, operation);

      const deadline = Date.now() + operation.timeoutMs;
      const remaining = (): OperationContext => {
        operation.signal.throwIfAborted();
        const timeoutMs = deadline - Date.now();
        if (timeoutMs <= 0) throw new EngineError('OPERATION_TIMEOUT', 'iOS tap ran out of time before dispatch.', { retryable: false });
        return { ...operation, timeoutMs };
      };
      const currentNode = async () => {
        const matches = await locate(initial.expression, remaining());
        const node = matches.length === 1 ? matches[0] : undefined;
        if (!node || node.role !== initial.node.role || node.testId !== initial.node.testId || node.name !== initial.node.name
          || node.text !== initial.node.text || node.states?.disabled || node.states?.hidden) throw stale();
        return node;
      };
      const originalTap = async () => perform((await currentNode()).ref, action, remaining());
      const snapshot = (raw: boolean, depth?: number) => client.capture.snapshot({
        raw, depth, noRecord: true, observeOnly: true, timeoutMs: remaining().timeoutMs,
      });
      const app = application(await snapshot(false, 1), bundleId);
      if (!app || app.x !== 0 || app.y <= 0) return originalTap();

      const raw = await snapshot(true, 2);
      const windows = raw.nodes.filter(node => node.type === 'Window');
      const window = windows.length === 1 ? windows[0]?.rect : undefined;
      if (raw.appBundleId !== bundleId || !window || window.width !== 320 || window.height !== 480) {
        return originalTap();
      }
      if (!display) {
        const directory = await mkdtemp(join(tmpdir(), 'flow-qa-ios-'));
        try {
          const shot = await client.capture.screenshot({ path: join(directory, 'screen.png') });
          if (shot.displayRotation === 'portrait' && shot.logicalWidth && shot.logicalHeight) {
            display = { width: shot.logicalWidth, height: shot.logicalHeight };
          }
        } finally {
          await rm(directory, { recursive: true, force: true });
        }
      }
      const transform = display && legacyTapTransform(app, window, display);
      if (!transform) return originalTap();

      // The original locator was unique. Confirm it still has one hittable
      // node at the same bounds and the same viewport after the geometry reads.
      const latest = await snapshot(false);
      const latestApp = application(latest, bundleId);
      const latestTransform = latestApp && display && legacyTapTransform(latestApp, window, display);
      if (!latestTransform || latest.truncated) throw stale();
      const originalRect = initial.node.rect;
      const candidates = latest.nodes.filter(node => node.rect
        && (initial.node.testId ? node.identifier === initial.node.testId : node.label === initial.node.name)
        && (sameRect(node.rect, originalRect) || (latestTransform.coordinates === 'display'
          ? sameRect(node.rect, toDisplay(originalRect, latestTransform))
          : sameRect(toDisplay(node.rect, latestTransform), originalRect))));
      const node = candidates.length === 1 ? candidates[0] : undefined;
      const point = node?.rect && translatedTapPoint(node.rect, latestTransform);
      if (!point || !node?.hittable || node.enabled === false) throw stale();
      return performAt(point, { kind: 'tap' }, remaining());
    },
  });
}
