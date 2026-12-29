// GPT tam denetim 15 (14, 16, 17, 18): önizleme / uygula ayrılığı ve spektrum CSV'sinde açık sıfır. Beklenen değerler elle hesaplanmıştır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry, settle, change, openTab } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { parseSpectrumCsv, aggregate } from '../src/harmonics.js';
import '../src/ext/dimension.js';
import { generateViews } from '../src/ext/agtasarim.js';
import { FS } from '../src/ext/faultsim.js';
import { S as ETKI } from '../src/ext/impact.js';
import '../src/ext/blockify.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { explodeEntity } from '../src/modify.js';
import { fixture } from './netgraph-fixtures.js';

// Ib = 20 kW / (√3 · 400 · 0,9) = 32,1 A, In 40 A: 2,5 mm² her panoda yetersiz
const pano = (name) => ({ ...newPanel(), name, method: 'C', Ze: 0.05, Ik3: 6, Icn: 10, supply: 'trafo', feeder: { cable: 'NYY 5x120', L: 20, S: 120, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'Yük', kind: 'diger', phase: '3F', P: 20, cos: 0.9, L: 30, curve: 'C', rcd: false, cable: 'NYY 5x2.5', S: 2.5, In: 40 }] });
async function boyut() {
  const H = setup([pano('A'), pano('B')]), said = [], saved = [];
  H.toast = (m) => said.push(String(m)); H.saveBlob = async (...a) => saved.push(a);
  const f = await openDialog(H, () => registry.actions.dimdialog());
  const bas = async (x) => { f.querySelectorAll('button').find((b) => b.textContent === x).fire('click'); await settle(); };
  return { H, f, bas, said, saved, sel: f.querySelectorAll('select'), S: () => H.project().list.map((p) => p.circuits[0].S), satir: () => f.querySelectorAll('tbody').at(-1).querySelectorAll('tr').length };
}

test('14: kapsam hesaptan sonra değişince eski sonuç uygulanmaz; yenisi önce gösterilir', async () => {
  const W = await boyut();
  await W.bas('Hesapla');
  await change(W.sel[1], 'A'); await change(W.sel[0], 'panel'); // kapsam: yalnız A
  assert.match(W.f.textContent, /Ayarlar değişti: yeniden "Hesapla"ya basın/);
  await W.bas('Uygula');
  assert.deepEqual(W.S(), [2.5, 2.5], 'görülmemiş sonuç uygulandı'); assert.match(W.said.at(-1), /yeni sonuç gösterildi/);
  await W.bas('Uygula');
  assert.ok(W.S()[0] > 2.5); assert.equal(W.S()[1], 2.5, 'kapsam dışındaki pano değişti');
});

test('14: ayar, kilit ve koruma alanı değişince CSV de eski sonucu yazmaz; sonucu etkilemeyen kutu sonucu silmez', async () => {
  const kutu = (W, re) => W.f.querySelectorAll('label').find((l) => re.test(l.textContent) && l.querySelector('input')?.getAttribute('type') !== 'number').querySelector('input');
  for (const degis of [
    async (W) => { const c = kutu(W, /Yalnız büyüt/); c.checked = !c.checked; c.fire('change'); },
    async (W) => { const c = W.f.querySelectorAll('input').find((x) => /Kesit kilidi/.test(x.title || x.getAttribute('title') || '')); c.checked = true; c.fire('change'); },
    async (W) => { const s = W.f.querySelectorAll('select').find((x) => x.options.some((o) => o.value === 'IT')); await change(s, 'IT'); },
  ]) {
    const W = await boyut(); await W.bas('Hesapla'); await degis(W); await settle();
    await W.bas('CSV'); assert.equal(W.saved.length, 0, String(degis));
    await W.bas('CSV'); assert.equal(W.saved.length, 1);
  }
  const W = await boyut(); await W.bas('Hesapla');
  const c = kutu(W, /Elektrik raporuna ekle/); c.checked = !c.checked; c.fire('change');
  await W.bas('CSV'); assert.equal(W.saved.length, 1);
});

test('16: bütün işletme modları kapatılınca pafta üretilmez; mod verilmezse hepsi üretilir', () => {
  setup([pano('A')]);
  assert.equal(generateViews({ views: ['device'], modes: [] }).ok, false);
  const r = generateViews({ views: ['device'], modes: null }); assert.ok(r.ok, JSON.stringify(r.errors)); assert.ok(r.pages.length >= 1);
});

test('17: açık sıfır yazılmış sütun doğrusal yüktür; boş sütun yük değildir ve söylenir', () => {
  let p = parseSpectrumCsv('h;Drive;Linear\n5;1;0');
  assert.deepEqual(p.loads.map((l) => [l.name, l.pct]), [['Drive', { 5: 1 }], ['Linear', { 5: 0 }]]); assert.deepEqual(p.warnings, []);
  p = parseSpectrumCsv('h;Drive;Bos;Linear\n5;1;;0\n7;0,5;;0\nI1;100;;100');
  assert.deepEqual(p.loads.map((l) => l.name), ['Drive', 'Linear']); assert.deepEqual(p.loads[1].pct, { 5: 0, 7: 0 }); assert.equal(p.loads[1].I1, 100);
  assert.equal(p.warnings.length, 1); assert.match(p.warnings[0], /Bos/);
  p = parseSpectrumCsv('h;A\n5;3\nI1;yüz'); assert.equal(p.loads[0].I1, ''); assert.equal(p.warnings.length, 1);
  assert.throws(() => parseSpectrumCsv('h;A\n5;'), /bulunamadı/);
});

// Drive 100 A, 5. harmonik %1 = 1 A; Linear 100 A harmoniksiz: toplam 200 A, I5 = 1 A → %0,5 (doğrusal yük düşerse 100 A ve %1)
test('17: doğrusal yükün akımı toplam akımda sayılır', () => {
  const p = parseSpectrumCsv(['h;Drive;Linear', '5;1;0'].join(String.fromCharCode(10)));
  const r = aggregate(p.loads.map((l) => ({ name: l.name, n: 1, mode: 'I', I1: 100, cos: 1, spec: 'table', pct: l.pct })), 400);
  assert.deepEqual(r.errors, []); assert.ok(Math.abs(r.I1 - 200) < 1e-9, String(r.I1)); assert.ok(Math.abs(r.Ih[5] / r.I1 - 0.005) < 1e-12);
});

function ariza() {
  const fx = fixture(), H = setup([], fx.doc); delete fx.project.ext;
  H.project = () => fx.project; H.editor.finishTool = () => {}; H.editor.setPrompt = () => {};
  ETKI.G = null; ETKI.open.clear(); ETKI.target = null; ETKI.rep = null; ETKI.sim = null; ETKI.stale = true;
  Object.assign(FS, { last: null, node: null, scan: null, scanSig: null, I: null, modeId: null, caseIdx: 0, overlayKeys: null, saved: null });
  return H;
}
const bekle = async () => { for (let i = 0; i < 4; i++) { await new Promise((r) => setTimeout(r, 2)); await settle(); } };
test('18: durum ya da ayar değişince açan cihaz yoksa önceki durumun kaplaması kalmaz', async () => {
  const H = ariza();
  registry.tools.faultsimpick(H.editor).onValue('TP-1/1'); await bekle();
  assert.ok(ETKI.open.size > 0, 'ilk kaplama kurulmadı');
  // elle 1 A: hiçbir koruma açmaz
  const akim = H.open.querySelectorAll('label').find((l) => /Elle akım/.test(l.textContent)).querySelector('input');
  await change(akim, '1'); await bekle();
  assert.ok(FS.last.R.cases.every((c) => !c.first)); assert.equal(ETKI.open.size, 0, 'yeniden hesapta eski kaplama kaldı');
  await change(H.open.querySelectorAll('label').find((l) => /Elle akım/.test(l.textContent)).querySelector('input'), ''); await bekle();
// TP-1/1 tek fazlıdır: Ik3 durumunun akımı yoktur, Ik1min şalteri açtırır
  const sekme = (re) => H.open.querySelectorAll('button').find((b) => re.test(b.textContent));
  sekme(/^Ik1 min/).fire('click'); await bekle();
  assert.ok(ETKI.open.size > 0, 'açan durumun kaplaması kurulmalı');
  sekme(/^Ik3 maks/).fire('click'); await bekle();
  assert.equal(ETKI.open.size, 0, 'durum sekmesinde eski kaplama kaldı');
});

test('Bloklaştır: arama ayarı değişince eski eşleşmeler uygulanmaz, yeniden aranır', async () => {
  const doc = new CadDocument(), H = setup([], doc), said = []; H.app.message = (m) => said.push(String(m)); H.renderer.request = () => {};
  const T = new CadDocument(); ensureSymbolBlock(T, 'VC_PRIZ_TOPRAKLI');
  doc.addEntities('x', explodeEntity(T, { type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: -1, zScale: 1, rotation: 0.3 }));
  const n0 = doc.items.size;
  registry.actions.blockifyall(H.editor); const el = await openTab('blockify');
  assert.match(el.textContent, /[1-9]\d* eşleşme/);
  const ayna = el.querySelectorAll('label').find((l) => /Aynalı kopyalar/.test(l.textContent)).querySelector('input');
  ayna.checked = false; ayna.fire('change'); await settle();
  assert.match(el.textContent, /Ayarlar aramadan sonra değişti/);
  registry.actions.blockifyapply(H.editor);
  assert.equal(doc.items.size, n0, 'eski ayarla bulunan eşleşme uygulandı'); assert.match(said.at(-1), /Yeniden ara/);
  const ayna2 = el.querySelectorAll('label').find((l) => /Aynalı kopyalar/.test(l.textContent)).querySelector('input');
  ayna2.checked = true; ayna2.fire('change'); await settle(); // aramadaki ayara dönülünce sonuç yine geçerlidir
  registry.actions.blockifyapply(H.editor); assert.ok(doc.items.size < n0);
});
