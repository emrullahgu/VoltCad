// Ü1.10 — Çizim/düzenleme komutlarının hatırlanan değerleri (AutoCAD sistem değişkenleri).
// Saklama yeri AutoCAD ile aynıdır:
//   çizim (drawing)   FILLETRAD, CHAMFERA…D, PLINEWID, FILLMODE, QTEXTMODE, PDMODE, PDSIZE, MIRRTEXT, PELLIPSE, SPLINESEGS, SPLINETYPE
//                     → doc.header; .vcad ile (docExt.actrec) ve DXF başlığıyla saklanır
//                     LUNITS, LUPREC, AUNITS, AUPREC, ANGBASE, ANGDIR aynı biçimde (bkz. src/units.js)
//   kullanıcı (registry) OFFSETGAPTYPE, TRIMMODE, TRIMEXTENDMODE, EDGEMODE, PROJMODE, ARRAYTYPE, ARRAYASSOCIATIVITY, PEDITACCEPT
//   oturum (session)  OFFSETDIST, CIRCLERAD, POLYSIDES, CHAMMODE, COPYMODE, SPLMETHOD, SPLKNOTS, SPLDEGREE, AREA, PERIMETER, DISTANCE, LASTANGLE
import { SYSVARS, docOf, toNumber, normalizeTyped } from './sysvars.js';
import { t, numLocale } from './i18n.js';
import { UNIT_DEFAULTS } from './units.js';

export const cmdCtx = (ed) => ({ editor: ed, app: ed.app, doc: ed.doc });
/** Komutun gördüğü değişken değeri (düzenleyicinin belgesi/uygulaması) */
export const gv = (ed, n) => SYSVARS.get(n, cmdCtx(ed));
/** Yeni polyline'ın çizgi tipi üretimi bayrağı (PLINEGEN → DXF 70: 128) */
export const plineGen = (ed) => (gv(ed, 'PLINEGEN') ? 128 : 0);
export const sv = (ed, n, v) => SYSVARS.set(n, v, { ctx: cmdCtx(ed), source: 'command' });

/** ÖTELE oturum ayarları: Noktadan geçen, Sil, Katman; gapType → OFFSETGAPTYPE (kullanıcı) */
export const offsetSettings = {
  through: false, erase: false, layer: 'source',
  get gapType() { return SYSVARS.get('OFFSETGAPTYPE'); },
  set gapType(v) { SYSVARS.set('OFFSETGAPTYPE', v, { source: 'command' }); },
};
/** KIRP / UZAT ayarları: kenar uzantısı → EDGEMODE, hızlı/standart kip → TRIMEXTENDMODE (kullanıcı) */
export const trimSettings = {
  get edgeExtend() { return SYSVARS.get('EDGEMODE') === 1; },
  set edgeExtend(v) { SYSVARS.set('EDGEMODE', v ? 1 : 0, { source: 'command' }); },
  get quick() { return SYSVARS.get('TRIMEXTENDMODE') !== 0; },
  set quick(v) { SYSVARS.set('TRIMEXTENDMODE', v ? 1 : 0, { source: 'command' }); },
};

const redraw = (c) => { try { c?.app?.renderer?.request?.(); } catch { /* yok say */ } };
/** Çizim başlığında saklanan değişken (DXF başlığı: $AD) */
const hdrVar = (name, type, def, desc, { check = null, onSet = null } = {}) => SYSVARS.define(name, {
  type, scope: 'drawing', default: def, init: def, dxf: true, desc,
  get: (c) => { const h = docOf(c)?.header; if (!h) return undefined; const v = Number(h[name] ?? def); return Number.isFinite(v) ? v : def; },
  set: (v, c, _e, source) => {
    const d = docOf(c); if (!d) return;
    const h = d.header ||= {}, was = Number(h[name] ?? def);
    h[name] = v;
    if (was !== v && source !== 'load') (d._model || d).dirty = true; // çizimle saklanır: kapatırken kaydetme sorulur (AutoCAD DBMOD)
    onSet?.(c);
  },
  normalize: (v) => { const n = normalizeTyped({ name, type }, v); if (check) check(n); return n; },
});
const nonNeg = (name) => (n) => { if (n < 0) throw new Error(t('{name}: en az {min} olmalı', { name, min: 0 })); };
/** app alanında tutulan oturum değişkeni */
const appVar = (name, field, type, def, desc, extra = {}) => SYSVARS.define(name, {
  type, scope: 'session', default: def, init: def, desc, ...extra,
  get: (c) => (c.app ? c.app[field] ?? def : undefined),
  set: (v, c) => { if (c.app) c.app[field] = v; },
});

// ---- çizim
hdrVar('FILLETRAD', 'real', 0, t('Yuvarlatma yarıçapı (FILLET)'), { check: nonNeg('FILLETRAD') });
hdrVar('CHAMFERA', 'real', 0, t('Birinci pah mesafesi (CHAMFER, CHAMMODE 0)'), { check: nonNeg('CHAMFERA') });
hdrVar('CHAMFERB', 'real', 0, t('İkinci pah mesafesi (CHAMFER, CHAMMODE 0)'), { check: nonNeg('CHAMFERB') });
hdrVar('CHAMFERC', 'real', 0, t('Pah uzunluğu (CHAMFER, CHAMMODE 1)'), { check: nonNeg('CHAMFERC') });
hdrVar('CHAMFERD', 'real', 0, t('Pah açısı, derece (CHAMFER, CHAMMODE 1)'));
hdrVar('PLINEWID', 'real', 0, t('Varsayılan polyline genişliği'), { check: nonNeg('PLINEWID') });
hdrVar('PLINEGEN', 'int', 0, t('Yeni polyline’larda çizgi tipi üretimi (0 her köşede baştan, 1 boydan boya)'), { check: (n) => { if (n !== 0 && n !== 1) throw new Error(t('{name}: geçerli değerler {values}', { name: 'PLINEGEN', values: '0, 1' })); } });
const flag = (name) => (n) => { if (n !== 0 && n !== 1) throw new Error(t('{name}: geçerli değerler {values}', { name, values: '0, 1' })); };
hdrVar('FILLMODE', 'int', 1, t('Tarama, dolu alan ve geniş polyline dolgusu (0 gösterilmez ve çizdirilmez, 1 gösterilir)'), { onSet: redraw, check: flag('FILLMODE') });
hdrVar('QTEXTMODE', 'int', 0, t('Hızlı yazı (1: yazı yerine çerçevesi gösterilir ve çizdirilir)'), { onSet: redraw, check: flag('QTEXTMODE') });
hdrVar('PDMODE', 'int', 0, t('Nokta nesnesi görünümü (0 nokta, 1 yok, 2 +, 3 ×, 4 çizgi; +32 daire, +64 kare)'), {
  onSet: redraw, check: (n) => { if (!((n & 31) <= 4 && n >= 0 && n <= 100)) throw new Error(t('PDMODE: 0–4, 32–36, 64–68 ya da 96–100 olmalı')); },
});
hdrVar('PDSIZE', 'real', 0, t('Nokta nesnesi boyu (0: ekranın %5’i, artı: çizim birimi, eksi: ekran yüzdesi)'), { onSet: redraw });
hdrVar('MIRRTEXT', 'int', 0, t('AYNALA’da yazı (0: okunur kalır, 1: yazı da aynalanır)'), { check: (n) => { if (n !== 0 && n !== 1) throw new Error(t('{name}: geçerli değerler {values}', { name: 'MIRRTEXT', values: '0, 1' })); } });
hdrVar('PELLIPSE', 'int', 0, t('ELİPS türü (0 gerçek elips, 1 polyline)'), { check: (n) => { if (n !== 0 && n !== 1) throw new Error(t('{name}: geçerli değerler {values}', { name: 'PELLIPSE', values: '0, 1' })); } });
hdrVar('SPLINETYPE', 'int', 6, t('PEDIT Spline türü (5 ikinci derece, 6 üçüncü derece B-spline)'), { check: (n) => { if (n !== 5 && n !== 6) throw new Error(t('{name}: geçerli değerler {values}', { name: 'SPLINETYPE', values: '5, 6' })); } });
hdrVar('SPLINESEGS', 'int', 8, t('PEDIT Spline: kontrol parçası başına doğru parçası sayısı'), { check: (n) => { if (!(n >= 1 && n <= 200)) throw new Error(t('SPLINESEGS 1–200 arası olmalı')); } });
/** ATTMODE bütün alanlardaki (model + açılmış paftalar) öznitelik görünümünü değiştirir */
const redrawAtts = (c) => { const d = docOf(c), m = d?._model || d; for (const x of new Set([m, ...(m?.layouts || []).map((L) => L._doc)])) x?.rebuildAll?.(); redraw(c); };
hdrVar('ATTMODE', 'int', 1, t('Öznitelik görünümü (0 hepsi gizli, 1 normal, 2 hepsi görünür; ATTDISP)'), { onSet: redrawAtts, check: (n) => { if (![0, 1, 2].includes(n)) throw new Error(t('{name}: geçerli değerler {values}', { name: 'ATTMODE', values: '0, 1, 2' })); } });

// ---- birimler (UNITS; biçimleme ve girdi: src/units.js)
const unitSet = (c) => { try { c?.app?.onUnitsChange?.(); } catch { /* arayüz yok */ } redraw(c); };
const unitVar = (name, values, desc) => (hdrVar(name, 'int', UNIT_DEFAULTS[name], desc, {
  onSet: unitSet,
  check: (n) => { if (!values.includes(n)) throw new Error(t('{name}: geçerli değerler {values}', { name, values: values.join(', ') })); },
}).marksDirty = true);
const P8 = [0, 1, 2, 3, 4, 5, 6, 7, 8];
unitVar('LUNITS', [1, 2, 3, 4, 5], t('Uzunluk birimi biçimi (1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli)'));
unitVar('LUPREC', P8, t('Uzunluk duyarlığı (ondalık hane; mimari ve kesirlide payda 2 üzeri değer)'));
unitVar('AUNITS', [0, 1, 2, 3, 4], t('Açı birimi (0 ondalık derece, 1 derece/dakika/saniye, 2 grad, 3 radyan, 4 kerteriz)'));
unitVar('AUPREC', P8, t('Açı duyarlığı (ondalık hane)'));
unitVar('ANGDIR', [0, 1], t('Artı açı yönü (0 saat yönünün tersi, 1 saat yönü)'));
{ // saklanan ve LISP'e dönen değer radyandır; yazılan metin derecedir (AutoCAD). DXF'te grup 50, derece
  const e = hdrVar('ANGBASE', 'real', 0, t('0 açısının yönü, geçerli UCS’ye göre (derece)'), { onSet: unitSet });
  const num = e.normalize;
  e.normalize = (v) => (typeof v === 'string' ? (num(v) * Math.PI) / 180 : num(v));
  e.format = (v) => (+((v * 180) / Math.PI).toFixed(8)).toLocaleString(numLocale(), { maximumFractionDigits: 8, useGrouping: false });
  e.marksDirty = true;
  e.dxfPair = (v) => [50, String(+((v * 180) / Math.PI).toFixed(12))];
  e.fromDxf = (v) => (v * Math.PI) / 180;
}

/** Yukarıdaki değişkenlerin adları: DXF/DWG başlığından geri okunur (src/parsecore.js) */
export const DRAWING_HEADER_VARS = Object.values(SYSVARS.entries).filter((e) => e.dxf && !e.builtin && e.scope === 'drawing').map((e) => e.name);

/** BASE: çizimin taban noktası; çizim başka çizime blok / dış başvuru olarak eklenirken ekleme noktasına oturan nokta */
SYSVARS.define('INSBASE', {
  type: 'point', scope: 'drawing', default: [0, 0, 0], init: [0, 0, 0], dxf: true, desc: t('Çizimin ekleme taban noktası (BASE)'),
  get: (c) => { const h = docOf(c)?.header; if (!h) return undefined; const p = h.INSBASE; return p && Number.isFinite(+p.x) ? [+p.x, +p.y || 0, +p.z || 0] : [0, 0, 0]; },
  set: (v, c) => { const d = docOf(c); if (d) (d.header ||= {}).INSBASE = { x: v[0], y: v[1], z: v[2] || 0 }; },
});

// ---- kullanıcı
const reg = (name, def, values, desc) => SYSVARS.define(name, { type: 'int', scope: 'registry', init: def, values, desc });
reg('OFFSETGAPTYPE', 0, [0, 1, 2], t('ÖTELE’de polyline köşe boşlukları (0 uzat, 1 yay, 2 pah)'));
reg('TRIMMODE', 1, [0, 1], t('YUVARLA ve PAH seçilen kenarları kırpar (1) ya da kırpmaz (0)'));
reg('TRIMEXTENDMODE', 1, [0, 1], t('KIRP ve UZAT kipi (0 standart, 1 hızlı: tüm nesneler kenardır)'));
reg('EDGEMODE', 0, [0, 1], t('KIRP ve UZAT’ta kenarların sanal uzantısı (0 kullanılmaz, 1 kullanılır)'));
reg('PROJMODE', 1, [0, 1, 2], t('KIRP ve UZAT izdüşümü (0 yok, 1 UCS, 2 görünüm); 2B çizimde etkisizdir'));
reg('ARRAYTYPE', 0, [0, 1, 2], t('Varsayılan dizi türü (0 dikdörtgen, 1 yol, 2 polar)'));
reg('ARRAYASSOCIATIVITY', 1, [0, 1], t('Yeni diziler ilişkili (1) ya da ayrı nesneler (0)'));
reg('ATTREQ', 1, [0, 1], t('Blok eklenirken öznitelik değerleri sorulur (1) ya da varsayılanlar kullanılır (0)'));
reg('ATTDIA', 1, [0, 1], t('Öznitelik değerleri pencerede (1) ya da komut satırında (0) sorulur'));
reg('PEDITACCEPT', 0, [0, 1], t('PEDIT polyline olmayan nesneyi sormadan dönüştürür (1)'));

// ---- oturum
SYSVARS.define('OFFSETDIST', {
  type: 'real', scope: 'session', default: -1, init: -1, desc: t('Öteleme mesafesi (eksi: Noktadan geçen)'),
  get: (c) => (c.app ? (offsetSettings.through || !(c.app.offsetDist > 0) ? -1 : c.app.offsetDist) : undefined),
  set: (v, c) => { if (!c.app) return; if (v > 0) { c.app.offsetDist = v; offsetSettings.through = false; } else offsetSettings.through = true; },
});
appVar('CIRCLERAD', 'circleR', 'real', 0, t('Son daire yarıçapı (0: varsayılan yok)'), { min: 0 });
appVar('POLYSIDES', 'polySides', 'int', 4, t('Çokgen varsayılan kenar sayısı (3–1024)'), { min: 3, max: 1024 });
appVar('CHAMMODE', 'chamMode', 'int', 0, t('PAH yöntemi (0 iki mesafe, 1 uzunluk ve açı)'), { values: [0, 1] });
appVar('SPLMETHOD', 'splMethod', 'int', 0, t('SPLINE yöntemi (0 uydurma noktaları, 1 kontrol noktaları)'), { values: [0, 1] });
appVar('SPLKNOTS', 'splKnots', 'int', 0, t('SPLINE düğüm aralığı (0 kiriş, 1 merkezcil, 2 eşit)'), { values: [0, 1, 2] });
appVar('SPLDEGREE', 'splDegree', 'int', 3, t('SPLINE derecesi (kontrol noktaları, 1–5)'), { min: 1, max: 5 });
SYSVARS.define('COPYMODE', {
  type: 'int', scope: 'session', default: 0, init: 0, values: [0, 1], desc: t('KOPYALA kipi (0 çoklu, 1 tek)'),
  get: (c) => (c.app ? (c.app.copyMode === 'single' ? 1 : 0) : undefined),
  set: (v, c) => { if (c.app) c.app.copyMode = v ? 'single' : 'multiple'; },
});
const last = (name, field, desc) => SYSVARS.define(name, { type: 'real', readOnly: true, desc, get: (c) => c.app?.[field] ?? 0 });
last('AREA', 'lastArea', t('Son ölçülen alan (AREA, LIST)'));
last('PERIMETER', 'lastPerimeter', t('Son ölçülen çevre (AREA, LIST)'));
last('DISTANCE', 'lastDistance', t('Son ölçülen mesafe (DIST)'));

export { toNumber };
