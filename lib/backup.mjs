// Backups of one profile: a consistent copy of the database plus every file. Plain copies stay beside the data; a copy to take
// elsewhere is encrypted with a passphrase (scrypt, AES-256-GCM). scripts/restore.mjs brings either back into a new folder.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { Database } from "node:sqlite";
import { unzip, zip } from "./zip.mjs";

const MAGIC = Buffer.from("DOCB1");
export const MIN_PASSPHRASE = 12;
const KEEP = 5;
const key = (pass, salt) => scryptSync(pass, salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });

export function encrypt(buf, passphrase) {
  const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(passphrase, salt), iv);
  const body = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([MAGIC, salt, iv, c.getAuthTag(), body]);
}

export function decrypt(buf, passphrase) {
  if (!buf.subarray(0, 5).equals(MAGIC)) throw new Error("Not an encrypted backup of this app");
  const d = createDecipheriv("aes-256-gcm", key(passphrase, buf.subarray(5, 21)), buf.subarray(21, 33));
  d.setAuthTag(buf.subarray(33, 49));
  return Buffer.concat([d.update(buf.subarray(49)), d.final()]);
}

function filesUnder(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) filesUnder(p, out); else if (!e.name.endsWith(".part")) out.push(p);
  }
  return out;
}

/** The profile as one zip: documents.db (VACUUM INTO, integrity checked) and files/. */
export function snapshot(store, profile) {
  const folder = store.folder(profile), copy = join(folder, `snapshot-${randomBytes(4).toString("hex")}.db`);
  store.db(profile).db.prepare("VACUUM INTO ?").run(copy);
  try {
    const check = new Database(copy);
    const ok = check.prepare("PRAGMA integrity_check").get().integrity_check;
    check.close();
    if (ok !== "ok") throw new Error("The database copy did not pass its check");
    return zip([{ name: "documents.db", data: readFileSync(copy) },
      ...filesUnder(join(folder, "files")).map((f) => ({ name: relative(folder, f).split(sep).join("/"), data: readFileSync(f) }))]);
  } finally { rmSync(copy, { force: true }); }
}

/** Writes a plain backup beside the data and keeps the newest five. Returns the file name. */
export function backupNow(store, profile, now = new Date()) {
  const dir = join(store.folder(profile), "backups");
  mkdirSync(dir, { recursive: true });
  const name = `documents-${now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)}.zip`;
  writeFileSync(join(dir, `${name}.part`), snapshot(store, profile));
  renameSync(join(dir, `${name}.part`), join(dir, name));
  const old = readdirSync(dir).filter((f) => /^documents-\d{8}-\d{6}\.zip$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) rmSync(join(dir, f), { force: true });
  return name;
}

export function backups(store, profile) {
  const dir = join(store.folder(profile), "backups");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".zip")).sort().reverse().map((name) => ({ name, bytes: statSync(join(dir, name)).size })) : [];
}

/** Unpacks a backup into an empty folder (never over existing data). Returns the number of files. */
export function restore(buf, target, passphrase = "") {
  const plain = buf.subarray(0, 5).equals(MAGIC) ? decrypt(buf, passphrase) : buf;
  if (existsSync(target) && readdirSync(target).length) throw new Error("The target folder is not empty");
  const files = unzip(plain);
  for (const f of files) {
    mkdirSync(dirname(join(target, f.name)), { recursive: true });
    writeFileSync(join(target, f.name), f.data);
  }
  return files.length;
}
