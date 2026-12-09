/**
 * Spike, approach A (public API): register a character joiner so the WebGL
 * renderer draws each RTL run as one unit. The renderer rasterizes a joined
 * range with canvas fillText, and the browser's text stack then applies the
 * BiDi algorithm and Arabic shaping inside that run.
 *
 * Known limit: this fixes order and shaping *inside* a run, not the order of
 * runs within an RTL paragraph. See wiki/decisions.md (M1).
 */
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
// Characters that may sit inside an RTL run without breaking it.
const RUN_GLUE = /[\s‌‍،؛؟۰-۹٠-٩.,:!?()«»\-]/;

export function rtlRuns(text: string): [number, number][] {
  const runs: [number, number][] = [];
  let i = 0;
  while (i < text.length) {
    if (!RTL_CHAR.test(text[i])) {
      i++;
      continue;
    }
    const start = i;
    let lastRtl = i;
    i++;
    while (i < text.length && (RTL_CHAR.test(text[i]) || RUN_GLUE.test(text[i]))) {
      if (RTL_CHAR.test(text[i])) lastRtl = i;
      i++;
    }
    // Trailing glue (spaces, punctuation) stays outside the run.
    if (lastRtl > start) runs.push([start, lastRtl + 1]);
    i = lastRtl + 1;
  }
  return runs;
}
