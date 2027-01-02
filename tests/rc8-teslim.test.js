// rc.8 ikinci göz (gpt-rc8_para.md) 1, 2, 3, 7, 8, 9, 11, 17: başkasına giden belgeler.
// Ön kontrol eksik / yok sayılan / görünmeyen şeyi "uygun" saymaz · şartname seçilen cihazın altına inmez, tahmini işaretler ·
// teslim paketindeki .vcad ticari veriyi sessizce taşımaz · Excel'de pano dağılımı fiyat değişince de doğru dağıtır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument } from '../src/document.js';
import { examplePanel, newPanel, computePanel } from '../src/panel.js';
import { frameEntities, TB_LAYER } from '../src/titleblock.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { runPrecheck, statusText, precheckCsv, customizeProfile, CHECKS } from '../src/precheck.js';
import { buildPrecheckPdf } from '../src/precheckreport.js';
import { newIgnoreStore, ignoreFinding, evaluate } from '../src/rules.js';
import { costQuantities, computeCost, defaultState } from '../src/boqcost.js';
import { costSheets } from '../src/costreport.js';
import { checkFormulas } from '../src/progress/xlsxf.js';
import { catalogLinks, buildSpec, parseSpecForm, specText, specReportRows, specTableRows, specPdf } from '../src/spec/sartname.js';
import { CatalogStore } from '../src/catalog.js';
import { decodeVcad, encodeVcad } from '../src/vcadfile.js';
import { setHost } from '../src/ext-api.js';
import { readPdf, allText } from './_pdfread.js';

const extractText = async (bytes) => allText(await readPdf(bytes));
const clone = (o) => JSON.parse(JSON.stringify(o));
const FULL = { PROJE: 'Konut', YER: 'Ada 1 Parsel 2', PAFTA_NO: '01', PAFTA_ADI: 'Zemin kat', OLCEK: '1/100', MUELLIF: 'Müh. A', YAPI_SAHIBI: 'B', TARIH: '2026-12-22', CIZEN: 'C', KONTROL: 'D', REV: '1' };
const META = { project: 'Konut', location: 'Ada 1', owner: 'B', author: 'Müh. A' };
const VP = () => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x: 200, y: 150, z: 0 }, width: 200, height: 100, viewHeight: 10000, displayCenter: { x: 0, y: 0 } }); // 1:100
const line = (layer, x = 1000) => ({ type: 'LINE', layer, startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 } });
const socket = (layer = 'E-PRIZ', x = 500) => ({ type: 'INSERT', layer, name: 'VC_PRIZ_TOPRAKLI', insertionPoint: { x, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [] });
function goodDoc({ fields = FULL, symbols = false } = {}) {
  const d = new CadDocument();
  d.units = 4;
  for (const n of ['E-LINYE', 'E-PANO', 'E-PRIZ', 'MIMARI']) d.addLayer(n, '#ffffff');
  d.addEntities('t', [line('E-LINYE'), line('E-PANO', 900), line('MIMARI', 800)]);
  if (symbols) { ensureSymbolBlock(d, 'VC_PRIZ_TOPRAKLI'); d.addEntities('s', [socket()]); }
  d.layouts.push({ name: 'Pafta1', entities: frameEntities(d, 420, 297, fields), viewports: [VP()] });
  d.vcRevisions = { v: 1, scheme: 'num', list: [{ id: 'r1', rev: '1', t: 1 }] };
  return d;
}
const goodPanel = () => { const p = { ...examplePanel(), Ze: 0.2, Ik3: 5 }; const r = computePanel(p).rows; p.circuits = p.circuits.map((c, i) => ({ ...c, In: r[i].InUsed, i2t: 20000 })); return p; };
const run = (doc, o = {}) => runPrecheck({ doc, project: { list: [goodPanel()], meta: META }, profile: 'edas', ...o });
const row = (res, code) => res.checks.find((c) => c.code === code);
const title = (L) => L.entities.find((e) => e.type === 'INSERT');

// ---------------------------------------------------------------- 1–3: ön kontrol
test('ön kontrol: denetlediği şey eksik, kapalı, donuk, çizdirilmeyen ya da boşken hiçbir madde "uygun" çıkmaz', () => {
  const d0 = goodDoc(), ok = run(d0);
  assert.ok(!('_doc' in d0.layouts[0]), 'denetim paftayı yüklü bırakmaz');
  assert.equal(ok.status, 'ready', JSON.stringify(ok.items.map((f) => f.message)));
  const layer = (n, p) => (d) => { Object.assign(d.layers.get(n), p); };
  const HIDE = [['kapalı', { off: true }], ['donuk', { frozen: true }], ['çizdirilmiyor', { plot: false }]];
  const none = { project: { list: [newPanel()], meta: META } };
  const noSheet = (d) => { d.layouts = []; };
  const vp = (p) => (d) => { Object.assign(d.layouts[0].viewports[0], p); };
  const F = (f) => ({ doc: goodDoc({ fields: { ...FULL, ...f } }) });
  const noModel = (d) => { d.items.clear(); d.order = []; };
  // kod → [açıklama, çizime uygulanan değişiklik, runPrecheck seçenekleri]
  const T = {
    'PRE.TB.NONE': [['antet yok', (d) => { d.layouts[0].entities = d.layouts[0].entities.filter((e) => e.type !== 'INSERT'); }], ['pafta ve antet yok', noSheet], ...HIDE.map(([n, p]) => [`antet ${n}`, layer(TB_LAYER, p)])],
    'PRE.TB.FIELD': [['alan boş', null, F({ YER: '' })], ...HIDE.map(([n, p]) => [`antet ${n}`, layer(TB_LAYER, p)]),
      ['alan gizli öznitelikte', (d) => { title(d.layouts[0]).attribs.find((a) => a.tag === 'YER').flags = 1; }],
      ['alan görünmeyen katmanda', (d) => { d.addLayer('GIZLI', '#ffffff'); d.layers.get('GIZLI').plot = false; title(d.layouts[0]).attribs.find((a) => a.tag === 'YER').layer = 'GIZLI'; }],
      ['istenen alan kalmamış', null, { profile: customizeProfile('edas', { titleRequired: [], titleRecommended: [] }) }]],
    'PRE.TB.SHEETNO': [['numara boş', null, F({ PAFTA_NO: '' })], ['ikinci paftada numara boş', (d) => { d.layouts.push({ name: 'Pafta2', entities: frameEntities(d, 420, 297, { ...FULL, PAFTA_NO: '' }), viewports: [VP()] }); }], ['antet donuk', layer(TB_LAYER, { frozen: true })]],
    'PRE.TB.REV': [['REV boş', null, F({ REV: '' })], ['REV alanı yok', (d) => { const e = title(d.layouts[0]); e.attribs = e.attribs.filter((a) => a.tag !== 'REV'); }], ['antet kapalı', layer(TB_LAYER, { off: true })], ['revizyon kaydı yok', (d) => { d.vcRevisions = null; }]],
    'PRE.CIR.LABEL': [['pano boş', null, none], ['pano yok', null, { project: { list: [], meta: META } }]],
    'PRE.CIR.NO': [['pano boş', null, none], ['pano yok', null, { project: { list: [], meta: META } }]],
    'PRE.CIR.PANEL': [['pano boş', null, none], ['pano yok', null, { project: { list: [], meta: META } }]],
    'PRE.CIR.AUDIT': [['elektrik sembolü yok', null], ...HIDE.map(([n, p]) => [`semboller ${n}`, layer('E-PRIZ', p), { doc: goodDoc({ symbols: true }) }])],
    'PRE.CALC': [['pano boş', null, none], ['pano yok', null, { project: { list: [], meta: META } }]],
    'PRE.CALC.MANUAL': [['pano boş', null, none]],
    'PRE.LAY.MISSING': [['katman yok', (d) => { d.layouts[0].entities = d.layouts[0].entities.filter((e) => e.layer !== TB_LAYER); }], ...HIDE.map(([n, p]) => [`zorunlu katman ${n}`, layer(TB_LAYER, p)]), ['istenen katman kalmamış', null, { profile: customizeProfile('edas', { layers: [], layersIfElec: [] }) }]],
    'PRE.LAY.HIDDEN': [...HIDE.map(([n, p]) => [`model katmanı ${n}`, layer('MIMARI', p)]), ...HIDE.map(([n, p]) => [`pafta katmanı ${n}`, layer(TB_LAYER, p)]),
      ['her pencerede donuk', vp({ frozenLayers: ['MIMARI'] })], ['DEFPOINTS', (d) => { d.addLayer('DEFPOINTS', '#ffffff'); d.addEntities('d', [line('DEFPOINTS')]); }], ['çizim boş', (d) => { noModel(d); d.layouts = []; }]],
    'PRE.LAY.SYMBOL': [['sembol yok', null]],
    'PRE.LAY.ZERO': [['model boş', noModel]],
    'PRE.UNIT': [['birimsiz', (d) => { d.units = 0; }]],
    'PRE.SHEETS': [['pafta yok', noSheet], ['pencere yok', (d) => { d.layouts[0].viewports = []; }], ['pencere kapalı', vp({ off: true })], ['pencere bayrakla kapalı', vp({ statusBitFlags: 0x20000 })], ['pencere geçersiz', vp({ width: 0 })],
      ['pencere boş yere bakıyor', vp({ displayCenter: { x: 9e6, y: 9e6 } })], ['model boş', noModel], ['içerik pencerede donuk', vp({ frozenLayers: ['E-LINYE', 'E-PANO', 'MIMARI'] })], ['pencere kâğıdın dışında', (d) => { Object.assign(d.layouts[0], { min: { x: 0, y: 0 }, max: { x: 420, y: 297 } }); vp({ viewportCenter: { x: 5000, y: 5000, z: 0 } })(d); }]],
    'PRE.SCALE': [['pencere yok', (d) => { d.layouts[0].viewports = []; }], ['pencere kapalı', vp({ off: true })], ['pencere geçersiz', vp({ width: 0 })], ['ölçek yazmıyor', null, F({ OLCEK: '' })], ['antet donuk', layer(TB_LAYER, { frozen: true })]],
    'PRE.PRJ.META': [['bilgi boş', null, { project: { list: [goodPanel()], meta: {} } }]],
    'PRE.PRJ.NOPANEL': [['pano boş', null, none], ['pano yok', null, { project: { list: [], meta: META } }], ['ikinci pano boş', null, { project: { list: [goodPanel(), { ...newPanel(), name: 'TP-2' }], meta: META } }]],
  };
  assert.deepEqual(Object.keys(T).sort(), CHECKS.map((c) => c.code).sort(), 'her madde tabloda');
  const bad = [];
  for (const [code, cases] of Object.entries(T)) for (const [name, edit, o] of cases) {
    const d = o?.doc || goodDoc();
    edit?.(d);
    const st = row(run(d, { ...o, doc: d }), code).status;
    if (st === 'pass') bad.push(`${code}: ${name}`);
  }
  assert.deepEqual(bad, []);
});

test('ön kontrol: penceresi kapalı ve çerçevesi çizdirilmeyen pafta "hazır" sayılmaz; bulgular nedenini yazar', () => {
  const d = goodDoc();
  d.layouts[0].viewports[0].off = true; d.layers.get(TB_LAYER).plot = false;
  const res = run(d);
  assert.equal(res.status, 'blocked');
  assert.ok(res.items.some((f) => f.code === 'PRE.TB.NONE' && f.severity === 'error' && /çizdirilmiyor/.test(f.message)), JSON.stringify(res.items.map((f) => f.message)));
  assert.ok(res.items.some((f) => f.code === 'PRE.SHEETS' && f.severity === 'error' && /kapalı/.test(f.message)));
});

test('ön kontrol: dokunulmamış varsayılan pano EDAŞ profilinde pano cetveli yerine geçmez', () => {
  const res = run(goodDoc(), { project: { list: [newPanel()], meta: META } });
  assert.equal(res.status, 'blocked');
  assert.equal(row(res, 'PRE.PRJ.NOPANEL').status, 'fail');
  assert.equal(row(res, 'PRE.CALC').status, 'skip');
  assert.equal(row(run(goodDoc(), { profile: 'belediye', project: { list: [newPanel()], meta: META } }), 'PRE.PRJ.NOPANEL').status, 'warn');
});

/** Iz elle 10 A, sigorta B16: In > Iz (16 > 10) — bilinen koruma hatası */
function badPanel() {
  const p = goodPanel();
  p.circuits[0] = { ...p.circuits[0], In: 16, Iz: 10 };
  return p;
}
test('ön kontrol: yok sayılan hata raporda durur, sonuç temiz çıkmaz', async () => {
  const project = { list: [badPanel()], meta: META };
  const F = evaluate({ project }, { packs: ['panel'] }).findings.filter((f) => f.severity !== 'info');
  assert.ok(F.some((f) => f.severity === 'error' || f.severity === 'dimfail'));
  const store = newIgnoreStore();
  for (const f of F) ignoreFinding(store, f, 'müşteri istedi');
  const res = run(goodDoc(), { project, ignored: store });
  assert.equal(res.items.filter((f) => f.code === 'PRE.CALC' && f.severity === 'error').length, 0);
  assert.notEqual(row(res, 'PRE.CALC').status, 'pass');
  assert.notEqual(res.status, 'ready');
  assert.ok(res.ignored.length > 0 && res.ignored.every((x) => x.note === 'müşteri istedi'));
  assert.doesNotMatch(statusText(res), /temiz:|Hata yok/);
  assert.match(statusText(res), /yok say/i);
  assert.match(precheckCsv(res), /müşteri istedi/);
  const txt = await extractText(await buildPrecheckPdf(res, {}));
  assert.match(txt, /Yok sayılan/); assert.match(txt, /müşteri istedi/);
});

test('ön kontrol: rapor değiştirilen profil ayarını ve onun gizlediği bulguyu yazar', async () => {
  const d = goodDoc({ fields: { ...FULL, YER: '' } });
  const loose = customizeProfile('edas', { titleRequired: ['PROJE'], calcWarnings: false });
  const res = run(d, { profile: loose });
  assert.ok(res.profile.changes.length >= 2, JSON.stringify(res.profile));
  assert.ok(res.suppressed.some((f) => /YER/.test(f.message)));
  assert.notEqual(res.status, 'ready');
  const txt = await extractText(await buildPrecheckPdf(res, {}));
  assert.match(txt, /Değiştirilen profil ayarları/); assert.match(txt, /Hesap uyarıları/);
  assert.match(precheckCsv(res), /Zorunlu antet alanları/);
  // aynı değerlerle kaydedilen ayar değişiklik değildir; etkisi olmayan değişiklik sonucu bozmaz ama yazılır
  assert.deepEqual(run(goodDoc(), { profile: customizeProfile('edas', { calcWarnings: true }) }).profile.changes, []);
  const harmless = run(goodDoc(), { profile: customizeProfile('edas', { titleRequired: ['PROJE'] }) });
  assert.equal(harmless.status, 'ready'); assert.equal(harmless.profile.changes.length, 1); assert.match(statusText(harmless), /Profil ayarları/);
  // hesap uyarısı kapatılınca kaç uyarının listelenmediği yazılır
  const p = goodPanel(); for (const c of p.circuits) delete c.i2t;
  const w = run(goodDoc(), { project: { list: [p], meta: META }, profile: customizeProfile('edas', { calcWarnings: false }) });
  assert.notEqual(row(w, 'PRE.CALC').status, 'pass');
});

// ---------------------------------------------------------------- 7, 8: şartname
const RAW = fs.readFileSync(new URL('../forms/sartname/teknik-sartname.vform', import.meta.url), 'utf8');
const SHORT = fs.readFileSync(new URL('../forms/sartname/kisa-tarif.vform', import.meta.url), 'utf8');
function store() {
  const s = new CatalogStore();
  for (const f of fs.readdirSync(new URL('../data/catalog/generic/', import.meta.url))) s.load('generic', JSON.parse(fs.readFileSync(new URL(`../data/catalog/generic/${f}`, import.meta.url), 'utf8')));
  return s;
}
const B16 = /^Otomatik sigorta \(MCB\) B16 A 1P$/;
/** n adet B16 1P devre; ids: devrelere atanan katalog kimlikleri */
function specOf(ids, { raw = RAW, S = store(), links = (l) => l } = {}) {
  const p = newPanel();
  p.circuits = ids.map((id, i) => ({ ...clone(examplePanel().circuits[0]), no: String(i + 1), desc: `D${i + 1}`, phase: 'L1', curve: 'B', In: 16, rcd: false, L: 10, ...(id ? { catalogId: id } : {}) }));
  const list = [p], q = costQuantities(list), lookup = (id) => S.get(id) || null;
  const res = buildSpec({ rows: q.rows, state: defaultState(), spec: parseSpecForm(raw).spec, links: links(catalogLinks(list, [], null, lookup)), lookup, records: S.all(), meta: {} });
  return { res, items: res.items.filter((x) => B16.test(x.item)) };
}

test('şartname: 6 kA ve 10 kA seçilen iki sigorta ayrı madde olur, 10 kA kaybolmaz', async () => {
  for (const ids of [['gen-mcb-1p-b-6ka', 'gen-mcb-1p-b-10ka'], ['gen-mcb-1p-b-10ka', 'gen-mcb-1p-b-6ka']]) {
    const { res, items } = specOf(ids);
    assert.deepEqual(items.map((x) => [x.qty, /en az (\d+) kA/.exec(x.text)[1]]).sort(), [[1, '10'], [1, '6']]);
    assert.equal(new Set(items.map((x) => x.no)).size, 2);
    assert.match(specText(res), /en az 10 kA/);
  }
  const same = specOf(['gen-mcb-1p-b-10ka', 'gen-mcb-1p-b-10ka']).items;
  assert.deepEqual(same.map((x) => [x.qty, x.catalog.from, x.guess ?? null]), [[2, 'bağlı', null]]);
  // miktarı bilinmeyen (eski çağrı) çakışmada en yüksek kesme kapasitesi yazılır ve çakışma belgede söylenir
  const { items: one, res } = specOf(['gen-mcb-1p-b-6ka', 'gen-mcb-1p-b-10ka'], { links: (l) => new Map(l) });
  assert.equal(one.length, 1); assert.match(one[0].text, /en az 10 kA/);
  assert.match(specText(res), /farklı nitelikte katalog kayıtları/);
});

test('şartname: kaydı olmayan cihaz seçilenin altına inmez, işaretlenir', () => {
  const { items, res } = specOf(['gen-mcb-1p-b-10ka', null]);
  assert.equal(items.length, 1); assert.equal(items[0].qty, 2);
  assert.match(items[0].text, /en az 10 kA/);
  assert.match(specText(res), /1 adet bölümüne katalog kaydı atanmamış/);
  const mix = specOf(['gen-mcb-1p-b-6ka', 'gen-mcb-1p-b-10ka', null]);
  assert.equal(mix.items.reduce((s, x) => s + x.qty, 0), 3);
  assert.ok(mix.items.filter((x) => x.guess).every((x) => /TAHMİN/.test(x.text)));
  // seçilen kayıt katalogda yoksa sessizce tahmine düşülmez
  assert.match(specText(specOf(['silinmis-kayit']).res), /silinmis-kayit/);
});

test('şartname: tahmin her çıktıda maddenin yanında işaretlidir; adaylar ayrışıyorsa değer şart olarak yazılmaz', async () => {
  for (const raw of [RAW, SHORT]) {
    const { res, items } = specOf([null], { raw });
    assert.equal(items[0].catalog.from, 'tahmin');
    assert.doesNotMatch(items[0].text, /\d kA/, 'iki aday (6 / 10 kA) varken biri şart olamaz');
    assert.match(items[0].text, /TAHMİN/);
    assert.match(specText(res), /6 kA \/ 10 kA/);
    assert.ok(specReportRows(res).some((r) => r.kind === 'item' && r.status === '⚠' && r.no === items[0].no));
    const t = specTableRows(res).find((r) => r[0] === items[0].no);
    assert.match(t[9], /TAHMİN/); assert.match(t[11], /6 kA \/ 10 kA/);
    const pdf = await extractText(await specPdf(res));
    assert.match(pdf, /TAHMİN/); assert.match(pdf, /katalog tahmini/);
  }
});

test('şartname: ana şalter tahmininde MCCB ve MCB adayları karışıksa kesme kapasitesi şart olmaz', () => {
  const S = store(), rows = [{ key: 'Şalt|Pano ana şalteri 3x20 A', cat: 'Şalt', item: 'Pano ana şalteri 3x20 A', unit: 'adet', qty: 1, byPanel: {} }];
  const it = buildSpec({ rows, state: defaultState(), spec: parseSpecForm(RAW).spec, lookup: () => null, records: S.all() }).items[0];
  assert.doesNotMatch(it.text, /\d kA/); assert.match(it.marks[0], /36 kA/);
});
test('şartname: Icu ile verilen kesme kapasitesi de yazılır; kısa tarif kesme kapasitesini kırpmaz', () => {
  const S = store();
  S.put('user', { id: 'u-icu', kind: 'MCB', manufacturer: 'X', series: 'Y', partNo: 'Z1', description: 'Deneme', source: { type: 'user' }, electrical: { In: [16], poles: 1, Icu_kA: 15, Icn_kA: 10, Ue: 230 }, commercial: { orderNo: '77' }, trip: { kind: 'MCB', params: { curve: 'B' } } });
  assert.match(specOf(['u-icu'], { S }).items[0].text, /15 kA/);
  const k = specOf(['u-icu'], { S, raw: SHORT }).items[0].text;
  assert.match(k, /10 kA/); assert.match(k, /15 kA/);
});

// ---------------------------------------------------------------- 11: Excel pano dağılımı
const fourPanels = (price, weights = [1, 1, 1, 1]) => {
  const st = defaultState();
  st.lists = [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'W', desc: 'Wire', unit: 'm', price }] }];
  const byPanel = Object.fromEntries(weights.map((w, i) => ['DCBA'[i], w]));
  const rows = [{ key: 'Ek kalemler|Wire', cat: 'Ek kalemler', item: 'Wire', unit: 'm', qty: weights.reduce((a, b) => a + b, 0), byPanel }];
  st.map = { 'Ek kalemler|Wire': { poz: 'W', list: 'L' } };
  return { cost: computeCost(rows, st), st };
};
/** Birim fiyat hücresi değişince pano toplamlarının yeniden hesabı (önbellek değerleri bilerek bozulur, denetleyici hesaplananı verir) */
function recalc(sheets, price) {
  const S = clone(sheets), k = S[0], r = k.rows.findIndex((x) => x?.[1]?.v === 'Wire');
  k.rows[r][9].v = price;
  const D = S[S.length - 1], head = D.rows[0].map((x) => x?.v ?? x);
  D.rows[1].forEach((c) => { if (c && typeof c === 'object' && c.f) c.v = -1; });
  const at = Object.fromEntries(checkFormulas(S).mismatches.filter((m) => m.sheet === D.name).map((m) => [m.ref, m.computed]));
  return Object.fromEntries(['A', 'B', 'C', 'D'].map((p) => [p, at[`${String.fromCharCode(65 + head.indexOf(p))}2`]]));
}
test('MALIYETXLSX: birim fiyat değişince pano payı miktara göre yeniden dağılır', () => {
  // elle: 4 × 1 m × 0,005 = 0,02 TRY (iki panoya birer kuruş); 4 × 1 m × 100 = 400 TRY → her panoya 100
  const { cost, st } = fourPanels(0.005);
  assert.deepEqual(Object.values(cost.lines[0].byPanelAmount).sort(), [0, 0, 0.01, 0.01]);
  const sheets = costSheets(cost, st), chk = checkFormulas(sheets, { tol: 1e-9 });
  assert.deepEqual([chk.mismatches, chk.errors], [[], []]);
  assert.deepEqual(recalc(sheets, 100), { A: 100, B: 100, C: 100, D: 100 });
  // elle: ağırlık 1, 2, 3, 1 (toplam 7); 7 × 0,01 = 0,07 → 7 kuruş: 1, 2, 3, 1; 7 × 0,143 = 1,001 → 1,00 TRY = 100 kuruş:
  // 14,28 / 28,57 / 42,86 / 14,28 → taban 14 + 28 + 42 + 14 = 98, kalan 2 kuruş en büyük kalanlara (42,86 ve 28,57): 14 / 29 / 43 / 14
  const b = fourPanels(0.01, [1, 2, 3, 1]), sb = costSheets(b.cost, b.st);
  assert.deepEqual(checkFormulas(sb, { tol: 1e-9 }).mismatches, []);
  assert.deepEqual(recalc(sb, 0.143), { D: 0.14, C: 0.29, B: 0.43, A: 0.14 });
});
test('MALIYETXLSX: açılıştaki pano dağılımı penceredekiyle kuruşu kuruşuna aynıdır', () => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 300; i++) {
    const w = Array.from({ length: 4 }, () => +(rnd() * (i % 3 ? 100 : 3)).toFixed(i % 4)).map((v) => v || 1), { cost, st } = fourPanels(+(rnd() * 40).toFixed(3), w);
    const c = checkFormulas(costSheets(cost, st), { tol: 1e-6 });
    assert.deepEqual([c.mismatches, c.errors], [[], []], JSON.stringify(w));
  }
});

// ---------------------------------------------------------------- 9, 17: PROJEPAKET ve başkasına giden dosyalar
const SECRET = 'GIZLI-ISKONTO-37', PRICE = 1234.5678;
function richProject() {
  const p = goodPanel();
  return {
    list: [p], cur: 0, meta: { ...META }, source: null,
    ext: {
      boqcost: { ...defaultState(), linear: false, lists: [{ id: 'L', name: 'Tedarikçi A', currency: 'TRY', items: [{ poz: 'W', desc: 'Kablo', unit: 'm', price: PRICE, note: SECRET }] }], map: { 'Ek kalemler|Kablo': { poz: 'W', list: 'L' } }, extra: [{ id: 'x', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: 10, panel: '' }] },
      progress: { v: 1, contract: { items: [{ id: 'c', item: 'Kablo', qty: 10, price: PRICE }] }, periods: [{ id: 'p1', no: 1, locked: true }], meta: { contractor: SECRET } },
      budget: { template: 'teknik-sartname', author: 'Müh. A', forms: {}, profiles: { imza: { name: SECRET } } },
      catalog: { schema: 'voltcad.catalog/1', items: [{ id: 'u1', kind: 'MCB', description: 'X', electrical: { In: [16], poles: 1, Icn_kA: 6 }, commercial: { maker: 'M', orderNo: '5', price: PRICE, currency: 'EUR' } }] },
      losses: { mode: 'k', price: PRICE, toc: { years: 20, price: PRICE }, alternatives: [{ name: 'T1', Sr: 400, P0: 1, Pk: 4, price: PRICE }] },
      reactive: { rows: [{ period: '1', Wa: 100, Wri: 30, Wrc: 5, priceInd: PRICE, priceCap: PRICE }], sizing: { costPerKvar: PRICE } },
      precheck: { base: 'edas' },
    },
  };
}
const nativeOf = (proj, d = goodDoc()) => d.toNative({ panels: proj, panel: proj.list[0], app: 'VoltCAD' });

test('ticarisiz kopya: fiyat, tedarikçi notu ve hak ediş çıkar; teknik veri ve asıl nesne aynen kalır', async () => {
  const { commercialParts, withoutCommercial } = await import('../src/commercial.js');
  const n = nativeOf(richProject()), before = JSON.stringify(n);
  assert.ok(commercialParts(n).length >= 5, commercialParts(n).join());
  const c = withoutCommercial(n), s = JSON.stringify(c);
  assert.equal(JSON.stringify(n), before, 'asıl veri değişmez');
  assert.ok(!s.includes(SECRET) && !s.includes(String(PRICE)), s.match(/.{60}(1234\.5678|GIZLI).{20}/)?.[0]);
  assert.deepEqual(commercialParts(c), []);
  assert.deepEqual(c.panels.list, n.panels.list); assert.deepEqual(c.entities, n.entities); assert.deepEqual(c.panels.ext.precheck, n.panels.ext.precheck);
  assert.equal(c.panels.ext.boqcost.linear, false); assert.equal(c.panels.ext.catalog.items[0].electrical.Icn_kA, 6);
  assert.deepEqual(c.panels.ext.losses.alternatives, []); assert.equal(c.panels.ext.reactive, undefined); // teklifler ve fatura verisi de ticaridir
  // ticari verisi olmayan proje: aynı içerik, boş liste
  const plain = nativeOf({ list: [goodPanel()], cur: 0, meta: META, ext: { boqcost: defaultState() } });
  assert.deepEqual(commercialParts(plain), []);
});

function host(proj, over = {}) {
  const doc = goodDoc(), saved = [], msgs = [];
  const H = { modelDoc: doc, doc, project: () => proj, vcadData: () => nativeOf(proj, doc), unitMm: () => 1, app: { fileName: 'test.dxf', message: (s, e) => msgs.push([s, e]) }, toast: (s, e) => msgs.push([s, e]), saveBlob: async (n, d) => { saved.push([n, d]); return n; }, editor: { run: () => {} }, ...over };
  return { H, saved, msgs, doc };
}
test('PROJEPAKET: .vcad ticari veriyi sessizce taşımaz; tam kopya yalnız istenirse girer', async () => {
  const { makePackage } = await import('../src/ext/projpack.js');
  const { unzipSync } = await import('three/examples/jsm/libs/fflate.module.js');
  const { H } = host(richProject());
  setHost(H);
  const txt = (r) => { const z = unzipSync(r.zip), k = Object.keys(z).find((x) => /\.vcad$/.test(x)); return JSON.stringify(decodeVcad(z[k]).obj); };
  const r = await makePackage({ keys: ['vcad'], combined: false });
  assert.ok(!txt(r).includes(SECRET) && !txt(r).includes(String(PRICE)));
  assert.ok(r.warnings.some((w) => /icari/.test(w)), 'çıkarıldığı söylenir');
  assert.match(r.rows[0].title, /icari/);
  assert.ok(txt(await makePackage({ keys: ['vcad'], combined: false, commercial: true })).includes(SECRET));
  setHost(null);
});

/** En küçük sahte pencere: h() düğümleri ve openDlg */
const mkH = (tag, a = {}, ...kids) => { const n = { tag, a: a || {}, kids: kids.flat().filter((x) => x != null && x !== false), checked: a?.checked, value: a?.value, disabled: a?.disabled, append(...k) { this.kids.push(...k); }, replaceChildren(...k) { this.kids = k; }, addEventListener() {} }; if (tag === 'select') n.value = (n.kids.find((o) => o.a?.selected) || n.kids[0])?.a?.value; return n; };
const walk = (n, f) => { if (!n || typeof n !== 'object') return; f(n); (n.kids || []).forEach((k) => walk(k, f)); };
const textOf = (n) => { let s = ''; const go = (x) => { if (typeof x === 'string') s += x + ' '; else (x?.kids || []).forEach(go); }; go(n); return s; };
test('PROJEPAKET penceresi ticari veriyi adıyla söyler ve seçenek sunar', async () => {
  const { _run } = await import('../src/ext/projpack.js');
  let text = '', boxes = 0;
  const openDlg = (fn) => new Promise((resolve) => { const f = mkH('form'); fn(f, resolve, () => {}); text = textOf(f); walk(f, (n) => { if (n.tag === 'label' && /icari/.test(textOf(n))) walk(n, (q) => { if (q.a?.type === 'checkbox') { boxes++; assert.equal(!!q.a.checked, false, 'ticari veri varsayılan olarak girmez'); } }); }); resolve(null); });
  const { H } = host(richProject(), { h: mkH, openDlg });
  setHost(H); await _run(); setHost(null);
  assert.equal(boxes, 1); assert.match(text, /fiyat listeleri/); assert.match(text, /hak ediş/);
});

test('ticarisiz kopya komutu ve şablon: başkasına giden .vcad dosyaları', async () => {
  const { shareCopy } = await import('../src/ext/projpack.js');
  const { H, saved } = host(richProject());
  setHost(H); await shareCopy(); setHost(null);
  assert.equal(saved.length, 1); assert.match(saved[0][0], /\.vcad$/);
  const o = JSON.stringify(decodeVcad(saved[0][1]).obj);
  assert.ok(!o.includes(SECRET)); assert.ok(o.includes('TP-1'));
  assert.ok(encodeVcad(H.vcadData()).data.length > 0 && JSON.stringify(H.vcadData()).includes(SECRET), 'açık çizim tam kalır');
});

test('PROJEPAKET: yalnız elle eklenen kalemi olan keşif pakete girer; dosyasız kalan bölüm söylenir', async () => {
  const { packContext, packParts, makePackage } = await import('../src/ext/projpack.js');
  const proj = { list: [newPanel()], cur: 0, meta: META, ext: { boqcost: { ...defaultState(), lists: [{ id: 'L', name: 'L', currency: 'TRY', items: [{ poz: 'W', desc: 'Kablo', unit: 'm', price: 100 }] }], map: { 'Ek kalemler|Kablo': { poz: 'W', list: 'L' } }, extra: [{ id: 'x', cat: 'Ek kalemler', item: 'Kablo', unit: 'm', qty: 10, panel: '' }] } } };
  const doc = new CadDocument(); doc.units = 4;
  setHost({ modelDoc: doc, doc, project: () => proj, vcadData: () => nativeOf(proj, doc), unitMm: () => 1, app: { fileName: 'bos.dxf' } });
  try {
    assert.equal(packParts(packContext()).find((x) => x.part.key === 'boq').ok, true);
    const r = await makePackage({ keys: ['boq', 'cost'] }); // fiyatlı keşif ayrı bölümdür (dosya-2)
    assert.deepEqual(r.rows.map((x) => x.kind).sort(), ['CSV', 'PDF', 'XLSX']);
    proj.ext.boqcost.extra = [];
    assert.equal(packParts(packContext()).find((x) => x.part.key === 'boq').ok, false);
    doc.addEntities('l', [line('0')]);
    const e = await makePackage({ keys: ['boq'], combined: false });
    assert.equal(e.rows.length, 0); assert.ok(e.warnings.length > 0);
  } finally { setHost(null); }
});

test('Ön kontrol sekmesi: değişen ayar ve yok sayılan bulgu pencerede de yazar (rapor = pencere)', async () => {
  const M = await import('../src/ext/precheck.js');
  const proj = { list: [badPanel()], meta: META, ext: { precheck: { base: 'edas', profiles: { edas: { titleRequired: ['PROJE'] } } }, rules: { ignored: {} } } };
  const F = evaluate({ project: proj }, { packs: ['panel'] }).findings.filter((f) => f.severity !== 'info'), st = newIgnoreStore();
  for (const f of F) ignoreFinding(st, f, 'şantiye kararı');
  proj.ext.rules.ignored = st.items;
  const { H } = host(proj, { h: mkH });
  setHost(H);
  try {
    M.runNow({ quiet: true });
    const el = mkH('div'); M._render(el);
    const s = textOf(el);
    assert.match(s, /Değiştirilen profil ayarları/); assert.match(s, /Yok sayılan bulgular/); assert.match(s, /şantiye kararı/);
    assert.ok(!/temiz:/.test(s));
  } finally { setHost(null); }
});
