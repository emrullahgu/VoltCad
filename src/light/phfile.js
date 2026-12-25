// Fotometri dosyası katmanı (DOM'suz): EULUMDAT / IES LM-63'ün genişletilmiş okunması — IES TILT=INCLUDE ve TILT=<dosya>
// (lamba eğim çarpanları), tip B fotometrinin tip C'ye çevrilmesi; içerik özeti (hash) ve fflate ile sıkıştırılmış
// proje içi saklama. Tip C ve TILT=NONE dosyalarda sonuç src/photometry.js parseIes / parseLdt ile birebir aynıdır.
import { parseIes, parseLdt, iesTokens } from '../photometry.js';
import { C_DOMAIN, bracket, lampSetFlux } from './illum.js';
import { deflateSync, strToU8, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS } from '../inflatesafe.js';
import { bytesToBase64, base64ToBytes } from '../vcadfile.js';
import { t } from '../i18n.js';

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
/** what: alan adı ya da onu üreten işlev (etiket yalnız hata durumunda kurulur — sıcak döngülerde t() çağrılmaz) */
const num = (s, what) => {
  const v = parseFloat(String(s ?? '').trim().replace(',', '.'));
  if (!Number.isFinite(v)) throw new Error(t('{what} okunamadı ("{value}")', { what: typeof what === 'function' ? what() : what, value: String(s ?? '').trim().slice(0, 30) }));
  return v;
};

// ------------------------------------------------------------------ IES LM-63: başlık / TILT ayırma

/**
 * LM-63 metnini başlık satırları, TILT satırı ve sayısal belirteçlere ayırır.
 * @returns {{head:string[], tilt:string, tok:string[]}}
 */
function splitIes(text) {
  const lines = String(text).replace(/^[\uFEFF\s]*\n/, '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n');
  const i = lines.findIndex((l) => /^\s*TILT\s*=/i.test(l));
  if (i < 0) throw new Error(t('IES: TILT= satırı bulunamadı (LM-63 dosyası değil)'));
  return { head: lines.slice(0, i), tilt: lines[i].trim().replace(/^TILT\s*=\s*/i, '').trim(), body: lines.slice(i + 1).join(' ') };
}

/**
 * TILT bloğu: lamba-armatür geometrisi (1, 2, 3), çift sayısı N, N açı, N çarpan.
 * @param {string[]} tok @param {number} p başlangıç indeksi
 * @returns {{tilt:{geometry:number, angles:number[], mult:number[]}, next:number}}
 */
export function parseTiltBlock(tok, p = 0) {
  const geometry = Math.round(num(tok[p++], t('TILT lamba-armatür geometrisi')));
  const n = Math.round(num(tok[p++], t('TILT açı/çarpan sayısı')));
  if (!(geometry >= 1 && geometry <= 3)) throw new Error(t('TILT: lamba-armatür geometrisi 1, 2 ya da 3 olmalı (dosyada {geometry})', { geometry }));
  if (!(n >= 1) || p + 2 * n > tok.length) throw new Error(t('TILT: {n} açı/çarpan çifti okunamadı', { n }));
  const angles = [], mult = [];
  for (let k = 0; k < n; k++) angles.push(num(tok[p++], () => t('TILT açısı')));
  for (let k = 0; k < n; k++) mult.push(num(tok[p++], () => t('TILT çarpanı')));
  for (let k = 1; k < n; k++) if (!(angles[k] > angles[k - 1])) throw new Error(t('TILT açıları artan sırada değil'));
  if (mult.some((m) => !(m >= 0))) throw new Error(t('TILT çarpanları negatif olamaz'));
  return { tilt: { geometry, angles, mult }, next: p };
}

/**
 * Genişletilmiş IES LM-63 okuyucu: TILT=NONE / INCLUDE / <dosya adı>, fotometri tipi C (1) ve B (2; C'ye çevrilir).
 * @param {{tiltText?: string}} [o] TILT=<dosya> için o dosyanın metni (yoksa çarpan 1 alınır, uyarı verilir)
 */
export function parseIesEx(text, name = '', { tiltText = null } = {}) {
  const { head, tilt: tiltKey, body } = splitIes(text);
  const warnings = [];
  let tilt = null, p = 0;
  const T = tiltKey.toUpperCase();
  const { tok, decimalComma } = iesTokens(body, T === 'INCLUDE' ? (x) => parseTiltBlock(x, 0).next : undefined);
  if (decimalComma) warnings.push(t('Dosyada ondalık virgül kullanılmış (LM-63 ondalık nokta ister); değerler ondalık olarak okundu'));
  if (T === 'INCLUDE') {
    const r = parseTiltBlock(tok, 0);
    tilt = { ...r.tilt, source: 'INCLUDE' }; p = r.next;
  } else if (T !== 'NONE') {
    if (tiltText) {
      const r = parseTiltBlock(String(tiltText).split(/[\s,]+/).filter(Boolean), 0);
      tilt = { ...r.tilt, source: tiltKey };
    } else warnings.push(t('TILT={file}: dış eğim dosyası verilmedi; lamba eğim çarpanı 1 alındı', { file: tiltKey }));
  }
  const rest = tok.slice(p);
  if (rest.length < 13) throw new Error(t('IES: fotometrik veri satırları eksik'));
  const ptype = Math.round(num(rest[5], t('IES fotometri tipi')));
  let ph;
  if (ptype === 1) {
    // tip C: mevcut ayrıştırıcıya TILT=NONE ile verilir (anahtar sözcükler ve sürüm kuralları aynı kalır)
    ph = parseIes([...head, 'TILT=NONE', rest.join(' ')].join('\n'), name);
  } else if (ptype === 2) {
    ph = typeBToC(head, rest, name);
  } else throw new Error(t('IES: fotometri tipi {type} desteklenmez (C ve B desteklenir)', { type: ptype === 3 ? 'A' : ptype }));
  ph.warnings.push(...warnings);
  if (tilt) {
    ph.tilt = tilt;
    ph.info.tilt = t('{source}: geometri {geometry}, {n} açı ({from}…{to}°)', { source: tilt.source, geometry: tilt.geometry, n: tilt.angles.length, from: tilt.angles[0], to: tilt.angles[tilt.angles.length - 1] });
  }
  return ph;
}

// ------------------------------------------------------------------ tip B → tip C

/**
 * Tip B yönü (H: yatay/yanal açı, V: düşey açı; derece) → armatür yerel tip C çerçevesi.
 * B çerçevesi: ana eksen x_B (H = V = 0), kutup ekseni yanal yatay y_B, z_B yukarı; d_B = (cosH·cosV, sinH, cosH·sinV).
 * Eşleme (kabul): x_B → nadir (−Z_C), y_B → C90 (+Y_C), z_B → C0 (+X_C). Projektör hedefe eğimle (tilt) çevrilir.
 */
export function bToC(H, V) {
  const h = H * D2R, v = V * D2R;
  const xb = Math.cos(h) * Math.cos(v), yb = Math.sin(h), zb = Math.cos(h) * Math.sin(v);
  const X = zb, Y = yb, Z = -xb;
  const hz = Math.hypot(X, Y);
  return { C: hz > 1e-12 ? (((Math.atan2(Y, X) * R2D) % 360) + 360) % 360 : 0, gamma: Math.atan2(hz, -Z) * R2D };
}
/** Tip C yönü → tip B (H, V) [derece]; V ∈ (−180, 180] */
export function cToB(C, gamma) {
  const c = C * D2R, g = gamma * D2R;
  const X = Math.sin(g) * Math.cos(c), Y = Math.sin(g) * Math.sin(c), Z = -Math.cos(g);
  const xb = -Z, yb = Y, zb = X;
  return { H: Math.asin(Math.max(-1, Math.min(1, yb))) * R2D, V: Math.atan2(zb, xb) * R2D };
}

/** B ızgarasında çift doğrusal enterpolasyon (simetri: yatay açılar 0'dan başlıyorsa |H|, düşey 0'dan başlıyorsa |V|) */
function bIntensity(B, H, V) {
  if (B.symH) H = Math.abs(H);
  if (B.symV) V = Math.abs(V);
  const hA = B.h, vA = B.v;
  if (H < hA[0] - 1e-9 || H > hA[hA.length - 1] + 1e-9 || V < vA[0] - 1e-9 || V > vA[vA.length - 1] + 1e-9) return 0;
  const [i, t] = hA.length > 1 ? bracket(hA, H) : [0, 0];
  const [j, u] = bracket(vA, V);
  const row = (k) => { const r = B.cd[k]; return u === 0 ? r[j] : r[j] + (r[j + 1] - r[j]) * u; };
  const a = row(i);
  return t === 0 ? a : a + (row(i + 1) - a) * t;
}

function typeBToC(head, tok, name) {
  const warnings = [];
  let version = 'LM-63-1986';
  const first = (head[0] || '').trim();
  if (/^IES(NA)?\s*[:\d]/i.test(first)) version = first;
  const kw = {};
  let last = null;
  for (const s0 of head) {
    const m = /^\[([^\]]+)\]\s*(.*)$/.exec(s0.trim());
    if (!m) continue;
    const key = m[1].trim().toUpperCase();
    if (key === 'MORE' && last) kw[last] += ' ' + m[2]; else { kw[key] = kw[key] ? `${kw[key]} ${m[2]}` : m[2]; last = key; }
  }
  let p = 0;
  // what: dizgi ya da işlev; IES etiketi yalnız hata durumunda kurulur
  const nx = (what) => num(tok[p++], () => t('IES {what}', { what: typeof what === 'function' ? what() : what }));
  const nLamps = nx(t('lamba adedi')), lmPerLamp = nx(t('lamba akısı')), mult = nx(t('çarpan'));
  const nV = Math.round(nx(t('düşey açı sayısı'))), nH = Math.round(nx(t('yatay açı sayısı')));
  p++; // fotometri tipi (2)
  const utype = Math.round(nx(t('birim tipi')));
  const width = nx(t('en')), length = nx(t('boy')), height = nx(t('yükseklik'));
  const BF = nx(t('balast faktörü')), second = nx(t('balast-lamba faktörü / dosya üretim türü')), watts = nx(t('giriş gücü'));
  const year = +(/LM-63-(\d{4})/i.exec(version)?.[1] || (/^IESNA\s*91/i.test(version) ? 1991 : 1986));
  const BLPF = year < 2002 ? second : 1;
  if (!(nV >= 2) || !(nH >= 1)) throw new Error(t('IES: geçersiz açı sayısı (düşey {nV}, yatay {nH})', { nV, nH }));
  if (tok.length < p + nV + nH + nV * nH) throw new Error(t('IES: sayısal veri eksik'));
  const lblV = () => t('düşey açı'), lblH = () => t('yatay açı');
  const v = []; for (let k = 0; k < nV; k++) v.push(nx(lblV));
  const h = []; for (let k = 0; k < nH; k++) h.push(nx(lblH));
  for (let k = 1; k < nV; k++) if (!(v[k] > v[k - 1])) throw new Error(t('IES düşey açılar artan sırada değil'));
  for (let k = 1; k < nH; k++) if (!(h[k] > h[k - 1])) throw new Error(t('IES yatay açılar artan sırada değil'));
  if (h[0] < -90 - 1e-9 || h[nH - 1] > 90 + 1e-9 || v[0] < -90 - 1e-9 || v[nV - 1] > 90 + 1e-9) throw new Error(t('IES tip B: açılar −90…90° aralığında olmalı (yatay {h0}…{h1}, düşey {v0}…{v1})', { h0: h[0], h1: h[nH - 1], v0: v[0], v1: v[nV - 1] }));
  const f = mult * (BF > 0 ? BF : 1) * (BLPF > 0 ? BLPF : 1);
  const cd = [];
  const lblI = () => t('ışık şiddeti');
  for (let a = 0; a < nH; a++) { const row = []; for (let k = 0; k < nV; k++) row.push(nx(lblI) * f); cd.push(row); }
  if (tok.length > p) warnings.push(t('Dosya sonunda {n} fazla değer yok sayıldı', { n: tok.length - p }));
  const symH = h[0] >= -1e-9, symV = v[0] >= -1e-9;
  const B = { h, v, cd, symH, symV };
  // simetri: ±H ayna → Y_C aynası (C0–C180 düzlemi), ±V ayna → X_C aynası (C90–C270 düzlemi)
  const sym = symH && symV ? 'quad' : symH ? 'c0' : symV ? 'c90' : 'none';
  const step = (a) => { let m = Infinity; for (let k = 1; k < a.length; k++) m = Math.min(m, a[k] - a[k - 1]); return m; };
  const minStep = Math.min(step(h), step(v));
  const dG = Math.max(0.25, Math.min(1, Number.isFinite(minStep) ? minStep / 2 : 1));
  const dC = Math.max(1, Math.min(2.5, Number.isFinite(minStep) ? minStep : 2.5));
  const gAngles = []; for (let g = 0; g <= 180 + 1e-9; g += dG) gAngles.push(+g.toFixed(6));
  const [c0, c1] = C_DOMAIN[sym];
  const nC = Math.round((c1 - c0) / dC);
  const planes = [];
  for (let i = 0; i <= nC; i++) {
    const a = +(c0 + ((c1 - c0) * i) / nC).toFixed(6);
    if (sym === 'none' && i === nC) break; // 360 = 0
    planes.push({ a, v: gAngles.map((g) => { const b = cToB(a, g); return bIntensity(B, b.H, b.V); }) });
  }
  warnings.push(t('Tip B fotometri tip C\'ye çevrildi (ana eksen nadire, {nC} C düzlemi × {nG} γ, {dC}° × {dG}°); projektör yönü eğimle verilir', { nC: planes.length, nG: gAngles.length, dC, dG }));
  let Imax = 0;
  for (const pl of planes) for (const x of pl.v) if (x > Imax) Imax = x;
  const absolute = lmPerLamp < 0;
  return {
    format: 'IES', fileName: name, sym, gAngles, planes, pa: planes.map((q) => q.a), Imax,
    phiLamp: absolute ? null : nLamps * lmPerLamp, absolute, warnings,
    info: { version, keywords: kw, lumName: kw.LUMINAIRE || kw.LUMCAT || '', lumNo: kw.LUMCAT || '', company: kw.MANUFAC || '', nLamps, lmPerLamp, mult, BF, BLPF, year, fileGenType: year >= 2019 ? second : null, watt: watts, ptype: 2, utype, dims: { width, length, height }, hAngles: h, converted: 'B→C', typeB: B },
  };
}

// ------------------------------------------------------------------ genel giriş

/**
 * Biçimi içerikten (yoksa uzantıdan) belirler; IES'de TILT ve tip B desteklenir. EULUMDAT'ta ölçüm eğimi
 * (satır 25) sıfırdan farklıysa uyarı eklenir (dağılım olduğu gibi kullanılır).
 */
export function parsePhotometryEx(text, name = '', o = {}) {
  const s = String(text).replace(/^﻿/, '');
  if (/^\s*IES(NA)?\s*[:\d]/i.test(s) || /^[ \t]*TILT[ \t]*=/im.test(s) || /\.ies$/i.test(name)) return parseIesEx(s, name, o);
  const ph = parseLdt(s, name);
  const lines = s.replace(/\r\n?/g, '\n').split('\n');
  const tiltMeas = parseFloat(String(lines[24] ?? '').trim().replace(',', '.'));
  const mm = (k) => { const v = parseFloat(String(lines[k] ?? '').trim().replace(',', '.')); return Number.isFinite(v) && v > 0 ? v : 0; };
  ph.info.emitL = mm(15); ph.info.emitW = mm(16); // satır 16–17: ışık yayan alan boy (çap) / en [mm]
  if (Number.isFinite(tiltMeas) && Math.abs(tiltMeas) > 1e-9) ph.warnings.push(t('EULUMDAT ölçüm eğimi {tilt}° (satır 25): dağılım olduğu gibi kullanılır, armatür eğimini buna göre girin', { tilt: tiltMeas }));
  return ph;
}

// ------------------------------------------------------------------ içerik özeti ve saklama

/** İçerik özeti (kriptografik değildir; yinelenen dosyaları ayırt etmek için): 'ph' + 16 onaltılık hane (2 × 32 bit FNV-1a/murmur karışımı) */
export function hashText(text) {
  const s = String(text).replace(/\r\n?/g, '\n');
  let h1 = 0xdeadbeef ^ s.length, h2 = 0x41c6ce57 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const hx = (n) => (n >>> 0).toString(16).padStart(8, '0');
  return 'ph' + hx(h2) + hx(h1);
}

/** Dosya metnini proje verisine uygun kayda çevirir: küçükse düz, değilse deflate + base64 */
export function packText(name, text) {
  const t = String(text);
  const rec = { name: String(name || ''), size: t.length, hash: hashText(t) };
  if (t.length <= 4096) return { ...rec, enc: 'txt', data: t };
  return { ...rec, enc: 'deflate', data: bytesToBase64(deflateSync(strToU8(t), { level: 9 })) };
}
/** packText kaydından metin; bozuksa Error */
export function unpackText(rec) {
  if (!rec || typeof rec !== 'object') throw new Error(t('Fotometri kaydı yok'));
  if (rec.enc === 'txt' || rec.enc == null) return String(rec.data ?? rec.text ?? '');
  if (rec.enc === 'deflate') return strFromU8(inflateLimited(base64ToBytes(String(rec.data || '')), INFLATE_LIMITS.photometry));
  throw new Error(t('Bilinmeyen fotometri kodlaması: {enc}', { enc: rec.enc }));
}

/**
 * Proje verisinde saklama sınırları (karakter). Proje verisi .vcad'e ve tarayıcı yerel deposuna (pano projesiyle
 * birlikte, kota ≈ 5 MB) yazılır; sınırsız fotometri metni yerel kaydı sessizce durdurabilir.
 *   MAX_FILE_CHARS: tek dosyanın ham metni (gerçek EULUMDAT / IES dosyaları genellikle < 200 kB)
 *   MAX_LIB_CHARS:  kütüphanede saklanan (sıkıştırılmış) verinin toplamı
 */
export const MAX_FILE_CHARS = 1000000;
export const MAX_LIB_CHARS = 1500000;
/** Kütüphanede saklanan dosya verisinin toplam boyu (karakter) */
export function libStoredChars(lib) {
  let n = 0;
  for (const r of Object.values(lib?.files || {})) n += String(r?.data ?? r?.text ?? '').length;
  return n;
}

/**
 * Fotometri kütüphanesi: {files: {hash: kayıt}} içinde dosya ekler (aynı içerik bir kez saklanır).
 * Sınır aşılırsa Error (kütüphane değişmez): tek dosya > MAX_FILE_CHARS ya da toplam saklanan > MAX_LIB_CHARS.
 * @returns {string} hash
 */
export function addFile(lib, name, text) {
  lib.files = lib.files || {};
  const txt = String(text);
  if (txt.length > MAX_FILE_CHARS) throw new Error(t('Fotometri dosyası çok büyük ({size} kB > {max} kB) — projeye eklenmedi', { size: Math.round(txt.length / 1000), max: MAX_FILE_CHARS / 1000 }));
  const rec = packText(name, txt);
  if (lib.files[rec.hash]) return rec.hash;
  const total = libStoredChars(lib) + String(rec.data).length;
  if (total > MAX_LIB_CHARS) throw new Error(t('Projedeki fotometri verisi sınırı aşılıyor ({size} kB > {max} kB) — kullanılmayan tipleri silin', { size: Math.round(total / 1000), max: MAX_LIB_CHARS / 1000 }));
  lib.files[rec.hash] = rec;
  return rec.hash;
}
/** Hiçbir tipin kullanmadığı dosyaları siler; silinen sayısı */
export function pruneFiles(lib) {
  const used = new Set((lib.types || []).map((t) => t.hash));
  let n = 0;
  for (const h of Object.keys(lib.files || {})) if (!used.has(h)) { delete lib.files[h]; n++; }
  return n;
}

const phCache = new Map(); // hash → ph (ayrıştırma bir kez)
/**
 * Saklanan tip kayıtlarını hesap tiplerine çevirir.
 * Kayıt: {id, name?, hash, phi?: Φ_kullanıcı [lm] (boş: dosya), lampSet?: number|'sum', Hm?: m, c0?: °, emitL?, emitW?: m (boş: dosyadan)}
 * @returns {{types: object[], errors: string[]}}
 */
export function typesFromLibrary(lib, { emitFromFile = true } = {}) {
  const out = [], errors = [];
  for (const r of lib?.types || []) {
    const rec = lib.files?.[r.hash];
    if (!rec) { errors.push(t('Tip {id}: fotometri dosyası projede yok', { id: r.id })); continue; }
    let ph = phCache.get(r.hash);
    if (!ph) {
      try { ph = parsePhotometryEx(unpackText(rec), rec.name); } catch (err) { errors.push(t('Tip {id} ({file}): {message}', { id: r.id, file: rec.name, message: err.message })); continue; }
      phCache.set(r.hash, ph);
      if (phCache.size > 64) phCache.delete(phCache.keys().next().value);
    }
    const phi = +String(r.phi ?? '').replace(',', '.');
    const lampSet = r.lampSet === 'sum' ? 'sum' : Math.max(0, Math.round(+r.lampSet || 0));
    // kullanıcı Φ'si seçilen lamba setinin akısının yerine geçer: k = Φ_kullanıcı/Φ_set · Φ_set/Φ₁
    const base = ph.absolute ? null : lampSetFlux(ph, lampSet).flux;
    const fluxScale = !ph.absolute && phi > 0 && base > 0 ? phi / base : 1;
    const dims = emitDims(ph);
    out.push({
      id: String(r.id), name: r.name || ph.info?.lumName || rec.name, file: rec.name, hash: r.hash, ph, fluxScale,
      lampSet, Hm: r.Hm, c0: +r.c0 || 0,
      emitL: Number.isFinite(+r.emitL) && r.emitL !== '' && r.emitL != null ? +r.emitL : emitFromFile ? dims.L : 0,
      emitW: Number.isFinite(+r.emitW) && r.emitW !== '' && r.emitW != null ? +r.emitW : emitFromFile ? dims.W : 0,
    });
  }
  return { types: out, errors };
}

/** IES açıklığı yuvarlak mı: en az bir ölçü negatif, diğeri artı değil (biri artı, biri eksi: yatay silindir → dikdörtgen izdüşüm) */
export const iesRound = (d) => !!d && (d.width < 0 || d.length < 0) && !(d.width > 0) && !(d.length > 0);

/**
 * Işık yayan yüzey boyutları [m] → {L: yerel X (C0–C180) doğrultusu, W: yerel Y (C90–C270) doğrultusu}.
 * EULUMDAT satır 16–17 (ışık yayan alan boy/çap ve en, mm; en 0 → yuvarlak): C0 düzlemi armatürün kısa eksenine paraleldir;
 * boy C90–C270, en C0–C180 doğrultusundadır (GLDF şemasıyla aynı).
 * IES LM-63: C0 düzlemi armatür boyuna paraleldir; boy C0–C180, genişlik C90–C270 doğrultusundadır (birim 1 = ft, 2 = m;
 * negatif değer yuvarlak biçim). Kurala uymayan üretici dosyasında tip kaydındaki emitL / emitW ile elle verilir.
 */
export function emitDims(ph) {
  const i = ph?.info || {};
  if (ph?.format === 'EULUMDAT') {
    const a = i.emitL ?? 0, b = i.emitW ?? 0;
    if (a > 0) return { L: (b > 0 ? b : a) / 1000, W: a / 1000 };
    return { L: 0, W: 0 };
  }
  if (ph?.format === 'IES' && i.dims) {
    const k = i.utype === 1 ? 0.3048 : 1;
    const w = Math.abs(i.dims.width || 0) * k, l = Math.abs(i.dims.length || 0) * k;
    if (iesRound(i.dims)) return { L: Math.max(w, l), W: Math.max(w, l) };
    return { L: l, W: w };
  }
  return { L: 0, W: 0 };
}
