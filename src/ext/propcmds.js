// R6 — Özellik komutları: COLOR, LWEIGHT, CECOLOR, CHPROP, CHANGE, SETBYLAYER. Saf mantık: src/props/chprop.js ·
// belge: docs/features/ozellikler.md
import { registerCommand, registerAction, registerTool, registerMenuItem, registerSysvar, getHost, getSysvar, setSysvar } from '../ext-api.js';
import { t, tn, parseNum } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects } from '../commands/util.js';
import { savePrevious } from '../selectobj.js';
import { pickColor } from '../props/ui.js';
import { stageTables } from '../tabletx.js';
import { isXrefBlock } from '../xref.js';
import { layerNamed } from '../props/current.js';
import { layerTargetError } from '../laytools.js';
import { colorOk, colorText, colorValue, lwIndex, transValue, currentVar, celFromLw, lwFromCel, parseTrans, LW_OPTIONS } from '../props/common.js';
import { parseEntityColor, parseEntityLw, parseEntityLtype, applyValues, byLayerChanges, BYLAYER_DEFAULT } from '../props/chprop.js';

const H = () => getHost();
const mdoc = (ed) => H()?.modelDoc || ed?.app?.doc || ed?.doc;
const say = (ed, m, err = false) => ed.app?.message?.(m, err);
const lwName = (i) => LW_OPTIONS().find(([k]) => k === i)?.[1] || '';

// ------------------------------------------------------------------ COLOR, CECOLOR
/** CECOLOR değeri AutoCAD yazımıyla: BYLAYER, BYBLOCK, 1–255, RGB:r,g,b */
const colorVar = (v) => (typeof v === 'string' ? 'RGB:' + [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).join(',') : v === 256 ? 'BYLAYER' : v === 0 ? 'BYBLOCK' : String(v));
registerSysvar('CECOLOR', { type: 'string', scope: 'session', default: 'BYLAYER', desc: t('Yeni nesnelerin rengi (ByLayer, ByBlock, 1–255 ya da r,g,b)'),
  normalize: (v) => { const c = parseEntityColor(v); if (c == null) throw new Error(t('Geçersiz renk: {v}', { v })); return colorVar(c); },
  get: (c) => { const ed = c?.editor || H()?.editor; return ed ? colorVar(ed.currentColor ?? 256) : undefined; },
  set: (v, c) => { const ed = c?.editor || H()?.editor, x = parseEntityColor(v); if (ed && colorOk(x)) { ed.currentColor = x; ed.app?.onSelection?.(); } } });
export function setCurrentColor(ed, v) {
  if (!colorOk(v)) return false;
  ed.currentColor = v; ed.app?.onSelection?.();
  say(ed, t('Geçerli renk: {c}', { c: colorText(v) }));
  return true;
}
registerCommand(['COLOR', 'COLOUR', 'DDCOLOR', 'RENK'], 'color');
registerAction('color', async (ed) => {
  if (!H()?.openDlg) { ed.run('-COLOR'); return; } // iletişim kutusu yok: komut satırı
  const v = await pickColor(H(), ed.currentColor);
  if (v != null) setCurrentColor(ed, v);
});
registerCommand(['-COLOR', '-COLOUR', 'COL'], 'colorcl');
registerTool('colorcl', (ed) => promptTool(ed, { start(z) {
  prompt(ed, z, t('Yeni renk (ByLayer, ByBlock, 1–255, renk adı ya da r,g,b)'), { title: 'COLOR', inputKind: 'string', defaultText: colorText(ed.currentColor), onEnter: () => { ed.finishTool(); return true; },
    onValue: (s) => { const c = parseEntityColor(s); if (c == null) say(ed, t('Geçersiz renk: {v}', { v: s }), true); else { ed.finishTool(); setCurrentColor(ed, c); } return true; } });
} }));

// ------------------------------------------------------------------ LWEIGHT
registerCommand(['LWEIGHT', 'CIZGIKALINLIGI'], 'lweight');
function setCurrentLw(ed, i) { setSysvar('CELWEIGHT', celFromLw(i)); say(ed, t('Geçerli çizgi kalınlığı: {c}', { c: lwName(i) })); }
registerAction('lweight', async (ed) => {
  const { h } = H(), cur = lwFromCel(+currentVar(mdoc(ed), 'CELWEIGHT'));
  const r = await H().openDlg((f, resolve, close) => {
    const list = h('select', { size: '12', 'aria-label': t('Çizgi kalınlığı'), style: 'width:100%' }, ...LW_OPTIONS().map(([k, l]) => h('option', { value: String(k), selected: k === cur }, l)));
    const def = h('select', { 'aria-label': t('Varsayılan kalınlık') }, ...LW_OPTIONS().filter(([k]) => k < 29).map(([k, l]) => h('option', { value: String(celFromLw(k)), selected: celFromLw(k) === getSysvar('LWDEFAULT', 25) }, l)));
    const disp = h('input', { type: 'checkbox', checked: !!+getSysvar('LWDISPLAY', 0) });
    f.addEventListener('submit', (ev) => { ev.preventDefault(); resolve({ lw: +list.value, def: +def.value, disp: disp.checked }); close(); });
    f.append(h('h2', {}, t('Çizgi kalınlığı ayarları')), h('p', { class: 'muted' }, t('Yeni nesnelerin çizgi kalınlığı')), list,
      h('label', { class: 'chk' }, disp, t('Çizgi kalınlıklarını göster')), h('label', {}, t('Varsayılan kalınlık'), def),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'submit' }, t('Tamam'))));
  });
  if (!r) return;
  if (r.lw !== cur) setCurrentLw(ed, r.lw);
  if (r.def !== getSysvar('LWDEFAULT', 25)) setSysvar('LWDEFAULT', r.def);
  if (r.disp !== !!+getSysvar('LWDISPLAY', 0)) setSysvar('LWDISPLAY', r.disp ? 1 : 0);
});
registerCommand(['-LWEIGHT'], 'lweightcl');
registerTool('lweightcl', (ed) => promptTool(ed, { start(z) {
  prompt(ed, z, t('Yeni nesnelerin çizgi kalınlığı (ByLayer, ByBlock, Default ya da mm)'), { title: 'LWEIGHT', inputKind: 'string', defaultText: lwName(lwFromCel(+currentVar(mdoc(ed), 'CELWEIGHT'))), onEnter: () => { ed.finishTool(); return true; },
    onValue: (s) => { const i = parseEntityLw(s, true); if (i == null) say(ed, t('Geçersiz kalınlık: {c}', { c: s }), true); else { ed.finishTool(); setCurrentLw(ed, i); } return true; } });
} }));

// ------------------------------------------------------------------ CHPROP, CHANGE
export const CHPROP_KEYS = [
  { key: 'Color', tr: 'Renk', id: 'color' }, { key: 'LAyer', tr: 'Katman', id: 'layer' }, { key: 'LType', tr: 'Çizgi tipi', id: 'ltype' }, { key: 'ltScale', tr: 'çizgi tipi Ölçeği', id: 'ltscale' },
  { key: 'LWeight', tr: 'çizgi kalıNlığı', id: 'lweight' }, { key: 'Thickness', tr: 'Yükselme', id: 'thickness' }, { key: 'TRansparency', tr: 'sayDamlık', id: 'transp' },
];
/** Tek özellik girdisini çözer → {v} | {error} */
export function parseProp(doc, id, s) {
  const no = (error) => ({ error });
  if (id === 'color') { const v = parseEntityColor(s); return v == null ? no(t('Geçersiz renk: {v}', { v: s })) : { v }; }
  if (id === 'layer') { const n = layerNamed(doc, s); return n == null ? no(t('"{name}" katmanı bulunamadı.', { name: s })) : layerTargetError(n) ? no(layerTargetError(n)) : { v: n }; }
  if (id === 'ltype') { const v = parseEntityLtype(doc, s); return v == null ? no(t('Çizgi tipi çizimde yok: {c}', { c: s })) : { v }; }
  if (id === 'lweight') { const v = parseEntityLw(s, true); return v == null ? no(t('Geçersiz kalınlık: {c}', { c: s })) : { v }; }
  if (id === 'transp') { const v = parseTrans(s); return v == null ? no(t('Saydamlık: ByLayer, ByBlock ya da 0–90')) : { v }; }
  const v = parseNum(s);
  return !Number.isFinite(v) || (id === 'ltscale' && !(v > 0)) ? no(t('Geçersiz sayı: {v}', { v: s })) : { v };
}
const ASK = { color: () => t('Yeni renk (ByLayer, ByBlock, 1–255, renk adı ya da r,g,b)'), layer: () => t('Yeni katman adı'), ltype: () => t('Yeni çizgi tipi adı'), ltscale: () => t('Yeni çizgi tipi ölçeği'),
  lweight: () => t('Yeni çizgi kalınlığı (ByLayer, ByBlock, Default ya da mm)'), thickness: () => t('Yeni kalınlık (Z yönünde yükselme)'), transp: () => t('Yeni saydamlık (ByLayer, ByBlock ya da 0–90)') };
/** Komut satırında gösterilen geçerli değer (ilk nesneninki) */
const CURRENT = { color: (e) => colorText(colorValue(e)), layer: (e) => e.layer || '0', ltype: (e) => e.lineType || 'ByLayer', ltscale: (e) => String(e.lineTypeScale || 1), lweight: (e) => lwName(lwIndex(e)), thickness: (e) => String(e.thickness || 0), transp: (e) => String(transValue(e)) };
/** CHANGE değişim noktası: çizginin yakın ucu noktaya taşınır, çember noktadan geçer (AutoCAD) */
function changePoint(ed, ids, p) {
  const doc = ed.doc, ok = ids.filter((id) => ['LINE', 'CIRCLE'].includes(doc.items.get(id)?.e.type) && !doc.isLocked(doc.items.get(id)));
  if (ok.length < ids.length) say(ed, tn('{n} nesne uygun türde değil, atlandı', ids.length - ok.length));
  const d = (a) => Math.hypot(a.x - p[0], a.y - p[1]);
  if (ok.length) doc.modifyIds('CHANGE', ok, (e) => {
    if (e.type === 'CIRCLE') { const r = d({ x: e.center.x * (e.extrusionDirection?.z < -0.5 ? -1 : 1), y: e.center.y }); if (r > 0) e.radius = r; } else { const k = d(e.startPoint) <= d(e.endPoint) ? 'startPoint' : 'endPoint'; e[k] = { ...e[k], x: p[0], y: p[1] }; }
  });
}
/** Komut bitti: nesneler "Önceki" seçim olur, seçim boşalır */
const release = (ed, ids) => { savePrevious(ed, ids); ed.sel.clear(); ed.selectionChanged(); };
const chpropTool = (title, point = false) => (ed) => {
  let z = null;
  const vals = {};
  const props = (ids) => prompt(ed, z, t('Değiştirilecek özelliği girin'), { title, inputKind: 'keyword', or: false, keywords: CHPROP_KEYS,
    onKeyword: (id) => {
      prompt(ed, z, ASK[id](), { title, inputKind: 'string', spaces: id === 'layer', defaultText: CURRENT[id](ed.doc.items.get(ids[0])?.e || {}), onEnter: () => { props(ids); return true; },
        onValue: (s) => { const r = parseProp(mdoc(ed), id, String(s).trim()); if (r.error) say(ed, r.error, true); else { vals[id] = r.v; props(ids); } return true; } });
      return true;
    },
    onEnter: () => {
      ed.finishTool();
      const r = Object.keys(vals).length ? applyValues(ed.doc, ids, vals) : null;
      release(ed, ids);
      if (!r) return true;
      say(ed, tn('{n} nesne değişti', r.n) + (r.locked ? ' · ' + tn('{n} nesne kilitli katmanda', r.locked) : ''));
      return true;
    } });
  const begin = !point ? props : (ids) => prompt(ed, z, t('Değişim noktasını belirtin'), { title, keywords: [{ key: 'Properties', tr: 'Özellikler', id: 'p' }], onKeyword: () => { props(ids); return true; },
    onPoint: (p) => { changePoint(ed, ids, p); ed.finishTool(); release(ed, ids); } });
  return promptTool(ed, { start: (x) => {
    z = x;
    const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
    if (ids.length) begin(ids); else askObjects(ed, z, { title, onDone: (l) => (l.length ? begin(l) : ed.finishTool()) });
  } });
};
registerCommand(['CHPROP', 'OZELLIKDEGISTIR'], 'chprop'); registerTool('chprop', chpropTool('CHPROP'));
registerCommand(['CHANGE', '-CH', 'DEGISTIR'], 'change'); registerTool('change', chpropTool('CHANGE', true));

// ------------------------------------------------------------------ SETBYLAYER
registerSysvar('SETBYLAYERMODE', { type: 'int', init: BYLAYER_DEFAULT, min: 0, max: 255, scope: 'registry', desc: t('SETBYLAYER: 1 renk, 2 çizgi tipi, 4 çizgi kalınlığı, 32 ByBlock da, 64 bloklar, 128 saydamlık') });
export function setByLayer(ed, ids, mode = getSysvar('SETBYLAYERMODE', BYLAYER_DEFAULT)) {
  const doc = mdoc(ed), r = byLayerChanges(ed.doc, ids, mode);
  for (const n of [...r.blocks.keys()]) if (isXrefBlock(doc.blocks.get(n))) r.blocks.delete(n);
  if (r.changes.length || r.blocks.size) {
    const st = stageTables({ doc, ed, refresh: () => ed.r?.request?.() }, () => { for (const [n, list] of r.blocks) doc.blocks.set(n, { ...doc.blocks.get(n), entities: list }); });
    st.commit(ed.doc, t('ByLayer yap'), r.changes);
    ed.selectionChanged();
  }
  say(ed, [tn('{n} nesne değişti', r.changes.length), r.blocks.size ? tn('{n} blok tanımı değişti', r.blocks.size) : '', r.locked ? tn('{n} nesne kilitli katmanda', r.locked) : ''].filter(Boolean).join(' · '));
  return r;
}
const YESNO = [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }];
registerCommand(['SETBYLAYER', 'KATMANDANYAP', 'KATMANAUYDUR'], 'setbylayer');
registerTool('setbylayer', (ed) => {
  let z = null;
  const title = 'SETBYLAYER';
  const ask = (text, on, next) => prompt(ed, z, text, { title, inputKind: 'keyword', or: false, keywords: YESNO, default: on ? 'yes' : 'no', onKeyword: (id) => { next(id === 'yes'); return true; } });
  const go = (ids) => {
    const m = getSysvar('SETBYLAYERMODE', BYLAYER_DEFAULT);
    ask(t('ByBlock değerleri de ByLayer yapılsın mı?'), !!(m & 32), (b) => ask(t('Bloklar da dahil edilsin mi?'), !!(m & 64), (k) => {
      ed.finishTool();
      setByLayer(ed, ids, (m & ~96) | (b ? 32 : 0) | (k ? 64 : 0));
      release(ed, ids);
    }));
  };
  return promptTool(ed, { start: (x) => {
    z = x;
    const ids = [...ed.sel].filter((id) => ed.doc.items.has(id));
    if (ids.length) go(ids); else askObjects(ed, z, { title, onDone: (l) => (l.length ? go(l) : ed.finishTool()) });
  } });
});

registerMenuItem({ label: t('Çizgi kalınlığı ayarları…'), cmd: 'LWEIGHT', run: () => H().editor.run('LWEIGHT') });
registerMenuItem({ label: t('ByLayer yap'), cmd: 'SETBYLAYER', run: () => H().editor.run('SETBYLAYER') });
