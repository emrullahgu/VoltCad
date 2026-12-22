// Ü2.11 isteğe bağlı ODA File Converter kapısı: VoltCAD'in yazdığı dosyayı bağımsız bir okuyucuyla (ODA) açtırır.
// ODA File Converter VoltCAD ile DAĞITILMAZ ve otomatik İNDİRİLMEZ (lisansı GPL-3 ile uyumsuz, ücretsiz ama kayıt ister).
// Sahip kendisi kurarsa bulunur (ODA_FILE_CONVERTER ortam değişkeni ya da bilinen kurulum yolları) ve child_process ile
// kabuk kullanılmadan (argüman dizisi) çalıştırılır; yoksa denetim temizce "atlandı" olur.
// Komut satırı biçimi (ODA belgesi): ODAFileConverter <girdi dizini> <çıktı dizini> <sürüm> <tür> <özyinele 0|1> <denetle 0|1> [süzgeç]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

export const ODA_ENV = 'ODA_FILE_CONVERTER';
export const ODA_VERSIONS = ['ACAD9', 'ACAD10', 'ACAD12', 'ACAD13', 'ACAD14', 'ACAD2000', 'ACAD2004', 'ACAD2007', 'ACAD2010', 'ACAD2013', 'ACAD2018'];

/** Bilinen kurulum yerleri (platforma göre) */
function candidates(platform, env, listDir) {
  const out = [];
  if (platform === 'win32') {
    for (const base of [env.ProgramFiles, env['ProgramFiles(x86)'], 'C:\\Program Files', 'C:\\Program Files (x86)'].filter(Boolean)) {
      const oda = path.win32.join(base, 'ODA');
      for (const d of listDir(oda).filter((n) => /^ODAFileConverter/i.test(n)).sort().reverse()) out.push(path.win32.join(oda, d, 'ODAFileConverter.exe'));
    }
  } else if (platform === 'darwin') {
    out.push('/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter');
  } else {
    out.push('/usr/bin/ODAFileConverter', '/usr/local/bin/ODAFileConverter');
    for (const d of listDir('/opt').filter((n) => /^ODAFileConverter/i.test(n)).sort().reverse()) out.push(path.posix.join('/opt', d, 'ODAFileConverter'));
  }
  return out;
}

/**
 * ODA File Converter'ı bul. Önce ortam değişkeni (ODA_FILE_CONVERTER), sonra bilinen kurulum yolları.
 * @returns {{exe: string|null, reason: string}}
 */
export function findOdaConverter({ env = process.env, platform = process.platform, exists = fs.existsSync, listDir = safeList } = {}) {
  const given = env[ODA_ENV];
  if (given) return exists(given) ? { exe: given, reason: `${ODA_ENV} ortam değişkeni` } : { exe: null, reason: `${ODA_ENV} gösterdiği dosya yok: ${given}` };
  for (const c of candidates(platform, env, listDir)) if (exists(c)) return { exe: c, reason: 'bilinen kurulum yolu' };
  return { exe: null, reason: 'ODA File Converter kurulu değil (denetim atlandı)' };
}
function safeList(d) { try { return fs.readdirSync(d); } catch { return []; } }

/**
 * Tek dosyayı ODA File Converter ile (denetim açık) DXF'e çevirtir; çıktıyı ve hata günlüklerini toplar.
 * @param {Uint8Array} bytes VoltCAD çıktısı
 * @param {{exe: string, prefixArgs?: string[], name: string, outVersion?: string, outType?: 'DXF'|'DWG', audit?: boolean, timeout?: number}} opt
 *   prefixArgs: exe'den önce verilecek argümanlar (ör. Linux'ta xvfb-run sarmalayıcısı ya da testlerde node + sahte betik)
 *   Başarı için üçü birden gerekir: çıkış kodu 0, çıktı dosyası, boş .err/.log. (Ardından harness.js çıktıyı LibreDWG ile
 *   yeniden okuyup VoltCAD çıktısıyla karşılaştırır; kayıp varsa sonuç yine 'fail' olur.)
 * @returns {{status: 'pass'|'fail'|'skip', exitCode?: number|null, message?: string, errors?: {file: string, text: string}[], output?: Uint8Array, ms?: number}}
 */
export function runOdaCheck(bytes, { exe, prefixArgs = [], name, outVersion = 'ACAD2018', outType = 'DXF', audit = true, timeout = 180000 } = {}) {
  if (!exe) return { status: 'skip', message: 'ODA File Converter yok' };
  if (!ODA_VERSIONS.includes(outVersion)) return { status: 'fail', message: `Geçersiz ODA sürümü: ${outVersion}` };
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-oda-'));
  const t0 = Date.now();
  try {
    const inDir = path.join(work, 'girdi'), outDir = path.join(work, 'cikti');
    fs.mkdirSync(inDir); fs.mkdirSync(outDir);
    const base = String(name || 'cizim.dwg').replace(/[\\/:*?"<>|]+/g, '_');
    fs.writeFileSync(path.join(inDir, base), bytes);
    const filter = '*.' + base.split('.').pop().toUpperCase();
    const tail = [inDir, outDir, outVersion, outType, '0', audit ? '1' : '0', filter];
    const cmd = prefixArgs.length ? prefixArgs[0] : exe;
    const argv = prefixArgs.length ? [...prefixArgs.slice(1), exe, ...tail] : tail;
    const r = spawnSync(cmd, argv, { timeout, windowsHide: true, encoding: 'utf8', shell: false });
    const ms = Date.now() - t0;
    if (r.error) return { status: 'fail', exitCode: null, message: `çalıştırılamadı: ${r.error.code || r.error.message}`, ms };
    const files = fs.readdirSync(outDir);
    const errors = files.filter((f) => /\.(err|log)$/i.test(f)).map((f) => ({ file: f, text: fs.readFileSync(path.join(outDir, f), 'utf8').trim().slice(0, 2000) })).filter((e) => e.text);
    const outExt = '.' + outType.toLowerCase();
    const produced = files.find((f) => f.toLowerCase().endsWith(outExt) && f.toLowerCase().startsWith(base.replace(/\.[^.]+$/, '').toLowerCase()));
    if (!produced) return { status: 'fail', exitCode: r.status, message: 'ODA çıktı üretmedi', errors, ms, stderr: String(r.stderr || '').trim().slice(0, 500) };
    const output = new Uint8Array(fs.readFileSync(path.join(outDir, produced)));
    // sıfır olmayan çıkış kodu (ya da sinyalle sonlanma: status null) çıktı olsa bile başarısızlıktır
    if (r.status !== 0) return { status: 'fail', exitCode: r.status, message: r.status == null ? `ODA sinyalle sonlandı (${r.signal || '?'})` : `ODA sıfır olmayan çıkış kodu döndürdü (${r.status})`, errors, output, ms, stderr: String(r.stderr || '').trim().slice(0, 500) };
    if (errors.length) return { status: 'fail', exitCode: r.status, message: 'ODA denetimi hata bildirdi', errors, output, ms };
    return { status: 'pass', exitCode: r.status, errors, output, ms };
  } finally {
    try { fs.rmSync(work, { recursive: true, force: true }); } catch { /* yok say */ }
  }
}
