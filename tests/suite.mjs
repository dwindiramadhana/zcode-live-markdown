// Offline tests for composer-format.js against the Lexical 0.42.0 replica in env.mjs.
import { editor, md, type, enter, backspace, undo, reset, setText, insertMention, setCaret, paras, domOf, paraEls, snap, submits, loadPatch, inRead, L } from './env.mjs';
import assert from 'node:assert/strict';

const tick = () => new Promise((r) => setTimeout(r, 0));
const kids = (i = 0) => snap()[i].kids;
const textKids = (i = 0) => kids(i).filter((c) => c.type === 'text');
const shown = () => [...document.querySelectorAll('[data-lexical-editor] [data-zc-show]')].map((e) => e.textContent);
const info = () => window.zcFmt.info();
const shiftEnter = () => enter({ shift: true });
const arrow = (name) => { let r; editor.update(() => { r = editor.dispatchCommand(name === 'down' ? L.KEY_ARROW_DOWN_COMMAND : L.KEY_ARROW_UP_COMMAND, { key: name === 'down' ? 'ArrowDown' : 'ArrowUp', prevented: false, preventDefault() { this.prevented = true; } }); }, { discrete: true }); return r; };
const dArrow = (s0) => info().stats.arrowHandled - s0.arrowHandled;
// DOM decoration per paragraph: class, gutter, decorated elements
const dom = () => paraEls().map((p) => ({
  cls: p.className.replace('m-0', '').trim(),
  gutter: p.dataset.zcGutter || '',
  ind: p.style.getPropertyValue('--zc-ind'),
  marks: [...p.querySelectorAll('[data-zc-role],[data-zc-show],[data-zc-codeline],[data-zc-lang]')].map((e) =>
    [e.dataset.zcRole || '', e.dataset.zcNum || '', e.dataset.zcShow ? 'show' : '', e.dataset.zcCodeline ? 'codeline' : '', e.dataset.zcLang ? 'lang' : '', e.textContent].join(':')),
  hiddenBr: p.querySelectorAll('br[data-zc-hide]').length,
}));

const cases = [];
// Every test gets s0: the handler stats before it started (stats are cumulative).
const test = (name, fn) => cases.push([name, fn]);
const dEnter = (s0) => info().stats.enterHandled - s0.enterHandled;
const dBackspace = (s0) => info().stats.backspaceHandled - s0.backspaceHandled;
let pass = 0, failCount = 0;

// ---------------------------------------------------------------- blocks at the paragraph start
test('bullet marker becomes a bullet, text unchanged', async () => {
  await type('- item');
  assert.equal(md(), '- item');
  assert.deepEqual(paras(), [['"-":128', '" item":0']]); // only the stem is hidden, its space stays visible
  assert.deepEqual(dom(), [{ cls: '', gutter: '1', ind: '1.25em', marks: ['li:::::-'], hiddenBr: 0 }]);
});

test('Enter continues a list on the next line and never submits', async (s0) => {
  await type('- item');
  assert.equal(await enter(), true);
  assert.equal(md(), '- item\n- ');
  assert.equal(submits.length, 0, 'must not submit');
  await type('second'); await enter(); await type('third');
  assert.equal(md(), '- item\n- second\n- third');
  assert.equal(snap().length, 1, 'a list is one paragraph with line breaks');
  assert.equal(dEnter(s0), 2);
});

test('Enter on an empty item exits the list; the next Enter sends as usual', async (s0) => {
  await type('- item'); await enter(); await enter();
  assert.equal(md(), '- item\n');
  assert.deepEqual(paras(), [['"-":128', '" item":0', '\\n']]);
  assert.equal(await enter(), true);
  assert.deepEqual(submits, ['- item\n']);
  assert.equal(md(), '');
  assert.equal(dEnter(s0), 2);
});

test('ordered list continues numbering', async () => {
  await type('1. one'); await enter(); await type('two'); await enter();
  assert.equal(md(), '1. one\n2. two\n3. ');
  assert.deepEqual(dom()[0].marks.filter((m) => m.startsWith('ol')).map((m) => m.split(':')[1]), ['1.', '2.', '3.']);
});

test('"*" bullet and "1)" ordered variants keep their own delimiter', async () => {
  await type('* x'); await enter();
  assert.equal(md(), '* x\n* ');
  await reset(); await type('4) y'); await enter();
  assert.equal(md(), '4) y\n5) ');
});

test('quote continues with ">"', async () => {
  await type('> quote'); await enter(); await type('more');
  assert.equal(md(), '> quote\n> more');
  assert.equal(dom()[0].cls, 'zc-quote');
  await type('!'); await enter(); await enter();
  assert.equal(md(), '> quote\n> more!\n');
});

test('nested list keeps the indentation', async () => {
  await type('  - x'); await enter();
  assert.equal(md(), '  - x\n  - ');
  assert.equal(dom()[0].ind, '2.75em');
});

test('Enter in the middle of a list item splits it into two items', async (s0) => {
  await type('- one two');
  await setCaret(kids()[1].key, 4); // between "one" and " two"
  assert.equal(await enter(), true);
  assert.equal(md(), '- one\n-  two'); // " two" keeps its leading space
  assert.equal(submits.length, 0);
  assert.equal(dEnter(s0), 1);
});

// ---------------------------------------------------------------- blocks below other lines (one paragraph, line breaks)
test('list typed below a first line gets bullets (the "tes list" case)', async () => {
  await type('tes list'); await shiftEnter();
  await type('- 1');
  assert.equal(md(), 'tes list\n- 1');
  assert.deepEqual(paras(), [['"tes list":0', '\\n', '"-":128', '" 1":0']]);
  assert.equal(dom()[0].gutter, '', 'mixed paragraph: no hanging indent');
  assert.equal(dom()[0].marks[0], 'li:::::-');
  await enter(); // continues the list
  assert.equal(md(), 'tes list\n- 1\n- ');
  await type('2');
  assert.equal(md(), 'tes list\n- 1\n- 2');
});

test('numbered list below a first line', async () => {
  await type('test number:'); await shiftEnter();
  await type('1. satu'); await enter(); await type('dua');
  assert.equal(md(), 'test number:\n1. satu\n2. dua');
  assert.deepEqual(dom()[0].marks.map((m) => m.split(':').slice(0, 2).join('=')), ['ol=1.', 'ol=2.']);
});

test('quote line below normal text shows a bar per line', async () => {
  await type('intro'); await shiftEnter();
  await type('> quoted'); await enter(); await type('more');
  assert.equal(md(), 'intro\n> quoted\n> more');
  assert.equal(dom()[0].cls, '', 'mixed paragraph: no continuous border');
  assert.equal(dom()[0].marks.filter((m) => m.startsWith('quote')).length, 2);
});

test('text typed after a list stays plain (mixed paragraph keeps inline bullets)', async () => {
  await type('- a'); await enter(); await enter(); // exit the list -> empty line
  await type('plain');
  assert.equal(md(), '- a\nplain');
  assert.equal(dom()[0].gutter, '');
  assert.ok(dom()[0].marks.some((m) => m.startsWith('li')), 'the bullet is still drawn');
});

// ---------------------------------------------------------------- caret behind a hidden marker
// Chromium cannot place the caret after a hidden trailing space, so behind a block marker the
// caret must always rest in a visible node: the marker's own (visible) space or the text after it.
const caretDesc = () => inRead(() => { const s = L.$getSelection(); const n = s && L.$getNodeByKey(s.anchor.key); return n && n.__type === 'text' ? `${JSON.stringify(n.__text)}/f${n.__format}@${s.anchor.offset}` : 'other'; });
const typeAtCaret = async (text) => {
  editor.update(() => { const n = L.$getSelection().anchor.getNode(); n.setTextContent(n.__text + text); n.selectEnd(); }, { discrete: true });
  await tick();
};

test('after Enter the caret rests in a visible node behind the new bullet', async () => {
  await type('- item'); await enter();
  assert.deepEqual(paras()[0].slice(-2), ['"-":128', '" ":0']);
  assert.equal(caretDesc(), '" "/f0@1');
  await typeAtCaret('second');
  assert.equal(md(), '- item\n- second');
});

test('after typing "- " the caret rests after the visible space', async () => {
  await type('- ');
  assert.deepEqual(paras(), [['"-":128', '" ":0']]);
  assert.equal(caretDesc(), '" "/f0@1');
  await typeAtCaret('1');
  assert.equal(md(), '- 1');
  assert.equal(dom()[0].marks[0], 'li:::::-');
});

test('numbered and quote markers keep a visible space for the caret', async () => {
  await type('1. satu'); await enter();
  assert.deepEqual(paras()[0].slice(-2), ['"2.":128', '" ":0']);
  await reset(); await type('> a'); await enter();
  assert.deepEqual(paras()[0].slice(-2), ['">":128', '" ":0']);
});

test('editing a marker on purpose is left alone', async () => {
  await type('- item');
  const mark = kids()[0];
  await setCaret(mark.key, 0); // inside the stem: it is shown raw
  assert.deepEqual(shown(), ['-']);
  editor.update(() => { const n = L.$getNodeByKey(mark.key); n.setTextContent('x-'); n.select(1, 1); }, { discrete: true });
  await tick();
  assert.equal(md(), 'x- item');
  assert.equal(dom()[0].gutter, '', 'no longer a list');
});

// ---------------------------------------------------------------- inline
test('inline code formatting', async () => {
  await type('use `npm` now');
  assert.equal(md(), 'use `npm` now');
  assert.deepEqual(paras(), [['"use ":0', '"`":128', '"npm":16', '"`":128', '" now":0']]);
  const el = domOf(kids()[2].key);
  assert.equal(el.tagName, 'CODE');
  assert.ok(el.querySelector('.zc-code'), 'theme class sits on the inner span');
});

test('bold / italic / strike', async () => {
  await type('**bold** *it* _us_ ~~gone~~');
  assert.deepEqual(paras(), [['"**":128', '"bold":1', '"**":128', '" ":0', '"*":128', '"it":2', '"*":128', '" ":0', '"_":128', '"us":2', '"_":128', '" ":0', '"~~":128', '"gone":4', '"~~":128']]);
});

test('no false positives in ordinary text', async () => {
  for (const t of ['snake_case_name', '2*3*4', 'a - b - c', 'x_y_z ', 'a_b', '5 > 3', '-nope', '1.no', '>x', 'a * b * c', '__pycache__/x', '__init__(self)', 'def foo(self):', 'a ` b', 'a* ', ' *x', 'a - b']) {
    await reset(); await type(t);
    assert.equal(paras()[0].length, 1, `${t} should stay one node: ${JSON.stringify(paras())}`);
    assert.ok(paras()[0][0].endsWith(':0'), `${t} got formatted: ${JSON.stringify(paras())}`);
    assert.equal(dom()[0].cls + dom()[0].gutter, '', `${t} got block styling`);
  }
});

test('deleting the closing backtick drops the formatting', async () => {
  await type('a `b`');
  assert.ok(paraEls()[0].querySelector('code'));
  const last = kids().at(-1).key;
  editor.update(() => { L.$getNodeByKey(last).setTextContent(''); }, { discrete: true });
  await tick();
  assert.equal(md(), 'a `b');
  assert.ok(textKids().every((c) => c.format === 0), JSON.stringify(paras()));
  assert.ok(!paraEls()[0].querySelector('code'), 'no code element left');
});

test('delimiters show only while the caret is inside / next to them', async () => {
  await type('a `bcd`');
  assert.deepEqual(shown(), [], 'right after typing the closing backtick both delimiters are hidden');
  const mark = kids()[3];
  await setCaret(mark.key, 1);
  assert.deepEqual(shown(), [], 'at the end of a mark (typing position) it stays hidden');
  await setCaret(mark.key, 0);
  assert.deepEqual(shown(), ['`'], 'caret inside the delimiter shows it');
  const content = kids()[2];
  await setCaret(content.key, 1);
  assert.deepEqual(shown(), [], 'inside the code text delimiters are hidden');
  await setCaret(content.key, 3);
  assert.deepEqual(shown(), ['`'], 'caret at the end of the code text: its closing delimiter shows');
});

test('bullet marker shows raw only while the caret is inside it', async () => {
  await type('- ab');
  const mark = kids()[0];
  await setCaret(mark.key, 0);
  assert.deepEqual(shown(), ['-']);
  assert.equal(dom()[0].gutter, '1', 'paragraph keeps its gutter');
  await setCaret(kids()[1].key, 1); // behind the visible space
  assert.deepEqual(shown(), []);
});

// ---------------------------------------------------------------- code blocks
test('code block: open, new lines, close, leave', async () => {
  await type('```js');
  assert.equal(await enter(), true);
  assert.equal(md(), '```js\n');
  await type('const a = `x` **y**'); await enter(); await type('z()');
  assert.equal(md(), '```js\nconst a = `x` **y**\nz()');
  assert.ok(textKids().slice(1).every((c) => c.format === 0), 'no inline formatting inside code');
  assert.equal(dom()[0].cls, 'zc-code');
  assert.equal(await enter(), true, 'new line inside the block');
  await type('```');
  assert.equal(md(), '```js\nconst a = `x` **y**\nz()\n```');
  assert.equal(await enter(), true, 'closing fence + Enter leaves the block');
  assert.equal(snap().length, 2);
  assert.equal(md(), '```js\nconst a = `x` **y**\nz()\n```\n\n');
  assert.equal(submits.length, 0);
  assert.equal(dom()[0].cls, 'zc-code');
  assert.equal(dom()[1].cls, '', 'paragraph after the block is normal');
  await type('- after');
  assert.equal(md(), '```js\nconst a = `x` **y**\nz()\n```\n\n- after');
  assert.equal(dom()[1].gutter, '1', 'lists work again after the block');
});

test('code block opened below other lines moves into its own paragraph (so it gets a box)', async () => {
  await type('Penjelasan:'); await shiftEnter();
  await type('```js');
  assert.equal(await enter(), true);
  assert.equal(md(), 'Penjelasan:\n\n```js\n');
  assert.equal(snap().length, 2);
  assert.equal(dom()[0].cls, '', 'intro paragraph is plain');
  assert.equal(dom()[1].cls, 'zc-code', 'code paragraph gets the box');
});

test('code block decorations: fence lines hidden, language label only while the caret is on it', async () => {
  await type('```ts'); await enter(); await type('a'); await enter(); await type('```');
  const [p0] = snap();
  const closeEl = domOf(p0.kids.at(-1).key);
  assert.equal(closeEl.dataset.zcShow, '1', 'closing fence visible while the caret sits on it');
  assert.equal(dom()[0].hiddenBr, 1, 'the opening fence line is already collapsed');
  await setCaret(kids()[3].key, 0); // first code line (kids: fence, language, br, code…)
  assert.equal(closeEl.dataset.zcShow, undefined, 'closing fence hidden again');
  assert.equal(domOf(kids()[0].key).dataset.zcShow, undefined, 'opening fence hidden');
  assert.equal(domOf(kids()[0].key).parentElement.querySelector('[data-zc-lang]') && dom()[0].marks.includes('::::lang:ts'), true);
  assert.equal(dom()[0].hiddenBr, 2, 'both fence lines are collapsed');
  assert.equal(kids()[0].text, '```', 'the raw fence text is still there');
  await setCaret(kids()[1].key, 0); // caret on the language tag: the whole fence line shows up
  assert.equal(dom()[0].hiddenBr, 1, 'opening fence line visible under the caret');
  assert.equal(shown().join('|'), '```|ts', 'backticks and language tag are visible under the caret');
});

test('a code block typed below other text (Shift+Enter) gets its own paragraph and box', async () => {
  await type('before'); await shiftEnter();
  await type('```'); await shiftEnter(); await type('code line'); await shiftEnter(); await type('```'); await shiftEnter();
  await type('after');
  assert.equal(md(), 'before\n\n```\ncode line\n```\n\nafter');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code', '']);
});

test('pasted / restored text around a code block: the block gets its own paragraph and a box', async () => {
  await setText('before\n```\ncode line\n```\nafter');
  assert.equal(md(), 'before\n\n```\ncode line\n```\n\nafter');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code', '']);
});

test('text around a block typed line by line is separated as soon as the fence is complete', async () => {
  await type('intro'); await shiftEnter(); await type('``');
  assert.equal(md(), 'intro\n``');
  await type('`');
  assert.equal(md(), 'intro\n\n```');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code']);
  await type('js'); await enter(); await type('code'); await shiftEnter(); await shiftEnter();
  await type('after');
  assert.equal(md(), 'intro\n\n```js\ncode\n```\n\nafter');
});

test('two code blocks with text in between are all separated', async () => {
  await setText('a\n```\n1\n```\nb\n```\n2\n```\nc');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code', '', 'zc-code', '']);
  assert.equal(md(), 'a\n\n```\n1\n```\n\nb\n\n```\n2\n```\n\nc');
});

test('a list followed by a code block: each gets its own paragraph', async () => {
  await type('tes list:'); await shiftEnter(); await type('- item'); await shiftEnter(); await type('```');
  assert.equal(md(), 'tes list:\n- item\n\n```');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code']);
});

test('Enter twice at the end of a code block leaves it (closed on the way out)', async (s0) => {
  await type('```'); await enter(); await type('a'); await enter();
  assert.equal(md(), '```\na\n'); // still inside, on an empty last line
  await enter();
  assert.equal(md(), '```\na\n```\n\n');
  assert.equal(snap().length, 2);
  assert.equal(dom()[0].cls, 'zc-code');
  await type('b');
  assert.equal(md(), '```\na\n```\n\nb');
  assert.equal(dEnter(s0), 3);
});

test('Shift+Enter twice leaves the block too', async () => {
  await type('~~~py'); await shiftEnter(); await type('x = 1'); await shiftEnter(); await shiftEnter();
  assert.equal(md(), '~~~py\nx = 1\n~~~\n\n');
});

test('Enter on an empty line in the middle of a block just adds a line', async () => {
  await type('```'); await enter(); await type('b'); await setCaret(kids().filter((k) => k.type === 'text').at(-1).key, 0);
  await enter(); // empty line between the fences, caret on it
  assert.equal(md(), '```\n\nb');
  assert.equal(snap().length, 1, 'still inside the block');
});

test('~~~ fences work too and only close with ~~~', async () => {
  await type('~~~py'); await enter(); await type('x = 1'); await enter(); await type('```');
  assert.equal(await enter(), true, '``` is plain content inside a ~~~ block');
  assert.equal(md(), '~~~py\nx = 1\n```\n');
  await type('~~~');
  await enter();
  assert.equal(md(), '~~~py\nx = 1\n```\n~~~\n\n');
});

test('an unclosed code block swallows following paragraphs (markdown semantics)', async () => {
  await setText('```\ncode\n\nstill code');
  assert.ok(paraEls().every((e) => e.classList.contains('zc-code')), paraEls().map((e) => e.className).join(' | '));
  assert.equal(md(), '```\ncode\n\nstill code');
});

test('a restored draft with raw newlines gets its fences and styling', async () => {
  const src = 'Intro\n\n```js\nconst a = 1\nconsole.log(a)\n```\n\nafter';
  await setText(src);
  assert.equal(md(), src);
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code', '']);
});

test('Enter in the middle of a code line inserts a break there', async () => {
  await type('```'); await enter(); await type('abc');
  await setCaret(kids().at(-1).key, 1);
  assert.equal(await enter(), true);
  assert.equal(md(), '```\na\nbc');
});

// ---------------------------------------------------------------- keys
test('Backspace on an empty item removes the bullet', async (s0) => {
  await type('- ');
  assert.equal(await backspace(), true);
  assert.equal(md(), '');
  assert.equal(snap().length, 1);
  assert.equal(dBackspace(s0), 1);
  await type('plain');
  assert.equal(md(), 'plain');
});

test('Backspace on an empty item below other lines only clears that line', async (s0) => {
  await type('tes'); await shiftEnter(); await type('- ');
  await backspace();
  assert.equal(md(), 'tes\n');
  assert.equal(dBackspace(s0), 1);
});

test('Backspace on a non-empty item is left to Lexical / the app', async (s0) => {
  await type('- ab');
  await backspace();
  assert.equal(dBackspace(s0), 0, 'patch must not intercept');
});

test('Shift+Enter (the newline key) continues a list like Enter does', async (s0) => {
  await type('- satu');
  await shiftEnter();
  assert.equal(md(), '- satu\n- ');
  assert.equal(dEnter(s0), 1);
  await type('dua');
  assert.equal(md(), '- satu\n- dua');
});

test('Shift+Enter continues numbering and quotes', async () => {
  await type('1. satu'); await shiftEnter(); await type('dua');
  assert.equal(md(), '1. satu\n2. dua');
  await reset(); await type('> a'); await shiftEnter(); await type('b');
  assert.equal(md(), '> a\n> b');
});

test('Shift+Enter on an empty item leaves the list', async () => {
  await type('- satu'); await shiftEnter(); await shiftEnter();
  assert.equal(md(), '- satu\n');
});

test('Shift+Enter in the middle of an item stays a plain line break', async (s0) => {
  await type('- satu dua');
  await setCaret(kids().filter((k) => k.type === 'text').at(-1).key, 5); // between "satu" and " dua"
  await shiftEnter();
  assert.equal(md(), '- satu\n dua');
  assert.equal(dEnter(s0), 0);
});

test('Shift+Enter inside a code block adds a code line', async () => {
  await type('```'); await shiftEnter(); await type('a'); await shiftEnter(); await type('b');
  assert.equal(md(), '```\na\nb');
});

test('Cmd/Ctrl+Enter is left to the app', async (s0) => {
  await type('- a');
  await enter({ meta: true });
  assert.equal(dEnter(s0), 0);
});

test('plain Enter on normal text still submits', async (s0) => {
  await type('hello world');
  assert.equal(await enter(), true);
  assert.deepEqual(submits, ['hello world']);
  assert.equal(dEnter(s0), 0);
});

test('Enter with a non-collapsed selection is left alone', async (s0) => {
  await type('- abc');
  editor.update(() => { const s = L.$getSelection(); s.anchor.set(kids()[1].key, 0, 'text'); s.focus.set(kids()[1].key, 2, 'text'); }, { discrete: true });
  await tick();
  await enter();
  assert.equal(dEnter(s0), 0);
});

test('Enter in a read-only composer is left alone', async (s0) => {
  await type('- abc');
  editor.setEditable(false);
  try {
    await enter();
    assert.equal(dEnter(s0), 0);
  } finally {
    editor.setEditable(true);
    await tick();
  }
});

// ---------------------------------------------------------------- arrow keys leave a code block
test('ArrowDown on the closing fence leaves the block into a new paragraph', async (s0) => {
  await type('```js'); await enter(); await type('alert(1);'); await enter(); await type('```');
  assert.equal(await arrow('down'), true);
  assert.equal(md(), '```js\nalert(1);\n```\n\n');
  assert.equal(snap().length, 2);
  assert.equal(dom()[0].cls, 'zc-code');
  assert.equal(dom()[1].cls, '', 'caret is in a plain paragraph below');
  await type('- lanjut');
  assert.equal(md(), '```js\nalert(1);\n```\n\n- lanjut');
  assert.equal(dArrow(s0), 1);
});

test('ArrowDown at the end of an unclosed block closes it and leaves', async () => {
  await type('~~~py'); await enter(); await type('x = 1');
  assert.equal(await arrow('down'), true);
  assert.equal(md(), '~~~py\nx = 1\n~~~\n\n');
});

test('ArrowDown on the empty last line of an unclosed block closes it without an extra blank line', async () => {
  await type('```'); await enter(); await type('a'); await enter();
  assert.equal(await arrow('down'), true);
  assert.equal(md(), '```\na\n```\n\n');
});

test('ArrowDown in the middle of a code line is left to Lexical', async (s0) => {
  await type('```'); await enter(); await type('abc');
  await setCaret(kids().at(-1).key, 1);
  assert.equal(await arrow('down'), false);
  assert.equal(md(), '```\nabc');
  assert.equal(dArrow(s0), 0);
});

test('ArrowDown inside a block that is not the last paragraph is left to Lexical', async (s0) => {
  await setText('```\ncode\n```\n\nafter');
  await setCaret(paraEls() && snap()[0].kids.filter((k) => k.type === 'text').at(-1).key, 3); // end of the closing fence
  assert.equal(await arrow('down'), false);
  assert.equal(md(), '```\ncode\n```\n\nafter');
  assert.equal(dArrow(s0), 0);
});

test('ArrowDown on a normal last line does nothing special', async (s0) => {
  await type('- item'); await arrow('down');
  assert.equal(md(), '- item');
  assert.equal(snap().length, 1);
  assert.equal(dArrow(s0), 0);
});

test('ArrowUp on the opening fence makes room above the block', async (s0) => {
  await type('```js'); await enter(); await type('x');
  await setCaret(kids()[1].key, 0); // start of the opening fence line
  assert.equal(await arrow('up'), true);
  assert.equal(md(), '\n\n```js\nx');
  assert.equal(dom()[0].cls, '', 'new empty paragraph above');
  assert.equal(dom()[1].cls, 'zc-code');
  await type('Penjelasan:');
  assert.equal(md(), 'Penjelasan:\n\n```js\nx');
  assert.equal(dArrow(s0), 1);
});

test('an open mention panel keeps the arrow keys for itself', async (s0) => {
  await type('```'); await enter(); await type('a'); await enter(); await type('```');
  let panelGot = 0;
  const un = editor.registerCommand(L.KEY_ARROW_DOWN_COMMAND, () => { panelGot++; return true; }, 4);
  await arrow('down');
  un();
  assert.equal(panelGot, 1);
  assert.equal(dArrow(s0), 0);
});

test('plainEnterContinues=false: Enter inside a list is left to the app, Shift+Enter still continues', async (s0) => {
  window.zcFmt.config.plainEnterContinues = false;
  try {
    await type('- satu'); await enter();
    assert.deepEqual(submits, ['- satu'], 'Enter sends (the app decides)');
    assert.equal(md(), '');
    await type('- satu'); await shiftEnter(); await type('dua');
    assert.equal(md(), '- satu\n- dua');
    await enter(); // inside the list: the app decides again
    assert.deepEqual(submits, ['- satu', '- satu\n- dua']);
    await type('```'); await enter(); await type('code'); // a code block still keeps Enter for itself
    assert.equal(submits.length, 2);
    assert.equal(md(), '```\ncode');
  } finally {
    window.zcFmt.config.plainEnterContinues = true;
  }
});

// ---------------------------------------------------------------- the block is closed from the start
test("ArrowDown on a fresh fence enters the block instead of closing it (the user's flow)", async (s0) => {
  await type('```disini js');
  await arrow('down');
  assert.equal(md(), '```disini js\n');
  assert.equal(dom()[0].cls, 'zc-code', 'the block is a box right away');
  await type('saya kira disini ada apa');
  assert.equal(md(), '```disini js\nsaya kira disini ada apa');
  assert.equal(dom()[0].cls, 'zc-code', 'typed text is inside the block');
  await arrow('down');
  await type('coba cek `code`');
  assert.equal(md(), '```disini js\nsaya kira disini ada apa\n```\n\ncoba cek `code`');
  assert.deepEqual(dom().map((d) => d.cls), ['zc-code', '']);
  assert.equal(dArrow(s0), 2);
});

test('ArrowDown from the middle of the last code line first goes to the end of the line', async (s0) => {
  await type('```'); await enter(); await type('abc');
  await setCaret(kids().at(-1).key, 1);
  assert.equal(await arrow('down'), false);
  assert.equal(md(), '```\nabc');
  assert.equal(dArrow(s0), 0);
});

test('ArrowUp from the first code line makes room above the block', async (s0) => {
  await type('```js'); await enter(); await type('const a = 1;');
  await setCaret(kids()[1].key, 0);
  assert.equal(await arrow('up'), true);
  assert.equal(md(), '\n\n```js\nconst a = 1;');
  assert.deepEqual(dom().map((d) => d.cls), ['', 'zc-code']);
  assert.equal(dArrow(s0), 1);
});

test('Backspace inside an empty code block deletes the block', async (s0) => {
  await type('```js'); await enter();
  assert.equal(dom()[0].cls, 'zc-code');
  assert.equal(await backspace(), true);
  assert.equal(md(), '');
  assert.deepEqual(paras(), [[]]);
  assert.equal(dBackspace(s0), 1);
  await type('- item'); // typing goes on as usual
  assert.equal(md(), '- item');
});

test('Backspace on the first code line keeps the code and drops the fences', async (s0) => {
  await type('```js'); await enter(); await type('const a = 1;');
  const a = kids().filter((k) => k.type === 'text').at(-1);
  await setCaret(a.key, 0);
  await backspace();
  assert.equal(md(), 'const a = 1;');
  assert.equal(dom()[0].cls, '', 'no block any more');
  assert.equal(dBackspace(s0), 1);
});

test('Backspace at the start of a later code line is left to Lexical (joins lines)', async (s0) => {
  // jsdom cannot perform Lexical's default deletion, so only check that the patch keeps out of it
  await type('```'); await enter(); await type('ab'); await enter(); await type('cd');
  await setCaret(kids().at(-1).key, 0);
  await backspace();
  assert.equal(md(), '```\nab\ncd');
  assert.equal(dBackspace(s0), 0);
});

test('Backspace before the closing fence reopens the block', async (s0) => {
  await type('```'); await enter(); await type('a'); await arrow('down');
  assert.equal(md(), '```\na\n```\n\n');
  await setCaret(snap()[0].kids.at(-1).key, 0); // start of the closing fence
  await backspace();
  assert.equal(md(), '```\na\n\n'); // block open again, empty paragraph below
  await type('b');
  assert.equal(md(), '```\nab\n\n', 'typing continues inside the block');
  assert.equal(dBackspace(s0), 1);
});

test('Backspace right after the opening fence is left to Lexical', async (s0) => {
  await type('```'); await backspace();
  assert.equal(md(), '```');
  assert.equal(dBackspace(s0), 0);
});

// ---------------------------------------------------------------- transcript: the user's own messages as Markdown
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const addUserMessage = async (text) => {
  const bubble = document.createElement('div');
  bubble.setAttribute('data-v4-user-input-bubble', 'true');
  const selectable = document.createElement('div');
  selectable.setAttribute('data-conversation-selectable', 'true');
  const content = document.createElement('div');
  content.setAttribute('data-v4-user-input-collapsible-content', 'true');
  content.className = 'min-w-0 overflow-hidden whitespace-pre-wrap break-words';
  content.appendChild(document.createTextNode(text));
  selectable.appendChild(content);
  bubble.appendChild(selectable);
  document.body.appendChild(bubble);
  await wait(160); // the scanner runs on a timer
  return { bubble, content };
};

test('a user message with Markdown is rendered with the classes ZCode uses for replies', async () => {
  const { content } = await addUserMessage('tes list:\n- satu\n- dua\n\n```js\nalert(1);\n```\n\ncoba cek `code` dan **tebal** [link](https://example.com/a)');
  assert.equal(content.firstChild.nodeType, 3);
  assert.equal(content.firstChild.data, '', 'the raw text node is emptied (React keeps ownership of it)');
  assert.equal(content.childNodes.length, 2, 'formatted block sits right behind it');
  const block = content.querySelector('[data-zc-user-md]');
  assert.ok(block, 'formatted block exists');
  assert.ok(block.className.includes('space-y-4 whitespace-normal'));
  assert.equal(block.querySelectorAll('ul[data-streamdown="unordered-list"] > li[data-streamdown="list-item"]').length, 2);
  assert.equal(block.querySelector('ul').className, 'my-3 list-outside list-disc space-y-1.5 pl-5 marker:text-foreground-subtlest [&_ul]:my-1.5 [&_ol]:my-1.5');
  assert.equal(block.querySelectorAll('[data-streamdown="code-block"] pre.zc-pre code').length, 1);
  assert.equal(block.querySelector('[data-streamdown="code-block"]').getAttribute('data-language'), 'js');
  assert.equal(block.querySelector('[data-streamdown="code-block"] pre').textContent, 'alert(1);');
  assert.ok(block.querySelector('p > code.font-mono'), 'inline code chip');
  assert.ok(block.querySelector('strong.font-medium'), 'bold');
  assert.equal(block.querySelector('a[href="https://example.com/a"]').className.includes('text-icon-blue'), true, 'link class');
  assert.equal(block.textContent.trim(), 'tes list:satudua' + 'js' + 'alert(1);coba cek code dan tebal link', 'list, language label, code, text');
});

test('a plain user message is left exactly as it is', async () => {
  const { content } = await addUserMessage('halo, ini pesan biasa\nbaris kedua dengan snake_case dan 2*3*4');
  assert.equal(content.firstChild.data, 'halo, ini pesan biasa\nbaris kedua dengan snake_case dan 2*3*4');
  assert.equal(content.querySelector('[data-zc-user-md]'), null);
});

test('an edited user message is rendered again', async () => {
  const { content } = await addUserMessage('**a**');
  assert.ok(content.querySelector('strong'));
  content.firstChild.data = 'sekarang `kode`'; // React writes new text into its node
  await wait(160);
  assert.equal(content.firstChild.data, '');
  assert.ok(content.querySelector('p > code'), 'new content rendered');
  assert.equal(content.querySelector('strong'), null, 'old rendering replaced');
  assert.equal(content.querySelectorAll('[data-zc-user-md]').length, 1);
});

test('message bubbles that hold more than text are not touched', async () => {
  const { content } = await addUserMessage('**a**');
  const extra = document.createElement('img');
  content.appendChild(extra);
  await wait(160);
  assert.equal(content.querySelector('[data-zc-user-md]') && extra.isConnected, true);
});

test('a message that also holds a mention chip stays raw, in ZCode’s own layout', async () => {
  const bubble = document.createElement('div');
  bubble.setAttribute('data-v4-user-input-bubble', 'true');
  const content = document.createElement('div');
  content.setAttribute('data-v4-user-input-collapsible-content', 'true');
  content.appendChild(document.createTextNode('cek `ini` di '));
  const chip = document.createElement('span');
  chip.textContent = '@src/app.js';
  content.appendChild(chip);
  content.appendChild(document.createTextNode(' lalu `itu`'));
  bubble.appendChild(content);
  document.body.appendChild(bubble);
  await wait(160);
  assert.equal(content.childNodes.length, 3, 'text + chip + text, untouched');
  assert.equal(content.querySelector('[data-zc-user-md]'), null, 'not rendered');
  bubble.remove();
});

test('a rendered message that gets a chip after an edit falls back to raw text', async () => {
  const { content } = await addUserMessage('cek `ini`');
  assert.ok(content.querySelector('[data-zc-user-md] code'));
  content.firstChild.data = 'cek `ini` sekarang'; // React writes new text into its node …
  const chip = document.createElement('span');
  chip.textContent = '@src/app.js';
  content.appendChild(chip); // … and adds one of its own parts
  await wait(160);
  assert.equal(content.querySelector('[data-zc-user-md]'), null, 'old rendering removed');
  assert.equal(content.firstChild.data, 'cek `ini` sekarang', 'raw text restored');
  assert.deepEqual([...content.childNodes].map((n) => n.nodeName), ['#text', 'SPAN'], 'chip in its place');
  content.closest('[data-v4-user-input-bubble]').remove();
});

test('"renderUserMessages": false leaves Markdown messages raw too', async () => {
  window.zcFmt.config.renderUserMessages = false;
  const off = await addUserMessage('- satu\n- dua');
  assert.equal(off.content.querySelector('[data-zc-user-md]'), null);
  assert.equal(off.content.firstChild.data, '- satu\n- dua');
  window.zcFmt.config.renderUserMessages = true;
  off.content.firstChild.data = '- satu\n- dua\n- tiga'; // the next scan (here: an edit) reads the flag again
  await wait(160);
  assert.ok(off.content.querySelector('[data-zc-user-md] li'), 'rendered once switched back on');
  assert.equal(off.content.querySelectorAll('[data-zc-user-md] li').length, 3);
  off.content.closest('[data-v4-user-input-bubble]').remove();
});

test('disable() gives the user messages their raw text back', async () => {
  const { content } = await addUserMessage('- satu\n- dua');
  assert.ok(content.querySelector('[data-zc-user-md]'));
  window.zcFmt.disable();
  await wait(60);
  assert.equal(content.firstChild.data, '- satu\n- dua');
  assert.equal(content.querySelector('[data-zc-user-md]'), null);
  window.zcFmt.enable();
  await wait(200);
  assert.ok(content.querySelector('[data-zc-user-md] li'), 'renders again after enable');
  document.querySelectorAll('[data-v4-user-input-bubble]').forEach((b) => b.remove());
});

test('user messages: inline code gets the composer grey, list markers the readable grey', () => {
  const css = document.getElementById('zc-fmt-style').textContent;
  assert.ok(css.includes('.zc-user-md :not(pre)>code{background:var(--zc-code-bg)'), 'same grey as while typing (ZCode’s own 50% tint vanishes on the bubble)');
  assert.ok(css.includes('.zc-user-md li::marker{color:var(--color-foreground-subtle,currentColor)}'), 'not ZCode’s faintest grey');
});

// ---------------------------------------------------------------- the Markdown renderer itself
const render = (src) => window.zcFmt._internals.renderMarkdown(src);
test('renderMarkdown: escaping, no raw HTML, safe links', () => {
  assert.equal(render('a & b < c > d'), '<p>a &amp; b &lt; c &gt; d</p>');
  assert.equal(render('<img src=x onerror=alert(1)>'), '<p>&lt;img src=x onerror=alert(1)&gt;</p>');
  assert.equal(render('[x](javascript:alert(1))'), '<p><span class="rounded-md bg-markdown-inline-code/50 mx-0.5 px-1.5 py-0.5 font-mono text-ui-sm">x</span></p>');
  assert.ok(render('[x](https://a.b "t")').includes('<a href="https://a.b/" target="_blank" rel="noopener noreferrer"'));
  assert.ok(render('[@a.ts](file://a.ts)').startsWith('<p><span'), 'file mentions become chips');
  assert.ok(render('lihat https://a.b/x.) ya').includes('<a href="https://a.b/x"'));
  assert.ok(render('<https://a.b>').includes('href="https://a.b/"'));
});
test('renderMarkdown: headings, quote, ordered + nested list, rule, table', () => {
  assert.ok(render('# Judul').includes('<h1 class="mt-6 mb-4 text-ui-xl font-semibold" data-streamdown="heading-1">Judul</h1>'));
  assert.equal(render('> kutipan\n> baris').match(/<blockquote class="my-4 border-border/)[0] !== null, true);
  assert.ok(render('3. tiga\n4. empat').includes('<ol class="my-3 list-inside list-decimal') && render('3. tiga').includes(' start="3"'));
  assert.ok(render('- a\n  - b').includes('<ul') && render('- a\n  - b').match(/<ul/g).length === 2);
  assert.equal(render('---'), '<hr>');
  assert.ok(render('| a | b |\n| --- | --- |\n| 1 | 2 |').includes('<th class="border-border border-b px-3 py-2') && render('| a | b |\n| --- | --- |\n| 1 | 2 |').includes('<td'));
  assert.equal(render('- [x] selesai').includes('checked'), true);
  assert.equal(render('baris satu\nbaris dua'), '<p>baris satu<br>baris dua</p>');
  assert.equal(render('```js\na < b\n```').includes('a &lt; b'), true);
  assert.equal(render('snake_case dan 2*3*4 dan a_b'), '<p>snake_case dan 2*3*4 dan a_b</p>');
  assert.equal(render('__init__'), '<p><strong class="font-medium">init</strong></p>', 'CommonMark: __x__ is bold, same as in AI replies');
  assert.equal(render('*miring* ~~coret~~').replace(/<\/?(em|del)>/g, ''), '<p>miring coret</p>');
  assert.equal(render('\\*bukan miring\\*'), '<p>*bukan miring*</p>');
  assert.equal(render('`kode`'), '<p><code class="rounded-md bg-markdown-inline-code/50 mx-0.5 px-1.5 py-0.5 font-mono text-ui-sm">kode</code></p>');
});

// ---------------------------------------------------------------- app integration
test('mention chips keep their markdown; Enter still continues the list', async () => {
  await type('- see ');
  await insertMention('[@a.ts](file://a.ts)');
  await type('then `b`');
  assert.equal(md(), '- see [@a.ts](file://a.ts) then `b`');
  await enter();
  assert.equal(md(), '- see [@a.ts](file://a.ts) then `b`\n- ');
  await type('next');
  assert.equal(md(), '- see [@a.ts](file://a.ts) then `b`\n- next');
});

test('Enter right after a mention chip continues the list', async () => {
  await type('- ');
  await insertMention('[@a.ts](file://a.ts)');
  assert.equal(await enter(), true);
  assert.equal(md(), '- [@a.ts](file://a.ts) \n- ');
});

test('an open mention / slash-command panel keeps Enter for itself', async (s0) => {
  await type('- lihat @');
  let panelGot = 0;
  const unregister = editor.registerCommand(L.KEY_ENTER_COMMAND, () => { panelGot++; return true; }, 4); // registered after the patch, like the app's panels
  await enter();
  unregister();
  assert.equal(panelGot, 1, 'panel handler must receive Enter');
  assert.equal(dEnter(s0), 0, 'patch must step aside');
  assert.equal(md(), '- lihat @');
  await enter(); // panel closed again
  assert.equal(md(), '- lihat @\n- ');
});

test('programmatic setText (draft restore) gets formatted', async () => {
  await setText('- a\n\n> b\n\n`c` and **d**');
  assert.equal(md(), '- a\n\n> b\n\n`c` and **d**');
  assert.deepEqual(paras(), [['"-":128', '" a":0'], ['">":128', '" b":0'], ['"`":128', '"c":16', '"`":128', '" and ":0', '"**":128', '"d":1', '"**":128']]);
});

test('undo removes a continued item in a single step', async () => {
  await type('- a'); await enter(); await type('b');
  await undo();
  assert.equal(md(), '- a\n- ');
  await undo();
  assert.equal(md(), '- a');
});

test('list item with inline formatting', async () => {
  await type('- run `npm i` then **commit**'); await enter();
  assert.equal(md(), '- run `npm i` then **commit**\n- ');
  assert.deepEqual(paras()[0], ['"-":128', '" run ":0', '"`":128', '"npm i":16', '"`":128', '" then ":0', '"**":128', '"commit":1', '"**":128', '\\n', '"-":128', '" ":0']);
  assert.equal(dom()[0].gutter, '1');
});

test('patch never changes the markdown of a long mixed document', async () => {
  const src = 'Intro **bold** text\n\n- a\n- b\n\n1. first\n2. second\n\n> quoted `code`\n\n```\nx < y\n```\n\ntail _it_ and ~~that~~';
  await setText(src);
  assert.equal(md(), src);
});

test('large paste stays fast and unchanged', async () => {
  const src = Array.from({ length: 200 }, (_, i) => `${i % 2 ? '- item' : '> quote'} ${i} with \`code ${i}\` and **bold ${i}**`).join('\n\n');
  const t0 = Date.now();
  await setText(src);
  assert.ok(Date.now() - t0 < 3000, 'formatting took too long');
  assert.equal(md(), src);
});

test('disable() restores the original behaviour, enable() formats again', async () => {
  await type('- a');
  assert.equal(dom()[0].gutter, '1');
  window.zcFmt.disable();
  await tick();
  assert.equal(info().enabled, false);
  assert.deepEqual(dom(), [{ cls: '', gutter: '', ind: '', marks: [], hiddenBr: 0 }], 'all decoration removed');
  assert.ok(textKids().every((c) => c.format === 0), 'format bits cleared');
  assert.ok(!paraEls()[0].querySelector('mark'), 'mark elements are gone');
  await enter();
  assert.deepEqual(submits, ['- a']);
  window.zcFmt.enable();
  await new Promise((r) => setTimeout(r, 80)); // the scanner runs on a short timer
  await type('- b');
  assert.equal(dom()[0].gutter, '1', 're-enabled formats again');
});

// ---------------------------------------------------------------- runner
console.log('loading patch…');
await loadPatch();
console.log('patch info:', JSON.stringify(info()));
for (const [name, fn] of cases) {
  try {
    await reset(); submits.length = 0;
    await fn(Object.assign({}, info().stats));
    pass++;
    console.log(`  ok   ${name}`);
  } catch (e) {
    failCount++;
    console.log(`  FAIL ${name}\n       ${e.message.split('\n').join('\n       ')}`);
  }
}
const errs = info().errors;
console.log(`\n${pass} passed, ${failCount} failed; errors reported by patch: ${errs}`);
process.exit(failCount || errs ? 1 : 0);
