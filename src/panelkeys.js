// Pano adıyla anahtarlanan proje verisi (project.ext.<bölüm>.panels[ad]): bara, ısıl hesap, yerleşim, sanal kablolama…
// ve pano adını taşıyan başvurular: hesap ayarları (P:<ad>, C:<ad>/<no>, <ad>/<no>, →<ad>), ağ modeli (doc.net), çizimdeki semboller.
import { own } from './safeobj.js';
import { getAttr, setAttr, labelKey, panelNames, nestedCircuits, LINYE_LAYER } from './electrical.js';
import { splitCircuitKey } from './netgraph.js';
import { t } from './i18n.js';

const stores = (project) => Object.values(project?.ext || {}).map((x) => x?.panels).filter((m) => m && typeof m === 'object' && !Array.isArray(m));
const put = (o, k, value) => Object.defineProperty(o, k, { value, enumerable: true, configurable: true, writable: true }); // "__proto__" adı da güvenli

/** Geçmiş kayıtlar: onaylı ölçümün yazıldığı pano adı sonradan değişmez */
const HISTORY = new Set(['progress']);

/** Pano yeniden adlandırıldı: ayarları yeni ada taşınır (yeni adın sahipsiz eski kaydı varsa yerini alır) */
export function renamePanelData(project, from, to) {
  if (!from || !to || from === to) return;
  for (const m of stores(project)) {
    const v = own(m, from);
    if (v === undefined) continue;
    delete m[from];
    put(m, to, v);
  }
  const pn = project?.list?.find((p) => p.name === from || p.name === to), nos = new Set((pn?.circuits || []).map((c) => String(c.no)));
  const id = idRenamer(from, to, (project?.list || []).map((p) => p.name), nos);
  for (const [sec, x] of Object.entries(project?.ext || {})) {
    if (HISTORY.has(sec)) continue;
    const m = x?.panels;
    if (!m || typeof m !== 'object' || Array.isArray(m)) { walk(x, id, EXT_FIELDS, from, to); continue; }
    // panels: anahtarı adın kendisidir ve yukarıda taşındı; "D1A/1" adı "D1A" panosunun 1. devresi sanılıp yeniden çevrilmez
    for (const v of Object.values(m)) walk(v, id, EXT_FIELDS, from, to);
    const rest = { ...x }; delete rest.panels; walk(rest, id, EXT_FIELDS, from, to);
    for (const k of Object.keys(x)) if (k !== 'panels' && !Object.hasOwn(rest, k)) delete x[k];
    for (const k of Object.keys(rest)) put(x, k, rest[k]);
  }
}
/** Pano silindi: ayarları da silinir (yoksa raporda sahipsiz kalır) */
export function dropPanelData(project, name) { for (const m of stores(project)) if (own(m, name) !== undefined) delete m[name]; }

/**
 * Silinen devrenin ayarları (şalter, hat tanımı, faz bağlantısı, kalkış sırası, TCC / ark kaydı…) da silinir: pencere yeni devreye ilk boş numarayı
 * verir, o devre silineninkileri sessizce alırdı. Ayarlar başka satırınsa (shared; öntanımlı: aynı numaralı satır var) dokunulmaz. Dönüş: yeni ağ verisi (değişmediyse aynı nesne).
 */
export function dropCircuitData(project, pn, no, net = null, doc = null, shared = pn.circuits.some((c) => String(c.no) === String(no))) {
  if (shared) return net;
  const k = `${pn.name}/${no}`, ids = new Set([`B:${k}`, `C:${k}`, `circuit:${k}`, k]);
  const drop = (o, depth = 0) => {
    if (!o || typeof o !== 'object' || ArrayBuffer.isView(o) || depth > 12) return;
    if (Array.isArray(o)) { if (typeof o[0] === 'number') return; for (let i = o.length - 1; i >= 0; i--) if (typeof o[i] === 'string') { if (ids.has(o[i])) o.splice(i, 1); } else drop(o[i], depth + 1); return; }
    for (const q of Object.keys(o)) if (ids.has(q)) delete o[q]; else drop(o[q], depth + 1);
  };
  for (const [sec, x] of Object.entries(project?.ext || {})) if (!HISTORY.has(sec)) drop(x);
  if (doc?._tray3d?.sel) drop(doc._tray3d.sel); // elle girilen kablo çapı yeni devreye geçmez
  drop(doc?.vcSchemgen?.settings?.overrides); // SEMAURET yol verme türü
  if (!net) return net;
  const N = structuredClone(net);
  drop(N);
  return JSON.stringify(N) === JSON.stringify(net) ? net : N;
}

/**
 * Silinen panoların devreleriyle tutulan çizim verisi (SEMAURET yol verme türü, 3B tava seçimi; net: ağ modelindeki devre kayıtları) de silinir:
 * aynı adla açılan yeni panonun devresi onları sessizce alırdı. Dönüş: (yeni mi) => void; geri almada yalnız silinen kayıtlar geri konur.
 */
export function dropDocData(doc, panels, net = false) {
  const drop = (o) => panels.reduce((x, pn) => (pn.circuits || []).reduce((y, c) => dropCircuitData(null, { name: pn.name, circuits: [] }, c.no, y), x), o);
  const S = [[doc?.vcSchemgen?.settings, 'overrides'], [doc?._tray3d, 'sel'], ...(net ? [[doc, 'net']] : [])].filter(([o, k]) => o?.[k]).map(([o, k]) => [o, k, o[k], drop(o[k])]).filter(([, , a, b]) => a !== b);
  const set = (next) => { for (const [o, k, a, b] of S) if (k === 'net') o[k] = next ? b : a; else if (next) o[k] = drop(o[k]); else o[k] = { ...Object.fromEntries(Object.entries(a).filter(([x]) => !Object.hasOwn(b, x))), ...o[k] }; };
  set(true);
  return set;
}

/**
 * Panoyu siler; tali panoları üst panosuna bağlanır. Onlar, silinen panoda tanımlı topraklama sistemini (pano alanı ya da ağdaki bara kaydı) ve
 * kök silindiyse besleme şeklini alır: yoksa TT tesis TN sayılır, Σ%e sınırı değişir (tali panonun kendi besleme alanı pencerede kapalıdır, hesapta kullanılmaz).
 */
export function deletePanel(project, pn, net = null) {
  const busSys = (n) => net?.buses?.find((b) => b?.name === n)?.sys || '', sys = pn.sys || busSys(pn.name);
  for (const p of project.list) if (p !== pn && p.parent === pn.name) {
    p.parent = project.list.some((x) => x !== pn && x.name === pn.parent) ? pn.parent : '';
    if (!p.parent && pn.supply) p.supply = pn.supply;
    if (sys && !p.sys && !busSys(p.name)) p.sys = sys;
  }
  dropPanelData(project, pn.name);
  project.list.splice(project.list.indexOf(pn), 1);
}

/**
 * Panoyu tek geri alma adımıyla siler: geri al panoyu (devreleri, ayarları) eski yerine, tali panolarını yine ona bağlı olarak getirir; yinele yeniden siler.
 * Ağ modeli silmede değişmez. Silindikten sonra elle başka panoya bağlanan tali pano geri almada yerinde kalır. project: güncel proje (işlev).
 * @param {{project: () => object, doc: object|null, pn: object, net?: object, save?: () => void, current?: (pn) => void}} o current: gösterilecek pano
 */
export function removePanel({ project, doc, pn, net = doc?.net ?? null, save = () => {}, current = () => {} }) {
  let back = null;
  // pano dizisi arada kopyalarla değişmiş olabilir (AGTASARIM geri al / yinele): nesne yoksa aynı adlı pano
  const find = (P, x) => (P.list.includes(x) ? x : P.list.find((p) => p.name === x.name));
  const FIELDS = ['parent', 'supply', 'sys'], pickF = (p) => FIELDS.map((k) => (Object.hasOwn(p, k) ? { v: p[k] } : null));
  const remove = () => {
    const P = project();
    pn = (P?.list && find(P, pn)) || pn;
    const i = P?.list ? P.list.indexOf(pn) : -1;
    if (i < 0 || P.list.length < 2) return;
    const kids = P.list.filter((p) => p !== pn && p.parent === pn.name).map((p) => ({ p, was: pickF(p) }));
    const data = Object.entries(P.ext || {}).map(([sec, x]) => { const m = x?.panels, v = m && typeof m === 'object' && !Array.isArray(m) ? own(m, pn.name) : undefined; return v === undefined ? null : { sec, v }; }).filter(Boolean);
    deletePanel(P, pn, net);
    back = { docData: dropDocData(doc, [pn]), i, data, kids: kids.map((k) => ({ ...k, now: pickF(k.p) })) };
    current(P.list[0]); save();
  };
  const restore = () => {
    const P = project();
    if (!back || !P?.list || P.list.includes(pn)) return;
    P.list.splice(Math.min(back.i, P.list.length), 0, pn);
    for (const { sec, v } of back.data) { const x = (P.ext ||= {})[sec] ||= {}, m = x.panels ||= {}; if (own(m, pn.name) === undefined) put(m, pn.name, v); }
    for (const { p: p0, was, now } of back.kids) { const p = find(P, p0); if (p) FIELDS.forEach((k, j) => { if ((Object.hasOwn(p, k) ? p[k] : undefined) !== now[j]?.v) return; if (was[j]) p[k] = was[j].v; else delete p[k]; }); }
    back.docData(false); back = null; current(pn); save();
  };
  remove();
  doc?.commit(t('Pano silindi: {name}', { name: pn.name }), [], { undo: restore, redo: remove });
}

/**
 * Devreyi tek geri alma adımıyla siler: geri al satırı eski yerine, numarasına bağlı ayarları (hesap bölümleri, ağ modeli, 3B tava ve SEMAURET seçimi) ile getirir.
 * Silindikten sonra değişmiş ayar bölümü geri almada olduğu gibi kalır; numarayı o arada alan yeni devre, ayarlarıyla ilk boş numaraya geçer.
 * Numarası yinelenirken yapılan silmede bekleyen numara değişikliği aynı adımdadır: geri al, ayarların tutulduğu son tekil numaralara döner.
 * @param {{project: () => object, doc: object|null, pn: object, c: object, track?: () => void, save?: () => void}} o track: circuitTracker işlevi
 */
export function removeCircuit({ project, doc, pn, c, track = () => {}, save = () => {} }) {
  const no = String(c.no), i = pn.circuits.indexOf(c);
  if (i < 0) return;
  const json = (v) => JSON.stringify(v ?? null), into = (o, v) => { for (const k of Object.keys(o)) delete o[k]; for (const [k, x] of Object.entries(structuredClone(v))) put(o, k, x); };
  const parts = () => new Map([...Object.entries(project()?.ext || {}).filter(([sec]) => !HISTORY.has(sec)), ['\u0000tray', doc?._tray3d?.sel], ['\u0000sem', doc?.vcSchemgen?.settings?.overrides]].filter(([, x]) => x && typeof x === 'object' && !Array.isArray(x)));
  const copy = () => new Map([...parts()].map(([k, x]) => [k, structuredClone(x)]));
  track(); // yazılmış numara değişiklikleri önce taşınır
  // own0: ayarlarının tutulduğu numara. Yinelenirken yazılmış numara henüz onun değildir: o numaradaki ayarlar başka devrenindir
  const known = track.known, own0 = known?.get(c) || no, twin = pn.circuits.some((q) => q !== c && String(q.no) === own0);
  const net0 = doc?.net ?? null, was = copy();
  pn.circuits.splice(i, 1);
  const kept = dropCircuitData(project(), pn, own0, net0, doc, known ? [...known].some(([q, n]) => q !== c && n === own0) : twin);
  known?.delete(c);
  if (kept !== net0) doc.net = kept;
  const ren = [...(track(false) || [])].filter(([, b]) => b != null), back = ren.map(([a, b]) => [b, a]);
  save();
  if (!doc) return;
  const net1 = doc.net ?? null, now = copy(), swap = (p, from, to, m) => {
    for (const q of p.circuits) q.no = new Map(m).get(String(q.no)) ?? q.no;
    for (const [k, x] of parts()) if (from.has(k) && to.has(k) && json(from.get(k)) !== json(to.get(k))) {
      if (json(x) === json(from.get(k))) into(x, to.get(k)); else renumberCircuitData({ list: project().list, ext: { [k]: x } }, p.name, new Map(m));
    }
  };
  const panel = () => { const L = project()?.list || []; return L.includes(pn) ? pn : L.find((p) => p.name === pn.name); };
  let moved = null; // geri almada numarasını bırakan yeni devre: {x, to}
  const renum = (p, x, to) => { const from = String(x.no); x.no = to; renumberCircuitData(project(), p.name, new Map([[from, to]])); renumberDocData(doc, project(), p.name, new Map([[from, to]])); };
  doc.commit(t('Devre silindi: {no}', { no: `${pn.name}/${no}` }), [], {
    undo: () => {
      const p = panel(); if (!p || p.circuits.includes(c)) return;
      c.no = own0;
      const x = twin ? null : p.circuits.find((q) => String(q.no) === own0), // twin: numara silerken de yineleniyordu, öbür satıra dokunulmaz
        used = new Set([own0, ...p.circuits.map((q) => String(q.no))]);
      if (x) { let n = 1; while (used.has(String(n))) n++; moved = { x, to: String(n) }; renum(p, x, moved.to); }
      swap(p, now, was, back); if (net1 !== net0) doc.net = net0;
      p.circuits.splice(Math.min(i, p.circuits.length), 0, c); save();
    },
    redo: () => {
      const p = panel(), k = p ? (p.circuits.includes(c) ? p.circuits.indexOf(c) : p.circuits.findIndex((x) => String(x.no) === String(c.no))) : -1; if (k < 0) return;
      p.circuits.splice(k, 1);
      swap(p, was, now, ren); if (net1 !== net0) doc.net = net1;
      if (moved && p.circuits.includes(moved.x) && String(moved.x.no) === moved.to && !p.circuits.some((q) => String(q.no) === own0)) renum(p, moved.x, own0);
      moved = null;
      save();
    },
  });
}

/** Yalnız pano / bara adı tutan alanlar (değer adın kendisidir) */
const EXT_FIELDS = new Set(['bus', 'pcc', 'panel', 'pano', 'panels']);
const NET_FIELDS = new Set(['bus', 'a', 'b']);
/**
 * Kimlikteki pano adını değiştirir: P:ad, M:ad, besleme:ad, C:ad/no, B:ad/no, B:üst/→ad, I:kaynak/ad, →ad, circuit:ad/no, ad/no (nos verilirse yalnız o devreler).
 * names: bütün pano adları — adı "ad/…" ile başlayan başka panonun kimliğine dokunulmaz.
 */
function idRenamer(from, to, names, nos = null) {
  const longer = names.filter((n) => n !== from && n.startsWith(from)); // "D1" ↔ "D1/2"
  // circ: devre kimliği (B:, C:, circuit:) — "B:D1/2" panonun kendisi olamaz, D1'in 2. devresidir
  const at = (s, i, circ = false) => s.startsWith(from, i) && !longer.some((n) => s.startsWith(n, i) && ((!circ && s.length === i + n.length) || s[i + n.length] === '/'));
  const swap = (s, i) => s.slice(0, i) + to + s.slice(i + from.length);
  return (s) => {
    let out = s;
    const m = /^(?:[PMCB]|circuit|besleme):/.exec(out), i = m ? m[0].length : 0, circ = !!m && /^[BCc]/.test(m[0]);
    if (at(out, i, circ)) { const rest = out.slice(i + from.length); if (m ? (!rest && !circ) || rest[0] === '/' : rest[0] === '/' && nos?.has(rest.slice(1))) out = swap(out, i); if (out !== s && !rest) return out; } // ad kimliğin tamamıydı: yeni ad "→ad" ise ikinci kez çevrilmez
    const a = out.lastIndexOf('→' + from);
    if (a >= 0 && (a === 0 || /[:/]/.test(out[a - 1])) && out.length === a + 1 + from.length && at(out, a + 1)) out = swap(out, a + 1);
    if (/^I:[^/]+\//.test(out)) { const j = out.indexOf('/') + 1; if (out.length === j + from.length && at(out, j)) out = swap(out, j); }
    return out;
  };
}
/** Nesne ağacındaki kimlik anahtarları ve değerleri (yerinde) */
function walk(o, id, fields, from, to, depth = 0) {
  if (!o || typeof o !== 'object' || ArrayBuffer.isView(o) || depth > 12) return;
  if (Array.isArray(o)) { if (typeof o[0] === 'number') return; for (let i = 0; i < o.length; i++) { if (typeof o[i] === 'string') o[i] = id(o[i]); else walk(o[i], id, fields, from, to, depth + 1); } return; }
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (typeof v === 'string') { const n = fields.has(k) && v === from ? to : id(v); if (n !== v) o[k] = n; }
    else if (fields.has(k) && Array.isArray(v)) v.forEach((x, i) => { if (typeof x === 'string') v[i] = x === from ? to : id(x); else walk(x, id, fields, from, to, depth + 1); });
    else walk(v, id, fields, from, to, depth + 1);
    const nk = id(k);
    if (nk !== k) { const x = o[k]; delete o[k]; put(o, nk, x); }
  }
}

/**
 * Devre numarası değişti ya da devre silindi: numarayla tutulan hesap ayarları (harmonik spektrum, motor kalkış verisi, elle kayıp, …) yeni
 * numaraya taşınır, silinen devreninki silinir. Yoksa ayar sahipsiz kalıp yük varsayılanla (doğrusal, daha az kayıplı) hesaplanır ya da
 * numarayı sonradan alan başka devreye geçer. map: eski no → yeni no | null (silindi); karşılıklı değişim (1 ↔ 2) desteklenir.
 * net: ağ modeli (doc.net); şalter, hat tanımı ve faz bağlantısı kayıtları da taşınır. Dönüş: yeni ağ verisi (değişmediyse aynı nesne).
 */
export function renumberCircuitData(project, panel, map, net = null) {
  const M = new Map([...map].map(([a, b]) => [String(a), b == null ? null : String(b)]).filter(([a, b]) => a && a !== b));
  if (!panel || !M.size) return net;
  const longer = (project?.list || []).map((p) => p.name).filter((n) => n !== panel && n.startsWith(panel + '/')); // "D1" ↔ "D1/2"
  const to = (s, head) => { const no = s.slice(head.length); return s.startsWith(head) && M.has(no) ? (M.get(no) == null ? null : head + M.get(no)) : s; };
  const id = (s) => {
    const m = /^(?:[CB]|circuit):/.exec(s), h = m ? m[0] : '', r = s.slice(h.length);
    if (longer.some((n) => (r === n && !h) || r.startsWith(n + '/'))) return s; // B:AP/2 pano olamaz: "AP/2" adlı pano da olsa AP'nin 2. devresidir
    return r.startsWith(panel + '/') ? to(s, `${h}${panel}/`) : s.startsWith(`c:${panel}:`) ? to(s, `c:${panel}:`) : s;
  };
  const local = (s) => { const m = /^([a-z]+:)(.+?)(#\d+)?$/.exec(s); if (!m || !M.has(m[2])) return s; const n = M.get(m[2]); return n == null ? null : m[1] + n + (m[3] || ''); };
  const visit = (o, f, depth = 0) => {
    if (!o || typeof o !== 'object' || ArrayBuffer.isView(o) || depth > 12) return;
    if (Array.isArray(o)) {
      if (typeof o[0] === 'number') return;
      const next = o.map((x) => (typeof x === 'string' ? f(x) : (visit(x, f, depth + 1), x)));
      if (o.some((x, i) => x !== next[i])) o.splice(0, o.length, ...next.filter((x, i) => x != null || o[i] == null)); // değişmeyen dizi aynı kalır
      return;
    }
    const ent = Object.entries(o).map(([k, v]) => [f(k), typeof v === 'string' ? f(v) ?? '' : v, k, v]), moved = ent.some(([k, , k0]) => k !== k0);
    if (moved) { const won = new Set(ent.filter(([k, , k0]) => k !== k0).map(([k]) => k)); for (const [, , k0] of ent) delete o[k0]; for (const [k, v, k0] of ent) if (k != null && !(k === k0 && won.has(k))) put(o, k, v); }
    else for (const [k, v, , v0] of ent) if (v !== v0) o[k] = v;
    for (const v of Object.values(o)) visit(v, f, depth + 1);
  };
  for (const [sec, x] of Object.entries(project?.ext || {})) if (!HISTORY.has(sec)) visit(x, id);
  for (const m of stores(project)) visit(own(m, panel), local);
  if (!net) return net;
  const N = structuredClone(net);
  visit(N, id);
  return JSON.stringify(N) === JSON.stringify(net) ? net : N;
}

/**
 * Pano penceresi için devre numarası izleyicisi: numaralar tekil ve dolu olduğu anda (yazarken "1" → "12" ara değerlerinde değil) ayarları taşır.
 * Ağ modeli (doc().net) de değişiyorsa numaralar, ayarlar ve ağ tek geri alma adımıdır.
 * @returns {(commit?: boolean) => Map|undefined} her düzenlemeden sonra çağrılır; false: geri alma adımını çağıran yazar (removeCircuit). Dönüş: taşınan / silinen numaralar
 */
export function circuitTracker(project, pn, doc = () => null, save = () => {}) {
  const known = new Map((pn.circuits || []).map((c) => [c, String(c.no ?? '')]));
  const run = (commit = true) => {
    const now = (pn.circuits || []).map((c) => String(c.no ?? ''));
    if (now.some((n) => !n.trim()) || new Set(now).size !== now.length) return;
    const map = new Map();
    // yinelenen numara: ayarlar numarayı değiştirmeden koruyan devrenindir; kopyası silinince ya da yeniden numaralanınca silinmez, taşınmaz
    const kept = new Set(pn.circuits.filter((c) => known.get(c) === String(c.no)).map((c) => String(c.no)));
    for (const [c, no] of known) if (!pn.circuits.includes(c)) { if (!kept.has(no)) map.set(no, null); known.delete(c); }
    for (const c of pn.circuits) { const no = String(c.no), old = known.get(c); if (known.has(c) && old !== no && !kept.has(old) && map.get(old) == null) map.set(old, no); known.set(c, no); }
    if (!map.size) return map;
    const ext0 = JSON.stringify(project()?.ext); // yalnız hesap ayarı taşınsa da adım yazılır: yoksa daha eski adım geri alınınca iki devre aynı numarada birleşirdi
    const D = doc(), net0 = D?.net ?? null, net1 = renumberCircuitData(project(), pn.name, map, net0), sem = renumberDocData(D, project(), pn.name, map);
    if (net1 !== net0) D.net = net1;
    if (!commit || (net1 === net0 && !sem && JSON.stringify(project()?.ext) === ext0)) return map;
    const moved = [...map].filter(([, b]) => b != null), name = pn.name, who = new Set(pn.circuits.filter((c) => moved.some(([, b]) => b === String(c.no))));
    if (!moved.length) return map; // yalnız silinen devre
    const put = (next) => { // proje nesnesi arada kopyayla değişmiş olabilir: pano adıyla bulunur
      const P = project(), p = P?.list?.find((x) => x.name === name), M = new Map(next ? moved : moved.map(([a, b]) => [b, a]));
      const mine = (p?.circuits || []).some((c) => who.has(c)), rows = (p?.circuits || []).filter((c) => M.has(String(c.no)) && (!mine || who.has(c))); // aynı numarayı o arada alan satır yerinde kalır
      for (const c of rows) c.no = M.get(String(c.no));
      if (rows.length) renumberCircuitData(P, name, M);
      if (net1 !== net0) D.net = next ? net1 : net0;
      sem?.(next);
      for (const c of pn.circuits) if (known.has(c)) known.set(c, String(c.no)); save();
    };
    D?.commit?.(t('Devre numarası: {list}', { list: moved.map(([a, b]) => `${name}/${a} → ${b}`).join(', ') }), [], { undo: () => put(false), redo: () => put(true) });
    return map;
  };
  run.known = known; // devre → ayarlarının tutulduğu numara (yinelenirken satırda yazandan farklıdır)
  return run;
}

/**
 * Çizimde devre numarasıyla tutulan seçimler numarayla birlikte taşınır: SEMAURET yol verme türü (vcSchemgen.settings.overrides), 3B tavadaki kablo
 * seçimi ve elle girilen çap (_tray3d.sel; geri alma adımı olmadığından geri dönüş o anki seçimden kurulur). Dönüş: (yeni mi) => void, değişiklik yoksa null
 */
export function renumberDocData(doc, project, panel, map) {
  const run = (m) => [[doc?.vcSchemgen?.settings, 'overrides'], [doc?._tray3d, 'sel']].filter(([s, k]) => {
    const was = s?.[k], now = was && renumberCircuitData({ list: project?.list }, panel, m, was);
    if (now === was) return false;
    s[k] = now;
    return true;
  }).length;
  if (!run(map)) return null;
  const moved = [...map].filter(([, b]) => b != null);
  return (next) => { run(new Map(next ? moved : moved.map(([a, b]) => [b, a]))); };
}

/** Ağ modelindeki (doc.net) bara ve şalter başvuruları; değişmediyse aynı nesne döner */
export function renameNet(net, from, to, names = []) {
  if (!net) return net;
  const N = structuredClone(net);
  walk(N, idRenamer(from, to, names), NET_FIELDS, from, to);
  for (const b of N.buses || []) if (b?.name === from) b.name = to;
  return JSON.stringify(N) === JSON.stringify(net) ? net : N;
}

/** Çizimde pano adını taşıyan nesnelerin değişikliği: sembol PANO özniteliği, linye güzergâhı ve etiketi, kablo etiketi, sanal kablolama */
export function renamePanelChanges(doc, from, to, names = []) {
  const all = panelNames(doc, names), out = [], mine = (key) => typeof key === 'string' && splitCircuitKey(key, all)?.pano === from;
  const key = (k) => to + k.slice(from.length), id2 = idRenamer(from, to, [...all]);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    const pano = e.type === 'INSERT' && getAttr(e, 'PANO') === from, rt = mine(e._circuit), lb = mine(e._circuitLabel), vw = e._vwire?.panel === from;
    const ab = typeof e._arc?.bus === 'string' ? id2(e._arc.bus) : null, arc = ab !== null && ab !== e._arc.bus; // ark etiketinin barası (P:ad): eski adla kalsa etiket denetlenemezdi
    const tr = typeof e._tray3dRoute === 'string' ? (mine(e._tray3dRoute) ? key(e._tray3dRoute) : id2(e._tray3dRoute)) : null, tray = tr !== null && tr !== e._tray3dRoute;
    const tx = e.type === 'TEXT' && typeof e.text === 'string' && e.text.startsWith(from + '/') && (lb || ((e.layer === LINYE_LAYER || e.layer === 'E-KABLO-ETIKET') && mine(labelKey(e.text, all))));
    const nm = e.type === 'TEXT' && e.layer === 'E-PANO' && e.text === from; // pano sembolünün yanındaki ad
    if (!pano && !rt && !lb && !tx && !vw && !nm && !arc && !tray) continue;
    const after = structuredClone(e);
    if (pano) setAttr(doc, after, 'PANO', to);
    if (rt) after._circuit = key(e._circuit);
    if (lb) after._circuitLabel = key(e._circuitLabel);
    if (tx) after.text = key(e.text);
    if (nm) after.text = to;
    if (vw) after._vwire.panel = to;
    if (arc) after._arc.bus = ab;
    if (tray) after._tray3dRoute = tr;
    out.push({ id, before: structuredClone(e), after });
  }
  return out;
}

/**
 * SEMAURET (src/schemgen.js) kayıtlarındaki pano adını yerinde değiştirir: sayfa nesnelerinin _sg işareti, sayfa kaydının devreleri ve grubu,
 * yol verme seçimleri. Sayfadaki yazılar eski kalır (PANO.SEMAESKI bildirir, SEMAURET yeniler). dry: yalnız sayar. @returns {number} değişen kayıt
 */
export function renameSchem(doc, from, to, names, dry = false) {
  const all = new Set(names); let n = 0;
  const key = (k) => { if (typeof k !== 'string' || splitCircuitKey(k, all)?.pano !== from) return k; n++; return to + k.slice(from.length); };
  for (const L of doc.layouts || []) {
    const pd = typeof doc.paperDoc === 'function' ? doc.paperDoc(L) : L._doc;
    for (const { e } of pd?.items?.values() || []) {
      const i = typeof e?._sg === 'string' ? e._sg.indexOf(':') + 1 : 0;
      if (i) { const v = e._sg.slice(0, i) + key(e._sg.slice(i)); if (!dry) e._sg = v; }
    }
  }
  const st = doc.vcSchemgen;
  for (const p of st?.pages || []) {
    if (p.group === from) { n++; if (!dry) p.group = to; }
    for (const c of p.circuits || []) {
      const v = key(c.key);
      if (v === c.key || dry) continue;
      c.key = v;
      if (c.v?.BASLIK != null && c.v.PANO == null) c.v.PANO = from; // eski kayıt: sayfada yazan ad
    }
  }
  const ov = st?.settings?.overrides;
  for (const k of Object.keys(ov || {})) { const v = key(k); if (v !== k && !dry) { const x = ov[k]; delete ov[k]; put(ov, v, x); } }
  return n;
}

/**
 * Panoyu her yerde yeniden adlandırır: proje (tali panoların üst panosu, hesap ayarları), ağ modeli ve çizim. Çizim ya da ağ değişiyorsa tek
 * geri alma adımıdır (geri al pano adını da döndürür). project: güncel proje (işlev — geri almada yeniden okunur).
 * @returns {{changed: number, nested: number, schem: number}} değişen çizim nesnesi; blok / dizi içinde eski adla kalan sembol; SEMAURET kaydı
 */
export function renamePanel({ project, doc, pn, to, save = () => {} }) {
  const from = pn.name, names = project().list.map((p) => p.name);
  const changes = renamePanelChanges(doc, from, to, names), net0 = doc.net ?? null, net1 = renameNet(net0, from, to, names);
  const schem = renameSchem(doc, from, to, names, true);
  const apply = (a, b, net) => {
    const P = project(), p = P?.list?.find((x) => x === pn) || P?.list?.find((x) => x.name === a);
    if (p?.name === a && !P.list.some((x) => x !== p && x.name === b)) {
      if (schem) renameSchem(doc, a, b, P.list.map((x) => x.name));
      for (const x of P.list) if (x.parent === a) x.parent = b;
      renamePanelData(P, a, b);
      if (doc._tray3d?.sel) walk(doc._tray3d.sel, idRenamer(a, b, P.list.map((x) => x.name), new Set((p.circuits || []).map((c) => String(c.no)))), EXT_FIELDS, a, b); // 3B tava kablo seçimi
      p.name = b;
      if (net0 !== net1) doc.net = net; // yalnız bu adım değiştirdiyse
      save();
    }
  };
  apply(from, to, net1);
  // geri alma geçmişi varsa her zaman adım: daha eski bir ağ düzenlemesi geri alınınca ad da önce geri dönsün, ağ eski adla kalmasın
  if (changes.length || net0 !== net1 || schem || doc.undoStack?.length) doc.commit(t('Pano adı: {from} → {to}', { from, to }), changes, { undo: () => apply(to, from, net0), redo: () => apply(from, to, net1) });
  return { changed: changes.length, nested: [...nestedCircuits(doc).values()].filter((q) => q.pano === from).reduce((s, q) => s + q.n, 0), schem };
}
