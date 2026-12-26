import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { API, SymbolFlags } from 'typescript/sync';
import { tscPath } from './typescript.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
const result = spawnSync(process.execPath, [tscPath, '--project', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
await cp(new URL('../src/ui/public/', import.meta.url), new URL('../dist/src/ui/public/', import.meta.url), { recursive: true });
const designSystemDist = path.dirname(fileURLToPath(import.meta.resolve('@hyeonse/design-system/preferences')));
const designSystemOutput = new URL('../dist/src/ui/design-system/', import.meta.url);
await mkdir(designSystemOutput, { recursive: true });
for (const asset of ['tokens.css', 'components.css', 'preferences.js']) {
  await cp(path.join(designSystemDist, asset), new URL(asset, designSystemOutput));
}
await cp(path.join(designSystemDist, '..', 'LICENSE'), new URL('LICENSE', designSystemOutput));
await mkdir(new URL('../dist/bin/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/bin/flow-qa.mjs', import.meta.url), '#!/usr/bin/env node\nimport { main } from "../src/cli.js";\nawait main(process.argv.slice(2));\n', { mode: 0o755 });

function buildCjsDeclarations() {
  const api = new API();
  try {
    const { options } = api.parseConfigFile(path.join(root, 'tsconfig.build.json'));
    const indexPath = path.join(root, 'src', 'index.ts');
    const program = api.createProgram([indexPath], { ...options, noEmit: true });
    try {
      const { checker } = program.getProject();
      const sourceFile = program.getSourceFile(indexPath);
      if (!sourceFile) throw new Error(`Unable to load ${indexPath}`);
      const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
      if (!moduleSymbol) throw new Error(`Unable to inspect exports of ${indexPath}`);
      const esmRef = "import('../src/index.js', { with: { 'resolution-mode': 'import' } })";
      const lines = ['// Auto-generated CommonJS type declarations for @ihyeon/flow-qa'];

      for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
        const target = (symbol.flags & SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol;
        if (target.flags & SymbolFlags.Value) {
          lines.push(`export declare const ${symbol.name}: typeof ${esmRef}.${symbol.name};`);
        }
        if (target.flags & SymbolFlags.Type) {
          const typeParameters = target.declarations
            .map((declaration) => declaration.resolve().typeParameters)
            .find((parameters) => parameters?.length);
          const params = typeParameters?.length
            ? `<${typeParameters.map((param) => api.printer.printNode(param)).join(', ')}>`
            : '';
          const args = typeParameters?.length
            ? `<${typeParameters.map((param) => param.name.text).join(', ')}>`
            : '';
          lines.push(`export type ${symbol.name}${params} = ${esmRef}.${symbol.name}${args};`);
        }
      }
      return `${lines.join('\n')}\n`;
    } finally {
      program.dispose();
    }
  } finally {
    api.close();
  }
}

await mkdir(new URL('../dist/cjs/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/cjs/index.cjs', import.meta.url), "'use strict';\nmodule.exports = require('../src/index.js');\n");
await writeFile(new URL('../dist/cjs/index.d.cts', import.meta.url), buildCjsDeclarations());
console.log('Built CLI, local UI, CJS entry, and demo into dist/.');
