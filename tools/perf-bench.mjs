// Büyük dosya performansı — Node ölçümü: libredwg ayrıştırma, doc.load (tess + indeks), bellek.
// Kullanım:
//   node --expose-gc tools/perf-bench.mjs /tmp/voltcad-big.dxf [tekrar]
//   node --expose-gc --cpu-prof --cpu-prof-dir=/tmp/prof tools/perf-bench.mjs /tmp/voltcad-big.dxf
// Not: Node'da Canvas yoktur; yazı genişliği yedek tahminle hesaplanır (tarayıcıda measureText).
import fs from 'node:fs';
import v8 from 'node:v8';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';

const file = process.argv[2] || '/tmp/voltcad-big.dxf';
const reps = Math.max(1, +(process.argv[3] || 1));
const gc = globalThis.gc || (() => {});
const mb = (b) => (b / 1048576).toFixed(0) + ' MB';
const heap = () => { gc(); gc(); return process.memoryUsage().heapUsed; };

const buf = fs.readFileSync(file);
console.log(`${file}: ${(buf.length / 1048576).toFixed(1)} MB`);
// PERF_CACHE=1: ayrıştırılmış veriyi <dosya>.v8 olarak sakla / oradan oku (yalnız doc.load ölçerken hız için)
const cacheFile = file + '.v8';
const useCache = process.env.PERF_CACHE === '1';
let db, t;
if (useCache && fs.existsSync(cacheFile)) {
  t = performance.now();
  db = v8.deserialize(fs.readFileSync(cacheFile));
  console.log(`önbellekten okundu (${(performance.now() - t).toFixed(0)} ms); ${db.entities.length} varlık`);
} else db = await parseFile();

async function parseFile() {
// Windows'ta URL.pathname '/C:/…' verir; fileURLToPath her platformda doğru yol üretir
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
let t = performance.now();
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
const ptr = lib.dwg_read_data(ab, /dxf$/i.test(file) ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
if (ptr == null) throw new Error('libredwg okuyamadı');
const tRead = performance.now() - t;
t = performance.now();
const raw = lib.convert(ptr);
lib.dwg_free(ptr);
normalizeLibredwg(raw);
const tConv = performance.now() - t;
// çalışan iş parçacığının postMessage ile gönderdiği şekil (structured clone maliyeti dahil)
t = performance.now();
const db = structuredClone({
  header: { INSUNITS: raw.header?.INSUNITS, LTSCALE: raw.header?.LTSCALE },
  layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries,
  blocks: raw.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })),
  layouts: (raw.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
  entities: raw.entities,
});
const tClone = performance.now() - t;
console.log(`ayrıştırma: dwg_read_data ${tRead.toFixed(0)} ms, convert ${tConv.toFixed(0)} ms, postMessage kopyası ${tClone.toFixed(0)} ms; ${db.entities.length} varlık`);
if (useCache) fs.writeFileSync(cacheFile, v8.serialize(db));
return db;
}

const times = [];
let doc, h0 = 0, h1 = 0;
for (let r = 0; r < reps; r++) {
  // load() db.blocks/entities nesnelerini doğrudan kullanır; sonraki turlarda taze kopya
  const d = r ? structuredClone(db) : db;
  doc = null;
  const hb = heap();
  doc = new CadDocument();
  t = performance.now();
  doc.load(d, 'bench');
  times.push(performance.now() - t);
  if (!r) { h0 = hb; h1 = heap(); } // bellek yalnız ilk turda (kopya içermez)
}
let prims = 0, pts = 0;
for (const it of doc.items.values()) for (const p of it.prims) { prims++; if (p.pts) pts += p.pts.length / 2; else if (p.rings) for (const q of p.rings) pts += q.length / 2; }
console.log(`doc.load: ${times.map((v) => v.toFixed(0)).join(' / ')} ms (en iyi ${Math.min(...times).toFixed(0)} ms); ${doc.items.size} öğe, ${prims} ilkel, ${pts} köşe`);
console.log(`bellek: doc.load sonrası yığın artışı ${mb(h1 - h0)} (toplam yığın ${mb(h1)})`);

// uzamsal sorgu (fare altı) ve görünüm kırpma ölçümü
const ext = doc.extents();
t = performance.now();
let hits = 0;
for (let i = 0; i < 2000; i++) {
  const x = ext[0] + ((i * 7919) % 1000) / 1000 * (ext[2] - ext[0]), y = ext[1] + ((i * 104729) % 1000) / 1000 * (ext[3] - ext[1]);
  hits += doc.query(x - 50, y - 50, x + 50, y + 50).size;
}
console.log(`ızgara sorgusu: 2000 x 100 mm kutu ${(performance.now() - t).toFixed(1)} ms (${hits} aday)`);
t = performance.now();
for (let i = 0; i < 20; i++) doc.extents();
console.log(`extents(): ${((performance.now() - t) / 20).toFixed(1)} ms`);

// düzenleme işlemleri: taşı (transformIds), geri al, yinele, kopyala
const ids = doc.order.slice(0, 50000);
t = performance.now();
doc.transformIds('taşı', ids, [1, 0, 0, 1, 1000, 500]);
const tMove = performance.now() - t;
t = performance.now(); doc.undo(); const tUndo = performance.now() - t;
t = performance.now(); doc.redo(); const tRedo = performance.now() - t;
doc.undo();
t = performance.now();
const cp = doc.transformIds('kopyala', ids.slice(0, 20000), [1, 0, 0, 1, 0, 3e5], true);
const tCopy = performance.now() - t;
t = performance.now(); doc.undo(); const tCopyUndo = performance.now() - t;
const del = doc.order.filter((_, i) => i % 15 === 0).slice(0, 20000);
const order0 = doc.order.slice();
t = performance.now(); doc.deleteIds('sil', del); const tDel = performance.now() - t;
t = performance.now(); doc.undo(); const tDelUndo = performance.now() - t;
const sameOrder = order0.length === doc.order.length && order0.every((id, i) => doc.order[i] === id);
console.log(`düzenleme: 50k taşı ${tMove.toFixed(0)} ms, geri al ${tUndo.toFixed(0)} ms, yinele ${tRedo.toFixed(0)} ms; 20k kopyala ${tCopy.toFixed(0)} ms (${cp.length}), geri al ${tCopyUndo.toFixed(0)} ms; 20k sil ${tDel.toFixed(0)} ms, geri al ${tDelUndo.toFixed(0)} ms (çizim sırası ${sameOrder ? 'aynen geri geldi' : 'DEĞİŞTİ'})`);

// parmak izi: tüm ilkel koordinatları + kutular + extents (önce/sonra birebir aynı olmalı)
const f64 = new Float64Array(1), u32 = new Uint32Array(f64.buffer);
let hsh = 2166136261 >>> 0;
const mix = (v) => { f64[0] = v; hsh = Math.imul(hsh ^ u32[0], 16777619) >>> 0; hsh = Math.imul(hsh ^ u32[1], 16777619) >>> 0; };
for (const id of doc.order) {
  const it = doc.items.get(id);
  if (it.bbox) for (const v of it.bbox) mix(v);
  for (const p of it.prims) {
    if (p.pts) for (const v of p.pts) mix(v);
    if (p.rings) for (const r of p.rings) for (const v of r) mix(v);
    if (p.t === 'text') { mix(p.x); mix(p.y); mix(p.h); mix(p.rot); }
  }
}
console.log(`parmak izi: ${hsh.toString(16)}; extents ${doc.extents().join(', ')}; extents(false) ${doc.extents(false).join(', ')}`);
