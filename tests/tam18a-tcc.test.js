// TCC çalışması: toprak arızası aralığı, ters Ik aralığı, 5 s sınırı, tablo eşleşmesi, cihaz kimliği, motor çarpanları, pano bağı.
// Beklenen değerler elle hesaplanmıştır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newTccDevice, toOpenJson, fromOpenJson, normalizeTccDevice } from '../src/tcc/devices.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { selectivity } from '../src/selectivity.js';
import { DEFAULT_STUDY, normalizeStudy, runStudy, newOverlay, addDevices, idFixText } from '../src/tcc/study.js';
import { mergeTable, parseSelectivityTable, lookupSelectivity, selectivityCsv } from '../src/tcc/tables.js';
import { adiabaticOk } from '../src/tcc/overlays.js';
import { removeCircuit, removePanel, renumberCircuitData, renamePanelData } from '../src/panelkeys.js';

const study = (o) => normalizeStudy({ ...DEFAULT_STUDY(), ...o });
const mcb = (curve, In, o = {}) => newTccDevice('MCB-60898', { curve, In, ...o });
const etu = (In, tg) => newTccDevice('ETU-LSIG', { In, settings: { Ig: 0.4, tg } });
const clone = (x) => JSON.parse(JSON.stringify(x));

test('G seçiciliği Ik min\'de durmaz: üst 0,1 s, alt 0,2 s gecikmeyle seçici değildir', () => {
  // üst G alma 0,4·400 = 160 A, −%10 → 144 A: bu akımdan sonra üst 0,09 s, alt 0,22 s
  const p = runStudy(study({ devices: [etu(400, 0.1), etu(100, 0.2)], Ik: { max: 5000, min: 100 } })).pairs[0];
  assert.equal(p.res.ground.level, 'yok'); assert.ok(Math.abs(p.res.ground.Is - 144) < 1); assert.equal(p.level, 'yok');
  assert.match(p.text, /Toprak arızası \(G\): seçici değil/); assert.match(p.textOut, /Toprak arızası \(G\): seçici değil/);
});
test('G: temiz tarama yalnız en büyük toprak arızası akımı biliniyorsa "tam"dır', () => {
  const D = [etu(400, 0.4), etu(100, 0.1)], run = (earth, o) => runStudy(study({ devices: D, Ik: { max: 5000, min: 100, earth } }), o).pairs[0];
  const a = run(''); assert.equal(a.res.ground.level, 'bilinmiyor'); assert.notEqual(a.level, 'tam'); assert.match(a.text, /Ik1 maks\) girilmedi/);
  assert.equal(run(3000).res.ground.level, 'tam');
  assert.equal(run('', { Ikearth: 3000 }).res.ground.level, 'tam', 'panonun değeri');
  assert.equal(run(30).res.ground.level, 'bilinmiyor', 'Ik min 100 A > 30 A');
});
test('Ik min > Ik maks: çift de kablo da değerlendirilmez', () => {
  const R = runStudy(study({ devices: [mcb('C', 125), mcb('B', 10)], overlays: [newOverlay('cable', { S: 6 })], Ik: { max: 500, min: 1000 } }));
  assert.equal(R.pairs[0].level, 'bilinmiyor'); assert.match(R.pairs[0].text, /1000 A.*500 A/);
  assert.ok(R.checks[0].items.some((x) => x.status === 'unchecked' && /1000 A/.test(x.text))); assert.ok(!R.checks[0].items.some((x) => /^Ik (min|maks)$/.test(x.key)));
  // yer değiştirince: C125 ani açma alt sınırı 5·125 = 625 A
  const q = runStudy(study({ devices: [mcb('C', 125), mcb('B', 10)], Ik: { max: 1000, min: 500 } })).pairs[0]; assert.equal(q.level, 'kısmi'); assert.ok(Math.abs(q.Is - 625) < 2);
  const T = parseSelectivityTable('up;down;Is_kA\nC125;B10;T').rows;
  assert.equal(evaluatePair(mcb('C', 125), mcb('B', 10), { Ikmax: 500, Ikmin: 1000, table: T }).level, 'bilinmiyor', 'tablo da kurtarmaz');
});
test('Kablo: 5 s\'den uzun açmada adyabatik "uygun" yok', () => {
  // 40 A, C16: I/In = 2,5 → en geç açma 67,5 s; (115·6/40)² = 297,6 s geçerli bir dayanım değildir
  const L = runStudy(study({ devices: [mcb('C', 16)], overlays: [newOverlay('cable', { S: 6, Iz: 40 })], Ik: { max: 500, min: 40 } })).checks[0].items;
  const m = L.find((x) => x.key === 'Ik min'); assert.equal(m.status, 'unchecked'); assert.match(m.text, /In ≤ Iz/); assert.equal(L.find((x) => x.key === 'Ik maks').status, 'ok');
  assert.ok(adiabaticOk(5) && !adiabaticOk(5.01));
});
test('Tablo: "B-10" ile "B10" ayrı satırdır; birebir ad önce gelir', () => {
  const rows = mergeTable([], parseSelectivityTable('up;down;Is_kA\nC125;B-10;0.5\nC125;B10;T').rows);
  assert.equal(rows.length, 2); assert.equal(parseSelectivityTable(selectivityCsv(rows)).rows.length, 2);
  const p = runStudy(study({ devices: [mcb('C', 125), mcb('B', 10, { name: 'B-10' })], table: rows, Ik: { max: 5000, min: '' } })).pairs[0];
  assert.equal(p.level, 'kısmi'); assert.equal(p.Is, 500);
  // yalnız noktalaması yakın iki farklı satır: üretici sonucu yok, ileti var
  const q = evaluatePair(mcb('C', 125), mcb('B', 10, { name: 'B.10' }), { Ikmax: 5000, table: rows });
  assert.equal(q.table, null); assert.equal(q.basis, 'eğri'); assert.equal(q.tableAmbig.length, 2);
  const s = runStudy(study({ devices: [mcb('C', 125), mcb('B', 10, { name: 'B.10' })], table: rows, Ik: { max: 5000, min: '' } })).pairs[0]; assert.match(s.text, /B-10.*B10/);
  // eski tablo: tek satır, noktalaması farklı → yine eşleşir, ama yazılır
  const one = [rows[0]]; assert.equal(lookupSelectivity(one, mcb('C', 125), mcb('B', 10)).Is_kA, 0.5); assert.ok(evaluatePair(mcb('C', 125), mcb('B', 10), { Ikmax: 5000, table: one }).tableLoose);
  assert.equal(mergeTable(rows, [{ up: 'c125', down: 'b10', Is_kA: 2 }]).length, 2, 'harf farkı aynı satırdır');
});
test('JSON ile geri alınan cihaz yeni kimlik alır', () => {
  const a = mcb('C', 125), st = study({ devices: [a], Ik: { max: 500, min: '' } });
  const [b] = fromOpenJson(clone(toOpenJson(a))).devices; addDevices(st, [b]); b.device.curve = 'B'; b.device.In = 10;
  assert.notEqual(a.id, b.id); assert.equal(runStudy(st).pairs[0].level, 'tam'); // 500 A < 625 A
});
test('Eski dosyada yinelenen kimlik: ilk cihaz kimliğini korur, durum yazılır', () => {
  const a = mcb('C', 125), b = { ...clone(mcb('B', 10)), id: a.id }, st = study({ devices: [a, b], Ik: { max: 500, min: '' } });
  assert.equal(st.devices[0].id, a.id); assert.notEqual(st.devices[1].id, a.id); assert.equal(runStudy(st).pairs[0].level, 'tam');
  assert.match(idFixText(st), /B10/); const n = st.idFix.length; normalizeStudy(st); assert.equal(st.idFix.length, n);
  assert.equal(idFixText(study({ devices: [mcb('C', 16)] })), '');
});
test('Motor ve trafo: sıfır ya da eksi çarpan / süre "uygun" vermez, boş alan ön ayarı kullanır', () => {
  const run = (type, o) => runStudy(study({ devices: [mcb('C', 16)], overlays: [newOverlay(type, o)] })).checks[0].items;
  for (const o of [{ kst: 0 }, { kst: -6 }, { tst: 0 }, { peakK: 0 }, { tPeak: -1 }]) assert.ok(run('motor', { In: 50, ...o }).every((x) => x.status !== 'ok'), JSON.stringify(o));
  assert.ok(run('motor', { In: 50, kst: '' }).some((x) => x.key === 'start'));
  assert.ok(run('trafo', { Sr: 400, uk: 4, tk: 0 }).every((x) => x.status !== 'ok'));
});
test('Ik maks bilinmiyorsa "tam" yok', () => {
  // üst 1600 A, I kapalı, tsd 0,4 s; alt 400 A, Ii = 3,2 kA: üstünde alt ani açar, üst en erken S gecikmesiyle: taranan aralıkta çakışma yok
  const up = newTccDevice('ETU-LSIG', { In: 1600, settings: { Ir: 1, tr: 10, Isd: 4, tsd: 0.4, Ii: null } }), dn = newTccDevice('ETU-LSIG', { In: 400, settings: { Isd: 4, tsd: 0.1, Ii: 8 } });
  const f = evaluatePair(up, dn); assert.equal(f.level, 'kısmi'); assert.ok(isFinite(f.Is) && f.Is > 3200); assert.match(pairText(f), /üstü kontrol edilemedi: Ik maks bilinmiyor/);
  assert.equal(evaluatePair(up, dn, { Ikmax: 50000 }).level, 'tam');
  const T = parseSelectivityTable('up;down;Is_kA\nC125;B10;T').rows; assert.equal(evaluatePair(mcb('C', 125), mcb('B', 10), { table: T }).level, 'tam', 'üreticinin T değeri akımdan bağımsızdır');
  assert.notEqual(selectivity({ kind: 'ETU', In: 400 }, { kind: 'MCB', curve: 'B', In: 10 }, null).level, 'tam');
});

const doc = () => ({ net: null, U: [], commit(l, c, h) { this.U.push(h); } });
const proj = () => ({ list: ['A', 'B'].map((name) => ({ name, circuits: [{ no: '1' }, { no: '2' }] })), ext: { tcc: { devices: [
  { ...mcb('B', 10, { name: 'A / 1 B10' }), panelRef: 'C:A/1' }, { ...mcb('C', 16, { name: 'Mutfak' }), panelRef: 'C:A/2' }, { ...mcb('C', 63, { name: 'A ana şalter' }), panelRef: 'M:A' }, { ...mcb('C', 25, { name: 'B / 1 C25' }), panelRef: 'C:B/1' }] } } });
const refs = (P) => P.ext.tcc.devices.map((d) => d.panelRef ?? null), names = (P) => P.ext.tcc.devices.map((d) => d.name);

test('Devre silinince TCC bağı kopar, cihaz kalır; geri al ve yinele', () => {
  const P = proj(), D = doc(), pn = P.list[0], was = refs(P);
  removeCircuit({ project: () => P, doc: D, pn, c: pn.circuits[0] });
  assert.deepEqual(refs(P), [null, 'C:A/2', 'M:A', 'C:B/1']); assert.equal(P.ext.tcc.devices[0].device.In, 10); assert.equal(normalizeTccDevice(P.ext.tcc.devices[0]).panelLost, 'C:A/1');
  P.ext.tcc.title = 'arada değişti'; D.U[0].undo(); assert.deepEqual(refs(P), was); assert.ok(!('panelLost' in P.ext.tcc.devices[0]));
  D.U[0].redo(); assert.equal(refs(P)[0], null); D.U[0].undo(); assert.deepEqual(refs(P), was);
});
test('Pano silinince yalnız onun cihazlarının bağı kopar; geri al ve yinele', () => {
  const P = proj(), D = doc(), was = refs(P);
  removePanel({ project: () => P, doc: D, pn: P.list[0] }); assert.deepEqual(refs(P), [null, null, null, 'C:B/1']);
  D.U[0].undo(); assert.deepEqual(refs(P), was); D.U[0].redo(); assert.deepEqual(refs(P), [null, null, null, 'C:B/1']);
});
test('Numara ve pano adı değişince üretilen ad izler, elle yazılan ad kalır', () => {
  const P = proj(); renumberCircuitData(P, 'A', new Map([['1', '3'], ['2', '4']]));
  assert.deepEqual(names(P), ['A / 3 B10', 'Mutfak', 'A ana şalter', 'B / 1 C25']); assert.deepEqual(refs(P), ['C:A/3', 'C:A/4', 'M:A', 'C:B/1']);
  renumberCircuitData(P, 'A', new Map([['3', '1'], ['4', '2']])); assert.equal(names(P)[0], 'A / 1 B10');
  renamePanelData(P, 'A', 'MUTFAK'); assert.deepEqual(names(P), ['MUTFAK / 1 B10', 'Mutfak', 'MUTFAK ana şalter', 'B / 1 C25']);
  P.ext.tcc.devices[0].name = 'MUTFAK / 1 Fırın'; renumberCircuitData(P, 'MUTFAK', new Map([['1', '9']])); assert.equal(names(P)[0], 'MUTFAK / 1 Fırın', 'elle değiştirilmiş ad');
  renumberCircuitData(P, 'MUTFAK', new Map([['9', null]])); assert.equal(refs(P)[0], null); assert.equal(P.ext.tcc.devices[0].panelLost, 'C:MUTFAK/9');
});
