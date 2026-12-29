// Documents: the page. All data and rules live on the server; these files draw and send.
import { html, draw } from "/shared/js/view.mjs";
import { ask } from "/shared/js/dialog.mjs";
import { initFeedback } from "/shared/js/feedback.mjs";
import { errorBanner } from "/shared/js/data-states.mjs";
import { initTabs } from "/shared/js/ui.mjs";
import { getProfiles, makeProfile, profile } from "./api.mjs";
import { S, fail, onRender, render } from "./ctx.mjs";
import { t } from "./i18n.mjs";
import { docsView, loadFacets, loadList } from "./app-docs.mjs";
import { casesView, loadCases } from "./app-cases.mjs";
import { importView, loadManage, manageView } from "./app-manage.mjs";
import { clientsView, loadClients } from "./app-clients.mjs";

const VIEWS = { docs: docsView, cases: casesView, clients: clientsView, import: importView, manage: manageView };
const app = document.getElementById("app");
const tabs = document.getElementById("tabs");

onRender(() => {
  // opening a document from another tab brings the Documents tab forward
  for (const b of /** @type {NodeListOf<HTMLElement>} */ (tabs.querySelectorAll(".tab"))) { const on = b.dataset.view === S.tab; b.setAttribute("aria-selected", String(on)); b.classList.toggle("is-active", on); b.tabIndex = on ? 0 : -1; }
  draw(html`
    ${S.error ? errorBanner({ message: S.error.message, onRetry: () => start() }) : ""}
    <p class="muted small" role="status" aria-live="polite">${S.busy}</p>
    ${VIEWS[S.tab]()}`, app);
});

async function open(tab) {
  S.tab = tab;
  render();
  try {
    if (tab === "cases") await loadCases();
    if (tab === "manage") await loadManage();
    if (tab === "clients") await loadClients();
  } catch (e) { fail(e); }
  render();
}

function profilesUi(list) {
  const select = /** @type {HTMLSelectElement} */ (document.getElementById("profile-pick"));
  select.replaceChildren(...list.map((p) => new Option(p, p, false, p === profile)));
  const go = (p) => { location.search = `?profile=${encodeURIComponent(p)}`; };
  select.addEventListener("change", () => go(select.value));
  document.getElementById("profile-new").addEventListener("click", async () => {
    const name = await ask({ title: t("addProfile"), input: { label: t("profileName") }, ok: t("saveBtn"), cancel: t("cancel") });
    if (name) makeProfile(name).then(go, fail);
  });
}

async function start() {
  S.error = null;
  try { await Promise.all([loadFacets(), loadList()]); } catch (e) { S.error = e; }
  render();
}

initFeedback();
initTabs(tabs, open);
render();
getProfiles().then((x) => {
  profilesUi(x.profiles);
  if (x.features?.includes("dossiers")) tabs.querySelector('[data-view="clients"]').removeAttribute("hidden");
}, fail);
start();
