// DWG yerinde kayıt (Ü2.6 üretim) — arayüz. DWG'den açılan çizim ÖZGÜN DWG SÜRÜMÜYLE geri kaydedilir: değişmeyen her nesne
// (OLE/Excel, proxy, XDATA, sözlükler, tablolar, tanınmayan sınıflar) bayt bayt korunur, yalnız değişen nesneler yeniden kodlanır.
// Akış: açılışta özgün baytlar + belge anlık görüntüsü (yükleme kancası) → kayıtta plan (src/dwg/inplace/plan.js) → işçide yerinde
// yazım + kap denetimi + LibreDWG ile yeniden okuma (src/dwg/inplace/save.js) → yazım. Herhangi bir adım tutmazsa (sürüm
// desteklenmiyor, desteklenmeyen değişiklik, doğrulama farkı) kullanıcıya NEDENİYLE bildirilir ve mevcut yazıcıya düşülür
// (DXF 2004 → DWG R2000, src/ext/dwgout.js; ya da DXF 2004). Hasarlı DWG hiçbir zaman yazılmaz.
// Komutlar: DWGSAVEBACK / DWGYERINDE / DWGGERIKAYDET · Dışa aktar menüsü · Sistem değişkeni DWGINPLACE (1 açık, 0 kapalı).
// Ctrl+S bağlantısı: ext-api registerSaveHandler; main.js'te runSaveHandlers çağrısı (docs/features/dwg-yerinde.md §Bağlantı).
// AutoCAD / ODA ile açma doğrulaması henüz SAHİP tarafından yapılmadı (docs/arastirma/2026-12-21-dwg-poc.md §7).
import { eachChange } from '../undomem.js';
import { registerCommand, registerAction, registerExportItem, registerSysvar, getSysvar, registerLoadHook, registerSaveHandler, registerSavePathHook, getHost, extData, registry, holdTabs } from '../ext-api.js';
import { abortable } from '../ui/dialogs.js';
import { snapshotDoc, planInplace, bindFresh, docRestSig } from '../dwg/inplace/plan.js';
import { inplaceSupport } from '../dwg/inplace/source.js';
import { trInplaceMsg } from '../dwg/inplace/messages.js';
import { normHandle, noteHandle } from '../dxfident.js';
import { baseName } from '../filename.js';
import { sha256Hex } from '../privacy/egress.js';
import { runDwgOut } from './dwgout.js';
import { confirmProjectLoss, projectLoss } from '../ui/projectloss.js';
import { t, tn } from '../i18n.js';

const KEY = 'dwginplace';
const trMsg = (s) => trInplaceMsg(s, t);
export const INPLACE_VALIDATION_NOTE = t('Dosya AutoCAD\'de denenmedi, yalnız program içinde yeniden okunarak doğrulandı. Teslimden önce AutoCAD\'de açıp AUDIT çalıştırın.');

registerSysvar('DWGINPLACE', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('DWG\'den açılan çizimi özgün DWG sürümüyle yerinde kaydet (1 açık; 0: her zaman yedek kayıt yolu)'),
});

// Çıktılar AutoCAD / ODA'da denetlenene kadar Ctrl+S'in bu yolu kullanması açık tercihtir (DWGSAVEBACK komutu bundan etkilenmez).
registerSysvar('DWGCTRLS', {
  type: 'int', init: 0, values: [0, 1], scope: 'registry',
  desc: t('Ctrl+S, DWG\'den açılan çizimi özgün DWG dosyasına kaydeder (1 açık; 0: DXF kaydı, DWG yalnız DWGSAVEBACK ile)'),
});

// ---------- açılış: özgün baytlar + anlık görüntü ----------
const watched = new WeakSet(); // 'load' olayı dinlenen belgeler
const fresh = new WeakSet();   // yükleme kancası çalışan (yani DWG/DXF'ten açılan) ama 'load' olayı henüz gelmeyen belgeler
registerLoadHook((db, doc) => {
  if (!doc) return;
  doc._dwgSrc = null; doc._dwgInplace = null;
  const src = db?.dwgSource;
  if (!src) return;
  doc._dwgSrc = { version: src.version, bytes: src.bytes || null, size: src.size | 0, tooBig: !!src.tooBig, textSize: db.srcHeader?.TEXTSIZE ?? null, layers: (db.layers || []).map((l) => ({ name: l?.name, handle: l?.handle })) };
  if (typeof doc.on !== 'function') return;
  fresh.add(doc);
  if (watched.has(doc)) return;
  watched.add(doc);
  doc.on((k) => {
    if (k !== 'load') return;
    // .vcad açılışı (loadNative) yükleme kancalarını çalıştırmaz: önceki DWG'nin baytları yeni çizime taşınmaz
    if (!fresh.delete(doc)) { doc._dwgSrc = null; doc._dwgInplace = null; return; }
    if (!doc._dwgSrc?.bytes) return;
    // içerik imzası: tüm yükleme kancaları bittikten sonra
    try { doc._dwgInplace = snapshotDoc(doc, doc._dwgSrc); } catch (err) { console.warn('DWG yerinde kayıt anlık görüntüsü alınamadı', err); }
  });
});

// ---------- işçi ----------
let worker = null; let seq = 0; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../dwgwriter.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => { const p = pending.get(ev.data?.id); if (!p) return; pending.delete(ev.data.id); if (ev.data.ok === false) p.reject(new Error(trMsg(ev.data.error))); else p.resolve(ev.data); };
  worker.onerror = (ev) => { for (const p of pending.values()) p.reject(new Error(ev.message || t('Yazma işlemi beklenmedik biçimde durdu. Yeniden deneyin ya da DXF 2004 olarak kaydedin.'))); pending.clear(); worker = null; };
  return worker;
}
/** İşçi çağrısı; süre dolarsa işçi sonlandırılır (takılan yazım arayüzü "kaydediliyor" durumunda bırakmasın) */
function call(msg, timeoutMs) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { if (!pending.has(id)) return; const w = worker; worker = null; try { w?.terminate?.(); } catch { /* yok */ } for (const p of [...pending.values()]) p.reject(new Error(t('İşlem zamanında bitmedi, dosya yazılmadı. Yeniden deneyin ya da DXF 2004 olarak kaydedin.'))); pending.clear(); }, timeoutMs);
    timer.unref?.();
    const done = (fn) => (v) => { clearTimeout(timer); fn(v); };
    pending.set(id, { resolve: done(resolve), reject: done(reject) });
    try { getWorker().postMessage({ ...msg, id }); } catch (err) { pending.delete(id); clearTimeout(timer); reject(err); }
  });
}
/** Yazım + dört LibreDWG okuması için üst süre: 2 dk + MB başına 6 sn */
const timeoutFor = (bytes) => 120000 + Math.ceil(bytes.length / 1048576) * 6000;

const desktop = () => (typeof window !== 'undefined' && window.desktop && typeof window.desktop.saveFile === 'function' ? window.desktop : null);
const hexOf = (h) => Number(h).toString(16).toUpperCase();
const isDwgPath = (p) => typeof p === 'string' && /\.dwg$/i.test(p);
const modelDoc = (H) => H?.modelDoc || H?.doc;

/** Durum: bu çizim için yerinde kayıt mümkün mü (arayüz ve testler için) → {ok, reason?, version?, label?} */
export function inplaceState(doc) {
  const src = doc?._dwgSrc;
  if (!src) return { ok: false, reason: t('Çizim DWG dosyasından açılmadı') };
  const sup = inplaceSupport(src.version);
  if (!sup.ok) return { ok: false, version: sup.version, label: sup.label, reason: trMsg(sup.reason), unsupportedVersion: true };
  if (doc._damaged) return { ok: false, version: sup.version, label: sup.label, reason: t('Dosya hasarlı okundu; özgün dosyanın üzerine yazılmaz') };
  if (src.tooBig) return { ok: false, version: sup.version, label: sup.label, reason: t('Dosya yerinde kayıt için çok büyük (özgün baytlar bellekte tutulmadı)') };
  if (!src.bytes || !doc._dwgInplace || doc._dwgInplace.name !== doc.name) return { ok: false, version: sup.version, label: sup.label, reason: t('Dosyanın açılıştaki hâli bellekte yok; bu yüzden özgün DWG güncellenemiyor') };
  return { ok: true, version: sup.version, label: sup.label, tested: sup.tested };
}

/** Yedek yazıcıya düşmeden önce bildirim: 'dwg' (R2000 yedek yazıcı) | 'dxf' | 'inplace' (yalnız inplaceLabel verilirse) | null (vazgeç) */
async function fallbackNotice(H, title, lines, { allowDxf = false, inplaceLabel = null } = {}) {
  const { h } = H;
  return abortable(H.openDlg)((f, resolve, close) => {
    f.append(h('h2', {}, title),
      h('div', { style: 'border:1px solid #c98a00;background:rgba(201,138,0,.12);padding:8px 10px;border-radius:6px;margin:6px 0 10px;font-size:13px;line-height:1.4' },
        h('ul', { style: 'margin:0 0 0 18px;padding:0' }, ...lines.map((x) => h('li', {}, x)))),
      h('p', { class: 'muted' }, t('Özgün dosyaya dokunulmadı. Çizimi AutoCAD R2000 (AC1015) biçiminde ayrı bir DWG dosyasına kaydedebilirsiniz; R2000\'de karşılığı olmayan nesneler korunmayabilir. Önemli çizimleri ayrıca DXF 2004 olarak saklayın.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        allowDxf ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('dxf'); close(); } }, t('DXF 2004 olarak kaydet')) : null,
        inplaceLabel ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('inplace'); close(); } }, inplaceLabel) : null,
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve('dwg'); close(); } }, t('DWG R2000 kopyası olarak kaydet'))));
  });
}

/** Diskteki DWG, açıldığından / son kaydından beri değişmiş: 'saveAs' (başka dosyaya yaz) | null (vazgeç). Üzerine yazma sunulmaz. */
async function conflictNotice(H, path) {
  const { h } = H;
  return abortable(H.openDlg)((f, resolve, close) => {
    f.append(h('h2', {}, t('DWG dosyası diskte değişmiş')),
      h('p', {}, t('{name} siz açtıktan ya da son kaydettikten sonra başka bir kullanıcı ya da program tarafından değiştirilmiş. Üzerine yazılmadı: yazılsaydı o değişiklikler kaybolurdu.', { name: baseName(path) })),
      h('p', { class: 'muted' }, t('Çiziminizi farklı bir adla kaydedip iki dosyayı karşılaştırabilirsiniz.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve('saveAs'); close(); } }, t('Farklı adla kaydet…'))));
  });
}

/** Yedek yola geç: true → kayıt işlendi (ya da vazgeçildi), false → çağıran DXF yazsın, 'inplace' → kullanıcı yerinde kaydı seçti */
async function fallback(H, title, lines, opts) {
  const st = extData(KEY, {}); st.last = { date: new Date().toISOString(), ok: false, reason: lines.slice(0, 5) };
  const choice = await fallbackNotice(H, title, lines, opts);
  if (choice === 'inplace') return choice;
  if (choice === 'dwg') { await runDwgOut(); return true; }
  if (choice === 'dxf') return false;
  return true;
}

/** Kayıtta eklenen öğe DWG'deki tutamacını alır: canlı varlık + geri al / yinele kayıtları (geri almada eski geçici tutamaç dönmesin) */
function adoptHandle(doc, id, temp, h) {
  const fix = (e) => { if (e && normHandle(e.handle) === temp) e.handle = h; };
  fix(doc.items.get(id)?.e);
  for (const op of [...(doc.undoStack || []), ...(doc.redoStack || [])]) for (const c of eachChange(op)) if (c.id === id) { fix(c.before); fix(c.after); }
  noteHandle(doc, h); // sonraki yeni varlık bu tutamacı almasın
}

/**
 * Açılıştan beri değişmemiş çizimde program kendisi bir şey yükleyecekse (dış referans içeriği) çağrılır; dönen işlev, bittiğinde katman / blok
 * imzasını yeniler. Arada kullanıcı çizimi değiştirdiyse yenilenmez. Özgün baytlar aynen yazıldığından referansın içeriği DWG'ye girmez.
 */
registry.dwgSameRest = (doc) => {
  const snap = doc?._dwgInplace;
  if (!snap || doc.dirty || snap.rest !== docRestSig(doc)) return null;
  return () => { if (!doc.dirty && doc._dwgInplace === snap) snap.rest = docRestSig(doc); };
};

let saving = false;
/**
 * Özgün DWG sürümüyle geri kaydet. allowDxf: yedek seçeneklerinde DXF 2004 gösterilsin (Ctrl+S işleyicisinden; seçilirse false döner).
 * Aynı anda tek kayıt çalışır. Hata olursa bildirilir ve çizim "kaydedilmemiş" kalır.
 * @returns {Promise<boolean>} true: kayıt işlendi / vazgeçildi; false: çağıran DXF 2004 yazmalı
 */
export const saveBackDwg = (opts = {}) => registry.saveBlocked?.() ? Promise.resolve(true) : holdTabs(runSaveBack(opts), { hard: true }); // Ü5.9: kayıt sürerken sekme değişmez; inceleme modunda yazılmaz (true: işlendi, DXF yazıcısına düşülmez)
async function runSaveBack(opts) {
  const H = getHost(); if (!H) return true;
  if (saving) { H.toast(t('Önceki DWG kaydı sürüyor; bitince yeniden kaydedin'), true); return true; }
  saving = true;
  try {
    const r = await saveBack(H, opts);
    if (r === true && modelDoc(H) && !modelDoc(H).dirty) registry.fileTabs?.saved?.(); // sekme: kurtarma kaydı silinir
    return r;
  } catch (err) {
    console.error(err); H.toast(t('DWG kaydedilemedi: {msg}', { msg: err?.message || err }), true); return true;
  } finally { saving = false; }
}

/** Açık BEDIT oturumunun çalışma kopyaları çizime yeni nesne olarak yazılmasın (src/ext/blocks.js) */
const planOf = (doc) => { const run = () => planInplace(doc, doc._dwgInplace); return registry.writeView ? registry.writeView(doc, run) : run(); };

async function saveBack(H, { saveAs = false, allowDxf = false } = {}) {
  const doc = modelDoc(H);
  const app = H.app || {};
  const st = inplaceState(doc);
  if (!st.ok) {
    if (st.unsupportedVersion) return fallback(H, t('Bu DWG sürümü yerinde kaydedilemiyor'), [t('Dosya sürümü: {label} ({version}).', { label: st.label, version: st.version }), st.reason, t('Yerinde kayıt desteklenen sürümler: R2000, R2010, R2013, R2018 (R2010/R2013 örnek dosyayla sınanmadı).')], { allowDxf });
    return fallback(H, t('Yerinde DWG kaydı yapılamıyor'), [st.reason], { allowDxf });
  }
  if ((getSysvar('DWGINPLACE', 1) | 0) === 0) return fallback(H, t('Yerinde DWG kaydı kapalı'), [t('DWGINPLACE = 0: özgün sürümle yerinde kayıt kapatılmış.')], { allowDxf });
  const src = doc._dwgSrc;
  const refuse = (p) => fallback(H, t('Bu değişiklikler yerinde kaydedilemiyor'), [t('Özgün DWG\'nin üzerine kayıtta şimdilik yalnız şunlar desteklenir (model alanında): çizgi (LINE) ucunu değiştirme, çizgi ekleme, basit nesneleri silme.'), ...p.reasons.map(trMsg)], { allowDxf });
  let plan = planOf(doc);
  if (plan.ok && projectLoss(doc).length) { // pano verisi DWG'ye yazılmaz: bir kez sorulur
    if (!(await confirmProjectLoss(H, doc))) return true;
    if (doc._dwgSrc !== src) throw new Error(t('Kayıt sırasında başka bir çizim açıldı; DWG yazılmadı'));
    plan = planOf(doc);
  }
  if (!plan.ok) return refuse(plan);
  if (!st.tested) {
    // örnek dosyayla sınanmamış sürüm: varsayılan yedek yazıcı; yerinde kayıt yalnız açık onayla ve özgün dosyanın üzerine değil
    const c = await fallback(H, t('{label} için yerinde kayıt denenmedi', { label: st.label }), [t('Yerinde kayıt {label} ({version}) biçiminde gerçek bir dosyayla sınanmadı; sonuç yalnız otomatik denetimlerden geçer. Yerinde kaydı seçerseniz dosya adı sorulur; özgün dosyanın üzerine yazmayın.', { label: st.label, version: st.version })],
      { allowDxf, inplaceLabel: t('Yine de yerinde kaydet (farklı adla)…') });
    if (c !== 'inplace') return c;
    saveAs = true;
    if (doc._dwgSrc !== src) throw new Error(t('Kayıt sırasında başka bir çizim açıldı; DWG yazılmadı'));
    plan = planOf(doc);
    if (!plan.ok) return refuse(plan);
  }
  // Buradan sonra beklemeler var ve çizim düzenlenebilir. Yazılan içerik ŞU ANKİ belgedir: sonraki kaydın dayanacağı görüntü de
  // şimdi alınır; bekleme sırasındaki düzenlemeler onunla karşılaştırılınca "kaydedilmemiş" görünür.
  const next = snapshotDoc(doc, src, plan.newItems.map((n) => n.id));
  const temp = new Map(plan.newItems.map((n) => [n.id, normHandle(doc.items.get(n.id)?.e?.handle)]));
  // Yol yalnız app.filePath'ten ve yalnız .dwg ise alınır; app.savePath DXF kaydına aittir, burada okunmaz / yazılmaz.
  const path = !saveAs && isDwgPath(app.filePath) ? app.filePath : null;
  const name = String(app.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '') + '.dwg';
  let bytes = src.bytes; let res = null;
  if (plan.ops.length) {
    H.toast(t('DWG ({label}) yerinde yazılıyor ve doğrulanıyor…', { label: st.label }));
    try { res = (await call({ inplace: { src: src.bytes, ops: plan.ops } }, timeoutFor(src.bytes))).inplace; } catch (err) { res = { ok: false, stage: 'worker', reason: err.message }; }
    if (doc._dwgSrc !== src) throw new Error(t('Kayıt sırasında başka bir çizim açıldı; DWG yazılmadı'));
    if (!res?.ok) {
      const lines = [trMsg(res?.reason || '?'), ...(res?.problems || []).slice(0, 8).map(trMsg)];
      return fallback(H, t('Yerinde DWG yazımı doğrulamadan geçmedi'), lines, { allowDxf });
    }
    bytes = res.bytes;
  }
  // yazım: masaüstünde özgün yola (Farklı kaydet ya da yol yoksa diyalog), web'de kayıt / indirme
  const filters = [{ name: t('DWG (AutoCAD {label})', { label: st.label }), extensions: ['dwg'] }];
  const D = desktop();
  const put = (to, expect) => D.saveFile({ defaultName: name, path: to, data: bytes, filters, backup: getSysvar('ISAVEBAK', 1) !== 0, avoid: registry.fileTabs?.pathsElsewhere?.(), ...(expect ? { expect } : {}) });
  // penceresiz yazımda ana süreç diskteki dosyanın hâlâ bu çizimin dayandığı baytlar olduğunu denetler; içerik zaten aynıysa yazmaz
  let saved = D ? await put(path, path ? { size: src.bytes.length, sha256: await sha256Hex(src.bytes) } : null)
    : await H.saveBlob(name, new Blob([bytes], { type: 'application/acad' }), 'application/acad', filters);
  if (saved?.conflict) {
    if (await conflictNotice(H, saved.path || path) !== 'saveAs') { H.toast(t('DWG kaydedilmedi: dosya diskte değişmiş'), true); return true; }
    if (doc._dwgSrc !== src) throw new Error(t('Kayıt sırasında başka bir çizim açıldı; DWG yazılmadı'));
    saved = await put(null);
  }
  if (!saved) return true; // vazgeçildi
  if (D && !isDwgPath(saved)) throw new Error(t('dosya adı .dwg ile bitmeli: {path}', { path: saved }));
  let far = []; // başka klasöre yazıldı: yerinde yazıcı göreli referans yollarını değiştirmez, söylenir
  if (D && saved !== path) { const { copyPaths } = await import('../copypaths.js'), m = copyPaths(doc, saved, app.filePath); far = [...[...m.xrefs.keys()].map((k) => [...doc.blocks].find(([n]) => n.toUpperCase() === k)?.[1]._xref.path), ...m.files.keys()]; }
  if (doc._dwgSrc !== src) return true; // yazılan dosya önceki çizimindir; yeni açılan çizimin durumuna dokunulmaz
  if (D) { app.filePath = saved; app.fileName = baseName(saved); app.dwgSaved = { path: saved, savePath: app.savePath || null }; } // Farklı kaydet AutoCAD'deki gibi belgeyi yeni dosyaya taşır; dwgSaved: kilit / izleme DWG'yi izlesin (checkout.js docPathOf)
  // yeni varlıklara DWG tutamaçları; sonraki kayıt bu dosyaya göre planlanır
  const byIndex = new Map((res?.added || []).map((a) => [a.index, a.h]));
  const pairs = plan.newItems.map((n) => [n.id, hexOf(byIndex.get(n.opIndex))]);
  for (const [id, h] of pairs) adoptHandle(doc, id, temp.get(id), h);
  src.bytes = bytes;
  const ts = plan.ops.find((o) => o.op === 'header'); if (ts) src.textSize = next.textSize = ts.value;
  doc._dwgInplace = bindFresh(next, pairs);
  const since = planOf(doc);
  const edited = !since.ok || since.ops.length > 0; // bekleme sırasında düzenlendi: bu dosyada yok
  doc.dirty = edited; doc.emit?.('change');
  const c = plan.counts;
  const sum = extData(KEY, {}); sum.last = { date: new Date().toISOString(), ok: true, version: st.version, modify: c.modify, add: c.add, delete: c.delete, bytes: bytes.length };
  const msg = [t('DWG ({label}) özgün sürümle kaydedildi: {mod} değişti, {add} eklendi, {del} silindi; diğer nesneler bayt bayt korundu. {note}', { label: st.label, mod: c.modify, add: c.add, del: c.delete, note: INPLACE_VALIDATION_NOTE })]; // tek bildirim: ayrı yazılsa uyarı, doğrulama notunu silerdi
  if (far.length) msg.push(t('DWG kaydedildi ama göreli dosya yolları yeni klasöre göre güncellenemedi ({msg}); dış referans ve resimler bu kopyada bulunamayabilir.', { msg: far.slice(0, 5).join(', ') + (far.length > 5 ? ' …' : '') }));
  if (edited) msg.push(t('Kayıt sürerken yapılan değişiklikler dosyada YOK; yeniden kaydedin.'));
  H.toast(msg.join('\n'), msg.length > 1);
  return true;
}

// Ctrl+S / Farklı kaydet (main.js runSaveHandlers bağlantısıyla): yalnız DWG'den açılmış çizimde devreye girer
registerSaveHandler(async ({ saveAs = false, format } = {}) => {
  if ((getSysvar('DWGCTRLS', 0) | 0) !== 1) return false; // pencere açmadan mevcut DXF kaydına bırakır
  const H = getHost(); const doc = modelDoc(H);
  if (!doc?._dwgSrc || format === 'r12') return false;
  if (!/\.dwg$/i.test(String(H?.app?.fileName || ''))) return false;
  return saveBackDwg({ saveAs, allowDxf: true });
});

// DXF kaydı belgeyi yeniden DXF dosyasına taşır (kilit / izleme app.savePath'e döner)
registerSavePathHook(() => { const app = getHost()?.app; if (app) app.dwgSaved = null; return false; });

// Ü2.5: Farklı kaydet biçim listesi (src/savedrawing.js) bu modülü içe aktarmaz; görüntüleyicide modül yoktur
registry.dwgSaveBack = { state: inplaceState, save: saveBackDwg };

registerCommand(['DWGSAVEBACK', 'DWGYERINDE', 'DWGYERİNDE', 'DWGGERIKAYDET', 'DWGGERİKAYDET'], 'dwgsaveback');
registerAction('dwgsaveback', () => { saveBackDwg(); });
registerExportItem({ label: t('DWG — özgün sürümle kaydet (yerinde)…'), kbd: 'DWGSAVEBACK', run: () => { saveBackDwg(); } });

/** Durum özeti (yardım / tanı): kaç değişiklik planlandı, neden yerinde kaydedilemez */
export function inplaceSummary(doc) {
  const st = inplaceState(doc);
  if (!st.ok) return st;
  const p = planOf(doc);
  return { ...st, planOk: p.ok, counts: p.counts, reasons: p.reasons.map(trMsg), text: p.ok ? tn('{n} nesne işlemi yerinde kaydedilecek', p.ops.length, { n: p.ops.length }) : '' };
}
