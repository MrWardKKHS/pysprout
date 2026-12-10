// Tests the sandbox and the correctness rules against hostile and awkward programs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadPyodide } from 'pyodide';
import {
  completionProof,
  friendlyMessage,
  hiddenTestDigest,
  isValidProof,
  normalizeOutput,
  unsealPack,
} from '../src/lib/judge/core.mjs';
import { createSandbox } from '../public/judge/sandbox.mjs';
import { TIERS_BY_ID } from '../src/lib/tiers.mjs';
import { loadQuestion, loadQuestionText, validateQuestion } from './questions.mjs';

let sandbox = await createSandbox(loadPyodide);
let failures = 0;

async function test(name, body) {
  try {
    await body();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`  FAIL ${name}\n       ${error.message.split('\n').join('\n       ')}`);
  }
}

// A real judge replaces the interpreter after a limit is hit, so do the same here.
async function run(code, stdin = '', allowedImports = []) {
  const result = sandbox.run(code, stdin, 64, allowedImports);
  if (result.discard) sandbox = await createSandbox(loadPyodide);
  return result;
}


console.log('Running programs');
await test('reads input and prints like a normal program', async () => {
  const result = await run('name = input()\nage = int(input())\nprint(name, age + 1)', 'Ada\n9');
  assert.equal(result.verdict, 'finished');
  assert.equal(result.stdout, 'Ada 10\n');
});
await test('running out of input is an EOFError', async () => {
  const result = await run('input()\ninput()', 'only one line');
  assert.equal(result.verdict, 'runtime_error');
  assert.match(result.error.text, /EOFError/);
  assert.equal(result.error.line, 2);
});
await test('reports the line of a runtime error', async () => {
  const result = await run('a = 1\nb = 0\nprint(a / b)');
  assert.equal(result.error.kind, 'ZeroDivisionError');
  assert.equal(result.error.line, 3);
});
await test('reports the line of a syntax error', async () => {
  const result = await run('print(1)\nif True\n  print(2)');
  assert.equal(result.error.kind, 'SyntaxError');
  assert.equal(result.error.line, 2);
});
await test('deep recursion is an ordinary error and does not crash Python', async () => {
  const result = await run('def f():\n    return f()\nf()');
  assert.equal(result.verdict, 'runtime_error');
  assert.equal(result.discard, false);
  assert.equal((await run('print(1)')).stdout, '1\n');
});

console.log('Memory limit');
const stored = (mb) => `s = "x" * (${mb} * 1024 * 1024)\nprint(len(s))`;
await test('a program using 60 MB is allowed', async () => {
  assert.equal((await run(stored(60))).verdict, 'finished');
});
await test('a program using 64 MB is allowed', async () => {
  assert.equal((await run(stored(64))).verdict, 'finished');
});
await test('a program using 80 MB is refused', async () => {
  assert.equal((await run(stored(80))).verdict, 'memory_limit');
});
await test('an endlessly growing list is refused', async () => {
  const result = await run('a = []\nwhile True:\n    a.append(len(a))');
  assert.equal(result.verdict, 'memory_limit');
});
await test('catching MemoryError does not avoid the limit', async () => {
  const result = await run(
    `try:\n    s = "x" * (500 * 1024 * 1024)\nexcept Exception:\n    pass\nprint("fine")`,
  );
  assert.equal(result.verdict, 'memory_limit');
});
await test('an earlier test does not reduce the memory of a later one', async () => {
  for (let round = 0; round < 3; round++)
    assert.equal((await run(stored(64))).verdict, 'finished');
});

console.log('Output limit');
await test('printing forever is stopped', async () => {
  const result = await run('while True:\n    print("spam")');
  assert.equal(result.verdict, 'output_limit');
  assert.ok(result.stdout.length <= 64 * 1024);
});
await test('catching the limit does not avoid it', async () => {
  const result = await run(
    'for i in range(100000):\n    try:\n        print("spam")\n    except:\n        pass',
  );
  assert.equal(result.verdict, 'output_limit');
});

console.log('Isolation between tests');
await test('variables do not survive into the next test', async () => {
  await run('secret = 41');
  assert.equal((await run('print(secret)')).error.kind, 'NameError');
});
await test('replaced built-ins do not survive into the next test', async () => {
  await run('__builtins__["print"] = None\n__builtins__["input"] = None');
  assert.equal((await run('print(input())', 'ok')).stdout, 'ok\n');
});
await test('a class attribute cannot carry state between tests', async () => {
  await run('ValueError.leak = 1');
  assert.equal((await run('print(ValueError.leak)')).verdict, 'runtime_error');
});

console.log('Sandbox escapes');
const ESCAPES = {
  'import js': 'import js\nprint(js)',
  'import from sys': 'from sys import modules\nprint(modules)',
  'open a file': 'print(open("/etc/passwd").read())',
  eval: 'print(eval("1+1"))',
  exec: 'exec("print(1)")',
  getattr: 'print(getattr(1, "real"))',
  globals: 'print(globals())',
  'dunder import': '__import__("js")',
  'built-in module through print': 'print(print.__self__)',
  'subclass walk': 'print(().__class__.__base__.__subclasses__())',
  'dunder inside an f-string': 'print(f"{(1).__class__}")',
  'dunder through a match pattern': 'match 1:\n    case int(__class__=c):\n        print(c)',
  'frames through a generator':
    'def g():\n    yield g2.gi_frame.f_back\ng2 = g()\nprint(next(g2))',
  'frames through a traceback':
    'try:\n    1 / 0\nexcept Exception as e:\n    print(e.__traceback__.tb_frame)',
  'frames through a generator attribute': 'g = (x for x in [1])\nprint(g.gi_code)',
};
for (const [name, code] of Object.entries(ESCAPES)) {
  await test(`blocked: ${name}`, async () => {
    const result = await run(code);
    assert.equal(result.verdict, 'runtime_error', `it ran and printed ${result.stdout}`);
    assert.equal(result.stdout, '');
  });
}
await test('classes and __name__ still work', async () => {
  const code =
    'class Box:\n    def __init__(self, n):\n        self.n = n\nif __name__ == "__main__":\n    print(Box(3).n)';
  assert.equal((await run(code)).stdout, '3\n');
});
await test('seed blocks even whitelisted stdlib modules by default', async () => {
  const result = await run('import math\nprint(math.sqrt(9))');
  assert.equal(result.verdict, 'runtime_error');
});
await test('allowed imports work cleanly for higher tiers', async () => {
  const code =
    'import math\nfrom collections import Counter, deque\nfrom bisect import bisect_left\nfrom heapq import heappush, heappop\nq = deque([1, 2])\nq.append(3)\nh = []\nheappush(h, 4)\nheappush(h, 1)\nprint(math.isqrt(16), Counter("aba")["a"], q.popleft(), bisect_left([1, 3, 5], 3), heappop(h))';
  const result = await run(code, '', ['math', 'collections', 'bisect', 'heapq']);
  assert.equal(result.verdict, 'finished');
  assert.equal(result.stdout, '4 2 1 1 1\n');
});
await test('unlisted imports stay blocked even when some imports are allowed', async () => {
  const result = await run('import os\nprint(os)', '', ['math', 'collections']);
  assert.equal(result.verdict, 'runtime_error');
  assert.equal(result.stdout, '');
});
await test('allowed modules do not expose internal submodules such as collections.sys', async () => {
  const result = await run('import collections\nprint(collections.sys)', '', ['collections']);
  assert.equal(result.verdict, 'runtime_error');
  assert.equal(result.stdout, '');
});

console.log('Correctness rules');
await test('whitespace rules match the bank builder', () => {
  assert.equal(normalizeOutput(' a\r\n\tb\u00a0c\u2003\n\n'), 'a b c');
  assert.equal(normalizeOutput('\n'), '');
  assert.equal(normalizeOutput('a\u200bb'), 'a\u200bb');
});
await test('a hidden input cannot be read back through an error message', () => {
  const error = { kind: 'ValueError', line: 1, text: 'ValueError: SECRET-INPUT' };
  assert.match(friendlyMessage('runtime_error', error, true), /SECRET-INPUT/);
  assert.doesNotMatch(friendlyMessage('runtime_error', error, false), /SECRET-INPUT/);
});

const tiersData = JSON.parse(readFileSync('public/bank/tiers.json', 'utf8'));
const problems = tiersData.tiers.flatMap((tier) =>
  JSON.parse(readFileSync(`public/bank/${tier.id}/questions.json`, 'utf8')),
);
const feed = readFileSync('public/bank/seed/questions.json', 'utf8');
const problem = problems.find((item) => item.id === 'alarm-code');
const source = loadQuestion('questions/seed/alarm-code.yaml');
const pack = unsealPack(
  problem.id,
  JSON.parse(readFileSync('public/bank/packs/alarm-code.json', 'utf8')).sealed,
);
const expected = [...source.examples, ...source.hiddenTests].map((test) =>
  normalizeOutput(test.output),
);

await test('the correct answers produce a valid proof', () => {
  assert.ok(isValidProof(problem, completionProof(problem.id, expected)));
});
await test('one wrong answer produces an invalid proof', () => {
  const wrong = [...expected];
  wrong[wrong.length - 1] = 'NOPE';
  assert.ok(!isValidProof(problem, completionProof(problem.id, wrong)));
});
await test('saved progress without a proof is not valid', () => {
  for (const fake of [undefined, null, '', 'true', 1, {}, problem.proofCommitment])
    assert.ok(!isValidProof(problem, fake));
});
await test("another question's proof is not valid", () => {
  const other = problems.find((item) => item.id !== problem.id);
  assert.ok(!isValidProof(other, completionProof(problem.id, expected)));
});
await test('digests accept the right hidden output and refuse a wrong one', () => {
  const answer = normalizeOutput(source.hiddenTests[0].output);
  assert.equal(hiddenTestDigest(problem.id, 0, answer), pack.hiddenTests[0].digest);
  assert.notEqual(hiddenTestDigest(problem.id, 0, `${answer}!`), pack.hiddenTests[0].digest);
});
await test('the site never contains expected hidden outputs, hints or solutions in the clear', () => {
  assert.equal(JSON.stringify(pack).includes('expectedOutput'), false);
  assert.equal(JSON.stringify(pack.hiddenTests).includes('"output"'), false);
  assert.equal(feed.includes(source.hint), false);
  assert.equal(feed.includes(JSON.stringify(source.solution)), false);
  const packFile = readFileSync('public/bank/packs/alarm-code.json', 'utf8');
  assert.equal(packFile.includes(source.hiddenTests[0].input), false);
  assert.equal(packFile.includes(source.hint), false);
});

console.log('Question files');
await test('YAML keeps every value as written', () => {
  const question = loadQuestionText(`
input: 007
output: 1.50
hint: yes
`);
  assert.equal(question.input, '007');
  assert.equal(question.output, '1.50');
  assert.equal(question.hint, 'yes');
});
await test('a value YAML would silently change is an error', () => {
  assert.throws(() => loadQuestionText('output: !oG'));
  assert.throws(() => loadQuestionText('output: One colour: RED'));
});
await test('an unquoted " #" is an error, not a shortened value', () => {
  assert.throws(() => loadQuestionText('output: Item #3'), /#3/);
  assert.equal(loadQuestionText('output: "Item #3"').output, 'Item #3');
  assert.equal(loadQuestionText('output: Item#3').output, 'Item#3');
  assert.equal(loadQuestionText('# a note\noutput: x').output, 'x');
});
await test('a question that reads nothing is refused', () => {
  const noInput = { ...source, examples: [{ input: '', output: 'Hello', explanation: 'x' }], hiddenTests: undefined };
  const errors = validateQuestion(noInput);
  assert.ok(errors.includes('questions must read input'));
  assert.ok(errors.includes('at least two visible examples are required'));
  assert.ok(errors.includes('at least three hidden tests are required'));
});
await test('a question that reads input still needs examples and hidden tests', () => {
  const errors = validateQuestion({ ...source, examples: [source.examples[0]], hiddenTests: [] });
  assert.ok(errors.includes('at least two visible examples are required'));
  assert.ok(errors.includes('at least three hidden tests are required'));
});
await test('a test may expect no output at all', () => {
  const hiddenTests = [{ input: 'STOP', output: '' }, ...source.hiddenTests];
  assert.deepEqual(validateQuestion({ ...source, hiddenTests }), []);
});
await test('hidden tests that all expect one answer are refused', () => {
  const hiddenTests = source.hiddenTests.map((test) => ({ ...test, output: 'WARNING' }));
  assert.ok(validateQuestion({ ...source, hiddenTests }).some((error) => error.includes('same answer')));
});
await test('Windows line endings do not change a value', () => {
  assert.equal(loadQuestionText('input: |-\r\n  a\r\n  b\r\n').input, 'a\nb');
});
await test('every question in the bank is valid', () => {
  for (const item of problems) {
    const tier = TIERS_BY_ID[item.tier];
    assert.deepEqual(
      validateQuestion(loadQuestion(`questions/${item.tier}/${item.id}.yaml`), tier),
      [],
    );
  }
});
await test('tier validation enforces tier XP bands, categories, and imports', () => {
  const seedInvalid = validateQuestion({ ...source, xp: '75', allowedImports: ['math'] }, TIERS_BY_ID.seed);
  assert.ok(seedInvalid.some((error) => error.includes('Seed band')));
  assert.ok(seedInvalid.some((error) => error.includes('cannot allow imports')));
  const saplingValid = validateQuestion(
    { ...source, category: 'Algorithms', xp: '60', allowedImports: ['math', 'collections'] },
    TIERS_BY_ID.sapling,
  );
  assert.deepEqual(saplingValid, []);
  const totaraValid = validateQuestion(
    {
      ...source,
      category: 'Graphs',
      xp: '120',
      limits: { timeSeconds: '0.5', memoryMb: '32' },
      allowedImports: ['heapq', 'bisect'],
    },
    TIERS_BY_ID.totara,
  );
  assert.deepEqual(totaraValid, []);
  const badLimits = validateQuestion(
    { ...source, limits: { timeSeconds: '3', memoryMb: '50' } },
    TIERS_BY_ID.seed,
  );
  assert.ok(badLimits.some((error) => error.includes('time limit')));
  assert.ok(badLimits.some((error) => error.includes('memory limit')));
});
await test('a misspelled field is reported', () => {
  const broken = { ...source, hiddentests: [] };
  assert.ok(validateQuestion(broken).some((error) => error.includes('hiddentests')));
});

console.log(failures ? `\n${failures} failed` : '\nAll judge tests passed');
process.exit(failures ? 1 : 0);
