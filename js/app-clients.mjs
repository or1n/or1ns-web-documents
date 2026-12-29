// Clients: one dossier per client, what it still misses and the client's invoices. Shown only where the server says so.
import { html, nothing } from "/shared/js/view.mjs";
import { tileView, badge } from "/shared/js/parts.mjs";
import { formatCents } from "/shared/js/money.mjs";
import { hubNames } from "/shared/js/hub-names.mjs";
import { call, profile } from "./api.mjs";
import { S, doing } from "./ctx.mjs";
import { locale, t } from "./i18n.mjs";

export async function loadClients() { S.clients = (await call("GET", "dossiers")).items; }

async function openDossier(client) {
  await doing(t("loading"), async () => {
    const { caseId } = await call("POST", "dossiers", { client });
    S.caseId = caseId; S.suggestions = null;
    /** @type {HTMLElement} */ (document.querySelector('.tab[data-view="cases"]')).click();
  });
}
async function create(e) {
  e.preventDefault();
  const form = e.target, client = String(new FormData(form).get("client")).trim();
  if (client) { await openDossier(client); form.reset(); }
}

const paper = (has, label) => badge(`${label}: ${t(has ? "paperThere" : "paperMissing")}`, has ? "good" : "warn");
const card = (c) => html`<div class="ui-card ui-card--pad"><p><strong data-no-translate>${c.client}</strong> <span class="muted small">${t("docsCount", { n: c.documents })}</span></p>
  <p class="cluster">${paper(c.has.quote, t("paperQuote"))}${paper(c.has.agreement, t("paperAgreement"))}${paper(c.has.permission, t("paperPermission"))}</p>
  ${c.invoices.length ? html`<ul>${c.invoices.map((i) => html`<li class="small"><span data-no-translate>${i.number}</span> · ${formatCents(i.total, locale())} · ${t(`invoiceState.${i.state}`)}</li>`)}</ul>` : nothing}
  <p><button class="btn btn--sm" type="button" @click=${() => openDossier(c.client)}>${t(c.caseId ? "openDossier" : "makeDossier")}</button></p></div>`;

export const clientsView = () => (hubNames(() => profile), tileView(t("tabClients"), html`
  <form class="ui-form" @submit=${create}><label class="field"><span class="field__label">${t("newClient")}</span><input class="input" name="client" maxlength="120" list="hub-parties" required></label><p><button class="btn btn--sm" type="submit">${t("makeDossier")}</button></p></form>
  ${S.clients?.length ? html`<div class="ui-stack">${S.clients.map(card)}</div>` : html`<p class="empty">${t("noClients")}</p>`}`, { sub: t("clientsSub") }));
