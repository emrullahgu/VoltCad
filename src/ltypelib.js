// R6 — Çizgi tipi kitaplığı: .lin okuma / yazma, yerleşik tanımlar, silme ve yeniden adlandırma denetimi. DOM yok.
// Arayüz: src/ext/linetypes.js · çizim ve DXF: src/textltype.js · ayrıntı: docs/features/textltype.md
//
// Yerleşik tanımlar bu proje için yazılmıştır (oranlar ISO 128 çizgi öğelerinden: nokta ≤ 0,5d, kısa çizgi 6d, çizgi 12d,
// uzun çizgi 24d, boşluk 3d); başka programın .lin dosyası içerilmez. Kullanıcı kendi .lin dosyasını yükler.
import { t } from './i18n.js';
import { validateName } from './layerstates.js';
import { DEFAULT_LTYPES } from './document.js';

const R2D = 180 / Math.PI;
const up = (s) => String(s ?? '').trim().toUpperCase();
export const RESERVED = new Set(['BYLAYER', 'BYBLOCK', 'CONTINUOUS']);
const total = (p) => p.reduce((s, v) => s + Math.abs(v), 0);
const fmt = (v) => String(+(+v).toFixed(8));

// ------------------------------------------------------------------ .lin ayrıştırma
/** Virgülle ayırır; köşeli ayraç ve tırnak içi bölünmez */
function split(s) {
  const out = []; let cur = '', q = false, d = 0;
  for (const c of s) {
    if (c === '"') q = !q; else if (!q && c === '[') d++; else if (!q && c === ']') d--;
    if (c === ',' && !q && d <= 0) { out.push(cur.trim()); cur = ''; } else cur += c;
  }
  if (cur.trim() || s.trim().endsWith(',')) out.push(cur.trim());
  return out;
}
/** Açı: derece (varsayılan), sonda r radyan, g grad → radyan */
function angle(v) {
  const m = String(v).trim().match(/^([-+]?[\d.]+(?:e[-+]?\d+)?)\s*([drg]?)$/i);
  if (!m || !Number.isFinite(+m[1])) return NaN;
  const u = m[2].toLowerCase();
  return u === 'r' ? +m[1] : u === 'g' ? +m[1] * Math.PI / 200 : +m[1] / R2D;
}
/** ["metin",STİL,S=,R=,X=,Y=] → gömülü yazı öğesi; [ŞEKİL,dosya.shx,…] → {shape: ad} */
function embedded(src) {
  const p = split(src.slice(1, -1));
  const isText = p[0]?.startsWith('"');
  const o = { s: 1, r: 0, x: 0, y: 0, flag: isText ? 2 : 4 };
  if (isText) { o.text = p[0].replace(/^"|"$/g, ''); if (p[1] && !p[1].includes('=')) o.style = p[1]; } else { o.shapeName = p[0]; o.file = p[1] || ''; }
  for (const x of p.slice(1)) {
    const m = x.match(/^([SRAUXY])\s*=\s*(.+)$/i);
    if (!m) continue;
    const k = m[1].toUpperCase(), v = k === 'S' || k === 'X' || k === 'Y' ? Number(m[2]) : angle(m[2]);
    if (!Number.isFinite(v)) throw new Error(t('Geçersiz sayı: {v}', { v: m[2] }));
    if (k === 'S') o.s = v; else if (k === 'X') o.x = v; else if (k === 'Y') o.y = v; else { o.r = v; if (k === 'A') o.flag |= 1; } // U (okunur yön) göreli dönüş sayılır
  }
  return o;
}
/**
 * Desen satırı ("A,12,-3,["AG",STANDARD,S=2,X=-1,Y=-1],-6") → {pattern, total, elems?, shapes: [düşürülen şekil adları]}.
 * Hatalı desende Error. Sürekli çizgi deseni ("A") boş desen verir.
 */
export function parsePattern(line) {
  const p = split(String(line ?? ''));
  if (up(p[0]) !== 'A') throw new Error(t('Desen "A," ile başlamalı.'));
  const els = [], shapes = [];
  for (const x of p.slice(1)) {
    if (!x) continue;
    if (x.startsWith('[')) {
      if (!x.endsWith(']')) throw new Error(t('Köşeli ayraç kapanmamış.'));
      const e = embedded(x), host = els.at(-1);
      if (!host) throw new Error(t('Gömülü yazıdan önce bir uzunluk olmalı.'));
      if (e.flag & 4) { shapes.push(e.shapeName); continue; } // şekil adı SHX dosyası olmadan numaraya çevrilemez
      if (host.flag & 2) { els.push({ len: 0, ...e, flag: e.flag, len0: true }); continue; }
      const { len } = host; Object.assign(host, e, { len });
      continue;
    }
    const v = Number(x);
    if (!Number.isFinite(v)) throw new Error(t('Geçersiz sayı: {v}', { v: x }));
    els.push({ len: v, flag: 0 });
  }
  if (els.some((e) => e.len0)) throw new Error(t('Bir uzunluktan sonra yalnız bir gömülü yazı olabilir.'));
  const pattern = els.map((e) => e.len);
  if (pattern.length && !(total(pattern) > 0)) throw new Error(t('Desen uzunluğu sıfır olamaz.'));
  if (pattern.length && !pattern.some((v) => v >= 0)) throw new Error(t('Desende en az bir çizgi ya da nokta olmalı.'));
  if (pattern.length > 12) throw new Error(t('Desende en çok 12 uzunluk olabilir.')); // DWG sınırı
  const out = { pattern, total: total(pattern), shapes };
  if (els.some((e) => e.flag & 2)) out.elems = els.map((e) => (e.flag & 2 ? { len: e.len, flag: e.flag, shape: 0, s: e.s, r: e.r, x: e.x, y: e.y, text: e.text, ...(e.style ? { style: e.style } : {}) } : { len: e.len, flag: 0 }));
  return out;
}

/** .lin metni → {defs: [{name, desc, pattern, total, elems?}], errors: [{line, name, message}], shapes: Map(ad → düşen şekiller)} */
export function parseLin(text) {
  const defs = [], errors = [], shapes = new Map();
  let cur = null;
  const lines = String(text ?? '').replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  lines.forEach((raw, i) => {
    const s = raw.trim();
    if (!s || s.startsWith(';')) return;
    if (s.startsWith('*')) {
      if (cur) errors.push({ line: cur.line, name: cur.name, message: t('Desen satırı eksik.') });
      const k = s.indexOf(',');
      cur = { name: (k < 0 ? s.slice(1) : s.slice(1, k)).trim(), desc: k < 0 ? '' : s.slice(k + 1).trim(), line: i + 1 };
      return;
    }
    if (!cur) return;
    const { name, desc } = cur; cur = null;
    try {
      const bad = validateName(name);
      if (bad) throw new Error(bad);
      if (RESERVED.has(up(name))) return;
      const p = parsePattern(s);
      if (p.shapes.length) shapes.set(up(name), p.shapes);
      if (!p.pattern.length) return; // sürekli çizgi
      const def = { name, pattern: p.pattern, total: p.total, desc };
      if (p.elems) def.elems = p.elems;
      const j = defs.findIndex((d) => up(d.name) === up(name));
      if (j >= 0) defs[j] = def; else defs.push(def);
    } catch (err) { errors.push({ line: i + 1, name, message: err.message }); }
  });
  if (cur) errors.push({ line: cur.line, name: cur.name, message: t('Desen satırı eksik.') });
  return { defs, errors, shapes };
}

/** Tanımın desen satırı (.lin) */
export function patternLine(def) {
  const els = def.elems?.length === def.pattern.length ? def.elems : def.pattern.map((len) => ({ len, flag: 0 }));
  const out = ['A'];
  for (const e of els) {
    out.push(fmt(e.len));
    if (e.flag & 2 && e.text) out.push(`["${String(e.text).replace(/"/g, "'")}",${e.style || 'STANDARD'},S=${fmt(e.s || 1)},${e.flag & 1 ? 'A' : 'R'}=${fmt((e.r || 0) * R2D)},X=${fmt(e.x || 0)},Y=${fmt(e.y || 0)}]`);
  }
  return out.join(',');
}
/** Tanımlar → .lin metni */
export const toLin = (defs) => defs.map((d) => `*${d.name},${String(d.desc || '').replace(/[\r\n]+/g, ' ')}\r\n${patternLine(d)}\r\n`).join('');

// ------------------------------------------------------------------ yerleşik kitaplık
const mk = (name, desc, pattern, elems) => ({ name, desc, pattern, total: total(pattern), ...(elems ? { elems } : {}) });
/** Kesik çizgi arasında yazı: ———— AG ———— (yazı yüksekliği 3, STANDARD stil) */
function labelled(name, text, desc) {
  const h = 3, w = text.length * h * 0.95, gap = w + 2 * h * 0.5; // iki yanda yarım yazı yüksekliği boşluk
  return mk(name, `${desc} ———— ${text} ————`, [24, -gap], [{ len: 24, flag: 2, shape: 0, s: h, r: 0, x: h * 0.5, y: -h / 2, text }, { len: -gap, flag: 0 }]);
}
const scaled = (n, k) => DEFAULT_LTYPES[n].map((v) => v * k);
let LIB = null;
/** Yüklenebilir yerleşik çizgi tipleri. grup: standart (çizimle gelenlerin ½ ve 2 katları), iso, tesisat */
export function builtinLtypes() {
  if (LIB) return LIB;
  const D = 12, LD = 24, S = 6, G = -3, O = 0;
  const names = Object.keys(DEFAULT_LTYPES);
  LIB = [
    ...names.map((n) => ({ group: 'std', ...mk(n, '', scaled(n, 1)) })),
    ...names.flatMap((n) => [{ group: 'std', ...mk(n + '2', t('{name}, yarım ölçek', { name: n }), scaled(n, 0.5)) }, { group: 'std', ...mk(n + 'X2', t('{name}, iki kat ölçek', { name: n }), scaled(n, 2)) }]),
    ...[
      ['ISO_02', t('Kesik çizgi'), [D, G]], ['ISO_03', t('Aralıklı kesik çizgi'), [D, -18]], ['ISO_04', t('Uzun çizgi, nokta'), [LD, G, O, G]], ['ISO_05', t('Uzun çizgi, iki nokta'), [LD, G, O, G, O, G]],
      ['ISO_06', t('Uzun çizgi, üç nokta'), [LD, G, O, G, O, G, O, G]], ['ISO_07', t('Noktalı çizgi'), [O, G]], ['ISO_08', t('Uzun çizgi, kısa çizgi'), [LD, G, S, G]], ['ISO_09', t('Uzun çizgi, iki kısa çizgi'), [LD, G, S, G, S, G]],
      ['ISO_10', t('Çizgi, nokta'), [D, G, O, G]], ['ISO_11', t('İki çizgi, nokta'), [D, G, D, G, O, G]], ['ISO_12', t('Çizgi, iki nokta'), [D, G, O, G, O, G]], ['ISO_13', t('İki çizgi, iki nokta'), [D, G, D, G, O, G, O, G]],
      ['ISO_14', t('Çizgi, üç nokta'), [D, G, O, G, O, G, O, G]], ['ISO_15', t('İki çizgi, üç nokta'), [D, G, D, G, O, G, O, G, O, G]],
    ].map(([n, d, p]) => ({ group: 'iso', ...mk(n, `ISO 128 — ${d}`, p) })),
    ...[
      ['HAT_AG', 'AG', t('Alçak gerilim hattı')], ['HAT_OG', 'OG', t('Orta gerilim hattı')], ['HAT_YG', 'YG', t('Yüksek gerilim hattı')], ['HAT_TOPRAK', 'PE', t('Topraklama iletkeni')],
      ['HAT_DATA', 'DATA', t('Veri hattı')], ['HAT_TEL', 'TEL', t('Telefon hattı')], ['HAT_FIBER', 'FO', t('Fiber optik hat')], ['HAT_TV', 'TV', t('TV hattı')], ['HAT_CCTV', 'CCTV', t('Kamera hattı')], ['HAT_YANGIN', 'YA', t('Yangın algılama hattı')],
      ['HAT_SU', 'S', t('Temiz su hattı')], ['HAT_PISSU', 'PS', t('Pis su hattı')], ['HAT_GAZ', 'G', t('Doğal gaz hattı')], ['CIT', 'X', t('Tel çit')],
    ].map(([n, x, d]) => ({ group: 'util', ...labelled(n, x, d) })),
  ];
  return LIB;
}
export const cleanDef = ({ group, ...d }) => structuredClone(d);

// ------------------------------------------------------------------ belge işlemleri
/** Çizgi tiplerinin kullanım sayısı: Map(AD → n). Nesneler, katmanlar, bloklar, paftalar, pencere geçersiz kılmaları, katman durumları, CELTYPE */
export function ltypeUsage(doc) {
  const m = new Map();
  const add = (n) => { const k = up(n); if (k && !RESERVED.has(k)) m.set(k, (m.get(k) || 0) + 1); };
  const ent = (e) => { add(e?.lineType); for (const x of e?._mls?.els || []) add(x?.lt); for (const a of e?.attribs || []) add(a.lineType); };
  for (const it of doc.items.values()) ent(it.e);
  for (const b of doc.blocks.values()) for (const e of b.entities || []) ent(e);
  for (const L of doc.layouts || []) {
    if (L._doc) for (const it of L._doc.items.values()) ent(it.e); else for (const e of L.entities || []) ent(e);
    for (const v of L.viewports || []) { ent(v); for (const o of Object.values(v.layerOvr || {})) add(o?.lt); }
  }
  for (const L of doc.layers.values()) add(L.lt);
  if (doc.layerStates instanceof Map) for (const s of doc.layerStates.values()) for (const L of s.layers) add(L.lt);
  add(doc.header?.CELTYPE);
  return m;
}
/** Silinemiyorsa neden | null */
export function ltypeBlocker(doc, name, usage = ltypeUsage(doc)) {
  const k = up(name);
  if (RESERVED.has(k)) return t('{name} çizgi tipi değiştirilemez.', { name });
  if (!doc.ltypes.has(k)) return t('Çizgi tipi çizimde yok: {c}', { c: name });
  if (k.includes('|')) return t('Dış referansa bağlı çizgi tipi değiştirilemez: {name}', { name });
  if (usage.has(k)) return t('"{name}" çizgi tipi kullanılıyor.', { name });
  return null;
}
/** Tanımları çizime ekler. replace: aynı adlı tanım yenilenir. → {added: [AD], replaced: [AD], kept: [AD]} */
export function addLtypes(doc, defs, { replace = false } = {}) {
  const r = { added: [], replaced: [], kept: [] };
  for (const d of defs) {
    const k = up(d.name);
    if (RESERVED.has(k)) continue;
    const old = doc.ltypes.get(k), same = old && JSON.stringify([old.pattern, old.elems || null]) === JSON.stringify([d.pattern, d.elems || null]);
    if (old && (same || !replace)) { r.kept.push(k); continue; }
    doc.ltypes.set(k, { ...cleanDef(d), name: k });
    (old ? r.replaced : r.added).push(k);
  }
  return r;
}
