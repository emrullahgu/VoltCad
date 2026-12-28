// qodo inceleme bulguları (ifc / atex / pano) için gerileme sınamaları:
// IDS maxOccurs üst sınırı, desteklenmeyen yüzey / kısıt maddesi, ATEX "kısmen denetlendi" satırı, pano montaj türü yedeği.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateIds, idsReportCsv } from '../src/ifc/ids.js';
import { auditDrawing } from '../src/atex-zones.js';
import { analyzeCabinet } from '../src/cabinet.js';

const IFC = `ISO-10303-21;HEADER;FILE_SCHEMA(('IFC4'));ENDSEC;DATA;
#1=IFCLIGHTFIXTURE('1000000000000000000001',$,'A',$,$,$,$,$,.NOTDEFINED.);
#2=IFCLIGHTFIXTURE('1000000000000000000002',$,'B',$,$,$,$,$,.NOTDEFINED.);
ENDSEC;END-ISO-10303-21;`;
const IDS = (specs) => `<?xml version="1.0"?><ids:ids xmlns:ids="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema">
<ids:info><ids:title>q</ids:title></ids:info><ids:specifications>${specs}</ids:specifications></ids:ids>`;
const SPEC = (app, req = '', occ = 'minOccurs="0" maxOccurs="unbounded"') => `<ids:specification name="s" ifcVersion="IFC4"><ids:applicability ${occ}>${app}</ids:applicability><ids:requirements>${req}</ids:requirements></ids:specification>`;
const LUM = '<ids:entity><ids:name><ids:simpleValue>IFCLIGHTFIXTURE</ids:simpleValue></ids:name></ids:entity>';
const one = (s) => validateIds(IDS(s), IFC).specs[0];

test('qodo #10: IDS sonlu pozitif maxOccurs uygulanır (0, 1, 2, unbounded)', () => {
  assert.equal(one(SPEC(LUM, '', 'minOccurs="0" maxOccurs="unbounded"')).status, 'pass');
  assert.equal(one(SPEC(LUM, '', 'minOccurs="0" maxOccurs="2"')).status, 'pass');
  const r = one(SPEC(LUM, '', 'minOccurs="0" maxOccurs="1"'));
  assert.equal(r.status, 'fail', 'iki uygulanabilir nesne, üst sınır 1');
  assert.equal(r.applicable, 2);
  assert.match(r.note, /en çok 1 uygulanabilir nesne bekleniyordu, 2 bulundu/);
  assert.equal(validateIds(IDS(SPEC(LUM, '', 'minOccurs="0" maxOccurs="1"')), IFC).ok, false);
  assert.equal(one(SPEC(LUM, '', 'minOccurs="0" maxOccurs="0"')).status, 'fail');
});

test('qodo #11: desteklenmeyen uygulanabilirlik yüzeyi / kısıt maddesi GEÇTİ sayılmaz (ATLANDI + gerekçe)', () => {
  // bilinmeyen yüzey uygulanabilirlikte: eskiden hiçbir nesne uygulanabilir değil → optional belirtim GEÇTİ
  const u = one(SPEC(`${LUM}<ids:gelecekYuzey/>`));
  assert.equal(u.status, 'skip');
  assert.match(u.note, /desteklenmeyen ölçüt türü gelecekYuzey/);
  // yok sayılan kısıt maddesi (totalDigits) uymayan değeri geçerli gösteriyordu
  const attr = '<ids:attribute><ids:name><ids:simpleValue>Name</ids:simpleValue></ids:name><ids:value><xs:restriction base="xs:string"><xs:enumeration value="A"/><xs:enumeration value="B"/><xs:totalDigits value="1"/></xs:restriction></ids:value></ids:attribute>';
  const k = one(SPEC(LUM, attr));
  assert.equal(k.status, 'skip');
  assert.match(k.note, /kısıt totalDigits \(attribute\.value\)/);
  assert.match(idsReportCsv(validateIds(IDS(SPEC(LUM, attr)), IFC)), /ATLANDI/);
  // desteklenen maddelerle aynı belirtim değerlendirilir
  assert.equal(one(SPEC(LUM, attr.replace('<xs:totalDigits value="1"/>', ''))).status, 'pass');
  // partOf içindeki varlık kısıtı da taranır
  const po = `<ids:partOf relation="IFCRELAGGREGATES"><ids:entity><ids:name><xs:restriction><xs:fractionDigits value="0"/></xs:restriction></ids:name></ids:entity></ids:partOf>`;
  assert.equal(one(SPEC(LUM, po)).status, 'skip');
});

test('qodo #13: ATEX denetiminde madde verisi eksik satır "partial" — toplamda denetlenemedi sayılır', () => {
  const sq = [[0, 0], [10, 0], [10, 10], [0, 10]].map(([x, y]) => ({ x, y, bulge: 0 }));
  const ents = [
    { id: 'Z', sheet: 'Model', e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq } }, // madde verisi yok
    { id: 'L1', sheet: 'Model', e: { type: 'INSERT', name: 'VC_LAMBA', layer: '0', insertionPoint: { x: 5, y: 5 }, exMark: 'II 2G Ex db IIC T4 Gb' } },
  ];
  const a = auditDrawing({ entities: ents });
  assert.equal(a.rows.length, 1);
  const r = a.rows[0];
  assert.ok(r.issues.some((q) => q.code === 'EX.MADDE'));
  assert.equal(r.result, 'Kontrol edilemedi: madde verisi eksik');
  assert.equal(r.status, 'partial');
  assert.equal(a.rows.filter((x) => x.status !== 'ok').length, 1, 'uygun değil / denetlenemedi toplamı');
});

test('qodo #13: ATEX listesi sırası uygun değil → kısmen denetlendi → uygun', () => {
  const sq = (x0) => [[x0, 0], [x0 + 10, 0], [x0 + 10, 10], [x0, 10]].map(([x, y]) => ({ x, y, bulge: 0 }));
  const ins = (id, tag, x, exMark) => ({ id, sheet: 'Model', e: { type: 'INSERT', name: 'VC_LAMBA', layer: '0', insertionPoint: { x, y: 5 }, exMark, attribs: [{ tag: 'ETIKET', text: tag }] } });
  const ents = [
    // madde verili bölge (IIB, 280 °C) ve madde verisi olmayan bölge
    { id: 'ZA', sheet: 'Model', e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq(0), _exz: { s: 'A', z: '1', g: 'IIB', a: 280 } } },
    { id: 'ZB', sheet: 'Model', e: { type: 'LWPOLYLINE', layer: 'EX-BOLGE-1', flag: 1, vertices: sq(100) } },
    ins('A', 'A', 5, 'II 2G Ex db IIC T4 Gb'), // uygun
    ins('B', 'B', 6, 'II 3G Ex nA IIA T6 Gc'), // uygun değil (kategori / grup)
    ins('C', 'C', 105, 'II 2G Ex db IIC T4 Gb'), // kısmen denetlendi
  ];
  const a = auditDrawing({ entities: ents });
  assert.deepEqual(a.rows.map((r) => r.status), ['fail', 'partial', 'ok']);
  assert.deepEqual(a.rows.map((r) => r.tag), ['B', 'C', 'A']);
});

test('qodo #14: uygun muhafaza bulunamazsa gösterilen yedek istenen montaj türünü korur', () => {
  const floor = { id: 'dikili-1', kind: 'ENCLOSURE', description: 'dikili', mech: { W: 800, H: 2000, D: 400, cabinet: { mount: 'floor' } } };
  const wall = { id: 'duvar-1', kind: 'ENCLOSURE', description: 'duvar', mech: { W: 300, H: 400, D: 200, cabinet: { mount: 'wall' } } };
  // yalnız dikili kayıt, duvar isteği → dikili kayda düşülmez
  const A = analyzeCabinet({ cab: { settings: { mount: 'wall' } }, enclosures: [floor] });
  assert.equal(A.enc.mount, 'wall');
  assert.notEqual(A.enc.id, 'dikili-1');
  assert.ok(A.findings.some((f) => /uygun muhafaza bulunamadı/.test(f.message)));
  // uygun duvar kaydı varken normal seçim değişmez
  const B = analyzeCabinet({ cab: { settings: { mount: 'wall' } }, enclosures: [floor, wall] });
  assert.equal(B.enc.id, 'duvar-1');
});
