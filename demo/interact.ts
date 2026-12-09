import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon } from "../src/index.js";

// Test page: exposes the terminal so Playwright can drive it.
const term = new Terminal({ cols: 30, rows: 6, fontSize: 16, allowProposedApi: true });
term.open(document.getElementById("t")!);
term.loadAddon(new WebglAddon());
const addon = new BidiAddon();
term.loadAddon(addon);
Object.assign(window, { term, addon });
