// Documents in English and Dutch on the shared i18n module; the language is the suite's. Importing this translates the static markup once.
import { appI18n, applyStatic, watchLang } from "/shared/js/i18n-app.mjs";
import { STRINGS } from "./i18n-strings.mjs";

export const { t, locale } = appI18n(STRINGS);
if (globalThis.document) { applyStatic(t); watchLang(); }
