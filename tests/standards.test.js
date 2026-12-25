// CAD standartları denetimi (src/standards.js): dosya biçimi, denetim, düzeltme + geri al, rapor, .dws (DWG/DXF) şablonu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { enrichTables } from '../src/textltype.js';
import { CadDocument } from '../src/document.js';
import { ACI } from '../src/colors.js';
import {
  parseStandard, serializeStandard, mergeStandards, builtinStandard, standardFromDb, standardFromDoc,
  checkStandards, fixProblems, commitFix, problemIds, reportCsv, reportHtml, newViolations,
  parseColor, parseLineweight, similarity, sameColor, wild, fontNorm, setDimStyleTable, getDimStyleTable, scanUsage, candidatesFor, nativeDimDiffs,
} from '../src/standards.js';
import { budget } from './_env.js';

const line = (layer, extra = {}) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 }, ...extra });
const text = (layer, styleName, extra = {}) => ({ type: 'TEXT', layer, text: 'A', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 2.5, rotation: 0, styleName, ...extra });

const STD = {
  format: 'voltcad-standards', version: 1, name: 'Test standardı',
  layers: [
    { name: 'E-PRIZ', color: 30, linetype: 'CONTINUOUS', lineweight: 0.25 },
    { name: 'E-AYDINLATMA', color: '#ffff00', linetype: 'Continuous' },
    { name: 'A-*', wildcard: true, color: 8 },
    { name: 'REVİZYON', color: 1 },
  ],
  linetypes: [{ name: 'CONTINUOUS' }, { name: 'DASHED', pattern: [12.7, -6.35] }],
  textStyles: [{ name: 'Standard', font: 'txt' }, { name: 'VC-YAZI', font: 'arial.ttf', widthFactor: 0.8 }],
  dimStyles: [{ name: 'ISO-25', default: true, DIMSCALE: 10, DIMTXT: 2.5, DIMASZ: 2.5, DIMDEC: 2 }],
  layerMap: [{ from: '*PRIZ*', to: 'E-PRIZ' }],
};

function drawing() {
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', ACI[30], { lw: 25 });             // uygun
  doc.addLayer('E-AYDINLATMA', '#ff0000');                 // renk uyumsuz
  doc.addLayer('ESKI_PRIZ', '#ffffff');                     // ad: kural → E-PRIZ (katman var → birleştirme)
  doc.addLayer('A-DUVAR', '#808080');                       // joker, uygun
  doc.addLayer('A-KAPI', '#ffffff');                        // joker, renk uyumsuz
  doc.addLayer('REVIZYON', '#ff0000');                      // ad: Türkçe harf farkı → REVİZYON (yok → yeniden adlandırma)
  doc.addLayer('XREF|DUVAR', '#ffffff');                    // dış referans: atlanır
  doc.addLayer('KARALAMA', '#00ff00', { lt: 'HIDDEN' });   // ad: öneri yok; çizgi tipi HIDDEN standart dışı
  doc.textStyles.set('VC-YAZI', { name: 'VC-YAZI', font: 'arial.ttf', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  doc.textStyles.set('ROMANS', { name: 'ROMANS', font: 'romans.shx', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  const ids = doc.addEntities('çiz', [
    line('E-PRIZ'), line('ESKI_PRIZ'), line('ESKI_PRIZ', { lineType: 'DASHED' }), line('REVIZYON'), line('KARALAMA'),
    text('ESKI_PRIZ', 'ROMANS'), text('E-PRIZ', 'VC-YAZI'),
    { type: 'INSERT', layer: 'E-PRIZ', name: 'B1', insertionPoint: { x: 0, y: 0 }, xScale: 1, yScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: 'ESKI_PRIZ', text: 'x', styleName: 'ROMANS', startPoint: { x: 0, y: 0 }, textHeight: 1 }] },
  ]);
  doc.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0 }, entities: [line('ESKI_PRIZ'), text('0', 'ROMANS')] });
  return { doc, ids };
}

test('dosya biçimi: doğrulama, renk / kalınlık / joker çözümü, gidiş-dönüş', () => {
  const s = parseStandard(JSON.stringify(STD));
  assert.equal(s.layers[0].color.hex, ACI[30].toLowerCase());
  assert.equal(s.layers[0].color.aci, 30);
  assert.equal(s.layers[0].lineweight, 25);
  assert.equal(s.layers[1].linetype, 'CONTINUOUS');
  assert.equal(s.layers[2].wildcard, true);
  const again = parseStandard(serializeStandard(s));
  assert.deepEqual(again, s);
  assert.throws(() => parseStandard('{x'), /JSON/);
  assert.throws(() => parseStandard({ layers: [{ name: 'A' }, { name: 'a' }] }), /iki kez/);
  assert.throws(() => parseStandard({ layers: [{ name: 'A', color: 300 }] }), /ACI/);
  assert.throws(() => parseStandard({ layers: [{ name: 'A', lineweight: 0.33 }] }), /Standart dışı çizgi kalınlığı/);
  assert.throws(() => parseStandard({ format: 'baska' }), /Bilinmeyen biçim/);
  assert.equal(parseLineweight('default'), null);
  assert.equal(parseLineweight('0,35'), 35);
  assert.equal(parseLineweight(50), 50); // > 2,11 → yüzde-mm
  assert.deepEqual(parseColor('#FF0'), { hex: '#ffff00' });
  assert.equal(fontNorm('C:\\Fonts\\TXT'), 'txt.shx');
  assert.ok(sameColor('#ff7f00', ACI[30]), 'yuvarlama farkı (±2) aynı renk');
  assert.ok(sameColor('#000000', '#FFFFFF'), 'ACI 7 beyaz/siyah');
  assert.ok(!sameColor('#ff7f00', '#ff7b00'));
});

test('joker ve benzerlik: WCMATCH, Türkçe harf duyarsız', () => {
  assert.ok(wild('e-priz-eski', 'E-*'));
  assert.ok(wild('REVİZYON', 'REVIZ*'));
  assert.ok(wild('KAT1', 'KAT#'));
  assert.ok(!wild('KATA', 'KAT#'));
  assert.ok(wild('ABC', '~X*'));
  assert.equal(similarity('REVIZYON', 'REVİZYON'), 1);
  assert.ok(similarity('E-PRİZ', 'E-PRIZX') > 0.8);
});

test('CHECKSTANDARDS: ad ve özellik sorunları, öneriler, XREF atlanır', () => {
  const { doc } = drawing();
  const std = parseStandard(STD);
  const r = checkStandards(doc, std);
  const by = (kind, name) => r.problems.find((p) => p.kind === kind && p.name === name);
  assert.equal(by('layer', 'E-PRIZ'), undefined);
  assert.equal(by('layer', 'A-DUVAR'), undefined);
  assert.equal(by('layer', 'XREF|DUVAR'), undefined);
  assert.equal(r.stats.layer.skipped, 1);
  const ayd = by('layer', 'E-AYDINLATMA');
  assert.equal(ayd.code, 'props');
  assert.deepEqual(ayd.diffs.map((d) => d.prop), ['color']);
  const kapi = by('layer', 'A-KAPI');
  assert.equal(kapi.code, 'props'); assert.equal(kapi.wildcard, true); assert.equal(kapi.recommended, 'A-KAPI');
  const eski = by('layer', 'ESKI_PRIZ');
  assert.equal(eski.code, 'name'); assert.equal(eski.recommended, 'E-PRIZ'); assert.match(eski.reason, /çeviri kuralı/);
  assert.equal(eski.count, 5); // 2 çizgi + TEXT (model) + öznitelik + blok içi çizgi
  assert.equal(by('layer', 'REVIZYON').recommended, 'REVİZYON');
  assert.equal(by('layer', 'KARALAMA').recommended, null);
  assert.equal(by('linetype', 'HIDDEN').code, 'name');
  assert.equal(by('linetype', 'DASHED'), undefined); // desen aynı
  assert.equal(by('textstyle', 'ROMANS').code, 'name');
  const vc = by('textstyle', 'VC-YAZI');
  assert.equal(vc.code, 'props'); assert.deepEqual(vc.diffs.map((d) => d.prop), ['widthFactor']);
  assert.equal(by('textstyle', 'STANDARD'), undefined); // her zaman var olan ad
  assert.ok(r.problems.every((p) => p.text && p.key));
  // yok sayma
  const r2 = checkStandards(doc, std, { ignored: [eski.key] });
  assert.equal(r2.problems.find((p) => p.key === eski.key).ignored, true);
  assert.equal(newViolations(new Set(r.problems.map((p) => p.key)), r2).length, 0);
});

test('düzeltme: birleştirme, yeniden adlandırma, özellik — tek adımda geri al / yinele', () => {
  const { doc, ids } = drawing();
  const std = parseStandard(STD);
  const r = checkStandards(doc, std);
  const pick = (k, n) => r.problems.find((p) => p.kind === k && p.name === n);
  const snapLayers = () => JSON.stringify([...doc.layers.entries()]);
  const snapEnts = () => JSON.stringify([...doc.items.values()].map((it) => it.e));
  const snapBlock = () => JSON.stringify(doc.blocks.get('B1'));
  const L0 = snapLayers(), E0 = snapEnts(), B0 = snapBlock(), S0 = JSON.stringify([...doc.textStyles.entries()]);
  const undoLen = doc.undoStack.length;
  const plan = fixProblems(doc, std, [
    { problem: pick('layer', 'ESKI_PRIZ') }, { problem: pick('layer', 'REVIZYON') }, { problem: pick('layer', 'E-AYDINLATMA') },
    { problem: pick('layer', 'A-KAPI') }, { problem: pick('textstyle', 'ROMANS'), target: 'Standard' }, { problem: pick('textstyle', 'VC-YAZI') },
    { problem: pick('layer', 'KARALAMA') }, // hedef yok → atlanır
  ]);
  assert.equal(plan.fixed.length, 6);
  assert.equal(plan.skipped.length, 1);
  assert.equal(doc.layers.has('ESKI_PRIZ'), true, 'plan belgeyi değiştirmez');
  assert.ok(commitFix(doc, plan));
  assert.equal(doc.undoStack.length, undoLen + 1);
  assert.equal(doc.layers.has('ESKI_PRIZ'), false);
  assert.equal(doc.layers.has('REVIZYON'), false);
  assert.equal(doc.layers.get('REVİZYON').color, ACI[1].toLowerCase());
  assert.deepEqual([...doc.layers.keys()].indexOf('REVİZYON'), L0 && JSON.parse(L0).findIndex(([k]) => k === 'REVIZYON') - 1, 'yeniden adlandırılan katman sırasını korur');
  assert.equal(doc.layers.get('E-AYDINLATMA').color, '#ffff00');
  assert.equal(doc.layers.get('A-KAPI').color, ACI[8].toLowerCase());
  assert.equal(doc.items.get(ids[1]).e.layer, 'E-PRIZ');
  assert.equal(doc.items.get(ids[3]).e.layer, 'REVİZYON');
  assert.equal(doc.items.get(ids[5]).e.styleName, 'Standard');
  assert.equal(doc.items.get(ids[7]).e.attribs[0].layer, 'E-PRIZ');
  assert.equal(doc.items.get(ids[7]).e.attribs[0].styleName, 'Standard');
  assert.equal(doc.blocks.get('B1').entities[0].layer, 'E-PRIZ');
  assert.equal(doc.blocks.get('B1').entities[1].styleName, 'Standard');
  assert.equal(doc.textStyles.has('ROMANS'), false);
  assert.equal(doc.textStyles.get('VC-YAZI').widthFactor, 0.8);
  const after = checkStandards(doc, std);
  assert.deepEqual(after.problems.map((p) => `${p.kind}:${p.name}`).sort(), ['layer:KARALAMA', 'linetype:HIDDEN'].sort());
  const L1 = snapLayers(), E1 = snapEnts(), B1 = snapBlock();
  doc.undo();
  assert.equal(snapLayers(), L0); assert.equal(snapEnts(), E0); assert.equal(snapBlock(), B0);
  assert.equal(JSON.stringify([...doc.textStyles.entries()]), S0);
  doc.redo();
  assert.equal(snapLayers(), L1); assert.equal(snapEnts(), E1); assert.equal(snapBlock(), B1);
});

test('çizgi tipi ad düzeltmesi: katman ve nesne başvuruları, desen düzeltmesi', () => {
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', ACI[30], { lt: 'HIDDEN', lw: 25 });
  doc.ltypes.set('KESIK', { name: 'KESIK', pattern: [5, -5], total: 10 });
  doc.ltypes.set('DASHED', { name: 'DASHED', pattern: [10, -5], total: 15 });
  const [a, b] = doc.addEntities('x', [line('E-PRIZ', { lineType: 'KESIK' }), line('0', { lineType: 'DASHED' })]);
  const std = parseStandard(STD);
  const r = checkStandards(doc, std);
  const hid = r.problems.find((p) => p.kind === 'linetype' && p.name === 'HIDDEN');
  const kes = r.problems.find((p) => p.kind === 'linetype' && p.name === 'KESIK');
  const das = r.problems.find((p) => p.kind === 'linetype' && p.name === 'DASHED');
  assert.equal(das.code, 'props');
  assert.deepEqual(problemIds(doc, kes), [a]);
  commitFix(doc, fixProblems(doc, std, [{ problem: hid, target: 'CONTINUOUS' }, { problem: kes, target: 'DASHED' }, { problem: das }]));
  assert.equal(doc.layers.get('E-PRIZ').lt, '');
  assert.equal(doc.items.get(a).e.lineType, 'DASHED');
  assert.equal(doc.items.get(b).e.lineType, 'DASHED');
  assert.deepEqual(doc.ltypes.get('DASHED').pattern, [12.7, -6.35]);
  assert.equal(doc.ltypes.has('KESIK'), false);
  assert.equal(checkStandards(doc, std).problems.filter((p) => p.kind === 'linetype' || p.kind === 'layer').length, 0);
  doc.undo();
  assert.equal(doc.layers.get('E-PRIZ').lt, 'HIDDEN');
  assert.equal(doc.items.get(a).e.lineType, 'KESIK');
  assert.deepEqual(doc.ltypes.get('DASHED').pattern, [10, -5]);
});

test('ölçü stilleri: DIMSTYLE tablosu (ad + değişken) ve VoltCAD ölçüleri (DIMSCALE çarpanlı)', () => {
  const doc = new CadDocument();
  setDimStyleTable(doc, [{ name: 'ISO-25', DIMSCALE: 10, DIMTXT: 3, DIMASZ: 2.5, DIMDEC: 2 }, { name: 'ESKI', DIMTXT: 2 }, { name: 'X|Y', DIMTXT: 1 }]);
  const [d1, d2, d3] = doc.addEntities('ölçü', [
    { type: 'DIMENSION', layer: '0', styleName: 'ESKI', definitionPoint: { x: 0, y: 0 } },
    { type: 'DIMENSION', layer: '0', _native: true, _kind: 'linear', _dimTxt: 25, _dimAsz: 25, _prec: 2, styleName: 'VOLTCAD' },
    { type: 'DIMENSION', layer: '0', _native: true, _kind: 'linear', _dimTxt: 40, _prec: 0, styleName: 'VOLTCAD' },
  ]);
  const std = parseStandard(STD);
  const r = checkStandards(doc, std);
  const iso = r.problems.find((p) => p.kind === 'dimstyle' && p.name === 'ISO-25');
  assert.deepEqual(iso.diffs.map((d) => d.prop), ['DIMTXT']);
  const eski = r.problems.find((p) => p.kind === 'dimstyle' && p.name === 'ESKI');
  assert.equal(eski.count, 1);
  const nat = r.problems.filter((p) => p.kind === 'dimension');
  assert.equal(nat.length, 1, 'yalnız d3 uyumsuz (d2: 25 = 2,5 × 10)');
  assert.deepEqual(nat[0].ids, [d3]);
  assert.deepEqual(nat[0].diffs.map((d) => d.prop).sort(), ['DIMASZ', 'DIMDEC', 'DIMTXT'].sort());
  assert.equal(nativeDimDiffs(doc.items.get(d2).e, std.dimStyles[0]).length, 0);
  commitFix(doc, fixProblems(doc, std, [{ problem: iso }, { problem: eski, target: 'ISO-25' }, { problem: nat[0] }]));
  assert.equal(getDimStyleTable(doc).get('ISO-25').DIMTXT, 2.5);
  assert.equal(getDimStyleTable(doc).has('ESKI'), false);
  assert.equal(doc.items.get(d1).e.styleName, 'ISO-25');
  assert.equal(doc.items.get(d3).e._dimTxt, 25);
  assert.equal(doc.items.get(d3).e._prec, 2);
  assert.equal(doc.items.get(d3).e._dovr?.DIMDEC, 2, 'düzeltilen hane ölçüde kalıcıdır: stil yeniden uygulanınca dönmez');
  assert.equal(checkStandards(doc, std).problems.length, 0);
  doc.undo();
  assert.equal(getDimStyleTable(doc).get('ESKI').DIMTXT, 2);
  assert.equal(doc.items.get(d3).e._dimTxt, 40);
});

test('yerleşik VoltCAD elektrik standardı: E-… katmanları, çeviri kuralları, yazı stili denetlenmez', () => {
  const std = builtinStandard();
  const names = std.layers.map((l) => l.name);
  for (const n of ['E-PRIZ', 'E-AYDINLATMA', 'E-PANO', 'E-ZAYIF-AKIM', 'E-TEK-HAT', 'E-TOPRAKLAMA', 'E-LINYE', 'E-HESAP', 'PAFTA-CERCEVE', 'REVİZYON']) assert.ok(names.includes(n), n);
  assert.equal(std.layers.find((l) => l.name === 'E-PRIZ').color.hex, '#ff7f00');
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', '#ff7f00');
  doc.addLayer('Prizler', '#ffffff');
  doc.addLayer('E-PANO', '#ff00ff');
  doc.textStyles.set('HERHANGI', { name: 'HERHANGI', font: 'x.shx' });
  doc.addEntities('x', [line('Prizler', { lineType: 'DASHED' })]);
  const r = checkStandards(doc, std);
  assert.deepEqual(r.problems.map((p) => p.name), ['Prizler']);
  assert.equal(r.problems[0].recommended, 'E-PRIZ');
  assert.equal(candidatesFor(std, 'layer', 'Topraklama hattı').recommended, 'E-TOPRAKLAMA');
  assert.equal(r.stats.textstyle, undefined);
});

test('birden çok standart: ilk sıradaki öncelikli; çizimden standart', () => {
  const a = parseStandard({ name: 'A', layers: [{ name: 'X', color: 1 }] });
  const b = parseStandard({ name: 'B', layers: [{ name: 'x', color: 2 }, { name: 'Y' }], layerMap: [{ from: 'Q*', to: 'Y' }] });
  const m = mergeStandards([a, b]);
  assert.equal(m.layers.length, 2);
  assert.equal(m.layers[0].color.aci, 1);
  assert.equal(m.layerMap.length, 1);
  const { doc } = drawing();
  const s = standardFromDoc(doc, 'Kendi');
  assert.equal(checkStandards(doc, s).problems.filter((p) => p.kind !== 'linetype').length, 0, 'çizim kendi standardına uyar');
  assert.equal(s.layers.find((l) => l.name === 'E-PRIZ').color.aci, 30);
  assert.equal(s.layers.find((l) => l.name === 'E-PRIZ').lineweight, 25);
  assert.equal(parseStandard(serializeStandard(s)).layers.length, s.layers.length);
});

test('rapor: CSV (BOM, ";") ve HTML (kaçışlı)', () => {
  const { doc } = drawing();
  doc.addLayer('<script>', '#ffffff');
  const r = checkStandards(doc, parseStandard(STD));
  const csv = reportCsv(r, { drawing: 'ornek.dxf', date: new Date(2026, 10, 28) });
  assert.ok(csv.startsWith('\uFEFF'));
  assert.match(csv, /"Katman";"Standart dışı ad";"ESKI_PRIZ"/);
  assert.match(csv, /"Renk";"ACI 1";"ACI 2"/);
  const html = reportHtml(r, { drawing: 'ornek.dxf' });
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.match(html, /CHECKSTANDARDS/);
});

test('scanUsage: paftadaki nesneler sayılır, pafta nesnesi düzeltilir ve geri alınır', () => {
  const doc = new CadDocument();
  doc.addLayer('ESKI', '#ffffff');
  const pe = line('ESKI');
  doc.layouts = [{ name: 'Pafta1', entities: [pe], viewports: [] }];
  assert.equal(scanUsage(doc).layers.get('ESKI').count, 1);
  const std = parseStandard({ layers: [{ name: 'YENI' }] });
  const p = checkStandards(doc, std).problems.find((x) => x.name === 'ESKI');
  commitFix(doc, fixProblems(doc, std, [{ problem: p, target: 'YENI' }]));
  assert.equal(pe.layer, 'YENI');
  assert.ok(doc.layers.has('YENI'));
  doc.undo();
  assert.equal(pe.layer, 'ESKI');
  assert.ok(doc.layers.has('ESKI') && !doc.layers.has('YENI'));
});

// ---- inceleme düzeltmeleri (regresyon) ----
test('birleşim: yerleşik standart açıkken kullanıcı standardının yazı / ölçü stili denetimi susmaz', () => {
  const doc = new CadDocument();
  doc.textStyles.set('ROMANS', { name: 'ROMANS', font: 'romans.shx', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  doc.addEntities('x', [text('0', 'ROMANS')]);
  setDimStyleTable(doc, [{ name: 'ESKI', DIMTXT: 2 }]);
  const user = parseStandard({ name: 'Firma', textStyles: [{ name: 'Standard', font: 'txt' }], dimStyles: [{ name: 'ISO-25', DIMTXT: 2.5 }] });
  const kinds = (r) => r.problems.map((p) => `${p.kind}:${p.name}`).sort();
  assert.deepEqual(kinds(checkStandards(doc, user)), ['dimstyle:ESKI', 'textstyle:ROMANS']);
  // her iki sırada da (yerleşik sonda = varsayılan; yerleşik başta) yazı ve ölçü stilleri denetlenir
  for (const list of [[user, builtinStandard()], [builtinStandard(), user]]) {
    const m = mergeStandards(list);
    assert.equal(m.options.check.textStyles, true);
    assert.equal(m.options.check.dimStyles, true);
    const r = checkStandards(doc, m);
    assert.ok(r.stats.textstyle && r.stats.dimstyle);
    assert.deepEqual(kinds(r).filter((k) => !k.startsWith('layer')), ['dimstyle:ESKI', 'textstyle:ROMANS']);
  }
  // açıkça kapatan standart önce gelirse kapalı kalır; tanımsız standart kendi başına denetlemez
  const off = parseStandard({ name: 'Kapalı', options: { check: { textStyles: false } } });
  assert.equal(mergeStandards([off, user]).options.check.textStyles, false);
  assert.equal(checkStandards(doc, builtinStandard()).stats.textstyle, undefined);
});

test('yerleşik çeviri kuralları yalnız ayrı sözcükle eşleşir; "*" sistem katmanlarına öneri yapılmaz', () => {
  const std = builtinStandard();
  const rec = (n) => candidatesFor(std, 'layer', n).recommended;
  for (const n of ['BACKGROUND', 'EARTHWORK', 'SKYLIGHT', 'DAYLIGHT', 'HIGHLIGHT', 'METADATA', 'PANORAMA', 'PRIZMA', 'TEKNIK-HATCH', '*ADSK_SYSTEM_LIGHTS']) assert.equal(rec(n), null, n);
  assert.equal(rec('E-LIGHT'), 'E-AYDINLATMA');
  assert.equal(rec('LIGHTING_1'), 'E-AYDINLATMA');
  assert.equal(rec('Aydınlatma armatürleri'), 'E-AYDINLATMA');
  assert.equal(rec('Prizler'), 'E-PRIZ');
  assert.equal(rec('EL-GROUND'), 'E-TOPRAKLAMA');
  assert.equal(rec('DATA'), 'E-ZAYIF-AKIM');
  assert.equal(rec('Tek hat şeması'), 'E-TEK-HAT');
  assert.equal(rec('PANO-1'), 'E-PANO');
  // "Tümünü düzelt" BACKGROUND katmanını elektrik katmanına birleştirmez
  const doc = new CadDocument();
  doc.addLayer('BACKGROUND', '#808080');
  doc.addLayer('E-TOPRAKLAMA', '#00ff00');
  const r = checkStandards(doc, std);
  const p = r.problems.find((x) => x.name === 'BACKGROUND');
  assert.equal(p.recommended, null);
  assert.equal(fixProblems(doc, std, [{ problem: p }]).fixed.length, 0);
});

test('aday önerisi: büyük standartta hızlı, sonuç önbellekli, açılır liste sınırlı', () => {
  const doc = new CadDocument();
  for (let i = 0; i < 300; i++) doc.addLayer(`MIMARI-DUVAR-KAT-${i}`, '#ffffff');
  const std = parseStandard({ name: 'Büyük', layers: Array.from({ length: 300 }, (_, i) => ({ name: `A-WALL-FULL-${i}` })) });
  const t0 = performance.now();
  const r1 = checkStandards(doc, std);
  const t1 = performance.now();
  const r2 = checkStandards(doc, { ...std }); // yeni nesne, aynı içerik (activeStandard her çağrıda birleşim kurar)
  const t2 = performance.now();
  assert.equal(r1.problems.length, 300);
  assert.ok(r1.problems.every((p) => p.candidates.length <= 60));
  assert.deepEqual(r2.problems.map((p) => p.candidates), r1.problems.map((p) => p.candidates));
  assert.ok(t2 - t1 < Math.max(budget(50), (t1 - t0) / 2), `önbellekli ikinci denetim yavaş: ${t2 - t1} ms (ilk ${t1 - t0} ms)`);
  // erken çıkışlı benzerlik, tam hesapla aynı sonucu verir
  const s = parseStandard({ name: 'S', layers: [{ name: 'E-PRIZ' }, { name: 'E-PRİZLER' }, { name: 'X' }] });
  assert.deepEqual(candidatesFor(s, 'layer', 'E-PRIZ1').best, { name: 'E-PRIZ', score: similarity('E-PRIZ1', 'E-PRIZ') });
});

test('katman saydamlığı: DWG/DXF\'ten bilinmeyen değer denetlenmez, atanmış değer denetlenir', () => {
  const std = parseStandard({ name: 'S', layers: [{ name: 'E-PRIZ', color: 30, transparency: 50 }] });
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', ACI[30]); // DWG/DXF yüklemesi gibi: transparency alanı yok
  assert.deepEqual(checkStandards(doc, std).problems, []);
  doc.layers.get('E-PRIZ').transparency = 0; // Katman diyaloğunda açıkça %0
  const r = checkStandards(doc, std);
  assert.equal(r.problems.length, 1);
  assert.equal(r.problems[0].diffs[0].prop, 'transparency');
  commitFix(doc, fixProblems(doc, std, [{ problem: r.problems[0] }]));
  assert.equal(doc.layers.get('E-PRIZ').transparency, 50);
  assert.deepEqual(checkStandards(doc, std).problems, []);
});

// ---- .dws karşılığı: gerçek DXF/DWG şablonundan standart (libredwg) ----
// yol: fileURLToPath (klasör adında Türkçe karakter olunca URL.pathname yüzde kodlu kalır ve WASM bulunamaz)
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
function parseDb(file) {
  const buf = fs.readFileSync(file);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
  const ptr = lib.dwg_read_data(ab, /dxf$/i.test(file) ? Dwg_File_Type.DXF : Dwg_File_Type.DWG);
  const raw = lib.convert(ptr);
  try { enrichTables(lib, ptr, raw, Dwg_Object_Type); } catch { /* yok say */ }
  lib.dwg_free(ptr);
  const db = normalizeLibredwg(raw);
  return { header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, styles: db.tables.STYLE?.entries || [], dimstyles: db.tables.DIMSTYLE?.entries || [],
    blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities };
}

for (const f of ['samples/example_2000.dxf', 'samples/example_2018.dwg']) {
  test(`şablondan standart (.dws karşılığı): ${f}`, async () => {
    const db = parseDb(f);
    const std = standardFromDb(db, f);
    assert.ok(std.layers.length >= 1);
    assert.ok(std.layers.every((l) => l.color && l.linetype));
    if (db.dimstyles.length) assert.ok(std.dimStyles.length >= 1);
    // aynı dosya kendi şablonuna uyar (katman / çizgi tipi / yazı stili / ölçü stili tablosu)
    const doc = new CadDocument();
    doc.load(db, f);
    setDimStyleTable(doc, db.dimstyles);
    const r = checkStandards(doc, std);
    const bad = r.problems.filter((p) => p.kind !== 'dimension');
    assert.deepEqual(bad.map((p) => p.text), []);
    assert.equal(parseStandard(serializeStandard(std)).layers.length, std.layers.length);
  });
}
