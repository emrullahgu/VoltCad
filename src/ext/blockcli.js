// -BLOCK ve -INSERT: blok komutlarının kutusuz sürümü (AutoCAD istem sırası). Plan işlevleri: src/block/core.js
import { registerCommand, registerTool } from '../ext-api.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects, distOpts, D2R } from '../commands/util.js';
import { planBlock, commitBlocks, planInsert, attdefList, userBlocks, findBlockName, blockNameError } from '../block/core.js';
import { SYMBOLS, ensureSymbolBlock } from '../symbols.js';
import { tess, newTessPass, I } from '../geometry.js';
import { erasing } from '../oops.js';
import { SYSVARS } from '../sysvars.js';
import { t, tn } from '../i18n.js';

const listText = (doc) => { const n = userBlocks(doc); return tn('{n} blok: {l}', n.length, { l: n.join(', ') || '—' }); };
const YN = [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }];

// ------------------------------------------------------------------ -BLOCK
registerCommand(['-BLOCK', '-B', '-BLOK'], 'blockcl');
registerTool('blockcl', (ed) => {
  const doc = ed.doc, title = t('BLOK'), pre = [...ed.sel], s = { name: '', redefine: false, base: null };
  let tl;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  function askName() {
    ask(t('Blok adını girin ya da [?]'), { inputKind: 'string', spaces: true, onValue: (v) => {
      if (v === '?') { ed.app.message(listText(doc)); askName(); return true; }
      const old = findBlockName(doc, v), err = blockNameError(doc, v, { redefine: !!old });
      if (err) { ed.app.message(err, true); askName(); return true; }
      s.name = old ?? v; s.redefine = !!old;
      if (old) ask(t('"{n}" bloğu zaten var. Yeniden tanımlansın mı?', { n: old }), { inputKind: 'keyword', keywords: YN, default: 'no', onEnter: () => { askName(); return true; }, onKeyword: (id) => (id === 'yes' ? askBase() : askName()) });
      else askBase();
      return true;
    } });
  }
  const askBase = () => ask(t('Ekleme taban noktasını belirtin'), { defaultText: '0,0', onPoint: (p) => { s.base = p; pick(); }, onEnter: () => { s.base = [0, 0]; pick(); return true; } });
  const pick = () => (pre.length ? done(pre) : askObjects(ed, tl, { title, onDone: done }));
  function done(ids) {
    if (!ids.length) { ed.finishTool(); return; }
    // AutoCAD: -BLOCK nesneleri çizimden kaldırır (OOPS / GERİ AL ile döner)
    const p = planBlock(doc, { name: s.name, ids, base: s.base, objects: 'delete', redefine: s.redefine, units: doc.units });
    if (p.error) { ed.app.message(p.error, true); ed.finishTool(); return; }
    erasing(doc, ids, () => commitBlocks(doc, t('Blok: {name}', { name: p.name }), [{ name: p.name, before: p.before, after: p.def }], p.changes, { model: ed.app.doc }));
    ed.sel.clear(); ed.selectionChanged();
    ed.finishTool(t('"{name}" bloğu tanımlandı ({n} nesne)', { name: p.name, n: ids.length }));
  }
  return promptTool(ed, { base: () => s.base, start(tt) { tl = tt; askName(); } });
});

// ------------------------------------------------------------------ -INSERT
const lastName = new WeakMap();
registerCommand(['-INSERT', '-I', '-EKLE'], 'insertcl');
registerTool('insertcl', (ed) => {
  const doc = ed.doc, title = t('BLOK EKLE');
  const s = { name: '', star: false, pt: null, sx: null, sy: null, sz: null, rot: null, off: [0, 0], values: {} };
  let tl, ghost = null;
  const ask = (text, o) => prompt(ed, tl, text, { title, ...o });
  const say = (m, e = false) => ed.app.message(m, e);
  const plan = (o = {}) => planInsert(doc, s.name, { pt: place(o), sx: s.sx ?? 1, sy: s.sy ?? s.sx ?? 1, sz: s.sz ?? s.sx ?? 1, uniform: s.star, rotation: (s.rot ?? 0) * D2R + (ed.ucs?.a || 0), explode: s.star, values: s.values, props: ed.newEntityProps(), ...o });
  /** Basepoint seçeneği: blok koordinatında geçici taban noktası → ekleme noktası kayar */
  function place(o) {
    const p = o.pt || s.pt || [0, 0], a = (s.rot ?? 0) * D2R + (ed.ucs?.a || 0), x = s.off[0] * (s.sx ?? 1), y = s.off[1] * (s.sy ?? s.sx ?? 1);
    return [p[0] - (x * Math.cos(a) - y * Math.sin(a)), p[1] - (x * Math.sin(a) + y * Math.cos(a))];
  }
  function askName() {
    const last = lastName.get(doc), def = last && doc.blocks.has(last) ? last : undefined;
    const take = (v0) => {
      if (v0 === '?') { say(listText(doc)); askName(); return true; }
      s.star = v0.startsWith('*');
      const v = s.star ? v0.slice(1) : v0, sym = SYMBOLS.find((x) => x.name === v.toUpperCase());
      let n = findBlockName(doc, v);
      if (n == null && sym) { ensureSymbolBlock(doc, sym.name); n = sym.name; }
      if (n == null) { say(t('Blok yok: {name}', { name: v }), true); askName(); return true; }
      s.name = n; lastName.set(doc, n); askPoint(); return true;
    };
    ask(t('Blok adını girin ya da [?]'), { inputKind: 'string', spaces: true, defaultText: def, onValue: take, onEnter: () => (def ? take(def) : false) });
  }
  const PT = [{ key: 'Basepoint', tr: 'Taban', id: 'base' }, { key: 'Scale', tr: 'Ölçek', id: 's' }, { key: 'X', tr: 'X', id: 'sx' }, { key: 'Y', tr: 'Y', id: 'sy' }, { key: 'Z', tr: 'Z', id: 'sz' }, { key: 'Rotate', tr: 'Döndür', id: 'rot' }];
  function askPoint() {
    ghost = null;
    ask(t('Ekleme noktasını belirtin'), { keywords: PT, onPoint: (p) => { s.pt = p; ghost = null; askScale(); }, onKeyword: (id) => {
      if (id === 'base') { ask(t('Taban noktasını belirtin (blok koordinatı)'), { onPoint: (p) => { s.off = [p[0], p[1]]; askPoint(); } }); return; }
      if (id === 'rot') { angle((a) => { s.rot = a; askPoint(); }); return; }
      const lbl = { s: t('XYZ eksenleri için ölçek çarpanını girin'), sx: t('X ölçek çarpanını girin'), sy: t('Y ölçek çarpanını girin'), sz: t('Z ölçek çarpanını girin') }[id];
      number(lbl, 1, (v) => { if (id === 's') s.sx = s.sy = s.sz = v; else { s[id] = v; s.sx ??= 1; } askPoint(); });
    } });
  }
  const number = (text, def, next, o = {}) => ask(text, { ...distOpts(ed, tl, {}), inputKind: 'real', points: true, default: def, onEnter: () => { next(def); return true; },
    onValue: (v) => { if (!v) { say(t('Değer sıfır olamaz.'), true); return true; } next(v); return true; }, onPoint: (p) => { const d = s.pt ? Math.hypot(p[0] - s.pt[0], p[1] - s.pt[1]) : 0; if (d > 0) next(d); }, ...o });
  const angle = (next) => ask(t('Dönme açısını belirtin'), { inputKind: 'angle', points: true, default: 0, onEnter: () => { next(0); return true; }, onValue: (v) => { next(v); return true; },
    onPoint: (p) => { const b = s.pt || [0, 0]; next((Math.atan2(p[1] - b[1], p[0] - b[0]) - (ed.ucs?.a || 0)) / D2R); } });
  function askScale() {
    if (s.sx != null) { askRot(); return; }
    const uni = s.star || doc.blocks.get(s.name).scaleUniform;
    if (uni) { number(t('Ölçek çarpanını belirtin'), 1, (v) => { s.sx = s.sy = s.sz = v; askRot(); }); return; }
    const corner = (p) => {
      const a = -(ed.ucs?.a || 0), dx = p[0] - s.pt[0], dy = p[1] - s.pt[1], x = dx * Math.cos(a) - dy * Math.sin(a), y = dx * Math.sin(a) + dy * Math.cos(a);
      if (!x || !y) { say(t('Değer sıfır olamaz.'), true); return; }
      s.sx = x; s.sy = y; s.sz = Math.abs(x); askRot();
    };
    const KW = [{ key: 'Corner', tr: 'Köşe', id: 'corner' }, { key: 'XYZ', tr: 'XYZ', id: 'xyz' }];
    number(t('X ölçek çarpanını girin, karşı köşeyi belirtin'), 1, (x) => askY(x, () => askRot()), { keywords: KW, onPoint: corner,
      onKeyword: (id) => (id === 'corner' ? ask(t('Karşı köşeyi belirtin'), { onPoint: corner }) : number(t('X ölçek çarpanını girin'), 1, (x) => askY(x, () => number(t('Z ölçek çarpanını girin'), s.sx, (z) => { s.sz = z; askRot(); })))) });
  }
  function askY(x, next) {
    s.sx = x; s.sz = x;
    number(t('Y ölçek çarpanını girin'), x, (y) => { s.sy = y; next(); }, { defaultText: t('X ölçeğini kullan') });
  }
  function askRot() { if (s.rot != null) askAttribs(); else angle((a) => { s.rot = a; askAttribs(); }); }
  function askAttribs() {
    const req = +(SYSVARS.get('ATTREQ', { doc, app: ed.app, editor: ed }) ?? 1) !== 0;
    const defs = req && !s.star ? attdefList(doc.blocks.get(s.name)).filter((a) => !a.modes.constant && !a.modes.preset) : [];
    const verify = defs.filter((a) => a.modes.verify);
    const step = (list, i, check) => {
      if (i >= list.length) { if (!check && verify.length) { say(t('Öznitelik değerlerini doğrulayın')); step(verify, 0, true); } else done(); return; }
      const a = list[i], def = s.values[a.tag] ?? a.value;
      ask(String(a.prompt || a.tag).replace(/:\s*$/, ''), { title: t('ÖZNİTELİK'), inputKind: 'string', spaces: true, defaultText: def || undefined,
        onValue: (v) => { s.values[a.tag] = v; step(list, i + 1, check); return true; }, onEnter: () => { step(list, i + 1, check); return true; } });
    };
    step(defs, 0, false);
  }
  function done() {
    const p = plan();
    if (p.error) { say(p.error, true); ed.finishTool(); return; }
    doc.addEntities(t('Blok ekle: {name}', { name: s.name }), p.entities);
    if (p.unitNote) say(p.unitNote);
    ed.finishTool(t('"{name}" eklendi', { name: s.name }));
  }
  function draw(ctx, r, c) {
    if (!s.name || (s.pt && s.rot != null && s.sx != null)) return;
    if (!ghost) {
      ghost = []; const p = plan({ pt: s.pt || [0, 0] });
      try { const pass = newTessPass(); for (const e of p.entities || []) tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass }, ghost); } catch { /* önizleme yok */ }
    }
    const [dx, dy] = s.pt ? [0, 0] : c;
    ctx.save(); ctx.strokeStyle = 'rgba(47,124,246,.9)'; ctx.beginPath();
    for (const p of ghost) if (p.t === 'pl') for (let i = 0; i < p.pts.length; i += 2) { const q = r.toScreen(p.pts[i] + dx, p.pts[i + 1] + dy); if (i) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }
    ctx.stroke(); ctx.restore();
  }
  return promptTool(ed, { base: () => s.pt, preview: (ctx, r, c) => { if (c) draw(ctx, r, c); }, start(tt) { tl = tt; askName(); } });
});
