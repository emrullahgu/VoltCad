// Metraj / keşif özeti: pano projesinden kablolar ve koruma elemanları + çizimdeki sembol adetleri
import { computeProject, rcdOf, mainRcdLabel } from './panel.js';
import { SYMBOLS, DYNAMIC_SYMBOLS } from './symbols.js';
import { insertCount } from './count.js';
import { registry as EXT } from './ext-api.js';

// paralel kablo sayısı (devre / besleme alanı n; boyutlandırma motoru yazar): metraj boyu n·L
export const parallelCount = (c) => Math.max(1, Math.round(+c?.n || 1));
const normCable = (s) => String(s || '').trim().replace(/\s+/g, ' ').replace(/[xX×]/g, 'x').replace(/(\d)\.(\d)/g, '$1,$2') || '(tanımsız)';

/**
 * @param {object[]} list pano listesi
 * @param {CadDocument|null} doc sembol sayımı için
 * @returns {{rows: {grp:string,item:string,qty:number,unit:string,note?:string}[], notes:string[]}}
 */
export function projectBoq(list, doc = null, src = null) {
  const rows = [];
  const add = (map, key, qty) => map.set(key, (map.get(key) || 0) + qty);
  const cables = new Map(), mcb = new Map(), rcd = new Map(), mains = new Map();
  const res = list.length ? computeProject(list, src) : new Map();
  for (const pn of list) {
    const r = res.get(pn.name);
    for (const c of pn.circuits) {
      add(cables, normCable(c.cable), (+c.L || 0) * parallelCount(c));
      const row = r?.rows.find((x) => x.no === c.no && !x.virtual);
      const In = row?.InUsed ?? (+c.In || null);
      const three = c.phase === '3F';
      add(mcb, `Otomatik sigorta (MCB) ${c.curve || 'B'}${In ?? '?'} A ${three ? '3P' : '1P'}`, 1);
      const k = rcdOf(c);
      if (k) add(rcd, `Kaçak akım rölesi (KAK) ${k.IdN} mA ${k.type} tipi ${three ? '4P' : '2P'}`, 1);
    }
    if (pn.feeder?.cable) add(cables, normCable(pn.feeder.cable), (+pn.feeder.L || 0) * parallelCount(pn.feeder));
    if (r?.main) add(mains, `Pano ana şalteri 3x${r.main} A`, 1);
    if (mainRcdLabel(pn)) add(rcd, `Kaçak akım rölesi (KAK) ${+pn.mainRcd} mA ${pn.mainRcdType || 'A'} tipi 4P (pano girişi)`, 1);
  }
  const sortTr = (a, b) => a[0].localeCompare(b[0], 'tr', { numeric: true });
  for (const [k, v] of [...cables].sort(sortTr)) rows.push({ grp: 'Kablolar', item: k, qty: +v.toFixed(1), unit: 'm' });
  for (const [k, v] of [...mains].sort(sortTr)) rows.push({ grp: 'Şalt', item: k, qty: v, unit: 'adet' });
  for (const [k, v] of [...mcb].sort(sortTr)) rows.push({ grp: 'Şalt', item: k, qty: v, unit: 'adet' });
  for (const [k, v] of [...rcd].sort(sortTr)) rows.push({ grp: 'Şalt', item: k, qty: v, unit: 'adet' });
  if (list.length) rows.push({ grp: 'Pano', item: 'Dağıtım panosu', qty: list.length, unit: 'adet', note: list.map((p) => p.name).join(', ') });
  // eklenti metraj bölümleri (registerBoqSection); kendi saydıkları bloklar genel sembol sayımına girmez
  const skip = new Set(), extNotes = [];
  if (doc) for (const fn of EXT.boqSections || []) { try { const r = fn(doc); if (!r) continue; rows.push(...(r.rows || [])); extNotes.push(...(r.notes || [])); for (const n of r.skipBlocks || []) skip.add(n); } catch { /* eklenti hatası metrajı engellemez */ } }
  if (doc) {
    const lbl = new Map([...SYMBOLS, ...DYNAMIC_SYMBOLS].map((s) => [s.name, s.label]));
    const sym = new Map();
    for (const id of doc.order) {
      const e = doc.items.get(id)?.e;
      if (!e || e.type !== 'INSERT' || e.name.startsWith('*') || skip.has(e.name)) continue;
      const n = insertCount(e); // MINSERT: sütun × satır (count.js ortak kuralı)
      const dyn = DYNAMIC_SYMBOLS.find((d) => d.name === e.name);
      const name = dyn ? `${dyn.label.replace(' (dinamik)', '')} — ${e._state || dyn.states[0][0]}` : lbl.get(e.name) || e.name;
      add(sym, name, n);
    }
    for (const [k, v] of [...sym].sort(sortTr)) rows.push({ grp: 'Semboller / bloklar', item: k, qty: v, unit: 'adet' });
  }
  const notes = [
    'Kablo boyları pano cetvelindeki L değerlerinden (güzergâhtan alınmışsa güzergâh payı dahil; paralel kablolu hatlarda n·L) toplanmıştır; pano içi bağlantı payı eklenmemiştir.',
    'Her işaretli devre için ayrı KAK kabul edilmiştir (1F: 2P, 3F: 4P); anma kaçak akımı ve tipi (AC/A/F/B) cetveldeki değerdir. Ana şalter tipi (MCB/MCCB/yük ayırıcı) projede ayrıca belirtilmelidir.',
    ...extNotes,
  ];
  return { rows, notes };
}

export function boqCsv(b) {
  const head = ['Grup', 'Kalem', 'Miktar', 'Birim', 'Not'];
  const f = (v) => (typeof v === 'number' ? v.toLocaleString('tr-TR', { maximumFractionDigits: 1 }) : v);
  const lines = [head, ...b.rows.map((r) => [r.grp, r.item, f(r.qty), r.unit, r.note || '']), [], ...b.notes.map((n) => ['Not', n])];
  return '﻿' + lines.map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

/** Çizime metraj tablosu (çizgi + yazı) */
export function boqEntities(doc, b, at, h) {
  const LY = 'E-METRAJ';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#00ffff');
  const E = [];
  const line = (x1, y1, x2, y2) => E.push({ type: 'LINE', layer: LY, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const text = (s, x, y, th = h, ha = 0) => E.push({ type: 'TEXT', layer: LY, colorIndex: 256, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: 0, xScale: 1, halign: ha, valign: 0 });
  const cols = [4, 34, 9, 6];
  const tw = cols.reduce((a, c) => a + c, 0) * h, rowH = h * 1.8;
  const [x0] = at; let y = at[1];
  text('METRAJ / KEŞİF ÖZETİ', x0, y + h * 1.2, h * 1.4);
  const data = [['No', 'Kalem', 'Miktar', 'Birim']];
  let grp = null, n = 0;
  const grpRows = [];
  for (const r of b.rows) {
    if (r.grp !== grp) { grp = r.grp; grpRows.push(data.length); data.push(['', grp.toUpperCase(), '', '']); }
    data.push([String(++n), r.item, r.qty.toLocaleString('tr-TR', { maximumFractionDigits: 1 }), r.unit]);
  }
  const top = y;
  line(x0, y, x0 + tw, y);
  data.forEach((r) => {
    let cx = x0;
    r.forEach((s, k) => { const right = k === 2; text(s, right ? cx + cols[k] * h - h * 0.4 : cx + h * 0.4, y - rowH + h * 0.5, h * 0.85, right ? 2 : 0); cx += cols[k] * h; });
    y -= rowH; line(x0, y, x0 + tw, y);
  });
  let cx = x0;
  for (let k = 0; k <= cols.length; k++) { line(cx, top, cx, y); if (k < cols.length) cx += cols[k] * h; }
  b.notes.forEach((t, i) => text(`Not ${i + 1}: ${t}`, x0, y - h * (1.6 + i * 1.4), h * 0.75));
  return E;
}

// Maliyet (src/boqcost.js) aynı kablo adı normalleştirmesini kullanır
export { normCable };
