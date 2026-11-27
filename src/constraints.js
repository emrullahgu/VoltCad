// Geometrik ve boyutsal kısıtlamalar + yinelemeli çözücü (Gauss–Seidel izdüşümleri)
// Desteklenen nesneler: LINE (uçlar p0, p1), CIRCLE/ARC (merkez c, yarıçap)
// Türler: HOR, VER, PAR, PERP, EQ, COIN, FIX, CONC, LEN, RAD

export const CONSTRAINT_LABEL = { HOR: 'Yatay', VER: 'Düşey', PAR: 'Paralel', PERP: 'Dik', EQ: 'Eşit', COIN: 'Çakışık', FIX: 'Sabit', CONC: 'Eşmerkezli', LEN: 'Uzunluk', RAD: 'Yarıçap' };
export const CONSTRAINT_GLYPH = { HOR: 'H', VER: 'V', PAR: '∥', PERP: '⊥', EQ: '=', COIN: '•', FIX: '⚓', CONC: '◎', LEN: 'L', RAD: 'R' };

const pt = (e, k) => (k === 'p0' ? e.startPoint : k === 'p1' ? e.endPoint : e.center);
const isLine = (e) => e?.type === 'LINE';
const isCirc = (e) => e?.type === 'CIRCLE' || e?.type === 'ARC';
const len = (e) => Math.hypot(e.endPoint.x - e.startPoint.x, e.endPoint.y - e.startPoint.y);
const ang = (e) => Math.atan2(e.endPoint.y - e.startPoint.y, e.endPoint.x - e.startPoint.x);

/** Çizginin p1 ucunu p0 etrafında hedef açıya döndür (uzunluğu koru); p0 sabitse p1, değilse ve p1 sabitse p0 */
function setAngle(e, a, fixed) {
  const L = len(e);
  if (fixed.has('p0') || !fixed.has('p1')) { e.endPoint.x = e.startPoint.x + L * Math.cos(a); e.endPoint.y = e.startPoint.y + L * Math.sin(a); }
  else { e.startPoint.x = e.endPoint.x - L * Math.cos(a); e.startPoint.y = e.endPoint.y - L * Math.sin(a); }
}
function nearestDir(cur, target) {
  // target ya da target+π'den cur'a yakın olanı
  const d = (x) => Math.abs(Math.atan2(Math.sin(x - cur), Math.cos(x - cur)));
  return d(target) <= d(target + Math.PI) ? target : target + Math.PI;
}

/**
 * @param {Map<number,object>} ents  id -> çalışma kopyası
 * @param {object[]} cons kısıtlamalar
 * @param {Set<number>} locked kullanıcının az önce değiştirdiği nesneler (mümkünse diğer taraf ayarlanır)
 * @returns {number} son hata
 */
export function solve(ents, cons, locked = new Set(), maxIter = 200) {
  // sabit noktalar
  const fixedPts = new Map(); // id -> Set(k)
  for (const c of cons) if (c.type === 'FIX') { const s = fixedPts.get(c.a.id) || new Set(); (c.a.k ? [c.a.k] : ['p0', 'p1', 'c']).forEach((k) => s.add(k)); fixedPts.set(c.a.id, s); }
  const fx = (id) => fixedPts.get(id) || new Set();
  let err = 0;
  for (let it = 0; it < maxIter; it++) {
    err = 0;
    for (const c of cons) {
      const A = ents.get(c.a.id), B = c.b ? ents.get(c.b.id) : null;
      if (!A || (c.b && !B)) continue;
      // hangi taraf ayarlanacak: kilitli/sabit olmayan
      const moveB = !(locked.has(c.b?.id) && !locked.has(c.a.id));
      switch (c.type) {
        case 'HOR': if (isLine(A)) { const e = Math.abs(A.endPoint.y - A.startPoint.y); err = Math.max(err, e); if (e > 1e-12) { if (fx(c.a.id).has('p1')) A.startPoint.y = A.endPoint.y; else A.endPoint.y = A.startPoint.y; } } break;
        case 'VER': if (isLine(A)) { const e = Math.abs(A.endPoint.x - A.startPoint.x); err = Math.max(err, e); if (e > 1e-12) { if (fx(c.a.id).has('p1')) A.startPoint.x = A.endPoint.x; else A.endPoint.x = A.startPoint.x; } } break;
        case 'PAR': case 'PERP': {
          if (!isLine(A) || !isLine(B)) break;
          const [S, T, sid] = moveB ? [A, B, c.b.id] : [B, A, c.a.id];
          const want = ang(S) + (c.type === 'PERP' ? Math.PI / 2 : 0);
          const tgt = nearestDir(ang(T), want);
          const e = Math.abs(Math.sin(ang(T) - tgt)) * len(T);
          err = Math.max(err, e);
          if (e > 1e-12 && !(fx(sid).has('p0') && fx(sid).has('p1'))) setAngle(T, tgt, fx(sid));
          break;
        }
        case 'EQ': {
          if (isLine(A) && isLine(B)) {
            const [S, T, sid] = moveB ? [A, B, c.b.id] : [B, A, c.a.id];
            const e = Math.abs(len(S) - len(T)); err = Math.max(err, e);
            if (e > 1e-12) {
              const a = ang(T), L = len(S), f = fx(sid);
              if (f.has('p1') && !f.has('p0')) { T.startPoint.x = T.endPoint.x - L * Math.cos(a); T.startPoint.y = T.endPoint.y - L * Math.sin(a); }
              else { T.endPoint.x = T.startPoint.x + L * Math.cos(a); T.endPoint.y = T.startPoint.y + L * Math.sin(a); }
            }
          } else if (isCirc(A) && isCirc(B)) { const [S, T] = moveB ? [A, B] : [B, A]; const e = Math.abs(S.radius - T.radius); err = Math.max(err, e); T.radius = S.radius; }
          break;
        }
        case 'COIN': {
          const pa = pt(A, c.a.k), pb = pt(B, c.b.k);
          if (!pa || !pb) break;
          const e = Math.hypot(pa.x - pb.x, pa.y - pb.y); err = Math.max(err, e);
          if (e <= 1e-12) break;
          const bFixed = fx(c.b.id).has(c.b.k), aFixed = fx(c.a.id).has(c.a.k);
          if ((moveB && !bFixed) || aFixed) { pb.x = pa.x; pb.y = pa.y; } else { pa.x = pb.x; pa.y = pb.y; }
          break;
        }
        case 'FIX': {
          for (const [k, v] of Object.entries(c.value || {})) { const p = pt(A, k); if (!p) continue; const e = Math.hypot(p.x - v.x, p.y - v.y); err = Math.max(err, e); p.x = v.x; p.y = v.y; }
          break;
        }
        case 'CONC': {
          if (!isCirc(A) || !isCirc(B)) break;
          const [S, T] = moveB ? [A, B] : [B, A];
          const e = Math.hypot(S.center.x - T.center.x, S.center.y - T.center.y); err = Math.max(err, e);
          T.center.x = S.center.x; T.center.y = S.center.y;
          break;
        }
        case 'LEN': {
          if (!isLine(A)) break;
          const e = Math.abs(len(A) - c.value); err = Math.max(err, e);
          if (e > 1e-12) { const a = ang(A); if (fx(c.a.id).has('p1') && !fx(c.a.id).has('p0')) { A.startPoint.x = A.endPoint.x - c.value * Math.cos(a); A.startPoint.y = A.endPoint.y - c.value * Math.sin(a); } else { A.endPoint.x = A.startPoint.x + c.value * Math.cos(a); A.endPoint.y = A.startPoint.y + c.value * Math.sin(a); } }
          break;
        }
        case 'RAD': if (isCirc(A)) { err = Math.max(err, Math.abs(A.radius - c.value)); A.radius = c.value; } break;
        default: break;
      }
    }
    if (err < 1e-9) break;
  }
  return err;
}

/** Kısıtlamanın görüntüleneceği nokta (ekran simgesi) */
export function glyphAnchor(e, k) {
  if (!e) return null;
  if (k && (k === 'p0' || k === 'p1' || k === 'c')) { const p = pt(e, k); return p ? { x: p.x, y: p.y } : null; }
  if (isLine(e)) return { x: (e.startPoint.x + e.endPoint.x) / 2, y: (e.startPoint.y + e.endPoint.y) / 2 };
  if (isCirc(e)) return { x: e.center.x + e.radius * 0.7, y: e.center.y + e.radius * 0.7 };
  return null;
}
