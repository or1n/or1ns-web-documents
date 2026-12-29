// Reading the archive: the filtered, searched and paged list, one document, facets and cases. Declared columns only.
import { redact } from "./text.mjs";
import { buildIndex } from "./related.mjs";

export const cols = "d.id, d.title, d.date, d.correspondent, d.category, d.subcategory, d.type, d.summary, d.textNote, d.due, d.dueDone, d.ext";

/** A safe FTS5 query: every word quoted, the last one a prefix. */
export function ftsQuery(q) {
  const terms = String(q).match(/[\p{L}\p{N}]+/gu)?.slice(0, 12) ?? [];
  return terms.map((t) => `"${t}"*`).join(" ");
}

// each filter takes one value or several (any of them matches)
const many = (column) => (marks) => `${column} IN (${marks})`;
const FILTERS = { category: many("d.category"), type: many("d.type"), correspondent: many("d.correspondent"), year: many("substr(d.date, 1, 4)"),
  tag: (marks) => `d.id IN (SELECT doc FROM doc_tag WHERE tag IN (${marks}))`, source: (marks) => `d.id IN (SELECT doc FROM doc_source WHERE source IN (${marks}))` };
const SORTS = { date: "d.date", title: "d.title COLLATE NOCASE", correspondent: "d.correspondent COLLATE NOCASE", due: "d.due" };

const values = (v) => [v].flat().filter(Boolean).slice(0, 60).map((x) => String(x).slice(0, 100));
const marksFor = (list) => list.map(() => "?").join(",");

/** Subcategories come as "category/subcategory": a chosen category without one stays whole. A bare subcategory narrows further. */
function categoryFilter(p, where, args) {
  const cats = values(p.category), subs = values(p.subcategory);
  const pairs = subs.filter((s) => s.includes("/")).map((s) => s.split("/", 2)), bare = subs.filter((s) => !s.includes("/"));
  const whole = cats.filter((c) => !pairs.some(([pc]) => pc === c));
  const any = [...(whole.length ? [FILTERS.category(marksFor(whole))] : []), ...pairs.map(() => "(d.category = ? AND d.subcategory = ?)")];
  if (any.length) { where.push(`(${any.join(" OR ")})`); args.push(...whole, ...pairs.flat()); }
  if (bare.length) { where.push(`d.subcategory IN (${marksFor(bare)})`); args.push(...bare); }
}

export function listDocs(d, p, { limit = 50, offset = 0 } = {}) {
  const where = [p.trash === "1" ? "d.trashed = 1" : "d.trashed = 0"], args = [];
  categoryFilter(p, where, args);
  for (const [k, sql] of Object.entries(FILTERS)) {
    if (k === "category") continue;
    const list = values(p[k]);
    if (list.length) { where.push(sql(marksFor(list))); args.push(...list); }
  }
  if (p.due === "1") where.push("d.due IS NOT NULL AND d.dueDone = 0");
  const q = ftsQuery(p.q ?? "");
  const join = q ? "JOIN doc_fts f ON f.rowid = d.id" : "";
  if (q) { where.push("doc_fts MATCH ?"); args.push(q); }
  const from = `FROM doc d ${join} WHERE ${where.join(" AND ")}`;
  const total = d.prepare(`SELECT count(*) n ${from}`).get(...args).n;
  const best = q ? "bm25(doc_fts, 8, 4, 2, 1, 2)" : p.due === "1" ? "d.due" : "d.date DESC, d.id DESC";
  const column = Object.hasOwn(SORTS, p.sort) ? SORTS[p.sort] : null, way = p.dir === "asc" ? "ASC" : "DESC";
  const order = column ? `${column} IS NULL, ${column} ${way}, d.id ${way}` : best;
  const snippet = q ? `, snippet(doc_fts, -1, char(2), char(3), '…', 18) AS snippet` : "";
  const items = d.prepare(`SELECT ${cols}${snippet} ${from} ORDER BY ${order} LIMIT ? OFFSET ?`).all(...args, limit, offset);
  for (const i of items) if (i.snippet) i.snippet = redact(i.snippet);
  return { items, total };
}

export function facets(d) {
  const group = (cols) => d.prepare(`SELECT ${cols} AS k, count(*) AS n FROM doc WHERE trashed = 0 GROUP BY 1 HAVING k <> '' ORDER BY n DESC LIMIT 200`).all();
  return {
    categories: d.prepare("SELECT category, subcategory, count(*) AS n FROM doc WHERE trashed = 0 GROUP BY 1, 2").all(),
    types: group("type"), correspondents: group("correspondent"), years: group("substr(date, 1, 4)"),
    tags: d.prepare("SELECT tag AS k, count(*) AS n FROM doc_tag GROUP BY 1 ORDER BY n DESC LIMIT 100").all(),
    correspondentTotal: d.prepare("SELECT count(DISTINCT correspondent) n FROM doc WHERE trashed = 0 AND correspondent <> ''").get().n,
    tagTotal: d.prepare("SELECT count(DISTINCT tag) n FROM doc_tag").get().n,
    total: d.prepare("SELECT count(*) n FROM doc WHERE trashed = 0").get().n,
    trashed: d.prepare("SELECT count(*) n FROM doc WHERE trashed = 1").get().n,
    due: d.prepare("SELECT count(*) n FROM doc WHERE trashed = 0 AND due IS NOT NULL AND dueDone = 0").get().n,
  };
}

export function getDoc(d, id) {
  const r = d.prepare(`SELECT ${cols}, d.why, d.text, d.fields, d.deadlines, d.note, d.bytes, d.trashed, d.sha256 FROM doc d WHERE d.id = ?`).get(id);
  if (!r) return null;
  return {
    ...r, text: redact(r.text).slice(0, 60000), fields: JSON.parse(r.fields), deadlines: JSON.parse(r.deadlines),
    refs: d.prepare("SELECT kind, value FROM doc_ref WHERE doc = ? ORDER BY kind, value").all(id),
    tags: d.prepare("SELECT tag FROM doc_tag WHERE doc = ? ORDER BY tag").all(id).map((x) => x.tag),
    sources: d.prepare("SELECT DISTINCT source FROM doc_source WHERE doc = ?").all(id).map((x) => x.source),
    cases: d.prepare("SELECT c.id, c.title FROM case_doc x JOIN cases c ON c.id = x.caseId WHERE x.doc = ?").all(id),
  };
}

/** The related-documents index of a profile, built again only after a change. */
export function indexOf(entry) {
  if (entry.index) return entry.index;
  const refs = new Map();
  for (const r of entry.db.prepare("SELECT doc, value FROM doc_ref").all()) (refs.get(r.doc) ?? refs.set(r.doc, []).get(r.doc)).push(r.value);
  const docs = entry.db.prepare("SELECT id, title, substr(text, 1, 20000) AS text, correspondent, date, category FROM doc WHERE trashed = 0").all();
  return (entry.index = buildIndex(docs.map((x) => ({ ...x, refs: refs.get(x.id) ?? [] }))));
}

export function briefs(d, ids) {
  const one = d.prepare(`SELECT ${cols} FROM doc d WHERE d.id = ? AND d.trashed = 0`);
  return ids.map((id) => one.get(id)).filter(Boolean);
}

export const listCases = (d) => d.prepare("SELECT c.id, c.title, c.note, (SELECT count(*) FROM case_doc x JOIN doc d ON d.id = x.doc WHERE x.caseId = c.id AND d.trashed = 0) AS docs FROM cases c ORDER BY c.id DESC LIMIT 200").all();

/** The documents of a case on a timeline (oldest first). */
export const caseDocs = (d, id) => d.prepare(`SELECT ${cols}, x.note AS caseNote FROM case_doc x JOIN doc d ON d.id = x.doc WHERE x.caseId = ? AND d.trashed = 0 ORDER BY d.date IS NULL, d.date, d.id LIMIT 500`).all(id);
export const caseDocsFull = (d, id) => d.prepare("SELECT d.id, d.sha256, d.ext, d.title, d.date, d.correspondent, d.summary, d.text, x.note AS caseNote FROM case_doc x JOIN doc d ON d.id = x.doc WHERE x.caseId = ? AND d.trashed = 0 ORDER BY d.date IS NULL, d.date, d.id LIMIT 500").all(id);
