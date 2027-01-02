// FIELD (canlı alanlar): yazı, çok satırlı yazı ve blok özniteliklerinde (antet) tarih, dosya, pafta adı/no/sayısı, pencere
// ölçeği, proje bilgileri, özel çizim özellikleri, nesne özellikleri (alan, uzunluk…) ve formül. Mantık: src/fields.js
//   FIELD (ALANEKLE, ALANDUZENLE)     alan ekle / seçili yazının ya da antet özniteliğinin alanını düzenle
//   UPDATEFIELD (ALANGUNCELLE)        seçili (seçim yoksa tüm) alanları güncelle — geri alınabilir
//   FIELDDISPLAY (ALANGOSTER)         alanların gri arka planı açık/kapalı (ekranda; çıktıya basılmaz)
//   FIELDEVAL (ALANDEGERLENDIR)       otomatik güncelleme olayları: açılış, kayıt, çizdirme, yeniden oluşturma (AutoCAD bitleri)
//   DWGPROPS (CIZIMOZELLIKLERI)       proje bilgileri ve özel çizim özellikleri
//   FIELDTOTEXT (ALANIMETNECEVIR)     seçili nesnelerdeki alanları düz metne çevir
//   REGEN (RE)                        çizimi yeniden oluştur (alanlar FIELDEVAL'e göre güncellenir)
// Yazıya alan kodu doğrudan da yazılabilir (TEXT, MTEXT, öznitelik): "Tarih: %<TARIH>%" girildiğinde alana dönüşür.
import { eachChange } from '../undomem.js';
import { textFromStyle } from '../text/curstyle.js';
import { registerCommand, registerAction, registerTool, registerMenuItem, registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerNativeHook, registerInit, registerPlotHook, registerSavePathHook, registerTxHook, getHost, extData, registerDocState, registry } from '../ext-api.js';
import {
  fieldEnv, noteOpened, fieldsBeforeSave, updateAllFields, restoreFieldsFromDxf, fieldDxfWriter, fieldDxfFinalizer, holdersOf, hasFields, syncHolder, applyTemplate,
  evaluateTemplate, contextFor, spaceOfDoc, fieldResolver, followCopiedTargets, keepPastedText, takenFids, makeFid, isFieldTemplate, splitFields, buildFieldCode, numberFormatString,
  propsForEntity, holderText, usesFileFields, FIELD_CATALOG, DATE_FORMATS, FILE_FORMATS, CASE_FORMATS, OBJECT_PROPS, EVAL_BITS, DEFAULT_FIELDEVAL, hasAcadForm, fieldKind, BAD,
} from '../fields.js';
import { SYSVARS } from '../sysvars.js';
import { tess, I, textWidth } from '../geometry.js';
import { previewEntity } from '../editor.js';
import { t, tn, tc } from '../i18n.js';
import { currentPath } from '../checkout.js';

const PREF_KEY = 'voltcad.fields';
/** Kullanıcı ayarları: display (FIELDDISPLAY), mask (FIELDEVAL), syntax (yeni kodların sözdizimi) */
export const fieldPrefs = (() => {
  const d = { display: 1, mask: DEFAULT_FIELDEVAL, syntax: 'vc' };
  try { const o = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || 'null'); if (o && typeof o === 'object') { if (o.display === 0 || o.display === 1) d.display = o.display; if (Number.isInteger(o.mask) && o.mask >= 0 && o.mask <= 31) d.mask = o.mask; if (o.syntax === 'acad') d.syntax = 'acad'; } } catch { /* yok say */ }
  return d;
})();
const savePrefs = () => { try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(fieldPrefs)); } catch { /* yok say */ } };
fieldEnv.mask = fieldPrefs.mask;
// (setvar "FIELDEVAL" …) ve SETVAR pencereyle aynı ayarı değiştirir
SYSVARS.define('FIELDEVAL', { type: 'int', scope: 'registry', default: DEFAULT_FIELDEVAL, min: 0, max: 31, desc: t('Alanların kendiliğinden güncellendiği olaylar (1 açılış, 2 kayıt, 4 yazdırma, 8 eTransmit, 16 yeniden oluşturma)'), get: () => fieldPrefs.mask, set: (v) => { fieldPrefs.mask = fieldEnv.mask = v; savePrefs(); } });
SYSVARS.define('FIELDDISPLAY', { type: 'int', scope: 'registry', default: 1, values: [0, 1], desc: t('Alanların gri arka planı (0 kapalı, 1 açık)'), get: () => fieldPrefs.display, set: (v) => { fieldPrefs.display = v; savePrefs(); getHost()?.renderer?.request?.(); } });

/** Proje kapsamlı özel çizim özellikleri (DWGPROPS "Özel") — .vcad ve tarayıcıda proje verisiyle saklanır */
const customProps = () => { const d = extData('fields', { custom: {} }); if (!d.custom || typeof d.custom !== 'object') d.custom = {}; return d.custom; };
const metaOf = () => { const p = getHost()?.project?.(); if (!p) return {}; p.meta = p.meta || {}; return p.meta; };
const baseOfPath = (p) => (p ? String(p).split(/[\\/]/).pop() : '');

// bağlam sağlayıcı: dosya, proje bilgileri, özel özellikler
/** Son değerlendirmede kullanılan dosya yolu (kayıt hedefi değişti mi denetimi) */
let lastBasePath = null;
fieldEnv.base = () => {
  const H = getHost();
  if (!H) return {};
  const app = H.app || {};
  const path = currentPath(app);
  lastBasePath = path;
  const meta = metaOf();
  return { file: { name: baseOfPath(path) || app.fileName || H.modelDoc?.name || '', path }, project: { ...meta }, custom: { ...customProps() }, login: meta.author || '' };
};

/** Alan içeren öğeler (doküman → kimlikler) — FIELDDISPLAY kaplaması ve UPDATEFIELD için */
const fieldItems = new WeakMap();
const fieldModels = new WeakSet();
fieldEnv.after = (rep) => {
  // Açılmamış paftada da alan olabilir. Sekme sırası değişince o antet de güncellenir.
  const model = rep.items.keys().next().value;
  if (model && rep.fields) fieldModels.add(model);
  else fieldModels.delete(model);
  for (const [d, ids] of rep.items) fieldItems.set(d, ids);
  if (rep.changed || rep.dropped) getHost()?.renderer?.request?.();
};

// ------------------------------------------------------------------ kayıt: DXF, yükleme, çizdirme
registerDxfWriter(fieldDxfWriter);
registerDxfFinalizer(fieldDxfFinalizer);
registry.fieldsBeforeSave = fieldsBeforeSave;
registerLoadHook((db, doc) => { restoreFieldsFromDxf(doc); });
registerNativeHook({ key: 'fieldsopen', save: () => undefined, load: (doc) => noteOpened(doc) });
// Masaüstü kaydı: DXF diyalogdan önce yazılır (eski dosya adıyla). Hedef farklıysa, kayıtta değerlendirme açıksa ve
// çizimde dosya adına bağlı alan varsa DXF yeni adla yeniden yazılır (AutoCAD vb. kaydedilen dosyanın adını görür).
registerSavePathHook((p) => p !== lastBasePath && !!(fieldEnv.mask & EVAL_BITS.save) && !!getHost()?.modelDoc && usesFileFields(getHost().modelDoc));

let lastPlot = { doc: null, t: 0 };
registerPlotHook((doc, o) => {
  const own = getHost()?.modelDoc, md = o?.layout?.modelDoc || (doc?._fieldFile ? doc : own) || doc;
  const now = Date.now();
  if (lastPlot.doc === md && now - lastPlot.t < 1500) return; // PUBLISH: tüm sayfalar için tek güncelleme
  lastPlot = { doc: md, t: now };
  updateAllFields(md, md._fieldFile ? { event: 'plot', base: { file: md._fieldFile }, keepProject: true } : { event: 'plot' }); // PUBLISH'e eklenen çizim: kendi dosya adı
});

// ------------------------------------------------------------------ çalışma anı: dinleyiciler, kaplama
let timer = 0, pending = null;
const PRI = { open: 3, regen: 1 };
function schedule(event, delay = 150) {
  if (!pending || PRI[event] > PRI[pending]) pending = event;
  clearTimeout(timer);
  timer = setTimeout(() => { const ev = pending; pending = null; runUpdate(ev); }, delay);
}
function runUpdate(event, opts = {}) {
  const H = getHost(), doc = H?.modelDoc;
  if (!doc) return null;
  try {
    const { project, custom } = fieldEnv.base(), sig = JSON.stringify([project, custom]), was = shownInfo.get(doc);
    const info = event !== 'open' && was != null && was !== sig, rep = updateAllFields(doc, { event, track: info && !doc.dirty, ...opts });
    shownInfo.set(doc, sig);
    // proje bilgisi değişti ve çizimdeki yazılar ya da alan bağları (ör. antet artık dosya adını değil proje adını izliyor) da değişti: DXF / DWG'de de
    // dosya artık eskidir (yıldız, kapanışta soru). Açılıştaki güncelleme sayılmaz
    if (info && (rep.changed || rep.rebound) && !doc.dirty) { doc.dirty = true; H.tabCore?.titleChanged?.(); }
    return rep;
  } catch (err) { console.warn('Alan güncellemesi başarısız', err); return null; }
}
/** Çizimin yazılarında görünen proje bilgisi (belge → imza) */
const shownInfo = new WeakMap();

/** Son işlemde alan kodu geçen yazı var mı (alan yokken her değişiklikte tüm çizimi taramamak için) */
function lastOpTouchesFields(doc) {
  const ops = [doc.undoStack?.at(-1), doc.redoStack?.at(-1)].filter(Boolean);
  for (const op of ops) for (const c of eachChange(op)) for (const e of [c.before, c.after]) for (const { h } of holdersOf(e)) if (typeof h._fld === 'string' || holderText(h).includes('%<')) return true;
  return false;
}
function anyFields() {
  const H = getHost();
  if (fieldModels.has(H.modelDoc)) return true;
  for (const d of [H.modelDoc, ...(H.modelDoc.layouts || []).map((L) => L._doc).filter(Boolean)]) if (fieldItems.get(d)?.size) return true;
  return false;
}

const watched = new WeakSet();
function watch(doc) {
  if (!doc || watched.has(doc)) return;
  watched.add(doc);
  doc.on((k) => {
    if (k === 'load') { schedule('open', 0); return; }
    if (k === 'change' && (anyFields() || lastOpTouchesFields(doc))) schedule('regen');
  });
}

registerDocState({ key: 'fields', restore: (doc) => watch(doc) }); // Ü5.9: her sekmenin belgesi izlenir
registerInit((H) => {
  watch(H.modelDoc);
  const r = H.renderer;
  if (r) {
    const prev = r.overlay;
    r.overlay = (ctx, rr) => { try { drawFieldMarks(ctx, rr); } catch (err) { console.warn('Alan kaplaması', err); } prev?.(ctx, rr); };
  }
  schedule('open', 0);
});

// ------------------------------------------------------------------ FIELDDISPLAY: gri arka plan
const polyCache = new WeakMap(); // it.prims → [[x,y]…][]
function textPoly(p) {
  const h = p.h, w = textWidth(p.str, h) * (p.wf || 1), pad = h * 0.15;
  const x0 = (p.ha === 'center' ? -w / 2 : p.ha === 'right' ? -w : 0) - pad, x1 = x0 + w + 2 * pad;
  const [y0, y1] = p.va === 'middle' ? [-0.65 * h, 0.65 * h] : p.va === 'top' ? [-1.3 * h, 0.2 * h] : p.va === 'bottom' ? [-0.05 * h, 1.45 * h] : [-0.3 * h, 1.2 * h];
  const c = Math.cos(p.rot || 0), s = Math.sin(p.rot || 0);
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => [p.x + x * c - y * s, p.y + x * s + y * c]);
}
function polysOf(it, doc) {
  const c = polyCache.get(it.prims);
  if (c) return c;
  const out = [];
  const e = it.e;
  if (e.type === 'TEXT' || e.type === 'MTEXT') { if (typeof e._fld === 'string') for (const p of it.prims) if (p.t === 'text') out.push(textPoly(p)); }
  else for (const { h } of holdersOf(e)) {
    if (typeof h._fld !== 'string') continue;
    const prims = [];
    try { tess(h, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles }, prims); } catch { continue; }
    const texts = prims.filter((p) => p.t === 'text');
    for (const p of texts) out.push(textPoly(p));
    // değeri boş alan: konumunda küçük işaret (alanın yeri görünsün)
    const sp = h.startPoint || h.text?.startPoint, th = h.textHeight || h.text?.textHeight;
    if (!texts.length && sp && th > 0 && !(h.flags & 1)) out.push(textPoly({ x: sp.x, y: sp.y, h: th, str: 'MM', wf: 1, ha: 'left', va: 'alphabetic', rot: h.rotation || h.text?.rotation || 0 }));
  }
  polyCache.set(it.prims, out);
  return out;
}
function drawFieldMarks(ctx, r) {
  const doc = (!r.layout?.active && r.layout?.paperDoc) || r.doc; // r6-pafta: MSPACE'te görünüm modeldir
  if (doc.isPaper && !watched.has(doc)) { watch(doc); schedule('open', 0); } // pafta ilk kez açıldı: alanları değerlendir
  if (!fieldPrefs.display) return;
  const ids = fieldItems.get(doc);
  if (!ids?.size) return;
  const [vx0, vy0, vx1, vy1] = r.viewRect();
  ctx.save();
  ctx.fillStyle = r.darkBg ? 'rgba(160,160,160,0.30)' : 'rgba(110,110,110,0.22)';
  ctx.beginPath();
  let n = 0;
  for (const id of ids) {
    const it = doc.items.get(id);
    const b = it?.bbox;
    if (!b || b[2] < vx0 || b[0] > vx1 || b[3] < vy0 || b[1] > vy1 || !doc.isVisible(it)) continue;
    for (const poly of polysOf(it, doc)) {
      poly.forEach(([x, y], i) => { const [sx, sy] = r.toScreen(x, y); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
      ctx.closePath(); n++;
    }
  }
  if (n) ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------ yardımcılar
const msg = (s, err = false) => getHost()?.app?.message?.(s, err);
/** Geçerli doküman için değerlendirme bağlamı (önizleme, FIELD) */
function currentContext(doc, event = 'manual') {
  const H = getHost(), md = H.modelDoc;
  return contextFor(md, spaceOfDoc(md, doc), fieldEnv.base(), { event, resolve: fieldResolver(md) });
}

registerTxHook({ before: (doc, changes) => { followCopiedTargets(doc._model || doc, changes); keepPastedText(doc._model || doc, doc, changes, () => fieldEnv.base?.() || {}); } }); // oda + alan etiketi birlikte kopyalanınca

/** Nesneye kalıcı alan kimliği verir (geri al/yinele kayıtlarına da işlenir: geri alınan değişiklik kimliği silmesin) */
function ensureFid(doc, id) {
  const it = doc.items.get(id);
  if (!it) return null;
  if (typeof it.e._fid === 'string') return it.e._fid;
  const fid = makeFid(takenFids(getHost().modelDoc));
  it.e._fid = fid;
  for (const op of [...doc.undoStack, ...doc.redoStack]) for (const c of eachChange(op)) if (c.id === id) { if (c.before) c.before._fid = fid; if (c.after) c.after._fid = fid; }
  doc.dirty = true;
  return fid;
}

// ------------------------------------------------------------------ UPDATEFIELD / FIELDTOTEXT
registerCommand(['UPDATEFIELD', 'ALANGUNCELLE', 'ALANLARIGUNCELLE'], 'updatefield');
registerAction('updatefield', (ed) => {
  const doc = ed.doc;
  const sel = [...ed.sel].filter((id) => doc.items.has(id));
  const ids = sel.length ? sel.filter((id) => hasFields(doc.items.get(id).e) || holdersOf(doc.items.get(id).e).some(({ h }) => isFieldTemplate(holderText(h)))) : [...doc.items.keys()];
  if (sel.length && !ids.length) { msg(t('Seçimde alan yok'), true); return; }
  const ctx = currentContext(doc, 'manual');
  const changes = [];
  let n = 0, bad = 0;
  for (const id of ids) {
    const e = doc.items.get(id).e;
    const hs = holdersOf(e);
    if (!hs.some(({ h }) => typeof h._fld === 'string' || holderText(h).includes('%<'))) continue;
    const before = structuredClone(e), after = structuredClone(e);
    for (const { h, mtext } of holdersOf(after)) { const st = syncHolder(h, ctx, { mtext, evaluate: true }); if (st !== 'none' && st !== 'dropped') { n++; if (String(h._fldv).includes(BAD)) bad++; } }
    if (JSON.stringify(before) !== JSON.stringify(after)) changes.push({ id, before, after });
  }
  if (changes.length) doc.commit(t('Alanları güncelle'), changes);
  const rest = sel.length ? null : runUpdate('manual'); // diğer alanlar (model / paftalar); etkin alandaki yazılar da sayımındadır
  if (rest) { n = rest.fields; bad = rest.bad; }
  const moved = changes.length + (rest?.objects || 0);
  ed.r.request();
  msg(n ? tn('{n} alan güncellendi{v}{v2}', n, { v: moved ? tn(' ({n} nesnede değer değişti)', moved) : '', v2: bad ? tn(' — {bad} alan değerlendirilemedi ({BAD})', bad, { bad, BAD }) : '' }) : t('Güncellenecek alan yok'), !n);
});

registerCommand(['FIELDTOTEXT', 'ALANIMETNECEVIR', 'ALANKALDIR'], 'fieldtotext');
registerAction('fieldtotext', (ed) => {
  const doc = ed.doc;
  const ids = [...ed.sel].filter((id) => doc.items.has(id) && hasFields(doc.items.get(id).e));
  if (!ids.length) { msg(t('Seçimde alan yok'), true); return; }
  let n = 0;
  doc.modifyIds(t('Alanı metne çevir'), ids, (e) => { for (const { h } of holdersOf(e)) if (typeof h._fld === 'string') { delete h._fld; delete h._fldv; delete h._fldc; delete h._flds; delete h._fldp; n++; } });
  msg(tn('{n} alan düz metne çevrildi', n));
}, { needsSel: true });

// ------------------------------------------------------------------ FIELDDISPLAY / FIELDEVAL / REGEN
registerCommand(['FIELDDISPLAY', 'ALANGOSTER'], 'fielddisplay');
registerAction('fielddisplay', (ed) => {
  fieldPrefs.display = fieldPrefs.display ? 0 : 1; savePrefs();
  ed.r.request();
  msg(t('FIELDDISPLAY = {display} — alanların gri arka planı {v} (çıktıya basılmaz)', { display: fieldPrefs.display, v: fieldPrefs.display ? t('açık') : t('kapalı') }));
});

const EVAL_LABEL = [['open', t('Açılışta')], ['save', t('DXF kaydında')], ['plot', t('Yazdırmada (PDF / PUBLISH)')], ['regen', t('Yeniden oluşturmada (her değişiklik, REGEN)')]];
function fieldSettings() {
  const H = getHost(), { h } = H;
  H.openDlg((f, resolve, close) => {
    const boxes = EVAL_LABEL.map(([k, label]) => { const c = h('input', { type: 'checkbox', checked: !!(fieldPrefs.mask & EVAL_BITS[k]) }); return [k, c, h('label', { class: 'chk' }, c, label)]; });
    const disp = h('input', { type: 'checkbox', checked: !!fieldPrefs.display });
    const acad = h('input', { type: 'checkbox', checked: fieldPrefs.syntax === 'acad' });
    const val = h('span', { class: 'muted' });
    const upd = () => { let m = fieldPrefs.mask & EVAL_BITS.etransmit; for (const [k, c] of boxes) if (c.checked) m |= EVAL_BITS[k]; val.textContent = `FIELDEVAL = ${m}`; return m; };
    boxes.forEach(([, c]) => c.addEventListener('change', upd));
    const ok = () => { fieldPrefs.mask = upd(); fieldEnv.mask = fieldPrefs.mask; fieldPrefs.display = disp.checked ? 1 : 0; fieldPrefs.syntax = acad.checked ? 'acad' : 'vc'; savePrefs(); H.renderer.request(); resolve(true); close(); };
    f.append(h('h2', {}, t('Alan ayarları (FIELDEVAL / FIELDDISPLAY)')),
      h('div', { class: 'section-title' }, t('Alanlar otomatik güncellensin')), ...boxes.map((b) => b[2]), val,
      h('div', { class: 'section-title' }, tc('ekran', 'Görünüm')), h('label', { class: 'chk' }, disp, t('Alanları gri arka planla göster (FIELDDISPLAY; çıktıya basılmaz)')),
      h('label', { class: 'chk' }, acad, t('Yeni alan kodlarını AutoCAD sözdiziminde üret (\\AcVar …)')),
      h('p', { class: 'muted' }, t('Kayıt ve yazdırma tarihi alanları yalnız kendi olaylarında yenilenir. Kapalı olaylarda alan son değerini korur; UPDATEFIELD her zaman günceller.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam'))));
    upd();
  });
}
registerCommand(['FIELDEVAL', 'ALANDEGERLENDIR', 'ALANAYAR'], 'fieldeval');
registerAction('fieldeval', () => fieldSettings());

registerCommand(['REGEN', 'RE', 'YENIDENOLUSTUR'], 'regen');
registerAction('regen', (ed) => {
  const H = getHost();
  const docs = [H.modelDoc, ...(H.modelDoc.layouts || []).map((L) => L._doc).filter(Boolean)];
  for (const d of docs) for (const it of d.items.values()) d._build(it);
  const rep = runUpdate('regen');
  ed.r.request();
  msg(t('Çizim yeniden oluşturuldu{v}', { v: rep?.fields ? tn(' — {fields} alan{v}', rep.fields, { fields: rep.fields, v: (fieldPrefs.mask & EVAL_BITS.regen) ? '' : t(' (FIELDEVAL: yeniden oluşturmada güncelleme kapalı)') }) : '' }));
});

// ------------------------------------------------------------------ DWGPROPS: proje bilgileri + özel özellikler
const META = [['project', t('Proje adı (PROJE)')], ['location', t('Yer / ada-parsel (YER)')], ['owner', t('Yapı sahibi (YAPISAHIBI)')], ['author', t('Müellif / hazırlayan (MUELLIF)')], ['date', t('Proje tarihi (PROJETARIHI)')]];
function propsDialog() {
  const H = getHost(), { h } = H;
  const meta = metaOf();
  const custom = customProps();
  const rows = Object.entries(custom).map(([k, v]) => ({ k, v }));
  H.openDlg((f, resolve, close) => {
    const metaIn = META.map(([k, label]) => { const i = h('input', { value: meta[k] || '' }); return [k, i, h('label', {}, label, i)]; });
    const list = h('div', {});
    const draw = () => list.replaceChildren(...rows.map((r, i) => h('div', { class: 'row' },
      h('input', { value: r.k, placeholder: t('Ad'), oninput: (e) => { r.k = e.target.value; } }),
      h('input', { value: r.v, placeholder: t('Değer'), oninput: (e) => { r.v = e.target.value; } }),
      h('button', { class: 'btn small', type: 'button', title: t('Sil'), onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))));
    draw();
    const ok = () => {
      for (const [k, i] of metaIn) meta[k] = i.value;
      for (const k of Object.keys(custom)) delete custom[k];
      for (const r of rows) { const k = r.k.trim(); if (k) custom[k] = r.v; }
      H.saveProject?.();
      resolve(true); close();
      const rep = runUpdate('manual');
      msg(t('Çizim özellikleri kaydedildi{v}', { v: rep?.changed ? tn(' — {changed} alan güncellendi', rep.changed, { changed: rep.changed }) : '' }));
    };
    f.append(h('h2', {}, t('Çizim özellikleri (DWGPROPS)')),
      h('div', { class: 'section-title' }, t('Proje bilgileri (antet ve hesap raporu ile ortak)')), ...metaIn.map((x) => x[2]),
      h('div', { class: 'section-title' }, t('Özel özellikler — %<OZEL:Ad>% ya da %<\\AcVar CustomDP.Ad>%')), list,
      h('button', { class: 'btn small', type: 'button', onclick: () => { rows.push({ k: '', v: '' }); draw(); } }, t('+ Özellik ekle')),
      h('p', { class: 'muted' }, t('Bu bilgiler proje verisinde (.vcad ve tarayıcı) saklanır; DXF dosyasına alanların değerleri ve kodları yazılır, özellik listesinin kendisi yazılmaz.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Kaydet'))));
  });
}
registerCommand(['DWGPROPS', 'CIZIMOZELLIKLERI', 'OZELOZELLIK'], 'dwgprops');
registerAction('dwgprops', () => propsDialog());

// ------------------------------------------------------------------ FIELD iletişim kutusu
/** Komutlar arasında korunan iletişim kutusu durumu (nesne seçmek için kapanıp yeniden açılır) */
const ui = { key: 'TARIH', date: 'dd.MM.yyyy', file: '%fn2', tcase: '', pad: '00', scale: '1/N', custom: '', expr: '', objId: '', objType: '', prop: 'AREA', tag: '', unit: '', prec: 2, label: true, dsep: ',', template: null, targetId: null, targetDoc: null, tagSel: '' };

/** Seçimden hedef: tek TEXT/MTEXT → yazı; tek öznitelikli INSERT → öznitelik; aksi hâlde yeni yazı */
function targetOf(ed) {
  const doc = ed.doc;
  if (ed.sel.size !== 1) return { kind: 'new' };
  const id = [...ed.sel][0], e = doc.items.get(id)?.e;
  if (!e) return { kind: 'new' };
  if (e.type === 'TEXT' || e.type === 'MTEXT') return { kind: 'text', id, e };
  if (e.type === 'INSERT' && (e.attribs || []).some((a) => a.type === 'ATTRIB')) return { kind: 'attr', id, e };
  return { kind: 'new' };
}

function codeFor(entry, syntax) {
  const kind = fieldKind(entry.canon);
  const H = getHost();
  if (kind === 'date') return buildFieldCode(entry, { fmt: ui.date === 'dd.MM.yyyy' && syntax === 'vc' ? '' : ui.date, syntax });
  if (kind === 'file') { const f = [ui.file === '%fn2' && !ui.tcase ? '' : ui.file, ui.tcase].filter(Boolean).join(''); return buildFieldCode(entry, { fmt: f, syntax }); }
  if (kind === 'int') return buildFieldCode(entry, { fmt: ui.pad, syntax });
  if (kind === 'scale') return buildFieldCode(entry, { fmt: ui.scale === '1/N' ? '' : ui.scale, syntax: 'vc' });
  if (kind === 'custom') return buildFieldCode(entry, { arg: ui.custom || 'Ad', fmt: ui.tcase, syntax });
  if (kind === 'expr') return buildFieldCode(entry, { arg: ui.expr || '0', fmt: numberFormatString({ prec: ui.prec, dsep: ui.dsep }, syntax), syntax });
  if (kind === 'object') {
    const numeric = !!OBJECT_PROPS[ui.prop]?.num;
    const fmt = numeric ? numberFormatString({ prec: OBJECT_PROPS[ui.prop].num === 'angle' ? Math.min(ui.prec, 3) : ui.prec, unit: OBJECT_PROPS[ui.prop].num === 'angle' ? '' : ui.unit, label: ui.label, dsep: ui.dsep }, syntax, H.modelDoc.units) : ui.tcase;
    return buildFieldCode(entry, { arg: ui.objId || '?', prop: ui.prop, tag: ui.tag, fmt, syntax });
  }
  return buildFieldCode(entry, { fmt: ui.tcase, syntax });
}

function fieldDialog(ed) {
  const H = getHost(), { h } = H;
  const tgt = ui.targetId != null && ui.targetDoc === ed.doc && ed.doc.items.has(ui.targetId) ? { ...targetFromId(ed.doc, ui.targetId) } : targetOf(ed);
  ui.targetId = tgt.id ?? null; ui.targetDoc = tgt.id != null ? ed.doc : null;
  const holderOfTarget = (e) => (tgt.kind === 'text' ? e : (e.attribs || []).find((a) => a.type === 'ATTRIB' && a.tag === ui.tagSel));
  if (tgt.kind === 'attr' && !(tgt.e.attribs || []).some((a) => a.tag === ui.tagSel)) ui.tagSel = (tgt.e.attribs.find((a) => typeof a._fld === 'string') || tgt.e.attribs.find((a) => a.type === 'ATTRIB')).tag;
  const tplOf = () => { const hh = tgt.kind === 'new' ? null : holderOfTarget(tgt.e); return hh ? (typeof hh._fld === 'string' ? hh._fld : holderText(hh)) : ''; };
  if (ui.template == null) ui.template = tplOf();
  const mtext = tgt.kind === 'text' && tgt.e.type === 'MTEXT';

  const dlg = H.$?.('#dlg');
  if (dlg) dlg.style.width = 'min(780px, calc(100vw - 24px))';
  return H.openDlg((f, resolve, close) => {
    const done = (v) => { resolve(v); close(); };
    const cats = [...new Set(FIELD_CATALOG.map((c) => c.cat))];
    const entryOf = () => FIELD_CATALOG.find((c) => c.key === ui.key) || FIELD_CATALOG[0];
    const catSel = h('select', {}, h('option', { value: '' }, t('Tümü')), ...cats.map((c) => h('option', { value: c, selected: c === entryOf().cat }, c)));
    const list = h('select', { size: 9, style: 'width:250px' });
    const fillList = () => {
      list.replaceChildren(...FIELD_CATALOG.filter((c) => !catSel.value || c.cat === catSel.value).map((c) => h('option', { value: c.key, selected: c.key === ui.key }, c.label)));
      if (!list.value && list.options.length) { list.selectedIndex = 0; ui.key = list.value; }
    };
    const fmtBox = h('div', {});
    const acad = h('input', { type: 'checkbox', checked: fieldPrefs.syntax === 'acad' });
    const acadLbl = h('label', { class: 'chk' }, acad, t('AutoCAD sözdizimi (\\AcVar …)'));
    const code = h('input', { style: 'font-family:var(--font-mono);width:100%', spellcheck: false });
    const preview = h('div', { style: 'padding:6px 8px;border:1px solid var(--line,#444);border-radius:4px;min-height:1.4em;white-space:pre-wrap' });
    const tplArea = h('textarea', { rows: 3, spellcheck: false, style: 'font-family:var(--font-mono);width:100%' });
    tplArea.value = ui.template;
    const height = h('input', { type: 'number', step: 'any', min: '0', value: String(+(H.app.textHeight || ed.defaultTextHeight()).toPrecision(3)) });

    const ctx = currentContext(ed.doc, 'manual');
    const evalShow = (s) => { const r = evaluateTemplate(s, ctx, { mtext }); return r.count ? (mtext ? r.text.replace(/\\P/g, '\n') : r.text) : s; };
    const refresh = () => {
      const entry = entryOf();
      acadLbl.style.display = hasAcadForm(entry.canon) && fieldKind(entry.canon) !== 'scale' ? '' : 'none';
      const c = codeFor(entry, acad.checked && hasAcadForm(entry.canon) ? 'acad' : 'vc');
      code.value = c;
      const r = evaluateTemplate(c, ctx, { mtext: false });
      preview.textContent = r.text === '' ? t('(boş)') : r.text;
      preview.title = r.text === BAD ? t('Değerlendirilemedi: nesne bulunamadı ya da özellik bu nesnede yok') : '';
      tplPrev.textContent = tgt.kind === 'new' ? '' : t('Sonuç: {value}', { value: evalShow(tplArea.value) });
    };
    const tplPrev = h('div', { class: 'muted', style: 'white-space:pre-wrap' });
    const sel = (opts, cur, on) => h('select', { onchange: (e) => { on(e.target.value); refresh(); } }, ...opts.map(([v, l]) => h('option', { value: v, selected: String(v) === String(cur) }, l)));
    const caseSel = () => h('label', {}, t('Harf'), sel(CASE_FORMATS, ui.tcase, (v) => { ui.tcase = v; }));
    const numberOpts = (withUnit) => {
      const area = OBJECT_PROPS[ui.prop]?.num === 'area';
      const units = withUnit ? (area ? [['', t('Çizim birimi²')], ['mm2', 'mm²'], ['cm2', 'cm²'], ['m2', 'm²'], ['ha', 'ha']] : [['', t('Çizim birimi')], ['mm', 'mm'], ['cm', 'cm'], ['m', 'm'], ['km', 'km']]) : null;
      if (units && !units.some(([v]) => v === ui.unit)) ui.unit = '';
      return h('div', { class: 'row' },
        units ? h('label', {}, t('Birim'), sel(units, ui.unit, (v) => { ui.unit = v; })) : null,
        h('label', {}, t('Ondalık hane'), sel([0, 1, 2, 3, 4, 6].map((n) => [n, String(n)]), ui.prec, (v) => { ui.prec = +v; })),
        h('label', {}, t('Ayırıcı'), sel([[',', t('Virgül (12,5)')], ['.', t('Nokta (12.5)')]], ui.dsep, (v) => { ui.dsep = v; })),
        units ? h('label', { class: 'chk', style: 'margin-top:18px' }, h('input', { type: 'checkbox', checked: ui.label, onchange: (e) => { ui.label = e.target.checked; refresh(); } }), t('Birim adını yaz')) : null);
    };
    const buildFmt = () => {
      const entry = entryOf(), kind = fieldKind(entry.canon);
      const parts = [];
      if (kind === 'date') {
        const custom = h('input', { value: ui.date, oninput: (e) => { ui.date = e.target.value; refresh(); } });
        parts.push(h('div', { class: 'row' }, h('label', {}, t('Biçim'), sel(DATE_FORMATS.map((d) => [d, d]).concat(DATE_FORMATS.includes(ui.date) ? [] : [[ui.date, ui.date]]), ui.date, (v) => { ui.date = v; custom.value = v; })), h('label', { title: t('d dd ddd dddd · M MM MMM MMMM · yy yyyy · H HH h hh · m mm · s ss · tt · "metin"') }, t('Özel biçim'), custom)));
      } else if (kind === 'file') parts.push(h('div', { class: 'row' }, h('label', {}, t('Gösterim'), sel(FILE_FORMATS, ui.file, (v) => { ui.file = v; })), caseSel()));
      else if (kind === 'int') parts.push(h('label', {}, t('Basamak'), sel([['', '1, 2, 3…'], ['00', '01, 02…'], ['000', '001, 002…']], ui.pad, (v) => { ui.pad = v; })));
      else if (kind === 'scale') {
        const custom = h('input', { value: ui.scale, oninput: (e) => { ui.scale = e.target.value; refresh(); } });
        parts.push(h('div', { class: 'row' }, h('label', {}, t('Biçim'), sel([['1/N', '1/50'], ['1:N', '1:50'], ['M 1/N', 'M 1/50']], ui.scale, (v) => { ui.scale = v; custom.value = v; })), h('label', {}, t('Özel (N = ölçek sayısı)'), custom)));
        parts.push(h('p', { class: 'muted' }, t('Alanın bulunduğu paftanın görünüm pencerelerinden; model alanında boştur.')));
      } else if (kind === 'custom') {
        const names = Object.keys(customProps());
        if (!ui.custom && names.length) ui.custom = names[0];
        const inp = h('input', { value: ui.custom, list: 'vc-field-custom', oninput: (e) => { ui.custom = e.target.value; refresh(); } });
        parts.push(h('div', { class: 'row' }, h('label', {}, t('Özellik adı'), inp, h('datalist', { id: 'vc-field-custom' }, ...names.map((n) => h('option', { value: n })))), caseSel()),
          h('button', { class: 'btn small', type: 'button', onclick: () => { done(null); setTimeout(propsDialog, 0); } }, t('Özel özellikleri düzenle (DWGPROPS)…')));
      } else if (kind === 'expr') {
        const ex = h('input', { value: ui.expr, placeholder: t('örn. %<NESNE:F1.ALAN>% / 1000000 * 2'), style: 'font-family:var(--font-mono)', oninput: (e) => { ui.expr = e.target.value; refresh(); } });
        parts.push(h('label', {}, t('İfade (+ − * / ^ ( ), sqrt, round, min, max; iç içe alanlar sayısal değerleriyle)'), ex), numberOpts(false));
      } else if (kind === 'object') {
        const res = ui.objId ? fieldResolver(H.modelDoc)(ui.objId) : null;
        const props = res ? propsForEntity(res.e) : [];
        if (props.length && !props.includes(ui.prop)) ui.prop = props[0];
        const attrTags = res?.e?.type === 'INSERT' ? (res.e.attribs || []).map((a) => a.tag) : [];
        if (ui.prop === 'ATTRIBUTE' && !attrTags.includes(ui.tag)) ui.tag = attrTags[0] || '';
        parts.push(h('div', { class: 'row' },
          h('div', {}, h('button', { class: 'btn', type: 'button', onclick: () => { ui.template = tplArea.value; done(null); setTimeout(() => ed.run('fieldpick'), 0); } }, t('Nesne seç…')),
            h('div', { class: 'muted' }, res ? `${res.e.type}${res.e.name && res.e.type === 'INSERT' ? ` (${res.e.name})` : ''} — ${t('kimlik {objId}{v}', { objId: ui.objId, v: res.sp?.layout ? t(', pafta {name}', { name: res.sp.layout.name }) : '' })}` : ui.objId ? t('Nesne bulunamadı ({objId})', { objId: ui.objId }) : t('Henüz nesne seçilmedi'))),
          props.length ? h('label', {}, t('Özellik'), sel(props.map((p) => [p, OBJECT_PROPS[p].label]), ui.prop, (v) => { ui.prop = v; buildFmt(); })) : null,
          ui.prop === 'ATTRIBUTE' && attrTags.length ? h('label', {}, tc('öznitelik', 'Etiket'), sel(attrTags.map((tl) => [tl, tl]), ui.tag, (v) => { ui.tag = v; })) : null));
        if (OBJECT_PROPS[ui.prop]?.num) parts.push(numberOpts(OBJECT_PROPS[ui.prop].num !== 'angle')); else parts.push(caseSel());
      } else parts.push(caseSel());
      fmtBox.replaceChildren(...parts);
      refresh();
    };
    catSel.addEventListener('change', () => { fillList(); buildFmt(); });
    list.addEventListener('change', () => { ui.key = list.value; buildFmt(); });
    acad.addEventListener('change', refresh);
    tplArea.addEventListener('input', () => { ui.template = tplArea.value; refresh(); });

    const insertCode = () => {
      const s = tplArea.selectionStart ?? tplArea.value.length, e = tplArea.selectionEnd ?? s;
      tplArea.value = tplArea.value.slice(0, s) + code.value + tplArea.value.slice(e);
      ui.template = tplArea.value; tplArea.focus(); tplArea.selectionStart = tplArea.selectionEnd = s + code.value.length;
      refresh();
    };
    const copy = () => { try { navigator.clipboard?.writeText(code.value); msg(t('Alan kodu kopyalandı — bir yazıya ya da özniteliğe yapıştırabilirsiniz (Ctrl+V)')); } catch { /* yok say */ } };
    const reset = () => { ui.template = null; ui.targetId = null; ui.targetDoc = null; };
    const apply = () => {
      const s = tgt.kind === 'new' ? code.value : tplArea.value;
      if (tgt.kind === 'new') {
        if (!isFieldTemplate(s)) { msg(t('Alan kodu geçersiz'), true); return; }
        ui.pending = { template: s, height: +height.value || ed.defaultTextHeight() };
        reset(); done(true);
        setTimeout(() => ed.run('fieldplace'), 0);
        return;
      }
      const c = currentContext(ed.doc, 'create');
      let ok = true;
      ed.doc.modifyIds(tgt.kind === 'text' ? tc('veri', 'Alan') : t('Alan ({tagSel})', { tagSel: ui.tagSel }), [tgt.id], (e) => { const hh = holderOfTarget(e); if (hh) ok = applyTemplate(hh, s, c, { mtext }); });
      reset(); done(true);
      msg(ok ? t('Alan uygulandı') : t('Şablonda alan yok — düz metin olarak kaydedildi'));
    };

    let tagRow = null;
    if (tgt.kind === 'attr') {
      tagRow = h('label', {}, t('Öznitelik'), sel(tgt.e.attribs.filter((a) => a.type === 'ATTRIB').map((a) => [a.tag, `${a.tag}${typeof a._fld === 'string' ? t(' (alan)') : ''}`]), ui.tagSel, (v) => { ui.tagSel = v; ui.template = tplOf(); tplArea.value = ui.template; }));
    }
    const targetBox = tgt.kind === 'new'
      ? h('div', {}, h('div', { class: 'row' }, h('label', {}, t('Yazı yüksekliği'), height)), h('p', { class: 'muted' }, t('Ekle: alan yeni bir yazı olarak tıklanan noktaya yerleştirilir. Var olan yazıya alan eklemek için önce yazıyı (ya da antet bloğunu) seçin.')))
      : h('div', {}, h('div', { class: 'section-title' }, tgt.kind === 'text' ? t('Seçili {v} — şablon', { v: tgt.e.type === 'MTEXT' ? t('çok satırlı yazı') : t('yazı') }) : t('Seçili blok ({name}) — öznitelik şablonu', { name: tgt.e.name })), tagRow, tplArea,
        h('div', { class: 'row' }, h('button', { class: 'btn small', type: 'button', onclick: insertCode }, t('Alan kodunu imlece ekle')), h('button', { class: 'btn small', type: 'button', onclick: () => { tplArea.value = code.value; ui.template = tplArea.value; refresh(); } }, t('Şablonu bu alanla değiştir'))), tplPrev);

    f.append(h('h2', {}, t('Alan (FIELD)')),
      h('div', { class: 'row', style: 'align-items:flex-start;flex-wrap:wrap' }, h('div', { style: 'flex:0 0 250px' }, h('label', {}, t('Kategori'), catSel), list), h('div', { style: 'flex:1 1 300px;min-width:0;display:flex;flex-direction:column;gap:8px' }, fmtBox, acadLbl, h('label', {}, t('Alan kodu'), code), h('label', {}, t('Önizleme'), preview))),
      targetBox,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: copy }, t('Kodu kopyala')),
        h('button', { class: 'btn', type: 'button', onclick: () => { reset(); done(null); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, tgt.kind === 'new' ? t('Ekle…') : t('Uygula'))));
    fillList(); buildFmt();
  }).then((v) => { if (dlg) dlg.style.width = ''; return v; });
}
function targetFromId(doc, id) {
  const e = doc.items.get(id)?.e;
  if (e?.type === 'TEXT' || e?.type === 'MTEXT') return { kind: 'text', id, e };
  if (e?.type === 'INSERT') return { kind: 'attr', id, e };
  return { kind: 'new' };
}

registerCommand(['FIELD', 'ALANEKLE', 'ALANDUZENLE'], 'field'); // ALAN çekirdekte AREA
registerAction('field', (ed) => { ui.template = null; ui.targetId = null; ui.targetDoc = null; fieldDialog(ed); });
registerMenuItem({ label: t('Alan ekle / düzenle — tarih, pafta, ölçek, proje, nesne (FIELD)'), kbd: 'FIELD', run: () => getHost().editor.run('field') });
registerMenuItem({ label: t('Alanları güncelle (UPDATEFIELD)'), kbd: 'UPDATEFIELD', run: () => getHost().editor.run('updatefield') });
registerMenuItem({ label: t('Çizim özellikleri — proje bilgileri, özel özellikler (DWGPROPS)'), kbd: 'DWGPROPS', run: () => propsDialog() });
registerMenuItem({ label: t('Alan ayarları (FIELDEVAL / FIELDDISPLAY)'), kbd: 'FIELDEVAL', run: () => fieldSettings() });

// nesne seçimi (nesne özelliği alanı): seçilen nesneye kalıcı kimlik verilir, iletişim kutusu yeniden açılır
registerTool('fieldpick', (ed) => ({
  picking: true,
  prompt: t('ALAN — özelliği alınacak nesneyi seçin (Esc: geri dön):'),
  onPoint(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(8));
    if (id == null) { msg(t('Nesne bulunamadı'), true); return; }
    const e = ed.doc.items.get(id)?.e;
    if (!propsForEntity(e).length) { msg(t('Bu nesnenin alan özelliği yok'), true); return; }
    ui.objId = ensureFid(ed.doc, id); ui.objType = e.type; ui.key = 'NESNE';
    ed.finishTool();
    setTimeout(() => fieldDialog(ed), 0);
  },
  cancel() { setTimeout(() => fieldDialog(ed), 0); },
}));

// yeni alan yazısının yerleştirilmesi
registerTool('fieldplace', (ed) => {
  const P = ui.pending || { template: '%<TARIH>%', height: ed.defaultTextHeight() };
  const make = (p) => {
    const e = { type: 'TEXT', ...ed.newEntityProps(), text: '', startPoint: { x: p[0], y: p[1] }, endPoint: { x: 0, y: 0 }, textHeight: P.height, rotation: 0, halign: 0, valign: 0, ...textFromStyle(ed.doc) };
    applyTemplate(e, P.template, currentContext(ed.doc, 'create'));
    return e;
  };
  return {
    prompt: t('ALAN — yazının konumunu seçin:'),
    onPoint(p) { ed.doc.addEntities(tc('veri', 'Alan'), [make(p)]); ui.pending = null; ed.finishTool(t('Alan eklendi')); },
    preview(ctx, r, c) { try { previewEntity(ctx, r, ed, make(c)); } catch { /* yok say */ } },
  };
});

// LISP / betikler ve testler için
export { schedule as scheduleFieldUpdate, runUpdate as updateFieldsNow, splitFields };
