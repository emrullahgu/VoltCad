// AutoLISP sayı/açı ↔ dize dönüşümleri (RTOS, ANGTOS, DISTOF, ANGTOF, ATOF, CVUNIT) — saf mantık, durum yok.
// Ayrıntı: docs/features/autolisp.md. Ondalık ayraç AutoLISP'te her zaman noktadır (arayüz dilinden bağımsız).

const D2R = Math.PI / 180;

/** Nesne açısı (radyan) → [0, tam tur]: entget ve ActiveX eksi açı döndürmez (AutoCAD); 2π olduğu gibi kalır */
export function turn(a) { const T = 2 * Math.PI; return a >= 0 && a <= T ? a : ((a % T) + T) % T; }

/** Eksi sıfırı (-0.00) sıfıra çevirerek sabit basamak */
export function fixed(v, prec) {
  const s = Math.abs(v) < 1e21 ? v.toFixed(prec) : String(v);
  return /^-0(\.0*)?$/.test(s) ? s.slice(1) : s;
}

/** DIMZIN: 4 baştaki, 8 sondaki ondalık sıfırları bastırır */
function zin(s, dimzin) {
  if (dimzin & 8 && s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (dimzin & 4) s = s.replace(/^(-?)0\./, '$1.');
  return s;
}

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
/** x ≥ 0 → tam kısım + en çok 1/2^prec kesir */
function fraction(x, prec) {
  const den = 2 ** Math.min(Math.max(prec, 0), 8);
  const n = Math.round(x * den), whole = Math.floor(n / den), r = n - whole * den;
  if (!r) return { whole, frac: '' };
  const g = gcd(r, den);
  return { whole, frac: `${r / g}/${den / g}` };
}
/** İnç kısmı fit–inç gösteriminde: DIMZIN 0 sıfır fit ve tam sıfır inçi bastırır, 1 ikisini gösterir, 2 sıfır fiti, 3 sıfır inçi gösterir */
function feetInches(v, inchText, inchZero, dimzin) {
  const z = dimzin & 3, ft = v;
  const showFt = ft !== 0 || z === 1 || z === 2, showIn = !inchZero || z === 1 || z === 3 || !showFt;
  return (showFt ? `${ft}'` : '') + (showFt && showIn ? '-' : '') + (showIn ? `${inchText}"` : '');
}

/** (rtos n mode prec): 1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli */
export function rtos(v, mode = 2, prec = 4, dimzin = 0) {
  prec = Math.min(Math.max(prec | 0, 0), 20);
  if (!Number.isFinite(v)) return String(v);
  switch (mode) {
    case 1: { const [m, e] = v.toExponential(prec).split('e'); return `${zin(m, dimzin & 8)}E${e[0]}${e.slice(1).padStart(2, '0')}`; }
    case 3: {
      const sg = v < 0 ? '-' : '', a = Number(Math.abs(v).toFixed(prec)), ft = Math.floor(a / 12);
      const inch = zin(fixed(a - ft * 12, prec), dimzin & 8);
      return sg + feetInches(ft, inch, Number(inch) === 0, dimzin);
    }
    case 4: {
      const { whole, frac } = fraction(Math.abs(v), prec), ft = Math.floor(whole / 12), inch = whole - ft * 12;
      const sg = v < 0 && (whole || frac) ? '-' : '';
      return sg + feetInches(ft, (inch || !frac ? `${inch}${frac ? ' ' : ''}` : ft ? '0 ' : '') + frac, !inch && !frac, dimzin);
    }
    case 5: {
      const { whole, frac } = fraction(Math.abs(v), prec);
      return (v < 0 && (whole || frac) ? '-' : '') + (whole || !frac ? `${whole}${frac ? ' ' : ''}` : '') + frac;
    }
    default: return zin(fixed(v, prec), dimzin);
  }
}

/** (angtos rad mode prec): 0 derece, 1 derece/dakika/saniye, 2 grad, 3 radyan, 4 yön (N 45d E) — sonuç [0, tam tur) */
export function angtos(rad, mode = 0, prec = 0) {
  prec = Math.min(Math.max(prec | 0, 0), 8);
  const TAU = 2 * Math.PI;
  let a = rad % TAU; if (a < 0) a += TAU;
  const wrap = (v, full) => { const s = fixed(v, prec); return Number(s) >= full ? fixed(0, prec) : s; };
  switch (mode) {
    case 1: return dms(a / D2R, prec, 360);
    case 2: return `${wrap(a / D2R / 0.9, 400)}g`;
    case 3: return `${fixed(a, prec)}r`;
    case 4: {
      const d = a / D2R, eps = 1e-9;
      if (Math.abs(d) < eps || Math.abs(d - 360) < eps) return 'E';
      if (Math.abs(d - 90) < eps) return 'N';
      if (Math.abs(d - 180) < eps) return 'W';
      if (Math.abs(d - 270) < eps) return 'S';
      const ns = d < 180 ? 'N' : 'S', ew = d < 90 || d > 270 ? 'E' : 'W';
      const q = d < 90 ? 90 - d : d < 180 ? d - 90 : d < 270 ? 270 - d : d - 270;
      return `${ns} ${dms(q, prec, Infinity)} ${ew}`;
    }
    default: return wrap(a / D2R, 360);
  }
}
/** Ondalık derece → 45d30'0" (prec 0: derece, 1–2: dakika, 3–4: saniye, 5+: kesirli saniye) */
function dms(deg, prec, full) {
  const secDec = prec > 4 ? prec - 4 : 0;
  const unit = prec === 0 ? 1 : prec <= 2 ? 60 : 3600 * 10 ** secDec; // en küçük gösterilen parçaya yuvarla, sonra böl
  let n = Math.round(deg * unit);
  if (n >= full * unit) n = 0;
  const d = Math.floor(n / unit);
  if (prec === 0) return `${d}d`;
  if (prec <= 2) return `${d}d${n - d * 60}'`;
  const rest = n - d * unit, perMin = 60 * 10 ** secDec, m = Math.floor(rest / perMin), s = (rest - m * perMin) / 10 ** secDec;
  return `${d}d${m}'${s.toFixed(secDec)}"`;
}

const NUM = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/;
/** (atof s): baştaki sayı; sayı değilse 0.0 */
export function atof(s) { const m = NUM.exec(String(s)); return m ? Number(m[1]) : 0; }

/** (distof s): ondalık, bilimsel, kesirli (3 1/2) ve fit–inç (1'-6 1/2") uzunluk; çözülemezse null */
export function distof(s) {
  const x = String(s).trim();
  if (!x) return null;
  const m = /^([-+]?)(?:(\d+\.?\d*|\.\d+)(?:[eE]([-+]?\d+))?')?-?(?:(?:(\d+)[\s-]+)?(\d+)\/(\d+)|(\d+\.?\d*(?:[eE][-+]?\d+)?|\.\d+(?:[eE][-+]?\d+)?))?"?$/.exec(x);
  if (!m || (m[2] == null && m[5] == null && m[7] == null)) return null;
  if (m[6] != null && Number(m[6]) === 0) return null;
  const ft = m[2] == null ? 0 : Number(m[2] + (m[3] ? 'e' + m[3] : '')) * 12;
  const inch = m[5] != null ? Number(m[4] || 0) + Number(m[5]) / Number(m[6]) : m[7] != null ? Number(m[7]) : 0;
  return (m[1] === '-' ? -1 : 1) * (ft + inch);
}

/** (angtof s mode): radyan; çözülemezse null. Son ek (d g r) kipe baskındır */
export function angtof(s, mode = 0) {
  let x = String(s).trim();
  const surv = /^([NS])\s*(.*?)\s*([EW])$/i.exec(x);
  if (/^[NSEW]$/i.test(x)) return { E: 0, N: Math.PI / 2, W: Math.PI, S: 1.5 * Math.PI }[x.toUpperCase()];
  if (surv) {
    const q = angtof(surv[2], 1); if (q == null) return null;
    const n = surv[1].toUpperCase() === 'N', e = surv[3].toUpperCase() === 'E';
    return n ? (e ? Math.PI / 2 - q : Math.PI / 2 + q) : e ? 1.5 * Math.PI + q : 1.5 * Math.PI - q;
  }
  const m = /^([-+]?)(\d+\.?\d*|\.\d+)(?:([dDgGrR°])(?:(\d+\.?\d*)'(?:(\d+\.?\d*)")?)?)?$/.exec(x);
  if (!m) return null;
  const v = Number(m[2]), u = (m[3] || '').toLowerCase();
  const rad = u === 'g' || (!u && mode === 2) ? v * 0.9 * D2R : u === 'r' || (!u && mode === 3) ? v : (v + Number(m[4] || 0) / 60 + Number(m[5] || 0) / 3600) * D2R;
  const TAU = 2 * Math.PI, r = (m[1] === '-' ? -rad : rad) % TAU;
  return r < 0 ? r + TAU : r;
}

// ---------------- CVUNIT ----------------
// Tanım gereği kesin çarpanlar (SI; 1 in = 25,4 mm; 1 lb = 0,45359237 kg)
const LEN = { mm: 1e-3, millimeter: 1e-3, millimeters: 1e-3, cm: 1e-2, centimeter: 1e-2, centimeters: 1e-2, dm: 0.1, m: 1, meter: 1, meters: 1, metre: 1, metres: 1, km: 1000, kilometer: 1000, kilometers: 1000,
  inch: 0.0254, inches: 0.0254, in: 0.0254, '"': 0.0254, foot: 0.3048, feet: 0.3048, ft: 0.3048, "'": 0.3048, yard: 0.9144, yards: 0.9144, yd: 0.9144, mile: 1609.344, miles: 1609.344, mil: 2.54e-5 };
const ANG = { degree: D2R, degrees: D2R, deg: D2R, radian: 1, radians: 1, rad: 1, grad: 0.9 * D2R, grads: 0.9 * D2R, circle: 2 * Math.PI };
const MASS = { gram: 1e-3, grams: 1e-3, g: 1e-3, kilogram: 1, kilograms: 1, kg: 1, pound: 0.45359237, pounds: 0.45359237, lb: 0.45359237, tonne: 1000 };
const TIME = { second: 1, seconds: 1, sec: 1, minute: 60, minutes: 60, min: 60, hour: 3600, hours: 3600, hr: 3600, day: 86400, days: 86400 };
const AREA = { hectare: 1e4, hectares: 1e4, acre: 4046.8564224, acres: 4046.8564224 };
const VOL = { liter: 1e-3, liters: 1e-3, litre: 1e-3, litres: 1e-3, l: 1e-3 };
const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
function unitOf(name) {
  const s = String(name).trim().toLowerCase();
  const p = /^(sq|square|cu|cubic)\s+(.+)$/.exec(s);
  if (p) { const k = own(LEN, p[2]), n = /^s/.test(p[1]) ? 2 : 3; return k ? [`L${n}`, k ** n] : null; }
  for (const [dim, tbl] of [['L1', LEN], ['A', ANG], ['M', MASS], ['T', TIME], ['L2', AREA], ['L3', VOL]]) { const k = own(tbl, s); if (k) return [dim, k]; }
  return null;
}
const TEMP = { celsius: [1, 273.15], centigrade: [1, 273.15], kelvin: [1, 0], fahrenheit: [5 / 9, 459.67 * 5 / 9] };
/** (cvunit değer "inch" "cm") → sayı ya da null (bilinmeyen / uyumsuz birim) */
export function cvunit(v, from, to) {
  const tf = own(TEMP, String(from).trim().toLowerCase()), tt = own(TEMP, String(to).trim().toLowerCase());
  if (tf && tt) return (v * tf[0] + tf[1] - tt[1]) / tt[0];
  const a = unitOf(from), b = unitOf(to);
  return a && b && a[0] === b[0] ? (v * a[1]) / b[1] : null;
}
