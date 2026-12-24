// Şema ağından malzeme listesi satırları: klemensler, fişler ve kablolar — saf mantık, DOM yok.
// Rapor motoru (src/reports.js setBomProvider) "bom" kaynağına ekler; bağlayan: src/ext/schemnet.js.
// Sayım kuralları:
//   - Klemens: aynı dizide seviye 1 işlevleri sayılır (katlı klemensin üst seviyeleri aynı parçadır; hiç seviye 1 yoksa tümü).
//   - Fiş (FIS özniteliği): dizi başına bir adet.
//   - Kablo: uzunluk yazılmışsa metre, yazılmamışsa adet (malzeme adına "uzunluk yok" eklenir).
import { coresText } from './cables.js';
import { tOut, N_ } from './i18n.js';

const KIND_SRC = { L: N_('Faz'), N: N_('Nötr'), PE: N_('Koruma (PE)'), FUSE: N_('Sigortalı'), DISC: N_('Ayırmalı') };
const CARD_SRC = { DI: N_('Sayısal giriş'), DO: N_('Sayısal çıkış'), DIO: N_('Sayısal giriş/çıkış'), AI: N_('Analog giriş'), AO: N_('Analog çıkış'), CPU: N_('İşlemci'), PS: N_('Güç kaynağı'), CP: N_('Haberleşme') };
const GENDER_SRC = { m: N_('Erkek'), f: N_('Dişi') };
const stripName = (s) => s.full || s.dt || tOut('(DT yok)');

/**
 * @param {{strips: object[], cables: object[]}} M  schemModel çıktısı (src/schemrules.js)
 * @param {{terminals?: boolean, cables?: boolean}} o  false: o tür listeye alınmaz
 * @returns {{key, catalogId, description, kindLabel, qty, unit, tag, metre?}[]}
 */
export function schemBomRows(M, o = {}) {
  const out = [];
  if (o.terminals !== false) {
    for (const s of M?.strips || []) {
      if (s.plug) {
        const n = s.pinCount || s.terminals.length;
        out.push({ key: `fis|${s.plug}|${n}`, catalogId: s.terminals.find((x) => x.fn.e.catalogId)?.fn.e.catalogId || '', description: tOut('Fiş, {n} uçlu ({gender})', { n, gender: tOut(GENDER_SRC[s.plug]) }), kindLabel: tOut('Fiş'), qty: 1, unit: tOut('adet'), tag: stripName(s) });
        continue;
      }
      const base = s.terminals.some((x) => x.level === 1) ? s.terminals.filter((x) => x.level === 1) : s.terminals;
      const groups = new Map();
      for (const x of base) {
        const id = x.fn.e.catalogId || '';
        const k = id ? `c${id}` : `t${x.kind || ''}`;
        const g = groups.get(k) || { id, kind: x.kind || '', n: 0 };
        g.n++; groups.set(k, g);
      }
      for (const g of groups.values()) {
        out.push({ key: `klemens|${g.kind}`, catalogId: g.id, description: KIND_SRC[g.kind] ? tOut('Klemens — {kind}', { kind: tOut(KIND_SRC[g.kind]) }) : tOut('Klemens'), kindLabel: tOut('Klemens'), qty: g.n, unit: tOut('adet'), tag: `${stripName(s)} (${g.n})` });
      }
    }
  }
  if (o.cables !== false) {
    for (const c of M?.cables || []) {
      const has = c.length > 0;
      const name = c.type || (c.spec ? coresText(c.spec) : '') || tOut('Kablo');
      out.push({ key: `kablo|${name}|${has ? 'm' : 'x'}`, catalogId: has ? c.partId || '' : '', metre: true, description: has ? name : tOut('{name} (uzunluk yok)', { name }), kindLabel: tOut('Kablo'), qty: has ? c.length : 1, unit: has ? 'm' : tOut('adet'), tag: c.full || c.dt || '' });
    }
  }
  return out;
}

/** PLC kartları (doc.vcPlc): kart başına bir adet; etiket kartın / istasyonun DT'si. options.plc: false kapatır */
export function plcBomRows(m, o = {}) {
  if (o.plc === false) return [];
  return (m?.cards || []).map((c) => {
    const k = CARD_SRC[c.kind];
    const st = m.stations?.find((s) => s.uid === c.station);
    const label = [tOut('PLC kartı'), c.kind, c.channels > 0 ? c.channels : ''].filter(Boolean).join(' ');
    return { key: `plc|${c.kind}|${c.channels || 0}|${c.sigType || ''}`, catalogId: c.partId || '', description: (k ? `${label} — ${tOut(k)}` : label) + (c.sigType ? ` (${c.sigType})` : ''), kindLabel: tOut('PLC kartı'), qty: 1, unit: tOut('adet'), tag: c.dt || `${st?.dt || st?.name || ''}:R${c.rack}.S${c.slot}` };
  });
}
