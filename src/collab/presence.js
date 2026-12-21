// Ortak çalışma varlık bilgisi (presence / awareness) — saf mantık, DOM yok. Ayrıntı: docs/features/collab-presence.md
//
// Her eş kendi "varlık durumunu" yayınlar: imleç, seçim, etkin komut, görünüm, yumuşak kilitler ve isteğe bağlı görünen ad.
// Durum CRDT belgesine YAZILMAZ ve hiçbir yerde KALICI tutulmaz (KVKK md. 4, plan §6 K-C9): yalnız bu modülün belleğinde
// durur, destroy() ile silinir. Bu modül localStorage / IndexedDB / dosya kullanmaz. Görünen ad varsayılan olarak boştur;
// arayüz o zaman eş kimliğinden türetilen takma adı gösterir (pseudonym). Gerçek ad yalnız kullanıcı kendisi girerse
// gönderilir ve oturum bitince unutulur.
//
// Biçim (y-protocols/awareness fikrine benzer, ~kendi kodumuz; bağımlılık yok): UTF-8 JSON
//   {v: 1, c: saat, l: Lamport saati, s: durum | null}
//   c   eşin kendi durum sayacı; her yayında artar. Alıcı c'si bildiğinden büyük olmayan iletiyi atar (yeniden sıralama).
//   l   kilit sıralaması için Lamport saati (alıcı l = max(l, gelen) yapar). s: null → eş ayrılıyor.
// Gönderen kimliği iletide YOKTUR: aktarım sağlayıcısı (transport.js) doğrulanmış çerçevenin eş kimliğini verir.
//
// Yayın hızı 10–20 Hz ile sınırlanır (varsayılan 15 Hz): sık güncellemeler birleştirilir, son durum en geç bir aralık
// sonra gider. Değişiklik olmasa da durum timeout/2'de bir yenilenir; timeout boyunca sesi çıkmayan eş düşer.
//
// Yumuşak kilit: düzenlenen nesnelerin UID'leri [uid, since] çiftleriyle duyurulur (since = talep anındaki Lamport saati).
// Aynı UID'yi birden çok eş isterse kazanan belirlenimcidir: en küçük since, eşitlikte sözlük sırasıyla küçük eş kimliği.
// Her eş aynı iletileri gördüğünde aynı tabloyu hesaplar. Kilit yalnız uyarıdır: düzenlemeyi engellemez (plan §6 K-C3).
import { t } from '../i18n.js';

export const PRESENCE_VERSION = 1;
/** İzin verilen yayın hızı aralığı (Hz) — kabul ölçütü (plan §3.5 collab-presence) */
export const MIN_HZ = 10;
export const MAX_HZ = 20;
export const DEFAULT_HZ = 15;
/** Eş zaman aşımı (ms). y-protocols awareness `outdatedTimeout` değeriyle aynı (30 s) — kendi seçimimiz, standart değil */
export const DEFAULT_TIMEOUT = 30000;
/** Seçimde bu sayıdan çok UID varsa yalnız sınırlayıcı kutu + adet gönderilir */
export const SEL_UID_MAX = 64;
/** Tek eşin duyurabileceği en çok kilit; aşan talep kilit oluşturmaz (dev seçim yarım kilitlenmesin) */
export const LOCK_MAX = 256;
/** Gelen tek varlık iletisinin üst sınırı (bayt) */
export const MAX_STATE_BYTES = 32 * 1024;
/** Bellekte izlenen en çok uzak eş (aşan yeni eşler yok sayılır) */
export const MAX_PEERS = 64;
export const NAME_MAX = 40;
export const CMD_MAX = 32;
export const SPACE_MAX = 128;
const COORD_MAX = 1e15;

const UID_RE = /^[0-9A-Za-z_-]{1,64}$/;
const PEER_RE = /^[0-9a-f]{16}$/;
const CTRL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;
const validUid = (s) => typeof s === 'string' && UID_RE.test(s);
const validPeer = (s) => typeof s === 'string' && PEER_RE.test(s);
const fin = (v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= COORD_MAX;

export class PresenceError extends Error {
  constructor(message) { super(message); this.name = 'PresenceError'; }
}

/** Kısa ve görünür metin: denetim / yön karakterleri atılır, kırpılır */
export function cleanText(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.replace(CTRL_RE, '').trim().slice(0, max);
  return s || null;
}

/** Boş varlık durumu (bütün alanlar) */
export function emptyState() {
  return { name: null, cursor: null, space: '', sel: null, cmd: null, view: null, locks: [], follow: null };
}

function cleanBox(b) {
  if (!Array.isArray(b) || b.length !== 4 || !b.every(fin)) return null;
  const [x0, y0, x1, y1] = b;
  return x0 <= x1 && y0 <= y1 ? [x0, y0, x1, y1] : null;
}

/** Seçim özeti: {uids: [...]} ya da {n, bbox} */
function cleanSel(s) {
  if (!s || typeof s !== 'object') return null;
  if (Array.isArray(s.uids)) {
    const u = [...new Set(s.uids.filter(validUid))].slice(0, SEL_UID_MAX);
    return u.length ? { uids: u } : null;
  }
  const n = Number.isSafeInteger(s.n) && s.n > 0 ? s.n : 0;
  const bbox = cleanBox(s.bbox);
  return n && bbox ? { n, bbox } : null;
}

function cleanLocks(l) {
  if (!Array.isArray(l)) return [];
  const out = [], seen = new Set();
  for (const p of l) {
    if (!Array.isArray(p) || p.length !== 2 || !validUid(p[0]) || !Number.isSafeInteger(p[1]) || p[1] < 0 || seen.has(p[0])) continue;
    seen.add(p[0]); out.push([p[0], p[1]]);
    if (out.length >= LOCK_MAX) break;
  }
  return out;
}

/**
 * Varlık durumunu doğrular ve normalleştirir (gelen ve giden iletiler için aynı kural). Bilinmeyen alanlar atılır.
 * Geçersiz alan boşa düşer; ileti reddedilmez (eski/yeni sürüm uyumu).
 */
export function sanitizeState(raw) {
  const s = emptyState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return s;
  s.name = cleanText(raw.name, NAME_MAX);
  s.cursor = Array.isArray(raw.cursor) && raw.cursor.length === 2 && raw.cursor.every(fin) ? [raw.cursor[0], raw.cursor[1]] : null;
  s.space = cleanText(raw.space, SPACE_MAX) || '';
  s.sel = cleanSel(raw.sel);
  s.cmd = cleanText(raw.cmd, CMD_MAX);
  const v = raw.view;
  s.view = Array.isArray(v) && v.length === 4 && v.every(fin) && v[2] > 0 && v[3] > 0 ? [v[0], v[1], v[2], v[3]] : null;
  s.locks = cleanLocks(raw.locks);
  s.follow = validPeer(raw.follow) ? raw.follow : null;
  return s;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

/** Varlık iletisini kodlar */
export function encodePresence({ clock, lamport, state }) {
  return enc.encode(JSON.stringify({ v: PRESENCE_VERSION, c: clock, l: lamport, s: state == null ? null : sanitizeState(state) }));
}

/** Varlık iletisini çözer ve doğrular; bozuksa PresenceError */
export function decodePresence(bytes) {
  if (!(bytes instanceof Uint8Array)) throw new PresenceError(t('Varlık bilgisi: ileti ikili olmalı'));
  if (bytes.length > MAX_STATE_BYTES) throw new PresenceError(t('Varlık bilgisi: ileti çok büyük'));
  let m;
  try { m = JSON.parse(dec.decode(bytes)); } catch { throw new PresenceError(t('Varlık bilgisi: bozuk ileti')); }
  if (!m || typeof m !== 'object' || m.v !== PRESENCE_VERSION || !Number.isSafeInteger(m.c) || m.c < 0 || !Number.isSafeInteger(m.l) || m.l < 0) {
    throw new PresenceError(t('Varlık bilgisi: bozuk ileti'));
  }
  return { clock: m.c, lamport: m.l, state: m.s == null ? null : sanitizeState(m.s) };
}

/**
 * Seçim özeti. entries: [{uid, bbox?}]. max'tan az ya da eşit UID varsa UID listesi, yoksa yalnız birleşik sınırlayıcı
 * kutu ve adet döner (binlerce UID ağdan gönderilmez). Sınırlayıcı kutu bilinmiyorsa null.
 */
export function summarizeSelection(entries, { max = SEL_UID_MAX } = {}) {
  const list = (entries || []).filter((e) => e && validUid(e.uid));
  if (!list.length) return null;
  if (list.length <= max) return { uids: list.map((e) => e.uid) };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const { bbox: b } of list) {
    if (!b || !b.every?.(fin)) continue;
    if (b[0] < x0) x0 = b[0]; if (b[1] < y0) y0 = b[1]; if (b[2] > x1) x1 = b[2]; if (b[3] > y1) y1 = b[3];
  }
  return x0 <= x1 && y0 <= y1 ? { n: list.length, bbox: [x0, y0, x1, y1] } : null;
}

/** Eş kimliğinden kısa takma ad kodu (4 büyük onaltılık hane). Bütün eşlerde aynıdır; kişiyi belirtmez. */
export function pseudonymCode(peerId) {
  return validPeer(peerId) ? peerId.slice(0, 4).toUpperCase() : '????';
}

/** Eş rengi: eş kimliğinden belirlenimci, koyu ve açık temada okunur 12 renkli palet */
export const PEER_COLORS = Object.freeze(['#e6194b', '#3cb44b', '#4363d8', '#f58231', '#911eb4', '#42d4f4', '#f032e6', '#9a6324', '#469990', '#bfef45', '#dcbeff', '#ffd8b1']);
export function peerColor(peerId) {
  let h = 2166136261;
  for (const ch of String(peerId)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return PEER_COLORS[h % PEER_COLORS.length];
}

/** İki kilit talebini karşılaştırır: küçük olan kazanır */
export function lockBefore(a, b) {
  return a.since !== b.since ? a.since < b.since : a.peer < b.peer;
}

const clampHz = (hz) => Math.min(MAX_HZ, Math.max(MIN_HZ, Number.isFinite(hz) ? hz : DEFAULT_HZ));

/**
 * Varlık durumu yöneticisi.
 *   peerId   bu eşin kimliği (sağlayıcının peerId'si)
 *   send     (bytes) → void  yayın işlevi (ör. provider.sendAwareness)
 *   hz       yayın hızı üst sınırı, [10, 20] aralığına kıstırılır (varsayılan 15)
 *   timeout  eş zaman aşımı, ms (varsayılan 30 000); durum timeout/2'de bir yenilenir
 *   now, timers  sınama için saat ve {setTimeout, clearTimeout, setInterval, clearInterval}
 * Dönüş: {peerId, hz, interval, setLocal, getLocal, setName, claimLocks, releaseLocks, receive, removePeer, sweep, peers,
 *         get, lockTable, lockedByOthers, contested, flush, on, stats, destroy}
 * Olay 'change': {added: [eş], updated: [eş], removed: [eş]}
 */
export function createPresence({ peerId, send, hz = DEFAULT_HZ, timeout = DEFAULT_TIMEOUT, now = () => Date.now(), timers = globalThis } = {}) {
  if (!validPeer(peerId)) throw new TypeError(t('Ortak çalışma: geçersiz eş kimliği'));
  if (typeof send !== 'function') throw new TypeError(t('Varlık bilgisi: gönderim işlevi gerekli'));
  const rate = clampHz(hz);
  const interval = Math.ceil(1000 / rate);
  const renewEvery = Math.max(interval, Math.floor(timeout / 2));
  let local = emptyState();
  let clock = 0, lamport = 0, lastSent = -Infinity, pending = null, closed = false, dirty = false;
  const states = new Map();   // eş → {clock, state, lastSeen}
  const lastClock = new Map(); // ayrılan / düşen eşlerin son saati (gecikmiş eski iletiyi atmak için; yalnız bellekte)
  const listeners = new Set();
  const stats = { sent: 0, received: 0, rejected: 0, stale: 0, dropped: 0 };

  const emit = (ch) => {
    if (!ch.added.length && !ch.updated.length && !ch.removed.length) return;
    for (const cb of listeners) { try { cb(ch); } catch { /* dinleyici hatası durumu bozmaz */ } }
  };

  function doSend(state = local) {
    if (pending != null) { try { timers.clearTimeout(pending); } catch { /* yok say */ } pending = null; }
    dirty = false;
    lastSent = now();
    clock++;
    stats.sent++;
    try { send(encodePresence({ clock, lamport, state })); } catch { /* aktarım hatası sağlayıcıda raporlanır */ }
  }

  /** Hız sınırlı yayın: aralık dolduysa hemen, dolmadıysa aralık sonunda tek ileti (birleştirme) */
  function schedule() {
    if (closed) return;
    dirty = true;
    const wait = lastSent + interval - now();
    if (wait <= 0 && pending == null) { doSend(); return; }
    if (pending == null) {
      pending = timers.setTimeout(() => { pending = null; if (!closed && dirty) doSend(); }, Math.max(0, wait));
      pending?.unref?.();
    }
  }

  function drop(peer, reason) {
    const st = states.get(peer);
    if (!st) return false;
    states.delete(peer);
    rememberClock(peer, st.clock);
    if (reason === 'timeout') stats.dropped++;
    return true;
  }
  function rememberClock(peer, c) {
    lastClock.set(peer, Math.max(c, lastClock.get(peer) ?? -1));
    if (lastClock.size > MAX_PEERS * 4) lastClock.delete(lastClock.keys().next().value);
  }

  /** timeout boyunca sesi çıkmayan eşleri düşürür */
  function sweep() {
    const lim = now() - timeout;
    const removed = [];
    for (const [peer, st] of [...states]) if (st.lastSeen < lim && drop(peer, 'timeout')) removed.push(peer);
    emit({ added: [], updated: [], removed });
    return removed;
  }

  let tick = null;
  if (typeof timers?.setInterval === 'function') {
    tick = timers.setInterval(() => { if (closed) return; sweep(); if (now() - lastSent >= renewEvery - interval) doSend(); }, renewEvery);
    tick?.unref?.();
  }

  const api = {
    peerId, hz: rate, interval, timeout, stats,
    /** Yerel durumu değiştirir (yalnız verilen alanlar) ve hız sınırlı yayınlar. Alanlar sanitizeState kurallarıyla temizlenir. */
    setLocal(patch = {}) {
      if (closed) return local;
      const next = sanitizeState({ ...local, ...patch });
      if (JSON.stringify(next) === JSON.stringify(local)) return local;
      local = next;
      schedule();
      return local;
    },
    getLocal: () => sanitizeState(local),
    /** Görünen ad (yalnız bu oturumun belleğinde; null → takma ad) */
    setName(name) { return api.setLocal({ name: cleanText(name, NAME_MAX) }).name; },
    /**
     * Yumuşak kilit talebi: verilen UID'ler kilitlenir, listede olmayanlar bırakılır. Zaten tutulan UID'nin since'i
     * korunur; yeni UID ++Lamport alır. LOCK_MAX'ı aşan talep hiç kilit oluşturmaz. Dönüş: {claimed, tooMany}
     */
    claimLocks(uids) {
      const want = [...new Set((uids || []).filter(validUid))];
      if (want.length > LOCK_MAX) { api.setLocal({ locks: [] }); return { claimed: 0, tooMany: true }; }
      const held = new Map(local.locks);
      const locks = want.map((u) => [u, held.has(u) ? held.get(u) : ++lamport]);
      api.setLocal({ locks });
      return { claimed: locks.length, tooMany: false };
    },
    releaseLocks() { if (local.locks.length) api.setLocal({ locks: [] }); },
    /** Uzak eşin iletisini işler. peer: sağlayıcının doğruladığı gönderen. Dönüş: true → durum değişti */
    receive(bytes, peer) {
      if (closed || !validPeer(peer) || peer === peerId) return false;
      let m;
      try { m = decodePresence(bytes); } catch { stats.rejected++; return false; }
      stats.received++;
      if (m.lamport > lamport) lamport = m.lamport;
      const cur = states.get(peer);
      const known = cur ? cur.clock : (lastClock.get(peer) ?? -1);
      if (m.clock <= known) { stats.stale++; if (cur) cur.lastSeen = now(); return false; }
      if (m.state == null) {
        rememberClock(peer, m.clock);
        const had = drop(peer, 'bye');
        emit({ added: [], updated: [], removed: had ? [peer] : [] });
        return had;
      }
      if (!cur && states.size >= MAX_PEERS) { stats.rejected++; return false; }
      states.set(peer, { clock: m.clock, state: m.state, lastSeen: now() });
      emit({ added: cur ? [] : [peer], updated: cur ? [peer] : [], removed: [] });
      return true;
    },
    /** Sağlayıcı eşin ayrıldığını bildirdi (BYE / sağlayıcı zaman aşımı) */
    removePeer(peer) { const had = drop(peer, 'leave'); emit({ added: [], updated: [], removed: had ? [peer] : [] }); return had; },
    sweep,
    /** Uzak eşler: [{peer, state, lastSeen, code, color}] (eş kimliğine göre sıralı) */
    peers() {
      sweep();
      return [...states].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([peer, st]) => ({ peer, state: st.state, lastSeen: st.lastSeen, code: pseudonymCode(peer), color: peerColor(peer) }));
    },
    get(peer) { const st = states.get(peer); return st ? st.state : null; },
    /** Yumuşak kilit tablosu (kendimiz dahil): Map uid → {peer, since, contenders} */
    lockTable() {
      const table = new Map();
      const add = (peer, uid, since) => {
        const cand = { peer, since }, cur = table.get(uid);
        if (!cur) table.set(uid, { ...cand, contenders: 1 });
        else table.set(uid, { ...(lockBefore(cand, cur) ? cand : cur), contenders: cur.contenders + 1 });
      };
      for (const [uid, since] of local.locks) add(peerId, uid, since);
      for (const [peer, st] of states) for (const [uid, since] of st.state.locks) add(peer, uid, since);
      return table;
    },
    /** Verilen UID'lerden başka bir eşin (kazanan olarak) kilitlediği olanlar: [{uid, peer}] */
    lockedByOthers(uids) {
      const table = api.lockTable(), out = [];
      for (const u of uids || []) { const l = table.get(u); if (l && l.peer !== peerId) out.push({ uid: u, peer: l.peer }); }
      return out;
    },
    /** Birden çok eşin talep ettiği UID'ler */
    contested() { return [...api.lockTable()].filter(([, l]) => l.contenders > 1).map(([uid, l]) => ({ uid, ...l })); },
    /** Durumu değişmese de yeniden duyurur (ör. yeni eş katıldı) — hız sınırına uyar: aralık dolmadıysa aralık sonunda */
    flush() { if (!closed) schedule(); },
    on(name, cb) { if (name !== 'change') return () => {}; listeners.add(cb); return () => listeners.delete(cb); },
    /** Ayrılma iletisi gönderir ve bütün durumu (adlar dahil) bellekten siler */
    destroy() {
      if (closed) return;
      doSend(null);
      closed = true;
      if (pending != null) { try { timers.clearTimeout(pending); } catch { /* yok say */ } pending = null; }
      if (tick != null) { try { timers.clearInterval(tick); } catch { /* yok say */ } tick = null; }
      const removed = [...states.keys()];
      states.clear(); lastClock.clear();
      local = emptyState();
      emit({ added: [], updated: [], removed });
      listeners.clear();
    },
    get closed() { return closed; },
  };
  return api;
}

/**
 * Varlık yöneticisini eşitleme sağlayıcısına bağlar (createSyncProvider): AWARENESS çerçeveleri, eş ayrılması ve katılımı.
 * Yeni eş katılınca durumumuz hemen bir kez duyurulur (o eş imleçleri beklemeden görsün). Dönüş: presence (+ detach()).
 */
export function connectPresence(provider, opts = {}) {
  if (!provider || typeof provider.sendAwareness !== 'function' || typeof provider.on !== 'function') throw new TypeError(t('Varlık bilgisi: geçersiz eşitleme sağlayıcısı'));
  const presence = createPresence({ ...opts, peerId: provider.peerId, send: (b) => { provider.sendAwareness(b); } });
  const offs = [
    provider.on('awareness', (bytes, peer) => presence.receive(bytes, peer)),
    provider.on('peer', ({ peer, kind }) => { if (kind === 'leave') presence.removePeer(peer); else if (kind === 'join') presence.flush(); }),
  ];
  const destroy = presence.destroy;
  presence.detach = () => { for (const off of offs) { try { off?.(); } catch { /* yok say */ } } destroy(); };
  presence.destroy = presence.detach;
  presence.flush();
  return presence;
}
