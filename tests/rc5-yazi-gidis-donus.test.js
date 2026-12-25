// Yeni çizimin yazısı kaydedip yeniden açınca aynı görünür: ekran öğeleri ve baskı içeriği .vcad, DXF (2018 / 2004 / R12) ve DWG'de değişmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lib, openBuf } from './fixtures/u2-10a.mjs';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { DWG_DXF_OPTS, writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { DEFAULT_STYLE_FONT, fontFor, DEFAULT_FONT } from '../src/textltype.js';
import { plotPage } from '../src/pdf.js';

const P = (x, y) => ({ x, y, z: 0 });
const ents = () => [
  { type: 'TEXT', layer: '0', text: 'İşlem ŞĞÜÇÖ 123', startPoint: P(10, 10), endPoint: P(0, 0), textHeight: 5, rotation: 0, halign: 0, valign: 0 },
  { type: 'MTEXT', layer: '0', text: 'Çok satırlı\\Pİkinci', insertionPoint: P(10, 60), textHeight: 5, rectWidth: 0, attachmentPoint: 1 },
];
function fresh(font = null) {
  const d = new CadDocument();
  if (font) d.textStyles.set('STANDARD', { name: 'Standard', font, bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0, lastHeight: 2.5, generation: 0, shape: false, vertical: false });
  d.addEntities('yazı', ents());
  return d;
}
/** Ekranda çizilen yazı: metin, konum, yükseklik, genişlik ve yazı tipi seçimi */
const look = (d) => d.order.flatMap((i) => d.items.get(i).prims).filter((p) => p.t === 'text').map((p) => [p.str, +p.x.toFixed(4), +p.y.toFixed(4), +p.h.toFixed(4), +(p.wf || 1).toFixed(4), p.sx || '', p.ff || DEFAULT_FONT, !!p.fi]);
const plot = async (d) => (await plotPage(d, { window: [0, 0, 200, 100], paper: 'A4', scale: 1, color: 'mono', border: false })).content;
const text = (s) => Buffer.from(s, 'utf8');
const WAYS = {
  vcad: (d) => { const n = new CadDocument(); n.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'a.vcad'); return n; },
  dxf2018: (d) => openBuf(text(writeDxf2004(d, { version: 'AC1032' })), 'a.dxf'),
  dxf2004: (d) => openBuf(text(writeDxf2004(d)), 'a.dxf'),
  r12: (d) => openBuf(Buffer.from(writeDxf(d), 'latin1'), 'a.dxf'),
  dwg: (d) => { const r = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib, backend: 'js' }); assert.ok(r.check.ok); return openBuf(Buffer.from(r.bytes), 'a.dwg'); },
};

test('stil kaydı olmayan çizim ile yazılan varsayılan yazı tipi aynı ailedir; ad AutoCAD\'in bildiği dosyadır', () => {
  assert.equal(DEFAULT_STYLE_FONT, 'arial.ttf'); assert.equal(fontFor(DEFAULT_STYLE_FONT).family, fontFor('').family);
});
for (const [name, way] of Object.entries(WAYS)) {
  test(`${name}: yeni çizimin yazısı ve baskısı kaydetmeden önceki gibidir`, async () => {
    const a = fresh(), b = way(a), st = b.textStyles.get('STANDARD');
    if (name !== 'vcad') assert.equal(st.font.toLowerCase(), DEFAULT_STYLE_FONT);
    if (name === 'r12') assert.deepEqual(look(b).map((x) => x.slice(5)), look(a).slice(0, look(b).length).map((x) => x.slice(5))); // R12'de MTEXT yok: konum yuvarlanır
    else { assert.deepEqual(look(b), look(a)); assert.equal(await plot(b), await plot(a)); }
    const c = way(b); assert.deepEqual(look(c), look(b), 'ikinci kayıt');
  });
  test(`${name}: stilinde 'txt' yazan dosya tek çizgili kalır`, () => {
    const a = fresh('txt'), b = way(a);
    assert.match(b.textStyles.get('STANDARD').font, /^txt(\.shx)?$/i); assert.ok(look(b).every((x) => x[5] === 'txt'));
  });
}
