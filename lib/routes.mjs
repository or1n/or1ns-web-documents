// Documents routes: a table (method, path, summary, size limit, body shape) plus one handler each.
// Every input is checked here; the page only gets the fields it needs, in pages with a cap. Actions that show, change,
// export or remove documents go in the audit log (what and when, never the content).
import { dossierRoutes } from "./dossiers.mjs";
import { createRouteTable } from "../../../shared/node/route-table.mjs";
import { s } from "../../../shared/node/schema.mjs";
import { pageParams } from "../../../shared/node/paging.mjs";
import { backupNow, backups, encrypt, MIN_PASSPHRASE, snapshot } from "./backup.mjs";
import { caseBundle } from "./bundle.mjs";
import { TYPES } from "./classify.mjs";
import { audit, DEMO, PROFILE_RE, tx } from "./db.mjs";
import { MAX_FILE, MIME } from "./extract.mjs";
import { addDocument, cleanEdit, commitImport, previewImport, readDocument } from "./importer.mjs";
import { briefs, caseDocs, caseDocsFull, facets, getDoc, indexOf, listCases, listDocs } from "./query.mjs";
import { related, suggestFor } from "./related.mjs";
import { loadRules } from "./rules.mjs";
import { scanSources, sourceNames } from "./sources.mjs";
import { newReport, summarizeSkipped } from "./report.mjs";

const obj = s.record(s.any(), { maxKeys: 30 });
const UPLOAD_LIMIT = Math.ceil(MAX_FILE * 4 / 3) + 4096;
const text = (v, n) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n) : "");
const cleanTags = (v) => [...new Set((Array.isArray(v) ? v : []).map((t) => text(t, 30).toLowerCase()).filter(Boolean))].slice(0, 12);
const idOf = (c) => Number(c.params.id);

export function createRoutes(store, { sourceRoot, clients = null }) {
  const t = createRouteTable();
  const rules = loadRules(sourceRoot);   // read once: a change to rules.json counts after a restart
  const previews = new Map();   // profile -> reading cache of the last preview
  const profileOf = (url) => { const p = url.searchParams.get("profile") || store.defaultProfile(); return PROFILE_RE.test(p) && store.profiles().includes(p) ? p : null; };
  /** Finds the profile, turns { error, status } answers into 4xx. */
  const route = (r, fn) => t.add({ ...r, handler: async (req, res, c) => {
    const p = profileOf(c.url);
    if (!p) return c.send(req, res, 404, { error: "No such profile" });
    const out = await fn(c, p, store.db(p).db, req, res);
    if (out === undefined) return;
    if (out?.error) return c.send(req, res, out.status || 400, { error: out.error });
    return c.send(req, res, 200, out);
  } });
  const download = (c, req, res, name, buf, type) => { res.setHeader("Content-Disposition", `attachment; filename="${name}"`); c.send(req, res, 200, buf, type); };
  const exists = (d, id) => d.prepare("SELECT id FROM doc WHERE id = ?").get(id);
  const gone = { error: "Not found", status: 404 };

  t.add({ method: "GET", path: "/api/profiles", summary: "The profile names.", handler: (req, res, c) => c.send(req, res, 200, { profiles: store.profiles(), default: store.defaultProfile(), demo: DEMO, ...(clients ? { features: ["dossiers"] } : {}) }) });
  t.add({ method: "POST", path: "/api/profiles", summary: "Make a profile (its own archive).", limit: 1024, body: s.object({ name: s.string({ min: 1, max: 60 }) }), handler: (req, res, c) => {
    const name = String(c.body.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 31);
    if (!PROFILE_RE.test(name)) return c.send(req, res, 400, { error: "Give the profile a name with letters or digits" });
    if (store.profiles().includes(name)) return c.send(req, res, 409, { error: "That profile exists" });
    store.db(name);
    return c.send(req, res, 200, { name });
  } });

  route({ method: "GET", path: "/api/facets", summary: "Counts per category, type, sender, year and tag." }, (_c, p, d) => ({ ...facets(d), taxonomy: rules.categories, labels: rules.labels, typeList: TYPES, profile: p, demo: p === DEMO }));

  route({ method: "GET", path: "/api/docs", summary: "Search, filter and sort the archive (paged); repeat a filter to match any of its values." }, (c, _p, d) => {
    const { limit, offset } = pageParams(c.url, { loopback: true, defaultLimit: 50, maxLoopback: 200 });
    const all = c.url.searchParams;
    return listDocs(d, Object.fromEntries([...new Set(all.keys())].map((k) => [k, all.getAll(k).length > 1 ? all.getAll(k) : all.get(k)])), { limit, offset });
  });

  route({ method: "GET", path: "/api/docs/:id([0-9]{1,9})", summary: "One document: fields, dates, references and its text (identity and bank numbers hidden)." }, (c, _p, d) => {
    const doc = getDoc(d, idOf(c));
    if (!doc) return gone;
    audit(d, "view", { doc: doc.id });
    const { sha256: _s, ...out } = doc;
    return out;
  });

  route({ method: "PUT", path: "/api/docs/:id([0-9]{1,9})", summary: "Correct a document: title, date, sender, category, type, due date, note, tags.", limit: 8 * 1024, body: obj }, (c, p, d) => {
    const id = idOf(c);
    if (!exists(d, id)) return gone;
    const fix = cleanEdit(c.body, rules);
    tx(d, () => {
      const cols = Object.keys(fix);
      // column names come from cleanEdit's fixed list
      for (const col of cols) d.prepare(EDIT_SQL[col]).run(fix[col], id);
      if (cols.length) d.prepare("UPDATE doc SET manual = 1 WHERE id = ?").run(id);
      if (fix.category) d.prepare("UPDATE doc SET why = 'set by hand' WHERE id = ?").run(id);
      if (typeof c.body.dueDone === "boolean") d.prepare("UPDATE doc SET dueDone = ? WHERE id = ?").run(c.body.dueDone ? 1 : 0, id);
      if (Array.isArray(c.body.tags)) {
        d.prepare("DELETE FROM doc_tag WHERE doc = ?").run(id);
        for (const tag of cleanTags(c.body.tags)) d.prepare("INSERT OR IGNORE INTO doc_tag(doc, tag) VALUES (?,?)").run(id, tag);
      }
      audit(d, "edit", { doc: id });
    });
    store.changed(p);
    return { ok: true };
  });

  route({ method: "POST", path: "/api/docs/:id([0-9]{1,9})/trash", summary: "Move a document to the bin, or take it back.", limit: 512, body: s.object({ trashed: s.bool() }) }, (c, p, d) => {
    if (!exists(d, idOf(c))) return gone;
    d.prepare("UPDATE doc SET trashed = ? WHERE id = ?").run(c.body.trashed === true ? 1 : 0, idOf(c));
    audit(d, c.body.trashed === true ? "trash" : "untrash", { doc: idOf(c) });
    store.changed(p);
    return { ok: true };
  });

  route({ method: "GET", path: "/api/docs/:id([0-9]{1,9})/file", summary: "The stored original file." }, (c, p, d, req, res) => {
    const r = d.prepare("SELECT sha256, ext FROM doc WHERE id = ?").get(idOf(c));
    const buf = r && store.readFile(p, r.sha256, r.ext);
    if (!buf) return gone;
    audit(d, "open", { doc: idOf(c) });
    res.setHeader("Content-Disposition", `inline; filename="document-${idOf(c)}.${r.ext}"`);
    res.setHeader("Cache-Control", "private, no-store");
    c.send(req, res, 200, buf, MIME[r.ext]);
    return undefined;
  });

  route({ method: "GET", path: "/api/docs/:id([0-9]{1,9})/related", summary: "Documents that belong with this one, with the reason." }, (c, p, d) => {
    const hits = related(indexOf(store.db(p)), idOf(c));
    const by = new Map(briefs(d, hits.map((h) => h.id)).map((x) => [x.id, x]));
    return { items: hits.filter((h) => by.has(h.id)).map((h) => ({ ...by.get(h.id), reasons: h.reasons })) };
  });

  route({ method: "POST", path: "/api/upload", summary: "Add one file (PDF, DOCX, ODT, picture or text, base64, up to 20 MB).", limit: UPLOAD_LIMIT, body: s.object({ name: s.string({ min: 1, max: 200 }), data: s.string({ min: 4, max: UPLOAD_LIMIT, trim: false }), edit: s.optional(obj) }) }, (c, p) => {
    if (p === DEMO) return { error: "The example profile is read only for new files: make your own profile first" };
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(c.body.data)) return { error: "The file is not valid" };
    const buf = Buffer.from(c.body.data, "base64");
    if (buf.length > MAX_FILE) return { error: "The file is bigger than 20 MB", status: 413 };
    const name = text(c.body.name, 200);
    const item = { source: "upload", sourceKey: `${name}:${buf.length}`, title: name.replace(/\.[^.]+$/, ""), name, path: "", buf };
    const doc = readDocument(item, rules);
    if (doc.error) return { error: "Only PDF, DOCX, DOC, ODT, XLSX, PNG, JPEG, WebP, TIFF, TXT and MD files are accepted" };
    const r = addDocument(store, p, item, doc, c.body.edit ?? {}, rules);
    audit(store.db(p).db, "upload", { doc: r.id });
    store.changed(p);
    return r;
  });

  route({ method: "GET", path: "/api/import/preview", summary: "What an import from the source folders would add (nothing is saved)." }, (c, p) => {
    if (p === DEMO) return { error: "The example profile has made-up documents only: choose your own profile" };
    const cache = previews.get(p) ?? previews.set(p, new Map()).get(p);
    const report = newReport();
    const out = previewImport(store, p, scanSources(sourceRoot, rules, report), cache, rules);
    const { limit, offset } = pageParams(c.url, { loopback: true, defaultLimit: 100, maxLoopback: 200 });
    return { rows: out.rows.slice(offset, offset + limit), total: out.rows.length, have: out.have, skipped: out.skipped, sources: sourceNames(rules),
      notTaken: summarizeSkipped([...report.skipped, ...(out.skippedFiles ?? [])]), problems: report.problems.slice(0, 100) };
  });

  route({ method: "POST", path: "/api/import/commit", summary: "Import everything new (a backup is made first), with your corrections.", limit: 512 * 1024,
    body: s.object({ edits: s.optional(s.record(s.any(), { maxKeys: 2000 })), leave: s.optional(s.array(s.string({ pattern: /^[0-9a-f]{64}$/ }), { max: 2000 })) }) }, (c, p, d) => {
    if (p === DEMO) return { error: "The example profile has made-up documents only: choose your own profile" };
    const backup = d.prepare("SELECT count(*) n FROM doc").get().n ? backupNow(store, p) : null;
    const { skippedFiles: _names, ...out } = commitImport(store, p, scanSources(sourceRoot, rules), c.body, rules);
    previews.delete(p);
    return { ...out, backup };
  });

  if (clients) dossierRoutes(route, clients);
  route({ method: "GET", path: "/api/cases", summary: "The cases." }, (_c, _p, d) => ({ items: listCases(d) }));
  route({ method: "POST", path: "/api/cases", summary: "Make a case.", limit: 8 * 1024, body: s.object({ title: s.string({ min: 1, max: 120 }), note: s.optional(s.string({ max: 4000, trim: false })) }) }, (c, _p, d) => ({
    id: Number(d.prepare("INSERT INTO cases(title, note, createdAt) VALUES (?,?,?)").run(text(c.body.title, 120), String(c.body.note ?? ""), new Date().toISOString()).lastInsertRowid),
  }));
  const caseOf = (d, id) => d.prepare("SELECT id, title, note, createdAt FROM cases WHERE id = ?").get(id);
  route({ method: "GET", path: "/api/cases/:id([0-9]{1,9})", summary: "A case with its documents on a timeline." }, (c, _p, d) => {
    const k = caseOf(d, idOf(c));
    return k ? { ...k, docs: caseDocs(d, k.id) } : gone;
  });
  route({ method: "PUT", path: "/api/cases/:id([0-9]{1,9})", summary: "Change the title or note of a case.", limit: 8 * 1024, body: obj }, (c, _p, d) => {
    const k = caseOf(d, idOf(c));
    if (!k) return gone;
    d.prepare("UPDATE cases SET title = ?, note = ? WHERE id = ?").run(text(c.body.title, 120) || k.title, typeof c.body.note === "string" ? c.body.note.slice(0, 4000) : k.note, k.id);
    return { ok: true };
  });
  route({ method: "DELETE", path: "/api/cases/:id([0-9]{1,9})", summary: "Remove a case (its documents stay).", limit: 512 }, (c, _p, d) => {
    if (!caseOf(d, idOf(c))) return gone;
    tx(d, () => { d.prepare("DELETE FROM case_doc WHERE caseId = ?").run(idOf(c)); d.prepare("DELETE FROM cases WHERE id = ?").run(idOf(c)); audit(d, "caseDelete", { caseId: idOf(c) }); });
    return { ok: true };
  });
  route({ method: "POST", path: "/api/cases/:id([0-9]{1,9})/docs", summary: "Put documents in a case, or take them out; a note per document.", limit: 16 * 1024,
    body: s.object({ add: s.optional(s.array(s.number(), { max: 500 })), remove: s.optional(s.array(s.number(), { max: 500 })), note: s.optional(s.object({ doc: s.number(), text: s.string({ max: 1000 }) })) }) }, (c, _p, d) => {
    const id = idOf(c);
    if (!caseOf(d, id)) return gone;
    tx(d, () => {
      for (const doc of c.body.add ?? []) if (exists(d, doc)) d.prepare("INSERT OR IGNORE INTO case_doc(caseId, doc) VALUES (?,?)").run(id, doc);
      for (const doc of c.body.remove ?? []) d.prepare("DELETE FROM case_doc WHERE caseId = ? AND doc = ?").run(id, doc);
      if (c.body.note) d.prepare("UPDATE case_doc SET note = ? WHERE caseId = ? AND doc = ?").run(c.body.note.text, id, c.body.note.doc);
    });
    return { ok: true };
  });
  route({ method: "GET", path: "/api/cases/:id([0-9]{1,9})/suggest", summary: "Documents that probably belong in this case, with the reason." }, (c, p, d) => {
    const hits = suggestFor(indexOf(store.db(p)), caseDocs(d, idOf(c)).map((x) => x.id));
    const by = new Map(briefs(d, hits.map((h) => h.id)).map((x) => [x.id, x]));
    return { items: hits.filter((h) => by.has(h.id)).map((h) => ({ ...by.get(h.id), reasons: h.reasons })) };
  });
  route({ method: "POST", path: "/api/cases/:id([0-9]{1,9})/export", summary: "The case as a ZIP: contents, timeline and documents; redacted text only on request.", limit: 4 * 1024,
    body: s.object({ redacted: s.bool(), words: s.optional(s.array(s.string({ max: 60 }), { max: 30 })), lang: s.optional(s.string({ max: 2 })) }) }, (c, p, d, req, res) => {
    const k = caseOf(d, idOf(c));
    if (!k) return gone;
    const docs = caseDocsFull(d, k.id);
    const buf = caseBundle(k, docs, (x) => store.readFile(p, x.sha256, x.ext), { ...c.body, redacted: c.body.redacted !== false && c.body.redacted !== "false" });
    audit(d, c.body.redacted === true ? "exportRedacted" : "export", { caseId: k.id, n: docs.length });
    download(c, req, res, `case-${k.id}${c.body.redacted === true ? "-redacted" : ""}.zip`, buf, "application/zip");
    return undefined;
  });

  route({ method: "GET", path: "/api/audit", summary: "The log of views, changes, exports and removals (newest first)." }, (c, _p, d) => {
    const { limit, offset } = pageParams(c.url, { loopback: true, defaultLimit: 50, maxLoopback: 200 });
    return { items: d.prepare("SELECT a.id, a.at, a.action, a.doc, a.caseId, a.n, d.title FROM audit a LEFT JOIN doc d ON d.id = a.doc ORDER BY a.id DESC LIMIT ? OFFSET ?").all(limit, offset), total: d.prepare("SELECT count(*) n FROM audit").get().n };
  });

  route({ method: "GET", path: "/api/backups", summary: "The backups kept beside the data." }, (_c, p) => ({ items: backups(store, p) }));
  route({ method: "POST", path: "/api/backups", summary: "Make a backup now (the newest five are kept).", limit: 512, body: obj }, (_c, p, d) => { const name = backupNow(store, p); audit(d, "backup"); return { name }; });
  route({ method: "POST", path: "/api/backups/encrypted", summary: "A backup encrypted with your passphrase, to keep somewhere else.", limit: 1024, body: s.object({ passphrase: s.string({ min: MIN_PASSPHRASE, max: 200, trim: false }) }) }, (c, p, d, req, res) => {
    const buf = encrypt(snapshot(store, p), c.body.passphrase);
    audit(d, "exportBackup");
    download(c, req, res, `documents-${new Date().toISOString().slice(0, 10)}.docbackup`, buf, "application/octet-stream");
    return undefined;
  });
  return t;
}

const EDIT_SQL = {
  title: "UPDATE doc SET title = ? WHERE id = ?", correspondent: "UPDATE doc SET correspondent = ? WHERE id = ?", date: "UPDATE doc SET date = ? WHERE id = ?",
  due: "UPDATE doc SET due = ? WHERE id = ?", category: "UPDATE doc SET category = ? WHERE id = ?", subcategory: "UPDATE doc SET subcategory = ? WHERE id = ?",
  type: "UPDATE doc SET type = ? WHERE id = ?", note: "UPDATE doc SET note = ? WHERE id = ?",
};
