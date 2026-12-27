// AutoCAD Color Index (ACI) tablosu
const BASE = ['#000000', '#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#808080', '#c0c0c0'];
const GRAYS = ['#333333', '#505050', '#696969', '#828282', '#bebebe', '#ffffff'];

function hsvToHex(h, s, v) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  const to = (x) => Math.round(x * 255).toString(16).padStart(2, '0');
  return '#' + to(f(5)) + to(f(3)) + to(f(1));
}

export const ACI = (() => {
  const t = new Array(256);
  for (let i = 0; i < 10; i++) t[i] = BASE[i];
  const vals = [1.0, 0.8, 0.6, 0.5, 0.3];
  for (let i = 10; i < 250; i++) {
    const hue = Math.floor((i - 10) / 10) * 15;
    const j = i % 10;
    t[i] = hsvToHex(hue, j % 2 ? 0.5 : 1, vals[Math.floor(j / 2)]);
  }
  for (let i = 250; i < 256; i++) t[i] = GRAYS[i - 250];
  return t;
})();

export function rgbIntToHex(n) {
  return '#' + (n & 0xffffff).toString(16).padStart(6, '0');
}

export function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/**
 * Hex rengine en yakın ACI indeksini bulur (DXF / DWG dışa aktarım için). ACI 7 hem beyaz hem siyahtır (kâğıtta siyah basar):
 * siyah ve siyaha en yakın renkler 7'dir, koyu kırmızı 18 değil (layerstates.js ve dxf/tableprops.js ile aynı kural).
 */
export function nearestAci(hex) {
  const [r, g, b] = hexToRgb(hex);
  let best = 7, bd = r * r + g * g + b * b;
  for (let i = 1; i < 256; i++) {
    const [r2, g2, b2] = hexToRgb(ACI[i]);
    const d = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

/** Rengi daha küçük numaralı bir ACI ile aynı olan indeksler (10=1, 50=2, 90=3, 130=4, 170=5, 210=6, 255=7): renkten geri bulunamaz */
export const ACI_TWIN = new Set([10, 50, 90, 130, 170, 210, 255]);

/** Arka plana göre beyaz/siyah (ACI 7) uyarlaması */
export function displayColor(hex, darkBg) {
  if (!darkBg && (hex === '#ffffff')) return '#000000';
  if (darkBg && hex === '#000000') return '#ffffff';
  return hex;
}

/** Katman rengini değiştirir. aci (ikiz indeks ipucu, ör. 10 ↔ 1) eski renge aittir: verilmezse silinir */
export function setLayerColor(L, hex, aci = null) {
  L.color = hex;
  if (ACI_TWIN.has(aci)) L.aci = aci; else delete L.aci;
}
