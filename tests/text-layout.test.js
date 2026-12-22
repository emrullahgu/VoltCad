// Ü3.7 Yazı: biçimli MTEXT yerleşimi (src/text/mtextlayout.js) ve geometry.js bağlantısı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutMText } from '../src/text/mtextlayout.js';
import { tess, I } from '../src/geometry.js';

const measure = (s, h) => s.length * h * 0.6; // sabit genişlikli sınama ölçüsü
const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

test('yerleşim: karışık yükseklik, renk, alt çizgi, yığın', () => {
  const L = layoutMText({ text: 'ab {\\H2x;\\C1;\\LCD} \\S1/2;', attachmentPoint: 1 }, { measure, baseH: 1 });
  const strs = L.glyphs.map((g) => g.str);
  assert.deepEqual(strs, ['ab', 'CD', '1', '2']);
  const cd = L.glyphs[1];
  assert.equal(cd.h, 2); assert.equal(cd.color, '#ff0000');
  assert.ok(close(cd.x, 3 * 0.6)); // "ab " genişliği
  assert.ok(L.lines.some((l) => l.color === '#ff0000' && l.pts[1] < cd.y)); // alt çizgi tabanın altında
  assert.ok(L.lines.some((l) => l.pts[1] === l.pts[3] && l.color === null)); // kesir çizgisi
  assert.ok(close(L.glyphs[0].y, -2)); // satır en yüksek parçaya göre
});

test('yerleşim: sarma, paragraf hizalama, ekleme noktası, satır aralığı', () => {
  const L = layoutMText({ text: 'aaa bbb ccc\\P\\pxqr;dd', attachmentPoint: 1 }, { measure, baseH: 1, width: 4 });
  assert.deepEqual(L.glyphs.map((g) => g.str), ['aaa', 'bbb', 'ccc', 'dd']);
  assert.ok(close(L.glyphs[1].y, -1 - 1.667));
  assert.ok(close(L.glyphs[3].x, 4 - 1.2)); // sağa hizalı
  const M = layoutMText({ text: '{\\C2;ab}', attachmentPoint: 5 }, { measure, baseH: 1 });
  assert.ok(close(M.glyphs[0].x, -0.6)); // orta: genişliğin yarısı
  assert.ok(close(M.glyphs[0].y, -0.5)); // orta: yüksekliğin yarısı
});

test('yerleşim: sütun sonu ve sütun aralığı', () => {
  const L = layoutMText({ text: 'a\\Nb', columnCount: 2, columnGutter: 1, attachmentPoint: 1 }, { measure, baseH: 1, width: 3 });
  assert.equal(L.glyphs.length, 2);
  assert.ok(close(L.glyphs[1].x, 4)); // 3 genişlik + 1 aralık
  assert.ok(close(L.glyphs[0].y, L.glyphs[1].y));
  assert.ok(close(L.width, 7));
});

test('geometry: biçimli MTEXT renk/kalın taşır; düz MTEXT eski yoldan', () => {
  const out = [];
  tess({ type: 'MTEXT', layer: '0', insertionPoint: { x: 10, y: 0, z: 0 }, textHeight: 2, attachmentPoint: 1, text: '{\\fArial|b1;\\C1;Kalın} düz' }, { m: I, blocks: new Map(), depth: 0, styles: new Map() }, out);
  const txt = out.filter((p) => p.t === 'text');
  assert.equal(txt.length, 2);
  assert.equal(txt[0].str, 'Kalın'); assert.equal(txt[0].color, '#ff0000'); assert.equal(txt[0].fb, true);
  assert.equal(txt[1].str.trim(), 'düz'); assert.equal(txt[1].color, null);
  assert.ok(txt[1].x > txt[0].x);
  const out2 = [];
  tess({ type: 'MTEXT', layer: '0', insertionPoint: { x: 0, y: 0, z: 0 }, textHeight: 2, attachmentPoint: 1, text: 'düz\\Pmetin' }, { m: I, blocks: new Map(), depth: 0, styles: new Map() }, out2);
  assert.deepEqual(out2.filter((p) => p.t === 'text').map((p) => p.str), ['düz', 'metin']);
});

test('satır içi gerçek renk BGR okunur (\\c255; kırmızı)', () => {
  const L = layoutMText({ text: '{\\c255;K}{\\c16711680;M}' }, { measure: (s, h) => s.length * h, baseH: 1 });
  assert.deepEqual(L.glyphs.map((g) => g.color), ['#ff0000', '#0000ff']);
});

test('paragraf hizası sonraki paragraflarda ve sütunlarda sürer', () => {
  const L = layoutMText({ text: '\\pxqc;AAAA\\PBB\\P\\pxqr;CC\\NDD', attachmentPoint: 1 }, { measure: (s) => s.length, baseH: 1, width: 100 });
  assert.deepEqual(L.glyphs.map((g) => [g.str, g.x]), [['AAAA', 48], ['BB', 49], ['CC', 98], ['DD', 100 + 98]]);
});

test('geometry: hizalı (A) ve sığdır (F) yazı iki noktanın arasını doldurur', async () => {
  const { textWidth } = await import('../src/geometry.js');
  const { transformEntity } = await import('../src/document.js');
  const run = (e) => { const out = []; tess({ type: 'TEXT', layer: '0', text: 'DENEME', textHeight: 2.5, rotation: 0, xScale: 1, valign: 0, startPoint: { x: 10, y: 10, z: 0 }, endPoint: { x: 110, y: 10, z: 0 }, ...e }, { m: I, blocks: new Map(), depth: 0, styles: new Map() }, out); return out.find((p) => p.t === 'text'); };
  const f = run({ halign: 5 });
  assert.deepEqual([f.x, f.y, f.h, f.ha], [10, 10, 2.5, 'left']);
  assert.ok(close(textWidth('DENEME', f.h) * f.wf, 100, 1e-6));
  const a = run({ halign: 3, xScale: 0.8 });
  assert.deepEqual([a.x, a.wf], [10, 0.8]);
  assert.ok(a.h > 2.5 && close(textWidth('DENEME', a.h) * a.wf, 100, 1e-6));
  assert.ok(close(run({ halign: 5, endPoint: { x: 10, y: 60, z: 0 }, rotation: Math.PI / 2 }).rot, Math.PI / 2));
  // ikinci nokta yok: başlangıçta, saklanan ölçülerle
  assert.deepEqual([run({ halign: 5, endPoint: { x: 0, y: 0 } }).x, run({ halign: 5, endPoint: { x: 0, y: 0 } }).wf], [10, 1]);
  // aynalama: yazı okunur kalır ve aynı aralığı doldurur
  const e = { type: 'TEXT', text: 'DENEME', textHeight: 2.5, rotation: 0, xScale: 1, halign: 5, valign: 0, startPoint: { x: 10, y: 10, z: 0 }, endPoint: { x: 110, y: 10, z: 0 } };
  transformEntity(e, [-1, 0, 0, 1, 0, 0]);
  const g = run(e);
  assert.ok(close(g.x, -110) && close(Math.cos(g.rot), 1) && close(textWidth('DENEME', g.h) * g.wf, 100, 1e-6));
});
