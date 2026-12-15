import { createHmac, randomBytes } from "node:crypto";

// Pure-JS MD4 for NTLMv2 NT Hash (OpenSSL 3 disables MD4) & NTLMv2 Type1/Type3
const rotl32 = (x: number, n: number) => ((x << n) | (x >>> (32 - n))) >>> 0;

function md4(input: Buffer): Buffer {
  const padLen = (56 - ((input.length + 1) % 64) + 64) % 64;
  const padded = Buffer.alloc(input.length + 1 + padLen + 8);
  input.copy(padded, 0);
  padded[input.length] = 0x80;
  padded.writeBigUInt64LE(BigInt(input.length) * 8n, padded.length - 8);
  let a = 0x67452301;
  let b = 0xefcdab89;
  let c = 0x98badcfe;
  let d = 0x10325476;
  const X = new Uint32Array(16);
  const rounds: Array<
    [(x: number, y: number, z: number) => number, number, Array<[number, number]>]
  > = [
    [
      (x, y, z) => ((x & y) | (~x & z)) >>> 0,
      0,
      [
        [0, 3],
        [1, 7],
        [2, 11],
        [3, 19],
        [4, 3],
        [5, 7],
        [6, 11],
        [7, 19],
        [8, 3],
        [9, 7],
        [10, 11],
        [11, 19],
        [12, 3],
        [13, 7],
        [14, 11],
        [15, 19],
      ],
    ],
    [
      (x, y, z) => ((x & y) | (x & z) | (y & z)) >>> 0,
      0x5a827999,
      [
        [0, 3],
        [4, 5],
        [8, 9],
        [12, 13],
        [1, 3],
        [5, 5],
        [9, 9],
        [13, 13],
        [2, 3],
        [6, 5],
        [10, 9],
        [14, 13],
        [3, 3],
        [7, 5],
        [11, 9],
        [15, 13],
      ],
    ],
    [
      (x, y, z) => (x ^ y ^ z) >>> 0,
      0x6ed9eba1,
      [
        [0, 3],
        [8, 9],
        [4, 11],
        [12, 15],
        [2, 3],
        [10, 9],
        [6, 11],
        [14, 15],
        [1, 3],
        [9, 9],
        [5, 11],
        [13, 15],
        [3, 3],
        [11, 9],
        [7, 11],
        [15, 15],
      ],
    ],
  ];
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) X[i] = padded.readUInt32LE(off + i * 4);
    const [AA, BB, CC, DD] = [a, b, c, d];
    for (const [fn, k, sched] of rounds) {
      for (let i = 0; i < 16; i += 4) {
        a = rotl32((a + fn(b, c, d) + X[sched[i]![0]]! + k) >>> 0, sched[i]![1]);
        d = rotl32((d + fn(a, b, c) + X[sched[i + 1]![0]]! + k) >>> 0, sched[i + 1]![1]);
        c = rotl32((c + fn(d, a, b) + X[sched[i + 2]![0]]! + k) >>> 0, sched[i + 2]![1]);
        b = rotl32((b + fn(c, d, a) + X[sched[i + 3]![0]]! + k) >>> 0, sched[i + 3]![1]);
      }
    }
    a = (a + AA) >>> 0;
    b = (b + BB) >>> 0;
    c = (c + CC) >>> 0;
    d = (d + DD) >>> 0;
  }
  const out = Buffer.alloc(16);
  out.writeUInt32LE(a, 0);
  out.writeUInt32LE(b, 4);
  out.writeUInt32LE(c, 8);
  out.writeUInt32LE(d, 12);
  return out;
}

export const splitDomainUser = (raw: string) =>
  raw.includes("\\")
    ? { domain: raw.slice(0, raw.indexOf("\\")), user: raw.slice(raw.indexOf("\\") + 1) }
    : { domain: "", user: raw };

function writeSecBuf(buf: Buffer, headerPos: number, len: number, dataOffset: number): void {
  buf.writeUInt16LE(len, headerPos);
  buf.writeUInt16LE(len, headerPos + 2);
  buf.writeUInt32LE(dataOffset, headerPos + 4);
}

export function createNtlmType1Message(domain: string): string {
  const dom = Buffer.from(domain, "ascii");
  const ws = Buffer.from("LSM-COMMS", "ascii");
  const buf = Buffer.alloc(32 + dom.length + ws.length);
  buf.write("NTLMSSP\0", 0, "ascii");
  buf.writeUInt32LE(1, 8);
  buf.writeUInt32LE(0x00088205, 12);
  writeSecBuf(buf, 16, dom.length, 32);
  writeSecBuf(buf, 24, ws.length, 32 + dom.length);
  dom.copy(buf, 32);
  ws.copy(buf, 32 + dom.length);
  return `NTLM ${buf.toString("base64")}`;
}

export function createNtlmType3Message(
  type2B64: string,
  rawUsername: string,
  password: string,
): string {
  const t2 = Buffer.from(type2B64, "base64");
  if (t2.length < 32 || t2.subarray(0, 8).toString("ascii") !== "NTLMSSP\0")
    throw new Error("Некорректный NTLM Type 2 ответ от Exchange сервера");
  const challenge = t2.subarray(24, 32);
  let targetInfo: Buffer = Buffer.alloc(0);
  if (t2.length >= 48) {
    const tiLen = t2.readUInt16LE(40);
    const tiOff = t2.readUInt32LE(44);
    if (tiLen > 0 && tiOff + tiLen <= t2.length) targetInfo = t2.subarray(tiOff, tiOff + tiLen);
  }
  const { domain, user } = splitDomainUser(rawUsername);
  const ntlmv2 = createHmac("md5", md4(Buffer.from(password, "utf16le")))
    .update(Buffer.from(`${user.toUpperCase()}${domain}`, "utf16le"))
    .digest();
  const cChall = randomBytes(8);
  const blob = Buffer.alloc(28 + targetInfo.length + 4);
  blob.writeUInt32LE(0x00000101, 0);
  blob.writeBigUInt64LE((BigInt(Date.now()) + 11_644_473_600_000n) * 10_000n, 8);
  cChall.copy(blob, 16);
  targetInfo.copy(blob, 28);
  const ntResp = Buffer.concat([
    createHmac("md5", ntlmv2)
      .update(Buffer.concat([challenge, blob]))
      .digest(),
    blob,
  ]);
  const lmResp = Buffer.concat([
    createHmac("md5", ntlmv2)
      .update(Buffer.concat([challenge, cChall]))
      .digest(),
    cChall,
  ]);
  const dom = Buffer.from(domain, "utf16le");
  const usr = Buffer.from(user, "utf16le");
  const host = Buffer.from("LSM-COMMS", "utf16le");
  let off = 64;
  const dOff = off;
  off += dom.length;
  const uOff = off;
  off += usr.length;
  const hOff = off;
  off += host.length;
  const lOff = off;
  off += lmResp.length;
  const nOff = off;
  off += ntResp.length;
  const msg = Buffer.alloc(off);
  msg.write("NTLMSSP\0", 0, "ascii");
  msg.writeUInt32LE(3, 8);
  writeSecBuf(msg, 12, lmResp.length, lOff);
  writeSecBuf(msg, 20, ntResp.length, nOff);
  writeSecBuf(msg, 28, dom.length, dOff);
  writeSecBuf(msg, 36, usr.length, uOff);
  writeSecBuf(msg, 44, host.length, hOff);
  writeSecBuf(msg, 52, 0, off);
  msg.writeUInt32LE(0x00088205, 60);
  dom.copy(msg, dOff);
  usr.copy(msg, uOff);
  host.copy(msg, hOff);
  lmResp.copy(msg, lOff);
  ntResp.copy(msg, nOff);
  return `NTLM ${msg.toString("base64")}`;
}
