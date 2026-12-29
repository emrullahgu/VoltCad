// Hak ediş: onaylı dönem bir belgedir (her bilgisi onay kaydından gelir), Metrajdan birim çevirir, endeks silinen terimden devralınmaz.
// Pencere ve komut testleri gerçek pencere koduyla (sahte DOM), belge testleri çıktının kendisiyle çalışır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { manualItem, freezeContract, mergeContract } from '../src/progress/contract.js';
import { defaultProgress, normalizeProgress, computeAll, setLocked, progressCsv } from '../src/progress/model.js';
import { progressSheets } from '../src/progress/workbook.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { writeProgressSection, buildProgressPdf } from '../src/progress/report.js';
import { measureToPoz } from '../src/progress/periods.js';
import { DocxDoc } from '../src/docx.js';
import { unitFactor, parsePriceList } from '../src/prices.js';
import { defaultState, costQuantities, computeCost } from '../src/boqcost.js';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import { readdirSync, readFileSync } from 'node:fs';
import '../src/ext/progress.js';

const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b}, bulunan ${a}`);
const val = (c) => (c && typeof c === 'object' ? c.v : c);
const flat = (s) => s.rows.map((r) => r.map((c) => String(val(c) ?? '')).join(' | ')).join('\n');
const sheet = (S, re) => S.find((s) => re.test(s.name));
const denet = (S) => { const c = checkFormulas(S); assert.deepEqual([c.errors, c.mismatches], [[], []]); };
const docText = async (st, idx, o = {}) => strFromU8(unzipSync(await buildProgressPdf(st, computeAll(st), idx, { ...o, Doc: DocxDoc }))['word/document.xml']).replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
const bolum = (st, idx) => { const D = { yazi: '', heading(t) { D.yazi += t + '\n'; }, para(t) { D.yazi += t + '\n'; }, kv(r) { D.yazi += r.map((x) => x.join(': ')).join('\n') + '\n'; }, table(h, r) { D.yazi += r.map((x) => (x.cells || x).join(' | ')).join('\n') + '\n'; } }; writeProgressSection(D, st, computeAll(st), idx, {}); return D.yazi; };
/** Dönemin bütün belgeleri: ad → metin */
async function belgeler(st, idx) {
  const S = progressSheets(st, computeAll(st), { upTo: idx, diff: st.lastDiff }); denet(S);
  return { csv: progressCsv(st, computeAll(st), idx), pdf: bolum(st, idx), word: await docText(st, idx, { diff: st.lastDiff }), xlsx: S.map(flat).join('\n') };
}
/** Tek kalem 1.000 TRY, KDV %20 */
function bin(esc = null, period = {}) {
  const it = manualItem({ poz: 'P1', desc: 'Kablo', unit: 'm', qty: 100, price: 10 });
  return normalizeProgress({ contract: { items: [it] }, periods: [{ no: 1, date: '2026-01-31', cum: { [it.id]: 100 }, ...period }], template: { vatPct: 20, ...(esc ? { esc } : {}) } });
}
const FIYAT = (unit, price) => parsePriceList(`Poz No;Tanım;Birim;Birim Fiyat;Para Birimi\nT.1;Tel;${unit};${price};TRY\n`, { name: 'L' }).list;
/** MALIYET'te tek elle kalem "Tel" ve sekme */
function ortam(unit, qty, price, listUnit = unit) {
  const doc = new CadDocument(); doc.units = 6;
  const cs = defaultState(); cs.lists = [FIYAT(listUnit, price)]; cs.extra = [{ id: 'x', cat: 'Ek kalemler', item: 'Tel', unit, qty }];
  cs.map = { 'Ek kalemler|Tel': { poz: 'T.1' } };
  const project = { list: [], cur: 0, source: null, ext: { boqcost: cs, progress: normalizeProgress(defaultProgress()) } };
  const H = kur({ project, doc }), el = H.h('div'); document.body.append(el);
  const ciz = () => registry.tabs.find((x) => x.key === 'progress').render(el);
  const sekme = (re) => { ciz(); dugme(el, re).click(); };
  return { H, project, cs, el, ciz, sekme, st: () => project.ext.progress, cost: () => computeCost(costQuantities([], doc, null, { extra: cs.extra }).rows, cs) };
}
async function metrajdan(o) {
  o.sekme(/^Kalemler$/);
  const var_ = () => o.el.querySelectorAll('button').some((b) => /Metrajdan/.test(b.textContent));
  if (!var_()) o.el.querySelectorAll('tr').find((x) => /T\.1/.test(x.textContent)).click();
  if (!var_()) o.ciz();
  dugme(o.el, /Metrajdan/).click(); await bekle();
}
const kesif = async () => { registry.actions.progresscontract(); await bekle(); };

// ---------------------------------------------------------------- 4: birim
test('birim çevrimi: uzunluk, kütle, alan, hacim; farklı ölçüler çevrilmez', () => {
  // elle: 1 km = 1000 m = 100 000 cm = 10 × 100 m; 1 t = 1000 kg; 1 m² = 10 000 cm²; 1 m³ = 1000 lt
  for (const [a, b, k] of [['km', 'm', 1000], ['m', 'km', 0.001], ['cm', 'm', 0.01], ['m', 'cm', 100], ['mm', 'm', 0.001], ['cm', 'mm', 10], ['km', '100 m', 10], ['kg', 't', 0.001], ['ton', 'kg', 1000], ['g', 'kg', 0.001], ['m²', 'cm2', 10000], ['lt', 'm³', 0.001], ['adet', 'ad.', 1]]) {
    const u = unitFactor(a, b); assert.ok(u.ok && !u.warn, `${a} → ${b}`); near(u.factor, k);
  }
  for (const [a, b] of [['m', 'adet'], ['kg', 'm'], ['m²', 'm'], ['m³', 'm²'], ['t', 'adet'], ['götürü', 'm']]) assert.equal(unitFactor(a, b).ok, false, `${a} → ${b}`);
});

test('Metrajdan: metraj birimi değişse de miktar sözleşme birimine çevrilir (1 km = 1000 m, 10.000 TRY)', async () => {
  const o = ortam('m', 1000, 10); await kesif(); registry.actions.progressperiod();
  const st = o.st(), it = st.contract.items[0];
  assert.equal(it.unit, 'm'); near(it.qty, 1000);
  for (const [unit, qty] of [['km', 1], ['m', 1000], ['cm', 100000], ['100 m', 10]]) {
    o.cs.extra[0] = { ...o.cs.extra[0], unit, qty }; delete st.periods[0].cum[it.id];
    await metrajdan(o); near(st.periods[0].cum[it.id], 1000); near(computeAll(st).icmal[0].now.work, 10000);
  }
  // çevrilemeyen birim: miktar değişmez, neden yazılır
  st.periods[0].cum[it.id] = 7; o.H.toasts.length = 0; o.cs.extra[0] = { ...o.cs.extra[0], unit: 'adet', qty: 5 };
  await metrajdan(o); assert.equal(st.periods[0].cum[it.id], 7);
  assert.ok(o.H.toasts.some(([m, e]) => e && /adet/.test(m) && /çevrilemez/.test(m)), JSON.stringify(o.H.toasts));
  // aynı ad iki birimle: birimi uyan satır alınır
  o.cs.extra.push({ id: 'y', cat: 'Ek kalemler', item: 'Tel', unit: 'km', qty: 0.25 });
  await metrajdan(o); near(st.periods[0].cum[it.id], 250);
});

test('MALIYET: aynı kalem adet, kg ve ton ile girilmişse kütleler tek satırda toplanır', () => {
  const x = (unit, qty) => ({ cat: 'Ek kalemler', item: 'Demir', unit, qty });
  const rows = costQuantities([], null, null, { extra: [x('adet', 3), x('kg', 500), x('t', 1.5)] }).rows;
  assert.deepEqual(rows.map((r) => [r.unit, r.qty]), [['adet', 3], ['kg', 2000]]); // 500 + 1,5 × 1000
});

test('Metrajdan: kg metraj, ton poz; dondurmada 1:1 kabul edilen birim aynı kalır', async () => {
  const o = ortam('kg', 2500, 30000, 't'); await kesif(); registry.actions.progressperiod();
  const st = o.st(), it = st.contract.items[0];
  near(it.qty, 2.5); near(it.qty * it.price, 75000);
  await metrajdan(o); near(st.periods[0].cum[it.id], 2.5);
  const p = ortam('m', 12, 100, 'takım'); await kesif(); registry.actions.progressperiod(); // m ↔ takım: MALIYET 1:1 aldı ve uyardı
  await metrajdan(p); near(p.st().periods[0].cum[p.st().contract.items[0].id], 12);
});

test('seçimden / katmandan ölçüm: ölçü türü poz birimine uymuyorsa yazılmaz', async () => {
  const o = ortam('kg', 5, 10); await kesif(); registry.actions.progressperiod();
  const ids = o.H.doc.addEntities('t', [{ type: 'LINE', layer: 'K', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 0, z: 0 } }]);
  for (const i of ids) o.H.editor.sel.add(i);
  registry.actions.progressmeasure(o.H.editor); await bekle();
  assert.equal(dugme(o.H.form, /^Ekle$/).disabled, true); assert.match(o.H.form.textContent, /çevrilemez/);
  near(measureToPoz(manualItem({ unit: 'nokta' }), 4, 'count'), 4); // tanınmayan sayım birimi: adet
});

// ---------------------------------------------------------------- 5: endeks
test('silinen endeks teriminin dönem değeri yeni terime geçmez', async () => {
  const o = ortam('m', 100, 10); await kesif(); registry.actions.progressperiod();
  const st = o.st(), p = st.periods[0]; p.cum[st.contract.items[0].id] = 100; st.template.vatPct = 20; st.template.esc.on = true; st.template.esc.B = 1;
  o.sekme(/^Şablon$/); dugme(o.el, /\+ terim/).click();
  const giris = (ti, i = -1) => o.el.querySelectorAll('input').filter((x) => x.getAttribute('title') === ti).at(i);
  yaz(giris('Ağırlık a'), '1'); yaz(giris('Temel endeks I0'), '100');
  o.sekme(/^İcmal$/); yaz(o.el.querySelectorAll('input').find((x) => /I0 = 100/.test(x.getAttribute('placeholder') || '')), '120');
  near(computeAll(st).icmal[0].now.pay, 1440); // 1000 × 1,2 × 1,2
  // terimin kodu değişince değeri kaybolmaz
  o.sekme(/^Şablon$/); yaz(giris('Kod'), 'L'); near(computeAll(st).icmal[0].now.pay, 1440);
  yaz(giris('Kod'), 'E1');
  o.el.querySelectorAll('button').filter((b) => /^Sil$/.test(b.textContent)).at(-1).click();
  dugme(o.el, /\+ terim/).click(); yaz(giris('Ağırlık a'), '1'); yaz(giris('Temel endeks I0'), '200');
  const I = computeAll(st).icmal[0];
  assert.equal(st.template.esc.terms.length, 1); assert.equal(I.pn, null); assert.equal(I.escGap, true); near(I.now.pay, 1200);
  assert.match(I.warnings.join(), /dönem endeksi girilmemiş/);
});

test('başka şablon yüklenince aynı kodlu terim eski endeksi almaz; aynı terim alır; eski dosyanın endeksleri okunur', async () => {
  const st0 = bin({ on: true, B: 1, terms: [{ key: 'L', label: 'İşçilik', weight: 1, base: 100 }] }, { esc: { idx: { L: 120 } } });
  near(computeAll(st0).icmal[0].now.pay, 1440); // eski kayıt: değer terim koduyla
  const o = ortam('m', 100, 10); o.project.ext.progress = st0;
  o.sekme(/^Şablon$/); dugme(o.el, /Kurgusal örnek şablon/).click(); await bekle(); // L: temel 100, ağırlık 0,3, başka ad
  const I = computeAll(o.st()).icmal[0]; assert.equal(I.pn, null); assert.equal(I.escTerms[0].cur, null);
});

// ---------------------------------------------------------------- 6, 13, 14: fiyat farkı
test('ağırlık toplamı 1 değilse onaydan sonra da uyarı ve "kesin değil" kalır, tutar değişmez', async () => {
  const st = bin({ on: true, B: 1, terms: [{ key: 'E', label: 'Endeks', weight: 0.8, base: 100 }] }, { esc: { idx: { E: 100 } } });
  const hep = async (ad) => {
    const I = computeAll(st).icmal[0]; near(I.now.esc, -200); near(I.now.pay, 960); assert.ok(I.gaps.length, ad); // 1000 × (0,8 − 1); (1000 − 200) × 1,2
    for (const [b, m] of Object.entries(await belgeler(st, 0))) { assert.match(m, /ağırlıkları toplamı 0,8/, `${ad} ${b}`); assert.match(m, /KESİN DEĞİL/, `${ad} ${b}`); }
  };
  await hep('taslak'); setLocked(st, st.periods[0], true); await hep('onaylı');
  st.template.esc.terms[0].weight = 1; normalizeProgress(st); await hep('şablon düzeltildi');
  const back = normalizeProgress(JSON.parse(JSON.stringify(st))); assert.match(computeAll(back).icmal[0].warnings.join(), /toplamı 0,8/);
  for (const k of ['v', 'warn', 'qwarn']) delete st.periods[0].snap[k]; delete st.periods[0].snap.icmal.gaps; await hep('eski onay: terimler kayıtlı');
});

test('onaylı fiyat farkı sayfası onay anındaki B ile yazılır; B saklanmamış eski onayda B yazılmaz', async () => {
  const st = bin({ on: true, B: 0.9, terms: [] }, { esc: { pn: 1.2 } });
  near(computeAll(st).icmal[0].now.esc, 180); // 1000 × 0,9 × 0,2
  setLocked(st, st.periods[0], true); st.template.esc.B = 0.5;
  const oku = () => { const S = progressSheets(st, computeAll(st), { upTo: 0 }); denet(S); return sheet(S, /^Fiyat farkı/); };
  let F = oku(), sat = (re) => F.rows.find((r) => re.test(String(val(r[0]))));
  assert.equal(val(sat(/^B katsayısı/)[5]), 0.9); assert.equal(val(sat(/^Fiyat farkı \(F\)/)[5]), 180);
  st.template.esc.on = false; F = oku(); assert.ok(F, 'şablonda fiyat farkı kapatıldı: onaylı sayfa kalır'); assert.equal(val(sat(/^B katsayısı/)[5]), 0.9);
  st.template.esc.on = true; delete st.periods[0].snap.v; delete st.periods[0].snap.esc;
  F = oku(); assert.equal(val(sat(/^B katsayısı/)[5]), '—'); assert.equal(val(sat(/^Fiyat farkı \(F\)/)[5]), 180);
  for (const m of Object.values(await belgeler(st, 0))) assert.match(m, /eski bir sürümde onaylanmış/);
});

test('elle girilen fiyat farkı ve kesinti her belgede elle diye yazılır, Pn gösterilmez', async () => {
  const st = bin({ on: true, B: 0.9, terms: [] }, { esc: { pn: 1.2, amount: 150 }, ded: { D1: 33 } });
  st.template.deductions = [{ id: 'D1', label: 'Teminat', kind: 'pct', base: 'work', rate: 5 }]; normalizeProgress(st);
  const bak = async () => { for (const [b, m] of Object.entries(await belgeler(st, 0))) {
    assert.match(m, /Fiyat farkı \(F\) — elle girildi/, b); assert.doesNotMatch(m, /Pn = 1,2/, b); assert.doesNotMatch(m, /Pn 1,2/, b);
    assert.match(m, /Teminat — elle \(dönem\)/, b); } };
  await bak(); setLocked(st, st.periods[0], true); await bak();
  const o = ortam('m', 1, 1); o.project.ext.progress = st; o.sekme(/^İcmal$/); assert.match(o.el.textContent, /Fiyat farkı \(F\) — elle girildi/);
});

test('onaylı dönemin kesinti oranı ve tabanı onay anındakidir', () => {
  const st = bin(); st.template.deductions = [{ id: 'D1', label: 'Teminat', kind: 'pct', base: 'work', rate: 5 }]; normalizeProgress(st);
  setLocked(st, st.periods[0], true); st.template.deductions[0].rate = 10; st.template.deductions[0].base = 'gross';
  const S = progressSheets(st, computeAll(st), { upTo: 0 }); denet(S);
  const r = sheet(S, /^İcmal/).rows.find((x) => /Teminat/.test(String(val(x[0])))); assert.deepEqual([val(r[3]), val(r[4]), r[5]], [50, 5, 'Yapılan iş (A)']);
});

// ---------------------------------------------------------------- 10: metraj karşılaştırması
test('onaylı belgeye yalnız onay anındaki karşılaştırma tarihiyle girer', async () => {
  const o = ortam('m', 100, 100); await kesif(); registry.actions.progressperiod();
  const st = o.st(), it = st.contract.items[0]; st.periods[0].cum[it.id] = 100;
  const onay = (on) => { o.sekme(/^İcmal$/); const c = o.el.querySelectorAll('label').find((x) => /^Onaylı$/.test(x.textContent.trim())).querySelector('input'); c.checked = on; c.fire('change'); };
  const fark = async () => { o.sekme(/^Metraj farkı$/); dugme(o.el, /Sözleşme ↔ güncel/).click(); await bekle(); };
  const word = async () => { o.H.files.length = 0; registry.actions.progressword(); await bekle(); const b = new Uint8Array(await o.H.files[0][1].arrayBuffer()); return strFromU8(unzipSync(b)['word/document.xml']).replace(/<[^>]+>/g, '|'); };
  onay(true); o.cs.extra[0].qty = 130; await fark(); // onaydan sonra alındı: +30 × 100 = 3.000
  assert.match(o.el.textContent, /3\.000,00/); assert.doesNotMatch(await word(), /3\.000,00/);
  onay(false); assert.match(await word(), /3\.000,00/); assert.match(await word(), /Karşılaştırma tarihi/); assert.doesNotMatch(await word(), /güncel değil/);
  o.cs.extra[0].qty = 150; assert.match(await word(), /güncel değil/); // çizim 150 m oldu
  o.sekme(/^Metraj farkı$/); assert.match(o.el.textContent, /güncel değil/);
  await fark(); onay(true); o.cs.extra[0].qty = 170; await fark(); // onay: +50 × 100 = 5.000; sonra +70
  const w = await word(); assert.match(w, /5\.000,00/); assert.doesNotMatch(w, /7\.000,00/); assert.doesNotMatch(w, /güncel değil/);
  const S = progressSheets(st, computeAll(st), { upTo: 0, diff: st.lastDiff }); denet(S);
  const D = flat(sheet(S, /^Metraj farkı/)); assert.match(D, /Karşılaştırma tarihi/); assert.match(D, /5000/); assert.doesNotMatch(D, /7000/);
});

// ---------------------------------------------------------------- 12: birim fiyat yuvarlaması
test('dondurmada 4 ondalığa yuvarlanan birim fiyat tutarı değiştiriyorsa sorulur ve sözleşmede yazılır', async () => {
  const o = ortam('m', 100000, '0,123456');
  near(o.cost().subtotal, 12345.6); // 100 000 × 0,123456
  o.H.onay = false; await kesif();
  assert.equal(o.st().contract.items.length, 0, 'vazgeçilince sözleşme oluşmaz');
  assert.match(o.H.sorular.join(), /12\.345,60/); assert.match(o.H.sorular.join(), /12\.350,00/); // 100 000 × 0,1235
  o.H.onay = true; await kesif();
  const st = o.st(); near(st.contract.items[0].price, 0.1235); near(computeAll(st).total, 12350);
  const S = progressSheets(st, computeAll(st), {}); denet(S); assert.match(flat(sheet(S, /^Sözleşme/)), /12\.345,60/);
  o.sekme(/^Sözleşme$/); assert.match(o.el.textContent, /12\.345,60/);
  const r = ortam('m', 100, '12,3456'); await kesif(); assert.equal(r.H.sorular.length, 0); assert.equal(r.st().contract.items.length, 1);
  // elle kalem: 4 ondalıktan ince fiyat belgede yazıldığı gibi hesaplanamaz
  r.sekme(/^Sözleşme$/); const g = (ph) => r.el.querySelectorAll('input').find((x) => x.getAttribute('placeholder') === ph);
  yaz(g('tanım'), 'ek'); yaz(g('miktar'), '1'); yaz(g('birim fiyat'), '0.123456'); r.el.querySelectorAll('button').filter((b) => /^Ekle$/.test(b.textContent)).at(-1).click();
  assert.equal(r.st().contract.items.length, 1); assert.ok(r.H.toasts.some(([m, e]) => e && /4 ondalık/.test(m)));
});

// ---------------------------------------------------------------- 15: ataşman
test('kümülatif girildiği için sayılmayan ölçüm satırı onaylı kitapta da işaretlidir', async () => {
  const st = bin(), it = st.contract.items[0], p = st.periods[0]; p.cum[it.id] = 30;
  p.lines.push({ id: 'a', itemId: it.id, desc: 'koridor', expr: '2 x 10', value: 20, src: 'manual' }); normalizeProgress(st);
  const bak = (ad) => { const S = progressSheets(st, computeAll(st), { upTo: 0 }); denet(S);
    assert.match(flat(sheet(S, /^Ataşman/)).split('\n').find((x) => /koridor/.test(x)), /hesaba katılmadı/, ad); assert.match(flat(sheet(S, /^Hak ediş/)), /yok sayıldı/, ad); };
  bak('taslak'); setLocked(st, p, true); bak('onaylı');
  assert.match(progressCsv(st, computeAll(st), 0), /yok sayıldı/);
  delete p.cum[it.id]; delete p.snap; p.locked = false; const S = progressSheets(st, computeAll(st), { upTo: 0 }); assert.doesNotMatch(flat(sheet(S, /^Ataşman/)), /hesaba katılmadı/);
});

// ---------------------------------------------------------------- 16: künye ve durum
test('CSV künyeyi ve onay durumunu taşır; onaylı belge künyesi sonradan değişmez', async () => {
  const st = bin(); Object.assign(st.meta, { project: 'Okul', contractNo: 'S-7', employer: 'Kurum', contractor: 'Yüklenen' });
  const taslak = progressCsv(st, computeAll(st), 0);
  for (const x of [/Okul/, /S-7/, /Kurum/, /Yüklenen/, /taslak/]) assert.match(taslak, x);
  setLocked(st, st.periods[0], true); Object.assign(st.meta, { project: 'Hastane', employer: 'Başkası' });
  const B = await belgeler(st, 0); assert.match(B.csv, /onaylı/); assert.doesNotMatch(B.csv, /taslak/); assert.match(B.csv, /Onay tarihi/);
  for (const [b, m] of Object.entries(B)) { assert.match(m, /Okul/, b); assert.match(m, /Kurum/, b); assert.doesNotMatch(m, /Hastane|Başkası/, b); }
  delete st.periods[0].snap.v; delete st.periods[0].snap.meta; // eski onay: güncel künye onaylı diye yazılmaz
  for (const [b, m] of Object.entries(await belgeler(st, 0))) { assert.doesNotMatch(m, /Hastane|Başkası/, b); assert.match(m, /eski bir sürümde onaylanmış/, b); }
});

test('onaylı kitabın sözleşme sayfası onay anındaki sözleşmedir; sonradan eklenen kalem yazılmaz', async () => {
  const cost = (L) => ({ currency: 'TRY', lines: L.map(([a, q, p]) => ({ key: `k|${a}`, cat: 'k', item: a, status: 'ok', poz: a, unit: 'm', priceUnit: 'm', factor: 1, qty: q, qtyGross: q, unitPrice: p, rate: 1 })) });
  const st = normalizeProgress(defaultProgress()); st.contract = freezeContract(cost([['AAA', 10, 10], ['BBB', 5, 4]]), { name: 'Eski ad' }).contract;
  const id = st.contract.items[0].id; st.periods.push({ no: 1, date: '2026-01-31', cum: { [id]: 4 } }); normalizeProgress(st);
  setLocked(st, st.periods[0], true);
  st.contract = mergeContract(st.contract, freezeContract(cost([['CCC', 7, 9], ['AAA', 20, 20]]), { name: 'Yeni ad' }).contract, new Set([id])); normalizeProgress(st);
  const B = await belgeler(st, 0);
  for (const [b, m] of Object.entries(B)) assert.doesNotMatch(m, /CCC|Yeni ad/, b);
  const S = progressSheets(st, computeAll(st), { upTo: 0 }), C = sheet(S, /^Sözleşme/);
  assert.deepEqual(C.rows.filter((r) => /^(AAA|BBB)$/.test(String(r[1]))).map((r) => [r[0], r[1], val(r[4]), val(r[5]), val(r[6])]), [['1', 'AAA', 10, 10, 100], ['2', 'BBB', 5, 4, 20]]);
  assert.equal(val(C.rows.at(-1)[6]), 120); assert.match(flat(C), /Eski ad/);
  st.periods.push({ no: 2, date: '2026-02-28', cum: { [id]: 6 } }); normalizeProgress(st);
  const S2 = progressSheets(st, computeAll(st), { upTo: 1 }); denet(S2); assert.match(flat(sheet(S2, /^Sözleşme/)), /CCC/);
});

// ---------------------------------------------------------------- denetim: işlem sırası, eski dosya, dil
test('eski dosya: 1:1 dondurulmuş kg ↔ ton sözleşmede Metrajdan sözleşme ölçeğinde kalır', async () => {
  const o = ortam('kg', 2500, 30, 'ton'); await kesif(); registry.actions.progressperiod();
  const st = o.st(), it = st.contract.items[0]; Object.assign(it, { factor: 1, qty: 2500, unit: 'ton' }); // rc.7 kaydı: birim uyumsuz, 1:1 alındı ve uyarıldı
  await metrajdan(o); near(st.periods[0].cum[it.id], 2500); near(computeAll(st).icmal[0].now.work, computeAll(st).total); // 2500 × 30 = 75.000, %100
  o.cs.extra[0] = { ...o.cs.extra[0], unit: 't', qty: 2.5 }; await metrajdan(o); near(st.periods[0].cum[it.id], 2500); // 2,5 t = 2500 kg
});

test('eski dosyanın "…|ton" satır eşlemesi ve sözleşme anahtarı geçerli kalır', () => {
  const x = (unit, qty) => ({ cat: 'Ek kalemler', item: 'Demir', unit, qty });
  const st = defaultState(); st.lists = [FIYAT('ton', 20000)];
  st.map = { 'Ek kalemler|Demir|ton': { poz: 'T.1' }, 'Ek kalemler|Demir|cm': { poz: 'T.1' } };
  const say = (extra) => computeCost(costQuantities([], null, null, { extra }).rows, st).lines;
  const L = say([x('adet', 3), x('ton', 1.5)]); assert.equal(L[1].key, 'Ek kalemler|Demir|ton'); near(L[1].amount, 30000); // 1,5 × 20.000
  assert.equal(say([x('adet', 3), x('cm', 5)])[1].key, 'Ek kalemler|Demir|cm');
  // rc.7'de ayrı satır olan ton, eşlenmemiş kg satırına katılınca fiyatsız kalmaz: (500 + 1500) kg = 2 t × 20.000
  const B = say([x('kg', 500), x('ton', 1.5)]); assert.equal(B.length, 1); near(B[0].amount, 40000);
});

test('onaylı dönemden sonra eklenen kalem önceki açık dönemde ölçülürse onaylı toplam değişmez, iş sonraki dönemde ödenir', async () => {
  const st = bin(null, {}), a = st.contract.items[0], x = manualItem({ poz: 'X', desc: 'yeni', unit: 'm', qty: 100, price: 7 });
  st.periods[0].cum[a.id] = 10; st.periods.push({ no: 2, date: '2026-02-28', cum: { [a.id]: 20 } }); normalizeProgress(st);
  setLocked(st, st.periods[1], true);
  st.contract.items.push(x); st.periods[0].cum[x.id] = 5; st.periods.push({ no: 3, date: '2026-03-31', cum: { [a.id]: 20, [x.id]: 5 } }); normalizeProgress(st);
  const r = computeAll(st);
  assert.deepEqual(r.q[1].work, { cum: 200, prev: 100, now: 100 }); near(r.icmal[1].cum.work, 200); assert.match(r.icmal[1].warnings.join(), /onaydan sonra değişti/);
  near(r.icmal[2].prev.work, 200); near(r.icmal[2].now.work, 35); near(r.q[2].work.cum, 235); // 5 × 7
  for (const [b, m] of Object.entries(await belgeler(st, 1))) if (b !== 'xlsx') assert.doesNotMatch(m, /yeni/, b); // kitapta yalnız 1. dönemin (açık) sayfasında ölçüldüğü için yazar
  assert.doesNotMatch(flat(sheet(progressSheets(st, r, { upTo: 1 }), /^Sözleşme/)), /yeni/);
  denet(progressSheets(st, r, { upTo: 2 }));
});

test('başka dilde onaylanan dönemin uyarı ve eksik girdileri arayüz diliyle yazılır', async () => {
  const st = bin({ on: true, B: null, terms: [] }, { esc: { pn: 1.1 } });
  dilYukle('en');
  try { setLang('en', { persist: false }); setLocked(st, st.periods[0], true); assert.doesNotMatch(computeAll(st).icmal[0].gaps.join(), /girilmemiş/); } finally { setLang('tr', { persist: false }); }
  const I = computeAll(st).icmal[0]; assert.match(I.gaps.join(), /B katsayısı girilmemiş/); assert.match(I.warnings.join(), /B katsayısı girilmemiş/);
});

const dilYukle = (c) => { const d = new URL(`../src/locales/${c}/`, import.meta.url); for (const f of readdirSync(d)) if (f.endsWith('.json') && !f.startsWith('_')) addCatalog(c, JSON.parse(readFileSync(new URL(f, d), 'utf8'))); };

test('İngilizce ve Arapça belge: yeni satırlar çevrilir, tutarlar aynıdır', async () => {
  const st = bin({ on: true, B: 1, terms: [{ key: 'E', label: 'Idx', weight: 0.8, base: 100 }] }, { esc: { idx: { E: 100 } } });
  st.periods[0].lines.push({ id: 'a', itemId: st.contract.items[0].id, desc: 'x', expr: '2 x 10', value: 20, src: 'manual' }); normalizeProgress(st);
  setLocked(st, st.periods[0], true);
  for (const [c, on, uy] of [['en', /Approval date/, /not counted: a cumulative/], ['ar', /تاريخ الاعتماد/, /لم يُحتسب/]]) {
    dilYukle(c); setLang(c, { persist: false }); setOutLang(c);
    try {
      const B = await belgeler(st, 0);
      for (const [b, m] of Object.entries(B)) { assert.match(m, on, `${c} ${b}`); assert.doesNotMatch(m, /Onay tarihi|KESİN DEĞİL|ağırlıkları toplamı|yok sayıldı/, `${c} ${b}`); }
      assert.match(B.xlsx, uy); near(computeAll(st).icmal[0].now.pay, 960);
    } finally { setLang('tr', { persist: false }); setOutLang('tr'); }
  }
});
