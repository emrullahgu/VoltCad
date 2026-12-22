#!/usr/bin/env node
// Ü7 ayrıştırıcı fuzzing — elle çalıştırılan uzun koşu (npm test'teki tests/fuzz.test.js'in genişletilmiş hâli).
//
//   node tools/fuzz.mjs                         tüm hedefler, hedef başına 2000 durum, tohum 1
//   node tools/fuzz.mjs --target ifc,xlsx       yalnız seçilen hedefler (adlar: --list)
//   node tools/fuzz.mjs --iters 20000 --seed 7  durum sayısı ve tohum (--from N: N. durumdan başla)
//   node tools/fuzz.mjs --time 600              hedef başına en çok N saniye (tohum her turda artar)
//   node tools/fuzz.mjs --out fuzz-out          bulguların girdilerini klasöre yaz (yeniden üretim için)
//   node tools/fuzz.mjs --repro ifc:1:123       tek durumu (hedef:tohum:sıra) ana iş parçacığında çalıştır, yığını göster
//
// Ağ kullanmaz; tohumlar samples/ ve tests/fuzz/targets.mjs üreticileridir. Askı (ilerleme yok) ve bellek taşması işçi
// bekçisiyle yakalanır (tests/fuzz/pool.mjs). Çıkış kodu: bulgu varsa 1.
import fs from 'node:fs';
import path from 'node:path';
import { TARGETS, targetByName } from '../tests/fuzz/targets.mjs';
import { runTarget } from '../tests/fuzz/pool.mjs';
import { caseRng, classifyError } from '../tests/fuzz/lib.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
if (args.includes('--list')) { for (const t of TARGETS) console.log(t.name + (t.slow ? ' (yavaş)' : '')); process.exit(0); }

const repro = opt('repro', null);
if (repro) {
  const [name, seed, i] = repro.split(':');
  const T = targetByName(name);
  if (!T) { console.error(`bilinmeyen hedef: ${name}`); process.exit(2); }
  const ctx = await T.setup();
  const input = T.make(caseRng(+seed, +i), ctx);
  const out = opt('out', null);
  if (out) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `${name}-${seed}-${i}.bin`), typeof input === 'string' ? Buffer.from(input, 'latin1') : input); }
  const t0 = performance.now();
  try { await T.run(input, ctx); console.log(`tamam (${(performance.now() - t0).toFixed(0)} ms)`); } catch (err) {
    console.log(classifyError(err, { allowTypeError: !!T.allowTypeError }) ? 'BULGU' : 'beklenen hata', `(${(performance.now() - t0).toFixed(0)} ms)`);
    console.log(err?.stack || err);
  }
  process.exit(0);
}

const names = (opt('target', '') || TARGETS.map((t) => t.name).join(',')).split(',').filter(Boolean);
const iters = +opt('iters', 2000), from = +opt('from', 0), seed0 = +opt('seed', 1), time = +opt('time', 0), out = opt('out', null);
const maxCaseMs = +opt('case-ms', 10000), hangMs = +opt('hang-ms', 60000), memMb = +opt('mem', 1024);
let total = 0, wasm = 0; // wasm: LibreDWG içindeki askı — uygulamada ayrıştırma işçisi bekçisi (src/mobile/parserguard.js) keser
for (const name of names) {
  if (!targetByName(name)) { console.error(`bilinmeyen hedef: ${name}`); process.exit(2); }
  const deadline = time ? Date.now() + time * 1000 : 0;
  let seed = seed0;
  do {
    const r = await runTarget({ target: name, seed, from, count: iters, maxCaseMs, hangMs, memMb, sendInput: !!out });
    console.log(`${name} tohum ${seed}: ${r.cases} durum, ${(r.ms / 1000).toFixed(1)} s, en yavaş ${r.slowest.toFixed(0)} ms, ${r.findings.length} bulgu`);
    const seen = new Map();
    for (const f of r.findings) {
      if (f.kind === 'wasm-hang') wasm++; else total++;
      const key = `${f.kind}|${String(f.message).replace(/\d+/g, 'N')}|${String(f.stack || '').split('\n')[1] || ''}`;
      seen.set(key, (seen.get(key) || 0) + 1);
      if (seen.get(key) > 1 && !out) continue; // aynı imza: yalnız ilki gösterilir
      console.log(`  [${f.kind}] ${name}:${seed}:${f.i} — ${String(f.message).slice(0, 200)}`);
      if (f.stack) console.log('    ' + f.stack.split('\n').slice(1, 4).join('\n    '));
      if (out && f.input != null && !Array.isArray(f.input) && seen.get(key) <= 3) { fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, `${name}-${seed}-${f.i}.bin`), typeof f.input === 'string' ? Buffer.from(f.input, 'latin1') : Buffer.from(f.input)); }
    }
    for (const [k, n] of seen) if (n > 1) console.log(`  (${n}× aynı imza: ${k.split('|')[0]})`);
    seed++;
  } while (deadline && Date.now() < deadline);
}
if (wasm) console.log(`${wasm} LibreDWG (WASM) içi askı — bilinen sınıf, çıkış kodunu etkilemez`);
console.log(total ? `${total} bulgu` : 'bulgu yok');
process.exit(total ? 1 : 0);
