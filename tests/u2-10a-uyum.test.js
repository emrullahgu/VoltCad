// Ü2.10a ikinci AutoCAD uyumluluk turu: pencere katmanları, SORTENTSTABLE, sayfa ayarları, dinamik blok verisi.
// Fikstür: VoltCAD'in kendi yazdığı DXF'e metinle eklenen AutoCAD yapıları (sentetik) + samples/ (depoda; indirme yok).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { effectiveBlockName, dynamicBlockKind } from '../src/dxf/x2model.js';
import { lastX2Stats } from '../src/dxf/x2write.js';
import { setVpFrozen, setVpOverride } from '../src/vplayers.js';
import { registry } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/dxfpatch.js';
import '../src/ext/plot.js';
import '../src/ext/uyum2a.js';
import '../src/ext/vcad2.js';

import { openDxf, recsOf, typ, g, hOf, audit, LN, VP, FX, full } from './fixtures/u2-10a.mjs';

const patch = (doc) => { const t = writeDxf2004(doc); assert.equal(PW.lastPatchReport.mode, 'patch', JSON.stringify(PW.lastPatchReport)); return t; };
const xs = (doc) => doc.order.map((id) => doc.items.get(id).e).map((e) => (e.type === 'LINE' ? 'L' + e.startPoint.x : e.name));
const VPS = (doc) => doc.layouts[0].viewports;

/** Belgenin beklenen (kaynaktaki) hali */
function check(doc, what = '') {
  const [a, b] = VPS(doc);
  assert.deepEqual(a.frozenLayers, ['B'], what); assert.equal(b.frozenLayers, undefined);
  assert.equal(a.layerOvr?.A?.aci, 5, what); assert.equal(a.layerOvr.A.color, '#0000ff'); assert.equal(b.layerOvr?.A?.tr, 50, what);
  assert.deepEqual(xs(doc), ['L2', 'L3', '*U5', 'KAPI', 'L1'], what);
  assert.deepEqual(doc.blocks.get('KAPI').entities.map((e) => e.startPoint.x), [1, 0], what);
  assert.equal(effectiveBlockName(doc, '*U5'), 'KAPI', what); assert.equal(dynamicBlockKind(doc, '*U5'), 'instance');
}
const objBody = (txt, type) => recsOf(txt).filter((r) => typ(r) === type);
function checkText(txt, what) {
  audit(txt);
  const lo = objBody(txt, 'LAYOUT').find((r) => r.some((p) => p[0] === 1 && p[1] === 'P1'));
  assert.equal(g(lo, 2), 'OCE TDS600.pc3', what); assert.equal(g(lo, 4), 'Ozel_Rulo_(914.00_x_2000.00_MM)'); assert.equal(g(lo, 7), 'proje.ctb');
  for (const [c, v] of [[40, 7.25], [41, 3.5], [44, 914], [45, 2000], [70, 8880], [76, 2], [77, 5], [78, 450], [148, 1.5]]) assert.equal(Number(g(lo, c)), v, `${what} LAYOUT ${c}`);
  const ps = objBody(txt, 'PLOTSETTINGS').find((r) => g(r, 1) === 'RULO');
  assert.equal(g(ps, 2), 'OCE TDS600.pc3', what); assert.equal(Number(g(ps, 78)), 450);
  assert.ok(/katman verisi/.test(txt)); assert.ok(/katman XDATA/.test(txt));
}
function checkDyn(txt, what) {
  assert.equal(objBody(txt, 'ACAD_EVALUATION_GRAPH').length, 1, what);
  const p = objBody(txt, 'BLOCKVISIBILITYPARAMETER')[0]; assert.ok(p, what);
  const br = recsOf(txt).find((r) => typ(r) === 'BLOCK_RECORD' && g(r, 2) === 'KAPI');
  const u = recsOf(txt).find((r) => typ(r) === 'BLOCK_RECORD' && g(r, 2) === '*U5');
  assert.equal(g(u, 1005), hOf(br), what);
  assert.ok(recsOf(txt).some((r) => typ(r) === 'LINE' && hOf(r) === g(p, 331)), what + ' görünürlük nesnesi');
  assert.equal(g(objBody(txt, 'ACDB_BLOCKREPRESENTATION_DATA')[0], 340), hOf(br), what);
}

test('okuma: pencere katmanları, çizim sırası, etkin blok adı', () => check(openDxf(FX.txt)));

test('değişmeyen DXF yama ile aynen yazılır', () => {
  const out = patch(openDxf(FX.txt));
  assert.equal(out.replace(/\r/g, ''), FX.txt.replace(/\r/g, ''));
});

test('tam yeniden yazım: bütün veri korunur ve geri okunur', () => {
  const doc = openDxf(FX.txt), out = full(doc);
  checkText(out, 'tam'); checkDyn(out, 'tam'); check(openDxf(out), 'tam');
  assert.equal(lastX2Stats.dynLost, 0); assert.equal(lastX2Stats.sort, 2);
  const again = full(openDxf(out)); checkText(again, '2. tur'); checkDyn(again, '2. tur');
});

test('.vcad gidiş dönüşünden sonra tam yazım aynı veriyi taşır', () => {
  const doc = openDxf(FX.txt), o = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument(); d2.loadNative(o, 'a.vcad');
  check(d2, 'vcad'); const out = full(d2); checkText(out, 'vcad'); checkDyn(out, 'vcad');
});

// ---------------------------------------------------------------- düzenleme → yama

const only = (a, b) => { const A = new Map(recsOf(a).map((r) => [typ(r) + hOf(r), JSON.stringify(r)])), B = new Map(recsOf(b).map((r) => [typ(r) + hOf(r), JSON.stringify(r)])); return [...B].filter(([k, v]) => A.get(k) !== v && !/^SECTION/.test(k)).map(([k]) => k).sort(); };

test('yama: pencere dondurma ve geçersiz kılma yalnız ilgili kayıtları değiştirir', () => {
  const doc = openDxf(FX.txt), [a, b] = VPS(doc);
  setVpFrozen(a, 'B', false); setVpFrozen(b, 'A', true);
  setVpOverride(a, 'A', { color: '#123456', lw: 50, lt: 'CONTINUOUS' });
  const out = patch(doc); audit(out);
  const d = openDxf(out), [x, y] = VPS(d);
  assert.equal(x.frozenLayers, undefined); assert.deepEqual(y.frozenLayers, ['A']);
  assert.deepEqual(x.layerOvr.A, { color: '#123456', lw: 50, lt: 'CONTINUOUS' }); assert.equal(y.layerOvr.A.tr, 50);
  const ch = only(FX.txt, out);
  assert.ok(ch.every((k) => /^(VIEWPORT|LAYER|XRECORD|DICTIONARY)/.test(k)), ch.join());
  assert.equal(ch.filter((k) => k.startsWith('VIEWPORT')).length, 2);
  checkText(out, 'yama'); checkDyn(out, 'yama');
  setVpOverride(a, 'A', null); setVpOverride(b, 'A', null);
  const o2 = patch(doc); audit(o2);
  assert.ok(!/_OVR/.test(o2)); assert.equal(VPS(openDxf(o2))[0].layerOvr, undefined); assert.ok(/katman verisi/.test(o2));
});

test('yama ve tam yazım: DRAWORDER, silme ve ekleme sıra tablosunu günceller', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt);
    doc.order = [doc.order[4], ...doc.order.slice(0, 4)]; // L1 arkaya
    let out = save(doc); audit(out);
    assert.deepEqual(xs(openDxf(out)), ['L1', 'L2', 'L3', '*U5', 'KAPI'], save.name);
    const d2 = openDxf(FX.txt);
    const id = d2.order[0]; // L2 silinir, yeni nesne en alta
    d2.commit('sil', [{ id, before: d2.items.get(id).e, after: null }]);
    d2._insert(LN(9)); d2.order = [d2.order[d2.order.length - 1], ...d2.order.slice(0, -1)];
    out = save(d2); audit(out);
    assert.deepEqual(xs(openDxf(out)), ['L9', 'L3', '*U5', 'KAPI', 'L1'], save.name);
    checkText(out, save.name); checkDyn(out, save.name);
  }
});

test('yama: yalnız silme de sıra tablosunda sarkan başvuru bırakmaz', () => {
  const doc = openDxf(FX.txt), id = doc.order[4];
  doc.commit('sil', [{ id, before: doc.items.get(id).e, after: null }]);
  const out = patch(doc); audit(out); assert.deepEqual(xs(openDxf(out)), ['L2', 'L3', '*U5', 'KAPI']);
});

test('yeni pencere yama ile yazılır; paftada sıra değişikliği korunur', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), L = doc.layouts[0];
    L.viewports.push({ ...VP(380), frozenLayers: ['A'], layerOvr: { B: { tr: 30 } } });
    L.entities.reverse();
    const out = save(doc); audit(out);
    const M = openDxf(out).layouts[0];
    assert.equal(M.viewports.length, 3, save.name); assert.deepEqual(M.viewports[2].frozenLayers, ['A']); assert.equal(M.viewports[2].layerOvr.B.tr, 30);
    assert.equal(M.viewports[2].viewHeight, 40);
    assert.deepEqual(M.entities.map((e) => e.startPoint.x), [6, 5], save.name);
  }
});

test('sayfa ayarı: yalnız değişen alan yazılır, bilinmeyen yazıcı ve kâğıt kalır', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), s = doc._pageSetups.current.P1;
    s.styleTable = 'monochrome.ctb'; s.lwScale = !s.lwScale;
    const lo = objBody(save(doc), 'LAYOUT').find((r) => r.some((p) => p[0] === 1 && p[1] === 'P1'));
    assert.equal(g(lo, 7), 'monochrome.ctb', save.name); assert.equal(g(lo, 2), 'OCE TDS600.pc3'); assert.equal(g(lo, 4), 'Ozel_Rulo_(914.00_x_2000.00_MM)');
    assert.equal(Number(g(lo, 70)), 8880 ^ 64, save.name); assert.equal(Number(g(lo, 44)), 914); assert.equal(Number(g(lo, 78)), 450);
  }
});

test('dinamik blok: taşınan örnek ve yeniden adlandırılan tanım bağı koparmaz', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), it = [...doc.items.values()].find((i) => i.e.name === '*U5');
    const after = structuredClone(it.e); after.insertionPoint.x += 5;
    doc.commit('taşı', [{ id: it.id ?? it.e.id, before: it.e, after }]);
    const out = save(doc); audit(out); checkDyn(out, save.name);
  }
});

test('katman silme ve yeniden adlandırma pencere verisinde sarkma bırakmaz', () => {
  for (const save of [patch, full]) {
    const doc = openDxf(FX.txt), L = doc.layers.get('A');
    doc.layers.delete('A'); L.name = 'YENI'; doc.layers.set('YENI', L);
    for (const it of doc.items.values()) if (it.e.layer === 'A') it.e.layer = 'YENI';
    for (const fn of registry.layerRename) fn(doc, 'A', 'YENI');
    const out = save(doc); audit(out);
    const d = openDxf(out);
    assert.equal(VPS(d)[0].layerOvr.YENI.aci, 5, save.name); assert.equal(VPS(d)[1].layerOvr.YENI.tr, 50); assert.ok(/katman verisi/.test(out));
  }
});
