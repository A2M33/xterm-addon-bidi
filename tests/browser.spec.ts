import { test, expect } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";

let server: PreviewServer;
const PORT = 5174;

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await build({
    root: "demo",
    logLevel: "error",
    build: { outDir: "../test-results/demo-dist", emptyOutDir: true, rollupOptions: { input: ["demo/index.html", "demo/spike.html", "demo/interact.html"] } },
  });
  server = await preview({ root: "demo", build: { outDir: "../test-results/demo-dist" }, preview: { port: PORT, strictPort: true }, logLevel: "error" });
});

test.afterAll(async () => {
  await server?.close();
});

test("spike screenshot", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(`http://localhost:${PORT}/spike.html`);
  await page
    .waitForFunction(() => (window as unknown as { spikeReady?: boolean }).spikeReady === true, null, { timeout: 15_000 })
    .catch(() => logs.push("[test] spikeReady never set"));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "docs/spike-ab.png", fullPage: true });
  console.log(logs.join("\n"));
});

// ---- interaction: the page runs one 30x6 terminal with BidiAddon ----

type Win = { term: any; addon: any };

async function openInteract(page: import("@playwright/test").Page, text: string) {
  await page.goto(`http://localhost:${PORT}/interact.html`);
  await page.waitForFunction(() => !!(window as unknown as Win).term);
  await page.evaluate(() => (window as unknown as Win).term.focus()); // the cursor is drawn only once initialized
  await page.evaluate(
    (t) => new Promise<void>((done) => (window as unknown as Win).term.write(t, () => done())),
    text
  );
  // Let a render frame run so the hook attaches and the model is built.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

test("cursor is drawn at the visual position of its logical cell", async ({ page }) => {
  // "سلام" then cursor 2 left: logical column 2 (ا). Visual order is م ا ل س, so ا is at visual 1.
  await openInteract(page, "سلام[2D");
  const r = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const renderer = t._core._renderService._renderer.value;
    return { active: (window as unknown as Win).addon.isActive, logical: t.buffer.active.cursorX, visual: renderer._model.cursor?.x };
  });
  expect(r).toEqual({ active: true, logical: 2, visual: 1 });
});

test("a click on a visual cell maps to its logical column", async ({ page }) => {
  // "abc سلام": LTR paragraph, RTL run at logical 4..7 shown reversed at visual 4..7.
  await openInteract(page, "abc سلام");
  const cols = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const core = t._core;
    const cell = core._renderService.dimensions.css.cell;
    const screen = t.element.querySelector(".xterm-screen") as HTMLElement;
    const box = screen.getBoundingClientRect();
    const mouse = core._mouseCoordsService ?? core._mouseService; // 6.1 / 6.0
    const at = (visual: number) =>
      mouse.getCoords(
        { clientX: box.left + (visual + 0.5) * cell.width, clientY: box.top + 0.5 * cell.height },
        screen, t.cols, t.rows, false
      )[0] - 1;
    return [0, 4, 5, 6, 7].map(at);
  });
  expect(cols).toEqual([0, 7, 6, 5, 4]);
});

test("selection highlights the visual cells of the selected logical text, and copies logical text", async ({ page }) => {
  await openInteract(page, "abc سلام");
  const r = await page.evaluate(async () => {
    const t = (window as unknown as Win).term;
    t.select(4, 0, 2); // logical "سل"
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const renderer = t._core._renderService._renderer.value;
    const sel = renderer._model.selection;
    // Outside a render the predicate is logical; the visual cells for logical 4,5 are 7,6.
    return { text: t.getSelection(), logical4: sel.isCellSelected(t, 4, 0), logical6: sel.isCellSelected(t, 6, 0) };
  });
  expect(r).toEqual({ text: "سل", logical4: true, logical6: false });
});

test("BDSM: CSI 8 h stops reordering, CSI 8 l brings it back", async ({ page }) => {
  const cursorVisual = () =>
    page.evaluate(async () => {
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const t = (window as unknown as Win).term;
      return t._core._renderService._renderer.value._model.cursor?.x;
    });
  // Logical cursor at column 2 of "سلام" (ا). Reordered, ا is drawn at visual column 1.
  await openInteract(page, "\x1b[8hسلام\x1b[2D");
  expect(await cursorVisual()).toBe(2); // explicit mode: cells stay in buffer order
  await page.evaluate(() => new Promise<void>((d) => (window as unknown as Win).term.write("\x1b[8l", () => d())));
  expect(await cursorVisual()).toBe(1); // implicit mode: reordered
});

test("dragging over visual cells selects the characters under the pointer", async ({ page }) => {
  // Visual columns 4..7 show م ا ل س: dragging over the two on the left selects "ام".
  await openInteract(page, "abc سلام");
  const { x, y, w } = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const cell = t._core._renderService.dimensions.css.cell;
    const box = t.element.querySelector(".xterm-screen").getBoundingClientRect();
    return { x: box.left, y: box.top + cell.height / 2, w: cell.width };
  });
  await page.mouse.move(x + 4.3 * w, y);
  await page.mouse.down();
  await page.mouse.move(x + 5.7 * w, y, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as unknown as Win).term.getSelection())).toBe("ام");
});

test("words of one RTL run keep their own colours", async ({ page }) => {
  await openInteract(page, "\x1b[31mخطا:\x1b[0m سلام");
  const fg = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const cells = t._core._renderService._renderer.value._model.cells as Uint32Array;
    // Only cells that draw a glyph: a joined run's trailing cells are blank, and
    // WebGL 0.17 (xterm.js 5.5) leaves their colours unset.
    return Array.from({ length: 10 }, (_, x) => (cells[x * 4] ? cells[x * 4 + 2] : undefined));
  });
  const drawn = (a: (number | undefined)[]) => new Set(a.filter((v) => v !== undefined));
  // Visual order: سلام (default colour) in columns 0-3, a space, then خطا: (red) in 5-8.
  expect(drawn(fg.slice(0, 4)).size).toBe(1);
  expect(drawn(fg.slice(5, 9)).size).toBe(1);
  expect(fg[0]).not.toBe(fg[6]);
});

/** Columns of row 0 that the WebGL link layer has painted. */
function underlinedCols(page: import("@playwright/test").Page) {
  return page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const canvas = t.element.querySelector("canvas.xterm-link-layer") as HTMLCanvasElement;
    const cell = t._core._renderService.dimensions.device.cell;
    const ctx = canvas.getContext("2d")!;
    const cols: number[] = [];
    for (let x = 0; x < t.cols; x++) {
      const { data } = ctx.getImageData(Math.floor((x + 0.5) * cell.width), 0, 1, Math.floor(cell.height));
      if (data.some((v) => v !== 0)) cols.push(x);
    }
    return cols;
  });
}

for (const [name, text, hover, cols] of [
  // Right-to-left line: the link is stored in columns 5..8 and shown in 0..3.
  ["an LTR link in a right-to-left line", "سلام \x1b]8;;https://example.com\x07link\x1b]8;;\x07", 1, [0, 1, 2, 3]],
  // One link over both directions, stored in columns 2..5 (c, space, س, ل): shown in 2, 3, 6 and 7.
  ["a link that covers two visual ranges", "ab\x1b]8;;https://example.com\x07c سل\x1b]8;;\x07ام", 2, [2, 3, 6, 7]],
] as const) {
  test(`WebGL: the underline of ${name} is drawn under its visual cells`, async ({ page }) => {
    await openInteract(page, text);
    const { x, y, w, h } = await page.evaluate(() => {
      const t = (window as unknown as Win).term;
      const cell = t._core._renderService.dimensions.css.cell;
      const box = t.element.querySelector(".xterm-screen").getBoundingClientRect();
      return { x: box.left, y: box.top, w: cell.width, h: cell.height };
    });
    await page.mouse.move(x + (hover + 0.5) * w, y + 3.5 * h);
    await page.mouse.move(x + (hover + 0.5) * w, y + 0.5 * h);
    await expect.poll(() => underlinedCols(page)).toEqual(cols);
    await page.mouse.move(x + (hover + 0.5) * w, y + 3.5 * h);
    await expect.poll(() => underlinedCols(page)).toEqual([]);
  });
}

// ---- DOM renderer: the same page without WebGL ----

async function openDom(page: import("@playwright/test").Page, text: string) {
  await page.goto(`http://localhost:${PORT}/interact.html?renderer=dom`);
  await page.waitForFunction(() => !!(window as unknown as Win).term);
  await page.evaluate(() => (window as unknown as Win).term.focus());
  await page.evaluate(
    (t) => new Promise<void>((done) => (window as unknown as Win).term.write(t, () => done())),
    text
  );
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

/** Spans of row 0: text, styles and their place in cells relative to the row. */
function domRow(page: import("@playwright/test").Page, y = 0) {
  return page.evaluate((y) => {
    const t = (window as unknown as Win).term;
    const w = t._core._renderService.dimensions.css.cell.width;
    const rowEl = t.element.querySelectorAll(".xterm-rows > div")[y] as HTMLElement;
    const left = rowEl.getBoundingClientRect().left;
    return {
      active: (window as unknown as Win).addon.isActive,
      spans: Array.from(rowEl.children as HTMLCollectionOf<HTMLElement>).map((s) => {
        const r = s.getBoundingClientRect();
        return {
          text: s.textContent!.replace(/ـ/g, ""), // without the kashida that fills the cells
          bidi: s.style.unicodeBidi,
          cursor: s.classList.contains("xterm-cursor"),
          col: Math.round((r.left - left) / w),
          cells: Math.round(r.width / w),
        };
      }),
    };
  }, y);
}

test("DOM: an RTL run is one isolated span in its visual cells, the rest is not reordered again", async ({ page }) => {
  await openDom(page, "abc سلام");
  const { active, spans } = await domRow(page);
  expect(active).toBe(true);
  expect(spans).toEqual([
    { text: "abc ", bidi: "bidi-override", cursor: false, col: 0, cells: 4 },
    { text: "سلام", bidi: "isolate", cursor: false, col: 4, cells: 4 },
    { text: " ", bidi: "bidi-override", cursor: true, col: 8, cells: 1 },
  ]);
  // The browser draws the run right to left: its first letter is on the right.
  const firstLetterCol = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const w = t._core._renderService.dimensions.css.cell.width;
    const rowEl = t.element.querySelector(".xterm-rows > div") as HTMLElement;
    const range = document.createRange();
    range.setStart(rowEl.children[1].firstChild!, 0);
    range.setEnd(rowEl.children[1].firstChild!, 1);
    return Math.floor((range.getBoundingClientRect().left - rowEl.getBoundingClientRect().left) / w);
  });
  expect(firstLetterCol).toBeGreaterThanOrEqual(6);
});

test("DOM: rows without RTL text are left as they are", async ({ page }) => {
  await openDom(page, "plain text");
  const { spans } = await domRow(page);
  expect(spans.every((s) => s.bidi === "")).toBe(true);
});

test("DOM: the cursor is drawn at the visual position of its logical cell", async ({ page }) => {
  // Logical column 2 of "سلام" is ا, shown at visual column 1.
  await openDom(page, "سلام[2D");
  const { spans } = await domRow(page);
  const cursor = spans.find((s) => s.cursor);
  expect(cursor).toMatchObject({ text: "ا", col: 1, cells: 1 });
});

test("DOM: the selection layer covers the visual cells of the selected logical text", async ({ page }) => {
  await openDom(page, "abc سلام");
  const boxes = await page.evaluate(async () => {
    const t = (window as unknown as Win).term;
    t.select(4, 0, 2); // logical "سل", shown at visual 6..7
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
    const w = t._core._renderService.dimensions.css.cell.width;
    const divs = Array.from(t.element.querySelectorAll(".xterm-selection div") as NodeListOf<HTMLElement>);
    // xterm.js also adds an empty block for the rows between the first and last.
    return divs.filter((d) => parseFloat(d.style.height) > 0).map((d) => [
      Math.round(parseFloat(d.style.left) / w),
      Math.round(parseFloat(d.style.width) / w),
    ]);
  });
  expect(boxes).toEqual([[6, 2]]);
  expect(await page.evaluate(() => (window as unknown as Win).term.getSelection())).toBe("سل");
});

test("DOM: words of one RTL run keep their own colours", async ({ page }) => {
  await openDom(page, "\x1b[31mخطا:\x1b[0m سلام");
  const { spans } = await domRow(page);
  // Visual order: سلام in columns 0-3, a space, then خطا: (red) in 5-8.
  expect(spans.filter((s) => s.bidi === "isolate").map((s) => [s.text, s.col])).toEqual([
    ["سلام", 0],
    ["خطا", 6],
  ]);
});

test("DOM: a click on a visual cell maps to its logical column", async ({ page }) => {
  await openDom(page, "abc سلام");
  const cols = await page.evaluate(() => {
    const t = (window as unknown as Win).term;
    const core = t._core;
    const cell = core._renderService.dimensions.css.cell;
    const screen = t.element.querySelector(".xterm-screen") as HTMLElement;
    const box = screen.getBoundingClientRect();
    const mouse = core._mouseCoordsService ?? core._mouseService;
    const at = (visual: number) =>
      mouse.getCoords({ clientX: box.left + (visual + 0.5) * cell.width, clientY: box.top + 0.5 * cell.height }, screen, t.cols, t.rows, false)[0] - 1;
    return [0, 4, 5, 6, 7].map(at);
  });
  expect(cols).toEqual([0, 7, 6, 5, 4]);
});
