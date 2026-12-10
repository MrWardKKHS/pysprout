import { useEffect, useRef } from 'react';
import { closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from '@codemirror/commands';
import { python } from '@codemirror/lang-python';
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language';
import { EditorState, Prec } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  placeholder,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';

export const pythonColours = HighlightStyle.define([
  { tag: tags.keyword, color: '#cdb7ff', fontWeight: '600' },
  { tag: [tags.string, tags.special(tags.string)], color: '#a9e6a4' },
  { tag: [tags.number, tags.bool, tags.null], color: '#ffd486' },
  { tag: [tags.function(tags.variableName), tags.className], color: '#8ed8ff' },
  { tag: [tags.variableName, tags.propertyName], color: '#e7f7ea' },
  { tag: [tags.operator, tags.punctuation], color: '#c6d8ca' },
  { tag: [tags.comment, tags.meta], color: '#789688', fontStyle: 'italic' },
  { tag: tags.invalid, color: '#ff9b8d', textDecoration: 'underline' },
]);

export const editorTheme = EditorView.theme(
  {
    '&': {
      minHeight: '16rem',
      backgroundColor: 'transparent',
      color: '#e7f7ea',
      fontSize: '14px',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      minHeight: '16rem',
      overflow: 'auto',
      cursor: 'text',
      fontFamily:
        'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace',
      lineHeight: '1.75rem',
    },
    '.cm-content': {
      minHeight: '16rem',
      flexGrow: 1,
      padding: '1.25rem 0',
      caretColor: '#dff46c',
    },
    '.cm-line': { padding: '0 1.25rem' },
    '.cm-gutters': {
      minWidth: '2.75rem',
      minHeight: '16rem',
      borderRight: '1px solid rgba(255,255,255,.08)',
      backgroundColor: 'rgba(0,0,0,.1)',
      color: 'rgba(255,255,255,.28)',
      // The gutter is not text, so it should not show the text cursor.
      cursor: 'default',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '2.75rem',
      padding: '0 .75rem 0 .25rem',
    },
    '.cm-activeLineGutter': {
      backgroundColor: 'rgba(223,244,108,.08)',
      color: 'rgba(255,255,255,.6)',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,.025)' },
    // Drawn as a fixed-height bar in the middle of the cursor's box. Some browsers
    // give an empty line's cursor the full line height, so a plain border would be
    // taller there than on a line with text.
    '.cm-cursor, .cm-dropCursor': {
      borderLeft: 'none !important',
      width: '2px',
      marginLeft: '-1px',
      background: 'linear-gradient(#dff46c, #dff46c) center / 2px 1.2em no-repeat',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(109,73,201,.55) !important',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'rgba(223,244,108,.16)',
      outline: '1px solid rgba(223,244,108,.5)',
    },
    '.cm-placeholder': { color: 'rgba(255,255,255,.25)' },
  },
  { dark: true },
);

export function PythonEditor({
  value,
  onChange,
  onRunShortcut,
}: {
  value: string;
  onChange: (value: string) => void;
  onRunShortcut?: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const onChangeRef = useRef(onChange);
  const onRunShortcutRef = useRef(onRunShortcut);
  useEffect(() => {
    onChangeRef.current = onChange;
  }, [onChange]);
  useEffect(() => {
    onRunShortcutRef.current = onRunShortcut;
  }, [onRunShortcut]);

  useEffect(() => {
    if (!host.current) return;
    const editor = new EditorView({
      parent: host.current,
      state: EditorState.create({
        doc: value,
        extensions: [
          lineNumbers(),
          highlightActiveLineGutter(),
          history(),
          drawSelection(),
          indentOnInput(),
          bracketMatching(),
          closeBrackets(),
          highlightActiveLine(),
          EditorView.lineWrapping,
          python(),
          syntaxHighlighting(pythonColours),
          editorTheme,
          placeholder('# Write your Python here'),
          EditorView.contentAttributes.of({
            'aria-label': 'Python solution',
            spellcheck: 'false',
            autocapitalize: 'off',
            autocorrect: 'off',
          }),
          Prec.highest(
            keymap.of([
              {
                key: 'Mod-Enter',
                run: () => {
                  onRunShortcutRef.current?.();
                  return true;
                },
              },
              {
                key: 'Ctrl-Enter',
                run: () => {
                  onRunShortcutRef.current?.();
                  return true;
                },
              },
            ]),
          ),
          keymap.of([
            indentWithTab,
            ...closeBracketsKeymap,
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          EditorView.updateListener.of((update) => {
            if (update.docChanged)
              onChangeRef.current(update.state.doc.toString());
          }),
        ],
      }),
    });
    view.current = editor;
    const focusFromBox = (event: MouseEvent) => {
      if (
        event.target instanceof Node &&
        editor.contentDOM.contains(event.target)
      )
        return;
      if (event.target === editor.scrollDOM) {
        const rect = editor.scrollDOM.getBoundingClientRect();
        if (
          event.clientX - rect.left > editor.scrollDOM.clientWidth ||
          event.clientY - rect.top > editor.scrollDOM.clientHeight
        )
          return;
      }
      event.preventDefault();
      editor.focus();
    };
    editor.dom.addEventListener('mousedown', focusFromBox);
    return () => {
      editor.dom.removeEventListener('mousedown', focusFromBox);
      editor.destroy();
      view.current = null;
    };
    // Created once. The effect below keeps the document in step with `value`.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const editor = view.current;
    if (!editor || editor.state.doc.toString() === value) return;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: value },
    });
  }, [value]);

  return <div ref={host} className="min-h-64 cursor-text" />;
}
