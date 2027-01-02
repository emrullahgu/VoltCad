// Dış inceleme (bulgular20) iddialarının karşılığı: eksik ya da çelişkili girdi "uygun" vermez, tam girdi sonucunu korur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkEquipment, combineRequirement, normalizeEx, partTmax } from '../src/atex.js';
import { ieee80 } from '../src/earthgrid.js';
import { checkPoints, evaluateEarthing } from '../src/earthing/method.js';
import { earthLpFindings } from '../src/rules/earthlp.js';
import { riskR1, protectionSelection, sampleInput } from '../src/lightning/risk.js';
import { dguvAssess, kPof } from '../src/arcflash/dguv.js';
import { measureParcel } from '../src/geo/parcel.js';
import { setbackArea } from '../src/geo/siteplan.js';
import { checkRange, checkRings, makeResult } from '../src/geo/common.js';
import { crsOf } from '../src/geo/crs.js';
import { crsFromPrj } from '../src/geo/wkt.js';
import { readGeoJson } from '../src/geo/geojson.js';
import { previewParcels, readCoordinates } from '../src/ext/geomap.js';

const gaz = (zone, group = 'IIC') => combineRequirement([{ zone, substance: { group, ait_C: 500 } }]);
const ex = (mark, req) => { const r = checkEquipment(normalizeEx(mark), req); return r.issues.length ? r.issues.map((i) => `${i.code} ${i.severity}`).join() : 'uygun'; };

test('ATEX: birden çok koruma tipi yazılı EPL\'yi kanıtlamıyorsa bölge 0\'da uygun denmez', () => {
  assert.match(ex('Ex db nA IIC T4 Ga', gaz('0')), /EX\.EPL (error|unchecked)/);
  assert.match(ex('Ex db eb IIC T4 Ga', gaz('0')), /EX\.EPL unchecked/);
  assert.match(ex('Ex ia nA IIC T4 Ga', gaz('0')), /EX\.EPL/);
  // açıkça birleşik yazım ve olağan işaretler
  assert.equal(ex('Ex db+eb IIC T4 Ga', gaz('0')), 'uygun');
  assert.equal(ex('Ex ia IIC T4 Ga', gaz('0')), 'uygun');
  assert.equal(ex('II 2G Ex db eb mb IIC T4 Gb', gaz('1')), 'uygun');
  assert.equal(ex('II 2G Ex de IIC T4', gaz('1')), 'uygun');
});

test('ATEX: koruma tipi yazılmamış "II" alt grubu kanıtlamaz', () => {
  assert.match(ex('II 2G Ex II T4', gaz('1')), /EX\.GRUP unchecked/);
  assert.match(ex('II 3G Ex nL II T4 Gc', gaz('2')), /EX\.GRUP unchecked/);
  assert.match(ex('Ex db II T4 Gb', gaz('1')), /EX\.GRUP error/);
  assert.equal(ex('Ex eb II T4 Gb', gaz('1')), 'uygun');
});

test('ATEX: iki sıcaklık sınıfı yazılıysa sıcak olan geçerlidir', () => {
  for (const m of ['Ex db IIC T4/T6 Gb', 'Ex db IIC T6/T4 Gb']) assert.equal(partTmax(normalizeEx(m).gas), 135, m);
});

const AG = { rho: 400, rhoS: 2500, hs: 0.102, Lx: 70, Ly: 70, D: 7, h: 0.5, d: 0.01, nR: 20, Lr: 7.5, IG: 500, ts: 0.5, tf: 0.5, Df: 1, weight: 50 };
const ARTAN = { noktalar: [[0.1, 200], [0.5, 900], [1, 1500]], kullanici_dogruladi: true };

test('topraklama ağı: UTp eğrisi yok, doğrulanmamış ya da artıyorsa güvenli denmez', () => {
  assert.equal(ieee80(AG).safe, true, 'yöntem seçilmemiş: IEEE 80 sonucu değişmez');
  assert.equal(ieee80({ ...AG, earthMethod: 'en50522', earthOverride: { kullanici_dogruladi: true } }).safe, true);
  for (const [why, o] of Object.entries({ missing: { earthMethod: 'tr' }, unverified: { earthMethod: 'en50522' }, broken: { earthMethod: 'en50522', earthOverride: ARTAN } })) {
    const r = ieee80({ ...AG, ...o });
    assert.equal(r.safe, false, why); assert.equal(r.undetermined, true, why); assert.equal(r.utpDoubt, why); assert.notEqual(r.verdict.etty, true, why);
  }
  const bad = ieee80({ ...AG, IG: 900, earthMethod: 'en50522' });
  assert.equal(bad.verdict.etty, false, 'aşım doğrulanmamış eğride de aşımdır'); assert.equal(bad.undetermined, false);
});

test('topraklama: artan eğri girişte reddedilir, kayıtlıysa bulgu verir', () => {
  assert.equal(checkPoints('0.1 200\n0.5 900\n1.0 1500').errors.length, 2);
  assert.deepEqual(checkPoints('0.1 700\n0.5 220\n1.0 220').errors, []);
  const ext = { earthgrid: { ...AG, report: true }, earthing: { method: 'en50522', profiles: { en50522: ARTAN } } };
  assert.ok(earthLpFindings({ ext }).some((f) => f.code === 'TOPRAK.VERI' && f.severity === 'unchecked'));
  assert.equal(evaluateEarthing({ method: 'en50522', tf: 1, IE: 100, ZE: 0.5 }).ok, null);
  assert.equal(evaluateEarthing({ method: 'en50522', tf: 1, IE: 1000, ZE: 0.5 }).ok, false);
});

test('yıldırım: hatsız ya da yalıtılmış hatlı yapıda ekransız iç sistemin RC riski sıfır olmaz', () => {
  const inp = (lines, ks3 = 'loop50', spd = 'none') => {
    const s = sampleInput(), z = { ...s.zones[0], rf: 'none', LO: 'hosp', wm1: 0.05, wm2: 0.05, ks3, spd };
    return { ...s, sample: false, special: true, structure: { L: 40, W: 20, H: 12, cd: 'isolated' }, zones: [z], lines };
  };
  const fib = [{ name: 'F', type: 'telecom', LL: 1000, ci: 'buried', ce: 'rural', ct: 'lv', cld: 'isol', shield: 'unsh', UW: 1.5 }];
  for (const l of [[], fib]) {
    const r = riskR1(inp(l));
    assert.equal(r.zones[0].PC, 1); assert.equal(r.tolerable, false); assert.equal(protectionSelection(inp(l)).required, true);
    assert.equal(riskR1(inp(l, 'loop50', 'II')).zones[0].PC, 0.02, 'SPD ile PC = PSPD');
    assert.equal(riskR1(inp(l, 'shield')).zones[0].PC, 0, 'ekranlı iç kablo');
  }
  const cu = { ...fib[0], cld: 'buried_unsh' };
  assert.ok(Math.abs(riskR1(inp([cu], 'loop50', 'II')).zones[0].PC - 0.02) < 1e-12, 'bakır hat: sonuç değişmez');
});

test('DGUV: kP 0,5\'i aşmaz ve aralık dışı değer söylenir', () => {
  const p = { Un_V: 400, Ik3_kA: 25, tk_s: 0.2, a_mm: 300, box: true };
  assert.equal(kPof(0.001), 0.5); assert.ok(Math.abs(kPof(0.2) - 0.29 / 0.2 ** 0.17) < 1e-12);
  const low = dguvAssess({ ...p, RX: 0.02 }), typed = dguvAssess({ ...p, kP: 0.7 }), usual = dguvAssess({ ...p, RX: 0.2 });
  assert.equal(low.kP, 0.5); assert.match(low.warnings.join(), /R\/X = 0,02/);
  assert.equal(typed.kP, 0.7, 'yazılan değer sessizce değişmez'); assert.match(typed.warnings.join(), /olanaksız/);
  assert.doesNotMatch(usual.warnings.join(), /kP/);
});

// ------------------------------------------------------------------ parsel
const X = 500000, Y = 4420000, ring = (pts, hole = false, part = 0) => ({ hole, part, points: pts.map(([x, y]) => [X + x, Y + y]) });
const olc = (...rings) => measureParcel({ rings }, { crs: 'TUREF/TM33' });
const L = ring([[0, 0], [30, 0], [30, 10], [10, 10], [10, 30], [0, 30]]);
const KESEN = {
  papyon: [ring([[0, 0], [20, 20], [20, 0], [0, 10]])],
  'kesişme köşede': [ring([[0, 0], [10, 10], [20, 20], [20, 0], [10, 10], [0, 10]])],
  'kesişme tek köşede': [ring([[0, 0], [10, 10], [20, 30], [20, 0], [0, 20]])],
  'taşan delik': [L, ring([[2, 2], [2, 28], [28, 2]], true)],
  'iki kez dolanan': [ring([[0, 0], [10, 0], [10, 10], [0, 10], [0, 0], [10, 0], [10, 10], [0, 10]])],
};

test('parsel: kendini kesen sınırda ve sınırı kesen delikte alan verilmez', () => {
  for (const [ad, rings] of Object.entries(KESEN)) {
    const m = olc(...rings);
    assert.equal(m.planeArea, null, ad); assert.equal(m.ellipsoidArea, null, ad); assert.match(m.notes.join(), /kesiyor: alan hesaplanamadı/, ad); assert.ok(m.planePerimeter > 0);
    const out = makeResult(); checkRings(rings, out, '', 0);
    assert.ok(out.res.problems.some((p) => ['crossing', 'overlap'].includes(p.code)), ad);
    assert.equal(setbackArea(rings, rings.map((r) => r.points.map(() => 1))).status, 'error', ad);
  }
});

test('parsel: değen delik, ortak kenarlı parça ve yinelenen köşe alanı düşürmez', () => {
  const sq = ring([[0, 0], [20, 0], [20, 20], [0, 20]]);
  assert.equal(olc(L).planeArea, 500);
  assert.equal(olc(sq, ring([[0, 10], [5, 5], [5, 15]], true)).planeArea, 375, 'delik sınıra köşesiyle değiyor');
  assert.equal(olc(sq, ring([[0, 5], [5, 5], [5, 15], [0, 15]], true)).planeArea, 350, 'delik kenarı ortak');
  assert.equal(olc(sq, ring([[20, 0], [30, 0], [30, 20], [20, 20]], false, 1)).planeArea, 600);
  assert.equal(olc(ring([[0, 0], [20, 0], [20, 0], [20, 20], [0, 20]])).planeArea, 400);
  assert.equal(olc(ring([[0, 0], [10, 10], [20, 0], [20, 20], [10, 10], [0, 20]])).planeArea, 200, 'köşede değen iki lob');
});

test('parsel: dönüşmeyen parsel Infinity iletisi vermez', () => {
  const r = previewParcels(readCoordinates('500000 4420000\n500030 4420000\n500030 4420020\n500000 4420020'), { source: 'ED50/TM33', target: 'TUREF/TM33' });
  assert.equal(r.ok, false); assert.deepEqual(r.errors, ['dönüşüm parametresi yok']);
  const out = makeResult(); out.res.features.push({ type: 'polygon', rings: [], place: '' }); checkRange(out, crsOf('TUREF/TM33'));
  assert.deepEqual(out.res.problems, []);
});

const merc = (...end) => `PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1]${end.map((e) => ',' + e).join('')}]`;
const SPHERE = 'EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"]';

test('PRJ: Mercator_1SP yalnız küre olduğu yazılıysa Web Mercator sayılır', () => {
  assert.equal(crsFromPrj(merc(SPHERE, 'AUTHORITY["EPSG","3857"]')).crs, 'WEBMERC');
  assert.equal(crsFromPrj(merc(SPHERE)).crs, 'WEBMERC');
  assert.equal(crsFromPrj(merc()).crs, null, 'elipsoit Mercator olabilir');
  assert.equal(crsFromPrj(merc('AUTHORITY["EPSG","3395"]')).crs, null);
});

test('GeoJSON: dördüncü koordinat bileşeni sessizce atılmaz', () => {
  const gj = (n) => JSON.stringify({ type: 'Polygon', coordinates: [[[32.8, 39.9], [32.81, 39.9], [32.81, 39.91], [32.8, 39.9]].map((p) => [...p, 850, 42].slice(0, n))] });
  const r = readGeoJson(gj(4));
  assert.equal(r.complete, false); assert.equal(r.problems.filter((p) => p.code === 'dimension').length, 1);
  for (const n of [2, 3]) assert.equal(readGeoJson(gj(n)).complete, true);
});

test('koruma koordinasyonu: yazılmış ama olanaksız ya da çelişkili Ik min / Ik1 çifti onaylamaz', async () => {
  const { exampleState, coordinate } = await import('../src/mvprot.js');
  const ok = (alan, v) => { const st = exampleState(), p = Object.values(st.pairs)[1]; p[alan] = v; return coordinate(st).pairs.at(-1); };
  assert.equal(ok('Imin', '').ok, true);
  assert.equal(ok('Imin', 5000).ok, true);
  for (const [alan, v] of [['Imin', -5], ['Imin', 0], ['Imin', 'abc'], ['Imin', 7000], ['Ie', -5], ['Ie', 'abc']]) {
    const r = ok(alan, v);
    assert.equal(r.ok, null, `${alan} = ${v}`);
    assert.ok(r.cases.some((c) => c.unk && c.reason), `${alan} = ${v}: nedeni yazılır`);
  }
});

test('kendini kesen çatı sınırı: çubuksuz ve ağsız çatı "korunuyor" çıkmaz', async () => {
  const { planAnalysis, meshAnalysis } = await import('../src/lightning.js');
  const kelebek = [[0, 0], [20, 10], [20, 0], [0, 10]], kare = [[0, 0], [20, 0], [20, 10], [0, 10]];
  for (const r of [planAnalysis(kelebek, [], 45), meshAnalysis(kelebek, [], 10)]) { assert.equal(r.ok, false); assert.match(r.errors[0], /kendini kesiyor/); }
  assert.equal(planAnalysis(kare, [], 45).protected, false);
  assert.equal(planAnalysis(kare, [[5, 5], [15, 5]].map(([x, y]) => ({ x, y, h: 3 })), 45).protected, true);
});

test('Ex ekipman: yalnız en düşük proje sıcaklığı girilmişse ekipmanın üst sınırıyla da karşılaştırılır', () => {
  const ex = normalizeEx('II 2G Ex db IIC T4 Gb'), req = combineRequirement([{ zone: '1', substance: { group: 'IIB', ait_C: 300 } }]);
  const kod = (ambient) => checkEquipment(ex, req, { ambient }).issues.map((x) => x.code);
  assert.deepEqual(kod({ min: 50 }), ['EX.TA']);
  assert.deepEqual(kod({ max: -30 }), ['EX.TA']);
  assert.deepEqual(kod({ min: -10, max: 35 }), []);
  assert.deepEqual(kod({ min: -10 }), []);
});

test('bara dinamik yöntem: metre yerine mm yazılmış mesnet aralığı uygun çıkmaz', async () => {
  const { busbarForces, DEFAULTS } = await import('../src/busbar-calc.js');
  const r = (l) => busbarForces({ ...DEFAULTS, ip: 20, kappa: 1.8, a: 0.15, l, b: 60, d: 10, Fsupport: 20000, method: 'dynamic', Tk: 0.1 });
  assert.equal(r(0.4).pass, true);
  assert.equal(r(400).ok, false);
  assert.match(r(400).errors.join(), /metre olmalı/);
});

test('topraklama ağı: cm ya da mm yazılmış tabaka kalınlığı ve çubuk boyu güvenli çıkmaz; geçersiz tf eğriye gitmez', () => {
  const g = { rho: 100, rhoS: 3000, hs: 0.15, Lx: 50, Ly: 40, mode: 'D', D: 5, h: 0.6, d: 0.01, nR: 12, Lr: 3, ts: 0.5, tf: 0.5, igMode: 'direct', IG: 80, earthMethod: 'en50522', earthOverride: { kullanici_dogruladi: true } };
  assert.equal(ieee80(g).safe, true);
  for (const x of [{ hs: 15 }, { Lr: 300 }, { tf: -1 }, { tf: 'abc' }]) assert.equal(ieee80({ ...g, ...x }).ok, false, JSON.stringify(x));
  assert.equal(ieee80({ ...g, tf: '' }).safe, true); // boş tf: eğri şok süresiyle okunur
});

test('menü: "Elektrik sembolleri" ve "Semboller" sembol paletini açar, Tasarım Merkezi kendi adıyla durur', async () => {
  const { MENUS, RIBBON, SHORT_LABELS } = await import('../src/ui/menu/spec.js');
  const ad = []; (function gez(x) { if (Array.isArray(x)) { if (typeof x[0] === 'string' && typeof x[1] === 'string' && x.length === 2) ad.push(x); x.forEach(gez); } else if (x && typeof x === 'object') Object.values(x).forEach(gez); })(MENUS);
  for (const e of ['Elektrik sembolleri', 'Semboller ve bloklar']) assert.deepEqual(ad.filter((x) => x[1] === e).map((x) => x[0]), ['SEMBOLLER'], e);
  assert.equal(SHORT_LABELS.SEMBOLLER, 'Semboller');
  assert.equal(SHORT_LABELS.ADCENTER, 'Tasarım Merkezi');
  assert.match(JSON.stringify(RIBBON), /"!?SEMBOLLER"/);
});

test('PLOT: listeden ölçek seçmek "Kâğıda sığdır" işaretini kaldırır, seçilen ölçek basılır', async () => {
  const { kur, bekle, yaz, dugme, alan } = await import('./_bosdeger.js');
  const { plotDialog } = await import('../src/ext/plot.js');
  const { CadDocument } = await import('../src/document.js');
  const ac = async () => { const doc = new CadDocument(); doc.addEntities('t', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9000, y: 7000, z: 0 } }]); const H = kur({ doc }), r = {}; plotDialog(H, { mode: 'setup', onResult: (s) => { r.s = s; } }); await bekle(); return [H.form, r]; };
  let [f, r] = await ac();
  assert.equal(alan(f, /Kâğıda sığdır/).checked, true);
  dugme(f, /^Tamam$/).click(); assert.equal(r.s.scale, 'fit'); // dokunulmamış pencere eskisi gibi sığdırır
  [f, r] = await ac();
  const ol = f.querySelectorAll('select').find((s) => s.options.some((o) => o.textContent === '1:50'));
  yaz(ol, ol.options.find((o) => o.textContent === '1:50').value);
  assert.equal(alan(f, /Kâğıda sığdır/).checked, false);
  dugme(f, /^Tamam$/).click(); assert.equal(r.s.scale, 50);
});

test('AYD: girilen armatür gücü DEVRE penceresine öneri olarak geçer', async () => {
  const { kur, h, dugme } = await import('./_bosdeger.js'), { readFileSync } = await import('node:fs');
  const main = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), a = main.indexOf('app.lightDialog = '), govde = main.slice(a, main.indexOf('\n};\n', a) + 3);
  const pencere = (dep) => { const app = {}; new Function('app', ...Object.keys(dep), govde)(app, ...Object.values(dep)); return app.lightDialog; };
  const { CadDocument } = await import('../src/document.js');
  const isik = await import('../src/lighting.js'), el = await import('../src/electrical.js'), i18n = await import('../src/i18n.js'), { ensureSymbolBlock, symText } = await import('../src/symbols.js');
  const dene = (P) => {
    const doc = new CadDocument(), H = kur({ doc }), symPower = {};
    const pen = pencere({ ...isik, ...i18n, ...el, symText: symText || String, ensureSymbolBlock, doc, h, openDlg: H.openDlg, toast: H.toast, EXT: {}, symPower, saveSymPower() {}, renderLayers() {}, unitToMeter: () => 0.001, boxMax: () => undefined, LUX_PRESETS: [['Ofis', 500]], luxPresetIndex: () => 0, textSpot: () => [0, 0], textBox: () => [0, 0, 1, 1], localStorage: { setItem() {} }, fmt: H.fmt,
      lightState: { H: 3, wp: 0.85, susp: 0, E: 300, phi: 4000, P, UF: 0.6, MF: 0.8, size: 0.6, sym: 'VC_ARMATUR_PANEL' } });
    pen([0, 0, 5000, 0, 5000, 4000, 0, 4000]);
    dugme(H.form, /Armatürleri yerleştir/).click();
    assert.ok([...doc.items.values()].some((x) => x.e.name === 'VC_ARMATUR_PANEL'));
    return symPower;
  };
  assert.deepEqual(dene(15), { VC_ARMATUR_PANEL: 15 });
  assert.deepEqual(dene(null), {});
});

test('DEVRE: pano sembolünün dolgusuz yarısına tıklamak da panoyu gösterir, yanı göstermez', async () => {
  const { panelAt } = await import('../src/electrical.js');
  const { CadDocument } = await import('../src/document.js'), { ensureSymbolBlock } = await import('../src/symbols.js');
  const doc = new CadDocument(); ensureSymbolBlock(doc, 'VC_TALI_PANO');
  const [id] = doc.addEntities('t', [{ type: 'INSERT', layer: '0', name: 'VC_TALI_PANO', insertionPoint: { x: 7500, y: 5500, z: 0 }, xScale: 400, yScale: 400, zScale: 400, rotation: 0 }]);
  for (const [x, y] of [[7400, 5450], [7600, 5550], [7690, 5590]]) assert.equal(panelAt(doc, x, y), id);
  assert.equal(panelAt(doc, 7720, 5550), null);
  assert.equal(panelAt(doc, 7500, 5620), null);
});
