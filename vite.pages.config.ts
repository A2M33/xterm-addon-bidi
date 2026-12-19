import { defineConfig } from "vite";

// Static build of demo/index.html for GitHub Pages. publicDir is off so the
// local-only demo/public files (a recorded session) never reach the site.
export default defineConfig({
  root: "demo",
  base: "./",
  publicDir: false,
  build: { outDir: "../site", emptyOutDir: true },
});
