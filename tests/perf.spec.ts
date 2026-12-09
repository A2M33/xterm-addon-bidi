import { test, expect, type Page } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";

/**
 * Acceptance criterion (PLAN.md): with only LTR text, the addon costs < 10%.
 * Measures the time spent inside the WebGL model update while 10k lines scroll
 * past, which is the only code the addon wraps.
 */
let server: PreviewServer;
const PORT = 5176;

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await build({ root: "demo", logLevel: "error", build: { outDir: "../test-results/perf-dist", emptyOutDir: true, rollupOptions: { input: ["demo/interact.html"] } } });
  server = await preview({ root: "demo", build: { outDir: "../test-results/perf-dist" }, preview: { port: PORT, strictPort: true }, logLevel: "error" });
});
test.afterAll(async () => server?.close());

async function modelTime(page: Page, bidi: boolean, kind: "ltr" | "mixed"): Promise<number> {
  await page.goto(`http://localhost:${PORT}/interact.html?cols=100&rows=30&bidi=${bidi ? 1 : 0}`);
  await page.waitForFunction(() => !!(window as any).term);
  return page.evaluate(async (kind) => {
    const t = (window as any).term;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const renderer = t._core._renderService._renderer.value;
    let spent = 0;
    const update = renderer._updateModel; // the addon's wrapper when it is loaded
    renderer._updateModel = function (...a: unknown[]) {
      const t0 = performance.now();
      try { return update.apply(this, a); } finally { spent += performance.now() - t0; }
    };
    const ltr = "npm WARN deprecated some-package@1.2.3: use other-package instead, see https://example.com/x";
    const fa = "فایل src/components/App.tsx ذخیره شد و ۱۲ تست با موفقیت پاس شدند (2.1s)";
    for (let i = 0; i < 10_000; i++) {
      const line = kind === "mixed" && i % 2 ? fa : ltr;
      t.write(`${i} ${line}\r\n`);
      if (i % 200 === 0) await new Promise((r) => requestAnimationFrame(r));
    }
    await new Promise<void>((r) => t.write("", () => r()));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return spent;
  }, kind);
}

test("LTR-only output: addon overhead under 10%", async ({ page }) => {
  test.setTimeout(400_000);
  // Alternate base and addon runs so drift in machine load hits both equally.
  const baseRuns: number[] = [];
  const addonRuns: number[] = [];
  for (let i = 0; i < 7; i++) {
    baseRuns.push(await modelTime(page, false, "ltr"));
    addonRuns.push(await modelTime(page, true, "ltr"));
  }
  // Minimum of 7: noise only ever adds time, so the fastest run is the cleanest.
  const base = Math.min(...baseRuns);
  const withAddon = Math.min(...addonRuns);
  const mixedBase = await modelTime(page, false, "mixed");
  const mixed = await modelTime(page, true, "mixed");
  console.log(
    `model update ms: LTR base ${base.toFixed(1)}, LTR addon ${withAddon.toFixed(1)} (${((withAddon / base - 1) * 100).toFixed(1)}%); ` +
      `half-Persian base ${mixedBase.toFixed(1)}, addon ${mixed.toFixed(1)} (${((mixed / mixedBase - 1) * 100).toFixed(1)}%)`
  );
  expect(withAddon / base).toBeLessThan(1.1);
});
