// Devre açıklamasından tür: arayüzün bütün dillerinde (pro-dil 1)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kindOf, newPanel, computePanel, rowIssues, rowLimits } from '../src/panel.js';
import { classify } from '../src/demand.js';
import { loadTypeOf, requiredRcdType, isFinalCircuit } from '../src/net/protection.js';

const cat = {};
for (const l of fs.readdirSync('src/locales')) {
  if (l.endsWith('.js')) continue;
  cat[l] = {};
  for (const f of fs.readdirSync(`src/locales/${l}`)) if (f.endsWith('.json') && f[0] !== '_') Object.assign(cat[l], JSON.parse(fs.readFileSync(`src/locales/${l}/${f}`, 'utf8')));
}
const each = (words, fn) => { for (const w of words) { fn(w, 'tr'); for (const l of Object.keys(cat)) { const v = cat[l][w]; if (typeof v === 'string' && v) fn(v, l); } } };

test('programın kendi yazdığı devre adları her dilde aynı türe tanınır', () => {
  assert.equal(Object.keys(cat).length, 12);
  each(['Aydınlatma', 'Armatür', 'Projektör'], (s, l) => assert.equal(kindOf({ desc: s }), 'aydinlatma', `${l}: ${s}`));
  each(['Priz', 'Topraklı priz', 'Trifaze priz', 'Priz: mutfak', 'Fırın prizi'], (s, l) => assert.equal(kindOf({ desc: s }), 'priz', `${l}: ${s}`));
  each(['Motor', 'Motor / pompa', 'Pompa', 'Fan', 'Kompresör', 'Asansör'], (s, l) => assert.equal(kindOf({ desc: s }), 'motor', `${l}: ${s}`));
  each(['Klima', 'Mutfak', 'Isıtma'], (s, l) => assert.equal(kindOf({ desc: s }), 'diger', `${l}: ${s}`));
});

test('sözcük sınırı ve büyük harf', () => {
  for (const s of ['Water cooled chiller', 'Infant room heater', 'Flight case', 'Bisiklet parkı', 'Enterprise server', 'Pflichtenheft', 'Prise d\'air', 'Air outlet damper', 'Forklift']) assert.equal(kindOf({ desc: s }), 'diger', s);
  for (const s of ['PRIZ', 'PRİZ', 'Priz-3', 'SOCKET OUTLETS', 'Kitchen outlets', 'Küchensteckdosen']) assert.equal(kindOf({ desc: s }), 'priz', s);
  for (const s of ['LED', "LED'li tabela", 'LED panel', 'ISIK', 'LIGHTING', 'Kellerbeleuchtung', 'spotlar']) assert.equal(kindOf({ desc: s }), 'aydinlatma', s);
  for (const s of ['VANTILATOR', 'Fanlar', 'Jetfan', 'Fancoil', 'Hidrofor pompası', 'Wärmepumpe']) assert.equal(kindOf({ desc: s }), 'motor', s);
});

const run = (desc, x = {}) => {
  const pn = { ...newPanel(), Ze: 0.3, circuits: [{ no: '1', desc, kind: '', phase: 'L1', P: 1, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: false, ...x }] };
  const r = computePanel(pn);
  return { pn, row: r.rows[0], iss: rowIssues(pn, r.rows[0]) };
};
test('tür "oto": İngilizce priz devresinde KAK eksiği ve %1,5 sınırı', () => {
  for (const desc of ['Socket-outlet', 'Priz', 'PRIZ', 'コンセント', 'Розетка']) {
    const { pn, row, iss } = run(desc);
    assert.ok(iss.some((i) => i.kind === 'rcd'), desc);
    assert.equal(rowLimits(pn, row).lim, 1.5, desc);
  }
  assert.equal(run('Lighting').iss.some((i) => i.kind === 'rcd'), false);
  // motor sayılan satırda priz geçiyorsa KAK yine aranır; türü kullanıcı seçtiyse seçim geçerlidir
  assert.ok(run('Pompa odası prizleri').iss.some((i) => i.kind === 'rcd'));
  assert.ok(run('Pump room socket outlets', { rcd: true, rcdIdn: 300 }).iss.some((i) => i.kind === 'rcd'));
  assert.equal(run('Pompa prizi', { kind: 'motor' }).iss.some((i) => i.kind === 'rcd'), false);
});

test('talep sınıfı her dilde', () => {
  each(['Yedek'], (s, l) => assert.equal(classify({ desc: s }), 'yedek', `${l}: ${s}`));
  each(['Asansör'], (s, l) => assert.equal(classify({ desc: s }), 'asansor', `${l}: ${s}`));
  each(['Klima', 'İklimlendirme (HVAC)'], (s, l) => assert.equal(classify({ desc: s }), 'hvac', `${l}: ${s}`));
  each(['Mutfak'], (s, l) => assert.equal(classify({ desc: s }), 'mutfak', `${l}: ${s}`));
  each(['Isıtma'], (s, l) => assert.equal(classify({ desc: s }), 'isitma', `${l}: ${s}`));
  each(['Fırın prizi'], (s, l) => assert.equal(classify({ desc: s }), 'mutfak', `${l}: ${s}`));
  assert.equal(classify({ desc: 'Water cooled chiller' }), 'hvac');
  assert.equal(classify({ desc: 'Forklift' }), 'diger');
});

test('KAK tipi sözcükleri: büyük harf ve öteki diller', () => {
  for (const s of ['INVERTER', 'Variable speed drive', 'Frequenzumrichter', 'インバータ', 'Преобразователь частоты']) assert.deepEqual([loadTypeOf({ desc: s }), requiredRcdType({ desc: s, phase: '3F' }).type], ['vfd', 'B'], s);
  for (const s of ['Car park charging station', 'Wallbox', 'Ladestation', '充电桩']) assert.equal(loadTypeOf({ desc: s }), 'ev', s);
  for (const s of ['Battery charger', 'Water cooled chiller', 'Kitchen']) assert.equal(loadTypeOf({ desc: s }), 'general', s);
});

test('40 A priz devresi (tür oto) son devredir: IEC 60364-4-41:2017 411.3.2.2 prizde 63 A', () => {
  assert.equal(isFinalCircuit({ desc: 'Socket-outlet' }, 40), true);
  assert.equal(isFinalCircuit({ desc: 'Kompresör' }, 40), false);
});
