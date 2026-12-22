// MATCHPROP (ÖZELLİK EŞLE) — hangi özelliklerin kaynak nesneden hedefe aktarılacağı (AutoCAD "Özellik Ayarları"). DOM yok.
// Varlık alanları libredwg adlarıyla: layer, colorIndex / color (gerçek renk, 24 bit) / _hex, lineType, lineTypeScale,
// lineweight, thickness, TEXT/MTEXT/ATTDEF/ATTRIB textHeight + styleName, DIMENSION ölçü stili alanları,
// HATCH patternName / solidFill / patternType / patternAngle / patternScale / definitionLines, çift tarama ve gradyan alanları.
// Ü4.7: tarama orijini HPINHERIT'e göre (settings.hpInherit): 0 hedefin orijini korunur (desen çizgileri hedef orijinine
// yeniden kurulur), 1 kaynağın orijini de aktarılır (AutoCAD davranışı).

import { t } from './i18n.js';
import { patternFromDefLines, patternToDefLines } from './hatchpat.js';

export const MATCH_PROPS = [
  { key: 'layer', label: t('Katman'), short: t('Katman') },
  { key: 'color', label: t('Renk'), short: t('Renk') },
  { key: 'linetype', label: t('Çizgi tipi'), short: t('Çizgi tipi') },
  { key: 'ltscale', label: t('Çizgi tipi ölçeği'), short: t('Ç.tipi ölçeği') },
  { key: 'lineweight', label: t('Çizgi kalınlığı (lineweight)'), short: t('Çizgi kalınlığı') },
  { key: 'thickness', label: t('Kalınlık (thickness — 3B yükseklik)'), short: t('Kalınlık') },
  { key: 'text', label: t('Yazı: yükseklik ve yazı stili'), short: t('Yazı') },
  { key: 'dim', label: t('Ölçü: ölçü stili ve ölçü özellikleri'), short: t('Ölçü') },
  { key: 'hatch', label: t('Tarama: desen, ölçek, açı'), short: t('Tarama') },
];

export const defaultMatchSettings = () => Object.fromEntries(MATCH_PROPS.map((p) => [p.key, true]));

/** Kalınlık (thickness, DXF 39) taşıyabilen türler */
export const THICKNESS_TYPES = new Set(['LINE', 'ARC', 'CIRCLE', 'POINT', 'LWPOLYLINE', 'POLYLINE2D', 'SOLID', 'TRACE', 'TEXT', 'ATTDEF', 'ATTRIB']);
const TEXT_TYPES = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB']);
/** VoltCAD ölçü stili alanları (DIMSTYLE karşılığı; DXF'te VOLTCAD* ölçü stillerine yazılır) */
export const DIM_KEYS = ['styleName', '_dimTxt', '_dimAsz', '_dimExo', '_dimExe', '_prec', '_aprec', '_dsep', '_tick', '_lfac', '_suffix'];
const HATCH_KEYS = ['patternName', 'solidFill', 'patternType', 'patternAngle', 'patternScale', 'patternDouble', 'definitionLines', 'numberOfDefinitionLines',
  'gradientFlag', 'gradientName', 'gradientRotation', 'gradientDefinition', 'colorTint', 'gradientColorFlag', 'numberOfColors', 'gradientColors'];
const sameXY = (a, b) => (!a && !b) || (!!a && !!b && Math.abs(a.x - b.x) < 1e-12 && Math.abs(a.y - b.y) < 1e-12);

/**
 * Tarama özelliklerini aktarır (e yerinde değişir). inherit: kaynağın desen orijini de alınır (HPINHERIT = 1);
 * aksi hâlde hedefin orijini korunur ve kaynağın desen çizgileri hedef orijinine göre yeniden kurulur.
 */
export function matchHatch(e, src, { inherit = false } = {}) {
  const keepOrigin = e._hatchOrigin ? { ...e._hatchOrigin } : null;
  for (const k of HATCH_KEYS) copyKey(e, src, k);
  if (inherit) { copyKey(e, src, '_hatchOrigin'); return e; }
  if (keepOrigin) e._hatchOrigin = keepOrigin; else delete e._hatchOrigin;
  if (src.definitionLines?.length && !sameXY(src._hatchOrigin, keepOrigin)) {
    const scale = +src.patternScale > 0 ? +src.patternScale : 1, angle = +src.patternAngle || 0;
    const unit = patternFromDefLines(src.definitionLines, { name: src.patternName || 'DESEN', scale, angle, origin: src._hatchOrigin || null });
    e.definitionLines = patternToDefLines(unit, { scale, angle, origin: keepOrigin });
    e.numberOfDefinitionLines = e.definitionLines.length;
  }
  return e;
}

const textObj = (e) => ((e.type === 'ATTDEF' || e.type === 'ATTRIB') && e.text && typeof e.text === 'object' ? e.text : e);
const copyKey = (dst, src, k) => { if (src[k] === undefined) delete dst[k]; else dst[k] = structuredClone(src[k]); };
/** Varsayılanı (def) yazılmamış alanla eşdeğer sayarak yalnız gerçekten farklıysa yazar — boş geri alma adımı oluşmaz */
const put = (dst, k, v, def) => { if ((dst[k] ?? def) !== v) dst[k] = v; };
/** Çizgi tipi adı karşılaştırması: tanımsız / '' / BYLAYER aynı (katmandan) */
const ltNorm = (s) => { const u = String(s || '').toUpperCase(); return u === 'BYLAYER' ? '' : u; };

/** Ayarlar kısa metni (istem satırı için) */
export function settingsSummary(settings) {
  const on = MATCH_PROPS.filter((p) => settings[p.key]).map((p) => p.short);
  return on.length ? on.join(', ') : t('hiçbiri');
}

/**
 * Kaynak özelliklerini hedefe uygular (hedefin kopyası döner; girdiler değişmez).
 * @returns {{e: object, changed: string[]}} changed: uygulanan ayar anahtarları
 */
export function matchProps(src, dst, settings = defaultMatchSettings()) {
  const e = structuredClone(dst);
  const changed = [];
  const S = (k) => settings[k] !== false;
  if (S('layer') && src.layer != null) { e.layer = src.layer; changed.push('layer'); }
  if (S('color')) {
    put(e, 'colorIndex', src.colorIndex ?? 256, 256);
    copyKey(e, src, 'color'); copyKey(e, src, '_hex');
    changed.push('color');
  }
  if (S('linetype')) { if (ltNorm(e.lineType) !== ltNorm(src.lineType)) e.lineType = src.lineType || ''; changed.push('linetype'); }
  if (S('ltscale')) { put(e, 'lineTypeScale', src.lineTypeScale ?? 1, 1); changed.push('ltscale'); }
  if (S('lineweight')) { copyKey(e, src, 'lineweight'); changed.push('lineweight'); }
  if (S('thickness') && THICKNESS_TYPES.has(src.type) && THICKNESS_TYPES.has(e.type)) { put(e, 'thickness', src.thickness || 0, 0); changed.push('thickness'); }
  if (S('text') && TEXT_TYPES.has(src.type) && TEXT_TYPES.has(e.type)) {
    const s = textObj(src), t = textObj(e);
    if (s.textHeight > 0) t.textHeight = s.textHeight;
    copyKey(t, s, 'styleName');
    changed.push('text');
  }
  if (S('dim') && src.type === 'DIMENSION' && e.type === 'DIMENSION') {
    for (const k of DIM_KEYS) copyKey(e, src, k);
    changed.push('dim');
  }
  if (S('hatch') && src.type === 'HATCH' && e.type === 'HATCH') {
    matchHatch(e, src, { inherit: !!settings.hpInherit });
    changed.push('hatch');
  }
  return { e, changed };
}
