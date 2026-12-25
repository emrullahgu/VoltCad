// Tarama 2: .PAT desenleri, gradyan dolgu, ilişkili tarama, HATCHEDIT, yol boyunca tarama.
//   H / BH / HATCH / TARA          iç nokta ya da kapalı nesne (ELLIPSE, kapalı SPLINE dahil) → genişletilmiş iletişim kutusu
//                                  istemde AS = ilişkili aç/kapa, AD = ada algılama (Normal/Dış/Yok say), T = boşluk toleransı
//   GD / GRADIENT / GRADYAN        aynı araç; iletişim kutusu gradyan sekmesinde açılır
//   HE / HATCHEDIT / TARADUZENLE   taramayı düzenle (desen, ölçek, açı, orijin, gradyan, ada, ilişki, ayrı taramalar);
//                                  taramaya çift tıklama da açar
//   HATCHPATH / TARAYOL / YOLTARA  kapalı sınır olmadan: yol (çizgi, yay, polyline, daire, elips, spline) boyunca şerit tarama
//   PATLOAD / DESENYUKLE           .PAT dosyası yükle (kullanıcı kütüphanesi, tarayıcıda saklanır) · PATSAVE / DESENKAYDET
//   HPNAME, HPSCALE, HPANG, HPASSOC, HPDOUBLE, HPSPACE, HPISLANDDETECTION, HPSEPARATE, GFNAME, GFANG, GFSHIFT,
//   GFCLRSTATE, GFCLR1, GFCLR2, GFCLRLUM — AutoCAD sistem değişkenleri (SETVAR, LISP getvar/setvar)
// Saf mantık: src/hatchpat.js (desen/gradyan), src/hatchassoc.js (ilişki, şerit). Belge: docs/features/hatch2.md
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerSysvar, getSysvar, setSysvar, registerXdataField, registerDxfFinalizer,
  registerInit, registerTxHook, registerHatchBuilder, registerHatchBoundaryFilter, registry, getHost,
} from '../ext-api.js';
import {
  parsePat, formatPat, BUILTIN_PATTERNS, findPattern, hatchFields, hatchSettingsOf, patternToDefLines, patternSegments,
  GRADIENT_NAMES, GRADIENT_LABELS, gradientPaint, gradientSpec, hexToRgbArr, rgbArrToHex, tintColor, separateRingGroups, visitRingPairs, pointInRing, interiorPoint, userDefLines, hatchOriginOf,
} from '../hatchpat.js';
import {
  boundaryPathOf, isClosedBoundary, ringPath, pathRings, stripPaths, findRegionAt, makeAssoc, regenHatch, assocBeforeCommit, assocAfterCommit,
  ASSOC_XKEYS, assocXdataPart, assocXdataSet, dropAssoc, pathPline,
} from '../hatchassoc.js';
import { LIBRARY_PATTERNS, LIBRARY_PAT, lintPat, patternDesc } from '../hatchlib.js';
import { adoptSources, deriveAssoc, hatchSourceFinalizer } from '../hatchsource.js';
import { uniqueBounds } from '../hatchunique.js';
import { buildPalette } from '../hatchpalette.js';
import { newId } from '../editor.js';
import { sysvarTool } from './gaptol.js';
import { t, tn, numLocale, parseNum } from '../i18n.js';
import { sayi, pozitif } from '../karar.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const fmtNum = (v) => (+(+v).toFixed(6)).toLocaleString(numLocale(), { maximumFractionDigits: 6 });
const msg = (s, err = false) => getHost()?.app?.message?.(s, err);

// ================================================================ kullanıcı desen kütüphanesi
const LIB_KEY = 'voltcad.patlib';
/** Yüklenen .PAT desenleri (ad → desen); tarayıcıda PAT metni olarak saklanır */
export const userPatterns = new Map();
(function loadLib() {
  try {
    const s = globalThis.localStorage?.getItem(LIB_KEY);
    if (s) for (const p of parsePat(s).patterns) userPatterns.set(p.name, p);
  } catch { /* yok say */ }
})();
function saveLib() { try { globalThis.localStorage?.setItem(LIB_KEY, formatPat([...userPatterns.values()])); } catch { /* yok say */ } }
/** PAT metnini kütüphaneye ekler: {added, errors} */
export function addPatText(text, unitFactor = 1) {
  const r = parsePat(text, { unitFactor });
  for (const p of r.patterns) if (p.name !== 'SOLID') userPatterns.set(p.name, p);
  saveLib();
  return { added: r.patterns.filter((p) => p.name !== 'SOLID').map((p) => p.name), errors: r.errors };
}
/** Desen ara: kullanıcı kütüphanesi → Ü4.7 kütüphanesi (ANSI/ISO/genel, src/hatchlib.js) → yerleşik */
export const lookup = (name) => findPattern(name, userPatterns, LIBRARY_PATTERNS);

// ================================================================ sistem değişkenleri
const PREF_KEY = 'voltcad.hatch2';
let prefs = {};
try { prefs = JSON.parse(globalThis.localStorage?.getItem(PREF_KEY) || '{}') || {}; } catch { prefs = {}; }
const persist = (k) => (v) => { prefs[k] = v; try { globalThis.localStorage?.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* yok say */ } };
const realPos = (v) => { const x = parseNum(String(v)); if (!(x > 0) || !Number.isFinite(x)) throw new Error(t('Sıfırdan büyük bir sayı girin')); return x; };
const real = (v) => { const x = parseNum(String(v)); if (!Number.isFinite(x)) throw new Error(t('Sayı girin')); return x; };
const intIn = (lo, hi) => (v) => { const x = Math.round(parseNum(String(v))); if (!Number.isFinite(x) || x < lo || x > hi) throw new Error(t('{lo}–{hi} arası tam sayı girin', { lo, hi })); return x; };
/** AutoCAD renk metni "RGB 000,128,255" ↔ '#0080ff' */
export function parseRgbText(v) {
  const s = String(v ?? '').trim();
  if (/^#?[0-9a-f]{6}$/i.test(s)) return '#' + s.replace('#', '').toLowerCase();
  const m = /^(?:RGB\s*[: ]?\s*)?(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})$/i.exec(s);
  if (m && [m[1], m[2], m[3]].every((x) => +x <= 255)) return rgbArrToHex([+m[1], +m[2], +m[3]]);
  throw new Error(t('Renk "RGB 000,128,255" ya da #0080ff biçiminde olmalı'));
}
export const rgbText = (hex) => 'RGB ' + hexToRgbArr(hex).map((x) => String(x).padStart(3, '0')).join(',');
const SV = [
  ['HPNAME', 'string', 'ANSI31', t('Varsayılan tarama deseni (ad; SOLID, _USER)'), (v) => { const k = String(v).trim().toUpperCase(); if (!k || (k !== '_USER' && !lookup(k))) throw new Error(t('Desen bulunamadı: {v}', { v })); return k; }],
  ['HPSCALE', 'real', 1, t('Tarama deseni ölçeği'), realPos],
  ['HPANG', 'real', 0, t('Tarama deseni açısı (derece)'), real],
  ['HPASSOC', 'int', 1, t('İlişkili tarama (1) / ilişkisiz (0)'), intIn(0, 1)],
  ['HPDOUBLE', 'int', 0, t('Kullanıcı tanımlı desende çift tarama (1)'), intIn(0, 1)],
  ['HPSPACE', 'real', 1, t('Kullanıcı tanımlı desen çizgi aralığı'), realPos],
  ['HPISLANDDETECTION', 'int', 1, t('Ada algılama: 0 Normal, 1 Dış, 2 Yok say'), intIn(0, 2)],
  ['HPSEPARATE', 'int', 0, t('Birden çok sınırda ayrı taramalar (1)'), intIn(0, 1)],
  ['GFNAME', 'int', 1, t('Gradyan: 1 Doğrusal … 9 Ters eğri'), intIn(1, 9)],
  ['GFANG', 'real', 0, t('Gradyan açısı (derece)'), real],
  ['GFSHIFT', 'int', 0, t('Gradyan kayması: 0 ortalanmış, 1 kaydırılmış'), intIn(0, 1)],
  ['GFCLRSTATE', 'int', 0, t('Gradyan: 0 iki renk, 1 tek renk'), intIn(0, 1)],
  ['GFCLR1', 'string', 'RGB 047,111,191', t('Gradyan 1. renk'), (v) => rgbText(parseRgbText(v))],
  ['GFCLR2', 'string', 'RGB 255,255,255', t('Gradyan 2. renk'), (v) => rgbText(parseRgbText(v))],
  ['GFCLRLUM', 'real', 1, t('Tek renkli gradyan tonu: 0 koyu (siyah) … 1 açık (beyaz)'), (v) => { const x = real(v); if (x < 0 || x > 1) throw new Error(t('0–1 arası değer girin')); return x; }],
];
for (const [name, type, init, desc, normalize] of SV) {
  let v0 = init;
  if (prefs[name] != null) { try { v0 = normalize(prefs[name]); } catch { v0 = init; } }
  registerSysvar(name, { init: v0, type, desc, normalize, onChange: persist(name) });
  registerCommand([name], 'sv_' + name.toLowerCase());
  registerTool('sv_' + name.toLowerCase(), (ed) => sysvarTool(ed, name));
}

/** Sistem değişkenlerinden varsayılan tarama ayarları */
function defaults() {
  const name = getSysvar('HPNAME', 'ANSI31');
  return {
    kind: name === 'SOLID' ? 'solid' : name === '_USER' ? 'user' : 'pattern',
    patternName: name === '_USER' || name === 'SOLID' ? 'ANSI31' : name,
    scale: name === '_USER' ? getSysvar('HPSPACE', 1) : getSysvar('HPSCALE', 1), angle: getSysvar('HPANG', 0), spacing: getSysvar('HPSPACE', 1), double: !!getSysvar('HPDOUBLE', 0),
    style: getSysvar('HPISLANDDETECTION', 1), assoc: !!getSysvar('HPASSOC', 1), separate: !!getSysvar('HPSEPARATE', 0),
    originMode: 'current', origin: { x: 0, y: 0 },
    gradient: {
      name: GRADIENT_NAMES[(getSysvar('GFNAME', 1) || 1) - 1] || 'LINEAR', angle: getSysvar('GFANG', 0), centered: !getSysvar('GFSHIFT', 0),
      one: !!getSysvar('GFCLRSTATE', 0), tint: getSysvar('GFCLRLUM', 1), color1: parseRgbText(getSysvar('GFCLR1', 'RGB 047,111,191')), color2: parseRgbText(getSysvar('GFCLR2', 'RGB 255,255,255')),
    },
  };
}
/**
 * Yeni taramanın başlangıç ayarları: sistem değişkenleri + (hiç saklı değer yoksa) görünüme göre önerilen ölçek + GRADIENT türü.
 * TARA aracının önizlemesi (hatch3) ve iletişim kutusu (askHatch) aynı kuralı kullanır.
 * @param {{scale?:number|null, kind?:string|null}} o scale: önerilen desen ölçeği (ANSI31 aralığı 3,175'e göre)
 */
export function currentHatchSettings({ scale = null, kind = null } = {}) {
  const d = defaults();
  if (kind) { d.kind = kind; if (kind === 'pattern') d.scale = getSysvar('HPSCALE', 1); } // HPNAME _USER iken d.scale çizgi aralığıdır
  if (scale > 0) {
    if (d.kind === 'user') { if (!(prefs.HPSPACE > 0)) d.scale = d.spacing = +(scale * 3.175).toPrecision(2); } else if (!(prefs.HPSCALE > 0)) d.scale = scale;
  }
  return d;
}
/** Diyalog sonucu sistem değişkenlerine yazılır (AutoCAD: son kullanılan ayarlar varsayılan olur) */
function remember(S) {
  const set = (k, v) => { try { setSysvar(k, v); } catch { /* yok say */ } };
  set('HPNAME', S.kind === 'solid' || S.kind === 'gradient' ? 'SOLID' : S.kind === 'user' ? '_USER' : S.patternName);
  if (S.kind === 'user') { set('HPSPACE', S.scale); set('HPDOUBLE', S.double ? 1 : 0); } else if (S.kind === 'pattern') set('HPSCALE', S.scale);
  if (S.kind === 'user' || S.kind === 'pattern') set('HPANG', S.angle);
  set('HPASSOC', S.assoc ? 1 : 0); set('HPISLANDDETECTION', S.style); set('HPSEPARATE', S.separate ? 1 : 0);
  if (S.kind === 'gradient') {
    const g = S.gradient;
    set('GFNAME', GRADIENT_NAMES.indexOf(g.name) + 1); set('GFANG', g.angle); set('GFSHIFT', g.centered ? 0 : 1);
    set('GFCLRSTATE', g.one ? 1 : 0); set('GFCLR1', g.color1); set('GFCLR2', g.color2); set('GFCLRLUM', g.tint);
  }
}

// ================================================================ ayarlar → varlık
/** Eski askHatch sonucu {pattern, scale, angle} → ayar nesnesi */
function normalizeRes(res) {
  if (res?.kind) return res;
  const d = defaults();
  const name = String(res?.pattern || 'ANSI31').toUpperCase();
  if (name === 'SOLID') return { ...d, kind: 'solid', pattern: 'SOLID' };
  return { ...d, kind: 'pattern', patternName: name, scale: +res?.scale > 0 ? +res.scale : 1, angle: +res?.angle || 0 };
}

function ringsBox(rings) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
  return Number.isFinite(x0) ? [x0, y0, x1, y1] : null;
}
/** Orijin kipi (AutoCAD "Belirtilen orijin": sol alt, sağ alt, sol üst, sağ üst, merkez) → nokta; 'current' → null */
export function originFor(mode, paths, xy) {
  if (mode === 'xy') return xy && Number.isFinite(+xy.x) && Number.isFinite(+xy.y) ? { x: +xy.x, y: +xy.y } : null;
  if (!mode || mode === 'current') return null;
  const b = ringsBox(pathRings(paths));
  if (!b) return null;
  const [x0, y0, x1, y1] = b;
  return { bl: { x: x0, y: y0 }, br: { x: x1, y: y0 }, tl: { x: x0, y: y1 }, tr: { x: x1, y: y1 }, c: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 } }[mode] || null;
}

/** Ayarlardan tarama alanları (sınır yolları verilir) */
/** keepOrigin: düzenlenen taramanın orijini (null: dünya 0,0); verilmezse yeni taramadır → HPORIGIN */
export function fieldsFor(S, paths, keepOrigin = undefined) {
  if (keepOrigin === undefined) { const h = getSysvar('HPORIGIN', null); keepOrigin = h && (h[0] || h[1]) ? { x: h[0], y: h[1] } : null; }
  const origin = S.originMode === 'current' ? keepOrigin : originFor(S.originMode, paths, S.origin);
  const pat = S.kind === 'pattern' ? (S.patternObj || lookup(S.patternName) || BUILTIN_PATTERNS.get('ANSI31')) : null;
  return hatchFields({
    paths, kind: S.kind, pattern: pat, custom: !!pat && !BUILTIN_PATTERNS.has(pat.name) && LIBRARY_PATTERNS.get(pat.name) !== pat, scale: S.scale, angle: S.angle,
    origin, double: S.double, style: S.style, gradient: S.gradient, assoc: S.assoc,
  });
}

/**
 * HATCH aracının kurucusu (editor.js → registerHatchBuilder): nesne sınırları + iç nokta bölgeleri (adalarıyla),
 * ilişki kaydı ve "ayrı taramalar".
 */
export function buildHatches(ed, { ids = [], rings = [], res, keep = false }) { // keep: HP* varsayılanları değişmez (araç paleti öğesi)
  const doc = ed.doc;
  const S = normalizeRes(res);
  ({ ids, rings } = uniqueBounds(doc, ids, rings)); // aynı sınır iki kez: çift-tek dolgu sıfıra inmesin
  const gapTol = getSysvar('HPGAPTOL', 0) || 0;
  const objs = [];
  for (const id of ids) { const e = doc.items.get(id)?.e; const bp = e && boundaryPathOf(e); if (bp) objs.push({ id, path: bp }); }
  const regions = rings.map((r) => {
    let islands = [], texts = r.texts || null;
    if (S.style !== 2) {
      if (r.islands) islands = r.islands; // araç adaları zaten buldu (hatch3)
      else if (r.seed) {
        const reg = findRegionAt(doc, r.seed[0], r.seed[1], { gapTol, islands: true, nested: true, view: ed.r?.viewRect?.() || null });
        const A = Math.abs(ringAreaOf(r));
        if (reg?.islands?.length && Math.abs(Math.abs(ringAreaOf(reg.outer)) - A) <= 1e-6 * A + 1e-12) { islands = reg.islands; texts = reg.texts; }
      }
      if (S.style === 1) islands = islands.filter((q) => (q.depth || 1) === 1); // Dış: yalnız doğrudan adalar
    }
    return { seed: r.seed || null, outer: r, islands, texts: islands.length ? texts : null };
  });
  const groups = S.separate ? separateUnits(objs, regions, +S.style || 0) : [{ objs, regs: regions }];
  const out = [];
  for (const g of groups) {
    const paths = [...g.objs.map((o) => clone(o.path)), ...g.regs.flatMap((r) => [ringPath(r.outer), ...r.islands.map(ringPath)])];
    if (!paths.length) continue;
    const e = { ...ed.newEntityProps(), ...fieldsFor(S, paths) };
    if (S.assoc) {
      const a = makeAssoc(doc, { ids: g.objs.map((o) => o.id), regions: g.regs.filter((r) => r.seed), gapTol, islands: S.style !== 2 });
      if (a && (a.o.length || a.s?.length)) e._hassoc = a; else e.associativity = 0;
    }
    out.push(e);
  }
  if (!keep) remember(S);
  return out.length ? out : null;
}
/**
 * HPSEPARATE: her sınır ayrı tarama. Çizgi/yaylardan ya da iç noktadan bulunan bölgeyle iç içe olan seçili sınır onun adasıdır
 * (HATCHEDIT "Ayrı taramalar" ile aynı kural) — yoksa aynı alan iki kez dolar. Kendi adası olarak bulunmuş alanın içi ayrıca
 * taranabilir; yalnız kapalı nesneler seçilmişse her nesne kendi taramasını alır.
 */
function separateUnits(objs, regions, style) {
  const U = [...objs.map((o) => ({ objs: [o], regs: [], ring: pathRings([o.path])[0] || [], isl: [] })), ...regions.map((g) => ({ objs: [], regs: [g], ring: pathRings([ringPath(g.outer)])[0] || [], isl: g.islands }))];
  const A = U.map((u) => Math.abs(ringAreaOf(u.ring))), boxes = U.map((u) => ringsBox([u.ring]) || [0, 0, 0, 0]), up = U.map(() => []);
  visitRingPairs(boxes, (i, j) => {
    const [k, p] = A[i] < A[j] ? [i, j] : [j, i]; // k küçük, p büyük
    if (!(A[p] - A[k] > 1e-9 * A[p]) || separateRingGroups([U[p].ring, U[k].ring]).length !== 1) return;
    const q = interiorPoint([U[k].ring]);
    if (q && !U[p].isl.some((r) => pointInRing(q[0], q[1], r))) up[k].push(p);
  });
  const top = (i) => up[i].reduce((m, j) => (A[j] > A[m] ? j : m), i); // en dıştaki sınır
  const mixed = new Set(U.map((u, i) => (u.regs.length ? top(i) : -1)));
  const root = (i) => !up[i].length || !mixed.has(top(i)) || (!style && up[i].length % 2 === 0);
  const out = new Map();
  U.forEach((u, i) => { if (root(i)) out.set(i, { objs: [...u.objs], regs: [...u.regs] }); });
  U.forEach((u, i) => {
    if (root(i)) return;
    const p = up[i].filter((j) => out.has(j)).sort((a, b) => (style ? A[b] - A[a] : A[a] - A[b]))[0]; // en yakın dış sınır (Dış / Yok say: en dıştaki)
    const g = out.get(p);
    if (g) { g.objs.push(...u.objs); g.regs.push(...u.regs); } else out.set(i, { objs: [...u.objs], regs: [...u.regs] });
  });
  return [...out.values()];
}
function ringAreaOf(r) { let a = 0; for (let i = 0, n = r.length; i < n; i += 2) { const j = (i + 2) % n; a += (r[i] - r[0]) * (r[j + 1] - r[1]) - (r[j] - r[0]) * (r[i + 1] - r[1]); } return a / 2; }

/** HATCHEDIT: düzenlenmiş varlık (sınır yolları ve genel özellikler korunur) */
export function editedHatch(e, S, doc = null, id = null) {
  const keep = { ...clone(e) };
  for (const k of ['patternName', 'solidFill', 'patternType', 'patternAngle', 'patternScale', 'patternDouble', 'numberOfDefinitionLines', 'definitionLines',
    'gradientFlag', 'gradientName', 'gradientRotation', 'gradientDefinition', 'colorTint', 'gradientColorFlag', 'numberOfColors', 'gradientColors', 'hatchStyle', '_hatchOrigin', 'associativity']) delete keep[k];
  // aynalanmış düzlemde (OCS z = −1) sınır ve desen x'i ters saklanır: sol/sağ ve X girişi dünyaya göredir
  const S1 = e.extrusionDirection?.z < -0.5 ? { ...S, originMode: { bl: 'br', br: 'bl', tl: 'tr', tr: 'tl' }[S.originMode] || S.originMode, origin: S.origin && { ...S.origin, x: -S.origin.x } } : S;
  const f = fieldsFor(S1, e.boundaryPaths || [], hatchOriginOf(e, [userPatterns, LIBRARY_PATTERNS]));
  const out = { ...keep, ...f, boundaryPaths: clone(e.boundaryPaths || []), numberOfBoundaryPaths: (e.boundaryPaths || []).length };
  if (e.extrusionDirection) out.extrusionDirection = clone(e.extrusionDirection); // sınır OCS'dedir: düzlem değişirse tarama x = 0'ın öbür yanına atlar
  if (!S.assoc) { delete out._hassoc; delete out._hsrc; out.associativity = 0; } else out.associativity = out._hassoc || out._hsrc ? 1 : 0;
  // İç noktayla oluşturulurken Yok say/Dış kipinde alınmayan adaları yeniden bul.
  if (doc && out._hassoc?.s?.length && out.hatchStyle < +e.hatchStyle) {
    delete out._hassoc.i;
    const rebuilt = regenHatch(doc, { id, e: out }, { full: true });
    if (rebuilt?.after) return rebuilt.after;
  }
  return out;
}

/** Sınır yolu başına halka (yol sırası korunur) */
const ringsPerPath = (paths) => paths.map((p) => pathRings([p])[0] || []);

/** HATCHEDIT "Ayrı taramalar": dış halka + doğrudan adaları başına bir tarama (ilişki kayıtları bölünür) */
export function separateHatch(e) {
  const paths = e.boundaryPaths || [];
  if (paths.length < 2) return null;
  const rr = ringsPerPath(paths);
  const groups = separateRingGroups(rr, +e.hatchStyle || 0);
  if (groups.length < 2) return null;
  const a = e._hassoc;
  // yol → ilişki parçası: nesne (o[i]) ya da tohum bölgesi (s[j], n[j] yol)
  const owner = [];
  if (a && !a.p) {
    (a.o || []).forEach((u, i) => { owner[i] = { o: u }; });
    let k = (a.o || []).length;
    (a.s || []).forEach((s, j) => { const n = a.n?.[j] ?? 1; for (let q = 0; q < n; q++) owner[k + q] = { s: j }; k += n; });
  }
  return groups.map((g) => {
    const idx = [...g].sort((x, y) => x - y);
    const x = { ...clone(e), boundaryPaths: idx.map((i) => clone(paths[i])), numberOfBoundaryPaths: idx.length };
    delete x.handle; delete x.uid; delete x._hsrc;
    if (!a) x.associativity = 0;
    if (a && !a.p) {
      const o = [], seeds = new Set();
      let ok = true;
      for (const i of idx) { const w = owner[i]; if (!w) ok = false; else if (w.o) o.push(w.o); else seeds.add(w.s); }
      // tohum bölgesinin tüm yolları bu grupta olmalı
      for (const j of seeds) { const n = a.n?.[j] ?? 1; let k = (a.o || []).length; for (let q = 0; q < j; q++) k += a.n?.[q] ?? 1; for (let q = 0; q < n; q++) if (!idx.includes(k + q)) ok = false; }
      if (ok) {
        const sj = [...seeds].sort((p, q) => p - q);
        // yol sırası: önce nesneler sonra tohum bölgeleri (ilişki kaydının beklediği sıra)
        const objIdx = idx.filter((i) => owner[i]?.o), regIdx = idx.filter((i) => owner[i]?.s != null);
        x.boundaryPaths = [...objIdx, ...regIdx].map((i) => clone(paths[i]));
        x._hassoc = { ...a, o, s: sj.map((j) => a.s[j]), n: sj.map((j) => a.n?.[j] ?? 1) };
        if (!x._hassoc.s.length) { delete x._hassoc.s; delete x._hassoc.n; delete x._hassoc.b; delete x._hassoc.t; }
      } else { delete x._hassoc; x.associativity = 0; }
    } else if (a?.p) { delete x._hassoc; x.associativity = 0; }
    return x;
  });
}

/** İlişkisiz taramayı yeniden ilişkilendirme: her sınır yolu aynı biçimli kapalı bir nesneyle eşleşirse (nesne kipi) */
export function reassociate(doc, it) {
  const paths = it.e.boundaryPaths || [];
  if (!paths.length || it.e.extrusionDirection?.z < -0.5) return null;
  const rr = ringsPerPath(paths);
  const o = [];
  for (const r of rr) {
    const b = ringsBox([r]);
    if (!b) return null;
    const A = Math.abs(ringAreaOf(r)), tol = 1e-6 * (Math.hypot(b[2] - b[0], b[3] - b[1]) || 1);
    let found = null;
    for (const id of doc.query(b[0] - tol, b[1] - tol, b[2] + tol, b[3] + tol)) {
      if (id === it.id) continue;
      const x = doc.items.get(id)?.e;
      if (!x?.uid || !isClosedBoundary(x)) continue;
      const xr = pathRings([boundaryPathOf(x)])[0];
      const xb = xr && ringsBox([xr]);
      if (!xb || xb.some((v, i) => Math.abs(v - b[i]) > tol * 10)) continue;
      if (Math.abs(Math.abs(ringAreaOf(xr)) - A) > 1e-4 * A + tol) continue;
      found = x.uid; break;
    }
    if (!found) return null;
    o.push(found);
  }
  return { v: 1, o };
}

// ================================================================ çizimler (önizleme)
function drawPatternPreview(cv, S) {
  const ctx = cv.getContext?.('2d');
  if (!ctx) return;
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
  const ring = [[0, 0, W, 0, W, H, 0, H]];
  if (S.kind === 'solid') { ctx.fillStyle = '#4a5568'; ctx.fillRect(0, 0, W, H); return; }
  if (S.kind === 'gradient') {
    const g = gradientSpec(hatchFields({ paths: [], kind: 'gradient', gradient: S.gradient }));
    // önizleme ekran koordinatında (y aşağı): açı ters işaretli
    const gp = gradientPaint(ring, { ...g, angle: -g.angle });
    if (!gp) return;
    const cg = gp.type === 'linear' ? ctx.createLinearGradient(gp.x0, gp.y0, gp.x1, gp.y1) : ctx.createRadialGradient(gp.cx, gp.cy, 0, gp.cx, gp.cy, gp.r);
    for (const [tl, c] of gp.stops) cg.addColorStop(Math.min(1, Math.max(0, tl)), rgbArrToHex(c));
    ctx.fillStyle = cg; ctx.fillRect(0, 0, W, H);
    return;
  }
  const px = 4; // piksel / mm (desen ölçek 1'de)
  const a = -(+S.angle || 0) * Math.PI / 180;
  const lines = S.kind === 'user' ? userDefLines({ spacing: (+S.scale || 1) * px, angle: a, double: S.double })
    : patternToDefLines(S.patternObj || lookup(S.patternName) || BUILTIN_PATTERNS.get('ANSI31'), { scale: px, angle: a });
  const segs = patternSegments(ring, lines.map((L) => ({ ...L, dashes: L.dashLengths })), { minStep: 1.5, maxLines: 400, maxSegs: 20000 });
  ctx.strokeStyle = '#1a202c'; ctx.lineWidth = 1; ctx.beginPath();
  for (const [x0, y0, x1, y1] of segs) { ctx.moveTo(x0, y0); if (x0 === x1 && y0 === y1) ctx.lineTo(x0 + 1, y0); else ctx.lineTo(x1, y1); }
  ctx.stroke();
}

// ================================================================ iletişim kutusu
const DRAWN = '__DRAWING__'; // desen listesinde "çizimdeki tanım" seçeneği
const KIND_LABELS = { pattern: t('Desen (öntanımlı / .PAT)'), user: t('Kullanıcı tanımlı (aralık)'), solid: t('Dolu (SOLID)'), gradient: t('Gradyan') };
const ORIGIN_LABELS = { current: t('Geçerli orijin (0,0)'), bl: t('Sınır sol alt'), br: t('Sınır sağ alt'), tl: t('Sınır sol üst'), tr: t('Sınır sağ üst'), c: t('Sınır merkezi'), xy: t('Belirtilen nokta (X, Y)') };
const STYLE_LABELS = [t('Normal (çift-tek: adalar boş)'), t('Dış (yalnız en dış alan)'), t('Yok say (adalar taranır)')];

/**
 * Tarama iletişim kutusu (HATCH, GRADIENT, HATCHEDIT ortak).
 * @param {object} init başlangıç ayarları
 * @param {{title?:string, ok?:string, edit?:boolean, multi?:boolean, unknown?:object}} o
 * @returns {Promise<object|null>}
 */
export function hatchDialog(init, o = {}) {
  const H = getHost();
  const h = H.h;
  const S = { ...defaults(), ...clone(init || {}) };
  S.gradient = { ...defaults().gradient, ...(init?.gradient || {}) };
  if (S.patternObj) S.unknown = S.patternObj; // çizimdeki tanım (HATCHEDIT): ölçek/açı değişince bundan üretilir
  return H.openDlg((f, resolve, close) => {
    const num = (v, attrs = {}) => h('input', { type: 'number', step: 'any', value: String(+v), ...attrs });
    const sel = (opts, cur) => h('select', {}, ...Object.entries(opts).map(([k, v]) => h('option', { value: k, selected: String(k) === String(cur) }, v)));
    const kind = sel(KIND_LABELS, S.kind);
    // desen
    const patOpts = () => {
      const groups = [];
      const mk = (name, label) => h('option', { value: name, selected: !S.unknown && name === S.patternName }, label);
      groups.push(h('optgroup', { label: t('Yerleşik (VoltCAD)') }, ...[...BUILTIN_PATTERNS.values()].filter((p) => p.name !== 'SOLID').map((p) => mk(p.name, `${p.name}${p.desc ? ' — ' + patternDesc(p) : ''}`))));
      groups.push(h('optgroup', { label: t('Kütüphane (ANSI / ISO / genel)') }, ...[...LIBRARY_PATTERNS.values()].filter((p) => !userPatterns.has(p.name)).map((p) => mk(p.name, `${p.name}${p.desc ? ' — ' + patternDesc(p) : ''}`))));
      if (userPatterns.size) groups.push(h('optgroup', { label: t('Yüklenen (.PAT)') }, ...[...userPatterns.values()].map((p) => mk(p.name, `${p.name}${p.desc ? ' — ' + patternDesc(p) : ''}`))));
      if (S.unknown) groups.unshift(h('optgroup', { label: t('Çizimden') }, h('option', { value: DRAWN, selected: S.patternName === S.unknown.name }, t('{name} (çizimdeki tanım)', { name: S.unknown.name }))));
      return groups;
    };
    const pat = h('select', {}, ...patOpts());
    const scale = num(S.kind === 'user' ? S.scale ?? S.spacing : S.scale, { min: '0' });
    const angle = num(S.angle || 0);
    const dbl = h('input', { type: 'checkbox', checked: !!S.double, style: 'width:auto' });
    const scaleLbl = h('span', {}, t('Ölçek'));
    const inchChk = h('input', { type: 'checkbox', style: 'width:auto' });
    const loadBtn = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const r = await loadPatFile({ inch: inchChk.checked }); // iletişim kutusu açıkken ikinci diyalog açılmaz (tek #dlg)
      if (r?.added?.length) { S.patternName = r.added[0]; pat.replaceChildren(...patOpts()); pat.value = r.added[0]; upd(); }
    } }, t('.PAT yükle…'));
    const addLibBtn = S.unknown ? h('button', { class: 'btn small', type: 'button', title: t('Çizimdeki deseni kullanıcı kütüphanesine ekler'), onclick: () => {
      userPatterns.set(S.unknown.name, S.unknown); saveLib(); H.toast?.(t('{name} kütüphaneye eklendi', { name: S.unknown.name })); addLibBtn.disabled = true;
    } }, t('Kütüphaneye ekle')) : null;
    // gradyan
    const G = S.gradient;
    const gname = sel(GRADIENT_LABELS, G.name);
    const c1 = h('input', { type: 'color', value: G.color1, style: 'width:4em' });
    const c2 = h('input', { type: 'color', value: G.color2, style: 'width:4em' });
    const one = h('input', { type: 'checkbox', checked: !!G.one, style: 'width:auto' });
    const tint = h('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(G.tint ?? 1) });
    const gang = num(G.angle || 0);
    const cent = h('input', { type: 'checkbox', checked: G.centered !== false, style: 'width:auto' });
    // ortak
    const om = sel(ORIGIN_LABELS, S.originMode || 'current');
    const ox = num(S.origin?.x ?? 0), oy = num(S.origin?.y ?? 0);
    const style = sel(Object.fromEntries(STYLE_LABELS.map((l, i) => [i, l])), S.style || 0);
    const assoc = h('input', { type: 'checkbox', checked: !!S.assoc, style: 'width:auto' });
    const sep = h('input', { type: 'checkbox', checked: !!S.separate, style: 'width:auto' });
    const cv = h('canvas', { width: 180, height: 110, style: 'border:1px solid #888;border-radius:4px;display:block' });
    // Ü4.7: küçük resimli desen paleti (iletişim kutusunun içinde açılır; ikinci diyalog açılmaz)
    let palEl = null;
    const palBox = h('div', { style: 'display:none;margin:4px 0' });
    const palBtn = h('button', { class: 'btn small', type: 'button', title: t('Desenleri küçük resimlerle göster') }, t('Palet…'));
    palBtn.onclick = () => {
      const open = palBox.style.display === 'none';
      if (open && !palEl) {
        palEl = buildPalette(h, { user: userPatterns, current: () => (pat.value === DRAWN ? null : pat.value), onPick: (name) => { if (![...pat.options].some((o) => o.value === name)) pat.replaceChildren(...patOpts()); pat.value = name; upd(); } });
        palBox.append(palEl);
      }
      palBox.style.display = open ? '' : 'none';
      palEl?.refresh?.();
    };
    const secPat = h('div', {}, h('div', { class: 'row' }, h('label', {}, t('Desen'), pat), h('div', { style: 'display:flex;gap:6px;align-items:flex-end;flex-wrap:wrap' }, palBtn, loadBtn, h('label', { class: 'chk', title: t('acad.pat türü inç desen: uzunluklar 25,4 ile çarpılır') }, inchChk, t(' İnç → mm')), addLibBtn)), palBox);
    const secUser = h('label', { class: 'chk' }, dbl, t(' Çift (90° ikinci aile)'));
    const secPU = h('div', {}, h('div', { class: 'row' }, h('label', {}, scaleLbl, scale), h('label', {}, t('Açı (°)'), angle)));
    const secGrad = h('div', {},
      h('div', { class: 'row' }, h('label', {}, t('Gradyan'), gname), h('label', {}, t('Açı (°)'), gang)),
      h('div', { class: 'row' }, h('label', {}, t('1. renk'), c1), h('label', {}, t('2. renk'), c2), h('label', { class: 'chk' }, one, t(' Tek renk'))),
      h('div', { class: 'row' }, h('label', {}, t('Ton (tek renk: koyu ↔ açık)'), tint), h('label', { class: 'chk' }, cent, t(' Ortalanmış'))));
    const xyRow = h('div', { class: 'row' }, h('label', {}, t('Orijin X'), ox), h('label', {}, t('Orijin Y'), oy));
    const secOrigin = h('div', {}, h('label', {}, t('Desen orijini'), om), xyRow);
    const read = () => {
      S.kind = kind.value;
      if (pat.value === DRAWN && S.unknown) { S.patternName = S.unknown.name; S.patternObj = S.unknown; } else { S.patternName = pat.value; S.patternObj = null; }
      S.scale = +scale.value > 0 ? +scale.value : 1; S.angle = +angle.value || 0; S.double = dbl.checked;
      S.gradient = { name: gname.value, angle: +gang.value || 0, centered: cent.checked, one: one.checked, tint: +tint.value, color1: c1.value, color2: c2.value };
      S.originMode = om.value; S.origin = { x: +ox.value || 0, y: +oy.value || 0 };
      S.style = +style.value || 0; S.assoc = assoc.checked; S.separate = sep.checked;
    };
    const upd = () => {
      read();
      const k = S.kind;
      secPat.style.display = k === 'pattern' ? '' : 'none';
      secUser.style.display = k === 'user' ? '' : 'none';
      secPU.style.display = k === 'pattern' || k === 'user' ? '' : 'none';
      secGrad.style.display = k === 'gradient' ? '' : 'none';
      secOrigin.style.display = k === 'pattern' || k === 'user' ? '' : 'none';
      xyRow.style.display = om.value === 'xy' ? '' : 'none';
      scaleLbl.textContent = k === 'user' ? t('Çizgi aralığı') : t('Ölçek');
      c2.disabled = one.checked; tint.disabled = !one.checked;
      if (one.checked) c2.value = rgbArrToHex(tintColor(hexToRgbArr(c1.value), +tint.value));
      try { drawPatternPreview(cv, S); } catch { /* önizleme yok */ }
    };
    for (const el of [kind, pat, scale, angle, dbl, gname, c1, c2, one, tint, gang, cent, om, ox, oy, style, assoc, sep]) { el.addEventListener('input', upd); el.addEventListener('change', upd); }
    const ok = () => {
      read();
      const pu = S.kind === 'pattern' || S.kind === 'user';
      const bos = [[scale, scaleLbl.textContent, pu], [angle, t('Açı (°)'), pu], [gang, t('Açı (°)'), S.kind === 'gradient'], [ox, t('Orijin X'), pu && om.value === 'xy'], [oy, t('Orijin Y'), pu && om.value === 'xy']]
        .filter(([el, , gor]) => gor && sayi(el.value) == null).map(([, l]) => l);
      if (bos.length) { H.toast?.(t('Değer girilmedi: {alanlar}', { alanlar: bos.join(', ') }), true); return; }
      if (pu && pozitif(scale.value) == null) { H.toast?.(`${scaleLbl.textContent}: ${t('Sıfırdan büyük bir sayı girin')}`, true); return; } // 0 / eksi ölçek sessizce 1 yapılmaz
      if (S.kind === 'pattern' && !S.patternObj && !lookup(S.patternName)) { H.toast?.(t('Desen bulunamadı'), true); return; }
      const out = { ...S, pattern: S.kind === 'gradient' ? S.gradient.name : S.kind === 'solid' ? 'SOLID' : S.kind === 'user' ? '_USER' : S.patternName };
      resolve(out); close();
    };
    f.append(h('h2', {}, o.title || t('Tarama ve gradyan')),
      h('div', { style: 'display:flex;gap:12px;align-items:flex-start;flex-wrap:wrap' },
        h('div', { style: 'flex:1;min-width:260px' }, h('label', {}, t('Tür'), kind), secPat, secPU, secUser, secGrad, secOrigin,
          h('label', {}, t('Ada algılama'), style),
          h('div', { class: 'row' }, h('label', { class: 'chk', title: t('Sınır nesnesi değişince tarama güncellenir') }, assoc, t(' İlişkili')),
            h('label', { class: 'chk', title: o.edit ? t('Her dış sınır (adalarıyla) ayrı tarama olur') : t('Seçilen her sınır ayrı tarama olur') }, sep, t(' Ayrı taramalar')))),
        h('div', {}, cv, h('p', { class: 'muted', style: 'max-width:180px;font-size:11px' }, t('Önizleme ölçek 1, mm. DXF 2004 kaydında HATCH (desen çizgileri, gradyan 450–470) olarak yazılır.')))),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, o.ok || t('Tamam'))));
    upd();
  });
}

/** .PAT dosyası seçip kütüphaneye ekler. inch verilmezse (PATLOAD komutu) birim sorulur. */
async function loadPatFile({ inch } = {}) {
  const H = getHost();
  const file = await new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.pat,.PAT' });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, text: await f.text() }); };
    i.click();
  });
  if (!file) return null;
  if (inch === undefined) inch = await H.confirm?.(t('Desen birimi'), t('{name}: desen uzunlukları inç ise (acad.pat türü) 25,4 ile çarpılarak mm\'ye çevrilsin mi? (mm desenler için Vazgeç)', { name: file.name }), t('İnç → mm'));
  const r = addPatText(file.text, inch ? 25.4 : 1);
  const warn = lintPat(file.text);
  if (warn.length) msg(tn('.PAT uyumluluk uyarısı ({n}): {v}', warn.length, { v: warn.slice(0, 3).map((w) => w.msg).join(' · ') }));
  if (r.added.length) H.toast?.(tn('{n} desen yüklendi: {v}{v2}{v3}', r.added.length, { v: r.added.slice(0, 8).join(', '), v2: r.added.length > 8 ? '…' : '', v3: r.errors.length ? tn(' — {n} satır atlandı', r.errors.length) : '' }));
  else H.toast?.(t('Desen yüklenemedi{v}', { v: r.errors.length ? ': ' + r.errors[0].msg : '' }), true);
  return r;
}

// ================================================================ komutlar
registerHatchBuilder((ed, a) => buildHatches(ed, a));
registry.hatchLookup = lookup; // betikten HATCH: yüklenen .PAT desenleri (src/cmdscript2.js)
registerHatchBoundaryFilter((e) => isClosedBoundary(e)); // + ELLIPSE (tam), kapalı SPLINE, ucu başına değen polyline

let nextKind = null; // GRADIENT komutu: başlattığı TARA aracı gradyan türünde çalışır (önizleme ve iletişim kutusu)
/** GRADIENT'in başlattığı aracın türü; okununca silinir (iptal edilen komuttan sonraki TARA'ya taşmaz) */
export function takePendingKind() { const k = nextKind; nextKind = null; return k; }
registerCommand(['GRADIENT', 'GD', 'GRADYAN'], 'gradient');
registerAction('gradient', (ed) => {
  nextKind = 'gradient';
  // TARA eylemi (hatch3) doğrudan: paftada da çalışır, eylem kaydedicide ikinci bir komut satırı oluşmaz
  try { if (registry.actions.hatch) registry.actions.hatch(ed, ed.app); else ed.run('HATCH'); } finally { nextKind = null; }
});

registerCommand(['HATCHEDIT', 'HE', 'TARADUZENLE', 'TARADÜZENLE'], 'hatchedit');
registerTool('hatchedit', (ed) => {
  const pre = [...ed.sel].filter((id) => ed.doc.items.get(id)?.e?.type === 'HATCH');
  if (pre.length) {
    const tool = { prompt: t('TARAMA DÜZENLE'), finish() { ed.finishTool(); } };
    queueMicrotask(() => { if (ed.tool === tool) ed.finishTool(); hatchEdit(ed, pre); }); // araç açık kalmaz (tıklayarak seçimdeki gibi)
    return tool;
  }
  return {
    picking: true,
    prompt: t('TARAMA DÜZENLE — Tarama nesnesini seçin'),
    onPoint(p) {
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => it?.e?.type === 'HATCH');
      if (id == null) { ed.app.message(t('Tarama bulunamadı'), true); return; }
      ed.finishTool();
      hatchEdit(ed, [id]);
    },
    finish() { ed.finishTool(); },
  };
});

/** HATCHEDIT iletişim kutusunun açılış değerleri; taramada olmayan alanlar (dolu taramanın ölçeği …) kutuda görünen varsayılanlardır */
export function hatchEditInit(e) {
  const cur = hatchSettingsOf(e, [userPatterns, LIBRARY_PATTERNS]), d = defaults(), o = cur.origin || { x: 0, y: 0 };
  return { ...d, ...cur, gradient: { ...d.gradient, ...cur.gradient }, patternObj: cur.kind === 'pattern' ? cur.drawn || null : null, originMode: 'current', origin: e.extrusionDirection?.z < -0.5 ? { x: o.x ? -o.x : 0, y: o.y } : o, separate: false };
}

const editable = (doc, it) => it?.e?.type === 'HATCH' && doc.isVisible(it) && !doc.isLocked(it);
/** HATCHEDIT uygulaması: seçili taramalar (ilk taramanın ayarlarıyla açılır, hepsine uygulanır) */
export async function hatchEdit(ed, ids) {
  const doc = ed.doc;
  const all = ids.map((id) => doc.items.get(id)).filter((it) => it?.e?.type === 'HATCH'), its = all.filter((it) => editable(doc, it));
  const locked = all.filter((it) => doc.isLocked(it)).length;
  if (!its.length) { if (locked) msg(tn('{n} nesne kilitli katmanda', locked), true); return; }
  ed.sel.clear(); for (const it of its) ed.sel.add(it.id); ed.selectionChanged();
  const init = hatchEditInit(its[0].e);
  const S = await hatchDialog(init, { title: t('Taramayı düzenle{v}', { v: its.length > 1 ? ` (${its.length})` : '' }), ok: t('Uygula'), edit: true });
  if (!S || doc !== ed.doc) return;
  applyHatchEdits(ed, its, S, init, locked);
}

/**
 * Birden çok tarama düzenlenirken yalnız iletişim kutusunda DEĞİŞTİRİLEN ayarlar öteki taramalara geçer; farklı desen,
 * ölçek, renk ya da orijinleri ilk seçilenin değerleriyle ezilmez.
 */
export function mergeHatchEdit(S, init, e) {
  const own = hatchSettingsOf(e, [userPatterns, LIBRARY_PATTERNS]), eq = (p, q) => JSON.stringify(p) === JSON.stringify(q);
  const same = (k) => (typeof S[k] === 'number' ? Math.abs(S[k] - (init[k] ?? NaN)) <= 1e-9 * Math.max(1, Math.abs(S[k])) : eq(S[k], init[k]));
  const patKept = S.kind === init.kind && (S.kind !== 'pattern' || (!!S.patternObj === !!init.patternObj && S.patternName === (init.patternObj?.name ?? init.patternName)));
  const out = { ...S, originMode: S.originMode, separate: S.separate };
  if (patKept) { out.kind = own.kind; out.patternName = own.patternName; out.patternObj = own.kind === 'pattern' ? own.drawn || null : null; }
  if (out.kind === own.kind) {
    for (const k of ['scale', 'angle', 'double']) if (own[k] != null && (init[k] == null || same(k))) out[k] = own[k];
    if (own.kind === 'gradient') { // gradyanda da yalnız değişen alt alanlar
      out.gradient = { ...own.gradient };
      for (const k of Object.keys(S.gradient || {})) if (init.gradient && !eq(S.gradient[k], init.gradient[k])) out.gradient[k] = S.gradient[k];
    }
  } else for (const k of ['scale', 'angle']) if (patKept || out[k] == null) out[k] = own[k] ?? S[k];
  for (const k of ['style', 'assoc']) if (same(k)) out[k] = own[k];
  return out;
}

/** Birden fazla tarama ayrılırken ekleme yerlerini çizim sırasına göre hesapla. */
export function applyHatchEdits(ed, its, S0, init = null, locked = 0) { // locked: kilitli katmanda olduğu için atlanan
  const doc = ed.doc;
  const positions = new Map(doc.order.map((id, index) => [id, index]));
  const changes = [];
  let added = 0;
  let sepN = 0, reN = 0, reFail = 0;
  let count = 0;
  for (const it of its.filter((x) => doc.items.get(x.id) === x && editable(doc, x)).sort((a, b) => positions.get(a.id) - positions.get(b.id))) {
    count++;
    const S = init && it !== its[0] ? mergeHatchEdit(S0, init, it.e) : S0;
    let after = editedHatch(it.e, S, doc, it.id);
    if (S.assoc && !after._hassoc && !after._hsrc) {
      const a = reassociate(doc, it);
      if (a) { after._hassoc = a; after.associativity = 1; reN++; } else { after.associativity = 0; reFail++; }
    }
    const source = S.separate && after._hsrc && !after._hassoc ? deriveAssoc(doc, { id: it.id, e: after }) : null;
    const parts = S.separate ? separateHatch(source || after) : null;
    if (parts) {
      // İlk parça kimliğini ve sırasını korur. Diğerleri aynı konumda, hemen üstünde yer alır.
      const [first, ...rest] = parts;
      first.uid = it.e.uid;
      if (it.e.handle) first.handle = it.e.handle;
      changes.push({ id: it.id, before: clone(it.e), after: first, _hatchBoundary: true });
      const index = positions.get(it.id) + 1 + added;
      rest.forEach((p, i) => changes.push({ id: newId(), before: null, after: p, index: index + i, splitFrom: it.id }));
      added += rest.length;
      sepN++;
    } else changes.push({ id: it.id, before: clone(it.e), after, _hatchBoundary: after.hatchStyle !== +it.e.hatchStyle });
  }
  if (!count) return;
  doc.commit(t('Tarama düzenle{v}', { v: S0.separate ? t(' (ayrı)') : '' }), changes);
  remember(S0);
  ed.sel.clear(); ed.selectionChanged();
  msg(tn('{n} tarama düzenlendi{v}{v2}{v3}', count, { v: sepN ? tn(' — {sepN} tarama ayrı taramalara bölündü', sepN, { sepN }) : '', v2: reN ? tn(' — {reN} tarama yeniden ilişkilendirildi', reN, { reN }) : '', v3: reFail ? tn(' — {reFail} taramanın sınır nesneleri bulunamadı (ilişkisiz kaldı)', reFail, { reFail }) : '' }) + (locked ? ' · ' + tn('{n} nesne kilitli katmanda', locked) : ''));
}

// ---------------- yol boyunca tarama ----------------
registerCommand(['HATCHPATH', 'TARAYOL', 'YOLTARA', 'YOLBOYUNCATARA'], 'hatchpath');
const PATH_TYPES = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D', 'ELLIPSE', 'SPLINE'];
const pathState = { width: null, just: 'C' };
const JUST_LABEL = { C: t('Orta'), L: t('Sol'), R: t('Sağ') };
registerTool('hatchpath', (ed) => {
  if (!(pathState.width > 0)) pathState.width = +((40 / (ed.r?.view?.s || 1))).toPrecision(2) || 1;
  const tool = {
    picking: () => tool.phase === 'pick',
    phase: 'pick', made: 0,
    prompt: '',
    refresh() {
      tool.prompt = tool.phase === 'width' ? t('Şerit genişliği <{width}>:', { width: fmtNum(pathState.width) })
        : t('YOL BOYUNCA TARAMA (genişlik {width}, hizalama {v}) — Yol nesnesini seçin <Bitir> · G/W=Genişlik H/J=Hizalama (O/C, S/L, SA/R)', { width: fmtNum(pathState.width), v: JUST_LABEL[pathState.just] });
      ed.setPrompt(tool.prompt);
    },
    onValue(s) {
      const v = s.trim().toUpperCase();
      if (tool.phase === 'width') {
        const x = parseNum(v);
        if (!(x > 0)) { ed.app.message(t('Sıfırdan büyük genişlik girin'), true); return true; }
        pathState.width = x; tool.phase = 'pick'; tool.refresh(); return true;
      }
      if (v === 'G' || v === 'W') { tool.phase = 'width'; tool.refresh(); return true; }
      const wm = /^[GW]\s*([\d.,]+)$/.exec(v);
      if (wm) { const x = parseNum(wm[1]); if (x > 0) { pathState.width = x; tool.refresh(); return true; } }
      if (v === 'H' || v === 'J') { pathState.just = pathState.just === 'C' ? 'L' : pathState.just === 'L' ? 'R' : 'C'; tool.refresh(); return true; }
      const jm = { O: 'C', C: 'C', ORTA: 'C', S: 'L', L: 'L', SOL: 'L', SA: 'R', R: 'R', SAG: 'R', 'SAĞ': 'R' }[v];
      if (jm) { pathState.just = jm; tool.refresh(); return true; }
      return false;
    },
    async onPoint(p) {
      if (tool.phase !== 'pick' || tool.busy) return;
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => PATH_TYPES.includes(it?.e?.type));
      if (id == null) { ed.app.message(t('Yol nesnesi bulunamadı (çizgi, yay, polyline, daire, elips, spline)'), true); return; }
      const src = ed.doc.items.get(id).e;
      const paths = stripPaths(src, pathState.width, pathState.just);
      if (!paths?.length) { ed.app.message(t('Bu yol için şerit kurulamadı'), true); return; }
      tool.busy = true;
      let S;
      try { S = tool.settings || await hatchDialog({ ...defaults(), separate: false }, { title: t('Yol boyunca tarama — desen'), ok: t('Tara') }); } finally { tool.busy = false; }
      if (!S) { tool.refresh(); return; }
      tool.settings = S; // aynı komutta sonraki yollar aynı ayarlarla
      const e = { ...ed.newEntityProps(), ...fieldsFor(S, paths) };
      if (S.assoc && src.uid) e._hassoc = { v: 1, p: src.uid, w: pathState.width, j: pathState.just };
      else e.associativity = 0;
      ed.doc.addEntities(t('Yol boyunca tarama'), [e]);
      remember(S);
      tool.made++;
      ed.app.message(t('Yol boyunca tarama eklendi ({width} genişlik){v}', { width: fmtNum(pathState.width), v: e._hassoc ? t(' — yola ilişkili') : '' }));
      tool.refresh();
    },
    finish() { ed.finishTool(tool.made ? tn('{made} şerit tarama eklendi', tool.made, { made: tool.made }) : undefined); },
  };
  tool.refresh();
  return tool;
});

// ---------------- .PAT kütüphanesi ----------------
registerCommand(['PATLOAD', 'DESENYUKLE', 'DESENYÜKLE'], 'patload');
registerAction('patload', () => { loadPatFile(); });
registerCommand(['PATSAVE', 'DESENKAYDET'], 'patsave');
registerAction('patsave', async () => {
  const H = getHost();
  const text = userPatterns.size ? formatPat([...userPatterns.values()]) : formatPat([...BUILTIN_PATTERNS.values()]) + LIBRARY_PAT;
  await H.saveBlob(userPatterns.size ? 'voltcad-kullanici.pat' : 'voltcad.pat', text, 'text/plain', [{ name: t('Tarama deseni'), extensions: ['pat'] }]);
});
registerMenuItem({ label: t('Tarama / gradyan…'), kbd: 'HATCH', run: () => getHost().editor.run('HATCH') });
registerMenuItem({ label: t('Taramayı düzenle'), kbd: 'HATCHEDIT', run: () => getHost().editor.run('HATCHEDIT') });
registerMenuItem({ label: t('Yol boyunca tarama'), kbd: 'HATCHPATH', run: () => getHost().editor.run('HATCHPATH') });
registerMenuItem({ label: t('.PAT desen yükle…'), kbd: 'PATLOAD', run: () => loadPatFile() });

// ================================================================ ilişkili tarama kancaları
registerTxHook({
  before: (doc, changes) => { adoptSources(doc, changes); assocBeforeCommit(doc, changes); }, // AutoCAD ilişkisi → VoltCAD ilişkisi
  after: (doc, changes) => assocAfterCommit(doc, changes, {
    find: (d, x, y, o) => findRegionAt(d, x, y, o),
    onLost: (n, reasons) => msg(tn('{n} taramanın ilişkisi kaldırıldı ({v})', n, { v: [...new Set(reasons)].join(', ') })),
  }),
});

// DXF 2004: ilişki kaydı ve desen orijini VOLTCAD XDATA'sında (AutoCAD ilişkisi 71 / 97 / 330: hatchSourceFinalizer)
registerDxfFinalizer(hatchSourceFinalizer);
ASSOC_XKEYS.forEach((key, k) => registerXdataField({ key, label: t('İlişkili tarama'), get: (e) => assocXdataPart(e, k), set: (e, v) => assocXdataSet(e, k, v) }));
registerXdataField({
  key: '_hatchOpt', label: t('Tarama orijini'),
  get: (e) => (e?.type === 'HATCH' && (e._hatchOrigin || e.patternDouble) ? JSON.stringify({ ...(e._hatchOrigin ? { o: [e._hatchOrigin.x, e._hatchOrigin.y] } : {}), ...(e.patternDouble ? { d: 1 } : {}) }) : undefined),
  set: (e, v) => { try { const o = JSON.parse(v); if (Array.isArray(o.o) && o.o.every(Number.isFinite)) e._hatchOrigin = { x: o.o[0], y: o.o[1] }; if (o.d) e.patternDouble = true; } catch { /* yok say */ } },
});

// ================================================================ arayüz kurulumu
registerInit((H) => {
  const app = H.app;
  if (!app) return;
  // HATCH iletişim kutusu: genişletilmiş (desen kütüphanesi, gradyan, orijin, ada, ilişki)
  app.askHatch = async ({ scale, kind } = {}) => {
    const d = currentHatchSettings({ scale, kind });
    return hatchDialog(d, { title: d.kind === 'gradient' ? t('Gradyan dolgu') : t('Tarama ve gradyan'), ok: t('Tara') });
  };
  // çift tık: tarama → HATCHEDIT
  const prevEdit = app.editEntity;
  app.editEntity = (id) => {
    const it = H.editor?.doc?.items.get(id);
    if (it?.e?.type === 'HATCH') return hatchEdit(H.editor, [id]);
    return prevEdit?.(id);
  };
  // HATCH istem seçenekleri: AS (ilişkili), AD (ada algılama); diğerleri (T boşluk toleransı) önceki işleyiciye
  const prev = registry.toolOptions?.hatch;
  const hint = (ed, tool) => t(' · AS=İlişkili ({assoc}) AD=Ada ({island}){more}', { assoc: getSysvar('HPASSOC', 1) ? t('Evet') : t('Hayır'), island: [t('Normal'), t('Dış'), t('Yok say')][getSysvar('HPISLANDDETECTION', 1)], more: prev?.hint?.(ed, tool) ?? '' }) + t(' · S=Nesne seç');
  registry.toolOptions.hatch = {
    hint,
    onValue: (ed, s, tool) => {
      const v = String(s).trim().toUpperCase();
      if (v === 'AS') { setSysvar('HPASSOC', getSysvar('HPASSOC', 1) ? 0 : 1); ed.app.message(t('İlişkili tarama: {v}', { v: getSysvar('HPASSOC') ? t('Evet') : t('Hayır') })); repaint(ed, tool, prev); return true; }
      if (v === 'AD') { setSysvar('HPISLANDDETECTION', (getSysvar('HPISLANDDETECTION', 1) + 1) % 3); ed.app.message(t('Ada algılama: {v}', { v: STYLE_LABELS[getSysvar('HPISLANDDETECTION')] })); repaint(ed, tool, prev); return true; }
      return !!prev?.onValue?.(ed, s, tool);
    },
    onEnter: (ed, tool) => !!prev?.onEnter?.(ed, tool),
  };
});
function repaint(ed, tool, prev) {
  if (tool.refresh) { tool.refresh(); return; }
  const base = String(tool.prompt || '').split(' · AS=')[0];
  ed.setPrompt(base + (registry.toolOptions.hatch?.hint?.(ed, tool) ?? ''));
  void prev;
}

export { remember as rememberHatchSettings };

export const _test = { normalizeRes, defaults, remember, dropAssoc, pathPline, prefs };
