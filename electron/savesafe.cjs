// Kayıt güvenliği (Ü2.8) — Electron ana süreç çekirdeği, DOM'suz ve test edilebilir (fs bağımlılık olarak verilir).
// AutoCAD'deki gibi:
//   1) .bak yedeği: kaydetmeden önce diskteki eski sürüm yedeklenir (ISAVEBAK=1). "pano.dwg" → "pano.bak" (AutoCAD ile aynı);
//      DXF/VCAD'de aynı adlı DWG'nin yedeğini ezmemek için uzantı korunur: "pano.dxf" → "pano.dxf.bak".
//   2) Atomik yazma: veri aynı klasörde geçici dosyaya yazılır, fsync edilir, sonra hedefin üzerine yeniden adlandırılır.
//      Yarıda kesilen kayıt (elektrik kesintisi, dolu disk, ağ kopması) eski dosyayı bozmaz.
//   3) .dwl / .dwl2: AutoCAD'in "kimde açık" dosyaları. Çizim açılınca yanına yazılır, kapanınca silinir. AutoCAD bir
//      .dwl'yi silebiliyorsa onu bayat sayar; silemiyorsa (sahibi açık tutuyor) çizimi "kullanımda" gösterir. VoltCAD de
//      aynı ölçüyü kullanır: AutoCAD'in tuttuğu .dwl → "başkası açmış" uyarısı. Windows'ta .dwl dışlayıcı açık tutulur
//      (UV_FS_O_EXLOCK) ki AutoCAD onu silemesin.
//   4) .sv$ otomatik kayıt dosyaları: SAVETIME dakikada bir userData/autosave altına (bkz. electron/ipc/savesafe.cjs).
'use strict';
const path = require('node:path');

const DRAWING = /\.(dwg|dxf|vcad)$/i;
const BUSY = ['EPERM', 'EBUSY', 'EACCES'];
const UV_FS_O_EXLOCK = 0x10000000; // libuv: Windows'ta paylaşımsız açma (Node sabiti dışa vermez)
const MAX_DWL_BYTES = 16 * 1024;

function sleepSync(ms) { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* yok */ } }
const rnd = () => Math.random().toString(36).slice(2, 10);
/** Dosyanın yanındaki geçici ad; dosya adı uzunsa ad kısalır (dosya sistemleri tek ada en çok 255 birim tanır) */
const tempFor = (dir, base) => { const tail = `.${process.pid}.${rnd()}.vctmp`, name = `.${base}${tail}`; return path.join(dir, Buffer.byteLength(name) <= 255 ? name : tail); };

/** Yedeklenen tür mü (yalnız çizimler; SVG/PNG/PDF dışa aktarımları yedeklenmez) */
const isDrawing = (p) => typeof p === 'string' && DRAWING.test(p);
/** .bak yolu: DWG'de AutoCAD gibi uzantı değişir, diğerlerinde uzantıya eklenir */
function bakPathFor(file) {
  const ext = path.extname(file);
  return /^\.dwg$/i.test(ext) ? file.slice(0, -ext.length) + '.bak' : file + '.bak';
}

/** Veri DWG mi (ilk 6 bayt sürüm dizgisi: AC1012 … AC1032) */
function isDwgData(data) {
  if (typeof data === 'string' || !data) return false;
  const b = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  return b.length > 6 && /^AC1\d{3}$/.test(String.fromCharCode(...Array.from({ length: 6 }, (_, i) => b[i])));
}
/** Uzantı ile içerik uyuyor mu: .dwg yalnız DWG baytları, DWG baytları yalnız .dwg (DXF metni DWG'nin, DWG DXF'in üzerine yazılmaz) */
const typeMatches = (file, data) => /\.dwg$/i.test(String(file || '')) === isDwgData(data);

/**
 * Diskteki dosya beklenen içerikte mi (Ü2.6 DWG yerinde kayıt): 'missing' (dosya yok) | 'same' (yazılacak veriyle aynı) |
 * 'known' (expect ile aynı: üzerine yazılabilir) | 'conflict' (başka içerik). Boy + SHA-256; dosya saatine güvenilmez
 * (ağ sürücüsü, bulut eşitlemesi). Dosya var ama okunamıyorsa hata verir: denetlenemeyen dosyanın üzerine yazılmaz.
 */
function diskState(fsx, file, expect, data) {
  let cur;
  try { cur = fsx.readFileSync(file); } catch (e) { if (e && e.code === 'ENOENT') return 'missing'; throw e; }
  const next = typeof data === 'string' ? Buffer.from(data) : Buffer.from(data.buffer || data, data.byteOffset || 0, data.byteLength);
  const known = cur.length === expect.size && require('node:crypto').createHash('sha256').update(cur).digest('hex') === String(expect.sha256).toLowerCase();
  if (cur.equals(next)) return 'same';
  return known ? 'known' : 'conflict';
}

/** Yeniden adlandırma: Windows'ta virüs tarayıcısı / eşitleme kısa süre tutabilir — birkaç kez dener */
function renameRetry(fsx, from, to, tries = 5) {
  for (let i = 0; ; i++) {
    try { fsx.renameSync(from, to); return; } catch (e) {
      if (i >= tries || !e || !BUSY.includes(e.code)) throw e;
      sleepSync(25 * (i + 1));
    }
  }
}

const LOST = ['ENOSPC', 'EIO', 'EDQUOT', 'EFBIG', 'ENXIO', 'ENODEV'];
/** G/Ç hata kodu → kullanıcıya açıklama (t: ana süreç çevirisi); bilinmeyen kodda özgün ileti */
function ioMessage(t, err) {
  if (err && err.voltcadMessage) return err.voltcadMessage(t);
  switch (err && err.code) {
    case 'ENOSPC': case 'EDQUOT': return t('Diskte yer kalmadı ya da kotanız doldu. Dosyanın önceki hali duruyor; yer açıp yeniden kaydedin ya da başka bir sürücü seçin.');
    case 'EROFS': return t('Sürücü salt okunur; başka bir klasöre kaydedin.');
    case 'EPERM': case 'EACCES': case 'EBUSY': return t('Dosyaya yazılamadı: salt okunur, başka bir programda açık ya da yazma izniniz yok. Dosyanın önceki hali duruyor.');
    case 'ENOENT': case 'ENOTDIR': return t('Klasör bulunamadı (taşınmış ya da ağ sürücüsü kopmuş olabilir).');
    case 'EIO': case 'ENXIO': case 'ENODEV': case 'ECONNRESET': case 'ETIMEDOUT': case 'EHOSTUNREACH': case 'ENETUNREACH':
      return t('Sürücüye yazılırken hata oluştu (bağlantı kopmuş ya da disk arızalı olabilir). Dosyanın önceki hali duruyor; başka bir sürücüye kaydedin.');
    case 'EFBIG': return t('Dosya bu sürücünün izin verdiği boyutu aşıyor; başka bir sürücü seçin.');
    default: return err && err.code ? require('./fileio.cjs').explain(err, { write: true }) : String((err && err.message) || err);
  }
}

/** Geçici dosyaya yaz + fsync (fd ile; Buffer ya da metin) */
function writeSynced(fsx, file, data) {
  const fd = fsx.openSync(file, 'wx');
  try {
    const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.isBuffer(data) ? data
      : ArrayBuffer.isView(data) ? Buffer.from(data.buffer, data.byteOffset, data.byteLength) : Buffer.from(data);
    let off = 0;
    while (off < buf.length) {
      const n = fsx.writeSync(fd, buf, off, buf.length - off);
      if (!(n > 0)) throw Object.assign(new Error('ENOSPC: yazılamadı'), { code: 'ENOSPC' });
      off += n;
    }
    // bazı ağ sürücüleri fsync desteklemez; ama gecikmeli yazımın "disk dolu / G-Ç hatası" sonucu da burada gelir ve yutulmaz
    try { fsx.fsyncSync(fd); } catch (e) { if (e && LOST.includes(e.code)) throw e; }
  } finally { fsx.closeSync(fd); }
}

/** Yerinde yazılan dosyayı diske işlet; desteklemeyen sürücü yok sayılır, "disk dolu / G-Ç hatası" yutulmaz */
function syncFile(fsx, file) {
  let fd = null;
  try { fd = fsx.openSync(file, 'r+'); fsx.fsyncSync(fd); } catch (e) { if (e && LOST.includes(e.code)) throw e; } finally { if (fd != null) fsx.closeSync(fd); }
}
const sameContent = (fsx, a, b) => { try { return fsx.readFileSync(a).equals(fsx.readFileSync(b)); } catch { return false; } };

/**
 * Atomik olmayan son çare: dolu geçici dosyayı hedefin üzerine kopyala. Hedefe hiç yazılamadıysa (başka program tutuyor) yalnız
 * hata verilir. Yarıda kalırsa (disk doldu, bağlantı koptu) eski içerik geri konur ve diske işlenir; ikisinden biri olmazsa eski
 * içeriğin (hedefe dokunulmadan önce diske işlenmiş) kopyası silinmez ve yeri hatada söylenir. Hiçbir durumda tek kopya yok olmaz.
 */
function copyOver(fsx, tmp, target, dir, base) {
  const old = tempFor(dir, base);
  let keep = false;
  try {
    fsx.copyFileSync(target, old); syncFile(fsx, old); // yer yoksa ya da işlenemezse burada durur: hedefe hiç dokunulmaz
    try { fsx.copyFileSync(tmp, target); syncFile(fsx, target); } catch (e) {
      try { if (!sameContent(fsx, old, target)) fsx.copyFileSync(old, target); syncFile(fsx, target); } catch {
        const saved = path.join(dir, base.slice(0, base.length - path.extname(base).length) + '_onceki' + path.extname(base));
        keep = true;
        let at = old;
        try { if (!fsx.existsSync(saved)) { fsx.renameSync(old, saved); at = saved; } } catch { /* gizli adıyla kalır */ }
        e.kept = at;
        e.voltcadMessage = (t) => t('Kayıt yarıda kesildi ve dosya bozuldu. Önceki sağlam hali şurada: {path}', { path: at });
      }
      throw e;
    }
  } finally { if (!keep) { try { if (fsx.existsSync(old)) fsx.unlinkSync(old); } catch { /* yok */ } } }
}

/**
 * Güvenli kayıt. Dönüş {path, backup: .bak yolu | null, atomic: boolean, backupError: hata kodu | null}.
 *   backup: true (varsayılan) → hedef varsa ve çizimse önce .bak alınır (o da atomik: kopya → geçici → yeniden adlandırma)
 *   .bak alınamazsa (salt okunur ya da başka programda açık .bak, izin yok) kayıt yine yapılır — AutoCAD gibi; yedek en iyi
 *   çabadır. backup:null, backupError:'EPERM' gibi döner; çağıran kullanıcıyı uyarır.
 * Hedef bir sembolik bağlantıysa bağlantının gösterdiği dosyaya yazılır (bağlantı korunur).
 * Yeniden adlandırma kalıcı olarak başarısız olursa (ör. dosya başka programda açık ve paylaşım silmeye kapalı)
 * .bak alındıktan sonra geçici dosyanın içeriği hedefe kopyalanır (atomic:false, bkz. copyOver); geçici dosya her durumda silinir.
 * Bu kopyalama yarıda kalırsa (dolu disk, ağ) eski içerik .bak'tan ya da kopyalamadan önce alınan geçici yedekten geri konur.
 * Salt okunur işaretli dosyanın üzerine yazılmaz (kod READONLY): POSIX'te yeniden adlandırma bu işareti aşardı.
 */
function safeWrite(fsx, file, data, { backup = true } = {}) {
  let target = path.resolve(file);
  try { target = fsx.realpathSync(target); } catch { /* yok: yeni dosya */ }
  const dir = path.dirname(target), base = path.basename(target);
  let st = null;
  try { st = fsx.statSync(target); } catch { /* yeni dosya */ }
  if (st && st.isFile()) {
    try { fsx.accessSync(target, fsx.constants.W_OK); } catch (e) { if (e && ['EPERM', 'EACCES', 'EROFS'].includes(e.code)) throw Object.assign(new Error('salt okunur'), { code: e.code === 'EROFS' ? 'EROFS' : 'READONLY' }); }
  }
  const tmp = tempFor(dir, base);
  let bak = null, atomic = true, backupError = null;
  try {
    writeSynced(fsx, tmp, data);
    if (st && st.isFile()) {
      try { fsx.chmodSync(tmp, st.mode & 0o7777); } catch { /* Windows / izin yok: önemsiz */ }
      if (backup && isDrawing(target)) {
        const want = bakPathFor(target);
        const btmp = tempFor(dir, path.basename(want));
        try { fsx.copyFileSync(target, btmp); syncFile(fsx, btmp); renameRetry(fsx, btmp, want); bak = want; } catch (e) {
          try { if (fsx.existsSync(btmp)) fsx.unlinkSync(btmp); } catch { /* yok */ }
          backupError = (e && e.code) || 'EIO'; // yedek alınamadı: çizim yine atomik yazılır
        }
      }
    }
    try { renameRetry(fsx, tmp, target); } catch (e) {
      if (!st || !e || !BUSY.includes(e.code)) throw e;
      copyOver(fsx, tmp, target, dir, base);
      atomic = false;
    }
  } finally { try { if (fsx.existsSync(tmp)) fsx.unlinkSync(tmp); } catch { /* yok */ } }
  return { path: target, backup: bak, atomic, backupError };
}

// ---------------------------------------------------------------- .dwl / .dwl2 (AutoCAD "kimde açık")
const dwlPathFor = (file) => file.slice(0, file.length - path.extname(file).length) + '.dwl';
const dwl2PathFor = (file) => dwlPathFor(file) + '2';

// Windows-1254 (Türkçe ANSI): AutoCAD .dwl'yi sistem kod sayfasıyla yazar. Yalnız ASCII + Latin-1 + Türkçe harfler; gerisi '?'
const CP1254 = { 'Ğ': 0xD0, 'İ': 0xDD, 'Ş': 0xDE, 'ğ': 0xF0, 'ı': 0xFD, 'ş': 0xFE };
function encodeAnsi(s) {
  const out = [];
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    if (CP1254[ch] != null) out.push(CP1254[ch]);
    else if (c < 0x80 || (c >= 0xA0 && c <= 0xFF && ![0xD0, 0xDD, 0xDE, 0xF0, 0xFD, 0xFE].includes(c))) out.push(c);
    else out.push(0x3F);
  }
  return Buffer.from(out);
}
function decodeText(buf) {
  const u = new Uint8Array(buf);
  if (u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF) return new TextDecoder('utf-8').decode(u.subarray(3));
  if (u[0] === 0xFF && u[1] === 0xFE) return new TextDecoder('utf-16le').decode(u.subarray(2));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u); } catch { /* ANSI */ }
  try { return new TextDecoder('windows-1254').decode(u); } catch { return Buffer.from(u).toString('latin1'); }
}

/** AutoCAD'in tarih biçimi (en-US uzun): "Monday, December 21, 2026 10:00:00 AM" */
function dwlDate(ms) {
  const d = new Date(ms);
  const day = d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: '2-digit' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true });
  return `${day} ${time}`;
}
const xmlEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
const xmlUnesc = (s) => String(s).replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (m, k) => {
  const map = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  if (map[k.toLowerCase()]) return map[k.toLowerCase()];
  const n = k[1] === 'x' || k[1] === 'X' ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
  return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
});

/** .dwl metni (CRLF; kullanıcı, makine, tarih) */
function formatDwl({ user, machine, time = Date.now() }) {
  return encodeAnsi(`${user}\r\n${machine}\r\n${dwlDate(time)}\r\n`);
}
/**
 * .dwl2 (XML) — yerel uygulama verisi yolu bilerek boş bırakılır (kişisel klasör yolu paylaşılan klasöre yazılmaz).
 * app: VoltCAD kendi .dwl2'sine <application>VoltCAD</application> ekler; böylece başka bir VoltCAD onu AutoCAD sanmaz
 * (VoltCAD'ler arası çakışmayı .vclock anlatır). AutoCAD bilmediği öğeyi yok sayar; AutoCAD'in .dwl2'sinde bu öğe olmaz.
 */
function formatDwl2({ user, machine, time = Date.now(), app = '' }) {
  return '<?xml version="1.0" encoding="UTF-8"?>\r\n<whohas>\r\n'
    + `<username>${xmlEsc(user)}</username>\r\n<machinename>${xmlEsc(machine)}</machinename>\r\n`
    + `<datetime>${xmlEsc(dwlDate(time))}</datetime>\r\n<localappdatapath></localappdatapath>\r\n`
    + (app ? `<application>${xmlEsc(app)}</application>\r\n` : '') + '</whohas>\r\n';
}
const cut = (s, n = 256) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
/** .dwl çözümü → {user, machine, datetime, time} | null */
function parseDwl(buf) {
  const lines = decodeText(buf).split(/\r?\n/).map((l) => cut(l));
  if (!lines[0] && !lines[1]) return null;
  const tm = Date.parse(lines[2] || '');
  return { user: lines[0] || '', machine: lines[1] || '', datetime: lines[2] || '', time: Number.isFinite(tm) ? tm : null };
}
/** .dwl2 (XML) çözümü → {user, machine, datetime, time, app} | null  (app: VoltCAD işareti; AutoCAD'de '') */
function parseDwl2(buf) {
  const s = decodeText(buf);
  const tag = (n) => { const m = s.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`, 'i')); return m ? cut(xmlUnesc(m[1])) : ''; };
  const user = tag('username'), machine = tag('machinename'), datetime = tag('datetime'), app = tag('application');
  if (!user && !machine) return null;
  const tm = Date.parse(datetime);
  return { user, machine, datetime, time: Number.isFinite(tm) ? tm : null, app };
}
function readSmall(fsx, p) {
  const st = fsx.statSync(p);
  if (!st.isFile() || st.size > MAX_DWL_BYTES) return null;
  return fsx.readFileSync(p);
}

/**
 * .dwl şu an bir program tarafından tutuluyor mu (silinemez mi)? AutoCAD'in ölçüsü: silinebilen .dwl bayattır.
 * Silmek yerine geçici ada taşıyıp geri alınır (sorgu yan etkisiz kalsın). Taşınamıyorsa (paylaşım ihlali) tutuluyor.
 */
function probeHeld(fsx, dwl) {
  const probe = `${dwl}.${process.pid}.${rnd()}.vcprobe`;
  try { fsx.renameSync(dwl, probe); } catch (e) { return !!(e && BUSY.includes(e.code)); }
  try { renameRetry(fsx, probe, dwl); } catch { /* geri alınamadı: bayat dosya; yine de bayat sayılır */ }
  return false;
}

/**
 * Çizimin yanındaki AutoCAD kilidinin durumu:
 *   {state:'none'}                                        .dwl yok
 *   {state:'stale', user, machine, …}                     .dwl var ama kimse tutmuyor (AutoCAD de silip açardı)
 *   {state:'foreign', user, machine, time, datetime, app} bir program .dwl'yi açık tutuyor → çizim kullanımda
 *                                                         (app:'VoltCAD' → tutan başka bir VoltCAD; '' → AutoCAD ya da bilinmeyen)
 * held: bu sürecin kendi tuttuğu .dwl yolları (keyOf ile) — kendi kilidimiz yabancı sayılmasın.
 */
function dwlStatus(fsx, file, { isOwn = () => false } = {}) {
  const dwl = dwlPathFor(file), dwl2 = dwl2PathFor(file);
  if (!fsx.existsSync(dwl)) return { state: 'none' };
  if (isOwn(dwl)) return { state: 'mine' };
  let info = null, x2 = null;
  try { const b = readSmall(fsx, dwl); if (b) info = parseDwl(b); } catch { /* dışlayıcı tutuluyor olabilir */ }
  try { if (fsx.existsSync(dwl2)) { const b = readSmall(fsx, dwl2); if (b) x2 = parseDwl2(b); } } catch { /* yok */ }
  if (!info || !info.user) info = x2 || info;
  const held = probeHeld(fsx, dwl);
  return { state: held ? 'foreign' : 'stale', user: info?.user || '', machine: info?.machine || '', datetime: info?.datetime || '', time: info?.time ?? null,
    app: x2?.app || '' };
}
/** vclock.describe ile gösterilebilen kilit bilgisi (app:'AutoCAD') */
function dwlAsLockInfo(s) {
  const iso = s.time != null ? new Date(s.time).toISOString() : '';
  return { app: 'AutoCAD', v: 1, user: s.user || '', machine: s.machine || '', pid: 0, session: '', file: '', opened: iso, beat: '' };
}

/**
 * .dwl + .dwl2 yaz ve (Windows'ta) .dwl'yi dışlayıcı açık tut. Dönüş {dwl, dwl2, fd|null} | null (yazılamadı; nedeni
 * opts.onError'a verilir). Bayat .dwl/.dwl2 önce silinir (AutoCAD'in kuralı: silinebilen .dwl bayattır) — Windows'ta gizli
 * ya da salt okunur bir dosyanın üzerine yazmak EPERM verir. Başkasının tuttuğu .dwl'ye dokunulmaz (çağıran dwlStatus ile denetler).
 * me.app (ör. 'VoltCAD') .dwl2'ye işaret olarak yazılır.
 */
function dwlHold(fsx, file, me, { now = Date.now(), platform = process.platform, onError = null } = {}) {
  const dwl = dwlPathFor(file), dwl2 = dwl2PathFor(file);
  const who = { user: me.user, machine: me.machine, time: now, app: me.app || '' };
  for (const p of [dwl, dwl2]) { try { fsx.unlinkSync(p); } catch { /* yok ya da silinemedi: yazma deneyecek */ } }
  try {
    fsx.writeFileSync(dwl, formatDwl(who));
    try { fsx.writeFileSync(dwl2, formatDwl2(who)); } catch { /* .dwl yeterli */ }
  } catch (e) { try { onError?.(e); } catch { /* yok */ } return null; }
  let fd = null;
  if (platform === 'win32') { try { fd = fsx.openSync(dwl, fsx.constants.O_RDONLY | UV_FS_O_EXLOCK); } catch { fd = null; } }
  return { dwl, dwl2, fd };
}
/** Tutulan .dwl'yi bırak ve iki dosyayı sil */
function dwlDrop(fsx, h) {
  if (!h) return;
  if (h.fd != null) { try { fsx.closeSync(h.fd); } catch { /* yok */ } }
  for (const p of [h.dwl, h.dwl2]) { try { fsx.unlinkSync(p); } catch { /* yok */ } }
}

module.exports = {
  isDrawing, isDwgData, typeMatches, diskState, bakPathFor, safeWrite, ioMessage, writeSynced, renameRetry,
  dwlPathFor, dwl2PathFor, formatDwl, formatDwl2, parseDwl, parseDwl2, dwlDate, encodeAnsi, decodeText,
  probeHeld, dwlStatus, dwlAsLockInfo, dwlHold, dwlDrop, UV_FS_O_EXLOCK,
};
