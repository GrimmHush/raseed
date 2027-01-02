import { inflateSync } from 'node:zlib';

/**
 * A reader for the PDFs Chromium prints (D-033, Review Focus 1). It extracts the text in logical
 * (reading) order by following the two marks the PDF spec gives for exactly this:
 *  - `/ReversedChars BMC ... EMC` (PDF 32000-1 14.8.2.5.3): the run's glyphs are written in visual
 *    order and must be read reversed. Chromium wraps every right-to-left run in one.
 *  - `/Span <</ActualText ...>> BDC ... EMC` (14.9.4): the characters the enclosed glyphs stand for.
 *    Chromium adds one wherever a shaped glyph (a joined letter form, a ligature) does not map back
 *    to its characters through the font's ToUnicode CMap.
 * Every other glyph reads through its font's ToUnicode CMap.
 *
 * Why not pdf.js (pdf-parse): it reads neither mark, so it returns Arabic as presentation forms in
 * visual order and cannot tell a correct PDF from a reversed one. Poppler's `pdftotext` reverses the
 * characters inside an ActualText span (a lam-alef reads "ال"). xpdf 4's `pdftotext` reads both marks
 * correctly and agrees with this reader on the PDFs these tests print, but is not packaged for CI.
 *
 * Scope: classic xref tables, FlateDecode streams, Tj/TJ with hex strings, which is what Chromium
 * writes. Anything else throws rather than reading wrong. Each BT..ET block ends a line.
 */

interface PdfObject {
  dict: string;
  stream: Buffer | null;
}

function readObjects(pdf: Buffer): Map<number, PdfObject> {
  const src = pdf.toString('latin1');
  const startxref = /startxref\s+(\d+)\s+%%EOF\s*$/.exec(src);
  if (!startxref) throw new Error('pdf-text: no startxref');
  const offsets = new Map<number, number>();
  let at = Number(startxref[1]);
  // Follow /Prev in case of incremental updates (Chromium writes one table).
  for (;;) {
    if (src.slice(at, at + 4) !== 'xref') throw new Error('pdf-text: not a classic xref table (object streams are unsupported)');
    const re = /(\d+) (\d+)\r?\n((?:\d{10} \d{5} [nf]\s*\r?\n?)+)/y;
    let pos = at + 4;
    while (/\s/.test(src[pos]!)) pos++;
    for (;;) {
      re.lastIndex = pos;
      const m = re.exec(src);
      if (!m) break;
      const first = Number(m[1]);
      m[3]!
        .trim()
        .split(/\r?\n/)
        .forEach((line, i) => {
          const [off, , kind] = line.trim().split(' ');
          if (kind === 'n' && !offsets.has(first + i)) offsets.set(first + i, Number(off));
        });
      pos = re.lastIndex;
    }
    const trailer = src.slice(pos, src.indexOf('startxref', pos));
    const prev = /\/Prev (\d+)/.exec(trailer);
    if (!prev) break;
    at = Number(prev[1]);
  }

  const intAt = (num: number): number => {
    const off = offsets.get(num);
    const m = off === undefined ? null : /^\d+ \d+ obj\s*(\d+)/.exec(src.slice(off, off + 64));
    if (!m) throw new Error(`pdf-text: object ${num} is not an integer`);
    return Number(m[1]);
  };

  const objects = new Map<number, PdfObject>();
  for (const [num, off] of offsets) {
    const head = /^\d+ \d+ obj\s*/.exec(src.slice(off, off + 32));
    if (!head) throw new Error(`pdf-text: bad object ${num}`);
    const bodyStart = off + head[0].length;
    const streamAt = src.indexOf('stream', bodyStart);
    const endobjAt = src.indexOf('endobj', bodyStart);
    if (streamAt === -1 || streamAt > endobjAt) {
      objects.set(num, { dict: src.slice(bodyStart, endobjAt), stream: null });
      continue;
    }
    const dict = src.slice(bodyStart, streamAt);
    const len = /\/Length (\d+)(?: (\d+) R)?/.exec(dict);
    if (!len) throw new Error(`pdf-text: stream ${num} has no /Length`);
    const length = len[2] === undefined ? Number(len[1]) : intAt(Number(len[1]));
    let dataAt = streamAt + 'stream'.length;
    if (src[dataAt] === '\r') dataAt++;
    if (src[dataAt] === '\n') dataAt++;
    let data = pdf.subarray(dataAt, dataAt + length);
    if (/\/Filter\s*\/FlateDecode/.test(dict)) data = inflateSync(data);
    else if (/\/Filter/.test(dict)) throw new Error(`pdf-text: unsupported filter in object ${num}`);
    objects.set(num, { dict, stream: data });
  }
  return objects;
}

const utf16be = (hex: string): string => {
  let out = '';
  for (let i = 0; i + 4 <= hex.length; i += 4) out += String.fromCharCode(parseInt(hex.slice(i, i + 4), 16));
  return out;
};

interface CMap {
  bytes: number;
  map: Map<number, string>;
}

function parseToUnicode(cmap: string): CMap {
  const range = /begincodespacerange\s*<([0-9A-Fa-f]+)>/.exec(cmap);
  const bytes = range ? range[1]!.length / 2 : 2;
  const map = new Map<number, string>();
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) map.set(parseInt(m[1]!, 16), utf16be(m[2]!));
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1]!.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g)) {
      const lo = parseInt(m[1]!, 16);
      const hi = parseInt(m[2]!, 16);
      const dst = m[3]!;
      if (dst.startsWith('[')) {
        [...dst.matchAll(/<([0-9A-Fa-f]*)>/g)].forEach((d, i) => map.set(lo + i, utf16be(d[1]!)));
      } else {
        const base = dst.slice(1, -1);
        const last = parseInt(base.slice(-4), 16);
        for (let c = lo; c <= hi; c++) map.set(c, utf16be(base.slice(0, -4)) + String.fromCharCode(last + (c - lo)));
      }
    }
  }
  return { bytes, map };
}

type Token = { t: 'name' | 'hex' | 'dict' | 'op' | 'num' | 'str' | '[' | ']'; v: string };

function tokenize(content: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const n = content.length;
  while (i < n) {
    const c = content[i]!;
    if (/\s/.test(c)) i++;
    else if (c === '%') while (i < n && content[i] !== '\n' && content[i] !== '\r') i++;
    else if (c === '<' && content[i + 1] === '<') {
      let depth = 0;
      const start = i;
      do {
        if (content.startsWith('<<', i)) {
          depth++;
          i += 2;
        } else if (content.startsWith('>>', i)) {
          depth--;
          i += 2;
        } else i++;
      } while (depth > 0 && i < n);
      out.push({ t: 'dict', v: content.slice(start, i) });
    } else if (c === '<') {
      const end = content.indexOf('>', i);
      out.push({ t: 'hex', v: content.slice(i + 1, end).replace(/\s+/g, '') });
      i = end + 1;
    } else if (c === '(') {
      let depth = 0;
      const start = i;
      do {
        if (content[i] === '\\') i += 2;
        else {
          if (content[i] === '(') depth++;
          if (content[i] === ')') depth--;
          i++;
        }
      } while (depth > 0 && i < n);
      out.push({ t: 'str', v: content.slice(start, i) });
    } else if (c === '[' || c === ']') {
      out.push({ t: c, v: c });
      i++;
    } else if (c === '/') {
      const m = /^\/[^\s/<>[\]()%{}]*/.exec(content.slice(i))!;
      out.push({ t: 'name', v: m[0].slice(1) });
      i += m[0].length;
    } else {
      const m = /^[^\s/<>[\]()%{}]+/.exec(content.slice(i));
      if (!m) {
        i++;
        continue;
      }
      out.push({ t: /^[+-]?(\d+\.?\d*|\.\d+)$/.test(m[0]) ? 'num' : 'op', v: m[0] });
      i += m[0].length;
    }
  }
  return out;
}

export interface PdfTextResult {
  /** The text in reading order, one line per text block. */
  text: string;
  /** Every character a glyph of the document maps to through a ToUnicode CMap (shows which letter forms were drawn). */
  glyphChars: Set<string>;
  /** The text of each run the PDF marks as laid out right to left (`/ReversedChars`), in reading order. */
  rtlRuns: string[];
}

export function readPdfText(pdf: Buffer): PdfTextResult {
  const objects = readObjects(pdf);
  const cmapOf = new Map<number, CMap>();
  const glyphChars = new Set<string>();
  const rtlRuns: string[] = [];
  const fontCMap = (fontObj: number): CMap | null => {
    if (cmapOf.has(fontObj)) return cmapOf.get(fontObj)!;
    const ref = /\/ToUnicode (\d+) 0 R/.exec(objects.get(fontObj)?.dict ?? '');
    const stream = ref ? objects.get(Number(ref[1]))?.stream : null;
    const cmap = stream ? parseToUnicode(stream.toString('latin1')) : null;
    if (cmap) {
      cmapOf.set(fontObj, cmap);
      for (const v of cmap.map.values()) for (const ch of v) glyphChars.add(ch);
    }
    return cmap;
  };
  const resolveDict = (d: string): string => {
    const ref = /^\s*(\d+) 0 R\s*$/.exec(d);
    return ref ? (objects.get(Number(ref[1]))?.dict ?? '') : d;
  };

  const pages = [...objects.entries()].filter(([, o]) => /\/Type\s*\/Page(?!s)/.test(o.dict)).sort(([a], [b]) => a - b);
  const lines: string[] = [];
  for (const [, page] of pages) {
    // The page's font names -> font objects.
    const resources = resolveDict(/\/Resources\s*(\d+ 0 R|<<[\s\S]*>>)/.exec(page.dict)?.[1] ?? '');
    const fontDictSrc = /\/Font\s*(\d+ 0 R|<<[^>]*>>)/.exec(resources)?.[1] ?? '';
    const fonts = new Map<string, number>();
    for (const m of resolveDict(fontDictSrc).matchAll(/\/([^\s/<>]+)\s+(\d+) 0 R/g)) fonts.set(m[1]!, Number(m[2]));

    const contentRefs = /\/Contents\s*(\[[^\]]*\]|\d+ 0 R)/.exec(page.dict)?.[1] ?? '';
    const content = [...contentRefs.matchAll(/(\d+) 0 R/g)]
      .map((m) => objects.get(Number(m[1]))?.stream?.toString('latin1') ?? '')
      .join('\n');

    // Units of text, collected per open ReversedChars run (reversed when the run closes).
    const sinks: string[][] = [[]];
    const marks: { reversed: boolean; actual: string | null }[] = [];
    let cmap: CMap | null = null;
    let operands: Token[] = [];
    const inActual = () => marks.some((m) => m.actual !== null);
    const emit = (unit: string) => sinks[sinks.length - 1]!.push(unit);
    const show = (hex: string) => {
      if (inActual()) return;
      if (!cmap) throw new Error('pdf-text: text shown with no ToUnicode font');
      const step = cmap.bytes * 2;
      for (let i = 0; i + step <= hex.length; i += step) emit(cmap.map.get(parseInt(hex.slice(i, i + step), 16)) ?? '\uFFFD');
    };
    const flushLine = () => {
      if (sinks.length === 1) {
        const line = sinks[0]!.join('');
        if (line.trim()) lines.push(line);
        sinks[0] = [];
      }
    };
    for (const tok of tokenize(content)) {
      if (tok.t !== 'op') {
        operands.push(tok);
        continue;
      }
      switch (tok.v) {
        case 'Tf': {
          const name = operands.find((o) => o.t === 'name')?.v;
          const obj = name === undefined ? undefined : fonts.get(name);
          cmap = obj === undefined ? null : fontCMap(obj);
          break;
        }
        case 'Tj':
        case "'":
        case '"': {
          const s = operands[operands.length - 1];
          if (s?.t === 'hex') show(s.v);
          else if (s?.t === 'str') throw new Error('pdf-text: literal strings are unsupported');
          break;
        }
        case 'TJ':
          for (const o of operands) {
            if (o.t === 'hex') show(o.v);
            else if (o.t === 'str') throw new Error('pdf-text: literal strings are unsupported');
          }
          break;
        case 'BMC': {
          const reversed = operands[0]?.v === 'ReversedChars';
          marks.push({ reversed, actual: null });
          if (reversed) sinks.push([]);
          break;
        }
        case 'BDC': {
          const props = operands.find((o) => o.t === 'dict')?.v ?? '';
          const actual = /\/ActualText\s*<([0-9A-Fa-f]*)>/.exec(props);
          const reversed = operands[0]?.v === 'ReversedChars';
          // A Latin ligature ("fi") is written as plain characters.
          const plain = /\/ActualText\s*\(([^()\\]*)\)/.exec(props);
          if (!plain && /\/ActualText\s*\(/.test(props)) throw new Error('pdf-text: an escaped literal ActualText is unsupported');
          marks.push({ reversed, actual: actual ? utf16be(actual[1]!).replace(/^\uFEFF/, '') : (plain?.[1] ?? null) });
          if (reversed) sinks.push([]);
          break;
        }
        case 'EMC': {
          const mark = marks.pop();
          if (mark?.actual !== null && mark?.actual !== undefined && !inActual()) emit(mark.actual);
          if (mark?.reversed) {
            const run = sinks.pop()!.reverse();
            rtlRuns.push(run.join(''));
            sinks[sinks.length - 1]!.push(...run);
          }
          break;
        }
        case 'ET':
          flushLine();
          break;
      }
      operands = [];
    }
    flushLine();
  }
  return { text: lines.join('\n'), glyphChars, rtlRuns };
}

/** The text of a PDF in reading order (see `readPdfText`). */
export async function pdfText(file: Buffer): Promise<string> {
  return readPdfText(file).text;
}
