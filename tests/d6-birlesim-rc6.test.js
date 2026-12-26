// rc.6 birleştirmesi: iki kolun aynı yere koyduğu kurallar birlikte çalışır. Beklenen değerler el hesabıdır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { newPanel, computeProject, setPanelNet, setPanelSc, panelStatus } from '../src/panel.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { icnStatus, icnBadText, ik3ModeText } from '../src/rules/panel-level.js';
import { writeXlsxF, ST } from '../src/progress/xlsxf.js';
import { registerCatalogLoader, ensureLanguage, setOutLang, tOut } from '../src/i18n.js';
import { normalizeNet } from '../src/net/model.js';
import { CadDocument } from '../src/document.js';
import { syncPanel, drawingSnap } from '../src/electrical.js';
import { freezeContract, mergeContract } from '../src/progress/contract.js';
import { computeAll, normalizeProgress, defaultProgress, progressCsv } from '../src/progress/model.js';

const SRC = { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 };
const pano = (o) => Object.assign(newPanel(), { name: 'ADP', Icn: 50, mainIn: 63, supply: 'trafo', feeder: { cable: 'NYY 4x120', L: 10, S: 120, mat: 'Cu' },
  circuits: [{ no: '1', desc: 'D', kind: 'diger', phase: '3F', P: 5, cos: 0.9, L: 20, cable: 'NYY 4x16', S: 16, curve: 'C', In: 32, rcd: true, rcdIdn: 30 }] }, o);
const NET = normalizeNet({ system: 'TN-S', sources: [{ id: 'G2', kind: 'grid', name: 'G2', bus: 'ADP', role: 'normal', params: { Un: 400, SkQmax: null } }] });
const agla = (p, sc) => { const off = [setPanelNet(() => NET), setPanelSc(sc)], warn = console.warn; console.warn = () => {}; try { return computeProject([p], SRC).get('ADP'); } finally { console.warn = warn; off.reverse().forEach((f) => f()); } };
const ag = (o) => () => new Map([['ADP', { Ik3max: 245000, ipmax: 5e5, Ik1min: 5000, unk: true, srcOk: new Set(), mode: 'Normal', conv: null, ...o }]]);

test('elle girilen Ik3 + verisi eksik ikinci kaynak: ne kesin uygunsuz ne uygun; Icn girilen değere yetmiyorsa kesin uygunsuz', () => {
  for (const sc of [ag({}), ag({ Ik3max: 90000 }), () => { throw new Error('deneme'); }]) {
    const p = pano({ Ik3: 20 }), r = agla(p, sc);
    assert.equal(icnStatus(p, r).ok, null); assert.equal(r.ik3Mode, undefined, 'üst sınır işletme modunun sonucu gibi yazılmaz');
    const q = pano({ Ik3: 20, Icn: 15 }); assert.equal(icnStatus(q, agla(q, sc)).ok, false);
  }
  // üst sınır bile Icn'in altında: uygun
  const p = pano({ Ik3: 20 }); assert.equal(icnStatus(p, agla(p, ag({ Ik3max: 40000 }))).ok, true);
});

test('ek kaynak yalnız evirici: katkısı girilen Ik3\'e eklenir (20 + 1,5 = 21,5 kA)', () => {
  const p = pano({ Ik3: 20, Icn: 21 }), r = agla(p, ag({ conv: 1500 }));
  assert.equal(r.Ik3, 21.5); assert.equal(icnStatus(p, r).ok, false);
});

test('hesaplanan Ik3: ağdaki en elverişsiz mod kullanılır ve adı yazılır; üst sınırda proje kaynağı Icn\'i aşıyorsa mod adı yazılmaz', () => {
  const p = pano({ Icn: 50 }), r = agla(p, ag({ Ik3max: 64000, unk: false, mode: 'Kuplaj kapalı' }));
  assert.equal(r.Ik3, 64); assert.equal(r.ik3Mode, 'Kuplaj kapalı'); assert.equal(icnStatus(p, r).ok, false);
  const q = pano({ Icn: 6 }), s = agla(q, ag({}));
  assert.equal(icnStatus(q, s).ok, false); assert.equal(s.ik3Mode, undefined); assert.ok(s.Ik3 > 6 && s.Ik3 < 20, `${s.Ik3}`);
});

test('birimsiz çizimde hazır okunmuş çizim tarafıyla da (snap) güzergâh boyu cetvele yazılmaz', () => {
  for (const [units, L] of [[0, 25], [6, 60]]) {
    const doc = new CadDocument(); doc.units = units; doc.addLayer('E-LINYE');
    doc.addEntities('g', [{ type: 'LWPOLYLINE', layer: 'E-LINYE', colorIndex: 256, isVisible: true, flag: 0, _circuit: 'ADP/1', vertices: [{ x: 0, y: 0, bulge: 0 }, { x: 60, y: 0, bulge: 0 }] }]);
    const p = pano({}); p.circuits[0].L = 25;
    const snap = drawingSnap(doc, ['ADP']); snap.circuits.set('ADP/1', { pano: 'ADP', devre: '1', cats: new Set(), keys: new Set(), types: new Map(), W: 5000, ids: [] });
    const r = syncPanel(p, doc, units === 6 ? 1 : 0.001, { snap });
    assert.equal(p.circuits[0].L, L); assert.equal(r.changes.some((x) => /birimi belirtilmemiş/.test(x)), units === 0);
  }
});

test('hak ediş: 6 haneli ölçüm birim büyüyünce de korunur (1234,567891 m = 1,234567891 km), CSV aynı haneyi yazar', () => {
  const dondur = (price, pu, k) => freezeContract({ currency: 'TRY', lines: [{ key: 'K|NYM', cat: 'K', item: 'NYM', unit: 'm', qty: 1500, qtyGross: 1500, status: 'ok', poz: '35', pozDesc: 'NYM', priceUnit: pu, unitPrice: price, rate: 1, factor: k, wastePct: 0, currency: 'TRY' }] }).contract;
  const c = dondur(4000, 'm', 1), id = c.items[0].id;
  let st = normalizeProgress({ ...defaultProgress(), contract: c, periods: [{ id: 'd1', no: 1, cum: { [id]: 1234.567891 } }, { id: 'd2', no: 2, lines: [] }] });
  const oku = () => computeAll(st).q.map((x) => [x.work.now, x.work.cum]);
  assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]); // 1234,567891 × 4000
  st.contract = mergeContract(st.contract, dondur(4e6, 'km', 0.001), new Set([id]), st.periods); st = normalizeProgress(JSON.parse(JSON.stringify(st)));
  assert.equal(st.contract.items[0].qd, 9); assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]);
  assert.match(progressCsv(st, computeAll(st), 0), /1,234567891/);
  st.contract = mergeContract(st.contract, dondur(4000, 'm', 1), new Set([id]), st.periods); st = normalizeProgress(st);
  assert.equal(st.contract.items[0].qd, undefined); assert.deepEqual(oku(), [[4938271.56, 4938271.56], [0, 4938271.56]]);
});

// ---- son denetim (rc.6): %5 uyuşmazlık payı bilinen akımı gizlemez, katkı yalnız panoyu besleyen kaynaktan gelir ----
const BOS = { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 };
const evirici = (Sr, o = {}) => ({ id: 'GES', kind: 'pv', name: 'GES', bus: 'ADP', params: { Un: 400, Sr, Ilimit: 1.2 }, ...o });
/** gerçek ağ hesabıyla (panelNetSc) */
const gercek = (p, src, ...sources) => { const net = normalizeNet({ system: 'TN-S', sources }), off = [setPanelNet(() => net), setPanelSc((l, s) => panelNetSc(l, s, net))]; try { return computeProject([p], src).get('ADP'); } finally { off.reverse().forEach((f) => f()); } };

test('girilen Ik3 + evirici katkısı Icn\'i aşıyorsa, katkı %5\'in altında olsa da "uygun" değildir', () => {
  // 250 kVA × 1,2 / (√3 × 400 V) = 433 A: 10 + 0,433 = 10,433 kA > 10 kA
  let p = pano({ Ik3: 10, Icn: 10 }), r = gercek(p, BOS, evirici(250));
  assert.equal(r.Ik3, 10.433); assert.equal(icnStatus(p, r).ok, false); assert.equal(panelStatus(p, r).status, 'bad');
  // 700 kVA: 1,2125 kA; 24,5 + 1,212 = 25,712 kA > 25 kA
  p = pano({ Ik3: 24.5, Icn: 25 }); r = gercek(p, BOS, evirici(700)); assert.equal(r.Ik3, 25.712); assert.equal(icnStatus(p, r).ok, false);
  // Icn yetiyorsa girilen değer kalır (katkı %5'in altında)
  p = pano({ Ik3: 10, Icn: 16 }); r = gercek(p, BOS, evirici(250)); assert.equal(r.Ik3, 10); assert.equal(icnStatus(p, r).ok, true);
});

test('zincirde hesaplanan Ik3 Icn\'i aşıyorsa, girilen değerle farkı %5\'in altında olsa da "uygun" değildir', () => {
  // 630 kVA, uk %6, 500 MVA, 10 m NYY 4x95: 15,009 kA (yalnız trafo); girilen 14,9, Icn 15
  const S = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 }, p = pano({ Ik3: 14.9, Icn: 15, feeder: { cable: 'NYY 4x95+50', L: 10, S: 95, Spe: 50, mat: 'Cu' } });
  const z = computeProject([p], S).get('ADP'); assert.ok(z.sc.Ik3 > 15000 && z.sc.Ik3 < 15100, `${z.sc.Ik3}`);
  assert.deepEqual([icnStatus(p, z).ok, icnStatus(p, z).why, panelStatus(p, z).status], [null, 'net', 'unchecked']);
  // ağda evirici de varsa akım kesin olarak hesaplanmıştır: 15,009 + 0,433 = 15,442 kA
  const r = gercek(p, S, evirici(250)); assert.ok(Math.abs(r.Ik3 - 15.442) < 0.002, `${r.Ik3}`); assert.equal(icnStatus(p, r).ok, false);
  p.Icn = 25; assert.equal(icnStatus(p, computeProject([p], S).get('ADP')).ok, true);
});

test('panoyu beslemeyen evirici (barası silinmiş, şalteri açık, yedek batarya) girilen Ik3\'e eklenmez', () => {
  const p = pano({ Ik3: 10, Icn: 10 });
  for (const s of [evirici(500, { bus: 'YOK' }), evirici(500, { sw: { normal: 'open' } }), evirici(500, { kind: 'storage' })]) {
    const r = gercek(p, BOS, s); assert.equal(r.Ik3, 10, JSON.stringify(s)); assert.equal(icnStatus(p, r).ok, true);
  }
  // bağlı olan sayılır: 500 × 1,2 / (√3 × 0,4) = 866 A
  const r = gercek(p, BOS, evirici(500), evirici(500, { id: 'G2', bus: 'YOK' })); assert.equal(r.Ik3, 10.866); assert.equal(icnStatus(p, r).ok, false);
});

test('hak ediş çalışma kitabı: miktar biçimi 9 haneye kadar gösterir (CSV ve PDF ile aynı)', () => {
  const u8 = writeXlsxF([{ name: 'A', rows: [[{ v: 1.234567891, s: ST.qty }]] }]), css = strFromU8(unzipSync(u8)['xl/styles.xml']);
  const xf = [...css.split('<cellXfs')[1].matchAll(/<xf numFmtId="(\d+)"/g)][ST.qty][1], fmt = new RegExp(`numFmtId="${xf}" formatCode="([^"]+)"`).exec(css)[1];
  const [zorunlu, istege] = [/\.(0+)/.exec(fmt)[1].length, /\.0+(#*)/.exec(fmt)[1].length]; assert.deepEqual([zorunlu, istege], [3, 6]);
});

test('işletme modu adı belgenin dilinde yazılır; kullanıcının verdiği ad değişmez', async () => {
  const cat = {}, dir = new URL('../src/locales/en/', import.meta.url); for (const f of fs.readdirSync(dir)) Object.assign(cat, JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8')));
  registerCatalogLoader('en', async () => cat); await ensureLanguage('en');
  const T2 = { id: 'G2', kind: 'mvtrafo', name: 'T2', bus: 'ADP', role: 'normal', params: { Sr: 1600, uk: 6, Pk: 14, Ur: 400, SkQmax: 500 } };
  const p = pano({ Icn: 10 }), r = gercek(p, SRC, T2); assert.equal(icnStatus(p, r).ok, false); assert.match(r.ik3Mode, /^Normal \(/);
  try {
    setOutLang('en'); const s = icnBadText(p, r, String, tOut);
    assert.ok(s.includes(cat[r.ik3Mode]) && !s.includes(r.ik3Mode), s);
    assert.match(ik3ModeText({ ik3Mode: 'Yaz çalışması' }, tOut), /Yaz çalışması/);
  } finally { setOutLang(null); }
});
