/**
 * A joined Arabic-script run is drawn as one glyph at its natural width, which
 * is usually narrower than the cells it owns. Kashida (U+0640 TATWEEL) is the
 * script's own way to stretch a word: insert it between letters that connect,
 * until the run fills its cells. Runs with no joining point (Hebrew, digits) are
 * returned unchanged.
 */
const TATWEEL = "ـ";

/** Letters that connect only to the previous letter, never to the next. */
const RIGHT_JOINING = new Set("اآأإٱدذرزژڈڑوؤۆۇۈۋةۀەء");

/** Alef forms that make a mandatory ligature with a preceding lam (لا). */
const ALEF = new Set("اآأإٱ");

function isArabicLetter(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 0x0620 && c <= 0x064a) || (c >= 0x066e && c <= 0x06d3) || (c >= 0x06fa && c <= 0x06fc);
}

/** Indices i where a kashida may go between text[i] and text[i + 1]. */
export function joiningPoints(text: string): number[] {
  const points: number[] = [];
  for (let i = 0; i < text.length - 1; i++) {
    const a = text[i];
    const b = text[i + 1];
    if (a === "ل" && ALEF.has(b)) continue; // never split the lam-alef ligature
    if (isArabicLetter(a) && !RIGHT_JOINING.has(a) && a !== TATWEEL && isArabicLetter(b)) points.push(i);
  }
  return points;
}

export type Measure = (text: string) => number;

/**
 * Inserts kashidas so that measure(result) gets as close as possible to
 * targetWidth without exceeding it. Prefers the last joining point of each
 * word, then spreads the rest evenly.
 */
export function stretchWithKashida(text: string, targetWidth: number, measure: Measure): string {
  const points = joiningPoints(text);
  if (points.length === 0) return text;
  const tatweel = measure(TATWEEL);
  if (tatweel <= 0) return text;
  let count = Math.floor((targetWidth - measure(text)) / tatweel);
  if (count <= 0) return text;

  // Last joining point of each word first: that is where a calligrapher stretches.
  const lastOfWord = points.filter((p, k) => k === points.length - 1 || /\s/.test(text.slice(p + 1, points[k + 1] + 1)));
  const order = [...lastOfWord, ...points.filter((p) => !lastOfWord.includes(p))];
  const extra = new Map<number, number>();
  for (let k = 0; count > 0; k = (k + 1) % order.length, count--) {
    extra.set(order[k], (extra.get(order[k]) ?? 0) + 1);
  }

  let out = "";
  for (let i = 0; i < text.length; i++) {
    out += text[i];
    const n = extra.get(i);
    if (n) out += TATWEEL.repeat(n);
  }
  // Rounding in measure() can overshoot by a hair; drop kashidas until it fits.
  while (measure(out) > targetWidth && out.includes(TATWEEL)) {
    const at = out.lastIndexOf(TATWEEL);
    out = out.slice(0, at) + out.slice(at + 1);
  }
  return out;
}

/** A measure function that uses the terminal's own font. */
export function canvasMeasure(font: string): Measure {
  const ctx = new OffscreenCanvas(1, 1).getContext("2d")!;
  ctx.font = font;
  const cache = new Map<string, number>();
  return (text) => {
    let w = cache.get(text);
    if (w === undefined) {
      w = ctx.measureText(text).width;
      if (cache.size > 2000) cache.clear();
      cache.set(text, w);
    }
    return w;
  };
}
