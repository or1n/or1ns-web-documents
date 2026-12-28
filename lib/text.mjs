// Pure text helpers: words, Dutch and English dates, masking of identity and bank numbers, sentences.
// Document text is data: nothing here ever evaluates it.

const MONTHS = { januari: 1, februari: 2, maart: 3, april: 4, mei: 5, juni: 6, juli: 7, augustus: 8, september: 9, oktober: 10, november: 11, december: 12, january: 1, february: 2, march: 3, may: 5, june: 6, july: 7, august: 8, october: 10 };
const STOP = new Set(("aan als bij dan dat de deze die dit door een en er het hij hoe ik in is je kan maar met na naar niet nog nu of om ons onze ook op over te tot u uit uw van voor wat we wel wij worden wordt zal ze zich zijn zo zou heeft hebben heb was werd dit deze uwe the a an and are as at be by for from has have in is it its of on or that the this to was were will with you your we our not can may").split(" "));

export const fold = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The content words of a text (folded, at least 3 letters, no stop words, no pure numbers). */
export function words(text, max = 20000) {
  const out = [];
  for (const m of fold(text).matchAll(/[a-z][a-z0-9-]{2,30}/g)) {
    if (!STOP.has(m[0])) out.push(m[0]);
    if (out.length >= max) break;
  }
  return out;
}

const two = (n) => String(n).padStart(2, "0");
const valid = (y, m, d) => y >= 1990 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y, m, d) => (valid(y, m, d) ? `${y}-${two(m)}-${two(d)}` : null);

const DATE_RE = /\b(?:(\d{4})-(\d{2})-(\d{2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})|(\d{1,2})\s+([a-z]+)\s+(\d{4}))\b/gi;

/** Every date in a text as { date: "yyyy-mm-dd", at: index }. */
export function datesIn(text) {
  const out = [];
  for (const m of String(text).matchAll(DATE_RE)) {
    const date = m[1] ? iso(+m[1], +m[2], +m[3]) : m[4] ? iso(+m[6], +m[5], +m[4]) : MONTHS[m[8].toLowerCase()] ? iso(+m[9], MONTHS[m[8].toLowerCase()], +m[7]) : null;
    if (date) out.push({ date, at: m.index });
  }
  return out;
}

export function addTo(date, n, unit) {
  const d = new Date(`${date}T00:00:00Z`);
  if (unit === "day") d.setUTCDate(d.getUTCDate() + n);
  else if (unit === "week") d.setUTCDate(d.getUTCDate() + 7 * n);
  else d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}

/** The Dutch 11-test: a 9 digit number that could be a BSN. */
export function isBsn(digits) {
  if (!/^\d{9}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += +digits[i] * (i === 8 ? -1 : 9 - i);
  return sum % 11 === 0 && digits !== "000000000";
}

const IBAN_RE = /\b[A-Z]{2}\d{2}[ ]?[A-Z]{4}[ ]?(?:\d[ ]?){10}\b/g;

/** Hides BSN and IBAN; `extra` are words the owner wants hidden (a name, an address). */
export function redact(text, extra = []) {
  let s = String(text)
    .replace(IBAN_RE, "[IBAN]")
    .replace(/\b\d{9}\b|\b\d{4}[ .]\d{2}[ .]\d{3}\b/g, (m) => (isBsn(m.replace(/\D/g, "")) ? "[BSN]" : m))
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[email]")
    .replace(/(?<![\w-])(?:\+31|0031|0)6[ -]?(?:\d[ -]?){7}\d\b/g, "[phone]");
  for (const word of extra) {
    const w = String(word).trim();
    if (w.length < 2) continue;
    s = s.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[…]");
  }
  return s;
}

/** Sentences and lines worth reading, in order. */
export function sentences(text, max = 400) {
  const out = [];
  for (const block of String(text).split(/\n\s*\n|(?<=[.!?])\s+(?=[A-Z0-9€])/)) {
    const s = block.replace(/\s+/g, " ").trim();
    if (s.length > 25 && s.length < 500) out.push(s);
    if (out.length >= max) break;
  }
  return out;
}
