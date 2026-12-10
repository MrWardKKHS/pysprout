import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpFromLine,
  Bug,
  Check,
  CircleHelp,
  FastForward,
  Link,
  LoaderCircle,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Sprout,
  Square,
  StepBack,
  Terminal,
} from 'lucide-react';
import { DebugEditor, NO_MARKS, type LineKind, type Marks } from '@/components/debug-editor';
import { ModeSwitch } from '@/components/mode-switch';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  aliasesOf,
  callText,
  changesBetween,
  evaluationAt,
  explainAfter,
  explainBefore,
  explainLoop,
  explainStatement,
  explainStore,
  frameLabel,
  framesAtError,
  lineStarts,
  lookupOf,
  MAX_STEPS,
  readSavedDebugger,
  clearSharedLink,
  readSharedLink,
  recorder,
  resume,
  saveDebugger,
  shareLink,
  shortText,
  stepInto,
  stepOut,
  stepOver,
  TIME_LIMIT_MS,
  topFrame,
  valueKey,
  type DebuggerSource,
  type Frame,
  type Recording,
  type RunResult,
  type Statement,
  type Step,
  type Value,
  type Words,
} from '@/lib/debugger';
import { beginnerNote, friendlyMessage } from '@/lib/judge/core.mjs';
import {
  clearMotion,
  fly,
  ghost,
  readMotionSetting,
  saveMotionSetting,
  snapshot,
  type Snapshot,
} from '@/lib/motion';
import { ALLOWED_SANDBOX_IMPORTS } from '@/lib/tiers';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const RUN_KEY = isMac ? '⌘↵' : 'Ctrl+↵';

// ---- Example programs ----

const EXAMPLES: { title: string; code: string; stdin: string }[] = [
  {
    title: 'Adding up numbers',
    code: `n = int(input())
total = 0
for i in range(n):
    number = int(input())
    total = total + number
print("Total:", total)
`,
    stdin: '3\n4\n10\n7',
  },
  {
    title: 'Calling a function',
    code: `def area(width, height):
    result = width * height
    return result


w = int(input())
h = int(input())
room = area(w, h)
print("Area:", room)
`,
    stdin: '3\n5',
  },
  {
    title: 'Recursion',
    code: `def factorial(n):
    if n <= 1:
        return 1
    return n * factorial(n - 1)


print(factorial(4))
`,
    stdin: '',
  },
  {
    title: 'Recursive Fibonacci',
    code: `def recurse(a):
  if a <= 1:
    return 1
  else:
    return recurse(a-1) + recurse(a-2)

n = int(input())
print(recurse(n))
`,
    stdin: '4',
  },
  {
    title: 'A tricky condition',
    code: `age = int(input())
member = input() == "yes"

if age >= 13 and age <= 19 and not member:
    print("Teen ticket")
elif age < 13 or age >= 65 or member:
    print("Free entry")
else:
    print("Standard ticket")
`,
    stdin: '15\nno',
  },
  {
    title: 'Two names, one list',
    code: `scores = [3, 1, 4]
same = scores
copy = list(scores)
same.append(1)
scores[0] = 9
print(scores, same, copy)
`,
    stdin: '',
  },
  {
    title: 'Counting with a dictionary',
    code: `words = input().split()
counts = {}
for word in words:
    if word in counts:
        counts[word] += 1
    else:
        counts[word] = 1
print(counts)
`,
    stdin: 'the cat saw the dog and the cat',
  },
  {
    title: 'Find the bug',
    code: `# This should print the largest number. Why doesn't it?
numbers = [int(x) for x in input().split()]
largest = 0
for value in numbers:
    if value > largest:
        largest = value
print(largest)
`,
    stdin: '-5 -2 -9',
  },
];

// ---- Values and variables ----

const VALUE_COLOURS: Record<string, string> = {
  int: 'text-[#9a5b00]',
  float: 'text-[#9a5b00]',
  complex: 'text-[#9a5b00]',
  bool: 'text-[#6d49c9]',
  NoneType: 'text-[#6d49c9]',
  str: 'text-[#2f7d32]',
  function: 'text-[#5b3db0]',
  class: 'text-[#5b3db0]',
  module: 'text-[#5b3db0]',
};

/** Renders a Python value: lists as boxes, dicts as tables, everything else as text. */
function ValueView({ value, before }: { value: Value; before?: Value }) {
  if (value.items) {
    const old = before?.id === value.id ? before?.items : undefined;
    const indexed = value.t === 'list' || value.t === 'tuple' || value.t === 'deque';
    const hidden = (value.n ?? 0) - value.items.length;
    if (value.items.length === 0)
      return (
        <span className="font-mono text-[#6b7f71]">
          {value.t === 'tuple' ? '()' : value.t === 'list' ? '[]' : `${value.t}()`}
        </span>
      );
    return (
      <span className="inline-flex max-w-full flex-wrap items-end gap-px rounded-md border border-[#cfe0d3] bg-[#f6faf6] p-0.5">
        {value.items.map((item, index) => {
          const changed = old && valueKey(old[index]) !== valueKey(item);
          return (
            <span
              key={index}
              className={`flex min-w-7 flex-col items-center rounded px-1.5 py-0.5 text-xs ${
                changed ? 'bg-[#fff2b8] ring-1 ring-[#e2b736]' : 'bg-white'
              }`}
            >
              {indexed && <span className="text-[9px] font-bold leading-3 text-[#94a69a]">{index}</span>}
              <ValueView value={item} before={old?.[index]} />
            </span>
          );
        })}
        {hidden > 0 && <span className="self-center px-1.5 text-[11px] text-[#6b7f71]">+{hidden}</span>}
      </span>
    );
  }
  if (value.pairs) {
    const oldPairs =
      before?.id === value.id && before?.pairs
        ? new Map(before.pairs.map(([key, item]) => [valueKey(key), item]))
        : undefined;
    if (value.pairs.length === 0)
      return <span className="font-mono text-[#6b7f71]">{value.obj ? `${value.t}()` : '{}'}</span>;
    return (
      <span className="inline-block max-w-full overflow-hidden rounded-md border border-[#cfe0d3] bg-white align-top text-xs">
        {value.pairs.map(([key, item], index) => {
          const previous = oldPairs?.get(valueKey(key));
          const changed = oldPairs && valueKey(previous) !== valueKey(item);
          return (
            <span
              key={index}
              className={`flex items-start gap-2 border-b border-[#eef3ef] px-2 py-0.5 last:border-0 ${
                changed ? 'bg-[#fff2b8]' : ''
              }`}
            >
              <span className="shrink-0 font-mono text-[#435b4b]">
                {key.t === 'attr' ? `.${key.r}` : <ValueView value={key} />}
              </span>
              <span className="text-[#94a69a]">{key.t === 'attr' ? '=' : ':'}</span>
              <ValueView value={item} before={previous} />
            </span>
          );
        })}
      </span>
    );
  }
  const text =
    value.t === 'function'
      ? `ƒ ${value.r}`
      : value.t === 'class' || value.t === 'module'
        ? shortText(value, 60)
        : value.cut
          ? shortText(value)
          : value.r;
  return <span className={`break-all font-mono ${VALUE_COLOURS[value.t] ?? 'text-[#173f2b]'}`}>{text}</span>;
}

function VariableRows({
  frame,
  before,
  step,
  lookup,
  called = false,
}: {
  frame: Frame;
  before: Frame | undefined;
  step: Step | undefined;
  lookup: string | null;
  /** This step is the call that made the frame, so its parameters were just set. */
  called?: boolean;
}) {
  const old = before ? new Map(before.vars) : null;
  const parameters = frame.name === '<module>' ? 0 : (frame.args ?? 0);
  return (
    <table className="w-full table-fixed text-sm">
      <colgroup>
        <col className="w-[30%]" />
        <col />
      </colgroup>
      <tbody>
        {frame.vars.map(([name, value], index) => {
          const previous = old?.get(name);
          const parameter = index < parameters;
          const passedIn = called && parameter;
          const isNew = (old !== null && !previous) || passedIn;
          const changed = previous !== undefined && valueKey(previous) !== valueKey(value);
          const aliases = step ? aliasesOf(step, frame.id, name, value) : [];
          const lookedUp = lookup === name;
          return (
            <tr
              key={name}
              className={`border-t border-[#eef3ef] align-top transition-colors first:border-0 ${isNew ? 'anim-row' : ''} ${
                lookedUp
                  ? 'bg-[#e3f3fd] shadow-[inset_3px_0_0_#3b9ad9]'
                  : isNew
                    ? 'bg-[#eefbe3]'
                    : changed
                      ? 'bg-[#fff8d6]'
                      : ''
              }`}
            >
              <td className="break-all px-3 py-1.5 font-mono font-bold text-[#173f2b]" title={value.t}>
                {name}
                {parameter && (
                  <span
                    className="block whitespace-nowrap font-sans text-[10px] font-bold leading-3 text-[#7a62c9]"
                    title="A parameter: a variable that gets its value from the call"
                  >
                    parameter
                  </span>
                )}
              </td>
              <td
                key={changed ? valueKey(value) : 'same'}
                className={`px-2 py-1.5 pr-3 ${changed ? 'anim-pulse' : ''}`}
              >
                <span data-anchor={`var:${frame.id}:${name}`} className="inline-block max-w-full">
                  <ValueView value={value} before={previous} />
                </span>
                {passedIn && <span className="ml-2 text-xs font-bold text-[#3f7a1f]">← passed in</span>}
                {changed && previous && previous.id !== value.id && (
                  <span className="ml-2 text-xs text-[#8a6d12]">
                    was <span className="font-mono">{shortText(previous, 30)}</span>
                  </span>
                )}
                {aliases.length > 0 && (
                  <span className="block text-[11px] font-bold text-[#6d49c9]">
                    same object as {aliases.join(', ')}
                  </span>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** An error message, then what it usually means. */
function errorWords(error: { kind: string; text: string }): Words {
  const note = beginnerNote(error.kind);
  return note ? [{ code: error.text }, { text: ` ${note}` }] : [{ code: error.text }];
}

const EXPLANATION_TONES: Record<LineKind, string> = {
  next: 'border-[#dff46c] bg-[#dff46c]/10',
  call: 'border-[#a07dff] bg-[#a07dff]/15',
  return: 'border-[#46b97a] bg-[#46b97a]/15',
  done: 'border-[#46b97a] bg-[#46b97a]/15',
  error: 'border-[#ff6e5a] bg-[#ff6e5a]/15',
};

function WordsView({ words }: { words: Words }) {
  return (
    <span>
      {words.map((part, index) =>
        'code' in part ? (
          <code key={index} className="rounded bg-white/10 px-1 font-mono text-[0.9em] text-white">
            {part.code}
          </code>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </span>
  );
}

// ---- Turning a step into marks on the code ----

/** Which part of the program an editor shows. */
type Place = { firstLine: number; lastLine: number; from: number; to: number };

function stepKind(step: Step | undefined, recording: Recording): LineKind {
  if (!step) return recording.verdict === 'finished' ? 'done' : 'error';
  if (step.e === 'call') return 'call';
  if (step.e === 'return') return 'return';
  if (step.e === 'exception' || step.e === 'unwind') return 'error';
  return 'next';
}

/** Whether a loop's item step is its first: no item step for it since it started. */
function firstItem(recording: Recording, at: number) {
  const step = recording.steps[at];
  const frameId = topFrame(step)?.id;
  for (let index = at - 1; index >= 0; index--) {
    const earlier = recording.steps[index];
    if (topFrame(earlier)?.id !== frameId || earlier.n !== step.n) continue;
    if (earlier.e === 'next') return false;
    if (earlier.e === 'loop_end' || earlier.e === 'after' || earlier.e === 'before') return true;
  }
  return true;
}

/** For a loop's first line: whether Python is starting the loop or coming back to its top. */
function loopRepeats(recording: Recording, at: number, statement: Statement) {
  const frameId = topFrame(recording.steps[at])?.id;
  for (let index = at - 1; index >= 0; index--) {
    const earlier = recording.steps[index];
    if (topFrame(earlier)?.id !== frameId || earlier.e !== 'line') continue;
    return earlier.l > statement.l && earlier.l <= statement.el;
  }
  return false;
}

function stepWords(step: Step, recording: Recording, at: number): Words {
  const frame = topFrame(step);
  const caller = step.f[step.f.length - 2];
  if (step.e === 'line') {
    const statement = recording.statements.find((item) => item.l === step.l);
    if (statement && (statement.k === 'For' || statement.k === 'While') && loopRepeats(recording, at, statement))
      return statement.k === 'For'
        ? [{ text: 'Back to the top of the loop, to see if there is another item in ' }, { code: statement.iter ?? '…' }, { text: '.' }]
        : [{ text: 'Back to the top of the loop, to check ' }, { code: statement.test ?? '…' }, { text: ' again.' }];
    if (statement?.k === 'For')
      return [
        { text: 'Start a loop. Python looks up ' },
        { code: statement.iter ?? '…' },
        { text: ' once, then takes its items one at a time, storing each in ' },
        { code: statement.target ?? '…' },
        { text: '.' },
      ];
    return explainStatement(statement, step.l);
  }
  if ((step.e === 'next' || step.e === 'loop_end') && step.n !== undefined)
    return explainLoop(recording.nodes[step.n], step, firstItem(recording, at));
  if (step.e === 'store' && step.n !== undefined)
    return explainStore(recording.nodes[step.n], step, recording.steps[at - 1]);
  if (step.e === 'before' && step.n !== undefined) return explainBefore(recording.nodes[step.n]);
  if (step.e === 'after' && step.n !== undefined && step.v)
    return explainAfter(recording.nodes[step.n], step.v, step);
  if (step.e === 'call' && frame) {
    const parameters = frame.vars.slice(0, frame.args ?? 0);
    const words: Words = [{ text: 'Call ' }, { code: frameLabel(frame) }, { text: '. ' }];
    if (!parameters.length) return [...words, { text: 'It runs in its own window, with its own variables.' }];
    words.push({ text: `It runs in its own window. Its parameter${parameters.length === 1 ? '' : 's'} ` });
    parameters.forEach(([name, value], index) => {
      if (index) words.push({ text: index === parameters.length - 1 ? ' and ' : ', ' });
      words.push({ code: `${name} = ${shortText(value, 20)}` });
    });
    words.push({ text: parameters.length === 1 ? ' is a new variable, holding the value passed in.' : ' are new variables, holding the values passed in.' });
    return words;
  }
  if (step.e === 'return' && frame) {
    const value = step.v ? shortText(step.v, 40) : 'None';
    if (step.ret === 'yield')
      return [{ code: frameLabel(frame) }, { text: ' pauses and hands out ' }, { code: value }, { text: '.' }];
    return [
      { code: frameLabel(frame) },
      { text: ' is finished and sends back ' },
      { code: value },
      { text: caller ? `. Its window closes, and Python carries on with line ${caller.line}.` : '.' },
    ];
  }
  if (step.e === 'unwind' && frame)
    return [
      { code: frameLabel(frame) },
      { text: caller ? ` stops: nothing in it caught the error, so the error goes back to line ${caller.line}.` : ' stops because of the error.' },
    ];
  if (step.e === 'exception' && step.x) return errorWords(step.x);
  return [{ text: `Line ${step.l}.` }];
}

function endWords(recording: Recording): Words {
  const { verdict, error } = recording;
  if (verdict === 'finished') return [{ text: 'The program finished.' }];
  if (verdict === 'step_limit')
    return [{ text: `Stopped after ${MAX_STEPS.toLocaleString()} steps. Is there a loop that never ends? Otherwise, try a smaller input.` }];
  if (verdict === 'time_limit')
    return [{ text: `Stopped after ${TIME_LIMIT_MS / 1000} seconds. Is there a loop that never ends?` }];
  if (verdict === 'crashed') return [{ text: 'Python stopped unexpectedly.' }];
  if (error) return errorWords(error);
  return [{ text: friendlyMessage(verdict, null, true) }];
}

function endLine(recording: Recording) {
  if (recording.error?.line) return recording.error.line;
  return recording.steps[recording.steps.length - 1]?.l ?? null;
}

/** The short note at the end of the line that just finished. */
function finishedLineNote(recording: Recording, at: number, frameId: number) {
  const step = recording.steps[at];
  if (step?.e !== 'line') return null;
  for (let index = at - 1; index >= 0; index--) {
    const earlier = recording.steps[index];
    if (topFrame(earlier)?.id !== frameId) continue;
    if (earlier.e === 'call') return null;
    if (earlier.e !== 'line') continue;
    if (earlier.l === step.l) return null;
    const changes = changesBetween(earlier, step).filter((change) => change.kind !== 'gone');
    const parts = changes.slice(0, 3).map((change) => `${change.name} = ${shortText(change.value, 18)}`);
    const printed = recording.stdout.slice(earlier.o, step.o).replace(/\n$/, '');
    if (printed) parts.push(`printed ${JSON.stringify(printed.length > 24 ? `${printed.slice(0, 23)}…` : printed)}`);
    return { line: earlier.l, note: parts.join(' · ') };
  }
  return null;
}

/** The marks for one frame's code at a step. */
function frameMarks(recording: Recording, at: number, atEnd: boolean, frame: Frame, isTop: boolean, place: Place, selected: boolean): Marks {
  const step: Step | undefined = atEnd ? undefined : recording.steps[at];
  const relLine = (line: number | null | undefined) =>
    line && line >= place.firstLine && line <= place.lastLine ? line - place.firstLine + 1 : null;
  const relRange = (span: { from: number; to: number } | undefined) =>
    span && span.from >= place.from && span.to <= place.to
      ? { from: span.from - place.from, to: span.to - place.from }
      : null;
  const evaluation = evaluationAt(recording, at, frame.id);
  const evals: Marks['evals'] = [];
  for (const [node, value] of evaluation.values) {
    const range = relRange(recording.spans[node]);
    if (range)
      evals.push({
        ...range,
        text: shortText(value, 28),
        fresh: node === evaluation.fresh,
        anchor: `node:${frame.id}:${node}`,
      });
  }
  const focusRange = evaluation.focus !== null ? relRange(recording.spans[evaluation.focus]) : null;
  const failed = evaluation.failed || (atEnd && isTop);
  // Show each parameter's value after its name in the def line.
  const badges: Marks['badges'] = [];
  const definition = recording.definitions.find((item) => item.s === frame.def);
  if (frame.name !== '<module>' && definition) {
    const starts = lineStarts(recording.code);
    const values = new Map(frame.vars);
    for (const parameter of definition.params) {
      const value = values.get(parameter.name);
      const pos = (starts[parameter.l] ?? 0) + parameter.c + parameter.name.length - place.from;
      if (value && pos >= 0 && pos <= place.to - place.from)
        badges.push({
          pos,
          text: `= ${shortText(value, 16)}`,
          fresh: isTop && step?.e === 'call',
          anchor: `param:${frame.id}:${parameter.name}`,
        });
    }
  }
  // A loop taking an item, or a value being stored: outline where, and show the value.
  let stepFocus = focusRange;
  let stepAnchor: string | undefined;
  if (isTop && step?.n !== undefined && (step.e === 'next' || step.e === 'loop_end' || step.e === 'store')) {
    const range = relRange(recording.spans[step.n]);
    if (range) {
      stepFocus = range;
      const value = step.e === 'next' ? step.v : undefined;
      // A store has no badge: the outlined variable is where its value flies from.
      if (step.e === 'store') stepAnchor = `store:${frame.id}`;
      else if (step.e === 'loop_end') badges.push({ pos: range.to, text: 'no more items', fresh: true });
      else if (value)
        badges.push({ pos: range.to, text: `→ ${shortText(value, 24)}`, fresh: true, anchor: `next:${frame.id}` });
    }
  }
  // A function returning: show the value leaving, at the end of the line.
  if (isTop && step?.e === 'return' && step.v) {
    const lines = recording.code.split('\n');
    const pos = lineStarts(recording.code)[step.l] + (lines[step.l - 1]?.length ?? 0) - place.from;
    if (pos >= 0 && pos <= place.to - place.from)
      badges.push({ pos, text: `→ ${shortText(step.v, 24)}`, fresh: true, anchor: `ret:${frame.id}` });
  }
  const marks: Marks = {
    ...NO_MARKS,
    evals,
    badges,
    focus: stepFocus ? { ...stepFocus, failed, anchor: stepAnchor } : null,
    selected: selected && !isTop ? relLine(frame.line) : null,
  };
  if (!isTop) {
    const waiting = relLine(frame.line);
    return { ...marks, waiting: waiting ? [waiting] : [] };
  }
  const kind = stepKind(step, recording);
  const line = step ? step.l : endLine(recording);
  if (!line) return marks;
  const previous = step ? finishedLineNote(recording, at, frame.id) : null;
  const current = relLine(line);
  return {
    ...marks,
    current: current ? { line: current, kind } : null,
    previous: previous && relLine(previous.line) ? { line: relLine(previous.line)!, note: previous.note } : null,
  };
}

// ---- Values moving around ----

type Flight = { from: string; to: string; text: string; fromPrevious?: boolean; delay?: number };

/** Where values move on this step: from a variable, into a variable, or back from a call. */
function flightsFor(recording: Recording, at: number): Flight[] {
  const step = recording.steps[at];
  const previous = recording.steps[at - 1];
  const frame = topFrame(step);
  if (!step || !frame || step.n === undefined) {
    if (step?.e !== 'call' || !frame) return [];
  }
  const node = step.n !== undefined ? recording.nodes[step.n] : undefined;
  // Looking up a variable: its value comes out of the variable table.
  if (step.e === 'after' && node?.k === 'Name' && node.name && step.v) {
    const found = lookupOf(step, node.name);
    return found
      ? [{ from: `var:${found.frameId}:${node.name}`, to: `node:${frame.id}:${step.n}`, text: shortText(step.v, 24), fromPrevious: true }]
      : [];
  }
  // input(): the line it read comes out of the Input box.
  if (step.e === 'after' && node?.k === 'Call' && node.fn === 'input' && step.v && previous) {
    const line = recording.stdin.slice(0, previous.i).split('\n').length - 1;
    return [{ from: `input:${line}`, to: `node:${frame.id}:${step.n}`, text: shortText(step.v, 24), fromPrevious: true }];
  }
  // print(): the text goes into the Output box.
  if (step.e === 'after' && node?.k === 'Call' && node.fn === 'print' && previous) {
    const printed = recording.stdout.slice(previous.o, step.o).replace(/\n$/, '');
    return printed
      ? [{ from: `node:${frame.id}:${step.n}`, to: 'output:new', text: printed.length > 24 ? `${printed.slice(0, 23)}…` : printed }]
      : [];
  }
  // Back from a call: the return value travels to where the call was.
  if (step.e === 'after' && node?.k === 'Call' && previous?.e === 'return' && step.v) {
    const callee = topFrame(previous);
    return callee
      ? [{ from: `ret:${callee.id}`, to: `node:${frame.id}:${step.n}`, text: shortText(step.v, 24), fromPrevious: true }]
      : [];
  }
  // Storing: the value goes into the variable table.
  if (step.e === 'store' && node) {
    const name = node.names?.[0];
    if (!name) return [];
    const owner = frame.vars.some(([other]) => other === name) ? frame : step.f[0];
    const value = step.v ?? owner?.vars.find(([other]) => other === name)?.[1];
    return [
      {
        from: `store:${frame.id}`,
        to: `var:${owner?.id ?? frame.id}:${name}`,
        text: value ? shortText(value, 24) : name,
      },
    ];
  }
  // A call: each argument becomes the value of a parameter.
  if (step.e === 'call') {
    const caller = step.f[step.f.length - 2];
    const definition = recording.definitions.find((item) => item.s === frame.def);
    if (!caller || !definition) return [];
    const callNode = evaluationAt(recording, at, caller.id).focus;
    const call = callNode !== null ? recording.nodes[callNode] : undefined;
    const flights: Flight[] = [];
    definition.params.forEach((parameter, index) => {
      const value = frame.vars.find(([other]) => other === parameter.name)?.[1];
      if (!value) return;
      const argument = call?.k === 'Call' ? (call.args?.[index] ?? call.kwargs?.[parameter.name]) : undefined;
      flights.push({
        from: argument != null ? `node:${caller.id}:${argument}` : `param:${frame.id}:${parameter.name}`,
        to: `var:${frame.id}:${parameter.name}`,
        text: shortText(value, 24),
        delay: index * 90,
      });
    });
    return flights;
  }
  return [];
}

// ---- Function windows ----

function placeOf(recording: Recording, starts: number[], frame: Frame): Place {
  const lines = recording.code.split('\n');
  const definition = recording.definitions.find((item) => item.s === frame.def);
  const firstLine = definition?.s ?? frame.line;
  const lastLine = Math.min(definition?.e ?? frame.line, lines.length);
  return {
    firstLine,
    lastLine,
    from: starts[firstLine] ?? 0,
    to: (starts[lastLine] ?? 0) + (lines[lastLine - 1]?.length ?? 0),
  };
}

function FrameWindow({
  frame,
  recording,
  place,
  marks,
  hidden,
  style,
  waitingLine,
  onAnchor,
}: {
  frame: Frame;
  recording: Recording;
  place: Place;
  marks: Marks;
  hidden: number;
  style: CSSProperties;
  /** The line, within this window, waiting for a call to return. */
  waitingLine: number | null;
  /** Reports how far below the window's top that line ends. */
  onAnchor: (bottom: number | null) => void;
}) {
  const codeBox = useRef<HTMLDivElement>(null);
  return (
    <section
      style={style}
      data-exit={`window:${frame.id}`}
      className="anim-window pointer-events-auto absolute overflow-hidden rounded-2xl border-2 border-[#a07dff] bg-[#16251e] shadow-[0_18px_50px_rgba(10,25,18,.45)]"
    >
      <header className="flex items-center justify-between gap-2 bg-[#2a2446] px-3 py-2">
        <span className="truncate font-mono text-sm font-bold text-[#e4dbff]">{callText(frame)}</span>
        {hidden > 0 && (
          <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-white/60">
            +{hidden} more calls underneath
          </span>
        )}
      </header>
      <div ref={codeBox}>
        <DebugEditor
          value={recording.code.slice(place.from, place.to)}
          marks={marks}
          readOnly
          mini
          firstLine={place.firstLine}
          anchorLine={waitingLine}
          onAnchor={(bottom) => onAnchor(bottom === null ? null : bottom + (codeBox.current?.offsetTop ?? 0))}
        />
      </div>
    </section>
  );
}

/** Reports how far down its windows reach, so the editor can make room for them. */
function WindowLayer({ children, onHeight }: { children: ReactNode; onHeight: (height: number) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  const report = useRef(onHeight);
  useEffect(() => {
    report.current = onHeight;
  }, [onHeight]);
  useEffect(() => {
    const element = layer.current;
    if (!element) return;
    const measure = () => {
      let bottom = 0;
      for (const child of element.children) {
        const box = child as HTMLElement;
        bottom = Math.max(bottom, box.offsetTop + box.offsetHeight);
      }
      report.current(bottom);
    };
    const observer = new ResizeObserver(measure);
    for (const child of element.children) observer.observe(child);
    return () => observer.disconnect();
  });
  useEffect(() => () => report.current(0), []);
  return (
    <div ref={layer} className="pointer-events-none absolute inset-0 z-10">
      {children}
    </div>
  );
}

// ---- Help ----

function HelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const rows: [string, string, string][] = [
    ['Run', RUN_KEY, 'Run the whole program and show its output.'],
    ['Debug', 'F5', 'Run the program one step at a time, starting before the first line.'],
    ['Step into', 'F7', 'The smallest step: one part of an expression, or into a function.'],
    ['Step over', 'F6', 'Finish the outlined expression, or the whole line.'],
    ['Step out', 'F8', 'Finish the current function and go back to its caller.'],
    ['Resume', 'F5', 'Run to the next breakpoint, or to the end.'],
    ['Back', 'F9', 'Go back a step. The whole run is recorded, so you can rewind.'],
    ['Stop', 'Shift+F5', 'Stop debugging so you can edit.'],
  ];
  const colours: [string, string][] = [
    ['bg-[#dff46c]', 'The line Python is on, and the value it has just worked out'],
    ['bg-[#8ed8ff]', 'Values already worked out on this line, and a variable being looked up'],
    ['bg-[#a07dff]', 'A function call, and lines waiting for one to return'],
    ['bg-[#46b97a]', 'A function returning a value'],
    ['bg-[#ff6e5a]', 'An error'],
  ];
  return (
    <Dialog open={open} onOpenChange={(value) => !value && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl font-black text-[#173f2b]">Using the Sandbox</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 text-sm leading-6 text-[#435b4b]">
          <table className="w-full">
            <tbody>
              {rows.map(([name, key, what]) => (
                <tr key={name} className="align-top">
                  <td className="whitespace-nowrap pr-3 font-bold text-[#173f2b]">{name}</td>
                  <td className="whitespace-nowrap pr-3">
                    <kbd className="rounded bg-[#edf3ee] px-1.5 py-0.5 font-mono text-xs font-bold">{key}</kbd>
                  </td>
                  <td>{what}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            As Python works through a line, each part is replaced by its value, so you can watch{' '}
            <span className="font-mono">total + number</span> become{' '}
            <span className="font-mono">4 + 10</span> and then <span className="font-mono">14</span>.
            A function call opens in its own window, with its own variables. With{' '}
            <b>Animations</b> on, values fly between the code and the tables: out of Variables
            when looked up, into Variables when stored, from a call into its parameters, and
            back again when a function returns.
          </p>
          <ul className="space-y-1">
            {colours.map(([colour, label]) => (
              <li key={label} className="flex items-center gap-2">
                <span className={`size-3 shrink-0 rounded-sm ${colour}`} />
                {label}
              </li>
            ))}
          </ul>
          <p>
            Click a line number to set a <b className="text-[#d6402f]">● breakpoint</b>. In
            Variables, green rows are new and yellow rows have changed. In Input, ✓ marks lines{' '}
            <span className="font-mono">input()</span> has read and ▸ the next one.
          </p>
          <p className="text-xs text-[#6b7f71]">
            Programs stop after {TIME_LIMIT_MS / 1000} seconds, and debugging records up to{' '}
            {MAX_STEPS.toLocaleString()} steps. Input has to be typed in before running.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- Input and output ----

function InputView({ stdin, read, readBefore }: { stdin: string; read: number; readBefore: number }) {
  const lines: { text: string; done: boolean; justRead: boolean }[] = [];
  let start = 0;
  const all = stdin ? stdin.split('\n') : [];
  all.forEach((text, index) => {
    const end = start + text.length + 1;
    const done = end <= read || (index === all.length - 1 && read >= stdin.length);
    lines.push({ text, done, justRead: done && Math.min(end, stdin.length) > readBefore });
    start = end;
  });
  const next = lines.findIndex((line) => !line.done);
  return (
    <div className="font-mono text-sm leading-6">
      {lines.map((line, index) => (
        <div
          key={index}
          className={`flex gap-2 rounded px-1 ${
            line.justRead ? 'bg-[#dff46c]/20 text-[#f4ffc2]' : line.done ? 'text-white/30' : 'text-[#e7f7ea]'
          }`}
        >
          <span className="w-3 shrink-0 text-center text-xs leading-6">
            {line.done ? '✓' : index === next ? '▸' : ''}
          </span>
          <span data-anchor={`input:${index}`} className="min-w-0 flex-1 whitespace-pre-wrap break-all">
            {line.text || ' '}
          </span>
        </div>
      ))}
    </div>
  );
}

function OutputView({ text, newFrom }: { text: string; newFrom: number }) {
  const end = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    // Scroll only the Output box, never the page.
    const box = end.current?.closest('[data-output]');
    if (box) box.scrollTop = box.scrollHeight;
  }, [text]);
  return (
    <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-6 text-[#e7f7ea]">
      {text.slice(0, newFrom)}
      {newFrom < text.length && (
        <mark data-anchor="output:new" className="rounded bg-[#dff46c]/25 text-[#f4ffc2]">
          {text.slice(newFrom)}
        </mark>
      )}
      <span ref={end} />
    </pre>
  );
}

function IoBox({
  title,
  aside,
  children,
  output = false,
}: {
  title: string;
  aside?: ReactNode;
  children?: ReactNode;
  output?: boolean;
}) {
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-white/10 bg-black/20">
      <div className="flex min-h-8 items-center justify-between gap-2 border-b border-white/10 px-3 py-1">
        <span className="text-xs font-bold uppercase text-white/45">{title}</span>
        {aside}
      </div>
      <div data-output={output ? '' : undefined} className="h-36 overflow-auto p-2">
        {children}
      </div>
    </div>
  );
}

function StepButton({
  icon,
  label,
  hint,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  hint: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={hint}
      aria-label={label}
      className="flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-bold text-white/75 transition hover:bg-white/10 hover:text-white disabled:pointer-events-none disabled:opacity-30 [&_svg]:size-4"
    >
      {icon}
      <span className="hidden md:inline">{label}</span>
    </button>
  );
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="mt-6 first:mt-0">
    <h2 className="mb-2 text-xs font-black uppercase tracking-[.13em] text-[#6d49c9]">{title}</h2>
    {children}
  </section>
);

// ---- The page ----

type Session = { recording: Recording; at: number };

export default function Sandbox() {
  const [saved] = useState(readSavedDebugger);
  const [code, setCode] = useState(saved.code ?? EXAMPLES[0].code);
  const [stdin, setStdin] = useState(saved.stdin ?? (saved.code ? '' : EXAMPLES[0].stdin));
  const [source, setSource] = useState<DebuggerSource | null>(saved.source ?? null);
  // Code from a shared link, waiting for the student to say it may replace theirs.
  const [incoming, setIncoming] = useState<{ code: string; stdin: string } | null>(null);
  const [breakpoints, setBreakpoints] = useState<Set<number>>(() => new Set());
  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState<'run' | 'debug' | null>(null);
  const [ran, setRan] = useState<RunResult | null>(null);
  const [selectedFrame, setSelectedFrame] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [problem, setProblem] = useState('');
  const [help, setHelp] = useState(false);
  const [copied, setCopied] = useState(false);
  const [anchor, setAnchor] = useState<number | null>(null);
  const [windowsHeight, setWindowsHeight] = useState(0);
  // How far down each window its waiting line ends, so the next window opens below it.
  const [windowAnchors, setWindowAnchors] = useState<Record<number, number>>({});
  // Counts attempts to type while debugging, to draw attention to Stop.
  const [nudge, setNudge] = useState(0);
  const [motion, setMotion] = useState(readMotionSetting);
  const page = useRef<HTMLElement>(null);
  const lastDrawn = useRef<{ snapshot: Snapshot; at: number; recording: Recording } | null>(null);
  const runId = useRef(0);

  useEffect(() => {
    saveDebugger({ code, stdin, source });
  }, [code, stdin, source]);

  const steps = useMemo(() => session?.recording.steps ?? [], [session]);
  const at = session?.at ?? 0;
  const atEnd = session !== null && at >= steps.length;
  const step: Step | undefined = session ? steps[at] : undefined;
  const before: Step | undefined = session && at > 0 ? steps[at - 1] : undefined;
  const debugging = session !== null;
  const recording = session?.recording;
  const finished = atEnd && recording?.verdict === 'finished';
  // At the end of a failed run, draw the step where it failed.
  const drawAt = atEnd && !finished ? Math.max(steps.length - 1, 0) : at;

  // At the end there is no recorded step, so build one from the final state.
  const shown: Step | undefined = useMemo(() => {
    if (!session) return undefined;
    if (step) return step;
    const rec = session.recording;
    const last = rec.steps[rec.steps.length - 1];
    const frames =
      rec.verdict === 'finished' && rec.final
        ? [{ id: rec.steps[0]?.f[0]?.id ?? 1, name: '<module>', line: 0, vars: rec.final }]
        : rec.verdict === 'runtime_error'
          ? framesAtError(rec.steps)
          : (last?.f ?? []);
    return { e: 'line', l: 0, f: frames, o: rec.stdout.length, i: rec.read ?? last?.i ?? 0 };
  }, [session, step]);

  const frames = useMemo(() => shown?.f ?? [], [shown]);
  const globals = frames[0];
  const topId = frames[frames.length - 1]?.id;
  const functionFrames = finished ? [] : frames.slice(1);
  const visibleFrames = functionFrames.slice(-4);
  const hiddenFrames = functionFrames.length - visibleFrames.length;
  const starts = useMemo(() => lineStarts(recording?.code ?? ''), [recording]);

  const lookup = useMemo(() => {
    if (!step || step.e !== 'after' || step.n === undefined || !recording) return null;
    const node = recording.nodes[step.n];
    return node.k === 'Name' && node.name ? lookupOf(step, node.name) : null;
  }, [step, recording]);

  const mainMarks: Marks = useMemo(() => {
    if (!recording) {
      const line = ran?.verdict === 'runtime_error' ? ran.error?.line : null;
      if (!ran?.error || !line) return NO_MARKS;
      return { ...NO_MARKS, current: { line, kind: 'error' } };
    }
    if (finished) return NO_MARKS;
    if (!globals) {
      const line = endLine(recording);
      return line ? { ...NO_MARKS, current: { line, kind: 'error' } } : NO_MARKS;
    }
    const place: Place = { firstLine: 1, lastLine: starts.length - 1, from: 0, to: recording.code.length };
    return frameMarks(recording, drawAt, atEnd, globals, frames.length === 1, place, selectedFrame === globals.id);
  }, [ran, recording, globals, atEnd, finished, starts, drawAt, frames.length, selectedFrame]);

  // What is happening, in words, shown above the timeline.
  const explanation: { tone: LineKind; words: Words } | null = recording
    ? { tone: stepKind(step, recording), words: step ? stepWords(step, recording, at) : endWords(recording) }
    : ran?.verdict === 'runtime_error' && ran.error
      ? { tone: 'error', words: errorWords(ran.error) }
      : null;

  // After each step is drawn: fade out what disappeared, and fly values between places.
  useEffect(() => {
    const root = page.current;
    if (!root) return;
    const frame = requestAnimationFrame(() => {
      const now = snapshot(root, motion);
      const last = lastDrawn.current;
      lastDrawn.current = recording ? { snapshot: now, at, recording } : null;
      if (!motion || !recording || !last || last.recording !== recording) return;
      for (const [key, item] of last.snapshot.exits) if (!now.exits.has(key)) ghost(item.clone, item.rect);
      if (at !== last.at + 1) return;
      for (const flight of flightsFor(recording, at)) {
        const from = (flight.fromPrevious ? last.snapshot : now).anchors.get(flight.from) ?? last.snapshot.anchors.get(flight.from);
        const to = now.anchors.get(flight.to);
        if (!from || !to) continue;
        fly(from, to, flight.text, root.querySelector(`[data-anchor="${CSS.escape(flight.to)}"]`), flight.delay);
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  const goTo = (index: number) => {
    setSelectedFrame(null);
    setSession((current) =>
      current ? { ...current, at: Math.max(0, Math.min(index, current.recording.steps.length)) } : current,
    );
  };

  const imports = () => (source ? source.allowedImports : [...ALLOWED_SANDBOX_IMPORTS]);

  const run = async () => {
    if (busy || session || !code.trim()) return;
    const id = ++runId.current;
    setProblem('');
    setRan(null);
    setBusy('run');
    try {
      const result = await recorder.run(code, stdin, imports());
      if (runId.current === id) setRan(result);
    } catch (error) {
      if (runId.current === id) setProblem((error as Error).message);
    } finally {
      if (runId.current === id) setBusy(null);
    }
  };

  const debug = async () => {
    if (busy || !code.trim()) return;
    const id = ++runId.current;
    setProblem('');
    setRan(null);
    setPlaying(false);
    setBusy('debug');
    try {
      const result = await recorder.record(code, stdin, imports());
      if (runId.current !== id) return;
      setSelectedFrame(null);
      setWindowAnchors({});
      setNudge(0);
      setSession({ recording: result, at: 0 });
    } catch (error) {
      if (runId.current === id) setProblem((error as Error).message);
    } finally {
      if (runId.current === id) setBusy(null);
    }
  };

  const stop = () => {
    runId.current++;
    recorder.cancel();
    setBusy(null);
    setPlaying(false);
    setSession(null);
    setSelectedFrame(null);
  };

  const act = {
    run: () => void run(),
    debug: () => (session ? goTo(resume(steps, at, breakpoints)) : void debug()),
    stop,
    back: () => goTo(at - 1),
    over: () => goTo(stepOver(steps, at, breakpoints)),
    into: () => goTo(stepInto(steps, at)),
    out: () => goTo(stepOut(steps, at, breakpoints)),
  };
  const actRef = useRef(act);
  useEffect(() => {
    actRef.current = act;
  });

  useEffect(() => {
    void recorder.warm().catch(() => {});
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        actRef.current.run();
        return;
      }
      const keys: Record<string, keyof typeof act> = event.shiftKey
        ? { F5: 'stop' }
        : { F5: 'debug', F6: 'over', F7: 'into', F8: 'out', F9: 'back' };
      const action = keys[event.key];
      if (!action) return;
      event.preventDefault();
      actRef.current[action]();
    };
    window.addEventListener('keydown', onKey);
    // Coming from a question's Debug button: start straight away.
    if (new URLSearchParams(location.search).has('debug')) {
      history.replaceState(null, '', './?page=sandbox');
      actRef.current.debug();
    }
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Play: step into, one step at a time, until a breakpoint or the end.
  useEffect(() => {
    if (!playing || !session || at >= steps.length) return;
    const timer = setTimeout(() => {
      const next = stepInto(steps, at);
      goTo(next);
      const nextStep = steps[next];
      if (!nextStep || (nextStep.e === 'line' && breakpoints.has(nextStep.l))) setPlaying(false);
    }, 500);
    return () => clearTimeout(timer);
  }, [playing, session, at, steps, breakpoints]);

  const editCode = (text: string) => {
    setCode(text);
    setRan(null);
  };

  const share = () => {
    void shareLink(code, stdin)
      .then((link) => navigator.clipboard?.writeText(link))
      .then(() => {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      });
  };

  const openShared = (shared: { code: string; stdin: string }) => {
    editCode(shared.code);
    setStdin(shared.stdin);
    setSource(null);
    setIncoming(null);
  };

  // Opened from a shared link: load it, asking first if it would replace the student's own code.
  const codeNow = useRef(code);
  useEffect(() => {
    codeNow.current = code;
  }, [code]);
  useEffect(() => {
    const check = () =>
      void readSharedLink().then((shared) => {
        if (!shared) return;
        clearSharedLink();
        const own = codeNow.current.trim();
        const replaceable =
          !own || own === shared.code.trim() || EXAMPLES.some((example) => example.code.trim() === own);
        if (replaceable) {
          setCode(shared.code);
          setStdin(shared.stdin);
          setSource(null);
        } else setIncoming(shared);
      });
    check();
    // A link opened in a tab already showing the Sandbox only changes the #.
    window.addEventListener('hashchange', check);
    return () => window.removeEventListener('hashchange', check);
  }, []);

  const output = recording ? recording.stdout.slice(0, shown?.o ?? 0) : (ran?.stdout ?? '');
  const frameBefore = (frame: Frame | undefined) =>
    frame && before ? before.f.find((candidate) => candidate.id === frame.id) : undefined;
  const runStatus =
    ran?.verdict === 'finished'
      ? `Finished in ${ran.timeMs} ms`
      : ran?.verdict === 'runtime_error'
        ? 'Stopped with an error'
        : null;
  const runMessage =
    ran && ran.verdict !== 'finished' && ran.verdict !== 'runtime_error'
      ? friendlyMessage(ran.verdict, null, true)
      : null;
  const darkButton =
    'h-11 border-white/15 bg-white/5 font-extrabold text-white hover:bg-white/10 hover:text-white';
  const darkKey =
    'ml-1 hidden rounded bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white/75 sm:inline';

  return (
    <main ref={page} className={`min-h-screen bg-[#f7faf7] text-[#193d2a] ${motion ? '' : 'motion-off'}`}>
      <header className="border-b border-[#d8e7dc] bg-white">
        <div className="mx-auto flex h-16 max-w-[1500px] items-center justify-between gap-3 px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <a href="./" className="flex items-center gap-3" aria-label="PySprout home">
              <span className="grid size-9 place-items-center rounded-xl bg-[#dff46c]">
                <Sprout className="size-5" />
              </span>
              <span className="hidden text-lg font-black tracking-[-.04em] md:inline">PySprout</span>
            </a>
            <ModeSwitch active="sandbox" />
          </div>
          {source && (
            <a
              href={source.returnTo}
              className="flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-bold text-[#526b5a] hover:bg-[#f1f7f2] hover:text-[#173f2b]"
            >
              <ArrowLeft className="size-4 shrink-0" />
              <span className="truncate">Back to {source.title}</span>
            </a>
          )}
        </div>
      </header>

      <section className="p-4 sm:p-7 lg:p-9">
        <div className="mx-auto max-w-6xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="mb-1 text-xs font-black uppercase tracking-[.15em] text-[#6d49c9]">
                Sandbox · Python {__PYTHON_VERSION__}
              </p>
              <h1 className="text-3xl font-black tracking-[-.045em] sm:text-4xl">
                {source ? source.title : 'Try it out'}
              </h1>
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <select
                value=""
                disabled={debugging}
                onChange={(event) => {
                  const example = EXAMPLES[Number(event.target.value)];
                  if (!example) return;
                  editCode(example.code);
                  setStdin(example.stdin);
                }}
                aria-label="Load an example program"
                className="h-9 rounded-lg border border-[#d8e7dc] bg-white px-2 text-xs font-extrabold text-[#355c45] disabled:opacity-50"
              >
                <option value="" disabled>
                  Examples
                </option>
                {EXAMPLES.map((example, index) => (
                  <option key={example.title} value={index}>
                    {example.title}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                onClick={share}
                title="Copy a link that opens this code and input"
                className="h-9 bg-white px-3 text-xs font-extrabold text-[#355c45]"
              >
                {copied ? <Check className="size-4" /> : <Link className="size-4" />}
                {copied ? 'Link copied' : 'Share'}
              </Button>
              <button
                type="button"
                role="switch"
                aria-checked={motion}
                onClick={() => {
                  setMotion(!motion);
                  saveMotionSetting(!motion);
                  if (motion) clearMotion();
                }}
                title="Turn animations on or off"
                className="flex h-9 items-center gap-2 rounded-lg border border-[#d8e7dc] bg-white px-3 text-xs font-extrabold text-[#355c45]"
              >
                <span
                  className={`relative h-4 w-7 rounded-full transition-colors ${motion ? 'bg-[#78c947]' : 'bg-[#cfdcd2]'}`}
                >
                  <span
                    className={`absolute top-0.5 size-3 rounded-full bg-white shadow transition-[left] ${motion ? 'left-3.5' : 'left-0.5'}`}
                  />
                </span>
                Animations
              </button>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Help"
                title="How to use the Sandbox"
                onClick={() => setHelp(true)}
                className="size-9 text-[#62786a] hover:text-[#173f2b]"
              >
                <CircleHelp className="size-5" />
              </Button>
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-[.8fr_1.2fr]">
            <article className="order-2 self-start rounded-[20px] border bg-white p-6 shadow-[0_7px_24px_rgba(25,61,42,.05)] xl:order-1">
              <Section title="Variables">
                <div className="min-h-48 overflow-hidden rounded-xl border border-[#e3ece5]">
                  {globals && (
                    <VariableRows
                      frame={globals}
                      before={frameBefore(globals)}
                      step={shown}
                      lookup={lookup?.frameId === globals.id ? lookup.name : null}
                    />
                  )}
                  {/* Every function call's own variables, oldest first, so the newest is last. */}
                  {functionFrames.map((frame) => (
                    <div key={frame.id} data-exit={`scope:${frame.id}`} className="anim-enter">
                      <div
                        className={`border-t px-3 py-1 font-mono text-[11px] font-bold ${
                          selectedFrame === frame.id
                            ? 'border-[#a07dff] bg-[#efe9fb] text-[#5b3db0]'
                            : 'border-[#d9ccf7] bg-[#faf8ff] text-[#7a62c9]'
                        }`}
                      >
                        inside {callText(frame)}
                      </div>
                      <VariableRows
                        frame={frame}
                        before={frameBefore(frame)}
                        step={shown}
                        lookup={lookup?.frameId === frame.id ? lookup.name : null}
                        called={step?.e === 'call' && frame.id === topId}
                      />
                    </div>
                  ))}
                </div>
              </Section>
              <Section title="Call stack">
                <ol className="flex min-h-40 flex-col-reverse justify-end gap-1.5 rounded-xl border border-[#e3ece5] p-2">
                  {(finished ? [] : frames).map((frame, index) => {
                    const isTop = frame.id === topId;
                    const picked = selectedFrame === frame.id || (isTop && selectedFrame === null);
                    return (
                      <li
                        key={frame.id}
                        data-exit={`stack:${frame.id}`}
                        className="anim-enter"
                        style={{ paddingLeft: Math.min(index, 8) * 10 }}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedFrame(frame.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-left transition ${
                            picked ? 'border-[#a07dff] bg-[#f7f3ff]' : 'border-[#e3ece5] bg-white hover:bg-[#f7faf7]'
                          }`}
                        >
                          <span className="truncate font-mono text-sm font-bold text-[#173f2b]">
                            {callText(frame)}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                              !isTop
                                ? 'bg-[#efe9fb] text-[#5b3db0]'
                                : atEnd
                                  ? 'bg-[#ffe2dc] text-[#a33a2b]'
                                  : 'bg-[#dff46c] text-[#173f2b]'
                            }`}
                          >
                            line {frame.line}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </Section>
            </article>

            {/* overflow-clip rather than hidden, so the header below can stay stuck to the top. */}
            <div className="order-1 self-start overflow-clip rounded-[20px] border border-[#253c31] bg-[#16251e] shadow-[0_15px_45px_rgba(20,52,35,.14)] xl:order-2">
              <div className="sticky top-0 z-30 flex min-h-12 items-center justify-between gap-2 rounded-t-[19px] border-b border-white/10 bg-[#16251e]/95 px-4 py-2 backdrop-blur">
                <span className="flex items-center gap-2 text-xs font-bold text-white/60">
                  <Terminal className="size-4" />
                  main.py
                </span>
                {debugging ? (
                  <span className="flex flex-wrap items-center justify-end gap-0.5">
                    <StepButton icon={<StepBack />} label="Back" hint="Back one step (F9)" onClick={act.back} disabled={at === 0} />
                    <StepButton icon={<ArrowDownToLine />} label="Step into" hint="The smallest step (F7)" onClick={act.into} disabled={atEnd} />
                    <StepButton icon={<Redo2 />} label="Step over" hint="Finish this expression, or this line (F6)" onClick={act.over} disabled={atEnd} />
                    <StepButton icon={<ArrowUpFromLine />} label="Step out" hint="Finish this function (F8)" onClick={act.out} disabled={atEnd || frames.length <= 1} />
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => editCode('')}
                    disabled={!!busy}
                    className="text-white/55 hover:bg-white/10 hover:text-white"
                  >
                    <RotateCcw className="size-3.5" />
                    Clear
                  </Button>
                )}
              </div>

              <div
                className="relative"
                style={{ minHeight: windowsHeight ? windowsHeight + 16 : undefined }}
                onKeyDownCapture={(event) => {
                  if (!debugging || event.ctrlKey || event.metaKey || event.altKey) return;
                  if (event.key.length === 1 || ['Backspace', 'Delete', 'Enter', 'Tab'].includes(event.key))
                    setNudge((count) => count + 1);
                }}
                onPasteCapture={() => debugging && setNudge((count) => count + 1)}
              >
                <DebugEditor
                  value={recording ? recording.code : code}
                  onChange={editCode}
                  onBreakpoints={setBreakpoints}
                  onRun={act.run}
                  marks={mainMarks}
                  readOnly={debugging || !!busy}
                  anchorLine={visibleFrames.length && globals ? globals.line : null}
                  onAnchor={setAnchor}
                />
                {recording && visibleFrames.length > 0 && anchor !== null && (
                  <WindowLayer onHeight={setWindowsHeight}>
                    {visibleFrames.map((frame, index) => {
                      const place = placeOf(recording, starts, frame);
                      const left = 12 + index * 24;
                      let top = anchor + 6;
                      for (const parent of visibleFrames.slice(0, index))
                        top += (windowAnchors[parent.id] ?? 120) + 6;
                      const isTop = frame.id === topId;
                      return (
                        <FrameWindow
                          key={frame.id}
                          frame={frame}
                          recording={recording}
                          place={place}
                          marks={frameMarks(recording, drawAt, atEnd, frame, isTop, place, selectedFrame === frame.id)}
                          waitingLine={isTop ? null : frame.line - place.firstLine + 1}
                          onAnchor={(bottom) => {
                            if (bottom === null) return;
                            setWindowAnchors((known) =>
                              known[frame.id] === bottom ? known : { ...known, [frame.id]: bottom },
                            );
                          }}
                          hidden={index === 0 ? hiddenFrames : 0}
                          style={{
                            top,
                            left,
                            width: `calc(100% - ${left + 12}px)`,
                            zIndex: index + 1,
                          }}
                        />
                      );
                    })}
                  </WindowLayer>
                )}
              </div>

              <div className="border-t border-white/10 bg-black/15 p-4">
                {(debugging || explanation) && (
                  <p
                    aria-live="polite"
                    className={`mb-3 flex min-h-[3.25rem] items-start gap-2.5 rounded-xl border-l-[3px] px-3 py-2 text-sm leading-[1.45] text-[#e7f7ea] ${EXPLANATION_TONES[explanation?.tone ?? 'next']}`}
                  >
                    {explanation && <WordsView words={explanation.words} />}
                  </p>
                )}
                {debugging && steps.length > 0 && (
                  <div className="mb-3 flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        if (atEnd) goTo(0);
                        setPlaying((value) => atEnd || !value);
                      }}
                      aria-label={playing ? 'Pause' : 'Play'}
                      title={playing ? 'Pause' : 'Play the steps one after another'}
                      className="grid size-7 shrink-0 place-items-center rounded-full bg-white/10 text-white hover:bg-white/20"
                    >
                      {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5 translate-x-px" />}
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={steps.length}
                      value={at}
                      onChange={(event) => goTo(Number(event.target.value))}
                      aria-label="Timeline"
                      className="h-1.5 w-full cursor-pointer accent-[#dff46c]"
                    />
                    <span className="w-24 shrink-0 text-right font-mono text-xs font-bold text-white/50">
                      {atEnd ? steps.length : at + 1} / {steps.length}
                    </span>
                  </div>
                )}
                <div className="mb-4 grid gap-3 sm:grid-cols-2">
                  <IoBox
                    title="Input"
                    aside={
                      !debugging &&
                      source &&
                      source.examples.length > 1 && (
                        <span className="flex gap-1">
                          {source.examples.map((example, index) => (
                            <button
                              key={index}
                              type="button"
                              onClick={() => {
                                setStdin(example);
                                setRan(null);
                              }}
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                stdin === example
                                  ? 'bg-[#dff46c] text-[#173f2b]'
                                  : 'bg-white/10 text-white/60 hover:bg-white/15'
                              }`}
                            >
                              Example {index + 1}
                            </button>
                          ))}
                        </span>
                      )
                    }
                  >
                    {recording ? (
                      <InputView stdin={recording.stdin} read={shown?.i ?? 0} readBefore={before?.i ?? 0} />
                    ) : (
                      <textarea
                        value={stdin}
                        onChange={(event) => {
                          setStdin(event.target.value);
                          setRan(null);
                        }}
                        spellCheck={false}
                        readOnly={!!busy}
                        aria-label="Program input"
                        className="block h-full w-full resize-none bg-transparent px-1 font-mono text-sm leading-6 text-[#e7f7ea] outline-none"
                      />
                    )}
                  </IoBox>
                  <IoBox
                    title="Output"
                    output
                    aside={runStatus && <span className="text-[10px] font-bold text-white/40">{runStatus}</span>}
                  >
                    <OutputView
                      text={output}
                      newFrom={recording ? Math.min(before?.o ?? output.length, output.length) : output.length}
                    />
                  </IoBox>
                </div>
                {(problem || runMessage) && (
                  <div className="mb-4 rounded-xl bg-[#51271f] p-3 text-xs font-bold text-[#ffb4a8]">
                    {problem || runMessage}
                  </div>
                )}
                <div className="grid grid-cols-2 gap-3">
                  {debugging || busy ? (
                    <Button
                      key={nudge}
                      onClick={stop}
                      variant="outline"
                      title="Stop debugging to edit the code"
                      className={`${darkButton} ${nudge ? 'stop-nudge' : ''}`}
                    >
                      <Square className="size-4" />
                      <span>Stop</span>
                      <kbd className={darkKey}>Shift+F5</kbd>
                    </Button>
                  ) : (
                    <Button onClick={act.run} disabled={!code.trim()} variant="outline" className={darkButton}>
                      <Play className="size-4" />
                      <span>Run</span>
                      <kbd className={darkKey}>{RUN_KEY}</kbd>
                    </Button>
                  )}
                  <Button
                    onClick={act.debug}
                    disabled={!code.trim() || !!busy || atEnd}
                    className="h-11 bg-[#dff46c] font-black text-[#173f2b] hover:bg-[#e9fa8c]"
                  >
                    {busy ? (
                      <LoaderCircle className="size-4 animate-spin" />
                    ) : debugging ? (
                      <FastForward className="size-4" />
                    ) : (
                      <Bug className="size-4" />
                    )}
                    <span>
                      {busy === 'run' ? 'Running…' : busy === 'debug' ? 'Starting…' : debugging ? 'Resume' : 'Debug'}
                    </span>
                    <kbd className="ml-1 hidden rounded bg-[#173f2b]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#173f2b] sm:inline">
                      F5
                    </kbd>
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
      <HelpDialog open={help} onClose={() => setHelp(false)} />
      <Dialog open={incoming !== null} onOpenChange={(open) => !open && setIncoming(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl font-black text-[#173f2b]">Open the shared code?</DialogTitle>
          </DialogHeader>
          <p className="text-sm leading-6 text-[#435b4b]">
            This link has some Python in it. Opening it replaces the code you already have in the Sandbox.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setIncoming(null)}>
              Keep my code
            </Button>
            <Button
              onClick={() => incoming && openShared(incoming)}
              className="bg-[#173f2b] font-extrabold text-white hover:bg-[#245a3e]"
            >
              Open shared code
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}
