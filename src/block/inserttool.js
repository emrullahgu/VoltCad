// r6-blok — Blok yerleştirme aracı: INSERT / Bloklar paleti / Tasarım Merkezi, -INSERT ve MINSERT aynı aracı kullanır.
// İstemler AutoCAD biçimindedir: ekleme noktası [Taban/Ölçek/X/Y/Z/Döndür] → X, Y (Z) ölçeği → açı → (dizi) → öznitelikler.
// Yerleştirmenin kendisi (planInsert + commit) çağırandadır (opts.place). Belge: docs/features/blocks.md
import { t, tn, parseNum } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { mul, translate, rotate, scale, apply, tess, newTessPass, I } from '../geometry.js';
import { angOpts, D2R, msg, ucsA } from '../commands/util.js';
import { gv } from '../cmdvars.js';
import { forView } from '../infline.js'; // XLINE / RAY
import { uAngleIn } from '../units.js';
import { getHost } from '../ext-api.js';
import { attdefList, planInsert, insertMatrix } from './core.js';

const K = {
  base: { key: 'Basepoint', tr: 'Baz noktası', id: 'base', alias: ['T', 'Taban', 'Taban noktası'] }, scale: { key: 'Scale', tr: 'Ölçek' }, x: { key: 'X' }, y: { key: 'Y' }, z: { key: 'Z' },
  rotate: { key: 'Rotate', tr: 'Döndür' }, corner: { key: 'Corner', tr: 'Köşe' }, xyz: { key: 'XYZ' },
};
export const INSERT_KW_SETS = [[K.base, K.scale, K.x, K.y, K.z, K.rotate], [K.corner, K.xyz]];

/** Eklerken sorulacak öznitelikler (ATTREQ = 0 ise hiçbiri). Ön ayarlı olanlar yalnız pencerede sorulur (AutoCAD) */
export function askedAttdefs(ed, blk, { dialog = false } = {}) {
  if (gv(ed, 'ATTREQ') === 0) return [];
  return attdefList(blk).filter((a) => !a.modes.constant && (dialog || !a.modes.preset));
}

/** Öznitelik değerleri penceresi (ATTDIA = 1) → {ETİKET: değer} | null (vazgeçildi) */
export function attributeDialog(name, defs, values = {}) {
  const H = getHost(), { h } = H;
  const v = Object.fromEntries(defs.map((d) => [d.tag, values[d.tag] ?? d.value]));
  return Promise.resolve(H.openDlg((f, resolve, close) => {
    f.append(
      h('h2', {}, t('Öznitelik değerleri — {name}', { name })),
      h('div', { style: 'overflow:auto;max-height:60vh' }, ...defs.map((d, i) => h('label', { class: 'row', style: 'gap:6px;align-items:center;margin:3px 0' },
        h('span', { style: 'min-width:14em', title: d.tag }, (d.prompt || d.tag) + (d.modes.verify ? ' ✓' : '')),
        h('input', { type: 'text', value: v[d.tag], autofocus: i === 0, style: 'width:20em', oninput: (e) => { v[d.tag] = e.target.value; } })))),
      defs.some((d) => d.modes.verify) ? h('p', { class: 'muted', style: 'font-size:11px' }, t('✓: "Doğrula" kipli öznitelik — değeri kaydetmeden önce denetleyin.')) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ ok: true }); close(); } }, t('Tamam'))));
  })).then((r) => (r ? v : null));
}

/** Komut satırında öznitelik sorma: her tanımın istemi sırayla, sonra "Doğrula" kipli olanlar yeniden. done(değerler) */
export function promptAttributes(ed, tl, title, defs, done, values = {}) {
  const out = {};
  const list = [...defs, ...defs.filter((d) => d.modes.verify).map((d) => ({ ...d, again: true }))];
  const step = (i) => {
    if (i >= list.length) { done(out); return; }
    const d = list[i], def = d.again ? out[d.tag] : values[d.tag] ?? d.value;
    const set = (v) => { out[d.tag] = v; step(i + 1); };
    prompt(ed, tl, d.again ? t('Doğrulayın: {prompt}', { prompt: d.prompt || d.tag }) : d.prompt || d.tag, { title, inputKind: 'string', spaces: true, defaultText: def || undefined, onValue: set, onEnter: () => set(def || '') });
  };
  step(0);
}

const stroke = (ctx, r, prims, m, line = null) => {
  ctx.save(); ctx.strokeStyle = 'rgba(80,200,255,.85)'; ctx.lineWidth = 1;
  const path = new Path2D();
  let budget = 120000;
  for (const p of forView(prims, r, m)) {
    for (const rg of p.t === 'pl' ? [p.pts] : p.t === 'fill' ? p.rings : []) {
      for (let i = 0; i < rg.length && budget > 0; i += 2, budget--) { const [x, y] = r.toScreen(...apply(m, rg[i], rg[i + 1])); i ? path.lineTo(x, y) : path.moveTo(x, y); }
      if (p.closed && rg.length >= 4) path.closePath();
    }
  }
  if (line) { path.moveTo(...r.toScreen(...line[0])); path.lineTo(...r.toScreen(...line[1])); }
  ctx.stroke(path); ctx.restore();
};

/**
 * @param ed
 * @param {object} st0  {name, sx, sy, sz, uniform, rotDeg, explode, repeat, unitScale, values, ask: neyin sorulacağı}
 *   askScale: true tek (eşit) ölçek, 'xyz' AutoCAD X / Y ölçek istemleri · askRot: açı · askAtts: öznitelikler ('cl': yalnız komut
 *   satırı) · askArray: MINSERT satır / sütun
 * @param {{place:(st, pt) => boolean, drop?:() => void, title?:string, at?:number[]}} o  drop: hiç yerleşmeden vazgeçildi; at: ekleme noktası belli
 */
export function insertTool(ed, st0, o) {
  const doc = ed.doc, blk = doc.blocks.get(st0.name), title = `${o.title || 'INSERT'} "${st0.name}"`;
  const uni = !!blk?.scaleUniform;
  const st = { ...st0, ...(st0.askScale ? { sx: 1, sy: 1, sz: 1, uniform: st0.askScale === true || uni } : {}), ...(st0.askRot ? { rotDeg: 0 } : {}) };
  let prims = [], n = 0, at = null, phase = 'point', cur = null, setS = false, setR = false, frozen = null, busy = false;
  const drop = () => o.drop?.();
  const unit = () => planInsert(doc, st.name, { pt: [0, 0], unitScale: st.unitScale, values: st.values });
  const err = planInsert(doc, st.name, { pt: [0, 0], explode: st.explode, unitScale: st.unitScale }).error;
  if (err) { drop(); msg(ed, err, true); return null; }
  try { for (const e of unit().entities) tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass: newTessPass() }, prims); } catch { prims = []; /* önizleme yok */ }
  /** Önizleme / taban dönüşümü: birim ekleme → p noktasında, k ek ölçek, a ek açı ile */
  const xf = (p, kx = 1, ky = kx, a = 0) => {
    const sy = st.uniform ? st.sx : st.sy;
    const m = mul(rotate((st.rotDeg || 0) * D2R + ucsA(ed) + a), scale(st.sx * kx, sy * ky)), b = st.base ? unitPt(st.base) : [0, 0];
    return mul(translate(p[0], p[1]), mul(m, translate(-b[0], -b[1])));
  };
  /** Blok koordinatı → birim eklemenin düzlemi (birim çarpanı ve blok taban noktası dahil) */
  const unitPt = (b) => apply(insertMatrix(unit().insert, blk), b[0], b[1]);
  const inv = (m, p) => { const d = m[0] * m[3] - m[1] * m[2], x = p[0] - m[4], y = p[1] - m[5]; return [(m[3] * x - m[2] * y) / d, (m[0] * y - m[1] * x) / d]; };

  const put = () => {
    if (!o.place(st, at)) { if (!n) drop(); ed.finishTool(); return; }
    n++; at = null;
    if (!st.repeat) { ed.finishTool(t('"{name}" eklendi', { name: st.name })); return; }
    if (st0.askScale) { st.sx = st.sy = st.sz = 1; setS = false; }
    if (st0.askRot) { st.rotDeg = 0; setR = false; }
    askPt();
  };
  const atts = async () => {
    if (st.explode || !st.askAtts) { put(); return; }
    const dialog = st.askAtts !== 'cl' && gv(ed, 'ATTDIA') !== 0 && typeof getHost()?.openDlg === 'function';
    const defs = askedAttdefs(ed, blk, { dialog });
    if (!defs.length) { put(); return; }
    phase = 'atts';
    if (!dialog) { promptAttributes(ed, tool, title, defs, (v) => { st.values = v; put(); }, st.values || {}); return; }
    busy = true;
    const v = await attributeDialog(st.name, defs, st.values || {});
    busy = false;
    if (ed.tool !== tool) return; // pencere açıkken komut değişti: cancel() temizledi
    if (!v) { if (!n) drop(); ed.finishTool(n ? tn('{n} ekleme yapıldı', n) : t('Ekleme iptal edildi')); return; }
    st.values = v; put();
  };
  const array = () => {
    if (!st.askArray) { atts(); return; }
    phase = 'array';
    const count = (text, then) => prompt(ed, tool, text, { title, inputKind: 'int', positive: true, default: 1, onValue: (v) => { if (v > 32767) msg(ed, t('En çok {n} olabilir', { n: 32767 }), true); else then(v); } });
    const gap = (text, then, cell = null) => prompt(ed, tool, text, { title, inputKind: 'real', points: !!cell, onValue: then, ...(cell ? { onPoint: cell } : {}) });
    const cols = () => (st.cols > 1 ? gap(t('Sütunlar arası uzaklık (|||)'), (v) => { st.colSp = v; atts(); }) : atts());
    count(t('Satır sayısı (---)'), (r) => {
      st.rows = r;
      count(t('Sütun sayısı (|||)'), (c) => {
        st.cols = c;
        if (r < 2) { cols(); return; }
        gap(c > 1 ? t('Satırlar arası uzaklık ya da birim hücrenin köşesi (---)') : t('Satırlar arası uzaklık (---)'), (v) => { st.rowSp = v; cols(); }, c > 1 ? (p) => {
          prompt(ed, tool, t('Birim hücrenin karşı köşesini belirtin'), { title, onPoint: (q) => {
            const a = -(ucsA(ed) + (st.rotDeg || 0) * D2R), dx = q[0] - p[0], dy = q[1] - p[1];
            st.colSp = dx * Math.cos(a) - dy * Math.sin(a); st.rowSp = dx * Math.sin(a) + dy * Math.cos(a); atts();
          } });
        } : null);
      });
    });
  };
  const askRot = () => {
    if (!st0.askRot || setR) { array(); return; }
    phase = 'rot';
    prompt(ed, tool, t('Dönme açısını belirtin'), { ...angOpts(ed, tool, { title, default: 0, onValue: () => {} }), onEnter: array,
      onValue: (d) => { st.rotDeg = d; array(); }, onPoint: (p) => { st.rotDeg = (Math.atan2(p[1] - at[1], p[0] - at[0]) - ucsA(ed)) / D2R; array(); } });
  };
  const nonZero = (fn) => (v) => { if (!v) { msg(ed, t('Ölçek sıfır olamaz'), true); return; } fn(v); };
  const askScale = () => {
    if (!st0.askScale || setS) { askRot(); return; }
    phase = 'scale';
    if (st.uniform) {
      const set = nonZero((v) => { st.sx = st.sy = st.sz = v; askRot(); });
      prompt(ed, tool, t('Ölçek çarpanını belirtin'), { title, inputKind: 'real', points: true, default: 1, onValue: set, onPoint: (p) => set(Math.hypot(p[0] - at[0], p[1] - at[1])) });
      return;
    }
    const corner = (p) => {
      const a = -ucsA(ed), dx = p[0] - at[0], dy = p[1] - at[1], x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a);
      if (!x || !y) { msg(ed, t('Ölçek sıfır olamaz'), true); return; }
      st.sx = x; st.sy = y; st.sz = Math.abs(x); askRot();
    };
    const real = (text, def, defaultText, set) => prompt(ed, tool, text, { title, inputKind: 'real', default: def, ...(defaultText ? { defaultText } : {}), onEnter: () => set(def), onValue: nonZero(set) });
    const y3 = (then) => real(t('Y ölçek çarpanını girin'), st.sx, t('X ölçeği'), (v) => { st.sy = v; phase = 'done'; then(); });
    prompt(ed, tool, t('X ölçek çarpanını girin, karşı köşeyi belirtin'), { title, inputKind: 'real', points: true, default: 1, keywords: [K.corner, K.xyz],
      onKeyword: (id) => {
        if (id === 'corner') { prompt(ed, tool, t('Karşı köşeyi belirtin'), { title, onPoint: corner }); return; }
        phase = 'xyz';
        real(t('X ölçek çarpanını girin'), 1, null, (v) => { st.sx = v; y3(() => real(t('Z ölçek çarpanını girin'), st.sx, t('X ölçeği'), (z) => { st.sz = z; askRot(); })); });
      },
      onPoint: corner, onValue: nonZero((v) => { st.sx = st.sz = v; phase = 'y'; y3(askRot); }) });
  };
  /** Noktadan önce verilen seçenek (Ölçek, X, Y, Z, Döndür): sonra aynı değer yeniden sorulmaz */
  const option = (id) => {
    if (id === 'base') {
      frozen = cur || [0, 0]; // blok imlecin olduğu yerde durur; taban noktası üzerinde gösterilir
      const m = xf(frozen);
      prompt(ed, tool, t('Baz noktasını belirtin'), { title, onEnter: () => { frozen = null; askPt(); },
        onPoint: (p) => { st.base = inv(insertMatrix(unit().insert, blk), inv(m, p)); frozen = null; askPt(); } });
    } else if (id === 'rotate') prompt(ed, tool, t('Dönme açısını belirtin'), { title, inputKind: 'angle', default: st.rotDeg || 0, onValue: (d) => { st.rotDeg = d; setR = true; askPt(); } });
    else {
      const text = { scale: t('XYZ eksenleri için ölçek çarpanını girin'), x: t('X ölçek çarpanını girin'), y: t('Y ölçek çarpanını girin'), z: t('Z ölçek çarpanını girin') }[id];
      prompt(ed, tool, text, { title, inputKind: 'real', default: 1, onValue: nonZero((v) => {
        if (id === 'scale') { st.sx = st.sy = st.sz = v; } else {
          if (uni) { msg(ed, t('Blok "eşit ölçekle" tanımlı: X, Y ve Z birlikte değişir')); st.sx = st.sy = st.sz = v; } else {
            if (st.uniform) { st.sy = st.sz = st.sx; st.uniform = false; }
            st['s' + id] = v;
          }
        }
        setS = true; askPt();
      }) });
    }
  };
  const askPt = () => {
    phase = 'point';
    prompt(ed, tool, st.repeat ? tn('Ekleme noktasını belirtin (Enter: bitir, {n} eklendi)', n) : t('Ekleme noktasını belirtin'), { title,
      keywords: INSERT_KW_SETS[0], onKeyword: option, onPoint: (p) => { at = [p[0], p[1], p[2] || 0]; askScale(); },
      onText: (s) => { // A90 / Ö2 kısa yazımı
        const m = /^([AaÖöSs])\s*(-?\d*[.,]?\d+)$/.exec(s) || /^([Aa])\s*(.*\d.*)$/.exec(s), v = !m ? NaN : /a/i.test(m[1]) ? uAngleIn(ed, m[2]) : parseNum(m[2]);
        if (!Number.isFinite(v) || (!/a/i.test(m[1]) && !v)) return false;
        if (/a/i.test(m[1])) { st.rotDeg = v; setR = true; } else { st.sx = v; if (st.uniform) st.sy = st.sz = v; setS = true; }
        return true;
      },
      onEnter: () => { if (!n) drop(); ed.finishTool(n ? tn('{n} ekleme yapıldı', n) : null); } });
  };
  const tool = promptTool(ed, {
    name: 'blockinsert', snapZ: 1, pts: [],
    start() {},
    base: () => at,
    cancel() { if (!n) drop(); },
    preview(ctx, r, c) {
      if (frozen) { stroke(ctx, r, prims, xf(frozen)); return; }
      if (!at) { if (c) { cur = [c[0], c[1]]; stroke(ctx, r, prims, xf(cur)); } return; }
      if (!c || busy) { stroke(ctx, r, prims, xf(at)); return; }
      const dx = c[0] - at[0], dy = c[1] - at[1];
      if (phase === 'scale') { const k = Math.hypot(dx, dy) || 1; stroke(ctx, r, prims, st.uniform ? xf(at, k) : xf(at, dx || 1, dy || 1), [at, c]); }
      else if (phase === 'rot') stroke(ctx, r, prims, xf(at, 1, 1, Math.atan2(dy, dx) - ucsA(ed)), [at, c]);
      else stroke(ctx, r, prims, xf(at));
    },
  });
  const guard = (f) => function guarded(...a) { return busy ? true : f.apply(this, a); }; // öznitelik penceresi açık
  for (const k of ['onPoint', 'onValue', 'finish']) tool[k] = guard(tool[k]);
  ed.tool = tool;
  if (o.at) { at = [...o.at]; askScale(); } else askPt();
  ed.app.onTool?.('blockinsert'); ed.r.request();
  return tool;
}
