// A case as one ZIP to hand over: contents and timeline first, then the documents, numbered. With redaction only the
// redacted text goes in (an original PDF or photo cannot be blacked out here, so it is left out).
import { redact } from "./text.mjs";
import { zip } from "./zip.mjs";

const safe = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9 ._-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 70) || "document";

/** @param {{ title: string, note: string }} kase @param {any[]} docs sorted by date @param {(doc: any) => Buffer|null} read */
export function caseBundle(kase, docs, read, { redacted = false, words = [], lang = "en" } = {}) {
  const clean = (s) => (redacted ? redact(s, words) : String(s));
  const nl = lang === "nl";
  const files = [], lines = [`# ${clean(kase.title)}`, "", clean(kase.note), "",
    nl ? "Algemene informatie, geen juridisch advies. Controleer elk document zelf." : "General information, not legal advice. Check every document yourself.", "",
    `## ${nl ? "Inhoud (op datum)" : "Contents (by date)"}`, ""];
  docs.forEach((d, i) => {
    const nr = String(i + 1).padStart(3, "0");
    const name = `${nr}_${d.date ?? "undated"}_${safe(clean(d.title))}`;
    const file = redacted ? `documents/${name}.txt` : `documents/${name}.${d.ext}`;
    const data = redacted ? Buffer.from(clean(`${d.title}\n${d.date ?? ""}\n${d.correspondent}\n\n${d.text || (nl ? "(geen leesbare tekst)" : "(no readable text)")}`), "utf8") : read(d);
    if (data) files.push({ name: file, data });
    lines.push(`${i + 1}. **${d.date ?? "?"}** ${clean(d.correspondent)}: ${clean(d.title)}  `, `   ${clean(d.summary)}  `);
    if (d.caseNote) lines.push(`   ${nl ? "Notitie" : "Note"}: ${clean(d.caseNote)}  `);
    lines.push(`   ${data ? file : nl ? "(bestand ontbreekt)" : "(file missing)"}`, "");
  });
  return zip([{ name: "00_contents.md", data: lines.join("\n") }, ...files]);
}
