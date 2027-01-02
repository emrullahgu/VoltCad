// Başka .vcad kopyasından (ya da sürümden) pano alma: fark listesi ve tek adımda geri alınan aktarım. Saf mantık, DOM yok.
// Arayüz: src/ext/compare.js · Belge: docs/features/compare.md
//
// Bir panoyla gelen veri: cetveli (pano nesnesi), project.ext.<bölüm>.panels[ad], pano / devre kimliğiyle tutulan hesap ayarları (P:ad, C:ad/no…) ve
// ağ modelindeki kayıtları (şalter, hat, faz bağlantısı, bara, panoya bağlı kaynak ve kuplaj). Hakediş geçmişi ve proje geneli ayarlar alınmaz.
import { put, panelStep, HISTORY, EXT_FIELDS, NET_FIELDS, panelOwner, deletePanel } from './panelkeys.js';
import { comparePanels, panelList } from './compare.js';
import { panelTopology, splitCircuitKey } from './netgraph.js';
import { normalizeNet, isEmptyNet } from './net/model.js';
import { getAttr } from './electrical.js';
import { t } from './i18n.js';
import { sameData } from './safeobj.js';

const isObj = (o) => o != null && typeof o === 'object';
const isMap = (o) => isObj(o) && !Array.isArray(o) && !ArrayBuffer.isView(o);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const same = sameData;
const RESULTS = new Set(['last', 'runs']); // saklanan hesap sonucu: ayar değildir
const NAME_FIELD = new Set(['name']);

// ---------------------------------------------------------------- panoya ait kayıtlar
/**
 * who(kimlik) → [ad] | null. Panolara ait kayıtlar: [{owners: [ad], path, value, item?}]. path adımı: anahtar ya da dizi kaydı {id, name?}; item: dizideki kimlik metni.
 * Dizi kaydının kimliği id'sidir; id'si yoksa adı, panoları ve sırası (kompanzasyon, filtre: başka panonun adsız kaydıyla karışmaz).
 * in: kaydın bulunduğu dizi (yeni kayıt, oradaki komşularına göre yerleşir).
 * Dönüşün loose alanı: kimliği olmayan ve panoya yalnız içindeki alt kayıtla bağlı olanlar (motor kalkış adımı): öteki kopyadaki eşi bilinemez, alınmaz ama söylenir.
 * skip(değer): kendiliğinden oluşmuş başlangıç durumu (fark sayılmaz).
 */
function collect(root, names, who, isNet, skip = () => false) {
  const out = []; out.loose = [];
  const visit = (o, path) => {
    if (!isObj(o) || ArrayBuffer.isView(o) || path.length > 12) return;
    const key = path.at(-1), fields = isNet ? (key === 'buses' ? NAME_FIELD : NET_FIELDS) : EXT_FIELDS;
    if (Array.isArray(o)) {
      if (typeof o[0] === 'number') return;
      const seen = new Map();
      for (const [at, x] of o.entries()) {
        if (typeof x === 'string') { const w = fields.has(key) && names.has(x) ? [x] : who(x); if (w) out.push({ owners: w, path, item: x, value: true, at, in: o }); continue; }
        if (!isMap(x)) continue;
        const owners = [...new Set(Object.entries(x).flatMap(([k, v]) => (typeof v !== 'string' ? [] : fields.has(k) && names.has(v) ? [v] : who(v) || [])))];
        const anon = x.id == null || x.id === '', id = String((anon ? x.name : x.id) ?? '');
        if (owners.length) {
          const base = anon ? JSON.stringify([id, owners]) : id, n = seen.get(base) || 0;
          seen.set(base, n + 1);
          out.push({ owners, path: [...path, { id: id || String(at + 1), key: anon || n ? `${base}#${n}` : base, anon }], value: x, at, in: o });
        } else if (id) visit(x, [...path, { id, name: x.name }]);
        else {
          const n = out.length;
          visit(x, [...path, { id }]);
          const sub = out.splice(n);
          if (sub.length) out.loose.push({ owners: [...new Set(sub.flatMap((e) => e.owners))], path, value: x });
        }
      }
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (!path.length && !isNet && HISTORY.has(k)) continue;
      if (!isNet && path.length === 1 && k === 'panels' && isMap(v)) { for (const [n, x] of Object.entries(v)) if (names.has(n) && !skip(x)) out.push({ owners: [n], path: [...path, k, n], value: x }); continue; }
      if (RESULTS.has(k)) continue;
      const w = who(k);
      if (w) out.push({ owners: w, path: [...path, k], value: v }); else visit(v, [...path, k]);
    }
  };
  visit(root || {}, []);
  return out;
}
const keyOf = (e) => JSON.stringify([e.path.map((s) => (isObj(s) ? { id: s.key ?? s.id } : s)), e.item]);
const recordAt = (arr, s) => (Array.isArray(arr) ? arr.find((x) => isMap(x) && String(x.id ?? x.name) === s.id && (s.name === undefined || x.name === s.name)) : undefined);
const stepIn = (o, s) => (isObj(s) ? recordAt(o, s) : isMap(o) && Object.hasOwn(o, s) ? o[s] : undefined);

/**
 * İki proje için ortak adlar, sahip bulucu ve iki yanın kayıtları. ticked: birlikte alınan panolar (bunların arasında yer değiştiren kaynağın şalteri de gelir).
 * known: aktarımın başındaki {panels, gear}; geri al / yinele silinmiş panonun kaydını da tanır.
 */
function sides(A, netA, B, netB, { skip, ticked = new Set(), known = null } = {}) {
  const names = new Set(), nos = new Map(), panels = [...panelList(A), ...panelList(B), ...(known?.panels || [])];
  for (const p of panels) {
    if (!p.name) continue;
    names.add(p.name);
    if (!nos.has(p.name)) nos.set(p.name, new Set());
    for (const c of p.circuits || []) nos.get(p.name).add(String(c?.no));
  }
  const owner = panelOwner(names, nos), nA = normalizeNet(netA), nB = normalizeNet(netB), gear = known?.gear || new Map(), every = new Map();
  if (!known) for (const x of [...nA.sources, ...nA.couplings, ...nB.sources, ...nB.couplings]) { // kaynak / kuplaj şalterinin (Q:id ya da özel adı) durumu ve dalının hattı (I:id, K:id) barasının panosuyla gelir
    const L = [x.bus, x.a, x.b].map((b) => String(b ?? '').replace(/^P:/, '')).filter((b) => names.has(b));
    for (const k of [`Q:${x.id}`, `K:${x.id}`, `I:${x.id}`, x.sw?.id].filter(Boolean)) {
      gear.set(k, gear.has(k) ? gear.get(k).filter((b) => L.includes(b)) : L);
      every.set(k, [...new Set([...(every.get(k) || []), ...L])]);
    }
  }
  for (const [k, L] of every) if (gear.get(k).length || L.every((b) => ticked.has(b))) gear.set(k, L); // yalnız bir ucu değişen kuplajın şalteri iki kopyadaki bütün panolarınındır
  const who = (s) => { const n = owner(s), q = n ? null : gear.get(s); return n ? [n] : q?.length ? q : null; };
  const roots = (P, n) => ({ ext: P?.ext || {}, net: n });
  const all = (P, n, s) => ({ ext: collect(P?.ext, names, who, false, s), net: collect(n, names, who, true) });
  return { names, known: { panels: panels.map((p) => ({ name: p.name, circuits: (p.circuits || []).map((c) => ({ no: c?.no })) })), gear }, a: roots(A, nA), b: roots(B, netB ? nB : null), have: all(A, nA, skip), want: all(B, nB) };
}

/**
 * have → want geçişi: {set, del, kept}. Karşı kopyada bölüm, ağ modeli (ya da işletme modu gibi kapsayan kayıt) hiç yoksa bu projedeki ayar silinmez;
 * aynı kimlikli kaynak / kuplaj karşıda başka panoya bağlıysa da silinmez (kept: söylenir). exact: kendi anlık görüntüsüne dönüş, koşulsuz.
 */
function plan(have, want, other, exact) {
  const W = new Map(want.map((e) => [keyOf(e), e])), H = new Map(have.map((e) => [keyOf(e), e])), del = [], kept = [];
  for (const [k, e] of H) {
    if (W.has(k)) continue;
    let o = other;
    const last = e.path.at(-1), up = e.item === undefined ? e.path.slice(0, -1) : e.path;
    if (!exact) {
      if (up.some((s, i) => (i === 0 || isObj(s)) && (o = up.slice(0, i + 1).reduce(stepIn, other)) === undefined)) continue;
      if (isObj(last) && !last.anon && recordAt(up.reduce(stepIn, other), { id: last.id })) { kept.push(e); continue; }
    }
    del.push(e);
  }
  return { del, kept, set: [...W].filter(([k, e]) => !H.has(k) || !same(H.get(k).value, e.value)).map(([k, e]) => ({ ...e, from: H.get(k)?.value, was: H.get(k)?.owners })) };
}

function remove(root, e) {
  const last = e.path.at(-1), o = (e.item === undefined ? e.path.slice(0, -1) : e.path).reduce(stepIn, root);
  if (e.item !== undefined) { const i = o?.indexOf?.(e.item) ?? -1; if (i >= 0) o.splice(i, 1); } else if (isObj(last)) { const i = o?.indexOf?.(e.value) ?? -1; if (i >= 0) o.splice(i, 1); } else if (o) delete o[last];
}
/** Yeni kaydın dizideki yeri: kaynakta kendinden önce gelen, burada da bulunan en yakın kaydın ardı; öyle kayıt yoksa sonra gelen en yakının önü; o da yoksa son. TCC'de sıra koruma zinciridir (kaynaktan yüke) */
function placeOf(o, e) {
  const L = e.in || [], find = (x) => (!isMap(x) ? o.indexOf(x) : o.findIndex((y) => isMap(y) && (x.id != null && x.id !== '' ? String(y.id) === String(x.id) : same(y, x))));
  for (let i = e.at - 1; i >= 0; i--) { const k = find(L[i]); if (k >= 0) return k + 1; }
  for (let i = e.at + 1; i < L.length; i++) { const k = find(L[i]); if (k >= 0) return k; }
  return o.length;
}
/** Kaydı yazar. keepAt: yeni dizi kaydı kaynaktaki sırasına girer (geri al; yoksa komşularına göre: placeOf). Dönüş: '' | 'conflict' (aynı kimlik bu projede başka içerikle, bu panolara ait değil) | 'missing' (kapsayan kayıt yok) */
function write(root, e, keepAt) {
  let o = root;
  const steps = e.item === undefined ? e.path.slice(0, -1) : e.path, last = e.path.at(-1);
  for (const [i, s] of steps.entries()) {
    let n = stepIn(o, s);
    if (n === undefined) {
      if (isObj(s) || !isMap(o)) return 'missing';
      put(o, s, isObj(e.path[i + 1]) || i === e.path.length - 1 ? [] : {}); n = o[s];
    }
    o = n;
  }
  if (e.item !== undefined) { if (!Array.isArray(o)) return 'missing'; if (!o.includes(e.item)) o.splice(keepAt ? e.at : placeOf(o, e), 0, e.item); return ''; }
  if (!isObj(last)) { if (!isMap(o)) return 'missing'; put(o, last, clone(e.value)); return ''; }
  if (!Array.isArray(o)) return 'missing';
  const i = o.indexOf(e.from !== undefined ? e.from : last.anon ? undefined : recordAt(o, last));
  if (i < 0) o.splice(keepAt ? e.at : placeOf(o, e), 0, clone(e.value)); else if (e.from !== undefined) o[i] = clone(e.value); else if (!same(o[i], e.value)) return 'conflict';
  return '';
}

// ---------------------------------------------------------------- fark listesi
const once = (P, name) => panelList(P).filter((p) => p.name === name).length;
const pathText = (e) => [...e.path.map((s) => (isObj(s) ? s.name || s.id : s)), ...(e.item === undefined ? [] : [e.item])];
/** Ayar kaydının yaprak farkları: [{path: [ad…], from, to}] */
function leaves(path, from, to, out = [], depth = 0) {
  if (isMap(from) && isMap(to) && depth < 6) { for (const k of new Set([...Object.keys(from), ...Object.keys(to)])) if (k !== 'uid' && !same(from[k], to[k])) leaves([...path, k], from[k], to[k], out, depth + 1); } else out.push({ path, from, to });
  return out;
}
/**
 * Karşı kopyadan alınabilecek panolar (değerler: bu projedeki → karşıdaki).
 * Dönüş: [{name, kind: 'added' yalnız karşıda | 'deleted' yalnız bu projede | 'modified', props, rows, settings: [{path, from, to}], blocked: ad bir yanda birden çok}]
 */
export function panelChoices(P, net, other, otherNet, { skip } = {}) {
  const S = sides(P, net, other, otherNet, { skip }), out = new Map();
  for (const d of comparePanels(other, P)) out.set(d.name, { ...d, settings: [], blocked: once(P, d.name) > 1 || once(other, d.name) > 1 || !S.names.has(d.name) });
  for (const k of ['ext', 'net']) {
    const p = plan(S.have[k], S.want[k], S.b[k], false);
    for (const e of [...p.del.map((x) => ({ ...x, from: x.value, value: undefined })), ...p.set]) for (const name of new Set([...e.owners, ...(e.was || [])])) { // was: panolar arasında taşınan kaynak eski panosunda da görünür, ikisi birlikte alınır
      if (!out.has(name)) out.set(name, { name, kind: 'modified', props: [], rows: { added: [], deleted: [], changed: [] }, settings: [], blocked: once(P, name) > 1 || once(other, name) > 1 });
      out.get(name).settings.push(...leaves([...(k === 'net' ? ['net'] : []), ...pathText(e)], e.from, e.value));
    }
  }
  return [...out.values()].filter((d) => d.kind !== 'modified' || d.props.length || d.rows.added.length || d.rows.deleted.length || d.rows.changed.length || d.settings.length);
}

const looseText = (have, want) => {
  const by = (L) => { const m = new Map(); for (const e of L) { const k = pathText(e).join(' / '); m.set(k, [...(m.get(k) || []), e.value]); } return m; }, H = by(have), W = by(want);
  return [...new Set([...H.keys(), ...W.keys()])].filter((k) => !same(H.get(k), W.get(k)));
};
/** Farklı olduğu hâlde panoyla alınamayan (kimliği olmayan) kayıtların yerleri */
export function looseDiffs(P, net, other, otherNet) {
  const S = sides(P, net, other, otherNet);
  return ['ext', 'net'].flatMap((k) => looseText(S.have[k].loose, S.want[k].loose));
}

// ---------------------------------------------------------------- aktarım
/**
 * Seçilen panoları karşı kopyadaki hâline getirir (P yerinde değişir; net kopyalanır). Dönüş: {net, notes: [uyarı metni]}.
 * exact: kendi anlık görüntüsüne dönüş (geri al / yinele).
 */
export function takePanels(P, net, other, otherNet, names, { exact = false, doc = null, known = null } = {}) {
  const set = new Set(names), S = sides(P, net, other, otherNet, { ticked: set, known });
  // iki panoyu ilgilendiren kayıt (kuplaj ve şalteri) işaretlenmeyen öteki panoyu da değiştirirdi: ikisi birlikte alınmadıkça olduğu gibi kalır, söylenir.
  // Öteki pano bu projede yoksa ya da alınan pano siliniyorsa kayıt onunla gelir / gider; geri al ve yinele kendi anlık görüntüsüne koşulsuz döner
  const src = panelList(other), inSrc = (n) => src.findIndex((p) => p.name === n), notes = [], here = new Set(P.list.map((p) => p.name));
  const others = (L) => (exact || L.some((n) => set.has(n) && inSrc(n) < 0) ? [] : L.filter((n) => !set.has(n) && here.has(n))), mine = (L, all = false) => L.filter((e) => e.owners.some((n) => set.has(n)) && (all || !others(e.owners).length));
  if (!P.list.some((p) => !set.has(p.name)) && !names.some((n) => inSrc(n) >= 0)) throw new Error(t('Projede en az bir pano kalmalı'));
  const cur = P.list[P.cur || 0]?.name;
  P.ext ||= {};
  const plans = ['ext', 'net'].map((k) => [k, plan(mine(S.have[k]), mine(S.want[k]), S.b[k], exact)]);
  const joint = new Map(), hold = (e, L) => { const k = pathText(e).join(' / '); joint.set(k, [...new Set([...(joint.get(k) || []), ...L])]); }, ownersIn = (L, e) => { const k = keyOf(e); return others(L.find((x) => keyOf(x) === k)?.owners || []); };
  if (!exact) for (const k of ['ext', 'net']) {
    const p = plan(mine(S.have[k], true), mine(S.want[k], true), S.b[k], false);
    for (const e of [...p.del, ...p.set, ...p.kept]) if (others(e.owners).length) hold(e, [...new Set([...others(e.owners), ...ownersIn(S.have[k], e), ...ownersIn(S.want[k], e)])]);
  }
  if (!exact) P.list.forEach((p, i) => { if (set.has(p.name)) P.list[i] = { ...p }; }); // geri almanın sakladığı nesneye silinen üst panonun bağlaması yazılmaz
  for (const n of names) if (inSrc(n) < 0) { const i = P.list.findIndex((p) => p.name === n); if (i >= 0) { if (exact) P.list.splice(i, 1); else deletePanel(P, P.list[i], net); } }
  for (const n of names.filter((x) => inSrc(x) >= 0).sort((a, b) => inSrc(a) - inSrc(b))) {
    const p = exact ? src[inSrc(n)] : clone(src[inSrc(n)]), i = P.list.findIndex((x) => x.name === n), at = exact ? other.at.get(n) : null;
    if (!exact && p.uid && P.list.some((x) => x.name !== n && x.uid === p.uid)) delete p.uid; // karşıda yeniden adlandırılmış pano: iki pano aynı kimliği taşımaz
    if (i >= 0) P.list[i] = p; else P.list.splice(at ?? P.list.length, 0, p);
  }
  if (P.cur !== undefined) P.cur = Math.max(0, P.list.findIndex((p) => p.name === cur)); // gösterilen pano sırası değil, adıyla korunur
  const root = { ext: P.ext, net: S.a.net }, bad = { conflict: [], missing: [] };
  for (const [k, p] of plans) {
    for (const e of p.del) remove(root[k], e);
    for (const e of p.set) { const r = write(root[k], e, exact); if (!r) continue; const L = r === 'conflict' ? ownersIn(S.have[k], e) : []; if (L.length) hold(e, L); else bad[r].push(pathText(e).join(' / ')); }
    for (const e of p.kept) { const L = ownersIn(S.want[k], e); if (L.length) hold(e, L); else bad.conflict.push(pathText(e).join(' / ')); }
  }
  if (exact) for (const s of Object.keys(P.ext)) if (!(s in (other.ext || {})) && plans[0][1].del.some((e) => e.path[0] === s) && hollow(P.ext[s])) delete P.ext[s]; // aktarımın oluşturduğu boş bölüm
  if (joint.size) notes.push(t('Başka panoyu da ilgilendiren kayıtlar değişmedi; almak için ayraç içindeki panoyu da işaretleyin: {list}', { list: [...joint].map(([k, L]) => `${k} (${L.join(', ')})`).join('; ') }));
  if (bad.conflict.length) notes.push(t('Aynı kimlik öteki kopyada başka panoya bağlı, bu projedeki değişmedi: {list}', { list: bad.conflict.join(', ') }));
  const loose = exact ? [] : ['ext', 'net'].flatMap((k) => looseText(mine(S.have[k].loose, true), mine(S.want[k].loose, true)));
  if (loose.length) notes.push(t('Kimliği olmayan kayıtlar iki kopyada farklı ve alınmaz, elle denetleyin: {list}', { list: loose.join(', ') }));
  if (bad.missing.length) notes.push(t('Bu projede karşılığı olmayan kayıtlar alınmadı: {list}', { list: bad.missing.join(', ') }));
  const N = plans[1][1].del.length || plans[1][1].set.length ? root.net : net;
  if (!exact) notes.push(...missingRefs(P, N, other, names, doc));
  return { net: N && isEmptyNet(normalizeNet(N)) ? null : N ?? null, notes };
}
const hollow = (o) => isObj(o) && Object.values(o).every(hollow);

/** Alınan panoların projede bulunmayan başvuruları (adıyla) */
function missingRefs(P, net, other, names, doc) {
  const out = [], has = new Set(P.list.map((p) => p.name)), L = P.list.filter((p) => names.includes(p.name));
  for (const p of L) if (p.parent && !has.has(p.parent)) out.push(t('{name}: üst pano "{parent}" bu projede yok', { name: p.name, parent: p.parent }));
  for (const c of panelTopology(P.list).cycles) if (c.some((n) => names.includes(n))) out.push(t('Pano besleme döngüsü: {v1}', { v1: [...c, c[0]].join(' → ') }));
  // karşı kopyanın proje kataloğundaki kayıt bu projenin kataloğunda yok
  const ids = (x) => new Set((x?.ext?.catalog?.items || []).map((i) => i?.id)), here = ids(P), there = ids(other), cat = new Set();
  const scan = (o, d = 0) => { if (isObj(o) && d < 12) for (const [k, v] of Object.entries(o)) if (typeof v === 'string') { if (/catalogId$/i.test(k) && there.has(v) && !here.has(v)) cat.add(v); } else scan(v, d + 1); };
  for (const p of L) { scan(p); for (const x of Object.values(P.ext || {})) if (isMap(x?.panels) && Object.hasOwn(x.panels, p.name)) scan(x.panels[p.name]); }
  if (cat.size) out.push(t('Bu projenin kataloğunda olmayan kayıtlar: {list}', { list: [...cat].join(', ') }));
  const bus = new Set([...has, ...(net?.buses || []).map((b) => b.name)]), known = (r) => !r || bus.has(String(r).replace(/^[PN]:/, ''));
  for (const s of [...(net?.sources || []).map((x) => [x, [x.bus]]), ...(net?.couplings || []).map((x) => [x, [x.a, x.b]])]) for (const r of s[1]) if (!known(r)) out.push(t('Ağ modeli: {name} kaydının barası "{bus}" bu projede yok', { name: s[0].name || s[0].id, bus: r }));
  const lost = new Map(), set = new Set(names), all = new Set([...has, ...names]), nos = new Map(P.list.map((p) => [p.name, new Set((p.circuits || []).map((c) => String(c.no)))]));
  for (const id of doc?.order || []) {
    const e = doc.items.get(id)?.e, k = e?.type === 'INSERT' ? { pano: getAttr(e, 'PANO'), devre: getAttr(e, 'DEVRE') } : typeof e?._circuit === 'string' ? splitCircuitKey(e._circuit, all) : null;
    if (!k?.pano || !set.has(k.pano) || (has.has(k.pano) && (!k.devre || nos.get(k.pano).has(String(k.devre))))) continue;
    const key = has.has(k.pano) ? `${k.pano}/${k.devre}` : k.pano; lost.set(key, (lost.get(key) || 0) + 1);
  }
  if (lost.size) out.push(t('Çizimde artık cetvelde olmayan pano / devreye bağlı nesneler: {list}', { list: [...lost].map(([k, n]) => `${k} (${n})`).join(', ') }));
  return out;
}

const LINK = ['parent', 'supply', 'sys'], link = (p) => JSON.stringify(LINK.map((k) => p[k]));
/**
 * Seçilen panoları tek geri alma adımıyla alır. Geri al / yinele yalnız bu panolara (ve silinen panonun yeniden bağlanan tali panolarına) dokunur;
 * aradaki düzenleme, adım yinelenince geri gelir. project: güncel proje (işlev). @returns {{notes: string[], vetoed: boolean}} vetoed: işlem reddedildi (salt okunur çizim), değişiklik geri çevrildi
 */
export function commitTakenPanels({ project, doc, active = doc, other, otherNet, names, save = () => {}, label = null, journal = { cmd: 'COMPARE' } }) {
  const known = sides(project(), doc.net, other, otherNet, { ticked: new Set(names) }).known, secs = new Set();
  const snap = () => { // yalnız bu panoların kayıtlarını taşıyan bölümler
    const P = project(), S = sides(P, doc.net, other, otherNet, { known });
    for (const e of [...S.have.ext, ...S.want.ext]) if (e.owners.some((n) => names.includes(n))) secs.add(e.path[0]); // bir kez girilen bölüm sonraki anlık görüntülerde de bulunur
    // panolar nesnenin kendisidir (aktarım onları projeden çıkarır): önceki adımların geri alması aynı pano ve devre nesnesini bulur
    const L = P.list.filter((p) => names.includes(p.name));
    return { list: L, at: new Map(L.map((p) => [p.name, P.list.indexOf(p)])), ext: Object.fromEntries(Object.entries(P.ext || {}).filter(([k]) => secs.has(k)).map(([k, v]) => [k, clone(v)])), net: clone(doc.net ?? null) };
  };
  const rest = () => project().list.filter((p) => !names.includes(p.name));
  let saved = snap();
  const clean = !doc.dirty;
  const was = new Map(rest().map((p) => [p, Object.fromEntries(LINK.filter((k) => Object.hasOwn(p, k)).map((k) => [k, p[k]]))]));
  const r = takePanels(project(), doc.net ?? null, other, otherNet, names, { doc });
  doc.net = r.net; doc.dirty = true;
  const kids = rest().filter((p) => link(p) !== link(was.get(p))).map((p) => ({ name: p.name, a: was.get(p), b: Object.fromEntries(LINK.filter((k) => Object.hasOwn(p, k)).map((k) => [k, p[k]])) }));
  save();
  const swap = (from, to) => {
    const now = snap(), P = project();
    doc.net = takePanels(P, doc.net ?? null, saved, saved.net, names, { exact: true, known }).net; doc.dirty = true;
    for (const k of kids) { const p = P.list.find((x) => x.name === k.name); if (p && link(p) === link(k[from])) for (const f of LINK) if (Object.hasOwn(k[to], f)) p[f] = k[to][f]; else delete p[f]; }
    saved = now; save();
  };
  let undone = false;
  panelStep(active, label || t('Pano al: {list}', { list: names.join(', ') }), [], { undo: () => { undone = true; swap('b', 'a'); }, redo: () => swap('a', 'b'), journal }, clean);
  return { notes: r.notes, vetoed: undone };
}
