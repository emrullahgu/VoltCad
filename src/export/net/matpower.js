// MATPOWER case dosyası (.m, sürüm 2) dışa aktarıcı (Dalga 2e-3) — vcnet'ten (core.js). Saf mantık, DOM yok.
// Belge: docs/features/netsolver.md
//
// MATPOWER pozitif bileşen (dengeli) modelidir; eşleme:
//   Bara: 1..N (vcnet sırası), baseKV = vcnet kV; enerjisiz bara type 4 (yalıtılmış).
//   Kaynak: Zs ≠ 0 ise iç bara (EMK arkası) + Zs dalı; ideal kaynakta üreteç doğrudan barada. İlk enerjili kaynak salınım
//           barası (type 3); diğerleri PV (type 2), Pg = VoltCAD çözümündeki EMK gücü (varsa; yoksa 0 — not düşülür), Vg = |E|.
//   Dal: r, x birim değer (Zbase = kV² / baseMVA), b = 0; sıfır empedans → x = 1e-6 (not).
//   Yük: bara başına üç fazın toplamı (Pd, Qd MW / MVAr). Sabit empedans yükleri Gs/Bs olarak (anma geriliminde güç),
//        sabit akım yükleri sabit güç kabul edilir (not). Tek fazlı yükler dengeli eşdeğere toplanır: nötr ve
//        dengesizlik etkisi MATPOWER'da yoktur — sonuç dengesiz VoltCAD çözümüyle yalnız dengeli ağda örtüşür.
import { fnum, oneLine } from './core.js';
import { tOut } from '../../i18n.js'; // betik yorumları / notlar: çıktı dili

const SQ3 = Math.sqrt(3);

/**
 * @param {object} V vcnet @param {{baseMVA?: number}} o
 * @returns {string}
 */
export function toMatpower(V, { baseMVA = 1 } = {}) {
  const notes = [...(V.notes || [])];
  const idx = new Map(V.buses.map((b, i) => [b.key, i + 1]));
  const kv = new Map(V.buses.map((b) => [b.key, b.kV]));
  const rows = V.buses.map((b) => ({ i: idx.get(b.key), type: b.energized ? 1 : 4, Pd: 0, Qd: 0, Gs: 0, Bs: 0, kV: b.kV, name: b.key }));
  const extra = [];
  const gens = [], branches = [];
  const zb = (k) => (k * k) / baseMVA;
  let iUsed = false;
  for (const d of V.loads) {
    const r = rows[idx.get(d.bus) - 1];
    if (!r) continue;
    if (d.model === 'Z') {
      // anma geriliminde çekilen güç; baraya göre (U/Ubase)² ölçeği
      const Ub = d.conn === '3F' ? kv.get(d.bus) : kv.get(d.bus) / SQ3;
      const k = Ub > 0 ? (Ub / d.kV) ** 2 : 1;
      r.Gs += (d.P / 1e3) * k; r.Bs -= (d.Q / 1e3) * k;
    } else { r.Pd += d.P / 1e3; r.Qd += d.Q / 1e3; if (d.model === 'I') iUsed = true; }
  }
  if (iUsed) notes.push(tOut('Sabit akım yükleri MATPOWER\'da sabit güç olarak yazıldı.'));
  if (V.loads.some((d) => d.conn !== '3F')) notes.push(tOut('Tek fazlı yükler bara başına dengeli eşdeğere toplandı (MATPOWER pozitif bileşen modelidir).'));
  let ref = false;
  let n = rows.length;
  for (const s of V.sources) {
    const b = rows[idx.get(s.bus) - 1];
    if (!b || b.type === 4) continue;
    if (s.connected === false) { if (!V.loads.some((d) => d.bus === s.bus)) b.type = 4; continue; }
    let gb = b.i;
    if (!s.ideal) {
      gb = ++n;
      extra.push({ i: gb, type: 1, Pd: 0, Qd: 0, Gs: 0, Bs: 0, kV: s.kV, name: `${s.key}_E` });
      branches.push({ f: gb, t: b.i, r: s.R / zb(s.kV), x: s.X / zb(s.kV), name: tOut('{key} iç empedans', { key: s.key }) });
    }
    const row = gb > rows.length ? extra[extra.length - 1] : b;
    row.type = ref ? 2 : 3;
    const res = V.results?.sources?.[s.key];
    const Pg = res ? res.Pemf / 1e3 : 0, Qg = res ? res.Qemf / 1e3 : 0;
    if (ref && !res) notes.push(tOut('{key}: VoltCAD sonucu yok — PV üreteç Pg = 0 yazıldı.', { key: s.key }));
    gens.push({ bus: gb, Pg, Qg, Vg: s.Epu, Va: s.angle, ref: !ref, name: s.key });
    ref = true;
  }
  if (!ref) notes.push(tOut('Enerjili kaynak yok — salınım barası tanımlanamadı.'));
  for (const l of V.lines) {
    const f = idx.get(l.from), t = idx.get(l.to);
    if (!f || !t) continue;
    const k = kv.get(l.from) || 0.4;
    branches.push({ f, t, r: l.zero ? 0 : l.R / zb(k), x: l.zero ? 1e-6 : (l.X / zb(k) || 1e-9), name: l.key });
  }
  const all = [...rows, ...extra];
  // salınım barasının açısı: ilk kaynak EMK açısı
  const va = new Map(gens.map((g) => [g.bus, g.Va]));
  const vm = new Map(gens.map((g) => [g.bus, g.Vg]));
  const fn = V.name || 'voltcad';
  const L = [];
  L.push(`function mpc = ${fn}`);
  L.push(`%${fn.toUpperCase()}  ` + tOut('VoltCAD ağ dışa aktarımı (vcnet sürüm {v}) — MATPOWER case biçimi 2', { v: V.version }));
  L.push('%   ' + tOut('Ad: {name}{mode}', { name: oneLine(V.title || V.name), mode: V.mode ? tOut(' · İşletme modu: {mode}', { mode: oneLine(V.mode) }) : '' }));
  L.push('%   ' + tOut('Pozitif bileşen (dengeli) eşdeğeri; birim değer, baseMVA aşağıda. Veriler proje kullanıcısınındır.'));
  for (const n of notes) L.push('%   ' + tOut('Not: {text}', { text: oneLine(n) }));
  L.push('');
  L.push("mpc.version = '2';");
  L.push(`mpc.baseMVA = ${fnum(baseMVA)};`);
  L.push('');
  L.push('%% ' + tOut('bara verisi'));
  L.push('%\tbus_i\ttype\tPd\tQd\tGs\tBs\tarea\tVm\tVa\tbaseKV\tzone\tVmax\tVmin');
  L.push('mpc.bus = [');
  for (const r of all) L.push(`\t${r.i}\t${r.type}\t${fnum(r.Pd)}\t${fnum(r.Qd)}\t${fnum(r.Gs)}\t${fnum(r.Bs)}\t1\t${fnum(vm.get(r.i) ?? 1)}\t${fnum(va.get(r.i) ?? 0)}\t${fnum(r.kV)}\t1\t1.1\t0.9;`);
  L.push('];');
  L.push('');
  L.push('%% ' + tOut('üreteç verisi'));
  L.push('%\tbus\tPg\tQg\tQmax\tQmin\tVg\tmBase\tstatus\tPmax\tPmin');
  L.push('mpc.gen = [');
  for (const g of gens) L.push(`\t${g.bus}\t${fnum(g.Pg)}\t${fnum(g.Qg)}\t9999\t-9999\t${fnum(g.Vg)}\t${fnum(baseMVA)}\t1\t9999\t-9999;`);
  L.push('];');
  L.push('');
  L.push('%% ' + tOut('dal verisi'));
  L.push('%\tfbus\ttbus\tr\tx\tb\trateA\trateB\trateC\tratio\tangle\tstatus\tangmin\tangmax');
  L.push('mpc.branch = [');
  for (const b of branches) L.push(`\t${b.f}\t${b.t}\t${fnum(b.r)}\t${fnum(b.x)}\t0\t0\t0\t0\t0\t0\t1\t-360\t360;`);
  L.push('];');
  L.push('');
  L.push('%% ' + tOut('bara adları (vcnet anahtarları)'));
  L.push('mpc.bus_name = {');
  for (const r of all) L.push(`\t'${r.name}';`);
  L.push('};');
  return L.join('\n') + '\n';
}
