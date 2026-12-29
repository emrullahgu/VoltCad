// Uçtan uca ofis projesi: aydınlatma (farklı biçimli odalar, LDT / IES armatür, acil, UGR, LENI, sokak) ve çatı GES'i (düz + eğik çatı);
// sonra gerçek projelerdeki değişiklikler. Beklenen sayılar buradaki el bağıntılarıyla bulunur; her değişiklikten sonra aynı değeri
// gösteren yerler (plan yazısı, rapor, metraj, maliyet, verim, GESDC) karşılaştırılır. Pencereler gerçek düğmeleriyle sürülür.
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { ldtText, iesText, G19, C24 } from './photometry-fixtures.js';
import { MOD, INV } from './pvstrings-fixtures.js';
import { setHost, getHost, registry } from '../src/ext-api.js';
import { settleSide } from '../src/sidestate.js';
import { addFile } from '../src/light/phfile.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { projectBoq } from '../src/boq.js';
import { costQuantities } from '../src/boqcost.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { currentModel } from '../src/ext/lightreport.js';
import { cmdLayout, cmdEmergency, docState as laState } from '../src/ext/lightauto.js';
import { cmdRoute } from '../src/ext/emergency.js';
import { addResultZones, addStudyZones, computeLeni, collectLums, energyCheck, store as enStore } from '../src/ext/lightenergy.js';
import { cmdOutdoor } from '../src/ext/outdoor.js';
import { roomSurfaceEntities } from '../src/ext/room.js';
import { getRooms } from '../src/ext-api.js';
import { layoutStale, pvBoq } from '../src/ext/pvlayout.js';
import { elecResult, elecCfg, placeSld } from '../src/ext/pvelec.js';
import { runProjectYield, yieldStore, yieldStale } from '../src/ext/pvyield.js';
const guncel = (rows) => rows.filter((r) => !r.info); // bilgi satırı (String sayısı) malzeme değildir, maliyete girmez
/** Aynı kalemi toplar: METRAJ yerleşim yerleşim, MALIYET kalem kalem yazar */
const topla = (rows) => { const m = new Map(); for (const r of rows) m.set(r.item, (m.get(r.item) || 0) + r.qty); return [...m].map(([k, v]) => [k, +v.toFixed(6)]).sort(); };
import { addWeatherText } from '../src/ext/pvweather.js';

const near = (a, b, rel, msg = '') => assert.ok(Math.abs(a - b) <= Math.max(1e-9, Math.abs(b) * rel), `${msg} ${a} ≈ ${b}`);
// ---- sahte pencere: düğmeler gerçek işlevleri çağırır
const flat = (k) => k.flat(9).filter((x) => x != null && x !== '');
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids: flat(kids), style: {}, value: attrs?.value ?? '', addEventListener() {}, querySelector: () => null, replaceChildren(...k) { this.kids = flat(k); }, append(...k) { this.kids.push(...flat(k)); } });
const all = (n, p, o = []) => { if (n && typeof n === 'object') { if (p(n)) o.push(n); for (const k of n.kids || []) all(k, p, o); } return o; };
const text = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(text).join(' '));

let W, doc, P, dlg, sonHost;
before(() => { try { sonHost = getHost(); } catch { sonHost = null; } });
after(() => { if (sonHost) setHost(sonHost); });
beforeEach(() => {
  W = cizim(); doc = W.doc; doc.units = 5; P = { list: [], ext: {} }; // cm
  host();
});
const host = () => setHost({ ...getHost(), app: W.app, editor: W.ed, renderer: W.app.renderer, get doc() { return doc; }, modelDoc: doc, project: () => P, saveProject() { settleSide(doc); }, /* main.js savePanel gibi */ unitMm: () => 10, toast() {}, renderLayers() {}, h: node,
  fmt: (v, d = 2) => (v == null ? '—' : (+v).toFixed(d)), openDlg: (b) => new Promise((r) => { dlg = node('form'); b(dlg, r, () => {}); }) });
const btn = async (s) => { const b = all(dlg, (n) => n.tag === 'button' && text(n) === s)[0]; assert.ok(b, `düğme yok: ${s}`); b.attrs.onclick(); await new Promise((r) => { setTimeout(r, 1); }); };
const cmd = (name, ids = []) => { W.ed.sel.clear(); for (const i of ids) W.ed.sel.add(i); W.ed.run(name); };
const e = (id) => doc.items.get(id).e;
const ids = (f) => doc.order.filter((id) => f(e(id)));
const ents = (f) => ids(f).map(e);
const pl = (pts, x = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([a, b]) => ({ x: a, y: b, bulge: 0 })), ...x });
const box = (x0, y0, x1, y1, x) => pl([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], x);
/** Elektrik hesap raporunun "Ek hesaplar" bölümleri: düz satırlar */
function rapor(re = null) {
  const o = [], D = { heading: (x) => o.push(`# ${x}`), para: (x) => o.push(x), kv: (r) => o.push(...r.map((q) => q.join(': '))), table: (c, r) => o.push(...r.map((q) => (q.cells || q).join(' | '))), space() {}, ensure() {} };
  for (const s of registry.reportSections) s(D, { issues: [] });
  return re ? o.filter((x) => re.test(x)) : o;
}
const bayat = () => rapor(/^BAYAT/);
const guncelDegil = () => registryPack().rules[0].check(null, { doc, project: P }).map((f) => f.message);
let pack = null;
const registryPack = () => pack;
before(async () => { pack = (await import('../src/rules.js')).getPack('aydinlatma-guncel'); });

// ---- aydınlatma
const I0 = 1200; // cd, Lambert: I = I0·cos γ
const lambert = (k) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? k * Math.cos((g * Math.PI) / 180) : 0))], flux: 4000 });
const tip = (id, name, txt) => P.ext.photometry.types.push({ id, hash: addFile(P.ext.photometry, name, txt), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: '', emitW: '' });
const genel = (x) => x.type === 'INSERT' && x.name === 'VC_ARMATUR_PANEL';
function ofis() {
  P.ext.photometry = { params: { Hm: 2.8, MF: 0.8, wp: 0.85, spacing: 0.5, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  tip('A', 'a.ldt', lambert(300)); tip('B', 'b.ldt', lambert(150));
  tip('C', 'c.ies', iesText({ lm: 4000, v: [0, 30, 60, 90], hz: [0], cd: [[1200, 1039, 600, 0]] }));
  const [oda, L] = doc.addEntities('oda', [box(0, 0, 800, 600, { _room: { n: 'Ofis', H: 2.8, wp: 0.85 } }), pl([[1000, 0], [1600, 0], [1600, 300], [1300, 300], [1300, 600], [1000, 600]], { _room: { n: 'L oda', H: 3.2, wp: 0.85 } })]);
  cmdLayout(W.ed, [oda, L], { place: true, type: 'A', E: 500 });
  return { oda, L };
}
const masa = () => doc.addEntities('görev', [box(100, 100, 700, 500, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'task', o: 'h', z: 0.85, E: 300, U: 0.4, n: 'Masa' } })])[0];
const yuzey = async () => { cmd('YUZEYHESAP'); await btn('Hesapla'); await btn('Çizime yaz ve rapora kaydet'); };
const icinde = (id) => { const v = e(id).vertices, X = v.map((p) => p.x), Y = v.map((p) => p.y); return ids((x) => genel(x) && x.insertionPoint.x > Math.min(...X) && x.insertionPoint.x < Math.max(...X) && x.insertionPoint.y > Math.min(...Y) && x.insertionPoint.y < Math.max(...Y)); };
const foto = async (oda, name) => { cmd('FOTOMETRI', [oda, ...ids((x) => x.type === 'INSERT' && /ARMATUR|ACIL/.test(x.name) && x.insertionPoint.x < 900)]); P.ext.photometry.params.name = name; await btn('Hesapla'); await btn('Çizime yaz ve rapora kaydet'); };

test('ofis: Em, LPD ve LENI el hesabıyla aynı; plan yazısı, rapor ve metraj aynı armatürü gösterir', async () => {
  const { oda } = ofis(); masa(); await yuzey(); await foto(oda, 'Ofis');
  const lum = icinde(oda).map(e), n = lum.length;
  // bağımsız: E = Σ I0·MF·h²/d⁴ (Lambert); 0,1 m aralıklı ortalama
  let s = 0, k = 0;
  for (let x = 1.05; x < 7; x += 0.1) for (let y = 1.05; y < 5; y += 0.1) { k++; for (const q of lum) { const h = q._illum.z - 0.85, d2 = (x - q.insertionPoint.x / 100) ** 2 + (y - q.insertionPoint.y / 100) ** 2 + h * h; s += (I0 * 0.8 * h * h) / (d2 * d2); } }
  const r = LC.currentResults(doc).find((x) => x.name === 'Masa');
  near(r.Em, s / k, 0.03, 'Em'); assert.equal(r.ok, true); assert.deepEqual(bayat(), []); assert.deepEqual(guncelDegil(), []);
  const lpd = enStore().results.at(-1); near(lpd.lpd, (n * 36) / 48, 1e-9, 'LPD');
  assert.ok(ents((x) => x.type === 'MTEXT').some((x) => x.text.includes(`ARMYERLES ${n} × A`) && x.text.includes('9,0 W/m²')), 'plandaki LPD, FOTOMETRİ LPD değeriyle aynı (0,0 değil)');
  addResultZones(); near(computeLeni().LENI, (n * 36 * (2250 + 250)) / 1000 / 48, 1e-9, 'LENI = Pn·(tD + tN)/1000/A');
  assert.equal(projectBoq([], doc).rows.find((x) => /panel/i.test(x.item)).qty, ents(genel).length);
  assert.equal(currentModel().types.find((x) => x.id === 'A').count, ents(genel).length);
});

test('normalde sönük acil armatür genel aydınlatmaya katılmaz: yüzey, FOTOMETRİ, sahne ve armatür gücü', async () => {
  const { oda } = ofis(); masa(); await yuzey(); await foto(oda, 'Ofis');
  const once = LC.currentResults(doc).find((x) => x.name === 'Masa').Em, n = P.ext.photometry.runs[0].nLum;
  const [yol] = doc.addEntities('yol', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: 50, y: 300, z: 0 }, endPoint: { x: 750, y: 300, z: 0 } }]);
  cmdRoute(W.ed, [yol], { width: 1.2, name: 'Koridor' });
  assert.ok(cmdEmergency(W.ed, { place: true }).placed > 0);
  assert.deepEqual(bayat(), [], 'acil armatür eklemek genel sonucu değiştirmez');
  await yuzey(); near(LC.currentResults(doc).find((x) => x.name === 'Masa').Em, once, 1e-12);
  await foto(oda, 'Ofis'); assert.equal(P.ext.photometry.runs[0].nLum, n);
  const acil = ids((x) => x.name === 'VC_ACIL_AYD');
  assert.deepEqual(collectLums(doc, { ids: acil }).map((x) => x.P), acil.map(() => null), 'tipi atanmamış acil armatür genel tipin gücünü almaz');
  // acil düzey raporda çizimin şimdiki durumudur
  assert.match(rapor(/Koridor/)[0], /merkez Emin 1,\d+ lx ✓/);
  doc.deleteIds('sil', acil);
  assert.match(rapor(/Koridor/)[0], /merkez Emin 0(,0+)? lx ✗/); assert.equal(currentModel().emergency.lines.find((x) => /Koridor/.test(x.text)).ok, false);
  W.go('U'); assert.match(rapor(/Koridor/)[0], /merkez Emin 1,\d+ lx ✓/);
});

test('armatür tipi değişir, silinir, geri alınır: yüzey, FOTOMETRİ, LPD, LENI ve plan özeti "uygun" kalmaz', async () => {
  const { oda } = ofis(); masa(); await yuzey(); await foto(oda, 'Ofis'); addResultZones();
  enStore().typeP = { B: 60 };
  assert.match(rapor(/^Masa \|/)[0], /uygun$/);
  doc.modifyIds('tip', icinde(oda), (x) => { x._illum = { ...x._illum, t: 'B' }; });
  assert.match(rapor(/^Masa \|/)[0], /BAYAT$/); assert.match(bayat().join('\n'), /Masa \(armatürler değişti, Em 5\d\d lx → şimdi 2\d\d lx\)/);
  const M = currentModel(); assert.deepEqual(M.rooms.map((R) => [R.name, R.ok, !!R.stale]), [['Ofis', null, true], ['Masa', null, true]]);
  assert.match(computeLeni().issues.join(), /Ofis: BAYAT/); assert.deepEqual(guncelDegil().map((x) => x.split(' — ')[0]), ['YUZEYHESAP', 'FOTOMETRI', 'ARMYERLES']);
  W.go('U'); assert.deepEqual(bayat(), []); assert.equal(currentModel().rooms[1].ok, true); assert.deepEqual(guncelDegil(), []);
  // uzaktaki odanın armatürü değişince Ofis sonucu bayat sayılmaz (değer ‰5'ten az değişir)
  doc.deleteIds('L', [ids((x) => genel(x) && x.insertionPoint.x > 1500)[0]]); assert.deepEqual(bayat(), []); W.go('U');
  doc.deleteIds('sil', icinde(oda)); assert.match(rapor(/^Masa \|/)[0], /BAYAT$/); assert.match(bayat().join('\n'), /Ofis \(armatürler değişti\)/); W.go('U');
  // tipin akısı ya da gücü değişir (çizim aynı)
  P.ext.photometry.types[0].phi = 2000; assert.match(rapor(/^Masa \|/)[0], /BAYAT$/); P.ext.photometry.types[0].phi = '';
  enStore().typeP.A = 50; assert.match(bayat().join('\n'), /armatür gücü 432 W → şimdi 600 W/);
  enStore().lpdUser = { profiller: { X: { ad: 'X', lpd: 100 } } }; enStore().lpdProfile = 'X';
  assert.ok(!energyCheck(doc).some((f) => f.code === 'AYD.LPD' && f.severity === 'warning'));
});

test('duvar taşınır, oda yükselir, bakım faktörü ve gereksinim değişir: eski sonuç ve plan yazısı bildirilir', async () => {
  const { oda } = ofis(); masa();
  const room = getRooms({ doc }).find((r) => r.name === 'Ofis');
  doc.addEntities('yüzey', roomSurfaceEntities(room, 0.01, { ceiling: false, wallSurfaces: false }));
  await yuzey(); await foto(oda, 'Ofis'); assert.deepEqual(bayat(), []);
  doc.modifyIds('duvar', [oda], (x) => { x.vertices[1].x = 1000 - 50; x.vertices[2].x = 1000 - 50; });
  const b = bayat().join('\n'); assert.match(b, /Ofis çalışma düzlemi \(oda sınırı ya da yüksekliği değişti\)/); assert.match(b, /Ofis \(hesap alanı değişti\)/);
  assert.match(rapor(/^Masa \|/)[0], /uygun$/, 'masa ve armatürler yerinde: sonucu geçerli');
  assert.ok(guncelDegil().some((x) => /^ARMYERLES — Ofis/.test(x))); W.go('U'); assert.deepEqual(guncelDegil(), []);
  doc.modifyIds('H', [oda], (x) => { x._room = { ...x._room, H: 4 }; });
  assert.ok(guncelDegil().some((x) => /^ARMYERLES — Ofis: BAYAT, oda yüksekliği/.test(x)));
  cmdLayout(W.ed, [oda], { place: true, type: 'A', E: 500 });
  assert.ok(icinde(oda).every((id) => Math.abs(e(id)._illum.z - 4) < 1e-9)); assert.ok(!guncelDegil().some((x) => /^ARMYERLES/.test(x)));
  assert.match(rapor(/^Masa \|/)[0], /BAYAT$/); await yuzey(); assert.doesNotMatch(rapor(/^Masa \|/)[0], /BAYAT/);
  // MF tek yerde değişir: YUZEYHESAP projenin MF'sini izler
  P.ext.photometry.params.MF = 0.7; assert.match(bayat().join('\n'), /Masa \(bakım faktörü değişti\)/);
  await yuzey(); assert.equal(LC.currentResults(doc).find((x) => x.name === 'Masa').MF, 0.7);
  doc.modifyIds('E', ids((x) => x._calcsurf?.n === 'Masa'), (x) => { x._calcsurf = { ...x._calcsurf, E: 2000 }; });
  assert.match(rapor(/^Masa \|/)[0], /BAYAT$/); await yuzey(); assert.match(rapor(/^Masa \|/)[0], /UYGUN DEĞİL$/);
});

test('UGR, sokak ve sahneden LENI: armatür değişince eski değer karar vermez', async () => {
  const { oda } = ofis(), D = P.ext.photometry.params;
  cmd('UGRNOKTA', [oda, ...icinde(oda)]); W.ed.tool.onPoint([400, 50]); W.ed.tool.finish(); P.ext.ugr.params.name = 'Ofis'; await btn('Hesapla'); await btn('Çizime yaz ve rapora kaydet');
  await foto(oda, 'Ofis'); P.ext.lightreport = { rooms: { Ofis: { UGRL: 28 } } };
  assert.equal(currentModel().rooms[0].checks.find((c) => c.key === 'UGR').ok, true);
  cmd('SAHNE', [oda, ...icinde(oda)]); addStudyZones(); assert.deepEqual(computeLeni().issues, []);
  // sokak: 6 m yükseklikte iki projektör, bölge 5 × 3 m; tam altındaki en büyük değer ≈ I0·MF/h²
  ensureSymbolBlock(doc, 'VC_PROJEKTOR');
  const dir = doc.addEntities('sokak', [2000, 3500].map((x) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_PROJEKTOR', insertionPoint: { x, y: -3000, z: 0 }, xScale: 30, yScale: 30, zScale: 1, rotation: 0, _illum: { z: 6, t: 'A' } })));
  const [yol] = doc.addEntities('yol', [box(1500, -3300, 4000, -2700)]);
  const k = cmdOutdoor(W.ed, [yol], { name: 'Sokak', Em: 5, write: true }).rows[0].res; near(k.stats.Emax, (I0 * D.MF) / 36, 0.05); assert.match(rapor(/^Sokak \|/)[0], /uygun$/);
  doc.modifyIds('B', [...icinde(oda), ...dir], (x) => { x._illum = { ...x._illum, t: 'B' }; });
  assert.match(rapor(/^Sokak \|/)[0], /BAYAT$/); assert.equal(currentModel().rooms[0].checks.find((c) => c.key === 'UGR').ok, null);
  enStore().typeP = { B: 60 }; assert.match(computeLeni().issues.join(), /SAHNE çalışmasının armatürleri değişti; bölge eski armatür gücüyle \(432 W\)/);
});

test('oda paletindeki düğmeler seçimi değiştirir ve komutu başlatır', () => {
  const { oda } = ofis(), tab = registry.tabs.find((x) => x.key === 'oda'), el = node('div'); tab.render(el);
  const b = (s) => all(el, (n) => n.tag === 'button' && text(n) === s)[0].attrs.onclick();
  b('k / UF'); assert.deepEqual([...W.ed.sel], [oda]); assert.match(text(dlg), /Oda indeksi k/);
  b('Yeni oda'); assert.equal(W.ed.sel.size, 0);
});

// ---- çatı GES'i
const iklim = () => { const T0 = Date.UTC(2023, 0, 1); return ['time,ghi,dni,dhi,tair,ws', ...Array.from({ length: 8760 }, (_, i) => { const s = Math.max(0, Math.sin((((i % 24) - 6) / 12) * Math.PI)), y = 0.6 + 0.4 * Math.sin((i / 8760) * 2 * Math.PI - 1.5); return `${new Date(T0 + i * 36e5).toISOString().slice(0, 16)},${(800 * s * y).toFixed(0)},${(600 * s * y).toFixed(0)},${(200 * s * y).toFixed(0)},15,2`; })].join('\n'); };
const tasarim = (id, name, config) => ({ id, name, moduleId: 'M1', moduleLabel: 'Modül 400', inverterId: 'I1', inverterLabel: 'Evirici 20', module: { ...MOD }, inverter: { ...INV, Vac_V: 400, Iac_max_A: 32 }, site: { Tmin: -15, TambMax: 40, G: 1000 }, opts: { kI: null, revFactor: 1, dcacMin: 0.9, dcacMax: 1.3 }, config, report: true });
const yerlestir = async (list) => { cmd('GESYERLES', list); await btn('Çizime yerleştir'); };
const modul = (id) => ents((x) => x.name === 'VC_FV_MODUL' && (!id || x.pvLayout === id)).length;
const fv = (re) => projectBoq([], doc).rows.filter((r) => re.test(r.item));
async function cati() {
  P.ext.pvstrings = { v: 1, cur: 'fv-1', designs: [tasarim('fv-1', 'Düz çatı', { ns: 18, np: 1, mpptsUsed: 2, nInv: 2 })] };
  const [duz, baca, egik] = doc.addEntities('çatı', [box(0, 0, 3000, 1500), box(1400, 700, 1500, 800), box(5000, 0, 6500, 800)]);
  await yerlestir([duz, baca]);
  const L = P.ext.pvlayout.layouts[0]; L.report = true; elecCfg('fv-1').report = true;
  return { duz, baca, egik, L, d: P.ext.pvstrings.designs[0] };
}

test('düz ve eğik çatı: modül, kWp, string ve DC kablo her yerde aynı; tek hat şeması malzeme sayılmaz', async () => {
  const { egik, L, d } = await cati();
  P.ext.pvstrings.designs.push(tasarim('fv-2', 'Eğik çatı', { ns: 16, np: 1, mpptsUsed: 1, nInv: 1 }));
  await yerlestir([egik]); const E = P.ext.pvlayout.layouts[1]; Object.assign(E.prm, { mount: 'inplane', tilt: 30 }); P.ext.pvlayout.cur = E.id;
  E.strings = { ...E.strings, source: 'design', designId: 'fv-2' }; delete E.strings.sync; await yerlestir([egik]);
  assert.equal(P.ext.pvlayout.layouts.length, 2, 'her çatının tek kaydı var');
  for (const x of [L, E]) { assert.equal(modul(x.id), x.last.modules); near(x.last.kWp, x.last.modules * 0.4, 1e-9); }
  assert.deepEqual(fv(/^FV modülü/).map((r) => r.qty), [L.last.modules, E.last.modules]);
  assert.deepEqual([L.last.strings.strings, E.last.strings.strings], [2 * 2 * 1, 1]); assert.ok(L.last.strings.modules === 72 && E.last.strings.modules === 16);
  near(fv(/DC kablo/).reduce((s, r) => s + r.qty, 0), L.last.strings.dcCable + E.last.strings.dcCable, 0.005);
  const say = () => projectBoq([], doc).rows.map((r) => [r.item, r.qty]), once = say(); assert.deepEqual(topla(costQuantities([], doc).rows), topla(guncel(projectBoq([], doc).rows)));
  placeSld([10000, 0], 50, d, doc); assert.deepEqual(say(), once, 'tek hat şemasının sigortaları metraja girmez');
  assert.deepEqual(projectBoq([], doc).notes.filter((n) => /yeniden yerleştirin/.test(n)), []);
});

test('çatıya engel eklenir, sınır taşınır: aynı kayıt yenilenir, modüller iki kez sayılmaz, seçilmeyen baca unutulmaz', async () => {
  const { duz, baca, L } = await cati(), once = L.last.modules;
  const [klima] = doc.addEntities('klima', [box(600, 200, 900, 600)]);
  await yerlestir([duz, klima]);
  assert.equal(P.ext.pvlayout.layouts.length, 1); assert.equal(L.geom.obstacles.length, 2, 'baca seçilmedi ama çizimde duruyor'); assert.ok(L.last.modules < once);
  assert.equal(modul(), L.last.modules); assert.deepEqual(fv(/^FV modülü/).map((r) => r.qty), [L.last.modules]);
  for (const m of ents((x) => x.name === 'VC_FV_MODUL')) { const { x, y } = m.insertionPoint; assert.ok(!(x > 600 && x < 900 && y > 200 && y < 600)); }
  // geri al: çizim, özet ve metraj birlikte döner; yinele birlikte gelir
  const yeni = L.last.modules; W.go('U'); assert.deepEqual([modul(), L.last.modules], [once, once]); assert.match(projectBoq([], doc).notes.join(), /yeniden yerleştirin/);
  W.go('REDO'); assert.deepEqual([modul(), L.last.modules, layoutStale(L, doc)], [yeni, yeni, '']);
  // çatı daralır, klima silinir: kullanıcı uyarılır, yeniden yerleştirme şimdiki nesneleri alır
  doc.modifyIds('daralt', [duz], (x) => { x.vertices[1].x = 2000; x.vertices[2].x = 2000; }); doc.deleteIds('klima', [klima]);
  assert.match(pvBoq(doc).notes.join(), /yerleştirmeden sonra değişti \(çatı sınırı ya da engel\)/); assert.match(rapor(/^Not: GÜNCEL DEĞİL: GES yerleşimi/).join(), /yeniden yerleştirin/);
  cmd('GESYERLES', [ids((x) => x.pvLayout)[0]]); await btn('Çizime yerleştir'); assert.equal(L.geom.obstacles.length, 1); assert.equal(layoutStale(L, doc), '');
  assert.ok(ents((x) => x.name === 'VC_FV_MODUL').every((m) => m.insertionPoint.x < 2000)); assert.equal(e(baca).type, 'LWPOLYLINE');
});

test('modül değişir, çatı tasarımı karşılamaz, kablo uzar: metraj, verim ve GESDC eski ya da iyimser değer vermez', async () => {
  const { duz, L, d } = await cati();
  addWeatherText(iklim(), 'iklim.csv', { lat: 39.9, lon: 32.8, tz: 3 }); const y = yieldStore(); y.planeFrom = 'layout';
  const r = runProjectYield(y).res; near(r.sizes.Pstc_W, 72 * 400, 1e-9); near(r.annual.E_grid, r.annual.Yf * 28.8, 1e-9);
  assert.deepEqual(bayat(), []); assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], new RegExp(`${L.last.modules} modül var, STRING tasarımı 72 modüldür`), 'çatıya tasarımdakinden çok modül sığdı: verim yalnız 72 modülündür'); assert.equal(yieldStale(y.lastSummary.fp), false);
  Object.assign(d, { moduleId: 'M2', moduleLabel: 'Modül 550', module: { ...MOD, Pmax_W: 550, Imp_A: 13.3, Isc_A: 14 } });
  assert.match(bayat().join(), /^BAYAT: tasarım, iklim verisi/); assert.match(projectBoq([], doc).notes.join(), /değişti \(modül\)/);
  await yerlestir([duz]); assert.match(fv(/^FV modülü/)[0].item, /Modül 550/); near(L.last.kWp, L.last.modules * 0.55, 1e-9); assert.ok(!/yeniden yerleştirin/.test(projectBoq([], doc).notes.join()));
  near(runProjectYield(y).res.sizes.Pstc_W, 72 * 550, 1e-9); assert.deepEqual(bayat(), []);
  y.losses.soiling_pct = 5; assert.equal(bayat().length, 1); y.losses.soiling_pct = 2; assert.deepEqual(bayat(), []);
  // evirici uzağa alınır: GESDC'deki 30 m artık en uzun uçtan kısadır
  L.targets = [[9000, 0]]; await yerlestir([duz]); assert.ok(L.last.strings.longest > 60);
  assert.ok(elecResult(d).checks.some((c) => c.code === 'PVE.STR.LEN' && c.ok === false)); assert.match(rapor(/PVE\.STR\.LEN/)[0], /30 m.*UYGUN DEĞİL/);
  elecCfg('fv-1').string.L = Math.ceil(L.last.strings.longest); assert.ok(!elecResult(d).checks.some((c) => c.code === 'PVE.STR.LEN')); near(elecResult(d).groups[0].strCable.L, elecCfg('fv-1').string.L, 1e-12);
  // çatı küçülür: tasarımın 72 modülü sığmaz, verim 72 modülle hesaplanır → uyarı
  doc.modifyIds('daralt', [duz], (x) => { x.vertices[1].x = 1200; x.vertices[2].x = 1200; }); await yerlestir([duz]);
  assert.ok(L.last.modules < 72); assert.match(runProjectYield(y).res.warnings.join(), new RegExp(`${L.last.modules} modül var, STRING tasarımı 72 modüldür`)); assert.match(rapor(/STRING tasarımı 72/).join(), /düzeltin/);
});

test('.vcad ve DXF: yeniden açılan projede sonuçlar güncel, metraj ve rapor aynı', async () => {
  const { oda } = ofis(); masa(); await yuzey(); await foto(oda, 'Ofis'); await cati();
  addWeatherText(iklim(), 'iklim.csv', { lat: 39.9, lon: 32.8, tz: 3 }); runProjectYield();
  const once = rapor(), B = projectBoq([], doc).rows, { obj } = decodeVcad(encodeVcad(doc.toNative({ panels: P })).data);
  assert.deepEqual(bayat(), []);
  const d0 = doc; W = cizim(); doc = W.doc; doc.loadNative(obj, 'x.vcad'); P = obj.panels; host();
  assert.deepEqual(rapor(), once); assert.deepEqual(projectBoq([], doc).rows, B); assert.deepEqual(guncelDegil(), []); assert.equal(Object.keys(laState(doc).labels).length, 2);
  doc.modifyIds('tip', icinde(ids((x) => x._room?.n === 'Ofis')[0]), (x) => { x._illum = { ...x._illum, t: 'B' }; }); assert.ok(guncelDegil().length >= 3, 'yeniden açılan dosyada da izlenir');
  const x = await dxfRoundtrip(d0); assert.deepEqual(projectBoq([], x).rows, B);
});
