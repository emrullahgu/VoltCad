#!/usr/bin/env node
// Ü2.11 gidiş-dönüş raporu: aç → kaydet (her biçim) → yeniden aç → envanter farkı; isteğe bağlı ODA File Converter kapısı.
// Kullanım:
//   node tools/roundtrip-report.mjs [dosya|dizin …] [seçenekler]
// Girdi verilmezse: samples/*.dwg|dxf + kendi üretilen fikstürler + tests/roundtrip/local/ (git dışı, sahibin dosyaları).
// Seçenekler:
//   --formats=a,b        biçimler (varsayılan hepsi): dxf2004, dxf-r12, dwg2000-js, dwg2000-wasm, dwg-inplace
//   --no-samples         samples/ klasörünü alma        --no-fixtures   fikstürleri alma        --no-local   local/ klasörünü alma
//   --tol=1e-6           geometri toleransı              --strict        dönüşümleri de kayıp say
//   --allow-conversions  biçimin zorunlu kılmadığı indirgemeleri de (LEADER → çizgi, ölçü → blok…) dönüşüm say
//   --out=yol.md         rapor yolu (varsayılan tools/.work/roundtrip/rapor.md)
//   --keep=dizin         çıktı dosyalarını sakla (varsayılan tools/.work/roundtrip/cikti, her koşuda temizlenir; --no-keep kapalı).
//                        Verilen klasörde hiçbir şey SİLİNMEZ: yeni ya da boş olmalı (ya da yalnız önceki çıktıları içermeli);
//                        depo kökü/üstü, tests/roundtrip/local/, samples/ ve girdiler reddedilir
//   --oda=yol            ODA File Converter yolu (verilmezse ODA_FILE_CONVERTER ya da bilinen kurulum yolu); --no-oda kapatır
//   --oda-version=ACAD2018   ODA çıktı sürümü
//   --json               rapor verisini JSON olarak da yaz (aynı adla .json)
//   --gate               kayıplı/hatalı koşu ya da ODA başarısızlığı varsa çıkış kodu 1
//   --baseline           tests/roundtrip/baseline.json ile karşılaştır; gerilemede çıkış kodu 1
//   --write-baseline     taban çizgisini (yalnız samples + fikstür) yeniden yaz; yalnız tam koşuda (girdi/--formats/--no-*/--tol/
//                        --allow-conversions yok, atlanan biçim ve hata yok) — kısmi koşu taban çizgisini bozmasın diye
import fs from 'node:fs';
import path from 'node:path';
import { createEnv, pickSavers, sampleSources, localSources, collectSources, runAll, gateFailures, baselineOf, compareBaseline, prepareKeepDir, isSameOrAncestor, BASELINE_FILE, DEFAULT_KEEP_DIR, ROOT } from '../tests/roundtrip/harness.js';
import { buildFixtures } from '../tests/roundtrip/fixtures.js';
import { findOdaConverter } from '../tests/roundtrip/oda.js';
import { toMarkdown, toConsole } from '../tests/roundtrip/report.js';

const argv = process.argv.slice(2);
const flags = new Map(); const inputs = [];
for (const a of argv) {
  if (a.startsWith('--')) { const i = a.indexOf('='); flags.set(i > 0 ? a.slice(2, i) : a.slice(2), i > 0 ? a.slice(i + 1) : true); } else inputs.push(path.resolve(a));
}
if (flags.has('help') || flags.has('h')) {
  console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(1, 26).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
  process.exit(0);
}
const WORK = path.join(ROOT, 'tools', '.work', 'roundtrip');
const outFile = path.resolve(String(flags.get('out') || path.join(WORK, 'rapor.md')));
const keepDir = flags.has('no-keep') ? null : path.resolve(String(flags.get('keep') === true || !flags.has('keep') ? DEFAULT_KEEP_DIR : flags.get('keep')));
if (keepDir) {
  // yalnız varsayılan klasör temizlenir; kullanıcının verdiği klasörde hiçbir şey silinmez (bkz. prepareKeepDir)
  const prep = prepareKeepDir(keepDir, { isDefault: isSameOrAncestor(keepDir, DEFAULT_KEEP_DIR) && isSameOrAncestor(DEFAULT_KEEP_DIR, keepDir), inputs });
  if (!prep.ok) { console.error(prep.error); process.exit(2); }
}
const tol = flags.has('tol') ? Number(flags.get('tol')) : undefined;
if (tol != null && !(tol > 0)) { console.error('--tol pozitif sayı olmalı'); process.exit(2); }

const env = await createEnv();
const partial = inputs.length > 0 || flags.has('formats') || flags.has('no-samples') || flags.has('no-fixtures') || tol != null || flags.has('allow-conversions');
if (flags.has('write-baseline') && partial) {
  console.error('--write-baseline yalnız tam koşuda kullanılır (dosya girdisi, --formats, --no-samples, --no-fixtures, --tol, --allow-conversions olmadan): kısmi koşu taban çizgisinin diğer anahtarlarını siler.');
  process.exit(2);
}
let savers;
try { savers = pickSavers(env, flags.has('formats') ? String(flags.get('formats')).split(',').map((s) => s.trim()).filter(Boolean) : null); }
catch (err) { console.error(err.message); process.exit(2); }

let sources = [];
if (inputs.length) sources = collectSources(inputs, 'arg');
else {
  if (!flags.has('no-samples')) sources.push(...sampleSources());
  if (!flags.has('no-fixtures')) sources.push(...buildFixtures(env));
  if (!flags.has('no-local')) sources.push(...localSources());
}
if (!sources.length) { console.error('Girdi bulunamadı (DWG/DXF).'); process.exit(2); }

let oda = null;
if (!flags.has('no-oda')) {
  const given = flags.get('oda');
  const found = typeof given === 'string' ? (fs.existsSync(given) ? { exe: given, reason: '--oda' } : { exe: null, reason: `--oda gösterdiği dosya yok: ${given}` }) : findOdaConverter();
  oda = { ...found, outVersion: String(flags.get('oda-version') || 'ACAD2018') };
  console.log(found.exe ? `ODA File Converter: ${found.exe}` : `ODA: ${found.reason}`);
}

const report = await runAll(env, sources, { savers, tol, strict: flags.has('strict'), allowConversions: flags.has('allow-conversions'), oda, keepDir });
let base = null;
if (flags.has('baseline') && fs.existsSync(BASELINE_FILE)) {
  // kapsam: --formats ile seçilmeyen biçimler ve kapatılan girdi grupları bilerek dışarıda; seçilip atlanan biçim gerilemedir
  const scope = {
    savers: savers.map((s) => s.id),
    origins: inputs.length ? [] : ['sample', 'fixture'].filter((o) => !flags.has(o === 'sample' ? 'no-samples' : 'no-fixtures')),
  };
  base = compareBaseline(baselineOf(report), JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8')), scope);
}
fs.mkdirSync(path.dirname(outFile), { recursive: true });
fs.writeFileSync(outFile, toMarkdown(report, { baseline: base }));
if (flags.has('json')) fs.writeFileSync(outFile.replace(/\.md$/i, '') + '.json', JSON.stringify(report, null, 1));
if (flags.has('write-baseline')) {
  const bad = report.results.filter((r) => (r.origin === 'sample' || r.origin === 'fixture') && (r.error || r.runs.some((x) => x.verdict === 'HATA' || (x.verdict === 'ATLANDI' && x.note === 'ortamda yok'))));
  if (bad.length) { console.error(`Taban çizgisi yazılmadı: ${bad.length} kaynakta hata ya da ortamda olmayan biçim var (${bad.map((r) => r.label).join(', ')}).`); process.exit(2); }
  fs.writeFileSync(BASELINE_FILE, JSON.stringify(baselineOf(report), null, 1) + '\n'); console.log(`Taban çizgisi yazıldı: ${path.relative(ROOT, BASELINE_FILE)}`);
}
console.log(toConsole(report));
console.log(`\nRapor: ${outFile}${keepDir ? `\nÇıktılar: ${keepDir}` : ''}`);

let code = 0;
if (flags.has('gate')) {
  const fails = gateFailures(report);
  if (fails.length) { console.log(`\nKAPI KAPALI (${fails.length}):\n- ` + fails.join('\n- ')); code = 1; } else console.log('\nKAPI AÇIK: kayıp yok.');
}
if (base) {
  if (base.regressions.length) { console.log(`\nGERİLEME (${base.regressions.length}):\n- ` + base.regressions.join('\n- ')); code = 1; }
  else console.log(`\nTaban çizgisi: gerileme yok${base.improvements.length ? `, ${base.improvements.length} iyileşme (--write-baseline ile güncelleyin)` : ''}.`);
}
process.exit(code);
