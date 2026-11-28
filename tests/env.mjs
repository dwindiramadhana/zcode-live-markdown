// Offline replica of ZCode's "LexicalChatInput" composer (same config), used to
// exercise composer-format.js without touching the real app.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';
import vm from 'node:vm';

export const PATCH_PATH = process.env.ZC_PATCH || new URL('../composer-format.js', import.meta.url).pathname;

const dom = new JSDOM(
  '<!doctype html><html><head></head><body><div id="root"></div></body></html>',
  { pretendToBeVisual: true, url: 'http://localhost/', runScripts: 'outside-only' },
);
const { window } = dom;
const expose = [
  'window', 'document', 'HTMLElement', 'Element', 'Node', 'Text', 'Comment', 'MutationObserver',
  'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'KeyboardEvent', 'Event',
  'DOMRect', 'Range', 'Selection', 'DocumentFragment', 'HTMLStyleElement', 'CSSStyleSheet', 'NodeFilter',
];
for (const k of expose) {
  const v = k === 'window' ? window : window[k];
  Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has no layout and no real Selection: give Lexical the geometry / selection
// APIs it expects. The fake DOM selection is written by Lexical's updateDOMSelection()
// (setBaseAndExtent) and read back at the start of every update, like in a browser.
let content;
const fakeSelection = {
  anchorNode: null, anchorOffset: 0, focusNode: null, focusOffset: 0, type: 'None', rangeCount: 0, isCollapsed: true,
  setBaseAndExtent(a, ao, f, fo) {
    this.anchorNode = a; this.anchorOffset = ao; this.focusNode = f; this.focusOffset = fo;
    this.rangeCount = 1; this.type = a === f && ao === fo ? 'Caret' : 'Range'; this.isCollapsed = this.type === 'Caret';
  },
  getRangeAt() { const r = document.createRange(); r.setStart(this.anchorNode, this.anchorOffset); r.setEnd(this.focusNode, this.focusOffset); return r; },
  collapse(n, o) { this.setBaseAndExtent(n, o, n, o); },
  removeAllRanges() { this.anchorNode = null; this.focusNode = null; this.rangeCount = 0; this.type = 'None'; },
  addRange(r) { this.setBaseAndExtent(r.startContainer, r.startOffset, r.endContainer, r.endOffset); },
  // Minimal Selection.modify("extend", "backward"|"forward", "character") for Lexical's default deletion.
  modify(alter, direction) {
    if (alter !== 'extend') return;
    const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
    const texts = []; for (let n = walker.nextNode(); n; n = walker.nextNode()) texts.push(n);
    let node = this.focusNode && this.focusNode.nodeType === 3 ? this.focusNode : null, off = this.focusOffset;
    if (!node) return;
    let idx = texts.indexOf(node);
    if (direction === 'backward') {
      if (off > 0) off -= 1;
      else { const prev = texts[idx - 1]; if (!prev) return; node = prev; off = prev.data.length - 1; }
    } else {
      if (off < node.data.length) off += 1;
      else { const next = texts[idx + 1]; if (!next) return; node = next; off = 1; }
    }
    this.focusNode = node; this.focusOffset = off; this.type = 'Range'; this.isCollapsed = false;
  },
  toString() { return ''; },
};
window.getSelection = () => fakeSelection;
document.getSelection = () => fakeSelection;
{
  const rect = () => new window.DOMRect(0, 0, 0, 0);
  window.Range.prototype.getBoundingClientRect = rect;
  window.Range.prototype.getClientRects = () => [];
  window.Element.prototype.getBoundingClientRect = rect;
  window.Element.prototype.getClientRects = () => [];
}

const React = await import('react');
const { createRoot } = await import('react-dom/client');
const L = await import('lexical');
const { LexicalComposer } = await import('@lexical/react/LexicalComposer');
const { useLexicalComposerContext } = await import('@lexical/react/LexicalComposerContext');
const { RichTextPlugin } = await import('@lexical/react/LexicalRichTextPlugin');
const { ContentEditable } = await import('@lexical/react/LexicalContentEditable');
const { HistoryPlugin } = await import('@lexical/react/LexicalHistoryPlugin');
const { createEmptyHistoryState } = await import('@lexical/history');

const { $getRoot, $getSelection, $createTextNode, $createParagraphNode, $isElementNode, KEY_ENTER_COMMAND,
  KEY_BACKSPACE_COMMAND, UNDO_COMMAND, TextNode, COMMAND_PRIORITY_HIGH } = L;

export const submits = [];

// Same shape as ZCode's PromptMention: a token TextNode carrying its own markdown.
class MentionNode extends TextNode {
  static getType() { return 'prompt-mention'; }
  static clone(node) { return new MentionNode(node.__text, node.__md, node.__key); }
  static importJSON(json) { return $createMention(json.md).setTextContent(json.text); }
  constructor(text, md, key) { super(text, key); this.__md = md; }
  exportJSON() { return { ...super.exportJSON(), type: 'prompt-mention', version: 1, md: this.__md }; }
  createDOM(config) { const el = super.createDOM(config); el.className = 'prompt-mention'; return el; }
  isTextEntity() { return true; }
  canInsertTextBefore() { return false; }
  canInsertTextAfter() { return false; }
  getMarkdown() { return this.getLatest().__md; }
}
function $createMention(md, label = 'chip') {
  const n = new MentionNode(label, md);
  n.setMode('token');
  return n;
}

// Port of ZCode's serializer (getMarkdown).
function nodeMd(n) {
  if (n instanceof MentionNode) return n.getMarkdown();
  if (!$isElementNode(n)) return n.getTextContent();
  const kids = n.getChildren();
  return kids.map((c, i) => nodeMd(c) + ($isElementNode(c) && !c.isInline() && i < kids.length - 1 ? '\n\n' : '')).join('');
}

// ZCode's "Enter sends" handler lives at priority 3; ours mirrors the essence.
function AppEnter() {
  const [editor] = useLexicalComposerContext();
  React.useEffect(() => editor.registerCommand(KEY_ENTER_COMMAND, (ev) => {
    if (!ev || !ev.key) return false;
    if (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey) return false; // "newline" combo
    const text = editor.getEditorState().read(() => nodeMd($getRoot()), { editor });
    if (!text.trim()) return false;
    ev.preventDefault();
    submits.push(text);
    editor.update(() => { const r = $getRoot(); r.clear(); r.append($createParagraphNode()); r.getLastChild().selectEnd(); }, { tag: 'zcode-programmatic' });
    return true;
  }, COMMAND_PRIORITY_HIGH), [editor]);
  return null;
}

const initialConfig = {
  namespace: 'ChatInput',
  theme: { paragraph: 'm-0' },
  nodes: [MentionNode],
  onError: (e) => { throw e; },
};

function App() {
  return React.createElement(LexicalComposer, { initialConfig },
    React.createElement('div', { className: 'relative' },
      React.createElement(RichTextPlugin, {
        contentEditable: React.createElement(ContentEditable, { 'data-testid': 'chat-input', className: 'min-h-10 max-h-40' }),
        placeholder: null,
      }),
      React.createElement(HistoryPlugin, { externalHistoryState: createEmptyHistoryState() }),
      React.createElement(AppEnter),
    ));
}

const rootEl = document.getElementById('root');
const reactRoot = createRoot(rootEl);
await React.act(async () => { reactRoot.render(React.createElement(App)); });

content = document.querySelector('[data-lexical-editor="true"]');
// jsdom cannot focus a contenteditable; pretend the composer always has focus.
Object.defineProperty(document, 'activeElement', { get: () => content, configurable: true });

export const editor = await (async () => {
  const key = Object.keys(content).find((k) => k.startsWith('__reactFiber$'));
  let f = content[key];
  while (f) {
    const v = f.memoizedProps && f.memoizedProps.value;
    if (Array.isArray(v) && v[0] && v[0]._nodes) return v[0];
    f = f.return;
  }
  throw new Error('editor not found');
})();

// ---- helpers (every helper flushes its update before returning) ----
const tick = () => new Promise((r) => setTimeout(r, 0));
export const inRead = (fn) => editor.getEditorState().read(fn, { editor });
export const md = () => editor.getEditorState().read(() => nodeMd($getRoot()), { editor });
export const type = async (text) => {
  editor.update(() => {
    let s = $getSelection();
    if (!s) { $getRoot().getLastChild().selectEnd(); s = $getSelection(); }
    s.insertText(text);
  }, { discrete: true });
  await tick();
};
export const key = (k, mod = {}) => ({ key: k, shiftKey: !!mod.shift, ctrlKey: !!mod.ctrl, metaKey: !!mod.meta, altKey: !!mod.alt,
  prevented: false, preventDefault() { this.prevented = true; } });
// Lexical dispatches key commands inside an editor update (its root keydown listener).
export const enter = async (mod) => { let r; editor.update(() => { r = editor.dispatchCommand(KEY_ENTER_COMMAND, key('Enter', mod)); }, { discrete: true }); await tick(); return r; };
export const backspace = async (mod) => { let r; editor.update(() => { r = editor.dispatchCommand(KEY_BACKSPACE_COMMAND, key('Backspace', mod)); }, { discrete: true }); await tick(); return r; };
export const undo = async () => { editor.update(() => { editor.dispatchCommand(UNDO_COMMAND, undefined); }, { discrete: true }); await tick(); };
export const reset = async () => {
  editor.update(() => { const r = $getRoot(); r.clear(); r.append($createParagraphNode()); r.getLastChild().selectEnd(); }, { tag: 'zcode-programmatic', discrete: true });
  await tick();
};
// ZCode's setText (yY): rebuild paragraphs from text split on blank lines.
export const setText = async (text) => {
  editor.update(() => {
    const r = $getRoot(); r.clear();
    for (const part of text.split('\n\n')) { const p = $createParagraphNode(); if (part) p.append($createTextNode(part)); r.append(p); }
    r.getLastChild().selectEnd();
  }, { tag: 'zcode-programmatic', discrete: true });
  await tick();
};
export const insertMention = async (mdText) => {
  editor.update(() => { $getSelection().insertNodes([$createMention(mdText), $createTextNode(' ')]); }, { discrete: true });
  await tick();
};
export const setCaret = async (k, off) => {
  editor.update(() => { const s = $getSelection(); s.anchor.set(k, off, 'text'); s.focus.set(k, off, 'text'); }, { discrete: true });
  await tick();
};

export function paras() {
  return inRead(() => $getRoot().getChildren().map((p) => p.getChildren().map((c) =>
    c instanceof MentionNode ? `<${c.getMarkdown()}>` : c.__type === 'linebreak' ? '\\n' : `${c.__text.length ? JSON.stringify(c.__text) : '""'}:${c.__format}`)));
}
export const domOf = (k) => editor._keyToDOMMap.get(k);
export const firstParaEl = () => inRead(() => editor._keyToDOMMap.get($getRoot().getFirstChild().__key));
export const paraEls = () => inRead(() => $getRoot().getChildren().map((p) => editor._keyToDOMMap.get(p.__key)));
// plain snapshots of paragraphs: { el, kids:[{text,format,key,type}|{md}] }
export function snap() {
  return inRead(() => $getRoot().getChildren().map((p) => ({
    el: editor._keyToDOMMap.get(p.__key),
    kids: p.getChildren().map((c) => (c instanceof MentionNode ? { md: c.getMarkdown() } : { text: c.__text, format: c.__format, key: c.__key, type: c.__type })),
  })));
}

export async function loadPatch() {
  const src = fs.readFileSync(PATCH_PATH, 'utf8');
  vm.runInContext(src, dom.getInternalVMContext(), { filename: 'composer-format.js' });
  await new Promise((res) => setTimeout(res, 150));
}
export { L, window, MentionNode };
