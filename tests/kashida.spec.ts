import { test, expect } from "@playwright/test";
import { joiningPoints, stretchWithKashida } from "../src/kashida.js";

// Fake font: every character is 1 unit wide.
const measure = (t: string) => t.length;

test("no joining points in Hebrew or after right-joining letters", () => {
  expect(joiningPoints("שלום")).toEqual([]);
  expect(joiningPoints("دار")).toEqual([]); // د and ا never connect forward
});

test("joining points between connecting letters", () => {
  expect(joiningPoints("سلام")).toEqual([0]); // س→ل only: ل+ا is a ligature, ا never connects forward
});

test("never splits lam-alef", () => {
  expect(joiningPoints("لا")).toEqual([]);
  expect(stretchWithKashida("إله", 6, measure)).toBe("إلـــه");
});

test("stretches to the target width and never past it", () => {
  const out = stretchWithKashida("سلام", 7, measure);
  expect(out.length).toBe(7);
  expect(out.replace(/ـ/g, "")).toBe("سلام");
});

test("prefers the last joining point of each word", () => {
  expect(stretchWithKashida("سلام", 5, measure)).toBe("سـلام");
  expect(stretchWithKashida("فایل سبز", 10, measure)).toBe("فایـل سبـز");
});

test("leaves text alone when it already fills the cells", () => {
  expect(stretchWithKashida("سلام", 4, measure)).toBe("سلام");
  expect(stretchWithKashida("שלום", 9, measure)).toBe("שלום");
});
