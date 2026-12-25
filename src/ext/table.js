// Tablo komutları: TABLE, TABLEDIT, TABLESTYLE, TABLEEXPORT, TABLOCEVIR; Excel'den yapıştırma; CTABLESTYLE.
// Model src/table/, kancalar src/table/hooks.js, pencereler src/ui/tableeditor.js ve tablestyle.js. Belge: docs/features/tablo.md
import { registerCommand, registerTool, registerAction, registerInit, registerMenuItem, registerSysvar, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { isReviewActive } from './review.js';
import { toTable, applyTableStyles } from '../table/hooks.js';
import { isTable, newTable, nRows, nCols, parseGrid, toCsv, decimalSep, styleTable, tableStyleOf, recalc, MAX_ROWS, MAX_COLS, MAX_CELLS } from '../table/model.js';
import { tableInsert, tableMatrix, invert, cellAtPoint, fitCols, growRows, styleFor, tableWidth, tableHeight } from '../table/geom.js';
import { isTableInsert } from '../text/findreplace.js';
import { openTableEditor } from '../ui/tableeditor.js';
import { openTableStyles } from '../ui/tablestyle.js';

const up = (s) => String(s ?? '').trim().toUpperCase(), short = (v) => String(+(+v).toPrecision(6));
const textStyles = (doc) => { const L = [...(doc.textStyles?.values?.() || [])].map((s) => s.name).filter(Boolean); return L.length ? L : ['Standard']; };
const names = (doc) => Object.keys(styleTable(doc).tbl);
/** Tablo sayılan ekleme; canlı sayım tablosu (COUNTTABLE) kendiliğinden yenilendiği için düzenlenmez */
export const tableLike = (doc, e) => isTable(e) || (isTableInsert(doc, e) && !doc.blocks.get(e.name)?._countTable) || (e?.type === 'INSERT' && /^TABLO_\d+$/i.test(e.name || ''));
const csvDelim = (T) => (decimalSep(T) === ',' ? ';' : ',');

export function exportTable(H, T, name = 'tablo') {
  return H.saveBlob(`${name}.csv`, '\ufeff' + toCsv(T, csvDelim(T)), 'text/csv', [{ name: 'CSV (Excel)', extensions: ['csv'] }]);
}

/** Tabloyu düzenleyicide açar. true: değişti, false: değişmedi, null: tablo olarak tanınmadı */
export async function editTable(H, id, p = null) {
  const doc = H.editor.doc, it = doc.items.get(id);
  if (!it) return null;
  if (doc.isLocked?.(it)) { H.app.message?.(t('Nesne kilitli katmanda; düzenlenemez'), true); return false; }
  if (isReviewActive()) { H.app.message?.(t('İnceleme modu: tablo düzenlenemez (çıkmak için INCELE)'), true); return false; }
  if (it.e._tlost) { unknown(H, it.e); return false; }
  const e = toTable(doc, it.e), was = isTable(it.e), src = !!it.e._tsrc;
  if (!e) return null;
  let at = null;
  if (p) { const m = invert(tableMatrix(e)); if (m) at = cellAtPoint(e._tbl, m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]); }
  const T = await openTableEditor(H, doc, e._tbl, { at, textStyles: textStyles(doc), tableStyles: names(doc), fmt: short, onExport: (x) => exportTable(H, x) });
  if (!T) return false;
  if (doc.items.get(id) !== it) { H.app.message?.(t('Tablo bu sırada silinmiş; değişiklik uygulanamadı'), true); return false; }
  doc.modifyIds(t('Tablo düzenle'), [id], (x) => { x._table = true; x._tbl = T; if (!was) x.insertionPoint = { ...e.insertionPoint }; });
  H.editor.selectionChanged?.(); H.renderer?.request?.();
  if (src) H.app.message?.(t('Tablo değişti: DXF kaydında tablo nesnesi yerine çizimi aynı olan blok yazılır (VoltCAD tablo olarak açar)'));
  return true;
}

// ---------------------------------------------------------------- yerleştirme
/** Yazı yüksekliği h için tablo (stil × ölçek); sütunlar içeriğe göre genişler */
export function buildTable(doc, { style, rows, cols, h, colW, grid = null, rowLines = 1 }) {
  const S0 = tableStyleOf(doc, style), k = h > 0 ? h / S0.data.h : 1, base = { style: S0.name, k: Math.abs(k - 1) > 1e-9 ? k : 0 }, S = styleFor(doc, base);
  let T;
  if (grid) {
    // yapıştırılan veri: başlık satırı yok, ilk satır sütun başlığı (tek satırsa veri)
    T = newTable({ rows: grid.length, cols: Math.max(...grid.map((r) => r.length)), style: S0.name, st: S, grid, colW, rowLines, nt: 1, nh: grid.length > 1 ? 0 : 1 });
  } else T = newTable({ rows: rows + (S.nt ? 0 : 1) + (S.nh ? 0 : 1), cols, style: S0.name, st: S, colW, rowLines });
  if (base.k) T.k = base.k;
  recalc(T);
  if (grid) { const w0 = T.cols.slice(); fitCols(doc, T, S); T.cols = T.cols.map((w, c) => Math.max(w, colW ? w0[c] : 0)); }
  growRows(doc, T, S);
  return T;
}
const insertOf = (ed, T, p, props) => { const e = tableInsert(ed.doc, T, p, props || ed.newEntityProps()); if (ed.ucs?.a) e.rotation = ed.ucs.a; return e; };
function addTable(H, T, p, edit, props = null) {
  const ed = H.editor, [id] = ed.doc.addEntities(t('Tablo'), [insertOf(ed, structuredClone(T), p, props)]);
  ed.app.message?.(t('{r} satır × {c} sütun tablo eklendi', { r: nRows(T), c: nCols(T) }));
  if (edit && id != null) setTimeout(() => { ed.sel.clear(); ed.sel.add(id); ed.selectionChanged(); editTable(H, id); }, 0);
  return id;
}
let last = { cols: 4, rows: 4, lines: 1 };
/** Stilin varsayılan veri yazısı: stilin kendi yüksekliği; el değmemiş Standard'da (AutoCAD'in 4,5 mm / 0,18 inç'i) çizimin yazı yüksekliği */
export function styleTextHeight(doc, name, th) {
  const S = tableStyleOf(doc, name), z = styleTable({ units: (doc._model || doc).units }).tbl.Standard.data.h;
  return up(S.name) === 'STANDARD' && [z, 4.5, 0.18].some((v) => Math.abs(S.data.h - v) < 1e-9 * v) ? th : S.data.h;
}
/** props: ADDSELECTED kaynak tablonun genel özelliklerini verir */
function tableDialog(props = null) {
  const H = getHost(), { h, app, editor: ed } = H, doc = ed.doc, cur = styleTable(doc).cur, th0 = app.textHeight || ed.defaultTextHeight(), th = styleTextHeight(doc, cur, th0);
  return H.openDlg((f, resolve, close) => {
    const N = (v, a = {}) => h('input', { type: 'number', min: '1', step: '1', value: String(v), ...a });
    const style = h('select', {}, ...names(doc).map((n) => h('option', { value: n, ...(up(n) === up(cur) ? { selected: true } : {}) }, n)));
    const cols = N(last.cols), rows = N(last.rows), lines = N(last.lines), hh = N(short(th), { step: 'any', min: '0' }), cw = N(short(th * 12), { step: 'any', min: '0' });
    style.onchange = () => { const v = styleTextHeight(doc, style.value, th0); hh.value = short(v); cw.value = short(v * 12); };
    const data = h('textarea', { rows: 6, placeholder: t('İsteğe bağlı: Excel\'den kopyalanan hücreleri buraya yapıştırın. Boşsa satır × sütun boş tablo.') }), msg = h('div', { class: 'tbl-msg bad', role: 'alert' });
    const go = () => {
      const grid = data.value.trim() ? parseGrid(data.value) : null, r = grid ? grid.length : Math.round(+rows.value), c = grid ? Math.max(...grid.map((x) => x.length)) : Math.round(+cols.value);
      if (!(r >= 1) || !(c >= 1) || !(+hh.value > 0) || !(+cw.value > 0) || !(+lines.value >= 1)) { msg.textContent = t('Bütün değerler sıfırdan büyük olmalı'); return; }
      if (r + 2 > MAX_ROWS || c > MAX_COLS || (r + 2) * c > MAX_CELLS) { msg.textContent = t('Tablo çok büyük (en çok {r} satır, {c} sütun, {n} hücre)', { r: MAX_ROWS, c: MAX_COLS, n: MAX_CELLS }); return; }
      last = { cols: +cols.value || 4, rows: +rows.value || 4, lines: +lines.value };
      app.pendingTable = { T: buildTable(doc, { style: style.value, rows: r, cols: c, h: +hh.value, colW: +cw.value, grid, rowLines: Math.min(20, Math.round(+lines.value)) }), edit: !grid, props };
      resolve(true); close(); ed.run('tableplace');
    };
    f.append(h('h2', {}, t('Tablo ekle')), h('div', { class: 'row' }, h('label', {}, t('Tablo stili'), style), h('label', {}, t('Veri yazısı yüksekliği'), hh)),
      h('div', { class: 'row' }, h('label', {}, t('Sütun'), cols), h('label', {}, t('Sütun genişliği'), cw)), h('div', { class: 'row' }, h('label', {}, t('Veri satırı'), rows), h('label', {}, t('Satır yüksekliği (yazı satırı)'), lines)), data,
      h('p', { class: 'muted' }, t('Yapıştırılan verinin ilk satırı sütun başlığı olur. Hücreleri düzenlemek için tabloya çift tıklayın; stiller: TABLESTYLE.')), msg,
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: go }, t('Yerleştir'))));
  });
}
registerTool('tableplace', (ed) => {
  const P = ed.app.pendingTable;
  let prims = null;
  return {
    prompt: t('TABLO — Ekleme noktası (sol üst köşe):'),
    onPoint(p) { ed.finishTool(); if (P) { ed.app.pendingTable = undefined; addTable(getHost(), P.T, p, P.edit, P.props); } },
    preview(ctx, r, c) {
      if (!P || typeof Path2D === 'undefined') return;
      const a = ed.ucs?.a || 0, W = tableWidth(P.T), H = tableHeight(P.T) * (P.T.up ? -1 : 1), at = (x, y) => r.toScreen(c[0] + x * Math.cos(a) - y * Math.sin(a), c[1] + x * Math.sin(a) + y * Math.cos(a));
      if (!prims) { prims = []; let x = 0, y = 0; for (const w of [0, ...P.T.cols]) { x += w; prims.push([[x, 0], [x, -H]]); } for (const w of [0, ...P.T.rows]) { y += w * Math.sign(H); prims.push([[0, -y], [W, -y]]); } }
      ctx.beginPath(); for (const [u, v] of prims) { ctx.moveTo(...at(...u)); ctx.lineTo(...at(...v)); } ctx.stroke();
    },
  };
});

/** Sekmeyle ayrılmış pano metni → tablo (PASTECLIP, Ctrl+V). p verilmişse doğrudan yerleşir */
export function pasteTable(H, text, p = null) {
  const grid = parseGrid(text, '\t'), ed = H.editor;
  if (!grid.length) return false;
  if (grid.length > MAX_ROWS || grid[0].length > MAX_COLS || grid.length * grid[0].length > MAX_CELLS) { H.app.message?.(t('Tablo çok büyük (en çok {r} satır, {c} sütun, {n} hücre)', { r: MAX_ROWS, c: MAX_COLS, n: MAX_CELLS }), true); return false; }
  const T = buildTable(ed.doc, { style: styleTable(ed.doc).cur, h: styleTextHeight(ed.doc, styleTable(ed.doc).cur, H.app.textHeight || ed.defaultTextHeight()), grid });
  if (p) { addTable(H, T, p, false); return true; }
  H.app.pendingTable = { T, edit: false };
  ed.run('tableplace');
  return true;
}

// ---------------------------------------------------------------- nesne seçen araçlar
function pickTable(ed, name, prompt, run) {
  const H = getHost(), ok = (it) => tableLike(ed.doc, it.e);
  let busy = false;
  const go = async (id, p) => { if (busy) return; busy = true; try { await run(H, id, p); } finally { busy = false; } if (ed.tool === tool) ed.finishTool(); };
  const tool = { name, prompt, async onPoint(p) { const id = ed.hitTest(p[0], p[1], ed.tol(8), ok); if (id == null) { ed.app.message(t('Bu noktada tablo yok')); return; } await go(id, p); } };
  const pre = [...ed.sel].filter((id) => { const it = ed.doc.items.get(id); return it && ok(it); });
  if (ed.sel.size === 1 && pre.length === 1) setTimeout(() => { if (ed.tool === tool) go(pre[0], null); }, 0);
  return tool;
}
const unknown = (H, e) => H.app.message?.(e?._tlost ? t('Tablo düzenlenemez: bir hücresinin bloğu bulunamadı; düzenleme o hücrenin içeriğini silerdi') : t('Bu tablo hücrelere ayrılamadı (yalnız yatay ve düşey çizgili ızgaralar tanınır)'), true);
registerTool('tabledit', (ed) => pickTable(ed, 'tabledit', t('TABLEDIT — Bir tablo hücresi seçin:'), async (H, id, p) => { if (await editTable(H, id, p) === null) unknown(H); }));
registerTool('tableexport', (ed) => pickTable(ed, 'tableexport', t('TABLEEXPORT — Bir tablo seçin:'), async (H, id) => { const e = toTable(ed.doc, ed.doc.items.get(id).e); if (e) await exportTable(H, e._tbl); else unknown(H, ed.doc.items.get(id).e); }));
/** Seçili çizgi / yazı blokları (eski TABLO blokları, DWG tabloları) → düzenlenebilir tablo */
registerAction('tableconvert', (ed) => {
  const doc = ed.doc, left = [...ed.sel].map((id) => doc.items.get(id)).filter((it) => it && !isTable(it.e)), locked = left.filter((it) => doc.isLocked?.(it)).length, ids = [...ed.sel].filter((id) => { const it = doc.items.get(id); return it?.e.type === 'INSERT' && !isTable(it.e) && !doc.isLocked?.(it) && !doc.blocks.get(it.e.name)?._countTable && toTable(doc, it.e); });
  if (!ids.length && locked && locked === left.length) { ed.app.message(tn('{n} nesne kilitli katmanda, atlandı', locked), true); return; }
  if (!ids.length) { ed.app.message(t('Seçimde tabloya çevrilebilecek blok yok (yalnız yatay ve düşey çizgili ızgaralar tanınır)'), true); return; }
  doc.modifyIds(t('Tabloya çevir'), ids, (e) => { const x = toTable(doc, e); if (x) Object.assign(e, { _table: true, _tbl: x._tbl, insertionPoint: x.insertionPoint }); });
  const other = left.length - locked - ids.length;
  ed.app.message([tn('{n} blok tabloya çevrildi', ids.length), locked && tn('{n} nesne kilitli katmanda, atlandı', locked), other && tn('{n} nesne tabloya çevrilemedi', other)].filter(Boolean).join(' · '), !!(locked || other)); ed.selectionChanged();
}, { needsSel: true });

registerAction('tablestyle', async (ed) => {
  const H = getHost(), doc = ed.doc, main = doc._model || doc, s = styleTable(main), used = new Set();
  for (const d of [main, ...(main.layouts || []).map((L) => main.paperDoc(L))]) for (const it of d.items.values()) if (isTable(it.e)) used.add(up(it.e._tbl.style));
  for (const b of main.blocks.values()) for (const e of b.entities || []) if (isTable(e)) used.add(up(e._tbl.style)); // blok içindeki tablolar
  const r = await openTableStyles(H, s, { textStyles: textStyles(main), used, fmt: short });
  if (r && applyTableStyles(doc, { cur: r.cur, tbl: r.tbl }, t('Tablo stilleri'), r.ren)) { H.renderer?.request?.(); ed.selectionChanged?.(); }
});

registerSysvar('CTABLESTYLE', {
  type: 'string', init: 'Standard', scope: 'drawing', desc: t('Geçerli tablo stili'),
  get: () => { const d = getHost()?.modelDoc; return d ? styleTable(d).cur : 'Standard'; },
  set: (v) => { const d = getHost()?.modelDoc; if (d) { styleTable(d).cur = v; d.dirty = true; } },
  normalize: (v) => { const d = getHost()?.modelDoc, n = d ? names(d).find((x) => up(x) === up(v)) : 'Standard'; if (!n) throw new Error(t('Tablo stili yok: {name}', { name: v })); return n; },
});

registerCommand(['TABLEDIT', 'TABLODUZENLE'], 'tabledit');
registerCommand(['TABLESTYLE', 'TABLOSTILI'], 'tablestyle');
registerCommand(['TABLEEXPORT', 'TABLOAKTAR'], 'tableexport');
registerCommand(['TABLOCEVIR'], 'tableconvert');
registerMenuItem({ label: t('Tablo düzenle (TABLEDIT)'), kbd: 'TABLEDIT', run: () => getHost().editor.run('tabledit') });
registerMenuItem({ label: t('Tablo stilleri (TABLESTYLE)…'), kbd: 'TABLESTYLE', run: () => getHost().editor.run('tablestyle') });
registerMenuItem({ label: t('Tabloyu CSV olarak aktar (TABLEEXPORT)…'), kbd: 'TABLEEXPORT', run: () => getHost().editor.run('tableexport') });
registerMenuItem({ label: t('Bloğu tabloya çevir (TABLOCEVIR)'), kbd: 'TABLOCEVIR', run: () => getHost().editor.run('tableconvert') });

let CSS = '';
try { CSS = Object.values(import.meta.glob('../ui/table-dlg.css', { query: '?inline', import: 'default', eager: true }))[0] || ''; } catch { CSS = ''; }
registerInit((H) => {
  if (!H.app) return;
  if (CSS && typeof document !== 'undefined' && document.head) document.head.append(H.h('style', {}, CSS));
  H.app.tableDialog = tableDialog;
  H.app.editTable = (id, p) => editTable(H, id, p);
  H.app.isTableLike = (doc, e) => tableLike(doc, e);
  H.app.pasteTable = (text, p) => pasteTable(H, text, p);
});
