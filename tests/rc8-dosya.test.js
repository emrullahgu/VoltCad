// rc.8 dosya: dosyadan gelen antet yazısının kaynak olarak tutulması, PUBLISH'e eklenen çizimin altlıkları, özgün sürüm DWG, DWGPROPS ve kapanış
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { fieldEnv, updateAllFields, holdersOf, holderText, spacesOf } from '../src/fields.js';
import { layoutFrame } from '../src/titleblock.js';
import { registry, setHost, getHost } from '../src/ext-api.js';

const env = await createEnv(), P = (x, y) => ({ x, y, z: 0 }), enc = new TextEncoder();
const host = (h) => { const l = registry.inits; registry.inits = []; try { setHost(h); } finally { registry.inits = l; } };
const META = { project: 'Deneme Konutu', location: 'Ada 1', owner: 'Ali Veli', author: 'Ayşe Demir' };
const YENI = { project: 'YENİ PROJE', location: 'Yeni yer', owner: 'YENİ SAHİP', author: 'Yeni müellif' };
let base = {};
fieldEnv.base = () => base;
const dosya = (name, project = {}, custom = {}) => { base = { file: { name, path: null }, project, custom }; };
const guncelle = (d) => { for (const event of ['open', 'regen', 'manual', 'plot', 'save']) updateAllFields(d, { event }); };
/** Çizimdeki bütün alan yazıları, pafta pafta: ['PLAN.PROJE=…', …] */
const oku = (d) => spacesOf(d).flatMap((sp) => (sp.doc ? [...sp.doc.items.values()].map((i) => i.e) : sp.ents).flatMap((e) => holdersOf(e).filter(({ h }) => typeof h._fld === 'string').map(({ h, tag }) => `${sp.layout?.name || 'Model'}.${tag || h._fld}=${holderText(h)}`)));
const antet = (d, ad, meta, fileBase) => layoutFrame(d, 420, 297, { PROJE: meta.project || fileBase, YER: meta.location || '', YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: ad }, { meta, fileBase });
const antetli = (meta = META) => {
  const d = new CadDocument(); d.name = 'ornek.vcad';
  d.layouts = ['PLAN', 'ŞEMA'].map((name) => ({ name, entities: [], viewports: [], min: P(0, 0), max: P(420, 297) }));
  for (const L of d.layouts) L.entities = antet(d, L.name, meta, 'ornek');
  d.addEntities('x', [{ type: 'TEXT', layer: '0', colorIndex: 256, text: 'Proje: Deneme Konutu / B', styleName: 'STANDARD', startPoint: P(0, 0), textHeight: 1, _fld: 'Proje: %<PROJE>% / %<OZEL:Revizyon>%', _fldv: 'Proje: Deneme Konutu / B' }]);
  return d;
};
const BICIM = ['dxf', 'js', ...(env.hasFork ? ['wasm'] : []), 'vcad'];
/** Yazar ve açar; proje bilgisini sonra dosya() belirler */
const aktar = async (d, b, ad) => {
  const name = `${ad}.${b === 'vcad' || b === 'dxf' ? b : 'dwg'}`;
  if (b === 'vcad') { const v = new CadDocument(); v.loadNative(structuredClone(d.toNative({})), name); return v; }
  const dxf = writeDxf2004(d, b === 'dxf' ? {} : DWG_DXF_OPTS);
  return openDocument(env, name, b === 'dxf' ? enc.encode(dxf) : (await writeDwgFromDxf(dxf, { lib: env.lib, backend: b, dwgType: 0, fork: b === 'wasm' ? await env.newFork() : null })).bytes).doc;
};
const gelen = async (b) => { dosya('ornek.vcad', META, { Revizyon: 'B' }); const d = antetli(); guncelle(d); const ilk = oku(d), g = await aktar(d, b, 'gelen'); dosya('gelen'); guncelle(g); return { g, ilk }; };

test('DWGPROPS değeri geri alınınca ya da silinince dosyadaki antet yazısı bütün paftalarda döner', async () => {
  for (const b of ['dxf', 'js', ...(env.hasFork ? ['wasm'] : [])]) {
    const { g, ilk } = await gelen(b); assert.deepEqual(oku(g), ilk, b);
    g.paperDoc(g.layouts[0]);
    for (let k = 0; k < 2; k++) { // gir, geri al, yinele, sil
      dosya('gelen', YENI, { Revizyon: 'C' }); guncelle(g); const o = oku(g);
      assert.equal(o.filter((s) => s.endsWith('=YENİ PROJE')).length, 2, b); assert.equal(o.filter((s) => s.endsWith('=YENİ SAHİP')).length, 2); assert.ok(o.includes('Model.Proje: %<PROJE>% / %<OZEL:Revizyon>%=Proje: YENİ PROJE / C'));
      dosya('gelen', { project: '', location: '', owner: '', author: '' }); guncelle(g); assert.deepEqual(oku(g), ilk, b + k);
    }
    // yalnız biri girilmiş: ötekiler dosyadaki gibi
    dosya('gelen', { owner: 'X' }); guncelle(g); assert.deepEqual(oku(g), ilk.map((s) => s.replace('=Ali Veli', '=X')));
  }
});

test('değer girilip kaydedilen dosya: yeniden açılıp değer silinince de ilk yazı döner; başka bilgisayarda dosyadaki yazı görünür', async () => {
  const { g, ilk } = await gelen('js');
  dosya('gelen', YENI, { Revizyon: 'C' }); guncelle(g); const yeni = oku(g);
  for (const b of BICIM) {
    const h = await aktar(g, b, 'ikinci'); dosya('ikinci', YENI, { Revizyon: 'C' }); guncelle(h); assert.deepEqual(oku(h), yeni, b);
    const h2 = await aktar(h, b, 'ucuncu'); dosya('ucuncu', YENI, { Revizyon: 'C' }); guncelle(h2); // ikinci kuşak
    dosya('ucuncu'); guncelle(h2); assert.deepEqual(oku(h2), ilk, b);
    // proje bilgisi olmayan bilgisayar: dosya ne diyorsa o; orada girilip silinince yine o
    dosya('ikinci', YENI, { Revizyon: 'C' }); const u = await aktar(h, b, 'uzak'); dosya('uzak'); guncelle(u); assert.deepEqual(oku(u), yeni, b);
    dosya('uzak', META, { Revizyon: 'Z' }); guncelle(u); dosya('uzak'); guncelle(u); assert.deepEqual(oku(u), yeni, b);
  }
  // geri alındıktan sonra kaydedilen dosyada kayıp yok
  dosya('gelen'); guncelle(g);
  for (const b of BICIM) { const h = await aktar(g, b, 'son'); dosya('son'); guncelle(h); assert.deepEqual(oku(h), ilk, b); dosya('gelen'); }
});

test('boş gelen alan, girilip kaydedildikten sonra silinince yine boştur; proje adı yoksa dosya adı izlenir', async () => {
  for (const b of BICIM) {
    dosya('ornek.vcad'); const d = antetli({}); guncelle(d);
    let g = await aktar(d, b, 'bos'); dosya('bos'); guncelle(g); const ilk = oku(g); assert.ok(ilk.includes('PLAN.PROJE=bos') && ilk.includes('PLAN.YAPI_SAHIBI='));
    dosya('bos', YENI, { Revizyon: 'C' }); guncelle(g);
    g = await aktar(g, b, 'bos'); dosya('bos', YENI, { Revizyon: 'C' }); guncelle(g); dosya('bos'); guncelle(g);
    assert.deepEqual(oku(g), ilk, b);
  }
});

test('kopyalanan ve taşınıp geri alınan antet dosyadaki yazıya döner; yeni antet proje bilgisini izler', async () => {
  const { g } = await gelen('js');
  const pd = g.paperDoc(g.layouts[0]), [id] = [...pd.items.values()].filter((i) => i.e.attribs).map((i) => i.id);
  const sahip = () => [...pd.items.values()].filter((i) => i.e.attribs).map((i) => holderText(i.e.attribs.find((a) => a.tag === 'YAPI_SAHIBI')));
  pd.modifyIds('taşı', [id], (e) => { e.insertionPoint.x += 5; });
  dosya('gelen', YENI); guncelle(g);
  pd.addEntities('kopya', [{ ...structuredClone(pd.items.get(id).e), handle: undefined, uid: undefined }]);
  pd.addEntities('yeni', antet(g, 'PLAN', YENI, 'gelen'));
  guncelle(g); assert.deepEqual(sahip(), ['YENİ SAHİP', 'YENİ SAHİP', 'YENİ SAHİP']);
  dosya('gelen'); guncelle(g); assert.deepEqual(sahip(), ['Ali Veli', 'Ali Veli', '']);
  pd.undo(); pd.undo(); pd.undo(); guncelle(g); assert.deepEqual(sahip(), ['Ali Veli']); // taşıma da geri alındı: eski kopyadaki yazı kaybolmaz
  pd.redo(); guncelle(g); assert.deepEqual(sahip(), ['Ali Veli']);
});

test('başka çizimden yapıştırılan antet, bilgi bu çizimde girilip silinmiş olsa da yazısını korur', async () => {
  const eski = getHost(); host({ app: { message() {} } });
  try {
    const { g } = await gelen('dxf'); dosya('gelen', YENI); guncelle(g); dosya('gelen'); guncelle(g);
    dosya('b.vcad', { ...META, owner: 'Başka Sahip' }); const k = antet(new CadDocument(), 'X', base.project, 'b')[1]; dosya('gelen');
    const pd = g.paperDoc(g.layouts[1]); pd.addEntities('yapıştır', [{ ...structuredClone(k), _srcUid: 'dis' }]); guncelle(g);
    const e = [...pd.items.values()].filter((i) => i.e.attribs).at(-1).e; assert.equal(holderText(e.attribs.find((a) => a.tag === 'YAPI_SAHIBI')), 'Başka Sahip');
  } finally { host(eski); }
});

test('sayfa numarası (SAYFA): dosyadaki numara, verilen numara geri alınınca döner', async () => {
  dosya('ornek.vcad', META); const d = antetli(); d.vcRefdes = { sheets: { PLAN: { pageNo: 'E-07' } } }; guncelle(d);
  const n = structuredClone(d.toNative({})); if (n.docExt) delete n.docExt.refdes; const g = new CadDocument(); g.loadNative(n, 'b.dwg'); delete g.vcRefdes; dosya('b.dwg'); guncelle(g);
  const no = () => oku(g).filter((s) => s.includes('PAFTA_NO')); assert.deepEqual(no(), ['PLAN.PAFTA_NO=E-07', 'ŞEMA.PAFTA_NO=02']);
  g.vcRefdes = { sheets: { PLAN: { pageNo: '12' } } }; guncelle(g); assert.equal(no()[0], 'PLAN.PAFTA_NO=12');
  delete g.vcRefdes; guncelle(g); assert.deepEqual(no(), ['PLAN.PAFTA_NO=E-07', 'ŞEMA.PAFTA_NO=02']);
});
