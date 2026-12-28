// Where documents already on this PC are: the folders under the userdata root. Only these fixed places are read, never the whole disk.
// Folders whose name starts with "_" (downloaded bundles, raw copies) are skipped.
import { sourcePrefix } from "../../../shared/node/instance.mjs";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { parseCsv } from "../../../shared/js/csv.mjs";
import { loadRules } from "./rules.mjs";
import { newReport } from "./report.mjs";

const EXT = new Set([".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".md", ".docx", ".odt", ".xlsx", ".doc", ".tif", ".tiff"]);
function walk(source, root, report, dir = root, out = [], depth = 0) {
  if (!existsSync(dir)) return out;
  const beyond = () => { if (!report.problems.some((p) => p.source === source && p.reason === "limit")) report.problems.push({ source, name: basename(root), reason: "limit" }); return out; };
  if (depth > 6 || out.length > 5000) return beyond();
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { report.problems.push({ source, name: relative(root, dir) || basename(root), reason: "unreadable" }); return out; }
  for (const e of entries) {
    if (e.name.startsWith("_") || e.name.startsWith(".")) continue;
    const p = join(dir, e.name), type = extname(e.name).toLowerCase();
    if (e.isDirectory()) walk(source, root, report, p, out, depth + 1);
    else if (EXT.has(type)) out.push(p);
    else report.skipped.push({ source, name: relative(root, p).split(sep).join("/"), type, reason: "type" });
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

/**
 * The rows of a source's index. A folder that is not on this PC is simply empty; an index that is missing from its folder,
 * unreadable, or without the `needed` column is reported, never read as "nothing there".
 */
function rows(source, base, index, needed, report) {
  if (!existsSync(base)) return [];
  const problem = (reason) => { report.problems.push({ source, name: index, reason }); return []; };
  let text;
  try { text = readFileSync(join(base, index), "utf8"); } catch (e) { return problem(e.code === "ENOENT" ? "missing" : "unreadable"); }
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (!lines[0]?.split(/[,;\t]/).some((h) => h.replace(/"/g, "").trim() === needed)) return problem("broken");
  return lines.length < 2 ? [] : parseCsv(text).rows;
}

/** A file the index names: found, or noted as missing. */
function named(source, report, name, find) {
  if (!name) return null;
  const file = find(name);
  if (!file) report.skipped.push({ source, name, type: extname(name).toLowerCase(), reason: "missing" });
  return file;
}
const sidecar = (file) => { const t = file.replace(/\.pdf$/i, ".pdftext.txt"); return t !== file && existsSync(t) ? t : null; };
const names = (list) => String(list || "").split(";").map((s) => s.trim()).filter(Boolean);

function mailbox(source, base, report) {
  const out = [];
  for (const r of rows(source, base, "index.csv", "message_id", report)) {
    const id = r.message_id, folder = r.folder, at = (n) => named(source, report, n, (x) => inside(base, x, join(folder, x)));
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

function csvDocuments(source, base, hint, report) {
  return rows(source, base, "index.csv", "document_id", report).flatMap((r) => {
    const file = named(source, report, r.file, (x) => inside(base, x, join("documents", x)));
    return file ? [{ source, sourceKey: r.document_id, file, textFile: sidecar(file), title: [r.title, r.subject].filter(Boolean).join(": "), date: r.date, hint }] : [];
  });
}

function csvMessages(source, base, hint, report) {
  const out = [], untitled = `${hint} message`.trim();
  for (const r of rows(source, base, "index_messages.csv", "id", report)) {
    const at = (n) => named(source, report, n, (x) => inside(base, x, join(r.section || "", x), join(r.section || "", r.folder || "", x)));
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
function jsonMessages(source, file, hint, report) {
  if (!existsSync(dirname(file))) return [];
  const problem = (reason) => { report.problems.push({ source, name: basename(file), reason }); return []; };
  let text, list;
  try { text = readFileSync(file, "utf8"); } catch (e) { return problem(e.code === "ENOENT" ? "missing" : "unreadable"); }
  try { list = JSON.parse(text.replace(/^\uFEFF/, "")).messages; } catch { return problem("broken"); }
  if (!Array.isArray(list)) return problem("broken");
  return list.flatMap((m) => {
    const title = String(m?.title ?? "").trim(), text = String(m?.text ?? "").trim();
    if (!text) return [];
    const buf = Buffer.from(`${title}\n\n${text}`, "utf8");
    const sourceKey = createHash("sha256").update(buf).digest("hex").slice(0, 32);
    return [{ source, sourceKey, name: "message.txt", buf, title: title || `${hint} message`.trim(), date: "", hint }];
  });
}

/** Every file below a folder; the first folder level names who it is from (for example "Example Store"). */
function folderSource(source, base, { hint = "", report }) {
  return walk(source, base, report).filter((f) => !/\.pdftext\.txt$/i.test(f)).map((file) => {
    const rel = relative(base, file).split(sep);
    const named = rel.length > 1 && !/^(payslips|documents|files)$/i.test(rel[0]) ? rel[0].replace(/[-_]+/g, " ") : "";
    return { source, sourceKey: rel.join("/"), file, textFile: sidecar(file), title: niceName(file), date: "", hint: hint || named, path: rel.join("/") };
  });
}

/**
 * Folders of your own elsewhere on this PC, listed in <root>/PersonalSuite/documents/sources.json as { "folders": ["D:/..."] }.
 * A file without text of its own (a scan, an old Word file) uses transcripts/<sha256>.txt next to that list, when there is one.
 */
function extraFolders(root, report) {
  const home = join(root, sourcePrefix(), "documents");
  const problem = (name, reason) => { report.problems.push({ source: "folder", name, reason }); return []; };
  let text, folders;
  try { text = readFileSync(join(home, "sources.json"), "utf8"); } catch (e) { return e.code === "ENOENT" ? [] : problem("sources.json", "unreadable"); }
  try { folders = JSON.parse(text.replace(/^\uFEFF/, "")).folders; } catch { return problem("sources.json", "broken"); }
  if (!Array.isArray(folders)) return problem("sources.json", "broken");
  return folders.filter((f) => typeof f === "string" && f).flatMap((base) =>
    !existsSync(base) ? problem(basename(base), "missing") : folderSource("folder", base, { report }).filter((x) => !/^syncthing-/i.test(basename(x.file))).map((item) => {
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
  mailbox: (s, at, report) => mailbox(s.name, at, report),
  "csv-documents": (s, at, report) => csvDocuments(s.name, at, s.hint ?? "", report),
  "csv-messages": (s, at, report) => csvMessages(s.name, at, s.hint ?? "", report),
  "json-messages": (s, at, report) => jsonMessages(s.name, at, s.hint ?? "", report),
  folder: (s, at, report) => folderSource(s.name, at, { hint: s.hint ?? "", report }),
};

/** The source names a set of rules can give. */
export const sourceNames = (rules) => [...rules.sources.map((s) => s.name), "folder"];

/** Every item the sources hold now. `root` is the userdata folder. What is left out goes into `report` (report.mjs). */
export function scanSources(root, rules = loadRules(root), report = newReport()) {
  const out = [
    ...rules.sources.flatMap((s) => KINDS[s.kind]?.(s, join(root, s.path), report) ?? []),
    ...extraFolders(root, report),
  ];
  return out.filter((x) => x.sourceKey);
}
