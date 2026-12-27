// eksikler.md bulguları: her sınama düzeltmeden önce başarısızdı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, mainDevice, mainDeviceLow } from '../src/panel.js';
import { iiAssumedText } from '../src/rules/panel-level.js';
import { electricalReport } from '../src/elreport.js';
import { buildNetGraph, nodeLabel } from '../src/netgraph.js';
import { collectExport } from '../src/ifc/collect.js';
import { costQuantities } from '../src/boqcost.js';
import { catalogLinks, itemHint, guessCatalog } from '../src/spec/sartname.js';
import { CadDocument } from '../src/document.js';

const dev = (o) => ({ no: '1', desc: 'Motor', kind: 'priz', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x120', S: 120, curve: 'C', In: 16, ...o });
const pano = (o = {}, circuits = [dev()]) => Object.assign(newPanel(), { name: 'ADP', Icn: 25, circuits, feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' } }, o);

test('125 A üstü ana şalter: tür MCB seçili olsa da kompakt şalterdir (ad, eğri, seçicilik, rapor)', async () => {
  const p = pano({ mainIn: 250, mainKind: 'MCB', mainCurve: 'C', Ik3: 1.5 });
  assert.deepEqual(mainDevice(p, 250), { kind: 'MCCB', In: 250, Ii: 2500 });
  assert.equal(mainDevice(p, 125).kind, 'MCB');
  assert.equal(mainDevice({ ...p, mainIi: 2000 }, 250).Ii, 2000);
  const r = computeProject([p]).get('ADP');
  // Elle: Ii girilmedi → güvenli taraf C eğrisinin alt sınırı 5 · 250 = 1250 A; Ik = 1500 A > 1250 A → "tam" denmez
  assert.equal(mainDeviceLow(p, 250).Ii * 0.8, 1250);
  assert.equal(Math.round(r.rows[0].sel.Is), 1250); assert.notEqual(r.rows[0].sel.level, 'tam');
  // Ii = 2500 A girilirse 0,8 · 2500 = 2000 A > 1500 A → tam
  assert.equal(computeProject([{ ...p, mainIi: 2500 }]).get('ADP').rows[0].sel.level, 'tam');
  assert.match(iiAssumedText(p, r, (x) => String(x), (s, v) => s.replace('{list}', v?.list)), /Ana şalter \(Ii = 2500 A\)/);
  const s = [];
  class Doc { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} para(x) { s.push(x); } kv(x) { s.push(JSON.stringify(x)); } table() {} }
  await electricalReport([p], {}, null, { Doc });
  assert.match(s.join('\n'), /MCCB 250 A, Ii = 2\.?500 A/); assert.doesNotMatch(s.join('\n'), /MCB C250/);
});

test('125 A üstü şalter ağ grafiğinde ve IFC\'de "C250 A" diye adlandırılmaz', () => {
  const list = [pano({ mainIn: 250, mainCurve: 'C' }, [dev({ In: 160 }), dev({ no: '2', In: 100, devKind: 'MCCB' }), dev({ no: '3' })]), pano({ name: 'T1', parent: 'ADP', feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu', In: 200, curve: 'C' } })];
  const G = buildNetGraph(new CadDocument(), { list });
  const ad = (k) => nodeLabel(G, k);
  assert.match(ad('M:ADP'), / 250 A$/); assert.match(ad('B:ADP/1'), / 160 A$/); assert.match(ad('B:ADP/2'), / 100 A$/); assert.match(ad('B:ADP/→T1'), / 200 A$/);
  assert.match(ad('B:ADP/3'), / C16 A$/);
  const items = collectExport(new CadDocument(), { project: { list } }).items.filter((x) => x.cls === 'IfcProtectiveDevice' && x.pre === 'CIRCUITBREAKER');
  const bul = (r) => items.find((x) => x.name.includes(r) || x.p.circuit === r);
  assert.equal(bul('ADP-1 ').name, 'ADP-1 MCCB 160 A'); assert.match(bul('ADP-1 ').typeName, /MCCB 160 A/); assert.ok(!bul('ADP-1 ').p.curve);
  assert.equal(bul('ADP-2 ').name, 'ADP-2 MCCB 100 A'); assert.equal(bul('ADP-3 ').name, 'ADP-3 C16 A');
  assert.match(bul('ADP/→T1').typeName, /MCCB 200 A/); assert.match(items.find((x) => x.name === 'ADP ana şalter').typeName, /MCCB 250 A/);
});

test('teknik şartname: kompakt şalter kalemi katalog kaydına bağlanır', () => {
  const list = [pano({}, [dev({ In: 100, devKind: 'MCCB', catalogId: 'x-mccb' })])];
  const row = costQuantities(list).rows.find((r) => /MCCB/.test(r.item));
  assert.deepEqual(catalogLinks(list).get(row.key), ['x-mccb']);
  const hint = itemHint(row);
  assert.deepEqual(hint, { type: 'mccb', In: 100, poles: 3 });
  assert.equal(guessCatalog(hint, [{ id: 'a', kind: 'MCB', electrical: { In: [100], poles: 3 } }, { id: 'b', kind: 'MCCB', electrical: { In: [100], poles: 3 } }])?.id, 'b');
});

test('kaydedilemeyen dosya sessiz kalmaz: karşılaştırma CSV, makro ve SVG kayıt hatası söylenir, yakalanan hata iki kez yazılmaz', async () => {
  const { trackSave, watchSaveFailures } = await import('../src/savefail.js');
  const olay = new EventTarget(), ileti = [], bekle = () => new Promise((r) => setTimeout(r, 5));
  watchSaveFailures(olay, (m, bad) => ileti.push([m, bad]));
  const eski = process.listeners('unhandledRejection'); process.removeAllListeners('unhandledRejection');
  const kopru = (reason) => olay.dispatchEvent(Object.assign(new Event('unhandledrejection', { cancelable: true }), { reason })); process.on('unhandledRejection', kopru);
  try {
    const hata = () => { throw new Error("Error invoking remote method 'save-file': Error: Diskte yeterli yer yok."); };
    const dugme = async () => { await trackSave(hata); ileti.push('kaydedildi'); }; // compare.js exportCsv / macros.js '.vmac kaydet' biçimi
    dugme(); await bekle();
    assert.deepEqual(ileti, [['Dosya kaydedilemedi: Diskte yeterli yer yok.', true]]);
    try { await trackSave(hata); } catch { ileti.push('yakalandı'); }
    await bekle(); assert.deepEqual(ileti.slice(1), ['yakalandı']);
    Promise.reject(new Error('başka')); await bekle(); assert.equal(ileti.length, 2); // kayıt dışı hatalara karışmaz
    assert.equal(await trackSave(async () => null), null); // vazgeçme hata değildir
  } finally { process.removeListener('unhandledRejection', kopru); for (const f of eski) process.on('unhandledRejection', f); }
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
  for (const re of [/function saveBlob[(]name[^]{0,300}trackSave[(][(][)] => desktop[.]saveFile/, /const exportSvgFile = .*trackSave/, /const exportPng = .*trackSave/, /watchSaveFailures\(window/]) assert.match(src, re);
});

test('gerçek siyah: yalnız indeks taşıyan DWG R2000 ve DXF R12 kaydında koyu kırmızı (18) değil 7 yazılır', async () => {
  const { nearestAci } = await import('../src/colors.js'), { writeDxf } = await import('../src/dxfwriter.js'), { writeDxf2004 } = await import('../src/dxf2004.js');
  assert.equal(nearestAci('#000000'), 7); assert.equal(nearestAci('#050505'), 7);
  assert.equal(nearestAci('#333333'), 250); assert.equal(nearestAci('#4d0000'), 18); assert.equal(nearestAci('#ffffff'), 7);
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'LINE', layer: '0', colorIndex: 257, color: 0, startPoint: { x: 0, y: 0 }, endPoint: { x: 9, y: 9 } }]);
  const satir = (s) => { const L = s.split(/\r?\n/).map((x) => x.trim()), i = L.lastIndexOf('LINE'); const o = {}; for (let k = i + 1; L[k] !== '0' && k < L.length; k += 2) o[L[k]] ??= L[k + 1]; return o; };
  assert.equal(satir(writeDxf(d))['62'], '7');
  const e = satir(writeDxf2004(d)); assert.equal(e['62'], '7'); assert.equal(e['420'], '0');
});

test('sayı alanı sayının tamamını okur: "1.250,5 m" 1,25 değil 1250,5; anlaşılmayan yazımın ilk parçası alınmaz', async () => {
  const { leadNum } = await import('../src/leadnum.js'), { parseNum, lpsBoq, makeInsert, DOWN_BLOCK } = await import('../src/lightning.js'), { numOf } = await import('../src/light/illum.js');
  for (const [s, v] of [['h=2,5 m', 2.5], ['L=1.250,5 m', 1250.5], ['1,250.5', 1250.5], ['L = 1 250,5 m', 1250.5], ['1.250', 1.25], ['12', 12], [',5 m', 0.5], ['-3.5°', -3.5], ['1.234.567', 1234567], ['h=3.', 3], [4, 4], ['1e3', 1000]]) {
    assert.equal(leadNum(s), v, String(s)); assert.equal(parseNum(s), v); assert.equal(numOf(s), v);
  }
  for (const s of ['1.2.3', 'abc', '', null]) assert.ok(Number.isNaN(leadNum(s)), String(s));
  assert.equal(leadNum('16 A', { start: true }), 16); assert.ok(Number.isNaN(leadNum('yok 5', { start: true })));
  const d = new CadDocument(); d.addEntities('x', [makeInsert(DOWN_BLOCK, 0, 0, 1, 'YK-INIS', { YK_NO: 'İ1', YK_L: '1.250,5 m' })]);
  assert.equal(lpsBoq(d).rows.find((r) => r.unit === 'm').qty, 1250.5);
  const { normalizeDc } = await import('../src/dc/schema.js');
  assert.equal(normalizeDc({ Isc_A: '1.250,5 A' }, 'BATTERY').Isc_A, 1250.5);
});

test('metraj farkı: birimi farklı aynı kalem tek satırda karşılaştırılmaz; m ↔ km çevrilir', async () => {
  const { quantityDiff, mergePrices } = await import('../src/progress/revdiff.js');
  const R = (unit, qty) => [{ key: 'K|a', cat: 'K', item: 'a', unit, qty }];
  const fiyat = mergePrices(new Map([['K|a', { price: 10, poz: 'P1', unit: 'm' }]]), new Map([['K|a', { price: 500, poz: 'P2', unit: 'adet' }]]));
  const d = quantityDiff(R('m', 12), R('adet', 12), { prices: fiyat, keepSame: true });
  assert.deepEqual(d.rows.map((r) => [r.status, r.unit, r.qOld, r.qNew, r.dAmt]).sort(), [['added', 'adet', 0, 12, 6000], ['removed', 'm', 12, 0, -120]]);
  assert.deepEqual([d.totals.old, d.totals.new], [120, 6000]);
  assert.equal(quantityDiff(R('m', 12), R('adet', 12), {}).rows.length, 2);
  // Elle: 1,5 km = 1500 m → 1600 m: +100 m · 10 = +1000
  const m = quantityDiff(R('km', 1.5), R('m', 1600), { prices: fiyat }).rows; assert.equal(m.length, 1);
  assert.deepEqual([m[0].unit, m[0].qOld, m[0].qNew, m[0].dQty, m[0].dAmt], ['m', 1500, 1600, 100, 1000]);
  assert.equal(quantityDiff(R('m', 1500), R('km', 1.5), { prices: fiyat }).totals.d, 0);
  assert.equal(quantityDiff(R('adet', 3), R('ad', 3), {}).rows.length, 0); // yazımı farklı aynı birim
  const q = costQuantities([], null, null, { extra: [['m', 5], ['km', 0.1], ['adet', 2]].map(([unit, qty], i) => ({ id: String(i), cat: 'Ek', item: 'x', unit, qty })) });
  assert.deepEqual(q.rows.map((r) => [r.unit, r.qty]), [['m', 105], ['adet', 2]]);
});

const cizgi = (x1, y1, x2, y2) => ({ type: 'LINE', layer: '0', startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
test('UZAT: 1.000.000 m üstü koordinatlı DXF yeniden açılınca ucu sınırda duran çizgi ve yay takılmaz, sonraki sınıra uzar', async () => {
  const { entityEdges, extendAt } = await import('../src/trimmodes.js');
  const kenar = (...l) => { const o = []; for (const e of l) entityEdges({ e, prims: [] }, false, o); return o; };
  const R = (n) => +n.toPrecision(15); // DXF yazıcılarının sayı biçimi: 15 anlamlı hane
  const oku = (e) => { const c = structuredClone(e); for (const k of ['startPoint', 'endPoint', 'center']) if (c[k]) { c[k].x = R(c[k].x); c[k].y = R(c[k].y); } return c; };
  for (const [X, Y] of [[0, 0], [1000123.4, 1100567.8], [1234567.891, 1034567.123], [5012345.6, 10123456.7]]) for (let i = 1; i < 178; i++) {
    const a = (i * Math.PI) / 180 + 0.003, B = 2 + i / 97, k = 0.61 / 0.37, c = Math.cos(a), s = Math.sin(a);
    if (Math.abs(Math.atan(k) - a) > 0.05) { // eğik sınır x = B'de, sonraki düşey sınır x = 9'da
      const S = kenar(oku(cizgi(X + B - c, Y + B * k - s, X + B + c, Y + B * k + s)), oku(cizgi(X + 9, Y - 40, X + 9, Y + 40)));
      const l = oku(cizgi(X, Y, X + B, Y + B * k)), r = extendAt(l, l.endPoint.x, l.endPoint.y, S);
      assert.ok(r && Math.abs(r.e.endPoint.x - X - 9) < 1e-6, `çizgi ${X} ${i}: ${r?.e.endPoint.x - X}`);
    }
    // r = 2 yayı a açısındaki sınırda biter, sonraki sınır 1 rad ileride
    const isin = (q) => oku(cizgi(X + 1.5 * Math.cos(q), Y + 1.5 * Math.sin(q), X + 2.5 * Math.cos(q), Y + 2.5 * Math.sin(q)));
    const yay = oku({ type: 'ARC', layer: '0', center: { x: X, y: Y, z: 0 }, radius: 2, startAngle: a - 1, endAngle: a });
    const q = extendAt(yay, X + 2 * c, Y + 2 * s, kenar(isin(a), isin(a + 1)));
    assert.ok(q && Math.abs(Math.sin(q.e.endAngle - a - 1)) < 1e-6, `yay ${X} ${i}`);
  }
});

test('EXTRIM: harita koordinatındaki çok küçük sınırda gösterilen yan kırpılır', async () => {
  const { extrim } = await import('../src/commands/express2.js');
  for (const [X, Y] of [[0, 0], [500123.4, 4300567.8]]) for (const w of [1, 1e-3, 1e-4]) for (const ters of [false, true]) {
    const v = [[0, 0], [w, 0], [w, w], [0, w]].map(([x, y]) => ({ x: X + x, y: Y + y })); if (ters) v.reverse();
    const d = new CadDocument(); d.addEntities('x', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: v }, cizgi(X - 2 * w, Y + 0.4 * w, X + 3 * w, Y + 0.4 * w)]);
    const id = [...d.items.keys()][0], boy = (p) => extrim(d, id, p)[0].add.map((e) => +((e.endPoint.x - e.startPoint.x) / w).toFixed(2));
    assert.deepEqual(boy([X + w / 2, Y + w / 2]), [2, 2], `iç ${X} ${w}`); // içi kırpılır: iki dış parça (2w + 2w) kalır
    assert.deepEqual(boy([X - w, Y + w / 2]), [1], `dış ${X} ${w}`);
  }
});

test('CSV: birimli ölçünün başına görünen kesme işareti konmaz, formül koruması ve gidiş dönüş sürer; sayılar binliksiz ve belge dilinin ondalığıyla', async () => {
  const { csvGuard, csvUnguard } = await import('../src/csvout.js'), { panelCsv } = await import('../src/panel.js'), { setOutLang } = await import('../src/i18n.js'), { lossCsv } = await import('../src/losses.js');
  for (const s of ['-5,2 kW', '+24V', '+24 V DC', '-20…+55 °C', '-3 dB', '+1,5 m', '-0,5 m²', '+3 m/s']) assert.equal(csvGuard(s), s);
  for (const s of ['-F2', '-5+A1', '-5 A1', '-5/x', '+5*A', '-5 (A)', '-1|x!A', '=5 kW', '-5 kW!A1', '-5 kW\n=1']) assert.equal(csvGuard(s), "'" + s);
  for (const s of ["'-5,2 kW", '-5,2 kW', "''-5 kW"]) assert.equal(csvUnguard(csvGuard(s)), s);
  assert.equal(csvUnguard("'-5,2 kW"), '-5,2 kW'); // eski sürümün dosyası
  const p = pano({ Ik3: 12.5, Icn: 25, ambient: 32.5 }, [dev({ P: 1250.5, cos: 1, In: 1600 })]);
  try {
    for (const [l, P, ik, amb] of [['tr', '1250,5', '12,5 / 25', '32,5 °C'], ['en', '1250.5', '12.5 / 25', '32.5 °C']]) {
      setOutLang(l); const s = panelCsv(p, [p]);
      assert.ok(s.includes(`"${P}"`), l); assert.ok(s.includes(`"${ik}"`), l); assert.ok(s.includes(amb), l); assert.doesNotMatch(s, /"\d{1,3}[.,]\d{3}[.,]\d+"/);
    }
    setOutLang('tr');
    const k = lossCsv({ items: [{ key: 'a', panel: 'P', kind: 'cable', label: 'x', I: 1, P: 12345.67, E: 1234567.8, cost: null }], trafo: null, totalW: 12345.6, E: 1, cost: null, currency: 'TRY', lf: { LF: 1, LLF: 1, T: 8760 }, warnings: [], notes: [] });
    assert.ok(k.includes('"12345,67"') && k.includes('"1234567,8"'), k);
  } finally { setOutLang(null); }
});
