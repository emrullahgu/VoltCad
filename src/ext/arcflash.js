// Ark parlaması (IEEE 1584-2018) arayüzü: ARKPARLAMA penceresi, "Ark" sekmesi, etiket yerleştirme / PDF, CSV, rapor bölümü,
// kural paketi (MESAJLAR) ve LISP. Hesap çekirdeği: src/arcflash/*.js (DOM'suz). Belge: docs/features/arcflash.md
import { typedPoint } from '../cmdline/coord.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerReportSection, registerExportItem,
  registerLispInstaller, registerXdataField, extData, getHost, getShortCircuit,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { CONFIGS, CONFIG_LABEL, TYPICAL, OPEN_AIR, COEF } from '../arcflash/ieee1584.js';
import { DEFAULT_STATE, normalizeState, normalizeBusCfg, applyTypical, runArcStudy, studyBuses, arcCsv, resultRows, RESULT_COLS, PROT_SOURCES } from '../arcflash/study.js';
import { defaultDguvSettings } from '../arcflash/dguv.js';
import { labelData, labelEntities, labelsPdf, LABEL_LAYER, arcValue, arcMarkText, arcMarkSet, arcValsText, arcValsSet, staleLabels } from '../arcflash/labels.js';
import { arcRulePack } from '../rules/arc.js';
import { registerPack, getPack } from '../rules.js';
import { reportFinding } from '../rules/calcfind.js';
import { releaseOnLoad, staleMark } from '../ui/studytab.js';
import { normalizeLfSettings } from '../net/loadflow.js';
import { normalizeSc } from '../net/shortcircuit.js';
import { lookup as catLookup } from './catalog.js';
import { linePath } from '../editor.js';
import { t, tc, tOut, N_, getLang, getOutLang, numLocale, decimalSep } from '../i18n.js';
import { tData } from '../i18n-data.js';
import PKG from '../../package.json' with { type: 'json' };
import { toOut, todayIso } from '../i18nout.js';

const KEY = 'arcflash';
const VERSION = PKG?.version || '';
let fallback = null;

/** Proje kapsamlı çalışma durumu (.vcad içinde project.ext.arcflash) */
export function arcState() {
  const H = getHost();
  const st = H?.project?.() ? extData(KEY, DEFAULT_STATE()) : (fallback ||= DEFAULT_STATE());
  return normalizeState(st);
}
registerExtBlank(KEY, arcState);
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
const fmt = (v, d = 2, loc = getLang()) => (v == null || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(loc), { minimumFractionDigits: 0, maximumFractionDigits: d }));
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'ark';
const today = () => todayIso();
const SEV_STYLE = { error: 'color:var(--danger)', warning: 'color:var(--warn)', info: 'color:var(--muted)', unchecked: 'color:var(--muted)' };

/** Etikette basılan değer adı, birimi ve ondalığı (labels.js printedVals) */
const MARK_VALS = { U: [N_('Nominal gerilim'), 'V', 0], J: [N_('Olay enerjisi'), 'J/cm²', 1], D: [N_('Çalışma mesafesi'), 'mm', 0], A: [N_('Ark parlaması sınırı'), 'mm', 0], L: [N_('Sınırlı yaklaşma'), 'mm', 0], R: [N_('Kısıtlı yaklaşma'), 'mm', 0], T: [N_('Açma süresi'), 's', 3] };
/** Çalışmayı hesaplar (kısa devre: getShortCircuit; TCC ve OG koruma cihazları proje verisinden) */
export function computeArc(st = peekState()) {
  let sc = null;
  try { sc = getShortCircuit(); } catch { sc = null; }
  const tcc = Array.isArray(ext().tcc?.devices) ? ext().tcc.devices : [];
  const mv = Array.isArray(ext().mvprot?.devices) ? ext().mvprot.devices : [];
  const R = runArcStudy({ sc, state: st, tcc, mv, lookup });
  for (const s of staleLabels(getHost()?.modelDoc || getHost()?.doc, R)) {
    const bus = s.bus.replace(/^[A-Z]+:/, ''), n = (v, T) => fmt(v, 1, T === tOut ? getOutLang() : getLang());
    const val = (d, w, T) => (d.k === 'S' ? T(d[w] ? N_('TEHLİKE') : N_('UYARI')) : d[w] == null ? '—' : `${fmt(d[w], MARK_VALS[d.k][2], T === tOut ? getOutLang() : getLang())} ${MARK_VALS[d.k][1]}`);
    const list = (T) => s.diff.map((d) => `${d.k === 'S' ? '' : `${T(MARK_VALS[d.k][0])} `}${val(d, 'was', T)} → ${val(d, 'now', T)}`).join(', ');
    const text = (T) => (s.now != null && s.diff.length ? T(N_('{bus}: çizimdeki ark etiketi eski — etikette yazan → şimdiki sonuç: {list}. Etiketi silip ARKETIKET ile yeniden yerleştirin'), { bus, list: [...(n(s.was, T) === n(s.now, T) ? [] : [`${n(s.was, T)} → ${n(s.now, T)} cal/cm²`]), list(T)].join(', ') }) : s.now == null ? T(N_('{bus}: çizimdeki ark etiketi {was} cal/cm² yazıyor; baranın şimdi geçerli sonucu yok — etiket kontrol edilemedi'), { bus, was: n(s.was, T) })
      : T(N_('{bus}: çizimdeki ark etiketi eski — {was} cal/cm² yazıyor, şimdiki sonuç {now} cal/cm². Etiketi silip ARKETIKET ile yeniden yerleştirin'), { bus, was: n(s.was, T), now: n(s.now, T) }));
    R.issues.push({ code: 'ARC.LABEL', severity: s.severity, text: text(t), textOut: text(tOut), busId: s.bus, bus, data: { was: s.was, now: s.now, diff: s.diff } });
  }
  return { R, sc, tcc, mv };
}
registerXdataField({ key: 'ark', label: t('Ark parlaması etiketi'), get: arcMarkText, set: arcMarkSet });
registerXdataField({ key: 'arkd', label: t('Ark parlaması etiketi'), get: arcValsText, set: arcValsSet });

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
/** Atlanan her baranın adı ve nedeni (en çok 5) */
const skipText = (L) => L.slice(0, 5).join('; ') + (L.length > 5 ? ` … +${L.length - 5}` : '');
async function exportLabelsPdf() {
  const H = getHost();
  const st = peekState();
  const { R } = computeArc(st);
  const { ok, skipped } = collectLabels(R, st);
  if (!ok.length) { H.toast(t('Üretilecek etiket yok{v}', { v: skipped.length ? ` — ${skipText(skipped)}` : '' }), true); return null; }
  try {
    const bytes = await labelsPdf(ok, { W: +st.settings.labelW || 148, H: +st.settings.labelH || 105 });
    if (skipped.length) H.toast(t('{okCount} etiket; {skippedCount} bara atlandı ({v})', { okCount: ok.length, skippedCount: skipped.length, v: skipText(skipped) }), true);
    return H.saveBlob(`ark_etiketleri_${today()}.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } catch (err) { H.toast(t('PDF oluşturulamadı: {message}', { message: err.message }), true); return null; }
}

// ---------------------------------------------------------------- çizime etiket yerleştirme
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message(t('Etiketler model alanına yerleştirilir — Model sekmesine geçin'), true); return; }
  if (!drawingOpen()) { H.app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
  const st = peekState(), q = collectLabels(computeArc(st).R, st);
  if (!q.ok.length) { H.toast(t('Üretilecek etiket yok{v}', { v: q.skipped.length ? ` — ${skipText(q.skipped)}` : '' }), true); return; } // boşuna nokta istenmez
  H.editor.run('arclabelplace');
}
registerTool('arclabelplace', (ed) => {
  const H = getHost();
  const st = peekState();
  const { R } = computeArc(st);
  const { ok, skipped } = collectLabels(R, st);
  const tv = {
    W: ed.tol(300),
    size() { return [tv.W, (tv.W * (+st.settings.labelH || 105)) / (+st.settings.labelW || 148)]; },
    text() { return t('ARKETIKET — {okCount} etiket: ilk etiketin sol alt köşesini seçin (genişlik {v}; yeni genişlik için sayı yazın)', { okCount: ok.length, v: String(+tv.W.toFixed(2)).replace('.', decimalSep()) }); },
    setP() { ed.setPrompt(tv.text()); },
    onValue(s) { const v = typedPoint(s) ? NaN : +String(s).replace(',', '.'); if (v > 0) { tv.W = v; tv.setP(); return true; } return false; },
    onPoint(p) {
      if (!ok.length) { ed.finishTool(t('Üretilecek etiket yok{v}', { v: skipped.length ? ` — ${skipText(skipped)}` : '' })); return; }
      const [Wd, Hd] = tv.size();
      const ents = [];
      ok.forEach((L, i) => ents.push(...labelEntities(L, { x: p[0] + i * Wd * 1.1, y: p[1], W: Wd, H: Hd })));
      const doc = ed.doc;
      if (!doc.layers.has(LABEL_LAYER)) doc.addLayer(LABEL_LAYER, '#ff8000');
      doc.addEntities(t('Ark parlaması etiketleri'), ents);
      H.renderLayers?.();
      ed.finishTool(t('{okCount} ark parlaması etiketi {LABEL_LAYER} katmanına yerleştirildi{v}', { okCount: ok.length, LABEL_LAYER, v: skipped.length ? t(' ({skippedCount} bara atlandı: {v})', { skippedCount: skipped.length, v: skipText(skipped) }) : '' }));
    },
    finish() { ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { const [Wd, Hd] = tv.size(); const n = Math.max(1, ok.length); linePath(ctx, r, [c, [c[0] + Wd * (1.1 * n - 0.1), c[1]], [c[0] + Wd * (1.1 * n - 0.1), c[1] + Hd], [c[0], c[1] + Hd], c]); },
  };
  tv.prompt = tv.text();
  return tv;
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
  sec(t('Donanım (IEEE 1584-2018 Tablo 8/10 tipik değerleri yalnız başlangıçtır — gerçek ölçüleri girin)'));
  add(t('Tipik sınıf'), h('select', { 'data-k': 'typical', onchange: (e) => { applyTypical(cfg, e.target.value); save(true); } }, h('option', { value: '' }, '—'), ...TYPICAL.map((tv) => h('option', { value: tv.key, selected: cfg.typical === tv.key }, tData(tv.label)))));
  add(t('Ekipman adı (etiket)'), txt(cfg, 'equipLabel'));
  add(t('Elektrot düzeni'), sel(cfg, 'config', CONFIGS.map((c) => [c, CONFIG_LABEL[c]]), true));
  add(t('İletken aralığı G [mm]'), num(cfg, 'G'));
  add(t('Çalışma mesafesi D [mm]'), num(cfg, 'D'));
  if (!OPEN_AIR.has(cfg.config)) { add(t('Muhafaza yükseklik [mm]'), num(cfg, 'H')); add(t('Muhafaza genişlik [mm]'), num(cfg, 'W')); add(t('Muhafaza derinlik [mm]'), num(cfg, 'Dp')); }
  add(t('Elle Un [V] (boş: ağ modeli)'), num(cfg, 'Un_V'));
  add(t('Elle Ibf [kA] (boş: KISADEVRE)'), num(cfg, 'Ibf_kA'), t('Dolu ise tek durum olarak bu akım kullanılır'));
  sec(t('Ark süresi — üst koruma cihazı (en geç açma; ark akımında)'));
  add(tc('veri', 'Kaynak'), sel(cfg.prot, 'src', Object.entries(PROT_SOURCES), true));
  if (cfg.prot.src === 'manual') add(t('Süre [s]'), num(cfg.prot, 't_s'));
  else {
    const list = cfg.prot.src === 'tcc' ? ctx.tcc.map((d) => [d.id, d.name]) : ctx.mv.filter((d) => d.kind !== 'trafo').map((d) => [d.id, `${d.name} (${d.kind})`]);
    add(t('Cihaz'), list.length ? sel(cfg.prot, 'id', [['', t('— seçin —')], ...list]) : h('span', { class: 'muted' }, cfg.prot.src === 'tcc' ? t('TCC çalışmasında cihaz yok (TCC komutu)') : t('OG koruma çalışmasında cihaz yok')));
    add(t('Akım oranı (cihaz/bara)'), num(cfg.prot, 'ratio'), t('Cihaz başka gerilim tarafındaysa: I_cihaz = I_bara · oran (boş: 1; OG rölesinde Ubara/Ucihaz)'));
    add(t('Kesici açma süresi [s]'), num(cfg.prot, 'tOpen_s'), t('Röle süresine eklenir (IEEE 1584: toplam açma süresi)'));
  }
  sec(t('Etiket — yaklaşma sınırları (kullanıcı girdisi; NFPA 70E tablolarından elle)'));
  add(t('Sınırlı yaklaşma [mm]'), num(cfg.approach, 'limited_mm'));
  add(t('Kısıtlı yaklaşma [mm]'), num(cfg.approach, 'restricted_mm'));
  sec(t('IEC TR 61641 iç ark beyanı (AG pano; üretici beyanı)'));
  add('Ip [kA]', num(cfg.iac, 'Ip_kA'));
  add('t [s]', num(cfg.iac, 't_s'));
  add(t('Ölçütler'), txt(cfg.iac, 'criteria', { placeholder: t('ör. 1–5') }));
  add(t('Katalog kaydı (IAC)'), txt(cfg, 'enclosureId', { placeholder: t('katalog kimliği') }));
  sec(t('DC bara (Doan yöntemi — IEEE 1584 DC kapsamaz)'));
  add('', chk(cfg.dc, 'on', t('DC bara'), true));
  if (cfg.dc.on) {
    add('Vsys [V]', num(cfg.dc, 'V')); add('Ibf [kA]', num(cfg.dc, 'Ibf_kA')); add(t('Ark süresi [s]'), num(cfg.dc, 'T_s'));
    add('', chk(cfg.dc, 'box', t('Muhafaza içi (Ek D çarpanı)'))); add(t('Kutu çarpanı'), num(cfg.dc, 'boxFactor'));
  }
  if (st.settings.dguv) {
    sec(t('DGUV-I 203-077 (isteğe bağlı girdiler)'));
    add(t('kP (boş: R/X\'ten)'), num(cfg.dguv, 'kP')); add(t('kT (boş: 1,0 küçük kapalı hacim)'), num(cfg.dguv, 'kT')); add(t('tk [s] (boş: koruma)'), num(cfg.dguv, 'tk_s'));
  }
  const w = ent?.worst, dc = ent?.dc;
  const head = dc?.ok ? `DC: ${fmt(dc.E_cal, 2)} cal/cm² · AFB ${fmt(dc.AFB_mm, 0)} mm`
    : w ? `${fmt(w.E_cal, 2)} cal/cm² (${fmt(w.E_J, 2)} J/cm²) · AFB ${fmt(w.AFB_mm, 0)} mm · T ${fmt(w.T_ms, 1)} ms · ${w.modeName}/${w.kase}${w.inRange ? '' : t(' · ARALIK DIŞI')}${ent.missing?.length ? ` · ${t('kontrol edilemedi')}` : ''}`
      : ent ? t('hesap yok') : t('kapalı');
  const onBox = h('input', { type: 'checkbox', checked: cfg.on !== false, title: t('Çalışmaya dahil'), onclick: (e) => e.stopPropagation(), onchange: (e) => { cfg.on = e.target.checked; save(true); } });
  if (bus.manual) g.append(h('label', {}, ''), h('button', { class: 'btn small', type: 'button', 'data-act': 'busdel', title: t('Sil'), onclick: () => { delete st.buses[bus.id]; persist(); ctx.refresh(true); } }, t('Sil')));
  return h('details', { 'data-bus': bus.id, open: ctx.open.has(bus.id), ontoggle: (e) => { if (e.target.open) ctx.open.add(bus.id); else ctx.open.delete(bus.id); } },
    h('summary', {}, onBox, ' ', h('b', {}, bus.name), had ? '' : h('span', { class: 'muted' }, t(' (varsayılan)')), ' — ', head), g);
}

function resultTable(R) {
  const { h } = getHost();
  const rows = resultRows(R);
  if (!rows.length) return h('p', { class: 'muted' }, t('Sonuç yok.'));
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
    c('useMin', t('Ibf min durumu da'), t('IEEE 1584: en büyük ve en küçük kısa devre durumları (her işletme modu)')),
    c('capT', t('2 s sınırı'), t('IEEE 1584 Ek B: mühendislik kararı — zorunlu hüküm değildir')), n('capT_s'),
    h('span', {}, t('Kullanıcı eşiği [cal/cm²]')), n('thresholdCal', t('Yaygın uygulama / kullanıcı eşiği — standart hükmü değildir')),
    c('dguv', t('DGUV-I 203-077 değerlendirmesi')),
    h('span', {}, t('Sorumlu mühendis')), h('input', { value: S.engineer || '', 'data-s': 'engineer', onchange: (e) => setS('engineer', e.target.value.trim(), false) }),
    h('select', { 'data-s': 'labelLang', onchange: (e) => setS('labelLang', e.target.value, false) }, h('option', { value: 'trEn', selected: S.labelLang !== 'tr' }, t('Etiket TR/EN')), h('option', { value: 'tr', selected: S.labelLang === 'tr' }, t('Etiket TR'))));
  const buses = studyBuses(sc, st);
  const cards = buses.length ? buses.map((b) => busCard(st, b, R, ctx)) : [h('p', { class: 'muted' }, t('Bara yok. Pano projesi / ağ modeli (AGMODELI) ve kısa devre (KISADEVRE) gerekir; ya da aşağıdan elle bara ekleyin.'))];
  const addManual = h('button', { class: 'btn small', type: 'button', onclick: () => {
    let i = 1; while (st.buses[`M:${i}`]) i++;
    st.buses[`M:${i}`] = normalizeBusCfg({ name: tOut('Elle bara {i}', { i }), Un_V: 400, Ibf_kA: 25 }, 400);
    persist(); ctx.refresh(true);
  } }, t('Elle bara ekle'));
  const issues = R.issues.slice(0, 40).map((i) => h('p', { style: `font-size:11px;margin:2px 0;${SEV_STYLE[i.severity] || ''}` }, `${i.code}: ${i.text}`));
  const dg = R.buses.filter((b) => b.dguv).map((b) => h('p', { style: 'font-size:11px;margin:2px 0' }, !b.dguv.ok ? `${b.name}: ${t('kontrol edilemedi')} — ${b.dguv.errors.join('; ')}` :
    `${b.name}: W_LB = ${fmt(b.dguv.W_LB_kJ, 0)} kJ (kP ${fmt(b.dguv.kP, 3)}, kT ${fmt(b.dguv.kT, 1)}) → ${b.dguv.classes.map((x) => `${x.key} ${fmt(x.W_LBaeq_kJ, 0)} kJ ${b.dguv.missing?.length ? `? (${t('kontrol edilemedi')})` : x.pass ? '✓' : x.pass === false ? '✗' : `? (${t('kontrol edilemedi')})`}`).join(' · ')}${b.dguv.unverified ? t(' — doğrulanacak varsayılan') : ''}`));
  return h('div', { 'data-arc': 'root' },
    settings,
    h('div', { style: 'max-height:42vh;overflow:auto;margin-top:6px' }, ...cards),
    h('div', { class: 'row', style: 'gap:6px;margin:6px 0' }, addManual),
    h('div', { class: 'section-title' }, t('Sonuçlar (bara × mod × durum; senaryo: büyük olay enerjisi)')),
    resultTable(R),
    ...(dg.length ? [h('div', { class: 'section-title' }, t('DGUV-I 203-077 (ayrı yöntem — IEEE 1584 ile karıştırılmaz)')), ...dg] : []),
    h('div', { class: 'section-title' }, t('Bulgular ({length})', { length: R.issues.length })), ...issues);
}

// tr: t (arayüz) ya da tOut (rapor)
const NOTE_MSG = N_('IEEE 1584-2018 (3 faz AC, 208 V–15 kV). Ark süresi üst koruma cihazının en geç açma eğrisinden, tam ve azaltılmış (eşitlik 2) ark akımında ayrı okunur; iki senaryonun büyük enerjisi alınır. 2 s sınırı yalnız kullanıcı seçeneğidir (Ek B mühendislik kararı). Etikette yalnız olay enerjisi, çalışma mesafesi ve sınırlar yazılır; KKD kategorisi türetilmez (NFPA 70E 130.5(H) / 130.7(C)(15) yöntemleri karıştırılamaz). Kullanıcı eşiği (ör. 40 cal/cm²) yaygın uygulamadır, standart hükmü değildir. Katsayılar: {coef}; diğer düzenler kullanıcı doğrulaması ister. DGUV-I 203-077 değerleri doğrulanacak varsayılandır.');
const NOTE = (tr = t) => tr(NOTE_MSG, { coef: COEF.verified.VCB });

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
    f.append(h('h2', {}, t('Ark parlaması çalışması (IEEE 1584-2018)')), holder,
      h('p', { class: 'note', style: 'max-height:9vh;overflow:auto' }, NOTE()),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'csv', onclick: () => exportCsv() }, 'CSV'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', onclick: () => exportLabelsPdf() }, t('Etiket PDF')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'place', onclick: () => { persist(); resolve('place'); close(); } }, t('Etiketleri çizime yerleştir')),
        h('label', { class: 'chk', style: 'margin:0 8px' }, rep, t('Elektrik hesap raporuna ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'close', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat'))));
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
registerMenuItem({ label: t('Ark parlaması (IEEE 1584-2018) — ARKPARLAMA'), kbd: 'ARKPARLAMA', run: () => getHost().editor.run('ARKPARLAMA') });
registerExportItem({ label: t('Ark parlaması sonuçları (CSV)…'), kbd: 'ARKCSV', run: () => { exportCsv(); } });
registerExportItem({ label: t('Ark parlaması etiketleri (PDF)…'), kbd: 'ARKETIKETPDF', run: () => { exportLabelsPdf(); } });

let tabEl = null;
/** Ark hesabının okuduğu ayarlar: kendi çalışması, kısa devre, yük akışı, TCC ve OG koruma cihazları */
const watch = staleMark(() => [peekState(), normalizeSc((getHost()?.modelDoc || getHost()?.doc)?.sc2 || null), normalizeLfSettings(ext().loadflow || {}), ext().tcc?.devices ?? null, ext().mvprot?.devices ?? null], { button: t('Yenile') });
function renderTab(el) { cizTab(el); watch(el); }
function cizTab(el) {
  tabEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H;
  let R;
  try { R = computeArc().R; } catch (err) { el.replaceChildren(h('p', { class: 'bad' }, t('Ark parlaması hesaplanamadı: {message}', { message: err.message }))); return; }
  const rows = R.buses.map((b) => {
    const w = b.worst, dc = b.dc;
    const unk = !dc?.ok && b.missing?.length ? ' ?' : ''; // eksik kablo verisi: en kötü durum belirlenemez
    const E = dc?.ok ? dc.E_cal : w?.E_cal, AFB = dc?.ok ? dc.AFB_mm : w?.AFB_mm;
    return h('tr', {}, h('td', {}, b.name + (dc ? ' (DC)' : '')), h('td', { style: 'text-align:right' }, fmt(E, 2) + unk), h('td', { style: 'text-align:right', title: unk ? t('kontrol edilemedi') : '' }, fmt(AFB, 0) + unk), h('td', { style: 'text-align:right' }, dc?.ok ? fmt(b.cfg.dc.T_s * 1000, 0) : w ? fmt(w.T_ms, 0) : '—'));
  });
  el.replaceChildren(
    h('div', { class: 'section-title' }, t('Ark parlaması — IEEE 1584-2018')),
    h('p', { class: 'muted', style: 'font-size:11px;margin:2px 0 6px' }, t('Bara başına en kötü durum · E cal/cm², AFB mm, T ms')),
    h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin:0 0 6px' },
      h('button', { class: 'btn small primary', type: 'button', onclick: () => openWindow() }, t('Çalışma…')),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportCsv() }, 'CSV'),
      h('button', { class: 'btn small', type: 'button', onclick: () => exportLabelsPdf() }, t('Etiket PDF')),
      h('button', { class: 'btn small', type: 'button', onclick: () => renderTab(el) }, t('Yenile'))),
    R.buses.length
      ? h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Bara')), h('th', {}, 'E'), h('th', {}, 'AFB'), h('th', {}, 'T'))), h('tbody', {}, ...rows))
      : h('p', { class: 'muted' }, t('Bara yok — pano projesi, ağ modeli ve kısa devre gerekir.')),
    ...R.issues.filter((i) => i.severity === 'error' || i.severity === 'warning').slice(0, 8).map((i) => h('p', { style: `font-size:11px;margin:2px 0;${SEV_STYLE[i.severity]}` }, i.text)));
}
registerTab({ key: 'arc', label: t('Ark'), render: (el) => renderTab(el) });
releaseOnLoad({ key: KEY, panel: () => tabEl, clear() {}, render: renderTab });

// ---------------------------------------------------------------- elektrik hesap raporu
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.settings?.report) return;
  const st = normalizeState(JSON.parse(JSON.stringify(raw)));
  const { R } = computeArc(st);
  D.heading(tOut('Ark parlaması (IEEE 1584-2018)'), 2);
  D.kv([[tOut('Yöntem'), tOut('IEEE 1584-2018 ampirik model; tam ve azaltılmış ark akımı, her işletme modu, Ibf max/min')],
    [tOut('Ark süresi'), tOut('Üst koruma cihazının en geç açma eğrisi{v}', { v: st.settings.capT ? tOut('; {capT_s} s sınırı (Ek B mühendislik kararı, kullanıcı seçimi)', { capT_s: st.settings.capT_s }) : '' })],
    [tOut('Kullanıcı eşiği'), tOut('{thresholdCal} cal/cm² (yaygın uygulama — standart hükmü değildir)', { thresholdCal: st.settings.thresholdCal })],
    [tOut('Sorumlu'), st.settings.engineer || '—']], 8.5, 34);
  const rows = resultRows(R, { out: true });
  if (rows.length) D.table([{ t: tOut('Bara'), w: 18 }, { t: tOut('Mod'), w: 14 }, { t: tOut('Durum'), w: 8 }, { t: 'Un V', w: 8 }, { t: 'Ibf kA', w: 9 }, { t: 'Iarc kA', w: 9 }, { t: tOut('Sen.'), w: 9 }, { t: 'T ms', w: 8 }, { t: 'E cal/cm²', w: 9 }, { t: 'AFB mm', w: 8 }],
    rows.map((r) => [r[0], r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[10], r[11]]), { pt: 6.8 });
  for (const b of R.buses) if (b.dc?.ok) D.para(`${b.name} (DC): ${fmt(b.dc.E_cal, 2, getOutLang())} cal/cm², AFB ${fmt(b.dc.AFB_mm, 0, getOutLang())} mm — ${b.dc.method}. ${b.dc.noteOut ?? b.dc.note}`, 7.6);
  for (const b of R.buses) if (b.dguv && !b.dguv.ok) D.para(`${b.name} DGUV-I 203-077: ${tOut('kontrol edilemedi')} — ${b.dguv.errors.map((e) => toOut(e)).join('; ')}`, 7.6);
    else if (b.dguv) D.para(tOut('{name} DGUV-I 203-077: W_LB {W_LB_kJ} kJ, kT = {kT}; {v} (doğrulanacak varsayılan).', { name: b.name, kT: fmt(b.dguv.kT, 1, getOutLang()), W_LB_kJ: fmt(b.dguv.W_LB_kJ, 0, getOutLang()), v: b.dguv.classes.map((x) => `${x.key} ${fmt(x.W_LBaeq_kJ, 0, getOutLang())} kJ ${b.dguv.missing?.length ? tOut('kontrol edilemedi') : x.pass ? tOut('yeterli') : x.pass === false ? tOut('yetersiz') : tOut('kontrol edilemedi')}`).join(', ') }), 7.6);
  const bos = new Map(), yaz = (i, ek = '') => reportFinding(ctx, { code: i.code, severity: i.severity, message: tOut('Ark parlaması: {text}', { text: (i.textOut ?? i.text) + ek }), clause: '', fix: null });
  for (const i of R.issues) {
    if (i.severity === 'info') continue;
    D.para(`${i.code}: ${i.textOut ?? i.text}`, 7.4, { color: i.severity === 'error' ? '0.78 0.1 0.1' : '0.55 0.4 0.05', gap: 0.4 });
    if (i.severity === 'error' || (i.severity === 'warning' && ['ARC.THRESH', 'ARC.DGUV', 'ARC.IAC.T'].includes(i.code))) yaz(i); // aşılan eşik / yetersiz sınıf
    else if (i.severity === 'unchecked' || ['ARC.RANGE', 'ARC.NOTRIP', 'ARC.T2S'].includes(i.code)) bos.set(i.code, [...(bos.get(i.code) || []), i]);
  }
  for (const L of bos.values()) yaz({ ...L[0], severity: 'unchecked' }, L.length > 1 ? ` (+${L.length - 1})` : ''); // her bara × mod ayrı satır olmasın: ayrıntı bölümde
  D.para(tOut('Kabuller ve sınırlamalar: {note}', { note: NOTE(tOut) }), 7.4, { color: '0.3 0.3 0.35' });
});

// ---------------------------------------------------------------- LISP
// (vc:arc-e "ADP") → en kötü durum olay enerjisi [cal/cm²] · (vc:arc-afb "ADP") → AFB [mm]
registerLispInstaller((lisp) => {
  if (typeof lisp?.def !== 'function') return;
  const find = (name) => { const s = String(name ?? ''); return computeArc().R.buses.find((b) => b.name === s || b.id === s) || null; };
  lisp.def('VC:ARC-E', ([a]) => arcValue(find(a), 'E'));
  lisp.def('VC:ARC-AFB', ([a]) => arcValue(find(a), 'AFB'));
});

export { openWindow, exportCsv, exportLabelsPdf };
