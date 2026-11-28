/*
 * composer-format.js — Markdown formatting for ZCode's chat.
 *
 * Injected into ZCode's renderer (main world). It hooks the app's own Lexical
 * editors (namespace "ChatInput") from the outside and adds:
 *   - a text-node transform that toggles Lexical *format bits* (visual only)
 *   - DOM data-attributes + CSS for bullets, quote bars and code blocks
 *   - key handling: Enter / Shift+Enter continue lists, quotes and code blocks,
 *     arrow keys and Backspace move in and out of code blocks
 *   - the user's own messages in the transcript are rendered as Markdown with
 *     the same CSS classes ZCode uses for AI replies
 *
 * The composer text itself is never rewritten apart from moving whole lines
 * between paragraphs (a code block always gets a paragraph of its own) and
 * writing the closing ``` of a code block when the caret leaves it. Nothing in
 * the app bundle is modified.
 *
 * Exposed as window.zcFmt = { version, config, info(), disable(), enable() }.
 */
(() => {
  'use strict';
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.zcFmt && window.zcFmt.version) return; // already installed

  const VERSION = '1.3.0';
  const NAMESPACE = 'ChatInput';
  // Lexical text-format bits (IS_BOLD, IS_ITALIC, IS_STRIKETHROUGH, IS_CODE, IS_HIGHLIGHT).
  const BOLD = 1, ITALIC = 2, STRIKE = 4, CODE = 16, MARK = 128;
  const FMT_MASK = BOLD | ITALIC | STRIKE | CODE | MARK;
  const PRIORITY_CRITICAL = 4; // runs before ZCode's "Enter sends" handler (priority 3)
  const INDENT_EM = 1.5; // indent per nesting level
  const WIDTH_EM = { ul: 1.25, ol: 1.75 }; // room taken by the hidden stem (its space stays visible)

  const CFG = {
    inlineCode: true, // `code`
    bold: true, // **bold**
    boldUnderscore: false, // __bold__ (off: collides with Python dunder names such as __init__)
    italic: true, // *italic*  _italic_
    strike: true, // ~~strike~~
    bullets: true, // "-" / "*" / "+" + space
    numbers: true, // "1." / "1)" + space
    quote: true, // ">" + space
    codeBlock: true, // ``` or ~~~ starts a code block
    enterContinues: true, // the newline key (Shift+Enter) inside a list / quote / code block continues it
    plainEnterContinues: true, // plain Enter too (ChatGPT-like). false: inside lists/quotes Enter is left to ZCode (e.g. "send")
    arrowExitsCodeBlock: true, // ArrowDown on the last line of a code block leaves it (ArrowUp on the first line too)
    backspaceExitsItem: true, // Backspace on an empty list item / empty code block removes it
    renderUserMessages: true, // show your own sent messages as formatted Markdown, like AI replies
    autoDisableAfterErrors: 3, // fail-safe: give up after this many unexpected errors
  };

  try {
    // Optional overrides injected by main-hook.cjs from config.json (known keys only).
    const user = window.zcFmtConfig;
    if (user && typeof user === 'object') {
      for (const key of Object.keys(CFG)) if (key in user) CFG[key] = user[key];
    }
  } catch (_) {}

  const STYLE_ID = 'zc-fmt-style';
  const MONO = 'var(--font-mono,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace)';
  const SUBTLE_BAR = 'var(--color-foreground-subtlest,var(--color-border,rgba(127,127,127,.35)))';
  const CSS = `
/* code backgrounds: a clearly visible grey in both themes */
:root{--zc-code-bg:rgba(0,0,0,.085);--zc-block-bg:rgba(0,0,0,.055);--zc-block-border:rgba(0,0,0,.16)}
html.dark{--zc-code-bg:rgba(255,255,255,.14);--zc-block-bg:rgba(255,255,255,.09);--zc-block-border:rgba(255,255,255,.24)}
/* inline Markdown delimiters: hidden unless the caret is inside / next to them.
   Lexical renders the "highlight" format as a <mark>; drop the browser's yellow. */
[data-lexical-editor] mark[data-lexical-text]{background:none;color:inherit}
[data-lexical-editor] .zc-md-mark{background:none;color:inherit;font-size:0;letter-spacing:0}
[data-lexical-editor] [data-zc-show] .zc-md-mark,[data-lexical-editor] .zc-md-mark[data-zc-show]{font-size:inherit;color:var(--color-foreground-subtlest,inherit)}
/* inline styles */
[data-lexical-editor] .zc-code{font-family:${MONO};font-size:.875em;background:var(--zc-code-bg);color:var(--color-foreground,inherit);padding:.08em .35em;border-radius:.3em}
[data-lexical-editor] .zc-b{font-weight:600}
[data-lexical-editor] .zc-i{font-style:italic}
[data-lexical-editor] .zc-s{text-decoration:line-through}
/* block markers: a bullet / number / quote bar is drawn in place of the hidden stem */
[data-lexical-editor] [data-zc-role]{display:inline-block;white-space:nowrap;margin-left:var(--zc-x,0em)}
[data-lexical-editor] [data-zc-role][data-zc-show]{display:inline;width:auto}
[data-lexical-editor] [data-zc-role]::before{font-size:var(--zc-fs,14px)}
[data-lexical-editor] [data-zc-role][data-zc-show]::before{content:none}
[data-lexical-editor] [data-zc-role=li],[data-lexical-editor] [data-zc-role=ol]{width:var(--zc-w,1.25em);text-align:center;color:var(--color-foreground-subtle,currentColor);font-variant-numeric:tabular-nums}
[data-lexical-editor] [data-zc-role=li]::before{content:"\\2022"}
[data-lexical-editor] [data-zc-role=ol]{text-align:right;padding-right:.4em;box-sizing:border-box}
[data-lexical-editor] [data-zc-role=ol]::before{content:attr(data-zc-num)}
[data-lexical-editor] [data-zc-role=quote]{width:1.5em;text-align:left}
[data-lexical-editor] [data-zc-role=quote]::before{content:"";display:inline-block;width:3px;height:1.1em;border-radius:2px;background:${SUBTLE_BAR};vertical-align:-.2em}
/* a paragraph that is entirely one list gets a hanging indent */
[data-lexical-editor] p[data-zc-gutter]{padding-left:var(--zc-ind,1.25em)}
[data-lexical-editor] p[data-zc-gutter] [data-zc-role]{margin-left:calc(var(--zc-x,0em) - var(--zc-ind,1.25em))}
/* a paragraph that is entirely one quote gets a continuous bar */
[data-lexical-editor] p.zc-quote{border-left:3px solid ${SUBTLE_BAR};padding-left:.8em;color:var(--color-foreground-subtle,inherit)}
[data-lexical-editor] p.zc-quote [data-zc-role=quote]{width:0;margin-left:0;overflow:hidden}
[data-lexical-editor] p.zc-quote [data-zc-role=quote]::before{content:none}
/* code block: the backticks and the language tag are hidden unless the caret is on that line */
[data-lexical-editor] [data-zc-lang]{font-size:0;letter-spacing:0;color:inherit}
[data-lexical-editor] [data-zc-lang][data-zc-show]{font-size:inherit;color:var(--color-foreground-subtle,inherit)}
[data-lexical-editor] [data-zc-codeline]{font-family:${MONO};font-size:.875em;background:var(--zc-block-bg);border-radius:.25em;padding:.06em 0;-webkit-box-decoration-break:clone;box-decoration-break:clone}
[data-lexical-editor] p.zc-code{font-family:${MONO};font-size:.875em;line-height:1.65;background:var(--zc-block-bg);border:1px solid var(--zc-block-border);border-radius:.5em;padding:.45em .75em;margin:.25em 0;white-space:pre-wrap;tab-size:2}
[data-lexical-editor] p.zc-code [data-zc-codeline]{font-size:inherit;background:none;padding:0;border-radius:0}
[data-lexical-editor] br[data-zc-hide]{display:none}
/* transcript: the user's own messages, rendered as Markdown with ZCode's own classes */
.zc-user-md{user-select:text;-webkit-user-select:text}
/* On the grey message bubble ZCode's own tints nearly vanish (inline code = 50% of the tag colour, list markers = its faintest grey), so: the composer's code grey, and a marker you can read. AI replies keep ZCode's look. */
.zc-user-md :not(pre)>code{background:var(--zc-code-bg);color:inherit}
.zc-user-md li::marker{color:var(--color-foreground-subtle,currentColor)}
.zc-user-md .zc-pre{margin:0;padding:0;background:transparent;color:inherit;font-family:${MONO};font-size:14px;line-height:1.6;white-space:pre;overflow-x:auto;tab-size:2}
.zc-user-md .zc-copy{display:inline-flex;align-items:center;gap:.35em;border:0;background:transparent;color:inherit;font:inherit;opacity:.8;cursor:pointer;padding:.15em .45em;border-radius:.4em}
.zc-user-md .zc-copy:hover{opacity:1;background:var(--color-hover,rgba(127,127,127,.18))}
.zc-user-md .zc-task{margin-right:.4em;vertical-align:-.1em;accent-color:var(--color-primary,#888)}
.zc-user-md table{width:100%;border-collapse:collapse;font-size:inherit}
.zc-user-md hr{margin:1rem 0;border:0;border-top:1px solid var(--color-border,rgba(127,127,127,.35))}
`;

  const S = {
    enabled: false,
    editors: new Map(), // editor -> cleanup functions
    errors: 0,
    stats: { enterHandled: 0, backspaceHandled: 0, arrowHandled: 0 }, // diagnostics for zcFmt.info()
    observer: null,
    scanTimer: 0,
    styleEl: null,
    styleSheet: null,
    userMessages: new WeakMap(), // transcript bubble element -> { node, raw, block }
  };

  function fail(where, err) {
    S.errors++;
    try {
      console.warn(`[zc-fmt] ${where}:`, err);
    } catch (_) {}
    if (S.errors >= CFG.autoDisableAfterErrors && S.enabled) {
      // Fail-safe: a bug here must never get in the way of typing.
      try {
        disable();
      } catch (_) {}
    }
  }

  // ---------- helpers (no access to Lexical's module-level functions) ----------
  // Inside an update the pending state is the live one; getEditorState() only
  // ever returns the last committed state (Lexical >= 0.42).
  const liveState = (editor) => editor._pendingEditorState || editor._editorState;
  const isRange = (s) =>
    !!s && typeof s.isCollapsed === 'function' && typeof s.insertParagraph === 'function' &&
    !!s.anchor && typeof s.anchor.set === 'function';
  const isPlain = (n) => !!n && n.__type === 'text' && n.__mode === 0 && !(n.__detail & 2);
  const isBr = (n) => !!n && n.__type === 'linebreak';
  const isEditor = (x) =>
    !!x && typeof x === 'object' && typeof x.update === 'function' &&
    typeof x.registerNodeTransform === 'function' && x._nodes && x._commands;

  function klassOf(editor, type) {
    const entry = editor._nodes.get(type);
    const k = entry && (entry.klass || entry);
    return typeof k === 'function' ? k : null;
  }
  function newLike(editor, node) {
    // Same as $applyNodeReplacement(): honours a registered "replace" hook.
    const entry = editor._nodes.get(node.__type);
    return entry && typeof entry.replace === 'function' ? entry.replace(node) : node;
  }
  function topBlockOf(nm, node) {
    let n = node, guard = 0;
    while (n && n.__parent && n.__parent !== 'root' && guard++ < 50) n = nm.get(n.__parent);
    return n && n.__parent === 'root' ? n : null;
  }
  // Command handlers already run inside an editor update; only wrap when they don't.
  function inUpdate(editor, fn) {
    if (editor._updating) return fn();
    let out;
    editor.update(() => {
      out = fn();
    });
    return out;
  }
  const NO_NODE = { __key: '', __text: '' };

  // ---------- Markdown analysis ----------
  const FENCE_RE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
  const LIST_RE = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)/; // group 5 = trailing whitespace
  const QUOTE_RE = /^([ \t]*)(>+)([ \t]+)/;
  const CODE_RE = /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)/g;
  const BOLD_STAR_RE = /\*\*(?=\S)([\s\S]*?\S)\*\*(?!\*)/g;
  const BOLD_UNDER_RE = /\b__(?=\S)([\s\S]*?\S)__(?!_)/g;
  const ITALIC_STAR_RE = /(?<![\w*])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![\w*])/g;
  const ITALIC_UNDER_RE = /(?<![\w_])_(?!\s)([^_\n]+?)(?<!\s)_(?![_\w])/g;
  const STRIKE_RE = /~~(?=\S)([\s\S]*?\S)~~/g;

  // Describe every top-level paragraph and its lines. Must run inside an update
  // or a state read (it uses node methods).
  //
  // A "row" is a run of plain text on one line. Line breaks, mention chips and
  // raw "\n" characters inside a text node (drafts restored with setText) all
  // start a new row. Rows reference *segments* of nodes — {n, a, b, pos} — so a
  // node is never split just to tell lines apart (Lexical would merge it back).
  function analyzeRoot(nm) {
    const root = nm.get('root');
    const out = [];
    if (!root) return out;
    let inCode = false, fenceChar = '', fenceLen = 0;
    for (const P of root.getChildren()) {
      if (!P) continue;
      if (P.__type !== 'paragraph') {
        inCode = false;
        fenceChar = '';
        out.push(null);
        continue;
      }
      const rows = [[]], rowLines = [0], rowStarts = [true];
      const newLine = () => {
        rows.push([]);
        rowLines.push(rowLines[rowLines.length - 1] + 1);
        rowStarts.push(true);
      };
      for (const n of P.getChildren()) {
        if (!n) continue;
        if (isBr(n)) {
          newLine();
          continue;
        }
        if (!isPlain(n)) {
          rows.push([]); // mention chip: ends the run, stays on the same line
          rowLines.push(rowLines[rowLines.length - 1]);
          rowStarts.push(false);
          continue;
        }
        const t = n.__text;
        let start = 0;
        for (let i = 0; i < t.length; i++) {
          if (t[i] !== '\n') continue;
          if (i > start) rows[rows.length - 1].push({ n, a: start, b: i });
          newLine();
          start = i + 1;
        }
        if (start < t.length || t.length === 0) rows[rows.length - 1].push({ n, a: start, b: t.length });
      }
      const info = { node: P, lines: [] };
      for (let i = 0; i < rows.length; i++) {
        const segs = rows[i];
        let pos = 0;
        for (const s of segs) {
          s.pos = pos;
          pos += s.b - s.a;
        }
        const li = {
          index: i, line: rowLines[i], start: rowStarts[i], segs,
          text: segs.map((s) => s.n.__text.slice(s.a, s.b)).join(''),
          code: inCode, fence: null, fenceLen: 0, kind: null, delim: '', num: '', markerLen: 0, stemLen: 0, depth: 0,
        };
        const m = CFG.codeBlock && li.text.length < 64 ? FENCE_RE.exec(li.text) : null;
        if (m) {
          if (!inCode) {
            inCode = true;
            fenceChar = m[1][0];
            fenceLen = m[1].length;
            li.fence = 'start';
            li.fenceLen = m[1].length;
          } else if (m[1][0] === fenceChar && m[2].trim() === '') {
            inCode = false;
            fenceChar = '';
            li.fence = 'end';
            li.fenceLen = m[1].length;
          }
          li.code = true;
        }
        info.lines.push(li);
      }
      info.openFence = inCode ? { char: fenceChar, len: fenceLen } : null;
      out.push(info);
    }
    return out;
  }

  // Desired format bit for every character of a row.
  function planLine(li) {
    const text = li.text;
    const fmt = new Uint16Array(text.length);
    if (li.fence === 'start') {
      fmt.fill(MARK, 0, li.fenceLen);
      return fmt;
    }
    if (li.fence === 'end') {
      fmt.fill(MARK);
      return fmt;
    }
    if (li.code) return fmt;

    let m = li.start ? LIST_RE.exec(text) : null; // block markers only at the start of a line
    if (m) {
      const isNum = m[3] !== undefined;
      if (isNum ? CFG.numbers : CFG.bullets) {
        fmt.fill(MARK, 0, m[0].length - m[5].length);
        li.kind = isNum ? 'ol' : 'ul';
        li.delim = isNum ? m[4] : m[2];
        li.num = isNum ? m[3] : '';
        li.markerLen = m[0].length;
        li.stemLen = m[0].length - m[5].length;
        li.depth = Math.floor(m[1].replace(/\t/g, '  ').length / 2);
      }
    } else if (li.start && CFG.quote) {
      m = QUOTE_RE.exec(text);
      if (m) {
        fmt.fill(MARK, 0, m[0].length - m[3].length);
        li.kind = 'quote';
        li.markerLen = m[0].length;
        li.stemLen = m[0].length - m[3].length;
        li.depth = m[2].length - 1;
      }
    }

    const free = (a, b) => {
      for (let i = a; i < b; i++) if (fmt[i]) return false;
      return true;
    };
    const paint = (a, b, bit) => {
      for (let i = a; i < b; i++) fmt[i] = bit;
    };
    // Delimited span: `open` marker chars + body + same marker again. Only applied
    // when the whole span is still unformatted (no nesting / overlaps).
    const wrap = (re, bit, openLen) => {
      re.lastIndex = 0;
      let mm;
      while ((mm = re.exec(text))) {
        const open = typeof openLen === 'function' ? openLen(mm) : openLen;
        const start = mm.index, end = start + mm[0].length;
        if (free(start, end)) {
          paint(start, start + open, MARK);
          paint(start + open, end - open, bit);
          paint(end - open, end, MARK);
        }
        re.lastIndex = end;
      }
    };
    if (CFG.inlineCode) wrap(CODE_RE, CODE, (mm) => mm[1].length);
    if (CFG.bold) wrap(BOLD_STAR_RE, BOLD, 2);
    if (CFG.boldUnderscore) wrap(BOLD_UNDER_RE, BOLD, 2);
    if (CFG.italic) {
      wrap(ITALIC_STAR_RE, ITALIC, 1);
      wrap(ITALIC_UNDER_RE, ITALIC, 1);
    }
    if (CFG.strike) wrap(STRIKE_RE, STRIKE, 2);
    return fmt;
  }

  // Bring the nodes of one row in line with the plan. Returns true when a node
  // was split (callers re-plan afterwards).
  function applyFmt(segs, fmt) {
    let pos = 0;
    for (const s of segs) {
      const n = s.n, len = n.__text.length, size = s.b - s.a;
      const f = fmt[pos] || 0;
      let uniform = true;
      for (let i = pos + 1; i < pos + size; i++) {
        if (fmt[i] !== f) {
          uniform = false;
          break;
        }
      }
      const same = ((n.__format & ~FMT_MASK) | f) === n.__format;
      if (uniform && (same || (s.a === 0 && s.b === len))) {
        if (!same) n.setFormat((n.__format & ~FMT_MASK) | f);
      } else {
        // The node spans a line break or several formats: cut it at the boundaries.
        const cuts = new Set();
        if (s.a > 0) cuts.add(s.a);
        if (s.b < len) cuts.add(s.b);
        if (!uniform) {
          for (let i = 1; i < size; i++) if (fmt[pos + i] !== fmt[pos + i - 1]) cuts.add(s.a + i);
        }
        if (cuts.size) {
          n.splitText(...[...cuts].sort((x, y) => x - y));
          return true;
        }
        if (!same) n.setFormat((n.__format & ~FMT_MASK) | f);
      }
      pos += size;
    }
    return false;
  }

  // Row segments once they match the plan (used for decoration), else null.
  function alignedSegs(li, fmt) {
    const out = [];
    let pos = 0;
    for (const s of li.segs) {
      const size = s.b - s.a;
      const f = fmt[pos] || 0;
      for (let i = pos + 1; i < pos + size; i++) if (fmt[i] !== f) return null;
      if (((s.n.__format & ~FMT_MASK) | f) !== s.n.__format) return null;
      out.push({ n: s.n, pos, size, f, whole: s.a === 0 && s.b === s.n.__text.length });
      pos += size;
    }
    return out;
  }

  const processed = new WeakMap(); // pending EditorState -> WeakSet of paragraphs

  // A fenced block always gets a paragraph of its own, so it can be drawn as a
  // box: text in front of / behind the block inside the same paragraph is moved
  // into paragraphs of its own (the line break between them becomes a blank
  // line, which is also what Markdown expects).
  function isolateCodeBlock(editor, info) {
    const P = info.node;
    const rows = info.lines;
    const isCode = (r) => r.fence !== null || r.code;
    const isText = (r) => r.text.trim() !== '' && !isCode(r);
    if (!rows.some(isCode) || !rows.some(isText)) return false;
    // whole-node check must also cover nodes that carry only line breaks
    // Rows can only be moved when every one of them consists of whole nodes.
    for (const r of rows) {
      for (const s of r.segs) {
        if (s.a === 0 && s.b === s.n.__text.length) continue;
        const cuts = [];
        if (s.a > 0) cuts.push(s.a);
        if (s.b < s.n.__text.length) cuts.push(s.b);
        s.n.splitText(...cuts);
        return true; // re-plan on the next pass
      }
    }
    const kids0 = P.getChildren();
    const Paragraph = klassOf(editor, 'paragraph');
    if (!Paragraph) return false;
    // line breaks (LineBreakNode, or a text node holding only raw newlines)
    const isGap = (k) => isBr(k) || (isPlain(k) && /^\n+$/.test(k.__text));
    let moved = false;

    // Keep an element caret (e.g. "end of paragraph") on the right side of the cut.
    const sel = liveState(editor)._selection;
    const fixPoint = (pt) => {
      if (!pt || pt.type !== 'element' || pt.key !== P.__key) return;
      const follow = kids0[pt.offset] || null;
      const prev = pt.offset > 0 ? kids0[pt.offset - 1] : null;
      if (follow && follow.isAttached()) follow.getParentOrThrow().select(follow.getIndexWithinParent(), follow.getIndexWithinParent());
      else if (prev && prev.isAttached()) prev.getParentOrThrow().selectEnd();
      else P.selectStart();
    };

    const firstCode = rows.findIndex(isCode);
    // --- text in front of the block
    const firstNode = rows[firstCode].segs.length ? rows[firstCode].segs[0].n : null;
    const f = firstNode ? kids0.indexOf(firstNode) : -1;
    if (f > 0) {
      let end = f;
      while (end > 0 && isGap(kids0[end - 1])) end--; // the line break in between + trailing blank lines
      if (end > 0) {
        const before = newLike(editor, new Paragraph());
        P.insertBefore(before); // Lexical: A.insertBefore(B) inserts B before A
        before.append(...kids0.slice(0, end));
      }
      for (const k of kids0.slice(end, f)) k.remove();
      moved = true;
    }
    // --- text behind the block (everything from the first text row onwards)
    let after = -1;
    for (let i = firstCode + 1; i < rows.length; i++) {
      if (isText(rows[i])) {
        after = i;
        break;
      }
    }
    if (after > 0) {
      const kids = P.getChildren();
      const a = kids.indexOf(rows[after].segs[0].n);
      if (a > 0) {
        let start = a;
        while (start > 0 && isGap(kids[start - 1])) start--; // the line break in between + blank lines
        const behind = newLike(editor, new Paragraph());
        P.insertAfter(behind); // Lexical: A.insertAfter(B) inserts B after A
        behind.append(...kids.slice(a));
        for (const k of kids.slice(start, a)) k.remove();
        moved = true;
      }
    }
    if (moved && isRange(sel)) {
      fixPoint(sel.anchor);
      fixPoint(sel.focus);
    }
    return moved;
  }

  // Shift+Enter after a list item continues the list, so a code block started
  // there begins as "- ```": drop that bullet, the fence is what the user meant.
  // The text behind the marker may be spread over several nodes (Lexical gives
  // freshly typed text the "typing format" of its neighbours), so work on the
  // concatenated text and cut the marker's whitespace out of the nodes.
  function dropMarkerBeforeFence(editor, info) {
    for (const li of info.lines) {
      planLine(li);
      if (!li.kind || li.kind === 'quote' || li.segs.length < 2) continue;
      const wsLen = li.markerLen - li.stemLen;
      const textOf = (s) => s.n.__text.slice(s.a, s.b);
      const after = li.segs.slice(1);
      if (!/^(`{3,}|~{3,})/.test(after.map(textOf).join('').slice(wsLen))) continue;
      // remember the caret so it stays behind the fence
      const sel = liveState(editor)._selection;
      const caret = isRange(sel) && sel.isCollapsed() && sel.anchor.type === 'text' ? { key: sel.anchor.key, offset: sel.anchor.offset } : null;
      let remaining = wsLen, removedBeforeCaret = 0, caretNodeGone = false, nextNode = null;
      for (const s of after) {
        if (remaining <= 0) break;
        const text = textOf(s);
        const take = Math.min(remaining, text.length);
        if (!/^\s*$/.test(text.slice(0, take))) return false;
        if (caret && caret.key === s.n.__key) {
          if (take === s.n.__text.length) caretNodeGone = true;
          else removedBeforeCaret = take;
        }
        if (take === s.n.__text.length) s.n.remove();
        else s.n.spliceText(s.a, take, '', false);
        remaining -= take;
      }
      if (remaining > 0) return false;
      li.segs[0].n.remove();
      if (caret) {
        if (caretNodeGone) {
          nextNode = after.map((s) => s.n).find((n) => n.isAttached() && n.__text !== '');
          if (nextNode) nextNode.select(0, 0);
          else info.node.selectEnd();
        } else {
          const n = after.map((s) => s.n).find((x) => x.__key === caret.key);
          if (n && n.isAttached()) n.select(Math.max(0, caret.offset - removedBeforeCaret), Math.max(0, caret.offset - removedBeforeCaret));
          else info.node.selectEnd();
        }
      }
      return true;
    }
    return false;
  }

  function formatParagraph(editor, P) {
    const key = P.__key;
    for (let pass = 0; pass < 10; pass++) {
      const st = liveState(editor);
      let seen = processed.get(st);
      if (!seen) {
        seen = new WeakSet();
        processed.set(st, seen);
      }
      const fresh = analyzeRoot(st._nodeMap).find((i) => i && i.node.__key === key);
      if (!fresh) return;
      if (pass === 0 && seen.has(fresh.node)) return; // already handled in this update
      seen.add(fresh.node);
      let changed = false;
      for (const li of fresh.lines) {
        if (li.segs.length && applyFmt(li.segs, planLine(li))) {
          changed = true;
          break;
        }
      }
      if (!changed && CFG.codeBlock) changed = dropMarkerBeforeFence(editor, fresh);
      if (!changed && CFG.codeBlock) changed = isolateCodeBlock(editor, fresh);
      if (!changed) return;
    }
  }

  // ---------- DOM decoration ----------
  function elOf(editor, key) {
    const map = editor._keyToDOMMap;
    const el = map && map.get(key);
    return el && el.nodeType === 1 ? el : null;
  }
  const BLOCK_CLASSES = ['zc-li', 'zc-quote', 'zc-code'];
  const DECORATED = '[data-zc-role],[data-zc-codeline],[data-zc-lang],[data-zc-hide],[data-zc-show],[data-zc-gutter]';
  const CUSTOM_PROPS = ['--zc-x', '--zc-w', '--zc-ind'];

  function strip(el) {
    for (const name of Array.from(el.attributes, (a) => a.name)) {
      if (name.startsWith('data-zc-')) el.removeAttribute(name);
    }
    for (const p of CUSTOM_PROPS) el.style.removeProperty(p);
  }

  function decorate(editor) {
    const st = editor.getEditorState();
    st.read(() => decorateInState(editor, st), { editor });
  }

  function decorateInState(editor, st) {
    const nm = st._nodeMap;
    const sel = st._selection;
    const collapsed = isRange(sel) && sel.isCollapsed();
    const aKey = collapsed ? sel.anchor.key : null;
    const aOff = collapsed ? sel.anchor.offset : -1;
    const caretIn = (n, strict) => aKey === n.__key && (strict ? aOff < n.__text.length : aOff <= n.__text.length);
    const neighbor = (n, dir) => (dir < 0 ? n.getPreviousSibling() : n.getNextSibling()) || NO_NODE;
    const markEl = (n, on) => {
      const el = elOf(editor, n.__key);
      if (!el) return;
      if (on) el.setAttribute('data-zc-show', '1');
    };
    const hideBr = (br, hide) => {
      const el = isBr(br) && elOf(editor, br.__key);
      if (el && hide) el.setAttribute('data-zc-hide', '1');
    };

    for (const info of analyzeRoot(nm)) {
      if (!info) continue;
      const P = info.node;
      const el = elOf(editor, P.__key);
      if (!el) continue;
      strip(el);
      for (const d of el.querySelectorAll(DECORATED)) strip(d);
      el.classList.remove(...BLOCK_CLASSES);

      const rows = info.lines;
      const blank = (l) => l.text.trim() === '';
      const first = rows.find((l) => !blank(l)) || null;
      const last = rows.slice().reverse().find((l) => !blank(l)) || null;
      if (first) planLine(first); // fills first.kind
      const firstKind = first ? first.kind || null : null;
      let pureList = firstKind === 'ul' || firstKind === 'ol';
      let pureQuote = firstKind === 'quote';
      let maxInd = 0;

      for (const li of rows) {
        const segs = alignedSegs(li, planLine(li));
        if (blank(li)) continue;
        if (!segs || !segs.length) {
          pureList = pureQuote = false;
          continue;
        }
        const head = segs[0];
        if (li.fence === 'start' || li.fence === 'end' || li.code) {
          pureList = pureQuote = false;
          if (li.fence === 'start') {
            // the fence line (``` + language) is only visible while the caret is on it
            const lang = segs[1];
            const on = (head.whole && caretIn(head.n, false)) || !!segs.slice(1).some((s) => s.whole && caretIn(s.n, false));
            if (head.whole) markEl(head.n, on);
            if (lang && lang.whole) {
              const le = elOf(editor, lang.n.__key);
              if (le) {
                le.setAttribute('data-zc-lang', '1');
                if (on) le.setAttribute('data-zc-show', '1');
              }
            }
            hideBr(neighbor(segs[segs.length - 1].n, 1), !on);
          } else if (li.fence === 'end') {
            const tail = segs[segs.length - 1];
            const on = caretIn(head.n, false) || (aKey === tail.n.__key && aOff === tail.n.__text.length);
            hideBr(neighbor(head.n, -1), !on);
            if (head.whole) markEl(head.n, on);
          } else {
            for (const s of segs) {
              if (!s.whole || !s.size) continue;
              const ce = elOf(editor, s.n.__key);
              if (ce) ce.setAttribute('data-zc-codeline', '1');
            }
          }
          continue;
        }
        if (li.kind && head.whole && head.size === li.stemLen && (head.n.__format & MARK)) {
          // block marker: draw the bullet / number / bar in its place
          const me = elOf(editor, head.n.__key);
          if (me) {
            me.setAttribute('data-zc-role', li.kind === 'ul' ? 'li' : li.kind);
            me.style.setProperty('--zc-x', `${(INDENT_EM * li.depth).toFixed(2)}em`);
            me.style.setProperty('--zc-w', `${WIDTH_EM[li.kind]}em`);
            if (li.kind === 'ol') me.setAttribute('data-zc-num', li.num + li.delim);
            if (caretIn(head.n, true)) me.setAttribute('data-zc-show', '1');
          }
          maxInd = Math.max(maxInd, INDENT_EM * li.depth + WIDTH_EM[li.kind]);
          if (li.kind !== firstKind) pureList = pureQuote = false;
          else if (li.kind !== 'quote') pureQuote = false;
        } else {
          pureList = pureQuote = false;
        }
        // inline delimiters on this row
        for (const s of segs) {
          const n = s.n;
          if (!s.size || !s.whole || !(n.__format & MARK) || (li.kind && s === head)) continue;
          const prev = neighbor(n, -1), next = neighbor(n, 1);
          const on = caretIn(n, true) ||
            (aKey === prev.__key && aOff === prev.__text.length) ||
            (aKey === next.__key && aOff === 0);
          if (on) markEl(n, true);
        }
      }

      const pureCode = !!first && !!last && (first.fence === 'start' || first.code) && (last.fence === 'end' || last.code);
      if (pureCode) el.classList.add('zc-code');
      else if (pureList) {
        el.setAttribute('data-zc-gutter', '1');
        el.style.setProperty('--zc-ind', `${maxInd.toFixed(2)}em`);
      } else if (pureQuote) el.classList.add('zc-quote');
    }
  }

  // ---------- code block geometry ----------
  // The rows of the block around a row: the opening fence row, the code rows
  // and (once the block has been left downwards) the closing fence row.
  function codeContext(info, li) {
    const rows = info.lines;
    const open = rows.find((r) => r.fence === 'start') || null;
    const close = rows.find((r) => r.fence === 'end') || null;
    if (!open && !close) return null;
    const isCodeRow = (r) => r.code && !r.fence;
    const kids = info.node.getChildren();
    const indexOf = (row) => (row && row.segs.length ? kids.indexOf(row.segs[0].n) : -1);
    const contentStart = open && open.segs.length ? kids.indexOf(open.segs[open.segs.length - 1].n) + 1 : 0;
    const contentEnd = close && close.segs.length ? indexOf(close) : kids.length;
    let empty = true;
    for (let i = contentStart; i >= 0 && i < contentEnd; i++) {
      const k = kids[i];
      if (isBr(k)) continue;
      if (!isPlain(k) || k.__text.trim() !== '') {
        empty = false;
        break;
      }
    }
    const codeRows = rows.filter(isCodeRow);
    return {
      open, close, empty, kids, indexOf, P: info.node,
      firstCode: codeRows[0] || null,
      lastCode: codeRows[codeRows.length - 1] || null,
    };
  }
  const sameLine = (a, b) => !!a && !!b && (a === b || a.line === b.line);
  // A row is blank when it holds nothing but whitespace and no mention chip.
  const rowIsBlank = (li) => li.start && li.text.trim() === '';

  // The caret the row the caret is in, plus its offset inside that row's text.
  function caretLine(info, sel) {
    const aKey = sel.anchor.key, aOff = sel.anchor.offset;
    if (sel.anchor.type === 'text') {
      for (const li of info.lines) {
        for (const s of li.segs) {
          if (s.n.__key === aKey && aOff >= s.a && aOff <= s.b) return { li, pos: s.pos + (aOff - s.a) };
        }
      }
      return null; // caret is on a mention chip etc.
    }
    if (aKey !== info.node.__key) return null;
    let line = 0;
    const before = info.node.getChildren().slice(0, aOff);
    for (const n of before) {
      if (isBr(n) || !isPlain(n)) line++;
      else if (n.__text.indexOf('\n') >= 0) line += n.__text.split('\n').length - 1;
    }
    const rows = info.lines.filter((l) => l.line === line);
    return rows.length ? { li: rows[rows.length - 1], pos: rows[rows.length - 1].text.length } : null;
  }

  function insertBr(editor, P, sel) {
    const LineBreak = klassOf(editor, 'linebreak');
    if (!LineBreak) return false;
    const br = newLike(editor, new LineBreak());
    if (sel.anchor.type === 'text') {
      const t = sel.anchor.getNode();
      const off = sel.anchor.offset;
      if (off === 0) t.insertBefore(br);
      else if (off === t.getTextContentSize()) t.insertAfter(br);
      else t.splitText(off)[1].insertBefore(br);
    } else {
      const child = P.getChildAtIndex(sel.anchor.offset);
      if (child) child.insertBefore(br);
      else P.append(br);
    }
    br.selectNext(0, 0);
    return true;
  }

  // Write the closing fence of an open block right where the caret is.
  function closeFence(editor, info, sel, newline) {
    if (!info.openFence) return sel;
    let s = sel;
    if (newline && !insertBr(editor, info.node, s)) return null;
    s = liveState(editor)._selection;
    if (!isRange(s)) return null;
    s.insertText(info.openFence.char.repeat(info.openFence.len));
    return liveState(editor)._selection;
  }

  // Only the rest of the caret's own line (not the whole paragraph) decides
  // whether a list item / quote line is empty.
  function lineRestIsEmpty(info, li, markerLen) {
    for (let i = li.index; i < info.lines.length; i++) {
      const row = info.lines[i];
      if (row.line !== li.line) break;
      if (!row.start) return false; // a mention chip sits on this line
      const rest = row === li ? row.text.slice(markerLen) : row.text;
      if (rest.trim() !== '') return false;
    }
    return true;
  }

  // The first row of the caret's line (the marker lives there, even when the
  // caret itself is in a later run of the line, behind a mention chip).
  function lineHead(info, li) {
    for (const row of info.lines) {
      if (row.line === li.line) return row;
    }
    return li;
  }

  // Position right behind a block marker. Only the stem is a node of its own;
  // the marker's trailing whitespace starts the following node / run.
  function markerEnd(li) {
    const stem = li.segs[0];
    if (!stem || stem.a !== 0 || stem.b !== stem.n.__text.length || stem.b !== li.stemLen) return null;
    const rest = li.segs[1];
    const wsLen = li.markerLen - li.stemLen;
    if (!(wsLen > 0)) return { key: stem.n.__key, offset: stem.b };
    if (!rest || !/^\s+$/.test(rest.n.__text.slice(rest.a, rest.a + wsLen))) return null;
    return { key: rest.n.__key, offset: rest.a + wsLen };
  }

  function deleteMarker(sel, li) {
    const stem = li.segs[0];
    const end = markerEnd(li);
    if (!end) return false;
    sel.anchor.set(stem.n.__key, 0, 'text');
    sel.focus.set(end.key, end.offset, 'text');
    sel.removeText();
    return true;
  }

  function nextMarker(li) {
    const indent = /^[ \t]*/.exec(li.text)[0];
    if (li.kind === 'ol') {
      const n = parseInt(li.num, 10);
      return `${indent}${isNaN(n) ? 1 : n + 1}${li.delim} `;
    }
    if (li.kind === 'quote') return `${indent}${'>'.repeat(li.depth + 1)} `;
    return `${indent}${li.delim} `;
  }

  // Drop the empty line the caret is on (one of the line breaks around it).
  function dropEmptyLine(ctx, sel) {
    if (sel.anchor.type !== 'element' || sel.anchor.key !== ctx.P.__key) return;
    const kids = ctx.P.getChildren();
    const i = sel.anchor.offset;
    if (i > 0 && isBr(kids[i - 1])) kids[i - 1].remove();
    else if (isBr(kids[i])) kids[i].remove();
  }

  // True when the collapsed caret is at the very start of `row`.
  function caretAtRowStart(ctx, sel, row) {
    if (!row.segs.length) return false;
    const first = row.segs[0].n;
    const index = ctx.kids.indexOf(first);
    return (sel.anchor.type === 'text' && sel.anchor.key === first.__key && sel.anchor.offset === 0) ||
      (sel.anchor.type === 'element' && sel.anchor.key === ctx.P.__key && sel.anchor.offset === index);
  }

  // ZCode's mention / slash-command panels register their key handlers at the
  // same (critical) priority, but only while they are open — and after us, so
  // they run second. Step aside whenever one of them is present.
  function panelOwnsKey(editor, type, fn) {
    const cmd = command(editor, type);
    const sets = cmd && editor._commands.get(cmd);
    return !!(sets && sets[4] && Array.from(sets[4]).some((other) => other !== fn));
  }

  const plainKey = (ev) => !(ev && (ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.keyCode === 229));

  function onEnter(payload, editor) {
    try {
      const ev = payload;
      if (!plainKey(ev)) return false;
      if (!CFG.enterContinues && !CFG.codeBlock) return false;
      if (!editor.isEditable()) return false;
      if (panelOwnsKey(editor, 'KEY_ENTER_COMMAND', onEnter)) return false;
      const shift = !!(ev && ev.shiftKey); // the user's "newline" key (Shift+Enter by default)
      let handled = false;
      inUpdate(editor, () => {
        const st = liveState(editor);
        const nm = st._nodeMap;
        const sel = st._selection;
        if (!isRange(sel) || !sel.isCollapsed()) return;
        const P = topBlockOf(nm, sel.anchor.getNode());
        if (!P || P.__type !== 'paragraph') return;
        const info = analyzeRoot(nm).find((i) => i && i.node.__key === P.__key);
        if (!info) return;
        const c = caretLine(info, sel);
        if (!c) return;
        const { li } = c;
        planLine(li); // fills kind / markerLen / num / delim / depth
        const atEnd = c.pos === li.text.length;
        const head = lineHead(info, li);
        planLine(head);

        if (li.code && CFG.codeBlock) {
          const ctx = codeContext(info, li);
          if (li.fence === 'start' && atEnd) {
            handled = insertBr(editor, P, sel); // open a code block: first (empty) code line
          } else if (li.fence === 'end' && atEnd) {
            sel.insertParagraph(); // leave the code block
            handled = true;
          } else if (ctx && sameLine(li, ctx.lastCode) && rowIsBlank(li)) {
            // Enter on the empty last line of the block: close it and leave
            let s = sel;
            if (!ctx.close) s = closeFence(editor, info, s, false);
            else dropEmptyLine(ctx, s);
            s = liveState(editor)._selection;
            if (isRange(s)) {
              s.insertParagraph();
              handled = true;
            }
          } else {
            handled = insertBr(editor, P, sel); // new line inside the code block
          }
        } else if (head.kind && head.start && CFG.enterContinues && (shift || CFG.plainEnterContinues)) {
          const empty = lineRestIsEmpty(info, head, head.markerLen);
          // Shift+Enter in the middle of an item stays a plain line break inside
          // the item; everywhere else the newline key continues the list / quote.
          if (shift && !atEnd && !empty) return;
          if (empty) {
            handled = deleteMarker(sel, head); // on an empty item: leave the list
          } else if (insertBr(editor, P, sel)) { // otherwise continue on the next line
            const s2 = liveState(editor)._selection;
            if (isRange(s2)) {
              s2.insertText(nextMarker(head));
              handled = true;
            }
          }
        }
      });
      if (handled) S.stats.enterHandled++;
      if (handled && ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      return handled;
    } catch (e) {
      fail('enter', e);
      return false;
    }
  }

  // ArrowDown: from the fence line into a fresh block, and out of the block
  // when the caret is on its last line (an unclosed block is closed first,
  // like editors do when you click out of a code block).
  function onArrowDown(payload, editor) {
    try {
      const ev = payload;
      if (!CFG.codeBlock || !CFG.arrowExitsCodeBlock) return false;
      if (ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.keyCode === 229)) return false;
      if (!editor.isEditable()) return false;
      if (panelOwnsKey(editor, 'KEY_ARROW_DOWN_COMMAND', onArrowDown)) return false;
      let handled = false;
      inUpdate(editor, () => {
        const st = liveState(editor);
        const nm = st._nodeMap;
        const sel = st._selection;
        if (!isRange(sel) || !sel.isCollapsed()) return;
        const P = topBlockOf(nm, sel.anchor.getNode());
        if (!P || P.__type !== 'paragraph') return;
        const info = analyzeRoot(nm).find((i) => i && i.node.__key === P.__key);
        if (!info) return;
        const c = caretLine(info, sel);
        if (!c) return;
        const { li } = c;
        planLine(li);
        const ctx = codeContext(info, li);
        if (!ctx) return;
        if (li.fence === 'start' && !ctx.lastCode) {
          handled = insertBr(editor, P, sel); // step into a fresh block
          return;
        }
        const onLastLine = sameLine(li, ctx.lastCode) || li === ctx.close;
        if (!onLastLine || info.lines[info.lines.length - 1].line !== li.line) return;
        if (li !== ctx.close && c.pos !== li.text.length) return; // first ArrowDown: to the end of the line
        if (P.getNextSibling()) return; // something below: normal caret movement
        let s = sel;
        if (!ctx.close) s = closeFence(editor, info, s, !rowIsBlank(li));
        else if (li !== ctx.close && rowIsBlank(li)) dropEmptyLine(ctx, s);
        s = liveState(editor)._selection;
        if (!isRange(s)) return;
        s.insertParagraph();
        handled = true;
      });
      if (handled) S.stats.arrowHandled++;
      if (handled && ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      return handled;
    } catch (e) {
      fail('arrowDown', e);
      return false;
    }
  }

  // ArrowUp on the first line of a code block (that starts the message) makes
  // room above it: a new empty paragraph is inserted before the block.
  function onArrowUp(payload, editor) {
    try {
      const ev = payload;
      if (!CFG.codeBlock || !CFG.arrowExitsCodeBlock) return false;
      if (ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.keyCode === 229)) return false;
      if (!editor.isEditable()) return false;
      if (panelOwnsKey(editor, 'KEY_ARROW_UP_COMMAND', onArrowUp)) return false;
      let handled = false;
      inUpdate(editor, () => {
        const st = liveState(editor);
        const nm = st._nodeMap;
        const sel = st._selection;
        if (!isRange(sel) || !sel.isCollapsed()) return;
        const P = topBlockOf(nm, sel.anchor.getNode());
        if (!P || P.__type !== 'paragraph' || P.getPreviousSibling()) return; // something above: normal caret movement
        const info = analyzeRoot(nm).find((i) => i && i.node.__key === P.__key);
        if (!info) return;
        const c = caretLine(info, sel);
        if (!c || c.li.line !== 0) return; // not the first line
        planLine(c.li);
        const ctx = codeContext(info, c.li);
        if (!ctx || !(c.li === ctx.open || sameLine(c.li, ctx.firstCode))) return;
        const Paragraph = klassOf(editor, 'paragraph');
        if (!Paragraph) return;
        const above = newLike(editor, new Paragraph());
        P.insertBefore(above); // Lexical: A.insertBefore(B) inserts B before A
        above.selectEnd();
        handled = true;
      });
      if (handled) S.stats.arrowHandled++;
      if (handled && ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      return handled;
    } catch (e) {
      fail('arrowUp', e);
      return false;
    }
  }

  function onBackspace(payload, editor) {
    try {
      const ev = payload;
      if (!CFG.backspaceExitsItem) return false;
      if (ev && (ev.shiftKey || ev.ctrlKey || ev.metaKey || ev.altKey || ev.isComposing || ev.keyCode === 229)) return false;
      if (!editor.isEditable()) return false;
      let handled = false;
      inUpdate(editor, () => {
        const st = liveState(editor);
        const nm = st._nodeMap;
        const sel = st._selection;
        if (!isRange(sel) || !sel.isCollapsed()) return;
        const P = topBlockOf(nm, sel.anchor.getNode());
        if (!P || P.__type !== 'paragraph') return;
        const info = analyzeRoot(nm).find((i) => i && i.node.__key === P.__key);
        if (!info) return;
        const c = caretLine(info, sel);
        if (!c) return;
        const { li } = c;
        planLine(li); // fills kind / markerLen
        const ctx = CFG.codeBlock ? codeContext(info, li) : null;
        if (ctx && li.code) {
          if (li.fence === 'end' && caretAtRowStart(ctx, sel, li)) {
            // Backspace before the closing fence: reopen the block
            const i = ctx.kids.indexOf(li.segs[0].n);
            if (i > 0 && isBr(ctx.kids[i - 1])) ctx.kids[i - 1].remove();
            li.segs[0].n.remove();
            P.selectEnd();
            handled = true;
            return;
          }
          if (!li.fence && ctx.empty) {
            // Backspace inside an empty code block deletes the block
            for (const k of P.getChildren()) k.remove();
            P.selectStart();
            handled = true;
            return;
          }
          if (!li.fence && sameLine(li, ctx.firstCode) && caretAtRowStart(ctx, sel, li)) {
            // Backspace at the start of the first code line: unwrap (keep the code, drop the fences)
            if (!ctx.open) return;
            const first = li.segs[0].n;
            const start = ctx.indexOf(ctx.open);
            const end = ctx.kids.indexOf(ctx.open.segs[ctx.open.segs.length - 1].n) + 1;
            if (start >= 0 && end > start) {
              for (const k of ctx.kids.slice(start, end)) k.remove(); // opening fence + the line break after it
              if (isBr(ctx.kids[end])) ctx.kids[end].remove();
              if (ctx.close) {
                const ci = ctx.indexOf(ctx.close);
                if (ci > 0 && isBr(ctx.kids[ci - 1])) ctx.kids[ci - 1].remove();
                for (const k of ctx.close.segs) k.n.remove();
              }
              first.select(0, 0);
              handled = true;
              return;
            }
          }
          return;
        }
        if (!CFG.enterContinues || li.code || li.fence || !li.kind) return;
        // the caret must sit right behind the marker = behind its (visible) trailing space
        const end = markerEnd(li);
        if (!end || end.key !== sel.anchor.key || end.offset !== sel.anchor.offset) return;
        if (lineRestIsEmpty(info, li, li.markerLen)) handled = deleteMarker(sel, li);
      });
      if (handled) S.stats.backspaceHandled++;
      if (handled && ev && typeof ev.preventDefault === 'function') ev.preventDefault();
      return handled;
    } catch (e) {
      fail('backspace', e);
      return false;
    }
  }

  // ---------- transcript: the user's own messages as Markdown ----------
  // Class names are the ones ZCode's Markdown renderer (StreamDown) puts on AI replies.
  const MD_CLASS = {
    container: 'space-y-4 whitespace-normal size-full text-ui-base leading-[1.75] tracking-wide [&>*:first-child]:mt-0 [&>*:last-child]:mb-0',
    h: {
      1: 'mt-6 mb-4 text-ui-xl font-semibold', 2: 'mt-6 mb-4 text-ui-lg font-semibold',
      3: 'mt-6 mb-4 text-ui-base font-semibold', 4: 'mt-6 mb-4 text-ui-base font-semibold',
      5: 'mt-6 mb-4 text-ui-base font-medium', 6: 'mt-6 mb-4 text-ui-base font-normal',
    },
    ul: 'my-3 list-outside list-disc space-y-1.5 pl-5 marker:text-foreground-subtlest [&_ul]:my-1.5 [&_ol]:my-1.5',
    ol: 'my-3 list-inside list-decimal space-y-1.5 pl-0 marker:text-foreground-subtlest [&_ul]:my-1.5 [&_ol]:my-1.5',
    li: 'pl-1 [&>p]:my-0 [&>p]:inline',
    quote: 'my-4 border-border border-l-2 pl-3 text-foreground-subtle [&_p]:my-0 [&_p+p]:mt-2',
    strong: 'font-medium',
    code: 'rounded-md bg-markdown-inline-code/50 mx-0.5 px-1.5 py-0.5 font-mono text-ui-sm',
    link: 'wrap-anywhere text-ui-base font-medium text-icon-blue no-underline decoration-dotted underline-offset-4 hover:underline',
    table: 'relative w-full overflow-hidden rounded-xl border border-border',
    scroll: '!scrollbar-hide w-full overflow-x-auto overflow-y-visible',
    tr: 'transition-colors last:[&>td]:border-b-0 hover:bg-hover/20',
    th: 'border-border border-b px-3 py-2 text-left font-normal text-foreground-subtlest min-w-16 max-w-md whitespace-normal break-words',
    td: 'border-border border-b px-3 py-2 text-foreground align-top min-w-16 max-w-md whitespace-normal break-words',
    block: 'group relative w-full overflow-hidden rounded-xl bg-background text-foreground my-4 border border-border bg-card',
    blockHead: 'flex items-center justify-between gap-3 px-3 py-2 text-ui-base text-muted-foreground pl-3 pr-2 pt-2',
  };

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const FENCE_OPEN_RE = /^ {0,3}(`{3,}|~{3,})\s*(.*?)\s*$/;
  const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})\s*$/;
  const HEADING_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
  const THEMATIC_RE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
  const QUOTE_RE_MD = /^ {0,3}>( ?)?/;
  const LIST_ITEM_RE = /^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$/;
  const TABLE_DELIM_RE = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
  // eslint-disable-next-line no-control-regex
  const INLINE_RE = /(?<c>`+)(?<ct>[^`]|[^`][\s\S]*?[^`])\k<c>(?!`)|!\[(?<alt>[^\]]*)\]\((?<img>[^)\s]+)(?:\s+"[^"]*")?\)|\[(?<lt>[^\]]+)\]\((?<url>(?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)|<(?<auto>https?:\/\/[^>\s]+)>|(?<s>\*\*|__)(?=\S)(?<st>[\s\S]*?\S)\k<s>(?!\w)|(?<e>\*|_)(?=[^\s*_])(?<et>(?:[^*_\n]|\*(?!\*)|_(?!_))+?)(?<!\s)\k<e>(?![\w*])|~~(?=\S)(?<dt>[\s\S]*?\S)~~|(?<u>https?:\/\/[^\s<>"'()[\]]+)|\\(?<x>[\\`*_{}[\]()#+\-.!~|<>])/g;

  function renderLink(href, inner) {
    let url = null;
    try {
      url = new URL(href, 'https://zcode.invalid/');
    } catch (_) {}
    const explicit = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
    if (url && explicit && (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:')) {
      return `<a href="${esc(url.href)}" target="_blank" rel="noopener noreferrer" class="${MD_CLASS.link}">${inner}</a>`;
    }
    // file: / plugin: mentions and relative links: show the label, nothing to open
    return `<span class="${MD_CLASS.code}">${inner}</span>`;
  }

  function renderInline(text, depth) {
    // A /g regex carries its position: every (nested) call needs its own copy.
    const re = new RegExp(INLINE_RE.source, 'g');
    let out = '', last = 0, m;
    const nested = (s) => (depth > 4 ? esc(s) : renderInline(s, depth + 1));
    while ((m = re.exec(text))) {
      out += esc(text.slice(last, m.index));
      const g = m.groups || {};
      if (g.c !== undefined) out += `<code class="${MD_CLASS.code}">${esc(g.ct.replace(/\n/g, ' '))}</code>`;
      else if (g.alt !== undefined) out += renderLink(g.img, esc(g.alt || g.img));
      else if (g.lt !== undefined) out += renderLink(g.url, nested(g.lt));
      else if (g.auto !== undefined) out += renderLink(g.auto, esc(g.auto));
      else if (g.s !== undefined) out += `<strong class="${MD_CLASS.strong}">${nested(g.st)}</strong>`;
      else if (g.e !== undefined) out += `<em>${nested(g.et)}</em>`;
      else if (g.dt !== undefined) out += `<del>${nested(g.dt)}</del>`;
      else if (g.u !== undefined) {
        let url = g.u, tail = '';
        const punct = url.match(/[.,;:!?\u2026]+$/);
        if (punct) {
          tail = punct[0];
          url = url.slice(0, -tail.length);
        }
        while (/\)$/.test(url) && (url.match(/\(/g) || []).length < (url.match(/\)/g) || []).length) {
          tail = ')' + tail;
          url = url.slice(0, -1);
        }
        out += renderLink(url, esc(url)) + tail;
      } else if (g.x !== undefined) out += esc(g.x);
      last = m.index + m[0].length;
    }
    return out + esc(text.slice(last));
  }

  const COPY_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';

  function renderCodeBlock(lang, code) {
    const l = (lang || 'text').toLowerCase();
    return `<div class="${MD_CLASS.block}" data-language="${esc(l)}" data-streamdown="code-block">` +
      `<div class="${MD_CLASS.blockHead}"><div class="flex items-center gap-2 min-w-0"><span class="font-mono truncate lowercase select-none">${esc(l)}</span></div>` +
      `<div class="-my-1 -mr-1 flex items-center gap-1 ml-auto"><button type="button" class="zc-copy" data-zc-copy="${esc(l)}" title="Copy">${COPY_ICON}</button></div></div>` +
      `<div class="p-2 pt-0 pb-3"><pre class="zc-pre"><code>${esc(code)}</code></pre></div></div>`;
  }

  const isBlockStart = (line) => FENCE_OPEN_RE.test(line) || HEADING_RE.test(line) || THEMATIC_RE.test(line) || /^ {0,3}>/.test(line) || LIST_ITEM_RE.test(line);
  const isOrderedMarker = (marker) => /\d/.test(marker);

  function splitTableRow(line) {
    const m = /^\s*\|?(.*)\|?\s*$/.exec(line);
    return m[1].split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
  }

  function renderList(lines, i) {
    const first = LIST_ITEM_RE.exec(lines[i]);
    const ordered = isOrderedMarker(first[2]);
    const base = first[1].length;
    const start = ordered ? parseInt(first[2], 10) : 1;
    const items = [];
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        let j = i;
        while (j < lines.length && lines[j].trim() === '') j++;
        if (j >= lines.length) break;
        const next = LIST_ITEM_RE.exec(lines[j]);
        const item = next && next[1].length <= base + 1 && isOrderedMarker(next[2]) === ordered;
        const cont = !item && /^\s{2,}\S/.test(lines[j]);
        if (!item && !cont) break;
        if (cont) items[items.length - 1].push('');
        i = j;
        continue;
      }
      const m = LIST_ITEM_RE.exec(line);
      if (m && m[1].length <= base + 1 && isOrderedMarker(m[2]) === ordered) {
        items.push([m[4]]);
        i++;
        continue;
      }
      // a base-level item of another kind, or another block, ends this list
      const indent = /^\s*/.exec(line)[0].length;
      if (indent <= base && ((m && indent <= base + 1) || isBlockStart(line))) break;
      // anything else continues the last item (indented block or lazy line)
      if (!items.length) break;
      items[items.length - 1].push(indent > base ? line.slice(Math.min(indent, base + 2)) : line);
      i++;
    }
    const tag = ordered ? 'ol' : 'ul';
    const html = items.map((content) => {
      // task list marker
      const task = /^\[([ xX])\]\s+/.exec(content[0]);
      if (task) {
        content = content.slice();
        content[0] = content[0].slice(task[0].length);
        return `<li class="${MD_CLASS.li}" data-streamdown="list-item"><input type="checkbox" class="zc-task" disabled${task[1] === ' ' ? '' : ' checked'}> ${renderBlocks(content, 0)}</li>`;
      }
      return `<li class="${MD_CLASS.li}" data-streamdown="list-item">${renderBlocks(content, 0)}</li>`;
    }).join('');
    return { html: `<${tag} class="${ordered ? MD_CLASS.ol : MD_CLASS.ul}"${start !== 1 ? ` start="${start}"` : ''} data-markdown-list="${ordered ? 'ordered' : 'unordered'}" data-streamdown="${ordered ? 'ordered-list' : 'unordered-list'}">${html}</${tag}>`, i };
  }

  function renderTable(lines, i) {
    const header = splitTableRow(lines[i]);
    const rows = [];
    i += 2;
    while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
      rows.push(splitTableRow(lines[i]));
      i++;
    }
    const cell = (tag, cls, text) => `<${tag} class="${cls}">${renderInline(text, 0)}</${tag}>`;
    return {
      html: `<div class="${MD_CLASS.table}" data-streamdown="table"><div class="${MD_CLASS.scroll}"><table>` +
        `<thead><tr class="${MD_CLASS.tr}">${header.map((h) => cell('th', MD_CLASS.th, h)).join('')}</tr></thead>` +
        `<tbody>${rows.map((r) => `<tr class="${MD_CLASS.tr}">${header.map((_, k) => cell('td', MD_CLASS.td, r[k] || '')).join('')}</tr>`).join('')}</tbody>` +
        `</table></div></div>`,
      i,
    };
  }

  // Blocks: fenced code, headings, rules, quotes, lists, tables, paragraphs.
  function renderBlocks(lines, depth) {
    let html = '', i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (line.trim() === '') {
        i++;
        continue;
      }
      let m;
      if ((m = FENCE_OPEN_RE.exec(line)) && !(m[1][0] === '`' && m[2].includes('`'))) {
        const marker = m[1];
        const code = [];
        i++;
        while (i < lines.length) {
          const close = FENCE_CLOSE_RE.exec(lines[i]);
          if (close && close[1][0] === marker[0] && close[1].length >= marker.length) {
            i++;
            break;
          }
          code.push(lines[i]);
          i++;
        }
        html += renderCodeBlock(m[2].trim().split(/\s+/)[0], code.join('\n'));
        continue;
      }
      if ((m = HEADING_RE.exec(line))) {
        const n = m[1].length;
        html += `<h${n} class="${MD_CLASS.h[n]}" data-streamdown="heading-${n}">${renderInline(m[2], 0)}</h${n}>`;
        i++;
        continue;
      }
      if (THEMATIC_RE.test(line)) {
        html += '<hr>';
        i++;
        continue;
      }
      if (/^ {0,3}>/.test(line) && depth < 6) {
        const inner = [];
        while (i < lines.length && lines[i].trim() !== '') {
          const q = QUOTE_RE_MD.exec(lines[i]);
          if (q) {
            inner.push(lines[i].slice(q[0].length));
            i++;
          } else if (inner.length && !isBlockStart(lines[i])) {
            inner.push(lines[i]); // lazy continuation line
            i++;
          } else {
            break;
          }
        }
        html += `<blockquote class="${MD_CLASS.quote}" data-markdown-blockquote="">${renderBlocks(inner, depth + 1)}</blockquote>`;
        continue;
      }
      if (LIST_ITEM_RE.test(line)) {
        const list = renderList(lines, i);
        if (list.html) {
          html += list.html;
          i = list.i;
          continue;
        }
      }
      if (line.includes('|') && i + 1 < lines.length && TABLE_DELIM_RE.test(lines[i + 1])) {
        const table = renderTable(lines, i);
        html += table.html;
        i = table.i;
        continue;
      }
      // paragraph: single line breaks are shown as line breaks (chat style)
      const para = [line];
      i++;
      while (i < lines.length && lines[i].trim() !== '' && !isBlockStart(lines[i])) {
        para.push(lines[i]);
        i++;
      }
      html += `<p>${para.map((l) => renderInline(l, 0)).join('<br>')}</p>`;
    }
    return html;
  }

  function renderMarkdown(src) {
    try {
      return renderBlocks(String(src).replace(/\r\n?/g, '\n').split('\n'), 0);
    } catch (e) {
      fail('renderMarkdown', e);
      return '';
    }
  }

  // Messages worth rendering: plain ones stay exactly as ZCode drew them.
  const looksLikeMarkdown = (raw) =>
    /`/.test(raw) || // inline / fenced code
    /(^|\n) {0,3}[-*+]\s/.test(raw) || /(^|\n) {0,3}\d{1,9}[.)]\s/.test(raw) || // list items
    /(^|\n) {0,3}>/.test(raw) || /(^|\n) {0,3}#{1,6}\s/.test(raw) || // quote, heading
    /\*\*[\s\S]+?\*\*/.test(raw) || /~~[\s\S]+?~~/.test(raw) || // bold, strike
    /(^|[\s(])\*[^*\s][\s\S]*?\*(?![\w*])/.test(raw) || /(^|[\s(])_[^_\s][\s\S]*?_(?![_\w])/.test(raw) || // italic
    /\[[^\]\n]+\]\([^)\s]+\)/.test(raw) || // link
    /(^|\n) {0,3}([-*_])(?:\s*\3){2,}[ \t]*($|\n)/.test(raw) || // thematic break
    /(^|\n)[^\n|]*\|[^\n|]*\n[^\n|]*\|?[ \t]*:?-{1,}/.test(raw); // table
  const USER_SRC = '[data-v4-user-input-collapsible-content="true"]';

  function renderUserMessages() {
    if (!CFG.renderUserMessages) return;
    let hosts;
    try {
      hosts = document.querySelectorAll(USER_SRC);
    } catch (_) {
      return;
    }
    for (const el of hosts) {
      try {
        const node = el.firstChild;
        if (!node || node.nodeType !== 3) continue; // only plain-text messages
        let rec = S.userMessages.get(el);
        if (node.data !== '') {
          // React re-wrote the text (new or edited message)
          if (rec && rec.plain && rec.raw === node.data) continue;
          if (rec && rec.block) rec.block.remove();
          rec = null;
        }
        if (!rec) {
          const raw = node.data;
          // Besides text (mention chips, commands…) ZCode lays its own parts out
          // inside the same element: such messages stay exactly as ZCode drew them.
          const render = el.childNodes.length === 1 && looksLikeMarkdown(raw);
          rec = { node, raw, plain: !render, block: null };
          S.userMessages.set(el, rec);
          if (!render) continue;
          node.data = ''; // the formatted block replaces the raw text; React never reads it back
        }
        if (!rec.block) {
          rec.block = document.createElement('div');
          rec.block.className = `zc-user-md ${MD_CLASS.container}`;
          rec.block.setAttribute('data-zc-user-md', 'true');
          rec.block.innerHTML = renderMarkdown(rec.raw);
          el.insertBefore(rec.block, node.nextSibling); // right behind the (now empty) text node
        }
      } catch (e) {
        fail('userMessage', e);
      }
    }
  }

  function restoreUserMessages() {
    // S.userMessages is a WeakMap: restore through the nodes we decorated.
    for (const el of document.querySelectorAll('[data-zc-user-md]')) {
      const host = el.closest(USER_SRC);
      el.remove();
      if (host && host.firstChild && host.firstChild.nodeType === 3) {
        const rec = S.userMessages.get(host);
        if (rec && rec.raw) host.firstChild.data = rec.raw;
      }
    }
  }

  function onTranscriptClick(ev) {
    const block = ev.target && ev.target.closest ? ev.target.closest('[data-zc-user-md]') : null;
    if (!block) return;
    const a = ev.target.closest('a[href]');
    if (a && window.zcode && typeof window.zcode.openExternal === 'function') {
      ev.preventDefault();
      try {
        window.zcode.openExternal(a.getAttribute('href'));
      } catch (_) {}
      return;
    }
    const copy = ev.target.closest('[data-zc-copy]');
    if (copy) {
      const code = block.querySelector('.zc-pre code');
      if (code && navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(code.textContent).catch(() => {});
    }
  }

  // ---------- installation ----------
  function findEditor(rootEl) {
    const fiberKey = Object.keys(rootEl).find((k) => k.startsWith('__reactFiber$'));
    if (!fiberKey) return null;
    let fiber = rootEl[fiberKey];
    for (let i = 0; fiber && i < 300; i++, fiber = fiber.return) {
      const v = fiber.memoizedProps && fiber.memoizedProps.value;
      if (!v) continue;
      if (Array.isArray(v) && isEditor(v[0])) return v[0];
      if (typeof v.getEditor === 'function') {
        try {
          const e = v.getEditor();
          if (isEditor(e)) return e;
        } catch (_) {}
      }
    }
    return null;
  }

  function command(editor, type) {
    for (const k of editor._commands.keys()) if (k && k.type === type) return k;
    return null;
  }

  function install(editor) {
    if (S.editors.has(editor)) return;
    const cleanup = [];
    try {
      const TextNode = klassOf(editor, 'text');
      if (!TextNode) return;

      // Class names for the format bits we use (the app's theme has no text classes).
      const config = editor._config;
      const prevTheme = config.theme;
      const theme = Object.assign({}, prevTheme);
      theme.text = Object.assign({}, (prevTheme && prevTheme.text) || {}, {
        bold: 'zc-b', italic: 'zc-i', strikethrough: 'zc-s', code: 'zc-code', highlight: 'zc-md-mark',
      });
      config.theme = theme;
      cleanup.push(() => {
        if (editor._config.theme === theme) editor._config.theme = prevTheme;
      });

      cleanup.push(editor.registerNodeTransform(TextNode, (node) => {
        try {
          if (!isPlain(node)) return;
          const nm = liveState(editor)._nodeMap;
          const P = topBlockOf(nm, node);
          if (P && P.__type === 'paragraph') formatParagraph(editor, P);
        } catch (e) {
          fail('transform', e);
        }
      }));
      // The glyph that replaces a hidden marker must use the composer's own font size.
      cleanup.push(editor.registerRootListener((rootEl) => {
        if (rootEl) rootEl.style.setProperty('--zc-fs', getComputedStyle(rootEl).fontSize);
      }));
      cleanup.push(editor.registerUpdateListener(() => {
        try {
          decorate(editor);
        } catch (e) {
          fail('decorate', e);
        }
      }));

      // Key commands. RichText registers its handlers on mount, so they normally
      // exist already; the wrapper covers an editor that is still mounting.
      const keys = [
        ['KEY_ENTER_COMMAND', onEnter],
        ['KEY_BACKSPACE_COMMAND', onBackspace],
        ['KEY_ARROW_DOWN_COMMAND', onArrowDown],
        ['KEY_ARROW_UP_COMMAND', onArrowUp],
      ];
      const register = (type, fn) => {
        const cmd = command(editor, type);
        if (cmd) cleanup.push(editor.registerCommand(cmd, fn, PRIORITY_CRITICAL));
        return !!cmd;
      };
      const pending = new Map();
      for (const [type, fn] of keys) if (!register(type, fn)) pending.set(type, fn);
      if (pending.size) {
        const orig = editor.registerCommand;
        const wrapped = function (type, fn, priority) {
          const r = orig.call(this, type, fn, priority);
          const mine = type && pending.get(type.type);
          if (mine) {
            pending.delete(type.type);
            cleanup.push(orig.call(this, type, mine, PRIORITY_CRITICAL));
          }
          return r;
        };
        editor.registerCommand = wrapped;
        cleanup.push(() => {
          if (editor.registerCommand === wrapped) editor.registerCommand = orig;
        });
      }

      S.editors.set(editor, cleanup);
      // Registering the transform marks existing text nodes dirty; the commit
      // that follows runs it and then decorate() via the update listener.
    } catch (e) {
      for (const c of cleanup) {
        try {
          c();
        } catch (_) {}
      }
      fail('install', e);
    }
  }

  function scan() {
    S.scanTimer = 0;
    if (!S.enabled) return;
    renderUserMessages();
    let roots;
    try {
      roots = document.querySelectorAll('[data-lexical-editor="true"]');
    } catch (_) {
      return;
    }
    for (const rootEl of roots) {
      if ((rootEl.__zcFmtMisses || 0) > 20) continue;
      const editor = findEditor(rootEl);
      if (!editor) {
        rootEl.__zcFmtMisses = (rootEl.__zcFmtMisses || 0) + 1;
        continue;
      }
      rootEl.__zcFmtMisses = 0;
      if (editor._config && editor._config.namespace === NAMESPACE) install(editor);
    }
  }
  const scheduleScan = () => {
    if (!S.scanTimer) S.scanTimer = setTimeout(scan, 60);
  };

  function ensureStyle() {
    if (S.styleEl && S.styleEl.isConnected) return;
    const el = document.createElement('style');
    el.id = STYLE_ID;
    el.textContent = CSS;
    (document.head || document.documentElement).appendChild(el);
    S.styleEl = el;
    if (!el.sheet) {
      // Inline <style> blocked by CSP: constructable style sheets are not.
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(CSS);
        document.adoptedStyleSheets.push(sheet);
        S.styleSheet = sheet;
      } catch (_) {}
    }
  }

  function enable() {
    if (S.enabled) return;
    ensureStyle();
    S.enabled = true;
    S.errors = 0;
    if (!S.observer) {
      S.observer = new MutationObserver(scheduleScan);
    }
    // childList for new editors / messages, characterData for edited messages
    S.observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    document.addEventListener('click', onTranscriptClick, true);
    scheduleScan();
  }

  function disable() {
    S.enabled = false;
    for (const [editor, cleanup] of S.editors) {
      for (const c of cleanup) {
        try {
          c();
        } catch (_) {}
      }
      try {
        const rootEl = editor.getRootElement();
        if (rootEl) {
          strip(rootEl);
          for (const d of rootEl.querySelectorAll(DECORATED)) strip(d);
          for (const p of rootEl.querySelectorAll('p')) p.classList.remove(...BLOCK_CLASSES);
        }
      } catch (_) {}
      try {
        editor.update(() => {
          const root = liveState(editor)._nodeMap.get('root');
          if (!root) return;
          for (const P of root.getChildren()) {
            for (const n of P.getChildren()) {
              if (n.__type === 'text' && n.__format & FMT_MASK) n.setFormat(n.__format & ~FMT_MASK);
            }
          }
        });
      } catch (_) {}
    }
    S.editors.clear();
    if (S.observer) S.observer.disconnect();
    if (S.scanTimer) clearTimeout(S.scanTimer);
    S.scanTimer = 0;
    document.removeEventListener('click', onTranscriptClick, true);
    try {
      restoreUserMessages();
    } catch (_) {}
    if (S.styleEl) {
      S.styleEl.remove();
      S.styleEl = null;
    }
    if (S.styleSheet) {
      const i = document.adoptedStyleSheets.indexOf(S.styleSheet);
      if (i >= 0) document.adoptedStyleSheets.splice(i, 1);
      S.styleSheet = null;
    }
  }

  function info() {
    return {
      version: VERSION,
      enabled: S.enabled,
      editors: S.editors.size,
      errors: S.errors,
      stats: Object.assign({}, S.stats),
      config: Object.assign({}, CFG),
    };
  }

  window.zcFmt = {
    version: VERSION,
    config: CFG,
    info,
    enable,
    disable,
    _internals: { analyzeRoot, planLine, alignedSegs, renderMarkdown }, // for tests / debugging
  };
  try {
    enable();
  } catch (e) {
    fail('enable', e);
  }
})();
