// Rastgele düzenleme oturumu: her adımdan sonra belge denetimi; sonda hepsi geri alınır (ilk belgeyle birebir) ve yinelenir.
import { segments, oneWay } from './nesneler.mjs';
import { addConstraintsToDoc } from '../../src/constraints.js';
import { tess, I, newTessPass } from '../../src/geometry.js';
import { clipInfs } from '../../src/infline.js';
import { randomDoc, randomInput, feed, snap, check, firstDiff, CURVES, TYPES, rng } from './surucu.mjs';

/** Komut → ağırlık. Seçim ister: önce rastgele nesneler seçilir (kilitli katmandakiler dahil denenir) */
export const SEL_CMDS = ['MOVE', 'COPY', 'ROTATE', 'SCALE', 'MIRROR', 'ARRAYRECT', 'ARRAYPOLAR', 'ALIGN', 'EXPLODE', 'BURST', 'ERASE', 'JOIN', 'REVERSE', 'OVERKILL', 'STRETCH', 'COPYCLIP', 'CUTCLIP', 'GROUP', 'UNGROUP'];
export const PICK_CMDS = ['OFFSET', 'FILLET', 'CHAMFER', 'TRIM', 'EXTEND', 'BREAK', 'BREAKATPOINT', 'LENGTHEN', 'PEDIT', 'SPLINEDIT', 'MATCHPROP', 'BLEND', 'DIVIDE', 'MEASURE', 'PASTECLIP', 'PASTEORIG', 'PASTEBLOCK', 'U', 'REDO', 'OOPS', 'UNDO'];

/** Komutun sonucu ile kaynağı arasında olması gereken ilişki: 'alt' sonuç kaynağın üstünde, 'ust' kaynak sonucun üstünde, 'es' ikisi de */
const RULE = { TRIM: 'alt', BREAK: 'alt', BREAKATPOINT: 'es', EXTEND: 'ust', JOIN: 'ust', REVERSE: 'es', EXPLODE: 'es', BURST: 'es', ERASE: 'alt', OVERKILL: 'es' };
const plain = (e) => JSON.stringify(e && { ...e, _dassoc: undefined, _dimText: undefined }); // ölçü ilişki kaydı (kaynak silindi imi) çizimi değiştirmez
const WIDE = (e) => e && (e.constantWidth || (e.vertices || []).some((v) => v.startWidth || v.endWidth));
export function geometryRule(doc, cmd, ops, at = [0, 0]) {
  const rule = RULE[cmd]; if (!rule) return null;
  const FAR = 1e5, box = [at[0] - FAR, at[1] - FAR, at[0] + FAR, at[1] + FAR]; // sonsuz doğru: bu kutudaki parçası kaynak / sonuç sayılır
  const draw = (e) => { const out = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass: newTessPass() }, out); return segments(clipInfs(out, box).filter((p) => p.t === 'pl'), [1, 0, 0, 1, -at[0], -at[1]]); };
  for (const op of ops) {
    const first = new Map(), last = new Map(); // nesnenin adımdaki ilk ve son hâli
    for (const c of op.changes) { if (!first.has(c.id)) first.set(c.id, c.before); last.set(c.id, c.after); }
    const A0 = [...first.values()].filter(Boolean), B0 = [...last.values()].filter(Boolean);
    if ([...A0, ...B0].some((e) => WIDE(e) || /TEXT|DIMENSION|HATCH/.test(e.type))) continue; // yazı ve dolgu: geometri sınamasında (senaryo-duzenleme-geometri)
    const A = A0.flatMap(draw), B = B0.flatMap(draw); if (!A.length) continue; // SOLID…
    const span = (k) => { let a = Infinity, b = -Infinity; for (const S of [A, B]) for (const q of S) if (Math.hypot(q[2] - q[0], q[3] - q[1]) < FAR / 10) { a = Math.min(a, q[k], q[k + 2]); b = Math.max(b, q[k], q[k + 2]); } return Math.max(0, b - a); }, tol = 0.2 + 0.004 * Math.max(span(0), span(1)); // örnekleme payı
    if (rule !== 'ust') { const d = oneWay(B, A); if (d > tol) return `sonuç kaynağın dışında (${d.toPrecision(3)})`; }
    if (rule !== 'alt') { const d = oneWay(A, B); if (d > tol) return `kaynağın bir bölümü kayıp (${d.toPrecision(3)})`; }
  }
  return null;
}

export async function session(seed, { steps = 12, at = null, types = null, cmds = null, n = 14, log = null, wrap = null, cons = false } = {}) {
  const r = rng(seed);
  at ??= r.pick([[0, 0], [0, 0], [4.5e5, 4.42e6], [-3e6, 7e6]]);
  types ??= r.chance(0.6) ? CURVES : TYPES;
  const R = randomDoc(r, { at, types, n }), { doc, ed } = R;
  if (cons) { // geometrik kısıtlar: her türden, açık katmandaki nesneler arasında
    const free = doc.order.filter((id) => { const it = doc.items.get(id); return doc.isVisible(it) && !doc.isLocked(it); }), of = (t) => free.filter((id) => doc.items.get(id).e.type === t);
    const L = of('LINE'), C = [...of('CIRCLE'), ...of('ARC')], list = [];
    for (const id of L) if (r.chance(0.4)) list.push({ type: r.pick(['HOR', 'VER', 'FIX']), a: { id } });
    if (L.length > 1) { const [p, q] = L; list.push({ type: 'COIN', a: { id: p, k: 'p1' }, b: { id: q, k: 'p0' } }, { type: r.pick(['PAR', 'PERP', 'EQ']), a: { id: p }, b: { id: q } }); }
    if (C.length) list.push({ type: 'RAD', a: { id: C[0] }, value: 5 });
    if (C.length > 1) list.push({ type: 'CONC', a: { id: C[0] }, b: { id: C[1] } });
    if (list.length) addConstraintsToDoc(doc, list);
    doc.undoStack = [];
  }
  if (wrap) R.wrap = wrap; // donma ararken süre sınırı
  const first = snap(doc), trail = [];
  const fail = (why) => { const err = new Error(`tohum ${seed}: ${why}\n  iz: ${trail.slice(-3).join('\n      ')}`); err.why = why; throw err; };
  const c0 = check(doc); if (c0) fail('başlangıç: ' + c0);
  for (let k = 0; k < steps && doc.items.size < 150; k++) { // dizi kopyaları katlanarak büyümesin
    const list = cmds || (r.chance(0.5) ? SEL_CMDS : PICK_CMDS), cmd = r.pick(list);
    const before = snap(doc), depth = doc.undoStack.length, tr = [];
    let note = ''; trail.push('');
    const say = (x) => { tr.push(typeof x === 'string' ? JSON.stringify(x) : `[${x.map((v) => +v.toFixed(4))}]`); trail[trail.length - 1] = `${cmd} ${note}${tr.join(' ')}`; log?.(trail.at(-1)); };
    ed.cancel(true); ed.sel.clear();
    try {
      if (SEL_CMDS.includes(cmd)) {
        const ids = doc.order.filter((id) => { const it = doc.items.get(id); return doc.isVisible(it) && !doc.isLocked(it) && r.chance(0.3); });
        for (const id of ids) ed.sel.add(id);
        note = `{${ids.map((i) => i + ':' + doc.items.get(i).e.type).join(',')}} `;
      }
      trail[trail.length - 1] = `${cmd} ${note}`;
      const v = ed.run(cmd); if (v?.then) await v;
      for (let i = 0; i < 14 && (ed.tool || ed.pendingCommand); i++) { const x = randomInput(r, R, at); say(x); await feed(R, x); }
      ed.cancel(true); ed.sel.clear();
      await null;
    } catch (err) { if (err.why) throw err; fail(`${cmd} fırlattı: ${err.stack.split('\n').slice(0, 4).join(' | ')}`); }
    const bad = check(doc); if (bad) fail(bad);
    // kilitli katmandaki nesne değişmez (ilişkili ölçü ve tarama ölçtüğü nesneyi izler)
    if (!['U', 'REDO', 'UNDO'].includes(cmd)) {
      const a = JSON.parse(before).order, now = new Map(doc.order.map((id) => [id, doc.items.get(id).e]));
      for (const [id, e] of a) if (e.layer === 'KILIT' && !e._dassoc && !e._hassoc && plain(now.get(id)) !== plain(e)) fail(`${cmd}: kilitli katmandaki ${e.type} #${id} değişti`);
      if (doc.undoStack.length > depth) { // bu komutun adımları geri alınınca önceki belge birebir döner, yineleyince aynı sonuç
        const g = !cons && geometryRule(doc, cmd, doc.undoStack.slice(depth), at); if (g) fail(`${cmd}: ${g}\n    ${JSON.stringify(doc.undoStack.slice(depth).map((o) => o.changes.map((c) => [c.before, c.after]))).slice(0, 1500)}`);
        const after = snap(doc), kn = doc.undoStack.length - depth;
        for (let i = 0; i < kn; i++) ed.input('U');
        const d = firstDiff(before, snap(doc)); if (d) fail(`${cmd} geri al: ${d}`);
        const b2 = check(doc); if (b2) fail(`${cmd} geri al: ${b2}`);
        for (let i = 0; i < kn; i++) ed.input('REDO');
        const d2 = firstDiff(after, snap(doc)); if (d2) fail(`${cmd} yinele: ${d2}`);
      } else if (doc.undoStack.length === depth && !doc.undoStack.length === !depth) { const d = firstDiff(before, snap(doc)); if (d && cmd !== 'OOPS') fail(`${cmd}: geri alma adımı olmadan belge değişti: ${d}`); }
    }
  }
  const end = snap(doc); let n2 = 0;
  while (doc.undoStack.length) { doc.undo(); n2++; }
  const d = firstDiff(first, snap(doc)); if (d) fail(`tümünü geri al: ${d}`);
  while (n2--) doc.redo();
  const e = firstDiff(end, snap(doc)); if (e) fail(`tümünü yinele: ${e}`);
  return { trail, msgs: R.msgs };
}
