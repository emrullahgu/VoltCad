// DXF kayıpsızlığı (passthrough) + DXF'te kimlik (tutamaç) kalıcılığı — kayıt ve arayüz.
// Mantık: src/dxfpass.js (bilinmeyen veri), src/dxfident.js (tutamaç planı, içerik özeti).
// Komutlar: DXFPASS / KAYIPSIZ (çizim özeti + seçili nesnelerin tutamaç/UID/özet bilgisi; geçişi aç/kapa).
// Sistem değişkeni: DXFPASS (1: bilinmeyen veri DXF 2004 kaydına yazılır, 0: yazılmaz — .vcad etkilenmez).
import {
  registerCommand, registerAction, registerMenuItem, registerDxfWriter, registerDxfFinalizer, registerLoadHook, registerNativeHook,
  registerSysvar, getHost, registry,
} from '../ext-api.js';
import { applyPassthrough, writePassEntity, passFinalize, passOptions, passSummary, tagsToXdataValues, lastWriteStats, passUnmodified } from '../dxfpass.js';
import { resetHandleSeed, contentHash, normHandle } from '../dxfident.js';
import { parseXdataValues } from '../dxfcompat.js';

const PREF = 'voltcad.dxfpass';
try { if (globalThis.localStorage?.getItem(PREF) === '0') passOptions.enabled = false; } catch { /* depolama yok */ }

registerSysvar('DXFPASS', {
  init: passOptions.enabled ? 1 : 0, type: 'int',
  desc: 'DXF 2004 kaydında bilinmeyen veriyi koru (1) / atla (0): başka uygulamaların XDATA\'sı, uzantı sözlükleri, ACIS/proxy varlıklar',
  normalize: (v) => { const n = Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error('DXFPASS 0 ya da 1 olmalı'); return n; },
  onChange: (v) => { passOptions.enabled = !!v; try { globalThis.localStorage?.setItem(PREF, v ? '1' : '0'); } catch { /* yok say */ } },
});

// Yazım: XDATA sarmalayıcısından (dxfcompat) sonra kaydolur → onun içinde çalışır; VOLTCAD XDATA yabancı XDATA'nın ardına eklenir
registerDxfWriter(writePassEntity);
registerDxfFinalizer(passFinalize);

// Ham varlığın (libredwg-web'in okumadığı) VOLTCAD XDATA'sı: kalıcı UID ve VoltCAD alanları
function applyVoltcad(doc) {
  return (e, tags) => {
    const d = parseXdataValues(tagsToXdataValues(tags));
    for (const f of registry.xdataFields || []) if (d.has(f.key)) { try { f.set(e, d.get(f.key), doc); } catch { /* yok say */ } }
    for (const k of ['_circuit', '_circuitLabel', '_autoScale', '_state']) if (typeof d.get(k) === 'string') e[k] = d.get(k);
  };
}

let lastLoad = null;
registerLoadHook((db, doc) => {
  resetHandleSeed(doc);
  const r = applyPassthrough(db, doc, { voltcad: applyVoltcad(doc) });
  lastLoad = { name: doc.name, ...r };
  const H = getHost();
  if (H?.app?.message && (r.raw || r.xdict || r.xdata)) {
    const parts = [r.xdata && `${r.xdata} nesnede başka uygulama XDATA'sı (${r.apps.slice(0, 4).join(', ')}${r.apps.length > 4 ? '…' : ''})`,
      r.xdict && `${r.xdict} uzantı sözlüğü`, r.raw && `${r.raw} ham varlık (${Object.entries(r.types).map(([t, n]) => `${t}×${n}`).join(', ')})`].filter(Boolean);
    setTimeout(() => H.app.message(`DXF kayıpsızlığı — korunacak: ${parts.join('; ')}${r.noData ? ` · ${r.noData} varlığın verisi okunamadı (yazılmaz)` : ''}`), 0);
  }
});
// .vcad yüklemesi: tutamaç tohumu yeniden hesaplanır (veri .vcad'de nesnenin _pass alanında zaten saklı)
registerNativeHook({ key: 'dxfpass', save: () => undefined, load: (doc) => resetHandleSeed(doc) });

function showPass(ed) {
  const H = getHost(), { h } = H;
  const model = H.modelDoc || ed.doc, doc = ed.doc;
  const s = passSummary(model);
  const row = (a, b) => h('tr', {}, h('td', {}, a), h('td', { style: 'text-align:right' }, String(b)));
  const ids = [...(ed.sel || [])].filter((id) => doc.items.has(id)).slice(0, 300);
  const sel = ids.map((id) => {
    const e = doc.items.get(id).e, p = e._pass;
    const what = p ? [p.xd?.length && 'XDATA', p.objs && `uzantı sözlüğü (${Object.keys(p.objs).length} nesne)`, (p.raw || p.sat) && (p.noData ? 'ham (verisi yok)' : 'ham varlık')].filter(Boolean).join(', ') : '';
    return h('tr', {},
      h('td', {}, e.type),
      h('td', { style: 'font-family:monospace;user-select:all' }, normHandle(e.handle) || '— (kayıtta verilir)'),
      h('td', { style: 'font-family:monospace;user-select:all' }, e.uid || '—'),
      h('td', { style: 'font-family:monospace;user-select:all' }, contentHash(e)),
      h('td', {}, what || h('span', { class: 'muted' }, '—'), p ? h('div', { class: 'muted' }, passUnmodified(e) ? 'değişmedi' : 'değişti') : null));
  });
  const w = lastWriteStats;
  H.openDlg((f, resolve, close) => {
    const chk = h('input', { type: 'checkbox' }); chk.checked = passOptions.enabled;
    chk.addEventListener('change', () => {
      passOptions.enabled = chk.checked;
      const sv = registry.sysvars?.DXFPASS; if (sv) sv.value = chk.checked ? 1 : 0;
      try { globalThis.localStorage?.setItem(PREF, chk.checked ? '1' : '0'); } catch { /* yok say */ }
    });
    f.append(h('h2', {}, 'DXF kayıpsızlığı ve kimlik'),
      h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, h('th', {}, 'Çizimde korunan veri'), h('th', {}, 'Adet'))), h('tbody', {},
        row('Geçiş verili nesne', s.entities),
        row('Başka uygulama XDATA\'lı nesne', s.xdata),
        row('Uzantı sözlüklü nesne (değişmediyse yazılır)', s.xdict),
        row('Sözlük ağacındaki nesne (DICTIONARY/XRECORD…)', s.objects),
        row(`Ham varlık${Object.keys(s.types).length ? ` (${Object.entries(s.types).map(([t, n]) => `${t}×${n}`).join(', ')})` : ''}`, s.raw),
        row('Verisi okunamayan ham varlık (yazılmaz)', s.noData),
        row('Yüklemeden sonra değişen nesne', s.modified))),
      Object.keys(s.apps).length ? h('p', {}, 'Uygulamalar (APPID): ', Object.entries(s.apps).map(([a, n]) => `${a} (${n})`).join(', ')) : null,
      w ? h('p', { class: 'muted' }, `Son DXF 2004 kaydı: ${w.entities} nesne, ${w.raw} ham, ${w.wrapped} blokla taşınan, ${w.xdata} XDATA, ${w.xdict} sözlük (${w.objects} nesne), ${w.skipped} atlanan`
        + (w.handles ? ` · tutamaç: ${w.handles.kept} korundu, ${w.handles.fresh} yeni` : '')) : null,
      lastLoad ? h('p', { class: 'muted' }, `Yükleme (${lastLoad.name}): ${lastLoad.created} ham varlık eklendi${lastLoad.sat ? `, ${lastLoad.sat} DWG 3DSOLID SAT okundu` : ''}`) : null,
      ids.length ? h('div', { style: 'overflow:auto;max-height:40vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...['Nesne', 'Tutamaç (5)', 'UID', 'İçerik özeti', 'Geçiş verisi'].map((t) => h('th', {}, t)))), h('tbody', {}, ...sel)))
        : h('p', { class: 'muted' }, 'Nesne seçilmedi — seçili nesnelerin tutamaç / UID / içerik özeti burada listelenir.'),
      h('label', {}, chk, ' DXF 2004 kaydında bilinmeyen veriyi koru (DXFPASS=1)'),
      h('p', { class: 'muted' }, 'Özgün tutamaçlar (handle) kayıtta korunur; kopyalanan nesne yeni tutamaç ve yeni UID alır. Başka uygulamaların XDATA\'sı nesne değişse de korunur; uzantı sözlüğü yalnız nesne değişmediyse yazılır. Taşınan ACIS/proxy varlık anonim blok + INSERT olarak yazılır.'),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, 'Kapat')));
  });
}

registerCommand(['DXFPASS', 'KAYIPSIZ', 'DXFKORU'], 'dxfpass');
registerAction('dxfpass', (ed) => showPass(ed));
registerMenuItem({ label: 'DXF kayıpsızlığı ve tutamaçlar', kbd: 'DXFPASS', run: () => { const H = getHost(); showPass(H.editor); } });
