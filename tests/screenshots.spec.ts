import { test } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";

// Regenerates the pictures in docs/ from the demo pages. Run: npx playwright test tests/screenshots.spec.ts
let server: PreviewServer;
const PORT = 5175;

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await build({
    root: "demo",
    logLevel: "error",
    build: { outDir: "../test-results/shot-dist", emptyOutDir: true, rollupOptions: { input: ["demo/interact.html", "demo/readme.html"] } },
  });
  server = await preview({ root: "demo", build: { outDir: "../test-results/shot-dist" }, preview: { port: PORT, strictPort: true }, logLevel: "error" });
});
test.afterAll(async () => server?.close());

test("before/after shell screenshot", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 600 });
  await page.goto(`http://localhost:${PORT}/readme.html`);
  await page.waitForFunction(() => (window as any).readmeReady === true);
  await page.waitForTimeout(800);
  await page.locator("#pane-before").screenshot({ path: "docs/before.png" });
  await page.locator("#pane-after").screenshot({ path: "docs/after.png" });
});

test("selection screenshot", async ({ page }) => {
  await page.goto(`http://localhost:${PORT}/interact.html`);
  await page.waitForFunction(() => !!(window as any).term);
  await page.evaluate(() => new Promise<void>((d) => (window as any).term.write("abc سلام دنیا xyz\r\nفایل src/app.ts ذخیره شد", () => d())));
  await page.evaluate(() => (window as any).term.select(4, 0, 4));
  await page.waitForTimeout(500);
  await page.locator("#t").screenshot({ path: "docs/selection.png" });
});
