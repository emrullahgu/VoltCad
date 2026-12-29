// Onaya göndermeden ön kontrol (src/precheck.js, src/precheckreport.js): profiller, antet alanları, pafta numarası, revizyon,
// devre etiketleri / numaraları, pano adları, hesap bulguları (yok sayma dahil), katmanlar, birim, pafta / ölçek, proje
// bilgileri, ek madde kaydı, profil özelleştirme, durum, CSV ve PDF.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { examplePanel, computePanel } from '../src/panel.js';
import { frameEntities, TB_LAYER } from '../src/titleblock.js';
import {
  runPrecheck, precheckContext, statedScales, customizeProfile, registerPrecheckCheck, isTitleBlock, statusText, precheckCsv, PROFILES, PROFILE_IDS, CHECKS, CATEGORIES,
} from '../src/precheck.js';
import { buildPrecheckPdf } from '../src/precheckreport.js';
import { newIgnoreStore, ignoreFinding, evaluate } from '../src/rules.js';
import { registry } from '../src/ext-api.js';

const clone = (o) => JSON.parse(JSON.stringify(o));
const FULL = { PROJE: 'Konut', YER: 'Ada 1 Parsel 2', PAFTA_NO: '01', PAFTA_ADI: 'Zemin kat', OLCEK: '1/100', MUELLIF: 'Müh. A', YAPI_SAHIBI: 'B', TARIH: '2026-12-22', CIZEN: 'C', KONTROL: 'D', REV: '0' };
const META = { project: 'Konut', location: 'Ada 1', owner: 'B', author: 'Müh. A' };

// Gerçek pencerenin yeri, eni ve baktığı yer de vardır. Önceki kurguda yalnız viewHeight / height yazılıydı: çizdirme böyle bir pencereyi
// geçersiz sayıp hiç çizmez, yani "temiz" proje aslında boş pafta gönderiyordu (gpt-rc8_para.md bulgu 3).
const VP = (viewHeight = 10000, height = 100) => ({ viewportCenter: { x: 200, y: 150, z: 0 }, width: 200, height, viewHeight, displayCenter: { x: 0, y: 0 } });
/** Temiz proje: mm birimli, antetli pafta (1:100 pencere), dolu proje bilgileri, uygun pano */
function cleanDoc(fields = FULL) {
  const d = new CadDocument();
  d.units = 4;
  d.addLayer('E-LINYE', '#ff5050'); d.addLayer('E-PANO', '#ffffff');
  d.addEntities('t', [{ type: 'LINE', layer: 'E-LINYE', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1000, y: 0, z: 0 } }]);
  const fr = frameEntities(d, 420, 297, fields);
  d.layouts.push({ name: 'Pafta1', entities: fr, viewports: [VP()] });
  return d;
}
// temiz projede Ze ve Ik3 de girili olmalı: eksikse otomatik kesme ve kesme kapasitesi denetlenemez
// kısa devre dayanımı için cihazların I²t değeri de (A²s); yoksa EDAŞ profilinde uyarı kalır. I²t tek bir şalterindir: In de seçilmiş olmalı (otomatik In'de kanıt sayılmaz)
const temizPano = (i2t = 20000) => { const p = { ...examplePanel(), Ze: 0.2, Ik3: 5 }; const r = computePanel(p).rows; p.circuits = p.circuits.map((c, i) => ({ ...c, In: r[i].InUsed, ...(i2t ? { i2t } : {}) })); return p; };
const run = (o) => runPrecheck({ project: { list: [temizPano()], meta: META }, profile: 'edas', ...o });
const codes = (res, sev = null) => res.items.filter((f) => !sev || f.severity === sev).map((f) => f.code);
const check = (res, code) => res.checks.find((c) => c.code === code);

test('temiz proje: gönderime hazır, maddeler uygun', () => {
  const res = run({ doc: cleanDoc() });
  assert.deepEqual(codes(res, 'error'), [], JSON.stringify(res.items.map((f) => f.message)));
  assert.deepEqual(codes(res, 'warning'), [], JSON.stringify(res.items.map((f) => f.message)));
  assert.equal(res.status, 'ready');
  assert.match(statusText(res), /hazır/);
  assert.equal(check(res, 'PRE.TB.FIELD').status, 'pass');
  assert.equal(check(res, 'PRE.SCALE').status, 'pass');
  assert.equal(check(res, 'PRE.TB.REV').status, 'skip'); // revizyon kaydı yok
  assert.equal(res.profile.id, 'edas');
  for (const c of res.checks) assert.ok(CATEGORIES.some((k) => k.id === c.cat), c.code);
  // I²t verisi yoksa ön kontrol "hazır" demez, tek uyarıyla söyler
  const eksik = run({ doc: cleanDoc(), project: { list: [temizPano(0)], meta: META } });
  assert.deepEqual(eksik.items.filter((i) => i.severity === 'warning').map((i) => i.data?.rule), ['PNL.WSTUNK']); assert.equal(eksik.status, 'warnings');
});

test('antet: zorunlu alan boşsa hata, önerilen boşsa uyarı; profil farkı', () => {
  const d = cleanDoc({ ...FULL, YER: '', MUELLIF: '', CIZEN: '' });
  const res = run({ doc: d });
  const req = res.items.find((f) => f.code === 'PRE.TB.FIELD' && f.severity === 'error');
  assert.ok(req);
  assert.deepEqual(req.data.tags, ['YER', 'MUELLIF']);
  assert.equal(req.refs.ents[0].sheet, 'Pafta1');
  assert.ok(res.items.some((f) => f.code === 'PRE.TB.FIELD' && f.severity === 'warning' && f.data.tags.includes('CIZEN')));
  assert.equal(res.status, 'blocked');
  // genel profilde YER ve MÜELLİF zorunlu değil
  const g = run({ doc: d, profile: 'genel' });
  assert.ok(!g.items.some((f) => f.code === 'PRE.TB.FIELD' && f.severity === 'error'));
  assert.ok(g.items.some((f) => f.code === 'PRE.TB.FIELD' && f.severity === 'warning' && f.data.tags.includes('MUELLIF')));
});

test('antet yok: EDAŞ profilinde hata, genelde uyarı; pafta yok', () => {
  const d = new CadDocument(); d.units = 4;
  const e = run({ doc: d });
  assert.ok(e.items.some((f) => f.code === 'PRE.TB.NONE' && f.severity === 'error'));
  assert.ok(e.items.some((f) => f.code === 'PRE.SHEETS' && f.severity === 'error'));
  assert.equal(check(e, 'PRE.TB.FIELD').status, 'skip');
  const g = run({ doc: d, profile: 'genel' });
  assert.ok(g.items.some((f) => f.code === 'PRE.TB.NONE' && f.severity === 'warning'));
  assert.ok(g.items.some((f) => f.code === 'PRE.SHEETS' && f.severity === 'warning'));
});

test('antet: her pafta ayrı denetlenir; model alanındaki antet paftayı karşılamaz', () => {
  const d = cleanDoc();
  d.layouts.push({ name: 'P2', entities: [{ type: 'LINE', layer: TB_LAYER, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }], viewports: [VP()] });
  const of = (res) => res.items.filter((f) => f.code === 'PRE.TB.NONE');
  let L = of(run({ doc: d }));
  assert.equal(L.length, 1);
  assert.equal(L[0].severity, 'error');
  assert.match(L[0].message, /"P2"/);
  assert.equal(of(run({ doc: d, profile: 'genel' }))[0].severity, 'warning');
  // antet yalnız modelde: iki pafta da eksik
  d.addEntities('m', d.layouts[0].entities.filter((e) => e.type === 'INSERT').map((e) => clone(e)));
  d.layouts[0].entities = d.layouts[0].entities.filter((e) => e.type !== 'INSERT');
  L = of(run({ doc: d }));
  assert.equal(L.length, 2);
  // pafta yoksa modeldeki antet yeterli
  d.layouts = [];
  assert.equal(of(run({ doc: d })).length, 0);
});

test('antet ölçeği: çok pencereli paftada yazan her ölçek bir pencerede olmalı', () => {
  assert.deepEqual(statedScales('1/100, 1/20'), [100, 20]);
  assert.deepEqual(statedScales('1/50,1/100'), [50, 100]);
  assert.deepEqual(statedScales('1:33,3'), [33.3]);
  assert.deepEqual(statedScales('1/1.000'), [1000]);
  assert.deepEqual(statedScales('2:1'), [0.5]);
  assert.deepEqual(statedScales('50'), [50]);
  assert.deepEqual(statedScales('Belirtildiği gibi'), []);
  const tb = (olcek) => {
    const d = cleanDoc({ ...FULL, OLCEK: olcek });
    d.layouts[0].viewports = [VP(), VP(2000, 100)]; // 1:100 ve 1:20
    return run({ doc: d }).items.filter((f) => f.code === 'PRE.SCALE').length;
  };
  assert.equal(tb('1/50'), 1);
  assert.equal(tb('1/100, 1/50'), 1);
  assert.equal(tb('1/100'), 1); // 1:20 pencere antette yazmıyor (tam18 bulgu 17)
  assert.equal(tb('1/100, detaylar belirtilen ölçekte'), 0);
  assert.equal(tb('1/100, 1/20'), 0);
  assert.equal(tb('Belirtildiği gibi'), 0);
});

test('DWG kökenli antet (öznitelik etiketleriyle) tanınır', () => {
  const e = { type: 'INSERT', name: 'MY_TITLE', attribs: [{ tag: 'PROJE', text: 'x' }, { tag: 'OLCEK', text: '1/50' }, { tag: 'PAFTA_NO', text: '1' }] };
  assert.equal(isTitleBlock(e), true);
  assert.equal(isTitleBlock({ type: 'INSERT', name: 'X', attribs: [{ tag: 'PROJE', text: 'x' }] }), false);
  assert.equal(isTitleBlock({ type: 'INSERT', name: 'X', attribs: [] }, ['X']), true);
});

test('pafta numarası yinelenirse uyarı', () => {
  const d = cleanDoc();
  d.layouts.push({ name: 'Pafta2', entities: frameEntities(d, 420, 297, FULL), viewports: [VP()] });
  const res = run({ doc: d });
  const f = res.items.find((x) => x.code === 'PRE.TB.SHEETNO');
  assert.ok(f);
  assert.equal(f.refs.ents.length, 2);
});

test('antet revizyonu son revizyondan farklıysa uyarı', () => {
  const d = cleanDoc();
  d.vcRevisions = { v: 1, scheme: 'num', list: [{ id: 'r1', rev: '0', t: 1 }, { id: 'r2', rev: '1', t: 2 }] };
  const res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.TB.REV' && /son revizyon "1"/.test(f.message)));
});

test('devreler: boş açıklama uyarı, boş / yinelenen numara hata, yinelenen pano adı hata', () => {
  const p = examplePanel();
  p.circuits[0].desc = '';
  p.circuits[2].no = '2';
  p.circuits.push({ ...clone(p.circuits[3]), no: '' });
  const q = examplePanel(); // aynı ad TP-1
  const res = runPrecheck({ doc: cleanDoc(), project: { list: [p, q], meta: META }, profile: 'edas' });
  assert.ok(res.items.some((f) => f.code === 'PRE.CIR.LABEL' && f.refs.circuit === '1'));
  assert.ok(res.items.some((f) => f.code === 'PRE.CIR.NO' && /2 kez/.test(f.message)));
  assert.ok(res.items.some((f) => f.code === 'PRE.CIR.NO' && /numarasız/.test(f.message)));
  assert.ok(res.items.some((f) => f.code === 'PRE.CIR.PANEL' && /2 kez/.test(f.message)));
});

test('hesaplar: uygunsuz devre hata olarak listelenir, yok sayılan bulgu atlanır', () => {
  const p = examplePanel();
  p.circuits[1].P = 9; // 2,5 mm² kablo için aşırı yük
  const res = runPrecheck({ project: { list: [p], meta: META }, profile: 'edas' });
  const calc = res.items.filter((f) => f.code === 'PRE.CALC' && f.severity === 'error');
  assert.ok(calc.length > 0);
  assert.ok(calc.some((f) => f.refs.panel === 'TP-1' && f.refs.circuit === '2'));
  assert.ok(calc.every((f) => /^PNL\./.test(f.data.rule)));
  assert.equal(check(res, 'PRE.CALC').status, 'fail');
  // MESAJLAR'da yok sayılan kural bulgusu ön kontrolü engellemez
  const store = newIgnoreStore();
  const ctx = precheckContext({ project: { list: [p] } });
  const ev = runPrecheck({ ctx });
  assert.ok(ev.items.length);
  const raw = evaluate({ project: { list: [p] } }, { packs: ['panel'] }).findings.filter((f) => f.severity === 'error' || f.severity === 'dimfail');
  for (const f of raw) ignoreFinding(store, f, 'test');
  const res2 = runPrecheck({ project: { list: [p], meta: META }, profile: 'edas', ignored: store });
  assert.equal(res2.items.filter((f) => f.code === 'PRE.CALC' && f.severity === 'error').length, 0);
});

test('katmanlar: zorunlu katman yok / boş, sembol E- dışında, 0 katmanı bilgisi', () => {
  const d = cleanDoc();
  d.layers.delete('E-PANO');
  d.addEntities('s', [
    { type: 'INSERT', layer: 'PRIZLER', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [] },
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } },
  ]);
  const res = run({ doc: d });
  const miss = res.items.filter((f) => f.code === 'PRE.LAY.MISSING').map((f) => f.message);
  assert.ok(miss.some((m) => /E-PANO" yok/.test(m)), JSON.stringify(miss));
  const sym = res.items.find((f) => f.code === 'PRE.LAY.SYMBOL');
  assert.match(sym.message, /PRIZLER/);
  assert.ok(res.items.some((f) => f.code === 'PRE.LAY.ZERO' && f.severity === 'info'));
  // pafta çerçevesi katmanı kullanılıyor: eksik sayılmaz
  assert.ok(!miss.some((m) => m.includes(TB_LAYER)));
});

test('birim ve ölçek: birimsiz hata, inç uyarı, standart dışı ölçek ve antet uyumsuzluğu', () => {
  const d = cleanDoc({ ...FULL, OLCEK: '1/50' });
  d.units = 0;
  let res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.UNIT' && f.severity === 'error'));
  d.units = 1;
  res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.UNIT' && f.severity === 'warning'));
  d.units = 4;
  d.layouts[0].viewports = [VP(13300, 100)]; // 1:133
  res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.SCALE' && /1:133 standart değil/.test(f.message)));
  d.layouts[0].viewports = [VP()]; // 1:100, antette 1/50
  res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.SCALE' && /antette ölçek 1\/50/.test(f.message)));
  d.layouts[0].viewports = [];
  res = run({ doc: d });
  assert.ok(res.items.some((f) => f.code === 'PRE.SHEETS' && /görünüm penceresi yok/.test(f.message)));
});

test('proje bilgileri ve pano cetveli yokluğu', () => {
  const d = cleanDoc();
  d.addEntities('s', [{ type: 'INSERT', layer: 'E-PRIZ', name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [] }]);
  const res = runPrecheck({ doc: d, project: { list: [], meta: {} }, profile: 'edas' });
  assert.ok(res.items.some((f) => f.code === 'PRE.PRJ.META' && f.severity === 'warning'));
  const np = res.items.find((f) => f.code === 'PRE.PRJ.NOPANEL');
  assert.equal(np.severity, 'error'); // EDAŞ profili yükseltir
  assert.equal(check(res, 'PRE.CALC').status, 'skip');
});

test('profil özelleştirme ve madde kapatma', () => {
  const p = customizeProfile('edas', { titleRequired: ['PROJE'], layers: ['X'], calcWarnings: false, sev: { 'PRE.LAY.ZERO': 'off', 'BAD': 'error', 'PRE.UNIT': 'nonsense' }, units: [4, 'x'] });
  assert.deepEqual(p.titleRequired, ['PROJE']);
  assert.deepEqual(p.layers, ['X']);
  assert.equal(p.calcWarnings, false);
  assert.equal(p.sev['PRE.LAY.ZERO'], 'off');
  assert.equal(p.sev.BAD, undefined);
  assert.equal(p.sev['PRE.UNIT'], undefined);
  assert.deepEqual(p.units, [4]);
  assert.equal(PROFILES.edas.titleRequired.length, 8, 'yerleşik profil değişmez');
  const d = cleanDoc({ ...FULL, YER: '' });
  const res = runPrecheck({ doc: d, project: { list: [examplePanel()], meta: META }, profile: p });
  assert.ok(!res.items.some((f) => f.code === 'PRE.TB.FIELD' && f.severity === 'error'));
  assert.equal(check(res, 'PRE.LAY.ZERO').status, 'off');
  assert.ok(res.items.some((f) => f.code === 'PRE.LAY.MISSING' && /"X" yok/.test(f.message)));
  assert.deepEqual(PROFILE_IDS, ['genel', 'edas', 'belediye']);
});

test('ek madde kaydı ve hatalı madde yakalanır', () => {
  assert.throws(() => registerPrecheckCheck({ code: 'bad', run: () => [] }));
  const off1 = registerPrecheckCheck({ code: 'PRE.X.DEMO', cat: 'project', severity: 'warning', title: 'Demo', run: () => [{ message: 'demo bulgu' }] });
  const off2 = registerPrecheckCheck({ code: 'PRE.X.THROW', cat: 'project', severity: 'warning', title: 'Patlayan', run: () => { throw new Error('boom'); } });
  try {
    const res = run({ doc: cleanDoc() });
    assert.ok(res.items.some((f) => f.code === 'PRE.X.DEMO' && f.pack === 'precheck'));
    assert.equal(check(res, 'PRE.X.THROW').status, 'error', 'hata, "denetlenecek bir şey yok" gibi görünmez');
    assert.ok(res.errors.some((e) => e.code === 'PRE.X.THROW'));
  } finally { off1(); off2(); }
  assert.ok(!run({ doc: cleanDoc() }).checks.some((c) => c.code === 'PRE.X.DEMO'));
  assert.ok(CHECKS.length >= 18);
});

test('bulgu kimlikleri kararlı (aynı girdi → aynı kimlik)', () => {
  const p = examplePanel(); p.circuits[0].desc = '';
  const a = runPrecheck({ doc: cleanDoc({ ...FULL, YER: '' }), project: { list: [p], meta: META }, profile: 'edas' });
  const b = runPrecheck({ doc: cleanDoc({ ...FULL, YER: '' }), project: { list: [clone(p)], meta: META }, profile: 'edas' });
  const ids = (r) => r.items.filter((f) => f.code !== 'PRE.TB.FIELD').map((f) => f.id).sort();
  assert.deepEqual(ids(a), ids(b));
});

test('CSV ve PDF', async () => {
  const p = examplePanel(); p.circuits[1].P = 9; p.circuits[0].desc = '';
  const res = runPrecheck({ doc: cleanDoc({ ...FULL, YER: '' }), project: { list: [p], meta: META }, profile: 'edas' });
  const csv = precheckCsv(res);
  assert.ok(csv.startsWith('\ufeff'));
  assert.match(csv, /PRE\.CALC/);
  assert.match(csv, /Antet ve pafta bilgileri/);
  const pdf = await buildPrecheckPdf(res, { project: 'Konut', file: 'konut.vcad' });
  assert.equal(new TextDecoder().decode(pdf.slice(0, 5)), '%PDF-');
  assert.ok(pdf.length > 3000);
  const empty = await buildPrecheckPdf(runPrecheck({}), {});
  assert.equal(new TextDecoder().decode(empty.slice(0, 5)), '%PDF-');
});

test('ONKONTROL komutları kayıtlı', async () => {
  await import('../src/ext/precheck.js');
  for (const c of ['PRECHECK', 'ONKONTROL', 'ÖNKONTROL']) assert.equal(registry.commands[c], 'precheck');
  assert.equal(registry.commands.ONKONTROLPDF, 'precheckpdf');
  assert.equal(registry.commands.ONKONTROLAYAR, 'precheckset');
  assert.ok(registry.tabs.some((t) => t.key === 'precheck'));
});
