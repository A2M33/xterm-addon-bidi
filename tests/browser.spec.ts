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
    return Array.from({ length: 10 }, (_, x) => cells[x * 4 + 2]);
  });
  // Visual order: سلام (default colour) in columns 0-3, a space, then خطا: (red) in 5-8.
  expect(new Set(fg.slice(0, 4)).size).toBe(1);
  expect(new Set(fg.slice(5, 9)).size).toBe(1);
  expect(fg[0]).not.toBe(fg[6]);
});
