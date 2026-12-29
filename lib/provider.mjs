// What the Personal hub may read from this app (docs: personal/hub/README.md): counts and dates only, never names, titles or amounts.
// Read only. `folder` is one profile's data folder; null when there is nothing there. Documents: how many, and open deadlines.
import { join } from "node:path";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { ftsQuery, listDocs } from "./query.mjs";

export async function overview(folder) {
  const file = join(folder, "documents.db");
  if (!existsSync(file)) return null;
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const n = db.prepare("SELECT count(*) AS n FROM doc WHERE trashed=0").get().n;
    const due = db.prepare("SELECT due FROM doc WHERE due IS NOT NULL AND dueDone=0 AND trashed=0 ORDER BY due LIMIT 200").all();
    return { counts: [{ key: "documents", n }], due: due.map((r) => ({ date: String(r.due), key: "document" })) };
  } finally { db.close(); }
}

/** Senders of the documents held, most used first. */
export async function parties(folder) {
  const file = join(folder, "documents.db");
  if (!existsSync(file)) return [];
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare("SELECT correspondent AS name, count(*) AS n FROM doc WHERE trashed=0 AND correspondent<>'' GROUP BY correspondent ORDER BY n DESC, name LIMIT 300").all().map((r) => ({ name: String(r.name), n: Number(r.n) })); }
  finally { db.close(); }
}

/** Search for the Personal hub: the titles of the matching records, newest first. Read only, declared fields. */
export async function search(folder, words, limit) {
  const file = join(folder, "documents.db"), q = words.join(" ");
  if (!ftsQuery(q) || !existsSync(file)) return { total: 0, items: [] };
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const { total, items } = listDocs(db, { q, sort: "date" }, { limit });
    return { total, items: items.map((d) => ({ type: "document", id: String(d.id), title: String(d.title), sub: String(d.correspondent), date: String(d.date || "") })) };
  } finally { db.close(); }
}
