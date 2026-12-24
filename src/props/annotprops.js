// R6 — Çoklu kılavuz, kılavuz, çoklu çizgi, maske, tolerans ve tablo için palet / QSELECT / LIST alanları. DOM yok.
// Yalnız VoltCAD'in kurduğu (yerel) çoklu kılavuz düzenlenir; ötekiler salt okunurdur (dosyadaki kayıt olduğu gibi yazılır).
// Belge: docs/features/ozellikler.md
import { t } from '../i18n.js';
import { registerEntityProps } from './registry.js';
import { isNativeML, layoutMLeader } from '../mleader.js';
import { cleanMText } from '../geometry.js';

const fin = Number.isFinite;
const num = (v) => (fin(+v) && v !== null && v !== '' ? +v : NaN);
const native = (e) => isNativeML(e);
const isText = (e) => native(e) && e._ml.kind !== 'block';
const pathLen = (v) => { let s = 0; for (let i = 1; i < v.length; i++) s += Math.hypot(v[i].x - v[i - 1].x, v[i].y - v[i - 1].y); return s; };

const ML = [
  { key: 'mlstyle', cat: 'misc', label: t('Çoklu kılavuz stili'), kind: 'text', get: (e) => e._ml?.style || NaN },
  { key: 'mlcount', cat: 'misc', label: t('Kılavuz sayısı'), kind: 'int', get: (e) => (e.leaderSections || []).reduce((n, s) => n + (s.leaderLines?.length || 0), 0) },
  { key: 'contents', cat: 'text', label: t('İçerik'), kind: 'mtext', get: (e) => String(e.textContent ?? '').replace(/\\P/g, '\n'), qget: (e) => cleanMText(e.textContent || ''),
    set: (e, v) => { e.textContent = String(v).replace(/\r?\n/g, '\\P'); layoutMLeader(e); }, valid: (v, e) => isText(e) && String(v).trim() !== '' },
  { key: 'height', cat: 'text', label: t('Yükseklik'), kind: 'num', unit: 'L', get: (e) => num(e.textHeight), set: (e, v) => { e.textHeight = v; layoutMLeader(e); }, valid: (v, e) => isText(e) && v > 0 && fin(v) },
  { key: 'mlarrow', cat: 'dim', label: t('Ok boyu'), kind: 'num', unit: 'L', get: (e) => num(e.arrowheadSize), set: (e, v) => { e.arrowheadSize = v; }, valid: (v, e) => native(e) && v > 0 && fin(v) },
];
// dosyadan gelen çoklu kılavuzda alanlar palette salt okunur görünür
const mlDefs = (e) => ML.map((d) => (!d.set || !e || (d.key === 'mlarrow' ? native(e) : isText(e)) ? d : { ...d, set: undefined, valid: undefined }));
registerEntityProps('MULTILEADER', mlDefs);
registerEntityProps('MLEADER', mlDefs);
registerEntityProps('LEADER', [
  { key: 'dimstyle', cat: 'misc', label: t('Ölçü stili'), kind: 'text', get: (e) => e.styleName || e.dimensionStyle || 'Standard' },
  { key: 'arrow', cat: 'dim', label: t('Ok'), kind: 'bool', get: (e) => !!e.isArrowheadEnabled },
  { key: 'length', cat: 'geometry', label: t('Uzunluk'), kind: 'num', unit: 'L', get: (e) => pathLen(e.vertices || []) },
]);
registerEntityProps('MLINE', [
  { key: 'mlinestyle', cat: 'misc', label: t('Çoklu çizgi stili'), kind: 'text', get: (e) => e._mls?.name || e.styleName || 'STANDARD' },
  { key: 'mlinescale', cat: 'misc', label: t('Ölçek'), kind: 'num', get: (e) => num(e.scale) },
]);
registerEntityProps('WIPEOUT', [
  { key: 'iframe', cat: 'misc', label: t('Çerçeve'), kind: 'bool', get: (e) => e._frame !== false },
]);
