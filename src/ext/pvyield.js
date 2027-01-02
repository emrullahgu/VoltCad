// GES yıllık verim motoru, kayıp zinciri ve öz tüketim (Dalga 3, pvyield). Saf mantık: src/pv/yield.js, celltemp.js, dcmodel.js,
// inverter.js, selfuse.js, yieldreport.js. Belge: docs/features/pvyield.md
//   GESVERIM, GESVERİM, FVVERIM, PVYIELD, YILLIKVERIM     verim penceresi: sistem (STRING tasarımı ya da kWp/kW), iklim verisi
//                                                         (IKLIMVERISI), düzlem, modeller, kayıplar, öz tüketim; PDF / XLSX / CSV
//                                                         Arazili yerleşimde masa masa gölge ve yönelim: src/pv/terrainshade.js,
//                                                         terrainyield.js (docs/features/pvterrain.md)
//   OZTUKETIM, ÖZTÜKETİM, PVSELF                          aynı pencere (öz tüketim bölümü)
// Kalıcılık: extData('pvyield') → .vcad (ayarlar, yük profili Wh tamsayı, son sonuç özeti). DXF'e bir şey yazılmaz.
// ext-api: registerPvYieldProvider ile son sonuç (ya da ctx.run ile yeni hesap) diğer birimlere verilir.
import { boxMax } from '../ui/numinput.js';
import {
  registerCommand, registerAction, registerMenuItem, registerReportSection, registerPvYieldProvider, getWeather, extData, extPart, isExtStart, isExtFresh, getHost, registerInit, onActiveDoc, registerDocState,
} from '../ext-api.js';
import { registerExtBlank, extUnused } from '../extblank.js';
import { runYield, YIELD_DEFAULTS, PVWATTS_LOSSES, combinedLossPct, waterfallGroups, yieldIncomplete, normalizeSystem } from '../pv/yield.js';
import { normalizeDesign } from '../pv/strings.js';
import { TEMP_MODELS, PVSYST_PRESETS, SAPM_PRESETS } from '../pv/celltemp.js';
import { panDiodeHints } from '../pv/dcmodel.js';
import { ondExtras } from '../pv/inverter.js';
import { parseLoadCsv, alignLoad, selfConsumption, profileFromShape, SAMPLE_PROFILES, packLoad, unpackLoad } from '../pv/selfuse.js';
import { labelTimes } from '../pv/weather.js';
import { solarPositions } from '../pv/transpose.js';
import { buildShade } from '../pv/terrainshade.js';
import { stringComps, makeTerrainOptics } from '../pv/terrainyield.js';
import { yieldReportModel, yieldReportPdf, yieldXlsxSheets, hourlyCsv, terrainTexts, terrainDetail, carrierText, flatText, fmtTR as f, fmtOut, MONTHS_TR } from '../pv/yieldreport.js';
import { writeXlsx, XLSX_MIME } from '../xlsx.js';
import { registerPack } from '../rules.js';
import { pvStore } from './pvstrings.js';
import { pvwStore } from './pvweather.js';
import { elecResult } from './pvelec.js';
import { pvlStore, computeLayout, layoutGap, layoutKey, drawnModules, designDiffs, outputDiff } from './pvlayout.js';
import { hashStr } from '../light/scenes.js';
import { reportFinding, reportUnchecked, sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, N_, parseNum } from '../i18n.js';
import { pctOut, todayIso, nameOut, dateTimeOut } from '../i18nout.js';
import { alanDenetimi } from '../karar.js';

const KEY = 'pvyield';
const VERSION = 1;
let fallback = null;
let last = null; // {res, self, load, at, inputs}
registerDocState({ key: 'pvyield', save: () => last, restore: (doc, st) => { last = st || null; } }); // Ü5.9
registerInit(() => onActiveDoc((k, info) => { if (k === 'load' && !info?.switch) last = null; })); // dosya aynı sekmede yeniden açıldı: kaydedilmemiş oturumun sonucu kalmasın

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : parseNum(String(v)); return Number.isFinite(n) ? n : null; };

/** Varsayılan ayar */
export function defaultCfg() {
  return {
    v: VERSION,
    source: 'design', designId: null, simple: { Pdc_kWp: 100, Pac_kW: 90, gammaPmp_pct: -0.37, etaNom_pct: 96 },
    weatherId: null, planeFrom: 'weather', layoutId: null,
    plane: { ...YIELD_DEFAULTS.plane },
    temp: { model: 'faiman', u0: 25, u1: 6.84, uc: 29, uv: 0, preset: 'open_rack_glass_polymer', noct: 45 },
    dc: { model: 'pvwatts', gamma: null }, diode: null,
    inv: { model: 'curve', etaNom: null, Pthresh_W: null, nightLoss_W: null },
    losses: {
      soiling_pct: 2, soilingMonthly: null, quality_pct: 0, lid_pct: 1.5, degradation_pct_yr: 0.5, year: 1, lifetimeYears: 25, mismatch_pct: 1, otherDc_pct: 0,
      dcWiring_pct: 1.5, dcFromElec: true, acWiring_pct: 0.5, acFromElec: true, availability_pct: 0,
      shadingOn: false, shadingFromLayout: true, shading: { L: 2.3, pitch: 5, nRows: 10, mode: 'linear', nBlocks: 2, diffuse: true },
      transformerOn: false, transformer: { Sn_kVA: 250, P0_W: 300, Pk_W: 2750, cosphi: 1, energized: 'always' },
    },
    self: { load: null, exportLimit_kW: null, sampleShape: 'konut', sampleAnnual_kWh: 50000 },
    lastSummary: null,
  };
}
/** Proje kapsamlı ayar (eksik alanlar varsayılanla tamamlanır) */
export function yieldStore() {
  const H = getHost();
  const s = H?.project?.() ? extData(KEY, defaultCfg()) : (fallback ||= defaultCfg());
  const d = defaultCfg();
  for (const k of Object.keys(d)) if (s[k] == null && d[k] != null) s[k] = d[k];
  for (const k of ['simple', 'plane', 'temp', 'dc', 'inv', 'losses', 'self']) s[k] = { ...d[k], ...(s[k] || {}) };
  s.losses.shading = { ...d.losses.shading, ...(s.losses.shading || {}) };
  s.losses.transformer = { ...d.losses.transformer, ...(s.losses.transformer || {}) };
  return s;
}
/** Arazili yerleşimde pencerenin ilk açılışta seçtiği kaynak ve sıra gölgesi (openDlg) kullanıcı girdisi değildir */
registerExtBlank(KEY, yieldStore, (s) => (s.land && s.planeFrom === 'layout' && s.losses?.shadingOn ? { ...s, land: null, planeFrom: 'weather', losses: { ...s.losses, shadingOn: false } } : s));
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); }

/** STRING tasarımları */
const designs = () => { try { return pvStore().designs || []; } catch { return []; } };
const layouts = () => { try { return pvlStore().layouts || []; } catch { return []; } };
const weatherSets = () => { try { return pvwStore().sets || []; } catch { return []; } };
/** Tasarıma bağlı yerleşimler */
const linkedLayouts = (design) => layouts().filter((x) => design && x.strings?.source === 'design' && x.strings.designId === design.id);
/** Bu arazili yerleşimin tasarımından öteki yerleşimlerde çizilmiş string adları: kalan stringler yönelim farkını belirler, yerleşim anahtarında yazmaz */
function takenIz(L) {
  const other = L.strings?.source === 'design' ? linkedLayouts({ id: L.strings.designId }).filter((x) => x.id !== L.id) : [];
  if (!other.length) return null;
  const drawn = drawnModules(), names = other.flatMap((x) => [...(drawn.get(x.id)?.str.keys() || [])]);
  return names.length ? hashStr([...new Set(names)].sort().join(';')) : null;
}
/** Ayarın kullandığı yerleşim. Otomatik: tasarıma bağlı yerleşim; başka tasarımın yerleşimi bu tasarımınmış gibi alınmaz */
const pickLayout = (s, design) => (s.layoutId ? layouts().find((x) => x.id === s.layoutId) : linkedLayouts(design)[0] || layouts().find((x) => !(design && x.strings?.source === 'design' && x.strings.designId !== design.id))) || null;
const usesLayout = (s) => s.planeFrom === 'layout' || !!(s.losses.shadingOn && s.losses.shadingFromLayout);
/** Elle girilen sıra adımı arazili yerleşimin üstüne mi yazılıyor: orada tek adım yoktur, değer kullanılamaz */
const onLand = (s, design) => (usesLayout(s) ? !!pickLayout(s, design)?.terrain : linkedLayouts(design).some((x) => x.terrain));

/**
 * Ayardan benzetim girdileri (DOM'suz; testlerde de kullanılır).
 * @returns {{w, horizon, system, cfg, info:{weatherName, systemName, notes:string[]}, terrain?: {L}}} terrain: gölge ve yönelim bu arazili yerleşimden
 *   masa masa hesaplanacak; hesabın kendisi yalnız runProjectYield'dedir, burada izi (cfg.losses.terrain.key) yazılır
 */
export function buildInputs(s = yieldStore()) {
  const notes = [];
  // yalnız seçili modelde görünen alanlar; olanaksız değer varsayılana dönüp verim sonucuna karışmaz
  const bos = { bos: true }, T0 = s.temp || {}, Sh = s.losses?.shading || {};
  const bad = alanDenetimi([
    ...(s.source === 'design' ? [] : [[s.simple?.Pdc_kWp, t('DC kurulu güç [kWp]'), 0, 1e6, { acik: true }], [s.simple?.Pac_kW, t('AC güç [kW]'), 0, 1e6, { acik: true }], [s.simple?.gammaPmp_pct, 'γ Pmp [%/K]', -2, 1, bos], [s.simple?.etaNom_pct, t('Evirici anma verimi [%]'), 0, 100, { acik: true, bos: true }]]),
    ...(T0.model === 'faiman' ? [[T0.u0, 'U0 [W/m²K]', 0, 200, { acik: true }], [T0.u1, 'U1 [W·s/m³K]', 0, 100]] : T0.model === 'pvsyst' && !T0.mount ? [[T0.uc, 'Uc [W/m²K]', 0, 200, { acik: true }], [T0.uv, 'Uv [W·s/m³K]', 0, 100]] : T0.model === 'noct' ? [[T0.noct, 'NOCT [°C]', 20, 100]] : []),
    [T0.constTair, t('Sabit hava sıcaklığı [°C] (veride sıcaklık yoksa)'), -60, 60, bos], [s.dc?.gamma, t('γ (PVWatts) [1/K] (boş: katalog)'), -0.02, 0.01, bos],
    [s.inv?.etaNom, t('Evirici verimi [%] (PVWatts / sabit; boş: katalog)'), 0, 100, { acik: true, bos: true }], [s.inv?.Pthresh_W, t('Başlama eşiği [W] (evirici başına)'), 0, 1e6, bos], [s.inv?.nightLoss_W, t('Gece tüketimi [W] (evirici başına)'), 0, 1e5, bos],
    [s.losses?.year, t('Benzetim yılı'), 1, 100], [s.self?.exportLimit_kW, t('İhracat sınırı [kW] (boş: yok)'), 0, 1e6, bos],
    ...(s.losses?.shadingOn && !s.losses.shadingFromLayout ? [[Sh.nRows, t('Sıra sayısı'), 1, 1e5, bos]] : []), ...(s.losses?.shadingOn && Sh.mode === 'bypass' ? [[Sh.nBlocks, t('Eğim yönünde baypas bloğu sayısı'), 1, 100]] : []),
  ]);
  if (bad.length) throw new Error(bad.join('; '));
  const W = getWeather(s.weatherId ? { id: s.weatherId } : {});
  if (!W?.weather) throw new Error(t('İklim verisi yok — önce IKLIMVERISI komutuyla EPW / PVGIS / CSV yükleyin'));
  // sistem
  let system, systemName, design = null, gap = null;
  if (s.source === 'design') {
    const ds = designs();
    design = s.designId ? ds.find((d) => d.id === s.designId) : ds[0]; // seçili tasarım silindiyse başkasının verimi onunmuş gibi verilmez
    if (!design && ds.length) throw new Error(t('Seçili STRING tasarımı projede yok — GESVERIM penceresinde tasarım seçin'));
    if (!design) throw new Error(t('STRING tasarımı yok — STRING komutuyla tasarım oluşturun ya da "basit tanım"ı seçin'));
    system = { module: clone(design.module), inverter: clone(design.inverter), config: clone(normalizeDesign(design).config) }; // STRING ve GESDC ile aynı düzen
    systemName = design.name || design.id;
    gap = layoutGap(design.id);
  } else {
    const p = s.simple;
    system = { simple: { Pdc_W: (numv(p.Pdc_kWp) ?? 0) * 1000, Pac_W: (numv(p.Pac_kW) ?? 0) * 1000, gammaPmp_pct: numv(p.gammaPmp_pct), etaNom: (numv(p.etaNom_pct) ?? 96) / 100 } };
    if (numv(p.etaNom_pct) == null) notes.push(tOut('Evirici anma verimi girilmedi: %96 kabul edildi'));
    systemName = tOut('Basit tanım {pdc} kWp / {pac} kW', { pdc: f(p.Pdc_kWp, 1), pac: f(p.Pac_kW, 1) });
  }
  if (s.diode && s.dc.model === 'desoto') system.diode = clone(s.diode);
  // düzlem
  const plane = { ...s.plane }, unknown = []; // unknown: sonucu tamamlanmış saydırmayan bilinmeyen kayıplar ve düzlem
  let layoutRes = null, layoutRec = null, land = null, otherPlane = '';
  if (s.planeFrom === 'weather' && W.plane) Object.assign(plane, { tilt: W.plane.tilt, surfAz: W.plane.surfAz, model: W.plane.model, albedo: W.plane.albedo, iam: W.plane.iam, horizonDiffuse: W.plane.horizonDiffuse });
  if (usesLayout(s)) {
    if (s.layoutId && !layouts().some((x) => x.id === s.layoutId)) throw new Error(t('Seçili GES yerleşimi projede yok — GESVERIM penceresinde yerleşim seçin'));
    layoutRec = pickLayout(s, design);
    if (layoutRec) {
      if (layoutRec.terrain) land = layoutRec;
      else try { layoutRes = computeLayout(layoutRec).layout; } catch (err) { notes.push(tOut('GES yerleşimi hesaplanamadı: {message}', { message: err.message })); }
      if (s.planeFrom === 'layout') {
        if (numv(layoutRec.prm?.tilt) == null || numv(layoutRec.prm?.azimuth) == null) unknown.push(t('GES yerleşimi (eğim, azimut)'));
        if (layoutRec.prm?.mount === 'flat' || numv(layoutRec.prm?.tilt) != null) { plane.tilt = numv(layoutRec.prm?.tilt) ?? plane.tilt; plane.surfAz = numv(layoutRec.prm?.azimuth) ?? plane.surfAz; }
      }
      // aynı tasarımın başka eğim, yön ya da adımla kurulmuş yerleşimi: tek düzlemin verimi bütün santralınmış gibi kesin verilmez
      const face = (x) => JSON.stringify([x.prm?.mount === 'flat', numv(x.prm?.tilt), numv(x.prm?.azimuth)]), step = (x) => JSON.stringify([x.prm?.mount, numv(x.last?.pitch)?.toFixed(3)]), rest = layoutRec.terrain ? [] : linkedLayouts(design).filter((x) => x.id !== layoutRec.id && !x.terrain && x.last?.modules > 0);
      if (rest.some((x) => face(x) !== face(layoutRec) || step(x) !== step(layoutRec))) otherPlane = tOut('Gölge ve yönelim yalnız {name} yerleşiminden alındı', { name: layoutRec.name });
      if (s.planeFrom === 'layout' && rest.some((x) => face(x) !== face(layoutRec))) unknown.push(t('GES yerleşimi (eğim, azimut)'));
    } else if (s.planeFrom === 'layout') unknown.push(t('GES yerleşimi (eğim, azimut)')), notes.push(tOut('GES yerleşimi yok — düzlem ayarı pencereden alındı')); // o ayar pencerede görünmez
  }
  // kayıplar
  const Ls = s.losses, warnings = otherPlane ? [otherPlane] : [], diffs = design ? designDiffs(design.id, tOut).filter((x) => x.kind !== 'g') : []; // sayı farkı gap'te
  if (diffs.some((x) => x.open)) unknown.push(t('modül (yerleşim ile STRING farklı)'));
  if (s.diode?.mod && design && s.dc.model === 'desoto' && s.diode.mod !== design.moduleId) warnings.push(tOut('PAN tek diyot değerleri ({src}) başka bir modül seçiliyken alındı; STRING tasarımındaki modülle uyumu kontrol edilemedi', { src: s.diode.src || 'PAN' }));
  // tasarıma bağlı olmayan yerleşim ya da elle yazılan güç: aynı santralın iki ayrı büyüklüğü sessiz kalmaz
  if (layoutRec && !(design && linkedLayouts(design).some((x) => x.last?.modules != null))) {
    const T = layoutRes?.ok ? layoutRes.totals : layoutRec.last, P0 = system.simple ? system.simple.Pdc_W : normalizeSystem(system).Pstc;
    if (T?.kWp > 0 && P0 > 0 && Math.abs(T.kWp * 1000 - P0) > 1e-3 * P0) warnings.push(tOut('"{name}" yerleşimi {a} kWp ({n} modül), hesaplanan sistem {b} kWp: yıllık verim sistemin gücüyle, düzlem ya da gölge yerleşimden hesaplanır — ikisini eşitleyin', { name: layoutRec.name, a: f(T.kWp, 2), n: T.modules, b: f(P0 / 1000, 2) }));
  }
  if (layoutRec && !(design && layoutRec.strings?.source === 'design' && layoutRec.strings.designId === design.id)) { const o = outputDiff(layoutRec); if (o) warnings.push(o.text), diffs.push({ kind: 'y', gap: true, text: o.text }); } // gap: metni yukarıda yazıldı, yalnız ize girer; bağlı yerleşiminki diffs içinde
  const losses = {
    soiling_pct: Array.isArray(Ls.soilingMonthly) && Ls.soilingMonthly.length === 12 ? Ls.soilingMonthly : Ls.soiling_pct,
    quality_pct: Ls.quality_pct, lid_pct: Ls.lid_pct, degradation_pct_yr: Ls.degradation_pct_yr, year: Ls.year, lifetimeYears: Ls.lifetimeYears,
    mismatch_pct: Ls.mismatch_pct, otherDc_pct: Ls.otherDc_pct, dcWiring_pct: Ls.dcWiring_pct, acWiring_pct: Ls.acWiring_pct, availability_pct: Ls.availability_pct,
    transformer: Ls.transformerOn ? { ...Ls.transformer } : null, shading: null,
  };
  if (design && (Ls.dcFromElec || Ls.acFromElec)) {
    try {
      const er = elecResult(design);
      if (er?.totals && Ls.dcFromElec && er.totals.loss_pct != null) { losses.dcWiring_pct = er.totals.loss_pct; losses.dcWiringSource = tOut('GESDC kablo hesabı');
        const R = er.totals.runOpen; // çizimdeki hat bilinmiyor: girilen boyla bulunan kayıp yalnız geçici değerdir
        if (R) unknown.push(t('DC kablo kaybı (GESDC)')), notes.push(R.stale ? tOut('GESDC kablo kaybı kesin değil: çizimdeki string hatları eski yerleşime ait. GESDC boyuyla bulunan %{v} geçici alındı — GESYERLES ile yeniden yerleştirin', { v: f(er.totals.loss_pct, 2) }) : R.wait ? tOut('GESDC kablo kaybı kesin değil: arazi yüzeyi onay bekliyor, string hatlarının boyu taslaktır. GESDC boyuyla bulunan %{v} geçici alındı', { v: f(er.totals.loss_pct, 2) }) : tOut('GESDC kablo kaybı kesin değil: kablo güzergâhının {gap} m bölümü arazi verisi dışında. GESDC boyuyla bulunan %{v} geçici alındı', { gap: f(R.gap, 1), v: f(er.totals.loss_pct, 2) }));
        const D = er.totals.drawnRun; // GESDC boyu çizimdekinden kısa: gerçek kayıp iki değerin arasındadır; aradaki en çok 0,1 puan yıllık verimi belirsiz yapmaz
        if (D && D.loss_pct - er.totals.loss_pct <= 0.1) notes.push(tOut('DC kablo kaybı GESDC\'deki {a} m string kablosu boyuyla alındı; çizimdeki en uzun string hattı {b} m, fark en çok {w} puan', { a: f(D.set, 1), b: f(D.run, 1), w: f(D.loss_pct - er.totals.loss_pct, 2) }));
        else if (D) { if (!R) unknown.push(t('DC kablo kaybı (GESDC)')); warnings.push(tOut('DC kablo kaybı kesin değil: GESDC\'de string kablosu boyu {a} m, çizimdeki en uzun string hattı {b} m. Hesaba {a} m ile bulunan %{v} girdi; bütün stringler {b} m olsaydı %{w} olurdu. GESDC penceresinde çizimdeki en uzun hattı alıp yeniden hesaplayın', { a: f(D.set, 1), b: f(D.run, 1), v: f(er.totals.loss_pct, 2), w: f(D.loss_pct, 2) })); }
      }
      else if (Ls.dcFromElec) unknown.push(t('DC kablo kaybı (GESDC)')), notes.push(tOut('GESDC kablo kaybı bilinmiyor (kablo uzunluğu ya da modül gücü eksik): penceredeki DC kablo kaybı %{v} alındı', { v: f(Ls.dcWiring_pct, 1) }));
      if (er?.ac && Ls.acFromElec && er.ac.lossPct != null) { losses.acWiring_pct = er.ac.lossPct; losses.acWiringSource = tOut('GESDC evirici AC kablosu'); }
      else if (Ls.acFromElec) unknown.push(t('AC kablo kaybı (GESDC)')), notes.push(er?.ac?.noTab ? tOut('Evirici AC kablosu kontrol edilemedi: {v} için akım taşıma tablosu yok (alüminyum ya da 60 °C kauçuk yalıtımlı) — bakır PVC ya da XLPE kablo seçin', { v: er.ac.noTab }) : tOut('GESDC AC kablo kaybı bilinmiyor (AC kablo uzunluğu ya da evirici gücü eksik): ayarda kayıtlı AC kablo kaybı %{v} alındı', { v: f(Ls.acWiring_pct, 1) }));
    } catch (err) { unknown.push(...[Ls.dcFromElec && t('DC kablo kaybı (GESDC)'), Ls.acFromElec && t('AC kablo kaybı (GESDC)')].filter(Boolean)); notes.push(tOut('GESDC kablo kaybı alınamadı: {message}', { message: err.message })); }
  }
  if (Ls.shadingOn && !Ls.shadingFromLayout && onLand(s, design)) unknown.push(t('sıra gölgesi (arazili yerleşimde elle adım kullanılamaz)'));
  if (land) { // gölge ve yönelim masa masa; layoutKey: yüzey, sınırlar, yerleşim ya da string düzeni değişince iz de değişir
    const own = s.planeFrom === 'layout', taken = takenIz(land), shading = !!(Ls.shadingOn && Ls.shadingFromLayout), bypass = shading && Ls.shading.mode === 'bypass';
    losses.terrain = { key: layoutKey(land), shading, mode: bypass ? 'bypass' : 'linear', nBlocks: bypass ? Math.max(1, Math.round(numv(Ls.shading.nBlocks) ?? 1)) : 1, own, ...(taken ? { taken } : {}) };
    if (!own) unknown.push(t('masaların arazideki gerçek düzlemi (Düzlem: GES yerleşiminden)'));
    if (linkedLayouts(design).length > 1) notes.push(tOut('Gölge ve yönelim yalnız {name} yerleşiminden alındı', { name: land.name }));
  } else if (linkedLayouts(design).some((x) => x.terrain)) warnings.push(tOut('Bu tasarımın yerleşimi arazi yüzeyindedir; verim onun eğimini ve gölgesini kullanmıyor'));
  if (Ls.shadingOn && !land && (Ls.shadingFromLayout || !onLand(s, design))) {
    if (Ls.shadingFromLayout && layoutRec?.prm?.mount === 'inplane') {
      notes.push(tOut('Sıra gölgesi: "{name}" yerleşimi çatıya paralel, sıralar birbirini gölgelemez', { name: layoutRec.name }));
    } else if (Ls.shadingFromLayout && layoutRes?.ok && layoutRes.table?.depth > 0 && layoutRes.pitch?.pitch > 0 && layoutRes.rows.length) {
      losses.shading = { ...Ls.shading, L: layoutRes.table.depth, pitch: layoutRes.pitch.pitch, nRows: layoutRes.rows.length, azimuth: numv(layoutRec.prm?.azimuth) ?? plane.surfAz };
      notes.push(tOut('Sıra gölgesi "{name}" yerleşiminden: L = {L} m, adım {pitch} m, {n} sıra', { name: layoutRec.name, L: f(losses.shading.L, 2), pitch: f(losses.shading.pitch, 2), n: losses.shading.nRows }));
    } else if (Ls.shadingFromLayout && layouts().length) {
      losses.shading = { ...Ls.shading, L: null, pitch: null }; // pencerede görünmeyen varsayılan L / adım kullanılmaz: runYield eksik yazar
      notes.push(tOut('Sıra gölgesi "{name}" yerleşiminden alınamadı: yerleşim hesaplanamıyor', { name: layoutRec?.name || '?' }));
    } else losses.shading = { ...Ls.shading };
  }
  const cfg = {
    plane, losses,
    temp: { ...s.temp }, dc: { model: s.dc.model, gamma: numv(s.dc.gamma) },
    inv: { model: s.inv.model, etaNom: numv(s.inv.etaNom) != null ? numv(s.inv.etaNom) / 100 : null, Pthresh_W: numv(s.inv.Pthresh_W), nightLoss_W: numv(s.inv.nightLoss_W) },
  };
  if (cfg.temp.model === 'pvsyst' && PVSYST_PRESETS[cfg.temp.mount]) Object.assign(cfg.temp, PVSYST_PRESETS[cfg.temp.mount]);
  return { w: W.weather, horizon: W.horizon || null, system, cfg, info: { weatherName: W.name, systemName, notes, unknown, weatherId: W.id, gap, ...(diffs.length ? { diffs } : {}), designId: design?.id ?? null, ...(warnings.length ? { warnings } : {}) }, ...(land ? { terrain: { L: land } } : {}) };
}

/** Yerleşimdeki modül sayısı tasarımınkinden farklı (verim tasarımın tamamı içindir) */
const gapText = (g) => {
  const list = (a) => (a.length ? a.slice(0, 8).join(', ') + (a.length > 8 ? ' …' : '') : '—');
  return [g.have !== g.need ? tOut('Çizimdeki yerleşimde {have} modül var, STRING tasarımı {need} modüldür; yıllık verim tasarımın modül sayısıyla hesaplanır — tasarımı ya da yerleşimi düzeltin', g) : '',
    g.dup.length || g.have === g.need ? tOut('Çizimdeki stringler tasarımla eşleşmiyor — yinelenen: {dup}; eksik: {miss}. GESYERLES ile yeniden yerleştirin', { dup: list(g.dup), miss: list(g.miss) }) : ''].filter(Boolean).join(' ');
};

/** Tasarım ile yerleşimin şimdiki farkları (belge dilinde); sayı farkının metni verime özgüdür */
const diffTexts = (list, gap) => [...(list || []).filter((x) => !x.gap).map((x) => x.text), ...(gap ? [gapText(gap)] : [])];

/** Yük profili (kayıtlı) */
export const currentLoad = (s = yieldStore()) => (s.self?.load ? unpackLoad(s.self.load) : null);

/** Hesabın bütün girdilerinin parmak izi (sistem, düzlem, modeller, kayıplar, iklim serisi, ufuk, yük profili) */
const FP = '2:'; // iz sürümü: 2'den önceki izde zaman damgası, albedo ve basınç yoktu
function inputsFp(I, s) {
  const sum = (a) => { let x = 0, k = 0; for (let i = 0; i < (a?.length || 0); i++) if (Number.isFinite(a[i])) { x += a[i] * (1 + (i % 97)); k++; } return [+x.toPrecision(10), k]; }; // k: boş adım 0 sayılmaz
  const w = I.w, { dcWiringSource, acWiringSource, ...losses } = I.cfg.losses; // kaynak adları belge dilindedir; dil değişince sonuç bayatlamaz
  const fark = (I.info.diffs || []).map((x) => x.kind).join(''); // yalnız fark varken ize girer: farksız eski kayıt geçerli kalır
  return FP + hashStr(JSON.stringify([...(fark ? [fark] : []), I.system, { ...I.cfg, losses }, I.info.unknown.length, w.n, w.stepMin, w.stamp, w.meta?.lat, w.meta?.lon, w.meta?.tz, ...[w.t, w.ghi, w.dni, w.dhi, w.tAir, w.ws, w.albedo, w.pressure].map(sum), I.horizon, s.self?.load, numv(s.self?.exportLimit_kW)]));
}
/** Sonuç (fp) güncel girdilerle aynı hesaba mı ait? Girdi kurulamıyorsa (tasarım / iklim silindi) da bayattır */
export function yieldStale(fp, s = yieldStore()) { try { return inputsFp(buildInputs(s), s) !== fp; } catch { return true; } }
/** İzi olmayan eski özet: tasarım silinmiş ya da kurulu güç değişmişse kesin bayattır */
function oldStale(S, s = yieldStore()) { try { return S.Pstc_W > 0 && Math.abs(normalizeSystem(buildInputs(s).system).Pstc - S.Pstc_W) > 0.5; } catch { return true; } }
/** Projede kayıtlı özetin durumu: {severity, text} | null (güncel ya da kayıt yok) */
export function savedYieldState(s = yieldStore(), tr = t) {
  const S = s.lastSummary;
  if (S?.E_grid == null) return null;
  if (S.fp ? yieldStale(S.fp, s) : oldStale(S, s)) return { severity: 'warning', text: tr(S.terrain ? N_('GESVERIM: kayıtlı yıllık verim BAYAT; arazi yerleşimi, tasarım, iklim verisi ya da kayıplar hesaptan sonra değişti') : N_('GESVERIM: kayıtlı yıllık verim BAYAT; tasarım, iklim verisi ya da kayıplar hesaptan sonra değişti')) };
  return S.fp ? null : { severity: 'unchecked', text: tr(N_('GESVERIM: kayıtlı yıllık verimin güncelliği kontrol edilemedi; eski sürümün kaydı hangi girdilerle hesaplandığını taşımıyor')) };
}
registerPack({
  id: 'gesverim-guncel', name: t('FV yıllık verim sonucunun güncelliği'), version: '1', source: 'pvyield', desc: t('Girdileri değiştikten sonra yeniden hesaplanmamış ya da eski sürümle kaydedilmiş GESVERIM sonucu'),
  rules: [{
    code: 'GESV.BAYAT', scope: 'project', severity: 'warning', title: t('Kayıtlı yıllık verim güncel değil'), fix: t('{cmd} ile yeniden hesaplayın', { cmd: 'GESVERIM' }), fixCmd: 'GESVERIM',
    check: (_, ctx) => { const s = ctx.project && ctx.project === getHost()?.project?.() ? ctx.project.ext?.[KEY] : null, q = s && savedYieldState(s); return q ? [{ severity: q.severity, key: 'ozet', message: q.text }] : null; },
  }, {
    code: 'GESV.EKSIK', scope: 'project', severity: 'unchecked', title: t('Kayıtlı yıllık verim kesin değil'), fix: t('Eksik değerleri girip {cmd} ile yeniden hesaplayın', { cmd: 'GESVERIM' }), fixCmd: 'GESVERIM',
    check: (_, ctx) => { // bayat sonucu GESV.BAYAT yazar; çizimdeki yerleşimin masalarını GESY.ARAZI
      const s = ctx.project && ctx.project === getHost()?.project?.() ? ctx.project.ext?.[KEY] : null, S = s?.lastSummary;
      if (S?.E_grid == null || savedYieldState(s)) return null;
      const X = S.terrain, eksik = S.complete === false && t('GESVERIM: kayıtlı yıllık verim kesin değil; eksik: {list}', { list: (S.missing || []).join(', ') }), cek = X && !layouts().some((L) => L.placed && L.last?.terrain?.name === X.name && L.last.terrain.state !== true) ? carrierText(X) : '';
      return [eksik && { key: 'eksik', message: eksik }, cek && { key: 'masa', severity: X.state === false || X.bad > 0 ? 'error' : 'unchecked', message: `GESVERIM: ${cek}` }].filter(Boolean);
    },
  }],
});
/** Pencere ayarlarının hızlı karşılaştırma anahtarı */
const settingsKey = (s) => { const { lastSummary, ...x } = s; return JSON.stringify(x); };

/** Son gölge yüzeyi: aynı yerleşimde kayıp ya da iklim değişince yeniden kurulmaz; durdurulan hesap kaldığı düğümden sürer */
let shadeCache = null;
/**
 * Arazili yerleşimin verimi: gölge yüzeyi, yönelim grupları ve aynı kaydın düz zemin karşılaştırması. Yerleşimler ilk duruştan önce
 * hesaplanır; sonraki adımlar çizimi okumaz.
 * @yields {{done?: number, total?: number}} gölge düğümleri; boş nesne: öteki adımlar
 */
function* terrainYield(I, Sh) {
  const { L } = I.terrain, { terrain: C, ...rest } = I.cfg.losses, R = computeLayout(L), lay = R.layout;
  if (!lay.ok) throw new Error(t('GES yerleşimi hesaplanamadı: {message}', { message: lay.errors.join('; ') }));
  const D = clone(L), st = R.terrain.st;
  delete D.terrain;
  let F = null;
  try { F = computeLayout(D).layout; } catch { /* düz karşılaştırma kontrol edilemedi yazılır */ }
  if (!(F?.ok && F.totals.modules > 0 && F.table.depth > 0 && F.pitch.pitch > 0)) F = null;
  const flatCfg = F && { ...I.cfg, losses: { ...rest, shading: C.shading ? { ...Sh, L: F.table.depth, pitch: F.pitch.pitch, nRows: F.rows.length, azimuth: numv(L.prm?.azimuth) ?? I.cfg.plane.surfAz } : null } };
  yield {};
  const id = `${C.key}|${C.nBlocks}`;
  if (!lay.tables.length) throw new Error(t('Arazi yerleşiminde masa yok: gölge hesaplanamaz'));
  if (shadeCache?.id !== id) shadeCache = { id, shade: buildShade(lay, st.tin, { nb: C.nBlocks, azimuth: lay.frame.azimuth, beta: lay.tables[0].plane.beta }) };
  const { shade } = shadeCache, sun = solarPositions(I.w);
  yield {};
  if (C.shading) yield* shade.prepare(sun);
  yield {};
  const optics = makeTerrainOptics({ shade, comps: stringComps(lay, R.cabling, shade.groups), mode: C.mode, shading: C.shading, plane: { ...YIELD_DEFAULTS.plane, ...I.cfg.plane }, horizon: I.horizon, own: C.own, name: st.T.name, surface: st.state });
  const res = runYield(I.w, I.system, I.cfg, { horizon: I.horizon, sun, terrain: optics });
  yield {};
  const flat = F && runYield(I.w, I.system, flatCfg, { horizon: I.horizon, sun, hourly: false });
  // çizilmiş yerleşimde aynı farkı gapText yazar; birden çok yerleşimde tek yerleşimin alındığı nottadır
  if (!res.sizes.simple && res.sizes.nMod !== lay.modules.length && !I.info.gap && linkedLayouts({ id: I.info.designId }).length < 2) res.warnings.push(tOut('STRING tasarımı {need} modül, arazili yerleşim {have} modüldür: yıllık verim tasarımın modül sayısıyla, gölge ve yönelim yerleşimin bütün masalarıyla hesaplanır; tasarımı ya da yerleşimi düzeltin', { need: res.sizes.nMod, have: lay.modules.length }));
  Object.assign(res.terrain, { flat: flat && { Yf: flat.annual.Yf, PR: flat.annual.PR, modules: F.totals.modules, pitch: F.pitch.pitch }, pitch: { min: lay.pitch.min, max: lay.pitch.max }, groups: res.terrain.groups.map((g) => ({ ...g, range: g.tables.map((id) => { const q = lay.tables[id]; return [q.tilt, q.az]; }) })) });
  return res;
}
/** Hesabın adımları; sonuç son adımda yazılır, o ana kadar bırakılan hesap iz bırakmaz. Arazisiz hesap tek adımdır */
function* yieldSteps(s) {
  const I = buildInputs(s), fp = inputsFp(I, s), key = settingsKey(s), load = currentLoad(s), exportLimit_kW = numv(s.self.exportLimit_kW); // sürerken değişen girdi sonuca karışmaz, sonuç bayat görünür
  const res = I.terrain ? yield* terrainYield(I, { ...s.losses.shading }) : runYield(I.w, I.system, I.cfg, { horizon: I.horizon });
  res.notes.unshift(...I.info.notes);
  if (I.info.warnings) res.warnings.push(...I.info.warnings);
  const diffs = diffTexts(I.info.diffs, I.info.gap);
  res.warnings.push(...diffs);
  if (I.info.unknown.length) { res.missing.push(...I.info.unknown); res.complete = false; }

  let self = null, loadVals = null;
  if (load) {
    const tl = labelTimes(I.w); // takvim saati: PVGIS ışınım kayması yükü komşu saate taşımasın
    const al = alignLoad(load, { t: tl, n: I.w.n, stepH: res.stepH, tz: res.tz });
    loadVals = al.values;
    if (al.missing) res.warnings.push(tOut('Yük profilinde {n} üretim adımının karşılığı yok (0 alındı)', { n: al.missing }));
    const prod = Float64Array.from(res.hourly.pgrid, (p) => p * res.stepH);
    self = selfConsumption(prod, loadVals, { stepH: res.stepH, exportLimit_kW, t: tl, tz: res.tz });
  }
  last = { res, self, loadVals, load, at: new Date().toISOString(), info: I.info, fp, key, diffs };
  const A = res.annual, X = res.terrain;
  s.lastSummary = { at: last.at, fp: last.fp, designId: I.info.designId, weather: I.info.weatherName, system: I.info.systemName, E_grid: A.E_grid, Yf: A.Yf, PR: A.PR, H_poa: A.H_poa, Pstc_W: res.sizes.Pstc_W, complete: res.complete, missing: res.missing,
    selfConsumption: self?.selfConsumption ?? null, selfSufficiency: self?.selfSufficiency ?? null,
    ...(X ? { terrain: { name: X.name, holes: X.holes, state: X.carrier.state, bad: X.carrier.bad, unknown: X.carrier.unknown, yf0: X.flat?.Yf ?? null, yf1: A.Yf } } : {}) };
  persist();
  return last;
}
/** Hesaptan sonra çizim ya da yerleşim değiştiyse sonucun fark uyarıları güncellenir (pencere ve dosya çıktıları aynı metni yazar) */
function syncDiffs() {
  const id = last?.info?.designId;
  if (!id) return;
  const now = diffTexts(designDiffs(id, tOut), layoutGap(id)), old = new Set(last.diffs || []);
  last.res.warnings = [...last.res.warnings.filter((w) => !old.has(w)), ...now];
  last.diffs = now;
}
/** Benzetimi çalıştırır; sonuç bellekte tutulur ve özeti projeye yazılır */
export function runProjectYield(s = yieldStore()) {
  const it = yieldSteps(s);
  let r = it.next();
  while (!r.done) r = it.next();
  return r.value;
}

/** ext-api sağlayıcı yanıtı */
function providerOut(L) {
  if (!L) return null;
  const { res, self } = L;
  return { complete: res.complete, missing: [...res.missing], annual: { ...res.annual }, monthly: res.monthly.map((m) => ({ ...m })), waterfall: res.waterfall.map((x) => ({ ...x })), sizes: { ...res.sizes }, models: { ...res.models },
    self: self ? { E_prod: self.E_prod, E_load: self.E_load, E_self: self.E_self, E_export: self.E_export, E_import: self.E_import, selfConsumption: self.selfConsumption, selfSufficiency: self.selfSufficiency } : null,
    at: L.at, stale: yieldStale(L.fp), weather: L.info?.weatherName, system: L.info?.systemName };
}
registerPvYieldProvider((ctx = {}) => {
  if (ctx.run) { try { return providerOut(runProjectYield()); } catch { return null; } }
  return providerOut(last);
});

// ---------------- dosya yardımcıları ----------------
async function pickFile(accept, filters) {
  const desk = typeof window !== 'undefined' ? window.desktop : null;
  if (desk?.openFile) { const r = await desk.openFile(filters); return r ? { name: r.name, data: r.data } : null; }
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const x = i.files?.[0]; res(x ? { name: x.name, data: await x.arrayBuffer() } : null); };
    i.click();
  });
}
const asText = (data) => (typeof data === 'string' ? data : new TextDecoder('utf-8').decode(data instanceof ArrayBuffer ? new Uint8Array(data) : data));
const loadP = (L) => ({ name: L.name || t('profil'), mwh: f(L.annual_kWh / 1000, 2), kw: f(L.peak_kW, 1), n: L.n });
const safeName = (s) => String(s || 'ges').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_').slice(0, 60);

// ---------------- pencere ----------------
function openDlg(focus = null) {
  const H = getHost(), { h } = H;
  const s = yieldStore();
  // hiç ayarlanmamış verim arazili yerleşimle başlar: eğim ve sıra gölgesi yerleşimden. land: bir kez önerilir, kullanıcı geri alırsa yeniden yazılmaz
  if (!s.land && !s.lastSummary && extUnused(KEY, s) && pickLayout(s, designs()[0])?.terrain) {
    const own = isExtStart(s) || isExtFresh(s);
    s.land = true; s.planeFrom = 'layout'; s.losses.shadingOn = true;
    if (own) extPart(s); // pencereyi açmak projeyi değiştirmiş sayılmaz
  }
  const body = h('div', { style: 'max-height:72vh;overflow:auto;padding-right:6px', 'data-pvy': 'body' });
  const out = h('div', { 'data-pvy': 'result' });
  const msg = (tt, bad = false) => H.toast(tt, bad);
  let run = null; // süren hesap: {stop}
  let shownStale = null; // gösterilen sonucun bayatlığı (null: sonuç gösterilmiyor)
  const upd = () => { persist(); if (last && shownStale != null && (settingsKey(s) !== last.key) !== shownStale) showResult(); };
  const num = (o, k, l, title = null, after = null) => [h('label', { title }, l), h('input', { type: 'number', step: 'any', max: boxMax(k), value: o[k] == null ? '' : String(o[k]), 'data-k': k, style: 'width:8em',
    oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; upd(); if (after) after(); } })];
  const sel = (o, k, l, opts, rebuild = false, title = null) => [h('label', { title }, l), h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; upd(); if (rebuild) render(); } },
    ...opts.map(([v, lbl]) => h('option', { value: String(v ?? ''), selected: String(o[k] ?? '') === String(v ?? '') }, lbl)))];
  const chk = (o, k, l, rebuild = true) => h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; upd(); if (rebuild) render(); } }), l);
  const sec = (tt) => h('div', { style: 'font-weight:700;margin-top:10px' }, tt);
  const grid = (...xs) => h('div', { class: 'prop-grid' }, ...xs.flat());

  const loadPan = async () => {
    const x = await pickFile('.pan,.PAN', [{ name: t('PAN modül dosyası'), extensions: ['pan', 'PAN'] }]);
    if (!x) return;
    try { const d = panDiodeHints(x.data); if (!(d.Rsh > 0 && d.gamma > 0)) throw new Error(t('RShunt / Gamma bulunamadı')); s.diode = { ...d, src: x.name, mod: (s.designId ? designs().find((q) => q.id === s.designId) : designs()[0])?.moduleId || null }; s.dc.model = 'desoto'; upd(); msg(t('Tek diyot değerleri alındı ({name})', { name: x.name })); } catch (err) { msg(t('PAN okunamadı: {message}', { message: err.message }), true); }
    render();
  };
  const loadOnd = async () => {
    const x = await pickFile('.ond,.OND', [{ name: t('OND evirici dosyası'), extensions: ['ond', 'OND'] }]);
    if (!x) return;
    const e = ondExtras(x.data);
    if (e.Pthresh_W == null && e.nightLoss_W == null) { msg(t('OND dosyasında başlama eşiği / gece tüketimi bulunamadı'), true); return; }
    if (e.Pthresh_W != null) s.inv.Pthresh_W = e.Pthresh_W;
    if (e.nightLoss_W != null) s.inv.nightLoss_W = e.nightLoss_W;
    upd(); msg(t('Evirici eşik / gece tüketimi alındı')); render();
  };
  const loadCsv = async () => {
    const x = await pickFile('.csv,.txt,.tsv', [{ name: t('Yük profili (CSV)'), extensions: ['csv', 'txt', 'tsv'] }]);
    if (!x) return;
    try {
      const L = parseLoadCsv(asText(x.data), { tz: getWeather()?.site?.tz ?? 3 });
      L.name = x.name;
      s.self.load = packLoad(L); upd();
      msg(L.warnings.length ? t('Yük profili yüklendi: {mwh} MWh/yıl — {warn}', { mwh: f(L.annual_kWh / 1000, 2), warn: L.warnings.join('; ') }) : t('Yük profili yüklendi: {mwh} MWh/yıl', { mwh: f(L.annual_kWh / 1000, 2) }), !!L.warnings.length);
    } catch (err) { msg(t('Yük profili okunamadı: {message}', { message: err.message }), true); }
    render();
  };

  const render = () => {
    const parts = [];
    // sistem
    const ds = designs();
    parts.push(sec(t('Sistem')), grid(
      ...sel(s, 'source', t('Tanım'), [['design', t('STRING tasarımı (modül + evirici + düzen)')], ['simple', t('Basit: kWp / kW (PVWatts)')]], true),
      ...(s.source === 'design'
        ? ds.length ? sel(s, 'designId', t('Tasarım'), [...(s.designId && !ds.some((d) => d.id === s.designId) ? [[s.designId, t('{v} (projede yok)', { v: s.designId })]] : []), ...ds.map((d) => [d.id, `${d.name || d.id}`])], true) : [h('div', { class: 'bad', style: 'grid-column:1/-1' }, t('STRING tasarımı yok — STRING komutuyla oluşturun'))]
        : [...num(s.simple, 'Pdc_kWp', t('DC kurulu güç [kWp]')), ...num(s.simple, 'Pac_kW', t('AC güç [kW]')), ...num(s.simple, 'gammaPmp_pct', 'γ Pmp [%/K]'), ...num(s.simple, 'etaNom_pct', t('Evirici anma verimi [%]'))])));
    // iklim
    const sets = weatherSets();
    parts.push(sec(t('İklim verisi')), sets.length
      ? grid(...sel(s, 'weatherId', t('Veri'), [['', t('etkin veri (IKLIMVERISI)')], ...sets.map((x) => [x.id, x.name])]))
      : h('div', { class: 'bad' }, t('İklim verisi yok — IKLIMVERISI ile EPW / PVGIS TMY / CSV yükleyin.')),
    h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('IKLIMVERISI') }, t('İklim verisi penceresi…'))));
    // düzlem
    const P = s.plane;
    parts.push(sec(t('Düzlem')), grid(...sel(s, 'planeFrom', t('Kaynak'), [['weather', t('İklim penceresinin POA ayarı')], ['layout', t('GES yerleşimi (eğim, azimut)')], ['manual', t('Elle')]], true),
      ...((s.planeFrom !== 'weather' || (s.losses.shadingOn && s.losses.shadingFromLayout)) && (layouts().length || s.layoutId) ? sel(s, 'layoutId', t('Yerleşim'), [['', t('otomatik (tasarıma bağlı yerleşim)')], ...(s.layoutId && !layouts().some((x) => x.id === s.layoutId) ? [[s.layoutId, t('{v} (projede yok)', { v: s.layoutId })]] : []), ...layouts().map((x) => [x.id, x.name])], true) : []),
      ...(s.planeFrom === 'manual' ? [...num(P, 'tilt', t('Eğim β [°]')), ...num(P, 'surfAz', t('Azimut [°] (güney 180)')), ...num(P, 'albedo', 'Albedo'),
        ...sel(P, 'model', t('Gök modeli'), [['perez', 'Perez 1990'], ['haydavies', 'Hay-Davies'], ['isotropic', t('İzotropik')]]),
        ...sel(P, 'iam', 'IAM', [['ashrae', 'ASHRAE'], ['martin_ruiz', 'Martin-Ruiz'], ['physical', t('Fizik (Fresnel)')], ['none', t('yok')]])] : [])));
    // modeller
    const T = s.temp;
    const tFields = T.model === 'faiman' ? [...num(T, 'u0', 'U0 [W/m²K]'), ...num(T, 'u1', 'U1 [W·s/m³K]')]
      : T.model === 'pvsyst' ? [...sel(T, 'mount', t('Montaj'), [['', t('elle Uc/Uv')], ...Object.entries(PVSYST_PRESETS).map(([k, v]) => [k, `${v.label} (Uc ${v.uc})`])], true), ...(T.mount ? [] : [...num(T, 'uc', 'Uc [W/m²K]'), ...num(T, 'uv', 'Uv [W·s/m³K]')])]
        : T.model === 'sapm' ? sel(T, 'preset', t('Montaj'), Object.entries(SAPM_PRESETS).map(([k, v]) => [k, v.label]))
          : num(T, 'noct', 'NOCT [°C]');
    tFields.push(...num(T, 'constTair', t('Sabit hava sıcaklığı [°C] (veride sıcaklık yoksa)'), t('Yalnız iklim verisinde hava sıcaklığı olmayan adımlarda kullanılır ve raporda varsayım olarak yazılır')));
    parts.push(sec(t('Modeller')), grid(
      ...sel(T, 'model', t('Hücre sıcaklığı'), Object.entries(TEMP_MODELS), true), ...tFields,
      ...(s.source === 'design' ? sel(s.dc, 'model', t('DC model'), [['pvwatts', 'PVWatts (Pmax, γ)'], ['desoto', t('Tek diyot De Soto (veri sayfası / PAN)')]], true) : []),
      ...num(s.dc, 'gamma', t('γ (PVWatts) [1/K] (boş: katalog)'), t('ör. −0,0037')),
      ...(s.source === 'design' ? sel(s.inv, 'model', t('Evirici'), [['curve', t('Verim eğrisi (OND / katalog)')], ['pvwatts', t('PVWatts bağıntısı')], ['flat', t('Sabit (Avrupa verimi)')]], true) : []),
      ...num(s.inv, 'etaNom', t('Evirici verimi [%] (PVWatts / sabit; boş: katalog)')),
      ...num(s.inv, 'Pthresh_W', t('Başlama eşiği [W] (evirici başına)')), ...num(s.inv, 'nightLoss_W', t('Gece tüketimi [W] (evirici başına)'))),
    h('div', { class: 'actions', style: 'justify-content:flex-start' },
      h('button', { class: 'btn small', type: 'button', 'data-act': 'pan', onclick: loadPan, title: t('PAN dosyasından RSerie, RShunt, Gamma, NCelS — De Soto modeli için') }, s.diode ? `PAN: ${s.diode.src || t('yüklü')} ✓` : t('PAN tek diyot değerleri…')),
      ...(s.diode ? [h('button', { class: 'btn small', type: 'button', onclick: () => { s.diode = null; upd(); render(); } }, t('PAN değerlerini kaldır'))] : []),
      h('button', { class: 'btn small', type: 'button', 'data-act': 'ond', onclick: loadOnd }, t('OND eşik / gece tüketimi…'))));
    // kayıplar
    const Ls = s.losses, land = onLand(s, s.source !== 'design' ? null : s.designId ? ds.find((d) => d.id === s.designId) : ds[0]);
    parts.push(sec(t('Kayıplar')), grid(
      ...num(Ls, 'soiling_pct', t('Kirlenme [%]'), t('Aylık değer için aşağıdaki alana 12 değer girin')),
      h('label', {}, t('Aylık kirlenme [%] (12 değer)')), h('input', { type: 'text', 'data-k': 'soilingMonthly', value: Array.isArray(Ls.soilingMonthly) ? Ls.soilingMonthly.join('; ') : '', placeholder: t('boş: sabit'),
        onchange: (e) => { const a = e.target.value.split(/[;\s]+/).filter(Boolean).map((x) => numv(x)); Ls.soilingMonthly = a.length === 12 && a.every((x) => x != null) ? a : null; if (e.target.value.trim() && !Ls.soilingMonthly) msg(t('12 sayı girin (; ile ayrılmış)'), true); upd(); } }),
      ...num(Ls, 'quality_pct', t('Modül kalitesi [%] (− kazanç)')), ...num(Ls, 'lid_pct', 'LID [%]'), ...num(Ls, 'mismatch_pct', t('Uyumsuzluk [%]'), usesLayout(s) && land ? t('Yönelim farkı ayrıca hesaplanır; buraya yalnız modül farkını girin') : null), ...num(Ls, 'otherDc_pct', t('Diğer DC [%]')),
      ...num(Ls, 'degradation_pct_yr', t('Yaşlanma [%/yıl]')), ...num(Ls, 'year', t('Benzetim yılı')), ...num(Ls, 'availability_pct', t('Kullanılamazlık [%]')),
      chk(Ls, 'dcFromElec', t('DC kablo kaybı GESDC hesabından (STRING tasarımında)')), ...(Ls.dcFromElec && s.source === 'design' ? [] : num(Ls, 'dcWiring_pct', t('DC kablo kaybı STC [%]'))),
      chk(Ls, 'acFromElec', t('AC kablo kaybı GESDC evirici AC kablosundan')), ...(Ls.acFromElec && s.source === 'design' ? [] : num(Ls, 'acWiring_pct', t('AC kablo kaybı (anma) [%]'))),
      chk(Ls, 'shadingOn', t('Sıra gölgesi')),
      ...(Ls.shadingOn ? [chk(Ls, 'shadingFromLayout', t('Masa derinliği / adım / sıra sayısı GES yerleşiminden')),
        ...(Ls.shadingFromLayout && layouts().length ? [] : [...num(Ls.shading, 'L', t('Masa derinliği L [m] (eğik)')), ...num(Ls.shading, 'pitch', t('Sıra adımı [m]')), ...num(Ls.shading, 'nRows', t('Sıra sayısı'))]),
        ...(!Ls.shadingFromLayout && land ? [h('div', { class: 'bad', style: 'grid-column:1/-1', 'data-pvy': 'land' }, t('Yerleşim arazi yüzeyinde: elle girilen masa derinliği ve adım kullanılmaz, sonuç EKSİK VERİ olur. Gölgeyi GES yerleşiminden alın'))] : []),
        ...sel(Ls.shading, 'mode', t('Elektriksel etki'), [['linear', t('Doğrusal (yalnız ışınım)')], ['bypass', t('Baypas blokları (adım işlevi)')]], true),
        ...(Ls.shading.mode === 'bypass' ? num(Ls.shading, 'nBlocks', t('Eğim yönünde baypas bloğu sayısı')) : [])] : []),
      chk(Ls, 'transformerOn', t('Trafo kaybı')),
      ...(Ls.transformerOn ? [...num(Ls.transformer, 'Sn_kVA', t('Trafo Sn [kVA]')), ...num(Ls.transformer, 'P0_W', t('Boşta kayıp P0 [W]')), ...num(Ls.transformer, 'Pk_W', t('Yük kaybı Pk [W]')),
        ...num(Ls.transformer, 'cosphi', 'cos φ'), ...sel(Ls.transformer, 'energized', t('Enerjili'), [['always', t('sürekli (gece de)')], ['production', t('yalnız üretimde')]])] : [])),
    h('div', { class: 'actions', style: 'justify-content:flex-start' },
      h('button', { class: 'btn small', type: 'button', title: t('PVWatts v5 varsayılanları: toplam %{pct}', { pct: f(combinedLossPct(PVWATTS_LOSSES), 2) }), onclick: () => {
        Object.assign(Ls, { soiling_pct: PVWATTS_LOSSES.soiling, soilingMonthly: null, mismatch_pct: PVWATTS_LOSSES.mismatch, lid_pct: PVWATTS_LOSSES.lid, quality_pct: PVWATTS_LOSSES.nameplate, availability_pct: PVWATTS_LOSSES.availability,
          dcWiring_pct: PVWATTS_LOSSES.wiring, dcFromElec: false, otherDc_pct: PVWATTS_LOSSES.connections + PVWATTS_LOSSES.shading, degradation_pct_yr: 0, acWiring_pct: 0, acFromElec: false });
        upd(); render();
      } }, t('PVWatts kayıp varsayılanları'))));
    // öz tüketim
    const S = s.self, load = currentLoad(s);
    parts.push(sec(t('Öz tüketim')), h('div', { class: 'muted', style: 'font-size:11px' }, t('Saatlik (ya da 15 dk) yük profili CSV: tek sütun değer, zaman + değer ya da tarih + saat + değer; 24 değer tipik gün, 288 değer aylık tipik günler. Birim başlıktan (kWh, kW, W) okunur.')),
      h('div', { 'data-pvy': 'load' }, load ? (load.sample ? t('Yük: {name} (KURGUSAL örnek) — {mwh} MWh/yıl, tepe {kw} kW, {n} değer', loadP(load)) : t('Yük: {name} — {mwh} MWh/yıl, tepe {kw} kW, {n} değer', loadP(load))) : t('Yük profili yok.')),
      grid(...num(S, 'exportLimit_kW', t('İhracat sınırı [kW] (boş: yok)')), ...sel(S, 'sampleShape', t('Örnek biçim'), Object.entries(SAMPLE_PROFILES).map(([k, v]) => [k, v.label])), ...num(S, 'sampleAnnual_kWh', t('Örnek yıllık tüketim [kWh]'))),
      h('div', { class: 'actions', style: 'justify-content:flex-start' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'loadcsv', onclick: loadCsv }, t('Yük profili CSV…')),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'sample', onclick: () => { try { const L = profileFromShape({ annual_kWh: numv(S.sampleAnnual_kWh) ?? 0, shape: S.sampleShape, tz: getWeather()?.site?.tz ?? 3 }); s.self.load = packLoad(L); upd(); render(); } catch (err) { msg(err.message, true); } } }, t('Örnek profil üret (kurgusal)')),
        ...(load ? [h('button', { class: 'btn small', type: 'button', onclick: () => { s.self.load = null; upd(); render(); } }, t('Yükü kaldır'))] : [])));
    parts.push(h('div', { class: 'actions', style: 'justify-content:flex-start;margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', 'data-act': 'run', onclick: calc }, t('Hesapla'))), out);
    body.replaceChildren(...parts);
    if (focus === 'self') { body.querySelector?.('[data-pvy="load"]')?.scrollIntoView?.(); focus = null; }
    if (!run) idle();
  };
  /** Süren hesap yokken: son sonuç ya da kayıtlı özet */
  const idle = () => {
    if (last) showResult();
    else if (s.lastSummary?.E_grid != null) { // başka oturumun kaydı: yalnız özeti saklanır
      const S = s.lastSummary, q = savedYieldState(s), X = S.terrain, bad = (text) => (text ? [h('div', { class: 'bad' }, text)] : []);
      out.replaceChildren(...(X ? bad(yieldIncomplete(S)) : []), h('div', { 'data-pvy': 'saved' }, t('Kayıtlı sonuç: şebekeye {mwh} MWh/yıl · {yf} kWh/kWp ({at})', { mwh: f(S.E_grid / 1000, 2), yf: f(S.Yf, 0), at: S.at ? todayIso(new Date(S.at)) : '—' })), ...(X ? [...bad(carrierText(X)), h('div', {}, flatText(X.yf0, X.yf1))] : []), ...(q ? [h('div', { class: 'bad', 'data-pvy': 'saved-state' }, q.text)] : []));
    }
  };

  const calc = () => {
    const me = run = { stop: false }, doc = H.modelDoc, project = H.project?.(), label = h('span', { 'data-pvy': 'progress' }, t('Hesaplanıyor…'));
    let it = null, shown = false;
    shownStale = null;
    out.replaceChildren(h('div', { class: 'muted' }, t('Hesaplanıyor…')));
    const tick = () => {
      if (run !== me) return; // yeni hesap başlatıldı
      const other = H.modelDoc !== doc || H.project?.() !== project; // başka çizime geçildi: sonuç ona yazılmaz
      if (me.stop || other) {
        const note = h('div', { class: 'bad', 'data-pvy': 'stopped' }, t('Hesap durduruldu; yeni sonuç yazılmadı'));
        run = null; out.replaceChildren();
        if (!other) idle();
        out.prepend?.(note);
        return;
      }
      try {
        it ||= yieldSteps(s);
        const t0 = Date.now();
        let r = it.next();
        while (!r.done && r.value.total && Date.now() - t0 < 40) r = it.next();
        if (r.done) { run = null; showResult(); out.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); return; }
        const { done, total } = r.value;
        label.textContent = total ? t('Gölge hesaplanıyor: %{p}', { p: f((100 * done) / total, 0) }) : t('Hesaplanıyor…');
        if (!shown) { shown = true; out.replaceChildren(h('div', { class: 'actions', style: 'justify-content:flex-start' }, label, h('button', { class: 'btn small', type: 'button', 'data-act': 'stop', onclick: () => { me.stop = true; } }, t('Durdur')))); }
        setTimeout(tick, 0);
      } catch (err) { run = null; out.replaceChildren(h('div', { class: 'bad', role: 'alert', 'data-pvy': 'error' }, err.message)); out.scrollIntoView?.({ block: 'nearest' }); } // sonuç alanı düğmenin altında, görünen bölümün dışında olabilir
    };
    setTimeout(tick, 10);
  };
  // bayat sonuç dosyaya yazılmaz (yerleşim, tasarım ya da iklim başka pencerede değişmiş olabilir)
  const fresh = () => { syncDiffs(); if (!yieldStale(last.fp, s)) return true; msg(t('Sonuç GÜNCEL DEĞİL: girdiler hesaptan sonra değişti — önce “Hesapla”ya basın'), true); showResult(); return false; };
  const exportPdf = async () => {
    if (!fresh()) return;
    try {
      const model = yieldReportModel(last.res, last.self, { project: H.project?.()?.name || '', weatherName: last.info.weatherName, systemName: last.info.systemName, date: todayIso(), loadName: last.load?.name, loadSample: last.load?.sample });
      const bytes = await yieldReportPdf(model, last.res);
      await H.saveBlob(`${safeName(last.info.systemName)}_yillik_verim.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
    } catch (err) { msg(t('PDF oluşturulamadı: {message}', { message: err.message }), true); }
  };
  const exportXlsx = async () => {
    if (!fresh()) return;
    try {
      const bytes = writeXlsx(yieldXlsxSheets(last.res, last.self, null, { hourlyLoad: last.loadVals }), { title: tOut('GES yıllık verim') });
      await H.saveBlob(`${safeName(last.info.systemName)}_yillik_verim.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: t('Excel çalışma kitabı'), extensions: ['xlsx'] }]);
    } catch (err) { msg(t('XLSX oluşturulamadı: {message}', { message: err.message }), true); }
  };
  const exportCsv = async () => {
    if (!fresh()) return;
    try { if (await H.saveBlob(`${safeName(last.info.systemName)}_saatlik.csv`, new Blob([hourlyCsv(last.res, last.loadVals)], { type: 'text/csv' }), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]) === null) return; if (last.res.warnings.length) msg(t('CSV yalnız sayıları taşır; sonucun uyarıları: {v}', { v: last.res.warnings.join(' · ') }), true); } catch (err) { msg(t('CSV yazılamadı: {message}', { message: err.message }), true); }
  };

  const showResult = () => {
    syncDiffs();
    const { res, self } = last, A = res.annual, Z = res.sizes;
    const stale = shownStale = yieldStale(last.fp, s);
    const mx = Math.max(1e-9, ...res.monthly.map((m) => m.E_grid));
    const bars = h('div', { style: 'display:flex;align-items:flex-end;gap:3px;height:90px;margin:6px 0', 'data-pvy': 'bars' },
      ...res.monthly.map((m) => h('div', { title: `${MONTHS_TR[m.month - 1]}: ${f(m.E_grid / 1000, 2)} MWh · PR %${f(m.PR * 100, 1)}`, style: 'flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%' },
        h('div', { style: `width:100%;background:#f2b233;height:${Math.max(0, (100 * m.E_grid) / mx).toFixed(1)}%` }), h('div', { style: 'font-size:9px' }, MONTHS_TR[m.month - 1]))));
    const X = terrainTexts(res), small = { class: 'muted', style: 'font-size:11px' };
    const wf = res.waterfall.filter((x) => x.start || Math.abs(x.loss) > 1e-6);
    const E0 = res.waterfall[0].kWh || 1;
    const wfTable = h('table', { class: 'tbl', style: 'font-size:11px;width:100%', 'data-pvy': 'waterfall' },
      h('tr', {}, h('th', {}, t('Kalem')), h('th', {}, t('Kayıp kWh')), h('th', {}, '%'), h('th', {}, ''), h('th', {}, t('Sonra kWh'))),
      ...wf.flatMap((x) => [h('tr', {}, h('td', {}, x.label), h('td', { style: 'text-align:right' }, x.start ? '' : f(x.loss, 0)), h('td', { style: 'text-align:right' }, x.start ? '' : f(x.pct, 2)),
        h('td', { style: 'width:30%' }, h('div', { style: `height:8px;background:${x.start ? '#7aa7d8' : x.loss >= 0 ? '#d65c4d' : '#4cae66'};width:${Math.min(100, (100 * Math.abs(x.start ? x.kWh : x.loss)) / E0 * (x.start ? 1 : 4)).toFixed(1)}%` })),
        h('td', { style: 'text-align:right' }, f(x.kWh, 0))), ...(terrainDetail(X, x.key) ? [h('tr', { class: 'muted' }, h('td', { colspan: '5', style: 'padding-left:1.5em' }, terrainDetail(X, x.key)))] : [])]),
      h('tr', {}, h('td', {}, h('b', {}, t('Şebekeye verilen'))), h('td', { style: 'text-align:right' }, f(E0 - A.E_grid, 0)), h('td', { style: 'text-align:right' }, f(100 * (1 - A.E_grid / E0), 2)), h('td', {}), h('td', { style: 'text-align:right' }, h('b', {}, f(A.E_grid, 0)))));
    const g = waterfallGroups(res.waterfall);
    const eksik = yieldIncomplete(res);
    out.replaceChildren(
      ...(stale ? [h('div', { class: 'bad', style: 'font-weight:700;margin-top:8px', 'data-pvy': 'stale' }, t('BAYAT: girdiler hesaptan sonra değişti — aşağıdaki değerler eski girdilere aittir, dışa aktarılamaz. “Hesapla”ya basın.'))] : []),
      ...(eksik ? [h('div', { class: 'bad', style: 'font-weight:700;margin-top:8px', 'data-pvy': 'incomplete' }, eksik)] : []),
      h('div', { style: 'font-weight:700;margin-top:8px', 'data-pvy': 'summary' }, t('Şebekeye {mwh} MWh/yıl · {yf} kWh/kWp · PR %{pr}', { mwh: f(A.E_grid / 1000, 2), yf: f(A.Yf, 0), pr: f(A.PR * 100, 1) })),
      ...(X?.carrier ? [h('div', { class: 'bad', 'data-pvy': 'carrier' }, X.carrier)] : []),
      ...(X ? [h('div', { 'data-pvy': 'terrain' }, t('Arazi "{name}": {v}', { name: res.terrain.name, v: X.plane })), h('div', { 'data-pvy': 'flat' }, [X.flat, X.fit].filter(Boolean).join('; '))] : []),
      h('div', {}, t('{kwp} kWp / {kw} kW (DC/AC {dcac}) · GHI {ghi} · POA {poa} kWh/m² · DC {dc} MWh · AC {ac} MWh · kırpma {clip} h · T hücre maks. {tc} °C', { kwp: f(Z.Pstc_W / 1000, 2), kw: f(Z.Pac_W / 1000, 2), dcac: f(Z.dcac, 2), ghi: f(A.H_ghi, 0), poa: f(A.H_poa, 0), dc: f(A.E_dc / 1000, 2), ac: f(A.E_ac / 1000, 2), clip: f(A.clipHours, 0), tc: f(A.tcMax, 1) })),
      h('div', { class: 'muted', style: 'font-size:11px' }, t('Kayıp grupları: {list}', { list: Object.entries(g).map(([k, v]) => `${k} ${f(v / 1000, 2)} MWh`).join(' · ') })),
      bars, wfTable,
      ...(self ? [h('div', { style: 'font-weight:700;margin-top:8px', 'data-pvy': 'self' }, t('Öz tüketim %{sc} · öz yeterlilik %{ss}', { sc: f(self.selfConsumption * 100, 1), ss: f(self.selfSufficiency * 100, 1) })),
        h('div', {}, t('Tüketim {load} MWh · öz tüketilen {self} · ihracat {exp} · ithalat {imp} MWh', { load: f(self.E_load / 1000, 2), self: f(self.E_self / 1000, 2), exp: f(self.E_export / 1000, 2), imp: f(self.E_import / 1000, 2) }) + (self.E_curtailed > 0 ? t(' · kısılan {mwh} MWh', { mwh: f(self.E_curtailed / 1000, 2) }) : '') + (last.load?.sample ? t(' — KURGUSAL örnek profil') : ''))] : []),
      ...res.warnings.map((w) => h('div', { class: 'bad', style: 'font-size:11px' }, '⚠ ' + w)),
      ...res.notes.map((w) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + w)),
      ...(X ? X.limits.map((w) => h('div', small, '• ' + w)) : []),
      h('div', { class: 'actions', style: 'justify-content:flex-start' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', disabled: stale, onclick: exportPdf }, t('PDF rapor')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'xlsx', disabled: stale, onclick: exportXlsx }, 'XLSX'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'csv', disabled: stale, onclick: exportCsv }, t('Saatlik CSV'))));
  };

  render();
  return H.openDlg((fr, resolve, close) => {
    fr.append(h('h2', {}, t('GES yıllık verim, kayıp zinciri ve öz tüketim')), body,
      h('p', { class: 'note' }, t('Ön fizibilite benzetimi — iklim, katalog ve kayıp varsayımlarına bağlıdır; bankaya sunulabilir enerji raporu yerine geçmez.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  }).then((r) => { if (run) run.stop = true; return r; }); // kapanan pencerenin hesabı sürmez
}

registerCommand(['GESVERIM', 'GESVERİM', 'FVVERIM', 'PVYIELD', 'YILLIKVERIM'], 'pvyield');
registerAction('pvyield', () => openDlg());
registerCommand(['OZTUKETIM', 'ÖZTÜKETİM', 'PVSELF'], 'pvselfuse');
registerAction('pvselfuse', () => openDlg('self'));
registerMenuItem({ label: t('GES yıllık verim ve öz tüketim…'), kbd: 'GESVERIM', run: () => getHost().editor.run('GESVERIM') });

// ---------------- elektrik hesap raporu ----------------
/** Rapor bölümü: son verim özeti (projede kayıtlıysa) */
export function reportSection(D, ctx = {}) {
  const S = ctx.summary || getHost()?.project?.()?.ext?.[KEY]?.lastSummary, f = fmtOut; // belge dilinde sayı: "1.699" İngilizce raporda 1,7 okunurdu
  if (!S || !(S.E_grid != null)) return;
  const baslik = tOut('GES yıllık enerji verimi (GESVERIM)');
  D.heading(baslik, 2);
  const eksik = yieldIncomplete(S, { out: true });
  if (eksik) D.para(eksik, 9, { color: '0.6 0.2 0.1' });
  const X = S.terrain, cek = X ? carrierText(X, tOut) : '';
  if (cek) D.para(cek, 9, { color: '0.6 0.2 0.1' });
  if (cek && (X.state === false || X.bad > 0)) reportFinding(ctx, { code: 'RPT.CALC', severity: 'error', message: `${baslik}: ${cek}`, clause: '', fix: null });
  sectionVerdict(ctx, baslik, { notes: [eksik, cek && !(X.state === false || X.bad > 0) && cek] });
  const known = String(S.fp || '').startsWith(FP);
  if (!known) { const x = tOut('Eski sürümle kaydedilmiş sonuç; güncel girdilere uygunluğu ve güncelliği kontrol edilemedi — GESVERIM ile yeniden hesaplayın.'); D.para(x, 9, { color: '0.6 0.2 0.1' }); sectionVerdict(ctx, baslik, { notes: [x] }); }
  if (known ? yieldStale(S.fp) : !ctx.summary && oldStale(S)) {
    const x = X ? tOut('BAYAT: arazi yerleşimi, tasarım, iklim verisi ya da kayıplar bu hesaptan sonra değişti; aşağıdaki değerler eski girdilere aittir — GESVERIM ile yeniden hesaplayın.') : tOut('BAYAT: tasarım, iklim verisi ya da kayıplar bu hesaptan sonra değişti; aşağıdaki değerler eski girdilere aittir — GESVERIM ile yeniden hesaplayın.');
    D.para(x, 9, { color: '0.6 0.2 0.1' }); reportUnchecked(ctx, x);
  }
  if (S.designId && !ctx.summary) for (const x of diffTexts(designDiffs(S.designId, tOut), layoutGap(S.designId))) { D.para(x, 9, { color: '0.6 0.2 0.1' }); sectionVerdict(ctx, baslik, { notes: [x] }); }
  D.kv([
    [tOut('Sistem / iklim'), `${S.system || '—'} · ${nameOut(S.weather) || '—'}`],
    [tOut('Şebekeye verilen'), tOut('{mwh} MWh/yıl ({yf} kWh/kWp)', { mwh: f(S.E_grid / 1000, 2), yf: f(S.Yf, 0) })],
    ...(X ? [[tOut('Arazi yüzeyi'), `${X.name || '—'}${X.holes ? `; ${tOut('arazi verisi olmayan {n} masa yeri', { n: X.holes })}` : ''}`], [tOut('Düz zemin karşılaştırması'), flatText(X.yf0, X.yf1, tOut)]] : []),
    ['PR / POA', `${pctOut(f(S.PR * 100, 1))} · ${f(S.H_poa, 0)} kWh/m²`],
    ...(S.selfConsumption != null ? [[tOut('Öz tüketim / öz yeterlilik'), `${pctOut(f(S.selfConsumption * 100, 1))} / ${pctOut(f(S.selfSufficiency * 100, 1))}`]] : []),
    [tOut('Hesap zamanı'), dateTimeOut(S.at)],
  ], 8.5, 40);
  D.para(tOut('Ön fizibilite benzetimi; ayrıntılı kayıp şelalesi GESVERIM PDF raporundadır.'), 7.4, { color: '0.3 0.3 0.35' });
}
registerReportSection(reportSection);
