// Calls to the server (relative paths, so no port is written here).
import { t } from "./i18n.mjs";

const HDR = { "Content-Type": "application/json", "x-documents-app": "1" };
export const profile = new URLSearchParams(location.search).get("profile") || await fetch("api/profiles").then((r) => r.json()).then((j) => j.default).catch(() => "jane-doe");
const address = (path) => `api/${path}${path.includes("?") ? "&" : "?"}profile=${encodeURIComponent(profile)}`;

async function fail(r) {
  const j = await r.json().catch(() => ({}));
  return Object.assign(new Error(j.error || j.detail || t("serverAnswered", { status: r.status })), { status: r.status });
}

export async function call(method, path, body) {
  const r = await fetch(address(path), { method, headers: HDR, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw await fail(r);
  return r.json();
}

/** A POST whose answer is a file: it is saved by the browser. */
export async function save(path, body, name) {
  const r = await fetch(address(path), { method: "POST", headers: HDR, body: JSON.stringify(body) });
  if (!r.ok) throw await fail(r);
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileUrl = (id) => address(`docs/${id}/file`);
export const getProfiles = () => fetch("api/profiles").then((r) => r.json());
export async function makeProfile(name) {
  const r = await fetch("api/profiles", { method: "POST", headers: HDR, body: JSON.stringify({ name }) });
  if (!r.ok) throw await fail(r);
  return (await r.json()).name;
}

export async function toBase64(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
