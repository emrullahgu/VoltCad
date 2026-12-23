// Ü7 ayrıştırıcı fuzzing (npm test bölümü): her hedef sabit tohumla, sınırlı sayıda durum, ayrı bir işçide (bellek ve yığın
// sınırlı, askı bekçili) çalışır. Bulgu yoksa geçer. Bir bulgu çıkarsa ileti hedef:tohum:sıra üçlüsünü verir; yeniden üretim:
//   node tools/fuzz.mjs --repro <hedef>:<tohum>:<sıra>
// Uzun koşu: node tools/fuzz.mjs (bkz. dosya başı). Hedefler ve üreticiler: tests/fuzz/targets.mjs, tests/fuzz/targets2.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTarget } from './fuzz/pool.mjs';

const SEED = 20261222;
// hedef → durum sayısı (toplam ≈ 20 s; hedefler sırayla: süre eşikli öteki testleri yavaşlatmasın)
const PLAN = {
  'dxf-js': 300, 'points-csv': 500, 'lisp-scr': 500, ole: 500, ifc: 300, zip: 250, vcad: 250, xlsx: 250,
  'dwg-inplace': 150, pdf: 80, 'dxf-wasm': 80, 'dwg-wasm': 60,
  acis: 150, light: 400, tekrar: 120,
  'dxf-yama': 120, 'dwg-kayit': 200, 'ole-onizleme': 500, yazitipi: 500, cizdirme: 500, proxy: 400, // tests/fuzz/targets2.mjs
};

test(`ayrıştırıcı fuzzing (tohum ${SEED})`, { concurrency: 1, timeout: 600000 }, async (t) => {
  await Promise.all(Object.entries(PLAN).map(([target, count]) => t.test(`${target}: ${count} durum`, async () => {
    // stackMb 1: tarayıcı işçisi yığınına yakın; memMb: sınırsız ayırma işçiyi düşürür (oom bulgusu), test sürecini değil
    const r = await runTarget({ target, seed: SEED, count, maxCaseMs: 8000, hangMs: 45000, memMb: 768, stackMb: 1 });
    const msg = r.findings.map((f) => `[${f.kind}] ${target}:${SEED}:${f.i} ${String(f.message).slice(0, 160)}\n${f.stack || ''}`).join('\n');
    assert.equal(r.findings.length, 0, msg);
  })));
});
