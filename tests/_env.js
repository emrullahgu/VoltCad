// Testler için platformdan bağımsız ortak yardımcılar (Windows / macOS / Ubuntu).
// - Geçici dizin: os.tmpdir() + mkdtemp; süreç sonunda silinir (sabit /tmp yok).
// - Dış araçlar (python/ezdxf, poppler, LibreOffice, bash, git): bir kez algılanır, yoksa test atlanır.
// - Süre eşikleri: VC_TEST_TIME_FACTOR (varsayılan 1) ile ölçeklenir; CI ör. 4 verebilir.
// - PDF sayfa sayısı/boyutu: poppler olmadan saf JS ile okunur.
// Bu dosya `tests/*.test.js` desenine uymaz; tek başına test olarak çalışmaz.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// ---------------------------------------------------------------- süre eşikleri
const f = Number(process.env.VC_TEST_TIME_FACTOR);
/** Süre eşiği çarpanı (≥ 1). CI yükü altında eşikleri gevşetmek için. */
export const TIME_FACTOR = Number.isFinite(f) && f > 0 ? Math.max(1, f) : 1;
/** `ms` milisaniyelik eşiği ortam çarpanıyla ölçekler. */
export const budget = (n) => n * TIME_FACTOR;
/** `fn`'yi `runs` kez çalıştırıp en kısa süreyi (ms) ve son sonucu döndürür. */
export function bestOf(runs, fn) {
  let best = Infinity, result;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    result = fn();
    best = Math.min(best, performance.now() - t);
  }
  return { ms: best, result };
}

// ---------------------------------------------------------------- geçici dizinler
const made = [];
let hooked = false;
function cleanup() {
  for (const d of made.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* yok say */ } }
}
/** os.tmpdir() altında benzersiz bir dizin oluşturur; süreç biterken silinir. */
export function tmpDir(prefix = 'vc-test-') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(d);
  if (!hooked) { hooked = true; process.on('exit', cleanup); }
  return d;
}
let shared = null;
/** Bu test dosyası için ortak geçici dizinde `name` yolu. */
export function tmpFile(name) {
  if (!shared) shared = tmpDir('vc-test-');
  return path.join(shared, name);
}

// ---------------------------------------------------------------- dış araçlar
const cache = new Map();
/** `cmd args…` çalıştırılabiliyor mu (ENOENT değil ve çıkış kodu kabul edilebilir)? Önbellekli. */
export function hasTool(cmd, args = ['--version'], { okStatus = null } = {}) {
  const key = JSON.stringify([cmd, args, okStatus]);
  if (cache.has(key)) return cache.get(key);
  let ok = false;
  try {
    const r = spawnSync(cmd, args, { stdio: 'ignore', timeout: 30000, windowsHide: true });
    ok = !r.error && (okStatus ? okStatus.includes(r.status) : r.status === 0);
  } catch { ok = false; }
  cache.set(key, ok);
  return ok;
}

/**
 * CI'da bir aracın yokluğu testleri sessizce atlatmasın diye: VC_REQUIRE_TOOLS (virgülle ayrılmış,
 * ör. `ezdxf,poppler,python`) içinde adı geçen araç bulunamazsa algılayıcı fırlatır; test dosyası
 * (ya da test) "atlandı" yerine başarısız olur. Adlar: python, ezdxf, poppler, soffice, bash, git.
 * `found` doğruluk değeriyse aynen döner.
 */
export function requireTool(name, found, env = process.env) {
  if (found) return found;
  const req = String(env.VC_REQUIRE_TOOLS || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (req.includes(name) || req.includes('all')) {
    throw new Error(`${name} gerekli (VC_REQUIRE_TOOLS=${env.VC_REQUIRE_TOOLS}) ama bulunamadı; CI kurulumunu denetleyin`);
  }
  return found;
}

// Python: Windows'ta çoğunlukla `python`/`py`, Unix'te `python3`. WindowsApps altındaki
// Microsoft Store kısayolu `python3` çalışır görünür ama 9009 ile çıkar — çıkış kodu denetlenir.
// Python çocuk süreçlerinin UTF-8 yazması için (Windows'ta cp1252 yerine).
if (process.env.PYTHONUTF8 == null) process.env.PYTHONUTF8 = '1';
if (process.env.PYTHONIOENCODING == null) process.env.PYTHONIOENCODING = 'utf-8';
const PY_CANDIDATES = process.platform === 'win32' ? ['python', 'py', 'python3'] : ['python3', 'python'];
/** Verilen modülleri içe aktarabilen ilk Python komutu; yoksa null. */
export function pythonWith(...mods) {
  const code = mods.length ? `import ${mods.join(', ')}` : 'import sys';
  for (const c of [process.env.VC_PYTHON, ...PY_CANDIDATES].filter(Boolean)) {
    if (hasTool(c, ['-c', code])) return c;
  }
  return null;
}
/** Çıplak Python (yalnız standart kitaplık); yoksa null. Tembel + önbellekli. */
export const python = () => requireTool('python', pythonWith());
/** ezdxf kurulu Python komutu (DXF denetimleri için); yoksa null. */
export const ezdxfPython = () => requireTool('ezdxf', pythonWith('ezdxf'));

/**
 * poppler-utils aracı (pdftotext / pdfinfo / pdftoppm) var mı? Aynı adlı xpdf araçları
 * (ör. Git for Windows ile gelen pdftotext 4.x) Türkçe metni Latin-1 verir ve seçenekleri
 * farklıdır; bu yüzden sürüm çıktısında "Poppler" aranır. Önbellekli.
 */
export function hasPoppler(tool = 'pdftotext') {
  const key = 'poppler:' + tool;
  if (cache.has(key)) return cache.get(key);
  let ok = false;
  try {
    const r = spawnSync(tool, ['-v'], { encoding: 'utf8', timeout: 30000, windowsHide: true });
    ok = !r.error && /poppler/i.test(`${r.stdout || ''}${r.stderr || ''}`);
  } catch { ok = false; }
  cache.set(key, ok);
  return ok;
}
export const hasPdftotext = () => requireTool('poppler', hasPoppler('pdftotext'));
export const hasPdfinfo = () => requireTool('poppler', hasPoppler('pdfinfo'));

/** bash (Windows'ta Git Bash) ve git. */
export const hasBash = () => requireTool('bash', hasTool('bash', ['-c', 'exit 0']));
export const hasGit = () => requireTool('git', hasTool('git', ['--version']));

/** LibreOffice soffice: önce SOFFICE ortam değişkeni, sonra bilinen konumlar, sonra PATH. */
export function findSoffice() {
  const known = [process.env.SOFFICE,
    'C:/Program Files/LibreOffice/program/soffice.exe', 'C:/Program Files (x86)/LibreOffice/program/soffice.exe',
    '/usr/bin/soffice', '/usr/local/bin/soffice', '/usr/lib/libreoffice/program/soffice', '/snap/bin/libreoffice',
    '/Applications/LibreOffice.app/Contents/MacOS/soffice'].find((p) => p && fs.existsSync(p));
  if (known) return known;
  for (const c of ['soffice', 'libreoffice']) if (hasTool(c, ['--version'])) return c;
  return requireTool('soffice', null);
}

// ---------------------------------------------------------------- sembolik bağ
/** Sembolik bağ yetkisizliği hata kodları (Windows'ta yönetici / Geliştirici Modu yoksa EPERM). */
export const SYMLINK_DENIED = new Set(['EPERM', 'EACCES', 'ENOSYS']);
/** Sembolik bağ oluşturur; yetki yoksa t.skip çağırıp false döndürür, diğer hataları fırlatır. */
export function trySymlink(t, target, linkPath, type) {
  try { fs.symlinkSync(target, linkPath, type); return true; } catch (err) {
    if (SYMLINK_DENIED.has(err.code)) { t.skip('sembolik bağ için yetki yok'); return false; }
    throw err;
  }
}

// ---------------------------------------------------------------- satır sonları
/** CRLF/CR → LF (git autocrlf ile çekilmiş fikstürleri karşılaştırmak için). */
export const lf = (s) => String(s).replace(/\r\n?/g, '\n');

// ---------------------------------------------------------------- PDF (saf JS)
/**
 * Sıkıştırılmamış nesne yapılı PDF'te sayfa ağacını okur: { count, pages: [{ w, h }] }.
 * count: kök /Pages nesnesindeki /Count; pages: her /Type /Page nesnesinin /MediaBox'ı
 * (yoksa üst /Pages'ten devralınan). Nesne akışlı (ObjStm) PDF'lerde pages boş kalabilir.
 */
export function pdfPageInfo(bytes) {
  const s = Buffer.from(bytes).toString('latin1');
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b([\s\S]*?)\bendobj/g;
  let m;
  while ((m = re.exec(s))) {
    let body = m[3];
    const st = body.indexOf('stream');
    if (st >= 0) body = body.slice(0, st);
    objs.set(Number(m[1]), body);
  }
  const box = (b) => {
    const mb = /\/MediaBox\s*\[\s*([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)\s*\]/.exec(b);
    return mb ? { w: +mb[3] - +mb[1], h: +mb[4] - +mb[2] } : null;
  };
  const isPages = (b) => /\/Type\s*\/Pages\b/.test(b);
  const isPage = (b) => /\/Type\s*\/Page(?![A-Za-z])/.test(b);
  const rootRef = /\/Root\s+(\d+)\s+\d+\s+R/.exec(s);
  const catalog = rootRef ? objs.get(Number(rootRef[1])) : [...objs.values()].find((b) => /\/Type\s*\/Catalog\b/.test(b));
  const pagesRef = catalog && /\/Pages\s+(\d+)\s+\d+\s+R/.exec(catalog);
  const pages = [];
  let count = null;
  const walk = (id, inherited, depth) => {
    const b = objs.get(id);
    if (!b || depth > 64) return;
    const own = box(b) || inherited;
    if (isPages(b)) {
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(b);
      if (kids) for (const k of kids[1].matchAll(/(\d+)\s+\d+\s+R/g)) walk(Number(k[1]), own, depth + 1);
    } else if (isPage(b)) pages.push(own || { w: NaN, h: NaN });
  };
  if (pagesRef) {
    const rootPages = objs.get(Number(pagesRef[1]));
    const c = rootPages && /\/Count\s+(\d+)/.exec(rootPages);
    if (c) count = Number(c[1]);
    walk(Number(pagesRef[1]), null, 0);
  }
  if (!pagesRef) for (const b of objs.values()) if (isPage(b)) pages.push(box(b) || { w: NaN, h: NaN });
  return { count: count ?? pages.length, pages };
}
