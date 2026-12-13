// GES yıllık verim motoru, kayıp zinciri ve öz tüketim (Dalga 3, pvyield). Saf mantık: src/pv/yield.js, celltemp.js, dcmodel.js,
// inverter.js, selfuse.js, yieldreport.js. Belge: docs/features/pvyield.md
//   GESVERIM, GESVERİM, FVVERIM, PVYIELD, YILLIKVERIM     verim penceresi: sistem (STRING tasarımı ya da kWp/kW), iklim verisi
//                                                         (IKLIMVERISI), düzlem, modeller, kayıplar, öz tüketim; PDF / XLSX / CSV
//   OZTUKETIM, ÖZTÜKETİM, PVSELF                          aynı pencere (öz tüketim bölümü)
// Kalıcılık: extData('pvyield') → .vcad (ayarlar, yük profili Wh tamsayı, son sonuç özeti). DXF'e bir şey yazılmaz.
// ext-api: registerPvYieldProvider ile son sonuç (ya da ctx.run ile yeni hesap) diğer birimlere verilir.
import {
  registerCommand, registerAction, registerMenuItem, registerReportSection, registerPvYieldProvider, getWeather, extData, getHost,
} from '../ext-api.js';
import { runYield, YIELD_DEFAULTS, PVWATTS_LOSSES, combinedLossPct, waterfallGroups } from '../pv/yield.js';
import { TEMP_MODELS, PVSYST_PRESETS, SAPM_PRESETS } from '../pv/celltemp.js';
import { panDiodeHints } from '../pv/dcmodel.js';
import { ondExtras } from '../pv/inverter.js';
import { parseLoadCsv, alignLoad, selfConsumption, profileFromShape, SAMPLE_PROFILES, packLoad, unpackLoad } from '../pv/selfuse.js';
import { yieldReportModel, yieldReportPdf, yieldXlsxSheets, hourlyCsv, fmtTR as f, MONTHS_TR } from '../pv/yieldreport.js';
import { writeXlsx, XLSX_MIME } from '../xlsx.js';
import { pvStore } from './pvstrings.js';
import { pvwStore } from './pvweather.js';
import { elecResult } from './pvelec.js';
import { pvlStore, computeLayout } from './pvlayout.js';

const KEY = 'pvyield';
const VERSION = 1;
let fallback = null;
let last = null; // {res, self, load, at, inputs}

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };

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
let saveTimer = null;
function persist() { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); }

/** STRING tasarımları */
const designs = () => { try { return pvStore().designs || []; } catch { return []; } };
const layouts = () => { try { return pvlStore().layouts || []; } catch { return []; } };
const weatherSets = () => { try { return pvwStore().sets || []; } catch { return []; } };

/**
 * Ayardan benzetim girdileri (DOM'suz; testlerde de kullanılır).
 * @returns {{w, horizon, system, cfg, info:{weatherName, systemName, notes:string[]}}}
 */
export function buildInputs(s = yieldStore()) {
  const notes = [];
  const W = getWeather(s.weatherId ? { id: s.weatherId } : {});
  if (!W?.weather) throw new Error('İklim verisi yok — önce IKLIMVERISI komutuyla EPW / PVGIS / CSV yükleyin');
  // sistem
  let system, systemName, design = null;
  if (s.source === 'design') {
    const ds = designs();
    design = ds.find((d) => d.id === s.designId) || ds[0] || null;
    if (!design) throw new Error('STRING tasarımı yok — STRING komutuyla tasarım oluşturun ya da "basit tanım"ı seçin');
    system = { module: clone(design.module), inverter: clone(design.inverter), config: clone(design.config) };
    if (Array.isArray(system.config?.mppts) === false && system.config) {
      const c = system.config, nM = Math.max(1, Math.min(design.inverter?.nMppt || 1, Math.round(+c.mpptsUsed || design.inverter?.nMppt || 1)));
      system.config = { mppts: Array.from({ length: nM }, (_, i) => ({ ns: c.ns, np: Array.isArray(c.np) ? c.np[Math.min(i, c.np.length - 1)] : c.np })), nInv: c.nInv || 1 };
    }
    systemName = design.name || design.id;
  } else {
    const p = s.simple;
    system = { simple: { Pdc_W: (numv(p.Pdc_kWp) ?? 0) * 1000, Pac_W: (numv(p.Pac_kW) ?? 0) * 1000, gammaPmp_pct: numv(p.gammaPmp_pct), etaNom: (numv(p.etaNom_pct) ?? 96) / 100 } };
    systemName = `Basit tanım ${f(p.Pdc_kWp, 1)} kWp / ${f(p.Pac_kW, 1)} kW`;
  }
  if (s.diode && s.dc.model === 'desoto') system.diode = clone(s.diode);
  // düzlem
  const plane = { ...s.plane };
  let layoutRes = null, layoutRec = null;
  if (s.planeFrom === 'weather' && W.plane) Object.assign(plane, { tilt: W.plane.tilt, surfAz: W.plane.surfAz, model: W.plane.model, albedo: W.plane.albedo, iam: W.plane.iam, horizonDiffuse: W.plane.horizonDiffuse });
  if (s.planeFrom === 'layout' || (s.losses.shadingOn && s.losses.shadingFromLayout)) {
    const ls = layouts();
    layoutRec = ls.find((x) => x.id === s.layoutId) || ls[0] || null;
    if (layoutRec) {
      try { layoutRes = computeLayout(layoutRec).layout; } catch (err) { notes.push(`GES yerleşimi hesaplanamadı: ${err.message}`); }
      if (s.planeFrom === 'layout') {
        if (layoutRec.prm?.mount === 'flat' || numv(layoutRec.prm?.tilt) != null) { plane.tilt = numv(layoutRec.prm?.tilt) ?? plane.tilt; plane.surfAz = numv(layoutRec.prm?.azimuth) ?? plane.surfAz; }
      }
    } else if (s.planeFrom === 'layout') notes.push('GES yerleşimi yok — düzlem ayarı pencereden alındı');
  }
  // kayıplar
  const Ls = s.losses;
  const losses = {
    soiling_pct: Array.isArray(Ls.soilingMonthly) && Ls.soilingMonthly.length === 12 ? Ls.soilingMonthly : Ls.soiling_pct,
    quality_pct: Ls.quality_pct, lid_pct: Ls.lid_pct, degradation_pct_yr: Ls.degradation_pct_yr, year: Ls.year, lifetimeYears: Ls.lifetimeYears,
    mismatch_pct: Ls.mismatch_pct, otherDc_pct: Ls.otherDc_pct, dcWiring_pct: Ls.dcWiring_pct, acWiring_pct: Ls.acWiring_pct, availability_pct: Ls.availability_pct,
    transformer: Ls.transformerOn ? { ...Ls.transformer } : null, shading: null,
  };
  if (design && (Ls.dcFromElec || Ls.acFromElec)) {
    try {
      const er = elecResult(design);
      if (er?.totals && Ls.dcFromElec && er.totals.loss_pct != null) { losses.dcWiring_pct = er.totals.loss_pct; losses.dcWiringSource = 'GESDC kablo hesabı'; }
      if (er?.ac && Ls.acFromElec && er.ac.loss != null && er.ac.P > 0) { losses.acWiring_pct = (100 * er.ac.loss) / er.ac.P; losses.acWiringSource = 'GESDC evirici AC kablosu'; }
    } catch (err) { notes.push(`GESDC kablo kaybı alınamadı: ${err.message}`); }
  }
  if (Ls.shadingOn) {
    if (Ls.shadingFromLayout && layoutRes?.ok && layoutRes.table?.depth > 0 && layoutRes.pitch?.pitch > 0 && layoutRec?.prm?.mount !== 'inplane') {
      losses.shading = { ...Ls.shading, L: layoutRes.table.depth, pitch: layoutRes.pitch.pitch, nRows: layoutRes.rows?.length || Ls.shading.nRows, azimuth: numv(layoutRec.prm?.azimuth) ?? plane.surfAz };
      notes.push(`Sıra gölgesi "${layoutRec.name}" yerleşiminden: L = ${f(losses.shading.L, 2)} m, adım ${f(losses.shading.pitch, 2)} m, ${losses.shading.nRows} sıra`);
    } else losses.shading = { ...Ls.shading };
  }
  const cfg = {
    plane, losses,
    temp: { ...s.temp }, dc: { model: s.dc.model, gamma: numv(s.dc.gamma) },
    inv: { model: s.inv.model, etaNom: numv(s.inv.etaNom) != null ? numv(s.inv.etaNom) / 100 : null, Pthresh_W: numv(s.inv.Pthresh_W), nightLoss_W: numv(s.inv.nightLoss_W) },
  };
  if (cfg.temp.model === 'pvsyst' && PVSYST_PRESETS[cfg.temp.mount]) Object.assign(cfg.temp, PVSYST_PRESETS[cfg.temp.mount]);
  return { w: W.weather, horizon: W.horizon || null, system, cfg, info: { weatherName: W.name, systemName, notes, weatherId: W.id } };
}

/** Yük profili (kayıtlı) */
export const currentLoad = (s = yieldStore()) => (s.self?.load ? unpackLoad(s.self.load) : null);

/** Benzetimi çalıştırır; sonuç bellekte tutulur ve özeti projeye yazılır */
export function runProjectYield(s = yieldStore()) {
  const I = buildInputs(s);
  const res = runYield(I.w, I.system, I.cfg, { horizon: I.horizon });
  res.notes.unshift(...I.info.notes);
  let self = null, loadVals = null;
  const load = currentLoad(s);
  if (load) {
    const al = alignLoad(load, { t: I.w.t, n: I.w.n, stepH: res.stepH, tz: res.tz });
    loadVals = al.values;
    if (al.missing) res.warnings.push(`Yük profilinde ${al.missing} üretim adımının karşılığı yok (0 alındı)`);
    const prod = Float64Array.from(res.hourly.pgrid, (p) => p * res.stepH);
    self = selfConsumption(prod, loadVals, { stepH: res.stepH, exportLimit_kW: numv(s.self.exportLimit_kW), t: I.w.t, tz: res.tz });
  }
  last = { res, self, loadVals, load, at: new Date().toISOString(), info: I.info };
  const A = res.annual;
  s.lastSummary = { at: last.at, weather: I.info.weatherName, system: I.info.systemName, E_grid: A.E_grid, Yf: A.Yf, PR: A.PR, H_poa: A.H_poa, Pstc_W: res.sizes.Pstc_W,
    selfConsumption: self?.selfConsumption ?? null, selfSufficiency: self?.selfSufficiency ?? null };
  persist();
  return last;
}

/** ext-api sağlayıcı yanıtı */
function providerOut(L) {
  if (!L) return null;
  const { res, self } = L;
  return { annual: { ...res.annual }, monthly: res.monthly.map((m) => ({ ...m })), waterfall: res.waterfall.map((x) => ({ ...x })), sizes: { ...res.sizes }, models: { ...res.models },
    self: self ? { E_prod: self.E_prod, E_load: self.E_load, E_self: self.E_self, E_export: self.E_export, E_import: self.E_import, selfConsumption: self.selfConsumption, selfSufficiency: self.selfSufficiency } : null,
    at: L.at, weather: L.info?.weatherName, system: L.info?.systemName };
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
const safeName = (s) => String(s || 'ges').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_').slice(0, 60);

// ---------------- pencere ----------------
function openDlg(focus = null) {
  const H = getHost(), { h } = H;
  const s = yieldStore();
  const body = h('div', { style: 'max-height:72vh;overflow:auto;padding-right:6px', 'data-pvy': 'body' });
  const out = h('div', { 'data-pvy': 'result' });
  const msg = (t, bad = false) => H.toast(t, bad);
  const upd = () => persist();
  const num = (o, k, l, title = null, after = null) => [h('label', { title }, l), h('input', { type: 'number', step: 'any', value: o[k] == null ? '' : String(o[k]), 'data-k': k, style: 'width:8em',
    oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; upd(); if (after) after(); } })];
  const sel = (o, k, l, opts, rebuild = false, title = null) => [h('label', { title }, l), h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; upd(); if (rebuild) render(); } },
    ...opts.map(([v, t]) => h('option', { value: String(v ?? ''), selected: String(o[k] ?? '') === String(v ?? '') }, t)))];
  const chk = (o, k, l, rebuild = true) => h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; upd(); if (rebuild) render(); } }), l);
  const sec = (t) => h('div', { style: 'font-weight:700;margin-top:10px' }, t);
  const grid = (...xs) => h('div', { class: 'prop-grid' }, ...xs.flat());

  const loadPan = async () => {
    const x = await pickFile('.pan,.PAN', [{ name: 'PAN modül dosyası', extensions: ['pan', 'PAN'] }]);
    if (!x) return;
    try { const d = panDiodeHints(x.data); if (!(d.Rsh > 0 && d.gamma > 0)) throw new Error('RShunt / Gamma bulunamadı'); s.diode = { ...d, src: x.name }; s.dc.model = 'desoto'; upd(); msg(`Tek diyot değerleri alındı (${x.name})`); } catch (err) { msg(`PAN okunamadı: ${err.message}`, true); }
    render();
  };
  const loadOnd = async () => {
    const x = await pickFile('.ond,.OND', [{ name: 'OND evirici dosyası', extensions: ['ond', 'OND'] }]);
    if (!x) return;
    const e = ondExtras(x.data);
    if (e.Pthresh_W == null && e.nightLoss_W == null) { msg('OND dosyasında başlama eşiği / gece tüketimi bulunamadı', true); return; }
    if (e.Pthresh_W != null) s.inv.Pthresh_W = e.Pthresh_W;
    if (e.nightLoss_W != null) s.inv.nightLoss_W = e.nightLoss_W;
    upd(); msg('Evirici eşik / gece tüketimi alındı'); render();
  };
  const loadCsv = async () => {
    const x = await pickFile('.csv,.txt,.tsv', [{ name: 'Yük profili (CSV)', extensions: ['csv', 'txt', 'tsv'] }]);
    if (!x) return;
    try {
      const L = parseLoadCsv(asText(x.data), { tz: getWeather()?.site?.tz ?? 3 });
      L.name = x.name;
      s.self.load = packLoad(L); upd();
      msg(`Yük profili yüklendi: ${f(L.annual_kWh / 1000, 2)} MWh/yıl${L.warnings.length ? ' — ' + L.warnings.join('; ') : ''}`, !!L.warnings.length);
    } catch (err) { msg(`Yük profili okunamadı: ${err.message}`, true); }
    render();
  };

  const render = () => {
    const parts = [];
    // sistem
    const ds = designs();
    parts.push(sec('Sistem'), grid(
      ...sel(s, 'source', 'Tanım', [['design', 'STRING tasarımı (modül + evirici + düzen)'], ['simple', 'Basit: kWp / kW (PVWatts)']], true),
      ...(s.source === 'design'
        ? ds.length ? sel(s, 'designId', 'Tasarım', ds.map((d) => [d.id, `${d.name || d.id}`]), true) : [h('div', { class: 'bad', style: 'grid-column:1/-1' }, 'STRING tasarımı yok — STRING komutuyla oluşturun')]
        : [...num(s.simple, 'Pdc_kWp', 'DC kurulu güç [kWp]'), ...num(s.simple, 'Pac_kW', 'AC güç [kW]'), ...num(s.simple, 'gammaPmp_pct', 'γ Pmp [%/K]'), ...num(s.simple, 'etaNom_pct', 'Evirici anma verimi [%]')])));
    // iklim
    const sets = weatherSets();
    parts.push(sec('İklim verisi'), sets.length
      ? grid(...sel(s, 'weatherId', 'Veri', [['', 'etkin veri (IKLIMVERISI)'], ...sets.map((x) => [x.id, x.name])]))
      : h('div', { class: 'bad' }, 'İklim verisi yok — IKLIMVERISI ile EPW / PVGIS TMY / CSV yükleyin.'),
    h('div', { class: 'actions', style: 'justify-content:flex-start' }, h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('IKLIMVERISI') }, 'İklim verisi penceresi…')));
    // düzlem
    const P = s.plane;
    parts.push(sec('Düzlem'), grid(...sel(s, 'planeFrom', 'Kaynak', [['weather', 'İklim penceresinin POA ayarı'], ['layout', 'GES yerleşimi (eğim, azimut)'], ['manual', 'Elle']], true),
      ...(s.planeFrom !== 'weather' && layouts().length ? sel(s, 'layoutId', 'Yerleşim', layouts().map((x) => [x.id, x.name]), true) : []),
      ...(s.planeFrom === 'manual' ? [...num(P, 'tilt', 'Eğim β [°]'), ...num(P, 'surfAz', 'Azimut [°] (güney 180)'), ...num(P, 'albedo', 'Albedo'),
        ...sel(P, 'model', 'Gök modeli', [['perez', 'Perez 1990'], ['haydavies', 'Hay-Davies'], ['isotropic', 'İzotropik']]),
        ...sel(P, 'iam', 'IAM', [['ashrae', 'ASHRAE'], ['martin_ruiz', 'Martin-Ruiz'], ['physical', 'Fizik (Fresnel)'], ['none', 'yok']])] : [])));
    // modeller
    const T = s.temp;
    const tFields = T.model === 'faiman' ? [...num(T, 'u0', 'U0 [W/m²K]'), ...num(T, 'u1', 'U1 [W·s/m³K]')]
      : T.model === 'pvsyst' ? [...sel(T, 'mount', 'Montaj', [['', 'elle Uc/Uv'], ...Object.entries(PVSYST_PRESETS).map(([k, v]) => [k, `${v.label} (Uc ${v.uc})`])], true), ...(T.mount ? [] : [...num(T, 'uc', 'Uc [W/m²K]'), ...num(T, 'uv', 'Uv [W·s/m³K]')])]
        : T.model === 'sapm' ? sel(T, 'preset', 'Montaj', Object.entries(SAPM_PRESETS).map(([k, v]) => [k, v.label]))
          : num(T, 'noct', 'NOCT [°C]');
    parts.push(sec('Modeller'), grid(
      ...sel(T, 'model', 'Hücre sıcaklığı', Object.entries(TEMP_MODELS), true), ...tFields,
      ...(s.source === 'design' ? sel(s.dc, 'model', 'DC model', [['pvwatts', 'PVWatts (Pmax, γ)'], ['desoto', 'Tek diyot De Soto (veri sayfası / PAN)']], true) : []),
      ...num(s.dc, 'gamma', 'γ (PVWatts) [1/K] (boş: katalog)', 'ör. −0,0037'),
      ...(s.source === 'design' ? sel(s.inv, 'model', 'Evirici', [['curve', 'Verim eğrisi (OND / katalog)'], ['pvwatts', 'PVWatts bağıntısı'], ['flat', 'Sabit (Avrupa verimi)']], true) : []),
      ...num(s.inv, 'etaNom', 'Evirici verimi [%] (PVWatts / sabit; boş: katalog)'),
      ...num(s.inv, 'Pthresh_W', 'Başlama eşiği [W] (evirici başına)'), ...num(s.inv, 'nightLoss_W', 'Gece tüketimi [W] (evirici başına)')),
    h('div', { class: 'actions', style: 'justify-content:flex-start' },
      h('button', { class: 'btn small', type: 'button', 'data-act': 'pan', onclick: loadPan, title: 'PAN dosyasından RSerie, RShunt, Gamma, NCelS — De Soto modeli için' }, s.diode ? `PAN: ${s.diode.src || 'yüklü'} ✓` : 'PAN tek diyot değerleri…'),
      ...(s.diode ? [h('button', { class: 'btn small', type: 'button', onclick: () => { s.diode = null; upd(); render(); } }, 'PAN değerlerini kaldır')] : []),
      h('button', { class: 'btn small', type: 'button', 'data-act': 'ond', onclick: loadOnd }, 'OND eşik / gece tüketimi…')));
    // kayıplar
    const Ls = s.losses;
    parts.push(sec('Kayıplar'), grid(
      ...num(Ls, 'soiling_pct', 'Kirlenme [%]', 'Aylık değer için aşağıdaki alana 12 değer girin'),
      h('label', {}, 'Aylık kirlenme [%] (12 değer)'), h('input', { type: 'text', 'data-k': 'soilingMonthly', value: Array.isArray(Ls.soilingMonthly) ? Ls.soilingMonthly.join('; ') : '', placeholder: 'boş: sabit',
        onchange: (e) => { const a = e.target.value.split(/[;\s]+/).filter(Boolean).map((x) => numv(x)); Ls.soilingMonthly = a.length === 12 && a.every((x) => x != null) ? a : null; if (e.target.value.trim() && !Ls.soilingMonthly) msg('12 sayı girin (; ile ayrılmış)', true); upd(); } }),
      ...num(Ls, 'quality_pct', 'Modül kalitesi [%] (− kazanç)'), ...num(Ls, 'lid_pct', 'LID [%]'), ...num(Ls, 'mismatch_pct', 'Uyumsuzluk [%]'), ...num(Ls, 'otherDc_pct', 'Diğer DC [%]'),
      ...num(Ls, 'degradation_pct_yr', 'Yaşlanma [%/yıl]'), ...num(Ls, 'year', 'Benzetim yılı'), ...num(Ls, 'availability_pct', 'Kullanılamazlık [%]'),
      chk(Ls, 'dcFromElec', 'DC kablo kaybı GESDC hesabından (STRING tasarımında)'), ...(Ls.dcFromElec && s.source === 'design' ? [] : num(Ls, 'dcWiring_pct', 'DC kablo kaybı STC [%]')),
      chk(Ls, 'acFromElec', 'AC kablo kaybı GESDC evirici AC kablosundan'), ...(Ls.acFromElec && s.source === 'design' ? [] : num(Ls, 'acWiring_pct', 'AC kablo kaybı (anma) [%]')),
      chk(Ls, 'shadingOn', 'Sıra gölgesi (rowshade)'),
      ...(Ls.shadingOn ? [chk(Ls, 'shadingFromLayout', 'Masa derinliği / adım / sıra sayısı GES yerleşiminden'),
        ...(Ls.shadingFromLayout && layouts().length ? [] : [...num(Ls.shading, 'L', 'Masa derinliği L [m] (eğik)'), ...num(Ls.shading, 'pitch', 'Sıra adımı [m]'), ...num(Ls.shading, 'nRows', 'Sıra sayısı')]),
        ...sel(Ls.shading, 'mode', 'Elektriksel etki', [['linear', 'Doğrusal (yalnız ışınım)'], ['bypass', 'Baypas blokları (adım işlevi)']], true),
        ...(Ls.shading.mode === 'bypass' ? num(Ls.shading, 'nBlocks', 'Eğim yönünde baypas bloğu sayısı') : [])] : []),
      chk(Ls, 'transformerOn', 'Trafo kaybı'),
      ...(Ls.transformerOn ? [...num(Ls.transformer, 'Sn_kVA', 'Trafo Sn [kVA]'), ...num(Ls.transformer, 'P0_W', 'Boşta kayıp P0 [W]'), ...num(Ls.transformer, 'Pk_W', 'Yük kaybı Pk [W]'),
        ...num(Ls.transformer, 'cosphi', 'cos φ'), ...sel(Ls.transformer, 'energized', 'Enerjili', [['always', 'sürekli (gece de)'], ['production', 'yalnız üretimde']])] : [])),
    h('div', { class: 'actions', style: 'justify-content:flex-start' },
      h('button', { class: 'btn small', type: 'button', title: `PVWatts v5 varsayılanları: toplam %${f(combinedLossPct(PVWATTS_LOSSES), 2)}`, onclick: () => {
        Object.assign(Ls, { soiling_pct: PVWATTS_LOSSES.soiling, soilingMonthly: null, mismatch_pct: PVWATTS_LOSSES.mismatch, lid_pct: PVWATTS_LOSSES.lid, quality_pct: PVWATTS_LOSSES.nameplate, availability_pct: PVWATTS_LOSSES.availability,
          dcWiring_pct: PVWATTS_LOSSES.wiring, dcFromElec: false, otherDc_pct: PVWATTS_LOSSES.connections + PVWATTS_LOSSES.shading, degradation_pct_yr: 0, acWiring_pct: 0, acFromElec: false });
        upd(); render();
      } }, 'PVWatts kayıp varsayılanları')));
    // öz tüketim
    const S = s.self, load = currentLoad(s);
    parts.push(sec('Öz tüketim'), h('div', { class: 'muted', style: 'font-size:11px' }, 'Saatlik (ya da 15 dk) yük profili CSV: tek sütun değer, zaman + değer ya da tarih + saat + değer; 24 değer tipik gün, 288 değer aylık tipik günler. Birim başlıktan (kWh, kW, W) okunur.'),
      h('div', { 'data-pvy': 'load' }, load ? `Yük: ${load.name || 'profil'}${load.sample ? ' (KURGUSAL örnek)' : ''} — ${f(load.annual_kWh / 1000, 2)} MWh/yıl, tepe ${f(load.peak_kW, 1)} kW, ${load.n} değer` : 'Yük profili yok.'),
      grid(...num(S, 'exportLimit_kW', 'İhracat sınırı [kW] (boş: yok)'), ...sel(S, 'sampleShape', 'Örnek biçim', Object.entries(SAMPLE_PROFILES).map(([k, v]) => [k, v.label])), ...num(S, 'sampleAnnual_kWh', 'Örnek yıllık tüketim [kWh]')),
      h('div', { class: 'actions', style: 'justify-content:flex-start' },
        h('button', { class: 'btn small', type: 'button', 'data-act': 'loadcsv', onclick: loadCsv }, 'Yük profili CSV…'),
        h('button', { class: 'btn small', type: 'button', 'data-act': 'sample', onclick: () => { try { const L = profileFromShape({ annual_kWh: numv(S.sampleAnnual_kWh) ?? 0, shape: S.sampleShape, tz: getWeather()?.site?.tz ?? 3 }); s.self.load = packLoad(L); upd(); render(); } catch (err) { msg(err.message, true); } } }, 'Örnek profil üret (kurgusal)'),
        ...(load ? [h('button', { class: 'btn small', type: 'button', onclick: () => { s.self.load = null; upd(); render(); } }, 'Yükü kaldır')] : [])));
    parts.push(h('div', { class: 'actions', style: 'justify-content:flex-start;margin-top:10px' }, h('button', { class: 'btn primary', type: 'button', 'data-act': 'run', onclick: calc }, 'Hesapla')), out);
    body.replaceChildren(...parts);
    if (focus === 'self') { body.querySelector?.('[data-pvy="load"]')?.scrollIntoView?.(); focus = null; }
    if (last) showResult();
  };

  const calc = () => {
    out.replaceChildren(h('div', { class: 'muted' }, 'Hesaplanıyor…'));
    setTimeout(() => {
      try { runProjectYield(s); showResult(); } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    }, 10);
  };
  const exportPdf = async () => {
    try {
      const model = yieldReportModel(last.res, last.self, { project: H.project?.()?.name || '', weatherName: last.info.weatherName, systemName: last.info.systemName, date: new Date().toISOString().slice(0, 10), loadName: last.load?.name, loadSample: last.load?.sample });
      const bytes = await yieldReportPdf(model, last.res);
      await H.saveBlob(`${safeName(last.info.systemName)}_yillik_verim.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
    } catch (err) { msg(`PDF oluşturulamadı: ${err.message}`, true); }
  };
  const exportXlsx = async () => {
    try {
      const bytes = writeXlsx(yieldXlsxSheets(last.res, last.self, null, { hourlyLoad: last.loadVals }), { title: 'GES yıllık verim' });
      await H.saveBlob(`${safeName(last.info.systemName)}_yillik_verim.xlsx`, new Blob([bytes], { type: XLSX_MIME }), XLSX_MIME, [{ name: 'Excel çalışma kitabı', extensions: ['xlsx'] }]);
    } catch (err) { msg(`XLSX oluşturulamadı: ${err.message}`, true); }
  };
  const exportCsv = async () => {
    try { await H.saveBlob(`${safeName(last.info.systemName)}_saatlik.csv`, new Blob([hourlyCsv(last.res, last.loadVals)], { type: 'text/csv' }), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]); } catch (err) { msg(`CSV yazılamadı: ${err.message}`, true); }
  };

  const showResult = () => {
    const { res, self } = last, A = res.annual, Z = res.sizes;
    const mx = Math.max(1e-9, ...res.monthly.map((m) => m.E_grid));
    const bars = h('div', { style: 'display:flex;align-items:flex-end;gap:3px;height:90px;margin:6px 0', 'data-pvy': 'bars' },
      ...res.monthly.map((m) => h('div', { title: `${MONTHS_TR[m.month - 1]}: ${f(m.E_grid / 1000, 2)} MWh · PR %${f(m.PR * 100, 1)}`, style: 'flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%' },
        h('div', { style: `width:100%;background:#f2b233;height:${Math.max(0, (100 * m.E_grid) / mx).toFixed(1)}%` }), h('div', { style: 'font-size:9px' }, MONTHS_TR[m.month - 1]))));
    const wf = res.waterfall.filter((x) => x.start || Math.abs(x.loss) > 1e-6);
    const E0 = res.waterfall[0].kWh || 1;
    const wfTable = h('table', { class: 'tbl', style: 'font-size:11px;width:100%', 'data-pvy': 'waterfall' },
      h('tr', {}, h('th', {}, 'Kalem'), h('th', {}, 'Kayıp kWh'), h('th', {}, '%'), h('th', {}, ''), h('th', {}, 'Sonra kWh')),
      ...wf.map((x) => h('tr', {}, h('td', {}, x.label), h('td', { style: 'text-align:right' }, x.start ? '' : f(x.loss, 0)), h('td', { style: 'text-align:right' }, x.start ? '' : f(x.pct, 2)),
        h('td', { style: 'width:30%' }, h('div', { style: `height:8px;background:${x.start ? '#7aa7d8' : x.loss >= 0 ? '#d65c4d' : '#4cae66'};width:${Math.min(100, (100 * Math.abs(x.start ? x.kWh : x.loss)) / E0 * (x.start ? 1 : 4)).toFixed(1)}%` })),
        h('td', { style: 'text-align:right' }, f(x.kWh, 0)))),
      h('tr', {}, h('td', {}, h('b', {}, 'Şebekeye verilen')), h('td', { style: 'text-align:right' }, f(E0 - A.E_grid, 0)), h('td', { style: 'text-align:right' }, f(100 * (1 - A.E_grid / E0), 2)), h('td', {}), h('td', { style: 'text-align:right' }, h('b', {}, f(A.E_grid, 0)))));
    const g = waterfallGroups(res.waterfall);
    out.replaceChildren(
      h('div', { style: 'font-weight:700;margin-top:8px', 'data-pvy': 'summary' }, `Şebekeye ${f(A.E_grid / 1000, 2)} MWh/yıl · ${f(A.Yf, 0)} kWh/kWp · PR %${f(A.PR * 100, 1)}`),
      h('div', {}, `${f(Z.Pstc_W / 1000, 2)} kWp / ${f(Z.Pac_W / 1000, 2)} kW (DC/AC ${f(Z.dcac, 2)}) · GHI ${f(A.H_ghi, 0)} · POA ${f(A.H_poa, 0)} kWh/m² · DC ${f(A.E_dc / 1000, 2)} MWh · AC ${f(A.E_ac / 1000, 2)} MWh · kırpma ${f(A.clipHours, 0)} h · T hücre maks. ${f(A.tcMax, 1)} °C`),
      h('div', { class: 'muted', style: 'font-size:11px' }, `Kayıp grupları: ${Object.entries(g).map(([k, v]) => `${k} ${f(v / 1000, 2)} MWh`).join(' · ')}`),
      bars, wfTable,
      ...(self ? [h('div', { style: 'font-weight:700;margin-top:8px', 'data-pvy': 'self' }, `Öz tüketim %${f(self.selfConsumption * 100, 1)} · öz yeterlilik %${f(self.selfSufficiency * 100, 1)}`),
        h('div', {}, `Tüketim ${f(self.E_load / 1000, 2)} MWh · öz tüketilen ${f(self.E_self / 1000, 2)} · ihracat ${f(self.E_export / 1000, 2)} · ithalat ${f(self.E_import / 1000, 2)} MWh${self.E_curtailed > 0 ? ` · kısılan ${f(self.E_curtailed / 1000, 2)} MWh` : ''}${last.load?.sample ? ' — KURGUSAL örnek profil' : ''}`)] : []),
      ...res.warnings.map((t) => h('div', { class: 'bad', style: 'font-size:11px' }, '⚠ ' + t)),
      ...res.notes.map((t) => h('div', { class: 'muted', style: 'font-size:11px' }, '• ' + t)),
      h('div', { class: 'actions', style: 'justify-content:flex-start' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', onclick: exportPdf }, 'PDF rapor'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'xlsx', onclick: exportXlsx }, 'XLSX'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'csv', onclick: exportCsv }, 'Saatlik CSV')));
  };

  render();
  return H.openDlg((fr, resolve, close) => {
    fr.append(h('h2', {}, 'GES yıllık verim, kayıp zinciri ve öz tüketim'), body,
      h('p', { class: 'note' }, 'Ön fizibilite benzetimi — iklim, katalog ve kayıp varsayımlarına bağlıdır; bankaya sunulabilir enerji raporu yerine geçmez.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}

registerCommand(['GESVERIM', 'GESVERİM', 'FVVERIM', 'PVYIELD', 'YILLIKVERIM'], 'pvyield');
registerAction('pvyield', () => openDlg());
registerCommand(['OZTUKETIM', 'ÖZTÜKETİM', 'PVSELF'], 'pvselfuse');
registerAction('pvselfuse', () => openDlg('self'));
registerMenuItem({ label: 'GES yıllık verim ve öz tüketim…', kbd: 'GESVERIM', run: () => getHost().editor.run('GESVERIM') });

// ---------------- elektrik hesap raporu ----------------
/** Rapor bölümü: son verim özeti (projede kayıtlıysa) */
export function reportSection(D, ctx = {}) {
  const S = ctx.summary || getHost()?.project?.()?.ext?.[KEY]?.lastSummary;
  if (!S || !(S.E_grid != null)) return;
  D.heading('GES yıllık enerji verimi (GESVERIM)', 2);
  D.kv([
    ['Sistem / iklim', `${S.system || '—'} · ${S.weather || '—'}`],
    ['Şebekeye verilen', `${f(S.E_grid / 1000, 2)} MWh/yıl (${f(S.Yf, 0)} kWh/kWp)`],
    ['PR / POA', `%${f(S.PR * 100, 1)} · ${f(S.H_poa, 0)} kWh/m²`],
    ...(S.selfConsumption != null ? [['Öz tüketim / öz yeterlilik', `%${f(S.selfConsumption * 100, 1)} / %${f(S.selfSufficiency * 100, 1)}`]] : []),
    ['Hesap zamanı', String(S.at || '').replace('T', ' ').slice(0, 16)],
  ], 8.5, 40);
  D.para('Ön fizibilite benzetimi; ayrıntılı kayıp şelalesi GESVERIM PDF raporundadır.', 7.4, { color: '0.3 0.3 0.35' });
}
registerReportSection(reportSection);
