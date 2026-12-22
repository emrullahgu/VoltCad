// Ölçü stili yöneticisi (Ü3.8) — src/dimstyle.js (saf), src/ext/dimstyle.js (kancalar, komut durum makineleri), DXF gidiş-dönüş
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import {
  DS_VARS, VAR_NAMES, STANDARD, defaultStyle, normalizeStyle, nameError, cleanName, dsState, effectiveStyle, setCurrent, setOverride,
  clearOverrides, saveOverridesToStyle, createStyle, renameStyle, deleteStyle, compareStyles, propsFromStyle, fromLegacy, toLegacy,
  styleFromDim, applyStyleToDim, updateDimsChanges, applyCurrentChanges, overrideDimsChanges, renameDimsChanges, serialize, load,
  importDimStyles, isAcadDefaultStandard, dimStyleRecords, dimStylePairs, dimXdata, setDimXdata, suffixOf, postOf, usageCount, hasOverrides,
} from '../src/dimstyle.js';
import * as EXT from '../src/ext/dimstyle.js';

const P = (x, y) => ({ x, y, z: 0 });
const dim = (o = {}) => ({ type: 'DIMENSION', _native: true, layer: '0', subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), definitionPoint: P(0, 10), textPoint: P(50, 10), _dimTxt: 2.5, _dimAsz: 2.5, _prec: 2, _dsep: ',', styleName: 'VOLTCAD', ...o });
const get = (doc, id) => doc.items.get(id).e;

test('normalize: varsayılanlar, sınırlar, geçersiz değer, ayırıcı ve ad', () => {
  const s = normalizeStyle({ DIMTXT: '3,5', DIMDEC: 12, DIMADEC: -2, DIMDSEP: '46', DIMSCALE: 0, DIMPOST: '<> mm', junk: 1 }, '  Elek|trik  ');
  assert.equal(s.name, 'Elektrik');
  assert.equal(s.DIMTXT, 3.5);
  assert.equal(s.DIMDEC, 8, 'üst sınıra kırpılır');
  assert.equal(s.DIMADEC, 0, 'geçersiz → varsayılan');
  assert.equal(s.DIMDSEP, '.');
  assert.equal(s.DIMSCALE, 1, 'DIMSCALE 0 geçersiz');
  assert.equal(s.junk, undefined);
  assert.deepEqual(Object.keys(defaultStyle()).filter((k) => k.startsWith('DIM')), VAR_NAMES);
  assert.equal(cleanName('A/B*C'), 'ABC');
  assert.equal(nameError({ Standard: {} }, 'standard'), 'exists', 'büyük/küçük harf duyarsız');
  assert.equal(nameError({}, 'VOLTCAD_3'), 'reserved');
  assert.equal(nameError({}, '  '), 'empty');
});

test('stil → ölçü özellikleri: otomatik, DIMSCALE, hane, sonek, eğik çizgi; eski app.dimStyle eşlemesi', () => {
  const p0 = propsFromStyle(defaultStyle(), { h0: 4, units: 4 });
  assert.equal(p0._dimTxt, 4, 'DIMTXT 0 → otomatik yükseklik');
  assert.equal(p0._dimAsz, 4, 'DIMASZ 0 → yazı kadar');
  assert.equal(p0._prec, 0, 'mm çizimde otomatik hane 0');
  assert.equal(propsFromStyle(defaultStyle(), { units: 6 })._prec, 2);
  assert.equal(p0._dimExo, undefined);
  const p = propsFromStyle(normalizeStyle({ DIMTXT: 2.5, DIMASZ: 2, DIMEXO: 1, DIMSCALE: 100, DIMDEC: 1, DIMPOST: '<> m', DIMTSZ: 1, DIMLFAC: 0.001 }, 'A'), { h0: 9 });
  assert.equal(p._dimTxt, 250); assert.equal(p._dimAsz, 200); assert.equal(p._dimExo, 100);
  assert.equal(p._prec, 1); assert.equal(p._suffix, ' m'); assert.equal(p._tick, true); assert.equal(p._lfac, 0.001); assert.equal(p.styleName, 'A');
  assert.equal(suffixOf('Ø<> mm'), ' mm'); assert.equal(postOf(''), ''); assert.equal(postOf(' m'), '<> m');
  const leg = { txt: 3, asz: 0, prec: 1, aprec: 2, dsep: '.', tick: true, lfac: 2, suffix: ' cm' };
  const back = toLegacy({ ...defaultStyle(), ...fromLegacy(leg) });
  assert.deepEqual(back, { ...leg, asz: 0 });
});

test('belge durumu: geçerli stil, geçersiz kılma, stile kaydet, temizle', () => {
  const doc = new CadDocument();
  const s = dsState(doc);
  assert.equal(s.cur, STANDARD);
  assert.equal(createStyle(s.tbl, 'Elektrik').ok, true);
  assert.equal(createStyle(s.tbl, 'elektrik').error, 'exists');
  s.tbl.Elektrik.DIMTXT = 3;
  assert.ok(setCurrent(doc, 'ELEKTRIK'), 'ad büyük/küçük harf duyarsız');
  assert.equal(s.cur, 'Elektrik');
  assert.ok(setOverride(doc, 'DIMTXT', 5));
  assert.ok(setOverride(doc, 'DIMDEC', 1));
  assert.equal(setOverride(doc, 'DIMTXT', 'abc'), false);
  assert.equal(effectiveStyle(doc).DIMTXT, 5);
  assert.ok(hasOverrides(doc));
  setOverride(doc, 'DIMDEC', s.tbl.Elektrik.DIMDEC); // stil değerine eşit → geçersiz kılma düşer
  assert.deepEqual(Object.keys(s.ovr), ['DIMTXT']);
  assert.equal(saveOverridesToStyle(doc), 1);
  assert.equal(s.tbl.Elektrik.DIMTXT, 5);
  assert.equal(hasOverrides(doc), false);
  setOverride(doc, 'DIMTXT', 7); setCurrent(doc, STANDARD);
  assert.deepEqual(s.ovr, {}, 'başka stil geçerli olunca geçersiz kılmalar atılır');
  setOverride(doc, 'DIMASZ', 4); clearOverrides(doc);
  assert.equal(hasOverrides(doc), false);
});

test('tablo: yeniden adlandır, sil (Standard / geçerli / kullanılan), karşılaştır', () => {
  const tbl = { Standard: defaultStyle(), A: normalizeStyle({ DIMTXT: 3 }, 'A') };
  assert.equal(renameStyle(tbl, 'Standard', 'X').error, 'builtin');
  const r = renameStyle(tbl, 'a', 'Pano');
  assert.equal(r.ok, true); assert.equal(r.from, 'A'); assert.ok(tbl.Pano && !tbl.A); assert.equal(tbl.Pano.name, 'Pano');
  assert.equal(deleteStyle(tbl, 'Standard').error, 'builtin');
  assert.equal(deleteStyle(tbl, 'Pano', { current: 'Pano' }).error, 'current');
  assert.equal(deleteStyle(tbl, 'Pano', { used: 2 }).error, 'used');
  const cmp = compareStyles(tbl.Standard, tbl.Pano);
  assert.deepEqual(cmp.map((x) => x.k), ['DIMTXT']);
  assert.equal(cmp[0].a, 0); assert.equal(cmp[0].b, 3);
  assert.equal(deleteStyle(tbl, 'Pano').ok, true);
  assert.deepEqual(Object.keys(tbl), ['Standard']);
});

test('ölçülere uygulama: stil değişince güncelle, ölçüye özgü geçersiz kılma korunur, yeniden adlandırma, DIMOVERRIDE', () => {
  const doc = new CadDocument();
  const s = dsState(doc);
  createStyle(s.tbl, 'E'); s.tbl.E.DIMTXT = 3; s.tbl.E.DIMDEC = 1;
  const [a, b, c] = doc.addEntities('ö', [dim({ styleName: 'E' }), dim({ styleName: 'E', _dovr: { DIMDEC: 3 } }), dim()]);
  doc.commit('uygula', applyCurrentChanges(doc, [c], { h0: 2 }));
  assert.equal(get(doc, c).styleName, STANDARD);
  assert.equal(get(doc, c)._dimTxt, 2);
  s.tbl.E.DIMTXT = 4; s.tbl.E.DIMEXO = 1;
  const ch = updateDimsChanges(doc, ['e']);
  assert.equal(ch.length, 2);
  doc.commit('güncelle', ch);
  assert.equal(get(doc, a)._dimTxt, 4); assert.equal(get(doc, a)._prec, 1); assert.equal(get(doc, a)._dimExo, 1);
  assert.equal(get(doc, b)._prec, 3, 'ölçüye özgü geçersiz kılma korunur');
  assert.equal(updateDimsChanges(doc, ['E']).length, 0, 'değişiklik yoksa boş');
  doc.undo();
  assert.equal(get(doc, a)._dimTxt, 2.5, 'tek geri alma adımı');
  doc.redo();
  assert.equal(usageCount(doc, 'E'), 2);
  doc.commit('ad', renameDimsChanges(doc, 'E', 'Elektrik'));
  assert.equal(get(doc, a).styleName, 'Elektrik');
  renameStyle(s.tbl, 'E', 'Elektrik');
  doc.commit('dov', overrideDimsChanges(doc, [a], { DIMTXT: 6 }));
  assert.equal(get(doc, a)._dimTxt, 6); assert.deepEqual(get(doc, a)._dovr, { DIMTXT: 6 });
  doc.commit('temizle', overrideDimsChanges(doc, [a], {}, { clear: true }));
  assert.equal(get(doc, a)._dimTxt, 4); assert.equal(get(doc, a)._dovr, undefined);
  const st = styleFromDim(get(doc, a), 'Kopya');
  assert.equal(st.DIMTXT, 4); assert.equal(st.DIMEXO, 1); assert.equal(st.DIMDEC, 1);
  const x = applyStyleToDim(dim({ _dimExo: 9, _suffix: 'x' }), defaultStyle(), null, { h0: 2 });
  assert.equal(x._dimExo, undefined, 'otomatik değere dönen alan silinir'); assert.equal(x._suffix, '');
});

test('.vcad: serialize / load gidiş-dönüş; bozulmamış tablo yazılmaz', () => {
  const doc = new CadDocument();
  dsState(doc);
  assert.equal(serialize(doc), undefined, 'yalnız varsayılan Standard');
  const s = dsState(doc);
  createStyle(s.tbl, 'Kat Planı'); s.tbl['Kat Planı'].DIMTXT = 3.5; setCurrent(doc, 'Kat Planı'); setOverride(doc, 'DIMDEC', 0);
  const data = JSON.parse(JSON.stringify(serialize(doc)));
  const d2 = new CadDocument();
  load(d2, { ...data, tbl: { ...data.tbl, VOLTCAD_2: { DIMTXT: 9 } } });
  assert.equal(dsState(d2).cur, 'Kat Planı');
  assert.equal(dsState(d2).tbl['Kat Planı'].DIMTXT, 3.5);
  assert.deepEqual(dsState(d2).ovr, { DIMDEC: 0 });
  assert.equal(dsState(d2).tbl.VOLTCAD_2, undefined, 'ayrılmış ad okunmaz');
  // .vcad kancası (toNative / loadNative)
  const hook = registry.nativeHooks.find((h) => h.key === 'dimstyle');
  assert.ok(hook);
  const d3 = new CadDocument();
  hook.load(d3, hook.save(doc));
  assert.equal(dsState(d3).cur, 'Kat Planı');
  hook.load(d3, undefined);
  assert.equal(d3._dimStyles, undefined, 'veri yoksa tablo kurulmamış');
});

test('XDATA: stil adı ve geçersiz kılmalar ASCII JSON; ayrılmış ad yazılmaz', () => {
  const e = dim({ styleName: 'Çatı', _dovr: { DIMTXT: 5, bogus: 1 } });
  const v = dimXdata(e);
  assert.ok(/^[\x20-\x7e]+$/.test(v), 'yalnız ASCII');
  const back = dim();
  assert.ok(setDimXdata(back, v));
  assert.equal(back.styleName, 'Çatı'); assert.deepEqual(back._dovr, { DIMTXT: 5 });
  assert.equal(dimXdata(dim()), '', 'VOLTCAD adı yazılmaz');
  assert.equal(setDimXdata(back, '{bozuk'), false);
  assert.ok(registry.xdataFields.some((f) => f.key === '_dimstyle'));
});

test('DXF/DWG okuması: DIMSTYLE kayıtları içe alınır; VOLTCAD_n, dış başvuru ve AutoCAD varsayılan Standard', () => {
  const doc = new CadDocument();
  const acadStd = { name: 'Standard', DIMSCALE: 1, DIMTXT: 2.5, DIMASZ: 2.5, DIMEXO: 0.625, DIMEXE: 1.25, DIMDEC: 2, DIMLFAC: 1, DIMPOST: '', DIMTSZ: 0, DIMDSEP: ',' };
  assert.ok(isAcadDefaultStandard(acadStd));
  importDimStyles(doc, [acadStd, { name: 'VOLTCAD_2', DIMTXT: 9 }, { name: 'XR|ISO', DIMTXT: 1 }, { name: 'ISO-25', DIMTXT: 3.5, DIMDSEP: 46, DIMPOST: '<> mm', DIMDEC: 1 }], { current: 'ISO-25' });
  const s = dsState(doc);
  assert.deepEqual(Object.keys(s.tbl).sort(), ['ISO-25', 'Standard']);
  assert.deepEqual(s.tbl.Standard, defaultStyle(), 'AutoCAD varsayılan Standard → VoltCAD otomatik Standard');
  assert.equal(s.tbl['ISO-25'].DIMTXT, 3.5); assert.equal(s.tbl['ISO-25'].DIMDSEP, '.'); assert.equal(s.tbl['ISO-25'].DIMPOST, '<> mm');
  assert.equal(s.cur, 'ISO-25');
  importDimStyles(doc, [{ ...acadStd, DIMTXT: 5 }]);
  assert.equal(dsState(doc).tbl.Standard.DIMTXT, 5, 'özelleştirilmiş Standard alınır');
});

test('DXF yazımı: kayıtlar ve çiftler (şablon kopyası, kodlar)', () => {
  const doc = new CadDocument();
  assert.deepEqual(dimStyleRecords(doc), [], 'tablo kurulmamış: kayıt yok');
  const s = dsState(doc);
  assert.deepEqual(dimStyleRecords(doc), [], 'yalnız otomatik Standard: kayıt yok');
  createStyle(s.tbl, 'E'); Object.assign(s.tbl.E, { DIMTXT: 0, DIMSCALE: 2, DIMDEC: -1, DIMPOST: '<> mm', DIMDSEP: '.' });
  const [r] = dimStyleRecords(doc, { h0: 5 });
  assert.equal(r.name, 'E'); assert.equal(r.DIMTXT, 2.5, 'otomatik yazı (5) / DIMSCALE (2)'); assert.equal(r.DIMDEC, 0, 'mm çizim');
  const tpl = [[0, 'DIMSTYLE'], [105, '2B'], [2, 'Standard'], [3, ''], [40, '1.0'], [140, '2.5'], [278, '44'], [271, '2']];
  const pairs = dimStylePairs(r, tpl, { handle: 'AA' });
  const m = Object.fromEntries(pairs.map(([c, v]) => [c, v]));
  assert.equal(m[105], 'AA'); assert.equal(m[2], 'E'); assert.equal(m[3], '<> mm'); assert.equal(m[40], '2'); assert.equal(m[278], '46'); assert.equal(m[271], '0');
  assert.equal(tpl[1][1], '2B', 'şablon değişmez');
  const keep = Object.fromEntries(dimStylePairs({ ...r, name: 'Standard' }, tpl, { keepScale: true }).map(([c, v]) => [c, v]));
  assert.equal(keep[40], '1.0', 'Standard DIMSCALE yazılmaz'); assert.equal(keep[105], '2B');
});

/** Gerçek açma yolu: DXF metni → parseDrawing (parsecore) → CadDocument.load */
async function reopen(txt) {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  const { parseDrawing } = await import('../src/parsecore.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt);
  const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, 'y.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  const d = new CadDocument();
  d.load(db, 'y');
  return { db, d };
}

test('DXF gidiş-dönüş (parsecore): stil tablosu ve ölçünün stil adı korunur; geçerli stil başlığa yazılır', async () => {
  const doc = new CadDocument();
  const s = dsState(doc);
  createStyle(s.tbl, 'Elektrik'); Object.assign(s.tbl.Elektrik, { DIMTXT: 3.5, DIMASZ: 2, DIMDEC: 1, DIMPOST: '<> mm', DIMDSEP: '.' });
  createStyle(s.tbl, 'Kesit'); Object.assign(s.tbl.Kesit, { DIMTXT: 5, DIMSCALE: 1 });
  s.tbl.Standard.DIMTXT = 2; // özelleştirilmiş Standard (yerinde düzeltilir)
  setCurrent(doc, 'Elektrik');
  const p = propsFromStyle({ ...s.tbl.Elektrik, DIMTXT: 3.5 }, { h0: 2.5 });
  doc.addEntities('ö', [dim({ ...p, _dovr: { DIMTXT: 3.5 } })]);
  const txt = writeDxf2004(doc);
  const { db, d: d2 } = await reopen(txt);
  const names = db.dimstyles.map((x) => x.name);
  assert.equal(names.filter((n) => n === 'Standard').length, 1, 'Standard yinelenmez');
  assert.ok(names.includes('Elektrik') && names.includes('Kesit'), names.join(','));
  assert.ok(/\$DIMSTYLE\s+2\s+Elektrik/.test(txt), 'başlıkta geçerli stil');
  const t2 = dsState(d2).tbl;
  assert.equal(t2.Elektrik.DIMTXT, 3.5); assert.equal(t2.Elektrik.DIMASZ, 2); assert.equal(t2.Elektrik.DIMDEC, 1);
  assert.equal(t2.Elektrik.DIMPOST, '<> mm'); assert.equal(t2.Elektrik.DIMDSEP, '.');
  assert.equal(t2.Kesit.DIMTXT, 5); assert.equal(t2.Standard.DIMTXT, 2);
  const de = [...d2.items.values()].map((i) => i.e).find((e) => e.type === 'DIMENSION');
  assert.equal(de.styleName, 'Elektrik', 'XDATA ile stil adı');
  assert.deepEqual(de._dovr, { DIMTXT: 3.5 });
});

test('DXF gidiş-dönüş: geçerli stil okumada da korunur', { todo: 'src/parsecore.js out.header: DIMSTYLE: db.header?.DIMSTYLE (dosya uyumluluğu çalışması)' }, async () => {
  const doc = new CadDocument();
  createStyle(dsState(doc).tbl, 'Elektrik'); setCurrent(doc, 'Elektrik');
  const { d } = await reopen(writeDxf2004(doc));
  assert.equal(dsState(d).cur, 'Elektrik');
});

test('ad kuralları AutoCAD gibi: nokta, ayraç vb. geçerli; yasak karakter reddedilir (sessizce silinmez); içe alma ve DXF', async () => {
  for (const n of ['ISO-2.5', 'ISO 2.5', 'Mimari (1-50)', 'A+B#1&2@3~!', 'Çatı  Planı', "D'X%[1]{2}^"]) {
    assert.equal(nameError({}, n), null, n); assert.equal(cleanName(n), n);
    const tbl = {}; assert.equal(createStyle(tbl, n).name, n); assert.equal(tbl[n].name, n);
    const e = dim(); assert.ok(setDimXdata(e, dimXdata(dim({ styleName: n })))); assert.equal(e.styleName, n);
  }
  for (const c of '<>/\\":;?*|,=`\t\u0007') { assert.equal(nameError({}, `A${c}B`), 'invalid', JSON.stringify(c)); assert.equal(createStyle({}, `A${c}B`).error, 'invalid'); }
  assert.equal(renameStyle({ A: defaultStyle('A') }, 'A', 'A|B').error, 'invalid');
  assert.equal(nameError({}, 'x'.repeat(256)), 'long'); assert.equal(nameError({}, 'x'.repeat(255)), null);
  const doc = new CadDocument(), skipped = [];
  importDimStyles(doc, ['Standard', 'ISO-2.5', 'Mimari (1-50)', 'Plan', 'XR|ISO', 'VOLTCAD_2', 'KÖTÜ*AD', 'plan'].map((name) => ({ name, DIMTXT: 3 })), { skipped });
  assert.deepEqual(Object.keys(dsState(doc).tbl), ['Standard', 'ISO-2.5', 'Mimari (1-50)', 'Plan']);
  assert.deepEqual(skipped, ['KÖTÜ*AD', 'plan'], 'dış başvuru ve yazıcı kayıtları bildirilmez');
  const { d } = await reopen(writeDxf2004(doc));
  assert.deepEqual(Object.keys(dsState(d).tbl).sort(), ['ISO-2.5', 'Mimari (1-50)', 'Plan', 'Standard']);
});

// ---------------------------------------------------------------- komutlar (sahte düzenleyici)
function fake(doc) {
  const msgs = [];
  const ed = {
    doc, sel: new Set(), prompt: '', finished: null, tool: null,
    app: { message: (m) => msgs.push(m), dimStyle: { txt: 0, dli: 7 } },
    tol: () => 2, setPrompt(p) { ed.prompt = p; }, finishTool(m) { ed.finished = m ?? ''; },
    defaultTextHeight: () => 2.5,
    dimProps() { return { _dimTxt: 1, styleName: 'VOLTCAD' }; },
    hitTest: () => null,
  };
  const host = { app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: () => ({}), toast: (m) => msgs.push(m), renderer: { request() {} } };
  return { ed, host, msgs };
}

test('başlatma: dimProps geçerli stili kullanır; tablo yoksa eski davranış; app.dimStyleDialog yöneticiye bağlanır', async () => {
  const doc = new CadDocument();
  const { ed, host } = fake(doc);
  const legacyDlg = () => 'eski';
  host.app.dimStyleDialog = legacyDlg;
  setHost(host);
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(ed.dimProps(), { _dimTxt: 1, styleName: 'VOLTCAD' }, 'tablo kurulmamış: eski dimProps');
  EXT.ensureTable(doc, host);
  const s = dsState(doc);
  createStyle(s.tbl, 'E'); s.tbl.E.DIMTXT = 4; setCurrent(doc, 'E'); setOverride(doc, 'DIMDEC', 3);
  const p = ed.dimProps();
  assert.equal(p._dimTxt, 4); assert.equal(p._prec, 3); assert.equal(p.styleName, 'E'); assert.deepEqual(p._dovr, { DIMDEC: 3 });
  assert.equal(typeof host.app.dimStyleDialog, 'function');
  assert.notEqual(host.app.dimStyleDialog, legacyDlg);
  host.app.dimStyleDialog = () => 'yeni eski';
  assert.equal(host.app.dimStyleDialogLegacy(), 'yeni eski', 'main.js ataması eski sürüm olarak saklanır');
  assert.deepEqual(host.app.dimStyle, { txt: 0, dli: 7 }, 'stil değişimi kullanıcı tercihine yazılmaz');
  let saved = 0; host.app.onDraftingChange = () => { saved++; };
  assert.ok(EXT.saveAsDefault(host)); assert.equal(saved, 1, 'tercih hemen kaydedilir');
  assert.equal(host.app.dimStyle.txt, 4); assert.equal(host.app.dimStyle.prec, 3); assert.equal(host.app.dimStyle.dli, 7, 'DIMDLI korunur');
});

test('ensureTable: eski tek stil tercihi Standard\'a taşınır', () => {
  const doc = new CadDocument();
  EXT.ensureTable(doc, { app: { dimStyle: { txt: 3, prec: 1, suffix: ' m' } } });
  const st = dsState(doc).tbl.Standard;
  assert.equal(st.DIMTXT, 3); assert.equal(st.DIMDEC, 1); assert.equal(st.DIMPOST, '<> m');
  assert.equal(EXT.sampleText(st), '1234,6 m');
  assert.equal(EXT.sampleText({ ...st, DIMDSEP: '.', DIMPOST: 'L=<>' }), 'L=1234.6');
});

test('-DIMSTYLE: kaydet, geri yükle, ~karşılaştır, uygula, durum', async () => {
  const doc = new CadDocument();
  const { ed, host, msgs } = fake(doc);
  setHost(host);
  const [a] = doc.addEntities('ö', [dim()]);
  setOverride(doc, 'DIMTXT', 6);
  let tv = EXT.dimStyleCl(ed);
  assert.match(tv.prompt, /Standard/);
  assert.equal(tv.onValue('S'), true);
  tv.onValue('Büyük');
  assert.equal(dsState(doc).cur, 'Büyük'); assert.equal(dsState(doc).tbl['Büyük'].DIMTXT, 6); assert.equal(hasOverrides(doc), false);
  tv = EXT.dimStyleCl(ed);
  tv.onValue('R'); tv.onValue('~standard');
  assert.match(msgs.at(-1), /DIMTXT: 6 → 0/);
  tv.onValue('Standard');
  assert.equal(dsState(doc).cur, 'Standard');
  tv = EXT.dimStyleCl(ed);
  tv.onValue('ST');
  assert.ok(msgs.some((m) => m.startsWith('DIMSCALE = ')));
  setCurrent(doc, 'Büyük');
  ed.sel = new Set([a]);
  tv = EXT.dimStyleCl(ed);
  tv.onValue('A');
  assert.equal(get(doc, a).styleName, 'Büyük'); assert.equal(get(doc, a)._dimTxt, 6);
  tv = EXT.dimStyleCl(ed);
  tv.onValue('R'); tv.onValue('yok');
  assert.ok(msgs.some((m) => /bulunamadı/.test(m)));
});

test('DIMOVERRIDE: değişken + değer, seçili ölçülere; temizle', () => {
  const doc = new CadDocument();
  const { ed, host, msgs } = fake(doc);
  setHost(host);
  EXT.ensureTable(doc, host);
  const [a, b] = doc.addEntities('ö', [dim({ styleName: 'Standard' }), dim({ styleName: 'Eski' })]);
  ed.sel = new Set([a, b]);
  let tv = EXT.dimOverrideTool(ed);
  assert.equal(tv.onValue('DIMFOO'), true);
  assert.ok(/Bilinmeyen/.test(msgs.at(-1)));
  tv.onValue('dimtxt'); tv.onValue('7');
  tv.onValue('DIMPOST'); tv.onValue('<> cm');
  tv.finish();
  assert.equal(get(doc, a)._dimTxt, 7); assert.equal(get(doc, a)._suffix, ' cm');
  assert.equal(get(doc, b).styleName, 'Eski', 'tabloda olmayan stil adı korunur'); assert.equal(get(doc, b)._dimTxt, 7);
  tv = EXT.dimOverrideTool(ed);
  tv.onValue('C');
  assert.equal(get(doc, a)._dovr, undefined);
});

test('yönetici sonucu: yeniden adlandırma ve değişen stil tek geri alma adımında ölçülere yansır', () => {
  const doc = new CadDocument();
  const { ed, host } = fake(doc);
  setHost(host);
  const s = EXT.ensureTable(doc, host);
  createStyle(s.tbl, 'A'); s.tbl.A.DIMTXT = 3;
  const [x, y] = doc.addEntities('ö', [dim({ styleName: 'A', _dimTxt: 3 }), dim({ styleName: 'Standard' })]);
  const work = structuredClone(doc._dimStyles);
  renameStyle(work.tbl, 'A', 'B'); work.tbl.B.DIMTXT = 8;
  const n = EXT.commitStyles(ed, doc, work, { renames: [['A', 'B']], touched: ['B'], update: true });
  assert.equal(n, 1);
  assert.equal(get(doc, x).styleName, 'B'); assert.equal(get(doc, x)._dimTxt, 8);
  assert.equal(get(doc, y)._dimTxt, 2.5, 'dokunulmayan stil');
  doc.undo();
  assert.equal(get(doc, x).styleName, 'A'); assert.equal(get(doc, x)._dimTxt, 3);
  assert.deepEqual(Object.keys(dsState(doc).tbl), ['Standard', 'A'], 'tablo da geri alınır'); assert.equal(dsState(doc).tbl.A.DIMTXT, 3);
  assert.equal(usageCount(doc, 'A'), 1);
  doc.redo();
  assert.equal(get(doc, x).styleName, 'B'); assert.equal(dsState(doc).tbl.B.DIMTXT, 8); assert.equal(dsState(doc).tbl.A, undefined);
  const depth = doc.undoStack.length;
  assert.equal(EXT.commitStyles(ed, doc, structuredClone(doc._dimStyles)), 0);
  assert.equal(doc.undoStack.length, depth, 'değişiklik yoksa adım açılmaz');
});

test('-DIMSTYLE: kaydet / geri yükle / ölçüden stil geri alınır; yeniden tanımlama ölçüleri günceller; geçersiz ad reddedilir', () => {
  const doc = new CadDocument();
  const { ed, host, msgs } = fake(doc);
  setHost(host);
  const s = EXT.ensureTable(doc, host);
  createStyle(s.tbl, 'Elektrik'); s.tbl.Elektrik.DIMTXT = 3; setCurrent(doc, 'Elektrik'); setOverride(doc, 'DIMTXT', 5);
  const [a, b, c] = doc.addEntities('ö', [dim({ styleName: 'Elektrik', _dimTxt: 3 }), dim({ styleName: 'Standard' }), dim({ styleName: 'Eski', _dimTxt: 9 })]);
  const run = (...v) => { const tv = EXT.dimStyleCl(ed); for (const x of v) tv.onValue(x); return tv; };
  run('S', 'A|B');
  assert.match(msgs.at(-1), /karakter/); assert.deepEqual(Object.keys(dsState(doc).tbl), ['Standard', 'Elektrik']);
  run('S', 'elektrik');
  assert.equal(dsState(doc).tbl.Elektrik.DIMTXT, 5); assert.equal(get(doc, a)._dimTxt, 5, 'stili kullanan ölçü güncellenir'); assert.equal(get(doc, b)._dimTxt, 2.5);
  assert.match(ed.finished, /1 ölçü/);
  doc.undo();
  assert.equal(get(doc, a)._dimTxt, 3); assert.equal(dsState(doc).tbl.Elektrik.DIMTXT, 3); assert.deepEqual(dsState(doc).ovr, { DIMTXT: 5 });
  run('S', 'Yeni 2.5');
  assert.equal(dsState(doc).cur, 'Yeni 2.5');
  doc.undo();
  assert.equal(dsState(doc).cur, 'Elektrik'); assert.equal(dsState(doc).tbl['Yeni 2.5'], undefined);
  run('R', 'Standard');
  assert.equal(dsState(doc).cur, 'Standard');
  doc.undo();
  assert.equal(dsState(doc).cur, 'Elektrik'); assert.deepEqual(dsState(doc).ovr, { DIMTXT: 5 });
  ed.hitTest = () => c;
  run('R').onPoint([0, 0]);
  assert.equal(dsState(doc).tbl[dsState(doc).cur].DIMTXT, 9, 'tabloda olmayan stil: ölçüden');
  doc.undo();
  assert.equal(dsState(doc).cur, 'Elektrik'); assert.equal(Object.keys(dsState(doc).tbl).length, 2);
});

test('paftalar ve bloklar: kullanım sayılır; yeniden adlandırma / değişiklik açılmamış paftaya, açık paftaya ve bloğa işler; tek geri al', () => {
  const doc = new CadDocument();
  const { ed, host } = fake(doc);
  setHost(host);
  const s = EXT.ensureTable(doc, host);
  createStyle(s.tbl, 'Kesit'); s.tbl.Kesit.DIMTXT = 3;
  const K = () => dim({ styleName: 'Kesit', _dimTxt: 3 });
  const lay = (name, entities) => ({ name, tab: 1, entities, viewports: [] });
  doc.layouts = [lay('L1', [K()]), lay('L2', [K(), dim()]), lay('L3', [dim()])];
  doc.blocks.set('B1', { name: 'B1', basePoint: P(0, 0), entities: [K(), { type: 'LINE', layer: '0', startPoint: P(0, 0), endPoint: P(1, 0) }] });
  const p1 = doc.paperDoc(doc.layouts[0]);
  assert.equal(usageCount(doc, 'kesit'), 3);
  ed.doc = p1; // L1 açık
  const work = structuredClone(doc._dimStyles);
  renameStyle(work.tbl, 'Kesit', 'K2'); work.tbl.K2.DIMTXT = 7;
  assert.equal(EXT.commitStyles(ed, doc, work, { renames: [['Kesit', 'K2']], touched: ['K2'] }), 3);
  const first = (d) => d.items.get(d.order[0]).e;
  const look = () => [first(p1), first(doc.layouts[1]._doc), doc.blocks.get('B1').entities[0]].map((e) => [e.styleName, e._dimTxt]);
  assert.deepEqual(look(), Array(3).fill(['K2', 7]));
  assert.equal(doc.layouts[2]._doc, undefined, 'ilgisiz pafta belgeye çevrilmez');
  assert.equal(usageCount(doc, 'K2'), 3);
  p1.undo(); // bulunulan sekmede tek adım
  assert.deepEqual(look(), Array(3).fill(['Kesit', 3])); assert.ok(dsState(doc).tbl.Kesit && !dsState(doc).tbl.K2);
  p1.redo();
  assert.deepEqual(look(), Array(3).fill(['K2', 7])); assert.equal(dsState(doc).tbl.K2.DIMTXT, 7);
});

test('çizim açmak kullanıcının ölçü tercihini değiştirmez (DXF/DWG ve .vcad); yeni çizim tercihle başlar', () => {
  const doc = new CadDocument();
  const { ed, host, msgs } = fake(doc);
  host.app.dimStyle = { txt: 3, prec: 1, dli: 7 };
  setHost(host);
  const pref = structuredClone(host.app.dimStyle);
  const db = (dimstyles) => ({ header: {}, layers: [], ltypes: [], blocks: [], entities: [], dimstyles });
  doc.load(db([{ name: 'Standard', DIMTXT: 0.18, DIMDEC: 4 }, { name: 'KÖTÜ*AD' }]), 'müşteri');
  assert.equal(ed.doc._dimStyles.tbl.Standard.DIMTXT, 0.18);
  assert.deepEqual(host.app.dimStyle, pref);
  assert.match(msgs.at(-1), /KÖTÜ\*AD/, 'alınamayan kayıt bildirilir');
  registry.nativeHooks.find((h) => h.key === 'dimstyle').load(doc, { tbl: { Standard: { DIMTXT: 0.2 } } });
  assert.deepEqual(host.app.dimStyle, pref);
  doc.load(db([]), 'yeni');
  assert.equal(doc._dimStyles, undefined);
  assert.equal(EXT.ensureTable(doc, host).tbl.Standard.DIMTXT, 3, 'kullanıcının kendi değeri');
});

test('kayıt: DIMSTYLE ve MLEADER araç komutları tanımlı ve inceleme modunda yasak', async () => {
  await import('../src/ext/mleadertools.js');
  const { classifyCommand } = await import('../src/review/mode.js');
  for (const [cmd, name] of [['-DIMSTYLE', 'dimstylecl'], ['DOV', 'dimoverride'], ['DIMOVERRIDE', 'dimoverride'], ['DDIM', 'dimstylemgr'], ['MLA', 'mleaderalign'], ['MLEADERCOLLECT', 'mleadercollect'], ['AIMLEADEREDITREMOVE', 'mleaderremove']]) {
    assert.equal(registry.commands[cmd], name, cmd);
    assert.equal(classifyCommand(name), 'deny', name);
  }
  assert.ok(DS_VARS.DIMTXT.label);
});
