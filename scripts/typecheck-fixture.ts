import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tscPath } from './typescript.ts';

export function assertFixtureTypechecks(source: string, name = 'fixture.ts'): void {
  // Keep the generated file one level below the root so it can resolve the
  // same dependencies and relative imports as fixtures in tests/.
  const dir = mkdtempSync(fileURLToPath(new URL('../.flowqa-typecheck-', import.meta.url)));
  try {
    writeFileSync(path.join(dir, name), source);
    const project = path.join(dir, 'tsconfig.json');
    writeFileSync(project, JSON.stringify({
      extends: '../tsconfig.json',
      files: [name],
      include: [],
    }));
    const result = spawnSync(process.execPath, [tscPath, '--project', project, '--pretty', 'false'], {
      encoding: 'utf8',
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
