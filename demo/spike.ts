import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { rtlRuns } from "../src/joiner.js";
import { hookWebglRenderer } from "../src/internal.js";
import { SAMPLES } from "./samples.js";

type Mode = "none" | "joiner" | "internal";

function mount(id: string, mode: Mode): void {
  const term = new Terminal({ cols: 40, rows: 10, fontSize: 16, allowProposedApi: true });
  term.open(document.getElementById(id)!);
  term.loadAddon(new WebglAddon());
  if (mode === "joiner") term.registerCharacterJoiner(rtlRuns);
  if (mode === "internal") {
    const hook = hookWebglRenderer(term);
    console.log(`internal hook: ${hook ? "attached" : "NOT FOUND"}`);
  }
  for (const line of SAMPLES) term.writeln(line);
}

mount("none", "none");
mount("joiner", "joiner");
mount("internal", "internal");
(window as unknown as { spikeReady: boolean }).spikeReady = true;
