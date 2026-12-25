// Etkin alanın birimi (model / pafta) ve paftadaki ölçümün modeldeki karşılığı. DOM yok. Belge: docs/features/web-goruntuleyici.md
import { layoutPageUnitMm } from './plot/layoutpage.js';
import { docPageSetups } from './plot/pagesetup.js';
import { lenUnitText, areaText, unitsOf, isFeet, formatLength, UNIT_METERS } from './units.js';
import { vpValid, vpOff, vpMap, inVp } from './layout/vp.js';
import { t } from './i18n.js';

const CACHE = new WeakMap(); // kâğıt belgesi → {key, code}

/**
 * Belgenin birimi (INSUNITS kodu): modelde çizim birimi; paftada kâğıt birimi (mm ya da inç) — çizim biriminden bağımsızdır,
 * PLOT ile aynı kural (layoutPageUnitMm: sayfa ayarı, yoksa pafta sınırları ve içerik).
 */
export function spaceUnits(doc) {
  if (!doc?.isPaper) return doc?.units;
  const model = doc._model, L = model?.layouts?.find((x) => x._doc === doc);
  if (!L) return 4;
  // içerik sınırı her nesneyi dolaşır, birim ise imleç kıpırdadıkça sorulur: sonuç, girdileri değişene dek saklanır
  const key = [L.name, model.units, docPageSetups(model).current[L.name]?.units, L.min?.x, L.min?.y, L.max?.x, L.max?.y, doc.items.size, doc.undoStack.length, doc.redoStack.length, L.viewports?.length].join('|');
  let c = CACHE.get(doc);
  if (c?.key !== key) CACHE.set(doc, c = { key, code: layoutPageUnitMm(model, L.name) === 25.4 ? 1 : 4 });
  return c.code;
}

/**
 * Paftada noktaların tümü aynı (açık) pencerenin içindeyse modeldeki karşılığı: {k: model birimi / kâğıt birimi, doc: model}; değilse null.
 * AutoCAD DIST, pencereden model nesnesine yakalanan noktalarda model uzunluğunu verir.
 */
export function viewportSpan(ed, pts) {
  const doc = ed.doc, model = ed.app?.doc;
  if (!doc?.isPaper || !model || !pts?.length) return null;
  const vps = ed.r?.layout?.viewports || [];
  for (let i = vps.length - 1; i >= 0; i--) {
    const v = vps[i];
    if (!vpValid(v) || vpOff(v)) continue;
    const c = v.viewportCenter, d = v.viewDirection, w = v.width / 2 * (1 + 1e-9), h = v.height / 2 * (1 + 1e-9);
    if (!pts.every((p) => Math.abs(p[0] - c.x) <= w && Math.abs(p[1] - c.y) <= h && (!v.clipUid || inVp(doc, v, p[0], p[1])))) continue;
    if (d && Math.hypot(d.x, d.y) > 1e-9 * Math.abs(d.z)) return null; // plan olmayan görünüş: kâğıttaki uzunluk ölçekli değildir
    const k = 1 / vpMap(v).k;
    return Number.isFinite(k) ? { k, doc: model } : null;
  }
  return null;
}

/** Paftada, noktalar tek pencerenin içindeyse sonucun modeldeki karşılığı (kâğıt mm'si gerçek uzunluk sanılmasın); yoksa '' */
export function modelDistText(ed, pts, d) {
  const s = viewportSpan(ed, pts);
  return s ? t('Modelde: {d}', { d: lenUnitText(s.doc, d * s.k) }) : '';
}
/** m² karşılığı "(4 m²)": birim m², fit-inç ya da belirsizse '' */
export function squareMeters(doc, A, d = 4) {
  const u = doc?.units, m = UNIT_METERS[u];
  return !m || u === 6 || doc.isPaper || isFeet(unitsOf(doc)) ? '' : `${formatLength(A * m * m, { lunits: 2, luprec: d })} m²`;
}
export function modelAreaText(ed, pts, A, P) {
  const s = viewportSpan(ed, pts);
  if (!s) return '';
  const a = A * s.k * s.k, m2 = squareMeters(s.doc, a);
  return t('Modelde alan: {A}   çevre: {P}', { A: areaText(s.doc, a) + (m2 ? ` (${m2})` : ''), P: lenUnitText(s.doc, P * s.k) });
}
