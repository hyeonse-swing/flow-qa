import { defineEngine, EngineError, type EngineHandle } from 'e2e/engine';

/** e2e captures screenshots on failure whenever the engine exposes the capability. */
export function withoutLocalScreenshots(engine: EngineHandle): EngineHandle {
  const { capabilities: _capabilities, artifacts, ...hooks } = engine;
  if (!artifacts) return engine;
  return defineEngine({
    ...hooks,
    artifacts: {
      ...artifacts,
      async screenshot() {
        throw new EngineError('UNSUPPORTED_CAPABILITY', 'Screenshot capture is disabled for this run.', { retryable: false });
      },
    },
  });
}
