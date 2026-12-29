// What a file is (from its first bytes, never from its name alone) and the text in it. Untrusted input: sizes are capped.
import { pdfItems, pdfLines } from "../../../shared/node/pdf-text.mjs";
import { zipEntry } from "./zip.mjs";

export const MAX_FILE = 20 * 1024 * 1024;
export const MAX_TEXT = 200_000;
export const MIME = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", webp: "image/webp", txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", odt: "application/vnd.oasis.opendocument.text", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", doc: "application/msword", tif: "image/tiff" };
const OFFICE = { docx: "word/document.xml", odt: "content.xml", xlsx: "xl/workbook.xml" };
const OLE = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);

export function kindOf(buf, name = "") {
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "pdf";
  if (buf.length > 8 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))) return "png";
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpg";
  if (buf.length > 12 && buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "webp";
  if (buf.length > 8 && ["49492a00", "4d4d002a"].includes(buf.subarray(0, 4).toString("hex"))) return "tif";
  // old Word files: kept and searchable only with a transcript next to them
  if (buf.length > 512 && buf.subarray(0, 8).equals(OLE)) return /\.doc$/i.test(name) ? "doc" : null;
  if (buf.length > 30 && buf.readUInt32LE(0) === 0x04034b50) return Object.keys(OFFICE).find((k) => zipEntry(buf, OFFICE[k])) ?? null;
  const ext = /\.(txt|md)$/i.exec(name)?.[1].toLowerCase();
  if (ext && !buf.subarray(0, 8000).includes(0)) return ext;
  return null;
}

const entities = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** A sheet as lines of cell values: shared and inline strings, and plain numbers. */
function sheetText(buf) {
  const xml = (n) => zipEntry(buf, n)?.toString("utf8") ?? "";
  const words = (s) => [...s.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join("");
  const shared = xml("xl/sharedStrings.xml").split("</si>").map(words);
  const lines = [];
  for (let n = 1; n <= 20; n++) {
    for (const row of xml(`xl/worksheets/sheet${n}.xml`).split("</row>")) {
      const cells = [...row.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)].map(([, at, body = ""]) => {
        const v = /<v>([^<]*)<\/v>/.exec(body)?.[1];
        return /t="s"/.test(at) ? shared[Number(v)] ?? "" : v ?? words(body);
      }).filter(Boolean);
      if (cells.length) lines.push(cells.join("  "));
    }
  }
  return entities(lines.join("\n")).slice(0, MAX_TEXT);
}

/** { text, note }: note says why there is no text ("needsOcr" for pictures and scanned PDFs). */
export function textOf(buf, kind) {
  if (kind === "txt" || kind === "md") return { text: buf.toString("utf8").replace(/^﻿/, "").slice(0, MAX_TEXT), note: "" };
  if (kind === "xlsx") { const text = sheetText(buf); return { text, note: text.trim() ? "" : "unreadable" }; }
  if (kind in OFFICE) {
    const xml = zipEntry(buf, OFFICE[kind])?.toString("utf8") ?? "";
    // paragraph ends become lines, every other tag goes; entities last so they cannot make new tags
    const text = xml.replace(/<\/(w:p|text:p|text:h)>/g, "\n").replace(/<(w:tab|text:tab|text:s)[^>]*>/g, " ").replace(/<[^>]*>/g, "")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").slice(0, MAX_TEXT);
    return { text, note: text.trim() ? "" : "unreadable" };
  }
  if (kind !== "pdf") return { text: "", note: "needsOcr" };
  try {
    const text = pdfLines(pdfItems(buf)).map((r) => r.cells.map((c) => c.text).join("  ")).join("\n").slice(0, MAX_TEXT);
    return { text, note: text.trim().length < 20 ? "needsOcr" : "" };
  } catch (e) {
    return { text: "", note: e?.code || "unreadable" };
  }
}
