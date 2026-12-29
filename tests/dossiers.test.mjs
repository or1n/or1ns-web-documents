import { test } from "node:test";
import assert from "node:assert/strict";
import { checklist, dossierList } from "../lib/dossiers.mjs";

test("the checklist reads title, kind and tags", () => {
  assert.deepEqual(checklist([{ title: "Offerte 12", type: "letter", tags: "" }, { title: "x", type: "letter", tags: "model release" }]), { quote: true, agreement: false, permission: true });
});

test("one entry per client, from invoices and hand-made dossiers", () => {
  const out = dossierList([{ client: "Example Studio", caseId: 1 }], [{ customer: "example studio ", number: "1", state: "open", total: 5 }, { customer: "Other", number: "2", state: "paid", total: 6 }], () => [{ title: "Agreement", type: "", tags: "" }]);
  assert.deepEqual(out.map((c) => [c.client, c.caseId, c.invoices.length, c.has.agreement]), [["Example Studio", 1, 1, true], ["Other", null, 1, false]]);
});
