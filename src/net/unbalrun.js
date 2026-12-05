// Dengesiz akış (unbal1) — ağ modeli üzerinde tam çalıştırma: işletme modu topolojisi + mevcut yük akışı ağı (buildLfNetwork)
// + faz bağlantısı / hat tanımı (doc.net lines, loadConn) → src/net/unbal.js çözücüsü. Saf mantık, DOM yok.
// Ayrı modüldür: unbal.js ↔ model.js ↔ loadflow.js içe aktarma döngüsü oluşmasın. Belge: docs/features/unbal1.md
import { topology } from './opmodes.js';
import { buildLfNetwork, normalizeLfSettings, pickMode, solveLoadFlow, summarize } from './loadflow.js';
import { solveUnbalanced, summarizeUnbal, fromLfNetwork, normalizeUbSettings, ubFindings } from './unbal.js';

/**
 * @param {{M, mode?, settings?, lfSettings?, lookup?, panelRes?, compare?: boolean}} o
 *   compare: mevcut yük akışını (solveLoadFlow) da çözüp düğüm başına en büyük gerilim farkını verir (yalnız kablo modeli dallarında anlamlı)
 * @returns {{settings, mode, T, net, R, S, issues, findings, compare?}}
 */
export function runUnbalanced({ M, mode = null, settings = {}, lfSettings = {}, lookup = null, panelRes = null, compare = false }) {
  const st = normalizeUbSettings(settings);
  const lst = normalizeLfSettings(lfSettings);
  const md = mode && typeof mode === 'object' ? mode : pickMode(M, mode ?? st.mode ?? lst.mode);
  const T = topology(M, md);
  const B = buildLfNetwork(M, T, lst, { lookup, panelRes });
  const issues = [...B.issues.filter((i) => i.severity !== 'info' || i.code === 'phaseAssumed')];
  const conns = new Map();
  for (const n of M.nodes.values()) if (n.kind === 'load' && (n.connSet || n.wiring)) conns.set(n.id, { conn: n.connSet ? n.conn : null, wiring: n.wiring });
  const lines = new Map();
  for (const b of M.branches.values()) if (b.line) lines.set(b.id, b.line);
  // devre dalları: 1F devre yalnız kendi fazını taşır (hat tanımında faz verilmemişse)
  const phases = (bid) => {
    const b = M.branches.get(bid);
    if (b?.kind !== 'circuit') return null;
    const ld = M.nodes.get(b.b);
    const c = ld?.conn;
    return c && c !== 'abc' ? (c === 'ca' ? 'ac' : c) : null;
  };
  const conv = fromLfNetwork(B.net, { lines, conns, phases, f: st.f });
  issues.push(...conv.issues);
  if (!conv.net.source) {
    issues.push({ code: 'noSource', severity: 'error', text: 'Enerjili kaynak yok — dengesiz akış yapılamadı', ids: [], source: 'unbal' });
    return { settings: st, mode: md, T, net: conv.net, R: null, S: null, issues, findings: issues.filter((i) => i.severity !== 'info') };
  }
  const R = solveUnbalanced(conv.net, { maxIt: st.maxIt, tol: st.tol, diversity: lst.diversity });
  const S = summarizeUnbal(R);
  issues.push(...S.issues);
  const isBus = (id) => M.nodes.get(id)?.kind === 'bus';
  const fnd = ubFindings(S, st, { isBus });
  issues.push(...fnd);
  const out = { settings: st, lfSettings: lst, mode: md, T, net: conv.net, R, S, issues, totals: S.totals, converged: S.converged, iterations: S.iterations };
  if (compare) {
    const L = solveLoadFlow(B.net, { maxIt: lst.maxIt, tol: lst.tol, diversity: lst.diversity });
    const LS = summarize(L, { vdRef: lst.vdRef });
    let dmax = 0;
    for (const [k, n] of S.nodes) {
      const o = LS.nodes.get(k);
      if (!n.energized || !o?.energized) continue;
      for (let c = 0; c < 3; c++) if (n.mag[c] != null) dmax = Math.max(dmax, Math.abs(n.mag[c] - o.mag[c]) / (n.U0 || 230));
    }
    out.compare = { maxDiffPu: dmax, converged: L.converged };
  }
  return out;
}
