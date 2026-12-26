// Çizime yerleştirilen tek hat + pano cetveli ve kolon şeması, yerleştirildiği andaki sonucu taşır ("Uygun", ana şalter, adlar) ve
// kendiliğinden yenilenmez. Başlık yazısındaki _panoCiz işareti (tür|özet|pano adı) cetvel sonradan değişince bunu bildirmeyi sağlar.
// Özet dilden bağımsızdır: belge dilini değiştirmek çizimi eski yapmaz. Saf mantık, DOM yok. Kural: src/ext/cabinet.js PANO.CIZIMESKI
import { cableShown } from './cabletext.js';

export const PLACED_FLAG = '_panoCiz';
const hash = (s) => { let a = 0x811c9dc5, b = 5381; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193) >>> 0; b = (Math.imul(b, 33) + c) >>> 0; } return a.toString(36) + b.toString(36); };
const r2 = (v) => (v == null || v === '' || !Number.isFinite(+v) ? null : Math.round(+v * 100) / 100 + 0); // çizimde en çok iki hane yazılır
const cable = (o) => [cableShown(o, (s) => s) ?? '', +o?.n || 1];
const rowSig = (c) => [String(c.no), c.virtual ? '' : c.desc || '', c.phase, r2(c.P), r2(c.cos), r2(c.I), c.InUsed ?? c.In ?? null, c.curve || '', r2(c.Ii), c.rcd ? [c.rcdIdn, c.rcdType] : 0, cable(c), r2(c.L), r2(c.pct), r2(c.IzC), c.okIz ?? null];
const boxSig = (p, r) => [p.name, p.parent || '', r2(r?.Pk), r2(r?.Pt), r?.main ?? null, r2(r?.feed?.pct), r2(r?.cumFeed), cable(p.feeder), r2(p.feeder?.L)];

/** Tek hat + cetvel işareti. st: panelStatus(pn, res) */
export const panelMark = (pn, res, st) => `tek|${hash(JSON.stringify([boxSig(pn, res), res.rows.map(rowSig), r2(res.ks), r2(res.demand?.k), r2(res.It), r2(res.Imax), [pn.mainRcd || 0, pn.mainRcdType || ''], st.status, st.bad, st.unk, st.level.map((q) => q.code)]))}|${pn.name}`;
/** Kolon şeması işareti (bütün panolar) */
export const riserMark = (list, res) => `kolon|${hash(JSON.stringify(list.map((p) => [...boxSig(p, res.get(p.name)), r2(res.get(p.name)?.Ik3)])))}|`;
export const parsePlaced = (v) => { const m = /^(tek|kolon)\|([0-9a-z]{2,20})\|([^]*)$/.exec(typeof v === 'string' ? v : ''); return m ? { kind: m[1], sig: m[2], name: m[3] } : null; };

/**
 * Cetvelle artık aynı olmayan yerleştirilmiş çizimler.
 * @param {(m: {kind, name}) => string|null} now güncel işaret; pano projede yoksa null
 * @returns {{kind: 'tek'|'kolon', name: string, uid: string, gone: boolean}[]}
 */
export function stalePlaced(doc, now) {
  const out = [];
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e, m = e?.[PLACED_FLAG] ? parsePlaced(e[PLACED_FLAG]) : null;
    if (!m) continue;
    const cur = now(m);
    if (cur !== e[PLACED_FLAG]) out.push({ kind: m.kind, name: m.name, uid: e.uid || '', gone: cur == null });
  }
  return out;
}
