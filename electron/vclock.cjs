// VoltCAD dosya kilidi (checkout) — Electron ana süreç tarafı, DOM'suz ve test edilebilir.
// Fikir: AutoCAD'in çizimin yanına yazdığı .dwl/.dwl2 "kim açtı" dosyaları (yalnız fikir; kod alınmadı).
// Kilit dosyası: <çizim>.<uzantı>.vclock — ör. "pano.dxf" → "pano.dxf.vclock". İçerik tek satır JSON:
//   {"app":"VoltCAD","v":1,"user":"emre","machine":"OFIS-PC","pid":1234,"session":"…","file":"pano.dxf",
//    "opened":"2026-11-28T10:00:00.000Z","beat":"2026-11-28T10:05:00.000Z"}
// "beat" kilit sahibi açık kaldıkça periyodik yenilenir (kalp atışı); bayat kilit buradan anlaşılır.
// fs bağımlılık olarak verilir (testlerde gerçek geçici klasör kullanılır).
'use strict';
const path = require('node:path');

const LOCK_EXT = '.vclock';
const LOCKABLE = /\.(dwg|dxf|vcad)$/i;
const STALE_MS = 30 * 60 * 1000;     // kalp atışı 30 dk'dan eskiyse kilit bayattır (başka makine)
const BEAT_MS = 5 * 60 * 1000;       // sahibi 5 dk'da bir yeniler
const MAX_LOCK_BYTES = 64 * 1024;    // daha büyük "kilit" dosyası okunmaz (bozuk sayılır)

/** Kilitlenebilir çizim yolu mu (yalnız DWG/DXF/VCAD; boş, NUL içeren ya da kilit dosyasının kendisi değil) */
function isLockable(p) {
  return typeof p === 'string' && p.length > 4 && p.length < 4096 && !p.includes('\0') && LOCKABLE.test(p);
}
const lockPathFor = (p) => p + LOCK_EXT;

/** Bu sürecin kimliği. session her uygulama açılışında yenidir; "bu kilit benim mi" sorusunun tek ölçüsü. */
function identity({ user, machine, pid, session, app } = {}) {
  return {
    user: String(user || 'bilinmeyen').slice(0, 128), machine: String(machine || 'bilinmeyen').slice(0, 128),
    pid: Number.isInteger(pid) ? pid : 0, session: String(session || Math.random().toString(36).slice(2)), app: String(app || 'VoltCAD').slice(0, 64),
  };
}

function makeInfo(me, filePath, now = Date.now(), opened = null) {
  const iso = new Date(now).toISOString();
  return { app: me.app || 'VoltCAD', v: 1, user: me.user, machine: me.machine, pid: me.pid, session: me.session, file: path.basename(String(filePath || '')), opened: opened || iso, beat: iso };
}
const serialize = (info) => JSON.stringify(info) + '\n';

/** Kilit metnini çözer. Boş/bozuk metin → {corrupt:true}; yalnız beklenen alanlar alınır (sınırlı uzunlukta). */
function parse(text) {
  if (text == null) return null;
  const s = String(text).replace(/^﻿/, '').trim();
  if (!s) return { corrupt: true };
  let o;
  try { o = JSON.parse(s); } catch { return { corrupt: true }; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return { corrupt: true };
  const str = (v, n = 256) => (typeof v === 'string' ? v.slice(0, n) : '');
  const out = {
    app: str(o.app, 64), v: Number(o.v) || 1, user: str(o.user), machine: str(o.machine), pid: Number.isInteger(o.pid) ? o.pid : 0,
    session: str(o.session), file: str(o.file, 1024), opened: str(o.opened, 64), beat: str(o.beat, 64) || str(o.opened, 64),
  };
  if (!out.session && !out.user && !out.machine) return { corrupt: true };
  return out;
}

/**
 * Diskteki kilidi okur: dosya yoksa null; içerik bozuksa {corrupt:true};
 * dosya var ama şu an okunamıyorsa (EBUSY, EACCES, ağ zaman aşımı…) {unreadable:true, error}. Okunamayan kilit
 * bayat DEĞİLDİR: sahibi yaşıyor olabilir (kendi kilidimiz de olabilir) — bkz. classify ve refresh.
 */
function readLock(fsx, lockPath) {
  let st;
  try { st = fsx.statSync(lockPath); } catch (e) { return e && e.code === 'ENOENT' ? null : { unreadable: true, error: (e && e.code) || 'EIO' }; }
  if (!st.isFile() || st.size > MAX_LOCK_BYTES) return { corrupt: true };
  try { return parse(fsx.readFileSync(lockPath, 'utf8')); } catch (e) { return e && e.code === 'ENOENT' ? null : { unreadable: true, error: (e && e.code) || 'EIO' }; }
}

const sameText = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
/** process.kill(pid, 0): süreç var mı (EPERM: var ama başka kullanıcının) */
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e && e.code === 'EPERM'; }
}

/**
 * Kalp atışı gözlemi: aynı oturumun "beat" değeri iki okuma arasında değiştiyse sahibi çalışıyordur — saati bizimkinden
 * ne kadar geride olursa olsun. seen: Map (çizim + oturum → {beat, changedAt}); ana süreç bunu süreç boyunca saklar.
 * changedAt BİZİM saatimizle tutulur; son değişiklik staleMs'den yeniyse true (sonra sahibi çökerse yine bayatlar).
 */
function noteBeat(seen, info, now = Date.now(), staleMs = STALE_MS, key = '') {
  if (!seen || !info || !info.session || !info.beat) return false;
  const k = `${String(key || info.file || '').toLowerCase()}|${info.session}`; // her çizimin kilidi ayrı atar
  const prev = seen.get(k);
  const changedAt = prev && prev.beat !== info.beat ? now : prev ? prev.changedAt : 0;
  seen.delete(k); // en yeni sona (sınırlı boy: en eskiler atılır)
  seen.set(k, { beat: info.beat, changedAt });
  while (seen.size > 256) seen.delete(seen.keys().next().value);
  return changedAt > 0 && now - changedAt <= staleMs;
}

/**
 * Kilidin bizim açımızdan durumu:
 *   none    kilit yok
 *   mine    bu oturumun kilidi
 *   foreign başkasının geçerli kilidi (okunamayan kilit de: sahibi yaşıyor olabilir — reason 'okunamıyor')
 *   stale   bayat: içerik bozuk, aynı makinede sahibi süreç kapanmış, ya da kalp atışı staleMs'den eski
 *           (saat farkı: kalp atışının ilerlediği gözlendiyse — opts.seen — yaşı ne olursa olsun geçerli sayılır)
 * own: kilit aynı kullanıcı + aynı makineden (ör. çöken önceki oturum) — arayüz bunu sormadan devralabilir.
 */
function classify(info, me, { now = Date.now(), staleMs = STALE_MS, alive = pidAlive, seen = null, key = '' } = {}) {
  if (!info) return { state: 'none' };
  if (info.unreadable) return { state: 'foreign', reason: 'okunamıyor', own: false, error: info.error };
  if (info.corrupt) return { state: 'stale', reason: 'bozuk', own: false };
  const own = sameText(info.user, me.user) && sameText(info.machine, me.machine);
  if (info.session && info.session === me.session) return { state: 'mine', own: true };
  const t = Date.parse(info.beat || info.opened);
  if (!Number.isFinite(t)) return { state: 'stale', reason: 'bozuk', own };
  if (sameText(info.machine, me.machine) && info.pid > 0 && !alive(info.pid)) return { state: 'stale', reason: 'süreç kapalı', own };
  const beating = noteBeat(seen, info, now, staleMs, key);
  if (now - t > staleMs && !beating) return { state: 'stale', reason: 'zaman aşımı', own, ageMs: now - t };
  return { state: 'foreign', own, ageMs: Math.max(0, now - t) };
}

/** Geçici dosya + yeniden adlandırma ile (yarım yazılmış kilit okunmasın) üzerine yazar */
function writeAtomic(fsx, file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    fsx.writeFileSync(tmp, text);
    fsx.renameSync(tmp, file);
  } catch (e) {
    try { fsx.unlinkSync(tmp); } catch { /* yok */ }
    fsx.writeFileSync(file, text); // ör. ağ sürücüsünde rename reddedildi
  }
}

/**
 * Kilidi almaya çalışır. Başkasının (veya bayat) kilidi varsa force olmadan DOKUNMAZ, {status:'locked'} döner.
 * Dönüş: {status:'acquired'|'locked'|'error', lockPath, info, state?, reason?, own?, tookOver?, again?, error?}
 */
function acquire(fsx, filePath, me, opts = {}) {
  const now = opts.now ?? Date.now();
  const lockPath = lockPathFor(filePath);
  const info = makeInfo(me, filePath, now);
  try {
    fsx.writeFileSync(lockPath, serialize(info), { flag: 'wx' }); // atomik "yoksa oluştur"
    return { status: 'acquired', lockPath, info };
  } catch (e) {
    if (!e || e.code !== 'EEXIST') return { status: 'error', lockPath, error: (e && (e.code || e.message)) || 'hata' };
  }
  const cur = readLock(fsx, lockPath);
  const c = classify(cur, me, opts);
  if (c.state === 'none') { // arada silindi: yeniden dene (sınırlı)
    if ((opts._retry || 0) >= 3) return { status: 'error', lockPath, error: 'EBUSY' };
    return acquire(fsx, filePath, me, { ...opts, _retry: (opts._retry || 0) + 1 });
  }
  if (c.state === 'mine') {
    const again = makeInfo(me, filePath, now, cur.opened || null);
    try { writeAtomic(fsx, lockPath, serialize(again)); } catch (e) { return { status: 'error', lockPath, error: e.code || e.message }; }
    return { status: 'acquired', lockPath, info: again, again: true };
  }
  if (!opts.force) return { status: 'locked', lockPath, info: cur, state: c.state, reason: c.reason, own: !!c.own };
  try { writeAtomic(fsx, lockPath, serialize(info)); } catch (e) { return { status: 'error', lockPath, error: e.code || e.message }; }
  return { status: 'acquired', lockPath, info, tookOver: cur, tookOverState: c.state };
}

/** Yalnız bu oturumun kilidini siler (başkasının kilidine asla dokunmaz). true: silindi */
function release(fsx, filePath, me) {
  const lockPath = lockPathFor(filePath);
  const cur = readLock(fsx, lockPath);
  if (!cur || cur.corrupt || cur.unreadable || cur.session !== me.session) return false;
  try { fsx.unlinkSync(lockPath); return true; } catch { return false; }
}

/**
 * Kalp atışı: kilit bizimse beat yenilenir; silinmişse yeniden oluşturulur; başkası devraldıysa ya da içerik bozulduysa
 * 'lost'. Kilit dosyası geçici olarak okunamıyorsa (EBUSY, EACCES, ağ kesintisi) 'error': kilit bizde sayılır,
 * bir sonraki atışta yeniden denenir (yanlış "kilit kaybedildi" sorusu ve çıkışta silinmeyen kilit olmasın).
 */
function refresh(fsx, filePath, me, now = Date.now(), _retry = 0) {
  const lockPath = lockPathFor(filePath);
  const cur = readLock(fsx, lockPath);
  if (!cur) {
    try { fsx.writeFileSync(lockPath, serialize(makeInfo(me, filePath, now)), { flag: 'wx' }); return { status: 'recreated' }; } catch (e) {
      if (e && e.code === 'EEXIST' && _retry < 3) return refresh(fsx, filePath, me, now, _retry + 1);
      return { status: 'error', error: e && (e.code || e.message) };
    }
  }
  if (cur.unreadable) return { status: 'error', error: cur.error };
  if (cur.corrupt || cur.session !== me.session) return { status: 'lost', info: cur.corrupt ? null : cur };
  try { writeAtomic(fsx, lockPath, serialize(makeInfo(me, filePath, now, cur.opened || null))); } catch (e) { return { status: 'error', error: e.code || e.message }; }
  return { status: 'ok' };
}

const pad = (n) => String(n).padStart(2, '0');
/** Yerel saatle "28.11.2026 14:05" */
function stamp(t) {
  const d = new Date(typeof t === 'string' ? Date.parse(t) : t);
  if (!Number.isFinite(d.getTime())) return '?';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
/** Süre: "3 dk", "2 sa 5 dk", "4 gün" */
function age(ms) {
  if (!Number.isFinite(ms) || ms < 0) return '';
  const m = Math.floor(ms / 60000);
  if (m < 1) return '1 dk\'dan az';
  if (m < 60) return `${m} dk`;
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? `${h} sa ${m % 60} dk` : `${h} sa`;
  return `${Math.floor(h / 24)} gün`;
}
/** Kullanıcıya gösterilen tek satır: "emre (OFIS-PC) — 28.11.2026 14:05'ten beri, son etkinlik 3 dk önce" */
function describe(info, now = Date.now()) {
  if (!info) return 'Kilit yok';
  if (info.unreadable) return `Kilit dosyası şu an okunamıyor (${info.error || 'erişim hatası'}) — dosya başkasında açık olabilir`;
  if (info.corrupt) return 'Okunamayan (bozuk) kilit dosyası';
  const who = `${info.user || 'bilinmeyen kullanıcı'} (${info.machine || 'bilinmeyen makine'})`;
  const since = info.opened ? ` — ${stamp(info.opened)} tarihinden beri` : '';
  const b = Date.parse(info.beat);
  const last = Number.isFinite(b) ? `, son etkinlik ${age(now - b)} önce` : '';
  return who + since + last;
}

const statOf = (st) => (st ? { mtimeMs: Math.round(st.mtimeMs), size: st.size } : null);
/** Dosya durumu (değişiklik tarihi + boyut) aynı mı; ikisi de null ise aynıdır */
function sameStat(a, b) {
  if (!a || !b) return !a && !b;
  return a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 1;
}

module.exports = {
  LOCK_EXT, LOCKABLE, STALE_MS, BEAT_MS, isLockable, lockPathFor, identity, makeInfo, serialize, parse, readLock, pidAlive,
  classify, noteBeat, acquire, release, refresh, describe, stamp, age, statOf, sameStat, writeAtomic,
};
