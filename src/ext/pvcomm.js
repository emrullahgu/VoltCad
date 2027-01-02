// FV topraklama / eşpotansiyel denetimi + IEC 62446-1 Kategori 1 devreye alma formları (Dalga 3, pvcomm).
// Saf mantık: src/pv/earthing.js (topraklama, src/earthing/method.js UTp yöntemi), src/pv/commissioning.js (test listesi, beklenen
// Voc / Isc, yalıtım sınırları) · kural paketi src/rules/pvcomm.js · şablonlar forms/pv/*.vform · Belge: docs/features/pvcomm.md
//   GESTOPRAK, FVTOPRAK, PVEARTH                çerçeve koruyucu topraklama, YKS eşpotansiyeli, bağlama kesiti, işlevsel topraklama,
//                                               KAK, TT (RA·IΔn), OG bağlantı UE / UTp (TOPRAKYONTEM) — STRING tasarımı başına
//   GESTEST, FVTEST, GESDEVREYEALMA, PVCOMM    devreye alma ölçüm tablosu (string başına beklenen / ölçülen Voc, Isc, kutup, R+ / R−),
//                                               Kategori 1 test listesi, boş / dolu form PDF ve XLSX
// GESDC penceresinden (src/ext/pvelec.js) iki düğmeyle de açılır.
// Kalıcılık: pano projesinin eklenti verisi extData('pvcomm') = {v, items: {[STRING tasarım kimliği]: {earth?, comm?}}}
// (.vcad "panels" / tarayıcı deposu). Bulgular "pvcomm" kural paketiyle (FV.TOPRAK.*, FV.TEST*) BULGULAR / MESAJLAR'a gider.
// Rapor kaynakları (registerReportSource): fv_kunye, fv_test_listesi, fv_string_olcum, fv_topraklama — RAPORLAR'da da kullanılabilir.
import {
  registerCommand, registerAction, registerMenuItem, registerReportSource, extData, extOpen, getHost,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { pvStore } from './pvstrings.js';
import { currentPvDesign } from './pvelec.js';
import { reportContext, state as reportsState } from './reports.js';
import {
  analyzePvEarthing, normalizeEarth, earthWorst, MODULE_CLASSES, INVERTER_TYPES, FE_DEVICES, RCD_TYPES, TRI, BOND_MIN, EARTH_VERSION,
} from '../pv/earthing.js';
import {
  commissioningModel, normalizeComm, reportSources, META_FIELDS, POLARITY, ITEM_RESULTS, COMM_VERSION, COMM_REF, fmtTR, USYS_BASIS,
} from '../pv/commissioning.js';
import { analyzePvElec, normalizeElec, acSystem } from '../pv/elecdesign.js';
import { EARTHING } from '../pv/dcprotect.js';
import { t as tUi, tc } from '../i18n.js'; // takma ad: yerel t değişkenleriyle çakışmasın
import { registerPvCommPack, PV_COMM_PACK } from '../rules/pvcomm.js';
import { parseVform, composeBook, bookPdf, buildReport, reportsXlsx } from '../reports.js';
import { fieldEnv } from '../fields.js';
import { t, tOut, tn } from '../i18n.js';

export const KEY = 'pvcomm';
let fallback = null;
let curId = null;

registerPvCommPack();
export { PV_COMM_PACK };

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const f = fmtTR;

/** Proje kapsamlı durum: {v, items: {[tasarım]: {earth?, comm?}}} */
export function commStore() {
  const H = getHost();
  const init = () => ({ v: Math.max(COMM_VERSION, EARTH_VERSION), items: {} });
  const s = H?.project?.() ? extData(KEY, init()) : (fallback ||= init());
  if (!s.items || typeof s.items !== 'object') s.items = {};
  return s;
}
registerExtBlank(KEY, commStore);
let saveTimer = null;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } }, 250);
  import('./rules.js').then((m) => m.schedule?.()).catch(() => false);
}

/** STRING tasarımları */
export const pvDesigns = () => pvStore().designs || [];
/** Seçili tasarım: bu pencerede seçilen, yoksa GESDC / STRING seçimi */
export function currentDesign() {
  const ds = pvDesigns();
  return ds.find((d) => d.id === curId) || currentPvDesign() || null;
}
export function selectDesign(id) { curId = id; return currentDesign(); }

/** Tasarımın topraklama ayarı (yoksa varsayılanla oluşturulur ve saklanır) */
export function earthCfg(designId) {
  const s = commStore();
  const it = (s.items[designId] ||= {});
  if (!it.earth || typeof it.earth !== 'object') { it.earth = normalizeEarth({}); persist(); }
  return it.earth;
}
/** Tasarımın devreye alma ölçüm verisi (yoksa oluşturulur ve saklanır) */
export function commCfg(designId) {
  const s = commStore();
  const it = (s.items[designId] ||= {});
  if (!it.comm || typeof it.comm !== 'object') { it.comm = normalizeComm({}); persist(); }
  for (const k of ['rows', 'items', 'meta']) if (!it.comm[k] || typeof it.comm[k] !== 'object') it.comm[k] = {};
  if (!it.comm.cond || typeof it.comm.cond !== 'object') it.comm.cond = normalizeComm({}).cond;
  return it.comm;
}

const project = () => getHost()?.project?.() || null;
/** Tasarımın GESDC ayarı (salt okunur; yoksa null) */
export function elecCfgOf(designId, P = project()) {
  return P?.ext?.pvelec?.items?.[designId] || null;
}

/** Topraklama analizi (ayar yoksa varsayılanla; saklanmaz) */
export function earthResult(design, cfg = null) {
  if (!design) return null;
  const P = project();
  const c = cfg || commStore().items[design.id]?.earth || {};
  try { return analyzePvEarthing(clone(design), clone(elecCfgOf(design.id, P) || {}), clone(c), { project: P }); }
  catch (err) { return { ok: false, error: String(err?.message || err), checks: [], notes: [] }; }
}

/**
 * Rapor / form verisi: {model, earth, design, blank}. earth yalnız topraklama ayarı varsa (GESTOPRAK) hesaplanır.
 * @param {object} design · @param {{blank?: boolean, comm?: object, earth?: object}} o
 */
export function commData(design = currentDesign(), o = {}) {
  if (!design) return null;
  const P = project();
  const it = commStore().items[design.id] || {};
  const ec = elecCfgOf(design.id, P);
  let elec = null;
  try { elec = analyzePvElec(clone(design), normalizeElec(clone(ec || {})), { project: P }); } catch { elec = null; }
  const earthIn = o.earth || it.earth || null;
  let earth = null;
  if (earthIn) { try { earth = analyzePvEarthing(clone(design), clone(ec || {}), clone(earthIn), { project: P }); } catch { earth = null; } }
  const model = commissioningModel({ design: clone(design), comm: clone(o.comm || it.comm || {}), earth, elec, project: P });
  return { model, earth, design, blank: !!o.blank };
}

// ---------------- şablonlar (Vite: forms/pv/*.vform metin olarak; Node testlerinde setForms) ----------------
let FORM_RAW = {};
try { FORM_RAW = import.meta.glob('../../forms/pv/*.vform', { query: '?raw', import: 'default', eager: true }); } catch { FORM_RAW = {}; }
/** FV devreye alma şablonları (sıra: künye, test listesi, string ölçümleri, topraklama) */
export const FORMS = new Map();
const FORM_ORDER = ['fv-kunye', 'fv-test-listesi', 'fv-string-olcum', 'fv-topraklama'];

export const SOURCES = reportSources(() => commData(currentDesign()));
for (const [k, spec] of Object.entries(SOURCES)) registerReportSource(k, spec);

export function setForms(map) {
  FORMS.clear();
  const list = [];
  for (const [p, text] of Object.entries(map || {})) {
    const r = parseVform(text, { sources: SOURCES });
    if (!r.form || r.errors.length) { console.warn(`FV devreye alma şablonu ${p}: ${r.errors.join('; ')}`); continue; }
    list.push(r.form);
  }
  list.sort((a, b) => (FORM_ORDER.indexOf(a.id) + 1 || 99) - (FORM_ORDER.indexOf(b.id) + 1 || 99));
  for (const fm of list) FORMS.set(fm.id, fm);
}
setForms(FORM_RAW);

function bookCtx(H, data) {
  let ctx;
  try { ctx = reportContext(H); } catch { ctx = null; }
  if (!ctx) ctx = { doc: H?.doc || null, data: {}, project: { list: [] }, revisions: [], now: new Date() };
  ctx.pvcomm = data;
  return ctx;
}
const formList = (forms) => {
  const list = forms || [...FORMS.values()];
  if (!list.length) throw new Error(t('FV devreye alma şablonu yok'));
  return list;
};

/** Form kitabı ve PDF baytları. blank: boş form (ölçüm sütunları boş, beklenen değerler yazılı) */
export async function makeCommBook(H = getHost(), { design = currentDesign(), blank = false, forms = null, data = null } = {}) {
  const list = formList(forms);
  const d = data || commData(design, { blank });
  if (!d) throw new Error(t('FV dizi tasarımı yok — önce STRING'));
  if (d.model?.errors?.length) throw new Error(d.model.errors.join('; '));
  const ctx = bookCtx(H, d);
  const book = composeBook(list, ctx, { sources: SOURCES });
  let base = null;
  try { base = fieldEnv.base?.() || null; } catch { base = null; }
  const bytes = await bookPdf(book, { base, title: tOut('FV devreye alma formları — {v}{v2}', { v: design?.name || design?.id || '', v2: blank ? tOut(' (boş)') : '' }) });
  return { bytes, book, data: d };
}
/** Formların XLSX baytları (şablon başına bir sayfa) */
export function makeCommXlsx(H = getHost(), { design = currentDesign(), blank = false, forms = null, data = null } = {}) {
  const list = formList(forms);
  const d = data || commData(design, { blank });
  if (!d) throw new Error(t('FV dizi tasarımı yok — önce STRING'));
  if (d.model?.errors?.length) throw new Error(d.model.errors.join('; '));
  const ctx = bookCtx(H, d);
  const reps = list.map((fm) => buildReport(fm, ctx, { sources: SOURCES }));
  return { bytes: reportsXlsx(reps, { title: tOut('FV devreye alma — {v}', { v: design?.name || design?.id || '' }) }), reps, data: d };
}
/** Şablonları rapor yöneticisine (proje şablonu) ekler → eklenen sayı */
export function installForms() {
  const st = reportsState();
  let n = 0;
  for (const fm of FORMS.values()) { st.forms[fm.id] = clone(fm); n++; }
  try { getHost()?.saveProject?.(); } catch { /* yok say */ }
  return n;
}

const safeName = (s) => String(s || 'fv').replace(/[^\wçğıöşüÇĞİÖŞÜ-]+/g, '_');
async function savePdf(H, design, blank) {
  const { bytes } = await makeCommBook(H, { design, blank });
  if (await H.saveBlob(`${safeName(design.name || design.id)}_devreye_alma${blank ? '_bos' : ''}.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
  H.toast?.(t('FV devreye alma formları ({v}) PDF oluşturuldu', { v: blank ? t('boş') : t('dolu') }));
}
async function saveXlsx(H, design, blank) {
  const { bytes } = makeCommXlsx(H, { design, blank });
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (await H.saveBlob(`${safeName(design.name || design.id)}_devreye_alma${blank ? '_bos' : ''}.xlsx`, new Blob([bytes], { type: mime }), mime, [{ name: 'Excel', extensions: ['xlsx'] }]) === null) return;
  H.toast?.(t('FV devreye alma formları ({v}) XLSX oluşturuldu', { v: blank ? t('boş') : t('dolu') }));
}

// ---------------- görünüm ortakları ----------------
const SEV_STYLE = { ok: 'color:var(--ok)', info: 'color:var(--muted)', unchecked: 'color:var(--unchecked)', warning: 'color:var(--warn)', error: 'color:var(--danger)' };
const SEV_MARK = { ok: '✓', info: 'ℹ', unchecked: '?', warning: '⚠', error: '✗' };
const NOTE_EARTH = t('Ön tasarım denetimi: IEC 60364-4-41, IEC 60364-7-712, IEC 62548-1 ve IEC 62305-3 karar akışı yeniden türetilmiştir; madde numaraları ve en küçük bağlama kesitleri lisanslı metinden doğrulanmalıdır. OG bağlantıda UTp proje topraklama yönteminden (TOPRAKYONTEM) alınır.');
const NOTE_COMM = t('Test listesi ve ölçütler kendi sözlerimizle özetlenmiştir; uygulanacak yöntem {COMM_REF}. Yalıtım direnci sınırları ve sapma toleransı proje girdisidir; dağıtılan değerler doğrulanmamış başlangıç değeridir.', { COMM_REF });

function designPicker(h, d, onPick) {
  return h('select', { 'data-k': 'design', onchange: (e) => onPick(e.target.value) },
    ...pvDesigns().map((x) => h('option', { value: x.id, selected: x.id === d.id }, x.name || x.id)));
}
const noDesign = (h, H) => [h('div', { class: 'bad' }, t('FV dizi tasarımı yok — önce STRING komutuyla modül, evirici ve düzeni girin.')),
  h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('STRING') }, t('STRING penceresini aç'))];

// ---------------- GESTOPRAK ----------------
function earthView() {
  const H = getHost(), { h } = H;
  const wrap = h('div', { 'data-pvc': 'earth' });
  const build = () => {
    if (!pvDesigns().length) { wrap.replaceChildren(...noDesign(h, H)); return; }
    const d = currentDesign();
    curId = d.id;
    const c = extOpen([KEY], () => earthCfg(d.id)); // pencereyi açmak çizimi değiştirmiş saymaz
    const ec = normalizeElec(elecCfgOf(d.id) || {}), as = acSystem(ec.ac, project());
    ec.ac.sys = as.sys;
    const res = h('div', { class: 'result', 'data-pvc': 'result' });
    const update = () => { persist(); render(); };
    const num = (o, k, a = {}) => h('input', { type: 'number', step: 'any', value: o[k] == null ? '' : String(o[k]), 'data-k': k, style: 'width:7em', ...a,
      oninput: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; update(); } });
    const sel = (o, k, opts, rebuild = false) => h('select', { 'data-k': k, onchange: (e) => { o[k] = e.target.value; if (rebuild) { persist(); build(); } else update(); } },
      ...opts.map(([v, l]) => h('option', { value: String(v), selected: String(o[k] ?? '') === String(v) }, l)));
    const yn = [['no', t('yok')], ['yes', t('var')]];
    const g = h('div', { class: 'prop-grid', style: 'margin-top:8px' });
    const secT = (tq) => g.append(h('div', { style: 'grid-column:1/-1;margin-top:6px;font-weight:700;font-size:12px' }, tq));
    const add = (l, el, title = null) => g.append(h('label', { title }, l), el);
    secT(t('Tasarım'));
    add(t('STRING tasarımı'), designPicker(h, d, (id) => { curId = id; build(); }));
    add(t('Dizi topraklaması (GESDC)'), h('span', {}, t('{v} · AC {sys} · bağlantı {connection} ', { v: EARTHING[ec.earthing] ? tUi(EARTHING[ec.earthing]) : ec.earthing, sys: ec.ac.sys, connection: ec.ac.connection }),
      h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESDC') }, 'GESDC')));
    secT(t('Çerçeve ve taşıyıcı yapı'));
    add(t('Modül koruma sınıfı'), sel(c, 'moduleClass', Object.entries(MODULE_CLASSES)), t('Modül veri sayfası (IEC 61730-1 koruma sınıfı)'));
    add(t('Çerçeve bağlama iletkeni'), sel(c, 'frameBond', yn, true));
    if (c.frameBond === 'yes') {
      add('  Malzeme', sel(c, 'bondMat', Object.entries(BOND_MIN).map(([k, v]) => [k, v.label])));
      add('  Kesit [mm²]', num(c, 'bondS', { min: '0' }));
      add(t('  YKS / eşpotansiyel baraya bağlı'), sel(c, 'bondLps', [['no', t('hayır')], ['yes', t('evet')]]));
    }
    secT(t('Evirici, işlevsel topraklama ve KAK'));
    add(t('Evirici tipi'), sel(c, 'inverter', Object.entries(INVERTER_TYPES), true));
    if (ec.earthing === 'neg' || ec.earthing === 'pos') {
      g.append(h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: !!c.feAllowed, 'data-k': 'feAllowed', onchange: (e) => { c.feAllowed = e.target.checked; update(); } }),
        t('Üretici trafosuz eviricide kutup topraklamasına izin veriyor (beyan)')));
      add(t('FE iletkeninde arıza kesme düzeni'), sel(c, 'feDevice', Object.entries(FE_DEVICES)));
    } else add(t('Yalıtım direnci ölçümü / toprak arızası uyarısı'), sel(c, 'isoMonitor', Object.entries(TRI)));
    if (c.inverter === 'tl') add(t('Kaçak akım koruması'), sel(c, 'rcd', Object.entries(RCD_TYPES)));
    if (ec.ac.sys === 'TT') {
      secT(t('TT sistemi'));
      add('RA [Ω]', num(c.tt, 'RA', { min: '0', placeholder: as.Ra == null ? '' : String(as.Ra) }), t('Açıktaki iletken bölümlerin topraklama direnci + koruma iletkeni'));
      add('IΔn [A]', num(c.tt, 'IdN', { min: '0' }));
      add('UL [V]', num(c.tt, 'UL', { min: '0' }));
    }
    if (ec.ac.connection === 'OG') {
      secT(t('OG bağlantı (ortak topraklama)'));
      add(t('IE toprak arıza akımı [A]'), num(c.mv, 'IE', { min: '0' }));
      add(t('ZE topraklama empedansı [Ω]'), num(c.mv, 'ZE', { min: '0' }));
      add(t('r azalma katsayısı'), num(c.mv, 'r', { min: '0', placeholder: '1' }));
      add(t('tf arıza süresi [s]'), num(c.mv, 'tf', { min: '0' }));
      add(t('Hesaplanan dokunma gerilimi UT [V]'), num(c.mv, 'UT', { min: '0' }), t('Ör. TOPRAKAG (IEEE 80) Em'));
      add(t('Elle UTp [V]'), num(c.mv, 'UTp', { min: '0', placeholder: t('yöntemden') }), t('Girilirse eğriden önce gelir (TOPRAKYONTEM kuralı)'));
    }
    const render = () => { res.replaceChildren(...earthNodes(earthResult(d, c))); };
    wrap.replaceChildren(g, res,
      h('div', { class: 'row', style: 'gap:6px;margin-top:8px' },
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('TOPRAKYONTEM') }, t('Topraklama yöntemi (TOPRAKYONTEM)')),
        h('button', { class: 'btn small', type: 'button', onclick: () => H.editor.run('GESTEST') }, t('Devreye alma testleri (GESTEST)'))),
      h('p', { class: 'note' }, NOTE_EARTH));
    render();
  };
  build();
  return wrap;
}

export function earthNodes(r) {
  const { h } = getHost();
  if (!r) return [];
  if (r.error) return [h('div', { class: 'bad' }, r.error)];
  const st = r.ok == null ? 'unchecked' : earthWorst(r), out = [];
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` }, `${SEV_MARK[st]} ${r.ok == null ? t('Uygunluk kontrol edilemedi — kontrol edilemeyen ölçüt var (aşağıda ?)') : r.ok ? (st === 'ok' || st === 'info' ? t('Topraklama ve eşpotansiyel bağlama uygun') : t('Uygun; uyarılar var (aşağıda)')) : t('UYGUN DEĞİL')}`));
  for (const k of r.checks) out.push(h('div', { style: `${SEV_STYLE[k.severity] || ''};font-size:12px`, 'data-code': k.code, title: k.clause }, `${SEV_MARK[k.severity] || '•'} ${k.message}`));
  for (const n of r.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, tUi('Not: {n}', { n })));
  return out;
}

registerCommand(['GESTOPRAK', 'FVTOPRAK', 'PVEARTH'], 'pvearth');
registerAction('pvearth', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((fm, resolve, close) => {
    fm.append(h('h2', {}, t('FV topraklama ve eşpotansiyel bağlama — IEC 60364-7-712 / IEC 62548-1')),
      h('div', { style: 'max-height:68vh;overflow:auto;padding-right:6px' }, earthView()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
});

// ---------------- GESTEST ----------------
const RES_STYLE = { uygun: 'color:var(--ok)', 'uygun değil': 'color:var(--danger)', eksik: 'color:var(--warn)' };
const devText = (v) => (v == null ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${f(Math.abs(v), 1)}`);

function commView() {
  const H = getHost(), { h } = H;
  const wrap = h('div', { 'data-pvc': 'comm' });
  const build = () => extOpen([KEY], () => { // pencereyi açmak (boş ölçüm satırları dahil) çizimi değiştirmiş saymaz
    if (!pvDesigns().length) { wrap.replaceChildren(...noDesign(h, H)); return; }
    const d = currentDesign();
    curId = d.id;
    const c = commCfg(d.id);
    const summary = h('div', { 'data-pvc': 'summary' });
    const cells = new Map();
    let model = commData(d).model;
    const refresh = () => {
      persist();
      model = commData(d).model;
      summary.replaceChildren(...summaryNodes(model));
      for (const r of model.strings || []) {
        const x = cells.get(r.id);
        if (!x) continue;
        x.voc.replaceChildren(f(r.vocExp, 1));
        x.isc.replaceChildren(f(r.iscExp, 2));
        x.vd.replaceChildren(devText(r.vocDev));
        x.id.replaceChildren(devText(r.iscDev));
        x.res.replaceChildren(r.result || '—');
        if (x.vd.style) x.vd.style.cssText = r.status.voc === false ? RES_STYLE['uygun değil'] : '';
        if (x.id.style) x.id.style.cssText = r.status.isc === false ? RES_STYLE['uygun değil'] : '';
        if (x.res.style) x.res.style.cssText = RES_STYLE[r.result] || '';
      }
      for (const tq of model.tests || []) { const el = cells.get(`t:${tq.id}`); if (el) el.replaceChildren(tq.detail || ''); }
    };
    const numIn = (o, k, w = '5.5em', after = refresh) => h('input', { type: 'number', step: 'any', value: o[k] == null ? '' : String(o[k]), 'data-k': k, style: `width:${w}`,
      onchange: (e) => { o[k] = e.target.value === '' ? null : +e.target.value; after(); } });
    const txtIn = (o, k, w = '10em') => h('input', { value: o[k] || '', 'data-k': k, style: `width:${w}`, onchange: (e) => { o[k] = e.target.value.trim(); persist(); } });
    const selIn = (o, k, opts) => h('select', { 'data-k': k, style: 'width:auto;min-width:6em', onchange: (e) => { o[k] = e.target.value; refresh(); } },
      ...Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: String(o[k] ?? '') === v }, l)));
    const sec = (tq) => h('div', { style: 'margin-top:10px;font-weight:700;font-size:12px' }, tq);

    // künye
    const meta = h('div', { class: 'prop-grid' });
    meta.append(h('label', {}, t('STRING tasarımı')), designPicker(h, d, (id) => { curId = id; build(); }));
    for (const [k, l] of META_FIELDS) meta.append(h('label', {}, l), txtIn(c.meta, k, '16em'));
    // ölçüm koşulu ve ölçütler
    const cond = h('div', { class: 'prop-grid' });
    const addC = (l, el, title = null) => cond.append(h('label', { title }, l), el);
    addC(t('Işınım G [W/m²]'), numIn(c.cond, 'G'), t('Dizi düzleminde, ölçüm anında (kalibre referans hücre / ışınım ölçer)'));
    addC(t('Ortam sıcaklığı [°C]'), numIn(c.cond, 'Tamb'), t('Modül sıcaklığı girilmezse hücre sıcaklığı NOCT/NMOT ile hesaplanır (STRING modeli)'));
    addC(t('Modül (arka yüz) sıcaklığı [°C]'), numIn(c.cond, 'Tmod'), t('Girilirse hücre sıcaklığı olarak kullanılır'));
    addC(t('İdeallik çarpanı n'), numIn(c.cond, 'n'), t('Voc ışınım düzeltmesi: Nc · n · kT/q · ln(G/1000)'));
    cond.append(h('label', { class: 'chk', style: 'grid-column:1/-1' }, h('input', { type: 'checkbox', checked: c.cond.irr !== false, 'data-k': 'irr', onchange: (e) => { c.cond.irr = e.target.checked; refresh(); } }), t('Voc için ışınım düzeltmesi uygula (modülün seri hücre sayısı gerekir)')));
    addC(t('Voc / Isc sapma toleransı [%]'), numIn(c, 'tol'), t('|sapma| > tolerans → FV.TEST'));
    addC(t('Aynı MPPT Voc farkı sınırı [%]'), numIn(c, 'tolSpread'));
    addC(t('Yalıtım testi sistem gerilimi'), selIn(c, 'usysBasis', USYS_BASIS), t('Yalıtım tablosu satırını seçen gerilim dayanağı (proje girdisi; lisanslı metinden doğrulanmalı)'));
    // yalıtım tablosu (proje girdisi)
    const riso = c.riso && typeof c.riso === 'object' ? c.riso : (c.riso = normalizeComm({}).riso);
    if (!Array.isArray(riso.rows)) riso.rows = normalizeComm({}).riso.rows;
    const risoIn = (row, k) => numIn(row, k, undefined, () => { riso.verified = false; risoChk.checked = false; refresh(); }); // onay eski sınırlar içindi
    const risoTbl = h('table', { class: 'grid', 'data-pvc': 'riso', style: 'font-size:12px' },
      h('tr', {}, h('th', {}, t('Sistem gerilimi ≤ [V]')), h('th', {}, t('Test gerilimi [V DC]')), h('th', {}, t('En küçük direnç [MΩ]'))),
      ...riso.rows.map((row, i) => h('tr', {},
        h('td', {}, i === riso.rows.length - 1 ? h('span', {}, t('üstü')) : risoIn(row, 'uMax')),
        h('td', {}, risoIn(row, 'testV')), h('td', {}, risoIn(row, 'min')))));
    const risoChk = h('input', { type: 'checkbox', checked: riso.verified === true, 'data-k': 'risoVerified', onchange: (e) => { riso.verified = e.target.checked; refresh(); } });
    const risoVer = h('label', { class: 'chk' }, risoChk,
      t('Sınırları proje / lisanslı metin için doğruladım'));
    // string tablosu
    const head = ['String', 'Ns', t('Voc bekl. [V]'), t('Voc ölç. [V]'), t('Sapma %'), t('Isc bekl. [A]'), t('Isc ölç. [A]'), t('Sapma %'), tc('polarite', 'Kutup'), 'R+ [MΩ]', 'R− [MΩ]', 'Test [V]', t('Sonuç'), t('Not')];
    const rowsTbl = h('table', { class: 'grid', 'data-pvc': 'strings', style: 'font-size:12px' }, h('tr', {}, ...head.map((tq) => h('th', {}, tq))));
    for (const r of model.strings || []) {
      const m = (c.rows[r.id] ||= {});
      const x = { voc: h('td', { style: 'text-align:right' }, f(r.vocExp, 1)), isc: h('td', { style: 'text-align:right' }, f(r.iscExp, 2)),
        vd: h('td', { style: 'text-align:right' }, devText(r.vocDev)), id: h('td', { style: 'text-align:right' }, devText(r.iscDev)), res: h('td', { style: RES_STYLE[r.result] || '' }, r.result || '—') };
      cells.set(r.id, x);
      rowsTbl.append(h('tr', { 'data-string': r.id }, h('td', {}, r.id), h('td', {}, String(r.ns)), x.voc, h('td', {}, numIn(m, 'voc')), x.vd, x.isc, h('td', {}, numIn(m, 'isc')), x.id,
        h('td', {}, selIn(m, 'pol', POLARITY)), h('td', {}, numIn(m, 'risoP', '4.5em')), h('td', {}, numIn(m, 'risoN', '4.5em')), h('td', {}, numIn(m, 'testV', '4.5em')), x.res, h('td', {}, txtIn(m, 'note', '8em'))));
    }
    // Kategori 1 elle işaretlenen sonuçlar
    const testTbl = h('table', { class: 'grid', 'data-pvc': 'tests', style: 'font-size:12px' }, h('tr', {}, h('th', {}, 'No'), h('th', {}, 'Test'), h('th', {}, t('Kapsam / durum')), h('th', {}, t('Sonuç (elle)')), h('th', {}, t('Not'))));
    for (const tq of model.tests || []) {
      const it = (c.items[tq.id] ||= {});
      const det = h('td', {}, tq.detail || '');
      cells.set(`t:${tq.id}`, det);
      testTbl.append(h('tr', { title: tq.criterion }, h('td', {}, tq.id), h('td', {}, tq.title), det, h('td', {}, selIn(it, 'result', ITEM_RESULTS)), h('td', {}, txtIn(it, 'note', '10em'))));
    }
    const msg = h('div', { 'data-pvc': 'msg' });
    const act = (label, fn) => h('button', { class: 'btn small', type: 'button', onclick: () => Promise.resolve().then(fn).catch((err) => msg.replaceChildren(h('div', { class: 'bad' }, t('İşlem yapılamadı: {message}', { message: err.message })))) }, label);
    if (model.errors?.length) { wrap.replaceChildren(meta, ...model.errors.map((e) => h('div', { class: 'bad' }, e))); return; }
    wrap.replaceChildren(sec(t('Künye')), meta, sec(t('Ölçüm koşulu ve kabul ölçütleri')), cond,
      sec(t('Yalıtım direnci sınırları (proje girdisi)')), risoTbl, risoVer,
      sec(tn('String ölçümleri ({n} string)', model.strings.length)), h('div', { style: 'overflow:auto' }, rowsTbl),
      sec(t('Kategori 1 test listesi')), testTbl, summary, msg,
      h('div', { class: 'row', style: 'gap:6px;margin-top:8px;flex-wrap:wrap' },
        act(t('Boş form PDF'), () => savePdf(H, d, true)), act(t('Dolu form PDF'), () => savePdf(H, d, false)),
        act(t('Boş form XLSX'), () => saveXlsx(H, d, true)), act(t('Dolu form XLSX'), () => saveXlsx(H, d, false)),
        act(t('Şablonları RAPORLAR\'a ekle'), () => { const n = installForms(); H.toast?.(tn('{n} FV devreye alma şablonu rapor yöneticisine eklendi', n)); }),
        act(t('Topraklama (GESTOPRAK)'), () => H.editor.run('GESTOPRAK'))),
      h('p', { class: 'note' }, NOTE_COMM));
    summary.replaceChildren(...summaryNodes(model));
  });
  build();
  return wrap;
}

export function summaryNodes(m) {
  const { h } = getHost();
  if (!m || m.errors?.length) return (m?.errors || []).map((e) => h('div', { class: 'bad' }, e));
  const s = m.summary, out = [];
  const st = m.findings.some((x) => x.severity === 'error') ? 'error' : m.findings.length ? 'warning' : s.measured ? (s.ok === s.measured ? 'ok' : 'unchecked') : 'info';
  out.push(h('div', { style: `margin-top:8px;font-weight:700;${SEV_STYLE[st]}` },
    t('{v} {measured}/{strings} string ölçüldü · {ok} uygun · {fail} uygun değil · sistem gerilimi {Usys} V → yalıtım testi {testV} V, en az {min} MΩ · tolerans ±%{tol}', { v: SEV_MARK[st], measured: s.measured, strings: s.strings, ok: s.ok, fail: s.fail, Usys: f(s.Usys, 0), testV: f(s.iso.testV, 0), min: f(s.iso.min, 2), tol: f(s.tol) })));
  for (const x of m.findings) out.push(h('div', { style: `${SEV_STYLE[x.severity] || ''};font-size:12px`, 'data-code': x.code }, `${SEV_MARK[x.severity] || '•'} ${x.code}: ${x.message}`));
  for (const n of m.notes || []) out.push(h('div', { class: 'muted', style: 'font-size:11px' }, tUi('Not: {n}', { n })));
  return out;
}

registerCommand(['GESTEST', 'FVTEST', 'GESDEVREYEALMA', 'PVCOMM'], 'pvcomm');
registerAction('pvcomm', () => {
  const H = getHost(), { h } = H;
  return H.openDlg((fm, resolve, close) => {
    fm.append(h('h2', {}, t('FV devreye alma testleri — IEC 62446-1 Kategori 1')),
      h('div', { style: 'max-height:70vh;overflow:auto;padding-right:6px' }, commView()),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
});

registerMenuItem({ label: t('FV topraklama ve eşpotansiyel bağlama…'), kbd: 'GESTOPRAK', run: () => getHost().editor.run('GESTOPRAK') });
registerMenuItem({ label: t('FV devreye alma testleri (IEC 62446-1)…'), kbd: 'GESTEST', run: () => getHost().editor.run('GESTEST') });
