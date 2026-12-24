// Ü2.11 gidiş-dönüş düzeneği: aç → kaydet (desteklenen her biçim/sürüm) → yeniden aç → envanter karşılaştırması.
// "Aç" uygulamanın kendi yolunu izler: src/parsecore.js parseDrawing (ayrıştırma işçisiyle aynı kod) + CadDocument.load,
// bütün src/ext/*.js eklentileri main.js'teki gibi (alfabetik, import.meta.glob sırası) yüklenmiş olarak.
// "Kaydet" uygulamadaki yazıcılarla yapılır (KAYITCILAR). Karşılaştırma tests/roundtrip/inventory.js'te.
// Node modülü (DOM yok). Kullanan: tests/roundtrip.test.js, tools/roundtrip-report.mjs. Belge: docs/features/roundtrip-tests.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { parseDrawing } from '../../src/parsecore.js';
import { CadDocument } from '../../src/document.js';
import { writeDxf2004 } from '../../src/dxf2004.js';
import { writeDxf } from '../../src/dxfwriter.js';
import { writeDwgFromDxf, adaptFork, DWG_DXF_OPTS } from '../../src/dwg/pipeline.js';
import { dwgVersionOf, parseR2000, writeR2000 } from '../../src/dwg/inplace/r2000file.js';
import { writeR2004 } from '../../src/dwg/inplace/r2004file.js';
import { InplaceR2010, R2010_VERSIONS } from '../../src/dwg/inplace/r2010edit.js';
import { readInventory, augmentWithDxfScan, compareInventory, inventorySummary, lossSignature, DEFAULT_TOL } from './inventory.js';
import { runOdaCheck } from './oda.js';

export const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const enc = new TextEncoder();
const latin1 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('latin1');
const kindOf = (name) => (/\.dxf$/i.test(name) ? 'dxf' : /\.dwg$/i.test(name) ? 'dwg' : null);
const toAb = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

// ------------------------------------------------------------------ ortam

let extLoaded = null;
/** src/ext/*.js eklentilerini main.js'teki sırayla (import.meta.glob: alfabetik) bir kez yükler */
export function loadExtensions() {
  if (!extLoaded) {
    extLoaded = (async () => {
      const dir = path.join(ROOT, 'src', 'ext');
      const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
      for (const f of files) await import(pathToFileURL(path.join(dir, f)).href);
      return files.length;
    })();
  }
  return extLoaded;
}

/**
 * Düzenek ortamı: LibreDWG (okuma), isteğe bağlı çatal yazma WASM'ı, eklentiler.
 * @param {{ext?: boolean, fork?: boolean}} [opt]
 */
export async function createEnv({ ext = true, fork = true } = {}) {
  const extCount = ext ? await loadExtensions() : 0;
  const lib = await LibreDwg.create(path.join(ROOT, 'node_modules', '@mlightcad', 'libredwg-web', 'wasm') + path.sep);
  const forkJs = path.join(ROOT, 'public', 'wasm', 'libredwg-write.mjs');
  const forkWasm = path.join(ROOT, 'public', 'wasm', 'libredwg-write.wasm');
  const hasFork = !!fork && fs.existsSync(forkJs) && fs.existsSync(forkWasm);
  let factory = null, module = null;
  /** İşçideki gibi: modül bir kez derlenir, her dönüşüm temiz örnekte */
  const newFork = async () => {
    if (!hasFork) return null;
    if (!factory) {
      factory = (await import(pathToFileURL(forkJs).href)).default;
      module = await WebAssembly.compile(fs.readFileSync(forkWasm));
    }
    const M = await factory({ print: () => {}, printErr: () => {}, instantiateWasm(imports, done) { WebAssembly.instantiate(module, imports).then((inst) => done(inst, module)); return {}; } });
    return adaptFork(M);
  };
  return { lib, consts: { Dwg_File_Type, Dwg_Object_Type }, hasFork, newFork, extCount };
}

/** Uygulamanın açma yolu: parseDrawing (işçi) + CadDocument.load (ana iş parçacığı) */
export function openDocument(env, name, bytes) {
  const db = parseDrawing(env.lib, env.consts, name, toAb(bytes));
  const doc = new CadDocument();
  doc.load(db, name);
  return { doc, db };
}

// ------------------------------------------------------------------ kayıtçılar

/** DWG yerinde yazıcı (Ü2.6 PoC) bu sürümü değişiklik olmadan yazabilir mi? */
const inplaceVersion = (bytes) => { const v = dwgVersionOf(bytes); return v === 'AC1015' || R2010_VERSIONS.includes(v) ? v : null; };

/**
 * Desteklenen kayıt biçimleri. Her biri: {id, label, ext, available?(env), applies?(src), save(ctx) → Uint8Array, forcedDowngrades?}
 * ctx: {env, doc, source}. Yeni biçim (ör. DXF 2018, DWG 2018 yerinde kayıt) eklendiğinde buraya bir satır eklenir.
 * forcedDowngrades: hedef sürümün HİÇ taşıyamadığı kaynak türleri (inventory.js DOWNGRADE_CONVERSIONS anahtarları).
 * Yalnız bunların indirgemesi "dönüşüm" sayılır; geri kalan her indirgeme kayıptır. Yazıcının tercihiyle yapılan
 * patlatma (ör. DXF 2004'te LEADER → LWPOLYLINE) buraya EKLENMEZ: kapı onu kayıp olarak gösterir.
 */
/** R2000 (AC1015) sonrası gelen türler: ACAD_TABLE, ARC_DIMENSION, LARGE_RADIAL_DIMENSION (AC1018), MULTILEADER (AC1021) */
const AFTER_R2000 = ['ACAD_TABLE', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'MULTILEADER'];
/** R12 (AC1009) sonrası gelen türler (R13 ve sonrası) */
const AFTER_R12 = [...AFTER_R2000, 'LEADER', 'MLINE', 'REGION', '3DSOLID', 'WIPEOUT'];
export const SAVERS = [
  {
    id: 'dxf2004', label: 'DXF 2004 (AC1018) — varsayılan kayıt (Ctrl+S)', ext: 'dxf',
    forcedDowngrades: ['MULTILEADER'], // AC1018'de MULTILEADER yok (AC1021)
    save: ({ doc }) => enc.encode(writeDxf2004(doc)),
  },
  // DXF 2007–2018: aynı yazıcı + src/dxf/upgrade.js; kaynak yaması kapalı (yeni çizimdeki gibi baştan yazım ölçülür)
  ...[['2007', 'AC1021'], ['2010', 'AC1024'], ['2013', 'AC1027'], ['2018', 'AC1032']].map(([y, ver]) => ({
    id: 'dxf' + y, label: `DXF ${y} (${ver}) — baştan yazım`, ext: 'dxf', forcedDowngrades: [],
    save: ({ doc }) => enc.encode(writeDxf2004(doc, { version: ver, patch: false })),
  })),
  {
    id: 'dxf-r12', label: 'DXF R12 (AC1009)', ext: 'dxf',
    forcedDowngrades: AFTER_R12,
    save: ({ doc }) => enc.encode(writeDxf(doc)),
  },
  {
    id: 'dwg2000-js', label: 'DWG R2000 (AC1015) — yerleşik JS yazıcı (deneysel)', ext: 'dwg', forcedDowngrades: AFTER_R2000,
    save: ({ env, doc }) => writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: Dwg_File_Type.DWG }).bytes,
  },
  {
    id: 'dwg2000-wasm', label: 'DWG R2000 (AC1015) — çatal LibreDWG WASM (deneysel)', ext: 'dwg', forcedDowngrades: AFTER_R2000,
    available: (env) => env.hasFork,
    save: async ({ env, doc }) => writeDwgFromDxf(writeDxf2004(doc, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm', dwgType: Dwg_File_Type.DWG }).bytes,
  },
  {
    // Ü2.6 PoC: belge modelinden değil kaynak baytlardan; değişiklik olmadan yazılır (normal kayda bağlı değil)
    id: 'dwg-inplace', label: 'DWG yerinde kayıt, değişiklik yok (Ü2.6 PoC, deneysel)', ext: 'dwg',
    applies: (src) => src.kind === 'dwg' && !!inplaceVersion(src.bytes),
    save: ({ source }) => {
      const v = inplaceVersion(source.bytes);
      if (v === 'AC1015') return writeR2000(parseR2000(source.bytes)).bytes;
      return writeR2004(new InplaceR2010(source.bytes).doc, {}, { level: 1 }).bytes;
    },
  },
];

/** Seçilen kayıtçılar: ids boşsa hepsi; ortamda olmayanlar (çatal WASM yoksa) {skip} ile döner */
export function pickSavers(env, ids = null) {
  const want = ids && ids.length ? new Set(ids) : null;
  const unknown = want ? [...want].filter((id) => !SAVERS.some((s) => s.id === id)) : [];
  if (unknown.length) throw new Error(`Bilinmeyen biçim: ${unknown.join(', ')} (geçerli: ${SAVERS.map((s) => s.id).join(', ')})`);
  return SAVERS.filter((s) => !want || want.has(s.id)).map((s) => ({ ...s, skip: s.available && !s.available(env) ? 'ortamda yok' : null }));
}

// ------------------------------------------------------------------ kaynaklar

/** Dosya/dizin listesinden DWG/DXF kaynakları (dizinler özyinelemeli); origin: 'sample' | 'local' | 'arg' */
export function collectSources(paths, origin = 'arg') {
  const out = [];
  const walk = (p) => {
    let st; try { st = fs.statSync(p); } catch { return; }
    if (st.isDirectory()) { for (const f of fs.readdirSync(p).sort()) walk(path.join(p, f)); return; }
    const kind = kindOf(p);
    if (!kind) return;
    out.push({ label: path.relative(ROOT, p).split(path.sep).join('/') || path.basename(p), name: path.basename(p), kind, origin, file: p, bytes: new Uint8Array(fs.readFileSync(p)) });
  };
  for (const p of paths) walk(p);
  return out;
}

/** Depodaki örnekler (samples/*.dwg|dxf) */
export const sampleSources = () => collectSources([path.join(ROOT, 'samples')], 'sample').filter((s) => !s.label.includes('/plugins/'));
/** Sahibin yerel AutoCAD dosyaları (git dışı): tests/roundtrip/local/ */
export const LOCAL_DIR = path.join(ROOT, 'tests', 'roundtrip', 'local');
export const localSources = () => (fs.existsSync(LOCAL_DIR) ? collectSources([LOCAL_DIR], 'local') : []);

// ------------------------------------------------------------------ çalıştırma

function sourceInventory(env, kind, bytes) {
  const inv = readInventory(env.lib, bytes, { kind, fileType: env.consts.Dwg_File_Type });
  return kind === 'dxf' ? augmentWithDxfScan(inv, latin1(bytes)) : inv;
}

/**
 * Tek kaynak için gidiş-dönüş.
 * @param {object} env createEnv sonucu
 * @param {{label, name, kind, bytes, origin}} source
 * @param {{savers?: object[], tol?: number, strict?: boolean, allowConversions?: boolean, oda?: object|null, keepDir?: string|null}} [opt]
 *   allowConversions: bütün indirgemeleri "dönüşüm" say (varsayılan: yalnız kayıtçının forcedDowngrades listesi)
 * @returns {Promise<object>} sonuç: {label, kind, origin, size, source: özet, open, runs: [...]}
 */
export async function runRoundtrip(env, source, { savers = pickSavers(env), tol = DEFAULT_TOL, strict = false, allowConversions = false, oda = null, keepDir = null } = {}) {
  const res = { label: source.label, name: source.name, kind: source.kind, origin: source.origin, size: source.bytes.length, runs: [] };
  const t0 = Date.now();
  const srcInv = sourceInventory(env, source.kind, source.bytes);
  res.source = inventorySummary(srcInv);
  if (srcInv.fatal) { res.error = `Kaynak LibreDWG ile okunamadı (hata kodu ${srcInv.error | 0})`; return res; }
  let opened = null;
  try { opened = openDocument(env, source.name, source.bytes); res.open = { ok: true, items: opened.doc.items.size, ms: Date.now() - t0 }; }
  catch (err) { res.open = { ok: false, error: String(err?.message || err) }; }
  for (const sv of savers) {
    const run = { saver: sv.id, label: sv.label, ext: sv.ext };
    res.runs.push(run);
    if (sv.skip) { run.verdict = 'ATLANDI'; run.note = sv.skip; continue; }
    if (sv.applies && !sv.applies(source)) { run.verdict = 'ATLANDI'; run.note = 'bu kaynağa uygulanmaz'; continue; }
    if (!opened && sv.id !== 'dwg-inplace') { run.verdict = 'HATA'; run.error = 'kaynak VoltCAD\'de açılamadı'; continue; }
    // her kayıtçı yeni açılmış belgeyle çalışır: bir yazıcının belgede bıraktığı durum diğerini etkilemez
    let doc = null;
    if (opened) { try { doc = openDocument(env, source.name, source.bytes).doc; } catch { doc = null; } }
    const ts = Date.now();
    let bytes;
    try { bytes = await sv.save({ env, doc, source }); }
    catch (err) { run.verdict = 'HATA'; run.error = `kayıt: ${err?.message || err}`; continue; }
    run.ms = Date.now() - ts; run.size = bytes.length;
    const outName = source.name.replace(/\.(dwg|dxf)$/i, '') + '__' + sv.id + '.' + sv.ext;
    if (keepDir) {
      try { fs.mkdirSync(keepDir, { recursive: true }); run.file = path.join(keepDir, safeName(source.label) + '__' + sv.id + '.' + sv.ext); fs.writeFileSync(run.file, bytes); } catch (err) { run.keepError = String(err?.message || err); }
    }
    const outInv = sourceInventory(env, sv.ext, bytes);
    run.output = inventorySummary(outInv);
    try { const r = openDocument(env, outName, bytes); run.reopen = { ok: true, items: r.doc.items.size }; }
    catch (err) { run.reopen = { ok: false, error: String(err?.message || err) }; }
    const cmp = compareInventory(srcInv, outInv, { tol, allowDowngrades: allowConversions ? true : (sv.forcedDowngrades || []) });
    if (run.reopen && !run.reopen.ok) cmp.losses.push({ cat: 'okuma', subject: 'voltcad-yeniden-acma', count: 1, detail: run.reopen.error });
    run.losses = cmp.losses; run.conversions = cmp.conversions; run.warnings = cmp.warnings; run.rows = cmp.rows;
    run.signature = lossSignature(cmp);
    run.verdict = cmp.losses.length ? 'KAYIPLI' : cmp.conversions.length ? (strict ? 'KAYIPLI' : 'DÖNÜŞÜMLÜ') : 'KAYIPSIZ';
    if (oda && oda.exe) {
      run.oda = runOdaCheck(bytes, { ...oda, name: outName });
      if (run.oda.status === 'pass' && run.oda.output) {
        const odaInv = sourceInventory(env, 'dxf', run.oda.output);
        // bağımsız yeniden okuma: ODA'nın denetimi (audit) bozuk nesneyi .err yazmadan atarsa burada görünür.
        // Yalnız temsil değişimlerine (LWPOLYLINE ↔ POLYLINE) izin verilir; indirgeme ve her kayıp kapıyı kapatır.
        const oc = compareInventory(outInv, odaInv, { tol: Math.max(tol, 1e-6), allowDowngrades: false });
        run.oda.reread = { summary: inventorySummary(odaInv), losses: oc.losses };
        if (odaInv.fatal) { run.oda.status = 'fail'; run.oda.message = 'ODA çıktısı LibreDWG ile okunamadı'; }
        else if (oc.losses.length) { run.oda.status = 'fail'; run.oda.message = `ODA çıktısında VoltCAD çıktısına göre ${oc.losses.length} kayıp (bozuk nesne atılmış olabilir)`; }
      }
      delete run.oda.output;
    }
  }
  res.ms = Date.now() - t0;
  return res;
}

const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '_').replace(/\.(dwg|dxf)$/i, '');

/** Bütün kaynaklar → rapor verisi */
export async function runAll(env, sources, opt = {}) {
  const results = [];
  for (const s of sources) results.push(await runRoundtrip(env, s, opt));
  return { date: new Date().toISOString(), tol: opt.tol ?? DEFAULT_TOL, strict: !!opt.strict, allowConversions: !!opt.allowConversions, oda: opt.oda ? { exe: opt.oda.exe || null, reason: opt.oda.reason || null } : null, results };
}

/** Kapı: kayıplı (ya da hata veren) koşu var mı? ODA "fail" de kapıyı kapatır */
export function gateFailures(report) {
  const out = [];
  for (const r of report.results) {
    if (r.error) out.push(`${r.label}: ${r.error}`);
    for (const run of r.runs) {
      if (run.verdict === 'KAYIPLI' || run.verdict === 'HATA') out.push(`${r.label} → ${run.saver}: ${run.verdict}`);
      if (run.oda?.status === 'fail') out.push(`${r.label} → ${run.saver}: ODA başarısız`);
    }
  }
  return out;
}

// ------------------------------------------------------------------ taban çizgisi

/** Rapordan taban çizgisi: {"etiket|biçim": {"kategori:konu": sayı}} (yalnız depo örnekleri ve fikstürler) */
export function baselineOf(report, { origins = ['sample', 'fixture'] } = {}) {
  const b = {};
  for (const r of report.results) {
    if (!origins.includes(r.origin)) continue;
    for (const run of r.runs) if (run.signature) b[`${r.label}|${run.saver}`] = Object.fromEntries(Object.entries(run.signature).sort());
  }
  return Object.fromEntries(Object.entries(b).sort());
}

/** Taban çizgisi anahtarının kaynak kökeni ('fikstur/…' → fixture, gerisi sample) */
export const baselineOriginOf = (key) => (String(key).startsWith('fikstur/') ? 'fixture' : 'sample');

/**
 * Gerileme denetimi: taban çizgisinde olmayan kayıp ya da artan sayı → gerileme. Azalan kayıp → iyileşme (taban güncellenebilir).
 * Taban çizgisinde olup bu koşuda sonucu olmayan anahtar da gerilemedir: kayıtçı HATA verdi, kaynak okunamadı,
 * kayıtçı ortamda olmadığı için atlandı ya da örnek silindi. Bilerek dışarıda bırakılan kapsam scope ile verilir.
 * @param {object} current baselineOf(rapor)
 * @param {object} baseline baseline.json
 * @param {{savers?: string[]|null, origins?: string[]|null, labels?: string[]|null}} [scope]
 *   savers: bu koşuda SEÇİLEN kayıtçılar (--formats); origins: alınan kaynak grupları ('sample', 'fixture');
 *   labels: yalnız bu kaynaklar (komut satırında dosya verildiğinde). Verilmeyen ölçüt kapsamı daraltmaz.
 * @returns {{regressions: string[], improvements: string[]}}
 */
export function compareBaseline(current, baseline, { savers = null, origins = null, labels = null } = {}) {
  const regressions = [], improvements = [];
  for (const [key, sig] of Object.entries(current)) {
    const base = baseline[key];
    if (!base) { if (Object.keys(sig).length) regressions.push(`${key}: taban çizgisinde yok (${Object.keys(sig).join(', ')})`); continue; }
    for (const [k, n] of Object.entries(sig)) if (n > (base[k] || 0)) regressions.push(`${key}: ${k} ${base[k] || 0} → ${n}`);
    for (const [k, n] of Object.entries(base)) if ((sig[k] || 0) < n) improvements.push(`${key}: ${k} ${n} → ${sig[k] || 0}`);
  }
  for (const key of Object.keys(baseline)) {
    if (key in current) continue;
    const i = key.lastIndexOf('|');
    const label = key.slice(0, i), saver = key.slice(i + 1);
    if (savers && !savers.includes(saver)) continue;
    if (origins && !origins.includes(baselineOriginOf(label))) continue;
    if (labels && !labels.includes(label)) continue;
    regressions.push(`${key}: bu koşuda sonuç yok (kayıt hatası, okunamayan kaynak, ortamda olmayan biçim ya da silinmiş örnek)`);
  }
  return { regressions, improvements };
}
export const BASELINE_FILE = path.join(ROOT, 'tests', 'roundtrip', 'baseline.json');

// ------------------------------------------------------------------ çıktı klasörü güvenliği

/** a, b'nin kendisi ya da üst klasörü mü (Windows'ta büyük/küçük harf duyarsız) */
export function isSameOrAncestor(a, b) {
  const norm = (p) => { const r = path.resolve(p); return process.platform === 'win32' ? r.toLowerCase() : r; };
  const rel = path.relative(norm(a), norm(b));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Varsayılan çıktı klasörü (yalnız bu klasör her koşuda temizlenir) */
export const DEFAULT_KEEP_DIR = path.join(ROOT, 'tools', '.work', 'roundtrip', 'cikti');
/** Bu aracın yazdığı çıktı adı: <etiket>__<kayıtçı>.<dwg|dxf> */
export const isKeepOutputName = (name) => new RegExp(`__(${SAVERS.map((s) => s.id.replace(/[-]/g, '\\-')).join('|')})\\.(dwg|dxf)$`, 'i').test(name);

/**
 * Çıktı klasörünü hazırlar; kullanıcının verdiği klasörde HİÇBİR ŞEY silinmez.
 * - Varsayılan klasör (tools/.work/roundtrip/cikti): önceki koşunun çıktıları silinir.
 * - Kullanıcı klasörü: depo kökü ya da üstü, tests/roundtrip/local/ ve samples/ (ve içleri), girdi dosya/klasörleri reddedilir;
 *   klasör yoksa oluşturulur; varsa boş olmalı ya da yalnız bu aracın önceki çıktılarını (…__<kayıtçı>.dwg|dxf) içermeli
 *   (bunların üstüne yazılır, silinmez).
 * @param {string} dir mutlak yol
 * @param {{isDefault?: boolean, inputs?: string[], root?: string, fsImpl?: object}} [opt]
 * @returns {{ok: true, cleared: boolean} | {ok: false, error: string}}
 */
export function prepareKeepDir(dir, { isDefault = false, inputs = [], root = ROOT, fsImpl = fs } = {}) {
  const abs = path.resolve(dir);
  if (isDefault && isSameOrAncestor(path.join(root, 'tools', '.work'), abs) && !isSameOrAncestor(abs, root)) {
    try { fsImpl.rmSync(abs, { recursive: true, force: true }); } catch { /* yok say */ }
    return { ok: true, cleared: true };
  }
  if (isSameOrAncestor(abs, root)) return { ok: false, error: `--keep depo kökü ya da üst klasörü olamaz: ${abs}` };
  for (const p of [path.join(root, 'tests', 'roundtrip', 'local'), path.join(root, 'samples')]) {
    if (isSameOrAncestor(p, abs) || isSameOrAncestor(abs, p)) return { ok: false, error: `--keep korunan klasörle çakışıyor (${path.relative(root, p)}): ${abs}` };
  }
  for (const p of inputs) if (isSameOrAncestor(p, abs) || isSameOrAncestor(abs, p)) return { ok: false, error: `--keep girdiyle çakışıyor (${p}): ${abs}` };
  let st = null;
  try { st = fsImpl.statSync(abs); } catch { st = null; }
  if (st && !st.isDirectory()) return { ok: false, error: `--keep bir klasör olmalı: ${abs}` };
  if (st) {
    const foreign = fsImpl.readdirSync(abs).filter((n) => !isKeepOutputName(n));
    if (foreign.length) return { ok: false, error: `--keep klasörü boş değil (${foreign.length} başka dosya, ör. ${foreign[0]}); boş ya da yeni bir klasör verin: ${abs}` };
  }
  return { ok: true, cleared: false };
}
