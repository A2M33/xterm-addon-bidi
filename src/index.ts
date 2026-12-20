import type { IDisposable, ITerminalAddon, Terminal } from "@xterm/xterm";
import type { BaseDirection } from "./reorder.js";
import { hookRenderer, type InternalHook, type ReorderMode } from "./internal.js";
import { hookRowLayout } from "./layout.js";
export type { ReorderMode } from "./internal.js";

export { reorderLine, needsBidi } from "./reorder.js";
export type { BaseDirection, ReorderResult } from "./reorder.js";

export interface BidiAddonOptions {
  /** Paragraph direction for each line. "auto" follows the first strong character. */
  direction?: BaseDirection;
  /**
   * When to reorder RTL text into visual order. Letters are joined in every mode.
   * - "auto" (default): reorder in the normal screen; in the alternate screen used
   *   by full-screen programs (Claude Code, editors), assume the program already
   *   wrote visual order and only join letters.
   * - "always": always reorder. "never": never reorder, only join letters.
   *
   * A program can override this with BDSM: `CSI 8 h` (it lays out RTL text
   * itself, so only join letters) or `CSI 8 l` (the terminal reorders).
   */
  reorder?: ReorderMode;
}

/**
 * RTL/BiDi rendering for xterm.js: visual reordering (UAX #9), Arabic-script
 * joining and mirrored brackets, with the logical buffer left untouched.
 *
 * Works with the WebGL renderer (`@xterm/addon-webgl`) and the built-in DOM
 * renderer. The addon can be loaded before or after the WebGL addon: it
 * attaches on the first render and re-attaches if the renderer is replaced.
 *
 * On an xterm.js with the proposed row layout API
 * (`Terminal.registerRowLayoutProvider`) and `allowProposedApi: true`, the
 * addon uses that API instead of xterm.js internals.
 */
export class BidiAddon implements ITerminalAddon {
  readonly options: Required<BidiAddonOptions>;
  private terminal: Terminal | undefined;
  private hook: InternalHook | null = null;
  private hookedRenderer: unknown;
  /** True when the addon uses the public row layout API rather than renderer hooks. */
  private publicApi = false;
  private onRender: IDisposable | undefined;
  private parserHooks: IDisposable[] = [];
  /**
   * BiDi mode a program asked for with BDSM (ECMA-48 mode 8): "explicit"
   * (CSI 8 h) means the program lays out RTL text itself, "implicit" (CSI 8 l)
   * asks the terminal to do it. Undefined until a program sends either.
   */
  private bdsm: "implicit" | "explicit" | undefined;

  constructor(options: BidiAddonOptions = {}) {
    this.options = { direction: options.direction ?? "auto", reorder: options.reorder ?? "auto" };
  }

  /** True while the addon is drawing RTL text (the renderer was found and hooked). */
  get isActive(): boolean {
    return this.hook !== null;
  }

  /** True when the addon draws through xterm.js's row layout API, false when it hooks the renderer. */
  get usesRowLayoutApi(): boolean {
    return this.hook !== null && this.publicApi;
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    // BDSM, as in the freedesktop terminal BiDi proposal (terminal-wg.pages.freedesktop.org/bidi).
    // Returning false lets xterm.js run its own handler for any other mode in the same sequence.
    const bdsm = (value: "implicit" | "explicit") => (params: (number | number[])[]) => {
      if (params.some((p) => p === 8)) {
        this.bdsm = value;
        terminal.refresh(0, terminal.rows - 1);
      }
      return false;
    };
    this.parserHooks.push(
      terminal.parser.registerCsiHandler({ final: "h" }, bdsm("explicit")),
      terminal.parser.registerCsiHandler({ final: "l" }, bdsm("implicit"))
    );
    this.tryAttach();
    this.onRender = terminal.onRender(() => this.tryAttach());
  }

  dispose(): void {
    this.onRender?.dispose();
    this.parserHooks.forEach((h) => h.dispose());
    this.parserHooks = [];
    this.hook?.dispose();
    this.hook = null;
    this.terminal = undefined;
  }

  /** The mode in effect: a program's BDSM request wins over the option. */
  private reorderMode(): ReorderMode {
    if (this.bdsm === "explicit") return "never";
    if (this.bdsm === "implicit") return "always";
    return this.options.reorder;
  }

  private tryAttach(): void {
    const terminal = this.terminal;
    if (!terminal) return;
    const renderer = (terminal as any)._core?._renderService?._renderer?.value;
    if (this.hook && (this.publicApi || renderer === this.hookedRenderer)) return;
    const layout = hookRowLayout(terminal, this.options.direction, () => this.reorderMode());
    if (layout) {
      this.hook?.dispose();
      this.hook = layout;
      this.publicApi = true;
      return; // registering a provider refreshes the terminal
    }
    this.hook?.dispose();
    this.publicApi = false;
    try {
      this.hook = hookRenderer(terminal, this.options.direction, () => this.reorderMode());
    } catch {
      this.hook = null; // unsupported xterm.js internals: leave the terminal as it is
    }
    this.hookedRenderer = renderer;
    if (this.hook) terminal.refresh(0, terminal.rows - 1);
  }
}
