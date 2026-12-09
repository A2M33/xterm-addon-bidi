import { test } from "@playwright/test";
import { build, preview } from "vite";
test("selection screenshot for docs", async ({ page }) => {
  test.setTimeout(120_000);
  await build({ root: "demo", logLevel: "error", build: { outDir: "../test-results/shot-dist", emptyOutDir: true, rollupOptions: { input: ["demo/interact.html"] } } });
  const server = await preview({ root: "demo", build: { outDir: "../test-results/shot-dist" }, preview: { port: 5175, strictPort: true }, logLevel: "error" });
  await page.goto("http://localhost:5175/interact.html");
  await page.waitForFunction(() => !!(window as any).term);
  await page.evaluate(() => new Promise<void>((d) => (window as any).term.write("abc سلام دنیا xyz\r\nفایل src/app.ts ذخیره شد", () => d())));
  await page.evaluate(() => (window as any).term.select(4, 0, 4));
  await page.waitForTimeout(500);
  await page.locator("#t").screenshot({ path: "docs/selection.png" });
  await server.close();
});
