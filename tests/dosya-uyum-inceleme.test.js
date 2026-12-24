// Dosya uyumu incelemesi: bulunan ve düzeltilen hataların sınamaları (pafta adı devri, MTEXT dolgu rengi, eğik çoklu kılavuz, tarama bağı)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { transformEntity } from '../src/document.js';
import * as PW from '../src/dxf/patchwriter.js';
import { dwgExtra } from '../src/dxf/entextra.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const open = (t) => quiet(() => openDocument(env, 'k.dxf', new TextEncoder().encode(t))).doc;
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const sample = (f) => fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8').replace(/�/g, 'x').replace(/\r\n/g, '\n');
const get = (d, h) => [...d.items.values()].map((i) => i.e).find((e) => String(e.handle).toUpperCase() === h);
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 5, y: 5, z: 0 } });
const pafta = (name, n) => ({ name, tab: 9, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: Array.from({ length: n }, (_, i) => line(i)), viewports: [] });
const ozet = (d) => d.layouts.map((l) => `${l.name}:${l._doc?.items.size ?? l.entities.length}/${l.viewports.length}`);
/** Model uzayına ham kayıtlar ekler; kayıt: (sahip) => [kod, değer, …] */
const ekle = (f) => {
  const t = sample('layout_test.dxf').split('\n'), own = /BLOCK_RECORD\n +5\n(\w+)\n(?:(?!BLOCK_RECORD)[\s\S])*?\*Model_Space/i.exec(t.join('\n'))[1];
  t.splice(t.indexOf('ENTITIES') + 1, 0, ...f(own).map(String));
  return t.join('\r\n');
};
/** Tutamacı h olan kaydın çiftleri */
const kayit = (s, h) => {
  const l = s.replace(/\r/g, '').split('\n');
  for (let i = 0; i + 1 < l.length; i += 2) {
    if (l[i].trim() !== '0' || l[i + 2]?.trim() !== '5' || l[i + 3] !== h) continue;
    const o = []; let j = i;
    do { o.push([+l[j], l[j + 1]]); j += 2; } while (l[j].trim() !== '0');
    return o;
  }
  return null;
};

for (const k of [0, 1]) {
  test(`pafta yaması: ${k + 1}. paftanın eski adı yeni paftaya verilirse iki pafta da kalır`, () => {
    const d0 = open(sample('layout_test.dxf')); d0.layouts.push(pafta('İKİ', 3), pafta('ÜÇ', 4));
    const src = save(d0), d = open(src), ad = d.layouts[k].name;
    d.layouts[k].name = 'Plan';
    const y = pafta(ad, 7);
    y.viewports.push({ viewportCenter: { x: 50, y: 50 }, width: 40, height: 40, displayCenter: { x: 0, y: 0 }, viewHeight: 40, layer: '0' });
    d.layouts.push(y);
    const t = save(d);
    assert.equal(PW.lastPatchReport.mode, 'patch', PW.lastPatchReport.reason);
    assert.deepEqual(audit(t, audit(src)), []);
    assert.deepEqual(ozet(open(t)), ozet(d));
    assert.equal(save(open(t)), t);
  });
}

const mtext = (ortak, dolgu) => ekle((own) => [0, 'MTEXT', 5, 'FA00', 330, own, 100, 'AcDbEntity', 8, '0', ...ortak, 100, 'AcDbMText', 10, 1, 20, 2, 30, 0, 40, 2.5, 41, 50, 71, 1, 72, 1, 1, 'DENEME', 7, 'Standard', ...dolgu]);
test('MTEXT dolgusu: yazının kendi rengi (420) dolgu sanılmaz; siyah ve koyu mavi gerçek renk ACI olmaz', () => {
  const dolgu = (com, bg) => { const s = save(open(mtext(com, bg)), { patch: false }), r = kayit(s, 'FA00'), i = r.findIndex((p) => p[0] === 90); return [r.slice(0, i).filter((p) => p[0] === 420).map((p) => +p[1]), r.slice(i).filter((p) => p[0] === 63 || (p[0] >= 420 && p[0] < 430)).map((p) => [p[0], +p[1]])]; };
  assert.deepEqual(dolgu([420, 16711680], [90, 1, 63, 2, 45, 1.5, 441, 0]), [[16711680], [[63, 2]]]);
  assert.deepEqual(dolgu([420, 16711680], [90, 1, 63, 3, 421, 65280, 45, 1.5]), [[16711680], [[63, 3], [421, 65280]]]);
  assert.deepEqual(dolgu([], [90, 1, 63, 3, 420, 65280, 45, 1.5])[1], [[63, 3], [421, 65280]]);
  for (const c of [255, 128, 0]) assert.deepEqual(dolgu([], [90, 1, 63, 5, 421, c, 45, 1.5])[1][1], [421, c]);
  assert.deepEqual(dolgu([420, 255], [90, 3, 63, 256, 45, 1.5]), [[255], [[63, 256]]]);
});

test('DWG MTEXT dolgusu: gerçek renk (C2) indekse indirgenmez, ACI (C3) dönüştürücüye kalır', () => {
  const lib = (rgb) => ({ wasmInstance: {}, dwg_get_num_objects: () => 1, dwg_get_object: () => 1, dwg_object_get_dxfname: () => 'MTEXT', dwg_object_to_entity_tio: () => 1, dwg_object_get_handle_object: () => 'A1',
    dwg_dynapi_entity_value: (_, f) => ({ success: 1, data: { bg_fill_flag: 1, bg_fill_color: { index: 5, rgb } }[f] }) });
  assert.deepEqual(dwgExtra(lib(0xc20000ff | 0), 0), { A1: { bg: 0x10000ff } });
  assert.deepEqual(dwgExtra(lib(0xc212ab34), 0), { A1: { bg: 0x12ab34 } });
  assert.deepEqual(dwgExtra(lib(0xc3000005), 0), {});
});

const S = [[0, 100], [20, 80], [40, 60]].map(([a, b]) => [[a, a], [b, a], [b, b], [a, b]]), TH = ['FA01', 'FA02', 'FA03'];
const tarama = (stil, z = 1, egri = false) => ekle((own) => {
  const p = [];
  S.forEach((q, k) => p.push(0, 'LWPOLYLINE', 5, TH[k], 330, own, 100, 'AcDbEntity', 8, '0', 100, 'AcDbPolyline', 90, 4, 70, 1, 43, 0, ...q.flatMap((v) => [10, v[0] * z, 20, v[1]])));
  p.push(0, 'HATCH', 5, 'FA10', 330, own, 100, 'AcDbEntity', 8, '0', 100, 'AcDbHatch', 10, 0, 20, 0, 30, 0, 210, 0, 220, 0, 230, z, 2, 'SOLID', 70, 1, 71, 1, 91, 3);
  S.forEach((q, k) => {
    if (egri && k === 2) p.push(92, 16, 93, 1, 72, 4, 94, 3, 73, 0, 74, 0, 95, 8, 96, 4, ...[0, 0, 0, 0, 1, 1, 1, 1].flatMap((v) => [40, v]));
    else p.push(92, k ? 18 : 3, 72, 0, 73, 1, 93, 4);
    p.push(...q.flatMap((v) => [10, v[0], 20, v[1]]), 97, 1, 330, TH[k]);
  });
  p.push(75, stil, 76, 1, 98, 1, 10, 5, 20, 5);
  return p;
});
test('ilişkili tarama: ada biçimi (75 = 1, 2) sınır nesnesi bağını koparmaz', () => {
  for (const stil of [0, 1, 2]) {
    const s = save(open(tarama(stil)), { patch: false }), r = kayit(s, 'FA10');
    assert.equal(r.find((p) => p[0] === 71)[1], '1', `biçim ${stil}`);
    assert.deepEqual(r.slice(r.findIndex((p) => p[0] === 91)).filter((p) => p[0] === 330).map((p) => p[1]), TH);
    for (const h of TH) assert.ok(kayit(s, h).some((p) => p[0] === 330 && p[1] === 'FA10'), h);
  }
  // ayrı taşınan taramanın bağı yine yazılmaz
  const d = open(tarama(2)); for (const [id, it] of d.items) if (it.e.handle === 'FA10') { const x = structuredClone(it.e); transformEntity(x, [1, 0, 0, 1, 500, 0]); d.commit('taşı', [{ id, before: it.e, after: x }]); }
  assert.equal(kayit(save(d, { patch: false }), 'FA10').find((p) => p[0] === 71)[1], '0');
});
test('çokgene çevrilen tarama yolu: ada biçimi yolu boşaltmaz, −Z normalde noktalar OCS\'de kalır', () => {
  for (const [stil, z] of [[0, 1], [2, 1], [1, 1], [0, -1], [2, -1]]) {
    const d = open(tarama(stil, z, true)); delete get(d, 'FA10').boundaryPaths[2].edges[0].knots;
    const r = kayit(save(d, { patch: false }), 'FA10'), i = r.findLastIndex((p) => p[0] === 93), n = +r[i][1], x = r.slice(i + 1, i + 1 + 2 * n).filter((p) => p[0] === 10).map((p) => +p[1]);
    assert.ok(n > 10, `biçim ${stil}, z ${z}: ${n} köşe`);
    assert.ok(Math.min(...x) >= 39.9 && Math.max(...x) <= 60.1, `biçim ${stil}, z ${z}: ${Math.min(...x)} … ${Math.max(...x)}`);
  }
});

const kilavuz = (f) => {
  const t = sample('example_2000.dxf').split('\n'); let i = 0;
  while (!(t[i].trim() === '0' && t[i + 1] === 'MULTILEADER')) i += 2;
  let j = i + 2; while (t[j].trim() !== '0') j += 2;
  const p = []; for (let k = i; k < j; k += 2) p.push([+t[k], t[k + 1]]);
  const son = p.findIndex((x) => x[0] === 301 && x[1].trim() === '}');
  t.splice(i, j - i, ...f(p, son).flat().map(String));
  return t.join('\r\n');
};
const donustur = (src, m) => { const d = open(src); for (const [id, it] of d.items) if (String(it.e.handle).toUpperCase() === '640') { const x = structuredClone(it.e); transformEntity(x, m); d.commit('dönüştür', [{ id, before: it.e, after: x }]); } return save(d); };
test('ölçeklenen çoklu kılavuz: ok boyu bir kez ölçeklenir (nesnede 42 olsa da olmasa da)', () => {
  // bağlam verisinin 41 / 140 değerleri ölçeklidir, nesnedeki 42 değildir: 1:50 kılavuzda 42 = 4, 140 = 200
  const buyut = (p, son) => p.map((x, i) => (i < son && (x[0] === 41 || x[0] === 140) ? [x[0], 200] : i < son && x[0] === 40 && +x[1] === 1 ? [40, 50] : i > son && x[0] === 45 ? [45, 50] : x));
  for (const [ad, src, ok] of [['1:1', kilavuz((p) => p), 4], ['1:50', kilavuz(buyut), 200], ['42 yok', kilavuz((p, son) => buyut(p, son).filter((x, i) => !(i > son && x[0] === 42))), 200]]) {
    assert.equal(get(open(src), '640').arrowheadSize, ok, ad);
    const e = get(open(donustur(src, [2, 0, 0, 2, 0, 0])), '640');
    assert.equal(e.type, 'MULTILEADER');
    assert.deepEqual([e.arrowheadSize, e.textHeight], [2 * ok, 2 * ok], ad);
  }
});
test('eğik düzlemdeki çoklu kılavuz bozularak yazılmaz: güvenli yola döner', () => {
  const egik = kilavuz((p) => { const i = p.findIndex((x) => x[0] === 11); return p.map((x, k) => (k === i ? [11, 0.6] : k === i + 2 ? [31, 0.8] : x)); });
  assert.ok(!/  0\r?\nMULTILEADER\r?\n/.test(donustur(egik, [1, 0, 0, 1, 5, 5])));
  assert.match(donustur(kilavuz((p) => p), [1, 0, 0, 1, 5, 5]), /\nMULTILEADER\r?\n/);
});
