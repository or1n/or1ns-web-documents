// What the views share: the state, redraw and small formatting helpers.
import { html } from "/shared/js/view.mjs";
import { toast } from "/shared/js/feedback.mjs";
import { locale, t } from "./i18n.mjs";

export const S = {
  tab: "docs", facets: null, error: null,
  filters: {}, list: null, sel: null, editing: false,
  cases: null, caseId: null, kase: null, suggestions: null,
  preview: null, edits: {}, leave: new Set(), busy: "",
  backups: null, log: null,
};

let painter = () => {};
export const onRender = (fn) => { painter = fn; };
export const render = () => painter();

export const day = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString(locale(), { day: "numeric", month: "short", year: "numeric" }) : "·");
export const euro = (cents) => new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(cents / 100);
export const when = (iso) => new Date(iso).toLocaleString(locale());
export const fail = (e) => toast(`${t("failed")}: ${e.message}`, { tone: "bad" });

/** Runs one action with a busy line, shows what went wrong, and draws again. */
export async function doing(label, fn) {
  S.busy = label; render();
  try { await fn(); } catch (e) { fail(e); } finally { S.busy = ""; render(); }
}

/** A search snippet with the found words marked (the server sends them between two control characters). */
export const marked = (s) => String(s).split("\u0002").map((part, i) => {
  if (!i) return part;
  const [hit, ...rest] = part.split("\u0003");
  return html`<mark>${hit}</mark>${rest.join("")}`;
});

// your own categories carry their names in rules.json; the rest come from the page strings
const own = (kind, key) => S.facets?.labels?.[kind]?.[key]?.[locale().slice(0, 2)];
export const catName = (c) => own("cat", c) ?? t(`cat.${c}`);
export const subName = (s) => own("subcat", s) ?? t(`subcat.${s}`);
export const categoryName = (c, s) => `${catName(c)} · ${subName(s)}`;
