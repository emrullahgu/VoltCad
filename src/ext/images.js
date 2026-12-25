// Raster resim başvuruları (Ü2.4) — komutlar, dosya bulma ve eksik resim listesi. Saf mantık: src/raster/*. Belge: docs/features/resimler.md
//   IMAGECLIP / ICL / RESIMKIRP        kırpma sınırı [Aç/Kapat/Sil/Yeni: dikdörtgen, çokgen, ters]
//   IMAGEADJUST / IAD / RESIMAYAR      parlaklık, karşıtlık, soldurma
//   -IMAGEATTACH / RESIMBAGLA          resmi dosya başvurusu olarak ekle (DXF/DWG'de gerçek IMAGE + IMAGEDEF)
//   -IMAGE / RESIMLISTE / IMAGELIST    resim listesi (Dış referanslar paleti)
//   IMAGEFRAME (sistem değişkeni)      0 yok, 1 ekranda ve çıktıda, 2 yalnız ekranda
//   IMAGE / IMAGEATTACH / RESIM (src/editor.js) aynı akıştır; pencerede "Çizime göm" seçilebilir. Gömülü altlık: ALTLIK. PDF: src/ext/pdfattach.js
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerLoadHook, registerNativeHook, registerInit, registerSysvar,
  registerSavePathHook, registerPdfImageResolver, getHost, registerDocState,
} from '../ext-api.js';
import { isRaster, isImageRef, clipPatch, hasClip, adjustOf, makeImage, freeDefKey, fileOf, IMG_CLIP } from '../raster/image.js';
import { createImageLoader, imageList, sniffImage, resolveRasterPdf, rebuildImages, MAX_FILE } from '../raster/store.js';
import { rasterState, BLOBS } from '../raster/state.js';
import { setDefPath, detachDef, rewritePaths, historyPaths } from '../raster/edit.js';
import { pathKind, IMAGE_EXT, uncAllowed } from '../raster/paths.js';
import { makeStoredPath, isAbsPath, joinPath, dirName } from '../xref.js';
import { girilen, sayi } from '../karar.js';
import { t, tn, N_ } from '../i18n.js';

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const desk = () => (typeof window !== 'undefined' && window.desktop?.call ? window.desktop : null);
const hostPath = () => H()?.app?.savePath || H()?.app?.filePath || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const web = new Map(); // web sürümü: küçük harfli dosya adı → Uint8Array (kullanıcının bu oturumda seçtikleri)
const listeners = new Set();
/** Palet yenileme: resim durumu değişince çağrılır */
export const onImages = (fn) => { listeners.add(fn); };
const changed = () => {
  for (const f of listeners) { try { f(); } catch (e) { console.warn('Resim listesi', e); } }
  dropStale(H()?.renderer);
  H()?.renderer?.request?.();
};
/** Bırakılan resimlerin (kapanan çizim, yeniden yükleme) çözülmüş kopyaları çizici önbelleğinde kalmasın */
export function dropStale(r) {
  for (const k of r?.imgCache?.keys() || []) if (/^blob:/.test(k) && !BLOBS.has(k)) r.imgCache.delete(k);
  for (const k of r?.adjCache?.keys() || []) { const src = k.split('|').slice(2).join('|'); if (/^blob:/.test(src) && !BLOBS.has(src)) r.adjCache.delete(k); }
}

export const IMAGE_STATUS = { ok: N_('Bulundu'), missing: N_('Bulunamadı'), blocked: N_('Engellendi (ağ yolu)'), bad: N_('Okunamadı'), big: N_('Çok büyük'), want: N_('Aranıyor…') };

// ---------------------------------------------------------------- yükleyici ve açılış bildirimi

let loader = null, folders = null;
const io = {
  async read({ paths, host, name }) {
    const d = desk();
    if (d) return paths.length ? d.call('images', 'read', { paths, host }) : null;
    const b = web.get(fileOf(name).toLowerCase());
    return b ? { path: fileOf(name), bytes: b } : null;
  },
};
async function supportDirs() {
  const d = desk();
  if (!d) return [];
  if (!folders) { try { folders = await d.call('images', 'folders', null); } catch { folders = []; } }
  return folders;
}
registerInit(() => {
  if (H()?.app) H().app.dropImage = dropImage; // r6: sürükle-bırak (src/main.js)
  loader?.dispose();
  loader = createImageLoader({
    io, dirs: supportDirs, hostOf: hostPath,
    docOf: (blocks) => { const m = model(); return m?.blocks === blocks ? m : null; },
    onSettled(doc) {
      const st = rasterState(doc.blocks), bad = imageList(doc).filter((r) => r.st !== 'ok' && r.st !== 'want');
      if (st.notify && bad.length) {
        const names = bad.slice(0, 3).map((r) => fileOf(r.path) || r.key).join(', ') + (bad.length > 3 ? '…' : '');
        const net = bad.some((r) => r.st === 'blocked') ? t('; ağ yolundakiler güvenlik için okunmadı') : '';
        msg(bad.some((r) => r.pdf) ? tn('{n} resim / PDF altlığı gösterilemiyor ({names}) — Dış referanslar paletinden (XREF) dosyayı gösterin{net}', bad.length, { names, net })
          : tn('{n} resim gösterilemiyor ({names}) — Dış referanslar paletinden (XREF) dosyayı gösterin{net}', bad.length, { names, net }), true);
      }
      const cut = st.notify ? imageList(doc).filter((r) => r.st === 'ok' && r.cut) : [];
      if (cut.length) setTimeout(() => msg(tn('{n} resim dosyasının sonu eksik ya da bozuk ({names}): resmin bir bölümü boş görünür. Dosyayı kaynağından yeniden kopyalayın.', cut.length, { n: cut.length, names: cut.slice(0, 3).map((r) => fileOf(r.path) || r.key).join(', ') }), true), bad.length ? 6000 : 0); // r6
      st.notify = false;
      changed();
    },
  });
});
const opened = (doc) => { rasterState(doc.blocks).notify = true; loader?.reset(doc); dropStale(H()?.renderer); };
registerLoadHook((_db, doc) => opened(doc));
registerNativeHook({ key: 'rasterui', save: () => undefined, load: (doc) => opened(doc) });
registerPdfImageResolver(resolveRasterPdf);
// Ü5.9: kayıtlar belgeye göredir (raster/state.js); arka planda kalan arama dönüşte sürer, kapanan sekmenin kopyaları bırakılır
registerDocState({
  key: 'raster',
  restore: (doc) => { if (doc?.blocks) loader?.resume(doc); },
  forget: (_st, doc) => { if (doc?.blocks) { loader?.forget(doc); dropStale(H()?.renderer); } },
});

registerSysvar('IMAGEFRAME', {
  init: 1, type: 'int', scope: 'drawing', values: [0, 1, 2], desc: t('Resim çerçevesi: 0 yok, 1 ekranda ve çıktıda, 2 yalnız ekranda'),
  normalize: (v) => { const n = Math.round(sayi(v) ?? NaN); if (!(n >= 0 && n <= 2)) throw new Error(t('IMAGEFRAME 0, 1 ya da 2 olmalı')); return n; },
  get: () => model()?._raster?.vars?.frame ?? 1,
  set: (v) => {
    const doc = model();
    if (!doc) return;
    ensureVars(doc).frame = v;
    rasterState(doc.blocks).frame = v;
    rebuildImages(doc);
    doc.dirty = true;
    changed();
  },
});
function ensureVars(doc) {
  const r = (doc._raster ??= { vars: null, unused: [] });
  r.vars = r.vars ? { ...r.vars } : { frame: 1, quality: 1, units: 0 };
  return r.vars;
}

// ---------------------------------------------------------------- dosya seçme ve yol değiştirme

/** kind: 'image' | 'pdf' | 'any'. @returns {Promise<{path, name, bytes?, why?}|null>} */
export async function pickImage(name = null, kind = 'image') {
  const d = desk();
  if (d) { const r = await d.call('images', 'pick', { name, kind }); return r ? { ...r, name: fileOf(r.path) } : null; }
  const f = await pickWeb(false, kind);
  if (f?.[0]?.size > MAX_FILE) return { path: f[0].name, name: f[0].name, why: 'big' };
  return f?.[0] ? { path: f[0].name, name: f[0].name, bytes: new Uint8Array(await f[0].arrayBuffer()) } : null;
}
function pickWeb(multiple, kind = 'any') {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = multiple; i.accept = [...(kind === 'pdf' ? [] : IMAGE_EXT), ...(kind === 'image' ? [] : ['pdf'])].map((x) => '.' + x).join(',');
    i.onchange = () => res([...i.files].filter((f) => !multiple || f.size <= MAX_FILE));
    i.addEventListener('cancel', () => res(null));
    i.click();
  });
}
/** Gözat: seçilen dosya kayıtlı yol olur (önceki yol türü korunur); web'de yalnız içerik eşlenir */
export async function browseImage(rec) {
  const doc = model(), f = await pickImage(rec.path, rec.pdf ? 'pdf' : 'image');
  if (!doc || !f || doc !== model()) return false; // dosya seçilirken başka çizime geçildi
  if (!f.bytes) { msg(rec.pdf ? t('PDF okunamadı: {name}', { name: f.name }) : t('Resim okunamadı: {name}', { name: f.name }), true); return false; }
  if (!desk()) { web.set(fileOf(rec.path).toLowerCase(), f.bytes); await loader?.reload(doc.blocks, [rec.path]); changed(); return true; }
  const hp = hostPath(), rel = makeStoredPath(f.path, hp, 'relative');
  const type = pathKind(rec.path) !== 'rel' ? 'full' : /[\\/]/.test(rec.path) ? 'relative' : rel === fileOf(f.path) ? 'none' : 'full'; // yalnız ad: dosya çizimin yanında olmalı
  return changePath(rec, makeStoredPath(f.path, hp, type));
}
export async function changePath(rec, path) {
  const doc = model();
  if (!doc) return false;
  const n = path && path !== rec.path ? setDefPath(doc, H()?.doc, rec, path, rec.pdf ? t('PDF yolu: {name}', { name: fileOf(path) }) : t('Resim yolu: {name}', { name: fileOf(path) })) : 0;
  await loader?.reload(doc.blocks, [n ? path : rec.path]);
  changed();
  return n > 0;
}
export async function pathDialogImage(rec) {
  const h = H(), { h: el } = h, hp = hostPath();
  const r = await h.openDlg((form, resolve, close) => {
    const txt = el('input', { value: rec.path }), note = el('p', { class: 'muted' });
    const show = () => {
      const k = pathKind(txt.value.trim());
      note.textContent = k === 'url' || k === 'device' || k === 'bad' ? t('Bu yol okunmaz: yalnız yerel dosya yolları kullanılabilir.')
        : k === 'unc' && !uncAllowed(txt.value, hp) ? t('Ağ yolu (\\\\sunucu\\paylaşım) kendiliğinden okunmaz; "Gözat…" ile bir kez seçerseniz o klasöre izin verilir.') : '';
    };
    txt.oninput = show; show();
    const pt = el('select', {}, ...[['', t('(değiştirme)')], ['full', t('Tam yol')], ['relative', t('Göreli yol')], ['none', t('Yalnız dosya adı')]]
      .map(([v, l]) => el('option', { value: v, disabled: !!v && v !== 'none' && (!rec.found || (v === 'relative' && !hp)) }, l)));
    pt.onchange = () => { if (pt.value) txt.value = pt.value === 'none' ? fileOf(txt.value) : makeStoredPath(rec.found, hp, pt.value); show(); };
    form.append(el('h2', {}, rec.pdf ? t('PDF yolu — {name}', { name: fileOf(rec.path) }) : t('Resim yolu — {name}', { name: rec.key || fileOf(rec.path) })),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Bulunduğu yol')), el('div', { class: 'ro' }, rec.found || '—'), el('label', {}, t('Yol türü')), pt, el('label', {}, t('Kayıtlı yol')), txt), note,
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve({ browse: true }); close(); } }, t('Gözat…')),
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve({ path: txt.value.trim() }); close(); } }, t('Tamam'))));
  });
  if (!r) return false;
  return r.browse ? browseImage(rec) : changePath(rec, r.path);
}
export async function reloadImages(paths = null) {
  const doc = model();
  if (doc) await loader?.reload(doc.blocks, paths);
  changed();
}
/** Eksikleri bir klasörde ara (masaüstü: kalıcı destek klasörü; web: çoklu dosya seçimi) */
export async function searchFolder() {
  const d = desk(), doc = model();
  if (d) {
    const r = await d.call('images', 'addFolder', null);
    if (!r) return;
    folders = r;
  } else {
    const fs = await pickWeb(true);
    if (!fs?.length) return;
    for (const f of fs) web.set(f.name.toLowerCase(), new Uint8Array(await f.arrayBuffer()));
  }
  if (!doc) return;
  const bad = imageList(doc).filter((r) => r.st !== 'ok').map((r) => r.path);
  await reloadImages(bad);
  const left = imageList(doc).filter((r) => r.st !== 'ok').length;
  msg(t('Resimler: {ok} bulundu, {left} eksik', { ok: bad.length - left, left }), left > 0);
}
export async function detachImage(rec) {
  const h = H(), doc = model(), ttl = rec.pdf ? t('PDF altlığını ayır') : t('Resmi ayır');
  if (!(await h.confirm(ttl, t('{name}: {count} örnek silinecek.', { name: rec.key || fileOf(rec.path), count: rec.count }), t('Ayır')))) return false;
  const n = detachDef(doc, h.doc, rec, ttl);
  changed();
  return n > 0;
}
export function selectImages(rec) {
  const ed = H().editor;
  ed.sel.clear();
  for (const [id, it] of ed.doc.items) if (isRaster(it.e) && it.e._idef?.path === rec.path && it.e._idef.key === rec.key) ed.sel.add(id);
  ed.selectionChanged?.();
  ed.r?.request?.();
}
/** Farklı kaydet: başka klasöre kaydedilen çizimde göreli yollar yeni klasöre göre tazelenir. Dönüş: eski → yeni yol */
export function relinkPaths(doc, path) {
  const map = new Map(), at = new Map(), st = rasterState(doc.blocks), norm = (s) => s.replace(/^\.[\\/]/, '').replace(/\//g, '\\');
  const from = H()?.app?.filePath; // kancadan sonra yenilenir: önceki kayıt yeri
  const list = imageList(doc).filter((r) => r.xref !== true), have = new Set(list.map((r) => r.path)); // dış referansın içindeki yol o dosyaya göredir
  for (const p of historyPaths(doc)) if (!have.has(p)) list.push([...st.files.values()].find((q) => q.path === p) || { path: p, st: 'want' }); // silinmiş ama geri alınabilir
  for (const r of list) {
    if (map.has(r.path) || (r.st !== 'ok' && r.st !== 'want') || pathKind(r.path) !== 'rel') continue;
    const file = r.found || (r.st === 'want' && isAbsPath(from) ? joinPath(dirName(from), r.path) : null); // henüz aranmadı: kayıtlı yer
    const np = file && makeStoredPath(file, path, 'relative');
    if (!np || norm(np) === norm(r.path)) continue;
    map.set(r.path, np); at.set(r.path, file);
  }
  if (!map.size) return map;
  const files = [...st.files], put = (k, f) => { const p = f.path; f.path = map.get(p); f.found ||= at.get(p); st.files.set(f.path + k.slice(p.length), f); };
  st.files = new Map(files.filter(([, f]) => !map.has(f.path))); // tek geçiş: bir yolun yenisi başka bir yolun eskisi olabilir (.\a.pdf → ..\a.pdf → ..\..\a.pdf)
  for (const [k, f] of files) if (map.has(f.path)) put(k, f); // PDF'te sayfa başına bir kayıt
  rewritePaths(doc, map);
  return map;
}
registerSavePathHook((path) => { const doc = model(); return !!doc && !!path && !!desk() && relinkPaths(doc, path).size > 0; });

// ---------------------------------------------------------------- ekleme (dosya başvurusu)

let pending = null;
let pdfAttach = null;
/** PDF seçilirse devralan akış (src/ext/pdfattach.js) */
export const setPdfAttach = (fn) => { pdfAttach = fn; };
/** Seçilen dosyanın kayıtlı yolu; web'de içerik oturumda tutulur */
export const storedPath = (f, type) => { if (desk()) return makeStoredPath(f.path, hostPath(), type); web.set(f.name.toLowerCase(), f.bytes); return f.name; };
/** Yol türü seçimi (masaüstü) */
export const pathTypeSelect = (el) => { const hp = hostPath(), pt = el('select', {}, el('option', { value: 'full' }, t('Tam yol')), el('option', { value: 'relative', disabled: !hp }, t('Göreli yol')), el('option', { value: 'none' }, t('Yalnız dosya adı'))); if (hp) pt.value = 'relative'; return pt; };
async function attach(given = null) {
  const h = H();
  h.app?.ensureDrawing?.();
  const doc = model(), f = given || await pickImage(null, pdfAttach ? 'any' : 'image');
  if (!f || !doc || doc !== model()) return;
  if (/\.pdf$/i.test(f.name) && pdfAttach) { await pdfAttach(f); return; }
  const s = f.bytes && sniffImage(f.bytes);
  if (!s) { msg(t('Resim okunamadı: {name}', { name: f.name }), true); return; }
  const { h: el } = h, embed = !!h.app?.attachImage && s.type !== 'tif'; // gömülü altlık tarayıcı çözücüsüne dayanır (TIFF yok)
  const byRef = !desk() || (!!f.path && (pathKind(f.path) !== 'unc' || uncAllowed(f.path, hostPath()))); // bırakılan dosyanın yolu bilinmiyorsa yalnız gömülür
  if (!byRef && !embed) { msg(t('Resim okunamadı: {name}', { name: f.name }), true); return; }
  const r = await h.openDlg((form, resolve, close) => {
    const pt = pathTypeSelect(el), note = el('p', { class: 'muted' });
    const keep = el('select', {}, el('option', { value: 'ref', disabled: !byRef }, t('Dosya başvurusu (DXF ve DWG\'ye yazılır)')), el('option', { value: 'embed', disabled: !embed }, t('Çizime göm (yalnız .vcad saklar)')));
    if ((!desk() || !byRef) && embed) keep.value = 'embed'; // web: başvurulan dosya sonraki açılışta yeniden seçilmek zorunda
    const show = () => {
      pt.disabled = keep.value === 'embed' || !desk();
      note.textContent = keep.value === 'embed' ? t('Resim .vcad dosyasının içinde saklanır; DXF ve DWG kaydında yer almaz.') : t('Resim çizime gömülmez; DXF ve DWG dosyasına yolu yazılır. Çizimi gönderirken resim dosyasını da gönderin.');
    };
    keep.onchange = show; show();
    form.append(el('h2', {}, t('Resim ekle — {name}', { name: f.name })),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Piksel')), el('div', { class: 'ro' }, `${s.w} × ${s.h}`), el('label', {}, t('Saklama')), keep, ...(desk() ? [el('label', {}, t('Yol türü')), pt] : [])), note,
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve({ embed: keep.value === 'embed', type: pt.value }); close(); } }, t('Tamam'))));
  });
  if (!r) return;
  if (r.embed) { await h.app.attachImage(f.name, f.bytes.slice().buffer, (/\.([^.]+)$/.exec(f.name)?.[1] || s.type).toLowerCase()); return; }
  const path = storedPath(f, r.type);
  pending = { path, w: s.w, h: s.h };
  h.editor.run('imagerefplace');
}
/** Çizime bırakılan resim (src/main.js): IMAGEATTACH ile aynı pencere. Resim değilse ya da çok büyükse null (eski yol) */
export function dropImage(file) {
  if (!IMAGE_EXT.some((x) => String(file?.name).toLowerCase().endsWith('.' + x)) || !(file.size <= MAX_FILE)) return null;
  return file.arrayBuffer().then((b) => attach({ path: desk() ? globalThis.desktop?.dropPath?.(file) || null : file.name, name: file.name, bytes: new Uint8Array(b) }));
}
/** Yeni resmi belgeye ekler. p: {path, w, h (piksel), x, y, width, rotation?} */
export function insertImage(ed, p) {
  const m = model() || ed.doc;
  const e = makeImage({ ...p, key: freeDefKey(m, p.path), props: ed.newEntityProps?.() || { layer: '0', colorIndex: 256 } });
  if (!e) return null;
  if (!m._raster?.vars) ensureVars(m);
  return ed.doc.addEntities(t('Resim ekle'), [e])[0];
}
const rect = (a, b) => [[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]]];
function outline(ctx, r, pts, col = '#00c8ff') {
  ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = col; ctx.beginPath();
  pts.map(([x, y]) => r.toScreen(x, y)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath(); ctx.stroke(); ctx.restore();
}
registerTool('imagerefplace', (ed) => {
  const P = pending;
  pending = null;
  if (!P) return { prompt: t('Eklenecek resim yok'), onPoint() { ed.finishTool(); }, finish() { ed.finishTool(); } };
  let a = null;
  const px = ed.tol?.(100), d0 = px > 0 && Number.isFinite(px) ? Number((px * 4).toPrecision(2)) : 100; // varsayılan: ekranda ≈ 400 piksel
  const place = (width) => {
    if (!(width > 0)) { ed.app.message(t('Genişlik sıfırdan büyük olmalı'), true); return; }
    const id = insertImage(ed, { ...P, x: a[0], y: a[1], width });
    ed.finishTool(id != null ? t('Resim eklendi: {name}', { name: fileOf(P.path) }) : t('Resim eklenemedi'));
  };
  return {
    prompt: t('Resim — sol alt köşeyi belirtin:'), base: () => a,
    onPoint(p) {
      if (!a) { a = p; ed.setPrompt(t('Resim — genişliği girin ya da sağ kenarı gösterin <{d}>:', { d: d0 })); return; }
      place(Math.abs(p[0] - a[0]));
    },
    onValue(s) { const v = Number(String(s).replace(',', '.')); if (!a || !Number.isFinite(v)) return false; place(v); return true; },
    finish() { if (a) place(d0); else ed.finishTool(); },
    preview(ctx, r, c) { if (a && c) { const w = Math.abs(c[0] - a[0]); outline(ctx, r, rect(a, [a[0] + w, a[1] + (w * P.h) / P.w])); } },
  };
});

// ---------------------------------------------------------------- IMAGECLIP

registerTool('imageclip', (ed) => {
  const doc = ed.doc, poly = [];
  let ids = [...ed.sel].filter((id) => isRaster(doc.items.get(id)?.e) && doc.items.get(id).e.uPixel);
  let stage = ids.length ? 'opt' : 'pick', mode = null, invert = false, a = null;
  const isPdf = () => ids.length > 0 && ids.every((id) => doc.items.get(id)?.e.type === 'PDFUNDERLAY'), nm = (s) => (isPdf() ? s.replace('IMAGECLIP', 'PDFCLIP') : s); // r6: aynı araç PDFCLIP
  const OPT = () => nm(t('IMAGECLIP [Aç(ON)/Kapat(OFF)/Sil(D)/Yeni sınır(N)] <Yeni sınır>:'));
  const NEWP = () => nm(t('IMAGECLIP {v}[Çokgen(P)/Dikdörtgen(R)/Ters kırp(I)] <Dikdörtgen>:', { v: invert ? t('(Ters: içi gizlenir) ') : '' }));
  const set = (fn, done) => { doc.modifyIds(nm('IMAGECLIP'), ids, fn); ed.finishTool(done); };
  const apply = (pts) => {
    const patches = new Map(ids.map((id) => [id, clipPatch(doc.items.get(id).e, pts, { invert })]).filter(([, p]) => p));
    if (!patches.size) { ed.app.message(t('Kırpma sınırı geçersiz'), true); return; }
    doc.modifyIds(nm('IMAGECLIP'), [...patches.keys()], (e, id) => { Object.assign(e, patches.get(id)); });
    ed.finishTool(isPdf() ? tn('{n} PDF altlığı kırpıldı', patches.size) : tn('{n} resim kırpıldı', patches.size));
  };
  const askNext = () => ed.setPrompt(nm(poly.length ? tn('IMAGECLIP — sonraki nokta ({n} nokta; Enter: bitir, U: geri):', poly.length) : t('IMAGECLIP — ilk nokta:')));
  const isOne = (k, ...w) => w.includes(k);
  return {
    picking: () => stage === 'pick',
    prompt: stage === 'pick' ? t('Kırpılacak resmin ya da PDF altlığının çerçevesine tıklayın:') : OPT(),
    base: () => (mode === 'rect' ? a : poly[poly.length - 1] || null),
    onPoint(p) {
      if (stage === 'pick') {
        const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isRaster(it?.e) && !!it.e.uPixel);
        if (id == null) { ed.app.message(t('Dosya başvurulu resim ya da PDF altlığı bulunamadı (gömülü altlık kırpılmaz)'), true); return; }
        ids = [id]; stage = 'opt'; ed.setPrompt(OPT());
      } else if (mode === 'rect') {
        if (a) apply([a, p]); else { a = p; ed.setPrompt(nm(t('IMAGECLIP — karşı köşe:'))); }
      } else if (mode === 'poly') {
        poly.push(p); askNext();
      }
    },
    onValue(s) {
      const k = s.trim().toUpperCase();
      if (stage === 'opt') {
        if (isOne(k, 'ON', 'AÇ', 'AC')) {
          if (!ids.some((id) => hasClip(doc.items.get(id).e))) ed.finishTool(t('Kırpma sınırı yok'));
          else set((e) => { if (hasClip(e)) { e.clipping = 1; e.flags = (e.flags ?? 3) | IMG_CLIP; } }, t('Kırpma açık'));
          return true;
        }
        if (isOne(k, 'OFF', 'KAPAT')) { set((e) => { e.clipping = 0; }, t('Kırpma kapalı (sınır saklanır)')); return true; }
        if (isOne(k, 'D', 'DELETE', 'SIL', 'SİL')) {
          set((e) => { Object.assign(e, { clipping: 0, clipMode: 0, clippingBoundaryType: 1, countBoundaryPoints: 2, clippingBoundaryPath: [{ x: -0.5, y: -0.5 }, { x: e.imageSize.x - 0.5, y: e.imageSize.y - 0.5 }] }); }, t('Kırpma sınırı silindi'));
          return true;
        }
        if (isOne(k, 'N', 'NEW', 'YENI', 'YENİ')) { stage = 'new'; ed.setPrompt(NEWP()); return true; }
        return false;
      }
      if (stage === 'new' && !mode) {
        if (isOne(k, 'R', 'RECTANGULAR', 'DIKDORTGEN', 'DİKDÖRTGEN')) { mode = 'rect'; ed.setPrompt(nm(t('IMAGECLIP — ilk köşe:'))); return true; }
        if (isOne(k, 'P', 'POLYGONAL', 'COKGEN', 'ÇOKGEN')) { mode = 'poly'; askNext(); return true; }
        if (isOne(k, 'I', 'INVERT', 'TERS')) { invert = !invert; ed.setPrompt(NEWP()); return true; }
        return false;
      }
      if (mode === 'poly' && isOne(k, 'U', 'GERI', 'GERİ')) { poly.pop(); askNext(); return true; }
      return false;
    },
    finish() {
      if (stage === 'opt') { stage = 'new'; ed.setPrompt(NEWP()); return; }
      if (stage === 'new' && !mode) { mode = 'rect'; ed.setPrompt(nm(t('IMAGECLIP — ilk köşe:'))); return; }
      if (mode === 'poly') { if (poly.length < 3) ed.app.message(t('Çokgen sınır en az 3 nokta ister'), true); else apply(poly); return; }
      ed.finishTool();
    },
    preview(ctx, r, c) {
      if (!c) return;
      const col = invert ? '#ff7b72' : '#00c8ff';
      if (mode === 'rect' && a) outline(ctx, r, rect(a, c), col); else if (mode === 'poly' && poly.length) outline(ctx, r, [...poly, c], col);
    },
  };
});

// ---------------------------------------------------------------- IMAGEADJUST

async function adjust() {
  const h = H(), ed = h.editor, doc = ed.doc, { h: el } = h;
  let ids = [...ed.sel].filter((id) => isRaster(doc.items.get(id)?.e));
  const pdfOnly = ids.every((id) => doc.items.get(id).e.type === 'PDFUNDERLAY');
  if (!pdfOnly) ids = ids.filter((id) => isImageRef(doc.items.get(id).e));
  if (!ids.length) { msg(t('Önce dosya başvurulu bir resim seçin (IMAGEADJUST)'), true); return; }
  if (pdfOnly) { ed.run('PDFADJUST'); return; } // r6
  const c = adjustOf(doc.items.get(ids[0]).e);
  const r = await h.openDlg((form, resolve, close) => {
    const num = (v) => el('input', { type: 'number', min: '0', max: '100', step: '1', value: String(v) }), b = num(c.b), k = num(c.c), f = num(c.f);
    form.append(el('h2', {}, tn('Resim ayarı — {n} resim', ids.length)),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Parlaklık (0–100, varsayılan 50)')), b, el('label', {}, t('Karşıtlık (0–100, varsayılan 50)')), k, el('label', {}, t('Soldurma (0–100, varsayılan 0)')), f),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { b.value = '50'; k.value = '50'; f.value = '0'; } }, t('Sıfırla')),
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => {
          const v = [];
          for (const [x, d] of [[b, c.b], [k, c.c], [f, c.f]]) { const q = girilen(x, d, msg); if (q == null) return; v.push(q); }
          resolve(adjustOf({ brightness: v[0], contrast: v[1], fade: v[2] })); close();
        } }, t('Tamam'))));
  });
  if (!r) return;
  doc.modifyIds('IMAGEADJUST', ids.filter((id) => doc.items.has(id)), (e) => { e.brightness = r.b; e.contrast = r.c; e.fade = r.f; });
  ed.r?.request?.();
}

registerCommand(['IMAGECLIP', 'ICL', 'RESIMKIRP'], 'imageclip');
registerCommand(['IMAGEADJUST', 'IAD', 'RESIMAYAR'], 'imageadjust');
registerCommand(['-IMAGEATTACH', 'RESIMBAGLA'], 'imageattachref');
registerCommand(['-IMAGE', 'IMAGELIST', 'RESIMLISTE'], 'imagelist');
registerAction('imageadjust', () => adjust());
registerAction('imageattachref', () => attach());
registerAction('imagelist', () => {
  const doc = model();
  H()?.editor?.run?.('XREF');
  if (doc && !imageList(doc).length) msg(t('Çizimde dosya başvurulu resim yok'));
});
registerMenuItem({ label: t('Resmi kırp — IMAGECLIP'), kbd: 'ICL', run: () => H().editor.run('IMAGECLIP') });
registerMenuItem({ label: t('Resim ayarı — parlaklık, karşıtlık, soldurma'), kbd: 'IAD', run: () => adjust() });

// LISP / test erişimi
export const _imageInternals = { attach, adjust, web, get loader() { return loader; } };
