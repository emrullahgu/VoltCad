// MATCHPROP (ÖZELLİK EŞLE) — hangi özelliklerin kaynak nesneden hedefe aktarılacağı (AutoCAD "Özellik Ayarları"). DOM yok.
// Varlık alanları libredwg adlarıyla: layer, colorIndex / color (gerçek renk, 24 bit) / _hex, lineType, lineTypeScale,
// lineweight, thickness, TEXT/MTEXT/ATTDEF/ATTRIB textHeight + styleName, DIMENSION ölçü stili alanları,
// HATCH patternName / solidFill / patternType / patternAngle / patternScale / definitionLines, çift tarama ve gradyan alanları,
// polyline constantWidth + flag 128.
// Ü4.7: tarama orijini HPINHERIT'e göre (settings.hpInherit): 0 hedefin orijini korunur (desen çizgileri hedef orijinine
// yeniden kurulur), 1 kaynağın orijini de aktarılır (AutoCAD davranışı).
// Ü3.6: AutoCAD'in bütün grupları (temel + özel); belge docs/features/ozellikler.md.

import { vpLocked } from './layout/vp.js';
import { t } from './i18n.js';
import { isMLeader, nativizeMLeader, layoutMLeader } from './mleader.js';
import { patternFromDefLines, patternToDefLines } from './hatchpat.js';

export const MATCH_PROPS = [
  { key: 'color', label: t('Renk'), short: t('Renk'), group: 'basic' },
  { key: 'layer', label: t('Katman'), short: t('Katman'), group: 'basic' },
  { key: 'linetype', label: t('Çizgi tipi'), short: t('Çizgi tipi'), group: 'basic' },
  { key: 'ltscale', label: t('Çizgi tipi ölçeği'), short: t('Ç.tipi ölçeği'), group: 'basic' },
  { key: 'lineweight', label: t('Çizgi kalınlığı (lineweight)'), short: t('Çizgi kalınlığı'), group: 'basic' },
  { key: 'transparency', label: t('Saydamlık'), short: t('Saydamlık'), group: 'basic' },
  { key: 'thickness', label: t('Kalınlık (thickness — 3B yükseklik)'), short: t('Kalınlık'), group: 'basic' },
  { key: 'plotstyle', label: t('Çizdirme stili'), short: t('Çizdirme stili'), group: 'basic' },
  { key: 'dim', label: t('Ölçü: ölçü stili ve ölçü özellikleri'), short: t('Ölçü'), group: 'special' },
  { key: 'text', label: t('Yazı: yükseklik ve yazı stili'), short: t('Yazı'), group: 'special' },
  { key: 'hatch', label: t('Tarama: desen, ölçek, açı'), short: t('Tarama'), group: 'special' },
  { key: 'polyline', label: t('Polyline: genişlik ve çizgi tipi üretimi'), short: t('Polyline'), group: 'special' },
  { key: 'viewport', label: t('Görünüm penceresi: ölçek, kilit, gölgeleme'), short: t('Görünüm penceresi'), group: 'special' },
  { key: 'table', label: t('Tablo: tablo stili'), short: t('Tablo'), group: 'special' },
  { key: 'material', label: t('Malzeme'), short: t('Malzeme'), group: 'special' },
  { key: 'mleader', label: t('Çoklu kılavuz: stil ve ok boyu'), short: t('Çoklu kılavuz'), group: 'special' },
];

export const defaultMatchSettings = () => Object.fromEntries(MATCH_PROPS.map((p) => [p.key, true]));

/** Kalınlık (thickness, DXF 39) taşıyabilen türler */
export const THICKNESS_TYPES = new Set(['LINE', 'ARC', 'CIRCLE', 'POINT', 'LWPOLYLINE', 'POLYLINE2D', 'SOLID', 'TRACE', 'TEXT', 'ATTDEF', 'ATTRIB']);
const TEXT_TYPES = new Set(['TEXT', 'MTEXT', 'ATTDEF', 'ATTRIB']);
/** VoltCAD ölçü stili alanları (DIMSTYLE karşılığı; DXF'te VOLTCAD* ölçü stillerine yazılır) */
export const DIM_KEYS = ['styleName', '_dimTxt', '_dimAsz', '_dimExo', '_dimExe', '_prec', '_aprec', '_dsep', '_tick', '_lfac', '_suffix', '_dimGap', '_dv'];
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
/** MTEXT → MTEXT: arka plan maskesi (AutoCAD yazı özellikleriyle birlikte taşır) */
const MTEXT_KEYS = ['backgroundFill', 'fillBoxScale', 'backgroundFillColor', 'backgroundFillTransparency'];
const POLY_TYPES = new Set(['LWPOLYLINE', 'POLYLINE2D']);
/** Görünüm penceresi durum bitleri (DXF 90): kilit, ekran gösterimi ayarları */
const VP_LOCK = 16384;

// Türe özgü grupların uygulayıcıları başka birimlerce genişletilir (ölçü, tablo, çoklu kılavuz, pencere …):
//   registerMatchHandler('table', (src, dst) => bool)  → dst yerinde değiştirilir; true: bu nesne çifti için uygulandı ve
//   yerleşik kural atlanır. Dönüş: kaydı silen işlev.
const HANDLERS = new Map();
export function registerMatchHandler(key, fn) {
  if (!MATCH_PROPS.some((p) => p.key === key)) throw new Error('registerMatchHandler: ' + key);
  if (!HANDLERS.has(key)) HANDLERS.set(key, []);
  HANDLERS.get(key).push(fn);
  return () => { const a = HANDLERS.get(key), i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); };
}
const handled = (key, src, dst) => (HANDLERS.get(key) || []).some((fn) => { try { return fn(src, dst) === true; } catch (err) { console.warn('Özellik eşleme', key, err); return false; } });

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

const isMl = (e) => e.type === 'MULTILEADER' || e.type === 'MLEADER';
/** Polyline'ın tek genişliği; parçalar farklıysa null */
function uniformWidth(e) {
  if (e.constantWidth) return e.constantWidth;
  const w = (e.vertices || []).flatMap((v) => [v.startWidth || 0, v.endWidth || 0]);
  if (!w.length) return e.startWidth || 0;
  return w.every((x) => x === w[0]) ? w[0] || e.startWidth || 0 : null;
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
    copyKey(e, src, 'color'); copyKey(e, src, '_hex'); copyKey(e, src, 'colorName');
    changed.push('color');
  }
  if (S('linetype')) { if (ltNorm(e.lineType) !== ltNorm(src.lineType)) e.lineType = src.lineType || ''; changed.push('linetype'); }
  if (S('ltscale')) { put(e, 'lineTypeScale', src.lineTypeScale ?? 1, 1); changed.push('ltscale'); }
  if (S('lineweight')) { copyKey(e, src, 'lineweight'); changed.push('lineweight'); }
  if (S('thickness') && THICKNESS_TYPES.has(src.type) && THICKNESS_TYPES.has(e.type)) { put(e, 'thickness', src.thickness || 0, 0); changed.push('thickness'); }
  if (S('transparency')) { copyKey(e, src, 'transparency'); copyKey(e, src, 'transparencyType'); changed.push('transparency'); }
  if (S('plotstyle') && (src.plotStyleName ?? '') !== (e.plotStyleName ?? '')) { copyKey(e, src, 'plotStyleName'); copyKey(e, src, 'plotStyleHardId'); changed.push('plotstyle'); }
  if (S('material') && (src.materialName ?? '') !== (e.materialName ?? '')) { copyKey(e, src, 'materialName'); copyKey(e, src, 'materialObjectHardId'); changed.push('material'); }
  const special = (key, ok, fn) => { if (S(key) && (handled(key, src, e) || (ok && fn() !== false))) changed.push(key); };
  special('text', TEXT_TYPES.has(src.type) && TEXT_TYPES.has(e.type), () => {
    const s = textObj(src), d = textObj(e);
    if (s.textHeight > 0) d.textHeight = s.textHeight;
    copyKey(d, s, 'styleName');
    if (src.type === 'MTEXT' && e.type === 'MTEXT') for (const k of MTEXT_KEYS) copyKey(e, src, k);
  });
  special('dim', src.type === 'DIMENSION' && e.type === 'DIMENSION', () => { for (const k of DIM_KEYS) copyKey(e, src, k); });
  special('hatch', src.type === 'HATCH' && e.type === 'HATCH', () => { matchHatch(e, src, { inherit: !!settings.hpInherit }); });
  special('polyline', POLY_TYPES.has(src.type) && POLY_TYPES.has(e.type), () => {
    const w = uniformWidth(src);
    if (w != null) { // değişken genişlik aktarılmaz (AutoCAD)
      put(e, 'constantWidth', w, 0);
      if (e.startWidth) e.startWidth = w; if (e.endWidth) e.endWidth = w;
      for (const v of e.vertices || []) { if (v.startWidth != null && v.startWidth !== w) v.startWidth = w; if (v.endWidth != null && v.endWidth !== w) v.endWidth = w; } // 0 da değişir: sivrilen uç kalmaz
    }
    put(e, 'flag', ((e.flag | 0) & ~128) | ((src.flag | 0) & 128), 0);
  });
  special('viewport', src.type === 'VIEWPORT' && e.type === 'VIEWPORT', () => {
    if (src.viewHeight > 0 && src.height > 0 && e.height > 0) put(e, 'viewHeight', (e.height * src.viewHeight) / src.height);
    if (src.statusBitFlags != null) put(e, 'statusBitFlags', ((e.statusBitFlags | 0) & ~VP_LOCK) | (src.statusBitFlags & VP_LOCK));
    if (src.locked !== undefined || e.locked !== undefined) put(e, 'locked', vpLocked(src));
    copyKey(e, src, 'renderMode');
  });
  special('mleader', isMl(src) && isMl(e) && isMLeader(src) && nativizeMLeader(e), () => {
    const st = src._ml?.style || src._mlr?.style;
    if (st) e._ml.style = st;
    for (const k of ['arrowheadSize', 'leaderLineType', 'leaderLineColor', 'leaderLineWeight', 'textFrameEnabled', 'textColor', 'textLeftAttachmentType', 'textRightAttachmentType', 'textFillOn', 'textBackgroundColorOn', 'landingGap', 'doglegEnabled']) copyKey(e, src, k);
    const a = src._mlr?.arrow, m = { ...(e._mlr || {}), ...(src._mlr?.tstyle ? { tstyle: src._mlr.tstyle } : {}) };
    if (a) m.arrow = a; else delete m.arrow;
    if (JSON.stringify(m) !== JSON.stringify(e._mlr || {})) e._mlr = m;
    if (src._ml?.wf) e._ml.wf = src._ml.wf; else delete e._ml.wf;
    if (e._ml.kind !== 'block') layoutMLeader(e); // boşluk ve bağlantı türü yazının yerini değiştirir
  });
  special('table', false, () => false); // yalnız kayıtlı uygulayıcı (tablo grafiği yeniden üretilmeli)
  return { e, changed };
}
