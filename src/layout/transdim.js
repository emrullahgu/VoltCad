// Kâğıtta çizilen, model noktalarına bağlı ölçü (AutoCAD: alanlar arası ilişkisel ölçü). DOM yok. Belge: docs/features/pafta.md
//
// Ölçünün bütün tanım noktaları aynı penceredeki model geometrisine düşüyorsa başvurular (src/dimassoc.js) pencereyi de tutar:
//   ref = { …, v: pencerenin UID'si, z: ölçünün _lfac değerine uygulanmış kâğıt/model oranı, f: uygulanan _lfac }
//   polyline başvurusunda n: köşe sayısı, m: noktanın modeldeki son yeri (köşe sayısı değişince sıra numarası geçersizdir)
//   (_lfac ≠ f ise katsayıyı ölçü stili ya da kullanıcı değiştirmiştir: yeni değer taban sayılır, oran yeniden uygulanır)
// Ölçü MODEL uzunluğunu gösterir: _lfac 1/z ile çarpılır. Pencerenin ölçeği, yeri, dönüşü ya da model geometrisi değişince
// noktalar ve katsayı yeniden hesaplanır. Bunlar TÜRETİLMİŞ değerdir: geri alma yığınına yazılmaz, her değişiklikten (geri al /
// yinele dâhil) sonra yeniden kurulur; böylece iki belgenin yığınları birbirine bağlanmaz.
import { TRANS, dimKind, findRefAt, resolveRef, recomputeDim, refOnPoly, remapRef, dimSlots, heirRef, sameEntities } from '../dimassoc.js';
import { isPoly, reindexed } from '../polyremap.js';
import { vpMap, vpValid, vpOff, inVp } from './vp.js';
import { loadVpItems } from './vpitems.js';
import { ensureUid } from '../uid.js';

export const transRefs = (e) => (e?.type === 'DIMENSION' && e._dassoc?.r?.some((r) => r?.v) ? e._dassoc.r.filter((r) => r?.v) : null);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const vpsOf = (pd) => pd?._vps?.L.viewports || [];
const bare = (r) => { const { v, z, k, f, n, m, ...q } = r; void v; void z; void k; void f; void n; void m; return q; };
const r12 = (p) => p.map((x) => +x.toPrecision(12));
/** Polyline'ın köşe sayısı değişmişse (YUVARLA, köşe ekle …) başvuru son yerinden bulunur; o nokta artık yoksa null */
function held(ref, by) {
  const e = by.get(ref.u)?.e;
  if (!isPoly(e) || !ref.m || ref.n === e.vertices.length) return ref;
  return refOnPoly(ref, e, ref.m);
}

/** Kâğıt noktalarının hepsi tek pencerede model geometrisine düşüyorsa başvurular; değilse null */
TRANS.find = (pd, e, pts, tol = null) => {
  const model = pd?._model, kind = dimKind(e);
  if (!model || (kind !== 'lin' && kind !== 'ang') || pts.some((p) => !p)) return null;
  const vps = vpsOf(pd);
  for (let i = vps.length - 1; i >= 0; i--) { // üstteki pencere önce (viewportAt ile aynı sıra)
    const vp = vps[i];
    if (!vp.uid || vpOff(vp) || !vpValid(vp) || !pts.every((p) => inVp(pd, vp, p[0], p[1]))) continue;
    const m = vpMap(vp), r = pts.map((p) => findRefAt(model, m.toModel(p[0], p[1]), { tol: tol ? tol / m.k : null }));
    if (r.every(Boolean)) return r.map(({ d, ...q }, i) => {
      void d;
      const e = pickUids(model, [q]).get(q.u)?.e;
      return { ...q, v: vp.uid, z: m.k, ...(isPoly(e) ? { n: e.vertices.length, m: r12(m.toModel(pts[i][0], pts[i][1])) } : {}) };
    });
  }
  return null;
};
/** Başvurunun kâğıttaki şimdiki yeri */
TRANS.resolve = (ref, pd, prev) => {
  const vp = vpsOf(pd).find((v) => v.uid === ref.v), model = pd?._model;
  if (!vp || !model || !vpValid(vp)) return null;
  const m = vpMap(vp), by = pickUids(model, [ref]), h = held(ref, by), res = h && resolveRef(bare(h), by, prev ? m.toModel(prev[0], prev[1]) : null);
  return res ? { p: m.toPaper(res.p[0], res.p[1]) } : null;
};
/** Bağ kurulunca / oran değişince katsayı: gösterilen değer hep model uzunluğudur */
TRANS.scale = (e, old = null) => {
  const zn = transRefs(e)?.[0]?.z, zo = old?.r?.find((r) => r?.v)?.z;
  if (!(zn > 0) || dimKind(e) !== 'lin') return;
  const f = e._lfac || 1;
  // bağı kopmuş ölçü yeniden bağlanıyorsa katsayı zaten uygulanmıştır
  if (zo > 0 || Math.abs(f * zn - 1) >= 1e-9) e._lfac = +((f * (zo > 0 ? zo : 1)) / zn).toPrecision(12);
  for (const r of e._dassoc.r) if (r?.v) r.f = e._lfac || 1;
};
function pickUids(doc, refs) {
  const want = new Set(refs.flatMap((r) => [r.u, r.u2]).filter(Boolean)), out = new Map();
  if (want.size) for (const it of doc.items.values()) if (want.has(it.e?.uid)) { out.set(it.e.uid, it); if (out.size === want.size) break; }
  return out;
}

/** Bütün paftalardaki alanlar arası ölçüleri yeniden kurar. @returns {number} değişen ölçü */
export function syncTransDims(model, { kind, op } = {}) {
  const todo = [];
  for (const L of model?.layouts || []) {
    const has = L._doc ? [...L._doc.items.values()].filter((it) => transRefs(it.e)) : (L.entities || []).some(transRefs) ? [...model.paperDoc(L).items.values()].filter((it) => transRefs(it.e)) : [];
    if (has.length) todo.push([L._doc, has]);
  }
  if (!todo.length) return 0;
  const refs = todo.flatMap(([, l]) => l.flatMap((it) => transRefs(it.e))), by = pickUids(model, refs);
  // köşe sayısı aynı, sırası başka (ters çevir, kapalı polyline'ı kırp): değişikliğin önceki hâlinden. Birleşik adımda nesnenin ilk ve son hâli
  const flat = (o) => (o?.ops ? o.ops.flatMap(flat) : o?.changes || []), net = new Map();
  for (const c of flat(op)) if (c) { const o = net.get(c.id); if (o) o.after = c.after; else net.set(c.id, { before: c.before, after: c.after }); }
  const step = [...net.values()].map((c) => (kind === 'undo' ? { before: c.after, after: c.before } : c)).filter((c) => c.before || c.after);
  const turned = reindexed(sameEntities(step));
  // silinen parçanın noktası aynı adımda eklenen / değişen nesnede sürüyorsa (BİRLEŞTİR; geri al / yinele) ölçü ona geçer
  const gone = new Set(step.filter((c) => !c.after).map((c) => c.before.uid).filter((u) => u && !by.has(u)));
  const heirs = refs.some((r) => gone.has(r.u)) ? step.filter((c) => c.after?.uid && c.after.type !== 'DIMENSION').map((c) => c.after) : [];
  const pass = (e, vp) => {
    const slots = dimSlots(e), m = heirs.length && vp && vpValid(vp) && vpMap(vp);
    if (m) e._dassoc.r.forEach((r, i) => {
      const p = r?.v && !r.u2 && gone.has(r.u) && e[slots[i]?.key], h = p && heirRef(heirs, r, m.toModel(p.x, p.y));
      if (!h) return;
      for (const [u, it] of pickUids(model, [h])) by.set(u, it);
      if (!by.has(h.u)) return;
      delete r.i; delete r.t; delete r.n; delete r.m; Object.assign(r, h);
    });
  };
  let n = 0;
  for (const [pd, list] of todo) {
    const live = new Set(pd.items.values());
    if (vpsOf(pd).some((v) => !v.uid)) loadVpItems(pd, pd._vps.L);
    const at = new Map(vpsOf(pd).map((v) => [v.uid, v]));
    const place = placer(by);
    for (const it of list) {
      if (!live.has(it)) continue;
      const src = structuredClone(it.e), old = src._dassoc;
      for (const r of src._dassoc.r) if (r?.v) {
        delete r.k; // türetilmiş: nesne geri geldiyse bağ da gelir
        const w = turned.get(r.u), q = w && (isPoly(w[1]) && r.n != null && r.n !== w[0].vertices.length ? null : remapRef(bare(r), ...w));
        if (q) { delete r.i; delete r.t; Object.assign(r, q); if (isPoly(w[1])) r.n = w[1].vertices.length; }
        else if (w && isPoly(w[1]) && r.m) r.n = -1; // köşe kalmadı: sıra numarası geçersiz, yalnız son yerinden (m) bulunur (geri al)
      }
      pass(src, at.get(transRefs(src)[0].v));
      const r0 = transRefs(src)[0], reset = r0.f != null && (src._lfac || 1) !== r0.f;
      const vp = at.get(r0.v), res = recomputeDim(src, null, { resolve: (ref, _by, prev) => place(at.get(ref.v), ref, prev) });
      if (!res) continue;
      const a = res.after;
      if (vp && vpValid(vp)) { const before = structuredClone(old), k = vpMap(vp).k; for (const r of a._dassoc.r) if (r?.v) r.z = k; if (reset || Math.abs(k / (r0.z || k) - 1) > 1e-12) { if (reset) for (const r of before.r) if (r?.v) r.z = 1; TRANS.scale(a, before); } else for (const r of a._dassoc.r) if (r?.v) r.z = r0.z; }
      if (JSON.stringify(a) === JSON.stringify(it.e)) continue;
      it.e = a; pd._build(it); n++;
    }
  }
  return n;
}
const placer = (by) => (vp, ref, prev) => {
  if (!vp || !vpValid(vp)) return null;
  const m = vpMap(vp), h = held(ref, by), res = h && resolveRef(bare(h), by, prev ? m.toModel(prev[0], prev[1]) : null);
  if (!res) return null;
  const e = by.get(ref.u)?.e;
  if (isPoly(e)) { if (h !== ref) { delete ref.i; delete ref.t; Object.assign(ref, h); } if (h !== ref || !ref.m || dist(ref.m, res.p) > 1e-9 * (1 + Math.abs(res.p[0]) + Math.abs(res.p[1]))) ref.m = r12(res.p); ref.n = e.vertices.length; }
  const p = m.toPaper(res.p[0], res.p[1]);
  return { p: prev && Math.hypot(p[0] - prev[0], p[1] - prev[1]) < 1e-9 * (1 + Math.abs(p[0]) + Math.abs(p[1])) ? prev : p }; // yuvarlama birikmesin
};

/** Dosya yüklendi: pencere kimliği DXF / DWG'de saklanmaz; ölçünün penceresi oranından ve noktaların yerinden tanınır */
export function rebindTransDims(model) {
  let n = 0;
  for (const L of model?.layouts || []) {
    const list = (L.entities || []).filter(transRefs);
    if (!list.length) continue;
    const by = pickUids(model, list.flatMap(transRefs)), place = placer(by);
    for (const v of L.viewports) ensureUid(v);
    for (const e of list) for (const r of transRefs(e)) if (!L.viewports.some((v) => v.uid === r.v)) { const w = twin(L.viewports, e, r, place); if (w) { r.v = w.uid; n++; } }
    for (const e of list) for (const r of transRefs(e)) if (r.n == null) place(L.viewports.find((v) => v.uid === r.v), r, null); // eski kayıt: köşe sayısı ve yer
  }
  return n;
}
/** Aynı oranlı, ölçünün bütün noktalarını şimdiki yerinde veren pencere */
function twin(vps, e, ref, place) {
  const refs = e._dassoc.r, P = e.subDefinitionPoint1 && !e._kind ? [e.subDefinitionPoint1, e.subDefinitionPoint2] : [e.centerPoint, e.firstPoint, e.arcPoint];
  return vps.find((vp) => vpValid(vp) && Math.abs(vpMap(vp).k / (ref.z || NaN) - 1) < 1e-6 && refs.some(Boolean) && refs.every((r, i) => { if (!r) return true; const q = r.v && P[i] && place(vp, r, [P[i].x, P[i].y]); return q && Math.hypot(q.p[0] - P[i].x, q.p[1] - P[i].y) < 1e-4 * Math.max(1, vp.width / 100); })) || null;
}
