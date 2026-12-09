import type { ITerminalAddon, Terminal } from "@xterm/xterm";
import type { BaseDirection } from "./reorder.js";

export { reorderLine, needsBidi } from "./reorder.js";
export type { BaseDirection, ReorderResult } from "./reorder.js";

export interface BidiAddonOptions {
  /** Paragraph direction for each line. "auto" follows the first strong character. */
  direction?: BaseDirection;
}

/**
 * RTL/BiDi rendering for xterm.js.
 *
 * Skeleton only: the hook into the renderer is decided by the M1 spike
 * (see PLAN.md, risk R1). Until then `activate` stores the terminal and does nothing.
 */
export class BidiAddon implements ITerminalAddon {
  private terminal: Terminal | undefined;
  readonly options: Required<BidiAddonOptions>;

  constructor(options: BidiAddonOptions = {}) {
    this.options = { direction: options.direction ?? "auto" };
  }

  activate(terminal: Terminal): void {
    this.terminal = terminal;
  }

  dispose(): void {
    this.terminal = undefined;
  }
}
