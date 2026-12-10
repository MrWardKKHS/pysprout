import {
  completionProof,
  friendlyMessage,
  hiddenTestDigest,
  isValidProof,
  normalizeOutput,
  unsealPack,
} from './core.mjs';

export type Limits = { timeSeconds: number; memoryMb: number };
export type Example = { input: string; output: string; explanation?: string };
export type JudgeableProblem = {
  id: string;
  revision: string;
  examples: Example[];
  limits: Limits;
  allowedImports?: string[];
  proofCommitment: string;
};
export type Result = {
  verdict: string;
  passed: boolean;
  time_ms: number;
  stdout: string;
  visible: boolean;
  message?: string | null;
  stdin?: string | null;
  expected?: string | null;
};
export type Judgement = { accepted: boolean; results: Result[]; proof?: string };
export type Review = { label: string; url: string };
type Pack = {
  hint: string;
  solution: string;
  review: Review | null;
  hiddenTests: { input: string; digest: string }[];
};
type Raw = {
  verdict: string;
  stdout: string;
  error?: { kind: string; line: number | null; text: string } | null;
  discard?: boolean;
};

const SUBMISSION_LIMIT_BYTES = 20_000;
const LOAD_TIMEOUT_MS = 120_000;

/**
 * Owns the worker that runs student code. Time is measured here, outside the
 * worker, and a running program is stopped by terminating the whole worker.
 */
class PythonWorker {
  private worker: Worker | null = null;
  private starting: Promise<Worker> | null = null;
  private memoryMb = 0;
  private nextId = 1;
  private queue: Promise<unknown> = Promise.resolve();
  ready = false;

  start(): Promise<Worker> {
    if (this.starting) return this.starting;
    this.starting = new Promise<Worker>((resolve, reject) => {
      const worker = new Worker('judge/worker.mjs', { type: 'module' });
      const fail = (reason: string) => {
        clearTimeout(timer);
        worker.terminate();
        this.starting = null;
        reject(new Error(reason));
      };
      const timer = setTimeout(
        () => fail('Python took too long to load.'),
        LOAD_TIMEOUT_MS,
      );
      worker.onerror = () => fail('Python could not be loaded.');
      worker.onmessage = ({ data }) => {
        if (data.type === 'failed') {
          fail('Python could not be loaded.');
          return;
        }
        clearTimeout(timer);
        worker.onerror = null;
        worker.onmessage = null;
        this.worker = worker;
        this.ready = true;
        resolve(worker);
      };
    });
    return this.starting;
  }

  private discard() {
    this.worker?.terminate();
    this.worker = null;
    this.starting = null;
    this.ready = false;
    this.memoryMb = 0;
    // Replace it straight away so the next test does not wait. A failure here
    // resurfaces when the next run asks for the worker.
    void this.start().catch(() => {});
  }

  /** Runs one test case. Calls are queued, as a worker runs one program at a time. */
  run(code: string, stdin: string, limits: Limits, allowedImports: string[] = []) {
    const job = this.queue.then(() =>
      this.execute(code, stdin, limits, allowedImports),
    );
    this.queue = job.catch(() => {});
    return job;
  }

  private async execute(
    code: string,
    stdin: string,
    limits: Limits,
    allowedImports: string[],
  ) {
    // A heap cannot shrink, so a lower limit needs a fresh interpreter.
    if (this.worker && limits.memoryMb < this.memoryMb) this.discard();
    this.memoryMb = Math.max(this.memoryMb, limits.memoryMb);
    const worker = await this.start();
    const id = this.nextId++;
    const limitMs = limits.timeSeconds * 1000;
    return new Promise<Raw & { time_ms: number }>((resolve) => {
      const started = performance.now();
      const finish = (raw: Raw) => {
        const elapsed = performance.now() - started;
        clearTimeout(timer);
        worker.onmessage = null;
        worker.onerror = null;
        // The clock has the final say. Timers fire late in background tabs.
        const final: Raw =
          elapsed > limitMs ? { verdict: 'time_limit', stdout: '', discard: true } : raw;
        if (final.discard) this.discard();
        resolve({ ...final, time_ms: Math.round(elapsed) });
      };
      const timer = setTimeout(
        () => finish({ verdict: 'time_limit', stdout: '', discard: true }),
        limitMs,
      );
      worker.onmessage = ({ data }) => {
        if (data?.type === 'result' && data.id === id) finish(data.result as Raw);
      };
      worker.onerror = () =>
        finish({
          verdict: 'runtime_error',
          stdout: '',
          error: {
            kind: 'Exception',
            line: null,
            text: 'Python stopped unexpectedly while running this program.',
          },
          discard: true,
        });
      worker.postMessage({
        id,
        code,
        stdin,
        memoryMb: limits.memoryMb,
        allowedImports,
      });
    });
  }
}

const python = new PythonWorker();
const packs = new Map<string, Promise<Pack>>();

export const isPythonReady = () => python.ready;
export const startPython = () => python.start().then(() => undefined);

export function loadPack(problem: JudgeableProblem): Promise<Pack> {
  const cached = packs.get(problem.id);
  if (cached) return cached;
  // The revision changes with the question, so a rebuilt bank is never mixed
  // with a pack the browser cached earlier.
  const pack = fetch(`bank/packs/${problem.id}.json?v=${problem.revision}`)
    .then(async (response) => {
      if (!response.ok) throw new Error('Question data could not be loaded.');
      const { sealed } = (await response.json()) as { sealed: string };
      return unsealPack(problem.id, sealed) as Pack;
    })
    .catch((error) => {
      packs.delete(problem.id);
      throw error;
    });
  packs.set(problem.id, pack);
  return pack;
}

export async function judgeSubmission(
  problem: JudgeableProblem,
  code: string,
  mode: 'sample' | 'submit',
  signal?: AbortSignal,
): Promise<Judgement> {
  if (new TextEncoder().encode(code).length > SUBMISSION_LIMIT_BYTES)
    throw new Error('Your program is too long. The limit is 20 KB.');

  const visibleTests = problem.examples.map((example) => ({
    input: example.input,
    visible: true,
    matches: (output: string) => output === normalizeOutput(example.output),
    expected: example.output as string | null,
  }));
  const hiddenTests =
    mode === 'submit'
      ? (await loadPack(problem)).hiddenTests.map((test, index) => ({
          input: test.input,
          visible: false,
          matches: (output: string) =>
            hiddenTestDigest(problem.id, index, output) === test.digest,
          expected: null,
        }))
      : [];
  const tests = [...visibleTests, ...hiddenTests];

  const results: Result[] = [];
  const outputs: string[] = [];
  for (const test of tests) {
    if (signal?.aborted) return { accepted: false, results };
    // One test at a time, so hidden inputs reach the worker only as they are needed.
    const raw = await python.run(
      code,
      test.input,
      problem.limits,
      problem.allowedImports ?? [],
    );
    const output = normalizeOutput(raw.stdout);
    const passed = raw.verdict === 'finished' && test.matches(output);
    const verdict = passed
      ? 'passed'
      : raw.verdict === 'finished'
        ? 'wrong_answer'
        : raw.verdict;
    outputs.push(output);
    results.push({
      verdict,
      passed,
      time_ms: raw.time_ms,
      stdout: test.visible ? raw.stdout : '',
      visible: test.visible,
      message: passed ? null : friendlyMessage(verdict, raw.error, test.visible),
      stdin: test.visible ? test.input : null,
      expected: test.expected,
    });
    // Another 2 seconds per example would add nothing: these need fixing first,
    // and the student can already see which example caused them.
    const stopsExamples = verdict === 'time_limit' || verdict === 'memory_limit';
    if (!passed && (mode === 'submit' || stopsExamples)) break;
  }

  const accepted =
    results.length === tests.length && results.every((result) => result.passed);
  if (!accepted || mode !== 'submit') return { accepted, results };

  const proof = completionProof(problem.id, outputs);
  if (!isValidProof(problem, proof))
    throw new Error('This question has been updated. Please refresh the page.');
  return { accepted, results, proof };
}

/** Question IDs whose saved completion carries a valid proof, in their saved order. */
export function verifiedCompletions(
  problems: { id: string; proofCommitment: string }[],
  done: string[],
  proofs: Record<string, unknown>,
) {
  const byId = new Map(problems.map((problem) => [problem.id, problem]));
  return [...new Set(done)].filter((id) => {
    const problem = byId.get(id);
    return problem ? isValidProof(problem, proofs[id]) : false;
  });
}

/** Saved XP is browser-controlled, so never trust more than a question can award. */
export function boundedXp(problem: { xp: number }, saved: unknown) {
  const most = problem.xp + Math.round(problem.xp / 2);
  const value = Number(saved);
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), most) : 0;
}
