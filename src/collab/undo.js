// Çok kullanıcılı seçici geri al / yinele (collab-undo, Dalga 4C) — saf mantık, DOM yok.
//
// Sorun: belgenin geri al adımı ({label, changes:[{id, before, after}], hooks}) nesnenin BÜTÜN önceki hâlini taşır.
// Ortak oturumda A bir nesneyi taşır, B aynı nesnenin rengini değiştirir; A'nın düz geri alması `before`u olduğu gibi
// yazarsa B'nin rengi de geri gider. Plan §6 K-C5: herkes yalnız KENDİ adımlarını geri alır, başkasının işi bozulmaz.
//
// Çözüm (Y.UndoManager bilinçli olarak kullanılmaz; yığınlar belgede kalır, binding.js aynen yazar):
//   - Adımın her nesnesi için (UID ile) adımın değiştirdiği ALAN GRUPLARI bulunur. Gruplar CRDT kaydının gruplarıyla
//     birebir aynıdır (model.js entityGroups): 'g' tür + geometri, 's' görünüm, 'x' metin, 'f:<anahtar>' kayıtlı eklenti
//     alanı. Böylece "son yazan kazanır" birimi ile "geri alınan" birim aynı olur.
//   - Geri almada nesnenin ŞU ANKİ hâli alınır, yalnız adımın değiştirdiği gruplar adımın önceki değerine döndürülür.
//     Başka eşin değiştirdiği gruplar (ör. renk) olduğu gibi kalır.
//   - Çatışma: adımın değiştirdiği bir grubu adımdan sonra başka biri de değiştirmişse (şu anki değer adımın bıraktığı
//     değer değilse), ya da nesne silinmişse, o nesnenin geri alınması ATLANIR ve bildirim çıkar. Nesne bütün olarak
//     atlanır (geometri yarım geri alınmaz). Adımın bütün nesneleri atlanırsa adım tümüyle atlanır: yığından çıkar,
//     yineleme yığınına girmez (kullanıcı aynı çatışmaya takılıp kalmaz).
//   - Hiçbir nesnede fark yoksa (kimse dokunmamışsa) özgün adım olduğu gibi kullanılır: davranış tek kullanıcıyla
//     birebir aynıdır (aynı adım nesnesi, aynı sıra konumları, aynı kancalar).
//   - Silmenin geri alınması nesneyi kendi UID'si ve çizim sırasındaki eski yeriyle geri getirir. UID bu arada başka
//     bir eşte yeniden oluşmuşsa çatışma sayılır (UID belgede tekil kalır).
//   - Yineleme aynı kuralla çalışır (yön ters).
//
// Kurulum: installCollabUndo(doc) belgenin undo()/redo() yöntemlerini YALNIZ O BELGE ÖRNEĞİNDE sarar; çağıranların
// hepsi (editör, U/REDO komutu, UNDO sayı/Back, çoklu commit, TRIM/OFFSET içi geri al) seçici geri almayı kendiliğinden
// kullanır. uninstall() özgün davranışa döner. Oturum dışında kurulmaz: tek kullanıcı davranışı değişmez. Oturum
// arayüzü (collab-session-ui, 4D, src/ext/collab.js) oturum açılınca kurar, kapanınca kaldırır.
//
// Sınırlar (docs/features/collab-undo.md): nesne dışı adım kancaları (kısıt ekle/kaldır, görünüm penceresi …) seçici
// değildir, adım uygulanırsa olduğu gibi çalışır; kısıt tutarlılığı collab-invariants birimindedir. Bir adım yalnız
// çatışan nesnelerden oluşuyorsa kancaları da çalışmaz (adım atlanır).
import { canonicalJson } from '../plugin-host.js';
import { STYLE_KEYS, TEXT_KEYS, fieldSets } from './fields.js';
import { collabFields } from '../ext-api.js';
import { newItemId } from '../document.js';
import { t, tn } from '../i18n.js';

const STYLE = new Set(STYLE_KEYS);
const TEXT = new Set(TEXT_KEYS);
const INSTALLED = Symbol('collabUndo');
const jsonClone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const canon = (v) => canonicalJson(jsonClone(v) ?? null);
const validUidLike = (u) => typeof u === 'string' && u.length > 0;

/** Çatışma nedenleri */
export const CONFLICT = Object.freeze({
  MODIFIED: 'modified', // adımın değiştirdiği grup başka biri tarafından değiştirildi
  DELETED: 'deleted', // nesne başka biri tarafından silindi
  EXISTS: 'exists', // geri getirilecek UID belgede zaten var
});

/**
 * Nesne özelliğinin alan grubu (model.js entityGroups ile aynı kural). entityKeys: kayıtlı eklenti nesne alanları.
 * @returns 'g' | 's' | 'x' | 'f:<anahtar>' | null (uid)
 */
export function groupOfKey(key, entityKeys = new Set()) {
  if (key === 'uid') return null;
  if (key === 'type') return 'g';
  if (STYLE.has(key)) return 's';
  if (TEXT.has(key)) return 'x';
  if (entityKeys.has(key)) return 'f:' + key;
  return 'g';
}

/** Nesne → {grup: {özellik: değer}} (değerler paylaşımlı; çağıran değiştirmez) */
export function splitGroups(e, entityKeys = new Set()) {
  const out = {};
  if (!e) return out;
  for (const [k, v] of Object.entries(e)) {
    if (v === undefined) continue;
    const g = groupOfKey(k, entityKeys);
    if (!g) continue;
    (out[g] ||= {})[k] = v;
  }
  return out;
}

/** İki nesne arasında değişen gruplar (Set) */
export function changedGroups(a, b, entityKeys = new Set()) {
  const ga = splitGroups(a, entityKeys), gb = splitGroups(b, entityKeys);
  const out = new Set();
  for (const g of new Set([...Object.keys(ga), ...Object.keys(gb)])) if (canon(ga[g]) !== canon(gb[g])) out.add(g);
  return out;
}

/** cur nesnesinde yalnız `groups` gruplarını `src`deki değerlerle değiştirir (yeni nesne; uid cur'dan) */
export function withGroups(cur, src, groups, entityKeys = new Set()) {
  const out = {};
  for (const [k, v] of Object.entries(cur)) if (!groups.has(groupOfKey(k, entityKeys))) out[k] = jsonClone(v);
  for (const [k, v] of Object.entries(src || {})) {
    const g = groupOfKey(k, entityKeys);
    if (g && groups.has(g) && v !== undefined) out[k] = jsonClone(v);
  }
  if (cur.uid !== undefined) out.uid = cur.uid;
  return out;
}

/** Adımın düz değişiklik listesi (birleşik adımların alt adımları sırayla) */
function flatChanges(op, out = []) {
  if (!op) return out;
  for (const c of op.changes || []) if (c) out.push(c);
  for (const s of op.ops || []) flatChanges(s, out);
  return out;
}
/** Birleşik adımın yaprak alt adımları (sırayla) */
function leafOps(op, out = []) {
  if (op.ops?.length) for (const s of op.ops) leafOps(s, out);
  else out.push(op);
  return out;
}

/**
 * Adımın nesne başına net etkisi. Her öğe kimliği için ilk `before` (adımdan önceki hâl) ve son `after` (adımdan sonraki
 * hâl) alınır, sonra UID'ye göre birleştirilir (TRIM/PEDIT gibi UID devreden işlemlerde silinen ve eklenen öğe aynı
 * UID'nin önceki ve sonraki hâlidir).
 * @returns [{key, uid, before, after, beforeId, afterId, index}] adımdaki ilk görünüş sırasıyla
 */
export function netEffect(op) {
  const perId = new Map(); // id → {first, last, firstBefore, lastAfter, lastChange}
  const order = [];
  for (const c of flatChanges(op)) {
    let r = perId.get(c.id);
    if (!r) { r = { id: c.id, firstBefore: c.before ?? null }; perId.set(c.id, r); order.push(r); }
    r.lastAfter = c.after ?? null;
    r.lastChange = c;
  }
  const keyOf = (e, id) => (e && validUidLike(e.uid) ? 'u:' + e.uid : 'i:' + id);
  const byKey = new Map();
  const list = [];
  const entry = (key, uid) => {
    let x = byKey.get(key);
    if (!x) { x = { key, uid, before: null, after: null, beforeId: null, afterId: null, index: undefined }; byKey.set(key, x); list.push(x); }
    return x;
  };
  for (const r of order) {
    if (r.firstBefore) {
      const x = entry(keyOf(r.firstBefore, r.id), r.firstBefore.uid ?? null);
      x.before = r.firstBefore; x.beforeId = r.id;
      if (r.lastAfter == null) x.index = r.lastChange.index;
    }
    if (r.lastAfter) {
      const x = entry(keyOf(r.lastAfter, r.id), r.lastAfter.uid ?? null);
      x.after = r.lastAfter; x.afterId = r.id;
    }
  }
  // öncesi ve sonrası aynı olan (adım içinde değişip geri dönen) öğeler etkisizdir
  return list.filter((x) => !(x.before && x.after && x.beforeId === x.afterId && canon(x.before) === canon(x.after)));
}

/** Belgede UID → öğe kimliği (tembel dizin; önce verilen kimlik denenir) */
function locator(doc) {
  let map = null;
  return (uid, hintId) => {
    if (hintId != null && doc.items.get(hintId)?.e?.uid === uid) return hintId;
    if (!map) { map = new Map(); for (const [id, it] of doc.items) if (it?.e?.uid != null) map.set(it.e.uid, id); }
    return map.get(uid) ?? null;
  };
}

/**
 * Seçici adım planı (belgeyi DEĞİŞTİRMEZ).
 * @param doc   CadDocument
 * @param op    geri alınacak (dir 'undo') ya da yinelenecek (dir 'redo') adım
 * @param dir   'undo' | 'redo'
 * @param opts  {fields} registerCollabField tanımları (varsayılan kayıtlı alanlar)
 * @returns {exact, op, applied, conflicts:[{uid, reason}], skipped}
 *   exact    true: hiçbir nesneye adımdan sonra dokunulmamış, özgün adım olduğu gibi kullanılmalı
 *   op       exact değilse uygulanacak sentez adım (document.undo/redo ile aynı biçim), skipped ise null
 *   applied  uygulanacak nesne sayısı
 *   skipped  true: adımın bütün nesneleri çatıştı, adım atlanmalı
 */
export function planStep(doc, op, dir, opts = {}) {
  const fields = typeof opts.fields === 'function' ? opts.fields() : opts.fields ?? collabFields();
  const entityKeys = fieldSets(fields).entity;
  const undo = dir === 'undo';
  const find = locator(doc);
  const net = netEffect(op);
  const conflicts = [];
  const changes = [];
  let exact = true;
  for (const x of net) {
    const from = undo ? x.after : x.before, to = undo ? x.before : x.after;
    const fromId = undo ? x.afterId : x.beforeId, toId = undo ? x.beforeId : x.afterId;
    const uid = x.uid;
    const curId = uid != null ? find(uid, fromId ?? toId) : (doc.items.has(fromId) ? fromId : null);
    const cur = curId != null ? doc.items.get(curId).e : null;
    if (exact) exact = from ? curId === fromId && canon(cur) === canon(from) : cur == null;
    if (!from) {
      // adım bu nesneyi siliyordu (geri alda) / ekliyordu (yinelemede): geri getirilir
      if (cur) { conflicts.push({ uid, reason: CONFLICT.EXISTS }); continue; }
      const id = toId != null && !doc.items.has(toId) ? toId : newItemId();
      const e = jsonClone(to);
      changes.push(undo ? { id, before: e, after: null, index: x.index } : { id, before: null, after: e, index: x.index });
      continue;
    }
    if (!cur) {
      // nesne yok: adım zaten onu kaldıracaktıysa yapılacak iş yok; değiştirecektiyse başkası silmiş
      if (!to) continue;
      conflicts.push({ uid, reason: CONFLICT.DELETED });
      continue;
    }
    if (!to) {
      // adım bu nesneyi ekliyordu (geri alda) / siliyordu (yinelemede): yalnız kimse dokunmamışsa kaldırılır
      if (canon(cur) !== canon(from)) { conflicts.push({ uid, reason: CONFLICT.MODIFIED }); continue; }
      const e = jsonClone(cur);
      changes.push(undo ? { id: curId, before: null, after: e } : { id: curId, before: e, after: null });
      continue;
    }
    const groups = changedGroups(from, to, entityKeys);
    if (!groups.size) continue;
    const gc = splitGroups(cur, entityKeys), gf = splitGroups(from, entityKeys);
    let clash = false;
    for (const g of groups) if (canon(gc[g]) !== canon(gf[g])) { clash = true; break; }
    if (clash) { conflicts.push({ uid, reason: CONFLICT.MODIFIED }); continue; }
    const target = withGroups(cur, to, groups, entityKeys);
    const e = jsonClone(cur);
    changes.push(undo ? { id: curId, before: target, after: e } : { id: curId, before: e, after: target });
  }
  if (exact) return { exact: true, op, applied: net.length, conflicts: [], skipped: false };
  const skipped = conflicts.length > 0 && changes.length === 0;
  if (skipped) return { exact: false, op: null, applied: 0, conflicts, skipped: true };
  // sentez adım: aynı etiket ve üst veri; birleşik adımda yalnız alt adımların nesne dışı kancaları çalışır
  let hooks = op.hooks;
  if (op.ops?.length) {
    const subs = leafOps(op).map((o) => o.hooks).filter(Boolean);
    hooks = { ...op.hooks, undo: () => { for (let i = subs.length - 1; i >= 0; i--) subs[i].undo?.(); }, redo: () => { for (const h of subs) h.redo?.(); } };
  }
  const synth = { ...op, changes, hooks };
  delete synth.ops;
  return { exact: false, op: synth, applied: changes.length, conflicts, skipped: false };
}

/**
 * Seçici geri al / yinele: bir adım. base: özgün {undo, redo} (varsayılan belge sınıfının yöntemleri).
 * @returns etiket (uygulandı), t('Atlandı: …') (atlandı) ya da null (yığın boş)
 */
export function collabStep(doc, dir, opts = {}) {
  const base = opts.base || Object.getPrototypeOf(doc);
  const stack = dir === 'undo' ? doc.undoStack : doc.redoStack;
  const op = stack[stack.length - 1];
  if (!op) return base[dir].call(doc);
  const plan = planStep(doc, op, dir, opts);
  const stats = opts.stats;
  if (plan.exact) { if (stats) stats.exact++; return base[dir].call(doc); }
  if (plan.skipped) {
    stack.pop();
    if (stats) stats.skipped++;
    notify(opts, { kind: 'skipped', dir, label: op.label, conflicts: plan.conflicts });
    return t('Atlandı: {label}', { label: op.label ?? '' });
  }
  stack[stack.length - 1] = plan.op;
  const label = base[dir].call(doc);
  if (stats) { stats.selective++; if (plan.conflicts.length) stats.partial++; }
  if (plan.conflicts.length) notify(opts, { kind: 'partial', dir, label: op.label, conflicts: plan.conflicts });
  return label;
}

function notify(opts, notice) {
  notice.text = noticeText(notice);
  try { opts.onNotice?.(notice); } catch (err) { console.warn('Ortak geri alma bildirimi', err); }
}

/** Bildirimin kullanıcı metni */
export function noticeText(n) {
  const count = n.conflicts?.length ?? 0;
  const label = n.label ?? '';
  if (n.kind === 'skipped') {
    return n.dir === 'redo'
      ? tn('Yineleme atlandı: {label} — {n} nesne başka bir eş tarafından değiştirildi ya da silindi', count, { label })
      : tn('Geri alma atlandı: {label} — {n} nesne başka bir eş tarafından değiştirildi ya da silindi', count, { label });
  }
  return n.dir === 'redo'
    ? tn('Kısmen yinelendi: {label} — başka bir eşin değiştirdiği {n} nesne atlandı', count, { label })
    : tn('Kısmen geri alındı: {label} — başka bir eşin değiştirdiği {n} nesne atlandı', count, { label });
}

/**
 * Belgenin undo()/redo() yöntemlerini seçici sürümle sarar (yalnız bu belge örneğinde).
 * @param opts {fields, onNotice(notice)} notice: {kind 'skipped'|'partial', dir, label, conflicts, text}
 * @returns {stats, uninstall()} — aynı belgeye ikinci kurulum ilk kurulumu döndürür
 */
export function installCollabUndo(doc, opts = {}) {
  if (doc[INSTALLED]) return doc[INSTALLED];
  const hadUndo = Object.hasOwn(doc, 'undo'), hadRedo = Object.hasOwn(doc, 'redo');
  const base = { undo: doc.undo, redo: doc.redo };
  const stats = { exact: 0, selective: 0, partial: 0, skipped: 0 };
  const o = { ...opts, base, stats };
  doc.undo = function collabUndo() { return collabStep(this, 'undo', o); };
  doc.redo = function collabRedo() { return collabStep(this, 'redo', o); };
  const handle = {
    stats,
    uninstall() {
      if (doc[INSTALLED] !== handle) return;
      if (hadUndo) doc.undo = base.undo; else delete doc.undo;
      if (hadRedo) doc.redo = base.redo; else delete doc.redo;
      delete doc[INSTALLED];
    },
  };
  Object.defineProperty(doc, INSTALLED, { value: handle, configurable: true, enumerable: false });
  return handle;
}

/** Belge seçici geri alma kurulu mu */
export const isCollabUndoInstalled = (doc) => !!doc?.[INSTALLED];
