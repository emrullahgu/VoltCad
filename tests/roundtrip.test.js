// Ü2.11 gidiş-dönüş test kümesi + doğrulama kapısı (docs/features/roundtrip-tests.md).
// Saf birimler (metin/geometri/karşılaştırma), ODA kapısı (sahte dönüştürücüyle), düzeneğin kaybı yakalaması,
// fikstürlerin kayıpsızlığı ve depo örnekleri + fikstürler için taban çizgisi (tests/roundtrip/baseline.json) gerileme denetimi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpDir } from './_env.js';
import {
  plainText, textsOf, geomOf, matchGeometry, compareInventory, lossSignature, scanDxfRecordCounts, scanDxfXdata, KNOWN_CONVERSIONS,
} from './roundtrip/inventory.js';
import {
  createEnv, pickSavers, sampleSources, runRoundtrip, runAll, gateFailures, baselineOf, compareBaseline, BASELINE_FILE, SAVERS, collectSources,
} from './roundtrip/harness.js';
import { buildFixtures, acadFixtureDxf } from './roundtrip/fixtures.js';
import { findOdaConverter, runOdaCheck, ODA_ENV } from './roundtrip/oda.js';
import { toMarkdown, toConsole } from './roundtrip/report.js';
import { writeDxf2004 } from '../src/dxf2004.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const env = await createEnv();
const FIX = buildFixtures(env);
const fix = (name) => FIX.find((f) => f.name === name);
const runOf = (res, id) => res.runs.find((r) => r.saver === id);
const cats = (run) => run.losses.map((l) => `${l.cat}:${l.subject}`);

// ------------------------------------------------------------------ saf birimler

test('düz metin: MTEXT biçim kodları ayıklanır, \\U+ kaçışı çözülür', () => {
  assert.equal(plainText('{\\fArial|b1;Pano}\\PÇ-1 \\H2.5;kablo'), 'Pano Ç-1 kablo');
  assert.equal(plainText('\\U+015Ealt \\U+011F'), 'Şalt ğ');
  assert.equal(plainText('a\\~b \\Lalt\\l'), 'a b alt');
  assert.equal(plainText('1\\S1/2;'), '11/2');
  assert.equal(plainText('   '), '');
  assert.deepEqual(textsOf({ type: 'ATTRIB', text: { text: 'S1' } }), ['S1']);
  assert.deepEqual(textsOf({ type: 'MULTILEADER', contextData: { content: { text: 'L-1' } } }), ['L-1']);
  assert.deepEqual(textsOf({ type: 'LINE' }), []);
});

test('geometri imzası: LWPOLYLINE ile 2B POLYLINE aynı imza; desteklenmeyen tür null', () => {
  const lw = geomOf({ type: 'LWPOLYLINE', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }] });
  const pl = geomOf({ type: 'POLYLINE2D', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0, bulge: 1 }] });
  assert.equal(lw.tag, pl.tag); assert.deepEqual(lw.nums, pl.nums);
  assert.equal(geomOf({ type: 'INSERT', name: '*U12', insertionPoint: { x: 1, y: 2 } }).tag, 'INSERT:*', 'anonim blok adı indirgenir');
  assert.equal(geomOf({ type: 'HATCH' }), null);
});

test('geometri eşleştirme: tolerans sınırındaki değerler eşleşir, gerçek fark yakalanır', () => {
  const g = (x) => ({ tag: '|LINE', type: 'LINE', nums: [x, 0, 0, 10, 0, 0] });
  // 0.0000005 ve 0.00000049999 nicelemede farklı kovalara düşer; toleranslı arama yine eşler
  const m = matchGeometry([g(0.0000005), g(5)], [g(0.00000049999), g(5)], 1e-6);
  assert.equal(m.unmatchedSrc.length, 0);
  const m2 = matchGeometry([g(1)], [g(1.01)], 1e-6);
  assert.equal(m2.unmatchedSrc.length, 1);
});

const inv = (o) => ({ fatal: false, types: {}, objTypes: {}, layers: ['0'], blocks: [], texts: {}, geom: [], xdata: {}, ole: 0, proxy: 0, proxyObjects: 0, ...o });

test('karşılaştırma: kayıp, dönüşüm, fazla ve uyarı kategorileri', () => {
  const src = inv({
    types: { LINE: 3, DIMENSION: 2, INSERT: 1, OLE2FRAME: 1, VERTEX: 4 }, layers: ['0', 'Ğ-ŞALT'], blocks: ['BLK', '*D1'],
    texts: { 'Pano 1': 1 }, xdata: { XLAPP: 2 }, ole: 1, objTypes: { XRECORD: 5 },
    geom: [{ tag: '|LINE', type: 'LINE', nums: [0, 0, 0, 1, 0, 0] }, { tag: '|LINE', type: 'LINE', nums: [0, 5, 0, 1, 5, 0] }],
  });
  const out = inv({
    types: { LINE: 3, INSERT: 3 }, layers: ['0'], blocks: [], texts: {}, xdata: { XLAPP: 1 }, objTypes: {},
    geom: [{ tag: '|LINE', type: 'LINE', nums: [0, 0, 0, 1, 0, 0] }, { tag: '|LINE', type: 'LINE', nums: [0, 6, 0, 1, 6, 0] }],
  });
  const c = compareInventory(src, out);
  const k = c.losses.map((l) => `${l.cat}:${l.subject}`);
  for (const want of ['ole:OLE2FRAME', 'katman:Ğ-ŞALT', 'blok:BLK', 'metin:Pano 1', 'xdata:XLAPP', 'geometri:LINE']) assert.ok(k.includes(want), `${want} yok: ${k}`);
  assert.ok(!k.some((x) => x.startsWith('varlık:OLE2FRAME')), 'OLE ayrı kategoride, varlık olarak yinelenmez');
  assert.ok(!k.includes('blok:*D1'), 'anonim blok kayıp sayılmaz');
  assert.deepEqual(c.conversions.map((x) => `${x.subject}×${x.count}`), ['DIMENSION→INSERT×2']);
  assert.ok(c.warnings.some((w) => w.cat === 'alt-varlık' && w.subject === 'VERTEX'));
  assert.ok(c.warnings.some((w) => w.cat === 'nesne' && w.subject === 'XRECORD'));
  assert.equal(lossSignature(c)['dönüşüm:DIMENSION→INSERT'], 2);
  // dönüşüm tablosu kapatılırsa DIMENSION kayıp olur
  const strict = compareInventory(src, out, { conversions: {} });
  assert.ok(strict.losses.some((l) => l.cat === 'varlık' && l.subject === 'DIMENSION'));
  assert.ok(KNOWN_CONVERSIONS.DIMENSION.includes('INSERT'));
  // okunamayan çıktı
  assert.equal(compareInventory(src, { fatal: true, error: 128 }).losses[0].cat, 'okuma');
});

test('DXF taraması: OLE/proxy kayıtları ve XDATA uygulamaları sayılır', () => {
  const txt = acadFixtureDxf();
  const c = scanDxfRecordCounts(txt);
  assert.equal(c.OLE2FRAME, 1); assert.equal(c.ACAD_PROXY_ENTITY, 1); assert.ok(c.XRECORD >= 1);
  assert.equal(scanDxfXdata(txt).XLAPP, 2);
});

// ------------------------------------------------------------------ ODA kapısı

test('ODA bulma: ortam değişkeni, kurulum yolları, yokluk', () => {
  const none = findOdaConverter({ env: {}, platform: 'linux', exists: () => false, listDir: () => [] });
  assert.equal(none.exe, null); assert.match(none.reason, /kurulu değil/);
  const viaEnv = findOdaConverter({ env: { [ODA_ENV]: '/x/ODAFileConverter' }, exists: (p) => p === '/x/ODAFileConverter' });
  assert.equal(viaEnv.exe, '/x/ODAFileConverter');
  assert.equal(findOdaConverter({ env: { [ODA_ENV]: '/yok' }, exists: () => false }).exe, null, 'yanlış yol bulunmuş sayılmaz');
  const win = findOdaConverter({
    env: { ProgramFiles: 'C:\\Program Files' }, platform: 'win32', listDir: (d) => (/ODA$/.test(d) ? ['ODAFileConverter 25.4.0', 'ODAFileConverter 26.1.0', 'Teigha'] : []),
    exists: (p) => /26\.1\.0/.test(p),
  });
  assert.match(win.exe, /ODAFileConverter 26\.1\.0\\ODAFileConverter\.exe$/, 'en yeni sürüm seçilir');
  assert.match(findOdaConverter({ env: {}, platform: 'darwin', exists: (p) => p.startsWith('/Applications/') }).exe, /ODAFileConverter\.app/);
  assert.equal(runOdaCheck(new Uint8Array(1), { exe: null }).status, 'skip');
});

/** Sahte ODA dönüştürücüsü: girdi dizinindeki dosyaları çıktıya (uzantı değiştirerek) kopyalar; isteğe bağlı .err yazar */
function fakeOda(dir, { err = false, produce = true } = {}) {
  const f = path.join(dir, `sahte-oda-${err ? 'hata' : produce ? 'iyi' : 'bos'}.mjs`);
  fs.writeFileSync(f, `import fs from 'node:fs'; import path from 'node:path';
const [exe, inDir, outDir, ver, type, rec, audit, filter] = process.argv.slice(2);
if (!/ODA/.test(exe) || ver !== 'ACAD2018' || audit !== '1' || rec !== '0') process.exit(3);
for (const n of fs.readdirSync(inDir)) {
  const base = n.replace(/\\.[^.]+$/, '');
  if (${produce}) fs.copyFileSync(path.join(inDir, n), path.join(outDir, base + '.' + type.toLowerCase()));
  if (${err}) fs.writeFileSync(path.join(outDir, n + '.err'), 'AUDIT: 2 hata bulundu, 2 düzeltildi');
}
`);
  return { exe: '/sahte/ODAFileConverter', prefixArgs: [process.execPath, f] };
}

test('ODA kapısı: sahte dönüştürücüyle geçti / kaldı / çıktı yok; çıktı LibreDWG ile yeniden okunur', async () => {
  const dir = tmpDir('vc-oda-test-');
  const src = fix('fikstur-acad.dxf');
  const dxfOnly = pickSavers(env, ['dxf2004']);
  const ok = await runRoundtrip(env, src, { savers: dxfOnly, oda: fakeOda(dir) });
  const r1 = runOf(ok, 'dxf2004');
  assert.equal(r1.oda.status, 'pass', JSON.stringify(r1.oda));
  assert.ok(r1.oda.reread && !r1.oda.reread.summary.fatal, 'ODA çıktısı yeniden okundu');
  assert.deepEqual(r1.oda.reread.losses, [], 'kopya çıktı: fark yok');
  const bad = await runRoundtrip(env, src, { savers: dxfOnly, oda: fakeOda(dir, { err: true }) });
  const r2 = runOf(bad, 'dxf2004');
  assert.equal(r2.oda.status, 'fail'); assert.match(r2.oda.errors[0].text, /AUDIT/);
  assert.ok(gateFailures({ results: [bad] }).some((s) => /ODA başarısız/.test(s)));
  const none = runOdaCheck(new Uint8Array([1, 2]), { ...fakeOda(dir, { produce: false }), name: 'x.dxf' });
  assert.equal(none.status, 'fail'); assert.match(none.message, /çıktı üretmedi/);
  const missing = runOdaCheck(new Uint8Array([1]), { exe: path.join(dir, 'yok', 'ODAFileConverter.exe'), name: 'x.dwg' });
  assert.equal(missing.status, 'fail'); assert.match(missing.message, /çalıştırılamadı/);
  assert.equal(runOdaCheck(new Uint8Array([1]), { exe: 'x', outVersion: 'ACAD3000' }).status, 'fail');
  const md = toMarkdown({ date: 'd', tol: 1e-6, oda: { exe: 'sahte' }, results: [ok, bad] });
  assert.match(md, /\| GEÇTİ \|/); assert.match(md, /\| KALDI \|/);
});

// ------------------------------------------------------------------ düzenek kaybı yakalar

test('düzenek: varlık silen, koordinat kaydıran ve bozuk dosya yazan kayıtçıları yakalar', async () => {
  const src = fix('fikstur-acad.dxf');
  const drop = { id: 'sil', label: 'test', ext: 'dxf', save: ({ doc }) => {
    const id = [...doc.items.keys()].find((k) => doc.items.get(k).e.type === 'CIRCLE');
    doc.deleteIds('sil', [id]);
    return new TextEncoder().encode(writeDxf2004(doc));
  } };
  const shift = { id: 'kaydir', label: 'test', ext: 'dxf', save: ({ doc }) => {
    const it = [...doc.items.values()].find((x) => x.e.type === 'LINE' && x.e.endPoint?.x === 100);
    it.e.endPoint = { ...it.e.endPoint, x: 100.5 };
    return new TextEncoder().encode(writeDxf2004(doc));
  } };
  const junk = { id: 'bozuk', label: 'test', ext: 'dwg', save: () => new Uint8Array([0x41, 0x43, 0x31, 0x30, 0x31, 0x35, 0, 0, 0]) };
  const res = await runRoundtrip(env, src, { savers: [drop, shift, junk] });
  assert.ok(cats(runOf(res, 'sil')).includes('varlık:CIRCLE'), cats(runOf(res, 'sil')).join());
  assert.equal(runOf(res, 'sil').verdict, 'KAYIPLI');
  assert.deepEqual(cats(runOf(res, 'kaydir')), ['geometri:LINE'], 'yalnız geometri değişti');
  assert.equal(runOf(res, 'bozuk').verdict, 'KAYIPLI');
  assert.equal(runOf(res, 'bozuk').losses[0].cat, 'okuma');
  assert.equal(gateFailures({ results: [res] }).length, 3);
});

// ------------------------------------------------------------------ fikstürler

test('fikstür (AutoCAD benzeri): DXF 2004 kaydında OLE, proxy, XDATA, Türkçe metin korunur; R12 kaybı raporlanır', async () => {
  const res = await runRoundtrip(env, fix('fikstur-acad.dxf'), { savers: pickSavers(env, ['dxf2004', 'dxf-r12']) });
  assert.ok(res.source.ole === 1 && res.source.proxy === 1 && res.source.xdata >= 2, JSON.stringify(res.source));
  const d = runOf(res, 'dxf2004');
  assert.equal(d.verdict, 'KAYIPSIZ', cats(d).join());
  assert.ok(d.reopen.ok && d.reopen.items >= 6);
  const r12 = runOf(res, 'dxf-r12');
  assert.equal(r12.verdict, 'KAYIPLI');
  for (const c of ['ole:OLE2FRAME', 'proxy:ACAD_PROXY_ENTITY', 'xdata:XLAPP']) assert.ok(cats(r12).includes(c), `${c}: ${cats(r12)}`);
});

test('fikstür (DWG R2000): yerinde kayıt (değişiklik yok) kayıpsız; DXF 2004 kaydı yalnız bilinen dönüşümler', async () => {
  const res = await runRoundtrip(env, fix('fikstur-temel-r2000.dwg'), { savers: pickSavers(env, ['dxf2004', 'dwg-inplace']) });
  assert.equal(res.source.version, 'AC1015');
  assert.equal(runOf(res, 'dwg-inplace').verdict, 'KAYIPSIZ');
  const d = runOf(res, 'dxf2004');
  assert.deepEqual(d.losses, [], cats(d).join());
  assert.ok(['KAYIPSIZ', 'DÖNÜŞÜMLÜ'].includes(d.verdict));
  // DXF kaynağa yerinde kayıt uygulanmaz
  const dx = await runRoundtrip(env, fix('fikstur-temel.dxf'), { savers: pickSavers(env, ['dwg-inplace']) });
  assert.equal(runOf(dx, 'dwg-inplace').verdict, 'ATLANDI');
});

test('kayıtçılar: bilinen kimlikler, bilinmeyen biçim reddedilir, dosya toplama yalnız DWG/DXF alır', () => {
  assert.deepEqual(SAVERS.map((s) => s.id), ['dxf2004', 'dxf-r12', 'dwg2000-js', 'dwg2000-wasm', 'dwg-inplace']);
  assert.throws(() => pickSavers(env, ['dxf2099']), /Bilinmeyen biçim/);
  const noFork = pickSavers({ hasFork: false }, ['dwg2000-wasm']);
  assert.equal(noFork[0].skip, 'ortamda yok');
  const s = collectSources([path.join(ROOT, 'samples')]);
  assert.ok(s.length >= 5 && s.every((x) => /\.(dwg|dxf)$/i.test(x.name)), 'IFC ve eklentiler alınmaz');
});

// ------------------------------------------------------------------ doğrulama kapısı: taban çizgisi

test('kapı: depo örnekleri + fikstürler, bütün biçimler; kayıplar taban çizgisinin üstüne çıkmaz', async () => {
  const report = await runAll(env, [...sampleSources(), ...FIX], { savers: pickSavers(env) });
  assert.equal(report.results.length, sampleSources().length + FIX.length);
  for (const r of report.results) {
    assert.ok(!r.error, `${r.label}: ${r.error}`);
    assert.ok(r.open?.ok, `${r.label} açılmalı`);
    for (const x of r.runs) {
      assert.notEqual(x.verdict, 'HATA', `${r.label} → ${x.saver}: ${x.error}`);
      if (x.reopen) assert.ok(x.reopen.ok, `${r.label} → ${x.saver} VoltCAD'de yeniden açılmalı: ${x.reopen.error}`);
    }
  }
  // Ü2.6 yerinde kayıt (değişiklik yok) bütün DWG örneklerinde kayıpsız
  for (const r of report.results.filter((x) => x.kind === 'dwg')) assert.equal(runOf(r, 'dwg-inplace').verdict, 'KAYIPSIZ', r.label);
  const base = JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
  const { regressions, improvements } = compareBaseline(baselineOf(report), base);
  if (improvements.length) console.log(`gidiş-dönüş iyileşmesi (taban çizgisini güncelleyin: node tools/roundtrip-report.mjs --write-baseline):\n- ${improvements.join('\n- ')}`);
  assert.deepEqual(regressions, [], 'gidiş-dönüş gerilemesi');
  const md = toMarkdown(report, { baseline: { regressions, improvements } });
  assert.match(md, /^# VoltCAD gidiş-dönüş raporu/);
  assert.match(md, /## Özet/); assert.match(md, /example_2018\.dwg/);
  assert.ok(toConsole(report).split('\n').length === report.results.length);
});

test('taban çizgisi karşılaştırması: yeni kayıp ve artış gerileme, azalma iyileşme', () => {
  const r = compareBaseline({ 'a|x': { 'varlık:LINE': 2, 'ole:OLE2FRAME': 1 }, 'b|x': { 'metin:a': 1 }, 'c|x': {} }, { 'a|x': { 'varlık:LINE': 1, 'xdata:Q': 3 }, 'c|x': {} });
  assert.deepEqual(r.regressions, ['a|x: varlık:LINE 1 → 2', 'a|x: ole:OLE2FRAME 0 → 1', 'b|x: taban çizgisinde yok (metin:a)']);
  assert.deepEqual(r.improvements, ['a|x: xdata:Q 3 → 0']);
});

test('komut satırı aracı: fikstürlerle rapor yazar; --gate kayıpsız/dönüşümlü sonuçta açık, --strict ile kapalı', () => {
  const dir = tmpDir('vc-rt-cli-');
  const out = path.join(dir, 'rapor.md');
  const base = [path.join(ROOT, 'tools', 'roundtrip-report.mjs'), '--no-samples', '--no-local', '--no-oda', '--no-keep', '--formats=dxf2004', `--out=${out}`, '--gate', '--json'];
  const r = spawnSync(process.execPath, base, { encoding: 'utf8', timeout: 120000 });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(fs.readFileSync(out, 'utf8'), /fikstur-acad\.dxf/);
  assert.ok(JSON.parse(fs.readFileSync(out.replace(/\.md$/, '.json'), 'utf8')).results.length === 3);
  assert.match(r.stdout, /KAPI AÇIK/);
  const s = spawnSync(process.execPath, [...base, '--strict'], { encoding: 'utf8', timeout: 120000 });
  assert.equal(s.status, 1, s.stdout); assert.match(s.stdout, /KAPI KAPALI/);
  const bad = spawnSync(process.execPath, [base[0], '--formats=yok', '--no-oda'], { encoding: 'utf8', timeout: 120000 });
  assert.equal(bad.status, 2); assert.match(bad.stderr, /Bilinmeyen biçim/);
});
