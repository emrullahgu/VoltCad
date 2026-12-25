// Komut satırı sözdizimiyle çalışan komutlar, ikinci bölüm (ilk bölüm ve ortak kurallar: src/cmdscript.js): kırpma/uzatma,
// öteleme, parçalama, ölçü, tarama, dizi, sınır, tablolar (PURGE, RENAME, GROUP), çizim sırası, UCS. AutoLISP (command …) ve .scr
// betiklerinde etkileşimli araçların (iletişim kutusu, hızlı kip) yerine AutoCAD istem sırasını izler: docs/features/autolisp.md
import { dimEntities } from './dim/create.js';
import { homeDimText, obliqueDim } from './dim/edit.js';
import { dimChanges } from './dim/nativize.js';
import { Ename, PickSet, PAUSE, LispError, toPoint } from './lisp.js';
import { TRIM_TYPES, EXTEND_TYPES, alongOf, collectEdges, trimAt, extendAt, fenceTrim, fenceExtend } from './trimmodes.js';
import { offsetEntities, entityDistance } from './offset2d.js';
import { explodeEntity } from './modify.js';
import { donut } from './modify2.js';
import { matchProps, defaultMatchSettings } from './matchprop.js';
import { reorderIds, mergeOrder, sameOrder, hatchInsertIndex } from './draworder.js';
import { assocUids } from './hatchrefs.js';
import { SYSVARS } from './sysvars.js';
import { applyValues } from './props/chprop.js';
import { parseTrans } from './props/common.js';
import { hatchFields, findPattern } from './hatchpat.js';
import { boundaryPathOf, findRegionAt, ringPath, builderRing } from './hatchassoc.js';
import { pickRegion } from './gaptol.js';
import { regionPolylines } from './boundtools.js';
import { rectParams, createRectArray, refPoint } from './arrays.js';
import { purgePreview, purgeApply } from './block/purge.js';
import { createGroup, removeGroups, renameGroup, groupsOf, gkey, ungroupIds } from './groups.js';
import { renameLayer, layerRenamable } from './laytools.js';
import { dsState, findName, setCurrent, effectiveStyle, nameError, normalizeStyle, applyCurrentChanges, renameDimsChanges, renameStyle, errorText } from './dimstyle.js';
import { syncAllChanges, commitBlocks, attdefList, makeAttdef } from './block/core.js';
import { buildMLeader } from './mleader.js';
import { translate, rotate, mul } from './geometry.js';
import { trimSettings } from './cmdvars.js';
import { findKey } from './lispent.js';
import { registry as EXT, getHost } from './ext-api.js';
import { t, tn } from './i18n.js';
import { newItemId as newId, transformEntity } from './document.js';
import { freshIdentity } from './dxfident.js';
import { LIBRARY_PATTERNS } from './hatchlib.js';
import { lastId } from './selectobj.js';
import { scriptCmds3, splitChanges } from './cmdscript3.js';

const D2R = Math.PI / 180, YES = /^[_.]*(Y|YES|E|EVET)$/i, YN = /^[_.]*(Y|YES|E|EVET|N|NO|H|HAYIR)$/i;
const clone = (o) => structuredClone(o), xyz = (p) => ({ x: p[0], y: p[1], z: p[2] || 0 });
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]), ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const modelOf = (eng) => { const m = getHost()?.modelDoc; return m && m.blocks === eng.doc.blocks ? m : eng.doc; };
const glob = (pat, name) => new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.') + '$', 'is').test(name);
const refresh = (eng) => { eng.host.app?.onLayers?.(); eng.host.app?.renderer?.request?.(); };

/** Nesnenin üstünde bir nokta: seçim noktası verilmeden adıyla (Ename) gelen nesne için */
function midOf(it) {
  const e = it.e, q = e.type === 'LINE' ? { x: (e.startPoint.x + e.endPoint.x) / 2, y: (e.startPoint.y + e.endPoint.y) / 2 } : e.vertices?.length ? e.vertices[0] : e.center && e.radius ? { x: e.center.x + e.radius, y: e.center.y } : null;
  return q ? [q.x, q.y] : it.bbox ? [(it.bbox[0] + it.bbox[2]) / 2, (it.bbox[1] + it.bbox[3]) / 2] : [0, 0];
}

/**
 * Tek nesne seçimi: (entsel) listesi, nesne adı, tek nesneli seçim kümesi ya da nokta → {id, p} | {kw} | {end} | {miss, p}.
 * types: kabul edilen varlık türleri (nokta ile seçimde öteki türler atlanır)
 */
export async function pick(eng, prompt, { kws = [], types = null } = {}) {
  const D = eng.doc, byId = (id, at) => { const it = D.items.get(id); return it ? { id, p: at ? [Number(at[0]), Number(at[1])] : midOf(it) } : { miss: true }; };
  const tk = await eng.peek();
  if (tk instanceof Ename) { eng.q.shift(); return byId(tk.id); }
  if (Array.isArray(tk) && tk[0] instanceof Ename) { eng.q.shift(); return byId(tk[0].id, tk[1]); }
  if (tk instanceof PickSet) { eng.q.shift(); return tk.ids.length ? byId(tk.ids[0]) : { miss: true }; }
  if (/^[_.]*(L|LAST)$/i.test(typeof tk === 'string' ? tk : '')) { eng.q.shift(); const id = lastId(D); return id == null ? { miss: true } : byId(id); }
  const r = await eng.ask(prompt, { kws });
  if (!r.p) return r;
  const id = eng.ed.hitTest(r.p[0], r.p[1], eng.ed.tol(8), types ? (it) => types.includes(it.e.type) : undefined);
  return id == null ? { miss: true, p: r.p } : { id, p: [r.p[0], r.p[1]] };
}
/** Komutun ardından gelen belirteç yeni bir nesne/nokta değilse komut bitmiştir (eski yordamlar son Enter'ı vermez) */
const more = (tk) => tk === '' || tk == null || tk === PAUSE || tk instanceof Ename || tk instanceof PickSet || Array.isArray(tk) || /^[*@]?-?[\d.]+[,<]/.test(String(tk));

// ------------------------------------------------------------------ KIRP / UZAT
async function trimExtend(eng) {
  const D = eng.doc, isTrim = eng.name.startsWith('T'), hist = [];
  // önce kesici/sınır kenarları (AutoCAD standart kip, TRIMEXTENDMODE 0): betikler ve yordamlar bu sırayı bekler
  const o = String((await eng.peek()) ?? '');
  if (/^[_.]*o(mode)?$/i.test(o)) { eng.q.shift(); await eng.str(t('Mod: ')); }
  if (/^[_.]*(t|b|cutting|boundary)$/i.test(String((await eng.peek()) ?? ''))) eng.q.shift();
  const sel = await eng.selection(), edges = sel.length ? new Set(sel) : null;
  let ext = trimSettings.edgeExtend, any = false;
  const run = (label, changes, add = []) => { D.commit(label, changes); hist.push(1); any = true; if (edges) for (const [id, ids] of add) if (edges.delete(id)) for (const x of ids) edges.add(x); };
  const fence = (pts) => {
    if (isTrim) {
      const ch = [], rep = [];
      for (const r of fenceTrim(D, pts, { edgeIds: edges, extendEdges: ext, deleteIsolated: !edges })) { const c = splitChanges(D, r.id, r.add); ch.push(...c); rep.push([r.id, c.filter((x) => x.after).map((x) => x.id)]); }
      if (ch.length) run(t('Çit ile kırp'), ch, rep);
    } else { const res = fenceExtend(D, pts, { edgeIds: edges, extendEdges: ext }); if (res.length) run(t('Çit ile uzat'), res.map((r) => ({ id: r.id, before: clone(D.items.get(r.id).e), after: r.after }))); }
  };
  for (;;) {
    const r = await pick(eng, isTrim ? t('Kırpılacak nesneyi seçin: ') : t('Uzatılacak nesneyi seçin: '), { types: isTrim ? TRIM_TYPES : EXTEND_TYPES, kws: ['Fence', 'Crossing', 'Project', 'Edge', ...(isTrim ? ['eRase'] : []), 'Undo'] });
    if (r.end) return;
    if (r.kw === 'Fence') { const pts = []; for (;;) { const q = await eng.ask(t('Çit noktası: '), { base: pts.at(-1), kws: ['Undo'] }); if (q.end) break; if (q.kw) pts.pop(); else pts.push([q.p[0], q.p[1]]); } if (pts.length > 1) fence(pts); continue; }
    if (r.kw === 'Crossing') { const a = await eng.point(), b = await eng.point(a); fence([[a[0], a[1]], [b[0], a[1]], [b[0], b[1]], [a[0], b[1]], [a[0], a[1]]]); continue; }
    if (r.kw === 'Edge') { ext = /^[_.]*E/i.test(await eng.str(t('Kenar uzantısı [Extend/No extend]: '), { def: 'N' })); trimSettings.edgeExtend = ext; continue; }
    if (r.kw === 'Project') { await eng.str(t('İzdüşüm [None/Ucs/View]: '), { def: '' }); continue; }
    if (r.kw === 'eRase') { const ids = eng.unlocked(await eng.selection()); if (ids.length) { D.deleteIds(t('Sil'), ids); hist.push(1); } continue; }
    if (r.kw === 'Undo') { if (hist.pop()) D.undo(); continue; }
    if (r.miss) { eng.say(isTrim ? t('Kırpılabilir nesne yok (LINE, XLINE, RAY, ARC, CIRCLE, POLYLINE, ELLIPSE, SPLINE)') : t('Uzatılabilir nesne yok (LINE, RAY, ARC, açık POLYLINE, elips yayı)')); continue; }
    const it = D.items.get(r.id);
    if (D.isLocked(it)) { eng.say(t('Kilitli katmandaki nesne değiştirilemez.')); continue; }
    const E = collectEdges(D, { ids: edges, exclude: r.id, extend: ext, ...(isTrim ? { bbox: it.bbox, along: alongOf(it.e) } : {}) });
    if (isTrim) {
      const res = TRIM_TYPES.includes(it.e.type) && trimAt(it.e, r.p[0], r.p[1], E, { deleteIsolated: !edges });
      if (!res) { eng.say(t('Nesne seçili kesici kenarlarla kesişmiyor')); continue; }
      const c = splitChanges(D, r.id, res.add);
      run(t('Kırp'), c, [[r.id, c.filter((x) => x.after).map((x) => x.id)]]);
    } else {
      const res = EXTEND_TYPES.includes(it.e.type) && !(/POLYLINE/.test(it.e.type) && it.e.flag & 1) && extendAt(it.e, r.p[0], r.p[1], E);
      if (!res) { eng.say(t('Bu yönde sınır bulunamadı')); continue; }
      run(t('Uzat'), [{ id: r.id, before: clone(it.e), after: res.e }]);
    }
    if (any && eng.q.length && !more(eng.q[0]) && !/^[_.]*(F|FENCE|C|CROSSING|P|E|R|U|EDGE|ERASE|UNDO|PROJECT)$/i.test(String(eng.q[0]))) return;
  }
}

// ------------------------------------------------------------------ ÖTELE / PARÇALA / ÖZELLİK EŞLE
async function offset(eng) {
  const D = eng.doc, def = Number(eng.getVar('OFFSETDIST'));
  let d = null, erase = false, cur = false;
  while (d == null) {
    const r = await eng.ask(t('Öteleme mesafesi: '), { num: true, kws: ['Through', 'Erase', 'Layer'] });
    if (r.end) { d = def > 0 ? def : 0; break; }
    if (r.kw === 'Through') d = 0;
    else if (r.kw === 'Erase') erase = YES.test(await eng.str(t('Kaynak silinsin mi [Y/N]: '), { def: 'N' }));
    else if (r.kw === 'Layer') cur = /^[_.]*C/i.test(await eng.str(t('Katman [Current/Source]: '), { def: 'S' }));
    else d = r.p ? dist(r.p, await eng.point(r.p)) : r.n;
  }
  if (!(d >= 0)) throw new LispError(t('öteleme mesafesi sıfırdan büyük olmalı'));
  eng.setVar('OFFSETDIST', d > 0 ? d : -1);
  const hist = [], gap = { gapType: Number(eng.getVar('OFFSETGAPTYPE')) || 0 };
  /** Son ötelemeyi geri alır → ötelemeden önceki {src, cur, multi} (geri alınacak yoksa null) */
  const undo = () => { const h = hist.pop(); if (h) D.undo(); else eng.say(t('Geri alınacak öteleme yok')); return h || null; };
  const over = (re) => hist.length && eng.q.length && !more(eng.q[0]) && !re.test(String(eng.q[0]));
  for (;;) {
    if (over(/^[_.]*(E|EXIT|U|UNDO)$/i)) return;
    const r = await pick(eng, t('Ötelenecek nesneyi seçin: '), { kws: ['Exit', 'Undo'] });
    if (r.end || r.kw === 'Exit') return;
    if (r.kw) { undo(); continue; }
    if (r.miss) { eng.say(t('Seçilen noktada nesne yok.')); continue; }
    // Multiple: her nokta son sonucu öteler (geçiş noktası: ilk seçilen nesneyi), Enter sonraki nesneye geçer
    let st = { src: r.id, cur: r.id, multi: false }, base = r.p;
    for (;;) {
      if (st.multi && over(/^[_.]*(E|EXIT|U|UNDO|M|MULTIPLE)$/i)) return;
      const q = await eng.ask(d ? t('Öteleme tarafı: ') : t('Geçiş noktası: '), { base, kws: ['Exit', 'Multiple', 'Undo'] });
      if (q.kw === 'Exit' || (q.end && !st.multi)) return;
      if (q.end) break;
      if (q.kw === 'Multiple') { st = { ...st, multi: true }; continue; }
      if (q.kw) { st = undo() || st; continue; }
      const it = D.items.get(d ? st.cur : st.src) || D.items.get(st.cur), e = it.e, src = D.items.get(st.src);
      const dd = d || throughDist(e, q.p), out = offsetEntities(e, dd, q.p[0], q.p[1], gap);
      if (!out.length) { eng.say(t('Bu nesne ötelenemiyor.')); if (st.multi) continue; break; }
      for (const x of out) { delete x.uid; delete x.handle; if (cur) x.layer = eng.ed.currentLayer; }
      const add = out.map((x) => ({ id: newId(), before: null, after: x }));
      D.commit(t('Ötele'), [...(erase && src && !D.isLocked(src) ? [{ id: st.src, before: clone(src.e), after: null }] : []), ...add]);
      hist.push(st); base = q.p;
      if (!st.multi) break;
      st = { ...st, cur: add.reduce((b, x) => { const m = entityDistance(x.after, q.p[0], q.p[1]); return m < b[0] ? [m, x.id] : b; }, [Infinity, add[0].id])[1] };
    }
  }
}
/** Geçiş noktasının nesneye uzaklığı (OFFSET Through) */
function throughDist(e, p) {
  const seg = (a, b) => { const dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy, u = L ? Math.max(0, Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / L)) : 0; return Math.hypot(p[0] - a.x - dx * u, p[1] - a.y - dy * u); };
  if (e.type === 'LINE') { const dx = e.endPoint.x - e.startPoint.x, dy = e.endPoint.y - e.startPoint.y; return Math.abs((p[0] - e.startPoint.x) * dy - (p[1] - e.startPoint.y) * dx) / (Math.hypot(dx, dy) || 1); }
  if (e.center && e.radius) return Math.abs(dist([e.center.x, e.center.y], p) - e.radius);
  const v = e.vertices || []; let m = Infinity; for (let k = 0; k + 1 < v.length + (e.flag & 1); k++) m = Math.min(m, seg(v[k], v[(k + 1) % v.length]));
  if (!Number.isFinite(m)) throw new LispError(t('bu nesnede geçiş noktası seçeneği desteklenmiyor'));
  return m;
}

async function explode(eng) {
  const D = eng.doc, tk = await eng.peek();
  // (command "EXPLODE" ent): AutoCAD'de yordamdan çağrılan EXPLODE tek nesne alır, Enter istemez; seçim kümesi ve "" biçimi de çalışır
  let ids;
  if (tk instanceof Ename || (Array.isArray(tk) && tk[0] instanceof Ename) || tk instanceof PickSet) {
    eng.q.shift(); ids = tk instanceof PickSet ? [...tk.ids] : [(tk instanceof Ename ? tk : tk[0]).id];
    if (eng.q.length && more(eng.q[0])) { eng.q.unshift(...ids.map((id) => new Ename(id))); ids = await eng.selection(); }
  } else ids = await eng.selection();
  const ch = [];
  for (const id of ids) { const it = D.items.get(id); if (!it || D.isLocked(it)) continue; const parts = explodeEntity(D, it.e, { attdefs: true }); if (parts?.length) ch.push({ id, before: clone(it.e), after: null }, ...parts.map((e) => ({ id: newId(), before: null, after: e }))); }
  if (ch.length) D.commit(t('Parçala'), ch); // tek geri alma adımı
  eng.host.prevSelection = ch.filter((c) => c.after).map((c) => c.id); // Previous: parçalanan nesneler (AutoCAD)
}

async function matchprop(eng) {
  const D = eng.doc, s = await pick(eng, t('Kaynak nesneyi seçin: ')); if (!s.id) { eng.say(t('Seçilen noktada nesne yok.')); return; }
  if (/^[_.]*(S|SETTINGS)$/i.test(String(eng.q[0] ?? ''))) eng.q.shift(); // ayarlar iletişim kutusu: betikte varsayılan ayarlar
  const src = clone(D.items.get(s.id).e), ids = (await eng.selection()).filter((id) => id !== s.id && !D.isLocked(D.items.get(id)));
  const ch = ids.map((id) => { const e = D.items.get(id).e; return { id, before: clone(e), after: matchProps(src, e, defaultMatchSettings()).e }; });
  if (ch.length) D.commit(t('Özellik eşle'), ch);
}

// ------------------------------------------------------------------ çizim
async function donutCmd(eng) {
  let din = await eng.val(t('İç çap: '), { def: eng.getVar('DONUTID') }), dout = await eng.val(t('Dış çap: '), { def: eng.getVar('DONUTOD') });
  if (dout > 0 && dout < din) [din, dout] = [dout, din]; // AutoCAD: küçük olan iç çaptır (ekrandaki HALKA gibi)
  if (!(din >= 0 && dout > din && Number.isFinite(dout))) throw new LispError(t('Dış çap iç çaptan büyük olmalı'));
  eng.setVar('DONUTID', din); eng.setVar('DONUTOD', dout); // etkileşimli HALKA ile ortak
  for (;;) { if (await eng.scriptEnd()) return; const r = await eng.ask(t('Halka merkezi: ')); if (r.end) return; eng.add(t('Halka'), [donut(r.p[0], r.p[1], din, dout, eng.props())]); }
}
async function solid(eng) {
  let a = await eng.ask(t('İlk nokta: ')); if (!a.p) return; a = a.p;
  let b = await eng.point(a);
  for (;;) {
    const c = await eng.ask(t('Üçüncü nokta: '), { base: b }); if (c.end) return;
    const d = await eng.ask(t('Dördüncü nokta <çık>: '), { base: c.p }), e4 = d.p || c.p;
    eng.add(t('Dolu alan'), [{ type: 'SOLID', ...eng.props(), corner1: xyz(a), corner2: xyz(b), corner3: xyz(c.p), corner4: xyz(e4), extrusionDirection: { x: 0, y: 0, z: 1 } }]);
    if (d.end || await eng.scriptEnd()) return;
    a = c.p; b = d.p;
  }
}
async function poly3d(eng) {
  const v = []; let closed = false;
  for (;;) { if (v.length && await eng.scriptEnd()) break; const r = await eng.ask(t('Sonraki nokta: '), { base: v.at(-1), kws: ['Close', 'Undo'] }); if (r.end) break; if (r.kw === 'Close') { closed = true; break; } if (r.kw) v.pop(); else v.push(r.p); }
  if (v.length > 1) eng.add('3D Polyline', [{ type: 'POLYLINE3D', ...eng.props(), flag: 8 | (closed ? 1 : 0), vertices: v.map(xyz) }]);
}
async function leader(eng) {
  const pts = [await eng.point(null, t('Kılavuz başlangıcı: '))], txt = [];
  for (;;) {
    const r = await eng.ask(t('Sonraki nokta: '), { base: pts.at(-1), kws: ['Annotation', 'Format', 'Undo'] });
    if (r.p) { pts.push(r.p); continue; }
    if (r.kw === 'Format') { await eng.str(t('Biçim [Spline/STraight/Arrow/None]: '), { def: '' }); continue; }
    if (r.kw === 'Undo') { if (pts.length > 1) pts.pop(); continue; }
    break;
  }
  if (pts.length < 2) return;
  for (;;) { if (await eng.scriptEnd()) break; const s = await eng.line(t('Açıklama metni: ')); if (s === '') { if (!txt.length && /^[_.]*(N|NONE)$/i.test(String(eng.q[0] ?? ''))) eng.q.shift(); break; } txt.push(s); }
  const h = eng.ed.dimProps?.()._dimTxt || eng.ed.defaultTextHeight();
  eng.add(t('Kılavuz'), [buildMLeader({ leaders: [pts.slice(0, -1).map((p) => [p[0], p[1]])], landing: [pts.at(-1)[0], pts.at(-1)[1]], text: txt.join('\\P'), h0: h, props: eng.props(), blocks: eng.doc.blocks })]);
}

async function dimension(eng) {
  const aligned = /AL|DAL/.test(eng.name), D = eng.doc, ed = eng.ed;
  const r0 = await eng.ask(t('İlk uzatma çizgisi başlangıcı <nesne seç>: ')); let p1, p2;
  if (r0.end) {
    const s = await pick(eng, t('Ölçülecek nesneyi seçin: ')), e = s.id != null && D.items.get(s.id).e;
    if (e?.type === 'LINE') { p1 = [e.startPoint.x, e.startPoint.y]; p2 = [e.endPoint.x, e.endPoint.y]; }
    else if (e?.type === 'ARC') { const q = (a) => [e.center.x + e.radius * Math.cos(a), e.center.y + e.radius * Math.sin(a)]; p1 = q(e.startAngle); p2 = q(e.endAngle); }
    else if (e?.type === 'CIRCLE') { p1 = [e.center.x - e.radius, e.center.y]; p2 = [e.center.x + e.radius, e.center.y]; }
    else if (e?.vertices?.length > 1) { let best = Infinity; const v = e.vertices; for (let k = 0; k + 1 < v.length + (e.flag & 1); k++) { const a = v[k], b = v[(k + 1) % v.length], dx = b.x - a.x, dy = b.y - a.y, L = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((s.p[0] - a.x) * dx + (s.p[1] - a.y) * dy) / L)), m = Math.hypot(s.p[0] - a.x - dx * u, s.p[1] - a.y - dy * u); if (m < best) { best = m; p1 = [a.x, a.y]; p2 = [b.x, b.y]; } } }
    else throw new LispError(t('bu nesne ölçülendirilemez'));
  } else { p1 = r0.p; p2 = await eng.point(p1, t('İkinci uzatma çizgisi başlangıcı: ')); }
  let text = '', textRot = null, rot = null, c = null;
  const angle = async (msg) => { const q = await eng.ask(msg, { base: p1, num: true, angle: 'dir' }); return q.p ? ang(p1, q.p) : (q.n || 0) * D2R; };
  while (!c) {
    const r = await eng.ask(t('Ölçü çizgisi konumu: '), { base: p2, kws: aligned ? ['Mtext', 'Text', 'Angle'] : ['Mtext', 'Text', 'Angle', 'Horizontal', 'Vertical', 'Rotated'] });
    if (r.end) return;
    if (r.p) c = r.p;
    else if (r.kw === 'Mtext' || r.kw === 'Text') { text = await eng.line(t('Ölçü metni <{v}>: ', { v: '<>' })); if (text === '<>') text = ''; }
    else if (r.kw === 'Angle') textRot = await angle(t('Metin açısı: '));
    else if (r.kw === 'Horizontal') rot = 0; else if (r.kw === 'Vertical') rot = Math.PI / 2; else rot = await angle(t('Ölçü çizgisi açısı: '));
  }
  // yatay/dikey seçimi: konum iki noktanın kutusunun hangi yanındaysa (AutoCAD; ekrandaki DIMLINEAR ile aynı kural)
  const out = (k) => c[k] < Math.min(p1[k], p2[k]) || c[k] > Math.max(p1[k], p2[k]);
  if (rot == null) rot = aligned ? 0 : out(0) !== out(1) ? (out(0) ? Math.PI / 2 : 0) : Math.abs(c[1] - (p1[1] + p2[1]) / 2) >= Math.abs(c[0] - (p1[0] + p2[0]) / 2) ? 0 : Math.PI / 2;
  const h = eng.host.app?.dimTextHeight || eng.host.app?.textHeight || ed.defaultTextHeight(), P = ed.dimProps?.() || { _dimTxt: h, _dimAsz: h, _prec: D.units === 4 ? 0 : 2, _dsep: ',' };
  eng.add(t('Ölçü'), dimEntities(D, [{ type: 'DIMENSION', _native: true, ...eng.props(), dimensionType: aligned ? 1 : 0, rotationAngle: rot, subDefinitionPoint1: xyz(p1), subDefinitionPoint2: xyz(p2), definitionPoint: xyz(c), text, ...P, ...(textRot != null ? { _txtRot: textRot } : {}) }]));
}
async function dimedit(eng) {
  const D = eng.doc, k = eng.opt(await eng.str(t('Ölçü düzenleme [Home/New/Rotate/Oblique] <Home>: '), { def: 'H' })); let fn;
  if (/^N/.test(k)) { const s = await eng.str(t('Ölçü metni <{v}>: ', { v: '<>' }), { def: '<>' }); fn = (e) => { e.text = s === '<>' ? '' : s; }; }
  else if (/^R/.test(k)) { const a = (await eng.val(t('Metin açısı: '), { def: 0, angle: 'dir' })) * D2R; fn = (e) => { if (Math.abs(a) < 1e-9) delete e._txtRot; else e._txtRot = a; }; }
  else if (/^H/.test(k)) fn = (e) => { homeDimText(e); };
  else if (/^O/.test(k)) { const s = await eng.ask(t('Eğiklik açısı <yok>: '), { num: true, angle: 'dir' }); fn = (e) => obliqueDim(e, s.n ? s.n * D2R : null); }
  else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'DIMEDIT', tok: k }));
  const ids = eng.unlocked(await eng.selection()).filter((id) => D.items.get(id)?.e.type === 'DIMENSION'); const { changes } = dimChanges(D, ids, fn); if (changes.length) D.commit(t('Ölçü düzenle'), changes);
}

// ------------------------------------------------------------------ TARAMA / SINIR
const viewOf = (eng) => eng.doc.extents?.(false) || eng.ed.r?.viewRect?.() || null;
async function hatch(eng) {
  const angK = SYSVARS.has('HPANG') ? 1 : D2R; // HPANG derecedir (src/ext/hatch2.js); yalnız LISP tablosunda radyan
  const D = eng.doc, ed = eng.ed, S = { name: String(eng.getVar('HPNAME') || 'ANSI31').replace(/^\*/, '').toUpperCase(), scale: Number(eng.getVar('HPSCALE')) || 1, angle: (Number(eng.getVar('HPANG')) || 0) / angK, space: 1, dbl: false, assoc: Number(eng.getVar('HPASSOC') ?? 1) !== 0, layer: null, color: null, transp: null, order: Number(eng.getVar('HPDRAWORDER') ?? 3), style: Number(eng.getVar('HPISLANDDETECTION') ?? 1), origin: null };
  const ids = [], rings = [], seeds = [];
  const props = async () => {
    const nm = await eng.str(t('Desen adı <{v}>: ', { v: S.name }), { def: S.name }), u = eng.opt(nm);
    if (u === 'U' || u === 'USER') { S.name = '_USER'; S.angle = await eng.val(t('Açı: '), { def: S.angle, angle: 'size' }); S.space = await eng.val(t('Aralık: '), { def: 1 }); S.dbl = YES.test((await eng.trailing(t('Çift tarama [Y/N] <N>: '), YN)) || ''); return; }
    if (u === 'S' || u === 'SOLID') { S.name = 'SOLID'; return; }
    S.name = nm.replace(/^[*_.]+/, '').toUpperCase();
    if (!patOf(S.name)) throw new LispError(t('tarama deseni yok: {name}', { name: nm }));
    S.scale = await eng.val(t('Ölçek: '), { def: S.scale }); S.angle = await eng.val(t('Açı: '), { def: S.angle, angle: 'size' });
    if (!(S.scale > 0)) throw new LispError(t('ölçek sıfırdan büyük olmalı'));
  };
  const objects = (list) => { for (const id of list) if (boundaryPathOf(D.items.get(id)?.e)) ids.push(id); else eng.say(t('Nesne kapalı bir sınır değil; atlandı.')); };
  for (;;) {
    if ((ids.length || rings.length) && await eng.scriptEnd()) break;
    const r = await eng.ask(t('İç nokta ya da seçenek: '), { kws: ['Properties', 'Select objects', 'draW boundary', 'remove Boundaries', 'Advanced', 'DRaw order', 'Origin', 'ANnotative', 'hatch COlor', 'LAyer', 'Transparency', 'Undo'] });
    if (r.end) break;
    if (r.p) { const g = findRegionAt(D, r.p[0], r.p[1], { gapTol: Number(eng.getVar('HPGAPTOL')) || 0, nested: true, view: viewOf(eng) }); if (!g) eng.say(t('Kapalı sınır bulunamadı')); else { rings.push(g); seeds.push([r.p[0], r.p[1]]); } continue; }
    if (r.kw === 'Properties') await props();
    else if (r.kw === 'Select objects') objects(await eng.selection());
    else if (r.kw === 'Origin') { const q = await eng.ask(t('Başlangıç noktası: '), { kws: ['Use current origin', 'Set to new', 'Default to boundary extents'] }), p = q.kw === 'Set to new' ? await eng.point() : q.p; if (p) S.origin = xyz(p); }
    else if (r.kw === 'LAyer') { const v = await eng.str(t('Katman: '), { def: '.' }); if (v !== '.') { S.layer = findKey(D.layers, v); if (!S.layer) throw new LispError(t('katman yok: {name}', { name: v })); } }
    else if (r.kw === 'hatch COlor') { const v = await eng.str(t('Renk: '), { def: '.' }), n = Number(v); if (Number.isInteger(n) && n >= 0 && n <= 256) S.color = n; if (await eng.trailing('', /^[_.]*(N|NONE|T)$/i) == null) { /* arka plan rengi istemi yanıtsız */ } }
    else if (r.kw === 'Advanced') { for (;;) { const a = eng.opt(await eng.str(t('Gelişmiş seçenek [Style/Associativity]: '), { def: '' })); if (!a) break; if (/^A/.test(a)) S.assoc = !/^[_.]*(N|H)/i.test(await eng.str(t('İlişkili olsun mu [Y/N]: '), { def: 'Y' })); else if (/^S/.test(a)) { const v = eng.opt(await eng.str(t('Ada algılama [Ignore/Outer/Normal]: '), { def: 'N' })); S.style = /^I/.test(v) ? 2 : /^O/.test(v) ? 1 : 0; } else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'HATCH', tok: a })); } }
    else if (r.kw === 'DRaw order') {
      const v = eng.opt(await eng.str(t('Çizim sırasını girin'), { def: '' })), k = v && [['N', 'DO NOT ASSIGN'], ['B', 'SEND TO BACK'], ['F', 'BRING TO FRONT'], ['H', 'SEND BEHIND BOUNDARY'], ['D', 'BRING IN FRONT OF BOUNDARY']].findIndex(([a, full]) => v === a || v === full);
      if (k === -1) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'HATCH', tok: v }));
      if (v) { S.order = k; eng.setVar('HPDRAWORDER', k); }
    } else if (r.kw === 'Transparency') { const v = await eng.str(t('Saydamlık: '), { def: '.' }); if (v !== '.' && (S.transp = parseTrans(v)) == null) throw new LispError(t('CHPROP: geçersiz değer "{v}"', { v })); }
    else if (r.kw === 'ANnotative') { if (YES.test(await eng.str('', { def: 'N' }))) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'HATCH', tok: r.kw })); }
    else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'HATCH', tok: r.kw }));
  }
  if (!ids.length && !rings.length) { eng.say(t('Taranacak sınır seçilmedi.')); return; }
  const kind = S.name === 'SOLID' ? 'solid' : S.name === '_USER' ? 'user' : 'pattern', scale = kind === 'user' ? S.space : S.scale;
  const res = { kind, pattern: S.name, patternName: S.name, patternObj: kind === 'pattern' ? patOf(S.name) : null, scale, angle: S.angle, double: S.dbl, style: S.style, assoc: S.assoc, separate: false, originMode: S.origin ? 'xy' : 'current', origin: S.origin };
  const paths = [...ids.map((id) => boundaryPathOf(D.items.get(id).e)), ...rings.flatMap((g) => [ringPath(g.outer), ...(S.style === 2 ? [] : g.islands.map(ringPath))])];
  const made = EXT.hatchBuilder?.(ed, { paths, ids, rings: rings.map((g, k) => builderRing(g, seeds[k])), res }) || [{ ...eng.props(), ...hatchFields({ paths, kind, pattern: res.patternObj, scale, angle: S.angle, double: S.dbl, style: S.style, origin: S.origin }) }];
  for (const e of made) { if (S.layer) e.layer = S.layer; if (S.color != null) { e.colorIndex = S.color; delete e.color; } }
  // HPDRAWORDER: ekrandaki -HATCH gibi (varsayılan 3: sınırın arkasına)
  const uids = new Set(made.flatMap((e) => assocUids(e._hassoc))), at = hatchInsertIndex(D.order, [...ids, ...D.order.filter((id) => uids.has(D.items.get(id)?.e?.uid))], S.order), added = made.map(() => newId());
  D.commit(t('Tarama {pattern}', { pattern: S.name }), made.map((after, k) => ({ id: added[k], before: null, after, ...(at >= 0 ? { index: at + k } : {}) })));
  if (S.transp != null) applyValues(D, added, { transp: S.transp });
  if (kind === 'pattern') { eng.setVar('HPNAME', S.name); eng.setVar('HPSCALE', S.scale); eng.setVar('HPANG', S.angle * angK); }
  return added;
}
const patOf = (name) => { try { return EXT.hatchLookup?.(name) || findPattern(name, LIBRARY_PATTERNS); } catch { return null; } };

async function boundary(eng) {
  const D = eng.doc; let n = 0, region = false, islands = true;
  for (;;) {
    if (n && await eng.scriptEnd()) return;
    const r = await eng.ask(t('İç nokta: '), { kws: ['Advanced options'] }); if (r.end) return;
    if (r.kw) {
      for (;;) { const a = eng.opt(await eng.str(t('Gelişmiş seçenek [Boundary set/Island detection/Object type]: '), { def: '' })); if (!a) break; if (/^I/.test(a)) islands = !/^[_.]*(N|H)/i.test(await eng.str(t('Ada algılama [Y/N]: '), { def: 'Y' })); else if (/^O/.test(a)) region = /^[_.]*R/i.test(await eng.str(t('Nesne türü [Region/Polyline]: '), { def: 'P' })); else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'BOUNDARY', tok: a })); }
      if (region) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'BOUNDARY', tok: 'Region' }));
      continue;
    }
    const g = pickRegion(D, r.p[0], r.p[1], viewOf(eng) || [-1e9, -1e9, 1e9, 1e9], { islands, gapTol: Number(eng.getVar('HPGAPTOL')) || 0 });
    if (!g || g.tooMany) { eng.say(t('Kapalı sınır bulunamadı')); continue; }
    const P = regionPolylines(g), mk = (v) => ({ type: 'LWPOLYLINE', ...eng.props(), flag: 1, constantWidth: 0, vertices: v });
    eng.add(t('Sınır'), [mk(P.outer), ...P.islands.map(mk)]); n++;
  }
}

// ------------------------------------------------------------------ DİZİ
async function array(eng) {
  const D = eng.doc, ids = await eng.selection(); if (!ids.length) return;
  const whole = (v) => { if (!Number.isInteger(v)) throw new LispError(t('Tam sayı gerekli.')); return v; };
  const k = eng.opt(await eng.str(t('Dizi türü [Rectangular/Polar] <R>: '), { def: 'R' }));
  if (/^R/.test(k)) {
    const rows = whole(await eng.val(t('Satır sayısı <1>: '), { def: 1 })), cols = whole(await eng.val(t('Sütun sayısı <1>: '), { def: 1 })); let rs = 0, cs = 0;
    if (rows > 1) { const r = await eng.ask(t('Satır aralığı ya da birim hücre: '), { num: true }); if (r.p) { const q = await eng.point(r.p); cs = q[0] - r.p[0]; rs = q[1] - r.p[1]; } else rs = r.n || 0; }
    if (cols > 1 && !cs) cs = await eng.val(t('Sütun aralığı: '));
    const P = rectParams({ rows, cols, rowSpacing: rs, colSpacing: cs, angle: (Number(eng.getVar('SNAPANG')) || 0) }); if (P.error) throw new LispError(P.error);
    const out = createRectArray(D, ids, P, { newId }); if (out.error) throw new LispError(out.error);
    return;
  }
  if (!/^P/.test(k)) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'ARRAY', tok: k }));
  const r = await eng.ask(t('Dizi merkezi: '), { kws: ['Base'] }), base = r.kw ? await eng.point() : null, c = r.p || await eng.point();
  const n0 = await eng.str(t('Öğe sayısı: '), { def: '' }), fill = Math.max(-360, Math.min(360, await eng.val(t('Doldurma açısı <360>: '), { def: 360, angle: 'rot' }))); let n = n0.trim() === '' ? 0 : whole(Number(n0)), step;
  if (n0.trim() === '') { step = await eng.val(t('Öğeler arası açı: '), { angle: 'size' }); if (!step) throw new LispError(t('Öğe sayısı ya da öğeler arası açı gerekli')); step = Math.abs(step) * (fill < 0 ? -1 : 1); n = Math.floor(Math.abs(fill) / Math.abs(step) + 1e-9) + (Math.abs(fill) >= 360 ? 0 : 1); } else if (fill === 0) step = await eng.val(t('Öğeler arası açı: '), { angle: 'size' }); else step = Math.abs(fill) >= 360 ? fill / n : fill / Math.max(1, n - 1);
  if (!(n >= 2) || n * ids.length > 100000) throw new LispError(t('Dizi 2 ile 100000 arasında öğe içermeli'));
  const turn = !/^[_.]*(N|H)/i.test((await eng.trailing(t('Nesneler döndürülsün mü [Y/N] <Y>: '), YN)) || 'Y'), es = ids.map((id) => D.items.get(id)).filter(Boolean);
  // döndürülmeyen dizide baz nokta: verilen, yoksa son seçilen nesnenin kendi noktası (ekrandaki -ARRAY gibi)
  const b = base || refPoint(es.at(-1)?.e) || midBox(es), at = (m) => mul(translate(c[0], c[1]), mul(m, translate(-c[0], -c[1])));
  const ch = [];
  for (let i = 1; i < n; i++) {
    let m = at(rotate(i * step * D2R));
    if (!turn) m = translate(m[0] * b[0] + m[2] * b[1] + m[4] - b[0], m[1] * b[0] + m[3] * b[1] + m[5] - b[1]);
    for (const it of es) { const e = clone(it.e); transformEntity(e, m); freshIdentity(D, e); ch.push({ id: newId(), before: null, after: e }); }
  }
  D.commit(t('Dairesel dizi'), ch); // tek geri alma adımı
}
const midBox = (its) => { const b = [Infinity, Infinity, -Infinity, -Infinity]; for (const { bbox: q } of its) if (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); } return b[0] < Infinity ? [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] : [0, 0]; };

// ------------------------------------------------------------------ ÇİZİM SIRASI / UCS
async function drawOrder(eng) {
  const D = eng.doc, ids = await eng.selection(), k = eng.opt(await eng.str(t('Çizim sırası [Above/Under/Front/Back] <Back>: '), { def: 'B' }));
  const w = /^A/.test(k) ? 'above' : /^U/.test(k) ? 'under' : /^F/.test(k) ? 'front' : 'back', refs = w === 'above' || w === 'under' ? await eng.selection() : [];
  const nx = reorderIds(D.order, ids, w, refs), prev = D.order.slice(); if (!nx || sameOrder(prev, nx)) return;
  D.order = nx.slice(); D.commit(t('Çizim sırası'), [], { undo: () => { D.order = mergeOrder(prev, D.order, D.items); }, redo: () => { D.order = mergeOrder(nx, D.order, D.items); } });
  eng.host.app?.renderer?.request?.();
}
async function ucs(eng) {
  const ed = eng.ed, set = (u) => { ed.ucsPrev = ed.ucs; ed.setUcs(u); }, cur = ed.ucs || { o: [0, 0], a: 0 };
  const r = await eng.ask(t('UCS başlangıcı ya da [World/Previous/Origin/OBject/Z/3point] <World>: '), { kws: ['World', 'Previous', 'New', 'Origin', 'OBject', 'Entity', 'Z', 'X', 'Y', '3point', 'View', 'Named', 'Face', 'ZAxis'] });
  if (r.end || r.kw === 'World') return set(null);
  if (r.kw === 'Previous') return set(ed.ucsPrev ?? null);
  if (r.kw === 'New') return ucs(eng);
  if (r.kw === 'View') return undefined; // plan görünümde ekran düzlemi zaten XY
  if (r.kw === 'Z') { const q = await eng.ask(t('Z ekseni çevresinde dönüş <90>: '), { num: true, base: cur.o, angle: 'rot' }); return set({ o: cur.o, a: cur.a + (q.p ? ang(cur.o, q.p) : (q.n ?? 90) * D2R) }); }
  if (r.kw === 'Origin') { const p = await eng.point(null, t('Yeni başlangıç: ')); return set({ o: [p[0], p[1]], a: cur.a }); }
  if (r.kw === 'OBject' || r.kw === 'Entity') { const s = await pick(eng, t('Nesne seçin: ')), e = s.id != null && eng.doc.items.get(s.id).e; if (e?.type !== 'LINE') throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'UCS', tok: e?.type || r.kw })); let a = e.startPoint, b = e.endPoint; if (Math.hypot(s.p[0] - b.x, s.p[1] - b.y) < Math.hypot(s.p[0] - a.x, s.p[1] - a.y)) [a, b] = [b, a]; return set({ o: [a.x, a.y], a: Math.atan2(b.y - a.y, b.x - a.x) }); }
  if (r.kw && r.kw !== '3point') throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'UCS', tok: r.kw }));
  const o = r.p || await eng.point(null, t('Yeni başlangıç: ')), x = await eng.ask(t('X ekseni üzerinde nokta <kabul>: '), { base: o });
  if (x.p) { if (await eng.scriptEnd()) { /* XY noktası verilmedi */ } else await eng.ask(t('XY düzleminde nokta <kabul>: '), { base: o }); }
  return set({ o: [o[0], o[1]], a: x.p ? ang(o, x.p) : cur.a });
}

// ------------------------------------------------------------------ tablolar
const PURGE_KEY = { B: 'blocks', BLOCKS: 'blocks', LA: 'layers', LAYERS: 'layers', LT: 'linetypes', LTYPES: 'linetypes', ST: 'textStyles', 'TEXT': 'textStyles', S: 'textStyles', STYLES: 'textStyles', TEXTSTYLES: 'textStyles' };
async function purge(eng) {
  const M = modelOf(eng), o = { currentLayer: eng.ed.currentLayer, lead: eng.doc, onRestore: () => refresh(eng) };
  const raw = await eng.str(t('Temizlenecek tür [Blocks/LAyers/LTypes/textSTyles/Zero-length geometry/Empty text/All]: '), { def: 'A' }), k = eng.opt(raw);
  if (/^(Z|ZERO|E|EMPTY|O|ORPHANED)/.test(k)) { const r = /^O/.test(k) ? null : purgeApply(M, {}, { ...o, geometry: true }); eng.say(t('{n} öğe temizlendi.', { n: r?.geometry || 0 })); return; }
  const all = /^(A|ALL)$/.test(k), key = PURGE_KEY[k];
  const pats = (await eng.str(t('Temizlenecek adlar <*>: '), { def: '*' })).split(',').map((s) => s.trim()).filter(Boolean), ask = !/^[_.]*(N|H)/i.test((await eng.trailing(t('Her ad doğrulansın mı [Y/N] <Y>: '), YN)) || 'Y');
  if (!all && !key) { if (/^(D|SH|M|P|MU|TA|V|DG|R|DETAILVIEWSTYLES|SECTIONVIEWSTYLES)/.test(k)) { eng.say(t('{n} öğe temizlendi.', { n: 0 })); return; } throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'PURGE', tok: raw })); }
  const P = purgePreview(M, o).purgeable, sel = {};
  for (const x of all ? Object.keys(P) : [key]) { sel[x] = []; for (const n of P[x]) if (pats.some((p) => glob(p, n))) { if (ask && !YES.test(await eng.str(t('"{name}" temizlensin mi [Y/N] <N>: ', { name: n }), { def: 'N' }))) continue; sel[x].push(n); } }
  const r = purgeApply(M, sel, o); eng.say(t('{n} öğe temizlendi.', { n: r ? Object.values(r.counts).reduce((s, n) => s + n, 0) : 0 })); refresh(eng);
}
async function rename(eng) {
  const D = eng.doc, M = modelOf(eng), raw = await eng.str(t('Yeniden adlandırılacak tür [LAyer/Dimstyle/GRoup]: ')), k = eng.opt(raw);
  const from = await eng.str(t('Eski ad: ')), to = (await eng.str(t('Yeni ad: '))).trim();
  if (/^(LA|LAYER)$/.test(k)) {
    const key = findKey(D.layers, from); if (!key) throw new LispError(t('katman yok: {name}', { name: from }));
    if (!to || /[<>/\\":;?*|=`,]/.test(to)) throw new LispError(t('geçersiz katman adı: {name}', { name: to }));
    const err = layerRenamable(D, key, to); if (err) throw new LispError(err);
    renameLayer({ model: M, active: D, ed: eng.ed, refresh: () => refresh(eng) }, key, to, t('Katmanı yeniden adlandır'));
  } else if (/^(D|DIMSTYLE)$/.test(k)) {
    const was = clone(M._dimStyles), work = { _dimStyles: clone(M._dimStyles) }, S = dsState(work), key = findName(S.tbl, from); if (!key) throw new LispError(errorText('missing'));
    const r = renameStyle(S.tbl, key, to); if (r?.error || r === false) throw new LispError(errorText(r?.error || r) || t('geçersiz ad'));
    if (S.cur === key) S.cur = to; const now = clone(work._dimStyles), set = (v) => { M._dimStyles = clone(v); };
    set(now); D.commit(t('Ölçü stilleri'), renameDimsChanges(D, key, to), { undo: () => set(was), redo: () => set(now) });
  } else if (/^(GR|GROUP)$/.test(k)) renameGroup(M, from, to);
  else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'RENAME', tok: raw }));
}
async function group(eng) {
  const D = eng.doc, k0 = await eng.ask(t('Grup seçeneği [Create/Explode/Order/Add/Remove/REName/Selectable] <Create>: '), { kws: ['?', 'Order', 'Add', 'Remove', 'Explode', 'REName', 'Selectable', 'Create'] }), k = k0.kw || 'Create';
  if (k === '?') { eng.say([...groupsOf(D).values()].map((g) => g.name).join(', ') || t('Grup yok')); return; }
  const nm = await eng.str(t('Grup adı: ')), G = groupsOf(D), need = () => { if (!G.has(gkey(nm))) throw new LispError(t('Grup bulunamadı: {name}', { name: nm })); return G.get(gkey(nm)); };
  try {
    if (k === 'Create') { const desc = await eng.str(t('Grup açıklaması: '), { def: '' }), ids = await eng.selection(); if (!ids.length) return; createGroup(D, { name: nm === '*' ? '' : nm, unnamed: nm === '*', desc, ids }); }
    else if (k === 'Explode') { need(); removeGroups(D, [nm]); }
    else if (k === 'REName') { need(); renameGroup(D, nm, await eng.str(t('Yeni ad: '))); }
    else if (k === 'Add' || k === 'Remove') { const g = need(), sel = new Set(await eng.selection()), ids = k === 'Add' ? [...new Set([...g.ids, ...sel])] : g.ids.filter((id) => !sel.has(id)), was = g.ids; g.ids = ids; D.commit(t('Grup: {name}', { name: g.name }), [], { undo: () => { g.ids = was; }, redo: () => { g.ids = ids; } }); }
    else throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'GROUP', tok: k }));
  } catch (err) { throw err instanceof LispError ? err : new LispError(err.message); }
}
async function ungroup(eng) { const ids = await eng.selection(); if (ids.length) ungroupIds(eng.doc, ids); }

async function dimstyle(eng) {
  const D = eng.doc, M = modelOf(eng), k = eng.opt(await eng.str(t('Ölçü stili seçeneği [Save/Restore/STatus/Variables/Apply/?] <Restore>: '), { def: 'R' }));
  const put = (work, label, ch = []) => { const was = clone(M._dimStyles), now = clone(work._dimStyles), set = (v) => { if (v) M._dimStyles = clone(v); else delete M._dimStyles; eng.host.app?.onDimStyle?.(); }; set(now); D.commit(label, ch, { undo: () => set(was), redo: () => set(now) }); };
  dsState(M);
  if (k === '?') { await eng.str('*', { def: '*' }); eng.say(Object.keys(dsState(M).tbl).join(', ')); return; }
  if (/^(ST|V)/.test(k)) { const e = effectiveStyle(M); eng.say(Object.keys(e).map((n) => `${n} = ${JSON.stringify(e[n])}`).join('\n')); if (/^V/.test(k)) await eng.str('', { def: '' }); return; }
  if (/^A/.test(k)) { const ids = eng.unlocked(await eng.selection()).filter((id) => D.items.get(id)?.e.type === 'DIMENSION'), ch = D === M ? applyCurrentChanges(D, ids, { units: M.units }) : applyCurrentChanges({ ...M, items: D.items, _dimStyles: M._dimStyles }, ids, { units: M.units }); if (ch.length) D.commit(t('Ölçü stilini uygula'), ch); return; }
  const work = { _dimStyles: clone(M._dimStyles) }, S = dsState(work), nm = await eng.str(t('Ölçü stili adı: '), { def: '' });
  if (/^R/.test(k)) {
    let to = nm;
    if (nm === '') { const s = await pick(eng, t('Ölçü seçin: ')); to = s.id != null ? D.items.get(s.id).e.styleName || '' : ''; }
    if (!findName(S.tbl, to) || !setCurrent(work, to)) throw new LispError(errorText('missing'));
    put(work, t('Geçerli ölçü stili')); return;
  }
  if (!/^(S|AN)/.test(k)) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'DIMSTYLE', tok: k }));
  const old = findName(S.tbl, nm), err = old ? null : nameError(S.tbl, nm); if (err) throw new LispError(errorText(err));
  if (old && !YES.test((await eng.trailing(t('"{name}" var; yeniden tanımlansın mı [Y/N] <N>: ', { name: old }), YN)) || '')) return;
  const name = old || nm; S.tbl[name] = normalizeStyle({ ...effectiveStyle(M), desc: S.tbl[old]?.desc || '' }, name); S.cur = name; S.ovr = {};
  put(work, t('Ölçü stilini kaydet'));
}

async function attsync(eng) {
  const D = eng.doc, M = modelOf(eng), r = await eng.ask(t('Blok seçeneği [?/Name/Select] <Select>: '), { kws: ['?', 'Name', 'Select'] }); let names;
  if (r.kw === '?') { eng.say([...M.blocks.keys()].filter((n) => attdefList(M.blocks.get(n)).length).join(', ')); return; }
  if (r.kw === 'Name') { const nm = await eng.str(t('Blok adı: ')); names = [...M.blocks.keys()].filter((n) => nm.split(',').some((p) => glob(p.trim(), n))); if (!names.length) throw new LispError(t('blok bulunamadı: {name}', { name: nm })); }
  else { const s = await pick(eng, t('Blok seçin: '), { types: ['INSERT'] }), e = s.id != null && D.items.get(s.id).e; if (e?.type !== 'INSERT') { eng.say(t('Seçilen noktada nesne yok.')); return; } if (/^[_.]*(N|H)/i.test((await eng.trailing(t('"{name}" eşitlensin mi [Y/N] <Y>: ', { name: e.name }), YN)) || 'Y')) return; names = [e.name]; }
  const per = syncAllChanges(M, names); if (!per.size) return;
  commitBlocks(D, t('Öznitelikleri eşitle'), [], per.get(D) || [], { model: M, linked: per }); eng.say(tn('ATTSYNC: {n} ekleme eşitlendi', [...per.values()].reduce((s, c) => s + c.length, 0)));
}
async function attdef(eng) {
  let fl = Number(eng.getVar('AFLAGS')) || 0; const M = { I: 1, C: 2, V: 4, P: 8, L: 16, M: 32 };
  for (;;) { const k = eng.opt(await eng.str(t('Öznitelik kipi [Invisible/Constant/Verify/Preset/Lock position]: '), { def: '' })); if (!k) break; if (!M[k[0]]) throw new LispError(t('{name}: betikte desteklenmeyen seçenek "{tok}"', { name: 'ATTDEF', tok: k })); fl ^= M[k[0]]; }
  const tag = await eng.str(t('Etiket: ')), pr = fl & 2 ? '' : await eng.line(t('İstem: ')), val = await eng.line(t('Varsayılan değer: '));
  const J = { L: [0, 0], C: [1, 0], R: [2, 0], M: [4, 0], TL: [0, 3], TC: [1, 3], TR: [2, 3], ML: [0, 2], MC: [1, 2], MR: [2, 2], BL: [0, 1], BC: [1, 1], BR: [2, 1] };
  let p = null, j = J.L, style = String(eng.getVar('TEXTSTYLE') || 'Standard');
  while (!p) { const r = await eng.ask(t('Başlangıç noktası: '), { kws: ['Justify', 'Style', ...Object.keys(J)], exact: true }); if (r.end) return; if (r.p) p = r.p; else if (r.kw === 'Style') style = await eng.str(t('Yazı stili: ')); else { const q = r.kw === 'Justify' ? eng.opt(await eng.str(t('Yaslama: '))) : r.kw; if (!J[q]) throw new LispError(t('TEXT: bilinmeyen yaslama "{tok}"', { tok: q })); j = J[q]; } }
  const fixed = eng.doc.textStyles?.get(style.toUpperCase())?.fixedHeight, h = fixed > 0 ? fixed : await eng.val(t('Yükseklik: '), { base: p, def: Number(eng.getVar('TEXTSIZE')) || 2.5 }), a = await eng.ask(t('Açı: '), { base: p, num: true, angle: 'dir' });
  let e; try { e = makeAttdef({ tag, prompt: pr, value: val, modes: { invisible: !!(fl & 1), constant: !!(fl & 2), verify: !!(fl & 4), preset: !!(fl & 8) }, lockPosition: !!(fl & 16), pt: p, height: h, rotation: a.p ? ang(p, a.p) : (a.n || 0) * D2R, halign: j[0], valign: j[1], styleName: style, ...eng.props() }); } catch (err) { throw new LispError(err.message); }
  eng.add(t('Öznitelik tanımı'), [{ ...eng.props(), ...e }]);
}

const many = (fn, ...names) => Object.fromEntries(names.map((n) => [n, fn]));
export const SCRIPT_CMDS2 = {
  ...many(trimExtend, 'TRIM', 'TR', 'EXTEND', 'EX'), ...many(offset, 'OFFSET', 'O'), ...many(explode, 'EXPLODE', 'X'), ...many(matchprop, 'MATCHPROP', 'MA', 'PAINTER'),
  ...many(donutCmd, 'DONUT', 'DO', 'DOUGHNUT'), ...many(solid, 'SOLID', 'SO'), ...many(poly3d, '3DPOLY', '3P'), ...many(leader, 'LEADER', 'LEAD'),
  ...many(dimension, 'DIMLINEAR', 'DLI', 'DIMLIN', 'DIMALIGNED', 'DAL', 'DIMALI'), ...many(dimedit, 'DIMEDIT', 'DED', 'DIMED'),
  ...many(hatch, 'HATCH', 'BHATCH', 'BH', 'H'), ...many(boundary, 'BOUNDARY', 'BO', 'BPOLY'), ...many(array, 'ARRAY', 'AR'),
  ...many(drawOrder, 'DRAWORDER', 'DR'), UCS: ucs, ...many(purge, 'PURGE', 'PU'), ...many(rename, 'RENAME', 'REN'), ...many(group, 'GROUP', 'G'), UNGROUP: ungroup,
  ...many(dimstyle, 'DIMSTYLE', 'DST'), ATTSYNC: attsync, ATTDEF: attdef,
  ...scriptCmds3((...a) => pick(...a)),
  FILL: async (eng) => { await eng.str(t('Dolgu kipi [ON/OFF]: '), { def: '' }); }, // dolgular her zaman çizilir
  VIEWRES: async (eng) => { await eng.str(t('Hızlı yakınlaştırma [Y/N]: '), { def: 'Y' }); await eng.str(t('Daire yakınlaştırma oranı: '), { def: '' }); }, // görüntü çözünürlüğü kendiliğinden ayarlanır; değer kullanılmaz
};
