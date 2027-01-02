// Kablo ve şalter seçimi: BOYUTLANDIR, PANO, rapor ve ajan aracı aynı kabloya aynı sonucu verir (kablo2). Belge: docs/features/dimension.md
import test from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, computePanel, computeProject, sizeCircuits, rowStatus, rowIssues } from '../src/panel.js';
import { markKg } from '../src/ampacity.js';
import { dimensionProject, applyDimension } from '../src/net/dimension.js';
import { circuitSource } from '../src/datagrid.js';
import { cableSize } from '../src/agent/tools/elec-size.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import * as numinput from '../src/ui/numinput.js';

const SEC = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240];
const pano = (o = {}, c = []) => ({ ...newPanel(), name: 'ADP', ...o, circuits: c });
const devre = (o) => ({ no: '1', desc: 'd', kind: 'diger', phase: '3F', cos: 0.9, L: 10, curve: 'C', ...o });
const boy = (list, settings = {}) => dimensionProject({ list, source: null }, { settings });
const ilk = (R) => R.rows[0];
const sonuc = (pn, i = 0) => rowStatus(pn, computePanel(pn).rows[i]);

/** Tohumlu üreteç (mulberry32): her çalışmada aynı projeler */
function uretec(a) {
  const r = () => { a = (a + 0x6d2b79f5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  return { r, sec: (l) => l[Math.floor(r() * l.length)] };
}
function rastgeleProje({ r, sec }) {
  const list = [];
  for (let j = 0; j < 3; j++) {
    const gomulu = r() < 0.6, S = sec(SEC.slice(5));
    const c = Array.from({ length: 3 }, (_, q) => {
      const uc = r() < 0.7, s = sec(SEC), n = r() < 0.15 ? 2 : 1, ad = `${sec(['NYY', 'N2XH'])} ${uc ? 5 : 3}x${s}`;
      return devre({ no: String(q + 1), phase: uc ? '3F' : sec(['L1', 'L2', 'L3']), P: Math.round((uc ? 2 + r() * 120 : 0.5 + r() * 9) * 10) / 10, cos: sec([0.8, 0.9, 1]), L: 5 + Math.round(r() * 90), S: s, cable: n > 1 ? `${n}x(${ad})` : ad, ...(n > 1 ? { n } : {}), In: r() < 0.2 ? sec([16, 32, 63, 125, 250]) : 0, ...(r() < 0.15 ? { thd3: sec([10, 20, 40, 60]) } : {}) });
    });
    list.push(pano({
      name: `P${j}`, ks: 1, Ik3: 20, supply: j ? '' : 'trafo', parent: j ? `P${j - 1}` : '', Ze: j ? '' : 0.02, limitTotal: j ? 4 : '',
      method: gomulu ? sec(['D1', 'D2']) : sec(['B1', 'C', 'E', 'F']), kgBuried: gomulu ? sec([0.65, 0.75, 0.85]) : '', ksoil: gomulu && r() < 0.3 ? 1.18 : '', group: sec([1, 2, 4, 19]), ambient: sec([30, 40]),
      feeder: { cable: `NYY 5x${S}`, L: 10 + Math.round(r() * 80), S, mat: 'Cu' },
    }, c));
  }
  return list;
}

test('değişmez: uygulanan kesit ve sayı tablodakidir; BOYUTLANDIR "uygun" derse PANO da der', () => {
  const g = uretec(20270102);
  let c1ok = 0, buyuyen = 0, gomulu = 0;
  for (let i = 0; i < 110; i++) {
    const list = rastgeleProje(g), P = { list, source: null };
    const R = dimensionProject(P, { settings: { onlyIncrease: i % 3 === 0, sizeDevice: i % 2 === 0, maxIter: i % 5 === 0 ? 2 : 8 } });
    applyDimension(P, R);
    const Q = computeProject(list, null);
    for (const r of R.rows) {
      const pn = list.find((p) => p.name === r.pano), x = Q.get(r.pano).rows[r.index], ad = `proje ${i} ${r.pano}/${r.no}`;
      assert.equal(+x.S, +r.to.S, `${ad} kesit`);
      assert.equal(Math.max(1, +x.n || 1), r.to.n, `${ad} sayı`);
      if (r.to.n > r.from.n) { buyuyen++; if (pn.kgBuried) gomulu++; }
      if (r.evalOnly) assert.ok(r.to.S === r.from.S && r.to.n === r.from.n, `${ad} yalnız denetlenen satır değişmez`);
      const c = r.criteria;
      if (c.c1.status === 'ok') { c1ok++; assert.ok(x.okIz === true && x.InUsed >= x.I - 1e-9, `${ad} aşırı yük: ${rowIssues(pn, x).map((z) => z.text)}`); }
      if (c.c4.status === 'ok') assert.ok(!(x.pct > x.lim + 1e-9 || x.pctMax > x.lim + 1e-9 || (x.limT > 0 && x.cumMax > x.limT + 1e-9)), `${ad} gerilim düşümü`);
      if (r.status === 'ok') assert.equal(rowStatus(pn, x), 'ok', `${ad}: ${rowIssues(pn, x).map((z) => z.text)}`);
      assert.doesNotMatch(JSON.stringify([r.notes, c.c1.lines, c.c3.lines, c.c4.lines]), /\{\w+\}/, `${ad} doldurulmamış yer tutucu`);
    }
  }
  assert.ok(c1ok > 300 && buyuyen > 20 && gomulu > 5, `örnek yeterli: ${c1ok} ${buyuyen} ${gomulu}`);
});

test('1: "Yalnız büyüt" kapalıyken gömülü kabloya eklenen paralel kablo sonraki turda düşmez', () => {
  const pn = pano({ method: 'D2', group: 2, kgBuried: 0.75 }, [devre({ P: 350, S: 95, cable: 'N2XY 4x95', In: 630 })]), P = { list: [pn], source: null };
  const R = boy([pn], { onlyIncrease: false }), r = ilk(R);
  assert.ok(r.to.n > 1);
  assert.equal(r.evalOnly, false);
  assert.equal(r.criteria.c1.status, 'unchecked');
  applyDimension(P, R);
  assert.deepEqual([pn.circuits[0].S, pn.circuits[0].n], [r.to.S, r.to.n]);
  assert.match(r.criteria.c1.lines.join(), /kg göm\./); // ne yapılacağını söyler
});

test('2: kablo sayısı arttıktan sonra yöntem gömülüye çevrilse de kg yeniden istenir', () => {
  const pn = pano({ method: 'C', kgBuried: 0.75 }, [devre({ P: 60, S: 35, cable: 'NYY 5x35', In: 100 })]), c = pn.circuits[0];
  c.n = 2; c.cable = '2x(NYY 5x35)'; markKg(c, [pn], 1);
  assert.ok(!computePanel(pn).rows[0].izMiss.length);
  pn.method = 'D1';
  assert.deepEqual(computePanel(pn).rows[0].izMiss, ['kgN']);
  assert.notEqual(sonuc(pn), 'ok');
});

test('2: aynı değer yeniden yazılınca da onay çalışır; yazmadan geçmek onay değildir', () => {
  const el = new EventTarget(); let n = 0;
  numinput.onRetyped(el, () => n++);
  const ol = (t, o = {}) => el.dispatchEvent(Object.assign(new Event(t), o));
  ol('blur'); ol('keydown', { key: 'Enter' }); assert.equal(n, 0);
  ol('input'); ol('blur'); assert.equal(n, 1);
  ol('input'); ol('change'); ol('blur'); assert.equal(n, 2); // bir eylem bir kez
  ol('input'); ol('keydown', { key: 'Enter' }); ol('change'); assert.equal(n, 3);
});

test('3: elle girilen THDi3: BOYUTLANDIR "uygun" demiyorsa PANO, DEVRELER ve rapor da demez', async () => {
  let fark = 0;
  for (const thd3 of [10, 20, 30, 40, 50, 60]) for (const S of SEC.slice(1, 10)) for (const In of [16, 25, 40, 63]) {
    const pn = pano({ Ze: 0.1, Ik3: 5 }, [devre({ P: In * 0.6, S, cable: `NYY 5x${S}`, In, thd3 })]), q = ilk(dimensionProject({ list: [pn], source: null }, { checkOnly: true })), x = computePanel(pn).rows[0];
    if (q.criteria.c1.status !== 'ok') { fark++; assert.notEqual(rowStatus(pn, x), 'ok', `%${thd3} ${S} mm² ${In} A`); }
  }
  assert.ok(fark > 20);
  const pn = pano({ Ze: 0.1 }, [devre({ P: 20, S: 6, cable: 'NYY 5x6', In: 40, thd3: 40 })]);
  assert.equal(sonuc(pn), 'bad');
  assert.match(rowIssues(pn, computePanel(pn).rows[0]).map((z) => z.text).join(), /Ek E/);
  const D = circuitSource({ list: [pn], source: null });
  assert.equal(D.columns.find((c) => c.key === 'calc:okIz').get(D.rows[0]), 'YETERSİZ');
  const P = PdfDoc.prototype, eski = P.para, yazi = [];
  P.para = function (x, ...a) { yazi.push(String(x)); return eski.call(this, x, ...a); };
  try { await electricalReport([pn], {}); } finally { P.para = eski; }
  assert.match(yazi.join(' '), /Ek E/);
});

test('4: bir ucunda tablo değeri olmayan besleme öbür uca bakılarak "uygun" sayılmaz', () => {
  for (const [ust, alt] of [['F', 'E'], ['E', 'F']]) {
    const list = [pano({ name: 'A', method: ust, Ze: 0.02, supply: 'trafo' }), pano({ name: 'B', parent: 'A', method: alt, feeder: { cable: 'NYY 5x16', S: 16, L: 10, mat: 'Cu' } }, [devre({ P: 10, S: 4, cable: 'NYY 5x4' })])];
    const x = computeProject(list, null).get('A').rows.find((z) => z.virtual), q = dimensionProject({ list, source: null }, { checkOnly: true }).rows.find((z) => z.virtual ?? /→/.test(z.no));
    assert.equal(x.okIz ?? null, null, `${ust}/${alt}`);
    assert.equal(rowStatus(list[0], x), 'unchecked');
    assert.equal(q.criteria.c1.status, 'unchecked');
  }
});

test('4: besleme her ucunda o panonun toprak katsayısıyla hesaplanır', () => {
  const kur = (ka, kb) => [pano({ name: 'A', method: 'D1', ksoil: ka, Ze: 0.02, supply: 'trafo' }), pano({ name: 'B', parent: 'A', method: 'D1', ksoil: kb, feeder: { cable: 'NYY 5x35', S: 35, L: 10, mat: 'Cu' } }, [devre({ P: 10, S: 4, cable: 'NYY 5x4' })])];
  const iz = (ka, kb) => dimensionProject({ list: kur(ka, kb), source: null }, { checkOnly: true }).rows.find((z) => /→/.test(z.no)).criteria.c1.Iz;
  const pn = (ka, kb) => computeProject(kur(ka, kb), null).get('A').rows.find((z) => z.virtual).IzC;
  const z = iz(1, 1);
  for (const [a, b, k] of [[0.8, 1.2, 0.8], [1.2, 0.8, 0.8], [1.2, 1.5, 1.2]]) { assert.ok(Math.abs(iz(a, b) - z * k) < 1e-6, `${a}/${b}`); assert.ok(Math.abs(pn(a, b) - iz(a, b)) < 1e-6); }
});

test('5: ajan kablo aracı yalıtıma ve iletkene uymayan ad ya da dayanaksız kesit vermez', () => {
  const t = (o) => cableSize({ phase: '3F', P_kW: 20, cos_phi: 0.9, L_m: 20, ...o });
  assert.match(t({ insulation: 'XLPE' }).cable_name, /^N2XH/);
  assert.match(t({ insulation: 'PVC' }).cable_name, /^NY/);
  const al = t({ material: 'Al' });
  assert.equal(al.S_recommended_mm2 ?? null, null);
  assert.equal(al.cable_name ?? null, null);
  const buyuk = t({ P_kW: 1300 });
  assert.equal(buyuk.In_A ?? null, null);
  assert.equal(buyuk.S_recommended_mm2 ?? null, null);
  assert.equal(buyuk.cable_name ?? null, null);
});

test('5: uygun anma akımı yoksa BOYUTLANDIR ve sizeCircuits kesit önermez, yer tutucu göstermez', () => {
  const pn = pano({ Ze: 0.001 }, [devre({ P: 1300, S: 240, cable: 'NYY 5x240' })]);
  assert.deepEqual(sizeCircuits(structuredClone(pn), false), []);
  const r = ilk(boy([pn], { onlyIncrease: false }));
  assert.equal(r.to.S, 240);
  assert.equal(r.to.n, 1);
  assert.doesNotMatch(JSON.stringify([r.notes, r.criteria]), /\{\w+\}/);
  assert.doesNotMatch(JSON.stringify(rowIssues(pn, computePanel(pn).rows[0])), /\{\w+\}/);
});

test('6: kesirli, eksi paralel sayısı, eksi In ve geçersiz kρ ile "uygun" denmez', () => {
  for (const o of [{ n: 1.5 }, { n: -2 }, { In: -16 }]) {
    const pn = pano({ Ze: 0.1, Ik3: 5 }, [devre({ P: 8, S: 10, cable: 'NYY 5x10', In: 16, ...o })]), q = ilk(dimensionProject({ list: [pn], source: null }, { checkOnly: true }));
    assert.notEqual(q.criteria.c1.status, 'ok', JSON.stringify(o));
    assert.notEqual(sonuc(pn), 'ok', JSON.stringify(o));
  }
  const pn = pano({ method: 'D1', ksoil: 2.5, Ze: 0.1 }, [devre({ P: 8, S: 10, cable: 'NYY 5x10', In: 16 })]);
  assert.equal(ilk(dimensionProject({ list: [pn], source: null }, { checkOnly: true })).criteria.c1.status, 'unchecked');
});
