// IDS 1.0 okuma ve doğrulama (src/ifc/ids.js): XML okuyucu, örnek IDS (tools/validate/ids/ornek-elektrik.ids) dışa aktarılan
// çizimde geçer; yüzeyler (entity, attribute, property, partOf, classification, material), kardinalite, kısıtlar, birimler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fixtureDoc, fixtureProject } from './ifcout-fixture.js';
import { collectExport } from '../src/ifc/collect.js';
import { exportIfc } from '../src/ifc/export.js';
import { parseXml, parseIds, validateIds, matchValue, ifcView, idsReportCsv } from '../src/ifc/ids.js';
import { computeProject } from '../src/panel.js';
import { sampleIfc } from '../src/ifc/sample.js';

const SAMPLE_IDS = readFileSync(new URL('../tools/validate/ids/ornek-elektrik.ids', import.meta.url), 'utf8');
const exportText = (o = {}, e = {}) => exportIfc(collectExport(fixtureDoc(), { project: fixtureProject(), computeProject, unitMm: 1, ...o }), { seed: 's', time: 0, ...e }).text;

const IDS = (specs) => `<?xml version="1.0"?><ids:ids xmlns:ids="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema">
<ids:info><ids:title>Sınama</ids:title></ids:info><ids:specifications>${specs}</ids:specifications></ids:ids>`;
const SPEC = (app, req, attrs = 'ifcVersion="IFC4"', occ = 'minOccurs="0" maxOccurs="unbounded"') => `<ids:specification name="s" ${attrs}><ids:applicability ${occ}>${app}</ids:applicability><ids:requirements>${req}</ids:requirements></ids:specification>`;
const ENT = (n, pre = '') => `<ids:entity><ids:name><ids:simpleValue>${n}</ids:simpleValue></ids:name>${pre ? `<ids:predefinedType><ids:simpleValue>${pre}</ids:simpleValue></ids:predefinedType>` : ''}</ids:entity>`;
const SV = (v) => `<ids:simpleValue>${v}</ids:simpleValue>`;
const PROP = (ps, n, { dt = '', card = 'required', value = '' } = {}) => `<ids:property ${dt ? `dataType="${dt}"` : ''} cardinality="${card}"><ids:propertySet>${ps}</ids:propertySet><ids:baseName>${n}</ids:baseName>${value ? `<ids:value>${value}</ids:value>` : ''}</ids:property>`;
const one = (ids, ifc) => validateIds(IDS(ids), ifc).specs[0];

test('XML okuyucu: önekler, öznitelikler, varlıklar, CDATA, yorumlar, boş öğeler; bozuk XML hata verir', () => {
  const r = parseXml('<?xml version="1.0"?><!-- y --><a:k xmlns:a="u" x=\'1\' y="&lt;&amp;&#x41;&#66;"><b/><c>t<![CDATA[<z>]]></c></a:k>');
  const k = r.children[0];
  assert.equal(k.name, 'k');
  assert.deepEqual(k.attrs, { x: '1', y: '<&AB' });
  assert.equal(k.children[0].name, 'b');
  assert.equal(k.children[1].text, 't<z>');
  assert.throws(() => parseXml('<a><b></a>'), /bitiş etiketi/);
  assert.throws(() => parseXml('<a><b></b'), /XML/);
  assert.throws(() => parseXml('<a>'), /kapanmamış/);
  assert.throws(() => parseXml('<a x=1/>'), /tırnaksız/);
});

test('örnek IDS okunur: 6 belirtim, yüzeyler, kısıtlar, kardinalite, minOccurs / maxOccurs', () => {
  const D = parseIds(SAMPLE_IDS);
  assert.equal(D.title, 'VoltCAD örnek elektrik teslim gereksinimleri');
  assert.equal(D.specs.length, 6);
  const [s1, s2, s3, s4, , s6] = D.specs;
  assert.deepEqual(s1.ifcVersion, ['IFC4']);
  assert.equal(s1.minOccurs, 1);
  assert.equal(s1.maxOccurs, Infinity);
  assert.deepEqual(s1.applicability[0], { kind: 'entity', name: { simple: 'IFCLIGHTFIXTURE' }, predefinedType: null });
  assert.equal(s1.requirements[0].kind, 'property');
  assert.equal(s1.requirements[0].dataType, 'IFCIDENTIFIER');
  assert.equal(s1.requirements[1].cardinality, 'optional');
  assert.deepEqual(s1.requirements[1].value, { base: 'double', minExclusive: 0 });
  assert.equal(s1.requirements[2].relation, 'IFCRELCONTAINEDINSPATIALSTRUCTURE');
  assert.equal(s2.requirements[0].value.enumeration.length, 5);
  assert.deepEqual(s3.requirements[0].value.pattern, ['[^/]+/.+']);
  assert.deepEqual(s4.applicability[0].predefinedType, { simple: 'CIRCUITBREAKER' });
  assert.equal(s6.maxOccurs, 0);
  assert.throws(() => parseIds('<x/>'), /IDS/);
});

test('örnek IDS (armatürde Pset_LightFixtureTypeCommon …) dışa aktarılan çizimde GEÇER', () => {
  const rep = validateIds(SAMPLE_IDS, exportText());
  assert.ok(rep.ok, JSON.stringify(rep.specs.filter((s) => s.status !== 'pass')));
  assert.equal(rep.schema, 'IFC4');
  const [s1, s2, s3, s4, s5, s6] = rep.specs;
  assert.deepEqual([s1.applicable, s2.applicable, s3.applicable, s4.applicable, s5.applicable, s6.applicable], [4, 2, 2, 8, 2, 0]);
  assert.ok(rep.specs.every((s) => s.status === 'pass'));
  assert.match(idsReportCsv(rep), /GEÇTİ/);
});

test('örnek IDS gereksinim eksikken KALIR: VoltCAD kümesi yok, armatür yok (minOccurs), kat kapsaması yok', () => {
  const rep = validateIds(SAMPLE_IDS, exportText({}, { custom: false }));
  const s3 = rep.specs.find((s) => s.identifier === 'E-03');
  assert.equal(s3.status, 'fail');
  assert.equal(s3.failed, 2);
  assert.match(s3.failures[0].reasons[0], /Pset_VoltCAD\.Devre yok/);
  assert.ok(s3.failures[0].guid.length === 22);
  // armatürsüz model: E-01 minOccurs = 1 → kalır
  const r2 = validateIds(SAMPLE_IDS, exportText({ include: { devices: false } }));
  const e1 = r2.specs.find((s) => s.identifier === 'E-01');
  assert.equal(e1.status, 'fail');
  assert.match(e1.note, /en az 1/);
  assert.match(idsReportCsv(rep), /KALDI/);
});

test('property yüzeyi: dataType, değer kısıtı, desenli küme adı, optional / prohibited, tipten devralma', () => {
  const ifc = exportText();
  const lum = ENT('IFCLIGHTFIXTURE');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_LightFixtureTypeCommon'), SV('TotalWattage'), { dt: 'IFCREAL' })), ifc).status, 'fail');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_LightFixtureTypeCommon'), SV('TotalWattage'), { dt: 'IFCPOWERMEASURE' })), ifc).status, 'pass');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_LightFixtureTypeCommon'), SV('TotalWattage'), { value: '<xs:restriction><xs:minInclusive value="20"/></xs:restriction>' })), ifc).failed, 2, '10 W ve 8 W');
  assert.equal(one(SPEC(lum, PROP('<xs:restriction><xs:pattern value="Pset_.*Common"/></xs:restriction>', SV('Status'), { value: SV('NEW') })), ifc).status, 'pass');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_Yok'), SV('X'), { card: 'optional' })), ifc).status, 'pass');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_VoltCAD'), SV('DT'), { card: 'prohibited' })), ifc).failed, 2, 'DT\'li iki armatür');
  assert.equal(one(SPEC(lum, PROP(SV('Pset_VoltCAD'), SV('ArmaturTipi'), { card: 'optional', value: SV('SPOT-B') })), ifc).failed, 1);
  // tipten devralma: tip nesnesindeki küme örnekte de görünür
  const typed = `ISO-10303-21;HEADER;FILE_SCHEMA(('IFC4'));ENDSEC;DATA;
#1=IFCLIGHTFIXTURE('1000000000000000000001',$,'A',$,$,$,$,$,.NOTDEFINED.);
#2=IFCLIGHTFIXTURETYPE('1000000000000000000002',$,'T',$,$,(#3),$,$,$,.SECURITYLIGHTING.);
#3=IFCPROPERTYSET('1000000000000000000003',$,'Pset_LightFixtureTypeCommon',$,(#4));
#4=IFCPROPERTYSINGLEVALUE('TotalWattage',$,IFCPOWERMEASURE(12.),$);
#5=IFCRELDEFINESBYTYPE('1000000000000000000005',$,$,$,(#1),#2);
ENDSEC;END-ISO-10303-21;`;
  assert.equal(one(SPEC(lum, PROP(SV('Pset_LightFixtureTypeCommon'), SV('TotalWattage'), { value: SV('12') })), typed).status, 'pass');
  // örnekte NOTDEFINED → tipin PredefinedType'ı
  assert.equal(one(SPEC(ENT('IFCLIGHTFIXTURE', 'SECURITYLIGHTING'), ''), typed).applicable, 1);
});

test('attribute ve entity yüzeyleri: PredefinedType, Name deseni, prohibited, yasak belirtim (maxOccurs = 0), IFC sürümü', () => {
  const ifc = exportText();
  assert.equal(one(SPEC(ENT('IFCOUTLET', 'DATAOUTLET'), `<ids:attribute><ids:name>${SV('Name')}</ids:name><ids:value>${SV('Data prizi (RJ45)')}</ids:value></ids:attribute>`), ifc).status, 'pass');
  assert.equal(one(SPEC(ENT('IFCPROTECTIVEDEVICE'), `<ids:attribute><ids:name>${SV('Name')}</ids:name><ids:value><xs:restriction><xs:pattern value="TP-1.*"/></xs:restriction></ids:value></ids:attribute>`), ifc).passed, 12);
  assert.equal(one(SPEC(ENT('IFCSPACE'), `<ids:attribute cardinality="prohibited"><ids:name>${SV('LongName')}</ids:name></ids:attribute>`), ifc).failed, 2);
  assert.equal(one(SPEC(ENT('IFCSPACE'), `<ids:attribute cardinality="required"><ids:name>${SV('ElevationWithFlooring')}</ids:name></ids:attribute>`), ifc).failed, 2, 'boş ($) öznitelik değer sayılmaz');
  const ban = one(SPEC(ENT('IFCOUTLET'), '', 'ifcVersion="IFC4"', 'minOccurs="0" maxOccurs="0"'), ifc);
  assert.equal(ban.status, 'fail');
  assert.equal(ban.failed, 2);
  assert.equal(one(SPEC(ENT('IFCOUTLET'), '', 'ifcVersion="IFC2X3"'), ifc).status, 'skip');
  assert.equal(one(SPEC(ENT('IFCDISTRIBUTIONELEMENT'), ''), ifc).applicable, 0, 'alt sınıflar dahil değil');
});

test('partOf yüzeyi: kapsama zinciri (mahal → kat), pano birleşimi, devre grubu, ilişkisiz', () => {
  const ifc = exportText();
  const po = (rel, ent) => `<ids:partOf ${rel ? `relation="${rel}"` : ''}>${ENT(ent)}</ids:partOf>`;
  assert.equal(one(SPEC(ENT('IFCPROTECTIVEDEVICE'), po('IFCRELAGGREGATES', 'IFCELECTRICDISTRIBUTIONBOARD')), ifc).passed, 12);
  assert.equal(one(SPEC(ENT('IFCPROTECTIVEDEVICE'), po('IFCRELAGGREGATES', 'IFCBUILDINGSTOREY')), ifc).status, 'fail', 'birleşim zinciri yalnız birleşim ilişkisiyle sürer (pano kata kapsamayla bağlı)');
  assert.equal(one(SPEC(ENT('IFCPROTECTIVEDEVICE'), po('', 'IFCBUILDINGSTOREY')), ifc).status, 'pass', 'ilişki verilmezse herhangi bir zincir');
  assert.equal(one(SPEC(ENT('IFCSPACE'), po('IFCRELAGGREGATES', 'IFCBUILDING')), ifc).status, 'pass', 'mahal → kat → bina (birleşim zinciri)');
  assert.equal(one(SPEC(ENT('IFCOUTLET', 'POWEROUTLET'), po('IFCRELASSIGNSTOGROUP', 'IFCDISTRIBUTIONCIRCUIT')), ifc).status, 'pass');
  assert.equal(one(SPEC(ENT('IFCOUTLET', 'DATAOUTLET'), po('IFCRELASSIGNSTOGROUP', 'IFCDISTRIBUTIONCIRCUIT')), ifc).status, 'fail', 'data prizi devresiz');
  assert.equal(one(SPEC(ENT('IFCOUTLET', 'DATAOUTLET'), `<ids:partOf relation="IFCRELASSIGNSTOGROUP" cardinality="prohibited">${ENT('IFCDISTRIBUTIONCIRCUIT')}</ids:partOf>`), ifc).status, 'pass');
});

test('classification ve material yüzeyleri; mm birimli dosyada uzunluk / alan SI\'ya çevrilir', () => {
  const t = `ISO-10303-21;HEADER;FILE_SCHEMA(('IFC4'));ENDSEC;DATA;
#1=IFCPROJECT('1000000000000000000001',$,'P',$,$,$,$,$,#2);
#2=IFCUNITASSIGNMENT((#3,#4));
#3=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#4=IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.);
#10=IFCCABLECARRIERSEGMENT('1000000000000000000010',$,'T',$,$,$,$,$,.CABLETRAYSEGMENT.);
#11=IFCPROPERTYSET('1000000000000000000011',$,'Pset_CableCarrierSegmentTypeCableTraySegment',$,(#12));
#12=IFCPROPERTYSINGLEVALUE('NominalWidth',$,IFCPOSITIVELENGTHMEASURE(300.),$);
#13=IFCRELDEFINESBYPROPERTIES('1000000000000000000013',$,$,$,(#10),#11);
#20=IFCCLASSIFICATION($,$,$,'Uniclass',$,$,$);
#21=IFCCLASSIFICATIONREFERENCE($,'Pr_65_70_11',$,#20,$,$);
#22=IFCRELASSOCIATESCLASSIFICATION('1000000000000000000022',$,$,$,(#10),#21);
#30=IFCMATERIAL('Galvaniz çelik',$,'Çelik');
#31=IFCRELASSOCIATESMATERIAL('1000000000000000000031',$,$,$,(#10),#30);
ENDSEC;END-ISO-10303-21;`;
  const tray = ENT('IFCCABLECARRIERSEGMENT');
  assert.equal(one(SPEC(tray, PROP(SV('Pset_CableCarrierSegmentTypeCableTraySegment'), SV('NominalWidth'), { value: SV('0.3') })), t).status, 'pass', '300 mm = 0,3 m');
  assert.equal(one(SPEC(tray, `<ids:classification><ids:system>${SV('Uniclass')}</ids:system><ids:value><xs:restriction><xs:pattern value="Pr_65_.*"/></xs:restriction></ids:value></ids:classification>`), t).status, 'pass');
  assert.equal(one(SPEC(tray, `<ids:classification><ids:system>${SV('OmniClass')}</ids:system></ids:classification>`), t).status, 'fail');
  assert.equal(one(SPEC(tray, `<ids:material><ids:value>${SV('Çelik')}</ids:value></ids:material>`), t).status, 'pass');
  assert.equal(one(SPEC(tray, `<ids:material cardinality="prohibited"/>`), t).status, 'fail');
  const V = ifcView(t);
  assert.equal(V.units.length, 0.001);
  assert.equal(V.roots.length, 6, 'proje, tava, küme ve üç ilişki');
});

test('değer kısıtları: simple (sayı, mantıksal, dizgi), enumeration, pattern (tam eşleşme), sınırlar, uzunluk', () => {
  assert.ok(matchValue({ simple: '36' }, 36.0000000001));
  assert.ok(!matchValue({ simple: '36' }, '36.0'));
  assert.ok(matchValue({ simple: 'TRUE' }, true));
  assert.ok(matchValue({ enumeration: ['A', 'B'] }, 'B'));
  assert.ok(!matchValue({ pattern: ['TP'] }, 'TP-1'), 'desen tam eşleşmeli');
  assert.ok(matchValue({ pattern: ['TP-\\d+'] }, 'TP-12'));
  assert.ok(matchValue({ minInclusive: 1, maxExclusive: 2 }, 1));
  assert.ok(!matchValue({ minInclusive: 1, maxExclusive: 2 }, 2));
  assert.ok(matchValue({ length: 3 }, 'abc'));
  assert.ok(!matchValue({ minLength: 4 }, 'abc'));
  assert.ok(!matchValue({ simple: 'x' }, null));
  assert.ok(matchValue(null, 'her şey'));
});

test('başka araçların IFC dosyası (ifcin örneği, IFC2X3 ve IFC4) doğrulanabilir', () => {
  const s4 = sampleIfc({ schema: 'IFC4' }).text;
  const spec = SPEC(ENT('IFCSPACE'), PROP(SV('Qto_SpaceBaseQuantities'), SV('NetFloorArea'), { dt: 'IFCAREAMEASURE' }), 'ifcVersion="IFC2X3 IFC4"');
  const r4 = one(spec, s4);
  assert.ok(r4.applicable >= 5);
  const s2 = sampleIfc({ schema: 'IFC2X3' }).text;
  assert.ok(one(spec, s2).applicable >= 5);
});
