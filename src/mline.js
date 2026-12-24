// MLINE (çoklu çizgi) ve MLINESTYLE — saf mantık, DOM yok, geometry.js / document.js içe aktarmaz (onlar bunu kullanır).
// Kayıt düzeni: AutoCAD DXF başvurusu (MLINE, MLINESTYLE); köşe parametrelerinin anlamı samples/example_2000 dosyalarında ölçüldü.
//
// Nesne alanları (libredwg adları): vertices [{vertex, vertexDirection, miterDirection, lines: [{segmentParams, areaFillParams}]}],
//   justification (0 üst, 1 sıfır, 2 alt), scale, flags (2: kapalı, 4: baş kapağı yok, 8: son kapağı yok)
// e._mls: stil kopyası (yüklemede eklenir; nesneyle taşınır, kopyalanır ve .vcad'e yazılır)
//   { name, flags, desc, fill, sa, ea, els: [{ o: kaçıklık, c: ACI, tc: gerçek renk ya da undefined, lt: çizgi tipi }] }
//
// Eleman i'nin köşe noktası = V + miter · t_i,  t_i = (o_i · ölçek − ref) / (miter · solNormal)
//   ref: üst → en büyük o·ölçek, sıfır → 0, alt → en küçük o·ölçek
// segmentParams = [t_i, 0, k1, k2, …]: ilk değer t_i, kalanı parça üzerindeki uzaklıklar (0'da çizim açık, k1'de kapalı, k2'de açık …).

const D2R = Math.PI / 180;
export const MLINE_MAX_ELEMENTS = 16;
const MAX_VERTS = 100000;
const fin = (v, d = 0) => { const x = Number(v); return Number.isFinite(x) ? x : d; };

export const STANDARD_MLSTYLE = Object.freeze({ name: 'Standard', flags: 0, desc: '', fill: 256, sa: 90, ea: 90, els: [{ o: 0.5, c: 256, lt: 'BYLAYER' }, { o: -0.5, c: 256, lt: 'BYLAYER' }] });

/** MLINESTYLE kaydının çiftleri → stil (geçersizse null) */
export function mlineStyleFromPairs(rec) {
  const s = { name: '', flags: 0, desc: '', fill: 256, sa: 90, ea: 90, els: [] };
  let sub = false, el = null;
  for (const [c, v] of rec || []) {
    if (c === 100) { sub = String(v).trim() === 'AcDbMlineStyle'; continue; }
    if (!sub) continue;
    if (c >= 1000) break;
    if (c === 2) s.name = String(v).trim();
    else if (c === 70) s.flags = parseInt(v, 10) || 0;
    else if (c === 3) s.desc = String(v);
    else if (c === 51) s.sa = fin(v, 90);
    else if (c === 52) s.ea = fin(v, 90);
    else if (c === 49) { if (s.els.length >= MLINE_MAX_ELEMENTS) break; el = { o: fin(v), c: 256, lt: 'BYLAYER' }; s.els.push(el); }
    else if (c === 62) { const x = parseInt(v, 10); if (Number.isFinite(x)) { if (el) el.c = x; else s.fill = x; } }
    else if (c === 420) { const x = parseInt(v, 10); if (Number.isFinite(x)) { if (el) el.tc = x & 0xffffff; else s.fillTc = x & 0xffffff; } }
    else if (c === 6 && el) el.lt = String(v).trim();
  }
  return s.name && s.els.length ? s : null;
}
/** Stil → MLINESTYLE alt sınıf çiftleri (100'den başlar); num / enc yazıcının biçimleyicileri */
export function mlineStylePairs(s, { num = String, enc = (x) => x } = {}) {
  const out = [[100, 'AcDbMlineStyle'], [2, enc(s.name)], [70, String(s.flags | 0)], [3, enc(s.desc || '')], [62, String(s.fill ?? 256)]];
  if (s.fillTc != null) out.push([420, String(s.fillTc)]);
  out.push([51, num(s.sa ?? 90)], [52, num(s.ea ?? 90)], [71, String(s.els.length)]);
  for (const e of s.els) {
    out.push([49, num(e.o)], [62, String(e.c ?? 256)]);
    if (e.tc != null) out.push([420, String(e.tc)]);
    out.push([6, enc(e.lt || 'BYLAYER')]);
  }
  return out;
}

export const mlineStyleOf = (e) => (Array.isArray(e?._mls?.els) && e._mls.els.length ? e._mls : STANDARD_MLSTYLE);
const ptOf = (v) => v?.vertex || v;

/** Geometri: her köşe için yön, gönye ve eleman parametreleri. {pts, dirs, miters, t: [[t_i…]…], closed, style} ya da null */
export function mlineGeometry(e) {
  const pts = [];
  for (const v of (e?.vertices || []).slice(0, MAX_VERTS)) { const p = ptOf(v); if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push(p); }
  const n = pts.length;
  if (n < 2) return null;
  const style = mlineStyleOf(e), closed = !!(e.flags & 2) && n > 2;
  const seg = (i) => { // i → i+1 birim yönü (sıfır uzunlukta null)
    const a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy);
    return L > 1e-12 ? { x: dx / L, y: dy / L } : null;
  };
  const dirs = [];
  let last = null;
  for (let i = 0; i < n; i++) { const d = i < n - 1 || closed ? seg(i) : null; last = d || last; dirs.push(last); }
  for (let i = n - 1, nx = null; i >= 0; i--) { if (dirs[i]) nx = dirs[i]; else dirs[i] = nx || { x: 1, y: 0 }; }
  const sc = Number.isFinite(e.scale) && e.scale !== 0 ? e.scale : 1;
  const off = style.els.map((x) => x.o * sc);
  const ref = e.justification === 0 ? Math.max(...off) : e.justification === 2 ? Math.min(...off) : 0;
  const sd = e.extrusionDirection?.z < -0.5 ? -1 : 1; // düzlem normali aşağı bakıyorsa "sol" taraf ters döner (köşeler WCS)
  const rot = (d, deg) => { const a = sd * deg * D2R, c = Math.cos(a), s = Math.sin(a); return { x: d.x * c - d.y * s, y: d.x * s + d.y * c }; };
  const miters = [], t = [];
  for (let i = 0; i < n; i++) {
    const d = dirs[i], prev = i > 0 ? dirs[i - 1] : closed ? dirs[n - 1] : null;
    let mt, nrm = { x: -d.y * sd, y: d.x * sd };
    if (!closed && i === 0) mt = rot(d, style.sa > 0 && style.sa < 180 ? style.sa : 90);
    else if (!closed && i === n - 1) { const p = dirs[n - 2]; nrm = { x: -p.y * sd, y: p.x * sd }; mt = rot(p, style.ea > 0 && style.ea < 180 ? style.ea : 90); }
    else {
      const x = (-prev.y - d.y) * sd, y = (prev.x + d.x) * sd, L = Math.hypot(x, y);
      mt = L > 1e-9 ? { x: x / L, y: y / L } : { x: d.x, y: d.y }; // 180° geri dönüş: gönye doğrultu üzerinde
    }
    let k = mt.x * nrm.x + mt.y * nrm.y;
    if (Math.abs(k) < 1e-6) k = 1;
    miters.push(mt);
    t.push(off.map((o) => (o - ref) / k));
  }
  return { pts, dirs, miters, t, closed, style };
}

/** Köşedeki elemanın kesik (CUT / WELD) parametreleri: [0, k1, k2 …] */
const cutsOf = (v, i) => { const p = v?.lines?.[i]?.segmentParams; return Array.isArray(p) && p.length > 1 ? p.slice(1).map((x) => fin(x)) : [0]; };
const fillsOf = (v, i) => { const p = v?.lines?.[i]?.areaFillParams; return Array.isArray(p) ? p.map((x) => fin(x)) : []; };

/** MLINE köşe grupları: [[11, p], [12, yön], [13, gönye], [74, n], [41…], [75, m], [42…]] — noktalar {x, y, z} */
export function mlineVertexPairs(e, { num = String } = {}) {
  const g = mlineGeometry(e);
  if (!g) return null;
  const out = [];
  const pt = (c, p, z) => out.push([c, num(p.x)], [c + 10, num(p.y)], [c + 20, num(z)]);
  const src = (e.vertices || []).filter((v) => { const p = ptOf(v); return p && Number.isFinite(p.x) && Number.isFinite(p.y); });
  g.pts.forEach((p, i) => {
    pt(11, p, fin(p.z)); pt(12, g.dirs[i], 0); pt(13, g.miters[i], 0);
    g.style.els.forEach((_, k) => {
      const c = cutsOf(src[i], k), f = fillsOf(src[i], k);
      out.push([74, String(c.length + 1)], [41, num(g.t[i][k])]);
      for (const x of c) out.push([41, num(x)]);
      out.push([75, String(f.length)]);
      for (const x of f) out.push([42, num(x)]);
    });
  });
  return out;
}

/** Taşıma / döndürme / ölçek / ayna: köşe noktaları document.js'te dönüşür; burada ölçek, hizalama ve kesik uzaklıkları */
export function transformMLine(e, m) {
  const det = m[0] * m[3] - m[1] * m[2], sc = Math.sqrt(Math.abs(det)) || 1;
  e.scale = fin(e.scale, 1) * sc;
  if (det < 0) { // ayna: sol/sağ yer değiştirir
    e.scale = -e.scale;
    if (e.justification === 0) e.justification = 2; else if (e.justification === 2) e.justification = 0;
  }
  const v2 = (v) => { if (v && Number.isFinite(v.x)) { const x = (m[0] * v.x + m[2] * v.y) / sc, y = (m[1] * v.x + m[3] * v.y) / sc; v.x = x; v.y = y; } };
  for (const v of e.vertices || []) {
    v2(v.vertexDirection); v2(v.miterDirection);
    if (det < 0 && v.miterDirection) { v.miterDirection.x = -v.miterDirection.x; v.miterDirection.y = -v.miterDirection.y; } // gönye sol tarafta kalır
    if (sc !== 1) for (const l of v.lines || []) { if (Array.isArray(l.segmentParams)) l.segmentParams = l.segmentParams.map((x) => x * sc); if (Array.isArray(l.areaFillParams)) l.areaFillParams = l.areaFillParams.map((x) => x * sc); }
  }
}

/**
 * Çizim: [{pts: [x, y…], closed, el: eleman ya da null} | {fill: halka, c, tc}].
 * Kapaklar ve gönye çizgileri uç elemanların rengindedir; yay kapaklar çoklu doğru olarak üretilir.
 */
export function mlinePaths(e) {
  const g = mlineGeometry(e);
  if (!g) return [];
  const { pts, dirs, miters, t, closed, style } = g, n = pts.length, els = style.els, out = [];
  const src = (e.vertices || []);
  const P = (i, k) => [pts[i].x + miters[i].x * t[i][k], pts[i].y + miters[i].y * t[i][k]];
  const order = els.map((_, k) => k).sort((a, b) => els[b].o - els[a].o); // üstten alta
  const top = order[0], bot = order[order.length - 1];
  const segN = closed ? n : n - 1;
  if ((style.flags & 1) && els.length > 1) {
    for (let i = 0; i < segN; i++) { const j = (i + 1) % n; out.push({ fill: [...P(i, top), ...P(j, top), ...P(j, bot), ...P(i, bot)], c: style.fill, tc: style.fillTc }); }
  }
  els.forEach((el, k) => {
    let cur = null;
    const flush = () => { if (cur && cur.length >= 4) out.push({ pts: cur, closed: false, el }); cur = null; };
    let cut = false;
    for (let i = 0; i < segN && !cut; i++) cut = cutsOf(src[i], k).length > 1;
    if (!cut) {
      const line = []; for (let i = 0; i < n; i++) line.push(...P(i, k));
      out.push({ pts: line, closed, el });
      return;
    }
    for (let i = 0; i < segN; i++) {
      const j = (i + 1) % n, a = P(i, k), b = P(j, k), L = Math.hypot(b[0] - a[0], b[1] - a[1]), d = dirs[i];
      const c = cutsOf(src[i], k);
      for (let q = 0; q < c.length; q += 2) { // [açık, kapalı) aralıkları; son açık aralık parçanın sonuna kadar
        const s = Math.max(0, Math.min(L, c[q])), f = q + 1 < c.length ? Math.max(0, Math.min(L, c[q + 1])) : L;
        if (f - s <= 1e-12) continue;
        const A = [a[0] + d.x * s, a[1] + d.y * s], B = f >= L ? b : [a[0] + d.x * f, a[1] + d.y * f];
        if (cur && s === 0 && q === 0) cur.push(...B); else { flush(); cur = [...A, ...B]; }
        if (f < L) flush();
      }
    }
    flush();
  });
  if (els.length > 1) {
    if (style.flags & 2) for (let i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) out.push({ pts: [...P(i, top), ...P(i, bot)], closed: false, el: els[top] });
    const cap = (i, line, outer, inner, sgn) => {
      if (line) out.push({ pts: [...P(i, top), ...P(i, bot)], closed: false, el: els[top] });
      const arc = (ka, kb) => {
        const a = P(i, ka), b = P(i, kb), cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2, d = dirs[i], ax = a[0] - cx, ay = a[1] - cy, r = Math.hypot(ax, ay), p = [];
        for (let q = 0; q <= 16; q++) { const w = (Math.PI * q) / 16; p.push(cx + ax * Math.cos(w) + d.x * sgn * r * Math.sin(w), cy + ay * Math.cos(w) + d.y * sgn * r * Math.sin(w)); }
        out.push({ pts: p, closed: false, el: els[ka] });
      };
      if (outer) arc(top, bot);
      if (inner) for (let q = 1; q < order.length - 1 - q; q++) arc(order[q], order[order.length - 1 - q]);
    };
    if (!closed) {
      if (!(e.flags & 4)) cap(0, style.flags & 16, style.flags & 64, style.flags & 32, -1);
      if (!(e.flags & 8)) cap(n - 1, style.flags & 256, style.flags & 1024, style.flags & 512, 1);
    }
  }
  return out;
}
