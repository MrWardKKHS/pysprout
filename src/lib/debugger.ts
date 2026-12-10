// The Sandbox records a whole run first, then lets the student move through the
// recording. Stepping never runs Python, so it can also go backwards.

export type Value = {
  /** Python type name, or 'attr' for an object attribute name. */
  t: string;
  /** Short display text, for values that are not containers. */
  r?: string;
  /** Length of a container or string. */
  n?: number;
  /** Python id(), so the page can tell when two names share one object. */
  id?: number;
  items?: Value[];
  pairs?: [Value, Value][];
  /** True for an instance of a class the program defined. */
  obj?: boolean;
  /** Not expanded: too deeply nested, or it contains itself. */
  cut?: boolean;
  /** For functions and classes: their name. */
  name?: string;
  /** For functions the program defined: the line of their `def`. */
  line?: number;
  /** Built into Python, rather than defined by the program. */
  b?: boolean;
};

export type Frame = {
  id: number;
  name: string;
  /** The first line of the function's definition. */
  def?: number;
  line: number;
  vars: [string, Value][];
  /** How many of `vars`, from the start, are the function's parameters. */
  args?: number;
};

export type StepEvent =
  | 'line'
  | 'call'
  | 'return'
  | 'unwind'
  | 'exception'
  | 'before'
  | 'after'
  /** A for loop took its next item. */
  | 'next'
  /** A for loop found no items left. */
  | 'loop_end'
  /** A statement stored a value in its variables. */
  | 'store';

export type Step = {
  e: StepEvent;
  l: number;
  f: Frame[];
  /** Characters printed so far. */
  o: number;
  /** Characters of input read so far. */
  i: number;
  /** For 'before' and 'after': the expression, as an index into `nodes`. */
  n?: number;
  v?: Value;
  ret?: 'return' | 'yield';
  x?: { kind: string; text: string };
};

/** An expression in the program, as the tracer reported it. */
export type CodeNode = {
  k: string;
  t: string;
  l: number;
  c: number;
  el: number;
  ec: number;
  name?: string;
  fn?: string;
  /** For a call: the node of each positional argument, and of each keyword argument. */
  args?: (number | null)[];
  kwargs?: Record<string, number | null>;
  attr?: string;
  op?: string;
  /** For conditions: which statement decides on this value. */
  role?: 'if' | 'elif' | 'while';
  /** What follows the block when the condition is False. */
  else?: 'elif' | 'else' | false;
  /** For `and`/`or`: the nodes of its parts. */
  parts?: (number | null)[];
  /** For a part of an `and`/`or`: which one, and whether it is the last part. */
  bool?: { of: number; op: 'and' | 'or'; last: boolean };
  /** For a store: the statement that stores, and what it stores into. */
  stmt?: string;
  targets?: string[];
  names?: string[];
  simple?: boolean;
  /** For a loop: what each item is stored in. */
  target?: string;
};

export type Statement = {
  k: string;
  l: number;
  el: number;
  targets?: string[];
  target?: string;
  value?: string;
  simple?: boolean;
  unpack?: boolean;
  op?: string;
  call?: string;
  iter?: string;
  test?: string;
  elif?: boolean;
  /** What follows the block when the test is False. */
  else?: 'elif' | 'else' | false;
  name?: string;
  args?: string;
  names?: string;
};

export type Definition = {
  s: number;
  e: number;
  name: string;
  /** Where each parameter's name is written. */
  params: { name: string; l: number; c: number }[];
};

export type RunError = { kind: string; line: number | null; text: string };

export type Recording = {
  code: string;
  steps: Step[];
  nodes: CodeNode[];
  /** Where each node is in `code`, as offsets the editor understands. */
  spans: { from: number; to: number }[];
  statements: Statement[];
  definitions: Definition[];
  stdout: string;
  stdin: string;
  verdict:
    | 'finished'
    | 'runtime_error'
    | 'step_limit'
    | 'time_limit'
    | 'memory_limit'
    | 'output_limit'
    | 'crashed';
  error: RunError | null;
  /** Global variables once the program has ended, when it ended by itself. */
  final: [string, Value][] | null;
  /** Characters of input read by the end. */
  read: number | null;
};

export type RunResult = {
  verdict: Recording['verdict'];
  stdout: string;
  error: RunError | null;
  timeMs: number;
};

export const MAX_STEPS = 20_000;
export const TIME_LIMIT_MS = 10_000;
const MEMORY_MB = 128;
const LOAD_TIMEOUT_MS = 120_000;

// ---- Positions in the code ----

/** Offsets of the start of each line, 1-based. */
export function lineStarts(code: string) {
  const starts = [0, 0];
  for (let index = 0; index < code.length; index++)
    if (code[index] === '\n') starts.push(index + 1);
  return starts;
}

/** Python counts characters; JavaScript strings count UTF-16 units. */
function unitsBefore(line: string, characters: number) {
  let units = 0;
  for (const character of line) {
    if (characters-- <= 0) break;
    units += character.length;
  }
  return units;
}

function spansOf(code: string, nodes: CodeNode[]) {
  const starts = lineStarts(code);
  const lines = code.split('\n');
  const at = (line: number, column: number) =>
    (starts[line] ?? code.length) + unitsBefore(lines[line - 1] ?? '', column);
  return nodes.map((node) => ({ from: at(node.l, node.c), to: at(node.el, node.ec) }));
}

// ---- Running Python ----

/**
 * One worker per program. A worker is kept warm for the next one, as Python
 * takes a few seconds to start.
 */
class Recorder {
  private spare: Promise<Worker> | null = null;
  private active: { worker: Worker; cancel: () => void } | null = null;

  private boot(): Promise<Worker> {
    return new Promise<Worker>((resolve, reject) => {
      const worker = new Worker('judge/debugger-worker.mjs', { type: 'module' });
      const fail = () => {
        clearTimeout(timer);
        worker.terminate();
        reject(new Error('Python could not be loaded. Please refresh the page.'));
      };
      const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
      worker.onerror = fail;
      worker.onmessage = ({ data }) => {
        if (data?.type !== 'ready') return fail();
        clearTimeout(timer);
        worker.onerror = null;
        worker.onmessage = null;
        resolve(worker);
      };
    });
  }

  warm() {
    if (!this.spare) {
      this.spare = this.boot();
      this.spare.catch(() => (this.spare = null));
    }
    return this.spare;
  }

  /** Stops whatever program is running now. */
  cancel() {
    this.active?.cancel();
  }

  private async start<T>(
    message: object,
    onMessage: (data: Record<string, unknown>, finish: (value: T) => void) => void,
    onStop: (reason: 'time_limit' | 'crashed' | 'cancelled') => T,
  ): Promise<T> {
    const worker = await this.warm();
    this.spare = null;
    return new Promise<T>((resolve) => {
      let done = false;
      const finish = (value: T) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        worker.terminate();
        this.active = null;
        void this.warm().catch(() => {});
        resolve(value);
      };
      const timer = setTimeout(() => finish(onStop('time_limit')), TIME_LIMIT_MS);
      this.active = { worker, cancel: () => finish(onStop('cancelled')) };
      worker.onerror = () => finish(onStop('crashed'));
      worker.onmessage = ({ data }) => onMessage(data, finish);
      worker.postMessage({ id: 1, memoryMb: MEMORY_MB, maxSteps: MAX_STEPS, ...message });
    });
  }

  /** Runs a program normally, with no recording. */
  run(code: string, stdin: string, allowedImports: string[]): Promise<RunResult> {
    const started = performance.now();
    const elapsed = () => Math.round(performance.now() - started);
    return this.start<RunResult>(
      { mode: 'run', code, stdin, allowedImports },
      (data, finish) => {
        if (data.type !== 'result') return;
        const result = data.result as Omit<RunResult, 'timeMs'>;
        finish({ verdict: result.verdict, stdout: result.stdout, error: result.error, timeMs: elapsed() });
      },
      (reason) => ({
        verdict: reason === 'cancelled' ? 'time_limit' : reason,
        stdout: '',
        error: null,
        timeMs: elapsed(),
      }),
    );
  }

  /** Runs a program and records every step of it. */
  record(code: string, stdin: string, allowedImports: string[]): Promise<Recording> {
    const steps: Step[] = [];
    let printed = '';
    let meta: Pick<Recording, 'nodes' | 'statements' | 'definitions'> = {
      nodes: [],
      statements: [],
      definitions: [],
    };
    const build = (result: Partial<Recording> & Pick<Recording, 'verdict' | 'stdout'>) =>
      finishRecording({
        code,
        stdin,
        steps,
        ...meta,
        spans: [],
        error: null,
        final: null,
        read: null,
        ...result,
      });
    return this.start<Recording>(
      { mode: 'trace', code, stdin, allowedImports },
      (data, finish) => {
        if (data.type === 'steps') {
          if (data.meta) meta = data.meta as typeof meta;
          for (const step of (data.steps as Step[] | undefined) ?? []) {
            // Expression steps leave out the stack when it cannot have changed.
            if (!step.f) step.f = steps[steps.length - 1]?.f ?? [];
            steps.push(step);
          }
          if (data.printed) printed += data.printed as string;
        } else if (data.type === 'result') {
          finish(build(data.result as Recording));
        }
      },
      (reason) => build({ verdict: reason === 'cancelled' ? 'time_limit' : reason, stdout: printed }),
    );
  }
}

/**
 * Looking up a variable has nothing to show between "about to look up" and
 * "found", so those become one step. Everything else keeps its "about to" step,
 * so the part being worked out is outlined first.
 */
function finishRecording(recording: Recording): Recording {
  const steps = recording.steps.filter((step, index, all) => {
    const next = all[index + 1];
    return !(
      step.e === 'before' &&
      next?.e === 'after' &&
      next.n === step.n &&
      step.n !== undefined &&
      recording.nodes[step.n]?.k === 'Name'
    );
  });
  return { ...recording, steps, spans: spansOf(recording.code, recording.nodes) };
}

export const recorder = new Recorder();

// ---- Moving through a recording ----

const depth = (step: Step) => step.f.length;
export const topFrame = (step: Step | undefined) => step?.f[step.f.length - 1];

const hitsBreakpoint = (step: Step, breakpoints: Set<number>) =>
  step.e === 'line' && breakpoints.has(step.l);

/** The next step, whatever it is: the smallest possible step. */
export function stepInto(steps: Step[], at: number) {
  return Math.min(at + 1, steps.length);
}

/**
 * Finishes the expression about to be worked out, or else the whole line.
 * Functions it calls run without stopping.
 */
export function stepOver(steps: Step[], at: number, breakpoints: Set<number>) {
  const here = steps[at];
  if (!here) return at;
  const statementEnds = new Set<StepEvent>(['line', 'return', 'unwind', 'exception']);
  for (let next = at + 1; next < steps.length; next++) {
    const step = steps[next];
    if (depth(step) < depth(here) || hitsBreakpoint(step, breakpoints)) return next;
    if (depth(step) > depth(here)) continue;
    if (here.e === 'before' && step.e === 'after' && step.n === here.n) return next;
    if (statementEnds.has(step.e)) return next;
  }
  return steps.length;
}

/** Runs until the current function has finished and its caller carries on. */
export function stepOut(steps: Step[], at: number, breakpoints: Set<number>) {
  const here = steps[at];
  if (!here) return at;
  for (let next = at + 1; next < steps.length; next++) {
    const step = steps[next];
    if (depth(step) < depth(here) || hitsBreakpoint(step, breakpoints)) return next;
  }
  return steps.length;
}

/** Runs to the next breakpoint, or to the end. */
export function resume(steps: Step[], at: number, breakpoints: Set<number>) {
  for (let next = at + 1; next < steps.length; next++)
    if (hitsBreakpoint(steps[next], breakpoints)) return next;
  return steps.length;
}

// ---- Expressions worked out so far ----

export type Evaluation = {
  /** Expressions already worked out in the current statement, by node. */
  values: Map<number, Value>;
  /** The innermost expression being worked out. */
  focus: number | null;
  /** The expression worked out by this very step. */
  fresh: number | null;
  /** This step is an error inside `focus`. */
  failed: boolean;
};

const inside = (outer: { from: number; to: number }, inner: { from: number; to: number }) =>
  outer.from <= inner.from && inner.to <= outer.to;

/** What a frame's current statement looks like at a step, part worked out. */
export function evaluationAt(recording: Recording, at: number, frameId: number): Evaluation {
  const { steps, spans } = recording;
  const empty: Evaluation = { values: new Map(), focus: null, fresh: null, failed: false };
  const last = Math.min(at, steps.length - 1);
  let start = last;
  while (start >= 0) {
    const step = steps[start];
    if ((step.e === 'line' || step.e === 'call') && topFrame(step)?.id === frameId) break;
    start--;
  }
  if (start < 0) return empty;
  const values = new Map<number, Value>();
  const open: number[] = [];
  let fresh: number | null = null;
  let failed = false;
  const forget = (node: number, includingItself: boolean) => {
    // Deleting entries while iterating a Map is safe.
    for (const other of values.keys())
      if ((includingItself || other !== node) && inside(spans[node], spans[other]))
        values.delete(other);
  };
  for (let index = start + 1; index <= last; index++) {
    const step = steps[index];
    if (topFrame(step)?.id !== frameId || step.n === undefined) {
      if (index === last && step.e === 'exception' && topFrame(step)?.id === frameId) failed = true;
      continue;
    }
    if (step.e === 'before') {
      forget(step.n, true);
      open.push(step.n);
    } else if (step.e === 'after') {
      const position = open.lastIndexOf(step.n);
      if (position >= 0) open.length = position;
      forget(step.n, false);
      if (step.v) values.set(step.n, step.v);
      if (index === last) fresh = step.n;
    }
  }
  return { values, focus: open[open.length - 1] ?? null, fresh, failed };
}

// ---- Describing values ----

export const valueKey = (value: Value | undefined) => JSON.stringify(value ?? null);

/** A one-line rendering of a value, as Python would mostly print it. */
export function shortText(value: Value, room = 40): string {
  let text: string;
  if (value.t === 'function' || (value.t === 'class' && value.b))
    text = `ƒ ${value.name ?? value.r}`;
  else if (value.t === 'class') text = `class ${value.r}`;
  else if (value.t === 'module') text = `module ${value.r}`;
  else if (value.items) {
    const [open, close] =
      value.t === 'tuple'
        ? ['(', ')']
        : value.t === 'set' || value.t === 'frozenset'
          ? ['{', '}']
          : ['[', ']'];
    text = `${open}${value.items.map((item) => shortText(item, room)).join(', ')}${(value.n ?? 0) > value.items.length ? ', …' : ''}${close}`;
  } else if (value.pairs) {
    const body = value.pairs
      .map(([key, item]) =>
        value.obj
          ? `${key.r}=${shortText(item, room)}`
          : `${shortText(key, room)}: ${shortText(item, room)}`,
      )
      .join(', ');
    text = value.obj ? `${value.t}(${body})` : `{${body}}`;
  } else if (value.cut) {
    text = value.t === 'list' ? '[…]' : value.t === 'dict' ? '{…}' : `${value.t}(…)`;
  } else {
    text = value.r ?? value.t;
  }
  return text.length > room ? `${text.slice(0, room - 1)}…` : text;
}

export const isDefinition = (value: Value) =>
  value.t === 'function' || value.t === 'class' || value.t === 'module';

export type Change =
  | { kind: 'new'; frame: Frame; name: string; value: Value }
  | { kind: 'changed'; frame: Frame; name: string; value: Value; before: Value }
  | { kind: 'gone'; frame: Frame; name: string };

/** Variables that differ between two steps, in frames present in both. */
export function changesBetween(before: Step | undefined, after: Step | undefined) {
  const changes: Change[] = [];
  if (!before || !after) return changes;
  for (const frame of after.f) {
    const old = before.f.find((candidate) => candidate.id === frame.id);
    if (!old) continue;
    const oldVars = new Map(old.vars);
    const newVars = new Map(frame.vars);
    for (const [name, value] of frame.vars) {
      const previous = oldVars.get(name);
      if (!previous) changes.push({ kind: 'new', frame, name, value });
      else if (valueKey(previous) !== valueKey(value))
        changes.push({ kind: 'changed', frame, name, value, before: previous });
    }
    for (const [name] of old.vars)
      if (!newVars.has(name)) changes.push({ kind: 'gone', frame, name });
  }
  return changes;
}

/** Other names in view that refer to the same list, dict, set or object. */
export function aliasesOf(step: Step, frameId: number, name: string, value: Value) {
  if (value.id === undefined) return [];
  const found: string[] = [];
  for (const frame of step.f)
    for (const [other, otherValue] of frame.vars)
      if (otherValue.id === value.id && !(frame.id === frameId && other === name))
        found.push(frame.id === frameId ? other : `${other} in ${frameLabel(frame)}`);
  return found;
}

export const frameLabel = (frame: Frame) =>
  frame.name === '<module>' ? 'the main program' : `${frame.name}()`;

export function callText(frame: Frame) {
  if (frame.name === '<module>') return 'Main program';
  const shown = frame.vars.slice(0, frame.args ?? frame.vars.length);
  return `${frame.name}(${shown
    .slice(0, 4)
    .map(([name, value]) => `${name}=${shortText(value, 20)}`)
    .join(', ')}${shown.length > 4 ? ', …' : ''})`;
}

/**
 * The stack to show once a recording has ended with an error: as it was when
 * the error happened, before Python unwound it.
 */
export function framesAtError(steps: Step[]) {
  let lastLine = -1;
  for (let index = steps.length - 1; index >= 0; index--)
    if (steps[index].e === 'line') {
      lastLine = index;
      break;
    }
  const raised = steps.slice(lastLine + 1).find((step) => step.e === 'exception');
  return (raised ?? steps[steps.length - 1])?.f ?? [];
}

/** Where a name used by the program was found: which frame, or built in. */
export function lookupOf(step: Step, name: string): { frameId: number; name: string } | null {
  const frame = topFrame(step);
  if (frame?.vars.some(([other]) => other === name)) return { frameId: frame.id, name };
  const globals = step.f[0];
  if (globals?.vars.some(([other]) => other === name)) return { frameId: globals.id, name };
  return null;
}

// ---- Explaining a step in plain words ----

/** Words to show, where `code` parts are set in code type. */
export type Words = ({ text: string } | { code: string })[];

function words(parts: TemplateStringsArray, ...code: (string | undefined)[]): Words {
  const result: Words = [];
  parts.forEach((text, index) => {
    if (text) result.push({ text });
    const piece = code[index];
    if (piece !== undefined && index < code.length) result.push({ code: piece || '…' });
  });
  return result;
}

const OPERATIONS: Record<string, string> = {
  '+': 'add',
  '-': 'subtract',
  '*': 'multiply by',
  '/': 'divide by',
  '//': 'divide (rounding down) by',
  '%': 'take the remainder after dividing by',
  '**': 'raise to the power of',
};

function list(items: string[]) {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function explainStatement(statement: Statement | undefined, line: number): Words {
  if (!statement) return words`Run line ${String(line)}.`;
  const s = statement;
  switch (s.k) {
    case 'Assign':
    case 'AnnAssign': {
      const targets = list(s.targets ?? []);
      if (!s.value) return words`Create the variable ${targets}.`;
      if (s.unpack) return words`Work out ${s.value}, then unpack its items into ${targets}.`;
      if (s.simple) return words`This line puts ${s.value} into ${targets}.`;
      return words`Work out ${s.value}, then store the result in ${targets}.`;
    }
    case 'AugAssign': {
      const operation = s.op ? OPERATIONS[s.op] : undefined;
      return operation
        ? words`Work out ${s.value}, ${operation === 'add' ? 'add it to' : `then ${operation} it:`} ${s.target}, and store the result back in ${s.target}.`
        : words`Work out ${`${s.target} ${s.op} ${s.value}`} and store the result back in ${s.target}.`;
    }
    case 'Expr':
      if (s.call === 'print') return words`Work out what to print, then print it.`;
      if (s.call) return words`Call ${s.call}.`;
      return words`Work out ${s.value}.`;
    case 'For':
    case 'AsyncFor':
      return words`Take the next item from ${s.iter} and store it in ${s.target}. When there are no items left, the loop ends.`;
    case 'While':
      return words`Check ${s.test}. If it is True, run the loop body. If it is False, the loop ends.`;
    case 'If':
      return s.else
        ? words`Check ${s.test}. If it is True, run the block under it. If not, go to the ${s.else} part.`
        : words`Check ${s.test}. If it is True, run the block under it. If not, skip the block.`;
    case 'FunctionDef':
    case 'AsyncFunctionDef':
      return words`Make a function called ${s.name} and store it in the variable ${s.name}. The code inside only runs when the function is called.`;
    case 'ClassDef':
      return words`Make a class called ${s.name} and store it in the variable ${s.name}.`;
    case 'Return':
      return s.value
        ? words`Work out ${s.value} and send it back to the line that called this function.`
        : words`Leave this function and send back ${'None'}.`;
    case 'Import':
    case 'ImportFrom':
      return words`Import ${s.names}.`;
    case 'Pass':
      return words`Do nothing: ${'pass'} just fills a gap.`;
    case 'Break':
      return words`Leave the loop now.`;
    case 'Continue':
      return words`Skip the rest of this turn of the loop and go to the next one.`;
    case 'Delete':
      return words`Delete ${list(s.targets ?? [])}.`;
    case 'Assert':
      return words`Check ${s.test}. If it is False, stop with an AssertionError.`;
    case 'Raise':
      return words`Raise an error on purpose.`;
    case 'Try':
    case 'TryStar':
      return words`Run the block under ${'try'}. If an error happens, jump to the matching ${'except'}.`;
    case 'Global':
    case 'Nonlocal':
      return words`Use the variable ${s.names} from outside this function.`;
    default:
      return words`Run line ${String(line)}.`;
  }
}

export function explainBefore(node: CodeNode): Words {
  switch (node.k) {
    case 'Call':
      return words`Call ${node.fn}. First, find the function and work out what to pass in.`;
    case 'BinOp':
    case 'UnaryOp':
      return words`Work out ${node.t}.`;
    case 'Compare':
      return words`Check whether ${node.t} is True or False.`;
    case 'BoolOp':
      return words`Work out ${node.t}, from left to right. Python stops as soon as it knows the answer.`;
    case 'Subscript':
      return words`Get part of ${node.t.replace(/\[.*$/, '')}, using what is in the square brackets.`;
    case 'Attribute':
      return words`Look up ${node.attr} on ${node.t.replace(/\.[^.]*$/, '')}.`;
    case 'List':
    case 'Tuple':
    case 'Set':
    case 'Dict':
      return words`Build ${node.t} from the values inside it.`;
    case 'ListComp':
    case 'SetComp':
    case 'DictComp':
    case 'GeneratorExp':
      return words`Build ${node.t} by looping and collecting values.`;
    case 'IfExp':
      return words`Check the condition, then pick one of the two values.`;
    case 'JoinedStr':
      return words`Build the f-string ${node.t}, filling in the values in braces.`;
    case 'Lambda':
      return words`Make a small function with no name.`;
    default:
      return words`Work out ${node.t}.`;
  }
}

/** Whether Python would count a value as True, where that can be told from its snapshot. */
export function truthy(value: Value): boolean | null {
  if (value.t === 'bool') return value.r === 'True';
  if (value.t === 'NoneType') return false;
  if (value.t === 'int' || value.t === 'float') return Number(value.r) !== 0;
  if (value.n !== undefined && !value.obj) return value.n > 0;
  if (value.t === 'function' || value.t === 'class' || value.t === 'module') return true;
  return null;
}

/** Why a value counts as True or False, for values that are not already booleans. */
function countsAs(value: Value): Words {
  if (value.t === 'bool') return [];
  const truth = truthy(value);
  return truth === null ? [] : words` (which counts as ${truth ? 'True' : 'False'})`;
}

export function explainAfter(node: CodeNode, value: Value, step: Step): Words {
  const shown = shortText(value, 40);
  let result: Words;
  if (node.k === 'Name' && node.name) {
    const found = lookupOf(step, node.name);
    const frame = topFrame(step);
    if (!found) {
      result = value.b ? words`${node.name} is built into Python.` : words`${node.name} is ${shown}.`;
    } else {
      const where =
        found.frameId === frame?.id
          ? ''
          : ` It is a global variable, found outside ${frame ? frameLabel(frame) : 'this function'}.`;
      result =
        value.t === 'function'
          ? [...words`Look up ${node.name}: it holds the function made on line ${String(value.line ?? '?')}.`, { text: where }]
          : [...words`Look up ${node.name}: it is ${shown}.`, { text: where }];
    }
  } else if (node.k === 'Call') {
    if (node.fn === 'print') result = words`${'print'} showed the text in Output, and gives back ${'None'}.`;
    else if (node.fn === 'input') result = words`${'input()'} read a line of Input and gives back ${shown}.`;
    else result = words`${node.t} gave back ${shown}.`;
  } else if (node.k === 'BoolOp') {
    result = words`So the whole ${node.op} is ${shown}.`;
  } else if (node.k === 'Compare' || (node.k === 'UnaryOp' && node.t.startsWith('not '))) {
    result = words`${node.t} is ${shown}.`;
  } else {
    result = words`${node.t} works out to ${shown}.`;
  }
  const truth = truthy(value);
  // A part of `and`/`or`: say whether Python can stop here.
  if (node.bool && truth !== null) {
    const { op, last } = node.bool;
    const decides = op === 'and' ? !truth : truth;
    if (last) result = [...result, ...words` It is the last part of the ${op}, so its value is the answer.`];
    else if (decides)
      result = [
        ...result,
        ...countsAs(value),
        ...words` That settles the ${op}: it is ${op === 'and' ? 'False' : 'True'} whatever comes next, so Python skips the rest.`,
      ];
    else result = [...result, ...countsAs(value), ...words` The ${op} is not settled yet, so Python works out the next part.`];
  }
  // The condition of an if or while: say which way Python goes.
  if (node.role && truth !== null && !node.bool) {
    const count = countsAs(value);
    if (node.role === 'while')
      result = [
        ...result,
        ...count,
        { text: truth ? ' So Python runs the loop body (again).' : ' So the loop ends, and Python goes on after it.' },
      ];
    else
      result = [
        ...result,
        ...count,
        {
          text: truth
            ? ` So Python runs the block under the ${node.role}.`
            : node.else
              ? ` So Python skips that block and goes on to the ${node.else}.`
              : ' So Python skips that block.',
        },
      ];
  }
  return result;
}

/** A for loop has taken its next item, or found none. */
export function explainLoop(node: CodeNode, step: Step, first: boolean): Words {
  if (step.e === 'loop_end')
    return words`Is there another item in ${node.t}? No: every item has been used, so the loop is finished.`;
  const item = step.v ? shortText(step.v, 30) : '…';
  return first
    ? words`Take the first item from ${node.t}: it is ${item}.`
    : words`Is there another item in ${node.t}? Yes: the next one is ${item}.`;
}

/** A statement has stored its value. `before` is the step just before, to tell new variables from old. */
export function explainStore(node: CodeNode, step: Step, before: Step | undefined): Words {
  const frame = topFrame(step);
  const old = before?.f.find((candidate) => candidate.id === frame?.id);
  const target = list(node.targets ?? []);
  const name = node.names?.[0];
  if (node.stmt === 'FunctionDef' || node.stmt === 'AsyncFunctionDef')
    return words`Store the new function in the variable ${name}. Now ${`${name}()`} can be called.`;
  if (node.stmt === 'ClassDef') return words`Store the new class in the variable ${name}.`;
  const value = step.v ?? frame?.vars.find(([other]) => other === name)?.[1];
  if (!node.simple) {
    if ((node.names?.length ?? 0) > 1 && node.targets?.length === 1 && !node.targets[0].includes('['))
      return words`Unpack ${value ? shortText(value, 30) : 'the value'}: each item goes into its own variable, ${list(node.names ?? [])}.`;
    return value ? words`Store ${shortText(value, 30)} in ${target}.` : words`Store the result in ${target}.`;
  }
  if ((node.names?.length ?? 0) > 1) return words`Store the same value in ${target}.`;
  const shown = value ? shortText(value, 30) : 'the value';
  const existed = old?.vars.some(([other]) => other === name);
  if (node.stmt === 'AugAssign') return words`Store the result, ${shown}, back in ${name}.`;
  return existed
    ? words`Store ${shown} in ${name}. Its old value is replaced.`
    : words`Make a new variable called ${name} and store ${shown} in it.`;
}

// ---- Saved code, and code handed over from a question ----

export const DEBUGGER_STORAGE_KEY = 'pysprout-sandbox-v1';

export type DebuggerSource = {
  title: string;
  returnTo: string;
  examples: string[];
  allowedImports: string[];
};

export type SavedDebugger = {
  code?: string;
  stdin?: string;
  source?: DebuggerSource | null;
};

export function readSavedDebugger(): SavedDebugger {
  try {
    const saved = JSON.parse(localStorage.getItem(DEBUGGER_STORAGE_KEY) || '{}');
    return saved && typeof saved === 'object' ? (saved as SavedDebugger) : {};
  } catch {
    return {};
  }
}

export function saveDebugger(state: SavedDebugger) {
  try {
    localStorage.setItem(DEBUGGER_STORAGE_KEY, JSON.stringify(state));
  } catch {}
}

/** Opens the Sandbox with a question's code and its first example as input. */
export function openInDebugger(code: string, source: DebuggerSource) {
  saveDebugger({ code, stdin: source.examples[0] ?? '', source });
  location.href = './?page=sandbox&debug=1';
}

const toBase64Url = (bytes: Uint8Array) => {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const fromBase64Url = (text: string) =>
  Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (character) =>
    character.charCodeAt(0),
  );

async function through(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  const piped = new Blob([bytes as BlobPart]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(piped).arrayBuffer());
}

/**
 * A link that opens the Sandbox with this code and input. The code travels in
 * the link itself, after the #, so nothing is stored anywhere and the server
 * never sees it. It is compressed where the browser can, roughly halving it.
 */
export async function shareLink(code: string, stdin: string) {
  const bytes = new TextEncoder().encode(JSON.stringify({ code, stdin }));
  const packed =
    typeof CompressionStream === 'undefined'
      ? `code=${toBase64Url(bytes)}`
      : `z=${toBase64Url(await through(bytes, new CompressionStream('deflate-raw')))}`;
  return `${location.origin}${location.pathname}?page=sandbox#${packed}`;
}

/** The code and input in a link made by `shareLink`, if the page was opened with one. */
export async function readSharedLink(): Promise<{ code: string; stdin: string } | null> {
  const match = location.hash.match(/^#(z|code)=([\w-]+)$/);
  if (!match) return null;
  try {
    let bytes = fromBase64Url(match[2]);
    if (match[1] === 'z') bytes = await through(bytes, new DecompressionStream('deflate-raw'));
    const shared = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof shared?.code !== 'string') return null;
    return { code: shared.code, stdin: typeof shared.stdin === 'string' ? shared.stdin : '' };
  } catch {
    return null;
  }
}

/** Takes the shared code out of the address, so refreshing keeps the student's own edits. */
export function clearSharedLink() {
  history.replaceState(null, '', `${location.pathname}${location.search}`);
}
