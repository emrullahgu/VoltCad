// rc.8 dosya, 2. inceleme: kırpılan sayfanın PUBLISH'te söylenmesi, başka çizimden yapıştırılan alanın görünen yazısı, yan yana alanlarda dosya adı,
// art arda gelen iletilerde uyarının kaybolmaması, yalnız alan bağını değiştiren DWGPROPS değişikliği
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { fieldEnv, updateAllFields, holdersOf, holderText, spacesOf, noteOpened } from '../src/fields.js';
import { layoutFrame } from '../src/titleblock.js';
import { registry, setHost, getHost } from '../src/ext-api.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { copyLayout } from '../src/content.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { publishJob, sheetsForDoc } from '../src/plot/publish.js';
import { layoutPage } from '../src/plot/layoutpage.js';
import { defaultPageSetup, setCurrentPageSetup } from '../src/plot/pagesetup.js';
import { plotNotes, plotContext, runPlot, loadPageSetups } from '../src/ext/plot.js';
import * as toastTop from '../src/ui/toasttop.js';

const env = await createEnv(), { updateFieldsNow } = await import('../src/ext/fields.js'), P = (x, y) => ({ x, y, z: 0 }), enc = new TextEncoder();
const host = (h) => { const l = registry.inits; registry.inits = []; try { setHost(h); } finally { registry.inits = l; } };
let base = {};
fieldEnv.base = () => base;
const dosya = (name, project = {}, custom = {}) => { base = { file: { name, path: null }, project, custom }; };
const guncelle = (d) => { for (const event of ['open', 'regen', 'manual', 'plot', 'save']) updateAllFields(d, { event }); };
const cizgi = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(a, b), endPoint: P(c, d) });
const yazili = (s) => { const d = new CadDocument(); d.name = 'ornek.vcad'; d.addEntities('x', [{ type: 'TEXT', layer: '0', colorIndex: 256, text: s, styleName: 'STANDARD', startPoint: P(0, 0), textHeight: 1 }]); return d; };
const ilkYazi = (d) => holderText([...d.items.values()][0].e), sonYazi = (d) => holderText([...d.items.values()].at(-1).e);
const ilk = (b) => (b === 'vcad' ? 'dxf' : b); // dosya metni yalnız DXF / DWG'den gelir
const BICIM = ['dxf', 'dxf2004', 'js', ...(env.hasFork ? ['wasm'] : []), 'vcad'];
const aktar = async (d, b, ad) => {
  const name = `${ad}.${b === 'vcad' ? b : b.startsWith('dxf') ? 'dxf' : 'dwg'}`;
  if (b === 'vcad') { const v = new CadDocument(); v.loadNative(structuredClone(d.toNative({})), name); return v; }
  if (b.startsWith('dxf')) return openDocument(env, name, enc.encode(writeDxf2004(d, b === 'dxf2004' ? {} : { version: 'AC1032' }))).doc;
  return openDocument(env, name, (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: b, dwgType: 0, fork: b === 'wasm' ? await env.newFork() : null })).bytes).doc;
};

// ------------------------------------------------------------------ 1. kırpılan sayfa
const kayitli = (o = {}) => ({ ...defaultPageSetup({}), area: 'extents', paper: 'A4', landscape: true, scale: 1, center: false, frame: false, titleBlock: false, ...o });
const isle = (d, o = {}, x = {}) => publishJob(sheetsForDoc(d, { includeModel: true }).map((sheet) => ({ sheet: { ...sheet, setup: { ...sheet.setup, ...o } }, doc: d })), x);
const kirpma = (job) => job.notes.flatMap((n) => plotNotes(n, n).map((m) => [n.label, /kırpılır/.test(m)])).filter((x) => x[1]).map((x) => x[0]);

test('PUBLISH kayıtlı sayfa ayarıyla kâğıda sığmayan modeli ve paftayı adıyla söyler; sığan için söylemez', () => {
  const kur = (w) => { const d = new CadDocument(); d.name = 'uzun.dxf'; d.addEntities('x', [cizgi(0, 0, w, 40), cizgi(w - 30, 0, w - 30, 40)]); return d; };
  const d = kur(1300); setCurrentPageSetup(d, null, kayitli());
  assert.deepEqual(kirpma(isle(d)), ['uzun-Model']);
  const k = kur(150); setCurrentPageSetup(k, null, kayitli()); assert.deepEqual(isle(k).notes, []);
  // sayfa ayarı yok, listede ölçek seçildi: 1:1'de sığmaz, 1:10'da sığar
  const y = kur(1300); assert.deepEqual(kirpma(isle(y)), []); assert.deepEqual(kirpma(isle(y, { scale: 1 })), ['uzun-Model']); assert.deepEqual(kirpma(isle(y, { scale: 10 })), []);
  // pafta: kayıtlı ayar A4, pafta A3 — bütün paftalar PDF, rapor kitabı ve proje paketi layoutPage().clipped'e bakar
  const p = new CadDocument(); p.name = 'p.dxf'; p.layouts = [{ name: 'P1', entities: [cizgi(5, 5, 410, 290)], viewports: [], min: P(0, 0), max: P(420, 297) }];
  assert.ok(!layoutPage(p, p.layouts[0]).clipped); assert.deepEqual(kirpma(isle(p, { paper: 'A4', scale: 1 })), ['p-P1']);
  setCurrentPageSetup(p, 'P1', kayitli({ area: 'layout' })); assert.equal(layoutPage(p, p.layouts[0]).clipped, true); assert.deepEqual(kirpma(isle(p)), ['p-P1']);
});

test('eklenen DXF\'in kendi sayfa ayarı da aynı uyarıyı verir', () => {
  const d = new CadDocument(); d.name = 'a.dxf'; d.addEntities('x', [cizgi(0, 0, 900, 30)]); setCurrentPageSetup(d, null, kayitli());
  const { doc, db } = openDocument(env, 'a.dxf', enc.encode(writeDxf2004(d, {}))); loadPageSetups(db, doc);
  assert.deepEqual(kirpma(isle(doc)), ['a-Model']);
});

// ------------------------------------------------------------------ 2. yapıştırma
const pano = (d, hedef) => { const c = decodeClip(encodeClip(buildClip(d, [...d.items.keys()].slice(0, 1))).text); commitPaste(hedef, planPaste(hedef, c), [0, 50], 'Yapıştır'); };

test('başka çizimden yapıştırılan alan kopyalanırken görünen yazıyı korur; geri al / yinele, sonradan girilip silinen değer', async () => {
  const eski = getHost(); host({ app: { message() {} } });
  try {
    for (const [kod, a, b, c] of [['%<YER>%', 'Ada 7', 'Ada 9', 'Ada 11'], ['Yer: %<YER>% / %<YAPISAHIBI>%', 'Yer: Ada 7 / Ö', 'Yer: Ada 9 / Ö', 'Yer: Ada 11 / Ö'], ['%<YER>%%<YAPISAHIBI>%', 'Ada 7Ö', 'Ada 9Ö', 'Ada 11Ö']]) {
      dosya('k.dxf', { location: 'Ada 7', owner: 'Ö' }); let k = yazili(kod); guncelle(k); k = await aktar(k, 'dxf', 'k'); guncelle(k); assert.equal(ilkYazi(k), a);
      dosya('k.dxf', { location: 'Ada 9', owner: 'Ö' }); guncelle(k); assert.equal(ilkYazi(k), b);
      const h = yazili(kod); h.name = 'h.dxf'; noteOpened(h, true);
      dosya('h.dxf', { location: 'X', owner: 'Y' }); guncelle(h); dosya('h.dxf'); guncelle(h);
      pano(k, h); assert.equal(sonYazi(h), b, 'yapıştırınca'); guncelle(h); assert.equal(sonYazi(h), b, kod);
      h.undo(); guncelle(h); h.redo(); guncelle(h); assert.equal(sonYazi(h), b, 'yinele');
      dosya('h.dxf', { location: 'Ada 11', owner: 'Ö' }); guncelle(h); assert.equal(sonYazi(h), c);
      const h2 = await aktar(h, 'dxf', 'h'); guncelle(h2); dosya('h.dxf'); guncelle(h2); assert.equal(sonYazi(h2), b, 'kaydet, aç, sil');
      dosya('h.dxf'); guncelle(h); assert.equal(sonYazi(h), b);
      // hedefte bilgi varken yapıştırılırsa hedefinki görünür; silinince kopyalanan yazı döner
      dosya('h.dxf', { location: 'Ada 11', owner: 'Ö' }); pano(k, h); guncelle(h); assert.equal(sonYazi(h), c); dosya('h.dxf'); guncelle(h); assert.equal(sonYazi(h), b);
    }
  } finally { host(eski); }
});

test('aynı çizimde kopyala / yapıştır dosyadaki ilk yazıyı korur (değer sonradan silinse de)', async () => {
  const eski = getHost(); host({ app: { message() {} } });
  try {
    dosya('k.dxf', { location: 'Ada 7' }); let k = yazili('%<YER>%'); guncelle(k); k = await aktar(k, 'dxf', 'k'); guncelle(k);
    dosya('k.dxf', { location: 'Ada 9' }); guncelle(k); pano(k, k); guncelle(k); assert.equal(sonYazi(k), 'Ada 9'); assert.equal(k.items.size, 2);
    dosya('k.dxf'); guncelle(k); assert.equal(sonYazi(k), 'Ada 7'); assert.equal(ilkYazi(k), 'Ada 7');
  } finally { host(eski); }
});

// denetim: hiç kaydedilmemiş çizimden kopyalanan alanın dosya kaydı (_flds) yoktur; görünen yazı yine tutulur (tek alan ile yan yana alanlar aynı sonucu verir)
test('kaydedilmemiş çizimden yapıştırılan alan: hedefteki değer sonradan silinince kopyalanan yazı döner; dosya adını izleyen PROJE izlemeyi sürdürür', () => {
  const eski = getHost(); host({ app: { message() {} } });
  try {
    for (const [kod, a, b, c] of [['[%<YER>%]', '[Köy]', '[Kent]', '[Köy]'], ['%<YER>%%<DOSYA>%', 'Köyk.dxf', 'Kenth.dxf', 'Köyh.dxf'], ['[%<PROJE>%]', '[k]', '[h]', '[h]']]) {
      dosya('k.dxf', { location: 'Köy' }); const k = yazili(kod); guncelle(k); assert.equal(ilkYazi(k), a);
      dosya('h.dxf', { location: 'Kent' }); const h = yazili('x'); h.name = 'h.dxf'; pano(k, h); guncelle(h); assert.equal(sonYazi(h), b);
      dosya('h.dxf'); guncelle(h); assert.equal(sonYazi(h), c, kod);
    }
  } finally { host(eski); }
});

test('aynı çizimde kopyalanan pafta ve kayıt öncesi kopyalanan nesne başka çizimden gelmiş sayılmaz', async () => {
  const eski = getHost(); host({ app: { message() {} } });
  try {
    const [e] = [...yazili('%<YER>%').items.values()].map((i) => i.e); let d = new CadDocument(); d.name = 'k.dxf'; d.layouts = [{ name: 'P1', entities: [e], viewports: [], min: P(0, 0), max: P(420, 297) }];
    dosya('k.dxf', { location: 'Köy' }); guncelle(d); d = await aktar(d, 'dxf', 'k'); guncelle(d); dosya('k.dxf', { location: 'Kent' }); guncelle(d); copyLayout(d, d, d.layouts[0], 'P2');
    const yazi = () => { guncelle(d); return spacesOf(d).slice(1).map((s) => holderText(s.doc ? [...s.doc.items.values()][0].e : s.ents[0])); };
    assert.deepEqual(yazi(), ['Kent', 'Kent']); dosya('k.dxf'); assert.deepEqual(yazi(), ['Köy', 'Köy']);
    dosya('k.dxf', { location: 'Kent' }); const n = yazili('%<YER>%'); guncelle(n); const c = decodeClip(encodeClip(buildClip(n, [...n.items.keys()])).text);
    writeDxf2004(n, {}); commitPaste(n, planPaste(n, c), [0, 50], 'Yapıştır'); guncelle(n); assert.equal(sonYazi(n), 'Kent'); dosya('k.dxf'); guncelle(n); assert.equal(sonYazi(n), '');
  } finally { host(eski); }
});

// ------------------------------------------------------------------ 3. yan yana alanlar
test('yan yana alanlar: proje bilgisi silinince dosya adı ve pafta adı donmaz, yalnız eksik alan dosyadaki yazıya döner', async () => {
  for (const b of BICIM) {
    dosya('a.dxf', { location: 'Ada 7' }); let g = yazili('%<YER>%%<DOSYA>%'); guncelle(g); g = await aktar(g, ilk(b), 'a'); guncelle(g); assert.equal(ilkYazi(g), 'Ada 7a.dxf', b);
    dosya('a.dxf', { location: 'Ada 9' }); guncelle(g); assert.equal(ilkYazi(g), 'Ada 9a.dxf', b);
    dosya('a.dxf'); guncelle(g); assert.equal(ilkYazi(g), 'Ada 7a.dxf', b);
    dosya('b.dxf'); guncelle(g); assert.equal(ilkYazi(g), 'Ada 7b.dxf', b);
    // girilmişken kaydet, aç, sil, adını değiştir
    dosya('b.dxf', { location: 'Ada 9' }); guncelle(g); g = await aktar(g, b, 'b'); guncelle(g); dosya('c.dxf'); guncelle(g); assert.equal(ilkYazi(g), 'Ada 7c.dxf', b);
    // proje bilgisi olmayan bilgisayar
    dosya('b.dxf', { location: 'Ada 9' }); guncelle(g); g = await aktar(g, b, 'b'); dosya('u.dxf'); guncelle(g); assert.equal(ilkYazi(g), 'Ada 9u.dxf', b);
  }
});

test('MTEXT ve dörtten çok alan: kaçışlı değerler de parça parça tutulur', async () => {
  const kod = '%<YER>%%<YAPISAHIBI>%%<MUELLIF>%%<PROJETARIHI>%%<DOSYA>%', M = { location: 'A\\{1}', owner: 'B ğ', author: 'm', date: '' };
  const d = new CadDocument(); d.name = 'a.dxf'; d.addEntities('x', [{ type: 'MTEXT', layer: '0', colorIndex: 256, text: kod, styleName: 'STANDARD', insertionPoint: P(0, 0), textHeight: 1, rectWidth: 0, attachmentPoint: 1 }]);
  for (const b of BICIM) {
    dosya('a.dxf', M); guncelle(d); let g = await aktar(d, ilk(b), 'a'); guncelle(g); if (b === 'vcad') g = await aktar(g, b, 'a'); const s = ilkYazi(g); assert.ok(s.endsWith('a.dxf'), s);
    dosya('a.dxf', { ...M, owner: 'Z' }); guncelle(g); assert.equal(ilkYazi(g), s.replace('B ğ', 'Z')); dosya('b.dxf'); guncelle(g); assert.equal(ilkYazi(g), s.replace('a.dxf', 'b.dxf'), b);
  }
});

test('açılış parça kaydı eklemez: eski dosyadaki yan yana alan "özgün sürüm" kaydını engellemez', async () => {
  dosya('a.dwg', { location: 'Ada 7' }); const d = yazili('%<YER>%%<DOSYA>%'); guncelle(d); const e = [...d.items.values()][0].e; delete e._fldp;
  const save = fieldEnv.mask; fieldEnv.mask = 0;
  let bytes; try { bytes = (await writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0 })).bytes; } finally { fieldEnv.mask = save; }
  for (const proje of [{}, { location: 'Ada 7' }]) {
    const { doc, db } = openDocument(env, 'a.dwg', bytes), snap = snapshotDoc(doc, { version: db.dwgSource.version, layers: db.layers });
    dosya('a.dwg', proje); updateAllFields(doc, { event: 'open' }); doc.addEntities('ç', [cizgi(1, 0, 9, 9)]); updateAllFields(doc, { event: 'regen' });
    assert.deepEqual(planInplace(doc, snap).reasons, []);
  }
});

// ------------------------------------------------------------------ 4. iletiler
const El = class { constructor() { this.c = []; this.s = new Set(); this.className = ''; this.classList = { toggle: (k, v) => { if (v) this.s.add(k); else this.s.delete(k); }, add: (k) => this.s.add(k), remove: (k) => this.s.delete(k), contains: (k) => this.s.has(k) }; this.ownerDocument = { createElement: () => new El() }; }
  append(...x) { for (const n of x) { n.p = this; this.c.push(n); } } remove() { this.p.c = this.p.c.filter((n) => n !== this); } get satir() { return this.c.map((n) => n.textContent); } };

test('bildirim: aynı işlemde arkadan gelen ileti ekrandaki uyarıyı silmez; kullanıcı bir şey yapınca ya da süresi dolunca silinir', () => {
  const { putToast, touchToast } = toastTop, el = new El();
  putToast(el, 'Yazdırılıyor…', false, 1000); const ms = putToast(el, 'plan.pdf yok', true, 1010); assert.deepEqual(el.satir, ['plan.pdf yok']);
  assert.ok(ms >= 6000); putToast(el, 'PDF hazır', false, 1500); assert.deepEqual(el.satir, ['plan.pdf yok', 'PDF hazır']); assert.ok(el.s.has('err'));
  putToast(el, 'Kırpılır', true, 1510); assert.deepEqual(el.satir, ['plan.pdf yok', 'Kırpılır']);
  putToast(el, 'plan.pdf yok', true, 1520); assert.deepEqual(el.satir, ['Kırpılır', 'plan.pdf yok'], 'aynı uyarı iki kez yazılmaz');
  touchToast(el, 1600); putToast(el, 'Çizgi', false, 1700); assert.deepEqual(el.satir, ['Çizgi']); assert.ok(!el.s.has('err'));
  putToast(el, 'Hata', true, 2000); putToast(el, 'Sonra', false, 60000); assert.deepEqual(el.satir, ['Sonra']);
  for (let i = 0; i < 30; i++) putToast(el, `h${i}.`, true, 61000 + i); assert.ok(el.satir.length <= 8); assert.equal(el.satir.at(-1), 'h29.');
});

test('PLOT sonucu, çıktıdan önceki uyarıları da taşır (eksik altlık, kırpma)', async () => {
  const eski = getHost(), eskiNot = registry.imagesNote, say = [], d = new CadDocument(); d.name = 'a.dxf'; d.addEntities('x', [cizgi(0, 0, 1300, 40)]);
  const H = { modelDoc: d, doc: d, app: { fileName: 'a.dxf', message: (s, err) => say.push([s, !!err]) }, unitMm: () => 1, project: () => ({ meta: {}, ext: {} }), saveProject() {}, saveBlob: async (n) => n };
  host(H); registry.imagesNote = async () => 'kat.png içeriksiz basıldı';
  try {
    assert.equal(await runPlot(kayitli(), plotContext(H), H), true); const [s, err] = say.at(-1);
    assert.match(s, /PDF hazır/); assert.match(s, /kat\.png/); assert.match(s, /kırpılır/); assert.equal(err, true);
    registry.imagesNote = async () => ''; say.length = 0; assert.equal(await runPlot(kayitli({ scale: 'fit' }), plotContext(H), H), true); assert.equal(say.at(-1)[1], false); assert.doesNotMatch(say.at(-1)[0], /⚠/);
  } finally { registry.imagesNote = eskiNot; host(eski); }
});

// ------------------------------------------------------------------ 5. yalnız bağ değişti
test('dosya adıyla aynı proje adı girilince antet bağı değişir: çizim kaydedilmemiş sayılır; açılış ve etkisiz bilgi saymaz', async () => {
  const eski = getHost();
  try {
    for (const b of ['dxf', 'js']) {
      dosya('Kat.dxf'); const d = new CadDocument(); d.name = 'Kat.dxf'; d.layouts = [{ name: 'P1', entities: [], viewports: [], min: P(0, 0), max: P(420, 297) }];
      d.layouts[0].entities = layoutFrame(d, 420, 297, { PROJE: 'Kat', PAFTA_ADI: 'P1' }, { meta: {}, fileBase: 'Kat' }); guncelle(d);
      const g = await aktar(d, b, 'Kat'); let n = 0; const proje = () => spacesOf(g).flatMap((s) => (s.doc ? [...s.doc.items.values()].map((i) => i.e) : s.ents)).flatMap(holdersOf).find((x) => x.tag === 'PROJE').h;
      dosya('Kat.dxf'); host({ modelDoc: g, doc: g, app: { message() {} }, tabCore: { titleChanged: () => { n++; } } }); g.dirty = false;
      updateFieldsNow('open'); updateFieldsNow('regen'); assert.equal(g.dirty, false); assert.deepEqual(proje()._fldc, [0]);
      dosya('Kat.dxf', { date: '1.1.2027' }); updateFieldsNow('manual'); assert.equal(g.dirty, false, 'antette bulunmayan bilgi');
      dosya('Kat.dxf', { project: 'Kat' }); updateFieldsNow('manual'); assert.equal(holderText(proje()), 'Kat'); assert.equal(proje()._fldc, undefined); assert.equal(g.dirty, true, b); assert.equal(n, 1);
      // kaydedilip açılınca: yalnız açmak yıldız koymaz, bağ proje adıdır
      const h = await aktar(g, b, 'Kat'); host({ modelDoc: h, doc: h, app: { message() {} }, tabCore: { titleChanged() {} } }); h.dirty = false;
      updateFieldsNow('open'); updateFieldsNow('regen'); assert.equal(h.dirty, false);
      dosya('Kat.dxf', { project: 'Kat', location: '' }); updateFieldsNow('manual'); assert.equal(h.dirty, false, 'yazıyı ve bağı değiştirmeyen bilgi');
    }
  } finally { host(eski); }
});
