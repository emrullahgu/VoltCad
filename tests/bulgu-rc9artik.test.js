// rc.9 bağımsız denetiminde açık kalan altı nokta: belgelerin genel sonucu, eski etüt sekmeleri, PANOISI kapsamı, OGKABLO R20,
// IFC bara kanalı / AREA kot / DWG kayıpları, adet yuvarlama. Sayılar kurgusaldır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { coverResult } from '../src/light/lightreport.js';
import { checklistStatus } from '../src/pv/trreport.js';
import { reactiveVerdict } from '../src/reactivepenalty.js';
import { iec60890, thermalAnalysis, fillDefaults, advice, airOnlyText } from '../src/thermal.js';
import { newPanel, computePanel } from '../src/panel.js';
import { cableLoad, cableStudyFindings } from '../src/rules/mvcable.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { lineChecks } from '../src/mvcable/checks.js';
import { selectTransformer, compareAlternatives } from '../src/net/sources.js';
import { extraQty, lossExtras } from '../src/cabinet/checks.js';
import { devicesFromPanel, cabinetInputErrors, normalizeCabinet } from '../src/cabinet.js';
import { r2000LossNotes } from '../src/dwg/r2000loss.js';
import { collectExport } from '../src/ifc/collect.js';
import { computeProject } from '../src/panel.js';
import { fixtureDoc, fixtureProject } from './ifcout-fixture.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { areaZText } from '../src/measuregeom.js';
import { installDom, h } from './_dom.js';

installDom();
const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');

// ---------------------------------------------------------------- 1. belgelerin genel sonucu
const oda = (o = {}) => ({ name: 'Ofis', ok: true, src: 'FOTOMETRI', ...o });
const BOS = { rooms: [oda()], energy: null, emergency: null, ugrOther: [], unverified: [] };
test('AYDRAPOR kapağı: mahal, UGR, acil aydınlatma, enerji ya da fotometri açıkken yeşil olmaz', () => {
  assert.equal(coverResult(BOS).ok, true, 'eksiksiz rapor yeşil kalır');
  const enerji = (o) => ({ source: 'x', rows: [{ name: 'Ofis', ok: true, limit: 10, ...o }] }), acil = (o) => ({ findings: [], lines: [], ...o });
  for (const [ad, M, ok] of [
    ['mahal kontrol edilemedi', { rooms: [oda(), oda({ name: 'Depo', ok: null })] }, null],
    ['mahal uygun değil', { rooms: [oda(), oda({ name: 'Depo', ok: false })] }, false],
    ['fotometri eski', { rooms: [oda({ stale: true })] }, null],
    ['UGR kaydı eski', { ugrOther: [{ name: 'Ofis', stale: true }] }, null],
    ['acil aydınlatma yetersiz', { emergency: acil({ findings: [{ severity: 'error', message: 'yetersiz' }] }) }, false],
    ['acil aydınlatma hesaplanamadı', { emergency: acil({ error: 'hata' }) }, null],
    ['acil aydınlatma eski', { emergency: acil({ stale: true }) }, null],
    ['enerji sınırı aşıldı', { energy: enerji({ ok: false }) }, false],
    ['enerji eski', { energy: enerji({ stale: true }) }, null],
    ['güncelliği bilinmeyen kayıt', { unverified: ['FOTOMETRI'] }, null],
    ['mahal yok', { rooms: [] }, null],
  ]) { const C = coverResult({ ...BOS, ...M }); assert.equal(C.ok, ok, ad); if (M.rooms?.length !== 0) assert.ok((ok === false ? C.nBad + C.bad.length : C.unk.length) > 0, `${ad}: nedeni yazılır`); }
});

/** Programın ürettiği, genel sonuç cümlesi olan (ya da olmadığı bilinen) belgeler. kural: kaynaktaki karar; yok: genel uygunluk cümlesi yoktur */
const BELGELER = [
  ['AYDRAPOR aydınlatma raporu', 'light/lightreport.js', /coverResult\(M\)/],
  ['Elektrik hesap raporu "4. Sonuç"', 'rules/calcfind.js', /sectionVerdict/],
  ['GES proje raporu denetim listesi', 'pv/trreport.js', /c\.ok == null \|\| c\.severity === 'unchecked'/],
  ['GESVERIM üretim raporu', 'pv/yieldreport.js', null],
  ['GESTEST / GESTOPRAK özeti', 'ext/pvcomm.js', /s\.ok === s\.strings/],
  ['TESISATDENETIM', 'ext/autocircuit.js', /auditVerdict\(A\)/],
  ['Ön denetim PDF', 'precheckreport.js', /res\.counts\.unchecked/],
  ['Çapraz denetim raporu', 'crosscheck/report.js', /V\.summary/],
  ['Revizyon etkisi raporu', 'revimpactreport.js', null],
  ['Reaktif ceza raporu', 'reactivepenalty.js', /reactiveVerdict\(A\)/],
  ['PROJEPAKET dizini', 'projpack.js', null],
  ['Pano yerleşimi bölümü', 'ext/cabinet.js', /sectionVerdict/],
  ['Pano ısıl hesabı bölümü', 'ext/thermal.js', /sectionVerdict/],
  ['Hak ediş', 'ext/progress.js', null],
  ['KURTAR sonucu', 'ext/recover.js', /çizimde sorun bulunmadı/],
  ['Ark etiketleri', 'arcflash/labels.js', null], ['Çizim karşılaştırma', 'comparereport.js', null], ['Fiyat teklifi', 'prices-pdf.js', null],
  ['Listeler', 'reports.js', null], ['Revizyon listesi', 'revisions.js', null], ['Selektivite eğrisi', 'tcc/chart.js', null],
];
test('genel sonucu olan belgelerin tablosu eksiksiz: PDF üreten yeni dosya tabloya eklenmeden geçmez', () => {
  const pdf = readdirSync(new URL('../src/', import.meta.url), { recursive: true }).map((f) => String(f).replaceAll('\\', '/')).filter((f) => f.endsWith('.js') && src(f).includes('new PdfDoc('));
  assert.deepEqual(pdf.filter((f) => !BELGELER.some((b) => b[1] === f)), []);
  for (const [ad, f, kural] of BELGELER) if (kural) assert.match(src(f), kural, ad); else assert.doesNotMatch(src(f), /tOut\('(Genel sonuç|Sonuç: uygun|Sorun bulunmadı)/i, ad);
});

test('GES denetim listesi, GESTEST, TESISATDENETIM ve reaktif ceza: eksik girdi olumlu sonuç vermez', async () => {
  const madde = { id: 'K', kontrol: ['A', 'B'] }, d = (...b) => checklistStatus(madde, [{ code: 'A', ok: true }, ...b]).status;
  assert.equal(d({ code: 'B', ok: true }), 'ok'); assert.equal(d({ code: 'B', ok: null, severity: 'info' }), 'unchecked');
  assert.notEqual(reactiveVerdict({ totals: { missingReadings: 1 }, rows: [] }), 'ok');
  const { setup } = await import('./_diyalog.js'); setup([newPanel()]);
  const { summaryNodes } = await import('../src/ext/pvcomm.js');
  const ozet = (o) => h('div', {}, ...summaryNodes({ findings: [], errors: [], summary: { strings: 3, measured: 1, ok: 1, fail: 0, Usys: 600, iso: { testV: 1000, min: 1 }, tol: 5, ...o }, tests: [], strings: [] })).textContent;
  const im = (s) => s.trim()[0];
  assert.notEqual(im(ozet({})), im(ozet({ measured: 3, ok: 3 })), 'üç diziden biri ölçülmüşken ✓ yazılmaz');
  const { auditVerdict } = await import('../src/ext/autocircuit.js'), A = { total: 0, uncheckedRows: [], empty: false, drift: [] };
  assert.match(auditVerdict(A), /sorun bulunmadı/); assert.doesNotMatch(auditVerdict({ ...A, drift: [{}] }), /sorun bulunmadı/);
});

// ---------------------------------------------------------------- 3. PANOISI
const pano = (o = {}) => ({ ...newPanel(), name: 'A', ks: 1, U: 400, U1: 230, main: 40, mainIn: 40, feeder: { cable: 'NYY 5x10', L: 10, S: 10, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Priz', kind: 'priz', phase: 'L1', P: 3, cos: 1, L: 10, S: 2.5, mat: 'Cu', cable: 'NYM 3x2,5', In: 16, curve: 'B', rcd: '30', rcdType: 'A', ...o }] });
const isil = (p) => thermalAnalysis(p, computePanel(p), fillDefaults({ Tlim: 55 }));
test('PANOISI: akımı %80 In üstündeki cihaz sonucu "kontrol edilemedi" yapmaz ama cümle neyi kapsadığını söyler', () => {
  const ok = isil(pano({ P: 2 })).r, r = isil(pano({ P: 3.4 })).r; // 14,8 A / 16 A = %92
  assert.equal(ok.okDev, true); assert.equal(airOnlyText(ok), ''); assert.doesNotMatch(advice(ok)[0], /yalnız iç hava/);
  assert.equal(r.okDev, true); assert.match(advice(r)[0], /UYGUN \(yalnız iç hava sıcaklığı; standarda göre hesapla doğrulama sayılmaz: .*%?80/);
});
test('PANOISI: 1600 A üstü pano uygun sayılmaz; 14 m² üstünde yalnız sınırı aşabilecek sonuç onaylanmaz', () => {
  const p = { ...pano(), main: 2000, mainIn: 2000 }, g = { Tlim: 200, W: 1200, H: 2000, D: 800 };
  const r = thermalAnalysis(p, computePanel(p), fillDefaults(g)).r; assert.equal(r.okDev, null); assert.match(r.cond.join(), /kapsam dışı/);
  const b = { W: 3000, H: 2400, D: 1000, arrangement: 'free', Ta: 35, Tlim: 55 }, az = iec60890({ ...b, P: 100 }); assert.ok(az.Ae > 14); assert.equal(az.okDev, true, 'küçük kayıpta uyarı yeter');
  let P = 100; while (iec60890({ ...b, P }).okDev === true) P += 20; // sınıra yaklaşan kayıp önce "kontrol edilemedi", sonra "uygun değil"
  assert.equal(iec60890({ ...b, P }).okDev, null); while (iec60890({ ...b, P }).okDev === null) P += 20; assert.equal(iec60890({ ...b, P }).okDev, false);
});

// ---------------------------------------------------------------- 4. OGKABLO
test('OGKABLO: R20 girilmeden akım kapasitesi ve gerilim düşümü uygun sayılmaz; aşım kesindir', () => {
  const K = { cores: 1, mat: 'Cu', S: 240, dc: 18.4, R20: 0.0754, ks: 1, kp: 1, ins: 'XLPE', ti: 6.9, screen: { mat: 'Cu', type: 'wire', A: 25, t: 0.8 }, t3: 2.5, jacket: 'PE', U0: 12, U: 20 };
  const s = (o = {}, I = 300, len = 5000) => ({ id: 'e', name: 'F', cable: { ...K, ...o }, inst: { install: 'ground', formation: 'trefoil', bonding: 'both', L: 1, rhoSoil: 1, theta0: 20, f: 50 }, Iload: I, sys: { len, cosfi: 0.9, dUlim: 5, U: 20, cat: 'A', Ik: 12, tk: 1 } });
  const R = (x) => rateCable(x.cable, x.inst), dU = (x) => lineChecks(x, R(x)).find((q) => q.key === 'dU');
  const tam = s(), bos = s({ R20: '' });
  assert.equal(cableLoad(tam, R(tam)).ok, true); assert.equal(dU(tam).ok, true);
  const L = cableLoad(bos, R(bos)); assert.equal(L.ok, null); assert.match(L.text, /kontrol edilemedi: R20 girilmedi/);
  assert.equal(dU(bos).ok, null); assert.match(dU(bos).text, /R20 girilmedi, %e ≥/);
  assert.ok(cableStudyFindings({ studies: [bos] }).some((f) => f.severity === 'unchecked' && /R20/.test(f.message)), 'MESAJLAR aynı sonucu verir');
  const asim = s({ R20: '' }, 2000); assert.equal(cableLoad(asim, R(asim)).ok, false); const uzun = s({ R20: '' }, 300, 40000); assert.equal(dU(uzun).ok, false);
});

// ---------------------------------------------------------------- 5. IFC, AREA, DWG
test('IFC: bara kanalına atanan satırda önceki kablonun adı, kesiti ve kataloğu yazılmaz', () => {
  const P = fixtureProject(), ver = () => collectExport(fixtureDoc(), { project: P, computeProject, unitMm: 1 }).items.find((i) => i.cls === 'IfcCableSegment' && i.circuit === 'TP-1/1');
  const c = P.list[0].circuits.find((x) => String(x.no) === '1'); c.cable = 'NYY 4x16'; c.cableCatalogId = 'KAT-1';
  const k = ver(); assert.equal(k.p.cable, 'NYY 4x16'); assert.equal(k.p.S, 16); assert.equal(k.p.reference, 'KAT-1');
  c.busway = { name: 'BARA 250 A' }; const b = ver();
  assert.equal(b.name, 'TP-1/1 BARA 250 A'); assert.equal(b.typeName, 'BARA 250 A'); assert.equal(b.p.reference, 'BARA 250 A');
  assert.doesNotMatch(JSON.stringify([b.name, b.typeKey, b.typeName, b.p]), /NYY|KAT-1/); assert.deepEqual([b.p.S, b.p.cores, b.p.od, b.p.catalogId], [null, null, null, null]);
});

const { Editor } = await import('../src/editor.js');
await import('../src/ext/geomtools.js');
function cizici() {
  const doc = new CadDocument(), msgs = [], renderer = { canvas: { addEventListener() {} }, selection: new Set(), view: { s: 10, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [-1e3, -1e3, 1e3, 1e3], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {}, zoomExtents() {}, zoomBox() {} };
  const ed = new Editor({ renderer, doc, message: (m) => msgs.push(m), prompt() {}, onTool() {}, showText: () => true });
  return { ed, msgs, olc(cmd, pts) { ed.input(cmd); for (const p of pts) ed.tool.onPoint(p); ed.input(''); return msgs.join('\n'); } };
}
test('AREA ve ÖLÇ Alan: noktaların kotu farklıysa alanın izdüşüm olduğu yazılır; aynıysa yazılmaz', () => {
  const duz = [[0, 0], [10, 0], [10, 10], [0, 10]], egik = [[0, 0, 0], [10, 0, 0], [10, 10, 3], [0, 10, 3]], ust = duz.map((p) => [...p, 3]);
  const s = cizici().olc('AREA', egik); assert.match(s, /Alan: 100/); assert.match(s, /farklı yükseklikte \(Z 0.* … 3/);
  assert.doesNotMatch(cizici().olc('AREA', duz), /yükseklikte/); assert.doesNotMatch(cizici().olc('AREA', ust), /yükseklikte/);
  const c = cizici(); c.ed.input('AREA'); for (const p of [[0, 0, 5], ...duz.slice(1)]) c.ed.tool.onPoint(p); c.ed.input('U'); c.ed.input('U'); c.ed.input('U'); c.ed.input('U'); for (const p of duz) c.ed.tool.onPoint(p); c.ed.input('');
  assert.doesNotMatch(c.msgs.join(), /yükseklikte/, 'geri alınan noktanın kotu kalmaz');
  const m = cizici(); m.ed.input('MEA'); m.ed.input('AR'); for (const p of egik) m.ed.tool.onPoint(p); m.ed.input('');
  assert.match(m.msgs.join('\n'), /farklı yükseklikte/); assert.deepEqual(m.ed.measure.pts.map((p) => p.map(Number)), duz, 'işaret noktaların yerindedir');
  assert.equal(areaZText([0, null, 0], String), '');
});

test('DWG R2000 notları: saydam katman ve polyline olarak yazılan bölge sayılır; saydam olmayan sayılmaz', () => {
  const d = new CadDocument(); d.layers.set('CAM', { name: 'CAM', colorIndex: 4, transparency: 50 }); d.layers.set('DUVAR', { name: 'DUVAR', colorIndex: 1, transparency: 0 });
  const say = () => r2000LossNotes(writeDxf2004(d)).join('\n');
  assert.match(say(), /1 katmanın saydamlığı/); assert.doesNotMatch(say(), /bölge/);
  const X = (i) => `1000\n_region\n1000\nR1|${i}|2\n`, dxf = `0\nSECTION\n2\nENTITIES\n0\nLWPOLYLINE\n1001\nVOLTCAD\n${X(0)}0\nLWPOLYLINE\n1001\nVOLTCAD\n${X(1)}0\nENDSEC\n0\nEOF\n`;
  assert.match(r2000LossNotes(dxf).join(), /^1 bölge \(REGION\) kapalı polyline olarak yazıldı$/, 'iki halkalı tek bölge');
});

// ---------------------------------------------------------------- 6. adet
test('PANOYERLESIM ek cihaz adedi sessizce yuvarlanmaz; yerleşim ve kayıp aynı adedi sayar', () => {
  for (const [q, n, ok] of [[undefined, 1, true], [3, 3, true], ['2', 2, true], [2.4, 3, false], ['abc', 1, false], [0, 1, false], [-2, 1, false], [500, 200, false]]) assert.deepEqual(extraQty({ qty: q }), { n, ok }, String(q));
  const cab = normalizeCabinet({ extra: [{ name: 'Güç kaynağı', modules: 2, qty: 2.4, Pv: 5 }] });
  const e = cabinetInputErrors(cab); assert.equal(e.length, 1); assert.match(e[0][1], /Güç kaynağı, Adet: tam sayı olmalı/);
  const dev = devicesFromPanel({ feeder: {} }, { rows: [] }, { extra: cab.extra }).filter((x) => String(x.key).startsWith('e:')).length;
  assert.equal(dev, 3); assert.equal(lossExtras(cab, null).length, 3);
  cab.extra[0].qty = 2; assert.deepEqual(cabinetInputErrors(cab), []);
});
test('KAYIPLAR: kesirli ya da boş trafo sayısıyla TOC sıralaması yapılmaz', async () => {
  const { setup } = await import('./_diyalog.js'), host = setup([pano()]), { computeAll } = await import('../src/ext/losses.js');
  const alt = [{ name: 'A', Sr: 400, P0: 0.4, Pk: 3, price: 1000 }, { name: 'B', Sr: 630, P0: 0.6, Pk: 4, price: 1500 }];
  const hesap = (n) => { host.project().ext = { losses: { price: 1, alternatives: alt, sel: { load: 'manual', loadKVA: 500, diversity: 1, reserve: 0, maxLoading: 100, n }, toc: { years: 10, rate: 5, price: 1 } } }; return computeAll(); };
  const iki = hesap(2); assert.ok(iki.cmp.best); assert.ok(Math.abs(iki.cmp.rows[0].beta - 250 / 400) < 1e-9);
  for (const n of [1.5, '']) { const A = hesap(n); assert.equal(A.cmp.best, null, String(n)); assert.match(A.cmp.rows[0].error, /Paralel trafo sayısı/); assert.ok(!A.sel.Sr); }
  assert.ok(compareAlternatives(alt, { years: 10, rate: 5, price: 1, Sload: 100 }).best); assert.equal(selectTransformer({ loadKVA: 100, n: 1.5 }).Sr, null);
});
