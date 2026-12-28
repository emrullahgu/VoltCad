// Ajan çekirdeği — öneri modeli (saf mantık, DOM yok). Ayrıntı: docs/features/agent-core.md
//
// 'propose' türündeki ajan araçları belgeyi değiştirmez; İşlem API v1 (src/ops.js) işlem listesi döndürür.
// Çekirdek listeyi dryRun ile doğrular ve burada bir ÖNERİ kaydı açar. Öneri:
//   {id, status, label, rationale, ops, summary, text, highlight:{added, modified, deleted}, fingerprints,
//    tool, toolUseId, turn, createdAt, decidedAt?, reason?, applied?: {label, undoDepth}}
// Durumlar: 'pending' (kullanıcı kararı bekliyor) → 'applied' | 'rejected' | 'stale' (belge değişti) | 'cancelled'.
// Bayatlık parmak izleri (fingerprints) önerinin dokunduğu HER hedefi kapsar:
//   entities {uid: karma} (mod / del), layers {ad: karma | 'yok'} (layer), blocks {ad: karma | 'yok'} (block),
//   vars {AD: JSON değer} (setvar), order: çizim sırası (UID listesi) karması | null (order; herhangi bir nesne
//   eklenip silinince de bayatlar — sıra önizlemesi tüm listeye göre hesaplanır), eklenecek UID'ler (highlight.added).
//
// Uygulama YALNIZ applyProposal() ile ve yalnız kullanıcı onayıyla (arayüz) yapılır; modelin çağırabileceği bir
// uygulama aracı yoktur. Uygulama tek geri alma adımıdır (applyOps → document.commit) ve işlem günlüğüne
// cmd='AGENT' ile düşer.
import { applyOps, describe, entityByUid, makeVarAdapter } from '../ops.js';
import { newUid } from '../uid.js';
import { entityHash, hashString } from './context.js';
import { t } from '../i18n.js';

export const PROPOSAL_STATUSES = Object.freeze(['pending', 'applied', 'rejected', 'stale', 'cancelled']);
export const AGENT_JOURNAL_CMD = 'AGENT';
const MAX_OPS = 20000;

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const deepFreeze = (o) => { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; };

const varKey = (n) => String(n ?? '').toUpperCase();
const varFp = (vars, k) => { try { return JSON.stringify(vars.get(k) ?? null); } catch { return String(vars.get(k)); } };
const orderFp = (doc) => { const u = []; for (const id of doc.order) u.push(doc.items.get(id)?.e?.uid ?? `#${id}`); return hashString(u.join(',')); };

/** Önerinin dokunduğu tüm hedeflerin parmak izleri (bkz. dosya başı) */
export function fingerprintOps(doc, ops, vars = null) {
  const fp = { entities: {}, layers: {}, blocks: {}, vars: {}, order: null };
  const va = vars || makeVarAdapter(doc);
  for (const o of ops) {
    if (!isObj(o)) continue;
    if ((o.op === 'mod' || o.op === 'del') && typeof o.uid === 'string') fp.entities[o.uid] ??= entityHash(entityByUid(doc, o.uid));
    else if (o.op === 'layer' && typeof o.name === 'string') fp.layers[o.name] ??= entityHash(doc.layers?.get(o.name));
    else if (o.op === 'block' && typeof o.name === 'string') fp.blocks[o.name] ??= entityHash(doc.blocks?.get(o.name));
    else if (o.op === 'setvar' && typeof o.name === 'string') { const k = varKey(o.name); if (va.has(k)) fp.vars[k] ??= varFp(va, k); }
    else if (o.op === 'order' && fp.order == null) fp.order = orderFp(doc);
  }
  for (const k of Object.keys(fp)) if (fp[k] && typeof fp[k] === 'object') Object.freeze(fp[k]);
  return Object.freeze(fp);
}

/**
 * Öneri deposu. opts: {max=100 (en eski karara bağlanmış öneriler atılır), now=() => Date.now()}
 */
export function createProposalStore(opts = {}) {
  const max = opts.max ?? 100;
  const now = opts.now || (() => Date.now());
  const items = new Map();
  const listeners = new Set();
  const varsOf = new WeakMap(); // öneri → oluşturulduğu değişken bağdaştırıcısı (bayatlık denetimi için)
  let seq = 0;
  const emit = (p, kind) => { for (const fn of listeners) { try { fn(p, kind); } catch (err) { console.warn('Öneri dinleyicisi', err); } } };
  const prune = () => {
    if (items.size <= max) return;
    for (const [id, p] of items) { if (items.size <= max) break; if (p.status !== 'pending') items.delete(id); }
  };
  const store = {
    /**
     * Araç çıktısından öneri açar. input: {ops, label?, rationale?}, meta: {doc, tool, toolUseId, turn, vars?, currentLayer?}
     * Dönüş: {ok:true, proposal} ya da {ok:false, errors:[{index, op, message}]} (belge hiçbir durumda değişmez).
     */
    create(input, meta = {}) {
      const doc = meta.doc;
      if (!doc) return { ok: false, errors: [{ index: -1, op: null, message: t('Açık belge yok') }] };
      if (!isObj(input) || !Array.isArray(input.ops)) return { ok: false, errors: [{ index: -1, op: null, message: t('Öneri aracı "ops" işlem dizisi döndürmeli') }] };
      if (!input.ops.length) return { ok: false, errors: [{ index: -1, op: null, message: t('Öneride işlem yok') }] };
      if (input.ops.length > MAX_OPS) return { ok: false, errors: [{ index: -1, op: null, message: t('Öneride çok fazla işlem var (en çok {n})', { n: MAX_OPS }) }] };
      let ops;
      try { ops = structuredClone(input.ops); } catch { return { ok: false, errors: [{ index: -1, op: null, message: t('İşlemler kopyalanamıyor') }] }; }
      // eklenecek nesnelere UID önceden verilir: önizleme vurgusu ve uygulama aynı UID'leri kullanır
      for (const o of ops) if (isObj(o) && o.op === 'add' && o.uid == null && isObj(o.entity) && o.entity.uid == null) o.uid = newUid();
      const r = applyOps(doc, ops, { dryRun: true, vars: meta.vars, currentLayer: meta.currentLayer });
      if (!r.ok) return { ok: false, errors: r.errors };
      if (r.noop) return { ok: false, errors: [{ index: -1, op: null, message: t('Öneri belgede hiçbir şeyi değiştirmiyor') }] };
      const fingerprints = fingerprintOps(doc, ops, meta.vars);
      const label = typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 120) : t('Ajan önerisi');
      const p = {
        id: `p${++seq}`, status: 'pending', label,
        rationale: typeof input.rationale === 'string' ? input.rationale.slice(0, 2000) : '',
        ops: deepFreeze(ops), summary: deepFreeze(structuredClone(r.summary)), text: describe(r.summary),
        highlight: deepFreeze({ added: r.summary.added.slice(), modified: r.summary.modified.slice(), deleted: r.summary.deleted.slice() }),
        fingerprints,
        tool: meta.tool || null, toolUseId: meta.toolUseId || null, turn: meta.turn ?? null, createdAt: now(),
      };
      items.set(p.id, p);
      if (meta.vars) varsOf.set(p, meta.vars);
      prune();
      emit(p, 'create');
      return { ok: true, proposal: p };
    },
    get: (id) => items.get(id) || null,
    list(filter = {}) { const all = [...items.values()]; return filter.status ? all.filter((p) => p.status === filter.status) : all; },
    pending: () => [...items.values()].filter((p) => p.status === 'pending'),
    /** Kullanıcı reddi: gerekçe modele geri bildirilir (rejectionFeedback) */
    reject(id, reason = '') {
      const p = items.get(id);
      if (!p || p.status !== 'pending') return null;
      p.status = 'rejected'; p.reason = String(reason || ''); if (p.reason.length > 2000) p.reason = p.reason.slice(0, 1999) + '…'; p.decidedAt = now();
      emit(p, 'reject');
      return p;
    },
    /** İptal (döngü iptal edildi / tur geri çekildi): bekleyen öneri kalmaz */
    cancel(id, reason = '') {
      const p = items.get(id);
      if (!p || p.status !== 'pending') return null;
      p.status = 'cancelled'; p.reason = String(reason || ''); p.decidedAt = now();
      emit(p, 'cancel');
      return p;
    },
    cancelAll(filter = () => true, reason = '') { let n = 0; for (const p of store.pending()) if (filter(p) && store.cancel(p.id, reason)) n++; return n; },
    /** Belge değişikliğinden sonra: dokunduğu hedefler değişen bekleyen öneriler 'stale' olur. opts: {vars?}. Dönüş: bayatlayanlar */
    refresh(doc, opts = {}) {
      const out = [];
      for (const p of store.pending()) if (isStale(p, doc, { vars: opts.vars || varsOf.get(p) })) { p.status = 'stale'; p.decidedAt = now(); out.push(p); emit(p, 'stale'); }
      return out;
    },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _mark(p, kind) { emit(p, kind); },
    _vars: (p) => varsOf.get(p) || null,
    clear() { items.clear(); },
    get size() { return items.size; },
  };
  return store;
}

/** Önerinin dokunduğu hedeflerden biri (nesne, katman, blok, değişken, sıra) öneriden sonra değişti mi? opts: {vars?} */
export function isStale(p, doc, opts = {}) {
  const fp = p.fingerprints || {};
  for (const [uid, h] of Object.entries(fp.entities || {})) if (entityHash(entityByUid(doc, uid)) !== h) return true;
  for (const [name, h] of Object.entries(fp.layers || {})) if (entityHash(doc.layers?.get(name)) !== h) return true;
  for (const [name, h] of Object.entries(fp.blocks || {})) if (entityHash(doc.blocks?.get(name)) !== h) return true;
  const vk = Object.keys(fp.vars || {});
  if (vk.length) {
    const va = opts.vars || makeVarAdapter(doc);
    for (const k of vk) if (va.has(k) && varFp(va, k) !== fp.vars[k]) return true; // bağdaştırıcının bilmediği değişken denetlenemez
  }
  if (fp.order != null && orderFp(doc) !== fp.order) return true;
  // eklenecek UID'ler bu arada başka yoldan eklenmiş olmamalı
  for (const uid of p.highlight?.added || []) if (entityByUid(doc, uid)) return true;
  return false;
}

/**
 * Öneriyi uygular — YALNIZ kullanıcı onayıyla arayüzden çağrılır (ajan aracı değildir).
 * opts: {approved: true (zorunlu: kullanıcı "Uygula"ya bastı), vars?, currentLayer?, label?}
 * Dönüş: {ok:true, proposal, result} ya da {ok:false, reason, errors?}. Başarıda tam olarak BİR geri alma adımı eklenir.
 */
export function applyProposal(store, id, doc, opts = {}) {
  const p = store.get(id);
  if (!p) return { ok: false, reason: t('Öneri bulunamadı') };
  if (opts.approved !== true) return { ok: false, reason: t('Öneri yalnız kullanıcı onayıyla uygulanır') };
  if (p.status !== 'pending') return { ok: false, reason: t('Öneri artık beklemede değil ({status})', { status: p.status }) };
  if (!doc) return { ok: false, reason: t('Açık belge yok') };
  if (isStale(p, doc, { vars: opts.vars || store._vars?.(p) })) {
    p.status = 'stale'; p.decidedAt = Date.now(); store._mark(p, 'stale');
    return { ok: false, reason: t('Çizim öneriden sonra değişti; öneri yeniden istenmeli') };
  }
  const label = opts.label || t('Ajan: {label}', { label: p.label });
  const depth = doc.undoStack.length;
  const r = applyOps(doc, structuredClone(p.ops), { label, cmd: AGENT_JOURNAL_CMD, vars: opts.vars, currentLayer: opts.currentLayer });
  if (!r.ok) return { ok: false, reason: t('Öneri uygulanamadı'), errors: r.errors };
  p.status = 'applied'; p.decidedAt = Date.now(); p.applied = { label, undoDepth: depth + 1 };
  store._mark(p, 'apply');
  return { ok: true, proposal: p, result: r };
}

/**
 * Kullanıcı kararını modele bildiren metin (sonraki kullanıcı iletisine eklenir).
 * Reddedilen öneri gerekçesiyle döner; uygulanan öneri yalnız özetle.
 */
export function proposalFeedback(p) {
  if (!p) return '';
  switch (p.status) {
    case 'applied': return t('Kullanıcı {id} önerisini ("{label}") onayladı ve uyguladı: {text}.', { id: p.id, label: p.label, text: p.text });
    case 'rejected': return p.reason
      ? t('Kullanıcı {id} önerisini ("{label}") reddetti. Gerekçe: {reason}', { id: p.id, label: p.label, reason: p.reason })
      : t('Kullanıcı {id} önerisini ("{label}") gerekçe belirtmeden reddetti.', { id: p.id, label: p.label });
    case 'stale': return t('{id} önerisi ("{label}") uygulanmadı: çizim bu arada değişti.', { id: p.id, label: p.label });
    case 'cancelled': return t('{id} önerisi ("{label}") iptal edildi.', { id: p.id, label: p.label });
    default: return t('{id} önerisi ("{label}") kullanıcı onayı bekliyor.', { id: p.id, label: p.label });
  }
}
