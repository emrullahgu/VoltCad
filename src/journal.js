// İşlem günlüğü (journal / oplog) — saf mantık, DOM yok. Kayıt ve arayüz: src/ext/journal.js.
//
// Her kalıcı belge değişikliği (document.commit, geri al, yinele) bir "işlem grubu" olarak kaydedilir:
//   {id, seq, session, t (ms), kind: 'commit'|'undo'|'redo'|'remote'|'load'|'version'|'note', label, cmd, user, space, docKey,
//    docName, counts: {add, mod, del}, ops: [İşlem API v1 işlemleri, ops.js biçimi], truncated, peer?}
// kind 'remote': ortak çalışmada başka bir eşten gelen değişiklik (document.commit(…, {remote:true}), src/collab/binding.js).
// Yerel geri al yığınına girmez; günlükte ileri yönde (before→after) kaydedilir, peer alanı kaynak eşi gösterir.
// KVKK (md. 4, plan §6 K-C9): günlük kalıcıdır (IndexedDB) ve dışa aktarılabilir. Eşin oturumdaki etiketi (görünen ad
// olabilir) ASLA olduğu gibi yazılmaz: günlük örneği başına bellekte tutulan takma ad ('peer-1', 'peer-2' …) yazılır.
// Etiket → takma ad eşlemesi kaydedilmez; takma addan etikete dönülemez.
// İşlemler İşlem API'si biçimindedir (add/mod/del + setvar/layer/block/order): günlük yeniden oynatılabilir
// (applyOps) ve makro kaydedici / AI ajanı / sürüm farkı aynı biçimi paylaşır (FreeCAD MacroManager fikri).
//
// Bellek: halka arabellek (varsayılan 1000 grup) + bayt bütçesi (maxBytes, varsayılan 32 MB). Girdinin işlemleri canlı
// nesne başvurusu olarak DEĞİL, kırpılmış (maxStr) JSON metni olarak tutulur; en.ops her okunuşta bu metinden çözülür.
// Böylece günlük, geri alma yığınından atılan (UNDOMEM, undomem.js) nesneleri bellekte tutmaz.
// Kalıcılık: depo (histstore.js) "oplog" deposuna, gecikmeli toplu yazım,
// grup listesi JSON → gzip (CompressionStream varsa). Anahtar: "<docKey>/<zaman 15 hane>-<oturum>-<sıra 8 hane>".
// Kalıcı günlük belge başına en çok maxChunks, tüm belgeler için en çok maxTotalChunks parça tutar (eskiler silinir).
import { encodeText, decodeText, safeJson } from './histstore.js';
import { t } from './i18n.js';

export const JOURNAL_FORMAT = 'voltcad-oplog';
export const JOURNAL_VERSION = 1;
/** Girdi türleri (kind) */
export const JOURNAL_KINDS = Object.freeze(['commit', 'undo', 'redo', 'remote', 'load', 'version', 'note']);
export const JOURNAL_DEFAULTS = { limit: 1000, opsLimit: 2000, flushDelay: 1500, flushCount: 50, maxChunks: 400, maxTotalChunks: 4000, maxStr: 65536, maxBytes: 32 * 1024 * 1024 };
/** Girdinin bellekte kapladığı yer kestirimi: JSON metni (UTF-16, 2 bayt/karakter) + sabit üst veri */
const entryBytes = (json) => json.length * 2 + 512;

const pad = (n, w) => String(n).padStart(w, '0');

/**
 * Geri alma adımının değişiklikleri → İşlem API işlemleri.
 * side 'after' (commit / yinele): before→after; side 'before' (geri al): after→before, ters sırada.
 * Birleşik adımlar (UNDO BEgin/End: op.ops) düzleştirilir; ops.js kancalarındaki katman/değişken/blok/sıra işlemleri eklenir.
 * Dönüş: {ops, counts, truncated} — opsLimit aşılırsa ops kırpılır, sayımlar tam kalır.
 */
export function stepToOps(op, side = 'after', opsLimit = Infinity) {
  const ops = [];
  const counts = { add: 0, mod: 0, del: 0, other: 0 };
  let truncated = false;
  const push = (x) => { if (ops.length < opsLimit) ops.push(x); else truncated = true; };
  const undo = side === 'before';
  const walk = (o) => {
    if (!o) return;
    const subs = Array.isArray(o.ops) ? o.ops : [];
    const ch = Array.isArray(o.changes) ? o.changes : [];
    const meta = o.hooks?.journal;
    const metaOps = (undo ? meta?.inverse : meta?.ops) || [];
    if (undo) {
      for (let i = subs.length - 1; i >= 0; i--) walk(subs[i]);
      for (const m of metaOps) { counts.other++; push(m); }
    }
    const list = undo ? [...ch].reverse() : ch;
    for (const c of list) {
      const b = undo ? c.after : c.before, a = undo ? c.before : c.after;
      if (b == null && a == null) continue;
      if (b == null) { counts.add++; push({ op: 'add', uid: a.uid, entity: a }); }
      else if (a == null) { counts.del++; push({ op: 'del', uid: b.uid, type: b.type, layer: b.layer }); }
      else { counts.mod++; push({ op: 'mod', uid: a.uid, entity: a }); }
    }
    if (!undo) {
      for (const m of metaOps) { counts.other++; push(m); }
      for (const s of subs) walk(s);
    }
  };
  walk(op);
  return { ops, counts, truncated };
}

/** Günlük girdisinin kısa metni: "LINE · Çizgi (+1 ~0 −0)" */
export function entryText(en) {
  const c = en.counts || {};
  const label = en.label || en.cmd || '';
  const k = en.kind === 'undo' ? t('Geri al: {label}', { label }) : en.kind === 'redo' ? t('Yinele: {label}', { label }) : en.kind === 'remote' ? t('Uzak: {label}', { label }) : en.kind === 'version' ? t('Sürüm: {label}', { label }) : en.kind === 'load' ? t('Açıldı: {label}', { label }) : label;
  const n = [c.add ? `+${c.add}` : '', c.mod ? `~${c.mod}` : '', c.del ? `−${c.del}` : '', c.other ? t('{n} diğer', { n: c.other }) : ''].filter(Boolean).join(' ');
  return `${k}${n ? ` (${n})` : ''}`;
}

export class Journal {
  /**
   * opts: {limit, opsLimit, flushDelay, flushCount, maxChunks, maxStr, store (histstore), compress, now(), user,
   *        setTimer(fn, ms) / clearTimer(h) (testlerde elle tetikleme), session}
   */
  constructor(opts = {}) {
    this.o = { ...JOURNAL_DEFAULTS, ...opts };
    this.entries = [];
    this.seq = 0;
    this.enabled = true;
    this.user = opts.user || '';
    this.session = opts.session || Math.floor(Math.random() * 36 ** 6).toString(36).padStart(6, '0');
    this.now = opts.now || (() => Date.now());
    this.store = opts.store || null;
    this.pending = [];
    this.timer = null;
    this.listeners = new Set();
    this.lastError = null;
    this.writing = Promise.resolve();
    this.cleared = new Map(); // docKey → temizlik anındaki sıra: önceki girdiler sonradan yazılmaz
    this._peerAliases = new Map(); // eş etiketi → takma ad (yalnız bellekte; kalıcı değil)
  }

  /** Eş etiketi → kimlik belirtmeyen oturum takma adı (aynı günlük örneğinde aynı etiket aynı takma adı alır) */
  peerAlias(label) {
    const key = String(label);
    let a = this._peerAliases.get(key);
    if (!a) { a = `peer-${this._peerAliases.size + 1}`; this._peerAliases.set(key, a); }
    return a;
  }

  /** Dinleyici: (entry) => void; dönüş aboneliği kaldırır */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  /**
   * Bir geri alma adımını kaydeder. ctx: {kind, op, cmd, space, docKey, docName, user}
   * Dönüş: girdi (kayıt kapalıysa null)
   */
  record(ctx) {
    if (!this.enabled) return null;
    const kind = ctx.kind || 'commit';
    const { ops, counts, truncated } = stepToOps(ctx.op, kind === 'undo' ? 'before' : 'after', this.o.opsLimit);
    // uzak adımı bu makinenin kullanıcısı yapmadı: kullanıcı alanı kaynak eşin takma adıdır (yoksa boş). Etiket olduğu
    // gibi yazılmaz (görünen ad olabilir; KVKK): yalnız oturum takma adı.
    const peer = kind === 'remote' && (ctx.op?.peer ?? ctx.peer) != null ? this.peerAlias(ctx.op?.peer ?? ctx.peer) : null;
    return this.add({
      kind, label: ctx.op?.label ?? ctx.label ?? '', cmd: ctx.op?.hooks?.journal?.cmd ?? ctx.cmd ?? null, // İşlem API çağrısının komut adı önceliklidir
      space: ctx.space || 'model', docKey: ctx.docKey || '', docName: ctx.docName || '', user: kind === 'remote' ? (peer ?? '') : (ctx.user ?? this.user),
      counts, ops, truncated,
      ...(peer != null ? { peer } : {}),
    });
  }

  /** Serbest girdi (ör. 'load', 'version', 'note'); alanlar record ile aynı */
  add(fields) {
    if (!this.enabled) return null;
    const { ops = [], ...rest } = fields || {};
    // işlemler kırpılmış JSON metni olarak saklanır: canlı nesne başvurusu tutulmaz (UNDOMEM bütçesi delinmez)
    const json = safeJson(Array.isArray(ops) ? ops : [], { maxStr: this.o.maxStr });
    const en = {
      id: `${this.session}-${pad(++this.seq, 8)}`, seq: this.seq, session: this.session, t: this.now(),
      kind: 'note', label: '', cmd: null, user: this.user, space: 'model', docKey: '', docName: '',
      counts: { add: 0, mod: 0, del: 0, other: 0 }, truncated: false, ...rest,
    };
    Object.defineProperty(en, 'ops', { get: () => JSON.parse(json), enumerable: true, configurable: true });
    Object.defineProperty(en, 'bytes', { value: entryBytes(json), enumerable: false, configurable: true });
    this.entries.push(en);
    this.memBytes = (this.memBytes || 0) + en.bytes;
    // halka arabellek: sayı sınırı ve bayt bütçesi (en yeni girdi her zaman kalır)
    let drop = Math.max(0, this.entries.length - this.o.limit);
    let b = this.memBytes;
    for (let i = 0; i < drop; i++) b -= this.entries[i].bytes;
    while (drop < this.entries.length - 1 && b > this.o.maxBytes) b -= this.entries[drop++].bytes;
    if (drop) { this.entries.splice(0, drop); this.memBytes = b; }
    if (this.store && en.docKey) { this.pending.push(en); this.schedule(); }
    for (const fn of [...this.listeners]) { try { fn(en); } catch { /* yok say */ } }
    return en;
  }

  /** Bellekteki girdiler (en yeni sonda). filter: {docKey, kind, text, since, limit} */
  list(filter = {}) {
    let out = this.entries;
    if (filter.docKey) out = out.filter((e) => e.docKey === filter.docKey);
    if (filter.kind) out = out.filter((e) => e.kind === filter.kind);
    if (filter.since) out = out.filter((e) => e.t >= filter.since);
    if (filter.text) { const q = String(filter.text).toLocaleLowerCase('tr'); out = out.filter((e) => `${e.label} ${e.cmd || ''} ${e.user}`.toLocaleLowerCase('tr').includes(q)); }
    if (filter.limit) out = out.slice(-filter.limit);
    return out.slice();
  }

  clearMemory(docKey = null) {
    this.entries = docKey ? this.entries.filter((e) => e.docKey !== docKey) : [];
    this.pending = docKey ? this.pending.filter((e) => e.docKey !== docKey) : [];
    this.memBytes = this.entries.reduce((s, e) => s + (e.bytes || 0), 0);
  }

  // ---------------- kalıcılık ----------------
  schedule() {
    if (this.pending.length >= this.o.flushCount) { this.flush(); return; }
    if (this.timer != null) return;
    const set = this.o.setTimer || ((fn, ms) => { const h = setTimeout(fn, ms); h?.unref?.(); return h; }); // Node: süreç bekletilmez
    this.timer = set(() => { this.timer = null; this.flush(); }, this.o.flushDelay);
  }

  /** Bekleyen girdileri depoya yazar (belge başına bir parça). Hata: lastError'a yazılır, girdiler kaybolmaz (yeniden denenir). */
  flush() {
    if (this.timer != null) { (this.o.clearTimer || clearTimeout)(this.timer); this.timer = null; }
    const batch = this.pending.splice(0);
    if (!batch.length || !this.store) return this.writing;
    this.writing = this.writing.then(async () => {
      const byDoc = new Map();
      for (const e of batch) { if (!byDoc.has(e.docKey)) byDoc.set(e.docKey, []); byDoc.get(e.docKey).push(e); }
      for (const [docKey, all] of byDoc) {
        const list = all.filter((e) => this.kept(e));
        if (!list.length) continue;
        try {
          const json = safeJson({ format: JOURNAL_FORMAT, version: JOURNAL_VERSION, entries: list }, { maxStr: this.o.maxStr });
          const rec = await encodeText(json, { compress: this.o.compress !== false });
          const key = `${docKey}/${pad(list[0].t, 15)}-${list[0].session}-${pad(list[0].seq, 8)}`;
          await this.store.put('oplog', key, { docKey, t0: list[0].t, t1: list[list.length - 1].t, n: list.length, enc: rec.enc, data: rec.data });
          await this.prune(docKey);
          this.lastError = null;
        } catch (err) {
          this.lastError = err;
          this.pending.unshift(...list.filter((e) => this.kept(e))); // sonraki denemede yeniden yazılır
        }
      }
      try { await this.pruneAll(); } catch (err) { this.lastError = err; }
    });
    return this.writing;
  }

  /** Girdi son temizlikten sonra mı eklendi */
  kept(e) { return e.seq > (this.cleared.get(e.docKey) ?? 0); }

  async prune(docKey) {
    const keys = await this.store.keys('oplog', docKey + '/');
    const extra = keys.length - this.o.maxChunks;
    for (let i = 0; i < extra; i++) await this.store.del('oplog', keys[i]);
  }

  /**
   * Tüm belgeler için üst sınır (maxTotalChunks): en eski parçalar (anahtardaki zamana göre) silinir.
   * Gerekçe: DWG ve UID kaydı olmayan DXF her açılışta yeni docKey alır (uiddxf.js applyDxfUids); belge başına
   * kırpma bu "tek kullanımlık" anahtarların birikmesini önlemez.
   */
  async pruneAll() {
    const keys = await this.store.keys('oplog', '');
    const extra = keys.length - this.o.maxTotalChunks;
    if (extra <= 0) return 0;
    const tail = (k) => k.slice(k.lastIndexOf('/') + 1); // "<zaman 15 hane>-<oturum>-<sıra>": sözlük sırası = zaman sırası
    const old = keys.slice().sort((a, b) => (tail(a) < tail(b) ? -1 : tail(a) > tail(b) ? 1 : 0)).slice(0, extra);
    for (const k of old) await this.store.del('oplog', k);
    return old.length;
  }

  /** Kalıcı günlük (belge): girdiler eskiden yeniye; limit: en son kaç girdi */
  async loadPersisted(docKey, { limit = Infinity } = {}) {
    if (!this.store) return [];
    const recs = await this.store.list('oplog', docKey + '/');
    const out = [];
    for (let i = recs.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        const o = JSON.parse(await decodeText(recs[i].value));
        if (o?.format !== JOURNAL_FORMAT) continue;
        const list = Array.isArray(o.entries) ? o.entries : [];
        for (let j = list.length - 1; j >= 0 && out.length < limit; j--) out.push(list[j]);
      } catch { /* bozuk parça atlanır */ }
    }
    return out.reverse();
  }

  /** Kalıcı + bellekteki girdiler (yinelenen id'ler bir kez), eskiden yeniye */
  async history(docKey, { limit = Infinity } = {}) {
    await this.flush();
    const persisted = await this.loadPersisted(docKey, { limit });
    const seen = new Set(persisted.map((e) => e.id));
    const mem = this.list({ docKey }).filter((e) => !seen.has(e.id));
    const all = [...persisted, ...mem].sort((a, b) => a.t - b.t || a.seq - b.seq);
    return Number.isFinite(limit) ? all.slice(-limit) : all;
  }

  /** Belgenin kalıcı günlüğünü siler (bellekteki girdiler de) */
  async clearPersisted(docKey) {
    this.clearMemory(docKey);
    if (!this.store) return 0;
    this.cleared.set(docKey, this.seq);
    const run = this.writing.then(async () => { // süren yazma bitmeden silinirse o parça temizlikten sonra depoya düşerdi
      const keys = await this.store.keys('oplog', docKey + '/');
      for (const k of keys) await this.store.del('oplog', k);
      return keys.length;
    });
    this.writing = run.then(() => {}, () => {});
    return run;
  }
}

/** Günlüğü dışa aktarım JSON'una çevirir (ör. .json indir) */
export function exportJournal(entries, meta = {}) {
  return safeJson({ format: JOURNAL_FORMAT, version: JOURNAL_VERSION, exported: new Date().toISOString(), ...meta, entries }, { maxStr: JOURNAL_DEFAULTS.maxStr });
}
