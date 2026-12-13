import { inflateRawSync, inflateSync } from "node:zlib";

function decodeXmlDocText(raw: Buffer): string | null {
  const xml = raw.toString("utf8");
  const text = xml
    .replace(/<w:p\b[^>]*>/g, "\n")
    .replace(/<w:tab\b[^>]*\/>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return text ? text.slice(0, 12_000) : null;
}

export function extractDocxText(zipBuf: Buffer): string | null {
  try {
    const minEocd = Math.max(0, zipBuf.length - 65_557);
    let eocdOffset = -1;
    for (let i = zipBuf.length - 22; i >= minEocd; i -= 1) {
      if (zipBuf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset !== -1) {
      const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
      const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
      const cdEnd = Math.min(zipBuf.length, cdOffset + cdSize);
      let pos = cdOffset;
      while (pos + 46 <= cdEnd) {
        if (zipBuf.readUInt32LE(pos) !== 0x02014b50) break;
        const compression = zipBuf.readUInt16LE(pos + 10);
        const compSize = zipBuf.readUInt32LE(pos + 20);
        const nameLen = zipBuf.readUInt16LE(pos + 28);
        const extraLen = zipBuf.readUInt16LE(pos + 30);
        const commentLen = zipBuf.readUInt16LE(pos + 32);
        const localOffset = zipBuf.readUInt32LE(pos + 42);
        const name = zipBuf.subarray(pos + 46, pos + 46 + nameLen).toString("utf8");
        if (name === "word/document.xml" && localOffset + 30 < zipBuf.length) {
          const lhNameLen = zipBuf.readUInt16LE(localOffset + 26);
          const lhExtraLen = zipBuf.readUInt16LE(localOffset + 28);
          const dataStart = localOffset + 30 + lhNameLen + lhExtraLen;
          const slice = zipBuf.subarray(dataStart, Math.min(zipBuf.length, dataStart + compSize));
          const raw = compression === 8 ? inflateRawSync(slice) : slice;
          return decodeXmlDocText(raw);
        }
        pos += 46 + nameLen + extraLen + commentLen;
      }
    }

    let offset = 0;
    while (offset + 30 < zipBuf.length) {
      if (zipBuf.readUInt32LE(offset) !== 0x04034b50) break;
      const compression = zipBuf.readUInt16LE(offset + 8);
      const compSize = zipBuf.readUInt32LE(offset + 18);
      const nameLen = zipBuf.readUInt16LE(offset + 26);
      const extraLen = zipBuf.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const name = zipBuf.subarray(nameStart, nameStart + nameLen).toString("utf8");
      const dataStart = nameStart + nameLen + extraLen;
      const dataEnd = compSize > 0 ? dataStart + compSize : zipBuf.length;
      if (name === "word/document.xml") {
        const slice = zipBuf.subarray(dataStart, dataEnd);
        const raw = compression === 8 ? inflateRawSync(slice) : slice;
        return decodeXmlDocText(raw);
      }
      if (compSize === 0) break;
      offset = dataEnd;
    }
  } catch {
    /* ignore malformed docx */
  }
  return null;
}

function decodeHexToUnicode(hex: string): string {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length < 2) return "";
  let out = "";
  const step = clean.length >= 4 && clean.length % 4 === 0 ? 4 : 2;
  for (let i = 0; i + step <= clean.length; i += step) {
    const code = Number.parseInt(clean.slice(i, i + step), 16);
    if (code >= 0x20 && code !== 0xfeff) out += String.fromCharCode(code);
  }
  return out;
}

function parseToUnicodeCMap(chunk: string, cmap: Map<string, string>): void {
  const bfCharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  let m: RegExpExecArray | null = bfCharRe.exec(chunk);
  while (m !== null) {
    const pairRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let p: RegExpExecArray | null = pairRe.exec(m[1]!);
    while (p !== null) {
      const unicode = decodeHexToUnicode(p[2]!);
      if (unicode) cmap.set(p[1]!.toUpperCase(), unicode);
      p = pairRe.exec(m[1]!);
    }
    m = bfCharRe.exec(chunk);
  }
  const bfRangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  let r: RegExpExecArray | null = bfRangeRe.exec(chunk);
  while (r !== null) {
    const rangeRe = /<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g;
    let g: RegExpExecArray | null = rangeRe.exec(r[1]!);
    while (g !== null) {
      const start = Number.parseInt(g[1]!, 16);
      const end = Math.min(start + 256, Number.parseInt(g[2]!, 16));
      const dstStart = Number.parseInt(g[3]!, 16);
      const width = g[1]!.length;
      for (let c = start; c <= end; c += 1) {
        const key = c.toString(16).toUpperCase().padStart(width, "0");
        const ch = String.fromCharCode(dstStart + (c - start));
        cmap.set(key, ch);
      }
      g = rangeRe.exec(r[1]!);
    }
    r = bfRangeRe.exec(chunk);
  }
}

function decodePdfHexString(hexRaw: string, cmap: Map<string, string>): string {
  const clean = hexRaw.replace(/\s+/g, "").toUpperCase();
  if (!clean) return "";
  if (cmap.size > 0) {
    let out = "";
    const width = clean.length >= 4 && clean.length % 4 === 0 ? 4 : 2;
    let matched = 0;
    for (let i = 0; i + width <= clean.length; i += width) {
      const token = clean.slice(i, i + width);
      const mapped = cmap.get(token);
      if (mapped) {
        out += mapped;
        matched += 1;
      }
    }
    if (matched > 0) return out;
  }
  if (clean.startsWith("FEFF")) return decodeHexToUnicode(clean.slice(4));
  return decodeHexToUnicode(clean);
}

function decodePdfLiteralString(raw: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i]!;
    if (ch === "\\" && i + 1 < raw.length) {
      const next = raw[i + 1]!;
      if (next === "n") bytes.push(10);
      else if (next === "r") bytes.push(13);
      else if (next === "t") bytes.push(9);
      else if (next === "(" || next === ")" || next === "\\") bytes.push(next.charCodeAt(0));
      else if (/[0-7]/.test(next)) {
        const oct = raw.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)?.[0] ?? next;
        bytes.push(Number.parseInt(oct, 8) & 0xff);
        i += oct.length - 1;
      } else {
        bytes.push(next.charCodeAt(0));
      }
      i += 1;
    } else {
      bytes.push(ch.charCodeAt(0) & 0xff);
    }
  }
  if (bytes.length >= 4 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(((bytes[i]! << 8) | bytes[i + 1]!) & 0xffff);
    }
    return out;
  }
  return Buffer.from(bytes).toString("utf8");
}

function collectPdfTextOperators(chunk: string, cmap: Map<string, string>, runs: string[]): void {
  const cleanStr = (s: string) => s.replace(/[^\x20-\x7E\u0400-\u04FF\n]/g, " ").trim();

  const tjRe = /\(((?:\\.|[^()\\]){1,300})\)\s*Tj/g;
  let m: RegExpExecArray | null = tjRe.exec(chunk);
  while (m !== null && runs.length < 320) {
    const cleaned = cleanStr(decodePdfLiteralString(m[1]!));
    if (cleaned.length >= 2) runs.push(cleaned);
    m = tjRe.exec(chunk);
  }

  const hexTjRe = /<([0-9A-Fa-f\s]{4,600})>\s*Tj/g;
  let hm: RegExpExecArray | null = hexTjRe.exec(chunk);
  while (hm !== null && runs.length < 320) {
    const cleaned = cleanStr(decodePdfHexString(hm[1]!, cmap));
    if (cleaned.length >= 2) runs.push(cleaned);
    hm = hexTjRe.exec(chunk);
  }

  const tjArrRe = /\[([^\]]{2,1000})\]\s*TJ/g;
  let arr: RegExpExecArray | null = tjArrRe.exec(chunk);
  while (arr !== null && runs.length < 320) {
    const inner = arr[1]!;
    const pieces: string[] = [];
    const itemRe = /\(((?:\\.|[^()\\]){1,240})\)|<([0-9A-Fa-f\s]{2,400})>/g;
    let it: RegExpExecArray | null = itemRe.exec(inner);
    while (it !== null) {
      if (it[1] !== undefined) pieces.push(decodePdfLiteralString(it[1]));
      else if (it[2] !== undefined) pieces.push(decodePdfHexString(it[2], cmap));
      it = itemRe.exec(inner);
    }
    const merged = cleanStr(pieces.join(""));
    if (merged.length >= 2) runs.push(merged);
    arr = tjArrRe.exec(chunk);
  }
}

export function extractPdfText(pdfBuf: Buffer): string | null {
  try {
    const cmap = new Map<string, string>();
    const inflatedChunks: string[] = [];
    const latin = pdfBuf.toString("latin1");
    parseToUnicodeCMap(latin, cmap);

    const streamToken = Buffer.from("stream");
    const endStreamToken = Buffer.from("endstream");
    let searchFrom = 0;
    let streamsChecked = 0;
    while (searchFrom < pdfBuf.length && streamsChecked < 48) {
      const sIdx = pdfBuf.indexOf(streamToken, searchFrom);
      if (sIdx === -1) break;
      let dataStart = sIdx + streamToken.length;
      if (pdfBuf[dataStart] === 0x0d && pdfBuf[dataStart + 1] === 0x0a) dataStart += 2;
      else if (pdfBuf[dataStart] === 0x0a) dataStart += 1;
      const eIdx = pdfBuf.indexOf(endStreamToken, dataStart);
      if (eIdx === -1) break;
      streamsChecked += 1;
      searchFrom = eIdx + endStreamToken.length;
      if (eIdx > dataStart && eIdx - dataStart <= 512_000) {
        const rawStream = pdfBuf.subarray(dataStart, eIdx);
        let inflated: Buffer | null = null;
        try {
          inflated = inflateSync(rawStream);
        } catch {
          try {
            inflated = inflateRawSync(rawStream);
          } catch {
            inflated = null;
          }
        }
        if (inflated) {
          const text = inflated.toString("latin1");
          parseToUnicodeCMap(text, cmap);
          inflatedChunks.push(text);
        }
      }
    }

    const runs: string[] = [];
    collectPdfTextOperators(latin, cmap, runs);
    for (const chunk of inflatedChunks) collectPdfTextOperators(chunk, cmap, runs);

    const joined = runs.join(" ").replace(/\s+/g, " ").trim();
    return joined.length >= 6 ? joined.slice(0, 12_000) : null;
  } catch {
    return null;
  }
}
