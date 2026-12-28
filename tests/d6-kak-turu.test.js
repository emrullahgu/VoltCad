// KAK tipi: yük türü açıklamadan tahminse kesin uygunsuzluk verilmez ("kontrol edilemedi"); açık adla ya da alanla verilmişse verilir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computeProject, panelStatus, panelCsv, rowStatus, setPanelNet } from '../src/panel.js';
import { loadTypeOf, protectionCheck } from '../src/net/protection.js';
import { protectionErrors } from '../src/rules/report.js';

const kur = (c = {}, p = {}) => ({ ...newPanel(), name: 'TP', supply: 'sayac', Ze: 0.2, Ik3: 3, Icn: 6, feeder: { cable: 'NYY 5x16', L: 10, S: 16, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 1, cos: 0.9, L: 10, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...c }], ...p });
const sonuc = (c, p) => { const off = setPanelNet(() => null), pn = kur(c, p); try { const r = computeProject([pn], null).get('TP'); return { pn, r, row: rowStatus(pn, r.rows[0]), ...panelStatus(pn, r), csv: panelCsv(pn, [pn], null), rapor: protectionErrors([pn]).map((x) => [x.code, x.severity].join()) }; } finally { off?.(); } };

test('günlük sözcükler yük türü sanılmaz: A tipi KAK\'lı doğru devre "uygun"', () => {
  for (const desc of ['USB şarjlı priz', 'Telefon şarj prizi', 'Şarjlı süpürge prizi', 'Akü şarj redresörü', 'Güneşlik motoru', 'Güneş kırıcı perde', 'Güneş kolektörü pompası', 'Solaryum', 'Soft starter besleme']) {
    const q = sonuc({ desc }); assert.equal(q.status, 'ok', desc); assert.match(q.csv, /Denetim: UYGUN(?! DEĞİL)/, desc); assert.deepEqual(q.rapor, []);
  }
});

test('tahmin edilen yük türü: "kontrol edilemedi" (satır, pano, CSV, rapor); hiçbir yerde "uygun" ya da "uygun değil" yazmaz', () => {
  for (const desc of ['Forklift şarj', 'Şarj ünitesi', 'İnverter klima', 'Hız kontrollü aspiratör', 'Pompa sürücüsü', 'FV evirici', 'PV inverter', 'Güneş paneli', 'Araç şarj ünitesi (RDC-DD 6 mA dahili)']) {
    const q = sonuc({ desc, kind: 'diger' });
    assert.deepEqual([q.row, q.status], ['unchecked', 'unchecked'], desc);
    assert.match(q.csv, /Denetim: KONTROL EDİLEMEDİ — devre 1"/, desc); assert.match(q.csv, /KAK tipi A kontrol edilemedi/, desc);
    assert.deepEqual(q.rapor, ['PROT.RCDTYPE,unchecked'], desc);
    assert.equal(sonuc({ desc, kind: 'diger', rcdType: 'B' }).status, 'ok', `${desc} B tipi`);
    assert.equal(sonuc({ desc, kind: 'diger', rcdType: 'AC' }).status, 'bad', `${desc} AC: tür ne olursa olsun A gerekir`);
  }
});

test('açık ad ya da alan: kesin uygunsuzluk sürer', () => {
  for (const c of [{ desc: 'Elektrikli araç şarj ünitesi' }, { desc: 'Araç şarjı' }, { desc: 'EV şarj ünitesi' }, { desc: 'EV ŞARJ' }, { desc: 'Wallbox' }, { desc: 'Charging station' }, { desc: 'Pompa frekans çevirici' }, { desc: 'Fan VFD' }, { desc: 'Frequenzumrichter' },
    { desc: 'Pompa', loadType: 'vfd' }, { desc: 'Priz 7', loadType: 'ev' }, { desc: 'Pompa', start: 'VFD' }]) {
    const q = sonuc({ kind: 'diger', ...c }); assert.deepEqual([q.row, q.status], ['bad', 'bad'], c.desc); assert.deepEqual(q.rapor, ['PROT.RCDTYPE,error'], c.desc);
  }
  assert.equal(sonuc({ desc: 'Şarj ünitesi', kind: 'diger', loadType: 'general' }).status, 'ok');
  assert.equal(loadTypeOf({ desc: 'PV inverter' }), 'pv');
});

test('ana KAK: alt devrenin gereği tahminse "kontrol edilemedi", kesinse uygunsuz', () => {
  const ana = (c) => sonuc({ rcd: false, kind: 'diger', ...c }, { mainRcd: 300, mainRcdType: 'A' });
  let q = ana({ desc: 'Şarj ünitesi' }); assert.equal(q.status, 'unchecked'); assert.deepEqual(q.level.map((x) => [x.code, x.bad]), [['PROT.RCDUPTYPE', false]]);
  q = ana({ desc: 'Wallbox' }); assert.equal(q.status, 'bad'); assert.deepEqual(q.level.map((x) => [x.code, x.bad]), [['PROT.RCDUPTYPE', true]]);
  assert.equal(ana({ desc: 'Telefon şarj ünitesi' }).status, 'ok');
  // kesin ve tahmin birlikte: kesin olan yazılır
  const pn = kur({ desc: 'Şarj ünitesi', kind: 'diger', rcd: false }, { mainRcd: 300, mainRcdType: 'A' }); pn.circuits.push({ ...pn.circuits[0], no: '2', desc: 'Fan VFD' });
  assert.deepEqual(protectionCheck({ list: [pn] }).filter((x) => x.code === 'PROT.RCDUPTYPE').map((x) => [x.severity, /alt devre 2 F/.test(x.message)]), [['error', true]]);
});
