// Blok eklemesinin öznitelikleri (ATTRIB) — saf mantık. Dinamik (görünürlük durumlu) blokta öznitelik, tanımının (ATTDEF) durumuna bağlıdır.
import { mul, translate, rotate, scale, apply, flatInsert } from '../geometry.js';

/** Dinamik blokta nesne sırası → etkin durumda var mı (hiçbir duruma ait olmayan tanım bütün durumlardadır); durumsuz blokta hep var */
export function inState(block, state) {
  const S = block?._vis?.states;
  if (!S?.length) return () => true;
  const on = new Set((S.find((s) => s.name === state) || S[0]).idx), any = new Set(S.flatMap((s) => s.idx));
  return (i) => on.has(i) || !any.has(i);
}
/**
 * Dinamik blok eklemesinin görünürlük durumunu değiştirir (ins yerinde): durumlara özgü öznitelikler yeni durumunkilerle değişir, değerler
 * etiketle taşınır. Yeni durumda bulunmayan etiketin değeri _attv'de saklanır (geri dönünce yerine gelir). Ortak ve tanımsız öznitelik aynen kalır.
 */
export function setBlockState(block, ins, state) {
  ins._state = state;
  const S = block?._vis?.states || [], T = (x) => String(x?.tag ?? '').toUpperCase(), val = (a) => String((a.text && typeof a.text === 'object' ? a.text.text : a.text) ?? '');
  const defs = (block?.entities || []).map((x, i) => [x, i]).filter(([x]) => x?.type === 'ATTDEF' && !(x.flags & 2));
  const own = new Set(defs.filter(([, i]) => S.some((s) => s.idx.includes(i))).map(([x]) => T(x)));
  if (!own.size) return ins;
  const old = new Map(), keep = [];
  for (const a of ins.attribs || []) if (own.has(T(a))) { if (!old.has(T(a)) || !val(old.get(T(a)))) old.set(T(a), a); } else keep.push(a);
  const vals = { ...ins._attv };
  for (const [k, a] of old) vals[k] = val(a);
  const fresh = attribsFor(block, ins).filter((a) => own.has(T(a)));
  for (const a of fresh) {
    const k = T(a), o = old.get(k);
    if (vals[k] !== undefined) a.text = vals[k];
    for (const q of ['handle', 'uid']) if (o?.[q] != null) a[q] = o[q];
  }
  for (const a of fresh) delete vals[T(a)];
  const at = [...fresh, ...keep];
  if (at.length) ins.attribs = at; else delete ins.attribs;
  if (Object.keys(vals).length) ins._attv = vals; else delete ins._attv;
  return ins;
}

/** Blok eklemesi için öznitelikler: sabit olmayan ATTDEF'lerden varsayılan değerli ATTRIB (ekleme dönüşümüyle). Dinamik blokta etkin durumunkiler */
export function attribsFor(block, ins) {
  const act = inState(block, ins?._state), defs = (block?.entities || []).filter((x, i) => x?.type === 'ATTDEF' && !(x.flags & 2) && act(i));
  if (!defs.length) return [];
  ins = flatInsert(ins);
  const bp = block.basePoint || { x: 0, y: 0 };
  const sx = ins.xScale ?? 1, sy = ins.yScale ?? 1;
  const m = mul(translate(ins.insertionPoint.x, ins.insertionPoint.y), mul(rotate(ins.rotation || 0), mul(scale(sx, sy), translate(-bp.x, -bp.y))));
  return defs.map((d) => {
    const t = d.text && typeof d.text === 'object' ? d.text : d;
    const sp = t.startPoint || { x: 0, y: 0 }, ep = t.endPoint || sp;
    const [x, y] = apply(m, sp.x, sp.y), [ex, ey] = apply(m, ep.x, ep.y);
    // yazı yönü ve boyu ekleme dönüşümünden: eşit olmayan ölçek genişlik çarpanına, iki eksende ayna 180° dönmeye çevrilir
    const r = t.rotation || 0, ax = Math.abs(sx), ay = Math.abs(sy), w = Math.hypot(ax * Math.cos(r), ay * Math.sin(r)) || 1;
    const h = Math.abs(ax - ay) < 1e-12 ? ay : (ax * ay) / w;
    let rot = Math.abs(ax - ay) < 1e-12 ? r : Math.atan2(ay * Math.sin(r), ax * Math.cos(r));
    if (sx < 0 && sy < 0) rot += Math.PI;
    else if (sx < 0 || sy < 0) rot = Math.cos(2 * rot) >= -1e-9 ? -rot : Math.PI - rot; // ayna: yazı okunur kalır
    const ci = d.colorIndex ?? 256;
    return {
      type: 'ATTRIB', layer: d.layer && d.layer !== '0' ? d.layer : ins.layer, colorIndex: ci, ...(d.color != null && (ci < 0 || ci > 256) ? { color: d.color } : {}),
      ...(d.lineType ? { lineType: d.lineType } : {}), ...(d.lineweight != null ? { lineweight: d.lineweight } : {}),
      tag: d.tag || '', text: typeof t.text === 'string' ? t.text : '', startPoint: { x, y, z: 0 }, endPoint: { x: (t.halign || t.valign) && !ex && !ey ? 1e-9 : ex, y: ey, z: 0 }, // tam (0,0) 'nokta yok' demektir
      textHeight: (t.textHeight || 1) * h, rotation: rot + (ins.rotation || 0), xScale: h === ay && ax === ay ? t.xScale || 1 : ((t.xScale || 1) * w) / h,
      halign: t.halign || 0, valign: t.valign || 0, flags: d.flags || 0, styleName: t.styleName || 'Standard', ...(t.obliqueAngle ? { obliqueAngle: t.obliqueAngle } : {}),
    };
  });
}
