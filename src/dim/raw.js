// Dosyadan gelen ölçünün ham DXF kaydından okunan alanlar (nativize.js çevirisi ve smartdim.js dimInfo ortak kullanır)
// Belge: docs/features/olcu-komutlari.md. SPDX-License-Identifier: GPL-3.0-or-later
const near = (p, q) => p && q && Math.hypot(p.x - q.x, p.y - q.y) <= 1e-6 * Math.max(1, Math.abs(p.x), Math.abs(p.y));

/** Ham kayıttan ölçü alanları (alt sınıf başına ilk değer) — nokta uyuşmuyorsa (nesne düzenlendi) null */
export function rawOf(e) {
  const rec = e._pass?.rec;
  if (!Array.isArray(rec)) return null;
  const v = {};
  let sub = '';
  for (const [c, x] of rec) {
    if (c === 100) { sub = String(x).trim(); continue; }
    if (c >= 1000) break;
    if (!/^AcDb.*Dimension/.test(sub)) continue;
    if (v[c] === undefined) v[c] = x;
  }
  const pt = (c) => (v[c] !== undefined && v[c + 10] !== undefined ? { x: +v[c], y: +v[c + 10], z: 0 } : null);
  if (e.definitionPoint && !near(pt(10), e.definitionPoint)) return null;
  return { v, pt, sub };
}
