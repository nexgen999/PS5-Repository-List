'use strict';

/**
 * Release assets that are zip files: what is inside, read from the zip's central directory with HTTP
 * Range requests, so a 50 MB package costs two small requests and is never downloaded.
 *
 *   classify(entries) says what a zip is:
 *     { kind: 'app', title_id, installed_size, elfs }   a homebrew app: one folder named by its title ID
 *                                                       with eboot.bin and sce_sys/param.json, as
 *                                                       ShadowMountPlus takes it from /data/homebrew
 *     { kind: 'payloads', installed_size, elfs }        no app, but .elf payloads inside
 *     null                                              neither (PC tools, sources, …)
 */

const TITLE_ID = /^[A-Z]{4}\d{5}$/;
// Raised when classify() decides differently: cached "payloads" results of an older version are read again.
const CLASSIFY_VERSION = 2;
const SIG_END = 0x06054b50; // end of central directory
const SIG_ENTRY = 0x02014b50; // central directory entry
const TAIL = 66000; // the end record is at most 22 bytes + a 65535-byte comment from the end

/* entries: [{ name, size }] with "/" as separator, as the central directory lists them. */
function classify(entries) {
  const files = entries.filter((e) => e.name && !e.name.endsWith('/'));
  const installed_size = files.reduce((sum, e) => sum + e.size, 0);
  const elfs = files.filter((e) => /\.elf$/i.test(e.name)).map((e) => e.name).sort();
  const names = new Set(files.map((e) => e.name));
  const tops = [...new Set(files.map((e) => e.name.split('/')[0]))];
  const apps = tops.filter((top) => TITLE_ID.test(top) && names.has(`${top}/eboot.bin`) && names.has(`${top}/sce_sys/param.json`));
  if (apps.length === 1) return { kind: 'app', title_id: apps[0], installed_size, elfs };
  // A PC program that ships payloads to send (a macOS .app, a Windows or Linux build) is not a PS5 package.
  const pc = files.some((e) => /\.app\/Contents\/|\.(exe|dll|dylib|so|appimage)$/i.test(e.name));
  if (apps.length === 0 && elfs.length && !pc && !files.some((e) => /(^|\/)eboot\.bin$/i.test(e.name))) {
    return { kind: 'payloads', installed_size, elfs, v: CLASSIFY_VERSION };
  }
  return null;
}

/* The entries of a central directory (a Buffer). */
function parseDirectory(dir, count) {
  const out = [];
  let at = 0;
  for (let i = 0; i < count && at + 46 <= dir.length; i++) {
    if (dir.readUInt32LE(at) !== SIG_ENTRY) break;
    const size = dir.readUInt32LE(at + 24);
    const nameLen = dir.readUInt16LE(at + 28);
    const extraLen = dir.readUInt16LE(at + 30);
    const commentLen = dir.readUInt16LE(at + 32);
    out.push({ name: dir.toString('utf8', at + 46, at + 46 + nameLen), size });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/* Where the central directory is, from the last bytes of the file; null for none or a zip64 file. */
function findDirectory(tail) {
  for (let at = tail.length - 22; at >= 0; at--) {
    if (tail.readUInt32LE(at) !== SIG_END) continue;
    const count = tail.readUInt16LE(at + 10);
    const size = tail.readUInt32LE(at + 12);
    const offset = tail.readUInt32LE(at + 16);
    if (count === 0xffff || offset === 0xffffffff) return null; // zip64: not read
    return { count, size, offset };
  }
  return null;
}

async function range(url, start, end) {
  const res = await fetch(url, { headers: { Range: `bytes=${start}-${end}` }, signal: AbortSignal.timeout(60000) });
  if (res.status !== 206 && res.status !== 200) throw new Error(`${res.status} for ${url}`);
  const data = Buffer.from(await res.arrayBuffer());
  // A server that ignores Range answers 200 with everything: take the part asked for.
  return res.status === 200 ? data.subarray(start, end + 1) : data;
}

/* The entries of the zip at url, whose size in bytes is known; null when it cannot be read as a zip. */
async function listZip(url, size) {
  if (!Number.isInteger(size) || size < 22) return null;
  const tailStart = Math.max(0, size - TAIL);
  const tail = await range(url, tailStart, size - 1);
  const where = findDirectory(tail);
  if (!where) return null;
  const dir = where.offset >= tailStart
    ? tail.subarray(where.offset - tailStart, where.offset - tailStart + where.size)
    : await range(url, where.offset, where.offset + where.size - 1);
  return parseDirectory(dir, where.count);
}

module.exports = { classify, parseDirectory, findDirectory, listZip, CLASSIFY_VERSION };
