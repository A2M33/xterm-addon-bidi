import { test } from "@playwright/test";
import { build, preview, type PreviewServer } from "vite";

let server: PreviewServer;
const PORT = 5174;

test.use({ launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });

test.beforeAll(async () => {
  test.setTimeout(180_000);
  await build({
    root: "demo",
    logLevel: "error",
    build: { outDir: "../test-results/demo-dist", emptyOutDir: true, rollupOptions: { input: ["demo/index.html", "demo/spike.html"] } },
  });
  server = await preview({ root: "demo", build: { outDir: "../test-results/demo-dist" }, preview: { port: PORT, strictPort: true }, logLevel: "error" });
});

test.afterAll(async () => {
  await server?.close();
});

test("spike A screenshot", async ({ page }) => {
  const logs: string[] = [];
  page.on("console", (m) => logs.push(`[${m.type()}] ${m.text()}`));
  page.on("pageerror", (e) => logs.push(`[pageerror] ${e.message}`));
  await page.goto(`http://localhost:${PORT}/spike.html`);
  await page
    .waitForFunction(() => (window as unknown as { spikeReady?: boolean }).spikeReady === true, null, { timeout: 15_000 })
    .catch(() => logs.push("[test] spikeReady never set"));
  await page.waitForTimeout(1000);
  await page.screenshot({ path: "test-results/spike-a.png", fullPage: true });
  console.log(logs.join("\n"));
});
