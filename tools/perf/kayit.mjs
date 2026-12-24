// DXF kaydının süresi (işlemci zamanı; makine yüklüyken duvar saatinden kararlı): node --expose-gc --max-old-space-size=9000 tools/perf/kayit.mjs <x.dxf.v8> [tur] [--profil]
import fs from 'node:fs';
import v8 from 'node:v8';
import { Session } from 'node:inspector/promises';
import { bootApp } from './uygulama.mjs';

const A = await bootApp();
const { writeDxf2004 } = await import('../../src/dxf2004.js');
const { stubOptions } = await import('../../src/dxf/keepstub.js');
A.doc.load(v8.deserialize(fs.readFileSync(process.argv[2])), 'a.dxf');
await new Promise((k) => setTimeout(k, 500));
const ids = [...A.doc.items.keys()].slice(0, 200);
A.doc.transformIds('taşı', ids, [1, 0, 0, 1, 10, 0]);
const cpu = (f) => { globalThis.gc?.(); const c = process.cpuUsage(), t = performance.now(); f(); const u = process.cpuUsage(c); return `${Math.round((u.user + u.system) / 1000)} ms işlemci, ${Math.round(performance.now() - t)} ms saat`; };
for (let i = 0; i < (+process.argv[3] || 2); i++) for (const on of [false, true]) { stubOptions.enabled = on; console.log(on ? 'başlıkla ' : 'tam      ', cpu(() => writeDxf2004(A.doc))); }
if (process.argv.includes('--profil')) {
  const s = new Session(); s.connect(); await s.post('Profiler.enable'); await s.post('Profiler.start'); writeDxf2004(A.doc);
  const { profile: p } = await s.post('Profiler.stop'), own = new Map(), by = new Map(p.nodes.map((n) => [n.id, n]));
  p.samples.forEach((id, i) => { const f = by.get(id).callFrame, k = `${f.functionName || '·'} ${f.url.split('/src/').pop()}:${f.lineNumber + 1}`; own.set(k, (own.get(k) || 0) + p.timeDeltas[i]); });
  for (const [k, t] of [...own].sort((a, b) => b[1] - a[1]).slice(0, 30)) console.log(String(Math.round(t / 1000)).padStart(7), k);
}
process.exit(0);
