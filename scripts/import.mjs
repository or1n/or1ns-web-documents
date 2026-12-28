// Import into one profile from the command line: `node scripts/import.mjs <profile> [--commit]`. Without --commit it only counts.
// The profile is made when it does not exist, a backup is written before anything is added, and only counts are printed.
import { backupNow } from "../lib/backup.mjs";
import { createStore, DEMO } from "../lib/db.mjs";
import { commitImport, previewImport } from "../lib/importer.mjs";
import { loadRules } from "../lib/rules.mjs";
import { scanSources } from "../lib/sources.mjs";
import { readLocalRoot, userDataDir } from "../../../shared/node/userdir.mjs";

const [profile, flag] = process.argv.slice(2);
if (!profile || profile === DEMO) { console.log("usage: node scripts/import.mjs <your profile> [--commit]"); process.exit(1); }
const store = createStore(userDataDir({ suite: "PersonalSuite", app: "documents" }));
const root = process.env.DOCUMENTS_SOURCE_ROOT || readLocalRoot();
const rules = loadRules(root), items = scanSources(root, rules);
const count = (rows, key) => rows.reduce((m, r) => ({ ...m, [r[key]]: (m[r[key]] ?? 0) + 1 }), {});
if (flag !== "--commit") {
  const p = previewImport(store, profile, items, new Map(), rules);
  console.log({ found: items.length, new: p.rows.length, alreadyIn: p.have, skipped: p.skipped, bySource: count(p.rows, "source"), byCategory: count(p.rows, "category"), byType: count(p.rows, "type"), noText: p.rows.filter((r) => r.textNote).length });
} else {
  const has = store.db(profile).db.prepare("SELECT count(*) n FROM doc").get().n;
  const backup = has ? backupNow(store, profile) : null;
  console.log({ backup, ...commitImport(store, profile, items, {}, rules) });
}
store.close();
