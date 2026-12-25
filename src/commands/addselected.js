// ADDSELECTED (Seçileni ekle): seçilen nesnenin türünden, onun özellikleriyle yeni nesne. Belge: docs/features/komut-denetimi.md
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { previewPrims } from '../editor.js';
import { planInsert } from '../block/core.js';
import { translate } from '../geometry.js';
import { hatchSettingsOf } from '../hatchpat.js';
import { sv } from '../cmdvars.js';
import { DIM_KEYS } from '../matchprop.js';
import { currentTextStyle } from '../text/curstyle.js';
import { askObjects, msg } from './util.js';

const DIM = { rot: 'DIMLINEAR', ang: 'DIMANGULAR', arclen: 'DIMARC', ord: 'DIMORDINATE', rad: 'DIMRADIUS', dia: 'DIMDIAMETER' };
const CMD = {
  LINE: 'LINE', CIRCLE: 'CIRCLE', ARC: 'ARC', ELLIPSE: 'ELLIPSE', LWPOLYLINE: 'PLINE', POLYLINE2D: 'PLINE', SPLINE: 'SPLINE', XLINE: 'XLINE', RAY: 'RAY', POINT: 'POINT', SOLID: 'SOLID',
  TEXT: 'DTEXT', MTEXT: 'MTEXT', HATCH: 'HATCH', WIPEOUT: 'WIPEOUT', MLEADER: 'MLEADER', MULTILEADER: 'MLEADER', TABLE: 'TABLE', ACAD_TABLE: 'TABLE', REGION: 'REGION', '3DFACE': '3DFACE',
};
/** Nesneyi üreten komutun adı; yoksa null */
export function commandFor(e) {
  if (!e) return null;
  if (e.type === 'DIMENSION') return e._kind ? DIM[e._kind] || null : e.dimensionType === 1 || (e.dimensionType & 15) === 1 ? 'DIMALIGNED' : { 0: 'DIMLINEAR', 2: 'DIMANGULAR', 3: 'DIMDIAMETER', 4: 'DIMRADIUS', 5: 'DIMANGULAR', 6: 'DIMORDINATE' }[e.dimensionType & 15] || null;
  return CMD[e.type] || null;
}

const GENERAL = ['layer', 'colorIndex', 'color', '_hex', 'lineType', 'lineTypeScale', 'lineweight', 'transparency', 'transparencyType', 'plotStyle'];
const pick = (e, keys) => Object.fromEntries(keys.filter((k) => e[k] !== undefined).map((k) => [k, structuredClone(e[k])]));
/** Yeni nesneye geçecek genel özellikler */
export const generalProps = (e) => ({ lineType: '', ...pick(e, GENERAL), isVisible: true });

/**
 * ed'in yöntemini yalnız verilen araç sürerken değiştirir. Araç bitince (ya da başka araç başlayınca) ilk çağrıda eski yöntem geri konur:
 * geçerli katman, renk, ölçü stili gibi ayarlara hiç dokunulmaz.
 */
function during(ed, key, { live, tool }, value) {
  const own = Object.hasOwn(ed, key), prev = ed[key];
  const fn = function (...a) {
    if (live()) return value(() => prev.apply(ed, a));
    // şeffaf komut sürerken asıl araç askıdadır: yöntem yerinde kalır
    if (ed[key] === fn && !ed.transStack?.some((f) => f.tool === tool())) { if (own) ed[key] = prev; else delete ed[key]; }
    return prev.apply(ed, a);
  };
  fn.fromSource = true; // değer kaynak nesnenindir (textedit.js: kâğıt yüksekliği varsayılanı onu ezmez)
  ed[key] = fn;
}

function start(ed, id) {
  const src = structuredClone(ed.doc.items.get(id).e);
  ed.finishTool(); ed.sel.clear(); ed.selectionChanged();
  const cmd = commandFor(src);
  if (!cmd) { msg(ed, t('Bu tür nesne ADDSELECTED ile eklenemez: {type}', { type: src.type }), true); return; }
  const props = generalProps(src), withSrc = (b) => { for (const k of GENERAL) delete b[k]; return { ...b, ...structuredClone(props) }; };
  if (cmd === 'TABLE') { ed.app.tableDialog?.(withSrc(ed.newEntityProps())); return; } // önce pencere açılır: özellikler onunla taşınır
  let tool = null, starting = true;
  const live = { live: () => starting || (!!tool && ed.tool === tool), tool: () => tool };
  during(ed, 'newEntityProps', live, (base) => withSrc(base()));
  if (src.type === 'DIMENSION') during(ed, 'dimProps', live, (base) => ({ ...base(), ...pick(src, [...DIM_KEYS, '_dimGap', '_dovr']) }));
  if (src.textHeight > 0) during(ed, 'defaultTextHeight', live, () => src.textHeight);
  if (src.type === 'HATCH') { // tarama varsayılanları (HPNAME, HPSCALE…): AutoCAD'deki gibi son kullanılan desen olur
    const S = hatchSettingsOf(src);
    const set = (k, v) => { try { sv(ed, k, v); } catch { msg(ed, t('Desen bulunamadı: {v}', { v }), true); } };
    if (S.kind === 'gradient') { ed.app.message?.(t('Gradyan renkleri tarama penceresinden seçilir')); } else {
      set('HPNAME', S.kind === 'solid' ? 'SOLID' : S.kind === 'user' ? '_USER' : S.patternName);
      if (S.kind !== 'solid') { set(S.kind === 'user' ? 'HPSPACE' : 'HPSCALE', S.scale); set('HPANG', S.angle); if (S.kind === 'user') set('HPDOUBLE', S.double ? 1 : 0); }
    }
  }
  try { ed.run(src.type === 'HATCH' && hatchSettingsOf(src).kind === 'gradient' ? 'GRADIENT' : cmd); } finally { starting = false; }
  tool = ed.tool;
  const st = String(src.styleName || '');
  if (!tool || !st || st.toUpperCase() === currentTextStyle(ed.doc).toUpperCase() || !(ed.doc.textStyles?.has?.(st.toUpperCase()) || st.toUpperCase() === 'STANDARD')) return; // araç geçerli stille açılır
  if (src.type === 'TEXT') { tool.onValue('S'); tool.onValue(st); } else if (src.type === 'MTEXT') tool.styleName = st;
}

export function addSelectedTool(ed) {
  const pre = [...ed.sel]; let tl, src = null, id = null;
  /** INSERT: aynı blok, ölçek ve açıyla; noktalar art arda sorulur. Öznitelikler tanımdaki varsayılan değerleri alır. */
  const block = () => prompt(ed, tl, t('Ekleme noktasını belirtin'), { title: src.name, defaultText: t('çıkış'), onEnter: () => ed.finishTool(), onPoint: (p) => {
    const r = planInsert(ed.doc, src.name, { pt: p, sx: src.xScale ?? 1, sy: src.yScale ?? 1, sz: src.zScale ?? 1, unitScale: false, rotation: src.rotation || 0, props: generalProps(src) });
    if (r.error) msg(ed, r.error, true); else ed.doc.addEntities(t('Blok ekle: {name}', { name: src.name }), r.entities);
  } });
  const go = (ids) => {
    if (ids.length !== 1) { ed.finishTool(); msg(ed, t('Tek nesne seçin'), true); return; }
    const e = ed.doc.items.get(ids[0]).e;
    if (e.type !== 'INSERT') { start(ed, ids[0]); return; }
    if (!ed.doc.blocks.has(e.name)) { ed.finishTool(); msg(ed, t('Blok yok: {name}', { name: e.name }), true); return; }
    id = ids[0]; src = structuredClone(e); block();
  };
  return promptTool(ed, {
    start(tt) { tl = tt; if (!pre.length) askObjects(ed, tl, { title: 'ADDSELECTED', text: t('Nesne seçin'), onDone: go }); },
    autoRun: pre.length ? () => go(pre) : null,
    preview(ctx, r, c) { if (src && ed.doc.items.has(id)) previewPrims(ctx, r, ed, [id], translate(c[0] - src.insertionPoint.x, c[1] - src.insertionPoint.y)); },
  });
}
