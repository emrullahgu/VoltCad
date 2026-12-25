// OpenDSS betiği (.dss) dışa aktarıcı (Dalga 2e-3) — vcnet'ten (core.js). Saf mantık, DOM yok.
// Belge: docs/features/netsolver.md · Doğrulama: tools/validate/lf_compare.py (OpenDSSDirect.py ile, isteğe bağlı)
//
// Model eşlemesi (VoltCAD yük akışı ile birebir; dengesiz 4 iletkenli):
//   Kaynak     → Vsource (ilk kaynak "New Circuit"), yıldız noktası toprakta (düğüm 0); Z1 = Z0 = Zs (fazlar arası kuplaj yok).
//   Dal        → Line phases=4, length=1 units=none, rmatrix/xmatrix köşegen [R R R Rn] / [X X X Xn] (Ω, karşılıklı terim yok),
//                kapasite yok. Nötr iletkeni kaynak barasında toprağa (düğüm 0), diğer baralarda düğüm 4'e bağlanır.
//   Sıfır empedanslı dal → Line switch=yes (OpenDSS küçük empedans atar).
//   Yük        → Load: 1F faz-nötr (bus.p.4), 3F üçgen (bus.1.2.3, conn=delta); model P→1, Z→2, I→5;
//                vminpu=0.5 / vmaxpu=1.5 (OpenDSS varsayılanı 0,95 altında yükü sabit empedansa çevirir; VoltCAD çevirmez).
// OpenDSS adları büyük/küçük harf duyarsızdır ve '.' düğüm ayracıdır: vcnet anahtarları bu kurala uyar.
import { fnum, oneLine } from './core.js';
import { tOut } from '../../i18n.js'; // betik yorumları: çıktı dili

const MODEL = { P: 1, Z: 2, I: 5 };
const PH = { L1: 1, L2: 2, L3: 3 };
const TINY = 1e-6; // Ω — ideal kaynak / tek iletkeni sıfır dal için

/**
 * @param {object} V vcnet
 * @param {{solve?: boolean, header?: string[]}} o solve: betik sonunda Solve ve gerilim raporu komutları
 * @returns {string}
 */
export function toDss(V, { solve = true, header = [] } = {}) {
  const L = [];
  const srcBus = new Set(V.sources.map((s) => s.bus));
  const nNode = (bus) => (srcBus.has(bus) ? 0 : 4);
  const live = new Set(V.buses.filter((b) => b.energized).map((b) => b.key));
  L.push('! ' + tOut('VoltCAD ağ dışa aktarımı — OpenDSS betiği (vcnet sürüm {v})', { v: V.version }));
  L.push('! ' + tOut('Ad: {name}{mode} · {buses} bara, {lines} dal, {loads} yük', { name: oneLine(V.title || V.name), mode: V.mode ? tOut(' · İşletme modu: {mode}', { mode: oneLine(V.mode) }) : '', buses: V.buses.length, lines: V.lines.length, loads: V.loads.length }));
  L.push('! ' + tOut('Birimler: kV, Ω (dal toplamı; length=1 units=none), kW, kVAr. 4 iletkenli (L1 L2 L3 N) dengesiz model.'));
  L.push('! ' + tOut('Veriler proje kullanıcısınındır; VoltCAD örnekleri KURGUSALDIR.'));
  for (const h of header) L.push('! ' + oneLine(h));
  for (const n of V.notes || []) L.push('! ' + tOut('Not: {text}', { text: oneLine(n) }));
  L.push('');
  L.push('Clear');
  L.push(`Set DefaultBaseFrequency=${fnum(V.f)}`);
  const src = V.sources.filter((s) => live.has(s.bus) && s.connected !== false);
  if (!src.length) { L.push('! ' + tOut('Enerjili kaynak yok — devre tanımlanamadı')); return L.join('\n') + '\n'; }
  const zs = (s) => (s.ideal ? [TINY, TINY * 10] : [s.R, s.X]);
  const vs = (s) => `basekv=${fnum(s.kV)} pu=${fnum(s.Epu)} angle=${fnum(s.angle)} phases=3 bus1=${s.bus}.1.2.3 R1=${fnum(zs(s)[0])} X1=${fnum(zs(s)[1])} R0=${fnum(zs(s)[0])} X0=${fnum(zs(s)[1])}`;
  L.push(`New Circuit.${V.name} ${vs(src[0])}${src[0].ideal ? '   ! ' + tOut('ideal kaynak (küçük empedans)') : ''}`);
  for (const s of src.slice(1)) L.push(`New Vsource.${s.key} ${vs(s)}${s.ideal ? '   ! ' + tOut('ideal kaynak (küçük empedans)') : ''}`);
  L.push('');
  L.push('! ---- ' + tOut('dallar'));
  for (const l of V.lines) {
    if (!live.has(l.from) || !live.has(l.to)) continue;
    const b1 = `${l.from}.1.2.3.${nNode(l.from)}`, b2 = `${l.to}.1.2.3.${nNode(l.to)}`;
    const cm = `! ${oneLine(l.name)}${l.cable ? ` (${oneLine(l.cable)})` : ''}`;
    if (l.zero) { L.push(`New Line.${l.key} phases=4 bus1=${b1} bus2=${b2} switch=yes   ${cm}`); continue; }
    const r = l.R || TINY, x = l.X, rn = l.Rn || TINY, xn = l.Xn;
    const mat = (a, b) => `[${fnum(a)} | 0 ${fnum(a)} | 0 0 ${fnum(a)} | 0 0 0 ${fnum(b)}]`;
    L.push(`New Line.${l.key} phases=4 bus1=${b1} bus2=${b2} length=1 units=none rmatrix=${mat(r, rn)} xmatrix=${mat(x, xn)} cmatrix=[0 | 0 0 | 0 0 0 | 0 0 0 0]   ${cm}`);
  }
  L.push('');
  L.push('! ---- ' + tOut('yükler'));
  for (const d of V.loads) {
    if (!live.has(d.bus) || (!d.P && !d.Q)) continue;
    const common = `kW=${fnum(d.P)} kvar=${fnum(d.Q)} model=${MODEL[d.model] || 1} vminpu=0.5 vmaxpu=1.5`;
    if (d.conn === '3F') L.push(`New Load.${d.key} phases=3 bus1=${d.bus}.1.2.3 conn=delta kV=${fnum(d.kV)} ${common}   ! ${oneLine(d.name)}`);
    else L.push(`New Load.${d.key} phases=1 bus1=${d.bus}.${PH[d.conn] || 1}.${nNode(d.bus)} conn=wye kV=${fnum(d.kV)} ${common}   ! ${oneLine(d.name)}`);
  }
  L.push('');
  const bases = [...new Set(V.buses.map((b) => b.kV))].sort((a, b) => a - b);
  L.push(`Set VoltageBases=[${bases.map((v) => fnum(v)).join(' ')}]`);
  L.push('CalcVoltageBases');
  if (solve) {
    L.push('Set Mode=Snapshot');
    L.push('Set MaxIterations=100');
    L.push('Solve');
    L.push('! Show Voltages LN Nodes');
    L.push('! Export Voltages');
  }
  return L.join('\n') + '\n';
}
