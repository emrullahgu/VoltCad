// Pano hesap cetveli ve tek hat şeması üretimi
import { voltageDrop, minSection } from './calc.js';
import { izCorrected, insulationOf, minSectionForIn, loopCheck, METHODS } from './ampacity.js';
import { selectivity } from './selectivity.js';
import { projectShortCircuit } from './sc60909.js';
import { ensureSymbolBlock } from './symbols.js';

// Tercih edilen anma akımları (A) — IEC 60898-1 / IEC 60947-2 yaygın değerler
export const RATINGS = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600];

export function newPanel() {
  return {
    name: 'TP-1', U: 400, U1: 230, ks: 0.7, x: 0.08, limit: 3, method: 'C', ambient: 30, group: 1, groupMode: 'bunch', Ze: '', Ik3: '', Icn: 6,
    feeder: { cable: 'NYY 5x16', L: 30, S: 16, mat: 'Cu' },
    circuits: [
      { no: '1', desc: 'Aydınlatma', phase: 'L1', P: 0.8, cos: 0.95, L: 25, cable: 'NYM 3x1,5', S: 1.5, curve: 'B', In: 0, rcd: false },
      { no: '2', desc: 'Priz', phase: 'L2', P: 2.0, cos: 0.9, L: 30, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 0, rcd: true },
      { no: '3', desc: 'Klima', phase: 'L3', P: 2.5, cos: 0.85, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'C', In: 0, rcd: true },
      { no: '4', desc: 'Motor / pompa', phase: '3F', P: 5.5, cos: 0.85, L: 40, cable: 'NYY 4x4', S: 4, curve: 'C', In: 0, rcd: false },
    ],
  };
}

const nextRating = (I) => RATINGS.find((r) => r >= I - 1e-9) ?? null;

/** Devre ve pano sonuçları */
export function computePanel(pn, virtual = []) {
  const rows = [...pn.circuits, ...virtual].map((c) => {
    const three = c.phase === '3F';
    const r = voltageDrop({ phase: three ? 3 : 1, U: three ? pn.U : pn.U1, P: +c.P || 0, cosphi: +c.cos || 1, L: +c.L || 0, S: +c.S || 1.5, mat: c.mat || 'Cu', x: pn.x });
    const sug = nextRating(r.I);
    const In = +c.In || sug;
    const amp = ampCheck(pn, c, three ? 3 : 2, In);
    const loop = pn.Ze !== '' && pn.Ze != null && In ? loopCheck({ Ze: +pn.Ze, L: +c.L || 0, S: +c.S || 1.5, k: (c.mat || 'Cu') === 'Al' ? 35 : 56, curve: c.curve || 'B', In, U0: pn.U1 }) : null;
    const Se = minSection({ phase: three ? 3 : 1, U: three ? pn.U : pn.U1, P: +c.P || 0, cosphi: +c.cos || 1, L: +c.L || 0, mat: c.mat || 'Cu', x: pn.x }, pn.limit);
    return { ...c, I: r.I, pct: r.pct, dU: r.dU, sug, InUsed: In, warnIn: In && In < r.I - 1e-9, ...amp, loop, Se, Sneed: Math.max(amp.Sin || 0, Se || 0) || null };
  });
  const phases = { L1: 0, L2: 0, L3: 0 };
  let Pk = 0, S = 0;
  for (const r of rows) {
    const P = +r.P || 0;
    Pk += P; S += P / Math.max(0.05, +r.cos || 1);
    if (r.phase === '3F') { phases.L1 += P / 3; phases.L2 += P / 3; phases.L3 += P / 3; }
    else if (phases[r.phase] !== undefined) phases[r.phase] += P;
  }
  const cos = S ? Pk / S : 1;
  const Pt = Pk * (+pn.ks || 1);
  const It = Pt ? (Pt * 1000) / (Math.sqrt(3) * pn.U * cos) : 0;
  const vals = Object.values(phases), avg = (vals[0] + vals[1] + vals[2]) / 3;
  const unbalance = avg ? ((Math.max(...vals) - Math.min(...vals)) / avg) * 100 : 0;
  // en yüklü faz akımı (talep katsayısı uygulanmış, faz gerilimi)
  const Imax = (Math.max(...vals) * (+pn.ks || 1) * 1000) / (pn.U1 * cos);
  const feed = voltageDrop({ phase: 3, U: pn.U, P: Pt, cosphi: cos, L: +pn.feeder.L || 0, S: +pn.feeder.S || 1, mat: pn.feeder.mat || 'Cu', x: pn.x });
  const mainAuto = nextRating(Math.max(It, Imax));
  const main = +pn.mainIn > 0 ? +pn.mainIn : mainAuto;
  const feedAmp = main ? ampCheck(pn, pn.feeder, 3, main) : {};
  const res = { rows, phases, Pk, Pt, cos, It, Imax, unbalance, feed, main, mainAuto, feedAmp, warnMain: main && main < Math.max(It, Imax) - 1e-9 };
  applySelectivity(pn, res);
  return res;
}

/**
 * Çok panolu proje: her panonun tali panoları (parent = üst pano adı) üst panoya 3F çıkış devresi olarak eklenir
 * (P = tali panonun talep gücü). Kaynaktan itibaren toplam gerilim düşümü: Σ%e = üst panonun Σ%e'si + besleme %e (+ devre %e).
 * @returns {Map<string, object>} pano adı → sonuç (rows içinde virtual: true satırlar tali pano çıkışlarıdır)
 */
export function computeProject(list, src = null) {
  const scMap = projectShortCircuit(src, list);
  const byName = new Map(list.map((p) => [p.name, p]));
  const memo = new Map(), busy = new Set();
  // etkin Ze: girilmişse o; değilse üst panonun Ze'si + besleme kablosunun faz-PE döngü direnci (c=1,2; PE kesiti feeder.Spe ya da faz kesiti)
  const zeMemo = new Map();
  const zeOf = (pn, depth = 0) => {
    if (zeMemo.has(pn.name)) return zeMemo.get(pn.name);
    let z = null, derived = false;
    if (pn.Ze !== '' && pn.Ze != null && !isNaN(+pn.Ze)) z = +pn.Ze;
    else {
      const par = pn.parent && byName.get(pn.parent);
      const zp = par && depth < 50 ? zeOf(par, depth + 1).z : null;
      if (zp != null) {
        const f = pn.feeder || {}, k = (f.mat || 'Cu') === 'Al' ? 35 : 56, S = +f.S || 1, Spe = +f.Spe || S, L = +f.L || 0;
        z = zp + 1.2 * L / (k * S) + 1.2 * L / (k * Spe); derived = true;
      }
    }
    const r = { z, derived };
    zeMemo.set(pn.name, r);
    return r;
  };
  const calc = (pn) => {
    if (memo.has(pn.name)) return memo.get(pn.name);
    if (busy.has(pn.name)) throw new Error(`Pano besleme döngüsü: ${pn.name}`);
    busy.add(pn.name);
    const kids = list.filter((c) => c !== pn && c.parent === pn.name);
    const virtual = kids.map((c) => { const r = calc(c); return { no: '→' + c.name, desc: `${c.name} besleme`, phase: '3F', P: +r.Pt.toFixed(3), cos: +r.cos.toFixed(3), L: c.feeder.L, S: c.feeder.S, cable: c.feeder.cable, mat: c.feeder.mat || 'Cu', curve: c.feeder.curve || 'C', In: +c.feeder.In || r.main || 0, rcd: false, virtual: true, method: c.feeder.method, Iz: c.feeder.Iz }; });
    const ze = zeOf(pn);
    const sc = scMap?.get(pn.name)?.sc || null;
    const ik3Auto = !(+pn.Ik3 > 0) && sc;
    const eff = { ...pn };
    if (ze.derived) eff.Ze = ze.z;
    if (ik3Auto) eff.Ik3 = +(sc.Ik3 / 1000).toFixed(3);
    const res = computePanel(eff, virtual);
    res.Ze = ze.z; res.zeDerived = ze.derived; res.sc = sc; res.ik3Auto = !!ik3Auto; res.Ik3 = +eff.Ik3 || null;
    busy.delete(pn.name);
    memo.set(pn.name, res);
    return res;
  };
  for (const p of list) calc(p);
  memo.scSource = scMap?.source || null;
  // kümülatif gerilim düşümü (yukarıdan aşağı)
  const cum = (pn, depth = 0) => {
    const r = memo.get(pn.name);
    if (r.cumFeed != null) return r.cumFeed;
    const par = pn.parent && byName.get(pn.parent);
    r.cumFeed = (par && depth < 50 ? cum(par, depth + 1) : 0) + r.feed.pct;
    for (const row of r.rows) row.cum = r.cumFeed + row.pct;
    return r.cumFeed;
  };
  for (const p of list) cum(p);
  // tali pano ana şalteri ↔ üst panodaki çıkış cihazı
  for (const p of list) {
    const par = p.parent && byName.get(p.parent);
    if (!par) continue;
    const rp = memo.get(par.name), rc = memo.get(p.name);
    const v = rp.rows.find((x) => x.virtual && x.no === '→' + p.name);
    if (!v?.InUsed || !rc.main) continue;
    const up = { kind: 'MCB', curve: v.curve || 'C', In: v.InUsed };
    rc.mainSel = selectivity(up, mainDevice(p, rc.main), panelIk(p, rc.Ze));
    rc.mainSelUp = `${par.name} çıkışı ${v.curve || 'C'}${v.InUsed}`;
  }
  return memo;
}

/** Ana şalter cihaz tanımı */
export const mainDevice = (pn, In) => (pn.mainKind === 'MCCB' ? { kind: 'MCCB', In, Ii: +pn.mainIi || 10 * In } : { kind: 'MCB', curve: pn.mainCurve || 'C', In });
/** Pano baralarındaki en büyük kısa devre akımı (A): Ik3 girilmişse o, Ze'den Ik1 = U0/Ze; ikisinin büyüğü */
export function panelIk(pn, Ze) {
  const v = [];
  if (+pn.Ik3 > 0) v.push(+pn.Ik3 * 1000);
  if (Ze != null && +Ze > 0) v.push((pn.U1 || 230) / +Ze);
  return v.length ? Math.max(...v) : null;
}
/** Her devre için ana şaltere göre seçicilik */
function applySelectivity(pn, res) {
  if (!res.main) return;
  const up = mainDevice(pn, res.main);
  const Ik = panelIk(pn, pn.Ze === '' || pn.Ze == null ? null : +pn.Ze);
  res.Ik = Ik;
  for (const r of res.rows) if (r.InUsed) r.sel = selectivity(up, { kind: 'MCB', curve: r.curve || 'B', In: r.InUsed }, Ik);
}

/** Iz kontrolü: Ib ≤ In ≤ Iz' (MCB/kompakt şalterde I2 ≤ 1,45·In olduğundan I2 ≤ 1,45·Iz koşulu da sağlanır) */
export function ampCheck(pn, c, loaded, In) {
  const ins = c.ins || insulationOf(c.cable);
  const method = c.method || pn.method || 'C';
  const o = { ins, method, loaded, ambient: +pn.ambient || 30, group: +(c.group || pn.group) || 1, groupMode: pn.groupMode };
  if ((c.mat || 'Cu') !== 'Cu' || +c.Iz > 0) {
    const IzC = +c.Iz > 0 ? +c.Iz : null;
    return { ins, method, Iz: IzC, IzC, kt: 1, kg: 1, okIz: IzC == null ? null : In <= IzC + 1e-9, Sin: null, izManual: true };
  }
  const r = izCorrected(+c.S, o);
  return { ins, method, Iz: r?.Iz ?? null, IzC: r?.IzC ?? null, kt: r?.kt, kg: r?.kg, okIz: r ? In <= r.IzC + 1e-9 : null, Sin: In ? minSectionForIn(In, o) : null };
}

/** Kablo adını kesite göre güncelle (NYM/NYY/N2XH/H05/H07 kalıbı) */
export function cableName(c) {
  if (c.cable && !/^(NYM|NYY|H05|H07|N2X|NA2X)/i.test(c.cable)) return c.cable;
  const core = c.phase === '3F' ? '5x' : '3x';
  const base = (c.cable || '').split(' ')[0] || (c.phase === '3F' ? 'NYY' : 'NYM');
  return `${base} ${core}${String(c.S).replace('.', ',')}`;
}

/** Her devrenin kesitini Iz (In ≤ Iz') ve gerilim düşümü sınırını birlikte sağlayan en küçük standart kesite getirir; değişenleri döndürür */
export function sizeCircuits(pn, onlyIncrease = true) {
  const res = computePanel(pn);
  const changed = [];
  res.rows.forEach((r, i) => {
    const c = pn.circuits[i];
    if (!r.Sneed || r.izManual) return;
    if (onlyIncrease && r.Sneed <= +c.S) return;
    if (r.Sneed !== +c.S) { changed.push({ no: c.no, from: +c.S, to: r.Sneed }); c.S = r.Sneed; c.cable = cableName(c); }
  });
  return changed;
}
export { METHODS };

/** Tek fazlı devreleri en az yüklü faza dağıt (büyükten küçüğe) */
export function balancePhases(pn) {
  const load = { L1: 0, L2: 0, L3: 0 };
  for (const c of pn.circuits) if (c.phase === '3F') { load.L1 += c.P / 3; load.L2 += c.P / 3; load.L3 += c.P / 3; }
  const singles = pn.circuits.filter((c) => c.phase !== '3F').sort((a, b) => (+b.P || 0) - (+a.P || 0));
  for (const c of singles) {
    const ph = Object.keys(load).sort((a, b) => load[a] - load[b])[0];
    c.phase = ph; load[ph] += +c.P || 0;
  }
  return pn;
}

const f = (v, d = 2) => (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d });

/**
 * Tek hat şeması + cetvel varlıklarını üretir.
 * @param {number[]} at sol-üst köşe (çizim koordinatı)
 * @param {number} h yazı yüksekliği (çizim birimi)
 */
export function panelEntities(doc, pn, at, h, list = null, src = null) {
  const res = list ? computeProject(list, src).get(pn.name) : computePanel(pn);
  ensureSymbolBlock(doc, 'VC_MCB'); ensureSymbolBlock(doc, 'VC_KAK');
  const LY = 'E-TEK-HAT', LT = 'E-CETVEL';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#ffffff');
  if (!doc.layers.has(LT)) doc.addLayer(LT, '#00ffff');
  const E = [];
  const line = (x1, y1, x2, y2, layer = LY, extra = {}) => E.push({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 }, ...extra });
  const text = (s, x, y, th = h, rot = 0, ha = 0, va = 0, layer = LY, color = 256) => E.push({ type: 'TEXT', layer, colorIndex: color, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: rot, xScale: 1, halign: ha, valign: va });
  const sym = (name, x, y, size, rot = 0) => E.push({ type: 'INSERT', layer: LY, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: size, yScale: size, zScale: size, rotation: rot, columnCount: 1, rowCount: 1 });

  const [x0, y0] = at;
  const n = Math.max(1, pn.circuits.length);
  const sp = h * 9, sz = h * 5;
  const busY = y0 - h * 22;
  const busX0 = x0 + h * 4, busX1 = busX0 + sp * (n + 0.5);
  const feedX = busX0 + sp * 0.25 + (sp * (n - 1)) / 2;
  // başlık
  text(`${pn.name} TEK HAT ŞEMASI`, x0, y0, h * 1.6, 0, 0, 0, LY, 2);
  // besleme
  line(feedX, y0 - h * 3, feedX, y0 - h * 8);
  text(`${pn.feeder.cable}  L=${f(pn.feeder.L, 1)} m  %e=${f(res.feed.pct)}`, feedX + h, y0 - h * 5.5, h * 0.9);
  sym('VC_MCB', feedX, y0 - h * 8 - sz / 2, sz);
  text(`ANA ŞALTER 3x${res.main ?? '?'} A`, feedX + h * 1.5, y0 - h * 10.5, h);
  line(feedX, y0 - h * 8 - sz, feedX, busY);
  // bara
  line(busX0, busY, busX1, busY, LY, { lineweight: 13 });
  line(busX0, busY - h * 0.35, busX1, busY - h * 0.35);
  text(`L1-L2-L3-N-PE  ${pn.U}/${pn.U1} V  50 Hz`, busX0, busY + h * 0.6, h * 0.9);
  // devreler: tüm devreler ortak alt hizada biter
  const topDrop = h * 1.5, rcdH = sz + h;
  const yEnd = busY - topDrop - rcdH - sz - h * 22;
  res.rows.forEach((c, i) => {
    const x = busX0 + sp * (i + 0.75);
    let y = busY;
    line(x, y, x, y - topDrop); y -= topDrop;
    if (c.rcd) { sym('VC_KAK', x, y - sz / 2, sz); text('30 mA', x + h * 1.7, y - sz / 2, h * 0.75, 0, 0, 2); y -= sz; line(x, y, x, y - h); y -= h; }
    else { line(x, y, x, y - rcdH); y -= rcdH; }
    sym('VC_MCB', x, y - sz / 2, sz); y -= sz;
    line(x, y, x, yEnd);
    const lbl = [`${c.curve || 'B'}${c.InUsed ?? '?'} A`, c.cable, `L=${f(c.L, 1)} m  %e=${f(c.pct)}`, `${f(c.P)} kW  ${c.phase}`, c.desc];
    lbl.forEach((s, k) => text(s, x - h * 0.6 - k * h * 1.4, y - h * 0.8, h * 0.85, Math.PI / 2, 2, 0));
    text(c.no, x, yEnd - h * 0.6, h, 0, 1, 3);
  });
  // cetvel
  const cols = [['No', 3], ['Açıklama', 14], ['Faz', 3.5], ['P (kW)', 5], ['cos φ', 4], ['I (A)', 5], ['Koruma', 6], ['RCD', 4], ['Kablo', 11], ['L (m)', 4.5], ['%e', 4.5], ["Iz' (A)", 5]];
  const tw = cols.reduce((s, c) => s + c[1], 0) * h;
  const rowH = h * 1.8;
  let ty = yEnd - h * 6;
  const tx0 = x0;
  const hline = (y) => line(tx0, y, tx0 + tw, y, LT);
  text(`${pn.name} PANO HESAP CETVELİ`, tx0, ty + h * 1.2, h * 1.3, 0, 0, 0, LT, 2);
  const rowsData = [cols.map((c) => c[0]), ...res.rows.map((c) => [c.virtual ? '→' : c.no, c.desc, c.phase, f(c.P), f(c.cos), f(c.I, 1), `${c.curve || 'B'}${c.InUsed ?? '?'}`, c.rcd ? '30mA' : '-', c.cable, f(c.L, 1), f(c.pct), c.IzC == null ? '-' : f(c.IzC, 0) + (c.okIz === false ? ' !' : '')])];
  const top = ty;
  hline(ty);
  for (const r of rowsData) {
    let cx = tx0;
    r.forEach((s, k) => { text(String(s ?? ''), cx + h * 0.4, ty - rowH + h * 0.5, h * 0.85, 0, 0, 0, LT); cx += cols[k][1] * h; });
    ty -= rowH; hline(ty);
  }
  let cx = tx0;
  for (let k = 0; k <= cols.length; k++) { line(cx, top, cx, ty, LT); if (k < cols.length) cx += cols[k][1] * h; }
  // özet
  const sum = [
    `Kurulu güç: ${f(res.Pk)} kW   Eşzamanlılık: ${f(pn.ks)}   Talep gücü: ${f(res.Pt)} kW   cos φ (ort.): ${f(res.cos)}`,
    `Talep akımı: ${f(res.It, 1)} A (dengeli)   En yüklü faz: ${f(res.Imax, 1)} A   Ana şalter: 3x${res.main ?? '?'} A`,
    `Faz yükleri (kurulu): L1=${f(res.phases.L1)} kW  L2=${f(res.phases.L2)} kW  L3=${f(res.phases.L3)} kW   Dengesizlik: %${f(res.unbalance, 1)}`,
    `Besleme: ${pn.feeder.cable}, L=${f(pn.feeder.L, 1)} m, %e=${f(res.feed.pct)} (talep gücü ile)${res.cumFeed != null ? `, kaynaktan Σ%e=${f(res.cumFeed)}${pn.parent ? ` (üst pano ${pn.parent})` : ''}` : ''}`,
  ];
  sum.forEach((s, i) => text(s, tx0, ty - h * 2 - i * h * 1.7, h * 0.9, 0, 0, 0, LT));
  return { entities: E, res };
}

export function panelCsv(pn, list = null, src = null) {
  const res = list ? computeProject(list, src).get(pn.name) : computePanel(pn);
  const head = ['No', 'Açıklama', 'Faz', 'P (kW)', 'cos φ', 'I (A)', 'Koruma', 'RCD', 'Kablo', 'Kesit (mm²)', 'L (m)', '%e', "Iz' (A)", 'In ≤ Iz\'', 'Zs (Ω)', 'Zs·Ia ≤ U0', 'Σ%e kaynaktan'];
  const rows = res.rows.map((c) => [c.no, c.desc, c.phase, f(c.P), f(c.cos), f(c.I, 1), `${c.curve || 'B'}${c.InUsed ?? ''}`, c.rcd ? '30 mA' : '', c.cable, f(c.S), f(c.L, 1), f(c.pct), c.IzC == null ? '' : f(c.IzC, 1), c.okIz == null ? '' : c.okIz ? 'UYGUN' : 'YETERSİZ', c.loop ? f(c.loop.Zs, 3) : '', c.loop ? (c.loop.ok ? 'UYGUN' : 'YETERSİZ') : '', c.cum == null ? '' : f(c.cum)]);
  rows.push([]);
  rows.push(['Üst pano', pn.parent || '—'], ['Kaynaktan Σ%e (pano girişi)', res.cumFeed == null ? '' : f(res.cumFeed)], ['Kurulu güç (kW)', f(res.Pk)], ['Eşzamanlılık', f(pn.ks)], ['Talep gücü (kW)', f(res.Pt)], ['Talep akımı (A)', f(res.It, 1)], ['Ana şalter (A)', res.main ?? ''],
    ['L1 / L2 / L3 (kW)', `${f(res.phases.L1)} / ${f(res.phases.L2)} / ${f(res.phases.L3)}`], ['Dengesizlik (%)', f(res.unbalance, 1)],
    ['Döşeme / ortam / gruplama', `${pn.method || 'C'} / ${pn.ambient ?? 30} °C / ${pn.group || 1} devre`], ['Ik3 panoda / Icn (kA)', `${pn.Ik3 || '-'} / ${pn.Icn || '-'}`], ['Ze (Ω)', pn.Ze === '' || pn.Ze == null ? 'girilmedi' : f(pn.Ze, 3)],
    ['Iz kaynağı', 'IEC 60364-5-52 Tablo B.52.4 (PVC) / B.52.5 (XLPE), Cu; kθ B.52.14, kg B.52.17']);
  return '﻿' + [head, ...rows].map((r) => r.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
}

/** Proje panolarından kolon (dağıtım ağacı) şeması: kutular + besleme hatları ve etiketleri */
export function riserEntities(doc, list, at, h, src = null) {
  const res = computeProject(list, src);
  const LY = 'E-KOLON';
  if (!doc.layers.has(LY)) doc.addLayer(LY, '#ffbf00');
  const E = [];
  const line = (x1, y1, x2, y2) => E.push({ type: 'LINE', layer: LY, colorIndex: 256, startPoint: { x: x1, y: y1, z: 0 }, endPoint: { x: x2, y: y2, z: 0 } });
  const text = (s, x, y, th = h, ha = 0, rot = 0) => E.push({ type: 'TEXT', layer: LY, colorIndex: 256, text: String(s), startPoint: { x, y }, endPoint: { x, y }, textHeight: th, rotation: rot, xScale: 1, halign: ha, valign: ha ? 2 : 0 });
  const BW = h * 22, BH = h * 7, GX = h * 8, GY = h * 20;
  const names = new Set(list.map((p) => p.name));
  const kids = (p) => list.filter((c) => c !== p && c.parent === p.name);
  const roots = list.filter((p) => !p.parent || !names.has(p.parent));
  // yaprak sayısına göre yatay yerleşim
  const width = new Map();
  const W = (p) => { if (width.has(p.name)) return width.get(p.name); const k = kids(p); const w = k.length ? k.reduce((s, c) => s + W(c), 0) + GX * (k.length - 1) : BW; width.set(p.name, Math.max(w, BW)); return width.get(p.name); };
  const place = (p, x0, y) => {
    const w = W(p), cx = x0 + w / 2, r = res.get(p.name);
    // kutu
    const bx = cx - BW / 2;
    line(bx, y, bx + BW, y); line(bx + BW, y, bx + BW, y - BH); line(bx + BW, y - BH, bx, y - BH); line(bx, y - BH, bx, y);
    text(p.name, cx, y - BH * 0.3, h * 1.4, 1);
    text(`Pk=${f(r.Pk)} kW  Pt=${f(r.Pt)} kW`, cx, y - BH * 0.58, h * 0.85, 1);
    text(`Ana şalter 3x${r.main ?? '?'} A   Σ%e=${f(r.cumFeed ?? r.feed.pct)}${r.Ik3 ? `   Ik3=${f(r.Ik3)} kA` : ''}`, cx, y - BH * 0.82, h * 0.85, 1);
    const k = kids(p);
    if (!k.length) return;
    const busY = y - BH - GY * 0.35;
    line(cx, y - BH, cx, busY);
    let x = x0;
    const cxs = [];
    for (const c of k) { const cw = W(c); cxs.push(x + cw / 2); x += cw + GX; }
    if (cxs.length > 1) line(cxs[0], busY, cxs[cxs.length - 1], busY);
    k.forEach((c, i) => {
      const ccx = cxs[i], top = y - BH - GY;
      line(ccx, busY, ccx, top);
      const rc = res.get(c.name);
      const lbl = [`${c.feeder.cable}`, `L=${f(c.feeder.L, 1)} m  %e=${f(rc.feed.pct)}`];
      lbl.forEach((s, j) => text(s, ccx + h * 0.8, busY - h * (1.6 + j * 1.3), h * 0.8));
    });
    x = x0;
    k.forEach((c) => { const cw = W(c); place(c, x, y - BH - GY); x += cw + GX; });
  };
  text('KOLON ŞEMASI', at[0], at[1] + h * 3, h * 2);
  // kaynak
  let x = at[0];
  for (const r0 of roots) {
    const w = W(r0), cx = x + w / 2;
    text(`Kaynak → ${r0.feeder.cable}  L=${f(r0.feeder.L, 1)} m  %e=${f(res.get(r0.name).feed.pct)}`, cx + h * 0.8, at[1] - h * 1.5, h * 0.8);
    line(cx, at[1], cx, at[1] - h * 4);
    place(r0, x, at[1] - h * 4);
    x += w + GX * 2;
  }
  return { entities: E, res };
}
