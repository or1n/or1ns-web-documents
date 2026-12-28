// The made-up example profile (jane-doe): invented people, numbers and amounts, imported through the real reader.
import { addDocument, readDocument } from "./importer.mjs";
import { DEMO, audit } from "./db.mjs";

const DOCS = [
  ["folder", "Besluit huurverhoging", "2025-01-14", "Woningstichting Voorbeeld", "Woningstichting Voorbeeld\nBesluit over uw huurprijs\nOns kenmerk: WS-2025-004411\nGeachte mevrouw Doe,\nWij hebben besloten dat uw huur vanaf 1 maart 2025 wordt aangepast. Uw nieuwe huurprijs is € 612,40 per maand.\nBent u het niet eens met dit besluit? Maak dan binnen 6 weken bezwaar."],
  ["inbox", "Aanvraag vergunning", "2025-02-03", "Gemeente Voorbeeldstad", "Gemeente Voorbeeldstad\nBeslissing op uw aanvraag\nOns kenmerk: GV-77-120045\nGeachte mevrouw Doe,\nWij hebben besloten uw aanvraag voor een parkeervergunning toe te kennen.\nLever uiterlijk 1 maart 2025 het ingevulde formulier in."],
  ["finance-inbox", "Loonstrook maart", "2025-03-23", "Voorbeeld BV", "Voorbeeld BV\nSalarisspecificatie periode 01-03-2025 t/m 31-03-2025\nTotaal bruto € 2.100,00\nLoonheffing € 319,75\nNetto te ontvangen € 1.780,25"],
  ["inbox", "Kassabon wasmachine", "2025-05-02", "", "Kassabon Witgoed Voorbeeldstad\nBedankt voor uw aankoop van een wasmachine op 2 mei 2025.\nTotaal € 449,00\nU heeft 2 jaar garantie."],
  ["inbox", "Voorlopige aanslag", "2025-01-08", "Belastingdienst", "Belastingdienst\nVoorlopige aanslag inkomstenbelasting 2025\nAanslagnummer: 1234.56.H.01\nU moet € 120,00 betalen. Betaal uiterlijk 28 februari 2025."],
  ["folder", "Toelichting huurverhoging", "2025-04-10", "Woningstichting Voorbeeld", "Woningstichting Voorbeeld\nToelichting op de aanpassing van uw huurprijs en over bezwaar tegen de huurverhoging. Ons kenmerk: WS-2025-004411"],
];

export function seedDemo(store) {
  const d = store.db(DEMO).db;
  if (d.prepare("SELECT count(*) n FROM doc").get().n) return;
  DOCS.forEach(([source, title, date, hint, text], i) => {
    const item = { source, sourceKey: `demo-${i}`, path: source === "folder" ? "huur/demo.txt" : "", title, date, hint, name: "demo.txt", buf: Buffer.from(text, "utf8") };
    addDocument(store, DEMO, item, readDocument(item));
  });
  const caseId = Number(d.prepare("INSERT INTO cases(title, note, createdAt) VALUES (?,?,?)").run("Huurverhoging (voorbeeld)", "Made-up example case.", new Date().toISOString()).lastInsertRowid);
  d.prepare("INSERT INTO case_doc(caseId, doc) SELECT ?, id FROM doc WHERE title IN ('Besluit huurverhoging', 'Toelichting huurverhoging')").run(caseId);
  audit(d, "demo", { n: DOCS.length });
  store.changed(DEMO);
}
