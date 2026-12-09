import { test, expect } from "@playwright/test";
import { reorderLine, needsBidi } from "../src/reorder.js";

test("pure LTR lines are left untouched", () => {
  const line = "npm run build -- --watch";
  expect(needsBidi(line)).toBe(false);
  expect(reorderLine(line).visual).toBe(line);
});

test("pure Persian line is reversed for display", () => {
  const r = reorderLine("سلام");
  expect(r.visual).toBe("مالس");
  expect(r.visualToLogical).toEqual([3, 2, 1, 0]);
});

test("English path inside a Persian sentence keeps its own order", () => {
  const r = reorderLine("فایل src/a.ts ذخیره شد");
  expect(r.visual).toContain("src/a.ts");
  // RTL paragraph: the first logical word ends up at the right edge.
  expect(r.visual.endsWith("لیاف")).toBe(true);
});

test("mappings are inverse permutations", () => {
  const r = reorderLine("hello سلام world (۱۲۳)");
  r.visualToLogical.forEach((logical, visual) => {
    expect(r.logicalToVisual[logical]).toBe(visual);
  });
});

test("brackets are mirrored inside RTL runs", () => {
  expect(reorderLine("(سلام)").visual).toBe("(مالس)");
});
