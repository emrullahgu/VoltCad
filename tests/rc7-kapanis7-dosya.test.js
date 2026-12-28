// rc.7 kapanış turu: kaynağı olmayan alan, PDF altlığının açılışta yüklenmesi, RENAME ve geçerli yazı stili, özgün sürüm DWG'ye yeni çizgi, iletiler
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import '../src/ext/images.js'; // pakette de öteki eklentilerden önce kaydolabilir: PDF altlığı kancaların sırasına bağlı olmamalı
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { Editor } from '../src/editor.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace } from '../src/dwg/inplace/save.js';
import { fieldEnv, updateAllFields, holdersOf, holderText, spacesOf, evaluateTemplate, setHolderText } from '../src/fields.js';
import { frameEntities, layoutFrame } from '../src/titleblock.js';
import { makePdfUnderlay } from '../src/raster/pdfunder.js';
import { imageList } from '../src/raster/store.js';
import { renameInDrawing } from '../src/block/rename.js';
import { currentTextStyle } from '../src/text/curstyle.js';
import { wblockNative, wblockDxf } from '../src/block/wblock.js';
import { layoutTemplateDoc } from '../src/layout/template.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 }), enc = new TextEncoder();
/** Başlatma kancaları (pencere isteyen) çalıştırılmadan konak bağlanır */
const host = (h) => { const l = registry.inits; registry.inits = []; try { setHost(h); } finally { registry.inits = l; } };
const META = { project: 'Deneme Konutu', location: 'Ada 1', owner: 'Ali Veli', author: 'Ayşe Demir' };
let base = {};
fieldEnv.base = () => base;
const dosya = (name, project = {}, custom = {}) => { base = { file: { name, path: null }, project, custom }; };
const TX = (f, v, o = {}) => ({ type: 'TEXT', layer: '0', colorIndex: 256, text: v, styleName: 'STANDARD', startPoint: P(0, 0), textHeight: 1, _fld: f, _fldv: v, ...o });
const oku = (d) => { const o = {}; for (const sp of spacesOf(d)) for (const e of sp.doc ? [...sp.doc.items.values()].map((i) => i.e) : sp.ents) for (const { h, tag } of holdersOf(e)) if (typeof h._fld === 'string') o[tag || h._fld] = holderText(h); return o; };
const guncelle = (d) => { for (const event of ['open', 'regen', 'manual', 'plot', 'save']) updateAllFields(d, { event }); };
const antetli = () => {
  const d = new CadDocument(); d.name = 'ornek.vcad';
  const L = { name: 'PLAN', entities: [], viewports: [], min: P(0, 0), max: P(420, 297) }; d.layouts = [L];
  L.entities = layoutFrame(d, 420, 297, { PROJE: META.project, YER: META.location, YAPI_SAHIBI: META.owner, MUELLIF: META.author, PAFTA_ADI: 'PLAN' }, { meta: META, fileBase: 'ornek' });
  d.addEntities('x', [TX('%<OZEL:Revizyon>%', 'B')]);
  return d;
};
/** Çizimi verilen biçimde yazar, proje bilgisi olmayan bir bilgisayarda açar */
const baskaYerde = async (d, bicim, ad = 'gelen') => {
  const dxf = writeDxf2004(d, bicim === 'dxf' ? {} : DWG_DXF_OPTS);
  const bytes = bicim === 'dxf' ? enc.encode(dxf) : (await writeDwgFromDxf(dxf, { lib: env.lib, backend: bicim, dwgType: 0, fork: bicim === 'wasm' ? await env.newFork() : null })).bytes;
  const name = `${ad}.${bicim === 'dxf' ? 'dxf' : 'dwg'}`;
  dosya(name);
  return openDocument(env, name, bytes).doc;
};
const BICIM = ['dxf', 'js', ...(env.hasFork ? ['wasm'] : [])];

test('proje bilgisi olmadan açılan çizimde antet yazıları kalır, sonraki dosyaya da doğru yazılır', async () => {
  for (const b of BICIM) {
    dosya('ornek.vcad', META, { Revizyon: 'B' });
    const d = antetli(); guncelle(d);
    const ilk = oku(d), bekle = { PROJE: META.project, YER: META.location, YAPI_SAHIBI: META.owner, MUELLIF: META.author, PAFTA_ADI: 'PLAN', '%<OZEL:Revizyon>%': 'B' };
    for (const [k, v] of Object.entries(bekle)) assert.equal(ilk[k], v, k);
    const g = await baskaYerde(d, b); guncelle(g); g.paperDoc(g.layouts[0]); guncelle(g);
    assert.deepEqual(oku(g), ilk, b);
    const g2 = await baskaYerde(g, 'dxf', 'ikinci'); guncelle(g2);
    assert.deepEqual(oku(g2), ilk, b + ' → dxf');
    // .vcad olarak kaydedilip açılınca da kalır
    const v = new CadDocument(); v.loadNative(structuredClone(g2.toNative({})), 'ucuncu.vcad'); dosya('ucuncu.vcad'); guncelle(v);
    assert.deepEqual(oku(v), ilk, b + ' → vcad');
  }
});

test('alan kaydı her kayıtta çoğalmaz: nesnede tek ve güncel VOLTCAD_FIELD grubu', async () => {
  dosya('ornek.vcad', META); let d = antetli(); guncelle(d);
  for (const [i, b] of ['js', 'dxf', 'dxf'].entries()) {
    d = await baskaYerde(d, b); dosya('gelen.dxf', { project: 'Ad ' + i }); guncelle(d);
    const s = writeDxf2004(d, {}); assert.equal((s.match(/1001\r?\nVOLTCAD_FIELD\r?\n/g) || []).length, 2, b + i);
    assert.equal(oku(openDocument(env, 'son.dxf', enc.encode(s)).doc).PROJE, 'Ad ' + i);
  }
});

test('proje bilgisi sonradan girilince görünür, girilmeyen alan kalır; girilip silinince dosyadaki yazı döner', async () => {
  dosya('ornek.vcad', META, { Revizyon: 'B' });
  const d = antetli(); guncelle(d);
  const g = await baskaYerde(d, 'js'); guncelle(g);
  dosya('gelen.dwg', { project: 'Yeni ad', location: '', owner: '', author: 'Can' }, {}); guncelle(g);
  let o = oku(g); assert.deepEqual([o.PROJE, o.YER, o.YAPI_SAHIBI, o.MUELLIF, o['%<OZEL:Revizyon>%']], ['Yeni ad', 'Ada 1', 'Ali Veli', 'Can', 'B']);
  dosya('gelen.dwg', { project: '', location: '', owner: '', author: '' }, { Revizyon: 'C' }); guncelle(g);
  o = oku(g); assert.deepEqual([o.PROJE, o.YER, o.MUELLIF, o['%<OZEL:Revizyon>%']], [META.project, 'Ada 1', META.author, 'C']); // rc.8: önceden dosya adı ve boş oluyordu, dosyadaki yazı siliniyordu
  dosya('gelen.dwg'); guncelle(g); assert.equal(oku(g)['%<OZEL:Revizyon>%'], 'B');
  // yazısı dosyadan gelmeyen alanda (bu programda eklenen antet) silinen değer boşalır
  dosya('ornek.vcad', META, { Revizyon: 'B' }); const y = antetli(); guncelle(y); dosya('ornek.vcad'); guncelle(y);
  o = oku(y); assert.deepEqual([o.PROJE, o.YER, o.MUELLIF, o['%<OZEL:Revizyon>%']], ['ornek', '', '', '####']);
});

test('proje adı yokken PROJE yazısı dosya adını izlemeyi sürdürür', async () => {
  dosya('ilk.vcad');
  const d = new CadDocument(); d.name = 'ilk.vcad';
  d.addEntities('x', frameEntities(d, 420, 297, { PROJE: 'ilk' }, { meta: {}, fileBase: 'ilk' })); guncelle(d);
  dosya('ikinci.dxf'); guncelle(d); assert.equal(oku(d).PROJE, 'ikinci');
  for (const b of BICIM) { const g = await baskaYerde(d, b, 'ucuncu'); guncelle(g); assert.equal(oku(g).PROJE, 'ucuncu', b); }
  // elle yazılan alan kodu: boş çizimde (NEW da yükleme kancasından geçer) dosya adını izler
  const y = openDocument(env, 'yeni.dxf', enc.encode(writeDxf2004(new CadDocument(), {}))).doc; dosya('yeni.dxf');
  y.addEntities('x', [{ ...TX('', '%<PROJE>%'), _fld: undefined, _fldv: undefined }]); guncelle(y); assert.equal(oku(y)['%<PROJE>%'], 'yeni');
  dosya('baska.dxf'); guncelle(y); assert.equal(oku(y)['%<PROJE>%'], 'baska');
  // proje adı dosya adıyla aynı olan çizim: farklı kaydedince proje adı değişmez
  dosya('Konut.vcad', { project: 'Konut' }); const k = new CadDocument(); k.addEntities('x', [TX('%<PROJE>%', 'Konut')]); guncelle(k);
  const kg = await baskaYerde(k, 'js', 'Konut'); guncelle(kg); dosya('Konut_v2.dxf'); guncelle(kg); assert.equal(oku(kg)['%<PROJE>%'], 'Konut');
});

test('nesne, formül, sayfa no ve karışık metin: bilinmeyen kaynak yazıyı bozmaz; silinen nesne #### olur', () => {
  const yaz = (l, ek = () => {}) => { const d = new CadDocument(); d.addEntities('x', l); ek(d); return d; };
  const kopya = (d, name) => { const g = new CadDocument(); dosya(name); g.loadNative(structuredClone(d.toNative({})), name); return g; };
  let g = kopya(yaz([TX('%<NESNE:F1.ALAN|m2;2;+>%', '12,50 m²'), TX('%<HESAP:%<NESNE:F1.ALAN>%*2|1>%', '25,0'), TX('Proje: %<PROJE>% / %<DOSYA>%', 'Proje: Konut / eski.dwg'), TX('%<PROJE>%%<YER>%', 'KonutAda 1')]), 'yeni.vcad'); guncelle(g);
  assert.deepEqual(Object.values(oku(g)), ['12,50 m²', '25,0', 'Proje: Konut / yeni.vcad', 'KonutAda 1']);
  g = kopya(yaz([{ type: 'CIRCLE', layer: '0', colorIndex: 256, center: P(0, 0), radius: 2, _fid: 'F1' }, TX('%<NESNE:F1.YARICAP|1>%', '2,0')]), 'a.vcad'); guncelle(g);
  g.deleteIds('sil', [[...g.items.values()].find((i) => i.e.type === 'CIRCLE').id]); guncelle(g);
  assert.deepEqual(Object.values(oku(g)), ['####']);
  // sayfa numarası (SAYFA) DWG'de taşınmaz
  const d = new CadDocument(); dosya('a.vcad'); d.layouts = ['A', 'B'].map((name) => ({ name, entities: [TX('%<SAYFANO|00>%', '')], viewports: [], min: P(0, 0), max: P(1, 1) }));
  d.vcRefdes = { sheets: { A: { pageNo: 'E-07' } } }; guncelle(d);
  const h = new CadDocument(), n = structuredClone(d.toNative({})); if (n.docExt) delete n.docExt.refdes; h.loadNative(n, 'b.dwg'); delete h.vcRefdes; guncelle(h);
  assert.deepEqual(h.layouts.map((L) => L.entities[0].text), ['E-07', '02']);
  h.layouts[0].name = 'Yeni ad'; guncelle(h); assert.equal(h.layouts[0].entities[0].text, 'E-07');
  h.layouts.push({ name: 'Kopya', entities: structuredClone(h.layouts[0].entities), viewports: [], min: P(0, 0), max: P(1, 1) }); guncelle(h); assert.equal(h.layouts.pop().entities[0].text, '03');
  h.layouts.reverse(); guncelle(h); assert.deepEqual(h.layouts.map((L) => L.entities[0].text), ['01', 'E-07']);
});

test('elle değiştirilen alan yazısı düz metindir; önizleme eski değeri göstermez', async () => {
  dosya('ornek.vcad', META); const d = antetli(); guncelle(d);
  const g = await baskaYerde(d, 'dxf'); guncelle(g);
  const h = holdersOf(g.layouts[0].entities.find((e) => e.attribs?.length)).find((x) => x.tag === 'YER').h;
  setHolderText(h, 'Elle'); guncelle(g); assert.equal(holderText(h), 'Elle'); assert.equal(h._fld, undefined);
  assert.equal(evaluateTemplate('%<YER>%', base).text, '');
});

test('PDF altlığı açılışta aranır: kancaların sırası ne olursa olsun dosya istenir, bulunamayan söylenir', async () => {
  const d = new CadDocument(); d.addEntities('x', [makePdfUnderlay({ path: '.\\plan.pdf', key: 'plan - 1', page: 1, wpt: 595, hpt: 842, x: 0, y: 0, scale: 1, props: { layer: '0', colorIndex: 256 } })]);
  const eski = getHost(), H = { modelDoc: null, app: { message: (s) => { iletiler.push(s); } } }, iletiler = [];
  H.app.filePath = 'C:\\is\\a.dxf';
  const init = registry.inits.find((f) => String(f).includes('createImageLoader'));
  host(H); init(H);
  try {
    for (const b of BICIM) {
      iletiler.length = 0;
      const off = registry.loadHooks[0]; // belge yüklenirken etkin çizimdir
      const bagla = (_db, doc) => { H.modelDoc = doc; }; registry.loadHooks.unshift(bagla);
      let g; try { g = await baskaYerde(d, b); } finally { registry.loadHooks.splice(registry.loadHooks.indexOf(bagla), 1); }
      assert.equal(registry.loadHooks[0], off);
      for (let i = 0; i < 100 && imageList(g)[0].st === 'want'; i++) await new Promise((r) => setTimeout(r, 10));
      assert.deepEqual(imageList(g).map((r) => [r.path, r.st, !!r.idle]), [['.\\plan.pdf', 'missing', false]], b);
      assert.ok(iletiler.some((s) => s.includes('plan.pdf')), b);
    }
  } finally { host(eski); }
});

test('eklentiler import(\'./xref.js\') ile çağrılmaz: pakette yükleme kancalarının sırası bozulur', () => {
  for (const f of fs.readdirSync(new URL('../src/ext/', import.meta.url))) if (f.endsWith('.js')) {
    const s = fs.readFileSync(new URL('../src/ext/' + f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(s, /import\(\s*['"]\.\/(xref|images|dxfpass|dxfcompat|fields)\.js/, f);
  }
  assert.equal(typeof registry.resolveXrefsOf, 'function');
});

test('RENAME: geçerli yazı stili, çizgi tipi ve çoklu kılavuz stilinin yazısı yeni adı izler; geri al / yinele de', () => {
  const d = new CadDocument(); d.textStyles.set('STIL2', { name: 'Stil2', font: 'times.ttf' }); d.ltypes.set('KESIK', { name: 'KESIK', elems: [] });
  d.header = { TEXTSTYLE: 'Stil2', CELTYPE: 'KESIK' }; d._mlStyles = { A: { name: 'A', tstyle: 'Stil2' } };
  const hal = () => [currentTextStyle(d), d.header.CELTYPE, d._mlStyles.A.tstyle];
  assert.ok(!renameInDrawing({ model: d }, 'textStyles', 'Stil2', 'STILA').error); assert.ok(!renameInDrawing({ model: d }, 'ltypes', 'KESIK', 'KESIK2').error);
  const son = ['STILA', 'KESIK2', 'STILA']; assert.deepEqual(hal(), son);
  d.undo(); d.undo(); assert.deepEqual(hal(), ['Stil2', 'KESIK', 'Stil2']);
  d.redo(); d.redo(); assert.deepEqual(hal(), son);
  d.header.TEXTSTYLE = 'Standard'; d.undo(); d.undo(); assert.equal(currentTextStyle(d), 'Standard', 'sonradan seçilen stil kalır');
});

test('özgün sürüm DWG: bütün eklentiler yüklüyken yeni çizgi eklenir, yazılan dosyada yerindedir', async () => {
  const bytes = new Uint8Array(fs.readFileSync(new URL('../samples/example_2018.dwg', import.meta.url)));
  const { doc, db } = openDocument(env, 'ornek.dwg', bytes), once = doc.items.size;
  const snap = snapshotDoc(doc, { version: db.dwgSource.version, layers: db.layers });
  const [id] = doc.addEntities('çiz', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(100, 100) }]);
  const plan = planInplace(doc, snap); assert.deepEqual(plan.reasons, []); assert.ok(plan.ok); assert.equal(plan.ops.length, 1);
  const r = await saveInplace(bytes, plan.ops, { lib: env.lib, consts: env.consts });
  assert.ok(r.ok !== false, JSON.stringify(r.errors || r.reasons || '')); assert.ok(id);
  const g = openDocument(env, 'yeni.dwg', r.bytes || r.out).doc;
  assert.equal(g.items.size, once + 1);
  assert.equal([...g.items.values()].filter(({ e }) => e.type === 'LINE' && e.startPoint.x === 0 && e.startPoint.y === 0 && e.endPoint.x === 100 && e.endPoint.y === 100).length, 1);
  // öteki durumların öznitelik değeri taşıyan blok değişirse yine söylenir
  const ins = [...doc.items.values()].find(({ e }) => e.type === 'INSERT'); if (ins) { ins.e._attv = { A: '1' }; assert.equal(planInplace(doc, snap).ok, false); }
});

test('açılış iletisi: VoltCAD\'in kendi verisi başka uygulamanın sayılmaz; DWG için DXF denmez', async () => {
  dosya('ornek.vcad', META); const d = antetli(); guncelle(d);
  const eski = getHost(), out = []; host({ app: { message: (s) => out.push(s) } });
  try {
    for (const b of BICIM) { await baskaYerde(d, b); await new Promise((r) => setTimeout(r, 20)); assert.ok(!out.some((s) => s.includes('VOLTCAD_')), out.join('\n')); }
    d.addEntities('y', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, 0), endPoint: P(5, 5), _pass: { xd: [[1001, 'BASKA'], [1000, 'iki']] } }]);
    for (const b of ['dxf', 'js']) { out.length = 0; await baskaYerde(d, b); await new Promise((r) => setTimeout(r, 20)); const s = out.find((x) => x.includes('BASKA')); assert.match(s, b === 'dxf' ? /^DXF kayıpsızlığı.*1 nesnede/ : /^DWG'den okunan ek veri.*1 nesnede/); }
  } finally { host(eski); }
});

test('başlangıç ekranında -LAYER önce yeni çizimi açar: katman adsız sekmede kalmaz', () => {
  let n = 0; const doc = new CadDocument(), renderer = { doc, canvas: { addEventListener() {} }, selection: new Set(), view: { s: 1, cx: 0, cy: 0 }, W: 800, H: 600, viewRect: () => [0, 0, 100, 100], toScreen: (x, y) => [x, y], toWorld: (x, y) => [x, y], request() {}, requestOverlay() {} };
  const app = { renderer, doc, fileName: null, prompt() {}, message() {}, onTool() {}, ensureDrawing() { n++; this.fileName = 'Yeni çizim.dxf'; } }, ed = new Editor(app), eski = getHost();
  host({ editor: ed, app, modelDoc: doc, renderer });
  try { ed.run('-LAYER'); assert.equal(n, 1); ed.cancel(true); ed.run('-LAYER'); assert.equal(n, 1); } finally { ed.cancel(true); host(eski); }
});

test('açılan çizimden WBLOCK ve pafta şablonu: yeni dosyada da antet yazıları kalır; açılan çizime antet eklenir', async () => {
  dosya('ornek.vcad', META, { Revizyon: 'B' }); const d = antetli(); guncelle(d); const ilk = oku(d);
  for (const b of BICIM) {
    dosya('ornek.vcad', META, { Revizyon: 'B' });
    const g = await baskaYerde(d, b); guncelle(g);
    const ac = (s) => oku(openDocument(env, 'parca.dxf', enc.encode(s)).doc);
    assert.deepEqual(ac(wblockDxf(wblockNative(g, { source: 'all' }).native)), ilk, b);
    const { '%<OZEL:Revizyon>%': _, ...antet } = ilk; void _;
    assert.deepEqual(ac(writeDxf2004(layoutTemplateDoc(g, g.layouts[0]))), antet, b);
    // blok tanımı dosyadan okunmuş: ATTDEF'in yeri text nesnesindedir (önceden hata verip hiç eklenmiyordu)
    const y = layoutFrame(g, 420, 297, { PROJE: 'gelen', PAFTA_ADI: 'PLAN' }, { meta: {}, fileBase: 'gelen' })[1], e = d.layouts[0].entities.find((x) => x.attribs);
    assert.deepEqual(y.attribs.map((a) => [a.tag, a.startPoint, a.textHeight]), e.attribs.map((a) => [a.tag, a.startPoint, a.textHeight]), b);
  }
});
