import { test, expect } from "@playwright/test";
import { maskTechnicalTokens } from "../src/tokens.js";
import { reorderLine } from "../src/reorder.js";

const visualOf = (line: string) => {
  const masked = maskTechnicalTokens(line);
  const r = reorderLine(masked);
  return r.visualToLogical.map((l) => line[l]).join("");
};

test("POSIX path keeps its leading slash inside a Persian sentence", () => {
  expect(visualOf("لاگ‌های /var/log/app را بررسی کن")).toContain("/var/log/app");
});

test("URL, flag, version and Windows path stay intact", () => {
  for (const token of ["https://example.com/a?b=1", "--watch", "2.1.0", "C:\Users\me\a.txt", "src/app.ts", "~/notes"]) {
    expect(visualOf(`فایل ${token} آماده است`)).toContain(token);
  }
});

test("masking keeps length and leaves prose alone", () => {
  const line = "سلام دنیا";
  expect(maskTechnicalTokens(line)).toBe(line);
  expect(maskTechnicalTokens("برو به /tmp/x").length).toBe("برو به /tmp/x".length);
});
