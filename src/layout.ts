/**
 * Public API: the row layout provider proposed for xterm.js
 * (xtermjs/xterm.js#701, `Terminal.registerRowLayoutProvider`). When the
 * terminal has it, the addon hands it the visual order of each row with RTL
 * text instead of patching the renderer, and xterm.js maps the cursor,
 * selection, links and mouse itself.
 *
 * The API is proposed, so it needs `allowProposedApi: true`. Without it, or on
 * an xterm.js that doesn't have it, the addon uses its renderer hooks.
 */
import type { IDisposable, Terminal } from "@xterm/xterm";
import type { BaseDirection } from "./reorder.js";
import { buildView, makeStretch, visualRunToLogical, type BufferLineLike, type CellLike, type InternalHook, type LineView, type ReorderMode } from "./internal.js";

/** The parts of the proposed API the addon uses, so it builds against xterm.js 6.0 typings. */
interface PublicLine {
  readonly length: number;
  getCell(x: number, cell?: CellLike): CellLike | undefined;
  translateToString(trimRight?: boolean, start?: number, end?: number): string;
}
interface RowLayoutJoin {
  start: number;
  end: number;
  text?: string;
}
export interface RowLayout {
  visualToLogical: ArrayLike<number>;
  joins?: RowLayoutJoin[];
}
type RowLayoutProvider = (bufferRow: number, line: PublicLine) => RowLayout | undefined;

/** Right-to-left mark: makes a joined run that starts with a number read right to left. */
const RLM = "‏";

/** Builds the layout of a line's view. Joins carry their text in buffer order, stretched with kashida. */
export function layoutOf(view: LineView, line: BufferLineLike, stretch?: (text: string, cells: number) => string): RowLayout {
  const v2l = view.visualToLogical;
  const joins: RowLayoutJoin[] = view.joins.map(([start, end]) => {
    let text = "";
    for (const l of v2l.slice(start, end).sort((a, b) => a - b)) text += line.translateToString(false, l, l + 1);
    if (view.shapeOnly) text = visualRunToLogical(text);
    return { start, end, text: RLM + (stretch ? stretch(text, end - start) : text) };
  });
  // A mirrored bracket outside the joins is a join of one cell with the mirrored glyph.
  for (const [x, glyph] of view.mirrored) joins.push({ start: x, end: x + 1, text: glyph });
  joins.sort((a, b) => a.start - b.start);
  return { visualToLogical: v2l, joins };
}

/**
 * Registers the row layout provider. Returns null when the terminal doesn't
 * offer it, proposed APIs are off, or the terminal isn't open yet.
 */
export function hookRowLayout(
  terminal: Terminal,
  direction: BaseDirection = "auto",
  reorder: ReorderMode | (() => ReorderMode) = "auto"
): InternalHook | null {
  const register = (terminal as unknown as { registerRowLayoutProvider?: (p: RowLayoutProvider) => IDisposable }).registerRowLayoutProvider;
  if (typeof register !== "function") return null;
  const stretch = makeStretch(terminal, () => (terminal as any).dimensions?.css?.cell?.width);
  // Layouts by view: views are cached by line content, so a row that is drawn again gets the same layout.
  let layouts = new WeakMap<LineView, RowLayout>();
  let layoutsFont = "";
  let probe: CellLike | undefined;

  const provider: RowLayoutProvider = (_row, line) => {
    probe ??= line.getCell(0);
    if (!probe) return undefined;
    const cell = probe;
    const lineLike: BufferLineLike = {
      length: line.length,
      loadCell: (x, c) => line.getCell(x, c) ?? c,
      translateToString: (trimRight, start, end) => line.translateToString(trimRight, start, end),
    };
    const mode = typeof reorder === "function" ? reorder() : reorder;
    // "auto": full-screen programs (alternate screen) lay out RTL text themselves.
    const shapeOnly = mode === "never" || (mode === "auto" && terminal.buffer.active.type === "alternate");
    const view = buildView(lineLike, terminal.cols, cell, direction, shapeOnly);
    if (!view) return undefined;
    const o = terminal.options;
    const font = `${o.fontWeight} ${o.fontSize} ${o.fontFamily} ${(terminal as any).dimensions?.css?.cell?.width}`;
    if (font !== layoutsFont) {
      layouts = new WeakMap();
      layoutsFont = font;
    }
    let layout = layouts.get(view);
    if (!layout) layouts.set(view, (layout = layoutOf(view, lineLike, stretch)));
    return layout;
  };

  let registration: IDisposable;
  try {
    registration = register.call(terminal, provider);
  } catch {
    return null; // proposed API off, or the terminal is not open yet
  }
  return {
    dispose() {
      registration.dispose();
    },
  };
}
