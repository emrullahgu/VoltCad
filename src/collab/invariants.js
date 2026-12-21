// Ortak çalışma değişmezleri (collab-invariants, Dalga 4C) — saf mantık, DOM yok.
//
// CRDT yalnız yakınsamayı garanti eder, anlamsal doğruluğu değil (plan §7 "Kusursuz gerçek zamanlı ortak çalışma"). İki eş
// aynı anda düzenleyince birleşmiş durum her eşte AYNIDIR ama kısıtları, ilişkili nesneleri ya da hesap verisini bozabilir:
//   - A bir çizginin ucunu sürükler (geometri alanı 'g'), B aynı çizginin uzunluk kısıtının değerini değiştirir ('v' alanı):
//     birleşimde geometri birinin, değer ötekinin olur, kısıt sağlanmaz;
//   - A bir çizgiyi siler, B aynı anda o çizgiye kısıt ekler: CRDT'de başvurusu kopuk bir kısıt kaydı kalır;
//   - A taramanın sınırını taşır, B taramayı düzenler: ilişkili tarama / ölçü eski geometriye göre kalır;
//   - iki kişi aynı panoya aynı numarayla devre ekler: hesap verisi çelişir (yalnız uyarı).
// Bu modül birleşmiş durumu DENETLER ve bulguları iki sınıfa ayırır:
//   repair  onarılabilir (src/collab/repair.js'in tek onarım kiracısı onarır; diğer eşler onarımı veri olarak alır)
//   warn    yalnız uyarı (anlamsal birleşim kararı kullanıcınındır: elektrik hesapları, geçersiz kısıt)
// "Yazar çözer": çözücü (PlaneGCS ya da yedek) yalnız adımı yazan eşte çalışır; uzak commit kısıt çözmez (document.js
// commit opts.remote). Bu modül de çözücüyü ÇALIŞTIRMAZ: yalnız artıkları ölçer (maxResidual, saf aritmetik).
//
// Bulgu biçimi: {kind, severity, key, uids, msg, fix?}
//   key  eşler arasında aynı olan kararlı anahtar (yerel oturum kimliği değil UID ve CRDT kayıt anahtarı)
//   msg  arayüz dilinde açıklama (t())
//   fix  onarım verisi (repair.js okur)
// İmza (sig): onarılabilir bulguların ve ilgili durumun kanonik özeti; aynı birleşik durumda bütün eşlerde aynıdır. Onarım
// günlüğünde (CRDT 'repair' kökü) imza anahtar olarak tutulur: aynı bulgu ikinci kez onarılmaz.
import { validConstraint, components, maxResidual, consIds, workCopy, CONSTRAINT_LABEL } from '../constraints.js';
import { recomputeDim, uidIndex, assocUids as dimAssocUids, isAssociated } from '../dimassoc.js';
import { regenHatch, dropAssoc, assocUids as hatchAssocUids } from '../hatchassoc.js';
import { canonicalJson, sha256Hex } from '../plugin-host.js';
import { t, tn } from '../i18n.js';

/** Bulgu türleri */
export const INVARIANT_KINDS = Object.freeze({
  CONSTRAINT_RESIDUAL: 'constraint-residual', // kısıt bileşeni sağlanmıyor (onarım: kiracı çözer)
  CONSTRAINT_ORPHAN: 'constraint-orphan', // CRDT'de başvurduğu nesne olmayan kısıt kaydı (onarım: kayıt silinir)
  GROUP_ORPHAN: 'group-orphan', // CRDT'de grup üye listesinde olmayan nesne (onarım: üye listesi süzülür)
  DIM_ASSOC: 'dim-assoc', // ilişkili ölçü başvurduğu geometriyle tutarsız (onarım: yeniden hesap / kopuk işareti)
  HATCH_ASSOC: 'hatch-assoc', // ilişkili tarama sınırıyla tutarsız (onarım: yeniden kurulur ya da ilişki kalkar)
  CONSTRAINT_INVALID: 'constraint-invalid', // kısıt nesne türüne artık uymuyor (yalnız uyarı; tek kullanıcıda da yok sayılır)
  PANEL_DUPLICATE: 'panel-duplicate', // aynı adlı iki pano (yalnız uyarı)
  CIRCUIT_DUPLICATE: 'circuit-duplicate', // panoda aynı numaralı iki devre (yalnız uyarı)
});
const K = INVARIANT_KINDS;

/** Kısıt artık sınırı: constraints.js solve() başarı ölçütüyle aynı (≤ 1e-6, çizim birimi ya da radyan) */
export const RESIDUAL_TOL = 1e-6;

// ------------------------------------------------------------------ eklenti denetçileri

const custom = [];
/**
 * Ek değişmez denetçisi kaydı (eklentiler, hesap modülleri).
 * @param {{key: string, severity?: 'repair'|'warn', check: (ctx) => Array<{key, uids?, msg, fix?}>,
 *          repair?: (ctx, finding) => Array<{id, before, after}>}} def
 *   check   ctx = {doc, project, scope, byUid()} → bulgular (kind otomatik def.key olur)
 *   repair  yalnız severity 'repair' için: onarım değişiklikleri (yalnız kiracıda çağrılır)
 * @returns {() => void} kaydı kaldıran işlev
 */
export function registerInvariant(def) {
  if (!def || typeof def.key !== 'string' || !def.key || typeof def.check !== 'function') throw new TypeError(t('Değişmez: key ve check gerekli'));
  if (custom.some((d) => d.key === def.key)) throw new Error(t('Değişmez zaten kayıtlı: {key}', { key: def.key }));
  const d = Object.freeze({ severity: 'warn', ...def });
  custom.push(d);
  return () => { const i = custom.indexOf(d); if (i >= 0) custom.splice(i, 1); };
}
/** Kayıtlı ek denetçiler (salt okunur kopya) */
export const registeredInvariants = () => custom.slice();

// ------------------------------------------------------------------ yardımcılar

const uidOfId = (doc, id) => doc.items.get(id)?.e?.uid ?? null;
const refIdent = (doc, r) => (r ? { uid: uidOfId(doc, r.id), ...(r.k != null ? { k: r.k } : {}), ...(r.s != null ? { s: r.s } : {}) } : undefined);
/** Kısıtın eşler arasında aynı olan kimliği (yerel kimlik yerine UID) */
export function constraintIdent(doc, c) {
  return canonicalJson({ type: c.type, ...(c.uid ? { uid: c.uid } : {}), a: refIdent(doc, c.a), b: refIdent(doc, c.b), m: refIdent(doc, c.m) });
}
const sortedUnique = (xs) => [...new Set(xs.filter((x) => x != null))].sort();
const digest = (v) => sha256Hex(canonicalJson(v)).slice(0, 32);
const label = (type) => CONSTRAINT_LABEL[type] || type;

/** Proje verisinden pano listesi: {list:[…]} | […] | {panels:{list}} */
function panelList(project) {
  const p = project?.panels ?? project;
  if (Array.isArray(p)) return p;
  if (Array.isArray(p?.list)) return p.list;
  return [];
}

// ------------------------------------------------------------------ yerleşik denetçiler

/** Kısıt bileşenlerinin artıkları; geçersiz kısıt yalnız uyarı */
function checkConstraints(doc, out, tol) {
  const cons = doc.constraints || [];
  if (!cons.length) return;
  const ents = workCopy(doc, cons);
  const valid = [];
  for (const c of cons) {
    if (validConstraint(ents, c)) { valid.push(c); continue; }
    // Başvurusu yerelde olmayan kısıt yerel belgede tutulmaz (binding süzer); kalan geçersizlik tür uyumsuzluğudur
    if (consIds(c).every((id) => doc.items.has(id))) {
      out.push({ kind: K.CONSTRAINT_INVALID, severity: 'warn', key: constraintIdent(doc, c), uids: sortedUnique(consIds(c).map((id) => uidOfId(doc, id))),
        msg: t('{type} kısıtı nesne türüne artık uymuyor (eşzamanlı düzenleme); çözücü bu kısıtı yok sayar', { type: label(c.type) }) });
    }
  }
  for (const comp of components(valid)) {
    const r = maxResidual(ents, comp.cons);
    if (r <= tol) continue;
    const keys = comp.cons.map((c) => constraintIdent(doc, c)).sort();
    const uids = sortedUnique([...comp.ids].map((id) => uidOfId(doc, id)));
    // durum özeti: bileşenin geometrisi + kısıt değerleri (aynı birleşik durumda bütün eşlerde aynı)
    const state = digest({ ents: uids.map((u) => { const id = [...comp.ids].find((x) => uidOfId(doc, x) === u); return ents.get(id); }),
      vals: comp.cons.map((c) => [constraintIdent(doc, c), c.value ?? null, c.expr ?? null]).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)) });
    out.push({ kind: K.CONSTRAINT_RESIDUAL, severity: 'repair', key: digest(keys), state, uids, residual: r,
      msg: tn('{n} kısıt eşzamanlı düzenlemeden sonra sağlanmıyor (artık {r})', comp.cons.length, { r: r.toPrecision(3) }),
      fix: { ids: [...comp.ids] } });
  }
}

/** CRDT düzeyi: başvurusu kopuk kısıt kayıtları ve grup üyeleri (yerel belge bunları zaten süzer, CRDT'de kalır) */
function checkCrdtRefs(A, crdtDoc, out) {
  if (!A || !crdtDoc) return;
  const C = A.root(crdtDoc, 'constraints'), G = A.root(crdtDoc, 'groups');
  if (!A.size(C) && !A.size(G)) return;
  const E = A.root(crdtDoc, 'entities');
  const live = (u) => typeof u === 'string' && A.has(E, u);
  for (const key of [...A.keys(C)].sort()) {
    const r = A.record(C, key);
    const c = r ? A.getField(r, 'c') : null;
    if (!c || typeof c !== 'object') continue;
    const refs = ['a', 'b', 'm'].map((f) => c[f]).filter(Boolean);
    const missing = refs.filter((x) => !live(x.uid)).map((x) => x.uid);
    if (!missing.length) continue;
    out.push({ kind: K.CONSTRAINT_ORPHAN, severity: 'repair', key, uids: sortedUnique(missing),
      msg: t('{type} kısıtının başvurduğu nesne başka bir eşte silindi; kısıt kaldırılacak', { type: label(c.type) }),
      fix: { coll: 'constraints', key, action: 'remove' } });
  }
  for (const key of [...A.keys(G)].sort()) {
    const r = A.record(G, key);
    const m = r ? A.getField(r, 'm') : null;
    if (!Array.isArray(m)) continue;
    const keep = m.filter(live);
    if (keep.length === m.length) continue;
    out.push({ kind: K.GROUP_ORPHAN, severity: 'repair', key, uids: sortedUnique(m.filter((u) => !live(u))),
      msg: t('Grup üyesi başka bir eşte silindi; üye listesi düzeltilecek'),
      fix: { coll: 'groups', key, action: 'members', m: keep } });
  }
}

/** İlişkili ölçü ve tarama: kapsamdaki (ya da kapsamdaki nesneye bağlı) olanlar */
function checkAssoc(doc, out, scope) {
  let byUid = null;
  const idx = () => (byUid ||= uidIndex(doc));
  const inScope = (e, refs) => !scope || scope.has(e.uid) || refs.some((u) => scope.has(u));
  for (const id of doc.order) {
    const it = doc.items.get(id), e = it?.e;
    if (!e) continue;
    if (e.type === 'DIMENSION' && e._dassoc && isAssociated(e)) {
      if (!inScope(e, dimAssocUids(e._dassoc))) continue;
      const r = recomputeDim(e, idx());
      if (!r?.changed) continue;
      out.push({ kind: K.DIM_ASSOC, severity: 'repair', key: e.uid || String(id), state: digest([e, r.after]), uids: sortedUnique([e.uid, ...dimAssocUids(e._dassoc)]),
        msg: r.broken ? t('İlişkili ölçünün bağlı olduğu nesne başka bir eşte silindi; ölçü kopuk işaretlenecek') : t('İlişkili ölçü bağlı geometriyle tutarsız; yeniden hesaplanacak'),
        fix: { id, after: r.after } });
    } else if (e.type === 'HATCH' && e._hassoc) {
      if (!inScope(e, hatchAssocUids(e._hassoc))) continue;
      let r;
      try { r = regenHatch(doc, it, { byUid: idx() }); } catch { r = { lost: true, reason: 'hata' }; }
      if (!r) continue;
      const after = r.lost ? dropAssoc(e) : r.after;
      out.push({ kind: K.HATCH_ASSOC, severity: 'repair', key: e.uid || String(id), state: digest([e, after]), uids: sortedUnique([e.uid, ...hatchAssocUids(e._hassoc)]),
        msg: r.lost ? t('İlişkili taramanın sınırı başka bir eşte bozuldu; ilişki kaldırılacak') : t('İlişkili tarama sınırıyla tutarsız; yeniden kurulacak'),
        fix: { id, after } });
    }
  }
}

/** Hesap tutarlılığı (yalnız uyarı): aynı adlı pano, aynı numaralı devre */
function checkCalc(project, out) {
  const list = panelList(project);
  if (!list.length) return;
  const names = new Map();
  for (const p of list) {
    const n = String(p?.name ?? '').trim();
    if (n) names.set(n, (names.get(n) || 0) + 1);
    const nos = new Map();
    for (const c of Array.isArray(p?.circuits) ? p.circuits : []) { const no = String(c?.no ?? '').trim(); if (no) nos.set(no, (nos.get(no) || 0) + 1); }
    for (const [no, k] of [...nos].sort()) {
      if (k < 2) continue;
      out.push({ kind: K.CIRCUIT_DUPLICATE, severity: 'warn', key: canonicalJson([n, no]), uids: [],
        msg: tn('{panel} panosunda {no} numaralı devre {n} kez var (eşzamanlı ekleme olabilir); hesap çizelgesini denetleyin', k, { panel: n || '?', no }) });
    }
  }
  for (const [n, k] of [...names].sort()) {
    if (k < 2) continue;
    out.push({ kind: K.PANEL_DUPLICATE, severity: 'warn', key: n, uids: [],
      msg: tn('{panel} adlı {n} pano var (eşzamanlı ekleme olabilir); pano adlarını denetleyin', k, { panel: n }) });
  }
}

// ------------------------------------------------------------------ ana denetim

/**
 * Birleşmiş durumun değişmez denetimi. Belgeyi değiştirmez, çözücü çalıştırmaz.
 * @param {import('../document.js').CadDocument} doc  model alanı belgesi
 * @param {object} [opts]
 *   A, crdtDoc  CRDT adaptörü ve belgesi (verilirse CRDT düzeyi kopuk başvurular da denetlenir)
 *   scope       Set(uid) | null — ilişkili ölçü/tarama denetimi yalnız bu UID'lere dokunanlarla sınırlanır (null: hepsi).
 *               Kısıt artığı, CRDT başvuruları ve hesap verisi her zaman bütün olarak denetlenir.
 *   project     proje verisi ({panels}) — hesap tutarlılığı uyarıları
 *   tol         kısıt artık sınırı (varsayılan RESIDUAL_TOL)
 *   assoc       false: ilişkili ölçü/tarama denetimi atlanır
 *   checkers    ek denetçiler (varsayılan registerInvariant kayıtları)
 * @returns {{repairs: object[], warnings: object[], sig: string|null, ksig: string|null}}
 *   sig: bulgular + durum özeti (aynı birleşik durumda bütün eşlerde aynı); ksig: yalnız bulgu kimlikleri (durumsuz)
 */
export function checkInvariants(doc, opts = {}) {
  const out = [];
  const tol = opts.tol ?? RESIDUAL_TOL;
  checkConstraints(doc, out, tol);
  checkCrdtRefs(opts.A, opts.crdtDoc, out);
  if (opts.assoc !== false) checkAssoc(doc, out, opts.scope ?? null);
  checkCalc(opts.project ?? null, out);
  let byUid = null;
  const ctx = { doc, project: opts.project ?? null, scope: opts.scope ?? null, byUid: () => (byUid ||= uidIndex(doc)) };
  for (const d of opts.checkers ?? custom) {
    let found;
    try { found = d.check(ctx); } catch (err) { console.warn('Değişmez denetçisi hatası', d.key, err); continue; }
    for (const f of Array.isArray(found) ? found : []) {
      if (!f || f.key == null) continue;
      out.push({ ...f, kind: d.key, severity: d.severity === 'repair' && typeof d.repair === 'function' ? 'repair' : 'warn', key: String(f.key), uids: sortedUnique(f.uids || []), custom: d });
    }
  }
  const order = (a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const repairs = out.filter((f) => f.severity === 'repair').sort(order);
  const warnings = out.filter((f) => f.severity !== 'repair').sort(order);
  return { repairs, warnings, sig: findingsSig(repairs), ksig: findingsKeySig(repairs) };
}

/** Bulgu listesinin imzası (kind + key + durum özeti); boş liste → null */
export function findingsSig(list) {
  if (!list?.length) return null;
  return 'r' + digest(list.map((f) => [f.kind, f.key, f.state ?? null, f.fix?.m ?? null]));
}

/** Bulgu kimliklerinin (durum özeti olmadan) imzası: aynı kısıt bileşeni / kayıt için durum değişse de aynıdır */
export function findingsKeySig(list) {
  if (!list?.length) return null;
  return 'k' + digest(list.map((f) => [f.kind, f.key]));
}
