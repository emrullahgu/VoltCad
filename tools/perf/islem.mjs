// Toplu düzenlemenin (taşı, sil, geri al) adım adım işlemci süresi: işlem kancaları, dinleyiciler, çekirdek.
//   node --expose-gc --max-old-space-size=9000 tools/perf/islem.mjs <x.dxf.v8> [nesne sayısı]
import fs from 'node:fs';
import v8 from 'node:v8';
import { bootApp } from './uygulama.mjs';

const A = await bootApp(), { doc, editor } = A;
const { registry } = await import('../../src/ext-api.js');
doc.load(v8.deserialize(fs.readFileSync(process.argv[2])), 'a.dxf');
await new Promise((k) => setTimeout(k, 800));
const cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
let sum = new Map();
const timed = (name, f) => function (...a) { const t = cpu(); try { return f.apply(this, a); } finally { sum.set(name, (sum.get(name) || 0) + cpu() - t); } };
const nm = (f) => String(f).replace(/\s+/g, ' ').slice(0, 100);
for (const h of registry.txHooks || []) for (const k of ['before', 'after']) if (h[k]) h[k] = timed(`kanca ${k}: ${nm(h[k])}`, h[k]);
const L = [...doc.listeners]; doc.listeners.clear();
for (const f of L) doc.listeners.add(timed('dinleyici ' + nm(f), f));
for (const k of ['_applyChanges', 'solveConstraints']) doc[k] = timed(k, doc[k]);
const run = (name, f) => { globalThis.gc?.(); sum = new Map(); const t = cpu(), w = performance.now(); f(); const d = cpu() - t; console.log(`${name}: ${Math.round(d)} ms işlemci, ${Math.round(performance.now() - w)} saat`); for (const [k, v] of [...sum].filter((x) => x[1] > d / 40).sort((a, b) => b[1] - a[1])) console.log(String(Math.round(v)).padStart(8), k); };
const ids = [...doc.items.keys()].slice(0, +process.argv[3] || 60000);
for (let k = 0; k < 2; k++) {
  console.log('--- tur', k + 1);
  run('taşı', () => doc.transformIds('taşı', ids, [1, 0, 0, 1, 100, 0]));
  run('geri al', () => doc.undo());
  run('kopyala', () => doc.transformIds('kopyala', ids, [1, 0, 0, 1, 100, 0], true));
  run('geri al', () => doc.undo());
  run('sil', () => doc.deleteIds('sil', ids));
  run('geri al', () => doc.undo());
}
void editor;
process.exit(0);
