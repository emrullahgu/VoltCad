// Şema ağı denetimi: schemnet + klemens + kablo + tel numarası bulguları tek kural paketinde (src/rules.js) — saf mantık.
// MESAJLAR paletinde "schemnet" paketi olarak görünür. Belge: docs/features/schemnet.md
import { buildSchemNet, netFindings, CODES as NET, CLAUSE as NET_CLAUSE } from './schemnet.js';
import { collectStrips, terminalFindings, terminalRows, CODES as KLM } from './terminals.js';
import { collectCables, cableUsage, cableFindings, cableIndex, cableRows, coreRows, CODES as KBL } from './cables.js';
import { wireFindings, wireRows, CODES as TEL } from './wirenum.js';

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
let lookupFn = null;
/** Kural paketinin kullanacağı katalog (src/ext/schemnet.js atar) */
export function setCatalogLookup(fn) { lookupFn = typeof fn === 'function' ? fn : null; }
const findingsFor = (ctx) => {
  if (!ctx?.doc) return [];
  if (!cache.has(ctx)) {
    let r = [];
    try { r = schemFindings(ctx.doc, { lookup: lookupFn }); } catch (err) { ctx.errors?.push?.({ pack: 'schemnet', rule: null, message: String(err?.message || err) }); }
    cache.set(ctx, r);
  }
  return cache.get(ctx);
};
export const ALL_CODES = [...Object.values(NET), ...Object.values(KLM), ...Object.values(KBL), ...Object.values(TEL)];
/** Kural paketi (src/rules.js registerPack) */
export const SCHEMNET_PACK = {
  id: 'schemnet', name: 'Şema bağlantıları, klemens, kablo ve tel numaraları', version: '1', source: 'schem',
  desc: 'Açık uçlar, boşta tel uçları, kısa devre (farklı potansiyeller), yeşil-sarı renk kuralı, klemens köprüleri, fiş pinleri, kablo damarları ve tel numaraları',
  rules: ALL_CODES.map((C) => ({
    code: C.code, scope: 'project', severity: C.severity, title: C.title, clause: C.clause || NET_CLAUSE, fix: C.fix, fixCmd: C.fixCmd || null,
    check: (t, ctx) => findingsFor(ctx).filter((f) => f.code === C.code),
  })),
};
