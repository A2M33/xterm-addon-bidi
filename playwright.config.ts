import { defineConfig } from "@playwright/test";

// `npm test` runs correctness tests; `npm run perf` runs the timing test alone,
// because parallel workers make timings too noisy to compare.
const perf = !!process.env.PERF;

export default defineConfig({
  testDir: "tests",
  reporter: "list",
  testMatch: perf ? /perf\.spec\.ts/ : /.*\.spec\.ts/,
  testIgnore: perf ? [] : [/perf\.spec\.ts/],
  workers: perf ? 1 : undefined,
});
