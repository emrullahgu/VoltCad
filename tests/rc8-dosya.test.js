// rc.8 dosya: dosyadan gelen antet yazısının kaynak olarak tutulması, PUBLISH'e eklenen çizimin altlıkları, özgün sürüm DWG, DWGPROPS ve kapanış
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { fieldEnv, updateAllFields, holdersOf, holderText, spacesOf } from '../src/fields.js';
import { layoutFrame } from '../src/titleblock.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { saveInplace } from '../src/dwg/inplace/save.js';
import { parseR2000 } from '../src/dwg/inplace/r2000file.js';
import { canonicalContent } from '../src/dxfident.js';
import { settleSide } from '../src/sidestate.js';
import { makePdfUnderlay } from '../src/raster/pdfunder.js';

const env = await createEnv(), { updateFieldsNow } = await import('../src/ext/fields.js'), P = (x, y) => ({ x, y, z: 0 }), enc = new TextEncoder();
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

test('"DWG (özgün sürüm)": VoltCAD\'in yazdığı DWG\'ye çizgi eklenir; bütün nesneler yeniden okunup karşılaştırılır, başlıktaki tutamaç sayacı tutarlıdır', async () => {
  dosya('ornek.vcad', META, { Revizyon: 'B' }); const d = antetli(); guncelle(d);
  for (const b of ['js', ...(env.hasFork ? ['wasm'] : [])]) {
    let bytes = (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: b, dwgType: 0, fork: b === 'wasm' ? await env.newFork() : null })).bytes;
    const oz = bytes.slice();
    for (let k = 1; k <= 2; k++) {
      const { doc, db } = openDocument(env, 'a.dwg', bytes), once = [...doc.items.values()].map((i) => canonicalContent(i.e)), pafta = oku(doc), snap = snapshotDoc(doc, { version: db.dwgSource.version, layers: db.layers });
      doc.addEntities('çiz', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(k, 0), endPoint: P(100, 100) }]);
      const plan = planInplace(doc, snap); assert.deepEqual(plan.reasons, [], b);
      const r = saveInplace(bytes, plan.ops, { lib: env.lib }); assert.ok(r.ok, `${b}: ${r.reason} ${JSON.stringify(r.problems || '')}`); assert.equal(r.report.added, 1);
      bytes = r.bytes; const g = openDocument(env, 'a.dwg', bytes).doc, now = [...g.items.values()].map((i) => canonicalContent(i.e));
      assert.equal(now.length, once.length + 1); for (const s of once) assert.ok(now.includes(s), s.slice(0, 200)); assert.deepEqual(oku(g), pafta); assert.equal(g.layouts.length, 2);
      const p = parseR2000(bytes), aux = p.locators.find((l) => l.nr === 5); assert.equal(p.handseed.value, Math.max(...p.objects.keys()) + 1);
      if (aux?.size) assert.equal(new DataView(bytes.buffer, bytes.byteOffset).getUint32(aux.at + 79, true), p.handseed.value, b);
    }
    // tanınmayan kopya: yazılmaz, anlaşılır neden söylenir
    const p = parseR2000(oz), aux = p.locators.find((l) => l.nr === 5);
    if (aux?.size) { const layer = parseInt(openDocument(env, 'a.dwg', oz).db.layers[0].handle, 16); oz[aux.at + 80] ^= 0x40; const r = saveInplace(oz, [{ op: 'add', type: 'LINE', p1: P(0, 0), p2: P(1, 1), layer }], { lib: env.lib }); assert.equal(r.ok, false); assert.match(r.reason, /Dosyanız değişmedi/); assert.doesNotMatch(r.reason, /AuxHeader|HANDSEED/); }
  }
});

test('DXF / DWG\'de proje bilgisi antet yazısını değiştirince çizim kaydedilmemiş sayılır; açılış ve etkisiz değişiklik sayılmaz', async () => {
  const { g } = await gelen('dxf'), eski = getHost(); let n = 0;
  host({ modelDoc: g, doc: g, app: { message() {} }, tabCore: { titleChanged: () => { n++; } } });
  try {
    g.dirty = false; dosya('gelen', YENI); updateFieldsNow('open'); assert.equal(g.dirty, false, 'açılıştaki güncelleme');
    updateFieldsNow('regen'); assert.equal(g.dirty, false);
    dosya('gelen', { ...YENI, date: '1.1.2027' }); updateFieldsNow('manual'); assert.equal(g.dirty, false, 'yazıyı değiştirmeyen bilgi');
    dosya('gelen', { ...YENI, owner: 'Z' }); updateFieldsNow('manual'); assert.equal(g.dirty, true); assert.equal(n, 1);
    g.dirty = false; updateFieldsNow('regen'); assert.equal(g.dirty, false, 'kayıttan sonra');
  } finally { host(eski); }
});

test('yeni pafta: proje adı girilmişse antet başlığı odur ve DWGPROPS değişikliğini izler', () => {
  assert.match(fs.readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /const title = h\('input', \{ value: panelProject\.meta\?\.project \|\| baseName\(\) \}\)/);
  dosya('Yeni çizim', { project: 'Benim Proje' }); const d = new CadDocument(); d.layouts = [{ name: 'P1', entities: antet(d, 'P1', base.project, 'Yeni çizim'), viewports: [], min: P(0, 0), max: P(420, 297) }];
  guncelle(d); assert.ok(oku(d).includes('P1.PROJE=Benim Proje')); dosya('Yeni çizim', { project: 'Başka' }); guncelle(d); assert.ok(oku(d).includes('P1.PROJE=Başka'));
});

test('PDF altlığının katman durumu yazılan paftalı DXF: pafta sayısı ve sahiplik bozulmaz', () => {
  const d = antetli(); d.addEntities('x', [makePdfUnderlay({ path: '.\\plan.pdf', key: 'plan - 1', page: 1, wpt: 1191, hpt: 842, x: 0, y: 0, scale: 1, props: { layer: '0', colorIndex: 256 }, lay: ['-Duvar'] })]);
  const g = openDocument(env, 'a.dxf', enc.encode(writeDxf2004(d, {}))).doc; assert.deepEqual(g.layouts.map((L) => [L.name, L.entities.length]), [['PLAN', 2], ['ŞEMA', 2]]);
});

test('gerçek geri al / yinele yolu: DWGPROPS tek adımdır; Ctrl+Z dosyadaki antet yazısını, Ctrl+Y girileni getirir', async () => {
  const { g, ilk } = await gelen('js'), eski = getHost(), proje = { list: [{ name: 'P', circuits: [] }], cur: 0, meta: {}, ext: {} }, tut = fieldEnv.base;
  host({ modelDoc: g, doc: g, project: () => proje, saveProject() {}, app: { message() {} } });
  fieldEnv.base = () => ({ file: { name: 'gelen', path: null }, project: { ...proje.meta }, custom: {} });
  try {
    settleSide(g); const n = g.undoStack.length;
    Object.assign(proje.meta, { project: 'YENİ PROJE', owner: 'YENİ SAHİP' }); settleSide(g); updateFieldsNow('manual');
    const yeni = oku(g); assert.ok(yeni.includes('ŞEMA.YAPI_SAHIBI=YENİ SAHİP')); assert.equal(g.undoStack.length, n + 1, 'tek adım');
    g.undo(); updateFieldsNow('regen'); assert.deepEqual(oku(g), ilk);
    g.redo(); updateFieldsNow('regen'); assert.deepEqual(oku(g), yeni);
    g.undo(); updateFieldsNow('regen'); assert.deepEqual(oku(g), ilk);
  } finally { fieldEnv.base = tut; host(eski); }
});

// denetim: bölünemeyen yazıda (bitişik / boş alanlar) dosyadan gelmeyen, elle girilmiş değer kaynak sayılmaz
test('yan yana alanlar: girilip kaydedilen değer silinince dosyadaki hâl döner; girilen öteki değer görünür', async () => {
  const kur = (s) => { const d = new CadDocument(); d.name = 'ornek.vcad'; d.addEntities('x', [{ type: 'TEXT', layer: '0', colorIndex: 256, text: s, styleName: 'STANDARD', startPoint: P(0, 0), textHeight: 1 }]); return d; };
  const yazi = (d) => holderText([...d.items.values()][0].e);
  for (const b of BICIM) {
    dosya('ornek.vcad'); let g = kur('S: %<YAPISAHIBI>%%<YER>% -'); guncelle(g); g = await aktar(g, b, 'g'); dosya('g'); guncelle(g); assert.equal(yazi(g), 'S:  -');
    dosya('g', { owner: 'A' }); guncelle(g); assert.equal(yazi(g), 'S: A -');
    dosya('g', { owner: 'B b', location: 'C' }); guncelle(g); assert.equal(yazi(g), 'S: B bC -', b);
    g = await aktar(g, b, 'g'); guncelle(g); dosya('g', { location: 'C' }); guncelle(g); assert.equal(yazi(g), 'S: C -', b);
    dosya('g'); guncelle(g); assert.equal(yazi(g), 'S:  -', b);
  }
  // proje adı yokken dosya adını izleyen yazı bölünemese de izlemeyi sürdürür
  dosya('ornek.vcad'); let g = kur('%<PROJE>%-%<PROJE>%-'); guncelle(g); g = await aktar(g, 'dxf', 'yeni'); dosya('yeni'); guncelle(g); assert.equal(yazi(g), 'yeni-yeni-');
  dosya('yeni', { project: 'Ad' }); guncelle(g); dosya('yeni'); guncelle(g); assert.equal(yazi(g), 'yeni-yeni-');
});

test('açılıştaki güncelleme alan kaydını değiştirmez: antetli DWG\'de "özgün sürüm" kaydı reddedilmez', async () => {
  for (const meta of [META, {}]) {
    dosya('ornek.vcad', meta, { Revizyon: 'B' }); const d = antetli(meta); guncelle(d);
    const bytes = (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 })).bytes;
    for (const [m, c] of [[{}, {}], [meta, { Revizyon: 'B' }]]) {
      const { doc, db } = openDocument(env, 'ornek.dwg', bytes), snap = snapshotDoc(doc, { version: db.dwgSource.version, layers: db.layers });
      dosya('ornek.dwg', m, c); updateAllFields(doc, { event: 'open' });
      doc.addEntities('çiz', [{ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(1, 0), endPoint: P(100, 100) }]);
      const plan = planInplace(doc, snap); assert.deepEqual(plan.reasons, []); assert.ok(saveInplace(bytes, plan.ops, { lib: env.lib }).ok);
    }
  }
});
