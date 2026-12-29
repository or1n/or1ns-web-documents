// One dossier per client: a case of this archive plus the client's invoices. Only a suite with the "dossiers" feature has these routes.
// The checklist says which papers the case already holds, read from the title, kind and tags of its documents.
import { s } from "../../../shared/node/schema.mjs";

/** The papers a dossier should hold, with the words (EN and NL) that show one is there. */
export const PAPERS = {
  quote: /offerte|quote|quotation/i,
  agreement: /overeenkomst|agreement|contract|opdrachtbevestiging/i,
  permission: /toestemming|permission|consent|model ?release|portretrecht|beeldrecht/i,
};
export const checklist = (docs) => Object.fromEntries(Object.entries(PAPERS).map(([k, re]) => [k, docs.some((d) => re.test(`${d.title} ${d.type} ${d.tags}`))]));

const key = (name) => String(name).trim().toLowerCase();
/** Every client (from invoices and dossiers made by hand), with the checklist and the invoices. */
export function dossierList(links, invoices, docsOf) {
  const names = new Map();
  for (const n of [...links.map((l) => l.client), ...invoices.map((i) => i.customer)]) if (key(n) && !names.has(key(n))) names.set(key(n), String(n).trim());
  return [...names.entries()].map(([k, client]) => {
    const caseId = links.find((l) => key(l.client) === k)?.caseId ?? null;
    const docs = caseId ? docsOf(caseId) : [];
    return { client, caseId, documents: docs.length, has: checklist(docs), invoices: invoices.filter((i) => key(i.customer) === k).map((i) => ({ number: i.number, state: i.state, total: i.total })) };
  }).sort((a, b) => a.client.localeCompare(b.client));
}

const TABLE = "CREATE TABLE IF NOT EXISTS dossier(client TEXT PRIMARY KEY COLLATE NOCASE, caseId INTEGER NOT NULL)";
/** Case links whose case still exists. */
function links(d) {
  if (!d.prepare("SELECT 1 AS n FROM sqlite_master WHERE type = 'table' AND name = 'dossier'").get()) return [];
  return d.prepare("SELECT x.client, x.caseId FROM dossier x JOIN cases c ON c.id = x.caseId").all();
}
const docsOf = (d) => (caseId) => d.prepare("SELECT d.title, d.type, (SELECT group_concat(tag, ' ') FROM doc_tag t WHERE t.doc = d.id) AS tags FROM case_doc c JOIN doc d ON d.id = c.doc WHERE c.caseId = ? AND d.trashed = 0").all(caseId);

/** How many clients there are and how many still miss a paper (for an overview). */
export function dossierCounts(d, invoices) {
  const list = dossierList(links(d), invoices, docsOf(d));
  return { clients: list.length, incomplete: list.filter((c) => !Object.values(c.has).every(Boolean)).length };
}

/** @param {(r: any, fn: any) => void} route @param {(profile: string) => Promise<any[]>} invoices */
export function dossierRoutes(route, invoices) {
  route({ method: "GET", path: "/api/dossiers", summary: "One dossier per client: what it holds and the client's invoices." }, async (_c, p, d) => ({ items: dossierList(links(d), await invoices(p), docsOf(d)) }));
  route({ method: "POST", path: "/api/dossiers", summary: "Make a client's dossier (a case), or give the one there is.", limit: 1024, body: s.object({ client: s.string({ min: 1, max: 120 }) }) }, (c, _p, d) => {
    const client = String(c.body.client).replace(/[\u0000-\u001f]+/g, " ").trim();
    if (!client) return { error: "Give the client a name" };
    d.exec(TABLE);
    const have = links(d).find((l) => key(l.client) === key(client));
    if (have) return { caseId: have.caseId };
    const caseId = Number(d.prepare("INSERT INTO cases(title, note, createdAt) VALUES (?,?,?)").run(client, "", new Date().toISOString()).lastInsertRowid);
    d.prepare("INSERT OR REPLACE INTO dossier(client, caseId) VALUES (?, ?)").run(client, caseId);
    return { caseId };
  });
}
