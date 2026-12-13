// Deneysel DWG (R2000) kaydetme — "Dışa aktar ▾" menüsünde "DWG (deneysel)" + DWGOUT / DWGKAYDET komutları.
// Akış: DXF 2004 (writeDxf2004, değişmeden) → işçi (src/dwgwriter.worker.js) → DWG + öz denetim raporu → kullanıcı onayıyla kayıt.
// "Deneysel" uyarısı her seferinde gösterilir; varsayılan kayıt biçimi DXF 2004 kalır (Ctrl+S davranışı değişmez).
// Saf mantık: src/dwg/*.js (tests/dwgwrite*.test.js). Ayrıntı: docs/features/dwgwrite.md
import { registerCommand, registerAction, registerExportItem, registerSysvar, getSysvar, extData, getHost } from '../ext-api.js';
import { writeDxf2004 } from '../dxf2004.js';
import { checkText } from '../dwg/selfcheck.js';
import { trDwgMsg } from '../dwg/r2000.js';
import { t } from '../i18n.js';

// İşçiden gelen (N_ / dwgMsg ile işaretli) DWG iletileri ana iş parçacığında arayüz diline çevrilir
const trMsg = (s) => trDwgMsg(s, t);

const KEY = 'dwgout';
export const DWG_NOTICE = 'DENEYSEL: DWG yazma desteği deneme aşamasındadır. Yalnız AutoCAD R2000 (AC1015) biçimi yazılır; '
  + 'gerçek renkler en yakın ACI rengiyle yazılır (yedek JS yazıcıda ölçüler patlatılmış blok olur); gradyan tarama, MATERIAL/MLEADERSTYLE gibi yeni nesneler ve '
  + 'VIEW/UCS kayıtları korunmaz. Her kayıttan sonra dosya aynı LibreDWG motoruyla yeniden okunup karşılaştırılır. '
  + 'AutoCAD/ODA ile açılabilirlik doğrulanmamıştır. Varsayılan ve önerilen değişim biçimi DXF 2004\'tür; önemli çizimleri ayrıca DXF 2004 olarak saklayın.';

registerSysvar('DWGYAZICI', {
  type: 'int', init: 0, values: [0, 1, 2], scope: 'registry',
  desc: 'Deneysel DWG yazıcısı: 0 otomatik (çatal LibreDWG WASM varsa o, yoksa yerleşik JS R2000), 1 yalnız yerleşik JS, 2 yalnız çatal WASM',
});

let worker = null; let seq = 0; const pending = new Map();
function getWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('../dwgwriter.worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => { const p = pending.get(ev.data?.id); if (!p) return; pending.delete(ev.data.id); if (ev.data.ok === false) p.reject(new Error(trMsg(ev.data.error))); else p.resolve(ev.data); };
  worker.onerror = (ev) => { for (const p of pending.values()) p.reject(new Error(ev.message || 'DWG işçisi hatası')); pending.clear(); worker = null; };
  return worker;
}
function call(msg) { return new Promise((resolve, reject) => { const id = ++seq; pending.set(id, { resolve, reject }); getWorker().postMessage({ ...msg, id }); }); }
const backendOf = () => ['auto', 'js', 'wasm'][getSysvar('DWGYAZICI', 0) | 0] || 'auto';
const baseName = (H) => String(H?.app?.fileName || 'cizim').replace(/\.(dwg|dxf|vcad)$/i, '');

/** Uyarı kutusu (her seferinde gösterilir) */
function noticeBox(h) {
  return h('div', { style: 'border:1px solid #c98a00;background:rgba(201,138,0,.12);padding:8px 10px;border-radius:6px;margin:6px 0 10px;font-size:13px;line-height:1.4' },
    h('b', {}, 'Deneysel özellik. '), DWG_NOTICE.replace(/^DENEYSEL: /, ''));
}

function reportView(h, res) {
  const c = res.check;
  const tbl = h('table', { class: 'grid', style: 'width:100%;border-collapse:collapse;font-size:12px' },
    h('thead', {}, h('tr', {}, ...['Tür', 'Kaynak', 'Atlanan', 'Beklenen', 'Okunan', 'Durum'].map((t) => h('th', { style: 'text-align:left;border-bottom:1px solid #888;padding:2px 6px' }, t)))),
    h('tbody', {}, ...c.rows.map((r) => h('tr', {}, ...[r.type, r.source, r.skipped, r.expected, r.actual].map((v) => h('td', { style: 'padding:2px 6px' }, String(v))),
      h('td', { style: `padding:2px 6px;color:${r.ok ? '#2a8a2a' : (r.soft ? '#a06800' : '#c03030')}` }, r.ok ? 'tamam' : (r.unsupported ? 'yazılmadı' : (r.soft ? 'fark (uyarı)' : 'FARK')))))));
  const list = (title, items, color) => (items.length ? h('div', { style: `margin-top:6px;color:${color}` }, h('b', {}, title), h('ul', { style: 'margin:2px 0 0 18px;padding:0' }, ...items.map((x) => h('li', {}, trMsg(x))))) : null);
  return h('div', {},
    h('p', {}, h('b', { style: `color:${c.ok ? '#2a8a2a' : '#c03030'}` }, c.ok ? 'Öz denetim geçti' : (c.fatal ? 'Öz denetim başarısız — dosya yeniden okunamadı' : 'Öz denetim farklar buldu')),
      ` — ${res.version}, ${(res.bytes?.length / 1024 || 0).toFixed(1)} KB, yazıcı: ${res.writer === 'libredwg-wasm' ? `${res.writerVersion || 'LibreDWG'} WASM (çatal)` : 'yerleşik JS R2000'}, ${res.ms} ms`),
    h('p', { class: 'muted' }, `Katman ${c.layers.actual}/${c.layers.expected} · Blok ${c.blocks.actual}/${c.blocks.expected} · Tutamaç korunan ${c.handles.kept}/${c.handles.expected}`),
    h('div', { style: 'max-height:40vh;overflow:auto' }, tbl),
    list('Hatalar', c.errors, '#c03030'), list('Uyarılar', [...c.warnings, ...(res.notes || [])], '#a06800'), list('Dönüşüm notları', res.report?.notes || [], 'inherit'));
}

export async function runDwgOut() {
  const H = getHost(); if (!H) return;
  const { h } = H;
  if (!H.doc?.items?.size) { H.toast('Kaydedilecek çizim yok', true); return; }
  const go = await H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'DWG olarak kaydet (deneysel, R2000)'), noticeBox(h),
      h('p', { class: 'muted' }, 'Çizim önce DXF 2004 olarak üretilir, ardından R2000 DWG\'ye çevrilip doğrulanır. Sonuç raporunu gördükten sonra kaydetmeye karar verebilirsiniz.'),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'Vazgeç'),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(true); close(); } }, 'Dönüştür ve denetle')));
  });
  if (!go) return;
  let res;
  try {
    H.toast('DWG (R2000) yazılıyor ve denetleniyor…');
    const dxf = writeDxf2004(H.doc);
    res = (await call({ dxf, backend: backendOf() })).res;
  } catch (err) { console.error(err); H.toast('DWG yazılamadı: ' + err.message, true); return; }
  const st = extData(KEY, {});
  st.last = { date: new Date().toISOString(), writer: res.writer, writerVersion: res.writerVersion || '', version: res.version, ok: res.check.ok, bytes: res.bytes.length, errors: res.check.errors.slice(0, 5), warnings: res.check.warnings.slice(0, 5) };
  const save = await H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, 'DWG öz denetim raporu'), noticeBox(h), reportView(h, res),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { try { navigator.clipboard?.writeText(checkText(res)); H.toast('Rapor panoya kopyalandı'); } catch { /* yok say */ } } }, 'Raporu kopyala'),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, 'Vazgeç'),
        res.check.fatal ? null : h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, res.check.ok ? 'DWG olarak kaydet' : 'Farklara rağmen kaydet')));
  });
  if (!save) return;
  const p = await H.saveBlob(`${baseName(H)}_r2000.dwg`, new Blob([res.bytes], { type: 'application/acad' }), 'application/acad', [{ name: 'DWG (deneysel, AutoCAD R2000)', extensions: ['dwg'] }]);
  if (p) H.toast(`DWG (deneysel R2000) kaydedildi${res.check.ok ? '' : ' — öz denetim farkları var, raporu inceleyin'}`, !res.check.ok);
}

registerCommand(['DWGOUT', 'DWGKAYDET', 'DWGYAZ', 'SAVEASDWG'], 'dwgout');
registerAction('dwgout', () => { runDwgOut(); });
registerExportItem({ label: 'DWG (deneysel) olarak kaydet — R2000…', kbd: 'DWGOUT', run: () => { runDwgOut(); } });
