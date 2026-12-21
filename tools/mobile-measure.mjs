// mobil-bellek (Dalga 4C) masaüstü bellek ölçümü: sentetik DXF (LINE, CIRCLE, TEXT, LWPOLYLINE karışık) ayrıştırılır ve
// CadDocument'e yüklenir; RSS ve JS yığını farkları yazılır. Sonuçlar: docs/features/mobil.md "Ölçümler".
// Kullanım: node --expose-gc tools/mobile-measure.mjs [nesne sayısı, varsayılan 50000]
// Not: RSS − JS yığını ≈ libredwg WASM belleği + modül kodu (Node'da WASM yığını ayrıca okunamıyor).
import { fileURLToPath } from 'node:url';
const N = +process.argv[2] || 50000;
function dxf(n) {
  const L = ['0','SECTION','2','ENTITIES'];
  for (let i = 0; i < n; i++) {
    const x = (i % 500) * 10, y = Math.floor(i / 500) * 10, k = i % 4;
    if (k === 0) L.push('0','LINE','8','0','10',x,'20',y,'30','0','11',x+5,'21',y+5,'31','0');
    else if (k === 1) L.push('0','CIRCLE','8','E','10',x,'20',y,'30','0','40','2.5');
    else if (k === 2) L.push('0','TEXT','8','T','10',x,'20',y,'30','0','40','1','1','PRIZ-'+i);
    else L.push('0','LWPOLYLINE','8','P','90','4','70','1','10',x,'20',y,'10',x+3,'20',y,'10',x+3,'20',y+3,'10',x,'20',y+3);
  }
  L.push('0','ENDSEC','0','EOF');
  return L.join('\n') + '\n';
}
const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
const { parseDrawing } = await import('../src/parsecore.js');
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const text = dxf(N); const raw = Buffer.from(text, 'latin1');
const buffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
gc(); const m0 = process.memoryUsage();
const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', buffer);
gc(); const m1 = process.memoryUsage();
const { CadDocument } = await import('../src/document.js');
const doc = new CadDocument(); doc.load(db, 'x.dxf');
gc(); const m2 = process.memoryUsage();
const mb = (v) => (v / 1048576).toFixed(1);
console.log(JSON.stringify({ N, fileMB: mb(raw.length), bytesPerEnt: (raw.length/N).toFixed(0), items: doc.items.size,
  rssParse: mb(m1.rss - m0.rss), heapParse: mb(m1.heapUsed - m0.heapUsed), arrParse: mb(m1.arrayBuffers - m0.arrayBuffers),
  rssLoad: mb(m2.rss - m1.rss), heapLoad: mb(m2.heapUsed - m1.heapUsed), heapPerEntKB: ((m2.heapUsed - m0.heapUsed)/N/1024).toFixed(2), rssTotal: mb(m2.rss - m0.rss), rssPerEntKB: ((m2.rss-m0.rss)/N/1024).toFixed(2) }));
