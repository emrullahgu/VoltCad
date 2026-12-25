// r6 bozuk-dosya: tür içerikten (src/drawingkind.js); açılamayacak içerikte nedeni söyleyen ileti
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { drawingKind, notDrawingReason } from '../src/drawingkind.js';
import { parseDrawing } from '../src/parsecore.js';
import { fuzzLibreDwg } from './fuzz/targets.mjs';

const sample = (n) => new Uint8Array(fs.readFileSync(new URL('../samples/' + n, import.meta.url)));
const enc = (s) => new Uint8Array(Buffer.from(s, 'latin1'));

test('tür içerikten; belirsizse uzantıdan', () => {
  assert.equal(drawingKind(enc('AC1032xxxx'), 'a.dxf'), 'dwg');
  assert.equal(drawingKind(enc('  0\r\nSECTION\r\n  2\r\nHEADER\r\n'), 'a.dwg'), 'dxf');
  assert.equal(drawingKind(enc('999\naçıklama\n0\nSECTION\n2\nHEADER\n'), 'a.dwg'), 'dxf');
  assert.equal(drawingKind(enc('AutoCAD Binary DXF\r\n'), 'a.dwg'), 'dxf');
  assert.equal(drawingKind(enc('çöp'), 'a.dwg'), 'dwg'); assert.equal(drawingKind(enc('çöp'), 'a.DXF'), 'dxf');
});

test('uzantısı yanlış çizim açılır; yerinde DWG kaydı önerilmez', async () => {
  const { lib, consts } = await fuzzLibreDwg();
  const { log, warn, error } = console; console.log = console.warn = console.error = () => {};
  try {
    const a = parseDrawing(lib, consts, 'x.dxf', sample('example_2018.dwg').buffer);
    assert.equal(a.entities.length, 65); assert.equal(a.damage, undefined); assert.equal(a.dwgSource, undefined);
    const b = parseDrawing(lib, consts, 'x.dwg', sample('example_2000.dxf').buffer);
    assert.equal(b.entities.length, 65); assert.ok(b.srcDxf.text);
    assert.throws(() => parseDrawing(lib, consts, 'x.dwg', new ArrayBuffer(0)), /0 bayt/);
  } finally { Object.assign(console, { log, warn, error }); }
});

test('çizim olmayan içerik: neden söylenir', () => {
  assert.match(notDrawingReason(new Uint8Array(5000)), /sıfır/);
  for (const s of ['%PDF-1.7', '<!DOCTYPE html><html>', 'PK\x03\x04', '\x89PNG\r\n']) assert.match(notDrawingReason(enc(s)), /çizimi değil/, s);
  for (const s of ['AC1015', '  0\nSECTION\n', 'x']) assert.equal(notDrawingReason(enc(s)), '');
});

test('bilinmeyen (daha yeni) DWG sürümü boş çizim açmaz; bilinenler etkilenmez', () => {
  const b = (v) => new TextEncoder().encode(v + '\0'.repeat(200));
  for (const v of ['AC1033', 'AC1035', 'AC1040']) assert.match(notDrawingReason(b(v)), /sürümü tanınmıyor/);
  for (const v of ['AC1009', 'AC1015', 'AC1021', 'AC1027', 'AC1032']) assert.equal(notDrawingReason(b(v)), '');
});
