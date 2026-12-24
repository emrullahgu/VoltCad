// Ortasından kesilmiş (yarım inmiş) DXF sessizce eksik açılmaz: parseDrawing uyarı kodu, açılış iletisi
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { parseDrawing } from '../src/parsecore.js';
import { openGuardMessages, showOpenGuard } from '../src/ext/openguard.js';
import { VIEWER_EXCLUDED_EXT } from '../src/viewer/manifest.js';

const L = await import('@mlightcad/libredwg-web/dist/libredwg-web.js').catch(() => import('@mlightcad/libredwg-web'));
const lib = await L.LibreDwg.create(new URL('../node_modules/@mlightcad/libredwg-web/wasm', import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1'));
let SRC = '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n1\n0\nLAYER\n2\n0\n70\n0\n62\n7\n6\nCONTINUOUS\n0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
for (let i = 0; i < 200; i++) SRC += `0\nLINE\n8\n0\n10\n${i}\n20\n0\n11\n${i}\n21\n9\n`;
SRC += '0\nENDSEC\n0\nEOF\n';
const bytes = (s) => new TextEncoder().encode(s);
const parse = (b, viewer = false) => parseDrawing(lib, L, 'a.dxf', b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), { viewer });
const cut = (db) => (db.warnings || []).some((w) => w.code === 'truncated');

test('yarım DXF: okunabilen bölüm açılır ve uyarı verilir (düzenleyici ve web görüntüleyici)', () => {
  for (const viewer of [false, true]) {
    const full = parse(bytes(SRC), viewer);
    assert.equal(full.entities.length, 200); assert.equal(cut(full), false); assert.deepEqual(openGuardMessages(full), []);
    for (const f of [0.75, 0.5]) {
      const db = parse(bytes(SRC.slice(0, Math.floor(SRC.length * f))), viewer);
      assert.ok(db.entities.length > 0 && db.entities.length < 200);
      assert.ok(cut(db), `${f}`);
      const msgs = openGuardMessages(db), seen = [];
      assert.match(msgs[0], /yarım/); showOpenGuard(msgs, { toast: (m, err) => seen.push([m, err]) }); assert.equal(seen[0][1], true);
    }
  }
  assert.ok(!VIEWER_EXCLUDED_EXT.includes('openguard.js'), 'uyarı modülü görüntüleyici paketinde');
});

test('dosya sonu: satır sonu türü, boşluk, Ctrl-Z ve sondaki artıklar yanlış uyarı vermez; metindeki "EOF" dosya sonu sayılmaz', async () => {
  const { dxfTruncated } = await import('../src/dxf/dxfend.js');
  const T = (s) => dxfTruncated(bytes(s));
  for (const e of ['0\nEOF', '  0\r\nEOF\r\n', '0\rEOF\r', '0\nEOF\n\n\n', '0\nEOF\n\x1a', '0\nEOF\n\0\0\0', '0\nEOF\n' + ' \n'.repeat(80000), '999\nson\n0\nEOF\n']) assert.equal(T('0\nSECTION\n' + e), false, JSON.stringify(e.slice(0, 20)));
  for (const e of ['0\nEO', '0\nENDSEC\n', '1\nEOF\n', '10\nEOF\n', '0\nEOFX\n', '']) assert.equal(T('0\nSECTION\n' + e), true, JSON.stringify(e));
  const bin = (tail) => bytes('AutoCAD Binary DXF\r\n\x1a\0\0SECTION\0' + tail);
  assert.equal(dxfTruncated(bin('\0EOF\0')), false); assert.equal(dxfTruncated(bin('\0\0EOF\0')), false); assert.equal(dxfTruncated(bin('\0ENDS')), true);
  assert.equal(dxfTruncated(bin('\0\0TEXT\0\x01\0EOF\0\0\0LI')), true, 'ikili dosyada içeriği EOF olan yazı');
  for (let pad = 65400; pad < 65620; pad += 7) assert.equal(T('0\nEOF\n' + ' '.repeat(pad)), false); // parça sınırı
});

test('örnek DXF dosyaları ve kendi yazdıklarımız yarım sayılmaz', async () => {
  const env = await createEnv(), { writeDxf } = await import('../src/dxfwriter.js'), { writeDxf2004 } = await import('../src/dxf2004.js'), { dxfTruncated } = await import('../src/dxf/dxfend.js');
  for (const f of ['example_2000.dxf', 'layout_test.dxf', 'test3d.dxf']) {
    const b = new Uint8Array(fs.readFileSync(new URL('../samples/' + f, import.meta.url)));
    assert.equal(dxfTruncated(b), false, f);
    const { doc } = openDocument(env, f, b);
    for (const w of [writeDxf, writeDxf2004]) { const o = w(doc); assert.equal(dxfTruncated(typeof o === 'string' ? bytes(o) : o.bytes || bytes(o.text ?? String(o))), false, f); }
  }
});

test('yarım DXF: karşılaştırma ve içerik kaynağı da uyarır (yükleme kancası çalışmayan yollar)', async () => {
  const { setHost } = await import('../src/ext-api.js'), { CadDocument } = await import('../src/document.js');
  const seen = [], doc = new CadDocument();
  const el = (tag, a, ...k) => ({ text: k.flat().map((x) => x?.text ?? String(x ?? '')).join(' '), append(...x) { this.text += x.map((y) => y.text).join(' '); } });
  setHost({ app: { parseCad: async (n, b) => ({ db: parseDrawing(lib, L, n, b) }) }, h: el, toast: () => {}, doc, modelDoc: doc,
    openDlg: (build) => new Promise((res) => { const f = el('form'); build(f, res, () => {}); seen.push(f.text); res(true); }) });
  const data = (f) => { const b = bytes(SRC.slice(0, Math.floor(SRC.length * f))); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
  const { _otherFromFile } = await import('../src/ext/compare.js'), { openData } = await import('../src/ext/contentsrc.js');
  assert.match((await _otherFromFile({ name: 'a.dxf', data: data(0.5) })).loss[0], /^a\.dxf: .*yarım/);
  assert.deepEqual((await _otherFromFile({ name: 'a.dxf', data: data(1) })).loss, []);
  await openData('b.dxf', data(1)); assert.equal(seen.length, 0);
  const src = await openData('b.dxf', data(0.5)); assert.ok(src.doc); assert.equal(seen.length, 1); assert.match(seen[0], /b\.dxf: .*yarım/);
});
