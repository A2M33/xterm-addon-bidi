/**
 * Private API: show cells in visual order only while a renderer draws them.
 * The logical buffer is never changed, so copy, search and serialization keep
 * logical order.
 *
 * How: a view of each line with RTL text, whose loadCell(x) reads the logical
 * cell shown at visual column x, is handed to the renderer (WebGL: while
 * _updateModel runs; DOM: to DomRendererRowFactory.createRow), and RTL runs
 * are joined in visual columns so the browser draws each one shaped.
 *
 * Depends on xterm.js internals (@xterm/xterm 6.0, @xterm/addon-webgl 0.19).
 */
import type { Terminal } from "@xterm/xterm";
import { reorderLine, needsBidi, type BaseDirection } from "./reorder.js";
import { rtlRuns } from "./joiner.js";
import { maskTechnicalTokens } from "./tokens.js";
import { canvasMeasure, stretchWithKashida, type Measure } from "./kashida.js";

export interface CellLike {
  getChars(): string;
  getWidth(): number;
}
export interface BufferLineLike {
  length: number;
  loadCell(x: number, cell: CellLike): CellLike;
  translateToString(trimRight?: boolean, start?: number, end?: number): string;
}

export interface LineView {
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

export function buildView(line: BufferLineLike, cols: number, probe: CellLike, direction: BaseDirection, shapeOnly: boolean): LineView | null {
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

export type ReorderMode = "auto" | "always" | "never";

/**
 * Splits the RTL runs of a view into the ranges to join. A joined range is drawn
 * in the colours of its first cell, and renderers refuse to join a range whose
 * selection state is mixed or that holds the cursor (they then draw every
 * letter unjoined). So split runs at those edges instead, and each part stays
 * joined.
 */
function splitJoins(view: LineView, isSelected: (visualX: number) => boolean, cursorAt: number, style: (visualX: number) => string): [number, number][] {
  const out: [number, number][] = [];
  for (const [s0, e0] of view.joins) {
    let s = s0;
    for (let x = s0 + 1; x <= e0; x++) {
      const edge = x === e0 || isSelected(x) !== isSelected(x - 1) || x === cursorAt || x - 1 === cursorAt || style(x) !== style(x - 1);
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
}

/** Colours of the logical cell shown at a visual column, to split joins where they change. */
function styleAt(line: BufferLineLike, view: LineView, probe: CellLike): (visualX: number) => string {
  return (x) => {
    const { fg, bg } = line.loadCell(view.visualToLogical[x], probe) as CellDataLike;
    return `${fg},${bg}`;
  };
}

/** Shared state of the renderer hooks. */
interface HookContext {
  terminal: Terminal;
  core: any;
  direction: BaseDirection;
  isShapeOnly(): boolean;
  stretch(text: string, cells: number): string;
  /** Set once xterm.js internals turn out to differ: the hooks then pass everything through. */
  broken: boolean;
  disable(error: unknown): void;
}

function makeContext(terminal: Terminal, renderer: any, direction: BaseDirection, reorder: ReorderMode | (() => ReorderMode)): HookContext {
  const core = (terminal as any)._core;
  const context: HookContext = {
    terminal,
    core,
    direction,
    // "auto": full-screen programs (alternate screen) lay out RTL text themselves,
    // so only join letters there; reorder plain output in the normal screen.
    isShapeOnly() {
      const mode = typeof reorder === "function" ? reorder() : reorder;
      return mode === "never" || (mode === "auto" && core.buffers?.active === core.buffers?.alt);
    },
    stretch: makeStretch(terminal, () => renderer.dimensions?.css?.cell?.width),
    broken: false,
    disable(error) {
      // xterm.js internals changed under us: stop reordering, keep the terminal working.
      if (!context.broken) console.warn("xterm-addon-bidi: disabled, xterm.js internals differ from the supported version", error);
      context.broken = true;
    },
  };
  return context;
}

/** Stretches an RTL run with kashida to the width of its cells, in the terminal's font. */
export function makeStretch(terminal: Terminal, cellWidth: () => number | undefined): (text: string, cells: number) => string {
  let measure: Measure | undefined;
  let measureFont = "";
  return (text, cells) => {
    const width = cellWidth();
    if (!width) return text;
    const o = terminal.options;
    const font = `${o.fontWeight ?? "normal"} ${o.fontSize ?? 15}px ${o.fontFamily ?? "monospace"}`;
    if (font !== measureFont) {
      measure = canvasMeasure(font);
      measureFont = font;
    }
    return stretchWithKashida(text, cells * width, measure!);
  };
}

/**
 * Hooks whichever renderer the terminal uses: WebGL (`@xterm/addon-webgl`) or
 * the built-in DOM renderer. Returns null when the internals it needs are not
 * where it expects them.
 */
export function hookRenderer(
  terminal: Terminal,
  direction: BaseDirection = "auto",
  reorder: ReorderMode | (() => ReorderMode) = "auto"
): InternalHook | null {
  const core = (terminal as any)._core;
  const renderer = core?._renderService?._renderer?.value;
  if (!renderer || typeof core.buffer?.lines?.get !== "function") return null;
  const context = makeContext(terminal, renderer, direction, reorder);
  const hook = typeof renderer._updateModel === "function" ? hookWebgl(context, renderer) : hookDom(context, renderer);
  if (!hook) return null;
  const mouse = hookMouse(context, hook.WorkCell);
  return {
    dispose() {
      hook.dispose();
      mouse?.dispose();
    },
  };
}

interface RendererHook extends InternalHook {
  /** Class of the renderer's cells, to read lines with. */
  WorkCell: new () => CellLike;
}

/**
 * WebGL: reorder cells into visual order only while the renderer builds its
 * model. During _updateModel, buffer.lines.get(row) returns a view of the line
 * whose loadCell(x) reads the logical cell shown at visual column x, and the
 * character-joiner service returns RTL runs in visual columns.
 */
function hookWebgl(context: HookContext, renderer: any): RendererHook | null {
  const { terminal, core } = context;
  const joinerService = renderer._characterJoinerService;
  if (!joinerService) return null;
  // A spare cell to read lines with. xterm 6.0 keeps one (_workCell2); 6.1 dropped it,
  // so build a fresh one of the same class as _workCell.
  const WorkCell = renderer._workCell2?.constructor ?? renderer._workCell?.constructor;
  const probe = (typeof WorkCell === "function" ? new WorkCell() : undefined) as CellLike | undefined;
  if (!probe || typeof probe.getChars !== "function") return null;
  const originalUpdate = renderer._updateModel;
  const originalJoins = joinerService.getJoinedCharacters;
  // The renderer draws a joined run with canvas fillText, which lays it out in a
  // left-to-right paragraph: a run that starts with a number ("۱. فایل") would
  // keep the number on the left. A leading RLM makes the run read right to left.
  const rtlStretch = (text: string, cells: number) => "‏" + context.stretch(text, cells);

  renderer._updateModel = function (start: number, end: number) {
    if (context.broken) return originalUpdate.call(this, start, end);
    try {
      return bidiUpdate.call(this, start, end);
    } catch (error) {
      context.disable(error);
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
    const shapeOnly = context.isShapeOnly();
    const views = new Map<number, LineView | null>();
    const viewFor = (row: number): LineView | null => {
      if (!views.has(row)) {
        const line = originalGet.call(lines, row) as BufferLineLike | undefined;
        views.set(row, line ? buildView(line, core.cols, probe, context.direction, shapeOnly) : null);
      }
      return views.get(row)!;
    };

    lines.get = (row: number) => {
      const line = originalGet.call(lines, row);
      const view = line && viewFor(row);
      return view ? makeVisualLine(line, view, rtlStretch) : line;
    };
    joinerService.getJoinedCharacters = (row: number) => {
      const view = viewFor(row);
      if (!view) return originalJoins.call(joinerService, row);
      const isSel = (x: number) =>
        selection && originalIsSelected ? !!originalIsSelected.call(selection, terminal, view.visualToLogical[x], row) : false;
      const cursorAt = row === cursorRow && cursorView ? cursorView.logicalToVisual[realActive.cursorX] : -1;
      return splitJoins(view, isSel, cursorAt, styleAt(originalGet.call(lines, row), view, probe));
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

  const links = hookLinkLayer(context, renderer, WorkCell);
  return {
    WorkCell,
    dispose() {
      renderer._updateModel = originalUpdate;
      links?.dispose();
    },
  };
}

/** WebGL draws the underline of a hovered link on its own canvas, in logical columns: move it to the visual ones. */
function hookLinkLayer(context: HookContext, renderer: any, WorkCell: new () => CellLike): InternalHook | null {
  const { core } = context;
  const layer = renderer._renderLayers?.find?.((l: any) => l?._canvas?.classList?.contains("xterm-link-layer"));
  const originalFill = layer?._fillBottomLineAtCells;
  const originalClear = layer?._clearCells;
  if (typeof originalFill !== "function" || typeof originalClear !== "function") return null;
  const linkProbe = new WorkCell();
  layer._fillBottomLineAtCells = function (x: number, y: number, width = 1) {
    const line = context.broken ? undefined : (core.buffer.lines.get(y + core.buffer.ydisp) as BufferLineLike | undefined);
    const view = line && buildView(line, core.cols, linkProbe, context.direction, context.isShapeOnly());
    if (!view) return originalFill.call(this, x, y, width);
    let runStart = -1;
    for (let v = 0; v <= view.visualToLogical.length; v++) {
      const l = view.visualToLogical[v];
      const inside = l !== undefined && l >= x && l < x + width;
      if (inside && runStart === -1) runStart = v;
      if (!inside && runStart !== -1) {
        originalFill.call(this, runStart, y, v - runStart);
        runStart = -1;
      }
    }
  };
  // The layer holds one link at a time, so clear whole rows: the text may have changed since the underline was drawn.
  layer._clearCells = function (_x: number, y: number, _width: number, height: number) {
    originalClear.call(this, 0, y, core.cols, height);
  };
  return {
    dispose() {
      delete layer._fillBottomLineAtCells;
      delete layer._clearCells;
      if (layer._fillBottomLineAtCells !== originalFill) layer._fillBottomLineAtCells = originalFill;
      if (layer._clearCells !== originalClear) layer._clearCells = originalClear;
    },
  };
}

/**
 * DOM: wrap DomRendererRowFactory.createRow. A row with RTL text gets the
 * visual view of its line, the cursor column in visual order, and selection
 * lookups mapped back to logical columns. The returned spans are already in
 * visual order, so they get `unicode-bidi: bidi-override` to stop the browser
 * from reordering them again; a joined RTL run is an isolated right-to-left
 * span holding its logical text, with a fixed width so the grid stays aligned.
 */
function hookDom(context: HookContext, renderer: any): RendererHook | null {
  const { core } = context;
  const factory = renderer._rowFactory;
  const joinerService = factory?._characterJoinerService;
  const WorkCell = factory?._workCell?.constructor;
  if (typeof factory?.createRow !== "function" || !joinerService || typeof factory._isCellInSelection !== "function" || typeof WorkCell !== "function") {
    return null;
  }
  const probe = new WorkCell() as CellLike;
  if (typeof probe.getChars !== "function") return null;
  const originalCreateRow = factory.createRow;
  const originalJoins = joinerService.getJoinedCharacters;
  const originalIsSelected = factory._isCellInSelection;
  // xterm 6.1 added a blinkOn argument after cursorBlink.
  const shift = originalCreateRow.length >= 12 ? 1 : 0;
  const CELL_WIDTH = 7 + shift;
  const LINK_START = 9 + shift;
  const LINK_END = 10 + shift;

  const viewOf = (line: BufferLineLike | undefined) => (line && !context.broken ? buildView(line, core.cols, probe, context.direction, context.isShapeOnly()) : null);

  factory.createRow = function (this: any, ...args: any[]) {
    const view = viewOf(args[0]);
    if (!view) return originalCreateRow.apply(this, args);
    try {
      return createBidiRow.call(this, view, args);
    } catch (error) {
      context.disable(error);
      return originalCreateRow.apply(this, args);
    }
  };

  const createBidiRow = function (this: any, view: LineView, args: any[]): HTMLSpanElement[] {
    const line = args[0] as BufferLineLike;
    const row = args[1] as number;
    const isCursorRow = args[2] as boolean;
    const cellWidth = args[CELL_WIDTH] as number;
    const v2l = view.visualToLogical;
    const isSel = (x: number) => !!originalIsSelected.call(this, v2l[x] ?? x, row);
    const cursorAt = isCursorRow ? view.logicalToVisual[args[5]] ?? args[5] : -1;
    const joins = splitJoins(view, isSel, cursorAt, styleAt(line, view, probe));

    // Note the visual column where each span starts: the factory creates a span right
    // after loading the cell it starts with.
    const visualLine = makeVisualLine(line, view, context.stretch);
    const load = visualLine.loadCell;
    let currentX = 0;
    let endX = 0;
    visualLine.loadCell = (x, cell) => {
      const loaded = load(x, cell);
      const width = loaded.getWidth();
      if (width > 0) {
        currentX = x;
        endX = x + width;
      }
      return loaded;
    };
    const starts: number[] = [];
    const doc = this._document as Document;
    const recordingDoc = new Proxy(doc, {
      get(target, key) {
        if (key === "createElement") {
          return (tag: string) => {
            starts.push(currentX);
            return target.createElement(tag);
          };
        }
        const value = (target as any)[key];
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    const mapped = args.slice();
    mapped[0] = visualLine;
    if (isCursorRow) mapped[5] = cursorAt;
    // A hovered link is a logical range; technical tokens stay in one left-to-right piece,
    // so it covers one visual range too.
    if (args[LINK_START] !== -1 && args[LINK_END] !== -1) {
      let first = Infinity;
      let last = -1;
      for (let l = args[LINK_START]; l <= args[LINK_END]; l++) {
        const v = view.logicalToVisual[l] ?? l;
        first = Math.min(first, v);
        last = Math.max(last, v);
      }
      mapped[LINK_START] = first;
      mapped[LINK_END] = last;
    }

    joinerService.getJoinedCharacters = (r: number) => (r === row ? joins.map(([s, e]) => [s, e]) : originalJoins.call(joinerService, r));
    this._isCellInSelection = (x: number, y: number) => (y === row ? isSel(x) : originalIsSelected.call(this, x, y));
    this._document = recordingDoc;
    let spans: HTMLSpanElement[];
    try {
      spans = originalCreateRow.apply(this, mapped);
    } finally {
      this._document = doc;
      joinerService.getJoinedCharacters = originalJoins;
      delete this._isCellInSelection;
      if (this._isCellInSelection !== originalIsSelected) this._isCellInSelection = originalIsSelected;
    }
    if (starts.length !== spans.length) throw new Error("unexpected DOM row layout");

    const joinEnd = new Map(joins);
    spans.forEach((span, i) => {
      const start = starts[i];
      const end = starts[i + 1] ?? Math.max(endX, joinEnd.get(start) ?? 0);
      // Chrome adds no letter spacing to Arabic-script letters, so a letter would not fill
      // its cell: give every span the exact width of its cells.
      span.style.display = "inline-block";
      span.style.width = `${(end - start) * cellWidth}px`;
      if (joinEnd.get(start) === end) {
        // A joined run holds logical text: the browser lays it out right to left.
        span.style.unicodeBidi = "isolate";
        span.style.direction = "rtl";
        // Letter spacing would be added after each letter of the run and break the joins.
        span.style.letterSpacing = "";
      } else {
        // Cells already in visual order: the browser must not reorder them again.
        span.style.unicodeBidi = "bidi-override";
      }
    });
    return spans;
  };

  // The selection layer draws rectangles over logical columns; on a row with RTL
  // text the selected cells can sit in several visual ranges.
  const originalSelectionElement = renderer._createSelectionElement;
  if (typeof originalSelectionElement === "function") {
    renderer._createSelectionElement = function (this: any, row: number, colStart: number, colEnd: number, rowCount = 1) {
      if (context.broken) return originalSelectionElement.call(this, row, colStart, colEnd, rowCount);
      try {
        const fragment = this._document.createDocumentFragment() as DocumentFragment;
        let blockStart = row;
        for (let y = row; y < row + rowCount; y++) {
          const view = viewOf(core.buffer.lines.get(y + core.buffer.ydisp));
          if (!view) continue;
          if (blockStart < y) fragment.appendChild(originalSelectionElement.call(this, blockStart, colStart, colEnd, y - blockStart));
          let runStart = -1;
          for (let v = 0; v <= view.visualToLogical.length; v++) {
            const l = view.visualToLogical[v];
            const inside = l !== undefined && l >= colStart && l < colEnd;
            if (inside && runStart === -1) runStart = v;
            if (!inside && runStart !== -1) {
              fragment.appendChild(originalSelectionElement.call(this, y, runStart, v, 1));
              runStart = -1;
            }
          }
          blockStart = y + 1;
        }
        if (blockStart === row) return originalSelectionElement.call(this, row, colStart, colEnd, rowCount);
        if (blockStart < row + rowCount) fragment.appendChild(originalSelectionElement.call(this, blockStart, colStart, colEnd, row + rowCount - blockStart));
        return fragment;
      } catch (error) {
        context.disable(error);
        return originalSelectionElement.call(this, row, colStart, colEnd, rowCount);
      }
    };
  }

  return {
    WorkCell,
    dispose() {
      delete factory.createRow;
      if (factory.createRow !== originalCreateRow) factory.createRow = originalCreateRow;
      if (typeof originalSelectionElement === "function") {
        delete renderer._createSelectionElement;
        if (renderer._createSelectionElement !== originalSelectionElement) renderer._createSelectionElement = originalSelectionElement;
      }
    },
  };
}

/** Mouse: a click lands on a visual column; selection and links want the logical one. */
function hookMouse(context: HookContext, WorkCell: new () => CellLike): InternalHook | null {
  const { core } = context;
  // xterm 6.0 keeps getCoords on _mouseService; 6.1 moved it to _mouseCoordsService.
  const mouseService = [core._mouseCoordsService, core._mouseService].find((s) => typeof s?.getCoords === "function");
  const originalGetCoords = mouseService?.getCoords;
  if (!mouseService || !originalGetCoords) return null;
  const mouseProbe = new WorkCell();
  mouseService.getCoords = function (...args: unknown[]) {
    const coords = originalGetCoords.apply(this, args) as [number, number] | undefined;
    if (!coords || context.broken) return coords;
    const row = coords[1] - 1 + core.buffer.ydisp;
    const line = core.buffer.lines.get(row) as BufferLineLike | undefined;
    const view = line && buildView(line, core.cols, mouseProbe, context.direction, context.isShapeOnly());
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
  return {
    dispose() {
      delete mouseService.getCoords;
      if (mouseService.getCoords !== originalGetCoords) mouseService.getCoords = originalGetCoords;
    },
  };
}
