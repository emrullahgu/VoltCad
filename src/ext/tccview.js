// TCC (ZAMANAKIM / AKIMEGRI) penceresi: zaman–akım eğrileri (log-log), sürüklenebilir ayarlar ve kilit, kaplamalar (kablo, trafo, motor,
// Ik çizgileri), seçicilik değerlendirmesi + ayar önerileri, tablo içe aktarma (seçicilik CSV, eğri CSV, sigorta kapı
// tablosu, açık JSON), SVG / PDF dışa aktarma, çizime yerleştirme, Hesap sekmesi ve elektrik hesap raporu bölümü.
// Hesap çekirdeği: src/tcc/*.js (DOM'suz, tests/tcc*.test.js). Ayrıntı: docs/features/tcc.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, extData, getHost } from '../ext-api.js';
import {
  MODELS, SETTING_LABEL, newTccDevice, tripModel, stepsOf, applySetting, toOpenJson, fromOpenJson, tccFromCatalog, tccFromLegacy, deviceLabel,
} from '../tcc/devices.js';
import { snap } from '../tcc/envelope.js';
import { K_TABLE, INS_KEYS, ikFromPanelResult } from '../tcc/overlays.js';
import { parseSelectivityTable, mergeTable, selectivityCsv, parseCurveCsv, parseGateCsv, parsePointText } from '../tcc/tables.js';
import { applySuggestion, pairText } from '../tcc/coord.js';
import { tccChartSvg, chartMapping, dragValues, tccPdf, tccEntities, colorOf } from '../tcc/chart.js';
import { DEFAULT_STUDY, normalizeStudy, exampleStudy, runStudy, newOverlay } from '../tcc/study.js';
import { drawChartPdf, PALETTE } from '../mvprot.js';
import { computeProject, mainDevice } from '../panel.js';
import { S as CAT } from './catalog.js';
import { linePath } from '../editor.js';

const KEY = 'tcc';
const W = 760, HH = 520;
let fallback = null;

/** Proje kapsamlı çalışma durumu (.vcad ve tarayıcıda saklanır) */
export function tccState() {
  const H = getHost();
  const st = H?.project?.() ? extData(KEY, DEFAULT_STUDY()) : (fallback ||= DEFAULT_STUDY());
  return normalizeStudy(st);
}
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
const isDark = () => globalThis.document?.documentElement?.dataset?.theme !== 'light';
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'tcc';
const fv = (v, d = 3) => (v == null || v === '' || !isFinite(+v) ? '' : String(+(+v).toFixed(d)));
const fA = (I) => (I == null || !isFinite(I) ? '—' : I >= 1000 ? `${String(+(I / 1000).toFixed(2)).replace('.', ',')} kA` : `${Math.round(I)} A`);
const pickFile = (accept) => new Promise((res) => { const i = getHost().h('input', { type: 'file', accept }); i.onchange = () => res(i.files[0] || null); i.click(); });
async function readText(accept = '.csv,.txt,.tsv') { const f = await pickFile(accept); return f ? { name: f.name, text: await f.text() } : null; }
const OKS = 'color:#1a7f37', BADS = 'color:var(--danger,#cf222e)', WARNS = 'color:#c98a00';
const STATUS = { ok: ['UYGUN', OKS], bad: ['UYGUN DEĞİL', BADS], unchecked: ['DOĞRULANMALI', WARNS] };
const LEVEL_STYLE = { tam: OKS, kısmi: WARNS, yok: BADS, bilinmiyor: 'opacity:.7' };

export const NOTE = 'Bantlar: düz çizgi en geç açma (toplam kesme), kesikli çizgi en erken açma (erime öncesi); dolu alan tolerans zarfıdır. '
  + 'MCB: IEC 60898-1 madde 8.6.1 noktaları; kompakt TM: IEC 60947-2 geleneksel akımları (1,05 / 1,30·Ir) ve Ii ±%20 — ısıl bölge biçimi proje kabulü; '
  + 'ETU: L t = tr·(6·Ir/I)², S sabit tsd ya da I²t, I ani, G toprak — toleranslar düzenlenebilir varsayılandır (data/tcc/tolerance-presets.json). '
  + 'Sigorta eğrileri dağıtılmaz: üretici ya da sayısallaştırılmış nokta tablosu girilir; gG için IEC 60269-1 Tablo 2 geleneksel noktaları, kapı değerleri kullanıcı tablosuyla denetlenir. '
  + 'Kablo: IEC 60364-4-43 434.5.2 t = (k·S/I)² (t ≤ 5 s, k Tablo 43A); trafo dayanımı IEC 60076-5 4.1.2–4.1.3 (2 s), ani akım ve motor yol alma noktaları proje kabulüdür. '
  + '80 ms altındaki çakışmalarda eğri karşılaştırması geçerli değildir: üretici seçicilik tablosu (CSV) esas alınır.';

// ---------------------------------------------------------------- küçük form yardımcıları
function inputs(onChange) {
  const { h } = getHost();
  const num = (obj, k, a = {}) => h('input', { type: 'number', step: 'any', value: obj[k] === '' || obj[k] == null ? '' : String(obj[k]), 'data-k': k, ...a,
    onchange: (e) => { obj[k] = e.target.value === '' ? '' : +e.target.value; onChange(true); } });
  const txt = (obj, k, a = {}) => h('input', { value: obj[k] ?? '', 'data-k': k, ...a, onchange: (e) => { obj[k] = e.target.value; onChange(true); } });
  const sel = (obj, k, opts, a = {}) => h('select', { 'data-k': k, ...a, onchange: (e) => { const v = e.target.value; obj[k] = v !== '' && !isNaN(+v) && typeof opts[0][0] === 'number' ? +v : v; onChange(true); } },
    ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(obj[k]) === String(v) }, l)));
  return { num, txt, sel };
}
const grid = (cols = '130px 1fr') => getHost().h('div', { class: 'prop-grid', style: `grid-template-columns:${cols};margin-top:4px` });
const small = (label, onclick, a = {}) => getHost().h('button', { class: 'btn small', type: 'button', onclick, ...a }, label);

/** Ayar satırı: sayı + adım sürgüsü (+ "açık" kutusu kapatılabilir ayarlarda) */
function settingRow(dev, key, onChange, { offable = false } = {}) {
  const { h } = getHost();
  const s = dev.device.settings, steps = stepsOf(dev, key), dis = dev.locked;
  const on = s[key] != null;
  const val = h('input', { type: 'number', step: 'any', value: fv(s[key]), disabled: dis || !on, 'data-set': key, style: 'width:80px;flex:0 0 auto',
    onchange: (e) => { applySetting(dev, key, e.target.value === '' ? null : +e.target.value); onChange(true); } });
  const parts = [val];
  if (steps.length > 1) {
    const idx = on ? steps.indexOf(snap(+s[key], steps)) : 0;
    parts.push(h('input', { type: 'range', min: '0', max: String(steps.length - 1), step: '1', value: String(Math.max(0, idx)), disabled: dis || !on, style: 'flex:1;min-width:60px',
      title: `Adımlar: ${steps.join(' · ')}`,
      oninput: (e) => { applySetting(dev, key, steps[+e.target.value]); val.value = fv(steps[+e.target.value]); onChange(false); },
      onchange: () => onChange(true) }));
  }
  if (offable) parts.unshift(h('input', { type: 'checkbox', checked: on, disabled: dis, title: 'açık / kapalı', style: 'flex:0 0 auto', onchange: (e) => { applySetting(dev, key, e.target.checked ? (steps[Math.floor(steps.length / 2)] ?? 1) : null); onChange(true); } }));
  return [h('label', { title: key }, SETTING_LABEL[key]), h('div', { class: 'row', style: 'gap:4px;align-items:center' }, ...parts)];
}

// ---------------------------------------------------------------- cihaz kartı
function deviceCard(st, d, i, onChange) {
  const H = getHost(), { h } = H;
  const I = inputs(onChange);
  const n = st.devices.length;
  const move = (k) => { const j = i + k; if (j < 0 || j >= n) return; [st.devices[i], st.devices[j]] = [st.devices[j], st.devices[i]]; onChange(true); };
  const del = () => { st.devices.splice(i, 1); st.extraPairs = st.extraPairs.filter((p) => p.up !== d.id && p.down !== d.id); for (const o of st.overlays) if (o.dev === d.id) o.dev = ''; onChange(true); };
  const c = colorOf(d, i);
  const head = h('div', { class: 'row', style: 'gap:4px;align-items:center' },
    h('span', { style: `flex:0 0 auto;width:10px;height:10px;border-radius:2px;background:${c.hex};cursor:pointer`, title: 'Rengi değiştir', onclick: () => { d.color = ((Number.isInteger(d.color) ? d.color : i) + 1) % PALETTE.length; onChange(true); } }),
    h('b', { style: 'flex:0 0 auto;font-size:12px' }, `${i + 1}.`),
    h('input', { value: d.name, 'data-k': 'name', style: 'flex:1;min-width:80px', onchange: (e) => { d.name = e.target.value; onChange(true); } }),
    h('label', { class: 'chk', style: 'margin:0;flex:0 0 auto', title: 'Kilitli cihazın ayarları sürüklenemez ve önerilerde değiştirilmez' },
      h('input', { type: 'checkbox', checked: d.locked, 'data-lock': d.id, onchange: (e) => { d.locked = e.target.checked; onChange(true); } }), 'kilit'),
    small('↑', () => move(-1), { title: 'Yukarı (kaynağa doğru)', disabled: i === 0, style: 'flex:0 0 auto' }),
    small('↓', () => move(1), { title: 'Aşağı (yüke doğru)', disabled: i === n - 1, style: 'flex:0 0 auto' }),
    small('JSON', () => H.saveBlob(`${clean(d.name)}.tcc.json`, JSON.stringify(toOpenJson(d), null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]), { title: 'Açık eğri biçimi (voltcad.tcc/1)', style: 'flex:0 0 auto' }),
    small('✕', del, { title: 'Sil', style: 'flex:0 0 auto' }));
  const g = grid();
  const m = d.parametric.model, dis = d.locked;
  g.append(h('label', {}, 'Model'), h('span', { class: 'muted', style: 'font-size:11.5px' }, MODELS[m].label + (d.device.catalogId ? ` · katalog: ${d.device.catalogId}` : '')));
  g.append(h('label', {}, 'In [A]'), I.num(d.device, 'In', { min: '0', disabled: dis }));
  if (m === 'MCB-60898') g.append(h('label', {}, 'Eğri'), I.sel(d.device, 'curve', [['B', 'B (3…5·In)'], ['C', 'C (5…10·In)'], ['D', 'D (10…20·In)'], ['K', 'K (tipik 8…14)'], ['Z', 'Z (tipik 2…3)']], { disabled: dis }));
  if (m === 'TM-60947') { g.append(...settingRow(d, 'Ir', onChange), ...settingRow(d, 'Ii', onChange)); }
  if (m === 'ETU-LSIG') {
    g.append(...settingRow(d, 'Ir', onChange), ...settingRow(d, 'tr', onChange), ...settingRow(d, 'Isd', onChange, { offable: true }), ...settingRow(d, 'tsd', onChange));
    g.append(h('label', {}, ''), h('label', { class: 'chk', style: 'margin:0' }, h('input', { type: 'checkbox', checked: d.device.settings.i2tS, disabled: dis, onchange: (e) => { applySetting(d, 'i2tS', e.target.checked); onChange(true); } }), SETTING_LABEL.i2tS));
    g.append(...settingRow(d, 'Ii', onChange, { offable: true }), ...settingRow(d, 'Ig', onChange, { offable: true }), ...settingRow(d, 'tg', onChange));
    g.append(h('label', {}, ''), h('label', { class: 'chk', style: 'margin:0' }, h('input', { type: 'checkbox', checked: d.device.settings.i2tG, disabled: dis, onchange: (e) => { applySetting(d, 'i2tG', e.target.checked); onChange(true); } }), SETTING_LABEL.i2tG));
  }
  if (m === 'FUSE') g.append(h('label', {}, 'Sınıf'), I.sel(d.device, 'fuseClass', [['gG', 'gG (tam aralık)'], ['aM', 'aM (yalnız kısa devre)']], { disabled: dis }));
  const body = h('div', {}, g);
  if (m === 'FUSE' || m === 'POINTS' || d.curves.min.length || d.curves.max.length) body.append(pointsEditor(d, onChange));
  const M = tripModel(d);
  const msgs = [...M.errors.map((e) => [e, BADS]), ...M.warnings.map((w) => ['⚠ ' + w, WARNS]), [`Temel: ${M.basis}`, 'opacity:.75']];
  body.append(h('div', { style: 'font-size:11px;margin-top:3px;line-height:1.45' }, ...msgs.map(([t, s]) => h('div', { style: s }, t))));
  return h('div', { class: 'tcc-dev', 'data-dev': d.id, style: `border:1px solid var(--border,#d0d7de);border-left:4px solid ${c.hex};border-radius:6px;padding:6px;margin-top:6px` }, head, body);
}

/** Nokta tablosu düzenleyicisi (min / max) + CSV içe aktarma */
function pointsEditor(d, onChange) {
  const H = getHost(), { h } = H;
  const fmtPts = (p) => p.map(([I, t]) => `${I}; ${t}`).join('\n');
  const parse = (s) => { const r = parsePointText(s); if (r.errors.length) H.toast(`${r.errors.length} satır atlandı — ${r.errors[0]}`, true); return r.pts; };
  const ta = (k, ph) => h('textarea', { rows: 3, placeholder: ph, disabled: d.locked, style: 'width:100%;font-family:monospace;font-size:11px', onchange: (e) => { d.curves[k] = parse(e.target.value); onChange(true); } }, fmtPts(d.curves[k]));
  const imp = async () => {
    const f = await readText();
    if (!f) return;
    const r = parseCurveCsv(f.text);
    if (r.errors.length && !r.min.length && !r.max.length) { H.toast(r.errors[0], true); return; }
    if (!r.min.length && r.max.length && d.curves.max.length && !d.curves.min.length) { d.curves.min = d.curves.max; }
    if (r.min.length) d.curves.min = r.min;
    if (r.max.length) d.curves.max = r.max;
    d.curves.unit = r.unit;
    d.source = { ...d.source, type: 'digitised', ref: f.name, date: new Date().toISOString().slice(0, 10) };
    H.toast(`${r.min.length + r.max.length} nokta içe aktarıldı (sayısallaştırılmış)${r.errors.length ? ` — ${r.errors.length} satır atlandı` : ''}`);
    onChange(true);
  };
  const I = inputs(onChange);
  return h('div', { style: 'margin-top:4px' },
    h('div', { class: 'row', style: 'gap:4px;align-items:center;font-size:11.5px' },
      h('span', { style: 'flex:1' }, 'Nokta tablosu (her satır: akım; süre)'),
      h('span', { style: 'flex:0 0 auto' }, 'birim'), I.sel(d.curves, 'unit', [['A', 'A'], ['xIn', '×In']], { style: 'flex:0 0 auto;width:auto', disabled: d.locked }),
      small('CSV içe aktar…', imp, { style: 'flex:0 0 auto', disabled: d.locked, title: 'I;t satırları ya da egri;I;t (egri: min/max). WebPlotDigitizer CSV desteklenir.' })),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:2px' },
      h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, 'en erken / erime öncesi (min)'), ta('min', 'boş: en geç eğriden türetilir')),
      h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, 'en geç / toplam kesme (max)'), ta('max', 'ör. 160; 7200'))),
    h('div', { class: 'muted', style: 'font-size:10.5px' }, `Kaynak: ${d.source.type}${d.source.ref ? ' — ' + d.source.ref : ''}${d.source.date ? ', ' + d.source.date : ''}`));
}

// ---------------------------------------------------------------- kaplama kartı
function overlayCard(st, o, onChange) {
  const H = getHost(), { h } = H;
  const I = inputs(onChange);
  const g = grid('140px 1fr');
  const devOpts = [['', o.type === 'trafo' ? '(en üst cihaz)' : '(en alt cihaz)'], ...st.devices.map((d) => [d.id, d.name])];
  g.append(h('label', {}, 'Kontrol edilen cihaz'), I.sel(o, 'dev', devOpts));
  if (o.type === 'cable') {
    g.append(h('label', {}, 'Kesit S [mm²]'), I.num(o, 'S', { min: '0' }), h('label', {}, 'Paralel iletken'), I.num(o, 'n', { min: '1', step: '1' }),
      h('label', {}, 'İletken'), I.sel(o, 'mat', [['Cu', 'Bakır'], ['Al', 'Alüminyum']]),
      h('label', { title: 'IEC 60364-4-43 Tablo 43A' }, 'Yalıtım (k)'), I.sel(o, 'ins', INS_KEYS.map((k) => [k, `${K_TABLE[k].label} — k ${o.mat === 'Al' ? K_TABLE[k].Al ?? '—' : K_TABLE[k].Cu}`])),
      h('label', { title: 'Aşırı yük kontrolü: I2 ≤ 1,45·Iz (IEC 60364-4-43 433.1)' }, 'Iz [A] (isteğe bağlı)'), I.num(o, 'Iz', { min: '0' }));
  } else if (o.type === 'trafo') {
    g.append(h('label', {}, 'Sr [kVA]'), I.num(o, 'Sr', { min: '0' }), h('label', {}, 'AG gerilimi U [V]'), I.num(o, 'U', { min: '0' }), h('label', {}, 'uk [%]'), I.num(o, 'uk', { min: '0' }),
      h('label', { title: 'Boş: sonsuz şebeke' }, 'S"kQ [MVA]'), I.num(o, 'SkQ', { min: '0' }),
      h('label', {}, 'Ani akım k·Ir (kabul)'), I.num(o, 'inrushK', { min: '0' }), h('label', {}, 'Ani akım süresi [s]'), I.num(o, 'inrushT', { min: '0' }),
      h('label', { title: 'IEC 60076-5 4.1.3: aksi belirtilmedikçe 2 s' }, 'Dayanım süresi [s]'), I.num(o, 'tk', { min: '0' }));
  } else {
    g.append(h('label', { title: 'Boşsa P, U, cos φ, η ile hesaplanır' }, 'In [A]'), I.num(o, 'In', { min: '0' }), h('label', {}, 'P [kW]'), I.num(o, 'P', { min: '0' }),
      h('label', {}, 'Ist/In'), I.num(o, 'kst', { min: '0' }), h('label', {}, 'Yol alma süresi [s]'), I.num(o, 'tst', { min: '0' }),
      h('label', {}, 'Tepe/Ist (kabul)'), I.num(o, 'peakK', { min: '0' }), h('label', {}, 'Tepe süresi [s]'), I.num(o, 'tPeak', { min: '0' }));
  }
  const title = { cable: 'Kablo hasar eğrisi', trafo: 'Trafo (ani akım / dayanım)', motor: 'Motor yol alma' }[o.type];
  return h('div', { class: 'tcc-ov', style: 'border:1px dashed var(--border,#d0d7de);border-radius:6px;padding:6px;margin-top:6px' },
    h('div', { class: 'row', style: 'gap:4px;align-items:center' },
      h('label', { class: 'chk', style: 'margin:0;flex:1' }, h('input', { type: 'checkbox', checked: o.on !== false, onchange: (e) => { o.on = e.target.checked; onChange(true); } }), h('b', { style: 'font-size:12px' }, title)),
      small('✕', () => { st.overlays.splice(st.overlays.indexOf(o), 1); onChange(true); }, { style: 'flex:0 0 auto' })),
    g);
}

// ---------------------------------------------------------------- katalog / pano içe alma
function catalogPicker(st, onChange) {
  const H = getHost(), { h } = H;
  const res = h('select', { style: 'width:100%', size: 5 });
  const inSel = h('select', { style: 'width:110px;flex:0 0 auto' });
  const q = h('input', { placeholder: 'Katalogda ara (ör. C16, mccb 250, gG)', style: 'flex:1' });
  let list = [];
  const fill = () => {
    try { list = CAT.store.search({ text: q.value, kind: ['MCB', 'RCBO', 'MCCB', 'ACB', 'FUSE'], limit: 60 }).map((x) => x.rec); } catch { list = []; }
    res.replaceChildren(...list.map((r, i) => h('option', { value: String(i) }, `${r.kind} · ${r.description || r.id}`)));
    if (!list.length) res.append(h('option', { disabled: true }, 'Kayıt yok — KATALOG ile kütüphaneyi yükleyin'));
    fillIn();
  };
  const fillIn = () => { const r = list[+res.value]; inSel.replaceChildren(...((r?.electrical?.In) || []).map((x) => h('option', { value: String(x) }, `${x} A`))); };
  q.oninput = fill; res.onchange = fillIn;
  fill();
  const add = () => {
    const r = list[+res.value];
    if (!r) return;
    const d = tccFromCatalog(r, +inSel.value || null);
    if (!d) { H.toast('Bu kayıttan zaman–akım modeli oluşturulamadı (açma verisi yok)', true); return; }
    st.devices.push(d); onChange(true);
  };
  return h('details', { style: 'margin-top:6px' }, h('summary', { style: 'font-size:12px;cursor:pointer' }, 'Katalogdan ekle…'),
    h('div', { class: 'row', style: 'gap:4px;margin-top:4px' }, q), res, h('div', { class: 'row', style: 'gap:4px;margin-top:4px' }, inSel, small('Ekle (sona)', add, { style: 'flex:0 0 auto' })));
}

function panelPicker(st, onChange) {
  const H = getHost(), { h } = H;
  const P = H.project?.();
  const list = P?.list || [];
  if (!list.length) return h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:4px' }, 'Pano projesi yok — Ik değerlerini elle girin.');
  const pSel = h('select', { style: 'flex:1' }, ...list.map((p) => h('option', { value: p.name, selected: p.name === st.Ik.panel }, p.name)));
  const rSel = h('select', { style: 'flex:1' });
  let res = null;
  const calc = () => { try { res = computeProject(list, P.source).get(pSel.value) || null; } catch { res = null; } rSel.replaceChildren(...(res?.rows || []).filter((r) => r.InUsed && !r.virtual).map((r, i) => h('option', { value: String(i) }, `${r.no} ${r.curve || 'B'}${r.InUsed} ${r.desc || ''}`))); };
  pSel.onchange = calc; calc();
  const takeIk = () => {
    const ik = ikFromPanelResult(res);
    if (!ik.Ikmax && !ik.Ikmin) { H.toast('Panoda kısa devre sonucu yok (Ik3 / kaynak zinciri / Ze girilmemiş)', true); return; }
    st.Ik = { max: ik.Ikmax ? Math.round(ik.Ikmax) : '', min: ik.Ikmin ? Math.round(ik.Ikmin) : '', from: 'pano', panel: pSel.value };
    onChange(true);
  };
  const takeMain = () => {
    const pn = list.find((p) => p.name === pSel.value);
    if (!pn || !res?.main) { H.toast('Ana şalter akımı hesaplanamadı', true); return; }
    const d = tccFromLegacy(mainDevice(pn, res.main));
    d.name = `${pn.name} ana şalter`;
    st.devices.push(d); onChange(true);
  };
  const takeRow = () => {
    const rows = (res?.rows || []).filter((r) => r.InUsed && !r.virtual);
    const r = rows[+rSel.value];
    if (!r) return;
    const d = newTccDevice('MCB-60898', { In: r.InUsed, curve: r.curve || 'B', name: `${pSel.value} / ${r.no} ${r.curve || 'B'}${r.InUsed}` });
    st.devices.push(d); onChange(true);
  };
  return h('div', { style: 'margin-top:4px' },
    h('div', { class: 'row', style: 'gap:4px' }, pSel, small('Ik al', takeIk, { style: 'flex:0 0 auto', title: 'Ik maks = I"k3 (IEC 60909 zinciri ya da elle), Ik min = I"k1min (faz-PE)' }), small('Ana şalteri ekle', takeMain, { style: 'flex:0 0 auto' })),
    h('div', { class: 'row', style: 'gap:4px;margin-top:3px' }, rSel, small('Devreyi ekle', takeRow, { style: 'flex:0 0 auto' })));
}

// ---------------------------------------------------------------- sonuçlar
function badge(status) { const [t, s] = STATUS[status] || STATUS.unchecked; return getHost().h('b', { style: s }, t); }

function resultsView(st, R, onChange) {
  const H = getHost(), { h } = H;
  const out = [];
  if (R.pairs.length) {
    const rows = R.pairs.map((p) => h('tr', { 'data-pair': `${p.up.id}>${p.down.id}` },
      h('td', { style: 'white-space:normal;font-weight:600' }, `${p.up.name} → ${p.down.name}${p.auto ? '' : ' (seçilmiş)'}`),
      h('td', { style: LEVEL_STYLE[p.res.level] }, h('b', {}, p.res.level.toUpperCase())),
      h('td', { class: 'n' }, fA(p.res.Is)),
      h('td', { style: 'white-space:normal;font-size:11.5px' }, p.text, ...[...p.res.notes, ...p.res.warnings].map((n) => h('div', { class: 'muted', style: 'font-size:10.5px' }, n)),
        p.res.ground ? h('div', { style: 'font-size:10.5px' }, `G: ${p.res.ground.level}${p.res.ground.Is ? `, Is ${fA(p.res.ground.Is)}` : ''}`) : null),
      h('td', {}, p.auto ? '' : small('✕', () => { st.extraPairs = st.extraPairs.filter((x) => !(x.up === p.up.id && x.down === p.down.id)); onChange(true); }))));
    out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, `Seçicilik (Ik maks ${fA(R.Ikmax)}, Ik min ${fA(R.Ikmin)})`),
      h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table tcc-pairs' }, h('thead', {}, h('tr', {}, ...['Çift (üst → alt)', 'Düzey', 'Is', 'Açıklama', ''].map((t) => h('th', {}, t)))), h('tbody', {}, ...rows))));
    const sug = [];
    for (const p of R.pairs) for (const it of p.sugg) {
      const dev = st.devices.find((d) => d.id === it.dev);
      sug.push(h('div', { class: 'row', style: 'font-size:11.5px;gap:6px;margin-top:3px;align-items:center' }, h('span', { style: 'flex:1' }, it.text),
        small('Uygula', () => { if (applySuggestion(dev, it)) onChange(true); }, { style: 'flex:0 0 auto', disabled: !dev || dev.locked, 'data-apply': it.dev })));
    }
    if (sug.length) out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, 'Ayar önerileri (kilitsiz cihazlar; adım listeleri)'), ...sug);
  } else out.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, 'Seçicilik için en az iki cihaz ekleyin (liste kaynaktan yüke sıralıdır).'));
  // özel çift
  if (st.devices.length > 2) {
    const a = h('select', {}, ...st.devices.map((d) => h('option', { value: d.id }, d.name)));
    const b = h('select', {}, ...st.devices.map((d, i) => h('option', { value: d.id, selected: i === st.devices.length - 1 }, d.name)));
    out.push(h('div', { class: 'row', style: 'gap:4px;margin-top:6px;font-size:11.5px;align-items:center' }, h('span', { style: 'flex:0 0 auto' }, 'Çift ekle: üst'), a, h('span', { style: 'flex:0 0 auto' }, 'alt'), b,
      small('Ekle', () => { if (a.value !== b.value && !st.extraPairs.some((x) => x.up === a.value && x.down === b.value)) { st.extraPairs.push({ up: a.value, down: b.value }); onChange(true); } }, { style: 'flex:0 0 auto' })));
  }
  for (const c of R.checks) {
    out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, c.name));
    for (const it of c.items) out.push(h('div', { style: 'font-size:11.5px' }, badge(it.status), ' ', it.text));
  }
  return out;
}

// ---------------------------------------------------------------- etkileşimli grafik
function chartView(st, onCommit) {
  const H = getHost(), { h } = H;
  const box = h('div', { class: 'tcc-chart', style: 'position:relative;touch-action:none;user-select:none' });
  let R = null, drag = null, raf = 0;
  const draw = (axes = null) => {
    R = runStudy(st, { suggest: false, axes });
    box.innerHTML = tccChartSvg(R.chart, { w: W, h: HH, dark: isDark(), handles: true });
    const el = box.firstElementChild;
    if (el) { el.removeAttribute('height'); el.setAttribute('width', '100%'); el.style.height = 'auto'; }
  };
  const toVal = (e) => {
    const svg = box.firstElementChild, r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) * W) / r.width, py = ((e.clientY - r.top) * HH) / r.height;
    const A = chartMapping(drag.axes, W, HH);
    return [A.invX(px), A.invY(py)];
  };
  box.addEventListener('pointerdown', (e) => {
    const g = e.target.closest?.('.tcc-h');
    if (!g) return;
    const hd = R.chart.handles.find((x) => x.devId === g.dataset.dev && x.param === g.dataset.param);
    const dev = st.devices.find((d) => d.id === g.dataset.dev);
    if (!hd || !dev || dev.locked) return;
    drag = { hd, dev, axes: { I0: R.chart.I0, I1: R.chart.I1, T0: R.chart.T0, T1: R.chart.T1 } };
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const [I, t] = toVal(e);
    const vals = dragValues(drag.hd, I, t);
    for (const [k, v] of Object.entries(vals)) {
      const steps = stepsOf(drag.dev, k);
      applySetting(drag.dev, k, e.shiftKey || !steps.length ? +(+v).toPrecision(3) : snap(v, steps));
    }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(drag ? drag.axes : null); });
  });
  const end = (e) => { if (!drag) return; drag = null; try { box.releasePointerCapture(e.pointerId); } catch { /* yok say */ } onCommit(); };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  draw();
  return box;
}

// ---------------------------------------------------------------- düzenleyici
function editorView(st) {
  const H = getHost(), { h } = H;
  const left = h('div', { class: 'tcc-left', style: 'max-height:70vh;overflow:auto;padding-right:6px' });
  const right = h('div', { class: 'tcc-right', style: 'max-height:70vh;overflow:auto' });
  const onChange = (rebuild) => { persist(); if (rebuild) build(); else refreshRight(); };
  const refreshRight = () => {
    const R = runStudy(st);
    right.replaceChildren(chartView(st, () => { persist(); build(); }), h('div', { class: 'muted', style: 'font-size:10.5px' }, 'Tutamakları (○) sürükleyin: yatay alma akımı, düşey süre; adımlara oturur (Shift: serbest). Kilitli cihazlarda tutamak yoktur.'),
      ...resultsView(st, R, onChange));
  };
  const build = () => {
    const I = inputs(onChange);
    const g = grid('150px 1fr');
    const ik = st.Ik;
    const ikIn = (k) => h('input', { type: 'number', step: 'any', min: '0', 'data-ik': k, value: ik[k] > 0 ? fv(ik[k] / 1000, 3) : '', onchange: (e) => { ik[k] = e.target.value === '' ? '' : +e.target.value * 1000; ik.from = 'elle'; onChange(true); } });
    g.append(h('label', {}, 'Başlık'), I.txt(st, 'title', { placeholder: 'grafik başlığı' }),
      h('label', {}, 'Gerilim Un [V]'), I.num(st, 'Un', { min: '0' }),
      h('label', { title: 'Alt cihaz konumundaki en büyük kısa devre akımı (I"k3)' }, 'Ik maks [kA]'), ikIn('max'),
      h('label', { title: 'En küçük arıza akımı (I"k1min, faz-PE)' }, 'Ik min [kA]'), ikIn('min'),
      h('label', { title: 'Eğriler arası ek zaman payı (bantlar toleransları zaten içerir)' }, 'Ek pay Δt [s]'), I.num(st, 'dt', { min: '0', step: '0.01' }));
    const add = (model, label) => small(label, () => { st.devices.push(newTccDevice(model)); onChange(true); }, { 'data-add': model });
    const impJson = async () => {
      const f = await readText('.json');
      if (!f) return;
      try {
        const r = fromOpenJson(JSON.parse(f.text));
        st.devices.push(...r.devices);
        H.toast(`${r.devices.length} cihaz içe aktarıldı${r.errors.length ? ` — ${r.errors.length} uyarı: ${r.errors[0]}` : ''}`, !!r.errors.length);
        onChange(true);
      } catch (err) { H.toast('JSON okunamadı: ' + err.message, true); }
    };
    const impTable = async () => {
      const f = await readText();
      if (!f) return;
      const r = parseSelectivityTable(f.text, { source: f.name, date: new Date().toISOString().slice(0, 10) });
      if (!r.rows.length) { H.toast(r.errors[0] || 'Tablo okunamadı', true); return; }
      st.table = mergeTable(st.table, r.rows);
      H.toast(`${r.rows.length} seçicilik satırı içe aktarıldı (${r.format === 'matrix' ? 'matris' : 'satır'} biçimi)${r.errors.length ? ` — ${r.errors.length} satır atlandı` : ''}`);
      onChange(true);
    };
    const impGates = async () => {
      const f = await readText();
      if (!f) return;
      const r = parseGateCsv(f.text);
      if (!r.rows.length) { H.toast(r.errors[0] || 'Kapı tablosu okunamadı', true); return; }
      st.gates = r.rows; H.toast(`${r.rows.length} kapı satırı içe aktarıldı`); onChange(true);
    };
    left.replaceChildren(g,
      h('div', { style: 'margin-top:6px;font-weight:700;font-size:12px' }, 'Pano projesinden'), panelPicker(st, onChange),
      h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, 'Cihazlar (kaynaktan yüke sıralı)'),
      ...st.devices.map((d, i) => deviceCard(st, d, i, onChange)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:6px;gap:4px' }, add('MCB-60898', '+ MCB'), add('TM-60947', '+ Kompakt TM'), add('ETU-LSIG', '+ ETU (LSIG)'), add('FUSE', '+ Sigorta'), add('POINTS', '+ Nokta tablosu'), small('JSON içe aktar…', impJson, { title: 'Açık eğri biçimi voltcad.tcc/1 (tek nesne ya da dizi)' })),
      catalogPicker(st, onChange),
      h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, 'Kaplamalar'),
      ...st.overlays.map((o) => overlayCard(st, o, onChange)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:6px;gap:4px' },
        small('+ Kablo', () => { st.overlays.push(newOverlay('cable')); onChange(true); }), small('+ Trafo', () => { st.overlays.push(newOverlay('trafo')); onChange(true); }), small('+ Motor', () => { st.overlays.push(newOverlay('motor')); onChange(true); })),
      h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, 'Tablolar (kullanıcı verisi)'),
      h('div', { style: 'font-size:11.5px' }, `Seçicilik / kaskad tablosu: ${st.table.length} satır`),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:3px' },
        small('CSV içe aktar…', impTable, { title: 'up_id;down_id;Is_kA;Icu_backup_kA;kaynak;tarih — ya da matris (satır: alt, sütun: üst; T = tam)' }),
        small('CSV dışa aktar', () => H.saveBlob('secicilik-tablosu.csv', selectivityCsv(st.table), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]), { disabled: !st.table.length }),
        small('Temizle', () => { st.table = []; onChange(true); }, { disabled: !st.table.length })),
      h('div', { style: 'font-size:11.5px;margin-top:4px' }, `Sigorta kapı tablosu (IEC 60269-2'den ekipçe sayısallaştırılan): ${st.gates.length} satır`),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:3px' },
        small('CSV içe aktar…', impGates, { title: 'In;Imin10;Imax5;Imin01;Imax01 (A)' }), small('Temizle', () => { st.gates = []; onChange(true); }, { disabled: !st.gates.length })));
    refreshRight();
  };
  build();
  const view = h('div', { class: 'tcc-editor', style: 'display:grid;grid-template-columns:minmax(340px,0.85fr) 1.15fr;gap:12px' }, left, right);
  view.refresh = build;
  return view;
}

// ---------------------------------------------------------------- dışa aktarma
function pairTable(R) {
  return {
    cols: [{ t: 'Çift (üst → alt)', w: 30 }, { t: 'Düzey', w: 9 }, { t: 'Is', w: 9, align: 'right' }, { t: 'Açıklama', w: 52 }],
    rows: R.pairs.map((p) => [`${p.up.name} → ${p.down.name}`, p.res.level, fA(p.res.Is), p.text]),
  };
}
export function exportSvg(st = tccState()) {
  const R = runStudy(st, { suggest: false });
  return getHost().saveBlob(`TCC_${clean(st.title)}.svg`, tccChartSvg(R.chart, { w: 1000, h: 680, dark: false }), 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]);
}
export async function exportPdf(st = tccState()) {
  const H = getHost();
  try {
    const R = runStudy(st, { suggest: false });
    const notes = [...R.checks.flatMap((c) => c.items.map((it) => `${c.name}: ${STATUS[it.status]?.[0] || ''} — ${it.text}`)), 'Kabuller: ' + NOTE];
    const bytes = await tccPdf(R.chart, { title: st.title || 'Zaman–akım (TCC) çalışması', table: pairTable(R), notes });
    return H.saveBlob(`TCC_${clean(st.title)}.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } catch (err) { H.toast('PDF oluşturulamadı: ' + err.message, true); return null; }
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message('Grafik model alanına yerleştirilir — Model sekmesine geçin', true); return; }
  if (!drawingOpen()) { H.app.message('Önce bir çizim açın ya da "Boş çizim" oluşturun', true); return; }
  if (!tccState().devices.length) { H.toast('Çalışmada cihaz yok', true); return; }
  H.editor.run('tccplace');
}

function openWindow() {
  const H = getHost(), { h } = H;
  const st = tccState();
  const dlg = H.$('#dlg');
  dlg.classList.add('wide');
  return H.openDlg((f, resolve, close) => {
    let view = editorView(st);
    const holder = h('div', {}, view);
    const reload = () => { view = editorView(st); holder.replaceChildren(view); };
    let armed = false;
    const ex = (e) => {
      if (st.devices.length && !armed) { armed = true; e.target.textContent = 'Onayla: mevcut çalışma silinir'; return; }
      armed = false; e.target.textContent = 'Kurgusal örnek';
      const x = exampleStudy();
      for (const k of Object.keys(x)) st[k] = x[k];
      persist(); reload();
      H.toast('Kurgusal örnek yüklendi — gerçek ürün verisi değildir');
    };
    const rep = h('input', { type: 'checkbox', checked: !!st.report, 'data-k': 'report', onchange: (e) => { st.report = e.target.checked; persist(); } });
    f.append(h('h2', {}, 'Zaman–akım eğrileri (TCC) ve seçicilik'),
      holder,
      h('p', { class: 'note', style: 'max-height:8vh;overflow:auto' }, NOTE),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'example', onclick: ex }, 'Kurgusal örnek'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'svg', onclick: () => exportSvg(st) }, 'SVG kaydet'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', onclick: () => exportPdf(st) }, 'PDF kaydet'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'json', onclick: () => H.saveBlob(`TCC_${clean(st.title)}.tcc.json`, JSON.stringify(st.devices.map(toOpenJson), null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, 'Cihazlar JSON'),
        h('button', { class: 'btn', type: 'button', 'data-act': 'place', onclick: () => { persist(); resolve('place'); close(); } }, 'Çizime yerleştir'),
        h('label', { class: 'chk', style: 'margin:0 8px' }, rep, 'Elektrik hesap raporuna ekle'),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'close', onclick: () => { persist(); resolve(null); close(); } }, 'Kapat')));
  }).then((r) => {
    dlg.classList.remove('wide');
    try { H.saveProject?.(); } catch { /* yok say */ }
    if (r === 'place') setTimeout(startPlace, 0);
    const old = H.$('#tab-calc [data-tcc="calc"]');
    if (old) old.replaceWith(renderCalc());
    return r;
  });
}

// Not: EGRI çekirdekte SPLINE'ın Türkçe kısaltmasıdır (editor.js) — burada kullanılmaz.
registerCommand(['TCC', 'TCCVIEW', 'ZAMANAKIM', 'ZAMANAKİM', 'AKIMEGRI', 'AKIMEĞRİ'], 'tccview');
registerAction('tccview', () => { openWindow(); });
registerMenuItem({ label: 'Zaman–akım eğrileri ve seçicilik (TCC)…', kbd: 'TCC', run: () => getHost().editor.run('TCC') });

// ---------------------------------------------------------------- çizime yerleştirme
registerTool('tccplace', (ed) => {
  const H = getHost();
  const t = {
    W: ed.tol(520),
    size() { return [t.W, t.W * 2 / 3]; },
    setP() { ed.setPrompt(`TCC — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik ${String(+t.W.toFixed(2)).replace('.', ',')}; yeni genişlik için sayı yazın)`); },
    onValue(s) { const v = +String(s).replace(',', '.'); if (v > 0) { t.W = v; t.setP(); return true; } return false; },
    onPoint(p) {
      const R = runStudy(tccState(), { suggest: false });
      const [Wd, Hd] = t.size();
      const ents = tccEntities(R.chart, { x: p[0], y: p[1], W: Wd, H: Hd });
      const doc = ed.doc;
      if (!doc.layers.has('E-TCC')) doc.addLayer('E-TCC', '#ffffff');
      doc.addEntities('Zaman–akım grafiği (TCC)', ents);
      H.renderLayers?.();
      ed.finishTool(`Zaman–akım grafiği E-TCC katmanına yerleştirildi (${ents.length} nesne)`);
    },
    finish() { ed.finishTool('İptal edildi'); },
    preview(ctx, r, c) { const [Wd, Hd] = t.size(); linePath(ctx, r, [c, [c[0] + Wd, c[1]], [c[0] + Wd, c[1] + Hd], [c[0], c[1] + Hd], c]); },
  };
  t.prompt = `TCC — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik ${String(+t.W.toFixed(2)).replace('.', ',')}; yeni genişlik için sayı yazın)`;
  return t;
});

// ---------------------------------------------------------------- Hesap sekmesi
function renderCalc() {
  const H = getHost(), { h } = H;
  const st = tccState();
  const box = h('div', { 'data-tcc': 'calc' });
  const rep = h('input', { type: 'checkbox', checked: !!st.report, onchange: (e) => { st.report = e.target.checked; persist(); } });
  const body = [];
  if (st.devices.length) {
    const R = runStudy(st, { suggest: false });
    const svgBox = h('div', { style: 'margin-top:6px;overflow:auto' });
    svgBox.innerHTML = tccChartSvg(R.chart, { w: W, h: HH, dark: isDark() });
    const el = svgBox.firstElementChild;
    if (el) { el.removeAttribute('height'); el.setAttribute('width', '100%'); el.style.height = 'auto'; }
    body.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, `${st.devices.length} cihaz, ${st.overlays.length} kaplama, Ik maks ${fA(R.Ikmax)}, Ik min ${fA(R.Ikmin)}`), svgBox,
      ...R.pairs.map((p) => h('div', { style: 'font-size:12px' }, h('b', { style: LEVEL_STYLE[p.res.level] }, `${p.up.name} → ${p.down.name}: `), p.text)));
  } else body.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, 'Çalışma yok — TCC penceresinde cihaz ekleyin.'));
  box.append(h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
    h('button', { class: 'btn small', type: 'button', 'data-act': 'edit', onclick: () => H.editor.run('TCC') }, 'Düzenle (TCC)…'),
    h('button', { class: 'btn small', type: 'button', onclick: () => exportSvg(st), disabled: !st.devices.length }, 'SVG'),
    h('button', { class: 'btn small', type: 'button', onclick: () => exportPdf(st), disabled: !st.devices.length }, 'PDF'),
    h('button', { class: 'btn small', type: 'button', onclick: startPlace, disabled: !st.devices.length }, 'Çizime yerleştir')),
  h('label', { class: 'chk' }, rep, 'Elektrik hesap raporuna ekle'), ...body, h('p', { class: 'note' }, NOTE));
  return box;
}
registerCalc({ key: 'tcc', label: 'Zaman–akım eğrileri ve seçicilik (TCC)', render: renderCalc });

// ---------------------------------------------------------------- elektrik hesap raporu
const OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.report || !raw.devices?.length) return;
  const st = normalizeStudy(JSON.parse(JSON.stringify(raw)));
  const R = runStudy(st, { suggest: false });
  D.heading('Zaman–akım eğrileri ve seçicilik (TCC)', 2);
  D.kv([['Ik maks / Ik min', `${fA(R.Ikmax)} / ${fA(R.Ikmin)}${st.Ik.from === 'pano' ? ` (pano ${st.Ik.panel})` : ''}`], ['Ölçüt', 't_en geç(alt) + Δt < t_en erken(üst); < 80 ms çakışmada üretici tablosu esas']], 8.5, 34);
  D.table([{ t: 'Cihaz', w: 26 }, { t: 'Model / ayarlar', w: 50 }, { t: 'Veri kaynağı', w: 24 }], st.devices.map((d) => [d.name + (d.locked ? ' (kilitli)' : ''), deviceLabel(d, { out: true }), `${d.source.type}${d.source.ref ? ': ' + d.source.ref : ''}`]), { pt: 7.2 });
  drawChartPdf(D, { ...R.chart, legend: R.chart.legend.map((l) => ({ ...l, label: l.label.replace(/🔒/g, '(kilitli)') })) }, { h: 100 });
  if (R.pairs.length) {
    D.table([{ t: 'Çift (üst → alt)', w: 28 }, { t: 'Düzey', w: 10 }, { t: 'Is', w: 10, align: 'right' }, { t: 'Açıklama', w: 52 }],
      R.pairs.map((p) => ({ cells: [`${p.up.name} → ${p.down.name}`, p.res.level, fA(p.res.Is), pairText(p.res, { out: true })], colors: [null, p.res.level === 'tam' ? OKC : p.res.level === 'yok' ? BADC : WARNC, null, null] })), { pt: 7 });
    for (const p of R.pairs) if (p.res.level === 'yok') ctx.issues?.push(`Seçicilik: ${p.up.name} → ${p.down.name} seçici değil`);
  }
  for (const c of R.checks) for (const it of c.items) {
    D.para(`${c.name}: ${STATUS[it.status]?.[0] || ''} — ${it.text}`, 8, { color: it.status === 'ok' ? OKC : it.status === 'bad' ? BADC : WARNC, gap: 0.4 });
    if (it.status === 'bad') ctx.issues?.push(`TCC: ${c.name} — ${it.text}`);
  }
  D.para('Kabuller ve sınırlamalar: ' + NOTE, 7.6, { color: '0.3 0.3 0.35' });
});

export { openWindow, renderCalc };
