import bidiFactory from "bidi-js";

const bidi = bidiFactory();

/** Strong RTL characters: Hebrew, Arabic, Syriac, Thaana, NKo and the Arabic presentation forms. */
const STRONG_RTL = /[֐-ࣿיִ-﷿ﹰ-﻿]/;

export type BaseDirection = "auto" | "ltr" | "rtl";

export interface ReorderResult {
  /** The line in visual (display) order, with mirrored brackets swapped. */
  visual: string;
  /** visualToLogical[v] is the logical index of the character shown at visual index v. */
  visualToLogical: number[];
  /** logicalToVisual[l] is the visual index of logical character l. */
  logicalToVisual: number[];
}

/** Fast pre-check: lines with no strong RTL character never need reordering. */
export function needsBidi(line: string): boolean {
  return STRONG_RTL.test(line);
}

/**
 * Reorders one terminal line with the Unicode Bidirectional Algorithm (UAX #9).
 * Indices are UTF-16 code units of `line`. Mapping these to terminal cells
 * (wide characters, surrogate pairs, combining marks) is the renderer's job.
 */
export function reorderLine(line: string, direction: BaseDirection = "auto"): ReorderResult {
  const n = line.length;
  const order = Array.from({ length: n }, (_, i) => i);

  if (n > 0 && (direction !== "auto" || needsBidi(line))) {
    const levels = bidi.getEmbeddingLevels(line, direction);
    for (const [start, end] of bidi.getReorderSegments(line, levels)) {
      const flipped = order.slice(start, end + 1).reverse();
      order.splice(start, flipped.length, ...flipped);
    }
    let visual = "";
    for (const logical of order) {
      const ch = line[logical];
      const mirrored = levels.levels[logical] & 1 ? bidi.getMirroredCharacter(ch) : null;
      visual += mirrored ?? ch;
    }
    return { visual, visualToLogical: order, logicalToVisual: invert(order) };
  }

  return { visual: line, visualToLogical: order, logicalToVisual: order.slice() };
}

function invert(order: number[]): number[] {
  const inverse = new Array<number>(order.length);
  order.forEach((logical, visual) => (inverse[logical] = visual));
  return inverse;
}
