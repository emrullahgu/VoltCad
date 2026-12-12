// VoltCAD IFC4 dışa aktarma — KURGUSAL örnek çizimden IFC dosyası + yerleşik IDS doğrulama sonucu (JSON) üretir.
// Yalnız geliştirici doğrulaması; ürüne girmez. Çıktı: tools/validate/out (depoya girmez).
//   node tools/validate/ids/export_sample.mjs [çıktı klasörü]
// Ardından: python -I tools/validate/ids/validate_ids.py   (IfcOpenShell ifctester ile aynı IDS'i doğrular, sonuçları karşılaştırır)
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';
import { fixtureDoc, fixtureProject } from '../../../tests/ifcout-fixture.js';
import { collectExport } from '../../../src/ifc/collect.js';
import { exportIfc, verifyExport } from '../../../src/ifc/export.js';
import { validateIds } from '../../../src/ifc/ids.js';
import { computeProject } from '../../../src/panel.js';

const here = dirname(fileURLToPath(import.meta.url));
const out = process.argv[2] || join(here, '..', 'out');
mkdirSync(out, { recursive: true });
const doc = fixtureDoc();
const res = exportIfc(collectExport(doc, { project: fixtureProject(), computeProject, unitMm: 1 }), { seed: doc.uid, time: 0, name: 'ornek-elektrik.ifc' });
const ifcPath = join(out, 'ornek-elektrik.ifc');
writeFileSync(ifcPath, res.text);
const v = verifyExport(res.text, res.counts);
const idsPath = join(here, 'ornek-elektrik.ids');
const rep = validateIds(readFileSync(idsPath, 'utf8'), res.text);
const summary = { ifc: ifcPath, ids: idsPath, verify: { ok: v.ok, counts: v.counts }, specs: rep.specs.map((s) => ({ name: s.name, identifier: s.identifier, status: s.status, applicable: s.applicable, passed: s.passed, failed: s.failed })) };
writeFileSync(join(out, 'ornek-elektrik.voltcad-ids.json'), JSON.stringify(summary, null, 2));
console.log(`${ifcPath}: ${res.products.length} ürün, yeniden açma ${v.ok ? 'tamam' : 'UYUMSUZ'}; yerleşik IDS: ${rep.ok ? 'GEÇTİ' : 'KALDI'}`);
for (const s of summary.specs) console.log(`  ${s.identifier} ${s.status.padEnd(4)} ${s.passed}/${s.applicable}  ${s.name}`);
