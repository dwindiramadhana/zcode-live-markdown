# ZCode Live Markdown

Live Markdown in ZCode's chat composer — like typing in ChatGPT or Claude. Lists,
quotes, inline code and code blocks render **as you type**, and your sent messages
show up formatted in the transcript. What gets sent to the model is still plain
Markdown, exactly as you typed it.

> An external patch for ZCode 4.0.0 on macOS. **Not a single byte of `ZCode.app`
> is changed.** Not affiliated with Z.ai / ZCode.

## Usage

**Open ZCode the way you always do** — from the Dock, Spotlight, or at login.
There is no extra app, icon or command: the formatter loads by itself about
5 seconds after ZCode starts.

Not sure whether it is active? Type `- ` or `` `code` `` in the composer. If it
formats right away, it is.

## Install

You need macOS with ZCode installed in `/Applications`, and `git`.

```sh
git clone https://github.com/dwindiramadhana/zcode-live-markdown.git ~/.zcode-composer-format
~/.zcode-composer-format/install-autostart.sh
```

That is all. Open ZCode as usual.

`install-autostart.sh` registers a background item for your user only (a
LaunchAgent, `io.github.dwindiramadhana.zcode-live-markdown`; no admin password).
It shows up in **System Settings → General → Login Items & Extensions**, and macOS
may notify you that a background item was added. At idle it uses about 0.03% CPU
and 18 MB of memory.

The formatter appears about 5 seconds after the ZCode window: ZCode only accepts
the signal that loads it a few seconds after it starts.

### Update

```sh
git -C ~/.zcode-composer-format pull && ~/.zcode-composer-format/install-autostart.sh
```

then restart ZCode.

### Uninstall

```sh
~/.zcode-composer-format/uninstall.sh
```

Removes everything, including the background item. ZCode itself is never touched,
so afterwards it runs exactly as before.

## What you can type

| Type | Result in the composer |
| --- | --- |
| `- ` `* ` `+ ` then text | bullet list (Enter / Shift+Enter = new item; on an empty item = leave the list) |
| `1. ` / `1) ` | numbered list (numbers continue automatically) |
| `> ` | quote (Enter / Shift+Enter = next quote line) |
| `` `code` `` | inline code (monospace chip, grey background) |
| `**bold**` `*italic*` `_italic_` `~~strike~~` | text styles |
| ` ```js ` then Enter / Shift+Enter / ArrowDown | enter a code block: a bordered grey box that is **already closed**, so there is no closing fence to type |
| Enter / Shift+Enter on the empty last line of a block | leave the block onto a new line below it |
| ArrowDown on the last line of a block (or on the closing fence) | leave the block onto a new line below it |
| ArrowUp on the first line of a block | insert an empty paragraph above the block |
| `  - ` (2 spaces) | nested list |

A code block always gets its own box, in the light and the dark theme, whatever
the text above it. It has **no language title**: the ```` ```js ```` label is only
visible while the caret is on that line.

**Backspace inside and around a code block:**

| Caret position | Result |
| --- | --- |
| inside an empty block | the block is deleted |
| at the start of the first code line | the fences are dropped and the code becomes plain text |
| right before the closing ```` ``` ```` | the block is reopened, so you can keep typing code |

Markers (`-`, `>`, `` ` ``, `**`) are hidden and replaced by how they look. They
reappear while the caret is inside them, so they stay editable. Backspace on an
empty list item removes its bullet.

Blocks are recognised **per line**, so this works:

```
test list
- 1
- 2
```

`snake_case_name`, `__init__` and `2*3*4` are **not** formatted (on purpose).

### Enter and Shift+Enter

Inside a list, quote or code block, **both Enter and Shift+Enter continue it**
(Shift+Enter is ZCode's own newline key). Shift+Enter in the *middle* of an
item's text is still a plain line break inside that item.

As in ChatGPT, Enter inside a list does not send. To send, press Enter on an
empty item (that leaves the list), then Enter again, or click the send button.
If you would rather have **Enter keep sending** from inside a list and only
Shift+Enter continue it, set `"plainEnterContinues": false` in `config.json`.

Cmd/Ctrl+Enter is not changed. While an `@mention` or slash-command panel is
open, Enter and the arrow keys stay with the panel.

## Sent messages

Your messages in the transcript are rendered as Markdown in the same style as AI
replies: lists, quotes, inline code, code blocks with a copy button, tables and
links. Links open in your browser through ZCode itself. What is sent to the model
is still raw text, and so is what the message's copy button copies.

- Messages without Markdown are left alone.
- Inline code uses the same grey as in the composer, and list markers (numbers and
  bullets) a more readable grey. ZCode's own style for both nearly disappears on
  the grey bubble. AI replies are not changed.
- Messages that contain chips created by ZCode (mentions, commands) are left as
  they are, so their layout does not break.
- ZCode itself folds every long message (about four lines) until the chevron
  below it is clicked. That is ZCode's own behaviour, not the patch's.

## Configuration (optional)

Copy `config.example.json` to `config.json` in `~/.zcode-composer-format`, then
restart ZCode.

| Option | Effect |
| --- | --- |
| `"plainEnterContinues": false` | Enter inside lists and quotes is left to ZCode (for example, it sends); only Shift+Enter continues |
| `"enterContinues": false` | no automatic continuation at all (markers are still formatted) |
| `"arrowExitsCodeBlock": false` | ArrowDown and ArrowUp in code blocks are not changed |
| `"renderUserMessages": false` | your own messages appear as raw text, as they do by default |
| `"codeBlock": false` | code blocks are not formatted |

## FAQ

**Is `ZCode.app` modified?**
No. The patch lives in `~/.zcode-composer-format` and is loaded into the running
ZCode through a local inspector port, which closes by itself about 3 seconds
later. The app's code signature stays intact, and ZCode updates overwrite
nothing.

**Why is a background item needed?**
ZCode has no plugin mechanism for the composer. The only way to load something
into an Electron app without changing it is through its inspector, and that is
only possible once the process is running. So something has to wait for ZCode to
start.

**What happens when a new ZCode version is released?**
If the composer's structure changes so that the patch no longer fits, the patch
disables itself and ZCode runs normally. The same happens after three unexpected
errors.

**What is sent to the model?**
Plain Markdown, exactly as you typed it. What you see on screen never changes the
content of the message.

**Can I switch it off for a while without uninstalling?**
In ZCode's DevTools console, run `zcFmt.disable()`. To switch off autostart until
the next login, run
`launchctl bootout gui/$(id -u)/io.github.dwindiramadhana.zcode-live-markdown`.
To see its status, run
`launchctl print gui/$(id -u)/io.github.dwindiramadhana.zcode-live-markdown`.

**Windows and Linux?**
Not supported yet. The core of the patch is not tied to macOS. What is missing
is a launcher and an autostart entry for each OS.

## Files

| File | Purpose |
| --- | --- |
| `composer-format.js` | the patch itself (runs in ZCode's renderer) |
| `main-hook.cjs` | loads the patch into the chat page (ZCode's main process) |
| `inject.cjs` | talks to ZCode's local inspector (once, over `127.0.0.1`) |
| `watcher.js` | the background item: loads the formatter whenever ZCode starts |
| `install-autostart.sh` | registers `watcher.js` as a LaunchAgent |
| `launch.sh` | loads the formatter into a running ZCode (`--reinject`), or starts ZCode together with it |
| `install-launcher.sh` | optional: a `ZCode Markdown.app` icon that starts ZCode with the formatter already loaded; not needed alongside autostart |
| `uninstall.sh` | removes everything |
| `tests/` | offline tests against the real Lexical 0.42.0 (86 tests): `cd tests && npm install && node suite.mjs` |

## Notes

- Tested on macOS 26.2 with ZCode 4.0.0 (Electron 44.7, Lexical 0.42.0).
- Logs: `launcher.log`, `injector.log`, `watcher.log` in the install folder (not
  meant to be committed).
- The patch contains no code from the ZCode app. It only reads the DOM and editor
  structure from the outside. The CSS class names used to render messages are
  taken from the app, and those are names only.

## License

MIT. See [LICENSE](LICENSE).
