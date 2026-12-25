// RESIMCIZGI / IMAGEVECTORIZE (r6): seçili taranmış resim ya da PDF altlığından çizgi çıkarır. Mantık: src/raster/vectorize.js
import { registerCommand, registerAction, registerMenuItem, getHost } from '../ext-api.js';
import { isRaster, clipOn, clipInverted, clipPixels, pixelToWorld } from '../raster/image.js';
import { isPdfUnderlay, underKey } from '../raster/pdfunder.js';
import { renderPart, fitK } from '../raster/pdfrender.js';
import { canvasPixels } from '../raster/store.js';
import { rasterState } from '../raster/state.js';
import { vectorize } from '../raster/vectorize.js';
import { readField } from './fieldnum.js';
import { t, tn } from '../i18n.js';

const MAX_LINES = 50000;
const inRing = (r, x, y) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
/** Resim çizgileri → nesneler. k, ky: çözümlenen görüntü pikseli / resim pikseli (dosya kayıttaki piksel boyutundan farklı olabilir; çizimde kutuya esnetilir) */
export function linesToEntities(e, lines, k, props = {}, ky = k) {
  return lines.map((p) => {
    const w = p.map(([x, y]) => pixelToWorld(e, (x + 0.5) / k - 0.5, (y + 0.5) / ky - 0.5));
    if (w.length === 2) return { type: 'LINE', ...props, startPoint: { x: w[0][0], y: w[0][1], z: 0 }, endPoint: { x: w[1][0], y: w[1][1], z: 0 } };
    const a = p[0], z = p[p.length - 1], shut = p.length > 3 && Math.hypot(a[0] - z[0], a[1] - z[1]) < 1e-6;
    return { type: 'LWPOLYLINE', ...props, flag: shut ? 1 : 0, vertices: (shut ? w.slice(0, -1) : w).map(([x, y]) => ({ x, y, bulge: 0 })) };
  });
}
/** Kırpılmış resimde yalnız görünen bölge */
export function clipMask(e, k, ky = k) {
  const r = clipOn(e) ? clipPixels(e) : null, inv = clipInverted(e);
  return r ? (x, y) => inRing(r, (x + 0.5) / k - 0.5, (y + 0.5) / ky - 0.5) !== inv : null;
}
async function pixelsOf(e, blocks) {
  if (e._src) return canvasPixels(e._src);
  const rec = rasterState(blocks).files.get(isPdfUnderlay(e) ? underKey(e) : e._idef?.path);
  if (rec?.st !== 'ok') return null;
  if (!rec.with) return canvasPixels(rec.src);
  const c = await rec.with((pdf) => renderPart(pdf, rec.pdf, fitK(rec.w, rec.h, 300 / 72, 16e6)));
  return { w: c.width, h: c.height, rgba: c.getContext('2d').getImageData(0, 0, c.width, c.height).data };
}
async function run() {
  const H = getHost(), ed = H.editor, doc = ed.doc, m = H.modelDoc || H.doc, { h: el } = H, say = (s, err) => (H.app?.message ? H.app.message(s, err) : H.toast?.(s, err));
  const ids = [...ed.sel].filter((i) => { const e = doc.items.get(i)?.e; return isRaster(e) || (e?.type === 'IMAGE' && e._src); }), id = ids[0], e = doc.items.get(id)?.e;
  if (!e) { say(t('Önce bir resim ya da altlık seçin (çerçevesine tıklayın)'), true); return; }
  if (ids.length > 1) { say(tn('Bir seferde yalnız bir altlık seçin ({n} seçili)', ids.length), true); return; }
  const o = await H.openDlg((form, resolve, close) => {
    const th = el('input', { value: '', placeholder: t('otomatik') }), tol = el('input', { value: '1' }), min = el('input', { value: '12' });
    form.append(el('h2', {}, t('Resimden çizgi çıkar')),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Koyuluk eşiği (0–255)')), th, el('label', {}, t('Sadeleştirme (piksel)')), tol, el('label', {}, t('En kısa çizgi (piksel)')), min),
      el('p', { class: 'muted' }, t('Koyu çizgilerin orta hattı geçerli katmana çizilir. Yazılar ve dolu alanlar tanınmaz, kısa çizgilere dönüşür; sonucu denetleyin. Vektörel PDF için “PDF altlığını çizgiye çevir” daha doğrudur.')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => {
          const auto = !th.value.trim(), vh = auto ? 0 : readField(th, t('Koyuluk eşiği (0–255)'), say, { min: 0, max: 255 }); if (vh == null) return;
          const vt = readField(tol, t('Sadeleştirme (piksel)'), say, { min: 0 }); if (vt == null) return;
          const vm = readField(min, t('En kısa çizgi (piksel)'), say, { min: 0 }); if (vm == null) return;
          resolve({ threshold: auto ? undefined : vh, tol: vt, minLen: vm }); close();
        } }, t('Tamam'))));
  });
  if (!o) return;
  say(t('Çizgiler çıkarılıyor…'));
  await new Promise((r) => { setTimeout(r, 30); }); // ileti görünsün
  const img = await pixelsOf(e, m.blocks).catch(() => null);
  if (!img) { say(t('Resim dosyası yüklenmemiş; Dış referanslar paletinden (XREF) gösterin'), true); return; }
  const k = img.w / e.imageSize.x, ky = img.h / e.imageSize.y, r = vectorize(img, { ...o, mask: clipMask(e, k, ky) });
  if (doc !== ed.doc || !doc.items.has(id)) return;
  if (!r?.lines.length) { say(t('Çizgi bulunamadı; eşiği değiştirip yeniden deneyin'), true); return; }
  if (r.lines.length > MAX_LINES) { say(t('Çok fazla çizgi çıktı ({n}); resmi kırpın ya da en kısa çizgi değerini büyütün', { n: r.lines.length }), true); return; }
  doc.addEntities(t('Resimden çizgi çıkar'), linesToEntities(e, r.lines, k, ed.newEntityProps?.() || { layer: '0', colorIndex: 256 }, ky));
  say(tn('{n} çizgi çıkarıldı (eşik {th})', r.lines.length, { th: r.threshold }));
}
registerCommand(['RESIMCIZGI', 'IMAGEVECTORIZE'], 'imagevector');
registerAction('imagevector', () => run());
registerMenuItem({ label: t('Resimden çizgi çıkar…'), kbd: 'RESIMCIZGI', run: () => getHost().editor.run('RESIMCIZGI') });
