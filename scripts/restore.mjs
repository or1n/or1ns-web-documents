// Restores a backup into an empty folder: `node scripts/restore.mjs <backup file> <empty folder>`.
// For an encrypted backup set DOCUMENTS_PASSPHRASE in the environment (never as an argument).
import { readFileSync } from "node:fs";
import { restore } from "../lib/backup.mjs";

const [file, target] = process.argv.slice(2);
if (!file || !target) { console.log("usage: node scripts/restore.mjs <backup file> <empty folder>"); process.exit(1); }
console.log(`${restore(readFileSync(file), target, process.env.DOCUMENTS_PASSPHRASE || "")} files restored to ${target}`);
