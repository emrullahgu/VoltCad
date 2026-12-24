// Klemens dizileri, köprüler, seviyeler, klemens planı verisi ve fişler — saf mantık, DOM yok.
// Arayüz: src/ext/schemnet.js (KLEMENS) · Ağ: src/schemnet.js · Belge: docs/features/schemnet.md
//
// Model (SIMARIS/EPLAN araştırması §3.1 E7, §4.4 TerminalStrip / Terminal / Plug):
//   Klemens = VC_KLEMENS işlevi (src/devices.js türü 'terminal'). Klemens dizisi = aynı tam tanımlı (yapı + DT, ör.
//   "=KUM+TP1-X1") klemensler. Öznitelikler (DWG/DXF ile taşınır): DT (dizi), BN (klemens no), SEVIYE (katlı klemenste
//   seviye, varsayılan 1), KOPRU (köprü grubu: aynı dizide aynı değer = köprülü; potansiyel aktarır), KTUR (L / N / PE /
//   sigortalı / ayırmalı; boşsa potansiyel türünden), FIS (dizi bir fiştir: E/erkek, D/dişi), PINSAYISI (fiş pin sayısı).
//   Klemensin üst ucu (sembol ucu "1") iç bağlantı, alt ucu ("2") dış bağlantıdır; yalnız bir tarafa kablo damarı atanmışsa
//   o taraf dış sayılır.
import { isCardPin } from './plc/marks.js';
import { BRIDGE_TAG, otherRefs, fnTag, potKey } from './schemnet.js';
import { getTag } from './devtag.js';
import { functionOrder, setAttr, ATTR_PLACE, BN_TAG } from './devices.js';
import { natural } from './refdes.js';
import { t, tOut, N_ } from './i18n.js';

export { BRIDGE_TAG };
export const LEVEL_TAG = 'SEVIYE';
export const KIND_TAG = 'KTUR';
export const PLUG_TAG = 'FIS';
export const PINCOUNT_TAG = 'PINSAYISI';
/** Klemens türü adları — Türkçe kaynak (çeviri kimliği); arayüz: TERMINAL_KINDS, rapor satırları: tOut */
const TERMINAL_KINDS_SRC = { '': N_('Genel'), L: N_('Faz'), N: N_('Nötr'), PE: N_('Koruma (PE)'), FUSE: N_('Sigortalı'), DISC: N_('Ayırmalı') };
export const TERMINAL_KINDS = Object.fromEntries(Object.entries(TERMINAL_KINDS_SRC).map(([k, v]) => [k, t(v)]));
const outLabel = (src, k) => (src[k] ? tOut(src[k]) : '');
const KIND_ALIAS = { SIGORTA: 'FUSE', SIGORTALI: 'FUSE', AYIRMA: 'DISC', AYIRMALI: 'DISC', F: 'FUSE', D: 'DISC' };

/** Fiş cinsiyeti: 'm' (erkek), 'f' (dişi), '' (fiş değil) */
export function plugGender(s) {
  const t = String(s ?? '').trim().toLocaleUpperCase('tr');
  if (!t || t === '0' || t === 'HAYIR') return '';
  if (/^(D|DİŞİ|DISI|F|FEMALE|SOKET)$/.test(t)) return 'f';
  return 'm';
}
const GENDER_SRC = { m: N_('Erkek'), f: N_('Dişi'), '': '' };
export const GENDER_TR = { m: t('Erkek'), f: t('Dişi'), '': '' };
const levelOf = (f) => { const v = parseInt(getTag(f.e, LEVEL_TAG), 10); return Number.isFinite(v) && v >= 1 ? v : 1; };
const kindOf = (f) => { const t = String(getTag(f.e, KIND_TAG) ?? '').trim().toLocaleUpperCase('tr'); return TERMINAL_KINDS[t] != null ? t : KIND_ALIAS[t] || (t ? 'BAD' : ''); };

/**
 * Klemens dizileri.
 * @param {object} sn buildSchemNet çıktısı
 * @param {{cableOf?: (wire) => {cable, core} | null}} o cableOf: telin kablo / damar etiketi (src/cables.js kullanım haritası)
 * @returns {object[]} {key, dt, full, plug, pinCount, terminals: [{fn, no, level, bridge, kind, inner, outer, cable, core,
 *   potential, potType, page, address, sheet}], bridges: Map<grup, terminal[]>}
 */
export function collectStrips(sn, o = {}) {
  const map = new Map();
  // motor, sürücü gibi bir cihazın kendi uçları (ör. yıldız / üçgen motorun U2 V2 W2'si, sürücünün DI1'i) klemens dizisi değildir
  const own = new Set(sn.fns.filter((f) => f.def?.main && f.full).map((f) => f.full));
  for (const f of sn.fns) {
    if (!f.def?.terminal || (f.full && own.has(f.full)) || isCardPin(f.e)) continue;
    const key = f.full || f.dt || '';
    let s = map.get(key);
    if (!s) { s = { key, dt: f.dt || '', full: f.full || '', plug: '', pinCount: null, terminals: [], bridges: new Map() }; map.set(key, s); }
    const g = getTag(f.e, PLUG_TAG);
    if (g != null && String(g).trim() && !s.plug) s.plug = plugGender(g);
    const pc = parseInt(getTag(f.e, PINCOUNT_TAG), 10);
    if (Number.isFinite(pc) && pc > 0 && s.pinCount == null) s.pinCount = pc;
    const pins = sn.pinsOf(f);
    const sideWires = pins.map((p) => sn.signalOf(p)?.wires || []);
    const cab = (ws) => { for (const w of ws) { const c = o.cableOf?.(w); if (c) return c; } return null; };
    const c0 = cab(sideWires[0] || []), c1 = cab(sideWires[1] || []);
    const outerIdx = c0 && !c1 ? 0 : 1;
    const innerIdx = pins.length > 1 ? 1 - outerIdx : 0;
    const p0 = pins[0] || null;
    const pot = p0 ? sn.potentialOf(p0) : null;
    let kind = kindOf(f);
    const badKind = kind === 'BAD';
    if (!kind || badKind) kind = pot?.type === 'PE' || pot?.type === 'PEN' ? 'PE' : pot?.type === 'N' ? 'N' : pot?.type === 'L' ? 'L' : '';
    const outerCab = outerIdx === 0 ? c0 : c1;
    const t = {
      fn: f, no: f.pins[0] || '', level: levelOf(f), bridge: String(getTag(f.e, BRIDGE_TAG) ?? '').trim(), kind, badKind,
      levelText: getTag(f.e, LEVEL_TAG),
      inner: pins[innerIdx] ? otherRefs(sn, pins[innerIdx]).join(', ') : '', outer: pins[outerIdx] && pins.length > 1 ? otherRefs(sn, pins[outerIdx]).join(', ') : '',
      cable: outerCab?.cable || (c0 || c1)?.cable || '', core: outerCab?.core || (c0 || c1)?.core || '',
      potential: pot?.name || '', potType: pot?.type || '', page: f.page?.no ?? '', address: sn.fnAddress(f), sheet: f.sheet,
    };
    s.terminals.push(t);
    if (t.bridge) { const k = t.bridge.toLocaleUpperCase('tr'); if (!s.bridges.has(k)) s.bridges.set(k, []); s.bridges.get(k).push(t); }
  }
  const strips = [...map.values()];
  for (const s of strips) s.terminals.sort((a, b) => natural(a.no, b.no) || a.level - b.level || functionOrder(a.fn, b.fn));
  return strips.sort((a, b) => (a.key ? 0 : 1) - (b.key ? 0 : 1) || natural(a.key, b.key));
}

/** Klemens planı satırları (rapor kaynağı "terminals") */
export function terminalRows(strips) {
  const out = [];
  for (const s of strips) {
    for (const t of s.terminals) {
      out.push({
        strip: s.full || s.dt || tOut('(DT yok)'), dt: s.dt, plug: outLabel(GENDER_SRC, s.plug), no: t.no, level: t.level, kind: outLabel(TERMINAL_KINDS_SRC, t.kind), kindCode: t.kind,
        bridge: t.bridge, inner: t.inner, outer: t.outer, cable: t.cable, core: t.core, potential: t.potential, page: t.page, address: t.address, sheet: t.sheet,
        uid: t.fn.uid || '',
      });
    }
  }
  return out;
}

/** Dizi özeti: [{key, terminals, levels, bridges, plug, pinCount, numbers}] */
export function stripSummary(strips) {
  return strips.map((s) => ({
    key: s.key || t('(DT yok)'), terminals: s.terminals.length, levels: Math.max(1, ...s.terminals.map((t) => t.level)), bridges: s.bridges.size,
    plug: GENDER_TR[s.plug] || '', pinCount: s.pinCount, numbers: s.terminals.map((t) => t.no || '?').join(' '),
  }));
}

/**
 * Klemens numaralama planı (dizi içinde konum sırasıyla).
 * @param {object} strip collectStrips öğesi
 * @param {{start?: number, mode?: 'all'|'missing', step?: number}} o  missing: yalnız boş numaralar (dolu numaralar atlanır)
 * @returns {{fn, old, bn}[]}  src/devices.js pinChanges ile uygulanır
 */
export function planTerminalNumbers(strip, o = {}) {
  const start = Number.isFinite(+o.start) ? Math.max(0, Math.round(+o.start)) : 1;
  const step = Number.isFinite(+o.step) && +o.step >= 1 ? Math.round(+o.step) : 1;
  const mode = o.mode === 'missing' ? 'missing' : 'all';
  const list = [...strip.terminals].sort((a, b) => functionOrder(a.fn, b.fn));
  const used = new Set(mode === 'missing' ? list.filter((t) => t.no).map((t) => String(t.no)) : []);
  const out = [];
  let n = start;
  // katlı klemens: aynı noktadaki (aynı sembol yerindeki değil, aynı klemens numarasını paylaşan) seviyeler ayrı numara alır
  for (const t of list) {
    if (mode === 'missing' && t.no) continue;
    while (used.has(String(n))) n += step;
    const bn = String(n);
    used.add(bn);
    n += step;
    if (bn !== (t.fn.bn || '')) out.push({ fn: t.fn, old: t.fn.bn || '', bn });
  }
  return out;
}

/**
 * Seçili klemenslere öznitelik yazımı: {dt?, level?, bridge?, kind?, plug?, pinCount?} (boş metin = sil, undefined = dokunma)
 * @returns {Map<doc, change[]>}
 */
export function terminalAttrChanges(fns, patch) {
  const per = new Map();
  const map = [['dt', 'DT', { local: [0.3, 0.3], halign: 0, valign: 2, height: 0.18 }], ['level', LEVEL_TAG, { hidden: true }], ['bridge', BRIDGE_TAG, { local: [-0.3, 0.2], halign: 2, valign: 2, height: 0.12 }],
    ['kind', KIND_TAG, { hidden: true }], ['plug', PLUG_TAG, { hidden: true }], ['pinCount', PINCOUNT_TAG, { hidden: true }], ['no', BN_TAG, ATTR_PLACE[BN_TAG]]];
  for (const f of fns) {
    const it = f.doc.items.get(f.id);
    if (!it) continue;
    const before = structuredClone(it.e), after = structuredClone(it.e);
    for (const [k, tag, place] of map) if (patch[k] !== undefined) setAttr(after, tag, patch[k] == null ? '' : String(patch[k]), place);
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    if (!per.has(f.doc)) per.set(f.doc, []);
    per.get(f.doc).push({ id: f.id, before, after });
  }
  return per;
}

// ---------------------------------------------------------------- denetim

const CLAUSE = t('IEC 81346-2 (X klemens / fiş); klemens planı IEC 61082-1');
export const CODES = {
  BRIDGE1: { code: 'KLM.KOPRUTEK', severity: 'info', title: t('Köprü grubunda tek klemens'), fix: t('Aynı KOPRU değerini köprülenecek öteki klemense de yazın'), fixCmd: 'KLEMENS' },
  BRIDGEPOT: { code: 'KLM.KOPRUPOT', severity: 'error', title: t('Köprü farklı adlı potansiyelleri birleştiriyor'), fix: t('Köprüyü kaldırın ya da potansiyel tanımlarını düzeltin'), fixCmd: 'KLEMENS' },
  PLUGPIN: { code: 'KLM.FISPIN', severity: 'warning', title: t('Fiş pin numarası pin sayısının dışında'), fix: t('Pin numarasını ya da PINSAYISI özniteliğini düzeltin'), fixCmd: 'KLEMENS' },
  LEVEL: { code: 'KLM.SEVIYE', severity: 'warning', title: t('SEVIYE / KTUR özniteliği geçersiz'), fix: t('SEVIYE 1, 2, 3 …; KTUR L / N / PE / SIGORTALI / AYIRMALI olmalı'), fixCmd: 'KLEMENS' },
  PEKIND: { code: 'KLM.PETUR', severity: 'warning', title: t('PE klemensi PE potansiyelinde değil (ya da tersi)'), fix: t('KTUR özniteliğini ya da bağlantıyı düzeltin'), fixCmd: 'KLEMENS', clause: t('IEC 60204-1 Madde 8.2 (koruma bağlantısı), IEC 60445') },
};
const tref = (t) => ({ sheet: t.fn.sheet, id: t.fn.id, uid: t.fn.uid || null });

/** Klemens / fiş bulguları (ham). sn verilirse köprü potansiyel denetimi yapılır */
export function terminalFindings(strips, sn = null) {
  const out = [];
  const F = (C, ts, message, key = '') => { const ents = ts.map(tref); out.push({ code: C.code, severity: C.severity, message, fix: C.fix, fixCmd: C.fixCmd || null, clause: C.clause || CLAUSE, refs: { ents, uids: ents.map((r) => r.uid).filter(Boolean) }, ...(key ? { key } : {}) }); };
  for (const s of strips) {
    const name = s.full || s.dt || t('(DT yok)');
    for (const [b, ts] of s.bridges) {
      if (ts.length < 2) F(CODES.BRIDGE1, ts, t('{name}:{no}: "{bridge}" köprüsünün eşi yok', { name, no: ts[0].no || '?', bridge: b }), b);
      if (sn && ts.length > 1) {
        // köprüsüz potansiyel adları: her klemensin kendi sinyallerindeki tanımlar
        const names = new Set();
        for (const tm of ts) for (const p of sn.pinsOf(tm.fn)) { const sg = sn.signalOf(p); for (const d of sg?.defs || []) names.add(potKey(d.name)); if (sg?.pins.some((n) => n.fn.kind === 'pe')) names.add('PE'); }
        if (names.size > 1) F(CODES.BRIDGEPOT, ts, t('{name}: "{bridge}" köprüsü {pots} potansiyellerini birleştiriyor', { name, bridge: b, pots: [...names].join(' ↔ ') }), `${b}|pot`);
      }
    }
    // aynı numara: src/crossref.js CREF.UCCAKISMA bildirir (burada yinelenmez)
    for (const tm of s.terminals) {
      const lt = tm.levelText;
      if ((lt != null && String(lt).trim() && !(parseInt(lt, 10) >= 1 && /^\s*\d+\s*$/.test(String(lt)))) || tm.badKind) F(CODES.LEVEL, [tm], tm.badKind ? t('{name}:{no}: KTUR "{value}" geçersiz', { name, no: tm.no || '?', value: getTag(tm.fn.e, KIND_TAG) }) : t('{name}:{no}: SEVIYE "{value}" geçersiz', { name, no: tm.no || '?', value: lt }));
      const kd = kindOf(tm.fn);
      if (kd === 'PE' && tm.potType && tm.potType !== 'PE' && tm.potType !== 'PEN') F(CODES.PEKIND, [tm], t('{name}:{no}: PE klemensi {pot} potansiyelinde', { name, no: tm.no || '?', pot: tm.potential || t('adsız') }));
      // tersi: PE potansiyelinde faz / nötr / sigortalı / ayırmalı klemens (PEN'de nötr klemensi kabul edilir)
      else if ((tm.potType === 'PE' && ['L', 'N', 'FUSE', 'DISC'].includes(kd)) || (tm.potType === 'PEN' && ['L', 'FUSE', 'DISC'].includes(kd))) {
        F(CODES.PEKIND, [tm], t('{name}:{no}: {kind} klemensi (KTUR={value}) {pot} potansiyelinde', { name, no: tm.no || '?', kind: TERMINAL_KINDS[kd], value: getTag(tm.fn.e, KIND_TAG), pot: tm.potential || 'PE' }), 'ters');
      }
      if (s.plug && s.pinCount) {
        const v = parseInt(tm.no, 10);
        if (!(Number.isFinite(v) && String(v) === String(tm.no).trim() && v >= 1 && v <= s.pinCount)) F(CODES.PLUGPIN, [tm], t('{name} (fiş, {count} pin): "{no}" pini geçersiz', { name, count: s.pinCount, no: tm.no || '?' }));
      }
    }
  }
  return out;
}

export const stripLabel = (s) => s.full || s.dt || t('(DT yok)');
export { fnTag };
