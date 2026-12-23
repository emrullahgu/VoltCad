// Ü2.10b'nin Ü2.10a (tablo sözlükleri, dinamik blok), Ü2.7 (proxy) ve Ü2.4 (resim) ile birlikte çalışması: tek çizimde hepsi, bütün kayıt yolları.
// Fikstür sentetiktir: tests/fixtures/u2-10a.mjs + tests/proxy-fixtures.js + burada eklenen bağlam verisi, ölçü ve XRECORD bağları.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { dwgTarget } from '../src/dxfpass.js';
import { saveReport } from '../src/lossreport.js';
import { contextsOf } from '../src/dxf/annoctx.js';
import * as PW from '../src/dxf/patchwriter.js';
import { FX, openDxf, openBuf, recsOf, textOf, typ, g, hOf } from './fixtures/u2-10a.mjs';
import { registry } from '../src/ext-api.js';
import { loadExtensions } from './roundtrip/harness.js';
import * as F from './proxy-fixtures.js';
import * as X from './raster-fixture.js';

await loadExtensions();
const { afterDxfLoad } = await import('../src/ext/annoscale.js');
registry.loadHooks.push((db, doc) => { afterDxfLoad(doc); }); // uygulamada registerInit içinde kaydedilir
const HEX = (h) => String(h).trim().toUpperCase().replace(/^0+(?=.)/, '');
/** Yinelenen tutamaç yok, işaretçiler tanımlı (kaynaktaki DEAD1 dışında), $HANDSEED bütün tutamaçların üstünde */
function audit(txt) {
  const R = recsOf(txt), have = new Set(), bad = []; let max = 0;
  const own = (r) => { for (const [c, v] of r.slice(1)) if ((c === 5 && typ(r) !== 'DIMSTYLE') || c === 105) return HEX(v); return null; };
  for (const r of R) { if (typ(r) === 'SECTION' || typ(r) === 'CLASS') continue; const h = own(r); if (!h) continue; if (have.has(h)) bad.push('yinelenen ' + h); have.add(h); max = Math.max(max, parseInt(h, 16)); }
  for (const r of R) for (const [c, v] of r.slice(1)) if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399)) { const h = HEX(v); if (h !== '0' && h !== 'DEAD1' && !have.has(h)) bad.push(`${typ(r)} ${c} -> ${h}`); }
  assert.deepEqual(bad, []);
  const hd = R[0], i = hd.findIndex((p) => p[1] === '$HANDSEED'); assert.ok(parseInt(hd[i + 1][1], 16) > max, 'HANDSEED');
}

/** FX + *U5 örneğinde iki ölçekli bağlam verisi + L1 çizgisinde tablo sözlüğünün nesnesini gösteren XRECORD + proxy */
function fixture() {
  const R = recsOf(FX.txt), nod = R.find((r) => typ(r) === 'DICTIONARY'), add = [];
  const ins = R.find((r) => typ(r) === 'INSERT' && g(r, 2) === '*U5'), xd = R.find((r) => typ(r) === 'DICTIONARY' && hOf(r) === g(ins, 360));
  const sl = nod[nod.findIndex((p) => p[0] === 3 && p[1] === 'ACAD_SCALELIST') + 1]?.[1], sd = R.find((r) => typ(r) === 'DICTIONARY' && hOf(r) === sl);
  assert.ok(sd, 'şablonda ölçek listesi');
  [['C01', '1:50', 50], ['C02', '1:100', 100]].forEach(([h, n, d]) => { sd.push([3, 'BR' + h], [350, h]); add.push([[0, 'SCALE'], [5, h], [330, sl], [100, 'AcDbScale'], [70, '0'], [300, n], [140, '1.0'], [141, `${d}.0`], [290, '0']]); });
  xd.push([3, 'AcDbContextDataManager'], [360, 'C10']);
  const D = (h, own, ...e) => [[0, 'DICTIONARY'], [5, h], [330, own], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], ...e];
  const ctx = (h, sc, def, x) => [[0, 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS'], [5, h], [330, 'C11'], [100, 'AcDbObjectContextData'], [70, '3'], [290, def], [100, 'AcDbAnnotScaleObjectContextData'], [340, sc], [100, 'AcDbBlkrefObjectContextData'], [50, '0.0'], [10, x], [20, '0.0'], [30, '0.0'], [41, '1.0'], [42, '1.0'], [43, '1.0']];
  add.push(D('C10', hOf(xd), [3, 'ACDB_ANNOTATIONSCALES'], [360, 'C11']), D('C11', 'C10', [3, '*A1'], [360, 'C12'], [3, '*A2'], [360, 'C13']), ctx('C12', 'C01', '1', '20.0'), ctx('C13', 'C02', '0', '25.0'));
  const lay = R.find((r) => typ(r) === 'LAYER' && g(r, 2) === 'A'), rec = R.find((r) => typ(r) === 'XRECORD' && g(r, 1) === 'katman verisi');
  const ln = R.find((r) => typ(r) === 'LINE' && g(r, 8) === 'A'); ln.splice(2, 0, [102, '{ACAD_XDICTIONARY'], [360, 'C20'], [102, '}']);
  add.push(D('C20', hOf(ln), [3, 'BAG'], [360, 'C21']), [[0, 'XRECORD'], [5, 'C21'], [330, 'C20'], [100, 'AcDbXrecord'], [280, '1'], [1, 'bag'], [330, hOf(rec)], [340, hOf(lay)], [331, hOf(ln)]]);
  const ci = R.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === 'CLASSES');
  R.splice(ci + 1, 0, [[0, 'CLASS'], [1, 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS'], [2, 'AcDbBlkrefObjectContextData'], [3, 'ObjectDBX Classes'], [90, '1153'], [280, '0'], [281, '0']]);
  const oi = R.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === 'OBJECTS'); R.splice(R.findIndex((r, i) => i > oi && typ(r) === 'ENDSEC'), 0, ...add);
  return F.addProxies(textOf(R.flat()));
}
const SRC = fixture();
const MODES = [['yama', {}], ['tam', { patch: false }], ['dwg', DWG_DXF_OPTS]];
const u5 = (d) => [...d.items.values()].find((i) => i.e.name === '*U5');
const edit = (d, it, m) => d.modifyIds('taşı', [it.id], (e) => transformEntity(e, m));
const save = (d, n, o) => { const t = writeDxf2004(d, o); if (n === 'yama') assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); audit(t); return t; };
const ofType = (t, k) => recsOf(t).filter((r) => typ(r) === k);
const ctxX = (t) => ofType(t, 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS').map((r) => +g(r, 10)).sort((a, b) => a - b);

test('DWG hedefi tek ölçütle belirlenir: opts.dwg', () => {
  assert.ok(dwgTarget(DWG_DXF_OPTS)); assert.ok(DWG_DXF_OPTS.proxyBlock);
  assert.ok(!dwgTarget({ patch: false, mleaderNative: false }), 'yalnız yamasız DXF, DWG hattı değildir'); assert.ok(!dwgTarget(undefined));
});

test('taşınan dinamik ve açıklamalı örnek: temsil verisi kalır, bağlam konumları birlikte güncellenir', () => {
  for (const [n, o] of MODES) {
    const d = openDxf(SRC); assert.ok(contextsOf(u5(d).e, d._nat), 'bağlam okundu'); edit(d, u5(d), [1, 0, 0, 1, 5, 0]);
    const t = save(d, n, o);
    assert.deepEqual(ctxX(t), [25, 30], n);
    assert.equal(ofType(t, 'ACDB_BLOCKREPRESENTATION_DATA').length, n === 'dwg' ? 0 : 1, n);
    assert.equal(saveReport(d, { dwg: n === 'dwg' }).xdict, 0, n);
    if (n !== 'dwg') { const d2 = openDxf(t); assert.equal(u5(d2).e._pass.dynName, '*U5'); assert.equal(contextsOf(u5(d2).e, d2._nat).list.length, 2); }
  }
});

test('döndürülen dinamik ve açıklamalı örnek: eskiyen bağlam yazılmaz, temsil verisi kalır, raporda bir kez sayılır', () => {
  for (const [n, o] of MODES) {
    const d = openDxf(SRC); edit(d, u5(d), [0, 1, -1, 0, 0, 0]);
    const t = save(d, n, o);
    assert.deepEqual(ctxX(t), [], n); assert.ok(!/AcDbContextDataManager/.test(t), n);
    assert.equal(ofType(t, 'ACDB_BLOCKREPRESENTATION_DATA').length, n === 'dwg' ? 0 : 1, n);
    assert.equal(saveReport(d, { dwg: n === 'dwg' }).xdict, 1, n);
  }
});

test('tablo sözlüğündeki nesneye varlıktan giden işaretçi tam yazımda boşalmaz', () => {
  for (const [n, o] of MODES) {
    const t = save(openDxf(SRC), n, o), b = ofType(t, 'XRECORD').find((r) => g(r, 1) === 'bag'), k = ofType(t, 'XRECORD').find((r) => g(r, 1) === 'katman verisi');
    assert.ok(k, n); assert.deepEqual(b.slice(b.findIndex((p) => p[0] === 1) + 1).map((p) => p[1]), [hOf(k), hOf(ofType(t, 'LAYER').find((r) => g(r, 2) === 'A')), hOf(ofType(t, 'LINE').find((r) => g(r, 8) === 'A'))], n);
  }
});

test('adı değişen katmana giden işaretçi, eski adı alan yeni katmana değil, aynı kayda bağlı kalır', () => {
  for (const [n, o] of MODES.slice(1)) { // yamada katmanlar adla eşlenir: aynı adlı yeni katman kaynağın kaydıdır
    const d = openDxf(SRC), L = d.layers.get('A'), bag = (t) => ofType(t, 'XRECORD').find((r) => g(r, 1) === 'bag');
    d.layers.delete('A'); d.layers.set('YENI', { ...L, name: 'YENI' }); for (const fn of registry.layerRename) fn(d, 'A', 'YENI');
    d.layers.set('A', { ...L, name: 'A' }); // çizgi yeni 'A' katmanındadır: kendisi değişmedi, uzantı sözlüğü yazılır
    const t = save(d, n, o), r = bag(t); assert.ok(r, n);
    assert.equal(g(r, 340), hOf(ofType(t, 'LAYER').find((q) => g(q, 2) === 'YENI')), n);
  }
});

test('proxy: tam yazımda ve yamada ham kalır, R2000 hattında grafiğinin bloğu olur; nesne bir kez sayılır', () => {
  for (const [n, o] of MODES) {
    const d = openDxf(SRC), t = save(d, n, o), dwg = n === 'dwg';
    assert.equal(ofType(t, 'ACAD_PROXY_ENTITY').length, dwg ? 0 : 1, n);
    const r = saveReport(d, { dwg, proxyBlock: dwg, patch: n === 'yama' });
    assert.deepEqual([r.kept.ACAD_PROXY_ENTITY || 0, r.converted.ACAD_PROXY_ENTITY || 0, r.lost.ACAD_PROXY_ENTITY || 0], dwg ? [0, 1, 0] : [1, 0, 0], n);
    assert.equal(r.dyn, dwg ? 1 : 0, n);
  }
});

test('DWG proxy varlığı yerel kayıt okumasından sonra ham gövdesini korur ve bir kez eklenir', () => {
  const d = openBuf(Buffer.from(F.dwg2000WithProxies().bytes), 'p.dwg'), P = [...d.items.values()].map((i) => i.e).filter((e) => e.type === 'ACAD_PROXY_ENTITY');
  assert.ok(P.length); assert.equal(new Set(P.map((e) => HEX(e.handle))).size, P.length);
  for (const e of P) { assert.ok(e._pass.raw); assert.ok(e._pass.sig, 'özet alındı'); assert.equal(e._pass.nid, d._nat.id); }
  const t = writeDxf2004(d, { patch: false }); assert.equal(ofType(t, 'ACAD_PROXY_ENTITY').length, P.length);
});

test('R2010+ ölçünün kendi grafiği DXF 2004 tam yazımında 92 koduyla yazılır', () => {
  const S = recsOf(X.rasterDxf()), base = recsOf(FX.txt), ms = g(base.find((r) => typ(r) === 'LINE'), 330);
  assert.ok(S.length);
  base[0][base[0].findIndex((p) => p[1] === '$ACADVER') + 1][1] = 'AC1032';
  const ei = base.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === 'ENTITIES');
  base.splice(ei + 1, 0, [[0, 'DIMENSION'], [5, 'C50'], [330, ms], [100, 'AcDbEntity'], [8, '0'], [160, '8'], [310, '0800000000000000'], [100, 'AcDbDimension'], [2, 'KAPI'], [10, '0.0'], [20, '5.0'], [30, '0.0'], [11, '5.0'], [21, '5.0'], [31, '0.0'], [70, '32'], [71, '5'], [42, '10.0'], [3, 'Standard'], [100, 'AcDbAlignedDimension'], [13, '0.0'], [23, '0.0'], [33, '0.0'], [14, '10.0'], [24, '0.0'], [34, '0.0'], [100, 'AcDbRotatedDimension']]);
  const src = textOf(base.flat()), dim = (t) => ofType(t, 'DIMENSION')[0].map((p) => p[0]);
  const f = dim(save(openDxf(src), 'tam', { patch: false })); assert.ok(f.includes(92) && !f.includes(160));
  assert.ok(dim(save(openDxf(src), 'yama', {})).includes(160));
});

test('resim ve yüksek tutamaçlı korunan nesneler: tam yazımda $HANDSEED hepsinin üstünde', () => {
  const src = X.rasterDxf().replace(/\bD12\b/g, 'FFF12');
  for (const [n, o] of MODES) { const d = X.open(src), t = X.quiet(() => save(d, n, o)); assert.equal(ofType(t, 'IMAGE').length, 3, n); assert.ok(!saveReport(d, { dwg: n === 'dwg', proxyBlock: n === 'dwg' }).lost.IMAGE); }
});
