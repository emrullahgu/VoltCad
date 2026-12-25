// Örnek çizimleri dosyaya yazar: node tools/ornek-cizimler.mjs <dizin> [tarih]
// Uygulama örnekleri çalışma anında aynı üreticilerle oluşturur (src/samples); bu betik gözden geçirme ve dağıtım içindir.
import fs from 'node:fs';
import path from 'node:path';
import { SAMPLES, buildSample } from '../src/samples/index.js';
import { encodeVcad } from '../src/vcadfile.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';

const dir = process.argv[2];
if (!dir) { console.error('Kullanım: node tools/ornek-cizimler.mjs <dizin> [tarih]'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });
for (const s of SAMPLES) {
  const { name, native } = await buildSample(s.id, { date: process.argv[3] || '', iso: process.argv[3] || '2026-01-01' });
  const doc = new CadDocument();
  doc.loadNative(structuredClone(native), name);
  fs.writeFileSync(path.join(dir, name), encodeVcad(native).data);
  fs.writeFileSync(path.join(dir, name.replace(/\.vcad$/, '.dxf')), writeDxf2004(doc));
  console.log(`${name}: ${doc.items.size} nesne, ${doc.layouts.length} pafta`);
}
process.exit(0); // eklenti zamanlayıcıları süreci açık tutmasın
