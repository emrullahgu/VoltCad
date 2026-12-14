// Şema ağı denetimi: schemnet + klemens + kablo + tel numarası bulguları tek kural paketinde (src/rules.js) — saf mantık.
// MESAJLAR paletinde "schemnet" paketi olarak görünür. Belge: docs/features/schemnet.md
import { buildSchemNet, netFindings, CODES as NET, CLAUSE as NET_CLAUSE } from './schemnet.js';
import { collectStrips, terminalFindings, terminalRows, CODES as KLM } from './terminals.js';
import { collectCables, cableUsage, cableFindings, cableIndex, cableRows, coreRows, CODES as KBL } from './cables.js';
import { wireFindings, wireRows, CODES as TEL } from './wirenum.js';
import { findingRefs, fnTag, potKey } from './schemnet.js'; // d3c/eplanrules
import { getTag } from './devtag.js'; // d3c/eplanrules
import ERC_DEFAULT from './rules/erc-matrix.json' with { type: 'json' }; // d3c/eplanrules
import { t } from './i18n.js';

/**
 * Tüm şema verisi tek geçişte: ağ, kablolar, damar kullanımı, klemens dizileri.
 * @param {object} doc model belgesi
 * @param {{lookup?, settings?, fns?}} o lookup: katalog (kablo KATALOG özniteliği)
 */
export function schemModel(doc, o = {}) {
  const sn = buildSchemNet(doc, o);
  const cables = collectCables(doc, { lookup: o.lookup });
  const usage = cableUsage(sn, cables);
  const idx = cableIndex(cables);
  const cableOf = (w) => {
    if (!w.data?.cable) return null;
    const c = idx.resolve(w.data.cable);
    return { cable: c ? c.full || c.dt || c.key : `?${w.data.cable}`, core: String(w.data.core ?? ''), def: c };
  };
  const strips = collectStrips(sn, { cableOf });
  return { sn, cables, usage, idx, cableOf, strips };
}

/** Rapor satırları: {terminals, cables, cablecores, wires} */
export function schemRows(M) {
  return {
    terminals: terminalRows(M.strips),
    cables: cableRows(M.sn, M.cables, M.usage, M.sn.pattern),
    cablecores: coreRows(M.sn, M.cables, M.usage),
    wires: wireRows(M.sn, { cableOf: M.cableOf }),
  };
}

/** Tüm ham bulgular */
export function schemFindings(doc, o = {}) {
  const M = o.model || schemModel(doc, o);
  return [...netFindings(M.sn), ...terminalFindings(M.strips, M.sn), ...cableFindings(M.sn, M.cables, M.usage), ...wireFindings(M.sn)];
}

const cache = new WeakMap();
const modelCache = new WeakMap(); // d3c/eplanrules: aynı denetimde şema ağı bir kez kurulur (schemnet + erc paketleri)
let lookupFn = null;
/** Kural paketinin kullanacağı katalog (src/ext/schemnet.js atar) */
export function setCatalogLookup(fn) { lookupFn = typeof fn === 'function' ? fn : null; }
const findingsFor = (ctx) => {
  if (!ctx?.doc) return [];
  if (!cache.has(ctx)) {
    let r = [];
    try { r = schemFindings(ctx.doc, { lookup: lookupFn, model: modelFor(ctx) }); } catch (err) { ctx.errors?.push?.({ pack: 'schemnet', rule: null, message: String(err?.message || err) }); }
    cache.set(ctx, r);
  }
  return cache.get(ctx);
};
/** Bağlamın şema modeli (önbellekli; hata olursa istisna atar) */
function modelFor(ctx) {
  if (!modelCache.has(ctx)) modelCache.set(ctx, schemModel(ctx.doc, { lookup: lookupFn }));
  return modelCache.get(ctx);
}
export const ALL_CODES = [...Object.values(NET), ...Object.values(KLM), ...Object.values(KBL), ...Object.values(TEL)];
/** Kural paketi (src/rules.js registerPack) */
export const SCHEMNET_PACK = {
  id: 'schemnet', name: t('Şema bağlantıları, klemens, kablo ve tel numaraları'), version: '1', source: 'schem',
  desc: t('Açık uçlar, boşta tel uçları, kısa devre (farklı potansiyeller), yeşil-sarı renk kuralı, klemens köprüleri, fiş pinleri, kablo damarları ve tel numaraları'),
  rules: ALL_CODES.map((C) => ({
    code: C.code, scope: 'project', severity: C.severity, title: C.title, clause: C.clause || NET_CLAUSE, fix: C.fix, fixCmd: C.fixCmd || null,
    check: (t, ctx) => findingsFor(ctx).filter((f) => f.code === C.code),
  })),
};

// ---- d3c/eplanrules: ERC uç tipi matrisi (SEMADENETIM) ----
// Elektriksel kural denetimi (ERC): her işlev ucunun bir tipi vardır (giriş, çıkış, pasif, besleme girişi / çıkışı …). Aynı
// sinyaldeki (tel ve doğrudan dokunan uçlar; cihaz içinden geçmez) uç tipi çiftleri matrise bakılarak değerlendirilir
// (ör. iki itme-çekme çıkış → ERC.CIKISCIKIS). Girişler ve besleme girişleri potansiyel düzeyinde "sürülüyor mu" diye denetlenir
// (çıkış / besleme çıkışı ucu ya da potansiyel tanım noktası). Fikir: KiCad ERC pin tipi matrisi (GPL-2+; yalnız fikir, kod ve
// tablo alınmadı). Varsayılan tablo src/rules/erc-matrix.json; proje değişiklikleri doc.vcErc = {matrix: {'OUT|OUT': 'warning'},
// blocks: {BLOK: 'OUT' | {uç: tip, '*': tip}}} (.vcad docExt "erc").
// Ucun tipi (öncelik): UCTUR özniteliği → proje blok eşlemesi → varsayılan blok eşlemesi → işlev türü (kinds) → PAS.
//   UCTUR: "CIKIS" (tüm uçlar) · "A1=GIRIS A2=PASIF" · "OUT-PAS" (sırayla) · "*=PAS U=BESCIK"
export const ERC_ATTR = 'UCTUR';
export const ERC_DEFAULTS = ERC_DEFAULT;
export const ERC_TYPES = Object.keys(ERC_DEFAULT.types);
export const ERC_TYPE_LABEL = Object.fromEntries(ERC_TYPES.map((t) => [t, ERC_DEFAULT.types[t].label]));
export const ERC_LEVELS = ['ok', 'info', 'warning', 'error'];
export const ERC_LEVEL_TR = { ok: t('Uygun'), info: t('Bilgi'), warning: t('Uyarı'), error: t('Hata') };
export const ERC_CODES = ERC_DEFAULT.codes;
const ERC_GENERIC = 'ERC.UYUMSUZ';
export const ERC_CLAUSE = t('IEC 61082-1 (bağlantı gösterimi); uç tipi matrisi VoltCAD proje kabulü (src/rules/erc-matrix.json)');
const foldUp = (s) => String(s ?? '').trim().toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
const TYPE_ALIAS = new Map();
for (const ty of ERC_TYPES) { TYPE_ALIAS.set(ty, ty); for (const a of ERC_DEFAULT.types[ty].aliases || []) TYPE_ALIAS.set(foldUp(a), ty); }

/** Uç tipi yazımı → kanonik tip ('cikis' → 'OUT'); tanınmazsa null */
export function parsePinType(s) { const k = foldUp(s).replace(/[\s_-]+/g, ''); return TYPE_ALIAS.get(k) || TYPE_ALIAS.get(foldUp(s)) || null; }
/** Sırasız çift anahtarı (tip sırasına göre): ('PWROUT','OUT') → 'OUT|PWROUT' */
export function ercPairKey(a, b) { const i = ERC_TYPES.indexOf(a), j = ERC_TYPES.indexOf(b); return i <= j ? `${a}|${b}` : `${b}|${a}`; }
const normPairKey = (k) => { const [a, b] = String(k).split('|').map(parsePinType); return a && b ? ercPairKey(a, b) : null; };
/** Blok eşleme değeri: 'OUT' | {uç: tip} → kanonik; geçersizse null */
function normPinSpec(v) {
  if (typeof v === 'string') return parsePinType(v);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = {};
  for (const [pin, t] of Object.entries(v).slice(0, 64)) { const c = parsePinType(t); if (c) o[String(pin).trim().slice(0, 16) || '*'] = c; }
  return Object.keys(o).length ? o : null;
}

/** Proje değişikliklerini doğrular: {matrix: {çift: düzey}, blocks: {blok: tip | {uç: tip}}}; bilinmeyenler atılır */
export function normalizeErcOverrides(o) {
  const d = { matrix: {}, blocks: {} };
  if (!o || typeof o !== 'object') return d;
  for (const [k, v] of Object.entries(o.matrix || {})) {
    const key = normPairKey(k);
    const lv = typeof v === 'string' ? v : v?.level;
    if (key && ERC_LEVELS.includes(lv)) d.matrix[key] = lv;
  }
  for (const [k, v] of Object.entries(o.blocks || {}).slice(0, 500)) { const nm = String(k).trim().slice(0, 255); const sp = normPinSpec(v); if (nm && sp) d.blocks[nm] = sp; }
  return d;
}
export const ercOverridesDiffer = (o) => { const n = normalizeErcOverrides(o); return Object.keys(n.matrix).length > 0 || Object.keys(n.blocks).length > 0; };

/** Geçerli matris: varsayılan + proje değişiklikleri. src: belge (doc.vcErc) ya da değişiklik nesnesi */
export function ercMatrix(src = null) {
  const ov = normalizeErcOverrides(src && !src.items && (src.matrix || src.blocks) ? src : src?.vcErc);
  const cells = new Map();
  for (const [k, v] of Object.entries(ERC_DEFAULT.matrix)) { const key = normPairKey(k); if (key) cells.set(key, { level: v.level, code: v.code || ERC_GENERIC, def: v.level }); }
  for (const [k, lv] of Object.entries(ov.matrix)) {
    const c = cells.get(k);
    cells.set(k, { level: lv, code: c?.code || ERC_GENERIC, def: c?.def || 'ok', changed: (c?.def || 'ok') !== lv });
  }
  const blocks = {};
  for (const [k, v] of Object.entries(ERC_DEFAULT.blocks || {})) { const sp = normPinSpec(v); if (sp) blocks[foldUp(k)] = sp; }
  for (const [k, v] of Object.entries(ov.blocks)) blocks[foldUp(k)] = v;
  const kinds = {};
  for (const [k, v] of Object.entries(ERC_DEFAULT.kinds || {})) { const sp = normPinSpec(v); if (sp) kinds[k] = sp; }
  const undriven = {};
  for (const [t, v] of Object.entries(ERC_DEFAULT.undriven || {})) if (ERC_TYPES.includes(t) && ERC_LEVELS.includes(v.level)) undriven[t] = { level: v.level, code: v.code };
  return { cells, blocks, kinds, undriven, drivers: new Set((ERC_DEFAULT.drivers || []).filter((t) => ERC_TYPES.includes(t))), overrides: ov };
}
/** Çiftin hücresi {level, code} ('ok' → sorun yok) */
export const ercCell = (M, a, b) => M.cells.get(ercPairKey(a, b)) || { level: 'ok', code: ERC_GENERIC, def: 'ok' };

/** Tip belirtimi + uç adı → tip (nesne ise uç adı, yoksa '*') */
const specType = (sp, name, i) => (typeof sp === 'string' ? sp : sp ? sp[name] ?? sp[String(i + 1)] ?? sp['*'] ?? null : null);
/**
 * UCTUR metni → [tip | null] (uç sırasıyla). "CIKIS" → hepsi; "A1=GIRIS A2=PASIF" / "A1:GIRIS" → ada göre ('*' diğerleri);
 * "OUT-PAS" / "OUT,PAS" → sırayla. Tanınmayan tip null (varsayılana düşer).
 */
export function parsePinTypeAttr(text, names = []) {
  const t = String(text ?? '').trim();
  if (!t) return names.map(() => null);
  if (/[=:]/.test(t)) {
    const map = {};
    for (const tok of t.split(/[\s,;]+/).filter(Boolean)) { const m = /^([^=:]+)[=:](.+)$/.exec(tok); if (m) { const c = parsePinType(m[2]); if (c) map[m[1].trim()] = c; } }
    return names.map((n, i) => map[n] ?? map[String(i + 1)] ?? map['*'] ?? null);
  }
  const toks = t.split(/[\s,;/-]+/).filter(Boolean).map(parsePinType);
  if (toks.length === 1) return names.map(() => toks[0]);
  return names.map((_, i) => toks[i] ?? null);
}

/** Şema ağındaki her ucun ERC tipi: Map(düğüm → tip) */
export function pinTypes(sn, M = ercMatrix()) {
  const out = new Map();
  const byFn = new Map();
  for (const n of sn.pins) { if (!byFn.has(n.fn)) byFn.set(n.fn, []); byFn.get(n.fn).push(n); }
  for (const [f, list] of byFn) {
    const names = list.map((n) => n.name);
    const attr = parsePinTypeAttr(getTag(f.e, ERC_ATTR), names);
    const blk = M.blocks[foldUp(f.block)] || M.blocks[foldUp(f.e?.name)] || null;
    const kind = M.kinds[f.kind] || null;
    list.forEach((n, i) => out.set(n, attr[i] || specType(blk, n.name, i) || specType(kind, n.name, i) || 'PAS'));
  }
  return out;
}

/** Besleme potansiyeli tipleri (schemnet inferPotType): faz, nötr, PEN, DC + / − */
export const SUPPLY_POT_TYPES = new Set(['L', 'N', 'PEN', 'DCP', 'DCM']);
/**
 * Potansiyel, kesinti noktası üzerinden (başka sayfa / çizim) beslenen bir besleme hattı mı: tanım noktası yok ama adı bir
 * kesinti noktasından geliyor ve ad bir besleme potansiyeli (L1, N, L+ …). SEMAURET (schemgen) bara hatlarını böyle çizer;
 * besleme girişi (PWRIN) bu durumda "beslenmiyor" sayılmaz (sinyal girişi IN için denetim sürer).
 */
export const externallyFed = (p) => !!p && !p.defs?.length && !!p.weak?.length && SUPPLY_POT_TYPES.has(p.type);

const levelSev = { error: 'error', warning: 'warning', info: 'info' };
const rank = (lv) => ERC_LEVELS.indexOf(lv);
/**
 * ERC bulguları (src/rules.js ham bulgu biçimi). Sinyal başına, kod başına bir bulgu (aynı işlevin uçları kendi aralarında
 * değerlendirilmez: o durum SCHEM.KOPRULU / SCHEM.KONTAKKOPRU bulgusudur).
 */
export function ercFindings(sn, M = ercMatrix()) {
  const T = pinTypes(sn, M);
  const out = [];
  const label = (n) => `${n.ref} (${ERC_TYPE_LABEL[T.get(n)] || T.get(n)})`;
  const where = (loc, sheet) => sn.address?.(loc) || sheet || '';
  for (const s of sn.signals) {
    if (!s.pins.length) continue;
    const hits = new Map(); // kod → {level, pins:Set, pairs:Set}
    const add = (cell, a, b) => {
      if (cell.level === 'ok') return;
      let h = hits.get(cell.code);
      if (!h) hits.set(cell.code, (h = { level: cell.level, pins: new Set(), pairs: new Set() }));
      if (rank(cell.level) > rank(h.level)) h.level = cell.level;
      h.pins.add(a); if (b) h.pins.add(b);
      h.pairs.add(b ? `${label(a)} ↔ ${label(b)}` : t('{a} bağlı', { a: label(a) }));
    };
    for (let i = 0; i < s.pins.length; i++) {
      const a = s.pins[i];
      for (let j = i + 1; j < s.pins.length; j++) {
        const b = s.pins[j];
        if (a.fn === b.fn) continue;
        add(ercCell(M, T.get(a), T.get(b)), a, b);
      }
    }
    // bağlantısız uç yalnız tele bağlıysa (başka uç yok): NC|PAS hücresiyle
    for (const n of s.pins) {
      if (T.get(n) !== 'NC') continue;
      if (s.pins.some((o) => o !== n && o.fn !== n.fn)) continue;
      if (s.wires.length || s.defs.length || n.onWire) add(ercCell(M, 'NC', 'PAS'), n, null);
    }
    for (const [code, h] of hits) {
      const pins = [...h.pins];
      const C = ERC_CODES[code] || ERC_CODES[ERC_GENERIC];
      const first = pins[0];
      out.push({
        code, severity: levelSev[h.level] || 'warning', clause: ERC_CLAUSE, fix: C.fix, fixCmd: 'SEMADENETIM',
        message: `${C.title}: ${[...h.pairs].slice(0, 4).join('; ')}${h.pairs.size > 4 ? ` (+${h.pairs.size - 4})` : ''} — ${where(first.fn, first.fn.sheet)}`,
        refs: findingRefs(pins), key: pins.map((n) => n.ref).sort().join('|'),
      });
    }
  }
  // sürülmeyen girişler / beslenmeyen besleme girişleri (potansiyel düzeyinde)
  for (const p of sn.potentials) {
    const pins = p.signals.flatMap((s) => s.pins);
    if (!pins.length) continue;
    const driven = p.defs.length > 0 || p.strong.length > 0 || pins.some((n) => M.drivers.has(T.get(n)));
    if (driven) continue;
    const fedAcross = externallyFed(p);
    for (const [ty, u] of Object.entries(M.undriven)) {
      if (u.level === 'ok') continue;
      if (fedAcross && ty === 'PWRIN') continue;
      const list = pins.filter((n) => T.get(n) === ty);
      if (!list.length) continue;
      const C = ERC_CODES[u.code] || ERC_CODES[ERC_GENERIC];
      out.push({
        code: u.code, severity: levelSev[u.level] || 'warning', clause: ERC_CLAUSE, fix: C.fix, fixCmd: 'SEMADENETIM',
        message: `${C.title}: ${list.slice(0, 6).map((n) => n.ref).join(', ')}${list.length > 6 ? ` (+${list.length - 6})` : ''}${p.name ? ` — ${t('potansiyel {name}', { name: p.name })}` : ''} — ${where(list[0].fn, list[0].fn.sheet)}`,
        refs: findingRefs(list), key: `${ty}|${list.map((n) => n.ref).sort().join('|')}|${potKey(p.name)}`,
      });
    }
  }
  return out;
}

/** Uç tipi tablosu (diyalog / rapor): [{ref, fn, type, label, source}] */
export function pinTypeRows(sn, M = ercMatrix()) {
  const T = pinTypes(sn, M);
  return sn.pins.map((n) => ({ ref: n.ref, dt: fnTag(n.fn), block: n.fn.block, sheet: n.fn.sheet, type: T.get(n), label: ERC_TYPE_LABEL[T.get(n)] || '', attr: String(getTag(n.fn.e, ERC_ATTR) ?? '') }));
}

const ercCache = new WeakMap();
const ercFor = (ctx) => {
  if (!ctx?.doc) return [];
  if (!ercCache.has(ctx)) {
    let r = [];
    try { r = ercFindings(modelFor(ctx).sn, ercMatrix(ctx.doc)); } catch (err) { ctx.errors?.push?.({ pack: 'erc', rule: null, message: String(err?.message || err) }); }
    ercCache.set(ctx, r);
  }
  return ercCache.get(ctx);
};
const codeLevel = (code) => {
  let lv = 'ok';
  for (const v of Object.values(ERC_DEFAULT.matrix)) if (v.code === code && rank(v.level) > rank(lv)) lv = v.level;
  for (const v of Object.values(ERC_DEFAULT.undriven || {})) if (v.code === code && rank(v.level) > rank(lv)) lv = v.level;
  return levelSev[lv] || 'warning';
};
/** ERC kural paketi (src/rules.js registerPack; src/ext/eplanrules.js kaydeder) */
export const ERC_PACK = {
  id: 'erc', name: t('Şema ERC (uç tipi matrisi)'), version: '1', source: 'schem',
  desc: t('Aynı hattaki uç tiplerinin uyumu (iki çıkış, çıkış–besleme, bağlantısız uç …) ve sürülmeyen girişler; matris projeye özel düzenlenebilir'),
  rules: Object.entries(ERC_CODES).map(([code, C]) => ({
    code, scope: 'project', severity: codeLevel(code), title: C.title, clause: ERC_CLAUSE, fix: C.fix, fixCmd: 'SEMADENETIM',
    check: (t, ctx) => ercFor(ctx).filter((f) => f.code === code),
  })),
};
