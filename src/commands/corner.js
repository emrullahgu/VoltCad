// Ü1.10 / Ü3.4 — FILLET ve CHAMFER (AutoCAD istem sırası ve seçenekleri). Geometri: src/editgeom.js
// Belge: docs/features/duzenleme-secenekleri.md, komut tablosu: docs/features/komut-esligi.md
import { uL, uA, unDeg } from '../units.js';
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { gv, sv } from '../cmdvars.js';
import { previewEntity, fmt, newId } from '../editor.js';
import { cornerPolyline } from '../modify.js';
import { cornerEntities, sharpenArcs, CORNER_TYPES } from '../editgeom.js';
import { D2R, msg, clearSel, showSel, distOpts, nonNeg, markOp, undoLast, pickType, saidLocked } from './util.js';

const clone = (o) => structuredClone(o);
const isPoly = (e) => e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D';
const parseVal = (s) => +String(s).trim().replace(',', '.');

/**
 * @param {object} c {title(), kwFirst, kwSecond, onOption(id, back), legacy(s, back), types, need, polyArgs(), opts(shift): cornerEntities seçenekleri, label(shift)}
 */
function cornerTool(ed, c) {
  const hist = []; // bu komuttaki işlemler (Geri al)
  let tl;
  const pick1 = c.chamfer ? t('İlk çizgiyi seçin') : t('İlk nesneyi seçin');
  const pick2 = c.chamfer ? t('İkinci çizgiyi seçin ya da köşe uygulamak için Shift ile seçin') : t('İkinci nesneyi seçin ya da köşe uygulamak için Shift ile seçin');
  const first = () => {
    tl.first = null;
    prompt(ed, tl, pick1, {
      title: c.title(tl), inputKind: 'pick', keywords: c.kwFirst, onPoint: pickFirst, onText: (s) => c.legacy(s, first), onEnter: () => { clearSel(ed); ed.finishTool(); },
      onKeyword: (id) => {
        if (id === 'undo') { undoLast(ed, hist, t('Geri al')); first(); }
        else if (id === 'multiple') { tl.multiple = true; first(); }
        else if (id === 'polyline') prompt(ed, tl, t('2B polyline seçin'), { title: c.title(tl), inputKind: 'pick', onPoint: pickPoly, onEnter: first });
        else if (id === 'trim') trimMode(first);
        else c.onOption(id, first, tl);
      },
    });
  };
  const second = () => { tl.busy = false; prompt(ed, tl, pick2, {
    title: c.title(tl), inputKind: 'pick', keywords: c.kwSecond, onPoint: pickSecond, onText: (s) => c.legacy(s, second), onKeyword: (id) => { tl.busy = true; c.onOption(id, second, tl); },
  }); };
  const trimMode = (back) => prompt(ed, tl, t('Kırpma modu seçeneğini girin'), {
    title: c.title(tl), or: false, inputKind: 'keyword', keywords: [KW.trim, KW.noTrim], default: gv(ed, 'TRIMMODE') === 0 ? 'notrim' : 'trim',
    onKeyword: (id) => { sv(ed, 'TRIMMODE', id === 'trim' ? 1 : 0); back(); },
  });
  const commit = (changes, label) => { ed.doc.commit(label, changes); hist.push(markOp(ed.doc)); clearSel(ed); if (tl.multiple) first(); else ed.finishTool(); };
  const fail = (m) => { msg(ed, m, true); clearSel(ed); first(); };
  function pickPoly(p) {
    const id = pickType(ed, p, ['LWPOLYLINE', 'POLYLINE2D']);
    if (id == null) { msg(ed, t('Polyline seçin')); return; }
    corners(id);
  }
  /** Polyline'ın tüm köşeleri. Yuvarla: doğrular arasındaki eski yaylar da yeni yarıçapla yenilenir (R = 0: kaldırılır) */
  function corners(id) {
    const e = ed.doc.items.get(id).e, args = c.polyArgs();
    const run = (x) => cornerPolyline(x, c.chamfer ? 'chamfer' : 'fillet', args[0], args[1], null);
    let r = null;
    if (args) {
      const s = c.chamfer ? { n: 0 } : sharpenArcs(e);
      r = args[0] > 0 ? run(e) : { e: s.e, done: s.n, skipped: 0 };
      if (args[0] > 0 && s.n) { const q = run(s.e); if (q?.done && q.skipped <= (r?.skipped || 0)) r = q; } // yenisi sığmıyorsa eski yaylar kalır
    }
    if (!r?.done) { fail(r?.skipped ? t('{skipped} köşe için kenarlar çok kısa', { skipped: r.skipped }) : t('Uygun köşe yok (yalnız doğru–doğru köşeler)')); return; }
    msg(ed, t('{done} köşe işlendi{v2}', { done: r.done, v2: r.skipped ? t(', {skipped} köşe kenar kısalığından atlandı', { skipped: r.skipped }) : '' }));
    commit([{ id, before: clone(e), after: r.e }], c.label());
  }
  function pickFirst(p) {
    const id = pickType(ed, p, c.types);
    if (id == null) { if (!saidLocked(ed, p, c.types)) msg(ed, c.need()); return; }
    tl.first = { id, p }; showSel(ed, [id]);
    second();
  }
  /** Yeni yay/pah: iki nesnede ortak olan özellikler; ayrıysa geçerli katman ve özellikler (AutoCAD) */
  function propsOf(e1, e2) {
    const cur = ed.newEntityProps?.() || {}, same = e1.layer === e2.layer, out = { ...cur };
    if (!same) return out;
    for (const k of ['layer', 'colorIndex', 'color', '_hex', 'colorName', 'lineType', 'lineweight', 'lineTypeScale', 'transparency', 'transparencyType', 'thickness']) if (JSON.stringify(e1[k]) === JSON.stringify(e2[k])) { if (e1[k] === undefined) delete out[k]; else out[k] = clone(e1[k]); }
    return out;
  }
  function solve(id, p, shift, props = propsOf) {
    const f = tl.first, e1 = ed.doc.items.get(f.id)?.e, e2 = ed.doc.items.get(id)?.e;
    return e1 && e2 ? { e1, e2, ...cornerEntities(e1, f.p, e2, p, { chamfer: c.chamfer, props: props(e1, e2), ...c.opts(shift) }) } : { error: 'fit' };
  }
  function pickSecond(p, ev) {
    const id = pickType(ed, p, c.types);
    if (id == null) { if (!saidLocked(ed, p, c.types)) msg(ed, c.need()); return; }
    const shift = !!ev?.shiftKey, f = tl.first, { e1, e2, ...res } = solve(id, p, shift);
    if (res.error) {
      fail({
        segments: isPoly(e1 || {}) ? t('Polyline üzerinde komşu iki parça seçin') : t('İki ayrı nesne seçin'),
        closed: t('Kapalı polyline ile ayrı bir nesne arasında köşe yapılamaz (Kırpma modu "kırpMa" ise yalnız yay ya da pah eklenir)'),
        parallel: c.chamfer ? t('Çizgiler paralel') : t('Çizgiler aynı doğru üzerinde'),
        lines: t('Pah yalnız doğru parçalar arasında yapılır'),
      }[res.error] || c.unfit(shift));
      return;
    }
    const ch = [];
    if (res.joined) { // iki nesne tek polyline oldu: polyline kalır, öteki silinir
      const [keep, gone] = isPoly(e1) ? [f.id, id] : [id, f.id];
      ch.push({ id: keep, before: clone(ed.doc.items.get(keep).e), after: res.a }, { id: gone, before: clone(ed.doc.items.get(gone).e), after: null });
    } else {
      if (res.a) ch.push({ id: f.id, before: clone(e1), after: res.a });
      if (res.b) ch.push({ id, before: clone(e2), after: res.b });
      if (res.add) ch.push({ id: newId(), before: null, after: res.add });
    }
    if (!ch.length) { fail(t('Değişiklik yok')); return; }
    commit(ch, c.label(shift));
  }
  /** İkinci nesnenin üzerindeyken sonucun önizlemesi (AutoCAD); Shift: keskin köşe */
  function preview(ctx, r, cur) {
    if (!tl.first || !cur || tl.busy) return;
    const id = pickType(ed, cur, c.types);
    if (id == null) return;
    const res = solve(id, cur, !!ed.shiftHeld, () => ({ layer: '0' }));
    if (res.error) return;
    for (const e of [res.a, res.b, res.add]) if (e) previewEntity(ctx, r, ed, e);
  }
  return promptTool(ed, { first: null, multiple: false, busy: false, preview, start(tt) { tl = tt; c.show(); first(); } });
}

export function filletTool(ed) {
  const R = () => gv(ed, 'FILLETRAD') || 0;
  const trim = () => gv(ed, 'TRIMMODE') !== 0;
  return cornerTool(ed, {
    chamfer: false, types: CORNER_TYPES,
    kwFirst: [KW.undo, KW.polyline, KW.radius, KW.trim, KW.multiple], kwSecond: [KW.radius],
    title: (tl) => (tl.multiple ? t('YUVARLA (R={r}, çoklu)', { r: fmt(R()) }) : t('YUVARLA (R={r})', { r: fmt(R()) })),
    show: () => msg(ed, trim() ? t('Geçerli ayarlar: Mod = KIRP, Yarıçap = {r}', { r: fmt(R()) }) : t('Geçerli ayarlar: Mod = KIRPMA, Yarıçap = {r}', { r: fmt(R()) })),
    // eski "R5" kısayolu sürer
    legacy: (s, back) => { const m = s.match(/^[Rr]\s*([\d.,]+)$/), v = m ? parseVal(m[1]) : NaN; if (!(v >= 0)) return false; sv(ed, 'FILLETRAD', v); back(); return true; },
    onOption: (id, back, tl) => prompt(ed, tl, t('Yuvarlatma yarıçapını belirtin'), distOpts(ed, tl, { title: t('YUVARLA'), default: R(), onValue: nonNeg(ed, (v) => { sv(ed, 'FILLETRAD', v); back(); }) })),
    polyArgs: () => [R(), R()],
    label: (shift) => (R() && !shift ? `Yuvarla R=${R()}` : t('Köşe birleştir')),
    need: () => t('Çizgi, yay, daire, elips, spline veya polyline seçin'),
    unfit: (shift) => (R() > 0 && !shift ? t('Bu yarıçapla teğet yay bulunamadı') : t('Nesneler kesişmiyor')),
    opts: (shift) => ({ r: shift ? 0 : R(), trim: trim() || shift }), // AutoCAD: Shift ile seçim keskin köşe (R = 0) uygular
  });
}

export function chamferTool(ed) {
  const g = (n) => gv(ed, n), trim = () => g('TRIMMODE') !== 0, byAngle = () => g('CHAMMODE') === 1;
  const cur = () => (byAngle() ? unDeg(t('Uzunluk = {a}, Açı = {b}°', { a: uL(ed, g('CHAMFERC')), b: uA(ed, g('CHAMFERD')) })) : t('Mesafe1 = {a}, Mesafe2 = {b}', { a: uL(ed, g('CHAMFERA')), b: uL(ed, g('CHAMFERB')) }));
  /** Kapsanan iç açısı φ olan köşede ikinci mesafe */
  const d2At = (phi) => { const A = g('CHAMFERD') * D2R, th = Math.PI - A - phi; return th > 1e-9 ? (g('CHAMFERC') * Math.sin(A)) / Math.sin(th) : NaN; };
  const setD = (a, b) => { sv(ed, 'CHAMFERA', a); sv(ed, 'CHAMFERB', b); sv(ed, 'CHAMMODE', 0); };
  return cornerTool(ed, {
    chamfer: true, types: ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'XLINE', 'RAY'],
    kwFirst: [KW.undo, KW.polyline, KW.distance, KW.angle, KW.trim, KW.chMethod, KW.multiple], kwSecond: [KW.distance, KW.angle, KW.chMethod],
    title: (tl) => (tl.multiple ? t('PAH ({v}, çoklu)', { v: cur() }) : t('PAH ({v})', { v: cur() })),
    show: () => msg(ed, trim() ? t('(KIRP modu) Geçerli pah {v}', { v: cur() }) : t('(KIRPMA modu) Geçerli pah {v}', { v: cur() })),
    // eski tek satır: "U5" / "U5/3"
    legacy: (s, back) => { const m = s.match(/^[UuDd]\s*([\d.,]+)(?:\s*[/;x*]\s*([\d.,]+))?$/); if (!m) return false; const a = parseVal(m[1]), b = m[2] ? parseVal(m[2]) : a; if (!(a >= 0 && b >= 0)) return false; setD(a, b); back(); return true; },
    onOption(id, back, tl) {
      const title = t('PAH');
      const dst = (text, def, set) => prompt(ed, tl, text, distOpts(ed, tl, { title, default: def, onValue: nonNeg(ed, set) }));
      if (id === 'distance') dst(t('İlk pah mesafesini belirtin'), g('CHAMFERA'), (a) => dst(t('İkinci pah mesafesini belirtin'), a, (b) => { setD(a, b); back(); }));
      else if (id === 'angle') dst(t('İlk çizgideki pah uzunluğunu belirtin'), g('CHAMFERC'), (a) => prompt(ed, tl, t('İlk çizgiden pah açısını belirtin'), {
        title, inputKind: 'angle', angle: 'size', default: g('CHAMFERD'),
        onValue: (d) => { if (!(d >= 0 && d < 180)) { msg(ed, t('Açı 0 ile 180 derece arasında olmalı'), true); return true; } sv(ed, 'CHAMFERC', a); sv(ed, 'CHAMFERD', d); sv(ed, 'CHAMMODE', 1); back(); return true; },
      }));
      else prompt(ed, tl, t('Pah yöntemini girin'), { title, or: false, inputKind: 'keyword', keywords: [KW.distance, KW.angle], default: byAngle() ? 'angle' : 'distance', onKeyword: (k) => { sv(ed, 'CHAMMODE', k === 'angle' ? 1 : 0); back(); } });
    },
    polyArgs() {
      const a = byAngle() ? g('CHAMFERC') : g('CHAMFERA'), b = byAngle() ? d2At : g('CHAMFERB');
      if (a > 0 || (!byAngle() && b > 0)) return [Math.max(a, 1e-12), b];
      msg(ed, t('Önce pah mesafesi girin (Mesafe seçeneği)'), true); return null;
    },
    label: (shift) => (shift ? t('Köşe birleştir') : `Pah (${cur()})`),
    need: () => t('Çizgi veya polyline seçin'),
    unfit: () => (byAngle() ? t('Bu uzunluk ve açıyla pah yapılamaz') : t('Çizgiler paralel veya mesafe çizgiden uzun')),
    opts: (shift) => ({ trim: trim() || shift, ...(shift ? {} : byAngle() ? { d1: g('CHAMFERC'), d2: d2At } : { d1: g('CHAMFERA'), d2: g('CHAMFERB') }) }),
  });
}
