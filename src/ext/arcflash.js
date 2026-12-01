// Ark parlaması (IEEE 1584-2018) arayüzü: ARKPARLAMA penceresi, "Ark" sekmesi, etiket yerleştirme / PDF, CSV, rapor bölümü,
// kural paketi (MESAJLAR) ve LISP. Hesap çekirdeği: src/arcflash/*.js (DOM'suz). Belge: docs/features/arcflash.md
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerReportSection, registerExportItem,
  registerLispInstaller, extData, getHost, getShortCircuit,
} from '../ext-api.js';
import { CONFIGS, CONFIG_LABEL, TYPICAL, OPEN_AIR, COEF } from '../arcflash/ieee1584.js';
import { DEFAULT_STATE, normalizeState, normalizeBusCfg, applyTypical, runArcStudy, studyBuses, arcCsv, resultRows, RESULT_COLS, PROT_SOURCES } from '../arcflash/study.js';
import { defaultDguvSettings } from '../arcflash/dguv.js';
import { labelData, labelEntities, labelsPdf, LABEL_LAYER } from '../arcflash/labels.js';
import { arcRulePack } from '../rules/arc.js';
import { registerPack, getPack } from '../rules.js';
import { lookup as catLookup } from './catalog.js';
import { linePath } from '../editor.js';
import PKG from '../../package.json' with { type: 'json' };

const KEY = 'arcflash';
const VERSION = PKG?.version || '';
let fallback = null;

/** Proje kapsamlı çalışma durumu (.vcad içinde project.ext.arcflash) */
export function arcState() {
  const H = getHost();
  const st = H?.project?.() ? extData(KEY, DEFAULT_STATE()) : (fallback ||= DEFAULT_STATE());
  return normalizeState(st);
}
/** Salt okunur durum: proje verisi yoksa oluşturmaz (sekme, rapor, kural paketi, dışa aktarım) */
export function peekState() {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  return normalizeState(raw ? JSON.parse(JSON.stringify(raw)) : (fallback ? JSON.parse(JSON.stringify(fallback)) : DEFAULT_STATE()));
}
/** Kullanıcı çalışmayı kurmuş mu (en az bir bara ayarı) — kural paketi yalnız o zaman bulgu üretir */
const configured = () => Object.keys(getHost()?.project?.()?.ext?.[KEY]?.buses || {}).length > 0;
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
const ext = () => getHost()?.project?.()?.ext || {};
const lookup = (id) => { try { return catLookup(id) || null; } catch { return null; } };
const fmt = (v, d = 2) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'ark';
const today = () => new Date().toISOString().slice(0, 10);
const SEV_STYLE = { error: 'color:#c0392b', warning: 'color:#c98a00', info: 'color:var(--muted)', unchecked: 'color:var(--muted)' };

/** Çalışmayı hesaplar (kısa devre: getShortCircuit; TCC ve OG koruma cihazları proje verisinden) */
export function computeArc(st = peekState()) {
  let sc = null;
  try { sc = getShortCircuit(); } catch { sc = null; }
  const tcc = Array.isArray(ext().tcc?.devices) ? ext().tcc.devices : [];
  const mv = Array.isArray(ext().mvprot?.devices) ? ext().mvprot.devices : [];
  return { R: runArcStudy({ sc, state: st, tcc, mv, lookup }), sc, tcc, mv };
}

// ---------------------------------------------------------------- kural paketi
try {
  if (!getPack('arc')) registerPack(arcRulePack(() => { try { return getHost()?.project?.() && configured() ? computeArc().R : null; } catch { return null; } }));
} catch (err) { console.warn('Ark parlaması kural paketi kaydedilemedi', err); }

// ---------------------------------------------------------------- dışa aktarım
async function exportCsv() {
  const H = getHost();
  const { R } = computeArc();
  return H.saveBlob(`ark_parlamasi_${today()}.csv`, arcCsv(R), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}
function collectLabels(R, st) {
  const ok = [], skipped = [];
  for (const ent of R.buses) {
    const L = labelData(ent, st.settings, { version: VERSION, date: today() });
    if (L.ok) ok.push(L); else skipped.push(`${ent.name}: ${L.reason}`);
  }
  return { ok, skipped };
}
async function exportLabelsPdf() {
  const H = getHost();
  const st = peekState();
  const { R } = computeArc(st);
  const { ok, skipped } = collectLabels(R, st);
  if (!ok.length) { H.toast(`Üretilecek etiket yok${skipped.length ? ` — ${skipped[0]}` : ''}`, true); return null; }
  try {
    const bytes = await labelsPdf(ok, { W: +st.settings.labelW || 148, H: +st.settings.labelH || 105 });
    if (skipped.length) H.toast(`${ok.length} etiket; ${skipped.length} bara atlandı (${skipped[0]})`, true);
    return H.saveBlob(`ark_etiketleri_${today()}.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } catch (err) { H.toast('PDF oluşturulamadı: ' + err.message, true); return null; }
}

// ---------------------------------------------------------------- çizime etiket yerleştirme
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message('Etiketler model alanına yerleştirilir — Model sekmesine geçin', true); return; }
  if (!drawingOpen()) { H.app.message('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return; }
  H.editor.run('arclabelplace');
}
registerTool('arclabelplace', (ed) => {
  const H = getHost();
  const st = peekState();
  const { R } = computeArc(st);
  const { ok, skipped } = collectLabels(R, st);
  const t = {
    W: ed.tol(300),
    size() { return [t.W, (t.W * (+st.settings.labelH || 105)) / (+st.settings.labelW || 148)]; },
    text() { return `ARKETIKET — ${ok.length} etiket: ilk etiketin sol alt köşesini seçin (genişlik ${String(+t.W.toFixed(2)).replace('.', ',')}; yeni genişlik için sayı yazın)`; },
    setP() { ed.setPrompt(t.text()); },
    onValue(s) { const v = +String(s).replace(',', '.'); if (v > 0) { t.W = v; t.setP(); return true; } return false; },
    onPoint(p) {
      if (!ok.length) { ed.finishTool(`Üretilecek etiket yok${skipped.length ? ` — ${skipped[0]}` : ''}`); return; }
      const [Wd, Hd] = t.size();
      const ents = [];
      ok.forEach((L, i) => ents.push(...labelEntities(L, { x: p[0] + i * Wd * 1.1, y: p[1], W: Wd, H: Hd })));
      const doc = ed.doc;
      if (!doc.layers.has(LABEL_LAYER)) doc.addLayer(LABEL_LAYER, '#ff8000');
      doc.addEntities('Ark parlaması etiketleri', ents);
      H.renderLayers?.();
      ed.finishTool(`${ok.length} ark parlaması etiketi ${LABEL_LAYER} katmanına yerleştirildi${skipped.length ? ` (${skipped.length} bara atlandı: ${skipped[0]})` : ''}`);
    },
    finish() { ed.finishTool('İptal edildi'); },
    preview(ctx, r, c) { const [Wd, Hd] = t.size(); const n = Math.max(1, ok.length); linePath(ctx, r, [c, [c[0] + Wd * (1.1 * n - 0.1), c[1]], [c[0] + Wd * (1.1 * n - 0.1), c[1] + Hd], [c[0], c[1] + Hd], c]); },
  };
  t.prompt = t.text();
  return t;
});

// ---------------------------------------------------------------- pencere
function busCard(st, bus, R, ctx) {
  const H = getHost(), { h } = H;
  const had = !!st.buses[bus.id];
  const cfg = st.buses[bus.id] || normalizeBusCfg({}, bus.Un_V || 400);
  const ent = R.buses.find((b) => b.id === bus.id);
  const save = (rebuild = false) => { st.buses[bus.id] = cfg; if (bus.manual) cfg.name = bus.name; persist(); ctx.refresh(rebuild); };
  const num = (o, k, a = {}) => h('input', { type: 'number', step: 'any', style: 'width:6.5em', value: o[k] === '' || o[k] == null ? '' : String(o[k]), 'data-k': k, ...a, onchange: (e) => { o[k] = e.target.value === '' ? '' : +e.target.value; save(); } });
  const txt = (o, k, a = {}) => h('input', { value: o[k] ?? '', 'data-k': k, ...a, onchange: (e) => { o[k] = e.target.value.trim(); save(); } });
  const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; save(rebuild); } }, ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k]) === String(v) }, l)));
  const chk = (o, k, label, rebuild = false) => h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: !!o[k], 'data-k': k, onchange: (e) => { o[k] = e.target.checked; save(rebuild); } }), label);
  const g = h('div', { class: 'prop-grid', style: 'margin-top:6px' });
  const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
  const sec = (s) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, s));
  sec('Donanım (IEEE 1584-2018 Tablo 8/10 tipik değerleri yalnız başlangıçtır — gerçek ölçüleri girin)');
  add('Tipik sınıf', h('select', { 'data-k': 'typical', onchange: (e) => { applyTypical(cfg, e.target.value); save(true); } }, h('option', { value: '' }, '—'), ...TYPICAL.map((t) => h('option', { value: t.key, selected: cfg.typical === t.key }, t.label))));
  add('Ekipman adı (etiket)', txt(cfg, 'equipLabel'));
  add('Elektrot düzeni', sel(cfg, 'config', CONFIGS.map((c) => [c, CONFIG_LABEL[c]]), true));
  add('İletken aralığı G [mm]', num(cfg, 'G'));
  add('Çalışma mesafesi D [mm]', num(cfg, 'D'));
  if (!OPEN_AIR.has(cfg.config)) { add('Muhafaza yükseklik [mm]', num(cfg, 'H')); add('Muhafaza genişlik [mm]', num(cfg, 'W')); add('Muhafaza derinlik [mm]', num(cfg, 'Dp')); }
  add('Elle Un [V] (boş: ağ modeli)', num(cfg, 'Un_V'));
  add('Elle Ibf [kA] (boş: KISADEVRE)', num(cfg, 'Ibf_kA'), 'Dolu ise tek durum olarak bu akım kullanılır');
  sec('Ark süresi — üst koruma cihazı (en geç açma; ark akımında)');
  add('Kaynak', sel(cfg.prot, 'src', Object.entries(PROT_SOURCES), true));
  if (cfg.prot.src === 'manual') add('Süre [s]', num(cfg.prot, 't_s'));
  else {
    const list = cfg.prot.src === 'tcc' ? ctx.tcc.map((d) => [d.id, d.name]) : ctx.mv.filter((d) => d.kind !== 'trafo').map((d) => [d.id, `${d.name} (${d.kind})`]);
    add('Cihaz', list.length ? sel(cfg.prot, 'id', [['', '— seçin —'], ...list]) : h('span', { class: 'muted' }, cfg.prot.src === 'tcc' ? 'TCC çalışmasında cihaz yok (TCC komutu)' : 'OG koruma çalışmasında cihaz yok'));
    add('Akım oranı (cihaz/bara)', num(cfg.prot, 'ratio'), 'Cihaz başka gerilim tarafındaysa: I_cihaz = I_bara · oran (boş: 1; OG rölesinde Ubara/Ucihaz)');
    add('Kesici açma süresi [s]', num(cfg.prot, 'tOpen_s'), 'Röle süresine eklenir (IEEE 1584: toplam açma süresi)');
  }
  sec('Etiket — yaklaşma sınırları (kullanıcı girdisi; NFPA 70E tablolarından elle)');
  add('Sınırlı yaklaşma [mm]', num(cfg.approach, 'limited_mm'));
  add('Kısıtlı yaklaşma [mm]', num(cfg.approach, 'restricted_mm'));
  sec('IEC TR 61641 iç ark beyanı (AG pano; üretici beyanı)');
  add('Ip [kA]', num(cfg.iac, 'Ip_kA'));
  add('t [s]', num(cfg.iac, 't_s'));
  add('Ölçütler', txt(cfg.iac, 'criteria', { placeholder: 'ör. 1–5' }));
  add('Katalog kaydı (internalArc)', txt(cfg, 'enclosureId', { placeholder: 'katalog kimliği' }));
  sec('DC bara (Doan yöntemi — IEEE 1584 DC kapsamaz)');
  add('', chk(cfg.dc, 'on', 'DC bara', true));
  if (cfg.dc.on) {
    add('Vsys [V]', num(cfg.dc, 'V')); add('Ibf [kA]', num(cfg.dc, 'Ibf_kA')); add('Ark süresi [s]', num(cfg.dc, 'T_s'));
    add('', chk(cfg.dc, 'box', 'Muhafaza içi (Ek D çarpanı)')); add('Kutu çarpanı', num(cfg.dc, 'boxFactor'));
  }
  if (st.settings.dguv) {
    sec('DGUV-I 203-077 (isteğe bağlı girdiler)');
    add('kP (boş: R/X\'ten)', num(cfg.dguv, 'kP')); add('kT', num(cfg.dguv, 'kT')); add('tk [s] (boş: koruma)', num(cfg.dguv, 'tk_s'));
  }
  const w = ent?.worst, dc = ent?.dc;
  const head = dc?.ok ? `DC: ${fmt(dc.E_cal, 2)} cal/cm² · AFB ${fmt(dc.AFB_mm, 0)} mm`
    : w ? `${fmt(w.E_cal, 2)} cal/cm² (${fmt(w.E_J, 2)} J/cm²) · AFB ${fmt(w.AFB_mm, 0)} mm · T ${fmt(w.T_ms, 1)} ms · ${w.modeName}/${w.kase}${w.inRange ? '' : ' · ARALIK DIŞI'}`
      : ent ? 'hesap yok' : 'kapalı';
  const onBox = h('input', { type: 'checkbox', checked: cfg.on !== false, title: 'Çalışmaya dahil', onclick: (e) => e.stopPropagation(), onchange: (e) => { cfg.on = e.target.checked; save(true); } });
  return h('details', { 'data-bus': bus.id, open: ctx.open.has(bus.id), ontoggle: (e) => { if (e.target.open) ctx.open.add(bus.id); else ctx.open.delete(bus.id); } },
    h('summary', {}, onBox, ' ', h('b', {}, bus.name), had ? '' : h('span', { class: 'muted' }, ' (varsayılan)'), ' — ', head), g);
}

function resultTable(R) {
  const { h } = getHost();
  const rows = resultRows(R);
  if (!rows.length) return h('p', { class: 'muted' }, 'Sonuç yok.');
  return h('div', { style: 'max-height:30vh;overflow:auto' }, h('table', { class: 'count-table' },
    h('thead', {}, h('tr', {}, ...RESULT_COLS.map((c) => h('th', {}, c)))),
    h('tbody', {}, ...rows.map((r) => h('tr', {}, ...r.map((c) => h('td', {}, c)))))));
}

function editorView(st, ctx) {
  const H = getHost(), { h } = H;
  const { R, sc, tcc, mv } = computeArc(st);
  Object.assign(ctx, { tcc, mv });
  const S = st.settings;
  const setS = (k, v, rebuild = true) => { S[k] = v; persist(); ctx.refresh(rebuild); };
  const n = (k, title = null) => h('input', { type: 'number', step: 'any', style: 'width:6em', title, value: S[k] ?? '', 'data-s': k, onchange: (e) => setS(k, e.target.value === '' ? '' : +e.target.value) });
  const c = (k, label, title = null) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!S[k], 'data-s': k, onchange: (e) => setS(k, e.target.checked) }), label);
  const settings = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;align-items:center' },
    c('useMin', 'Ibf min durumu da', 'IEEE 1584: en büyük ve en küçük kısa devre durumları (her işletme modu)'),
    c('capT', '2 s sınırı', 'IEEE 1584 Ek B: mühendislik kararı — zorunlu hüküm değildir'), n('capT_s'),
    h('span', {}, 'Kullanıcı eşiği [cal/cm²]'), n('thresholdCal', 'Yaygın uygulama / kullanıcı eşiği — standart hükmü değildir'),
    c('dguv', 'DGUV-I 203-077 değerlendirmesi'),
    h('span', {}, 'Sorumlu mühendis'), h('input', { value: S.engineer || '', 'data-s': 'engineer', onchange: (e) => setS('engineer', e.target.value.trim(), false) }),
    h('select', { 'data-s': 'labelLang', onchange: (e) => setS('labelLang', e.target.value, false) }, h('option', { value: 'trEn', selected: S.labelLang !== 'tr' }, 'Etiket TR/EN'), h('option', { value: 'tr', selected: S.labelLang === 'tr' }, 'Etiket TR')));
  const buses = studyBuses(sc, st);
  const cards = buses.length ? buses.map((b) => busCard(st, b, R, ctx)) : [h('p', { class: 'muted' }, 'Bara yok. Pano projesi / ağ modeli (AGMODELI) ve kısa devre (KISADEVRE) gerekir; ya da aşağıdan elle bara ekleyin.')];
  const addManual = h('button', { class: 'btn small', type: 'button', onclick: () => {
    let i = 1; while (st.buses[`M:${i}`]) i++;
    st.buses[`M:${i}`] = normalizeBusCfg({ name: `Elle bara ${i}`, Un_V: 400, Ibf_kA: 25 }, 400);
    persist(); ctx.refresh(true);
  } }, 'Elle bara ekle');
  const issues = R.issues.slice(0, 40).map((i) => h('p', { style: `font-size:11px;margin:2px 0;${SEV_STYLE[i.severity] || ''}` }, `${i.code}: ${i.text}`));
  const dg = R.buses.filter((b) => b.dguv?.ok).map((b) => h('p', { style: 'font-size:11px;margin:2px 0' },
    `${b.name}: W_LB = ${fmt(b.dguv.W_LB_kJ, 0)} kJ (kP ${fmt(b.dguv.kP, 3)}) → ${b.dguv.classes.map((x) => `${x.key} ${fmt(x.W_LBaeq_kJ, 0)} kJ ${x.pass ? '✓' : '✗'}`).join(' · ')}${b.dguv.unverified ? ' — doğrulanacak varsayılan' : ''}`));
  return h('div', { 'data-arc': 'root' },
    settings,
    h('div', { style: 'max-height:42vh;overflow:auto;margin-top:6px' }, ...cards),
    h('div', { class: 'row', style: 'gap:6px;margin:6px 0' }, addManual),
    h('div', { class: 'section-title' }, 'Sonuçlar (bara × mod × durum; senaryo: büyük olay enerjisi)'),
    resultTable(R),
    ...(dg.length ? [h('div', { class: 'section-title' }, 'DGUV-I 203-077 (ayrı yöntem — IEEE 1584 ile karıştırılmaz)'), ...dg] : []),
    h('div', { class: 'section-title' }, `Bulgular (${R.issues.length})`), ...issues);
}

const NOTE = 'IEEE 1584-2018 (3 faz AC, 208 V–15 kV). Ark süresi üst koruma cihazının en geç açma eğrisinden, tam ve azaltılmış (eşitlik 2) ark akımında ayrı okunur; '
  + 'iki senaryonun büyük enerjisi alınır. 2 s sınırı yalnız kullanıcı seçeneğidir (Ek B mühendislik kararı). Etikette yalnız olay enerjisi, çalışma mesafesi ve sınırlar '
  + 'yazılır; KKD kategorisi türetilmez (NFPA 70E 130.5(H) / 130.7(C)(15) yöntemleri karıştırılamaz). Kullanıcı eşiği (ör. 40 cal/cm²) yaygın uygulamadır, standart hükmü değildir. '
  + `Katsayılar: ${COEF.verified.VCB}; diğer düzenler kullanıcı doğrulaması ister. DGUV-I 203-077 değerleri doğrulanacak varsayılandır.`;

function openWindow() {
  const H = getHost(), { h } = H;
  const st = arcState();
  if (!st.settings.dguvSettings) st.settings.dguvSettings = defaultDguvSettings();
  const dlg = H.$('#dlg');
  dlg.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    const holder = h('div', {});
    const ctx = { open: new Set(), tcc: [], mv: [], refresh: (rebuild) => { void rebuild; holder.replaceChildren(editorView(st, ctx)); } };
    ctx.refresh(true);
    const rep = h('input', { type: 'checkbox', checked: !!st.settings.report, 'data-s': 'report', onchange: (e) => { st.settings.report = e.target.checked; persist(); } });
    f.append(h('h2', {}, 'Ark parlaması çalışması (IEEE 1584-2018)'), holder,
      h('p', { class: 'note', style: 'max-height:9vh;overflow:auto' }, NOTE),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'csv', onclick: () => exportCsv() }, 'CSV'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', onclick: () => exportLabelsPdf() }, 'Etiket PDF'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'place', onclick: () => { persist(); resolve('place'); close(); } }, 'Etiketleri çizime yerleştir'),
        h('label', { class: 'chk', style: 'margin:0 8px' }, rep, 'Elektrik hesap raporuna ekle'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'close', onclick: () => { persist(); resolve(null); close(); } }, 'Kapat')));
  }).then((r) => {
    dlg.classList.remove('wide');
    try { H.saveProject?.(); } catch { /* yok say */ }
    if (r === 'place') setTimeout(startPlace, 0);
    if (tabEl) renderTab(tabEl);
    return r;
  });
}

// ---------------------------------------------------------------- komutlar / menü / sekme
registerCommand(['ARKPARLAMA', 'ARKANALIZ', 'ARKANALİZ', 'ARCFLASH', 'ARCFLASHSTUDY'], 'arcflash');
registerAction('arcflash', () => { openWindow(); });
registerCommand(['ARKETIKET', 'ARKETİKET', 'ARCLABEL', 'ARCFLASHLABEL'], 'arclabel');
registerAction('arclabel', () => startPlace());
registerCommand(['ARKETIKETPDF', 'ARKETİKETPDF', 'ARCLABELPDF'], 'arclabelpdf');
registerAction('arclabelpdf', () => { exportLabelsPdf(); });
registerCommand(['ARKCSV', 'ARCFLASHCSV'], 'arccsv');
registerAction('arccsv', () => { exportCsv(); });
registerMenuItem({ label: 'Ark parlaması (IEEE 1584-2018) — ARKPARLAMA', kbd: 'ARKPARLAMA', run: () => getHost().editor.run('ARKPARLAMA') });
registerExportItem({ label: 'Ark parlaması sonuçları (CSV)…', kbd: 'ARKCSV', run: () => { exportCsv(); } });
registerExportItem({ label: 'Ark parlaması etiketleri (PDF)…', kbd: 'ARKETIKETPDF', run: () => { exportLabelsPdf(); } });

let tabEl = null;
function renderTab(el) {
  tabEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  let R;
  try { R = computeArc().R; } catch (err) { el.replaceChildren(h('p', { class: 'bad' }, `Ark parlaması hesaplanamadı: ${err.message}`)); return; }
  const rows = R.buses.map((b) => {
    const w = b.worst, dc = b.dc;
    const E = dc?.ok ? dc.E_cal : w?.E_cal, AFB = dc?.ok ? dc.AFB_mm : w?.AFB_mm;
    return h('tr', {}, h('td', {}, b.name + (dc ? ' (DC)' : '')), h('td', { style: 'text-align:right' }, fmt(E, 2)), h('td', { style: 'text-align:right' }, fmt(AFB, 0)), h('td', { style: 'text-align:right' }, w ? fmt(w.T_ms, 0) : '—'));
  });
  el.replaceChildren(
    h('div', { class: 'section-title' }, 'Ark parlaması — IEEE 1584-2018'),
    h('p', { class: 'muted', style: 'font-size:11px;margin:2px 0 6px' }, 'Bara başına en kötü durum · E cal/cm², AFB mm, T ms'),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:0 0 6px' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => openWindow() }, 'Çalışma…'),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv() }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportLabelsPdf() }, 'Etiket PDF'),
      h('button', { class: 'btn small', type: 'button', onclick: () => renderTab(el) }, 'Yenile')),
    R.buses.length
      ? h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Bara'), h('th', {}, 'E'), h('th', {}, 'AFB'), h('th', {}, 'T'))), h('tbody', {}, ...rows))
      : h('p', { class: 'muted' }, 'Bara yok — pano projesi, ağ modeli ve kısa devre gerekir.'),
    ...R.issues.filter((i) => i.severity === 'error' || i.severity === 'warning').slice(0, 8).map((i) => h('p', { style: `font-size:11px;margin:2px 0;${SEV_STYLE[i.severity]}` }, i.text)));
}
registerTab({ key: 'arc', label: 'Ark', render: (el) => renderTab(el) });

// ---------------------------------------------------------------- elektrik hesap raporu
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.settings?.report) return;
  const st = normalizeState(JSON.parse(JSON.stringify(raw)));
  const { R } = computeArc(st);
  D.heading('Ark parlaması (IEEE 1584-2018)', 2);
  D.kv([['Yöntem', 'IEEE 1584-2018 ampirik model; tam ve azaltılmış ark akımı, her işletme modu, Ibf max/min'],
    ['Ark süresi', `Üst koruma cihazının en geç açma eğrisi${st.settings.capT ? `; ${st.settings.capT_s} s sınırı (Ek B mühendislik kararı, kullanıcı seçimi)` : ''}`],
    ['Kullanıcı eşiği', `${st.settings.thresholdCal} cal/cm² (yaygın uygulama — standart hükmü değildir)`],
    ['Sorumlu', st.settings.engineer || '—']], 8.5, 34);
  const rows = resultRows(R);
  if (rows.length) D.table([{ t: 'Bara', w: 18 }, { t: 'Mod', w: 14 }, { t: 'Durum', w: 8 }, { t: 'Un V', w: 8 }, { t: 'Ibf kA', w: 9 }, { t: 'Iarc kA', w: 9 }, { t: 'Sen.', w: 9 }, { t: 'T ms', w: 8 }, { t: 'E cal/cm²', w: 9 }, { t: 'AFB mm', w: 8 }],
    rows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[10], r[11]]), { pt: 6.8 });
  for (const b of R.buses) if (b.dc?.ok) D.para(`${b.name} (DC): ${fmt(b.dc.E_cal, 2)} cal/cm², AFB ${fmt(b.dc.AFB_mm, 0)} mm — ${b.dc.method}. ${b.dc.note}`, 7.6);
  for (const b of R.buses) if (b.dguv?.ok) D.para(`${b.name} DGUV-I 203-077: W_LB ${fmt(b.dguv.W_LB_kJ, 0)} kJ; ${b.dguv.classes.map((x) => `${x.key} ${fmt(x.W_LBaeq_kJ, 0)} kJ ${x.pass ? 'yeterli' : 'yetersiz'}`).join(', ')} (doğrulanacak varsayılan).`, 7.6);
  for (const i of R.issues) {
    if (i.severity === 'info') continue;
    D.para(`${i.code}: ${i.text}`, 7.4, { color: i.severity === 'error' ? '0.78 0.1 0.1' : '0.55 0.4 0.05', gap: 0.4 });
    if (i.severity === 'error') ctx.issues?.push(`Ark parlaması: ${i.text}`);
  }
  D.para('Kabuller ve sınırlamalar: ' + NOTE, 7.4, { color: '0.3 0.3 0.35' });
});

// ---------------------------------------------------------------- LISP
// (vc:arc-e "ADP") → en kötü durum olay enerjisi [cal/cm²] · (vc:arc-afb "ADP") → AFB [mm]
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const find = (name) => { const s = String(name ?? ''); return computeArc().R.buses.find((b) => b.name === s || b.id === s) || null; };
  lisp.def('VC:ARC-E', ([a]) => { const b = find(a); return b?.dc?.ok ? b.dc.E_cal : b?.worst?.E_cal ?? null; });
  lisp.def('VC:ARC-AFB', ([a]) => { const b = find(a); return b?.dc?.ok ? b.dc.AFB_mm : b?.worst?.AFB_mm ?? null; });
});

export { openWindow, exportCsv, exportLabelsPdf };
