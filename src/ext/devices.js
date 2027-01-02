// Cihaz / işlev modeli ve elektriksel çapraz referans — arayüz ve kayıtlar.
// Saf mantık: src/devices.js (işlev, cihaz, uç adları), src/crossref.js (adres, kontak görüntüsü, kesinti noktaları, bulgular).
// Şema sembolleri: src/symbols.js SCHEM_SYMBOLS (Semboller sekmesi → "sema" grubu). Belge: docs/features/devices.md
//
// Komutlar (DWG dış referansı XREF ile karışmasın diye CAPRAZREF adı kullanılır):
//   CROSSREF, CAPRAZREF, CREF                çapraz referans ayarları + güncelle + denetle
//   CROSSREFUPDATE, CAPRAZGUNCELLE, CREFU    ayarları sormadan tüm projede güncelle
//   CROSSREFGO, CREFGIT                      seçili işlevin eşlerine (bobin ↔ kontak, kesinti noktası) git
//   FNASSIGN, KONTAKATA, ISLEVATA            seçili kontak / klemens / buton sembollerini bir cihaza (DT) bağla
//   PINNUM, UCNUM, BNNUM                     eksik uç adlarını (BN: 13-14, A1-A2 …) projede ata
//   DEVICES, CIHAZLAR, DEVICELIST            sağ panel → Cihazlar sekmesi
// Otomatik güncelleme: işlev sembolü değişen her işlemde aynı alandaki başvurular aynı geri alma adımında (işlem kancası),
// öteki alanlardakiler (paftalar) hemen ardından ayrı "Çapraz referans (otomatik)" adımıyla güncellenir (değişiklik kancası).
import {
  registerCommand, registerAction, registerMenuItem, registerTab, registerNativeHook, registerLoadHook, registerXdataField, registerInit,
  registerTxHook, registerCommitHook, getHost, onActiveDoc,
} from '../ext-api.js';
import { registerPack } from '../rules.js';
import {
  projectModel, collectFunctions, buildDevices, planPinNumbers, pinChanges, assignChanges, functionKind, functionOrder, capacityExcess,
  contactCounts, FN_KINDS, KIND_KEYS, CONTACT_ORDER,
} from '../devices.js';
import {
  planCrossref, crossrefFindings, normalizeSettings, settingsDiffer, settingsOf, addressOf, changeCount, interruptGroups,
  CROSSREF_PACK, IMG_PREFIX, DEFAULTS,
} from '../crossref.js';
import { getTag, DT_TAG, productLevels } from '../devtag.js';
import { parseRefdes, STRUCT_PREFIXES } from '../refdes.js';
import { commitAcross } from '../multicommit.js';
import { newId } from '../editor.js';
import { t, tn, tc } from '../i18n.js';

// ---------------------------------------------------------------- kalıcılık ve kurallar (DOM'suz)

registerNativeHook({
  key: 'crossref',
  save: (doc) => (settingsDiffer(doc.vcCrossref) ? normalizeSettings(doc.vcCrossref) : undefined),
  load: (doc, data) => { if (data) doc.vcCrossref = normalizeSettings(data); else delete doc.vcCrossref; },
});
// DXF yüklemesi: ayarlar DXF'e yazılmaz (varsayılanlar); önceki çizimin ayarları taşınmasın
registerLoadHook((db, doc) => { delete doc.vcCrossref; });
registerXdataField({
  key: 'cref', label: t('Çapraz referans görüntüsü'),
  get: (e) => (typeof e?._cref === 'string' && e._cref.startsWith(IMG_PREFIX) ? e._cref.slice(0, 200) : ''),
  set: (e, v) => { if (typeof v === 'string' && v.startsWith(IMG_PREFIX) && v.length <= 200) e._cref = v; },
});
registerXdataField({
  key: 'fnKind', label: t('İşlev türü'),
  get: (e) => (e?.type === 'INSERT' && FN_KINDS[e._fnKind] ? e._fnKind : ''),
  set: (e, v) => { if (typeof v === 'string' && FN_KINDS[v]) e._fnKind = v; },
});
try { registerPack(CROSSREF_PACK); } catch (err) { console.warn('Çapraz referans kural paketi', err); }

// ---------------------------------------------------------------- otomatik güncelleme

/** Oturum durumu (testler de okur) */
export const S = { busy: false, pending: false, timer: 0, panelEl: null, refreshTimer: 0, lastAuto: null };
const modelDoc = () => getHost()?.modelDoc || null;
const isAuto = (md = modelDoc()) => !!md && settingsOf(md).auto;

/** Değişiklik işlev sembolüne / cihaz etiketine dokunuyor mu (görüntü nesnelerinin kendisi hariç) */
export function relevantChange(changes, fnMap = null) {
  for (const c of changes || []) {
    for (const e of [c.before, c.after]) {
      if (e?.type !== 'INSERT') continue;
      if (functionKind(e, fnMap) || getTag(e, DT_TAG)) return true;
    }
  }
  return false;
}

registerTxHook({
  after: (doc, changes) => {
    if (S.busy) return undefined;
    const md = modelDoc();
    if (!md || !isAuto(md)) return undefined;
    const st = settingsOf(md);
    if (!relevantChange(changes, st.fnMap)) return undefined;
    try {
      // yalnız bu alanın değişiklikleri (eşzamanlı, düzenlemeyi bekletir); öteki alanlar işlem sonrası ertelenmiş tam planla
      // (autoRefresh — eskimiş başvuru yoksa adım açmaz) güncellenir
      const plan = planCrossref(md, { newId, settings: st, onlyDoc: doc });
      const own = plan.per.get(doc) || [];
      S.pending = true;
      return own.length ? own : undefined;
    } catch (err) { console.warn('Çapraz referans (otomatik)', err); return undefined; }
  },
});
registerCommitHook(({ kind, op }) => {
  if (S.busy) return;
  schedulePanel();
  if (kind !== 'commit' || !isAuto()) return; // geri al / yinele: yinele yığını bozulmasın diye yazılmaz (palet "güncel değil" gösterir)
  const dataOnly = !(op?.changes?.length) && !!op?.hooks; // ör. SAYFA / YAPI: sayfa no ya da yapı değişti → adresler
  if (S.pending || dataOnly) scheduleAuto();
});
function scheduleAuto(ms = 120) {
  clearTimeout(S.timer);
  S.timer = setTimeout(() => { S.timer = 0; S.pending = false; try { autoRefresh(); } catch (err) { console.warn('Çapraz referans (otomatik)', err); } }, ms);
}
/** Öteki alanlardaki eskimiş başvuruları her alanın kendi geri alma adımıyla yazar (boş adım açılmaz) */
export function autoRefresh() {
  const H = getHost(), md = modelDoc();
  if (!md || !isAuto(md)) return 0;
  const plan = planCrossref(md, { newId });
  let n = 0;
  S.busy = true;
  try {
    for (const [d, ch] of plan.per) { if (!ch.length) continue; d.commit(t('Çapraz referans (otomatik)'), ch, { journal: { cmd: 'CAPRAZREF' } }); n += ch.length; }
  } finally { S.busy = false; }
  S.lastAuto = { at: Date.now(), n };
  if (n) { md.dirty = true; H?.renderer?.request?.(); }
  schedulePanel();
  return n;
}

// ---------------------------------------------------------------- komutlar

registerCommand(['CROSSREF', 'CAPRAZREF', 'CREF'], 'crefDialog');
registerCommand(['CROSSREFUPDATE', 'CAPRAZGUNCELLE', 'CREFU'], 'crefUpdate');
registerCommand(['CROSSREFGO', 'CREFGIT'], 'crefGo');
registerCommand(['FNASSIGN', 'KONTAKATA', 'ISLEVATA'], 'fnAssign');
registerCommand(['PINNUM', 'UCNUM', 'BNNUM'], 'pinNum');
registerCommand(['DEVICES', 'CIHAZLAR', 'DEVICELIST'], 'deviceList');
registerAction('crefDialog', () => guard(crefDialog, 'CAPRAZREF'));
registerAction('crefUpdate', () => guard(() => { const r = runUpdate({ label: t('CAPRAZREF: güncelle') }); getHost().toast(r.text); }, 'CAPRAZREF'));
registerAction('crefGo', () => guard(goDialog, 'CREFGIT'), { needsSel: true });
registerAction('fnAssign', () => guard(assignDialog, 'KONTAKATA'), { needsSel: true });
registerAction('pinNum', () => guard(pinDialog, 'UCNUM'));
registerAction('deviceList', () => showPalette());
registerMenuItem({ label: t('Çapraz referans (bobin ↔ kontak) — CAPRAZREF'), kbd: 'CAPRAZREF', run: () => getHost().editor.run('crefDialog') });
registerMenuItem({ label: t('Çapraz referansa git — CREFGIT'), kbd: 'CREFGIT', run: () => getHost().editor.run('crefGo') });
registerMenuItem({ label: t('Kontak / klemens cihaza bağla — KONTAKATA'), kbd: 'KONTAKATA', run: () => getHost().editor.run('fnAssign') });
registerMenuItem({ label: t('Uç adlarını numarala (13-14, A1-A2) — UCNUM'), kbd: 'UCNUM', run: () => getHost().editor.run('pinNum') });
registerMenuItem({ label: t('Cihazlar ve işlevleri — CIHAZLAR'), kbd: 'CIHAZLAR', run: () => getHost().editor.run('deviceList') });
registerTab({ key: 'devices', label: t('Cihazlar'), render: (el) => renderPalette(el) });

registerInit((H) => {
  const md = H?.modelDoc;
  if (md && typeof md.on === 'function') onActiveDoc((k) => { if (k === 'load') { clearTimeout(S.timer); S.timer = 0; S.pending = false; schedulePanel(); } }, H);
});

function guard(fn, name) {
  const H = getHost();
  Promise.resolve().then(fn).catch((err) => { console.error(err); H.toast(`${name}: ${err.message}`, true); });
}
function sized(H, width, build) {
  const dlg = H.$?.('#dlg');
  const prev = dlg?.style.width;
  if (dlg) dlg.style.width = width;
  return H.openDlg(build).finally(() => { if (dlg) dlg.style.width = prev; });
}
const model = () => { const md = modelDoc(); return projectModel(md, md.vcRefdes || null, { fnMap: settingsOf(md).fnMap }); };

/**
 * Tüm projede güncelleme (tek geri alma adımı; öteki alanlar bağlı adımlarla — src/multicommit.js).
 * @param {{settings?: object, pins?: boolean, label?: string}} o  settings: yeni ayarlar (aynı adımda, geri alınabilir)
 */
export function runUpdate(o = {}) {
  const H = getHost(), md = modelDoc();
  const before = md.vcCrossref ? structuredClone(md.vcCrossref) : undefined;
  const after = o.settings ? normalizeSettings(o.settings) : before;
  const setS = (v) => { if (v && settingsDiffer(v)) md.vcCrossref = normalizeSettings(v); else delete md.vcCrossref; };
  setS(after);
  const st = settingsOf(md);
  S.busy = true;
  let nPins = 0, nRef = 0, stats = null;
  try {
    // 1) eksik uç adları (isteğe bağlı): ayrı geri alma adımı — görüntü satırları yeni uç adlarını göstersin diye önce uygulanır
    const label = o.label || 'CAPRAZREF';
    if (o.pins ?? st.autoPins) {
      const plan = planPinNumbers(model().devices);
      if (plan.length) { commitAcross(H.doc, pinChanges(plan), t('{label}: uç adları', { label }), { journal: { cmd: 'UCNUM' } }); nPins = plan.length; }
    }
    // 2) başvurular ve görüntüler
    const p = planCrossref(md, { newId, settings: st });
    stats = p.stats; nRef = changeCount(p.per);
    const settingsChanged = JSON.stringify(before ?? null) !== JSON.stringify(md.vcCrossref ?? null);
    if (nRef || settingsChanged) {
      commitAcross(H.doc, p.per, label, { undo: () => { setS(before); schedulePanel(); }, redo: () => { setS(after); schedulePanel(); }, journal: { cmd: 'CAPRAZREF' } });
    }
  } finally { S.busy = false; }
  md.dirty = true;
  H.renderer?.request?.();
  schedulePanel();
  const text = nPins || nRef
    ? t('Çapraz referans: {attrs} başvuru metni, {images} kontak görüntüsü{v}{v2}', { attrs: stats.attrs, images: stats.images, v: stats.removed ? tn(', {removed} eski görüntü nesnesi silindi', stats.removed, { removed: stats.removed }) : '', v2: nPins ? tn(', {nPins} uç adı', nPins, { nPins }) : '' })
    : t('Çapraz referans güncel');
  return { nPins, nRef, stats, text };
}

/** Bulguları kural motorunda çalıştırıp Mesajlar paletini "crossref" paketine süzer */
async function showFindings() {
  const H = getHost();
  try {
    const R = await import('./rules.js');
    const M = await import('./messages.js');
    R.runCheck?.();
    if (M.F) { M.F.pack = 'crossref'; M.F.state = 'open'; }
    H.editor.run('messages');
  } catch (err) { console.warn('Mesajlar', err); }
}

// ---------------------------------------------------------------- CAPRAZREF diyaloğu

async function crefDialog() {
  const H = getHost(), { h } = H, md = modelDoc();
  const st = settingsOf(md);
  const m = model();
  const counts = {};
  for (const f of crossrefFindings(md, { model: m })) counts[f.severity] = (counts[f.severity] || 0) + 1;
  const res = await sized(H, '560px', (f, resolve, close) => {
    const pattern = h('input', { value: st.pattern, style: 'width:120px' });
    const same = h('input', { value: st.samePattern, placeholder: t('(aynı desen)'), style: 'width:120px' });
    const inter = h('select', {}, h('option', { value: 'chain', selected: st.interrupt === 'chain' }, t('Zincir (her nokta bir sonrakini gösterir)')), h('option', { value: 'star', selected: st.interrupt === 'star' }, t('Yıldız (merkez hepsini gösterir)')));
    const cb = (v) => h('input', { type: 'checkbox', checked: !!v });
    const image = cb(st.image), unused = cb(st.unused), pins = cb(st.autoPins), auto = cb(st.auto);
    const maxList = h('input', { type: 'number', min: '1', max: '50', value: String(st.maxList), style: 'width:60px' });
    const preview = h('div', { class: 'muted' });
    const upd = () => {
      const dev = m.devices.find((d) => d.main && d.contacts.length);
      const s2 = { ...st, pattern: pattern.value || DEFAULTS.pattern, samePattern: same.value };
      preview.textContent = dev ? t('Örnek: {full} bobini {v} · ilk kontak {v2}', { full: dev.full, v: addressOf(dev.main, null, s2) || t('(sayfasız)'), v2: addressOf(dev.contacts[0], dev.main, s2) || t('(sayfasız)') }) : t('Desen: {S} sayfa no, {C} sütun, {R} satır harfi, {Y} sayfa yapısı');
    };
    pattern.oninput = upd; same.oninput = upd; upd();
    const read = () => normalizeSettings({ ...st, pattern: pattern.value.trim() || DEFAULTS.pattern, samePattern: same.value.trim(), interrupt: inter.value, image: image.checked, unused: unused.checked, autoPins: pins.checked, auto: auto.checked, maxList: +maxList.value });
    const nDev = m.devices.length, nFn = m.fns.length, nCoil = m.devices.filter((d) => d.main?.kind === 'coil').length;
    f.append(h('h2', {}, t('Çapraz referans (CAPRAZREF)')),
      h('p', { class: 'muted' }, t('{nFn} işlev · {nDev} cihaz ({nCoil} bobinli) · {n} kesinti noktası · {n2} bağlanmamış işlev', { nFn, nDev, nCoil, n: m.interrupts.length, n2: m.unassigned.length })),
      h('p', { class: 'muted' }, t('Açık bulgular: {v}', { v: ['error', 'warning', 'info', 'unchecked'].map((k) => `${counts[k] || 0} ${{ error: t('hata'), warning: t('uyarı'), info: t('bilgi'), unchecked: t('kontrol edilemedi') }[k]}`).join(' · ') })),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('Adres deseni')), pattern, h('label', {}, t('Aynı sayfada')), same, h('label', {}, t('Kesinti noktaları')), inter,
        h('label', {}, t('Liste en çok')), maxList),
      preview,
      h('label', { class: 'row', style: 'gap:6px' }, image, t('Bobin altında kontak görüntüsü (kapalıysa bobine kontak adresleri yazılır)')),
      h('label', { class: 'row', style: 'gap:6px' }, unused, t('Görüntüde KONTAKLAR kapasitesindeki boş kontaklar')),
      h('label', { class: 'row', style: 'gap:6px' }, pins, t('Önce eksik uç adlarını ata (13-14, 21-22, A1-A2 …)')),
      h('label', { class: 'row', style: 'gap:6px' }, auto, t('Düzenlemede otomatik güncelle')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve({ act: 'check' }); close(); } }, t('Yalnız denetle')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ act: 'update', settings: read() }); close(); } }, t('Güncelle ve denetle'))));
  });
  if (!res) return;
  if (res.act === 'update') { const r = runUpdate({ settings: res.settings }); H.toast(r.text); }
  await showFindings();
}

// ---------------------------------------------------------------- gezinme

/** İşlevin alanına geç, seç ve yakınlaş */
export function goToFn(f) {
  const H = getHost();
  const tabs = typeof document !== 'undefined' ? [...document.querySelectorAll('#layoutTabs .ltab')] : [];
  if (H.doc !== f.doc) {
    const b = f.space === 'model' ? tabs[0] : tabs.find((tl) => tl.textContent === f.space);
    b?.click();
  }
  setTimeout(() => {
    if (H.doc !== f.doc) { H.toast(t('{sheet}: alana geçilemedi', { sheet: f.sheet }), true); return; }
    const it = f.doc.items.get(f.id);
    if (!it) { H.toast(t('Nesne bulunamadı (silinmiş olabilir)'), true); return; }
    H.editor.sel.clear(); H.editor.sel.add(f.id); H.editor.selectionChanged?.();
    if (it.bbox) { const b = it.bbox, w = Math.max(b[2] - b[0], b[3] - b[1], 1); H.renderer.zoomBox([b[0] - 4 * w, b[1] - 3 * w, b[2] + 4 * w, b[3] + 3 * w], 0.1); }
    H.renderer.request?.();
    H.app?.message?.(`${f.dt || ''} ${FN_KINDS[f.kind]?.label || f.kind} — ${f.sheet}${f.page ? ` s.${f.page.no}` : ''}`);
  }, 0);
}

/** Seçili (geçerli alandaki) işlevler */
function selectedFns(m) {
  const H = getHost();
  const sel = H.editor.sel;
  return m.fns.filter((f) => f.doc === H.doc && sel.has(f.id));
}
const fnWhere = (f, from) => {
  const st = settingsOf(modelDoc());
  const a = addressOf(f, from, st);
  return `${a || t('(sayfasız)')} · ${f.sheet}`;
};

async function goDialog() {
  const H = getHost(), { h } = H;
  const m = model();
  const sel = selectedFns(m);
  if (!sel.length) { H.toast(t('CREFGIT: bir işlev sembolü (bobin, kontak, kesinti noktası …) seçin'), true); return; }
  const f0 = sel[0];
  let partners = [];
  if (f0.kind === 'interrupt') {
    const { groups } = interruptGroups(m.interrupts);
    partners = (groups.get(String(f0.name).trim().toLocaleUpperCase('tr')) || []).filter((f) => f !== f0);
  } else if (f0.full) partners = (m.byKey.get(f0.full)?.functions || []).filter((f) => f !== f0);
  if (!partners.length) { H.toast(t('CREFGIT: {v} için eş işlev yok', { v: f0.dt || f0.name || '' }), true); return; }
  if (partners.length === 1) { goToFn(partners[0]); return; }
  const pick = await sized(H, '520px', (f, resolve, close) => {
    f.append(h('h2', {}, t('Eşler — {v}', { v: f0.full || f0.name })),
      h('div', { style: 'max-height:55vh;overflow:auto' }, ...partners.map((p) => h('div', { class: 'row', style: 'gap:6px;align-items:center' },
        h('code', {}, FN_KINDS[p.kind].short), h('span', {}, p.bn || ''), h('span', { class: 'muted' }, fnWhere(p, f0)),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(p); close(); } }, t('Git'))))),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
  if (pick) goToFn(pick);
}

// ---------------------------------------------------------------- KONTAKATA

async function assignDialog() {
  const H = getHost(), { h } = H;
  const m = model();
  const sel = selectedFns(m).filter((f) => !f.def.nodevice);
  if (!sel.length) { H.toast(t('KONTAKATA: kontak / klemens / buton sembolü seçin'), true); return; }
  const mains = m.devices.filter((d) => d.main);
  const res = await sized(H, '520px', (f, resolve, close) => {
    const listId = 'vc-dev-list';
    const inp = h('input', { list: listId, autofocus: true, placeholder: '-K1 ya da =KUM-K1', value: sel[0].dt || '', style: 'width:220px' });
    const dl = h('datalist', { id: listId }, ...mains.map((d) => h('option', { value: d.full }, `${FN_KINDS[d.main.kind].short} ${addressOf(d.main, null, settingsOf(modelDoc())) || ''}`)));
    const pins = h('input', { type: 'checkbox', checked: true });
    const info = h('div', { class: 'muted' });
    const upd = () => {
      const tl = resolveTarget(inp.value, m);
      info.textContent = tl.error || (tl.dev ? tn('{full}: {v} — {n} kontak{v2}', tl.dev.contacts.length, { full: tl.dev.full, v: FN_KINDS[tl.dev.main?.kind]?.label || t('ana işlevsiz cihaz'), v2: tl.dev.capText ? t(' (kapasite {capText})', { capText: tl.dev.capText }) : '' }) : tl.struct ? t('Yeni DT {dt}: yazdığınız yapı kullanılır', { dt: inp.value.trim() }) : t('Yeni DT {dt}: sayfanın yapısı kullanılır', { dt: tl.dt }));
    };
    inp.oninput = upd; upd();
    f.append(h('h2', {}, tn('KONTAKATA — {n} işlev', sel.length)),
      h('p', { class: 'muted' }, sel.map((x) => `${FN_KINDS[x.kind].short}${x.dt ? ' ' + x.dt : ''}`).join(', ')),
      h('div', { class: 'row', style: 'gap:8px;align-items:center' }, t('Cihaz'), inp, dl), info,
      h('label', { class: 'row', style: 'gap:6px' }, pins, t('Eksik uç adlarını cihazdaki sıradaki numarayla ata')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const tl = resolveTarget(inp.value, m); if (tl.error) { info.textContent = tl.error; return; } resolve({ t: tl, pins: pins.checked }); close(); } }, tc('atama', 'Bağla'))));
  });
  if (!res) return;
  const per = assignFunctions(sel, res.t, m, { pins: res.pins });
  if (!per.size) { H.toast(t('KONTAKATA: değişiklik yok')); return; }
  commitAcross(H.doc, per, tn('KONTAKATA: {n} işlev → {v}', sel.length, { v: res.t.dev?.full || res.t.dt }), { journal: { cmd: 'KONTAKATA' } });
  modelDoc().dirty = true;
  H.renderer.request?.();
  schedulePanel();
}

/** Yazılan cihaz → {dev?, dt, struct?, error?}: tam tanım eşleşmesi, yoksa tek DT eşleşmesi, yoksa yeni DT */
export function resolveTarget(text, m) {
  const s = String(text ?? '').trim();
  if (!s) return { error: t('Cihaz (DT) yazın') };
  const byFull = m.devices.find((d) => d.full === s || d.full.toUpperCase() === s.toUpperCase());
  if (byFull) return { dev: byFull, dt: byFull.dt, struct: byFull.main?.struct || byFull.functions[0].struct };
  const lv = productLevels(s.includes('-') ? s.slice(s.lastIndexOf('-')) : s);
  if (!lv) return { error: t('"{s}" geçerli bir cihaz etiketi değil (ör. -K1)', { s }) };
  const dt = '-' + lv.join('.');
  // yapı yazılmışsa ("=KUM-K1") aynı numaralı cihaz yalnız o yapıda aranır; yoksa yeni DT o yapıyla açılır
  const P = s.includes('-') && !s.startsWith('-') ? parseRefdes(s) : null, want = STRUCT_PREFIXES.filter((k) => P?.aspects[k]?.length);
  const same = m.devices.filter((d) => d.prod && d.prod.join('.') === lv.join('.') && want.every((k) => { const a = (d.main?.struct || d.functions[0].struct)?.aspects?.[k] || []; return a.join('.').toUpperCase() === P.aspects[k].join('.').toUpperCase(); }));
  if (same.length === 1) return { dev: same[0], dt, struct: same[0].main?.struct || same[0].functions[0].struct };
  if (same.length > 1) return { error: t('{dt} birden çok yapıda var ({v}) — tam tanımı yazın', { dt, v: same.map((d) => d.full).join(', ') }) };
  return want.length ? { dt, struct: { aspects: Object.fromEntries(want.map((k) => [k, P.aspects[k]])), terminal: null } } : { dt };
}

/** İşlevleri cihaza bağlama + (isteğe bağlı) eksik uç adları — tek değişiklik haritası */
export function assignFunctions(sel, tl, m, o = {}) {
  let pins = null;
  if (o.pins && tl.dev) {
    const set = new Set(sel);
    const virt = { ...tl.dev, functions: [...tl.dev.functions.filter((f) => !set.has(f)), ...sel] };
    pins = new Map(planPinNumbers([virt], { only: (f) => set.has(f) }).map((p) => [p.fn, p.bn]));
  } else if (o.pins) {
    const virt = { functions: sel };
    pins = new Map(planPinNumbers([virt], {}).map((p) => [p.fn, p.bn]));
  }
  return assignChanges(sel, { dt: tl.dt, struct: tl.struct || null }, { pins });
}

// ---------------------------------------------------------------- UCNUM

async function pinDialog() {
  const H = getHost(), { h } = H;
  const m = model();
  const res = await sized(H, '520px', (f, resolve, close) => {
    const all = h('input', { type: 'checkbox' });
    const out = h('div', { class: 'muted', style: 'max-height:40vh;overflow:auto' });
    const upd = () => {
      const plan = planPinNumbers(m.devices, { mode: all.checked ? 'all' : 'missing' });
      out.replaceChildren(...(plan.length ? plan.slice(0, 200).map((p) => h('div', {}, `${p.fn.dt} ${FN_KINDS[p.fn.kind].short}: ${p.old || '—'} → ${p.bn}`)) : [h('div', {}, t('Değişiklik yok'))]), ...(plan.length > 200 ? [h('div', {}, `… +${plan.length - 200}`)] : []));
    };
    all.onchange = upd; upd();
    f.append(h('h2', {}, t('Uç adları (UCNUM)')),
      h('p', { class: 'muted' }, t('Yardımcı kontaklar: sıra no + işlev hanesi (açan 1-2, kapayan 3-4, değişken 1-2-4); ana kontaklar kutup sırası (1-2, 3-4, 5-6); bobin A1-A2; klemens dizide sıradaki numara.')),
      h('label', { class: 'row', style: 'gap:6px' }, all, t('Tümünü yeniden numarala (dolu adlar dahil)')), out,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ mode: all.checked ? 'all' : 'missing' }); close(); } }, t('Uygula'))));
  });
  if (!res) return;
  const plan = planPinNumbers(model().devices, { mode: res.mode });
  if (!plan.length) { H.toast(t('UCNUM: değişiklik yok')); return; }
  commitAcross(H.doc, pinChanges(plan), tn('UCNUM: {n} işlev', plan.length), { journal: { cmd: 'UCNUM' } });
  modelDoc().dirty = true;
  H.renderer.request?.();
  schedulePanel();
}

// ---------------------------------------------------------------- Cihazlar paleti

function showPalette() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-devices"]');
  if (b) b.click(); else if (S.panelEl) renderPalette(S.panelEl);
}
function schedulePanel() {
  if (!S.panelEl || S.refreshTimer || typeof setTimeout === 'undefined') return;
  S.refreshTimer = setTimeout(() => { S.refreshTimer = 0; if (S.panelEl?.isConnected && !S.panelEl.closest?.('.hidden')) renderPalette(S.panelEl); }, 300);
}

const PF = { text: '', onlyIssues: false };
function renderPalette(el) {
  S.panelEl = el;
  const H = getHost();
  const md = H?.modelDoc;
  if (!md) return;
  const { h } = H;
  let m, plan;
  try { m = model(); plan = planCrossref(md, { model: m }); } catch (err) { el.replaceChildren(h('p', {}, t('Cihazlar okunamadı: {message}', { message: err.message }))); return; }
  const st = settingsOf(md);
  const stale = new Set(plan.stale.map((s) => s.fn));
  const nStale = changeCount(plan.per);
  const btn = (label, title, fn) => h('button', { class: 'btn small', type: 'button', title, onclick: fn }, label);
  const q = h('input', { placeholder: t('Ara (DT, tür, adres)'), value: PF.text, style: 'width:100%', oninput: () => { PF.text = q.value; draw(); } });
  const only = h('input', { type: 'checkbox', checked: PF.onlyIssues, onchange: () => { PF.onlyIssues = only.checked; draw(); } });
  const list = h('div', { class: 'dev-list' });
  const row = (f, from) => h('div', { class: 'row', style: `gap:6px;align-items:center;padding-left:12px${stale.has(f) ? ';color:var(--warn, #c80)' : ''}` },
    h('code', { style: 'min-width:56px' }, FN_KINDS[f.kind].short), h('span', { style: 'min-width:56px' }, f.bn || '—'),
    h('span', { class: 'muted', style: 'flex:1' }, `${addressOf(f, from, st) || t('(sayfasız)')} · ${f.sheet}${f.cref ? ` · ${f.cref}` : ''}`),
    btn(t('Git'), t('Bu işleve git'), () => goToFn(f)));
  const draw = () => {
    const tl = PF.text.trim().toLocaleLowerCase('tr');
    const match = (d) => !tl || [d.full, ...d.functions.map((f) => `${FN_KINDS[f.kind].label} ${f.bn || ''} ${addressOf(f, null, st)}`)].some((s) => String(s).toLocaleLowerCase('tr').includes(tl));
    const issues = (d) => (!d.main && d.contacts.length) || capacityExcess(d).length || d.functions.some((f) => stale.has(f));
    const items = [];
    for (const d of m.devices) {
      if (!match(d) || (PF.onlyIssues && !issues(d))) continue;
      const cc = contactCounts(d);
      const capTxt = d.capacity ? ` · ${CONTACT_ORDER.filter((k) => d.capacity[k] || cc[k]).map((k) => `${FN_KINDS[k].short} ${cc[k]}/${d.capacity[k]}`).join(' ')}` : '';
      const head = h('div', { class: 'row', style: 'gap:6px;align-items:center;margin-top:6px' }, h('b', {}, d.full),
        h('span', { class: 'muted' }, tn('{v} · {n} işlev{capTxt}', d.functions.length, { v: d.main ? FN_KINDS[d.main.kind].label : t('ana işlev yok'), capTxt })),
        capacityExcess(d).length ? h('span', { style: 'color:var(--err, #d33)' }, t('kapasite aşıldı')) : null,
        !d.main && d.contacts.length ? h('span', { style: 'color:var(--err, #d33)' }, t('bobin yok')) : null);
      items.push(head, ...[...d.functions].sort(functionOrder).map((f) => row(f, d.main)));
    }
    if (!PF.onlyIssues || m.unassigned.length) {
      const un = m.unassigned.filter((f) => !tl || FN_KINDS[f.kind].label.toLocaleLowerCase('tr').includes(tl));
      if (un.length) items.push(h('h3', {}, t('Bağlanmamış işlevler ({n})', { n: un.length })), ...un.map((f) => row(f, null)));
    }
    const { groups, unnamed } = interruptGroups(m.interrupts);
    const ig = [...groups].filter(([k]) => !tl || k.toLocaleLowerCase('tr').includes(tl));
    if (ig.length || unnamed.length) {
      items.push(h('h3', {}, t('Kesinti noktaları ({n})', { n: m.interrupts.length })));
      for (const [k, l] of ig) items.push(h('div', { class: 'row', style: 'gap:6px;margin-top:4px' }, h('b', {}, k), h('span', { class: 'muted' }, tn('{n} nokta{v}', l.length, { v: l.length < 2 ? t(' — eşi yok') : '' }))), ...l.map((f) => row(f, null)));
      if (unnamed.length) items.push(h('div', { class: 'muted' }, t('Adsız: {n}', { n: unnamed.length })), ...unnamed.map((f) => row(f, null)));
    }
    if (!items.length) items.push(h('p', { class: 'muted' }, m.fns.length ? t('Eşleşen kayıt yok') : t('Çizimde işlev sembolü yok. Semboller sekmesinin "Şema (IEC 60617)" grubundan bobin, kontak, buton … yerleştirin; DT ile aynı cihaza bağlayın (KONTAKATA).')));
    list.replaceChildren(...items);
  };
  draw();
  el.replaceChildren(
    h('div', { class: 'section-title' }, t('Cihazlar ve işlevler')),
    h('p', { class: 'muted' }, t('{n} cihaz · {n2} işlev · otomatik güncelleme {v}{v2}', { n: m.devices.length, n2: m.fns.length, v: st.auto ? t('açık') : t('kapalı'), v2: nStale ? tn(' · {nStale} değişiklik bekliyor', nStale, { nStale }) : t(' · güncel') })),
    h('div', { class: 'row', style: 'gap:4px;flex-wrap:wrap' },
      btn(t('Güncelle'), t('Tüm projede çapraz başvuruları güncelle (CAPRAZGUNCELLE)'), () => { const r = runUpdate({ label: t('CAPRAZREF: güncelle') }); H.toast(r.text); renderPalette(el); }),
      btn(t('Ayarlar…'), t('CAPRAZREF diyaloğu'), () => H.editor.run('crefDialog')),
      btn(t('Denetle'), t('Bulguları Mesajlar paletinde göster'), () => { showFindings(); }),
      btn(t('Uç adları…'), 'UCNUM', () => H.editor.run('pinNum'))),
    q, h('label', { class: 'row', style: 'gap:6px' }, only, t('Yalnız sorunlu / güncel olmayan')),
    list,
    h('p', { class: 'muted' }, t('Türler: {v}', { v: KIND_KEYS.map((k) => FN_KINDS[k].short).join(', ') })));
}

// testler ve öteki eklentiler için
export { buildDevices, collectFunctions };
