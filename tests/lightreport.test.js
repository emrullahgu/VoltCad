// Aydınlatma tasarım raporu (src/light/lightreport.js) ve PDF görüntü / ZapfDingbats desteği (src/pdf.js, src/pdfdoc.js).
// Veriler kurgusaldır (sentetik fotometri, örnek profiller).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { buildPdf, textOps } from '../src/pdf.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { addFile } from '../src/light/phfile.js';
import {
  assembleModel, buildLightReport, lightReportPdf, checkRoom, verdict, requirementOf, profileTable, lpd, lpdNorm, fmt, mark, complianceRows,
  reportSection, inRing, fieldImage, fieldScale, RESPONSIBILITY, DIRECT_NOTE,
} from '../src/light/lightreport.js';
import { ldtText, G19 } from './photometry-fixtures.js';

const latin = (b) => Buffer.from(b).toString('latin1');
/** PdfDoc → sayfa içerik akışları (açılmış) */
async function streams(D) {
  const { pages } = await D.render();
  return { pages, texts: pages.map((p) => latin(p.stream.filter ? inflateSync(Buffer.from(p.stream.data)) : p.stream.data)) };
}
/** Tj dizgilerini birleştirir (ASCII dışı \ooo kaçışlarını cp1254'e çözerek) */
const plain = (s) => [...s.matchAll(/\(((?:\\.|[^\\)])*)\) Tj/g)].map((m) => m[1].replace(/\\([0-7]{3})/g, (_, o) => ({ 0xfd: 'ı', 0xf0: 'ğ', 0xfe: 'ş', 0xdd: 'İ', 0xde: 'Ş', 0xd0: 'Ğ' }[parseInt(o, 8)] ?? String.fromCharCode(parseInt(o, 8)))).replace(/\\(.)/g, '$1')).join(' ');

function sample({ withViz = true, room = { profile: 'ORNEK-A', UGRL: 19, Ra: 80 } } = {}) {
  const planes = [Array.from(G19, (g) => Math.max(0, 300 * Math.cos((g * Math.PI) / 180)))];
  const txt = ldtText({ Isym: 1, Mc: 1, Dc: 0, cAngles: [0], gAngles: G19, planes, flux: 3000, name: 'ORNEK PANEL' });
  const S = { types: [], files: {}, runs: [], params: { spacing: 0.5, wp: 0.85 } };
  S.types.push({ id: 'A', hash: addFile(S, 'ornek.ldt', txt), phi: '', lampSet: 0 });
  S.runs.push({ name: 'Ofis 1', Eavg: 520, Emin: 340, Emax: 640, U0: 0.65, g2: 0.53, area: 24, wp: 0.85, MF: 0.8, nLum: 4, n: 96, sx: 0.5, sy: 0.5, measure: 'Eh', types: [{ id: 'A', n: 4 }], lum: 'A x4' });
  S.runs.push({ name: 'Depo', Eavg: 120, Emin: 30, Emax: 300, U0: 0.25, g2: 0.1, area: 50, wp: 0, MF: 0.8, nLum: 2, n: 200, sx: 0.5, sy: 0.5, measure: 'Eh', types: [{ id: 'A', n: 2 }] });
  const field = { nx: 12, ny: 8, sx: 500, sy: 500, ox: 250, oy: 250, mask: Uint8Array.from({ length: 96 }, (_, i) => (i === 0 ? 0 : 1)), values: Float64Array.from({ length: 96 }, (_, i) => 300 + (i % 12) * 30) };
  const viz = withViz ? { name: 'Ofis 1', source: 'FOTOMETRI', ring: [0, 0, 6000, 0, 6000, 4000, 0, 4000], field, measure: 'Eh',
    insts: [{ x: 1.5, y: 1, typeId: 'A' }, { x: 4.5, y: 1, typeId: 'A' }, { x: 1.5, y: 3, typeId: 'A' }, { x: 4.5, y: 3, typeId: 'A' }] } : null;
  return {
    project: { name: 'Örnek Proje', author: 'Test' }, photometry: S, viz, toM: 0.001,
    rooms: { 'Ofis 1': room, Depo: { profile: 'ORNEK-B' } },
    ugr: { runs: [{ name: 'ofis 1', eyes: [{ UGR: 17.2, LbSrc: 'yaklaşık' }, { UGR: 18.1 }] }, { name: 'Koridor', eyes: [{ UGR: null }] }] },
    emergency: { results: [{ kind: 'glare', typeId: 'A', h: 2.8, Imax: 300, limit: 500, ok: true }], lines: [{ text: 'Kaçış yolu K1: merkez Emin 1,2 lx', ok: true }, { text: 'Anti-panik A1: Emin 0,3 lx', ok: false }],
      findings: [{ severity: 'error', message: 'Anti-panik alanı A1: Emin düşük', clause: 'EN 1838 4.3' }], rules: { surum: 'örnek tablo' }, nLum: 2, disclaimer: 'Tasarım yardımıdır.' },
    maint: { lines: ['LLMF = 0,95', 'MF = 0,80'], tablesLabel: 'örnek', verified: false },
  };
}

test('uygunluk denetimi: Em / Uo ≥, UGR ≤, Ra ≥; hesaplanmayan değer karar vermez; gereksinimsiz ölçüt yazılmaz', () => {
  const c = checkRoom({ Em: 520, Uo: 0.65, UGR: 19.5, Ra: null }, { Em: 500, Uo: 0.6, UGRL: 19, Ra: 80 });
  assert.deepEqual(c.map((x) => [x.key, x.op, x.ok]), [['Em', '≥', true], ['Uo', '≥', true], ['UGR', '≤', false], ['Ra', '≥', null]]);
  assert.equal(verdict(c), false);
  assert.equal(verdict(checkRoom({ Em: 500, Uo: 0.6 }, { Em: 500, Uo: 0.6 })), true, 'sınırda eşitlik uygundur');
  assert.equal(verdict(checkRoom({ Em: 600 }, { Em: 500, Ra: 80 })), null, 'hesaplanmamış Ra → karar yok');
  assert.equal(verdict([]), null);
  assert.deepEqual(checkRoom({ Em: 100 }, {}), []);
  assert.equal(mark(true), '✓'); assert.equal(mark(false), '✗'); assert.equal(mark(null), '–');
});

test('profil tablosu ve gereksinim birleştirme (açık değer profilden önce gelir; eksik profil işaretlenir)', () => {
  const P = profileTable({ profiller: [{ ref: 'K-1', ad: 'Kurgusal', Em: 400, Uo: 0.5, UGRL: 22, Ra: 80, ornek: true }, { ref: '', Em: 1 }] });
  assert.equal(P.size, 1);
  assert.equal(P.get('K-1').UGRL, 22);
  const r = requirementOf({ profile: 'k-1', Em: 450 }, P);
  assert.deepEqual([r.profile, r.Em, r.Uo, r.UGRL, r.Ra, r.sample], ['K-1', 450, 0.5, 22, 80, true]);
  assert.equal(requirementOf({ profile: 'YOK' }, P).missingProfile, true);
  // programla gelen örnek tablo: 3 kurgusal profil, UGRL tanımsız
  const D = profileTable();
  assert.equal(D.get('ORNEK-A').Em, 500);
  assert.equal(D.get('ORNEK-A').UGRL, null);
});

test('enerji: LPD = P/A, normalize LPD = LPD/(Em/100); biçim ve çokgen', () => {
  assert.equal(lpd(144, 24), 6);
  assert.equal(lpd(null, 24), null);
  assert.equal(lpd(10, 0), null);
  assert.ok(Math.abs(lpdNorm(144, 24, 500) - 1.2) < 1e-12);
  assert.equal(fmt(1234.5, 1), '1.234,5');
  assert.equal(fmt(0.6), '0,6');
  assert.equal(fmt(null), '—');
  assert.equal(fmt(-0.0001, 2), '0');
  assert.ok(inRing([0, 0, 10, 0, 10, 10, 0, 10], 5, 5));
  assert.ok(!inRing([0, 0, 10, 0, 10, 10, 0, 10], 15, 5));
});

test('model: tipler (akı, güç, etkinlik, Ra), mahaller, UGR eşleşmesi (büyük/küçük harf), plan, enerji, acil', () => {
  const M = assembleModel(sample());
  assert.equal(M.types.length, 1);
  const T = M.types[0];
  assert.equal(T.id, 'A'); assert.equal(T.lampFlux, 3000); assert.equal(T.watt, 36); assert.equal(T.ra, 80); assert.equal(T.cct, '4000K');
  assert.ok(T.lumFlux > 0 && Math.abs(T.efficacy - T.lumFlux / 36) < 1e-9);
  assert.equal(T.count, 4, 'adet: koşulardaki en büyük adet');
  assert.equal(M.rooms.length, 2);
  const [o, d] = M.rooms;
  assert.equal(o.name, 'Ofis 1');
  assert.equal(o.ugr.value, 18.1);
  assert.equal(o.Ra, 80);
  assert.equal(o.P, 144); assert.equal(o.lpd, 6);
  assert.equal(o.ok, true);
  assert.ok(o.plan && o.plan.field && o.plan.ring.length === 8, 'son ızgara aynı adlı mahale bağlanır (m)');
  assert.equal(o.plan.ring[2], 6);
  assert.equal(o.plan.field.sx, 0.5);
  assert.equal(d.name, 'Depo');
  assert.equal(d.ok, false, 'Depo: Em 120 < 300 (ORNEK-B)');
  assert.equal(d.plan, null);
  assert.equal(M.ugrOther.length, 1); assert.equal(M.ugrOther[0].name, 'Koridor'); assert.equal(M.ugrOther[0].below10, true);
  assert.equal(M.energy.rows.length, 2);
  assert.equal(M.energy.rows[1].LPD, 72 / 50);
  assert.ok(M.emergency.lines.length === 2 && M.emergency.glare[0].ok);
  assert.equal(M.engine, 'direct');
  assert.ok(M.assumptions.includes(DIRECT_NOTE));
  assert.equal(M.MF.maint.lines.length, 2);
  // mahal atlama ve kayıtlı enerji kaynağı
  const M2 = assembleModel({ ...sample(), rooms: { Depo: { skip: true } }, energy: { rows: [{ name: 'Ofis 1', area: 24, P: 144, LENI: 12.5, limit: 15, ok: true }], label: 'LENI birimi' } });
  assert.deepEqual(M2.rooms.map((R) => R.name), ['Ofis 1']);
  assert.equal(M2.rooms[0].checks.length, 0, 'profil / değer atanmamış mahal denetlenmez');
  assert.equal(M2.rooms[0].ok, null);
  assert.equal(M2.energy.rows[0].LENI, 12.5); assert.equal(M2.energy.source, 'LENI birimi');
  // dolaylı motor katkısı
  const M3 = assembleModel({ ...sample(), parts: [{ key: 'rad', engine: 'indirect', assume: ['Radyozite: 3 yansıma'] }] });
  assert.equal(M3.engine, 'indirect');
  assert.ok(!M3.assumptions.includes(DIRECT_NOTE) && M3.assumptions.includes('Radyozite: 3 yansıma'));
});

test('model: hesap yüzeyi sonuçları (görev + yakın çevre bir mahal), çizimdeki armatürler mahal sınırıyla sayılır', () => {
  const calcResults = [
    { uid: 'T1', name: 'Masa', role: 'task', measure: 'Eh', n: 20, Em: 560, Emin: 420, Emax: 650, Uo: 0.75, g2: 0.65, area: 4, reqEm: 500, reqUo: 0.6, ok: true, MF: 0.8 },
    { uid: 'T1:surround', parent: 'T1', name: 'Masa — yakın çevre', role: 'surround', measure: 'Eh', n: 30, Em: 250, Emin: 80, Emax: 400, Uo: 0.32, g2: 0.2, reqEm: 300, reqUo: 0.4, ok: false },
  ];
  const surfDefs = { T1: { def: { r: 'task', o: 'h', z: 0.75, p: 'ORNEK-A' }, loops: [[0, 0, 2, 0, 2, 2, 0, 2]] } };
  const lums = [{ x: 1, y: 1, typeId: 'A' }, { x: 5, y: 5, typeId: 'A' }];
  const M = assembleModel({ ...sample({ withViz: false }), calcResults, surfDefs, lums, photometry: { ...sample().photometry, runs: [] } });
  assert.equal(M.rooms.length, 1);
  const R = M.rooms[0];
  assert.equal(R.name, 'Masa');
  assert.equal(R.surfaces.length, 2);
  assert.equal(R.req.profile, 'ORNEK-A');
  assert.equal(R.nLum, 1, 'yalnız sınır içindeki armatür');
  assert.equal(R.P, 36);
  assert.equal(R.ok, false, 'yakın çevre gereksinimi sağlanmıyor');
  assert.equal(M.types[0].count, 2, 'adet çizimdeki armatürlerden');
  const rows = complianceRows(M);
  assert.equal(rows[0].room, 'Masa'); assert.equal(rows[0].result, '✗'); assert.match(rows[0].EmCheck, /560 ✓/);
});

test('PDF: kapak, kabuller, armatür veri sayfası (polar), mahal sayfası (plan görüntüsü + ✓/✗), acil, enerji, sorumluluk', async () => {
  const M = assembleModel(sample());
  const D = buildLightReport(M);
  const { pages, texts } = await streams(D);
  assert.equal(pages.length, 9, 'kapak, kabuller, armatür listesi, veri sayfası, özet, 2 mahal, acil, enerji+sorumluluk');
  const all = texts.map(plain);
  assert.match(all[0], /AYDINLATMA/); assert.match(all[0], /TASARIM RAPORU/); assert.match(all[0], /Örnek Proje/);
  assert.match(all[1], /kullanılan motor ve kabuller/); assert.match(all[1], /Doğrudan bileşen/); assert.match(all[1], /LLMF = 0,95/); assert.match(all[1], /ORNEK-A/);
  assert.match(all[2], /Armatür listesi/); assert.match(all[2], /ORNEK PANEL/);
  assert.match(all[3], /Armatür veri sayfası/); assert.match(all[3], /cd\/klm/); assert.match(all[3], /C0 – C180|C0 \\226 C180|C0 . C180/);
  assert.ok(/ l /.test(texts[3]) && texts[3].split(' l ').length > 100, 'polar eğri vektörel çizilir');
  assert.match(all[4], /Mahaller/); assert.match(all[4], /Ofis 1/); assert.match(all[4], /Depo/);
  assert.match(all[5], /Ofis 1/); assert.match(all[5], /Uygunluk/); assert.match(all[5], /UGR \(en büyük\)/);
  assert.ok(texts[5].includes('/Im1 Do'), 'mahal planında sahte renk görüntüsü');
  assert.ok(pages[5].images?.length === 1 && pages[5].images[0].alpha, 'görüntü RGBA → SMask');
  assert.ok(texts[5].includes('/F4'), '✓/✗ işaretleri ZapfDingbats ile');
  assert.ok(pages[5].dingbats && pages[6].dingbats);
  assert.ok(!pages[6].images, 'planı olmayan mahalde görüntü yok');
  assert.match(all[6], /Depo/); assert.match(all[6], /UYGUN DEĞİL/);
  assert.match(all[7], /Acil aydınlatma/); assert.match(all[7], /Kaçış yolu K1/); assert.match(all[7], /Anti-panik alanı A1: Emin düşük/);
  assert.match(all[8], /Enerji/); assert.match(all[8], /LENI \(TS EN 15193-1\) bu raporda hesaplanmadı/); assert.match(all[8], /Sorumluluk notu/);
  // yer imleri
  const titles = D.marks.map((m) => m.title);
  for (const t of ['Kapak', '1. Proje ve kabuller', '2. Armatürler', '3. Mahaller', 'Ofis 1', 'Depo', '4. Acil aydınlatma', '5. Enerji', 'Sorumluluk notu']) assert.ok(titles.includes(t), t);
  // PDF dosyası
  const bytes = await lightReportPdf(M);
  const s = latin(bytes);
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.equal((s.match(/\/Type \/Page /g) || []).length, 9);
  assert.match(s, /\/Subtype \/Image \/Width \d+ \/Height \d+ \/ColorSpace \/DeviceRGB/);
  assert.match(s, /\/ColorSpace \/DeviceGray/);
  assert.match(s, /\/BaseFont \/ZapfDingbats/);
  assert.match(s, /\/XObject << \/Im1 \d+ 0 R >>/);
  assert.match(s, /\/Outlines \d+ 0 R/);
  assert.ok(s.trimEnd().endsWith('%%EOF'));
});

test('PDF: seçenekler (veri / mahal sayfaları kapalı), boş model, eklenti sayfası ve hatası', async () => {
  const M = assembleModel({ ...sample(), options: { typePages: false, roomPages: false, emergency: false, energy: false } });
  const { pages } = await streams(buildLightReport(M));
  assert.equal(pages.length, 4, 'kapak, kabuller, armatür listesi, mahal özeti (+sorumluluk)');
  const E = buildLightReport(assembleModel({}));
  const t = await streams(E);
  assert.equal(t.pages.length, 2);
  assert.match(plain(t.texts[1]), /Sorumluluk notu/);
  const calls = [];
  const D = buildLightReport(assembleModel({}), { parts: [{ key: 'x', label: 'Ek sayfa', render: (DD, ctx) => { calls.push(ctx.model.schema); DD.para('EK-ICERIK', 9); } }, { key: 'y', render: () => { throw new Error('bozuk'); } }] });
  const u = await streams(D);
  assert.deepEqual(calls, ['voltcad.aydrapor/1']);
  const txt = u.texts.map(plain).join(' ');
  assert.match(txt, /EK-ICERIK/); assert.match(txt, /Bölüm oluşturulamadı \(y\): bozuk/);
  assert.ok(RESPONSIBILITY.includes('mühendis doğrulaması'));
});

test('elektrik raporu bölümü: yalnız mahal varsa yazar', async () => {
  const D = new PdfDoc();
  assert.equal(reportSection(D, assembleModel({})), false);
  assert.equal(reportSection(D, assembleModel(sample())), true);
  const { texts } = await streams(D);
  const t = plain(texts.join(' '));
  assert.match(t, /mahal uygunluk özeti/); assert.match(t, /Ofis 1/); assert.match(t, /AYDRAPOR/);
});

test('sahte renk görüntüsü: alan dışı saydam, en uzun kenar sınırlı', () => {
  const F = { nx: 4, ny: 2, sx: 1, sy: 1, ox: 0, oy: 0, mask: Uint8Array.from([0, 1, 1, 1, 1, 1, 1, 1]), values: Float64Array.from([0, 10, 20, 30, 40, 50, 60, 70]) };
  const S = fieldScale(F);
  const im = fieldImage(F, S);
  assert.ok(im.w <= 640 && im.h <= 640 && im.w === 2 * im.h);
  // ilk düğüm (alt satır, sol) maske dışı → görüntünün sol-alt pikseli saydam
  assert.equal(im.rgba[((im.h - 1) * im.w) * 4 + 3], 0);
  assert.equal(im.rgba[3], 255);
});

test('pdf.js: görüntü XObject (Flate, SMask, DCT) ve /F4 yalnız kullanılınca; eski çıktı değişmez', () => {
  const page = { W: 100, H: 100, stream: { data: new TextEncoder().encode('q Q'), filter: '' } };
  const plainOut = latin(buildPdf([page], 'T'));
  assert.ok(!plainOut.includes('/XObject') && !plainOut.includes('ZapfDingbats') && plainOut.includes('/Font << /F1 3 0 R /F2 5 0 R /F3 6 0 R >>'));
  const rgb = new Uint8Array(2 * 2 * 3).fill(200);
  const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]);
  const out = latin(buildPdf([{ ...page, images: [{ name: 'Im1', w: 2, h: 2, data: rgb, filter: '', alpha: { data: new Uint8Array(4).fill(128), filter: '' } }, { name: 'Im2', w: 1, h: 1, data: jpeg, filter: 'DCT' }, { name: '1bad', w: 1, h: 1, data: rgb }], dingbats: true }], 'T'));
  assert.match(out, /\/XObject << \/Im1 (\d+) 0 R \/Im2 (\d+) 0 R >>/);
  assert.match(out, /\/Width 2 \/Height 2 \/ColorSpace \/DeviceRGB \/BitsPerComponent 8 \/SMask \d+ 0 R \/Length 12 >>/);
  assert.match(out, /\/ColorSpace \/DeviceGray \/BitsPerComponent 8 \/Length 4 >>/);
  assert.match(out, /\/Length 4 \/Filter \/DCTDecode >>/);
  assert.match(out, /\/F4 (\d+) 0 R/);
  assert.match(out, /\/BaseFont \/ZapfDingbats/);
  // xref girdi sayısı nesne sayısıyla tutarlı
  const size = +out.match(/\/Size (\d+)/)[1];
  const objs = (out.match(/^\d+ 0 obj$/gm) || []).length;
  assert.equal(size, objs + 1);
  // textOps: ding kapalıyken davranış aynı (✓ Helvetica'da '?' olur), açıkken /F4
  assert.equal(textOps('a✓', 9), '/F1 9 Tf (a?) Tj');
  assert.equal(textOps('a✓✗', 9, false, { ding: true }), '/F1 9 Tf (a) Tj /F4 9 Tf (37) Tj');
  assert.equal(textOps('η', 9), '/F2 9 Tf (h) Tj');
});

test('PdfDoc: path / circle / image işlemleri, geçersiz görüntü reddedilir', async () => {
  const D = new PdfDoc();
  D.path([[0, 0], [10, 0], [10, 10]], { w: 0.3, stroke: '1 0 0', fill: '0 1 0', dash: [1, 1] });
  D.path([[0, 0]]);
  D.circle(5, 5, 2);
  assert.equal(D.image(0, 0, 10, 10, { w: 2, h: 1, rgb: new Uint8Array(5) }), false, 'boyut tutarsız');
  assert.equal(D.image(0, 0, 10, 10, { w: 1, h: 1, rgb: new Uint8Array([1, 2, 3]) }), true);
  assert.equal(D.image(0, 0, 10, 10, { w: 1, h: 1, rgba: new Uint8Array([1, 2, 3, 255]) }), true);
  D.text(10, 10, 'Sonuç ✓', 9);
  const { pages, texts } = await streams(D);
  assert.match(texts[0], /\[2\.835 2\.835\] 0 d .* B Q/);
  assert.ok(texts[0].includes('/Im1 Do') && texts[0].includes('/Im2 Do'));
  assert.equal(pages[0].images.length, 2);
  assert.ok(!pages[0].images[1].alpha, 'tam opak RGBA maskesiz');
  assert.equal(pages[0].dingbats, true);
});
