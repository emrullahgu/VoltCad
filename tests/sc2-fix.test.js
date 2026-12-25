// Kısa devre (2c-6) inceleme düzeltmeleri: seyrek Z-bus (zSolve), OG şebeke cQ, KT notu, sonsuz kaynaklı mod zarfı.
// Veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gridZ, transformerZ } from '../src/sc60909.js';
import { buildNetModel } from '../src/net/model.js';
import { analyze } from '../src/net/opmodes.js';
import { scAnalyze, normalizeSc, sourceModel, scCsv } from '../src/net/shortcircuit.js';
import { CMatrix, cInvert, SparseY, zSolve } from '../src/net/sczbus.js';
import { newPanel } from '../src/panel.js';
import { budget } from './_env.js';

const S3 = Math.sqrt(3);
const near = (a, b, r = 1e-9) => Math.abs(a - b) <= r * Math.max(1, Math.abs(b));
function pnl(name, parent, feeder, circuits = []) {
  const p = newPanel();
  p.name = name;
  if (parent) p.parent = parent;
  p.feeder = feeder;
  p.circuits = circuits;
  return p;
}
// belirlenimci sözde rastgele (LCG)
function rng(seed) { let s = seed >>> 0; return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32); }

test('zSolve: seyrek LDLᵀ Z-bus elemanları yoğun Gauss-Jordan tersiyle aynı (gözlü ağ, şöntler)', () => {
  for (const seed of [1, 7, 42]) {
    const r = rng(seed), n = 40;
    const D = new CMatrix(n), Sp = new SparseY(n);
    const br = (i, j, z) => { D.addBranch(i, j, z); Sp.addBranch(i, j, z); };
    for (let i = 1; i < n; i++) br(i, Math.floor(r() * i), { R: 0.001 + r() * 0.05, X: 0.001 + r() * 0.05 }); // ağaç
    for (let k = 0; k < 15; k++) { const i = Math.floor(r() * n), j = Math.floor(r() * n); if (i !== j) br(i, j, { R: r() * 0.02, X: 0.002 + r() * 0.03 }); } // gözler
    for (let k = 0; k < 3; k++) br(Math.floor(r() * n), -1, { R: r() * 0.002, X: 0.005 + r() * 0.01 }); // kaynaklar
    const A = cInvert(D), Z = zSolve(Sp);
    assert.ok(A && Z);
    let worst = 0;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const a = A.get(i, j), z = Z.get(i, j);
      worst = Math.max(worst, Math.hypot(a.R - z.R, a.X - z.X) / Math.hypot(a.R, a.X));
    }
    assert.ok(worst < 1e-9, `en büyük bağıl fark ${worst}`);
  }
  // şöntsüz (yüzen) bileşen: tekil → null (cInvert ile aynı)
  const F = new SparseY(3);
  F.addBranch(0, 1, { R: 0.01, X: 0.01 }); F.addBranch(1, 2, { R: 0.01, X: 0.01 }); F.addBranch(0, -1, { R: 0, X: 0.01 });
  assert.ok(zSolve(F));
  const G = new SparseY(3);
  G.addBranch(0, 1, { R: 0.01, X: 0.01 }); G.addBranch(2, -1, { R: 0, X: 0.01 });
  assert.equal(zSolve(G), null);
});

test('performans: 1000 panoluk ikili ağaç (1600 kVA) tek modda hızlı; sonuç elle zincirle aynı', () => {
  const N = 1000, list = [];
  for (let i = 0; i < N; i++) list.push(pnl('P' + i, i ? 'P' + ((i - 1) >> 1) : null, { L: 20, S: 16, mat: 'Cu' }));
  const M = buildNetModel({ project: { list, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, Ur: 400 } }, net: { system: 'TN-S' } });
  const t = performance.now();
  const A = analyze(M);
  const R = scAnalyze(M, { modes: A.modes, topo: A.topo });
  const ms = performance.now() - t;
  // önceki yoğun O(n³) ters: ~12 s; seyrek çözüm onlarca ms — CI payıyla 3 s sınır
  assert.ok(ms < budget(3000), `${ms.toFixed(0)} ms`);
  // P0 kökü: ZQ + KT·ZT + 20 m 16 mm² (20 °C) — radyal zincir, Thevenin = seri toplam
  const T = transformerZ({ Sr: 1600, uk: 6, Pk: 14, Ur: 400, cmax: 1.1 });
  const Q = gridZ({ SkQ: 500, Un: 400, c: 1.1, RX: 0.1 });
  const zc = { R: 20 / (56 * 16), X: 0.08 * 20 / 1000 };
  const z = { R: Q.R + T.KT * T.RT + zc.R, X: Q.X + T.KT * T.XT + zc.X };
  const p0 = R.buses.find((b) => b.name === 'P0');
  assert.ok(near(p0.Ik3max, 440 / (S3 * Math.hypot(z.R, z.X)), 1e-6), `${p0.Ik3max}`);
  // derin yaprak: 9 kat aynı kablo (P0 → P1 → P3 → … → P511) daha küçük akım
  const leaf = R.buses.find((b) => b.name === 'P511');
  const zl = { R: z.R + 9 * zc.R, X: z.X + 9 * zc.X };
  assert.ok(near(leaf.Ik3max, 440 / (S3 * Math.hypot(zl.R, zl.X)), 1e-6), `${leaf.Ik3max}`);
});

test('OG şebeke + trafo: ZQ OG cQ ile (min 1,00, max 1,10 — AG toleransından bağımsız); AG şebekede AG c', () => {
  const list = [pnl('ADP', null, { L: 0, S: 240, mat: 'Cu' })];
  const M = buildNetModel({ project: { list, source: { SkQ: 500, Sr: 1000, uk: 6, Pk: 10, Ur: 400 } }, net: { system: 'TN-S', grid: { params: { SkQmin: 250 } } } });
  const n = M.nodes.get('TR');
  assert.equal(n.srcKind, 'mvtrafo');
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400, cmax: 1.1 });
  const mn = sourceModel(n, normalizeSc({}), 'min');
  assert.ok(near(mn.Z1.X, gridZ({ SkQ: 250, Un: 400, c: 1.0 }).X + T.XT, 1e-12), 'en küçük: cQmin = 1,00');
  assert.ok(!near(mn.Z1.X, gridZ({ SkQ: 250, Un: 400, c: 0.9 }).X + T.XT, 1e-6), 'AG cmin 0,90 kullanılmamalı');
  // +%6 toleranslı AG sistemi: KT için AG cmax 1,05, OG besleyici için cQmax 1,10
  const S6 = normalizeSc({ tol: 6 });
  const mx6 = sourceModel(n, S6, 'max');
  const T6 = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400, cmax: 1.05 });
  assert.ok(near(mx6.Z1.X, gridZ({ SkQ: 500, Un: 400, c: 1.1 }).X + T6.KT * T6.XT, 1e-12));
  // AG şebeke bağlantısı (trafosuz): besleme AG'de, c = AG cmin 0,90
  const L = buildNetModel({ project: { list, source: { SkQ: 20 } }, net: { system: 'TN-S' } });
  const g = [...L.sources].map((s) => L.nodes.get(s)).find((x) => x.srcKind === 'grid');
  assert.ok(g);
  assert.ok(near(sourceModel(g, normalizeSc({}), 'min').Z1.X, gridZ({ SkQ: 20, Un: 400, c: 0.9 }).X, 1e-12));
});

test('KT notu: tipik trafoda KT > 1, en küçük durumda K = 1 akımı büyütür; belge "güvenli taraf" demez', () => {
  const T = transformerZ({ Sr: 1000, uk: 6, Pk: 10, Ur: 400, cmax: 1.1 });
  assert.ok(T.KT > 1 && near(T.KT, 1.0091777, 1e-6));
  const list = [pnl('ADP', null, { L: 0, S: 240, mat: 'Cu' })];
  const M = buildNetModel({ project: { list, source: { SkQ: '', Sr: 1000, uk: 6, Pk: 10, Ur: 400 } }, net: { system: 'TN-S' } });
  const mn = sourceModel(M.nodes.get('TR'), normalizeSc({}), 'min');
  assert.ok(Math.hypot(mn.Z1.R, mn.Z1.X) < T.KT * T.ZT, 'KT uygulanmayan en küçük empedans daha küçük');
  const doc = readFileSync(new URL('../docs/features/sc2.md', import.meta.url), 'utf8');
  assert.ok(!/KT yok \(güvenli taraf/.test(doc));
  assert.ok(doc.includes('güvenli taraf DEĞİLDİR'));
  const src = readFileSync(new URL('../src/net/shortcircuit.js', import.meta.url), 'utf8');
  assert.ok(!/KT uygulanmaz \(güvenli taraf/.test(src));
});

test('zarf: sonsuz şebekeli mod + jeneratörlü mod → en büyük akımlar "kaynak verisi yok" (null), belirleyici mod sonsuz mod', () => {
  const project = { list: [pnl('ADP', null, { L: 0, S: 16, mat: 'Cu' }, [{ no: '1', desc: 'D1', kind: 'priz', phase: '3F', P: 3, cos: 0.9, L: 25, S: 4, cable: 'NYY 4', curve: 'B', In: 16 }])], source: {} };
  const net = {
    system: 'TN-S',
    sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'ADP', params: { Sr: 250, Ur: 400, xd2: 12, cosr: 0.8, RGX: 0.15 } }],
    modes: [
      { id: 'N', name: 'Normal', kind: 'normal', sw: {} },
      { id: 'G', name: 'Jeneratör', kind: 'emergency', sw: { 'M:ADP': 'open', 'Q:G1': 'closed' } },
    ],
  };
  const M = buildNetModel({ project, net });
  const R = scAnalyze(M);
  const g = R.perMode.get('G').max.buses.get('P:ADP');
  assert.ok(g && g.Ik3 > 1000 && isFinite(g.Ik3), 'jeneratör modunda sonlu akım');
  assert.ok(R.perMode.get('N').max.buses.get('P:ADP').infinite, 'şebeke modunda sonsuz');
  const b = R.buses.find((x) => x.name === 'ADP');
  assert.ok(b.infinite);
  for (const q of ['Ik3max', 'ipmax', 'Ik2max', 'Ibmax', 'Ithmax']) assert.equal(b[q], null, q);
  assert.equal(b.Ik3maxMode, 'N');
  // en küçük akımlar sonlu modlardan (jeneratör) alınır
  assert.ok(b.Ik3min > 0 && b.Ik3minMode === 'G');
  const c = R.circuits.find((x) => x.name === 'ADP/1');
  assert.ok(c.atBreaker.infinite); assert.equal(c.atBreaker.Ik3max, null);
  const csv = scCsv(M, R);
  assert.ok(csv.includes('kaynak verisi yok')); assert.ok(!csv.includes('∞'));
});
