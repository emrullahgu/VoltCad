// Cihaz seçimi (E12), şema ERC matrisi (E13) ve revizyon (E14) — saf mantık testleri.
// Örnek veriler jenerik / kurgusaldır (data/catalog/generic, tests/schemnet-fixture.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { CatalogStore, functionQuery, breakingCapacity, validateRecord, normalizeRecord, RECORD_SCHEMA, recordSummary } from '../src/catalog.js';
import {
  selectDevices, rankCandidates, normalizeRequirement, parseCoilVoltage, parseRequirementText, requirementFromDevice, requirementFromCircuit, failStats, requirementText,
} from '../src/devselect.js';
import { buildDevices, collectFunctions } from '../src/devices.js';
import { makeProject, INS, LN, POTDEF } from './schemnet-fixture.js';
import {
  schemModel, ercFindings, ercMatrix, ercCell, ercPairKey, parsePinType, parsePinTypeAttr, pinTypes, normalizeErcOverrides, ERC_PACK, ERC_TYPES, ERC_CODES,
  SCHEMNET_PACK,
} from '../src/schemrules.js';
import { evaluate } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { frameEntities, titleBlocksOf, revFieldCode, REV_ROW_BLOCK, REV_HEAD_BLOCK, TB_H, REV_ROW_H, REV_CURRENT_CODE } from '../src/titleblock.js';
import { compareDocs, docFromNative } from '../src/compare.js';
import {
  makeRevision, planRevision, buildRevisionPdf, revisionCustomProps, nextRevIndex, checkRevIndex, changeRows, normalizeRevState, revisionChangeRows, occupiedSlots,
} from '../src/revisions.js';
import { commitAcross } from '../src/multicommit.js';
import { evaluateTemplate } from '../src/fields.js';

const GEN_DIR = 'data/catalog/generic';
function genericStore() {
  const st = new CatalogStore();
  for (const f of fs.readdirSync(GEN_DIR).filter((x) => x.endsWith('.json'))) {
    const r = st.load('generic', JSON.parse(fs.readFileSync(`${GEN_DIR}/${f}`, 'utf8')));
    assert.deepEqual(r.errors, [], f);
  }
  return st;
}

// ================================================================ E12 cihaz seçimi

test('CIHAZSEC: 3 kutuplu 16 A işlev için yalnız uygun katalog kayıtları listelenir', () => {
  const st = genericStore();
  const r = selectDevices(st.entries(), { poles: 3, In: 16 });
  assert.ok(r.results.length >= 3);
  for (const x of r.results) {
    assert.equal(x.rec.electrical.poles, 3, x.rec.id);
    assert.ok(x.rec.electrical.In.includes(16), x.rec.id);
    assert.equal(x.In, 16);
    assert.ok(x.ok);
  }
  // 1 kutuplu MCB, 4 kutuplu RCCB, kablolar ve trafolar listede yok
  const ids = r.results.map((x) => x.rec.id);
  assert.ok(ids.includes('gen-mcb-3p-c-6ka'));
  assert.ok(!ids.includes('gen-mcb-1p-c-6ka'));
  assert.ok(!ids.some((id) => /rccb|kablo|trafo|nyy/i.test(id)));
  // süzgeç tek başına da aynı sonucu verir; strict:false elenenleri nedenleriyle döndürür
  assert.deepEqual(st.select({ poles: 3, In: 16 }).map((x) => x.rec.id).sort(), [...ids].sort());
  const all = functionQuery(st.entries(), { poles: 3, In: 16, kind: 'MCB' }, { strict: false });
  const one = all.find((x) => x.rec.id === 'gen-mcb-1p-c-6ka');
  assert.equal(one.ok, false);
  assert.deepEqual(one.fails.map((c) => c.key), ['poles']);
});

test('CIHAZSEC: kesme kapasitesi, yük akımı ve sıralama', () => {
  const st = genericStore();
  const r = selectDevices(st.entries(), { kind: 'MCB', poles: 3, Ib: 14, Ik_kA: 8, curve: 'C' });
  assert.deepEqual(r.results.map((x) => x.rec.id), ['gen-mcb-3p-c-10ka']); // 6 kA eleniyor
  assert.equal(r.results[0].In, 16); // Ib 14 A → en küçük uygun In
  assert.ok(r.rejected.some((x) => x.rec.id === 'gen-mcb-3p-c-6ka' && x.fails.some((c) => c.key === 'Ik')));
  assert.deepEqual(failStats(r.rejected).map((x) => x.key).sort(), ['Ik', 'curve', 'poles']);
  // 6 kA yeterliyse 6 kA önde (gereğinden büyük kesme kapasitesi geride), MCCB en sonda
  const r2 = selectDevices(st.entries(), { poles: 3, In: 16, Ik_kA: 6 });
  assert.match(r2.results[0].rec.id, /6ka$/);
  assert.equal(r2.results.at(-1).rec.id, 'gen-mccb-100-3p-tm-36ka');
  assert.ok(r2.results.at(-1).reasons.some((s) => /kesme kapasitesi 36 kA/.test(s)));
  assert.equal(breakingCapacity(st.get('gen-mcb-1p-c-6ka')), 6);
  assert.equal(breakingCapacity(st.get('gen-mccb-100-3p-tm-36ka')), 36);
  // proje katmanı aynı puanda önde
  const c = structuredClone(st.get('gen-mcb-3p-c-6ka'));
  c.id = 'prj-mcb'; c.source = { type: 'user' };
  st.put('project', c);
  const r3 = selectDevices(st.entries(), { poles: 3, In: 16, Ik_kA: 6, curve: 'C' });
  assert.equal(r3.results[0].rec.id, 'prj-mcb');
  // bilinmeyen kesme kapasitesi doğrulanmamış sayılır
  const fq = functionQuery([normalizeRecord({ id: 'x', kind: 'MCB', electrical: { In: [16], poles: 3 } })], { Ik_kA: 3 }, { strict: false });
  assert.match(fq[0].fails[0].text, /bilinmiyor/);
});

test('CIHAZSEC: kontaktör — bobin gerilimi, akım türü ve yardımcı kontaklar', () => {
  const st = genericStore();
  const r = selectDevices(st.entries(), { role: 'contactor', poles: 3, Ib: 11, Uc: 24, UcType: 'DC', NO: 1, NC: 1 });
  assert.ok(r.results.length > 0);
  for (const x of r.results) {
    const el = x.rec.electrical;
    assert.equal(x.rec.kind, 'CONTACTOR');
    assert.deepEqual(el.Uc_V, [24]); assert.equal(el.UcType, 'DC');
    assert.ok(el.auxNC >= 1 && el.auxNO >= 1);
  }
  assert.equal(r.results[0].In, 18); // 9/12 A çerçevelerde NC yok
  assert.match(recordSummary(r.results[0].rec), /bobin 24 V DC, 1NO\+1NC/);
  // AC/DC bobinli kayıt iki türe de uyar; şema alanları kayıt şemasında
  const ac = normalizeRecord({ id: 'u-k', kind: 'CONTACTOR', electrical: { In: '25', poles: 3, Uc_V: '24;230', UcType: 'ac/dc', auxNO: '2', auxNC: 0 }, source: { type: 'user' } });
  assert.deepEqual(ac.electrical.Uc_V, [24, 230]);
  assert.equal(ac.electrical.UcType, 'ACDC');
  assert.equal(ac.electrical.auxNO, 2);
  assert.ok(validateRecord(ac).ok);
  assert.equal(functionQuery([ac], { Uc: 230, UcType: 'DC' }).length, 1);
  assert.ok(RECORD_SCHEMA.properties.electrical.properties.Uc_V);
  assert.deepEqual(JSON.parse(fs.readFileSync('data/catalog/catalog-record-1.schema.json', 'utf8')), JSON.parse(JSON.stringify(RECORD_SCHEMA)));
});

test('CIHAZSEC: gereksinim metni, bobin gerilimi ve normalleştirme', () => {
  assert.deepEqual(parseCoilVoltage('24 V DC'), { Uc: 24, UcType: 'DC' });
  assert.deepEqual(parseCoilVoltage('230V~'), { Uc: 230, UcType: 'AC' });
  assert.deepEqual(parseCoilVoltage('110 V AC/DC'), { Uc: 110, UcType: 'ACDC' });
  assert.equal(parseCoilVoltage('yok'), null);
  assert.deepEqual(parseRequirementText('3p c16 6ka'), { In: 16, Ik_kA: 6, poles: 3, curve: 'C' });
  const k = parseRequirementText('Kontaktör 3P ib=20 24VDC 1no 1nc');
  assert.deepEqual(k.kind, ['CONTACTOR']);
  assert.equal(k.Ib, 20); assert.equal(k.Uc, 24); assert.equal(k.UcType, 'DC'); assert.equal(k.NO, 1); assert.equal(k.NC, 1);
  const r = parseRequirementText('kak 4p 40a 30ma tip a');
  assert.deepEqual(r.kind, ['RCD', 'RCBO']); assert.equal(r.IdN, 30); assert.equal(r.rcdType, 'A');
  assert.deepEqual(normalizeRequirement({ poles: '9', In: 'abc', kind: ['mcb', 'YOK'] }), { kind: ['MCB'] });
  assert.match(requirementText({ poles: 3, In: 16 }), /3P, In 16 A/);
  assert.ok(rankCandidates([], {}).length === 0);
});

test('CIHAZSEC: gereksinim şema cihazından ve pano devresinden türetilir', () => {
  const p1 = [
    INS('VC_BOBIN', 40, 185, { DT: '-K1', KONTAKLAR: '3P+1NO+1NC', UC: '24VDC', IB: '11' }),
    INS('VC_KONTAK_GUC', 100, 210, { DT: '-K1' }), INS('VC_KONTAK_GUC', 120, 210, { DT: '-K1' }), INS('VC_KONTAK_GUC', 140, 210, { DT: '-K1' }),
    INS('VC_KONTAK_NO', 160, 210, { DT: '-K1' }), INS('VC_KONTAK_NO', 180, 210, { DT: '-K1' }),
  ];
  const { doc } = makeProject(p1, []);
  const { devices } = buildDevices(collectFunctions(doc, doc.vcRefdes));
  const dev = devices.find((d) => d.dt === '-K1' || /K1/.test(d.full || ''));
  const r = requirementFromDevice(dev);
  assert.deepEqual(r.req.kind, ['CONTACTOR']);
  assert.equal(r.req.poles, 3);
  assert.equal(r.req.NO, 2); // çizilen 2 NO > kapasite 1
  assert.equal(r.req.NC, 1);
  assert.equal(r.req.Uc, 24); assert.equal(r.req.UcType, 'DC'); assert.equal(r.req.Ib, 11);
  assert.equal(r.target.kind, 'coil');
  const st = genericStore();
  assert.equal(selectDevices(st.entries(), r.req).results.length, 0); // 2 NO'lu jenerik kontaktör yok
  const c = requirementFromCircuit({ phase: '3F', In: 16, curve: 'C', rcd: false }, { Ik_kA: 6 });
  assert.deepEqual(c.req, { kind: ['MCB'], In: 16, Ik_kA: 6, poles: 3, curve: 'C' });
  const c1 = requirementFromCircuit({ phase: 'L1', In: 10, rcd: true });
  assert.deepEqual(c1.req.poles, [1, 2]);
  assert.ok(selectDevices(st.entries(), c1.req).results.every((x) => [1, 2].includes(x.rec.electrical.poles)));
  assert.equal(requirementFromDevice(null).req, null);
});

// ================================================================ E13 ERC

const shortedOutputs = () => [
  INS('VC_KONTAK_NO', 40, 200, { DT: '-A1', UCTUR: 'CIKIS' }),
  INS('VC_KONTAK_NO', 80, 200, { DT: '-A2', UCTUR: '3=PASIF 4=OUT' }),
  LN(40, 195, 40, 180), LN(40, 180, 80, 180), LN(80, 180, 80, 195),
];

test('ERC: iki çıkışın kısa devre edildiği şemada ERC.CIKISCIKIS hatası', () => {
  const { doc } = makeProject(shortedOutputs(), []);
  const M = schemModel(doc);
  const T = pinTypes(M.sn, ercMatrix(doc));
  assert.deepEqual(M.sn.pins.map((n) => `${n.ref}:${T.get(n)}`).sort(), ['-A1:3:OUT', '-A1:4:OUT', '-A2:3:PAS', '-A2:4:OUT']);
  const f = ercFindings(M.sn, ercMatrix(doc));
  assert.equal(f.length, 1);
  assert.equal(f[0].code, 'ERC.CIKISCIKIS');
  assert.equal(f[0].severity, 'error');
  assert.match(f[0].message, /-A1:4.*↔.*-A2:4/);
  // kural motoru üzerinden (paket "erc")
  const ev = evaluate({ doc }, { packList: [ERC_PACK, SCHEMNET_PACK] });
  const hit = ev.findings.filter((x) => x.code === 'ERC.CIKISCIKIS');
  assert.equal(hit.length, 1);
  assert.equal(hit[0].pack, 'erc');
  assert.equal(hit[0].refs.ents.length, 2);
  assert.deepEqual(ev.errors, []);
  // bağlantı kesilince bulgu kalmaz
  const { doc: d2 } = makeProject(shortedOutputs().slice(0, 3), []);
  assert.deepEqual(ercFindings(schemModel(d2).sn, ercMatrix(d2)).filter((x) => x.code === 'ERC.CIKISCIKIS'), []);
});

test('ERC: varsayılan şemada gürültü yok; sürücüler, besleme ve bağlantısız uç', () => {
  const { doc } = makeProject();
  assert.deepEqual(ercFindings(schemModel(doc).sn, ercMatrix(doc)), []);
  // iki frekans dönüştürücünün çıkışları birbirine bağlı → BESLEMEBESLEME; girişi beslenmiyor → BESLEMESIZ (bilgi)
  const p = [INS('VC_FREKANS_DONUSTURUCU', 40, 200, { DT: '-T1' }), INS('VC_FREKANS_DONUSTURUCU', 100, 200, { DT: '-T2' }), LN(36, 195, 36, 170), LN(36, 170, 96, 170), LN(96, 170, 96, 195)];
  const { doc: d2 } = makeProject(p, []);
  const f2 = ercFindings(schemModel(d2).sn, ercMatrix(d2));
  assert.ok(f2.some((x) => x.code === 'ERC.BESLEMEBESLEME' && x.severity === 'error'));
  assert.ok(f2.some((x) => x.code === 'ERC.BESLEMESIZ' && x.severity === 'info'));
  // potansiyel tanım noktası besleme girişini besler
  const p3 = [POTDEF(36, 230, 'L1'), LN(36, 230, 36, 205), INS('VC_FREKANS_DONUSTURUCU', 40, 200, { DT: '-T1' })];
  const { doc: d3 } = makeProject(p3, []);
  assert.ok(!ercFindings(schemModel(d3).sn, ercMatrix(d3)).some((x) => x.code === 'ERC.BESLEMESIZ' && /-T1:L1/.test(x.message)));
  // giriş yalnız pasif uca bağlı → SURUCUSUZ; bağlantısız uç tele bağlı → BAGSIZUC
  const p4 = [INS('VC_KONTAK_NO', 40, 200, { DT: '-A1', UCTUR: 'GIRIS' }), INS('VC_KONTAK_NO', 80, 200, { DT: '-S1' }), LN(40, 195, 80, 195), INS('VC_LAMBA', 140, 200, { DT: '-H1', UCTUR: 'X1=NC' }), LN(140, 205, 140, 230)];
  const { doc: d4 } = makeProject(p4, []);
  const f4 = ercFindings(schemModel(d4).sn, ercMatrix(d4));
  assert.ok(f4.some((x) => x.code === 'ERC.SURUCUSUZ'));
  assert.ok(f4.some((x) => x.code === 'ERC.BAGSIZUC' && /-H1:X1/.test(x.message)));
});

test('ERC: matris düzenlenebilir (proje değişikliği), blok eşlemesi ve uç tipi yazımları', () => {
  assert.equal(ercPairKey('PWROUT', 'OUT'), 'OUT|PWROUT');
  assert.equal(parsePinType('Çıkış'), 'OUT');
  assert.equal(parsePinType('besgir'), 'PWRIN');
  assert.equal(parsePinType('xyz'), null);
  assert.deepEqual(parsePinTypeAttr('A1:GIRIS *=PAS', ['A1', 'A2']), ['IN', 'PAS']);
  assert.deepEqual(parsePinTypeAttr('OUT-IN', ['1', '2', '3']), ['OUT', 'IN', null]);
  assert.equal(ERC_TYPES.length, 10);
  assert.ok(ERC_CODES['ERC.CIKISCIKIS']);
  // varsayılan JSON'daki tüm hücre anahtarları kanonik ve kodları tanımlı
  const raw = JSON.parse(fs.readFileSync('src/rules/erc-matrix.json', 'utf8'));
  for (const [k, v] of Object.entries(raw.matrix)) { const [a, b] = k.split('|'); assert.equal(ercPairKey(a, b), k); assert.ok(ERC_CODES[v.code], v.code); }
  // OUT|OUT hücresi uyarıya indirilir
  const { doc } = makeProject(shortedOutputs(), []);
  doc.vcErc = { matrix: { 'OUT|OUT': 'warning', 'IN|PAS': 'error', bozuk: 'error', 'OUT|IN': 'yok' } };
  const M = ercMatrix(doc);
  assert.equal(ercCell(M, 'OUT', 'OUT').level, 'warning');
  assert.equal(ercCell(M, 'PAS', 'IN').code, 'ERC.UYUMSUZ');
  assert.deepEqual(normalizeErcOverrides(doc.vcErc).matrix, { 'OUT|OUT': 'warning', 'IN|PAS': 'error' });
  assert.equal(ercFindings(schemModel(doc).sn, M)[0].severity, 'warning');
  doc.vcErc = { matrix: { 'OUT|OUT': 'ok' } };
  assert.deepEqual(ercFindings(schemModel(doc).sn, ercMatrix(doc)), []);
  // blok eşlemesi: UCTUR'suz eklemeler blok adına göre çıkış
  const p = [INS('VC_KONTAK_NO', 40, 200, { DT: '-A1' }), INS('VC_KONTAK_NO', 80, 200, { DT: '-A2' }), LN(40, 195, 80, 195)];
  const { doc: d2 } = makeProject(p, []);
  d2.vcErc = { blocks: { VC_KONTAK_NO: { 4: 'CIKIS', '*': 'PAS' } } };
  assert.equal(ercFindings(schemModel(d2).sn, ercMatrix(d2))[0].code, 'ERC.CIKISCIKIS');
});

// ================================================================ E14 revizyon

function revDoc() {
  const doc = new CadDocument();
  doc.addEntities('ilk', [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } },
    { type: 'CIRCLE', layer: '0', center: { x: 50, y: 50, z: 0 }, radius: 5 },
  ]);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: frameEntities(doc, 420, 297, { PROJE: 'Deneme', REV: '0' }) });
  doc.layouts.push({ name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  doc.undoStack.length = 0;
  const base = docFromNative(structuredClone(doc.toNative({})), 'Sürüm 1');
  const cid = [...doc.items.entries()].find(([, it]) => it.e.type === 'CIRCLE')[0];
  const c0 = doc.items.get(cid).e;
  doc.commit('değiştir', [{ id: cid, before: structuredClone(c0), after: { ...structuredClone(c0), radius: 8 } }]);
  doc.addEntities('ekle', [{ type: 'LINE', layer: 'E-YENI', startPoint: { x: 100, y: 0, z: 0 }, endPoint: { x: 120, y: 0, z: 0 } }]);
  return { doc, base };
}
function pdfText(bytes) {
  const s = Buffer.from(bytes).toString('latin1');
  let txt = '';
  const re = /stream\r?\n([\s\S]*?)endstream/g;
  let m;
  while ((m = re.exec(s))) { try { txt += zlib.inflateSync(Buffer.from(m[1], 'latin1')).toString('latin1'); } catch { txt += m[1]; } }
  return txt;
}

test('REVIZYON: tamamlanınca antette yeni satır ve fark listesi PDF\'te', async () => {
  const { doc, base } = revDoc();
  const res = compareDocs(doc, base);
  const r = makeRevision({ res, base: { id: 'v1', name: 'Sürüm 1', t: 1 }, rev: '1', desc: 'Kablo güzergahi', by: 'EK', checked: 'AB', date: '12.12.2026' });
  r.seq = 1;
  assert.equal(r.changes.length, 3); // eklendi + değişti + katman
  assert.deepEqual(r.changes.map((c) => c.kind), ['added', 'modified', 'added']);
  let id = 5000;
  const plan = planRevision(doc, r, { items: res.items, newId: () => ++id });
  assert.equal(plan.clouds, 2);
  assert.deepEqual(plan.rows, [{ sheet: 'P1', slot: 1 }]); // P2'de antet yok
  commitAcross(doc, plan.per, 'REVIZYON 1', {});
  const pd = doc.paperDoc(doc.layouts[0]);
  const tb = titleBlocksOf(pd);
  assert.equal(tb.heads.length, 1);
  assert.equal(tb.rows.length, 1);
  const row = tb.rows[0].e;
  assert.equal(row.name, REV_ROW_BLOCK);
  // satır antetin üstünde (başlık satırının üstü), antet genişliğinde
  const ant = tb.antets[0].e;
  assert.ok(Math.abs(row.insertionPoint.y - (ant.insertionPoint.y + TB_H + REV_ROW_H)) < 1e-9);
  assert.equal(row.insertionPoint.x, ant.insertionPoint.x);
  const att = Object.fromEntries(row.attribs.map((a) => [a.tag, a]));
  assert.equal(att.REV_NO.text, '1');
  assert.equal(att.REV_ACIKLAMA.text, 'Kablo güzergahi');
  assert.equal(att.REV_TARIH._fld, revFieldCode(1, 'REV_TARIH'));
  // alan değerleri özel özelliklerden gelir
  const props = revisionCustomProps(r);
  assert.equal(props.Revizyon, '1');
  assert.equal(evaluateTemplate(att.REV_HAZIRLAYAN._fld, { custom: props }).text, 'EK');
  // antet REV özniteliği alan oldu
  const rev = ant.attribs.find((a) => a.tag === 'REV');
  assert.equal(rev.text, '1'); assert.equal(rev._fld, REV_CURRENT_CODE);
  // bulutlar model alanında REVİZYON katmanında; tek geri alma adımı
  const clouds = [...doc.items.values()].filter((it) => it.e.layer === 'REVİZYON');
  assert.equal(clouds.length, 2);
  assert.ok(clouds.every((it) => it.e._revId === r.id));
  doc.undo();
  assert.equal(titleBlocksOf(pd).rows.length, 0);
  assert.equal([...doc.items.values()].filter((it) => it.e.layer === 'REVİZYON').length, 0);
  doc.redo();
  assert.equal(titleBlocksOf(pd).rows.length, 1);
  // PDF: değişiklik listesi satırları
  const bytes = await buildRevisionPdf(r, { history: [r], project: 'Deneme' });
  assert.equal(Buffer.from(bytes.slice(0, 5)).toString('latin1'), '%PDF-');
  const txt = pdfText(bytes);
  for (const s of ['(Revizyon 1', '(LINE)', '(E-YENI)', '(CIRCLE)', '(110; 0)', '(50; 50)', '(Katman E-YENI)', '(EK)']) assert.ok(txt.includes(s), s);
  // ikinci revizyon bir üst satıra
  const r2 = makeRevision({ rev: nextRevIndex([r]), desc: 'İkinci' });
  r2.seq = 2;
  const p2 = planRevision(doc, r2, { newId: () => ++id });
  assert.deepEqual(p2.rows, [{ sheet: 'P1', slot: 2 }]);
  assert.equal(p2.per.get(pd).filter((c) => c.before == null).length, 1); // başlık yeniden eklenmez
  commitAcross(doc, p2.per, 'REVIZYON 2', {});
  assert.deepEqual(occupiedSlots(titleBlocksOf(pd).antets[0].e, titleBlocksOf(pd)), { head: true, maxSlot: 2 });
  assert.equal(titleBlocksOf(pd).rows.find((x) => x.e.attribs[0].text === '2').e.attribs[0]._fld, '%<OZEL:Rev2.No>%');
});

test('REVIZYON: indeks, kayıt doğrulama, değişiklik kaynağı ve sınır durumları', () => {
  assert.equal(nextRevIndex([], '0'), '1');
  assert.equal(nextRevIndex([{ rev: 'A' }]), 'B');
  assert.equal(nextRevIndex([{ rev: 'Z' }]), 'AA');
  assert.equal(nextRevIndex([{ rev: 'R09' }]), 'R10');
  assert.equal(nextRevIndex([], ''), '1');
  assert.equal(nextRevIndex([], '', 'alpha'), 'A');
  assert.throws(() => checkRevIndex(''), /boş/);
  assert.throws(() => checkRevIndex('%<X>%'), /olamaz/);
  const { doc, base } = revDoc();
  const res = compareDocs(doc, base);
  const r = makeRevision({ res, rev: 'B', desc: 'x' });
  const st = normalizeRevState({ list: [r, { rev: '' }, null], scheme: 'alpha' });
  assert.equal(st.list.length, 1);
  assert.equal(st.list[0].seq, 1);
  assert.equal(st.scheme, 'alpha');
  assert.deepEqual(normalizeRevState(JSON.parse(JSON.stringify(st))).list[0].changes, r.changes);
  const rows = revisionChangeRows(st.list);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].rev, 'B');
  assert.deepEqual(changeRows(null), []);
  // taban sürüm yok: yalnız antet satırı; seçili pafta antetsizse atlanır
  const plan = planRevision(doc, makeRevision({ rev: '1' }), { sheets: ['P2'], newId: () => 1 });
  assert.deepEqual(plan.skipped, ['P2']);
  assert.equal(plan.per.size, 0);
});
