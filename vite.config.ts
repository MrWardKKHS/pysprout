import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const pyodideLock = JSON.parse(
  readFileSync(
    new URL('./node_modules/pyodide/pyodide-lock.json', import.meta.url),
    'utf8',
  ),
) as { info: { python: string } };
const pythonVersion = pyodideLock.info.python.split('.').slice(0, 2).join('.');

export default defineConfig({
  // Relative paths let the site run from any folder, such as /pysprout on GitHub Pages.
  base: './',
  plugins: [react(), tailwindcss()],
  define: {
    __PYTHON_VERSION__: JSON.stringify(pythonVersion),
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: { host: true },
  preview: { host: true, port: 3000 },
});
