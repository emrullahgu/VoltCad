// MTEXT karşı köşe istemi: [Yükseklik / Yasla / Satır aralığı / Döndür / Stil / Genişlik] seçenekleri (MTEXT ve -MTEXT ortak).
import { prompt, kwLabel } from '../prompt.js';
import { distOpts, angOpts } from '../commands/util.js';
import { t } from '../i18n.js';
import { currentTextStyle } from './curstyle.js';

const KW = [
  { key: 'Height', tr: 'Yükseklik', id: 'height' }, { key: 'Justify', tr: 'yAsla', id: 'just' }, { key: 'Line spacing', tr: 'satır aralığI', id: 'line' },
  { key: 'Rotation', tr: 'Döndür', id: 'rot' }, { key: 'Style', tr: 'sTil', id: 'style' }, { key: 'Width', tr: 'Genişlik', id: 'width' },
];
export const ATTACH = Object.freeze({ TL: 1, TC: 2, TR: 3, ML: 4, MC: 5, MR: 6, BL: 7, BC: 8, BR: 9 });
const EXACT = [{ key: 'At least', tr: 'eN az', id: 1 }, { key: 'Exactly', tr: 'Tam', id: 2 }];

/** o: {height, attach, spacing, spacingStyle, rotation (rad), style} — yalnız seçilen alanlar dolar */
export const newMtextOpts = () => ({});
/** Seçeneklerin MTEXT nesnesine yazılan alanları */
export function mtextFields(o) {
  const e = {};
  if (o.attach) e.attachmentPoint = o.attach;
  if (o.spacing > 0) e.lineSpacing = o.spacing;
  if (o.spacingStyle) e.lineSpacingStyle = o.spacingStyle;
  if (o.rotation != null) e.rotation = o.rotation;
  if (o.style) e.styleName = o.style;
  return e;
}
/** İki köşe ve yaslamaya göre ekleme noktası ve genişlik (AutoCAD: yaslama kutunun o köşesine/ortasına oturur) */
export function mtextBox(a, b, attach = 1) {
  const x0 = Math.min(a[0], b[0]), x1 = Math.max(a[0], b[0]), y0 = Math.min(a[1], b[1]), y1 = Math.max(a[1], b[1]), c = (attach - 1) % 3, r = Math.floor((attach - 1) / 3);
  return { x: [x0, (x0 + x1) / 2, x1][c], y: [y1, (y0 + y1) / 2, y0][r], width: x1 - x0 };
}

/**
 * Karşı köşeyi sorar; seçenekler aynı isteme döner. done({x, y, width}). Genişlik seçeneği kutuyu hemen bitirir (0: kaydırma yok).
 */
export function askMtextCorner(ed, tl, title, c1, o, done) {
  const ask = (text, x) => prompt(ed, tl, text, { title, ...x });
  const say = (m) => ed.app.message(m, true);
  const U = (p) => (ed.ucs ? ed.toU(p) : p), W = (p) => (ed.ucs ? ed.toW(p) : p); // kutu UCS eksenlerindedir
  const main = () => ask(t('Karşı köşeyi belirtin'), { keywords: KW, onKeyword: (id) => sub[id](), onPoint: (p) => { const b = mtextBox(U(c1), U(p), o.attach), [x, y] = W([b.x, b.y]); done({ ...b, x, y }); } });
  const sub = {
    height: () => ask(t('Yüksekliği belirtin'), distOpts(ed, tl, { title, positive: true, default: o.height || ed.defaultTextHeight(), onValue: (h) => { o.height = h; main(); } })),
    just: () => ask(t('Yaslamayı girin [TL/TC/TR/ML/MC/MR/BL/BC/BR]'), { inputKind: 'string', defaultText: Object.keys(ATTACH).find((k) => ATTACH[k] === (o.attach || 1)), onEnter: () => { main(); return true; },
      onValue: (v) => { const a = ATTACH[v.toUpperCase()]; if (a) { o.attach = a; main(); } else { say(t('Geçersiz yaslama: {v}', { v })); sub.just(); } return true; } }),
    line: () => ask(t('Satır aralığı türünü girin'), { inputKind: 'keyword', keywords: EXACT, defaultText: kwLabel(EXACT[(o.spacingStyle || 1) - 1]), onEnter: () => { factor(); return true; }, onKeyword: (id) => { o.spacingStyle = id; factor(); } }),
    rot: () => ask(t('Dönme açısını belirtin'), angOpts(ed, tl, { title, default: 0, onValue: (rad) => { o.rotation = rad; main(); } })),
    style: () => ask(t('Yazı stili adını girin'), { inputKind: 'string', spaces: true, defaultText: o.style || currentTextStyle(ed.doc), onEnter: () => { main(); return true; }, onValue: (v) => {
      const s = [...(ed.doc.textStyles?.values?.() || [])].find((x) => String(x?.name).toLocaleLowerCase('tr') === v.toLocaleLowerCase('tr'));
      if (s) o.style = s.name; else if (v.toUpperCase() === 'STANDARD') o.style = 'Standard'; else say(t('Yazı stili yok: {v}', { v }));
      main(); return true;
    } }),
    width: () => ask(t('Genişliği belirtin'), { inputKind: 'distance', points: true, default: 0, onValue: (w) => { if (w < 0) { say(t('Değer negatif olamaz.')); return true; } done({ x: c1[0], y: c1[1], width: w }); return true; },
      onPoint: (p) => done({ x: c1[0], y: c1[1], width: Math.abs(U(p)[0] - U(c1)[0]) }) }),
  };
  // AutoCAD: 1x tek aralık çarpanı; sayı çizim birimi cinsinden satır aralığıdır
  function factor() {
    ask(t('Satır aralığı çarpanını ya da uzaklığını girin'), { inputKind: 'string', defaultText: `${o.spacing || 1}x`, onEnter: () => { main(); return true; }, onValue: (v) => {
      const m = /^(\d*[.,]?\d+)(x?)$/i.exec(v), n = m ? Number(m[1].replace(',', '.')) : 0, f = m?.[2] ? n : n / ((5 / 3) * (o.height || ed.defaultTextHeight()));
      if (!(f >= 0.25 && f <= 4)) { say(t('Satır aralığı 0,25x ile 4x arasında olmalı')); factor(); return true; }
      o.spacing = +f.toFixed(6); main(); return true;
    } });
  }
  main();
}
