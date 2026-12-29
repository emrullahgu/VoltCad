// Kural motoru bağlantısı: komutlar, canlı denetim, yok sayma listesinin kalıcılığı (.vcad, proje, DXF XDATA).
// Saf mantık: src/rules.js + src/rules/*.js · Palet: src/ext/messages.js · Belge: docs/features/rules.md
//   KURALDENETIM, RULECHECK, CHECKRULES   tüm etkin paketleri çalıştırır, MESAJLAR paletini açar
//   MESAJLAR, MESSAGES                     bulgu paleti (süzgeç, yakınlaş/seç, yok say, CSV)
//   KURALCANLI, RULESLIVE                  canlı denetimi aç/kapat (sistem değişkeni RULELIVE: 0/1)
//   KURALLAR, RULES, RULEPACKS             paket / kural listesi: etkinleştir, kullanıcı JSON paketi yükle / kaldır
//   KURALYUKLE, RULELOAD                   kullanıcı JSON kural paketi yükler (.vcad içinde saklanır)
//   MESAJCSV, MESSAGESCSV                  bulguları CSV (Excel) olarak kaydeder
//   YOKSAYSIFIRLA, RULEIGNORERESET         yok sayma listesini temizler
import {
  registerCommand, registerAction, registerMenuItem, registerInit, registerCommitHook, registerNativeHook, registerXdataField,
  registerSysvar, getSysvar, setSysvar, extData, getHost, drawingName, onActiveDoc, registry,
} from '../ext-api.js';
import {
  evaluate, createContext, listPacks, getPack, registerPack, unregisterPack, parsePackJson, validatePack, findingsCsv, countFindings,
  newIgnoreStore, ignoreFinding, unignoreFinding, parseIgnoreStore, mergeIgnoreStores, ignoredCount, addIgnoreKeys, resolveRefs,
  sortFindings,
} from '../rules.js';
import { validUid } from '../uid.js';
import { dxfUidOptions } from '../uiddxf.js';
import { t, tn, tOut, N_, numLocale, getOutLang } from '../i18n.js';
import { nothingToCheck, emptyText } from '../verdict.js';
import { projSig, projectSaved } from '../resultwatch.js';
import { errorsOutsideReport } from '../rules/openerr.js';

const DEBOUNCE_MS = 600;

/** Oturum durumu (bulgular, son çalıştırma) — palet bunu okur */
export const R = { findings: [], counts: countFindings([]), errors: [], stats: null, at: null, ctx: null, everRun: false, stale: false, running: false, listeners: new Set() };
/** Bulgular değişince çağrılacak işlev (palet) → aboneliği kaldıran işlev */
export function onFindings(fn) { R.listeners.add(fn); return () => R.listeners.delete(fn); }
/** Çizim ya da proje girdisi denetimden sonra değişti: bulgular yeniden denetime dek işaretli gösterilir (denetim ertelenmiş ya da canlı kip kapalı olabilir) */
function markStale() { if (!R.everRun || R.stale) return; R.stale = true; updateBadge(); emit(); }
/** Eski bulguların yanına yazılan uyarı ('' : bulgular güncel) */
export const staleText = () => (R.stale ? t('Çizim ya da proje bu denetimden sonra değişti; bulgular eski') : '');
function emit() { for (const fn of [...R.listeners]) { try { fn(R); } catch (err) { console.warn('Mesaj paleti', err); } } }

// ---------------- belge kapsamlı ayarlar (yok sayma, kapalı paket / kural, kullanıcı paketleri) ----------------
const states = new WeakMap();
/** Belgenin kural durumu: {ignore, disabledPacks: Set, disabledRules: Set, userPacks: []} */
export function docState(doc) {
  if (!doc || typeof doc !== 'object') return { ignore: newIgnoreStore(), disabledPacks: new Set(), disabledRules: new Set(), userPacks: [] };
  let s = states.get(doc);
  if (!s) { s = { ignore: newIgnoreStore(), disabledPacks: new Set(), disabledRules: new Set(), userPacks: [], fresh: false, pendingIgn: [] }; states.set(doc, s); }
  if (s.pendingIgn.length) flushPendingIgn(s);
  return s;
}
/**
 * DXF XDATA "_ruleIgn" ile gelen, henüz depoya eklenmemiş kimlikler: nesnenin UID'si tembel okunur.
 * Eklentiler alfabetik yüklendiği için "_ruleIgn" alanının set'i "_uid" alanınınkinden (vcad2.js) önce çalışır;
 * o anda e.uid henüz geçici UID'dir. Kalıcı UID, durum ilk okunduğunda (yükleme olayı / denetim) alınır.
 */
function flushPendingIgn(s) {
  const list = s.pendingIgn;
  s.pendingIgn = [];
  let n = 0;
  for (const { e, v } of list) n += addIgnoreKeys(s.ignore, v, e?.uid);
  if (n || list.length) ignoreVer++;
}
/** Aynı belge nesnesine yeni dosya yüklenirken: önceki çizimin durumu bir kez temizlenir (fresh = bu yüklemede kuruldu) */
function freshState(doc) {
  const s = docState(doc);
  if (!s.fresh) { s.ignore = newIgnoreStore(); s.disabledPacks = new Set(); s.disabledRules = new Set(); s.userPacks = []; s.pendingIgn = []; s.fresh = true; }
  return s;
}
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
let ignoreVer = 0;
/** Yok sayma deposunu belge + proje (pano kapsamlı girdiler) birleşimi olarak döndürür */
export function ignoreStore(H = getHost()) {
  const st = docState(modelDoc(H)).ignore;
  const proj = projectIgnores(H);
  if (proj) mergeIgnoreStores(st, proj);
  return st;
}
/** Proje dosyasındaki (pano projesi) yok sayma girdileri: yalnız çizim nesnesine bağlı olmayan bulgular */
function projectIgnores(H = getHost()) {
  if (!H?.project?.()) return null;
  const x = extData('rules', { ignored: {} });
  return parseIgnoreStore({ items: x.ignored || {} });
}
function saveProjectIgnore(H, id, item) {
  if (!H?.project?.()) return;
  const x = extData('rules', { ignored: {} });
  x.ignored = x.ignored || {};
  if (item) x.ignored[id] = item; else delete x.ignored[id];
  try { H.saveProject?.(); } catch { /* yok say */ }
}

/** Bulguyu yok sayar (kalıcı) */
export function ignore(f, note = '') {
  const H = getHost();
  const st = ignoreStore(H);
  if (!ignoreFinding(st, f, note)) { H?.toast?.(t('Yok sayma listesi dolu'), true); return false; }
  if (!f.refs.uids.length) saveProjectIgnore(H, f.id, st.items[f.id]);
  ignoreVer++;
  f.state = 'ignored';
  sortFindings(R.findings); R.counts = countFindings(R.findings);
  markDirty(H);
  emit();
  return true;
}
/** Yok saymayı geri alır */
export function unignore(f) {
  const H = getHost();
  const st = ignoreStore(H);
  for (const id of [f.id, f.oldId]) if (id) { unignoreFinding(st, id); saveProjectIgnore(H, id, null); }
  ignoreVer++;
  if (f.state === 'ignored') f.state = 'open';
  sortFindings(R.findings); R.counts = countFindings(R.findings);
  markDirty(H);
  emit();
}
/** Tüm yok saymaları temizler; temizlenen sayı */
export function clearIgnores() {
  const H = getHost();
  const st = docState(modelDoc(H)).ignore;
  const n = ignoredCount(st);
  st.items = {};
  if (H?.project?.()) { const x = extData('rules', { ignored: {} }); x.ignored = {}; try { H.saveProject?.(); } catch { /* yok say */ } }
  ignoreVer++;
  for (const f of R.findings) if (f.state === 'ignored') f.state = 'open';
  sortFindings(R.findings); R.counts = countFindings(R.findings);
  markDirty(H);
  emit();
  return n;
}
/** Belgeyi kaydedilmemiş olarak işaretler (yalnız .vcad/DXF'e yazılacak ayar değişince) */
function markDirty(H) { const m = modelDoc(H); if (m && typeof m === 'object') m.dirty = true; }

// ---------------- paketler ----------------
/** Belgedeki kullanıcı paketlerini kaydeder (yerleşik kimliklerle çakışan atlanır) */
function installUserPacks(doc) {
  for (const p of listPacks()) if (p.user) unregisterPack(p.id);
  const out = [];
  for (const p of docState(doc).userPacks) {
    const cur = getPack(p.id);
    if (cur?.builtin) continue;
    try { registerPack({ ...p, user: true }, { allowCode: false }); out.push(p.id); } catch (err) { console.warn('Kullanıcı kural paketi', err); }
  }
  return out;
}
/** JSON metninden paket ekler/değiştirir → {ok, pack?, errors} */
export function addUserPack(text, doc = modelDoc()) {
  const { pack, errors } = parsePackJson(text);
  if (!pack) return { ok: false, errors };
  const cur = getPack(pack.id);
  if (cur?.builtin) return { ok: false, errors: [t('"{id}" yerleşik paket kimliğidir; başka bir id seçin', { id: pack.id })] };
  const st = docState(doc);
  const clean = JSON.parse(JSON.stringify(pack));
  st.userPacks = st.userPacks.filter((p) => p.id !== clean.id).concat([clean]);
  installUserPacks(doc);
  markDirty(getHost());
  return { ok: true, pack: clean, errors: [] };
}
export function removeUserPack(id, doc = modelDoc()) {
  const st = docState(doc);
  const n = st.userPacks.length;
  st.userPacks = st.userPacks.filter((p) => p.id !== id);
  installUserPacks(doc);
  if (n !== st.userPacks.length) markDirty(getHost());
  return n !== st.userPacks.length;
}
export function setPackEnabled(id, on, doc = modelDoc()) {
  const st = docState(doc);
  if (on) st.disabledPacks.delete(id); else st.disabledPacks.add(id);
  markDirty(getHost());
}
export function setRuleEnabled(code, on, doc = modelDoc()) {
  const st = docState(doc);
  if (on) st.disabledRules.delete(code); else st.disabledRules.add(code);
  markDirty(getHost());
}

// ---------------- .vcad ----------------
/** .vcad belge verisi (boşsa undefined → yazılmaz) */
export function saveNative(doc) {
  if (!states.has(doc)) return undefined;
  const s = docState(doc);
  const items = s.ignore.items;
  if (!Object.keys(items).length && !s.disabledPacks.size && !s.disabledRules.size && !s.userPacks.length) return undefined;
  return { v: 1, ignored: items, disabledPacks: [...s.disabledPacks], disabledRules: [...s.disabledRules], userPacks: s.userPacks };
}
export function loadNative(doc, data) {
  const s = docState(doc);
  s.fresh = true;
  s.ignore = parseIgnoreStore(data ? { items: data.ignored } : null);
  s.disabledPacks = new Set(Array.isArray(data?.disabledPacks) ? data.disabledPacks.map(String).slice(0, 100) : []);
  s.disabledRules = new Set(Array.isArray(data?.disabledRules) ? data.disabledRules.map(String).slice(0, 1000) : []);
  s.userPacks = (Array.isArray(data?.userPacks) ? data.userPacks : []).filter((p) => !validatePack(p, { allowCode: false }).length).slice(0, 20);
  ignoreVer++;
  installUserPacks(doc);
}
registerNativeHook({ key: 'rules', save: (doc) => saveNative(doc), load: (doc, data) => loadNative(doc, data) });

// ---------------- DXF: nesneye bağlı yok saymalar (VOLTCAD XDATA "_ruleIgn") ----------------
let uidCache = { ver: -1, doc: null, map: null };
function uidKeys(doc) {
  if (uidCache.ver !== ignoreVer || uidCache.doc !== doc) {
    const map = new Map();
    for (const [id, v] of Object.entries(docState(doc).ignore.items)) for (const u of v.uids || []) { const a = map.get(u) || []; a.push(id); map.set(u, a); }
    uidCache = { ver: ignoreVer, doc, map };
  }
  return uidCache.map;
}
registerXdataField({
  key: '_ruleIgn', label: t('Yok sayılan kural bulguları'),
  get: (e, doc) => {
    const m = modelDoc() || doc;
    // DXFUID 0: UID yazılmaz → yeniden açılışta nesne yeni UID alır, kayıtlı kimlik hiçbir bulguyla eşleşemez
    if (!dxfUidOptions.enabled || !states.has(m) || !validUid(e?.uid)) return '';
    const ids = uidKeys(m).get(e.uid);
    if (!ids?.length) return '';
    let s = '';
    for (const id of ids) { if (s.length + id.length + 1 > 250) break; s += (s ? ';' : '') + id; }
    return s;
  },
  set: (e, v, doc) => { const s = freshState(doc); if (typeof v === 'string' && v) s.pendingIgn.push({ e, v }); },
});

// ---------------- değerlendirme ----------------
/** Etkin değerlendirme seçenekleri (belge ayarları + yok sayma) */
export function evalOptions(H = getHost()) {
  const s = docState(modelDoc(H));
  return { disabledPacks: s.disabledPacks, disabledRules: s.disabledRules, ignored: ignoreStore(H), prev: R.findings };
}
/** Denetimi çalıştırır; sonuç R'ye yazılır */
const drawingOpen = () => { const em = globalThis.document?.getElementById?.('empty'); return !em || em.classList.contains('hidden'); };
export function runCheck({ quiet = false } = {}) {
  const H = getHost();
  if (!H) return R;
  if (!drawingOpen()) { // başlangıç ekranı: bellekteki pano projesi önceki çizimindir, bulguları bu ekranda gösterilmez; çizim açılınca denetlenir
    R.findings = []; R.counts = countFindings([]); R.errors = []; R.stats = null; R.ctx = null; R.at = null; R.empty = true;
    R.everRun = R.stale = isLive();
    updateBadge(); emit();
    return R;
  }
  R.running = true;
  try {
    const ctx = createContext({ doc: modelDoc(H), project: H.project?.() || null });
    const res = evaluate(ctx, evalOptions(H));
    R.findings = res.findings; R.counts = res.counts; R.errors = res.errors; R.stats = res.stats; R.ctx = ctx;
    R.empty = nothingToCheck(modelDoc(H), H.project?.() || null);
    R.at = new Date(); R.everRun = true; R.stale = false; checkedSig = projSig();
  } catch (err) {
    console.error(err);
    R.errors = [{ pack: null, rule: null, message: String(err?.message || err) }];
    if (!quiet) H.toast?.(t('Kural denetimi: {msg}', { msg: err.message }), true);
  } finally { R.running = false; }
  updateBadge();
  emit();
  return R;
}
/**
 * Elektrik hesap raporunun kapsamına girmeyen açık hatalar (src/elreport.js). Güncel denetim varsa onun sonucu kullanılır, kurallar ikinci kez
 * çalışmaz; hiç denetlenmemiş projede yalnız bu iş için değerlendirilir (canlı denetim başlatılmaz).
 */
registry.openErrors = () => {
  const H = getHost(), P = H?.project?.() || null;
  if (!H) return [];
  if (R.everRun) { if (R.stale) { cancelSchedule(); runCheck({ quiet: true }); } return errorsOutsideReport(R.findings, P); }
  return errorsOutsideReport(evaluate(createContext({ doc: modelDoc(H), project: P }), evalOptions(H)).findings, P);
};
/** Bulgunun çizim başvuruları (pano/devre bulgularında bağlantı grafiğinden tembel) */
export function findingEnts(f) { return resolveRefs(f, R.ctx); }

/** SEVERITY_TR (src/rules.js) değerlerinin işaretli kopyası: arayüzde t() ile gösterilir */
const SEV_LABEL = { error: N_('Hata'), dimfail: N_('Boyut yetersiz'), warning: N_('Uyarı'), info: N_('Bilgi'), unchecked: N_('Kontrol edilemedi') };
const SEV_COUNT = { error: N_('{n} hata'), dimfail: N_('{n} boyut yetersiz'), warning: N_('{n} uyarı'), info: N_('{n} bilgi'), unchecked: N_('{n} kontrol edilemedi') };
const sevLabel = (k) => (SEV_LABEL[k] ? t(SEV_LABEL[k]) : k || '');

export function summaryText(c = R.counts, { stale = true } = {}) {
  const parts = [];
  for (const k of ['error', 'dimfail', 'warning', 'info', 'unchecked']) if (c[k]) parts.push(tn(SEV_COUNT[k], c[k]));
  if (R.everRun && !R.at) return t('Henüz denetlenmedi');
  const s = parts.length ? parts.join(', ') : R.empty ? emptyText() : t('açık bulgu yok');
  return stale && R.stale ? `${s} — ${staleText()}` : s;
}

/** Mesajlar sekmesi düğmesinde açık hata/uyarı sayısı */
function updateBadge() {
  if (typeof document === 'undefined') return;
  const b = document.querySelector('.tab[data-tab="x-messages"]');
  if (!b) return;
  const n = (R.counts.error || 0) + (R.counts.dimfail || 0) + (R.counts.warning || 0);
  b.textContent = (n ? t('Mesajlar ({n})', { n }) : t('Mesajlar')) + (R.stale ? ' …' : '');
  b.title = summaryText();
}

// ---------------- canlı denetim ----------------
registerSysvar('RULELIVE', {
  init: 1, type: 'int', desc: t('Kural denetimi canlı mı (1: her değişiklikten sonra gecikmeli yeniden denetim, 0: yalnız KURALDENETIM ile)'),
  normalize: (v) => { const n = Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error(t('RULELIVE 0 ya da 1 olmalı')); return n; },
  onChange: (v) => { try { if (typeof globalThis.localStorage !== 'undefined') globalThis.localStorage.setItem('voltcad.rulelive', String(v)); } catch { /* yok say */ } if (v) schedule(); },
});
try { const v = globalThis.localStorage?.getItem('voltcad.rulelive'); if (v === '0') setSysvar('RULELIVE', 0); } catch { /* yok say */ }
export const isLive = () => getSysvar('RULELIVE', 1) === 1;

let timer = 0;
/** Denetim ana iş parçacığını tutar: son denetim uzun sürdüyse art arda düzenlemenin arasına girmemesi için daha uzun ara beklenir (süresinin 4 katı, en çok 15 sn) */
export const liveDelay = (last = R.stats?.ms) => (last > 300 ? Math.min(15000, Math.max(DEBOUNCE_MS, 4 * last)) : DEBOUNCE_MS);
/** Gecikmeli yeniden denetim (canlı kip; yalnız denetim en az bir kez çalıştıysa) */
export function schedule(ms = liveDelay()) {
  markStale();
  if (!isLive() || !R.everRun) return false;
  clearTimeout(timer);
  timer = setTimeout(() => { timer = 0; try { runCheck({ quiet: true }); } catch (err) { console.warn('Canlı kural denetimi', err); } }, ms);
  return true;
}
export function cancelSchedule() { clearTimeout(timer); timer = 0; }
registerCommitHook(() => { schedule(); });
// Pano projesi çizim işlemi olmadan da değişir (PANO ve hesap pencereleri): kayıtta içerik son denetimdekinden farklıysa bulgular eskidir (src/main.js savePanel)
let checkedSig = null;
registry.rulesProject = () => { for (const f of projectSaved) f(); return R.everRun && projSig() !== checkedSig ? schedule() : false; };
/** Proje dışındaki hesap girdisi değişti (src/ext/sweeptray.js) */
registry.rulesSchedule = () => schedule();

registerInit((H) => {
  const m = H?.modelDoc;
  if (m && typeof m.on === 'function') {
    onActiveDoc((k, info, m) => {
      if (k !== 'load') return;
      // yeni çizim: önceki bulgular "düzeldi" sayılmamalı
      cancelSchedule();
      R.findings = []; R.counts = countFindings([]); R.ctx = null; R.at = null; R.stale = R.everRun;
      // .vcad yerel kancası ya da DXF XDATA bu yüklemede durumu kurmadıysa önceki çizimin ayarları temizlenir
      if (!info?.switch) { freshState(m).fresh = false; installUserPacks(m); }
      ignoreVer++;
      updateBadge(); emit();
      schedule(50);
    }, H);
  }
});

// ---------------- komutlar ----------------
registerCommand(['KURALDENETIM', 'KURALDENETİM', 'RULECHECK', 'CHECKRULES'], 'rulecheck');
registerCommand(['MESAJLAR', 'MESSAGES', 'MESAJ'], 'messages');
registerCommand(['KURALCANLI', 'RULESLIVE'], 'ruleslive');
registerCommand(['KURALLAR', 'RULES', 'RULEPACKS', 'KURALPAKET'], 'rulepacks');
registerCommand(['KURALYUKLE', 'KURALYÜKLE', 'RULELOAD'], 'ruleload');
registerCommand(['MESAJCSV', 'MESSAGESCSV'], 'messagescsv');
registerCommand(['YOKSAYSIFIRLA', 'RULEIGNORERESET'], 'ruleignorereset');

registerAction('rulecheck', (ed) => {
  const r = runCheck();
  showMessages();
  ed?.app?.message?.(t('Kural denetimi: {summary}', { summary: summaryText(r.counts) }) + (r.counts.ignored ? t(' · {ignored} yok sayıldı', { ignored: r.counts.ignored }) : '') + (r.errors.length ? tn(' · {n} kural çalışmadı', r.errors.length) : ''), (r.counts.error || 0) > 0);
});
registerAction('messages', () => { if (!R.everRun) runCheck(); showMessages(); });
registerAction('ruleslive', (ed) => {
  const v = isLive() ? 0 : 1;
  setSysvar('RULELIVE', v);
  if (v && !R.everRun) runCheck();
  emit();
  ed?.app?.message?.(v ? t('Canlı kural denetimi AÇIK (RULELIVE = 1)') : t('Canlı kural denetimi KAPALI (RULELIVE = 0) — KURALDENETIM ile çalıştırın'));
});
registerAction('messagescsv', () => exportCsv());
registerAction('ruleload', () => guard(loadPackDialog));
registerAction('rulepacks', () => guard(packsDialog));
registerAction('ruleignorereset', (ed) => {
  const n = clearIgnores();
  ed?.app?.message?.(n ? tn('{n} yok sayma kaldırıldı', n) : t('Yok sayılan bulgu yok'));
});
registerMenuItem({ label: t('Kural denetimi — KURALDENETIM'), kbd: 'KURALDENETIM', run: () => getHost().editor.run('rulecheck') });
registerMenuItem({ label: t('Mesajlar paleti — MESAJLAR'), run: () => getHost().editor.run('messages') });
registerMenuItem({ label: t('Kural paketleri — KURALLAR'), run: () => getHost().editor.run('rulepacks') });

function guard(fn) {
  const H = getHost();
  return Promise.resolve().then(fn).catch((err) => { console.error(err); H?.toast?.(t('Kural motoru: {msg}', { msg: err.message }), true); });
}
/** Mesajlar sekmesini öne getirir */
export function showMessages() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-messages"]');
  if (b) b.click(); else emit();
}
const fileBase = () => String(drawingName() || 'cizim').replace(/\.[^.]+$/, '') || 'cizim';
/** Bulguları CSV olarak kaydeder (list verilmezse tümü) */
export function exportCsv(list = null) {
  const H = getHost();
  if (!R.everRun || (R.stale && !list)) runCheck();
  const rows = list || R.findings;
  const text = findingsCsv(rows, { title: tOut('VoltCAD kural denetimi — {name}', { name: fileBase() }), date: new Date().toLocaleString(numLocale(getOutLang())) });
  H.saveBlob(`${fileBase()}-mesajlar.csv`, text, 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
  return rows.length;
}

function pickFile(accept) {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, text: await f.text() }); };
    i.click();
  });
}
/** Kullanıcı JSON paketi yükler */
export async function loadPackDialog(file = null) {
  const H = getHost();
  const f = file || await pickFile('.json,application/json');
  if (!f) return null;
  if (String(f.text).length > 2_000_000) { H.toast(t('Kural paketi çok büyük (en çok 2 MB)'), true); return null; }
  const r = addUserPack(f.text);
  if (!r.ok) { H.toast(t('Kural paketi yüklenemedi: {v}', { v: r.errors.slice(0, 3).join('; ') }), true); return r; }
  H.toast(tn('"{name}" paketi yüklendi ({n} kural)', r.pack.rules.length, { name: r.pack.name || r.pack.id }));
  if (R.everRun) runCheck();
  return r;
}

/** Paket / kural listesi diyaloğu */
async function packsDialog() {
  const H = getHost(), { h } = H;
  const doc = modelDoc(H);
  const st = docState(doc);
  return H.openDlg((f, resolve, close) => {
    const end = () => { resolve(null); close(); if (R.everRun) runCheck(); };
    const body = h('div', { style: 'max-height:60vh;overflow:auto' });
    const draw = () => {
      body.replaceChildren();
      for (const p of listPacks()) {
        const on = !st.disabledPacks.has(p.id) && p.enabled !== false;
        const head = h('div', { class: 'row', style: 'gap:6px;align-items:center;margin-top:6px' },
          h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: on, onchange: (e) => { setPackEnabled(p.id, e.target.checked, doc); draw(); } }), h('b', {}, p.name || p.id)),
          h('span', { class: 'muted' }, `${p.id} · ${p.user ? t('kullanıcı') : t('yerleşik')} · ${tn('{n} kural', '{n} kural', p.rules.length)}`),
          p.user ? h('button', { class: 'btn small', type: 'button', onclick: () => { removeUserPack(p.id, doc); draw(); } }, t('Kaldır')) : '',
          h('button', { class: 'btn small', type: 'button', title: t('Paketi JSON olarak indir (işlev içeren kurallar yalnız tanım olarak yazılır)'), onclick: () => H.saveBlob(`${p.id}.voltcad-rules.json`, packJson(p), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, 'JSON'));
        const rows = p.rules.map((r) => h('tr', {},
          h('td', { style: 'width:1%' }, h('input', { type: 'checkbox', disabled: !on, checked: !st.disabledRules.has(r.code) && r.enabled !== false, onchange: (e) => setRuleEnabled(r.code, e.target.checked, doc) })),
          h('td', { style: 'white-space:nowrap' }, r.code),
          h('td', {}, sevLabel(r.severity)),
          h('td', { style: 'white-space:normal' }, r.title || r.fix || ''),
          h('td', { class: 'muted', style: 'white-space:normal' }, r.clause || '')));
        body.append(head, p.desc ? h('div', { class: 'muted' }, p.desc) : '', h('table', { class: 'count-table' }, h('tbody', {}, ...rows)));
      }
    };
    draw();
    f.append(
      h('h2', {}, t('Kural paketleri')),
      body,
      h('p', { class: 'note' }, t('Yok sayılan bulgu: {H}. Paket ve kural seçimleri, kullanıcı paketleri ve yok saymalar .vcad dosyasında saklanır; nesneye bağlı yok saymalar DXF\'te nesnenin VOLTCAD XDATA\'sına da yazılır.', { H: ignoredCount(ignoreStore(H)) })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => { await guard(() => loadPackDialog()); draw(); } }, t('JSON paket yükle…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { clearIgnores(); draw(); } }, t('Yok saymaları temizle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: end }, t('Kapat'))));
  });
}
/** Paketi JSON'a çevirir (işlevler atlanır; check kuralları "check": "js" olarak işaretlenir) */
export function packJson(p) {
  const rules = p.rules.map((r) => {
    const o = {};
    for (const [k, v] of Object.entries(r)) if (typeof v !== 'function') o[k] = v;
    if (typeof r.check === 'function') o.check = 'js';
    if (typeof r.message === 'function') o.message = '(js)';
    return o;
  });
  return JSON.stringify({ id: p.id, name: p.name, version: p.version, desc: p.desc, source: p.source, rules }, null, 2);
}
