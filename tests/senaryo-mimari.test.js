// Uçtan uca mimari proje: üç katlı kat planı komut satırından kurulur, sonra gerçek projelerdeki gibi değiştirilir. Her sayı elden hesaplanmıştır.
//   Kat: iç yüz 10 000 × 8 000, dış duvar 200 → duvar bandı 10 400 × 8 400 − 10 000 × 8 000 = 7 360 000 mm²; iç duvar x = 4 000 … 4 100 → oda 4 000 × 8 000 = 32 000 000 mm²
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { validate } from './_senaryo-denetim.js';
import { dimValue } from '../src/smartdim.js';
import { entityAreaInfo } from '../src/measuregeom.js';
import { setOverride } from '../src/dimstyle.js';
import { newTable, setText, recalc, cellPlain } from '../src/table/model.js';
import { tableInsert } from '../src/table/geom.js';
import { CadDocument } from '../src/document.js';
import { dimString } from '../src/dim/format.js';
import { vpLocked, vpOff } from '../src/layout/vp.js';
import { plotPdfMulti } from '../src/pdf.js';
import { publishJob } from '../src/plot/publish.js';
import { readPdf, streams, drawn, checkXref, len } from './fixtures/pdfread.mjs';
import { createEnv, openDocument, pickSavers } from './roundtrip/harness.js';
import { updateAllFields } from '../src/fields.js';
import { saveReport } from '../src/lossreport.js';
import { r12Report, lossLines } from '../src/savefmt.js';

const areas = (c, pattern) => c.all('HATCH').filter((e) => e.patternName === pattern).map((e) => Math.round(entityAreaInfo(e).area)).sort((a, b) => a - b);
const dims = (c) => c.all('DIMENSION').map((e) => `${e.styleName}:${Math.round(dimValue(e))}`).sort();
/** Tek kat: öznitelikli kapılar, iki ölçü stili, ilişkili taramalar, ek açıklamalı yazı, formüllü kapı çizelgesi */
function kat() {
  const c = cizim(), { ed, doc } = c;
  doc.units = 4; Object.assign(ed.r.view, { s: 0.05, cx: 5000, cy: 4000 });
  c.go('-LA', 'M', 'DUVAR', 'C', '1', '', 'LW', '0.5', '', 'M', 'KAPI', 'C', '3', '', 'M', 'YAZI', 'C', '2', '', 'M', 'OLCU', 'C', '4', '', 'M', 'TARAMA', 'C', '8', '', 'M', 'MOBILYA', 'C', '6', '', 'S', 'KAPI', '');
  c.go('L', '0,0', '900,0', '', 'A', 'C', '0,0', '900,0', '0,900', '-ATTDEF', '', 'NO', 'Kapı no', 'K0', '200,200', '150', '0', '-B', 'KAPI90', '0,0', 'ALL', '', 'CLAYER', 'DUVAR');
  c.go('REC', '0,0', '10000,8000', 'O', '200', [5000, 0], '5000,-100', '', 'L', '4000,0', '4000,8000', '', 'L', '4100,0', '4100,8000', '', 'CLAYER', 'KAPI');
  c.go('-I', 'KAPI90', '4100,1000', '', '', '', 'K1', '-I', 'KAPI90', '4100,5000', '', '', '', 'K2', '-I', 'KAPI90', '10000,3000', '', '', '90', 'K3');
  c.go('CLAYER', 'TARAMA', '-H', 'P', 'ANSI31', '50', '0', '-100,4000', '', '-H', 'P', 'ANSI37', '50', '0', '2000,4000', '', 'CLAYER', 'MOBILYA', 'REC', '500,500', '2500,2500');
  for (const [k, v] of [['DIMTXT', 2.5], ['DIMASZ', 2.5], ['DIMSCALE', 50]]) setOverride(doc, k, v);
  c.go('CLAYER', 'OLCU', '-DIMSTYLE', 'S', 'MIM50', 'DLI', '0,0', '4000,0', '2000,-600', 'DCO', '4100,0', '10000,0', '', '');
  setOverride(doc, 'DIMSCALE', 100); c.go('-DIMSTYLE', 'S', 'MIM100', 'DLI', '0,0', '10000,0', '5000,-1500');
  c.go('CLAYER', 'YAZI', 'CANNOSCALE', '1:50', 'TEXT', 'J', 'MC', '2000,3500', '125', '0', 'YATAK ODASI', '');
  ed.sel.add(doc.order.at(-1)); c.go('ANNOTATIVE', ''); ed.sel.clear();
  const T = newTable({ rows: 5, cols: 4 });
  [['Kapı çizelgesi'], ['No', 'En', 'Boy', 'Alan'], ['K1', '0.9', '2.1', '=B3*C3'], ['K2', '0.9', '2.1', '=B4*C4'], ['Toplam', '', '', '=SUM(D3:D4)']].forEach((r, i) => r.forEach((s, j) => setText(T, i, j, s)));
  recalc(T); assert.deepEqual([2, 3, 4].map((r) => cellPlain(T.cells[r][3])), ['1.89', '1.89', '3.78']); // 0,9 × 2,1; ikisinin toplamı
  doc.addEntities('Tablo', [tableInsert(doc, T, [12000, 8000], { layer: 'YAZI' })]);
  assert.deepEqual(c.errs(), []);
  return c;
}
const duvar = (c, x0, x1, dx) => c.go('S', 'C', `${x0},-50`, `${x1},8050`, '', '0,0', `${dx},0`);
/** Üç kat: ikinci kat 20 m sağda kopya, üçüncü kat x = −5 000 eksenine göre aynası */
function bina() {
  const c = kat();
  duvar(c, 3900, 4950, 500); // iç duvar 500 sağa: oda 4 500 × 8 000
  assert.deepEqual(areas(c, 'ANSI37'), [36000000]);
  c.go('CO', 'ALL', '', '0,0', '20000,0', '', 'MI', 'W', '-3000,-3000', '19000,12000', '', '-5000,0', '-5000,1000', 'N');
  assert.equal(c.doc.order.length, 48); assert.deepEqual(c.errs(), []);
  return c;
}

test('kopyalanan ve aynalanan katta duvar taşınınca taramalar kendi odasında ve ilişkili kalır', () => {
  for (const [x0, x1, dx] of [[4400, 5450, 500], [24400, 25450, 500], [-15450, -14450, -500]]) {
    const c = bina(), before = JSON.stringify(c.all());
    duvar(c, x0, x1, dx);
    assert.deepEqual(areas(c, 'ANSI31'), [7360000, 7360000, 7360000], `duvar bandı, x = ${x0}`);
    assert.deepEqual(areas(c, 'ANSI37'), [36000000, 36000000, 40000000], `oda, x = ${x0}`); // 5 000 × 8 000
    assert.ok(c.all('HATCH').every((e) => e._hassoc), 'ilişki sürer');
    assert.deepEqual(dims(c), ['MIM100:10000', 'MIM100:10000', 'MIM100:10000', 'MIM50:100', 'MIM50:100', 'MIM50:100', 'MIM50:4500', 'MIM50:4500', 'MIM50:4900', 'MIM50:5000', 'MIM50:5400', 'MIM50:5400']);
    validate(c.doc, { inserts: 12, dims: 12 });
    const after = JSON.stringify(c.all()); c.go('U'); assert.equal(JSON.stringify(c.all()), before); c.go('REDO'); assert.equal(JSON.stringify(c.all()), after);
  }
});

// ---------------------------------------------------------------- pafta, dosya
/** A3'te 1:50 kat planı, A1'de 1:100 iki kat; MOBILYA yalnız A3 penceresinde donuk */
function paftalar(c) {
  const { doc, app } = c;
  c.go('-LAYOUT', 'N', 'A3-50', 'LO', 'S', 'A3-50', 'E', 'ALL', '', 'MV', '20,60', '@240,200', 'MS', 'Z', 'C', '5000,4000', '8000', 'Z', '1/50XP', 'PS', 'MV', 'L', 'ON', 'ALL', '');
  c.go('VPLAYER', 'F', 'MOBILYA,TARAMA', 'A', '');
  c.go('-LAYOUT', 'N', 'A1-100', 'LO', 'S', 'A1-100', 'E', 'ALL', ''); doc.layouts[1].max = { x: 841, y: 594 };
  c.go('MV', '20,60', '@780,200', 'MS', 'Z', 'C', '10000,4000', '8000', 'Z', '1/100XP', 'PS');
  app.setLayout(-1);
  assert.deepEqual(doc.layouts.map((L) => L.viewports.map((v) => [Math.round(v.viewHeight / v.height), v.width, v.height])), [[[50, 240, 200]], [[100, 780, 200]]]);
  assert.deepEqual(c.errs(), []);
  return c;
}
const vcad = (doc) => { const d = new CadDocument(); d.loadNative(JSON.parse(JSON.stringify(doc.toNative({}))), 'x.vcad', {}); return d; };

test('DXF R12 kaybı: yalnız pencere taşıyan paftalar, tablolar, ek açıklama ölçekleri ve alanlar kaydetmeden önce söylenir', () => {
  const c = paftalar(kat());
  for (const [ad, doc] of [['çizilen', c.doc], ['yeniden açılan', vcad(c.doc)]]) {
    const { lost, changed } = lossLines(r12Report(doc)), L = lost.join('\n'), C = changed.join('\n');
    assert.match(L, /Paftalar bu biçimde yazılmaz.*: 2$/m, ad);
    assert.match(L, /Ek açıklama ölçekleri yazılmaz.*: 1 nesne$/m, ad);
    assert.match(C, /formülleri yazılmaz: 1$/m, ad);
    assert.doesNotMatch(C, /Alanlar/);
  }
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'TEXT', layer: '0', text: '80', _fld: '%<HESAP:8*10>%', startPoint: { x: 0, y: 0, z: 0 }, textHeight: 2.5 }]);
  assert.match(lossLines(r12Report(d)).changed.join('\n'), /Alanlar düz yazıya dönüşür.*: 1 nesne/);
});

test('mm plan metreye çevrilir: bütün değerler 1/1000 olur, otomatik haneli ölçüler "5" değil "4,5" yazar', () => {
  const c = paftalar(bina()), { doc } = c, yazi = () => [...new Set(c.all('DIMENSION').map((e) => `${e.styleName} ${dimString(e, dimValue(e))}`))].sort();
  // elle 0 hane verilmiş ölçü (özellik / DIMOVERRIDE) birim değişince de öyle kalır
  const elle = doc.order.find((id) => doc.items.get(id).e.type === 'DIMENSION');
  const [sabit] = doc.addEntities('x', [{ ...structuredClone(doc.items.get(elle).e), uid: undefined, _dassoc: undefined, _dovr: { DIMDEC: 0 }, definitionPoint: { x: 0, y: -9000, z: 0 } }]);
  assert.deepEqual(yazi(), ['MIM100 10000', 'MIM50 100', 'MIM50 4500', 'MIM50 5400']);
  const mm = JSON.stringify([doc.units, c.all()]);
  c.go('-UNITS', 'Metre'); assert.equal(doc.units, 6);
  c.go('U'); assert.ok(JSON.stringify([doc.units, c.all()]) === mm, 'tek geri al: birim ve yazılar birlikte döner');
  c.go('REDO'); assert.equal(doc.units, 6);
  c.go('SC', 'ALL', '', '0,0', '0.001');
  assert.equal(doc.items.get(sabit).e._prec, 0); doc.deleteIds('x', [sabit]);
  assert.deepEqual(yazi(), ['MIM100 10', 'MIM50 0,1', 'MIM50 4,5', 'MIM50 5,4']);
  assert.deepEqual(c.all('HATCH').map((e) => +entityAreaInfo(e).area.toFixed(6)).sort((a, b) => a - b), [7.36, 7.36, 7.36, 36, 36, 36]);
  assert.deepEqual([...new Set(c.all('TEXT').map((e) => +e.textHeight.toFixed(6)))], [0.125]); // 2,5 mm × 50
  assert.deepEqual(c.errs(), []); validate(doc, { dims: 12 });
});

const ozet = (doc) => ({ // dosya gidiş-dönüşünde aynı kalması gerekenler
  birim: doc.units, sinir: doc.extents().map(Math.round), katman: [...doc.layers.values()].filter((L) => L.name !== 'Defpoints').map((L) => [L.name, L.color, L.lw ?? null, L.plot !== false].join(' ')).sort(),
  tarama: [...doc.items.values()].filter((i) => i.e.type === 'HATCH').map((i) => `${i.e.patternName} ${Math.round(entityAreaInfo(i.e).area)} ${i.e.layer}`).sort(),
  olcu: [...doc.items.values()].filter((i) => i.e.type === 'DIMENSION').map((i) => `${i.e.styleName} ${Math.round(dimValue(i.e))} ${i.e._dimTxt}`).sort(),
  kapi: [...doc.items.values()].filter((i) => i.e.name === 'KAPI90').map((i) => [Math.round(i.e.insertionPoint.x), Math.round(i.e.insertionPoint.y), i.e.yScale, ...i.e.attribs.map((a) => a.text?.text ?? a.text)].join(' ')).sort(),
  tablo: [...doc.items.values()].filter((i) => i.e._tbl).map((i) => i.e._tbl.cells.map((r) => r.map((x) => cellPlain(x) + (x?.f || '')).join('|')).join('/')).sort(),
  yazi: [...doc.items.values()].filter((i) => i.e.type === 'TEXT').map((i) => [i.e.text, i.e.textHeight, i.e._anno?.scales].join(' ')).sort(),
  pafta: doc.layouts.map((L) => [L.name, L.max.x, L.max.y, ...L.viewports.map((v) => [Math.round(v.viewHeight / v.height), Math.round(v.displayCenter.x), vpLocked(v), vpOff(v), [...(v.frozenLayers || [])].sort()].join(' '))].join(' | ')),
});
/** Paftaların PDF'i: sayfa boyutu (mm), en uzun çizgi (mm), yazıda oda adının kaç kez geçtiği */
async function basim(doc) {
  const job = publishJob(['A3-50', 'A1-100'].map((n) => ({ sheet: { id: n, layout: n, label: n, include: true, setup: {} }, doc, group: '' })), {});
  const bytes = await plotPdfMulti(job.pages, 'x', { outline: job.outline }), pdf = await readPdf(bytes);
  assert.equal(checkXref(bytes), null);
  const uzun = streams(bytes).map((s) => { try { return Math.max(0, ...drawn(s).filter((o) => o.op === 'S').flatMap((o) => o.pts.map(len)).filter(Number.isFinite)); } catch { return 0; } }).filter((x) => x > 0);
  return { sayfa: pdf.pages.map((p) => [Math.round(p.w), Math.round(p.h)]), uzun: uzun.map((x) => +x.toFixed(1)), oda: pdf.pages.map((p) => String(p.text).split('YATAK ODASI').length - 1) };
}

test('.vcad, DXF 2004 / 2018 ve DWG: değerler, donuk katman ve her paftanın çıktısı aynı kalır', async () => {
  const env = await createEnv(), c = paftalar(bina()), { doc } = c;
  c.go('-RENAME', 'LA', 'TARAMA', 'A-TARAMA'); // pencerede donuk katmanın adı değişir
  assert.deepEqual([...doc.layouts[0].viewports[0].frozenLayers].sort(), ['A-TARAMA', 'MOBILYA']);
  const o = ozet(doc), b = await basim(doc);
  assert.deepEqual(b.sayfa, [[420, 297], [841, 594]]);
  assert.deepEqual(b.uzun, [208, 104]); // dış duvar 10 400 mm: 1:50'de 208, 1:100'de 104 mm
  assert.deepEqual(b.oda, [1, 3]);
  const save = (id) => pickSavers(env, [id])[0];
  for (const [ad, d] of [['vcad', vcad(doc)], ...await Promise.all(['dxf2004', 'dxf2018', 'dwg2000-wasm'].filter((id) => !save(id).skip).map(async (id) => [id, openDocument(env, `x.${save(id).ext}`, await save(id).save({ env, doc })).doc]))]) {
    assert.deepEqual(ozet(d), o, ad); assert.deepEqual(await basim(d), b, ad);
  }
});

test('DWG: ikinci paftanın pencereleri açık, kapatılmış pencere kapalı açılır', async () => {
  const env = await createEnv(), VP = (x, o) => ({ type: 'VIEWPORT', layer: '0', viewportCenter: { x, y: 100, z: 0 }, width: 100, height: 100, status: 1, viewportId: 0, targetPoint: { x: 0, y: 0, z: 0 }, displayCenter: { x: 5, y: 0 }, viewHeight: 50, ...o });
  const doc = new CadDocument(); doc.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 9, y: 0, z: 0 } }]);
  doc.layouts = ['A', 'B', 'C'].map((name, i) => ({ name, tab: i + 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [VP(60), VP(200, { off: i !== 2 })] }));
  for (const S of pickSavers(env, ['dwg2000-js', 'dwg2000-wasm']).filter((s) => !s.skip)) {
    const d = openDocument(env, 'x.dwg', await S.save({ env, doc })).doc;
    assert.deepEqual(d.layouts.map((L) => L.viewports.map(vpOff)), [[false, true], [false, true], [false, false]], S.id);
  }
});

test('oda ile alan etiketi birlikte kopyalanır ya da aynalanırsa kopyanın etiketi kopya odayı yazar', () => {
  const c = cizim(), { doc, ed } = c, ALAN = '%<NESNE:FODA.ALAN>%';
  const yaz = () => { updateAllFields(doc, { event: 'manual' }); return c.all('TEXT').map((e) => Number(e.text.replace(/,.*/, '').replace(/D/g, ''))); };
  c.go('REC', '0,0', '4000,8000'); c.all()[0]._fid = 'FODA';
  doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: ALAN, startPoint: { x: 2000, y: 4000, z: 0 }, textHeight: 200 }]);
  assert.deepEqual(yaz(), [32000000]);
  c.go('CO', 'ALL', '', '0,0', '10000,0', '20000,0', '', 'MI', 'W', '-100,-100', '4100,8100', '', '-1000,0', '-1000,1000', 'N');
  assert.equal(doc.order.length, 8); assert.equal(new Set(c.all('LWPOLYLINE').map((e) => e._fid)).size, 4);
  c.go('S', 'C', '13000,-50', '14500,8050', '', '0,0', '1000,0', 'S', 'C', '-6500,-50', '-5500,8050', '', '0,0', '-2000,0'); // 5 000 × 8 000 ve 6 000 × 8 000
  assert.deepEqual(yaz(), [32000000, 40000000, 32000000, 48000000]);
  // yalnız etiket kopyalanırsa özgün oda izlenir
  const [t] = doc.order.filter((id) => doc.items.get(id).e.type === 'TEXT'); ed.sel.clear(); ed.sel.add(t); c.go('CO', '0,0', '0,20000', '');
  assert.equal(yaz().at(-1), 32000000); assert.match(c.last('TEXT')._fld, /:FODA[.]/);
});

test('ölçü stili hiç kurulmamış çizimde de birim değişince otomatik hane sayısı izlenir; seçilmiş hane sayısı değişmez', () => {
  const c = cizim(), { doc } = c, yaz = () => dimString(c.last('DIMENSION'), dimValue(c.last('DIMENSION')));
  c.go('DLI', '0,0', '4.5,0', '2,-1'); assert.equal(yaz(), '5');
  c.go('-UNITS', 'Metre'); assert.equal(yaz(), '4,5'); c.go('-UNITS', 'MM'); assert.equal(yaz(), '5');
  c.app.dimStyle = { prec: 0 }; c.go('-UNITS', 'Metre'); assert.equal(yaz(), '5');
});

test('blok yapılan kattaki ölçüler DXF ve DWG kaydında ölçü olarak kalır; blokta patlayan gösterge ve yay ölçüsü kayıp raporunda sayılır', async () => {
  const env = await createEnv(), c = bina(), { doc } = c;
  c.go('-B', 'KAT', '0,0', 'ALL', '', '-I', 'KAT', '0,0', '', '', '', '-I', 'KAT', '0,20000', '', '', ''); assert.deepEqual(c.errs(), []);
  const say = (d) => d.blocks.get('KAT').entities.reduce((o, e) => ({ ...o, [e.type]: (o[e.type] || 0) + 1 }), {});
  const olcu = (d) => d.blocks.get('KAT').entities.filter((e) => e.type === 'DIMENSION').map((e) => `${e.styleName} ${Math.round(dimValue(e))}`).sort();
  const o = say(doc); assert.equal(o.DIMENSION, 12);
  for (const S of pickSavers(env, ['dxf2004', 'dxf2018', 'dwg2000-wasm']).filter((s) => !s.skip)) {
    const d = openDocument(env, `x.${S.ext}`, await S.save({ env, doc })).doc;
    assert.deepEqual(say(d), o, S.id); assert.deepEqual(olcu(d), olcu(doc), S.id); assert.deepEqual(d.extents().map(Math.round), doc.extents().map(Math.round), S.id);
  }
  assert.equal(saveReport(doc).converted.DIMENSION, undefined);
  doc.blocks.get('KAT').entities.push({ type: 'DIMENSION', _native: true, _kind: 'arclen', layer: '0' }, { type: 'MULTILEADER', _ml: {}, layer: '0' });
  const r = saveReport(doc).converted; assert.deepEqual([r.DIMENSION, r.MULTILEADER], [1, 1]);
});
