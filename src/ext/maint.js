// BAKIMFAKTORU (MAINTFACTOR): bakım faktörü MF = LLMF·LSF·LMF·RSMF (CIE 97:2005 yöntemi) ve sabit aydınlık düzeyi
// kontrol faktörü FC. Aydınlatma (AYD, lümen yöntemi) ve fotometri diyaloglarındaki MF alanının yanına "CIE 97…"
// düğmesi ekler (ext-api registerMfAssist). Tablolar kullanıcı JSON'udur, proje verisinde (ext.maint) saklanır.
// Hesap kodu: src/light/maintenance.js
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerReportSection, registerMfAssist, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  defaultTables, validateTables, parseTablesJson, maintenanceFactor, constantIlluminanceFactor, mfCurve, explainLines, roomIndex,
  DEFAULT_INPUT, ENV_LABELS, DIST_LABELS, SAMPLE_LABEL, LIMITS,
} from '../light/maintenance.js';
import { t, tn, tOut, decimalSep } from '../i18n.js';
import { todayIso, dateOut } from '../i18nout.js';

const KEY = 'maint';
const f3 = (v, d = 3) => (v != null && v !== '' && Number.isFinite(+v) ? (+v).toFixed(d).replace('.', decimalSep()) : '—');

/** Proje verisi: {tables: kullanıcı tablosu | null, input, last, report} */
function store() {
  const s = extData(KEY, { tables: null, input: {}, last: null, report: true });
  s.input = { ...DEFAULT_INPUT, ...(s.input || {}) };
  if (s.report == null) s.report = true;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
/** Etkin tablolar: geçerli kullanıcı tablosu, yoksa dağıtılan örnek */
function tables() {
  const s = store();
  if (s.tables && validateTables(s.tables).ok) return s.tables;
  return defaultTables();
}

/** Çizimdeki halkanın dış ölçülerinden oda indeksi (m) */
function kFromRing(ring, toM, hm) {
  if (!ring?.length || !(toM > 0) || !(hm > 0)) return NaN;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < ring.length; i += 2) { x0 = Math.min(x0, ring[i]); x1 = Math.max(x1, ring[i]); y0 = Math.min(y0, ring[i + 1]); y1 = Math.max(y1, ring[i + 1]); }
  return roomIndex((x1 - x0) * toM, (y1 - y0) * toM, hm);
}
function ctxK(ctx) {
  try {
    const k = typeof ctx?.k === 'function' ? ctx.k() : ctx?.k;
    if (Number.isFinite(+k) && +k > 0) return +k;
    const hm = typeof ctx?.hm === 'function' ? ctx.hm() : ctx?.hm;
    const kk = kFromRing(ctx?.ring, ctx?.toM, +hm);
    return Number.isFinite(kk) ? kk : null;
  } catch { return null; }
}

/** MF(τ) eğrisi — küçük SVG (yalnız sayısal veriden üretilir) */
function curveSvg(pts, MF) {
  if (!pts?.length) return '';
  const W = 420, Hh = 90, T = pts[pts.length - 1].tau || 1;
  const lo = Math.max(0, Math.min(MF, ...pts.map((p) => p.MF)) - 0.05);
  const X = (t) => 30 + (t / T) * (W - 40), Y = (v) => 8 + (1 - (v - lo) / (1 - lo || 1)) * (Hh - 24);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.tau).toFixed(1)},${Y(p.MF).toFixed(1)}`).join('');
  return `<svg viewBox="0 0 ${W} ${Hh}" width="100%" style="max-width:${W}px" role="img" aria-label="${t('MF zaman eğrisi')}">`
    + `<line x1="30" x2="${W - 10}" y1="${Y(MF).toFixed(1)}" y2="${Y(MF).toFixed(1)}" stroke="currentColor" stroke-dasharray="3 3" opacity=".5"/>`
    + `<path d="${d}" fill="none" stroke="currentColor" stroke-width="1.5"/>`
    + `<text x="2" y="${(Y(1) + 4).toFixed(1)}" font-size="10" fill="currentColor">1,00</text>`
    + `<text x="2" y="${(Y(MF) + 4).toFixed(1)}" font-size="10" fill="currentColor">${f3(MF, 2)}</text>`
    + `<text x="30" y="${Hh - 2}" font-size="10" fill="currentColor">0</text>`
    + `<text x="${W - 60}" y="${Hh - 2}" font-size="10" fill="currentColor">${tn('{T} yıl', +T, { T: f3(T, 1) })}</text></svg>`;
}

/**
 * Bakım faktörü diyaloğu (ana #dlg'nin üstünde ayrı <dialog>; çağıran diyalog açık kalır).
 * ctx: {source, k, ring, toM, hm, apply: bool}  → Promise<tasarım MF | null>
 */
export function openMfDialog(ctx = {}) {
  const H = getHost(), { h } = H;
  const S = store();
  const inp = { ...S.input };
  const k0 = ctxK(ctx);
  if (k0) inp.k = Math.round(k0 * 100) / 100;
  let T = tables();
  let res = null, fc = null;
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dlg wide', style: 'width:min(760px, 97vw)' });
    const form = h('form', { method: 'dialog' });
    let done = false;
    const finish = (v) => { if (done) return; done = true; resolve(v); try { dlg.close(); } catch { /* yok say */ } dlg.remove(); };
    dlg.addEventListener('close', () => finish(null));
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(null); });
    // Ana pencere kısayolları (Delete/Backspace sil, Ctrl+Z/Y/S/O/P) yalnız #dlg açıkken susar; bu ayrı <dialog>
    // açıkken tuşlar arkadaki çizime ulaşmasın diye olay burada durdurulur (Esc'in 'cancel' davranışı korunur).
    dlg.addEventListener('keydown', (e) => e.stopPropagation());

    const out = h('div', { class: 'result' });
    const banner = h('div', {});
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 250px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const numIn = (k, a = {}) => h('input', { type: 'number', step: 'any', value: inp[k] == null ? '' : String(inp[k]), ...a, oninput: (e) => { inp[k] = e.target.value === '' ? null : +e.target.value; upd(); } });
    const sel = (k, opts) => h('select', { onchange: (e) => { inp[k] = e.target.value; upd(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(inp[k] ?? '') === String(v) }, l)));
    const chk = (k) => h('input', { type: 'checkbox', checked: !!inp[k], onchange: (e) => { inp[k] = e.target.checked; upd(); } });
    let lampSel, catSel, envSel, distSel;
    function buildForm() {
      if (!T.lamps.some((l) => l.id === inp.lamp)) inp.lamp = T.lamps[0].id;
      const cats = Object.keys(T.lmf.categories);
      if (!cats.includes(inp.category)) inp.category = cats[0];
      const envs = Object.keys(T.environments || ENV_LABELS);
      if (!envs.includes(inp.env)) inp.env = envs[0];
      const dists = Object.keys(T.rsmf.distributions);
      if (!dists.includes(inp.dist)) inp.dist = dists[0];
      lampSel = sel('lamp', T.lamps.map((l) => [l.id, l.label || l.id]));
      catSel = sel('category', cats.map((c) => [c, T.lmf.categories[c].label || c]));
      envSel = sel('env', envs.map((e) => [e, T.environments?.[e]?.label || ENV_LABELS[e] || e]));
      distSel = sel('dist', dists.map((d) => [d, T.rsmf.distributions[d].label || DIST_LABELS[d] || d]));
      g.replaceChildren();
      add(t('Lamba / LED modül verisi (LLMF, LSF)'), lampSel);
      add(t('LED Lx verisinde By tabanı'), sel('basis', [['50', t('B50 (medyan) — varsa')], ['10', t('B10 — varsa (güvenli taraf)')], ['', t('Veri sayfasındaki tüm noktalar')]]));
      add(t('Yıllık çalışma süresi [h/yıl]'), numIn('hoursPerYear', { min: '1', max: '8760' }));
      add(t('Bakım çevrimi / lamba değişimi [yıl]'), numIn('years', { min: '0', max: String(LIMITS.maxYears), step: '0.5' }));
      add(t('Arızalı lamba anında (tekil) değişir → LSF = 1'), chk('spot'));
      add(t('Armatür bakım kategorisi (LMF)'), catSel);
      add(t('Ortam'), envSel);
      add(t('Armatür temizlik aralığı [yıl]'), numIn('lumClean', { min: '0', step: '0.5' }));
      add(t('Oda yüzeyi temizlik aralığı [yıl]'), numIn('roomClean', { min: '0', step: '0.5' }));
      add(t('Işık dağılımı (RSMF)'), distSel);
      add(t('Oda indeksi k{fromDrawing}', { fromDrawing: k0 ? t(' (çizimden)') : '' }), numIn('k', { min: '0', step: '0.1', placeholder: t('boş: tablo ortası') }));
      add(t('Sabit aydınlık düzeyi kontrolü (FC hesabı)'), chk('cic'));
      add(t('Sürücünün akıdan bağımsız güç payı p0'), numIn('p0', { min: '0', max: '0.99', step: '0.05' }));
    }
    function upd() {
      try {
        res = maintenanceFactor(inp, T);
        fc = constantIlluminanceFactor(inp, T);
        let svg = '';
        try { svg = curveSvg(mfCurve(inp, T, 160), res.MF); } catch { /* eğri isteğe bağlı */ }
        out.replaceChildren(
          ...explainLines(res, fc, f3).map((l) => h('div', {}, /^MF = /.test(l) || (fc.cic && /^FC /.test(l)) ? h('b', {}, l) : l)),
          h('div', { html: svg, style: 'margin-top:6px' }),
          ...res.warnings.map((w) => h('div', { class: 'muted' }, '⚠ ' + w)));
        applyBtn.textContent = t('MF = {mf} uygula', { mf: f3(res.MFdesign, 2) });
        applyBtn.disabled = saveBtn.disabled = false;
      } catch (err) { res = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); applyBtn.disabled = saveBtn.disabled = true; }
    }
    function showBanner() {
      const v = validateTables(T);
      banner.replaceChildren(h('div', { class: T.verified ? 'muted' : 'bad' },
        T.verified ? t('Tablolar: {label} (doğrulandı olarak işaretli)', { label: T.label || t('kullanıcı') })
          : t('Tablolar: "{label}" — değerler kurgusal/örnektir, CIE 97 tablo değeri değildir; proje değeri olarak kullanmadan önce yürürlükteki yayın ve üretici veri sayfasıyla değiştirin (Tablolar… → JSON).', { label: T.label || SAMPLE_LABEL })),
      ...v.errors.map((e) => h('div', { class: 'bad' }, e)));
    }
    // ---- JSON tablo düzenleyici ----
    const ta = h('textarea', { rows: 14, style: 'width:100%;font-family:var(--font-mono);font-size:11.5px', spellcheck: false });
    const edMsg = h('div', { class: 'muted' });
    const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: async () => {
      const fl = fileIn.files?.[0]; if (!fl) return;
      ta.value = await fl.text(); fileIn.value = ''; check();
    } });
    function check() {
      try { const tb = parseTablesJson(ta.value); const v = validateTables(tb); edMsg.className = 'muted'; edMsg.textContent = t('Geçerli.') + ' ' + v.warnings.join(' · '); return tb; } catch (err) { edMsg.className = 'bad'; edMsg.textContent = err.message; return null; }
    }
    const editor = h('div', { style: 'display:none' },
      h('h4', {}, t('Bakım tabloları (JSON) — kullanıcı verisi')),
      h('p', { class: 'note' }, t('Yapı: lmf.intervals (yıl) × lmf.categories.<A–F>.values.<ortam>; rsmf.intervals × rsmf.roomIndex × rsmf.distributions.<dağılım>.values.<ortam>[k][aralık]; lamps: {type:"led", lx:[{x:80,y:50,h:50000}], cz:{z:10,h:50000}} ya da {type:"table", llmf:[[h,f]…], lsf:[[h,f]…]}. Doğruladığınız tabloda "verified": true yapın.')),
      ta, edMsg, fileIn,
      h('div', { class: 'row', style: 'gap:6px;flex-wrap:wrap;margin-top:6px' },
        h('button', { class: 'btn small', type: 'button', onclick: check }, t('Doğrula')),
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          const tb = check(); if (!tb) return;
          S.tables = tb; T = tb; save(); buildForm(); showBanner(); upd(); H.toast(t('Bakım tabloları projeye kaydedildi'));
        } }, t('Projeye kaydet')),
        h('button', { class: 'btn small', type: 'button', onclick: () => fileIn.click() }, t('Dosyadan yükle…')),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.saveBlob('bakim-tablolari.json', ta.value, 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('Dışa aktar…')),
        h('button', { class: 'btn small', type: 'button', onclick: () => {
          ta.value = JSON.stringify(defaultTables(), null, 1); S.tables = null; T = defaultTables(); save(); buildForm(); showBanner(); upd(); check();
        } }, t('Örneğe dön'))));
    const toggleEd = () => {
      const show = editor.style.display === 'none';
      editor.style.display = show ? '' : 'none';
      if (show) { ta.value = JSON.stringify(T, null, 1); check(); }
    };
    const record = () => {
      if (!res) return;
      S.input = { ...inp }; S.last = { ...res, FC: fc?.FC ?? 1, FClinear: fc?.FClinear, FCapprox: fc?.FCapprox, cic: !!fc?.cic, p0: fc?.p0 ?? 0,
        lines: explainLines(res, fc, f3), tablesLabel: T.label || '', verified: !!T.verified, date: todayIso(), source: ctx.source || '' };
      save();
    };
    const applyBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!res) return; record(); finish(res.MFdesign); } }, t('Uygula'));
    const saveBtn = h('button', { class: 'btn primary', type: 'button', onclick: () => { if (!res) return; record(); H.toast(t('MF = {mf} kaydedildi', { mf: f3(res.MFdesign, 2) })); finish(res.MFdesign); } }, t('Kaydet'));
    const repChk = h('input', { type: 'checkbox', checked: !!S.report, onchange: (e) => { S.report = e.target.checked; save(); } });
    buildForm(); showBanner();
    form.append(h('h2', {}, t('Bakım faktörü — MF = LLMF · LSF · LMF · RSMF (CIE 97 yöntemi) + FC')), banner, g, out, editor,
      h('label', { class: 'row', style: 'gap:6px' }, repChk, t('Son uygulanan hesabı elektrik hesap raporuna ekle')),
      h('p', { class: 'note' }, t('LLMF: LED Lx/By noktaları arasında üstel ara değer (0 h → 1). LSF: tekil değişimde 1, aksi hâlde Cz verisinden doğrusal. LMF ve RSMF: tablodan doğrusal (k için çift doğrusal) ara değer; temizlikte tam geri kazanım kabulü. Tasarım MF 2 haneye aşağı yuvarlanır. FC = çevrim boyunca ortalama bağıl güç (sabit aydınlık düzeyi kontrolü). Sonuç bir mühendislik kabulüdür; TS EN 12464-1 gereği bakım planı ile birlikte belgelenmelidir.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: toggleEd }, t('Tablolar (JSON)…')),
        h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, t('Kapat')),
        ctx.apply === false ? saveBtn : applyBtn));
    dlg.append(form);
    document.body.append(dlg);
    upd();
    dlg.showModal();
  });
}

// ---- MF alanı yardımcısı (AYD ve FOTOMETRI diyalogları) ----
registerMfAssist((input, ctx, onPick) => {
  const { h } = getHost();
  const btn = h('button', { class: 'btn small', type: 'button', title: t('MF = LLMF·LSF·LMF·RSMF hesapla (CIE 97 yöntemi)'), style: 'flex:0 0 auto',
    onclick: async (e) => {
      e.preventDefault();
      const v = await openMfDialog({ ...ctx, apply: true });
      if (v > 0 && v <= 1) { input.value = String(v); try { onPick?.(v); } catch (err) { console.warn(err); } }
    } }, 'CIE 97…');
  input.style.flex = '1 1 auto'; input.style.minWidth = '0';
  return h('span', { class: 'row', style: 'gap:6px;align-items:center' }, input, btn);
});

// ---- Komut, menü, Hesap sekmesi, rapor ----
registerCommand(['MAINTFACTOR', 'BAKIMFAKTORU', 'BAKIMF'], 'maintfactor');
registerAction('maintfactor', () => openMfDialog({ source: 'BAKIMFAKTORU', apply: false }));
registerMenuItem({ label: t('Bakım faktörü (CIE 97: LLMF·LSF·LMF·RSMF) + FC…'), kbd: 'BAKIMFAKTORU', run: () => getHost().editor.run('maintfactor') });

function calcView() {
  const { h } = getHost();
  const box = h('div', {});
  const draw = () => {
    const L = store().last;
    box.replaceChildren(
      L ? h('div', { class: 'result' }, ...L.lines.map((l) => h('div', {}, l)), h('div', { class: 'muted' }, t('{date} · tablolar: {label}{unverified}', { date: L.date, label: L.tablesLabel || '—', unverified: L.verified ? '' : t(' (doğrulanmamış)') })))
        : h('div', { class: 'muted' }, t('Henüz bakım faktörü hesabı kaydedilmedi.')),
      h('div', { class: 'row', style: 'margin-top:6px' }, h('button', { class: 'btn', type: 'button', onclick: async () => { await openMfDialog({ source: 'Hesap sekmesi', apply: false }); draw(); } }, t('Bakım faktörü hesapla…'))),
      h('p', { class: 'note' }, t('Aydınlatma (AYD) ve fotometri (FOTOMETRI) diyaloglarındaki MF alanının yanındaki “CIE 97…” düğmesi aynı hesabı açar ve sonucu alana yazar.')));
  };
  draw();
  return box;
}
registerCalc({ key: 'maint', label: t('Bakım faktörü (CIE 97) + FC'), render: calcView });

/** Rapor bağıntı satırı (çıktı dilinde). PDF yazı tipinde (Helvetica + Symbol) integral işareti yok; ortalama sözle yazılır. */
export const reportFormula = () => tOut('Bağıntı: MF = LLMF · LSF · LMF · RSMF. FC = [p0 + (1 − p0)·MF/MF(τ)] bağıl gücünün 0…T bakım çevrimi boyunca zaman ortalaması (sabit aydınlık düzeyi kontrolü; kontrol yoksa FC = 1).');
/** Geriye uyumluluk (testler): Türkçe kaynak bağıntı */
export const REPORT_FORMULA = reportFormula();

registerReportSection((D) => {
  const s = getHost()?.project?.()?.ext?.[KEY];
  const L = s?.last;
  if (!L || s.report === false) return;
  D.heading(tOut('Bakım faktörü (CIE 97:2005 yöntemi) ve sabit aydınlık düzeyi kontrolü'), 2);
  D.para(reportFormula(), 9);
  // saklanan satırlar hesap günündeki belge dilindedir; dil sonradan değişmişse saklanan sayılardan yeniden yazılır
  let lines = L.lines || [];
  try { if (L.input && L.MF != null) lines = explainLines(L, L.FClinear != null ? L : null); } catch { /* eski kayıt: saklanan satırlar */ }
  for (const l of lines) D.para(l, 9);
  D.para(tOut('Tablolar: {label}{verified}. Hesap tarihi {date}.', { label: L.tablesLabel || '—', verified: L.verified ? tOut(' (kullanıcı doğruladı)') : tOut(' — DOĞRULANMAMIŞ ÖRNEK DEĞERLER; proje değeri olarak kullanılmadan önce yürürlükteki yayın ve üretici verisiyle değiştirilmelidir'), date: dateOut(L.date) }), 8.5, { color: '0.3 0.3 0.35' });
});
