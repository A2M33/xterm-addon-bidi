import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { rtlRuns } from "../src/joiner.js";
import { BidiAddon } from "../src/index.js";
import { SAMPLES } from "./samples.js";

type Mode = "none" | "joiner" | "internal";

function mount(id: string, mode: Mode): void {
  const term = new Terminal({ cols: 40, rows: 10, fontSize: 16, allowProposedApi: true });
  term.open(document.getElementById(id)!);
  term.loadAddon(new WebglAddon());
  if (mode === "joiner") term.registerCharacterJoiner(rtlRuns);
  let addon: BidiAddon | undefined;
  if (mode === "internal") term.loadAddon((addon = new BidiAddon()));
  for (const line of SAMPLES) term.writeln(line);
  if (addon) term.write("", () => console.log(`BidiAddon active: ${addon!.isActive}`));
}

mount("none", "none");
mount("joiner", "joiner");
mount("internal", "internal");
(window as unknown as { spikeReady: boolean }).spikeReady = true;
