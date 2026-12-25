// Dosya uyumu: her varlık türünü nadir özellikleriyle (eğik normal, kalınlık, kot, görünmezlik, gerçek renk, köşe verisi…) içeren DXF'in
// açılması, taşınması ve yeniden yazılması. Örnek: tests/fixtures/dosya-uyum.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry } from '../src/ext-api.js';
import { afterDxfLoad } from '../src/ext/annoscale.js';
import { zengin, fark } from './fixtures/dosya-uyum.mjs';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
if (!registry.loadHooks.some((f) => f._du)) { const f = (db, doc) => afterDxfLoad(doc); f._du = true; registry.loadHooks.push(f); }
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const open = (txt) => quiet(() => openDocument(env, 'k.dxf', new TextEncoder().encode(txt))).doc;
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const base = () => {
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }]; d.reindex();
  return save(d);
};
const { txt, H } = zengin(base());
const byH = (d, h) => [...d.items.values()].find((x) => String(x.e.handle).toUpperCase() === h)?.e;
// AC1018'de grubu olmayan (46) ya da anlamca aynı kalan farklar; VoltCAD'in kendi kimlik XDATA'sı
const olagan = (l) => /xd: - → VOLTCAD\|_UID/.test(l) || /^LWPOLYLINE \w+ 43: 0 → 1$/.test(l) || /^MTEXT \w+ (46: 20 → -|73: 1 → 0|44: 1 → -)$/.test(l) || / 3[A-F0-9]{2}\w* 43: 0/.test(l);

test('dokunulmayan dosya yama ile bayt bayt aynı yazılır', () => {
  assert.equal(save(open(txt)), txt);
});

test('tam yeniden yazım: varlık alanları, köşe tutamaçları ve verileri korunur', () => {
  const t = save(open(txt), { patch: false });
  assert.deepEqual(audit(t, txt), []);
  const d = fark(txt, t).filter((l) => !olagan(l));
  // yazıcı düzlemsel bayrağını geometriden verir (örnekteki 3B eğri yanlış bayraklı); genel pafta penceresi yeniden kurulur
  assert.deepEqual(d.filter((l) => !/^SPLINE \w+ 70|^VIEWPORT \w+: yok/.test(l)), []);
  // ikinci tur değişiklik üretmez
  const t2 = save(open(t), { patch: false });
  // (r6/pafta: boş pafta da artık korunur; yalnız onun genel penceresi her yazımda yeni tutamaç alır)
  assert.deepEqual(fark(t, t2).filter((l) => !/^VIEWPORT \w+: yok/.test(l)), []);
  assert.equal(open(t2).layouts.length, open(txt).layouts.length);
});

test('62 olmadan 420: gerçek renk (yalnız gerçek renk yazan araçlar)', () => {
  const s = base(), i = s.lastIndexOf('AcDbLine'), a = s.slice(0, i).replace(/100\r\n$/, '') + '420\r\n1193046\r\n100\r\n' + s.slice(i);
  const l = [...open(a).items.values()].map((x) => x.e).find((e) => e.type === 'LINE');
  assert.equal(l.colorIndex, 257); assert.equal(l.color, 1193046);
});
