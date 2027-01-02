// TCC (ZAMANAKIM / AKIMEGRI) penceresi: zaman–akım eğrileri (log-log), sürüklenebilir ayarlar ve kilit, kaplamalar (kablo, trafo, motor,
// Ik çizgileri), seçicilik değerlendirmesi + ayar önerileri, tablo içe aktarma (seçicilik CSV, eğri CSV, sigorta kapı
// tablosu, açık JSON), SVG / PDF dışa aktarma, çizime yerleştirme, Hesap sekmesi ve elektrik hesap raporu bölümü.
// Hesap çekirdeği: src/tcc/*.js (DOM'suz, tests/tcc*.test.js). Ayrıntı: docs/features/tcc.md
import { boxMax } from '../ui/numinput.js';
import { typedPoint } from '../cmdline/coord.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerCalc, registerReportSection, extData, getHost, getShortCircuit } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  MODELS, SETTING_LABEL, newId, assumedOf, newTccDevice, followName, tripModel, stepsOf, applySetting, normalizeTccDevice, toOpenJson, fromOpenJson, tccFromCatalog, tccFromLegacy, deviceLabel,
} from '../tcc/devices.js';
import { snap } from '../tcc/envelope.js';
import { K_TABLE, INS_KEYS, ikFromPanelResult } from '../tcc/overlays.js';
import { parseSelectivityTable, mergeTable, selectivityCsv, parseCurveCsv, mergeCurveCsv, parseGateCsv, parsePointText } from '../tcc/tables.js';
import { applySuggestion } from '../tcc/coord.js';
import { tccChartSvg, chartMapping, dragValues, tccPdf, tccEntities, colorOf } from '../tcc/chart.js';
import { DEFAULT_STUDY, normalizeStudy, exampleStudy, runStudy as runStudyCore, newOverlay, addDevices, idFixText } from '../tcc/study.js';
import { drawChartPdf, PALETTE } from '../mvprot.js';
import { computeProject, mainSelDevice } from '../panel.js';
import { rowSelDevice, rowDeviceText } from '../selectivity.js';
import { CLASS3, ICN3 } from '../tcc/gg.js';
import { tccMark, tagDrawing, PLACED } from '../panelmark.js';
import { S as CAT } from './catalog.js';
import { linePath } from '../editor.js';
import { splitCircuitKey } from '../netgraph.js';
import { reportUnchecked } from '../rules/calcfind.js';
import { t, tc, tn, tOut, N_, fmtNum, parseNum, getOutLang, numLocale } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { alanDenetimi, geriAl, sayi } from '../karar.js';
import { recordText } from '../catalog.js';
import { tData } from '../i18n-data.js';

const KEY = 'tcc';
const W = 760, HH = 520;
let fallback = null;

/** Proje kapsamlı çalışma durumu (.vcad ve tarayıcıda saklanır) */
export function tccState() {
  const H = getHost();
  const st = H?.project?.() ? extData(KEY, DEFAULT_STUDY()) : (fallback ||= DEFAULT_STUDY());
  return normalizeStudy(st);
}
registerExtBlank(KEY, tccState);
/** Ik değerleri panodan alındıysa panonun en büyük toprak arızası akımı (Ik1 maks, KISADEVRE hesabı); bütün kaynaklar bilinmiyorsa null */
export function panelEarth(st) {
  if (st?.Ik?.from !== 'pano') return null;
  let b = null;
  try { b = getShortCircuit()?.buses?.find((x) => x.id === `P:${st.Ik.panel}`); } catch { return null; } // kısa devre hesabının kendi hatası ayrıca bildirilir
  return b && b.Ik1max > 0 && isFinite(b.Ik1max) && !b.infinite && !b.noSource && !b.mvOnly && !b.srcMiss?.length ? b.Ik1max : null;
}
const runStudy = (st, o = {}) => runStudyCore(st, { ...o, Ikearth: panelEarth(st) });
let saveTimer = null;
const persist = () => { clearTimeout(saveTimer); saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250); };
const isDark = () => globalThis.document?.documentElement?.dataset?.theme !== 'light';
const clean = (s) => String(s || '').replace(/[\\/:*?"<>|]+/g, '_').trim() || 'tcc';
const fv = (v, d = 3) => (v == null || v === '' || !isFinite(+v) ? '' : String(+(+v).toFixed(d)));
// out: çıktı (PDF / rapor) dilinde biçimle
const fA = (I, out = false) => (I == null || I === '' || !isFinite(I) ? '—' : I >= 1000 ? `${fmtNum(I / 1000, 2, out ? { lang: getOutLang() } : {})} kA` : `${Math.round(I)} A`);
const pickFile = (accept) => new Promise((res) => { const i = getHost().h('input', { type: 'file', accept }); i.onchange = () => res(i.files[0] || null); i.click(); });
async function readText(accept = '.csv,.txt,.tsv') { const f = await pickFile(accept); return f ? { name: f.name, text: await f.text() } : null; }
const OKS = 'color:var(--ok)', BADS = 'color:var(--danger,#cf222e)', WARNS = 'color:var(--warn)';
// durum etiketleri: arayüzde t(), PDF / raporda tOut() ile gösterilir
const STATUS = { ok: [N_('UYGUN'), OKS], bad: [N_('UYGUN DEĞİL'), BADS], unchecked: [N_('DOĞRULANMALI'), WARNS] };
const statusOut = (s) => (STATUS[s] ? tOut(STATUS[s][0]) : '');
const LEVEL_STYLE = { tam: OKS, kısmi: WARNS, yok: BADS, bilinmiyor: 'opacity:.7' };
/** Seçicilik düzeyi veri anahtarı (tam / kısmi / kısmi? / yok / bilinmiyor) → görüntü metni; anahtarın kendisi çevrilmez */
const LEVEL_LABEL = { tam: N_('tam'), kısmi: N_('kısmi'), 'kısmi?': N_('kısmi?'), yok: N_('yok'), bilinmiyor: N_('bilinmiyor') };
const SOURCE_LABEL = { standard: N_('standart'), parametric: N_('parametrik'), catalog: N_('katalog'), user: N_('kullanıcı'), digitised: N_('sayısallaştırılmış') };
const levelText = (l) => (LEVEL_LABEL[l] ? t(LEVEL_LABEL[l]) : l ?? '');
const levelTextOut = (l) => (LEVEL_LABEL[l] ? tOut(LEVEL_LABEL[l]) : l ?? '');

// arayüzde `${t(NOTE)} ${t(NOTE_GG)}`, PDF / raporda `${tOut(NOTE)} ${tOut(NOTE_GG)}`
export const NOTE = N_('Bantlar: düz çizgi en geç açma (toplam kesme), kesikli çizgi en erken açma (erime öncesi); dolu alan tolerans zarfıdır. MCB: IEC 60898-1 madde 8.6.1 noktaları; kompakt TM: IEC 60947-2 geleneksel akımları (1,05 / 1,30·Ir) ve Ii ±%20 — ısıl bölge biçimi proje kabulü; ETU: L t = tr·(6·Ir/I)², S sabit tsd ya da I²t, I ani, G toprak — toleranslar düzenlenebilir varsayılandır. Sigorta eğrileri dağıtılmaz: üretici ya da sayısallaştırılmış nokta tablosu girilir; gG için IEC 60269-1 Tablo 2 geleneksel noktaları, sınır noktaları kullanıcı tablosuyla denetlenir. Kablo: IEC 60364-4-43 434.5.2 t = (k·S/I)² (t ≤ 5 s, k Tablo 43A); trafo dayanımı IEC 60076-5 4.1.2–4.1.3 (2 s), ani akım ve motor yol alma noktaları proje kabulüdür. 80 ms altındaki çakışmalarda eğri karşılaştırması geçerli değildir: üretici seçicilik tablosu (CSV) esas alınır.');
const NOTE_GG = N_('Eğrisi girilmemiş gG sigorta IEC 60269 sınır değerleriyle değerlendirilir.');

// ---------------------------------------------------------------- küçük form yardımcıları
function inputs(onChange) {
  const { h } = getHost();
  const num = (obj, k, a = {}) => h('input', { type: 'number', step: 'any', max: boxMax(k), value: obj[k] === '' || obj[k] == null ? '' : String(obj[k]), 'data-k': k, ...a,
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
  // girilmemiş ayar: kutu boştur, kabul silik yazılır — aynı değer de yazılıp onaylanabilsin (değişmeyen kutu "change" olayı vermez)
  const as = assumedOf(dev, key), asText = as && `${as[0] === as[1] ? '' : `${fmtNum(as[0])}…`}${fmtNum(as[1])} ${t('(kabul)')}`;
  const val = h('input', { type: 'number', step: 'any', value: as ? '' : fv(s[key]), ...(as ? { placeholder: asText, title: key !== 'Ii' ? asText : t('Ii ayarı girilmedi: {kabul}. Şalterin gerçek ayarını yazın; kabul edilen değerle aynı da olabilir', { kabul: asText }) } : {}), disabled: dis || !on, 'data-set': key, style: 'width:80px;flex:0 0 auto',
    onchange: (e) => { if (!(as && e.target.value === '')) applySetting(dev, key, e.target.value === '' ? null : +e.target.value); onChange(true); } });
  const parts = [val];
  if (steps.length > 1) {
    const idx = on ? steps.indexOf(snap(+s[key], steps)) : 0;
    parts.push(h('input', { type: 'range', min: '0', max: String(steps.length - 1), step: '1', value: String(Math.max(0, idx)), disabled: dis || !on, style: 'flex:1;min-width:60px',
      title: t('Adımlar: {steps}', { steps: steps.join(' · ') }),
      oninput: (e) => { applySetting(dev, key, steps[+e.target.value]); val.value = fv(steps[+e.target.value]); onChange(false); },
      onchange: () => onChange(true) }));
  }
  if (offable) parts.unshift(h('input', { type: 'checkbox', checked: on, disabled: dis, title: t('açık / kapalı'), style: 'flex:0 0 auto', onchange: (e) => { applySetting(dev, key, e.target.checked ? (steps[Math.floor(steps.length / 2)] ?? 1) : null); onChange(true); } }));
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
    h('span', { style: `flex:0 0 auto;width:10px;height:10px;border-radius:2px;background:${c.hex};cursor:pointer`, title: t('Rengi değiştir'), onclick: () => { d.color = ((Number.isInteger(d.color) ? d.color : i) + 1) % PALETTE.length; onChange(true); } }),
    h('b', { style: 'flex:0 0 auto;font-size:12px' }, `${i + 1}.`),
    h('input', { value: d.name, 'data-k': 'name', style: 'flex:1;min-width:80px', onchange: (e) => { d.name = e.target.value; onChange(true); } }),
    h('label', { class: 'chk', style: 'margin:0;flex:0 0 auto', title: t('Kilitli cihazın ayarları sürüklenemez ve önerilerde değiştirilmez') },
      h('input', { type: 'checkbox', checked: d.locked, 'data-lock': d.id, onchange: (e) => { d.locked = e.target.checked; onChange(true); } }), t('kilitli')),
    small('↑', () => move(-1), { title: t('Yukarı (kaynağa doğru)'), disabled: i === 0, style: 'flex:0 0 auto' }),
    small('↓', () => move(1), { title: t('Aşağı (yüke doğru)'), disabled: i === n - 1, style: 'flex:0 0 auto' }),
    small('JSON', () => H.saveBlob(`${clean(d.name)}.tcc.json`, JSON.stringify(toOpenJson(d), null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]), { title: t('Açık eğri biçimi (voltcad.tcc/1)'), style: 'flex:0 0 auto' }),
    small('✕', del, { title: t('Sil'), style: 'flex:0 0 auto' }));
  const g = grid();
  const m = d.parametric.model, dis = d.locked;
  g.append(h('label', {}, t('Model')), h('span', { class: 'muted', style: 'font-size:11.5px' }, MODELS[m].label + (d.device.catalogId ? t(' · katalog: {id}', { id: d.device.catalogId }) : '')));
  g.append(h('label', {}, 'In [A]'), I.num(d.device, 'In', { min: '0', disabled: dis }));
  if (m === 'MCB-60898') g.append(h('label', {}, tc('açma', 'Eğri')), I.sel(d.device, 'curve', [['B', 'B (3…5·In)'], ['C', 'C (5…10·In)'], ['D', 'D (10…20·In)'], ['K', t('K (tipik 8…14,4)')], ['Z', t('Z (tipik 2…3,6)')]], { disabled: dis }));
  if (m === 'TM-60947') { g.append(...settingRow(d, 'Ir', onChange), ...settingRow(d, 'Ii', onChange)); }
  if (m === 'ETU-LSIG') {
    g.append(...settingRow(d, 'Ir', onChange), ...settingRow(d, 'tr', onChange), ...settingRow(d, 'Isd', onChange, { offable: true }), ...settingRow(d, 'tsd', onChange));
    g.append(h('label', {}, ''), h('label', { class: 'chk', style: 'margin:0' }, h('input', { type: 'checkbox', checked: d.device.settings.i2tS, disabled: dis, onchange: (e) => { applySetting(d, 'i2tS', e.target.checked); onChange(true); } }), SETTING_LABEL.i2tS));
    g.append(...settingRow(d, 'Ii', onChange, { offable: true }), ...settingRow(d, 'Ig', onChange, { offable: true }), ...settingRow(d, 'tg', onChange));
    g.append(h('label', {}, ''), h('label', { class: 'chk', style: 'margin:0' }, h('input', { type: 'checkbox', checked: d.device.settings.i2tG, disabled: dis, onchange: (e) => { applySetting(d, 'i2tG', e.target.checked); onChange(true); } }), SETTING_LABEL.i2tG));
  }
  if (m === 'FUSE') g.append(h('label', {}, t('Sınıf')), I.sel(d.device, 'fuseClass', [['gG', t('gG (tam aralık)')], ['aM', t('aM (yalnız kısa devre)')]], { disabled: dis }), h('label', { title: t('Eğri girilmemişse standart sınır değerleri kullanılır; 16 A altı ve NH I²t sınırları yalnız NH gövde içindir') }, t('Gövde')), I.sel(d.device, 'fuseSys', [['', t('belirtilmedi')], ['NH', 'NH (IEC 60269-2)'], ['D', 'D / D0 (IEC 60269-3)']], { disabled: dis }));
  if (m === 'MCB-60898' && d.device.In <= 63 && CLASS3[d.device.curve]) g.append(h('label', { title: t('Şalterin üzerindeki kare içinde 3 işareti: EN 60898-1 Ek ZA sınırı, üstteki sigortayla I²t karşılaştırmasında kullanılır') }, t('Enerji sınıfı 3, Icn [A]')), I.sel(d.device, 'icn3', [[0, t('belirtilmedi')], ...ICN3.map((x) => [x, String(x)])], { disabled: dis }));
  const body = h('div', {}, g);
  if (m === 'FUSE' || m === 'POINTS' || d.curves.min.length || d.curves.max.length) body.append(pointsEditor(d, onChange));
  body.append(energyEditor(d, onChange));
  const M = tripModel(d);
  const msgs = [...M.errors.map((e) => [e, M.std ? WARNS : BADS]), ...M.warnings.map((w) => ['⚠ ' + w, WARNS]), [t('Temel: {basis}', { basis: M.basis }), 'opacity:.75']];
  body.append(h('div', { style: 'font-size:11px;margin-top:3px;line-height:1.45' }, ...msgs.map(([tt, s]) => h('div', { style: s }, tt))));
  return h('div', { class: 'tcc-dev', 'data-dev': d.id, style: `border:1px solid var(--border,#d0d7de);border-left:4px solid ${c.hex};border-radius:6px;padding:6px;margin-top:6px` }, head, body);
}

/** Üreticinin geçirilen enerji / tepe akımı verisi: seçiciliğin kısa devre bölgesi (src/tcc/gg.js) */
function energyEditor(d, onChange) {
  const H = getHost(), { h } = H, I = inputs(onChange), L = d.letThrough, fuse = d.parametric.model === 'FUSE';
  const ta = (k) => h('textarea', { rows: 2, 'data-lt': k, placeholder: '6000; 25000', disabled: d.locked, style: 'width:100%;font-family:monospace;font-size:11px',
    onchange: (e) => { const r = parsePointText(e.target.value); if (r.errors.length) H.toast(tn('{n} satır atlandı — {v}', r.errors.length, { v: r.errors[0] }), true); L[k] = r.pts; onChange(true); } }, L[k].map((p) => p.join('; ')).join('\n'));
  const cell = (label, k) => h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, label), ta(k));
  return h('details', { open: L.i2t.length + L.i2tPre.length + L.ipeak.length > 0, style: 'margin-top:4px' }, h('summary', { style: 'font-size:11.5px;cursor:pointer' }, t('Geçirilen I²t ve tepe akımı (üretici verisi)')),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:2px' },
      cell(t('en çok geçirilen I²t — Ik [A]; I²t [A²s]'), 'i2t'),
      ...(fuse ? [cell(t('en az erime öncesi I²t — Ik [A]; I²t [A²s]'), 'i2tPre'), cell(t('geçirilen tepe akımı — Ik [A]; tepe [A]'), 'ipeak')] : []),
      h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, t('I²t değerinin gerilimi [V]')), I.num(L, 'U', { min: '0', disabled: d.locked }))));
}

/** Nokta tablosu düzenleyicisi (min / max) + CSV içe aktarma */
function pointsEditor(d, onChange) {
  const H = getHost(), { h } = H;
  const fmtPts = (p) => p.map(([I, tt]) => `${I}; ${tt}`).join('\n');
  const parse = (s) => { const r = parsePointText(s); if (r.errors.length) H.toast(tn('{n} satır atlandı — {v}', r.errors.length, { v: r.errors[0] }), true); return r.pts; };
  const ta = (k, ph) => h('textarea', { rows: 3, placeholder: ph, disabled: d.locked, style: 'width:100%;font-family:monospace;font-size:11px', onchange: (e) => { d.curves[k] = parse(e.target.value); onChange(true); } }, fmtPts(d.curves[k]));
  const imp = async () => {
    const f = await readText();
    if (!f) return;
    const r = parseCurveCsv(f.text);
    if (r.errors.length && !r.min.length && !r.max.length) { H.toast(r.errors[0], true); return; }
    const m = mergeCurveCsv(d.curves, r, d.device.In);
    if (m.error) { H.toast(m.error, true); return; }
    Object.assign(d.curves, m.curves);
    d.source = { ...d.source, type: 'digitised', ref: f.name, date: new Date().toISOString().slice(0, 10) };
    H.toast(tn('{n} nokta içe aktarıldı (sayısallaştırılmış){v}', r.min.length + r.max.length, { v: r.errors.length ? tn(' — {n} satır atlandı', r.errors.length) : '' }));
    onChange(true);
  };
  const I = inputs(onChange);
  return h('div', { style: 'margin-top:4px' },
    h('div', { class: 'row', style: 'gap:4px;align-items:center;font-size:11.5px' },
      h('span', { style: 'flex:1' }, t('Nokta tablosu (her satır: akım; süre)')),
      h('span', { style: 'flex:0 0 auto' }, tc('ölçü birimi', 'birim')), I.sel(d.curves, 'unit', [['A', 'A'], ['xIn', '×In']], { style: 'flex:0 0 auto;width:auto', disabled: d.locked }),
      small(t('CSV içe aktar…'), imp, { style: 'flex:0 0 auto', disabled: d.locked, title: t('I;t satırları ya da egri;I;t (egri: min/max). WebPlotDigitizer CSV desteklenir.') })),
    h('div', { style: 'display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:2px' },
      h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, t('en erken / erime öncesi (min)')), ta('min', t('boş: en geç eğriden türetilir'))),
      h('div', {}, h('div', { class: 'muted', style: 'font-size:10.5px' }, t('en geç / toplam kesme (max)')), ta('max', t('ör. 160; 7200')))),
    h('div', { class: 'muted', style: 'font-size:10.5px' }, t('Kaynak: {src}', { src: `${SOURCE_LABEL[d.source.type] ? t(SOURCE_LABEL[d.source.type]) : d.source.type}${d.source.ref ? ' — ' + tData(d.source.ref) : ''}${d.source.date ? ', ' + d.source.date : ''}` })));
}

// ---------------------------------------------------------------- kaplama kartı
function overlayCard(st, o, onChange) {
  const H = getHost(), { h } = H;
  const I = inputs(onChange);
  const g = grid('140px 1fr');
  const devOpts = [['', o.type === 'trafo' ? t('(en üst cihaz)') : t('(en alt cihaz)')], ...st.devices.map((d) => [d.id, d.name])];
  g.append(h('label', {}, t('Kontrol edilen cihaz')), I.sel(o, 'dev', devOpts));
  if (o.type === 'cable') {
    g.append(h('label', {}, t('Kesit S [mm²]')), I.num(o, 'S', { min: '0' }), h('label', {}, t('Paralel iletken')), I.num(o, 'n', { min: '1', step: '1' }),
      h('label', {}, t('İletken')), I.sel(o, 'mat', [['Cu', t('Bakır')], ['Al', t('Alüminyum')]]),
      h('label', { title: t('IEC 60364-4-43 Tablo 43A') }, t('Yalıtım (k)')), I.sel(o, 'ins', INS_KEYS.map((k) => [k, `${K_TABLE[k].label} — k ${o.mat === 'Al' ? K_TABLE[k].Al ?? '—' : K_TABLE[k].Cu}`])),
      h('label', { title: t('Aşırı yük kontrolü: I2 ≤ 1,45·Iz (IEC 60364-4-43 433.1)') }, t('Iz [A] (isteğe bağlı)')), I.num(o, 'Iz', { min: '0' }));
  } else if (o.type === 'trafo') {
    g.append(h('label', {}, 'Sr [kVA]'), I.num(o, 'Sr', { min: '0' }), h('label', {}, t('AG gerilimi U [V]')), I.num(o, 'U', { min: '0' }), h('label', {}, 'uk [%]'), I.num(o, 'uk', { min: '0' }),
      h('label', { title: t('Boş: sonsuz şebeke') }, 'S"kQ [MVA]'), I.num(o, 'SkQ', { min: '0' }),
      h('label', {}, t('Ani akım k·Ir (kabul)')), I.num(o, 'inrushK', { min: '0' }), h('label', {}, t('Ani akım süresi [s]')), I.num(o, 'inrushT', { min: '0' }),
      h('label', { title: t('IEC 60076-5 4.1.3: aksi belirtilmedikçe 2 s') }, t('Dayanım süresi [s]')), I.num(o, 'tk', { min: '0' }));
  } else {
    g.append(h('label', { title: t('Boşsa P, U, cos φ, η ile hesaplanır') }, 'In [A]'), I.num(o, 'In', { min: '0' }), h('label', {}, 'P [kW]'), I.num(o, 'P', { min: '0' }),
      h('label', {}, 'Ist/In'), I.num(o, 'kst', { min: '0' }), h('label', {}, t('Yol alma süresi [s]')), I.num(o, 'tst', { min: '0' }),
      h('label', {}, t('Tepe/Ist (kabul)')), I.num(o, 'peakK', { min: '0' }), h('label', {}, t('Tepe süresi [s]')), I.num(o, 'tPeak', { min: '0' }));
  }
  const title = { cable: t('Kablo hasar eğrisi'), trafo: t('Trafo (ani akım / dayanım)'), motor: t('Motor yol alma') }[o.type];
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
  const q = h('input', { placeholder: t('Katalogda ara (ör. C16, mccb 250, gG)'), style: 'flex:1' });
  let list = [];
  const fill = () => {
    try { list = CAT.store.search({ text: q.value, kind: ['MCB', 'RCBO', 'MCCB', 'ACB', 'FUSE'], limit: 60 }).map((x) => x.rec); } catch { list = []; }
    res.replaceChildren(...list.map((r, i) => h('option', { value: String(i) }, `${r.kind} · ${recordText(r) || r.id}`)));
    if (!list.length) res.append(h('option', { disabled: true }, t('Kayıt yok — KATALOG ile kütüphaneyi yükleyin')));
    fillIn();
  };
  const fillIn = () => { const r = list[+res.value]; inSel.replaceChildren(...((r?.electrical?.In) || []).map((x) => h('option', { value: String(x) }, `${x} A`))); };
  q.oninput = fill; res.onchange = fillIn;
  fill();
  const add = () => {
    const r = list[+res.value];
    if (!r) return;
    const d = tccFromCatalog(r, +inSel.value || null);
    if (!d) { H.toast(t('Bu kayıttan zaman–akım modeli oluşturulamadı (açma verisi yok)'), true); return; }
    addDevices(st, [d]); onChange(true);
  };
  return h('details', { style: 'margin-top:6px' }, h('summary', { style: 'font-size:12px;cursor:pointer' }, t('Katalogdan ekle…')),
    h('div', { class: 'row', style: 'gap:4px;margin-top:4px' }, q), res, h('div', { class: 'row', style: 'gap:4px;margin-top:4px' }, inSel, small(t('Ekle (sona)'), add, { style: 'flex:0 0 auto' })));
}

/** "Ik al" ile kopyalanan akımlar panoda sonradan değiştiyse (kesit, boy, ikinci trafo…) uyarı metni; güncelse '' (T: t ya da tOut) */
export function ikDriftText(st, T = t) {
  if (st?.Ik?.from !== 'pano') return '';
  const P = getHost()?.project?.(), panel = st.Ik.panel, out = T === tOut;
  let res = null;
  try { res = computeProject(P?.list || [], P?.source || null).get(panel) || null; } catch { return ''; } // pano hesabının kendi hatası ayrıca bildirilir
  const ik = ikFromPanelResult(res), far = (a, b) => Math.abs((+a || 0) - (+b || 0)) > Math.max(1, 0.01 * (+b || 0));
  if (!far(st.Ik.max, ik.Ikmax) && !far(st.Ik.min, ik.Ikmin)) return '';
  return T(N_('Ik değerleri eski: {panel} panosunda şimdi Ik maks {max}, Ik min {min}. TCC penceresinde "Ik al" ile yenileyin; seçicilik ve kablo sonuçları eski akımla bulundu'), { panel, max: fA(ik.Ikmax, out), min: fA(ik.Ikmin, out) });
}
const driftDiv = (h, st) => { const w = ikDriftText(st); return w ? h('div', { 'data-ik': 'eski', style: 'color:var(--warn);font-size:12px;margin-top:6px' }, '⚠ ' + w) : ''; };

/** Panodan alınan cihazın kaynağı şimdi ne: {dev, name} | null (pano ya da devre yok, akımı hesaplanamıyor). map: computeProject sonucu */
function panelDevice(ref, list, map) {
  const key = String(ref).slice(2);
  if (ref.startsWith('M:')) {
    const pn = list.find((p) => p.name === key), res = pn && map.get(key);
    return res?.main ? { dev: tccFromLegacy(mainSelDevice(pn, res.main)), name: tOut('{name} ana şalter', { name: key }) } : null;
  }
  const c = splitCircuitKey(key, new Set(list.map((p) => p.name))), r = c && map.get(c.pano)?.rows?.find((x) => !x.virtual && x.InUsed && rowKey(x) === c.devre);
  return r ? { dev: tccFromLegacy(rowSelDevice(r)), name: `${c.pano} / ${rowKey(r)} ${rowDeviceText(r)}` } : null;
}
const tripKey = (d) => JSON.stringify([d.parametric, d.device.In, d.parametric.model === 'MCB-60898' ? d.device.curve : '', d.parametric.model === 'FUSE' ? d.device.fuseClass : '', d.device.settings, d.curves, d.device.fuseSys || '', +d.device.icn3 || 0, d.letThrough]);
/**
 * Panodan kopyalanıp burada (ya da sonradan panoda) değiştirilen cihazlar: kopya panoya yazılmaz, fark sessiz kalmaz.
 * @returns {{dev: object, now: {dev: object, name: string}|null, text: string}[]} T: t ya da tOut
 */
export function panelDrift(st, T = t) {
  const L = (st?.devices || []).filter((d) => d.panelRef || d.panelLost), P = getHost()?.project?.(), out = T === tOut;
  if (!L.length) return [];
  let map = null;
  try { map = computeProject(P?.list || [], P?.source || null); } catch { return []; } // pano hesabının kendi hatası ayrıca bildirilir
  return L.flatMap((dev) => {
    const now = dev.panelRef ? panelDevice(dev.panelRef, P?.list || [], map) : null;
    if (!now?.dev) return [{ dev, now: null, text: T(N_('{name}: panodan alınmıştı, panodaki karşılığı şimdi bulunamıyor'), { name: dev.name }) }];
    if (tripKey(normalizeTccDevice(now.dev)) === tripKey(normalizeTccDevice(dev))) return [];
    return [{ dev, now, text: T(N_('{name}: panodaki ayardan farklı — burada {tcc}, panoda {pano}. PANO ve BOYUTLANDIR panodaki ayarı kullanır; buradaki değer doğruysa PANO penceresinde de girin'), { name: dev.name, tcc: deviceLabel(dev, { out }), pano: deviceLabel(now.dev, { out }) }) }];
  });
}
/** Panodaki değeri yeniden alır; kimlik, renk ve kilit korunur, elle verilmiş ad değişmez */
export function takePanelDevice(st, id) {
  const q = panelDrift(st).find((x) => x.dev.id === id), i = st.devices.findIndex((d) => d.id === id);
  if (!q?.now || i < 0) return false;
  const old = st.devices[i], auto = old.panelRef.startsWith('M:') || old.name.startsWith(q.now.name.slice(0, q.now.name.lastIndexOf(' / ') + 3));
  st.devices[i] = { ...normalizeTccDevice(q.now.dev), id: old.id, name: auto && old.panelRef.startsWith('C:') ? q.now.name : old.name, color: old.color, locked: old.locked, panelRef: old.panelRef };
  return true;
}
const panelDriftRow = (h, st, q, onChange) => h('div', { 'data-pano-fark': q.dev.id, style: `${WARNS};font-size:11.5px;margin-top:3px` }, '⚠ ' + q.text + ' ',
  q.now && onChange ? small(t('Panodaki değeri al'), () => { if (takePanelDevice(st, q.dev.id)) onChange(true); }, { disabled: q.dev.locked, 'data-pano-al': q.dev.id }) : '');

function panelPicker(st, onChange) {
  const H = getHost(), { h } = H;
  const P = H.project?.();
  const list = P?.list || [];
  if (!list.length) return h('div', { class: 'muted', style: 'font-size:11.5px;margin-top:4px' }, t('Pano projesi yok — Ik değerlerini elle girin.'));
  const pSel = h('select', { style: 'flex:1' }, ...list.map((p) => h('option', { value: p.name, selected: p.name === st.Ik.panel }, p.name)));
  const rSel = h('select', { style: 'flex:1' });
  let res = null;
  const calc = () => { try { res = computeProject(list, P.source).get(pSel.value) || null; } catch { res = null; } rSel.replaceChildren(...(res?.rows || []).filter((r) => r.InUsed && !r.virtual).map((r, i) => h('option', { value: String(i) }, `${rowKey(r)} ${rowDeviceText(r)} ${r.desc || ''}`))); };
  pSel.onchange = calc; calc();
  const takeIk = () => {
    const ik = ikFromPanelResult(res);
    if (!ik.Ikmax && !ik.Ikmin) { H.toast(t('Panoda kısa devre sonucu yok (Ik3 / kaynak zinciri / Ze girilmemiş)'), true); return; }
    st.Ik = { max: ik.Ikmax ? Math.round(ik.Ikmax) : '', min: ik.Ikmin ? Math.round(ik.Ikmin) : '', earth: st.Ik.panel === pSel.value ? st.Ik.earth ?? '' : '', from: 'pano', panel: pSel.value }; // elle girilen toprak arızası akımı başka panoya geçmez
    onChange(true);
  };
  const takeMain = () => {
    const pn = list.find((p) => p.name === pSel.value);
    if (!pn || !res?.main) { H.toast(t('Ana şalter akımı hesaplanamadı'), true); return; }
    const d = tccFromLegacy(mainSelDevice(pn, res.main));
    d.name = tOut('{name} ana şalter', { name: pn.name });
    d.panelRef = `M:${pn.name}`;
    addDevices(st, [d]); onChange(true);
  };
  const takeRow = () => {
    const rows = (res?.rows || []).filter((r) => r.InUsed && !r.virtual);
    const r = rows[+rSel.value];
    if (!r) return;
    const d = tccFromLegacy(rowSelDevice(r));
    d.id = newId(); // satırın kendi TCC kaydı iki kez eklenebilir
    d.name = `${pSel.value} / ${rowKey(r)} ${rowDeviceText(r)}`;
    d.panelRef = `C:${pSel.value}/${rowKey(r)}`;
    addDevices(st, [d]); onChange(true);
  };
  return h('div', { style: 'margin-top:4px' },
    h('div', { class: 'row', style: 'gap:4px' }, pSel, small(t('Ik al'), takeIk, { style: 'flex:0 0 auto', title: t('Ik maks = I"k3 (IEC 60909 zinciri ya da elle), Ik min = I"k1min (faz-PE)') }), small(t('Ana şalteri ekle'), takeMain, { style: 'flex:0 0 auto' })),
    h('div', { class: 'row', style: 'gap:4px;margin-top:3px' }, rSel, small(t('Devreyi ekle'), takeRow, { style: 'flex:0 0 auto' })));
}

// ---------------------------------------------------------------- sonuçlar
function badge(status) { const [tt, s] = STATUS[status] || STATUS.unchecked; return getHost().h('b', { style: s }, t(tt)); }

function resultsView(st, R, onChange) {
  const H = getHost(), { h } = H;
  const fark = panelDrift(st), farkli = new Set(fark.map((q) => q.dev.id));
  const kimlik = idFixText(st);
  const out = [kimlik ? h('div', { 'data-kimlik': 'yeni', style: `${WARNS};font-size:12px;margin-top:6px` }, '⚠ ' + kimlik + ' ', small(t('Tamam'), () => { delete st.idFix; onChange(true); })) : '', driftDiv(h, st), ...fark.map((q) => panelDriftRow(h, st, q, onChange))];
  if (R.pairs.length) {
    const rows = R.pairs.map((p) => h('tr', { 'data-pair': `${p.up.id}>${p.down.id}` },
      h('td', { style: 'white-space:normal;font-weight:600' }, `${p.up.name} → ${p.down.name}${p.auto ? '' : t(' (seçilmiş)')}`),
      h('td', { style: LEVEL_STYLE[p.level] }, h('b', {}, levelText(p.level).toLocaleUpperCase(numLocale())), farkli.has(p.up.id) || farkli.has(p.down.id) ? h('div', { 'data-fark': 'pano', style: `${WARNS};font-size:10.5px;white-space:normal` }, t('panodaki ayardan farklı')) : null),
      h('td', { class: 'n' }, fA(p.Is)),
      h('td', { style: 'white-space:normal;font-size:11.5px' }, p.text, ...[...p.res.notes, ...p.res.warnings].map((n) => h('div', { class: 'muted', style: 'font-size:10.5px' }, n))),
      h('td', {}, p.auto ? '' : small('✕', () => { st.extraPairs = st.extraPairs.filter((x) => !(x.up === p.up.id && x.down === p.down.id)); onChange(true); }))));
    out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('Seçicilik (Ik maks {Ikmax}, Ik min {Ikmin})', { Ikmax: fA(R.Ikmax), Ikmin: fA(R.Ikmin) })),
      h('div', { style: 'overflow:auto' }, h('table', { class: 'count-table tcc-pairs' }, h('thead', {}, h('tr', {}, ...[t('Çift (üst → alt)'), t('Düzey'), 'Is', t('Açıklama'), ''].map((tt) => h('th', {}, tt)))), h('tbody', {}, ...rows))));
    const sug = [];
    for (const p of R.pairs) for (const it of p.sugg) {
      const dev = st.devices.find((d) => d.id === it.dev);
      sug.push(h('div', { class: 'row', style: 'font-size:11.5px;gap:6px;margin-top:3px;align-items:center' }, h('span', { style: 'flex:1' }, it.text),
        small(t('Uygula'), () => { if (applySuggestion(dev, it)) onChange(true); }, { style: 'flex:0 0 auto', disabled: !dev || dev.locked, 'data-apply': it.dev })));
    }
    if (sug.length) out.push(h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('Ayar önerileri (kilitsiz cihazlar; adım listeleri)')), ...sug);
  } else out.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, t('Seçicilik için en az iki cihaz ekleyin (liste kaynaktan yüke sıralıdır).')));
  // özel çift
  if (st.devices.length > 2) {
    const a = h('select', {}, ...st.devices.map((d) => h('option', { value: d.id }, d.name)));
    const b = h('select', {}, ...st.devices.map((d, i) => h('option', { value: d.id, selected: i === st.devices.length - 1 }, d.name)));
    out.push(h('div', { class: 'row', style: 'gap:4px;margin-top:6px;font-size:11.5px;align-items:center' }, h('span', { style: 'flex:0 0 auto' }, t('Çift ekle: üst')), a, h('span', { style: 'flex:0 0 auto' }, tc('koruma', 'alt')), b,
      small(t('Ekle'), () => { if (a.value !== b.value && !st.extraPairs.some((x) => x.up === a.value && x.down === b.value)) { st.extraPairs.push({ up: a.value, down: b.value }); onChange(true); } }, { style: 'flex:0 0 auto' })));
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
    const [I, tt] = toVal(e);
    const vals = dragValues(drag.hd, I, tt);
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
  const onChange = (rebuild) => { if (rebuild) st.devices.forEach(followName); persist(); if (rebuild) build(); else refreshRight(); };
  const refreshRight = () => {
    const R = runStudy(st);
    right.replaceChildren(chartView(st, () => { persist(); build(); }), h('div', { class: 'muted', style: 'font-size:10.5px' }, t('Tutamakları (○) sürükleyin: yatay alma akımı, düşey süre; adımlara oturur (Shift: serbest). Kilitli cihazlarda tutamak yoktur.')),
      ...resultsView(st, R, onChange));
  };
  const build = () => {
    const I = inputs(onChange);
    const g = grid('150px 1fr');
    const ik = st.Ik, proje = panelEarth(st);
    // boş / eksi Δt sıfır sayılıp seçiciliği kolaylaştırmaz
    const sinirli = (k, ust, acik = false) => h('input', { type: 'number', step: 'any', min: '0', 'data-k': k, value: String(st[k] ?? ''), onchange: (e) => { if (alanDenetimi([[e.target.value, k, 0, ust, { acik }]]).length) { geriAl(e.target, st[k], H.toast, k); return; } st[k] = +e.target.value; onChange(true); } });
    const ikIn = (k) => h('input', { type: 'number', step: 'any', min: '0', 'data-ik': k, value: ik[k] > 0 ? fv(ik[k] / 1000, 3) : '', ...(k === 'earth' && proje > 0 ? { placeholder: t('{v} (panodan)', { v: fmtNum(proje / 1000, 3) }) } : {}), onchange: (e) => { if (alanDenetimi([[e.target.value, k, 0, 1000, { acik: true, bos: true }]]).length) { geriAl(e.target, ik[k] > 0 ? ik[k] / 1000 : '', H.toast, `Ik ${k}`); return; } ik[k] = e.target.value === '' ? '' : sayi(e.target.value) * 1000; if (k !== 'earth') ik.from = 'elle'; onChange(true); } });
    g.append(h('label', {}, t('Başlık')), I.txt(st, 'title', { placeholder: t('grafik başlığı') }),
      h('label', {}, t('Gerilim Un [V]')), sinirli('Un', 1e6, true),
      h('label', { title: t('Alt cihaz konumundaki en büyük kısa devre akımı (I"k3)') }, t('Ik maks [kA]')), ikIn('max'),
      h('label', { title: t('En küçük arıza akımı (I"k1min, faz-PE)') }, t('Ik min [kA]')), ikIn('min'),
      h('label', { title: t('En büyük toprak arızası akımı: ETU\'ların toprak arızası (G) seçiciliği bu akıma kadar karşılaştırılır. Boşsa Ik değerleri panodan alındığında KISADEVRE sonucu kullanılır') }, t('Ik1 maks, toprak [kA]')), ikIn('earth'),
      h('label', { title: t('Eğriler arası ek zaman payı (bantlar toleransları zaten içerir)') }, t('Ek pay Δt [s]')), sinirli('dt', 60));
    const add = (model, label) => small(label, () => { st.devices.push(newTccDevice(model)); onChange(true); }, { 'data-add': model });
    const impJson = async () => {
      const f = await readText('.json');
      if (!f) return;
      try {
        const r = fromOpenJson(JSON.parse(f.text));
        addDevices(st, r.devices);
        H.toast(tn('{n} cihaz içe aktarıldı{v}', r.devices.length, { v: r.errors.length ? tn(' — {n} uyarı: {v}', r.errors.length, { v: r.errors[0] }) : '' }), !!r.errors.length);
        onChange(true);
      } catch (err) { H.toast(t('JSON okunamadı: {msg}', { msg: err.message }), true); }
    };
    const impTable = async () => {
      const f = await readText();
      if (!f) return;
      const r = parseSelectivityTable(f.text, { source: f.name, date: new Date().toISOString().slice(0, 10) });
      if (!r.rows.length) { H.toast(r.errors[0] || t('Tablo okunamadı'), true); return; }
      st.table = mergeTable(st.table, r.rows);
      H.toast(tn('{n} seçicilik satırı içe aktarıldı ({v} biçimi){v1}', r.rows.length, { v: r.format === 'matrix' ? t('matris') : t('satır'), v1: r.errors.length ? tn(' — {n} satır atlandı', r.errors.length) : '' }));
      onChange(true);
    };
    const impGates = async () => {
      const f = await readText();
      if (!f) return;
      const r = parseGateCsv(f.text);
      if (!r.rows.length) { H.toast(r.errors[0] || t('Sınır noktası tablosu okunamadı'), true); return; }
      st.gates = r.rows; H.toast(tn('{n} sınır noktası satırı içe aktarıldı', r.rows.length)); onChange(true);
    };
    left.replaceChildren(g,
      h('div', { style: 'margin-top:6px;font-weight:700;font-size:12px' }, t('Pano projesinden')), panelPicker(st, onChange),
      h('div', { style: 'margin-top:8px;font-weight:700;font-size:12px' }, t('Cihazlar (kaynaktan yüke sıralı)')),
      ...st.devices.map((d, i) => deviceCard(st, d, i, onChange)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:6px;gap:4px' }, add('MCB-60898', '+ MCB'), add('TM-60947', t('+ Kompakt TM')), add('ETU-LSIG', '+ ETU (LSIG)'), add('FUSE', t('+ Sigorta')), add('POINTS', t('+ Nokta tablosu')), small(t('JSON içe aktar…'), impJson, { title: t('Açık eğri biçimi voltcad.tcc/1 (tek nesne ya da dizi)') })),
      catalogPicker(st, onChange),
      h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t('Ek eğriler')),
      ...st.overlays.map((o) => overlayCard(st, o, onChange)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:6px;gap:4px' },
        small(t('+ Kablo'), () => { st.overlays.push(newOverlay('cable')); onChange(true); }), small(t('+ Trafo'), () => { st.overlays.push(newOverlay('trafo')); onChange(true); }), small('+ Motor', () => { st.overlays.push(newOverlay('motor')); onChange(true); })),
      h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, t('Tablolar (kullanıcı verisi)')),
      h('div', { style: 'font-size:11.5px' }, tn('Seçicilik / kaskad tablosu: {n} satır', st.table.length)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:3px' },
        small(t('CSV içe aktar…'), impTable, { title: t('up_id;down_id;Is_kA;Icu_backup_kA;kaynak;tarih — ya da matris (satır: alt, sütun: üst; T = tam)') }),
        small(t('CSV dışa aktar'), () => H.saveBlob('secicilik-tablosu.csv', selectivityCsv(st.table), 'text/csv', [{ name: 'CSV', extensions: ['csv'] }]), { disabled: !st.table.length }),
        small(t('Temizle'), () => { st.table = []; onChange(true); }, { disabled: !st.table.length })),
      h('div', { style: 'font-size:11.5px;margin-top:4px' }, tn('Sigorta sınır noktası tablosu (IEC 60269-2\'den sayısallaştırdığınız): {n} satır', st.gates.length)),
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:3px' },
        small(t('CSV içe aktar…'), impGates, { title: 'In;Imin10;Imax5;Imin01;Imax01 (A)' }), small(t('Temizle'), () => { st.gates = []; onChange(true); }, { disabled: !st.gates.length })));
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
    cols: [{ t: tOut('Çift (üst → alt)'), w: 30 }, { t: tOut('Düzey'), w: 9 }, { t: 'Is', w: 9, align: 'right' }, { t: tOut('Açıklama'), w: 52 }],
    rows: R.pairs.map((p) => [`${p.up.name} → ${p.down.name}`, levelTextOut(p.level), fA(p.Is, true), p.textOut]),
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
    const eski = ikDriftText(st, tOut), ik = `${tOut('Ik maks / Ik min')}: ${fA(R.Ikmax, true)} / ${fA(R.Ikmin, true)}${st.Ik.from === 'pano' ? tOut(' (pano {panel})', { panel: st.Ik.panel }) : ''}`;
    const kimlik = idFixText(st, tOut), notes = [ik, ...(R.Ikearth ? [`${tOut('Ik1 maks, toprak [kA]')}: ${fA(R.Ikearth, true)}`] : []), ...(kimlik ? [kimlik] : []), ...(eski ? [eski] : []), ...panelDrift(st, tOut).map((q) => q.text), ...R.checks.flatMap((c) => c.items.map((it) => `${c.name}: ${statusOut(it.status)} — ${it.text}`)), tOut('Kabuller: {text}', { text: `${tOut(NOTE)} ${tOut(NOTE_GG)}` })];
    const bytes = await tccPdf(R.chart, { title: st.title || tOut('Zaman–akım (TCC) çalışması'), table: pairTable(R), notes });
    return H.saveBlob(`TCC_${clean(st.title)}.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } catch (err) { H.toast(t('PDF oluşturulamadı: {msg}', { msg: err.message }), true); return null; }
}
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
function startPlace() {
  const H = getHost();
  if (H.app.inLayout) { H.app.message(t('Grafik model alanına yerleştirilir — Model sekmesine geçin'), true); return; }
  if (!drawingOpen()) { H.app.message(t('Önce bir çizim açın ya da "Boş çizim" oluşturun'), true); return; }
  if (!tccState().devices.length) { H.toast(t('Çalışmada cihaz yok'), true); return; }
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
      if (st.devices.length && !armed) { armed = true; e.target.textContent = t('Onayla: mevcut çalışma silinir'); return; }
      armed = false; e.target.textContent = t('Kurgusal örnek');
      const x = exampleStudy();
      for (const k of Object.keys(x)) st[k] = x[k];
      delete st.idFix;
      persist(); reload();
      H.toast(t('Kurgusal örnek yüklendi — gerçek ürün verisi değildir'));
    };
    const rep = h('input', { type: 'checkbox', checked: !!st.report, 'data-k': 'report', onchange: (e) => { st.report = e.target.checked; persist(); } });
    f.append(h('h2', {}, t('Zaman–akım eğrileri (TCC) ve seçicilik')),
      holder,
      h('p', { class: 'note', style: 'max-height:8vh;overflow:auto' }, `${t(NOTE)} ${t(NOTE_GG)}`),
      h('div', { class: 'actions', style: 'flex-wrap:wrap' },
        h('button', { class: 'btn', type: 'button', 'data-act': 'example', onclick: ex }, t('Kurgusal örnek')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'svg', onclick: () => exportSvg(st) }, t('SVG kaydet')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'pdf', onclick: () => exportPdf(st) }, t('PDF kaydet')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'json', onclick: () => H.saveBlob(`TCC_${clean(st.title)}.tcc.json`, JSON.stringify(st.devices.map(toOpenJson), null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('Cihazlar JSON')),
        h('button', { class: 'btn', type: 'button', 'data-act': 'place', onclick: () => { persist(); resolve('place'); close(); } }, t('Çizime yerleştir')),
        h('label', { class: 'chk', style: 'margin:0 8px' }, rep, t('Elektrik hesap raporuna ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', 'data-act': 'close', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat'))));
  }).then((r) => {
    dlg.classList.remove('wide');
    try { H.saveProject?.(); } catch { /* yok say */ }
    if (r === 'place') setTimeout(startPlace, 0);
    const old = H.$('#tab-calc [data-tcc="calc"]');
    if (old) old.replaceWith(renderCalc());
    return r;
  });
}

// yerleştirilen grafiğin güncel işareti ve yeniden çizimi (src/panelmark.js); h = grafik genişliği, ilk yazısı W/90 boyunda (KORUMA ile aynı çizici)
const placedStudy = (ctx) => { const raw = ctx.project?.ext?.[KEY]; if (!raw?.devices?.length) return null; const st = normalizeStudy(structuredClone(raw)); return { st, chart: runStudy(st, { suggest: false }).chart }; };
PLACED.tcc = {
  k: 1 / 90,
  now: (ctx) => { const q = placedStudy(ctx); return q ? tccMark(q.chart, q.st) : null; },
  draw: (ctx, _, at, Wd) => { const q = placedStudy(ctx); if (!ctx.doc.layers.has('E-TCC')) ctx.doc.addLayer('E-TCC', '#ffffff'); return tagDrawing(tccEntities(q.chart, { x: at[0], y: at[1], W: Wd, H: Wd * 2 / 3 }), at, Wd, tccMark(q.chart, q.st)); },
  drift: (ctx) => { const st = ctx.project?.ext?.[KEY]; return st?.devices?.length ? ikDriftText(st) : ''; }, // grafik çalışmayla aynı, çalışmanın akımı panodan eski
};

// Not: EGRI çekirdekte SPLINE'ın Türkçe kısaltmasıdır (editor.js) — burada kullanılmaz.
registerCommand(['TCC', 'TCCVIEW', 'ZAMANAKIM', 'ZAMANAKİM', 'AKIMEGRI', 'AKIMEĞRİ'], 'tccview');
registerAction('tccview', () => { openWindow(); });
registerMenuItem({ label: t('Zaman–akım eğrileri ve seçicilik (TCC)…'), kbd: 'TCC', run: () => getHost().editor.run('TCC') });

// ---------------------------------------------------------------- çizime yerleştirme
registerTool('tccplace', (ed) => {
  const H = getHost();
  const tt = {
    W: ed.tol(520),
    size() { return [tt.W, tt.W * 2 / 3]; },
    setP() { ed.setPrompt(t('TCC — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik {v}; yeni genişlik için sayı yazın)', { v: fmtNum(tt.W, 2) })); },
    onValue(s) { const v = typedPoint(s) ? NaN : parseNum(s); if (v > 0) { tt.W = v; tt.setP(); return true; } return false; },
    onPoint(p) {
      const st = tccState(), R = runStudy(st, { suggest: false });
      const [Wd, Hd] = tt.size();
      const ents = tagDrawing(tccEntities(R.chart, { x: p[0], y: p[1], W: Wd, H: Hd }), p, Wd, tccMark(R.chart, st));
      const doc = ed.doc;
      if (!doc.layers.has('E-TCC')) doc.addLayer('E-TCC', '#ffffff');
      doc.addEntities(t('Zaman–akım grafiği (TCC)'), ents);
      H.renderLayers?.();
      ed.finishTool(tn('Zaman–akım grafiği E-TCC katmanına yerleştirildi ({n} nesne)', ents.length));
    },
    finish() { ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { const [Wd, Hd] = tt.size(); linePath(ctx, r, [c, [c[0] + Wd, c[1]], [c[0] + Wd, c[1] + Hd], [c[0], c[1] + Hd], c]); },
  };
  tt.prompt = t('TCC — Zaman–akım grafiğinin sol alt köşesini seçin (genişlik {v}; yeni genişlik için sayı yazın)', { v: fmtNum(tt.W, 2) });
  return tt;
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
    body.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, t('{n} cihaz, {overlays} kaplama, Ik maks {Ikmax}, Ik min {Ikmin}', { n: st.devices.length, overlays: st.overlays.length, Ikmax: fA(R.Ikmax), Ikmin: fA(R.Ikmin) })), idFixText(st) ? h('div', { style: `${WARNS};font-size:12px` }, '⚠ ' + idFixText(st)) : '', driftDiv(h, st), ...panelDrift(st).map((q) => panelDriftRow(h, st, q, null)), svgBox,
      ...R.pairs.map((p) => h('div', { style: 'font-size:12px' }, h('b', { style: LEVEL_STYLE[p.level] }, `${p.up.name} → ${p.down.name}: `), p.text)));
  } else body.push(h('div', { class: 'muted', style: 'font-size:12px;margin-top:6px' }, t('Çalışma yok — TCC penceresinde cihaz ekleyin.')));
  box.append(h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px' },
    h('button', { class: 'btn small', type: 'button', 'data-act': 'edit', onclick: () => H.editor.run('TCC') }, t('Düzenle (TCC)…')),
    h('button', { class: 'btn small', type: 'button', onclick: () => exportSvg(st), disabled: !st.devices.length }, 'SVG'),
    h('button', { class: 'btn small', type: 'button', onclick: () => exportPdf(st), disabled: !st.devices.length }, 'PDF'),
    h('button', { class: 'btn small', type: 'button', onclick: startPlace, disabled: !st.devices.length }, t('Çizime yerleştir'))),
  h('label', { class: 'chk' }, rep, t('Elektrik hesap raporuna ekle')), ...body, h('p', { class: 'note' }, `${t(NOTE)} ${t(NOTE_GG)}`));
  return box;
}
registerCalc({ key: 'tcc', label: t('Zaman–akım eğrileri ve seçicilik (TCC)'), render: renderCalc });

// ---------------------------------------------------------------- elektrik hesap raporu
const OKC = '0.05 0.5 0.2', BADC = '0.78 0.1 0.1', WARNC = '0.55 0.4 0.05';
registerReportSection((D, ctx = {}) => {
  const raw = getHost()?.project?.()?.ext?.[KEY];
  if (!raw?.report || !raw.devices?.length) return;
  const st = normalizeStudy(JSON.parse(JSON.stringify(raw)));
  const R = runStudy(st, { suggest: false });
  D.heading(tOut('Zaman–akım eğrileri ve seçicilik (TCC)'), 2);
  D.kv([[tOut('Ik maks / Ik min'), `${fA(R.Ikmax, true)} / ${fA(R.Ikmin, true)}${st.Ik.from === 'pano' ? tOut(' (pano {panel})', { panel: st.Ik.panel }) : ''}`], [tOut('Ölçüt'), tOut('t_en geç(alt) + Δt < t_en erken(üst); < 80 ms çakışmada üretici tablosu esas')]], 8.5, 34);
  const kimlik = idFixText(st, tOut);
  if (kimlik) { D.para(kimlik, 8, { color: WARNC }); reportUnchecked(ctx, `TCC: ${kimlik}`); }
  const eski = ikDriftText(st, tOut);
  if (eski) { D.para(eski, 8, { color: WARNC }); reportUnchecked(ctx, `TCC: ${eski}`); }
  for (const q of panelDrift(st, tOut)) { D.para(q.text, 8, { color: WARNC }); reportUnchecked(ctx, `TCC: ${q.text}`); }
  D.table([{ t: tOut('Cihaz'), w: 26 }, { t: tOut('Model / ayarlar'), w: 50 }, { t: tOut('Veri kaynağı'), w: 24 }], st.devices.map((d) => [d.name + (d.locked ? tOut(' (kilitli)') : ''), deviceLabel(d, { out: true }), `${d.source.type}${d.source.ref ? ': ' + d.source.ref : ''}`]), { pt: 7.2 });
  drawChartPdf(D, { ...R.chart, legend: R.chart.legend.map((l) => ({ ...l, label: l.label.replace(/🔒/g, tOut('(kilitli)')) })) }, { h: 100 });
  if (R.pairs.length) {
    D.table([{ t: tOut('Çift (üst → alt)'), w: 28 }, { t: tOut('Düzey'), w: 10 }, { t: 'Is', w: 10, align: 'right' }, { t: tOut('Açıklama'), w: 52 }],
      R.pairs.map((p) => ({ cells: [`${p.up.name} → ${p.down.name}`, levelTextOut(p.level), fA(p.Is, true), p.textOut], colors: [null, p.level === 'tam' ? OKC : p.level === 'yok' ? BADC : WARNC, null, null] })), { pt: 7 });
    for (const p of R.pairs) if (p.res.rangeBad || p.level === 'bilinmiyor' || p.res.noMax) reportUnchecked(ctx, `TCC: ${p.up.name} → ${p.down.name}: ${p.textOut}`); else if (p.level === 'yok') ctx.issues?.push(tOut('Seçicilik: {name} → {name2} seçici değil', { name: p.up.name, name2: p.down.name }));
  }
  for (const c of R.checks) for (const it of c.items) {
    D.para(`${c.name}: ${statusOut(it.status)} — ${it.text}`, 8, { color: it.status === 'ok' ? OKC : it.status === 'bad' ? BADC : WARNC, gap: 0.4 });
    if (it.status === 'bad') ctx.issues?.push(`TCC: ${c.name} — ${it.text}`); else if (it.status !== 'ok') reportUnchecked(ctx, `TCC: ${c.name} — ${it.text}`);
  }
  D.para(tOut('Kabuller ve sınırlamalar: {text}', { text: `${tOut(NOTE)} ${tOut(NOTE_GG)}` }), 7.6, { color: '0.3 0.3 0.35' });
});

export { openWindow, renderCalc };
