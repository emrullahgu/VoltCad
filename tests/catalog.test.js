// Katalog kaydı v1 (src/catalog.js): şema, normalleştirme, doğrulama, depo, arama, akıllı nesneler, jenerik kütüphane
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  RECORD_SCHEMA, PACKAGE_SCHEMA, CATALOG_SCHEMA, KIND_KEYS, validateSchema, validateRecord, normalizeRecord, toNum, toNumList, makeId, slug,
  CatalogStore, searchCatalog, parseQuery, recordSummary, rangeText, mcbCurvePoints, deviceFromRecord, poleLossOf, pickIn,
  transformerFromRecord, applyTransformer, cableFromRecord, applyCable, applyDevice, applyMainDevice, enclosureFromRecord, syncProject,
  referencedIds, packageItems, makePackage, memoryLibrary, idbLibrary,
} from '../src/catalog.js';
import { band } from '../src/selectivity.js';
import { computeProject, examplePanel } from '../src/panel.js';
import { POLE_LOSS } from '../src/thermal.js';

const GEN_DIR = 'data/catalog/generic';
const loadGeneric = (st = new CatalogStore()) => {
  for (const f of fs.readdirSync(GEN_DIR).filter((x) => x.endsWith('.json'))) {
    const r = st.load('generic', JSON.parse(fs.readFileSync(`${GEN_DIR}/${f}`, 'utf8')));
    assert.deepEqual(r.errors, [], f);
  }
  return st;
};
const mcb = (over = {}) => ({ id: 'u-mcb', kind: 'MCB', description: 'Deneme MCB', electrical: { In: [16], poles: 1, Icn_kA: 6 }, trip: { kind: 'MCB', params: { curve: 'C' } }, source: { type: 'user' }, ...over });

test('JSON şema dosyaları kaynaktaki şemayla aynı (tools/catalog-generic.mjs ile üretilir)', () => {
  assert.deepEqual(JSON.parse(fs.readFileSync('data/catalog/catalog-record-1.schema.json', 'utf8')), JSON.parse(JSON.stringify(RECORD_SCHEMA)));
  assert.deepEqual(JSON.parse(fs.readFileSync('data/catalog/catalog-package-1.schema.json', 'utf8')), JSON.parse(JSON.stringify(PACKAGE_SCHEMA)));
  assert.equal(PACKAGE_SCHEMA.properties.items.items.$ref, RECORD_SCHEMA.$id.split('/').pop());
  assert.deepEqual(RECORD_SCHEMA.properties.kind.enum, KIND_KEYS);
  for (const k of ['MCB', 'MCCB', 'RCD', 'CABLE', 'TRAFO', 'ENCLOSURE', 'LUMINAIRE', 'SENSOR']) assert.ok(KIND_KEYS.includes(k));
});

test('validateSchema: tür, enum, desen, sınırlar, zorunlu alanlar, dizi öğeleri', () => {
  const s = { type: 'object', required: ['a'], properties: { a: { type: 'integer', minimum: 1 }, b: { enum: ['x', 'y'] }, c: { type: 'array', items: { type: 'number', exclusiveMinimum: 0 }, maxItems: 2 }, d: { type: 'string', pattern: '^EC\\d{6}$' } }, additionalProperties: false };
  assert.deepEqual(validateSchema({ a: 2, b: 'x', c: [1, 2], d: 'EC000042' }, s), []);
  const errs = validateSchema({ a: 0.5, b: 'z', c: [0, 1, 2], d: 'EC42', e: 1 }, s).map((e) => e.path);
  assert.deepEqual(errs.sort(), ['/a', '/b', '/c', '/c/0', '/d', '/e'].sort());
  assert.equal(validateSchema({}, s)[0].path, '/a');
  assert.equal(validateSchema(null, { type: ['object', 'null'] }).length, 0);
});

test('toNum / toNumList: ondalık virgül, birim ekleri, liste ayraçları', () => {
  assert.equal(toNum('2,5'), 2.5);
  assert.equal(toNum('16 A'), 16);
  assert.equal(toNum('0.0754 Ω/km'), 0.0754);
  assert.equal(toNum('abc'), null);
  assert.deepEqual(toNumList('6/10/16'), [6, 10, 16]);
  assert.deepEqual(toNumList('16;6;10;10'), [6, 10, 16]);
  assert.deepEqual(toNumList('6,10,16'), [6, 10, 16]);
  assert.deepEqual(toNumList('2,5'), [2.5]);
  assert.deepEqual(toNumList('30 mA, 300 mA'), [30, 300]);
  assert.deepEqual(toNumList(25), [25]);
  assert.deepEqual(toNumList(['40', 25]), [25, 40]);
  assert.deepEqual(toNumList(''), []);
});

test('normalizeRecord: kanonik biçim, kimlik üretimi, sayı dönüşümü, girdi değişmez', () => {
  const inp = { kind: 'mcb', manufacturer: 'Örnek Şirket', partNo: 'AB-16/C', electrical: { In: '16', poles: '1', Icn_kA: '6' }, trip: { params: { curve: 'c' } }, classification: { etim: 'ec42' } };
  const copy = structuredClone(inp);
  const r = normalizeRecord(inp);
  assert.deepEqual(inp, copy);
  assert.equal(r.kind, 'MCB');
  assert.equal(r.id, 'user-ornek-sirket-ab-16-c');
  assert.deepEqual(r.electrical, { In: [16], poles: 1, Icn_kA: 6 });
  assert.equal(r.trip.params.curve, 'C');
  assert.equal(r.classification.etim, 'EC000042');
  assert.equal(r.source.type, 'user');
  assert.equal(r.description, 'Örnek Şirket AB-16/C');
  assert.deepEqual(normalizeRecord({ kind: 'transformer', electrical: { Sr_kVA: '630' } }).kind, 'TRAFO');
  assert.equal(normalizeRecord({ kind: 'RCD', electrical: { rcdType: 'Tip a', IdN_mA: '30' } }).electrical.rcdType, 'A');
  assert.equal(normalizeRecord({ kind: 'CABLE', electrical: { mat: 'alüminyum' } }).electrical.mat, 'Al');
  assert.equal(slug('Çift Şalter İ'), 'cift-salter-i');
  assert.equal(makeId({ kind: 'MCB', description: 'Kurgusal C16' }, 'x'), 'x-kurgusal-c16');
});

test('validateRecord: anlam denetimleri (In sırası, MCB eğrisi, Ics ≤ Icu, RCD IΔn, kablo/trafo zorunluları, jenerik dayanak)', () => {
  assert.equal(validateRecord(normalizeRecord(mcb())).ok, true);
  const bad = (rec, path) => { const v = validateRecord(normalizeRecord(rec)); assert.equal(v.ok, false, JSON.stringify(v)); assert.ok(v.errors.some((e) => e.path === path), `${path}: ${JSON.stringify(v.errors)}`); };
  bad(mcb({ trip: null }), '/trip/params/curve');
  bad(mcb({ electrical: { poles: 1 } }), '/electrical/In');
  assert.equal(validateRecord({ ...normalizeRecord(mcb()), electrical: { In: [16, 10] } }).errors[0].path, '/electrical/In');
  bad({ id: 'x', kind: 'MCCB', description: 'm', electrical: { In: [100], Icu_kA: 25, Ics_kA: 36 }, source: { type: 'user' } }, '/electrical/Ics_kA');
  bad({ id: 'x', kind: 'RCD', description: 'r', electrical: { In: [40] }, source: { type: 'user' } }, '/electrical/IdN_mA');
  bad({ id: 'x', kind: 'CABLE', description: 'k', source: { type: 'user' } }, '/electrical/S_mm2');
  bad({ id: 'x', kind: 'TRAFO', description: 't', electrical: { Sr_kVA: 400 }, source: { type: 'user' } }, '/electrical/uk_pct');
  bad({ id: 'x', kind: 'CABLE', description: 'k', electrical: { S_mm2: 2.5 }, source: { type: 'generic' } }, '/source/ref');
  bad({ id: 'kötü id', kind: 'OTHER', description: 'x', source: { type: 'user' } }, '/id');
  bad({ id: 'x', kind: 'OTHER', description: 'x', classification: { etim: 'XY12' }, source: { type: 'user' } }, '/classification/etim');
  assert.equal(normalizeRecord({ kind: 'OTHER', classification: { etim: 'EC12' } }).classification.etim, 'EC000012');
  // uyarılar: kesitle uyumsuz direnç, bilinmeyen alan, birim şüphesi
  const w = validateRecord(normalizeRecord({ id: 'k', kind: 'CABLE', description: 'k', electrical: { S_mm2: 2.5, R20_ohm_km: 0.741, mat: 'Cu' }, foo: 1, source: { type: 'user' } }));
  assert.equal(w.ok, true);
  assert.ok(w.warnings.some((x) => x.path === '/electrical/R20_ohm_km'));
  assert.ok(w.warnings.some((x) => x.path === '/foo'));
  assert.ok(!validateRecord(normalizeRecord({ id: 'k', kind: 'CABLE', description: 'k', 'x-ozel': 1, electrical: { S_mm2: 2.5, R20_ohm_km: 7.41, mat: 'Cu' }, source: { type: 'user' } })).warnings.length);
  const t = validateRecord(normalizeRecord({ id: 't', kind: 'TRAFO', description: 't', electrical: { Sr_kVA: 400, uk_pct: 4, Pk_W: 46000 }, source: { type: 'user' } }));
  assert.ok(t.ok && t.warnings.some((x) => x.path === '/electrical/Pk_W'));
});

test('jenerik kütüphane: tüm dosyalar geçerli, yalnız jenerik/tipik, üretici adı yok, beklenen kapsam', () => {
  const st = loadGeneric();
  const all = st.all();
  assert.ok(all.length >= 80);
  for (const r of all) {
    assert.equal(r.source.type, 'generic', r.id);
    assert.ok(r.source.ref && r.source.date, r.id);
    assert.equal(r.manufacturer, null, r.id);
    assert.ok(r.id.startsWith('gen-'), r.id);
    assert.ok(/jenerik/i.test(r.description), r.id);
    assert.equal(validateRecord(r).ok, true, r.id);
  }
  for (const f of fs.readdirSync(GEN_DIR)) { const p = JSON.parse(fs.readFileSync(`${GEN_DIR}/${f}`, 'utf8')); assert.equal(p.schema, CATALOG_SCHEMA); assert.ok(/jenerik/i.test(p.notice)); }
  // MCB B/C, 1P/3P, 6–63 A; RCD tipleri; kablolar; trafolar
  for (const c of ['b', 'c']) for (const p of [1, 3]) assert.deepEqual(st.get(`gen-mcb-${p}p-${c}-6ka`).electrical.In, [6, 10, 13, 16, 20, 25, 32, 40, 50, 63]);
  assert.equal(st.get('gen-mcb-1p-c-10ka').electrical.Ics_kA, 7.5); // Icn 6–10 kA: Ics = 0,75·Icn
  for (const t of ['ac', 'a', 'f', 'b']) assert.equal(st.get(`gen-rccb-4p-type${t}`).electrical.rcdType, t.toUpperCase());
  for (const t of ['nyy', 'nym', 'n2xh', 'nayy']) assert.ok(st.search({ text: t, kind: 'CABLE' }).length >= 8, t);
  for (const s of [100, 160, 250, 400, 630, 800, 1000, 1250, 1600, 2000, 2500]) assert.ok(st.get(`gen-trafo-oil-${s}kva`).source.typical);
  // IEC 60228 değerleri: 2,5 mm² Cu 7,41; 240 mm² Cu 0,0754; 95 mm² Al 0,320 Ω/km; R20·S makul aralıkta (uyarı yok)
  assert.equal(st.get('gen-cable-nym-2p5').electrical.R20_ohm_km, 7.41);
  assert.equal(st.get('gen-cable-nyy-240').electrical.R20_ohm_km, 0.0754);
  assert.equal(st.get('gen-cable-nayy-95').electrical.R20_ohm_km, 0.32);
  for (const r of st.search({ kind: 'CABLE' })) assert.ok(!validateRecord(r.rec).warnings.length, r.rec.id);
  // MCB kayıpları src/thermal.js IEC 60898-1 üst sınırlarıyla aynı
  const m = st.get('gen-mcb-3p-c-6ka');
  for (const In of m.electrical.In) assert.equal(poleLossOf(m, In), POLE_LOSS.find(([lim]) => In <= lim)[1], `In ${In}`);
});

test('depo: katman önceliği, yükleme çakışma kuralları, gömme, paket', () => {
  const st = new CatalogStore();
  let n = 0;
  st.onChange(() => n++);
  st.load('generic', [mcb({ id: 'a', description: 'jenerik a', source: { type: 'generic', ref: 'IEC' } })]);
  st.put('user', mcb({ id: 'a', description: 'kullanıcı a' }));
  assert.equal(st.get('a').description, 'kullanıcı a');
  assert.equal(st.layerOf('a'), 'user');
  assert.equal(st.size(), 1);
  assert.equal(st.size('generic'), 1);
  assert.throws(() => st.put('user', { kind: 'MCB', description: 'eğrisiz', electrical: { In: [10] } }), /curve/);
  const r = st.load('user', [mcb({ id: 'a', description: 'yeni' }), mcb({ id: 'b' }), { kind: 'CABLE' }], { onConflict: 'skip' });
  assert.deepEqual([r.added, r.skipped, r.errors.length], [['b'], ['a'], 1]);
  const r2 = st.load('user', [mcb({ id: 'a' })], { onConflict: 'rename' });
  assert.deepEqual(r2.added, ['a-2']);
  assert.equal(st.embed('a').description, 'kullanıcı a');
  assert.equal(st.layerOf('a'), 'project');
  assert.equal(st.embed('yok'), null);
  const pkg = st.exportPackage('user');
  assert.equal(pkg.schema, CATALOG_SCHEMA);
  assert.deepEqual(packageItems(pkg).map((x) => x.id).sort(), ['a', 'a-2', 'b']);
  assert.throws(() => packageItems({ schema: 'baska/1', items: [] }), /şema/);
  assert.deepEqual(packageItems(mcb()).length, 1);
  assert.ok(st.remove('user', 'b') && !st.get('b'));
  assert.ok(n >= 6);
  assert.equal(makePackage([mcb()]).items[0].id, 'u-mcb');
});

test('arama: serbest metin ve yapılandırılmış süzgeçler (c16, 30ma tip a, 2,5mm2, 630kva, cu/al, 3p)', () => {
  const st = loadGeneric();
  st.put('user', mcb({ id: 'u-kurgusal-c16', partNo: 'KRG-C16', manufacturer: 'Kurgusal', description: 'Kurgusal MCB C16' }));
  const ids = (q) => st.search(q).map((x) => x.rec.id);
  assert.deepEqual(parseQuery('C16 3P 30mA'), { words: [], In: 16, curve: 'C', IdN: 30, S: null, Sr: null, poles: 3, rcdType: null, mat: null });
  assert.equal(ids({ text: 'krg-c16' })[0], 'u-kurgusal-c16'); // parça no tam eşleşmesi önde
  assert.ok(ids({ text: 'c16' }).every((id) => st.get(id).trip.params.curve === 'C' && st.get(id).electrical.In.includes(16)));
  assert.deepEqual(ids({ text: 'c16 3p 10ka' }), ['gen-mcb-3p-c-10ka']);
  assert.deepEqual(ids({ text: '300ma tip b 4p' }), ['gen-rccb-4p-typeb']);
  assert.deepEqual(ids({ text: '2,5mm2 nym' }), ['gen-cable-nym-2p5']);
  assert.deepEqual(ids({ text: '3x2,5 nyy' }), ['gen-cable-nyy-2p5']);
  assert.deepEqual(ids({ text: '630kva' }), ['gen-trafo-oil-630kva']);
  assert.ok(ids({ text: 'al', kind: 'CABLE' }).every((id) => id.startsWith('gen-cable-nayy')));
  assert.deepEqual(ids({ layer: 'user' }), ['u-kurgusal-c16']);
  assert.equal(st.search({ kind: 'TRAFO', limit: 3 }).length, 3);
  assert.equal(ids({ kind: 'TRAFO' })[0], 'gen-trafo-oil-100kva'); // anma değerine göre sıralı
  assert.equal(searchCatalog([mcb()], { text: 'deneme' }).length, 1);
});

test('özet ve aralık metni', () => {
  const st = loadGeneric();
  assert.equal(rangeText([6, 10, 13, 16, 20]), '6–20 A (5 değer)');
  assert.equal(rangeText([30, 300], 'mA'), '30/300 mA');
  assert.equal(recordSummary(st.get('gen-mcb-1p-b-6ka')), '1P, B, 6–63 A (10 değer), 6 kA, tipik değer');
  assert.match(recordSummary(st.get('gen-trafo-oil-1000kva')), /1\.000 kVA, uk %6, Pk 10,5 kW, P0 0,77 kW/);
  assert.match(recordSummary(st.get('gen-cable-n2xh-16')), /16 mm² Cu, R20 1,15 Ω\/km/);
});

test('açma verisi: IEC 60898-1 noktaları, seçicilik cihazı, In seçimi', () => {
  const cp = mcbCurvePoints('C');
  assert.deepEqual(cp.lo[0], [1.13, 3600]);
  assert.deepEqual(cp.hi[0], [1.45, 3600]);
  assert.deepEqual([cp.lo[2][0], cp.hi[2][0]], [5, 10]);
  assert.deepEqual(mcbCurvePoints('B').hi[2], [5, 0.1]);
  const st = loadGeneric();
  const d = deviceFromRecord(st.get('gen-mcb-1p-c-6ka'), 20);
  assert.deepEqual(d, { kind: 'MCB', curve: 'C', In: 20, catalogId: 'gen-mcb-1p-c-6ka' });
  assert.equal(band(d).magHi, 200); // selectivity.js ile uyumlu
  const m = deviceFromRecord(st.get('gen-mccb-250-3p-tm-36ka'));
  assert.deepEqual([m.kind, m.In, m.Ii], ['MCCB', 200, 2000]);
  assert.equal(deviceFromRecord(st.get('gen-rccb-2p-typea')), null);
  assert.equal(pickIn(st.get('gen-mcb-1p-c-6ka'), 18), 20);
  assert.equal(pickIn(st.get('gen-mcb-1p-c-6ka'), 100), 63);
  assert.equal(pickIn(st.get('gen-mcb-1p-c-6ka'), null), 6);
});

test('akıllı nesneler: trafo → kaynak, kablo → devre/besleme, cihaz → devre/ana şalter; IEC 60909 zinciri katalog değerleriyle', () => {
  const st = loadGeneric();
  const src = { SkQ: '', Sr: '', uk: '', Pk: '', Ur: 400, c: 1.1 };
  const ch = applyTransformer(src, st.get('gen-trafo-oil-630kva'));
  assert.deepEqual([src.Sr, src.uk, src.Pk, src.P0, src.catalogId], [630, 4, 6.5, 0.6, 'gen-trafo-oil-630kva']);
  assert.ok(ch.some((c) => c.field === 'Sr' && c.from === '' && c.to === 630));
  assert.deepEqual(applyTransformer(src, st.get('gen-trafo-oil-630kva')), []); // ikinci kez: değişiklik yok
  assert.equal(transformerFromRecord(st.get('gen-mcb-1p-c-6ka')), null);
  assert.throws(() => applyTransformer(src, st.get('gen-cable-nyy-16')), /trafo/);

  const pn = examplePanel();
  const c = pn.circuits[0]; // L1 aydınlatma, In 0 (otomatik)
  applyCable(c, st.get('gen-cable-nym-2p5'));
  assert.deepEqual([c.S, c.mat, c.cable, c.cableCatalogId], [2.5, 'Cu', 'NYM 3x2,5', 'gen-cable-nym-2p5']);
  const m3 = pn.circuits[3]; // 3F motor
  applyCable(m3, st.get('gen-cable-nyy-6'));
  assert.equal(m3.cable, 'NYY 5x6');
  assert.equal(cableFromRecord(st.get('gen-cable-nayy-50'), { phase: '3F' }).name, 'NAYY 4x50'); // yalnız 4 damar var
  applyDevice(c, st.get('gen-mcb-1p-c-6ka'));
  assert.deepEqual([c.curve, c.In, c.catalogId, c.Icn], ['C', 0, 'gen-mcb-1p-c-6ka', 6]); // otomatik In korunur
  applyDevice(c, st.get('gen-mcb-1p-c-6ka'), { In: 18 });
  assert.equal(c.In, 20);
  applyDevice(c, st.get('gen-rccb-2p-typeac'));
  assert.deepEqual([c.rcd, c.rcdIdn, c.rcdType, c.rcdCatalogId, c.catalogId], [true, 30, 'AC', 'gen-rccb-2p-typeac', 'gen-mcb-1p-c-6ka']);
  assert.throws(() => applyDevice(c, st.get('gen-cable-nym-2p5')), /koruma/);

  applyMainDevice(pn, st.get('gen-mccb-100-3p-tm-36ka'), { In: 63 });
  assert.deepEqual([pn.mainKind, pn.mainIn, pn.mainIi, pn.mainCatalogId], ['MCCB', 63, 630, 'gen-mccb-100-3p-tm-36ka']);
  applyCable(pn.feeder, st.get('gen-cable-nyy-25'), { phase: '3F' });
  assert.equal(pn.feeder.cable, 'NYY 5x25');
  assert.throws(() => applyMainDevice(pn, st.get('gen-rccb-4p-typea')), /ana şalter/);

  // kaynak katalogdan → IEC 60909 kısa devre zinciri hesaplanır
  const res = computeProject([pn], src);
  assert.ok(res.scSource && res.scSource.bus.Ik3 > 15000 && res.scSource.bus.Ik3 < 25000, String(res.scSource?.bus.Ik3));
  assert.equal(res.get(pn.name).main, 63);
});

test('syncProject: katalog değişince başvurular güncellenir, eksik kimlikler raporlanır; referencedIds', () => {
  const st = loadGeneric();
  const pn = examplePanel();
  const P = { list: [pn], source: { Sr: 400, uk: 4, Pk: 4.6, catalogId: 'gen-trafo-oil-400kva' } };
  pn.circuits[0].catalogId = 'gen-mcb-1p-b-6ka';
  pn.circuits[1].cableCatalogId = 'gen-cable-nym-4';
  pn.circuits[2].catalogId = 'yok-boyle-bir-kayit';
  pn.feeder.cableCatalogId = 'gen-cable-nyy-35';
  pn.mainCatalogId = 'gen-mcb-3p-c-10ka';
  const r = syncProject(P, (id) => st.get(id));
  assert.deepEqual(r.missing.map((m) => m.id), ['yok-boyle-bir-kayit']);
  assert.ok(r.changes.some((c) => c.field === 'P0'));
  assert.equal(pn.circuits[1].S, 4);
  assert.equal(pn.feeder.cable, 'NYY 5x35');
  assert.equal(pn.mainKind, 'MCB');
  assert.equal(pn.mainCurve, 'C');
  assert.deepEqual(syncProject(P, (id) => st.get(id)).changes, []);
  // kullanıcı kaydı jeneriği gölgeler: trafo uk değişti → kaynak güncellenir
  st.put('project', { ...structuredClone(st.get('gen-trafo-oil-400kva')), electrical: { ...st.get('gen-trafo-oil-400kva').electrical, uk_pct: 4.5 } });
  const r2 = syncProject(P, (id) => st.get(id));
  assert.deepEqual(r2.changes.map((c) => [c.field, c.to]), [['uk', 4.5]]);
  const ids = referencedIds(P, [{ catalogId: 'gen-spd-x' }, {}]);
  assert.deepEqual(ids.sort(), ['gen-cable-nym-4', 'gen-cable-nyy-35', 'gen-mcb-1p-b-6ka', 'gen-mcb-3p-c-10ka', 'gen-spd-x', 'gen-trafo-oil-400kva', 'yok-boyle-bir-kayit'].sort());
});

test('muhafaza ölçüleri ve kayıp tablosu', () => {
  const enc = normalizeRecord({ id: 'e', kind: 'ENCLOSURE', description: 'kurgusal pano', mech: { W: 600, H: 1800, D: 400 } });
  assert.deepEqual(enclosureFromRecord(enc), { W: 0.6, H: 1.8, D: 0.4 });
  assert.equal(enclosureFromRecord(mcb()), null);
  assert.equal(poleLossOf(normalizeRecord(mcb({ losses: { Pv_W_per_pole_at_In: 2.2 } })), 16), 2.2);
  assert.equal(poleLossOf(normalizeRecord(mcb()), 16), null);
});

test('kütüphane deposu: bellek ve IndexedDB yokken bellek', async () => {
  const lib = memoryLibrary();
  assert.equal(await lib.load(), null);
  const pkg = makePackage([normalizeRecord(mcb())]);
  await lib.save(pkg);
  pkg.items[0].id = 'degisti';
  assert.equal((await lib.load()).items[0].id, 'u-mcb');
  assert.equal(idbLibrary(null).kind, 'memory');
});
