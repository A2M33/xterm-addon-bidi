import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon } from "../src/index.js";

// Replays a recorded terminal session (JSON: { cols, rows, data }) into two terminals.
const file = new URLSearchParams(location.search).get("file") ?? "claude-session.json";
const session: { cols: number; rows: number; data: string } = await (await fetch(file)).json();

async function mount(id: string, withAddon: boolean): Promise<void> {
  const term = new Terminal({ cols: session.cols, rows: session.rows, fontSize: 13, allowProposedApi: true });
  term.open(document.getElementById(id)!);
  term.loadAddon(new WebglAddon());
  if (withAddon) term.loadAddon(new BidiAddon());
  await new Promise<void>((done) => term.write(session.data, () => done()));
}

await mount("before", false);
await mount("after", true);
(window as unknown as { replayReady: boolean }).replayReady = true;
