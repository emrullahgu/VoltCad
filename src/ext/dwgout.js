// Deneysel DWG (R2000) kaydetme — "Dışa aktar ▾" menüsünde "DWG (deneysel)" + DWGOUT / DWGKAYDET komutları.
// Akış: DXF 2004 (writeDxf2004, değişmeden) → işçi (src/dwgwriter.worker.js) → DWG + öz denetim raporu → kullanıcı onayıyla kayıt.
// "Deneysel" uyarısı her seferinde gösterilir; varsayılan kayıt biçimi DXF 2004 kalır (Ctrl+S davranışı değişmez).
// Saf mantık: src/dwg/*.js (tests/dwgwrite*.test.js). Ayrıntı: docs/features/dwgwrite.md
import { registerCommand, registerAction, registerExportItem, registerSysvar, getSysvar, extData, getHost, holdTabs, registry } from '../ext-api.js';
import { abortable } from '../ui/dialogs.js';
import { writeDxf2004 } from '../dxf2004.js';
import { checkText, addLost } from '../dwg/selfcheck.js';
import { DWG_DXF_OPTS } from '../dwg/pipeline.js';
import { trDwgMsg, dwgMsg } from '../dwg/r2000.js';
import { loudObjs } from '../lossreport.js';
import { copyPaths, rewriteDxfPaths } from '../copypaths.js';
import { currentPath } from '../checkout.js';
import { projectLoss, projectLossText, saveVcadLater, VCAD_ADVICE } from '../ui/projectloss.js';
import { t, N_, numIn } from '../i18n.js';

// İşçiden gelen (N_ / dwgMsg ile işaretli) DWG iletileri ana iş parçacığında arayüz diline çevrilir
const trMsg = (s) => trDwgMsg(s, t);

const KEY = 'dwgout';
const DWG_NOTICE_BODY = t('DWG kaydı deneme aşamasındadır ve yalnız AutoCAD 2000 (R2000) biçiminde yazılır. Gerçek renkler en yakın AutoCAD rengine döner; gradyan taramalar, malzemeler, çoklu kılavuz (MLEADER) stilleri, adlandırılmış görünümler ve UCS\'ler korunmaz; bazı ölçüler parçalanmış bloğa dönüşebilir. Yazılan dosya yeniden okunup karşılaştırılır, ancak AutoCAD\'de açıldığı doğrulanmamıştır. Önemli çizimleri ayrıca DXF 2004 olarak saklayın.');
export const DWG_NOTICE = t('DENEYSEL: {text}', { text: DWG_NOTICE_BODY });

registerSysvar('DWGYAZICI', {
  type: 'int', init: 0, values: [0, 1, 2], scope: 'registry',
  desc: t('Deneysel DWG kayıt modülü: 0 otomatik (LibreDWG bileşeni varsa o, yoksa yerleşik R2000 modülü), 1 yalnız yerleşik modül, 2 yalnız LibreDWG bileşeni'),
});

let worker = null; let seq = 0; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../dwgwriter.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => { const p = pending.get(ev.data?.id); if (!p) return; pending.delete(ev.data.id); if (ev.data.ok === false) p.reject(new Error(trMsg(ev.data.error))); else p.resolve(ev.data); };
  worker.onerror = (ev) => { for (const p of pending.values()) p.reject(new Error(ev.message || t('Yazma işlemi beklenmedik biçimde durdu. Yeniden deneyin ya da DXF 2004 olarak kaydedin.'))); pending.clear(); worker = null; };
  return worker;
}
function call(msg) { return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); getWorker().postMessage({ ...msg, id }); }); }
const backendOf = () => ['auto', 'js', 'wasm'][getSysvar('DWGYAZICI', 0) | 0] || 'auto';
const baseName = (H) => String(H?.app?.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');

/** Uyarı kutusu (her seferinde gösterilir) */
function noticeBox(h) {
  return h('div', { style: 'border:1px solid #c98a00;background:rgba(201,138,0,.12);padding:8px 10px;border-radius:6px;margin:6px 0 10px;font-size:13px;line-height:1.4' },
    h('b', {}, t('Deneysel özellik. ')), DWG_NOTICE_BODY);
}

function reportView(h, res) {
  const c = res.check;
  const tbl = h('table', { class: 'grid', style: 'width:100%;border-collapse:collapse;font-size:12px' },
    h('thead', {}, h('tr', {}, ...[t('Tür'), t('Kaynak'), t('Atlanan'), t('Beklenen'), t('Okunan'), t('Durum')].map((tl) => h('th', { style: 'text-align:left;border-bottom:1px solid #888;padding:2px 6px' }, tl)))),
    h('tbody', {}, ...c.rows.map((r) => h('tr', {}, ...[r.type, r.source, r.skipped, r.expected, r.actual].map((v) => h('td', { style: 'padding:2px 6px' }, String(v))),
      h('td', { style: `padding:2px 6px;color:${r.ok ? 'var(--ok)' : (r.soft ? 'var(--warn)' : 'var(--danger)')}` }, r.ok ? t('tamam') : (r.unsupported ? t('yazılmadı') : (r.soft ? t('fark (uyarı)') : t('FARK'))))))));
  const list = (title, items, color) => (items.length ? h('div', { style: `margin-top:6px;color:${color}` }, h('b', {}, title), h('ul', { style: 'margin:2px 0 0 18px;padding:0' }, ...items.map((x) => h('li', {}, trMsg(x))))) : null);
  return h('div', {},
    h('p', {}, h('b', { style: `color:${c.ok ? 'var(--ok)' : 'var(--danger)'}` }, c.ok ? t('Öz denetim geçti') : (c.fatal ? t('Öz denetim başarısız — dosya yeniden okunamadı') : t('Öz denetim farklar buldu'))),
      t(' — {version}, {kb} KB, kayıt modülü: {writer}, {ms} ms', { version: res.version, kb: numIn(t, res.bytes?.length / 1024 || 0, 1), writer: res.writer === 'libredwg-wasm' ? t('{writerVersion} WASM (çatal)', { writerVersion: res.writerVersion || 'LibreDWG' }) : t('yerleşik JS R2000'), ms: res.ms })),
    h('p', { class: 'muted' }, t('Katman {layers}/{layersExp} · Blok {blocks}/{blocksExp} · Korunan nesne kimliği (handle) {kept}/{handlesExp}', { layers: c.layers.actual, layersExp: c.layers.expected, blocks: c.blocks.actual, blocksExp: c.blocks.expected, kept: c.handles.kept, handlesExp: c.handles.expected })),
    h('div', { style: 'max-height:40vh;overflow:auto' }, tbl),
    list(t('Hatalar'), c.errors, 'var(--danger)'), list(t('Uyarılar'), [...c.warnings, ...(res.notes || [])], 'var(--warn)'), list(t('Dönüşüm notları'), res.report?.notes || [], 'inherit'));
}

const NOT_ENTITY = /^(ACAD_PROXY_OBJECT|TABLESTYLE)$/;
/** Yazım kaybı (src/lossreport.js) → rapor: nesneler hata (denetim "geçti" demez), nesne olmayan çizim verisi uyarı */
export function noteLoss(check, loss) {
  if (check.fatal) return check;
  const L = Object.entries(loss?.lost || {}), data = { ...Object.fromEntries(L.filter(([k]) => NOT_ENTITY.test(k))), ...loudObjs(loss?.objs) }, n = Object.entries(data);
  if (n.length) check.warnings.push(dwgMsg(N_('DWG\'ye yazılamayan çizim verisi: {list}'), { list: n.map(([k, q]) => `${k} ×${q}`).join(', ') }));
  return addLost(check, Object.fromEntries(L.filter(([k]) => !NOT_ENTITY.test(k))));
}

/** Uygulama verisi karışan nesneler (check.xdata: tutamaçlar) → rapora hata: denetim "geçti" demez */
export function noteXdata(check) {
  const m = check.xdata || [];
  if (check.fatal || !m.length) return check;
  check.errors.push(dwgMsg(N_('{n} nesnenin uygulama verisi (XDATA) birbirine karıştı ya da yazılmadı; bu veriyi yazan program onu bulamayabilir: {list}'), { n: m.length, list: m.slice(0, 8).join(', ') }));
  check.ok = false;
  return check;
}

/** Kopya yazar; sürerken sekme değişmez (Ü5.9: ad ve içerik aynı çizimin) */
export const runDwgOut = () => registry.saveBlocked?.() ? Promise.resolve() : holdTabs(dwgOut(), { hard: true });
async function dwgOut() {
  const H = getHost(); if (!H) return;
  const { h } = H;
  const doc = H.modelDoc || H.doc; // pafta sekmesinde H.doc yalnız paftanın çizimidir
  if (![doc?.order, ...(doc?.layouts || []).map((L) => L._doc?.order ?? L.entities)].some((x) => x?.length)) { H.toast(t('Kaydedilecek çizim yok'), true); return; }
  const openDlg = abortable(H.openDlg); // yerini başka pencereye bırakan soru sekmeleri kilitlemesin
  const lostData = projectLoss(doc);
  const go = await openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('DWG olarak kaydet (deneysel, R2000)')), noticeBox(h),
      h('p', { class: 'muted' }, t('Çizim önce DXF 2004 olarak üretilir, ardından R2000 DWG\'ye çevrilip doğrulanır. Sonuç raporunu gördükten sonra kaydetmeye karar verebilirsiniz.')),
      ...(lostData.length ? [h('p', { 'data-loss': 'proje' }, h('b', {}, projectLossText(lostData)), ' ', VCAD_ADVICE())] : []),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        lostData.length ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('vcad'); close(); } }, t('{fmt} olarak kaydet', { fmt: '.vcad' })) : null,
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, t('Dönüştür ve denetle'))));
  });
  if (go === 'vcad') { saveVcadLater(H); return; }
  if (!go) return;
  let res, dxf;
  const lost = {};
  try {
    H.toast(t('DWG (R2000) yazılıyor ve denetleniyor…'));
    dxf = writeDxf2004(doc, { ...DWG_DXF_OPTS, lost });
    const loss = registry.lastLoss?.() || {}; // DXF ara metnine hiç yazılamayanlar: işçinin öz denetimi göremez
    res = (await call({ dxf, lost, backend: backendOf() })).res;
    noteXdata(noteLoss(res.check, loss));
  } catch (err) { console.error(err); H.toast(t('DWG yazılamadı: {msg}', { msg: err.message }), true); return; }
  const st = extData(KEY, {});
  st.last = { date: new Date().toISOString(), writer: res.writer, writerVersion: res.writerVersion || '', version: res.version, ok: res.check.ok, bytes: res.bytes.length, errors: res.check.errors.slice(0, 5), warnings: res.check.warnings.slice(0, 5) };
  const save = await openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('DWG öz denetim raporu')), noticeBox(h), reportView(h, res),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { try { navigator.clipboard?.writeText(checkText(res)); H.toast(t('Rapor kopyalandı (Ctrl+V ile yapıştırın)')); } catch { /* yok say */ } } }, t('Raporu kopyala')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Vazgeç')),
        res.check.fatal ? null : h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, res.check.ok ? t('DWG olarak kaydet') : t('Farklara rağmen kaydet'))));
  });
  if (!save) return;
  let bytes = res.bytes;
  /** Kopya başka klasördeyse göreli referans / resim yolları oraya göre yeniden yazılır (açık çizimin yolları değişmez) → false: yazılamadı, söylendi */
  const relocated = async (path) => {
    const D = typeof window !== 'undefined' ? window.desktop : null, maps = D?.saveFile ? copyPaths(doc, path, currentPath(H.app)) : null;
    if (!maps?.size) return true;
    try {
      const r = (await call({ dxf: rewriteDxfPaths(dxf, maps), lost, backend: backendOf() })).res;
      if (r.check.fatal) throw new Error(trMsg(r.check.errors[0]));
      await D.saveFile({ path, data: r.bytes, backup: false });
      bytes = r.bytes;
      return true;
    } catch (err) { console.error(err); H.toast(t('DWG kaydedildi ama göreli dosya yolları yeni klasöre göre güncellenemedi ({msg}); dış referans ve resimler bu kopyada bulunamayabilir.', { msg: err?.message || err }), true); return false; }
  };
  const p = await H.saveBlob(`${baseName(H)}_r2000.dwg`, new Blob([res.bytes], { type: 'application/acad' }), 'application/acad', [{ name: t('DWG (deneysel, AutoCAD R2000)'), extensions: ['dwg'] }]);
  if (!p) return;
  const moved = await relocated(p);
  registry.fileTabs?.keepCopy?.(p, H.app.fileOps?.saver?.readDisk?.(p, bytes)?.sum);
  if (!moved) return;
  H.toast(res.check.ok ? t('DWG (deneysel R2000) kaydedildi') : t('DWG (deneysel R2000) kaydedildi — öz denetim farkları var, raporu inceleyin'), !res.check.ok);
}

registerCommand(['DWGOUT', 'DWGKAYDET', 'DWGYAZ', 'SAVEASDWG'], 'dwgout');
registerAction('dwgout', () => { runDwgOut(); });
registerExportItem({ label: t('DWG (deneysel) olarak kaydet — R2000…'), kbd: 'DWGOUT', run: () => { runDwgOut(); } });
