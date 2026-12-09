import { test } from "@playwright/test";
import { existsSync } from "node:fs";
import { build, preview } from "vite";

// Replays a real Claude Code session recorded with .scratch/rec/record.cjs.
// The recording holds local paths, so it is git-ignored; the test skips without it.
test("Claude Code session replay screenshot", async ({ page }) => {
  test.skip(!existsSync("demo/public/claude-session.json"), "no recording");
  test.setTimeout(120_000);
  await build({ root: "demo", logLevel: "error", build: { outDir: "../test-results/replay-dist", emptyOutDir: true, target: "es2022", rollupOptions: { input: ["demo/replay.html"] } } });
  const server = await preview({ root: "demo", build: { outDir: "../test-results/replay-dist" }, preview: { port: 5177, strictPort: true }, logLevel: "error" });
  const logs: string[] = [];
  page.on("pageerror", (e) => logs.push(e.message));
  await page.setViewportSize({ width: 1000, height: 1100 });
  await page.goto("http://localhost:5177/replay.html");
  await page.waitForFunction(() => (window as any).replayReady === true, null, { timeout: 20_000 }).catch(() => logs.push("not ready"));
  await page.waitForTimeout(800);
  await page.screenshot({ path: "test-results/claude-replay.png", fullPage: true });
  await server.close();
  if (logs.length) console.log(logs.join("\n"));
});
