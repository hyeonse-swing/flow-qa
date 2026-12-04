import { lstat, readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';

const CASE_PATH_PART = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}._ -]{0,159}$/u;

function isCasePathPart(part: string): boolean {
  return CASE_PATH_PART.test(part) && !part.includes('..') && !/[. ]$/.test(part);
}

export function isSavedCaseFile(file: string): boolean {
  return file.endsWith('.json') && file.split('/').every(isCasePathPart);
}

async function regularCaseEntry(path: string, directory: boolean): Promise<boolean> {
  try {
    const info = await lstat(path);
    return (directory ? info.isDirectory() : info.isFile()) && await realpath(path) === path;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
}

/** Resolve only local regular entries beneath a verified cases directory. */
export async function savedCaseFilePath(root: string, file: string): Promise<string | undefined> {
  if (!isSavedCaseFile(file)) return undefined;
  const parts = file.split('/');
  const name = parts.pop()!;
  let directory = root;
  for (const part of parts) {
    directory = join(directory, part);
    if (!await regularCaseEntry(directory, true)) return undefined;
  }
  const path = join(directory, name);
  return await regularCaseEntry(path, false) ? path : undefined;
}

/** Use forward slashes in the CLI and UI library on every platform. */
export async function* savedCaseFiles(root: string, prefix = ''): AsyncGenerator<string> {
  const directory = join(root, prefix);
  let entries;
  try {
    if (!await regularCaseEntry(directory, true)) return;
    entries = await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (prefix && ['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  }
  for (const item of entries) {
    if (!isCasePathPart(item.name)) continue;
    const file = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.isDirectory()) yield* savedCaseFiles(root, file);
    if (item.isFile() && file.endsWith('.json')) yield file;
  }
}
