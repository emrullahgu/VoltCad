// R6 — Çoklu kılavuz, kılavuz, çoklu çizgi, maske, öznitelik tanımı, tolerans ve 3B katı için palet / QSELECT / LIST alanları. DOM yok.
// Yalnız VoltCAD'in kurduğu (yerel) çoklu kılavuz düzenlenir; ötekiler salt okunurdur (dosyadaki kayıt olduğu gibi yazılır).
// Belge: docs/features/ozellikler.md
import { t, tc } from '../i18n.js';
import { registerEntityProps, defsFor, textPos } from './registry.js';
import { isNativeML, layoutMLeader } from '../mleader.js';
import { cleanMText } from '../geometry.js';
import { ATT_FLAGS, attText, tagError } from '../block/core.js';
import { solidInfo } from '../kernel3d/api.js';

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

// ---- öznitelik tanımı: yazı alanları düz nesnede ya da (DWG) e.text içindedir; ikisi de TEXT alanlarıyla düzenlenir
const onText = (d) => ({ ...d, get: (e, c) => d.get(attText(e), c), set: d.set && ((e, v, c) => d.set(attText(e), v, c)), valid: d.valid && ((v, e, c) => d.valid(v, attText(e), c)),
  opts: d.opts && ((c, e) => d.opts(c, e && attText(e))) });
const flag = (k, label) => ({ key: 'att' + k, cat: 'misc', label, kind: 'bool', get: (e) => ((e.flags || 0) & ATT_FLAGS[k]) !== 0, set: (e, v) => { e.flags = v ? (e.flags || 0) | ATT_FLAGS[k] : (e.flags || 0) & ~ATT_FLAGS[k]; } });
registerEntityProps('ATTDEF', [
  { key: 'tag', cat: 'text', label: t('Etiket'), kind: 'text', get: (e) => e.tag || '', set: (e, v) => { e.tag = String(v).trim().toUpperCase(); }, valid: (v) => !tagError(v) },
  { key: 'prompt', cat: 'text', label: t('İstem'), kind: 'text', get: (e) => e.prompt || '', set: (e, v) => { e.prompt = String(v); } },
  ...defsFor('TEXT').filter((d) => d.cat === 'text').map((d) => onText(d.key === 'contents' ? { ...d, label: t('Varsayılan') } : d)),
  ...textPos((e) => attText(e)),
  flag('invisible', t('Görünmez')), flag('constant', tc('özellik', 'Sabit')), flag('verify', tc('özellik', 'Doğrula')), flag('preset', t('Ön ayarlı')),
]);

// ---- tolerans: dosyadaki kayıt olduğu gibi yazılır, bu yüzden salt okunur
const tolText = (e) => String(e.text ?? '').replace(/\{\\Fgdt;([a-z])\}/gi, '$1').replace(/%%v/gi, ' | ').replace(/\^J|\n/g, ' / ').replace(/(\s*\|\s*)+(?=\/|$)/g, ' ').trim();
const moved = (e, k) => { const p = e.insertionPoint, m = e._xf; if (!p) return null; return m ? [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]][k] : [p.x, p.y][k]; };
registerEntityProps('TOLERANCE', [
  { key: 'contents', cat: 'text', label: t('İçerik'), kind: 'text', get: tolText },
  { key: 'dimstyle', cat: 'misc', label: t('Ölçü stili'), kind: 'text', get: (e) => e.styleName || 'Standard' },
  ...[0, 1].map((k) => ({ key: 'pos' + 'XY'[k], cat: 'geometry', label: `${t('Konum')} ${'XY'[k]}`, kind: 'num', unit: 'L', get: (e, c) => (e.insertionPoint ? c.toU([moved(e, 0), moved(e, 1)])[k] : NaN) })),
]);

// ---- 3B katı (VSOLID): yalnız tek seçimde hesaplanır (ağdan ya da kesin B-rep önbelleğinden)
const infos = new WeakMap();
const info = (e) => { if (!infos.has(e)) { let i = null; try { i = solidInfo(e); } catch { /* ağ okunamadı */ } infos.set(e, i); } return infos.get(e); };
const measure = (key, label, get, unit) => ({ key, cat: 'geometry', label, kind: 'num', single: true, q: false, unit, get: (e) => { const i = info(e); return i ? get(i) : NaN; } });
registerEntityProps('VSOLID', [
  measure('volume', t('Hacim'), (i) => i.volume, 'V'), measure('sarea', t('Yüzey alanı'), (i) => i.area, 'A'),
  ...['X', 'Y', 'Z'].map((k, n) => measure('size' + k, `${t('Boyut')} ${k}`, (i) => i.bbox[n + 3] - i.bbox[n], 'L')),
]);
