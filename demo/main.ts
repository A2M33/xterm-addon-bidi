import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { BidiAddon } from "../src/index.js";

import { SAMPLES } from "./samples.js";

function mount(id: string, withAddon: boolean): void {
  const term = new Terminal({ cols: 60, rows: 12 });
  if (withAddon) term.loadAddon(new BidiAddon());
  term.open(document.getElementById(id)!);
  for (const line of SAMPLES) term.writeln(line);
}

mount("before", false);
mount("after", true);
