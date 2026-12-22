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
