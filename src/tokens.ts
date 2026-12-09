/**
 * Technical tokens (paths, URLs, flags, versions, emails) are made of neutral
 * characters such as / . : - that take their direction from the surrounding
 * text. Inside a Persian sentence the BiDi algorithm then moves their
 * separators: "/var/log/app" is shown as "var/log/app/". Treating each token
 * as one strong left-to-right unit keeps it intact.
 *
 * The first six patterns are ported from ClaudeCodePersianPort
 * (https://github.com/229amini/ClaudeCodePersianPort, MIT, static-terminal/js/bidi.js,
 * TECHNICAL). The POSIX and relative path patterns are added here for shell output.
 */
const TECHNICAL = new RegExp(
  [
    "[A-Za-z]:\\\\[^\\s\u060C\u061B\u061F\"'`]+", // C:\Users\...
    "\\\\\\\\[^\\s\"'`]+", // \\server\share
    "https?://[^\\s\"'`]+", // URLs
    "\\B--[A-Za-z][\\w-]*", // --flags
    "\\bv?\\d+\\.\\d+(?:\\.\\d+)+\\b", // 2.1.221
    "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\\.[A-Za-z]{2,}", // someone@example.com
    "(?:~|\\.{1,2})?/[A-Za-z0-9._~@%+=:,/-]*[A-Za-z0-9_~/]", // /var/log/app, ~/notes, ./run.sh
    "\\b[A-Za-z0-9._-]+(?:/[A-Za-z0-9._-]+)+", // src/app.ts
  ].join("|"),
  "g"
);

/** Placeholder with strong left-to-right class (Bidi_Class L). */
const STRONG_LTR = "A";

/**
 * Returns `text` with every character of every technical token replaced by a
 * strong LTR placeholder. Length and indices are unchanged.
 */
export function maskTechnicalTokens(text: string): string {
  return text.replace(TECHNICAL, (m) => STRONG_LTR.repeat(m.length));
}
