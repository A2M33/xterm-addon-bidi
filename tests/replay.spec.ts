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
  // Conversation rows only (12-20): the banner and status line hold local paths.
  for (const id of ["before", "after"]) {
    const box = await page.evaluate((id) => {
      const el = document.querySelector(`#${id} .xterm-screen`)!.getBoundingClientRect();
      return { x: el.left, y: el.top, w: el.width, rowH: el.height / 30 };
    }, id);
    await page.screenshot({
      path: `docs/claude-code-${id}.png`,
      clip: { x: box.x, y: box.y + 11 * box.rowH, width: box.w, height: 9 * box.rowH },
    });
  }
  await server.close();
  if (logs.length) console.log(logs.join("\n"));
});
