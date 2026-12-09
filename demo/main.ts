import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { BidiAddon } from "../src/index.js";

export const SAMPLES = [
  "سلام دنیا",
  "فایل src/app.ts ذخیره شد",
  "نسخه‌ی 2.1.0 نصب شد (۱۲ ثانیه)",
  "שלום עולם",
  "لا إله — Arabic lam-alef",
  "\x1b[32mسبز\x1b[0m and \x1b[31mred\x1b[0m",
  "日本語 و فارسی",
];

function mount(id: string, withAddon: boolean): void {
  const term = new Terminal({ cols: 60, rows: 12 });
  if (withAddon) term.loadAddon(new BidiAddon());
  term.open(document.getElementById(id)!);
  for (const line of SAMPLES) term.writeln(line);
}

mount("before", false);
mount("after", true);
