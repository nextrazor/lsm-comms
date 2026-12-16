import assert from "node:assert/strict";
import test from "node:test";
import { deflateRawSync, deflateSync } from "node:zlib";
import { extractDocxText, extractPdfText } from "../src/routes/plushkin-multimodal.js";
import { resolveSummaryTitle } from "../src/services/conversation-summary.js";

function buildMinimalZip(fileName: string, content: string, withDataDescriptor = false): Buffer {
  const nameBuf = Buffer.from(fileName, "utf8");
  const raw = Buffer.from(content, "utf8");
  const compressed = deflateRawSync(raw);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(withDataDescriptor ? 0x08 : 0, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(withDataDescriptor ? 0 : compressed.length, 18);
  local.writeUInt32LE(withDataDescriptor ? 0 : raw.length, 22);
  local.writeUInt16LE(nameBuf.length, 26);
  local.writeUInt16LE(0, 28);
  const localPart = Buffer.concat([local, nameBuf, compressed]);
  if (!withDataDescriptor) return localPart;

  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt16LE(20, 4);
  cd.writeUInt16LE(20, 6);
  cd.writeUInt16LE(0x08, 8);
  cd.writeUInt16LE(8, 10);
  cd.writeUInt32LE(compressed.length, 20);
  cd.writeUInt32LE(raw.length, 24);
  cd.writeUInt16LE(nameBuf.length, 28);
  cd.writeUInt32LE(0, 42);
  const cdEntry = Buffer.concat([cd, nameBuf]);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cdEntry.length, 12);
  eocd.writeUInt32LE(localPart.length, 16);
  return Buffer.concat([localPart, cdEntry, eocd]);
}

test("extractDocxText parses word/document.xml including data-descriptor DOCX zips", () => {
  const xml =
    '<?xml version="1.0"?><w:document><w:body><w:p><w:r><w:t>План Q3 &amp; релиз LiveKit</w:t></w:r></w:p><w:p><w:r><w:t>Ответственный: Роман</w:t></w:r></w:p></w:body></w:document>';
  for (const useDesc of [false, true]) {
    const docx = buildMinimalZip("word/document.xml", xml, useDesc);
    const text = extractDocxText(docx);
    assert.ok(text);
    assert.ok(text.includes("План Q3 & релиз LiveKit"));
    assert.ok(text.includes("Ответственный: Роман"));
  }
});

test("extractPdfText extracts literal, TJ array, and FlateDecode compressed streams", () => {
  const flateBody = deflateSync(
    Buffer.from("BT [(LiveKit ) -10 (FlateDecode Report)] TJ ET", "latin1"),
  );
  const pdf = Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj << /Filter /FlateDecode >> stream\n", "latin1"),
    flateBody,
    Buffer.from("\nendstream\nendobj\n", "latin1"),
  ]);
  const text = extractPdfText(pdf);
  assert.ok(text);
  assert.ok(text.includes("LiveKit FlateDecode Report"));

  const cmapPdf = Buffer.from(
    "%PDF-1.4\nbeginbfchar\n<0001> <041F>\n<0002> <043B>\n<0003> <0430>\n<0004> <043D>\n<0005> <0020>\n<0006> <0051>\n<0007> <0033>\nendbfchar\nBT <0001000200030004000500060007> Tj ET\n",
    "latin1",
  );
  const cyrText = extractPdfText(cmapPdf);
  assert.ok(cyrText);
  assert.ok(cyrText.includes("План Q3"));
});

test("resolveSummaryTitle preserves auto-generated titles for Plushkin AI DMs", () => {
  assert.equal(
    resolveSummaryTitle(
      "dm",
      "Сравнение LiveKit vs Mediasoup",
      { displayName: "Плюшкин", role: "ai_agent" },
      "Личный чат",
    ),
    "Сравнение LiveKit vs Mediasoup",
  );
  assert.equal(
    resolveSummaryTitle(
      "dm",
      "Custom",
      { displayName: "Иван Петров", role: "employee" },
      "Личный чат",
    ),
    "Иван Петров",
  );
});
