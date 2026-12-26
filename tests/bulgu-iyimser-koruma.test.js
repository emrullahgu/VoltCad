// OG/AG koordinasyon: eksik ya da okunamayan cihaz verisi "UYGUN" üretmez; eksik veriyle bile sağlanmayan koşul kesin kalır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coordinatePair, coordinate, exampleState, pointsText } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';

const role = (id, Is, tms, ek = {}) => ({ id, kind: 'relay', name: id, U: 11, setMode: 'pri', ct: { p: 100, s: 1 }, ph: { I1: { on: true, mode: 'idmt', curve: 'IEC-SI', Is, tms, mul: 'TMS', gt: 1.1, gd: 20 }, ...ek }, e: {} });
const sabit = (id, t) => ({ ...role(id, 200, 0.1), ph: { I1: { on: true, mode: 'dt', Is: 200, t } } });
const cift = (up, down, I = 1000) => coordinatePair({ up, down, conn: 'none' }, { Imax: I }, 0.3);

test('üst rölenin açık ama okunamayan I>> kademesi: kalan kademelerle "UYGUN" denmez', () => {
  assert.equal(cift(role('R1', 100, 0.3), sabit('R2', 0.1)).cases[0].status, 'ok');
  for (const I2 of [{ on: true, Is: '', t: 0.05 }, { on: true, Is: 500, t: '' }, { on: true, Is: '500 A', t: 0.05 }]) {
    const r = cift(role('R1', 100, 0.3, { I2 }), sabit('R2', 0.1));
    assert.equal(r.cases[0].status, 'na', JSON.stringify(I2)); assert.equal(r.ok, null); assert.match(r.cases[0].reason, /R1.*I>>/);
    assert.equal(cift(role('R1', 100, 0.1, { I2 }), sabit('R2', 0.1)).ok, false, 'eksik veriyle bile yetmiyor: kesin'); // elle: 0,1·0,14/(10^0,02−1) = 0,297 s; Δt = 0,197 < 0,3
  }
  assert.equal(cift(role('R1', 100, 0.3, { I2: { on: false, Is: '', t: '' } }), sabit('R2', 0.1)).ok, true, 'kapalı kademe sorulmaz');
});

test('nokta tablosu: altta toplam açma, üstte en erken eğri yoksa sonuç değerlendirilemez', () => {
  const pts = (k) => pointsText([[100, 10 * k], [1000, 0.05 * k], [5000, 0.01 * k]]);
  const f = (ptsMin, ptsMax) => ({ id: 'F', kind: 'fuse', name: 'F1', U: 11, ptsMin, ptsMax });
  assert.equal(cift(role('R1', 100, 0.3), f('', pts(1))).ok, true);
  const a = cift(role('R1', 100, 0.3), f(pts(1), '')); assert.equal(a.ok, null); assert.match(a.cases[0].reason, /toplam açma/);
  const u = f(pts(20), pts(30)); assert.equal(cift(u, sabit('R2', 0.1)).ok, true);
  const b = cift(f('', pts(30)), sabit('R2', 0.1)); assert.equal(b.ok, null); assert.match(b.cases[0].reason, /en erken/);
  assert.equal(cift(f('', pts(1)), sabit('R2', 0.1)).ok, false);
  const c = cift(f(pts(20) + '\n6000; abc', pts(30)), sabit('R2', 0.1)); assert.equal(c.ok, null, 'okunamayan satır atlanınca eğri tam sayılmaz');
  assert.equal(coordinatePair({ up: role('R1', 100, 0.3), down: f('', pts(1)), conn: 'none' }, { Imax: 1000, Imin: 9000 }, 0.3).ok, null, 'eğri aralığı dışındaki durum genel sonucu belirsiz yapar');
});

test('trafo kontrolleri: okunamayan I>> kademesiyle "mıknatıslanmada açmaz" kanıtlanmaz; bulgu denetlenemedi', () => {
  const st = exampleState(), r = st.devices[0];
  assert.equal(coordinate(st).trafos[0].checks[0].status, 'ok');
  r.ph.I2.Is = '';
  const c = coordinate(st), t = c.trafos[0].checks;
  assert.equal(t[0].status, 'na'); assert.ok(t[0].reason);
  assert.ok(t.slice(1).every((x) => x.status === 'ok'), 'süresinde açma güvenli yönde kalır');
  assert.ok(protFindings(c, { report: true }).some((x) => x.code === 'PROT.INPUT' && x.severity === 'unchecked'));
});
