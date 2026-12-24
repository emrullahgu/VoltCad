// r6: büyük resmin küçültülmüş kopyaları (src/raster/mip.js) ve sürükle-bırak süzgeci (src/ext/images.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mipLevel, mipFor } from '../src/raster/mip.js';

test('düzey: kopya ekrandakinden küçük olmaz; küçük resim ve yakın bakış özgün kalır', () => {
  assert.equal(mipLevel(1000, 1000, 0.01), 0); assert.equal(mipLevel(8000, 6000, 1), 0); assert.equal(mipLevel(8000, 6000, 0.51), 0);
  assert.equal(mipLevel(8000, 6000, 0.5), 1); assert.equal(mipLevel(8000, 6000, 0.26), 1); assert.equal(mipLevel(8000, 6000, 0.25), 2); assert.equal(mipLevel(8000, 6000, 1e-9), 6); assert.equal(mipLevel(8000, 6000, 0), 0);
  for (let k = 0.5; k > 0.02; k *= 0.93) assert.ok(1 / 2 ** mipLevel(8000, 6000, k) >= k - 1e-12);
});
test('kopya yarıya yarıya üretilir, saklanır, hazır düzeyden türetilir; tuval yoksa özgün döner', () => {
  const made = [], drew = [], make = (w, h) => { const c = { width: w, height: h, getContext: () => ({ drawImage: (s) => drew.push(s) }) }; made.push(c); return c; };
  const img = {}, a = mipFor(img, 8001, 6000, 0.2, make);
  assert.deepEqual([a.width, a.height], [2001, 1500]); assert.equal(made.length, 2); assert.equal(drew[0], img);
  assert.equal(mipFor(img, 8001, 6000, 0.13, make), a); assert.equal(made.length, 2);
  const b = mipFor(img, 8001, 6000, 0.1, make); assert.equal(made.length, 3); assert.equal(drew[2], a); assert.equal(b.width, 1001);
  assert.equal(mipFor({}, 8000, 6000, 0.1, () => ({ getContext: () => null })) instanceof Object, true);
  const o = {}; assert.equal(mipFor(o, 8000, 6000, 0.1, () => null), o); assert.equal(mipFor(o, 8000, 6000, 0.9, make), o);
});
test('bırakılan resim ekleme penceresine gider: yolu biliniyorsa başvuru, bilinmiyorsa yalnız gömme; başka dosya eski yoldan', async () => {
  const { setHost } = await import('../src/ext-api.js'), I = await import('../src/ext/images.js'), { CadDocument } = await import('../src/document.js');
  const png = new Uint8Array(33); png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 40, 0, 0, 0, 20, 8, 2]);
  const el = (t, a, ...k) => ({ t, value: a?.value ?? k.find((o) => o?.t === 'option')?.value, disabled: !!a?.disabled, kids: k, append(...x) { this.kids.push(...x); } });
  let form, ran = [], embedded = [];
  const h = { doc: new CadDocument(), h: el, app: { attachImage: async (n) => { embedded.push(n); }, message() {} }, editor: { run: (c) => ran.push(c) },
    openDlg: (f) => new Promise((res) => { form = el('form'); f(form, res, () => {}); const all = (n) => [n, ...(n?.kids || []).flatMap(all)]; form.keep = all(form).find((n) => n?.t === 'select' && n.kids[0].value === 'ref'); res({ embed: form.keep.value === 'embed', type: 'full' }); }) };
  const file = (name, size = 33) => ({ name, size, arrayBuffer: async () => png.slice().buffer }), w0 = globalThis.window;
  const desktop = { call: async () => [], dropPath: () => 'C:\\plan\\kat.png' };
  try {
    globalThis.window = { desktop }; globalThis.desktop = desktop; setHost(h);
    assert.equal(typeof h.app.dropImage, 'function');
    assert.equal(I.dropImage(file('a.dwg')), null); assert.equal(I.dropImage(file('a.png', 1e9)), null);
    await I.dropImage(file('KAT.PNG')); assert.deepEqual(ran, ['imagerefplace']); assert.equal(form.keep.kids[0].disabled, false);
    desktop.dropPath = () => null;
    await I.dropImage(file('kat.png')); assert.equal(form.keep.kids[0].disabled, true); assert.deepEqual(embedded, ['kat.png']);
  } finally { globalThis.window = w0; delete globalThis.desktop; }
});
