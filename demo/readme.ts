import "@xterm/xterm/css/xterm.css";
import { Terminal } from "@xterm/xterm";
import { WebglAddon } from "@xterm/addon-webgl";
import { BidiAddon } from "../src/index.js";

// A short shell session with Persian, Arabic and Hebrew output, as plain
// programs print it (logical order). Used for the README screenshot.
const G = "\x1b[32m";
const B = "\x1b[34m";
const Y = "\x1b[33m";
const D = "\x1b[2m";
const R = "\x1b[0m";
const prompt = `${G}amin@box${R}:${B}~/notes${R}$ `;

const SESSION = [
  `${prompt}cat todo.txt`,
  "۱. فایل config/app.json را به‌روز کن",
  "۲. نسخه‌ی 2.1.0 را منتشر کن (تا جمعه)",
  "۳. لاگ‌های /var/log/app را بررسی کن",
  `${prompt}git log --oneline -3`,
  `${Y}a3f9c21${R} رفع باگ صفحه‌ی ورود در Safari`,
  `${Y}7be04d8${R} اضافه کردن تست برای src/auth.ts`,
  `${Y}19c5e73${R} README: راهنمای نصب`,
  `${prompt}echo "مرحبا بالعالم — שלום עולם"`,
  "مرحبا بالعالم — שלום עולם",
  `${prompt}ls`,
  `${B}پروژه‌ها${R}  ${B}عکس‌ها${R}  todo.txt  ${D}یادداشت.md${R}`,
  `${prompt}`,
];

function mount(id: string, withAddon: boolean): void {
  const term = new Terminal({
    cols: 52,
    rows: SESSION.length,
    fontSize: 15,
    cursorBlink: false,
    allowProposedApi: true,
    theme: { background: "#161b22" },
  });
  term.open(document.getElementById(id)!);
  // ?renderer=dom shows the same session in the DOM renderer.
  if (new URLSearchParams(location.search).get("renderer") !== "dom") term.loadAddon(new WebglAddon());
  if (withAddon) term.loadAddon(new BidiAddon());
  term.write(SESSION.join("\r\n"));
}

mount("before", false);
mount("after", true);
(window as unknown as { readmeReady: boolean }).readmeReady = true;
