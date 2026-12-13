import { constants, crc32, deflateRawSync, inflateRawSync } from 'node:zlib';

/**
 * A small hand-made zip writer and reader for the M14-j import-limit tests (D-112). Hostile files
 * cannot come from exceljs's own writer, and workbooks shaped like other writers' (data descriptors,
 * stored entries, folder entries, local extra fields, zip64 records) need control over every header.
 */
export interface ZipEntryIn {
  name: string;
  /** The entry's real bytes. Ignored when `raw` is given. */
  data?: Buffer;
  /** 8 deflate (default) or 0 stored. */
  method?: 0 | 8;
  /** Already-compressed bytes for a deflate entry, with the true size they inflate to in `size`. */
  raw?: { compressed: Buffer; size: number; crc?: number };
  /** Bit 3: zero sizes and CRC in the local header and a data descriptor after the data. */
  dataDescriptor?: 'signed' | 'unsigned';
  /** The uncompressed size written in both headers, when it should lie. */
  declaredSize?: number;
  /** Extra field bytes in the local header only (central headers then differ, as some writers do). */
  localExtra?: Buffer;
}

export interface ZipOptions {
  /** Saturate the end record and write zip64 end records and a zip64 extra field on every entry. */
  zip64?: boolean;
}

/** A deflate fragment that inflates to `size` zeros; repeat it and end with `DEFLATE_END` for more. */
export function zeroFragment(size: number): Buffer {
  return deflateRawSync(Buffer.alloc(size), { finishFlush: constants.Z_SYNC_FLUSH });
}
/** An empty final fixed-Huffman block: ends a stream built of sync-flushed fragments. */
export const DEFLATE_END = Buffer.from([0x03, 0x00]);

/** A deflate stream of `times × chunk` zeros, built without ever holding them: a bomb's body. */
export function zeroBomb(chunk: number, times: number): { compressed: Buffer; size: number; crc: number } {
  const frag = zeroFragment(chunk);
  const zeros = Buffer.alloc(chunk);
  let crc = 0;
  for (let i = 0; i < times; i++) crc = crc32(zeros, crc);
  return { compressed: Buffer.concat([...Array.from({ length: times }, () => frag), DEFLATE_END]), size: chunk * times, crc };
}

function u16(n: number): Buffer {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}
function u64(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

export function writeZip(entries: ZipEntryIn[], opts: ZipOptions = {}): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const e of entries) {
    const method = e.method ?? 8;
    const name = Buffer.from(e.name, 'utf8');
    let compressed: Buffer;
    let size: number;
    let crc: number;
    if (e.raw) {
      compressed = e.raw.compressed;
      size = e.raw.size;
      crc = e.raw.crc ?? 0;
    } else {
      const data = e.data ?? Buffer.alloc(0);
      compressed = method === 8 ? deflateRawSync(data) : data;
      size = data.length;
      crc = crc32(data);
    }
    const declared = e.declaredSize ?? size;
    const flags = 0x0800 | (e.dataDescriptor ? 0x0008 : 0);
    const localExtra = e.localExtra ?? Buffer.alloc(0);
    const inLocal = !e.dataDescriptor;
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(flags),
      u16(method),
      u16(0),
      u16(0x5a21), // a fixed DOS date
      u32(inLocal ? crc : 0),
      u32(inLocal ? compressed.length : 0),
      u32(inLocal ? declared : 0),
      u16(name.length),
      u16(localExtra.length),
      name,
      localExtra,
      compressed,
      ...(e.dataDescriptor
        ? [...(e.dataDescriptor === 'signed' ? [u32(0x08074b50)] : []), u32(crc), u32(compressed.length), u32(declared)]
        : []),
    ]);
    const centralExtra = opts.zip64 ? Buffer.concat([u16(0x0001), u16(24), u64(declared), u64(compressed.length), u64(offset)]) : Buffer.alloc(0);
    centrals.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(opts.zip64 ? 45 : 20),
        u16(opts.zip64 ? 45 : 20),
        u16(flags),
        u16(method),
        u16(0),
        u16(0x5a21),
        u32(crc),
        u32(opts.zip64 ? 0xffffffff : compressed.length),
        u32(opts.zip64 ? 0xffffffff : declared),
        u16(name.length),
        u16(centralExtra.length),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(opts.zip64 ? 0xffffffff : offset),
        name,
        centralExtra,
      ]),
    );
    locals.push(local);
    offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const cdOffset = offset;
  const tail: Buffer[] = [];
  if (opts.zip64) {
    const z64Offset = cdOffset + cd.length;
    tail.push(
      u32(0x06064b50),
      u64(44),
      u16(45),
      u16(45),
      u32(0),
      u32(0),
      u64(entries.length),
      u64(entries.length),
      u64(cd.length),
      u64(cdOffset),
      u32(0x07064b50),
      u32(0),
      u64(z64Offset),
      u32(1),
    );
  }
  tail.push(
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(opts.zip64 ? 0xffff : entries.length),
    u16(opts.zip64 ? 0xffff : entries.length),
    u32(opts.zip64 ? 0xffffffff : cd.length),
    u32(opts.zip64 ? 0xffffffff : cdOffset),
    u16(0),
  );
  return Buffer.concat([...locals, cd, ...tail]);
}

/** A plain zip's entries in central-directory order (only what `writeZip` and exceljs write). */
export function readZip(zip: Buffer): { name: string; data: Buffer }[] {
  const eocd = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const count = zip.readUInt16LE(eocd + 10);
  let at = zip.readUInt32LE(eocd + 16);
  const out: { name: string; data: Buffer }[] = [];
  for (let i = 0; i < count; i++) {
    const method = zip.readUInt16LE(at + 10);
    const csize = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const extraLength = zip.readUInt16LE(at + 30);
    const commentLength = zip.readUInt16LE(at + 32);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.subarray(at + 46, at + 46 + nameLength).toString('utf8');
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + csize);
    out.push({ name, data: method === 8 ? inflateRawSync(raw) : Buffer.from(raw) });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}
