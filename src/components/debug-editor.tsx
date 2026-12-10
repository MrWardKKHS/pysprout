import { useEffect, useRef } from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import { bracketMatching, indentOnInput, syntaxHighlighting } from '@codemirror/language';
import {
  Compartment,
  EditorState,
  Prec,
  RangeSet,
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from '@codemirror/state';
import {
  Decoration,
  drawSelection,
  EditorView,
  gutter,
  GutterMarker,
  keymap,
  lineNumbers,
  placeholder,
  WidgetType,
  type DecorationSet,
} from '@codemirror/view';
import { editorTheme, pythonColours } from '@/components/python-editor';

/** How the line Python is paused on should look. */
export type LineKind = 'next' | 'call' | 'return' | 'error' | 'done';

/** What to draw over the code. Lines and offsets are within this editor's text. */
export type Marks = {
  /** The line Python is on, in the frame that is running. */
  current: { line: number; kind: LineKind } | null;
  /** The line that just finished, with a short note of what it did. */
  previous: { line: number; note: string } | null;
  /** Lines waiting for a function they called to return. */
  waiting: number[];
  /** A line picked out from the call stack. */
  selected: number | null;
  /** Expressions already worked out, shown as their values. */
  evals: { from: number; to: number; text: string; fresh: boolean; anchor?: string }[];
  /** The expression being worked out. */
  focus: { from: number; to: number; failed: boolean; anchor?: string } | null;
  /** Values shown just after a position, such as a parameter's value after its name. */
  badges: { pos: number; text: string; fresh: boolean; anchor?: string }[];
};

export const NO_MARKS: Marks = {
  current: null,
  previous: null,
  waiting: [],
  selected: null,
  evals: [],
  focus: null,
  badges: [],
};

// ---- Breakpoints ----

const toggleBreakpoint = StateEffect.define<{ pos: number; on: boolean }>({
  map: (value, mapping) => ({ pos: mapping.mapPos(value.pos), on: value.on }),
});

class BreakpointMarker extends GutterMarker {
  toDOM() {
    const dot = document.createElement('span');
    dot.className = 'cm-breakpoint-dot';
    return dot;
  }
}
const breakpointMarker = new BreakpointMarker();

const breakpointField = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(set, transaction) {
    set = set.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(toggleBreakpoint)) continue;
      set = effect.value.on
        ? set.update({ add: [breakpointMarker.range(effect.value.pos)] })
        : set.update({ filter: (from) => from !== effect.value.pos });
    }
    return set;
  },
});

function breakpointLines(state: EditorState) {
  const lines = new Set<number>();
  state.field(breakpointField).between(0, state.doc.length, (from) => {
    lines.add(state.doc.lineAt(from).number);
  });
  return lines;
}

function flipBreakpoint(view: EditorView, pos: number) {
  const line = view.state.doc.lineAt(pos);
  let on = true;
  view.state.field(breakpointField).between(line.from, line.from, () => {
    on = false;
  });
  view.dispatch({ effects: toggleBreakpoint.of({ pos: line.from, on }) });
}

const breakpointGutter = [
  breakpointField,
  gutter({
    class: 'cm-breakpoint-gutter',
    markers: (view) => view.state.field(breakpointField),
    initialSpacer: () => breakpointMarker,
    domEventHandlers: {
      mousedown(view, line) {
        flipBreakpoint(view, line.from);
        return true;
      },
    },
  }),
];

// ---- Marks ----

const setMarks = StateEffect.define<Marks>();

class TextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className: string,
    /** A name the page uses to animate values to and from this widget. */
    readonly anchor?: string,
  ) {
    super();
  }
  eq(other: TextWidget) {
    return other.text === this.text && other.className === this.className && other.anchor === this.anchor;
  }
  toDOM() {
    const span = document.createElement('span');
    span.className = this.className;
    span.textContent = this.text;
    if (this.anchor) span.dataset.anchor = this.anchor;
    return span;
  }
}

class ArrowMarker extends GutterMarker {
  constructor(readonly kind: LineKind) {
    super();
  }
  eq(other: ArrowMarker) {
    return other.kind === this.kind;
  }
  toDOM() {
    const arrow = document.createElement('span');
    arrow.className = `cm-step-arrow cm-step-arrow-${this.kind}`;
    arrow.textContent = this.kind === 'error' ? '✖' : '➜';
    return arrow;
  }
}

function buildDecorations(state: EditorState, marks: Marks) {
  const doc = state.doc;
  const validLine = (line: number | null | undefined): line is number =>
    typeof line === 'number' && line >= 1 && line <= doc.lines;
  const validRange = (from: number, to: number) => from >= 0 && to <= doc.length && from <= to;
  const ranges: Range<Decoration>[] = [];
  const lineClass = (line: number, className: string) =>
    ranges.push(Decoration.line({ class: className }).range(doc.line(line).from));
  for (const line of new Set(marks.waiting)) if (validLine(line)) lineClass(line, 'cm-step-waiting');
  if (validLine(marks.selected)) lineClass(marks.selected, 'cm-step-selected');
  const { previous, current, focus } = marks;
  if (previous && validLine(previous.line) && previous.line !== current?.line)
    lineClass(previous.line, 'cm-step-previous');
  if (current && validLine(current.line))
    lineClass(current.line, `cm-step-current cm-step-${current.kind}`);
  if (focus && validRange(focus.from, focus.to) && focus.from < focus.to)
    ranges.push(
      Decoration.mark({
        class: focus.failed ? 'cm-eval-focus cm-eval-failed' : 'cm-eval-focus',
        attributes: focus.anchor ? { 'data-anchor': focus.anchor } : undefined,
      }).range(
        focus.from,
        focus.to,
      ),
    );
  for (const evaluated of marks.evals)
    if (validRange(evaluated.from, evaluated.to) && evaluated.from < evaluated.to)
      ranges.push(
        Decoration.replace({
          widget: new TextWidget(
            evaluated.text,
            evaluated.fresh ? 'cm-eval cm-eval-fresh' : 'cm-eval',
            evaluated.anchor,
          ),
        }).range(evaluated.from, evaluated.to),
      );
  if (previous && validLine(previous.line) && previous.note && previous.line !== current?.line)
    ranges.push(
      Decoration.widget({ widget: new TextWidget(previous.note, 'cm-step-note'), side: 1 }).range(
        doc.line(previous.line).to,
      ),
    );
  for (const badge of marks.badges)
    if (badge.pos >= 0 && badge.pos <= doc.length)
      ranges.push(
        Decoration.widget({
          widget: new TextWidget(badge.text, badge.fresh ? 'cm-badge cm-badge-fresh' : 'cm-badge', badge.anchor),
          side: 1,
        }).range(badge.pos),
      );
  return Decoration.set(ranges, true);
}

const marksField = StateField.define<{ marks: Marks; decorations: DecorationSet }>({
  create: () => ({ marks: NO_MARKS, decorations: Decoration.none }),
  update(value, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setMarks))
        return { marks: effect.value, decorations: buildDecorations(transaction.state, effect.value) };
    return transaction.docChanged
      ? { ...value, decorations: value.decorations.map(transaction.changes) }
      : value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
});

const arrowGutter = gutter({
  class: 'cm-step-gutter',
  markers(view) {
    const { current } = view.state.field(marksField).marks;
    if (!current || current.line < 1 || current.line > view.state.doc.lines) return RangeSet.empty;
    return RangeSet.of([new ArrowMarker(current.kind).range(view.state.doc.line(current.line).from)]);
  },
  initialSpacer: () => new ArrowMarker('next'),
});

const debugTheme = EditorView.theme({
  '.cm-breakpoint-gutter .cm-gutterElement': {
    width: '1.25rem',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
  },
  '.cm-breakpoint-gutter .cm-gutterElement:hover': { backgroundColor: 'rgba(255,110,90,.12)' },
  '.cm-breakpoint-dot': {
    display: 'inline-block',
    width: '.7rem',
    height: '.7rem',
    borderRadius: '999px',
    backgroundColor: '#ff5e4d',
    boxShadow: '0 0 0 2px rgba(255,94,77,.25)',
  },
  '.cm-step-gutter .cm-gutterElement': { width: '1.25rem', textAlign: 'center', fontWeight: '900' },
  '.cm-step-arrow-next': { color: '#dff46c' },
  '.cm-step-arrow-call': { color: '#cdb7ff' },
  '.cm-step-arrow-return': { color: '#8ee6b4' },
  '.cm-step-arrow-error': { color: '#ff8d7c' },
  '.cm-step-arrow-done': { color: '#8ee6b4' },
  '.cm-step-current': { boxShadow: 'inset 3px 0 0 currentColor' },
  '.cm-step-next': { backgroundColor: 'rgba(223,244,108,.13)', color: '#dff46c' },
  '.cm-step-call': { backgroundColor: 'rgba(160,125,255,.18)', color: '#cdb7ff' },
  '.cm-step-return': { backgroundColor: 'rgba(110,220,160,.15)', color: '#8ee6b4' },
  '.cm-step-error': { backgroundColor: 'rgba(255,110,90,.2)', color: '#ff8d7c' },
  '.cm-step-done': { backgroundColor: 'rgba(110,220,160,.1)', color: '#8ee6b4' },
  '.cm-step-previous': { backgroundColor: 'rgba(255,255,255,.04)' },
  '.cm-step-waiting': {
    backgroundColor: 'rgba(160,125,255,.08)',
    backgroundImage:
      'repeating-linear-gradient(135deg, transparent 0 6px, rgba(160,125,255,.07) 6px 12px)',
  },
  '.cm-step-selected': { outline: '1px dashed rgba(142,216,255,.7)', outlineOffset: '-1px' },
  '.cm-step-note': {
    marginLeft: '1.25rem',
    color: 'rgba(233,250,140,.65)',
    fontSize: '12px',
    fontStyle: 'italic',
    whiteSpace: 'pre',
  },
  '.cm-eval-focus': {
    borderRadius: '4px',
    outline: '1.5px solid rgba(223,244,108,.85)',
    outlineOffset: '1px',
    backgroundColor: 'rgba(223,244,108,.08)',
  },
  '.cm-eval-failed': { outlineColor: '#ff8d7c', backgroundColor: 'rgba(255,110,90,.15)' },
  '.cm-eval': {
    borderRadius: '4px',
    padding: '1px 5px',
    backgroundColor: 'rgba(142,216,255,.16)',
    color: '#bfe9ff',
    fontWeight: '700',
    boxShadow: 'inset 0 0 0 1px rgba(142,216,255,.35)',
  },
  '.cm-eval-fresh': {
    backgroundColor: '#dff46c',
    color: '#173f2b',
    boxShadow: '0 0 0 3px rgba(223,244,108,.25)',
  },
  '.cm-badge': {
    marginLeft: '2px',
    padding: '0 4px',
    borderRadius: '4px',
    fontSize: '12px',
    fontWeight: '700',
    color: '#bfe9ff',
    backgroundColor: 'rgba(142,216,255,.14)',
  },
  '.cm-badge-fresh': { color: '#173f2b', backgroundColor: '#dff46c' },
  '&.cm-readonly .cm-content': { caretColor: 'transparent' },
});

const miniTheme = EditorView.theme({
  '&, .cm-scroller, .cm-content, .cm-gutters': { minHeight: '0 !important' },
  '.cm-content': { padding: '.5rem 0 !important' },
});

// Clicking a line number sets a breakpoint, so it gets a pointer like the breakpoint gutter.
const lineNumberPointer = EditorView.theme({ '.cm-lineNumbers .cm-gutterElement': { cursor: 'pointer' } });

const readOnlyExtension = (on: boolean): Extension => [
  EditorState.readOnly.of(on),
  EditorView.editorAttributes.of({ class: on ? 'cm-readonly' : '' }),
];

export function DebugEditor({
  value,
  onChange,
  onBreakpoints,
  onRun,
  marks,
  readOnly,
  mini = false,
  firstLine = 1,
  anchorLine = null,
  onAnchor,
}: {
  value: string;
  onChange?: (value: string) => void;
  onBreakpoints?: (lines: Set<number>) => void;
  /** Ctrl+Enter. */
  onRun?: () => void;
  marks: Marks;
  readOnly: boolean;
  /** A small read-only view, as in a function's window. */
  mini?: boolean;
  /** The line number to show on the first line. */
  firstLine?: number;
  /** Reports how far below the top of the editor this line ends, in pixels. */
  anchorLine?: number | null;
  onAnchor?: (bottom: number | null) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const editable = useRef(new Compartment());
  const callbacks = useRef({ onChange, onBreakpoints, onRun, onAnchor });
  useEffect(() => {
    callbacks.current = { onChange, onBreakpoints, onRun, onAnchor };
  }, [onChange, onBreakpoints, onRun, onAnchor]);

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          mini ? [] : breakpointGutter,
          lineNumbers({
            formatNumber: (line) => String(line + firstLine - 1),
            domEventHandlers: mini
              ? {}
              : {
                  mousedown(target, line) {
                    flipBreakpoint(target, line.from);
                    return true;
                  },
                },
          }),
          arrowGutter,
          marksField,
          EditorView.lineWrapping,
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          python(),
          syntaxHighlighting(pythonColours),
          editorTheme,
          debugTheme,
          mini ? miniTheme : lineNumberPointer,
          mini ? [] : placeholder('# Write some Python, then press Run or Debug'),
          editable.current.of(readOnlyExtension(readOnly)),
          EditorView.contentAttributes.of({
            'aria-label': mini ? 'Function code' : 'Python program',
            spellcheck: 'false',
            autocapitalize: 'off',
            autocorrect: 'off',
          }),
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-Enter',
                run: () => {
                  callbacks.current.onRun?.();
                  return true;
                },
              },
            ]),
          ),
          keymap.of([indentWithTab, ...closeBracketsKeymap, ...defaultKeymap, ...historyKeymap]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged) callbacks.current.onChange?.(update.state.doc.toString());
            const before = update.startState.field(breakpointField, false);
            const after = update.state.field(breakpointField, false);
            if (before !== after && after) callbacks.current.onBreakpoints?.(breakpointLines(update.state));
          }),
        ],
      }),
    });
    view.current = editor;
    return () => {
      editor.destroy();
      view.current = null;
    };
    // Created once. The effects below keep it in step with the props.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);

  useEffect(() => {
    view.current?.dispatch({ effects: editable.current.reconfigure(readOnlyExtension(readOnly)) });
  }, [readOnly]);

  useEffect(() => {
    const editor = view.current;
    if (!editor) return;
    editor.dispatch({ effects: setMarks.of(marks) });
    const line = marks.current?.line;
    if (!mini && line && line >= 1 && line <= editor.state.doc.lines)
      editor.dispatch({
        effects: EditorView.scrollIntoView(editor.state.doc.line(line).from, { y: 'nearest', yMargin: 60 }),
      });
  }, [marks, mini]);

  useEffect(() => {
    const editor = view.current;
    if (!editor || !callbacks.current.onAnchor) return;
    editor.requestMeasure({
      read: () => {
        if (!anchorLine || anchorLine < 1 || anchorLine > editor.state.doc.lines) return null;
        const block = editor.lineBlockAt(editor.state.doc.line(anchorLine).from);
        return block.bottom + editor.documentTop - editor.dom.getBoundingClientRect().top;
      },
      write: (bottom) => callbacks.current.onAnchor?.(bottom),
    });
  }, [anchorLine, marks]);

  return <div ref={host} className={mini ? '' : 'min-h-64 cursor-text'} />;
}
