// Katalog kaydı v1 inceleme düzeltmeleri (2c-2): ana şalter Ii ölçeklemesi, RCBO → MCB değişimi, devre/cihaz uyumu,
// MCB 2,55·In üst süresi (In > 32 A: 120 s), trafo/güç başlık eşlemesi, sayı listesi ayrıştırma
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  CatalogStore, applyDevice, applyMainDevice, syncProject, mcbCurvePoints, curvePointsFor, toNumList, validateRecord,
} from '../src/catalog.js';
import { readCatalogFile, mapRows, matchHeader, guessMapping } from '../src/catalog-import.js';
import { computePanel, mainDevice, examplePanel } from '../src/panel.js';

const GEN_DIR = 'data/catalog/generic';
const loadGeneric = (st = new CatalogStore()) => {
  for (const f of fs.readdirSync(GEN_DIR).filter((x) => x.endsWith('.json'))) {
    const r = st.load('generic', JSON.parse(fs.readFileSync(`${GEN_DIR}/${f}`, 'utf8')));
    assert.deepEqual(r.errors, [], f);
  }
  return st;
};

test('ana şalter MCCB, otomatik In: sabit Ii yazılmaz, Ii = Ii_x · kullanılan In', () => {
  const st = loadGeneric();
  const pn = examplePanel();
  assert.ok(!(+pn.mainIn > 0)); // varsayılan: otomatik In
  pn.circuits.push({ no: '9', desc: 'Kurgu yük', kind: 'diger', phase: '3F', P: 45, cos: 0.9, L: 10, cable: 'NYY 5x25', S: 25, curve: 'C', In: 0, rcd: false });
  applyMainDevice(pn, st.get('gen-mccb-100-3p-tm-36ka'));
  assert.equal(pn.mainKind, 'MCCB');
  assert.equal(pn.mainIi, undefined);
  assert.equal(pn.mainIix, 10);
  const r = computePanel(pn);
  assert.ok(r.main > 16, String(r.main));
  const d = mainDevice(pn, r.main);
  assert.equal(d.Ii, 10 * r.main);
  // eşitleme aynı değeri geri yazmaz
  assert.deepEqual(syncProject({ list: [pn] }, (id) => st.get(id)).changes, []);
  // sabit In: mainIi yazılır
  applyMainDevice(pn, st.get('gen-mccb-100-3p-tm-36ka'), { In: 63 });
  assert.deepEqual([pn.mainIn, pn.mainIi, pn.mainIix], [63, 630, 10]);
  // eski kayıtlarda (mainIix yok) 10·In geri dönüşü korunur
  assert.equal(mainDevice({ mainKind: 'MCCB' }, 80).Ii, 800);
});

test('RCBO yerine MCB: RCBO\'dan gelen KAK kaldırılır, eşitleme kullanıcı seçimini geri almaz', () => {
  const st = loadGeneric();
  const pn = examplePanel();
  const c = pn.circuits[0];
  c.In = 16;
  applyDevice(c, st.get('gen-rcbo-1pn-b-typea-6ka'));
  assert.equal(c.rcdCatalogId, 'gen-rcbo-1pn-b-typea-6ka');
  applyDevice(c, st.get('gen-mcb-1p-c-10ka'));
  assert.deepEqual([c.catalogId, c.curve, c.Icn, c.rcd, c.rcdCatalogId], ['gen-mcb-1p-c-10ka', 'C', 10, false, undefined]);
  const r = syncProject({ list: [pn] }, (id) => st.get(id));
  assert.deepEqual(r.changes, []);
  assert.deepEqual([c.catalogId, c.curve, c.Icn], ['gen-mcb-1p-c-10ka', 'C', 10]);
  // ayrı RCCB + MCB: MCB değişince ayrı KAK korunur
  const c2 = pn.circuits[1];
  applyDevice(c2, st.get('gen-mcb-1p-b-6ka'));
  applyDevice(c2, st.get('gen-rccb-2p-typeac'));
  applyDevice(c2, st.get('gen-mcb-1p-c-6ka'));
  assert.deepEqual([c2.rcd, c2.rcdCatalogId], [true, 'gen-rccb-2p-typeac']);
});

test('devre koruması uyumu: MCCB devreye uygulanmaz, kutup sayısı – faz uyarısı', () => {
  const st = loadGeneric();
  const pn = examplePanel();
  const m = pn.circuits[3]; // 3F motor, D eğrisi
  assert.equal(m.phase, '3F');
  assert.throws(() => applyDevice(m, st.get('gen-mccb-100-3p-tm-36ka')), /devre koruması olarak kullanılamaz/);
  assert.equal(m.catalogId, undefined);
  const warnings = [];
  applyDevice(m, st.get('gen-mcb-1p-c-6ka'), { warnings });
  assert.equal(warnings.length, 1);
  assert.match(warnings[0].msg, /1 kutuplu.*3 fazlı/);
  const w2 = [];
  applyDevice(pn.circuits[0], st.get('gen-mcb-3p-c-6ka'), { warnings: w2 });
  assert.match(w2[0].msg, /tek fazlı/);
  const w3 = [];
  applyDevice(m, st.get('gen-mcb-3p-c-6ka'), { warnings: w3 });
  assert.deepEqual(w3, []);
  // eşitleme uyarıları raporlar
  pn.circuits[2].catalogId = 'gen-mcb-3p-b-6ka';
  const r = syncProject({ list: [pn] }, (id) => st.get(id));
  assert.ok(r.warnings.some((w) => /tek fazlı/.test(w.msg)));
});

test('MCB bandı: 2,55·In üst süresi In ≤ 32 A için 60 s, In > 32 A için 120 s', () => {
  assert.deepEqual(mcbCurvePoints('B', 16).hi[1], [2.55, 60]);
  assert.deepEqual(mcbCurvePoints('B', 40).hi[1], [2.55, 120]);
  const cp = mcbCurvePoints('C');
  assert.deepEqual(cp.hi[1], [2.55, 60]);
  assert.deepEqual(cp.hi_InGt32[1], [2.55, 120]);
  const st = loadGeneric();
  const rec = st.get('gen-mcb-1p-b-6ka');
  assert.ok(validateRecord(rec).ok);
  assert.deepEqual(curvePointsFor(rec, 32).hi[1], [2.55, 60]);
  assert.deepEqual(curvePointsFor(rec, 63).hi[1], [2.55, 120]);
  assert.deepEqual(curvePointsFor(st.get('gen-rcbo-1pn-b-typea-6ka'), 40).hi[1], [2.55, 120]);
  // hi_InGt32 olmayan kayıt: hi kullanılır
  assert.deepEqual(curvePointsFor({ trip: { curve_points: { unit: 'xIn', lo: [], hi: [[2.55, 60]] } } }, 63).hi, [[2.55, 60]]);
  assert.equal(curvePointsFor({ trip: null }, 63), null);
});

test('başlık eşleme: "S [kVA]" trafo gücü, "P [kW]" güç; kesit ve Pk eşlemesi korunur', () => {
  assert.deepEqual(matchHeader('S [kVA]'), { key: 'Sr_kVA', scale: 1 });
  assert.deepEqual(matchHeader('S (kVA)'), { key: 'Sr_kVA', scale: 1 });
  assert.deepEqual(matchHeader('S [MVA]'), { key: 'Sr_kVA', scale: 1000 });
  assert.deepEqual(matchHeader('P [kW]'), { key: 'P_W', scale: 1000 });
  assert.deepEqual(matchHeader('P [W]'), { key: 'P_W', scale: 1 });
  assert.equal(matchHeader('S [mm²]').key, 'S_mm2');
  assert.equal(matchHeader('S').key, 'S_mm2');
  assert.deepEqual(matchHeader('Pk [kW]'), { key: 'Pk_W', scale: 1000 });
  assert.deepEqual(matchHeader('Pk [W]'), { key: 'Pk_W', scale: 1 });
  assert.equal(matchHeader('IΔn [mA]').key, 'IdN_mA');
  const t = readCatalogFile('t.csv', 'S [kVA];uk [%];Pk [kW];Açıklama\n630;4;6,5;Kurgu trafo 630\n');
  assert.deepEqual(guessMapping(t.rows[0]).map((m) => m && m.key), ['Sr_kVA', 'uk_pct', 'Pk_W', 'description']);
  const r = mapRows(t.rows, { delimiter: t.delimiter, sourceDate: '2026-11-30' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.records[0].kind, 'TRAFO');
  assert.deepEqual([r.records[0].electrical.Sr_kVA, r.records[0].electrical.Pk_W], [630, 6500]);
});

test('toNumList: "6-63" iki uç değer, "6,10" liste; ondalık virgül korunur', () => {
  assert.deepEqual(toNumList('6-63'), [6, 63]);
  assert.deepEqual(toNumList('6 – 63'), [6, 63]);
  assert.deepEqual(toNumList(['6-63']), [6, 63]);
  assert.deepEqual(toNumList('6,10'), [6, 10]);
  assert.deepEqual(toNumList('2,5'), [2.5]);
  assert.deepEqual(toNumList('0,75'), [0.75]);
  assert.deepEqual(toNumList('1,6'), [1.6]);
  assert.deepEqual(toNumList('6,10,16'), [6, 10, 16]);
  assert.deepEqual(toNumList('-5'), [-5]);
  // CSV içe aktarmada "In" sütunu "6-63" artık uyarı vermez
  const t = readCatalogFile('m.csv', 'Açıklama;In [A];Eğri;Kutup\nKurgu MCB;6-63;C;1\n');
  const r = mapRows(t.rows, { delimiter: t.delimiter, sourceDate: '2026-11-30' });
  assert.deepEqual(r.warnings.filter((w) => /sayı listesi/.test(w.msg)), []);
  assert.deepEqual(r.records[0].electrical.In, [6, 63]);
});
