// Belge açılışının (doc.load + yükleme kancaları + 'load' dinleyicileri) adım adım işlemci süresi. İşlemci zamanı ölçülür:
// makine başka işlerle doluyken duvar saati ve örneklemeli profil yanıltır.
//   node --expose-gc --max-old-space-size=9000 tools/perf/ac.mjs <x.dxf.v8> [tur]
import fs from 'node:fs';
import v8 from 'node:v8';
import { bootApp } from './uygulama.mjs';

const A = await bootApp(), buf = fs.readFileSync(process.argv[2]);
const { registry } = await import('../../src/ext-api.js');
const sum = new Map(), cpu = () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };
const timed = (name, f) => function (...a) { const t = cpu(); try { return f.apply(this, a); } finally { sum.set(name, (sum.get(name) || 0) + cpu() - t); } };
const nameOf = (f) => (String(f).replace(/\s+/g, ' ').slice(0, 90));
registry.loadHooks = registry.loadHooks.map((f) => timed('kanca ' + nameOf(f), f));
const L = [...A.doc.listeners]; A.doc.listeners.clear();
for (const f of L) A.doc.listeners.add(timed('dinleyici ' + nameOf(f), f));
A.doc.reindex = timed('reindex', A.doc.reindex);
const rounds = +process.argv[3] || 3;
for (let i = 0; i < rounds; i++) {
  const db = v8.deserialize(buf); globalThis.gc?.(); sum.clear();
  const t = cpu(); A.doc.load(db, 'a.dxf'); const all = cpu() - t;
  let rest = all; for (const v of sum.values()) rest -= v;
  console.log(`tur ${i + 1}: ${Math.round(all)} ms işlemci; varlık ekleme ${Math.round(rest)}`);
  if (i === rounds - 1) for (const [k, v] of [...sum].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(String(Math.round(v)).padStart(7), k);
}
process.exit(0);
