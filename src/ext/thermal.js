// Pano ısıl hesabı (IEC TR 60890) + bara sıcaklık artışı (DIN 43671): Hesap sekmesi, PANOISI komutu ve
// elektrik hesap raporu bölümü. Hesap mantığı src/thermal.js içindedir (DOM'suz, test edilir).
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, extData, extPart, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { thermalAnalysis, calcSteps, advice, airOnlyText, busReason, busFinding, fillDefaults, ARRANGEMENTS, BAR_SIZES, REFS, DEFAULTS } from '../thermal.js';
import { computeProject, computePanel } from '../panel.js';
import { round } from '../report-round.js';
import { lookup as catLookup } from './catalog.js'; // d3c/cabcheck: katalog Pv ısıl hesaba otomatik girer
import { t, tOut, N_, numLocale, getOutLang, decimalSep } from '../i18n.js';
import { sayi } from '../karar.js';
import { toOut } from '../i18nout.js';
import { lossExtrasFor } from './cabinet.js';
import { sectionFailed, reportFinding, sectionVerdict } from '../rules/calcfind.js';
import { dict } from '../safeobj.js'; // Ü7 O-1
const thOpts = (pn) => ({ lookup: (id) => { try { return catLookup(id) || null; } catch { return null; } }, extra: lossExtrasFor(pn) });

const KEY = 'thermal';
const MANUAL = '*'; // proje panosu yokken (elle P) durum anahtarı
let fallback = null;
let curName = null;

/** Proje kapsamlı durum: { panels: { [pano adı]: durum } } */
function store() {
  const H = getHost();
  if (!H?.project?.()) return (fallback ||= { panels: dict() });
  const s = extData(KEY, { panels: dict() });
  s.panels = dict(s.panels && typeof s.panels === 'object' ? s.panels : null); // Ü7 O-1: pano adı anahtarları prototipsiz
  return s;
}
registerExtBlank(KEY, store);
function panelList() { return getHost()?.project?.()?.list || []; }
/** Seçili pano ve durumu */
export function thermalState(name = curName) {
  const list = panelList();
  const s = store();
  let pn = list.find((p) => p.name === name) || null;
  if (!pn && list.length) { const cur = getHost().project().cur; pn = list[cur] || list[0]; }
  curName = pn ? pn.name : MANUAL;
  const blank = !s.panels[curName], st = (s.panels[curName] ||= JSON.parse(JSON.stringify(DEFAULTS)));
  fillDefaults(st);
  if (!pn) st.src = 'manual';
  if (blank) extPart(st);
  return { pn, st };
}
function panelResult(pn) {
  if (!pn) return null;
  const P = getHost().project();
  try { return computeProject(P.list, P.source).get(pn.name) || computePanel(pn); } catch { try { return computePanel(pn); } catch { return null; } }
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };

const WARN = 'color:var(--warn)';
const LEVELS = [['1.0', t('1,0h — üst (en sıcak, güvenli taraf)')], ['0.75', '0,75h'], ['0.5', t('0,5h — yarı yükseklik')]];

// ---------------- Görünüm ----------------
function view() {
  const H = getHost(), { h, fmt } = H;
  const wrap = h('div', { 'data-th': 'root' });
  const build = () => {
    const { pn, st } = thermalState();
    const res = h('div', { class: 'result', 'data-th': 'result' });
    const lossBox = h('div', { 'data-th': 'losses' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}, live = true) => h('input', { type: 'number', step: 'any', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, ...a,
      [live ? 'oninput' : 'onchange']: (e) => { o[k] = e.target.value === '' ? '' : +e.target.value; update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { const v = e.target.value; o[k] = v !== '' && !isNaN(+v) ? +v : v; persist(); if (rebuild) build(); else render(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k]) === String(v) }, l)));
    const chk = (o, k, label, rebuild = false, title = null) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; persist(); if (rebuild) build(); else render(); } }), label);
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const sec = (tt) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tt));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    const full = (el) => g.append(h('div', { style: 'grid-column:1/-1' }, el));

    sec(t('Pano ve kayıp kaynağı'));
    const list = panelList();
    if (list.length) {
      add(t('Pano'), h('select', { 'data-k': 'panel', onchange: (e) => { curName = e.target.value; build(); } }, ...list.map((p) => h('option', { value: p.name, selected: pn && p.name === pn.name }, p.name))));
      add(t('Kayıp kaynağı'), sel(st, 'src', [['panel', t('Pano cihazlarından (tablo)')], ['manual', t('Toplam P elle')]], true));
    }
    if (st.src === 'manual' || !pn) add(t('Toplam güç kaybı P [W]'), num(st, 'Pmanual', { min: '0' }), t('Pano içindeki tüm cihaz, iletken ve baraların toplam etkin güç kaybı'));

    sec(t('Pano gövdesi'));
    add(t('Genişlik G [mm]'), num(st, 'W', { min: '1' }));
    add(t('Yükseklik Y [mm]'), num(st, 'H', { min: '1' }));
    add(t('Derinlik D [mm]'), num(st, 'D', { min: '1' }));
    add(t('Kurulum düzeni'), sel(st, 'arrangement', Object.entries(ARRANGEMENTS).map(([k, a]) => [k, a.label])));
    full(chk(st, 'topCovered', t('Üst yüzey kapalı / örtülü (b = 0,7)'), false, t('Ör. tavan altına ya da niş içine yerleştirilmiş pano')));
    add(t('Kurulum türü (c eğrisi)'), sel(st, 'type', [['', t('Düzenden otomatik')], [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']]), t('Havalandırmasız, Ae > 1,25 m² panolarda c katsayısı eğrisi'));
    add(t('Yatay bölme sayısı'), num(st, 'partitions', { step: '1', min: '0', max: '3' }), t('Pano/hücre içindeki yatay ayırıcı sayısı (en çok 3)'));
    full(chk(st, 'vent', t('Havalandırma açıklıkları var (doğal hava akışı)'), true));
    if (st.vent) {
      add(t('Giriş açıklığı [cm²]'), num(st, 'inlet', { min: '0' }), t('Alt hava giriş açıklıklarının net kesiti (50…700 cm² eğri aralığı)'));
      add(t('Çıkış açıklığı [cm²]'), num(st, 'outlet', { min: '0' }), t('Üst çıkış açıklıkları; girişin en az 1,1 katı olmalı'));
      if (+st.partitions > 0) full(chk(st, 'partOpen', t('Her yatay bölmede açıklık ≥ %50 (denetlendi)'), true));
    }

    sec(t('Sıcaklıklar'));
    add(t('Ortam sıcaklığı Ta [°C]'), num(st, 'Ta'), t('{ref}: 24 saatlik ortalama ≤ 35 °C', { ref: REFS.ambient }));
    add(t('Cihaz çevre sıcaklığı sınırı [°C]'), num(st, 'Tlim'), t('Pano içindeki cihazların izin verilen en yüksek çevre (hava) sıcaklığı — üretici verisi (varsayılan 55 °C kabul)'));
    add(t('Kontrol seviyesi'), sel(st, 'level', LEVELS), t('Cihazların bulunduğu en yüksek seviye'));

    sec(t('Eğri katsayıları (isteğe bağlı elle)'));
    add(t('k elle'), num(st, 'kManual', { placeholder: t('eğriden'), min: '0' }), t('Standarttaki eğriden okunan pano sabiti (boş: yaklaşık sayısallaştırılmış eğri)'));
    add(t('c elle'), num(st, 'cManual', { placeholder: t('eğriden'), min: '0' }), t('Sıcaklık dağılım katsayısı (boş: eğriden)'));
    add(t('Ae elle [m²]'), num(st, 'AeManual', { placeholder: t('boyutlardan'), min: '0' }), t('Etkin soğutma yüzeyi (boş: Σ A0·b)'));

    if (pn && st.src !== 'manual') {
      sec(t('Kayıp hesabı parametreleri'));
      add(t('Devre yükleme katsayısı (RDF)'), num(st, 'rdf', { min: '0', max: '1', step: '0.05' }), t('Çıkış devrelerinin eşzamanlı sürekli yüklenme oranı: I = RDF·Ib (1: tüm devreler Ib ile — güvenli taraf)'));
      full(chk(st, 'useKs', t('Ana şalter / bara / besleme akımına pano eşzamanlılık katsayısı ks = {v} uygula', { v: fmt(panelResult(pn)?.demand?.k ?? (+pn.ks || 1), 2) })));
      add(t('Ana şalter kutup sayısı'), sel(st, 'mainPoles', [[3, t('3 kutup')], [4, t('4 kutup (nötr kutbu akım taşır)')]]));
      add(t('Pano içi iletken boyu / devre [m]'), num(st, 'Lw', { min: '0' }), t('Her devrenin pano içindeki iletken uzunluğu (0: dahil etme)'));
      add(t('Besleme iletkeni pano içi boyu [m]'), num(st, 'LwFeed', { min: '0' }));
      add(t('İletken sıcaklığı θ [°C]'), num(st, 'thetaCable'), t('Pano içi iletken direnci bu sıcaklıkta alınır (PVC için 70 °C — güvenli taraf)'));
      sec(t('Ana bara (DIN 43671)'));
      const b = st.bus;
      full(chk(b, 'on', t('Ana bara var (kayıplara ekle ve sıcaklık artışını kontrol et)'), true));
      if (b.on) {
        add(t('Bara boyutu [mm]'), sel(b, 'size', BAR_SIZES.map((s) => [s, s.replace('x', ' × ')])));
        add(t('Faz başına bara sayısı'), sel(b, 'n', [[1, '1'], [2, '2'], [3, '3'], [4, '4']]));
        full(chk(b, 'painted', t('Boyalı bara (çıplak değil)')));
        full(chk(b, 'flat', t('Yatık (düz) yerleşim — dik değil')));
        add(t('Bara boyu [m]'), num(b, 'L', { placeholder: t('pano genişliği'), min: '0' }));
        add(t('AC direnç katsayısı kac'), num(b, 'kac', { min: '1', step: '0.01' }), t('Deri / yakınlık etkisi (RAC/RDC); geniş baralarda > 1'));
        add(t('İzin verilen bara sıcaklığı [°C]'), num(b, 'thetaMax'), t('Mesnet/terminal malzemesine göre proje kabulü ({ref})', { ref: REFS.limits }));
        add(t('Bara konumu'), sel(b, 'pos', LEVELS));
        add(t('Kontrol akımı'), sel(b, 'check', [['In', t('Ana şalter anma akımı (güvenli taraf)')], ['load', t('Hesaplanan yük akımı')]]));
        add(t('Tablo akımı elle [A]'), num(b, 'Itab', { placeholder: 'DIN 43671', min: '0' }), t('Üretici/standart tablo değeri (35 °C ortam, 65 °C bara); girilirse paralel bara katsayısı uygulanmaz'));
      }
    }
    full(chk(st, 'report', t('Elektrik hesap raporuna ekle (3A. Ek hesaplar)')));

    const render = () => {
      const { pn: p2, st: s2 } = thermalState(curName);
      const a = thermalAnalysis(p2, panelResult(p2), s2, thOpts(p2));
      lossBox.replaceChildren(...(a.usePanel ? lossTable(a, s2, update) : []));
      res.replaceChildren(...resultNodes(a));
    };
    wrap.replaceChildren(g, lossBox, res, h('p', { class: 'note' }, note()));
    render();
  };
  build();
  return wrap;
}

/** Düzenlenebilir kayıp tablosu */
function lossTable(a, st, update) {
  const { h, fmt } = getHost();
  const ov = st.overrides;
  const setOv = (key, k, v) => { const o = (ov[key] ||= {}); if (v === '' || v == null || v === false) delete o[k]; else o[k] = v; if (!Object.keys(o).length) delete ov[key]; update(); };
  const cell = (s, style = '') => h('td', { style }, s);
  const rows = a.losses.rows.map((r) => {
    if (r.custom) {
      const c = st.custom[r.idx];
      return h('tr', {},
        h('td', { colspan: '2' }, h('input', { value: c.name || '', style: 'width:100%', onchange: (e) => { c.name = e.target.value; update(); } })),
        h('td', {}, h('input', { type: 'number', step: 'any', min: '0', value: String(c.W ?? ''), style: 'width:60px', title: t('Birim kayıp [W]'), onchange: (e) => { c.W = sayi(e.target.value) ?? ''; update(); } })),
        h('td', {}, h('input', { type: 'number', step: 'any', min: '0', value: String(c.qty ?? 1), style: 'width:46px', title: t('Adet'), onchange: (e) => { c.qty = sayi(e.target.value) ?? ''; update(); } })),
        cell(r.eksik ? '—' : fmt(r.P, 1), 'text-align:right'),
        h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Satırı sil'), onclick: () => { st.custom.splice(r.idx, 1); update(); } }, '×')));
    }
    const o = ov[r.key] || {};
    const inc = h('input', { type: 'checkbox', checked: !r.off, title: t('Hesaba dahil'), onchange: (e) => setOv(r.key, 'off', !e.target.checked) });
    const pp = r.kind === 'device'
      ? h('input', { type: 'number', step: 'any', min: '0', value: o.Ppole ?? '', placeholder: fmt(r.PpoleCat ?? r.PpoleAuto, 1), style: 'width:60px', title: t('Kutup başına anma kaybı In\'de [W] (boş: {PpoleSrc})', { PpoleSrc: r.PpoleSrc }), onchange: (e) => setOv(r.key, 'Ppole', e.target.value === '' ? '' : +e.target.value) })
      : h('span', { class: 'muted' }, '—');
    const pm = h('input', { type: 'number', step: 'any', min: '0', value: o.P ?? '', placeholder: r.eksik ? '' : fmt(r.Pcalc ?? 0, 1), style: 'width:60px', title: t('Toplam kayıp elle [W] (boş: hesaplanan)'), onchange: (e) => setOv(r.key, 'P', e.target.value === '' ? '' : +e.target.value) });
    return h('tr', { style: r.off ? 'opacity:max(.5, var(--dim-min))' : '' },
      h('td', {}, inc), cell(r.label), h('td', {}, pp),
      cell(r.kind === 'device' ? `${fmt(r.Ib, 1)}/${fmt(r.In, 0)}` : fmt(r.Ib, 1), 'text-align:right'),
      h('td', { style: 'text-align:right' }, h('b', {}, r.eksik ? '—' : fmt(r.P, 1))), h('td', {}, pm));
  });
  const addBtn = h('button', { class: 'btn small', type: 'button', onclick: () => { st.custom.push({ name: tOut('Ek cihaz (kontaktör, güç kaynağı…)'), W: 5, qty: 1 }); update(); } }, t('+ Ek kayıp satırı'));
  const L = a.losses;
  return [
    h('div', { style: 'margin-top:10px;font-weight:700' }, t('Kayıp güç tablosu')),
    h('div', { style: 'overflow:auto;max-height:40vh' }, h('table', { class: 'count-table', 'data-th': 'loss-table', style: 'font-size:11px' },
      h('thead', {}, h('tr', {}, h('th', {}, '✓'), h('th', {}, t('Kalem')), h('th', {}, 'Ppol W'), h('th', {}, 'I/In A'), h('th', {}, 'P W'), h('th', {}, t('Elle W')))),
      h('tbody', {}, ...rows))),
    h('div', { class: 'row', style: 'margin-top:4px;gap:8px;align-items:center' }, addBtn,
      h('span', {}, t('Toplam P = '), h('b', {}, `${fmt(L.total, 1)} W`), `  ·  IL1/IL2/IL3 = ${L.IL.map((v) => fmt(v, 1)).join(' / ')} A, IN = ${fmt(L.IN, 1)} A`)),
    h('div', { class: 'muted', style: 'font-size:11px' }, t('Cihaz: P = n·Ppol·(I/In)²; iletken/bara: P = Σ I²·ρθ·L/S. Ek kayıp satırları akımdan bağımsız (sabit) kabul edilir.')),
  ];
}

/** Basit dikey sıcaklık profili (SVG; yalnız sayısal değerler) */
function profileSvg(r) {
  const W = 220, Hh = 150, x0 = 36, y0 = 10, bh = 120, bw = 60;
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  const t1 = (v) => (+v).toLocaleString(numLocale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const yAt = (f) => y0 + bh * (1 - f);
  const lim = r.Tlim, col = (T) => (T > lim + 1e-9 ? '#c0392b' : r.okDev === null ? '#7f8c8d' : '#2e9d57'); // eksik kayıp ya da sağlanmayan koşul: yeşil değil
  const lab = (f, T, name) => `<line x1="${x0}" x2="${x0 + bw}" y1="${yAt(f)}" y2="${yAt(f)}" stroke="${col(T)}" stroke-width="2"/>`
    + `<text x="${x0 + bw + 6}" y="${yAt(f) + 4}" font-size="10" fill="currentColor">${name}: ${t1(T)} °C</text>`;
  return `<svg viewBox="0 0 ${W} ${Hh}" width="${W}" height="${Hh}" role="img" aria-label="${esc(t('Pano içi sıcaklık profili'))}">`
    + `<rect x="${x0}" y="${y0}" width="${bw}" height="${bh}" fill="none" stroke="currentColor" stroke-width="1"/>`
    + `<text x="2" y="${yAt(0) + 4}" font-size="9" fill="currentColor">0</text><text x="2" y="${yAt(1) + 4}" font-size="9" fill="currentColor">h</text>`
    + lab(0.5, r.T05, '0,5h') + lab(0.75, r.T075, '0,75h') + lab(1, r.T10, '1,0h')
    + `<text x="${x0}" y="${Hh - 2}" font-size="9" fill="currentColor">${esc(t('Ta = {Ta} °C, sınır {lim} °C', { Ta: t1(r.Ta), lim: t1(lim) }))}</text></svg>`;
}

function resultNodes(a) {
  const { h, fmt } = getHost();
  if (!a.ok) return a.errors.map((e) => h('div', { class: 'bad' }, e));
  const r = a.r, out = [];
  out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, t('IEC TR 60890 sonucu — P = {P} W, Ae = {Ae} m²', { P: fmt(r.P, 1), Ae: fmt(r.Ae, 3) })));
  out.push(h('div', { html: profileSvg(r), style: 'margin:4px 0' }));
  for (const s of calcSteps(r)) {
    if (s.group) { out.push(h('div', { style: 'margin-top:6px;font-weight:700' }, s.group)); continue; }
    out.push(h('div', {}, `${s.sym} = `, h('b', {}, `${fmt(s.v, s.dg)}${s.unit ? ' ' + s.unit : ''}`), h('span', { style: 'color:var(--muted);font-size:11px' }, `   ${s.formula}`)));
  }
  out.push(h('div', { style: 'margin-top:8px;font-weight:700' }, t('Kontrol ve öneriler')));
  advice(r).forEach((tt, i) => out.push(h('div', {}, i === 0 ? h('span', r.okDev == null || airOnlyText(r) ? { style: 'color:var(--unchecked)' } : { class: r.okDev ? 'ok' : 'bad' }, tt) : '• ' + tt)));
  if (a.bus) out.push(...busNodes(a.bus, r));
  for (const tt of a.warnings) out.push(h('div', { style: WARN }, '⚠ ' + tt));
  return out;
}
function busNodes(b, r) {
  const { h, fmt } = getHost();
  if (!b.ok) return b.errors.map((e) => h('div', { class: 'bad' }, e));
  const out = [h('div', { style: 'margin-top:8px;font-weight:700' }, t('Ana bara — {v}{v1} mm Cu {v2}{v3}', { v: b.n > 1 ? b.n + ' × ' : '', v1: b.size.replace('x', ' × '), v2: b.painted ? t('boyalı') : t('çıplak'), v3: b.flat ? t(', yatık') : '' }))];
  out.push(h('div', {}, `Itab = ${fmt(b.Itab, 0)} A${b.ItabManual ? t(' (elle)') : ' (DIN 43671, 35/65 °C)'} · kn = ${fmt(b.kn, 2)} · kd = ${fmt(b.kd, 2)} → I0 = ${fmt(b.Ibase, 0)} A`));
  out.push(h('div', {}, `k2 = ((θmax − θa)/30)^(1/1,7) = ((${fmt(b.thetaMax, 0)} − ${fmt(b.Ta, 1)})/30)^0,588 = ${fmt(b.k2, 3)} → Iizin = ${fmt(b.Iallow, 0)} A`));
  out.push(h('div', {}, `${b.checkMode === 'load' ? t('Yük akımı') : t('Ana şalter In')} = ${fmt(b.I, 1)} A: Δθ ≈ 30·(I/I0)^1,7 = ${fmt(b.dTheta, 1)} K → θbara ≈ ${fmt(b.theta, 1)} °C  `,
    b.pass == null ? h('span', { style: 'color:var(--unchecked)' }, `${tOut('KONTROL EDİLEMEDİ')} — ${busReason(b, r)}`) : h('span', { class: b.pass ? 'ok' : 'bad' }, b.pass ? t('UYGUN (%{v})', { v: fmt(b.util * 100, 0) }) : t('UYGUN DEĞİL — bara kesitini büyütün / paralel bara ekleyin'))));
  if (b.checkMode !== 'load' && b.Iload != null) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, t('Hesaplanan yük akımında ({Iload} A) bara ≈ {thetaLoad} °C (kayıp hesabında kullanılan)', { Iload: fmt(b.Iload, 1), thetaLoad: fmt(b.thetaLoad, 1) })));
  for (const tt of b.warnings) out.push(h('div', { style: WARN }, '⚠ ' + tt));
  return out;
}

// arayüzde note(t), raporda note(tOut)
const note = (tr = t) => tr(N_('Analitik yöntem (FEA/CFD değildir): {method} hesap yöntemi; {verify} hesapla doğrulamanın dayanağıdır. '), { method: REFS.method, verify: REFS.verify })
  + tr(N_('k ve c katsayıları standarttaki eğrilerin yaklaşık sayısallaştırmasıdır — doğrulanmış hesapta eğriden okunan değeri elle girin. '))
  + tr(N_('Kabuller: kayıplar pano içinde düzgün dağılmış; hava akışı cihazlarca az engelleniyor; AC ≤ 60 Hz; ≤ 3150 A; girdap akımı kayıpları ihmal; en çok 3 yatay bölme; çok hücreli panoda her hücre ayrı hesaplanır. '))
  + tr(N_('Cihaz kayıpları: ≤ 125 A {ref} üst sınırları, üstünde tipik değerler (kabul) — üretici verisini girin. '), { ref: REFS.mcbLoss })
  + tr(N_('Bara: {ref} tablo akımları; ortam düzeltmesi Δθ ∝ I^1,7 yaklaşıklığıdır, kapalı panoda bara çevresindeki hava sıcaklığı esas alınır.'), { ref: REFS.busbar });

// ---------------- Hesap sekmesi ----------------
registerCalc({ key: 'thermal', label: t('Pano ısıl hesabı (IEC TR 60890) + bara'), render: () => view() });

// ---------------- PANOISI komutu ----------------
registerCommand(['PANOISI', 'PANOISIL', 'ISILHESAP', 'PANELHEAT'], 'panelheat');
registerAction('panelheat', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Pano ısıl hesabı — IEC TR 60890 / DIN 43671')),
      h('div', { style: 'max-height:66vh;overflow:auto;padding-right:6px' }, view()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
});
registerMenuItem({ label: t('Pano ısıl hesabı (IEC TR 60890)…'), kbd: 'PANOISI', run: () => getHost().editor.run('PANOISI') });

// ---------------- Elektrik hesap raporu ----------------
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
/** Rapor bölümü (test edilebilir: ctx.list / ctx.res verilir) */
export function reportSection(D, ctx = {}) {
  const s = getHost()?.project?.()?.ext?.[KEY];
  if (!s?.panels) return;
  const f = ctx.f || ((v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const list = ctx.list || panelList();
  const entries = Object.entries(s.panels).filter(([, st]) => st?.report);
  for (const [name, st0] of entries) {
    const st = fillDefaults(st0);
    const pn = list.find((p) => p.name === name) || null;
    if (!pn && name !== MANUAL) { const msg = tOut('"{name}" panosu projede yok; bu ad için istenen bölüm yazılamadı', { name }); D.para(`${tOut('Pano ısıl hesabı — {v} (IEC TR 60890)', { v: name })}: ${msg}`, 8.5, { color: BAD }); sectionFailed(ctx, msg); continue; }
    const res = pn ? (ctx.res?.get?.(pn.name) || panelResult(pn)) : null;
    const a = thermalAnalysis(pn, res, st, thOpts(pn));
    D.heading(tOut('Pano ısıl hesabı — {v} (IEC TR 60890)', { v: pn ? pn.name : tOut('elle girilen kayıp') }), 2);
    if (!a.ok) { D.para(tOut('Hesap yapılamadı: {v}', { v: a.errors.join('; ') }), 9, { color: BAD }); reportFinding(ctx, { code: 'THERM.INPUT', severity: 'unchecked', message: tOut('Pano ısıl hesabı ({name}): girdiler eksik/hatalı', { name }), clause: '', fix: null }); continue; }
    const r = a.r;
    D.kv([
      [tOut('Gövde'), `${f(st.W, 0)} × ${f(st.H, 0)} × ${f(st.D, 0)} mm (G × Y × D); ${ARRANGEMENTS[st.arrangement]?.label || ''}${st.topCovered ? tOut(', üst yüzey kapalı') : ''}`],
      [tOut('Havalandırma'), r.vent ? tOut('giriş {inlet} cm², çıkış {outlet} cm²', { inlet: f(r.inlet, 0), outlet: f(r.outlet, 0) }) : tOut('yok')],
      [tOut('Yatay bölme'), String(r.parts)],
      [tOut('Ortam / sınır'), tOut('Ta = {Ta} °C; cihaz çevre sıcaklığı sınırı {Tlim} °C (kontrol seviyesi {v}h)', { Ta: f(r.Ta, 1), Tlim: f(r.Tlim, 1), v: r.level.replace('.', decimalSep(getOutLang())) })],
    ], 8.5, 40);
    if (a.usePanel) {
      const rows = a.losses.rows.map((x) => [x.label, x.kind === 'device' ? `${f(x.Ppole, 1)}${x.PpoleKind === 'manual' ? '*' : ''}` : '', x.kind === 'custom' ? '' : f(x.Ib, 1), x.In ? f(x.In, 0) : '', x.off ? tOut('dahil değil') : x.eksik ? tOut('girilmedi') : f(x.P, 2) + (x.Pman != null ? '*' : '')]);
      const sum = round(a.losses.rows.reduce((s, x) => s + (x.off || x.eksik ? 0 : round(x.P, 2)), 0)); // yazılan satırların toplamı
      rows.push({ cells: [tOut('Toplam'), '', '', '', f(sum, 2)], bold: true });
      D.table([{ t: tOut('Kalem'), w: 52 }, { t: 'Ppol W', w: 11, align: 'right' }, { t: 'I A', w: 11, align: 'right' }, { t: 'In A', w: 10, align: 'right' }, { t: 'P W', w: 16, align: 'right' }], rows, { pt: 7.2 });
      if (sum !== round(a.losses.total)) D.para(tOut('Isıl hesapta satırların yuvarlanmamış toplamı kullanılır: P = {P} W.', { P: f(a.losses.total, 2) }), 7.6, { color: '0.3 0.3 0.35' });
      D.para(tOut('Cihaz kaybı P = n·Ppol·(I/In)², I = RDF·Ib (RDF = {rdf}); ana şalter/bara/besleme akımları ks = {ks} ile. İletken/bara P = Σ I²·ρ20·(1 + α(θ − 20))·L/S. * elle girilmiş değer.', { rdf: f(a.losses.rdf, 2), ks: f(a.losses.ks, 2) }), 7.6, { color: '0.3 0.3 0.35' });
    } else D.para(tOut('Toplam güç kaybı P = {P} W (elle girildi).', { P: f(r.P, 1) }), 8.5);
    const rows = [];
    for (const x of calcSteps(r)) {
      if (x.group) { rows.push({ cells: ['', x.group, ''], bold: true, fill: '0.93 0.95 0.98' }); continue; }
      rows.push([x.sym, x.formula, `${f(x.v, x.dg)}${x.unit ? ' ' + x.unit : ''}`]);
    }
    D.table([{ t: tOut('Büyüklük'), w: 18 }, { t: tOut('Bağıntı / kaynak'), w: 62 }, { t: tOut('Değer'), w: 20, align: 'right' }], rows, { pt: 7.2, zebra: false });
    advice(r).forEach((tt, i) => D.para(i === 0 ? tt : '• ' + tt, i === 0 ? 9 : 8.2, { bold: i === 0, color: i === 0 ? (r.okDev == null || airOnlyText(r) ? WARNC : r.okDev ? OK : BAD) : null, gap: 0.5 }));
    if (r.okDev == null) reportFinding(ctx, { code: 'THERM.TEMP', severity: 'unchecked', message: tOut('Pano ısıl hesabı ({name}): {v}', { name: pn ? pn.name : tOut('elle'), v: advice(r)[0] }), clause: '', fix: null }); // eksik girdi uygunsuzluk değildir
    else if (airOnlyText(r)) ctx.remarks?.push(tOut('Pano ısıl hesabı ({name}): {v}', { name: pn ? pn.name : tOut('elle'), v: advice(r)[0] }));
    if (r.okDev === false) ctx.issues?.push(tOut('Pano ısıl hesabı ({v}): iç hava {Tdev} °C > {Tlim} °C', { v: pn ? pn.name : tOut('elle'), Tdev: f(r.Tdev, 1), Tlim: f(r.Tlim, 1) }));
    const b = a.bus;
    if (b?.ok) {
      D.para(tOut('Ana bara {v}{size} mm Cu {v1}: Itab = {Itab} A, kn = {kn}, kd = {kd}, k2 = {k2} (θa = {Ta} °C, θmax = {thetaMax} °C) → Iizin = {Iallow} A; I = {I} A → θbara ≈ {theta} °C — {v2}', { v: b.n > 1 ? b.n + ' × ' : '', size: b.size, v1: b.painted ? tOut('boyalı') : tOut('çıplak'), Itab: f(b.Itab, 0), kn: f(b.kn, 2), kd: f(b.kd, 2), k2: f(b.k2, 3), Ta: f(b.Ta, 1), thetaMax: f(b.thetaMax, 0), Iallow: f(b.Iallow, 0), I: f(b.I, 1), theta: f(b.theta, 1), v2: b.pass == null ? `${tOut('KONTROL EDİLEMEDİ')} — ${busReason(b, r)}` : b.pass ? tOut('UYGUN') : tOut('UYGUN DEĞİL') }), 8.5, { bold: true, color: b.pass == null ? WARNC : b.pass ? OK : BAD, gap: 0.6 });
      if (b.pass === false) ctx.issues?.push(busFinding(b, r, pn ? pn.name : ''));
      else if (b.pass == null && b.why) reportFinding(ctx, { code: 'THERM.BUS', severity: 'unchecked', message: busFinding(b, r, pn ? pn.name : ''), clause: '', fix: null });
      for (const tt of b.warnings) D.para(tOut('Uyarı: {v}', { v: toOut(tt) }), 7.8, { color: WARNC, gap: 0.3 });
    } else if (b && !b.ok) {
      const msg = tOut('Bara kontrol edilemedi: {v}', { v: b.errors.map((e) => toOut(e)).join('; ') });
      D.para(msg, 8.5, { color: BAD });
      sectionFailed(ctx, pn ? `${pn.name}: ${msg}` : msg);
    }
    sectionVerdict(ctx, tOut('Pano ısıl hesabı — {v} (IEC TR 60890)', { v: pn ? pn.name : tOut('elle girilen kayıp') }), { notes: [r.cond.includes(a.scope) ? null : a.scope] });
    for (const tt of a.warnings) D.para(tOut('Uyarı: {v}', { v: toOut(tt) }), 7.8, { color: WARNC, gap: 0.3 });
    D.para(note(tOut), 7.4, { color: '0.3 0.3 0.35' });
  }
}
registerReportSection(reportSection);
