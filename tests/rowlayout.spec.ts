import { test, expect } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { hookRowLayout, type RowLayout } from "../src/layout.js";
import { BidiAddon } from "../src/index.js";

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

// ---- the provider, against a stand-in terminal with the proposed API ----

class FakeCell {
  chars = "";
  getChars() {
    return this.chars;
  }
  getWidth() {
    return 1;
  }
}

function fakeLine(text: string, cols: number) {
  const cells = Array.from(text.padEnd(cols, " ")).map((c) => (c === " " ? "" : c));
  return {
    length: cols,
    getCell(x: number, cell = new FakeCell()) {
      cell.chars = cells[x];
      return cell;
    },
    translateToString(trimRight = false, start = 0, end = cols) {
      const s = cells.slice(start, end).map((c) => c || " ").join("");
      return trimRight ? s.replace(/ +$/, "") : s;
    },
  };
}

type Provider = (row: number, line: ReturnType<typeof fakeLine>) => RowLayout | undefined;

function fakeTerminal(cols: number, opts: { throws?: boolean; alt?: boolean } = {}) {
  const t = {
    cols,
    rows: 4,
    options: { fontSize: 15, fontFamily: "monospace", fontWeight: "normal" },
    buffer: { active: { type: opts.alt ? "alternate" : "normal" } },
    providers: [] as Provider[],
    disposed: 0,
    registerRowLayoutProvider(p: Provider) {
      if (opts.throws) throw new Error("You must set the allowProposedApi option to true to use proposed API");
      t.providers.push(p);
      return { dispose: () => t.disposed++ };
    },
  };
  return t;
}

test("the provider lays out an RTL run in visual order and joins it", () => {
  const t = fakeTerminal(12);
  const hook = hookRowLayout(t as any);
  expect(hook).not.toBeNull();
  const layout = t.providers[0](0, fakeLine("abc سلام", 12))!;
  expect(Array.from(layout.visualToLogical)).toEqual([0, 1, 2, 3, 7, 6, 5, 4, 8, 9, 10, 11]);
  // The join holds the run in buffer order behind a right-to-left mark.
  expect(layout.joins).toEqual([{ start: 4, end: 8, text: "‏سلام" }]);
  hook!.dispose();
  expect(t.disposed).toBe(1);
});

test("the provider leaves lines without RTL text alone", () => {
  const t = fakeTerminal(12);
  hookRowLayout(t as any);
  expect(t.providers[0](0, fakeLine("ls -la /tmp", 12))).toBeUndefined();
});

test("a mirrored bracket outside a join is a one-cell join with the mirrored glyph", () => {
  const t = fakeTerminal(16);
  hookRowLayout(t as any);
  // RTL paragraph: the brackets around "abc" are drawn mirrored.
  const layout = t.providers[0](0, fakeLine("سلام (abc)", 16))!;
  const single = layout.joins!.filter((j) => j.end - j.start === 1);
  expect(single.map((j) => j.text).sort()).toEqual(["(", ")"]);
  const starts = layout.joins!.map((j) => j.start);
  expect(starts).toEqual([...starts].sort((a, b) => a - b));
});

test("in the alternate screen the provider only joins letters", () => {
  const t = fakeTerminal(12, { alt: true });
  hookRowLayout(t as any);
  // The program wrote "سلام" in visual order: cells stay put, the join gets the logical text.
  const layout = t.providers[0](0, fakeLine("abc مالس", 12))!;
  expect(Array.from(layout.visualToLogical)).toEqual([...Array(12).keys()]);
  expect(layout.joins).toEqual([{ start: 4, end: 8, text: "‏سلام" }]);
});

test("without the API, or with proposed APIs off, the addon falls back", () => {
  expect(hookRowLayout({} as any)).toBeNull();
  expect(hookRowLayout(fakeTerminal(10, { throws: true }) as any)).toBeNull();
});

test("the addon prefers the row layout API when the terminal has it", () => {
  const t = Object.assign(fakeTerminal(12), {
    parser: { registerCsiHandler: () => ({ dispose() {} }) },
    onRender: () => ({ dispose() {} }),
    refresh() {},
  });
  const addon = new BidiAddon();
  addon.activate(t as any);
  expect(addon.isActive).toBe(true);
  expect(addon.usesRowLayoutApi).toBe(true);
  addon.dispose();
  expect(t.disposed).toBe(1);
});

// ---- end to end, against an xterm.js build that has the API ----
// Set XTERM_ROW_LAYOUT to a checkout of the row-layout-provider branch of
// xterm.js, built with `npm run build && npm run esbuild-package`.

const fork = process.env.XTERM_ROW_LAYOUT;
const forkLib = fork && resolve(fork, "lib/xterm.mjs");
const PORT = 5176;

test.describe("with the row layout API in xterm.js", () => {
  test.skip(!forkLib || !existsSync(forkLib), "XTERM_ROW_LAYOUT is not set to a built xterm.js checkout");
  let server: PreviewServer;

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    const alias = [
      { find: "@xterm/xterm/css/xterm.css", replacement: resolve(fork!, "css/xterm.css") },
      { find: /^@xterm\/xterm$/, replacement: forkLib! },
      { find: /^@xterm\/addon-webgl$/, replacement: resolve(fork!, "addons/addon-webgl/lib/addon-webgl.mjs") },
    ];
    const outDir = "../test-results/rowlayout-dist";
    await build({ root: "demo", logLevel: "error", resolve: { alias }, build: { outDir, emptyOutDir: true, rollupOptions: { input: ["demo/interact.html"] } } });
    server = await preview({ root: "demo", build: { outDir }, preview: { port: PORT, strictPort: true }, logLevel: "error" });
  });

  test.afterAll(async () => {
    await server?.close();
  });

  type Win = { term: any; addon: any };

  async function open(page: import("@playwright/test").Page, renderer: "webgl" | "dom", text: string) {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await page.goto(`http://localhost:${PORT}/interact.html?renderer=${renderer}`);
    await page.waitForFunction(() => !!(window as unknown as Win).term);
    await page.evaluate(() => (window as unknown as Win).term.focus());
    await page.evaluate((t) => new Promise<void>((done) => (window as unknown as Win).term.write(t, () => done())), text);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    return errors;
  }

  test("WebGL: the addon uses the API and xterm.js puts the cursor at the visual cell", async ({ page }) => {
    const errors = await open(page, "webgl", "سلام\x1b[2D");
    const r = await page.evaluate(() => {
      const { term, addon } = window as unknown as Win;
      return { api: addon.usesRowLayoutApi, logical: term.buffer.active.cursorX, visual: term._core._renderService._renderer.value._model.cursor?.x };
    });
    expect(r).toEqual({ api: true, logical: 2, visual: 1 });
    expect(errors).toEqual([]);
  });

  test("DOM: the row shows the run joined, in buffer order inside an isolated span", async ({ page }) => {
    const errors = await open(page, "dom", "abc سلام");
    const r = await page.evaluate(() => {
      const { term, addon } = window as unknown as Win;
      const row = term.element.querySelector(".xterm-rows > div") as HTMLElement;
      const spans = Array.from(row.querySelectorAll("span")) as HTMLElement[];
      const joined = spans.find((s) => s.style.unicodeBidi === "isolate");
      return { api: addon.usesRowLayoutApi, joined: joined?.textContent, copied: term.buffer.active.getLine(0).translateToString(true) };
    });
    expect(r.api).toBe(true);
    // The run is stretched with kashida (U+0640) to fill its cells.
    expect(r.joined?.replace(/[‏ـ]/g, "")).toBe("سلام");
    expect(r.copied).toBe("abc سلام");
    expect(errors).toEqual([]);
  });

  test("a click on a visual cell maps to its logical column", async ({ page }) => {
    await open(page, "webgl", "abc سلام");
    const cols = await page.evaluate(() => {
      const { term } = window as unknown as Win;
      const core = term._core;
      const cell = core._renderService.dimensions.css.cell;
      const screen = term.element.querySelector(".xterm-screen") as HTMLElement;
      const box = screen.getBoundingClientRect();
      const mouse = core._mouseCoordsService ?? core._mouseService;
      const at = (visual: number) =>
        mouse.getCoords({ clientX: box.left + (visual + 0.5) * cell.width, clientY: box.top + 0.5 * cell.height }, screen, term.cols, term.rows, false)[0] - 1;
      return [0, 4, 5, 6, 7].map(at);
    });
    expect(cols).toEqual([0, 7, 6, 5, 4]);
  });
});
