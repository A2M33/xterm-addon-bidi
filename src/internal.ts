/**
 * Spike, approach B (private API): reorder cells into visual order only while
 * the WebGL renderer builds its model. The logical buffer is never changed, so
 * copy, search and serialization keep logical order.
 *
 * How: wrap WebglRenderer._updateModel. During the call, buffer.lines.get(row)
 * returns a view of the line whose loadCell(x) reads the logical cell shown at
 * visual column x, and the character-joiner service returns RTL runs in visual
 * columns so each run is drawn as one shaped unit by the browser.
 *
 * Depends on xterm.js internals (@xterm/xterm 6.0, @xterm/addon-webgl 0.19).
 */
import type { Terminal } from "@xterm/xterm";
import { reorderLine, needsBidi, type BaseDirection } from "./reorder.js";
import { rtlRuns } from "./joiner.js";
import { canvasMeasure, stretchWithKashida, type Measure } from "./kashida.js";

interface CellLike {
  getChars(): string;
  getWidth(): number;
}
interface BufferLineLike {
  length: number;
  loadCell(x: number, cell: CellLike): CellLike;
  translateToString(trimRight?: boolean, start?: number, end?: number): string;
}

interface LineView {
  visualToLogical: number[];
  joins: [number, number][];
  /** Visual columns whose character must be drawn mirrored, e.g. "(" shown as ")". */
  mirrored: Map<number, string>;
}

interface CellDataLike extends CellLike {
  fg: number;
  bg: number;
  getCode(): number;
  setFromCharData(value: [number, string, number, number]): void;
}

/** One placeholder character per cell, so string indices equal cell columns. */
function cellText(line: BufferLineLike, cols: number, probe: CellLike): string {
  let text = "";
  for (let x = 0; x < cols; x++) {
    line.loadCell(x, probe);
    const chars = probe.getChars();
    if (chars.length === 0) text += probe.getWidth() === 0 ? "A" : " "; // wide-char tail or empty
    else if (chars.length === 1) text += chars;
    else text += chars.codePointAt(0)! > 0xffff ? "A" : chars[0]; // surrogate or combining: keep base class
  }
  return text;
}

function buildView(line: BufferLineLike, cols: number, probe: CellLike, direction: BaseDirection): LineView | null {
  const text = cellText(line, cols, probe);
  if (!needsBidi(text)) return null;
  // Trailing empty cells are not part of the paragraph: keep lines left-aligned
  // the way terminal programs expect, and reorder only the used part.
  const used = text.replace(/ +$/, "").length;
  const { visual, visualToLogical } = reorderLine(text.slice(0, used), direction);
  for (let x = used; x < cols; x++) visualToLogical.push(x);

  const joins = rtlRuns(visual);
  const inJoin = (x: number) => joins.some(([s, e]) => x >= s && x < e);
  const mirrored = new Map<number, string>();
  for (let x = 0; x < visual.length; x++) {
    const original = text[visualToLogical[x]];
    if (visual[x] !== original && !inJoin(x)) mirrored.set(x, visual[x]);
  }
  return { visualToLogical, joins, mirrored };
}

function makeVisualLine(line: BufferLineLike, view: LineView, stretch?: (text: string, cells: number) => string): BufferLineLike {
  const v2l = view.visualToLogical;
  const visualLine = Object.create(line) as BufferLineLike;
  visualLine.loadCell = (x, cell) => {
    line.loadCell(v2l[x] ?? x, cell);
    const mirror = view.mirrored.get(x);
    if (mirror) {
      // Same attributes, mirrored glyph. Joined runs are mirrored by the browser instead.
      const c = cell as CellDataLike;
      const { fg, bg } = c;
      c.setFromCharData([fg, mirror, c.getWidth(), mirror.charCodeAt(0)]);
      c.bg = bg;
    }
    return cell;
  };
  visualLine.translateToString = (_trim, start = 0, end = v2l.length) => {
    // A joined visual range is one RTL run: hand the browser its logical text.
    const logical = v2l.slice(start, end).sort((a, b) => a - b);
    let out = "";
    for (const l of logical) out += line.translateToString(false, l, l + 1);
    return stretch ? stretch(out, end - start) : out;
  };
  return visualLine;
}

export interface InternalHook {
  dispose(): void;
}

/** Returns null when the internals it needs are not where it expects them. */
export function hookWebglRenderer(terminal: Terminal, direction: BaseDirection = "auto"): InternalHook | null {
  const core = (terminal as any)._core;
  const renderer = core?._renderService?._renderer?.value;
  const joinerService = renderer?._characterJoinerService;
  if (!renderer || typeof renderer._updateModel !== "function" || !joinerService) return null;

  const probe = renderer._workCell2 as CellLike;
  const originalUpdate = renderer._updateModel;
  const originalJoins = joinerService.getJoinedCharacters;

  let measure: Measure | undefined;
  let measureFont = "";
  const stretch = (text: string, cells: number): string => {
    const o = terminal.options;
    const font = `${o.fontWeight ?? "normal"} ${o.fontSize ?? 15}px ${o.fontFamily ?? "monospace"}`;
    if (font !== measureFont) {
      measure = canvasMeasure(font);
      measureFont = font;
    }
    const cellWidth: number | undefined = renderer.dimensions?.css?.cell?.width;
    return cellWidth ? stretchWithKashida(text, cells * cellWidth, measure!) : text;
  };

  renderer._updateModel = function (start: number, end: number) {
    const lines = core.buffer.lines;
    const originalGet = lines.get;
    const views = new Map<number, LineView | null>();
    const viewFor = (row: number): LineView | null => {
      if (!views.has(row)) {
        const line = originalGet.call(lines, row) as BufferLineLike | undefined;
        views.set(row, line ? buildView(line, core.cols, probe, direction) : null);
      }
      return views.get(row)!;
    };

    lines.get = (row: number) => {
      const line = originalGet.call(lines, row);
      const view = line && viewFor(row);
      return view ? makeVisualLine(line, view, stretch) : line;
    };
    joinerService.getJoinedCharacters = (row: number) => {
      const view = viewFor(row);
      return view ? view.joins.map((r) => [r[0], r[1]] as [number, number]) : originalJoins.call(joinerService, row);
    };
    try {
      return originalUpdate.call(this, start, end);
    } finally {
      delete lines.get; // restores the prototype method
      if (lines.get !== originalGet) lines.get = originalGet;
      joinerService.getJoinedCharacters = originalJoins;
    }
  };

  return {
    dispose() {
      renderer._updateModel = originalUpdate;
    },
  };
}
