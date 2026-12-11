import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
await rm(new URL('../dist/', import.meta.url), { recursive: true, force: true });
const compiler = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
const result = spawnSync(process.execPath, [compiler, '--project', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' });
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
  const configPath = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.build.json');
  if (!configPath) throw new Error('Unable to locate tsconfig.build.json');
  const configFile = ts.readConfigFile(configPath, ts.sys.readFile);
  if (configFile.error) throw new Error(ts.flattenDiagnosticMessageText(configFile.error.messageText, '\n'));
  const parsed = ts.parseJsonConfigFileContent(configFile.config, ts.sys, root);
  const indexPath = path.join(root, 'src', 'index.ts');
  const program = ts.createProgram([indexPath], { ...parsed.options, noEmit: true });
  const checker = program.getTypeChecker();
  const sourceFile = program.getSourceFile(indexPath);
  if (!sourceFile) throw new Error(`Unable to load ${indexPath}`);
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile);
  if (!moduleSymbol) throw new Error(`Unable to inspect exports of ${indexPath}`);
  const esmRef = "import('../src/index.js', { with: { 'resolution-mode': 'import' } })";
  const lines = ['// Auto-generated CommonJS type declarations for @ihyeon/flow-qa'];
  for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
    const target = (symbol.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(symbol) : symbol;
    if (target.flags & ts.SymbolFlags.Value) {
      lines.push(`export declare const ${symbol.name}: typeof ${esmRef}.${symbol.name};`);
    }
    if (target.flags & ts.SymbolFlags.Type) {
      const decls = target.getDeclarations() ?? [];
      const typeParams = decls.find((decl) => 'typeParameters' in decl && Array.isArray(decl.typeParameters) && decl.typeParameters.length > 0)?.typeParameters;
      if (typeParams?.length) {
        const declList = typeParams.map((param) => param.getText()).join(', ');
        const argList = typeParams.map((param) => param.name.text).join(', ');
        lines.push(`export type ${symbol.name}<${declList}> = ${esmRef}.${symbol.name}<${argList}>;`);
      } else {
        lines.push(`export type ${symbol.name} = ${esmRef}.${symbol.name};`);
      }
    }
  }
  return `${lines.join('\n')}\n`;
}

await mkdir(new URL('../dist/cjs/', import.meta.url), { recursive: true });
await writeFile(new URL('../dist/cjs/index.cjs', import.meta.url), "'use strict';\nmodule.exports = require('../src/index.js');\n");
await writeFile(new URL('../dist/cjs/index.d.cts', import.meta.url), buildCjsDeclarations());
console.log('Built CLI, local UI, CJS entry, and demo into dist/.');
