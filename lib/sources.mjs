// Where documents already on this PC are: the folders under the userdata root. Only these fixed places are read, never the whole disk.
// Folders whose name starts with "_" (downloaded bundles, raw copies) are skipped.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve, sep } from "node:path";
import { parseCsv } from "../../../shared/js/csv.mjs";
import { loadRules } from "./rules.mjs";

const EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".md", ".docx", ".odt", ".xlsx", ".doc", ".tif", ".tiff"]);
function walk(dir, out = [], depth = 0) {
  if (depth > 6 || out.length > 5000 || !existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith("_") || e.name.startsWith(".")) continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out, depth + 1);
    else if (EXT.has(extname(e.name).toLowerCase())) out.push(p);
  }
  return out;
}

/** A path named by an index file, only when it stays inside `base` and exists. */
function inside(base, ...tries) {
  for (const t of tries) {
    if (!t) continue;
    const p = resolve(base, t);
    if (p.startsWith(resolve(base) + sep) && existsSync(p) && statSync(p).isFile()) return p;
  }
  return null;
}

const rows = (file) => { try { return parseCsv(readFileSync(file, "utf8")).rows; } catch { return []; } };
const sidecar = (file) => { const t = file.replace(/\.pdf$/i, ".pdftext.txt"); return t !== file && existsSync(t) ? t : null; };
const names = (list) => String(list || "").split(";").map((s) => s.trim()).filter(Boolean);

function mailbox(source, base) {
  const out = [];
  for (const r of rows(join(base, "index.csv"))) {
    const id = r.message_id, folder = r.folder, at = (n) => inside(base, n, join(folder, n));
    const common = { source, date: r.date, hint: r.sender };
    const text = at(r.text_file);
    if (text) out.push({ ...common, sourceKey: id, file: text, title: r.subject });
    names(r.attachments).forEach((name, i) => {
      const file = at(name);
      if (file) out.push({ ...common, sourceKey: `${id}#${i + 1}`, file, textFile: sidecar(file), title: `${r.subject} (attachment ${i + 1})` });
    });
  }
  return out;
}

function csvDocuments(source, base, hint) {
  return rows(join(base, "index.csv")).flatMap((r) => {
    const file = inside(base, r.file, join("documents", r.file || ""));
    return file ? [{ source, sourceKey: r.document_id, file, textFile: sidecar(file), title: [r.title, r.subject].filter(Boolean).join(": "), date: r.date, hint }] : [];
  });
}

function csvMessages(source, base, hint) {
  const out = [], untitled = `${hint} message`.trim();
  for (const r of rows(join(base, "index_messages.csv"))) {
    const at = (n) => inside(base, n, join(r.section || "", n), join(r.section || "", r.folder || "", n));
    const common = { source, date: r.date, hint };
    const text = at(r.text_file);
    if (text) out.push({ ...common, sourceKey: r.id, file: text, title: r.subject || untitled });
    names(r.attachments).forEach((name, i) => {
      const file = at(name);
      if (file) out.push({ ...common, sourceKey: `${r.id}#${i + 1}`, file, textFile: sidecar(file), title: `${r.subject || untitled} (attachment ${i + 1})` });
    });
  }
  return out;
}

const niceName = (file) => basename(file, extname(file)).replace(/^\d{4}-\d{2}-\d{2}[_ ]*(\d{3}[_ ]*)?/, "").replace(/[_]+/g, " ").trim() || basename(file);

/** An export that holds many messages in one file: each becomes its own document, known by its content. */
function jsonMessages(source, file, hint) {
  let list;
  try { list = JSON.parse(readFileSync(file, "utf8")).messages; } catch { return []; }
  return (Array.isArray(list) ? list : []).flatMap((m) => {
    const title = String(m?.title ?? "").trim(), text = String(m?.text ?? "").trim();
    if (!text) return [];
    const buf = Buffer.from(`${title}\n\n${text}`, "utf8");
    const sourceKey = createHash("sha256").update(buf).digest("hex").slice(0, 32);
    return [{ source, sourceKey, name: "message.txt", buf, title: title || `${hint} message`.trim(), date: "", hint }];
  });
}

/** Every file below a folder; the first folder level names who it is from (for example "Example Store"). */
function folderSource(source, base, { hint = "" } = {}) {
  return walk(base).filter((f) => !/\.pdftext\.txt$/i.test(f)).map((file) => {
    const rel = relative(base, file).split(sep);
    const named = rel.length > 1 && !/^(payslips|documents|files)$/i.test(rel[0]) ? rel[0].replace(/[-_]+/g, " ") : "";
    return { source, sourceKey: rel.join("/"), file, textFile: sidecar(file), title: niceName(file), date: "", hint: hint || named, path: rel.join("/") };
  });
}

/**
 * Folders of your own elsewhere on this PC, listed in <root>/PersonalSuite/documents/sources.json as { "folders": ["D:/..."] }.
 * A file without text of its own (a scan, an old Word file) uses transcripts/<sha256>.txt next to that list, when there is one.
 */
function extraFolders(root) {
  const home = join(root, "PersonalSuite", "documents");
  let folders;
  try { folders = JSON.parse(readFileSync(join(home, "sources.json"), "utf8")).folders; } catch { return []; }
  return (Array.isArray(folders) ? folders : []).filter((f) => typeof f === "string" && f).flatMap((base) =>
    folderSource("folder", base).filter((x) => !/^syncthing-/i.test(basename(x.file))).map((item) => {
      const top = basename(base);
      let textFile = item.textFile;
      try {
        const t = join(home, "transcripts", `${createHash("sha256").update(readFileSync(item.file)).digest("hex")}.txt`);
        if (existsSync(t)) textFile = t;
      } catch { /* unreadable now: the import counts it as skipped */ }
      return { ...item, textFile, sourceKey: `${top}/${item.sourceKey}`, hint: "" };
    }));
}

const KINDS = {
  mailbox: (s, at) => mailbox(s.name, at),
  "csv-documents": (s, at) => csvDocuments(s.name, at, s.hint ?? ""),
  "csv-messages": (s, at) => csvMessages(s.name, at, s.hint ?? ""),
  "json-messages": (s, at) => jsonMessages(s.name, at, s.hint ?? ""),
  folder: (s, at) => folderSource(s.name, at, { hint: s.hint ?? "" }),
};

/** The source names a set of rules can give. */
export const sourceNames = (rules) => [...rules.sources.map((s) => s.name), "folder"];

/** Every item the sources hold now. `root` is the userdata folder. */
export function scanSources(root, rules = loadRules(root)) {
  const out = [
    ...rules.sources.flatMap((s) => KINDS[s.kind]?.(s, join(root, s.path)) ?? []),
    ...extraFolders(root),
  ];
  return out.filter((x) => x.sourceKey);
}
