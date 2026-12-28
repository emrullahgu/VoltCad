// OG/AG koordinasyon: eksik, geçersiz ya da bayat girdi "UYGUN" üretmez ve rapor sonucunda görünür
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coordinate, exampleState, chartModel } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { protCtxFindings } from '../src/rules/calc.js';

const rapor = (st, project) => protFindings(coordinate(st, project), { report: true });
const eksik = (st, re, project) => rapor(st, project).some((x) => x.severity === 'unchecked' && re.test(x.message));

test('Ik maks kaynağı trafo: güç değişince denetim güncel akımla yapılır', () => {
  const st = exampleState(), tr = st.devices[1], id = st.devices[2].id;
  st.pairs[id] = { Imax: 38490, src: 'trafo:' + tr.id };
  assert.equal(coordinate(st).pairs[0].cases[0].status, 'ok');
  tr.Sr = 315;
  const c = coordinate(st).pairs[0].cases[0];
  assert.equal(c.I, 7578); // elle: 315 kVA / (√3·0,4 kV·0,06) = 7577,7 A
  assert.equal(c.status, 'bad');
  assert.ok(protCtxFindings({ project: { ext: { mvprot: st } }, entities: () => [] }).some((x) => x.code === 'PROT.CTI'), 'kural denetimi aynı akımı kullanır');
  tr.uk = '';
  const n = coordinate(st).pairs[0];
  assert.equal(n.cases[0].status, 'na'); assert.equal(n.ok, null);
  assert.ok(eksik(st, /kaynağı bulunamadı/));
  assert.ok(chartModel(st).vlines.every((v) => Number.isFinite(v.I)));
});

test('Ik maks kaynağı pano projesi: güncel kaynaktan okunur, proje yoksa değerlendirilemez', () => {
  const st = exampleState(), id = st.devices[2].id, p = { source: { Sr: 1600, uk: 6, Ur: 400 }, list: [{ name: 'P1', feeder: {} }] };
  st.pairs[id] = { Imax: 1, src: 'bus' };
  const I = coordinate(st, p).pairs[0].cases[0].I;
  assert.ok(I > 30000);
  p.source.Sr = 315;
  assert.ok(coordinate(st, p).pairs[0].cases[0].I < I / 4);
  assert.equal(coordinate(st).pairs[0].cases[0].status, 'na');
});

test('gerilimi girilmemiş cihaz: çift değerlendirilemez, ∞ aralık çıkmaz', () => {
  for (const [i, U] of [[0, ''], [0, 0], [2, '']]) {
    const st = exampleState(); st.devices[i].U = U;
    const c = coordinate(st).pairs[0];
    assert.ok(c.cases.length && c.cases.every((x) => x.status === 'na' && x.dt == null), `${i} ${U}`);
    assert.equal(c.ok, null);
  }
});

test('eksik Ik maks, ani akım süresi ve üst koruma rapor sonucuna girer', () => {
  const st = exampleState();
  assert.equal(rapor(st).filter((x) => x.severity === 'unchecked').length, 0);
  st.pairs[st.devices[3].id].Imax = '';
  assert.ok(eksik(st, /AG ana kesici rölesi → AG çıkış: Ik maks/));
  st.devices[1].inrushT = '';
  assert.ok(eksik(st, /TR1 .*ani akım/));
  const s2 = exampleState(); s2.devices.shift();
  assert.ok(eksik(s2, /TR1 kontrol edilemedi .*34,5 kV koruma cihazı yok/));
});

test('yazılmış geçersiz ısıl süre ve S"k öntanımlıya dönmez; boş süre 2 s', () => {
  const isil = (o) => { const st = exampleState(); Object.assign(st.devices[1], o); return coordinate(st).trafos[0].checks.filter((x) => x.key !== 'inrush').map((x) => x.status); };
  assert.deepEqual(isil({ tk: 0.5 }), ['bad', 'bad']);
  assert.deepEqual(isil({ tk: '' }), ['ok', 'ok']);
  for (const o of [{ tk: -1 }, { tk: 0 }, { SkQ: -5 }]) {
    assert.deepEqual(isil(o), ['na', 'na'], JSON.stringify(o));
    const st = exampleState(); Object.assign(st.devices[1], o);
    assert.ok(eksik(st, /TR1: .*geçersiz/));
    assert.ok(chartModel(st).marks.every((m) => m.t > 0 && m.I > 0));
  }
});
