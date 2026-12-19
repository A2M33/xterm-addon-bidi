import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon, type BaseDirection } from "../src/index.js";

import { SAMPLES } from "./samples.js";

// Public playground (GitHub Pages): the same text goes to a plain terminal and
// to one with the addon. "\x1b" typed in the text box becomes a real ESC.

const PRESETS: Record<string, string[]> = {
  "Mixed samples": SAMPLES.map(escapeForBox),
  "Shell session": [
    "\\x1b[32mamin@box\\x1b[0m:\\x1b[34m~/notes\\x1b[0m$ cat todo.txt",
    "۱. فایل config/app.json را به‌روز کن",
    "۲. نسخه‌ی 2.1.0 را منتشر کن (تا جمعه)",
    "۳. لاگ‌های /var/log/app را بررسی کن",
    "\\x1b[32mamin@box\\x1b[0m:\\x1b[34m~/notes\\x1b[0m$ git log --oneline -2",
    "\\x1b[33ma3f9c21\\x1b[0m رفع باگ صفحه‌ی ورود در Safari",
    "\\x1b[33m7be04d8\\x1b[0m اضافه کردن تست برای src/auth.ts",
  ],
  "AI assistant reply": [
    "● فایل src/index.ts را بررسی کردم.",
    "  خط 42 گزینه‌ی --verbose را نادیده می‌گیرد.",
    "  برای تست: npm run test:watch",
    "● تغییر را اعمال کنم؟ (بله/خیر)",
  ],
  Arabic: [
    "مرحبا بالعالم",
    "لا إله إلا الله — lam-alef ligature",
    "تم حفظ الملف في /home/user/report.pdf",
    "الإصدار 3.2.1 متوفر الآن",
  ],
  Hebrew: [
    "שלום עולם",
    "הקובץ README.md עודכן בהצלחה",
    "גרסה 1.4.0 (בטא) זמינה להורדה",
  ],
};

const COLS = 56;
const ROWS = 12;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = $<HTMLTextAreaElement>("input");
const renderer = $<HTMLSelectElement>("renderer");
const direction = $<HTMLSelectElement>("direction");
const preset = $<HTMLSelectElement>("preset");
const reset = $<HTMLButtonElement>("reset");

for (const name of Object.keys(PRESETS)) preset.add(new Option(name, name));

let terms: Terminal[] = [];

function escapeForBox(line: string): string {
  return line.replace(/\x1b/g, "\\x1b");
}

function toBytes(text: string): string {
  return text.replace(/\\x1b|\\e|\\033/g, "\x1b").replace(/\r?\n/g, "\r\n");
}

function mount(id: string, withAddon: boolean): Terminal {
  const host = $(id);
  host.replaceChildren();
  const term = new Terminal({
    cols: COLS,
    rows: ROWS,
    fontSize: 15,
    cursorBlink: false,
    allowProposedApi: true,
    theme: { background: "#161b22" },
  });
  term.open(host);
  if (renderer.value === "webgl") {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
    } catch {
      // No WebGL in this browser: xterm.js keeps the DOM renderer.
      renderer.value = "dom";
    }
  }
  if (withAddon) term.loadAddon(new BidiAddon({ direction: direction.value as BaseDirection }));
  return term;
}

function rebuild(): void {
  for (const t of terms) t.dispose();
  terms = [mount("before", false), mount("after", true)];
  write();
}

function write(): void {
  const bytes = toBytes(input.value);
  for (const t of terms) {
    t.reset();
    t.write(bytes);
  }
}

function loadPreset(): void {
  input.value = PRESETS[preset.value].join("\n");
  write();
}

input.addEventListener("input", write);
renderer.addEventListener("change", rebuild);
direction.addEventListener("change", rebuild);
preset.addEventListener("change", loadPreset);
reset.addEventListener("click", loadPreset);

input.value = PRESETS[preset.value].join("\n");
rebuild();
(window as unknown as { demoReady: boolean }).demoReady = true;
