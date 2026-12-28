// What the archive knows about senders, categories and source folders. The defaults here are generic; your own go in
// <userdata>/PersonalSuite/documents/rules.json, outside the code. In that file "categories", "senders" and "folders" replace
// the default list, "rules" are tried before the default rules, "sources" are read before the built-in ones, and "labels"
// ({ "cat": { key: { "en": "", "nl": "" } }, "subcat": { ... } }) name your own categories.
import { sourcePrefix } from "../../../shared/node/instance.mjs";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const CATEGORIES = {
  belastingdienst: ["assessments", "allowances", "letters"],
  government: ["municipality", "rdw", "other"],
  health: ["gp", "hospital", "other"],
  work: ["recruitment", "other"],
  housing: ["rent", "contract", "other"],
  insurance: ["health", "car", "other"],
  receipts: ["purchases", "bills"],
  study: ["education"],
  other: ["other"],
};

// [name shown, pattern on folded text]; first match wins, so the specific ones come first
const SENDERS = [
  ["Belastingdienst", "belastingdienst|\\bbelasting en toeslagen\\b|\\btoeslagen\\b"],
  ["RDW", "\\brdw\\b|rijksdienst voor het wegverkeer"],
  ["CJIB", "\\bcjib\\b"],
  ["Gemeente", "\\bgemeente\\b"],
];

// for your own folders the folder names say most; first match wins
const FOLDERS = [
  ["huisarts", "health", "gp"], ["ziekenhuis", "health", "hospital"],
  ["verzekering|polis|polic(y|ies)", "insurance", null], ["^[^/]*\\/?health|\\/health\\/", "health", "other"],
  ["recruitment|sollicit|vacature", "work", "recruitment"],
  ["contract", "housing", "contract"], ["huur|servicekosten", "housing", "rent"],
  ["residence|woning|wonen", "housing", "other"], ["belastingdienst", "belastingdienst", "letters"],
];

// A rule matches when every condition it has holds: correspondent, source, type (one or a list), text (a pattern on title and text).
const RULES = [
  { correspondent: "Belastingdienst", text: "toeslag", category: "belastingdienst", subcategory: "allowances", why: "from the Belastingdienst" },
  { correspondent: "Belastingdienst", text: "aanslag", category: "belastingdienst", subcategory: "assessments", why: "from the Belastingdienst" },
  { correspondent: "Belastingdienst", category: "belastingdienst", subcategory: "letters", why: "from the Belastingdienst" },
  { type: ["payslip", "annual"], category: "work", subcategory: "other", why: "a pay slip" },
  { correspondent: "Gemeente", category: "government", subcategory: "municipality", why: "from the municipality" },
  { correspondent: "RDW", category: "government", subcategory: "rdw", why: "from the RDW" },
  { correspondent: "CJIB", category: "government", subcategory: "other", why: "from the CJIB" },
  { text: "huisarts|ziekenhuis|zorgverzeker|tandarts", category: "health", subcategory: "other", why: "about care" },
  { text: "diploma|cijferlijst|opleiding|inschrijving", category: "study", subcategory: "education", why: "about study" },
];

/**
 * Exports to read below the userdata folder. Kinds: "mailbox" (index.csv of messages with attachments), "csv-documents"
 * (index.csv of files), "csv-messages" (index_messages.csv), "json-messages" (one file with a "messages" list), "folder".
 */
const SOURCES = [
  { name: "finance-inbox", kind: "folder", path: join(sourcePrefix(), "finance", "inbox") },
  { name: "inbox", kind: "folder", path: "documents-inbox" },
];

const MESSAGE_KINDS = new Set(["csv-messages", "json-messages"]);

/** The rules with their patterns ready; `own` is the content of rules.json. */
export function makeRules(own = {}) {
  const sources = [...(own.sources ?? []), ...SOURCES];
  return {
    categories: own.categories ?? CATEGORIES,
    labels: { cat: own.labels?.cat ?? {}, subcat: own.labels?.subcat ?? {} },
    senders: (own.senders ?? SENDERS).map(([name, re]) => [name, new RegExp(re)]),
    folders: (own.folders ?? FOLDERS).map(([re, category, sub]) => [new RegExp(re), category, sub]),
    rules: [...(own.rules ?? []), ...RULES].map((r) => ({ ...r, ...(r.text ? { text: new RegExp(r.text) } : {}), ...(r.type ? { type: [r.type].flat() } : {}) })),
    sources,
    messageSources: new Set(sources.filter((s) => MESSAGE_KINDS.has(s.kind)).map((s) => s.name)),
    mailboxSources: new Set(sources.filter((s) => s.kind === "mailbox").map((s) => s.name)),
  };
}

export const DEFAULT_RULES = makeRules();

/** Your rules from below `root` (the userdata folder), else the defaults. A broken file is an error, never a silent fallback. */
export function loadRules(root) {
  let raw;
  try { raw = readFileSync(join(root, sourcePrefix(), "documents", "rules.json"), "utf8"); } catch (e) {
    if (e?.code === "ENOENT") return DEFAULT_RULES;
    throw e;
  }
  return makeRules(JSON.parse(raw.replace(/^\uFEFF/, "")));
}
