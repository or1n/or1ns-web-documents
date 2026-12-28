// Which documents belong together: shared reference numbers, the same words (TF-IDF cosine), the same sender close in time.
// Pure; every link says why. Built once per change of the archive and kept in memory.
import { words } from "./text.mjs";

const TERMS = 40;

/** @param {{ id: number, title: string, text: string, correspondent: string, date: string|null, refs: string[], category: string }[]} docs */
export function buildIndex(docs) {
  const df = new Map(), tfs = new Map();
  for (const d of docs) {
    const tf = new Map();
    for (const w of words(`${d.title} ${d.text}`, 3000)) tf.set(w, (tf.get(w) ?? 0) + 1);
    tfs.set(d.id, tf);
    for (const w of tf.keys()) df.set(w, (df.get(w) ?? 0) + 1);
  }
  const vec = new Map(), postings = new Map();
  for (const d of docs) {
    const all = [...tfs.get(d.id)].map(([w, n]) => [w, (1 + Math.log(n)) * Math.log((1 + docs.length) / (1 + df.get(w)))]).sort((a, b) => b[1] - a[1]).slice(0, TERMS);
    const len = Math.hypot(...all.map((x) => x[1])) || 1;
    const v = new Map(all.map(([w, x]) => [w, x / len]));
    vec.set(d.id, v);
    for (const [w, x] of v) (postings.get(w) ?? postings.set(w, []).get(w)).push([d.id, x]);
  }
  const byRef = new Map();
  for (const d of docs) for (const r of d.refs) (byRef.get(r) ?? byRef.set(r, []).get(r)).push(d.id);
  return { docs: new Map(docs.map((d) => [d.id, d])), vec, postings, byRef };
}

const daysApart = (a, b) => (a && b ? Math.abs(Date.parse(a) - Date.parse(b)) / 864e5 : Infinity);

/** The documents closest to one, best first: [{ id, score, reasons }]. */
export function related(index, id, { limit = 8, min = 0.18 } = {}) {
  const me = index.docs.get(id);
  if (!me) return [];
  const found = new Map();
  const add = (other, score, reason) => {
    if (other === id) return;
    const hit = found.get(other) ?? found.set(other, { id: other, score: 0, reasons: [] }).get(other);
    hit.score += score;
    if (reason && !hit.reasons.some((r) => r.kind === reason.kind)) hit.reasons.push(reason);
  };
  // a reference shared by very many documents (a customer number) says little about any one pair
  for (const ref of me.refs) { const list = index.byRef.get(ref) ?? []; if (list.length <= 25) for (const o of list) add(o, 1 / Math.sqrt(list.length - 1 || 1), { kind: "reference", value: ref }); }
  const sim = new Map();
  for (const [w, x] of index.vec.get(id) ?? []) for (const [o, y] of index.postings.get(w) ?? []) if (o !== id) sim.set(o, (sim.get(o) ?? 0) + x * y);
  for (const [o, s] of sim) if (s >= 0.12) add(o, s, { kind: "text", value: Math.round(s * 100) });
  for (const [o, hit] of found) {
    const other = index.docs.get(o);
    if (me.correspondent && other.correspondent === me.correspondent) {
      const days = daysApart(me.date, other.date);
      add(o, days <= 45 ? 0.15 : 0.05, { kind: days <= 45 ? "senderSoon" : "sender", value: me.correspondent });
    }
    hit.score = Math.round(hit.score * 1000) / 1000;
  }
  return [...found.values()].filter((h) => h.score >= min).sort((a, b) => b.score - a.score || a.id - b.id).slice(0, limit);
}

/** Documents that fit a case: close to several of its members. */
export function suggestFor(index, memberIds, { limit = 12 } = {}) {
  const inCase = new Set(memberIds), sum = new Map();
  for (const id of memberIds) for (const h of related(index, id, { limit: 20 })) {
    if (inCase.has(h.id)) continue;
    const x = sum.get(h.id) ?? sum.set(h.id, { id: h.id, score: 0, reasons: [], via: 0 }).get(h.id);
    x.score += h.score; x.via++;
    for (const r of h.reasons) if (!x.reasons.some((y) => y.kind === r.kind)) x.reasons.push(r);
  }
  return [...sum.values()].sort((a, b) => b.score - a.score).slice(0, limit).map((x) => ({ ...x, score: Math.round(x.score * 1000) / 1000 }));
}
