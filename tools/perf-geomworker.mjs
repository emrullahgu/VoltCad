// İşçide geometri (GEOMWORKER) — Node ölçümü: gerçek iş parçacığı (worker_threads) ile açılış hattının
// "ayrıştırma bitti → çizim hazır" bölümü. İşçi, src/parser.worker.js ile aynı sırayı izler: önce çizimi
// (structured clone) gönderir, sonra (GEOMWORKER 1/2) packGeometry ile tesselasyon yapıp paketi Transferable
// olarak gönderir. Ana iş parçacığı, main.js openBuffer gibi adoptWorkerGeometry + doc.load çalıştırır.
// Kullanım:
//   node tools/make_big_dxf.mjs /tmp/voltcad-big.dxf 300000
//   PERF_CACHE=1 node --expose-gc tools/perf-bench.mjs /tmp/voltcad-big.dxf   (ayrıştırma önbelleği: .v8)
//   node --max-old-space-size=8000 --expose-gc tools/perf-geomworker.mjs /tmp/voltcad-big.dxf.v8 [tekrar]
// Ölçülenler (mod 0 / 1 / 2): işçinin gönderdiği an → doc.load bitişi (duvar saati), ana iş parçacığının
// meşgul süresi (çizim iletisinin çözümü + bekleme hariç yükleme), bekleme, işçi paketleme süresi ve
// sonuçların ana iş parçacığı yoluyla birebir aynılığı (ilkel/kutu parmak izi + sınırlar + ızgara).
// Not: Node'da Canvas yoktur; yazı genişliği her iki iş parçacığında aynı yedek tahminle hesaplanır.
import fs from 'node:fs';
import v8 from 'node:v8';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { performance } from 'node:perf_hooks';

const abs = () => performance.timeOrigin + performance.now(); // iş parçacıkları arası karşılaştırılabilir saat

if (!isMainThread) {
  const { streamGeometry, stopGeometry, stopAllGeometry } = await import('../src/perfworker.js');
  const buf = fs.readFileSync(workerData.file);
  parentPort.on('message', (m) => {
    if (m.geomStop !== undefined) { stopGeometry(m.geomStop); return; }
    const { id, geom } = m;
    stopAllGeometry();
    const out = v8.deserialize(buf); // libredwg çıktısı yerine önbellek (ayrıştırma süresi ölçüm dışı)
    const ts = abs();
    parentPort.postMessage({ id, ok: true, db: out, geom: geom ? 'pending' : undefined, geomMode: geom || undefined, ts });
    if (geom) streamGeometry(id, out, (g, transfer) => parentPort.postMessage({ id, geom: g }, transfer), { wait: geom === 2, ser: abs() - ts });
  });
} else {
  const file = process.argv[2];
  const reps = Math.max(1, +(process.argv[3] || 3));
  if (!file || !fs.existsSync(file)) { console.error('Kullanım: node tools/perf-geomworker.mjs <çizim.v8> [tekrar]'); process.exit(1); }
  const { CadDocument } = await import('../src/document.js');
  const PW = await import('../src/perfworker.js');
  const gc = globalThis.gc || (() => {});
  const w = new Worker(new URL(import.meta.url), { workerData: { file } });
  const pending = new Map();
  w.on('message', (data) => {
    if (PW.onGeometryMessage(data)) return;
    const p = pending.get(data.id); if (p) { pending.delete(data.id); data.tRecv = abs(); p(data); }
  });
  let reqId = 0;
  const parse = (geom) => new Promise((r) => { const id = ++reqId; pending.set(id, r); w.postMessage({ id, geom }); });

  const fp = (doc) => { // parmak izi (tools/perf-bench.mjs ile aynı)
    const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
    let h = 2166136261 >>> 0;
    const mix = (v) => { f64[0] = v; h = Math.imul(h ^ u32[0], 16777619) >>> 0; h = Math.imul(h ^ u32[1], 16777619) >>> 0; };
    for (const id of doc.order) {
      const it = doc.items.get(id);
      if (it.bbox) for (const v of it.bbox) mix(v);
      for (const p of it.prims) {
        if (p.pts) for (const v of p.pts) mix(v);
        if (p.rings) for (const r of p.rings) for (const v of r) mix(v);
        if (p.t === 'text') { mix(p.x); mix(p.y); mix(p.h); mix(p.rot); mix(p.str.length); }
        mix(Object.keys(p).length);
      }
    }
    return `${h.toString(16)}|${doc.extents(false).join(',')}|${doc.grid.size}|${doc.grid.cells.size}|${doc.grid.big.size}`;
  };

  const rows = { 0: [], 1: [], 2: [] };
  const prints = {};
  for (let r = 0; r < reps; r++) {
    for (const mode of [0, 1, 2]) {
      gc(); gc();
      PW.setGeomWorker(mode);
      const res = await parse(PW.geomWorkerEnabled() || 0);
      const tRecv = res.tRecv;
      await new Promise((r) => setTimeout(r, 16)); // main.js openBuffer ile aynı kısa ara
      const st = await PW.adoptWorkerGeometry(res, (m) => w.postMessage(m));
      const tAdopt = abs();
      const doc = new CadDocument();
      doc.load(res.db, 'bench');
      const tEnd = abs();
      rows[mode].push({ wall: tEnd - res.ts, recv: tRecv - res.ts, wait: st?.waitMs ?? 0, load: tEnd - tAdopt, attach: st?.attachMs ?? 0,
        pack: st?.workerMs?.total ?? 0, taken: PW.geomStats()?.taken ?? 0, ext: !!PW.geomStats()?.extentsReused });
      if (!r) prints[mode] = fp(doc);
    }
  }
  const med = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor((s.length - 1) / 2)]; };
  const f = (v) => v.toFixed(0).padStart(6);
  console.log(`${file}: ${reps} tekrar (medyan, ms)`);
  console.log('mod | gönderim→doc.load bitti | ileti çözümü | bekleme | bağlama | doc.load | işçi paketleme | hazır alınan | sınırlar');
  for (const m of [0, 1, 2]) {
    const R = rows[m], k = (x) => med(R.map((o) => o[x]));
    console.log(`  ${m} | ${f(k('wall'))} | ${f(k('recv'))} | ${f(k('wait'))} | ${f(k('attach'))} | ${f(k('load'))} | ${f(k('pack'))} | ${String(med(R.map((o) => o.taken))).padStart(7)} | ${R[0].ext ? 'işçi' : 'ana'}`);
  }
  const same = prints[0] === prints[1] && prints[0] === prints[2];
  console.log(`parmak izi: ${same ? 'üç modda AYNI' : 'FARKLI!'} (${prints[0]})`);
  await w.terminate();
  process.exit(same ? 0 : 2);
}
