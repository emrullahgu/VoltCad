// İşlem günlüğü + yerel adlandırılmış sürümler — kayıtlar ve arayüz ("Geçmiş" sekmesi).
// Saf mantık: src/ops.js (İşlem API v1), src/journal.js (günlük), src/versions.js (sürümler), src/histstore.js (depo, gzip).
//   SURUM, SÜRÜM, SNAPSHOT, VERSIONSAVE              adlandırılmış sürüm kaydet (diyalog)
//   -SURUM, -SÜRÜM, -SNAPSHOT                        komut satırı / betik: [?/Kaydet(S)/Geri yükle(R)/Sil(D)]
//   GECMIS, GEÇMİŞ, HISTORY, VERSIONS, SURUMLER      Geçmiş paleti (sürümler + günlük)
//   GUNLUK, GÜNLÜK, JOURNAL, OPLOG                   Geçmiş paleti, günlük bölümü
//   -GUNLUK, -GÜNLÜK, -JOURNAL                       [Aç(ON)/Kapat(OFF)/Kullanıcı(U)/Dışa aktar(E)/Temizle(C)]
// Sistem değişkenleri: VCJOURNAL (1/0 günlük açık/kapalı), LOGINNAME (salt okunur; -GUNLUK → U ile değişir).
// DOM'a yalnız çalışma anında (getHost() hazırken) dokunulur.
import { CAD_SANS } from '../fontstack.js';
import {
  registerCommand, registerAction, registerTool, registerMenuItem, registerTab, registerInit, registerSysvar, registerCommitHook, registerNativeHook,
  registry, setSysvar, getHost, onActiveDoc,
} from '../ext-api.js';
import { applyOps, makeVarAdapter, describe } from '../ops.js';
import { Journal, entryText, exportJournal } from '../journal.js';
import { idbStore, memoryStore } from '../histstore.js';
import { formatBytes as formatBytesTr } from '../undomem.js';
import { saveVersion, listVersions, listVersionsFor, sameFileOtherKey, loadVersion, deleteVersion, renameVersion, setApproval, versionStamp, diffToOps, diffSets, defaultVersionName, checkVersionName, guardApprovedName } from '../versions.js';
import { planRest } from '../versionrest.js';
import { CadDocument } from '../document.js';
import { t, tn, tc, numLocale } from '../i18n.js';
import { parseStyles } from '../textltype.js';
import { encodeVcad } from '../vcadfile.js';
import { ensureUid } from '../uid.js';
import { currentPath, samePath } from '../checkout.js';
import { forView } from '../infline.js'; // XLINE / RAY
import { peekModelView } from '../layout/spaceview.js';
import { vcadCurrent, layerNamed } from '../props/current.js';

// ---------------- Tercihler (tarayıcıda) ----------------
const PREF = { user: 'voltcad.user', on: 'voltcad.journal' };
const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const pref = (k, d) => { try { return ls()?.getItem(k) ?? d; } catch { return d; } };
const setPref = (k, v) => { try { ls()?.setItem(k, v); } catch { /* yok say */ } };

// ---------------- Depo (IndexedDB; yoksa bellek) ----------------
let volatile = false;
let storeP = null;
function resolveStore() {
  if (storeP) return storeP;
  storeP = (async () => {
    if (typeof globalThis.indexedDB === 'undefined') { volatile = true; return memoryStore(); }
    const s = idbStore();
    try { await s.keys('versions', 'm/'); return s; } catch (err) {
      console.warn('Geçmiş deposu açılamadı, bellek kullanılıyor', err);
      volatile = true;
      return memoryStore();
    }
  })();
  return storeP;
}
/** Günlüğe hemen verilebilen, depo hazır olunca ona yönlenen tembel depo */
const lazyStore = Object.fromEntries(['put', 'get', 'del', 'keys', 'list'].map((m) => [m, async (...a) => (await resolveStore())[m](...a)]));

// ---------------- Günlük ----------------
export const journal = new Journal({ store: lazyStore, user: pref(PREF.user, '') || t('kullanıcı') });
journal.enabled = pref(PREF.on, '1') !== '0';

registerSysvar('VCJOURNAL', {
  init: journal.enabled ? 1 : 0, type: 'int', desc: t('İşlem günlüğü (1 açık, 0 kapalı)'),
  normalize: (v) => { const n = Number(v); if (n !== 0 && n !== 1) throw new Error(t('VCJOURNAL 0 ya da 1 olmalı')); return n; },
  onChange: (v) => { journal.enabled = !!v; setPref(PREF.on, v ? '1' : '0'); },
});
registerSysvar('LOGINNAME', { init: journal.user, type: 'string', desc: t('Kullanıcı adı (günlük ve sürümlerde; -GUNLUK → Kullanıcı ile değişir)'), readOnly: true });
function setUser(name) {
  const s = String(name ?? '').trim();
  if (!s || s.length > 64 || /[\u0000-\u001f]/.test(s)) throw new Error(t('Kullanıcı adı 1–64 karakter olmalı'));
  journal.user = s;
  setPref(PREF.user, s);
  if (registry.sysvars.LOGINNAME) registry.sysvars.LOGINNAME.value = s;
  return s;
}

const H = () => getHost();
const mdoc = () => H()?.modelDoc || H()?.doc;
const docKey = () => { const d = mdoc(); return d ? ensureUid(d) : ''; };
const docName = () => H()?.app?.fileName || mdoc()?.name || '';
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };

/** Değişikliğin ait olduğu alan: 'model' ya da pafta adı; belge bu çizime ait değilse null (geçici belgeler kaydedilmez) */
function spaceOf(doc) {
  const m = mdoc();
  if (!m) return null;
  if (doc === m) return 'model';
  const L = (m.layouts || []).find((x) => x._doc === doc);
  return L ? t('pafta: {name}', { name: L.name }) : null;
}

registerCommitHook(({ doc, kind, op }) => {
  if (mdoc()?.vcVersion) refreshPalette(); // "kaydedilmemiş değişiklik" notu günlük kapalıyken de güncel kalır
  if (!journal.enabled || !H()) return;
  const space = spaceOf(doc);
  if (!space) return;
  const ed = H().editor;
  journal.record({
    kind, op, space, docKey: docKey(), docName: docName(),
    // uzak adım (ortak çalışma) yerel aracın komutu değildir
    cmd: op?.hooks?.journal?.cmd || (kind === 'remote' ? null : ed?.tool?.name || ed?.lastCommand) || null,
  });
});

// ---------------- Açılan .vcad'in sürüm bilgisi ----------------
let stamped = null; // yükleme kancasının bilgisini yeni yazdığı belge: DWG / DXF açılınca önceki dosyanın bilgisi kalmaz
registerNativeHook({
  key: 'version',
  save: (doc) => (doc.vcVersion ? { ...doc.vcVersion, derived: true } : undefined), // yeniden kaydedilen dosya artık onaylanan sürümün kendisi sayılmaz
  load: (doc, data) => { stamped = doc; doc.vcVersion = typeof data?.name === 'string' && data.name ? data : null; },
});
/** Çizim dosyasına yazıldı (src/tabs/manager.js saved): açık çizim de artık sürümün kendisi değil, ondan türetilmiştir */
registry.fileSaved = (doc) => { if (doc?.vcVersion) doc.vcVersion = { ...doc.vcVersion, derived: true }; refreshPalette(); };
/** Dosyanın hangi sürümden geldiği (yoksa '') */
export function fileVersionText(v) {
  if (!v) return '';
  const day = (x) => new Date(x).toLocaleDateString(numLocale()), p = { name: v.name, date: day(v.t), by: v.approved?.by || '', when: v.approved ? day(v.approved.t) : '' };
  if (v.derived) return v.approved ? t('Bu dosya onaylı "{name}" sürümünden türetildi ve sonradan yeniden kaydedildi: içeriği onaylanan hâlden farklı olabilir (onay: {by}, {when}).', p) : t('Bu dosya "{name}" sürümünden ({date}) türetildi ve sonradan yeniden kaydedildi.', p);
  return v.approved ? t('Bu dosya onaylı sürüm: "{name}" (onay: {by}, {when}). Yeniden kaydedilirse onaylı sürümden türetilmiş sayılır.', p) : t('Bu dosya "{name}" sürümünün kopyası ({date}).', p);
}

// ---------------- Sürüm işlemleri ----------------
function snapshotNative() {
  const h = H(), d = mdoc();
  return d.toNative({ panels: h.project?.() ?? null, ucs: (h.editor?.modelUcs ? h.editor.modelUcs() : h.editor?.ucs) ?? null, view: h.renderer ? peekModelView(h.renderer) : null, current: h.editor ? vcadCurrent(h.editor) : undefined, app: 'VoltCAD', saved: new Date().toISOString() });
}

async function saveNamed(name, desc = '') {
  const d = mdoc();
  if (!d) throw new Error(t('Çizim yok'));
  const store = await resolveStore();
  const all = await listVersionsFor(store, docKey(), docName()), nm = name && String(name).trim() ? checkVersionName(name) : defaultVersionName(all);
  guardApprovedName(all, nm);
  const m = await saveVersion(store, snapshotNative(), { name: nm, desc, user: journal.user, fileName: docName(), filePath: currentPath(H()?.app), docKey: docKey(), journalSeq: journal.seq });
  journal.add({ kind: 'version', label: `${m.name} kaydedildi`, cmd: 'SURUM', docKey: m.docKey, docName: docName() });
  refreshPalette();
  return m;
}

async function findVersion(nameOrId) {
  const all = await listVersionsFor(await resolveStore(), docKey(), docName()), own = (m) => m.docKey === docKey();
  const list = [...all.filter(own), ...all.filter((m) => !own(m))]; // çizimin kendi sürümü, aynı adlı dosyanınkinden önce gelir
  const q = String(nameOrId ?? '').trim();
  return list.find((m) => m.id === q) || list.find((m) => m.name === q) || list.find((m) => m.name.toLocaleLowerCase('tr') === q.toLocaleLowerCase('tr')) || null;
}

/** Sürümün kaydedildiği dosyanın yeri (biliniyorsa) ve bu çizimden başka bir yerde olup olmadığı */
const elsewhere = (m) => { const p = currentPath(H()?.app); return !!(m.filePath && p && !samePath(m.filePath, p)); };
const whereText = (m) => ` ${t('Kaydedildiği tarih: {date}.', { date: fmtT(m.t) })}${m.filePath ? ` ${t('Yeri: {path}', { path: m.filePath })}` : ''}`;

/** Düzenleyicide duran, .vcad'e yazılan ayarlar (snapshotNative): geri yükleme bunları da geri getirir (src/versionrest.js live) */
function liveOf(h, d) {
  const ed = h.editor;
  if (!ed) return [];
  const current = (v) => {
    const n = layerNamed(d, v?.layer);
    if (n && !d.layers.get(n).frozen) ed.currentLayer = n;
    ed.currentColor = v?.color ?? 256;
    if (ed.app) ed.app.textHeight = v?.textSize > 0 ? v.textSize : null;
    h.renderLayers?.();
  };
  const ucs = (v) => { if (ed.app?.inLayout) ed.ucsOf?.set(d, v); else ed.setUcs?.(v); };
  return [{ key: 'current', label: t('geçerli katman, renk ve yazı yüksekliği'), now: vcadCurrent(ed), put: current },
    ...(ed.modelUcs ? [{ key: 'ucs', label: 'UCS', now: ed.modelUcs(), put: ucs }] : [])];
}

/** Sürümü YENİ BİR DEĞİŞİKLİK olarak geri yükler (tek geri alma adımı) */
async function restoreVersion(meta, { ask = true } = {}) {
  const h = H(), d = mdoc();
  if (h.app?.inLayout) { msg(t('Sürüm geri yüklemek için Model sekmesine geçin'), true); return false; }
  if (meta.docKey && meta.docKey !== docKey()) {
    // ad eşleşmesi aynı dosya demek değildir: -SURUM komutu da sorar
    if (sameFileOtherKey(meta, docKey(), docName()) && !elsewhere(meta)) {
      if (!(await h.confirm(t('Aynı adlı dosyanın sürümü'), `${t('"{name}" bu çizimle aynı adlı bir dosyada ({fileName}) kaydedilmiş. Bu dosyanın önceki bir açılışı olabilir, aynı adlı başka bir çizim de olabilir. Uygulanırsa çizimdeki tüm nesneler silinir, sürümdekiler eklenir; U ile geri alınır.', { name: meta.name, fileName: meta.fileName })}${whereText(meta)}`, t('Uygula')))) return false;
    } else if (!(await h.confirm(t('Başka çizimin sürümü'), t('"{name}" başka bir çizime ({fileName}) ait. Yine de bu çizime uygulansın mı? UID\'ler eşleşmeyeceği için çizim büyük ölçüde değişir.', { name: meta.name, fileName: meta.fileName || t('adsız') }) + whereText(meta), t('Uygula')))) return false;
  }
  const native = await loadVersion(await resolveStore(), meta.id);
  registry.sideState?.settle(d); // henüz adımı olmayan katman / ayar / pano değişikliği kendi adımında kalır
  const { ops, stats } = diffToOps(d, native);
  const rest = planRest(d, native, { live: liveOf(h, d), project: h.project?.() ?? null, setProject: (p) => { if (h.setProject) h.setProject(p); else h.saveProject?.(); registry.projectRestored?.(); } });
  const noteOf = (l) => (l.length ? t(' Geri yüklenmeyen bölümler: {scope}.', { scope: l.join(', ') }) : ''), note = noteOf(rest.left);
  const sum = t('+{add} eklenecek, ~{mod} değişecek, −{del} silinecek{layers}{blocks}{vars}', { add: stats.add, mod: stats.mod, del: stats.del, layers: stats.layers ? tn(', {n} katman', stats.layers) : '', blocks: stats.blocks ? tn(', {n} blok', stats.blocks) : '', vars: stats.vars ? tn(', {n} değişken', stats.vars) : '' });
  const also = rest.parts.length ? t(' Çizimle birlikte sürümdeki hâline dönecek bölümler: {parts}. Bunlarda sürümden sonra yaptığınız değişiklikler kaldırılır.', { parts: rest.parts.join(', ') }) : '';
  if (ask && !(await h.confirm(t('Sürümü geri yükle'), t('"{name}" ({date}) geri yüklenecek: {sum}.{also} Hepsi tek değişikliktir; U / Ctrl+Z ile geri alınabilir.{note}', { name: meta.name, date: new Date(meta.t).toLocaleString(numLocale()), sum, also, note }), t('Geri yükle')))) return false;
  const label = t('Sürüme dön: {name}', { name: meta.name });
  const r = applyOps(d, ops, { label, cmd: 'GECMIS', vars: makeVarAdapter(d, registry.sysvars, setSysvar), currentLayer: h.editor?.currentLayer });
  if (!r.ok) { msg(t('Geri yüklenemedi: {errors}', { errors: r.errors.slice(0, 3).map((e) => e.message).join(' · ') }), true); return false; }
  const bad = rest.commit(r.noop ? null : d.undoStack.at(-1), label);
  registry.sideState?.accept(d);
  h.editor?.sel?.clear?.(); h.editor?.selectionChanged?.();
  h.renderLayers?.(); h.renderer?.request?.();
  clearPreview();
  const tail = noteOf([...rest.left, ...bad]);
  // geri gelmeyen bölümler işlemden sonra da söylenir (-SURUM onay sormaz)
  msg((r.noop && !rest.parts.length ? t('"{name}": çizim zaten bu sürümle aynı', { name: meta.name }) : t('"{name}" geri yüklendi ({summary}) — geri almak için U', { name: meta.name, summary: [r.noop ? '' : describe(r.summary), ...rest.parts.filter((p) => !bad.includes(p))].filter(Boolean).join(', ') }))
    + (tail && `.${tail}${t(' O günkü hâlin tamamı için sürümü Geçmiş paletinden .vcad olarak dışa aktarıp açın.')}`), bad.length > 0);
  return true;
}

async function exportVersion(meta) {
  const native = await loadVersion(await resolveStore(), meta.id);
  native.docExt = { ...native.docExt, version: versionStamp(meta) };
  const pack = encodeVcad(native);
  const base = (meta.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');
  const safe = meta.name.replace(/[<>\\/":;?*|=,`]/g, '_');
  await H().saveBlob(`${base}_${safe}.vcad`, pack.data, pack.mime, [{ name: t('VoltCAD projesi'), extensions: ['vcad'] }]);
}

// ---------------- Önizleme (salt okunur kaplama) ----------------
let preview = null; // {meta, pdoc, sets, all}
function buildPreviewDoc(native) {
  const pd = new CadDocument();
  pd.layers = new Map((native.layers || []).map((L) => [L.name, { off: false, frozen: false, locked: false, ...L }]));
  if (!pd.layers.has('0')) pd.addLayer('0', '#ffffff');
  pd.blocks = new Map((native.blocks || []).map((b) => [b.name, b]));
  pd.textStyles = new Map((native.textStyles || []).filter((s) => s?.name).map((s) => [String(s.name).toUpperCase(), s]));
  if (!pd.textStyles.size) pd.textStyles = parseStyles([]);
  for (const lt of native.ltypes || []) pd.ltypes.set(lt.key, lt.def);
  pd.grid = null;
  for (const e of native.entities || []) pd._insert(structuredClone(e));
  pd.reindex();
  return pd;
}
async function startPreview(meta, all = false) {
  if (H().app?.inLayout) { msg(t('Önizleme Model sekmesinde gösterilir'), true); return; }
  const native = await loadVersion(await resolveStore(), meta.id);
  const pdoc = buildPreviewDoc(native);
  preview = { meta, pdoc, sets: diffSets(mdoc(), native), all };
  H().renderer.request();
  refreshPalette();
  const s = preview.sets;
  msg(t('Önizleme: "{name}" — camgöbeği: sürümdeki hâli ({changed} değişmiş, {removed} sonradan silinmiş), kırmızı çerçeve: sonradan eklenen/değişen ({added} yeni). Çizim değişmedi.', { name: meta.name, changed: s.changed.size, removed: s.removed.size, added: s.added.size }));
}
function clearPreview() { if (!preview) return; preview = null; H()?.renderer?.request?.(); refreshPalette(); }

const PREV_COL = '#00e5ff', NEW_COL = '#ff5050', MAX_DRAW = 30000;
function drawPrims(ctx, r, prims) {
  for (const p of forView(prims, r)) {
    if (p.t === 'pl' && p.pts?.length >= 2) {
      ctx.beginPath();
      for (let i = 0; i < p.pts.length; i += 2) { const [x, y] = r.toScreen(p.pts[i], p.pts[i + 1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      if (p.closed) ctx.closePath();
      ctx.stroke();
    } else if (p.t === 'fill' && p.rings) {
      ctx.beginPath();
      for (const ring of p.rings) for (let i = 0; i < ring.length; i += 2) { const [x, y] = r.toScreen(ring[i], ring[i + 1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
      ctx.globalAlpha *= 0.25; ctx.fill(); ctx.globalAlpha /= 0.25;
    } else if (p.t === 'text' && p.str) {
      const [x, y] = r.toScreen(p.x, p.y);
      const px = (p.h / 0.716) * r.view.s;
      if (px < 2 || px > 2000) continue;
      ctx.save(); ctx.translate(x, y); ctx.rotate(-(p.rot || 0)); ctx.font = `${px}px ${CAD_SANS}`; ctx.fillText(p.str, 0, 0); ctx.restore();
    }
  }
}
function drawPreview(ctx, r) {
  if (!preview || r.layout || H()?.app?.inLayout) return;
  const { pdoc, sets, all } = preview;
  ctx.save();
  ctx.lineWidth = 1.5; ctx.strokeStyle = PREV_COL; ctx.fillStyle = PREV_COL;
  let n = 0;
  for (const id of pdoc.order) {
    const it = pdoc.items.get(id);
    if (!it?.prims) continue;
    const u = it.e.uid;
    const diff = sets.changed.has(u) || sets.removed.has(u);
    if (!diff && !all) continue;
    ctx.globalAlpha = diff ? 0.95 : 0.35;
    ctx.setLineDash(sets.removed.has(u) ? [6, 4] : []);
    drawPrims(ctx, r, it.prims);
    if (++n > MAX_DRAW) break;
  }
  ctx.setLineDash([4, 3]); ctx.globalAlpha = 0.9; ctx.strokeStyle = NEW_COL; ctx.lineWidth = 1;
  const cur = mdoc();
  n = 0;
  for (const it of cur.items.values()) {
    const u = it.e?.uid;
    if (!it.bbox || !(sets.added.has(u) || sets.changed.has(u))) continue;
    const [a, b] = r.toScreen(it.bbox[0], it.bbox[3]), [c, d] = r.toScreen(it.bbox[2], it.bbox[1]);
    ctx.strokeRect(a - 3, b - 3, c - a + 6, d - b + 6);
    if (++n > MAX_DRAW) break;
  }
  ctx.restore();
}

// ---------------- Palet ("Geçmiş" sekmesi) ----------------
let tabEl = null, showAll = false, histFull = null, histFilter = '', openEntry = null, refreshTimer = 0;
const visible = () => tabEl && tabEl.isConnected && !tabEl.classList.contains('hidden');
function refreshPalette() {
  if (!visible()) return;
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(() => { if (visible()) renderPalette(tabEl); }, 120);
}
journal.on(() => { histFull = null; refreshPalette(); });

const fmtT = (t) => new Date(t).toLocaleString(numLocale(), { dateStyle: 'short', timeStyle: 'medium' });
const fmtTime = (t) => new Date(t).toLocaleTimeString(numLocale());

async function renderPalette(el) {
  tabEl = el;
  const h = H().h;
  const key = docKey();
  const store = await resolveStore();
  let versions = [];
  try { versions = await (showAll ? listVersions(store, null) : listVersionsFor(store, key, docName())); } catch (err) { msg(t('Sürümler okunamadı: {message}', { message: err.message }), true); }
  const ofFile = (k, file) => versions.filter((x) => x.docKey === k || sameFileOtherKey(x, k, file)); // çizimin sürümleri (bütün çizimler listelenirken de)
  const nameIn = h('input', { placeholder: defaultVersionName(ofFile(key, docName())), style: 'flex:1;min-width:0' });
  const save = async () => { try { const m = await saveNamed(nameIn.value); msg(t('Sürüm kaydedildi: {name} ({bytes})', { name: m.name, bytes: formatBytesTr(m.bytes) })); } catch (err) { msg(err.message, true); } };
  nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const allChk = h('input', { type: 'checkbox', checked: showAll, onchange: () => { showAll = allChk.checked; renderPalette(el); } });

  const vRows = versions.map((m) => {
    const isPrev = preview?.meta.id === m.id;
    const other = m.docKey !== key;
    const act = (label, title, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick: async () => { try { await fn(); } catch (err) { msg(err.message, true); } } }, label);
    return h('div', { class: 'vc-ver' + (isPrev ? ' on' : ''), style: 'border:1px solid var(--line,#333);border-radius:6px;padding:6px 8px;margin:0 0 6px' },
      h('div', { style: 'display:flex;justify-content:space-between;gap:6px' }, h('b', {}, m.name), h('span', { class: 'muted', style: 'font-size:11px' }, fmtT(m.t))),
      h('div', { class: 'muted', style: 'font-size:11px' }, t('{user} · {objects} · {layers} · {bytes}{enc}{other}', { user: m.user || '—', objects: tn('{n} nesne', m.count), layers: tn('{n} katman', m.layers), bytes: formatBytesTr(m.bytes), enc: m.enc === 'gzip' ? ' (gzip)' : '', other: other ? ` · ${(elsewhere(m) && m.filePath) || m.fileName || t('başka çizim')}` : '' })),
      m.desc ? h('div', { style: 'font-size:12px;margin-top:2px' }, m.desc) : null,
      m.approved ? h('div', { style: 'font-size:12px;margin-top:2px;color:var(--ok)' }, t('Onaylı: {by}, {when} — silinemez, adı değiştirilemez', { by: m.approved.by, when: fmtT(m.approved.t) })) : null,
      h('div', { style: 'display:flex;flex-wrap:wrap;gap:4px;margin-top:4px' },
        isPrev ? act(t('Önizlemeyi kapat'), t('Kaplamayı kaldır'), () => clearPreview(), 'btn small primary')
          : act(t('Önizle'), t('Farkları çizim üzerinde göster (salt okunur)'), () => startPreview(m, false)),
        isPrev ? act(preview.all ? t('Yalnız farklar') : t('Tümünü göster'), t('Kaplamada sürümün tamamını / yalnız farkları göster'), () => { preview.all = !preview.all; H().renderer.request(); renderPalette(el); }) : null,
        act(t('Geri yükle'), t('Bu sürüme dön (yeni bir değişiklik olarak; U ile geri alınır)'), () => restoreVersion(m)),
        act('.vcad', t('Sürümü ayrı proje dosyası olarak kaydet (ayrı görünümde açmak için)'), () => exportVersion(m)),
        m.approved ? act(t('Onayı kaldır'), t('Korumayı açar: sürüm silinebilir ve yeniden adlandırılabilir'), async () => {
          if (!(await H().confirm(t('Onayı kaldır'), t('"{name}" sürümünün onayı (onaylayan: {by}) kaldırılsın mı? Onay bilgisi silinir; sürüm bundan sonra silinebilir ve yeniden adlandırılabilir.', { name: m.name, by: m.approved.by }), t('Onayı kaldır')))) return;
          await setApproval(store, m.id, null);
          journal.add({ kind: 'version', label: `${m.name}: onay kaldırıldı (${m.approved.by})`, cmd: 'GECMIS', docKey: m.docKey, docName: docName() }); renderPalette(el);
        }) : act(t('Sürümü onayla'), t('Sürümü onaylı yapar: silinemez, adı değiştirilemez'), async () => {
          const by = await askApprover(m.name);
          if (!by) return;
          await setApproval(store, m.id, by);
          journal.add({ kind: 'version', label: `${m.name}: onaylandı (${by})`, cmd: 'GECMIS', docKey: m.docKey, docName: docName() }); renderPalette(el);
        }),
        m.approved ? null : act(t('Ad'), t('Yeniden adlandır / açıklama'), async () => {
          const r = await askVersionName(t('Sürümü yeniden adlandır'), m.name, m.desc, (nm) => guardApprovedName(ofFile(m.docKey, m.fileName), nm, m.id));
          if (!r) return;
          await renameVersion(store, m.id, r.name, r.desc); renderPalette(el);
        }),
        m.approved ? null : act(t('Sil'), t('Sürümü kalıcı olarak sil'), async () => {
          if (!(await H().confirm(t('Sürümü sil'), t('"{name}" ({t}) kalıcı olarak silinsin mi? Bu işlem geri alınamaz.', { name: m.name, t: fmtT(m.t) }), t('Sil')))) return;
          if (preview?.meta.id === m.id) clearPreview();
          await deleteVersion(store, m.id); renderPalette(el);
        })));
  });

  // günlük
  const entries = (histFull || journal.list({ docKey: key })).filter((e) => !histFilter || entryText(e).toLocaleLowerCase('tr').includes(histFilter.toLocaleLowerCase('tr')) || String(e.user).toLocaleLowerCase('tr').includes(histFilter.toLocaleLowerCase('tr')));
  const shown = entries.slice(-300).reverse();
  const filt = h('input', { placeholder: t('Süz (komut, etiket, kullanıcı)'), value: histFilter, style: 'flex:1;min-width:0' });
  filt.addEventListener('input', () => { histFilter = filt.value; clearTimeout(refreshTimer); refreshTimer = setTimeout(() => { renderPalette(el).then(() => { const f = el.querySelector('input[data-jf]'); if (f) { f.focus(); f.setSelectionRange(f.value.length, f.value.length); } }); }, 250); });
  filt.setAttribute('data-jf', '1');
  const jRows = shown.map((e) => {
    const col = e.kind === 'undo' ? 'var(--warn)' : e.kind === 'redo' ? 'var(--link)' : e.kind === 'version' ? 'var(--ok)' : e.kind === 'remote' ? 'var(--unchecked)' : e.kind === 'load' ? 'var(--muted)' : '';
    const row = h('div', { style: `padding:3px 2px;border-bottom:1px solid var(--line,#2a2a2a);cursor:pointer;font-size:12px${col ? `;color:${col}` : ''}`, title: t('Ayrıntı için tıklayın'),
      onclick: () => { openEntry = openEntry === e.id ? null : e.id; renderPalette(el); } },
    h('span', { class: 'muted' }, fmtTime(e.t), ' '), h('span', {}, entryText(e)),
    h('span', { class: 'muted' }, ` · ${e.user || '—'}${e.cmd ? ` · ${e.cmd}` : ''}${e.space && e.space !== 'model' ? ` · ${e.space}` : ''}`));
    if (openEntry !== e.id) return row;
    const det = JSON.stringify(e.ops.slice(0, 20), (k, v) => (typeof v === 'string' && v.length > 200 ? v.slice(0, 200) + '…' : typeof v === 'bigint' ? String(v) : v), 1);
    return h('div', {}, row, h('pre', { style: 'font-size:11px;max-height:220px;overflow:auto;white-space:pre-wrap;margin:2px 0 6px' },
      t('{time} · oturum {session}{truncated}\n{det}{more}', { time: fmtT(e.t), session: e.session, truncated: e.truncated ? t(' · işlem listesi kırpıldı') : '', det, more: e.ops.length > 20 ? tn('\n… (+{n} işlem)', e.ops.length - 20) : '' })));
  });

  const jBtn = (label, title, fn) => h('button', { class: 'btn small', type: 'button', title, onclick: async () => { try { await fn(); } catch (err) { msg(err.message, true); } } }, label);
  el.replaceChildren(...[
    h('div', { class: 'section-title' }, t('Adlandırılmış sürümler')),
    mdoc()?.vcVersion ? h('p', { style: 'font-size:12px' }, fileVersionText(mdoc().vcVersion), mdoc().dirty ? ` ${t('Kaydedilmemiş değişiklikler var')}.` : '') : null,
    volatile ? h('p', { class: 'muted', style: 'font-size:12px' }, t('Tarayıcı depolaması kullanılamıyor: sürümler ve günlük yalnız bu oturumda tutulur.')) : null,
    h('div', { class: 'row', style: 'display:flex;gap:6px' }, nameIn, h('button', { class: 'btn small primary', type: 'button', onclick: save, title: 'SURUM' }, t('Sürüm kaydet'))),
    h('label', { class: 'chk', style: 'margin:6px 0' }, allChk, t('Tüm çizimlerin sürümleri')),
    preview ? h('p', { style: 'font-size:12px;margin:4px 0' }, h('b', {}, t('Önizleme: ')), t('{name} — camgöbeği sürümdeki hâl (kesikli: sonradan silinen), kırmızı çerçeve sonradan eklenen/değişen. ', { name: preview.meta.name }),
      h('button', { class: 'btn small', type: 'button', onclick: clearPreview }, t('Kapat'))) : null,
    ...(vRows.length ? vRows : [h('p', { class: 'muted' }, t('Henüz sürüm yok. SURUM komutu ya da yukarıdaki düğmeyle anlık görüntü kaydedin.'))]),
    h('div', { class: 'section-title', id: 'vc-journal' }, t('İşlem günlüğü{state}', { state: journal.enabled ? '' : t(' (KAPALI — VCJOURNAL=0)') })),
    h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:4px' }, filt),
    h('div', { style: 'display:flex;gap:4px;flex-wrap:wrap;margin-bottom:6px' },
      histFull ? jBtn(t('Yalnız bu oturum'), t('Bellekteki girdiler'), async () => { histFull = null; renderPalette(el); })
        : jBtn(t('Önceki oturumlar'), t('Kalıcı günlüğü de yükle'), async () => { histFull = await journal.history(key, { limit: 5000 }); renderPalette(el); }),
      jBtn('JSON', t('Günlüğü JSON olarak dışa aktar'), async () => {
        const list = await journal.history(key, { limit: 100000 });
        const base = docName().replace(/\.(dwg|dxf|vcad)$/i, '') || 'cizim';
        await H().saveBlob(`${base}_gunluk.json`, exportJournal(list, { docKey: key, docName: docName() }), 'application/json', [{ name: 'JSON', extensions: ['json'] }]);
      }),
      jBtn(t('Temizle'), t('Bu çizimin kalıcı günlüğünü sil'), async () => {
        if (!(await H().confirm(t('Günlüğü temizle'), t('Bu çizimin işlem günlüğü (kalıcı kayıtlar dahil) silinsin mi? Sürümler ve geri alma geçmişi etkilenmez. Bu işlem geri alınamaz.'), t('Temizle')))) return;
        const n = await journal.clearPersisted(key); histFull = null; msg(tn('Günlük temizlendi ({n} kayıt parçası)', n)); renderPalette(el);
      })),
    h('p', { class: 'muted', style: 'font-size:11px;margin:0 0 4px' }, tn('{n} girdi{shown} · kullanıcı: {user}{error}', entries.length, { shown: entries.length > shown.length ? t(' (son {length} gösteriliyor)', { length: shown.length }) : '', user: journal.user, error: journal.lastError ? t(' · yazma hatası: {message}', { message: journal.lastError.message }) : '' })),
    ...jRows,
  ].filter((x) => x != null && x !== false)); // yerel replaceChildren null değerleri "null" metni yapar
}

function askApprover(name) {
  const h = H().h;
  return H().openDlg((f, resolve, close) => {
    const by = h('input', { autofocus: true, value: journal.user });
    const ok = () => { if (!by.value.trim()) { H().toast(t('Onaylayanın adı boş olamaz'), true); return; } resolve(by.value.trim()); close(); };
    by.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Sürümü onayla: {name}', { name })), h('label', {}, t('Onaylayan'), by),
      h('p', { class: 'muted' }, t('Onaylı sürüm silinemez ve adı değiştirilemez; gerekirse önce "Onayı kaldır" denir. Dışa aktarılan .vcad adı ve onayı taşır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Sürümü onayla'))));
  });
}

/** guard(ad): uygun olmayan adda hata verir; pencere açık kalır */
function askVersionName(title, name = '', desc = '', guard = null) {
  const h = H().h;
  return H().openDlg((f, resolve, close) => {
    const n = h('input', { autofocus: true, value: name });
    const d = h('textarea', { rows: 2, placeholder: t('Açıklama (isteğe bağlı)') }); d.value = desc || '';
    const ok = () => { try { const nm = checkVersionName(n.value || name); guard?.(nm); resolve({ name: nm, desc: d.value.trim() }); close(); } catch (err) { H().toast(err.message, true); } };
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, title), h('label', {}, t('Ad'), n), h('label', {}, t('Açıklama'), d),
      h('p', { class: 'muted' }, t('Sürüm, çizimin sıkıştırılmış anlık görüntüsüdür ve bu bilgisayarda (tarayıcı/uygulama deposunda) saklanır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Kaydet'))));
  });
}

function openPalette(section = null) {
  const b = document.querySelector('.tab[data-tab="x-gecmis"]');
  if (b) b.click();
  if (section) setTimeout(() => document.getElementById(section)?.scrollIntoView({ block: 'start' }), 200);
}

// ---------------- Kayıtlar ----------------
registerTab({ key: 'gecmis', label: t('Geçmiş'), render: (el) => { renderPalette(el).catch((err) => console.warn('Geçmiş paleti', err)); } });

registerCommand(['SURUM', 'SÜRÜM', 'SNAPSHOT', 'VERSIONSAVE'], 'surum');
registerAction('surum', async () => {
  if (!mdoc()) return;
  const list = await listVersions(await resolveStore(), docKey()).catch(() => []), all = await listVersionsFor(await resolveStore(), docKey(), docName()).catch(() => list);
  const r = await askVersionName(t('Adlandırılmış sürüm kaydet'), defaultVersionName(all), '', (nm) => guardApprovedName(all, nm));
  if (!r) return;
  try { const m = await saveNamed(r.name, r.desc); msg(tn('Sürüm kaydedildi: {name} — {n} nesne, {bytes}{note}', m.count, { name: m.name, bytes: formatBytesTr(m.bytes), note: volatile ? t(' (yalnız bu oturum)') : '' })); } catch (err) { msg(t('Sürüm kaydedilemedi: {message}', { message: err.message }), true); }
});
registerCommand(['-SURUM', '-SÜRÜM', '-SNAPSHOT'], 'surumcl');
registerTool('surumcl', (ed) => versionTool(ed));
registerCommand(['GECMIS', 'GEÇMİŞ', 'GEÇMIŞ', 'HISTORY', 'VERSIONS', 'SURUMLER', 'SÜRÜMLER'], 'gecmis');
registerAction('gecmis', () => openPalette());
registerCommand(['GUNLUK', 'GÜNLÜK', 'JOURNAL', 'OPLOG'], 'gunluk');
registerAction('gunluk', () => openPalette('vc-journal'));
registerCommand(['-GUNLUK', '-GÜNLÜK', '-JOURNAL'], 'gunlukcl');
registerTool('gunlukcl', (ed) => journalTool(ed));
registerMenuItem({ label: t('Sürüm kaydet…'), kbd: 'SURUM', run: () => getHost()?.editor.run('SURUM') });
registerMenuItem({ label: t('Geçmiş: sürümler ve işlem günlüğü'), kbd: 'GECMIS', run: () => openPalette() });

registerInit((h) => {
  if (typeof document === 'undefined') return; // yalnız tarayıcı / Electron
  // önizleme kaplaması (önceki kaplamalar korunur)
  const tryOverlay = (n = 0) => {
    const r = h.renderer;
    if (!r) { if (n < 400) setTimeout(() => tryOverlay(n + 1), 25); return; }
    const prev = r.overlay;
    r.overlay = (ctx, rr) => { prev?.(ctx, rr); try { drawPreview(ctx, rr); } catch { /* yok say */ } };
  };
  tryOverlay();
  const attach = (n = 0) => {
    const d = h.modelDoc;
    if (!d?.on) { if (n < 400) setTimeout(() => attach(n + 1), 25); return; }
    onActiveDoc((k, info, d) => {
      if (k !== 'load') return;
      clearPreview(); histFull = null; openEntry = null;
      if (info?.switch) return; // Ü5.9: sekme değişti, dosya açılmadı
      if (stamped !== d) d.vcVersion = null; else if (d.vcVersion) msg(fileVersionText(d.vcVersion));
      stamped = null;
      journal.add({ kind: 'load', label: d.name || '', cmd: 'OPEN', docKey: docKey(), docName: d.name || '', counts: { add: 0, mod: 0, del: 0, other: 0 } });
    }, h);
  };
  attach();
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => { journal.flush(); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') journal.flush(); });
  }
});

// ---------------- Komut satırı araçları ----------------
const up = (s) => String(s ?? '').trim().toUpperCase().replace(/^[_.]+/, '').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
const OPT = {
  list: /^(\?|L|LI|LIST|LISTE)$/, save: /^(S|SA|SAVE|K|KAYDET)$/, restore: /^(R|RE|RESTORE|G|GERIYUKLE|GERI)$/, del: /^(D|DE|DEL|DELETE|SIL)$/,
};
function versionTool(ed) {
  const MAIN = t('-SURUM — Seçenek [?/Kaydet(S)/Geri yükle(R)/Sil(D)] <Kaydet>:');
  const tool = {
    step: 'main', op: null, prompt: MAIN,
    get spaces() { return tool.step === 'name'; }, // Ü1.1: sürüm adında Boşluk = metin ("Revizyon A")
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const v = up(s), raw = String(s ?? '').trim();
      if (tool.step === 'main') {
        if (OPT.list.test(v)) {
          resolveStore().then((st) => listVersionsFor(st, docKey(), docName())).then((l) => msg(l.length ? t('Sürümler ({length}): {list}', { length: l.length, list: l.map((m) => `${m.name} [${fmtT(m.t)}]`).join(', ') }) : t('Bu çizimin kayıtlı sürümü yok')));
          return true;
        }
        for (const op of ['save', 'restore', 'del']) {
          if (OPT[op].test(v)) { tool.op = op; tool.step = 'name'; ed.setPrompt({ save: t('Sürüm adı <otomatik>:'), restore: t('Geri yüklenecek sürümün adı:'), del: t('Silinecek sürümün adı:') }[op]); return true; }
        }
        return false;
      }
      if (tool.step === 'name') {
        if (!raw && tool.op !== 'save') return false;
        ed.finishTool();
        run(tool.op, raw);
        return true;
      }
      return false;
    },
    finish() {
      if (tool.step === 'main' || (tool.step === 'name' && tool.op === 'save')) { ed.finishTool(); run('save', ''); return; }
      ed.finishTool();
    },
  };
  async function run(op, name) {
    try {
      if (op === 'save') { const m = await saveNamed(name); msg(t('Sürüm kaydedildi: {name}', { name: m.name })); return; }
      const m = await findVersion(name);
      if (!m) { msg(t('"{name}" adlı sürüm yok', { name }), true); return; }
      if (op === 'restore') await restoreVersion(m, { ask: false });
      else {
        if (m.docKey !== docKey() && !(await H().confirm(t('Sürümü sil'), `${t('"{name}" ({t}) kalıcı olarak silinsin mi? Bu işlem geri alınamaz.', { name: m.name, t: fmtT(m.t) })} ${t('Sürüm, aynı adlı başka bir dosyaya ait olabilir: {path}', { path: m.filePath || m.fileName })}`, t('Sil')))) return;
        if (preview?.meta.id === m.id) clearPreview(); await deleteVersion(await resolveStore(), m.id); msg(t('Sürüm silindi: {name}', { name: m.name })); refreshPalette(); }
    } catch (err) { msg(err.message, true); }
  }
  ed.setPrompt(MAIN);
  return tool;
}

function journalTool(ed) {
  const MAIN = () => t('-GUNLUK ({state}, kullanıcı: {user}) — [Aç(ON)/Kapat(OFF)/Kullanıcı(U)/Dışa aktar(E)/Temizle(C)]:', { state: journal.enabled ? tc('etkin', 'açık') : tc('etkin', 'kapalı'), user: journal.user });
  const tool = {
    step: 'main', prompt: MAIN(),
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const v = up(s), raw = String(s ?? '').trim();
      if (tool.step === 'user') {
        if (!raw) return false;
        try { setUser(raw); ed.finishTool(t('Kullanıcı: {user}', { user: journal.user })); } catch (err) { msg(err.message, true); }
        return true;
      }
      if (/^(ON|AC|ACIK|1)$/.test(v)) { setSysvar('VCJOURNAL', 1); ed.finishTool(t('İşlem günlüğü açık')); return true; }
      if (/^(OFF|KAPAT|KAPALI|0)$/.test(v)) { setSysvar('VCJOURNAL', 0); ed.finishTool(t('İşlem günlüğü kapalı')); return true; }
      if (/^(U|USER|KULLANICI|LOGINNAME)$/.test(v)) { tool.step = 'user'; ed.setPrompt(t('Kullanıcı adı <{user}>:', { user: journal.user })); return true; }
      if (/^(E|EX|EXPORT|DISAAKTAR|DIS)$/.test(v)) {
        ed.finishTool();
        journal.history(docKey(), { limit: 100000 }).then((list) => H().saveBlob(`${(docName().replace(/\.(dwg|dxf|vcad)$/i, '') || 'cizim')}_gunluk.json`, exportJournal(list, { docKey: docKey(), docName: docName() }), 'application/json', [{ name: 'JSON', extensions: ['json'] }]))
          .catch((err) => msg(err.message, true));
        return true;
      }
      if (/^(C|CLEAR|TEMIZLE)$/.test(v)) { ed.finishTool(); journal.clearPersisted(docKey()).then((n) => { msg(tn('Günlük temizlendi ({n} kayıt parçası)', n)); refreshPalette(); }); return true; }
      return false;
    },
    finish() { ed.finishTool(tool.step === 'user' ? t('Kullanıcı: {user}', { user: journal.user }) : undefined); },
  };
  ed.setPrompt(tool.prompt);
  return tool;
}
