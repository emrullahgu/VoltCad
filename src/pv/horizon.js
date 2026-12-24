// GES iklim zinciri — ufuk profili ve direkt bileşen maskesi (Dalga 3, pvweather). Saf, DOM'suz.
// Belge: docs/features/pvweather.md
//
// Ufuk profili: azimut → ufuk yüksekliği (derece). Güneş yüksekliği o azimuttaki ufuk yüksekliğinin altındaysa direkt (ve
// çevre-güneş) bileşen 0 kabul edilir — PVGIS'in uzak gölge (ufuk) yaklaşımıyla aynı ilke (Šúri, Huld, Dunlop, Ossenbrink
// (2007) Solar Energy 81:1295–1305 ve PVGIS kullanıcı kılavuzu "horizon"). Yaygın ışınım için isteğe bağlı gök görüş
// faktörü: yatay düzlem için SVF = (1/2π)·∫ cos² h(φ) dφ (izotropik gök, uzak ufuk; Dozier & Frew 1990, IEEE TGRS 28(5)).
//
// Biçimler (dosyalar kullanıcı tarafından sağlanır; program ufuk verisi dağıtmaz):
//  • PVGIS "printhorizon" CSV/JSON çıktısı: A (0 = güney, −90 = doğu, +90 = batı, ±180 = kuzey), H_hor [°]
//  • PVGIS kullanıcı ufuk dosyası: tek sütun yükseklik, kuzeyden başlayıp saat yönünde eşit aralıklı
//  • Genel iki sütun "azimut, yükseklik" (varsayılan kuzey = 0, saat yönünde; convention:'south' ile güney = 0)
//  • Elle: "0:5, 90:10, 180:3, 270:8" ya da [[az, el], …] ya da sabit sayı
// İç kural (sun.js ile aynı): azimut kuzeyden saat yönünde, 0…360.
import { t } from '../i18n.js';

const mod = (x, m) => ((x % m) + m) % m;

/**
 * Nokta listesinden normalize profil.
 * @param {Array<[number,number]|{az:number,el:number}>} pts
 * @returns {{az:number[], el:number[], source:string, name:string}}
 */
export function normalizeHorizon(pts, { source = 'manual', name = '' } = {}) {
  const arr = [];
  for (const p of pts || []) {
    const az = Array.isArray(p) ? +p[0] : +p?.az, el = Array.isArray(p) ? +p[1] : +p?.el;
    if (!Number.isFinite(az) || !Number.isFinite(el)) continue;
    arr.push([mod(az, 360), Math.max(-90, Math.min(90, el))]);
  }
  if (!arr.length) throw new Error(t('Ufuk profili boş'));
  arr.sort((a, b) => a[0] - b[0]);
  // aynı azimutta tekrar: en yüksek değer kalır (0 ve 360 aynı noktadır)
  const out = [];
  for (const [az, el] of arr) {
    const last = out[out.length - 1];
    if (last && Math.abs(last[0] - az) < 1e-9) last[1] = Math.max(last[1], el);
    else out.push([az, el]);
  }
  return { az: out.map((p) => p[0]), el: out.map((p) => p[1]), source, name };
}

/** Her yönde aynı ufuk yüksekliği */
export const flatHorizon = (el) => normalizeHorizon([[0, +el]], { source: 'flat', name: t('Sabit {el}°', { el: +el }) });

/**
 * Azimuttaki ufuk yüksekliği [°] — dairesel doğrusal ara değer.
 * @param {{az:number[], el:number[]}|null} h @param {number} az
 */
export function horizonElevation(h, az) {
  if (!h || !h.az?.length) return 0;
  const n = h.az.length;
  if (n === 1) return h.el[0];
  const a = mod(az, 360);
  let i = 0;
  while (i < n && h.az[i] <= a) i++;
  const i0 = (i - 1 + n) % n, i1 = i % n;
  const a0 = h.az[i0], a1 = h.az[i1];
  let span = mod(a1 - a0, 360); if (span === 0) span = 360;
  const f = mod(a - a0, 360) / span;
  return h.el[i0] + (h.el[i1] - h.el[i0]) * f;
}

/** Güneş ufkun üstünde mi? (direkt bileşen görünür mü) */
export function beamVisible(h, sunElevation, sunAzimuth) {
  if (!(sunElevation > 0)) return false;
  return sunElevation > horizonElevation(h, sunAzimuth);
}

/**
 * Seri maskesi: 1 = direkt görünür, 0 = ufuk (ya da gece) engeli.
 * @returns {Uint8Array}
 */
export function horizonMask(h, elevation, azimuth) {
  const n = elevation.length, m = new Uint8Array(n);
  for (let i = 0; i < n; i++) m[i] = beamVisible(h, elevation[i], azimuth[i]) ? 1 : 0;
  return m;
}

/**
 * Yatay düzlem gök görüş faktörü (engelsiz = 1): (1/2π)·∫ cos² h(φ) dφ, h < 0 için 0 alınır (açık ufuk).
 * İzotropik gök yaygın bileşenine çarpan olarak uygulanabilir (yaklaşım: eğik düzlemde azimuta göre ağırlık yok).
 */
export function skyViewFactor(h, step = 1) {
  if (!h) return 1;
  let s = 0, k = 0;
  for (let a = step / 2; a < 360; a += step) { const e = Math.max(0, horizonElevation(h, a)) * Math.PI / 180; s += Math.cos(e) ** 2; k++; }
  return k ? s / k : 1;
}

// ';' ya da sekme ayraçlı satırda virgül ondalık ayıracıdır; aksi hâlde virgül/boşluk ayraçtır
const splitLine = (line) => line.split(/[;\t]/.test(line) ? /[;\t]+/ : /[,\s]+/).map((x) => x.trim()).filter((x) => x !== '');
const num = (x) => { const v = +String(x).replace(',', '.'); return Number.isFinite(v) ? v : NaN; };

/**
 * Ufuk dosyası okuyucu (biçim kendiliğinden tanınır).
 * @param {string} text
 * @param {{convention?:'north'|'south', name?:string}} [opts]
 */
export function parseHorizon(text, opts = {}) {
  const s = String(text ?? '').replace(/^﻿/, '').trim();
  if (!s) throw new Error(t('Ufuk dosyası boş'));
  // PVGIS JSON
  if (s[0] === '{') {
    let j; try { j = JSON.parse(s); } catch { throw new Error(t('Ufuk JSON okunamadı')); }
    const prof = j?.outputs?.horizon_profile || j?.horizon_profile;
    if (!Array.isArray(prof)) throw new Error(t('JSON içinde horizon_profile yok'));
    return normalizeHorizon(prof.map((p) => [+p.A + 180, +p.H_hor]), { source: 'pvgis', name: opts.name || t('PVGIS ufuk profili') });
  }
  const lines = s.split(/\r\n|\r|\n/);
  // PVGIS printhorizon CSV: "A  H_hor  A_sun(w) …" başlığı
  const hi = lines.findIndex((l) => /\bH_hor\b/.test(l));
  if (hi >= 0) {
    const head = splitLine(lines[hi]);
    const ia = head.indexOf('A'), ih = head.indexOf('H_hor');
    if (ia < 0 || ih < 0) throw new Error(t('PVGIS ufuk başlığında A / H_hor yok'));
    const pts = [];
    for (let k = hi + 1; k < lines.length; k++) {
      const c = splitLine(lines[k]);
      if (c.length <= Math.max(ia, ih)) { if (pts.length) break; continue; }
      const a = num(c[ia]), e = num(c[ih]);
      if (!Number.isFinite(a) || !Number.isFinite(e)) { if (pts.length) break; continue; }
      pts.push([a + 180, e]);
    }
    return normalizeHorizon(pts, { source: 'pvgis', name: opts.name || t('PVGIS ufuk profili') });
  }
  // sayısal satırlar
  const rows = [];
  for (const l of lines) {
    if (/^\s*(#|\/\/)/.test(l)) continue;
    const c = splitLine(l).map(num);
    if (!c.length || c.some((v) => !Number.isFinite(v))) continue; // başlık / açıklama satırı
    rows.push(c);
  }
  if (!rows.length) throw new Error(t('Ufuk dosyasında sayısal veri yok'));
  const south = opts.convention === 'south';
  if (rows.every((r) => r.length === 1)) {
    // PVGIS kullanıcı dosyası: kuzeyden saat yönünde eşit aralık
    const n = rows.length, step = 360 / n;
    return normalizeHorizon(rows.map((r, i) => [i * step, r[0]]), { source: 'pvgis-user', name: opts.name || t('Kullanıcı ufuk dosyası') });
  }
  return normalizeHorizon(rows.map((r) => [south ? r[0] + 180 : r[0], r[1]]), { source: 'csv', name: opts.name || t('Ufuk profili (CSV)') });
}

/**
 * Elle profil: sayı (sabit), "az:el, az:el …" metni ya da nokta dizisi.
 */
export function manualHorizon(spec) {
  if (spec == null || spec === '') return null;
  if (typeof spec === 'number' || /^\s*-?\d+([.,]\d+)?\s*$/.test(String(spec))) return flatHorizon(num(spec));
  if (Array.isArray(spec)) return normalizeHorizon(spec);
  const pts = String(spec).split(/[;\n]|,(?=\s*-?\d+(?:[.,]\d+)?\s*[:=])/).map((p) => p.trim()).filter(Boolean).map((p) => {
    const m = /^(-?\d+(?:[.,]\d+)?)\s*[:=]\s*(-?\d+(?:[.,]\d+)?)$/.exec(p);
    if (!m) throw new Error(t('Ufuk noktası okunamadı: "{p}" (biçim: azimut:yükseklik)', { p }));
    return [num(m[1]), num(m[2])];
  });
  return normalizeHorizon(pts);
}

/** Saklama için düz nesne */
export const packHorizon = (h) => (h ? { az: h.az.map((v) => +v.toFixed(2)), el: h.el.map((v) => +v.toFixed(2)), source: h.source, name: h.name } : null);
export const unpackHorizon = (o) => (o && Array.isArray(o.az) && o.az.length ? normalizeHorizon(o.az.map((a, i) => [a, o.el[i]]), { source: o.source || 'manual', name: o.name || '' }) : null);
