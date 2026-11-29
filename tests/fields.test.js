// FIELD (canlı alanlar): ayrıştırma, biçimler, değerlendirme, taşıyıcı eşitleme, çizim geneli güncelleme,
// antet alanları, PDF çizdirme kancası ve DXF 2004 gidiş-dönüşü (VOLTCAD_FIELD XDATA → LibreDWG ile geri okuma)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { frameEntities, titleFieldCodes, TB_FIELD_CODES, TB_NAME, autoScaleAttrib } from '../src/titleblock.js';
import { plotPdf } from '../src/pdf.js';
import {
  splitFields, parseFieldCode, isFieldTemplate, formatDate, formatNumber, parseNumberFormat, formatFile, formatCase, formatScale, viewportScales,
  evaluateTemplate, evalArithmetic, syncHolder, applyTemplate, updateAllFields, objectProperty, fieldPayload, fieldXdataPairs, readFieldXdata,
  applyFieldPayload, buildFieldCode, numberFormatString, referencedIds, FIELD_CATALOG, BAD, fieldEnv, propsForEntity, spaceOfDoc, contextFor, fieldResolver, holderText,
  usesFileFields,
} from '../src/fields.js';
import { registry, setHost, savePathNeedsRewrite } from '../src/ext-api.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/fields.js'; // yazıcı / sonlandırıcı / yükleme ve çizdirme kancaları

const NOW = new Date(2026, 10, 28, 14, 5, 9); // 28 Kasım 2026 Cumartesi 14:05:09
const ctx0 = (extra = {}) => ({ now: NOW, event: 'regen', file: { name: 'Konut.dxf', path: 'C:\\Projeler\\Yılmaz\\Konut.dxf' }, sheet: { name: 'E-01 Aydınlatma', number: 3, count: 7 }, scales: [50],
  project: { project: 'Yılmaz Konutu', location: 'Ada 12 / Parsel 4', owner: 'Ali Yılmaz', author: 'Ayşe Demir, Elk. Müh.', date: '01.11.2026' }, custom: { Revizyon: 'B', 'İş No': '2026-117' }, units: 4, ...extra });

// ---------------------------------------------------------------- ayrıştırma

test('ayrıştırma: düz metin + alanlar, iç içe nesne alanı, VoltCAD ve AutoCAD sözdizimi', () => {
  const p = splitFields('Tarih: %<\\AcVar Date \\f "dd.MM.yyyy">% — %<PAFTANO|00>%/%<PAFTASAYISI>%');
  assert.deepEqual(p.map((x) => x.lit ?? x.node.key), ['Tarih: ', 'DATE', ' — ', 'SHEETNUM', '/', 'SHEETCOUNT']);
  assert.equal(p[1].node.fmt, 'dd.MM.yyyy');
  assert.equal(p[3].node.fmt, '00');
  const o = parseFieldCode('%<\\AcObjProp.16.2 Object(%<\\_ObjId F1AB>%).Area \\f "%lu2%pr2%ct8[1e-006]">%');
  assert.deepEqual([o.kind, o.arg, o.prop, o.fmt], ['object', 'F1AB', 'AREA', '%lu2%pr2%ct8[1e-006]']);
  const v = parseFieldCode('%<NESNE:F9.oznitelik.PANO>%');
  assert.deepEqual([v.kind, v.arg, v.prop, v.tag], ['object', 'F9', 'ATTRIBUTE', 'PANO']);
  assert.equal(parseFieldCode('%<tarih|d MMMM yyyy>%').key, 'DATE'); // küçük harf / Türkçe katlama
  assert.equal(parseFieldCode('%<Ölçek|1:N>%').key, 'SCALE');
  assert.deepEqual([parseFieldCode('%<\\AcVar CustomDP.İş No>%').key, parseFieldCode('%<\\AcVar CustomDP.İş No>%').arg], ['CUSTOM', 'İş No']);
  assert.equal(parseFieldCode('%<\\AcVar Subject>%').arg, 'Subject');
  assert.equal(parseFieldCode('%<\\AcVar CTab>%').key, 'SHEETNAME');
  assert.equal(parseFieldCode('%<\\AcSm Sheet.Number>%').key, 'SHEETNUM');
  assert.equal(parseFieldCode('%<BILINMEYEN>%').kind, 'unknown');
  assert.equal(parseFieldCode('%<TARIH:fazla>%').kind, 'unknown');
  const ex = parseFieldCode('%<HESAP:%<NESNE:F1.ALAN|m2>%/2|1>%');
  assert.deepEqual([ex.kind, ex.fmt, ex.parts.length], ['expr', '1', 2]);
  assert.deepEqual([...referencedIds('a %<HESAP:%<NESNE:F1.ALAN>%+%<NESNE:F2.UZUNLUK>%>% %<\\AcObjProp Object(%<\\_ObjId F3>%).Length>%')], ['F1', 'F2', 'F3']);
  // alana dönüştürme koşulu: en az bir alan, hepsi tanınmış
  assert.equal(isFieldTemplate('Tarih: %<TARIH>%'), true);
  assert.equal(isFieldTemplate('%<TARIH>% %<YOKBOYLE>%'), false);
  assert.equal(isFieldTemplate('%%c50 boru'), false);
  assert.equal(isFieldTemplate('%<TARIH'), false);
  assert.equal(isFieldTemplate('%<HESAP:%<YOK>%*2>%'), false);
});

// ---------------------------------------------------------------- biçimler

test('biçimler: tarih (Türkçe adlar, standart harfler), sayı (AutoCAD kodları, birim dönüşümü), dosya, harf, ölçek', () => {
  assert.equal(formatDate(NOW), '28.11.2026');
  assert.equal(formatDate(NOW, 'd MMMM yyyy dddd'), '28 Kasım 2026 Cumartesi');
  assert.equal(formatDate(NOW, 'dd MMM yy HH:mm:ss tt'), '28 Kas 26 14:05:09 ÖS');
  assert.equal(formatDate(NOW, 'D'), '28 Kasım 2026 Cumartesi');
  assert.equal(formatDate(NOW, '"Tarih": yyyy-MM-dd \\d'), 'Tarih: 2026-11-28 d');
  assert.equal(formatDate(new Date(2026, 0, 5, 9, 3), 'd.M.yyyy h:m'), '5.1.2026 9:3');
  assert.equal(formatDate('geçersiz'), BAD);
  // AutoCAD sayı kodları: varsayılan ayırıcı nokta
  assert.equal(formatNumber(12500000, parseNumberFormat('%lu2%pr2%ct8[0.000001]', {}, { syntax: 'acad' })), '12.50');
  assert.equal(formatNumber(1234567.891, parseNumberFormat('%lu2%pr1%ds44%th46%ps[A=, m²]', {}, { syntax: 'acad' })), 'A=1.234.567,9 m²');
  assert.equal(formatNumber(2.5, parseNumberFormat('%lu2%pr4%zs8', {}, { syntax: 'acad' })), '2.5');
  assert.equal(formatNumber(1500, parseNumberFormat('%lu1%pr2', {}, { syntax: 'acad' })), '1.50e+3');
  // VoltCAD: çizim birimi mm → m², m; birim adı; dolgu; binlik
  assert.equal(formatNumber(12500000, parseNumberFormat('m2;2;+', { units: 4 })), '12,50 m²');
  assert.equal(formatNumber(12500000, parseNumberFormat('m²', { units: 4 })), '12,50');
  assert.equal(formatNumber(4250, parseNumberFormat('m;3;+', { units: 4 })), '4,250 m');
  assert.equal(formatNumber(3, parseNumberFormat('00', {}, { prec: 0 })), '03');
  assert.equal(formatNumber(1234567.5, parseNumberFormat('1;binlik')), '1.234.567,5');
  assert.equal(formatNumber(-0.001, parseNumberFormat('2')), '0,00');
  assert.equal(formatNumber(12.5, parseNumberFormat('cm;1;+', { units: 6 })), '1250,0 cm'); // çizim birimi m
  assert.equal(formatNumber(NaN, parseNumberFormat('2')), BAD);
  // dosya (%fn bitleri)
  const f = { name: 'Konut.dxf', path: 'C:\\Projeler\\Konut.dxf' };
  assert.equal(formatFile(f, ''), 'Konut.dxf');
  assert.equal(formatFile(f, '%fn6'), 'Konut');
  assert.equal(formatFile(f, '%fn3'), 'C:\\Projeler\\Konut.dxf');
  assert.equal(formatFile(f, '%fn7'), 'C:\\Projeler\\Konut');
  assert.equal(formatFile(f, '%fn1'), 'C:\\Projeler\\');
  assert.equal(formatFile({ name: 'a.dwg', path: null }, '%fn3%tc1'), 'A.DWG'); // tarayıcı: yol yok
  // harf (Türkçe yerel)
  assert.equal(formatCase('istanbul ışık', '%tc1'), 'İSTANBUL IŞIK');
  assert.equal(formatCase('İZMİR', 'KUCUK'), 'izmir');
  assert.equal(formatCase('yılmaz konutu', 'BASLIK'), 'Yılmaz Konutu');
  assert.equal(formatCase('yILMAZ', '%tc3'), 'Yılmaz');
  // ölçek: titleblock.js scaleText ile aynı yuvarlama
  assert.deepEqual(viewportScales([{ viewHeight: 10, height: 200 }, { viewHeight: 20, height: 200 }, { viewHeight: 10, height: 200 }], 1000), [50, 100]);
  assert.equal(formatScale([50, 100]), '1/50, 1/100');
  assert.equal(formatScale([50], '1:N'), '1:50');
  assert.equal(formatScale([]), '');
  assert.equal(evalArithmetic('2*(3+4)^2/7-sqrt(16)'), 10);
  assert.equal(evalArithmetic('-2^2'), -4);
  assert.equal(evalArithmetic('round(2.6)+max(1,5)'), 8);
  assert.equal(evalArithmetic('1/0'), null);
  assert.equal(evalArithmetic('alert(1)'), null);
  assert.equal(evalArithmetic('2+'), null);
});

// ---------------------------------------------------------------- değerlendirme

test('değerlendirme: tarih, dosya, pafta, ölçek, proje, özel özellik, nesne, formül; değerlendirilemeyen → ####', () => {
  const pl = { type: 'LWPOLYLINE', layer: 'ODA', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 2500 }, { x: 0, y: 2500 }] };
  const ln = { type: 'LINE', layer: 'L', startPoint: { x: 0, y: 0 }, endPoint: { x: 3000, y: 4000 } };
  const ins = { type: 'INSERT', layer: 'E', name: 'PRIZ', insertionPoint: { x: 10, y: 20 }, rotation: Math.PI / 2, attribs: [{ type: 'ATTRIB', tag: 'GUC', text: '300' }] };
  const objs = { F1: pl, F2: ln, F3: ins };
  const ctx = ctx0({ resolve: (id) => (objs[id] ? { e: objs[id], blocks: new Map() } : null) });
  const ev = (s, o) => evaluateTemplate(s, ctx, o).text;
  assert.equal(ev('Tarih: %<TARIH>% / %<\\AcVar Date \\f "d MMMM yyyy">%'), 'Tarih: 28.11.2026 / 28 Kasım 2026');
  assert.equal(ev('%<DOSYA>% %<DOSYAADI>% %<DOSYAADI|BUYUK>% %<\\AcVar Filename \\f "%fn7">%'), 'Konut.dxf Konut KONUT C:\\Projeler\\Yılmaz\\Konut');
  assert.equal(ev('%<PAFTA>% — %<PAFTANO|00>%/%<PAFTASAYISI|00>% (%<\\AcSm Sheet.Number>%)'), 'E-01 Aydınlatma — 03/07 (3)');
  assert.equal(ev('Ölçek %<OLCEK>% · %<OLCEK|1:N>%'), 'Ölçek 1/50 · 1:50');
  assert.equal(ev('%<PROJE>% | %<YER>% | %<YAPISAHIBI>% | %<MUELLIF>% | %<\\AcVar Title \\f "%tc1">%'), 'Yılmaz Konutu | Ada 12 / Parsel 4 | Ali Yılmaz | Ayşe Demir, Elk. Müh. | YILMAZ KONUTU');
  assert.equal(ev('Rev. %<OZEL:revizyon>% — %<\\AcVar CustomDP.İş No>% — %<OZEL:Yok>%'), `Rev. B — 2026-117 — ${BAD}`);
  // nesne özellikleri: 5 m × 2,5 m oda (mm çizim) = 12,5 m², çevre 15 m; çizgi 5 m, 53,13°
  assert.equal(ev('%<NESNE:F1.ALAN|m2;2;+>%'), '12,50 m²');
  assert.equal(ev('%<\\AcObjProp Object(%<\\_ObjId F1>%).Area \\f "%lu2%pr2%ct8[1e-006]%ds44">%'), '12,50');
  assert.equal(ev('%<NESNE:F1.CEVRE|m;1>% · %<NESNE:F2.UZUNLUK|m;2;+>% · %<NESNE:F2.ACI|1>%'), '15,0 · 5,00 m · 53,1');
  assert.equal(ev('%<NESNE:F3.AD>% %<NESNE:F3.OZNITELIK.GUC>% W, %<NESNE:F3.ACI>%°, %<NESNE:F1.KATMAN>%'), 'PRIZ 300 W, 90°, ODA');
  assert.equal(ev('%<NESNE:F2.ALAN>% %<NESNE:F99.ALAN>% %<NESNE:F2.YARICAP>%'), `${BAD} ${BAD} ${BAD}`); // çizginin alanı yok, nesne yok
  // formül: iç içe alanlar ham (biçimsiz) sayılarıyla
  assert.equal(ev('%<HESAP:%<NESNE:F1.ALAN>%/1000000*2|1>%'), '25,0');
  assert.equal(ev('%<\\AcExpr (%<\\AcObjProp Object(%<\\_ObjId F1>%).Area>% / 1000000) \\f "%lu2%pr3">%'), '12.500');
  assert.equal(ev('%<HESAP:%<PAFTANO>%+1|0>%'), '4');
  assert.equal(ev('%<HESAP:%<NESNE:F99.ALAN>%+1>%'), BAD);
  // model alanı: pafta adı Model, numara boş, ölçek boş; proje adı yoksa dosya adı
  const m = contextFor({ layouts: [{}, {}], units: 4, name: 'Plan.dxf' }, { layout: null, index: -1 }, { project: {} });
  assert.equal(evaluateTemplate('[%<PAFTA>%][%<PAFTANO>%][%<PAFTASAYISI>%][%<OLCEK>%][%<PROJE>%]', m).text, '[Model][][2][][Plan]');
  // MTEXT: değerdeki ters bölü / süslü parantez / satır sonu kaçışlanır
  assert.equal(evaluateTemplate('{\\fArial;%<DOSYA|%fn1>%}', ctx, { mtext: true }).text, '{\\fArial;C:\\\\Projeler\\\\Yılmaz\\\\}');
  const r = evaluateTemplate('a %<TARIH>% %<YOK>%', ctx);
  assert.deepEqual([r.text, r.bad, r.count], [`a 28.11.2026 ${BAD}`, 1, 2]);
});

test('kayıt ve çizdirme tarihi: kendi olaylarında yenilenir, önbellek korunur', () => {
  const h = { type: 'TEXT', text: 'K: %<KAYITTARIHI>% Ç: %<CIZIMTARIHI>%' };
  const d1 = new Date(2026, 0, 2), d2 = new Date(2026, 5, 3), d3 = new Date(2026, 8, 4);
  assert.equal(syncHolder(h, ctx0({ now: d1, event: 'regen' })), 'converted');
  assert.equal(h.text, 'K: 02.01.2026 Ç: ----'); // ilk değer: oluşturma anı; henüz çizdirilmedi
  syncHolder(h, ctx0({ now: d2, event: 'open' }));
  assert.equal(h.text, 'K: 02.01.2026 Ç: ----');
  syncHolder(h, ctx0({ now: d2, event: 'plot' }));
  assert.equal(h.text, 'K: 02.01.2026 Ç: 03.06.2026');
  syncHolder(h, ctx0({ now: d3, event: 'save' }));
  assert.equal(h.text, 'K: 04.09.2026 Ç: 03.06.2026');
  assert.deepEqual(h._fldc, [d3.getTime(), d2.getTime()]);
});

// ---------------------------------------------------------------- taşıyıcı eşitleme

test('taşıyıcı: yazılan kod alana döner; elle değiştirme alanı düz metne çevirir; kodlu yeni metin yeni şablon olur', () => {
  const e = { type: 'TEXT', text: 'Pafta %<PAFTANO|00>%' };
  assert.equal(syncHolder(e, ctx0()), 'converted');
  assert.deepEqual([e.text, e._fld, e._fldv], ['Pafta 03', 'Pafta %<PAFTANO|00>%', 'Pafta 03']);
  assert.equal(syncHolder(e, ctx0()), 'same');
  assert.equal(syncHolder(e, ctx0({ sheet: { name: 'X', number: 4, count: 7 } })), 'updated');
  assert.equal(e.text, 'Pafta 04');
  // FIELDEVAL olayı kapalı: değerlendirme yok, değer korunur
  assert.equal(syncHolder(e, ctx0({ sheet: { name: 'X', number: 9, count: 9 } }), { evaluate: false }), 'same');
  assert.equal(e.text, 'Pafta 04');
  // elle yazılan değer şablonun şimdiki değerine eşit: alan korunur
  e.text = 'Pafta  03';
  assert.equal(syncHolder(e, ctx0(), { evaluate: false }), 'same');
  assert.equal(e._fld, 'Pafta %<PAFTANO|00>%');
  // farklı değer: alan düşer
  e.text = 'Pafta 99';
  assert.equal(syncHolder(e, ctx0()), 'dropped');
  assert.deepEqual([e.text, e._fld, e._fldv], ['Pafta 99', undefined, undefined]);
  // alan kodlu yeni metin: yeni şablon
  applyTemplate(e, '%<TARIH>%', ctx0());
  e.text = '%<PAFTA>% / %<TARIH|yyyy>%';
  assert.equal(syncHolder(e, ctx0()), 'converted');
  assert.equal(e.text, 'E-01 Aydınlatma / 2026');
  // öznitelik (metni nesne olarak tutan biçim dahil)
  const a = { type: 'ATTRIB', tag: 'T', text: { text: '%<OLCEK>%' } };
  syncHolder(a, ctx0());
  assert.equal(a.text.text, '1/50');
  assert.equal(applyTemplate(a, 'düz metin', ctx0()), false);
  assert.deepEqual([a.text.text, a._fld], ['düz metin', undefined]);
});

// ---------------------------------------------------------------- çizim geneli

function sampleDoc() {
  const doc = new CadDocument();
  doc.name = 'Konut.dxf';
  const [roomId] = doc.addEntities('örnek', [
    { type: 'LWPOLYLINE', layer: 'ODA', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 3000 }, { x: 0, y: 3000 }] },
  ]);
  doc.items.get(roomId).e._fid = 'FODA1';
  doc.addEntities('örnek', [
    { type: 'TEXT', layer: '0', text: 'Oda: %<NESNE:FODA1.ALAN|m2;2;+>%', startPoint: { x: 100, y: 100 }, endPoint: { x: 0, y: 0 }, textHeight: 200, rotation: 0 },
    { type: 'MTEXT', layer: '0', text: '{\\fArial|b1;Proje:} %<PROJE>%\\PDosya: %<DOSYA>%', insertionPoint: { x: 0, y: -500 }, textHeight: 150, rectWidth: 0, attachmentPoint: 1 },
  ]);
  const [frame, ins] = frameEntities(doc, 420, 297, { PROJE: 'Konut', PAFTA_ADI: 'E-01', PAFTA_NO: '01', TARIH: '28.11.2026', OLCEK: '', REV: '0' }, { meta: {}, fileBase: 'Konut' });
  doc.layouts.push({ name: 'E-01', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [frame, ins], viewports: [{ viewportCenter: { x: 200, y: 150 }, width: 300, height: 200, displayCenter: { x: 2000, y: 1500 }, viewHeight: 10000, layer: '0' }] });
  doc.layouts.push({ name: 'E-02', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [{ type: 'TEXT', layer: '0', text: 'Pafta %<PAFTANO|00>% / %<PAFTASAYISI|00>% — %<PAFTA>%', startPoint: { x: 10, y: 10 }, endPoint: { x: 0, y: 0 }, textHeight: 3, rotation: 0 }], viewports: [] });
  return { doc, roomId };
}
const attr = (ins, tag) => ins.attribs.find((a) => a.tag === tag);

test('çizim geneli: model + paftalar (ham ve kurulmuş), canlı nesne alanı, antet alanları, kopyada kimlik tekilliği', () => {
  const { doc, roomId } = sampleDoc();
  const rep = updateAllFields(doc, { event: 'open', base: { file: { name: 'Konut.dxf', path: null }, project: { author: 'A. Demir' } }, now: NOW });
  assert.equal(rep.bad, 0);
  const ents = [...doc.items.values()].map((it) => it.e);
  assert.equal(ents[1].text, 'Oda: 12,00 m²');
  assert.equal(ents[2].text, '{\\fArial|b1;Proje:} Konut\\PDosya: Konut.dxf');
  const ins = doc.layouts[0].entities[1];
  assert.deepEqual(['PROJE', 'PAFTA_ADI', 'PAFTA_NO', 'OLCEK', 'MUELLIF', 'REV'].map((t) => attr(ins, t).text), ['Konut', 'E-01', '01', '1/50', 'A. Demir', '0']);
  assert.equal(attr(ins, 'REV')._fld, undefined); // REV sabit
  assert.equal(doc.layouts[1].entities[0].text, 'Pafta 02 / 02 — E-02');
  // kurulmuş kâğıt dokümanı: yazı ve çizim ilkelleri güncellenir
  const pd = doc.paperDoc(doc.layouts[1]);
  assert.deepEqual(spaceOfDoc(doc, pd).index, 1);
  doc.layouts.push({ name: 'E-03', tab: 3, entities: [], viewports: [] });
  updateAllFields(doc, { event: 'regen', now: NOW });
  const t = [...pd.items.values()][0];
  assert.equal(t.e.text, 'Pafta 02 / 03 — E-02');
  assert.ok(t.prims.some((p) => p.t === 'text' && p.str === 'Pafta 02 / 03 — E-02'));
  // nesne değişti → alan değeri (FIELDEVAL regen)
  doc.modifyIds('büyüt', [roomId], (e) => { e.vertices[1].x = 6000; e.vertices[2].x = 6000; });
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get([...doc.items.keys()][1]).e.text, 'Oda: 18,00 m²');
  // FIELDEVAL'de yeniden oluşturma kapalıysa değer korunur, UPDATEFIELD (manual) günceller
  doc.modifyIds('küçült', [roomId], (e) => { e.vertices[1].x = 2000; e.vertices[2].x = 2000; });
  updateAllFields(doc, { event: 'regen', mask: 1 | 2 | 4, now: NOW });
  assert.equal(doc.items.get([...doc.items.keys()][1]).e.text, 'Oda: 18,00 m²');
  updateAllFields(doc, { event: 'manual', mask: 0, now: NOW });
  assert.equal(doc.items.get([...doc.items.keys()][1]).e.text, 'Oda: 6,00 m²');
  // kopya: aynı kimlik ikinci nesneden silinir, alan ilk nesneye bağlı kalır
  const [copyId] = doc.transformIds('kopya', [roomId], [1, 0, 0, 1, 10000, 0], true);
  assert.equal(doc.items.get(copyId).e._fid, 'FODA1');
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get(copyId).e._fid, undefined);
  assert.equal(doc.items.get(roomId).e._fid, 'FODA1');
  // hedef silinirse ####, geri alınca değer döner
  doc.deleteIds('sil', [roomId]);
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get([...doc.items.keys()][0]).e.text, `Oda: ${BAD}`);
  doc.undo();
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get([...doc.items.keys()].find((id) => doc.items.get(id).e.type === 'TEXT')).e.text, 'Oda: 6,00 m²');
});

test('geri al / yinele: TEXT komutuyla yazılan kod her seferinde alana döner', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('yazı', [{ type: 'TEXT', layer: '0', text: '%<TARIH|yyyy>%', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get(id).e.text, '2026');
  doc.modifyIds('taşı', [id], (e) => { e.startPoint.x = 5; });
  doc.undo(); doc.undo();
  assert.equal(doc.items.has(id), false);
  doc.redo();
  assert.equal(doc.items.get(id).e.text, '%<TARIH|yyyy>%'); // işlem kaydındaki ham metin
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get(id).e.text, '2026');
  doc.redo();
  assert.deepEqual([doc.items.get(id).e.text, doc.items.get(id).e.startPoint.x], ['2026', 5]);
  // elle düzenleme (özellik paneli): alan düşer, geri alınca alan döner
  doc.modifyIds('düzenle', [id], (e) => { e.text = 'sabit'; });
  updateAllFields(doc, { event: 'regen', now: NOW });
  assert.equal(doc.items.get(id).e._fld, undefined);
  doc.undo();
  assert.equal(doc.items.get(id).e._fld, '%<TARIH|yyyy>%');
});

test('antet: canlı alan kodları yalnız proje verisinden gelen değerler için', () => {
  const c = titleFieldCodes({ PROJE: 'Özel başlık', YER: 'Ada 1', MUELLIF: '' }, { project: 'Konut', location: 'Ada 1' }, 'dosya');
  assert.deepEqual(Object.keys(c).sort(), ['MUELLIF', 'OLCEK', 'PAFTA_ADI', 'PAFTA_NO', 'TARIH', 'YAPI_SAHIBI', 'YER'].sort());
  assert.equal(titleFieldCodes({ PROJE: 'dosya' }, {}, 'dosya').PROJE, TB_FIELD_CODES.PROJE);
  const doc = new CadDocument();
  const [, ins] = frameEntities(doc, 420, 297, { PAFTA_NO: '02', OLCEK: '' }, { PAFTA_NO: TB_FIELD_CODES.PAFTA_NO });
  assert.deepEqual([attr(ins, 'PAFTA_NO').text, attr(ins, 'PAFTA_NO')._fld, attr(ins, 'PAFTA_NO')._fldv], ['02', '%<PAFTANO|00>%', '02']);
  assert.equal(attr(ins, 'OLCEK')._fld, undefined);
  const [, plain] = frameEntities(doc, 420, 297, { PROJE: 'X' });
  assert.ok(plain.attribs.every((a) => a._fld === undefined));
});

test('kod üretimi ve nesne özellik listesi', () => {
  const e = (k) => FIELD_CATALOG.find((c) => c.key === k);
  assert.equal(buildFieldCode(e('TARIH'), { fmt: 'd MMMM yyyy' }), '%<TARIH|d MMMM yyyy>%');
  assert.equal(buildFieldCode(e('TARIH'), { fmt: 'd MMMM yyyy', syntax: 'acad' }), '%<\\AcVar Date \\f "d MMMM yyyy">%');
  assert.equal(buildFieldCode(e('PAFTANO'), { fmt: '00', syntax: 'acad' }), '%<\\AcSm Sheet.Number \\f "00">%');
  assert.equal(buildFieldCode(e('OZEL'), { arg: 'Revizyon', syntax: 'acad' }), '%<\\AcVar CustomDP.Revizyon>%');
  assert.equal(buildFieldCode(e('NESNE'), { arg: 'F1', prop: 'AREA', fmt: numberFormatString({ prec: 2, unit: 'm2', label: true }) }), '%<NESNE:F1.ALAN|m2;2;+>%');
  const ac = buildFieldCode(e('NESNE'), { arg: 'F1', prop: 'AREA', fmt: numberFormatString({ prec: 2, unit: 'm2', label: true, dsep: ',' }, 'acad', 4), syntax: 'acad' });
  assert.equal(ac, '%<\\AcObjProp Object(%<\\_ObjId F1>%).Area \\f "%lu2%pr2%ct8[0.000001]%ps[, m²]%ds44">%');
  const pl = { type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }] };
  // üretilen her iki kod da aynı değeri verir
  const ctx = ctx0({ resolve: () => ({ e: pl, blocks: new Map() }) });
  assert.equal(evaluateTemplate(ac, ctx).text, '0,50 m²');
  assert.equal(evaluateTemplate('%<NESNE:F1.ALAN|m2;2;+>%', ctx).text, '0,50 m²');
  for (const c of FIELD_CATALOG) for (const syntax of ['vc', 'acad']) {
    const code = buildFieldCode(c, { arg: c.key === 'HESAP' ? '1+1' : 'F1', syntax });
    assert.ok(isFieldTemplate(code), `${c.key} ${syntax}: ${code}`);
  }
  assert.deepEqual(propsForEntity(pl), ['AREA', 'LENGTH', 'PERIMETER', 'X', 'Y', 'LAYER']);
  assert.ok(propsForEntity({ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 1 }).includes('DIAMETER'));
  assert.ok(propsForEntity({ type: 'INSERT', name: 'B', attribs: [{ tag: 'A' }] }).includes('ATTRIBUTE'));
  assert.equal(objectProperty({ type: 'ARC', center: { x: 0, y: 0 }, radius: 2, startAngle: 0, endAngle: Math.PI }, 'LENGTH'), 2 * Math.PI);
  assert.equal(objectProperty({ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 2 }, 'PERIMETER'), 4 * Math.PI);
  assert.equal(objectProperty({ type: 'MTEXT', text: '{\\fArial;A}\\PB' }, 'TEXT'), 'A B');
});

// ---------------------------------------------------------------- PDF çizdirme kancası

test('PDF: çizdirme kancası alanları günceller (çizdirme tarihi, pafta yazısı)', async () => {
  assert.ok(registry.plotHooks.length >= 1);
  const { doc } = sampleDoc();
  const L = doc.layouts[1];
  const pd = doc.paperDoc(L);
  const t = [...pd.items.values()][0];
  pd.modifyIds('yazı', [t.id], (e) => { e.text = 'Çizim: %<CIZIMTARIHI|yyyy>% %<PAFTA>%'; });
  const { bytes } = await plotPdf(pd, { layout: { viewports: L.viewports, modelDoc: doc }, window: [0, 0, 420, 297], paper: 'A3', landscape: true, scaleN: 1, margin: 0, noFrame: true, mono: true, lineMm: 0.2, useLw: false, title: null });
  assert.ok(bytes.length > 100);
  const e = pd.items.get(t.id).e;
  assert.equal(e.text, `Çizim: ${new Date().getFullYear()} E-02`);
  assert.ok(pd.items.get(t.id).prims.some((p) => p.str === e.text));
});

// ---------------------------------------------------------------- DXF gidiş-dönüş

let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vc-fields-'));
const wasmDir = fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url));
const lib = await LibreDwg.create(wasmDir.endsWith(path.sep) ? wasmDir : wasmDir + path.sep);
function reload(txt) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d = new CadDocument();
  d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'geri.dxf');
  return d;
}

test('XDATA kodlama: ASCII JSON parçaları (≤ 240), Türkçe ve uzun şablon, \\U+ çakışmasız', () => {
  const tpl = 'Müellif: %<MUELLIF>% — ' + 'ç'.repeat(400) + ' \\U+0041 %<TARIH>%';
  const pairs = fieldXdataPairs({ f: tpl, v: 'x', c: [null, 5] });
  assert.deepEqual(pairs[0], [1001, 'VOLTCAD_FIELD']);
  assert.ok(pairs.slice(1).every(([c, v]) => c === 1000 && /^[\x21-\x7e]*$/.test(v) && v.length <= 240 && !v.includes('\\U+')));
  const back = readFieldXdata({ xdata: [{ appName: 'ACAD', value: [] }, { appName: 'VOLTCAD_FIELD', value: pairs.slice(1).map(([code, value]) => ({ code, value })) }] }, true);
  assert.deepEqual(back, { f: tpl, v: 'x', c: [null, 5] });
  const e = { type: 'INSERT', attribs: [{ type: 'ATTRIB', tag: 'A', text: 'v', _fld: '%<TARIH>%', _fldv: 'v' }], _fid: 'F1' };
  assert.deepEqual(fieldPayload(e), { a: { A: { f: '%<TARIH>%', v: 'v' } }, id: 'F1' });
  const e2 = { type: 'INSERT', attribs: [{ type: 'ATTRIB', tag: 'A', text: 'v' }] };
  assert.equal(applyFieldPayload(e2, { a: { A: { f: '%<TARIH>%', v: 'v' } }, id: 'F1' }), 2);
  assert.deepEqual([e2.attribs[0]._fld, e2._fid], ['%<TARIH>%', 'F1']);
  assert.equal(applyFieldPayload({ type: 'TEXT', text: 'a' }, { f: 'alan yok' }), 0); // geçersiz şablon uygulanmaz
});

test('DXF 2004 gidiş-dönüş: değer yazılır, şablon VOLTCAD_FIELD XDATA ile geri gelir; kayıt tarihi kayıtta güncellenir', () => {
  const { doc, roomId } = sampleDoc();
  const saveBase = fieldEnv.base;
  fieldEnv.base = () => ({ file: { name: 'Konut.dxf', path: null }, project: { project: 'Yılmaz Konutu', author: 'Ayşe Demir' }, custom: {} });
  try {
    const ins = doc.layouts[0].entities[1];
    attr(ins, 'TARIH')._fldc = [new Date(2020, 0, 1).getTime()];
    attr(ins, 'TARIH').text = attr(ins, 'TARIH')._fldv = '01.01.2020';
    const txt = writeDxf2004(doc); // ilk yazıcı çağrısında 'save' olayı: alanlar güncellenir
    assert.equal(attr(ins, 'TARIH').text, formatDate(new Date()));
    assert.ok(txt.includes('VOLTCAD_FIELD'));
    assert.ok(/\r\n\s*1001\r\nVOLTCAD_FIELD\r\n/.test(txt));
    const file = path.join(tmp, 'fields.dxf');
    fs.writeFileSync(file, txt, 'latin1');
    const d = reload(txt);
    const items = [...d.items.values()].map((it) => it.e);
    const room = items.find((e) => e.type === 'LWPOLYLINE');
    const t = items.find((e) => e.type === 'TEXT');
    const mt = items.find((e) => e.type === 'MTEXT');
    assert.equal(room._fid, 'FODA1');
    assert.deepEqual([t.text, t._fld], ['Oda: 12,00 m²', 'Oda: %<NESNE:FODA1.ALAN|m2;2;+>%']);
    assert.equal(mt._fld, '{\\fArial|b1;Proje:} %<PROJE>%\\PDosya: %<DOSYA>%');
    assert.ok(mt.text.includes('Yılmaz Konutu'));
    assert.ok(!(room.xdata || []).length && !(t.xdata || []).some((x) => /FIELD/.test(String(x.appName))));
    const L1 = d.layouts.find((l) => l.name === 'E-01');
    const tb = L1.entities.find((e) => e.type === 'INSERT');
    assert.equal(attr(tb, 'PAFTA_NO')._fld, '%<PAFTANO|00>%');
    assert.equal(attr(tb, 'TARIH')._fld, '%<KAYITTARIHI>%');
    assert.equal(holderText(attr(tb, 'TARIH')), formatDate(new Date())); // LibreDWG: öznitelik metni nesne içinde
    assert.ok(Array.isArray(attr(tb, 'TARIH')._fldc));
    assert.equal(holderText(attr(tb, 'PAFTA_NO')), '01');
    assert.equal(attr(tb, 'REV')._fld, undefined);
    // geri yüklenen alanlar çalışır: nesne değişince değer güncellenir
    const rid = [...d.items.values()].find((it) => it.e.type === 'LWPOLYLINE').id;
    d.modifyIds('büyüt', [rid], (e) => { for (const v of e.vertices) if (v.x > 0) v.x = 8000; });
    updateAllFields(d, { event: 'regen', now: NOW });
    assert.equal([...d.items.values()].find((it) => it.e.type === 'TEXT').e.text, 'Oda: 24,00 m²');
    // başka CAD'de değiştirilmiş yazı (değer ≠ son değer): alan düz metne çevrilir
    const t2 = { ...t, text: 'elle', xdata: [{ appName: 'VOLTCAD_FIELD', value: fieldXdataPairs(fieldPayload(t)).slice(1).map(([code, value]) => ({ code, value })) }] };
    delete t2._fld; delete t2._fldv;
    applyFieldPayload(t2, readFieldXdata(t2, true));
    assert.equal(syncHolder(t2, ctx0({ resolve: fieldResolver(d) })), 'dropped');
    // ikinci gidiş-dönüş: şablonlar korunur, APPID bir kez
    const txt2 = writeDxf2004(d);
    assert.equal(txt2.match(/\r\n\s*2\r\nVOLTCAD_FIELD\r\n/g)?.length, 1);
    const d2 = reload(txt2);
    assert.equal([...d2.items.values()].find((it) => it.e.type === 'TEXT').e._fld, 'Oda: %<NESNE:FODA1.ALAN|m2;2;+>%');
    if (ez) {
      const r = JSON.parse(execFileSync('python3', ['-c', `import ezdxf,sys,json
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
t=[e for e in d.modelspace() if e.dxftype()=='TEXT'][0]
print(json.dumps({"err":[x.message for x in a.errors],"txt":t.dxf.text,"xd":t.has_xdata('VOLTCAD_FIELD')}))`, file]).toString());
      assert.deepEqual(r.err, []);
      assert.equal(r.txt, 'Oda: 12,00 m²');
      assert.equal(r.xd, true);
    }
  } finally { fieldEnv.base = saveBase; }
  void roomId;
});

test('alan olmayan çizim: XDATA / APPID yazılmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: '%%c50 — 100%', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
  const txt = writeDxf2004(doc);
  assert.ok(!txt.includes('VOLTCAD_FIELD'));
  assert.equal(updateAllFields(doc, { event: 'regen' }).fields, 0);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (regresyon)

test("XDATA: değerdeki '^' kaçışlanır — ^J gibi DXF denetim dizileri JSON'u bozmaz (LibreDWG gidiş-dönüşü)", () => {
  const pairs = fieldXdataPairs({ f: 'K %<OZEL:Caret>%', v: 'x^Jy ^I ^@ 2^3' });
  assert.ok(pairs.slice(1).every(([, v]) => !v.includes('^')));
  const back = readFieldXdata({ xdata: [{ appName: 'VOLTCAD_FIELD', value: pairs.slice(1).map(([code, value]) => ({ code, value })) }] });
  assert.deepEqual(back, { f: 'K %<OZEL:Caret>%', v: 'x^Jy ^I ^@ 2^3' });
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: 'K %<OZEL:Caret>%', startPoint: { x: 0, y: 0 }, textHeight: 2.5 },
    { type: 'TEXT', layer: '0', text: 'Ü %<OZEL:Us>%', startPoint: { x: 0, y: 10 }, textHeight: 2.5 }]);
  const saveBase = fieldEnv.base;
  fieldEnv.base = () => ({ file: { name: 'a.dxf', path: null }, project: {}, custom: { Caret: 'x^Jy', Us: '2^PI' } });
  try {
    updateAllFields(doc, { event: 'manual' });
    const d = reload(writeDxf2004(doc));
    const ts = [...d.items.values()].map((it) => it.e).filter((e) => e.type === 'TEXT');
    assert.deepEqual(ts.map((e) => e._fld).sort(), ['K %<OZEL:Caret>%', 'Ü %<OZEL:Us>%']);
  } finally { fieldEnv.base = saveBase; }
});

test('antet ÖLÇEK: canlı alan (FIELD) taşıyan öznitelik otomatik ölçek yazımından atlanır; 1:N biçimli alan korunur', () => {
  const att = (o) => ({ type: 'INSERT', name: TB_NAME, attribs: [{ type: 'ATTRIB', tag: 'OLCEK', text: '', ...o }] });
  const live = att({ _fld: '%<OLCEK|1:N>%', _fldv: '' });
  assert.equal(autoScaleAttrib(live), null); // updateTitleScale '1/50' yazmaz
  // eskiden üzerine '1/50' yazılınca alan düşerdi; atlanınca alan güncellemesi 1:50 yazar
  assert.equal(syncHolder(live.attribs[0], { scales: [50], sheet: { name: 'P', number: 1, count: 1 } }), 'updated');
  assert.deepEqual([live.attribs[0]._fld, live.attribs[0].text], ['%<OLCEK|1:N>%', '1:50']);
  // alansız: boş ya da önceden otomatik yazılmış öznitelik yine güncellenir; elle yazılan korunur
  assert.equal(autoScaleAttrib(att({})).tag, 'OLCEK');
  const auto = att({ text: '1/50' }); auto._autoScale = '1/50';
  assert.equal(autoScaleAttrib(auto).tag, 'OLCEK');
  assert.equal(autoScaleAttrib(att({ text: 'Ö 1/20' })), null);
  assert.equal(autoScaleAttrib(att({ text: { text: '' } })).tag, 'OLCEK'); // LibreDWG: metin nesne içinde
  assert.equal(autoScaleAttrib({ type: 'INSERT', name: 'BASKA', attribs: [{ type: 'ATTRIB', tag: 'OLCEK', text: '' }] }), null);
});

test('masaüstü kaydı: hedef dosya adı DXF yazıldıktan sonra belli olunca DOSYA alanlı çizim yeni adla yeniden yazılır', () => {
  const doc = new CadDocument();
  doc.addEntities('x', [{ type: 'TEXT', layer: '0', text: '%<DOSYA>% · %<DOSYAYOLU>%', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
  const app = { filePath: 'C:\\p\\Konut.dxf', savePath: null };
  const saveMask = fieldEnv.mask;
  setHost({ app, modelDoc: doc });
  try {
    // main.js saveDxf sırası: önce yazım (eski ad), sonra diyalog → app.savePath, sonra kanca
    const txt1 = writeDxf2004(doc);
    assert.ok(usesFileFields(doc));
    assert.ok(txt1.includes('Konut.dxf'));
    app.savePath = 'C:\\p\\Konut_rev.dxf';
    assert.equal(savePathNeedsRewrite(app.savePath), true);
    const txt2 = writeDxf2004(doc);
    assert.ok(txt2.includes('Konut_rev.dxf'));
    assert.ok(!/Konut\.dxf/.test(txt2));
    assert.equal(savePathNeedsRewrite(app.savePath), false); // aynı hedef: yeniden yazım yok
    fieldEnv.mask = 31 & ~2; // FIELDEVAL'de kayıt kapalı: alan değişmez, yeniden yazım gereksiz
    assert.equal(savePathNeedsRewrite('C:\\p\\Diger.dxf'), false);
    fieldEnv.mask = saveMask;
    // dosya adına bağlı alan yoksa (yalnız tarih) yeniden yazım yok; PROJE (proje adı boşsa dosya adı) sayılır
    const d2 = new CadDocument();
    d2.addEntities('x', [{ type: 'TEXT', layer: '0', text: '%<TARIH>%', startPoint: { x: 0, y: 0 }, textHeight: 2.5 }]);
    updateAllFields(d2, { event: 'manual' });
    assert.equal(usesFileFields(d2), false);
    setHost({ app, modelDoc: d2 });
    assert.equal(savePathNeedsRewrite('C:\\p\\Diger.dxf'), false);
    d2.addEntities('x', [{ type: 'TEXT', layer: '0', text: '%<PROJE>%', startPoint: { x: 0, y: 5 }, textHeight: 2.5 }]);
    updateAllFields(d2, { event: 'manual' });
    assert.equal(usesFileFields(d2), true);
  } finally { fieldEnv.mask = saveMask; }
});
