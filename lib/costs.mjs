// Fixed costs read from the archive's letters (rent, service costs, premiums, municipal and water levies, energy), as
// suggestions for Finance. Read only, by labels in the text: nothing found is better than a guess. Money is in cents.

import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Database } from "node:sqlite";
import { signedCents } from "../../../shared/js/money.mjs";
import { PROFILE_RE } from "./db.mjs";
import { datesIn, fold } from "./text.mjs";

const MAX_DOCS = 500, MAX_TEXT = 20_000;
const MONEY = "(?:€|eur)?[ \\t]*(\\d{1,3}(?:\\.\\d{3})+|\\d+),(\\d{2}|-)";

// per kind: the words the document must hold, and the labels an amount follows, the most specific first
const RULES = [
  { kind: "rent", about: /huurprijs|nieuwe huur|kale huur|huurverhoging|huurverlaging/, cadence: "month", labels: ["nieuwe totale huurprijs", "totale huurprijs", "te betalen per maand", "nieuwe huurprijs", "nieuwe huur", "huurprijs", "kale huur"] },
  { kind: "service", about: /servicekosten/, cadence: "month", labels: ["nieuwe voorschot servicekosten", "voorschot servicekosten", "nieuwe servicekosten", "servicekosten per maand", "servicekosten"] },
  { kind: "insurance", about: /verzekering|polisblad|\bpolis\b/, cadence: "month", labels: ["premie per maand", "maandpremie", "te betalen premie", "totale premie", "premie per kwartaal", "premie per jaar", "jaarpremie", "uw premie"] },
  { kind: "deductible", about: /zorgverzekering|zorgverzekeraar|zorgpolis|basisverzekering/, cadence: "year", labels: ["totaal eigen risico", "verplicht eigen risico", "uw eigen risico", "eigen risico"] },
  { kind: "levy", about: /gemeentelijke belastingen|aanslagbiljet|waterschapsbelasting|zuiveringsheffing|afvalstoffenheffing/, cadence: "year", labels: ["totaal aanslagbedrag", "totaalbedrag aanslag", "totaal te betalen", "te betalen bedrag", "totaalbedrag"] },
  { kind: "energy", about: /(termijnbedrag|voorschotbedrag)[\s\S]*(stroom|gas\b|energie|warmte)|(stroom|gas\b|energie|warmte)[\s\S]*(termijnbedrag|voorschotbedrag)/, cadence: "month", labels: ["nieuwe termijnbedrag", "nieuw termijnbedrag", "termijnbedrag", "voorschotbedrag"] },
];

const centsOf = (whole, part) => signedCents(`${whole},${part === "-" ? "00" : part}`) ?? 0;

/** The first label with an amount close behind it: { cents, line }. */
function amountAfter(text, labels) {
  for (const label of labels) {
    const m = new RegExp(`${label}[^\\n\\d€]{0,40}${MONEY}[^\\n]{0,30}`).exec(text);
    if (m) return { cents: centsOf(m[1], m[2]), line: m[0] };
  }
  return null;
}

const cadenceIn = (s) => (/per kwartaal/.test(s) ? "quarter" : /per jaar|jaarpremie|jaarlijks/.test(s) ? "year" : /per maand|maandpremie|maandelijks|per 1 maand/.test(s) ? "month" : "");

/** The date it holds from: the one written after "ingang van", "vanaf" or "per", else the document's own. */
function startOf(text, fallback) {
  for (const m of text.matchAll(/ingang(?:sdatum)?(?: van)?:?|vanaf|\bper(?= \d)/g)) {
    const found = datesIn(text.slice(m.index, m.index + 60))[0];
    if (found) return found.date;
  }
  return fallback ?? "";
}

/** The fixed costs one document states. Pure. `doc`: { sha256, title, date, correspondent, type, text } */
export function costsIn(doc) {
  if (["payslip", "annual", "receipt", "research"].includes(doc.type)) return [];
  const text = fold(`${doc.title}\n${String(doc.text).slice(0, MAX_TEXT)}`);
  const out = [];
  for (const rule of RULES) {
    if (!rule.about.test(text)) continue;
    const hit = amountAfter(text, rule.labels);
    if (!hit || hit.cents < 1 || hit.cents > 100_000_000) continue;
    out.push({
      key: `${doc.sha256}:${rule.kind}`, kind: rule.kind, payee: String(doc.correspondent || doc.title).slice(0, 80), cents: hit.cents,
      cadence: cadenceIn(hit.line) || rule.cadence, from: startOf(text, doc.date), title: String(doc.title).slice(0, 200), date: doc.date ?? "",
    });
  }
  return out;
}

/** The archive profile that goes with a Finance profile: the same name, or for "main" the only own archive there is. */
function archiveFile(dir, profile) {
  const root = join(dir, "profiles");
  if (!PROFILE_RE.test(profile) || !existsSync(root)) return null;
  const file = (n) => join(root, n, "documents.db");
  if (existsSync(file(profile))) return file(profile);
  if (profile !== "main") return null;
  const own = readdirSync(root).filter((n) => PROFILE_RE.test(n) && n !== "jane-doe" && existsSync(file(n)));
  return own.length === 1 ? file(own[0]) : null;
}

/** Suggestions from a profile's archive, newest first. An absent archive gives none. */
export function costSuggestions(dir, profile) {
  const file = archiveFile(dir, profile);
  if (!file) return [];
  const db = new Database(file, { readOnly: true });
  try {
    const docs = db.prepare(`SELECT sha256, title, date, correspondent, type, substr(text, 1, ?) AS text FROM doc
      WHERE trashed = 0 AND (category IN ('housing', 'insurance') OR subcategory IN ('municipality', 'waterboard') OR text LIKE '%termijnbedrag%' OR text LIKE '%voorschotbedrag%')
      ORDER BY date DESC, id DESC LIMIT ?`).all(MAX_TEXT, MAX_DOCS);
    return docs.flatMap(costsIn);
  } finally { db.close(); }
}
