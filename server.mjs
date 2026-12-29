// Documents: part of the Personal suite, served at /documents/ on the suite's port (personal/tray/server.mjs mounts `handler`).
// A private archive: every file and the database stay in the userdata folder (PersonalSuite/documents), outside any repository.
// Makes no outside request of any kind and answers this PC only.
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serveAppFile } from "../../shared/node/asset-links.mjs";
import { shield } from "../../shared/node/guard.mjs";
import { guard, makeSend } from "../../shared/node/http.mjs";
import { isLocalClient } from "../../shared/node/suite-server.mjs";
import { appData, hasFeature, personalEnv, sourceRoot as suiteSources } from "../../shared/node/instance.mjs";
import { createStore } from "./lib/db.mjs";
import { seedDemo } from "./lib/demo.mjs";
import { createRoutes } from "./lib/routes.mjs";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)));
const SHARED = resolve(ROOT, "..", "..", "shared");
const HEADER = "x-documents-app";
const fallbackSend = makeSend();
// client dossiers list the invoices of the business suite; only a suite with the feature loads them
const invoicesApp = hasFeature("dossiers") ? await import(`../../mono-backoffice/apps/invoices/server.mjs`) : null;
const bookRows = invoicesApp ? (await import("../bookkeeping/lib/routes.mjs")).invoiceRow : null;
const clients = invoicesApp ? async (profile) => (await invoicesApp.readInvoices(profile)).map((i) => bookRows(i)) : null;

/** @param {{ store?: ReturnType<typeof createStore>, sourceRoot?: string }} [o] */
export function createHandler({ store = createStore(appData("documents")), sourceRoot = personalEnv("DOCUMENTS_SOURCE_ROOT") || suiteSources() } = {}) {
  const routes = createRoutes(store, { sourceRoot, clients });
  let seeded = false;
  return async function handler(req, res) {
    if (shield(req, res)) return;
    const send = req.suite?.send ?? fallbackSend;
    try {
      // the documents are private: nothing at all for anyone but this PC
      if (!isLocalClient(req)) return send(req, res, 404, "Not found", "text/plain; charset=utf-8");
      const blocked = guard(req, { port: req.socket.localPort, header: HEADER });
      if (blocked) return send(req, res, 403, { error: blocked });
      const url = new URL(req.url, "http://x");
      let path; try { path = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, { error: "Bad address" }); }
      if (path.includes("\0") || path.split("/").includes("..")) return send(req, res, 400, { error: "Bad address" });
      if (path.startsWith("/api/")) {
        if (!seeded) { seeded = true; seedDemo(store); }
        if (await routes.dispatch(req, res, path, { send, url })) return;
        return send(req, res, 404, { error: "Not found" });
      }
      if (req.method !== "GET" && req.method !== "HEAD") return send(req, res, 405, "Method not allowed", "text/plain; charset=utf-8");
      let rel = path.replace(/^\/+/, "");
      if (!rel || rel.endsWith("/")) rel += "index.html";
      if (!/^(index\.html|js\/[\w.-]+\.mjs|css\/[\w.-]+\.css)$/.test(rel)) return send(req, res, 404, "Not found", "text/plain; charset=utf-8");
      return await serveAppFile(req, res, join(ROOT), rel, SHARED);
    } catch (e) {
      if (e?.code === "ENOENT") return send(req, res, 404, "Not found", "text/plain; charset=utf-8");
      // only the error goes to the log, never a document's content
      req.suite?.log?.error?.("documents request failed", { src: "documents", code: e?.code || e?.name });
      return send(req, res, e?.status || 500, { error: e?.status ? e.message : "Something went wrong on the server; it is in the log." });
    }
  };
}
let instance = null;
/** The suite mounts this; the store is made on the first request, not on import. */
export const handler = (req, res) => (instance ??= createHandler())(req, res);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("Documents runs inside the Personal suite: start personal/tray/Start Personal.cmd, then open the Personal suite at /documents/");
  process.exit(1);
}
