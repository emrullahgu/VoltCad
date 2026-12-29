// OG kablo ampasitesi (IEC 60287, OGKABLO) ve trafo ısıl yaşlanma (IEC 60076-7, TRAFOYASLANMA) pencereleri, Hesap sekmesi
// türleri, elektrik hesap raporu bölümü ve "thermeq" kural paketi (OG.AMPASITE, OG.KABLO, TRAFO.ISIL).
// Hesap çekirdeği DOM'suzdur: src/mvcable/iec60287.js, src/net/txaging.js, src/rules/mvcable.js.
// Durum proje eklenti verisinde (project.ext.thermeq → .vcad) saklanır. Belge: docs/features/thermeq.md
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import { R as RULES_STATE, runCheck as runRuleCheck } from './rules.js';
import { lossState } from './losses.js';
import { computeProject, noPower } from '../panel.js';
import {
  rateCable, neherMcGrath, conductorTemperature, INSULATIONS, JACKETS, DUCTS, AIR, FORMATIONS, INSTALLS, BONDINGS, REFS as CREFS, DEFAULT_INSTALL, t4MethodText, lfAlan,
} from '../mvcable/iec60287.js';
import { simulateCycle, maxProfileScale, agingChartSvg, agingCsv, COOLING, LIMITS, LOADING_TYPES, PAPERS, SAMPLE_PROFILE, isSampleProfile, REFS as TREFS, refTemp } from '../net/txaging.js';
import { transformerLossRatio } from '../net/sources.js';
import { lineChecks } from '../mvcable/checks.js';
import { untouchedStudy, DEFAULT_SAMPLE, PACK, lineFindings, cableLoad, setTxInputResolver, agingUnknown, agingOk } from '../rules/mvcable.js';
import SAMPLES from '../../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };
// t yerel değişken adlarıyla çakışmasın diye tUi; iec60287 etiketleri N_ işaretli kaynak metindir
import { t as tUi, tOut as tOutDoc } from '../i18n.js';
import { alanDenetimi, sayi } from '../karar.js';
import { csvRow } from '../csvout.js';
import { toOut } from '../i18nout.js';
import { sectionFailed, sectionErrors, reportFinding } from '../rules/calcfind.js';
import { isLightTheme } from '../ui/theme.js';
const tLabels = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, tUi(v)]));
import { t, tOut, N_, numLocale, getOutLang, decimalSep } from '../i18n.js';
import { tData } from '../i18n-data.js';

const KEY = 'thermeq';
let fallback = null;
const clone = (o) => JSON.parse(JSON.stringify(o));
const fmt = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
// rapor (çıktı dili)
const fmtOut = (v, d = 1) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d }));

export const SAMPLE_CABLES = SAMPLES.cables;

function newStudy(i = 1) {
  const s = SAMPLE_CABLES.find((c) => c.id === DEFAULT_SAMPLE) || SAMPLE_CABLES[0];
  const { id, name, ...cable } = s;
  return { id: `og${Date.now().toString(36)}${i}`, name: tOut('OG kablo {i}', { i }), sample: id, cable: clone(cable), inst: { ...DEFAULT_INSTALL }, Iload: '', sys: {}, nm: { LF: 1, delta: 0.0018 } };
}
function defaultTx() {
  return { enabled: false, useSource: true, Sr: '', peakKVA: '', input: { profile: SAMPLE_PROFILE.slice(), ambient: 20, params: { cooling: 'ONAN', R: '', dThetaOr: 60, dThetaHr: '', H: 1.1, gr: 20 }, paper: 'normal', trafoClass: 'dist', loading: 'normal', Dt: 1 } };
}

/** Proje kapsamlı durum (.vcad) — eksik alanları tamamlar */
export function thermState() {
  const H = getHost();
  const def = { studies: [], active: 0, tx: defaultTx(), report: false };
  const st = H?.project?.() ? extData(KEY, def) : (fallback ||= def);
  if (!Array.isArray(st.studies)) st.studies = [];
  if (!st.studies.length) st.studies.push(newStudy(1));
  st.active = Math.min(Math.max(0, +st.active || 0), st.studies.length - 1);
  for (const s of st.studies) { s.inst ||= {}; s.sys ||= {}; /* eksik kurulum alanı burada doldurulmaz: hesap varsayılanı alır ve kabul olarak yazar */ s.nm ||= { LF: 1, delta: 0.0018 }; s.cable ||= clone(newStudy().cable); s.cable.screen ||= { mat: 'Cu', type: 'wire', A: 16, t: 0.8 }; }
  const d = defaultTx();
  st.tx = { ...d, ...(st.tx || {}) };
  st.tx.input = { ...d.input, ...(st.tx.input || {}) };
  st.tx.input.params = { ...d.input.params, ...(st.tx.input.params || {}) };
  if (!Array.isArray(st.tx.input.profile) || st.tx.input.profile.length !== 24) st.tx.input.profile = SAMPLE_PROFILE.slice();
  return st;
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } refreshRules(); }, 250); };
function refreshRules() { try { if (RULES_STATE?.everRun) runRuleCheck({ quiet: true }); } catch (err) { console.warn('Kural denetimi', err); } }

// kural paketi (TRAFO.ISIL: benzetim girdisi kaynak trafosu / proje yüküyle tamamlanır)
setTxInputResolver((tx) => txInput(tx));
if (!getPack(PACK.id)) registerPack(PACK);

// ---------------------------------------------------------------- proje verisinden trafo girdileri
/** Kaynak trafosu (proje kaynağı + KAYIPRAPOR P0) ve proje tepe yükü → R ve K ölçeği */
export function projectTxData() {
  const P = getHost()?.project?.() || {};
  let ls = {};
  try { ls = lossState(); } catch { ls = {}; }
  const lr = transformerLossRatio(P.source || {}, ls);
  let Sload = null;
  const noP = (P.list || []).flatMap((pn) => noPower(pn).map((c) => `${pn.name}/${c.no}`));
  try {
    const list = P.list || [];
    if (list.length) {
      const res = computeProject(list, P.source || null);
      let S = 0;
      for (const pn of list) { if (pn.parent) continue; const r = res.get(pn.name); if (r?.Pt > 0) S += r.Pt / Math.max(0.05, r.cos || 1); }
      Sload = S > 0 ? S : null;
    }
  } catch { Sload = null; }
  return { ...lr, Sload, noP };
}
/** Benzetim girdisi: kaynaktan R ve tepe yük (useSource), aksi halde kullanıcı alanları */
export function txInput(tx, pd = null) {
  const inp = clone(tx.input), poz = { bos: true, acik: true };
  inp._hata = alanDenetimi([[tx.Sr, 'Sr (kVA)', 0, 1e6, poz], [tx.peakKVA, `${t('Tepe yük (boş: proje{v})', { v: '' })} [kVA]`, 0, 1e6, poz],
    ...(inp.profile || []).map((v, i) => [+v > 0 ? v : '', `K (${String(i).padStart(2, '0')}:00)`, 0, 100, poz])]); // tepe yüke ölçeklenen profilde tek saatin 1e12'si öbür saatleri 0'a indirirdi; −5 kaynak trafosuna dönmez, 1e12 yükü %0'a indirmez
  const d = pd || (tx.useSource ? projectTxData() : {});
  if (tx.useSource && !(+inp.params.R > 0) && d.R > 0) inp.params.R = d.R;
  const Sr = +tx.Sr > 0 ? +tx.Sr : d.Sr;
  const Spk = +tx.peakKVA > 0 ? +tx.peakKVA : (tx.useSource ? d.Sload : null);
  if (tx.useSource && !(+tx.peakKVA > 0) && d.noP?.length) inp._hata.push(t('Gücü girilmemiş devreler: {list}. Proje tepe yükü eksik: güçleri PANO cetvelinde girin ya da tepe yükü elle yazın', { list: d.noP.join(', ') }));
  if (isSampleProfile(inp.profile)) inp._sample = true; // kurgusal profil yargı üretmez; tepe yüke ölçeklemek öteki saatleri gerçek yapmaz
  if (Sr > 0 && Spk > 0 && inp.profile?.length && inp.profile.every((v) => sayi(v) === 0)) inp._hata.push(t('K profilinin bütün saatleri 0: {v} kVA tepe yük profile dağıtılamaz, en az bir saate 0\'dan büyük K girin', { v: fmt(Spk, 0) }));
  else if (Sr > 0 && Spk > 0 && inp.profile) { const pk = Math.max(...inp.profile.map(Number)) || 1; const k = Spk / Sr / pk; inp.profile = inp.profile.map((v) => (v === '' || v == null ? v : +v * k)); inp._scaled = { Sr, Spk, k }; } // boş saat 0 yük olmaz, hesap bildirir
  return inp;
}

// ---------------------------------------------------------------- ortak form yardımcıları
function numField(h, obj, k, { onChange, step = 'any', min, title, placeholder, w = 80 } = {}) {
  return h('input', { type: 'number', step, ...(min != null ? { min } : {}), title: title || '', placeholder: placeholder || '', value: obj[k] ?? '', style: `width:${w}px`, 'data-k': k, onchange: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; onChange?.(); } });
}
function selField(h, obj, k, opts, onChange) {
  const s = h('select', { 'data-k': k, onchange: (e) => { obj[k] = e.target.value; onChange?.(); } }, ...Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: String(obj[k]) === v }, typeof l === 'string' ? l : l.label)));
  return s;
}
/** SVG metnini DOM düğümüne çevirir (innerHTML kullanmadan) */
function svgNode(str) {
  if (!str || typeof DOMParser === 'undefined') return null;
  const d = new DOMParser().parseFromString(str, 'image/svg+xml');
  return document.importNode(d.documentElement, true);
}
const row2 = (h, label, input, unit = '') => [h('label', {}, label), h('span', {}, input, unit ? ` ${unit}` : '')];

// ---------------------------------------------------------------- OGKABLO
function cableResultView(h, s) {
  const r = rateCable(s.cable, s.inst);
  if (!r.ok) return h('div', { class: 'bad', 'data-og': 'err' }, ...r.errors.map((e) => h('div', {}, e)));
  const nm = neherMcGrath(r, { LF: s.nm?.LF, delta: s.nm?.delta, rho: r.inst.rhoSoil, L: r.inst.L });
  const IL = +s.Iload > 0 ? +s.Iload : null;
  const thL = IL ? conductorTemperature(s.cable, s.inst, IL) : null, L = cableLoad(s, r);
  const tr = (a, b) => h('tr', {}, h('td', {}, a), h('td', { style: 'text-align:right' }, b));
  const tt = h('table', { class: 'count-table', style: 'font-size:11px', 'data-og': 'res' }, h('tbody', {},
    tr(t('Sürekli akım I (IEC 60287)'), h('b', {}, `${fmt(r.I, 0)} A`)),
    tr(t('R′ (DC, {v} °C)', { v: r.thetaMax }), `${fmt(r.Rdc * 1e6, 2)} µΩ/m`), tr('ys / yp', `${fmt(r.ys, 4)} / ${fmt(r.yp, 4)}`), tr(t('R (AC)'), `${fmt(r.R * 1e6, 2)} µΩ/m`),
    tr(t('Wd (dielektrik)'), `${fmt(r.WdCalc, 3)} W/m${r.wdIncluded ? '' : t(' (ihmal — U0 eşiği altında)')}`),
    tr(t('Wc (iletken)'), `${fmt(r.Wc, 2)} W/m`), tr('λ1 = λ1′ + λ1″', `${fmt(r.lambda1, 4)} (${fmt(r.lambda1p, 4)} + ${fmt(r.lambda1pp, 4)})`), tr(t('λ2 (zırh)'), fmt(r.lambda2, 4)),
    tr('T1 / T2 / T3', `${fmt(r.T1, 3)} / ${fmt(r.T2, 3)} / ${fmt(r.T3, 3)} K·m/W`), tr(`T4 (${t4MethodText(r, t)})`, `${fmt(r.T4, 3)} K·m/W${r.T4parts?.T4a != null ? ` = ${fmt(r.T4parts.T4a, 3)} + ${fmt(r.T4parts.T4b, 3)} + ${fmt(r.T4parts.T4c, 3)}` : ''}`),
    tr(t('Ekran sıcaklığı θs'), `${fmt(r.thetaS, 1)} °C`), tr(t('Dış yüzey θe'), `${fmt(r.thetaE, 1)} °C`),
    nm ? tr(`Neher-McGrath (LF = ${fmt(nm.LF, 2)}, F = ${fmt(nm.F, 2)})`, `${fmt(nm.I, 0)} A (${nm.diffPct >= 0 ? '+' : ''}${fmt(nm.diffPct, 1)} %)`) : null,
    IL ? tr(t('Yük {IL} A\'de iletken sıcaklığı', { IL: fmt(IL, 0) }), h('span', { class: L.ok === false ? 'bad' : L.ok ? 'ok' : '' }, thL == null ? '> 400 °C' : t('{thL} °C (%{IL} yük)', { thL: fmt(thL, 1), IL: fmt(IL / r.I * 100, 0) }))) : null));
  const line = lineChecks(s, r).map((q) => h('div', { class: q.ok ? 'ok' : q.ok === false || q.invalid ? 'bad' : '', style: `font-size:11px${q.ok == null && !q.invalid ? ';color:var(--unchecked)' : ''}`, 'data-line': q.key }, q.ok == null || q.invalid ? q.text : `${q.text} — ${q.ok ? t('UYGUN') : t('UYGUN DEĞİL')}`));
  const kabul = r.assumptions.length ? h('div', { class: 'note', 'data-og': 'kabul' }, t('Kabuller: {v}', { v: r.assumptions.join('; ') })) : null;
  const lf = r.install === 'air' ? [] : alanDenetimi(lfAlan(s.nm?.LF));
  return h('div', {}, tt, ...lf.map((e) => h('div', { class: 'bad' }, e)), L.invalid ? h('div', { class: 'bad' }, L.text) : L.ok != null ? h('div', { class: L.ok ? 'ok' : 'bad', 'data-og': 'yuk' }, `${L.line} — ${L.ok ? t('UYGUN') : t('UYGUN DEĞİL')}`) : L.text ? h('div', { style: 'color:var(--unchecked)', 'data-og': 'yuk' }, L.text) : null, ...line, kabul, ...r.warnings.map((w) => h('div', { class: 'note' }, t('Uyarı: {v}', { v: w }))));
}

function cableEditor(h, st, rebuild) {
  const s = st.studies[st.active];
  const c = s.cable, I = s.inst;
  const upd = () => { persist(); res.replaceChildren(cableResultView(h, s)); };
  const res = h('div', { 'data-og': 'result' });
  const studySel = h('select', { onchange: (e) => { st.active = +e.target.value; persist(); rebuild(); } }, ...st.studies.map((x, i) => h('option', { value: String(i), selected: i === st.active }, x.name || t('Etüt {i}', { i: i + 1 }))));
  const sampleSel = h('select', { 'data-k': 'sample', onchange: (e) => { const x = SAMPLE_CABLES.find((q) => q.id === e.target.value); if (x) { const { id, name, ...cc } = x; s.cable = clone(cc); s.sample = id; persist(); rebuild(); } } },
    h('option', { value: '' }, t('— örnek yapı yükle (kurgusal) —')), ...SAMPLE_CABLES.map((x) => h('option', { value: x.id, selected: false }, tData(x.name))));
  const name = h('input', { value: s.name || '', style: 'width:160px', onchange: (e) => { s.name = e.target.value; persist(); } });
  const g1 = h('div', { class: 'prop-grid' });
  g1.append(...row2(h, t('Damar sayısı'), selField(h, c, 'cores', { 1: t('Tek damarlı'), 3: t('Üç damarlı (ayrı ekranlı)') }, () => { c.cores = +c.cores; upd(); })));
  g1.append(...row2(h, t('İletken'), selField(h, c, 'mat', { Cu: t('Bakır'), Al: t('Alüminyum') }, upd)));
  g1.append(...row2(h, t('Kesit S'), numField(h, c, 'S', { onChange: upd }), 'mm²'));
  g1.append(...row2(h, t('İletken çapı dc'), numField(h, c, 'dc', { onChange: upd }), 'mm'));
  g1.append(...row2(h, 'R20 (IEC 60228)', numField(h, c, 'R20', { onChange: upd, placeholder: 'ρ/S' }), 'Ω/km'));
  g1.append(...row2(h, 'ks / kp', h('span', {}, numField(h, c, 'ks', { onChange: upd, w: 50 }), ' ', numField(h, c, 'kp', { onChange: upd, w: 50 }))));
  g1.append(...row2(h, t('Yalıtım'), selField(h, c, 'ins', INSULATIONS, upd)));
  g1.append(...row2(h, t('Yalıtım kalınlığı ti (yarı iletkenler dahil)'), numField(h, c, 'ti', { onChange: upd }), 'mm'));
  g1.append(...row2(h, t('Ekran malzemesi / türü'), h('span', {}, selField(h, c.screen, 'mat', { Cu: 'Cu', Al: 'Al', Pb: 'Pb' }, upd), ' ', selField(h, c.screen, 'type', { wire: t('tel'), tape: t('şerit'), tube: t('boru kılıf') }, upd))));
  g1.append(...row2(h, t('Ekran kesiti A / kalınlık t'), h('span', {}, numField(h, c.screen, 'A', { onChange: upd, w: 55 }), ' mm² ', numField(h, c.screen, 't', { onChange: upd, w: 55 }), ' mm')));
  g1.append(...row2(h, t('Ekran R20 (boş: A\'dan)'), numField(h, c.screen, 'Rs20', { onChange: upd }), 'Ω/km'));
  g1.append(...row2(h, t('Yatak t2 / dış kılıf t3'), h('span', {}, numField(h, c, 't2', { onChange: upd, w: 55 }), ' ', numField(h, c, 't3', { onChange: upd, w: 55 }), ' mm')));
  g1.append(...row2(h, t('Dış kılıf malzemesi'), selField(h, c, 'jacket', JACKETS, upd)));
  g1.append(...row2(h, t('Dış çap De (boş: hesap)'), numField(h, c, 'De', { onChange: upd }), 'mm'));
  g1.append(...row2(h, 'U0 / U', h('span', {}, numField(h, c, 'U0', { onChange: upd, w: 55 }), ' / ', numField(h, c, 'U', { onChange: upd, w: 55 }), ' (', numField(h, c, 'Um', { onChange: upd, w: 50, title: t('Kablo Um (kV)'), placeholder: 'Um' }), ') kV')));
  c.armour ||= { t: '', lambda2: '' };
  g1.append(...row2(h, t('Zırh t / λ2 (elle)'), h('span', {}, numField(h, c.armour, 't', { onChange: upd, w: 55 }), ' mm ', numField(h, c.armour, 'lambda2', { onChange: upd, w: 55 }))));
  const g2 = h('div', { class: 'prop-grid' });
  g2.append(...row2(h, t('Kurulum'), selField(h, I, 'install', tLabels(INSTALLS), upd)));
  g2.append(...row2(h, t('Diziliş'), selField(h, I, 'formation', tLabels({ trefoil: FORMATIONS.trefoil, flat: FORMATIONS.flat }), upd)));
  g2.append(...row2(h, t('Ekran bağlantısı'), selField(h, I, 'bonding', tLabels(BONDINGS), upd)));
  g2.append(...row2(h, t('Eksenler arası s (boş: bitişik)'), numField(h, I, 's', { onChange: upd }), 'mm'));
  g2.append(...row2(h, t('Derinlik L (grup ekseni)'), numField(h, I, 'L', { onChange: upd, step: '0.05' }), 'm'));
  g2.append(...row2(h, t('Toprak ısıl direnci ρ'), numField(h, I, 'rhoSoil', { onChange: upd, step: '0.1' }), 'K·m/W'));
  g2.append(...row2(h, t('Ortam (toprak / hava) θ0'), numField(h, I, 'theta0', { onChange: upd }), '°C'));
  g2.append(...row2(h, t('İletken θmax (boş: yalıtım)'), numField(h, I, 'thetaMax', { onChange: upd }), '°C'));
  g2.append(...row2(h, t('Boru tipi'), selField(h, I, 'duct', DUCTS, upd)));
  g2.append(...row2(h, t('Boru iç / dış çap'), h('span', {}, numField(h, I, 'ductDi', { onChange: upd, w: 55 }), ' / ', numField(h, I, 'ductDo', { onChange: upd, w: 55 }), ' mm')));
  g2.append(...row2(h, t('Havada yerleşim (Z, E, g)'), selField(h, I, 'air', { '': t('dizilişten'), ...Object.fromEntries(Object.entries(AIR).map(([k, v]) => [k, t(v.label)])) }, upd)));
  g2.append(...row2(h, t('Güneş ışınımı (havada)'), h('input', { type: 'checkbox', checked: !!I.sun, onchange: (e) => { I.sun = e.target.checked; upd(); } })));
  g2.append(...row2(h, t('Dielektrik kayıp'), selField(h, I, 'wd', { auto: t('U0 eşiğine göre'), on: t('her zaman'), off: t('ihmal') }, upd)));
  g2.append(...row2(h, t('Frekans'), numField(h, I, 'f', { onChange: upd, w: 55 }), 'Hz'));
  g2.append(...row2(h, t('Yük akımı (denetim)'), numField(h, s, 'Iload', { onChange: upd }), 'A'));
  const y = s.sys, g3 = h('div', { class: 'prop-grid', 'data-og': 'hat' });
  g3.append(...row2(h, t('Kablo uzunluğu'), numField(h, y, 'len', { onChange: upd }), 'm'), ...row2(h, 'cos φ', numField(h, y, 'cosfi', { onChange: upd, step: '0.01' })), ...row2(h, t('Gerilim düşümü sınırı (%)'), numField(h, y, 'dUlim', { onChange: upd, step: '0.1' })),
    ...row2(h, t('Şebeke gerilimi U (kV)'), numField(h, y, 'U', { onChange: upd })), ...row2(h, t('Şebekenin en yüksek gerilimi Um (kV)'), numField(h, y, 'Um', { onChange: upd, placeholder: t('gerilimden') })),
    ...row2(h, t('Toprak arızası sınıfı'), selField(h, y, 'cat', { '': t('seçilmedi'), A: t('A: arıza 1 dakika içinde açılır'), B: t('B: arızayla en çok 1 saat işletme'), C: t('C: A ve B dışındaki şebekeler') }, upd)),
    ...row2(h, t('Hat başında I"k3 (kA)'), numField(h, y, 'Ik', { onChange: upd })), ...row2(h, t('Arıza süresi tk (s)'), numField(h, y, 'tk', { onChange: upd, step: '0.1' })));
  g2.append(...row2(h, t('N-M kayıp yük katsayısı LF'), numField(h, s.nm, 'LF', { onChange: upd, step: '0.05', w: 55 })));
  res.append(cableResultView(h, s));
  return h('div', {},
    h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;align-items:center' }, t('Etüt'), studySel, name,
      h('button', { class: 'btn small', type: 'button', onclick: () => { st.studies.push(newStudy(st.studies.length + 1)); st.active = st.studies.length - 1; persist(); rebuild(); } }, t('+ Etüt')),
      h('button', { class: 'btn small', type: 'button', disabled: st.studies.length < 2, onclick: () => { st.studies.splice(st.active, 1); st.active = 0; persist(); rebuild(); } }, t('Sil')), sampleSel),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-top:6px' },
      h('div', {}, h('h3', {}, t('Kablo yapısı')), g1), h('div', {}, h('h3', {}, t('Kurulum')), g2, h('h3', {}, t('Şebeke ve hat')), g3), h('div', {}, h('h3', {}, t('Sonuç')), res)));
}

export function openCable() {
  const H = getHost(), { h } = H;
  const st = thermState();
  const dlg = H.$('#dlg');
  dlg.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    const holder = h('div', {});
    const rebuild = () => holder.replaceChildren(cableEditor(h, st, rebuild));
    rebuild();
    f.append(h('h2', {}, t('OG kablo akım taşıma kapasitesi — IEC 60287-1-1 / 60287-2-1')), holder,
      h('p', { class: 'note', style: 'max-height:10vh;overflow:auto' }, t(NOTE_CABLE)),
      h('div', { class: 'actions' },
        h('label', { class: 'chk', style: 'margin:0 8px' }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat'))));
  }).then((r) => { dlg.classList.remove('wide'); try { H.saveProject?.(); } catch { /* yok say */ } refreshRules(); return r; });
}

// arayüzde t(NOTE_CABLE), raporda tOut(NOTE_CABLE)
export const NOTE_CABLE = N_('Bağıntılar IEC 60287-1-1 (R_ac, Wd, λ1) ve IEC 60287-2-1 (T1–T4) maddelerinden yeniden türetilmiştir. Toprak kuruması (iki bölge), beton kanal bloğu, çok devreli gruplar, çapraz bağlamada kalan gerilim dengesizliği ve üç damarlı kabloların geometrik çarpanı kapsam dışıdır; üç damarlı kablolarda T2 yaklaşık hesaplanır. Örnek kablo yapıları KURGUSALDIR — gerçek boyutları üretici veri sayfasından girin. OG kablolarda IEC 60364-5-52 tabloları kullanılamaz (OG.AMPASITE uyarısı).');

// ---------------------------------------------------------------- TRAFOYASLANMA
function txEditor(h, st, rebuild) {
  const tx = st.tx, inp = tx.input, p = inp.params;
  const out = h('div', { 'data-tx': 'result' });
  const pd = projectTxData();
  const recalc = (save = true) => {
    if (save) persist();
    const I = txInput(tx, pd);
    const r = simulateCycle(I);
    out.replaceChildren();
    if (!r.ok) { out.append(h('div', r.unsolved ? { style: 'color:var(--unchecked)' } : { class: 'bad' }, ...r.errors.map((e) => h('div', {}, e)))); return; }
    const unk = agingUnknown(I), cls = (c) => { const ok = agingOk(c, I); return ok === false ? 'bad' : ok ? 'ok' : ''; };
    const box = h('div', {}, svgNode(agingChartSvg(r, { dark: !isLightTheme() })));
    const tr = (a, b, cls) => h('tr', {}, h('td', {}, a), h('td', { style: 'text-align:right', class: cls || '' }, b));
    out.append(box, h('table', { class: 'count-table', style: 'font-size:11px', 'data-tx': 'sum' }, h('tbody', {},
      I._scaled ? tr(t('Profil ölçeği'), t('tepe {Spk} kVA / Sr {Sr} kVA → K_tepe = {K}', { Spk: fmt(I._scaled.Spk, 0), Sr: fmt(I._scaled.Sr, 0), K: fmt(r.Kmax, 3) })) : tr('K_tepe', fmt(r.Kmax, 3)),
      tr('R = Pk/P0', `${fmt(r.params.R, 2)}${tx.useSource && pd.R && !(+p.R > 0) ? ` (${pd.from})` : ''}`),
      tr(t('En yüksek sıcak nokta θh'), `${fmt(r.maxThetaH, 1)} °C (${String(Math.floor(r.tMaxH / 60) % 24).padStart(2, '0')}:${String(Math.round(r.tMaxH % 60)).padStart(2, '0')})`, unk || r.checks[1].ok != null ? cls(r.checks[1]) : 'ok'),
      tr(t('En yüksek üst yağ θo'), `${fmt(r.maxThetaO, 1)} °C`, unk || r.checks[2].ok != null ? cls(r.checks[2]) : 'ok'),
      tr(t('Ortalama göreli yaşlanma V (ref. {paper} °C)', { paper: refTemp(r.paper) }), fmt(r.Vavg, 3), unk ? '' : r.Vavg > 1 ? 'bad' : 'ok'),
      tr(t('Günlük ömür kaybı'), t('{v} h (anma: 24 h)', { v: fmt(r.Lh, 2) })),
      ...r.checks.map((c) => tr(t('Sınır: {label}', { label: c.label }), c.limit == null ? t('sınır yok') : `${fmt(c.value, 2)} / ${fmt(c.limit, 2)} ${{ ok: '✓', bad: '✗' }[cls(c)] ?? ''}`, cls(c) === 'bad' ? 'bad' : '')),
      tr(t('Çözüm'), t('Dt = {Dt} dk, {days} gün tekrar{v}', { Dt: fmt(r.Dt, 2), days: r.days, v: '' })))),
    unk ? h('div', { style: 'color:var(--unchecked)', 'data-tx': 'unk' }, t('Trafo ısıl yaşlanma kontrol edilemedi: {v}', { v: unk })) : '',
    ...r.warnings.map((w) => h('div', { class: 'note' }, t('Uyarı: {v}', { v: w }))));
  };
  const g = h('div', { class: 'prop-grid numw' });
  g.append(...row2(h, t('Etüdü kural denetimine ekle'), h('input', { type: 'checkbox', checked: !!tx.enabled, onchange: (e) => { tx.enabled = e.target.checked; recalc(); } })));
  g.append(...row2(h, t('Kaynak trafosu / proje yükünü kullan'), h('input', { type: 'checkbox', checked: !!tx.useSource, onchange: (e) => { tx.useSource = e.target.checked; recalc(); } })));
  g.append(...row2(h, t('Sr (boş: kaynak{v})', { v: pd.Sr ? ` ${fmt(pd.Sr, 0)}` : '' }), numField(h, tx, 'Sr', { onChange: recalc }), 'kVA'));
  g.append(...row2(h, t('Tepe yük (boş: proje{v})', { v: pd.Sload ? ` ${fmt(pd.Sload, 0)}` : '' }), numField(h, tx, 'peakKVA', { onChange: recalc }), 'kVA'));
  g.append(...row2(h, t('Soğutma (Tablo 5)'), selField(h, p, 'cooling', COOLING, recalc)));
  g.append(...row2(h, t('Trafo sınıfı (Tablo 4)'), selField(h, inp, 'trafoClass', LIMITS, recalc)));
  g.append(...row2(h, t('Yükleme türü'), selField(h, inp, 'loading', LOADING_TYPES, recalc)));
  g.append(...row2(h, t('Kâğıt'), selField(h, inp, 'paper', PAPERS, recalc)));
  g.append(...row2(h, t('R = Pk/P0 (boş: {v})', { v: pd.R ? fmt(pd.R, 2) : t('kaynak verisi yok') }), numField(h, p, 'R', { onChange: recalc })));
  g.append(...row2(h, t('Δθor (üst yağ artışı)'), numField(h, p, 'dThetaOr', { onChange: recalc }), 'K'));
  g.append(...row2(h, t('Δθhr (boş: H·gr)'), numField(h, p, 'dThetaHr', { onChange: recalc }), 'K'));
  g.append(...row2(h, 'H / gr', h('span', {}, numField(h, p, 'H', { onChange: recalc, w: 55 }), ' ', numField(h, p, 'gr', { onChange: recalc, w: 55 }), ' K')));
  g.append(...row2(h, 'x / y', h('span', {}, numField(h, p, 'x', { onChange: recalc, w: 55, placeholder: t('tablo') }), ' ', numField(h, p, 'y', { onChange: recalc, w: 55, placeholder: t('tablo') }))));
  g.append(...row2(h, 'k11 / k21 / k22', h('span', {}, numField(h, p, 'k11', { onChange: recalc, w: 45, placeholder: 'tb' }), ' ', numField(h, p, 'k21', { onChange: recalc, w: 45, placeholder: 'tb' }), ' ', numField(h, p, 'k22', { onChange: recalc, w: 45, placeholder: 'tb' }))));
  g.append(...row2(h, 'τo / τw', h('span', {}, numField(h, p, 'tauO', { onChange: recalc, w: 55, placeholder: t('tablo') }), ' ', numField(h, p, 'tauW', { onChange: recalc, w: 55, placeholder: t('tablo') }), ' min')));
  const ambScalar = !Array.isArray(inp.ambient);
  g.append(...row2(h, t('Ortam θa (sabit)'), ambScalar ? numField(h, inp, 'ambient', { onChange: recalc }) : h('span', {}, t('saatlik (aşağıda)')), '°C'));
  // 24 saatlik profil
  const prof = h('table', { class: 'count-table numw', style: 'font-size:10px', 'data-tx': 'profile' });
  const hdr = h('tr', {}, h('th', {}, t('Saat')), ...Array.from({ length: 12 }, (_, i) => h('th', {}, String(i).padStart(2, '0'))));
  const hdr2 = h('tr', {}, h('th', {}, t('Saat')), ...Array.from({ length: 12 }, (_, i) => h('th', {}, String(i + 12).padStart(2, '0'))));
  const kRow = (o) => h('tr', {}, h('td', {}, 'K'), ...Array.from({ length: 12 }, (_, i) => h('td', {}, numField(h, inp.profile, o + i, { onChange: recalc, w: 42, step: '0.01' }))));
  prof.append(hdr, kRow(0), hdr2, kRow(12));
  const tools = h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
    h('button', { class: 'btn small', type: 'button', onclick: () => { inp.profile = SAMPLE_PROFILE.slice(); persist(); rebuild(); } }, t('Örnek profil (kurgusal)')),
    h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const I = txInput(tx, pd), k = maxProfileScale(I), unk = agingUnknown(I);
      getHost().toast(k == null ? t('Hesap yapılamadı') : t('Sıcak nokta sınırına göre izin verilen profil çarpanı: {k} (tepe K = {k2})', { k: fmt(k, 3), k2: fmt(k * Math.max(...I.profile), 3) }) + (unk ? ` — ${unk}` : ''));
    } }, t('İzin verilen yük çarpanı')),
    h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const I = txInput(tx, pd), r = simulateCycle(I), unk = agingUnknown(I, tOut);
      if (!r.ok) return;
      const H = getHost();
      const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
      await H.saveBlob(`${name}_trafo_yaslanma.csv`, '﻿' + agingCsv(r) + (unk ? `\r\n${csvRow([tOut('Trafo ısıl yaşlanma kontrol edilemedi: {v}', { v: unk })])}` : ''), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
    } }, 'CSV'));
  recalc(false);
  return h('div', { style: 'display:grid;grid-template-columns:minmax(330px,0.8fr) 1.2fr;gap:12px' },
    h('div', {}, g, h('h3', {}, t('Günlük yük profili (p.u., saatlik basamak)')), prof, tools), out);
}

export function openAging() {
  const H = getHost(), { h } = H;
  const st = thermState();
  const dlg = H.$('#dlg');
  dlg.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    const holder = h('div', {});
    const rebuild = () => holder.replaceChildren(txEditor(h, st, rebuild));
    rebuild();
    f.append(h('h2', {}, t('Trafo yüklenmesi ve ısıl yaşlanma — IEC 60076-7')), holder,
      h('p', { class: 'note', style: 'max-height:9vh;overflow:auto' }, t(NOTE_TX)),
      h('div', { class: 'actions' },
        h('label', { class: 'chk', style: 'margin:0 8px' }, h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; persist(); } }), t('Elektrik hesap raporuna ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat'))));
  }).then((r) => { dlg.classList.remove('wide'); try { H.saveProject?.(); } catch { /* yok say */ } refreshRules(); return r; });
}
// arayüzde t(NOTE_TX), raporda tOut(NOTE_TX)
export const NOTE_TX = N_('Fark denklemleri IEC 60076-7 Ek C (2018: Ek F) yöntemiyle; ısıl sabitler Tablo 5 önerileri ya da trafoya özgü değerler. Yaşlanma: iyileştirilmemiş kâğıtta V = 2^((θh − 98)/6), iyileştirilmiş kâğıtta üstel ifade (110 °C). Sınırlar Tablo 4. Yük profili ve örnek değerler KURGUSALDIR; ölçülmüş profilinizi girin. R = Pk/P0 kaynak trafosu ve KAYIPRAPOR P0 değerinden alınır.');

// ---------------------------------------------------------------- komutlar, menü, hesap sekmesi
registerCommand(['OGKABLO', 'OGAMPASITE', 'OGKABLOAKIM', 'MVCABLE', 'CABLERATING'], 'ogkablo');
registerAction('ogkablo', () => { openCable(); });
registerCommand(['TRAFOYASLANMA', 'TRAFOYAŞLANMA', 'TRAFOISIL', 'TRAFOISIL7', 'XFMRAGING', 'TXAGING'], 'trafoyaslanma');
registerAction('trafoyaslanma', () => { openAging(); });
registerMenuItem({ label: t('OG kablo akım taşıma kapasitesi (IEC 60287)…'), kbd: 'OGKABLO', run: () => getHost().editor.run('OGKABLO') });
registerMenuItem({ label: t('Trafo ısıl yaşlanma (IEC 60076-7)…'), kbd: 'TRAFOYASLANMA', run: () => getHost().editor.run('TRAFOYASLANMA') });

function calcView() {
  const H = getHost(), { h } = H;
  const st = thermState();
  const box = h('div', { 'data-thermeq': 'calc' });
  const rows = st.studies.map((s) => { const r = rateCable(s.cable, s.inst); return h('div', {}, `${s.name}: `, r.ok ? h('b', {}, `${fmt(r.I, 0)} A`) : h('span', { class: 'bad' }, r.errors[0]), r.ok ? ` — ${tUi(INSTALLS[r.install])}, ${t4MethodText(r, tUi)}` : ''); });
  let tx = null;
  try { const I = txInput(st.tx), r = simulateCycle(I), unk = agingUnknown(I); tx = r.ok ? t('Trafo: θh max {maxThetaH} °C, V ort. {Vavg}, ömür kaybı {Lh} h/gün', { maxThetaH: fmt(r.maxThetaH, 1), Vavg: fmt(r.Vavg, 3), Lh: fmt(r.Lh, 2) }) + (unk ? ` — ${t('kontrol edilemedi')} (${unk})` : '') : t('Trafo: {v}', { v: r.errors[0] }); } catch { tx = null; }
  box.append(
    h('div', { class: 'row', style: 'gap:6px' },
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('OGKABLO') }, t('OG kablo (OGKABLO)…')),
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('TRAFOYASLANMA') }, t('Trafo yaşlanma (TRAFOYASLANMA)…'))),
    ...rows, tx ? h('div', {}, tx) : '');
  return box;
}
registerCalc({ key: 'thermeq', label: t('OG kablo akım taşıma kapasitesi (IEC 60287) ve trafo ısıl yaşlanma (IEC 60076-7)'), render: calcView });

// ---------------------------------------------------------------- elektrik hesap raporu
registerReportSection((D, ctx = {}) => {
  const st0 = getHost()?.project?.()?.ext?.[KEY];
  if (!st0?.report) return;
  const st = thermState();
  const f = ctx.f || fmtOut;
  D.heading(tOut('OG kablo akım taşıma kapasitesi — IEC 60287'), 2);
  D.kv([[tOut('Bağıntı'), `I = √{[Δθ − Wd(0${decimalSep(getOutLang())}5T1 + n(T2+T3+T4))] / [R·T1 + nR(1+λ1)T2 + nR(1+λ1+λ2)(T3+T4)]}`], [tOut('Kaynak'), `${tOut(CREFS.rating)}; ${tOut(CREFS.thermal)}`]], 8.5, 34);
  const rows = [], notes = [];
  for (const s0 of st.studies) {
    const s = { ...s0, name: /^OG kablo \d+$/.test(s0.name) ? toOut(s0.name) : s0.name }, r = rateCable(s.cable, s.inst); // programın verdiği ad ("OG kablo 1") bölümde de sonuçta da belge dilinde
    if (!r.ok) {
      const msg = r.errors.map((e) => toOut(e)).join('; ');
      rows.push([s.name, '—', msg, '', '', '']);
      sectionFailed(ctx, `${tOut('OG kablo akım taşıma kapasitesi — IEC 60287')} (${s.name}): ${msg}`);
      continue;
    }
    const nm = neherMcGrath(r, { LF: s.nm?.LF, delta: s.nm?.delta, rho: r.inst.rhoSoil, L: r.inst.L });
    rows.push([s.name, `${s.cable.cores}×${s.cable.S} mm² ${s.cable.mat}, ${s.cable.U0}/${s.cable.U} kV`, `${tOutDoc(INSTALLS[r.install])}, ${t4MethodText(r, tOutDoc)}, θ0 ${f(r.theta0, 0)} °C`,
      `R ${f(r.R * 1e6, 2)} µΩ/m; λ1 ${f(r.lambda1, 4)}; T1 ${f(r.T1, 3)} T3 ${f(r.T3, 3)} T4 ${f(r.T4, 3)}`, `${f(r.I, 0)} A`, nm ? `${f(nm.I, 0)} A` : '—']);
    const L = cableLoad(s, r, tOut);
    notes.push([L.ok == null ? L.text : `${L.line} — ${L.ok ? tOut('UYGUN') : tOut('UYGUN DEĞİL')}`, L.ok === false ? '0.78 0.1 0.1' : L.ok ? '0.05 0.5 0.2' : '0.55 0.4 0.05']);
    if (L.ok === false) reportFinding(ctx, { code: 'OG.KABLO', severity: 'error', message: L.line, clause: 'IEC 60287-1-1 §1.4', fix: null });
    else if (L.invalid) reportFinding(ctx, { code: 'OG.KABLO', severity: 'unchecked', message: L.text, clause: '', fix: null });
    for (const q of lineChecks(s, r, tOut)) {
      const bad = q.ok === false;
      notes.push([`${s.name}: ${q.text}${q.ok == null ? '' : ` — ${bad ? tOut('UYGUN DEĞİL') : tOut('UYGUN')}`}`, bad ? '0.78 0.1 0.1' : q.ok ? '0.05 0.5 0.2' : '0.55 0.4 0.05']);
    }
    for (const q of lineFindings(s, r, !untouchedStudy(st, s0), tOut)) reportFinding(ctx, { code: 'OG.KABLO', severity: q.severity, message: q.message, clause: q.clause, fix: q.fix });
    if (r.assumptions.length) notes.push([`${s.name}: ${tOut('Kabuller: {v}', { v: r.assumptions.map((x) => toOut(x)).join('; ') })}`, '0.3 0.3 0.35']);
    for (const w of r.warnings) notes.push([`${s.name}: ${tOut('Uyarı: {v}', { v: toOut(w) })}`, '0.55 0.4 0.05']);
  }
  D.table([{ t: tOut('Etüt'), w: 14 }, { t: tOut('Kablo'), w: 18 }, { t: tOut('Kurulum'), w: 22 }, { t: tOut('Ara değerler'), w: 26 }, { t: 'I (IEC)', w: 10, align: 'right' }, { t: 'I (N-M)', w: 10, align: 'right' }], rows, { pt: 7 });
  for (const [text, color] of notes) D.para(text, 8, { color, gap: 0.3 });
  const tx = st.tx;
  const txi = txInput(tx), r = simulateCycle(txi), txTitle = tOut('Trafo yüklenmesi ve ısıl yaşlanma — IEC 60076-7');
  // trafo verisi hiç girilmemişse (yalnız kablo etüdü) bölüm yazılmaz; kısmen girilmişse hesaplanamadığı bildirilir
  if (!r.ok && (+tx.Sr > 0 || +tx.peakKVA > 0 || +txi.params?.R > 0)) {
    const msg = r.errors.map((e) => toOut(e)).join('; ');
    D.heading(txTitle, 2);
    D.para(tOut('Hesap yapılamadı: {v}', { v: msg }), 9, { color: '0.78 0.1 0.1' });
    sectionFailed(ctx, `${txTitle}: ${msg}`);
  }
  if (r.ok) {
    D.heading(txTitle, 2);
    D.kv([
      [tOut('Soğutma / sınıf'), `${COOLING[r.params.cooling].label}; ${LIMITS[r.cls].label}, ${LOADING_TYPES[r.loading]}`],
      [tOut('Parametreler'), `R ${f(r.params.R, 2)}; Δθor ${f(r.params.dThetaOr, 1)} K; Δθhr ${f(r.params.dThetaHr, 1)} K; x ${r.params.x}; y ${r.params.y}; k11 ${r.params.k11}; k21 ${r.params.k21}; k22 ${r.params.k22}; τo ${r.params.tauO} min; τw ${r.params.tauW} min`],
      [tOut('Sonuç'), tOut('θh max {maxThetaH} °C; θo max {maxThetaO} °C; V ort. {Vavg}; ömür kaybı {Lh} h/gün ({v})', { maxThetaH: f(r.maxThetaH, 1), maxThetaO: f(r.maxThetaO, 1), Vavg: f(r.Vavg, 3), Lh: f(r.Lh, 2), v: PAPERS[r.paper] })],
      [tOut('Kaynak'), `${TREFS.model}; ${TREFS.ageing}; ${TREFS.limits}`],
    ], 8.5, 34);
    for (const c of r.checks) D.para(`${c.label}: ${f(c.value, 2)}${c.limit == null ? tOut(' (sınır yok)') : tOut(' / sınır {limit} → {v}', { limit: f(c.limit, 2), v: agingOk(c, txi) == null ? tOut('değerlendirilemedi') : c.ok ? tOut('UYGUN') : tOut('UYGUN DEĞİL') })}`, 8, { gap: 0.3 });
    if (txi._sample) { const why = agingUnknown(txi, tOut); D.para(tOut('Trafo ısıl yaşlanma kontrol edilemedi: {v}', { v: why }), 8, { color: '0.55 0.4 0.05', gap: 0.3 }); sectionFailed(ctx, `${txTitle}: ${why}`); }
    sectionErrors(ctx, txTitle, r.checks.filter((c) => c.limit != null && agingOk(c, txi) === false).map((c) => ({ severity: 'error', text: `${toOut(c.label)}: ${f(c.value, 2)} > ${f(c.limit, 2)}` })));
    for (const w of r.warnings) D.para(tOut('Uyarı: {v}', { v: toOut(w) }), 8, { color: '0.55 0.4 0.05', gap: 0.3 });
  }
  D.para(tOut('Kabuller: {v}', { v: tOut(NOTE_CABLE) + ' ' + tOut(NOTE_TX) }), 7.4, { color: '0.3 0.3 0.35' });
});

