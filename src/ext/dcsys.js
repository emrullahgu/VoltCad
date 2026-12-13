// DC sistem hesapları arayüzü (Dalga 3A dcsys): IEC 61660-1 DC kısa devre + DC ark (Doan / Stokes–Oppenlander) ve
// akü boyutlandırma (IEEE 485 / IEEE 1115) + KGK özerkliği (IEC 62040-3) + akü odası havalandırması (IEC 62485-2).
//   DCKISADEVRE, DCKD, DCSC, DCSHORT          DC kısa devre ve DC ark penceresi
//   DCKISADEVRECSV, DCSCCSV                   toplam kısa devre eğrisini CSV olarak dışa aktarır
//   AKUBOYUT, AKÜBOYUT, AKUBOYUTLANDIR, BATTSIZE  akü / KGK / havalandırma penceresi
// Saf mantık: src/dc/{sc61660,battery,ups,ventilation,study,schema}.js, src/arcflash/dcarc.js · Belge: docs/features/dcsys.md
// Kalıcılık: proje eklenti verisi project.ext.dcsys (.vcad ve tarayıcı proje kaydı). Çizim nesnesi üretmez; DXF'e yazılmaz.
// Elektrik hesap raporuna registerReportSection ile bölüm ekler (reports.js / elreport.js düzenlenmez).
import {
  registerCommand, registerAction, registerMenuItem, registerExportItem, registerReportSection, registerLispInstaller, extData, getHost,
} from '../ext-api.js';
import { S as CAT, syncProjectLayer } from './catalog.js';
import { normalizeState, defaultState, newSource, runShortCircuit, runBattery, applyCatalogRecord, parseDischargeTable, SOURCE_KINDS, IBF_BASIS } from '../dc/study.js';
import { sampleCurve, SC61660_REF } from '../dc/sc61660.js';
import { CHEMS, CHEM_KEYS, BATTERY_REF } from '../dc/battery.js';
import { UPS_REF } from '../dc/ups.js';
import { VENT_REF } from '../dc/ventilation.js';
import { DC_ARC_METHODS } from '../arcflash/dcarc.js';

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
const pickRec = (o, id, target) => { if (id) applyCatalogRecord(o, lookup(id), target); };

/** Geçerli proje için iki çalışma */
export function computeSc(st = null) { return runShortCircuit(st || dcRead(), { lookup }); }
export function computeBattery(st = null) { return runBattery(st || dcRead(), { lookup }); }

// ---------------- biçim yardımcıları ----------------
const f = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
const SEVC = { error: 'var(--danger)', warning: '#c98a00', info: 'var(--muted)' };
const SEVM = { error: '✖', warning: '⚠', info: 'ℹ' };

function kit(H, rerender) {
  const { h } = H;
  const val = (v) => (v === '' || v == null ? '' : String(v));
  const numIn = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: val(o[k]), 'data-k': k, style: 'width:80px', ...a,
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
  + 'Şekillerden okunan değerler (akü tpB/τ1B, doğrultucu κD) girilmezse yaklaşık kestirim kullanılır ve sonuçta "yaklaşık" yazılır. '
  + `${SC61660_REF.verify} DC ark: IEEE 1584'te DC yöntemi yoktur; Doan yöntemi muhafazakâr (en büyük güç) yaklaşımdır. Sonuçlar tasarım yardımıdır.`;

function sourceBlock(K, s, st, rerender) {
  const { h, numIn, sel, chk, grid, btn } = K;
  const g = grid();
  const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
  add('Ad', h('input', { type: 'text', value: s.name || '', style: 'width:140px', onchange: (e) => { s.name = e.target.value; rerender(); } }));
  if (s.kind === 'battery' || s.kind === 'rectifier') {
    const kind = s.kind === 'battery' ? 'BATTERY' : 'RECTIFIER';
    const recs = dcRecords(kind);
    add('Katalog kaydı', sel(s, 'catalogId', [[null, '— elle —'], ...recs.map((r) => [r.id, r.description])], { onchange: (e) => { s.catalogId = e.target.value || null; embed(s.catalogId); pickRec(s, s.catalogId, s.kind); rerender(); } }),
      'Katalogdaki akü/doğrultucu (KATALOG). Seçimde kaydın değerleri alanlara yazılır; boş bırakılan alanlar hesapta kayıttan tamamlanır; kayıt projeye gömülür.');
  }
  if (s.kind === 'battery') {
    add('Anma gerilimi UnB [V]', numIn(s, 'UnB_V'));
    add('Seri hücre/blok sayısı', numIn(s, 'cells', { step: '1' }));
    add('Hücre/blok iç direnci Ri [mΩ]', numIn(s, 'Ri_mOhm', { placeholder: 'katalog' }), 'Üretici verisi (IEC 60896 iç direnç / kısa devre akımı)');
    add('Hücre bağlantıları toplamı [mΩ]', numIn(s, 'Rconn_mOhm'));
    add('RB doğrudan [Ω]', numIn(s, 'RB_ohm', { placeholder: 'n·Ri + bağl.' }), 'Girilirse hücre sayısı ve Ri yerine kullanılır');
    add('Akü dalı iletken direnci RBL [Ω]', numIn(s, 'RBL_ohm', { step: '0.0001' }));
    add('Akü dalı endüktansı LBBr [H]', numIn(s, 'LBBr_H', { step: '0.000001' }));
    add('tpB (Şekil 12) [s]', numIn(s, 'tp_s', { placeholder: 'model' }), 'Boş: fiziksel model kestirimi (yaklaşık)');
    add('τ1B (Şekil 12) [s]', numIn(s, 'tau1_s', { placeholder: 'model' }));
  } else if (s.kind === 'rectifier') {
    add('AC anma gerilimi UnN [V]', numIn(s, 'UnN_V'), 'Doğrultucu AC girişindeki faz arası gerilim');
    add('Gerilim çarpanı c', numIn(s, 'c', { step: '0.01' }));
    add('Frekans [Hz]', numIn(s, 'f_Hz'));
    add('AC empedansı girişi', sel(s, 'zMode', [['network', 'Şebeke + trafo verisinden'], ['direct', 'RN, XN doğrudan']]));
    if (s.zMode === 'direct') {
      add('RN [Ω]', numIn(s, 'RN_ohm', { step: '0.0001' })); add('XN [Ω]', numIn(s, 'XN_ohm', { step: '0.0001' }));
    } else {
      add('Şebeke S"kQ [MVA]', numIn(s, 'SkQ_MVA')); add('Şebeke R/X', numIn(s, 'RXQ', { step: '0.01' }));
      add('Trafo Sr [kVA]', numIn(s, 'Sr_kVA')); add('Trafo uk [%]', numIn(s, 'uk_pct')); add('Trafo Pk [W]', numIn(s, 'Pk_W'));
      add('Komütasyon bobini R [Ω]', numIn(s, 'Rc_ohm', { step: '0.0001' })); add('Komütasyon bobini X [Ω]', numIn(s, 'Xc_ohm', { step: '0.0001' }));
    }
    add('DC dalı RDBr [Ω]', numIn(s, 'RDBr_ohm', { step: '0.0001' })); add('DC dalı LDBr [H]', numIn(s, 'LDBr_H', { step: '0.0001' }), 'Yumuşatma bobini + iletken');
    add('κD (Şekil 8) [-]', numIn(s, 'kappa', { placeholder: 'LDBr = 0 eğrisi' }));
    add('Akım sınırı Ilim [A]', numIn(s, 'Ilim_A', { placeholder: 'yok' }), 'Elektronik akım sınırlaması (üretici verisi); yalnız yarı kalıcı akımı sınırlar');
  } else {
    add('ip [A]', numIn(s, 'ip_A')); add('Ik [A]', numIn(s, 'Ik_A')); add('tp [s]', numIn(s, 'tp_s')); add('τ1 [s]', numIn(s, 'tau1_s')); add('τ2 [s]', numIn(s, 'tau2_s'));
  }
  return h('div', { style: 'border:1px solid var(--border, #8884);border-radius:4px;padding:6px;margin:4px 0', 'data-src': s.id },
    h('div', { class: 'row', style: 'gap:6px;align-items:center' }, chk(s, 'on', `${SOURCE_KINDS[s.kind]}`),
      btn('Sil', () => { st.sc.sources.splice(st.sc.sources.indexOf(s), 1); rerender(); }, 'btn small', { 'data-act': 'del' })), g);
}

function scResultNodes(K, R) {
  const { h, title, tbl, td, issues } = K;
  const out = [];
  const T = R.sc.total;
  out.push(title('Kısmi kısa devre akımları'));
  out.push(tbl(['Kaynak', 'ip kA', 'tp ms', 'Ik kA', 'τ1 ms', 'τ2 ms', 'not'], R.sc.parts.map((p) => h('tr', {},
    td(p.name || p.src?.name || p.kind, false), td(p.ok ? f(p.ip / 1000, 3) : '—'), td(p.ok ? f(p.tp * 1000, 2) : '—'), td(p.ok ? f(p.Ik / 1000, 3) : '—'),
    td(p.ok ? f(p.tau1 * 1000, 2) : '—'), td(p.ok ? f(p.tau2 * 1000, 1) : '—'), td(!p.ok ? 'hata' : p.approx ? 'yaklaşık' : '', false)))));
  if (T?.ok) {
    out.push(title('Toplam (arıza yeri)'));
    out.push(h('div', { 'data-dc': 'total' }, `ip = ${f(T.ip / 1000, 3)} kA, tp = ${f(T.tp * 1000, 2)} ms, Ik = ${f(T.Ik / 1000, 3)} kA, τ1 = ${f(T.tau1 * 1000, 2)} ms, τ2 = ${f(T.tau2 * 1000, 1)} ms`
      + (T.sigmaP !== 1 ? `  ·  σp = ${f(T.sigmaP, 3)}, σk = ${f(T.sigmaK, 3)}` : '') + (T.Ith ? `  ·  Ith(${f(T.Tk, 2)} s) = ${f(T.Ith / 1000, 3)} kA` : '')));
    out.push(svgCurve(h, T));
  }
  if (R.arc?.ok) {
    const m = R.arc.main;
    out.push(title(`DC ark — ${m.labelText}`));
    out.push(h('div', { 'data-dc': 'arc' }, `Ibf = ${f(R.arc.Ibf_kA, 3)} kA (${IBF_BASIS[R.arc.basis]}), Iarc = ${f(m.Iarc_kA, 3)} kA, E = ${f(m.E_J, 2)} J/cm² (${f(m.E_cal, 2)} cal/cm²), AFB = ${f(m.AFB_mm, 0)} mm`));
    if (R.arc.method === 'both' && R.arc.stokes?.ok) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, `Karşılaştırma — ${R.arc.stokes.labelText}: Iarc = ${f(R.arc.stokes.Iarc_kA, 3)} kA, Varc = ${f(R.arc.stokes.Varc_V, 1)} V, E = ${f(R.arc.stokes.E_J, 2)} J/cm², AFB = ${f(R.arc.stokes.AFB_mm, 0)} mm`));
  }
  if (R.issues.length) { out.push(title('Bulgular')); out.push(...issues(R.issues)); }
  // ayrıntı (bağıntılar)
  for (const p of R.sc.parts.filter((x) => x.ok && x.steps)) {
    out.push(h('details', {}, h('summary', {}, `${p.name} — bağıntılar`), ...p.steps.map(([sym, fm, v, u]) => h('div', { style: 'font-size:11px' }, `${sym} = ${fm ? fm + ' = ' : ''}${f(v, 4)} ${u}`))));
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
  const st = dcState();
  st.usedSc = true;
  return H.openDlg((form, resolve, close) => {
    const body = H.h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px', 'data-dc': 'sc' });
    const render = () => {
      persist();
      const K = kit(H, render);
      const { h, numIn, sel, chk, title, grid, btn } = K;
      const g = grid();
      const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
      add('DC anma gerilimi UnDC [V]', numIn(st.sc, 'UnDC_V'));
      add('Ortak dal direnci Rc [Ω]', numIn(st.sc, 'Rc_ohm', { step: '0.0001' }), 'Kaynakların ortak barasından arıza yerine kadar (σ düzeltme çarpanları)');
      add('Joule integrali süresi Tk [s]', numIn(st.sc, 'Tk_s'));
      add('Koruma DC kesme kapasitesi [kA]', numIn(st.sc, 'Icu_kA', { placeholder: 'denetim yok' }));
      const a = st.arc, ga = grid();
      const adda = (l, e, tip = null) => ga.append(h('label', { title: tip }, l), e);
      adda('', chk(a, 'on', 'DC ark hesabı'));
      if (a.on) {
        adda('Yöntem', sel(a, 'method', [['doan', DC_ARC_METHODS.doan], ['stokes', DC_ARC_METHODS.stokes], ['both', 'İkisi (etikette Doan)']]));
        adda('Ibf esası', sel(a, 'basis', Object.entries(IBF_BASIS)));
        if (a.basis === 'manual') adda('Ibf [kA]', numIn(a, 'Ibf_kA'));
        adda('Ark süresi T [s]', numIn(a, 'T_s'), 'Koruma cihazının açma süresi (TCC); en çok 2 s önerilir');
        adda('Çalışma mesafesi D [mm]', numIn(a, 'D_mm'));
        if (a.method !== 'stokes') { adda('', chk(a, 'box', 'Muhafaza içi (Doan çarpanı)')); if (a.box) adda('Muhafaza çarpanı', numIn(a, 'boxFactor')); }
        if (a.method !== 'doan') { adda('Elektrot aralığı z [mm]', numIn(a, 'gap_mm')); adda('Muhafaza a [mm] / k', h('span', {}, numIn(a, 'a_mm', { placeholder: '100' }), numIn(a, 'k', { placeholder: '0,127', step: '0.001' }))); }
        adda('Kullanıcı eşiği [cal/cm²]', numIn(a, 'thresholdCal'), 'Yaygın uygulama eşiği — standart hükmü değildir');
      }
      let R = null, err = null;
      try { R = computeSc(st); } catch (e) { err = e; }
      body.replaceChildren(...[
        h('h2', {}, 'DC kısa devre (IEC 61660-1) ve DC ark'),
        title('Sistem'), g,
        title('Kaynaklar'),
        ...st.sc.sources.map((s) => sourceBlock(K, s, st, render)),
        h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap' },
          ...Object.entries(SOURCE_KINDS).map(([k, l]) => btn(`+ ${l}`, () => { st.sc.sources.push(newSource(k)); render(); }, 'btn small', { 'data-add': k }))),
        title('DC ark'), ga,
        h('div', { style: 'margin-top:6px' }, chk(st, 'report', 'Elektrik hesap raporuna ekle')),
        err ? h('div', { class: 'bad' }, `Hesap hatası: ${err.message}`) : null,
        ...(R ? scResultNodes(K, R) : []),
        h('p', { class: 'note' }, SC_NOTE),
      ].filter(Boolean));
    };
    render();
    form.append(body, H.h('div', { class: 'actions' },
      H.h('button', { class: 'btn', type: 'button', onclick: () => exportScCsv().catch((e) => H.toast(e.message, true)) }, 'Eğri CSV'),
      H.h('button', { class: 'btn primary', type: 'button', onclick: () => { flush(); resolve(true); close(); } }, 'Tamam')));
  });
}

export async function exportScCsv() {
  const H = getHost();
  const R = computeSc();
  const T = R.sc.total;
  if (!T?.ok) { H.toast('DC kısa devre hesaplanamadı', true); return null; }
  const rows = ['t_ms;i_A', ...sampleCurve(T, null, 400).map(([tv, i]) => `${(tv * 1000).toFixed(4).replace('.', ',')};${i.toFixed(1).replace('.', ',')}`)];
  const text = rows.join('\r\n') + '\r\n';
  const name = String(H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
  await H.saveBlob?.(`${name}_dc_kisadevre.csv`, text, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  return text;
}

// ---------------- AKUBOYUT ----------------
const BAT_NOTE = `${BATTERY_REF['PbA-VRLA']} / ${BATTERY_REF.NiCd}. ${BATTERY_REF.note} ${UPS_REF.note} Havalandırma: ${VENT_REF.std}, ${VENT_REF.Q}; ${VENT_REF.verify}`;

const parseTable = parseDischargeTable;

function battResultNodes(K, R) {
  const { h, title, tbl, td, issues } = K;
  const out = [];
  const b = R.batt;
  if (b.ok) {
    out.push(title(`Görev çevrimi bölümleri (${b.std}, ${b.chemLabel})`));
    out.push(tbl(['Bölüm', 'Periyot', 'ΔA [A]', 'T [dk]', 'Kt [h]', 'ΔA·Kt [Ah]'], b.sections.flatMap((s) => s.rows.map((r, j) => h('tr', {},
      td(j ? '' : `S${s.s}${s.skip ? ' (belirleyici değil)' : ''}`, false), td(String(r.p)), td(f(r.dA, 1)), td(f(r.T, 1)), td(f(r.Kt, 4)), td(f(r.v, 2)))))
      .concat(b.sections.map((s) => h('tr', {}, td(`S${s.s} toplam`, false), td(''), td(''), td(''), td(''), td(f(s.F, 2), true, { style: 'text-align:right;font-weight:700' }))))));
    out.push(h('div', { 'data-dc': 'batt' }, `F = max Fs (S${b.sMax}) ${f(b.Fmax, 2)}${b.FR ? ` + rastgele ${f(b.FR, 2)}` : ''} = ${f(b.F, 2)} Ah;  C = F · Tt · DM · AF = ${f(b.F, 2)} · ${f(b.Tt, 3)} · ${f(b.DM, 2)} · ${f(b.AF, 2)} = `,
      h('b', {}, `${f(b.C, 1)} Ah`), b.pick ? `  →  seçilen ${f(b.pick, 0)} Ah` : ''));
    out.push(h('div', { class: 'muted', style: 'font-size:11px' }, `Tt: ${b.TtSrc}. ${b.userTable ? 'Kt: girilen/katalog boşalma tablosu' : 'Kt: kurgusal Peukert eğrisi (ön boyutlandırma)'}. Görev çevrimi toplamı ${f(b.totalAh, 1)} Ah.`));
    if (b.cells?.ok) out.push(h('div', {}, `Hücre sayısı n = ${b.cells.n}${b.cells.auto ? ' (Umax / Ucell,max)' : ''}, bitiş gerilimi ${f(b.cells.Vend, 3)} V/hücre, tampon ${f(b.cells.Vfloat_sys, 1)} V, en yüksek ${f(b.cells.Vmax_sys, 1)} V`));
  }
  if (R.ups) {
    const a = R.ups.autonomy, q = R.ups.required;
    out.push(title('KGK özerkliği (IEC 62040-3)'));
    if (a.ok) out.push(h('div', { 'data-dc': 'ups' }, `Pdc = ${f(a.Pdc / 1000, 2)} kW, Idc ≈ ${f(a.Idc, 1)} A (Uort ${f(a.Uavg, 0)} V) → özerklik ≈ `, h('b', {}, `${f(a.t_min, 1)} dk`), ` (${a.method === 'table' ? 'sabit güç tablosu' : 'Peukert'})`));
    if (q.ok) out.push(h('div', {}, `İstenen ${f(q.t_min, 0)} dk için gereken kapasite ≈ ${f(q.C_Ah, 1)} Ah/dizi (enerji ${f(q.E_Wh / 1000, 2)} kWh akü tarafı)`));
  }
  if (R.vent?.ok) {
    const v = R.vent;
    out.push(title('Akü odası havalandırması (IEC 62485-2)'));
    out.push(h('div', { 'data-dc': 'vent' }, `Q = 0,05 · ${v.n} · ${f(v.Igas, 2)} · ${f(v.Crt, 0)} · 10⁻³ = `, h('b', {}, `${f(v.Q_m3h, 3)} m³/h`),
      `;  doğal havalandırma açıklığı A = 28·Q = ${f(v.A_cm2, 0)} cm²;  güvenlik mesafesi d = ${f(v.d_mm, 0)} mm  (Igas: ${v.IgasSrc})`));
  }
  if (R.issues.length) { out.push(title('Bulgular')); out.push(...issues(R.issues)); }
  return out;
}

export function openBatteryDialog() {
  const H = getHost();
  const st = dcState();
  st.usedBatt = true;
  return H.openDlg((form, resolve, close) => {
    const body = H.h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px', 'data-dc': 'batt' });
    const render = () => {
      persist();
      const K = kit(H, render);
      const { h, numIn, sel, chk, title, grid, tbl, td, btn } = K;
      const B = st.batt;
      const g = grid();
      const add = (l, e, tip = null) => g.append(h('label', { title: tip }, l), e);
      add('Kimya / yöntem', sel(B, 'chem', CHEM_KEYS.map((k) => [k, `${CHEMS[k].label} — ${CHEMS[k].std}`])));
      add('Katalog kaydı (boşalma tablosu)', sel(B, 'catalogId', [[null, '— elle / kurgusal eğri —'], ...dcRecords('BATTERY').map((r) => [r.id, r.description])], { onchange: (e) => { B.catalogId = e.target.value || null; embed(B.catalogId); pickRec(B, B.catalogId, 'batt'); render(); } }));
      add('Sistem Umax / Umin [V]', h('span', {}, numIn(B, 'Umax_V'), numIn(B, 'Umin_V')));
      add('Hücre sayısı n', numIn(B, 'n', { step: '1', placeholder: 'otomatik' }));
      add('En düşük elektrolit sıcaklığı [°C]', numIn(B, 'T_C'));
      add('Sıcaklık çarpanı Tt', numIn(B, 'Tt', { placeholder: 'tipik', step: '0.01' }), 'Üretici / standart tablo değeri girilmesi önerilir');
      add('Tasarım payı DM', numIn(B, 'DM', { step: '0.01' })); add('Yaşlanma çarpanı AF', numIn(B, 'AF', { step: '0.01' }));
      add('Referans kapasite Cref [Ah]', numIn(B, 'Cref_Ah'), 'Girilen boşalma tablosunun ait olduğu hücrenin anma kapasitesi');
      add('Boşalma tablosu (dk;A satırları)', h('textarea', { rows: 3, style: 'width:160px', placeholder: '1;620\n60;125\n600;20', 'data-k': 'table',
        onchange: (e) => { const tv = parseTable(e.target.value); B.table = tv.length >= 2 ? tv : null; render(); } }, (B.table || []).map((r) => r.join(';')).join('\n')));
      add('Seçilebilir boyutlar [Ah]', h('input', { type: 'text', value: (B.sizes || []).join(' '), placeholder: '100 150 200 …', style: 'width:140px',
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
      addu('', chk(U, 'on', 'KGK özerkliği'));
      if (U.on) {
        addu('Yük gücü P [W]', numIn(U, 'P_W')); addu('Evirici verimi η', numIn(U, 'eta', { step: '0.01' })); addu('İstenen özerklik [dk]', numIn(U, 't_min'));
        addu('Kimya', sel(U, 'chem', CHEM_KEYS.map((k) => [k, CHEMS[k].label])));
        addu('Katalog kaydı', sel(U, 'catalogId', [[null, '— elle —'], ...dcRecords('BATTERY').map((r) => [r.id, r.description])], { onchange: (e) => { U.catalogId = e.target.value || null; embed(U.catalogId); pickRec(U, U.catalogId, 'ups'); render(); } }));
        addu('Seri hücre n / paralel dizi', h('span', {}, numIn(U, 'n', { step: '1' }), numIn(U, 'strings', { step: '1' })));
        addu('Kapasite C [Ah] / H [h]', h('span', {}, numIn(U, 'C_Ah'), numIn(U, 'H_h', { placeholder: 'tipik' })));
        addu('Peukert k', numIn(U, 'k', { placeholder: 'tipik', step: '0.01' })); addu('AF / Tt', h('span', {}, numIn(U, 'AF', { step: '0.01' }), numIn(U, 'Tt', { step: '0.01', placeholder: '1' })));
        addu('', chk(U, 'useTable', 'Katalog sabit güç tablosunu kullan'));
      }
      const V = st.vent, gv = grid();
      const addv = (l, e, tip = null) => gv.append(h('label', { title: tip }, l), e);
      addv('', chk(V, 'on', 'Akü odası havalandırması'));
      if (V.on) {
        addv('Hücre sayısı n', numIn(V, 'n', { placeholder: 'boyutlandırmadan' })); addv('Crt [Ah]', numIn(V, 'Crt_Ah', { placeholder: 'boyutlandırmadan' }));
        addv('Şarj durumu', sel(V, 'mode', [['float', 'Tampon şarj'], ['boost', 'Hızlı / eşitleme şarjı']]));
        addv('Igas [mA/Ah]', numIn(V, 'Igas', { placeholder: 'tipik', step: '0.1' }), 'Igas = I · fg · fs (IEC 62485-2 tablosundan doğrulayın)');
      }
      body.replaceChildren(...[
        h('h2', {}, 'Akü boyutlandırma (IEEE 485 / IEEE 1115), KGK özerkliği ve havalandırma'),
        title('Akü ve sistem'), g,
        title('Görev çevrimi'),
        tbl(['#', 'Açıklama', 'Akım A [A]', 'Süre M [dk]', ''], pRows),
        h('div', { class: 'row', style: 'gap:6px;align-items:center;flex-wrap:wrap' },
          btn('+ Periyot', () => { B.periods.push({ label: '', A: 0, M: 1 }); render(); }, 'btn small', { 'data-act': 'addp' }),
          h('span', {}, 'Rastgele yük: ', numIn(R0, 'A', { style: 'width:60px' }), ' A, ', numIn(R0, 'M', { style: 'width:50px' }), ' dk')),
        title('KGK (UPS)'), gu,
        title('Havalandırma'), gv,
        h('div', { style: 'margin-top:6px' }, chk(st, 'report', 'Elektrik hesap raporuna ekle')),
        err ? h('div', { class: 'bad' }, `Hesap hatası: ${err.message}`) : null,
        ...(R ? battResultNodes(K, R) : []),
        h('p', { class: 'note' }, BAT_NOTE),
      ].filter(Boolean));
    };
    render();
    form.append(body, H.h('div', { class: 'actions' }, H.h('button', { class: 'btn primary', type: 'button', onclick: () => { flush(); resolve(true); close(); } }, 'Tamam')));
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
registerMenuItem({ label: 'DC kısa devre (IEC 61660-1) ve DC ark — DCKISADEVRE', kbd: 'DCKISADEVRE', run: () => getHost().editor.run('dcshortcircuit') });
registerMenuItem({ label: 'Akü boyutlandırma, KGK özerkliği, akü odası havalandırması — AKUBOYUT', kbd: 'AKUBOYUT', run: () => getHost().editor.run('batterysize') });
registerExportItem({ label: 'DC kısa devre eğrisi (CSV)…', kbd: 'DCKISADEVRECSV', run: () => getHost().editor.run('dcshortcircuitcsv') });

// LISP: (vc:dcsc-ip) (vc:dcsc-ik) → A · (vc:dcark-e) → J/cm² · (vc:aku-ah) → Ah · (vc:aku-hava) → m³/h
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const sc = () => { try { return computeSc(); } catch { return null; } };
  const bt = () => { try { return computeBattery(); } catch { return null; } };
  lisp.def('VC:DCSC-IP', () => sc()?.sc?.total?.ip ?? null);
  lisp.def('VC:DCSC-IK', () => sc()?.sc?.total?.Ik ?? null);
  lisp.def('VC:DCARK-E', () => sc()?.arc?.main?.E_J ?? null);
  lisp.def('VC:AKU-AH', () => bt()?.batt?.C ?? null);
  lisp.def('VC:AKU-HAVA', () => bt()?.vent?.Q_m3h ?? null);
});

// ---------------- elektrik hesap raporu ----------------
registerReportSection((D) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw || raw.report === false) return;
  reportSection(D, raw);
});

/** Rapor bölümü (PdfDoc arayüzü: heading, para, kv, table) — test edilebilir */
export function reportSection(D, raw) {
  const st = normalizeState(raw);
  const C = '0.3 0.3 0.35', BAD = '0.78 0.1 0.1';
  let R = null;
  if (st.usedSc) try { R = runShortCircuit(st, { lookup }); } catch (e) { D.para(`DC kısa devre hesaplanamadı: ${e.message}`, 8.5, { color: BAD }); }
  if (R && st.usedSc && st.sc.sources.length) {
    D.heading('DC kısa devre akımları — IEC 61660-1', 2);
    D.kv([['DC anma gerilimi', `${f(st.sc.UnDC_V, 1)} V`], ['Ortak dal', `Rc = ${f(st.sc.Rc_ohm, 5)} Ω`], ['Yöntem', `${SC61660_REF.approx}; ${SC61660_REF.total}`]], 8.5, 40);
    D.table([{ t: 'Kaynak', w: 28 }, { t: 'ip kA', w: 12, align: 'right' }, { t: 'tp ms', w: 12, align: 'right' }, { t: 'Ik kA', w: 12, align: 'right' }, { t: 'τ1 ms', w: 12, align: 'right' }, { t: 'τ2 ms', w: 12, align: 'right' }, { t: 'Not', w: 12 }],
      R.sc.parts.map((p) => [p.name || p.kind, p.ok ? f(p.ip / 1000, 3) : '—', p.ok ? f(p.tp * 1000, 2) : '—', p.ok ? f(p.Ik / 1000, 3) : '—', p.ok ? f(p.tau1 * 1000, 2) : '—', p.ok ? f(p.tau2 * 1000, 1) : '—', !p.ok ? 'hata' : p.approx ? 'yaklaşık' : '']), { pt: 7.5 });
    const T = R.sc.total;
    if (T?.ok) D.para(`Toplam: ip = ${f(T.ip / 1000, 3)} kA, tp = ${f(T.tp * 1000, 2)} ms, Ik = ${f(T.Ik / 1000, 3)} kA, τ1 = ${f(T.tau1 * 1000, 2)} ms, τ2 = ${f(T.tau2 * 1000, 1)} ms`
      + (T.sigmaP !== 1 ? `, σp = ${f(T.sigmaP, 3)}, σk = ${f(T.sigmaK, 3)}` : '') + (T.Ith ? `; Ith(${f(T.Tk, 2)} s) = ${f(T.Ith / 1000, 3)} kA` : ''), 8.5, { bold: true });
    if (R.arc?.ok) {
      const m = R.arc.main;
      D.para(`DC ark — ${m.labelText}: Ibf = ${f(R.arc.Ibf_kA, 3)} kA, Iarc = ${f(m.Iarc_kA, 3)} kA, E = ${f(m.E_J, 2)} J/cm² (${f(m.E_cal, 2)} cal/cm²) @ ${f(st.arc.D_mm, 0)} mm, AFB = ${f(m.AFB_mm, 0)} mm, T = ${f(st.arc.T_s, 3)} s`, 8.5);
      if (m.method === 'doan') D.para('Doan yöntemi muhafazakâr bir yaklaşımdır (ark direnci = sistem direnci, en büyük güç); IEEE 1584\'te DC yöntemi yoktur.', 7.8, { color: C });
    }
    for (const i of R.issues.filter((x) => x.severity !== 'info')) D.para(`${i.severity === 'error' ? 'Hata' : 'Uyarı'}: ${i.text}`, 7.8, { color: i.severity === 'error' ? BAD : C });
    if (R.sc.parts.some((p) => p.approx)) D.para('"yaklaşık": standart şekillerinden okunan değer girilmediği için kestirim kullanıldı (docs/features/dcsys.md).', 7.5, { color: C });
  }
  let B = null;
  if (st.usedBatt) try { B = runBattery(st, { lookup }); } catch (e) { D.para(`Akü boyutlandırma yapılamadı: ${e.message}`, 8.5, { color: BAD }); }
  if (B?.batt?.ok) {
    const b = B.batt;
    D.heading(`Akü boyutlandırma — ${b.std} görev çevrimi`, 2);
    D.table([{ t: 'Periyot', w: 10 }, { t: 'Açıklama', w: 46 }, { t: 'A [A]', w: 14, align: 'right' }, { t: 'M [dk]', w: 14, align: 'right' }], b.periods.map((p, i) => [String(i + 1), p.label || '', f(p.A, 1), f(p.M, 1)]), { pt: 7.5 });
    D.table([{ t: 'Bölüm', w: 20 }, { t: 'Fs [Ah]', w: 20, align: 'right' }], b.sections.map((s) => [`S${s.s}`, f(s.F, 2)]), { pt: 7.5 });
    D.kv([
      ['Kimya', b.chemLabel], ['Düzeltilmemiş boyut F', `${f(b.F, 2)} Ah (en büyük bölüm S${b.sMax}${b.FR ? ` + rastgele yük ${f(b.FR, 2)} Ah` : ''})`],
      ['Çarpanlar', `Tt = ${f(b.Tt, 3)} (${b.TtSrc}), DM = ${f(b.DM, 2)}, AF = ${f(b.AF, 2)}`],
      ['Gereken anma kapasitesi', `${f(b.C, 1)} Ah${b.pick ? ` → seçilen ${f(b.pick, 0)} Ah` : ''}`],
      ['Hücre sayısı', b.cells?.ok ? `${b.cells.n} (bitiş ${f(b.cells.Vend, 3)} V/hücre)` : '—'],
      ['Kt kaynağı', b.userTable ? 'boşalma tablosu (girdi / katalog)' : 'kurgusal Peukert eğrisi — ön boyutlandırma'],
    ], 8.5, 40);
    if (B.ups?.autonomy?.ok) D.para(`KGK özerkliği (IEC 62040-3 tasarım tahmini): ≈ ${f(B.ups.autonomy.t_min, 1)} dk; istenen ${f(st.ups.t_min, 0)} dk için ≈ ${f(B.ups.required.C_Ah, 1)} Ah/dizi.`, 8.5);
    if (B.vent?.ok) D.para(`Akü odası havalandırması (IEC 62485-2): Q = 0,05 · n · Igas · Crt · 10⁻³ = 0,05 · ${B.vent.n} · ${f(B.vent.Igas, 2)} · ${f(B.vent.Crt, 0)} · 10⁻³ = ${f(B.vent.Q_m3h, 3)} m³/h; doğal havalandırma açıklığı A = ${f(B.vent.A_cm2, 0)} cm².`, 8.5);
    for (const i of B.issues.filter((x) => x.severity !== 'info')) D.para(`${i.severity === 'error' ? 'Hata' : 'Uyarı'}: ${i.text}`, 7.8, { color: i.severity === 'error' ? BAD : C });
    D.para(BATTERY_REF.note, 7.5, { color: C });
  }
}
