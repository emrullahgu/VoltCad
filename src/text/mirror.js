// AYNALA'da yazı (MIRRTEXT). Yalnız MIRROR komutu ve tutamak aynalaması bu modu açar; diğer dönüşümler (blok, pano) etkilenmez.
//   0: yazı okunur kalır ve aynadaki bölgesinde durur: sola yaslı yazı sağa, üstten bağlı MTEXT alta yaslanır.
//   1: TEXT / öznitelik aynadaki gibi ters çizilir (DXF 71 = 2). MTEXT ters çizilemez, 0'daki gibi davranır (AutoCAD).
// SPDX-License-Identifier: GPL-3.0-or-later
let mode = null;

/** fn çalışırken yazıları MIRRTEXT değerine göre aynalar */
export function withMirrText(v, fn) {
  const old = mode;
  mode = v === 1 ? 1 : 0;
  try { return fn(); } finally { mode = old; }
}

const hasPt = (p) => !!p && (p.x !== 0 || p.y !== 0);
const same = (a, b) => Math.cos(a - b) > 0;

/**
 * TEXT / öznitelik gövdesi: noktalar aynalanmış, t.rotation okunur açıya getirilmiş olmalı.
 * @param t    yazı gövdesi  @param refl  aynadaki okuma yönü (rad)
 */
export function mirrorText(t, refl) {
  if (mode == null) return;
  if (mode === 1) { t.rotation = refl + Math.PI; t.generationFlag = (t.generationFlag | 0) ^ 2; return; }
  if (t.generationFlag & 6) return;
  const ha = t.halign || 0, va = t.valign || 0;
  if (same(refl, t.rotation)) { // okuma yönü aynı, yukarı yön ters: yazı aynadaki bölgesinde kalsın
    if (va === 1 || va === 3) t.valign = 4 - va;
    else if (va === 0 && ha !== 4) {
      const h = t.textHeight || 2.5, x = Math.sin(t.rotation) * h, y = -Math.cos(t.rotation) * h;
      const end = hasPt(t.endPoint);
      for (const p of [t.startPoint, end ? t.endPoint : null]) if (p) { p.x += x; p.y += y; }
    }
    return;
  }
  if (ha === 0) { // sol → sağ
    const p = va && hasPt(t.endPoint) ? t.endPoint : t.startPoint;
    t.halign = 2; t.endPoint = { x: p.x, y: p.y, z: p.z || 0 };
  } else if (ha === 2) {
    const p = hasPt(t.endPoint) ? t.endPoint : t.startPoint;
    t.halign = 0; t.startPoint = { x: p.x, y: p.y, z: p.z || 0 };
    t.endPoint = va ? { x: p.x, y: p.y, z: p.z || 0 } : { x: 0, y: 0, z: 0 };
  }
}

/** MTEXT: bağlantı noktası (1–9) aynadaki karşılığına geçer. now: yeni okuma açısı */
export function mirrorMText(e, refl, now) {
  if (mode == null) return;
  const ap = e.attachmentPoint || 1, c = (ap - 1) % 3, r = Math.floor((ap - 1) / 3);
  e.attachmentPoint = same(refl, now) ? (2 - r) * 3 + c + 1 : r * 3 + (2 - c) + 1;
}
