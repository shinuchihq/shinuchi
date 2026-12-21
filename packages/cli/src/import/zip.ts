// Reads a ZIP file's entries into memory, using node:zlib for deflate, so the importer needs no
// archive dependency (§20.2). It handles what a Substack export uses: stored and deflated entries
// without encryption or ZIP64 (PKWARE's APPNOTE.TXT, sections 4.3 and 4.4). Entries are read by
// name and never written to disk under that name, so a crafted path can't escape the folder.
import { inflateRawSync } from 'node:zlib';

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

export class ZipError extends Error {}

/** Every file entry, by its name inside the archive; folders are left out. */
export function readZip(data: Buffer): Map<string, Buffer> {
  // The end-of-central-directory record sits in the last 22 bytes, plus a comment of up to 64 KiB.
  let eocd = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i -= 1) {
    if (data.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) throw new ZipError("this isn't a ZIP file, or it's cut short");
  const count = data.readUInt16LE(eocd + 10);
  let offset = data.readUInt32LE(eocd + 16);
  if (count === 0xffff || offset === 0xffffffff)
    throw new ZipError('this ZIP file uses ZIP64, which the importer does not read');
  const entries = new Map<string, Buffer>();
  for (let n = 0; n < count; n += 1) {
    if (offset + 46 > data.length || data.readUInt32LE(offset) !== CENTRAL)
      throw new ZipError('its table of contents is damaged');
    const flags = data.readUInt16LE(offset + 8);
    const method = data.readUInt16LE(offset + 10);
    const compressed = data.readUInt32LE(offset + 20);
    const size = data.readUInt32LE(offset + 24);
    const nameLength = data.readUInt16LE(offset + 28);
    const extraLength = data.readUInt16LE(offset + 30);
    const commentLength = data.readUInt16LE(offset + 32);
    const local = data.readUInt32LE(offset + 42);
    const name = data.toString(
      flags & 0x800 ? 'utf8' : 'latin1',
      offset + 46,
      offset + 46 + nameLength,
    );
    offset += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/')) continue;
    if (flags & 0x1) throw new ZipError(`${name} is encrypted`);
    if (compressed === 0xffffffff || size === 0xffffffff)
      throw new ZipError('this ZIP file uses ZIP64, which the importer does not read');
    if (local + 30 > data.length || data.readUInt32LE(local) !== LOCAL)
      throw new ZipError(`the entry for ${name} is damaged`);
    const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
    const raw = data.subarray(start, start + compressed);
    let body: Buffer;
    if (method === 0) body = Buffer.from(raw);
    else if (method === 8) {
      // Never past the stated size, so a crafted entry can't fill memory before the check below.
      try {
        body = inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
      } catch {
        throw new ZipError(`${name} didn't unpack to its stated size`);
      }
    } else
      throw new ZipError(`${name} uses compression method ${String(method)}, which isn't read`);
    if (body.length !== size) throw new ZipError(`${name} didn't unpack to its stated size`);
    entries.set(name, body);
  }
  return entries;
}
