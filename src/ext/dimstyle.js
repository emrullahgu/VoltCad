// Ölçü stili yöneticisi (Ü3.8): DIMSTYLE iletişim kutusu (oluştur / değiştir / geçersiz kıl / karşılaştır / sil),
// -DIMSTYLE (komut satırı: Kaydet / Geri yükle / Durum / Uygula / Liste), DIMOVERRIDE (DOV).
// Saf mantık: src/dimstyle.js · belge: docs/features/dimstyle.md · testler: tests/dimstyle.test.js
// Kalıcılık: .vcad docExt.dimstyle (registerNativeHook); DXF'te DIMSTYLE tablo kayıtları (registerDxfFinalizer) + ölçünün stil
// adı ve geçersiz kılmaları VOLTCAD XDATA "_dimstyle" alanında; DXF/DWG okumasında DIMSTYLE tablosu içe alınır (registerLoadHook).
// Bağlantı: çekirdek DIMSTYLE / D komutu app.dimStyleDialog'u açar; burada o özellik yöneticiye yönlendirilir (eski basit
// iletişim kutusu app.dimStyleDialogLegacy). Yeni ölçüler editor.dimProps üzerinden geçerli stil + geçersiz kılmaları alır.
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerInit, registerNativeHook, registerLoadHook, registerXdataField,
  registerDxfFinalizer, registerDxfHeaderHook, registerDimStyleRef, getHost,
} from '../ext-api.js';
import {
  DS_VARS, VAR_NAMES, STANDARD, dsState, effectiveStyle, setCurrent, setOverride, clearOverrides, saveOverridesToStyle, createStyle,
  renameStyle, deleteStyle, errorText, compareStyles, propsFromStyle, fromLegacy, toLegacy, normalizeStyle, normalizeOverrides,
  findName, styleUsage, renamedTo, restyleChanges, isAnyDim, nativeDim, setNativizer, applyCurrentChanges, overrideDimsChanges, serialize, load, importDimStyles,
  dimStyleRecords, dimStylePairs, dimOverridePairs, dimXdata, setDimXdata, suffixOf, postOf, nameError, styleFromDim, hasOverrides,
} from '../dimstyle.js';
import { dimRefHandle, latePairs, varsFromPairs } from '../dim/dxfref.js';
import { nativizeDim } from '../dim/nativize.js';
import { asciiEscape, decodeU } from '../dxf/sourcedoc.js';
import { commitAcross } from '../multicommit.js';
import { t, numLocale, parseNum } from '../i18n.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const msg = (s, err = false) => getHost()?.app?.message?.(s, err);
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
/** Seçenek girişi: büyük harf, Türkçe harfler ASCII karşılığına (dimtxt → DIMTXT, sil → SIL) */
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);

/** Stil tablosunun sahibi: model belgesi (pafta belgesindeki ölçüler de aynı tabloyu kullanır) */
export function styleDoc(H = getHost()) { return H?.modelDoc || H?.editor?.doc || null; }
/** Otomatik yazı yüksekliği (DIMTXT = 0): eski davranışla aynı kaynak */
export function autoH(H = getHost()) {
  const a = H?.app, ed = H?.editor;
  const h = +a?.dimTextHeight || (ed?.defaultTextHeight ? +ed.defaultTextHeight() : 0);
  return h > 0 ? h : 2.5;
}
const propOpts = (doc, H) => ({ h0: autoH(H), units: doc?.units ?? 4 });
/** Ölçü öğeleri ed.doc'ta (pafta olabilir), stil tablosu model belgesinde: ikisini birleştiren görünüm */
function view(ed, H = getHost()) {
  const md = styleDoc(H) || ed.doc;
  dsState(md);
  return { items: ed.doc.items, units: md.units, _dimStyles: md._dimStyles };
}
/** Tablo ilk kez kurulurken eski tek stil (app.dimStyle tercihi) Standard'a taşınır */
export function ensureTable(doc, H = getHost()) {
  if (!doc) return null;
  if (!doc._dimStyles) {
    const s = dsState(doc);
    const legacy = H?.app?.dimStyle;
    if (legacy && typeof legacy === 'object') s.tbl[STANDARD] = normalizeStyle({ ...s.tbl[STANDARD], ...fromLegacy(legacy) }, STANDARD);
  }
  return dsState(doc);
}
/**
 * Geçerli stili + geçersiz kılmalarını yeni çizimlerin varsayılanı yapar (app.dimStyle kalıcı kullanıcı tercihidir; DIMDLI korunur).
 * Yalnız kullanıcının açık isteğiyle çağrılır: açılan çizimin stil değerleri kullanıcının tercihine kendiliğinden yazılmaz.
 */
export function saveAsDefault(H = getHost()) {
  const doc = styleDoc(H), app = H?.app;
  if (!doc?._dimStyles || !app) return false;
  const st = effectiveStyle(doc);
  app.dimStyle = { ...(app.dimStyle || {}), ...toLegacy(st, doc.units), ...(st.DIMDEC < 0 ? { prec: null } : {}) }; // otomatik hane otomatik kalır
  app.onDraftingChange?.(); // main.js: tercihleri hemen kaydeder (savePrefs)
  return true;
}
/**
 * Stil tablosunu değiştirir ve ölçülere yansıtır (model, blok tanımları, bütün paftalar) — tek geri alma adımı. Adım bulunulan
 * alanın belgesine yazılır (commitAcross); geri al / yinele tabloyu da değiştirir. Değişiklik yoksa adım açılmaz.
 * @returns {number} güncellenen ölçü sayısı
 */
export function commitStyles(ed, doc, state, { label = t('Ölçü stilleri'), renames = [], touched = [], update = true } = {}) {
  const H = getHost();
  const before = clone(doc._dimStyles), after = clone(state);
  const { per, blocks, n } = restyleChanges(doc, dsState({ _dimStyles: after }).tbl, { renames, touched, update, ...propOpts(doc, H) });
  if (!n && JSON.stringify(before) === JSON.stringify(after)) return 0;
  const set = (st, side) => {
    doc._dimStyles = clone(st);
    doc.dirty = true;
    if (!blocks.length) return;
    for (const x of blocks) x.b.entities = x[side];
    doc.rebuildAll();
    for (const L of doc.layouts || []) L._doc?.rebuildAll();
  };
  set(after, 'after');
  commitAcross(ed?.doc || doc, per, label, { undo: () => set(before, 'before'), redo: () => set(after, 'after'), journal: { cmd: 'DIMSTYLE' } });
  H?.renderer?.request?.();
  return n;
}

/** Örnek değer yazısı (önizleme): 1234,5678 → stilin hane / ayırıcı / katsayı / sonekine göre */
export function sampleText(st, units = 4) {
  const p = propsFromStyle(st, { h0: 2.5, units });
  const v = 1234.5678 * (p._lfac || 1);
  let s = v.toFixed(p._prec);
  if (p._dsep === ',') s = s.replace('.', ',');
  const post = String(st.DIMPOST || '');
  return post.includes('<>') ? post.replace('<>', s) : s + post;
}

// dosyadan gelen (blok grafikli) ölçüler: stil / geçersiz kılma uygulanınca VoltCAD ölçüsüne çevrilir
setNativizer(nativizeDim);

// ================================================================ kalıcılık
registerNativeHook({ key: 'dimstyle', save: (doc) => serialize(doc), load: (doc, data) => { if (data) load(doc, data); else delete doc._dimStyles; } });
registerLoadHook((db, doc) => {
  if (!db?.dimstyles?.length) { delete doc._dimStyles; return; }
  const skipped = [];
  // libredwg'nin vermediği / tutamaçla verdiği değişkenler ham kayıttan tamamlanır (ok blokları, yazı stili, renkler, R2007+)
  const nat = db.pass?.nat || db.nat || null, up8 = (s) => String(s ?? '').trim().toUpperCase();
  const list = db.dimstyles.map((r) => { const raw = nat?.ds?.[up8(decodeU(String(r?.name ?? '')))] || nat?.ds?.[up8(r?.name)]; const x = { ...r }; if (typeof x.DIMTXSTY !== 'string') delete x.DIMTXSTY; return raw ? Object.assign(x, varsFromPairs(raw, nat.syms)) : x; });
  importDimStyles(doc, list, { current: typeof db.header?.DIMSTYLE === 'string' ? decodeU(db.header.DIMSTYLE) : null, skipped });
  if (skipped.length && doc === styleDoc()) msg(t('Adı geçersiz ya da yinelenen {n} ölçü stili alınmadı: {names}', { n: skipped.length, names: skipped.slice(0, 10).join(' · ') }), true);
  // dosyada yalnız AutoCAD varsayılan Standard'ı varsa tablo "kurulmamış" sayılır (eski tek stil tercihi geçerli kalır)
  const s = doc._dimStyles;
  if (Object.keys(s.tbl).length === 1 && !serialize(doc)) delete doc._dimStyles;
});
registerXdataField({ key: '_dimstyle', label: t('Ölçü stili'), get: (e) => dimXdata(e), set: (e, v) => { setDimXdata(e, v); } });
registerDxfHeaderHook((doc) => {
  const n = doc?._dimStyles ? dsState(doc).cur : null;
  return n ? [['$DIMSTYLE', [[2, asciiEscape(n)]]]] : []; // Türkçe ad \U+XXXX kaçışıyla
});
registerDxfFinalizer((w) => writeDimStyleTable(w));
// ölçünün 3 grubu gerçek stil adını gösterir; stilden farkları (_dovr, ek açıklama ölçeği, elle verilen boylar) DSTYLE XDATA'sıdır.
// Otomatik Standard'ın kaydı yazılmadığından (dimStyleRecords atlar) onu kullanan ölçü yazıcının VOLTCAD_n kaydında kalır.
const recCache = new WeakMap(); // yazım (extW) → Map(ad → kayıt)
registerDimStyleRef((e, w) => {
  const doc = w?.doc;
  if (!doc?._dimStyles) return null;
  let m = recCache.get(w);
  if (!m) recCache.set(w, (m = new Map(dimStyleRecords(doc, { h0: autoH() }).map((r) => [r.name, r]))));
  const r = m.get(e.styleName) || m.get(findName(dsState(doc).tbl, e.styleName));
  if (!e._native) return r ? { name: r.name, xd: null } : null; // dosyadan gelen ölçü: stil adı kalır, kendi DSTYLE'ı dxfpass'te korunur
  return r ? { name: r.name, xd: dimOverridePairs(e, r, (k, n) => dimRefHandle(w, k, n)) } : null;
});

/**
 * DIMSTYLE tablo kayıtlarını DXF çiftlerine yazar: aynı adlı kayıt (ör. Standard) yerinde düzeltilir, gerisi eklenir.
 * (Yazıcının VOLTCAD_n kayıtları Standard'ı şablon alır ama DIMSCALE = 1'i kendisi yazar: Standard'ın gerçek DIMSCALE'i güvenle yazılır.)
 */
export function writeDimStyleTable(w) {
  const doc = w?.doc;
  if (!doc?._dimStyles || !w.P || !w.tableRange) return 0;
  const recs = dimStyleRecords(doc, { h0: autoH() });
  if (!recs.length) return 0;
  const P = w.P, { s, e } = w.tableRange('DIMSTYLE');
  if (s < 0 || e < 0) return 0;
  const existing = new Map();
  let tpl = null;
  for (let i = s + 1; i < e; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'DIMSTYLE') continue;
    let j = i + 1; while (j < P.length && P[j][0] !== 0) j++;
    const pairs = P.slice(i, j);
    tpl ||= pairs;
    const nm = pairs.find((x) => x[0] === 2)?.[1];
    if (nm != null) existing.set(String(nm).toUpperCase(), { i, j });
  }
  if (!tpl) return 0;
  const opts = { num: (v) => w.num(v), enc: (x) => w.enc(x), ref: (k, n) => dimRefHandle(w, k, n) };
  const withLate = (r, pairs) => { const x = latePairs(r); if (x.length) w.ensureApp?.('VOLTCAD'); return [...pairs.filter((p) => p[0] < 1000), ...x]; };
  const adds = [];
  // yerinde düzeltmeler sondan başa (dizinler kaymasın)
  const inPlace = recs.filter((r) => existing.has(String(w.enc(r.name)).toUpperCase()) || existing.has(r.name.toUpperCase()));
  const spots = inPlace.map((r) => ({ r, at: existing.get(String(w.enc(r.name)).toUpperCase()) || existing.get(r.name.toUpperCase()) })).sort((a, b) => b.at.i - a.at.i);
  for (const { r, at } of spots) P.splice(at.i, at.j - at.i, ...withLate(r, dimStylePairs(r, P.slice(at.i, at.j), opts)));
  for (const r of recs) if (!inPlace.includes(r)) adds.push(withLate(r, dimStylePairs(r, tpl, { ...opts, handle: w.H() })));
  w.addRecords('DIMSTYLE', adds);
  return recs.length;
}

// ================================================================ arayüz bağlantısı
registerInit((H) => {
  const app = H?.app, ed = H?.editor;
  // yeni ölçüler: geçerli stil + geçersiz kılmalar (tablo kurulmamışsa eski app.dimStyle davranışı)
  if (ed && typeof ed.dimProps === 'function' && !ed.__dimStyleWrap) {
    const orig = ed.dimProps.bind(ed);
    ed.dimProps = () => {
      const doc = styleDoc(H);
      if (!doc?._dimStyles) return orig();
      const s = dsState(doc);
      const p = propsFromStyle({ ...s.tbl[s.cur], ...s.ovr }, propOpts(doc, H));
      const o = normalizeOverrides(s.ovr);
      return Object.keys(o).length ? { ...p, _dovr: o } : p;
    };
    ed.__dimStyleWrap = true;
  }
  // çekirdek DIMSTYLE komutu → yönetici (main.js sonradan atasa da: eski sürüm Legacy olarak saklanır)
  if (app) {
    let legacy = typeof app.dimStyleDialog === 'function' ? app.dimStyleDialog : null;
    try {
      Object.defineProperty(app, 'dimStyleDialog', { configurable: true, enumerable: true, get: () => () => dimStyleManager(H.editor), set: (fn) => { legacy = fn; } });
      Object.defineProperty(app, 'dimStyleDialogLegacy', { configurable: true, get: () => legacy });
    } catch { /* yok say: eski iletişim kutusu kalır */ }
  }
});

// ================================================================ DIMSTYLE iletişim kutusu
registerCommand(['DIMSTYLEMANAGER', 'OLCUSTILLERI', 'ÖLÇÜSTİLLERİ', 'DDIM'], 'dimstylemgr');
registerAction('dimstylemgr', (ed) => dimStyleManager(ed));

/**
 * Ölçü stili yöneticisi. Çalışma kopyası üzerinde çalışır; Tamam'da tablo belgeye yazılır, yeniden adlandırılan / değişen
 * stilleri kullanan ölçüler (isteğe bağlı) tek geri alma adımında güncellenir.
 */
export function dimStyleManager(ed) {
  const H = getHost(), h = H.h, doc = styleDoc(H) || ed.doc;
  ensureTable(doc, H);
  const work = { _dimStyles: clone(doc._dimStyles) };
  const S = () => dsState(work);
  const renames = []; // [from, to]
  const touched = new Set(); // değişen stil adları
  let sel = S().cur, target = 'style'; // 'style' | 'override'
  const usage = styleUsage(doc); // belgedeki adlarla; yeniden adlandırılanlar renamedTo ile yeni ada sayılır
  const countOf = (n) => { let c = 0; for (const [k, v] of usage) if (renamedTo(k, renames).toUpperCase() === n.toUpperCase()) c += v; return c; };
  return H.openDlg((f, resolve, close) => {
    const list = h('select', { size: 9, style: 'min-width:190px' });
    const info = h('div', { class: 'muted', style: 'font-size:11px;margin-top:4px' });
    const sample = h('div', { style: 'font:13px monospace;margin:6px 0;padding:4px 6px;border:1px solid var(--border,#555);border-radius:4px' });
    const fill = () => {
      const s = S();
      list.replaceChildren(...Object.keys(s.tbl).sort((a, b) => (a === STANDARD ? -1 : b === STANDARD ? 1 : a.localeCompare(b, numLocale()))).map((k) => h('option', { value: k, selected: k === sel },
        `${k}${k === s.cur ? t(' (geçerli)') : ''} · ${countOf(k)}`)));
      info.textContent = t('Geçerli: {cur}{ovr}', { cur: s.cur, ovr: hasOverrides(work) ? t(' + geçersiz kılmalar ({n})', { n: Object.keys(s.ovr).length }) : '' });
    };
    // ---------------- düzenleme alanları
    const F = {};
    const numIn = (k) => h('input', { type: 'number', step: 'any', min: String(Math.max(0, DS_VARS[k].min ?? 0)), style: 'width:7em' });
    for (const k of ['DIMSCALE', 'DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP', 'DIMLFAC', 'DIMTSZ']) F[k] = numIn(k);
    F.DIMDEC = h('select', {}, h('option', { value: '-1' }, t('Otomatik')), ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: String(n) }, String(n))));
    F.DIMADEC = h('select', {}, ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((n) => h('option', { value: String(n) }, String(n))));
    F.DIMDSEP = h('select', {}, h('option', { value: ',' }, t('Virgül (12,5)')), h('option', { value: '.' }, t('Nokta (12.5)')));
    F.suffix = h('input', { type: 'text', placeholder: t('örn. " mm" veya " m"'), style: 'width:9em' });
    F.desc = h('input', { type: 'text', style: 'width:16em' });
    const tgtStyle = h('input', { type: 'radio', name: 'dstgt', checked: true, style: 'width:auto' });
    const tgtOvr = h('input', { type: 'radio', name: 'dstgt', style: 'width:auto' });
    const baseOf = () => (target === 'override' ? S().tbl[S().cur] : S().tbl[sel]);
    const shown = () => (target === 'override' ? { ...S().tbl[S().cur], ...S().ovr } : S().tbl[sel]);
    const show = () => {
      const st = shown();
      if (!st) return;
      for (const k of ['DIMSCALE', 'DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP', 'DIMLFAC', 'DIMTSZ']) F[k].value = String(st[k]);
      F.DIMDEC.value = String(st.DIMDEC); F.DIMADEC.value = String(st.DIMADEC); F.DIMDSEP.value = st.DIMDSEP;
      F.suffix.value = suffixOf(st.DIMPOST); F.desc.value = st.desc || ''; F.desc.disabled = target === 'override';
      const ov = target === 'override' ? S().ovr : {};
      for (const k of VAR_NAMES) { const el = k === 'DIMPOST' ? F.suffix : F[k]; if (el) el.style.outline = k in ov ? '2px solid #e8a33c' : ''; }
      sample.textContent = t('Örnek: {s}', { s: sampleText(st, doc.units) });
      ovrRow.style.display = target === 'override' ? '' : 'none';
    };
    const read = () => {
      const vals = {};
      for (const k of ['DIMSCALE', 'DIMTXT', 'DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP', 'DIMLFAC', 'DIMTSZ']) vals[k] = parseNum(F[k].value);
      vals.DIMDEC = +F.DIMDEC.value; vals.DIMADEC = +F.DIMADEC.value; vals.DIMDSEP = F.DIMDSEP.value;
      vals.DIMPOST = String(st0().DIMPOST || '').includes('<>') && suffixOf(st0().DIMPOST) === F.suffix.value ? st0().DIMPOST : postOf(F.suffix.value);
      if (target === 'override') {
        for (const k of VAR_NAMES) if (vals[k] !== undefined) setOverride(work, k, vals[k]);
      } else {
        const k0 = sel;
        const before = JSON.stringify(S().tbl[k0]);
        S().tbl[k0] = normalizeStyle({ ...S().tbl[k0], ...Object.fromEntries(Object.entries(vals).filter(([, v]) => v !== undefined && !(typeof v === 'number' && Number.isNaN(v)))), desc: F.desc.value }, k0);
        if (JSON.stringify(S().tbl[k0]) !== before) touched.add(k0);
      }
      show(); fill();
    };
    const st0 = () => baseOf() || {};
    for (const el of Object.values(F)) el.addEventListener('change', read);
    tgtStyle.addEventListener('change', () => { target = 'style'; show(); });
    tgtOvr.addEventListener('change', () => { target = 'override'; show(); });
    list.addEventListener('change', () => { sel = list.value; if (target === 'override') { target = 'style'; tgtStyle.checked = true; } show(); });
    // ---------------- düğmeler
    const btn = (label, fn, title = '') => h('button', { class: 'btn small', type: 'button', title, onclick: fn }, label);
    const toast = (s, err = false) => H.toast?.(s, err);
    const nameIn = h('input', { type: 'text', placeholder: t('Stil adı'), style: 'width:10em' });
    const bCur = btn(t('Geçerli yap'), () => { setCurrent(work, sel); fill(); show(); });
    const bNew = btn(t('Yeni'), () => {
      const r = createStyle(S().tbl, nameIn.value || `${sel}_KOPYA`, sel);
      if (r.error) { toast(errorText(r.error), true); return; }
      sel = r.name; touched.add(r.name); nameIn.value = ''; fill(); show();
    }, t('Seçili stilden yeni stil'));
    const bRen = btn(t('Yeniden adlandır'), () => {
      const r = renameStyle(S().tbl, sel, nameIn.value);
      if (r.error) { toast(errorText(r.error), true); return; }
      if (S().cur === r.from) S().cur = r.name;
      renames.push([r.from, r.name]);
      if (touched.delete(r.from)) touched.add(r.name);
      sel = r.name; nameIn.value = ''; fill(); show();
    });
    const bDel = btn(t('Sil'), () => {
      const r = deleteStyle(S().tbl, sel, { current: S().cur, used: countOf(sel) });
      if (r.error) { toast(errorText(r.error), true); return; }
      touched.delete(sel); sel = S().cur; fill(); show();
    });
    const bFromDim = btn(t('Seçili ölçüden'), () => {
      const id = [...ed.sel].find((i) => isAnyDim(ed.doc.items.get(i)?.e));
      if (id == null) { toast(t('Önce bir VoltCAD ölçüsü seçin'), true); return; }
      const name = nameIn.value || t('Ölçüden');
      const err = nameError(S().tbl, name);
      if (err) { toast(errorText(err), true); return; }
      const st = styleFromDim(nativeDim(ed.doc, ed.doc.items.get(id).e) || ed.doc.items.get(id).e, name);
      S().tbl[st.name] = st; sel = st.name; touched.add(st.name); nameIn.value = ''; fill(); show();
    }, t('Seçili ölçünün özelliklerinden yeni stil'));
    const ovrRow = h('div', { class: 'row', style: 'display:none' },
      btn(t('Stile kaydet'), () => { const n = saveOverridesToStyle(work); if (n) touched.add(S().cur); target = 'style'; tgtStyle.checked = true; sel = S().cur; fill(); show(); toast(t('{n} geçersiz kılma stile yazıldı', { n })); }),
      btn(t('Geçersiz kılmaları temizle'), () => { clearOverrides(work); fill(); show(); }));
    // ---------------- karşılaştır
    const cmpA = h('select', {}), cmpB = h('select', {});
    const cmpOut = h('div', { style: 'font-size:12px;max-height:150px;overflow:auto' });
    const fillCmp = () => {
      const names = Object.keys(S().tbl);
      const opts = (cur) => names.map((k) => h('option', { value: k, selected: k === cur }, k));
      const a = cmpA.value || sel, b = cmpB.value || S().cur;
      cmpA.replaceChildren(...opts(a)); cmpB.replaceChildren(...opts(b));
    };
    const doCmp = () => {
      fillCmp();
      const a = S().tbl[cmpA.value], b = S().tbl[cmpB.value];
      const rows = compareStyles(a, b);
      cmpOut.replaceChildren(rows.length
        ? h('table', { class: 'grid' }, h('tr', {}, h('th', {}, t('Değişken')), h('th', {}, cmpA.value), h('th', {}, cmpB.value)),
          ...rows.map((r) => h('tr', {}, h('td', { title: r.label }, r.k), h('td', {}, String(r.a)), h('td', {}, String(r.b)))))
        : h('p', { class: 'muted' }, t('Fark yok')));
    };
    cmpA.addEventListener('change', doCmp); cmpB.addEventListener('change', doCmp);
    const updDims = h('input', { type: 'checkbox', checked: true, style: 'width:auto' });
    const asDef = h('input', { type: 'checkbox', style: 'width:auto' });
    const row = (label, el, hint) => h('label', { title: hint || '' }, label, el);
    f.append(h('h2', {}, t('Ölçü stili yöneticisi (DIMSTYLE)')),
      h('div', { style: 'display:flex;gap:14px;flex-wrap:wrap' },
        h('div', {}, list, info, h('div', { class: 'row' }, nameIn), h('div', { class: 'row' }, bNew, bRen), h('div', { class: 'row' }, bCur, bDel), h('div', { class: 'row' }, bFromDim)),
        h('div', { style: 'flex:1;min-width:320px' },
          h('div', { class: 'row' }, h('label', { class: 'chk' }, tgtStyle, t(' Seçili stili değiştir')), h('label', { class: 'chk' }, tgtOvr, t(' Geçerli stili geçersiz kıl'))),
          ovrRow, sample,
          h('div', { class: 'row' }, row(t('Yazı yüksekliği'), F.DIMTXT, DS_VARS.DIMTXT.label), row(t('Ok boyu'), F.DIMASZ, DS_VARS.DIMASZ.label), row(t('Genel ölçek'), F.DIMSCALE, DS_VARS.DIMSCALE.label)),
          h('div', { class: 'row' }, row(t('Uzatma kaçıklığı'), F.DIMEXO, DS_VARS.DIMEXO.label), row(t('Uzatma taşması'), F.DIMEXE, DS_VARS.DIMEXE.label), row(t('Yazı boşluğu'), F.DIMGAP, DS_VARS.DIMGAP.label)),
          h('div', { class: 'row' }, row(t('Ondalık hane'), F.DIMDEC), row(t('Açısal hane'), F.DIMADEC), row(t('Ondalık ayırıcı'), F.DIMDSEP)),
          h('div', { class: 'row' }, row(t('Ölçek katsayısı'), F.DIMLFAC, DS_VARS.DIMLFAC.label), row(t('Sonek'), F.suffix), row(t('Eğik çizgi boyu'), F.DIMTSZ, DS_VARS.DIMTSZ.label)),
          row(t('Açıklama'), F.desc),
          h('details', { style: 'margin-top:8px', ontoggle: doCmp }, h('summary', {}, t('Karşılaştır')), h('div', { class: 'row' }, cmpA, cmpB), cmpOut))),
      h('label', { class: 'chk', style: 'margin-top:8px' }, updDims, t(' Değişen / yeniden adlandırılan stilleri kullanan ölçüleri güncelle')),
      h('label', { class: 'chk', style: 'margin-top:4px' }, asDef, t(' Geçerli stili yeni çizimlerin varsayılanı yap')),
      h('p', { class: 'muted', style: 'font-size:11px;max-width:560px' }, t('Stiller çizimde saklanır (.vcad, DXF DIMSTYLE tablosu). Geçersiz kılmalar yalnız yeni ölçülere uygulanır; DIMOVERRIDE seçili ölçülere uygular.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const n = commitStyles(ed, doc, work._dimStyles, { renames, touched: [...touched], update: updDims.checked }); if (asDef.checked) saveAsDefault(H); resolve(work._dimStyles); close(); msg(n ? t('Ölçü stilleri kaydedildi · {n} ölçü güncellendi', { n }) : t('Ölçü stilleri kaydedildi')); } }, t('Tamam'))));
    fill(); show();
  });
}

// ================================================================ -DIMSTYLE (komut satırı)
registerCommand(['-DIMSTYLE', '-OLCUSTILI', '-ÖLÇÜSTİLİ'], 'dimstylecl');
registerTool('dimstylecl', (ed) => dimStyleCl(ed));

function statusLines(doc) {
  const s = dsState(doc), st = effectiveStyle(doc);
  return VAR_NAMES.map((k) => `${k} = ${JSON.stringify(st[k])}${k in s.ovr ? ' *' : ''}`);
}

export function dimStyleCl(ed) {
  const H = getHost(), doc = styleDoc(H) || ed.doc;
  const main = () => {
    const s = ensureTable(doc, H);
    return t('-DIMSTYLE — Geçerli: {cur}{ovr} [Kaydet(S)/Geri yükle(R)/Durum(ST)/Uygula(A)/Liste(?)] <Geri yükle>', { cur: s.cur, ovr: hasOverrides(doc) ? t(' + geçersiz kılmalar') : '' });
  };
  const tv = {
    st: 'main', picked: [],
    onValue(raw) {
      const s = String(raw).trim(), v = up(s);
      if (tv.st === 'main') {
        if (v === 'S' || v === 'KAYDET' || v === 'SAVE') { tv.st = 'save'; ed.setPrompt(t('-DIMSTYLE Kaydet — Yeni stil adı (geçerli stil + geçersiz kılmalar)')); return true; }
        if (v === 'R' || v === 'GERI' || v === 'RESTORE' || v === '') { tv.st = 'restore'; ed.setPrompt(t('-DIMSTYLE Geri yükle — Stil adı, ~ad (karşılaştır) veya Enter: ölçü seçin')); return true; }
        if (v === 'ST' || v === 'DURUM' || v === 'STATUS') { for (const L of statusLines(doc)) msg(L); return true; }
        if (v === '?' || v === 'L' || v === 'LISTE') { const s2 = dsState(doc), use = styleUsage(doc); msg(Object.keys(s2.tbl).map((k) => `${k}${k === s2.cur ? ' *' : ''} (${use.get(k.toUpperCase()) || 0})`).join(' · ')); return true; }
        if (v === 'A' || v === 'UYGULA' || v === 'APPLY') {
          const ids = [...ed.sel].filter((id) => isAnyDim(ed.doc.items.get(id)?.e));
          if (ids.length) { applyIds(ids); return true; }
          tv.st = 'apply'; ed.setPrompt(t('-DIMSTYLE Uygula — Ölçüleri seçin (Enter: bitir)')); return true;
        }
        if (/^[A-Z?]{1,2}$/.test(v)) { msg(t('Geçersiz seçenek: {s}', { s })); return true; }
        return false;
      }
      if (tv.st === 'save') {
        if (!s) { tv.st = 'main'; ed.setPrompt(main()); return true; }
        ensureTable(doc, H);
        const work = { _dimStyles: clone(doc._dimStyles) }, S = dsState(work);
        const exist = findName(S.tbl, s);
        const err = exist ? null : nameError(S.tbl, s);
        if (err) { msg(errorText(err), true); return true; }
        const name = exist || s;
        S.tbl[name] = normalizeStyle({ ...effectiveStyle(doc), desc: S.tbl[exist]?.desc || '' }, name);
        S.cur = name; S.ovr = {};
        const n = commitStyles(ed, doc, S, { label: t('Ölçü stilini kaydet'), touched: [name] }); // yeniden tanımlanan stilin ölçüleri güncellenir
        ed.finishTool(exist ? t('Stil yeniden tanımlandı: {name} (geçerli) · {n} ölçü güncellendi', { name, n }) : t('Stil kaydedildi: {name} (geçerli)', { name }));
        return true;
      }
      if (tv.st === 'restore') {
        if (!s) return true;
        if (s.startsWith('~')) {
          const k = findName(dsState(doc).tbl, s.slice(1));
          if (!k) { msg(errorText('missing'), true); return true; }
          const rows = compareStyles(effectiveStyle(doc), dsState(doc).tbl[k]);
          msg(rows.length ? rows.map((r) => `${r.k}: ${JSON.stringify(r.a)} → ${JSON.stringify(r.b)}`).join(' · ') : t('Fark yok'));
          return true;
        }
        const work = { _dimStyles: clone(doc._dimStyles) };
        if (!setCurrent(work, s)) { msg(errorText('missing'), true); return true; }
        commitStyles(ed, doc, dsState(work), { label: t('Geçerli ölçü stili') });
        ed.finishTool(t('Geçerli ölçü stili: {cur}', { cur: dsState(doc).cur }));
        return true;
      }
      return false;
    },
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it.e?.type === 'DIMENSION');
      if (id == null) { msg(t('Ölçü seçin')); return; }
      const e = ed.doc.items.get(id).e;
      if (tv.st === 'restore') {
        ensureTable(doc, H);
        const work = { _dimStyles: clone(doc._dimStyles) }, S = dsState(work);
        if (!e.styleName || !setCurrent(work, e.styleName)) {
          // tabloda olmayan ölçüden: özellikleri yeni stile alınır
          if (!isAnyDim(e)) { msg(t('Bu ölçünün stili tabloda yok'), true); return; }
          let name = t('Ölçüden'), k = 2;
          while (nameError(S.tbl, name)) name = `${t('Ölçüden')}_${k++}`;
          S.tbl[name] = styleFromDim(nativeDim(ed.doc, e) || e, name); S.cur = name; S.ovr = {};
        }
        commitStyles(ed, doc, S, { label: t('Geçerli ölçü stili') });
        ed.finishTool(t('Geçerli ölçü stili: {cur}', { cur: dsState(doc).cur }));
        return;
      }
      if (tv.st === 'apply' && isAnyDim(e) && !tv.picked.includes(id)) { tv.picked.push(id); msg(t('{n} ölçü seçildi', { n: tv.picked.length })); }
    },
    finish() {
      if (tv.st === 'apply' && tv.picked.length) { applyIds(tv.picked); return; }
      if (tv.st !== 'main') { tv.st = 'main'; ed.setPrompt(main()); return; }
      ed.finishTool();
    },
  };
  function applyIds(ids) {
    ensureTable(doc, H);
    const ch = applyCurrentChanges(view(ed, H), ids, propOpts(doc, H));
    if (ch.length) ed.doc.commit(t('Ölçü stilini uygula'), ch);
    ed.finishTool(t('{n} ölçüye {cur} uygulandı', { n: ch.length, cur: dsState(doc).cur }));
  }
  tv.prompt = main();
  return tv;
}

// ================================================================ DIMOVERRIDE (DOV)
registerCommand(['DIMOVERRIDE', 'DOV', 'OLCUGECERSIZ', 'ÖLÇÜGEÇERSİZ'], 'dimoverride');
registerTool('dimoverride', (ed) => dimOverrideTool(ed));

export function dimOverrideTool(ed) {
  const H = getHost(), doc = styleDoc(H) || ed.doc;
  const vars = {};
  const pre = [...ed.sel].filter((id) => isAnyDim(ed.doc.items.get(id)?.e));
  const tv = {
    st: 'var', key: null, clear: false, picked: [...pre],
    prompt: t('DIMOVERRIDE — Değişken adı (örn. DIMTXT) veya [Temizle(C)] (Enter: {what})', { what: pre.length ? t('{n} seçili ölçüye uygula', { n: pre.length }) : t('ölçü seç') }),
    onValue(raw) {
      const s = String(raw).trim(), v = up(s);
      if (tv.st === 'var') {
        if (v === 'C' || v === 'TEMIZLE' || v === 'CLEAR') { tv.clear = true; return tv.toPick(); }
        if (!s) return false;
        const k = VAR_NAMES.find((x) => x === v);
        if (!k) { msg(t('Bilinmeyen ölçü değişkeni: {s} ({list})', { s, list: VAR_NAMES.join(', ') }), true); return true; }
        tv.key = k; tv.st = 'val';
        ed.setPrompt(t('DIMOVERRIDE — {k} için yeni değer', { k }));
        return true;
      }
      if (tv.st === 'val') {
        const val = ['str', 'sep', 'blk', 'sty', 'color'].includes(DS_VARS[tv.key].kind) ? (s === '.' && DS_VARS[tv.key].kind !== 'sep' ? '' : s) : /^(on|off|a[cç]ık|kapal[ıi])$/i.test(s) ? (/^(on|a)/i.test(s) ? 1 : 0) : parseNum(s);
        if (normalizeOverrides({ [tv.key]: val })[tv.key] === undefined) { msg(t('Geçersiz değer: {s}', { s }), true); return true; }
        vars[tv.key] = val; tv.st = 'var';
        ed.setPrompt(t('DIMOVERRIDE — Başka değişken adı (Enter: uygula)'));
        return true;
      }
      return false;
    },
    toPick() {
      if (tv.picked.length) { tv.apply(); return true; }
      tv.st = 'pick'; ed.setPrompt(t('DIMOVERRIDE — Ölçüleri seçin (Enter: uygula)'));
      return true;
    },
    apply() {
      ensureTable(doc, H);
      const ch = overrideDimsChanges(view(ed, H), tv.picked, vars, { clear: tv.clear, ...propOpts(doc, H) });
      if (ch.length) ed.doc.commit(tv.clear ? t('Ölçü geçersiz kılmalarını temizle') : t('Ölçü geçersiz kıl'), ch);
      ed.finishTool(tv.clear ? t('{n} ölçünün geçersiz kılmaları temizlendi', { n: ch.length }) : t('{n} ölçüde {k} geçersiz kılındı', { n: ch.length, k: Object.keys(vars).join(', ') }));
    },
    onPoint(p) {
      if (tv.st !== 'pick') return;
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isAnyDim(it.e));
      if (id == null) { msg(t('VoltCAD ölçüsü seçin')); return; }
      if (!tv.picked.includes(id)) tv.picked.push(id);
      msg(t('{n} ölçü seçildi', { n: tv.picked.length }));
    },
    finish() {
      if (tv.st === 'val') { tv.st = 'var'; ed.setPrompt(tv.prompt); return; }
      if (tv.st === 'var') { if (!Object.keys(vars).length && !tv.clear) { ed.finishTool(); return; } tv.toPick(); return; }
      if (tv.st === 'pick') { if (tv.picked.length) tv.apply(); else ed.finishTool(); }
    },
  };
  return tv;
}

registerMenuItem({ label: t('Ölçü stili yöneticisi…'), kbd: 'DIMSTYLE', run: () => getHost().editor.run('dimstylemgr') });
registerMenuItem({ label: t('Ölçü geçersiz kıl (DIMOVERRIDE)'), kbd: 'DOV', run: () => getHost().editor.run('dimoverride') });

export const _test = { view, statusLines };
