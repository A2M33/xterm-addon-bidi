import type { IDisposable, ITerminalAddon, Terminal } from "@xterm/xterm";
import type { BaseDirection } from "./reorder.js";
import { hookWebglRenderer, type InternalHook, type ReorderMode } from "./internal.js";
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
   */
  reorder?: ReorderMode;
}

/**
 * RTL/BiDi rendering for xterm.js: visual reordering (UAX #9), Arabic-script
 * joining and mirrored brackets, with the logical buffer left untouched.
 *
 * Needs the WebGL renderer (`@xterm/addon-webgl`). The addon can be loaded
 * before or after it: it attaches on the first render where WebGL is active,
 * and re-attaches if the renderer is replaced.
 */
export class BidiAddon implements ITerminalAddon {
  readonly options: Required<BidiAddonOptions>;
  private terminal: Terminal | undefined;
  private hook: InternalHook | null = null;
  private hookedRenderer: unknown;
  private onRender: IDisposable | undefined;

  constructor(options: BidiAddonOptions = {}) {
    this.options = { direction: options.direction ?? "auto", reorder: options.reorder ?? "auto" };
  }

  /** True while the addon is drawing RTL text (WebGL renderer found and hooked). */
  get isActive(): boolean {
    return this.hook !== null;
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
    this.tryAttach();
    this.onRender = terminal.onRender(() => this.tryAttach());
  }

  dispose(): void {
    this.onRender?.dispose();
    this.hook?.dispose();
    this.hook = null;
    this.terminal = undefined;
  }

  private tryAttach(): void {
    const terminal = this.terminal;
    if (!terminal) return;
    const renderer = (terminal as any)._core?._renderService?._renderer?.value;
    if (renderer === this.hookedRenderer && this.hook) return;
    this.hook?.dispose();
    this.hook = hookWebglRenderer(terminal, this.options.direction, this.options.reorder);
    this.hookedRenderer = renderer;
    if (this.hook) terminal.refresh(0, terminal.rows - 1);
  }
}
