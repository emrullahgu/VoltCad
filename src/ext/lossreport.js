// Ü2.1 kayıp raporu — arayüz. Mantık: src/lossreport.js.
//  - Açılışta (PROXYNOTICE = 1, AutoCAD varsayılanı): VoltCAD'in tam çizemediği nesnelerin özeti (OLE/Excel yer tutucu,
//    proxy, ACIS, dış resim…) ve kayıtta korunup korunmayacakları.
//  - DXF kaydında: kaybolan / dönüştürülen nesne varsa tek satırlık uyarı (ayrıntı: DOSYARAPORU).
// Komut: DOSYARAPORU / FILEREPORT / KAYIPOZETI.
import { registerCommand, registerAction, registerMenuItem, registerLoadHook, registerDxfFinalizer, registerSysvar, getHost, getSysvar, registry, registerDocState } from '../ext-api.js';
import { openReport, saveReport, openHasIssues, saveHasIssues, totalOf, loudObjs } from '../lossreport.js';
import { passOptions, dwgTarget } from '../dxfpass.js';
import { patchUnchanged, patchActive, lastPatchReport } from '../dxf/patchwriter.js'; // u2-3-dxf-yama
import { patchMessage } from './dxfpatch.js';
import { t, tn } from '../i18n.js';

registerSysvar('PROXYNOTICE', {
  init: 1, type: 'int', scope: 'registry',
  desc: t('Açılışta görüntülenemeyen nesneler (proxy, OLE, ACIS…) için bilgi göster: 1 göster (AutoCAD varsayılanı), 0 gösterme'),
  normalize: (v) => { const n = Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error(t('PROXYNOTICE 0 ya da 1 olmalı')); return n; },
});

const HOW = () => ({ placeholder: t('yer tutucu'), hidden: t('gösterilemiyor'), frame: t('yalnız çerçeve'), grid: t('hücrelerden çizildi') });
const list = (o, max = 5) => { const e = Object.entries(o || {}); return e.slice(0, max).map(([k, n]) => `${k}×${n}`).join(', ') + (e.length > max ? '…' : ''); };

let lastOpen = null, lastSave = null, saveTimer = 0;
registerDocState({ key: 'lossreport', save: () => ({ lastOpen, lastSave }), restore: (doc, st) => { lastOpen = st?.lastOpen || null; lastSave = st?.lastSave || null; } }); // Ü5.9

function openLine(r) {
  const how = HOW();
  const parts = Object.entries(r.items).slice(0, 5).map(([type, o]) => `${type}×${totalOf(o)} (${Object.keys(o).map((k) => how[k] || k).join(', ')})`);
  return tn('{n} nesne tam görüntülenemiyor: {list}. Ayrıntı ve kayıtta korunma durumu: DOSYARAPORU', r.total, { n: r.total, list: parts.join('; ') + (Object.keys(r.items).length > 5 ? '…' : '') });
}

registerLoadHook((db, doc) => {
  // tüm yükleme kancaları (ör. ACAD_TABLE → blok dönüşümü) bittikten sonra
  setTimeout(() => {
    try {
      lastOpen = { name: doc.name, ...openReport(doc) };
      lastSave = null;
      const H = getHost();
      if (H?.app?.message && openHasIssues(lastOpen) && getSysvar('PROXYNOTICE', 1) === 1) H.app.message(openLine(lastOpen));
    } catch (err) { console.warn('Açılış raporu', err); }
  }, 0);
});

registerDxfFinalizer((w) => {
  try {
    const r = saveReport(w.doc, { pass: passOptions.enabled, mleaderNative: getSysvar('MLEADERDXF', 1) === 1, keep: patchUnchanged(w.doc, w.opts, w.stubbed), proxyBlock: !!w.opts?.proxyBlock, dwg: dwgTarget(w.opts), patch: patchActive(w.doc, w.opts), acds: patchActive(w.doc, w.opts) ? w.doc._acdsSab : null });
    lastSave = r;
    const H = getHost();
    if (registry.quietLoss || !H?.app?.message || !saveHasIssues(r)) return; // Ü2.5: kayıt akışı kaybı kendi iletisinde gösterir
    clearTimeout(saveTimer); // aynı kayıtta birden çok yazım (ör. DWG, yeniden yazım): tek ileti
    saveTimer = setTimeout(() => {
      const bits = [];
      if (totalOf(r.lost)) bits.push(t('kaybolan: {list}', { list: list(r.lost) }));
      if (totalOf(r.converted)) bits.push(t('dönüştürülen: {list}', { list: list(r.converted) }));
      if (totalOf(loudObjs(r.objs))) bits.push(t('yazılamayan çizim verisi: {list}', { list: list(loudObjs(r.objs)) }));
      if (r.xdict) bits.push(tn('{n} uzantı sözlüğü atıldı (nesne değişti)', r.xdict, { n: r.xdict }));
      if (r.xdata) bits.push(tn('{n} nesnenin XDATA\'sı yazılmadı (DXFPASS = 0)', r.xdata, { n: r.xdata }));
      if (r.dyn) bits.push(tn('{n} dinamik bloğun parametreleri yazılamadı (blok statik kalır)', r.dyn, { n: r.dyn })); // u2-10a
      if (r.tblLost) bits.push(tn('{n} katman, blok ya da pafta eklenti verisi yazılamadı', r.tblLost, { n: r.tblLost }));
      if (r.anno) bits.push(t('ek açıklama verisi taşınamayan ölçü / MLEADER: {n} (yalnız .vcad saklar)', { n: r.anno }));
      H.app.message(t('DXF kayıp raporu — {parts}. Ayrıntı: DOSYARAPORU', { parts: bits.join('; ') }));
    }, 0);
  } catch (err) { console.warn('Kayıt raporu', err); }
});

function showReport() {
  const H = getHost(), { h } = H;
  const doc = H.modelDoc || H.doc;
  const o = openReport(doc), s = lastSave || saveReport(doc, { pass: passOptions.enabled, mleaderNative: getSysvar('MLEADERDXF', 1) === 1, keep: patchUnchanged(doc), patch: patchActive(doc), acds: patchActive(doc) ? doc._acdsSab : null });
  const pr = lastPatchReport;
  const how = HOW();
  const row = (...c) => h('tr', {}, ...c.map((x, i) => h('td', i ? { style: 'text-align:right' } : {}, String(x))));
  const types = new Set([...Object.keys(s.kept), ...Object.keys(s.converted), ...Object.keys(s.lost)]);
  H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Dosya uyumluluk raporu')),
      h('h3', {}, t('Görüntüleme')),
      o.total ? h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, h('th', {}, t('Nesne türü')), h('th', {}, t('Durum')), h('th', {}, t('Adet')))),
        h('tbody', {}, ...Object.entries(o.items).flatMap(([type, x]) => Object.entries(x).map(([k, n]) => row(type, how[k] || k, n)))))
        : h('p', { class: 'muted' }, t('Tüm nesneler görüntülenebiliyor.')),
      h('h3', {}, t('DXF kaydı')),
      types.size ? h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Nesne türü'), t('Korunur'), t('Dönüştürülür'), t('Kaybolur')].map((x) => h('th', {}, x)))),
        h('tbody', {}, ...[...types].sort().map((k) => row(k, s.kept[k] || 0, s.converted[k] || 0, s.lost[k] || 0))))
        : h('p', { class: 'muted' }, t('Özel nesne yok: tüm nesneler aynı türle yazılır.')),
      pr?.mode === 'patch' ? h('p', {}, t('Kaynak yaması (son kayıt): {kept} nesne kaynaktan aynen, {changed} değişen, {added} yeni, {deleted} silinen; {foreign} tanınmayan kayıt aynen korundu.', { kept: pr.kept, changed: pr.changed, added: pr.added, deleted: pr.deleted, foreign: pr.foreign })) : '',
      patchMessage(pr) ? h('p', {}, patchMessage(pr)) : '',
      s.nod ? h('p', {}, tn('{n} kök sözlük girdisi (başka uygulama verisi, DATALINK, alt kayıt tanımları) korunur.', s.nod, { n: s.nod })) : '',
      totalOf(s.objs) ? h('p', {}, t('Çizim tam yeniden yazılırsa kaybolan çizim verisi: {list}', { list: list(s.objs, 40) })) : '',
      s.xdict ? h('p', {}, tn('{n} nesnenin uzantı sözlüğü atılır (nesne değişti).', s.xdict, { n: s.xdict })) : '',
      s.xdata ? h('p', {}, tn('{n} nesnenin XDATA\'sı yazılmaz (DXFPASS = 0).', s.xdata, { n: s.xdata })) : '',
      s.dyn ? h('p', {}, tn('{n} dinamik bloğun parametreleri ve eylemleri yazılamaz: blok aynı görünür, ama AutoCAD\'de statik olur. Dinamik blokları korumak için çizimi AutoCAD\'de DXF olarak kaydedip VoltCad\'de o DXF ile çalışın.', s.dyn, { n: s.dyn })) : '',
      s.anno ? h('p', {}, t('ek açıklama verisi taşınamayan ölçü / MLEADER: {n} (yalnız .vcad saklar)', { n: s.anno })) : '',
      s.tblLost ? h('p', {}, tn('{n} katman, blok ya da pafta eklenti verisi DWG\'den okunamadığı için yazılamaz.', s.tblLost, { n: s.tblLost })) : '',
      h('p', { class: 'muted' }, t('OLE nesneleri (gömülü Excel/Word) içerikleri çizilemediği için çerçeve ve etiketle gösterilir; veri DXF kaydında aynen korunur. DWG (R2000) kaydında OLE, proxy ve ACIS nesneleri korunmayabilir — AutoCAD\'e DXF ile dönmek daha güvenlidir.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

registerCommand(['DOSYARAPORU', 'FILEREPORT', 'KAYIPOZETI'], 'filereport');
registerAction('filereport', () => showReport());
registerMenuItem({ label: t('Dosya uyumluluk raporu (OLE, proxy, kayıp)'), kbd: 'DOSYARAPORU', run: () => showReport() });

/** Ü2.5: son DXF yazımının kayıp raporu (src/savedrawing.js) */
registry.lastLoss = () => lastSave;

/** Testler için son raporlar */
export const lossState = () => ({ open: lastOpen, save: lastSave });
