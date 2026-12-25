// Yazı boyu, dosya yazısı ve küçük arayüz düzeltmeleri: R2007+ DXF'te MULTILEADER yazısı, TEXTSIZE, plana konan notların boyu…
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { CadDocument } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { bindTextSize, adoptCurrent } from '../src/props/current.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace } from '../src/dwg/inplace/save.js';
import { libredwgSnapshot } from '../src/dwg/inplace/verify.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/propspalette.js';
import '../src/ext/vcad2.js';
import '../src/ext/annot.js';
import { buildMLeader, normalizeStyle } from '../src/mleader.js';

let libP; const lib = () => (libP ||= LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url))));
const read = async (bytes, name = 'x.dxf', o = {}) => parseDrawing(await lib(), { Dwg_File_Type, Dwg_Object_Type }, name, new Uint8Array(bytes).slice().buffer, o);
const LINE = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });

test('R2007+ DXF: MULTILEADER yazısı doğru ve her okumada aynı', async () => {
  const doc = new CadDocument(), T = ['xx\\P\\pxt1;xx', 'ŞALT ığ', 'ABC', 'uzun açıklama '.repeat(40).trim()];
  doc.addEntities('m', T.map((text, i) => buildMLeader({ leaders: [[[0, i * 100], [40, i * 100 + 10]]], landing: [100, i * 100 + 80], text, style: normalizeStyle({ h: 10 }), props: { layer: '0', colorIndex: 256 } })));
  const s0 = writeDxf2004(doc), s = s0.replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  for (const v of ['AC1018', 'AC1021', 'AC1032']) {
    const b = new TextEncoder().encode(v === 'AC1018' ? s0 : s.replace('AC1018', v).replace(/ANSI_125\d/, 'ANSI_1254')); // kendi XDATA'mız değil, okuyucunun verdiği yazı sınanır
    for (let i = 0; i < 3; i++) {
      const db = await read(b);
      assert.deepEqual(db.entities.filter((e) => /^MULTILEADER$/.test(e.type)).map((e) => e.textContent), T, `${v} okuma ${i + 1}`);
    }
  }
});

const sizeApp = (doc) => { const app = bindTextSize({ doc, textHeight: null }), ed = { app, doc, currentLayer: '0', currentColor: 256 }; return { app, ed }; };
const openAs = async (bytes, name) => { const db = await read(bytes, name), doc = new CadDocument(); const a = sizeApp(doc); doc.load(db, name); adoptCurrent(a.ed, doc, doc.header); return { doc, ...a }; };

test('TEXTSIZE tam 2,5 / 0,2: kullanıcı verdiyse DXF ve DWG açılışında korunur, dokunulmamış varsayılan verilmiş sayılmaz', async () => {
  for (const v of [2.5, 0.2]) {
    const doc = new CadDocument(), { app } = sizeApp(doc); doc.addEntities('ç', [LINE([0, 0], [9, 0])]);
    const bare = writeDxf2004(doc); assert.equal((await openAs(new TextEncoder().encode(bare), 'a.dxf')).app.textHeight, null, 'verilmedi');
    app.textHeight = v;
    const s = writeDxf2004(doc);
    assert.equal((await openAs(new TextEncoder().encode(s), 'a.dxf')).app.textHeight, v, 'DXF');
    assert.equal((await openAs(dxfToDwgR2000(s).bytes, 'a.dwg')).app.textHeight, v, 'DWG');
    // kaynak yaması: başlıktaki değer aynı kalsa da verilmiş olduğu yazılır
    const b = await openAs(new TextEncoder().encode(bare.replace(/(\$TEXTSIZE\r?\n\s*40\r?\n)[^\r\n]*/, `$1${v}`)), 'b.dxf');
    assert.equal(b.app.textHeight, null); b.app.textHeight = v;
    assert.equal((await openAs(new TextEncoder().encode(writeDxf2004(b.doc)), 'b.dxf')).app.textHeight, v, 'yama');
  }
});

test('TEXTSIZE var olan DWG üzerine yerinde yazılır (R2000, R2018); öteki başlık alanları ve nesneler aynı', async () => {
  const L = await lib();
  for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
    const src = new Uint8Array(readFileSync(new URL('../samples/' + f, import.meta.url))), { doc, app } = await openAs(src, f);
    const file = libredwgSnapshot(L, src).textSize, snap = snapshotDoc(doc, { version: '', layers: [], textSize: file });
    assert.deepEqual(planInplace(doc, snap).ops, [], 'verilmemiş ya da dosyadaki değer: yazılmaz');
    for (const v of [180, 1, 2.5]) {
      app.textHeight = v;
      const p = planInplace(doc, snap); assert.ok(p.ok); assert.deepEqual(p.ops, v === file ? [] : [{ op: 'header', name: 'TEXTSIZE', value: v }]);
      const add = { op: 'add', type: 'LINE', p1: { x: 0, y: 0 }, p2: { x: 1, y: 5 }, layer: 0x10 };
      for (const ops of [[{ op: 'header', name: 'TEXTSIZE', value: v }], [add, { op: 'header', name: 'TEXTSIZE', value: v }]]) {
        const r = saveInplace(src, ops, { lib: L });
        assert.ok(r.ok, `${f} ${v}: ${r.reason} ${(r.problems || []).join('; ')}`);
        const plain = (h) => Object.fromEntries(Object.entries(h).filter(([k, x]) => !['TEXTSIZE', 'HANDSEED'].includes(k) && !(Number.isInteger(x) && x > 1e6))); // büyük tam sayı: tutamaç yerine WASM adresi
        const hdr = (b) => { const ptr = L.dwg_read_data(b.slice().buffer, Dwg_File_Type.DWG), h = L.convert(ptr).header; L.dwg_free(ptr); return h; };
        const a = hdr(src), b = hdr(r.bytes);
        assert.equal(b.TEXTSIZE, v); assert.deepEqual(plain(b), plain(a));
        assert.equal((await openAs(r.bytes, f)).doc.items.size, doc.items.size + ops.length - 1);
      }
    }
  }
});
