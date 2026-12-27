// YUZEYHESAP sonuçlarının bayatlaması ve gerekli Em girilmemiş görev alanı (pro-aydinlatma 3, 7, 11).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { checkStats, surfaceFromDef } from '../src/light/calcsurf.js';
import { _internal as X } from '../src/ext/lightcalc.js';
import { currentModel } from '../src/ext/lightreport.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const pl = (pts, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const ins = (x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name: 'ARM1', insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });
const node = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null), replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } });
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || n.items || []).map(textOf).join(''));
function find(n, pred) { if (!n || typeof n !== 'object') return null; if (pred(n)) return n; for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; } return null; }

function kur(def) {
  const doc = new CadDocument(); doc.units = 6;
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const app = { message() {} };
  const ed = { doc, sel: new Set(), app, run(name) { return registry.actions[registry.commands[name]]?.(this, app); } };
  const H = { app, editor: ed, doc, modelDoc: doc, h: node, toast() {}, fmt: (v, d = 2) => (+v).toFixed(d), project: () => project, saveProject() {}, unitMm: () => 1000, renderLayers() {}, dugme: 'Hesapla',
    openDlg: (build) => { const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } }; build(f, () => {}, () => {}); H.dlg = f; find(f, (n) => n.tag === 'button' && textOf(n) === H.dugme).attrs.onclick(); return Promise.resolve(null); } };
  setHost(H);
  const lum = doc.addEntities('arm', [[1, 0.5], [3, 0.5], [1, 1.5], [3, 1.5]].map(([x, y]) => ins(x, y)));
  const [yuzey] = doc.addEntities('y', [pl([[0, 0], [4, 0], [4, 2], [0, 2]], { layer: 'E-AYD-HESAP', _calcsurf: { r: 'task', o: 'h', z: 0.85, n: 'Masa', ...def } })]);
  const hesap = (dugme = 'Hesapla') => { H.dugme = dugme; ed.sel = new Set(); ed.run('YUZEYHESAP'); return textOf(H.dlg); };
  const rapor = () => { const satir = [], metin = []; const D = { heading() {}, para: (t) => metin.push(t), table: (c, r) => satir.push(...r) }; for (const fn of registry.reportSections) fn(D, {}); return { satir: satir.filter((r) => r[0] === 'Masa').map((r) => r.at(-1)), metin: metin.join('\n') }; };
  return { doc, project, lum, yuzey, hesap, rapor };
}

test('YUZEYHESAP: armatür, yüzey, tip, MF ya da kural değişince rapor eski sonucu "uygun" yazmaz', () => {
  const k = kur({ E: 50, U: 0.1 });
  k.hesap();
  assert.deepEqual(k.rapor().satir, ['uygun']);
  assert.equal(currentModel().rooms.find((r) => r.name === 'Masa').ok, true);
  const bayat = (ad, neden) => {
    const r = k.rapor();
    assert.deepEqual(r.satir, ['BAYAT'], ad); assert.match(r.metin, neden, ad);
    const m = currentModel();
    assert.equal(m.rooms.find((x) => x.name === 'Masa').ok, null, ad); assert.ok(m.warnings.some((w) => /BAYAT/.test(w)), ad);
  };
  const degistir = (ad, neden, fn) => { fn(); bayat(ad, neden); k.doc.undo(); assert.deepEqual(k.rapor().satir, ['uygun'], `${ad} geri alındı`); };
  degistir('armatür silindi', /armatürler değişti/, () => k.doc.deleteIds('sil', [k.lum[0]]));
  degistir('tüm armatürler silindi', /armatürler değişti/, () => k.doc.deleteIds('sil', k.lum));
  degistir('armatür taşındı', /armatürler değişti/, () => k.doc.modifyIds('taşı', [k.lum[0]], (e) => { e.insertionPoint = { x: 9, y: 9, z: 0 }; }));
  degistir('yüzey taşındı', /hesap yüzeyi değişti/, () => k.doc.modifyIds('taşı', [k.yuzey], (e) => { e.vertices = e.vertices.map((v) => ({ ...v, x: v.x + 5 })); }));
  degistir('gereksinim değişti', /hesap yüzeyi değişti/, () => k.doc.modifyIds('ger', [k.yuzey], (e) => { e._calcsurf = { ...e._calcsurf, E: 5000 }; }));
  const tip = k.project.ext.photometry.types[0];
  tip.phi = 400; bayat('tip akısı', /armatürler değişti/); tip.phi = '';
  k.project.ext.lightcalc.params.MF = 0.5; bayat('MF', /bakım faktörü değişti/); k.project.ext.lightcalc.params.MF = 0.8;
  // ad değişikliği ve ilgisiz çizim sonucu bayatlatmaz; .vcad gidiş-dönüşünde parmak izi korunur
  k.doc.addEntities('l', [pl([[20, 20], [21, 20], [21, 21]])]);
  assert.deepEqual(k.rapor().satir, ['uygun']);
  const fp = k.doc._lightcalc.results[0].fp;
  const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(k.doc.toNative())), 'p.vcad');
  assert.equal(d2._lightcalc.results[0].fp, fp);
  assert.deepEqual(X.currentResults(d2).map((r) => [r.stale, r.unverified]), k.doc._lightcalc.results.map(() => [undefined, undefined]));
  // parmak izsiz eski kayıt: sessiz geçmez
  delete k.doc._lightcalc.results[0].fp;
  assert.match(k.rapor().metin, /güncelliği kontrol edilemedi.*Masa/);
});

test('GOREVALANI: gerekli Em boşsa yalnız Uo ile "uygun" yazılmaz', () => {
  assert.deepEqual(checkStats({ Em: 2, Uo: 0.9 }, { Em: null, Uo: 0.6 }).map((c) => [c.key, c.ok]), [['Em', null], ['Uo', true]]);
  for (const def of [{ U: 0.1 }, {}]) {
    const k = kur(def);
    k.hesap('Çizime yaz ve rapora kaydet');
    const res = k.doc._lightcalc.results;
    assert.equal(res.length, 3); assert.ok(res.every((r) => r.ok !== true), JSON.stringify(def));
    const yazi = [...k.doc.items.values()].map((i) => i.e).filter((e) => e.type === 'MTEXT').map((e) => e.text);
    assert.equal(yazi.length, 3);
    assert.ok(yazi.every((s) => !/ uygun$/.test(s)));
    assert.ok(yazi.filter((s) => /yakın çevre|arka plan/.test(s)).every((s) => /kontrol edilemedi: gerekli Em girilmemiş$|UYGUN DEĞİL$/.test(s)), yazi.join('\n'));
    assert.deepEqual(k.rapor().satir, [def.U ? 'kontrol edilemedi' : '—']);
    assert.notEqual(currentModel().rooms.find((r) => r.name === 'Masa').ok, true);
  }
  const k = kur({ U: 1 }); k.hesap();
  assert.deepEqual(k.rapor().satir, ['UYGUN DEĞİL'], 'Uo sağlanmıyorsa Em bilinmese de uygunsuzdur');
});

test('YUZEYHESAP: tipi belirsiz armatür sayısıyla kaydedilir; sağlanan sınır "uygun" yazılmaz, aşım kalır', () => {
  const iki = (x) => { const S = x.project.ext.photometry; S.types.push({ ...S.types[0], id: 'B' }); return x; }; // iki tip: varsayılan tip yok
  const k = iki(kur({ E: 50, U: 0.1 })); k.hesap(); assert.equal(k.doc._lightcalc.results[0].skipped, undefined);
  k.doc.addEntities('arm', [{ ...ins(2, 1), name: 'VC_ARMATUR_PANEL' }]); assert.match(k.hesap(), /1 armatür hesaba katılmadı/);
  const r = k.doc._lightcalc.results[0]; assert.equal(r.skipped, 1); assert.equal(r.ok ?? null, null);
  assert.deepEqual(k.rapor().satir, ['kontrol edilemedi']); assert.match(k.rapor().metin, /Hesaba katılmayan blok var.*Masa: 1/);
  const m = currentModel(); assert.equal(m.rooms.find((x) => x.name === 'Masa').ok, null); assert.ok(m.warnings.some((w) => /Hesaba katılmayan blok var.*Masa \(YÜZEYHESAP\): 1/.test(w)));
  const d2 = new CadDocument(); d2.loadNative(JSON.parse(JSON.stringify(k.doc.toNative())), 'p.vcad'); assert.equal(d2._lightcalc.results[0].skipped, 1);
  k.hesap('Çizime yaz ve rapora kaydet'); assert.ok([...k.doc.items.values()].some(({ e }) => /kontrol edilemedi: 1 armatür hesaba katılmadı/.test(e.text || '')));
  const y = iki(kur({ E: 5000, U: 0.1 })); y.doc.addEntities('arm', [{ ...ins(2, 1), name: 'VC_ARMATUR_PANEL' }]); y.hesap(); assert.deepEqual(y.rapor().satir, ['UYGUN DEĞİL']);
});
