// One SQLite file and one content-addressed file folder per profile: <data>/profiles/<name>/documents.db and files/ab/<sha256>.<ext>.
// The same bytes are stored once, whatever source they came from. Nothing here is ever in the code repository.
import { chosenProfile } from "../../../shared/node/active-profile.mjs";
import { dirname } from "node:path";
import { PROFILE_RE } from "../../../shared/node/profile-store.mjs";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Database } from "node:sqlite";

export { PROFILE_RE };
export const DEMO = "jane-doe";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS doc(
  id INTEGER PRIMARY KEY, sha256 TEXT NOT NULL UNIQUE, ext TEXT NOT NULL, bytes INTEGER NOT NULL, title TEXT NOT NULL, date TEXT,
  correspondent TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, subcategory TEXT NOT NULL, type TEXT NOT NULL, why TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', textNote TEXT NOT NULL DEFAULT '', fields TEXT NOT NULL DEFAULT '{}',
  deadlines TEXT NOT NULL DEFAULT '[]', due TEXT, dueDone INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '',
  manual INTEGER NOT NULL DEFAULT 0, trashed INTEGER NOT NULL DEFAULT 0, addedAt TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS doc_date ON doc(trashed, date DESC, id DESC);
CREATE INDEX IF NOT EXISTS doc_cat ON doc(category, subcategory);
CREATE INDEX IF NOT EXISTS doc_due ON doc(due) WHERE due IS NOT NULL;
CREATE TABLE IF NOT EXISTS doc_source(source TEXT NOT NULL, sourceKey TEXT NOT NULL, doc INTEGER NOT NULL, PRIMARY KEY(source, sourceKey));
CREATE TABLE IF NOT EXISTS doc_ref(doc INTEGER NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(doc, value));
CREATE TABLE IF NOT EXISTS doc_tag(doc INTEGER NOT NULL, tag TEXT NOT NULL, PRIMARY KEY(doc, tag));
CREATE TABLE IF NOT EXISTS cases(id INTEGER PRIMARY KEY, title TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS case_doc(caseId INTEGER NOT NULL, doc INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', PRIMARY KEY(caseId, doc));
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, at TEXT NOT NULL, action TEXT NOT NULL, doc INTEGER, caseId INTEGER, n INTEGER NOT NULL DEFAULT 1);
CREATE VIRTUAL TABLE IF NOT EXISTS doc_fts USING fts5(title, correspondent, summary, text, note, content='doc', content_rowid='id', tokenize="unicode61 remove_diacritics 2");
CREATE TRIGGER IF NOT EXISTS doc_ai AFTER INSERT ON doc BEGIN
  INSERT INTO doc_fts(rowid, title, correspondent, summary, text, note) VALUES (new.id, new.title, new.correspondent, new.summary, new.text, new.note); END;
CREATE TRIGGER IF NOT EXISTS doc_ad AFTER DELETE ON doc BEGIN
  INSERT INTO doc_fts(doc_fts, rowid, title, correspondent, summary, text, note) VALUES ('delete', old.id, old.title, old.correspondent, old.summary, old.text, old.note); END;
CREATE TRIGGER IF NOT EXISTS doc_au AFTER UPDATE OF title, correspondent, summary, text, note ON doc BEGIN
  INSERT INTO doc_fts(doc_fts, rowid, title, correspondent, summary, text, note) VALUES ('delete', old.id, old.title, old.correspondent, old.summary, old.text, old.note);
  INSERT INTO doc_fts(rowid, title, correspondent, summary, text, note) VALUES (new.id, new.title, new.correspondent, new.summary, new.text, new.note); END;
`;

export const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

export function createStore(dir) {
  const open = new Map();
  const folder = (p) => {
    if (!PROFILE_RE.test(p)) throw Object.assign(new Error("Bad profile name"), { status: 400 });
    return join(dir, "profiles", p);
  };
  const fileOf = (p) => join(folder(p), "documents.db");
  function db(p) {
    let entry = open.get(p);
    if (entry) return entry;
    mkdirSync(folder(p), { recursive: true });
    const d = new Database(fileOf(p));
    d.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF;");
    d.exec(SCHEMA);
    entry = { db: d, version: 0, index: null };
    open.set(p, entry);
    return entry;
  }
  const blob = (p, sha, ext) => join(folder(p), "files", sha.slice(0, 2), `${sha}.${ext}`);
  return {
    dir, folder, fileOf, db,
    /** The archive of a profile changed: the related-documents index is rebuilt on the next look. */
    changed(p) { const e = db(p); e.version++; e.index = null; },
    profiles() {
      const root = join(dir, "profiles");
      const names = existsSync(root) ? readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && PROFILE_RE.test(d.name)).map((d) => d.name) : [];
      return [...new Set([...names, DEMO])].sort();
    },
    /** The owner's own profile when it has data, else the made-up example. */
    defaultProfile() { return chosenProfile(dirname(dir)) ?? this.profiles().find((n) => n !== DEMO && existsSync(fileOf(n))) ?? DEMO; },
    saveFile(p, sha, ext, buf) {
      const file = blob(p, sha, ext);
      if (existsSync(file)) return;
      mkdirSync(join(folder(p), "files", sha.slice(0, 2)), { recursive: true });
      writeFileSync(`${file}.part`, buf);
      renameSync(`${file}.part`, file);
    },
    readFile(p, sha, ext) { try { return readFileSync(blob(p, sha, ext)); } catch { return null; } },
    close() { for (const e of open.values()) e.db.close(); open.clear(); },
  };
}

/** Runs fn in one write transaction. */
export function tx(d, fn) {
  d.exec("BEGIN IMMEDIATE");
  try { const out = fn(); d.exec("COMMIT"); return out; } catch (e) { d.exec("ROLLBACK"); throw e; }
}

export function audit(d, action, { doc = null, caseId = null, n = 1 } = {}) {
  d.prepare("INSERT INTO audit(at, action, doc, caseId, n) VALUES (?,?,?,?,?)").run(new Date().toISOString(), action, doc, caseId, n);
}
