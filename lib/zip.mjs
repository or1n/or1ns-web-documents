// A small ZIP writer and reader (deflate), Node built-ins only. Names are made by this app; the reader is for our own backups.
import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;

/** @param {{ name: string, data: Buffer|string }[]} files */
export function zip(files) {
  const parts = [], central = [];
  let at = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8"), raw = Buffer.from(f.data), packed = deflateRawSync(raw), sum = crc32(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(DOS_DATE, 12); head.writeUInt32LE(sum, 14); head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); head.copy(entry, 6, 4, 30); entry.writeUInt32LE(at, 42);
    parts.push(head, name, packed);
    central.push(entry, name);
    at += 30 + name.length + packed.length;
  }
  const dir = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}

/** The files of a zip made by zip(). Names that would leave a folder are refused. */
export function unzip(buf) {
  const out = [];
  let at = 0;
  while (at + 30 <= buf.length && buf.readUInt32LE(at) === 0x04034b50) {
    const size = buf.readUInt32LE(at + 18), nameLen = buf.readUInt16LE(at + 26), extra = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString("utf8"), from = at + 30 + nameLen + extra;
    if (/^([/\\]|[A-Za-z]:)|(^|[/\\])\.\.([/\\]|$)/.test(name)) throw new Error("Unsafe name in zip");
    const data = inflateRawSync(buf.subarray(from, from + size));
    if (crc32(data) !== buf.readUInt32LE(at + 14)) throw new Error("Damaged zip");
    out.push({ name, data });
    at = from + size;
  }
  return out;
}

/** One named file from any zip (DOCX, ODT), found through its central directory; null when absent or too big. Untrusted input. */
export function zipEntry(buf, wanted, max = 4 * 1024 * 1024) {
  let end = buf.length - 22;
  while (end >= 0 && end > buf.length - 70000 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || buf.readUInt32LE(end) !== 0x06054b50) return null;
  let at = buf.readUInt32LE(end + 16);
  for (let i = 0, n = buf.readUInt16LE(end + 10); i < n && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50; i++) {
    const method = buf.readUInt16LE(at + 10), size = buf.readUInt32LE(at + 20), nameLen = buf.readUInt16LE(at + 28), local = buf.readUInt32LE(at + 42);
    if (buf.subarray(at + 46, at + 46 + nameLen).toString("utf8") === wanted) {
      if (local + 30 > buf.length) return null;
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(from, from + size);
      try { return method === 0 ? (data.length <= max ? data : null) : inflateRawSync(data, { maxOutputLength: max }); } catch { return null; }
    }
    at += 46 + nameLen + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
  }
  return null;
}
