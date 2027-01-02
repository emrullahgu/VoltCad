// PLC kart sayfaları, tablodan geri okuma (reconcile), alarm listesi ve SCADA mimik SVG'si — arayüz ve kayıtlar (Dalga 3C).
// Saf mantık: src/plc/pages.js, src/plc/reconcile.js, src/plc/alarms.js, src/plc/mimic.js · Model: src/plc.js (src/ext/plc.js)
// Belge: docs/features/plcpages.md
//
// Komutlar (AutoCAD tarzı İngilizce + Türkçe):
//   PLCPAGES, PLCSAYFA, PLCKARTSAYFA      kart / kanal şema sayfalarını üret / yeniden üret (kanal makroları, .vmac)
//   PLCPAGELOCK, PLCSAYFAKILIT            etkin PLC sayfasını kilitle / kilidi aç (yeniden üretimde korunur)
//   PLCRECONCILE, PLCGERIOKU, PLCGERİOKU  düzenlenmiş atama listesini (XLSX / CSV) UID ile eşle; farkları önizle, uygula
//   PLCALARM, ALARMLISTE, PLCALARMLIST    sinyal türü kural tablosundan alarm listesi (XLSX / CSV)
//   PLCMIMIC, PLCMIMIK, SCADAMIMIK        etiket adlarıyla sade mimik SVG'si
// Kalıcılık: .vcad → docExt.plcpages (ayarlar, sayfa kayıtları, alarm kuralları); DXF → nesne başına VOLTCAD XDATA
// "plcpages" (sayfa / kanal işareti), "plcfield" (metnin parametre adı) ve "plccard" (donatıdaki kart UID'si).
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLoadHook, registerXdataField, getHost, registerDocState,
} from '../ext-api.js';
import { normalizeModel, isEmptyModel, modelOf, commitModel, deviceIndex, assignmentRows, allocate, cardLabel, cardOrder, CARD_KINDS } from '../plc.js';
import {
  planPages, applyPages, normalizeState, normalizeSettings, scanPages, setPageLock, validMarker, validField, validCardId, splitPages, PAGE, keepLater,
} from '../plc/pages.js';
import { readSheet, diffSheet, diffOps, applyPlcOps, describeSummary, pageTextOps, hashesAfter, FIELDS } from '../plc/reconcile.js';
import { buildAlarms, normalizeRules as normalizeAlarmRules, defaultRules as defaultAlarmRules, alarmXlsx, alarmCsv, prioritySummary, DEFAULT_RULES as ALARM_RULES } from '../plc/alarms.js';
import { mimicSvg } from '../plc/mimic.js';
import { applyOps } from '../ops.js';
import { commitAcross } from '../multicommit.js';
import { XLSX_MIME } from '../xlsx.js';
import { library as vmacLibrary } from './macros.js';
import { t, tOut, tn, tc } from '../i18n.js';

/** Oturum durumu (testler de okur) */
export const S = { last: null, reconcile: null };
registerDocState({ key: 'plcpages', save: () => ({ ...S }), restore: (doc, st) => { S.last = st?.last || null; S.reconcile = st?.reconcile || null; } }); // Ü5.9

// ---------------------------------------------------------------- kalıcılık

const hasState = (s) => !!s && ((s.pages && s.pages.length) || s.settings || s.alarmRules);
registerNativeHook({
  key: 'plcpages',
  save: (doc) => (hasState(doc.vcPlcPages) ? JSON.parse(JSON.stringify(normalizeState(doc.vcPlcPages))) : undefined),
  load: (doc, data) => { if (data && typeof data === 'object') doc.vcPlcPages = normalizeState(data); else delete doc.vcPlcPages; },
});
// DXF / DWG yüklemesi: önceki projenin kayıtları taşınmaz; sayfalar nesne işaretlerinden yeniden tanınır (scanPages)
registerLoadHook((db, doc) => { delete doc.vcPlcPages; });
registerXdataField({
  key: 'plcpages', label: t('PLC kart sayfası / kanal işareti'),
  get: (e) => (validMarker(e?._plcpg) ? e._plcpg : ''),
  set: (e, v) => { if (validMarker(v)) e._plcpg = v; },
});
registerXdataField({
  key: 'plccard', label: t('PLC kart sayfası kart kimliği'),
  get: (e) => (validMarker(e?._plcpg) && validCardId(e?._plccard) ? e._plccard : ''),
  set: (e, v) => { if (validCardId(v)) e._plccard = v; },
});
registerXdataField({
  key: 'plcfield', label: t('PLC kart sayfası metin alanı'),
  get: (e) => (validField(e?._plcf) ? e._plcf : ''),
  set: (e, v) => { if (validField(v)) e._plcf = v; },
});

// ---------------------------------------------------------------- komutlar

registerCommand(['PLCPAGES', 'PLCSAYFA', 'PLCKARTSAYFA'], 'plcPages');
registerCommand(['PLCPAGELOCK', 'PLCSAYFAKILIT'], 'plcPageLock');
registerCommand(['PLCRECONCILE', 'PLCGERIOKU', 'PLCGERİOKU'], 'plcReconcile');
registerCommand(['PLCALARM', 'ALARMLISTE', 'PLCALARMLIST'], 'plcAlarm');
registerCommand(['PLCMIMIC', 'PLCMIMIK', 'SCADAMIMIK'], 'plcMimic');
registerAction('plcPages', () => guard(pagesDialog, 'PLCSAYFA'));
registerAction('plcPageLock', () => guard(() => toggleLock(), 'PLCSAYFAKILIT'));
registerAction('plcReconcile', () => guard(reconcileDialog, 'PLCGERIOKU'));
registerAction('plcAlarm', () => guard(alarmDialog, 'PLCALARM'));
registerAction('plcMimic', () => guard(mimicDialog, 'PLCMIMIK'));
registerMenuItem({ label: t('PLC kart / kanal sayfalarını üret — PLCSAYFA'), kbd: 'PLCSAYFA', run: () => getHost().editor.run('PLCSAYFA') });
registerMenuItem({ label: t('PLC atama listesini tablodan geri oku — PLCGERIOKU'), kbd: 'PLCGERIOKU', run: () => getHost().editor.run('PLCGERIOKU') });
registerMenuItem({ label: t('PLC alarm listesi — PLCALARM'), kbd: 'PLCALARM', run: () => getHost().editor.run('PLCALARM') });
registerMenuItem({ label: t('SCADA mimik SVG — PLCMIMIK'), kbd: 'PLCMIMIK', run: () => getHost().editor.run('PLCMIMIK') });

function guard(fn, name) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(`${name}: ${err.message}`, true); });
}
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
const baseName = (H = getHost()) => String(modelDoc(H)?.name || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
function refreshUi(H) {
  const md = H.modelDoc;
  if (H.app?.inLayout && !md.layouts?.[H.app.layoutIndex]) H.app.setLayout?.(-1);
  H.app?.renderLayoutTabs?.();
  H.renderer?.request?.();
}
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}
function macroLibrary(md) {
  try { return vmacLibrary(md).map((x) => x.macro); } catch { return []; }
}

// ---------------------------------------------------------------- PLCSAYFA (testler de çağırır)

/**
 * Kart sayfalarını üretir (tek geri alma adımı). Etkin pafta kaldırılacak bir PLC sayfasıysa önce Model'e geçilir.
 * @param {{settings?, cards?: string[], force?: boolean, library?: object[]}} opt
 */
export function runPages(opt = {}, H = getHost()) {
  const md = H.modelDoc;
  const m = modelOf(md);
  if (isEmptyModel(m) || !m.cards.some((c) => CARD_KINDS[c.kind].io && c.channels > 0)) throw new Error(t('PLC modelinde G/Ç kartı yok (PLCKART)'));
  const plan = planPages(md, { model: m, settings: opt.settings, cards: opt.cards, force: opt.force, library: opt.library || [], devices: deviceIndex(md) });
  const cur = H.app?.inLayout ? md.layouts?.[H.app.layoutIndex] : null;
  if (cur && plan.removed.some((p) => p.L === cur)) H.app.setLayout?.(-1);
  const res = applyPages(md, plan, { lead: H.doc, onChange: () => refreshUi(H) });
  const text = tn('PLCSAYFA: {n} sayfa', res.pages.length)
    + `${res.removed.length ? tn(' · {n} sayfa yenilendi', res.removed.length) : ''}`
    + `${plan.kept.filter((k) => k.reason === 'kilit' || k.reason === 'elle').length ? t(' · {v} korunan sayfa', { v: plan.kept.filter((k) => k.reason === 'kilit' || k.reason === 'elle').length }) : ''}`
    + `${plan.warnings.length ? tn(' · {n} uyarı', plan.warnings.length) : ''}`;
  S.last = { ...res, plan, text };
  return S.last;
}

/** Etkin PLC sayfasının kilidini değiştirir */
export function toggleLock(locked = null, H = getHost()) {
  const md = H.modelDoc;
  const L = H.app?.inLayout ? md.layouts?.[H.app.layoutIndex] : null;
  if (!L) throw new Error(t('Bir PLC kart sayfasına geçin (pafta sekmesi)'));
  const g = scanPages(md).find((p) => p.L === L);
  if (!g) throw new Error(t('"{name}" PLCSAYFA ile üretilmiş bir sayfa değil', { name: L.name }));
  const want = locked == null ? g.reason !== 'kilit' : !!locked;
  const changed = setPageLock(md, L, want, { onChange: () => refreshUi(H) });
  H.toast?.(changed ? `${L.name}: ${want ? t('kilitlendi — yeniden üretimde korunur') : t('kilit açıldı')}` : t('{name}: değişiklik yok', { name: L.name }));
  return changed;
}

async function pagesDialog() {
  const H = getHost(), { h } = H;
  const md = H.modelDoc;
  const m = normalizeModel(modelOf(md));
  if (isEmptyModel(m)) throw new Error(t('PLC modeli boş — önce PLCKART ile istasyon ve kart ekleyin'));
  const st = normalizeState(md.vcPlcPages);
  const s = normalizeSettings(st.settings);
  const io = [...m.cards].sort(cardOrder(m)).filter((c) => CARD_KINDS[c.kind].io && c.channels > 0);
  const chosen = new Set(io.map((c) => c.uid));
  const library = macroLibrary(md);
  const res = await sized(H, '760px', (f, resolve, close) => {
    const prefix = h('input', { value: s.prefix, style: 'width:90px' });
    const startPage = h('input', { type: 'number', min: '1', value: String(s.startPage), style: 'width:70px' });
    const perPage = h('input', { type: 'number', min: '4', max: '32', value: String(s.perPage), style: 'width:60px' });
    const desc = h('input', { value: s.desc, style: 'width:100%' });
    const force = h('input', { type: 'checkbox' });
    const info = h('div', { class: 'muted' });
    const macSel = {};
    for (const k of ['DI', 'DO', 'AI', 'AO']) macSel[k] = h('select', {}, h('option', { value: '' }, t('Yerleşik {k} makrosu', { k })), ...library.map((x) => h('option', { value: x.name, selected: s.macros[k] === x.name }, x.name)));
    const upd = () => { const n = splitPages(m, { perPage: +perPage.value || 16, cards: [...chosen] }).length; const sc = scanPages(md, st); info.textContent = tn('{n} sayfa üretilecek', n) + (sc.length ? t(' · mevcut PLC sayfaları: {v}', { v: sc.map((p) => `${p.L.name}${p.locked ? (p.reason === 'kilit' ? t(' (kilitli)') : t(' (elle değişmiş)')) : ''}`).join(', ') }) : ''); };
    perPage.oninput = upd;
    const list = h('div', { style: 'max-height:30vh;overflow:auto;border:1px solid var(--line,#444);padding:4px' }, ...io.map((c) => {
      const cb = h('input', { type: 'checkbox', checked: true, onchange: () => { if (cb.checked) chosen.add(c.uid); else chosen.delete(c.uid); upd(); } });
      return h('label', { class: 'row', style: 'gap:6px' }, cb, `${cardLabel(m, c)}${c.dt ? ` ${c.dt}` : ''}`);
    }));
    upd();
    f.append(h('h2', {}, t('PLC kart / kanal sayfaları (PLCSAYFA)')),
      h('p', { class: 'muted' }, t('Her G/Ç kartı A3 sayfalara bölünür (sayfa başına kanal sayısı kadar sütun); her kanal bir .vmac kanal makrosuyla çizilir: kart ucu, adres, saha cihazı, sembol, açıklama ve cihaz. Tek geri alma adımıdır; elle değiştirilen ya da kilitli (PLCSAYFAKILIT) sayfalar korunur.')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Kartlar')), list, h('label', {}, t('Sayfa başına kanal')), perPage, h('label', {}, t('Pafta öneki / ilk no')), h('span', {}, prefix, ' ', startPage),
        h('label', {}, t('Açıklama')), desc, ...['DI', 'DO', 'AI', 'AO'].flatMap((k) => [h('label', {}, t('{k} makrosu', { k })), macSel[k]])),
      h('label', { class: 'row', style: 'gap:6px' }, force, t('Elle değiştirilmiş (kilitsiz) sayfaları da yenile')), info,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const macros = {}; for (const k of Object.keys(macSel)) if (macSel[k].value) macros[k] = macSel[k].value;
          resolve({ settings: { prefix: prefix.value, startPage: +startPage.value || 1, perPage: +perPage.value || 16, desc: desc.value, macros }, cards: chosen.size === io.length ? undefined : [...chosen], force: force.checked });
          close();
        } }, t('Üret'))));
  });
  if (!res) return;
  const r = runPages({ ...res, library }, H);
  H.toast(r.text, r.plan.warnings.length > 0);
  if (r.plan.warnings.length) console.warn('PLCSAYFA uyarıları', r.plan.warnings);
}

// ---------------------------------------------------------------- PLCGERIOKU (testler de çağırır)

/**
 * Tabloyu okur ve farkları önizler: model işlemleri (dryRun) + üretilmiş sayfa metinleri için belge işlemleri
 * (src/ops.js applyOps dryRun, sayfa belgesi başına). Belge değişmez.
 * @param {Uint8Array|string|any[][]} src  XLSX baytları, CSV metni ya da satırlar
 */
export function previewReconcile(src, H = getHost()) {
  const md = H.modelDoc;
  const m = normalizeModel(modelOf(md));
  const table = readSheet(src);
  const d = diffSheet(m, table);
  const ops = diffOps(d.diffs);
  const dry = applyPlcOps(m, ops, { dryRun: true });
  if (!dry.ok) throw new Error(t('İşlemler doğrulanamadı: {v}', { v: dry.errors.map((e) => e.message).join('; ') }));
  const pages = pageTextOps(md, dry.preview);
  const docs = pages.docs.map((x) => ({ ...x, dry: applyOps(x.pd, x.ops, { dryRun: true, label: 'PLCGERIOKU', cmd: 'PLCGERIOKU' }) }));
  const bad = docs.filter((x) => !x.dry.ok);
  if (bad.length) for (const x of bad) d.warnings.push(t('{name}: sayfa metinleri güncellenemiyor ({v}) — PLCSAYFA ile yeniden üretin', { name: x.L.name, v: x.dry.errors.map((e) => e.message).join('; ') }));
  S.reconcile = { model: m, table, ...d, ops, dry, pages: { ...pages, docs: docs.filter((x) => x.dry.ok) } };
  return S.reconcile;
}

/**
 * Önizlenen farkları uygular: PLC modeli + üretilmiş sayfa metinleri + sayfa özetleri TEK geri alma adımı.
 * @returns {{changed: boolean, summary, texts: number, stale: string[]}}
 */
export function applyReconcile(pre = S.reconcile, H = getHost()) {
  if (!pre) throw new Error(t('Önce tabloyu okuyun'));
  const md = H.modelDoc;
  if (!pre.ops.length) return { changed: false, summary: pre.dry.summary, texts: 0, stale: [] };
  const res = applyPlcOps(normalizeModel(modelOf(md)), pre.ops);
  if (!res.ok) throw new Error(res.errors.map((e) => e.message).join('; '));
  const docs = pre.pages.docs;
  const per = new Map(docs.map((x) => [x.pd, x.changes]));
  const before = { plc: md.vcPlc ? JSON.parse(JSON.stringify(md.vcPlc)) : undefined, st: md.vcPlcPages ? structuredClone(md.vcPlcPages) : undefined };
  const after = { plc: isEmptyModel(res.model) ? undefined : JSON.parse(JSON.stringify(res.model)), st: docs.length ? hashesAfter(md, docs) : before.st };
  const pids = new Set((after.st?.pages || []).map((p) => p.pid));
  const set = (s) => {
    if (s.plc) md.vcPlc = JSON.parse(JSON.stringify(s.plc)); else delete md.vcPlc;
    const st = keepLater(s.st, md.vcPlcPages, pids);
    if (st) md.vcPlcPages = st; else delete md.vcPlcPages;
    H.renderer?.request?.();
  };
  set(after);
  commitAcross(H.doc || md, per, `PLCGERIOKU: ${describeSummary(res.summary)}`, { undo: () => set(before), redo: () => set(after), journal: { cmd: 'PLCGERIOKU' } });
  md.dirty = true;
  H.renderer?.request?.();
  S.reconcile = null;
  return { changed: true, summary: res.summary, texts: pre.pages.texts, stale: pre.pages.stale };
}

function pickFile(accept) {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }); };
    i.click();
  });
}

async function reconcileDialog() {
  const H = getHost(), { h } = H;
  const m = modelOf(modelDoc(H));
  if (isEmptyModel(m)) throw new Error(t('PLC modeli boş (PLCKART)'));
  const file = await pickFile('.xlsx,.csv,.txt');
  if (!file) return;
  const src = /\.xlsx$/i.test(file.name) ? file.bytes : new TextDecoder().decode(file.bytes);
  const pre = previewReconcile(src, H);
  const fmtV = (k, v) => (k === 'spare' ? (v ? t('evet') : '—') : v === '' || v == null ? '—' : String(v));
  const label = (k) => (k === 'addr' ? t('Elle adres') : FIELDS[k]?.label || k);
  const ok = await sized(H, '900px', (f, resolve, close) => {
    const rows = pre.diffs.flatMap((d) => Object.entries(d.fields).map(([k, [a, b]]) => h('tr', {},
      h('td', {}, String(d.line)), h('td', {}, d.label), h('td', {}, d.address || ''), h('td', {}, d.kind === 'add' ? t('yeni') : d.kind === 'del' ? t('boşalt') : t('değiş')),
      h('td', {}, label(k)), h('td', { style: 'color:var(--danger)' }, fmtV(k, a)), h('td', { style: 'color:var(--ok)' }, fmtV(k, b)))));
    f.append(h('h2', {}, t('Tablodan geri okuma — {name}', { name: file.name })),
      h('p', {}, t('{matched} satır eşlendi{v} · {n} kanalda fark · {summary}', { matched: pre.matched, v: pre.byAddress ? t(' ({byAddress} satır kimliksiz, adresle)', { byAddress: pre.byAddress }) : '', n: pre.diffs.length, summary: describeSummary(pre.dry.summary) })),
      h('p', { class: 'muted' }, t('Üretilmiş PLC sayfalarında {texts} metin güncellenecek (belge işlemleri doğrulandı){v}', { texts: pre.pages.texts, v: pre.pages.stale.length ? t(' · yeniden üretilmesi gereken sayfalar: {stale}', { stale: pre.pages.stale.join(', ') }) : '' })),
      pre.diffs.length ? h('div', { style: 'max-height:46vh;overflow:auto' }, h('table', { class: 'grid', style: 'width:100%;font-size:12px' },
        h('tr', {}, ...[t('Satır'), t('Kanal'), t('Adres'), t('İşlem'), tc('veri', 'Alan'), t('Modelde'), t('Tabloda')].map((tt) => h('th', {}, tt))), ...rows)) : h('p', { class: 'muted' }, t('Fark yok.')),
      pre.warnings.length ? h('details', {}, h('summary', {}, tn('{n} uyarı', pre.warnings.length)), h('ul', {}, ...pre.warnings.slice(0, 200).map((w) => h('li', {}, w)))) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', disabled: !pre.diffs.length, onclick: () => { resolve(true); close(); } }, t('Uygula'))));
  });
  if (!ok) return;
  const r = applyReconcile(pre, H);
  H.toast(t('PLCGERIOKU: {summary}{v}{v2}', { summary: describeSummary(r.summary), v: r.texts ? t(' · {texts} sayfa metni güncellendi', { texts: r.texts }) : '', v2: r.stale.length ? t(' · PLCSAYFA ile yenileyin: {stale}', { stale: r.stale.join(', ') }) : '' }));
}

// ---------------------------------------------------------------- PLCALARM

/** Projenin alarm kuralları (kayıtlı değilse varsayılan) */
export function alarmRulesOf(md) {
  const r = md?.vcPlcPages?.alarmRules;
  const n = Array.isArray(r) ? normalizeAlarmRules(r) : [];
  return n.length ? n : defaultAlarmRules();
}
/** Alarm listesi (testler de çağırır) */
export function runAlarms(H = getHost(), rules = null) {
  const md = modelDoc(H);
  const m = modelOf(md);
  return buildAlarms(m, { rules: rules || alarmRulesOf(md), devices: deviceIndex(md) });
}
/** Alarm kurallarını projeye yazar (tek geri alma adımı); null → varsayılana dön */
export function saveAlarmRules(md, rules) {
  const before = md.vcPlcPages ? structuredClone(md.vcPlcPages) : undefined;
  const st = normalizeState(md.vcPlcPages);
  if (rules && normalizeAlarmRules(rules).length) st.alarmRules = normalizeAlarmRules(rules); else delete st.alarmRules;
  const after = st;
  const had = !!md.vcPlcPages;
  const set = (s) => { // yalnız alarm kuralları: sayfa kilitlerinin adımı paftanın yığınındadır, arada değişmiş olabilir
    const now = normalizeState(md.vcPlcPages);
    if (s?.alarmRules) now.alarmRules = structuredClone(s.alarmRules); else delete now.alarmRules;
    if (had || now.pages.length || now.alarmRules) md.vcPlcPages = now; else delete md.vcPlcPages;
  };
  if (JSON.stringify(before?.alarmRules ?? null) === JSON.stringify(after.alarmRules ?? null)) return false;
  set(after);
  md.commit(t('PLCALARM: alarm kuralları'), [], { undo: () => set(before), redo: () => set(after), journal: { cmd: 'PLCALARM' } });
  md.dirty = true;
  return true;
}

async function alarmDialog() {
  const H = getHost(), { h } = H;
  const md = modelDoc(H);
  if (isEmptyModel(modelOf(md))) throw new Error(t('PLC modeli boş (PLCKART)'));
  let rulesText = JSON.stringify(alarmRulesOf(md), null, 1);
  const res = await sized(H, '980px', (f, resolve, close) => {
    const ta = h('textarea', { rows: 10, style: 'width:100%;font-family:monospace;font-size:11px' }); ta.value = rulesText;
    const out = h('div');
    const err = h('div', { class: 'muted' });
    let cur = null;
    const draw = () => {
      let rules = null;
      try { rules = normalizeAlarmRules(JSON.parse(ta.value)); err.textContent = tn('{n} kural', rules.length); } catch (e) { err.textContent = t('Kural tablosu okunamadı: {message}', { message: e.message }); rules = defaultAlarmRules(); }
      cur = { rules, ...buildAlarms(modelOf(md), { rules, devices: deviceIndex(md) }) };
      const ps = prioritySummary(cur.alarms);
      out.replaceChildren(h('p', {}, `${cur.alarms.length} alarm · ${Object.entries(ps).map(([k, v]) => `${k} ${v}`).join(' · ')}${cur.unmatched.length ? tn(' · kuralsız {n} etiket', cur.unmatched.length) : ''}`),
        h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', { class: 'grid', style: 'width:100%;font-size:11px' },
          h('tr', {}, ...[t('Alarm etiketi'), t('Adres'), t('Tür'), t('Koşul'), t('Öncelik'), t('Mesaj')].map((tt) => h('th', {}, tt))),
          ...cur.alarms.slice(0, 1000).map((a) => h('tr', {}, h('td', {}, a.tag), h('td', {}, a.address), h('td', {}, a.typeLabel), h('td', {}, a.cond), h('td', {}, a.priorityLabel), h('td', {}, a.message))))),
        cur.warnings.length ? h('details', {}, h('summary', {}, tn('{n} uyarı', cur.warnings.length)), h('ul', {}, ...cur.warnings.slice(0, 100).map((w) => h('li', {}, w)))) : '');
    };
    ta.oninput = () => { rulesText = ta.value; draw(); };
    draw();
    const done = (fmt) => { resolve({ fmt, rules: cur.rules, alarms: cur.alarms, text: ta.value }); close(); };
    f.append(h('h2', {}, t('PLC alarm listesi (PLCALARM)')),
      h('p', { class: 'muted' }, t('Kural tablosu (ilk eşleşen kazanır): G/Ç türü, sinyal türü ve sembol/açıklama deseni → alarmlar (HH/H/L/LL ayar değeri % ölçüm aralığı, sinyal hatası, durum, komut/geri bildirim uyuşmazlığı). Öncelik ve ayar değerleri proje kabulüdür; alarm rasyonalizasyonunda gözden geçirin (IEC 62682 kavramları).')),
      out, h('details', {}, h('summary', {}, t('Kural tablosu (JSON)')), ta, err,
        h('button', { class: 'btn small', type: 'button', onclick: () => { ta.value = JSON.stringify(normalizeAlarmRules(ALARM_RULES), null, 1); rulesText = ta.value; draw(); } }, t('Varsayılan kurallar'))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => done('save') }, t('Kuralları projeye kaydet')),
        h('button', { class: 'btn', type: 'button', onclick: () => done('csv') }, 'CSV'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => done('xlsx') }, 'XLSX')));
  });
  if (!res) return;
  const isDefault = JSON.stringify(res.rules) === JSON.stringify(defaultAlarmRules());
  if (res.fmt === 'save') { const ch = saveAlarmRules(md, isDefault ? null : res.rules); H.toast(ch ? t('Alarm kuralları projeye kaydedildi') : t('Alarm kuralları değişmedi')); return; }
  if (res.fmt === 'csv') await H.saveBlob(`${baseName(H)}_alarm.csv`, new Blob([alarmCsv(res.alarms)], { type: 'text/csv' }), 'text/csv', [{ name: t('CSV (Excel)'), extensions: ['csv'] }]);
  else await H.saveBlob(`${baseName(H)}_alarm.xlsx`, new Blob([alarmXlsx(res.alarms, res.rules)], { type: XLSX_MIME }), XLSX_MIME, [{ name: 'Excel', extensions: ['xlsx'] }]);
}

// ---------------------------------------------------------------- PLCMIMIK

/** Mimik SVG (testler de çağırır) */
export function runMimic(o = {}, H = getHost()) {
  const md = modelDoc(H);
  const m = modelOf(md);
  if (isEmptyModel(m)) throw new Error(t('PLC modeli boş (PLCKART)'));
  return mimicSvg(m, { title: o.title || tOut('{H} — PLC mimik', { H: baseName(H) }), flow: o.flow || null, devices: deviceIndex(md) });
}

async function mimicDialog() {
  const H = getHost(), { h } = H;
  if (isEmptyModel(modelOf(modelDoc(H)))) throw new Error(t('PLC modeli boş (PLCKART)'));
  const res = await sized(H, '620px', (f, resolve, close) => {
    const title = h('input', { value: tOut('{H} — PLC mimik', { H: baseName(H) }), style: 'width:100%' });
    const flowTa = h('textarea', { rows: 8, placeholder: t('[{"id":"TP1","label":"Tali pano","kind":"panel"},{"id":"P1","label":"Pompa 1","parent":"TP1","devices":["=AYD+TP1-M1"]}]'), style: 'width:100%;font-family:monospace;font-size:11px' });
    const err = h('div', { class: 'muted' });
    f.append(h('h2', {}, t('SCADA mimik SVG (PLCMIMIK)')),
      h('p', { class: 'muted' }, t('Etiketler (PLC sembolleri) cihazlarına göre gruplanır ve sade bir tek hat / proses hattına asılır. Her etiket data-tag / data-addr öznitelikli bir metindir; SCADA aracında bağlama bu özniteliklerle yapılır. İsterseniz akış (düğüm ağacı) JSON\'u verin.')),
      h('div', { class: 'prop-grid' }, h('label', {}, t('Başlık')), title),
      h('details', {}, h('summary', {}, t('Akış (isteğe bağlı JSON düğüm listesi)')), flowTa), err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          let flow = null;
          if (flowTa.value.trim()) { try { flow = JSON.parse(flowTa.value); if (!Array.isArray(flow)) throw new Error(t('dizi bekleniyor')); } catch (e) { err.textContent = t('Akış okunamadı: {message}', { message: e.message }); return; } }
          resolve({ title: title.value, flow }); close();
        } }, t('SVG kaydet'))));
  });
  if (!res) return;
  const r = runMimic(res, H);
  if (await H.saveBlob(`${baseName(H)}_mimik.svg`, new Blob([r.svg], { type: 'image/svg+xml' }), 'image/svg+xml', [{ name: 'SVG', extensions: ['svg'] }]) === null) return;
  H.toast(t('PLCMIMIK: {tags} etiket, {groups} grup{v}', { tags: r.tags, groups: r.groups, v: r.unbound ? t(' · {unbound} etiket akışa bağlanmadı', { unbound: r.unbound }) : '' }));
}

export const _internal = { PAGE, assignmentRows, allocate, commitModel };
