import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon } from "../src/index.js";

// Test page: exposes the terminal so Playwright can drive it.
// Query: ?bidi=0 leaves the addon out; ?renderer=dom skips WebGL; ?cols=&rows= set the size.
const params = new URLSearchParams(location.search);
const term = new Terminal({
  cols: Number(params.get("cols") ?? 30),
  rows: Number(params.get("rows") ?? 6),
  fontSize: 16,
  allowProposedApi: true,
});
term.open(document.getElementById("t")!);
if (params.get("renderer") !== "dom") term.loadAddon(new WebglAddon());
const addon = new BidiAddon();
if (params.get("bidi") !== "0") term.loadAddon(addon);
Object.assign(window, { term, addon });
