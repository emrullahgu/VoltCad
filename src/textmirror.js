// Aynalanan yazı (TEXT, ATTDEF, ATTRIB, MTEXT) — saf mantık. Belge: docs/features/duzenleme-secenekleri.md ("Aynada yazı").
// SPDX-License-Identifier: GPL-3.0-or-later
//
// MIRRTEXT 0: yazı okunur kalır ve aynalanan kutusunun içinde durur. Yazı ekseni ters dönerse sol ve sağ yaslama yer değiştirir;
// dikey yön ters dönerse TEXT bir yazı boyu kayar, MTEXT'te üst ve alt yaslama yer değiştirir. İki kez aynalanan yazı eski hâline döner.
// MIRRTEXT 1: yazının kendisi aynalanır (TEXT: DXF 71 ters yazı biti; MTEXT: normal −Z).
const BACK = 2, UPSIDE = 4;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** Açı okunur mu: (−90°, 90°] */
const upright = (a) => { const w = wrap(a); return w > -Math.PI / 2 + 1e-9 && w <= Math.PI / 2 + 1e-9; };

/**
 * Yansıtılmış yazı ekseninin açısı (refl) ile özgün açıdan (r0) okunur açı. Okunur yazı okunur kalır; baş aşağı yazılmış yazı da öyle kalır.
 * @returns {{rot: number, flipU: boolean}} flipU: yazı ekseni yansıyanın tersine döndü (sol ↔ sağ); değilse dikey yön ters döndü
 */
export function readableMirror(refl, r0) {
  return upright(refl) === upright(r0) ? { rot: refl, flipU: false } : { rot: refl > 0 ? refl - Math.PI : refl + Math.PI, flipU: true };
}

const nonZero = (p) => p && (p.x !== 0 || p.y !== 0);
const shift = (p, dx, dy) => { if (p) { p.x += dx; p.y += dy; } };

/**
 * TEXT / öznitelik gövdesi: noktaları ve boyu dönüştürülmüş, açısı yeni verilmiş t'nin yaslamasını düzeltir.
 * @param o {flipU, h: yeni yazı boyu, width?: () => yazının genişliği (hizalı yazının sol alt noktası için; DWG'ye yazılır)}
 */
export function reseatText(t, { flipU, h, width = null }) {
  const ha = t.halign || 0, va = t.valign || 0, c = Math.cos(t.rotation), s = Math.sin(t.rotation);
  if (!flipU) {
    if (ha === 3 && nonZero(t.endPoint)) { const w = width?.() || 0, d = Math.hypot(t.endPoint.x - t.startPoint.x, t.endPoint.y - t.startPoint.y); if (w > 0 && d > 0) h *= d / w; } // hizalı (A): çizilen boy iki noktanın arasına göredir
    const k = (ha === 4 || va === 2 ? 0 : va === 3 ? h : -h) * (t.generationFlag & UPSIDE ? -1 : 1);
    shift(t.startPoint, -s * k, c * k);
    if (nonZero(t.endPoint)) shift(t.endPoint, -s * k, c * k);
    return;
  }
  if (ha === 3 || ha === 5) { const a = t.startPoint; if (nonZero(t.endPoint)) { t.startPoint = t.endPoint; t.endPoint = a; if (!a.x && !a.y) a.x = 1e-9; } return; }
  if (ha !== 0 && ha !== 2) return;
  const p = (ha || va) && nonZero(t.endPoint) ? t.endPoint : t.startPoint;
  t.halign = ha ? 0 : 2;
  if (!t.halign && !va) { t.startPoint = { ...t.startPoint, x: p.x, y: p.y }; t.endPoint = { ...(t.endPoint || {}), x: 0, y: 0 }; return; }
  // sol alt nokta: hizalama noktasından yazının genişliği ve dikey payı kadar geride
  const w = (t.halign ? -(width?.() || 0) : 0) * (t.generationFlag & BACK ? -1 : 1), v = va === 3 ? -h : va === 2 ? -h / 2 : 0;
  t.endPoint = { ...(t.endPoint || {}), x: p.x || p.y ? p.x : 1e-9, y: p.y }; // tam (0,0) belgede "nokta yok" demektir
  t.startPoint = { ...t.startPoint, x: p.x + c * w - s * v, y: p.y + s * w + c * v };
}

/** MTEXT: rot verilmişken yaslama (71) kutunun yeni yönüne göre değişir */
export function reseatMText(e, flipU) {
  const ap = (e.attachmentPoint || 1) - 1;
  if (!(ap >= 0 && ap < 9)) return;
  const col = ap % 3, row = Math.floor(ap / 3);
  e.attachmentPoint = (flipU ? row * 3 + (2 - col) : (2 - row) * 3 + col) + 1;
}

/** MIRRTEXT 1: ters yazı biti */
export const toggleBackward = (t) => { t.generationFlag = (t.generationFlag || 0) ^ BACK; };
/** Çizim için: {back: harfler ters, turn: 180° dön} (DXF 71: 2 ters, 4 baş aşağı) */
export function generationOf(t) {
  const g = t?.generationFlag | 0, up = !!(g & UPSIDE);
  return { back: !!(g & BACK) !== up, turn: up };
}
