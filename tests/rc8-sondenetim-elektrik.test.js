// rc.8 son denetim, elektrik: enerji sınıfı / I²t / Icn yanlış birleşimde kanıt olmaz ve kaydın değişmesiyle eski değer kalmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeProject, newPanel, mainSelDevice } from '../src/panel.js';
import { dimensionProject } from '../src/net/dimension.js';
import { setDeviceCatalog } from '../src/selectivity.js';
import { normalizeWizard } from '../src/net/agwizard.js';
import { analyzePvElec, elecVerdict } from '../src/pv/elecdesign.js';
import { safetyCategory } from '../src/rules/fire.js';
import { CadDocument } from '../src/document.js';
import { fieldEdits } from '../src/panelkeys.js';
import { fillEnergyClass } from '../src/net/letinput.js';
import { summaryCsv } from '../src/demand.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { elecFindings, PVE_CODES } from '../src/rules/pv-protection.js';
import { applyDevice, applyMainDevice, syncProject } from '../src/catalog.js';
import { circuitPlan } from '../src/datagrid.js';

const dev = (o = {}) => ({ no: '1', desc: 'Yük', kind: 'diger', phase: 'L1', P: 1, cos: 1, L: 15, S: 2.5, mat: 'Cu', cable: 'NYM 3x2,5', curve: 'C', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
const proje = (row = {}, pn = {}) => ({ source: null, list: [{ ...newPanel(), name: 'A', sys: 'TN-S', method: 'C', Icn: 6, Ze: 0.1, Ik3: 5, mainIn: 40, feeder: { cable: 'NYY 5x16', L: 1, S: 16, mat: 'Cu' }, ...pn, circuits: [dev(row)] }] });
const wst = (P, i = 0) => { const r = computeProject(P.list, null).get('A').rows[i], d = dimensionProject(P, { checkOnly: true, net: null }).rows.find((x) => x.pano === 'A' && x.no === String(r.no)); assert.equal(d.criteria.c2.status, r.wst.status, 'PANO = BOYUTLANDIR'); return [r.wst.status, r.wst.why ?? null]; };
const rec = (id, In, Icn_kA, curve = 'C') => ({ id, kind: 'MCB', electrical: { In, ...(Icn_kA ? { Icn_kA } : {}) }, trip: { params: { curve } } });
const kayitli = (recs, fn) => { const geri = setDeviceCatalog((id) => recs[id] || null); try { return fn(); } finally { geri(); } };

test('otomatik In ya da bilinmeyen Icn ile girilen I²t kanıt değildir', () => {
  assert.deepEqual(wst(proje({ i2t: 35000 })), ['ok', null]);
  assert.deepEqual(wst(proje({ i2t: 35000, In: 0 })), ['unchecked', 'I2T']);
  assert.deepEqual(wst(proje({ i2t: 35000 }, { Icn: '' })), ['unchecked', 'ICN']);
  assert.deepEqual(wst(proje({ i2t: 35000, Icn: 6 }, { Icn: '' })), ['ok', null]);
  const T = (In) => { const P = proje(); P.list.push({ ...newPanel(), name: 'T', parent: 'A', sys: 'TN-S', Icn: 6, mainIn: 25, circuits: [dev()], feeder: { cable: 'NYY 5x4', S: 4, L: 10, mat: 'Cu', curve: 'C', In, i2t: 60000 } }); return wst(P, 1)[0]; };
  assert.equal(T(25), 'ok'); assert.equal(T(''), 'unchecked');
  const let0 = (mainIn) => mainSelDevice({ ...newPanel(), Icn: 6, mainIn, mainCurve: 'C', mainI2t: 45000 }, 32).let;
  assert.deepEqual(let0(32), [6000, 45000]); assert.equal(let0(0), undefined);
});

test('kaydın Icn değeri yoksa girilen değer geçerlidir; önceki kaydınki kalmaz', () => {
  kayitli({ K: rec('K', [16]) }, () => {
    assert.deepEqual(wst(proje({ catalogId: 'K', Icn: 4.5, ecl: 3 }, { Icn: 10 })), ['unchecked', 'ICN']);
    assert.deepEqual(wst(proje({ catalogId: 'K', Icn: 6, ecl: 3 }, { Icn: 10 })), ['ok', null]);
  });
  const c = dev({ catalogId: 'X', Icn: 10 }), ch = applyDevice(c, rec('K', [16]));
  assert.equal(c.Icn, undefined); assert.ok(ch.some((x) => x.field === 'Icn'));
});

test('kaydı sonradan değişen şalterde eski I²t kalmaz (kataloğu projeye uygula)', () => {
  const P = proje({ catalogId: 'K', i2t: 35000, ecl: 3 }, { mainCatalogId: 'M', mainCurve: 'C', mainI2t: 50000 });
  syncProject(P, (id) => ({ K: rec('K', [16], 6), M: rec('M', [40], 6) })[id]);
  assert.equal(P.list[0].circuits[0].i2t, 35000); assert.equal(P.list[0].mainI2t, 50000);
  const r = syncProject(P, (id) => ({ K: rec('K', [25], 6), M: rec('M', [40], 6, 'B') })[id]);
  assert.equal(P.list[0].circuits[0].i2t, undefined); assert.equal(P.list[0].mainI2t, undefined);
  assert.ok(r.changes.some((x) => x.field === 'i2t') && r.changes.some((x) => x.field === 'mainI2t'));
});

test('ana şalterin kaydı artık uymuyorsa Icn değeri de kullanılmaz', () => {
  kayitli({ M: rec('M', [32], 10) }, () => {
    const d = (o) => mainSelDevice({ ...newPanel(), Icn: 6, mainIn: 32, mainCurve: 'C', mainEcl: 3, mainCatalogId: 'M', ...o }, 32);
    assert.equal(d({}).device.icn3, 10000); assert.equal(d({ mainCurve: 'B' }).icn3, 6000);
  });
  const pn = { ...newPanel(), mainIn: 32, mainEcl: 3, mainI2t: 5e4 }; applyMainDevice(pn, rec('M', [32], 10)); assert.equal(pn.mainEcl, undefined);
});

test('VERITABLO: başka katalog kaydı önceki şalterin değerlerini siler; otomatik In ile I²t yazılmaz', () => {
  const plan = (row, fields) => circuitPlan(proje(row), [{ key: '0|0', row: { pi: 0, ci: 0 }, fields: Object.fromEntries(Object.entries(fields).map(([k, to]) => [k, { to }])) }]);
  const s = plan({ catalogId: 'X', ecl: 3, i2t: 35000, Icn: 10 }, { catalogId: 'K' }).patches[0].set;
  for (const k of ['ecl', 'i2t', 'Icn']) assert.ok(k in s && s[k] === undefined, k);
  assert.equal(plan({ catalogId: 'X' }, { catalogId: 'K', ecl: 3 }).patches[0].set.ecl, 3);
  assert.equal(plan({ In: 0 }, { i2t: 35000 }).errors.length, 1);
  assert.equal(plan({ In: 0 }, { i2t: 35000, In: 16 }).errors.length, 0);
});

test('AGTASARIM besleme şalterinin sınıfını ve Icn değerini taşır', () => {
  const W = normalizeWizard({ main: { name: 'A' }, feeders: [{ name: 'T', feeder: { ecl: 3, Icn: 10, i2t: 5e4 } }] });
  const { ecl, Icn, i2t } = W.feeders[0].feeder; assert.deepEqual({ ecl, Icn, i2t }, { ecl: 3, Icn: 10, i2t: 5e4 });
});

test('GESDC: aşılan her gerilim düşümü sınırı UYGUN DEĞİL; pencere kararı ve MESAJLAR aynı', () => {
  const TAS = { id: 'D1', name: 'ÇATI', module: MOD, inverter: { ...INV, Vac_V: 400 }, site: SITE, config: { ns: 18, np: 2, nInv: 1 } };
  const VD = ['PVE.STR.VD', 'PVE.VD.TOTAL', 'PVE.AC.VD'];
  for (const [cfg, kod] of [[{ string: { S: 4, L: 200 } }, 'PVE.STR.VD'], [{ string: { S: 4, L: 50 }, vd: { string: 5, total: 0.1 } }, 'PVE.VD.TOTAL'], [{ ac: { S: 6, L: 300 } }, 'PVE.AC.VD']]) {
    const r = analyzePvElec(TAS, cfg), k = r.checks.find((x) => x.code === kod);
    assert.equal(k.ok, false, kod + JSON.stringify(r.errors)); assert.equal(k.severity, 'error'); assert.equal(r.ok, false); assert.match(elecVerdict(r), /UYGUN DEĞİL/);
    assert.ok(elecFindings(TAS, cfg).some((x) => x.code === kod && x.severity === 'error'));
  }
  for (const k of analyzePvElec(TAS, { string: { L: 10 }, ac: { L: 10 } }).checks) if (VD.includes(k.code)) assert.notEqual(k.ok, false, k.message);
  for (const c of [...VD, 'PVE.MAIN.VD']) assert.equal(PVE_CODES[c].severity, 'error');
});

test('güvenlik servisi sözcükleri: sıradan devre adları yanlış yakalanmaz, gerçek olanlar kaçmaz', () => {
  const kat = (desc) => safetyCategory({ desc })?.id ?? null;
  for (const d of ['Acil çıkış koridoru priz', 'Acil çıkış merdiveni priz', 'Acil çıkış holü klima', 'Kapı motoru acil çıkış', 'Acil çıkış kapısı motoru', 'Acil çıkış turnikesi', 'Acil yönlendirme ekranı', 'Acil ışıklı buton', 'Araç çıkış armatürü', 'Bahçe çıkış armatürü',
    'Otopark giriş çıkış armatürleri', 'Reklam yönlendirme armatürü', 'Yangın santrali odası priz', 'Yangın santral odası aydınlatma', 'Acil servis klima', 'Panik butonu']) assert.equal(kat(d), null, d);
  for (const d of ['Acil çıkış armatürleri', 'Acil çıkış', 'Acil yönlendirme', 'Acil çıkış kapısı üstü armatür', 'Acil çıkış merdiveni aydınlatması', 'Çıkış armatürü', 'Giriş katı çıkış armatürleri', 'Yönlendirme armatürleri', 'Acil ışıklandırma', 'Panik aydınlatma', 'EXIT']) assert.equal(kat(d), 'acil-aydinlatma', d);
  for (const d of ['Yangın paneli', 'Yangın santrali', 'Yangın algılama paneli', 'Acil anons', 'Duman ve yangın paneli']) assert.equal(kat(d), 'yangin-alarm', d);
});

test('enerji sınıfını doldurma tek geri alma adımıdır, tali panonun besleme şalteri de geri döner', () => {
  const P = proje({}, { Icn: 6 }); P.list.push({ ...newPanel(), name: 'T', parent: 'A', circuits: [dev()], feeder: { cable: 'NYY 5x4', S: 4, L: 10, mat: 'Cu', curve: 'C', In: 25 } });
  P.list[0].circuits.push(dev({ no: '2', ecl: 1 }));
  const doc = new CadDocument(), A = P.list[0], once = structuredClone(P), n = doc.undoStack.length;
  const ed = fieldEdits({ project: () => P, doc, list: () => P.list.filter((p) => p === A || p.parent === A.name) });
  assert.equal(fillEnergyClass(A, computeProject(P.list, null).get('A'), P.list, 3), 3); // devre 1, besleme, ana şalter
  assert.equal(A.circuits[1].ecl, 1); assert.equal(P.list[1].feeder.ecl, 3); assert.equal(P.list[1].circuits[0].ecl, undefined);
  ed.commit('x'); assert.equal(doc.undoStack.length, n + 1); doc.undo(); assert.deepEqual(P, once);
});

test('ana şalterin Ir değeri yük özeti CSV dosyasında da yazar', () => {
  const p = { name: 'A', depth: 0, main: 250, mainIr: 200, I: 180 };
  assert.match(summaryCsv({ panels: [p], byClass: [], building: {} }), /250 A, Ir = 200/); assert.doesNotMatch(summaryCsv({ panels: [{ ...p, mainIr: undefined }], byClass: [], building: {} }), /Ir =/);
});
