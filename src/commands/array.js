// Ü1.10 — ARRAY / ARRAYRECT / ARRAYPATH / ARRAYPOLAR (AutoCAD istem sırası). Tablo: docs/features/komut-esligi.md
//   Enter array type [Rectangular/PAth/POlar] <Rectangular>:
//   Dikdörtgen: [ASsociative/Base point/COUnt/Spacing/COLumns/Rows/eXit] <eXit>
//   Yol:        Select path curve → [ASsociative/Method/Base point/Tangent direction/Items/Rows/Align items/eXit] <eXit>
//   Polar:      Specify center point [Base point] → [ASsociative/Base point/Items/Angle between/Fill angle/ROWs/ROTate items/eXit] <eXit>
// 2B çizim: Levels ve Z direction yoktur. İlişkili dizi yalnız dikdörtgendir (MINSERT / VC_ARRAY bloğu, src/arrays.js).
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv, sv } from '../cmdvars.js';
import { linePath, drawLabel, fmt, newId } from '../editor.js';
import { apply, translate, rotate, mul } from '../geometry.js';
import { rectParams, rectOffsets, createRectArray, PATH_TYPES, pathModel, reversePath, pathPoint, pathArrayItems, createPathArray, MAX_ARRAY_ENTITIES } from '../arrays.js';
import { ang, dist } from '../cmdgeom.js';
import { D2R, msg, ucsA, distOpts, showSel, clearSel } from './util.js';
import { forView } from '../infline.js'; // XLINE / RAY

const PREVIEW_ITEMS = 400; // önizlemede çizilen en çok öğe
const round3 = (v) => +(+v).toPrecision(3);
const yesNo = (b) => (b ? t('Evet') : t('Hayır'));

/** Dünya koordinatlı ilkelleri (prims) matris listesine göre çizer */
export function drawPrims(ctx, r, prims, mats) {
  ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.85)'; ctx.lineWidth = 1;
  const path = new Path2D();
  let budget = 250000;
  for (const m of mats) {
    for (const p of forView(prims, r, m)) {
      const rings = p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : [];
      for (const rg of rings) {
        for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) {
          const [wx, wy] = apply(m, rg[i], rg[i + 1]); const [x, y] = r.toScreen(wx, wy);
          i ? path.lineTo(x, y) : path.moveTo(x, y);
        }
        if (p.closed && rg.length >= 4) path.closePath();
      }
      if (p.t === 'text') { const [wx, wy] = apply(m, p.x, p.y); const [x, y] = r.toScreen(wx, wy); path.moveTo(x, y); path.lineTo(x + Math.max(4, p.str.length * p.h * 0.6 * r.view.s), y); }
    }
    if (budget <= 0) break;
  }
  ctx.stroke(path); ctx.restore();
}
/** Nesnelerin birleşik kutusu */
export function unionBox(doc, ids) {
  let b = null;
  for (const id of ids) { const x = doc.items.get(id)?.bbox; if (x) b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : [...x]; }
  return b;
}
/** Kaynakların ortak katmanı; karışıksa geçerli katman (ilişkili dizi INSERT'i bu katmana yerleşir) */
export function commonOr(doc, ids, fallback) {
  const L = ids.map((id) => doc.items.get(id)?.e.layer);
  return L.every((x) => x === L[0]) ? L[0] : fallback;
}

/** Dizi türlerinin ortak istemleri */
function common(ed, get, title, st, options) {
  const ask = (text, opts) => prompt(ed, get(), text, { title, ...opts });
  const count = (text, def, set) => ask(text, { inputKind: 'int', default: def, onValue: (n) => { if (!(n >= 1 && n <= 32767)) { msg(ed, t('Adet en az 1 olmalı'), true); return true; } set(n); return true; } });
  /** Aralık (eksi: ters yön); Toplam: ilk ve son arasındaki uzaklık. n: adet */
  const spacing = (text, def, n, total, set) => ask(text, { ...distOpts(ed, get(), { title, default: def, onValue: (v) => { if (!v && n > 1) { msg(ed, t('Aralık sıfır olamaz'), true); return true; } set(v); return true; } }), keywords: total ? [KW.total] : [],
    onKeyword: () => ask(total, distOpts(ed, get(), { title, default: def * Math.max(1, n - 1), onValue: (v) => { if (!v && n > 1) { msg(ed, t('Aralık sıfır olamaz'), true); return true; } set(n > 1 ? v / (n - 1) : v); return true; } })) });
  const rows = () => count(t('Satır sayısını girin'), st.rows, (n) => spacing(t('Satırlar arasındaki mesafeyi belirtin'), st.rowSp, n, t('İlk ve son satır arasındaki toplam mesafeyi belirtin'), (d) => { st.rows = n; st.rowSp = d; options(); }));
  return { ask, count, spacing, rows };
}

/** ARRAY / AR: tür seçimi (ARRAYTYPE) → ilgili komut */
export function arrayTool(ed) {
  const CMD = { rectangular: ['ARRAYRECT', 0], path: ['ARRAYPATH', 1], polar: ['ARRAYPOLAR', 2] };
  return promptTool(ed, {
    start(tl) {
      prompt(ed, tl, t('Dizi türünü girin'), { title: t('DİZİ'), or: false, inputKind: 'keyword', keywords: [KW.rectangular, KW.path, KW.polar], default: ['rectangular', 'path', 'polar'][gv(ed, 'ARRAYTYPE')],
        onKeyword: (id) => { sv(ed, 'ARRAYTYPE', CMD[id][1]); ed.run(CMD[id][0]); ed.lastCommand = 'array'; } });
    },
  });
}

// ==================== ARRAYRECT ====================
export function arrayRectTool(ed) {
  const title = t('DİKDÖRTGEN DİZİ'), doc = ed.doc, ids = [...ed.sel];
  const st = { rows: 3, cols: 4, ...(ed.app._arrRect || {}), base: null };
  const bb = unionBox(doc, ids) || [0, 0, 1, 1], w = bb[2] - bb[0], h = bb[3] - bb[1], s = Math.max(w, h) || 1;
  st.colSp = round3((w || s) * 1.5); st.rowSp = round3((h || s) * 1.5); // AutoCAD: nesne boyunun 1,5 katı
  const prims = ids.flatMap((id) => doc.items.get(id)?.prims || []);
  const params = () => rectParams({ rows: st.rows, cols: st.cols, rowSpacing: st.rowSp, colSpacing: st.colSp, angle: ucsA(ed) });
  const assoc = () => gv(ed, 'ARRAYASSOCIATIVITY') === 1;
  let tl;
  const q = common(ed, () => tl, title, st, options);
  function options() {
    ed.r.request?.();
    q.ask(t('Diziyi düzenlemek için seçenek girin'), { inputKind: 'keyword', default: 'exit', keywords: [KW.associative, KW.basePoint, KW.count, KW.spacing, KW.columns, KW.rows, KW.aExit], onKeyword: option });
  }
  function option(id) {
    const colText = t('Sütunlar arasındaki mesafeyi belirtin'), rowText = t('Satırlar arasındaki mesafeyi belirtin');
    if (id === 'exit') create();
    else if (id === 'associative') q.ask(t('İlişkili dizi oluşturulsun mu?'), { inputKind: 'keyword', keywords: [KW.yes, KW.no], default: assoc() ? 'yes' : 'no', onKeyword: (k) => { sv(ed, 'ARRAYASSOCIATIVITY', k === 'yes' ? 1 : 0); options(); } });
    else if (id === 'base') q.ask(t('Baz noktasını belirtin'), { onPoint: (p) => { st.base = p; options(); }, onEnter: options });
    else if (id === 'count') q.count(t('Sütun sayısını girin'), st.cols, (c) => q.count(t('Satır sayısını girin'), st.rows, (r) => { st.cols = c; st.rows = r; options(); }));
    else if (id === 'spacing') q.ask(colText, { ...distOpts(ed, tl, { title, default: st.colSp, onValue: (c) => { if (!c && st.cols > 1) { msg(ed, t('Aralık sıfır olamaz'), true); return true; } q.spacing(rowText, st.rowSp, st.rows, null, (r) => { if (c) st.colSp = c; if (r) st.rowSp = r; options(); }); return true; } }), keywords: [KW.unitCell],
      onKeyword: () => q.ask(t('Birim hücrenin ilk köşesini belirtin'), { onPoint: (a) => { tl.from = a; q.ask(t('Karşı köşeyi belirtin'), { onPoint: (b) => {
        const u = ed.toU(a), v = ed.toU(b), [c, r] = [0, 1].map((k) => (Math.abs(v[k] - u[k]) <= 1e-12 * Math.max(Math.abs(u[k]), Math.abs(v[k])) ? 0 : v[k] - u[k]));
        if ((!c && st.cols > 1) || (!r && st.rows > 1)) { msg(ed, t('Aralık sıfır olamaz'), true); return; } // eski aralık sessizce kalmasın
        tl.from = null; if (c) st.colSp = c; if (r) st.rowSp = r; options();
      } }); } }) });
    else if (id === 'columns') q.count(t('Sütun sayısını girin'), st.cols, (n) => q.spacing(colText, st.colSp, n, t('İlk ve son sütun arasındaki toplam mesafeyi belirtin'), (d) => { st.cols = n; st.colSp = d; options(); }));
    else q.rows();
  }
  function create() {
    const p = params();
    if (p.error) { msg(ed, p.error, true); options(); return; }
    if (p.rows * p.cols * ids.length > MAX_ARRAY_ENTITIES) { msg(ed, t('Dizi çok büyük'), true); options(); return; }
    ed.app._arrRect = { ...(ed.app._arrRect || { angle: 0 }), rows: p.rows, cols: p.cols, assoc: assoc() };
    if (p.rows * p.cols < 2) { ed.finishTool(); return; }
    const a = assoc(), r = createRectArray(doc, ids, p, { assoc: a, base: st.base, newId, layer: commonOr(doc, ids, ed.newEntityProps().layer), colorIndex: 256 });
    if (r.error) { msg(ed, r.error, true); return; }
    if (a) showSel(ed, [r.insertId]); else clearSel(ed);
    ed.finishTool(t('Dizi: {rows} satır × {cols} sütun ({a})', { rows: p.rows, cols: p.cols, a: a ? t('ilişkili') : t('ayrı nesneler') }));
  }
  return promptTool(ed, {
    from: null, base: () => tl.from,
    start(tt) { tl = tt; msg(ed, t('Tür = {type}  İlişkili = {a}', { type: t('Dikdörtgen'), a: yesNo(assoc()) })); options(); },
    preview(ctx, r) { const p = params(); if (!p.error) drawPrims(ctx, r, prims, rectOffsets(p).slice(0, PREVIEW_ITEMS).map((o) => translate(o.d[0], o.d[1]))); },
  });
}

/** Yol ve polar dizide ilişkili seçenek: oluşturulan diziler ayrı nesnelerdir */
const noAssoc = (ed, back) => { msg(ed, t('Yol ve polar diziler ayrı nesneler olarak oluşturulur (ilişkili dizi yalnız dikdörtgendir)'), true); back(); };

// ==================== ARRAYPATH ====================
export function arrayPathTool(ed) {
  const title = t('YOL DİZİSİ'), doc = ed.doc, src = [...ed.sel];
  const st = (ed.app._arrPath ||= {}); // son değerler (oturum)
  for (const [k, v] of Object.entries({ method: 'divide', count: 5, limit: 0, spacing: 0, align: true })) st[k] ??= v;
  Object.assign(st, { rows: 1, rowSp: 0 });
  const S = { P: null, ids: src, bp: null, ref: null, prims: [] };
  let tl;
  const q = common(ed, () => tl, title, st, options);
  /** Yerleşim: yol boyunca öğeler × satırlar (satırlar yola dik, sola doğru) */
  function layout() {
    const L = pathArrayItems(S.P, { method: st.method, count: st.method === 'divide' ? st.count : st.limit, spacing: st.spacing, align: st.align, base: S.bp, refAngle: S.ref });
    if (!L) return null;
    const items = [];
    for (let j = 0; j < st.rows; j++) for (const it of L.items) items.push(j ? { ...it, m: mul(translate(-Math.sin(it.angle) * j * st.rowSp, Math.cos(it.angle) * j * st.rowSp), it.m) } : it);
    return { ...L, items };
  }
  const select = () => q.ask(t('Yol eğrisini seçin'), { inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => PATH_TYPES.includes(it.e.type) && !src.includes(it.id));
    let P = id != null ? pathModel(doc.items.get(id).e) : null;
    if (!P) { msg(ed, t('Yol olarak çizgi, yay, daire, polyline, spline ya da elips seçin (dizilecek nesneler yol olamaz)'), true); return; }
    // AutoCAD: dizi, yolun seçime yakın ucundan başlar
    if (!P.closed) { const a = pathPoint(P, 0), b = pathPoint(P, P.length); if (dist(p, [b.x, b.y]) < dist(p, [a.x, a.y])) P = reversePath(P); }
    S.P = P; S.prims = S.ids.flatMap((x) => doc.items.get(x)?.prims || []);
    const b = unionBox(doc, S.ids) || [0, 0, 1, 1], size = Math.max(b[2] - b[0], b[3] - b[1]);
    if (!(st.spacing > 0) || st.spacing >= P.length) st.spacing = round3(Math.max(size, P.length / 10) * 1.5) || 1;
    st.rowSp = round3(size * 1.5) || 1;
    options();
  } });
  function options() {
    const L = layout();
    ed.r.request?.();
    q.ask(t('Diziyi düzenlemek için seçenek girin'), { title: `${title} (${L ? t('{n} öğe, aralık {d}', { n: L.count, d: fmt(L.spacing) }) : '—'})`, inputKind: 'keyword', default: 'exit', keywords: [KW.associative, KW.aMethod, KW.basePoint, KW.tangent, KW.items, KW.rows, KW.alignItems, KW.aExit], onKeyword: option });
  }
  function option(id) {
    if (id === 'exit') create();
    else if (id === 'associative') noAssoc(ed, options);
    else if (id === 'method') q.ask(t('Yol yöntemini girin'), { or: false, inputKind: 'keyword', keywords: [KW.divide, KW.measure], default: st.method, onKeyword: (k) => { st.method = k; options(); } });
    else if (id === 'base') q.ask(t('Baz noktasını belirtin'), { defaultText: t('yol eğrisinin ucu'), onPoint: (p) => { S.bp = p; options(); }, onEnter: () => { S.bp = null; options(); } });
    else if (id === 'tangent') q.ask(t('Teğet vektörünün ilk noktasını belirtin'), { onEnter: () => { S.ref = null; options(); }, onPoint: (a) => { tl.from = a; q.ask(t('Teğet vektörünün ikinci noktasını belirtin'), { onPoint: (b) => { if (!(dist(a, b) > 0)) return; tl.from = null; S.ref = ang(a, b); options(); } }); } });
    else if (id === 'items') items();
    else if (id === 'rows') q.rows();
    else q.ask(t('Öğeler yola hizalansın mı?'), { inputKind: 'keyword', keywords: [KW.yes, KW.no], default: st.align ? 'yes' : 'no', onKeyword: (k) => { st.align = k === 'yes'; options(); } });
  }
  function items() {
    if (st.method === 'divide') { q.count(t('Yol boyunca öğe sayısını girin'), st.count, (n) => { st.count = n; options(); }); return; }
    q.ask(t('Yol boyunca öğeler arasındaki mesafeyi belirtin'), distOpts(ed, tl, { title, positive: true, default: st.spacing, onValue: (d) => {
      st.spacing = d; const max = pathArrayItems(S.P, { method: 'measure', spacing: d }).fit;
      msg(ed, t('En çok öğe = {n}', { n: max }));
      q.ask(t('Öğe sayısını belirtin'), { inputKind: 'int', keywords: [KW.fillPath], default: max, onKeyword: () => { st.limit = 0; options(); }, onValue: (n) => { if (!(n >= 1 && n <= max)) { msg(ed, t('1 ile {n} arasında bir sayı girin', { n: max }), true); return true; } st.limit = n === max ? 0 : n; options(); return true; } });
      return true;
    } }));
  }
  function create() {
    const L = layout();
    if (!L || L.items.length < 2) { msg(ed, t('Yalnız 1 öğe sığıyor — adedi artırın ya da aralığı yol uzunluğundan ({length}) küçük girin', { length: fmt(S.P.length) }), true); options(); return; }
    const r = createPathArray(doc, S.ids, L, { newId });
    if (r.error) { msg(ed, r.error, true); options(); return; }
    clearSel(ed);
    ed.finishTool(t('Yol dizisi: {count} öğe, aralık {spacing} — {length} yeni nesne{v}', { count: L.items.length, spacing: fmt(L.spacing), length: r.ids.length, v: r.moved ? t(' (kaynaklar ilk öğe konumuna alındı)') : '' }));
  }
  return promptTool(ed, {
    from: null, base: () => tl.from,
    start(tt) { tl = tt; msg(ed, t('Tür = {type}  İlişkili = {a}', { type: t('Yol'), a: yesNo(false) })); select(); },
    preview(ctx, r, c) {
      if (tl.from) linePath(ctx, r, [tl.from, c]);
      const L = S.P && layout();
      if (!L) return;
      ctx.save(); ctx.strokeStyle = 'rgba(0,200,255,.55)'; ctx.lineWidth = 3;
      const n = Math.min(600, Math.max(32, S.P.segs.length * 16));
      linePath(ctx, r, Array.from({ length: n + 1 }, (_, i) => { const k = pathPoint(S.P, Math.min((S.P.length * i) / n, S.P.length)); return [k.x, k.y]; })); ctx.restore();
      drawPrims(ctx, r, S.prims, L.items.slice(0, PREVIEW_ITEMS).map((it) => it.m));
    },
  });
}

// ==================== ARRAYPOLAR ====================
export function arrayPolarTool(ed) {
  const title = t('DAİRESEL DİZİ'), doc = ed.doc, ids = [...ed.sel];
  const st = (ed.app._arrPolar ||= {}); // son değerler (oturum)
  for (const [k, v] of Object.entries({ n: 6, fill: 360, rot: true })) st[k] ??= v;
  Object.assign(st, { rows: 1, rowSp: 0 });
  const prims = ids.flatMap((id) => doc.items.get(id)?.prims || []);
  const bb = unionBox(doc, ids) || [0, 0, 0, 0], S = { c: null, bp: null };
  st.rowSp = round3(Math.max(bb[2] - bb[0], bb[3] - bb[1]) * 1.5) || 1;
  const base = () => S.bp || [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2];
  const full = () => Math.abs(Math.abs(st.fill) - 360) < 1e-9;
  const step = () => (st.n < 2 ? 0 : full() ? st.fill / st.n : st.fill / (st.n - 1));
  let tl;
  const q = common(ed, () => tl, title, st, options);
  const atCenter = (c) => { const b = base(); return dist(c, b) <= 1e-9 * Math.max(1, Math.hypot(...b), Math.hypot(...c)); };
  /** Öğe matrisleri: merkez etrafında döndürme (öğeleri döndür kapalıysa yalnız taşıma); satırlar merkezden dışa */
  function layout(c = S.c) {
    const b = base(), d = dist(c, b), a0 = ucsA(ed), items = [];
    const u = atCenter(c) ? [Math.cos(a0), Math.sin(a0)] : [(b[0] - c[0]) / d, (b[1] - c[1]) / d]; // baz merkezdeyse yön yok: satırlar UCS X boyunca dışa
    for (let j = 0; j < st.rows; j++) for (let i = 0; i < st.n; i++) {
      const R = mul(translate(c[0], c[1]), mul(rotate(step() * D2R * i), translate(-c[0] + u[0] * j * st.rowSp, -c[1] + u[1] * j * st.rowSp)));
      if (st.rot) { items.push({ m: i || j ? R : translate(0, 0) }); continue; }
      const p = apply(R, b[0], b[1]); items.push({ m: translate(p[0] - b[0], p[1] - b[1]) });
    }
    return { items };
  }
  const center = () => q.ask(t('Dizinin merkez noktasını belirtin'), { keywords: [KW.basePoint], onPoint: (p) => { S.c = p; options(); }, onKeyword: () => askBase(center) });
  const askBase = (back) => q.ask(t('Baz noktasını belirtin'), { onPoint: (p) => { S.bp = p; back(); }, onEnter: back });
  function options() {
    ed.r.request?.();
    q.ask(t('Diziyi düzenlemek için seçenek girin'), { title: `${title} (${t('{n} öğe, {a}°', { n: st.n, a: fmt(st.fill) })})`, inputKind: 'keyword', default: 'exit', keywords: [KW.associative, KW.basePoint, KW.items, KW.between, KW.fillAngle, KW.polarRows, KW.rotateItems, KW.aExit], onKeyword: option });
  }
  const between = (n) => q.ask(t('Öğeler arasındaki açıyı belirtin'), { inputKind: 'angle', angle: 'rot', default: +fmtDeg(step()), onValue: (a) => { if (!a || Math.abs(a * (n - 1)) >= 360) { msg(ed, t('Açı 0 olamaz ve toplam 360 dereceyi aşamaz'), true); return true; } st.n = n; st.fill = Math.abs(Math.abs(a) * n - 360) < 1e-6 ? Math.sign(a) * 360 : a * (n - 1); options(); return true; } });
  function option(id) {
    if (id === 'exit') create();
    else if (id === 'associative') noAssoc(ed, options);
    else if (id === 'base') askBase(options);
    else if (id === 'items') q.count(t('Dizideki öğe sayısını girin'), st.n, (n) => { st.n = n; options(); });
    else if (id === 'between') between(st.n);
    else if (id === 'fill') q.ask(t('Doldurulacak açıyı belirtin (+ saat yönünün tersi, − saat yönü)'), { inputKind: 'angle', angle: 'size', default: st.fill, onValue: (a) => { if (!a || Math.abs(a) > 360) { msg(ed, t('Açı 0 ile ±360 arasında olmalı.'), true); return true; } st.fill = a; options(); return true; } });
    else if (id === 'rows') q.rows();
    else q.ask(t('Dizilen öğeler döndürülsün mü?'), { inputKind: 'keyword', keywords: [KW.yes, KW.no], default: st.rot ? 'yes' : 'no', onKeyword: (k) => { st.rot = k === 'yes'; options(); } });
  }
  function create() {
    const L = layout();
    if (L.items.length < 2) { ed.finishTool(); return; }
    if (!st.rot && st.n > 1 && atCenter(S.c)) { msg(ed, t('Baz noktası dizinin merkezinde ve öğeler döndürülmüyor: kopyalar üst üste binerdi. Başka bir baz noktası seçin ya da öğeleri döndürün'), true); options(); return; }
    const r = createPathArray(doc, ids, L, { newId, label: t('Dairesel dizi {n}', { n: L.items.length }) });
    if (r.error) { msg(ed, r.error, true); options(); return; }
    clearSel(ed);
    ed.finishTool(t('{n} öğeli dairesel dizi ({fillDeg}°) — {length} yeni nesne', { n: L.items.length, fillDeg: fmt(st.fill, 1), length: r.ids.length }));
  }
  return promptTool(ed, {
    base: () => S.c,
    start(tt) { tl = tt; msg(ed, t('Tür = {type}  İlişkili = {a}', { type: t('Polar'), a: yesNo(false) })); center(); },
    preview(ctx, r, c) {
      const L = layout(S.c || c);
      drawPrims(ctx, r, prims, L.items.slice(0, PREVIEW_ITEMS).map((it) => it.m));
      if (S.c && L.items.length > PREVIEW_ITEMS) drawLabel(ctx, r, S.c, t('… önizlemede ilk {PREVIEW_ITEMS} öğe', { PREVIEW_ITEMS }));
    },
  });
}
const fmtDeg = (a) => a.toFixed(6);
