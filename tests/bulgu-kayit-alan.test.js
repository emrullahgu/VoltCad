// kayit: "yeni alan kaydedilmiyor" hatasını kendiliğinden yakalayan kalıcı sınama. Bilgi elle listeden değil koddan üretilir:
//   1. src taranır: belgeye yazılan her doc._x / doc.vcX / doc.x alanı ya SAKLANIR (hangi .vcad kancasıyla) ya da GEÇİCİ (nedeniyle) olmalı
//   2. saklanan alanların ve bütün .vcad kancalarının örnek verisi kaydet → aç → kaydet sonunda aynı kalır
//   3. DXF'e yazılmayan kanca verisi kayıttan önce adıyla söylenir (src/docdata.js sınıflaması)
//   4. çizim kapsamlı sistem değişkenleri · 5. serbest alanlar · 6. gerçek çizimlerde tam karşılaştırma
// Bu dosya düştüyse: yeni alanı .vcad'e yazın (registerNativeHook) ve aşağıya bir satır ekleyin; gerçekten geçiciyse GEÇİCİ'ye nedenini yazın.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createEnv, openDocument, sampleSources, ROOT } from './roundtrip/harness.js';
import { buildFixtures } from './roundtrip/fixtures.js';
import { CadDocument } from '../src/document.js';
import { registry as EXT, setHost } from '../src/ext-api.js';
import { SYSVARS, savedWithDrawing } from '../src/sysvars.js';
import { encodeVcad } from '../src/vcadfile.js';
import { readProject } from '../src/vcadrecover.js';
import { DXF_HAS, DXF_LACKS } from '../src/docdata.js';
import { createGroup } from '../src/groups.js';

const env = await createEnv({ fork: false });
const quiet = (f) => { const s = { ...console }; console.log = console.warn = console.info = console.error = () => {}; try { return f(); } finally { Object.assign(console, s); } };
const host = (doc) => { quiet(() => setHost({ app: { message() {} }, editor: {}, modelDoc: doc, doc, toast() {}, h: () => ({}), openDlg: async () => null, project: () => ({ list: [], cur: 0 }) })); return doc; };
const J = (o) => (o === undefined ? undefined : JSON.parse(JSON.stringify(o)));
const pack = (o) => { const p = encodeVcad(o), u8 = typeof p.data === 'string' ? new TextEncoder().encode(p.data) : p.data; return readProject(u8.slice().buffer).obj; };
const reopen = (doc, extra) => { const o = pack(doc.toNative(extra)), d = host(new CadDocument()); quiet(() => d.loadNative(o, 'a.vcad')); return d; };
const LN = (x = 1, o = {}) => ({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x, y: 0, z: 0 }, ...o });

// ---------------------------------------------------------------- tablolar
/** .vcad kancası → örnek veri (kancanın load biçimi) */
const ID22 = 'abcdefghijklmnopqrstuv';
const ORNEK = {
  actrec: { sysvars: { DIMASSOC: 1, USERI1: 5, FILLETRAD: 7 }, macros: [] },
  scalelist: { v: 1, list: [{ name: 'Plan 1:33', paper: 1, drawing: 33 }, { name: '1:1', paper: 1, drawing: 1 }] },
  annoscale: { cur: '1:50', auto: -1, textH: 3 },
  mleader: { NOT: { h: 4 } },
  layerstates: { states: [{ name: 'Baskı', layers: [{ name: '0', color: '#ff0000' }] }], filters: [{ name: 'F', type: 'prop' }] },
  dimstyle: { tbl: { A: { DIMTXT: 3 } }, cur: 'A', ovr: { DIMASZ: 2 } },
  blockify: { tol: 0.01, mirror: false },
  cloud: { server: 'https://ornek.test', projectId: ID22, folderId: ID22, baseRev: 3, name: 'x' },
  time: { created: 1000, updated: 2000, edit: 3000 },
  raster: { vars: { frame: 2 }, unused: [{ path: 'a.png' }] },
  layereval: { mode: 2, base: ['0'] },
  compare: { opts: { reverse: true, ignore: [] } },
  constraints2: { params: [{ name: 'a', expr: '10', unit: 'none', desc: 'boy' }] },
  crossref: { maxList: 7 },
  srcHdr: { LUPREC: 3 },
  dxfpass: { keys: { UYG: '1' }, objs: { 1: [[0, 'DICTIONARY'], [5, '1']] } },
  dxfnative: { syms: { a: 1 }, ml: [], scales: [], lostObj: { SUN: 1 } },
  rules: { disabledPacks: ['erc'], ignored: {} },
  emergency: { params: { MF: 0.7 } },
  erc: { blocks: {}, matrix: { 'OUT|OUT': 'error' } },
  revisions: { list: [{ id: 'r1', rev: '1', desc: 'İlk' }] },
  version: { id: 'v1', name: 'Rev A', t: 1000, approved: { by: 'Müşteri', t: 2000 }, derived: true },
  scenes: { dali: { lines: [{ id: 'h1', name: 'Hat 1' }] } },
  renderscene: { format: 'vcrender', v: 1, unit: { name: 'mm', m: 0.001 }, origin: [0, 0, 0], cameras: [], activeCamera: null, lights: [], lightScene: null, materials: {}, extras: { not: 1 } },
  ifc: { models: [{ id: 'm', summary: { storeys: [] } }] },
  ifcout: { projectName: 'P' },
  i18n: { out: 'en' },
  lightauto: { records: [{ date: '2026-01-01', kind: 'aylik', result: 'ok' }] },
  lightcalc: { results: [] },
  vmac: { lib: [], inst: [{ id: 'i1', name: 'Motor' }] },
  net: { sources: [{ id: 's1', name: 'Trafo', kind: 'grid' }] },
  pdfframe: 2,
  plcpages: { pages: [{ pid: 'p1', name: 'S1' }] },
  plc: { stations: [{ uid: ID22 + 'abc', name: 'A1' }] },
  plotstyle: { table: 'monochrome.ctb', layers: { 0: 'S1' } },
  pagesetups: { named: { A: { paper: 'A3' } }, current: {} },
  limits: [0, 0, 420, 297],
  proxyloss: { ent: 2, obj: 1 },
  radiosity: { list: [{ roomId: 'oda-1', x: 1 }] },
  refdes: { nodes: [{ p: '=', code: 'A1', desc: 'Ana' }] },
  sc2: { tol: 6 },
  schemgen: { pages: [{ pid: 'p1', name: 'S1' }] },
  schemnet: { tol: 2 },
  section3d: { on: true, z: 3 },
  tray3d: { settings: { fillWarn: 0.3 }, sel: { a: { on: true, od: 12 } } },
  tablestyles: { cur: 'Pano', tbl: { Pano: { hm: 2 } }, src: { Pano: { hm: 1 } } },
  x2: { dwg: true, dwgLost: 2, dyn: ['KAPI'], layers: { A: { xdict: '1F' } } },
  views: { list: [{ name: 'V1', cx: 1, cy: 2, w: 10, h: 10 }] },
  lispdict: null,
};
/** Veri taşımayan ya da örneği başka sınamada olan kancalar */
const VERISIZ = {
  openguard: 'yalnız açılış işareti', dxfpatch: 'kaynak DXF metni bilerek saklanmaz', rasterui: 'açılış denetimi', fieldsopen: 'yalnız açılış işareti', layerp: 'geri alma yığını', recover: 'yükleme sayacı', xref: 'yalnız çözümleme',
  vpoff: 'yalnız açılış sorusu: tests/pencere-kapali.test.js', bedit: 'açık oturum: tests/block-ext2.test.js', lightcalc: 'yüzeyi olmayan sonuç düşer: tests/lighting.test.js', lispdict: 'tests/vlisp.test.js',
};
/** Belge alanı → nereye yazıldığı: '.vcad üst düzeyi' ya da kanca anahtarı */
const SAKLANAN = {
  uid: '', units: '', ltscale: '', psltscale: '', layers: '', groups: '', constraints: '', layouts: '', order: '', ltypes: '', textStyles: '', blocks: '',
  vtiles: 'view', vtileSaved: 'view', vtilePrev: 'view', // packView: src/layout/tiles.js
  header: 'actrec', annoscale: 'annoscale', _scaleList: 'scalelist', _mlStyles: 'mleader', layerStates: 'layerstates', layerFilters: 'layerstates', _dimStyles: 'dimstyle', _blockifyOpts: 'blockify',
  _raster: 'raster', _layerEval: 'layereval', vcParams: 'constraints2', _cid: 'constraints2', vcCrossref: 'crossref', _srcHdr: 'srcHdr', _passNod: 'dxfpass', _nat: 'dxfnative', vcErc: 'erc', vcRevisions: 'revisions', vcVersion: 'version',
  _ifc: 'ifc', _ifcout: 'ifcout', i18nOut: 'i18n', i18nOutPicked: 'i18n', _lightcalc: 'lightcalc', vcVmac: 'vmac', net: 'net', _pdfFrame: 'pdfframe', vcPlcPages: 'plcpages', vcPlc: 'plc', _plotStyle: 'plotstyle',
  _pageSetups: 'pagesetups', proxyLoss: 'proxyloss', _radiosityPending: 'radiosity', vcRefdes: 'refdes', sc2: 'sc2', vcSchemgen: 'schemgen', vcSchemnet: 'schemnet', _section3d: 'section3d', _tray3d: 'tray3d',
  tableStyles: 'tablestyles', _tblSrc: 'tablestyles', _x2: 'x2', views: 'views', vcLispDict: 'lispdict',
};
/** Bilerek saklanmayan belge alanları ve nedeni */
const GECICI = {
  name: 'dosya adı', dirty: 'oturum', redoStack: 'oturum', items: 'entities olarak yazılır', _acdsSab: 'kaynak DXF metniyle geçerli', _agentUnstable: 'oturum', _damaged: 'açılan dosyanın durumu',
  _dwgInplace: 'yalnız kaynak DWG ile geçerli', _dwgSrc: 'kaynak DWG baytları', _fieldFile: 'PUBLISH için ayrı yüklenen çizimin dosyası (alanlar); her yüklemede yeniden yazılır, o kopya kaydedilmez', _isoHidden: 'geçici gizleme (AutoCAD de saklamaz)', _pdfDefs: 'yükleme sırasında tüketilir', _srcDxf: 'kaynak metin', _srcSnap: 'kaynak metin',
  _srcReject: 'kaynak metin', _tplDxf: 'şablon kaynağı', _tableRename: 'yükleme sırasında tüketilir', _tblS: 'yazım sırasında', _x2Base: 'yükleme anının görüntüsü',
  _xclipQ: 'yükleme kuyruğu', _xrefUnl: 'yükleme sırasında tüketilir', _fieldFile: 'yalnız yayım (PUBLISH) için açılan geçici belgede: dosyanın kendi adı ve yolu',
};
/** Taramada belge sanılan başka nesneler (d, m, md kısa adları) */
const BELGE_DEGIL = new Set(['_cb', '_partial', '_txtRot', 'clientID', 'isLocked', 'locators', 'sections', 'onchange', 'value']);

// ---------------------------------------------------------------- 1. kaynak taraması
function* sources(dir = path.join(ROOT, 'src')) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) { if (f.name !== 'locales') yield* sources(p); } else if (f.name.endsWith('.js')) yield p;
  }
}
/** Belge değişkenine yazılan alanlar → ilk geçtiği dosya. Uzun adlar her alan için, kısa adlar yalnız _x / vcX için sayılır */
export function docFields(text, file, out = new Map()) {
  const s = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1');
  for (const m of s.matchAll(/(?<![\w.$])(doc|modelDoc|mdoc|md|main|root|dst|d|m)(?:\(\))?\.([A-Za-z_$][\w$]*)\s*(?:\?\?=|\|\|=|=(?![=>]))/g)) {
    if ((/^(doc|modelDoc|mdoc|md)$/.test(m[1]) || /^(_[a-zA-Z]|vc[A-Z])/.test(m[2])) && !out.has(m[2])) out.set(m[2], file);
  }
  return out;
}
test('belgeye yazılan her alan sınıflanmış: ya .vcad\'e yazılır ya da nedeni belli bir geçicidir', () => {
  const found = new Map();
  for (const p of sources()) docFields(fs.readFileSync(p, 'utf8'), path.relative(ROOT, p).split(path.sep).join('/'), found);
  assert.ok(found.size > 60, 'tarama çalışıyor');
  const unknown = [...found].filter(([k]) => !(k in SAKLANAN) && !(k in GECICI) && !BELGE_DEGIL.has(k)).map(([k, f]) => `doc.${k} (${f})`);
  assert.deepEqual(unknown, [], 'yeni belge alanı: kaydedildiğinden emin olun, sonra bu dosyadaki tabloya ekleyin');
  // kurucuda açılan alanlar da (doc.x = … yazılmasa bile)
  const own = Object.keys(new CadDocument()).filter((k) => !(k in SAKLANAN) && !(k in GECICI) && !['undoStack', 'listeners', 'grid', 'hatchItems', 'tessUsed', 'truncated'].includes(k));
  assert.deepEqual(own, []);
  // sınama kör değil: yeni bir alan gerçekten yakalanır
  assert.deepEqual([...docFields('function f(doc) { doc._yeniAlan = 1; }\nmd.vcYeni ??= {};', 'x.js').keys()], ['_yeniAlan', 'vcYeni']);
});
test('tablolar güncel: silinmiş alan ya da kanca kalmadı', () => {
  const keys = new Set(EXT.nativeHooks.map((h) => h.key));
  for (const [f, k] of Object.entries(SAKLANAN)) assert.ok(!k || k === 'view' || keys.has(k), `${f} → ${k}`);
  for (const k of [...Object.keys(ORNEK), ...Object.keys(VERISIZ)]) assert.ok(keys.has(k), k);
  for (const k of [...DXF_HAS, ...Object.keys(DXF_LACKS)]) assert.ok(keys.has(k), 'src/docdata.js: ' + k);
});

// ---------------------------------------------------------------- 2. ve 3. kancalar
test('her .vcad kancasının verisi kaydet → aç → kaydet sonunda aynı kalır ve belge alanı geri gelir', () => {
  const bad = [];
  for (const h of EXT.nativeHooks) {
    if (h.key in VERISIZ) continue;
    if (!ORNEK[h.key]) { bad.push(`${h.key}: örnek veri yok (ORNEK tablosuna ekleyin)`); continue; }
    const d = host(new CadDocument()); d.emit('load'); d.addEntities('a', [LN()]);
    quiet(() => h.load(d, structuredClone(ORNEK[h.key])));
    const a = J(h.save(d));
    if (a === undefined || a === null) { bad.push(`${h.key}: örnek veri kancaya ulaşmadı`); continue; }
    for (const [f, k] of Object.entries(SAKLANAN)) if (k === h.key && !['_cid', 'i18nOutPicked'].includes(f) && d[f] == null) bad.push(`${h.key}: örnek doc.${f} alanını doldurmuyor`);
    const e = reopen(d), b = J(h.save(e));
    if (h.key === 'time') { delete a.edit; delete b.edit; }
    try { assert.deepEqual(b, a); } catch (err) { bad.push(`${h.key}: ${err.message.slice(0, 400)}`); }
    for (const [f, k] of Object.entries(SAKLANAN)) if (k === h.key && !['_cid', 'header'].includes(f)) { try { assert.deepEqual(J(e[f]), J(d[f])); } catch { bad.push(`doc.${f} geri gelmedi (${h.key})`); } }
  }
  assert.deepEqual(bad, []);
});
test('DXF: her kanca sınıflanmış — taşınan ya da kayıttan önce adıyla söylenen', () => {
  assert.deepEqual(EXT.nativeHooks.map((h) => h.key).filter((k) => !DXF_HAS.has(k) && !DXF_LACKS[k]), [], 'src/docdata.js');
  assert.deepEqual(Object.keys(DXF_LACKS).filter((k) => DXF_HAS.has(k)), []);
});

// ---------------------------------------------------------------- 4. sistem değişkenleri
/** Çizim kapsamlı ama docExt.actrec'e girmeyenler: nerede saklandığı ya da neden saklanmadığı */
const DEGISKEN = {
  CLAYER: 'current.layer', TEXTSIZE: 'current.textSize', INSUNITS: 'units', LTSCALE: 'ltscale', PSLTSCALE: 'psltscale',
  CANNOSCALE: 'annoscale', ANNOAUTOSCALE: 'annoscale', ANNOALLVISIBLE: 'annoscale', VCANNONEW: 'annoscale',
  ORTHOMODE: 'kullanıcı tercihi', GRIDMODE: 'kullanıcı tercihi', GRIDUNIT: 'kullanıcı tercihi', SNAPMODE: 'kullanıcı tercihi', SNAPUNIT: 'kullanıcı tercihi',
  SNAPSTYL: 'sekme durumu', SNAPISOPAIR: 'sekme durumu', SNAPANG: 'sekme durumu', SNAPBASE: 'sekme durumu',
};
test('çizim kapsamlı her sistem değişkeni .vcad ile saklanır ya da nedeni bellidir', () => {
  const vars = Object.values(SYSVARS.entries).filter((e) => e.scope === 'drawing' && !e.readOnly);
  assert.deepEqual(vars.filter((e) => !savedWithDrawing(e) && !DEGISKEN[e.name]).map((e) => e.name), []);
  const bad = [];
  for (const e of vars.filter((x) => savedWithDrawing(x) && x.type !== 'string' && x.type !== 'point')) {
    const d = host(new CadDocument()), c = { doc: d }, was = SYSVARS.get(e.name, c);
    let v; for (const x of [1, 2, 3, 0, 0.5, 13, 5, 6]) { if (x === was) continue; try { SYSVARS.set(e.name, x, { ctx: c }); v = SYSVARS.get(e.name, c); if (v !== was) break; } catch { /* aralık dışı */ } }
    if (v === undefined || v === was) { bad.push(e.name + ': denenecek değer bulunamadı'); continue; }
    const o = pack(d.toNative());
    try { SYSVARS.set(e.name, was, { ctx: c }); } catch { /* yok say */ }
    const n = host(new CadDocument()); quiet(() => n.loadNative(o, 'a.vcad'));
    const got = SYSVARS.get(e.name, { doc: n });
    if (got !== v) bad.push(`${e.name}: ${v} → ${got}`);
    if (!e.get) e.value = was;
  }
  assert.deepEqual(bad, []);
});

// ---------------------------------------------------------------- 5. serbest alanlar
test('nesne, blok, katman, çizgi tipi, yazı stili, pafta, pencere, pano ve proje verisindeki yeni alan düşmez', () => {
  const d = host(new CadDocument()), X = { a: [1, { b: 'ğ' }], c: null };
  const [id, id2] = d.addEntities('a', [LN(1, { _yeni: X, yeni: 1 }), LN(2)]);
  d.addLayer('K').yeni = X; d.ltypes.set('YENI', { name: 'YENI', pattern: [1, -1], total: 2, yeni: X }); d.textStyles.set('Y', { name: 'Y', font: 'a.ttf', yeni: X });
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0 }, entities: [LN(3, { _yeni: X })], _yeni: X });
  d.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 1, y: 1 }, _yeni: X, entities: [LN(4, { _yeni: X })], viewports: [{ type: 'VIEWPORT', viewportCenter: { x: 0, y: 0 }, width: 5, height: 5, viewHeight: 5, displayCenter: { x: 0, y: 0 }, _yeni: X }] });
  d.constraints.push({ id: 4, type: 'parallel', a: { id }, b: { id: id2 }, yeni: X });
  const g = createGroup(d, { name: 'G', desc: 'x', ids: [id] }), panels = { cur: 0, list: [{ name: 'ADP', yeni: X, circuits: [{ no: 1, yeni: X }] }], ext: { yeniHesap: X }, yeni: X };
  for (const paper of [false, true]) { // paftası açılmış ve açılmamış belge aynı şeyi yazar
    if (paper) d.paperDoc(d.layouts[0]);
    const o = pack(d.toNative({ panels })), e = host(new CadDocument()); quiet(() => e.loadNative(o, 'a.vcad'));
    assert.deepEqual(o.panels, panels);
    for (const v of [[...e.items.values()][0].e._yeni, e.layers.get('K').yeni, e.ltypes.get('YENI').yeni, e.textStyles.get('Y').yeni, e.blocks.get('B')._yeni, e.blocks.get('B').entities[0]._yeni,
      e.layouts[0]._yeni, e.layouts[0].entities[0]._yeni, e.layouts[0].viewports[0]._yeni, e.constraints[0].yeni]) assert.deepEqual(v, X);
    assert.deepEqual(Object.keys([...e.groups.values()][0]).sort(), Object.keys(g).sort(), 'grup alanları');
  }
});

// ---------------------------------------------------------------- 6. gerçek çizimler
const YOK = /^\.(idMap|groups\.\d+\.ids|docExt\.time|docExt\.x2\.(views|ovr))/; // oturum kimlikleri, süre; x2.views → 'views', x2.ovr → pencerenin layerOvr alanı
function diff(a, b, p = '', out = []) {
  if (YOK.test(p) || out.length > 20) return out;
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) diff(a[k], b[k], p + '.' + k, out); } else if (a !== b) out.push([p, a, b]);
  return out;
}
test('örnek DWG / DXF çizimleri: .vcad\'e yazılan veri JSON\'da bozulmaz, açılıp yeniden kaydedilince aynıdır (geri al / yinele sonrası da)', () => {
  for (const s of [...sampleSources(), ...buildFixtures(env)]) {
    host(new CadDocument());
    const d = quiet(() => openDocument(env, s.name, s.bytes)).doc; host(d);
    const raw = d.toNative(); assert.deepEqual(diff(raw, J(raw)), [], s.name + ': JSON\'a çevrilince değişen değer (Map, tipli dizi, Infinity…)');
    const first = J(raw);
    d.commit('sil', [...d.order].slice(0, 5).map((id) => ({ id, before: structuredClone(d.items.get(id).e), after: null }))); d.undo(); d.redo(); d.undo();
    assert.deepEqual(diff(first, J(d.toNative())), [], s.name + ': geri al / yinele');
    const base = J(d.toNative()), e = reopen(d), second = J(e.toNative()); // etkin belge her adımda yazılan belgedir
    assert.deepEqual(diff(base, second), [], s.name + ': ilk açılış');
    assert.deepEqual(diff(second, J(reopen(e).toNative())), [], s.name + ': ikinci açılış');
  }
});
