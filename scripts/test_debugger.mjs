// Tests the debugger's recorder: what it records, and that it keeps the judge's rules.
import assert from 'node:assert/strict';
import { loadPyodide } from 'pyodide';
import { createSandbox } from '../public/judge/sandbox.mjs';

const sandbox = await createSandbox(loadPyodide, {}, { tracer: true });
let failures = 0;

function record(code, stdin = '', { allowedImports = [], maxSteps = 1000 } = {}) {
  const all = [];
  let printed = '';
  let meta = null;
  const result = sandbox.trace(code, stdin, 64, allowedImports, maxSteps, (chunk) => {
    const data = JSON.parse(chunk);
    if (data.meta) meta = data.meta;
    for (const step of data.steps ?? []) {
      // As the page does: expression steps reuse the previous stack.
      step.f ??= all.at(-1)?.f ?? [];
      all.push(step);
    }
    printed += data.printed ?? '';
  });
  // Most tests are about lines and calls; the finer steps are tested on their own.
  const fine = new Set(['before', 'after', 'store', 'next', 'loop_end']);
  const steps = all.filter((step) => !fine.has(step.e));
  return { ...result, steps, all, meta, printed };
}

/** Every step within lines, as "event:text" or "event:text=value". */
const fineSteps = (run) =>
  run.all
    .filter((step) => step.n !== undefined)
    .map((step) => {
      const text = run.meta.nodes[step.n].t;
      return step.v ? `${step.e}:${text}=${step.v.r ?? step.v.t}` : `${step.e}:${text}`;
    });

/** The expression steps, as "before:text" and "after:text=value". */
const expressions = (run) =>
  run.all
    .filter((step) => step.e === 'before' || step.e === 'after')
    .map((step) => {
      const text = run.meta.nodes[step.n].t;
      return step.e === 'before' ? `before:${text}` : `after:${text}=${step.v.r ?? step.v.t}`;
    });

const vars = (step, frame = -1) => Object.fromEntries(step.f.at(frame).vars);

function test(name, body) {
  try {
    body();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failures++;
    console.log(`  FAIL ${name}\n       ${error.message.split('\n').join('\n       ')}`);
  }
}

console.log('Recording programs for the debugger');
test('records each line before it runs, with the variables at that moment', () => {
  const run = record('x = 1\nx = x + 1\nprint(x)');
  assert.equal(run.verdict, 'finished');
  assert.deepEqual(run.steps.map((step) => [step.e, step.l]), [
    ['line', 1],
    ['line', 2],
    ['line', 3],
  ]);
  assert.deepEqual(run.steps[0].f[0].vars, []);
  assert.equal(vars(run.steps[2]).x.r, '2');
  assert.deepEqual(Object.fromEntries(run.final).x, { t: 'int', r: '2' });
  assert.equal(run.stdout, '2\n');
});
test('streams output with the steps, so a stopped worker still shows it', () => {
  const run = record('print("a")\nprint("b")\nx = 1');
  assert.equal(run.printed, 'a\nb\n');
});
test('records calls, returns and the stack of frames', () => {
  const run = record('def f(a):\n    b = a * 2\n    return b\ny = f(3)');
  const events = run.steps.map((step) => `${step.e}${step.l}:${step.f.length}`);
  assert.deepEqual(events, ['line1:1', 'line4:1', 'call1:2', 'line2:2', 'line3:2', 'return3:2']);
  const call = run.steps[2];
  assert.equal(call.f[1].name, 'f');
  assert.equal(call.f[1].args, 1, 'f has one parameter');
  assert.equal(call.f[0].line, 4, 'the caller waits on line 4');
  assert.deepEqual(vars(call).a, { t: 'int', r: '3' });
  assert.deepEqual(run.steps[5].v, { t: 'int', r: '6' });
  assert.equal(Object.fromEntries(run.final).f.t, 'function');
});
test('recursive calls get frames of their own', () => {
  const run = record('def f(n):\n    if n == 0:\n        return 0\n    return f(n - 1)\nf(2)');
  const deepest = Math.max(...run.steps.map((step) => step.f.length));
  assert.equal(deepest, 4);
  const ids = new Set(run.steps.flatMap((step) => step.f.map((frame) => frame.id)));
  assert.equal(ids.size, 4);
});
test('tracks how much input has been read and how much has been printed', () => {
  const run = record('a = input()\nprint(a)\nb = input()\nprint(b)', 'one\ntwo\n');
  assert.deepEqual(run.steps.map((step) => [step.i, step.o]), [
    [0, 0],
    [4, 0],
    [4, 4],
    [8, 4],
  ]);
  assert.equal(run.read, 8);
});
test('shows lists, dicts and objects as structures with ids', () => {
  const run = record('a = [1, [2]]\nb = a\nd = {"k": (1, "x")}\nclass P:\n    pass\np = P()\np.x = 5\nend = 0');
  const last = vars(run.steps.at(-1));
  assert.equal(last.a.t, 'list');
  assert.equal(last.a.items[1].items[0].r, '2');
  assert.equal(last.a.id, last.b.id, 'two names for one list share an id');
  assert.deepEqual(last.d.pairs[0][0], { t: 'str', r: "'k'", n: 1 });
  assert.equal(last.d.pairs[0][1].t, 'tuple');
  assert.equal(last.p.obj, true);
  assert.deepEqual(last.p.pairs, [[{ t: 'attr', r: 'x' }, { t: 'int', r: '5' }]]);
});
test('does not expand a list that contains itself forever', () => {
  const run = record('a = []\na.append(a)\nend = 0');
  const a = vars(run.steps.at(-1)).a;
  assert.equal(a.items[0].cut, true);
});
test('long containers are cut short', () => {
  const run = record('a = list(range(1000))\nend = 0');
  const a = vars(run.steps.at(-1)).a;
  assert.equal(a.n, 1000);
  assert.ok(a.items.length < 100);
});
test('records where an error happened and how it left each function', () => {
  const run = record('def f():\n    return 1 / 0\nf()');
  assert.equal(run.verdict, 'runtime_error');
  assert.equal(run.error.kind, 'ZeroDivisionError');
  const errors = run.steps.filter((step) => step.e === 'exception');
  assert.equal(errors[0].l, 2);
  assert.match(errors[0].x.text, /division by zero/);
  assert.ok(run.steps.some((step) => step.e === 'unwind' && step.f.length === 2));
});
test('a syntax error records no steps', () => {
  const run = record('if True\n  print(1)');
  assert.equal(run.verdict, 'runtime_error');
  assert.equal(run.error.kind, 'SyntaxError');
  assert.equal(run.steps.length, 0);
});
test('a loop that never ends stops at the step limit', () => {
  const run = record('while True:\n    x = 1', '', { maxSteps: 300 });
  assert.equal(run.verdict, 'step_limit');
  assert.equal(run.all.length, 300);
});
test('catching everything does not hide the step limit', () => {
  const run = record('try:\n    while True:\n        x = 1\nexcept:\n    pass', '', { maxSteps: 50 });
  assert.equal(run.verdict, 'step_limit');
});
test('library code is not stepped into', () => {
  const run = record('from collections import Counter\nc = Counter("aab")\nend = 0', '', {
    allowedImports: ['collections'],
  });
  assert.equal(run.verdict, 'finished');
  assert.ok(run.steps.every((step) => step.f.length === 1));
  assert.equal(vars(run.steps.at(-1)).c.t, 'Counter');
});
test('keeps the judge rules for built-ins, imports and blocked attributes', () => {
  assert.match(record('open("x")').error.text, /open/);
  assert.match(record('import os', '', { allowedImports: ['math'] }).error.text, /not available/);
  assert.match(record('import math').error.text, /ImportError/);
  assert.equal(record('import math\nprint(math.sqrt(4))', '', { allowedImports: ['math'] }).stdout, '2.0\n');
  assert.match(record('x = (1).__class__').error.text, /not available/);
});
test('does not run repr() code that a program defines', () => {
  const run = record('class A:\n    def __repr__(self):\n        while True:\n            pass\na = A()\nend = 0');
  assert.equal(run.verdict, 'finished');
  assert.match(vars(run.steps.at(-1)).a.t, /A/);
});
console.log('Recording expressions');
test('reports each part of an expression as it is worked out, in order', () => {
  const run = record('a = 4\nb = a + 2 * a');
  assert.deepEqual(expressions(run), [
    'before:a + 2 * a',
    'before:a',
    'after:a=4',
    'before:2 * a',
    'before:a',
    'after:a=4',
    'after:2 * a=8',
    'after:a + 2 * a=12',
  ]);
});
test('reports function lookups and call results around the call itself', () => {
  const run = record('def f(x):\n    return x\ny = f(3)');
  const order = run.all.map((step) => (step.n === undefined ? step.e : `${step.e}:${run.meta.nodes[step.n].t}`));
  const call = order.indexOf('call');
  assert.ok(order.indexOf('after:f') < call, 'f is looked up before the call');
  assert.ok(order.indexOf('after:f(3)') > order.indexOf('return'), 'the result comes after the return');
  const lookup = run.all.find((step) => step.e === 'after' && run.meta.nodes[step.n].t === 'f');
  assert.equal(lookup.v.t, 'function');
  assert.equal(lookup.v.line, 1);
});
test('describes where each expression is in the code', () => {
  const run = record('x = 1\ny = (x +\n     2)');
  const sum = run.meta.nodes.find((node) => node.k === 'BinOp');
  assert.deepEqual([sum.l, sum.c, sum.el, sum.ec], [2, 5, 3, 6]);
  assert.equal(sum.t, 'x + 2');
  assert.equal(sum.op, '+');
});
test('counts columns in characters, not bytes', () => {
  const run = record('s = "é" + x if False else 0');
  const name = run.meta.nodes.find((node) => node.k === 'Name' && node.name === 'x');
  assert.equal(name.c, 10);
});
test('describes statements for the explanations', () => {
  const run = record('total = 0\nfor i in range(3):\n    total += i\nif total > 2:\n    pass\nelse:\n    pass');
  const kinds = Object.fromEntries(run.meta.statements.map((statement) => [statement.k, statement]));
  assert.deepEqual(kinds.Assign.targets, ['total']);
  assert.equal(kinds.Assign.simple, true);
  assert.equal(kinds.For.iter, 'range(3)');
  assert.equal(kinds.AugAssign.op, '+');
  assert.equal(kinds.If.else, 'else');
});
test('reports where each function is defined', () => {
  const run = record('def f(a, b=2):\n    return a\n\nx = f(1)');
  assert.deepEqual(run.meta.definitions, [
    { s: 1, e: 2, name: 'f', params: [{ name: 'a', l: 1, c: 6 }, { name: 'b', l: 1, c: 9 }] },
  ]);
  const call = run.steps.find((step) => step.e === 'call');
  assert.equal(call.f[1].def, 1);
});
test('keeps assignment targets, slices, f-strings and comprehensions working', () => {
  const run = record(
    'a = [1, 2, 3]\na[0] = 5\na[1:2] = [7]\nb = a[::2]\nc = f"{a[0]:>3}!"\nd = [x * 2 for x in a if x > 1]\n(e := 4)\nprint(a, b, c, d, e)',
  );
  assert.equal(run.verdict, 'finished', JSON.stringify(run.error));
  assert.equal(run.stdout, "[5, 7, 3] [5, 3]   5! [10, 14, 6] 4\n");
});
test('keeps classes, methods, defaults and short-circuit logic working', () => {
  const run = record(
    'class P:\n    def __init__(self, x=2):\n        self.x = x\n    def double(self):\n        return self.x * 2\np = P()\nprint(p.double(), False and 1 / 0, True or 1 / 0)',
  );
  assert.equal(run.verdict, 'finished', JSON.stringify(run.error));
  assert.equal(run.stdout, '4 False True\n');
});
test('an error is reported inside the expression that caused it', () => {
  const run = record('x = 0\ny = 1 + 10 / x');
  assert.equal(run.verdict, 'runtime_error');
  const open = [];
  for (const step of run.all) {
    if (step.e === 'before') open.push(step.n);
    if (step.e === 'after') open.splice(open.lastIndexOf(step.n));
  }
  assert.equal(run.meta.nodes[open.at(-1)].t, '10 / x', 'still being worked out when it failed');
});

test('storing a value is a step of its own, after the variable has it', () => {
  const run = record('total = 1 + 2');
  assert.deepEqual(fineSteps(run), ['before:1 + 2', 'after:1 + 2=3', 'store:total=3']);
  const store = run.all.at(-1);
  assert.deepEqual(vars(store).total, { t: 'int', r: '3' });
  assert.deepEqual(run.meta.nodes[store.n].names, ['total']);
  assert.deepEqual(store.v, { t: 'int', r: '3' }, 'the store step carries the value stored');
  const item = record('d = {}\nd["k"] = 5').all.at(-1);
  assert.equal(item.e, 'store');
  assert.deepEqual(item.v, { t: 'int', r: '5' });
});
test('a for loop looks up its list once, then takes and stores each item', () => {
  const run = record('words = ["a", "b"]\nfor word in words:\n    pass');
  const loop = fineSteps(run).slice(3);
  assert.deepEqual(loop, [
    'before:words',
    'after:words=list',
    "next:words='a'",
    'store:word',
    "next:words='b'",
    'store:word',
    'loop_end:words',
  ]);
  const second = run.all.filter((step) => step.e === 'store').at(-1);
  assert.equal(vars(second).word.r, "'b'");
});
test('functions and classes are stored in a variable when defined', () => {
  const run = record('def f():\n    return 1\nclass P:\n    pass');
  const stores = run.all.filter((step) => step.e === 'store').map((step) => run.meta.nodes[step.n]);
  assert.deepEqual(stores.map((node) => [node.stmt, node.names[0]]), [['FunctionDef', 'f'], ['ClassDef', 'P']]);
  assert.equal(stores[0].c, 4);
});
test('every part of a condition is reported, and short-circuiting is visible', () => {
  const run = record("a = 0\nb = 13\nif a > 4 and b < 3 or 's' in 'conditionals':\n    pass");
  const condition = fineSteps(run).filter((step) => !step.startsWith('store'));
  assert.deepEqual(condition.slice(condition.indexOf("before:a > 4 and b < 3 or 's' in 'conditionals'")), [
    "before:a > 4 and b < 3 or 's' in 'conditionals'",
    'before:a > 4 and b < 3',
    'before:a > 4',
    'before:a',
    'after:a=0',
    'after:a > 4=False',
    'after:a > 4 and b < 3=False',
    "before:'s' in 'conditionals'",
    "after:'s' in 'conditionals'=True",
    "after:a > 4 and b < 3 or 's' in 'conditionals'=True",
  ]);
  const or = run.meta.nodes.find((node) => node.k === 'BoolOp' && node.op === 'or');
  assert.equal(or.role, 'if');
  assert.equal(run.meta.nodes[or.parts[1]].bool.last, true);
});

test('judging still works in a sandbox that has the tracer', () => {
  assert.equal(sandbox.run('print(input())', 'hi', 64, []).stdout, 'hi\n');
});

if (failures) {
  console.log(`\n${failures} debugger test(s) failed.`);
  process.exit(1);
}
console.log('\nAll debugger tests passed.');
