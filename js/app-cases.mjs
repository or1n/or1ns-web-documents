// Cases: documents for one matter on a timeline, suggestions, and handing them over as a ZIP.
import { html, nothing } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { tileView, badge } from "/shared/js/parts.mjs";
import { call, save } from "./api.mjs";
import { S, day, doing, fail, render } from "./ctx.mjs";
import { locale, t } from "./i18n.mjs";
import { openDoc } from "./app-docs.mjs";

export async function loadCases() {
  S.cases = (await call("GET", "cases")).items;
  if (S.caseId && !S.cases.some((c) => c.id === S.caseId)) S.caseId = null;
  S.caseId ??= S.cases[0]?.id ?? null;
  S.kase = S.caseId ? await call("GET", `cases/${S.caseId}`) : null;
}
async function pick(id) { S.caseId = id; S.suggestions = null; await doing(t("loading"), loadCases); }
const docsIn = async (body) => { await call("POST", `cases/${S.caseId}/docs`, body); await loadCases(); };

async function create(e) {
  e.preventDefault();
  const form = e.target, v = Object.fromEntries(new FormData(form));
  await doing(t("loading"), async () => {
    const { id } = await call("POST", "cases", { title: v.title, note: v.note });
    form.reset(); S.caseId = id; S.suggestions = null;
    await loadCases();
  });
}

async function addBySearch(e) {
  e.preventDefault();
  const q = String(new FormData(e.target).get("q")).trim();
  if (!q) return;
  await doing(t("loading"), async () => {
    const found = await call("GET", `docs?${new URLSearchParams({ q, limit: "200" })}`);
    const have = new Set(S.kase.docs.map((d) => d.id));
    const add = found.items.map((d) => d.id).filter((id) => !have.has(id));
    if (add.length) await docsIn({ add });
    toast(t("addedCount", { n: add.length }), { tone: "good" });
  });
}

const suggest = () => doing(t("loading"), async () => { S.suggestions = (await call("GET", `cases/${S.caseId}/suggest`)).items; });

async function removeCase() {
  if (!(await ask({ title: t("deleteCase"), text: t("deleteCaseAsk"), ok: t("deleteCase"), cancel: t("cancel"), tone: "danger" }))) return;
  await doing(t("loading"), async () => { await call("DELETE", `cases/${S.caseId}`); S.caseId = null; await loadCases(); });
}

function exportIt(e, redacted) {
  const words = String(new FormData(e.target.closest("form")).get("words")).split(",").map((w) => w.trim()).filter(Boolean).slice(0, 30);
  doing(t("loading"), () => save(`cases/${S.caseId}/export`, { redacted, words, lang: locale().slice(0, 2) }, `case-${S.caseId}${redacted ? "-redacted" : ""}.zip`));
}

const timeline = (k) => html`<div class="table-wrap table-wrap--all"><table class="ui-table data-table--fit" data-steady="x">
  <thead><tr><th>${t("date")}</th><th>${t("subject")}</th><th>${t("noteFor")}</th><th></th></tr></thead>
  <tbody>${k.docs.map((d) => html`<tr>
    <td>${day(d.date)}</td>
    <td><button type="button" class="btn btn--ghost btn--sm" @click=${() => openDoc(d.id)}>${d.title}</button><div class="muted small clamp-2">${d.correspondent}: ${d.summary}</div></td>
    <td><input class="input" aria-label=${t("noteFor")} .value=${d.caseNote} @change=${(e) => docsIn({ note: { doc: d.id, text: e.target.value } }).then(() => toast(t("saved"), { tone: "good" }), fail)}></td>
    <td><button type="button" class="btn btn--ghost btn--sm" @click=${() => docsIn({ remove: [d.id] }).then(render, fail)}>${t("remove")}</button></td>
  </tr>`)}</tbody></table></div>`;

export function casesView() {
  if (!S.cases) return html`<p class="empty">${t("loading")}</p>`;
  const k = S.kase;
  return html`
    ${tileView(t("casesTitle"), html`<div class="tile__body stack">
      ${S.cases.length ? html`<div class="cluster">${S.cases.map((c) => html`<button type="button" class=${`btn btn--sm ${c.id === S.caseId ? "btn--primary" : "btn--ghost"}`} aria-pressed=${String(c.id === S.caseId)} @click=${() => pick(c.id)}>${c.title} (${c.docs})</button>`)}</div>` : html`<p class="empty">${t("noCases")}</p>`}
      <form class="form-grid" @submit=${create}>
        <label class="field"><span class="field__label">${t("caseTitle")}</span><input class="input" name="title" required maxlength="120"></label>
        <label class="field"><span class="field__label">${t("caseNote")}</span><input class="input" name="note" maxlength="4000"></label>
        <div class="field"><button class="btn btn--primary" type="submit">${t("newCase")}</button></div>
      </form></div>`, { sub: t("casesSub") })}
    ${k ? tileView(k.title, html`<div class="tile__body stack">
      ${k.note ? html`<p class="ui-lines">${k.note}</p>` : nothing}
      <p class="muted small">${t("docsCount", { n: k.docs.length })}</p>
      ${k.docs.length ? timeline(k) : html`<p class="empty">${t("emptyCase")}</p>`}
      <form class="cluster" @submit=${addBySearch}><input class="input" name="q" aria-label=${t("addSearch")} placeholder=${t("addSearchHint")}><button class="btn btn--ghost" type="submit">${t("addSearch")}</button>
        <button type="button" class="btn btn--ghost" ?disabled=${!k.docs.length} @click=${suggest}>${t("suggest")}</button><button type="button" class="btn btn--ghost" @click=${removeCase}>${t("deleteCase")}</button></form>
      ${S.suggestions ? (S.suggestions.length ? html`<div class="table-wrap table-wrap--all"><table class="ui-table data-table--fit" data-steady="x"><tbody>${S.suggestions.map((d) => html`<tr>
          <td>${day(d.date)}</td><td><button type="button" class="btn btn--ghost btn--sm" @click=${() => openDoc(d.id)}>${d.title}</button><div class="small">${d.correspondent} ${d.reasons.map((r) => badge(t(`reason.${r.kind}`), "info"))}</div></td>
          <td><button type="button" class="btn btn--sm btn--primary" @click=${() => docsIn({ add: [d.id] }).then(() => { S.suggestions = S.suggestions.filter((x) => x.id !== d.id); render(); }, fail)}>${t("add")}</button></td></tr>`)}</tbody></table></div>` : html`<p class="empty">${t("noSuggestions")}</p>`) : nothing}
    </div>`, { sub: t("timeline") }) : nothing}
    ${k?.docs.length ? tileView(t("exportTitle"), html`<div class="tile__body"><form class="stack" @submit=${(e) => e.preventDefault()}>
      <p class="muted small">${t("redactInfo")}</p>
      <label class="field"><span class="field__label">${t("redactWords")}</span><input class="input" name="words" autocomplete="off"></label>
      <div class="cluster"><button type="button" class="btn btn--primary" @click=${(e) => exportIt(e, false)}>${t("exportFull")}</button><button type="button" class="btn btn--ghost" @click=${(e) => exportIt(e, true)}>${t("exportRedacted")}</button></div>
    </form></div>`, { sub: t("exportSub") }) : nothing}`;
}
