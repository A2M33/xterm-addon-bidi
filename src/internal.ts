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
import { maskTechnicalTokens } from "./tokens.js";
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
  /**
   * Shape-only view: the program already wrote this line in visual order (as
   * full-screen apps like Claude Code do), so cells stay put and only RTL runs
   * are joined.
   */
  shapeOnly: boolean;
  /** One character per cell, in visual order. */
  visual: string;
  visualToLogical: number[];
  logicalToVisual: number[];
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

/** Views keyed by line content: redraws and scrolling hit the same lines again and again. */
const viewCache = new Map<string, LineView | null>();
const VIEW_CACHE_MAX = 4000;

const LETTER = /[\p{L}\p{M}]/u;

function isRtlCodepoint(cp: number): boolean {
  return (cp >= 0x0590 && cp <= 0x08ff) || (cp >= 0xfb1d && cp <= 0xfdff) || (cp >= 0xfe70 && cp <= 0xfeff);
}

/**
 * Fast path for the common case (no RTL at all): scan the line's packed cell
 * data (BufferLine._data, 3 uint32 per cell, codepoint in the low 21 bits of
 * the first) without allocating. Falls back to a string test if the layout is
 * not what xterm 6.0 uses.
 */
function lineHasRtl(line: BufferLineLike): boolean {
  const data = (line as any)._data as Uint32Array | undefined;
  if (!(data instanceof Uint32Array)) return needsBidi(line.translateToString(true));
  const combined = (line as any)._combined as Record<number, string>;
  for (let i = 0, n = data.length; i < n; i += 3) {
    const content = data[i];
    if (content & 0x200000) {
      if (needsBidi(combined[i / 3] ?? "")) return true;
    } else if (isRtlCodepoint(content & 0x1fffff)) return true;
  }
  return false;
}

function buildView(line: BufferLineLike, cols: number, probe: CellLike, direction: BaseDirection, shapeOnly: boolean): LineView | null {
  if (!lineHasRtl(line)) return null;
  const plain = line.translateToString(true);
  const key = `${shapeOnly ? "s" : direction}|${cols}|${plain}`;
  const cached = viewCache.get(key);
  if (cached !== undefined) return cached;
  const view = computeView(line, cols, probe, direction, shapeOnly);
  if (viewCache.size >= VIEW_CACHE_MAX) viewCache.delete(viewCache.keys().next().value!);
  viewCache.set(key, view);
  return view;
}

function computeView(line: BufferLineLike, cols: number, probe: CellLike, direction: BaseDirection, shapeOnly: boolean): LineView | null {
  const text = cellText(line, cols, probe);
  if (!needsBidi(text)) return null;
  if (shapeOnly) {
    const identity = Array.from({ length: cols }, (_, i) => i);
    return { shapeOnly, visual: text, visualToLogical: identity, logicalToVisual: identity.slice(), joins: rtlRuns(text), mirrored: new Map() };
  }
  // Trailing empty cells are not part of the paragraph: keep lines left-aligned
  // the way terminal programs expect, and reorder only the used part.
  const used = text.replace(/ +$/, "").length;
  // Paths, URLs and flags reorder as single left-to-right units (see tokens.ts).
  const masked = maskTechnicalTokens(text.slice(0, used));
  const reordered = reorderLine(masked, direction);
  const visualToLogical = reordered.visualToLogical;
  // Put the real characters back; keep a mirrored glyph only where the algorithm mirrored one.
  let visual = "";
  for (let x = 0; x < used; x++) {
    const l = visualToLogical[x];
    visual += masked[l] === text[l] ? reordered.visual[x] : text[l];
  }
  for (let x = used; x < cols; x++) visualToLogical.push(x);

  const joins = rtlRuns(visual);
  const inJoin = (x: number) => joins.some(([s, e]) => x >= s && x < e);
  const mirrored = new Map<number, string>();
  for (let x = 0; x < visual.length; x++) {
    const original = text[visualToLogical[x]];
    if (visual[x] !== original && !inJoin(x)) mirrored.set(x, visual[x]);
  }
  const logicalToVisual = new Array<number>(visualToLogical.length);
  visualToLogical.forEach((l, v) => (logicalToVisual[l] = v));
  return { shapeOnly, visual, visualToLogical, logicalToVisual, joins, mirrored };
}

/**
 * The browser shapes and reorders logical text. For a run that is already in
 * visual order, rebuild the logical text it came from: reverse the run, then
 * restore the left-to-right order of the numbers and Latin words inside it.
 */
export function visualRunToLogical(run: string): string {
  const reversed = Array.from(run).reverse().join("");
  return reversed.replace(/[0-9۰-۹٠-٩A-Za-z][0-9۰-۹٠-٩A-Za-z.,:\/_-]*/g, (m) => Array.from(m).reverse().join(""));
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
    if (view.shapeOnly) out = visualRunToLogical(out);
    return stretch ? stretch(out, end - start) : out;
  };
  return visualLine;
}

export interface InternalHook {
  dispose(): void;
}

/** Returns null when the internals it needs are not where it expects them. */
export type ReorderMode = "auto" | "always" | "never";

export function hookWebglRenderer(
  terminal: Terminal,
  direction: BaseDirection = "auto",
  reorder: ReorderMode | (() => ReorderMode) = "auto"
): InternalHook | null {
  const core = (terminal as any)._core;
  const renderer = core?._renderService?._renderer?.value;
  const joinerService = renderer?._characterJoinerService;
  if (!renderer || typeof renderer._updateModel !== "function" || !joinerService) return null;

  // A spare cell to read lines with. xterm 6.0 keeps one (_workCell2); 6.1 dropped it,
  // so build a fresh one of the same class as _workCell.
  const WorkCell = renderer._workCell2?.constructor ?? renderer._workCell?.constructor;
  const probe = (typeof WorkCell === "function" ? new WorkCell() : undefined) as CellLike | undefined;
  if (!probe || typeof probe.getChars !== "function" || typeof core.buffer?.lines?.get !== "function") return null;
  const originalUpdate = renderer._updateModel;
  const originalJoins = joinerService.getJoinedCharacters;

  // "auto": full-screen programs (alternate screen) lay out RTL text themselves,
  // so only join letters there; reorder plain output in the normal screen.
  const isShapeOnly = () => {
    const mode = typeof reorder === "function" ? reorder() : reorder;
    return mode === "never" || (mode === "auto" && core.buffers?.active === core.buffers?.alt);
  };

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

  let broken = false;
  renderer._updateModel = function (start: number, end: number) {
    if (broken) return originalUpdate.call(this, start, end);
    try {
      return bidiUpdate.call(this, start, end);
    } catch (error) {
      // xterm.js internals changed under us: stop reordering, keep the terminal working.
      broken = true;
      console.warn("xterm-addon-bidi: disabled, xterm.js internals differ from the supported version", error);
      return originalUpdate.call(this, start, end);
    }
  };

  const bidiUpdate = function (this: any, start: number, end: number) {
    const lines = core.buffer.lines;
    const originalGet = lines.get;
    // Nothing to do on screens without RTL text: run the original untouched.
    let anyRtl = false;
    for (let y = Math.max(0, start); y <= end && !anyRtl; y++) {
      const line = originalGet.call(lines, y + core.buffer.ydisp) as BufferLineLike | undefined;
      anyRtl = !!line && lineHasRtl(line);
    }
    if (!anyRtl) return originalUpdate.call(this, start, end);
    const shapeOnly = isShapeOnly();
    const views = new Map<number, LineView | null>();
    const viewFor = (row: number): LineView | null => {
      if (!views.has(row)) {
        const line = originalGet.call(lines, row) as BufferLineLike | undefined;
        views.set(row, line ? buildView(line, core.cols, probe, direction, shapeOnly) : null);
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
      if (!view) return originalJoins.call(joinerService, row);
      // The renderer refuses to join a range whose selection state is mixed or that
      // holds the cursor, and then draws every letter unjoined. Split runs at those
      // edges instead, so each part stays joined.
      const isSel = (x: number) =>
        selection && originalIsSelected ? !!originalIsSelected.call(selection, terminal, view.visualToLogical[x], row) : false;
      const cursorAt = row === cursorRow && cursorView ? cursorView.logicalToVisual[realActive.cursorX] : -1;
      // A joined run is drawn in the colours of its first cell, so split it where they change too.
      const line = originalGet.call(lines, row) as BufferLineLike;
      const style = (x: number) => {
        const { fg, bg } = line.loadCell(view.visualToLogical[x], probe) as CellDataLike;
        return `${fg},${bg}`;
      };
      const out: [number, number][] = [];
      for (const [s0, e0] of view.joins) {
        let s = s0;
        for (let x = s0 + 1; x <= e0; x++) {
          const edge = x === e0 || isSel(x) !== isSel(x - 1) || x === cursorAt || x - 1 === cursorAt || style(x) !== style(x - 1);
          if (edge) {
            // Spaces and punctuation at the edge of a part would be drawn on the wrong side of it.
            const split = s !== s0 || x !== e0;
            let a = s;
            let b = x;
            while (split && a < b && !LETTER.test(view.visual[a])) a++;
            while (split && b > a && !LETTER.test(view.visual[b - 1])) b--;
            if (b - a > 1 && !(cursorAt >= a && cursorAt < b)) out.push([a, b]);
            s = x;
          }
        }
      }
      return out;
    };
    // Cursor: the renderer compares the logical cursorX with visual columns.
    const ns = terminal.buffer as any;
    const realActive = ns.active;
    const cursorRow = realActive.baseY + realActive.cursorY;
    const cursorView = viewFor(cursorRow);
    if (cursorView) {
      const mapped = Object.create(realActive);
      const visualX = cursorView.logicalToVisual[realActive.cursorX];
      Object.defineProperty(mapped, "cursorX", { value: visualX ?? realActive.cursorX });
      Object.defineProperty(ns, "active", { value: mapped, configurable: true });
    }

    // Selection is stored in logical columns; ask about the logical cell behind each visual one.
    const selection = this._model?.selection;
    const originalIsSelected = selection?.isCellSelected;
    if (selection && originalIsSelected) {
      selection.isCellSelected = (t: unknown, x: number, row: number) => {
        const view = viewFor(row);
        return originalIsSelected.call(selection, t, view ? view.visualToLogical[x] ?? x : x, row);
      };
    }

    try {
      return originalUpdate.call(this, start, end);
    } finally {
      delete lines.get; // restores the prototype method
      if (lines.get !== originalGet) lines.get = originalGet;
      joinerService.getJoinedCharacters = originalJoins;
      if (cursorView) delete ns.active;
      if (selection && originalIsSelected) delete selection.isCellSelected;
      if (selection && selection.isCellSelected !== originalIsSelected) selection.isCellSelected = originalIsSelected;
    }
  };

  // Mouse: a click lands on a visual column; selection and links want the logical one.
  // xterm 6.0 keeps getCoords on _mouseService; 6.1 moved it to _mouseCoordsService.
  const mouseService = [core._mouseCoordsService, core._mouseService].find((s) => typeof s?.getCoords === "function");
  const originalGetCoords = mouseService?.getCoords;
  const mouseProbe = new WorkCell() as CellLike;
  if (mouseService && originalGetCoords) {
    mouseService.getCoords = function (...args: unknown[]) {
      const coords = originalGetCoords.apply(this, args) as [number, number] | undefined;
      if (!coords || broken) return coords;
      const row = coords[1] - 1 + core.buffer.ydisp;
      const line = core.buffer.lines.get(row) as BufferLineLike | undefined;
      const view = line && buildView(line, core.cols, mouseProbe, direction, isShapeOnly());
      if (!view) return coords;
      const v2l = view.visualToLogical;
      const isSelection = args[4] === true;
      if (!isSelection) return [(v2l[coords[0] - 1] ?? coords[0] - 1) + 1, coords[1]];
      // A selection asks for the edge between two characters: xterm.js rounds to the nearest
      // one, and the edge on the left of a right-to-left cell comes after its character.
      const cell = originalGetCoords.apply(this, [...args.slice(0, 4), false])![0] - 1;
      const logical = v2l[cell];
      if (logical === undefined) return coords;
      const rightHalf = coords[0] - 1 > cell;
      const isRtl = v2l[cell + 1] === logical - 1 || v2l[cell - 1] === logical + 1;
      return [logical + (isRtl !== rightHalf ? 1 : 0) + 1, coords[1]];
    };
  }

  return {
    dispose() {
      renderer._updateModel = originalUpdate;
      if (mouseService && originalGetCoords) delete mouseService.getCoords;
    },
  };
}
