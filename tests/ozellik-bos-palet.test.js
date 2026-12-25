// Seçim yokken Özellikler paleti: birimler birleştirmesinde numText içe aktarımı düşmüştü; her .vcad açılışı
// "Proje açılamadı: numText is not defined" iletisiyle bitiyordu (openVcad sonunda palet yeniden çizilir).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { installDom, El } from './_minidom.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { decodeVcad } from '../src/vcadfile.js';

installDom();
await import('../src/ext/propspalette.js');

test('proje açılınca boş seçimli palet hatasız çizilir', () => {
  const doc = new CadDocument();
  doc.loadNative(decodeVcad(new Uint8Array(fs.readFileSync(new URL('../public/ornekler/ornek-proje.vcad', import.meta.url)))).obj, 'x.vcad');
  const h = (tag, attrs, ...kids) => { const el = new El(tag); el.append(...kids.flat(9).filter((k) => k != null && k !== false).map((k) => (typeof k === 'object' ? k : String(k)))); return el; };
  setHost({ h, $: () => null, toast() {}, fmt: String, app: { fileName: 'x.vcad', textHeight: 2.5 }, doc, modelDoc: doc, editor: { doc, sel: new Set(), currentColor: 256, currentLayer: '0' }, renderer: { view: { cx: 0, cy: 0, s: 1 }, W: 800, H: 600 } });
  const box = new El('div');
  registry.propsPalette(box);
  assert.match(box.textContent, /Merkez X/);
});
