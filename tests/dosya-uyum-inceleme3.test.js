// Dosya uyumu, üçüncü bağımsız inceleme: yeni kodlu proxy / ışık içeren DXF'te paftalar, SECTIONOBJECT, bütün paftaların değişmesi, ad devrinde
// pafta sırası, R2000'de ışık, kayıp raporunda VoltCAD'in kendi kaydı, ölçü stilinin ok bloğu, dolgu rengi 420, yerleşik çoklu kılavuz stili
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument, SAVERS } from './roundtrip/harness.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { freshIdentity } from '../src/dxfident.js';
import { styleTable } from '../src/mleader.js';
import { saveReport } from '../src/lossreport.js';
import { purgePreview, purgeApply } from '../src/block/purge.js';
import * as PW from '../src/dxf/patchwriter.js';
import { recsOf, textOf, typ, g, hOf, audit, augment } from './fixtures/uyum3.mjs';
import { zengin } from './fixtures/dosya-uyum.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; const son = () => { console.log = l; console.warn = w; }; let r; try { r = f(); } catch (e) { son(); throw e; } if (r?.then) return r.finally(son); son(); return r; };
const openB = (b, n) => quiet(() => openDocument(env, n, b)).doc;
const open = (t) => openB(new TextEncoder().encode(t), 'k.dxf');
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const sample = (f) => fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8').replace(/�/g, 'x');
const H = (e) => String(e.handle).toUpperCase();
const byH = (d, h) => [...d.items.values()].map((i) => i.e).find((e) => H(e) === h);
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: 0, y: 5, z: 0 } });
const pafta = (name, xs, tab = 9) => ({ name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: xs.map(line), viewports: [] });
const ozet = (d) => d.layouts.map((l) => `${l.name}:${l.entities.map((e) => e.startPoint?.x)}`);
/** Model uzayının başına kayıt ekler; f: (sahip) => çiftler */
const ekle = (src, f, ver = null) => {
  const R = recsOf(src), ms = hOf(R.find((r) => typ(r) === 'BLOCK_RECORD' && /^\*model_space$/i.test(g(r, 2)))), hd = R[0];
  R.splice(R.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === 'ENTITIES') + 1, 0, f(ms));
  hd[hd.findIndex((p) => p[1].trim() === '$HANDSEED') + 1][1] = 'FFFF';
  if (ver) hd[hd.findIndex((p) => p[1].trim() === '$ACADVER') + 1][1] = ver;
  return textOf(R.flat());
};
const base = (lay = []) => { const d = new CadDocument(); d.addEntities('x', [line(1)]); d.layouts = lay; d.reindex(); return save(d); };

test('R2010+ grup kodlu proxy (160 / 161) ve R2018 (71 / 97): paftalar yitmez, içerikleri model uzayına düşmez', () => {
  const src = augment(sample('layout_test.dxf')), t = src.txt || src, d0 = open(t), lay = ozet(d0);
  assert.equal(lay.length, 2);
  for (const [ver, r18] of [['AC1024', false], ['AC1032', true]]) {
    const R = recsOf(t), p = R.find((r) => typ(r) === 'ACAD_PROXY_ENTITY'), i = p.findIndex((q) => q[0] === 95);
    for (const q of p) if (q[0] === 92) q[0] = 160; else if (q[0] === 93) q[0] = 161;
    if (r18) p.splice(i, 1, [71, '23'], [97, '0']);
    R[0][R[0].findIndex((q) => q[1].trim() === '$ACADVER') + 1][1] = ver;
    const d = open(textOf(R.flat()));
    assert.deepEqual(ozet(d), lay, ver);
    assert.equal(d.items.size, d0.items.size, ver);
    assert.equal([...d.items.values()].filter((x) => x.e.type === 'ACAD_PROXY_ENTITY').length, 1);
  }
});

test('ışık (LIGHT) ve bölüm nesnesi (SECTIONOBJECT): R2010+ DXF\'te pafta yitmez, kayıtta tür adı korunur', () => {
  const isik = recsOf(sample('example_2000.dxf')).find((r) => hOf(r) === '75E').slice(3).filter((p) => p[0] !== 330 && p[0] !== 102 && p[0] !== 360);
  const V = { LIGHT: isik, SECTIONOBJECT: [[100, 'AcDbEntity'], [8, '0'], [100, 'AcDbSection'], [90, '1'], [91, '1'], [1, 'S']] };
  for (const [T, body] of Object.entries(V)) {
    const t = ekle(sample('layout_test.dxf'), (ms) => [[0, T], [5, 'F01'], [330, ms], ...body], 'AC1032'), d = open(t);
    assert.deepEqual([d.layouts.length, d.items.size, byH(d, 'F01')?.type], [1, 5, T]);
    assert.equal(save(d), t, 'dokunulmadan kaydedilen dosya aynı');
    for (const o of [{}, { patch: false }]) {
      const e = open(save(d, o));
      assert.deepEqual([e.layouts.length, e.items.size, byH(e, 'F01')?.type], [1, 5, T]);
    }
  }
});

for (const s of SAVERS.filter((x) => x.id === 'dwg2000-js' || (x.id === 'dwg2000-wasm' && env.hasFork))) {
  test(`DWG R2000 (${s.id}): ışıktan sonra eklenen nesne çizimi yinelemez; ışık kayıp raporunda`, async () => {
    const d = open(sample('example_2000.dxf')), add = [];
    for (let k = 1; k < 3; k++) { const x = structuredClone(byH(d, '75E')); transformEntity(x, [1, 0, 0, 1, 1000 * k, 0]); freshIdentity(d, x); add.push(x); }
    d.addEntities('kopya', [...add, { ...line(77) }]);
    assert.equal(saveReport(d, { dwg: true }).lost.LIGHT, 3);
    const n = openB(await quiet(async () => s.save({ env, doc: d })), 'k.dwg'), hs = [...n.items.values()].map((i) => i.e.handle).filter(Boolean);
    assert.equal(new Set(hs).size, hs.length, 'yinelenen nesne yok');
    assert.equal([...n.items.values()].filter((i) => i.e.startPoint?.x === 77).length, 1);
  });
}

test('pafta yaması: bütün paftalar silinip yenileri konunca dosya baştan yazılmaz', () => {
  const src = base([pafta('Layout1', [1, 2], 1), pafta('Layout2', [3], 2)]);
  for (const f of [(d) => { d.layouts = [pafta('A3 Yatay', [7, 8, 9])]; }, (d) => { d.layouts = [pafta('A3', [7]), pafta('Layout1', [8, 9])]; }]) {
    const d = open(src); f(d);
    const t = save(d);
    assert.equal(PW.lastPatchReport.mode, 'patch', PW.lastPatchReport.reason);
    assert.deepEqual(audit(t, audit(src)), []);
    assert.deepEqual(ozet(open(t)), ozet(d));
  }
});

test('pafta yaması: silinen paftanın adını alan paftada çizim sırası korunur', () => {
  const d = open(base([pafta('P0', [1, 2], 1), pafta('P1', [3], 2)]));
  d.layouts.splice(1, 1); d.layouts[0].name = 'P1'; d.layouts[0].entities.reverse();
  const t = save(d);
  assert.equal(PW.lastPatchReport.mode, 'patch');
  assert.deepEqual(ozet(open(t)), ['P1:2,1']);
});

test('kayıp raporu: VoltCAD\'in kendi kimlik kaydı ve köşe sözlüğü "yazılamayan XRECORD" sayılmaz; yabancı XRECORD sayılır', () => {
  const B = base();
  assert.equal(saveReport(open(B), { patch: false }).objs.XRECORD, undefined);
  assert.equal(saveReport(open(zengin(B).txt), { patch: false }).objs.XRECORD, undefined);
  assert.ok(saveReport(openB(new Uint8Array(fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url))), 'k.dwg'), { patch: false }).objs.XRECORD > 0);
});

test('PURGE: ölçü stilinin ok bloğu kullanılıyor sayılır; tam yazımda stil okunu yitirmez', () => {
  const oklar = (t) => { const R = recsOf(t), br = new Map(R.filter((r) => typ(r) === 'BLOCK_RECORD').map((r) => [hOf(r), g(r, 2).toUpperCase()])); return R.filter((r) => typ(r) === 'DIMSTYLE' && g(r, 342)).map((r) => `${g(r, 2)}:${br.get(g(r, 342))}`); };
  const src = sample('layout_test.dxf'), d = open(src), was = oklar(src).filter((x) => !/undefined/.test(x)), p = purgePreview(d, {}).purgeable;
  assert.ok(was.some((x) => /_ARCHTICK/.test(x)));
  assert.ok(!p.blocks.some((n) => /ARCHTICK|CLOSEDBLANK/i.test(n)), String(p.blocks));
  assert.ok(!purgePreview(d, { keepBlocks: [[...d.blocks.keys()][0]] }).purgeable.blocks.some((n) => /ARCHTICK/i.test(n)));
  purgeApply(d, p, {});
  assert.deepEqual(oklar(save(d, { patch: false })), was);
});

test('MTEXT dolgu rengi 420 ile yazılmışsa yazının kendi rengi değişmez', () => {
  const B = base();
  for (const [com, idx, rgb] of [[[], 256, undefined], [[[62, '3']], 3, undefined], [[[62, '3'], [420, '65280']], 257, 65280]]) {
    const d = open(ekle(B, (ms) => [[0, 'MTEXT'], [5, 'F01'], [330, ms], [100, 'AcDbEntity'], [8, '0'], ...com, [100, 'AcDbMText'], [10, '0'], [20, '0'], [30, '0'], [40, '2'], [41, '9'], [71, '1'], [1, 'a'], [90, '1'], [63, '5'], [420, '128'], [45, '1.5']])), e = byH(d, 'F01');
    assert.deepEqual([e.colorIndex, e.color], [idx, rgb]);
    const r = recsOf(save(d, { patch: false })).find((x) => hOf(x) === 'F01');
    assert.equal(g(r, 421), '128');
  }
});

test('tam yazım: çoklu kılavuz stil tablosunun açılması ya da .vcad kaydı dosyadaki "Standard" stilini ezmez; düzenlenen stil yazılır', () => {
  const src = sample('example_2000.dxf'), of = (t) => recsOf(t).find((r) => typ(r) === 'MLEADERSTYLE'), bosluk = g(of(src), 43);
  const d = open(src); styleTable(d);
  assert.equal(g(of(save(d, { patch: false })), 43), bosluk);
  const e = new CadDocument(); quiet(() => e.loadNative(JSON.parse(JSON.stringify(open(src).toNative())), 'k.vcad'));
  assert.equal(g(of(save(e, { patch: false })), 43), bosluk);
  styleTable(d).Standard.gap = 5;
  assert.notEqual(g(of(save(d, { patch: false })), 43), bosluk);
});
