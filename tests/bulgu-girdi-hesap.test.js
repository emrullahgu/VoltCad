// Ortak girdi denetimi (src/karar.js alanDenetimi / ayarYaz) ve onu kullanan hesapların pencere dışı yolları: jeneratör ve trafo seçimi,
// TOC, reaktif ceza, DC kaynaklar, GES. Her satır: bozuk değer → sonuç daha yumuşak olamaz, ileti alanın adını taşır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { alanDenetimi, ayarYaz } from '../src/karar.js';
import { t } from '../src/i18n.js';
import { sizeGenerator, selectTransformer, compareAlternatives } from '../src/net/sources.js';
import { analyzeReactive, reactiveVerdict } from '../src/reactivepenalty.js';
import { shadingPitch } from '../src/pv/rowshade.js';
import { layoutArray } from '../src/pv/layout.js';
import { dcDoan } from '../src/arcflash/dguv.js';
import { defaultState, runShortCircuit } from '../src/dc/study.js';
import { thermalAnalysis } from '../src/thermal.js';
import { estimateJetExtent } from '../src/atex.js';
import { runArcStudy } from '../src/arcflash/study.js';
import { checkDesign } from '../src/pv/strings.js';
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';
import { setup, openTab, settle } from './_diyalog.js';
import { showCalcKind } from '../src/ui/calc-panel.js';
import '../src/ext/loadflow.js';

test('alanDenetimi: boş, 0, eksi, metin, "1.234,5", sonsuz ve sınır dışı değer adıyla bildirilir; geçerli değer iletisizdir', () => {
  const dene = (v, o) => alanDenetimi([[v, 'Alan', 0, 100, o]]);
  for (const v of ['', '  ', null, 'abc', '5 m', '1.234,5', NaN, Infinity, -1, '-1', 101, 1e12, true]) { const m = dene(v); assert.equal(m.length, 1, String(v)); assert.match(m[0], /^Alan: /); }
  for (const v of [0, 100, 5, '5', '5,5', ' 7 ', undefined]) assert.deepEqual(dene(v), [], String(v)); // undefined: çağıran alanı vermedi
  assert.equal(dene(0, { acik: true }).length, 1); assert.deepEqual(dene('', { bos: true }), []); assert.equal(dene(-1, { bos: true }).length, 1);
  assert.match(dene(-1)[0], /girilen "-1"/); assert.match(dene('')[0], /girilmedi/);
});

test('ayarYaz: düzenleyicinin varsayılana çevireceği değer yazılmaz, eski sınır kalır', () => {
  const duzenle = (o) => ({ lim: { a: +o.lim?.a > 0 ? +o.lim.a : 15, n: Math.max(1, Math.round(o.lim?.n ?? 1)), b: +o.lim?.b > 0 ? +o.lim.b : null } });
  const st = duzenle({ lim: { a: 5, n: 2 } }), ileti = [], yaz = (k, value) => ayarYaz({ value }, st, st.lim, k, duzenle, (m) => ileti.push(m));
  for (const v of ['', '-1', '0', 'abc', '1.234,5', '1e12']) { assert.equal(yaz('a', v), false, v); assert.equal(st.lim.a, 5, v); } // 15'e (daha yumuşak) dönmez
  assert.equal(ileti.length, 6);
  assert.equal(yaz('a', '7,5'), true); assert.equal(st.lim.a, 7.5);
  assert.equal(yaz('n', '2.6'), true); assert.equal(yaz('b', ''), true); assert.equal(st.lim.b, null); // yuvarlama ve isteğe bağlı boş alan kabul
});

test('yük akışı sekmesi: sınır %5 iken geçersiz değer varsayılan sınıra dönmez', async () => {
  const H = setup([]), el = await openTab('loadflow');
  const alan = (v) => el.querySelectorAll('input').find((i) => i.value === v);
  const yaz = async (i, v) => { i.value = v; i.fire('change'); await settle(); };
  await yaz(alan('110'), '103'); assert.ok(alan('103')); assert.equal(H.bad.length, 0);
  for (const v of ['', '-1', '1e12']) { await yaz(alan('103'), v); assert.ok(alan('103'), v); }
  assert.equal(H.bad.length, 3); assert.match(H.bad[0], /gerilim bandı/i);
});

test('jeneratör: güç ya da cos φ girilmemiş / birimi yanlış yük küçük jeneratör seçtirmez', () => {
  const y = (o) => ({ loads: [{ name: 'Pompa', kW: 100, cos: 0.8 }, { name: 'Vinç', kW: 100, cos: 0.8, ...o }] });
  const T = sizeGenerator(y({})); assert.ok(Math.abs(T.Srun - 250) < 1e-9); assert.equal(T.Sgen, 350); // 200/0,8 = 250; 250/0,8 = 312,5 kVA
  for (const [o, ad] of [[{ kW: '' }, 'kW'], [{ kW: -100 }, 'kW'], [{ kW: 'abc' }, 'kW'], [{ cos: '' }, 'cos φ'], [{ cos: 80 }, 'cos φ'], [{ cos: 0 }, 'cos φ']]) {
    const r = sizeGenerator(y(o)); assert.equal(r.ok, false, JSON.stringify(o)); assert.ok(r.errors.some((e) => e.startsWith(`Vinç, ${ad}`)), r.errors.join());
  }
  for (const [k, vs] of Object.entries({ diversity: ['', 0, -1, 1.5], maxLoading: ['', 0, -1, 1e12], xd: ['', 0, 25], dip: ['', 0, 100], startCap: ['', 0, 1e12] })) for (const v of vs) assert.equal(sizeGenerator({ ...y({}), [k]: v }).ok, false, `${k} = ${v}`);
  assert.equal(sizeGenerator({ loads: [{ kW: 10, motor: true }] }).ok, true); // motorda kabul edilen değerler ayrıca iletiyle yazılır
});

test('trafo seçimi ve TOC: boş yedek payı, boş kayıp ya da fiyat en uygun seçeneği değiştirmez', () => {
  assert.equal(selectTransformer({ loadKVA: 380, reserve: 20 }).Sr, 500); // 456 kVA
  for (const o of [{ reserve: '' }, { reserve: -20 }, { diversity: -1 }, { diversity: '' }, { maxLoading: '' }, { maxLoading: 1e12 }, { n: '' }, { n: 0 }]) assert.equal(selectTransformer({ loadKVA: 380, reserve: 20, ...o }).ok, false, JSON.stringify(o));
  const A = { name: 'A', Sr: 400, P0: 0.4, Pk: 4, price: 1000 }, p = { years: 20, rate: 8, price: 2, T: 8760, LLF: 0.3, beta: 0.7 };
  for (const o of [{ P0: '' }, { Pk: '' }, { price: '' }, { P0: -1 }, { Sr: 1e12 }]) {
    const r = compareAlternatives([A, { ...A, name: 'B', ...o }], p);
    assert.equal(r.best.name, 'A', JSON.stringify(o)); assert.equal(r.rows[1].ok, false); assert.ok(r.rows[1].error);
  }
  for (const o of [{ years: '' }, { years: 0 }, { rate: '' }, { rate: -5 }, { beta: -1 }, { price: -2 }]) assert.equal(compareAlternatives([A], { ...p, ...o }).best, null, JSON.stringify(o));
});

test('reaktif ceza: boş okuma 0, eksi sınır %20 sayılmaz; aşırı kademe sayısı pencereyi durdurmaz', () => {
  const satir = { period: 'Ocak', Wa: 10000, Wri: 1500, Wrc: 100 };
  const iyi = analyzeReactive({ rows: [satir] }); assert.equal(iyi.periods[0].valid, true); assert.deepEqual(iyi.girdi(t), []);
  // yalnız bir yönün okuması boş: o yön bilinmez ve genel yargı "aşılmadı" olamaz; öbür yöndeki aşım yine aşımdır
  for (const [k, oran] of [['Wri', 'ri'], ['Wrc', 'rc']]) for (const bos of [null, '']) {
    const r = analyzeReactive({ rows: [{ ...satir, [k]: bos }] }); assert.equal(r.periods[0][oran], null); assert.equal(r.totals[oran], null); assert.equal(r.girdi(t).length, 1); assert.equal(reactiveVerdict(r), 'unknown');
    assert.equal(reactiveVerdict(analyzeReactive({ rows: [{ ...satir, Wri: 6000, Wrc: 6000, [k]: bos }] })), 'over');
  }
  for (const o of [{ Wri: -5 }, { Wrc: -5 }, { Wa: null }, { hours: 1e12 }]) {
    const r = analyzeReactive({ rows: [{ ...satir, ...o }] }); assert.equal(r.periods[0].valid, false, JSON.stringify(o)); assert.equal(r.girdi(t).length, 1); assert.equal(r.periods[0].ri, null); assert.equal(r.totals.n, 0); assert.equal(reactiveVerdict(r), 'unknown');
  }
  const L = analyzeReactive({ rows: [satir], table: { limits: { ind: -1, cap: 15 } } }); assert.equal(L.totals.n, 0); assert.match(L.girdi(t)[0], /Sınır endüktif/);
  const S = analyzeReactive({ rows: [{ ...satir, Wri: 6000 }], sizing: { steps: 1e12, margin: -1 } }); assert.ok(S.ind.plan.steps.length <= 100); assert.equal(S.girdi(t).length, 2);
});

test('sıra aralığı: olanaksız bitiş saati belleği doldurmaz, boş eğim 0° sayılmaz; eksi kenar payı 0 m olmaz', () => {
  const p = { L: 3.46, tilt: 25, azimuth: 180, lat: 39, from: 10, to: 14 }; assert.equal(shadingPitch(p).ok, true);
  for (const o of [{ to: 1e12 }, { from: -1e12 }, { to: null }, { from: '' }, { tilt: null }]) assert.equal(shadingPitch({ ...p, ...o }).ok, false, JSON.stringify(o));
  const y = { boundary: [[0, 0], [30, 0], [30, 20], [0, 20]], module: { length: 1.7, width: 1.1 }, lat: 39, setback: 1 };
  const T = layoutArray(y); assert.ok(T.ok, T.errors?.join());
  for (const o of [{ setback: -1 }, { minAisle: -1 }, { nCols: 1e12 }, { gapX: '' }]) assert.equal(layoutArray({ ...y, ...o }).ok, false, JSON.stringify(o));
});

test('DC ve ark: mΩ / mm birim hatası ya da eksi kesme kapasitesi sonucu yumuşatmaz', () => {
  const dc = (f) => { const s = defaultState(); f(s); return runShortCircuit(s).issues.filter((i) => i.code === 'DC.SC.INPUT').map((i) => i.text).join(); };
  assert.equal(dc((s) => { s.sc.Icu_kA = 50; }), '');
  for (const [f, ad] of [[(s) => { s.sc.Icu_kA = -5; }, /kesme kapasitesi/], [(s) => { s.sc.sources[0].Ri_mOhm = 1e6; }, /iç direnci/], [(s) => { s.sc.sources[1].c = 0; }, /çarpanı c/], [(s) => { s.sc.sources[1].SkQ_MVA = -1; }, /S"kQ/]]) assert.match(dc(f), ad);
  // kip değişince gizlenen alan hesabı durdurmaz: Z doğrudan girilince şebeke / trafo alanları kullanılmaz
  assert.equal(dc((s) => { Object.assign(s.sc.sources[1], { zMode: 'direct', RN_ohm: 0.01, XN_ohm: 0.05, SkQ_MVA: -1, uk_pct: -1 }); }), '');
  const ark = { Vsys_V: 220, Ibf_kA: 10, T_s: 0.5, D_mm: 455 }; assert.equal(dcDoan(ark).ok, true); assert.equal(dcDoan({ ...ark, D_mm: 455000 }).ok, false);
  const bara = (o) => runArcStudy({ state: { settings: { ...o.S }, buses: { 'M:1': { name: 'E', on: true, Un_V: 400, Ibf_kA: 25, prot: { src: 'manual', t_s: 0.2 }, ...o.b } } } });
  assert.ok(bara({}).buses[0].worst);
  for (const o of [{ S: { thresholdCal: '' } }, { S: { thresholdCal: -1 } }, { S: { capT: true, capT_s: '' } }, { b: { Un_V: 1e12 } }]) { const r = bara(o); assert.equal(r.buses[0].worst, null, JSON.stringify(o)); assert.ok(r.issues.some((i) => i.code === 'ARC.GIRDI' && i.severity === 'unchecked')); }
});

test('pano ısıl: boş ortam sıcaklığı 35 °C, eksi iletken boyu 0 m sayılmaz; kapalı havalandırmanın alanı sorulmaz', () => {
  const st = { src: 'manual', Pmanual: 50, W: 600, H: 800, D: 250 }; assert.equal(thermalAnalysis(null, null, { ...st }).r.okDev, true);
  for (const o of [{ Ta: '' }, { Tlim: '' }, { Tlim: 1e12 }, { kManual: -1 }, { AeManual: 1e12 }, { Pmanual: -5 }, { vent: true, inlet: '' }]) { const r = thermalAnalysis(null, null, { ...st, ...o }); assert.equal(r.ok, false, JSON.stringify(o)); assert.equal(r.errors.length, 1); }
  assert.equal(thermalAnalysis(null, null, { ...st, vent: false, inlet: -5, outlet: '' }).ok, true);
});

test('patlayıcı bölge tahmini ve GES: boşaltılan alan varsayılana dönmez', () => {
  const j = { d_mm: 1, p_barg: 5, lfl_pct: 4.4, rd: 1.5, k: 0.25, C0: 1, gamma: 1.3 }; assert.equal(estimateJetExtent(j).ok, true);
  for (const k of Object.keys(j)) for (const v of ['', -1, 1e12]) assert.equal(estimateJetExtent({ ...j, [k]: v }).ok, false, `${k} = ${v}`);
  const D = (o = {}, c = {}) => ({ id: 'x', module: { ...MOD }, inverter: { ...INV }, site: { ...SITE }, config: { ns: 18, np: 1, nInv: 1, ...c }, ...o });
  assert.equal(checkDesign(D()).ok, true);
  for (const d of [D({ parallelGroup: -1 }), D({}, { mpptsUsed: 0 }), D({ opts: { dcacMin: -1 } })]) assert.equal(checkDesign(d).ok, null);
  const kod = (c, k) => analyzePvElec(D(), c).checks.filter((x) => x.code === k && x.ok === null).map((x) => x.message).join();
  assert.match(kod({ spd: { UwInv: -1 } }, 'PVE.SPD.UP'), /Evirici DC Uw/); assert.match(kod({ fuse: { In: -1 } }, 'PVE.FUSE.WIN'), /Sigorta In/);
  assert.match(kod({ ac: { U: 1e6 } }, 'PVE.AC.CABLE'), /olanaksız/); assert.match(kod({ ac: { connection: 'OG', trafo_kVA: -1 } }, 'PVE.AC.TRAFO'), /Trafo gücü/);
  assert.equal(kod({ ac: { connection: 'AG', trafo_kVA: -1 } }, 'PVE.AC.TRAFO'), ''); // gizli alan
});

test('Hesap sekmesi: eksi güzergâh payı seçimden alınan boyu kısaltmaz', async () => {
  const { CadDocument } = await import('../src/document.js');
  const doc = new CadDocument(), [id] = doc.addEntities('h', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 100000, y: 0 } }]);
  const H = setup([], doc); H.editor.sel.add(id); showCalcKind('vd'); await settle();
  const kok = document.querySelector('#tab-calc'), ins = kok.querySelectorAll('input'), al = kok.querySelectorAll('button').find((b) => /Seçimden/.test(b.textContent));
  const L = ins[4], pay = ins[5]; assert.equal(pay.value, '0');
  al.click(); const boy = L.value; assert.ok(+boy > 0);
  for (const v of ['-50', '']) { pay.value = v; pay.fire('input'); al.click(); assert.equal(L.value, boy, v); }
  assert.equal(H.bad.length, 2); assert.match(H.bad[0], /Güzergâh payı/);
  // pay kutudaki boya yazılmaz, hesapta bir kez eklenir: kullanılan boy sonuç satırındadır
  pay.value = '10'; pay.fire('input'); al.click(); assert.equal(L.value, boy);
  const kullanilan = /L {2}= ([\d.,]+) m \(güzergâh payı %10 dahil\)/.exec(kok.querySelector('.result').textContent)[1];
  assert.ok(Math.abs(+kullanilan.replaceAll('.', '').replace(',', '.') - 1.1 * +boy) < 0.02);
});

test('GES verimi, dış alan ve ışık kirliliği: olanaksız model girdisiyle hesap yapılmaz, alanın adı yazılır', async () => {
  const { buildInputs, yieldStore } = await import('../src/ext/pvyield.js'), { cmdOutdoor, cmdObtrusive } = await import('../src/ext/outdoor.js');
  const { packWeather } = await import('../src/pv/weather.js'), { CadDocument } = await import('../src/document.js');
  const n = 24, dolu = (v) => new Float64Array(n).fill(v);
  const doc = new CadDocument(), [id] = doc.addEntities('a', [{ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [[0, 0], [9000, 0], [9000, 9000], [0, 9000]].map(([x, y]) => ({ x, y })) }]);
  const H = setup([], doc);
  H.project().ext = { pvweather: { v: 1, sets: [{ id: 'k', name: 'K', horizon: null, data: packWeather({ source: 'csv', meta: { lat: 39, lon: 32, tz: 3, name: 'K' }, n, stepMin: 60, stamp: 'start', t: Float64Array.from({ length: n }, (_, i) => Date.UTC(2023, 5, 1) + i * 36e5), ghi: dolu(100), dni: dolu(NaN), dhi: dolu(NaN), tAir: dolu(14), ws: dolu(2), warnings: [] }) }], cur: 'k', seq: 1 } };
  const s = yieldStore(); s.source = 'simple'; Object.assign(s.simple, { Pdc_kWp: 10, Pac_kW: 8 }); assert.ok(buildInputs(s));
  for (const [o, k, v, ad] of [[s.temp, 'u0', null, /U0/], [s.temp, 'u0', -1, /U0/], [s.dc, 'gamma', -0.35, /γ/], [s.inv, 'nightLoss_W', -5, /Gece/], [s.simple, 'Pac_kW', '', /AC güç/], [s.losses, 'year', 0, /yılı/]]) {
    const eski = o[k]; o[k] = v; assert.throws(() => buildInputs(s), ad, `${k} = ${v}`); o[k] = eski;
  }
  s.temp.model = 'noct'; s.temp.u0 = -1; assert.ok(buildInputs(s)); // seçili olmayan modelin alanı hesabı durdurmaz
  for (const [o, ad] of [[{ Em: -5 }, /Em/], [{ spacing: -1 }, /Izgara/], [{ slope: '' }, /eğim/], [{ rho: 20 }, /yansıtması/]]) assert.throws(() => cmdOutdoor(H.editor, [id], o), ad, JSON.stringify(o));
  assert.throws(() => cmdObtrusive(H.editor, [], { z0: '' }), /Pencere alt/);
});
