# xterm-addon-bidi

Persian, Arabic and Hebrew in [xterm.js](https://github.com/xtermjs/xterm.js) terminals: letters join, words read right to left, and paths stay in one piece.

| xterm.js | with xterm-addon-bidi |
|---|---|
| ![Shell output in plain xterm.js: Persian letters fall apart and words run backwards](https://raw.githubusercontent.com/A2M33/xterm-addon-bidi/main/docs/before.png) | ![The same output with the addon: joined letters, right-to-left order, intact paths](https://raw.githubusercontent.com/A2M33/xterm-addon-bidi/main/docs/after.png) |

xterm.js powers the terminals in VS Code, Cursor, Tabby, Hyper and many web IDEs. It has no right-to-left support ([xtermjs/xterm.js#701](https://github.com/xtermjs/xterm.js/issues/701), open since 2017). This addon adds it without changing the terminal buffer, so copying gives you the original text.

**[Try it in the browser](https://a2m33.github.io/xterm-addon-bidi/):** type your own text and compare both terminals, in the WebGL or the DOM renderer.

![The same commands in the VS Code terminal and in a terminal with the addon](https://raw.githubusercontent.com/A2M33/bidi-terminal/main/docs/demo.gif)

Use it in your terminal today:

- **VS Code and Cursor:** [bidi-terminal](https://github.com/A2M33/bidi-terminal) opens a terminal tab with the addon.
- **Tabby:** [tabby-bidi](https://github.com/A2M33/tabby-bidi) loads it into every terminal tab.

## Install

```sh
npm install xterm-addon-bidi @xterm/xterm
```

Add `@xterm/addon-webgl` too if you want the WebGL renderer. Works with xterm.js 6.0 and 5.5 (WebGL addon 0.19 or 0.17).

## Use

```ts
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon } from "xterm-addon-bidi";

const term = new Terminal({ allowProposedApi: true });
term.open(document.getElementById("terminal")!);
term.loadAddon(new WebglAddon());
term.loadAddon(new BidiAddon());
```

The addon works with the WebGL renderer and with the built-in DOM renderer. You can load it before or after `WebglAddon`.

### Options

```ts
new BidiAddon({
  direction: "auto", // "auto" | "ltr" | "rtl": paragraph direction of each line
  reorder: "auto",   // "auto" | "always" | "never"
});
```

`reorder` decides who puts RTL text in display order:

- `"auto"` reorders plain output (`cat`, `git log`, `echo`) in the normal screen. In the alternate screen, where full-screen programs draw their own layout, it only joins letters.
- `"always"` reorders everywhere.
- `"never"` only joins letters. Use it when every program you run already writes text in display order.

A program can also tell the terminal what it wants with BDSM, the BiDi mode from ECMA-48 that the [freedesktop terminal BiDi proposal](https://terminal-wg.pages.freedesktop.org/bidi/) builds on: `CSI 8 h` means "I lay out RTL text myself", `CSI 8 l` means "the terminal does it". The addon follows that request over the `reorder` option.

Some full-screen programs, Claude Code among them, write Persian already reversed for display. Reordering that text a second time would scramble it, which is why `"auto"` leaves the alternate screen alone:

| xterm.js | with xterm-addon-bidi |
|---|---|
| ![A Claude Code answer in Persian, letters unjoined](https://raw.githubusercontent.com/A2M33/xterm-addon-bidi/main/docs/claude-code-before.png) | ![The same answer with joined letters](https://raw.githubusercontent.com/A2M33/xterm-addon-bidi/main/docs/claude-code-after.png) |

## What it does

- Reorders each line with the Unicode Bidirectional Algorithm (UAX #9, through [bidi-js](https://github.com/lojjic/bidi-js)).
- Joins Arabic-script letters, `لا` included, and fills the cells with kashida (ـ) so joined words don't leave gaps.
- Mirrors brackets inside RTL text, so `(۱۲ ثانیه)` keeps its parentheses facing the right way.
- Keeps paths, URLs, `--flags`, version numbers and emails in one left-to-right piece.
- Maps the cursor, mouse clicks and selection between screen columns and buffer columns. Copying a selection gives you the text in its original order.

![A selected Persian word inside a mixed line: the highlight sits on the right word](https://raw.githubusercontent.com/A2M33/xterm-addon-bidi/main/docs/selection.png)

## Limits

- The addon reads xterm.js internals, so each release pins a range of `@xterm/xterm` versions. I proposed a public hook upstream in [xterm.js#701](https://github.com/xtermjs/xterm.js/issues/701#issuecomment-7549880164) and built it on the [`row-layout-provider`](https://github.com/A2M33/xterm.js/tree/row-layout-provider) branch, for the WebGL and DOM renderers. If your xterm.js has `registerRowLayoutProvider` and you set `allowProposedApi: true`, the addon uses that hook and skips the internals. `addon.usesRowLayoutApi` tells you which path it took.
- Each row is its own paragraph. A sentence that wraps onto the next row is ordered row by row.
- Dragging a selection across a direction change selects a range of the original text, which can look split on screen. GNOME Terminal and other BiDi terminals behave the same way.
- Hebrew and digit-only runs have no kashida, so they can show small gaps.

## Develop

```sh
npm install
npx playwright install chromium
npm test          # unit and browser tests
npm run perf      # render cost on 10,000 lines, with and without the addon
npm run demo      # demo pages on a local Vite server
```

The browser tests render real terminals in headless Chromium and check cursor, click and selection mapping. `tests/screenshots.spec.ts` regenerates the pictures in `docs/`.

## License

[MIT](LICENSE)
