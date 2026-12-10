// Disposable home for student code. The page terminates this worker to enforce
// the time limit, and treats everything it sends as untrusted.
import { loadPyodide } from '../pyodide/pyodide.mjs';
import { createSandbox } from './sandbox.mjs';

try {
  const sandbox = await createSandbox(loadPyodide);
  self.onmessage = ({ data }) => {
    const result = sandbox.run(
      data.code,
      data.stdin,
      data.memoryMb,
      data.allowedImports ?? [],
    );
    self.postMessage({ type: 'result', id: data.id, result });
  };
  self.postMessage({ type: 'ready' });
} catch (error) {
  self.postMessage({ type: 'failed', message: String(error) });
}
