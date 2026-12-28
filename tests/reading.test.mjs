// The pure readers, on invented text.
import test from "node:test";
import assert from "node:assert/strict";
import { datesIn, isBsn, redact } from "../lib/text.mjs";
import { deadlines, fieldsOf, references, summarize } from "../lib/analyze.mjs";
import { categoryOf, correspondentOf, typeOf } from "../lib/classify.mjs";
import { makeRules } from "../lib/rules.mjs";
import { related, buildIndex, suggestFor } from "../lib/related.mjs";
import { kindOf, textOf } from "../lib/extract.mjs";
import { zip } from "../lib/zip.mjs";

// 111222333 passes the 11-test and is the usual made-up example number
test("dates in Dutch, numeric and ISO form; wrong ones are ignored", () => {
  assert.deepEqual(datesIn("3 maart 2025, 04-05-2025, 2025-06-07, 31-02-2025").map((d) => d.date), ["2025-03-03", "2025-05-04", "2025-06-07"]);
});

test("identity, bank, mail and chosen words are hidden", () => {
  assert.ok(isBsn("111222333"));
  const out = redact("BSN 111222333, rekening NL91 ABNA 0417 1643 00, jan@voorbeeld.nl, Jane Doe, order 123456789", ["Jane Doe"]);
  assert.equal(out, "BSN [BSN], rekening [IBAN], [email], […], order 123456789");
});

test("deadlines: a given date and a term counted from the document date", () => {
  const list = deadlines("Lever uiterlijk 1 maart 2025 uw formulier in bij ons kantoor. Bent u het niet eens? Maak dan binnen 6 weken bezwaar tegen dit besluit.", "2025-02-03");
  assert.deepEqual(list.map((d) => [d.date, d.kind]), [["2025-03-01", "send"], ["2025-03-17", "objection"]]);
});

test("reference numbers, never a BSN", () => {
  const refs = references("Ons kenmerk: AB-2025-0042\nKlantnummer: 111222333\n");
  assert.deepEqual(refs.map((r) => r.value), ["AB-2025-0042"]);
});

test("fields of a pay slip and a receipt, in cents", () => {
  assert.deepEqual(fieldsOf("payslip", "Totaal bruto € 2.000,00\nLoonheffing 300,50\nNetto te ontvangen € 1.699,50"), { gross: 200000, net: 169950, tax: 30050 });
  assert.deepEqual(fieldsOf("receipt", "Totaal € 49,95\n2 jaar garantie"), { total: 4995, warrantyMonths: 24 });
});

test("sender, type and category follow from the text", () => {
  assert.equal(correspondentOf({ text: "Gemeente Voorbeeldstad, over uw aanvraag" }), "Gemeente");
  assert.equal(typeOf({ title: "Loonstrook maart" }), "payslip");
  assert.equal(typeOf({ title: "Opvragen loonstrook", source: "inbox" }), "letter");
  assert.equal(categoryOf({ correspondent: "Gemeente" }).subcategory, "municipality");
  assert.equal(categoryOf({ type: "payslip" }).category, "work");
  assert.equal(categoryOf({ text: "brief van het ziekenhuis" }).category, "health");
});

test("your own rules add senders, categories and message sources", () => {
  const rules = makeRules({
    categories: { club: ["letters", "messages"], other: ["other"] },
    senders: [["Example Club", "example club"]],
    rules: [
      { source: "club-messages", category: "club", subcategory: "messages", why: "a club message" },
      { correspondent: "Example Club", category: "club", subcategory: "letters", why: "from the club ({type})" },
    ],
    sources: [{ name: "club-messages", kind: "json-messages", path: "club/messages.json", hint: "Example Club" }],
  });
  assert.equal(correspondentOf({ path: "Example Club/maart.pdf" }, rules), "Example Club");
  assert.equal(typeOf({ source: "club-messages" }, rules), "message");
  assert.deepEqual(categoryOf({ correspondent: "Example Club" }, rules), { category: "club", subcategory: "letters", why: "from the club (letter)" });
});

test("the summary is made of sentences from the text, with numbers hidden", () => {
  const s = summarize("Geachte heer, hierbij onze brief over uw aanvraag. Wij hebben besloten dat u € 100,00 per maand ontvangt op NL91ABNA0417164300. Met vriendelijke groet van ons allemaal.");
  assert.match(s, /Wij hebben besloten/);
  assert.doesNotMatch(s, /NL91|vriendelijke/);
});

test("related documents share a reference or words, with the reason", () => {
  const doc = (id, text, refs = [], correspondent = "Voorbeeld", date = "2025-01-01") => ({ id, title: "", text, refs, correspondent, date, category: "housing" });
  const index = buildIndex([doc(1, "huurachterstand terugbetaling termijnen", ["X1"]), doc(2, "huurverlaging", ["X1"]), doc(3, "huurachterstand terugbetaling termijnen verlaagd"), doc(4, "wasmachine garantie", [], "Winkel")]);
  const hits = related(index, 1);
  assert.deepEqual(hits.map((h) => h.id).sort(), [2, 3]);
  assert.ok(hits.find((h) => h.id === 2).reasons.some((r) => r.kind === "reference"));
  assert.ok(suggestFor(index, [1, 2]).some((h) => h.id === 3));
});

test("Word and OpenDocument text is read from the archive inside", () => {
  const odt = zip([{ name: "content.xml", data: "<office:text><text:p>Gesprek &amp; advies</text:p><text:p>Tweede regel</text:p></office:text>" }]);
  assert.equal(kindOf(odt, "x.odt"), "odt");
  assert.equal(textOf(odt, "odt").text, "Gesprek & advies\nTweede regel\n");
  assert.equal(kindOf(zip([{ name: "other.xml", data: "x" }]), "x.docx"), null);
});

test("spreadsheets give their cells; TIFF pictures and old Word files are recognised", () => {
  const xlsx = zip([{ name: "xl/workbook.xml", data: "<workbook/>" }, { name: "xl/sharedStrings.xml", data: "<sst><si><t>Huur &amp; lasten</t></si></sst>" },
    { name: "xl/worksheets/sheet1.xml", data: '<sheetData><row><c r="A1" t="s"><v>0</v></c><c r="B1"/><c r="C1"><v>12</v></c></row></sheetData>' }]);
  assert.equal(kindOf(xlsx, "x.xlsx"), "xlsx");
  assert.equal(textOf(xlsx, "xlsx").text, "Huur & lasten  12");
  assert.equal(kindOf(Buffer.from("49492a0008000000ff", "hex"), "x.tif"), "tif");
  const ole = Buffer.concat([Buffer.from("d0cf11e0a1b11ae1", "hex"), Buffer.alloc(600)]);
  assert.equal(kindOf(ole, "x.doc"), "doc");
  assert.equal(kindOf(ole, "x.msi"), null);
});
