// Güvenlik gerileme sınamaları: SVG çıktısı (docs/features/guvenlik-sertlestirme.md § Kötü niyetli dosya)
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { tccSvg } from '../src/selectivity.js';
import { exportSvg } from '../src/exporters.js';
import { viewToSvg } from '../src/agent/tools/cad-view.js';
import { CadDocument } from '../src/document.js';

const HOSTILE = '"/><img src=x onerror=alert(1)><script>alert(1)</script>';
const noMarkup = (svg) => assert.doesNotMatch(svg, /<img|<script/i);
test('TCC grafiği: cihaz etiketi ve rengi işaretleme olarak girmez (panelde innerHTML, dosyada SVG)', () => {
  for (const dev of [{ kind: 'MCB', curve: 'C', In: 16 }, { kind: 'MCCB', In: 250 }]) {
    const svg = tccSvg([{ dev, label: 'F1 ' + HOSTILE, color: '#ff0000' + HOSTILE }], { Ik: 6000 });
    noMarkup(svg); assert.match(svg, /F1 &quot;\/&gt;&lt;img/);
  }
  assert.match(tccSvg([{ dev: { kind: 'MCB', curve: 'C', In: 16 }, label: 'F1', color: '#58a6ff' }]), /stroke="#58a6ff"/);
});
test('SVG dışa aktarma: .vcad içindeki katman rengi, varlık rengi, genişlik çarpanı ve metin betik taşıyamaz', () => {
  const doc = new CadDocument();
  doc.loadNative({ format: 'voltcad', version: 2, units: 4, layers: [{ name: 'A' + HOSTILE, color: '#ff0000' + HOSTILE }],
    entities: [{ type: 'LINE', layer: 'A' + HOSTILE, startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } }, { type: 'TEXT', layer: '0', text: 'T' + HOSTILE, startPoint: { x: 0, y: 0 }, textHeight: 2 }] });
  noMarkup(exportSvg(doc));
  for (const it of doc.items.values()) for (const p of it.prims) { p.color = 'red' + HOSTILE; if (p.t === 'text') p.wf = '0.5) ' + HOSTILE; }
  const svg = exportSvg(doc);
  assert.match(svg, /<path /); assert.match(svg, /<text /); noMarkup(svg);
});
test('SVG: metindeki denetim karakteri dosyayı geçersiz XML yapmaz', () => {
  const doc = new CadDocument();
  doc.loadNative({ format: 'voltcad', version: 2, units: 4, layers: [{ name: 'A\u0001' }], entities: [{ type: 'TEXT', layer: 'A\u0001', text: 'Q1\u0002 \u000bana', startPoint: { x: 0, y: 0 }, textHeight: 2 }] });
  for (const svg of [exportSvg(doc), viewToSvg(doc, { includeText: true }).svg]) { assert.match(svg, /<text /); assert.doesNotMatch(svg, /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/); }
});
