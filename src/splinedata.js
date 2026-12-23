// Ü3.4 — Rasyonel (ağırlıklı) ve kapalı SPLINE'ın DXF gidiş-dönüşü. LibreDWG, DXF'ten okurken ağırlıkları (kod 41) ve kapalılık
// bayrağını (70) vermez: yay + spline BİRLEŞTİR sonucu yeniden açılınca şekil değiştirirdi. Eksik bilgi VOLTCAD XDATA'sında da
// yazılır ve açılışta geri konur (kayıt: src/ext/dxfcompat.js). Belge: docs/features/duzenleme-secenekleri.md
const PART = 230, MAX_PARTS = 16; // XDATA dizgisi en çok 255 karakter

/** "nokta sayısı|kapalı|w*adet,w*adet…" — gerekmiyorsa ya da sığmıyorsa '' */
export function splineData(e) {
  if (e?.type !== 'SPLINE') return '';
  const w = e.weights, n = e.controlPoints?.length || 0, closed = (e.flag & 1) === 1;
  const rational = n > 0 && w?.length === n && w.every(Number.isFinite) && w.some((x) => x !== 1);
  if (!rational && !closed) return '';
  const runs = [];
  if (rational) for (const x of w) { const r = runs.at(-1); if (r && r[0] === x) r[1]++; else runs.push([x, 1]); }
  const s = `${n}|${closed ? 1 : 0}|${runs.map(([x, k]) => (k > 1 ? `${x}*${k}` : x)).join(',')}`;
  return s.length <= PART * MAX_PARTS ? s : '';
}
/** Okunan nesneye uygular; kontrol noktası sayısı değişmişse (başka programda düzenlenmiş) dokunmaz. Dönüş: uygulandı mı */
export function applySplineData(e, s) {
  const m = /^(\d+)\|([01])\|([\d.,*eE+-]*)$/.exec(s || '');
  if (!m || e?.type !== 'SPLINE' || +m[1] !== (e.controlPoints?.length || 0)) return false;
  if (m[3] && !e.weights?.length) {
    const w = [];
    for (const q of m[3].split(',')) { const [x, k = 1] = q.split('*').map(Number); if (!(x > 0 && k >= 1 && w.length + k <= +m[1])) return false; for (let i = 0; i < k; i++) w.push(x); }
    if (w.length !== +m[1]) return false;
    e.weights = w; e.flag = (e.flag || 0) | 4;
  }
  if (m[2] === '1') e.flag = (e.flag || 0) | 1;
  return true;
}
const pending = new WeakMap();
/** registerXdataField kayıtları: parçalar sırayla gelir, sonuncusunda uygulanır */
export const splineFields = Array.from({ length: MAX_PARTS }, (_, i) => ({
  key: `_spl${i}`, inBlocks: true, geometry: true,
  get: (e) => { const s = splineData(e), p = s.slice(i * PART, (i + 1) * PART); return p && p + (s.length > (i + 1) * PART ? '>' : ''); },
  set: (e, v) => {
    if (typeof v !== 'string' || e?.type !== 'SPLINE') return;
    const s = (i ? pending.get(e) || '' : '') + v;
    if (s.endsWith('>')) pending.set(e, s.slice(0, -1)); else { pending.delete(e); applySplineData(e, s); }
  },
}));
