// Ölçü stili — temel 12 değişkenin (src/dimstyle.js DS_VARS) dışındaki AutoCAD değişkenleri: tanım, DXF kodu, ok blokları.
// Saf modül. Çizim: src/dim/draw.js · Belge: docs/features/dimstyle.md
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Yerel ölçüde (DIMENSION _native) bu değişkenler e._dv içinde durur; yalnız varsayılandan farklı olanlar yazılır.
// LEN_VARS (uzunluklar) _dv'de DIMSCALE ile çarpılmıştır; öteki değerler stildeki gibidir.
import { t } from '../i18n.js';

/** Varsayılanlar VoltCAD'in önceki görünümüdür: yazı çizginin üstünde ve hizalı, uzatma arası çizgi hep çizilir. */
export const EXT_VARS = Object.freeze({
  DIMTSZ: { kind: 'num', def: 0, min: 0, code: 142, label: t('Eğik çizgi boyu (DIMTSZ, 0 = ok)') },
  // çizgiler
  DIMCLRD: { kind: 'color', def: 0, code: 176, label: t('Ölçü çizgisi rengi (DIMCLRD)') },
  DIMLWD: { kind: 'lw', def: -2, code: 371, label: t('Ölçü çizgisi kalınlığı (DIMLWD)') },
  DIMDLE: { kind: 'num', def: 0, min: 0, code: 46, label: t('Ölçü çizgisi taşması (DIMDLE)') },
  DIMDLI: { kind: 'num', def: 0, min: 0, code: 43, label: t('Taban çizgisi aralığı (DIMDLI, 0 = otomatik)') },
  DIMSD1: { kind: 'bool', def: 0, code: 281, label: t('1. ölçü çizgisini gizle (DIMSD1)') },
  DIMSD2: { kind: 'bool', def: 0, code: 282, label: t('2. ölçü çizgisini gizle (DIMSD2)') },
  DIMCLRE: { kind: 'color', def: 0, code: 177, label: t('Uzatma çizgisi rengi (DIMCLRE)') },
  DIMLWE: { kind: 'lw', def: -2, code: 372, label: t('Uzatma çizgisi kalınlığı (DIMLWE)') },
  DIMSE1: { kind: 'bool', def: 0, code: 75, label: t('1. uzatma çizgisini gizle (DIMSE1)') },
  DIMSE2: { kind: 'bool', def: 0, code: 76, label: t('2. uzatma çizgisini gizle (DIMSE2)') },
  DIMFXLON: { kind: 'bool', def: 0, code: 290, late: true, label: t('Sabit boylu uzatma çizgileri (DIMFXLON)') },
  DIMFXL: { kind: 'num', def: 1, min: 0, code: 49, late: true, label: t('Uzatma çizgisi boyu (DIMFXL)') },
  // simgeler ve oklar
  DIMBLK: { kind: 'blk', def: '', code: 342, label: t('Ok (DIMBLK)') },
  DIMSAH: { kind: 'bool', def: 0, code: 173, label: t('İki uçta farklı ok (DIMSAH)') },
  DIMBLK1: { kind: 'blk', def: '', code: 343, label: t('1. ok (DIMBLK1)') },
  DIMBLK2: { kind: 'blk', def: '', code: 344, label: t('2. ok (DIMBLK2)') },
  DIMLDRBLK: { kind: 'blk', def: '', code: 341, label: t('Kılavuz oku (DIMLDRBLK)') },
  DIMCEN: { kind: 'num', def: 0, code: 141, label: t('Merkez işareti (DIMCEN; 0 yok, eksi: eksen çizgisi)') },
  DIMARCSYM: { kind: 'int', def: 0, min: 0, max: 2, code: 90, late: true, label: t('Yay uzunluğu simgesi (DIMARCSYM)') },
  DIMJOGANG: { kind: 'num', def: 45, min: 5, max: 90, code: 50, late: true, angle: true, label: t('Kırık açısı (DIMJOGANG)') },
  // yazı
  DIMTXSTY: { kind: 'sty', def: '', code: 340, label: t('Yazı stili (DIMTXSTY)') },
  DIMCLRT: { kind: 'color', def: 0, code: 178, label: t('Yazı rengi (DIMCLRT)') },
  DIMTFILL: { kind: 'int', def: 0, min: 0, max: 2, code: 69, late: true, label: t('Yazı zemini (DIMTFILL)') },
  DIMTFILLCLR: { kind: 'color', def: 0, code: 70, late: true, label: t('Yazı zemini rengi (DIMTFILLCLR)') },
  DIMTAD: { kind: 'int', def: 1, min: 0, max: 4, code: 77, label: t('Yazının düşey konumu (DIMTAD)') },
  DIMJUST: { kind: 'int', def: 0, min: 0, max: 4, code: 280, label: t('Yazının yatay konumu (DIMJUST)') },
  DIMTVP: { kind: 'num', def: 0, code: 145, label: t('Yazının düşey kaydırması (DIMTVP)') },
  DIMTIH: { kind: 'bool', def: 0, code: 73, label: t('İçerideki yazı yatay (DIMTIH)') },
  DIMTOH: { kind: 'bool', def: 0, code: 74, label: t('Dışarıdaki yazı yatay (DIMTOH)') },
  // sığdırma
  DIMATFIT: { kind: 'int', def: 3, min: 0, max: 3, code: 289, label: t('Sığmazsa dışarı alınan (DIMATFIT)') },
  DIMTIX: { kind: 'bool', def: 0, code: 174, label: t('Yazı hep uzatma çizgileri arasında (DIMTIX)') },
  DIMSOXD: { kind: 'bool', def: 0, code: 175, label: t('Sığmayan okları gizle (DIMSOXD)') },
  DIMTMOVE: { kind: 'int', def: 0, min: 0, max: 2, code: 279, label: t('Yazı taşınınca (DIMTMOVE)') },
  DIMTOFL: { kind: 'bool', def: 1, code: 172, label: t('Uzatma çizgileri arasına çizgi çiz (DIMTOFL)') },
  DIMUPT: { kind: 'bool', def: 0, code: 288, label: t('Yazıyı elle yerleştir (DIMUPT)') },
  // birincil birimler
  DIMLUNIT: { kind: 'int', def: 2, min: 1, max: 6, code: 277, label: t('Birim biçimi (DIMLUNIT)') },
  DIMFRAC: { kind: 'int', def: 0, min: 0, max: 2, code: 276, label: t('Kesir biçimi (DIMFRAC)') },
  DIMRND: { kind: 'num', def: 0, min: 0, code: 45, label: t('Yuvarlama (DIMRND)') },
  DIMZIN: { kind: 'int', def: 8, min: 0, max: 15, code: 78, label: t('Sıfır bastırma (DIMZIN)') },
  DIMAUNIT: { kind: 'int', def: 0, min: 0, max: 4, code: 275, label: t('Açı biçimi (DIMAUNIT)') },
  DIMAZIN: { kind: 'int', def: 0, min: 0, max: 3, code: 79, label: t('Açıda sıfır bastırma (DIMAZIN)') },
  // ikinci birim
  DIMALT: { kind: 'bool', def: 0, code: 170, label: t('İkinci birimi göster (DIMALT)') },
  DIMALTU: { kind: 'int', def: 2, min: 1, max: 8, code: 273, label: t('İkinci birim biçimi (DIMALTU)') },
  DIMALTD: { kind: 'int', def: 3, min: 0, max: 8, code: 171, label: t('İkinci birim ondalık hane (DIMALTD)') },
  DIMALTF: { kind: 'num', def: 1 / 25.4, min: 1e-12, code: 143, label: t('İkinci birim çarpanı (DIMALTF)') },
  DIMALTRND: { kind: 'num', def: 0, min: 0, code: 148, label: t('İkinci birim yuvarlama (DIMALTRND)') },
  DIMALTZ: { kind: 'int', def: 0, min: 0, max: 15, code: 285, label: t('İkinci birimde sıfır bastırma (DIMALTZ)') },
  DIMAPOST: { kind: 'str', def: '', code: 4, label: t('İkinci birim önek / sonek (DIMAPOST, [] = değer)') },
  // toleranslar
  DIMTOL: { kind: 'bool', def: 0, code: 71, label: t('Tolerans yaz (DIMTOL)') },
  DIMLIM: { kind: 'bool', def: 0, code: 72, label: t('Sınır ölçüleri yaz (DIMLIM)') },
  DIMTP: { kind: 'num', def: 0, code: 47, label: t('Üst sapma (DIMTP)') },
  DIMTM: { kind: 'num', def: 0, code: 48, label: t('Alt sapma (DIMTM)') },
  DIMTDEC: { kind: 'int', def: 2, min: 0, max: 8, code: 272, label: t('Tolerans ondalık hane (DIMTDEC)') },
  DIMTFAC: { kind: 'num', def: 1, min: 1e-6, code: 146, label: t('Tolerans yazı çarpanı (DIMTFAC)') },
  DIMTOLJ: { kind: 'int', def: 0, min: 0, max: 2, code: 283, label: t('Tolerans düşey konumu (DIMTOLJ)') },
  DIMTZIN: { kind: 'int', def: 8, min: 0, max: 15, code: 284, label: t('Toleransta sıfır bastırma (DIMTZIN)') },
  DIMALTTD: { kind: 'int', def: 3, min: 0, max: 8, code: 274, label: t('İkinci birim tolerans hanesi (DIMALTTD)') },
  DIMALTTZ: { kind: 'int', def: 0, min: 0, max: 15, code: 286, label: t('İkinci birim toleransında sıfır bastırma (DIMALTTZ)') },
});
/** DIMSCALE ile çarpılan uzunluklar */
export const LEN_VARS = Object.freeze(['DIMTSZ', 'DIMDLE', 'DIMFXL', 'DIMCEN']);
const LEN = new Set(LEN_VARS);
/** Stilde 0 = otomatik olan boylar. Dosyadaki gerçek 0 (ör. DIMEXO = 0: uzatma çizgisi noktaya değer) ZERO_LEN ile taşınır, dosyaya yine 0 yazılır */
const AUTO_LEN = new Set(['DIMASZ', 'DIMEXO', 'DIMEXE', 'DIMGAP']);
const ZERO_LEN = 1e-9;
export const fromFile = (k, v) => (AUTO_LEN.has(k) && Number(v) === 0 ? ZERO_LEN : v);
export const toFile = (k, v) => (AUTO_LEN.has(k) && Math.abs(v) <= ZERO_LEN * 1.5 ? 0 : v);
/** Ölçünün çizimine girmeyenler (yalnız stilde durur) */
const STYLE_ONLY = new Set(['DIMDLI', 'DIMLDRBLK', 'DIMUPT']);
/** Tutamaçla saklananlar: DXF'te ad değil tablo kaydı tutamacı */
export const REF_TABLE = Object.freeze({ DIMTXSTY: 'STYLE', DIMLDRBLK: 'BLOCK_RECORD', DIMBLK: 'BLOCK_RECORD', DIMBLK1: 'BLOCK_RECORD', DIMBLK2: 'BLOCK_RECORD' });
/** AC1018 tablosunda / DSTYLE'da yeri olmayan (R2007+) değişkenler */
export const LATE_VARS = Object.freeze(Object.keys(EXT_VARS).filter((k) => EXT_VARS[k].late));

/** Bağlı değişken anlamlı mı: ikinci birim / tolerans / sabit uzatma / ayrı ok değerleri ancak anahtarı açıkken taşınır */
export const inUse = (k, s) => (/^DIMALT./.test(k) || k === 'DIMAPOST' ? !!s.DIMALT && (!/^DIMALTT/.test(k) || !!(s.DIMTOL || s.DIMLIM))
  : /^DIMT(P|M|DEC|FAC|OLJ|ZIN)$/.test(k) ? !!(s.DIMTOL || s.DIMLIM) : k === 'DIMFXL' ? !!s.DIMFXLON : /^DIMBLK[12]$/.test(k) ? !!s.DIMSAH : k === 'DIMTFILLCLR' ? s.DIMTFILL === 2 : true);

/** Değişken değeri (ölçüden): yoksa varsayılan. Uzunluklar DIMSCALE'lidir */
export const dv = (e, k) => { const v = e?._dv?.[k]; return v === undefined ? EXT_VARS[k].def : v; };

/** Stilden ölçüye taşınan ek değişkenler (varsayılandan farklı olanlar) ya da undefined */
export function dvFromStyle(s) {
  const sc = s.DIMSCALE || 1, o = {};
  for (const [k, d] of Object.entries(EXT_VARS)) {
    if (STYLE_ONLY.has(k) || s[k] === undefined || s[k] === d.def || !inUse(k, s)) continue;
    o[k] = LEN.has(k) ? s[k] * sc : s[k];
  }
  if (o.DIMFXLON && o.DIMFXL === undefined && sc !== 1) o.DIMFXL = EXT_VARS.DIMFXL.def * sc;
  const post = String(s.DIMPOST || ''), i = post.indexOf('<>');
  if (i > 0) o.DIMPOST = post; // önekli biçim: _suffix yalnız sonekidir
  return Object.keys(o).length ? o : undefined;
}
/** Ölçüdeki değerler → stil değişkenleri (ölçeksiz) */
export function styleFromDv(e) {
  const o = {};
  for (const k of Object.keys(EXT_VARS)) if (e._dv?.[k] !== undefined) o[k] = e._dv[k];
  if (e._dv?.DIMPOST) o.DIMPOST = e._dv.DIMPOST;
  return o;
}
/** Uzunlukları f ile çarpar (SCALE, ek açıklama ölçeği); yeni nesne */
export function scaleDv(v, f) {
  if (!v || f === 1) return v;
  const o = { ...v };
  if (o.DIMFXLON && o.DIMFXL === undefined) o.DIMFXL = EXT_VARS.DIMFXL.def; // varsayılan boy ölçüde yazılı değildir
  for (const k of LEN_VARS) if (o[k] !== undefined) o[k] *= f;
  return o;
}
/** Ölçünün iki ucu yer değiştirince (yay uzunluğunu aynalama) uca bağlı değişkenler de değişir; yeni nesne */
export function swapEnds(v) {
  if (!v) return v;
  const o = { ...v };
  for (const [a, b] of [['DIMSD1', 'DIMSD2'], ['DIMSE1', 'DIMSE2'], ['DIMBLK1', 'DIMBLK2']]) for (const [to, from] of [[a, b], [b, a]]) if (v[from] === undefined) delete o[to]; else o[to] = v[from];
  return o;
}
/** Eğik çizgi (tick) boyu; DIMTSZ taşımayan eski ölçüde ok boyunun yarısı (çizim aynı kalır) */
export const tickSize = (e) => (e._dv?.DIMTSZ > 0 ? e._dv.DIMTSZ : e._tick ? (e._dimAsz || e._dimTxt || 2.5) / 2 : 0);

/** Ok blokları: ad → {label, cut: çizginin ok ucundan kesileceği pay, flip: false → dışarı dönmeyen (çizgi türü), ents: birim boyda} */
const L = (...p) => ({ pl: p });
const F = (...p) => ({ fill: p });
const C = (r, x = 0, y = 0) => ({ circle: [x, y, r] });
const D = (r) => ({ disc: r });
const T30 = Math.tan(Math.PI / 12), D30 = 0.5773502691896258;
export const ARROWS = Object.freeze({
  '': { label: t('Kapalı dolu'), cut: 0, ents: [F(0, 0, -1, 1 / 6, -1, -1 / 6)] },
  _CLOSEDBLANK: { label: t('Kapalı boş'), cut: 1, ents: [L(0, 0, -1, 1 / 6, -1, -1 / 6, 0, 0)] },
  _CLOSED: { label: t('Kapalı'), cut: 0, ents: [L(0, 0, -1, 1 / 6, -1, -1 / 6, 0, 0)] },
  _DOT: { label: t('Nokta'), cut: 0.5, ents: [D(0.5), L(-0.5, 0, -1, 0)] },
  _ARCHTICK: { label: t('Mimari çentik'), cut: 0, still: true, ents: [F(-0.553, -0.447, -0.447, -0.553, 0.553, 0.447, 0.447, 0.553)] },
  _OBLIQUE: { label: t('Eğik çizgi'), cut: 0, still: true, ents: [L(-0.5, -0.5, 0.5, 0.5)] },
  _OPEN: { label: t('Açık'), cut: 0, ents: [L(-1, 1 / 6, 0, 0, -1, -1 / 6), L(0, 0, -1, 0)] },
  _ORIGIN: { label: t('Başlangıç işareti'), cut: 0, ents: [C(0.5), L(0, 0, -1, 0)] },
  _ORIGIN2: { label: t('Başlangıç işareti 2'), cut: 0.5, ents: [C(0.5), C(0.25), L(-0.5, 0, -1, 0)] },
  _OPEN90: { label: t('Dik açılı'), cut: 0, ents: [L(-0.5, 0.5, 0, 0, -0.5, -0.5), L(0, 0, -1, 0)] },
  _OPEN30: { label: t('Açık 30°'), cut: 0, ents: [L(-1, T30, 0, 0, -1, -T30), L(0, 0, -1, 0)] },
  _DOTSMALL: { label: t('Küçük nokta'), cut: 0, still: true, ents: [D(0.125)] },
  _DOTBLANK: { label: t('Boş nokta'), cut: 0.5, ents: [C(0.5), L(-0.5, 0, -1, 0)] },
  _SMALL: { label: t('Küçük boş nokta'), cut: 0.25, still: true, ents: [C(0.25)] },
  _BOXBLANK: { label: t('Kutu'), cut: 0.5, ents: [L(-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, -0.5, -0.5), L(-0.5, 0, -1, 0)] },
  _BOXFILLED: { label: t('Dolu kutu'), cut: 0.5, ents: [F(-0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5), L(-0.5, 0, -1, 0)] },
  _DATUMBLANK: { label: t('Referans üçgeni'), cut: 1, ents: [L(0, D30, -1, 0, 0, -D30, 0, D30)] },
  _DATUMFILLED: { label: t('Dolu referans üçgeni'), cut: 1, ents: [F(0, D30, -1, 0, 0, -D30)] },
  _INTEGRAL: { label: t('İntegral'), cut: 0, still: true, ents: [{ arc: [0.44488802, -0.09133463, 0.45416667, 102, 167] }, { arc: [-0.44488802, 0.09133463, 0.45416667, 282, 347] }] },
  _NONE: { label: t('Yok'), cut: 0, still: true, ents: [] },
});
/** AutoCAD'in kabul ettiği ok adı ('.', '_ClosedFilled', 'ArchTick', '_ARCHTICK') → tablo anahtarı; kullanıcı bloğu adı aynen döner */
export function arrowKey(name) {
  const s = String(name ?? '').trim();
  if (!s || s === '.' || /^_?CLOSEDFILLED$/i.test(s)) return '';
  const u = s.toUpperCase(), k = u.startsWith('_') ? u : '_' + u;
  return k in ARROWS ? k : s;
}
/** Kılavuz oku libredwg adları gibi */
export const arrowLabel = (name) => ARROWS[arrowKey(name)]?.label ?? String(name);

/** Ok şeklinin çizim parçaları: uç (x, y), yön açısı a (gövdeden uca), boy s → [{k, pts|rings, closed}] */
export function arrowParts(key, x, y, a, s) {
  const def = ARROWS[key];
  if (!def) return [];
  const c = Math.cos(a) * s, n = Math.sin(a) * s;
  const M = (p) => { const o = []; for (let i = 0; i < p.length; i += 2) o.push(x + p[i] * c - p[i + 1] * n, y + p[i] * n + p[i + 1] * c); return o; };
  const ring = (cx, cy, r, a0 = 0, a1 = 360) => { const o = [], N = Math.max(6, Math.round((a1 - a0) / 15)); for (let i = 0; i <= N; i++) { const q = ((a0 + ((a1 - a0) * i) / N) * Math.PI) / 180; o.push(cx + r * Math.cos(q), cy + r * Math.sin(q)); } return o; };
  return def.ents.map((g) => {
    if (g.pl) return { k: 'pl', pts: M(g.pl) };
    if (g.fill) return { k: 'fill', rings: [M(g.fill)] };
    if (g.disc) return { k: 'fill', rings: [M(ring(0, 0, g.disc).slice(0, -2))] };
    if (g.circle) return { k: 'pl', pts: M(ring(...g.circle)), curve: true };
    return { k: 'pl', pts: M(ring(...g.arc)), curve: true };
  });
}
/** Ok bloğunun varlıkları (DXF'te DIMBLK'nin gösterdiği blok kaydı için; 0 katmanı, ByBlock) */
export function arrowEntities(key) {
  const P = (x, y) => ({ x, y, z: 0 }), base = { layer: '0', colorIndex: 0, lineType: '' };
  return (ARROWS[key]?.ents || []).flatMap((g) => {
    if (g.circle) return [{ type: 'CIRCLE', ...base, center: P(g.circle[0], g.circle[1]), radius: g.circle[2] }];
    if (g.arc) return [{ type: 'ARC', ...base, center: P(g.arc[0], g.arc[1]), radius: g.arc[2], startAngle: (g.arc[3] * Math.PI) / 180, endAngle: (g.arc[4] * Math.PI) / 180 }];
    if (g.disc) return [{ type: 'LWPOLYLINE', ...base, flag: 1, constantWidth: g.disc, vertices: [{ x: -g.disc / 2, y: 0, bulge: 1 }, { x: g.disc / 2, y: 0, bulge: 1 }] }];
    if (g.fill) { const f = g.fill, q = f.length === 8 ? [0, 2, 6, 4] : [0, 2, 4, 4]; return [{ type: 'SOLID', ...base, corner1: P(f[q[0]], f[q[0] + 1]), corner2: P(f[q[1]], f[q[1] + 1]), corner3: P(f[q[2]], f[q[2] + 1]), corner4: P(f[q[3]], f[q[3] + 1]) }]; }
    const p = g.pl;
    if (p.length === 4) return [{ type: 'LINE', ...base, startPoint: P(p[0], p[1]), endPoint: P(p[2], p[3]) }];
    const v = []; for (let i = 0; i < p.length; i += 2) v.push({ x: p[i], y: p[i + 1], bulge: 0 });
    return [{ type: 'LWPOLYLINE', ...base, flag: 0, vertices: v }];
  });
}
