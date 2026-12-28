// Turning a file into an archive entry, and the import from the source folders: preview first, the person corrects, then commit.
// A second run adds nothing: a file is known by its bytes (SHA-256) and by the source's own key.
import { readFileSync, statSync } from "node:fs";
import { basename, extname } from "node:path";
import { deadlines, fieldsOf, references, summarize } from "./analyze.mjs";
import { categoryOf, correspondentOf, docDate, isCategory, TYPES, typeOf } from "./classify.mjs";
import { audit, sha256, tx } from "./db.mjs";
import { kindOf, MAX_FILE, MAX_TEXT, textOf } from "./extract.mjs";
import { DEFAULT_RULES } from "./rules.mjs";
import { parsePayslip } from "../../finance/lib/payslip-parse.mjs";

/** Reads one item into the fields of a document. `item`: { source, sourceKey, title, date, hint, path, textFile?, buf } */
export function readDocument(item, rules = DEFAULT_RULES) {
  const buf = item.buf, ext = kindOf(buf, item.name ?? item.file ?? "");
  if (!ext) return { error: /** @type {const} */ ("unsupported") };
  const read = textOf(buf, ext);
  let text = read.text, note = read.note;
  if (item.textFile) {
    try { const side = readFileSync(item.textFile, "utf8").replace(/^﻿/, "").slice(0, MAX_TEXT); if (side.trim()) { text = side; note = ""; } } catch { /* keep what was read */ }
  }
  const source = item.source, title = String(item.title || "Document").slice(0, 200), path = item.path ?? "";
  let type = typeOf({ title, text, path, source }, rules);
  const correspondent = correspondentOf({ hint: item.hint, path, title, text }, rules);
  const date = docDate({ date: item.date, path: `${path} ${item.file ?? ""}`, text });
  const fields = fieldsOf(type, text);
  // a notice that a specification is ready has its name but no figures: it is a letter, not a pay slip
  if ((type === "payslip" || type === "annual") && rules.mailboxSources.has(source) && ext === "txt" && fields.net === undefined && fields.gross === undefined) type = "letter";
  // pay slips with a known layout give better figures than the labels alone
  if (type === "payslip" && ext === "pdf") {
    try {
      const slip = parsePayslip(buf);
      if (slip?.net !== undefined) Object.assign(fields, { net: slip.net, ...(slip.period ? { period: slip.period } : {}), ...(slip.payDate ? { paidOn: slip.payDate } : {}) });
    } catch { /* unknown layout: keep the label reading */ }
  }
  const cat = categoryOf({ correspondent, type, title, text, source, path }, rules);
  const dues = type === "payslip" || type === "annual" || type === "receipt" || type === "research" ? [] : deadlines(text, date);
  return {
    sha256: sha256(buf), ext, bytes: buf.length, title, date, correspondent, type, ...cat,
    summary: summarize(text), text, textNote: note, fields, deadlines: dues,
    due: dues.find((d) => d.kind !== "other")?.date ?? null, refs: references(text),
  };
}

const known = (d, item, sha) => d.prepare("SELECT doc FROM doc_source WHERE source = ? AND sourceKey = ?").get(item.source, item.sourceKey)?.doc
  ?? d.prepare("SELECT id FROM doc WHERE sha256 = ?").get(sha)?.id ?? null;

/** What a correction may set. Anything else is ignored; a wrong value is dropped. */
export function cleanEdit(edit = {}, rules = DEFAULT_RULES) {
  const out = {};
  const str = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n) : null);
  if (str(edit.title, 200)) out.title = str(edit.title, 200);
  if (typeof edit.correspondent === "string") out.correspondent = str(edit.correspondent, 80);
  if (typeof edit.date === "string" && /^(\d{4}-\d{2}-\d{2})?$/.test(edit.date)) out.date = edit.date || null;
  if (typeof edit.due === "string" && /^(\d{4}-\d{2}-\d{2})?$/.test(edit.due)) out.due = edit.due || null;
  if (isCategory(edit.category, edit.subcategory, rules)) { out.category = edit.category; out.subcategory = edit.subcategory; }
  if (TYPES.includes(edit.type)) out.type = edit.type;
  if (typeof edit.note === "string") out.note = edit.note.replace(/\u0000/g, "").slice(0, 4000);
  return out;
}

/** Stores one read document (once). Returns { id, added }. */
export function addDocument(store, profile, item, doc, edit = {}, rules = DEFAULT_RULES) {
  const d = store.db(profile).db;
  const have = known(d, item, doc.sha256);
  if (have) {
    d.prepare("INSERT OR IGNORE INTO doc_source(source, sourceKey, doc) VALUES (?,?,?)").run(item.source, item.sourceKey, have);
    return { id: have, added: false };
  }
  store.saveFile(profile, doc.sha256, doc.ext, item.buf);
  const fix = cleanEdit(edit, rules);
  const v = { ...doc, note: "", ...fix };
  return tx(d, () => {
    const id = Number(d.prepare(`INSERT INTO doc(sha256, ext, bytes, title, date, correspondent, category, subcategory, type, why, summary, text, textNote, fields, deadlines, due, note, manual, addedAt)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(v.sha256, v.ext, v.bytes, v.title, v.date, v.correspondent, v.category, v.subcategory, v.type,
      fix.category ? "set by hand" : v.why, v.summary, v.text, v.textNote, JSON.stringify(v.fields), JSON.stringify(v.deadlines), v.due, v.note,
      Object.keys(fix).length ? 1 : 0, new Date().toISOString()).lastInsertRowid);
    d.prepare("INSERT OR IGNORE INTO doc_source(source, sourceKey, doc) VALUES (?,?,?)").run(item.source, item.sourceKey, id);
    const ref = d.prepare("INSERT OR IGNORE INTO doc_ref(doc, kind, value) VALUES (?,?,?)");
    for (const r of doc.refs) ref.run(id, r.kind, r.value);
    return { id, added: true };
  });
}

/** The bytes of a source file, or the reason it cannot be taken. */
function load(item) {
  if (item.buf) return item.buf.length <= MAX_FILE ? { buf: item.buf } : { reason: "tooLarge" };
  try { return statSync(item.file).size <= MAX_FILE ? { buf: readFileSync(item.file) } : { reason: "tooLarge" }; } catch { return { reason: "unreadable" }; }
}

/** One line of the "not imported" list. */
const left = (item, reason) => ({ source: item.source, name: item.file ? basename(item.file) : item.title || item.sourceKey, type: extname(item.file ?? item.name ?? "").toLowerCase(), reason });

/** What an import would do. Reads every new file; `cache` keeps the reading so paging and the commit do not repeat it. */
export function previewImport(store, profile, items, cache = new Map(), rules = DEFAULT_RULES) {
  const d = store.db(profile).db;
  const out = [], seen = new Set();
  let have = 0;
  const skippedFiles = [];
  const bySource = d.prepare("SELECT 1 x FROM doc_source WHERE source = ? AND sourceKey = ?");
  const bySha = d.prepare("SELECT 1 x FROM doc WHERE sha256 = ?");
  for (const item of items) {
    if (bySource.get(item.source, item.sourceKey)) { have++; continue; }
    const cacheKey = item.file ?? `${item.source}:${item.sourceKey}`;
    let row = cache.get(cacheKey);
    if (!row) {
      const { buf, reason } = load(item);
      if (!buf) { skippedFiles.push(left(item, reason)); continue; }
      const doc = readDocument({ ...item, buf }, rules);
      if (!("sha256" in doc)) { skippedFiles.push(left(item, "content")); continue; }
      const { text: _t, refs: _r, deadlines: _d, ...short } = doc;
      cache.set(cacheKey, (row = short));
    }
    if (bySha.get(row.sha256) || seen.has(row.sha256)) { have++; continue; }
    seen.add(row.sha256);
    out.push({ key: row.sha256, source: item.source, title: row.title, date: row.date, correspondent: row.correspondent, category: row.category, subcategory: row.subcategory, type: row.type, why: row.why, textNote: row.textNote });
  }
  return { rows: out, have, skipped: skippedFiles.length, ...(skippedFiles.length ? { skippedFiles } : {}) };
}

/** Imports every new item; `edits` is { [sha256]: correction }, `leave` the shas not to take. */
export function commitImport(store, profile, items, { edits = {}, leave = [] } = {}, rules = DEFAULT_RULES) {
  const d = store.db(profile).db, no = new Set(leave);
  let added = 0, merged = 0;
  const skippedFiles = [];
  for (const item of items) {
    if (d.prepare("SELECT 1 x FROM doc_source WHERE source = ? AND sourceKey = ?").get(item.source, item.sourceKey)) continue;
    const { buf, reason } = load(item);
    if (!buf) { skippedFiles.push(left(item, reason)); continue; }
    if (no.has(sha256(buf))) continue;
    const doc = readDocument({ ...item, buf }, rules);
    if (!("sha256" in doc)) { skippedFiles.push(left(item, "content")); continue; }
    const r = addDocument(store, profile, { ...item, buf }, doc, Object.hasOwn(edits, doc.sha256) ? edits[doc.sha256] : {}, rules);
    if (r.added) added++; else merged++;
  }
  audit(d, "import", { n: added });
  store.changed(profile);
  return { added, merged, skipped: skippedFiles.length, ...(skippedFiles.length ? { skippedFiles } : {}) };
}
