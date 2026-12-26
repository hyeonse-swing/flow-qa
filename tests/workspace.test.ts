import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import fs, { chmod, link, lstat, mkdir, mkdtemp, open, readdir, readlink, realpath, rename, rm, stat, symlink, unlink, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { Config } from '../src/schema.ts';
import { initWorkspace, readConfig, readSuite, sha256, verifySuiteSource, withConfigLock, writeConfig } from '../src/workspace.ts';

const windows = process.platform === 'win32';

function startWriter(source: string): ChildProcess {
  const moduleUrl = new URL('../src/workspace.ts', import.meta.url).href;
  return spawn(process.execPath, ['--input-type=module', '-e',
    `import { withConfigLock } from ${JSON.stringify(moduleUrl)};\n${source}`],
  { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
}

async function waitForWriter(child: ChildProcess, expected: string): Promise<void> {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const timeout = setTimeout(() => controller.abort(new Error(`Writer did not report ${expected}.`)), 15_000);
  try {
    const [message] = await Promise.race([
      once(child, 'message', options),
      once(child, 'exit', options).then(([code, signal]) => {
        throw new Error(`Writer exited before reporting ${expected} (code ${code}, signal ${signal}).`);
      }),
    ]);
    assert.equal(message, expected);
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

async function stopWriter(child: ChildProcess): Promise<void> {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, 'exit');
  child.kill('SIGKILL');
  await exited;
}

async function makeFileSymlink(target: string, alias: string): Promise<boolean> {
  try {
    await symlink(target, alias, 'file');
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (windows && (code === 'EPERM' || code === 'EACCES')) return false;
    throw error;
  }
}

test('configuration lock is released by the OS after a writer exits', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flow-qa-lock-exit-'));
  await initWorkspace(workspace);
  const child = startWriter(`await withConfigLock(${JSON.stringify(workspace)}, async () => {
      process.send('locked');
      await new Promise(() => setInterval(() => {}, 1000));
    });`);
  try {
    await waitForWriter(child, 'locked');
    await stopWriter(child);
    await withConfigLock(workspace, async () => {
      const settings = await readConfig(workspace);
      settings.retries = 2;
      await writeConfig(workspace, settings);
    });
    assert.equal((await readConfig(workspace)).retries, 2);
    const locks = (await readdir(join(workspace, '.flowqa'))).filter(name => name.startsWith('config-lock-'));
    assert.equal(locks.length, 1);
    if (!windows) assert.equal((await stat(join(workspace, '.flowqa', locks[0]!))).mode & 0o077, 0);
  } finally {
    await stopWriter(child);
    await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('configuration aliases share the same lock for updates to one target file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'flow-qa-config-alias-'));
  const first = join(root, 'first');
  const second = join(root, 'second');
  try {
    const shared = windows ? join(root, '공유 작업 공간') : root;
    if (windows) {
      await initWorkspace(shared);
      await symlink(shared, first, 'junction');
      await symlink(shared, second, 'junction');
    } else {
      const config = join(shared, 'shared.json');
      await initWorkspace(first);
      await initWorkspace(second);
      await rename(join(first, 'flowqa.config.json'), config);
      await unlink(join(second, 'flowqa.config.json'));
      await symlink(config, join(first, 'flowqa.config.json'));
      await symlink(config, join(second, 'flowqa.config.json'));
    }
    await Promise.all([first, second].map(async (workspace, index) => withConfigLock(workspace, async () => {
      const settings = await readConfig(workspace);
      settings.targets[`alias${index}`] = { url: `https://alias${index}.example.com`, description: '' };
      await new Promise(resolveDelay => setTimeout(resolveDelay, 80));
      await writeConfig(workspace, settings);
    })));
    const settings = await readConfig(first);
    assert.deepEqual(Object.keys(settings.targets).sort(), ['alias0', 'alias1', 'demo']);
    assert.equal((await readdir(join(shared, '.flowqa'))).filter(name => name.startsWith('config-lock-')).length, 1);
  } finally { await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('another local writer cannot release the first writer’s SQLite lock', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flow-qa-lock-overlap-'));
  await initWorkspace(workspace);
  let releaseFirst!: () => void;
  let firstEntered!: () => void;
  const holdFirst = new Promise<void>(resolveHold => { releaseFirst = resolveHold; });
  const enteredFirst = new Promise<void>(resolveEntered => { firstEntered = resolveEntered; });
  const first = withConfigLock(workspace, async () => { firstEntered(); await holdFirst; });
  await enteredFirst;
  const second = withConfigLock(workspace, async () => {});
  const child = startWriter(`process.send('started');
    await withConfigLock(${JSON.stringify(workspace)}, async () => process.send('entered'));
    process.disconnect();`);
  let childEntered = false;
  child.on('message', message => { if (message === 'entered') childEntered = true; });
  try {
    await waitForWriter(child, 'started');
    await new Promise(resolveDelay => setTimeout(resolveDelay, 250));
    assert.equal(childEntered, false);
    assert.equal(child.exitCode, null);
    assert.equal(child.signalCode, null);
    const exited = once(child, 'exit');
    releaseFirst();
    const [, , [code, signal]] = await Promise.all([first, second, exited]);
    assert.equal(code, 0, `Writer exited with signal ${signal}.`);
    assert.equal(childEntered, true);
  } finally {
    releaseFirst();
    await stopWriter(child);
    await Promise.allSettled([first, second]);
    await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

test('configuration lock refuses a linked file and leaves its destination untouched', async (t) => {
  const workspace = await mkdtemp(join(tmpdir(), 'flow-qa-lock-path-'));
  try {
    await initWorkspace(workspace);
    const target = join(workspace, 'unrelated.txt');
    await writeFile(target, 'keep this file');
    const config = await realpath(join(workspace, 'flowqa.config.json'));
    const lockFile = join(workspace, '.flowqa', `config-lock-${sha256(config)}.sqlite`);
    if (!await makeFileSymlink(target, lockFile)) {
      t.diagnostic('Windows host denied file symlinks. Check lock-file rejection with a hard link.');
      await link(target, lockFile);
    }
    await assert.rejects(withConfigLock(workspace, async () => {}), /ELOOP|Invalid configuration lock file/);
    assert.equal(await readFile(target, 'utf8'), 'keep this file');
    await unlink(lockFile);
    await mkdir(lockFile);
    const invalidDirectory = windows ? /EISDIR|EPERM|EACCES|Invalid configuration lock file/ : /EISDIR|Invalid configuration lock file/;
    await assert.rejects(withConfigLock(workspace, async () => {}), invalidDirectory);
  } finally { await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a missing configuration still advises initialization before acquiring a lock', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'flow-qa-missing-config-'));
  try {
    await assert.rejects(withConfigLock(workspace, async () => {}), /Run flow-qa init first/);
  } finally { await rm(workspace, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('init yields a runnable example and never overwrites existing user files', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-workspace-'));
  try {
    const created = await initWorkspace(dir);
    assert.equal(created.length, 5);
    const target = (await readConfig(dir)).targets.demo;
    assert.ok(target && target.kind !== 'mobile');
    assert.equal(target.url, 'http://127.0.0.1:4178');
    assert.equal((await readSuite(join(dir, 'cases/task-flow.json'))).cases.length, 3);
    const suite = await readSuite(join(dir, 'cases/task-flow.json'));
    await verifySuiteSource(suite, dir);
    await writeFile(join(dir, 'flows/task-flow.md'), 'User owned flow');
    assert.deepEqual(await initWorkspace(dir), []);
    assert.equal(await readFile(join(dir, 'flows/task-flow.md'), 'utf8'), 'User owned flow');
    await assert.rejects(verifySuiteSource(suite, dir), /STALE_SUITE/);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('existing ignore files remain intact while private run storage has its own ignore rule', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-ignore-'));
  try {
    await writeFile(join(dir, '.gitignore'), 'user-rule/\n');
    await initWorkspace(dir);
    assert.equal(await readFile(join(dir, '.gitignore'), 'utf8'), 'user-rule/\n');
    assert.equal(await readFile(join(dir, '.flowqa/.gitignore'), 'utf8'), '*\n');
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('config save replaces complete JSON and keeps private permissions', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-'));
  try {
    await initWorkspace(dir);
    const file = join(dir, 'flowqa.config.json');
    if (process.platform !== 'win32') await chmod(file, 0o644);
    const next = { ...await readConfig(dir), retries: 1 };
    await writeConfig(dir, next);
    assert.deepEqual(await readConfig(dir), next);
    assert.equal(await readFile(file, 'utf8'), `${JSON.stringify(next, null, 2)}\n`);
    assert.deepEqual((await readdir(dir)).filter((name) => name.startsWith('.flowqa-config-')), []);
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
    await unlink(file);
    const created = { ...next, retries: 2 };
    await writeConfig(dir, created);
    assert.deepEqual(await readConfig(dir), created);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('config save follows existing relative and absolute symlinks', async (t) => {
  for (const kind of ['relative', 'absolute'] as const) {
    await t.test(kind, async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-link-'));
      try {
        let workspace = join(dir, 'workspace');
        const targetDir = join(dir, 'target');
        await initWorkspace(workspace);
        await mkdir(targetDir);
        let alias = join(workspace, 'flowqa.config.json');
        let target = join(targetDir, 'actual-config.json');
        await rename(alias, target);
        const linkTarget = kind === 'relative' ? join('..', 'target', 'actual-config.json') : target;
        if (!await makeFileSymlink(linkTarget, alias)) {
          t.diagnostic('Windows host denied file symlinks. Check atomic save through a directory junction.');
          const canonical = join(targetDir, 'flowqa.config.json');
          await rename(target, canonical);
          target = canonical;
          workspace = join(dir, 'junction');
          await symlink(targetDir, workspace, 'junction');
          alias = workspace;
        }
        const initialLink = await readlink(alias);
        if (!windows) assert.equal(initialLink, linkTarget);
        const next = { ...await readConfig(workspace), retries: 1 };
        await writeConfig(workspace, next);
        assert.equal(await readlink(alias), initialLink);
        assert.deepEqual(await readConfig(workspace), next);
        assert.equal(await readFile(target, 'utf8'), `${JSON.stringify(next, null, 2)}\n`);
        assert.deepEqual((await readdir(targetDir)).filter((name) => name.startsWith('.flowqa-config-')), []);
      } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
    });
  }
});

test('config save leaves a dangling link intact', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-link-'));
  try {
    await initWorkspace(dir);
    const config = await readConfig(dir);
    const alias = join(dir, 'flowqa.config.json');
    await unlink(alias);
    if (!await makeFileSymlink('missing-config.json', alias)) {
      t.diagnostic('Windows host denied file symlinks. Check a dangling directory junction at the configuration path.');
      const destination = join(dir, 'missing-config');
      await mkdir(destination);
      await symlink(destination, alias, 'junction');
      await rm(destination, { recursive: true });
    }
    const initialLink = await readlink(alias);
    assert.equal((await lstat(alias)).isSymbolicLink(), true);
    await assert.rejects(writeConfig(dir, config), /symlink target does not exist/);
    assert.equal(await readlink(alias), initialLink);
    assert.deepEqual((await readdir(dir)).filter((name) => name.startsWith('.flowqa-config-')), []);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('config replacement retries a transient Windows lock without rewriting the temporary file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-rename-'));
  try {
    await initWorkspace(dir);
    const next = { ...await readConfig(dir), retries: 1 };
    const originalRename = fs.rename;
    const sources = new Set<Parameters<typeof originalRename>[0]>();
    let attempts = 0;
    t.mock.method(fs, 'rename', async (...args: Parameters<typeof originalRename>) => {
      sources.add(args[0]);
      if (++attempts === 1) throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
      return originalRename(...args);
    });
    if (windows) {
      await writeConfig(dir, next);
      assert.deepEqual(await readConfig(dir), next);
      assert.equal(attempts, 2);
    } else {
      await assert.rejects(writeConfig(dir, next), { code: 'EPERM' });
      assert.equal(attempts, 1);
    }
    assert.equal(sources.size, 1);
    assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('.flowqa-config-')), []);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('persistent replacement failures preserve the original config and remove the temporary file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-preserve-'));
  try {
    await initWorkspace(dir);
    const before = await readConfig(dir);
    const next = { ...before, retries: 1 };
    for (const code of ['EBUSY', 'ENOSPC']) {
      const error = Object.assign(new Error('replacement failed'), { code });
      const stub = t.mock.method(fs, 'rename', async () => { throw error; });
      try {
        await assert.rejects(writeConfig(dir, next), (reason) => reason === error);
        assert.equal(stub.mock.callCount(), windows && code === 'EBUSY' ? 6 : 1);
        assert.deepEqual(await readConfig(dir), before);
        assert.deepEqual((await readdir(dir)).filter(name => name.startsWith('.flowqa-config-')), []);
      } finally { stub.mock.restore(); }
    }
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('failed config sync preserves the old file and removes its temporary file', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-'));
  try {
    await initWorkspace(dir);
    const file = join(dir, 'flowqa.config.json');
    const before = await readFile(file, 'utf8');
    const probe = join(dir, 'probe');
    const handle = await open(probe, 'wx', 0o600);
    const fileHandlePrototype = Object.getPrototypeOf(handle) as { sync: typeof handle.sync };
    await handle.close();
    await unlink(probe);
    t.mock.method(fileHandlePrototype, 'sync', async () => { throw new Error('simulated sync failure'); });
    await assert.rejects(writeConfig(dir, { ...await readConfig(dir), retries: 1 }), /simulated sync failure/);
    assert.equal(await readFile(file, 'utf8'), before);
    assert.deepEqual((await readdir(dir)).filter((name) => name.startsWith('.flowqa-config-')), []);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('invalid circular config is rejected before creating a temporary file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'flow-qa-config-'));
  try {
    await initWorkspace(dir);
    const file = join(dir, 'flowqa.config.json');
    const before = await readFile(file, 'utf8');
    const invalid: Config & { self?: unknown } = await readConfig(dir);
    invalid.self = invalid;
    await assert.rejects(writeConfig(dir, invalid));
    assert.equal(await readFile(file, 'utf8'), before);
    assert.deepEqual((await readdir(dir)).filter((name) => name.startsWith('.flowqa-config-')), []);
  } finally { await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});
