// Ortak çalışma onarımı: tek onarım kiracısı (collab-invariants, Dalga 4C) — saf mantık, DOM yok.
//
// Kural ("yazar çözer", plan §6 ve §7): kısıt çözücü yalnız adımı yazan eşte çalışır. Uzak commit çözmez
// (document.js commit opts.remote). PlaneGCS kayan noktalı bir WASM çözücüsüdür; eşler arasında bit düzeyinde aynı sonucu
// vermesi güvence altında değildir. Her eş birleşik durumu kendisi çözseydi eşler ayrışırdı. Bu yüzden birleşmeden doğan
// bozulmayı (src/collab/invariants.js) TEK bir eş onarır: onarım kiracısı. Onarımın sonucu sıradan bir yerel adım olarak
// CRDT'ye yazılır, diğer eşler onu veri olarak alır. Çözücü yalnız kiracıda çalışır.
//
// Kiracı seçimi: canlı eş listesindeki (opts.peers; oturum arayüzü varlık bilgisinden verir) en küçük kimlik. Sıra (rank)
// 0 olan eş hemen onarır. Diğerleri sıralarıyla orantılı bir süre (rank × graceMs) bekler. Bulgu o sürede onarılmadıysa
// (kiracı ayrıldı ya da yanıt vermiyor) sıradaki eş üstlenir.
//
// Tam olarak bir onarım: onarım, imzasıyla (invariants.js findingsSig) birlikte CRDT 'repair' köküne TEK işlemde yazılır:
// kopuk kayıt temizliği, onarım günlüğü kaydı ve belge commit'i aynı Yjs işlemindedir (tek güncelleme). Bir eş günlükte
// imzayı görürse aynı bulguyu yeniden onarmaz (çözücü sağlayamadıysa da döngüye girilmez).
// Eş listeleri tutarsızsa (iki eş kendini kiracı sanıyorsa) iki onarım oluşabilir. Sonuç yine yakınsar (CRDT), yalnız
// sayaç ikidir. Bu durum belgelendi (docs/features/collab-invariants.md).
//
// Onarım commit'i geri al yığınına GİRMEZ (kullanıcının adımı değildir; plan §6 K-C5 "yalnız kendi adımlarım"). Yinele
// yığını korunur. İşlem günlüğü adımı "Ortak çalışma onarımı" etiketiyle yazar.
import { crdt as defaultAdapter } from './crdt-adapter.js';
import { checkInvariants, INVARIANT_KINDS as K, RESIDUAL_TOL } from './invariants.js';
import { workCopy, maxResidual, consIds } from '../constraints.js';
import { registerCommitHook } from '../ext-api.js';
import { t } from '../i18n.js';

/** Onarım günlüğü kök koleksiyon adı (model.js COLLECTIONS dışında: dosyaya ve vcad dönüşümüne girmez) */
export const REPAIR_ROOT = 'repair';
/** Günlükte tutulan en çok kayıt (eskiler budanır) */
export const REPAIR_LOG_MAX = 256;
const ORIGIN = Object.freeze({ collabRepair: true });

/**
 * CRDT'de kayıtlı bütün istemci kimlikleri (Yjs). Varlık bilgisi verilmediğinde yedek eş listesi: ayrılmış eşler de içindedir;
 * ayrılmış kiracının yerine sıradaki eş graceMs sonra geçer.
 */
export function knownClients(crdtDoc) {
  const m = crdtDoc?.store?.clients;
  return m && typeof m.keys === 'function' ? [...m.keys()] : [];
}

/** Kimlikleri belirlenimci sıralar (sayısal kimlikler sayı olarak, diğerleri dizgi olarak) */
export function sortPeers(ids) {
  const u = [...new Set(ids.filter((x) => x != null).map(String))];
  const num = (s) => /^\d+$/.test(s);
  return u.sort((a, b) => (num(a) && num(b) ? (a.length - b.length || (a < b ? -1 : a > b ? 1 : 0)) : a < b ? -1 : a > b ? 1 : 0));
}

/** Eşin kiracı sırası (0 = kiracı) */
export function tenantRank(selfId, peers) {
  const s = String(selfId);
  return sortPeers([...peers, s]).indexOf(s);
}

/**
 * Onarım planı (yalnız kiracıda çağrılır): belge değişiklikleri ve CRDT kayıt işlemleri.
 * @param {import('../document.js').CadDocument} doc
 * @param {object[]} repairs  checkInvariants().repairs
 * @param {{solve?: (doc, ids:Set) => Array}} [o]  solve: kısıt çözümü (varsayılan doc.solveConstraints; değiştirilmez)
 * @returns {{changes: Array<{id, before, after}>, crdt: Array<{coll, key, action, m?}>, kinds: string[], unsolved: string[]}}
 *   unsolved: çözücünün sağlayamadığı kısıt bileşenlerinin anahtarları (değişiklikleri plana alınmaz)
 */
export function planRepair(doc, repairs, o = {}) {
  const solve = o.solve || ((d) => d.solveConstraints(new Set()));
  const byId = new Map(); // id → değişiklik (aynı nesneye ikinci onarım son hâli yazar)
  const crdtOps = [];
  const kinds = new Set();
  const put = (id, after) => {
    const it = doc.items.get(id);
    if (!it || after == null) return;
    const prev = byId.get(id);
    byId.set(id, { id, before: prev ? prev.before : structuredClone(it.e), after: structuredClone(after) });
  };
  let solveNeeded = false;
  for (const f of repairs) {
    kinds.add(f.kind);
    switch (f.kind) {
      case K.CONSTRAINT_RESIDUAL: solveNeeded = true; break;
      case K.CONSTRAINT_ORPHAN: case K.GROUP_ORPHAN: crdtOps.push(f.fix); break;
      case K.DIM_ASSOC: case K.HATCH_ASSOC: put(f.fix.id, f.fix.after); break;
      default:
        if (f.custom?.repair) {
          try { for (const c of f.custom.repair({ doc }, f) || []) if (c && doc.items.has(c.id)) put(c.id, c.after); } catch (err) { console.warn('Değişmez onarımı hatası', f.kind, err); }
        }
    }
  }
  const unsolved = [];
  if (solveNeeded) {
    // Çözüm belgeye uygulanmamış geometri üzerinde yapılır (doc.solveConstraints uygulamaz); ilişkili ölçü/tarama onarımı
    // aynı nesneye dokunmaz (ölçü ve tarama kısıt nesnesi değildir).
    const solved = (solve(doc) || []).filter((c) => c?.after && doc.items.has(c.id));
    // Kısmi çözüm commit edilmez: çözücü bileşeni sağlayamadıysa (ör. iki eşin eklediği kısıtlar çelişiyor) geometriye
    // dokunulmaz, bulgu "çözülemedi" olarak kalır (kullanıcı düzeltir). Yazarın bilerek bıraktığı aşırı kısıtlı durum da bozulmaz.
    const ents = workCopy(doc);
    for (const c of solved) if (ents.has(c.id)) ents.set(c.id, structuredClone(c.after));
    const drop = new Set();
    for (const f of repairs) {
      if (f.kind !== K.CONSTRAINT_RESIDUAL) continue;
      const ids = new Set(f.fix?.ids || []);
      const cs = (doc.constraints || []).filter((c) => consIds(c).some((id) => ids.has(id)));
      if (maxResidual(ents, cs) > (o.tol ?? RESIDUAL_TOL)) { unsolved.push(f.key); for (const id of ids) drop.add(id); }
    }
    for (const c of solved) if (!drop.has(c.id)) put(c.id, c.after);
  }
  const changes = [...byId.values()].filter((c) => JSON.stringify(c.before) !== JSON.stringify(c.after));
  return { changes, crdt: crdtOps, kinds: [...kinds].sort(), unsolved };
}

/**
 * Tek onarım kiracısı. Uzak adımlardan sonra değişmezleri denetler; kiracıysa onarır, değilse bekler.
 * @param {object} o
 *   doc        model alanı belgesi (CadDocument)
 *   crdtDoc    createCrdtDoc() belgesi
 *   binding    bindDocument() sonucu (köken ve isApplying için; verilmezse CRDT yazımları kendi kökeniyle yapılır)
 *   A          CRDT adaptörü (varsayılan crdt-adapter.js)
 *   selfId     bu eşin kimliği (varsayılan CRDT istemci kimliği)
 *   peers      () → canlı eş kimlikleri (varlık bilgisi). Varsayılan: knownClients(crdtDoc)
 *   project    () → proje verisi ({panels}) — hesap tutarlılığı uyarıları
 *   schedule   (fn, ms) → tutamaç; cancel(tutamaç). Varsayılan setTimeout/clearTimeout (testler sahte saat verir)
 *   delayMs    uzak adımdan sonra denetim gecikmesi (art arda gelen güncellemeler tek denetimde; varsayılan 150)
 *   graceMs    kiracı olmayan eşin sıra başına bekleme süresi (varsayılan 2500)
 *   solve      (doc) → değişiklikler; kısıt çözümü (varsayılan doc.solveConstraints(new Set()))
 *   onRepair   ({sig, kinds, changes, crdt}) → onarım yapıldı (yalnız kiracıda)
 *   onWarn     (bulgular) → yeni uyarılar (aynı uyarı bir kez bildirilir)
 *   label      onarım commit etiketi (varsayılan t('Ortak çalışma onarımı'))
 * @returns {{stats, status(), check(opts?), repairNow(), destroy()}}
 */
export function createRepairTenant(o) {
  const { doc, crdtDoc } = o;
  if (!doc || !crdtDoc) throw new TypeError(t('Onarım kiracısı: belge ve CRDT gerekli'));
  const A = o.A || defaultAdapter;
  const binding = o.binding || null;
  const selfId = o.selfId ?? A.clientId(crdtDoc);
  const peers = o.peers || (() => knownClients(crdtDoc));
  const schedule = o.schedule || ((fn, ms) => setTimeout(fn, ms));
  const cancel = o.cancel || ((h) => clearTimeout(h));
  const delayMs = o.delayMs ?? 150;
  const graceMs = o.graceMs ?? 2500;
  const origin = binding?.origin || ORIGIN;
  const stats = { remoteSteps: 0, checks: 0, repairs: 0, solverCalls: 0, skippedLogged: 0, waits: 0, warnings: 0 };
  const solve = (d) => { stats.solverCalls++; return (o.solve || ((x) => x.solveConstraints(new Set())))(d); };
  let destroyed = false;
  let timer = null, fallback = null;
  let dirty = new Set(), full = false;
  let last = { repairs: [], warnings: [], sig: null };
  const warned = new Set();
  const log = () => A.root(crdtDoc, REPAIR_ROOT);
  const logged = (sig) => !!sig && A.has(log(), sig);
  const records = () => { const L = log(); return A.keys(L).map((k) => [k, A.record(L, k)]).filter(([, r]) => r); };
  // Aynı bulgu kümesi için önceki onarım bozulmayı gideremediyse (ör. çelişkili kısıtlar) yeniden denenmez: her deneme
  // geometriyi değiştirip yeni imza üreterek döngüye girebilirdi. Kullanıcı düzeltince (yerel adım, yazar çözer) bulgu kalkar.
  const unsolved = (ksig) => !!ksig && records().some(([, r]) => A.getField(r, 'ksig') === ksig && A.getField(r, 'ok') === false);
  function clearUnsolved() {
    const stale = records().filter(([, r]) => A.getField(r, 'ok') === false).map(([k]) => k);
    if (stale.length) A.transact(crdtDoc, () => { for (const k of stale) A.remove(log(), k); }, origin);
  }

  const arm = (ms = delayMs) => {
    if (destroyed) return;
    if (timer != null) cancel(timer);
    timer = schedule(() => { timer = null; check(); }, ms);
  };
  const disarmFallback = () => { if (fallback != null) { cancel(fallback); fallback = null; } };

  // uzak adım: dokunulan UID'ler kapsama eklenir (ilişkili ölçü/tarama denetimi)
  const unhook = registerCommitHook(({ doc: d, kind, op }) => {
    if (destroyed || d !== doc || kind !== 'remote') return;
    stats.remoteSteps++;
    for (const c of op?.changes || []) { for (const s of [c?.before, c?.after]) if (s?.uid) dirty.add(s.uid); }
    if (!op?.changes?.length) full = true; // nesne dışı uzak adım (kısıt, grup …)
    arm();
  });
  // kısıt / grup kaydı ya da onarım günlüğü başka eşten değişti (nesne commit'i olmadan da)
  const offObserve = A.observe(crdtDoc, ['constraints', 'groups', REPAIR_ROOT], (changes, org) => {
    if (destroyed || org === origin) return;
    if (changes.some((c) => c.coll !== REPAIR_ROOT)) full = true;
    arm();
  });

  /**
   * Denetler; kiracıysa onarır.
   * @param {{full?: boolean, force?: boolean}} [opts]  full: bütün ilişkili nesneler; force: sıra beklemeden onar
   * @returns {{repairs, warnings, sig, action: 'none'|'repaired'|'logged'|'unsolved'|'wait'|'busy'|'noop'}}
   */
  function check(opts = {}) {
    if (destroyed) return { ...last, action: 'none' };
    if (binding?.isApplying?.()) { arm(); return { ...last, action: 'busy' }; }
    stats.checks++;
    const scope = opts.full || full ? null : dirty;
    dirty = new Set(); full = false;
    const res = checkInvariants(doc, { A, crdtDoc, scope, project: o.project?.() ?? null });
    last = res;
    const fresh = res.warnings.filter((w) => !warned.has(w.kind + '\u0000' + w.key));
    if (fresh.length) {
      for (const w of fresh) warned.add(w.kind + '\u0000' + w.key);
      stats.warnings += fresh.length;
      try { o.onWarn?.(fresh); } catch (err) { console.warn('Onarım uyarı dinleyicisi', err); }
    }
    const rank = tenantRank(selfId, peers());
    if (!res.repairs.length) {
      disarmFallback();
      if (rank === 0) clearUnsolved(); // bozulma kalktı: "çözülemedi" kayıtları temizlenir (sonraki yarış yine onarılır)
      return { ...res, action: 'none' };
    }
    if (logged(res.sig)) { stats.skippedLogged++; disarmFallback(); return { ...res, action: 'logged' }; }
    if (unsolved(res.ksig)) { stats.skippedLogged++; disarmFallback(); return { ...res, action: 'unsolved' }; }
    if (rank === 0 || opts.force) return { ...res, action: repair(res) };
    // kiracı değil: sıraya göre bekle; süre dolunca bulgu hâlâ onarılmamışsa üstlen
    stats.waits++;
    if (fallback == null) {
      fallback = schedule(() => {
        fallback = null;
        if (destroyed) return;
        if (binding?.isApplying?.()) { arm(); return; }
        const again = checkInvariants(doc, { A, crdtDoc, scope: null, project: o.project?.() ?? null });
        last = again;
        if (again.repairs.length && !logged(again.sig) && !unsolved(again.ksig)) repair(again);
      }, rank * graceMs);
    }
    return { ...res, action: 'wait' };
  }

  /** Onarımı tek CRDT işleminde uygular */
  function repair(res) {
    disarmFallback();
    const plan = planRepair(doc, res.repairs, { solve });
    const effective = plan.changes.length || plan.crdt.length;
    A.transact(crdtDoc, () => {
      for (const op of plan.crdt) {
        const C = A.root(crdtDoc, op.coll);
        if (op.action === 'remove') A.remove(C, op.key);
        else if (op.action === 'members') { const r = A.record(C, op.key); if (r) A.setField(r, 'm', op.m); }
      }
      // Günlük: imza → {kim, sıra, türler}. Kimlik CRDT istemci kimliğidir (kişisel veri değil, oturum içi sayı).
      const L = log();
      const seq = A.keys(L).reduce((m, k) => Math.max(m, +(A.record(L, k) && A.getField(A.record(L, k), 'seq')) || 0), 0) + 1;
      if (plan.changes.length) commitRepair(plan.changes);
      // Onarım bozulmayı giderdi mi (aynı bulgu kimlikleri kalmadı mı): CRDT ve belge bu işlem içinde güncel
      const post = checkInvariants(doc, { A, crdtDoc, scope: null, project: o.project?.() ?? null, assoc: plan.kinds.some((k) => k === K.DIM_ASSOC || k === K.HATCH_ASSOC) });
      const keys = new Set(res.repairs.map((f) => f.kind + '\u0000' + f.key));
      const ok = !post.repairs.some((f) => keys.has(f.kind + '\u0000' + f.key));
      A.putRecord(L, res.sig, { by: String(selfId), seq, ksig: res.ksig, ok, kinds: plan.kinds, n: plan.changes.length + plan.crdt.length }, { owned: true });
      if (A.size(L) > REPAIR_LOG_MAX) {
        const old = A.keys(L).map((k) => [k, +A.getField(A.record(L, k), 'seq') || 0]).sort((a, b) => a[1] - b[1]);
        for (const [k] of old.slice(0, old.length - REPAIR_LOG_MAX)) A.remove(L, k);
      }
    }, origin);
    if (!effective) return 'noop'; // çözücü de sağlayamadı: günlüğe yazıldı, döngüye girilmez
    stats.repairs++;
    try { o.onRepair?.({ sig: res.sig, kinds: plan.kinds, changes: plan.changes, crdt: plan.crdt }); } catch (err) { console.warn('Onarım dinleyicisi', err); }
    return 'repaired';
  }

  /** Belge commit'i: yerel adım (bağlama CRDT'ye yazar), geri al yığınına girmez, yinele yığını korunur */
  function commitRepair(changes) {
    const redo = doc.redoStack.slice();
    const hooks = { collabRepair: true, undo() {}, redo() {} };
    doc.commit(o.label ?? t('Ortak çalışma onarımı'), changes, hooks);
    const top = doc.undoStack[doc.undoStack.length - 1];
    if (top?.hooks?.collabRepair) doc.undoStack.pop();
    doc.redoStack = redo;
  }

  return {
    stats,
    selfId,
    /** Son denetimin durumu */
    status: () => ({ repairs: last.repairs, warnings: last.warnings, sig: last.sig, rank: tenantRank(selfId, peers()), tenant: tenantRank(selfId, peers()) === 0, pending: timer != null || fallback != null }),
    check,
    /** Sıra beklemeden denetle ve onar (kullanıcı komutu / testler) */
    repairNow: () => check({ full: true, force: true }),
    /** Onarım günlüğü kayıtları [{sig, by, seq, ksig, ok, kinds, n}] (seq sırasıyla) */
    log: () => A.keys(log()).map((k) => ({ sig: k, ...A.fields(A.record(log(), k)) })).sort((a, b) => a.seq - b.seq),
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (timer != null) cancel(timer);
      disarmFallback();
      unhook(); offObserve();
    },
  };
}
