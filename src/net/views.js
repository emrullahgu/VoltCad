// Ağ görünümleri ve işletme modu paftaları (Dalga 3D agtasarim, SIMARIS/EPLAN araştırması §5.3 S21) — saf mantık, DOM yok.
// Arayüz: src/ext/agtasarim.js (AGGORUNUM / NETVIEWS) · Belge: docs/features/agtasarim.md · Testler: tests/agtasarim*.test.js
//
// Ağ modelinden (src/net/model.js — SALT OKUNUR; modele yazılmaz) her işletme modu için bir tek hat paftası üretir:
//   1. Yerleşim (moddan BAĞIMSIZ — her pafta aynı ağı aynı yerde gösterir; yalnız anahtar durumları ve renkler değişir):
//      katmanlı ağaç, Sugiyama benzeri basit sıralama. Katman 0 kaynaklar, katman 1 kök baralar, sonraki katmanlar tali
//      baralar ve devreler. Yönlü dallar (giriş, besleme, devre: a → b) ağacı kurar; her düğümün birincil ebeveyni
//      kaynaklardan genişlik öncelikli aramada ilk ulaşılan düğümdür (M.sources sırası). Kuplajlar ağaç kenarı değildir:
//      kök baralar kuplaj bileşenlerine göre yan yana dizilir (kuplajla bağlı baralar komşu olur), kuplaj baraların
//      üstündeki bir şeritte yatay çizilir. Alt ağaç genişliği yaprak (devre) sayısıyla orantılıdır (riserEntities ile aynı
//      ilke, panel.js); çocuklar doğal sırada (önce devreler, sonra tali panolar).
//   2. Mod paftası: src/net/opmodes.js topology(M, mod) (salt okunur) — şalter durumu switchState, enerjili ada ve
//      besleyen kaynak. Renk kuralları (VoltCAD kabulü; SCADA tek hat geleneği, standart hükmü değildir):
//        kapalı şalter kırmızı (1), açık şalter yeşil (3) ve açık bıçak çizimi; enerjili hat besleyen kaynağın paleti
//        (mavi 5, turuncu 30, magenta 6, camgöbeği 4 …), enerjisiz hat gri (8).
//   3. Görünümler (S21): cihaz / yük akışı / kısa devre / enerji etiketleri ayrı katmanlarda (E-NET-CIHAZ, E-NET-YUK,
//      E-NET-KD, E-NET-ENR); temel çizim E-NET, antet E-NET-ANTET. Katman durumlarıyla (LAYERSTATE) görünüm seçilir.
//   4. Semboller VoltCAD'in kendi basit çizimleridir, IEC 60617 gösterim geleneğini izler (iki daireli trafo, daire içinde
//      G jeneratör, kare + köşegen evirici / KGK, çarpılı kontak kesici); sembol kütüphanesi verisi kopyalanmadı.
//   Kâğıt: A3 → A2 → A1 → A0 (yatay) içinde ölçek 1'de sığan en küçüğü; A0'a sığmazsa küçültülür (ölçek < 1).
import { stripParallel } from '../cabletext.js';
import { natural, sourceKindOut, branchType } from './model.js';
import { topology, switchState, modesOf, modeKindOut } from './opmodes.js';
import { t, tOut, numLocale, getOutLang, tcOut } from '../i18n.js';

export const VIEWS_VERSION = 1;
/** Görünüm türleri → katman */
export const VIEW_KINDS = {
  device: { label: t('Cihaz'), layer: 'E-NET-CIHAZ', color: 7 },
  load: { label: t('Yük akışı'), layer: 'E-NET-YUK', color: 5 },
  sc: { label: t('Kısa devre'), layer: 'E-NET-KD', color: 1 },
  energy: { label: t('Enerji'), layer: 'E-NET-ENR', color: 30 },
};
/** Görünüm adı — çizime (antet) yazılan biçim: çıktı dili */
export function viewLabelOut(v) {
  switch (v) {
    case 'device': return tOut('Cihaz');
    case 'load': return tOut('Yük akışı');
    case 'sc': return tOut('Kısa devre');
    case 'energy': return tOut('Enerji');
    default: return v;
  }
}
export const VIEW_KEYS = Object.keys(VIEW_KINDS);
export const BASE_LAYER = 'E-NET';
export const ANTET_LAYER = 'E-NET-ANTET';
/** Pafta katmanları ve renkleri (ACI) */
export const VIEW_LAYERS = { [BASE_LAYER]: 7, [ANTET_LAYER]: 8, ...Object.fromEntries(Object.values(VIEW_KINDS).map((v) => [v.layer, v.color])) };
const ACI_HEX = { 1: '#ff0000', 3: '#00ff00', 5: '#0000ff', 7: '#ffffff', 8: '#808080', 30: '#ff7f00' };
/** Katman rengi "#rrggbb" (applyOps layer props) */
export const layerHex = (name) => ACI_HEX[VIEW_LAYERS[name]] || '#ffffff';
/** Renk kuralları (ACI) */
export const VIEW_COLORS = Object.freeze({ closed: 1, open: 3, dead: 8, palette: Object.freeze([5, 30, 6, 4, 40, 200, 150, 220]) });
/** Kâğıtlar (yatay, mm) */
export const PAPERS = Object.freeze([['A3', 420, 297], ['A2', 594, 420], ['A1', 841, 594], ['A0', 1189, 841]]);
/** Yerleşim ölçüleri (ölçek 1, mm) */
export const GRID = Object.freeze({ col: 22, src: 0, lane: -32, bus: -48, row: 62, loadLen: 34, text: 2.5, margin: 15, title: 22 });

const str = (v) => (v == null ? '' : String(v));
const nf = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { minimumFractionDigits: 0, maximumFractionDigits: d }));
/** Eski (v1) pafta anahtarı: ASCII dışı karakterler '_' — farklı kimlikler çakışabilir; yalnız eski paftaları bulmak için */
export const pageKeyLegacy = (modeId) => str(modeId).replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 40) || 'mod';
/** FNV-1a 32 bit (onaltılık, 8 hane) */
const fnv8 = (s) => { let h = 0x811c9dc5; for (const ch of s) { h ^= ch.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); };
/**
 * Pafta anahtarı (nesne işareti _vcnet = "pg:<anahtar>" — DXF XDATA "agview"). Kimlik zaten güvenli karakterlerden
 * oluşuyor ve ≤ 40 karakterse olduğu gibi; değilse (Türkçe karakter, boşluk, uzun ad) 31 karakterlik kısaltma + "." +
 * özgün kimliğin 8 haneli özeti — "EM-GÜÇ" ile "EM-GÖÇ" farklı anahtar alır.
 */
export const pageKey = (modeId) => {
  const s = str(modeId);
  if (/^[A-Za-z0-9_.-]{1,40}$/.test(s)) return s;
  if (!s) return 'mod';
  return `${s.replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 31)}.${fnv8(s)}`;
};
export const PAGE_MARK_RE = /^pg:[A-Za-z0-9_.-]{1,40}$/;

// ---------------------------------------------------------------- yerleşim (moddan bağımsız)
const DIRECTED = new Set(['incomer', 'feeder', 'circuit']);
const SRC_GAP = 2.2; // aynı baraya bağlı kaynaklar arası (sütun genişliği katı; etiketler çakışmasın)

/**
 * Katmanlı ağaç yerleşimi. Girdi değişmez.
 * @returns {{pos: Map(id → {x, y, depth, kind}), bars: Map(busId → {x0, x1, y}), parent: Map(id → {from, branch}),
 *            kids: Map(id → id[]), roots: string[], lanes: Map(couplingId → y), width, minY, depthMax}}
 */
export function layoutNet(M, o = {}) {
  const G = { ...GRID, ...(o.grid || {}) };
  const parent = new Map(), kids = new Map(), seen = new Set(M.sources);
  const q = [...M.sources];
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    for (const bid of M.adj.get(k) || []) {
      const b = M.branches.get(bid);
      if (!DIRECTED.has(b.kind) || b.a !== k || seen.has(b.b)) continue;
      seen.add(b.b); parent.set(b.b, { from: k, branch: bid }); q.push(b.b);
    }
  }
  // ulaşılamayan baralar (yalnız kuplajla / döngüdeki panolar) ve yükleri: kök sayılır
  for (const n of M.nodes.values()) {
    if (seen.has(n.id) || n.kind !== 'bus') continue;
    const st = [n.id];
    seen.add(n.id);
    while (st.length) {
      const k = st.pop();
      for (const bid of M.adj.get(k) || []) {
        const b = M.branches.get(bid);
        if (!DIRECTED.has(b.kind) || b.a !== k || seen.has(b.b)) continue;
        seen.add(b.b); parent.set(b.b, { from: k, branch: bid }); st.push(b.b);
      }
    }
  }
  for (const [k, p] of parent) {
    if (M.nodes.get(p.from)?.kind === 'source') continue; // kaynak → bara: kökler ayrıca dizilir
    if (!kids.has(p.from)) kids.set(p.from, []);
    kids.get(p.from).push(k);
  }
  const kindRank = (id) => (M.nodes.get(id).kind === 'load' ? 0 : 1);
  for (const arr of kids.values()) arr.sort((a, b) => kindRank(a) - kindRank(b) || natural(M.nodes.get(a).name, M.nodes.get(b).name));

  // kök baralar: birincil ebeveyni kaynak olan ya da ebeveynsiz baralar; kaynak sırasıyla, kuplaj bileşenleri komşu
  const isRoot = (n) => n.kind === 'bus' && (!parent.has(n.id) || M.nodes.get(parent.get(n.id).from).kind === 'source');
  const rootSet = new Set([...M.nodes.values()].filter(isRoot).map((n) => n.id));
  const firstSrc = (id) => { const p = parent.get(id); return p ? M.sources.indexOf(p.from) : 1e9; };
  const rootSeed = [...rootSet].sort((a, b) => firstSrc(a) - firstSrc(b) || natural(M.nodes.get(a).name, M.nodes.get(b).name));
  // kuplaj komşuluğu (kökler arası; tali baradaki kuplaj için kökü kullan)
  const rootOf = (id) => { let k = id, g = 0; while (k && !rootSet.has(k) && g++ < 1e5) k = parent.get(k)?.from; return rootSet.has(k) ? k : null; };
  const cAdj = new Map();
  for (const b of M.branches.values()) {
    if (b.kind !== 'coupling') continue;
    const ra = rootOf(b.a), rb = rootOf(b.b);
    if (!ra || !rb || ra === rb) continue;
    for (const [x, y] of [[ra, rb], [rb, ra]]) { if (!cAdj.has(x)) cAdj.set(x, []); if (!cAdj.get(x).includes(y)) cAdj.get(x).push(y); }
  }
  const roots = [], placed = new Set();
  for (const r of rootSeed) {
    if (placed.has(r)) continue;
    const qq = [r]; placed.add(r);
    for (let i = 0; i < qq.length; i++) {
      roots.push(qq[i]);
      for (const o2 of (cAdj.get(qq[i]) || []).slice().sort((a, b) => rootSeed.indexOf(a) - rootSeed.indexOf(b))) if (!placed.has(o2)) { placed.add(o2); qq.push(o2); }
    }
  }
  // kaynak → bağlandığı baralar (giriş dalları)
  const srcBuses = new Map();
  for (const s of M.sources) srcBuses.set(s, (M.adj.get(s) || []).map((bid) => M.branches.get(bid)).filter((b) => b.kind === 'incomer').map((b) => b.b));
  const busSrcs = new Map();
  for (const [s, bs] of srcBuses) for (const b of bs) { if (!busSrcs.has(b)) busSrcs.set(b, []); busSrcs.get(b).push(s); }

  // genişlik
  const width = new Map();
  const W = (id) => {
    if (width.has(id)) return width.get(id);
    width.set(id, G.col); // döngü koruması
    const n = M.nodes.get(id);
    const ks = kids.get(id) || [];
    let w = ks.length ? ks.reduce((s, c) => s + W(c), 0) : G.col;
    if (n.kind === 'bus') w = Math.max(w, G.col * 2, (busSrcs.get(id)?.length || 0) * G.col * SRC_GAP, (n.name.length * G.text * 0.75) + G.col * 0.5);
    width.set(id, w);
    return w;
  };
  const pos = new Map(), bars = new Map();
  let depthMax = 1;
  const place = (id, x0, depth) => {
    const n = M.nodes.get(id), w = W(id);
    const y = G.bus - (depth - 1) * G.row;
    depthMax = Math.max(depthMax, depth);
    const ks = kids.get(id) || [];
    if (n.kind === 'load') { pos.set(id, { x: x0 + w / 2, y: y - G.loadLen, depth, kind: 'load', top: y }); return; }
    pos.set(id, { x: x0 + w / 2, y, depth, kind: 'bus' });
    let x = x0;
    const cx = [];
    for (const c of ks) {
      const cw = W(c);
      if (M.nodes.get(c).kind === 'load') pos.set(c, { x: x + cw / 2, y: y - G.loadLen, depth: depth + 1, kind: 'load', top: y });
      else place(c, x, depth + 1);
      cx.push(x + cw / 2);
      x += cw;
    }
    const srcX = (busSrcs.get(id) || []).map((_, i, a) => x0 + w / 2 + (i - (a.length - 1) / 2) * G.col * SRC_GAP);
    const xs = [...cx, ...srcX, x0 + w / 2];
    bars.set(id, { x0: Math.min(...xs) - G.col * 0.35, x1: Math.max(...xs) + G.col * 0.35, y });
    if (ks.some((c) => M.nodes.get(c).kind === 'load')) depthMax = Math.max(depthMax, depth + 1);
  };
  let x = 0;
  for (const r of roots) { place(r, x, 1); x += W(r) + G.col; }
  // kaynaklar: bağlandığı ilk baranın üstünde (aynı baraya birden çok kaynak: yan yana); bağsız kaynak sona
  for (const s of M.sources) {
    const bs = srcBuses.get(s) || [];
    const b0 = bs.find((b) => pos.has(b));
    if (b0) {
      const list = busSrcs.get(b0) || [s], i = list.indexOf(s), p = pos.get(b0);
      pos.set(s, { x: p.x + (i - (list.length - 1) / 2) * G.col * SRC_GAP, y: G.src, depth: 0, kind: 'source' });
    } else { pos.set(s, { x: x + G.col / 2, y: G.src, depth: 0, kind: 'source' }); x += G.col; }
  }
  // kuplaj şeritleri
  const lanes = new Map();
  let li = 0;
  for (const b of M.branches.values()) if (b.kind === 'coupling' && pos.has(b.a) && pos.has(b.b)) lanes.set(b.id, G.lane + (li++ % 3) * 4);
  // ağaç dışı yönlü dallar (iki yönden beslenen / gözlü ağ: hedefin birincil ebeveyni başka dal) — ayrı şeritte çizilir.
  // Şerit: hedef daha derindeyse hedef baranın hemen üstü, değilse iki baranın üstü (kuplaj şeridinin altı).
  const treeBr = new Set([...parent.values()].map((p) => p.branch));
  const extra = new Map();
  let ei = 0;
  for (const b of M.branches.values()) {
    if (b.kind === 'incomer' || !DIRECTED.has(b.kind) || treeBr.has(b.id) || !bars.has(b.a) || !pos.has(b.b)) continue;
    const A = bars.get(b.a), tb = bars.get(b.b), ty = tb ? tb.y : pos.get(b.b).top;
    if (ty == null) continue;
    const y = ty < A.y - 1e-9 ? ty + G.row * 0.3 + (ei % 3) * 3 : Math.max(A.y, ty) + 6 + (ei % 3) * 3;
    ei++;
    extra.set(b.id, y);
  }
  let minX = Infinity, maxX = -Infinity, minY = 0;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); }
  for (const b of bars.values()) { minX = Math.min(minX, b.x0); maxX = Math.max(maxX, b.x1); }
  if (!Number.isFinite(minX)) { minX = 0; maxX = 0; }
  return { pos, bars, parent, kids, roots, lanes, extra, minX: minX - G.col / 2, maxX: maxX + G.col / 2, minY: minY - G.loadLen * 1.4, maxY: G.src + 22, depthMax, grid: G, busSrcs };
}

// ---------------------------------------------------------------- etiketler
/** Kısa şalter adı (M:ADP → "M ADP", B:ADP/→TP → "→TP", B:ADP/3 → "3", Q:G1 → "G1") */
export function shortSwitch(id) {
  const s = str(id);
  let m = /^M:(.+)$/.exec(s); if (m) return `M ${m[1]}`;
  m = /^B:.+\/→(.+)$/.exec(s); if (m) return `→${m[1]}`;
  m = /^B:.+\/([^/]+)$/.exec(s); if (m) return m[1];
  m = /^Q:(.+)$/.exec(s); if (m) return m[1];
  return s;
}
const kA = (v) => (v == null ? '—' : nf(v / 1000, 2));

/**
 * Mod için etiket sağlayıcıları (görünüm → (tür, kimlik) → satırlar).
 * @param {object} M · @param {object} T topology · @param {{lf?: object, sc?: object}} res  lf: runLoadFlow sonucu (bu mod), sc: scAnalyze sonucu
 */
export function labelProviders(M, T, res = {}) {
  const S = res.lf?.S || null;
  const scm = res.sc?.perMode?.get?.(T.mode.id) || null;
  const down = downstreamKw(M, T);
  return {
    device: (kind, id) => {
      if (kind === 'bus') { const n = M.nodes.get(id); return [`Un ${nf(n.Un, 0)} V${T.busSys.get(id) ? ' · ' + T.busSys.get(id) : ''}`]; }
      if (kind === 'source') { const n = M.nodes.get(id), p = n.params || {}; return [`${sourceKindOut(n.srcKind)}${p.Sr ? ` ${nf(p.Sr, 0)} kVA` : ''}`, `${n.earthing}${n.role === 'backup' ? tOut(' · yedek') : ''}`]; }
      if (kind === 'switch') { const w = M.switches.get(id); return [`${shortSwitch(id)}${w?.poles ? ` ${w.poles}P` : ''}${w?.locked ? ' kilit' : ''}`]; }
      if (kind === 'branch') {
        const b = M.branches.get(id);
        if (branchType(b) === 'busway') return [tOut('Bara kanalı {v1}', { v1: str(b.busway?.name || b.busway?.type || '') }).trim()];
        const c = b.cable || {};
        return c.cable || c.S ? [`${c.n > 1 ? c.n + '×' : ''}${c.n > 1 ? stripParallel(c.cable) : c.cable || ''}${c.L ? ` ${nf(c.L, 0)} m` : ''}`] : [];
      }
      if (kind === 'load') { const n = M.nodes.get(id); return [`${n.phases === 3 ? '3F' : n.phase || '1F'}${n.loadClass === 'vfd' ? ' VFD' : ''}`]; }
      return [];
    },
    load: (kind, id) => {
      if (!S) return [];
      if (kind === 'bus' || kind === 'load') { const r = S.nodes?.get(id); if (!r?.energized) return []; const u = Math.min(...r.Uop.filter(Number.isFinite)), du = Math.max(...r.dU.filter(Number.isFinite)); return [`U %${nf(u, 1)} · ΔU %${nf(du, 2)}`]; }
      if (kind === 'branch') { const r = S.branches?.get(id); if (!r || r.deenergized) return []; return [`I ${nf(Math.max(...r.mag.slice(0, 3)), 1)} A · P ${nf(r.P, 1)} kW`]; }
      if (kind === 'source') { const r = S.sources?.get(id); if (!r) return []; return [`P ${nf(r.P, 1)} kW · Q ${nf(r.Q, 1)} kVAr${r.loading != null ? ` · %${nf(r.loading, 0)}` : ''}`]; }
      return [];
    },
    sc: (kind, id) => {
      if (!scm) return [];
      if (kind === 'bus') { const a = scm.max?.buses?.get(id), n = scm.min?.buses?.get(id); if (!a && !n) return []; return [a?.infinite ? `Ik3: ${tOut('kaynak verisi yok')}` : `Ik3 ${kA(a?.Ik3)} kA · ip ${kA(a?.ip)} kA`, `Ik1 min ${kA(n?.Ik1)} kA`]; }
      if (kind === 'load') { const n = scm.min?.loads?.get(id); if (!n) return []; return [`Ik1 min ${kA(n.Ik1)} kA`]; }
      return [];
    },
    energy: (kind, id) => {
      if (kind === 'bus') return T.energized.has(id) ? [`ΣP ${nf(down.get(id) || 0, 1)} kW`] : [tOut('enerjisiz')];
      if (kind === 'load') { const n = M.nodes.get(id); return T.energized.has(id) ? [`${nf(n.P, 2)} kW`] : [tOut('enerjisiz')]; }
      if (kind === 'source') { const I = T.islands.find((x) => x.sources.includes(id)); return [I && I.sources[0] === id ? tOut('besler {kW} kW', { kW: nf(I.kW, 1) }) : I && I.sources.length > 1 ? tOut('paralel') : '—']; }
      return [];
    },
  };
}
/** Mod ağacında düğümün aşağısındaki enerjili bağlı güç (kW) */
function downstreamKw(M, T) {
  const out = new Map();
  for (const n of M.nodes.values()) {
    if (n.kind !== 'load' || !T.energized.has(n.id)) continue;
    let k = n.id, g = 0;
    while (k != null && g++ < 1e5) { out.set(k, (out.get(k) || 0) + (n.P || 0)); k = T.parent.get(k)?.from ?? null; }
  }
  return out;
}

// ---------------------------------------------------------------- çizim yardımcıları
function painter(E, tf, s) {
  const P = (x, y) => tf(x, y);
  const line = (x0, y0, x1, y1, color = 256, layer = BASE_LAYER) => { const a = P(x0, y0), b = P(x1, y1); E.push({ type: 'LINE', layer, colorIndex: color, startPoint: { x: a.x, y: a.y, z: 0 }, endPoint: { x: b.x, y: b.y, z: 0 } }); };
  const poly = (pts, { closed = false, color = 256, layer = BASE_LAYER, width = 0 } = {}) => E.push({ type: 'LWPOLYLINE', layer, colorIndex: color, flag: closed ? 1 : 0, constantWidth: width * s, vertices: pts.map(([x, y]) => { const p = P(x, y); return { x: p.x, y: p.y, bulge: 0 }; }) });
  const circle = (x, y, r, color = 256, layer = BASE_LAYER) => { const c = P(x, y); E.push({ type: 'CIRCLE', layer, colorIndex: color, center: { x: c.x, y: c.y, z: 0 }, radius: r * s, extrusionDirection: { x: 0, y: 0, z: 1 } }); };
  const text = (t, x, y, h = GRID.text, { layer = BASE_LAYER, color = 256, ha = 0, va = 0, rot = 0 } = {}) => {
    if (t == null || t === '') return;
    const p = P(x, y);
    E.push({ type: 'TEXT', layer, colorIndex: color, text: String(t), startPoint: { x: p.x, y: p.y, z: 0 }, endPoint: { x: p.x, y: p.y, z: 0 }, textHeight: h * s, rotation: rot, xScale: 1, halign: ha, valign: va });
  };
  return { line, poly, circle, text };
}

/**
 * Kesici sembolü (çarpılı kontak) — çizgi üzerinde, (x, y) merkez; yön 'v' (dikey) ya da 'h' (yatay).
 * Kapalı: bıçak hatla aynı doğrultuda; açık: bıçak eğik. Uç çizgileri ayrıca çizilir (yarı boy 3).
 */
function switchSymbol(D, x, y, dir, open, color) {
  const g = 3;
  const map = dir === 'v' ? (u, v) => [x + v, y + u] : (u, v) => [x + u, y + v];
  const L = (u0, v0, u1, v1) => { const a = map(u0, v0), b = map(u1, v1); D.line(a[0], a[1], b[0], b[1], color); };
  if (open) L(-g, 0, g * 0.75, -g * 1.15); else L(-g, 0, g, 0);
  L(g - 1, -1, g + 1, 1); L(g - 1, 1, g + 1, -1); // çarpı (sabit kontak)
}

function sourceSymbol(D, n, x, y, color) {
  // (x, y): sembolün üst ortası; alt bağlantı noktası y − 14
  const k = n.srcKind;
  if (k === 'mvtrafo' || k === 'trafo') {
    D.line(x, y, x, y - 1, color); D.circle(x, y - 4, 3.2, color); D.circle(x, y - 8.5, 3.2, color); D.line(x, y - 11.7, x, y - 14, color);
    if (k === 'mvtrafo') { D.line(x - 3, y + 2, x + 3, y + 2, color); D.line(x, y + 2, x, y, color); }
  } else if (k === 'gen') {
    D.circle(x, y - 6, 5, color); D.text('G', x, y - 6, 3.5, { ha: 1, va: 2, color }); D.line(x, y - 11, x, y - 14, color);
  } else if (k === 'grid') {
    D.poly([[x - 5, y], [x + 5, y], [x + 5, y - 8], [x - 5, y - 8]], { closed: true, color });
    for (const t of [-3, 0, 3]) D.line(x + t - 1.5, y - 8, x + t + 1.5, y, color);
    D.line(x, y - 8, x, y - 14, color);
  } else {
    // evirici tabanlı: kare + köşegen (KGK / FV / depolama)
    D.poly([[x - 5, y], [x + 5, y], [x + 5, y - 10], [x - 5, y - 10]], { closed: true, color });
    D.line(x - 5, y - 10, x + 5, y, color);
    D.text(k === 'ups' ? '=' : k === 'pv' ? 'FV' : 'DEP', x - 2.5, y - 2.5, 1.8, { ha: 1, va: 2, color });
    D.text('~', x + 2.5, y - 7.5, 2.2, { ha: 1, va: 2, color });
    if (k === 'storage') { D.line(x + 6.5, y - 3, x + 6.5, y - 7, color); D.line(x + 8, y - 4, x + 8, y - 6, color); }
    D.line(x, y - 10, x, y - 14, color);
  }
}

function loadSymbol(D, n, x, y, color) {
  // (x, y): hattın ucu; sembol aşağı doğru
  if (n.loadKind === 'motor' || n.loadClass === 'vfd') {
    let yy = y;
    if (n.loadClass === 'vfd') { D.poly([[x - 3.5, yy], [x + 3.5, yy], [x + 3.5, yy - 6], [x - 3.5, yy - 6]], { closed: true, color }); D.line(x - 3.5, yy - 6, x + 3.5, yy, color); D.line(x, yy - 6, x, yy - 8, color); yy -= 8; }
    D.circle(x, yy - 3.5, 3.5, color); D.text('M', x, yy - 3.5, 2.6, { ha: 1, va: 2, color });
    return yy - 7;
  }
  D.poly([[x - 2.2, y], [x + 2.2, y], [x, y - 4]], { closed: true, color });
  return y - 4;
}

// ---------------------------------------------------------------- pafta
/**
 * Tek mod için tek hat paftası.
 * @param {object} M ağ modeli
 * @param {object} mode işletme modu (opmodes.modesOf öğesi)
 * @param {{views?: string[], layout?: object, lf?: object, sc?: object, pageNo?: string|number, title?: string, project?: string, T?: object}} o
 * @returns {{key, mode, name, paper, W, H, scale, entities, switches, energized, deenergized, islands, layers}}
 */
export function modePage(M, mode, o = {}) {
  const views = (o.views || ['device']).filter((v) => VIEW_KINDS[v]);
  const Lt = o.layout || layoutNet(M);
  const G = Lt.grid;
  const T = o.T || topology(M, mode);
  const key = pageKey(mode.id);
  // kâğıt ve ölçek
  const wN = Lt.maxX - Lt.minX, hN = Lt.maxY - Lt.minY;
  let paper = PAPERS[PAPERS.length - 1], s = 1;
  for (const p of PAPERS) { const aw = p[1] - 2 * G.margin, ah = p[2] - 2 * G.margin - G.title; if (wN <= aw && hN <= ah) { paper = p; break; } }
  { const aw = paper[1] - 2 * G.margin, ah = paper[2] - 2 * G.margin - G.title; s = Math.min(1, aw / Math.max(1, wN), ah / Math.max(1, hN)); }
  const [pname, W, H] = paper;
  const ox = G.margin + ((W - 2 * G.margin) - wN * s) / 2 - Lt.minX * s;
  const oy = H - G.margin - (Lt.maxY * s) - 2;
  // at: pafta sol alt köşesi (çizim birimi) · unit: 1 mm kaç çizim birimi (mm çizimde 1, m çizimde 0,001)
  const at = o.at || { x: 0, y: 0 };
  const k = o.unit > 0 ? +o.unit : 1;
  const tf = (x, y) => ({ x: at.x + (ox + x * s) * k, y: at.y + (oy + y * s) * k });
  const E = [];
  const D = painter(E, tf, s * k);
  const paperD = painter(E, (x, y) => ({ x: at.x + x * k, y: at.y + y * k }), k);

  // renkler
  const srcColor = new Map(M.sources.map((sid, i) => [sid, VIEW_COLORS.palette[i % VIEW_COLORS.palette.length]]));
  const colorOf = (id) => { if (!T.energized.has(id)) return VIEW_COLORS.dead; const sup = T.supply.get(id) || []; return srcColor.get(sup[0]) ?? VIEW_COLORS.dead; };
  const LP = labelProviders(M, T, { lf: o.lf, sc: o.sc });
  const stack = (kind, id) => {
    const out = [];
    for (const v of views) { let ls = []; try { ls = LP[v](kind, id) || []; } catch { ls = []; } for (const l of ls) if (l) out.push({ t: l, layer: VIEW_KINDS[v].layer }); }
    return out;
  };
  const swRows = [];
  // dal: noktalar listesi boyunca, şalterler eşit aralıklı; renk parçalı (açık şalterden önce üst taraf, sonra alt taraf)
  const drawBranch = (b, pts, force = null) => {
    const sws = b.switches;
    const from = b.a, to = b.b;
    const states = sws.map((id) => switchState(M, mode, id));
    const firstOpen = states.indexOf('open'), lastOpen = states.lastIndexOf('open');
    const segColor = (i) => (firstOpen < 0 || i <= firstOpen ? colorOf(from) : i > lastOpen ? colorOf(to) : VIEW_COLORS.dead);
    // şalter konumları: en uzun düz parça üzerinde
    let best = 0, bl = -1;
    for (let i = 0; i < pts.length - 1; i++) { const l = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]); if (l > bl) { bl = l; best = i; } }
    if (force != null && force < pts.length - 1) best = force;
    const [p0, p1] = [pts[best], pts[best + 1]];
    const segDir = Math.abs(p1[0] - p0[0]) > Math.abs(p1[1] - p0[1]) ? 'h' : 'v';
    const n = sws.length;
    const cuts = sws.map((_, i) => (i + 1) / (n + 1));
    // çizgi parçaları
    for (let i = 0; i < pts.length - 1; i++) {
      if (i !== best) { D.line(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], i < best ? segColor(0) : segColor(n)); continue; }
      let prev = 0;
      cuts.forEach((c, j) => {
        const a = prev, bb = c;
        const q0 = [p0[0] + (p1[0] - p0[0]) * a, p0[1] + (p1[1] - p0[1]) * a], q1 = [p0[0] + (p1[0] - p0[0]) * bb, p0[1] + (p1[1] - p0[1]) * bb];
        const len = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
        const ux = (q1[0] - q0[0]) / (len || 1), uy = (q1[1] - q0[1]) / (len || 1);
        D.line(q0[0] + (j ? ux * 3 : 0), q0[1] + (j ? uy * 3 : 0), q1[0] - ux * 3, q1[1] - uy * 3, segColor(j));
        prev = c;
      });
      const qe = [p0[0] + (p1[0] - p0[0]) * prev, p0[1] + (p1[1] - p0[1]) * prev];
      const len = Math.hypot(p1[0] - qe[0], p1[1] - qe[1]);
      const ux = (p1[0] - qe[0]) / (len || 1), uy = (p1[1] - qe[1]) / (len || 1);
      D.line(qe[0] + (n ? ux * 3 : 0), qe[1] + (n ? uy * 3 : 0), p1[0], p1[1], segColor(n));
    }
    // şalterler + etiketler
    sws.forEach((id, j) => {
      const c = cuts[j];
      const x = p0[0] + (p1[0] - p0[0]) * c, y = p0[1] + (p1[1] - p0[1]) * c;
      const open = states[j] === 'open';
      // dikey çizgide bıçak yönü: aşağıdan yukarı (u ekseni +y); yatayda soldan sağa
      switchSymbol(D, x, y, segDir, open, open ? VIEW_COLORS.open : VIEW_COLORS.closed);
      const lab = stack('switch', id);
      const tx = segDir === 'v' ? x + 2.6 : x - 3, ty = segDir === 'v' ? y + 0.6 : y + 4.5;
      if (open) D.text(tcOut('şalter', 'AÇIK'), segDir === 'v' ? x - 2.6 : x, segDir === 'v' ? y - 0.8 : y - 4.5, 1.6, { color: VIEW_COLORS.open, ha: segDir === 'v' ? 2 : 1 });
      lab.forEach((l, i) => D.text(l.t, tx, ty - i * 2.2, 1.7, { layer: l.layer }));
      const sw = M.switches.get(id);
      swRows.push({ id, label: sw?.label || id, role: sw?.role || '', state: states[j], explicit: mode.sw?.[id] != null, branch: b.id });
    });
    // dal etiketleri (kablo, akım): en uzun parçanın ortası yanında
    const lab = stack('branch', b.id);
    if (lab.length) {
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      lab.forEach((l, i) => (segDir === 'v' ? D.text(l.t, mx - 1.6 - i * 2, my, 1.6, { layer: l.layer, rot: Math.PI / 2, ha: 1, va: 0 }) : D.text(l.t, mx, my - 3.5 - i * 2, 1.6, { layer: l.layer, ha: 1 })));
    }
  };

  const P = Lt.pos;
  // baralar
  for (const [id, bar] of Lt.bars) {
    const n = M.nodes.get(id), col = colorOf(id);
    D.poly([[bar.x0, bar.y], [bar.x1, bar.y]], { color: col, width: 0.9 });
    D.text(n.name, bar.x0, bar.y + 1.6, 3, { color: col });
    stack('bus', id).forEach((l, i) => D.text(l.t, bar.x0, bar.y - 3.2 - i * 2.4, 1.9, { layer: l.layer }));
  }
  // kaynaklar ve giriş dalları
  for (const sid of M.sources) {
    const n = M.nodes.get(sid), p = P.get(sid);
    if (!p) continue;
    const col = colorOf(sid) === VIEW_COLORS.dead ? VIEW_COLORS.dead : srcColor.get(sid);
    sourceSymbol(D, n, p.x, p.y + 16, col);
    D.text(n.name, p.x + 6, p.y + 13, 2.6, { color: col });
    stack('source', sid).forEach((l, i) => D.text(l.t, p.x + 6, p.y + 10 - i * 2.2, 1.7, { layer: l.layer }));
    for (const bid of M.adj.get(sid) || []) {
      const b = M.branches.get(bid);
      const bp = Lt.bars.get(b.b);
      if (!bp) continue;
      const xb = Math.min(Math.max(p.x, bp.x0 + 1), bp.x1 - 1);
      const pts = xb === p.x ? [[p.x, p.y + 2], [p.x, bp.y]] : [[p.x, p.y + 2], [p.x, bp.y + 8], [xb, bp.y + 8], [xb, bp.y]];
      drawBranch(b, pts);
    }
  }
  // ağaç dalları (besleme, devre)
  for (const [id, pp] of Lt.parent) {
    const b = M.branches.get(pp.branch);
    if (!b || b.kind === 'incomer') continue;
    const bar = Lt.bars.get(pp.from), p = P.get(id);
    if (!bar || !p) continue;
    const n = M.nodes.get(id);
    if (n.kind === 'bus') {
      const cb = Lt.bars.get(id);
      drawBranch(b, [[p.x, bar.y], [p.x, cb.y]]);
    } else {
      drawBranch(b, [[p.x, bar.y], [p.x, p.y]]);
      const col = colorOf(id);
      const yEnd = loadSymbol(D, n, p.x, p.y, col);
      const lines = [{ t: `${n.name}${n.desc ? ' ' + n.desc : ''}`.slice(0, 40), layer: BASE_LAYER }, { t: `${nf(n.P, 2)} kW`, layer: BASE_LAYER }, ...stack('load', id)];
      lines.forEach((l, i) => D.text(l.t, p.x - 1 + i * 2.1, yEnd - 1.5, 1.7, { layer: l.layer, rot: Math.PI / 2, ha: 2, va: 0 }));
    }
  }
  // kuplajlar: baraların üstündeki şeritte
  for (const [bid, yl] of Lt.lanes) {
    const b = M.branches.get(bid);
    const A = Lt.bars.get(b.a), B = Lt.bars.get(b.b);
    if (!A || !B) continue;
    const left = A.x0 <= B.x0;
    const xa = left ? A.x1 - 1.5 : A.x0 + 1.5, xb = left ? B.x0 + 1.5 : B.x1 - 1.5;
    drawBranch(b, [[xa, A.y], [xa, yl], [xb, yl], [xb, B.y]], 1);
    D.text(b.name || bid, (xa + xb) / 2, yl + 9, 2.2, { ha: 1 });
  }
  // ağaç dışı yönlü dallar (ikinci besleme yolu): kaynak baranın ucundan şeride, şeritten hedefe
  for (const [bid, yl] of Lt.extra || []) {
    const b = M.branches.get(bid);
    const A = Lt.bars.get(b.a), tb = Lt.bars.get(b.b), tp = P.get(b.b);
    if (!A || !tp) continue;
    const bx0 = tb ? tb.x0 : tp.x, bx1 = tb ? tb.x1 : tp.x, by = tb ? tb.y : tp.top;
    const right = (bx0 + bx1) / 2 >= (A.x0 + A.x1) / 2;
    const xa = right ? A.x1 - 3 : A.x0 + 3;
    const xb = tb ? (right ? tb.x0 + 3 : tb.x1 - 3) : tp.x;
    drawBranch(b, [[xa, A.y], [xa, yl], [xb, yl], [xb, by]], Math.abs(xb - xa) > 8 * b.switches.length ? 1 : null);
  }

  // antet
  const mk = modeKindOut(mode.kind) || '';
  paperD.poly([[10, 10], [W - 10, 10], [W - 10, H - 10], [10, H - 10]], { closed: true, layer: ANTET_LAYER });
  paperD.poly([[10, 10], [W - 10, 10], [W - 10, 10 + G.title - 4], [10, 10 + G.title - 4]], { closed: true, layer: ANTET_LAYER });
  paperD.line(W - 130, 10, W - 130, 28, 256, ANTET_LAYER); paperD.line(W - 45, 10, W - 45, 28, 256, ANTET_LAYER);
  const title = o.title || tOut('TEK HAT ŞEMASI — {name}', { name: mode.name });
  paperD.text(title, 14, 21, 4, { layer: ANTET_LAYER });
  paperD.text(tOut('{v1}İşletme modu: {name}{v2} · Görünüm: {v3}', { v1: o.project ? o.project + ' · ' : '', name: mode.name, v2: mk ? ` (${mk})` : '', v3: views.map((v) => viewLabelOut(v)).join(', ') || '—' }), 14, 14, 2.2, { layer: ANTET_LAYER });
  const offN = swRows.filter((r) => r.state === 'open').length;
  paperD.text(`AGGORUNUM — VoltCAD · ${pname}${s < 1 ? tOut(' · ölçek {s}', { s: nf(s, 2) }) : ''}`, W - 126, 21, 2.2, { layer: ANTET_LAYER });
  paperD.text(tOut('Şalter: {v1} kapalı, {offN} açık · enerjisiz devre: {length}', { v1: swRows.length - offN, offN, length: T.loadsOff.length }), W - 126, 14, 1.8, { layer: ANTET_LAYER });
  paperD.text(tOut('Pafta'), W - 41, 22, 2.2, { layer: ANTET_LAYER });
  paperD.text(str(o.pageNo ?? ''), W - 41, 13, 5, { layer: ANTET_LAYER });
  // renk açıklaması
  const lx = 14, ly = H - 16;
  paperD.text(tOut('Kapalı şalter'), lx + 8, ly, 1.8, { layer: ANTET_LAYER }); paperD.line(lx, ly + 0.8, lx + 6, ly + 0.8, VIEW_COLORS.closed, ANTET_LAYER);
  paperD.text(tOut('Açık şalter'), lx + 8, ly - 3, 1.8, { layer: ANTET_LAYER }); paperD.line(lx, ly - 2.2, lx + 6, ly - 2.2, VIEW_COLORS.open, ANTET_LAYER);
  paperD.text(tOut('Enerjisiz'), lx + 8, ly - 6, 1.8, { layer: ANTET_LAYER }); paperD.line(lx, ly - 5.2, lx + 6, ly - 5.2, VIEW_COLORS.dead, ANTET_LAYER);
  M.sources.forEach((sid, i) => { const y = ly - 9 - i * 3; paperD.line(lx, y + 0.8, lx + 6, y + 0.8, srcColor.get(sid), ANTET_LAYER); paperD.text(tOut('{name} beslemesi', { name: M.nodes.get(sid).name }), lx + 8, y, 1.8, { layer: ANTET_LAYER }); });

  for (const e of E) e._vcnet = `pg:${key}`;
  const energized = [...T.energized].filter((k) => M.nodes.get(k)?.kind !== 'source');
  return {
    key, mode, name: tOut('{v1}Tek hat — {name}', { v1: o.pageNo != null ? o.pageNo + ' ' : '', name: mode.name }), paper: pname, W, H, scale: s, views, entities: E,
    switches: swRows, energized, deenergized: [...M.nodes.keys()].filter((k) => M.nodes.get(k).kind !== 'source' && !T.energized.has(k)),
    islands: T.islands.filter((I) => I.energized).map((I) => ({ sources: I.sources.slice(), kW: I.kW, parallel: I.parallel })), issues: T.issues.slice(),
    layers: { ...VIEW_LAYERS },
  };
}

/**
 * Her işletme modu için bir pafta (yerleşim bir kez kurulur — aynı ağ, aynı konumlar).
 * @param {object} M · @param {{modes?, views?, lf?: (modeId) => runLoadFlow sonucu | null, sc?: object, startPage?: number, gap?: number (mm), at?: {x, y}, unit?: number, project?: string}} o
 * @returns {{layout, pages: object[]}}
 */
export function modePages(M, o = {}) {
  const modes = o.modes || modesOf(M, { all: o.all });
  const layout = layoutNet(M, o);
  const pages = [];
  let x = o.at?.x ?? 0;
  const y = o.at?.y ?? 0, gap = o.gap ?? 20;
  modes.forEach((m, i) => {
    let lf = null;
    if (typeof o.lf === 'function') { try { lf = o.lf(m.id) || null; } catch { lf = null; } }
    const pg = modePage(M, m, { views: o.views, layout, lf, sc: o.sc, pageNo: (o.startPage ?? 1) + i, project: o.project, at: { x, y }, unit: o.unit });
    pages.push(pg);
    x += (pg.W + gap) * (o.unit > 0 ? +o.unit : 1);
  });
  return { layout, pages };
}

/** Sayfa özeti (arayüz / test): mod → şalter durum eşlemi */
export function pageSwitchStates(page) {
  const out = {};
  for (const r of page.switches) out[r.id] = r.state;
  return out;
}
