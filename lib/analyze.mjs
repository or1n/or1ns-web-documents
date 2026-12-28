// Reading one document: extractive summary, dates it asks for something by, reference numbers and fields. Pure.
import { addTo, datesIn, isBsn, redact, sentences, words } from "./text.mjs";

const KEY = /(besluit|beslis|u krijgt|u ontvangt|u moet|bezwaar|beroep|terugbetal|schuld|kwijtschel|uitkering|toeslag|aanslag|netto|bruto|totaal|decision|you must|payment|refund)/i;

/** The few sentences that say most, in the order of the document. */
export function summarize(text, { max = 3, cap = 420 } = {}) {
  const list = sentences(text);
  if (!list.length) return redact(String(text).replace(/\s+/g, " ").trim().slice(0, 200));
  const freq = new Map();
  for (const w of words(text)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const scored = list.map((s, i) => {
    const w = words(s);
    let score = w.reduce((n, x) => n + (freq.get(x) ?? 0), 0) / Math.sqrt(w.length + 4);
    if (KEY.test(s)) score *= 1.8;
    if (/€|EUR/.test(s) || datesIn(s).length) score *= 1.2;
    if (w.length < 5 || /^(geachte|beste|dear|met vriendelijke)/i.test(s)) score = 0;
    return { s, i, score };
  });
  const best = scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, max).sort((a, b) => a.i - b.i);
  return redact(best.map((x) => x.s).join(" ").slice(0, cap));
}

const NUMBERS = { een: 1, "één": 1, twee: 2, drie: 3, vier: 4, vijf: 5, zes: 6, acht: 8, tien: 10, twaalf: 12, veertien: 14 };
const UNIT = { dag: "day", dagen: "day", week: "week", weken: "week", maand: "month", maanden: "month", days: "day", weeks: "week", months: "month" };
const WITHIN = /\bbinnen\s+(\d{1,2}|een|één|twee|drie|vier|vijf|zes|acht|tien|twaalf|veertien)\s+(dagen|dag|weken|week|maanden|maand)\b/i;
const BY = /\b(uiterlijk|vóór|voor|vanaf nu tot|deadline|before|no later than)\b/i;
const kindOf = (s) => (/bezwaar|beroep|objection|appeal/i.test(s) ? "objection" : /betaal|betalen|overmaken|pay/i.test(s) ? "pay" : /stuur|lever|toestuur|send|upload|opsturen|aanleveren/i.test(s) ? "send" : /reageer|reactie|reply|respond/i.test(s) ? "reply" : "other");

/** Things the document asks for by a date: [{ date, kind, text }], soonest first. `base` is the date of the document. */
export function deadlines(text, base = null) {
  const out = [];
  for (const s of sentences(text)) {
    const kind = kindOf(s);
    const within = WITHIN.exec(s);
    let date = null;
    if (BY.test(s)) {
      const at = BY.exec(s).index;
      date = datesIn(s).find((d) => d.at >= at && d.at - at < 60)?.date ?? null;
    }
    if (!date && within && base && kind !== "other") {
      const n = /^\d/.test(within[1]) ? +within[1] : NUMBERS[within[1].toLowerCase()];
      date = addTo(base, n, UNIT[within[2].toLowerCase()]);
    }
    if (!date || (base && date < base)) continue;
    if (!out.some((o) => o.date === date && o.kind === kind)) out.push({ date, kind, text: redact(s).slice(0, 220) });
    if (out.length >= 6) break;
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

const REF = /(ons kenmerk|uw kenmerk|kenmerk|referentienummer|referentie|zaaknummer|dossiernummer|beschikkingsnummer|aanslagnummer|betalingskenmerk|klantnummer|polisnummer|factuurnummer|ordernummer|claimnummer)[ \t]*[:.]?[ \t]+([A-Z0-9][A-Z0-9./ -]{4,30})/gi;

/** Reference numbers the document names (never a BSN): [{ kind, value }]. */
export function references(text) {
  const out = new Map();
  for (const m of String(text).matchAll(REF)) {
    // stop at the next label or at a double space
    const value = m[2].split(/\s{2,}|\s(?=[A-Za-z]{4,})/)[0].replace(/[ .\-/]+$/, "").trim().toUpperCase();
    const digits = value.replace(/\D/g, "");
    if (digits.length < 4 || isBsn(digits) || datesIn(value).length) continue;
    const key = value.replace(/[^A-Z0-9]/g, "");
    if (!out.has(key)) out.set(key, { kind: m[1].toLowerCase(), value });
    if (out.size >= 12) break;
  }
  return [...out.values()];
}

const MONEY = "(?:€|EUR)?[ \\t]*(-?\\d{1,3}(?:\\.\\d{3})*,\\d{2}|-?\\d+,\\d{2})";
const toCents = (s) => Math.round(Number(s.replace(/\./g, "").replace(",", ".")) * 100);
const amountAfter = (text, labels) => {
  for (const label of labels) {
    const m = new RegExp(`${label}[^\\n\\d€-]{0,30}${MONEY}`, "i").exec(text);
    if (m) return toCents(m[1]);
  }
  return null;
};

/** Custom fields per type of document; only what was really found. Money is in cents. */
export function fieldsOf(type, text) {
  const out = {};
  const put = (k, v) => { if (v !== null && v !== undefined && v !== "") out[k] = v; };
  if (type === "payslip" || type === "annual") {
    put("gross", amountAfter(text, ["totaal bruto", "bruto loon", "bruto uitkering", "brutoloon"]));
    put("net", amountAfter(text, ["netto te ontvangen", "netto uitkering", "totaal netto", "netto loon", "netto salaris", "uit te betalen"]));
    put("tax", amountAfter(text, ["loonheffing", "ingehouden loonheffing"]));
    const period = /(\d{2}-\d{2}-\d{4})\s*(?:t\/m|tot en met|-)\s*(\d{2}-\d{2}-\d{4})/.exec(text);
    if (period) put("period", `${period[1]} - ${period[2]}`);
  } else if (type === "receipt") {
    put("total", amountAfter(text, ["totaalbedrag", "totaal te betalen", "te betalen", "totaal incl", "totaal", "total"]));
    const w = /(\d{1,2})\s*(jaar|maanden)\s+garantie/i.exec(text);
    if (w) put("warrantyMonths", +w[1] * (w[2].toLowerCase() === "jaar" ? 12 : 1));
  } else {
    put("amount", amountAfter(text, ["te betalen bedrag", "bedrag van", "totaalbedrag", "u krijgt", "u ontvangt"]));
  }
  return out;
}
