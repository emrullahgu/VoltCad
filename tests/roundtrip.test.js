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
  REPRESENTATION_CONVERSIONS, DOWNGRADE_CONVERSIONS,
} from './roundtrip/inventory.js';
import {
  createEnv, pickSavers, sampleSources, runRoundtrip, runAll, gateFailures, baselineOf, compareBaseline, BASELINE_FILE, SAVERS, collectSources,
  prepareKeepDir, isKeepOutputName, DEFAULT_KEEP_DIR,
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
  // ölçü → blok bir indirgemedir: varsayılan olarak kayıp ("indirgeme"), dönüşüm değil
  assert.deepEqual(c.conversions, []);
  assert.ok(k.includes('indirgeme:DIMENSION→INSERT'), k.join());
  assert.equal(lossSignature(c)['indirgeme:DIMENSION→INSERT'], 2);
  assert.ok(c.warnings.some((w) => w.cat === 'alt-varlık' && w.subject === 'VERTEX'));
  assert.ok(c.warnings.some((w) => w.cat === 'nesne' && w.subject === 'XRECORD'));
  // biçimin zorunlu kıldığı indirgeme (kayıtçının listesi) ya da --allow-conversions → dönüşüm (downgrade işaretli)
  for (const allow of [['DIMENSION'], true]) {
    const a = compareInventory(src, out, { allowDowngrades: allow });
    assert.deepEqual(a.conversions.map((x) => `${x.subject}×${x.count}×${x.downgrade}`), ['DIMENSION→INSERT×2×true']);
    assert.ok(!a.losses.some((l) => l.cat === 'indirgeme'));
    assert.equal(lossSignature(a)['dönüşüm:DIMENSION→INSERT'], 2);
  }
  assert.ok(compareInventory(src, out, { allowDowngrades: ['LEADER'] }).losses.some((l) => l.cat === 'indirgeme'), 'başka türe izin DIMENSION\'ı kapsamaz');
  // tablolar kapatılırsa DIMENSION düz varlık kaybı olur
  const strict = compareInventory(src, out, { downgrades: {} });
  assert.ok(strict.losses.some((l) => l.cat === 'varlık' && l.subject === 'DIMENSION'));
  assert.ok(KNOWN_CONVERSIONS.DIMENSION.includes('INSERT') && KNOWN_CONVERSIONS.POLYLINE.includes('LWPOLYLINE'));
  // okunamayan çıktı
  assert.equal(compareInventory(src, { fatal: true, error: 128 }).losses[0].cat, 'okuma');
});

test('dönüşüm tabloları: temsil değişimleri ile indirgemeler ayrık; anlam yitiren türler indirgeme tablosunda', () => {
  assert.deepEqual(Object.keys(REPRESENTATION_CONVERSIONS).sort(), ['LWPOLYLINE', 'POLYLINE']);
  for (const t of Object.keys(REPRESENTATION_CONVERSIONS)) assert.ok(!(t in DOWNGRADE_CONVERSIONS), t);
  for (const t of ['3DSOLID', 'REGION', 'ATTRIB', 'ATTDEF', 'ACAD_TABLE', 'LEADER', 'MULTILEADER', 'WIPEOUT', 'DIMENSION']) assert.ok(DOWNGRADE_CONVERSIONS[t], t);
  // temsil değişimi: POLYLINE → LWPOLYLINE geometrisi aynıysa dönüşüm, kayıp yok
  const g = { tag: '|PLINE:2', type: 'PLINE', nums: [0, 0, 0, 10, 0, 0] };
  const c = compareInventory(inv({ types: { POLYLINE: 1, VERTEX: 2 }, geom: [g] }), inv({ types: { LWPOLYLINE: 1 }, geom: [g] }));
  assert.deepEqual(c.losses, []);
  assert.deepEqual(c.conversions.map((x) => x.subject), ['POLYLINE→LWPOLYLINE']);
  assert.ok(!c.conversions[0].downgrade);
  // 3B çoklu çizgi LWPOLYLINE'a çevrilip Z'si atılırsa sayı eşleşmesi kaybı gizleyemez: geometri kaybı
  const z = compareInventory(inv({ types: { POLYLINE: 1 }, geom: [{ tag: '|PLINE3D:2', type: 'PLINE3D', nums: [0, 0, 5, 10, 0, 5] }] }), inv({ types: { LWPOLYLINE: 1 }, geom: [g] }));
  assert.ok(z.losses.some((l) => l.cat === 'geometri' && l.subject === 'PLINE3D'), JSON.stringify(z.losses));
  // kayıtçıların zorunlu indirgemeleri: DXF 2004 yalnız MULTILEADER; R2000 yazıcıları LEADER/DIMENSION'ı KAPSAMAZ; yerinde kayıt hiçbiri
  const forced = Object.fromEntries(SAVERS.map((sv) => [sv.id, sv.forcedDowngrades || []]));
  assert.deepEqual(forced.dxf2004, ['MULTILEADER']);
  for (const id of ['dwg2000-js', 'dwg2000-wasm']) { assert.ok(forced[id].includes('ACAD_TABLE')); assert.ok(!forced[id].includes('LEADER') && !forced[id].includes('DIMENSION'), id); }
  assert.ok(forced['dxf-r12'].includes('LEADER') && !forced['dxf-r12'].includes('ATTRIB') && !forced['dxf-r12'].includes('DIMENSION'));
  assert.deepEqual(forced['dwg-inplace'], []);
  for (const ids of Object.values(forced)) for (const t of ids) assert.ok(DOWNGRADE_CONVERSIONS[t], `bilinmeyen tür: ${t}`);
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
function fakeOda(dir, { err = false, produce = true, exit = 0, drop = null } = {}) {
  const f = path.join(dir, `sahte-oda-${err ? 'hata' : produce ? 'iyi' : 'bos'}-${exit}-${drop || 'tam'}.mjs`);
  fs.writeFileSync(f, `import fs from 'node:fs'; import path from 'node:path';
const [exe, inDir, outDir, ver, type, rec, audit, filter] = process.argv.slice(2);
if (!/ODA/.test(exe) || ver !== 'ACAD2018' || audit !== '1' || rec !== '0') process.exit(3);
for (const n of fs.readdirSync(inDir)) {
  const base = n.replace(/\\.[^.]+$/, '');
  if (${produce}) {
    let txt = fs.readFileSync(path.join(inDir, n), 'latin1');
    const drop = ${JSON.stringify(drop)};
    if (drop) {
      // denetimin bozuk nesneyi sessizce atmasını taklit eder: ENTITIES içindeki ilk 'drop' kaydı çıkarılır, .err yazılmaz
      const L = txt.split(/\\r?\\n/); const o = []; let sec = '', skip = false, done = false;
      for (let i = 0; i + 1 < L.length; i += 2) {
        const c = L[i].trim(), v = L[i + 1].trim();
        if (c === '0' && v === 'SECTION') sec = (L[i + 3] || '').trim();
        if (c === '0') skip = !done && sec === 'ENTITIES' && v === drop ? (done = true) : false;
        if (!skip) o.push(L[i], L[i + 1]);
      }
      txt = o.join('\\r\\n') + '\\r\\n';
    }
    fs.writeFileSync(path.join(outDir, base + '.' + type.toLowerCase()), txt, 'latin1');
  }
  if (${err}) fs.writeFileSync(path.join(outDir, n + '.err'), 'AUDIT: 2 hata bulundu, 2 düzeltildi');
}
process.exit(${exit});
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
  // çıkış kodu sıfır değilse çıktı olsa bile KALDI
  const ex = runOf(await runRoundtrip(env, src, { savers: dxfOnly, oda: fakeOda(dir, { exit: 1 }) }), 'dxf2004');
  assert.equal(ex.oda.status, 'fail'); assert.equal(ex.oda.exitCode, 1); assert.match(ex.oda.message, /çıkış kodu/);
  // denetim bir varlığı .err yazmadan atarsa bağımsız yeniden okuma yakalar
  const dr = await runRoundtrip(env, src, { savers: dxfOnly, oda: fakeOda(dir, { drop: 'CIRCLE' }) });
  const r3 = runOf(dr, 'dxf2004');
  assert.equal(r3.oda.status, 'fail', JSON.stringify(r3.oda));
  assert.ok(r3.oda.reread.losses.some((l) => l.cat === 'varlık' && l.subject === 'CIRCLE'), JSON.stringify(r3.oda.reread.losses));
  assert.ok(gateFailures({ results: [dr] }).some((s) => /ODA başarısız/.test(s)));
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

test('fikstür (DWG R2000): yerinde kayıt (değişiklik yok) kayıpsız; DXF 2004 kaydı da kayıpsız; R2000 JS yazıcısının ölçü indirgemesi kayıp sayılır', async () => {
  const res = await runRoundtrip(env, fix('fikstur-temel-r2000.dwg'), { savers: pickSavers(env, ['dxf2004', 'dwg-inplace']) });
  assert.equal(res.source.version, 'AC1015');
  assert.equal(runOf(res, 'dwg-inplace').verdict, 'KAYIPSIZ');
  const d = runOf(res, 'dxf2004');
  // Ü2.10b: LEADER ve çok yüzlü ağ kendi türüyle yazılır (önceden LEADER çizgiye patlıyor, ağ hiç okunmuyordu)
  assert.deepEqual(cats(d), []); assert.equal(d.verdict, 'KAYIPSIZ');
  // JS yazıcı DIMENSION'ı blok eklemesi yapar: biçim zorunlu kılmadığı için indirgeme = kayıp
  const js = { savers: pickSavers(env, ['dwg2000-js']) }, x = runOf(await runRoundtrip(env, fix('fikstur-temel.dxf'), js), 'dwg2000-js');
  assert.deepEqual(cats(x), ['indirgeme:DIMENSION→INSERT']); assert.equal(x.verdict, 'KAYIPLI');
  const allow = runOf(await runRoundtrip(env, fix('fikstur-temel.dxf'), { ...js, allowConversions: true }), 'dwg2000-js');
  assert.deepEqual(allow.losses, []); assert.equal(allow.verdict, 'DÖNÜŞÜMLÜ');
  // DXF kaynağa yerinde kayıt uygulanmaz
  const dx = await runRoundtrip(env, fix('fikstur-temel.dxf'), { savers: pickSavers(env, ['dwg-inplace']) });
  assert.equal(runOf(dx, 'dwg-inplace').verdict, 'ATLANDI');
});

test('aynı biçimde ikinci kayıt (dxf2004 → dxf2004): kaynak yamasıyla kayıpsız; tam yeniden yazımda da LEADER korunur', async () => {
  const dir = tmpDir('vc-rt-ikinci-');
  const only = pickSavers(env, ['dxf2004']);
  // LEADER içermeyen VoltCAD DXF 2004 çıktısı: ikinci kayıt kayıpsız, dönüşüm yok
  const acad = runOf(await runRoundtrip(env, fix('fikstur-acad.dxf'), { savers: only }), 'dxf2004');
  assert.deepEqual(acad.conversions, []); assert.deepEqual(acad.losses, []); assert.equal(acad.verdict, 'KAYIPSIZ');
  // fikstur-temel.dxf (VoltCAD DXF 2004 çıktısı; MLEADER LEADER olarak yazılmış): Ü2.3 kaynak yaması değişmeyen LEADER'ı
  // kaynaktan aynen yazar → uygulamanın Ctrl+S yolu kayıpsızdır, kapı açıktır (yamadan önce LEADER çizgiye dönüyordu)
  const temel = await runRoundtrip(env, fix('fikstur-temel.dxf'), { savers: only, keepDir: dir });
  const t = runOf(temel, 'dxf2004');
  assert.deepEqual(t.conversions, []); assert.deepEqual(t.losses, [], cats(t).join()); assert.equal(t.verdict, 'KAYIPSIZ');
  assert.deepEqual(gateFailures({ results: [temel] }), []);
  // yama uygulanamadığında (DXFPATCH = 0, pafta yapısı değişti…) tam yeniden yazım da LEADER'ı kendi türüyle yazar (Ü2.10b)
  const full = [{ ...only[0], save: ({ doc }) => new TextEncoder().encode(writeDxf2004(doc, { patch: false })) }];
  const yeniden = await runRoundtrip(env, fix('fikstur-temel.dxf'), { savers: full });
  assert.deepEqual(runOf(yeniden, 'dxf2004').conversions, []);
  assert.deepEqual(cats(runOf(yeniden, 'dxf2004')), []);
  assert.deepEqual(gateFailures({ results: [yeniden] }), []);
  // üçüncü kuşak: ikinci kaydın çıktısı yeniden dxf2004 ile kaydedilince değişmez (kararlı)
  const gen2 = collectSources([t.file], 'arg')[0];
  const g = runOf(await runRoundtrip(env, gen2, { savers: only }), 'dxf2004');
  assert.deepEqual(g.conversions, []); assert.deepEqual(g.losses, [], cats(g).join()); assert.equal(g.verdict, 'KAYIPSIZ');
});

test('kayıtçılar: bilinen kimlikler, bilinmeyen biçim reddedilir, dosya toplama yalnız DWG/DXF alır', () => {
  assert.deepEqual(SAVERS.map((s) => s.id), ['dxf2004', 'dxf2007', 'dxf2010', 'dxf2013', 'dxf2018', 'dxf-r12', 'dwg2000-js', 'dwg2000-wasm', 'dwg-inplace']);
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

test('taban çizgisi: kaybolan anahtar gerilemedir; bilerek dışarıda bırakılan kapsam sayılmaz', () => {
  const base = { 'samples/a.dwg|dxf2004': {}, 'samples/a.dwg|dwg2000-wasm': { 'varlık:X': 1 }, 'fikstur/f.dxf|dxf2004': {}, 'samples/silinen.dxf|dxf2004': {} };
  const cur = { 'samples/a.dwg|dxf2004': {}, 'fikstur/f.dxf|dxf2004': {} };
  // kayıtçı atlandı/HATA (wasm) ve örnek silindi → gerileme
  const r = compareBaseline(cur, base);
  assert.equal(r.regressions.length, 2, r.regressions.join('\n'));
  assert.ok(r.regressions.some((x) => x.startsWith('samples/a.dwg|dwg2000-wasm: bu koşuda sonuç yok')));
  assert.ok(r.regressions.some((x) => x.startsWith('samples/silinen.dxf|dxf2004: bu koşuda sonuç yok')));
  // --formats=dxf2004: wasm bilerek dışarıda
  assert.equal(compareBaseline(cur, base, { savers: ['dxf2004'] }).regressions.length, 1);
  // --no-samples: örnekler dışarıda
  assert.deepEqual(compareBaseline({ 'fikstur/f.dxf|dxf2004': {} }, base, { origins: ['fixture'] }).regressions, []);
  // seçilip ortamda atlanan biçim kapsam içindedir → gerileme
  assert.equal(compareBaseline(cur, base, { savers: ['dxf2004', 'dwg2000-wasm'], origins: ['sample', 'fixture'] }).regressions.length, 2);
  assert.deepEqual(compareBaseline({}, base, { labels: [] }).regressions, [], 'dosya girdisi: taban çizgisi kapsamı boş');
});

test('--keep güvenliği: kullanıcı klasöründe hiçbir şey silinmez; kök, local/, samples/ ve girdiler reddedilir', () => {
  const root = tmpDir('vc-rt-keep-');
  const mk = (rel, files = []) => { const d = path.join(root, rel); fs.mkdirSync(d, { recursive: true }); for (const f of files) fs.writeFileSync(path.join(d, f), 'x'); return d; };
  const local = mk('tests/roundtrip/local', ['musteri.dwg']);
  mk('samples', ['s.dxf']);
  const def = mk('tools/.work/roundtrip/cikti', ['eski__dxf2004.dxf']);
  const opt = { root };
  for (const bad of [root, path.dirname(root), local, path.join(local, 'alt'), path.join(root, 'samples'), path.join(root, 'tests')]) {
    const r = prepareKeepDir(bad, opt);
    assert.equal(r.ok, false, bad);
  }
  assert.ok(fs.existsSync(path.join(local, 'musteri.dwg')), 'yerel dosya duruyor');
  // varsayılan klasör (yalnız o) temizlenir
  assert.deepEqual(prepareKeepDir(def, { ...opt, isDefault: true }), { ok: true, cleared: true });
  assert.ok(!fs.existsSync(def));
  // isDefault yanlışlıkla başka klasöre verilse de silinmez
  const proj = mk('proje', ['plan.dwg']);
  assert.equal(prepareKeepDir(proj, { ...opt, isDefault: true }).ok, false);
  assert.ok(fs.existsSync(path.join(proj, 'plan.dwg')));
  // dolu kullanıcı klasörü reddedilir; yalnız önceki çıktıları içeren ya da yeni klasör kabul edilir, silme yok
  const prev = mk('cikti2', ['a__dxf2004.dxf', 'b__dwg2000-js.dwg']);
  assert.deepEqual(prepareKeepDir(prev, opt), { ok: true, cleared: false });
  assert.equal(fs.readdirSync(prev).length, 2);
  assert.deepEqual(prepareKeepDir(path.join(root, 'yeni'), opt), { ok: true, cleared: false });
  // girdi klasörüyle çakışma
  const inp = mk('girdi', []);
  assert.equal(prepareKeepDir(inp, { ...opt, inputs: [inp] }).ok, false);
  assert.ok(isKeepOutputName('x__dwg-inplace.dwg') && !isKeepOutputName('x__baska.dwg') && !isKeepOutputName('x.dwg'));
  assert.ok(DEFAULT_KEEP_DIR.endsWith(path.join('tools', '.work', 'roundtrip', 'cikti')));
});

test('komut satırı aracı: fikstürlerle rapor yazar; --gate indirgemede kapalı, --allow-conversions ile açık, --strict ile kapalı', () => {
  const dir = tmpDir('vc-rt-cli-');
  const out = path.join(dir, 'rapor.md');
  const base = [path.join(ROOT, 'tools', 'roundtrip-report.mjs'), '--no-samples', '--no-local', '--no-oda', '--no-keep', '--formats=dxf2004', `--out=${out}`, '--gate', '--json'];
  const run = (args) => spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 120000 });
  const r = run(base); // Ü2.10b: üç fikstür de DXF 2004'te kayıpsız
  assert.equal(r.status, 0, r.stdout + r.stderr); assert.match(r.stdout, /KAPI AÇIK/);
  assert.match(fs.readFileSync(out, 'utf8'), /fikstur-acad\.dxf/);
  assert.ok(JSON.parse(fs.readFileSync(out.replace(/\.md$/, '.json'), 'utf8')).results.length === 3);
  // indirgeme: R2000 JS yazıcısı DIMENSION'ı blok eklemesi yapar → kapı kapalı
  const file = path.join(dir, 'temel.dxf'); fs.writeFileSync(file, fix('fikstur-temel.dxf').bytes);
  const js = [base[0], file, ...base.slice(1).map((a) => (a === '--formats=dxf2004' ? '--formats=dwg2000-js' : a)), '--no-fixtures'];
  const k1 = run(js);
  assert.equal(k1.status, 1, k1.stdout + k1.stderr); assert.match(k1.stdout, /KAPI KAPALI/); assert.match(k1.stdout, /temel\.dxf → dwg2000-js: KAYIPLI/);
  assert.match(fs.readFileSync(out, 'utf8'), /indirgeme: DIMENSION→INSERT/);
  const a = run([...js, '--allow-conversions']);
  assert.equal(a.status, 0, a.stdout + a.stderr); assert.match(a.stdout, /KAPI AÇIK/);
  const s = run([...js, '--allow-conversions', '--strict']);
  assert.equal(s.status, 1, s.stdout); assert.match(s.stdout, /KAPI KAPALI/);
  // --keep depo kökü / local/ → reddedilir (çalıştırmadan, hiçbir şey silinmeden)
  for (const k of [ROOT, path.join(ROOT, 'tests', 'roundtrip', 'local')]) {
    const kp = spawnSync(process.execPath, [base[0], '--no-oda', `--keep=${k}`], { encoding: 'utf8', timeout: 120000 });
    assert.equal(kp.status, 2, kp.stdout + kp.stderr); assert.match(kp.stderr, /--keep/);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'package.json')));
  // kısmi koşuda --write-baseline reddedilir; taban çizgisi değişmez
  const before = fs.readFileSync(BASELINE_FILE, 'utf8');
  const wb = spawnSync(process.execPath, [base[0], '--no-oda', '--no-keep', '--formats=dxf2004', '--write-baseline', `--out=${out}`], { encoding: 'utf8', timeout: 120000 });
  assert.equal(wb.status, 2, wb.stdout + wb.stderr); assert.match(wb.stderr, /--write-baseline/);
  assert.equal(fs.readFileSync(BASELINE_FILE, 'utf8'), before);
  const bad = spawnSync(process.execPath, [base[0], '--formats=yok', '--no-oda'], { encoding: 'utf8', timeout: 120000 });
  assert.equal(bad.status, 2); assert.match(bad.stderr, /Bilinmeyen biçim/);
});
