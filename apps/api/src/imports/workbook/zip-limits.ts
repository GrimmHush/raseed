import { createInflateRaw } from 'node:zlib';
import {
  IMPORT_MAX_COMPRESSION_RATIO,
  IMPORT_MAX_INFLATED_BYTES,
  IMPORT_MAX_ZIP_ENTRIES,
  IMPORT_RATIO_FLOOR_BYTES,
  ImportTooLargeReason,
} from '@raseed/shared';

/**
 * M14-j (D-112, closes M4B known gap A2): inflate every entry of an upload's zip, counting the bytes
 * that actually come out, before exceljs is given the buffer. The sizes a zip declares are the
 * sender's to write, so they are never trusted: a header that lies about an entry's size is caught
 * by the counter, not by the header.
 *
 * The walk mirrors how JSZip 3.10 (exceljs's zip reader) finds the entries, so every byte exceljs
 * would inflate is counted here first: the last end-of-central-directory signature, zip64 when its
 * fields are saturated, the central directory walked by signature (not by the declared count),
 * each entry's sizes and offset from the central directory (zip64 extra field included), and its
 * data after the LOCAL header's name and extra field. A shape this walk does not mirror (bytes
 * before the zip, an encrypted entry, a method other than stored or deflate, a range outside the
 * buffer, two entries whose ranges overlap, a deflate stream that does not inflate) is refused as `invalid`, never passed on unchecked.
 */
export type ZipLimitVerdict =
  | { ok: true; entries: number; inflatedBytes: number }
  | { ok: false; kind: 'invalid' }
  | { ok: false; kind: 'tooLarge'; details: Record<string, unknown> };

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;
const SIG_ZIP64_LOCATOR = 0x07064b50;
const SIG_ZIP64_EOCD = 0x06064b50;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;

class Invalid extends Error {}

/** Reads that throw `Invalid` past the buffer, as JSZip's "End of data reached" does. */
function u16(b: Buffer, at: number): number {
  if (at < 0 || at + 2 > b.length) throw new Invalid();
  return b.readUInt16LE(at);
}
function u32(b: Buffer, at: number): number {
  if (at < 0 || at + 4 > b.length) throw new Invalid();
  return b.readUInt32LE(at);
}
function u64(b: Buffer, at: number): number {
  if (at < 0 || at + 8 > b.length) throw new Invalid();
  const v = b.readBigUInt64LE(at);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Invalid();
  return Number(v);
}
function lastIndexOfSignature(b: Buffer, sig: number): number {
  for (let i = b.length - 4; i >= 0; i--) if (b.readUInt32LE(i) === sig) return i;
  return -1;
}

interface Entry {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
}

/** The central directory's entries, as JSZip reads them; `null` once past the entry cap. */
function centralDirectory(b: Buffer): Entry[] | null {
  const eocd = lastIndexOfSignature(b, SIG_EOCD);
  if (eocd < 0) throw new Invalid();
  const disk = u16(b, eocd + 4);
  const diskWithCd = u16(b, eocd + 6);
  const recordsOnDisk = u16(b, eocd + 8);
  const records = u16(b, eocd + 10);
  let cdSize = u32(b, eocd + 12);
  let cdOffset = u32(b, eocd + 16);
  let expectedEocd: number;
  if (disk === MAX16 || diskWithCd === MAX16 || recordsOnDisk === MAX16 || records === MAX16 || cdSize === MAX32 || cdOffset === MAX32) {
    const locator = lastIndexOfSignature(b, SIG_ZIP64_LOCATOR);
    if (locator < 0) throw new Invalid();
    if (u32(b, locator + 16) > 1) throw new Invalid(); // multi-volume
    let z64 = u64(b, locator + 8);
    if (z64 + 4 > b.length || u32(b, z64) !== SIG_ZIP64_EOCD) {
      z64 = lastIndexOfSignature(b, SIG_ZIP64_EOCD);
      if (z64 < 0) throw new Invalid();
    }
    const z64Size = u64(b, z64 + 4);
    cdSize = u64(b, z64 + 40);
    cdOffset = u64(b, z64 + 48);
    expectedEocd = cdOffset + cdSize + 20 + 12 + z64Size;
  } else {
    expectedEocd = cdOffset + cdSize;
  }
  // JSZip shifts every offset by bytes found before the zip; a workbook never has any.
  if (eocd !== expectedEocd) throw new Invalid();

  const entries: Entry[] = [];
  let at = cdOffset;
  while (at + 4 <= b.length && b.readUInt32LE(at) === SIG_CENTRAL) {
    if (entries.length === IMPORT_MAX_ZIP_ENTRIES) return null;
    const flags = u16(b, at + 8);
    const method = u16(b, at + 10);
    let compressedSize = u32(b, at + 20);
    const uncompressedSize = u32(b, at + 24);
    const nameLength = u16(b, at + 28);
    const extraLength = u16(b, at + 30);
    const commentLength = u16(b, at + 32);
    let localHeaderOffset = u32(b, at + 42);
    if (flags & 0x0001) throw new Invalid(); // encrypted: JSZip refuses it too
    // The zip64 extra field (0x0001) holds, in order, only the fields saturated above (JSZip keeps the last 0x0001).
    const extraStart = at + 46 + nameLength;
    const extraEnd = extraStart + extraLength;
    if (extraEnd > b.length) throw new Invalid();
    let zip64: { from: number; to: number } | null = null;
    for (let x = extraStart; x + 4 < extraEnd; ) {
      const id = u16(b, x);
      const len = u16(b, x + 2);
      if (id === 0x0001) zip64 = { from: x + 4, to: x + 4 + len };
      x += 4 + len;
    }
    if (zip64 !== null) {
      // Each value read only from inside the field, as JSZip's reader over the field's own bytes.
      const field = zip64;
      let r = field.from;
      const next = (): number => {
        if (r + 8 > field.to) throw new Invalid();
        const v = u64(b, r);
        r += 8;
        return v;
      };
      if (uncompressedSize === MAX32) next();
      if (compressedSize === MAX32) compressedSize = next();
      if (localHeaderOffset === MAX32) localHeaderOffset = next();
    }
    entries.push({ method, compressedSize, localHeaderOffset });
    at = extraEnd + commentLength;
  }
  return entries;
}

type Breach = (typeof ImportTooLargeReason)[keyof typeof ImportTooLargeReason];

/**
 * Feeds `data` through a raw inflater, counting what comes out and keeping none of it. Resolves the
 * entry's inflated size, or the breach that stopped it (the stream is destroyed at once).
 */
function inflateCounting(data: Buffer, budget: number): Promise<{ bytes: number } | { breach: Breach }> {
  return new Promise((resolve, reject) => {
    const inflater = createInflateRaw();
    let bytes = 0;
    let done = false;
    const finish = (v: { bytes: number } | { breach: Breach }) => {
      if (done) return;
      done = true;
      inflater.destroy();
      resolve(v);
    };
    inflater.on('data', (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > budget) finish({ breach: ImportTooLargeReason.INFLATED_SIZE });
      else if (bytes > IMPORT_RATIO_FLOOR_BYTES && bytes > IMPORT_MAX_COMPRESSION_RATIO * data.length) {
        finish({ breach: ImportTooLargeReason.COMPRESSION_RATIO });
      }
    });
    inflater.on('end', () => finish({ bytes }));
    inflater.on('error', () => {
      if (done) return;
      done = true;
      reject(new Invalid());
    });
    inflater.end(data);
  });
}

const tooLarge = (reason: Breach): ZipLimitVerdict => {
  const limit =
    reason === ImportTooLargeReason.INFLATED_SIZE
      ? { maxBytes: IMPORT_MAX_INFLATED_BYTES }
      : reason === ImportTooLargeReason.COMPRESSION_RATIO
        ? { maxRatio: IMPORT_MAX_COMPRESSION_RATIO }
        : { max: IMPORT_MAX_ZIP_ENTRIES };
  return { ok: false, kind: 'tooLarge', details: { reason, ...limit } };
};

/**
 * Checks, in order: the entry count (from the central directory walk, before anything is
 * inflated); that every entry's local header and data lie inside the buffer and no two entries
 * overlap (D-112 fix round 1: otherwise thousands of central entries can point at one local header
 * whose data inflates to nothing, and the walk burns minutes of threadpool time under every cap);
 * then each entry in central-directory order, the running total across entries before the entry's
 * ratio on every chunk. Stored entries count their real bytes and have ratio 1.
 */
export async function checkZipLimits(b: Buffer): Promise<ZipLimitVerdict> {
  try {
    const entries = centralDirectory(b);
    if (entries === null) return tooLarge(ImportTooLargeReason.ZIP_ENTRIES);
    const spans = entries.map((e) => {
      const at = e.localHeaderOffset;
      if (u32(b, at) !== SIG_LOCAL) throw new Invalid();
      const start = at + 30 + u16(b, at + 26) + u16(b, at + 28);
      const end = start + e.compressedSize;
      if (end > b.length) throw new Invalid();
      return { e, at, start, end };
    });
    // Disjoint: sorted by local header, each starts at or after the previous entry's data ends.
    const byOffset = [...spans].sort((x, y) => x.at - y.at);
    for (let i = 1; i < byOffset.length; i++) {
      if (byOffset[i]!.at < byOffset[i - 1]!.end) throw new Invalid();
    }
    let total = 0;
    for (const { e, start, end } of spans) {
      const data = b.subarray(start, end);
      if (data.length === 0 && (e.method === 0 || e.method === 8)) {
        continue; // an empty entry (a folder); nothing to inflate
      } else if (e.method === 0) {
        total += data.length;
        if (total > IMPORT_MAX_INFLATED_BYTES) return tooLarge(ImportTooLargeReason.INFLATED_SIZE);
      } else if (e.method === 8) {
        const r = await inflateCounting(data, IMPORT_MAX_INFLATED_BYTES - total);
        if ('breach' in r) return tooLarge(r.breach);
        total += r.bytes;
      } else {
        throw new Invalid(); // JSZip knows only stored and deflate
      }
    }
    return { ok: true, entries: entries.length, inflatedBytes: total };
  } catch (e) {
    if (e instanceof Invalid) return { ok: false, kind: 'invalid' };
    throw e;
  }
}
