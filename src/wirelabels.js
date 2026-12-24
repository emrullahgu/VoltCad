// Tel numarası etiketleri (VC-TELNO, _wno) teli izler: taşınan / uzatılan telin etiketi yeni ortasına gider, silinen telin
// etiketi silinir, kopyalanan telin etiketi kopyaya bağlanır, bölünen telin yeni parçası etiket alır. Saf mantık, DOM yok.
// Bağlayan: src/ext/schemnet.js (registerTxHook after — değişiklikler aynı geri alma adımına eklenir).
import { isWire, wirePoints, wireMid } from './schemnet.js';
import { labelEntity } from './wirenum.js';

const EPS = 1e-6;
const at = (e) => [e.startPoint?.x || 0, e.startPoint?.y || 0];
const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < EPS;
const isLabel = (e) => e?.type === 'TEXT' && e._wno != null;
const noOf = (e) => String(e?._wire?.no ?? '').trim();
/** Etiketi verilen tele göre otomatik konumda yeniden kurar (yazı biçimi ve yüksekliği korunur) */
const placed = (label, w, no) => ({ ...structuredClone(label), ...labelEntity(w, no, label.textHeight || 2.5), layer: label.layer, colorIndex: label.colorIndex });
const wireOf = (e, id, match) => { if (!e || !isWire(e, match)) return null; const pts = wirePoints(e); return pts ? { id, e, key: String(e.uid || ''), pts, no: noOf(e) } : null; };
const offPt = (label, w) => { const m = wireMid(w.pts), p = at(label); return Math.hypot(p[0] - m.x, p[1] - m.y); };

/**
 * @param {object} doc  değişikliklerin uygulandığı belge (CadDocument)
 * @param {{id, before, after}[]} changes
 * @param {{match, newId?: () => number}} o  match: layerMatcher(tel katmanları)
 * @returns {{id, before, after}[]}  ek değişiklikler (yoksa boş)
 */
export function labelFollowChanges(doc, changes, { match, newId = null } = {}) {
  const moved = [], added = [], gone = [];
  const labelTouched = new Map(), labelAdded = [];
  for (const c of changes || []) {
    if (isLabel(c.before) || isLabel(c.after)) {
      if (c.after && !c.before) labelAdded.push(c.id); else if (c.after) labelTouched.set(c.id, c);
      continue;
    }
    const live = doc.items.get(c.id)?.e || null;
    const b = wireOf(c.before, c.id, match), a = c.after ? wireOf(live || c.after, c.id, match) : null;
    if (b && a) moved.push([b, a]); else if (b) gone.push(b); else if (a && a.no) added.push(a);
  }
  if (!moved.length && !gone.length && !added.length) return [];
  const byWire = new Map(); // tel anahtarı → etiketler (canlı)
  let any = false;
  for (const id of doc.order || []) {
    const e = doc.items.get(id)?.e;
    if (!isLabel(e)) continue;
    any = true;
    const k = String(e._wno);
    if (!byWire.has(k)) byWire.set(k, []);
    byWire.get(k).push({ id, e, fresh: labelAdded.includes(id) });
  }
  if (!any) return [];
  const out = [];
  const put = (l, after) => out.push({ id: l.id, before: structuredClone(l.e), after });
  const pool = [], freed = [];
  const splitNos = new Set(); // bu işlemde değişen / silinen etiketli tellerin numaraları → yeni parçalar da etiketlenir
  // değişen teller
  for (const [b, a] of moved) {
    for (const l of (byWire.get(b.key) || []).filter((x) => !x.fresh)) {
      if (b.no) splitNos.add(b.no);
      if (!a.no) { put(l, null); continue; }
      if (labelTouched.has(l.id)) { if (l.e.text !== a.no) put(l, { ...structuredClone(l.e), text: a.no }); continue; }
      const auto = labelEntity(b, b.no, l.e.textHeight || 2.5);
      let next;
      if (near(at(l.e), at(auto))) next = placed(l.e, a, a.no);
      else { // elle kaydırılmış etiket: telin ortasıyla birlikte ötelenir
        const m0 = wireMid(b.pts), m1 = wireMid(a.pts), dx = m1.x - m0.x, dy = m1.y - m0.y;
        next = { ...structuredClone(l.e), text: a.no };
        for (const k of ['startPoint', 'endPoint']) if (next[k]) next[k] = { ...next[k], x: next[k].x + dx, y: next[k].y + dy };
      }
      if (next.text !== l.e.text || !near(at(next), at(l.e)) || Math.abs((next.rotation || 0) - (l.e.rotation || 0)) > EPS) put(l, next);
    }
  }
  // silinen teller: etiket boşa çıkar
  for (const b of gone) {
    for (const l of byWire.get(b.key) || []) if (!l.fresh) { freed.push(l); if (b.no) splitNos.add(b.no); }
  }
  // kopyayla gelen etiketler (kaynak telin anahtarını taşır)
  const addedKeys = new Set(added.map((w) => w.key));
  for (const [k, list] of byWire) if (!addedKeys.has(k)) for (const l of list) if (l.fresh) pool.push(l);
  const free = [...freed, ...pool], used = new Set();
  for (const w of added) {
    if (!w.key || byWire.has(w.key)) continue;
    const l = free.filter((x) => !used.has(x) && x.e.text === w.no).sort((x, y) => offPt(x.e, w) - offPt(y.e, w))[0];
    if (l) {
      used.add(l);
      const next = placed(l.e, w, w.no);
      // kopyada kullanıcının kaydırdığı etiket yeri korunur; yalnız bağ güncellenir
      put(l, l.fresh ? { ...structuredClone(l.e), _wno: w.key } : next);
    } else if (newId && splitNos.has(w.no)) {
      const h = [...byWire.values()][0][0].e;
      out.push({ id: newId(), before: null, after: placed({ type: 'TEXT', layer: h.layer, colorIndex: h.colorIndex, textHeight: h.textHeight }, w, w.no) });
    }
  }
  for (const l of freed) if (!used.has(l)) put(l, null);
  return out;
}
