// Dış inceleme (gpt-pv) bulguları: GESDC, GESSLD, GESYERLES, GESVERIM ve STRING'de yanlış "uygun", yanlış sayım ve eskiyen şema.
// Tasarım A: örnek 550 W modül + 50 kW evirici, 4 MPPT, 14 × 2 → 112 modül, 8 string.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import KAT from '../data/catalog/generic/pv-ornek.json' with { type: 'json' };
import { analyzePvElec } from '../src/pv/elecdesign.js';
import { buildPvSld } from '../src/pv/sld.js';
import { checkDesign, stringOptions } from '../src/pv/strings.js';
import { packWeather } from '../src/pv/weather.js';
import { trReportModel } from '../src/pv/trreport.js';
import * as Y from '../src/ext/pvlayout.js';
import { elecCfg, elecResult, placeSld, sldStale } from '../src/ext/pvelec.js';
import { yieldStore, buildInputs, runProjectYield, yieldStale, reportSection } from '../src/ext/pvyield.js';

const pv = (id) => structuredClone(KAT.items.find((r) => r.id === id).pv);
const M550 = pv('gen-pv-mod-ornek-550'), M400 = pv('gen-pv-mod-ornek-400'), I50 = pv('gen-pv-inv-ornek-50k'), I10 = pv('gen-pv-inv-ornek-10k');
const A = (o = {}) => ({ id: 'fv-1', name: 'A', module: { ...M550 }, inverter: { ...I50, ...o.inverter }, site: { Tmin: -10, TambMax: 40 }, config: { ns: 14, np: 2, nInv: 1, ...o.config }, ...o.d });
const elek = (d, cfg = {}, project = {}) => analyzePvElec(d, cfg, { sit: { lps: false }, project });
const kod = (r, c) => r.checks.filter((k) => k.code === c);
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);

const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; }
const metin = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(metin).join(''));

function iklim({ saat = 0, ek = {} } = {}) {
  const n = 8760, t = Float64Array.from({ length: n }, (_, i) => Date.UTC(2023, 0, 1, saat - 3) + i * 3600000 + 1800000), dolu = (v) => new Float64Array(n).fill(v), gun = (v) => Float64Array.from({ length: n }, (_, i) => (i % 24 === 12 ? v : 0));
  return packWeather({ source: 'csv', meta: { lat: 39, lon: 30, tz: 3, elev: 900, name: 'K' }, n, stepMin: 60, stamp: 'start', t, ghi: gun(700), dni: gun(700), dhi: gun(100), tAir: dolu(20), ws: dolu(1), warnings: [], ...ek });
}
const YIL = iklim();
/** Belge + proje; çatı: seçilen kapalı çizgilerden yerleşim */
function kur(design = A()) {
  const doc = new CadDocument(), toasts = [];
  const project = { list: [], cur: 0, ext: { pvstrings: { v: 1, designs: [design], cur: design.id }, pvweather: { v: 1, sets: [{ id: 'w1', name: 'W1', data: YIL, horizon: null }], cur: 'w1', seq: 1, plane: { tilt: 25, surfAz: 180, model: 'perez', albedo: 0.2, iam: 'ashrae' } } } };
  const app = { message() {} };
  const ed = { doc, sel: new Set(), app, run(n) { return registry.actions[registry.commands[n]]?.(this, app); } };
  const H = { app, editor: ed, renderer: { request() {} }, doc, modelDoc: doc, h: node, $: () => null, toast: (m) => toasts.push(m), fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), renderLayers() {}, project: () => project, saveProject() {}, unitMm: () => 1000,
    openDlg: (b) => { const f = node('form'); b(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  setHost(H);
  const ciz = (...ents) => doc.addEntities('x', ents).map((id) => doc.items.get(id).e);
  const cati = (x, y, w, h, prm = {}, ek = []) => {
    const L = Y.newLayout(Y.geomFromEntities(ciz(dikdortgen(x, y, w, h), ...ek), doc.blocks));
    Object.assign(L.prm, { nCols: 14, nRows: 1, tilt: 0, pitchMode: 'manual', pitch: 3, setback: 0, gapX: 0, tableGap: 0, clearance: 0.5, align: 'start', optimize: false }, prm);
    Object.assign(L.module, { length: 2.278, width: 1.134, sample: false });
    return L;
  };
  return { H, ed, doc, project, design, toasts, ciz, cati, sil: (fn) => { const id = doc.order.find((i) => fn(doc.items.get(i).e)); doc.commit('sil', [{ id, before: structuredClone(doc.items.get(id).e), after: null }]); return id; } };
}
const dikdortgen = (x, y, w, h, flag = 1) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag, constantWidth: 0, vertices: [[x, y], [x + w, y], [x + w, y + h], [x, y + h], ...(flag ? [] : [[x, y]])].map(([a, b]) => ({ x: a, y: b, bulge: 0 })) });
const elips = (cx, cy, a, b) => ({ type: 'ELLIPSE', layer: '0', colorIndex: 256, center: { x: cx, y: cy, z: 0 }, majorAxisEndPoint: { x: a, y: 0, z: 0 }, axisRatio: b / a, startAngle: 0, endAngle: 2 * Math.PI });

// ---------------- GESSLD ----------------
/** Hat uçları ve T birleşmeleriyle bağlı hat kümeleri */
function kumeler(L) {
  const p = L.map((_, i) => i), kok = (i) => (p[i] === i ? i : (p[i] = kok(p[i]))), uc = (l) => [l.startPoint, l.endPoint];
  const uzerinde = (q, l) => { const [a, b] = uc(l), d = Math.hypot(b.x - a.x, b.y - a.y); return Math.abs(Math.hypot(q.x - a.x, q.y - a.y) + Math.hypot(q.x - b.x, q.y - b.y) - d) < 1e-9; };
  L.forEach((a, i) => L.forEach((b, j) => { if (i < j && (uc(a).some((q) => uzerinde(q, b)) || uc(b).some((q) => uzerinde(q, a)))) p[kok(i)] = kok(j); }));
  return (i) => kok(i);
}
test('GESSLD: MPPT kolları ortak iletkende birleşmez, her biri evirici gövdesinde kendi girişinde biter', () => {
  const { ents } = buildPvSld(elek(A()), { s: 10 }), L = ents.filter((e) => e.type === 'LINE'), kok = kumeler(L);
  const sw = ents.filter((e) => e.name === 'VC_FV_DC_AYIRICI').map((e) => e.insertionPoint);
  assert.equal(sw.length, 4);
  const alt = sw.map((q) => L.findIndex((l) => l.startPoint.x === q.x && Math.abs(l.startPoint.y - (q.y - 5)) < 1e-9));
  assert.ok(alt.every((i) => i >= 0)); assert.equal(new Set(alt.map(kok)).size, 4, 'dört bağımsız giriş');
  assert.equal(new Set(alt.map((i) => L[i].endPoint.x)).size, 4);
  // tek MPPT: doğrudan evirici ucuna
  const tek = buildPvSld(elek(A({ config: { ns: 14, np: 2, mpptsUsed: 1, nInv: 1 } })), { s: 10 }).ents, inv = tek.find((e) => e.name === 'VC_FV_EVIRICI').insertionPoint;
  assert.ok(tek.some((e) => e.type === 'LINE' && e.endPoint.x === inv.x && Math.abs(e.endPoint.y - (inv.y + 5)) < 1e-9)); assert.ok(!tek.some((e) => e.type === 'LWPOLYLINE'));
});

test('GESSLD: evirici AC parafudru çıkış kesicisinden önce, evirici uçlarında; toprağı baradan uzak', () => {
  const { ents } = buildPvSld(elek(A({ config: { nInv: 2 } }), { ac: { spdInv: { type: '2' } } }), { s: 10 });
  const inv = ents.filter((e) => e.name === 'VC_FV_EVIRICI'), brk = ents.filter((e) => e.name === 'VC_MCB');
  const bara = ents.filter((e) => e.type === 'LINE' && e.startPoint.y === e.endPoint.y && e.endPoint.x - e.startPoint.x > 100)[0];
  for (const e of inv) {
    const { x, y } = e.insertionPoint, k = brk.find((b) => b.insertionPoint.x === x).insertionPoint;
    const kol = ents.find((l) => l.type === 'LINE' && l.startPoint.x === x && Math.abs(l.endPoint.x - (x - 11)) < 1e-9 && l.startPoint.y > bara.startPoint.y);
    assert.ok(kol.startPoint.y < y - 5 && kol.startPoint.y > k.y + 5, 'evirici ile kesici arasında');
    const toprak = ents.find((q) => q.name === 'VC_TOPRAKLAMA' && Math.abs(q.insertionPoint.x - (x - 11)) < 1e-9 && q.insertionPoint.y > bara.startPoint.y);
    assert.ok(toprak.insertionPoint.y - 2.4 > bara.startPoint.y + 5);
  }
});

test('GESSLD: silinen sembol, hat ya da yinelenen yazı eskimiş şema sayılır; tam kopya sayılmaz', () => {
  const k = kur(), stale = () => sldStale(elecResult(k.design));
  placeSld([0, 0], 10, k.design); assert.equal(stale(), false);
  for (const f of [(e) => e.name === 'VC_MCB', (e) => e.type === 'LINE' && e.pvSld, (e) => e.type === 'TEXT' && /^DC SPD Tip/.test(e.text), (e) => e.type === 'LWPOLYLINE' && e.pvSld]) {
    k.sil(f); assert.equal(stale(), true); k.doc.undo(); assert.equal(stale(), false);
  }
  placeSld([500, 0], 10, k.design); assert.equal(stale(), false, 'iki tam şema');
  k.sil((e) => e.name === 'VC_MCB'); assert.equal(stale(), true);
});

test('GESSLD başlığı ve verim: anma ve en büyük AC gücü karışmaz', () => {
  const r = elek(A()), t = buildPvSld(r, { s: 10 }).ents.filter((e) => e.type === 'TEXT').map((e) => e.text);
  assert.ok(t.some((x) => /61,6 kWp DC \/ 50 kW AC/.test(x)), t.join('\n'));
  // 55 kW çıkışta kayıp GESDC'deki kayıptır: k·(P/Panma)·P = kayıp
  near((r.ac.lossPct / 100) * (55000 / 50000) * 55000, r.ac.loss);
});

// ---------------- GESDC ----------------
test('GESDC: AC kablosu yazılan tipin yalıtımıyla denetlenir (NYY PVC 17,5 A < 20 A); tablosu olmayan tip kontrol edilemedi', () => {
  const d = { ...A(), module: { ...M400 }, inverter: { ...I10 }, config: { ns: 14, np: 1, nInv: 1 } }, ac = (cableType, S = 1.5) => elek(d, { ac: { cableType, S, L: 20, vdLimit: 3 } });
  const nyy = ac('NYY'), n2 = ac('N2XH');
  assert.equal(nyy.ac.In, 20); near(nyy.ac.iz.IzC, 17.5); assert.equal(kod(nyy, 'PVE.AC.CABLE')[0].ok, false); assert.equal(nyy.ok, false);
  near(n2.ac.iz.IzC, 22); assert.equal(kod(n2, 'PVE.AC.CABLE')[0].ok, true);
  assert.ok(ac('NYY', 4).ac.theta <= 70); assert.equal(ac('NYY', null).ac.S, 2.5, 'otomatik kesit PVC tablosundan');
  for (const tip of ['NAYY', 'NA2XY', 'H07RN-F']) for (const S of [16, null]) {
    const r = ac(tip, S);
    for (const c of ['PVE.AC.CABLE', 'PVE.AC.VD']) { assert.equal(kod(r, c)[0].ok, null, `${tip} ${c}`); assert.match(kod(r, c)[0].message, /tablosu yok/); }
    assert.equal(r.ac.loss, null);
  }
});

test('GESDC: tek kutuda elle seçilen alt dizi koruması denetlenir ve şemada yazılır', () => {
  const r = elek(A(), { combiner: 'yes', nSub: 1, main: { L: 20 }, sub: { mode: 'yes', In: 100 } }), k = kod(r, 'PVE.SUB.WIN');
  assert.equal(k.length, 4); assert.ok(k.every((x) => x.ok === false)); assert.equal(r.ok, false);
  assert.ok(buildPvSld(r).ents.some((e) => /alt dizi koruması 100 A/.test(e.text || '')));
  const iyi = elek(A(), { combiner: 'yes', nSub: 1, main: { L: 20 }, sub: { mode: 'yes', In: 50 } });
  assert.ok(kod(iyi, 'PVE.SUB.WIN').every((x) => x.ok === true)); assert.ok(iyi.groups[0].mainCable.iz.IzC >= 50);
  assert.equal(kod(elek(A(), { combiner: 'yes', nSub: 1, main: { L: 20 } }), 'PVE.SUB.WIN').length, 0, 'otomatik: tek kutuda gerekmez');
});

test('GESDC: eşit olmayan kutularda ana DC kaybı her kutunun kendi akımıyla; rapor satırları toplamı tutar', () => {
  const d = A({ inverter: { Imax_mppt_A: 40, Isc_max_mppt_A: 60 }, config: { ns: 9, np: 3 } });
  const r = elek(d, { combiner: 'yes', nSub: 2, fuse: { mode: 'fuse', Un: 1000 }, string: { L: 15 }, main: { L: 20 } });
  assert.deepEqual(r.groups[0].layout.inputs, [2, 1]);
  near(r.totals.loss_W, 682.67, 0.001);
  const satir = trReportModel({ res: r }).sections.find((s) => s.id === 'dckablo').blocks.find((b) => b.t === 'table').rows.map((x) => +x.at(-1));
  assert.ok(Math.abs(satir.reduce((a, b) => a + b, 0) - r.totals.loss_W) < 5);
});

test('GESDC: çizimden alınan string boyu, birleştirici kutu varsa ana DC boyunu iki kez saymaz', async () => {
  const k = kur(), L = k.cati(0, 0, 128, 3); Object.assign(L.cab, { riser: 0, slack: 0 }); L.targets = [[63, 1.139]];
  assert.ok(Y.placeLayout(k.doc, L, 1).ok); near(L.last.strings.longest, 63.441, 1e-3);
  const c = elecCfg('fv-1'), al = async () => { await k.ed.run('GESDC'); find(k.H.dlg, (n) => n.attrs?.['data-pve'] === 'run-take').attrs.onclick(); return elecResult(k.design); };
  Object.assign(c, { combiner: 'yes', nSub: 1 }); c.main.L = 20;
  const r = await al(); assert.equal(c.string.L, 44); near(r.totals.strLen_m, 704); assert.ok(!kod(r, 'PVE.STR.LEN').length);
  c.combiner = 'none'; await al(); assert.equal(c.string.L, 64);
  // düğme penceredeki güncel ana DC boyunu izler
  c.combiner = 'yes'; await k.ed.run('GESDC'); const giris = find(k.H.dlg, (n) => n.attrs?.['data-k'] === 'L' && n.attrs.value === '20' && n.attrs.min === '0');
  giris.attrs.oninput({ target: { value: '30' } }); find(k.H.dlg, (n) => n.attrs?.['data-pve'] === 'run-take').attrs.onclick(); assert.equal(c.string.L, 34);
});

// ---------------- GESYERLES ----------------
test('GESYERLES: tam elips ve uçları birleşen açık çizgi engeldir; yarım elips yol kalır', () => {
  for (const bosluk of [elips(10, 10, 5, 4), dikdortgen(6, 6, 8, 8, 0)]) {
    const k = kur(), L = k.cati(0, 0, 20, 20, { nCols: 1 }, [bosluk]);
    assert.equal(L.geom.obstacles.length, 1); assert.equal(L.geom.paths.length, 0);
    const ic = (c) => (bosluk.type === 'ELLIPSE' ? ((c[0] - 10) / 5) ** 2 + ((c[1] - 10) / 4) ** 2 < 1 : c[0] > 6 && c[0] < 14 && c[1] > 6 && c[1] < 14);
    const mod = Y.computeLayout(L, 1).layout.modules; assert.ok(mod.length); assert.ok(!mod.some((m) => ic(m.center)));
    // eski kayıt aynı nesneyi yol saymıştı
    L.geom.paths = [{ pts: L.geom.obstacles[0], width: null }]; L.geom.src.p = L.geom.src.o; L.geom.obstacles = []; L.geom.src.o = [];
    const g = Y.liveGeom(L); assert.equal(g.obstacles.length, 1); assert.equal(g.paths.length, 0);
  }
  assert.ok(Y.geomFromEntities([elips(0, 0, 20, 10)]), 'elips çatı sınırı olur');
  assert.equal(Y.geomFromEntities([dikdortgen(0, 0, 20, 20), { ...elips(10, 10, 5, 4), endAngle: Math.PI }]).paths.length, 1);
});

test('GESYERLES: iki çatı aynı tasarımın farklı stringlerini alır; eski yinelenen adlar verimde söylenir', () => {
  const k = kur(), a = k.cati(0, 0, 16, 3), b = k.cati(0, 20, 112, 3);
  assert.ok(Y.placeLayout(k.doc, a, 1).ok); assert.ok(Y.placeLayout(k.doc, b, 1).ok);
  const adlar = (L) => [...(Y.drawnModules(k.doc).get(L.id)?.str.keys() || [])];
  assert.equal(adlar(a).length, 1); assert.equal(adlar(b).length, 7); assert.equal(new Set([...adlar(a), ...adlar(b)]).size, 8);
  assert.equal(Y.layoutGap('fv-1'), null); assert.equal(Y.layoutStale(a), ''); assert.equal(Y.layoutStale(b), '');
  const once = adlar(a); assert.ok(Y.placeLayout(k.doc, a, 1).ok); assert.deepEqual(adlar(a), once, 'yeniden yerleştirme adı korur');
  // önceki sürümde ikinci çatı da E1.M1.S1'den başlıyordu
  const son = adlar(b).at(-1); for (const it of k.doc.items.values()) if (it.e.pvLayout === b.id && it.e.pvString === son) it.e.pvString = once[0];
  const g = Y.layoutGap('fv-1'); assert.equal(g.have, g.need); assert.deepEqual(g.dup, once); assert.deepEqual(g.miss, [son]);
  assert.ok(runProjectYield(yieldStore()).res.warnings.some((w) => w.includes(son) && /yinelenen/.test(w)));
  assert.ok(Y.placeLayout(k.doc, b, 1).ok); assert.equal(Y.layoutGap('fv-1'), null, 'yeniden yerleştirince düzelir');
});

test('GESYERLES: kesintisiz blok sınırını tek masa aşıyorsa yerleştirilmez (sıra boyunca ve derinlikte)', () => {
  const k = kur(), L = k.cati(0, 0, 40, 5, { nCols: 10, gapX: 0.02, fireRun: 10, fireWidth: 1.2 });
  const r = Y.placeLayout(k.doc, L, 1); assert.equal(r.ok, false); assert.match(r.errors.join(), /blok sınırını/);
  L.prm.nCols = 8; const m = Y.computeLayout(L, 1).layout; assert.ok(m.ok && m.tables.every((x) => x.w <= 10));
  L.prm.nCols = 2; L.prm.nRows = 5; assert.equal(Y.computeLayout(L, 1).layout.ok, false, 'derinlik 11,4 m');
  // geçit genişliği masa aralığını daraltmaz
  Object.assign(L.prm, { nCols: 4, nRows: 1, tableGap: 0.5, fireWidth: 0.1 });
  const t = Y.computeLayout(L, 1).layout.tables; for (let i = 1; i < t.length; i++) assert.ok(t[i].row !== t[i - 1].row || t[i].u0 - t[i - 1].u0 - t[i - 1].w >= 0.5 - 1e-9);
});

test('GESYERLES: çizimden silinen sınırla yerleştirilmez, eski yerleşim güncel sayılmaz', () => {
  const k = kur(), L = k.cati(0, 0, 128, 3); assert.ok(Y.placeLayout(k.doc, L, 1).ok); assert.equal(Y.layoutStale(L), '');
  k.sil((e) => e.uid === L.geom.src.b); const n = k.doc.items.size;
  assert.match(Y.layoutStale(L), /çatı sınırı/);
  const r = Y.placeLayout(k.doc, L, 1); assert.equal(r.ok, false); assert.match(r.errors.join(), /çizimden silinmiş/); assert.equal(k.doc.items.size, n);
  k.doc.undo(); assert.equal(Y.layoutStale(L), ''); assert.ok(Y.placeLayout(k.doc, L, 1).ok);
});

// ---------------- GESVERIM ----------------
test('GESVERIM: çizimden silinen modül metrajdaki gibi sayılır', () => {
  const k = kur(), L = k.cati(0, 0, 128, 3); assert.ok(Y.placeLayout(k.doc, L, 1).ok); assert.equal(Y.layoutGap('fv-1'), null);
  k.sil((e) => e.name === Y.MOD_BLOCK);
  assert.equal(Y.pvBoq(k.doc).rows[0].qty, 111);
  assert.ok(runProjectYield(yieldStore()).res.warnings.some((w) => /111 modül/.test(w) && /112 modül/.test(w)));
});

test('GESVERIM: zaman damgası, albedo ya da boş adım değişince sonuç eskir; eski iz "denetlenemedi" yazılır', () => {
  const k = kur(), s = yieldStore(), set = k.project.ext.pvweather.sets[0], E = runProjectYield(s).res.annual.E_grid, fp = s.lastSummary.fp;
  assert.equal(yieldStale(fp), false);
  set.data = iklim({ saat: 6 }); assert.equal(yieldStale(fp), true); assert.ok(runProjectYield(s).res.annual.E_grid < E / 2);
  const n = 8760, bosluklu = new Float64Array(n).fill(20); bosluklu[5] = NaN;
  for (const ek of [{ albedo: new Float64Array(n).fill(0.6) }, { pressure: new Float64Array(n).fill(850) }, { tAir: bosluklu }]) { set.data = iklim({ ek }); assert.equal(yieldStale(fp), true, Object.keys(ek)[0]); }
  set.data = YIL; assert.equal(yieldStale(fp), false);
  const yaz = () => { const o = []; reportSection({ heading() {}, kv() {}, para: (x) => o.push(x) }); return o.join('\n'); };
  s.lastSummary.fp = 'eskiiz'; assert.match(yaz(), /Eski sürümle/); assert.doesNotMatch(yaz(), /BAYAT/);
});

test('GESVERIM: silinen yerleşimin yerine başkası, başka tasarımın yerleşimi ya da gizli varsayılan kullanılmaz', async () => {
  const k = kur(), a = k.cati(0, 0, 128, 3, { tilt: 10, azimuth: 180 }), b = k.cati(0, 20, 128, 3, { tilt: 50, azimuth: 90 }), s = yieldStore();
  s.planeFrom = 'layout'; s.layoutId = b.id; assert.equal(buildInputs(s).cfg.plane.tilt, 50);
  Y.pvlStore().layouts.splice(1, 1);
  assert.throws(() => buildInputs(s), /yerleşimi projede yok/);
  s.planeFrom = 'weather'; s.losses.shadingOn = true; await k.ed.run('GESVERIM');
  const sec = find(k.H.dlg, (n) => n.attrs?.['data-k'] === 'layoutId'); assert.match(metin(sec), /projede yok/); sec.attrs.onchange({ target: { value: '' } });
  assert.equal(buildInputs(s).cfg.losses.shading.L > 0, true);
  a.strings.designId = 'fv-9'; const I = buildInputs(s); assert.equal(I.cfg.losses.shading.L, null); assert.equal(runProjectYield(s).res.complete, false);
});

test('GESVERIM: hiç sırası olmayan yerleşimden 10 sıralık gölge üretilmez', () => {
  const k = kur(); k.cati(0, 0, 40, 40, { setback: 30 }); const s = yieldStore(); s.losses.shadingOn = true;
  const r = runProjectYield(s).res; assert.equal(r.complete, false); assert.match(r.missing.join(), /gölge/); assert.ok(!r.notes.some((n) => /10 sıra/.test(n)));
});

test('GESVERIM: bilinmeyen GESDC kablo kaybı sonucu tamamlanmış saydırmaz; elle değer girilince tamamlanır', () => {
  const k = kur(), s = yieldStore(), c = elecCfg('fv-1'); c.ac.L = 100;
  const r1 = runProjectYield(s).res; assert.equal(r1.complete, true); near(r1.meta.losses.acWiring_pct, elecResult(k.design).ac.lossPct);
  c.ac.L = null; const r2 = runProjectYield(s).res; assert.equal(r2.complete, false); assert.match(r2.missing.join(), /AC kablo kaybı/); assert.equal(s.lastSummary.complete, false);
  s.losses.acFromElec = false; assert.equal(runProjectYield(s).res.complete, true);
  c.string.L = null; assert.match(runProjectYield(s).res.missing.join(), /DC kablo kaybı/);
  // GESDC hesabı hiç kurulamıyorsa yalnız ondan alınan kayıp bilinmez; elle girilen AC kaybı geçerlidir
  Object.defineProperty(k.project.ext, 'pvelec', { get() { throw new Error('bozuk'); } });
  assert.deepEqual(buildInputs(s).info.unknown, ['DC kablo kaybı (GESDC)']);
});

// ---------------- STRING ----------------
test('STRING: öneri, ortak bara ve sigorta ayarıyla değerlendirilir; "uygun" öneri uygulanınca da uygundur', () => {
  const d = A(), o = stringOptions(d.module, d.inverter, d.site, {}, { max: 12, stringFuse: false, parallelGroup: 4 }).options;
  assert.ok(o.length && o.every((x) => x.status !== 'ok' && x.warnings.includes('string sigortası gerekli')));
  for (const [stringFuse, parallelGroup] of [[false, null], [true, 4], [false, 2]]) for (const x of stringOptions(d.module, d.inverter, d.site, {}, { max: 12, stringFuse, parallelGroup }).options.filter((q) => q.status === 'ok')) {
    const r = checkDesign({ ...d, stringFuse, parallelGroup, config: { ns: x.ns, np: x.np, mpptsUsed: x.mpptsUsed, nInv: 1 } });
    assert.notEqual(r.ok, false, `${x.ns} × ${x.np} × ${x.mpptsUsed}`);
  }
});

test('STRING: Np = 0 olan MPPT kullanılmış sayılmaz; evirici girişlerinin dışındaki satır yine hatadır', () => {
  const m = (...np) => checkDesign(A({ config: { ns: 14, np: null, mppts: np.map((n) => ({ ns: 14, np: n })) } })).checks.find((c) => c.code === 'PV.MPPT');
  assert.equal(m(2, 0, 0, 0).value, 1); assert.match(m(2, 0, 0, 0).message, /sayısı 1,/); assert.equal(m(2, 0, 0, 0).ok, true);
  assert.equal(m(2, 0, 0, 0, 0).ok, true); assert.equal(m(0, 0, 0, 0, 2).ok, false);
});

// ---------------- bağımsız denetim ----------------
test('GESVERIM: düzlem yerleşimden istenmiş ama alınamıyorsa pencerede görünmeyen eğim tamamlanmış sonuç vermez', () => {
  const k = kur(), s = yieldStore(); s.planeFrom = 'layout';
  assert.match(runProjectYield(s).res.missing.join(), /GES yerleşimi/, 'yerleşim yok');
  const L = k.cati(0, 0, 128, 3, { tilt: 10 }); assert.equal(runProjectYield(s).res.complete, true); assert.equal(buildInputs(s).cfg.plane.tilt, 10);
  L.prm.tilt = null; assert.equal(runProjectYield(s).res.complete, false, 'eğim boş');
  L.prm.tilt = 10; L.strings.designId = 'fv-9'; assert.equal(runProjectYield(s).res.complete, false, 'yalnız başka tasarımın yerleşimi var');
});

test('GESDC ve GESVERIM: NAY2Y alüminyumdur; AC kaybının bilinmeme nedeni kablo tipi olarak yazılır', () => {
  const k = kur(), s = yieldStore(), c = elecCfg('fv-1'); Object.assign(c.ac, { cableType: 'NAY2Y-J', S: 95, L: 100 });
  assert.equal(kod(elecResult(k.design), 'PVE.AC.CABLE')[0].ok, null);
  const r = runProjectYield(s).res; assert.equal(r.complete, false); assert.ok(r.notes.some((n) => /NAY2Y-J için akım taşıma tablosu yok/.test(n))); assert.ok(!r.notes.some((n) => /AC kablo uzunluğu/.test(n)));
});

test('STRING: tek string önerisi seri sigorta değeri olmadan da denetlenmiştir (ters akım yok)', () => {
  const d = A({ inverter: { Pac_nom_W: 30000, Pac_max_W: 30000 } }); delete d.module.ImaxOCPR_A;
  const o = stringOptions(d.module, d.inverter, d.site, {}, { max: 40, stringFuse: false }).options, eksik = (x) => x.warnings.some((w) => /seri sigorta/.test(w));
  assert.ok(o.some((x) => x.np === 1) && o.some((x) => x.np > 1)); for (const x of o) assert.equal(eksik(x), x.np > 1, `${x.ns} × ${x.np}`);
  assert.ok(stringOptions(d.module, d.inverter, d.site, {}, { max: 40, stringFuse: false, parallelGroup: 4 }).options.every(eksik));
});

test('GESSLD: tek MPPT ve birden çok eviricide AC parafudr yazısı komşu kablo yazısına binmez', () => {
  const T = buildPvSld(elek(A({ config: { nInv: 3, mpptsUsed: 1 } }), { ac: { L: 100 } }), { s: 1 }).ents.filter((e) => e.type === 'TEXT'), y = (re) => T.filter((e) => re.test(e.text)).map((e) => e.startPoint.y);
  const spd = Math.max(...y(/^AC SPD Tip/)), kablo = Math.max(...y(/^N2XH/));
  assert.ok(spd - kablo > 0.2, `${spd} / ${kablo}`);
});
