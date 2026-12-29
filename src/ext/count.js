// Blok sayımı: COUNT / SAY komutu, "Sayım" paleti (sağ panel sekmesi) ve canlı sayım tablosu (COUNTTABLE / SAYTABLO).
// Saf mantık: src/count.js · Belge: docs/features/count.md
//   COUNT, SAY            bloğa tıkla: o bloğun tüm örnekleri vurgulanır + seçilir | L=Liste (palet) P=Pencere S=Sınır T=Tümü TB=Tablo
//                         (önceden seçim varsa doğrudan seçimi sayar ve paleti açar)
//   COUNTAREA, SAYALAN    dikdörtgen pencere kapsamı → palet
//   COUNTBOUNDARY, SAYSINIR  kapalı nesne (polyline, daire, tarama…) sınırı kapsamı → palet
//   COUNTTABLE, SAYTABLO  paletteki ayarlarla çizime canlı sayım tablosu (çizim değişince kendiliğinden güncellenir)
//   COUNTUPDATE, SAYGUNCELLE  tüm sayım tablolarını zorla yeniden kur · COUNTCLOSE, SAYKAPAT  vurguyu kaldır
import { registerCommand, registerTool, registerAction, registerMenuItem, registerTab, registerLoadHook, getHost, drawingName, onActiveDoc } from '../ext-api.js';
import { effectiveBlockName } from '../dxf/effname.js';
import { countBlocks, countCsv, createCountTable, refreshCountTables, restoreCountTables, scopeText, fmtCount, normalizeOptions } from '../count.js';
import { voltcadXdata } from '../dxfcompat.js';
import { newId } from '../editor.js';
import { t, numLocale, tc } from '../i18n.js';
import { blockText, stateText, countText } from '../symtext.js';
import { matchesShown } from '../i18n-data.js';
import { noteHeight } from '../schemsize.js';

const PREF_KEY = 'voltcad.count';
const FOLD = { İ: 'I', Ç: 'C', Ş: 'S', Ğ: 'G', Ü: 'U', Ö: 'O' };
const up = (s) => String(s).trim().toLocaleUpperCase('tr-TR').replace(/[İÇŞĞÜÖ]/g, (c) => FOLD[c]);
const nf = (v, d = 2) => (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d });

/** Palet durumu: kapsam + ayarlar (ayarlar tarayıcıda saklanır, kapsam oturumluk) */
export const S = {
  scope: 'all', ids: null, window: null, polygon: null,
  nested: true, states: true, byLayer: false, attrs: '', duplicates: true, exploded: true,
  filter: '', hl: null, marks: null, marksDoc: null, last: null, issuesOpen: true,
};
function loadPrefs() {
  try {
    const o = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || 'null');
    if (!o || typeof o !== 'object') return;
    for (const k of ['nested', 'states', 'byLayer', 'duplicates', 'exploded']) if (typeof o[k] === 'boolean') S[k] = o[k];
    if (typeof o.attrs === 'string') S.attrs = o.attrs.slice(0, 200);
  } catch { /* yok say */ }
}
function savePrefs() {
  try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify({ nested: S.nested, states: S.states, byLayer: S.byLayer, duplicates: S.duplicates, exploded: S.exploded, attrs: S.attrs })); } catch { /* yok say */ }
}
loadPrefs();

/** Paletteki ayarlar → count.js seçenekleri */
export function currentOptions(doc) {
  const ids = S.scope === 'ids' && S.ids ? S.ids.filter((id) => doc.items.has(id)) : null;
  return { scope: S.scope, ids, window: S.window, polygon: S.polygon, nested: S.nested, states: S.states, byLayer: S.byLayer, attrs: S.attrs, duplicates: S.duplicates, exploded: S.exploded };
}
function setScope(o) {
  S.scope = o.scope; S.ids = o.ids || null; S.window = o.window || null; S.polygon = o.polygon || null;
  S.hl = null; S.marks = null;
}

// ---------------- kayıtlar ----------------
registerCommand(['COUNT', 'SAY', 'BLOKSAYIM'], 'count');
registerCommand(['COUNTAREA', 'SAYALAN'], 'countarea');
registerCommand(['COUNTBOUNDARY', 'SAYSINIR'], 'countboundary');
registerCommand(['COUNTTABLE', 'SAYTABLO'], 'counttable');
registerCommand(['COUNTUPDATE', 'SAYGUNCELLE'], 'countupdate');
registerCommand(['COUNTCLOSE', 'SAYKAPAT'], 'countclose');
registerCommand(['COUNTLIST', 'SAYLISTE'], 'countlist');

registerAction('count', (ed) => {
  if (ed.sel.size) {
    setScope({ scope: 'ids', ids: [...ed.sel] });
    showPalette();
    const r = runCount(ed.doc);
    ed.app.message?.(t('SAY: seçimde {n} blok ({rows} satır)', { n: fmtCount(r.total), rows: r.rows.length }));
    return;
  }
  ed.run('countpick');
});
registerAction('countlist', () => showPalette());
registerAction('countclose', (ed) => { clearMarks(); ed.app.message?.(t('Sayım vurgusu kaldırıldı')); });
registerAction('countupdate', (ed) => {
  const H = getHost();
  const n = refreshCountTables(H?.modelDoc || ed.doc, { force: true });
  H?.renderer?.request();
  ed.app.message?.(n.length ? t('{n} sayım tablosu güncellendi', { n: n.length }) : t('Çizimde sayım tablosu yok'));
});
registerAction('counttable', (ed) => { placeTable(ed); });
registerTool('countpick', (ed) => countPickTool(ed));
registerTool('countarea', (ed) => countAreaTool(ed));
registerTool('countboundary', (ed) => countBoundaryTool(ed));
registerMenuItem({ label: t('Blok sayımı — COUNT / SAY'), kbd: 'SAY', run: () => getHost().editor.run('count') });
registerMenuItem({ label: t('Canlı sayım tablosu ekle — COUNTTABLE'), kbd: 'SAYTABLO', run: () => getHost().editor.run('counttable') });
registerTab({ key: 'count', label: t('Sayım'), render: (el) => renderPalette(el) });

// DXF ile açılan çizimde sayım tablosu ayarları blok içi başlık yazısının VOLTCAD XDATA'sından geri kurulur
registerLoadHook((db, doc) => {
  const n = restoreCountTables(doc, (e) => voltcadXdata(e));
  if (n) pendingLoadRefresh = true;
});
let pendingLoadRefresh = false;

// ---------------- sayım + vurgulama ----------------
function runCount(doc) {
  const r = countBlocks(doc, currentOptions(doc));
  S.last = { res: r, doc };
  return r;
}

function setMarks(doc, pts, kind = 'hl', ids = null) {
  S.marks = { pts, kind, ids };
  S.marksDoc = doc;
  getHost()?.renderer?.request();
}
function clearMarks() { S.marks = null; S.hl = null; getHost()?.renderer?.request(); if (panelEl) renderPalette(panelEl); }

function selectIds(ids) {
  const H = getHost(), ed = H.editor;
  ed.sel.clear();
  for (const id of ids) if (ed.doc.items.has(id)) ed.sel.add(id);
  ed.selectionChanged();
}

/** Noktalara yakınlaş (tek nokta: çevresinde makul bir pencere) */
function zoomPts(pts, size = null) {
  const H = getHost();
  if (!pts?.length) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const ext = H.doc.extents?.() || [x0, y0, x1, y1];
  const m = Math.max(size || 0, (x1 - x0) * 0.08, (y1 - y0) * 0.08, Math.max(ext[2] - ext[0], ext[3] - ext[1]) * 0.01, 1e-6);
  H.renderer.zoomBox([x0 - m, y0 - m, x1 + m, y1 + m], 0.05);
}

/** Kaplama: vurgulanan örnekler (turuncu kare), sorunlar (kırmızı), kapsam penceresi/sınırı (kesikli) */
function drawOverlay(ctx, r) {
  const H = getHost();
  if (!H || H.doc !== S.marksDoc) return;
  ctx.save();
  const vis = !!panelEl && !panelEl.classList.contains('hidden');
  if (vis && S.scope === 'window' && S.window) {
    const [a, b] = r.toScreen(S.window[0], S.window[3]), [c, d] = r.toScreen(S.window[2], S.window[1]);
    ctx.strokeStyle = 'rgba(0,200,255,.8)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1; ctx.strokeRect(a + 0.5, b + 0.5, c - a, d - b);
  } else if (vis && S.scope === 'polygon' && S.polygon) {
    ctx.strokeStyle = 'rgba(0,200,255,.8)'; ctx.setLineDash([6, 4]); ctx.lineWidth = 1; ctx.beginPath();
    S.polygon.forEach(([x, y], i) => { const [sx, sy] = r.toScreen(x, y); i ? ctx.lineTo(sx, sy) : ctx.moveTo(sx, sy); });
    ctx.closePath(); ctx.stroke();
  }
  ctx.setLineDash([]);
  const M = S.marks;
  if (M?.pts?.length) {
    ctx.strokeStyle = M.kind === 'issue' ? '#ff4d4f' : '#ffb020';
    ctx.lineWidth = 2;
    const W = r.W, Hh = r.H;
    let n = 0;
    for (const [x, y] of M.pts) {
      const [sx, sy] = r.toScreen(x, y);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > Hh + 20) continue;
      if (++n > 20000) break;
      ctx.strokeRect(sx - 8, sy - 8, 16, 16);
      if (M.kind === 'issue') { ctx.beginPath(); ctx.arc(sx, sy, 13, 0, Math.PI * 2); ctx.stroke(); }
    }
  }
  ctx.restore();
}

// ---------------- palet ----------------
let panelEl = null;
function showPalette() {
  const b = typeof document !== 'undefined' && document.querySelector('.tab[data-tab="x-count"]');
  if (b) b.click(); else if (panelEl) renderPalette(panelEl);
}

/** Çizimdeki öznitelik etiketleri (gruplama önerisi) */
function attrTags(doc) {
  const m = new Map();
  let n = 0;
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (e?.type !== 'INSERT' || !e.attribs?.length) continue;
    for (const a of e.attribs) { const tv = String(a.tag || '').toLocaleUpperCase('tr-TR'); if (tv) m.set(tv, (m.get(tv) || 0) + 1); }
    if (++n > 20000) break;
  }
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([tv]) => tv);
}

function renderPalette(el) {
  panelEl = el;
  const H = getHost();
  if (!H) return;
  const { h } = H, doc = H.doc, ed = H.editor;
  const r = runCount(doc);
  const o = r.options;
  S.marksDoc = doc;
  // vurgulu satır yeniden hesaplanan sonuçta güncellenir
  if (S.hl && S.marks?.kind === 'hl') {
    const row = r.rows.find((x) => x.key === S.hl);
    if (row) setMarks(doc, row.pts, 'hl'); else { S.hl = null; S.marks = null; }
  }
  const btn = (label, title, onclick, cls = 'btn small') => h('button', { class: cls, type: 'button', title, onclick }, label);
  const chk = (key, label, title) => h('label', { class: 'chk', title }, h('input', { type: 'checkbox', checked: !!S[key], onchange: (e) => { S[key] = e.target.checked; savePrefs(); renderPalette(el); } }), label);

  // kapsam
  const nSel = S.scope === 'ids' ? (S.ids || []).filter((id) => doc.items.has(id)).length : 0;
  const scopeLine = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;align-items:center' },
    h('span', { class: 'muted', style: 'flex:1 1 100%' }, t('Kapsam: {scope}{sel}', { scope: scopeText(o), sel: S.scope === 'ids' ? t(' ({n} nesne)', { n: nSel }) : '' })),
    btn(t('Tüm çizim'), t('Tüm çizimdeki bloklar'), () => { setScope({ scope: 'all' }); renderPalette(el); }, S.scope === 'all' ? 'btn small primary' : 'btn small'),
    btn(t('Pencere'), t('İki köşe ile dikdörtgen alan (COUNTAREA / SAYALAN)'), () => ed.run('countarea'), S.scope === 'window' ? 'btn small primary' : 'btn small'),
    btn(tc('çevre', 'Sınır'), t('Kapalı polyline / daire / tarama içi (COUNTBOUNDARY / SAYSINIR)'), () => ed.run('countboundary'), S.scope === 'polygon' ? 'btn small primary' : 'btn small'),
    btn(t('Seçim'), t('Seçili nesneler (iç içe bloklar dahil)'), () => {
      if (!ed.sel.size) { H.toast(t('Önce nesneleri seçin'), true); return; }
      setScope({ scope: 'ids', ids: [...ed.sel] }); renderPalette(el);
    }, S.scope === 'ids' ? 'btn small primary' : 'btn small'));

  // ayarlar
  const attrIn = h('input', { value: S.attrs, placeholder: t('ör. PANO,DEVRE'), title: t('Öznitelik etiketleri (virgülle). Boş: yalnız blok adına göre'), onchange: (e) => { S.attrs = e.target.value; savePrefs(); renderPalette(el); } });
  const tags = attrTags(doc);
  const tagBtns = tags.map((tv) => btn(tv, t('{tag} özniteliğine göre grupla / kaldır', { tag: tv }), () => {
    const cur = normalizeOptions({ attrs: S.attrs }).attrs;
    S.attrs = (cur.includes(tv) ? cur.filter((x) => x !== tv) : [...cur, tv]).join(',');
    savePrefs(); renderPalette(el);
  }, o.attrs.includes(tv) ? 'btn small primary' : 'btn small'));
  const settings = h('details', { open: false },
    h('summary', { class: 'muted', style: 'cursor:pointer' }, t('Ayarlar')),
    chk('nested', t('İç içe blokları say'), t('Blok tanımlarının içindeki blokları da sayar (dünya konumuyla kapsama uygulanır)')),
    chk('states', t('Dinamik blok durumları ayrı satır'), t('Görünürlük durumlu bloklarda her durum ayrı satırda')),
    chk('byLayer', t('Katmana göre ayır'), t('Aynı blok farklı katmanlarda ayrı satır')),
    chk('duplicates', t('Üst üste binen kopyaları işaretle'), t('Aynı konum, açı ve ölçekteki aynı blok')),
    chk('exploded', t('Parçalanmış sembolleri ara'), t('Blok geometrisinin INSERT olmadan (X ile parçalanmış) bulunduğu yerler')),
    h('div', { class: 'prop-grid', style: 'margin-top:6px' }, h('label', {}, t('Öznitelikle grupla')), attrIn),
    tagBtns.length ? h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:4px' }, ...tagBtns) : null);

  // tablo
  const filter = h('input', { placeholder: t('Süz…'), value: S.filter, oninput: (e) => { S.filter = e.target.value; fillRows(); } });
  const table = h('table', { class: 'count-table' });
  const head = h('tr', {}, h('th', {}, t('Blok / sembol')), ...o.attrs.map((tv) => h('th', {}, tv)), o.byLayer ? h('th', {}, t('Katman')) : null, h('th', { style: 'text-align:right' }, t('Adet')), h('th', { title: t('Olası hata') }, ''));
  const fillRows = () => {
    const q = S.filter.trim();
    const rows = r.rows.filter((x) => matchesShown(q, `${x.label} ${x.name} ${Object.values(x.attrs).join(' ')} ${x.layer}`, countText(x)));
    table.replaceChildren(head);
    for (const x of rows) {
      const warn = [x.dup ? t('{n} üst üste kopya', { n: x.dup }) : '', x.exploded ? t('{n} parçalanmış olabilir', { n: x.exploded }) : ''].filter(Boolean).join(', ');
      const tr = h('tr', {
        title: t('{name}{state}\nÜst düzey: {top} · iç içe: {nested}\nKatman: {layers}\nTıkla: vurgula + seç · Çift tıkla: yakınlaş', { name: x.name, state: x.state ? t(' · durum: {state}', { state: stateText(x.name, x.state) }) : '', top: fmtCount(x.top), nested: fmtCount(x.nested), layers: [...x.layers].join(', ') }),
        style: S.hl === x.key ? 'background:var(--bg3)' : null,
        onclick: () => { S.hl = x.key; setMarks(doc, x.pts, 'hl'); selectIds(x.ids); fillRows(); H.app.message?.(t('{label}: {n} adet{nested}', { label: countText(x), n: fmtCount(x.count), nested: x.nested ? t(' ({n} iç içe — seçimde üst bloklar)', { n: fmtCount(x.nested) }) : '' })); },
        ondblclick: () => zoomPts(x.pts),
      },
      h('td', {}, countText(x)),
      ...o.attrs.map((tv) => h('td', {}, x.attrs[tv] || '—')),
      o.byLayer ? h('td', {}, x.layer) : null,
      h('td', { class: 'n' }, fmtCount(x.count), x.nested && x.top ? h('small', { class: 'muted', title: t('iç içe') }, t(' ({n} iç)', { n: fmtCount(x.nested) })) : x.nested ? h('small', { class: 'muted' }, t(' (iç)')) : null),
      h('td', { title: warn, style: 'color:var(--danger)' }, warn ? '⚠' : ''));
      table.append(tr);
    }
    if (!rows.length) table.append(h('tr', {}, h('td', { colspan: String(3 + o.attrs.length + (o.byLayer ? 1 : 0)), class: 'muted' }, r.rows.length ? t('Filtreyle eşleşen satır yok') : t('Kapsamda blok yok'))));
    const sub = rows.reduce((s, x) => s + x.count, 0);
    filtNote.textContent = q ? t('süzülen: {n} ({rows} satır)', { n: fmtCount(sub), rows: rows.length }) : '';
    clearF.style.display = q ? '' : 'none';
  };
  const filtNote = h('span', { class: 'muted', style: 'white-space:nowrap' });
  const clearF = btn('×', t('Filtreyi temizle'), () => { S.filter = ''; filter.value = ''; fillRows(); });
  fillRows();

  const total = h('div', { class: 'row', style: 'justify-content:space-between;margin-top:6px' },
    h('b', {}, t('Toplam: {n}', { n: fmtCount(r.total) })), h('span', { class: 'muted' }, t('üst düzey {top} · iç içe {nested} · {rows} satır', { top: fmtCount(r.top), nested: fmtCount(r.nested), rows: r.rows.length })));
  const actions = h('div', { class: 'row', style: 'flex-wrap:wrap;gap:4px;margin-top:6px' },
    btn(t('Yakınlaş'), t('Vurgulanan satırın örneklerine yakınlaş'), () => { const x = r.rows.find((q) => q.key === S.hl); if (x) zoomPts(x.pts); else H.toast(t('Önce tablodan bir satır seçin'), true); }),
    btn(t('Tablo ekle'), t('Bu ayarlarla çizime canlı sayım tablosu (COUNTTABLE)'), () => ed.run('counttable')),
    btn('CSV', t('Sayımı CSV (Excel) olarak kaydet'), () => {
      const base = String(drawingName() || 'cizim').replace(/\.[^.]+$/, '');
      H.saveBlob(`${base}_sayim.csv`, countCsv(r), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
    }),
    btn(t('Vurguyu kaldır'), 'COUNTCLOSE / SAYKAPAT', () => clearMarks()));

  el.replaceChildren(h('div', { class: 'section-title' }, t('Blok sayımı (COUNT / SAY)')), scopeLine, settings, h('div', { class: 'row', style: 'margin-top:6px;align-items:center;gap:4px' }, filter, clearF, filtNote), table, total, actions, renderIssues(h, r, doc, el));
}

function renderIssues(h, r, doc, el) {
  const I = r.issues;
  const nDup = I.duplicates.reduce((s, g) => s + g.extra, 0);
  if (!I.duplicates.length && !I.exploded.length && !I.missing.length && !I.explodedTruncated) return h('p', { class: 'note' }, t('Olası hata bulunmadı (üst üste kopya, parçalanmış sembol, tanımsız blok).'));
  const H = getHost();
  const list = h('div', { class: 'find-results' });
  const item = (text, sub, onclick, extra = null) => list.append(h('div', { class: 'row', style: 'gap:4px;align-items:center' },
    h('button', { style: 'flex:1;min-width:0', title: t('Göster ve seç'), onclick }, text, h('small', {}, sub)), extra));
  const at = (pt) => `(${nf(pt[0])}; ${nf(pt[1])})`;
  for (const g of I.duplicates.slice(0, 200)) {
    item(`⚠ ${countText(g)} × ${fmtCount(g.n)}`, t('üst üste {at}', { at: at(g.pt) }), () => { setMarks(doc, [g.pt], 'issue'); selectIds(g.ids); zoomPts([g.pt]); },
      g.ids.length > 1 ? h('button', { class: 'btn small', type: 'button', title: t('İlki dışındaki kopyaları seç (Del ile silebilirsiniz)'), onclick: () => { setMarks(doc, [g.pt], 'issue'); selectIds(g.ids.slice(1)); } }, t('Fazlayı seç')) : null);
  }
  for (const g of I.exploded.slice(0, 200)) {
    item(`⚠ ${countText(g)}`, t('parçalanmış olabilir {at} · {n} nesne', { at: at(g.pt), n: g.ids.length }), () => { setMarks(doc, [g.pt], 'issue'); selectIds(g.ids); zoomPts([g.pt]); },
      h('button', { class: 'btn small', type: 'button', title: t('Bu nesneleri silip yerine aynı konum/açı/ölçekte blok ekler (geri alınabilir)'), onclick: () => { reblock(doc, g); } }, t('Bloğa çevir')));
  }
  for (const m of I.missing) item(`⚠ ${blockText(m.name)} × ${fmtCount(m.count)}`, t('blok tanımı yok'), () => { selectIds(m.ids); });
  return h('details', { open: S.issuesOpen, ontoggle: (e) => { S.issuesOpen = e.target.open; } },
    h('summary', { class: 'section-title', style: 'cursor:pointer' }, t('Olası hatalar — {list}', { list: [nDup && t('{n} kopya', { n: nDup }), I.exploded.length && t('{n} parçalanmış', { n: I.exploded.length }), I.missing.length && t('{n} tanımsız', { n: I.missing.length })].filter(Boolean).join(', ') || '—' })),
    list,
    I.explodedTruncated ? h('p', { class: 'note' }, t('Parçalanmış sembol araması süre sınırına ulaştı; kapsamı daraltın (pencere/sınır).')) : null,
    h('p', { class: 'note' }, t('Parçalanmış sembol: çizimde aynı ölçekte eklenmiş bir bloğun geometrisi INSERT olmadan (parçalanmış) bulunduğunda işaretlenir.')));
}

/** Patlatılmış sembolü bloğa çevirir: nesneler silinir, aynı dönüşümle INSERT eklenir (tek geri al adımı) */
function reblock(doc, g) {
  const H = getHost();
  const ents = g.ids.map((id) => doc.items.get(id)?.e).filter(Boolean);
  if (ents.length !== g.ids.length) { H.toast(t('Nesneler değişmiş — sayımı yenileyin'), true); return; }
  const cnt = new Map();
  for (const e of ents) cnt.set(e.layer || '0', (cnt.get(e.layer || '0') || 0) + 1);
  const layer = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const r12 = (v) => +(+v).toPrecision(12); // kayan nokta artığı (−1000.0000000000001) temizlenir
  const ins = { type: 'INSERT', layer, colorIndex: 256, name: g.name, insertionPoint: { x: r12(g.pt[0]), y: r12(g.pt[1]), z: 0 }, xScale: g.sc, yScale: g.mir ? -g.sc : g.sc, zScale: g.sc, rotation: r12(g.rot), columnCount: 1, rowCount: 1 };
  if (g.state) ins._state = g.state;
  const nid = newId();
  doc.commit(t('Bloğa çevir: {name}', { name: blockText(g.name) }), [...g.ids.map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })), { id: nid, before: null, after: ins }]);
  selectIds([nid]);
  H.toast(t('{name}: {n} nesne bloğa çevrildi', { name: blockText(g.name), n: g.ids.length }));
}

// ---------------- araçlar ----------------
function countPickTool(ed) {
  const picked = [];
  const tv = {
    picking: true,
    prompt: t('SAY (COUNT) — Sayılacak bloğa tıklayın veya [Liste(L)/Pencere(P)/Sınır(S)/Tümü(T)/Tablo(TB)] <Liste>:'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it?.e?.type === 'INSERT' && !ed.doc.blocks.get(it.e.name)?._countTable);
      if (id == null) { ed.app.message?.(t('Blok (INSERT) bulunamadı — bir bloğa tıklayın'), true); return; }
      const bn = effectiveBlockName(ed.doc, ed.doc.items.get(id).e.name); // Ü2.10a: dinamik blok örneği
      const opts = { ...currentOptions(ed.doc), names: [bn], duplicates: false, exploded: false };
      const r = countBlocks(ed.doc, opts);
      const pts = r.rows.flatMap((x) => x.pts), ids = [...new Set(r.rows.flatMap((x) => x.ids))];
      picked.push(bn);
      S.filter = blockText(bn);
      setMarks(ed.doc, pts, 'hl');
      ed.sel.clear(); for (const x of ids) ed.sel.add(x); ed.selectionChanged();
      ed.app.message?.(t('{name}: {n} adet ({scope}{nested}) — başka bloğa tıklayın, Enter: liste', { name: blockText(bn), n: fmtCount(r.total), scope: scopeText(r.options), nested: r.nested ? t(', {n} iç içe', { n: fmtCount(r.nested) }) : '' }));
    },
    onValue(s) {
      const v = up(s);
      if (/^(L|LISTE|LIST)$/.test(v)) { tv.finish(); return true; }
      if (/^(P|PENCERE|A|AREA|ALAN)$/.test(v)) { setTimeout(() => ed.run('countarea'), 0); return true; }
      if (/^(S|SINIR|B|BOUNDARY)$/.test(v)) { setTimeout(() => ed.run('countboundary'), 0); return true; }
      if (/^(T|TUMU|TUM|W|WHOLE|ALL)$/.test(v)) { setScope({ scope: 'all' }); ed.app.message?.(t('SAY: kapsam tüm çizim')); return true; }
      if (/^(TB|TABLO|TABLE)$/.test(v)) { setTimeout(() => ed.run('counttable'), 0); return true; }
      return false;
    },
    finish() {
      ed.finishTool();
      if (!picked.length) S.filter = '';
      showPalette();
    },
  };
  return tv;
}

function countAreaTool(ed) {
  let a = null;
  const tv = {
    prompt: t('SAYALAN (COUNTAREA) — Sayım penceresinin ilk köşesi:'),
    onPoint(p) {
      if (!a) { a = p; ed.setPrompt(t('SAYALAN (COUNTAREA) — Karşı köşe:')); return; }
      if (Math.abs(p[0] - a[0]) < 1e-12 || Math.abs(p[1] - a[1]) < 1e-12) { ed.app.message?.(t('Pencere alanı sıfır — farklı bir köşe seçin'), true); return; }
      setScope({ scope: 'window', window: [a[0], a[1], p[0], p[1]] });
      S.marksDoc = ed.doc;
      ed.finishTool();
      showPalette();
      const r = S.last?.res;
      if (r) ed.app.message?.(t('SAY: pencerede {n} blok', { n: fmtCount(r.total) }));
    },
    preview(ctx, r, c) {
      if (!a || !c) return;
      const [x0, y0] = r.toScreen(a[0], a[1]), [x1, y1] = r.toScreen(c[0], c[1]);
      ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#00c8ff'; ctx.strokeRect(Math.min(x0, x1) + 0.5, Math.min(y0, y1) + 0.5, Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.restore();
    },
  };
  return tv;
}

/** Kapalı nesnenin sınır halkası (çizim ilkellerinden: yay/daire/eğri zaten noktalara açılmıştır) */
export function closedRingOf(it) {
  if (!it?.prims) return null;
  for (const p of it.prims) {
    let ring = null;
    if (p.t === 'pl' && p.pts.length >= 6) {
      const n = p.pts.length;
      const closed = p.closed || (Math.abs(p.pts[0] - p.pts[n - 2]) < 1e-9 && Math.abs(p.pts[1] - p.pts[n - 1]) < 1e-9);
      if (closed) ring = p.pts;
    } else if (p.t === 'fill' && p.rings?.[0]?.length >= 6) ring = p.rings[0];
    if (ring) { const out = []; for (let i = 0; i + 1 < ring.length; i += 2) out.push([ring[i], ring[i + 1]]); return out; }
  }
  return null;
}

function countBoundaryTool(ed) {
  const tv = {
    picking: true,
    prompt: t('SAYSINIR (COUNTBOUNDARY) — Kapalı sınır nesnesini seçin (polyline, daire, elips, tarama…):'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it?.e?.type !== 'INSERT' && !!closedRingOf(it));
      const ring = id != null && closedRingOf(ed.doc.items.get(id));
      if (!ring) { ed.app.message?.(t('Kapalı nesne bulunamadı'), true); return; }
      setScope({ scope: 'polygon', polygon: ring });
      S.marksDoc = ed.doc;
      ed.finishTool();
      showPalette();
      const r = S.last?.res;
      if (r) ed.app.message?.(t('SAY: sınır içinde {n} blok', { n: fmtCount(r.total) }));
    },
  };
  return tv;
}

async function placeTable(ed) {
  const H = getHost();
  const model = H?.modelDoc || ed.doc;
  if (S.scope === 'ids') H?.toast?.(t('Seçim kapsamı tabloda kalıcı tutulamaz — tablo tüm çizimi sayar (pencere/sınır kapsamı kalıcıdır)'));
  let p;
  try { p = await ed.ask('point', t('SAYTABLO (COUNTTABLE) — Tablonun sol üst köşesi:')); } catch { return; }
  if (!p) return;
  const hgt = noteHeight(ed);
  const opts = { ...currentOptions(model), scope: S.scope === 'ids' ? 'all' : S.scope };
  const { name, insert } = createCountTable(model, opts, [p[0], p[1]], { h: hgt, props: ed.newEntityProps?.() || {} });
  ed.doc.addEntities(t('Sayım tablosu'), [insert]);
  const blk = model.blocks.get(name);
  ed.app.message?.(t('Sayım tablosu eklendi ({name}, {n} nesne) — çizim değiştikçe güncellenir', { name, n: blk.entities.length }));
}

// ---------------- canlı güncelleme (tarayıcıda) ----------------
let timer = 0;
function schedule() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const H = getHost();
    if (!H) return;
    let changed = [];
    try { changed = refreshCountTables(H.modelDoc); } catch (err) { console.warn('Sayım tablosu güncellenemedi', err); }
    if (changed.length) H.renderer.request();
    if (panelEl && !panelEl.classList.contains('hidden') && panelEl.isConnected) { try { renderPalette(panelEl); } catch (err) { console.warn('Sayım paleti', err); } }
  }, 250);
}

let tries = 0;
function init() {
  const H = getHost();
  if (!H || !H.renderer || !H.modelDoc) { if (++tries < 400) setTimeout(init, 25); return; }
  const prev = H.renderer.overlay;
  H.renderer.overlay = (ctx, r) => { prev?.(ctx, r); try { drawOverlay(ctx, r); } catch { /* yok say */ } };
  onActiveDoc((k) => {
    if (k === 'load') { S.marks = null; S.hl = null; S.ids = null; if (S.scope === 'ids') S.scope = 'all'; pendingLoadRefresh = false; }
    if (k === 'change' || k === 'load') schedule();
  }, H);
  if (pendingLoadRefresh) schedule();
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') setTimeout(init, 0);
