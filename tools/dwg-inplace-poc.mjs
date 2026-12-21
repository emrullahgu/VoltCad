// DWG yerinde düzenleme PoC (Ü2.6) sınama aracı — depodaki örnekler + isteğe bağlı AutoCAD üretimi dosyalar.
// Kullanım:
//   node tools/dwg-inplace-poc.mjs [dosya|dizin ...] [--out=dizin] [--json] [--level=0|1]
//   (argüman yoksa samples/ ve tests/fixtures/ altındaki tüm .dwg dosyaları)
// Her dosya için: kap ve CRC/sağlama denetimi, değişiklik yapmadan yeniden yazma, düzenleme (R2000: LINE uzat + LINE ekle + POINT sil;
// R2010+: LINE uzat), aynı LibreDWG (libredwg-web) ile yeniden okuma, değişmeyen nesnelerin bayt bayt korunması, süreler.
// Düzenlenmiş dosyalar --out dizinine (varsayılan tools/.work/dwg-inplace/) yazılır: ODA File Converter / AutoCAD ile EL İLE açarak
// denetlemek içindir (ODA araçları dağıtılmaz ve çağrılmaz). Ağ erişimi yoktur. Rapor: docs/arastirma/2026-12-21-dwg-poc.md
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LibreDwg } from '@mlightcad/libredwg-web';
import { runInplaceChecks } from '../src/dwg/inplace/harness.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const args = process.argv.slice(2);
const opt = Object.fromEntries(args.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
const inputs = args.filter((a) => !a.startsWith('--'));
const outDir = path.resolve(String(opt.out || path.join(root, 'tools', '.work', 'dwg-inplace')));
const level = opt.level === '0' ? 0 : 1;

function walk(p, acc) {
  if (!fs.existsSync(p)) return acc;
  const st = fs.statSync(p);
  if (st.isDirectory()) for (const f of fs.readdirSync(p)) walk(path.join(p, f), acc);
  else if (/\.dwg$/i.test(p)) acc.push(p);
  return acc;
}
const files = (inputs.length ? inputs : [path.join(root, 'samples'), path.join(root, 'tests', 'fixtures')]).reduce((a, p) => walk(path.resolve(p), a), []);
if (!files.length) { console.error('DWG dosyası bulunamadı'); process.exit(2); }

// LibreDWG okuma uyarılarını (stderr/stdout gürültüsü) bastır
const origLog = console.log; const quiet = () => {};
const lib = await LibreDwg.create(path.join(root, 'node_modules/@mlightcad/libredwg-web/wasm') + '/');
fs.mkdirSync(outDir, { recursive: true });

const rows = [];
for (const f of files) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  console.log = quiet;
  let r;
  try { r = runInplaceChecks(bytes, { lib, level }); } finally { console.log = origLog; }
  r.file = path.relative(root, f);
  if (r.out) { const o = path.join(outDir, path.basename(f).replace(/\.dwg$/i, '_inplace.dwg')); fs.writeFileSync(o, r.out); r.written = path.relative(root, o); delete r.out; }
  rows.push(r);
}

if (opt.json) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
const yes = (v) => (v == null ? '—' : v ? 'evet' : 'HAYIR');
console.log('| Dosya | Sürüm | Kap/CRC | Boş yazım | Düzenleme (değişti/ret/ekle/sil) | Korunan nesne | LibreDWG yeniden okuma | Süre (ayrıştır/boş/düzen ms) |');
console.log('|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  const noop = r.noop ? (r.noop.identical ? 'bayt bayt aynı' : (r.noop.sectionsIdentical ? `bölümler aynı${r.noop.reread ? (r.noop.reread.sameInventory ? ', envanter aynı' : ', ENVANTER FARKLI') : ''}` : 'FARKLI')) : '—';
  const ed = r.edit ? `${r.edit.modified}/${r.edit.refused}/${r.edit.added}/${r.edit.removed}` : (r.unsupported ? 'yok (PoC kapsamı dışı)' : '—');
  const pres = r.edit ? `${r.edit.preserved}/${r.edit.total}${r.edit.unexpected || r.edit.missing ? ` (beklenmeyen ${r.edit.unexpected}, eksik ${r.edit.missing})` : ''}` : '—';
  const rr = r.reread ? `${r.reread.fatal ? 'OKUNAMADI' : `${r.reread.objects} nesne, kod ${r.reread.error}`}; fark ${JSON.stringify(r.reread.delta)} ${r.reread.deltaAsExpected ? '(beklenen)' : '(BEKLENMEYEN)'}; çizgi ${r.reread.linesOk}/${r.reread.linesOk + r.reread.linesBad}, diğer ${r.reread.othersSame}/${r.reread.othersSame + r.reread.othersDiff}` : '—';
  console.log(`| ${r.file} | ${r.version} | ${yes(r.container?.ok)} | ${noop} | ${ed} | ${pres} | ${rr} | ${r.ms.parse ?? '—'}/${r.ms.noop ?? '—'}/${r.ms.edit ?? '—'} |${r.error ? ` HATA: ${r.error}` : ''}`);
}
console.log(`\nÇıktılar: ${path.relative(root, outDir)} (ODA File Converter / AutoCAD ile el ile açın; "kurtarma gerekli" uyarısı olup olmadığını not edin)`);
process.exitCode = rows.some((r) => r.error || (r.edit && (r.edit.unexpected || r.edit.missing || !r.edit.crcOk)) || (r.reread && (r.reread.fatal || !r.reread.deltaAsExpected || r.reread.linesBad || r.reread.othersDiff))) ? 1 : 0;
