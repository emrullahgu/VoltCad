// Özellik komutları komut satırından: COLOR (CECOLOR), CHPROP, CHANGE, SETBYLAYER, SELECT. Yazma: src/props/model.js applyField
import { registerCommand, registerTool, registerSysvar, getHost } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects } from '../commands/util.js';
import { savePrevious } from '../selectobj.js';
import { applyField } from '../props/model.js';
import { defsFor, editorCtx } from '../props/registry.js';
import { colorValue, colorText, transValue, parseTrans, lwIndex, LW_OPTIONS, BYLAYER, BYBLOCK } from '../props/common.js';
import { LW_TABLE } from '../geometry.js';
import { t, tn } from '../i18n.js';

const NAMES = { RED: 1, KIRMIZI: 1, YELLOW: 2, SARI: 2, GREEN: 3, YESIL: 3, YEŞIL: 3, CYAN: 4, CAMGOBEGI: 4, CAMGÖBEĞI: 4, BLUE: 5, MAVI: 5, MAGENTA: 6, EFLATUN: 6, WHITE: 7, BEYAZ: 7, BYLAYER: 256, KATMANDAN: 256, BYBLOCK: 0, BLOKTAN: 0 };
/** Yazılan renk → 0–256 | '#rrggbb' | null. "R,G,B" ve "RGB:r,g,b" gerçek renktir */
export function readColor(s) {
  const u = String(s ?? '').trim().toLocaleUpperCase('tr').replace(/İ/g, 'I');
  if (u in NAMES) return NAMES[u];
  if (/^\d+$/.test(u)) { const n = +u; return n <= 256 ? n : null; }
  if (/^#[0-9A-F]{6}$/.test(u)) return u.toLowerCase();
  const m = /^(?:RGB:?)?\s*(\d{1,3})\s*[,;]\s*(\d{1,3})\s*[,;]\s*(\d{1,3})$/.exec(u);
  return m && m.slice(1).every((x) => +x < 256) ? '#' + m.slice(1).map((x) => (+x).toString(16).padStart(2, '0')).join('') : null;
}
/** Çizgi kalınlığı (mm) → en yakın standart DWG indeksi */
export function readLw(s) {
  const u = String(s ?? '').trim().toLocaleUpperCase('tr').replace(/İ/g, 'I');
  if (['BYLAYER', 'KATMANDAN'].includes(u)) return 29;
  if (['BYBLOCK', 'BLOKTAN'].includes(u)) return 30;
  if (['DEFAULT', 'VARSAYILAN'].includes(u)) return 31;
  const n = u ? Number(u.replace(',', '.')) * 100 : NaN;
  if (!(n >= 0 && n <= 211)) return null;
  return LW_TABLE.reduce((b, v, i) => (Math.abs(v - n) < Math.abs(LW_TABLE[b] - n) ? i : b), 0);
}

registerSysvar('CECOLOR', {
  type: 'string', scope: 'session', default: 'BYLAYER', desc: t('Yeni nesnelerin rengi (ByLayer, ByBlock, 1–255 ya da R,G,B)'),
  normalize: (v) => { const c = readColor(v); if (c == null) throw new Error(t('Geçersiz renk: {v}', { v })); return typeof c === 'string' ? 'RGB:' + [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).join(',') : c === 256 ? 'BYLAYER' : c === 0 ? 'BYBLOCK' : String(c); },
  get: (c) => { const ed = c?.editor || getHost()?.editor, v = ed?.currentColor ?? 256; return typeof v === 'string' ? 'RGB:' + [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).join(',') : v === 256 ? 'BYLAYER' : v === 0 ? 'BYBLOCK' : String(v); },
  set: (v, c) => { const ed = c?.editor || getHost()?.editor; if (ed) ed.currentColor = readColor(v); },
});

registerCommand(['-COLOR', 'COLOR', 'COL', 'COLOUR', 'DDCOLOR', 'RENK'], 'colorcl');
registerTool('colorcl', (ed) => promptTool(ed, { start(tl) {
  const ask = () => prompt(ed, tl, t('Yeni nesnelerin rengini girin (1–255, ByLayer, ByBlock, R,G,B)'), { title: t('RENK'), inputKind: 'string', defaultText: colorText(ed.currentColor), onEnter: () => { ed.finishTool(); return true; }, onValue: (v) => {
    const c = readColor(v);
    if (c == null) { ed.app.message(t('Geçersiz renk: {v}', { v }), true); ask(); return true; }
    ed.currentColor = c; ed.app.onLayers?.(); ed.finishTool(t('Geçerli renk: {c}', { c: colorText(c) })); return true;
  } });
  ask();
} }));

// ------------------------------------------------------------------ CHPROP / CHANGE
const PROPS = [
  { key: 'Color', tr: 'Renk', id: 'color' }, { key: 'LAyer', tr: 'Katman', id: 'layer' }, { key: 'LType', tr: 'Çizgi tipi', id: 'ltype' }, { key: 'ltScale', tr: 'çizgi tipi Ölçeği', id: 'ltscale' },
  { key: 'LWeight', tr: 'çizgi kalıNlığı', id: 'lw' }, { key: 'Thickness', tr: 'Yükseltme', id: 'thickness' }, { key: 'TRansparency', tr: 'sayDamlık', id: 'transp' },
];
function propLoop(ed, tl, title, ids) {
  const doc = ed.doc, first = () => doc.items.get(ids[0])?.e || {}, say = (m) => ed.app.message(m, true);
  const defOf = (e, id) => defsFor(e.type, e).find((d) => d.key === id || (id === 'lw' && d.kind === 'lw'));
  const put = (id, v) => {
    const def = defOf(first(), id) || ids.map((i) => defOf(doc.items.get(i).e, id)).find(Boolean);
    const list = ids.filter((i) => defOf(doc.items.get(i).e, id)), r = def && list.length ? applyField(doc, list, def, v, editorCtx(ed)) : { error: t('Seçili nesnelerde bu özellik yok') };
    if (r.error) say(r.error); else if (r.locked) say(tn('{n} nesne kilitli katmanda, atlandı', r.locked));
    main();
  };
  const num = (text, def, id) => prompt(ed, tl, text, { title, inputKind: 'real', default: def, positive: id === 'ltscale', onValue: (v) => { put(id, v); return true; }, onEnter: () => { main(); return true; } });
  const str = (text, def, id, read, err) => prompt(ed, tl, text, { title, inputKind: 'string', spaces: true, defaultText: def, onEnter: () => { main(); return true; }, onValue: (s) => { const v = read(s); if (v == null) { say(err(s)); main(); } else put(id, v); return true; } });
  const byName = (keys) => (s) => [...keys].find((k) => k.toLocaleLowerCase('tr') === s.toLocaleLowerCase('tr')) ?? null;
  const sub = {
    color: () => str(t('Yeni rengi girin (1–255, ByLayer, ByBlock, R,G,B)'), colorText(colorValue(first())), 'color', readColor, (v) => t('Geçersiz renk: {v}', { v })),
    layer: () => str(t('Yeni katman adını girin'), first().layer || '0', 'layer', byName(ed.app.doc.layers.keys()), (v) => t('Katman yok: {v}', { v })),
    ltype: () => str(t('Yeni çizgi tipi adını girin'), first().lineType || 'ByLayer', 'ltype', (s) => { const u = s.toUpperCase(); return [BYLAYER, BYBLOCK, 'CONTINUOUS'].includes(u) || ed.app.doc.ltypes.has(u) ? u : null; }, (v) => t('Çizgi tipi yüklü değil: {lt}', { lt: v })),
    ltscale: () => num(t('Yeni çizgi tipi ölçeğini belirtin'), first().lineTypeScale || 1, 'ltscale'),
    lw: () => str(t('Yeni çizgi kalınlığını girin (mm)'), LW_OPTIONS().find(([k]) => k === lwIndex(first()))?.[1], 'lw', readLw, (v) => t('Geçersiz çizgi kalınlığı: {v}', { v })),
    thickness: () => num(t('Yeni yükseltmeyi belirtin'), first().thickness || 0, 'thickness'),
    transp: () => str(t('Yeni saydamlık değerini girin (0–90, ByLayer, ByBlock)'), String(transValue(first())), 'transp', parseTrans, (v) => t('Geçersiz saydamlık: {v}', { v })),
  };
  const main = () => prompt(ed, tl, t('Değiştirilecek özelliği girin'), { title, inputKind: 'keyword', keywords: PROPS, defaultText: t('bitir'), onKeyword: (id) => sub[id](), onEnter: () => { savePrevious(ed, ids); ed.sel.clear(); ed.selectionChanged(); ed.finishTool(); return true; } });
  main();
}
const withObjects = (ed, tl, title, next) => { const pre = [...ed.sel]; if (pre.length) next(pre); else askObjects(ed, tl, { title, onDone: (ids) => (ids.length ? next(ids) : ed.finishTool()) }); };

registerCommand(['CHPROP', 'OZELLIKDEGISTIR'], 'chprop');
registerTool('chprop', (ed) => promptTool(ed, { start: (tl) => withObjects(ed, tl, 'CHPROP', (ids) => propLoop(ed, tl, 'CHPROP', ids)) }));
registerCommand(['CHANGE', '-CH', 'DEGISTIR'], 'change');
registerTool('change', (ed) => promptTool(ed, { start: (tl) => withObjects(ed, tl, 'CHANGE', (ids) => {
  prompt(ed, tl, t('Değişim noktasını belirtin'), { title: 'CHANGE', keywords: [{ key: 'Properties', tr: 'Özellikler', id: 'p' }], onKeyword: () => propLoop(ed, tl, 'CHANGE', ids), onPoint: (p) => {
    // çizgi: noktaya yakın uç taşınır · daire: çevresi noktadan geçer (AutoCAD)
    const ok = ids.filter((id) => ['LINE', 'CIRCLE'].includes(ed.doc.items.get(id)?.e.type) && !ed.doc.isLocked(ed.doc.items.get(id)));
    if (ok.length < ids.length) ed.app.message(tn('{n} nesne uygun türde değil, atlandı', ids.length - ok.length));
    const d = (a) => Math.hypot(a.x - p[0], a.y - p[1]);
    if (ok.length) ed.doc.modifyIds('CHANGE', ok, (e) => {
      if (e.type === 'CIRCLE') { const r = d({ x: e.center.x * (e.extrusionDirection?.z < -0.5 ? -1 : 1), y: e.center.y }); if (r > 0) e.radius = r; } else { const k = d(e.startPoint) <= d(e.endPoint) ? 'startPoint' : 'endPoint'; e[k] = { ...e[k], x: p[0], y: p[1] }; }
    });
    ed.sel.clear(); ed.selectionChanged(); ed.finishTool();
  } });
}) }));

// ------------------------------------------------------------------ SETBYLAYER / SELECT
registerCommand(['SETBYLAYER', 'KATMANAUYDUR'], 'setbylayer');
registerTool('setbylayer', (ed) => promptTool(ed, { start: (tl) => withObjects(ed, tl, 'SETBYLAYER', (ids) => {
  const run = (bb) => {
    const list = ids.filter((id) => !ed.doc.isLocked(ed.doc.items.get(id)));
    let n = 0;
    ed.doc.modifyIds('SETBYLAYER', list.filter((id) => { // yalnız değişecekler
      const e = ed.doc.items.get(id).e, c = colorValue(e), lt = (e.lineType || BYLAYER).toUpperCase(), w = lwIndex(e), tr = transValue(e);
      return (c !== 256 && (c !== 0 || bb)) || (lt !== BYLAYER && (lt !== BYBLOCK || bb)) || (w !== 29 && (w !== 30 || bb)) || (tr !== BYLAYER && (tr !== BYBLOCK || bb));
    }), (e) => {
      n++;
      const all = Object.fromEntries(defsFor(e.type, e).map((d) => [d.key, d])), lw = Object.values(all).find((d) => d.kind === 'lw');
      if (colorValue(e) !== 0 || bb) all.color?.set(e, 256);
      if ((e.lineType || '').toUpperCase() !== BYBLOCK || bb) e.lineType = '';
      if (lwIndex(e) !== 30 || bb) lw?.set(e, 29);
      if (transValue(e) !== BYBLOCK || bb) all.transp?.set(e, BYLAYER);
    });
    ed.sel.clear(); ed.selectionChanged(); ed.finishTool(tn('{n} nesne katman özelliklerine döndü', n));
  };
  prompt(ed, tl, t('ByBlock özellikler ByLayer yapılsın mı?'), { title: 'SETBYLAYER', inputKind: 'keyword', keywords: [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }], default: 'yes', onKeyword: (id) => run(id === 'yes') });
}) }));
registerCommand(['SELECT', 'SEC', 'SEÇ'], 'selectcl');
registerTool('selectcl', (ed) => promptTool(ed, { start: (tl) => withObjects(ed, tl, 'SELECT', (ids) => { savePrevious(ed, ids); ed.sel.clear(); ed.selectionChanged(); ed.finishTool(tn('{n} nesne seçildi (sonraki komutta Önceki)', ids.length)); }) }));
