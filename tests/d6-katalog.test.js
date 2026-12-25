// Katalog kaydı ve satır TCC eğrisi bütün seçicilik görünümlerinde aynı cihazı verir; K / Z eğrisi, Ii kabulü ve gerilim yöntemi farkı yazılır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setup, openDialog } from './_diyalog.js';
import { newPanel, computeProject, panelCsv, rowStatus, rowIssues } from '../src/panel.js';
import * as SEL from '../src/selectivity.js';
import { CatalogStore, applyMainDevice, MCB_MAG } from '../src/catalog.js';
import { newTccDevice, tripModel, tccFromCatalog, deviceLabel, applySetting, toOpenJson, fromOpenJson } from '../src/tcc/devices.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { ikFromPanelResult } from '../src/tcc/overlays.js';
import { deviceResolver } from '../src/net/faultsim.js';
import { selectivitySummary, dimensionProject } from '../src/net/dimension.js';
import { MAGNETIC } from '../src/ampacity.js';
import { INST_LOW } from '../src/net/dergen.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { openWindow } from '../src/ext/tccview.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };

const row = (o) => ({ no: '1', desc: 'D', kind: 'priz', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 16, ...o });
const pano = (o, ...circuits) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);
const lv = (x) => String(x).replace('?', '');
const base = JSON.parse(readFileSync('data/catalog/generic/mccb.json', 'utf8'));
const items = Array.isArray(base) ? base : base.items;
const mccbRec = (o) => { const r = structuredClone(items.find((x) => x.kind === 'MCCB' && x.trip?.kind === 'TM')); r.id = 'test-mccb'; r.electrical.In = [160, 250]; delete r.trip.params.Ii_x; delete r.trip.params.Ii; Object.assign(r.trip.params, o); return r; };
const recs = {};
const lookup = (id) => recs[id] || null;

/** Dört görünüm: PANO, BOYUTLANDIR özeti, ARIZASIM, TCC penceresine eklenen cihazlar */
async function views(p) {
  const res = computeProject([p]), r = res.get(p.name), R = deviceResolver({ list: [p] }, { catalog: lookup }), Ikmax = ikFromPanelResult(r).Ikmax;
  const b = selectivitySummary([p], res, null, [], { catalog: lookup })[0];
  const host = setup([p]), box = await openDialog(host, openWindow);
  const click = (s) => box.querySelectorAll('button').find((x) => x.textContent === s).fire('click');
  click('Ana şalteri ekle');
  const up = host.project().ext.tcc.devices.at(-1);
  return { pano: r.rows[0].sel, boyut: b, sim: evaluatePair(R(`M:${p.name}`).dev, R(`B:${p.name}/1`).dev, { Ikmax }), up };
}

test('ana şalterin katalog kaydı PANO, BOYUTLANDIR, TCC ve ARIZASIM\'de aynı', async () => {
  // Elle: kayıt Ii = 5·In, In 160 → en erken ani açma 0,8 · 5 · 160 = 640 A. Pano alanlarında Ii yok. Ik = 1000 A > 640 A → kısmi, Is = 640 A
  recs['test-mccb'] = mccbRec({ Ii_x: 5 });
  const p = pano({ mainIn: 160, mainKind: 'MCCB', mainCatalogId: 'test-mccb', Ik3: 1 }, row({}));
  const off = SEL.setDeviceCatalog?.(lookup);
  try {
    const v = await views(p);
    for (const k of ['pano', 'boyut', 'sim']) { assert.equal(lv(v[k].level), 'kısmi', k); assert.ok(Math.abs(v[k].Is - 640) < 1, `${k} Is ${v[k].Is}`); }
    assert.ok(tripModel(v.up).tmin(639) > 1 && tripModel(v.up).tmin(641) < 0.01);
    assert.match(SEL.levelText(v.pano), /katalog \/ TCC kaydıyla/);
    // girilen Ii kaydın ayarının yerine geçer: 0,8 · 2000 = 1600 A > 1000 A → tam
    p.mainIi = 2000; const w = await views(p);
    for (const k of ['pano', 'boyut', 'sim']) assert.equal(lv(w[k].level), 'tam', k);
  } finally { off?.(); }
});

test('devrenin katalog kaydı ve kendi TCC eğrisi PANO\'da da geçerli', async () => {
  // Elle: C63 en erken 5 · 63 = 315 A. Cetvelde B16 (80 A) seçici görünür; satırın TCC kaydı D50: en geç 20 · 50 = 1000 A ≥ 315 A → yok
  const p = pano({ mainIn: 63, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.3 }, row({ curve: 'B' }));
  assert.equal((await views(p)).pano.level, 'tam');
  p.circuits[0].tcc = newTccDevice('MCB-60898', { In: 50, curve: 'D' });
  const v = await views(p);
  assert.deepEqual(['pano', 'boyut', 'sim'].map((k) => lv(v[k].level)), ['yok', 'yok', 'yok']);
  // TCC grafiği satırın kendi kaydını çizer
  assert.match(SEL.tccSvg([{ dev: p.circuits[0].tcc, label: 'X', color: '#f00' }]), /<polyline/);
});

test('elle MCCB seçilmiş ana şalterde Ii girilmemişse her görünüm güvenli tarafı kullanır ve kabulü yazar', async () => {
  // Elle: C → en erken ani açma 5 · 250 = 1250 A (Ii = 6,25·In, −%20); Ik = 1500 A → kısmi (10·In olsaydı 2000 A → "tam" denirdi)
  const p = pano({ mainIn: 250, mainKind: 'MCCB', Ik3: 1.5 }, row({}));
  const v = await views(p);
  for (const k of ['pano', 'boyut', 'sim']) { assert.equal(lv(v[k].level), 'kısmi', k); assert.ok(Math.abs(v[k].Is - 1250) < 1, `${k} ${v[k].Is}`); }
  // kısmi metni kabulü de sayar
  assert.match(SEL.levelText(v.pano), /doğrulayın: .*Ii ayarı girilmemiş/);
  assert.match(pairText(v.sim), /Ii ayarı girilmemiş/);
  assert.match(panelCsv(p, [p], null), /en düşük 1\.?563 A/);
});

test('kayıtta Ii yoksa 10·In girilmiş sayılmaz; eski kaydın yazdığı değer de kabuldür', async () => {
  recs['test-mccb'] = mccbRec({});
  const p = pano({ Ik3: 1.5 }, row({}));
  applyMainDevice(p, recs['test-mccb'], { In: 250 });
  assert.deepEqual([p.mainKind, p.mainIi, p.mainIix], ['MCCB', undefined, undefined]);
  const off = SEL.setDeviceCatalog?.(lookup);
  try {
    for (const old of [{}, { mainIix: 10, mainIi: 2500 }]) {
      Object.assign(p, old);
      const v = await views(p);
      for (const k of ['pano', 'boyut', 'sim']) { assert.equal(lv(v[k].level), 'kısmi', k); assert.ok(Math.abs(v[k].Is - 1250) < 1, `${k} ${v[k].Is}`); }
    }
  } finally { off?.(); }
  // elle girilen ayar eşitlemede silinmez
  delete p.mainIix; p.mainIi = 1800; applyMainDevice(p, recs['test-mccb']); assert.equal(p.mainIi, 1800);
  // kayıttaki ayar aralığı kabul aralığıdır
  assert.deepEqual(tccFromCatalog(mccbRec({ Ii: [5, 8] }), 250).parametric.assumedIi, [5, 8]);
});

test('TCC penceresi: kabul edilen Ii aynı değer yazılarak onaylanır', async () => {
  const host = setup([pano({ mainIn: 250, mainKind: 'MCCB', Ik3: 1.5 }, row({}))]), box = await openDialog(host, openWindow);
  box.querySelectorAll('button').find((x) => x.textContent === 'Ana şalteri ekle').fire('click');
  const D = () => host.project().ext.tcc.devices.at(-1);
  assert.ok(D().parametric.assumedIi);
  const inp = box.querySelectorAll('input').find((x) => /kabul/.test(x.getAttribute('placeholder') || ''));
  assert.ok(inp, 'Ii kutusu boş ve kabul silik yazılı'); assert.equal(String(inp.value), '');
  inp.fire('change'); assert.ok(D().parametric.assumedIi, 'boş bırakmak kabulü bitirmez');
  const inp2 = box.querySelectorAll('input').find((x) => /kabul/.test(x.getAttribute('placeholder') || ''));
  inp2.value = '10'; inp2.fire('change');
  assert.equal(D().parametric.assumedIi, undefined); assert.equal(D().device.settings.Ii, 10); assert.doesNotMatch(deviceLabel(D()), /kabul/);
});

test('K eğrisi: PANO ve BOYUTLANDIR aynı sınırla denetler; değerin dayanağı yazılır', () => {
  // Elle: K16 → Ia = 14,4 · 16 = 230,4 A; L = 20 m, 4x16 Cu: Zs ≈ Ze + 0,06 Ω. Ze = 0,3 → Zs·Ia ≈ 83 V ≤ 230 V uygun; Ze = 1,2 → ≈ 290 V > 230 V uygun değil
  const at = (Ze, curve = 'K') => { const p = pano({ mainIn: 63, Ze, supply: 'TN-S' }, row({ curve })); return { p, r: computeProject([p]).get('ADP') }; };
  const a = at(0.3), l = a.r.rows[0].loop;
  assert.ok(Math.abs(l.Ia - 230.4) < 1e-9); assert.equal(l.ok, true); assert.ok(l.Zs * 230.4 < 230);
  const b = at(1.2).r.rows[0].loop; assert.ok(b.Zs * 230.4 > 230); assert.equal(b.ok, false);
  const why = rowIssues(a.p, a.r.rows[0]).map((x) => x.text).join('\n');
  assert.match(why, /K eğrisi IEC 60898-1'de tanımlı değil.*14,4·In alındı/);
  assert.notEqual(rowStatus(a.p, at(1.2).r.rows[0]), 'ok');
  // tanınmayan eğri B sayılmaz
  assert.equal(at(0.3, 'Q').r.rows[0].loop?.ok ?? null, null);
  assert.match(deviceLabel(newTccDevice('MCB-60898', { In: 16, curve: 'K' })), /tipik aralık/);
  assert.match(tripModel(newTccDevice('MCB-60898', { In: 16, curve: 'Z' })).basis, /tipik üretici değeri/);
  assert.match(pairText(evaluatePair(newTccDevice('MCB-60898', { In: 63, curve: 'C' }), newTccDevice('MCB-60898', { In: 10, curve: 'K' }), { Ikmax: 200 })), /K10: ani açma aralığı tipik üretici değeri/);
});

test('sınıra yakın: Zs·Ia, U0 ile cmin·U0 arasındaysa iki pencere öbür yöntemin sonucunu söyler, yargı değişmez', () => {
  // Elle: cmin·U0 = 0,9 · 230 = 207 V. C16 → Ia = 160 A; Zs·Ia = 225 V için Zs = 1,406 Ω
  const mk = (Ze) => { const p = pano({ mainIn: 63, Ze, supply: 'TN-S' }, row({})); const res = computeProject([p]); return { p, res, r: res.get('ADP') }; };
  const z0 = mk(1).r.rows[0].loop.Zs - 1, x = mk(225 / 160 - z0), l = x.r.rows[0].loop;
  assert.ok(l.Zs * 160 > 207 && l.Zs * 160 < 230); assert.equal(l.ok, true);
  const why = (q) => rowIssues(q.p, q.r.rows[0]).map((i) => i.text).join('\n');
  assert.match(why(x), /Sınıra yakın|sınıra yakın/); assert.doesNotMatch(why(mk(0.5)), /sınıra yakın/);
  const c3 = (q) => dimensionProject({ list: [q.p], cur: 0, ext: {} }).rows[0].criteria.c3;
  const c = c3(x); assert.equal(c.status, 'bad'); assert.match(c.lines.join('\n'), /PANO yöntemi/);
  assert.doesNotMatch(c3(mk(0.5)).lines.join('\n'), /PANO yöntemi/); assert.doesNotMatch(c3(mk(3)).lines.join('\n'), /PANO yöntemi/);
});

test('ani açma aralıkları tek kaynaktan: B 3–5, C 5–10, D 10–20, K 8–14,4, Z 2–3,6', () => {
  const hand = { B: [3, 5], C: [5, 10], D: [10, 20], K: [8, 14.4], Z: [2, 3.6] };
  assert.deepEqual({ ...SEL.MAG }, hand); assert.deepEqual({ ...MCB_MAG }, hand);
  for (const [k, [lo, hi]] of Object.entries(hand)) {
    assert.equal(MAGNETIC[k], hi); assert.equal(INST_LOW[k], lo);
    const m = tripModel(newTccDevice('MCB-60898', { In: 10, curve: k })); assert.ok(m.tmin(lo * 10 + 0.1) < 0.02 && m.tmax(hi * 10 + 0.1) < 0.11, k);
  }
});

test('tali pano çıkışının TCC kaydı PANO ve BOYUTLANDIR\'da aynı; satıra katalog kimliği yazılmaz (metrajda iki kez sayılmaz)', () => {
  // Elle: çıkış kaydı B20 → en erken 3 · 20 = 60 A; tali ana şalter C40 en geç 400 A ≥ 60 A → yok (alanlardaki C125: 5 · 125 = 625 A > 400 A)
  const ana = pano({ mainIn: 125, mainKind: 'MCB', mainCurve: 'C', Ik3: 0.5 }), tali = pano({ name: 'TP', parent: 'ADP', mainIn: 40, mainKind: 'MCB', mainCurve: 'C' }, row({ In: 6, curve: 'B' }));
  Object.assign(tali.feeder, { In: 125, curve: 'C' });
  const run = () => { const res = computeProject([ana, tali]), v = res.get('ADP').rows.find((r) => r.virtual); return { v, pano: res.get('TP').mainSel, boyut: selectivitySummary([ana, tali], res, null, []).find((x) => /çıkışı/.test(x.up)) }; };
  const a = run(); assert.notEqual(a.pano.level, 'yok'); assert.equal(lv(a.pano.level), lv(a.boyut.level));
  tali.feeder.tcc = newTccDevice('MCB-60898', { In: 20, curve: 'B' }); tali.feeder.catalogId = 'x';
  const b = run(); assert.equal(b.pano.level, 'yok'); assert.equal(b.boyut.level, 'yok'); assert.equal(b.v.catalogId, undefined);
});

test('pano penceresi: katalogdan / veri tablosundan gelen K ve Z eğrisi listede görünür ve korunur', async () => {
  const p = pano({ mainIn: 63, mainKind: 'MCB', mainCurve: 'Z', parent: '' }, row({ curve: 'K' })), host = setup([p]);
  const box = await openDialog(host, () => panelDialog());
  const opts = box.querySelectorAll('select').map((s) => s.querySelectorAll('option').map((o) => o.textContent)).filter((o) => o[0] === 'B' && o[1] === 'C');
  assert.ok(opts.some((o) => o.includes('K')), 'devre K'); assert.ok(opts.some((o) => o.includes('Z')), 'ana şalter Z');
  assert.ok(opts.every((o) => !(o.includes('K') && o.includes('Z'))), 'elle seçimde önerilmez');
  assert.equal(p.circuits[0].curve, 'K'); assert.equal(p.mainCurve, 'Z');
});

test('elektronik birim (ETU) kaydında ayar aralığı en olumsuz uçla alınır; girilen ayar kabulü bitirir', async () => {
  // Elle: Isd 2…10, Ii 2…12, In 250 → en erken ani açma 0,85 · 2 · 250 = 425 A (S: 0,9 · 2 · 250 = 450 A, en az 0,09 s). Ik = 2500 A → kısmi, Is = 425 A
  recs.etu = { id: 'etu', kind: 'ACB', electrical: { In: [250] }, trip: { kind: 'ETU', params: { Ir: [0.4, 1], tr: 10, Isd: [2, 10], tsd: [0.1, 0.4], Ii: [2, 12] } } };
  const p = pano({ mainIn: 250, mainKind: 'MCCB', mainCatalogId: 'etu', Ik3: 2.5 }, row({}));
  const off = SEL.setDeviceCatalog(lookup);
  try {
    const v = await views(p);
    for (const k of ['pano', 'boyut', 'sim']) { assert.equal(lv(v[k].level), 'kısmi', k); assert.ok(Math.abs(v[k].Is - 425) < 1, `${k} ${v[k].Is}`); }
    assert.match(SEL.levelText(v.pano), /ETU 250 A ayarları girilmemiş.*Isd 2…10/);
    assert.doesNotMatch(panelCsv(p, [p], null), /10·In kabul edildi/);
    // kayıt açık JSON'a yazılıp okunsa da kabul kalır; ayar girilince biter
    const d = fromOpenJson(JSON.parse(JSON.stringify(toOpenJson(v.up)))).devices[0];
    assert.deepEqual(d.parametric.assumedSet, { Isd: [2, 10], tsd: [0.1, 0.4], Ii: [2, 12] });
    for (const [k, x] of [['Isd', 10], ['tsd', 0.4], ['Ii', 12]]) applySetting(d, k, x);
    assert.equal(d.parametric.assumedSet, undefined);
    assert.equal(evaluatePair(d, newTccDevice('MCB-60898', { In: 16, curve: 'C' }), { Ikmax: 2500 }).level, 'tam'); // 0,9 · 10 · 250 = 2250 A'de ≥ 0,36 s
    // alt cihaz olarak en geç uç: 2500 A'de (S: 1,1 · 10 · 250 = 2750 A) hâlâ L bölgesinde
    assert.ok(tripModel(v.up).tmax(2500) > 1);
  } finally { off(); delete recs.etu; }
});

test('eski sürümün 10·In yazdığı kayıtta Ii varsa kaydın ayarı geçerlidir', async () => {
  // Elle: kayıt Ii = 7·In → 0,8 · 7 · 250 = 1400 A < Ik 1800 A → kısmi (10·In: 2000 A → yanlış "tam")
  recs['test-mccb'] = mccbRec({ Ii: 7 });
  const p = pano({ mainIn: 250, mainKind: 'MCCB', mainCatalogId: 'test-mccb', mainIix: 10, mainIi: 2500, Ik3: 1.8 }, row({}));
  const off = SEL.setDeviceCatalog(lookup);
  try {
    const v = await views(p);
    for (const k of ['pano', 'boyut', 'sim']) { assert.equal(lv(v[k].level), 'kısmi', k); assert.ok(Math.abs(v[k].Is - 1400) < 1, `${k} ${v[k].Is}`); }
    delete p.mainIix; assert.equal((await views(p)).pano.level, 'tam'); // pencerede yazılan 2500 A girilmiş ayardır
  } finally { off(); }
});

test('kayıtlı cihazlı büyük panoda aynı çift bir kez değerlendirilir', () => {
  const up = newTccDevice('TM-60947', { In: 250 }), s = (id, Ik) => SEL.selectivity(up, newTccDevice('MCB-60898', { id, In: 16 }), Ik);
  assert.equal(s('a', 1234).detail, s('b', 1234).detail); assert.notEqual(s('a', 1234).detail, s('a', 1235).detail);
});

test('TT: metal döngüden türetilen Ze ile PANO da "uygun" demez; öbür yöntem notu yazılmaz', () => {
  // C16, Zs·Ia 207 V ile 230 V arasında; TT, KAK yok
  const p = pano({ mainIn: 63, Ze: 1.34, sys: 'TT', Ra: 5 }, row({ kind: 'motor', rcd: false }));
  const r = computeProject([p]).get('ADP').rows[0]; assert.notEqual(r.loop?.ok, true);
  const R = dimensionProject({ list: [p], cur: 0, ext: {} }).rows[0].criteria.c3;
  assert.doesNotMatch(R.lines.join('\n'), /PANO yöntemi/);
});

test('ana şalterin Ii kutusuna A yerine kat yazılırsa girilmiş ayar sayılmaz', () => {
  // Elle: çıkış Ii 1500 A → en erken 0,8 · 1500 = 1200 A; tali ana şalter 250 A, "8" yazılmış. Kabul 10·In → en geç 1,2 · 2500 = 3000 A ≥ 1200 A → yok (8 A sayılsaydı 9,6 A → yanlış "tam")
  const ana = pano({ mainIn: 400, mainKind: 'MCCB', Ik3: 1.2 }), tali = pano({ name: 'TP', parent: 'ADP', mainIn: 250, mainKind: 'MCCB', mainIi: 8, Ik3: 1.1 }, row({}));
  Object.assign(tali.feeder, { In: 400, Ii: 1500 });
  const r = computeProject([ana, tali]).get('TP');
  assert.equal(r.mainSel.level, 'yok');
  assert.match(panelCsv(tali, [ana, tali], null), /10·In kabul edildi/);
});
