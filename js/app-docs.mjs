// The list with search and filters, and one document beside it.
import { html, nothing } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { choiceFilter, sortButtons } from "/shared/js/choice-filter.mjs";
import { tileView, badge } from "/shared/js/parts.mjs";
import { call, fileUrl, profile } from "./api.mjs";
import { S, categoryName, subName, catName, day, doing, euro, fail, marked, render } from "./ctx.mjs";
import { t } from "./i18n.mjs";
import { hubNames } from "/shared/js/hub-names.mjs";

let turn = 0;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let timer;
// a filter is one text or a list of texts; a list goes out as a repeated parameter
const query = (more = 0) => new URLSearchParams([...Object.entries(S.filters).flatMap(([k, v]) => [v].flat().filter(Boolean).map((x) => [k, x])), ["offset", String(more)], ["limit", "50"]]);

export async function loadList(append = false) {
  const mine = ++turn;
  const at = append ? S.list.items.length : 0;
  const out = await call("GET", `docs?${query(at)}`);
  if (mine !== turn) return;
  S.list = { total: out.total, items: append ? [...S.list.items, ...out.items] : out.items };
}
export const loadFacets = async () => { S.facets = await call("GET", "facets"); };

function setFilter(key, value, wait = 0) {
  S.filters[key] = value;
  if (key === "category") S.filters.subcategory = (S.filters.subcategory ?? []).filter((s) => value.includes(s.split("/")[0]));
  clearTimeout(timer);
  timer = setTimeout(() => loadList().then(render, fail), wait);
}

export async function openDoc(id) {
  try {
    const [doc, rel] = await Promise.all([call("GET", `docs/${id}`), call("GET", `docs/${id}/related`)]);
    S.sel = { ...doc, related: rel.items };
    S.editing = false; S.tab = "docs";
    render();
    document.getElementById("detail")?.scrollIntoView({ block: "nearest" });
  } catch (e) { fail(e); }
}

const unfolded = new Set();
/** One row of buttons for a filter; nothing pressed means everything. */
function choose(label, key, options, multi = true) {
  if (!options.length) return nothing;
  return choiceFilter({ label, options, multi, chosen: [S.filters[key] ?? []].flat(), all: t("all"), more: t("showMore"), fewer: t("showFewer"), limit: 12, open: unfolded.has(key),
    onOpen: (open) => { if (open) unfolded.add(key); else unfolded.delete(key); render(); }, onChange: (list) => { setFilter(key, list); render(); } });
}

const counted = (rows, name = (k) => k) => rows.map((x) => ({ value: String(x.k), label: name(x.k), count: x.n }));

function sorting() {
  const f = S.filters, searching = !!f.q?.trim();
  const value = f.sort ? { by: f.sort, dir: f.dir } : searching ? { by: "best", dir: "desc" } : f.due === "1" ? { by: "due", dir: "asc" } : { by: "date", dir: "desc" };
  const options = [...(searching ? [{ value: "best", label: t("bestMatch") }] : []), { value: "date", label: t("date"), dir: "desc" }, { value: "correspondent", label: t("sender") }, { value: "title", label: t("subject") }, ...(S.facets.due ? [{ value: "due", label: t("due") }] : [])];
  return sortButtons({ label: t("sortBy"), options, value, asc: t("ascending"), desc: t("descending"),
    onChange: ({ by, dir }) => { f.sort = by === "best" ? "" : by; f.dir = by === "best" ? "" : dir; setFilter("sort", f.sort); render(); } });
}

/** Says when a filter holds only the most used values. */
const cut = (label, shown, total) => (total > shown ? html`<p class="small muted">${t("filterCut", { label, shown, total })}</p>` : nothing);

function filters() {
  const f = S.facets;
  const perCategory = new Map();
  for (const c of f.categories) perCategory.set(c.category, (perCategory.get(c.category) ?? 0) + c.n);
  const chosen = [S.filters.category ?? []].flat();
  const subs = f.categories.filter((c) => chosen.includes(c.category)).map((c) => ({ value: `${c.category}/${c.subcategory}`, label: chosen.length > 1 ? categoryName(c.category, c.subcategory) : subName(c.subcategory), count: c.n }));
  const active = Object.entries(S.filters).some(([k, v]) => !["q", "sort", "dir"].includes(k) && [v].flat().some(Boolean));
  return html`<div class="stack">
    ${choose(t("category"), "category", [...perCategory].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ value: c, label: catName(c), count: n })))}
    ${choose(t("sub"), "subcategory", subs)}
    ${choose(t("year"), "year", counted([...f.years].sort((a, b) => String(b.k).localeCompare(String(a.k)))))}
    ${choose(t("sender"), "correspondent", counted(f.correspondents))}
    ${cut(t("sender"), f.correspondents.length, f.correspondentTotal)}
    ${choose(t("type"), "type", counted(f.types, (k) => t(`kindOfDoc.${k}`)))}
    ${choose(t("tag"), "tag", counted(f.tags))}
    ${cut(t("tag"), f.tags.length, f.tagTotal)}
    ${sorting()}
    <div class="cluster">
      <label class="check"><input type="checkbox" .checked=${S.filters.due === "1"} @change=${(e) => setFilter("due", e.target.checked ? "1" : "")}> ${t("onlyDue")} (${f.due})</label>
      ${f.trashed ? html`<label class="check"><input type="checkbox" .checked=${S.filters.trash === "1"} @change=${(e) => setFilter("trash", e.target.checked ? "1" : "")}> ${t("inBin")} (${f.trashed})</label>` : nothing}
      ${active ? html`<button type="button" class="btn btn--ghost btn--sm" @click=${() => { const { q, sort, dir } = S.filters; S.filters = { q, sort, dir }; setFilter("q", q ?? ""); render(); }}>${t("clearFilters")}</button>` : nothing}
    </div>
  </div>`;
}

export const rows = (items, extra = null) => html`<div class="table-wrap table-wrap--all"><table class="ui-table data-table--fit" data-steady="x">
  <thead><tr><th>${t("date")}</th><th>${t("subject")}</th><th>${extra ? "" : t("due")}</th></tr></thead>
  <tbody>${items.map((d) => html`<tr>
    <td>${day(d.date)}</td>
    <td><button type="button" class="btn btn--ghost btn--sm" aria-pressed=${String(S.sel?.id === d.id)} @click=${() => openDoc(d.id)}>${d.title}</button>
      <div class="muted small clamp-2">${d.snippet ? marked(d.snippet) : d.summary}</div>
      <div class="small">${d.correspondent} ${badge(categoryName(d.category, d.subcategory))} ${d.reasons?.map((r) => badge(t(`reason.${r.kind}`), "info"))}</div></td>
    <td>${extra ? extra(d) : d.due && !d.dueDone ? badge(day(d.due), "warn") : ""}</td>
  </tr>`)}</tbody></table></div>`;

function listSection() {
  const l = S.list;
  return tileView(t("searchTitle"), html`<div class="tile__body stack">
    <input class="input" type="search" autocomplete="off" aria-label=${t("searchHint")} placeholder=${t("searchHint")} .value=${S.filters.q ?? ""} @input=${(e) => setFilter("q", e.target.value, 250)}>
    ${filters()}
    <p class="muted small" role="status">${t("results", { n: l.total })}</p>
    ${l.items.length ? rows(l.items) : html`<p class="empty">${S.facets.total ? t("noResults") : t("emptyArchive")}</p>`}
    ${l.items.length < l.total ? html`<button type="button" class="btn btn--ghost" @click=${() => loadList(true).then(render, fail)}>${t("more")}</button>` : nothing}
  </div>`, { sub: t("searchSub") });
}

async function change(body, done = t("saved")) {
  await call("PUT", `docs/${S.sel.id}`, body);
  toast(done, { tone: "good" });
  await Promise.all([loadList(), loadFacets()]);
  await openDoc(S.sel.id);
}

async function trash(doc, trashed) {
  try {
    await call("POST", `docs/${doc.id}/trash`, { trashed });
    S.sel = null;
    await Promise.all([loadList(), loadFacets()]);
    render();
    if (trashed) toast(t("binned"), { action: { label: t("undo"), run: () => trash(doc, false) } });
  } catch (e) { fail(e); }
}

async function toCase(doc) {
  const { items } = await call("GET", "cases");
  if (!items.length) return toast(t("noCaseYet"));
  const answer = await ask({ title: t("chooseCase"), list: items.map((c, i) => `${i + 1}. ${c.title}`), input: { type: "number", value: 1, label: t("chooseCase") }, ok: t("add"), cancel: t("cancel") });
  const pick = items[Number(answer) - 1];
  if (!pick) return;
  await call("POST", `cases/${pick.id}/docs`, { add: [doc.id] });
  toast(t("added"), { tone: "good" });
  S.cases = null;
  await openDoc(doc.id);
}

function editForm(d) {
  const send = (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(e.target));
    const [category, subcategory] = String(v.cat).split("/");
    doing(t("loading"), () => change({ title: v.title, date: v.date, due: v.due, correspondent: v.correspondent, type: v.type, note: v.note, category, subcategory, tags: String(v.tags).split(",") }));
  };
  hubNames(() => profile);
  return html`<form class="stack" @submit=${send}><div class="form-grid">
    <label class="field"><span class="field__label">${t("subject")}</span><input class="input" name="title" .value=${d.title} required></label>
    <label class="field"><span class="field__label">${t("correspondent")}</span><input class="input" name="correspondent" list="hub-parties" .value=${d.correspondent}></label>
    <label class="field"><span class="field__label">${t("date")}</span><input class="input" type="date" name="date" .value=${d.date ?? ""}></label>
    <label class="field"><span class="field__label">${t("due")}</span><input class="input" type="date" name="due" .value=${d.due ?? ""}></label>
    <label class="field"><span class="field__label">${t("category")}</span><select class="select" name="cat">
      ${Object.entries(S.facets.taxonomy).flatMap(([c, subs]) => subs.map((s) => html`<option value=${`${c}/${s}`} ?selected=${c === d.category && s === d.subcategory}>${categoryName(c, s)}</option>`))}</select></label>
    <label class="field"><span class="field__label">${t("type")}</span><select class="select" name="type">${S.facets.typeList.map((x) => html`<option value=${x} ?selected=${x === d.type}>${t(`kindOfDoc.${x}`)}</option>`)}</select></label>
    <label class="field"><span class="field__label">${t("tags")}</span><input class="input" name="tags" .value=${d.tags.join(", ")}></label>
    <label class="field"><span class="field__label">${t("note")}</span><textarea class="input" name="note" rows="3" .value=${d.note}></textarea></label>
  </div><div class="cluster"><button class="btn btn--primary" type="submit">${t("saveBtn")}</button><button class="btn btn--ghost" type="button" @click=${() => { S.editing = false; render(); }}>${t("cancel")}</button></div></form>`;
}

const fieldValue = (k, v) => (["gross", "net", "tax", "total", "amount"].includes(k) ? euro(v) : String(v));

function detail() {
  const d = S.sel;
  return tileView(d.title, html`<div class="tile__body stack" id="detail">
    <div class="cluster">
      <a class="btn btn--primary btn--sm" href=${fileUrl(d.id)} target="_blank" rel="noopener">${t("openFile")}</a>
      <button type="button" class="btn btn--ghost btn--sm" @click=${() => { S.editing = !S.editing; render(); }}>${t("edit")}</button>
      <button type="button" class="btn btn--ghost btn--sm" @click=${() => toCase(d).catch(fail)}>${t("addToCase")}</button>
      <button type="button" class="btn btn--ghost btn--sm" @click=${() => trash(d, !d.trashed)}>${d.trashed ? t("fromBin") : t("toBin")}</button>
      <button type="button" class="btn btn--ghost btn--sm" @click=${() => { S.sel = null; render(); }}>${t("close")}</button>
    </div>
    <p>${badge(categoryName(d.category, d.subcategory))} ${badge(t(`kindOfDoc.${d.type}`), "info")} <span class="muted small">${day(d.date)} · ${d.correspondent}</span></p>
    <p class="muted small">${t("why", { why: d.why })}</p>
    ${S.editing ? editForm(d) : nothing}
    <h3>${t("summary")}</h3>
    <p>${d.textNote ? t("noText") : d.summary}</p>
    ${d.note ? html`<h3>${t("note")}</h3><p>${d.note}</p>` : nothing}
    ${d.deadlines.length || d.due ? html`<h3>${t("dates")}</h3>
      ${d.due ? html`<label class="check"><input type="checkbox" .checked=${!!d.dueDone} @change=${(e) => change({ dueDone: e.target.checked }).catch(fail)}> ${day(d.due)} · ${d.dueDone ? t("done") : t("notDone")}</label>` : nothing}
      <ul>${d.deadlines.map((x) => html`<li>${badge(`${t(`dueKind.${x.kind}`)}: ${day(x.date)}`, "warn")} <span class="small">${x.text}</span></li>`)}</ul>` : nothing}
    ${Object.keys(d.fields).length ? html`<h3>${t("fields")}</h3><table class="ui-table data-table--fit" data-steady="x"><tbody>${Object.entries(d.fields).map(([k, v]) => html`<tr><th>${t(`field.${k}`)}</th><td class="num">${fieldValue(k, v)}</td></tr>`)}</tbody></table>` : nothing}
    ${d.refs.length ? html`<h3>${t("refs")}</h3><ul>${d.refs.map((r) => html`<li>${r.kind}: <button type="button" class="btn btn--ghost btn--sm" @click=${() => setFilter("q", r.value)}>${r.value}</button></li>`)}</ul>` : nothing}
    ${d.cases.length ? html`<p class="small">${t("inCases")}: ${d.cases.map((c) => badge(c.title))}</p>` : nothing}
    <h3>${t("related")}</h3>
    ${d.related.length ? rows(d.related) : html`<p class="empty">${t("noRelated")}</p>`}
    ${d.text ? html`<details><summary>${t("fullText")}</summary><div class="small">${d.text.split("\n").map((line) => html`<div>${line}</div>`)}</div></details>` : nothing}
  </div>`, { sub: t("detailSub") });
}

export const docsView = () => (S.list && S.facets ? html`<div class=${S.sel ? "ui-auto-grid ui-auto-grid--wide" : "stack"}>${listSection()}${S.sel ? detail() : nothing}</div>` : html`<p class="empty">${t("loading")}</p>`);
