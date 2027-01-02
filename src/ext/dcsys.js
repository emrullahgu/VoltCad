// DC sistem hesapları arayüzü (Dalga 3A dcsys): IEC 61660-1 DC kısa devre + DC ark (Doan / Stokes–Oppenlander) ve
// akü boyutlandırma (IEEE 485 / IEEE 1115) + KGK özerkliği (IEC 62040-3) + akü odası havalandırması (IEC 62485-2).
//   DCKISADEVRE, DCKD, DCSC, DCSHORT          DC kısa devre ve DC ark penceresi
//   DCKISADEVRECSV, DCSCCSV                   toplam kısa devre eğrisini CSV olarak dışa aktarır
//   AKUBOYUT, AKÜBOYUT, AKUBOYUTLANDIR, BATTSIZE  akü / KGK / havalandırma penceresi
// Saf mantık: src/dc/{sc61660,battery,ups,ventilation,study,schema}.js, src/arcflash/dcarc.js · Belge: docs/features/dcsys.md
// Kalıcılık: proje eklenti verisi project.ext.dcsys (.vcad ve tarayıcı proje kaydı). Çizim nesnesi üretmez; DXF'e yazılmaz.
// Elektrik hesap raporuna registerReportSection ile bölüm ekler (reports.js / elreport.js düzenlenmez).
import { boxMax } from '../ui/numinput.js';
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerReportSection, registerLispInstaller, extData, getHost,
} from '../ext-api.js';
import { S as CAT, syncProjectLayer } from './catalog.js';
import { normalizeState, defaultState, scIsExample, battIsExample, newSource, runShortCircuit, runBattery, applyCatalogRecord, releaseCatalogRecord, parseDischargeTable, SOURCE_KINDS, IBF_BASIS } from '../dc/study.js';
import { sampleCurve, SC61660_REF } from '../dc/sc61660.js';
import { CHEMS, CHEM_KEYS, BATTERY_REF } from '../dc/battery.js';
import { UPS_REF } from '../dc/ups.js';
import { VENT_REF } from '../dc/ventilation.js';
import { DC_ARC_METHODS } from '../arcflash/dcarc.js';
import { t, tOut, N_, numLocale, getOutLang, tc, tcOut } from '../i18n.js';
import { recordText } from '../catalog.js';
import { toOut } from '../i18nout.js';
import { csvRow } from '../csvout.js';
import { sectionFailed, sectionErrors, reportUnchecked } from '../rules/calcfind.js';

export const KEY = 'dcsys';
let fallback = null;

/** Salt okunur durum (proje verisini oluşturmaz) */
export function dcRead() {
  const P = getHost()?.project?.();
  if (!P) return normalizeState(fallback || {});
  return normalizeState(P.ext?.[KEY] || {});
}
/** Proje kapsamlı durum (yerinde saklanan normalize nesne; yoksa oluşturur) */
export function dcState() {
  const P = getHost()?.project?.();
  if (!P) return (fallback ||= defaultState());
  const raw = extData(KEY, {});
  const n = normalizeState(Object.keys(raw).length ? raw : defaultState());
  for (const k of Object.keys(raw)) delete raw[k];
  Object.assign(raw, n);
  return raw;
}
/**
 * Pencere durumu: kopya üzerinde çalışır, proje ancak bir değer değişince yazılır (açıp kapatmak hiçbir şey kaydetmez).
 * used: 'usedSc' | 'usedBatt'; rep: pencerenin kendi rapor kutusu.
 */
function draft(used) {
  const st = dcRead();
  let last = JSON.stringify(st);
  return {
    st,
    rep: { get report() { return st[used]; }, set report(v) { st[used] = v; st.report = st.usedSc || st.usedBatt; } },
    save() { const s = JSON.stringify(st); if (s === last) return; last = s; Object.assign(dcState(), st); persist(); },
  };
}
const EXAMPLE = N_('Örnek değerlerle hesaplandı; bu projenin verisi girilmedi.');
const exampleNote = (h, on) => (on ? h('p', { style: 'color:var(--warn);margin:4px 0', 'data-dc': 'ornek' }, t('Alanlardaki sayılar örnektir, projenizin verisi değildir. Kendi değerlerinizi girin; rapora eklemek için alttaki kutuyu işaretleyin.')) : null);
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
export const flush = () => { clearTimeout(saveTimer); try { getHost()?.saveProject?.(); } catch { /* yok say */ } };

/** Katalog araması (proje > kullanıcı > jenerik) */
export function lookup(id) {
  try { syncProjectLayer(); } catch { /* proje yok */ }
  return CAT.store.get(id);
}
/** Türdeki katalog kayıtları (DC verisi olanlar) */
export function dcRecords(kind) {
  try { syncProjectLayer(); } catch { /* proje yok */ }
  const key = kind === 'BATTERY' ? (r) => r.dc?.C_Ah ?? 0 : (r) => r.dc?.Idc_A ?? 0;
  return CAT.store.all().filter((r) => r.kind === kind && r.dc).sort((a, b) => key(a) - key(b) || a.id.localeCompare(b.id));
}
/** Kaydı projeye gömer (.vcad kendi başına yeterli olsun) */
const embed = (id) => { try { if (id) CAT.store.embed(id); } catch { /* katalog yok */ } };
/** Seçilen kaydın değerlerini alanlara yazar (örnek varsayılanların üzerine) */
const pickRec = (o, id, target, eski = null) => { if (id) applyCatalogRecord(o, lookup(id), target); else if (eski) releaseCatalogRecord(o, lookup(eski), target); };

/** Geçerli proje için iki çalışma */
export function computeSc(st = null) { return runShortCircuit(st || dcRead(), { lookup }); }
export function computeBattery(st = null) { return runBattery(st || dcRead(), { lookup }); }

// ---------------- biçim yardımcıları ----------------
const f = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** Rapor (PDF) çıktısı: belge çıktı diline göre biçim */
const fo = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** "en az" işareti: eksik kaynaklı toplam ve tablo dışı sonuç */
const isr = (s) => (s ? `${s} ` : '');
const SEVC = { error: 'var(--danger)', warning: 'var(--warn)', unchecked: 'var(--unchecked, var(--warn))', info: 'var(--muted)' };
const SEVM = { error: '✖', warning: '⚠', unchecked: '?', info: 'ℹ' };

function kit(H, rerender) {
  const { h } = H;
  const val = (v) => (v === '' || v == null ? '' : String(v));
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: val(o[k]), 'data-k': k, style: 'width:80px', ...a,
    onchange: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; rerender(); } });
  const sel = (o, k, opts, a = {}) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; o[k] = v === '' ? null : v; rerender(); }, ...a },
    ...opts.map(([v, l]) => h('option', { value: v == null ? '' : String(v), selected: String(o[k] ?? '') === String(v ?? '') }, l)));
  const chk = (o, k, label) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; rerender(); } }), label);
  const title = (tv) => h('div', { style: 'margin:10px 0 4px;font-weight:700' }, tv);
  const grid = () => h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(120px,48%) 1fr' });
  const tbl = (head, rows) => h('div', { style: 'overflow:auto;max-height:30vh' }, h('table', { class: 'count-table', style: 'font-size:11px' },
    h('thead', {}, h('tr', {}, ...head.map((x) => h('th', {}, x)))), h('tbody', {}, ...rows)));
  const td = (v, right = true, a = {}) => h('td', { style: right ? 'text-align:right' : '', ...a }, v);
  const btn = (label, onclick, cls = 'btn small', a = {}) => h('button', { class: cls, type: 'button', onclick, ...a }, label);
  const issues = (list) => list.map((i) => h('div', { style: `color:${SEVC[i.severity] || 'inherit'};font-size:11px` }, `${SEVM[i.severity] || '•'} ${i.text}`));
  return { h, numIn, sel, chk, title, grid, tbl, td, btn, issues };
}

// ---------------- DCKISADEVRE ----------------
const SC_NOTE = `${SC61660_REF.std}: ${SC61660_REF.approx}; ${SC61660_REF.battery}; ${SC61660_REF.rectifier}; ${SC61660_REF.total}. `
  + t('Şekillerden okunan değerler (akü tpB/τ1B, doğrultucu κD) girilmezse yaklaşık kestirim kullanılır ve sonuçta "yaklaşık" yazılır. ')
  + t('{verify} DC ark: IEEE 1584\'te DC yöntemi yoktur; Doan yöntemi muhafazakâr (en büyük güç) yaklaşımdır. Sonuçlar tasarım yardımıdır.', { verify: SC61660_REF.verify });

function sourceBlock(K, s, st, rerender) {
  const { h, numIn, sel, chk, grid, btn } = K;
  const g = grid();
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  add(t('Ad'), h('input', { type: 'text', value: s.name || '', style: 'width:140px', onchange: (e) => { s.name = e.target.value; rerender(); } }));
  if (s.kind === 'battery' || s.kind === 'rectifier') {
    const kind = s.kind === 'battery' ? 'BATTERY' : 'RECTIFIER';
    const recs = dcRecords(kind);
    add(t('Katalog kaydı'), sel(s, 'catalogId', [[null, t('— elle —')], ...recs.map((r) => [r.id, recordText(r)])], { onchange: (e) => { const eski = s.catalogId; s.catalogId = e.target.value || null; embed(s.catalogId); pickRec(s, s.catalogId, s.kind, eski); rerender(); } }),
      t('Katalogdaki akü/doğrultucu (KATALOG). Seçimde kaydın değerleri alanlara yazılır; boş bırakılan alanlar hesapta kayıttan tamamlanır; kayıt projeye gömülür.'));
  }
  if (s.kind === 'battery') {
    add(t('Anma gerilimi UnB [V]'), numIn(s, 'UnB_V'));
    add(t('Seri hücre/blok sayısı'), numIn(s, 'cells', { step: '1' }));
    add(t('Hücre/blok iç direnci Ri [mΩ]'), numIn(s, 'Ri_mOhm', { placeholder: t('katalog') }), t('Üretici verisi (IEC 60896 iç direnç / kısa devre akımı)'));
    add(t('Hücre bağlantıları toplamı [mΩ]'), numIn(s, 'Rconn_mOhm'));
    add(t('RB doğrudan [Ω]'), numIn(s, 'RB_ohm', { placeholder: t('n·Ri + bağl.') }), t('Girilirse hücre sayısı ve Ri yerine kullanılır'));
    add(t('Akü dalı iletken direnci RBL [Ω]'), numIn(s, 'RBL_ohm', { step: '0.0001' }));
    add(t('Akü dalı endüktansı LBBr [H]'), numIn(s, 'LBBr_H', { step: '0.000001' }));
    add(t('tpB (Şekil 10) [s]'), numIn(s, 'tp_s', { placeholder: 'model' }), t('Boş: fiziksel model kestirimi (yaklaşık)'));
    add(t('τ1B (Şekil 10) [s]'), numIn(s, 'tau1_s', { placeholder: 'model' }));
  } else if (s.kind === 'rectifier') {
    add(t('AC anma gerilimi UnN [V]'), numIn(s, 'UnN_V'), t('Doğrultucu AC girişindeki faz arası gerilim'));
    add(t('Gerilim çarpanı c'), numIn(s, 'c', { step: '0.01' }));
    add(t('Frekans [Hz]'), numIn(s, 'f_Hz'));
    add(t('AC empedansı girişi'), sel(s, 'zMode', [['network', t('Şebeke + trafo verisinden')], ['direct', t('RN, XN doğrudan')]]));
    if (s.zMode === 'direct') {
      add('RN [Ω]', numIn(s, 'RN_ohm', { step: '0.0001' })); add('XN [Ω]', numIn(s, 'XN_ohm', { step: '0.0001' }));
    } else {
      add(t('Şebeke S"kQ [MVA]'), numIn(s, 'SkQ_MVA')); add(t('Şebeke R/X'), numIn(s, 'RXQ', { step: '0.01' }));
      add(t('Trafo Sr [kVA]'), numIn(s, 'Sr_kVA')); add(t('Trafo uk [%]'), numIn(s, 'uk_pct')); add(t('Trafo Pk [W]'), numIn(s, 'Pk_W'));
      add(t('Komütasyon bobini R [Ω]'), numIn(s, 'Rc_ohm', { step: '0.0001' })); add(t('Komütasyon bobini X [Ω]'), numIn(s, 'Xc_ohm', { step: '0.0001' }));
    }
    add(t('DC dalı RDBr [Ω]'), numIn(s, 'RDBr_ohm', { step: '0.0001' })); add(t('DC dalı LDBr [H]'), numIn(s, 'LDBr_H', { step: '0.0001' }), t('Yumuşatma bobini + iletken'));
    add(t('κD (Şekil 8) [-]'), numIn(s, 'kappa', { placeholder: t('Ek A, Denk. 55') }));
    add(t('Akım sınırı Ilim [A]'), numIn(s, 'Ilim_A', { placeholder: t('yok') }), t('Elektronik akım sınırlaması (üretici verisi); yalnız yarı kalıcı akımı sınırlar'));
  } else {
    add('ip [A]', numIn(s, 'ip_A')); add('Ik [A]', numIn(s, 'Ik_A')); add('tp [s]', numIn(s, 'tp_s')); add('τ1 [s]', numIn(s, 'tau1_s')); add('τ2 [s]', numIn(s, 'tau2_s'));
  }
  return h('div', { style: 'border:1px solid var(--border, #8884);border-radius:4px;padding:6px;margin:4px 0', 'data-src': s.id },
    h('div', { class: 'row', style: 'gap:6px;align-items:center' }, chk(s, 'on', `${SOURCE_KINDS[s.kind]}`),
      btn(t('Sil'), () => { st.sc.sources.splice(st.sc.sources.indexOf(s), 1); rerender(); }, 'btn small', { 'data-act': 'del' })), g);
}

function scResultNodes(K, R) {
  const { h, title, tbl, td, issues } = K;
  const out = [];
  const T = R.sc.total;
  out.push(title(t('Kısmi kısa devre akımları')));
  out.push(tbl([tc('elektrik', 'Kaynak'), 'ip kA', 'tp ms', 'Ik kA', 'τ1 ms', 'τ2 ms', t('not')], R.sc.parts.map((p) => h('tr', {},
    td(p.name || p.src?.name || p.kind, false), td(p.ok ? f(p.ip / 1000, 3) : '—'), td(p.ok ? f(p.tp * 1000, 2) : '—'), td(p.ok ? f(p.Ik / 1000, 3) : '—'),
    td(p.ok ? f(p.tau1 * 1000, 2) : '—'), td(p.ok ? f(p.tau2 * 1000, 1) : '—'), td(!p.ok ? t('hata') : p.approx ? t('yaklaşık') : '', false)))));
  if (T?.ok) {
    out.push(title(t('Toplam (arıza yeri)')));
    // eksik kaynak: yalnız bilinen katkının alt sınırı; tepe zamanı, zaman sabitleri ve eğri verilmez
    if (T.incomplete) out.push(h('div', { 'data-dc': 'total' }, `ip ≥ ${f(T.ip / 1000, 3)} kA, Ik ≥ ${f(T.Ik / 1000, 3)} kA` + (T.Ith ? `, Ith(${f(T.Tk, 2)} s) ≥ ${f(T.Ith / 1000, 3)} kA` : '')));
    else out.push(h('div', { 'data-dc': 'total' }, `ip = ${f(T.ip / 1000, 3)} kA, tp = ${f(T.tp * 1000, 2)} ms, Ik = ${f(T.Ik / 1000, 3)} kA, τ1 = ${f(T.tau1 * 1000, 2)} ms, τ2 = ${f(T.tau2 * 1000, 1)} ms`
      + (T.sigmaP !== 1 ? `  ·  σp = ${f(T.sigmaP, 3)}, σk = ${f(T.sigmaK, 3)}` : '') + (T.Ith ? `  ·  Ith(${f(T.Tk, 2)} s) = ${f(T.Ith / 1000, 3)} kA` : '')));
    if (!T.incomplete) out.push(svgCurve(h, T));
  }
  if (R.arc?.ok) {
    const m = R.arc.main, es = R.arc.incomplete ? '≥' : '=';
    out.push(title(t('DC ark — {label}', { label: m.labelText })));
    out.push(h('div', { 'data-dc': 'arc' }, `Ibf ${es} ${f(R.arc.Ibf_kA, 3)} kA (${IBF_BASIS[R.arc.basis]}), Iarc ${es} ${f(m.Iarc_kA, 3)} kA, E ${es} ${f(m.E_J, 2)} J/cm² (${f(m.E_cal, 2)} cal/cm²), AFB ${es} ${f(m.AFB_mm, 0)} mm`));
    if (R.arc.method === 'both' && R.arc.stokes?.ok && !R.arc.incomplete) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Karşılaştırma — {label}: Iarc = {iarc} kA, Varc = {varc} V, E = {e} J/cm², AFB = {afb} mm', { label: R.arc.stokes.labelText, iarc: f(R.arc.stokes.Iarc_kA, 3), varc: f(R.arc.stokes.Varc_V, 1), e: f(R.arc.stokes.E_J, 2), afb: f(R.arc.stokes.AFB_mm, 0) })));
  }
  if (R.issues.length) { out.push(title(t('Bulgular'))); out.push(...issues(R.issues)); }
  // ayrıntı (bağıntılar)
  for (const p of R.sc.parts.filter((x) => x.ok && x.steps)) {
    out.push(h('details', {}, h('summary', {}, t('{name} — bağıntılar', { name: p.name })), ...p.steps.map(([sym, fm, v, u]) => h('div', { style: 'font-size:11px' }, `${sym} = ${fm ? fm + ' = ' : ''}${f(v, 4)} ${u}`))));
  }
  return out;
}

/** Toplam eğrinin küçük SVG çizimi (yalnız sayılardan üretilen sabit biçimli SVG dizgisi; host h() 'html' alanıyla) */
export function curveSvg(T) {
  const pts = sampleCurve(T, null, 120);
  if (!pts.length) return '';
  const W = 360, Hh = 120, tMax = pts[pts.length - 1][0] || 1, iMax = Math.max(...pts.map((p) => p[1])) || 1;
  const d = pts.map(([tv, i], j) => `${j ? 'L' : 'M'}${(30 + (tv / tMax) * (W - 40)).toFixed(1)},${(Hh - 15 - (i / iMax) * (Hh - 25)).toFixed(1)}`).join(' ');
  return `<svg viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" xmlns="http://www.w3.org/2000/svg">`
    + `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/>`
    + `<text x="2" y="12" font-size="9" fill="currentColor">${f(iMax / 1000, 2)} kA</text>`
    + `<text x="${W - 70}" y="${Hh - 2}" font-size="9" fill="currentColor">${f(tMax * 1000, 0)} ms</text></svg>`;
}
const svgCurve = (h, T) => { const s = curveSvg(T); return s ? h('div', { style: 'margin:4px 0', 'data-dc': 'curve', html: s }) : null; };

export function openScDialog() {
  const H = getHost();
  const D = draft('usedSc'), st = D.st;
  return H.openDlg((form, resolve, close) => {
    const body = H.h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px', 'data-dc': 'sc' });
    const render = () => {
      D.save();
      const K = kit(H, render);
      const { h, numIn, sel, chk, title, grid, btn } = K;
      const g = grid();
      const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
      add(t('DC anma gerilimi UnDC [V]'), numIn(st.sc, 'UnDC_V'));
      add(t('Ortak dal direnci Rc [Ω]'), numIn(st.sc, 'Rc_ohm', { step: '0.0001' }), t('Kaynakların ortak barasından arıza yerine kadar (σ düzeltme çarpanları)'));
      add(t('Joule integrali süresi Tk [s]'), numIn(st.sc, 'Tk_s'));
      add(t('Koruma DC kesme kapasitesi [kA]'), numIn(st.sc, 'Icu_kA', { placeholder: t('denetim yok') }));
      const a = st.arc, ga = grid();
      const adda = (l, e, tip = null) => ga.append(h('label', { title: tip }, l), e);
      adda('', chk(a, 'on', t('DC ark hesabı')));
      if (a.on) {
        adda(t('Yöntem'), sel(a, 'method', [['doan', DC_ARC_METHODS.doan], ['stokes', DC_ARC_METHODS.stokes], ['both', t('İkisi (etikette Doan)')]]));
        adda(t('Ibf esası'), sel(a, 'basis', Object.entries(IBF_BASIS)));
        if (a.basis === 'manual') adda('Ibf [kA]', numIn(a, 'Ibf_kA'));
        adda(t('Ark süresi T [s]'), numIn(a, 'T_s'), t('Koruma cihazının açma süresi (TCC); en çok 2 s önerilir'));
        adda(t('Çalışma mesafesi D [mm]'), numIn(a, 'D_mm'));
        adda('', chk(a, 'box', a.method === 'doan' ? t('Muhafaza içi (Doan çarpanı)') : t('Muhafaza içi')));
        if (a.method !== 'stokes') { if (a.box) adda(t('Muhafaza çarpanı'), numIn(a, 'boxFactor')); }
        if (a.method !== 'doan') { adda(t('Elektrot aralığı z [mm]'), numIn(a, 'gap_mm')); if (a.box) adda(t('Muhafaza a [mm] / k'), h('span', {}, numIn(a, 'a_mm', { placeholder: '100' }), numIn(a, 'k', { placeholder: '0,127', step: '0.001' }))); }
        adda(t('Kullanıcı eşiği [cal/cm²]'), numIn(a, 'thresholdCal'), t('Yaygın uygulama eşiği — standart hükmü değildir'));
      }
      let R = null, err = null;
      try { R = computeSc(st); } catch (e) { err = e; }
      body.replaceChildren(...[
        h('h2', {}, t('DC kısa devre (IEC 61660-1) ve DC ark')), exampleNote(h, scIsExample(st)),
        title(t('Sistem')), g,
        title(t('Kaynaklar')),
        ...st.sc.sources.map((s) => sourceBlock(K, s, st, render)),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          ...Object.entries(SOURCE_KINDS).map(([k, l]) => btn(`+ ${l}`, () => { st.sc.sources.push(newSource(k)); render(); }, 'btn small', { 'data-add': k }))),
        title(t('DC ark')), ga,
        h('div', { style: 'margin-top:6px' }, chk(D.rep, 'report', t('Elektrik hesap raporuna ekle'))),
        err ? h('div', { class: 'bad' }, t('Hesap hatası: {msg}', { msg: err.message })) : null,
        ...(R ? scResultNodes(K, R) : []),
        h('p', { class: 'note' }, SC_NOTE),
      ].filter(Boolean));
    };
    render();
    form.append(body, H.h('div', { class: 'actions' },
      H.h('button', { class: 'btn', type: 'button', onclick: () => exportScCsv().catch((e) => H.toast(e.message, true)) }, t('Eğri CSV')),
      H.h('button', { class: 'btn primary', type: 'button', onclick: () => { flush(); resolve(true); close(); } }, t('Tamam'))));
  });
}

export async function exportScCsv() {
  const H = getHost();
  if (scIsExample(dcRead())) { H.toast(t('Eğri dışa aktarılmadı: bu projede DC verisi girilmedi. Önce DCKISADEVRE penceresinde kendi değerlerinizi girin.'), true); return null; }
  const R = computeSc();
  const T = R.sc.total;
  if (!T?.ok) { H.toast(t('DC kısa devre hesaplanamadı'), true); return null; }
  if (T.incomplete) { H.toast(t('Eğri dışa aktarılmadı: toplam eksik ({list} hesaplanamadı)', { list: T.missing.join(', ') }), true); return null; }
  const rows = [['t_ms', 'i_A'], ...sampleCurve(T, null, 400).map(([tv, i]) => [+(tv * 1000).toFixed(4), +i.toFixed(1)])].map((r) => csvRow(r));
  const text = rows.join('\r\n') + '\r\n';
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob?.(`${name}_dc_kisadevre.csv`, text, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  return text;
}

// ---------------- AKUBOYUT ----------------
const BAT_NOTE = `${BATTERY_REF['PbA-VRLA']} / ${BATTERY_REF.NiCd}. ${BATTERY_REF.note} ${UPS_REF.note} ${t('Havalandırma: {std}, {q}; {verify}', { std: VENT_REF.std, q: VENT_REF.Q, verify: VENT_REF.verify })}`;

const parseTable = parseDischargeTable;

function battResultNodes(K, R) {
  const { h, title, tbl, td, issues } = K;
  const out = [];
  const b = R.batt;
  if (b.ok) {
    out.push(title(t('Görev çevrimi bölümleri ({std}, {chem})', { std: b.std, chem: b.chemLabel })));
    out.push(tbl([tc('akü', 'Bölüm'), t('Periyot'), 'ΔA [A]', t('T [dk]'), 'Kt [h]', 'ΔA·Kt [Ah]'], b.sections.flatMap((s) => s.rows.map((r, j) => h('tr', {},
      td(j ? '' : `S${s.s}${s.skip ? t(' (belirleyici değil)') : ''}`, false), td(String(r.p)), td(f(r.dA, 1)), td(f(r.T, 1)), td(f(r.Kt, 4)), td(f(r.v, 2)))))
      .concat(b.sections.map((s) => h('tr', {}, td(t('S{s} toplam', { s: s.s }), false), td(''), td(''), td(''), td(''), td(f(s.F, 2), true, { style: 'text-align:right;font-weight:700' }))))));
    out.push(h('div', { 'data-dc': 'batt' }, `F = max Fs (S${b.sMax}) ${f(b.Fmax, 2)}${b.FR ? t(' + rastgele {v}', { v: f(b.FR, 2) }) : ''} = ${f(b.F, 2)} Ah;  C = F · Tt · DM · AF = ${f(b.F, 2)} · ${f(b.Tt, 3)} · ${f(b.DM, 2)} · ${f(b.AF, 2)} = `,
      h('b', {}, `${isr(b.sinir)}${f(b.C, 1)} Ah`), b.pick ? t('  →  seçilen {v} Ah', { v: f(b.pick, 0) }) : ''));
    out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Tt: {src}. {kt}. Görev çevrimi toplamı {ah} Ah.', { src: b.TtSrc, kt: b.userTable ? t('Kt: girilen/katalog boşalma tablosu') : t('Kt: kurgusal Peukert eğrisi (ön boyutlandırma)'), ah: f(b.totalAh, 1) })));
    if (b.cells?.ok) out.push(h('div', {}, t('Hücre sayısı n = {n}{auto}, bitiş gerilimi {vend} V/hücre, tampon {vf} V, en yüksek {vmax} V', { n: b.cells.n, auto: b.cells.auto ? ' (Umax / Ucell,max)' : '', vend: f(b.cells.Vend, 3), vf: f(b.cells.Vfloat_sys, 1), vmax: f(b.cells.Vmax_sys, 1) })));
  }
  if (R.ups) {
    const a = R.ups.autonomy, q = R.ups.required;
    out.push(title(t('KGK yedekleme süresi (IEC 62040-3)')));
    if (a.ok) out.push(h('div', { 'data-dc': 'ups' }, t('Pdc = {p} kW, Idc ≈ {i} A (Uort {u} V) → yedekleme süresi ≈ ', { p: f(a.Pdc / 1000, 2), i: f(a.Idc, 1), u: f(a.Uavg, 0) }).replace(a.sinir ? /≈ *$/ : /$^/, ''), h('b', {}, t('{v} dk', { v: isr(a.sinir) + f(a.t_min, 1) })), ` (${a.method === 'table' ? t('sabit güç tablosu') : 'Peukert'})`));
    if (q.ok) out.push(h('div', {}, t('İstenen {t} dk için gereken kapasite ≈ {c} Ah/dizi (enerji {e} kWh akü tarafı)', { t: f(q.t_min, 0), c: f(q.C_Ah, 1), e: f(q.E_Wh / 1000, 2) })));
  }
  if (R.vent?.ok) {
    const v = R.vent;
    out.push(title(t('Akü odası havalandırması (IEC 62485-2)')));
    out.push(h('div', { 'data-dc': 'vent' }, `Q = 0,05 · ${v.n} · ${f(v.Igas, 2)} · ${f(v.Crt, 0)} · 10⁻³ = `, h('b', {}, `${f(v.Q_m3h, 3)} m³/h`),
      t(';  doğal havalandırma açıklığı A = 28·Q = {a} cm²;  güvenlik mesafesi d = {d} mm  (Igas: {src})', { a: f(v.A_cm2, 0), d: f(v.d_mm, 0), src: v.IgasSrc })));
  }
  if (R.issues.length) { out.push(title(t('Bulgular'))); out.push(...issues(R.issues)); }
  return out;
}

export function openBatteryDialog() {
  const H = getHost();
  const D = draft('usedBatt'), st = D.st;
  return H.openDlg((form, resolve, close) => {
    const body = H.h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px', 'data-dc': 'batt' });
    const render = () => {
      D.save();
      const K = kit(H, render);
      const { h, numIn, sel, chk, title, grid, tbl, td, btn } = K;
      const B = st.batt;
      const g = grid();
      const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
      add(t('Kimya / yöntem'), sel(B, 'chem', CHEM_KEYS.map((k) => [k, `${CHEMS[k].label} — ${CHEMS[k].std}`])));
      add(t('Katalog kaydı (boşalma tablosu)'), sel(B, 'catalogId', [[null, t('— elle / kurgusal eğri —')], ...dcRecords('BATTERY').map((r) => [r.id, recordText(r)])], { onchange: (e) => { const eski = B.catalogId; B.catalogId = e.target.value || null; embed(B.catalogId); pickRec(B, B.catalogId, 'batt', eski); render(); } }));
      add(t('Sistem Umax / Umin [V]'), h('span', {}, numIn(B, 'Umax_V'), numIn(B, 'Umin_V')));
      add(t('Hücre sayısı n'), numIn(B, 'n', { step: '1', placeholder: t('otomatik') }));
      add(t('En düşük elektrolit sıcaklığı [°C]'), numIn(B, 'T_C'));
      add(t('Sıcaklık çarpanı Tt'), numIn(B, 'Tt', { placeholder: t('tipik'), step: '0.01' }), t('Üretici / standart tablo değeri girilmesi önerilir'));
      add(t('Tasarım payı DM'), numIn(B, 'DM', { step: '0.01' })); add(t('Yaşlanma çarpanı AF'), numIn(B, 'AF', { step: '0.01' }));
      add(t('Referans kapasite Cref [Ah]'), numIn(B, 'Cref_Ah'), t('Girilen boşalma tablosunun ait olduğu hücrenin anma kapasitesi'));
      add(t('Boşalma tablosu (dk;A satırları)'), h('textarea', { rows: 3, style: 'width:160px', placeholder: '1;620\n60;125\n600;20', 'data-k': 'table',
        onchange: (e) => { const tv = parseTable(e.target.value); B.table = tv.length >= 2 ? tv : null; render(); } }, (B.table || []).map((r) => r.join(';')).join('\n')));
      if (B.table) add(t('Tablonun bitiş gerilimi [V/hücre]'), numIn(B, 'tableVend_V', { step: '0.01' }), t('Üreticinin boşalma tablosunun verildiği bitiş gerilimi; boşsa sistemin gereken bitiş gerilimiyle karşılaştırılamaz'));
      add(t('Seçilebilir boyutlar [Ah]'), h('input', { type: 'text', value: (B.sizes || []).join(' '), placeholder: '100 150 200 …', style: 'width:140px',
        onchange: (e) => { B.sizes = String(e.target.value).split(/[\s;,]+/).map(Number).filter((x) => x > 0); render(); } }));
      const pRows = B.periods.map((p, i) => h('tr', {},
        td(String(i + 1)), td(h('input', { type: 'text', value: p.label || '', style: 'width:150px', onchange: (e) => { p.label = e.target.value; render(); } }), false),
        td(numIn(p, 'A', { style: 'width:70px' })), td(numIn(p, 'M', { style: 'width:60px' })),
        td(btn('×', () => { B.periods.splice(i, 1); render(); }, 'btn small', { 'data-act': 'delp' }), false)));
      const R0 = B.random || (B.random = { A: 0, M: 1 });
      let R = null, err = null;
      try { R = computeBattery(st); } catch (e) { err = e; }
      const U = st.ups, gu = grid();
      const addu = (l, e, tip = null) => gu.append(h('label', { title: tip }, l), e);
      addu('', chk(U, 'on', t('KGK yedekleme süresi')));
      if (U.on) {
        addu(t('Yük gücü P [W]'), numIn(U, 'P_W')); addu(t('Evirici verimi η'), numIn(U, 'eta', { step: '0.01' })); addu(t('İstenen yedekleme süresi [dk]'), numIn(U, 't_min'));
        addu(t('Kimya'), sel(U, 'chem', CHEM_KEYS.map((k) => [k, CHEMS[k].label])));
        addu(t('Katalog kaydı'), sel(U, 'catalogId', [[null, t('— elle —')], ...dcRecords('BATTERY').map((r) => [r.id, recordText(r)])], { onchange: (e) => { const eski = U.catalogId; U.catalogId = e.target.value || null; embed(U.catalogId); pickRec(U, U.catalogId, 'ups', eski); render(); } }));
        addu(t('Seri hücre n / paralel dizi'), h('span', {}, numIn(U, 'n', { step: '1' }), numIn(U, 'strings', { step: '1' })));
        addu(t('Kapasite C [Ah] / H [h]'), h('span', {}, numIn(U, 'C_Ah'), numIn(U, 'H_h', { placeholder: t('tipik') })));
        addu('Peukert k', numIn(U, 'k', { placeholder: t('tipik'), step: '0.01' })); addu('AF / Tt', h('span', {}, numIn(U, 'AF', { step: '0.01' }), numIn(U, 'Tt', { step: '0.01', placeholder: '1' })));
        addu('', chk(U, 'useTable', t('Katalog sabit güç tablosunu kullan')));
      }
      const V = st.vent, gv = grid();
      const addv = (l, e, tip = null) => gv.append(h('label', { title: tip }, l), e);
      addv('', chk(V, 'on', t('Akü odası havalandırması')));
      if (V.on) {
        addv(t('Hücre sayısı n'), numIn(V, 'n', { placeholder: t('boyutlandırmadan') })); addv('Crt [Ah]', numIn(V, 'Crt_Ah', { placeholder: t('boyutlandırmadan') }));
        addv(t('Şarj durumu'), sel(V, 'mode', [['float', t('Tampon şarj')], ['boost', t('Hızlı / eşitleme şarjı')]]));
        addv('Igas [mA/Ah]', numIn(V, 'Igas', { placeholder: t('tipik'), step: '0.1' }), t('Igas = I · fg · fs (IEC 62485-2 tablosundan doğrulayın)'));
      }
      body.replaceChildren(...[
        h('h2', {}, t('Akü boyutlandırma (IEEE 485 / IEEE 1115), KGK yedekleme süresi ve havalandırma')), exampleNote(h, battIsExample(st)),
        title(t('Akü ve sistem')), g,
        title(t('Görev çevrimi')),
        tbl(['#', t('Açıklama'), t('Akım A [A]'), t('Süre M [dk]'), ''], pRows),
        h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' },
          btn(t('+ Periyot'), () => { B.periods.push({ label: '', A: 0, M: 1 }); render(); }, 'btn small', { 'data-act': 'addp' }),
          h('span', {}, t('Rastgele yük: '), numIn(R0, 'A', { style: 'width:60px' }), ' A, ', numIn(R0, 'M', { style: 'width:50px' }), t(' dk'))),
        title(t('KGK (UPS)')), gu,
        title(t('Havalandırma')), gv,
        h('div', { style: 'margin-top:6px' }, chk(D.rep, 'report', t('Elektrik hesap raporuna ekle'))),
        err ? h('div', { class: 'bad' }, t('Hesap hatası: {msg}', { msg: err.message })) : null,
        ...(R ? battResultNodes(K, R) : []),
        h('p', { class: 'note' }, BAT_NOTE),
      ].filter(Boolean));
    };
    render();
    form.append(body, H.h('div', { class: 'actions' }, H.h('button', { class: 'btn primary', type: 'button', onclick: () => { flush(); resolve(true); close(); } }, t('Tamam'))));
  });
}

// ---------------- komutlar ----------------
const guard = (fn) => () => { try { const r = fn(); if (r?.catch) r.catch((e) => getHost()?.toast?.(e.message, true)); } catch (e) { getHost()?.toast?.(e.message, true); } };
registerCommand(['DCKISADEVRE', 'DCKD', 'DCSC', 'DCSHORT'], 'dcshortcircuit');
registerCommand(['DCKISADEVRECSV', 'DCSCCSV'], 'dcshortcircuitcsv');
registerCommand(['AKUBOYUT', 'AKÜBOYUT', 'AKUBOYUTLANDIR', 'BATTSIZE'], 'batterysize');
registerAction('dcshortcircuit', guard(openScDialog));
registerAction('dcshortcircuitcsv', guard(exportScCsv));
registerAction('batterysize', guard(openBatteryDialog));
registerMenuItem({ label: t('DC kısa devre (IEC 61660-1) ve DC ark — DCKISADEVRE'), kbd: 'DCKISADEVRE', run: () => getHost().editor.run('dcshortcircuit') });
registerMenuItem({ label: t('Akü boyutlandırma, KGK yedekleme süresi, akü odası havalandırması — AKUBOYUT'), kbd: 'AKUBOYUT', run: () => getHost().editor.run('batterysize') });
registerExportItem({ label: t('DC kısa devre eğrisi (CSV)…'), kbd: 'DCKISADEVRECSV', run: () => getHost().editor.run('dcshortcircuitcsv') });

// LISP: (vc:dcsc-ip) (vc:dcsc-ik) → A · (vc:dcark-e) → J/cm² · (vc:aku-ah) → Ah · (vc:aku-hava) → m³/h
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  // veri girilmemiş projede örnek değerlerin sonucu da verilmez (nil)
  // sınır değer ("en az") sayı olarak verilmez: çağıran onu kesin sonuç sanırdı
  const sc = () => { try { if (scIsExample(dcRead())) return null; const R = computeSc(); return R.sc.total?.incomplete ? { arc: R.arc?.incomplete ? null : R.arc } : R; } catch { return null; } };
  const bt = () => { try { if (battIsExample(dcRead())) return null; return computeBattery(); } catch { return null; } };
  lisp.def('VC:DCSC-IP', () => sc()?.sc?.total?.ip ?? null);
  lisp.def('VC:DCSC-IK', () => sc()?.sc?.total?.Ik ?? null);
  lisp.def('VC:DCARK-E', () => sc()?.arc?.main?.E_J ?? null);
  lisp.def('VC:AKU-AH', () => { const b = bt()?.batt; return b?.sinir === '≥' || b?.sinir === '≈' ? null : b?.C ?? null; });
  lisp.def('VC:AKU-HAVA', () => bt()?.vent?.Q_m3h ?? null);
});

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  reportSection(D, raw, ctx);
});

/** Rapor bölümü (PdfDoc arayüzü: heading, para, kv, table) — test edilebilir */
export function reportSection(D, raw, ctx = {}) {
  const st = normalizeState(raw);
  const C = '0.3 0.3 0.35', BAD = '0.78 0.1 0.1';
  let R = null;
  if (st.usedSc) try { R = runShortCircuit(st, { lookup }); } catch (e) { const msg = tOut('DC kısa devre hesaplanamadı: {msg}', { msg: e.message }); D.para(msg, 8.5, { color: BAD }); sectionFailed(ctx, msg); }
  if (R && st.usedSc && st.sc.sources.length) {
    D.heading(tOut('DC kısa devre akımları — IEC 61660-1'), 2);
    D.kv([[tOut('DC anma gerilimi'), `${fo(st.sc.UnDC_V, 1)} V`], [tOut('Ortak dal'), `Rc = ${fo(st.sc.Rc_ohm, 5)} Ω`], [tOut('Yöntem'), `${SC61660_REF.approx}; ${SC61660_REF.total}`]], 8.5, 40);
    D.table([{ t: tcOut('elektrik', 'Kaynak'), w: 28 }, { t: 'ip kA', w: 12, align: 'right' }, { t: 'tp ms', w: 12, align: 'right' }, { t: 'Ik kA', w: 12, align: 'right' }, { t: 'τ1 ms', w: 12, align: 'right' }, { t: 'τ2 ms', w: 12, align: 'right' }, { t: tOut('Not'), w: 12 }],
      R.sc.parts.map((p) => [p.name || p.kind, p.ok ? fo(p.ip / 1000, 3) : '—', p.ok ? fo(p.tp * 1000, 2) : '—', p.ok ? fo(p.Ik / 1000, 3) : '—', p.ok ? fo(p.tau1 * 1000, 2) : '—', p.ok ? fo(p.tau2 * 1000, 1) : '—', !p.ok ? tOut('hata') : p.approx ? tOut('yaklaşık') : '']), { pt: 7.5 });
    const T = R.sc.total;
    if (T?.ok && T.incomplete) D.para(tOut('Toplam: {v}', { v: `ip ≥ ${fo(T.ip / 1000, 3)} kA, Ik ≥ ${fo(T.Ik / 1000, 3)} kA` + (T.Ith ? `; Ith(${fo(T.Tk, 2)} s) ≥ ${fo(T.Ith / 1000, 3)} kA` : '') }), 8.5, { bold: true });
    else if (T?.ok) D.para(tOut('Toplam: {v}', { v: `ip = ${fo(T.ip / 1000, 3)} kA, tp = ${fo(T.tp * 1000, 2)} ms, Ik = ${fo(T.Ik / 1000, 3)} kA, τ1 = ${fo(T.tau1 * 1000, 2)} ms, τ2 = ${fo(T.tau2 * 1000, 1)} ms`
      + (T.sigmaP !== 1 ? `, σp = ${fo(T.sigmaP, 3)}, σk = ${fo(T.sigmaK, 3)}` : '') + (T.Ith ? `; Ith(${fo(T.Tk, 2)} s) = ${fo(T.Ith / 1000, 3)} kA` : '') }), 8.5, { bold: true });
    if (R.arc?.ok) {
      const m = R.arc.main, es = R.arc.incomplete ? '≥' : '=';
      D.para(tOut('DC ark — {label}', { label: m.labelText }) + `: Ibf ${es} ${fo(R.arc.Ibf_kA, 3)} kA, Iarc ${es} ${fo(m.Iarc_kA, 3)} kA, E ${es} ${fo(m.E_J, 2)} J/cm² (${fo(m.E_cal, 2)} cal/cm²) @ ${fo(st.arc.D_mm, 0)} mm, AFB ${es} ${fo(m.AFB_mm, 0)} mm, T = ${fo(st.arc.T_s, 3)} s`, 8.5);
      if (m.method === 'doan') D.para(tOut('Doan yöntemi muhafazakâr bir yaklaşımdır (ark direnci = sistem direnci, en büyük güç); IEEE 1584\'te DC yöntemi yoktur.'), 7.8, { color: C });
    }
    for (const i of R.issues.filter((x) => x.severity !== 'info')) D.para(i.severity === 'error' ? tOut('Hata: {text}', { text: toOut(i.text) }) : tOut('Uyarı: {text}', { text: toOut(i.text) }), 7.8, { color: i.severity === 'error' ? BAD : C });
    sectionErrors(ctx, tOut('DC kısa devre'), R.issues, toOut);
    if (scIsExample(st)) { D.para(tOut(EXAMPLE), 8.5, { bold: true, color: BAD }); reportUnchecked(ctx, `${tOut('DC kısa devre')}: ${tOut(EXAMPLE)}`); }
    if (R.sc.parts.some((p) => p.approx)) D.para(tOut('"yaklaşık": standart şekillerinden okunan değer girilmediği için kestirim kullanıldı.'), 7.5, { color: C });
  }
  let B = null;
  if (st.usedBatt) try { B = runBattery(st, { lookup }); } catch (e) { const msg = tOut('Akü boyutlandırma yapılamadı: {msg}', { msg: e.message }); D.para(msg, 8.5, { color: BAD }); sectionFailed(ctx, msg); }
  if (B?.batt && !B.batt.ok) { const msg = tOut('Akü boyutlandırma yapılamadı: {msg}', { msg: B.batt.errors.map((e) => toOut(e)).join('; ') }); D.para(msg, 8.5, { color: BAD }); sectionFailed(ctx, msg); }
  if (B && battIsExample(st)) { D.para(tOut(EXAMPLE), 8.5, { bold: true, color: BAD }); reportUnchecked(ctx, `${tOut('Akü boyutlandırma')}: ${tOut(EXAMPLE)}`); }
  if (B?.batt?.ok) {
    const b = B.batt;
    D.heading(tOut('Akü boyutlandırma — {std} görev çevrimi', { std: b.std }), 2);
    D.table([{ t: tOut('Periyot'), w: 10 }, { t: tOut('Açıklama'), w: 46 }, { t: 'A [A]', w: 14, align: 'right' }, { t: tOut('M [dk]'), w: 14, align: 'right' }], b.periods.map((p, i) => [String(i + 1), p.label || '', fo(p.A, 1), fo(p.M, 1)]), { pt: 7.5 });
    D.table([{ t: tcOut('akü', 'Bölüm'), w: 20 }, { t: 'Fs [Ah]', w: 20, align: 'right' }], b.sections.map((s) => [`S${s.s}`, fo(s.F, 2)]), { pt: 7.5 });
    D.kv([
      [tOut('Kimya'), toOut(b.chemLabel)], [tOut('Düzeltilmemiş boyut F'), tOut('{f} Ah (en büyük bölüm S{s}{fr})', { f: fo(b.F, 2), s: b.sMax, fr: b.FR ? tOut(' + rastgele yük {v} Ah', { v: fo(b.FR, 2) }) : '' })],
      [tOut('Çarpanlar'), `Tt = ${fo(b.Tt, 3)} (${toOut(b.TtSrc)}), DM = ${fo(b.DM, 2)}, AF = ${fo(b.AF, 2)}`],
      [tOut('Gereken anma kapasitesi'), `${isr(b.sinir)}${fo(b.C, 1)} Ah${b.pick ? tOut(' → seçilen {v} Ah', { v: fo(b.pick, 0) }) : ''}`],
      [tOut('Hücre sayısı'), b.cells?.ok ? tOut('{n} (bitiş {v} V/hücre)', { n: b.cells.n, v: fo(b.cells.Vend, 3) }) : '—'],
      [tOut('Kt kaynağı'), b.userTable ? tOut('boşalma tablosu (girdi / katalog)') : tOut('kurgusal Peukert eğrisi — ön boyutlandırma')],
    ], 8.5, 40);
  }
  if (B) { // KGK ve havalandırma akü boyutlandırmasından bağımsızdır: biri hesaplanamazsa öbürünün sonucu gizlenmez
    const rest = B.issues.filter((x) => x.code !== 'DC.BAT.INPUT'); // boyutlandırma hatası yukarıda yazıldı
    sectionErrors(ctx, tOut('Akü boyutlandırma — {std} görev çevrimi', { std: CHEMS[B.batt.chem].std }), rest, toOut);
    const q = B.ups?.required;
    if (B.ups?.autonomy?.ok) D.para(tOut('KGK yedekleme süresi (IEC 62040-3 tasarım tahmini): ≈ {a} dk; istenen {t} dk için ≈ {c} Ah/dizi.', { a: isr(B.ups.autonomy.sinir) + fo(B.ups.autonomy.t_min, 1), t: fo(st.ups.t_min, 0), c: fo(B.ups.required.C_Ah, 1) }).replace('≈ ≥', '≥'), 8.5);
    else if (q?.ok) D.para(`${tOut('KGK yedekleme süresi (IEC 62040-3)')}: ${tOut('İstenen {t} dk için gereken kapasite ≈ {c} Ah/dizi (enerji {e} kWh akü tarafı)', { t: fo(q.t_min, 0), c: fo(q.C_Ah, 1), e: fo(q.E_Wh / 1000, 2) })}`, 8.5);
    if (B.vent?.ok) D.para(tOut('Akü odası havalandırması (IEC 62485-2): Q = 0,05 · n · Igas · Crt · 10⁻³ = 0,05 · {n} · {igas} · {crt} · 10⁻³ = {q} m³/h; doğal havalandırma açıklığı A = {a} cm².', { n: B.vent.n, igas: fo(B.vent.Igas, 2), crt: fo(B.vent.Crt, 0), q: fo(B.vent.Q_m3h, 3), a: fo(B.vent.A_cm2, 0) }), 8.5);
    for (const i of rest.filter((x) => x.severity !== 'info')) D.para(i.severity === 'error' ? tOut('Hata: {text}', { text: toOut(i.text) }) : tOut('Uyarı: {text}', { text: toOut(i.text) }), 7.8, { color: i.severity === 'error' ? BAD : C });
    D.para(toOut(BATTERY_REF.note), 7.5, { color: C });
  }
}
