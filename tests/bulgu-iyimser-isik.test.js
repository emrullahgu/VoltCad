// Işık hesaplarının saklanan sonuçları: çizim değişince rapor eski "uygun" yargısını yazmaz. Veriler kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';

const bolumOf = async (yol) => { const n = registry.reportSections.length; const m = await import(yol); return [m, registry.reportSections[n]]; };
const [EM, acilBolum] = await bolumOf('../src/ext/emergency.js');
const [, yuzeyBolum] = await bolumOf('../src/ext/lightcalc.js');
const LR = (await import('../src/ext/lightreport.js'))._internal;

const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: 'E', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const pl = (pts, closed = false) => ({ type: 'LWPOLYLINE', layer: '0', flag: closed ? 1 : 0, vertices: pts.map(([x, y]) => ({ x, y })) });
const yaz = (bolum) => { const s = [], ctx = { issues: [], findings: [] }; bolum({ heading() {}, kv() {}, space() {}, table: (_c, r) => s.push(...r.map((x) => x.join(' | '))), para: (x) => s.push(x) }, ctx); return { s: s.join('\n'), ctx }; };

test('acil aydınlatma: armatür silinince ya da yalnız bir komut çalışınca rapor çizimin güncel hâlini denetler', () => {
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_ACIL_AYD');
  const H = kur({ doc });
  const xs = [1000, 3000, 5000, 7000, 9000];
  const ids = doc.addEntities('ç', [...xs.map((x) => ins('VC_ACIL_AYD', x, 0)), pl([[0, 0], [10000, 0]]), pl([[0, 20000], [20000, 20000], [20000, 40000], [0, 40000]], true)]);
  EM.cmdArea(H.editor, [ids[6]], 'antipanic', { name: 'SALON' });
  const { res } = EM.cmdRoute(H.editor, [ids[5]], { width: 1.2, name: 'K1' });
  const yol = res.results.find((r) => r.kind === 'route');
  assert.notEqual(yol.ok, false, JSON.stringify(yol));
  const once = yaz(acilBolum).s;
  assert.match(once, /Anti-panik SALON/, 'son komut yalnız yolu denetledi: yetersiz alan rapordan düşmez');
  const yolSatir = (s) => s.split('\n').find((x) => /Kaçış yolu K1/.test(x));
  doc.deleteIds('sil', ids.slice(1, 5));
  assert.notEqual(yolSatir(yaz(acilBolum).s), yolSatir(once));
  assert.match(yolSatir(yaz(acilBolum).s), /✗|UYGUN DEĞİL|yetersiz/i);
  assert.ok(LR.emergencyData(doc).results.find((r) => r.kind === 'route').ok === false);
});

// ---- FOTOMETRİ / YUZEYHESAP / DISALAN / UGR kayıtları ----
import { addFile } from '../src/light/phfile.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
const OD = await import('../src/ext/outdoor.js'); // lightreport.js de yükler: bölümün sırası sabit değildir, tamamı yazdırılır
const disBolum = (D, ctx) => { for (const b of registry.reportSections) b(D, ctx); };
const { currentModel } = await import('../src/ext/lightreport.js');
const { dugme, bekle } = await import('./_bosdeger.js');
const { runSource, runFingerprint } = await import('../src/light/runfp.js');
const { currentRuns } = await import('../src/ext/photometry.js');
const { typesFromLibrary } = await import('../src/light/phfile.js');
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
const arm = (x, y, tags = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'ARM1', insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: Object.entries(tags).map(([tag, text]) => ({ tag, text })) });
function isikOrtam() {
  const doc = new CadDocument(); doc.units = 6;
  const project = { list: [], cur: 0, ext: {} }, S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 't.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  const H = kur({ project, doc, extra: { unitMm: () => 1000 } });
  H.app.inLayout = false;
  return { doc, project, S, H };
}

test('YUZEYHESAP: armatür silinince, tipi değişince ya da yüzey büyüyünce "uygun" yazılmaz; devre atamak ve kayıt sonucu bozmaz', async () => {
  const { doc, S, H } = isikOrtam();
  const lum = doc.addEntities('a', [arm(1, 1, { PANO: 'P1', DEVRE: '1' }), arm(3, 1)]);
  const [yuzey] = doc.addEntities('y', [{ ...pl([[0, 0], [4, 0], [4, 2], [0, 2]], true), _calcsurf: { r: 'task', o: 'h', z: 0.8, E: 20, U: 0.1, n: 'Masa' } }]);
  registry.actions.calcsurf_run ? registry.actions.calcsurf_run(H.editor, H.app) : registry.actions[registry.commands.YUZEYHESAP](H.editor, H.app);
  await bekle(); dugme(H.form, /^Hesapla$/).fire('click'); await bekle();
  const s = () => yaz(yuzeyBolum).s, eski = (v) => { const x = s(); if (v) { assert.doesNotMatch(x, /\| uygun/); assert.match(x, /Masa.*\| BAYAT$/m); assert.match(x, /BAYAT sonuç.*Masa/); assert.notEqual(currentModel().rooms[0].ok, true); } else { assert.match(x, /\| uygun/); assert.doesNotMatch(x, /BAYAT|EDİLEMEDİ/); assert.equal(currentModel().rooms[0].ok, true); } };
  eski(false);
  doc.modifyIds('devre', [lum[0]], (e) => { e.attribs[1].text = '7'; }); eski(false);
  doc.modifyIds('katman', [lum[0]], (e) => { e.layer = 'X'; }); eski(false);
  doc.deleteIds('sil', [lum[1]]); eski(true); doc.undo(); eski(false);
  doc.modifyIds('taşı', [lum[1]], (e) => { e.insertionPoint.x = 30; }); eski(true); doc.undo(); eski(false);
  doc.modifyIds('büyüt', [yuzey], (e) => { e.vertices[1].x = e.vertices[2].x = 40; }); eski(true); doc.undo(); eski(false);
  S.types[0].phi = 500; eski(true); S.types[0].phi = ''; eski(false);
  // .vcad gidiş dönüşü izi korur
  const k = registry.nativeHooks?.find?.((x) => x.key === 'lightcalc');
  if (k) { const d = JSON.parse(JSON.stringify(k.save(doc))); k.load(doc, d); eski(false); doc.deleteIds('sil', [lum[0]]); eski(true); }
});

test('DISALAN: armatür silinince kayıttaki "uygun" yazılmaz; izsiz eski kayıt olduğu gibi kalır', () => {
  const { doc, project } = isikOrtam();
  const lum = doc.addEntities('a', [arm(1, 1), arm(3, 1)]);
  const [alan] = doc.addEntities('y', [pl([[0, 0], [4, 0], [4, 2], [0, 2]], true)]);
  OD.cmdOutdoor({ doc }, [alan], { rho: 0.2, step: 90, write: true, name: 'Otopark', Em: 5, Uo: 0.05, gr: false });
  assert.match(yaz(disBolum).s, /Otopark.*\| uygun/);
  doc.deleteIds('sil', [lum[0]]);
  const s = yaz(disBolum).s;
  assert.match(s, /Otopark.*\| BAYAT$/m); assert.match(s, /BAYAT sonuç.*Otopark \(armatürler değişti\)/);
  const k = project.ext.outdoor || Object.values(project.ext).find((x) => x?.runs?.[0]?.name === 'Otopark');
  doc.undo(); assert.match(yaz(disBolum).s, /Otopark.*\| uygun/); assert.doesNotMatch(yaz(disBolum).s, /BAYAT/);
  doc.deleteIds('alan', [alan]); assert.match(yaz(disBolum).s, /BAYAT sonuç.*Otopark \(hesap alanı değişti\)/); doc.undo();
  project.ext.photometry.params.MF = 0.5; assert.match(yaz(disBolum).s, /BAYAT sonuç.*Otopark \(bakım faktörü değişti\)/); project.ext.photometry.params.MF = 0.8;
  // değeri değiştirmeyen uzak armatür sonucu bozmaz: iz tutmayınca aynı girdiyle yeniden hesaplanır
  doc.addEntities('uzak', [arm(9000, 9000)]); assert.match(yaz(disBolum).s, /Otopark.*\| uygun/); doc.undo();
  delete k.runs[0].src; const eski = yaz(disBolum).s; assert.match(eski, /Otopark.*\| uygun/); assert.match(eski, /güncelliği kontrol edilemedi.*Otopark/);
});

test('seçimli kayıt (FOTOMETRİ, UGRNOKTA): yalnız hesaba giren armatür izlenir; aynı yerdeki kopya eksileni kapatmaz', () => {
  const { doc, S } = isikOrtam();
  const lum = doc.addEntities('a', [arm(1, 1), arm(1, 1), arm(50, 50)]), e = (id) => doc.items.get(id).e;
  const src = JSON.parse(JSON.stringify(runSource({ ents: [e(lum[0]), e(lum[1])], params: S.params, toM: 1 })));
  const fp = runFingerprint(src, { doc, types: typesFromLibrary(S).types, blockMap: S.blockMap, toM: 1, classify: () => 'leaf', isLum: () => true, ringOf: () => null });
  const eski = (x = src) => { S.runs = [{ name: 'k', src: x, fp }]; const [r] = currentRuns(S); return r.unverified ? null : !!r.stale; };
  assert.equal(eski(), false);
  doc.deleteIds('başka oda', [lum[2]]); assert.equal(eski(), false);
  doc.deleteIds('sil', [lum[1]]); assert.equal(eski(), true);
  doc.undo(); assert.equal(eski(), false); assert.equal(eski(null), null);
  S.blockMap.ARM1.z = 9; assert.equal(eski(), true);
});
