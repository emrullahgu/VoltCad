// Çapraz inceleme: kayıtlı FOTOMETRİ / UGRNOKTA / acil aydınlatma sonuçları çizim değişince rapora "uygun" yazılmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import '../src/ext/photometry.js';
import '../src/ext/ugr.js';
import { freshLpd } from '../src/ext/lightenergy.js';
import { lpdCheck } from '../src/light/energy.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import * as EM from '../src/ext/emergency.js';
import { currentModel, _internal as LR } from '../src/ext/lightreport.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const pl = (pts, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const ins = (x, y, name = 'ARM1') => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; } return null; }

function kur() {
  const doc = new CadDocument(); doc.units = 6;
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0.6, emitW: 0.6 });
  const app = { message() {} };
  const ed = { doc, sel: new Set(), app, tool: null, setPrompt() {}, finishTool() { this.tool = null; },
    run(name) { const n = registry.commands[name] || name; if (registry.actions[n]) return registry.actions[n](this, app); this.tool = registry.tools[n](this); return this.tool; } };
  const H = { app, editor: ed, doc, modelDoc: doc, h: node, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {},
    openDlg: (build) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, () => {}, () => {}); H.dlg = f; find(f, (n) => n.tag === 'button' && /^Çizime yaz/.test(textOf(n)))?.attrs.onclick(); return Promise.resolve(null); } };
  setHost(H);
  const lum = doc.addEntities('arm', [[1, 0.5], [3, 0.5], [1, 1.5], [3, 1.5]].map(([x, y]) => ins(x, y)));
  const [oda] = doc.addEntities('oda', [pl([[0, 0], [4, 0], [4, 2], [0, 2]])]);
  const foto = () => { S.params.name = 'Ofis'; ed.sel = new Set([...lum, oda]); ed.run('FOTOMETRI'); };
  const ugr = () => {
    project.ext.ugr = { params: { name: 'Ofis' }, runs: [], tables: [] };
    ed.sel = new Set([...lum, oda]); ed.run('UGRNOKTA'); ed.tool.onPoint([2, 0.2]); ed.tool.finish();
  };
  const rapor = () => { const metin = []; const D = { heading() {}, para: (x) => metin.push(x), table() {}, kv() {} }; for (const fn of registry.reportSections) fn(D, {}); return metin.join('\n'); };
  const mahal = () => currentModel().rooms.find((r) => r.name === 'Ofis');
  return { doc, project, S, H, lum, oda, foto, ugr, rapor, mahal };
}

test('AYDRAPOR: FOTOMETRİ koşusu armatür, alan, tip ya da yeni armatürle bayatlar; ilgisiz çizim bayatlatmaz', () => {
  const k = kur(); k.foto();
  assert.equal(k.S.runs.length, 1);
  assert.equal(currentModel().rooms.length, 1);
  LR.store().rooms.Ofis = { Em: 50, Uo: 0.1 };
  assert.equal(k.mahal().ok, true);
  const bayat = (ad, neden) => {
    const m = currentModel(), r = m.rooms[0];
    assert.equal(r.ok, null, ad); assert.ok(r.checks.every((c) => c.ok === null), ad);
    assert.ok(m.warnings.some((w) => /FOTOMETRİ sonucu BAYAT/.test(w) && neden.test(w)), `${ad}: ${m.warnings}`);
    assert.match(k.rapor(), /BAYAT sonuç: .*Ofis/, ad);
  };
  const degistir = (ad, neden, fn) => { fn(); bayat(ad, neden); k.doc.undo(); assert.equal(k.mahal().ok, true, `${ad} geri alındı`); };
  degistir('silindi', /armatürler değişti/, () => k.doc.deleteIds('sil', [k.lum[0]]));
  degistir('taşındı', /armatürler değişti/, () => k.doc.modifyIds('taşı', [k.lum[0]], (e) => { e.insertionPoint = { x: 9, y: 9, z: 0 }; }));
  degistir('alana armatür eklendi', /armatürler değişti/, () => k.doc.addEntities('ek', [ins(2, 1)]));
  degistir('alan büyüdü', /\(hesap alanı değişti\)/, () => k.doc.modifyIds('oda', [k.oda], (e) => { e.vertices = e.vertices.map((v) => ({ ...v, x: v.x * 2 })); }));
  const tip = k.S.types[0]; tip.phi = 400; bayat('tip akısı', /armatürler değişti/); tip.phi = '';
  // başka mahal için girilen genel yükseklik, alan dışına konan armatür ve alandaki mobilya bu koşuyu bayatlatmaz
  k.S.params.Hm = 4; k.S.params.wp = 0; k.S.params.MF = 0.5;
  k.doc.addEntities('dış', [ins(20, 20), ins(2, 1, 'MASA')]);
  assert.equal(k.mahal().ok, true);
  assert.doesNotMatch(k.rapor(), /BAYAT/);
  // .vcad / proje gidiş-dönüşü: UID ve koşu aynı kalır
  const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(k.doc.toNative())), 'p.vcad');
  k.H.doc = k.H.modelDoc = d2; Object.assign(k.project, JSON.parse(JSON.stringify(k.project)));
  assert.equal(k.mahal().ok, true);
  // parmak izsiz eski kayıt: karar korunur ama denetlenemediği yazılır
  delete k.project.ext.photometry.runs[0].fp;
  const m = currentModel();
  assert.equal(m.rooms[0].ok, true);
  assert.ok(m.warnings.some((w) => /güncelliği kontrol edilemedi.*Ofis \(FOTOMETRİ\)/.test(w)), String(m.warnings));
});

test('AYDRAPOR: UGR koşusu bayatsa UGR ölçütü ve mahal "uygun" sayılmaz', () => {
  const k = kur(); k.foto(); k.ugr();
  assert.equal(k.project.ext.ugr.runs.length, 1, textOf(k.H.dlg));
  LR.store().rooms.Ofis = { Em: 50, Uo: 0.1, UGRL: 60 };
  assert.equal(k.mahal().ok, true, JSON.stringify(k.mahal().checks));
  // yalnız UGR koşusu eskisin: armatür taşınıp FOTOMETRİ yeniden hesaplanır
  k.doc.modifyIds('taşı', [k.lum[0]], (e) => { e.insertionPoint = { x: 1.5, y: 0.5, z: 0 }; });
  k.foto();
  const m = currentModel(), r = m.rooms[0];
  assert.deepEqual(r.checks.map((c) => [c.key, c.ok]).filter(([c]) => c !== 'Ra'), [['Em', true], ['Uo', true], ['UGR', null]]);
  assert.equal(r.ok, null);
  assert.ok(m.warnings.some((w) => /UGR sonucu BAYAT \(armatürler değişti\)/.test(w)), String(m.warnings));
  k.ugr();
  assert.equal(k.mahal().ok, true);
});

test('Boş genel montaj yüksekliği UGRNOKTA ve YUZEYHESAP hesabında 2,8 m sayılmaz', () => {
  const k = kur(); k.S.params.Hm = '';
  k.ugr();
  assert.equal(k.project.ext.ugr.runs.length, 0);
  assert.match(textOf(k.H.dlg), /montaj yüksekliği yok/);
  assert.throws(() => LC.buildScene(k.doc, 0.8), /montaj yüksekliği yok/);
});

test('Acil aydınlatma raporu silinen armatürle eski sonucu yazmaz', () => {
  const k = kur();
  k.doc.addEntities('yol', [pl([[0, 1], [4, 1]], { flag: 0, _acil: { k: 'route', w: 1 } })]);
  k.doc.modifyIds('acil', k.lum, (e) => { e._acil = { k: 'lum' }; });
  EM.analyze(k.doc);
  const yol = () => LR.emergencyData(k.doc).results.find((r) => r.kind === 'route');
  assert.equal(yol().ok, true);
  assert.equal(LR.emergencyData(k.doc).nLum, 4);
  k.doc.deleteIds('sil', k.lum);
  assert.equal(LR.emergencyData(k.doc)?.nLum ?? 0, 0);
  assert.notEqual(yol()?.ok, true);
  // denetlenen her şey silinince bölüm sessizce düşmez, her rapor alışta bayat yazılır
  k.doc.deleteIds('sil', [...k.doc.order]);
  for (let i = 0; i < 2; i++) assert.match(k.rapor(), /BAYAT sonuç.*ACIL/);
});

test('Tipi çözülemeyen armatürle bulunan sonuç rapora "uygun" yazılmaz; hesaba katılmayan sayısıyla yazılır', () => {
  const k = kur(); k.S.types.push({ ...k.S.types[0], id: 'B' }); // iki tip: varsayılan tip yok
  const [yeni] = k.doc.addEntities('arm', [ins(2, 0.8, 'ARM2')]);
  LR.store().rooms.Ofis = { Em: 50, Uo: 0.1, UGRL: 60 };
  k.foto(); k.ugr();
  assert.equal(k.mahal().ok, true, JSON.stringify(k.mahal().checks));
  const lpd = () => lpdCheck(freshLpd().find((r) => r.name === 'Ofis'), { lpd_max: 1e6 });
  k.lum.push(yeni); k.ugr();
  assert.equal(k.project.ext.ugr.runs[0].skipped, 1);
  let r = k.mahal(); assert.deepEqual(r.checks.filter((c) => c.key !== 'Ra').map((c) => [c.key, c.ok]), [['Em', true], ['Uo', true], ['UGR', null]]); assert.equal(r.ok, null);
  k.S.params.name = 'Ofis'; k.foto(); r = k.mahal(); assert.ok(r.checks.every((c) => c.ok === null)); assert.equal(r.ok, null);
  assert.ok(currentModel().warnings.some((w) => /Hesaba katılmayan blok var.*Ofis \(FOTOMETRİ\): 1; Ofis \(UGRNOKTA\): 1/.test(w)), String(currentModel().warnings));
  assert.equal(k.rapor().match(/Hesaba katılmayan blok var[^\n]*Ofis: 1/g)?.length >= 2, true, k.rapor());
  assert.match(lpd().missing.join(), /1 armatürün gücü|5 armatürün gücü/); assert.equal(lpd().ok, null);
  // aşım, eksik armatürle de aşımdır
  LR.store().rooms.Ofis = { Em: 50, Uo: 0.1, UGRL: 5 };
  assert.equal(k.mahal().ok, false);
});
