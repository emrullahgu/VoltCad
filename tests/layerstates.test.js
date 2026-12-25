// Katman durumları, filtreler, hazır elektrik durumları, .las, .vcad ve DXF 2004 (ACAD_LAYERSTATES) gidiş-dönüş
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { registry, registerNativeHook, registerLayerRename } from '../src/ext-api.js';
import {
  LS, MASK_ALL, captureState, saveState, deleteState, renameState, getState, listStates, computeRestore, applyEdits, hiddenBy,
  wcmatch, filterMatch, filterMatchAny, BUILTIN_FILTERS, saveFilter, deleteFilter, filtersOf, PRESETS, getPreset, computePreset,
  trToCode, codeToTr, colorCodes, exportLas, parseLas, stateFromXrecord, layerStatesFromLibredwg, layerStatesDxfFinalizer,
  serializeLayerData, restoreLayerData, validateName, renameLayerRefs, numMatch, wcValid,
} from '../src/layerstates.js';
import { budget } from './_env.js';

function sampleDoc() {
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', '#ff0000');
  doc.addLayer('E-AYDINLATMA', '#ffff00', { lt: 'DASHED', lw: 35 });
  doc.addLayer('E-ZAYIF-AKIM', '#00ffff');
  doc.addLayer('E-PANO', '#ff00ff');
  doc.addLayer('E-LINYE', '#00ff00');
  doc.addLayer('MİMARİ-DUVAR', '#808080');
  doc.addLayer('MIMARI-KAPI', '#1e90ff', { transparency: 20 });
  doc.addEntities('ekle', [
    { type: 'LINE', layer: 'E-PRIZ', colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } },
    { type: 'LINE', layer: 'MİMARİ-DUVAR', colorIndex: 256, startPoint: { x: 0, y: 5 }, endPoint: { x: 10, y: 5 } },
  ]);
  return doc;
}

test('yakala → değiştir → geri yükle: tüm özellikler eski haline döner; geri al/yinele düzenlemeleri', () => {
  const doc = sampleDoc();
  const st = saveState(doc, captureState(doc, 'Başlangıç', { desc: 'ilk', current: 'E-PRIZ' }));
  assert.equal(st.mask, MASK_ALL);
  assert.equal(st.layers.length, doc.layers.size);
  const P = doc.layers.get('E-PRIZ'), A = doc.layers.get('E-AYDINLATMA'), M = doc.layers.get('MIMARI-KAPI');
  P.off = true; P.color = '#123456'; A.frozen = true; A.lt = ''; A.lw = null; M.locked = true; M.transparency = 60;
  const r = computeRestore(doc, getState(doc, 'başlangıç'), { currentLayer: '0' });
  assert.equal(r.current, 'E-PRIZ');
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.edits.map((e) => e.name).sort(), ['E-AYDINLATMA', 'E-PRIZ', 'MIMARI-KAPI']);
  applyEdits(doc, r.edits, 'after');
  assert.equal(P.off, false); assert.equal(P.color, '#ff0000');
  assert.equal(A.frozen, false); assert.equal(A.lt, 'DASHED'); assert.equal(A.lw, 35);
  assert.equal(M.locked, false); assert.equal(M.transparency, 20);
  applyEdits(doc, r.edits, 'before'); // geri al
  assert.equal(P.off, true); assert.equal(P.color, '#123456'); assert.equal(A.lw, null); assert.equal(M.transparency, 60);
});

test('maske: yalnız seçilen özellikler geri yüklenir; durumda olmayan katmanlar isteğe bağlı kapatılır', () => {
  const doc = sampleDoc();
  saveState(doc, captureState(doc, 'S'));
  doc.addLayer('YENI', '#ffffff');
  const P = doc.layers.get('E-PRIZ');
  P.off = true; P.color = '#000080';
  let r = computeRestore(doc, getState(doc, 'S'), { mask: LS.COLOR });
  applyEdits(doc, r.edits);
  assert.equal(P.off, true, 'açık/kapalı maskede yok');
  assert.equal(P.color, '#ff0000');
  r = computeRestore(doc, getState(doc, 'S'), { mask: LS.ON, offMissing: true });
  assert.ok(r.edits.some((e) => e.name === 'YENI' && e.after.off));
  assert.deepEqual([...hiddenBy(r.edits)].sort(), ['YENI']);
});

test('geçerli katman dondurulmaz; eksik katmanlar raporlanır', () => {
  const doc = sampleDoc();
  doc.layers.get('E-PANO').frozen = true;
  const st = captureState(doc, 'Donuk');
  st.layers.push({ name: 'SİLİNMİŞ', off: false, frozen: false, locked: false, color: '#ffffff', lt: '', lw: null, transparency: 0 });
  saveState(doc, st);
  doc.layers.get('E-PANO').frozen = false;
  const r = computeRestore(doc, getState(doc, 'Donuk'), { currentLayer: 'E-PANO', setCurrent: false });
  assert.equal(r.keptThawed, 'E-PANO');
  assert.ok(!r.edits.some((e) => e.name === 'E-PANO'));
  assert.deepEqual(r.missing, ['SİLİNMİŞ']);
});

test('ad doğrulama, yinelenen ad, yeniden adlandırma ve silme (harf duyarsız, Türkçe İ)', () => {
  const doc = sampleDoc();
  assert.equal(validateName(''), 'Ad boş olamaz');
  assert.match(validateName('a*b'), /içeremez/);
  assert.equal(validateName('Aydınlatma planı'), null);
  saveState(doc, captureState(doc, 'Plan İç'));
  assert.throws(() => saveState(doc, captureState(doc, 'PLAN İÇ')), /var/);
  saveState(doc, captureState(doc, 'plan iç', { desc: 'yeni' }), { overwrite: true });
  assert.equal(listStates(doc).length, 1);
  assert.equal(getState(doc, 'PLAN IÇ').desc, 'yeni');
  saveState(doc, captureState(doc, 'B'));
  assert.throws(() => renameState(doc, 'B', 'plan iç'), /var/);
  renameState(doc, 'B', 'C');
  assert.deepEqual(listStates(doc).map((s) => s.name), ['C', 'plan iç']);
  assert.equal(deleteState(doc, 'c'), true);
  assert.equal(deleteState(doc, 'c'), false);
});

test('WCMATCH joker: * ? # @ . [..] [~..] ~ , ` ve harf duyarsızlığı', () => {
  assert.ok(wcmatch('E-PRIZ', 'e-*'));
  assert.ok(!wcmatch('MIMARI', 'E-*'));
  assert.ok(wcmatch('MIMARI', '~E-*'));
  assert.ok(wcmatch('K1', 'K#'));
  assert.ok(!wcmatch('KA', 'K#'));
  assert.ok(wcmatch('KA', 'K@'));
  assert.ok(wcmatch('K-', 'K.'));
  assert.ok(wcmatch('E-PANO', 'E-ZAYIF*,E-PANO'));
  assert.ok(wcmatch('A2', '[AB]#'));
  assert.ok(!wcmatch('C2', '[AB]#'));
  assert.ok(wcmatch('C2', '[~AB]#'));
  assert.ok(wcmatch('A*B', 'A`*B'));
  assert.ok(!wcmatch('AXB', 'A`*B'));
  assert.ok(wcmatch('mimari-duvar', 'MİMARİ-*'));
  assert.ok(wcmatch('E-AYDINLATMA', 'E-AYD?NLATMA'));
});

test('özellik ve grup filtreleri, ters çevirme ve hazır filtreler', () => {
  const doc = sampleDoc();
  const counts = new Map([['E-PRIZ', 1], ['MİMARİ-DUVAR', 1]]);
  const L = (n) => doc.layers.get(n);
  const f1 = { type: 'prop', name: 'Kırmızı E', rules: { name: 'E-*', color: '1' } };
  assert.ok(filterMatch(L('E-PRIZ'), f1));
  assert.ok(!filterMatch(L('E-PANO'), f1));
  assert.ok(filterMatch(L('MIMARI-KAPI'), { type: 'prop', name: 'x', rules: { color: '#1E90FF' } }));
  assert.ok(filterMatch(L('E-AYDINLATMA'), { type: 'prop', name: 'x', rules: { lt: 'DASH*', lw: '0.35' } }));
  assert.ok(filterMatch(L('E-AYDINLATMA'), { type: 'prop', name: 'x', rules: { lw: '35' } }));
  assert.ok(filterMatch(L('E-PRIZ'), { type: 'prop', name: 'x', rules: { lw: 'varsayılan' } }));
  assert.ok(filterMatch(L('MIMARI-KAPI'), { type: 'prop', name: 'x', rules: { transparency: '>=20' } }));
  assert.ok(!filterMatch(L('E-PRIZ'), { type: 'prop', name: 'x', rules: { transparency: '<>0' } }));
  assert.ok(filterMatch(L('E-PRIZ'), { type: 'prop', name: 'x', rules: { used: true } }, { counts }));
  assert.ok(!filterMatch(L('E-PANO'), { type: 'prop', name: 'x', rules: { used: true } }, { counts }));
  L('E-PANO').off = true;
  assert.ok(filterMatch(L('E-PANO'), { type: 'prop', name: 'x', rules: { on: false } }));
  const g = { type: 'group', name: 'G', layers: ['e-priz', 'E-PANO'] };
  assert.ok(filterMatch(L('E-PRIZ'), g));
  assert.ok(!filterMatch(L('E-LINYE'), g));
  assert.ok(filterMatch(L('E-LINYE'), { ...g, invert: true }));
  const hidden = BUILTIN_FILTERS.find((b) => b.key === '*hidden');
  assert.ok(filterMatchAny(L('E-PANO'), hidden));
  assert.ok(!filterMatchAny(L('E-PRIZ'), hidden));
  const base = BUILTIN_FILTERS.find((b) => b.key === '*base');
  assert.ok(filterMatchAny(L('MİMARİ-DUVAR'), base) && !filterMatchAny(L('E-PRIZ'), base));
  assert.ok(numMatch(5, '5') && numMatch(5, '<6') && !numMatch(5, '>5'));
  // filtre deposu
  saveFilter(doc, g);
  assert.throws(() => saveFilter(doc, { ...g, name: 'g' }), /var/);
  saveFilter(doc, { ...g, name: 'G2', layers: ['E-LINYE'] }, 'G');
  assert.deepEqual(filtersOf(doc).map((f) => f.name), ['G2']);
  renameLayerRefs(doc, 'E-LINYE', 'E-LİNYE-2');
  assert.deepEqual(filtersOf(doc)[0].layers, ['E-LİNYE-2']);
  assert.ok(deleteFilter(doc, 'g2'));
});

test('hazır elektrik durumları: Kuvvetli, Zayıf, Aydınlatma, Altlık soluk / normal', () => {
  const doc = sampleDoc();
  assert.deepEqual(PRESETS.map((p) => p.name).slice(0, 4), ['Kuvvetli akım', 'Zayıf akım', 'Aydınlatma', 'Altlık soluk']);
  const run = (key) => applyEdits(doc, computePreset(doc, getPreset(key), { currentLayer: '0' }).edits);
  const vis = () => [...doc.layers.values()].filter((L) => !L.off && !L.frozen).map((L) => L.name).sort();
  run('kuvvetli');
  assert.ok(doc.layers.get('E-ZAYIF-AKIM').off);
  assert.ok(!doc.layers.get('E-PRIZ').off && !doc.layers.get('MİMARİ-DUVAR').off);
  run('zayif');
  assert.deepEqual(vis(), ['0', 'E-ZAYIF-AKIM', 'MIMARI-KAPI', 'MİMARİ-DUVAR']);
  run('aydinlatma');
  assert.deepEqual(vis(), ['0', 'E-AYDINLATMA', 'E-LINYE', 'E-PANO', 'MIMARI-KAPI', 'MİMARİ-DUVAR']);
  run('altlik');
  assert.equal(doc.layers.get('MİMARİ-DUVAR').transparency, 70);
  assert.equal(doc.layers.get('MİMARİ-DUVAR').locked, true);
  assert.equal(doc.layers.get('E-PRIZ').transparency, 0);
  assert.equal(doc.layers.get('E-PRIZ').locked, false);
  run('normal');
  assert.equal(vis().length, doc.layers.size);
  assert.ok([...doc.layers.values()].every((L) => !L.locked && !L.transparency));
  assert.equal(getPreset('Altlık soluk').key, 'altlik');
});

test('renk / saydamlık kodlaması (92 = 0xC2RRGGBB, 440 = 0x02000000|alfa)', () => {
  assert.equal(trToCode(0), 0);
  assert.equal(trToCode(50), 33554559);
  assert.equal(codeToTr(33554559), 50);
  assert.equal(codeToTr(0), 0);
  for (const t of [5, 20, 45, 70, 90]) assert.equal(codeToTr(trToCode(t)), t);
  assert.deepEqual(colorCodes('#ff0000'), { aci: 1, tc: null });
  assert.equal(colorCodes('#0a141e').tc, -1039526882);
});

test('.las dışa → içe aktarma gidiş-dönüş (Türkçe adlar, gerçek renk, saydamlık, kalınlık)', () => {
  const doc = sampleDoc();
  doc.layers.get('E-PANO').frozen = true;
  doc.layers.get('E-PRIZ').off = true;
  const st = saveState(doc, captureState(doc, 'Kat Planı — Ç', { desc: 'açıklama ğüş', current: 'E-PANO', mask: LS.ON | LS.COLOR | LS.TRANSPARENCY }));
  const txt = exportLas([st]);
  assert.match(txt, /LAYERSTATEDICTIONARY/);
  assert.ok(!/[^\x00-\x7e]/.test(txt), 'yalnız ASCII');
  const [back] = parseLas(txt);
  assert.equal(back.name, st.name);
  assert.equal(back.desc, st.desc);
  assert.equal(back.current, 'E-PANO');
  assert.equal(back.mask, st.mask);
  const by = (s, n) => s.layers.find((L) => L.name === n);
  for (const L of st.layers) assert.deepEqual(by(back, L.name), L, L.name);
});

test('.las: AutoCAD biçimli dosyayı (ek bölüm, bilinmeyen kodlar) okur', () => {
  const las = ['0', 'LAYERSTATEDICTIONARY', '0', 'LAYERSTATE', '1', 'ELEKTRIK', '91', '2047', '301', 'Aciklama', '290', '0', '302', '0',
    '8', '0', '90', '8', '62', '7', '370', '-3', '6', 'Continuous', '2', 'Color_7', '440', '0',
    '8', 'E-PRIZ', '90', '15', '62', '-1', '370', '25', '6', 'HIDDEN', '2', 'Color_1', '440', '33554559', '94', '3',
    '0', 'LAYERSTATEPROPERTIES', '91', '0'].join('\r\n');
  const [s] = parseLas(las);
  assert.equal(s.name, 'ELEKTRIK');
  assert.equal(s.mask, MASK_ALL);
  const P = s.layers.find((L) => L.name === 'E-PRIZ');
  assert.deepEqual(P, { name: 'E-PRIZ', off: true, frozen: true, locked: true, plot: true, color: '#ff0000', lt: 'HIDDEN', lw: 25, transparency: 50 });
  assert.equal(s.layers.find((L) => L.name === '0').lt, '');
});

test('XRECORD okuma: 330 katman tutamacı / 8 katman adı ve 331 çizgi tipi tutamacı', () => {
  const data = [[280, 1], [91, 2559], [301, 'd'], [290, 0], [302, 'E-PANO'],
    [330, '2B'], [90, 3], [62, 3], [370, 50], [331, '1A'], [1, 'Color_3'], [440, 0],
    { code: 8, value: 'ESKI' }, { code: 90, value: 8 }, { code: 62, value: 5 }, { code: 92, value: -1039526882 }, { code: 6, value: 'DOT' }];
  const s = stateFromXrecord('X', data, { layerByHandle: new Map([['2B', 'E-PANO']]), ltByHandle: new Map([['1A', 'Dashed']]) });
  assert.equal(s.current, 'E-PANO');
  assert.equal(s.mask, 2559 & MASK_ALL);
  assert.deepEqual(s.layers[0], { name: 'E-PANO', off: true, frozen: true, locked: false, plot: false, color: '#00ff00', lt: 'DASHED', lw: 50, transparency: 0 });
  assert.equal(s.layers[1].color, '#0a141e');
  assert.equal(s.layers[1].lt, 'DOT');
});

test('.vcad: docExt kancası ile durumlar ve filtreler saklanır / geri yüklenir', () => {
  const key = 'layerstates-test';
  const hook = { key, save: serializeLayerData, load: restoreLayerData };
  registerNativeHook(hook);
  try {
    const doc = sampleDoc();
    saveState(doc, captureState(doc, 'A', { desc: 'x' }));
    saveFilter(doc, { type: 'prop', name: 'F', rules: { name: 'E-*', on: true } });
    const o = JSON.parse(JSON.stringify(doc.toNative()));
    assert.ok(o.docExt[key].states.length === 1);
    const d2 = new CadDocument();
    d2.loadNative(o, 'a.vcad');
    assert.equal(getState(d2, 'a').desc, 'x');
    assert.equal(filtersOf(d2)[0].rules.on, true);
    // boş belge: docExt'e anahtar yazılmaz, yükleme durumları sıfırlar
    const d3 = new CadDocument();
    assert.equal(d3.toNative().docExt[key], undefined);
    d2.loadNative(d3.toNative(), 'b.vcad');
    assert.equal(listStates(d2).length, 0);
  } finally { registry.nativeHooks.splice(registry.nativeHooks.indexOf(hook), 1); }
});

test('DXF 2004: ACAD_LAYERSTATES sözlüğü + XRECORD yazılır ve libredwg ile geri okunur', async () => {
  registry.dxfFinalizers.push(layerStatesDxfFinalizer);
  try {
    const doc = sampleDoc();
    doc.layers.get('E-PANO').locked = true;
    doc.layers.get('MIMARI-KAPI').off = true;
    saveState(doc, captureState(doc, 'Elektrik Ç', { desc: 'açıklama', current: 'E-PRIZ' }));
    doc.layers.get('E-PANO').locked = false;
    saveState(doc, captureState(doc, 'İkinci', { mask: LS.ON | LS.FROZEN }));
    const txt = writeDxf2004(doc);
    assert.match(txt, /ACAD_LAYERSTATES/);
    assert.match(txt, /\{ACAD_XDICTIONARY/);
    // tutamaçlar benzersiz
    const lines = txt.split('\r\n');
    const hs = []; for (let i = 0; i + 1 < lines.length; i += 2) if (lines[i].trim() === '5') hs.push(lines[i + 1]);
    assert.equal(new Set(hs).size, hs.length);

    const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + path.sep);
    const buf = Buffer.from(txt, 'latin1');
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    const ptr = lib.dwg_read_data(ab, Dwg_File_Type.DXF);
    const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    const states = layerStatesFromLibredwg(raw.objects, raw.tables);
    assert.deepEqual(states.map((s) => s.name).sort(), ['Elektrik Ç', 'İkinci']);
    const e = states.find((s) => s.name === 'Elektrik Ç');
    assert.equal(e.desc, 'açıklama');
    assert.equal(e.current, 'E-PRIZ');
    assert.equal(e.mask, MASK_ALL);
    const orig = getState(doc, 'Elektrik Ç');
    for (const L of orig.layers) assert.deepEqual(e.layers.find((x) => x.name === L.name), L, L.name);
    assert.equal(states.find((s) => s.name === 'İkinci').mask, LS.ON | LS.FROZEN);
    // yükleme kancası gibi: belgeye uygula
    const d2 = new CadDocument();
    restoreLayerData(d2, { states });
    assert.equal(listStates(d2).length, 2);
  } finally { registry.dxfFinalizers.splice(registry.dxfFinalizers.indexOf(layerStatesDxfFinalizer), 1); }
});

test('XRECORD: tutamaçsız girdiler (libredwg) dizin kaydıyla eşlenir; sayı tutmazsa katmanlar atlanır, çizgi tipi bilinmezse maskeden düşer', () => {
  const data = [[91, 1767], [301, ''], [290, 0], [302, 'B'], [90, 9], [62, 1], [370, -3], [1, 'Color_1'], [440, 0], [90, 8], [62, 3], [370, 50], [1, 'Color_3'], [440, 33554559]];
  const s = stateFromXrecord('S', data, { index: [{ name: 'A', lt: 'DASHED' }, { name: 'B', lt: '' }] });
  assert.deepEqual(s.layers.map((L) => [L.name, L.off, L.color, L.lt, L.lw, L.transparency]), [['A', true, '#ff0000', 'DASHED', null, 0], ['B', false, '#00ff00', '', 50, 50]]);
  assert.equal(s.mask & LS.LTYPE, LS.LTYPE);
  assert.equal(stateFromXrecord('S', data, { index: [{ name: 'A', lt: '' }] }).layers.length, 0); // sayı tutmuyor
  const noLt = stateFromXrecord('S', [[91, 1767], [8, 'A'], [90, 0], [62, 7]]);
  assert.equal(noLt.layers[0].name, 'A');
  assert.equal(noLt.mask & LS.LTYPE, 0);
});

test('çizdir bayrağı durumla saklanır ve geri yüklenir; maskesinde olmayan eski durum dokunmaz', () => {
  assert.equal(MASK_ALL & LS.PLOT, LS.PLOT);
  const doc = sampleDoc();
  doc.layers.get('E-PRIZ').plot = false;
  const st = captureState(doc, 'P');
  const [back] = parseLas(exportLas([st]));
  assert.equal(back.layers.find((L) => L.name === 'E-PRIZ').plot, false);
  assert.equal(back.layers.find((L) => L.name === 'E-PANO').plot, true);
  delete doc.layers.get('E-PRIZ').plot;
  assert.equal(computeRestore(doc, { ...back, mask: MASK_ALL & ~LS.PLOT }).edits.length, 0);
  const r = computeRestore(doc, back);
  applyEdits(doc, r.edits, 'after'); assert.equal(doc.layers.get('E-PRIZ').plot, false);
  applyEdits(doc, r.edits, 'before'); assert.equal(doc.layers.get('E-PRIZ').plot, undefined);
});

test('DXF 2004: durum yoksa çıktı değişmez', () => {
  registry.dxfFinalizers.push(layerStatesDxfFinalizer);
  try {
    const doc = sampleDoc();
    const a = writeDxf2004(doc);
    assert.ok(!a.includes('ACAD_LAYERSTATES'));
  } finally { registry.dxfFinalizers.splice(registry.dxfFinalizers.indexOf(layerStatesDxfFinalizer), 1); }
});

test('inceleme düzeltmesi: geçersiz WCMATCH deseni (ters aralık) hata fırlatmaz, eşleşmez; filtre kaydı reddedilir', () => {
  assert.doesNotThrow(() => wcmatch('X', '[Z-A]'));
  assert.equal(wcmatch('X', '[Z-A]'), false);
  assert.equal(wcmatch('E-9', 'E-[9-0]'), false);
  assert.equal(wcmatch('A', '~[Z-A]'), false, 'geçersiz desen DEĞİL ile de eşleşmez');
  assert.equal(wcmatch('E-PRIZ', 'E-*,[Z-A]'), false, 'VEYA içinde geçersiz parça tüm deseni geçersiz kılar');
  assert.equal(wcValid('[Z-A]*'), false);
  assert.equal(wcValid('E-[A-Z]*'), true);
  assert.equal(wcmatch('E-PRIZ', 'E-[A-Z]*'), true);
  const doc = sampleDoc();
  assert.throws(() => saveFilter(doc, { type: 'prop', name: 'kotu', rules: { name: '[Z-A]*' } }), /Geçersiz ad deseni/);
  assert.throws(() => saveFilter(doc, { type: 'prop', name: 'kotu2', rules: { lt: '[Z-A]' } }), /Geçersiz çizgi tipi deseni/);
  assert.equal(filtersOf(doc).length, 0);
  // .vcad'den gelmiş geçersiz filtre de katman listesini kırmaz
  for (const L of doc.layers.values()) assert.equal(filterMatch(L, { type: 'prop', name: 'x', rules: { name: '[Z-A]*' } }), false);
});

test('inceleme düzeltmesi: grup filtresi üye kümesi önbelleğe alınır (büyük grup hızlı), dizi değişince tazelenir', () => {
  const layers = Array.from({ length: 5000 }, (_, i) => ({ name: 'K-' + i }));
  const f = { type: 'group', name: 'büyük', layers: layers.filter((_, i) => i % 2 === 0).map((L) => L.name.toLowerCase()) };
  const t0 = Date.now();
  let n = 0;
  for (let pass = 0; pass < 2; pass++) for (const L of layers) if (filterMatch(L, f)) n++;
  const ms = Date.now() - t0;
  assert.equal(n, 5000);
  assert.ok(ms < budget(300), `çok yavaş: ${ms} ms`);
  f.layers.push('k-1');
  assert.equal(filterMatch({ name: 'K-1' }, f), true, 'yerinde eklenen üye görülür');
  f.layers = ['K-3'];
  assert.equal(filterMatch({ name: 'K-1' }, f), false);
  assert.equal(filterMatch({ name: 'k-3' }, f), true);
});

test('inceleme düzeltmesi: yeniden adlandırılan katmanı durum ve grup filtresi izler (renameLayerRefs + registerLayerRename)', () => {
  assert.equal(typeof registerLayerRename, 'function');
  assert.ok(Array.isArray(registry.layerRename));
  const doc = sampleDoc();
  const st = saveState(doc, captureState(doc, 'S', { current: 'E-PRIZ' }));
  saveFilter(doc, { type: 'group', name: 'G', layers: ['E-PRIZ', 'E-PANO'] });
  // main.js layerDialog'un yaptığı gibi yeniden adlandır
  const entries = [...doc.layers.entries()].map(([k, v]) => (k === 'E-PRIZ' ? ['E-PRIZ-2', { ...v, name: 'E-PRIZ-2' }] : [k, v]));
  doc.layers.clear(); for (const [k, v] of entries) doc.layers.set(k, v);
  renameLayerRefs(doc, 'E-PRIZ', 'E-PRIZ-2');
  doc.layers.get('E-PRIZ-2').off = true;
  const r = computeRestore(doc, getState(doc, 'S'));
  assert.deepEqual(r.missing, []);
  assert.equal(r.edits.length, 1);
  assert.equal(r.edits[0].name, 'E-PRIZ-2');
  assert.equal(r.edits[0].after.off, false);
  assert.equal(r.current, 'E-PRIZ-2');
  assert.equal(st.current, 'E-PRIZ-2');
  const g = filtersOf(doc).find((f) => f.name === 'G');
  assert.equal(filterMatch(doc.layers.get('E-PRIZ-2'), g), true);
});
