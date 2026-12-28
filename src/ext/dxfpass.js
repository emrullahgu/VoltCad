// DXF kayıpsızlığı (passthrough) + DXF'te kimlik (tutamaç) kalıcılığı — kayıt ve arayüz.
// Mantık: src/dxfpass.js (bilinmeyen veri), src/dxfident.js (tutamaç planı, içerik özeti).
// Komutlar: DXFPASS / KAYIPSIZ (çizim özeti + seçili nesnelerin tutamaç/UID/özet bilgisi; geçişi aç/kapa).
// Sistem değişkeni: DXFPASS (1: bilinmeyen veri DXF 2004 kaydına yazılır, 0: yazılmaz — .vcad etkilenmez).
import {
  registerCommand, registerAction, registerMenuItem, registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerNativeHook,
  registerSysvar, getSysvar, getHost, registry, registerDocState,
} from '../ext-api.js';
import { applyPassthrough, writePassEntity, passFinalize, passOptions, passSummary, tagsToXdataValues, lastWriteStats, passUnmodified, resolvePtr } from '../dxfpass.js';
import { writeNativeRec, nativeFinalize } from '../dxf/nativerec.js';
import { resetHandleSeed, contentHash, normHandle } from '../dxfident.js';
import { pickHeader } from '../dxf/headerkeep.js';
import { parseXdataValues } from '../dxfcompat.js';
import { t, tn } from '../i18n.js';

passOptions.mleader = () => getSysvar('MLEADERDXF', 1) === 1;
const PREF = 'voltcad.dxfpass';
try { if (globalThis.localStorage?.getItem(PREF) === '0') passOptions.enabled = false; } catch { /* depolama yok */ }

registerSysvar('DXFPASS', {
  init: passOptions.enabled ? 1 : 0, type: 'int',
  desc: t('DXF 2004 kaydında bilinmeyen veriyi koru (1) / atla (0): başka uygulamaların XDATA\'sı, uzantı sözlükleri, ACIS/proxy varlıklar'),
  normalize: (v) => { const n = Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error(t('DXFPASS 0 ya da 1 olmalı')); return n; },
  onChange: (v) => { passOptions.enabled = !!v; try { globalThis.localStorage?.setItem(PREF, v ? '1' : '0'); } catch { /* yok say */ } },
});

// Yazım: XDATA sarmalayıcısından (dxfcompat) sonra kaydolur → onun içinde çalışır; VOLTCAD XDATA yabancı XDATA'nın ardına eklenir
registerDxfWriter(writePassEntity);
// Ü2.10b: dosyadan gelen ölçü / LEADER / MLINE kendi türüyle (kaynak kaydından) yazılır; ölçek listesi ve MLINESTYLE sözlükleri
registerDxfWriter((e, owner, w) => writeNativeRec(e, owner, w, resolvePtr));
registerDxfFinalizer(nativeFinalize);
registerDxfFinalizer(passFinalize);

// Ham varlığın (libredwg-web'in okumadığı) VOLTCAD XDATA'sı: kalıcı UID ve VoltCAD alanları
function applyVoltcad(doc) {
  return (e, tags) => {
    const d = parseXdataValues(tagsToXdataValues(tags));
    for (const f of registry.xdataFields || []) if (d.has(f.key)) { try { f.set(e, d.get(f.key), doc); } catch { /* yok say */ } }
    for (const k of ['_circuit', '_circuitLabel', '_autoScale', '_state']) if (typeof d.get(k) === 'string') e[k] = d.get(k);
  };
}

// dosya uyumu: kaynağın başlık değişkenleri (tam yazımda ve .vcad'de korunur; src/dxf/headerkeep.js)
registerLoadHook((db, doc) => { if (db?.srcHeader) doc._srcHdr = db.srcHeader; else delete doc._srcHdr; });
registerNativeHook({ key: 'srcHdr', save: (doc) => doc._srcHdr || undefined, load: (doc, v) => { const h = v && typeof v === 'object' ? pickHeader(v) : null; if (h) doc._srcHdr = h; else delete doc._srcHdr; } });

let lastLoad = null;
registerDocState({ key: 'dxfpass', save: () => lastLoad, restore: (doc, st) => { lastLoad = st || null; } }); // Ü5.9
registerLoadHook((db, doc) => {
  resetHandleSeed(doc);
  const r = applyPassthrough(db, doc, { voltcad: applyVoltcad(doc) });
  lastLoad = { name: doc.name, ...r };
  const H = getHost();
  if (H?.app?.message && (r.raw || r.xdict || r.xdata)) {
    const parts = [r.xdata && tn('{n} nesnede başka uygulama XDATA\'sı ({apps})', r.xdata, { apps: r.apps.slice(0, 4).join(', ') + (r.apps.length > 4 ? '…' : '') }),
      r.xdict && tn('{n} uzantı sözlüğü', r.xdict), r.raw && tn('{n} ham varlık ({types})', r.raw, { types: Object.entries(r.types).map(([tl, n]) => `${tl}×${n}`).join(', ') })].filter(Boolean);
    const p = { parts: parts.join('; '), v: r.noData ? tn(' · {noData} varlığın verisi okunamadı (yazılmaz)', r.noData, { noData: r.noData }) : '' };
    setTimeout(() => H.app.message(/\.dwg$/i.test(doc.name) ? t('DWG\'den okunan ek veri — DXF kaydında korunur: {parts}{v}', p) : t('DXF kayıpsızlığı — korunacak: {parts}{v}', p)), 0);
  }
});
// .vcad yüklemesi: tutamaç tohumu yeniden hesaplanır (veri .vcad'de nesnenin _pass alanında zaten saklı)
// u2-1-ole: kaynağın kök sözlük girdileri (doc._passNod) .vcad'de de taşınır
registerNativeHook({ key: 'dxfpass', save: (doc) => (doc?._passNod?.keys ? doc._passNod : undefined), load: (doc, v) => { resetHandleSeed(doc); doc._passNod = v && typeof v === 'object' && v.keys && v.objs ? v : null; } });
// Ü2.10b: tablo tutamaçları, DIMSTYLE değişkenleri, MLINESTYLE, ölçek listesi (yerel kayıtların başvurduğu belge verisi)
registerNativeHook({ key: 'dxfnative', save: (doc) => doc?._nat || undefined, load: (doc, v) => { if (v && typeof v === 'object' && v.syms && Array.isArray(v.ml) && Array.isArray(v.scales)) doc._nat = v; else delete doc._nat; } });

function showPass(ed) {
  const H = getHost(), { h } = H;
  const model = H.modelDoc || ed.doc, doc = ed.doc;
  const s = passSummary(model);
  const row = (a, b) => h('tr', {}, h('td', {}, a), h('td', { style: 'text-align:right' }, String(b)));
  const ids = [...(ed.sel || [])].filter((id) => doc.items.has(id)).slice(0, 300);
  const sel = ids.map((id) => {
    const e = doc.items.get(id).e, p = e._pass;
    const what = p ? [p.xd?.length && 'XDATA', p.objs && tn('uzantı sözlüğü ({n} nesne)', Object.keys(p.objs).length), (p.raw || p.sat) && (p.noData ? t('ham (verisi yok)') : t('ham varlık'))].filter(Boolean).join(', ') : '';
    return h('tr', {},
      h('td', {}, e.type),
      h('td', { style: 'font-family:monospace;user-select:all' }, normHandle(e.handle) || t('— (kayıtta verilir)')),
      h('td', { style: 'font-family:monospace;user-select:all' }, e.uid || '—'),
      h('td', { style: 'font-family:monospace;user-select:all' }, contentHash(e)),
      h('td', {}, what || h('span', { class: 'muted' }, '—'), p ? h('div', { class: 'muted' }, passUnmodified(e) ? t('değişmedi') : t('değişti')) : null));
  });
  const w = lastWriteStats;
  H.openDlg((f, resolve, close) => {
    const chk = h('input', { type: 'checkbox' }); chk.checked = passOptions.enabled;
    chk.addEventListener('change', () => {
      passOptions.enabled = chk.checked;
      const sv = registry.sysvars?.DXFPASS; if (sv) sv.value = chk.checked ? 1 : 0;
      try { globalThis.localStorage?.setItem(PREF, chk.checked ? '1' : '0'); } catch { /* yok say */ }
    });
    f.append(h('h2', {}, t('DXF kayıpsızlığı ve kimlik')),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, t('Çizimde korunan veri')), h('th', {}, t('Adet')))), h('tbody', {},
        row(t('Geçiş verili nesne'), s.entities),
        row(t('Başka uygulama XDATA\'lı nesne'), s.xdata),
        row(t('Uzantı sözlüklü nesne (değişmediyse yazılır)'), s.xdict),
        row(t('Sözlük ağacındaki nesne (DICTIONARY/XRECORD…)'), s.objects),
        row(t('Ham varlık{v}', { v: Object.keys(s.types).length ? ` (${Object.entries(s.types).map(([tl, n]) => `${tl}×${n}`).join(', ')})` : '' }), s.raw),
        row(t('Verisi okunamayan ham varlık (yazılmaz)'), s.noData),
        row(t('Yüklemeden sonra değişen nesne'), s.modified))),
      Object.keys(s.apps).length ? h('p', {}, t('Uygulamalar (APPID): '), Object.entries(s.apps).map(([a, n]) => `${a} (${n})`).join(', ')) : '',
      w ? h('p', { class: 'muted' }, t('Son DXF 2004 kaydı: {entities} nesne, {raw} ham, {wrapped} blokla taşınan, {xdata} XDATA, {xdict} sözlük ({objects} nesne), {skipped} atlanan', { entities: w.entities, raw: w.raw, wrapped: w.wrapped, xdata: w.xdata, xdict: w.xdict, objects: w.objects, skipped: w.skipped })
        + (w.handles ? t(' · tanıtıcı: {kept} korundu, {fresh} yeni', { kept: w.handles.kept, fresh: w.handles.fresh }) : '')) : '',
      lastLoad ? h('p', { class: 'muted' }, tn('Yükleme ({name}): {created} ham varlık eklendi{v}', lastLoad.created, { name: lastLoad.name, created: lastLoad.created, v: lastLoad.sat ? t(', {sat} DWG 3DSOLID SAT okundu', { sat: lastLoad.sat }) : '' })) : '',
      ids.length ? h('div', { style: 'overflow:auto;max-height:40vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Nesne'), t('Tanıtıcı (5)'), 'UID', t('İçerik özeti'), t('Geçiş verisi')].map((tl) => h('th', {}, tl)))), h('tbody', {}, ...sel)))
        : h('p', { class: 'muted' }, t('Nesne seçilmedi — seçili nesnelerin tanıtıcı / UID / içerik özeti burada listelenir.')),
      h('label', {}, chk, t(' DXF 2004 kaydında bilinmeyen veriyi koru (DXFPASS=1)')),
      h('p', { class: 'muted' }, t('Özgün tanıtıcılar (handle) kayıtta korunur; kopyalanan nesne yeni tanıtıcı ve yeni UID alır. Başka uygulamaların XDATA\'sı nesne değişse de korunur; uzantı sözlüğü yalnız nesne değişmediyse yazılır. Taşınan ACIS/proxy varlık anonim blok + INSERT olarak yazılır.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

registerCommand(['DXFPASS', 'KAYIPSIZ', 'DXFKORU'], 'dxfpass');
registerAction('dxfpass', (ed) => showPass(ed));
registerMenuItem({ label: t('DXF kayıpsızlığı ve tanıtıcılar'), kbd: 'DXFPASS', run: () => { const H = getHost(); showPass(H.editor); } });
