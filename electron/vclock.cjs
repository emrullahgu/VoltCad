// VoltCAD dosya kilidi (checkout) — Electron ana süreç tarafı, DOM'suz ve test edilebilir.
// Fikir: AutoCAD'in çizimin yanına yazdığı .dwl/.dwl2 "kim açtı" dosyaları (yalnız fikir; kod alınmadı).
// Kilit dosyası: <çizim>.<uzantı>.vclock — ör. "pano.dxf" → "pano.dxf.vclock". İçerik tek satır JSON:
//   {"app":"VoltCAD","v":1,"user":"emre","machine":"OFIS-PC","pid":1234,"session":"…","file":"pano.dxf",
//    "opened":"2026-11-28T10:00:00.000Z","beat":"2026-11-28T10:05:00.000Z"}
// "beat" kilit sahibi açık kaldıkça periyodik yenilenir (kalp atışı); bayat kilit buradan anlaşılır.
// fs bağımlılık olarak verilir (testlerde gerçek geçici klasör kullanılır).
'use strict';
const path = require('node:path');
const { t } = require('./i18n.cjs'); // describe()/age() metinleri (çıkarıcı işareti: from 'i18n')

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
/** process.kill(pid, 0): süreç var mı. POSIX'te EPERM = süreç var ama başka kullanıcının (canlı); ESRCH = yok. Windows'ta da aynı kodlar. */
function pidAlive(pid, seenAt) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  // seenAt: sahibinin son izi. Bilgisayar ondan sonra açıldıysa süreç yoktur; numarası başka bir programa verilmiş olabilir
  if (Number.isFinite(seenAt) && seenAt < Date.now() - require('node:os').uptime() * 1000 - 5000) return false;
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
  if (sameText(info.machine, me.machine) && info.pid > 0 && !alive(info.pid, own ? t : undefined)) return { state: 'stale', reason: 'süreç kapalı', own };
  const beating = noteBeat(seen, info, now, staleMs, key);
  if (now - t > staleMs && !beating) return { state: 'stale', reason: 'zaman aşımı', own, ageMs: now - t };
  return { state: 'foreign', own, ageMs: Math.max(0, now - t) };
}

const errCode = (e) => (e && (e.code || e.message)) || 'hata';
/** Eşzamanlı (senkron) kısa bekleme — ana süreçte yalnız milisaniyelik yarış pencerelerinde kullanılır */
function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* yok */ } }

/**
 * Geçici dosya + yeniden adlandırma ile (yarım yazılmış kilit okunmasın) üzerine yazar. Geçici dosya "wx" ile
 * (yalnız yoksa) oluşturulur; yeniden adlandırma dizin girdisini değiştirir, var olan kilit bir bağlantı (symlink) olsa
 * bile hedefini İZLEMEZ. Yeniden adlandırma başarısız olursa doğrudan yazmaya düşülmez (bağlantı izlenip başka dosya
 * ezilebilirdi, yazım da atomik olmazdı): kısa geçici hatalar (EPERM/EBUSY/EACCES — ör. virüs tarayıcısı) birkaç kez
 * yeniden denenir, sonra hata fırlatılır (çağıran {status:'error'} döndürür). macOS/Linux'ta rename(2) var olan hedefin
 * üzerine atomik yazar ve bu hatalar genelde kalıcıdır (salt okunur klasör): birkaç kısa denemeden sonra yine hata verilir.
 */
function writeAtomic(fsx, file, text) {
  const tail = `.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`;
  const tmp = Buffer.byteLength(path.basename(file) + tail) <= 255 ? file + tail : path.join(path.dirname(file), tail); // çok uzun çizim adı
  let ours = true;
  try {
    // "wx" EEXIST dışında (ENOSPC, EIO, ağ kesintisi…) başarısız olursa dosya oluşmuş olabilir; rastgele adlı geçici dosya
    // yalnız EEXIST'te başkasınındır — o durumda silinmez, diğer her hatada aşağıda silinir
    try { fsx.writeFileSync(tmp, text, { flag: 'wx' }); } catch (e) { if (e && e.code === 'EEXIST') ours = false; throw e; }
    for (let i = 0; ; i++) {
      try { fsx.renameSync(tmp, file); return; } catch (e) {
        if (i >= 3 || !e || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        sleepSync(20 * (i + 1));
      }
    }
  } catch (e) {
    if (ours) { try { fsx.unlinkSync(tmp); } catch { /* yok */ } }
    throw e;
  }
}

// ---------- Kilit üzerinde süreçler arası kısa karşılıklı dışlama ----------
// Kilit dosyasını okuyup sonra ayrı bir işlemle değiştiren/silen her şey (devralma, yeniden alma, kalp atışı, bırakma,
// korumalı kaydetme) aynı çizimin "<çizim>.vclock.lck" dosyasını "wx" ile (atomik "yoksa oluştur") alarak sıraya girer;
// böylece okuma ile değişiklik arasına başka bir VoltCAD süreci giremez (Windows/macOS/Linux'ta aynı). Kilit işlemlerinde
// dosya milisaniyeler, korumalı kaydetmede çizim yazılırken (büyük dosya / ağ sürücüsünde saniyeler) tutulur; kullanıcıya
// soru sorulurken TUTULMAZ. Çökmüş sahipten kalan dışlama dosyası kırılır: aynı makinede sahibi süreç kapalıysa hemen;
// değişiklik tarihi MUTEX_MTIME_STALE_MS'den eskiyse ilk görüşte; aynı belirteç MUTEX_STALE_MS boyunca (kendi saatimizle,
// çağrılar arasında da) değişmeden görüldüyse.
const MUTEX_EXT = '.lck';
const MUTEX_WAIT_MS = 2000;   // meşgulse en çok bu kadar beklenir, sonra 'EBUSY'
const MUTEX_STALE_MS = 60000; // aynı belirteçle bu kadar süre (KENDİ saatimizle) değişmeden görülen dışlama çökmüş sahibindir
const MUTEX_MTIME_STALE_MS = 5 * 60 * 1000; // değişiklik tarihi bundan eskiyse bayat (makineler arası saat farkı payıyla)
const MUTEX_DENIED_MS = 250;  // "wx" EPERM/EACCES/EBUSY (Windows: silinmek üzere olan dosya) bu kadar yeniden denenir
const mutexPathFor = (p) => lockPathFor(p) + MUTEX_EXT;
const mutexSeen = new Map();  // mutex yolu → {token, since}: saat farkından etkilenmeyen bayatlık gözlemi
const HOST = (() => { try { return require('node:os').hostname(); } catch { return ''; } })();

/** Belirteç bu makinedeki, artık çalışmayan bir sürecin mi ("pid.rastgele.zaman@makine") */
function mutexOwnerDead(token, alive) {
  const m = /^(\d+)\.[0-9a-z]+\.(\d+)@(.+)$/.exec(String(token || ''));
  return !!m && !!HOST && sameText(m[3], HOST) && !alive(Number(m[1]), Number(m[2]));
}

function tryBreakMutex(fsx, mp, token) {
  const aside = `${mp}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.old`;
  try { fsx.renameSync(mp, aside); } catch { return; } // başkası kırdı ya da sahibi bıraktı
  let got = null;
  try { got = fsx.readFileSync(aside, 'utf8'); } catch { /* yok (ör. hedefi olmayan bağlantı) */ }
  // arada sahibi bırakıp başkası yenisini aldıysa onunkini geri koy ("yoksa oluştur" anlamında: link var olanı ezmez)
  // Sabit bağlantı desteklemeyen dosya sistemlerinde (FAT/exFAT USB bellek, bazı SMB/NFS bağlamaları — macOS/Linux'ta
  // EPERM/ENOTSUP/ENOSYS/EXDEV) aynı içerik "wx" ile (yine yalnız yoksa) yeniden yazılır: sahibi bırakırken içeriği
  // karşılaştırdığından kendi dışlamasını tanır.
  if (got !== token) {
    try { fsx.linkSync(aside, mp); } catch (e) {
      if (got != null && !(e && e.code === 'EEXIST')) { try { fsx.writeFileSync(mp, got, { flag: 'wx' }); } catch { /* yok */ } }
    }
  }
  try { fsx.unlinkSync(aside); } catch { /* yok */ }
}

/**
 * fn'i çizimin karşılıklı dışlama dosyası tutulurken çalıştırır. Dönüş {ok:true, value} | {ok:false, error}.
 * fn istisna fırlatırsa dışlama bırakılır ve istisna yukarı iletilir. Hiçbir yol beklemesiz dönmez: en çok waitMs sonra
 * 'EBUSY' (ör. okunamayan ya da hedefi olmayan bağlantı olan .lck sonsuz döngüye sokmaz).
 */
function withMutex(fsx, filePath, fn, { waitMs = MUTEX_WAIT_MS, staleMs = MUTEX_STALE_MS, mtimeStaleMs = MUTEX_MTIME_STALE_MS, now = () => Date.now(), alive = pidAlive } = {}) {
  const mp = mutexPathFor(filePath);
  const mine = `${process.pid}.${Math.random().toString(36).slice(2)}.${Date.now()}@${HOST}`;
  const deadline = Date.now() + waitMs;
  let deniedSince = 0;
  for (;;) {
    let code;
    try { fsx.writeFileSync(mp, mine, { flag: 'wx' }); break; } catch (e) { code = e && e.code; }
    if (code === 'EEXIST') {
      deniedSince = 0;
      let token = null, stale = false;
      try { token = fsx.readFileSync(mp, 'utf8'); } catch { /* arada bırakıldı, okunamıyor ya da bağlantı: aşağıda beklenir */ }
      let mtime = NaN;
      try { mtime = fsx.lstatSync(mp).mtimeMs; } catch { /* yok */ }
      if (Number.isFinite(mtime) && Date.now() - mtime >= mtimeStaleMs) stale = true;
      else if (token != null) {
        if (mutexOwnerDead(token, alive)) stale = true;
        else {
          const t = now(), prev = mutexSeen.get(mp);
          if (!prev || prev.token !== token) mutexSeen.set(mp, { token, since: t });
          else if (t - prev.since >= staleMs) stale = true;
          while (mutexSeen.size > 256) mutexSeen.delete(mutexSeen.keys().next().value);
        }
      }
      if (stale) { mutexSeen.delete(mp); tryBreakMutex(fsx, mp, token); } // kırılamadıysa da beklenir (boş dönmez)
    } else if (code === 'EPERM' || code === 'EACCES' || code === 'EBUSY') {
      // Windows'ta sahibi sildiği an başka biri dosyayı okuyorsa dosya "silinmek üzere" kalır ve "wx" EPERM verir: kısa
      // süre yeniden denenir. Kalıcı erişim hatası (salt okunur klasör) uzun bekletmeden bildirilir.
      if (!deniedSince) deniedSince = Date.now();
      else if (Date.now() - deniedSince >= MUTEX_DENIED_MS) return { ok: false, error: code };
    } else return { ok: false, error: code || 'hata' };
    if (Date.now() >= deadline) return { ok: false, error: code === 'EEXIST' ? 'EBUSY' : code };
    sleepSync(code === 'EEXIST' ? 10 : 5);
  }
  mutexSeen.delete(mp);
  try { return { ok: true, value: fn() }; } finally {
    try { if (fsx.readFileSync(mp, 'utf8') === mine) fsx.unlinkSync(mp); } catch { /* yok */ }
  }
}

/**
 * Kilidi almaya çalışır. Başkasının (veya bayat) kilidi varsa force olmadan DOKUNMAZ, {status:'locked'} döner.
 * Okuma, sınıflandırma ve değişiklik (devralma/yeniden alma) tek bir dışlama içinde yapılır: arada başkası kilidi
 * alır ya da devralırsa onun kilidi ezilmez.
 * Dönüş: {status:'acquired'|'locked'|'error', lockPath, info, state?, reason?, own?, tookOver?, again?, error?}
 */
function acquire(fsx, filePath, me, opts = {}) {
  const lockPath = lockPathFor(filePath);
  const m = withMutex(fsx, filePath, () => acquireHeld(fsx, filePath, me, opts), opts.mutex);
  return m.ok ? m.value : { status: 'error', lockPath, error: m.error };
}
function acquireHeld(fsx, filePath, me, opts) {
  const now = opts.now ?? Date.now();
  const lockPath = lockPathFor(filePath);
  const info = makeInfo(me, filePath, now);
  for (let i = 0; ; i++) {
    try {
      fsx.writeFileSync(lockPath, serialize(info), { flag: 'wx' }); // atomik "yoksa oluştur"
      return { status: 'acquired', lockPath, info };
    } catch (e) {
      if (!e || e.code !== 'EEXIST') return { status: 'error', lockPath, error: errCode(e) };
    }
    const cur = readLock(fsx, lockPath);
    const c = classify(cur, me, opts);
    if (c.state === 'none') { if (i >= 3) return { status: 'error', lockPath, error: 'EBUSY' }; continue; } // arada silindi
    if (c.state === 'mine') {
      const again = makeInfo(me, filePath, now, cur.opened || null);
      try { writeAtomic(fsx, lockPath, serialize(again)); } catch (e) { return { status: 'error', lockPath, error: errCode(e) }; }
      return { status: 'acquired', lockPath, info: again, again: true };
    }
    if (!opts.force) return { status: 'locked', lockPath, info: cur, state: c.state, reason: c.reason, own: !!c.own };
    try { writeAtomic(fsx, lockPath, serialize(info)); } catch (e) { return { status: 'error', lockPath, error: errCode(e) }; }
    return { status: 'acquired', lockPath, info, tookOver: cur, tookOverState: c.state };
  }
}

/** Yalnız bu oturumun kilidini siler (başkasının kilidine asla dokunmaz; sahiplik dışlama içinde doğrulanır). true: silindi */
function release(fsx, filePath, me, opts = {}) {
  const lockPath = lockPathFor(filePath);
  const m = withMutex(fsx, filePath, () => {
    const cur = readLock(fsx, lockPath);
    if (!cur || cur.corrupt || cur.unreadable || cur.session !== me.session) return false;
    try { fsx.unlinkSync(lockPath); return true; } catch { return false; }
  }, opts.mutex);
  return m.ok ? m.value : false;
}

/**
 * Kalp atışı: kilit bizimse beat yenilenir; silinmişse yeniden oluşturulur; başkası devraldıysa ya da içerik bozulduysa
 * 'lost'. Kilit dosyası geçici olarak okunamıyorsa (EBUSY, EACCES, ağ kesintisi) ya da dışlama o an alınamıyorsa 'error':
 * kilit bizde sayılır, bir sonraki atışta yeniden denenir (yanlış "kilit kaybedildi" sorusu ve çıkışta silinmeyen kilit
 * olmasın). Okuma ile yenileme aynı dışlama içindedir: arada devralan birinin kilidi ezilmez, 'lost' bildirilir.
 */
function refresh(fsx, filePath, me, now = Date.now(), opts = {}) {
  const lockPath = lockPathFor(filePath);
  const m = withMutex(fsx, filePath, () => {
    for (let i = 0; ; i++) {
      const cur = readLock(fsx, lockPath);
      if (!cur) {
        try { fsx.writeFileSync(lockPath, serialize(makeInfo(me, filePath, now)), { flag: 'wx' }); return { status: 'recreated' }; } catch (e) {
          if (e && e.code === 'EEXIST' && i < 3) continue;
          return { status: 'error', error: errCode(e) };
        }
      }
      if (cur.unreadable) return { status: 'error', error: cur.error };
      if (cur.corrupt || cur.session !== me.session) return { status: 'lost', info: cur.corrupt ? null : cur };
      try { writeAtomic(fsx, lockPath, serialize(makeInfo(me, filePath, now, cur.opened || null))); } catch (e) { return { status: 'error', error: errCode(e) }; }
      return { status: 'ok' };
    }
  }, opts.mutex);
  return m.ok ? m.value : { status: 'error', error: m.error };
}

/**
 * Korumalı kaydetme: kilit durumu dışlama içinde YENİDEN okunur ve write() aynı dışlama tutulurken çağrılır; böylece
 * kullanıcıya soru sorulduktan sonra başkası kilidi alır ya da devralırsa çizimin üzerine yazılmaz.
 *   approved: kullanıcının "Yine de kaydet" dediği (zaman aşımıyla bayat) kilit; yalnız aynı oturum + aynı beat hâlâ
 *             duruyorsa üzerine yazılır.
 * Dönüş: {status:'written'} | {status:'locked', info, state, reason} | {status:'error', error}. write() istisnası iletilir.
 */
function guardedWrite(fsx, target, me, write, { approved = null, mutex, ...opts } = {}) {
  if (!isLockable(target)) { write(); return { status: 'written' }; }
  const m = withMutex(fsx, target, () => {
    const cur = readLock(fsx, lockPathFor(target));
    const c = classify(cur, me, opts);
    const ok = c.state === 'none' || c.state === 'mine'
      || (c.state === 'stale' && (c.reason !== 'zaman aşımı' || c.own
        || (!!approved && !!cur && approved.session === cur.session && approved.beat === cur.beat)));
    if (!ok) return { status: 'locked', info: cur, state: c.state, reason: c.reason };
    write();
    return { status: 'written' };
  }, mutex);
  return m.ok ? m.value : { status: 'error', error: m.error };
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
  if (m < 1) return t('1 dk\'dan az');
  if (m < 60) return t('{m} dk', { m });
  const h = Math.floor(m / 60);
  if (h < 48) return m % 60 ? t('{h} sa {m} dk', { h, m: m % 60 }) : t('{h} sa', { h });
  return t('{d} gün', { d: Math.floor(h / 24) });
}
/** Kullanıcıya gösterilen tek satır: "emre (OFIS-PC) — 28.11.2026 14:05'ten beri, son etkinlik 3 dk önce" */
function describe(info, now = Date.now()) {
  if (!info) return t('Kilit yok');
  if (info.unreadable) return t('Kilit dosyası şu an okunamıyor ({error}) — dosya başkasında açık olabilir', { error: info.error || t('erişim hatası') });
  if (info.corrupt) return t('Okunamayan (bozuk) kilit dosyası');
  const who = t('{user} ({machine})', { user: info.user || t('bilinmeyen kullanıcı'), machine: info.machine || t('bilinmeyen makine') });
  const since = info.opened ? t(' — {time} tarihinden beri', { time: stamp(info.opened) }) : '';
  const b = Date.parse(info.beat);
  const last = Number.isFinite(b) ? t(', son etkinlik {age} önce', { age: age(now - b) }) : '';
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
  classify, noteBeat, acquire, release, refresh, guardedWrite, withMutex, mutexPathFor, describe, stamp, age, statOf, sameStat, writeAtomic,
};
