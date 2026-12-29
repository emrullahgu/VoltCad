// Yedinci dış inceleme (hesap pencereleri): olanaksız ya da eksik girdinin "uygun" sonucu vermesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { rateCable, validateCable } from '../src/mvcable/iec60287.js';
import { cableLoad, cableStudyFindings } from '../src/rules/mvcable.js';
import { txInput } from '../src/ext/thermeq.js';
import { simulateCycle } from '../src/net/txaging.js';
import { coordinate, exampleState } from '../src/mvprot.js';
import { protFindings } from '../src/rules/calcfind.js';
import { analyzePvElec, elecVerdict } from '../src/pv/elecdesign.js';
import { checkDesign } from '../src/pv/strings.js';
import { commissioningModel, reportSources } from '../src/pv/commissioning.js';
import { analyzeReactive, reactiveCsv } from '../src/reactivepenalty.js';
import { assembleModel, buildLightReport, complianceRows, roomResult } from '../src/light/lightreport.js';
import { layoutArray, LAYOUT_DEFAULTS } from '../src/pv/layout.js';
import { takvimdeVar } from '../src/pv/sun.js';
import { addFile } from '../src/light/phfile.js';
import { ieee80, gridNoteStale, gridEntities, rectFrame } from '../src/earthgrid.js';
import SAMPLES from '../data/mvcable/ornek-kablolar-kurgusal.json' with { type: 'json' };
import '../src/ext/photometry.js';
import '../src/ext/ugr.js';
import '../src/ext/pvlayout.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { MOD, INV, SITE } from './pvstrings-fixtures.js';

const kablo = (o = {}) => { const { id, name, ...c } = SAMPLES.cables.find((x) => x.id === 'ornek-12-20-cu-240'); return { ...structuredClone(c), ...o }; };

test('OGKABLO: iletken çapına sığmayan kesit ve olanaksız küçük R20 hesaplanmaz, standart iletkenler geçer', () => {
  assert.equal(rateCable(kablo()).ok, true);
  assert.match(rateCable(kablo({ S: 1000 })).errors.join(), /Kesit S = 1\.000 mm² olanaksız.*265,9/);
  assert.match(rateCable(kablo({ R20: 0.0377 })).errors.join(), /R20 = 0,0377/);
  for (const c of SAMPLES.cables) assert.deepEqual(validateCable(c), [], c.id);
  // sıkıştırılmış iletkende anma kesiti gerçek alandan büyük olabilir (50 mm², çap 7,7 mm → alan 46,6 mm²)
  assert.deepEqual(validateCable(kablo({ S: 50, dc: 7.7, R20: 0.387 })), []);
});

test('OGKABLO: yalıtım sınırından yüksek θmax ile yük "uygun" sayılmaz, aşım yine kesindir', () => {
  const s = { id: 'a', name: 'E1', cable: kablo(), inst: { thetaMax: 150 }, Iload: 600 }, r = rateCable(s.cable, s.inst);
  assert.ok(r.I > 600); const L = cableLoad(s, r);
  assert.equal(L.ok, null); assert.match(L.text, /θmax = 150 °C.*90 °C/);
  assert.equal(cableStudyFindings({ studies: [s] })[0].severity, 'unchecked');
  assert.match(cableLoad({ ...s, Iload: 300 }, rateCable(s.cable, { thetaMax: 90.4 })).text, /90,4 °C.*90 °C/, 'küçük aşım da okunur');
  assert.equal(cableLoad({ ...s, Iload: 900 }, r).ok, false);
  assert.equal(cableLoad({ ...s, Iload: 300 }, rateCable(s.cable, { thetaMax: 80 })).ok, true, 'sınırın altı serbest');
});

test('TRAFOYASLANMA: bütün saatleri 0 olan profil tepe yüke ölçeklenmez', () => {
  const tx = (profile) => ({ useSource: false, Sr: 500, peakKVA: 1000, input: { profile, ambient: 20, params: { cooling: 'ONAN', R: 5, dThetaOr: 60, H: 1.1, gr: 20 }, paper: 'normal', trafoClass: 'dist', loading: 'normal', Dt: 1 } });
  const r = simulateCycle(txInput(tx(Array(24).fill(0))));
  assert.equal(r.ok, false); assert.match(r.errors.join(), /bütün saatleri 0.*1\.000 kVA/);
  const p = Array(24).fill(0); p[12] = 1; assert.equal(simulateCycle(txInput(tx(p))).ok, true, 'tek saatlik yük geçerlidir');
});

test('KORUMA: GD/Is ≤ 1 reddedilir, TMS 0 önerilmez', () => {
  const S = exampleState(); assert.ok(coordinate(S).pairs[0].sugg.items.length);
  for (const gd of [1, 0.5]) {
    S.devices[0].ph.I1.gd = gd; const K = coordinate(S);
    assert.match(K.errors.join(), /GD\/Is/); assert.ok(!K.pairs[0].sugg?.items?.some((x) => !(x.value > 0)));
    assert.notEqual(K.pairs[0].ok, true);
  }
});

test('KORUMA: Ik maks girilmemiş çift uygun sayılmaz, TMS önerilmez', () => {
  const S = exampleState(), p = coordinate(S).pairs[0], pin = S.pairs[p.down.id]; pin.src = 'elle'; pin.Imax = '';
  const q = coordinate(S).pairs[0];
  assert.ok(q.cases.length); assert.equal(q.ok, null); assert.deepEqual(q.sugg.items, []); assert.match(q.sugg.miss, /Ik maks \(3 faz\) girilmedi/);
  assert.ok(protFindings(coordinate(S)).some((x) => /Ik maks \(3 faz\) girilmedi/.test(x.message)));
});

const fv = (o = {}) => ({ id: 'fv-1', name: 'A', module: { ...MOD, cellsSeries: 54 }, inverter: { ...INV }, site: { ...SITE, G: 1000 }, config: { ns: 18, np: 1, mpptsUsed: 2, nInv: 1 }, ...o });
const ges = (ac = {}, o = {}) => analyzePvElec(fv(), { string: { L: 20 }, spd: { lps: 'no', UwInv: 6, UwMod: 6, dc: { type: '2', Ucpv: 1100, Iscpv: 40, Up: 3, lead: 0.3 }, near: { type: '2', Ucpv: 1100, Iscpv: 40, Up: 3, lead: 0.3 } },
  ac: { sys: 'TN-S', U: 400, L: 20, vdLimit: 1, spd: { type: '2', Uc: 275, Up: 1.5, lead: 0.2 }, spdInv: { type: '2', Uc: 275, Up: 1.5, lead: 0.2 }, ...ac }, ...o });
const kod = (r, c) => r.checks.find((k) => k.code === c);

test('GESDC: OG bağlantıda boş trafo gücü denetimi düşürmez', () => {
  assert.equal(kod(ges({ connection: 'OG', trafo_kVA: 1 }), 'PVE.AC.TRAFO').ok, false);
  for (const v of [null, '', undefined]) { const r = ges({ connection: 'OG', trafo_kVA: v }); assert.equal(kod(r, 'PVE.AC.TRAFO').ok, null); assert.equal(r.ok, null); assert.match(elecVerdict(r), /PVE\.AC\.TRAFO/); }
  assert.equal(kod(ges({ connection: 'OG', trafo_kVA: 50 }), 'PVE.AC.TRAFO').ok, true);
  assert.equal(kod(ges({ connection: 'AG' }), 'PVE.AC.TRAFO'), undefined);
});

test('GESDC: gerilim düşümü sınırını sağlayan kesit yoksa sonuç uygun değildir; %100 ve üstü düşüm hatadır', () => {
  const a = ges(), r = ges({ L: 2000 }), k = kod(r, 'PVE.AC.VD');
  assert.notEqual(a.ok, false, 'olağan hat etkilenmez'); assert.equal(k.ok, false); assert.equal(k.severity, 'error'); assert.equal(r.ok, false); assert.match(k.message, /tablo kesiti yok/);
  // ürün kararı (rc.8): aşılan gerilim düşümü sınırı, kesit elle girilmiş olsa da uygunsuzluktur (önceden 'warning' bekleniyordu)
  assert.equal(kod(ges({ L: 200, S: 4 }), 'PVE.AC.VD').severity, 'error', 'elle seçilen kesitte de sınır aşımı hatadır');
  assert.equal(kod(ges({ L: 2000, S: 4 }), 'PVE.AC.VD').severity, 'error');
  const d = kod(ges({}, { string: { L: 20000, S: 4 } }), 'PVE.STR.VD'); assert.equal(d.ok, false); assert.equal(d.severity, 'error', 'DC string kablosu');
  // otomatik DC kesitinde de sınırı sağlayan kesit yoksa sonuç uygun değildir (8 km: 240 mm² ile %2)
  const o = ges({}, { string: { L: 8000 } }), q = kod(o, 'PVE.STR.VD'); assert.equal(o.ok, false); assert.equal(q.severity, 'error'); assert.match(q.message, /tablo kesiti yok/);
  const elle = kod(ges({}, { string: { L: 200, S: 4 } }), 'PVE.STR.VD'); assert.equal(elle.ok, false); assert.equal(elle.severity, 'error', 'elle seçilen DC kesitinde de hatadır');
  const kutu = (L) => ges({}, { combiner: 'yes', string: { L: 20 }, main: { L } }); assert.equal(kod(kutu(9000), 'PVE.MAIN.VD').severity, 'error'); assert.equal(kod(kutu(50), 'PVE.MAIN.VD').ok, true);
});

test('GESTEST: geçersiz idealite çarpanıyla Voc kararı verilmez, nedeni forma yazılır', () => {
  const M = (n, ek = {}) => commissioningModel({ design: fv(), comm: { cond: { G: 500, Tmod: 25, irr: true, n, ...ek }, tol: 5, rows: { 'E1.M1.S1': { voc: 718, isc: 5.125, pol: 'ok', risoP: 10, risoN: 10, testV: 1000, note: 'bulutlu' } } } });
  assert.equal(M(1.2).strings[0].result, 'uygun değil');
  for (const n of [10, -1, 'x']) { const s = M(n).strings[0]; assert.equal(s.status.voc, null, n); assert.equal(s.result, 'eksik'); }
  const satir = (m) => reportSources(() => ({ model: m })).fv_string_olcum.rows({})[0];
  assert.match(satir(M(10)).note, /n geçersiz.*bulutlu/); assert.equal(satir(M(1.2)).note, 'bulutlu');
  assert.equal(M(10, { irr: false }).strings[0].status.voc, false, 'düzeltme kapalıysa n kullanılmaz');
});

test('STRING: eviricide olmayan MPPT ve kesirli adet onaylanmaz', () => {
  const d = (config) => checkDesign(fv({ config: { ns: 15, np: 2, nInv: 1, ...config } })), m = (r) => r.checks.filter((k) => k.code === 'PV.MPPT');
  assert.equal(m(d({ mpptsUsed: 2 }))[0].ok, true);
  const r = d({ mpptsUsed: 3 }); assert.equal(r.ok, false); assert.match(m(r)[0].message, /3, eviricide 2/);
  const y = checkDesign(fv({ inverter: { ...INV, nMppt: null }, config: { ns: 15, np: 2, nInv: 1, mpptsUsed: 2 } })); assert.equal(m(y)[0].ok, null); assert.match(m(y)[0].message, /eviricide — MPPT/, 'bilinmeyen sayı 1 yazılmaz');
  for (const o of [{ ns: 15.4 }, { np: 1.6 }, { mpptsUsed: 1.5 }, { nInv: 1.2 }]) { const q = d({ mpptsUsed: 2, ...o }); assert.equal(q.ok, null, JSON.stringify(o)); assert.ok(q.checks.some((k) => k.ok === null && /tam sayı/.test(k.message))); }
});

test('REAKTIFCEZA: bedeli bilinmeyen dönem varken CSV toplamı 0 yazmaz', () => {
  const csv = (rows) => reactiveCsv(analyzeReactive({ rows })).trim().split('\r\n').at(-1);
  assert.match(csv([{ period: '1', Wa: 1000, Wri: 100, Wrc: '' }]), /;\?$/);
  assert.match(csv([{ period: '1', Wa: 1000, Wri: 100, Wrc: 10 }]), /;0$/);
});

test('AYDRAPOR: eski çevre yüzeyi, güncel görev alanının uygunsuzluğunu gizlemez', async () => {
  const S = (Em) => [
    { uid: 'T1', name: 'Masa', role: 'task', measure: 'Eh', n: 20, Em, Emin: Em * 0.75, Emax: Em * 1.2, Uo: 0.75, g2: 0.6, area: 4, reqEm: 500, reqUo: 0.6, ok: Em >= 500, MF: 0.8 },
    { uid: 'T1:s', parent: 'T1', name: 'Yakın', role: 'surround', measure: 'Eh', n: 30, Em: 350, Emin: 200, Emax: 400, Uo: 0.6, g2: 0.5, reqEm: 300, reqUo: 0.4, ok: null, stale: 'armatürler değişti' },
  ];
  const model = (Em) => assembleModel({ calcResults: S(Em), surfDefs: {}, lums: [], photometry: { runs: [] }, options: {} });
  const M = model(200), R = M.rooms[0];
  assert.equal(roomResult(R), false); assert.ok(M.warnings.some((w) => /Masa: bir bölümü BAYAT; güncel sonuç gerekli değeri sağlamıyor.*Yakın/.test(w))); assert.equal(complianceRows(M)[0].result, '✗');
  assert.ok((await buildLightReport(M).build()).length > 1000);
  assert.equal(roomResult(model(560).rooms[0]), null, 'bilinen uygunsuzluk yoksa karar verilmez');
});

test('GESYERLES: geçit ve aralık 0 iken blok sınırı sağlanmış gösterilmez', () => {
  const L = (o) => layoutArray({ ...LAYOUT_DEFAULTS, boundary: [[0, 0], [30, 0], [30, 30], [0, 30]], module: { length: 1.722, width: 1.134 }, pitchMode: 'manual', pitch: 4, fireRun: 15, ...o });
  assert.match(L({ fireWidth: 0, tableGap: 0 }).errors.join(), /Geçit genişliği 0 m/);
  const r = L({ fireWidth: 0, tableGap: 0.5 }); assert.ok(r.ok); assert.ok(r.notes.some((n) => /geçit bırakılmadı/.test(n)));
  assert.ok(L({ fireWidth: 1.2, tableGap: 0 }).ok); assert.ok(L({ fireWidth: 0, fireRun: null, tableGap: 0 }).ok);
  // çatı blok sınırından küçükse geçit gerekmez: bitişik masalar reddedilmez
  assert.ok(L({ fireWidth: 0, tableGap: 0, fireRun: 40 }).ok); assert.ok(L({ fireWidth: 0, tableGap: 0, fireRun: 40 }).tables.length);
  assert.equal(L({ fireWidth: 0, tableGap: 0.5, mount: 'inplane', rowGap: 0, tilt: 10 }).ok, false, 'sıralar bitişik');
});

test('GUNESKONUM: takvimde olmayan tarih kabul edilmez', () => {
  assert.equal(takvimdeVar(2026, 2, 31), false); assert.equal(takvimdeVar(2026, 2, 29), false); assert.equal(takvimdeVar(2028, 2, 29), true); assert.equal(takvimdeVar(2026, 12, 31), true); assert.equal(takvimdeVar(2026, 1.5, 3), false);
});

test('TOPRAKAG: rakamlar aynı kalıp ≤ işareti > olunca çizimdeki not eski sayılır', () => {
  const g = { Lx: 70, Ly: 70, D: 7, h: 0.5, d: 0.01, rho: 400, rhoS: 2500, hs: 0.102, ts: 0.5, weight: 70, nR: 0 };
  const taban = ieee80({ ...g, IG: 1000 }); assert.ok(taban.ok, taban.errors?.join());
  const sinir = (1000 * taban.Etouch) / taban.Em, a = ieee80({ ...g, IG: sinir * (1 - 1e-7) }), b = ieee80({ ...g, IG: sinir * (1 + 1e-7) });
  assert.equal(a.checks.touch, true); assert.equal(b.checks.touch, false);
  const doc = new CadDocument(); doc.addEntities('a', gridEntities(rectFrame([[0, 0], [70, 0], [70, 70], [0, 70]].map(([x, y]) => ({ x, y, bulge: 0 }))), a).ents.filter((e) => e.type === 'MTEXT'));
  assert.equal(gridNoteStale(doc, a).length, 0); assert.equal(gridNoteStale(doc, b).length, 1);
});

// ---- UGRNOKTA penceresi
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
const textOf = (n) => (n == null ? '' : typeof n !== 'object' ? String(n) : (n.kids || []).map(textOf).join(''));
const find = (n, pred) => { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || []) { const r = find(k, pred); if (r) return r; } return null; };

test('UGRNOKTA: armatürlerin ya da tavanın üstündeki göz için "< 10" sonucu verilmez', () => {
  const doc = new CadDocument(); doc.units = 6;
  const project = { ext: {} }, S = project.ext.photometry = { params: { Hm: 2.8, wp: 0.85, MF: 0.8, spacing: 0.5, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 : 0))], flux: 4000 });
  S.types.push({ id: 'A', hash: addFile(S, 't.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  const app = { message() {} }, H = { app, doc, modelDoc: doc, h: node, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {}, renderer: { request() {} },
    openDlg: (b) => { const f = node('form'); b(f, () => {}, () => {}); H.dlg = f; return Promise.resolve(null); } };
  const ed = H.editor = { doc, sel: new Set(), app, ucs: { a: 0 }, tol: () => 0.1, run(n) { return registry.actions[registry.commands[n] || n]?.(this, app); }, setTool() {}, setPrompt() {}, finishTool() {} };
  setHost(H);
  ed.sel = new Set(doc.addEntities('a', [1, 3].map((x) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y: 1, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }))));
  ed.run('UGRNOKTA');
  const a = registry.tools.ugrpoint_pick(ed); a.onPoint([2, -2]); a.finish();
  const hesapla = (o) => { Object.assign(project.ext.ugr.params, o); find(H.dlg, (n) => n.tag === 'button' && textOf(n) === 'Hesapla').attrs.onclick(); return textOf(H.dlg); };
  assert.match(hesapla({ lbMode: 'Lb', Lb: 50, eyeH: 1.2 }), /göz 1\.20 m/);
  for (const [o, re] of [[{ eyeH: 3 }, /Bütün armatürler göz yüksekliğinde/], [{ eyeH: 2.6, Hc: 2.5 }, /tavan yüksekliğinden/], [{ eyeH: -5, Hc: '' }, /Göz yüksekliği/]]) { const s = hesapla(o); assert.match(s, re); assert.doesNotMatch(s, /<\s?10/); }
});

test('GUNESKONUM penceresi: 31 Şubat ve 12:60 için konum yazılmaz', () => {
  const project = { ext: { pvlayout: { sunCalc: { lat: 39.93, lon: 32.86, tz: 3, year: 2026, month: 3, day: 3, hour: 12, minute: 0 } } } }, app = { message() {} };
  const ac = (o) => {
    Object.assign(project.ext.pvlayout.sunCalc, o); let f;
    const H = { app, h: node, fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, openDlg: (b) => { f = node('form'); b(f, () => {}, () => {}); return Promise.resolve(null); } };
    H.editor = { app, run() {} }; setHost(H); registry.actions[registry.commands.GUNESKONUM](H.editor, app); return textOf(f);
  };
  assert.match(ac({}), /Yükselti 41/);
  assert.doesNotMatch(ac({ month: 2, day: 31 }), /Yükselti/); assert.match(ac({}), /31\.2\.2026 takvimde olmayan/);
  assert.doesNotMatch(ac({ month: 3, day: 3, minute: 60 }), /Yükselti/); assert.match(ac({ hour: 24, minute: 0 }), /Yükselti/);
});
