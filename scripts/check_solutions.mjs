// Runs every reference solution in the built site through the same sandbox and
// rules students get.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import {
  completionProof,
  hiddenTestDigest,
  isValidProof,
  normalizeOutput,
  unsealPack,
} from '../src/lib/judge/core.mjs';

if (!isMainThread) {
  const { loadPyodide } = await import('pyodide');
  const { createSandbox } = await import('../public/judge/sandbox.mjs');
  const sandbox = await createSandbox(loadPyodide);
  parentPort.on('message', ({ code, stdin, memoryMb, allowedImports }) => {
    parentPort.postMessage(
      sandbox.run(code, stdin, memoryMb, allowedImports ?? []),
    );
  });
  parentPort.postMessage('ready');
} else {
  await main();
}

function startThread() {
  return new Promise((resolve, reject) => {
    const thread = new Worker(fileURLToPath(import.meta.url));
    thread.once('error', reject);
    thread.once('message', () => {
      thread.removeListener('error', reject);
      resolve(thread);
    });
  });
}

/** Same rule as the browser: the clock is outside the thread and kills it. */
function createRunner() {
  let thread = null;
  return {
    async run(code, stdin, limits, allowedImports = []) {
      thread ??= await startThread();
      const current = thread;
      const started = performance.now();
      const raw = await new Promise((resolve) => {
        const timer = setTimeout(() => {
          current.removeAllListeners('message');
          resolve({ verdict: 'time_limit', stdout: '', discard: true });
        }, limits.timeSeconds * 1000);
        current.once('message', (message) => {
          clearTimeout(timer);
          resolve(message);
        });
        current.postMessage({
          code,
          stdin,
          memoryMb: limits.memoryMb,
          allowedImports,
        });
      });
      if (raw.discard) {
        thread = null;
        await current.terminate();
      }
      return { ...raw, time_ms: performance.now() - started };
    },
    stop: () => thread?.terminate(),
  };
}

async function checkBank() {
  const { tiers } = JSON.parse(readFileSync('public/bank/tiers.json', 'utf8'));
  const problems = tiers.flatMap((tier) =>
    JSON.parse(readFileSync(`public/bank/${tier.id}/questions.json`, 'utf8')),
  );
  const runner = createRunner();
  const failures = [];
  let tests = 0;
  let slowest = 0;
  for (const problem of problems) {
    const { sealed } = JSON.parse(
      readFileSync(`public/bank/packs/${problem.id}.json`, 'utf8'),
    );
    const pack = unsealPack(problem.id, sealed);
    const cases = [
      ...problem.examples.map((example) => ({
        input: example.input,
        matches: (output) => output === normalizeOutput(example.output),
      })),
      ...pack.hiddenTests.map((test, index) => ({
        input: test.input,
        matches: (output) =>
          hiddenTestDigest(problem.id, index, output) === test.digest,
      })),
    ];
    const outputs = [];
    let solved = true;
    for (const [index, test] of cases.entries()) {
      tests++;
      const raw = await runner.run(
        pack.solution,
        test.input,
        problem.limits,
        problem.allowedImports ?? [],
      );
      slowest = Math.max(slowest, raw.time_ms);
      const output = normalizeOutput(raw.stdout);
      outputs.push(output);
      if (raw.verdict !== 'finished' || !test.matches(output)) {
        solved = false;
        failures.push(`${problem.id}, test ${index + 1}: ${raw.verdict}`);
      }
    }
    if (solved && !isValidProof(problem, completionProof(problem.id, outputs)))
      failures.push(`${problem.id}: the correct answers did not produce a valid proof`);
  }
  await runner.stop();
  if (failures.length) {
    console.error(failures.join('\n'));
    return 1;
  }
  console.log(
    `Checked ${tests} judge tests across ${problems.length} questions in Pyodide (slowest ${Math.round(slowest)} ms)`,
  );
  return 0;
}

async function main() {
  process.exitCode = await checkBank();
}
