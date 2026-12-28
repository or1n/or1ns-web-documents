// Which category, correspondent and type a document has. Rules are data (rules.mjs); each answer says why (shown on the page).
// The person can always change it; a hand-made choice is kept.
import { DEFAULT_RULES } from "./rules.mjs";
import { datesIn, fold } from "./text.mjs";

export const TYPES = ["letter", "decision", "payslip", "annual", "receipt", "message", "research", "other"];
export const isCategory = (c, s, rules = DEFAULT_RULES) => Object.hasOwn(rules.categories, c) && rules.categories[c].includes(s);

export function correspondentOf({ hint = "", path = "", title = "", text = "" }, rules = DEFAULT_RULES) {
  const head = fold(text.slice(0, 2500));
  for (const where of [fold(hint), fold(path), fold(title), head]) {
    if (!where) continue;
    const hit = rules.senders.find(([, re]) => re.test(where));
    if (hit) return hit[0];
  }
  return hint.trim().slice(0, 80);
}

export function typeOf({ title = "", text = "", path = "", source = "" }, rules = DEFAULT_RULES) {
  const t = fold(`${title} ${path}`), body = fold(text.slice(0, 4000));
  if (/loonstrook|salarisspecificatie|betaalspecificatie|salarisstrook/.test(t) && !/opvragen/.test(t)) return "payslip";
  if (/jaaropga/.test(t)) return "annual";
  if (/research|onderzoek/.test(t) && source !== "upload") return "research";
  if (/kassabon|aankoopbon|\bbon\b|receipt|factuur/.test(t) || (/kassabon|bedankt voor uw aankoop/.test(body))) return "receipt";
  if (/opvragen/.test(t)) return "letter";
  if (source === "finance-inbox") return "payslip";
  if (/salarisspecificatie|betaalspecificatie|netto te ontvangen/.test(body)) return "payslip";
  if (/beschikking|besluit|toekenning|afwijzing|voorziening/.test(t) || /\bwij hebben besloten|\bons besluit\b/.test(body)) return "decision";
  if (rules.messageSources.has(source)) return "message";
  return "letter";
}

function byFolder(path, rules) {
  const p = fold(path.replace(/\\/g, "/"));
  const hit = rules.folders.find(([re]) => re.test(p));
  if (!hit) return null;
  const [, category, sub] = hit;
  return { category, subcategory: sub ?? (/auto|car|voertuig/.test(p) ? "car" : /zorg|health/.test(p) ? "health" : "other"), why: "from the folder it is in" };
}

/** { category, subcategory, why } */
export function categoryOf({ correspondent = "", type = "letter", title = "", text = "", source = "", path = "" }, rules = DEFAULT_RULES) {
  if (source === "folder") { const folder = byFolder(path, rules); if (folder) return folder; }
  if (type === "receipt") return { category: "receipts", subcategory: /factuur|invoice/.test(fold(title)) ? "bills" : "purchases", why: "receipt or bill" };
  const t = fold(`${title} ${text.slice(0, 4000)}`);
  const hit = rules.rules.find((r) => (!r.correspondent || r.correspondent === correspondent) && (!r.source || r.source === source) && (!r.type || r.type.includes(type)) && (!r.text || r.text.test(t)));
  if (!hit) return { category: "other", subcategory: "other", why: "no rule matched" };
  return { category: hit.category, subcategory: hit.subcategory, why: String(hit.why ?? "a rule of your own").replace("{type}", type) };
}

/** The date of the document: the given one, else the first date near the top of the text, else from the file name. */
export function docDate({ date = "", path = "", text = "" }) {
  for (const s of [date, text.slice(0, 1500), path]) {
    const hit = datesIn(s)[0];
    if (hit) return hit.date;
  }
  return null;
}
