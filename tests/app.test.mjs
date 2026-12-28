// Store, import, backup and routes, all on made-up files in a temporary folder.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { createStore } from "../lib/db.mjs";
import { commitImport, previewImport } from "../lib/importer.mjs";
import { loadRules } from "../lib/rules.mjs";
import { scanSources } from "../lib/sources.mjs";
import { newReport, summarizeSkipped } from "../lib/report.mjs";
import { backupNow, decrypt, encrypt, restore, snapshot } from "../lib/backup.mjs";
import { unzip, zip } from "../lib/zip.mjs";
import { listDocs, ftsQuery } from "../lib/query.mjs";
import { createHandler } from "../server.mjs";

const temp = () => mkdtempSync(join(tmpdir(), "docs-test-"));

// made-up own rules, as someone would keep them in rules.json
function ownRules(root) {
  mkdirSync(join(root, "PersonalSuite", "documents"), { recursive: true });
  writeFileSync(join(root, "PersonalSuite", "documents", "rules.json"), JSON.stringify({
    categories: { work: ["store", "other"], club: ["messages"], housing: ["contract"], other: ["other"] },
    senders: [["Example Store", "example store"]],
    rules: [
      { source: "club-messages", category: "club", subcategory: "messages" },
      { correspondent: "Example Store", category: "work", subcategory: "store" },
    ],
    sources: [
      { name: "mail", kind: "mailbox", path: "mail" },
      { name: "club", kind: "folder", path: "club", hint: "Example Club" },
      { name: "club-messages", kind: "json-messages", path: "club/messages.json", hint: "Example Club" },
    ],
  }));
  return loadRules(root);
}

function sources(root) {
  const bb = join(root, "mail");
  mkdirSync(join(bb, "Inbox"), { recursive: true });
  writeFileSync(join(bb, "index.csv"), "﻿folder,date,sender,subject,was_unread,text_file,attachments,sizes,note,message_id\r\nInbox,2025-02-01,Voorbeeld,Brief over uw schuld,no,Inbox/a.txt,,,,m-1\r\nInbox,2025-02-02,Voorbeeld,Kopie,no,Inbox/b.txt,,,,m-2\r\n");
  const body = "Voorbeeld Incasso\nOns kenmerk: T-000123\nUw betalingsachterstand wordt in termijnen terugbetaald, zoals eerder besproken.";
  writeFileSync(join(bb, "Inbox", "a.txt"), body);
  writeFileSync(join(bb, "Inbox", "b.txt"), body);   // the same bytes: one document
  mkdirSync(join(root, "documents-inbox", "Example Store"), { recursive: true });
  writeFileSync(join(root, "documents-inbox", "Example Store", "Loonstrook mei.txt"), "Salarisspecificatie\nNetto te ontvangen € 10,00");
  mkdirSync(join(root, "club", "_raw"), { recursive: true });
  writeFileSync(join(root, "club", "_raw", "skip.txt"), "not this one");
  return ownRules(root);
}

test("import: preview saves nothing, commit once, a second run adds nothing, corrections are kept", () => {
  const dir = temp(), root = temp();
  const rules = sources(root);
  const store = createStore(dir), items = scanSources(root);
  assert.equal(items.length, 3);
  const before = previewImport(store, "test", items, new Map(), rules);
  assert.equal(before.rows.length, 2);
  assert.equal(store.db("test").db.prepare("SELECT count(*) n FROM doc").get().n, 0);
  const slip = before.rows.find((r) => r.type === "payslip");
  assert.equal(slip.subcategory, "store");
  const out = commitImport(store, "test", items, { edits: { [slip.key]: { title: "Mei", category: "work", subcategory: "other" } } }, rules);
  assert.deepEqual([out.added, out.merged], [2, 1]);
  assert.deepEqual(commitImport(store, "test", items, {}, rules), { added: 0, merged: 0, skipped: 0 });
  assert.equal(previewImport(store, "test", items, new Map(), rules).rows.length, 0);
  const d = store.db("test").db;
  assert.equal(listDocs(d, { q: "betalingsacht" }).total, 1);
  assert.equal(listDocs(d, { category: "work", subcategory: "other" }).items[0].title, "Mei");
  const count = (p) => listDocs(d, p).total;
  assert.equal(count({ category: ["work", "club"] }), count({ category: "work" }) + count({ category: "club" }), "several categories match any of them");
  assert.equal(count({ category: ["work", "club"], subcategory: ["work/other"] }), 1 + count({ category: "club" }), "a category without a chosen subcategory stays whole");
  const titles = listDocs(d, { sort: "title", dir: "asc" }).items.map((x) => x.title);
  assert.deepEqual(titles, [...titles].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" })));
  assert.equal(count({ sort: "id; DROP TABLE doc", year: ["1900", "1901"] }), 0);
  assert.equal(ftsQuery('a" OR * ('), '"a"* "OR"*');
  store.close();
  rmSync(dir, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
});

test("backup: plain and encrypted copies restore; a wrong passphrase fails", () => {
  const dir = temp(), root = temp(), target = join(temp(), "back"), store = createStore(dir);
  const rules = sources(root);
  commitImport(store, "test", scanSources(root), {}, rules);
  const name = backupNow(store, "test");
  assert.ok(existsSync(join(store.folder("test"), "backups", name)));
  const secret = encrypt(snapshot(store, "test"), "a long made-up passphrase");
  assert.throws(() => decrypt(secret, "another passphrase!!"));
  assert.ok(restore(secret, target, "a long made-up passphrase") >= 3);
  assert.ok(existsSync(join(target, "documents.db")));
  assert.throws(() => restore(secret, target, "a long made-up passphrase"), /not empty/);
  assert.throws(() => unzip(zip([{ name: "../x", data: "x" }])), /Unsafe/);
  store.close();
});

test("routes: example profile, search, correction, case export with redaction, this PC only", async () => {
  const dir = temp(), root = temp(), store = createStore(dir);
  const handler = createHandler({ store, sourceRoot: root });
  const server = createServer((req, res) => handler(req, res));
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const agent = { "User-Agent": "Mozilla/5.0 test", "x-documents-app": "1", "Content-Type": "application/json" };
  const get = async (p, headers = {}) => fetch(base + p, { headers: { ...agent, ...headers } });
  const send = async (method, p, body) => fetch(base + p, { method, headers: agent, body: JSON.stringify(body) });
  try {
    const list = await (await get("/api/docs?q=huurprijs")).json();
    assert.ok(list.total >= 2);
    const id = list.items[0].id;
    const one = await (await get(`/api/docs/${id}`)).json();
    assert.ok(one.title && !("sha256" in one));
    assert.equal((await send("PUT", `/api/docs/${id}`, { note: "kijk dit na", tags: ["Huur"] })).status, 200);
    assert.deepEqual((await (await get(`/api/docs/${id}`)).json()).tags, ["huur"]);
    assert.equal((await get(`/api/docs/${id}/file`)).status, 200);
    const cases = await (await get("/api/cases")).json();
    const zipped = await send("POST", `/api/cases/${cases.items[0].id}/export`, { redacted: true, words: ["Doe"] });
    assert.equal(zipped.headers.get("content-type"), "application/zip");
    const files = unzip(Buffer.from(await zipped.arrayBuffer()));
    assert.ok(files.length >= 3 && files.every((f) => f.name.endsWith(".txt") || f.name === "00_contents.md"));
    assert.ok(files.every((f) => !f.data.toString("utf8").includes("Doe,")));
    assert.equal((await send("POST", "/api/upload", { name: "x.txt", data: "aGVsbG8=" })).status, 400);   // the example profile takes no files
    assert.equal((await get("/api/docs?profile=../x")).status, 404);
    assert.equal((await get("/api/docs", { "X-Forwarded-For": "203.0.113.9" })).status, 404);
    assert.equal((await get("/lib/db.mjs")).status, 404);
    const log = await (await get("/api/audit")).json();
    assert.ok(log.items.some((a) => a.action === "exportRedacted"));
    assert.equal((await send("POST", "/api/profiles", { name: "Test Persoon" })).status, 200);
    assert.equal((await send("POST", "/api/upload?profile=test-persoon", { name: "bon.txt", data: Buffer.from("Kassabon Totaal € 5,00").toString("base64") })).status, 200);
  } finally {
    server.closeAllConnections(); server.close(); store.close();
  }
});

test("a message export: one document per message, and only new messages on a second run", () => {
  const dir = temp(), root = temp(), store = createStore(dir), file = join(root, "club", "messages.json");
  const rules = ownRules(root);
  mkdirSync(join(root, "club"), { recursive: true });
  const one = { p: 1, i: 1, title: "Voorbeeldbericht", text: "Made-up message about a membership." };
  writeFileSync(file, JSON.stringify({ saved: "x", messages: [one] }));
  assert.equal(commitImport(store, "test", scanSources(root), {}, rules).added, 1);
  writeFileSync(file, JSON.stringify({ saved: "y", messages: [{ ...one, i: 2, title: "Nieuw", text: "Another made-up message." }, { ...one, i: 3 }] }));
  const items = scanSources(root);
  assert.equal(previewImport(store, "test", items.filter((x) => x.source === "club-messages"), new Map(), rules).rows.length, 1);
  assert.equal(commitImport(store, "test", items.filter((x) => x.source === "club-messages"), {}, rules).added, 1);
  assert.equal(listDocs(store.db("test").db, { category: "club", subcategory: "messages" }).total, 2);
  store.close();
  rmSync(dir, { recursive: true, force: true }); rmSync(root, { recursive: true, force: true });
});

test("own extra folder: folder names decide the category, a transcript makes a scan searchable", () => {
  const dir = temp(), root = temp(), extra = temp(), home = join(root, "PersonalSuite", "documents"), store = createStore(dir);
  mkdirSync(join(extra, "residence", "contract"), { recursive: true });
  mkdirSync(join(home, "transcripts"), { recursive: true });
  const scan = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x01]);
  writeFileSync(join(extra, "residence", "contract", "scan.jpg"), scan);
  writeFileSync(join(home, "sources.json"), JSON.stringify({ folders: [extra] }));
  writeFileSync(join(home, "transcripts", createHash("sha256").update(scan).digest("hex") + ".txt"), "Invented tenancy agreement for a test.");
  assert.equal(commitImport(store, "test", scanSources(root)).added, 1);
  const d = store.db("test").db;
  assert.equal(listDocs(d, { q: "tenancy", category: "housing", subcategory: "contract" }).total, 1);
  store.close();
  for (const p of [dir, root, extra]) rmSync(p, { recursive: true, force: true });
});

test("nothing is left out silently: other file types, broken indexes and message files are reported", () => {
  const root = temp(), extra = temp(), home = join(root, "PersonalSuite", "documents"), rules = ownRules(root);
  mkdirSync(join(root, "mail"), { recursive: true });
  mkdirSync(join(root, "club"), { recursive: true });
  mkdirSync(home, { recursive: true });
  writeFileSync(join(root, "mail", "index.csv"), "not,the,index\n1,2,3\n");
  writeFileSync(join(root, "club", "messages.json"), "{half");
  writeFileSync(join(extra, "a.json"), "{}");
  writeFileSync(join(extra, "b.eml"), "x");
  writeFileSync(join(extra, "c.eml"), "x");
  writeFileSync(join(home, "sources.json"), JSON.stringify({ folders: [extra, join(extra, "gone")] }));
  const report = newReport();
  scanSources(root, rules, report);
  assert.deepEqual(report.problems.map((p) => `${p.source}:${p.name}:${p.reason}`).filter((p) => !p.startsWith("club:")).sort(),
    [`folder:gone:missing`, "club-messages:messages.json:broken", "mail:index.csv:broken"].sort());
  const { total, groups } = summarizeSkipped(report.skipped.filter((f) => f.source === "folder"));
  assert.equal(total, 3);
  assert.deepEqual(groups.map((g) => [g.type, g.reason, g.n]), [[".eml", "type", 2], [".json", "type", 1]]);
  writeFileSync(join(home, "sources.json"), "{half");
  const again = newReport();
  scanSources(root, rules, again);
  assert.ok(again.problems.some((p) => p.name === "sources.json" && p.reason === "broken"));
  rmSync(root, { recursive: true, force: true }); rmSync(extra, { recursive: true, force: true });
});
