// Adding a file, the import from this PC (preview, correct, commit), backups and the log.
import { html, nothing } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { tileView } from "/shared/js/parts.mjs";
import { call, save, toBase64 } from "./api.mjs";
import { S, categoryName, day, doing, render, when } from "./ctx.mjs";
import { t } from "./i18n.mjs";
import { loadFacets, loadList, openDoc } from "./app-docs.mjs";

const changed = () => Promise.all([loadFacets(), loadList()]);

async function upload(e) {
  e.preventDefault();
  const form = e.target, file = form.file.files[0];
  if (!file) return toast(t("chooseFile"), { tone: "warn" });
  let id = null;
  await doing(t("loading"), async () => {
    const out = await call("POST", "upload", { name: file.name, data: await toBase64(file) });
    toast(out.added ? t("uploadDone") : t("uploadKnown"), { tone: "good" });
    id = out.id; form.reset();
    await changed();
  });
  if (id) { /** @type {HTMLElement} */ (document.querySelector('.tab[data-view="docs"]')).click(); await openDoc(id); }
}

const look = () => doing(t("looking"), async () => { S.preview = await call("GET", "import/preview?limit=200"); S.edits = {}; S.leave = new Set(); });
const commit = () => doing(t("importing"), async () => {
  const out = await call("POST", "import/commit", { edits: S.edits, leave: [...S.leave] });
  S.preview = null;
  toast(t("imported", out), { tone: "good", timeout: 0 });
  await changed();
});
const edit = (key, patch) => { S.edits[key] = { ...S.edits[key], ...patch }; };

function previewRows(p) {
  const taxonomy = Object.entries(S.facets.taxonomy);
  return html`<p>${t("importFound", p)}</p>
  <div class="table-wrap table-wrap--all"><table class="ui-table data-table--fit" data-steady="x">
    <thead><tr><th>${t("take")}</th><th>${t("date")}</th><th>${t("subject")}</th><th>${t("category")}</th></tr></thead>
    <tbody>${p.rows.map((r) => html`<tr>
      <td><input type="checkbox" aria-label=${`${t("take")}: ${r.title}`} .checked=${!S.leave.has(r.key)} @change=${(e) => (e.target.checked ? S.leave.delete(r.key) : S.leave.add(r.key))}></td>
      <td><input class="input" type="date" aria-label=${t("date")} .value=${r.date ?? ""} @change=${(e) => edit(r.key, { date: e.target.value })}></td>
      <td><input class="input" aria-label=${t("subject")} .value=${r.title} @change=${(e) => edit(r.key, { title: e.target.value })}><div class="muted small">${r.correspondent} · ${t(`kindOfDoc.${r.type}`)} · ${day(r.date)}</div></td>
      <td><select class="select" aria-label=${t("category")} @change=${(e) => { const [category, subcategory] = e.target.value.split("/"); edit(r.key, { category, subcategory }); }}>
        ${taxonomy.flatMap(([c, subs]) => subs.map((s) => html`<option value=${`${c}/${s}`} ?selected=${c === r.category && s === r.subcategory}>${categoryName(c, s)}</option>`))}</select></td>
    </tr>`)}</tbody></table></div>
  ${p.total > p.rows.length ? html`<p class="muted small">${t("showing", { n: p.rows.length })}</p>` : nothing}
  <div class="cluster"><button type="button" class="btn btn--primary" ?disabled=${!!S.busy} @click=${commit}>${t("importGo")}</button></div>`;
}

/** What the last look left out: sources with a problem, then skipped files by type and reason. */
function leftOut(p) {
  const problems = p.problems ?? [], skipped = p.notTaken ?? { total: 0, groups: [] };
  return html`${problems.length ? html`<h3>${t("sourceProblems")}</h3><ul>${problems.map((x) => html`<li>${x.source} · ${x.name}: ${t(`sourceReason.${x.reason}`)}</li>`)}</ul>` : nothing}
    ${skipped.total ? html`<h3>${t("notImported", { n: skipped.total })}</h3><ul>${skipped.groups.map((g) => html`<li>${g.type || t("noType")} · ${t(`leftReason.${g.reason}`)}: ${g.n}<div class="muted small">${g.names.join(", ")}${g.n > g.names.length ? " …" : ""}</div></li>`)}</ul>` : nothing}`;
}

export function importView() {
  if (!S.facets) return html`<p class="empty">${t("loading")}</p>`;
  if (S.facets.demo) return html`<p class="empty">${t("demoImport")}</p>`;
  const p = S.preview;
  return html`
    ${tileView(t("uploadTitle"), html`<div class="tile__body"><form class="cluster" @submit=${upload}>
      <input class="input" type="file" name="file" aria-label=${t("file")} accept=".pdf,.docx,.odt,.png,.jpg,.jpeg,.webp,.txt,.md,.xlsx,.doc,.tif"><button class="btn btn--primary" type="submit" ?disabled=${!!S.busy}>${t("upload")}</button>
    </form></div>`, { sub: t("uploadSub") })}
    ${tileView(t("importTitle"), html`<div class="tile__body stack">
      <div class="cluster"><button type="button" class="btn btn--ghost" ?disabled=${!!S.busy} @click=${look}>${t("look")}</button></div>
      ${p ? (p.total ? previewRows(p) : html`<p class="empty">${t("importNone", p)}</p>`) : nothing}
      ${p ? leftOut(p) : nothing}
    </div>`, { sub: t("importSub") })}`;
}

export async function loadManage() {
  [S.backups, S.log] = await Promise.all([call("GET", "backups").then((x) => x.items), call("GET", "audit").then((x) => x.items)]);
}

async function encrypted(e) {
  e.preventDefault();
  const form = e.target, passphrase = form.pass.value;
  if (passphrase.length < 12) return toast(t("passShort"), { tone: "warn" });
  await doing(t("loading"), async () => { await save("backups/encrypted", { passphrase }, "documents.docbackup"); form.reset(); await loadManage(); });
}

export function manageView() {
  if (!S.log) return html`<p class="empty">${t("loading")}</p>`;
  return html`
    ${tileView(t("backupTitle"), html`<div class="tile__body stack">
      <div class="cluster"><button type="button" class="btn btn--primary" ?disabled=${!!S.busy} @click=${() => doing(t("loading"), async () => { await call("POST", "backups", {}); toast(t("backupMade"), { tone: "good" }); await loadManage(); })}>${t("backupNow")}</button></div>
      ${S.backups.length ? html`<ul>${S.backups.map((b) => html`<li>${b.name} (${Math.round(b.bytes / 1024)} kB)</li>`)}</ul>` : html`<p class="empty">${t("noBackups")}</p>`}
      <form class="cluster" @submit=${encrypted}><input class="input" type="password" name="pass" autocomplete="new-password" aria-label=${t("passphrase")} placeholder=${t("passphrase")}><button class="btn btn--ghost" type="submit">${t("encrypted")}</button></form>
      <p class="muted small">${t("restoreHint")}</p>
    </div>`, { sub: t("backupSub") })}
    ${tileView(t("logTitle"), html`<div class="tile__body"><div class="table-wrap table-wrap--all"><table class="ui-table data-table--fit" data-steady="x">
      <thead><tr><th>${t("when")}</th><th>${t("what")}</th><th>${t("subject")}</th></tr></thead>
      <tbody>${S.log.map((a) => html`<tr><td>${when(a.at)}</td><td>${t(`action.${a.action}`)}</td><td>${a.title ?? (a.n > 1 ? t("docsCount", { n: a.n }) : "")}</td></tr>`)}</tbody>
    </table></div></div>`, { sub: t("logSub") })}`;
}
