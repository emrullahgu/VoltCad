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
if (process.argv.includes('--profil')) { // makine yüklüyken tek tur yanıltır: beş turun toplamı
  const s = new Session(); s.connect(); await s.post('Profiler.enable'); await s.post('Profiler.start');
  for (let i = 0; i < 5; i++) writeDxf2004(A.doc);
  const { profile: p } = await s.post('Profiler.stop'), own = new Map(), tot = new Map(), by = new Map(p.nodes.map((n) => [n.id, n]));
  for (const n of p.nodes) for (const c of n.children || []) by.get(c).up = n;
  const nm = (n) => `${n.callFrame.functionName || '·'} ${n.callFrame.url.split('/src/').pop().slice(-40)}:${n.callFrame.lineNumber + 1}`;
  let all = 0;
  p.samples.forEach((id, i) => { const d = p.timeDeltas[i]; all += d; const seen = new Set(); let n = by.get(id); own.set(nm(n), (own.get(nm(n)) || 0) + d); for (; n; n = n.up) { const k = nm(n); if (!seen.has(k)) { seen.add(k); tot.set(k, (tot.get(k) || 0) + d); } } });
  for (const [ad, m] of [['öz', own], ['toplam', tot]]) { console.log('--- ' + ad); for (const [k, t] of [...m].sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log((100 * t / all).toFixed(1).padStart(6) + ' %', k); }
}
process.exit(0);
