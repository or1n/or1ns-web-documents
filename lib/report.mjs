// What the folder scan and the import left out, so nothing disappears without a word: skipped files grouped by type and reason,
// and sources whose index or message file is missing, damaged or unreadable.

export const newReport = () => ({ skipped: [], problems: [] });

const NAMES = 20, GROUPS = 100;

/** Groups skipped files: { total, groups: [{ type, reason, n, names }] }, biggest first; names and groups are capped, counts are not. */
export function summarizeSkipped(list) {
  const groups = new Map();
  for (const f of list) {
    const key = `${f.type}|${f.reason}`;
    const g = groups.get(key) ?? groups.set(key, { type: f.type, reason: f.reason, n: 0, names: [] }).get(key);
    g.n++;
    if (g.names.length < NAMES) g.names.push(f.name);
  }
  return { total: list.length, groups: [...groups.values()].sort((a, b) => b.n - a.n || a.type.localeCompare(b.type)).slice(0, GROUPS) };
}
