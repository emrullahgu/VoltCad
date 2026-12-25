// Profil sürüm kilidi (saf yardımcılar; electron modülüne bağlı değil — tests/profile-guard.test.js sahte fs/app ile sınar).
//
// Sorun: daha YENİ bir Chromium/Electron'un kullandığı kullanıcı profili (app.getPath('userData')) daha ESKİ bir VoltCAD
// derlemesiyle açılırsa Chromium uyumsuz IndexedDB veritabanını siler (otomatik kayıt kurtarma, eklenti / geçmiş verisi).
// Çözüm (bkz. docs/features/platforms.md "Profil sürüm kilidi"):
//  1. 'ready'den ÖNCE userData/voltcad-profile.json okunur. Yazan Electron / Chromium ana sürümü çalışandan yeniyse profil
//     AÇILMAZ: userData hemen kardeş klasöre ('<userData>-v<ana>') çevrilir (asıl profile Chromium hiç dokunmaz) ve
//     'ready'de kullanıcıya sorulur: "Çık" (varsayılan) ya da "Ayrı profille aç". Sessizce devam edilmez.
//  2. İşaret dosyası daha eskiyse ya da yoksa (ve profilde veri varsa) yeni ana sürümle ilk kullanımdan önce IndexedDB ve
//     Local Storage klasörleri '<userData>/backups/<zaman>-from-e<eski ana>/' altına kopyalanır (son 3 yedek tutulur,
//     500 MB'tan büyükse günlüğe yazılıp atlanır).
//  3. İşaretin sürüm alanları Chromium depolamaya yeni ana sürümle dokunmadan ÖNCE ('ready'de, soru yanıtlandıktan sonra,
//     ilk pencere / loadURL'den önce) yazılır: işleyici IndexedDB'yi yükseltip uygulama ilk 'load'dan önce çökse bile
//     işaret yeni sürümü gösterir. İlk sayfa yüklenince ve dil değişince yalnız lastWrite / lang tazelenir. İşaret
//     tekdüzedir: daha yeni bir sürümün yazdığı işaret daha eski sürümle asla düşürülmez.
// Ana süreç metinleri electron/i18n.cjs ile çevrilir (çıkarıcı işareti: from 'i18n'); t() çağırana verilir.
const path = require('node:path');

const MARKER = 'voltcad-profile.json';
const SCHEMA = 1;
const BACKUP_DIR = 'backups';
const BACKUP_KEEP = 3;
const BACKUP_MAX_BYTES = 500 * 1024 * 1024;
/** Yedeklenen profil klasörleri (Chromium düzeni) */
const STORAGE_DIRS = ['IndexedDB', 'Local Storage'];
const BACKUP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(-\d{3})?Z-from-[\w-]+$/;

/** "45.7.0" → 45; geçersizse null */
function major(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  const m = /^\s*v?(\d+)/.exec(String(v ?? ''));
  return m ? Number(m[1]) : null;
}

/** Çalışan sürüm bilgisi (process.versions + app.getVersion) */
function runningInfo({ versions = process.versions, appVersion = '' } = {}) {
  return { appVersion: String(appVersion || ''), electronVersion: String(versions?.electron || ''), chromeVersion: String(versions?.chrome || '') };
}

/** İşaret dosyasını oku: {status:'ok'|'missing'|'corrupt', marker} */
function readMarker(fsx, userData) {
  let txt;
  try { txt = fsx.readFileSync(path.join(userData, MARKER), 'utf8'); } catch (e) { return { status: e && e.code === 'ENOENT' ? 'missing' : 'corrupt', marker: null }; }
  try {
    const m = JSON.parse(txt);
    if (!m || typeof m !== 'object' || major(m.electronVersion) == null) return { status: 'corrupt', marker: null };
    return { status: 'ok', marker: m };
  } catch { return { status: 'corrupt', marker: null }; }
}

/**
 * İşaret ↔ çalışan sürüm: 'newer' (profil daha yeni Electron/Chromium ile kullanılmış), 'older', 'same' ya da 'unknown'
 * (işaret yok / bozuk / çalışan sürüm bilinmiyor). Electron VEYA Chromium ana sürümü büyükse 'newer'.
 */
function compare(marker, running) {
  const re = major(running && running.electronVersion), rc = major(running && running.chromeVersion);
  const me = major(marker && marker.electronVersion), mc = major(marker && marker.chromeVersion);
  if (re == null || me == null) return 'unknown';
  if (me > re || (mc != null && rc != null && mc > rc)) return 'newer';
  if (me < re || (mc != null && rc != null && mc < rc)) return 'older';
  return 'same';
}

/** '<userData>-v<ana>' (sondaki ayırıcı atılır) */
function siblingPath(userData, runMajor) {
  return String(userData).replace(/[\\/]+$/, '') + '-v' + runMajor;
}

/** Profilde yedeklenecek veri var mı? */
function hasStorage(fsx, userData) {
  return STORAGE_DIRS.some((d) => { try { return fsx.statSync(path.join(userData, d)).isDirectory(); } catch { return false; } });
}

/**
 * Depo dosyalarını başka bir süreç (kapanmakta olan önceki örnek, güvenlik yazılımı) tutuyor mu? Chromium depoya
 * dokunmadan önce sorulur: kota veritabanı kilitliyken açılırsa Chromium IndexedDB'yi süreç boyunca kapatır.
 * Yalnız açıp kapatır, hiçbir şey yazmaz; olmayan dosya serbest sayılır. local: yalnız Local Storage (sayfa yüklenmeden önce
 * sorulur; sonra kilidi bu sürecin kendisi tutar).
 */
function storageBusy(fsx, userData, { local = false } = {}) {
  const files = local ? [['Local Storage', 'leveldb', 'LOCK']] : [['WebStorage', 'QuotaManager'], ['WebStorage', 'QuotaManager-journal']];
  if (!local) try { for (const n of fsx.readdirSync(path.join(userData, 'IndexedDB'))) if (/\.leveldb$/.test(n)) files.push(['IndexedDB', n, 'LOCK']); } catch { /* henüz yok */ }
  for (const f of files) {
    let h = null;
    try {
      h = fsx.openSync(path.join(userData, ...f), 'r+');
      if (f[1] === 'QuotaManager') fsx.readSync(h, Buffer.alloc(512), 0, 512, 0x40000000); // SQLite kilit baytları: başka süreçte işlem açıksa okuma EBUSY verir
    } catch (e) { if (e && /^(EBUSY|EPERM|EACCES)$/.test(e.code)) return true; } finally { if (h != null) { try { fsx.closeSync(h); } catch { /* yok say */ } } }
  }
  return false;
}

/** Klasör boyutu (bayt); limit aşılınca erken durur (limit+1 döner). Okunamayan girdiler atlanır. */
function dirSize(fsx, dir, limit = Infinity) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let ents;
    try { ents = fsx.readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if (e.isFile()) { try { total += fsx.statSync(p).size; } catch { /* yok say */ } }
      if (total > limit) return limit + 1;
    }
  }
  return total;
}

/** Yedek klasör adı için zaman damgası: 2026-12-21T10-20-30-123Z */
function stamp(now = new Date()) { return new Date(now).toISOString().replace(/:/g, '-').replace('.', '-'); }

/**
 * backups/ altında yalnız bizim adlandırdığımız klasörlerden en yeni `keep` tanesini tut; silinenleri döndür.
 * `keepAlso` (az önce alınan yedeğin klasör adı) hiçbir zaman silinmez ve `keep` içinde sayılır: sistem saati mevcut
 * yedeklerden geride olsa (CMOS pili, elle değişen saat, sanal makine anlık görüntüsü) bile yeni yedek ada göre en eski
 * sıralanıp hemen silinmez.
 */
function pruneBackups(fsx, backupsDir, keep = BACKUP_KEEP, { keepAlso = null } = {}) {
  let names;
  try { names = fsx.readdirSync(backupsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && BACKUP_RE.test(e.name)).map((e) => e.name).sort(); } catch { return []; }
  const pinned = keepAlso != null && names.includes(keepAlso);
  if (pinned) names = names.filter((n) => n !== keepAlso);
  const slots = Math.max(0, keep - (pinned ? 1 : 0));
  const drop = names.slice(0, Math.max(0, names.length - slots));
  for (const n of drop) { try { fsx.rmSync(path.join(backupsDir, n), { recursive: true, force: true }); } catch { /* yok say */ } }
  return drop;
}

/**
 * IndexedDB + Local Storage yedeği: '<userData>/backups/<zaman>-from-e<eski ana|unknown>/'.
 * Dönüş {status:'done'|'empty'|'too-large'|'error', dir?, bytes?, error?, pruned?}
 */
function backupStorage(fsx, userData, { fromMajor = null, now = new Date(), maxBytes = BACKUP_MAX_BYTES, keep = BACKUP_KEEP, log = console } = {}) {
  const present = STORAGE_DIRS.filter((d) => { try { return fsx.statSync(path.join(userData, d)).isDirectory(); } catch { return false; } });
  if (!present.length) return { status: 'empty' };
  let bytes = 0;
  for (const d of present) bytes += dirSize(fsx, path.join(userData, d), maxBytes - bytes);
  if (bytes > maxBytes) {
    log?.warn?.(`[profil] Yedek atlandı: IndexedDB + Local Storage ${Math.round(maxBytes / 1048576)} MB sınırından büyük (${userData})`);
    return { status: 'too-large', bytes };
  }
  const backupsDir = path.join(userData, BACKUP_DIR);
  const dir = path.join(backupsDir, `${stamp(now)}-from-${fromMajor == null ? 'unknown' : 'e' + fromMajor}`);
  try {
    fsx.mkdirSync(dir, { recursive: true });
    for (const d of present) fsx.cpSync(path.join(userData, d), path.join(dir, d), { recursive: true, force: true, errorOnExist: false });
  } catch (e) {
    try { fsx.rmSync(dir, { recursive: true, force: true }); } catch { /* yok say */ }
    log?.warn?.(`[profil] Yedek alınamadı: ${e && e.message}`);
    return { status: 'error', error: String((e && e.message) || e) };
  }
  const pruned = pruneBackups(fsx, backupsDir, keep, { keepAlso: path.basename(dir) });
  log?.info?.(`[profil] Profil yedeği alındı: ${dir}`);
  return { status: 'done', dir, bytes, pruned };
}

/**
 * İşaret dosyasını atomik yaz (geçici dosya + yeniden adlandırma). Başarıda yazılan nesne, hatada null.
 * Tekdüze: mevcut işaret çalışandan daha yeni bir Electron / Chromium ana sürümünü gösteriyorsa yazılmaz (null) —
 * işaret asla aşağı çekilmez (aksi hâlde yükseltilmiş profil sonraki eski sürüm açılışında 'same' görünürdü).
 */
function writeMarker(fsx, userData, running, { now = new Date(), lang } = {}) {
  const prev = readMarker(fsx, userData);
  if (prev.status === 'ok' && compare(prev.marker, running) === 'newer') return null;
  const m = { appVersion: running.appVersion, electronVersion: running.electronVersion, chromeVersion: running.chromeVersion, schema: SCHEMA, lastWrite: new Date(now).toISOString() };
  if (typeof lang === 'string' && lang) m.lang = lang;
  const file = path.join(userData, MARKER), tmp = file + '.tmp';
  try {
    fsx.mkdirSync(userData, { recursive: true });
    fsx.writeFileSync(tmp, JSON.stringify(m, null, 2));
    fsx.renameSync(tmp, file);
    return m;
  } catch { try { fsx.rmSync(tmp, { force: true }); } catch { /* yok */ } return null; }
}

/**
 * Açılış kararı ('ready'den ve tek örnek kilidinden önce çağrılır). Yan etkisi yok; userData değiştirmek çağıranın işi.
 * Dönüş {action:'proceed'|'ask'|'skip', cmp, status, marker, userData, sibling?, backupFrom?, backup:boolean}
 *  - skip: çalışan Electron sürümü bilinmiyor (sınama / düz Node) — hiçbir şey yapılmaz
 *  - ask: profil daha yeni sürümle kullanılmış → kardeş klasöre geç ve kullanıcıya sor
 *  - proceed + backup: işaret eski / yok / bozuk ve profilde veri var → ilk kullanımdan önce yedekle
 */
function decide(fsx, userData, running) {
  const runMajor = major(running && running.electronVersion);
  if (runMajor == null) return { action: 'skip', userData };
  const { status, marker } = readMarker(fsx, userData);
  const cmp = status === 'ok' ? compare(marker, running) : 'unknown';
  if (cmp === 'newer') return { action: 'ask', cmp, status, marker, userData, sibling: siblingPath(userData, runMajor) };
  const backup = (cmp === 'older' || cmp === 'unknown') && hasStorage(fsx, userData);
  return { action: 'proceed', cmp, status, marker, userData, backup, backupFrom: cmp === 'older' ? major(marker.electronVersion) : null };
}

/** "Daha yeni profil" iletişim kutusu seçenekleri. Yanıt 0 = Çık (varsayılan / iptal), 1 = Ayrı profille aç. */
function newerProfileDialog(t, { marker, running, userData, sibling }) {
  return {
    type: 'warning', noLink: true, defaultId: 0, cancelId: 0,
    buttons: [t('Çık'), t('Ayrı profille aç')],
    title: t('Profil sürüm uyuşmazlığı'),
    message: t('Bu kullanıcı profili daha yeni bir VoltCAD sürümüyle kullanılmış.'),
    detail: t('Profil en son VoltCAD {app} (Electron {newer}) ile açıldı; bu sürüm Electron {current} kullanıyor. Profili bu eski sürümle açmak yerel kurtarma verisini (otomatik kayıt kurtarma, eklenti ve geçmiş verileri) siler.\n\nGüvenli seçenek: çıkın ve güncel VoltCAD sürümünü kullanın. "Ayrı profille aç" bu sürümü ayrı bir profil klasörüyle başlatır; mevcut profile dokunulmaz.\n\nMevcut profil: {profile}\nAyrı profil: {sibling}', {
      app: (marker && marker.appVersion) || '?', newer: (marker && marker.electronVersion) || '?', current: (running && running.electronVersion) || '?', profile: userData, sibling,
    }),
  };
}

/**
 * Ana süreç girişi ('ready'den ÖNCE, requestSingleInstanceLock'tan önce): kararı verir; 'ask' ise userData'yı kardeş
 * klasöre çevirir (asıl profil hiç açılmaz) ve işaretteki dili etkinleştirir. Yedek burada ALINMAZ (bkz. runBackup:
 * tek örnek kilidi alındıktan sonra, yine 'ready'den önce).
 */
function prepare({ app, fsx, i18n = null, versions = process.versions, log = console }) {
  const running = runningInfo({ versions, appVersion: typeof app.getVersion === 'function' ? app.getVersion() : '' });
  let userData;
  try { userData = app.getPath('userData'); } catch { return { action: 'skip', running }; }
  const d = decide(fsx, userData, running);
  d.running = running;
  if (d.action === 'skip') return d;
  if (d.marker && typeof d.marker.lang === 'string' && i18n) { try { i18n.setLang(d.marker.lang); } catch { /* yok say */ } }
  if (d.action === 'ask') {
    try { fsx.mkdirSync(d.sibling, { recursive: true }); } catch { /* setPath yine denenir */ }
    app.setPath('userData', d.sibling);
    log?.warn?.(`[profil] Profil daha yeni bir sürümle kullanılmış (Electron ${d.marker.electronVersion}); asıl profil açılmadı, ayrı profil: ${d.sibling}`);
  }
  return d;
}

/** Karar 'proceed' + backup ise yedeği al (tek örnek kilidi alındıktan sonra). */
function runBackup(fsx, d, { now = new Date(), log = console } = {}) {
  if (!d || d.action !== 'proceed' || !d.backup) return null;
  return backupStorage(fsx, d.userData, { fromMajor: d.backupFrom, now, log });
}

module.exports = {
  MARKER, SCHEMA, BACKUP_DIR, BACKUP_KEEP, BACKUP_MAX_BYTES, STORAGE_DIRS,
  major, runningInfo, readMarker, compare, siblingPath, hasStorage, storageBusy, dirSize, stamp, pruneBackups, backupStorage, writeMarker,
  decide, newerProfileDialog, prepare, runBackup,
};
