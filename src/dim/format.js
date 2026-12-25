// Ölçü yazısı — değer biçimleri (DIMLUNIT, DIMFRAC, DIMZIN, DIMRND, DIMAUNIT, DIMAZIN), tolerans, sınır ve ikinci birim.
// Saf modül. SPDX-License-Identifier: GPL-3.0-or-later
//
// Yığınlar (kesir, sapma) MTEXT \S koduyla kurulur; sapma yığını \uE000 imiyle başlar: yerleşim (src/text/mtextlayout.js)
// onu DIMTFAC boyunda ve DIMTOLJ hizasında çizer.
import { dv } from './vars.js';

export const TOL_MARK = '\uE000';

/** Ondalık yazının sıfır bastırması: 4 öndeki, 8 sondaki sıfırlar */
function zeros(s, zin) {
  if (zin & 8 && s.includes('.')) s = s.replace(/\.?0+$/, '');
  if (zin & 4) s = s.replace(/^(-?)0\./, '$1.');
  return s;
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const roundTo = (v, r) => (r > 0 ? Math.round(v / r + (v < 0 ? -1e-9 : 1e-9)) * r : v);
/** Kayan nokta artığı yarım değeri aşağı yuvarlatmasın: 112,6 − 100,1 = 12,499999999999986 → 13 (12 değil) */
const halfUp = (a, dec) => (a > 0 ? a + (dec != null ? Math.min(1e-9 * Math.max(a, 1), 1e-6, 0.01 * 10 ** -dec) : 1e-12 * a) : a);
/** Kesir: 0 yatay yığın, 1 eğik yığın, 2 düz (3/4) */
const fraction = (n, d, frac) => (frac === 2 ? `${n}/${d}` : `\\S${n}${frac === 1 ? '#' : '/'}${d};`);

/**
 * Uzunluk biçimi. unit (DIMLUNIT): 1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli, 6 Windows (ondalık gibi).
 * 3 ve 4'te 1 birim = 1 inç (AutoCAD). zin: 0–3 fit / inç sıfırları, +4 öndeki, +8 sondaki sıfırlar.
 * @returns {string} MTEXT parçası
 */
export function fmtLength(v, o = {}) { // yuvarlanınca sıfır olan eksi değer '-0' yazılmaz
  const s = fmtLen(v, o);
  return s[0] === '-' && !/[1-9]/.test(s) ? s.slice(1) : s;
}
function fmtLen(v, { unit = 2, dec = 2, zin = 8, rnd = 0, sep = ',', frac = 0 } = {}) {
  v = roundTo(v, rnd);
  const neg = v < 0 ? '-' : '', a = halfUp(Math.abs(v), unit === 1 ? null : unit === 4 || unit === 5 ? 3 : dec), dot = (s) => (sep === '.' ? s : s.replace('.', sep));
  if (unit === 1) {
    let [m, x] = a.toExponential(dec).split('e');
    m = zin & 8 && m.includes('.') ? m.replace(/\.?0+$/, '') : m;
    return `${neg}${dot(m)}E${x[0]}${x.slice(1).padStart(2, '0')}`;
  }
  if (unit === 3 || unit === 4) {
    const den = 2 ** dec, fi = zin & 3; // 0: sıfır fit ve inç gizli · 1: ikisi de yazılır · 2: 0 fit yazılır, 0 inç gizli · 3: 0 inç yazılır, 0 fit gizli
    let feet, inch, tail = '', zeroIn;
    if (unit === 3) {
      const tot = +a.toFixed(dec);
      feet = Math.floor(tot / 12 + 1e-12); inch = tot - feet * 12;
      let s = inch.toFixed(dec); if (zin & 8 && s.includes('.')) s = s.replace(/\.?0+$/, '');
      zeroIn = !(inch > 0); tail = dot(s);
    } else {
      const n = Math.round(a * den); // kesir birimi sayısı
      feet = Math.floor(n / (12 * den)); const rest = n - feet * 12 * den, whole = Math.floor(rest / den), q = rest - whole * den;
      zeroIn = !rest;
      if (q) { const g = gcd(q, den); tail = `${whole || !(feet === 0 && (fi === 0 || fi === 3)) ? `${whole}${frac === 2 ? ' ' : ''}` : ''}${fraction(q / g, den / g, frac)}`; } else tail = String(whole);
    }
    const showF = feet > 0 || fi === 1 || fi === 2, showI = !zeroIn || fi === 1 || fi === 3 || !showF;
    return `${neg}${showF ? `${feet}'` : ''}${showF && showI ? '-' : ''}${showI ? `${tail}"` : ''}`;
  }
  if (unit === 5) {
    const den = 2 ** dec, n = Math.round(a * den), whole = Math.floor(n / den), q = n - whole * den;
    if (!q) return neg + whole;
    const g = gcd(q, den);
    return `${neg}${whole ? `${whole}${frac === 2 ? ' ' : ''}` : ''}${fraction(q / g, den / g, frac)}`;
  }
  const s = zeros(a.toFixed(dec), zin);
  return (Number(s) === 0 ? '' : neg) + dot(s);
}

/** Açı biçimi (radyan girer). unit (DIMAUNIT): 0 derece, 1 derece/dakika/saniye, 2 grad, 3 radyan. zin: 1 öndeki, 2 sondaki sıfırlar */
export function fmtAngle(rad, o = {}) {
  const s = fmtAbsAngle(Math.abs(rad), o);
  return (rad < 0 && /[1-9]/.test(s) ? '-' : '') + s; // eksi sınır değeri: işaret bütün yazının önünde, sıfırın önünde değil
}
function fmtAbsAngle(rad, { unit = 0, dec = 0, zin = 0, sep = ',' } = {}) {
  const z = (s) => zeros(s, (zin & 1 ? 4 : 0) | (zin & 2 ? 8 : 0));
  const dot = (s) => (sep === '.' ? s : s.replace('.', sep));
  if (unit === 2) return dot(z(halfUp((rad * 200) / Math.PI, dec).toFixed(dec))) + 'g';
  if (unit === 3) return dot(z(halfUp(rad, dec).toFixed(dec))) + 'r';
  const deg = halfUp((rad * 180) / Math.PI, unit === 1 || unit === 4 ? 4 : dec);
  if (unit === 1 || unit === 4) {
    if (dec <= 0) return `${Math.round(deg)}°`;
    if (dec <= 2) { const m = Math.round(deg * 60), mm = m % 60; return `${Math.floor(m / 60)}°${zin & 2 && !mm ? '' : `${mm}'`}`; }
    const p = Math.max(0, dec - 4), k = 3600 * 10 ** p, n = Math.round(deg * k), d = Math.floor(n / k), rest = (n - d * k) / 10 ** p, m = Math.floor(rest / 60 + 1e-12), s = rest - m * 60;
    const ss = z(s.toFixed(p));
    if (zin & 2 && !(s > 0)) return `${d}°${m ? `${m}'` : ''}`;
    return `${d}°${m}'${dot(ss)}"`;
  }
  return dot(z(deg.toFixed(dec))) + '°';
}

const wrap = (post, s, mark) => { const p = String(post || ''); if (!p) return s; const i = p.indexOf(mark); return i >= 0 ? p.slice(0, i) + s + p.slice(i + mark.length) : s + p; };
/** Önek içeren DIMPOST R / Ø simgesinin yerini alır */
const hasPrefix = (e) => { const p = String(e._dv?.DIMPOST || ''); return p.indexOf('<>') > 0; };

/** Değer + tolerans / sınırlar. f(v, tolerans mı) → yazı; k: değer çarpanı (ikinci birim) */
function withTol(e, v, f, k = 1) {
  const tp = dv(e, 'DIMTP') * k, tm = dv(e, 'DIMTM') * k;
  if (dv(e, 'DIMLIM')) return `\\S${TOL_MARK}${esc(f(v + tp))}^${esc(f(v - tm))};`;
  const main = f(v);
  if (!dv(e, 'DIMTOL')) return main;
  if (Math.abs(tp - tm) < 1e-12) {
    if (!tp) return main;
    const tolerance = `±${f(Math.abs(tp), true)}`, scale = dv(e, 'DIMTFAC');
    return scale === 1 ? main + tolerance : `${main}{\\H${scale}x;\\A${dv(e, 'DIMTOLJ')};${tolerance}}`;
  }
  const sg = (x) => { const s = f(Math.abs(x), true); return /[1-9]/.test(s) ? (x < 0 ? '-' : '+') + s : s; };
  return `${main}\\S${TOL_MARK}${esc(sg(tp))}^${esc(sg(-tm))};`;
}
const esc = (s) => s.replace(/\\S(\d+)[/#](\d+);/g, ' $1/$2').replace(/[\^#;/]/g, '\\$&'); // yığın içinde yığın olmaz

/** Ölçünün birincil değeri (DIMLFAC, önek / sonek, tolerans) */
export function primaryText(e, v, { angular = false, symbol = '' } = {}) {
  const sep = e._dsep || ',';
  if (angular) {
    const pr = e._aprec ?? 0, o = { unit: dv(e, 'DIMAUNIT'), zin: dv(e, 'DIMAZIN'), sep };
    const k = [1, 1, 0.9, 180 / Math.PI, 1][o.unit] * (Math.PI / 180); // sapmalar açı biriminde verilir
    return withTol(e, v, (x, tol) => fmtAngle(x, { ...o, dec: tol ? dv(e, 'DIMTDEC') : pr < 0 ? e._prec ?? 2 : pr }), k);
  }
  const o = { unit: dv(e, 'DIMLUNIT'), frac: dv(e, 'DIMFRAC'), sep };
  const s = withTol(e, v * Math.abs(e._lfac || 1), (x, tol) => fmtLength(x, tol ? { ...o, dec: dv(e, 'DIMTDEC'), zin: dv(e, 'DIMTZIN') } : { ...o, dec: e._prec ?? 2, zin: dv(e, 'DIMZIN'), rnd: dv(e, 'DIMRND') }));
  const post = e._dv?.DIMPOST || (e._suffix ? `<>${e._suffix}` : '');
  return (symbol && !hasPrefix(e) ? symbol : '') + wrap(post, s, '<>');
}
/** İkinci birim değeri (köşeli ayraçsız) */
export function alternateText(e, v) {
  const u = dv(e, 'DIMALTU'), k = dv(e, 'DIMALTF');
  const o = { unit: { 6: 4, 7: 5, 8: 2 }[u] || u, frac: u === 6 || u === 7 ? 2 : 0, sep: e._dsep || ',' };
  const s = withTol(e, v * Math.abs(e._lfac || 1) * k, (x, tol) => fmtLength(x, tol ? { ...o, dec: dv(e, 'DIMALTTD'), zin: dv(e, 'DIMALTTZ') } : { ...o, dec: dv(e, 'DIMALTD'), zin: dv(e, 'DIMALTZ'), rnd: dv(e, 'DIMALTRND') }), k);
  return wrap(String(e._dv?.DIMAPOST || ''), s, '[]');
}

/**
 * Ölçü yazısının tamamı (MTEXT dizgesi). Kullanıcı yazısında <> birincil, [] ikinci birim değeridir; tek boşluk: yazı yok.
 * DIMPOST'taki \X yazının geri kalanını ölçü çizgisinin altına alır.
 */
export function dimString(e, v, { angular = false, symbol = '' } = {}) {
  const raw = typeof e.text === 'string' ? e.text : '';
  if (raw && !raw.trim()) return '';
  const main = primaryText(e, v, { angular, symbol });
  const alt = !angular && dv(e, 'DIMALT') ? alternateText(e, v) : null;
  const secondary = alt == null ? '' : alt.startsWith('\\X') ? `\\X[${alt.slice(2)}]` : `${main.endsWith('\\X') ? '' : ' '}[${alt}]`;
  if (!raw || raw === '<>') return main + secondary;
  let s = raw;
  const hadAlt = s.includes('[]');
  if (hadAlt) s = s.split('[]').join(alt == null ? '' : `[${alt}]`);
  return s.split('<>').join(hadAlt ? main : main + secondary);
}
