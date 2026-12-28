// İşletme modları + mod başına topoloji + sistem topraklama tipi / TN-S CEP / 4 kutup kuralları — saf mantık, DOM yok.
// Model: src/net/model.js · Arayüz: src/ext/netmodel.js (ISLETMEMODU) · Belge: docs/features/netmodel.md
//
// İşletme modu = anahtar durum kümesi: {id, name, kind, sw: {şalterId: 'open'|'closed'}, allowParallel, active}.
// Modda yazılmayan şalter "normal" durumundadır (model: switches.get(id).normal). Topoloji, kapalı dallar üzerinden
// tüm kaynaklardan aynı anda genişlik öncelikli arama ile kurulur (pandapower topology create_graph / unsupplied_buses
// yöntemi: açık şalter kenarı keser — yeniden yazıldı, kod kopyalanmadı). Bu modül yük akışı (2c-5) ve kısa devre
// (2c-6) için mod başına sorguları sağlar: ada (island), ada kaynakları, besleme yolu, ağaç ebeveyni, bara sistem tipi.
//
// Topraklama kuralları (madde numaraları IEC 60364-4-44 Ed.2.x (2007+A1:2015+A2:2018) içindekiler listesinden doğrulandı;
// Ed.3.0 (2024) numaralandırması bir kaydı; metin kopyalanmadı, kural kendi ifademizle):
//   - Çok kaynaklı TN beslemede kaynakların yıldız noktaları N-PE bağlantısını yalnız TEK bir merkezi noktada (CEP)
//     yapmalıdır; kaynakta ayrıca N-PE köprüsü olmaz → IEC 60364-4-44 444.4.6 "Multiple-source supply" (Ed.3.0: 444.4.7).
//   - Alternatif kaynağa aktarma / kuplaj yapan anahtarlama cihazı faz iletkenleriyle birlikte nötrü de anahtarlamalıdır
//     (4 kutup) → IEC 60364-4-44 444.4.7 "Transfer of supply" (Ed.3.0: 444.4.8). Aksi halde nötr akımı kapalı kalan
//     nötr yolundan ve PE üzerinden dolaşır (kaçak nötr akımı, EMU ve G koruması hatalı açması).
//   - PEN bir kez N ve PE olarak ayrıldıktan sonra yeniden birleştirilemez (TN-S'nin aşağısında TN-C olamaz) →
//     IEC 60364-5-54:2011 543.4 "PEN, PEL or PEM conductors" (543.4.3).
import { natural, resolveBus, switchList, incomerSwitches, netLabel, sourceKindOut } from './model.js';
import { t, tOut, numLocale, localeNum, getOutLang, tcOut } from '../i18n.js';
import { csvRow, csvCellQ } from '../csvout.js';
import { toOut } from '../i18nout.js';

export const MODE_KINDS = { normal: t('Normal'), emergency: t('Acil / jeneratör'), coupling: t('Kuplaj'), parallel: t('Paralel'), other: t('Diğer') };
/** İşletme modu türü adı — çizime / CSV'ye yazılan biçim (çıktı dili). Bilinmeyen tür olduğu gibi döner. */
export function modeKindOut(k) {
  switch (k) {
    case 'normal': return tOut('Normal');
    case 'emergency': return tOut('Acil / jeneratör');
    case 'coupling': return tOut('Kuplaj');
    case 'parallel': return tOut('Paralel');
    case 'other': return tOut('Diğer');
    default: return k;
  }
}
export const CLAUSE = {
  multiSource: 'IEC 60364-4-44 444.4.6 (Ed.3.0: 444.4.7)',
  transfer: 'IEC 60364-4-44 444.4.7 (Ed.3.0: 444.4.8)',
  pen: 'IEC 60364-5-54:2011 543.4 (543.4.3)',
  types: 'IEC 60364-1 312.2',
};
const TN_RANK = { 'TN-C': 0, 'TN-C-S': 1, 'TN-S': 2 };
const isTN = (s) => s in TN_RANK;
const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(), d));
/** CSV'ye yazılan sayı: çıktı dili (sayı biçimi başlıklarla aynı dilde) */
const nfOut = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '' : localeNum(+v, numLocale(getOutLang()), d, false));

/** Kayıtlı modu yoksa örtük normal mod */
export const NORMAL_MODE = Object.freeze({ id: '_normal', name: t('Normal (şalterlerin normal durumu)'), kind: 'normal', sw: Object.freeze({}), allowParallel: false, active: true, implicit: true });

/** Şalterin moddaki durumu: 'open' | 'closed' */
export function switchState(M, mode, id) {
  const v = mode?.sw?.[id];
  if (v === 'open' || v === 'closed') return v;
  return M.switches.get(id)?.normal === 'open' ? 'open' : 'closed';
}
/** Dal modda iletiyor mu (tüm şalterleri kapalı) */
export const branchClosed = (M, mode, bid) => M.branches.get(bid).switches.every((s) => switchState(M, mode, s) === 'closed');

/** FV / batarya eviricisi, adasında başka kaynak (şebeke, trafo, jeneratör, KGK) varsa onu izler: gerilim kaynağı değildir. Tek başınaysa adayı o besler. */
export function followsGrid(M, T, id) {
  const conv = (x) => ['pv', 'storage'].includes(M.nodes.get(x)?.srcKind);
  return conv(id) && T.islands.some((I) => I.sources.includes(id) && I.sources.some((x) => !conv(x)));
}

/**
 * Mod başına topoloji.
 * @returns {{mode, closed: Set, islands: object[], islandOf: Map, parent: Map, energized: Set, supply: Map,
 *            loadsOn, loadsOff, kWOn, kWOff, busSys: Map, issues: object[]}}
 *   parent: düğüm → {from, branch} (en yakın kaynaktan genişlik öncelikli ağaç; kaynak düğümlerinde yok)
 *   supply: düğüm → adadaki kaynak kimlikleri
 */
export function topology(M, mode = NORMAL_MODE) {
  const issues = [];
  const issue = (code, severity, text, ids = []) => issues.push({ code, severity, text, ids, mode: mode.id, source: 'net' });
  const closed = new Set();
  for (const b of M.branches.keys()) if (branchClosed(M, mode, b)) closed.add(b);
  // kilitli şalter: durumu modla değiştirilemez
  for (const [id, v] of Object.entries(mode.sw || {})) {
    const s = M.switches.get(id);
    if (s?.locked && v !== s.normal) issue('lockedChanged', 'error', v === 'open' ? t('{label} kapalı konumda kilitli ama "{name}" modunda açık', { label: s.label, name: mode.name }) : t('{label} açık konumda kilitli ama "{name}" modunda kapalı', { label: s.label, name: mode.name }), [id]);
  }
  // adalar
  const islandOf = new Map(), islands = [];
  for (const start of M.nodes.keys()) {
    if (islandOf.has(start)) continue;
    const I = { id: islands.length, nodes: [], buses: [], sources: [], loads: [], branches: new Set() };
    const st = [start];
    islandOf.set(start, I.id);
    while (st.length) {
      const k = st.pop();
      I.nodes.push(k);
      const n = M.nodes.get(k);
      (n.kind === 'source' ? I.sources : n.kind === 'bus' ? I.buses : I.loads).push(k);
      for (const bid of M.adj.get(k) || []) {
        if (!closed.has(bid)) continue;
        I.branches.add(bid);
        const b = M.branches.get(bid), o = b.a === k ? b.b : b.a;
        if (!islandOf.has(o)) { islandOf.set(o, I.id); st.push(o); }
      }
    }
    I.sources.sort((a, b) => M.sources.indexOf(a) - M.sources.indexOf(b));
    I.parallel = I.sources.length > 1;
    I.mesh = I.branches.size > I.nodes.length - 1;
    I.kW = I.loads.reduce((s, k) => s + (M.nodes.get(k).P || 0), 0);
    I.energized = I.sources.length > 0;
    islands.push(I);
  }
  // kaynaklardan ağaç (çok kaynaklı BFS)
  // şebekeyi izleyen evirici (FV, batarya) besleme ağacının kökü değildir: bağlı olduğu panonun üst panosu, şalterleri ve topraklama sistemi değişmez
  const roots = M.sources.filter((s) => !followsGrid(M, { islands }, s)), parent = new Map(), seen = new Set(roots), q = [...roots];
  const reversed = [];
  for (let i = 0; i < q.length; i++) {
    const k = q[i];
    for (const bid of M.adj.get(k) || []) {
      if (!closed.has(bid)) continue;
      const b = M.branches.get(bid), o = b.a === k ? b.b : b.a;
      if (seen.has(o)) continue;
      seen.add(o); parent.set(o, { from: k, branch: bid }); q.push(o);
      if (b.dir === 'a2b' && b.b === k) reversed.push(b);
    }
  }
  const energized = new Set(q);
  const supply = new Map();
  for (const I of islands) for (const k of I.nodes) supply.set(k, I.sources);
  const loadsOn = [], loadsOff = [];
  for (const n of M.nodes.values()) if (n.kind === 'load') (energized.has(n.id) ? loadsOn : loadsOff).push(n.id);
  const kW = (arr) => arr.reduce((s, k) => s + (M.nodes.get(k).P || 0), 0);
  const T = { mode, closed, islands, islandOf, parent, energized, supply, loadsOn, loadsOff, kWOn: kW(loadsOn), kWOff: kW(loadsOff), issues };

  // bulgular
  for (const I of islands) {
    if (I.parallel) {
      const names = I.sources.map((s) => M.nodes.get(s).name).join(', ');
      if (mode.allowParallel) issue('parallel', 'info', t('"{name}": {names} paralel çalışıyor (modda izinli)', { name: mode.name, names }), I.sources);
      else issue('parallelNotAllowed', 'error', t('"{name}": {names} aynı adada — izin verilmeyen paralel çalışma (kuplaj / giriş şalterlerini kontrol edin ya da modda paralele izin verin)', { name: mode.name, names }), I.sources);
    }
    if (I.mesh && I.energized) issue('mesh', 'info', t('"{name}": {v1} gözlü (ring) işletiliyor — radyal olmayan ada', { name: mode.name, v1: I.buses.map((b) => M.nodes.get(b).name).join(', ') }), I.buses);
  }
  for (const b of reversed) {
    if (b.kind === 'coupling') issue('reverseCoupling', 'error', t('"{name}": yönlü kuplaj {v1} ters yönde besliyor ({v2} → {v3})', { name: mode.name, v1: b.name || b.id, v2: M.nodes.get(b.b).name, v3: M.nodes.get(b.a).name }), [b.id]);
    else if (b.kind === 'feeder') issue('backfeed', 'warn', t('"{name}": {v1} panosu tali pano {v2} üzerinden geri besleniyor', { name: mode.name, v1: M.nodes.get(b.a).name, v2: M.nodes.get(b.b).name }), [b.id]);
  }
  if (loadsOff.length) {
    const sev = mode.kind === 'normal' ? 'warn' : 'info';
    issue('deenergized', sev, t('"{name}": {length} devre enerjisiz ({kWOff} kW bağlı güç)', { name: mode.name, length: loadsOff.length, kWOff: nf(T.kWOff, 3) }), loadsOff);
  }
  T.busSys = busSystems(M, T, issue);
  return T;
}

/** Bara sistem tipleri (kaynaktan aşağı: açık bara değeri ya da üstün tipi) ve geçiş denetimi */
function busSystems(M, T, issue) {
  const sys = new Map();
  for (const s of M.sources) if (T.energized.has(s)) sys.set(s, M.nodes.get(s).earthing);
  // BFS sırasıyla (parent ekleme sırası) gez
  const order = [...T.parent.keys()];
  for (const k of order) {
    const n = M.nodes.get(k), p = T.parent.get(k);
    const up = sys.get(p.from);
    const own = n.kind === 'bus' && n.sys ? n.sys : null;
    const v = own || up;
    sys.set(k, v);
    if (!own || !up || own === up) continue;
    if (isTN(up) && isTN(own)) {
      if (TN_RANK[own] < TN_RANK[up]) issue('penRecombine', 'error', t('{name}: {own} sistemi {up} barasının aşağısında — N ve PE ayrıldıktan sonra PEN yeniden oluşturulamaz ({pen})', { name: n.name, own, up, pen: CLAUSE.pen }), [k]);
    } else {
      issue('sysSeparation', 'warn', t('{name}: {up} → {own} geçişi ayrı kaynak (ayırma trafosu) ya da ayrı topraklama gerektirir — modelde bu geçiş için kaynak yok', { name: n.name, up, own }), [k]);
    }
  }
  return sys;
}

/** Besleme yolu: [{node, branch}] kaynaktan düğüme (ilk öğe kaynak, branch null); enerjisizse [] */
export function feedPath(T, id) {
  if (!T.energized.has(id)) return [];
  const out = [];
  let k = id, guard = 0;
  while (k != null && guard++ < 1e6) {
    const p = T.parent.get(k);
    out.unshift({ node: k, branch: p?.branch ?? null });
    k = p?.from ?? null;
  }
  return out;
}
/** Düğümün beslediği alt ağaç (mod ağacında; kendisi dahil) */
export function downstreamOf(T, id) {
  const kids = new Map();
  for (const [k, p] of T.parent) { if (!kids.has(p.from)) kids.set(p.from, []); kids.get(p.from).push(k); }
  const out = [], st = [id], seen = new Set();
  while (st.length) { const k = st.pop(); if (seen.has(k)) continue; seen.add(k); out.push(k); st.push(...(kids.get(k) || [])); }
  return out;
}
/** Düğümü besleyen kaynak(lar) */
export const sourcesOf = (T, id) => (T.energized.has(id) ? T.supply.get(id) || [] : []);

// ---------------------------------------------------------------- topraklama (moddan bağımsız)
/**
 * Çok kaynaklı gruplar ve TN-S CEP / 4 kutup kuralları. Grup: şalter durumundan bağımsız (tüm dallar kapalı sayılır)
 * birbirine bağlanabilen kaynaklar — bir modda paralel ya da aktarmalı çalışabilen kaynaklar aynı gruptadır.
 * @returns {{groups: object[], issues: object[]}}
 */
export function earthingCheck(M) {
  const issues = [];
  const issue = (code, severity, text, ids = []) => issues.push({ code, severity, text, ids, source: 'net' });
  const comp = new Map();
  let gi = 0;
  for (const s of M.sources) {
    if (comp.has(s)) continue;
    const st = [s]; comp.set(s, gi);
    while (st.length) {
      const k = st.pop();
      for (const bid of M.adj.get(k) || []) { const b = M.branches.get(bid), o = b.a === k ? b.b : b.a; if (!comp.has(o)) { comp.set(o, gi); st.push(o); } }
    }
    gi++;
  }
  const groups = [];
  for (let g = 0; g < gi; g++) {
    const sources = M.sources.filter((s) => comp.get(s) === g);
    const buses = [...M.nodes.values()].filter((n) => n.kind === 'bus' && comp.get(n.id) === g).map((n) => n.id);
    const couplings = [...M.branches.values()].filter((b) => b.kind === 'coupling' && comp.get(b.a) === g).map((b) => b.id);
    groups.push({ id: g, sources, buses, couplings });
  }
  for (const s of M.sources) {
    const n = M.nodes.get(s);
    if (n.earthingAssumed) issue('earthingAssumed', 'info', t('{name}: sistem tipi girilmedi — {earthing} varsayıldı ({types})', { name: n.name, earthing: n.earthing, types: CLAUSE.types }), [s]);
  }
  const cepBus = M.net.cep.bus ? resolveBus(M, M.net.cep.bus) : null;
  for (const G of groups) {
    if (!G.buses.length) continue;
    const types = [...new Set(G.sources.map((s) => M.nodes.get(s).earthing))];
    const names = G.sources.map((s) => M.nodes.get(s).name).join(', ');
    G.types = types;
    G.multi = G.sources.length > 1;
    if (!G.multi) continue;
    if (types.length > 1) issue('mixedEarthing', 'error', t('{names} aynı tesisi besleyebiliyor ama sistem tipleri farklı ({types}) — aktarmada bara sistem tipi değişir', { names, types: types.join(', ') }), G.sources);
    const tns = types.every((t) => t === 'TN-S' || t === 'TN-C-S');
    G.needsCep = tns;
    if (types.includes('TN-C') && types.length === 1) issue('tncMulti', 'warn', t('{names}: çok kaynaklı TN-C — PEN iletkeni anahtarlanamaz ve nötr akımı yapı içinde dağılır; TN-S + tek CEP önerilir ({multiSource})', { names, multiSource: CLAUSE.multiSource }), G.sources);
    if (!tns) continue;
    // CEP
    if (!cepBus) issue('cepMissing', 'error', t('{names}: çok kaynaklı {types} sistemde tek merkezi topraklama noktası (CEP) tanımlanmamış ({multiSource})', { names, types: types.join('/'), multiSource: CLAUSE.multiSource }), G.sources);
    else if (comp.get(cepBus) !== G.id) issue('cepOutside', 'error', t('CEP ({v1}) {names} grubunun dışında — her çok kaynaklı grup kendi tek CEP\'ine bağlanmalı ({multiSource})', { v1: M.nodes.get(cepBus).name, names, multiSource: CLAUSE.multiSource }), G.sources);
    else G.cep = cepBus;
    for (const s of G.sources) {
      const n = M.nodes.get(s);
      if (n.nEarth === 'local') issue('localStarEarth', 'error', t('{name}: yıldız noktası kaynakta ayrıca topraklanmış (N-PE köprüsü) — çok kaynaklı sistemde N-PE bağlantısı yalnız CEP\'te olur, aksi halde nötr akımı PE\'ye kaçar ({multiSource}; {pen})', { name: n.name, multiSource: CLAUSE.multiSource, pen: CLAUSE.pen }), [s]);
      else if (!n.nEarth) issue('nEarthUnknown', 'unchecked', t('{name}: yıldız noktasının topraklama yeri girilmedi (CEP / kaynakta) — kontrol edilemedi', { name: n.name }), [s]);
    }
    // 4 kutup: kaynak giriş ve kuplaj şalterleri
    const need = [];
    for (const s of G.sources) for (const sw of incomerSwitches(M, s)) need.push(sw);
    for (const k of G.couplings) need.push(...M.branches.get(k).switches);
    G.fourPole = need;
    for (const id of need) {
      const sw = M.switches.get(id);
      if (sw.poles === 4) continue;
      if (sw.poles === 3) issue('poles3', 'error', t('{label}: 3 kutuplu — çok kaynaklı {types} sistemde kaynak giriş ve kuplaj şalterleri nötrü de anahtarlamalı (4 kutup) ({transfer}; {multiSource})', { label: sw.label, types: types.join('/'), transfer: CLAUSE.transfer, multiSource: CLAUSE.multiSource }), [id]);
      else issue('polesUnknown', 'unchecked', t('{label}: kutup sayısı girilmedi — çok kaynaklı {types} sistemde 4 kutup gerekir ({transfer})', { label: sw.label, types: types.join('/'), transfer: CLAUSE.transfer }), [id]);
    }
  }
  return { groups, issues, cep: cepBus };
}

// ---------------------------------------------------------------- tüm modlar
/** Değerlendirilecek modlar: etkin kayıtlı modlar; yoksa örtük normal mod */
export function modesOf(M, { all = false } = {}) {
  const ms = (M.net.modes || []).filter((m) => all || m.active !== false);
  return ms.length ? ms : [NORMAL_MODE];
}
/** Her mod için fn(M, mode) → Map(modeId → sonuç) (varsayılan: topoloji) */
export function runModes(M, modes = modesOf(M), fn = topology) {
  const out = new Map();
  for (const m of modes) out.set(m.id, fn(M, m));
  return out;
}
/**
 * Zarf: sonuçlardan en büyük / en küçük değer ve onu veren mod (belirleyici mod saklanır).
 * @param {Map} results runModes çıktısı · @param {(r, modeId) => number|null} pick · @param {'max'|'min'} how
 * @returns {{value, mode, all: [{mode, value}]}}
 */
export function envelope(results, pick, how = 'max') {
  let best = null;
  const all = [];
  for (const [mode, r] of results) {
    const v = pick(r, mode);
    all.push({ mode, value: v });
    if (v == null || !isFinite(v)) continue;
    if (!best || (how === 'min' ? v < best.value : v > best.value)) best = { value: v, mode };
  }
  return { value: best?.value ?? null, mode: best?.mode ?? null, all };
}

/**
 * Tam çözümleme: model bulguları + topraklama + her etkin mod için topoloji ve bara tipi değişimi.
 * @returns {{modes, topo: Map, earthing, issues, counts}}
 */
export function analyze(M, modes = modesOf(M)) {
  const topo = runModes(M, modes);
  const earthing = earthingCheck(M);
  const issues = [...M.issues, ...earthing.issues];
  for (const T of topo.values()) issues.push(...T.issues);
  // bara sistem tipi moda göre değişiyor mu
  if (topo.size > 1) {
    const by = new Map();
    for (const T of topo.values()) for (const [k, v] of T.busSys) { if (M.nodes.get(k)?.kind !== 'bus') continue; if (!by.has(k)) by.set(k, new Set()); by.get(k).add(v); }
    for (const [k, set] of by) if (set.size > 1) issues.push({ code: 'sysByMode', severity: 'warn', text: t('{v1}: sistem tipi moda göre değişiyor ({v2})', { v1: M.nodes.get(k).name, v2: [...set].join(' / ') }), ids: [k], source: 'net' });
  }
  const sev = { error: 0, dimfail: 1, warn: 2, unchecked: 3, info: 4 };
  issues.sort((a, b) => sev[a.severity] - sev[b.severity]);
  const counts = issues.reduce((m, i) => { m[i.severity] = (m[i.severity] || 0) + 1; return m; }, { error: 0, warn: 0, unchecked: 0, info: 0 });
  return { modes, topo, earthing, issues, counts };
}

// ---------------------------------------------------------------- önerilen modlar
/** Açık kuplajları açgözlü kapatır: kaynaksız adayı kaynaklı adaya bağlayan (paralel oluşturmayan) kuplaj kapanır */
function closeCouplings(M, mode) {
  const cps = [...M.branches.values()].filter((b) => b.kind === 'coupling');
  for (let pass = 0; pass < cps.length + 1; pass++) {
    let changed = false;
    for (const b of cps) {
      if (branchClosed(M, mode, b.id)) continue;
      if (b.switches.some((s) => M.switches.get(s).locked)) continue;
      const T = topology(M, mode);
      const ia = T.islands[T.islandOf.get(b.a)], ib = T.islands[T.islandOf.get(b.b)];
      if (ia === ib || ia.sources.length && ib.sources.length || !ia.sources.length && !ib.sources.length) continue;
      if (b.dir === 'a2b' && !ia.sources.length) continue; // yönlü kuplaj yalnız a → b besler
      for (const s of b.switches) mode.sw[s] = 'closed';
      changed = true;
    }
    if (!changed) break;
  }
  return mode;
}
/**
 * Önerilen modlar: normal; her asıl kaynak devre dışı (kuplajla aktarma); her yedek kaynak için acil mod
 * (asıl kaynaklar açık, yedek kapalı, kuplajlar gerektiği kadar kapalı). Yedek kaynak tali panodaysa o panonun ana şalteri de
 * açılır: tali panonun KGK'sı ya da jeneratörü üst panoyu geri beslemez.
 * Bu modların hiçbirinde kapanmayan kuplaj (ör. aynı ana panonun iki tali panosu arasında) için: bir ucun beslemesi kesik, kuplaj kapalı.
 */
export function suggestModes(M) {
  const out = [{ id: 'NORMAL', name: t('Normal işletme'), kind: 'normal', sw: {}, allowParallel: false, active: true }];
  const main = M.sources.filter((s) => M.nodes.get(s).role !== 'backup');
  const backup = M.sources.filter((s) => M.nodes.get(s).role === 'backup');
  const hasCoupling = [...M.branches.values()].some((b) => b.kind === 'coupling');
  const sid = (s) => s.replace(/^SRC:/, '');
  for (const s of backup) for (const sw of incomerSwitches(M, s)) out[0].sw[sw] = 'open';
  if (main.length > 1 && hasCoupling) {
    for (const s of main) {
      const m = { id: `OUT-${sid(s)}`, name: t('{v1} devre dışı (kuplaj kapalı)', { v1: M.nodes.get(s).name }), kind: 'coupling', sw: { ...out[0].sw }, allowParallel: false, active: true };
      for (const sw of incomerSwitches(M, s)) m.sw[sw] = 'open';
      out.push(closeCouplings(M, m));
    }
  }
  for (const g of backup) {
    const m = { id: `EM-${sid(g)}`, name: t('{v1} ile acil besleme', { v1: M.nodes.get(g).name }), kind: 'emergency', sw: {}, allowParallel: false, active: true };
    for (const s of M.sources) for (const sw of incomerSwitches(M, s)) m.sw[sw] = s === g ? 'closed' : 'open';
    const fed = (M.adj.get(g) || []).map((x) => M.branches.get(x).b);
    for (const b of M.branches.values()) if (b.kind === 'feeder' && fed.includes(b.b)) for (const sw of b.switches) { const w = M.switches.get(sw); if (w?.role === 'main' && !w.locked) m.sw[sw] = 'open'; }
    out.push(closeCouplings(M, m));
  }
  for (const b of M.branches.values()) {
    if (b.kind !== 'coupling' || b.switches.some((s) => M.switches.get(s).locked) || out.some((m) => branchClosed(M, m, b.id))) continue;
    for (const end of b.dir === 'a2b' ? [b.b] : [b.a, b.b]) {
      const n = M.nodes.get(end), sw = `M:${n?.panel}`, s = n?.panel && M.switches.get(sw);
      if (!s || s.locked) continue;
      const m = { id: `CUT-${b.id.replace(/^K:/, '')}-${n.panel}`, name: t('{v1} beslemesi kesik (kuplaj kapalı)', { v1: n.name }), kind: 'coupling', sw: { ...out[0].sw, [sw]: 'open' }, allowParallel: false, active: true };
      for (const q of b.switches) m.sw[q] = 'closed';
      const T = topology(M, m), I = T.islands[T.islandOf.get(end)];
      if (T.energized.has(b.a) && T.energized.has(b.b) && I.sources.length === 1) out.push(m);
    }
  }
  return out;
}

/**
 * Hesaba katılan hiçbir modda kapanmayan kuplajlar (açık konumda kilitli olanlar dışında): kapalıyken geçen akımlar hesaplanmamıştır.
 * k: 'mode' (kapalı olduğu mod yok), 'off' (o mod var, hesaba katılmıyor), 'lock' (yalnız kilide aykırı modda kapalı ya da kapalı konumda kilitliyken modda açık).
 * @param {Map<object, object[]>} locked kilitli şalteri çeviren mod → 'lockedChanged' bulguları
 * @returns {{b: object, k: string, list: string[]}[]}
 */
export function couplingGaps(M, modes, locked) {
  const out = [];
  for (const b of M.branches.values()) {
    if (b.kind !== 'coupling' || modes.some((m) => !locked.has(m) && branchClosed(M, m, b.id))) continue;
    const bad = [...locked].find(([m, l]) => branchClosed(M, m, b.id) || l.some((i) => b.switches.includes(i.ids[0])))?.[1].map((i) => i.text);
    if (!bad && b.switches.some((s) => M.switches.get(s).locked)) continue;
    const off = bad ? null : modesOf(M, { all: true }).find((m) => branchClosed(M, m, b.id));
    out.push({ b, k: bad ? 'lock' : off ? 'off' : 'mode', list: bad || [off?.name || b.name || b.id] });
  }
  return out;
}

// ---------------------------------------------------------------- matris ve rapor
/** Mod matrisi: satır = şalter (devre şalterleri hariç), sütun = mod → {sw, cells: [{state, explicit}]} */
export function modeMatrix(M, modes = modesOf(M, { all: true }), { circuits = false } = {}) {
  return switchList(M, { circuits }).map((sw) => ({ sw, cells: modes.map((m) => ({ state: switchState(M, m, sw.id), explicit: m.sw?.[sw.id] != null })) }));
}

const SEV_TR = () => ({ error: tOut('Hata'), dimfail: tOut('Boyutlandırma'), warn: tOut('Uyarı'), unchecked: tOut('Kontrol edilemedi'), info: tOut('Bilgi') });
/** İşletme modları raporu (';' ayraçlı, UTF-8 BOM) */
export function modesCsv(M, A = analyze(M)) {
  const modes = A.modes;
  const rows = [[tOut('İşletme modları ve ağ modeli')], []];
  rows.push([tOut('KAYNAKLAR')], [tOut('Kimlik'), tOut('Ad'), tOut('Tür'), tOut('Rol'), tOut('Sistem tipi'), tOut('Yıldız noktası'), tOut('Giriş şalteri'), tOut('Kutup')]);
  for (const s of M.sources) {
    const n = M.nodes.get(s);
    for (const sw of incomerSwitches(M, s).length ? incomerSwitches(M, s) : ['']) {
      const W = M.switches.get(sw);
      rows.push([s, n.name, sourceKindOut(n.srcKind), n.role === 'backup' ? tOut('yedek') : tOut('asıl'), n.earthing + (n.earthingAssumed ? tOut(' (varsayıldı)') : ''), n.nEarth === 'cep' ? 'CEP' : n.nEarth === 'local' ? tOut('kaynakta') : '—', W?.label || '', W?.poles ?? '—']);
    }
  }
  rows.push([], [tOut('CEP (merkezi topraklama noktası)'), A.earthing.cep ? netLabel(M, A.earthing.cep) : '—'], []);
  rows.push([tOut('ŞALTER × MOD MATRİSİ')], [tOut('Şalter'), tOut('Rol'), tOut('Kutup'), ...modes.map((m) => m.name)]);
  for (const r of modeMatrix(M, modes)) rows.push([r.sw.label, r.sw.role, r.sw.poles ?? '—', ...r.cells.map((c) => (c.state === 'open' ? tcOut('şalter', 'AÇIK') : tcOut('şalter', 'kapalı')) + (c.explicit ? '' : tOut(' (normal)')))]);
  rows.push([], [tOut('MOD ÖZETİ')], [tOut('Mod'), tOut('Tür'), tOut('Devredeki kaynaklar'), tOut('Enerjili kW'), tOut('Enerjisiz kW'), tOut('Enerjisiz devre'), tOut('Paralel'), tOut('Ada')]);
  for (const m of modes) {
    const T = A.topo.get(m.id);
    const srcs = T.islands.filter((I) => I.energized && I.loads.length + I.buses.length).flatMap((I) => I.sources).map((s) => M.nodes.get(s).name);
    rows.push([m.name, modeKindOut(m.kind), [...new Set(srcs)].join(', '), nfOut(T.kWOn, 3), nfOut(T.kWOff, 3), T.loadsOff.length, T.islands.some((I) => I.parallel) ? tOut('evet') : tOut('hayır'), T.islands.filter((I) => I.energized).length]);
  }
  rows.push([], [tOut('BULGULAR')], [tOut('Önem'), tOut('Kod'), tOut('Mod'), tOut('Açıklama')]);
  for (const i of A.issues) rows.push([SEV_TR()[i.severity] || i.severity, i.code, i.mode ? modes.find((m) => m.id === i.mode)?.name || i.mode : '', toOut(i.text)]);
  return '﻿' + rows.map((r) => csvRow(r, csvCellQ)).join('\r\n');
}

/** Kaynak / bara / şalter sıralı adları (arayüz seçimleri için) */
export function busNames(M) {
  return [...M.nodes.values()].filter((n) => n.kind === 'bus').map((n) => n.name).sort(natural);
}
