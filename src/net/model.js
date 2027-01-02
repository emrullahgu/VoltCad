// Ağ modeli (Katman 1) — saf mantık, DOM yok. İşletme modları: src/net/opmodes.js · Arayüz: src/ext/netmodel.js
// Belge: docs/features/netmodel.md
//
// Tek UID / anahtar uzayı: ağ modeli ayrı bir veri tabanı değildir. Pano, şalter ve devre düğümleri netgraph
// (src/netgraph.js) anahtarlarıyla aynıdır (P:<pano>, M:<pano>, B:<üst>/→<pano>, B:<pano>/<devre>, C:<pano>/<devre>).
// Pano projesi (src/panel.js: list[], source) ve netgraph her çağrıda modeli yeniden türetir; KALICI olan yalnız
// kullanıcının eklediği katalogsuz parametrelerdir (doc.net, .vcad docExt.net):
//   - ek kaynaklar (ikinci trafo, jeneratör, KGK, FV, depolama) ve bağlandıkları bara,
//   - kuplaj şalterleri (bara ↔ bara, isteğe bağlı yönlü),
//   - şalter kutup sayısı / normal durum / kilit (netgraph şalterleri dahil),
//   - sistem topraklama tipi (kaynak başına; bara için isteğe bağlı), merkezi topraklama noktası (CEP),
//   - işletme modları (anahtar durum kümeleri; bkz. opmodes.js),
//   - (Dalga 3A unbal1) dal faz bağlantısı ve hat tanımı lines[dalId] = {phases, type, L, …} (src/net/linecalc.js lineFromSpec),
//     yük faz bağlantısı loadConn[yükId] = {conn: 'abc'|'a'|'b'|'c'|'ab'|'bc'|'ca', wiring: 'Y'|'D'} — dengesiz akış (src/net/unbal.js).
//
// Model:
//   nodes    Map(id → {id, kind: 'source'|'bus'|'load', …})
//   branches Map(id → {id, kind: 'incomer'|'feeder'|'coupling'|'circuit', a, b, switches: [swId], dir, cable})
//            (d3b/busbar) besleme / devre satırında `busway` doluysa dal ayrıca {type: 'busway', busway} taşır (yoksa kablo).
//   switches Map(id → {id, branch, role: 'incomer'|'main'|'feeder'|'coupling'|'circuit', poles: 3|4|null, normal, locked, label})
//   adj      Map(nodeId → [branchId])
// Bir dal yalnız tüm şalterleri kapalıyken iletir (dal = üst şalter + bağlantı + alt şalter zinciri).
import { buildNetGraph, SRC, TR } from '../netgraph.js';
import { transformerZ } from '../sc60909.js';
import { normConn, normPhases, XF_CONNS } from './unbal.js';
import { normBuswayRef } from './busway.js'; // d3b/busbar
import { rowKind } from '../loadwords.js';

export const NET_VERSION = 1;
import { t, tOut, fmtNum } from '../i18n.js';
import { lacks, matLacks } from '../readmark.js';
import { kindFromText, rowKey } from '../loadwords.js'; // panel.js buradan alınmaz: ilk yüklemeye girerdi
/** Sistem topraklama tipleri (IEC 60364-1 312.2) */
export const EARTHING = ['TN-S', 'TN-C', 'TN-C-S', 'TT', 'IT'];
export const SOURCE_KINDS = {
  grid: t('Şebeke (AG bağlantısı)'), mvtrafo: t('OG şebeke + trafo'), trafo: t('Trafo (OG sonsuz)'), gen: t('Jeneratör'), ups: t('KGK (UPS)'), pv: t('FV evirici'), storage: t('Depolama (evirici)'),
};
/** Kaynak türü adı — çizime / rapora / CSV'ye yazılan biçim (çıktı dili). Bilinmeyen tür olduğu gibi döner. */
export function sourceKindOut(k) {
  switch (k) {
    case 'grid': return tOut('Şebeke (AG bağlantısı)');
    case 'mvtrafo': return tOut('OG şebeke + trafo');
    case 'trafo': return tOut('Trafo (OG sonsuz)');
    case 'gen': return tOut('Jeneratör');
    case 'ups': return tOut('KGK (UPS)');
    case 'pv': return tOut('FV evirici');
    case 'storage': return tOut('Depolama (evirici)');
    default: return k;
  }
}
/** Kaynak türü → varsayılan rol: normal (asıl besleme) | backup (yedek / acil) */
export const SOURCE_ROLE = { grid: 'normal', mvtrafo: 'normal', trafo: 'normal', gen: 'backup', ups: 'backup', pv: 'normal', storage: 'backup' };
/**
 * Katalogsuz kaynak parametreleri ve DEĞİŞTİRİLEBİLİR varsayılanlar (standart değeri değildir; kullanıcı girer):
 *   Un, Ur [V] · SkQmax / SkQmin [MVA] (OG ya da AG bağlantı noktasındaki S"kQ) · RX = RQ/XQ · Sr [kVA] · uk [%] · Pk, P0 [kW]
 *   xd2 = x"d [%] (jeneratör alt geçici reaktansı) · cosr = cos φrG · RGX = RGf/X"d · Ilimit = kısa devre akım sınırı / Ir (evirici)
 */
export const SOURCE_DEFAULTS = {
  grid: { Un: 400, SkQmax: null, SkQmin: null, RX: 0.1 },
  mvtrafo: { Ur: 400, SkQmax: 500, SkQmin: null, RX: 0.1, Sr: 630, uk: 6, Pk: null, P0: null },
  trafo: { Ur: 400, Sr: 630, uk: 6, Pk: null, P0: null },
  gen: { Ur: 400, Sr: 250, xd2: 12, cosr: 0.8, RGX: 0.15 },
  ups: { Ur: 400, Sr: 60, Ilimit: 1.5 },
  pv: { Ur: 400, Sr: 50, Ilimit: 1.2 },
  storage: { Ur: 400, Sr: 50, Ilimit: 1.2 },
};
/** Parametre etiketleri (arayüz ve rapor) */
export const PARAM_LABELS = {
  Un: 'Un (V)', Ur: 'Ur (V)', SkQmax: 'S"kQ max (MVA)', SkQmin: 'S"kQ min (MVA)', RX: 'RQ/XQ', Sr: 'Sr (kVA)', uk: 'uk (%)', Pk: 'Pk (kW)', P0: 'P0 (kW)',
  xd2: 'x"d (%)', cosr: 'cos φr', RGX: 'RGf/X"d', Ilimit: t('Ik sınırı (×Ir)'),
};

const COLL = new Intl.Collator('tr', { numeric: true });
export const natural = (a, b) => COLL.compare(String(a), String(b));
const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : +v);
const str = (v) => (v == null ? '' : String(v).trim());
const idOk = (s) => /^[^\s/:>]{1,40}$/.test(s);

// ---------------------------------------------------------------- kalıcı veri (doc.net)
/** Boş ağ verisi */
export function emptyNet() {
  return { version: NET_VERSION, system: '', grid: {}, sources: [], couplings: [], buses: [], switches: {}, cep: { bus: '', note: '' }, modes: [], activeMode: null, lines: {}, loadConn: {} };
}

// ---- d3a/unbal1: faz bağlantısı ve hat tanımı ----
/** Faz bağlantıları: 3 faz, faz-nötr (a, b, c), faz-faz (ab, bc, ca) */
export const PHASE_CONNS = ['abc', 'a', 'b', 'c', 'ab', 'bc', 'ca'];
/** Hat tanımı türleri: cable = mevcut kablo R/X (diag), seq = R1/X1/R0/X0, geometry = havai hat Carson, cn = eş merkezli nötrlü kablo, matrix = faz matrisi */
export const LINE_TYPES = { cable: t('Kablo R/X (pano verisi)'), seq: t('Simetrili bileşen (R1, X1, R0, X0)'), geometry: t('Havai hat geometrisi (Carson + Kron)'), cn: t('Eş merkezli nötrlü kablo (Carson + Kron)'), matrix: t('Faz empedans matrisi') };
const plain = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : null);
/** Hat tanımı normalleştirme (bilinmeyen alanlar atılır; sayılar sayı; geometri / matris düz kopya) */
export function normLineSpec(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const o = {};
  const ph = normPhases(raw.phases);
  if (ph) o.phases = ph;
  if (LINE_TYPES[raw.type]) o.type = raw.type;
  for (const k of ['L', 'R1', 'X1', 'R0', 'X0', 'B1']) { const v = num(raw[k]); if (v != null) o[k] = v; }
  if (raw.neutral === 'open' || raw.neutral === 'kron') o.neutral = raw.neutral;
  if (raw.shunt === false) o.shunt = false;
  if (o.type === 'geometry' && raw.geom) o.geom = plain(raw.geom);
  if (o.type === 'cn' && raw.cn) o.cn = plain(raw.cn);
  if (o.type === 'matrix' && Array.isArray(raw.Z)) { o.Z = plain(raw.Z); if (Array.isArray(raw.Y)) o.Y = plain(raw.Y); }
  if (raw.xf && typeof raw.xf === 'object') { // dal transformatör olarak modellenecekse (bara ↔ bara)
    const x = { conn: XF_CONNS[raw.xf.conn] ? raw.xf.conn : 'Dyn11' };
    for (const k of ['Sn', 'Uh', 'Ul', 'R', 'X', 'uk', 'Pk', 'tapPct']) { const v = num(raw.xf[k]); if (v != null) x[k] = v; }
    o.xf = x;
  }
  return Object.keys(o).length ? o : null;
}
/** Yük bağlantısı normalleştirme: {conn, wiring} | null */
export function normLoadConn(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const conn = normConn(raw.conn);
  const o = {};
  if (conn) o.conn = conn;
  if (raw.wiring === 'Y' || raw.wiring === 'D') o.wiring = raw.wiring;
  return Object.keys(o).length ? o : null;
}
/** Pano cetveli faz alanından faz bağlantısı ('3F' → 'abc', 'L2' → 'b'); tanınmazsa null */
export const connOfPhase = (phase) => normConn(phase);

const normPoles = (v) => (+v === 3 || +v === 4 ? +v : null);
const normState = (v, def) => (v === 'open' || v === 'closed' ? v : def);
const normEarth = (v) => (EARTHING.includes(str(v).toUpperCase()) ? str(v).toUpperCase() : '');
const normNEarth = (v) => (v === 'cep' || v === 'local' ? v : '');

/**
 * Ham veriyi (dosyadan / arayüzden) doğrular, bilinmeyen alanları atar, eksikleri tamamlar. Girdi değişmez.
 * Kimlikler: kaynak ve kuplaj kimlikleri birlikte benzersizdir ('/', ':', '>' ve boşluk içermez); yinelenen atılır.
 */
export function normalizeNet(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  const N = emptyNet();
  N.system = normEarth(o.system);
  const g = o.grid && typeof o.grid === 'object' ? o.grid : {};
  N.grid = { earthing: normEarth(g.earthing), nEarth: normNEarth(g.nEarth), params: normParams(g.params) };
  const ids = new Set();
  for (const s of Array.isArray(o.sources) ? o.sources : []) {
    if (!s || typeof s !== 'object') continue;
    const id = str(s.id), kind = SOURCE_KINDS[s.kind] ? s.kind : null;
    if (!idOk(id) || ids.has(id) || !kind || id === SRC || id === TR) continue;
    ids.add(id);
    const sw = s.sw && typeof s.sw === 'object' ? s.sw : {};
    const role = s.role === 'normal' || s.role === 'backup' ? s.role : SOURCE_ROLE[kind];
    N.sources.push({
      id, kind, name: str(s.name) || id, bus: str(s.bus), earthing: normEarth(s.earthing), nEarth: normNEarth(s.nEarth), role,
      params: { ...SOURCE_DEFAULTS[kind], ...normParams(s.params) },
      sw: { id: str(sw.id), poles: normPoles(sw.poles), normal: normState(sw.normal, role === 'backup' ? 'open' : 'closed'), locked: !!sw.locked },
    });
  }
  for (const c of Array.isArray(o.couplings) ? o.couplings : []) {
    if (!c || typeof c !== 'object') continue;
    const id = str(c.id);
    if (!idOk(id) || ids.has(id)) continue;
    ids.add(id);
    N.couplings.push({ id, name: str(c.name) || id, a: str(c.a), b: str(c.b), poles: normPoles(c.poles), normal: normState(c.normal, 'open'), dir: c.dir === 'a2b' ? 'a2b' : 'none', locked: !!c.locked });
  }
  const seenBus = new Set();
  for (const b of Array.isArray(o.buses) ? o.buses : []) {
    const name = str(b?.name);
    if (!name || seenBus.has(name)) continue;
    seenBus.add(name);
    N.buses.push({ name, sys: normEarth(b.sys), Un: num(b.Un), extra: !!b.extra });
  }
  if (o.switches && typeof o.switches === 'object') {
    for (const [k, v] of Object.entries(o.switches)) {
      if (!k || !v || typeof v !== 'object') continue;
      const e = { poles: normPoles(v.poles), normal: normState(v.normal, null), locked: !!v.locked };
      if (e.poles || e.normal || e.locked) N.switches[k] = e;
    }
  }
  N.cep = { bus: str(o.cep?.bus), note: str(o.cep?.note) };
  const mids = new Set();
  for (const m of Array.isArray(o.modes) ? o.modes : []) {
    if (!m || typeof m !== 'object') continue;
    let id = str(m.id) || `M${mids.size + 1}`;
    while (mids.has(id)) id += '_';
    mids.add(id);
    const sw = {};
    if (m.sw && typeof m.sw === 'object') for (const [k, v] of Object.entries(m.sw)) if (v === 'open' || v === 'closed') sw[k] = v;
    N.modes.push({ id, name: str(m.name) || id, kind: ['normal', 'emergency', 'coupling', 'parallel', 'other'].includes(m.kind) ? m.kind : 'other', sw, allowParallel: !!m.allowParallel, active: m.active !== false, note: str(m.note) });
  }
  N.activeMode = mids.has(o.activeMode) ? o.activeMode : (N.modes[0]?.id ?? null);
  if (o.lines && typeof o.lines === 'object') for (const [k, v] of Object.entries(o.lines)) { const e = k && normLineSpec(v); if (e) N.lines[k] = e; }
  if (o.loadConn && typeof o.loadConn === 'object') for (const [k, v] of Object.entries(o.loadConn)) { const e = k && normLoadConn(v); if (e) N.loadConn[k] = e; }
  return N;
}
function normParams(p) {
  const out = {};
  if (p && typeof p === 'object') for (const k of Object.keys(PARAM_LABELS)) if (k in p) { const v = num(p[k]); if (v != null) out[k] = v; else if (p[k] === null || p[k] === '') out[k] = null; }
  return out;
}
/** Veri boş mu (kaydedilecek bir şey yok) */
export function isEmptyNet(N) {
  if (!N) return true;
  return !N.system && !N.grid?.earthing && !N.grid?.nEarth && !Object.keys(N.grid?.params || {}).length && !N.sources?.length && !N.couplings?.length && !N.buses?.length
    && !Object.keys(N.switches || {}).length && !N.cep?.bus && !N.cep?.note && !N.modes?.length
    && !Object.keys(N.lines || {}).length && !Object.keys(N.loadConn || {}).length;
}
/** .vcad için düz kopya (boşsa undefined: dosyaya yazılmaz) */
export function serializeNet(N) {
  if (!N || isEmptyNet(N)) return undefined;
  return JSON.parse(JSON.stringify(normalizeNet(N)));
}

// ---------------------------------------------------------------- bara başvurusu
/** 'ADP', 'P:ADP', 'N:JEN' → düğüm kimliği (yoksa null) */
export function resolveBus(M, ref) {
  const s = str(ref);
  if (!s) return null;
  if (M.nodes.get(s)?.kind === 'bus') return s;
  if (M.nodes.get(`P:${s}`)?.kind === 'bus') return `P:${s}`;
  if (M.nodes.get(`N:${s}`)?.kind === 'bus') return `N:${s}`;
  const low = s.toLocaleLowerCase('tr-TR');
  for (const n of M.nodes.values()) if (n.kind === 'bus' && n.name.toLocaleLowerCase('tr-TR') === low) return n.id;
  return null;
}

// ---------------------------------------------------------------- model kurulumu
/**
 * Ağ modelini kurar (Katman 1).
 * @param {{project?: {list, source}, graph?: object, net?: object, doc?: object}} inp
 *   graph: hazır netgraph (yoksa buildNetGraph(doc ?? null, project) ile kurulur — çizimsiz de çalışır)
 *   net:   doc.net (kalıcı parametreler); normalize edilir
 * @returns {object} M
 */
export function buildNetModel({ project = null, graph = null, net = null, doc = null } = {}) {
  const G = graph || buildNetGraph(doc, project || { list: [] });
  const N = normalizeNet(net);
  const M = { nodes: new Map(), branches: new Map(), switches: new Map(), adj: new Map(), sources: [], net: N, G, issues: [], defaultSource: null };
  const issue = (code, severity, text, ids = []) => M.issues.push({ code, severity, text, ids, source: 'net' });
  const addNode = (n) => { M.nodes.set(n.id, n); M.adj.set(n.id, []); if (n.kind === 'source') M.sources.push(n.id); return n; };
  // rec: şalterin kendi kaydı (ek kaynak sw / kuplaj). Kendi kaydı olan şalterde o kayıt önceliklidir; N.switches[id]
  // yalnız kayıtta boş kalan alanları tamamlar (ör. kaynak sonradan bir kök panonun M:<pano> şalterini devraldığında
  // "Pano şalterleri" tablosunda kalmış eski ayar, kaynak satırındaki seçimi gölgelemesin).
  const addSwitch = (id, branch, role, label, rec = null) => {
    if (M.switches.has(id)) { issue('duplicateSwitch', 'error', t('{id} şalteri iki dalda kullanılmış ({v1}, {branch}) — ikincisi yok sayıldı', { id, v1: M.switches.get(id).branch, branch }), [id]); return null; }
    const o = N.switches[id] || {};
    const r = rec || {}, rp = normPoles(r.poles);
    const sw = rec
      ? { id, branch, role, label, poles: rp ?? o.poles ?? null, normal: r.normal ?? o.normal ?? 'closed', locked: !!r.locked || !!o.locked }
      : { id, branch, role, label, poles: o.poles ?? null, normal: o.normal ?? 'closed', locked: !!o.locked };
    if (rec && N.switches[id] && ((o.poles && rp && o.poles !== rp) || (o.normal && r.normal && o.normal !== r.normal))) {
      issue('switchShadowed', 'info', t('Kayıtlı şalter ayarı "{id}" geçersiz: {label} kendi kaydındaki kutup / normal durum kullanılıyor', { id, label }), [id]);
    }
    M.switches.set(id, sw);
    return id;
  };
  const addBranch = (b, sws) => {
    b.switches = sws.filter(Boolean);
    M.branches.set(b.id, b);
    M.adj.get(b.a)?.push(b.id); M.adj.get(b.b)?.push(b.id);
    return b;
  };
  const busOver = new Map(N.buses.map((b) => [b.name, b]));

  // varsayılan kaynak: proje kaynağı (trafo varsa OG şebeke + trafo, yoksa AG şebeke bağlantısı)
  const ps = project?.source || {};
  const hasTr = G.nodes.has(TR);
  const dkind = hasTr ? 'mvtrafo' : 'grid';
  const dparams = hasTr
    ? { ...SOURCE_DEFAULTS.mvtrafo, SkQmax: num(ps.SkQ), Sr: num(ps.Sr), uk: num(ps.uk), Pk: num(ps.Pk), Ur: num(ps.Ur) ?? 400 }
    : { ...SOURCE_DEFAULTS.grid, SkQmax: num(ps.SkQ), Un: num(ps.Ur) ?? 400 };
  const dsrc = addNode({
    id: hasTr ? TR : SRC, kind: 'source', srcKind: dkind, name: hasTr ? (num(ps.Sr) ? t('Trafo {Sr} kVA', { Sr: num(ps.Sr) }) : t('Trafo')) : t('Şebeke'), project: true,
    role: 'normal', earthing: N.grid.earthing || N.system || 'TN-S', earthingAssumed: !N.grid.earthing && !N.system, nEarth: N.grid.nEarth,
    params: { ...dparams, ...N.grid.params },
    // pano penceresindeki S"kQ OG şebekesinindir: trafo girilmemişse AG kaynak verisi sayılmaz (AG bağlantısı ağ modelinde tanımlanır)
    mvOnly: !hasTr && num(ps.SkQ) > 0 && (num(ps.uk) > 0 || num(ps.Pk) > 0 || !(N.grid.earthing || N.system || Object.values(N.grid.params || {}).some((v) => v != null))),
  });
  M.defaultSource = dsrc.id;

  // baralar: pano baraları (netgraph P:<ad>) + ek baralar (N:<ad>)
  const panelNames = [];
  for (const n of G.nodes.values()) {
    if (n.kind !== 'panel') continue;
    const pn = G.topo.byName.get(n.pano);
    const o = busOver.get(n.pano);
    addNode({ id: n.key, kind: 'bus', busKind: 'panel', name: n.pano, panel: n.pano, uid: n.uid || null, Un: o?.Un ?? (num(pn?.U) || 400), sys: o?.sys || '' });
    panelNames.push(n.pano);
  }
  for (const b of N.buses) {
    if (G.nodes.has(`P:${b.name}`)) continue;
    // yalnız pano barasının ayarı: pano silinince bara da yoktur (var sayılsa ona bağlı trafo / jeneratör sessizce boşta kalırdı)
    if (!b.extra) { issue('staleBus', 'info', t('Kayıtlı bara ayarı "{bus}" artık modelde yok (pano silinmiş ya da adı değişmiş)', { bus: b.name }), [b.name]); continue; }
    addNode({ id: `N:${b.name}`, kind: 'bus', busKind: 'node', name: b.name, Un: b.Un ?? 400, sys: b.sys || '', extra: true });
  }

  // ek kaynaklar
  for (const s of N.sources) addNode({ id: `SRC:${s.id}`, kind: 'source', srcKind: s.kind, name: s.name, rec: s, role: s.role, earthing: s.earthing || N.system || 'TN-S', earthingAssumed: !s.earthing && !N.system, nEarth: s.nEarth, params: { ...s.params } });

  // kök panolar: kaynak girişi (ana şalter = giriş şalteri)
  //   Ek kaynak kök panonun ana şalterini (M:<kök>) giriş şalteri olarak yalnız şu durumlarda devralır (proje kaynağı
  //   o panoyu artık beslemez):
  //     - açıkça: kaynak kaydında sw.id = 'M:<kök>' verilmişse;
  //     - kendiliğinden: sw.id boş, kaynak rolü 'normal' (asıl besleme) ve proje kaynağına en az bir başka kök pano
  //       kalıyorsa (ör. TR1 → ADP-A, TR2 → ADP-B).
  //   Aksi halde (yedek kaynak ya da tek kök pano) kaynak aynı baraya kendi Q:<id> giriş şalteriyle bağlanır; proje
  //   kaynağının girişi korunur, iki kaynak paralel ya da aktarmalı çalışır.
  const T = G.topo;
  const rootBuses = new Set();
  for (const pn of T.roots) if (T.byName.get(pn.name) === pn && !pn.parent && M.nodes.has(`P:${pn.name}`)) rootBuses.add(`P:${pn.name}`);
  const claimed = new Map(); // P:<kök> → ana şalterini devralan ek kaynak
  for (const s of N.sources) {
    const bus = resolveBus(M, s.bus);
    if (!bus) { issue('unknownBus', 'error', t('{name} kaynağının barası "{v1}" modelde yok — kaynak bağlanmadı', { name: s.name, v1: s.bus || '—' }), [`SRC:${s.id}`]); continue; }
    const pn = M.nodes.get(bus).panel && T.byName.get(M.nodes.get(bus).panel);
    if (pn && rootBuses.has(bus) && !claimed.has(bus)) {
      const explicit = s.sw.id === `M:${pn.name}`;
      const implicit = !s.sw.id && s.role === 'normal' && rootBuses.size - claimed.size > 1;
      if (explicit || implicit) claimed.set(bus, s);
    }
    const useMain = claimed.get(bus) === s;
    const swId = s.sw.id || (useMain ? `M:${pn.name}` : `Q:${s.id}`);
    addBranch({ id: `I:${s.id}`, kind: 'incomer', a: `SRC:${s.id}`, b: bus, dir: 'a2b', source: `SRC:${s.id}` },
      [addSwitch(swId, `I:${s.id}`, 'incomer', t('{name} giriş şalteri{v1}', { name: s.name, v1: useMain ? t(' ({name} ana şalteri)', { name: pn.name }) : '' }), s.sw)]);
  }
  for (const pn of T.roots) {
    if (T.byName.get(pn.name) !== pn || pn.parent) continue; // üst panosu projede olmayan: enerjisiz (netgraph ile aynı)
    const bus = `P:${pn.name}`;
    if (!M.nodes.has(bus) || claimed.has(bus)) continue;
    const id = `I:${dsrc.id}/${pn.name}`;
    addBranch({ id, kind: 'incomer', a: dsrc.id, b: bus, dir: 'a2b', source: dsrc.id }, [addSwitch(`M:${pn.name}`, id, 'incomer', t('{name} ana şalteri ({name2} girişi)', { name: pn.name, name2: dsrc.name }))]);
    withBusway(M.branches.get(id), pn.feeder); // d3b/busbar: kök pano beslemesi bara kanalı (trafo → ADP)
  }
  if (rootBuses.size && !(M.adj.get(dsrc.id) || []).length) issue('projectSourceIdle', 'info', t('{name} (proje kaynağı) hiçbir kök panoyu beslemiyor — kök panoların ana şalterleri ek kaynaklara devredilmiş', { name: dsrc.name }), [dsrc.id]);
  for (const p of T.missingParent) if (T.byName.get(p.name) === p) issue('missingParent', 'warn', t('{name} panosunun üst panosu "{parent}" projede yok — ağ modelinde beslenmiyor', { name: p.name, parent: p.parent }), [`P:${p.name}`]);
  for (const c of T.cycles) issue('loop', 'error', t('Pano besleme döngüsü: {v1}', { v1: [...c, c[0]].join(' → ') }), c.map((n) => `P:${n}`));

  // tali pano beslemeleri: üst panodaki besleme şalteri + kablo + tali pano ana şalteri
  for (const pn of T.byName.values()) {
    const par = T.parentOf(pn);
    if (!par || par === pn || T.inCycle.has(pn.name)) continue;
    const id = `B:${par.name}/→${pn.name}`;
    const f = pn.feeder || {};
    addBranch({ id, kind: 'feeder', a: `P:${par.name}`, b: `P:${pn.name}`, dir: 'a2b', cable: { cable: f.cable || '', L: num(f.L), S: num(f.S), Spe: num(f.Spe), mat: f.mat || 'Cu', n: num(f.n) || 1 } },
      [addSwitch(id, id, 'feeder', t('{name} → {name2} besleme şalteri', { name: par.name, name2: pn.name })), addSwitch(`M:${pn.name}`, id, 'main', t('{name} ana şalteri', { name: pn.name }))]);
    withBusway(M.branches.get(id), f); // d3b/busbar: bara kanalı beslemesi
  }
  // döngüdeki panoların ana şalterleri de listelensin (kaynaksız)
  for (const n of T.inCycle) if (!M.switches.has(`M:${n}`) && M.nodes.has(`P:${n}`)) {
    const par = T.byName.get(n).parent;
    const id = `B:${par}/→${n}`;
    if (M.nodes.has(`P:${par}`)) addBranch({ id, kind: 'feeder', a: `P:${par}`, b: `P:${n}`, dir: 'a2b', cable: {} }, [addSwitch(id, id, 'feeder', t('{par} → {n} besleme şalteri', { par, n })), addSwitch(`M:${n}`, id, 'main', t('{n} ana şalteri', { n }))]);
  }

  // çizimden okunan panolarda (CIZIMDENPANO) iletken cinsi bilinmeyen kablo: ağ hesabı bakırla yapılır, sessizce değil
  for (const pn of T.byName.values()) {
    const nos = [...(pn.circuits || []).filter((c) => matLacks(c)).map((c) => rowKey(c)), ...(matLacks(pn.feeder) ? [t('besleme')] : [])];
    if (nos.length) issue('matUnread', 'warn', t('{name}: iletken cinsi (Cu / Al) çizimden okunamadı ve girilmedi ({list}) — ağ hesabı bakır kabul ediyor, sonucu yalnız yaklaşıktır', { name: pn.name, list: nos.join(', ') }), [`P:${pn.name}`]);
    const mot = (pn.circuits || []).filter((c) => +c.P > 0 && (c.kind || kindFromText(c.desc)) === 'motor' && (lacks(c, 'eta') || lacks(c, 'kst'))).map((c) => rowKey(c));
    if (mot.length) issue('motorUnread', 'warn', t('{name}: motor verimi (η) ya da kalkış akımı oranı çizimden okunamadı ve girilmedi ({list}) — motorların akımı ve kısa devre katkısı yalnız yaklaşıktır', { name: pn.name, list: mot.join(', ') }), [`P:${pn.name}`]);
  }

  // kuplajlar
  for (const c of N.couplings) {
    const a = resolveBus(M, c.a), b = resolveBus(M, c.b);
    if (!a || !b) { issue('unknownBus', 'error', t('{name} kuplajının barası modelde yok ({v1}) — kuplaj yok sayıldı', { name: c.name, v1: !a ? c.a || '—' : c.b || '—' }), [`K:${c.id}`]); continue; }
    if (a === b) { issue('couplingSelf', 'error', t('{name} kuplajının iki ucu aynı bara ({v1})', { name: c.name, v1: M.nodes.get(a).name }), [`K:${c.id}`]); continue; }
    addBranch({ id: `K:${c.id}`, kind: 'coupling', a, b, dir: c.dir, name: c.name }, [addSwitch(`Q:${c.id}`, `K:${c.id}`, 'coupling', t('{name} kuplaj şalteri ({v1} ↔ {v2})', { name: c.name, v1: M.nodes.get(a).name, v2: M.nodes.get(b).name }), c)]);
  }

  // devreler (yükler): netgraph devre düğümleri, bağlı güç = çizim ΣGUC ya da cetvel P (farklıysa büyüğü; küçüğü Plow)
  for (const n of G.nodes.values()) {
    if (n.kind !== 'circuit' || !M.nodes.has(`P:${n.pano}`)) continue;
    const r = n.row || {};
    const lc = N.loadConn[n.key] || null;
    const vfd = vfdOfRow(r); // d3c/vfdload
    addNode({ id: n.key, kind: 'load', name: n.ck, pano: n.pano, devre: n.devre, desc: n.desc || '', P: n.kW || 0, ...(n.powerMismatch ? { Plow: Math.min(n.powerMismatch.panel, n.powerMismatch.drawing), powerMismatch: n.powerMismatch } : {}), cos: num(r.cos) ?? 0.9, phases: r.phase === '3F' ? 3 : 1, phase: r.phase || '', loadKind: n.row ? rowKind(r) : '', missingRow: !!n.missingRow,
      conn: lc?.conn || connOfPhase(r.phase) || null, wiring: lc?.wiring || null, connSet: !!lc?.conn, loadClass: vfd ? 'vfd' : '', vfd });
    if (!vfd && r.loadType === 'vfd' && !r.virtual) issue('vfdStartConflict', 'info', t('{ck}: koruma yük türü "frekans çevirici" ama kalkış yöntemi {start} — sürücülü (VFD) yük sayılmadı (kalkış yöntemini VFD yapın ya da yük türünü değiştirin)', { ck: n.ck, start: r.start }), [n.key]);
    const id = `B:${n.ck}`;
    addBranch({ id, kind: 'circuit', a: `P:${n.pano}`, b: n.key, dir: 'a2b', cable: { cable: r.cable || '', L: num(r.L), S: num(r.S), Spe: num(r.Spe), mat: r.mat || 'Cu', n: num(r.n) || 1 } }, [addSwitch(id, id, 'circuit', t('{ck} devre şalteri', { ck: n.ck }))]);
    withBusway(M.branches.get(id), r); // d3b/busbar: bara kanalı devresi
  }

  for (const [k, spec] of Object.entries(N.lines)) { const b = M.branches.get(k); if (b) { b.line = spec; if (spec.phases) b.phases = spec.phases; } else issue('staleLine', 'info', t('Kayıtlı hat tanımı "{k}" artık modelde yok', { k }), [k]); }
  for (const k of Object.keys(N.loadConn)) if (M.nodes.get(k)?.kind !== 'load') issue('staleLoadConn', 'info', t('Kayıtlı yük bağlantısı "{k}" artık modelde yok', { k }), [k]);
  for (const k of Object.keys(N.switches)) if (!M.switches.has(k)) issue('staleSwitch', 'info', t('Kayıtlı şalter ayarı "{k}" artık modelde yok (pano / devre silinmiş ya da adı değişmiş)', { k }), [k]);
  // yalnız "max" güncellenmişse eski "min" ondan büyük kalır: en küçük akım ve gerilim yükselmesi gerçek şebekeden iyimser çıkmasın
  for (const id of M.sources) { const n = M.nodes.get(id), q = n.params || {}; if (+q.SkQmax > 0 && +q.SkQmin > +q.SkQmax) n.params = { ...q, SkQmin: q.SkQmax }, issue('skqOrder', 'warn', t('{name}: S"kQ min ({min} MVA) S"kQ max değerinden ({max} MVA) büyük — en küçük akımda S"kQ max kullanıldı', { name: n.name, min: fmtNum(+q.SkQmin), max: fmtNum(+q.SkQmax) }), [id]); }
  const mv = M.sources.map((id) => M.nodes.get(id)).filter((n) => n.srcKind === 'mvtrafo' && n.role === 'normal' && +n.params?.SkQmax > 0), odd = mv.find((n) => +n.params.SkQmax !== +mv[0].params.SkQmax);
  if (odd) issue('skqDiffer', 'info', t('OG şebeke S"kQ max farklı girilmiş: {a} {x} MVA, {b} {y} MVA — aynı şebekeden besleniyorlarsa eşitleyin', { a: mv[0].name, x: fmtNum(+mv[0].params.SkQmax), b: odd.name, y: fmtNum(+odd.params.SkQmax) }), [mv[0].id, odd.id]);
  if (N.cep.bus && !resolveBus(M, N.cep.bus)) issue('unknownBus', 'error', t('Merkezi topraklama noktası (CEP) barası "{bus}" modelde yok', { bus: N.cep.bus }), []);
  return M;
}

/** Şalter listesi (rol sırası: giriş, kuplaj, besleme, ana, devre; doğal sıra) */
export function switchList(M, { circuits = false } = {}) {
  const order = { incomer: 0, coupling: 1, feeder: 2, main: 3, circuit: 4 };
  return [...M.switches.values()].filter((s) => circuits || s.role !== 'circuit').sort((a, b) => order[a.role] - order[b.role] || natural(a.id, b.id));
}

/** Dalın kaynağı (giriş dalı ise) */
export const branchSource = (M, bid) => M.branches.get(bid)?.source ?? null;
/** Kaynağın giriş şalterleri */
export function incomerSwitches(M, srcId) {
  const out = [];
  for (const bid of M.adj.get(srcId) || []) for (const s of M.branches.get(bid).switches) out.push(s);
  return out;
}

/** Düğümün okunur adı */
export function netLabel(M, id) {
  const n = M.nodes.get(id);
  if (n) return n.kind === 'source' ? `${n.name} (${SOURCE_KINDS[n.srcKind] || n.srcKind})` : n.kind === 'load' ? `${n.name}${n.desc ? ' ' + n.desc : ''}` : n.name;
  const s = M.switches.get(id);
  if (s) return s.label;
  const b = M.branches.get(id);
  if (b) return b.name || id;
  return String(id);
}

// ---------------------------------------------------------------- kaynak eşdeğeri (2c-6 kısa devre için ön hesap)
/**
 * Kaynağın AG tarafına indirgenmiş pozitif bileşen empedansı (Ω) ya da akım sınırı. Ön hesaptır; ayrıntılı kısa devre
 * (Ik2, Ik1, Z-bus) 2c-6'da sc60909.js'te yapılır.
 *   Şebeke:     ZQ = c·Un² / S"kQ, XQ = ZQ / √(1 + (RQ/XQ)²), RQ = (RQ/XQ)·XQ                       (IEC 60909-0 şebeke besleme)
 *   OG + trafo: ZQ (Un = UrT,AG) + KT·ZT                                                         (sc60909.js transformerZ, eşitlik 12a)
 *   Jeneratör:  X"d = x"d·UrG²/SrG, RGf = (RGf/X"d)·X"d (UrG ≤ 1 kV için 0,15 — IEC 60909-0:2016 6.6.1),
 *               KG = (Un/UrG)·cmax / (1 + x"d·sin φrG)                                            (IEC 60909-0:2016 eşitlik 18)
 *   KGK / FV / depolama: evirici akım sınırlı kaynak — empedans yok, Ilim = Ilimit·Ir (ürün varsayılanı, standart değeri değil)
 * @returns {{R, X, Ir, Ilim, c, note}|null}
 */
export function sourceEquivalent(src, { c = 1.1, Un = null } = {}) {
  const p = src?.params || {};
  const kind = src?.srcKind || src?.kind;
  const U = Un ?? p.Ur ?? p.Un ?? 400;
  const Ir = +p.Sr > 0 ? (+p.Sr * 1e3) / (Math.sqrt(3) * U) : null;
  const gridZ = (S) => {
    if (!(+S > 0)) return { R: 0, X: 0 };
    const Z = (c * U * U) / (+S * 1e6), rx = +p.RX >= 0 ? +p.RX : 0.1;
    const X = Z / Math.sqrt(1 + rx * rx);
    return { R: rx * X, X };
  };
  if (kind === 'grid') { const z = gridZ(p.SkQmax); return { ...z, Ir: null, Ilim: null, c, note: +p.SkQmax > 0 ? t('şebeke S"kQ max') : t('S"kQ yok: sonsuz şebeke') }; }
  if (kind === 'mvtrafo' || kind === 'trafo') {
    const T = transformerZ({ Sr: p.Sr, uk: p.uk, Pk: p.Pk, Ur: U, cmax: c });
    if (!T) return null;
    const q = kind === 'mvtrafo' ? gridZ(p.SkQmax) : { R: 0, X: 0 };
    return { R: q.R + T.R, X: q.X + T.X, Ir: T.Ir, Ilim: null, c, KT: T.KT, note: kind === 'mvtrafo' ? t('OG şebeke + trafo (KT düzeltmeli)') : t('trafo (OG sonsuz, KT düzeltmeli)') };
  }
  if (kind === 'gen') {
    if (!(+p.Sr > 0) || !(+p.xd2 > 0)) return null;
    const UrG = p.Ur ?? 400, xd = +p.xd2 / 100;
    const Xd = xd * (UrG * UrG) / (+p.Sr * 1e3);
    const RG = (+p.RGX >= 0 ? +p.RGX : 0.15) * Xd;
    const cos = +p.cosr > 0 && +p.cosr <= 1 ? +p.cosr : 0.8;
    const KG = ((Un ?? UrG) / UrG) * c / (1 + xd * Math.sqrt(1 - cos * cos));
    return { R: KG * RG, X: KG * Xd, Ir, Ilim: null, c, KG, note: t('jeneratör alt geçici (KG düzeltmeli)') };
  }
  if (Ir == null) return null;
  return { R: null, X: null, Ir, Ilim: (+p.Ilimit > 0 ? +p.Ilimit : 1.5) * Ir, c, note: t('evirici: akım sınırlı (ürün varsayılanı)') };
}

/** Model özeti (arayüz / rapor) */
export function modelSummary(M) {
  const by = (k) => [...M.nodes.values()].filter((n) => n.kind === k);
  const loads = by('load');
  return {
    sources: by('source').length, buses: by('bus').length, loads: loads.length, kW: loads.reduce((s, n) => s + (n.P || 0), 0),
    switches: M.switches.size, couplings: [...M.branches.values()].filter((b) => b.kind === 'coupling').length,
  };
}

// ---- d3b/busbar: bara kanalı dal tipi ----
/** Dal ortamı türleri: kablo (varsayılan, `type` alanı yok) ve bara kanalı (src/net/busway.js) */
export const BRANCH_TYPES = { cable: t('Kablo'), busway: t('Bara kanalı') };
/** Dalın ortamı ('cable' | 'busway') */
export const branchType = (b) => (b?.type === 'busway' && b.busway ? 'busway' : 'cable');
/** Satırın (pano beslemesi / devre) `busway` alanı geçerliyse dala bara kanalı verisini ekler; değilse dal değişmez (kablo). */
function withBusway(b, row) {
  if (!b || !row?.busway) return;
  const bw = normBuswayRef(row.busway, row.L) || { ...(typeof row.busway === 'object' ? row.busway : {}), R20: null, L: null }; // tipi eksik kanal eski kablo sayılmaz: empedansı bilinmiyor
  b.type = 'busway';
  b.busway = bw;
}

// ---- d3c/vfdload: sürücülü motor (VFD) yük tipi ----
// Belge: docs/features/vfdload.md · Testler: tests/vfdload*.test.js · Arayüz: src/ext/vfdload.js (SURUCUYUK)
// Yük düğümü `loadClass: 'vfd'` ve `vfd: {from, pfIn, pfInSet, spec, specSet}` taşır (diğer yüklerde loadClass '' ve vfd null).
// Kendiliğinden atanır (yeni alan gerekmez; değerler pano cetveli satırındadır, catalog.js kullanılmaz):
//   - satırın kalkış yöntemi `start === 'VFD'` (src/net/motorstart.js MS_METHODS) ya da
//   - koruma yük türü AÇIKÇA `loadType === 'vfd'` (src/net/protection.js LOAD_TYPES) ve kalkış yöntemi boş / DOL.
//     (Açıklamadan kestirim — loadTypeOf'un metin sezgisi — KULLANILMAZ: eski projelerin sonuçları değişmesin.)
//     loadType 'vfd' + YD / AT / SS çelişkisinde yük VFD sayılmaz; bilgi bulgusu 'vfdStartConflict'.
// Satır alanları: pfIn = sürücü giriş (şebeke tarafı) güç katsayısı (yoksa VFD_DEFAULTS.pfIn), vfdSpec = harmonik spektrum
//   anahtarı ('6p', '12p', kullanıcı spektrumu kimliği ya da 'none'; yoksa VFD_DEFAULTS.spec).
/** Yük sınıfları (pano devre türünden — aydinlatma / motor / priz / diger — bağımsız ek sınıf) */
export const LOAD_CLASSES = { vfd: t('Frekans çevirici (VFD) beslemeli yük') };
/** Başlangıç değerleri (ÜRÜN KABULÜDÜR, standart değeri değildir): diyot doğrultuculu 6 darbeli sürücü, giriş cos φ ≈ 0,95 */
export const VFD_DEFAULTS = Object.freeze({ pfIn: 0.95, spec: '6p' });
/** Pano satırından VFD yük tanımı; VFD değilse null */
export function vfdOfRow(r) {
  if (!r || typeof r !== 'object' || r.virtual) return null;
  let from = null;
  if (r.start === 'VFD') from = 'start';
  else if (r.loadType === 'vfd' && (r.start == null || r.start === '' || r.start === 'DOL')) from = 'loadType';
  if (!from) return null;
  const pf = num(r.pfIn), pfInSet = pf != null && pf > 0 && pf <= 1;
  const sp = str(r.vfdSpec), specSet = /^[\w.-]{1,40}$/.test(sp) && sp !== 'ext';
  return { from, pfIn: pfInSet ? pf : VFD_DEFAULTS.pfIn, pfInSet, spec: specSet ? sp : VFD_DEFAULTS.spec, specSet };
}
/** Yük düğümü sürücülü (VFD) mü */
export const isVfdLoad = (n) => n?.kind === 'load' && n.loadClass === 'vfd' && !!n.vfd;
/** Modeldeki VFD yükleri */
export const vfdLoads = (M) => [...(M?.nodes?.values?.() || [])].filter(isVfdLoad);
