import { basicSetup } from 'codemirror';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { javascript } from '@codemirror/lang-javascript';
import { xml } from '@codemirror/lang-xml';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { tags as t } from '@lezer/highlight';

const MONO_STACK =
  '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

const darkHighlight = HighlightStyle.define([
  { tag: t.keyword, color: '#ff7b89', fontWeight: '700' },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: '#f2f2f2' },
  { tag: [t.function(t.variableName), t.labelName], color: '#7fb5ff' },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: '#f0be6e' },
  { tag: [t.definition(t.name), t.separator], color: '#f2f2f2' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#f0be6e' },
  { tag: [t.string, t.inserted], color: '#7fd1ae' },
  { tag: t.comment, color: '#727982', fontStyle: 'italic' },
  { tag: t.tagName, color: '#7fb5ff', fontWeight: '700' },
  { tag: t.attributeName, color: '#ff9aa5' },
  { tag: t.attributeValue, color: '#7fd1ae' },
  { tag: [t.operator, t.punctuation, t.bracket], color: '#8e959e' },
]);

const lightHighlight = HighlightStyle.define([
  { tag: t.keyword, color: '#c4344c', fontWeight: '700' },
  { tag: [t.name, t.deleted, t.character, t.macroName], color: '#1a1a18' },
  { tag: [t.function(t.variableName), t.labelName], color: '#2553a8' },
  { tag: [t.color, t.constant(t.name), t.standard(t.name)], color: '#a35b00' },
  { tag: [t.definition(t.name), t.separator], color: '#1a1a18' },
  { tag: [t.number, t.bool, t.null, t.atom], color: '#a35b00' },
  { tag: [t.string, t.inserted], color: '#1e6f50' },
  { tag: t.comment, color: '#85857f', fontStyle: 'italic' },
  { tag: t.tagName, color: '#2553a8', fontWeight: '700' },
  { tag: t.attributeName, color: '#c4344c' },
  { tag: t.attributeValue, color: '#1e6f50' },
  { tag: [t.operator, t.punctuation, t.bracket], color: '#63635d' },
]);

const darkTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: '#050505',
      color: '#f2f2f2',
      fontSize: '12px',
      fontFamily: MONO_STACK,
    },
    '.cm-scroller': {
      overflow: 'auto',
      lineHeight: '20px',
      padding: '8px 0',
      fontFamily: 'inherit',
    },
    '.cm-content': {
      padding: '0 14px 24px 8px',
      caretColor: '#e0475b',
    },
    '.cm-line': {
      lineHeight: '20px',
      padding: '0 2px 0 6px',
    },
    '.cm-gutters': {
      backgroundColor: '#050505',
      color: '#5f5f5f',
      border: 'none',
      borderRight: '1px solid #1f1f1f',
      padding: '0 0 24px 0',
      userSelect: 'none',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '30px',
      padding: '0 4px 0 8px',
      lineHeight: '20px',
      textAlign: 'right',
      fontVariantNumeric: 'tabular-nums',
    },
    '.cm-foldGutter': {
      width: '16px',
    },
    '.cm-foldGutter .cm-gutterElement': {
      padding: '0',
      lineHeight: '20px',
      textAlign: 'center',
    },
    '.cm-foldGutter .cm-gutterElement span': {
      display: 'inline-block',
      lineHeight: '20px',
      fontSize: '10px',
      fontFamily: 'system-ui, sans-serif',
      verticalAlign: 'top',
      transform: 'translateY(-1px)',
    },
    '.cm-activeLine': {
      backgroundColor: '#111111',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#111111',
      color: '#d4d4d4',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(224, 71, 91, 0.25) !important',
    },
    '&.cm-focused .cm-cursor': {
      borderLeftColor: '#e0475b',
      borderLeftWidth: '2px',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#111111',
      border: '1px solid #333333',
      color: '#9a9a9a',
      borderRadius: '0',
    },
    '.cm-tooltip': {
      backgroundColor: '#0a0a0a',
      border: '1px solid #383838',
      color: '#f2f2f2',
      borderRadius: '0',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#e0475b',
      color: '#ffffff',
    },
    '.cm-panels': {
      backgroundColor: '#0a0a0a',
      color: '#f2f2f2',
      borderColor: '#1f1f1f',
    },
  },
  { dark: true }
);

const lightTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      backgroundColor: '#ffffff',
      color: '#1a1a18',
      fontSize: '12px',
      fontFamily: MONO_STACK,
    },
    '.cm-scroller': {
      overflow: 'auto',
      lineHeight: '20px',
      padding: '8px 0',
      fontFamily: 'inherit',
    },
    '.cm-content': {
      padding: '0 14px 24px 8px',
      caretColor: '#d9384e',
    },
    '.cm-line': {
      lineHeight: '20px',
      padding: '0 2px 0 6px',
    },
    '.cm-gutters': {
      backgroundColor: '#fafaf8',
      color: '#96968e',
      border: 'none',
      borderRight: '1px solid #e6e6e0',
      padding: '0 0 24px 0',
      userSelect: 'none',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      minWidth: '30px',
      padding: '0 4px 0 8px',
      lineHeight: '20px',
      textAlign: 'right',
      fontVariantNumeric: 'tabular-nums',
    },
    '.cm-foldGutter': {
      width: '16px',
    },
    '.cm-foldGutter .cm-gutterElement': {
      padding: '0',
      lineHeight: '20px',
      textAlign: 'center',
    },
    '.cm-foldGutter .cm-gutterElement span': {
      display: 'inline-block',
      lineHeight: '20px',
      fontSize: '10px',
      fontFamily: 'system-ui, sans-serif',
      verticalAlign: 'top',
      transform: 'translateY(-1px)',
    },
    '.cm-activeLine': {
      backgroundColor: '#f6f6f2',
    },
    '.cm-activeLineGutter': {
      backgroundColor: '#f0f0eb',
      color: '#444440',
    },
    '.cm-selectionBackground, ::selection': {
      backgroundColor: 'rgba(217, 56, 78, 0.16) !important',
    },
    '&.cm-focused .cm-cursor': {
      borderLeftColor: '#d9384e',
      borderLeftWidth: '2px',
    },
    '&.cm-focused': {
      outline: 'none',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: '#f2f2ee',
      border: '1px solid #d5d5ce',
      color: '#5c5c58',
      borderRadius: '0',
    },
    '.cm-tooltip': {
      backgroundColor: '#ffffff',
      border: '1px solid #c2c2ba',
      color: '#1a1a18',
      borderRadius: '0',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: '#d9384e',
      color: '#ffffff',
    },
    '.cm-panels': {
      backgroundColor: '#fafaf8',
      color: '#1a1a18',
      borderColor: '#e0e0da',
    },
  },
  { dark: false }
);

function getThemeExtensions(mode) {
  return mode === 'light'
    ? [lightTheme, syntaxHighlighting(lightHighlight)]
    : [darkTheme, syntaxHighlighting(darkHighlight)];
}

export function createCodeEditor({
  parent,
  initialDoc = '',
  language = 'js',
  theme = 'dark',
  lineWrapping = false,
  onChange,
  onRunShortcut,
}) {
  let suppressChange = false;
  const themeCompartment = new Compartment();

  const langExtension = language === 'xml' ? xml() : javascript();
  const extensions = [
    basicSetup,
    langExtension,
    themeCompartment.of(getThemeExtensions(theme)),
    keymap.of([
      {
        key: 'Mod-Enter',
        run: () => {
          onRunShortcut?.();
          return true;
        },
      },
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged && !suppressChange) {
        onChange?.(update.state.doc.toString());
      }
    }),
  ];

  if (lineWrapping) {
    extensions.push(EditorView.lineWrapping);
  }

  const view = new EditorView({
    state: EditorState.create({ doc: initialDoc, extensions }),
    parent,
  });

  return {
    getValue() {
      return view.state.doc.toString();
    },
    setValue(text, { silent = true } = {}) {
      const current = view.state.doc.toString();
      if (current === text) return;
      suppressChange = silent;
      try {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: text },
        });
      } finally {
        suppressChange = false;
      }
    },
    setTheme(nextTheme) {
      view.dispatch({
        effects: themeCompartment.reconfigure(getThemeExtensions(nextTheme)),
      });
    },
    focus() {
      view.focus();
    },
    destroy() {
      view.destroy();
    },
  };
}
