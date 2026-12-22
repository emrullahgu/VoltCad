// DWG yerinde kayıt (Ü2.6 üretim) — arayüz. DWG'den açılan çizim ÖZGÜN DWG SÜRÜMÜYLE geri kaydedilir: değişmeyen her nesne
// (OLE/Excel, proxy, XDATA, sözlükler, tablolar, tanınmayan sınıflar) bayt bayt korunur, yalnız değişen nesneler yeniden kodlanır.
// Akış: açılışta özgün baytlar + belge anlık görüntüsü (yükleme kancası) → kayıtta plan (src/dwg/inplace/plan.js) → işçide yerinde
// yazım + kap denetimi + LibreDWG ile yeniden okuma (src/dwg/inplace/save.js) → yazım. Herhangi bir adım tutmazsa (sürüm
// desteklenmiyor, desteklenmeyen değişiklik, doğrulama farkı) kullanıcıya NEDENİYLE bildirilir ve mevcut yazıcıya düşülür
// (DXF 2004 → DWG R2000, src/ext/dwgout.js; ya da DXF 2004). Hasarlı DWG hiçbir zaman yazılmaz.
// Komutlar: DWGSAVEBACK / DWGYERINDE / DWGGERIKAYDET · Dışa aktar menüsü · Sistem değişkeni DWGINPLACE (1 açık, 0 kapalı).
// Ctrl+S bağlantısı: ext-api registerSaveHandler; main.js'te runSaveHandlers çağrısı (docs/features/dwg-yerinde.md §Bağlantı).
// AutoCAD / ODA ile açma doğrulaması henüz SAHİP tarafından yapılmadı (docs/arastirma/2026-12-21-dwg-poc.md §7).
import { registerCommand, registerAction, registerExportItem, registerSysvar, getSysvar, registerLoadHook, registerSaveHandler, getHost, extData } from '../ext-api.js';
import { snapshotDoc, planInplace } from '../dwg/inplace/plan.js';
import { inplaceSupport } from '../dwg/inplace/source.js';
import { trInplaceMsg } from '../dwg/inplace/messages.js';
import { runDwgOut } from './dwgout.js';
import { t, tn } from '../i18n.js';

const KEY = 'dwginplace';
const trMsg = (s) => trInplaceMsg(s, t);
export const INPLACE_VALIDATION_NOTE = t('AutoCAD / ODA File Converter ile açma ve AUDIT doğrulaması henüz yapılmadı; dosya yalnız LibreDWG ile yeniden okunarak doğrulandı.');

registerSysvar('DWGINPLACE', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('DWG\'den açılan çizimi özgün DWG sürümüyle yerinde kaydet (1 açık; 0: her zaman yedek yazıcı)'),
});

// ---------- açılış: özgün baytlar + anlık görüntü ----------
registerLoadHook((db, doc) => {
  if (!doc) return;
  doc._dwgSrc = null; doc._dwgInplace = null;
  const src = db?.dwgSource;
  if (!src) return;
  const rec = { version: src.version, bytes: src.bytes || null, size: src.size | 0, tooBig: !!src.tooBig, layers: (db.layers || []).map((l) => ({ name: l?.name, handle: l?.handle })) };
  doc._dwgSrc = rec;
  if (!rec.bytes) return;
  // içerik özeti: tüm yükleme kancaları bittikten sonra ('load' olayı)
  if (typeof doc.on === 'function') {
    const off = doc.on((k) => { if (k !== 'load') return; off(); try { doc._dwgInplace = snapshotDoc(doc, rec); } catch (err) { console.warn('DWG yerinde kayıt anlık görüntüsü alınamadı', err); } });
  }
});

// ---------- işçi ----------
let worker = null; let seq = 0; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../dwgwriter.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => { const p = pending.get(ev.data?.id); if (!p) return; pending.delete(ev.data.id); if (ev.data.ok === false) p.reject(new Error(trMsg(ev.data.error))); else p.resolve(ev.data); };
  worker.onerror = (ev) => { for (const p of pending.values()) p.reject(new Error(ev.message || t('DWG işçisi hatası'))); pending.clear(); worker = null; };
  return worker;
}
function call(msg) { return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); getWorker().postMessage({ ...msg, id }); }); }

const desktop = () => (typeof window !== 'undefined' && window.desktop && typeof window.desktop.saveFile === 'function' ? window.desktop : null);
const hexOf = (h) => Number(h).toString(16).toUpperCase();
const modelDoc = (H) => H?.modelDoc || H?.doc;

/** Durum: bu çizim için yerinde kayıt mümkün mü (arayüz ve testler için) → {ok, reason?, version?, label?} */
export function inplaceState(doc) {
  const src = doc?._dwgSrc;
  if (!src) return { ok: false, reason: t('Çizim DWG dosyasından açılmadı') };
  const sup = inplaceSupport(src.version);
  if (!sup.ok) return { ok: false, version: sup.version, label: sup.label, reason: trMsg(sup.reason), unsupportedVersion: true };
  if (src.tooBig) return { ok: false, version: sup.version, label: sup.label, reason: t('Dosya yerinde kayıt için çok büyük (özgün baytlar bellekte tutulmadı)') };
  if (!src.bytes || !doc._dwgInplace || doc._dwgInplace.name !== doc.name) return { ok: false, version: sup.version, label: sup.label, reason: t('Açılış anlık görüntüsü yok') };
  return { ok: true, version: sup.version, label: sup.label, tested: sup.tested };
}

/** Yedek yazıcıya düşmeden önce bildirim: 'dwg' (R2000 yedek yazıcı) | 'dxf' | null (vazgeç) */
async function fallbackNotice(H, title, lines, { allowDxf = false } = {}) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, title),
      h('div', { style: 'border:1px solid #c98a00;background:rgba(201,138,0,.12);padding:8px 10px;border-radius:6px;margin:6px 0 10px;font-size:13px;line-height:1.4' },
        h('ul', { style: 'margin:0 0 0 18px;padding:0' }, ...lines.map((x) => h('li', {}, x)))),
      h('p', { class: 'muted' }, t('Özgün dosyaya dokunulmadı. Yedek yazıcı çizimi DXF 2004 üzerinden AutoCAD R2000 (AC1015) DWG olarak yazar; R2000\'de karşılığı olmayan nesneler korunmayabilir. Önemli çizimleri ayrıca DXF 2004 olarak saklayın.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        allowDxf ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('dxf'); close(); } }, t('DXF 2004 olarak kaydet')) : null,
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve('dwg'); close(); } }, t('Yedek yazıcıyla DWG (R2000) kaydet'))));
  });
}

/** Yedek yola geç: true → kayıt işlendi (ya da vazgeçildi), false → çağıran DXF yazsın */
async function fallback(H, title, lines, opts) {
  const st = extData(KEY, {}); st.last = { date: new Date().toISOString(), ok: false, reason: lines.slice(0, 5) };
  const choice = await fallbackNotice(H, title, lines, opts);
  if (choice === 'dwg') { await runDwgOut(); return true; }
  if (choice === 'dxf') return false;
  return true;
}

/**
 * Özgün DWG sürümüyle geri kaydet. allowDxf: yedek seçeneklerinde DXF 2004 gösterilsin (Ctrl+S işleyicisinden; seçilirse false döner).
 * @returns {Promise<boolean>} true: kayıt işlendi / vazgeçildi; false: çağıran DXF 2004 yazmalı
 */
export async function saveBackDwg({ saveAs = false, allowDxf = false } = {}) {
  const H = getHost(); if (!H) return true;
  const doc = modelDoc(H);
  const app = H.app || {};
  const st = inplaceState(doc);
  if (!st.ok) {
    if (st.unsupportedVersion) return fallback(H, t('Bu DWG sürümü yerinde kaydedilemiyor'), [t('Dosya sürümü: {label} ({version}).', { label: st.label, version: st.version }), st.reason, t('Yerinde kayıt desteklenen sürümler: R2000, R2010, R2013, R2018 (R2010/R2013 örnek dosyayla sınanmadı).')], { allowDxf });
    return fallback(H, t('Yerinde DWG kaydı yapılamıyor'), [st.reason], { allowDxf });
  }
  if ((getSysvar('DWGINPLACE', 1) | 0) === 0) return fallback(H, t('Yerinde DWG kaydı kapalı'), [t('DWGINPLACE = 0: özgün sürümle yerinde kayıt kapatılmış.')], { allowDxf });
  const plan = planInplace(doc, doc._dwgInplace);
  if (!plan.ok) return fallback(H, t('Bu değişiklikler yerinde kaydedilemiyor'), [t('Yerinde kayıt şimdilik yalnız şunları destekler: LINE uç noktası değişikliği, sade LINE ekleme, basit varlık silme (model uzayında).'), ...plan.reasons.map(trMsg)], { allowDxf });
  let bytes = doc._dwgSrc.bytes; let res = null;
  if (plan.ops.length) {
    H.toast(t('DWG ({label}) yerinde yazılıyor ve doğrulanıyor…', { label: st.label }));
    try { res = (await call({ inplace: { src: doc._dwgSrc.bytes, ops: plan.ops } })).inplace; } catch (err) { res = { ok: false, stage: 'worker', reason: err.message }; }
    if (!res?.ok) {
      const lines = [trMsg(res?.reason || '?'), ...(res?.problems || []).slice(0, 8).map(trMsg)];
      return fallback(H, t('Yerinde DWG yazımı doğrulamadan geçmedi'), lines, { allowDxf });
    }
    bytes = res.bytes;
  }
  // yazım: masaüstünde özgün yola (Farklı kaydet ya da yol yoksa diyalog), web'de kayıt / indirme
  const name = String(app.fileName || 'cizim.dwg').replace(/\.(dxf|vcad)$/i, '.dwg');
  const filters = [{ name: t('DWG (AutoCAD {label})', { label: st.label }), extensions: ['dwg'] }];
  let saved = null;
  const D = desktop();
  if (D) {
    const path = saveAs ? null : (app.filePath || app.savePath || null);
    saved = await D.saveFile({ defaultName: name, path, data: bytes, filters, backup: getSysvar('ISAVEBAK', 1) !== 0 });
    if (saved && typeof saved === 'string') { app.savePath = saved; if (!saveAs || !app.filePath) app.filePath = saved; }
  } else saved = await H.saveBlob(name, new Blob([bytes], { type: 'application/acad' }), 'application/acad', filters);
  if (!saved) return true; // vazgeçildi
  // yeni varlıklara DWG tutamaçları; yeni anlık görüntü (sonraki kayıt bu dosyaya göre planlanır)
  const byIndex = new Map((res?.added || []).map((a) => [a.index, a.h]));
  for (const n of plan.newItems) { const it = doc.items.get(n.id); const h = byIndex.get(n.opIndex); if (it?.e && h) it.e.handle = hexOf(h); }
  doc._dwgSrc.bytes = bytes;
  try { doc._dwgInplace = snapshotDoc(doc, doc._dwgSrc); } catch { doc._dwgInplace = null; }
  doc.dirty = false; doc.emit?.('change');
  const c = plan.counts;
  const sum = extData(KEY, {}); sum.last = { date: new Date().toISOString(), ok: true, version: st.version, modify: c.modify, add: c.add, delete: c.delete, bytes: bytes.length };
  H.toast(t('DWG ({label}) özgün sürümle kaydedildi: {mod} değişti, {add} eklendi, {del} silindi; diğer nesneler bayt bayt korundu. {note}', { label: st.label, mod: c.modify, add: c.add, del: c.delete, note: INPLACE_VALIDATION_NOTE }));
  return true;
}

// Ctrl+S / Farklı kaydet (main.js runSaveHandlers bağlantısıyla): yalnız DWG'den açılmış çizimde devreye girer
registerSaveHandler(async ({ saveAs = false, format } = {}) => {
  const H = getHost(); const doc = modelDoc(H);
  if (!doc?._dwgSrc || format === 'r12') return false;
  if (!/\.dwg$/i.test(String(H?.app?.fileName || ''))) return false;
  return saveBackDwg({ saveAs, allowDxf: true });
});

registerCommand(['DWGSAVEBACK', 'DWGYERINDE', 'DWGYERİNDE', 'DWGGERIKAYDET', 'DWGGERİKAYDET'], 'dwgsaveback');
registerAction('dwgsaveback', () => { saveBackDwg(); });
registerExportItem({ label: t('DWG — özgün sürümle kaydet (yerinde)…'), kbd: 'DWGSAVEBACK', run: () => { saveBackDwg(); } });

/** Durum özeti (yardım / tanı): kaç değişiklik planlandı, neden yerinde kaydedilemez */
export function inplaceSummary(doc) {
  const st = inplaceState(doc);
  if (!st.ok) return st;
  const p = planInplace(doc, doc._dwgInplace);
  return { ...st, planOk: p.ok, counts: p.counts, reasons: p.reasons.map(trMsg), text: p.ok ? tn('{n} nesne işlemi yerinde kaydedilecek', p.ops.length, { n: p.ops.length }) : '' };
}
