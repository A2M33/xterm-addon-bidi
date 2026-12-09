import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { rtlRuns } from "../src/joiner.js";
import { SAMPLES } from "./samples.js";

function mount(id: string, withJoiner: boolean): void {
  const term = new Terminal({ cols: 56, rows: 10, fontSize: 16, allowProposedApi: true });
  term.open(document.getElementById(id)!);
  term.loadAddon(new WebglAddon());
  if (withJoiner) term.registerCharacterJoiner(rtlRuns);
  for (const line of SAMPLES) term.writeln(line);
}

mount("before", false);
mount("after", true);
(window as unknown as { spikeReady: boolean }).spikeReady = true;
