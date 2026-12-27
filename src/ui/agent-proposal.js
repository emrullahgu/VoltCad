// Ajan paneli — öneri kartı modeli (saf mantık, DOM yok). Ayrıntı: docs/features/agent.md
// Arayüz: src/ext/agent.js · Öneri deposu ve onaylı uygulama: src/agent/proposals.js (agent-core)
//
// Öneri (proposals.js kaydı) İşlem API v1 işlem listesi taşır. Bu modül kullanıcıya gösterilecek FARKI ve çizim
// üzerindeki VURGUYU hesaplar; belgeyi hiçbir durumda değiştirmez (yalnız entityByUid ile okur, kopyalar üzerinde çalışır).
//
//   simulateOps(doc, ops)        → Map<uid, {before, after}>  önerinin nesneler üzerindeki etkisi (sırayla; add+mod
//                                   birleşir, add+del hiçbir şey, del+add değiştirme gibi davranır)
//   proposalDiff(p, doc)         → {rows, counts, truncated}  kartta gösterilecek fark satırları
//   previewEntities(p, doc)      → {added, modified:[{before, after}], deleted}  çizim kaplaması için nesneler
//   proposalCard(p, doc)         → kart modeli: başlık, gerekçe, özet, durum metni, eylemlerin açık/kapalı oluşu
//   unionBounds(boxes)           → [x0, y0, x1, y1] | null  (vurguya yakınlaştırma)
//   formatValue(v, max)          → kısa, tek satırlık değer metni
import { entityByUid, DOC_VARS } from '../ops.js';
import { t, tn } from '../i18n.js';

const isObj = (x) => x != null && typeof x === 'object' && !Array.isArray(x);
const clone = (o) => (o == null ? o : structuredClone(o));
/** Farkta gösterilmeyen iç alanlar (kimlik ve önbellek) */
const HIDDEN_KEYS = new Set(['uid', '_id', 'handle', 'id']);
export const MAX_DIFF_ROWS = 200;
export const MAX_FIELDS = 24;

/** Kısa, tek satırlık değer metni (uzun JSON kırpılır) */
export function formatValue(v, max = 80) {
  let s;
  if (v === undefined) s = '—';
  else if (typeof v === 'number') s = Number.isFinite(v) ? String(Math.round(v * 1e6) / 1e6) : String(v);
  else if (typeof v === 'string') s = JSON.stringify(v);
  else { try { s = JSON.stringify(v); } catch { s = String(v); } }
  s = String(s ?? '').replace(/\s+/g, ' ');
  return s.length > max ? s.slice(0, Math.max(1, max - 1)) + '…' : s;
}

const sameVal = (a, b) => { if (a === b) return true; try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; } };

/** İki nesne sürümü arasındaki alan farkları: [{key, before, after}] (iç alanlar hariç, anahtar sırasıyla) */
export function fieldChanges(before, after) {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const out = [];
  for (const k of [...keys].sort()) {
    if (HIDDEN_KEYS.has(k)) continue;
    const a = before ? before[k] : undefined, b = after ? after[k] : undefined;
    if (!sameVal(a, b)) out.push({ key: k, before: a, after: b });
  }
  return out;
}

/**
 * Önerinin nesneler üzerindeki etkisi. Belge değişmez; nesneler kopyadır.
 * Dönüş: Map<uid, {before: nesne | null, after: nesne | null}> (önerinin dokunduğu sırayla)
 */
export function simulateOps(doc, ops) {
  const out = new Map();
  // Dokunulan UID'ler belgede tek geçişte bulunur (öneri başına UID sayısı × nesne sayısı tarama yapılmaz)
  let index = null;
  const lookup = (uid) => {
    if (!doc?.items) return null;
    if (!index) {
      const want = new Set();
      for (const o of Array.isArray(ops) ? ops : []) {
        if (!isObj(o)) continue;
        const u = o.op === 'add' && isObj(o.entity) ? String(o.uid ?? o.entity.uid ?? '') : typeof o.uid === 'string' ? o.uid : '';
        if (u) want.add(u);
      }
      if (want.size <= 1) return entityByUid(doc, uid);
      index = new Map();
      for (const it of doc.items.values()) { const u = it.e?.uid; if (u && want.has(u) && !index.has(u)) index.set(u, it.e); }
    }
    return index.get(uid) ?? null;
  };
  const cur = (uid) => {
    if (!out.has(uid)) { const e = lookup(uid); out.set(uid, { before: clone(e), after: clone(e) }); }
    return out.get(uid);
  };
  for (const o of Array.isArray(ops) ? ops : []) {
    if (!isObj(o)) continue;
    if (o.op === 'add' && isObj(o.entity)) {
      const uid = String(o.uid ?? o.entity.uid ?? '');
      if (!uid) continue;
      const r = cur(uid);
      r.after = { ...clone(o.entity), uid };
    } else if (o.op === 'mod' && typeof o.uid === 'string') {
      const r = cur(o.uid);
      if (isObj(o.entity)) r.after = { ...clone(o.entity), uid: o.uid };
      else if (isObj(o.patch) && r.after) {
        const n = { ...r.after };
        for (const [k, v] of Object.entries(o.patch)) { if (v === null) delete n[k]; else n[k] = clone(v); }
        r.after = n;
      }
    } else if (o.op === 'del' && typeof o.uid === 'string') {
      cur(o.uid).after = null;
    }
  }
  for (const [uid, r] of out) if (r.before == null && r.after == null) out.delete(uid); // add + del: etkisiz
  return out;
}

/** Eklenen nesnenin okunur içeriği (yazı, blok adı, öznitelikler, tablo hücreleri): kaplama yazıyı yalnız kutu olarak çizer */
function contentFields(e) {
  const out = [];
  const add = (key, v) => { if (typeof v === 'string' && v !== '') out.push({ key, before: undefined, after: v }); };
  if (!isObj(e)) return out;
  if (e.type === 'INSERT') add('name', e.name);
  for (const k of ['text', 'textOverride', 'tag']) add(k, e[k]);
  for (const a of Array.isArray(e.attribs) ? e.attribs : []) add(String(a?.tag || 'attribs'), a?.text);
  for (const c of Array.isArray(e.cells) ? e.cells.flat() : []) add('cells', isObj(c) ? c.text : c);
  return out;
}
const capped = (fields) => ({ fields: fields.slice(0, MAX_FIELDS), moreFields: Math.max(0, fields.length - MAX_FIELDS) });

const entLabel = (e) => (e ? `${e.type || '?'}${e.layer != null ? ' · ' + e.layer : ''}` : '');

/**
 * Kart fark satırları. Satır: {kind: 'add'|'mod'|'del'|'layer'|'block'|'setvar'|'order', uid?, name?, label, fields?: [{key, before, after}]}
 * counts: {added, modified, deleted, other}; truncated: gösterilmeyen satır sayısı
 */
export function proposalDiff(p, doc, { maxRows = MAX_DIFF_ROWS } = {}) {
  const rows = [];
  const counts = { added: 0, modified: 0, deleted: 0, other: 0 };
  const ops = Array.isArray(p?.ops) ? p.ops : [];
  for (const [uid, r] of simulateOps(doc, ops)) {
    if (r.before == null) { counts.added++; rows.push({ kind: 'add', uid, label: entLabel(r.after), ...capped(contentFields(r.after)) }); }
    else if (r.after == null) { counts.deleted++; rows.push({ kind: 'del', uid, label: entLabel(r.before), fields: [] }); }
    else {
      const fields = fieldChanges(r.before, r.after);
      if (!fields.length) continue;
      counts.modified++;
      rows.push({ kind: 'mod', uid, label: entLabel(r.after), fields: fields.slice(0, MAX_FIELDS), moreFields: Math.max(0, fields.length - MAX_FIELDS) });
    }
  }
  for (const o of ops) {
    if (!isObj(o)) continue;
    if (o.op === 'layer' && typeof o.name === 'string') {
      counts.other++;
      const prev = doc?.layers?.get?.(o.name) || null;
      const label = o.delete ? t('Katman silinir: {name}', { name: o.name }) : prev ? t('Katman değişir: {name}', { name: o.name }) : t('Yeni katman: {name}', { name: o.name });
      // replace: verilmeyen alanlar varsayılana döner (ops.js); kilit / dondurma kalkması da gösterilir
      const next = o.replace && prev ? { name: o.name, color: '#ffffff', off: false, frozen: false, locked: false, ...o.props } : o.props;
      const fields = !o.delete && isObj(next) ? fieldChanges(prev ? (o.replace ? prev : pick(prev, Object.keys(next))) : {}, next) : [];
      rows.push({ kind: 'layer', name: o.name, label, fields });
    } else if (o.op === 'block' && typeof o.name === 'string') {
      counts.other++;
      const prev = doc?.blocks?.get?.(o.name) || null;
      const n = Array.isArray(o.def?.entities) ? o.def.entities.length : 0;
      rows.push({ kind: 'block', name: o.name, ...capped(o.delete || !n ? [] : o.def.entities.flatMap(contentFields)), label: o.delete ? t('Blok silinir: {name}', { name: o.name })
        : prev ? tn('Blok tanımı değişir: {name} ({n} nesne)', 'Blok tanımı değişir: {name} ({n} nesne)', n, { name: o.name, n })
          : tn('Yeni blok: {name} ({n} nesne)', 'Yeni blok: {name} ({n} nesne)', n, { name: o.name, n }) });
    } else if (o.op === 'setvar' && typeof o.name === 'string') {
      counts.other++;
      rows.push({ kind: 'setvar', name: String(o.name).toUpperCase(), label: t('Sistem değişkeni: {name}', { name: String(o.name).toUpperCase() }), fields: [{ key: String(o.name).toUpperCase(), before: doc ? DOC_VARS[String(o.name).toUpperCase()]?.get(doc) : undefined, after: o.value }] });
    } else if (o.op === 'order') {
      counts.other++;
      const n = Array.isArray(o.uids) ? o.uids.length : 0;
      rows.push({ kind: 'order', label: tn('Çizim sırası: {n} nesne öne alınır', 'Çizim sırası: {n} nesne öne alınır', n, { n }), fields: [] });
    }
  }
  const truncated = Math.max(0, rows.length - maxRows);
  return { rows: rows.slice(0, maxRows), counts, truncated };
}
function pick(o, keys) { const r = {}; for (const k of keys) if (k in o) r[k] = o[k]; return r; }

/** Çizim kaplaması için nesneler: eklenecekler, değişenlerin önce/sonra hâli, silinecekler (kopyalar) */
export function previewEntities(p, doc) {
  const added = [], modified = [], deleted = [];
  for (const [, r] of simulateOps(doc, p?.ops)) {
    if (r.before == null) added.push(r.after);
    else if (r.after == null) deleted.push(r.before);
    else if (fieldChanges(r.before, r.after).length) modified.push({ before: r.before, after: r.after });
  }
  return { added, modified, deleted };
}

/** Kutuların birleşimi ([x0, y0, x1, y1]; geçersiz kutular atlanır) */
export function unionBounds(boxes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const b of boxes || []) {
    if (!Array.isArray(b) || b.length < 4 || !b.slice(0, 4).every(Number.isFinite)) continue;
    x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
  }
  return x0 === Infinity ? null : [x0, y0, x1, y1];
}

/** Öneri durumunun kullanıcı metni */
export function statusText(p) {
  switch (p?.status) {
    case 'pending': return t('Onayınızı bekliyor');
    case 'applied': return p.undone ? t('Uygulandı, sonra geri alındı') : t('Uygulandı (tek geri alma adımı)');
    case 'rejected': return p.reason ? t('Reddedildi: {reason}', { reason: p.reason }) : t('Reddedildi');
    case 'stale': return t('Çizim değiştiği için geçersiz; yeniden isteyin');
    case 'cancelled': return t('İptal edildi');
    default: return String(p?.status ?? '');
  }
}

/**
 * Kart modeli. opts: {canUndo?: bool (uygulanan öneri geri alınabilir mi; arayüz belge yığınına bakar),
 *   diff?: proposalDiff sonucu (öneri açıldığı anda alınmış fark; karara bağlanan öneride belge artık değiştiği için
 *   fark yeniden hesaplanırsa eklenenler "değişmemiş" görünür — arayüz açılıştaki farkı saklar ve buraya verir)}
 * Dönüş: {id, title, rationale, summary, status, statusText, diff, actions: {apply, reject, undo, zoom}}
 */
export function proposalCard(p, doc, opts = {}) {
  const diff = opts.diff || proposalDiff(p, doc);
  const pending = p?.status === 'pending';
  const nRows = diff.counts.added + diff.counts.modified + diff.counts.deleted;
  return {
    id: p?.id ?? '',
    title: p?.label || t('Ajan önerisi'),
    rationale: p?.rationale || '',
    summary: p?.text || '',
    status: p?.status ?? '',
    statusText: statusText(p),
    tool: p?.tool || '',
    diff,
    actions: {
      apply: pending,
      reject: pending,
      undo: p?.status === 'applied' && !p.undone && opts.canUndo === true,
      zoom: nRows > 0,
    },
  };
}
