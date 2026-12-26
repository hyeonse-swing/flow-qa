import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const manifest = new URL(import.meta.resolve('typescript/package.json'));
const { bin } = JSON.parse(readFileSync(manifest, 'utf8')) as { bin: { tsc: string } };
export const tscPath = fileURLToPath(new URL(bin.tsc, manifest));
