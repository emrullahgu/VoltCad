// Adlandırılmış nesne grupları (AutoCAD GROUP / UNGROUP) — DOM'suz mantık.
// Belge düzeyinde: doc.groups = Map(ANAHTAR (büyük harf ad) → {name, desc, selectable, unnamed, ids:[varlık kimliği]})
// Üyelik tembel süzülür: silinen nesnenin kimliği listede kalır ama sayılmaz; geri alınınca (aynı kimlik) üyelik geri gelir.
// DXF 2004: OBJECTS bölümündeki ACAD_GROUP sözlüğüne GROUP nesneleri (AcDbGroup: 300 açıklama, 70 adsız, 71 seçilebilir,
// 340 üye tutamaçları) ve üyelere {ACAD_REACTORS} kalıcı reaktörü yazılır.

import { insertAll } from './dxf/pushall.js';
import { t, tn } from './i18n.js';

export const gkey = (name) => String(name ?? '').trim().toUpperCase();

/** Belgenin grup tablosu (yoksa oluşturur) */
export function groupsOf(doc) {
  if (!(doc.groups instanceof Map)) doc.groups = new Map();
  return doc.groups;
}

// Sembol tablosu adlarında kullanılamayan karakterler (AutoCAD adlandırma kuralları)
const BAD_CHARS = /[<>/\\":;?*|,=`]/;
/** Ad denetimi: hata metni ya da null */
export function groupNameError(name) {
  const n = String(name ?? '').trim();
  if (!n) return t('Grup adı boş olamaz');
  if (n.length > 255) return t('Grup adı en çok 255 karakter olabilir');
  if (n.startsWith('*')) return t('"*" ile başlayan adlar adsız gruplara ayrılmıştır');
  if (BAD_CHARS.test(n)) return t('Grup adında < > / \\ " : ; ? * | , = ` karakterleri kullanılamaz');
  return null;
}

/** Sıradaki boş ad: GRUP1, GRUP2… */
export function nextGroupName(doc, prefix = 'GRUP') {
  const G = groupsOf(doc);
  for (let i = 1; ; i++) if (!G.has(gkey(prefix + i))) return prefix + i;
}
/** Adsız grup adı: *A1, *A2… (AutoCAD biçimi) */
export function nextUnnamedName(doc) {
  const G = groupsOf(doc);
  for (let i = 1; ; i++) if (!G.has(gkey('*A' + i))) return '*A' + i;
}

/** Grubun belgede hâlâ bulunan üyeleri */
export const liveIds = (doc, g) => g.ids.filter((id) => doc.items.has(id));

/** Bir nesneyi içeren gruplar */
export function groupsContaining(doc, id) {
  const out = [];
  for (const g of groupsOf(doc).values()) if (g.ids.includes(id)) out.push(g);
  return out;
}

/** Tek adımlık geri alınabilir grup tablosu değişikliği (nesne değişikliği yok, yalnız kanca) */
function commitGroups(doc, label, apply, revert) {
  apply();
  if (typeof doc.commit === 'function') doc.commit(label, [], { undo: revert, redo: apply });
}

/**
 * Grup oluşturur (geri alınabilir). opts: {name?, desc?, selectable?, unnamed?, ids}
 * Hata durumunda Türkçe iletili Error fırlatır.
 */
export function createGroup(doc, { name = '', desc = '', selectable = true, unnamed = false, ids = [] } = {}) {
  const members = [...new Set(ids)].filter((id) => doc.items.has(id));
  if (!members.length) throw new Error(t('Gruba eklenecek nesne yok'));
  const G = groupsOf(doc);
  const nm = unnamed ? nextUnnamedName(doc) : String(name).trim();
  if (!unnamed) {
    const err = groupNameError(nm);
    if (err) throw new Error(err);
    if (G.has(gkey(nm))) throw new Error(t('"{name}" adlı grup zaten var', { name: nm }));
  }
  const g = { name: nm, desc: String(desc || ''), selectable: selectable !== false, unnamed: !!unnamed, ids: members };
  const k = gkey(nm);
  commitGroups(doc, t('Grup: {name}', { name: nm }), () => { G.set(k, g); }, () => { G.delete(k); });
  return g;
}

/** Grupları çözer (UNGROUP, geri alınabilir). Çözülen grup sayısını döner. */
export function removeGroups(doc, names, label = t('Grubu çöz')) {
  const G = groupsOf(doc);
  const gone = [...new Set(names.map(gkey))].filter((k) => G.has(k)).map((k) => [k, G.get(k)]);
  if (!gone.length) return 0;
  const order = [...G.keys()];
  /** Geri alınca grup sırası da döner; bu arada eklenen gruplar (ortak çalışma) sonda kalır */
  const back = () => { const now = new Map([...G, ...gone]); G.clear(); for (const k of new Set([...order, ...now.keys()])) if (now.has(k)) G.set(k, now.get(k)); };
  commitGroups(doc, label, () => { for (const [k] of gone) G.delete(k); }, back);
  return gone.length;
}

/** Seçili nesneleri içeren grupları çözer */
export function ungroupIds(doc, ids) {
  const set = new Set(ids);
  const names = [...groupsOf(doc).values()].filter((g) => g.ids.some((id) => set.has(id))).map((g) => g.name);
  return removeGroups(doc, names, names.length === 1 ? t('Grubu çöz: {name}', { name: names[0] }) : tn('{n} grup çözüldü', '{n} grup çözüldü', names.length));
}

/** Grubu yeniden adlandırır (geri alınabilir) */
export function renameGroup(doc, oldName, newName) {
  const G = groupsOf(doc), ko = gkey(oldName), g = G.get(ko);
  if (!g) throw new Error(t('"{name}" adlı grup yok', { name: oldName }));
  const nm = String(newName).trim();
  const err = groupNameError(nm);
  if (err) throw new Error(err);
  const kn = gkey(nm);
  if (kn !== ko && G.has(kn)) throw new Error(t('"{name}" adlı grup zaten var', { name: nm }));
  const before = { name: g.name, unnamed: g.unnamed };
  const ord0 = [...G.entries()]; // sıra korunur
  commitGroups(doc, t('Grup adı: {name}', { name: nm }),
    () => { G.clear(); for (const [k, x] of ord0) { if (k === ko) { x.name = nm; x.unnamed = false; G.set(kn, x); } else G.set(k, x); } },
    () => { G.clear(); for (const [k, x] of ord0) { if (k === ko) { x.name = before.name; x.unnamed = before.unnamed; } G.set(k, x); } });
  return g;
}

/** Grubun seçilebilirlik bayrağı (geri alınabilir) */
export function setGroupSelectable(doc, name, on) {
  const g = groupsOf(doc).get(gkey(name));
  if (!g || g.selectable === !!on) return false;
  const prev = g.selectable;
  commitGroups(doc, on ? t('Grup seçilebilir: {name} açık', { name: g.name }) : t('Grup seçilebilir: {name} kapalı', { name: g.name }), () => { g.selectable = !!on; }, () => { g.selectable = prev; });
  return true;
}

/**
 * Grup seçimi (PICKSTYLE=1 benzeri): tıklanan nesnenin ait olduğu seçilebilir grupların görünür ve kilitsiz
 * tüm üyeleri. Nesne seçilebilir bir gruba ait değilse yalnız kendisi.
 */
export function expandPick(doc, id) { return expandPicks(doc, [id]); }

/**
 * Toplu grup seçimi (pencere seçimi): tek geçişte — üyelik araması Set ile, O(seçim + grup üyeleri).
 * Önceki biçim (her kimlik için tüm grupları taramak) büyük çizimde pencere seçimini saniyelerce kilitliyordu.
 */
export function expandPicks(doc, ids) {
  const out = new Set(ids);
  const G = groupsOf(doc);
  if (!G.size || !out.size) return [...out];
  const picked = new Set(ids);
  for (const g of G.values()) {
    if (!g.selectable || !g.ids.some((m) => picked.has(m))) continue;
    for (const m of g.ids) {
      const it = doc.items.get(m);
      if (!it) continue;
      if (doc.isVisible && !doc.isVisible(it)) continue;
      if (doc.isLocked && doc.isLocked(it)) continue;
      out.add(m);
    }
  }
  return [...out];
}

/** .vcad için düz liste (yalnız var olan üyeler) */
export function serializeGroups(doc) {
  return [...groupsOf(doc).values()].map((g) => ({ name: g.name, desc: g.desc || '', selectable: g.selectable !== false, unnamed: !!g.unnamed, ids: liveIds(doc, g) }));
}

/** .vcad'den: eski kimlikler idMap (eski → yeni) ile eşlenir */
export function restoreGroups(doc, list, idMap) {
  const G = new Map();
  for (const g of list || []) {
    if (!g?.name) continue;
    const ids = (g.ids || []).map((id) => idMap.get(id)).filter((id) => id != null);
    G.set(gkey(g.name), { name: g.name, desc: g.desc || '', selectable: g.selectable !== false, unnamed: !!g.unnamed, ids });
  }
  doc.groups = G;
  return G;
}

// ---------------- DWG/DXF okuma (libredwg) ----------------

/** libredwg nesnelerinden (objects.GROUP + ACAD_GROUP sözlüğü) grup listesi — çalışan iş parçacığında kullanılır */
export function groupsFromLibredwg(objects) {
  try {
    const list = objects?.GROUP || [];
    if (!list.length) return [];
    const names = new Map();
    for (const d of objects.DICTIONARY || []) for (const [k, v] of Object.entries(d.entries || {})) names.set(String(v).toUpperCase(), k);
    return list.map((g) => ({
      name: names.get(String(g.handle).toUpperCase()) || null,
      desc: String(g.description || ''), selectable: g.selectable !== false, unnamed: !!g.unnamed,
      handles: (g.objectHandles || []).map((h) => String(h).toUpperCase()),
    })).filter((g) => g.name);
  } catch { return []; } // grup okunamazsa çizim yine açılır
}

/** Yükleme kancası: tutamaçları belge kimliklerine eşler (model alanında olmayan üyeler atlanır) */
export function applyLoadedGroups(doc, list) {
  const G = new Map();
  if (list?.length) {
    const byH = new Map();
    for (const [id, it] of doc.items) if (it.e?.handle != null) byH.set(String(it.e.handle).toUpperCase(), id);
    for (const g of list) {
      const ids = g.handles.map((h) => byH.get(h)).filter((id) => id != null);
      if (ids.length) G.set(gkey(g.name), { name: g.name, desc: g.desc, selectable: g.selectable, unnamed: g.unnamed, ids });
    }
  }
  doc.groups = G;
  return G;
}

// ---------------- DXF 2004 yazımı ----------------
// Gözlemci (registerDxfWriter, her zaman false döner) her model alanı varlığının çıktıdaki başlangıç konumunu kaydeder;
// sonraki varlığa geçildiğinde önceki üye varlığın yazılan tutamaç(lar)ı toplanır ve {ACAD_REACTORS} eklenir.
// Sonlandırıcı (registerDxfFinalizer) GROUP nesnelerini ve ACAD_GROUP sözlük girdilerini yazar.

let S = null; // yazım oturumu (writeDxf2004 çağrısı başına bir eklenti arayüzü w)

function session(w) {
  if (S && S.w === w) return S;
  const doc = w.doc;
  const groups = doc?.groups instanceof Map ? [...doc.groups.values()].filter((g) => g.ids.some((id) => doc.items.has(id))) : [];
  if (!groups.length) { S = { w, off: true }; return S; }
  const byEnt = new Map(), byIns = new Map();
  for (const [id, it] of doc.items) {
    byEnt.set(it.e, id);
    if (it.e.type === 'INSERT' && it.e.insertionPoint) byIns.set(it.e.insertionPoint, id); // dinamik blok sığ kopyası
  }
  const gs = groups.map((g) => ({ g, h: w.H(), handles: [] }));
  const member = new Map();
  for (const st of gs) for (const id of st.g.ids) {
    if (!doc.items.has(id)) continue;
    if (!member.has(id)) member.set(id, []);
    if (!member.get(id).includes(st)) member.get(id).push(st);
  }
  S = { w, gs, member, byEnt, byIns, pending: null };
  return S;
}

/** Kaydedilen bölgedeki (start..end) üst düzey varlıkların tutamaçlarını topla, reaktör ekle */
function flush(s, p, end) {
  const a = p.arr, sts = s.member.get(p.id) || [];
  const hits = []; // [tutamaç, tutamaç çiftinin indeksi]
  for (let k = p.start; k < end; k++) {
    if (a[k][0] !== 0) continue;
    let h = null, hi = -1, own = null, inR = false;
    for (let j = k + 1; j < end && a[j][0] !== 0; j++) {
      const c = a[j][0], v = String(a[j][1]);
      if (c === 102) { inR = v.startsWith('{'); continue; }
      if (c === 5 && h == null) { h = v; hi = j; } else if (c === 330 && !inR && own == null) own = v;
    }
    if (h && own === p.owner) hits.push([h, hi]);
  }
  for (const st of sts) for (const [h] of hits) st.handles.push(h);
  const reac = sts.map((st) => [330, st.h]);
  for (let n = hits.length - 1; n >= 0; n--) {
    const hi = hits[n][1];
    if (a[hi + 1]?.[0] === 102 && a[hi + 1][1] === '{ACAD_REACTORS') a.splice(hi + 2, 0, ...reac);
    else a.splice(hi + 1, 0, [102, '{ACAD_REACTORS'], ...reac, [102, '}']);
  }
}

/** registerDxfWriter gözlemcisi: yazmaz, yalnız konum kaydeder (false) */
export function groupDxfObserver(e, owner, w) {
  if (w.inBlockDef || w.inPaper) return false;
  const s = session(w);
  if (s.off) return false;
  let id = s.byEnt.get(e);
  if (id == null && e?.type === 'INSERT' && e.insertionPoint) id = s.byIns.get(e.insertionPoint);
  if (id == null) return false; // iç parça (patlatılmış ölçü vb.) — üst varlığın bölgesine dahil
  const arr = w.out.a;
  if (s.pending) { flush(s, s.pending, s.pending.arr === arr ? arr.length : s.pending.arr.length); s.pending = null; }
  if (s.member.has(id)) s.pending = { id, arr, start: arr.length, owner: String(owner) };
  return false;
}

groupDxfObserver.observer = true; // kayıt üretmez: yalnız başlığı yazılan varlıkta da çağrılır (dxf/keepstub.js)

/** registerDxfFinalizer: GROUP nesneleri + ACAD_GROUP sözlük girdileri */
export function groupDxfFinalizer(w) {
  const s = S && S.w === w ? S : null;
  S = null;
  if (!s || s.off) return;
  if (s.pending) { flush(s, s.pending, s.pending.arr.length); s.pending = null; }
  const written = s.gs.filter((st) => st.handles.length);
  if (!written.length) return;
  const { P, find, enc } = w;
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return;
  const gi = find((p) => p[0] === 3 && p[1] === 'ACAD_GROUP', os);
  const dh = gi >= 0 && P[gi + 1]?.[0] === 350 ? P[gi + 1][1] : null;
  const di = dh ? find((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1]?.[0] === 5 && P[i + 1][1] === dh, os) : -1;
  if (di < 0) { console.warn('DXF şablonunda ACAD_GROUP sözlüğü yok — gruplar yazılmadı'); return; }
  let de = di + 1; while (de < P.length && P[de][0] !== 0) de++;
  insertAll(P, de, written.flatMap((st) => [[3, enc(st.g.name)], [350, st.h]]));
  const objs = written.flatMap((st) => [
    [0, 'GROUP'], [5, st.h], [102, '{ACAD_REACTORS'], [330, dh], [102, '}'], [330, dh], [100, 'AcDbGroup'],
    [300, enc(st.g.desc || '')], [70, st.g.unnamed ? '1' : '0'], [71, st.g.selectable === false ? '0' : '1'],
    ...[...new Set(st.handles)].map((h) => [340, h]),
  ]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  insertAll(P, oe, objs);
}
