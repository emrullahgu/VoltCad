// Harmonik analizi: Hesap sekmesi türü, HARMONIK komutu (ayrıntılı diyalog + çizime yerleştirme) ve elektrik raporu bölümü.
// Hesap mantığı src/harmonics.js içindedir (DOM'suz, test edilir). Proje verisi: extData('harmonics').
import { boxMax } from '../ui/numinput.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, registerHarmonicSource, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  analyze, normalizeState, DEFAULTS, SPECTRUM_KINDS, H_MAX, idealSpectrum, parseSpectrumCsv, resultsCsv, spectrumSvg, impedanceSvg,
  harmonicEntities, harmonicsReport, ASSUMPTIONS, LAYER, fmtUI, voltLabel, projectHarmonicProfiles, ieeeMissing,
} from '../harmonics.js';
import { linePath } from '../editor.js';
import { calcInputChanged } from './findings.js';
import { t, tn, tc, getLang, withOutLang } from '../i18n.js';
import { pctUi } from '../i18nout.js';
import { isLightTheme } from '../ui/theme.js';
import { noteHeight } from '../schemsize.js';

const KEY = 'harmonics';
let fallback = null;

/** Proje kapsamlı durum (.vcad ve tarayıcıda saklanır) */
export function hmState() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= normalizeState(structuredClone(DEFAULTS)));
  return normalizeState(extData(KEY, structuredClone(DEFAULTS)));
}
registerExtBlank(KEY, hmState);
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } calcInputChanged(); }, 300); };

const WARN = 'color:var(--warn)';
const NOTE = t('Hesap kararlı durum tahminidir; IEEE 519 sınırları PCC\'de ölçümle (istatistiksel) değerlendirilir. Varsayılan değerler (400 V, 1000 kVA / %6 trafo, ideal 6 darbeli 500 A yük) yalnız örnek girdidir — proje verinizi girin. İdeal konvertör spektrumu teoridir; gerçek spektrum üretici verisi veya ölçümle girilmelidir (tablo / CSV). IL, R/X, PEC-R, PLL-R kullanıcı girdisidir.');

/** SVG metnini DOM düğümüne çevirir (innerHTML kullanmadan) */
function svgNode(str) {
  const d = new DOMParser().parseFromString(str, 'image/svg+xml');
  return document.importNode(d.documentElement, true);
}

// ---------------- Form ----------------
const chartTheme = () => (isLightTheme() ? 'light' : 'dark');
function formView(st, { onChange, labelW = '45%' }) {
  const { h } = getHost();
  const wrap = h('div', { class: 'hm-form' });
  const openSpec = new Set();
  const loadName = (L, i) => L.name || t('Yük {v}', { v: i + 1 });
  let cableSel; // kablo denetimi listesi yük adlarını gösterir: ad değişince seçeneği de yenilenir
  const build = () => {
    const grid = () => h('div', { class: 'prop-grid', style: `grid-template-columns:minmax(96px,${labelW}) 1fr;margin-top:6px` });
    const sec = (tl) => h('div', { class: 'section-title', style: 'margin:10px 0 2px' }, tl);
    const num = (obj, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: obj[k] === '' || obj[k] == null ? '' : String(obj[k]), 'data-k': k, ...a,
      oninput: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; onChange(); } });
    const sel = (obj, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; obj[k] = v !== '' && !isNaN(+v) && k !== 'src' && k !== 'sum' ? +v : v; if (rebuild) build(); onChange(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(obj[k]) === String(v) }, l)));
    const add = (g, l, el, title = null) => g.append(h('label', { title }, l), el);

    const g1 = grid();
    add(g1, t('Bara gerilimi Un [V]'), num(st, 'Un', { min: '0' }), t('Fazlar arası anma gerilimi (PCC / bara)'));
    add(g1, t('Frekans f [Hz]'), num(st, 'f', { min: '0' }));
    add(g1, t('Kısa devre gücü'), sel(st, 'src', [['trafo', t('Trafo (+ şebeke) verisinden')], ['sk', t('Sk doğrudan')]], true));
    if (st.src === 'sk') add(g1, 'Sk [MVA]', num(st, 'Sk', { min: '0' }), t('Baradaki üç fazlı kısa devre gücü (X1 = Un²/Sk)'));
    else {
      add(g1, t('Trafo Sn [kVA]'), num(st, 'Sn', { min: '0' }));
      add(g1, t('Trafo uk [%]'), num(st, 'uk', { min: '0' }));
      add(g1, t('Şebeke S"kQ [MVA]'), num(st, 'SkQ', { min: '0', placeholder: t('boş: sonsuz güçlü') }), t('OG şebeke kısa devre gücü; boş bırakılırsa şebeke empedansı ihmal edilir'));
    }
    add(g1, t('R/X (kullanıcı girdisi)'), num(st, 'RX', { min: '0', placeholder: t('boş: 0 (sönümsüz)') }), t('R = (R/X)·X1, frekansla sabit kabul. Boş: R = 0 — rezonans tepesi sönümsüz (en kötü durum)'));

    const g2 = grid();
    add(g2, t('Devredeki Qc [kvar]'), num(st, 'Qc', { min: '0', placeholder: t('boş: kondansatör yok') }), t('Devredeki kademelerin Un\'de verdiği toplam reaktif güç (filtreli kademede reaktörlü kolun verdiği güç)'));
    add(g2, t('Reaktör oranı p [%]'), num(st, 'p', { min: '0', placeholder: t('0: reaktörsüz') }), t('p = XL/XC (üretici kademe verisi); filtreli kademe seri rezonansı h_s = 1/√p'));

    const g3 = grid();
    add(g3, t('IL — en büyük talep akımı [A]'), num(st, 'IL', { min: '0', placeholder: t('boş: IL = I1 (kabul)') }), t('IEEE 519: 15/30 dk en büyük talep akımı (12 ay ortalaması; yeni tesiste öngörülen). TDD ve Isc/IL sınıfı buna göre'));
    add(g3, t('Toplama yöntemi'), sel(st, 'sum', [['arith', t('Aritmetik (en kötü durum)')], ['iec', t('IEC 61000-3-6 toplama yasası (α)')]]));

    const g4 = grid();
    add(g4, t('PEC-R [pu] (üretici)'), num(st, 'PECR', { min: '0', placeholder: t('boş: hesaplanmaz') }), t('Anma koşulunda sargı girdap akımı kaybı, I²R kaybı bazında pu — trafo üreticisinden'));
    add(g4, t('PLL-R [pu] (üretici)'), num(st, 'PLLR', { min: '0', placeholder: t('boş: 1 + PEC-R') }), t('Anma koşulunda en yüksek kayıp bölgesinin yük kaybı yoğunluğu, pu'));
    const loads = st.loads;
    add(g4, t('Kablo kontrolü — devre'), cableSel = sel(st, 'cableOf', [['total', t('Toplam (bara)')], ...loads.map((L, i) => [i, loadName(L, i)])]));

    const list = h('div', { 'data-hm': 'loads' });
    loads.forEach((L, i) => list.append(loadCard(L, i)));
    const csvInput = h('input', { type: 'file', accept: '.csv,.txt', style: 'display:none', onchange: async () => { const f = csvInput.files?.[0]; if (f) await importCsv(f.name, await f.text()); csvInput.value = ''; } });
    const importCsv = async (name, text) => {
      try {
        const res = parseSpectrumCsv(text);
        for (const L of res.loads) loads.push({ name: L.name, n: 1, mode: 'I', I1: L.I1, P: '', cos: 1, spec: 'table', pct: L.pct });
        const noI1 = res.loads.filter((L) => !L.I1).length;
        getHost().toast(t('{name}: {n} yük spektrumu içe aktarıldı{v}{v2}', { name, n: res.loads.length, v: noI1 ? tn(' — {noI1} yük için I1 girin', noI1, { noI1 }) : '', v2: res.warnings.length ? tn(' ({n} uyarı: {v})', res.warnings.length, { v: res.warnings[0] }) : '' }), !!noI1 || !!res.warnings.length);
        build(); onChange();
      } catch (err) { getHost().toast(t('{name}: {msg}', { name, msg: err.message }), true); }
    };
    const csvBtn = h('button', { class: 'btn small', type: 'button', title: t('İlk sütun h, sonraki her sütun bir yükün Ih/I1 % değerleri; isteğe bağlı başlık satırı (yük adları) ve "I1" satırı (A)'), onclick: async () => {
      const desk = window.desktop;
      if (desk?.openFile) { const f = await desk.openFile([{ name: t('Spektrum CSV'), extensions: ['csv', 'txt'] }]); if (f) await importCsv(f.name, new TextDecoder().decode(f.data)); return; }
      csvInput.click();
    } }, t('CSV içe aktar…'));
    const addBtn = h('button', { class: 'btn small', type: 'button', 'data-hm': 'addload', onclick: () => { loads.push({ name: t('Yük {v}', { v: loads.length + 1 }), n: 1, mode: 'I', I1: '', P: '', cos: 1, spec: 'table', pct: {} }); openSpec.add(loads.length - 1); build(); onChange(); } }, t('+ Yük ekle'));

    wrap.replaceChildren(
      sec(t('Bara (PCC) ve şebeke')), g1,
      sec(t('Kompanzasyon')), g2,
      sec(t('Yükler ve harmonik spektrumu')),
      h('p', { class: 'note', 'data-hm': 'namehint' }, t('BOYUTLANDIR satırı adıyla devreye bağlar: adı "pano/devre no" biçiminde yazın (ör. ADP/1). Açıklaması bu adla birebir aynı olan tek bir devre varsa o da tanınır.')), list, h('div', { class: 'row', style: 'margin-top:6px;gap:6px;flex-wrap:wrap' }, addBtn, csvBtn, csvInput),
      sec('IEEE 519'), g3,
      sec(t('Trafo (IEEE C57.110) ve kablo (IEC 60364-5-52 Ek E)')), g4,
    );
  };
  function loadCard(L, i) {
    const { h } = getHost();
    const card = h('div', { 'data-load': String(i), style: 'border:1px solid var(--line);border-radius:6px;padding:6px;margin-top:6px' });
    const rebuildCard = () => card.replaceWith(loadCard(L, i));
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: L[k] === '' || L[k] == null ? '' : String(L[k]), 'data-k': k, ...a,
      oninput: (e) => { L[k] = e.target.value === '' ? '' : +e.target.value; onChange(); } });
    const name = h('input', { type: 'text', value: L.name || '', 'data-k': 'name', placeholder: t('Yük adı'), oninput: (e) => { L.name = e.target.value; cableSel.querySelectorAll('option')[i + 1].textContent = loadName(L, i); onChange(false); } });
    const del = h('button', { class: 'btn small', type: 'button', title: t('Yükü sil'), style: 'flex:0 0 auto', onclick: () => {
      st.loads.splice(i, 1);
      if (st.cableOf !== 'total' && +st.cableOf >= i) st.cableOf = +st.cableOf === i ? 'total' : st.cableOf - 1; // seçim yükü izler, sırasını değil
      build(); onChange();
    } }, '✕');
    const mode = h('select', { 'data-k': 'mode', onchange: (e) => { L.mode = e.target.value; rebuildCard(); onChange(); } },
      h('option', { value: 'I', selected: L.mode !== 'P' }, 'I1 [A]'), h('option', { value: 'P', selected: L.mode === 'P' }, 'P [kW]'));
    const spec = h('select', { 'data-k': 'spec', onchange: (e) => { L.spec = e.target.value; if (L.spec === 'table') openSpec.add(i); rebuildCard(); onChange(); } },
      ...SPECTRUM_KINDS.map(([v, l]) => h('option', { value: v, selected: (L.spec || 'table') === v }, l)));
    const row = (...kids) => h('div', { class: 'row', style: 'gap:4px;margin-top:4px;align-items:center' }, ...kids);
    const lab = (tl, title) => h('span', { class: 'muted', style: 'font-size:11px;flex:0 0 auto', title }, tl);
    const parts = [
      row(name, lab(tc('sayı', 'adet')), num('n', { min: '1', step: '1', style: 'width:56px;flex:0 0 56px' }), del),
      row(mode, L.mode === 'P' ? num('P', { min: '0', placeholder: 'kW' }) : num('I1', { min: '0', placeholder: t('A (birim başına)') }),
        lab('cosφ1', t('Temel bileşen güç katsayısı (yer değiştirme); fazör toplamı için. 1: aritmetik toplam')), num('cos', { min: '0', max: '1', step: '0.01', style: 'width:64px;flex:0 0 64px' })),
      row(spec),
    ];
    if (L.spec === '6p' || L.spec === '12p') {
      parts.push(h('div', { style: WARN + ';font-size:11px;margin-top:4px' }, t('İdeal teori (h = k·p ± 1, Ih/I1 = 1/h) — gerçek spektrum üretici verisidir.')),
        h('button', { class: 'btn small', type: 'button', style: 'margin-top:4px', title: t('İdeal spektrumu düzenlenebilir tabloya kopyalar'), onclick: () => {
          const s = idealSpectrum(L.spec === '12p' ? 12 : 6); L.pct = {}; for (const [k, v] of Object.entries(s)) L.pct[k] = +v.toFixed(3);
          L.spec = 'table'; openSpec.add(i); rebuildCard(); onChange();
        } }, t('Tabloya kopyala ve düzenle')));
    } else {
      const g = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(66px,1fr));gap:3px;margin-top:4px' });
      const cnt = () => Object.keys(L.pct || {}).length;
      const summ = h('summary', { style: 'cursor:pointer;font-size:12px;margin-top:4px' });
      const setSumm = () => { summ.textContent = tn('Spektrum tablosu Ih/I1 [%] (h = 2…{H_MAX}) — {v} değer', cnt(), { H_MAX, v: cnt() }); };
      for (let hh = 2; hh <= H_MAX; hh++) {
        const v = L.pct?.[hh];
        g.append(h('label', { style: 'display:flex;align-items:center;gap:2px;font-size:11px' }, h('span', { style: `width:16px;text-align:right;${hh % 2 ? '' : 'color:var(--muted)'}` }, String(hh)),
          h('input', { type: 'number', step: 'any', min: '0', 'data-h': String(hh), style: 'padding:2px 3px;font-size:11px', value: v === '' || v == null ? '' : String(v),
            oninput: (e) => { L.pct = L.pct || {}; if (e.target.value === '') delete L.pct[hh]; else L.pct[hh] = +e.target.value; setSumm(); onChange(); } })));
      }
      setSumm();
      const det = h('details', { open: openSpec.has(i) || !cnt(), ontoggle: (e) => { if (e.target.open) openSpec.add(i); else openSpec.delete(i); } }, summ, g);
      parts.push(det);
    }
    card.append(...parts);
    return card;
  }
  build();
  wrap.rebuild = build;
  return wrap;
}

// ---------------- Sonuçlar ----------------
/** Penceredeki grafikler: arayüz dilinde (dosyaya kaydedilen SVG belge dilinde kalır) */
const chartNodes = (r, size = {}) => withOutLang(getLang(), () => [spectrumSvg, impedanceSvg].map((f) => svgNode(f(r, { theme: chartTheme(), ...size }))));
const okSpan = (h, ok, yes = t('UYGUN'), no = t('UYGUN DEĞİL')) => ok == null ? h('span', { style: WARN }, t('KONTROL EDİLEMEDİ')) : h('span', { class: ok ? 'ok' : 'bad' }, ok ? yes : no);
export function resultNodes(r) {
  const { h } = getHost();
  const f = fmtUI;
  if (!r.ok) return r.errors.map((e) => h('div', { class: 'bad' }, e));
  const out = [];
  const n = r.net, ie = r.ieee;
  out.push(h('div', {}, `Sk = ${f(n.Sk, 2)} MVA, X1 = ${f(n.X1 * 1000, 3)} mΩ, R/X = ${f(n.RX, 3)}, Isc = ${f(n.Isc / 1000, 2)} kA`));
  out.push(h('div', {}, `I1 = ${f(r.I1, 1)} A   IL = ${f(r.IL, 1)} A${r.ILassumed ? t(' (kabul)') : ''}   Irms = ${f(r.Irms, 1)} A`));
  out.push(h('div', {}, 'THDi = ', h('b', {}, pctUi(f(r.THDi, 2)))));
  if (ie.cls) {
    out.push(h('div', {}, `TDD = ${pctUi(f(r.TDD, 2))} ${r.TDD <= ie.cls.tdd + 1e-9 ? '≤' : '>'} ${pctUi(f(ie.cls.tdd, 1))} (Isc/IL = ${f(ie.ratio, 1)} → ${ie.cls.label})  `, okSpan(h, ie.tddOk)));
    out.push(h('div', {}, t('Bireysel akım: '), ie.indIok !== false ? okSpan(h, ie.indIok) : h('span', { class: 'bad' }, t('{v}. harmonik sınırı aşıyor', { v: ie.badI.join(', ') }))));
  }
  if (ie.vlim) {
    out.push(h('div', {}, `THDv = ${pctUi(f(r.THDv, 2))} ${r.THDv <= ie.vlim.thd + 1e-9 ? '≤' : '>'} ${pctUi(f(ie.vlim.thd, 1))} (${voltLabel(ie.vlim)})  `, Number.isFinite(r.THDv) ? okSpan(h, ie.thdvOk) : h('span', { class: 'bad' }, t('TAM REZONANS'))));
    out.push(h('div', {}, t('Bireysel gerilim (≤ %{ind}): ', { ind: f(ie.vlim.ind, 1) }), ie.indVok !== false ? okSpan(h, ie.indVok) : h('span', { class: 'bad' }, t('{v}. harmonik sınırı aşıyor', { v: ie.badV.join(', ') }))));
  }
  if (ie.missing.length && (ie.cls || ie.vlim)) out.push(h('div', { style: WARN }, `${t('IEEE 519 yargısı için eksik girdi')}: ${ieeeMissing(ie)}`));
  if (r.res) out.push(h('div', {}, t('Paralel rezonans h_r = {hr} (fr = {fr} Hz){v}  ', { hr: f(r.res.hr, 2), fr: f(r.res.fr, 0), v: r.res.hs ? t(', filtre h_s = {hs}', { hs: f(r.res.hs, 2) }) : '' }),
    r.res.near.length ? h('span', { class: 'bad' }, t('{v}. harmoniğe yakın', { v: r.res.near.join(', ') })) : h('span', { class: 'ok' }, t('akım bulunan harmoniklerden uzak'))));
  const tl = r.tr;
  out.push(h('div', {}, `K = FHL = ${f(tl.FHL, 3)}${tl.KIR != null ? `   K(IR) = ${f(tl.KIR, 3)}, Irms/IR = ${f(tl.loadPu, 3)}` : ''}`));
  if (tl.Imax != null && Number.isFinite(tl.Imax)) out.push(h('div', {}, `Imax = √(PLL-R/(1 + FHL·PEC-R)) = ${f(tl.Imax, 3)} pu${tl.PLLRassumed ? ' (PLL-R = 1 + PEC-R)' : ''}${tl.Smax != null ? ` → ${f(tl.Smax, 0)} kVA  ` : ''}`, tl.ok != null ? okSpan(h, tl.ok) : ''));
  out.push(h('div', {}, t('Nötr IN = {IN} A (IN/Ifaz = {ratio})', { IN: f(r.neutral.IN, 1), ratio: f(r.neutral.ratio, 2) })));
  if (r.cab) {
    const a = r.cab.e2024, b = r.cab.e2009;
    out.push(h('div', { style: 'margin-top:4px;font-weight:700' }, t('Kablo — {name}', { name: r.cab.name })));
    if (a) out.push(h('div', {}, a.outOfTable ? h('span', { class: 'bad' }, t('THDi3n = %{x} > %50 — Tablo E.52.1 dışı', { x: f(a.x, 1) }))
      : t('Ek E (2024): THDi3n = %{x} → k = {kEq} → IzB ≥ {IzEq} A; yarı nötr: {v}', { x: f(a.x, 1), kEq: f(a.kEq, 2), IzEq: f(a.IzEq, 1), v: a.kHalf ? `k = ${f(a.kHalf, 2)} → ${f(a.IzHalf, 1)} A` : 'NA' })));
    if (b) out.push(h('div', { class: 'muted' }, t('Ek E (AMD1 öncesi): h3 = %{h3} → {v} akımı/{k} = {Isize} A', { h3: f(b.h3, 1), v: b.basis === 'phase' ? t('faz') : t('nötr'), k: f(b.k, 2), Isize: f(b.Isize, 1) })));
  }
  for (const w of r.warnings) out.push(h('div', { style: WARN }, '⚠ ' + w));
  return out;
}

function harmonicTable(r, all = false) {
  const { h } = getHost();
  const f = fmtUI;
  const rows = all ? r.rows : r.rows.filter((x) => x.I > 0);
  const tb = h('table', { class: 'count-table', 'data-hm': 'table' }, h('thead', {}, h('tr', {}, ...['h', 'f Hz', 'Ih A', '% I1', '% IL', t('Sınır % IL'), '|Z| mΩ', '|Z|/|Zs|', 'Vh %', t('Sınır %')].map((tl) => h('th', {}, tl)))));
  const body = h('tbody');
  for (const x of rows) {
    body.append(h('tr', {}, h('td', { class: 'n' }, String(x.h)), h('td', { class: 'n' }, f(x.h * r.f, 0)), h('td', { class: 'n' }, f(x.I, 2)), h('td', { class: 'n' }, f(x.pctI1, 2)),
      h('td', { class: 'n', style: x.okI !== false ? '' : 'color:var(--danger);font-weight:700' }, f(x.pctIL, 2)), h('td', { class: 'n' }, x.lim != null ? f(x.lim, 2) : '—'),
      h('td', { class: 'n' }, f(x.Z * 1000, 3)), h('td', { class: 'n' }, f(x.amp, 2)),
      h('td', { class: 'n', style: x.okV ? '' : 'color:var(--danger);font-weight:700' }, f(x.pctV, 2)), h('td', { class: 'n' }, x.vlim != null ? f(x.vlim, 1) : '—')));
  }
  tb.append(body);
  return tb;
}

function downloads(r) {
  const H = getHost(), { h } = H;
  const save = (name, data, mime, ext) => H.saveBlob(name, data, mime, [{ name: ext.toUpperCase(), extensions: [ext] }]);
  return h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
    h('button', { class: 'btn small', type: 'button', onclick: () => save('harmonik-spektrum.svg', spectrumSvg(r, { theme: 'light' }), 'image/svg+xml', 'svg') }, t('Spektrum SVG')),
    h('button', { class: 'btn small', type: 'button', onclick: () => save('harmonik-Zh.svg', impedanceSvg(r, { theme: 'light' }), 'image/svg+xml', 'svg') }, 'Z(h) SVG'),
    h('button', { class: 'btn small', type: 'button', onclick: () => save('harmonik-sonuc.csv', '﻿' + resultsCsv(r), 'text/csv', 'csv') }, t('Sonuç CSV')));
}

const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message(t('HARMONİK yerleştirme paftada kullanılamaz — Model sekmesine geçin'), true); return false; }
  if (!drawingOpen()) { H.toast(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return false; }
  const r = analyze(hmState());
  if (!r.ok) { H.toast(r.errors[0], true); return false; }
  H.editor.run('harmonicsplace');
  return true;
}
const reportChk = (st, onChange) => {
  const { h } = getHost();
  return h('label', { class: 'chk', style: 'margin-top:6px' }, h('input', { type: 'checkbox', 'data-hm': 'report', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; onChange?.(); persist(); } }),
    t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)'));
};

// ---------------- Hesap sekmesi ----------------
let panelRefresh = null;
registerCalc({
  key: 'harmonics',
  label: t('Harmonik analizi (THD, IEEE 519, rezonans)'),
  render() {
    const H = getHost(), { h } = H;
    const st = hmState();
    const res = h('div', { class: 'result', 'data-hm': 'result' });
    const charts = h('div', { 'data-hm': 'charts', style: 'margin-top:8px;display:grid;gap:8px' });
    const dl = h('div', {});
    let form = null;
    const upd = (structural = true) => {
      persist();
      const r = analyze(st);
      res.replaceChildren(...resultNodes(r));
      if (structural !== false) {
        charts.replaceChildren(...(r.ok ? chartNodes(r, { width: 420, height: 230 }) : []));
        dl.replaceChildren(r.ok ? downloads(r) : '');
      }
    };
    form = formView(st, { onChange: upd });
    const btns = h('div', { class: 'row', style: 'margin-top:8px;gap:6px;flex-wrap:wrap' },
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('HARMONIK') }, t('Ayrıntılı analiz (HARMONIK)…')),
      h('button', { class: 'btn small', type: 'button', 'data-hm': 'place', onclick: () => startPlace() }, t('Çizime yerleştir')));
    const chk = reportChk(st);
    const wrap = h('div', { 'data-hm': 'calc' }, form, res, charts, dl, btns, chk, h('p', { class: 'note' }, NOTE));
    upd();
    // HARMONİK diyaloğunda yapılan değişikliklerden sonra panel yenilenir
    panelRefresh = () => { if (!wrap.isConnected) return; form.rebuild(); chk.querySelector('input').checked = !!st.report; upd(); };
    return wrap;
  },
});

// ---------------- HARMONİK komutu ----------------
registerCommand(['HARMONIK', 'HARMONİK', 'HARMONICS', 'THD'], 'harmonics');
registerAction('harmonics', () => { openDialog(); });
registerMenuItem({ label: t('Harmonik analizi (IEEE 519, rezonans)…'), kbd: 'HARMONIK', run: () => getHost().editor.run('HARMONIK') });

async function openDialog() {
  const H = getHost(), { h } = H;
  const st = hmState();
  const dlg = globalThis.document?.getElementById?.('dlg');
  dlg?.classList.add('wide');
  let place = false;
  try {
    await H.openDlg((f, resolve, close) => {
      const res = h('div', { class: 'result', 'data-hm': 'dlgresult', style: 'margin-top:0' });
      const charts = h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(320px,1fr));gap:8px;margin-top:8px' });
      const tableBox = h('div', { style: 'margin-top:8px' });
      const dl = h('div', {});
      let all = false;
      const allChk = h('label', { class: 'chk' }, h('input', { type: 'checkbox', onchange: (e) => { all = e.target.checked; upd(); } }), t('Tüm mertebeleri göster (2…50)'));
      const upd = (structural = true) => {
        persist();
        const r = analyze(st);
        res.replaceChildren(...resultNodes(r));
        if (structural !== false) {
          charts.replaceChildren(...(r.ok ? chartNodes(r) : []));
          tableBox.replaceChildren(...(r.ok ? [allChk, harmonicTable(r, all)] : []));
          dl.replaceChildren(r.ok ? downloads(r) : '');
        }
      };
      const form = formView(st, { onChange: upd, labelW: '50%' });
      f.append(h('h2', {}, t('Harmonik analizi — THDi / TDD / THDv, IEEE 519-2022, rezonans, K-faktörü, nötr ve kablo')),
        h('div', { style: 'display:grid;grid-template-columns:repeat(auto-fit,minmax(330px,1fr));gap:14px;align-items:start' },
          h('div', { style: 'max-height:72vh;overflow:auto;padding-right:6px' }, form),
          h('div', { style: 'max-height:72vh;overflow:auto;padding-right:6px' }, res, charts, tableBox, dl, reportChk(st),
            h('details', { style: 'margin-top:6px' }, h('summary', { style: 'cursor:pointer;font-size:12px' }, t('Kabuller ve sınırlamalar')),
              ...ASSUMPTIONS.map((a) => h('p', { class: 'note', style: 'margin:4px 0' }, a))),
            h('p', { class: 'note' }, NOTE))),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
          h('button', { class: 'btn primary', type: 'button', 'data-hm': 'dlgplace', onclick: () => { place = true; resolve(true); close(); } }, t('Çizime yerleştir'))));
      upd();
    });
  } finally { dlg?.classList.remove('wide'); }
  panelRefresh?.();
  if (place) startPlace();
}

// ---------------- Çizime yerleştirme ----------------
const textH = () => { const H = getHost(); return H.editor ? noteHeight(H.editor) : H.app?.textHeight || 2.5; };
function bboxOf(ents) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const P = (p) => { if (!p) return; x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); };
  for (const e of ents) { P(e.startPoint); P(e.endPoint); P(e.insertionPoint); for (const v of e.vertices || []) P(v); }
  return [x0, y0, x1, y1];
}
registerTool('harmonicsplace', (ed) => {
  const r = analyze(hmState());
  const th = textH();
  const box = r.ok ? bboxOf(harmonicEntities(r, { at: [0, 0], th })) : null;
  return {
    prompt: t('HARMONİK — Sonuç tablosu ve grafiklerin sol üst köşesini gösterin (Esc: iptal)'),
    onPoint(p) {
      if (!r.ok) { ed.finishTool(r.errors[0]); return; }
      const H = getHost();
      const doc = ed.doc;
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ff7fbf');
      const ents = harmonicEntities(r, { at: p, th });
      doc.addEntities(t('Harmonik analizi: THDi %{THDi}, THDv %{THDv}', { THDi: fmtUI(r.THDi, 1), THDv: fmtUI(r.THDv, 1) }), ents);
      const st = hmState(); st.report = true; persist();
      H.renderLayers?.();
      panelRefresh?.();
      ed.finishTool(tn('Harmonik analizi {LAYER} katmanına yerleştirildi ({n} nesne) — sonuç rapora eklenecek', ents.length, { LAYER }));
    },
    finish() { ed.finishTool(t('Harmonik yerleştirme iptal edildi')); },
    preview(ctx, rr, c) {
      if (!box) return;
      const q = [[c[0] + box[0], c[1] + box[1]], [c[0] + box[2], c[1] + box[1]], [c[0] + box[2], c[1] + box[3]], [c[0] + box[0], c[1] + box[3]]];
      linePath(ctx, rr, [...q, q[0]]);
    },
  };
});

// ---------------- Elektrik hesap raporu ----------------
registerReportSection((D, ctx = {}) => {
  const st = getHost()?.project?.()?.ext?.[KEY];
  if (!st?.report) return;
  harmonicsReport(D, normalizeState(st), ctx);
});

// ---------------- Sonraki modüllere THDi (ext-api getHarmonics / getHarmonicThdi) ----------------
registerHarmonicSource(() => {
  const st = getHost()?.project?.()?.ext?.[KEY];
  return st ? projectHarmonicProfiles(st) : [];
}, KEY);
