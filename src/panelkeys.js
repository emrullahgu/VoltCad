// Pano adıyla anahtarlanan proje verisi (project.ext.<bölüm>.panels[ad]): bara, ısıl hesap, yerleşim, sanal kablolama…
// ve pano adını taşıyan başvurular: hesap ayarları (P:<ad>, C:<ad>/<no>, <ad>/<no>, →<ad>), ağ modeli (doc.net), çizimdeki semboller.
import { own } from './safeobj.js';
import { getAttr, setAttr, labelKey, panelNames, nestedCircuits, LINYE_LAYER } from './electrical.js';
import { splitCircuitKey } from './netgraph.js';
import { t } from './i18n.js';

const stores = (project) => Object.values(project?.ext || {}).map((x) => x?.panels).filter((m) => m && typeof m === 'object' && !Array.isArray(m));
const put = (o, k, value) => Object.defineProperty(o, k, { value, enumerable: true, configurable: true, writable: true }); // "__proto__" adı da güvenli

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
  for (const x of Object.values(project?.ext || {})) walk(x, id, EXT_FIELDS, from, to);
}
/** Pano silindi: ayarları da silinir (yoksa raporda sahipsiz kalır) */
export function dropPanelData(project, name) { for (const m of stores(project)) if (own(m, name) !== undefined) delete m[name]; }

/**
 * Panoyu siler; tali panoları üst panosuna bağlanır. Onlar, silinen panoda tanımlı topraklama sistemini (pano alanı ya da ağdaki bara kaydı) ve
 * kök silindiyse boş olan besleme şeklini alır: yoksa TT tesis TN sayılır, Σ%e sınırı denetlenmez.
 */
export function deletePanel(project, pn, net = null) {
  const busSys = (n) => net?.buses?.find((b) => b?.name === n)?.sys || '', sys = pn.sys || busSys(pn.name);
  for (const p of project.list) if (p !== pn && p.parent === pn.name) {
    p.parent = pn.parent || '';
    if (!p.parent && !p.supply && pn.supply) p.supply = pn.supply;
    if (sys && !p.sys && !busSys(p.name)) p.sys = sys;
  }
  dropPanelData(project, pn.name);
  project.list.splice(project.list.indexOf(pn), 1);
}

/** Yalnız pano / bara adı tutan alanlar (değer adın kendisidir) */
const EXT_FIELDS = new Set(['bus', 'pcc', 'panel', 'pano', 'panels']);
const NET_FIELDS = new Set(['bus', 'a', 'b']);
/**
 * Kimlikteki pano adını değiştirir: P:ad, M:ad, C:ad/no, B:ad/no, B:üst/→ad, I:kaynak/ad, →ad, circuit:ad/no, ad/no (nos verilirse yalnız o devreler).
 * names: bütün pano adları — adı "ad/…" ile başlayan başka panonun kimliğine dokunulmaz.
 */
function idRenamer(from, to, names, nos = null) {
  const longer = names.filter((n) => n !== from && n.startsWith(from)); // "D1" ↔ "D1/2"
  const at = (s, i) => s.startsWith(from, i) && !longer.some((n) => s.startsWith(n, i) && (s.length === i + n.length || s[i + n.length] === '/'));
  const swap = (s, i) => s.slice(0, i) + to + s.slice(i + from.length);
  return (s) => {
    let out = s;
    const m = /^(?:[PMCB]|circuit):/.exec(out), i = m ? m[0].length : 0;
    if (at(out, i)) { const rest = out.slice(i + from.length); if (m ? !rest || rest[0] === '/' : rest[0] === '/' && nos?.has(rest.slice(1))) out = swap(out, i); }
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
 */
export function renumberCircuitData(project, panel, map) {
  const M = new Map([...map].map(([a, b]) => [String(a), b == null ? null : String(b)]).filter(([a, b]) => a && a !== b));
  if (!panel || !M.size) return;
  const longer = (project?.list || []).map((p) => p.name).filter((n) => n !== panel && n.startsWith(panel + '/')); // "D1" ↔ "D1/2"
  const to = (s, head) => { const no = s.slice(head.length); return s.startsWith(head) && M.has(no) ? (M.get(no) == null ? null : head + M.get(no)) : s; };
  const id = (s) => {
    const m = /^(?:[CB]|circuit):/.exec(s), h = m ? m[0] : '', r = s.slice(h.length);
    if (longer.some((n) => r === n || r.startsWith(n + '/'))) return s;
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
  for (const x of Object.values(project?.ext || {})) visit(x, id);
  for (const m of stores(project)) visit(own(m, panel), local);
}

/**
 * Pano penceresi için devre numarası izleyicisi: numaralar tekil ve dolu olduğu anda (yazarken "1" → "12" ara değerlerinde değil) ayarları taşır.
 * @returns {() => void} her düzenlemeden sonra çağrılır
 */
export function circuitTracker(project, pn) {
  const known = new Map((pn.circuits || []).map((c) => [c, String(c.no ?? '')]));
  return () => {
    const now = (pn.circuits || []).map((c) => String(c.no ?? ''));
    if (now.some((n) => !n.trim()) || new Set(now).size !== now.length) return;
    const map = new Map();
    for (const [c, no] of known) if (!pn.circuits.includes(c)) { map.set(no, null); known.delete(c); }
    for (const c of pn.circuits) { const no = String(c.no); if (known.has(c) && known.get(c) !== no) map.set(known.get(c), no); known.set(c, no); }
    renumberCircuitData(project(), pn.name, map);
  };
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
  const key = (k) => to + k.slice(from.length);
  for (const id of doc.order) {
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    const pano = e.type === 'INSERT' && getAttr(e, 'PANO') === from, rt = mine(e._circuit), lb = mine(e._circuitLabel), vw = e._vwire?.panel === from;
    const tx = e.type === 'TEXT' && typeof e.text === 'string' && e.text.startsWith(from + '/') && (lb || ((e.layer === LINYE_LAYER || e.layer === 'E-KABLO-ETIKET') && mine(labelKey(e.text, all))));
    const nm = e.type === 'TEXT' && e.layer === 'E-PANO' && e.text === from; // pano sembolünün yanındaki ad
    if (!pano && !rt && !lb && !tx && !vw && !nm) continue;
    const after = structuredClone(e);
    if (pano) setAttr(doc, after, 'PANO', to);
    if (rt) after._circuit = key(e._circuit);
    if (lb) after._circuitLabel = key(e._circuitLabel);
    if (tx) after.text = key(e.text);
    if (nm) after.text = to;
    if (vw) after._vwire.panel = to;
    out.push({ id, before: structuredClone(e), after });
  }
  return out;
}

/**
 * Panoyu her yerde yeniden adlandırır: proje (tali panoların üst panosu, hesap ayarları), ağ modeli ve çizim. Çizim ya da ağ değişiyorsa tek
 * geri alma adımıdır (geri al pano adını da döndürür). project: güncel proje (işlev — geri almada yeniden okunur).
 * @returns {{changed: number, nested: number}} değişen çizim nesnesi; blok / dizi içinde eski adla kalan sembol
 */
export function renamePanel({ project, doc, pn, to, save = () => {} }) {
  const from = pn.name, names = project().list.map((p) => p.name);
  const changes = renamePanelChanges(doc, from, to, names), net0 = doc.net ?? null, net1 = renameNet(net0, from, to, names);
  const apply = (a, b, net) => {
    const P = project(), p = P?.list?.find((x) => x === pn) || P?.list?.find((x) => x.name === a);
    if (p?.name === a && !P.list.some((x) => x !== p && x.name === b)) {
      for (const x of P.list) if (x.parent === a) x.parent = b;
      renamePanelData(P, a, b);
      p.name = b;
      if (net0 !== net1) doc.net = net; // yalnız bu adım değiştirdiyse
      save();
    }
  };
  apply(from, to, net1);
  if (changes.length || net0 !== net1) doc.commit(t('Pano adı: {from} → {to}', { from, to }), changes, { undo: () => apply(to, from, net0), redo: () => apply(from, to, net1) });
  return { changed: changes.length, nested: [...nestedCircuits(doc).values()].filter((q) => q.pano === from).reduce((s, q) => s + q.n, 0) };
}
