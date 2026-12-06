// Copies the Python runtime into the site so that it is self-hosted: it works on
// school networks that block CDNs, and the version always matches package.json.
import { copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const FILES = [
  'pyodide.mjs',
  'pyodide.asm.mjs',
  'pyodide.asm.wasm',
  'pyodide-lock.json',
  'python_stdlib.zip',
];
const source = join('node_modules', 'pyodide');
const target = join('public', 'pyodide');

rmSync(target, { recursive: true, force: true });
mkdirSync(target, { recursive: true });
for (const file of FILES) copyFileSync(join(source, file), join(target, file));
console.log(`Copied the Pyodide runtime to ${target}`);
