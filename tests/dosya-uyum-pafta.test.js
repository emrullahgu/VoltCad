// Dosya uyumu: kaynak yamasında pafta ekleme / silme / adlandırma / sıralama (src/dxf/patchlayouts.js) ve DXF karakter kodlaması
// (src/dxf/codepage.js). Pafta değişince dosya artık baştan yazılmaz: VoltCAD'in modellemediği nesneler kalır.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { fark } from './fixtures/dosya-uyum.mjs';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const openBytes = (b) => quiet(() => openDocument(env, 'k.dxf', b)).doc;
const open = (txt) => openBytes(new TextEncoder().encode(txt));
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const sample = (f) => fs.readFileSync(new URL(`../samples/${f}`, import.meta.url), 'utf8');
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 5, y: 5, z: 0 } });
const yeni = (name, tab = 9) => ({ name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line(1), line(2)], viewports: [] });
const ozet = (d) => d.layouts.map((l) => `${l.name}:${l._doc?.items.size ?? l.entities.length}/${l.viewports.length}`);
const dort = (() => { const d = open(sample('layout_test.dxf')); d.layouts.push(yeni('İKİ', 3), yeni('ÜÇ', 4), yeni('DÖRT', 5)); return save(d); })();

const islem = {
  'yeniden adlandırma': (d) => { d.layouts[1].name = 'YENİ AD'; },
  'ad takası': (d) => { const a = d.layouts[0].name; d.layouts[0].name = d.layouts[1].name; d.layouts[1].name = a; },
  'sona ekleme': (d) => { d.layouts.push(yeni('EK')); },
  'başa ekleme': (d) => { d.layouts.unshift(yeni('EK')); },
  'etkin (ilk) paftayı silme': (d) => { d.layouts.splice(0, 1); },
  'ortadan silme': (d) => { d.layouts.splice(2, 1); },
  'sıra değiştirme': (d) => { d.layouts.reverse(); },
  'hepsi birden': (d) => { d.layouts[0].name = 'X1'; d.layouts.splice(1, 1); d.layouts.push(yeni('X2')); },
  'gizli boş paftanın adı yeni paftaya': (d) => { d.layouts.push(yeni('Layout1')); },
  'gizli boş paftanın adı var olana': (d) => { d.layouts[0].name = 'Layout1'; },
};
for (const [ad, f] of Object.entries(islem)) {
  test(`pafta yaması: ${ad}`, () => {
    const d = open(dort); f(d);
    const kalan = new Set(d.layouts.filter((l) => !/^(EK|X2)$/.test(l.name)).flatMap((l) => (l.entities || []).map((e) => e.handle)));
    const t = save(d);
    assert.equal(PW.lastPatchReport.mode, 'patch', PW.lastPatchReport.reason);
    assert.deepEqual(audit(t, audit(dort)), []);
    const n = open(t);
    assert.deepEqual(ozet(n), ozet(d));
    assert.equal(n.items.size, d.items.size);
    // kaynakta kalan paftaların nesnelerinde fark yok (yalnız silinen paftanınkiler eksik)
    for (const l of fark(dort, t)) { assert.match(l, /: yok$/); assert.ok(!kalan.has(l.split(' ')[1].replace(':', '')), l); }
    assert.equal(save(n), t);
  });
}

const W = 'ŞİĞ°ışğçöÇÖÜ', B1254 = { Ş: 0xDE, İ: 0xDD, Ğ: 0xD0, ı: 0xFD, ş: 0xFE, ğ: 0xF0 };
const kaynak = (ver, cp) => {
  const t = sample('test3d.dxf').replace(/(\$ACADVER\s+1\s+)AC\d+/, `$1${ver}`).replaceAll('KOLON', W).replaceAll('3B TEST', W);
  return cp ? t.replace(/(\$DWGCODEPAGE\s+3\s+)\S+/, `$1${cp}`) : t.replace(/ *9\r?\n\$DWGCODEPAGE\r?\n *3\r?\n.*\r?\n/, '');
};
const b1254 = (t) => Uint8Array.from([...t].map((c) => B1254[c] ?? c.charCodeAt(0)));
const oku = (d) => [[...d.layers.values()].some((l) => l.name === W), [...d.items.values()].filter((i) => i.e.layer === W).length > 0, [...d.items.values()].find((i) => i.e.type === 'TEXT').e.text];

test('R2007+ DXF: metin UTF-8, başlıkta ANSI_1254 (AutoCAD böyle yazar) → Türkçe ad ve yazılar doğru', () => {
  for (const ver of ['AC1021', 'AC1024', 'AC1027', 'AC1032']) for (const cp of ['ANSI_1254', 'ANSI_1252', 'UTF-8', null]) {
    assert.deepEqual(oku(open(kaynak(ver, cp))), [true, true, W], `${ver} ${cp}`);
  }
  // geçersiz UTF-8 (kod sayfasıyla yazan çevirici)
  assert.deepEqual(oku(openBytes(b1254(kaynak('AC1024', 'ANSI_1254')))), [true, true, W]);
});
test('R2004 ve öncesi: kod sayfası; başlıkta yoksa UTF-8 ya da Türkçe', () => {
  for (const ver of ['AC1015', 'AC1018']) {
    assert.deepEqual(oku(openBytes(b1254(kaynak(ver, 'ANSI_1254')))), [true, true, W], ver);
    assert.deepEqual(oku(openBytes(b1254(kaynak(ver, null)))), [true, true, W], ver);
    assert.deepEqual(oku(open(kaynak(ver, null))), [true, true, W], ver);
  }
});
test('UTF-8 DXF: düzenlenen yazı kaydedilip açılınca bozulmaz; kaynak dokunulmadan aynı kalır', () => {
  const t = kaynak('AC1032', 'ANSI_1254'), d = open(t);
  assert.equal(save(d).replace(/\r\n/g, '\n').trim(), t.replace(/\r\n/g, '\n').trim());
  const it = [...d.items.values()].find((i) => i.e.type === 'TEXT');
  d.commit('yazı', [{ id: it.id, before: it.e, after: { ...structuredClone(it.e), text: `${W} 2` } }]);
  const n = open(save(d));
  assert.equal([...n.items.values()].find((i) => i.e.type === 'TEXT').e.text, `${W} 2`);
  assert.ok([...n.layers.values()].some((l) => l.name === W));
});
test('tutamaçsız R12: Türkçe adlı katmanın durumu (kapalı, kilitli, donuk) okunur', () => {
  const t = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2', '0', 'LAYER', '2', 'ŞALT', '70', '4', '62', '-3', '6', 'CONTINUOUS',
    '0', 'LAYER', '2', 'İĞ', '70', '1', '62', '2', '6', 'CONTINUOUS', '0', 'ENDTAB', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'ŞALT', '10', '0', '20', '0', '11', '5', '21', '5', '0', 'ENDSEC', '0', 'EOF'].join('\r\n') + '\r\n';
  const l = openBytes(b1254(t)).layers, a = [...l.values()].find((x) => x.name === 'ŞALT'), b = [...l.values()].find((x) => x.name === 'İĞ');
  assert.deepEqual([a.off, a.locked, b.frozen], [true, true, true]);
});
