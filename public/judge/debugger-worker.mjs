// Runs and records programs for the Sandbox page. Each program gets a fresh
// worker, and the page terminates it if the program runs for too long.
import { loadPyodide } from '../pyodide/pyodide.mjs';
import { createSandbox } from './sandbox.mjs';

try {
  const sandbox = await createSandbox(loadPyodide, {}, { tracer: true });
  self.onmessage = ({ data }) => {
    const imports = data.allowedImports ?? [];
    const result =
      data.mode === 'run'
        ? sandbox.run(data.code, data.stdin, data.memoryMb, imports)
        : sandbox.trace(data.code, data.stdin, data.memoryMb, imports, data.maxSteps, (chunk) =>
            self.postMessage({ type: 'steps', id: data.id, ...JSON.parse(chunk) }),
          );
    self.postMessage({ type: 'result', id: data.id, result });
  };
  self.postMessage({ type: 'ready' });
} catch (error) {
  self.postMessage({ type: 'failed', message: String(error) });
}
