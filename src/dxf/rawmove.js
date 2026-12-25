// Dosya uyumu: dosyadan ham gövdesiyle saklanan varlığın kendi türünde taşınması / döndürülmesi / ölçeklenmesi (bloğa sarılmadan,
// patlatılmadan). Saf mantık. Çağıran: src/dxfpass.js writePass. Belge: docs/features/dxfpass.md
//  - moveRaw(tür, gövde, alt kayıtlar, m): TOLERANCE, LIGHT, MESH, çokgen ağı / çokyüzlü POLYLINE → {raw, sub} ya da null
//  - mleaderBody(e, m, {ver2004}): dosyadan okunan MULTILEADER'ın AcDbMLeader gövdesi ya da null (çağıran LEADER + MTEXT'e döner)
// m: [a, b, c, d, e, f] düzlem dönüşümü. Güvenle ifade edilemeyen dönüşümde null döner; çağıran eski yola (anonim blok + INSERT) geçer.

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const f = (v) => { const n = Math.abs(v) < 1e-14 ? 0 : v; return Number.isInteger(n) && Math.abs(n) < 1e15 ? n.toFixed(1) : String(+n.toPrecision(16)); };
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Benzerlik dönüşümü çözümlemesi: {sc, ang, mir} ya da null (kayma / eşit olmayan ölçek) */
export function similarity(m) {
  if (!Array.isArray(m) || m.length < 6 || !m.every(Number.isFinite)) return null;
  const a = Math.hypot(m[0], m[1]), b = Math.hypot(m[2], m[3]);
  if (!(a > 1e-12) || Math.abs(a - b) > 1e-6 * Math.max(a, b) || Math.abs(m[0] * m[2] + m[1] * m[3]) > 1e-6 * a * b) return null;
  return { sc: a, ang: Math.atan2(m[1], m[0]), mir: m[0] * m[3] - m[1] * m[2] < 0 };
}
export const isIdentity = (m) => !m || [1, 0, 0, 1, 0, 0].every((v, i) => near(m[i], v));

/** out[i]'deki (kod, kod + 10, kod + 20) noktasını dönüştürür; vec: yön (öteleme ve ölçek yok) */
function pointAt(p, i, m, s, vec = false) {
  const c = p[i][0], hy = p[i + 1]?.[0] === c + 10, hz = hy && p[i + 2]?.[0] === c + 20, k = vec ? 1 / s.sc : 1;
  const x = num(p[i][1]), y = hy ? num(p[i + 1][1]) : 0;
  p[i] = [c, f((m[0] * x + m[2] * y) * k + (vec ? 0 : m[4]))];
  if (hy) p[i + 1] = [c + 10, f((m[1] * x + m[3] * y) * k + (vec ? 0 : m[5]))];
  if (hz && !vec) p[i + 2] = [c + 20, f(num(p[i + 2][1]) * s.sc)];
}
const subStart = (body, name) => body.findIndex((t) => t[0] === 100 && String(t[1]).trim() === name);
const copy = (b) => b.map((t) => [t[0], t[1]]);
/** p[i]'de başlayan yön +Z mi */
const plusZ = (p, i) => near(num(p[i][1]), 0) && near(num(p[i + 1]?.[1]), 0) && num(p[i + 2]?.[1]) > 0;
/** Normal (210) verilmemiş ya da +Z mi */
function upright(body, from) {
  const i = body.findIndex((t, k) => k > from && t[0] === 210);
  return i < 0 || plusZ(body, i);
}

function tolerance(raw, m, s) {
  // yazı yüksekliği ölçü stilinden gelir: ölçek ve ayna nesnenin kendisinde ifade edilemez
  const i = subStart(raw, 'AcDbFcf');
  if (i < 0 || s.mir || !near(s.sc, 1) || !upright(raw, i)) return null;
  const p = copy(raw);
  let dir = false, end = i + 1;
  for (; end < p.length && p[end][0] < 1000; end++) { if (p[end][0] === 10) pointAt(p, end, m, s); else if (p[end][0] === 11) { pointAt(p, end, m, s, true); dir = true; } }
  if (!dir && !near(s.ang, 0)) p.splice(end, 0, [11, f(Math.cos(s.ang))], [21, f(Math.sin(s.ang))], [31, '0.0']);
  return { raw: p };
}
function light(raw, m, s) {
  const i = subStart(raw, 'AcDbLight');
  if (i < 0 || !near(s.sc, 1)) return null;
  const p = copy(raw);
  for (let k = i + 1; k < p.length; k++) if (p[k][0] === 10 || p[k][0] === 11) pointAt(p, k, m, s);
  return { raw: p };
}
function mesh(raw, m, s) {
  const i = subStart(raw, 'AcDbSubDMesh');
  if (i < 0) return null;
  const p = copy(raw);
  for (let k = i + 1; k < p.length; k++) if (p[k][0] === 10) pointAt(p, k, m, s);
  return { raw: p };
}
/** Çokgen ağı (70 & 16) ve çokyüzlü (70 & 64): köşeler WCS'dir; yüz kayıtları (yalnız 128) dizin taşır, noktası yoktur */
function polymesh(raw, sub, m, s) {
  const q = raw.find((t) => t[0] === 70), fl = parseInt(q?.[1], 10) || 0;
  if (!(fl & 80) || !Array.isArray(sub) || !sub.length) return null;
  const out = sub.map((r) => {
    if (String(r[0]?.[1]).trim().toUpperCase() !== 'VERTEX') return r;
    const vf = parseInt(r.find((t) => t[0] === 70)?.[1], 10) || 0;
    if ((vf & 128) && !(vf & 64)) return r;
    const p = copy(r), k = p.findIndex((t) => t[0] === 10);
    if (k >= 0) pointAt(p, k, m, s);
    return p;
  });
  return { raw, sub: out };
}

export function moveRaw(type, raw, sub, m) {
  const s = similarity(m);
  if (!s || !Array.isArray(raw)) return null;
  switch (type) {
    case 'TOLERANCE': return tolerance(raw, m, s);
    case 'LIGHT': return light(raw, m, s);
    case 'MESH': return mesh(raw, m, s);
    default: return polymesh(raw, sub, m, s);
  }
}

// ---------------------------------------------------------------- MULTILEADER

/** Gövdeye yansıtılamayan alanların özeti (yazı ayrı izlenir): özellik paletinden değişen nesne eski yola gider */
export const mleaderSnap = (e) => JSON.stringify([e.textHeight, e.textWidth, e.arrowheadSize, e.doglegEnabled, e.doglegLength, e.landingGap, e.textAnchor, e.textDirection, e.leaderSections, e.contentType]);

/** Bağlam verisinin sonu (301 "}") — yoksa -1 */
function contextEnd(p, from) {
  let d = 0;
  for (let i = from; i < p.length; i++) {
    const [c, v] = p[i], s = String(v).trim();
    if ((c === 302 && s === 'LEADER{') || (c === 304 && s === 'LEADER_LINE{')) d++;
    else if ((c === 303 || c === 305) && s === '}') d--;
    else if (c === 301 && s === '}' && d <= 0) return i;
  }
  return -1;
}
/** Kayıttaki yazı içeriği (304; satır başı kod dizgisi) ya da null */
export function mleaderText(raw) {
  const c0 = raw.findIndex((t) => t[0] === 300 && String(t[1]).trim() === 'CONTEXT_DATA{');
  if (c0 < 0) return null;
  let on = false;
  for (let i = c0 + 1; i < raw.length; i++) {
    const [c, v] = raw[i];
    if (c === 302 || c === 301 || c === 296) return null;
    if (c === 290) on = Number(v) === 1; else if (c === 304 && on) return String(v);
  }
  return null;
}
// R2010+ alanları: R2004 kaydında yazılmaz (AutoCAD'in eski sürüme kaydı da yazmaz)
const NEW_TOP = new Set([270, 271, 272, 273, 295]), NEW_CTX = new Set([272, 273]), NEW_LEADER = new Set([271]);

/**
 * MULTILEADER gövdesi (kayıt başından, XDATA hariç). text: değiştiyse yeni yazı (null: değişmedi). ver2004: AC1018 çıktısı.
 * Ayna ve eğik düzlem ifade edilmez → null.
 */
export function mleaderBody(raw, m, { text = null, ver2004 = false } = {}) {
  const at = Array.isArray(raw) ? subStart(raw, 'AcDbMLeader') : -1;
  const c0 = at < 0 ? -1 : raw.findIndex((t, i) => i > at && t[0] === 300 && String(t[1]).trim() === 'CONTEXT_DATA{');
  if (c0 < 0) return null;
  const c1 = contextEnd(raw, c0 + 1);
  if (c1 < 0) return null;
  const move = !isIdentity(m), s = move ? similarity(m) : { sc: 1, ang: 0, mir: false };
  if (!s || s.mir) return null;
  const p = copy(raw), drop = new Set();
  const mul = (i) => { if (!near(s.sc, 1)) p[i] = [p[i][0], f(num(p[i][1]) * s.sc)]; };
  const rot = (i) => { if (!near(s.ang, 0)) p[i] = [p[i][0], f(num(p[i][1]) + s.ang)]; };
  let sect = 'ctx', content = '', textAt = -1;
  const mtx = [];
  for (let i = c0 + 1; i < c1; i++) {
    const [c, v] = p[i], t = String(v).trim();
    if (c === 302 && t === 'LEADER{') { sect = 'ldr'; continue; }
    if (c === 304 && t === 'LEADER_LINE{' && sect === 'ldr') { sect = 'line'; continue; }
    if (c === 305 && sect === 'line') { sect = 'ldr'; continue; }
    if (c === 303 && sect === 'ldr') { sect = 'ctx'; continue; }
    if (sect === 'line') { if (move && (c === 10 || c === 11 || c === 12)) pointAt(p, i, m, s); continue; }
    if (sect === 'ldr') {
      if (NEW_LEADER.has(c)) drop.add(i);
      if (!move) continue;
      if (c === 10 || c === 12 || c === 13) pointAt(p, i, m, s); else if (c === 11) pointAt(p, i, m, s, true); else if (c === 40) mul(i);
      continue;
    }
    if (c === 290) { content = num(v) ? 'text' : ''; continue; }
    if (c === 296) { content = num(v) ? 'block' : ''; continue; }
    if (NEW_CTX.has(c)) drop.add(i);
    if (c === 110) { content = ''; if (move) pointAt(p, i, m, s); continue; }
    if (content === 'text' && c === 304 && textAt < 0) { textAt = i; if (!near(s.sc, 1) && /\\H[\d.]+\s*;/i.test(String(v))) return null; continue; } // yazı içindeki mutlak yükseklik ölçeklenmez
    if (!move) continue;
    if (c === 111 || c === 112) pointAt(p, i, m, s, true);
    else if (content === 'text') {
      if (c === 11) { if (!plusZ(p, i)) return null; }
      else if (c === 12) pointAt(p, i, m, s); else if (c === 13) pointAt(p, i, m, s, true);
      else if (c === 42) rot(i); else if (c === 43 || c === 44 || c === 142 || c === 143 || c === 144) mul(i);
    } else if (content === 'block') {
      if (c === 14) { if (!plusZ(p, i)) return null; }
      else if (c === 15) pointAt(p, i, m, s);
      else if (c === 16 || c === 26 || c === 36) mul(i); else if (c === 46) rot(i); else if (c === 47) mtx.push(i);
    } else if (c === 10) pointAt(p, i, m, s);
    else if (c === 40 || c === 41 || c === 140 || c === 145) mul(i);
  }
  if (move && mtx.length) { // blok dönüşüm matrisi (satır sırası 4×4): önüne düzlem dönüşümü
    if (mtx.length !== 16) return null;
    const b = mtx.map((i) => num(p[i][1])), k = s.sc, M = [m[0], m[2], 0, m[4], m[1], m[3], 0, m[5], 0, 0, k, 0, 0, 0, 0, 1];
    mtx.forEach((i, n) => { const r = n >> 2, q = n & 3; let v = 0; for (let j = 0; j < 4; j++) v += M[r * 4 + j] * b[j * 4 + q]; p[i] = [47, f(v)]; });
  }
  if (text != null) { if (textAt < 0) return null; p[textAt] = [304, text]; }
  if (move) for (let i = c1 + 1; i < p.length; i++) { if (p[i][0] === 45) mul(i); else if (p[i][0] === 43) rot(i); }
  if (ver2004) {
    for (let i = at + 1; i < p.length; i++) if ((i < c0 || i > c1) && NEW_TOP.has(p[i][0])) drop.add(i);
    return p.filter((_, i) => !drop.has(i));
  }
  return p;
}
