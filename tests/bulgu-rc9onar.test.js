// rc.8 → rc.9 birleştirmesinin onarımı: nokta okuyucularında tek ondalık kuralı, vazgeçilen kayıt, yalnız .vcad'de saklanan parsel verisi, eskiyen vaziyet planı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { kur, dugme, bekle, anaPencere } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { importPoints } from '../src/pdfimport.js';
import { sniffPoints, readPoints } from '../src/pv/terrainio.js';
import { readCoordinates, previewParcels, placeParcels, geoStore } from '../src/ext/geomap.js';
import { previewSite, placeSite, siteStale } from '../src/ext/siteplan.js';
import { STALE_CODES } from '../src/ext/placed.js';
import { fieldWhy } from '../src/pv/numgroup.js';
import { projectParts } from '../src/tabs/projects.js';
import { dxfDataLoss } from '../src/docdata.js';
import { newPanel } from '../src/panel.js';
import * as i18n from '../src/i18n.js';

const rd = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const coordin = (s, o) => { const r = importPoints(s, o); return { pts: r.entities.filter((e) => e.type === 'POINT').map(({ position: p }) => [p.x, p.y, p.z]), bad: r.badRows.map((b) => [b.line, b.why]), note: r.note }; };
const arazi = (s) => { const q = sniffPoints(s), r = readPoints(s, q.map, { sep: q.sep, header: q.header }); assert.deepEqual(r.errors, [], s); return { pts: r.pts.map((p) => [p.x, p.y, p.z ?? 0]), bad: r.bad.map((b) => [b.line, b.why]), note: r.note ?? '' }; };
const ayni = (s) => { const a = coordin(s), b = arazi(s); assert.deepEqual(a, b, s); return a; };

test('virgül ve noktanın karıştığı nokta dosyası COORDIN ve ARAZIOKU\'da aynı okunur', () => {
  let r = ayni('A1;482000.91;4419999,50;1,100\nA2;482010.91;4419999,50;1.000,21'); // kot sütunu virgüllü: 1,1 m; eskiden COORDIN almıyordu
  assert.deepEqual(r.pts, [[482000.91, 4419999.5, 1.1]]); assert.match(r.bad[0][1], /binlik ayracı var/);
  r = ayni('A1 482010,123 4419999,50 1.100\nA2 482010.5 4419999,50 951'); assert.equal(r.pts.length, 1); assert.match(r.bad[0][1], /anlaşılamıyor/);
  r = ayni('482,000.92 4,419,999.50 1,100'); assert.deepEqual(r.pts, []); // ARAZIOKU virgülü ayraç sayıp 482 / 419 okuyordu
  r = ayni('A1 482,000.92 4419999,50 951'); assert.deepEqual(r.pts, []); // ARAZIOKU 4419999,5 / 951 okuyordu
  r = ayni('1, 482000.1, 4420000.2, 951.2'); assert.deepEqual(r.pts, [[482000.1, 4420000.2, 951.2]]); // COORDIN satırı söylemeden atlıyordu
});
test('numarasız "482000;4420000;951": ilk sayı nokta numarası sanılmaz; numaralı satır eskisi gibidir', () => {
  assert.deepEqual(ayni('482000;4420000;951\n482010;4420010;952').pts, [[482000, 4420000, 951], [482010, 4420010, 952]]);
  assert.deepEqual(ayni('1;482000;4420000;951').pts, [[482000, 4420000, 951]]); assert.deepEqual(coordin('1;10;20').pts, [[10, 20, 0]]);
});
test('rastgele karışık dosyalarda iki okuyucu aynı noktaları ve aynı nedenleri verir', () => {
  let s = 7; const R = () => (s = (s * 48271) % 2147483647) / 2147483647, P = (a) => a[Math.floor(R() * a.length)];
  const X = ['482000', '482000,91', '482010.92', '482.000,92', '482,000.92'], Y = ['4420000', '4419999,50', '4419999.50', '4.419.999,50', '4,419,999.50', '4.420.000'];
  const Z = ['1.100', '1,100', '999,30', '999.3', '1.000,21', '1,000.21', '951', '', '12.500', '12,500'];
  for (let i = 0; i < 3000; i++) {
    const sep = P([';', '\t', ' ']), id = R() < 0.7;
    ayni(Array.from({ length: 1 + Math.floor(R() * 4) }, (_, k) => [...(id ? [`A${k + 1}`] : []), P(X), P(Y), P(Z)].join(sep).replace(/[; \t]+$/, '')).join('\n'));
  }
});
test('yerel koordinatta "12.500" kotu: metre çiziminde ondalıktır (12.500 m olamaz), birim bilinmiyorsa alınmaz ve söylenir', () => {
  const s = 'A;10;20;12.500'; assert.deepEqual(coordin(s, { unitM: 1 }).pts, [[10, 20, 12.5]]); assert.deepEqual(arazi(s).pts, [[10, 20, 12.5]]);
  for (const unitM of [0, 0.001]) assert.match(coordin(s, { unitM }).bad[0][1], /anlaşılamıyor/);
  assert.match(rd('src/main.js'), /importPoints\(text, \{ \.\.\.res0, unitM: lengthUnknown\(doc\) \? 0 : unitToMeter\(doc\.units\) \}\)/);
});
test('PARSELOKU\'ya yapıştırılan koordinat aynı kuralla okunur', () => {
  const oku = (...r) => { const o = readCoordinates(r.join('\n')); return o.complete ? o.features[0].rings[0].points.slice(0, r.length) : o.problems.map((p) => p.message).join(); };
  assert.match(oku('482000,91 4419999,50', '1.100 4419999,50', '482010,91 4420010,50'), /^2\. satır: sayılarda binlik ayracı var/); // 1,1 m okunuyordu
  assert.match(oku('482.000,92 4.419.999,50', '482010 4420000', '482010 4420010'), /^1\. satır: sayılarda binlik ayracı var/);
  assert.match(oku('0 0', '1.250 0', '1.250 10'), /^2\. satır: "1\.250" binlik mi ondalık mı/);
  assert.deepEqual(oku('0,5 0', '1,250 0', '1,250 10'), [[0.5, 0], [1.25, 0], [1.25, 10]]);
  const o = readCoordinates('10.123 20.456\n12.123 20.456\n12.123 22.456'); assert.ok(o.complete); assert.match(o.problems[0].message, /ondalıklı okundu/);
  const TM = 'TUREF/TM33', kare = readCoordinates('500000 4400000\n500020 4400000\n500020 4400010'), donus = (p) => previewParcels(kare, { source: TM, target: 'ED50/TM33', datum: { method: 'points', points: p } }).errors.join();
  assert.match(donus('500000,5 4400000 500010 4400010\n500020 4400000 1.100 4400010'), /2\. satır: sayılarda binlik/);
});
test('tapu alanı ve sıfır noktası alanında "1.250" sessizce 1,25 olmaz', () => {
  assert.equal(fieldWhy('1.250'), '"1.250" binlik mi ondalık mı belli değil: 1250 ya da 1.2500 yazın'); assert.match(fieldWhy('1.250,50'), /binlik ayracı olmadan/);
  for (const v of ['', '1250', '1250,5', '12,5', '0,125']) assert.equal(fieldWhy(v), '');
});

// ---------------------------------------------------------------- kayıt penceresinde vazgeçme
test('hesap raporu: kayıt penceresinde vazgeçilince "oluşturuldu" denmez ve proje değişmez', async () => {
  const H = kur(), panelProject = { list: [newPanel()] }, said = []; let kayit = 0, yanit = null, tarih;
  const ac = anaPencere('reportDialog', { t: i18n.t, tn: i18n.tn, numLocale: i18n.numLocale, getOutLang: i18n.getOutLang, h: H.h, openDlg: H.openDlg, panelProject, savePanel: () => { kayit++; }, todayIso: () => '2027-01-02', outLangRow: () => [], ensureLanguage: async () => {},
    electricalReport: async (l, m) => { tarih = m.date; return new Uint8Array(1); }, scheduleDrift: () => [], unitToMeter: () => 1, saveBlob: async () => yanit, toast: (m) => said.push(m), doc: H.doc });
  ac(); dugme(H.form, /PDF oluştur/).click(); await bekle();
  assert.match(tarih, /^\d/); assert.deepEqual(said, []); assert.equal(kayit, 0); assert.deepEqual(Object.keys(panelProject), ['list']);
  yanit = 'C:/r.pdf'; ac(); dugme(H.form, /PDF oluştur/).click(); await bekle();
  assert.deepEqual(said, ['Hesap raporu oluşturuldu']); assert.equal(kayit, 1); assert.equal(panelProject.meta.date, tarih);
  const src = rd('src/main.js'), g = src.slice(src.indexOf('const go = async (word = false)')); // Word aynı yoldan geçer
  assert.match(g.slice(0, 2000), /const p = W \? await saveBlob\([^\n]+\n\s+: await saveBlob\([^\n]+\n\s+if \(p === null\) return;/);
});
test('hiçbir çıktı, vazgeçilen kayıttan sonra başarı iletisi vermez', async () => {
  const dir = new URL('../src/ext/', import.meta.url);
  for (const f of ['src/main.js', 'src/ui/panel-ui.js', ...fs.readdirSync(dir).filter((x) => x.endsWith('.js')).map((x) => 'src/ext/' + x)]) {
    const L = rd(f).split('\n');
    L.forEach((l, i) => { if (/^\s*(?:else )?await [\w.()]*saveBlob\??\.?\(.*\);$/.test(l)) assert.doesNotMatch(L.slice(i + 1, i + 3).join('\n').split(/\n\s*\}/)[0], /\b(?:toast|say|msg)\??\.?\((?!.*err)/, `${f}:${i + 1}`); });
  }
  const H = kur({ extra: { saveBlob: async () => null } }), { exportXlsx } = await import('../src/ext/reports.js');
  await exportXlsx(H, []); assert.deepEqual(H.toasts, []); H.saveBlob = async () => 'a.xlsx'; await exportXlsx(H, []); assert.equal(H.toasts.length, 1);
});

// ---------------------------------------------------------------- yalnız .vcad'de saklanan veri
test('DXF / DWG kaydında parsel kaydı ve çapraz kontrol işareti adıyla söylenir; açılmış boş kayıt söylenmez', () => {
  const blank = { list: [newPanel()], cur: 0 }, P = (ext) => projectParts({ ...structuredClone(blank), ext }, blank).lost;
  assert.deepEqual(P({ geomap: { v: 1, parcels: [] }, crosscheck: { known: {}, areas: [] } }), []);
  assert.deepEqual(P({ geomap: { v: 1, parcels: [{ id: 'a' }] } }), ['okunan parseller ve vaziyet planı']);
  assert.deepEqual(P({ geomap: { v: 1, parcels: [], plans: [{ parcel: 'x' }] } }), ['okunan parseller ve vaziyet planı']);
  const lost = P({ crosscheck: { known: { a: { at: '2027-01-02' } }, areas: [] } }); assert.deepEqual(lost, ['çapraz kontrol işaretleri ve alanları']);
  assert.deepEqual(dxfDataLoss({ blocks: new Map() }, [], { project: { lost, settings: [] } }).lost, lost);
});

// ---------------------------------------------------------------- vaziyet planının güncelliği
test('eskiyen vaziyet planı MESAJLAR kuralında ve yazdırmadan önce pencereyle aynı yargıyla söylenir', async () => {
  const project = { list: [], cur: 0, source: null, ext: {} }, H = kur({ project }), doc = H.doc; doc.units = 4;
  const { evaluate, createContext, listPacks } = await import('../src/rules.js');
  const bulgu = () => evaluate(createContext({ doc, project }), { packList: listPacks().filter((p) => p.id === 'vaziyet'), prev: [], keepFixed: false }).findings.filter((f) => f.state !== 'ignored');
  assert.ok(STALE_CODES.has('VAZIYET.CIZIMESKI')); assert.deepEqual(bulgu(), []);
  const kare = '500000 4400000\n500020 4400000\n500020 4400010\n500000 4400010';
  assert.ok(placeParcels(doc, previewParcels(readCoordinates(kare, { ada: '12', parsel: '4' }), { source: 'TUREF/TM33' }), [500000, 4400000]).ok);
  const parcel = geoStore().parcels[0]; assert.deepEqual(bulgu(), [], 'plan yok');
  assert.ok(placeSite(doc, parcel, previewSite(doc, parcel, { scale: 200, north: 'grid', setbacks: [[1, 1, 1, 1]] })).ok);
  assert.deepEqual(bulgu(), []); assert.equal(registry.staleDrawing(), '');
  const id = doc.order.find((i) => doc.items.get(i).e.uid === parcel.uids[0]), before = doc.items.get(id).e, after = structuredClone(before); after.vertices[2].x += 1000;
  doc.commit('sınır', [{ id, before, after }]); assert.equal(siteStale(doc, parcel), true);
  const [f] = bulgu(); assert.match(f.message, /: Vaziyet planı güncel değil$/); assert.ok(geoStore().plans[0].output.includes(f.refs.uids[0])); assert.match(registry.staleDrawing(), /Vaziyet planı güncel değil/);
  doc.undo(); assert.deepEqual(bulgu(), []); assert.equal(registry.staleDrawing(), '');
  const out = new Set(geoStore().plans[0].output); doc.deleteIds('sil', doc.order.filter((i) => out.has(doc.items.get(i).e.uid))); assert.deepEqual(bulgu(), [], 'çıktısı silinmiş plan çizimde değildir');
});

// ---------------------------------------------------------------- çapraz kontrol: rc.8'in yeni şema yazısı
test('tek hattaki "%e=1,24 L2" en yüklü fazın düşümüdür: çapraz kontrol çıkışı tek fazlı sanmaz', async () => {
  const { dissect } = await import('../src/crosscheck/values.js');
  assert.equal(dissect('L=20 m  %e=1,24 L2').phase, undefined); assert.equal(dissect('NYY 5x10  L=20 m  %e=0,5 L1, Σ%e=1,24 L1').phase, undefined);
  assert.equal(dissect('L=20 m  %e=1,24 L2').L.v, 20); assert.equal(dissect('3 kW  L2').phase.v.ph, 'L2'); assert.equal(dissect('%e=1,24  L2L').phase, undefined);
});
