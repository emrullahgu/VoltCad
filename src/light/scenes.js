// Işık sahneleri, kontrol grupları, sonuç bayatlama ve DALI denetimi — saf mantık (DOM yok).
// Arayüz ve kayıt: src/ext/scenes.js · Belge: docs/features/scenes.md
//
// Model:
//  - Kontrol grubu: aynı anda anahtarlanan / karartılan armatürler. Varsayılan grup armatürün elektrik devresidir
//    (bağlantı grafiği / AUTODEVRE PANO + DEVRE öznitelikleri); armatüre elle grup atanabilir (e._lgrp.g).
//  - Sahne: grup başına karartma düzeyi k_g ∈ [0, 1] (ışık akısı oranı).
//  - Doğrudan bileşen ışık akısına göre doğrusaldır (E = Σ k_i·I_i·f/d², k_i armatür akı çarpanı); bu yüzden
//    her grubun %100 sonucu (E_g) bir kez hesaplanır, sahne E = Σ_g k_g·E_g doğrusal toplamıyla anında bulunur.
//    (Radyozite eklendiğinde de kaynak terimine göre doğrusaldır; UGR doğrusal DEĞİLDİR — sahne başına ayrıca hesaplanmalı.)
//  - Bayatlama: çalışma, hesapladığı armatürlerin UID'sini ve parmak izini (konum, dönüş, ölçek, tip, öznitelik…) saklar.
//    Armatür silinir / taşınır / düzenlenir, alana yeni armatür girer ya da armatür tipleri değişirse sonuç "bayat" olur.
//  - DALI (IEC 62386): hat başına en çok 64 kısa adres (0–63), 16 grup (0–15), 16 sahne; bus güç kaynağı akımı
//    (kullanıcı değeri, standart üst sınır 250 mA), cihaz başına bus akımı (≤ 2 mA) ve bus kablosu gerilim düşümü (≤ 2 V).
//    Madde numaraları kullanıcının lisanslı IEC 62386-101 / -102 nüshasıyla doğrulanmalıdır.
import { illuminanceAt, measureSpec } from './illum.js';
import { deflateSync } from 'three/examples/jsm/libs/fflate.module.js';
import { inflateLimited, INFLATE_LIMITS } from '../inflatesafe.js';
import { numLocale, t } from '../i18n.js';

// ------------------------------------------------------------------ sabitler

/** DALI sistem sınırları (IEC 62386-101/-102; doğrulanmalı) — bkz. scenes.md */
export const DALI_LIMITS = Object.freeze({
  addresses: 64, // kısa adres 0–63
  groups: 16, // grup adresi 0–15
  scenes: 16, // sahne 0–15
  gearMA: 2, // kontrol cihazı başına en büyük bus akımı [mA]
  psuMaxMA: 250, // bus güç kaynağı akım üst sınırı [mA]
  dropMaxV: 2, // bus kablosunda izin verilen en büyük gerilim düşümü [V]
  lenMaxM: 300, // önerilen en büyük bus uzunluğu [m] (2 V / 250 mA / 1,5 mm² ile tutarlı)
});
/** Bakırın 20 °C iletkenliği κ [m/(Ω·mm²)] — gerilim düşümü hesabında */
export const KAPPA_CU = 56;
/** Saklama sınırları */
export const LIMITS = Object.freeze({ studies: 50, scenes: 64, groups: 256, lines: 64, name: 80, storeChars: 4_000_000 });
/** Grup kaynakları */
export const GROUP_SRC_TR = { elle: t('elle atanmış'), devre: t('elektrik devresi'), yok: t('devresiz') };

const clampName = (s, d = '') => String(s ?? d).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, LIMITS.name) || d;
const upTr = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR');
const finite = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);

// ------------------------------------------------------------------ karartma

/** Karartma düzeyini [0, 1] aralığına getirir (geçersiz: def) */
export function clampLevel(k, def = 1) {
  const v = +k;
  if (!Number.isFinite(v)) return def;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * DALI doğrudan ark güç düzeyi n (0–254) → ışık oranı (0…1). IEC 62386-102 logaritmik karartma eğrisi:
 *   X(n) = 10^((n − 1)/(253/3) − 1) %   (n = 1 → %0,1; n = 254 → %100);   n = 0 → kapalı.
 */
export function arcToFraction(n) {
  const a = Math.round(+n);
  if (!(a >= 1)) return 0;
  const m = Math.min(254, a);
  return 10 ** ((m - 1) / (253 / 3) - 1) / 100;
}
/** Işık oranı (0…1) → en yakın DALI ark düzeyi (0: kapalı, 1–254) */
export function fractionToArc(x) {
  const v = +x;
  if (!(v > 0)) return 0;
  const n = 1 + (253 / 3) * (Math.log10(Math.min(1, v) * 100) + 1);
  return Math.max(1, Math.min(254, Math.round(n)));
}

// ------------------------------------------------------------------ kontrol grupları

/** Armatür grup / DALI ek verisi (e._lgrp): {g: grup adı, l: DALI hattı, a: kısa adres 0–63, n: cihaz sayısı ≥ 1} */
export function sanitizeLgrp(o) {
  if (!o || typeof o !== 'object') return null;
  const r = {};
  if (typeof o.g === 'string' && o.g.trim()) r.g = clampName(o.g);
  if (typeof o.l === 'string' && o.l.trim()) r.l = clampName(o.l);
  if (o.a !== '' && o.a != null && Number.isInteger(+o.a) && +o.a >= 0 && +o.a <= 999) r.a = +o.a;
  if (o.n !== '' && o.n != null && Number.isInteger(+o.n) && +o.n >= 1 && +o.n <= 64) r.n = +o.n;
  return Object.keys(r).length ? r : null;
}

/**
 * Armatürün kontrol grubu. Öncelik: elle atanmış grup (e._lgrp.g) → elektrik devresi (pano + devre) → "devresiz".
 * @param {{group?: string, pano?: string, devre?: string}} o
 * @returns {{id: string, name: string, src: 'elle'|'devre'|'yok'}}
 */
export function controlGroupOf(o = {}) {
  const g = typeof o.group === 'string' ? o.group.trim() : '';
  if (g) return { id: `G:${upTr(g)}`, name: clampName(g), src: 'elle' };
  const p = String(o.pano ?? '').trim(), d = String(o.devre ?? '').trim();
  if (p && d) return { id: `C:${p}/${d}`, name: `${p}/${d}`, src: 'devre' };
  return { id: 'N:', name: t('Devresiz'), src: 'yok' };
}

const natCmp = (a, b) => String(a).localeCompare(String(b), 'tr', { numeric: true, sensitivity: 'base' });
const SRC_ORDER = { elle: 0, devre: 1, yok: 2 };
/** Grup listesi: [{id, name, src, n}] — elle gruplar, sonra devreler (doğal sıra), en sonda devresiz */
export function collectGroups(list) {
  const m = new Map();
  for (const x of list || []) {
    const g = x?.group || x;
    if (!g?.id) continue;
    const cur = m.get(g.id) || { id: g.id, name: g.name, src: g.src, n: 0 };
    cur.n += Number.isFinite(+x.n) && +x.n > 0 ? +x.n : 1;
    m.set(g.id, cur);
  }
  return [...m.values()].sort((a, b) => (SRC_ORDER[a.src] ?? 9) - (SRC_ORDER[b.src] ?? 9) || natCmp(a.name, b.name));
}

// ------------------------------------------------------------------ hesap ve süperpozisyon

/**
 * Grup başına %100 sonuç alanları. Her grup kendi hazırlanmış sahnesiyle (illum.js prepareScene) ızgaranın maske içi
 * noktalarında hesaplanır.
 * @param {{nx, ny, sx, sy, ox, oy, mask}} field photometry.js gridField yapısı (çizim birimi)
 * @param {{id: string, scene: object[]}[]} groups
 * @param {{toM?: number, z?: number, measure?: string|object, visible?: Function}} o
 * @returns {Object<string, Float32Array>}
 */
export function computeGroupFields(field, groups, { toM = 1, z = 0, measure = 'Eh', visible = null } = {}) {
  const m = typeof measure === 'string' ? measureSpec(measure) : measure;
  const { nx, ny, sx, sy, ox, oy, mask } = field;
  const out = {};
  for (const g of groups) {
    const arr = new Float32Array(nx * ny);
    if (g.scene?.length) {
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (mask[k]) arr[k] = illuminanceAt(g.scene, [(ox + sx * i) * toM, (oy + sy * j) * toM, z], m, { visible });
      }
    }
    out[g.id] = arr;
  }
  return out;
}

/** Sahnede grubun düzeyi: sahnede tanımlıysa o, değilse sahnenin varsayılanı (def, yoksa 1) */
export function levelOf(scene, gid) {
  const lv = scene?.levels;
  if (lv && Object.prototype.hasOwnProperty.call(lv, gid)) return clampLevel(lv[gid], 1);
  return clampLevel(scene?.def, 1);
}

/**
 * Doğrusal süperpozisyon: E = Σ_g k_g · E_g.
 * @param {Object<string, Float32Array>} perGroup @param {object} scene {levels: {gid: k}, def?} @param {number} n nokta sayısı
 */
export function superpose(perGroup, scene, n) {
  const out = new Float64Array(n);
  for (const [gid, arr] of Object.entries(perGroup || {})) {
    const k = levelOf(scene, gid);
    if (!(k > 0) || !arr) continue;
    const L = Math.min(n, arr.length);
    for (let i = 0; i < L; i++) out[i] += k * arr[i];
  }
  return out;
}

/** Maske içi istatistik: {n, Emin, Eavg, Emax, U0 = Emin/Eort, g2 = Emin/Emax} */
export function fieldStats(values, mask) {
  let n = 0, mn = Infinity, mx = -Infinity, sum = 0;
  for (let k = 0; k < values.length; k++) {
    if (mask && !mask[k]) continue;
    const E = values[k];
    if (!Number.isFinite(E)) continue;
    n++; sum += E; if (E < mn) mn = E; if (E > mx) mx = E;
  }
  if (!n) return { n: 0, Emin: 0, Eavg: 0, Emax: 0, U0: 0, g2: 0 };
  const Eavg = sum / n;
  return { n, Emin: mn, Eavg, Emax: mx, U0: Eavg > 0 ? mn / Eavg : 0, g2: mx > 0 ? mn / mx : 0 };
}

/** Çalışmanın sahne sonucu: {values (Float64Array), stats} — sonuç yoksa null */
export function sceneResult(study, scene) {
  const f = study?.field;
  if (!f || !study.perGroup) return null;
  const n = f.nx * f.ny;
  const values = superpose(study.perGroup, scene, n);
  return { values, stats: fieldStats(values, f.mask) };
}

/** Sahne düzeylerinin DALI ark değerleri: [{gid, name, k, arc}] */
export function sceneArcTable(study, scene) {
  return (study?.groups || []).map((g) => { const k = levelOf(scene, g.id); return { gid: g.id, name: g.name, k, arc: fractionToArc(k) }; });
}

/** photometryEntities / isolines için alan nesnesi (değerler maske dışında NaN) */
export function fieldWithValues(field, values) {
  const n = field.nx * field.ny;
  const v = new Float64Array(n);
  for (let k = 0; k < n; k++) v[k] = field.mask[k] ? values[k] : NaN;
  return { nx: field.nx, ny: field.ny, sx: field.sx, sy: field.sy, ox: field.ox, oy: field.oy, mask: field.mask, values: v };
}
/** Maske içi noktalar [{x, y, E}] (çizim birimi) */
export function fieldPoints(field, values) {
  const pts = [];
  for (let j = 0; j < field.ny; j++) for (let i = 0; i < field.nx; i++) {
    const k = j * field.nx + i;
    if (field.mask[k]) pts.push({ x: field.ox + field.sx * i, y: field.oy + field.sy * j, E: values[k] });
  }
  return pts;
}

// ------------------------------------------------------------------ sahne düzenleme

let seq = 0;
/** Kısa yerel kimlik (çalışma / sahne) */
export function shortId(prefix = 's') { seq = (seq + 1) % 1e6; return `${prefix}${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`; }

/** Yeni sahne: tüm gruplar def düzeyinde */
export function newScene(name, def = 1, levels = {}) {
  return { id: shortId('sc'), name: clampName(name, t('Sahne')), def: clampLevel(def, 1), levels: { ...levels } };
}
/** Varsayılan sahneler: "Tam ışık" (%100) */
export function defaultScenes() { return [newScene(t('Tam ışık'), 1)]; }

/** Grup listesi değişince sahne düzeylerini uyarlar: artık olmayan grupların düzeyi silinir */
export function reconcileScenes(scenes, groups) {
  const ids = new Set((groups || []).map((g) => g.id));
  for (const s of scenes || []) for (const k of Object.keys(s.levels || {})) if (!ids.has(k)) delete s.levels[k];
  return scenes;
}

// ------------------------------------------------------------------ bayatlama

/** 2 × 32 bit karışık özet (kriptografik değil) → 13 haneli base36 */
export function hashStr(s) {
  const t = String(s);
  let h1 = 0x9e3779b9 ^ t.length, h2 = 0x85ebca6b ^ t.length;
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(36).padStart(7, '0') + (h1 >>> 0).toString(36).padStart(7, '0');
}
const rn = (v) => (Number.isFinite(+v) ? +(+v).toPrecision(12) : null);
const attrTxt = (a) => String((typeof a?.text === 'object' ? a.text?.text : a?.text) ?? '');

/**
 * Armatür eklemesinin hesaba etki eden durumunun parmak izi: blok adı, ekleme noktası (x, y, z), dönüş, ölçekler,
 * OCS, dizi (sütun / satır) değerleri, armatür tipi / duruşu (e._illum), grup / DALI verisi (e._lgrp) ve öznitelikler.
 * Katman, renk gibi hesabı etkilemeyen özellikler dahil değildir.
 */
export function lumFingerprint(e) {
  if (!e || typeof e !== 'object') return '';
  const ip = e.insertionPoint || {};
  const o = [
    e.type, e.name, rn(ip.x), rn(ip.y), rn(ip.z), rn(e.rotation || 0), rn(e.xScale ?? 1), rn(e.yScale ?? 1), rn(e.zScale ?? 1),
    rn(e.extrusionDirection?.z ?? 1), e.columnCount || 1, e.rowCount || 1, rn(e.columnSpacing || 0), rn(e.rowSpacing || 0),
    e._illum ? JSON.stringify(e._illum) : '', e._lgrp ? JSON.stringify(e._lgrp) : '',
    (e.attribs || []).map((a) => `${String(a?.tag ?? '').toUpperCase()}=${attrTxt(a)}`).sort().join('\u0001'),
  ];
  return hashStr(JSON.stringify(o));
}

/** Armatür tipi kütüphanesinin (FOTOMETRİ tipleri + blok eşlemesi + varsayılan tip) parmak izi */
export function typesFingerprint(store) {
  const S = store || {};
  const types = (S.types || []).map((t) => ({ id: t.id, hash: t.hash, phi: t.phi ?? '', lampSet: t.lampSet ?? 0, Hm: t.Hm ?? '', c0: t.c0 ?? 0, emitL: t.emitL ?? '', emitW: t.emitW ?? '' }));
  // e: dosyadan okunan ışık yayan alanın doğrultu kuralı (phfile.js emitDims) — eski kuralla hesaplanmış sonuç bayat sayılır
  const e = types.some((t) => t.emitL === '' || t.emitW === '') ? { e: 2 } : {};
  return hashStr(JSON.stringify({ ...e, types, blockMap: S.blockMap || {}, defType: S.params?.defType ?? '' }));
}

/** Bayatlık nedenleri (Türkçe) */
export const STALE_TR = { deleted: t('armatür silindi'), changed: t('armatür taşındı / düzenlendi'), added: t('alana yeni armatür eklendi'), types: t('armatür tipleri değişti'), params: t('hesap değerleri değişti'), missing: t('sonuç önbelleği yok') };

/**
 * Çalışmanın bayatlığını denetler.
 * @param {object} study {lums: [{uid, fp}], excluded?: uid[], typesFp, perGroup?, paramsDirty?}
 * @param {{lookup: (uid) => entity|null, fingerprint?: (e) => string, inside?: string[] (alandaki güncel armatür UID'leri), typesFp?: string}} ctx
 * @returns {{stale: boolean, reasons: {kind, uid?}[], counts: {deleted, changed, added, types, params, missing}}}
 */
export function checkStale(study, ctx = {}) {
  const reasons = [];
  const counts = { deleted: 0, changed: 0, added: 0, types: 0, params: 0, missing: 0 };
  const push = (kind, uid) => { counts[kind]++; if (reasons.length < 200) reasons.push(uid ? { kind, uid } : { kind }); };
  const known = new Set();
  for (const L of study?.lums || []) {
    known.add(L.uid);
    const e = ctx.lookup ? ctx.lookup(L.uid) : null;
    if (!e) { push('deleted', L.uid); continue; }
    // '|' sonrası: kapsayıcı blok / dizi içeriği (ext/scenes.js); içeriksiz eski kayıtta yalnız ekleme karşılaştırılır
    const fp = (ctx.fingerprint || lumFingerprint)(e);
    if ((L.fp.includes('|') ? fp : fp.split('|')[0]) !== L.fp) push('changed', L.uid);
  }
  for (const u of study?.excluded || []) known.add(u);
  for (const u of ctx.inside || []) if (!known.has(u)) push('added', u);
  if (ctx.typesFp != null && study?.typesFp != null && ctx.typesFp !== study.typesFp) push('types');
  if (study?.paramsDirty) push('params');
  if (!study?.perGroup) push('missing');
  return { stale: reasons.length > 0, reasons, counts };
}

/** Bayatlık özeti metni: "2 armatür taşındı / düzenlendi; 1 armatür silindi" */
export function staleText(st) {
  if (!st?.stale) return '';
  const c = st.counts || {};
  const parts = [];
  for (const k of ['changed', 'deleted', 'added']) if (c[k]) parts.push(`${c[k]} ${STALE_TR[k]}`);
  for (const k of ['types', 'params', 'missing']) if (c[k]) parts.push(STALE_TR[k]);
  return parts.join('; ');
}

/** Değişiklik özeti ({added, modified, deleted} UID listeleri) çalışmayı etkileyebilir mi? (hızlı ön süzgeç;
 *  yeniden denetim ucuz olduğundan çalışma dışındaki UID'lerin değişimi de — alana taşınma olasılığı — kabul edilir) */
export function touches(study, summary) {
  if (!summary) return false;
  if ((summary.added || []).length) return true; // yeni armatür alana girmiş olabilir (ya da geri alınan silme)
  const set = new Set((study?.lums || []).map((l) => l.uid));
  const excl = new Set(study?.excluded || []);
  // değiştirilen her UID (dışarıdan alana taşınan armatür dahil) denetlenir; yalnız hariç tutulanlar atlanır
  for (const u of summary.modified || []) if (!excl.has(u)) return true;
  for (const u of summary.deleted || []) if (set.has(u) || excl.has(u)) return true;
  return false;
}

// ------------------------------------------------------------------ saklama (.vcad docExt)

function b64(bytes) {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(str) {
  if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(String(str), 'base64'));
  const s = atob(String(str));
  const u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
}
/** Float32Array → deflate + base64 */
export function encodeF32(arr) {
  const a = arr instanceof Float32Array ? arr : Float32Array.from(arr || []);
  return b64(deflateSync(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), { level: 6 }));
}
const capOf = (n, size) => (n != null ? Math.min(n * size, INFLATE_LIMITS.field) : INFLATE_LIMITS.field); // uzunluk biliniyorsa fazlası açılmaz
/** encodeF32 çıktısı → Float32Array (n verilirse uzunluk denetlenir; bozuksa null) */
export function decodeF32(s, n = null) {
  try {
    const u = inflateLimited(unb64(s), capOf(n, 4));
    if (u.byteLength % 4) return null;
    const out = new Float32Array(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength));
    if (n != null && out.length !== n) return null;
    return out;
  } catch { return null; }
}
export function encodeU8(arr) { return b64(deflateSync(arr instanceof Uint8Array ? arr : Uint8Array.from(arr || []), { level: 6 })); }
export function decodeU8(s, n = null) {
  try { const u = inflateLimited(unb64(s), capOf(n, 1)); return n != null && u.length !== n ? null : new Uint8Array(u); } catch { return null; }
}

/** Boş durum */
export function emptyState() { return { v: 1, studies: [], dali: { lines: [], groupLine: {}, reservePct: 10 }, active: null }; }

const numOrNull = (v) => (Number.isFinite(+v) && v !== '' && v != null ? +v : null);
/** DALI hattı kaydı (geçersiz alanlar varsayılana döner) */
export function normalizeLine(l, i = 0) {
  return {
    id: clampName(l?.id, `H${i + 1}`), name: clampName(l?.name, l?.id || t('DALI hattı {n}', { n: i + 1 })),
    psuMA: Math.max(0, finite(l?.psuMA, 250)), lenM: Math.max(0, finite(l?.lenM, 0)), mm2: Math.max(0, finite(l?.mm2, 1.5)),
    otherMA: Math.max(0, finite(l?.otherMA, 0)), gearMA: Math.max(0, finite(l?.gearMA, DALI_LIMITS.gearMA)),
  };
}

function normScene(s) {
  const levels = {};
  if (s?.levels && typeof s.levels === 'object') for (const [k, v] of Object.entries(s.levels)) if (typeof k === 'string' && k.length <= 200) levels[k] = clampLevel(v, 1);
  return { id: typeof s?.id === 'string' && s.id ? s.id.slice(0, 40) : shortId('sc'), name: clampName(s?.name, t('Sahne')), def: clampLevel(s?.def, 1), levels };
}

/**
 * Kaydedilmiş veri → çalışma durumu (diziler çözülür). Bozuk / eksik alanlar atlanır, sonuç önbelleği bozuksa
 * çalışma "önbellek yok" olarak (yeniden hesaplanacak) yüklenir.
 */
export function normalizeState(data) {
  const st = emptyState();
  if (!data || typeof data !== 'object') return st;
  const d = data.dali || {};
  st.dali.lines = (Array.isArray(d.lines) ? d.lines : []).slice(0, LIMITS.lines).map(normalizeLine);
  st.dali.reservePct = Math.max(0, Math.min(90, finite(d.reservePct, 10)));
  if (d.groupLine && typeof d.groupLine === 'object') for (const [k, v] of Object.entries(d.groupLine)) if (typeof v === 'string' && v) st.dali.groupLine[k] = v.slice(0, LIMITS.name);
  for (const s of (Array.isArray(data.studies) ? data.studies : []).slice(0, LIMITS.studies)) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.ring) || s.ring.length < 6 || !s.ring.every(Number.isFinite)) continue;
    const study = {
      id: typeof s.id === 'string' && s.id ? s.id.slice(0, 40) : shortId('st'), name: clampName(s.name, t('Çalışma')),
      ring: s.ring.slice(), params: { ...(s.params || {}) }, toM: finite(s.toM, 1),
      lums: (Array.isArray(s.lums) ? s.lums : []).filter((l) => typeof l?.uid === 'string').map((l) => ({ uid: l.uid, fp: String(l.fp ?? ''), n: Math.max(1, finite(l.n, 1)) })),
      excluded: (Array.isArray(s.excluded) ? s.excluded : []).filter((u) => typeof u === 'string'),
      typesFp: typeof s.typesFp === 'string' ? s.typesFp : null,
      groups: (Array.isArray(s.groups) ? s.groups : []).slice(0, LIMITS.groups).filter((g) => typeof g?.id === 'string')
        .map((g) => ({ id: g.id, name: clampName(g.name, g.id), src: GROUP_SRC_TR[g.src] ? g.src : 'yok', n: Math.max(0, finite(g.n, 0)) })),
      scenes: (Array.isArray(s.scenes) ? s.scenes : []).slice(0, LIMITS.scenes).map(normScene),
      activeScene: typeof s.activeScene === 'string' ? s.activeScene : null,
      computedAt: typeof s.computedAt === 'string' ? s.computedAt : null, issues: (Array.isArray(s.issues) ? s.issues : []).slice(0, 20).map(String),
      stale: null, field: null, perGroup: null, paramsDirty: !!s.paramsDirty,
    };
    if (!study.scenes.length) study.scenes = defaultScenes();
    const f = s.field;
    if (f && Number.isInteger(f.nx) && Number.isInteger(f.ny) && f.nx > 0 && f.ny > 0 && f.nx * f.ny <= 400000 && [f.sx, f.sy, f.ox, f.oy].every(Number.isFinite)) {
      const n = f.nx * f.ny;
      const mask = typeof f.mask === 'string' ? decodeU8(f.mask, n) : null;
      if (mask) {
        study.field = { nx: f.nx, ny: f.ny, sx: f.sx, sy: f.sy, ox: f.ox, oy: f.oy, mask };
        if (s.perGroup && typeof s.perGroup === 'object') {
          const pg = {};
          let ok = true;
          for (const g of study.groups) { const a = typeof s.perGroup[g.id] === 'string' ? decodeF32(s.perGroup[g.id], n) : null; if (!a) { ok = false; break; } pg[g.id] = a; }
          if (ok) study.perGroup = pg;
        }
      }
    }
    st.studies.push(study);
  }
  st.active = typeof data.active === 'string' ? data.active : null;
  return st;
}

/**
 * Durum → kaydedilecek düz veri. Sonuç dizileri (grup başına Float32) sıkıştırılıp base64 yazılır; toplam
 * maxChars'ı aşarsa en büyük çalışmalardan başlayarak diziler bırakılır (yüklemede "önbellek yok" → yeniden hesap).
 * @returns {object|undefined} boş durumda undefined (docExt'e yazılmaz)
 */
export function serializeState(st, { maxChars = LIMITS.storeChars } = {}) {
  if (!st || (!st.studies?.length && !st.dali?.lines?.length && !Object.keys(st.dali?.groupLine || {}).length)) return undefined;
  const studies = st.studies.map((s) => {
    const o = {
      id: s.id, name: s.name, ring: s.ring, params: s.params, toM: s.toM, lums: s.lums, excluded: s.excluded, typesFp: s.typesFp,
      groups: s.groups, scenes: s.scenes, activeScene: s.activeScene, computedAt: s.computedAt, issues: s.issues, paramsDirty: !!s.paramsDirty,
    };
    if (s.field) {
      o.field = { nx: s.field.nx, ny: s.field.ny, sx: s.field.sx, sy: s.field.sy, ox: s.field.ox, oy: s.field.oy, mask: encodeU8(s.field.mask) };
      if (s.perGroup) { o.perGroup = {}; for (const [k, a] of Object.entries(s.perGroup)) o.perGroup[k] = encodeF32(a); }
    }
    return o;
  });
  const size = (o) => (o.perGroup ? Object.values(o.perGroup).reduce((t, x) => t + x.length, 0) : 0);
  let total = studies.reduce((t, o) => t + size(o), 0);
  for (const o of [...studies].sort((a, b) => size(b) - size(a))) {
    if (total <= maxChars) break;
    total -= size(o); delete o.perGroup;
  }
  return { v: 1, studies, dali: { lines: st.dali.lines, groupLine: st.dali.groupLine, reservePct: st.dali.reservePct }, active: st.active ?? null };
}

// ------------------------------------------------------------------ DALI denetimi

/** Bus kablosu gerilim düşümü ΔU = 2·L·I / (κ·A) [V] (gidiş-dönüş; L m, I mA, A mm²) */
export function busDrop(lenM, mm2, mA, kappa = KAPPA_CU) {
  if (!(lenM > 0) || !(mA > 0)) return 0;
  if (!(mm2 > 0) || !(kappa > 0)) return Infinity;
  return (2 * lenM * (mA / 1000)) / (kappa * mm2);
}
/** ΔU ≤ Umax için gereken en küçük kesit [mm²] */
export function minBusSection(lenM, mA, dropV = DALI_LIMITS.dropMaxV, kappa = KAPPA_CU) {
  if (!(lenM > 0) || !(mA > 0)) return 0;
  return (2 * lenM * (mA / 1000)) / (kappa * dropV);
}

/**
 * Hat başına DALI özeti.
 * @param {object[]} lines normalizeLine kayıtları
 * @param {{uid?: string, line?: string|null, gid: string, addr?: number|null, gears?: number, label?: string}[]} members
 *   armatür (yaprak) başına bir kayıt; line: hat kimliği (elle ya da grup→hat eşlemesi), gears: kontrol cihazı sayısı
 */
export function daliSummary(lines, members) {
  const by = new Map(lines.map((l) => [upTr(l.id), { line: l, members: [], gears: 0, groups: new Set(), addrs: new Map() }]));
  const unassigned = [], unknown = new Map();
  for (const m of members || []) {
    if (!m.line) { unassigned.push(m); continue; }
    const s = by.get(upTr(m.line));
    if (!s) { const a = unknown.get(m.line) || []; a.push(m); unknown.set(m.line, a); continue; }
    const g = Math.max(1, Math.round(+m.gears || 1));
    s.members.push(m); s.gears += g; s.groups.add(m.gid);
    if (m.addr != null && Number.isInteger(+m.addr)) { const a = s.addrs.get(+m.addr) || []; a.push(m); s.addrs.set(+m.addr, a); }
  }
  const rows = [...by.values()].map((s) => {
    const L = s.line;
    const loadMA = s.gears * L.gearMA + L.otherMA;
    const drop = busDrop(L.lenM, L.mm2, L.psuMA);
    return { ...s, loadMA, drop, minMm2: minBusSection(L.lenM, L.psuMA) };
  });
  return { rows, unassigned, unknown };
}

const f1 = (v, d = 1) => (Number.isFinite(v) ? (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }) : '∞');
const uidsOf = (list) => [...new Set(list.map((m) => m.uid).filter(Boolean))].slice(0, 500);

/**
 * DALI kural bulguları (kural motoru şemasında ham bulgu: {code, severity, message, refs: {uids}, key, clause, fix, data}).
 * Hat tanımlı değilse bulgu üretilmez (DALI kullanılmıyor sayılır).
 * @param {object[]} lines @param {object[]} members (daliSummary) @param {{reservePct?: number, scenes?: {study, n}[]}} o
 */
export function daliFindings(lines, members, { reservePct = 10, scenes = [] } = {}) {
  if (!lines?.length) return [];
  const out = [];
  const S = daliSummary(lines, members);
  const C101 = t('IEC 62386-101 (bus güç kaynağı / kablolama; madde no. doğrulanmalı)');
  const C102 = t('IEC 62386-102 (kısa adres / grup / sahne; madde no. doğrulanmalı)');
  for (const r of S.rows) {
    const L = r.line, nm = `${L.name} (${L.id})`, key = upTr(L.id);
    if (r.gears > DALI_LIMITS.addresses) {
      out.push({ code: 'DALI.ADRES', severity: 'error', key, refs: { uids: uidsOf(r.members) }, clause: C102,
        message: t('{line}: {n} kontrol cihazı — DALI hattında en çok {max} kısa adres (0–63) olabilir', { line: nm, n: r.gears, max: DALI_LIMITS.addresses }),
        fix: t('Armatürleri ikinci bir DALI hattına bölün (SAHNEGRUP ile hat atayın)'), data: { gears: r.gears } });
    }
    if (r.groups.size > DALI_LIMITS.groups) {
      out.push({ code: 'DALI.GRUP', severity: 'error', key, refs: { uids: uidsOf(r.members) }, clause: C102,
        message: t('{line}: {n} kontrol grubu — DALI hattında en çok {max} grup adresi (0–15) olabilir', { line: nm, n: r.groups.size, max: DALI_LIMITS.groups }),
        fix: t('Grupları birleştirin ya da hattı bölün'), data: { groups: r.groups.size } });
    }
    for (const [a, list] of r.addrs) {
      if (a < 0 || a >= DALI_LIMITS.addresses) {
        out.push({ code: 'DALI.ADRESARALIK', severity: 'error', key: `${key}#${a}`, refs: { uids: uidsOf(list) }, clause: C102,
          message: t('{line}: kısa adres {addr} geçersiz (0–63 olmalı)', { line: nm, addr: a }), fix: t('SAHNEGRUP ile adresi düzeltin') });
      } else if (list.length > 1) {
        out.push({ code: 'DALI.ADRESCIFT', severity: 'error', key: `${key}#${a}`, refs: { uids: uidsOf(list) }, clause: C102,
          message: t('{line}: kısa adres {addr} {n} armatürde kullanılmış', { line: nm, addr: a, n: list.length }), fix: t('Her kontrol cihazına ayrı kısa adres verin') });
      }
    }
    if (L.psuMA > DALI_LIMITS.psuMaxMA) {
      out.push({ code: 'DALI.KAYNAK', severity: 'error', key, refs: { uids: [] }, clause: C101,
        message: t('{line}: bus güç kaynağı {psu} mA — standart üst sınır {max} mA', { line: nm, psu: f1(L.psuMA, 0), max: DALI_LIMITS.psuMaxMA }), fix: t('Bus güç kaynağı akımını 250 mA ya da altına indirin') });
    }
    if (r.loadMA > L.psuMA) {
      out.push({ code: 'DALI.AKIM', severity: 'error', key, refs: { uids: uidsOf(r.members) }, clause: C101,
        message: t('{line}: bus akımı {load} mA ({n} × {gear} mA + {other} mA diğer) > güç kaynağı {psu} mA', { line: nm, load: f1(r.loadMA), n: r.gears, gear: f1(L.gearMA), other: f1(L.otherMA), psu: f1(L.psuMA, 0) }),
        fix: t('Güç kaynağını büyütün (≤ 250 mA) ya da hattı bölün'), data: { loadMA: r.loadMA } });
    } else if (L.psuMA > 0 && r.gears > 0 && r.loadMA > L.psuMA * (1 - reservePct / 100)) {
      out.push({ code: 'DALI.AKIMREZERV', severity: 'warning', key, refs: { uids: uidsOf(r.members) }, clause: C101,
        message: t('{line}: bus akımı {load} mA — güç kaynağının %{pct}\'i (proje rezervi %{reserve})', { line: nm, load: f1(r.loadMA), pct: f1((100 * r.loadMA) / L.psuMA, 0), reserve: f1(reservePct, 0) }),
        fix: t('Genişleme için rezerv bırakın'), data: { loadMA: r.loadMA } });
    }
    if (r.drop > DALI_LIMITS.dropMaxV) {
      out.push({ code: 'DALI.GD', severity: 'error', key, refs: { uids: [] }, clause: C101,
        message: t('{line}: bus kablosu gerilim düşümü ΔU = 2·L·I/(κ·A) = 2·{len}·{amp}/({kappa}·{mm2}) = {drop} V > {max} V', { line: nm, len: f1(L.lenM), amp: f1(L.psuMA / 1000, 3), kappa: KAPPA_CU, mm2: f1(L.mm2, 2), drop: f1(r.drop, 2), max: DALI_LIMITS.dropMaxV }),
        fix: t('Kesiti en az {mm2} mm² yapın ya da hattı kısaltın', { mm2: f1(r.minMm2, 2) }), data: { drop: r.drop } });
    }
    if (L.lenM > DALI_LIMITS.lenMaxM) {
      out.push({ code: 'DALI.UZUNLUK', severity: 'warning', key, refs: { uids: [] }, clause: C101,
        message: t('{line}: bus uzunluğu {len} m > önerilen {max} m', { line: nm, len: f1(L.lenM), max: DALI_LIMITS.lenMaxM }), fix: t('Hattı bölün') });
    }
  }
  for (const [id, list] of S.unknown) {
    out.push({ code: 'DALI.HATYOK', severity: 'warning', key: upTr(id), refs: { uids: uidsOf(list) },
      message: t('{n} armatüre tanımsız DALI hattı "{id}" atanmış', { n: list.length, id }), fix: t('Hattı SAHNE sekmesinde tanımlayın ya da atamayı düzeltin') });
  }
  if (S.unassigned.length) {
    out.push({ code: 'DALI.ATANMAMIS', severity: 'info', key: 'atanmamis', refs: { uids: uidsOf(S.unassigned) },
      message: t('{n} armatür hiçbir DALI hattına atanmamış', { n: S.unassigned.length }), fix: t('Grubu bir hatta eşleyin (SAHNE sekmesi) ya da SAHNEGRUP ile hat atayın') });
  }
  for (const s of scenes || []) {
    if (s.n > DALI_LIMITS.scenes) {
      out.push({ code: 'DALI.SAHNE', severity: 'warning', key: `sahne#${s.id || s.study}`, refs: { uids: [] }, clause: C102,
        message: t('"{study}" çalışmasında {n} sahne — DALI kontrol cihazı en çok {max} sahne (0–15) saklar', { study: s.study, n: s.n, max: DALI_LIMITS.scenes }), fix: t('Sahne sayısını 16 ile sınırlayın') });
    }
  }
  return out;
}
