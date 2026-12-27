// Dengesiz akış (unbal1) — ağ modeli üzerinde tam çalıştırma: işletme modu topolojisi + mevcut yük akışı ağı (buildLfNetwork)
// + faz bağlantısı / hat tanımı (doc.net lines, loadConn) → src/net/unbal.js çözücüsü. Saf mantık, DOM yok.
// Ayrı modüldür: unbal.js ↔ model.js ↔ loadflow.js içe aktarma döngüsü oluşmasın. Belge: docs/features/unbal1.md
import { topology } from './opmodes.js';
import { buildLfNetwork, normalizeLfSettings, pickMode, solveLoadFlow, summarize, runLoadFlow } from './loadflow.js';
import { solveUnbalanced, summarizeUnbal, fromLfNetwork, normalizeUbSettings, ubFindings } from './unbal.js';
import { affectedNodes, connectedNodes, idealSourceNodes } from './eksikboy.js';
import { t } from '../i18n.js';

/**
 * YUKAKISI kompanzasyon kayıtları (lfSettings.comp) mevcut yük akışındaki gibi sabit empedanslı 3F kondansatör yükü olarak
 * eklenir (runLoadFlow'un seçtiği devredeki güç Qsw); karşılaştırma da aynı ağ üzerinde yapılır.
 * @param {{M, mode?, settings?, lfSettings?, lookup?, panelRes?, compare?: boolean, lf?: object}} o
 *   compare: mevcut yük akışını (solveLoadFlow) da çözüp düğüm başına en büyük gerilim farkını verir (yalnız kablo modeli dallarında anlamlı)
 *   lf: aynı mod ve ayarlarla hazır runLoadFlow sonucu (verilmezse kompanzasyon varsa hesaplanır)
 * @returns {{settings, mode, T, net, R, S, issues, findings, compare?}}
 */
export function runUnbalanced({ M, mode = null, settings = {}, lfSettings = {}, lookup = null, panelRes = null, compare = false, lf = null }) {
  const st = normalizeUbSettings(settings);
  const lst = normalizeLfSettings(lfSettings);
  const md = mode && typeof mode === 'object' ? mode : pickMode(M, mode ?? st.mode ?? lst.mode);
  const T = topology(M, md);
  const extraLoads = compLoads({ M, md, lst, lookup, panelRes, lf });
  const B = buildLfNetwork(M, T, lst, { lookup, panelRes, extraLoads });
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
    issues.push({ code: 'noSource', severity: 'error', text: t('Enerjili kaynak yok — dengesiz akış yapılamadı'), ids: [], source: 'unbal' });
    return { settings: st, mode: md, T, net: conv.net, R: null, S: null, issues, findings: issues.filter((i) => i.severity !== 'info') };
  }
  const R = solveUnbalanced(conv.net, { maxIt: st.maxIt, tol: st.tol, diversity: lst.diversity });
  const S = summarizeUnbal(R);
  // Hat tanımı empedansı kendisi veren dalda kablo boyu / kesiti gerekmez; kalan bilinmeyen dalların beslediği düğümler işaretlenir
  const cable = new Set(conv.net.branches.filter((b) => b.meta?.lineType === 'cable').map((b) => b.id));
  const unknown = B.unknown.filter((u) => cable.has(u.id)), given = new Set(B.unknown.filter((u) => !cable.has(u.id)).map((u) => u.id));
  for (let i = issues.length - 1; i >= 0; i--) if ((issues[i].code === 'noImpedance' || issues[i].code === 'buswayX') && given.has(issues[i].ids?.[0])) issues.splice(i, 1);
  const miss = affectedNodes(unknown, B.net.branches, B.net.sources.map((s) => s.id));
  const load = issues.find((i) => i.code === 'loadData'); // gücü / cos φ'si girilmemiş yük: bağlı olduğu adanın tamamı
  const isl = load ? connectedNodes(load.ids, B.net.branches) : null, names = load ? load.ids.slice(0, 5).map((k) => M.nodes.get(k)?.name || k) : [];
  const ideal = idealSourceNodes(M, B.net), srcs = ideal.names.map((name) => t('{name}: kaynak verisi yok', { name })); // kaynak empedansı 0: VUF olduğundan küçük
  for (const [k, n] of S.nodes) n.missing = [...(miss.get(k) || []), ...(isl?.has(k) ? names : []), ...(ideal.nodes.has(k) ? srcs : [])];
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

/**
 * Kompanzasyon kondansatörleri → buildLfNetwork extraLoads (src/net/loadflow.js runLoadFlow ile aynı kayıt biçimi).
 * Devredeki güç (Qsw: sabit ya da otomatik kademe seçimi) runLoadFlow sonucundan alınır.
 */
export function compLoads({ M, md, lst, lookup = null, panelRes = null, lf = null }) {
  if (!lst.comp?.some((c) => c.on)) return [];
  const same = lf && Array.isArray(lf.comp) && (lf.mode === md || (lf.mode?.id != null && lf.mode.id === md?.id));
  let L = same ? lf : null;
  if (!L) { try { L = runLoadFlow({ M, mode: md, settings: lst, lookup, panelRes }); } catch { L = null; } }
  const out = [];
  for (const c of L?.comp || []) {
    if (!(c.Qsw > 0)) continue;
    const name = M.nodes.get(c.bus)?.name || c.bus;
    out.push({ id: `CAP:${c.bus}`, node: c.bus, conn: '3F', P: 0, Q: -c.Qsw, model: 'Z', Unom: c.Un, fixed: true, meta: { cap: true, name: t('{name} kompanzasyon', { name }) } });
  }
  return out;
}
