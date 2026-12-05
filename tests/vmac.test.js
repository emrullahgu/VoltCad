// Şema makroları (.vmac): biçim, yer tutucular, koşullar, göç, kayıt → yerleştirme eş yapısı, DT çakışmazlığı,
// varyant / değer setleri, jenerik örnekler ve arayüz eklentisi (src/macros.js, src/ext/macros.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { getTag, DT_TAG } from '../src/devtag.js';
import { CREF_TAG, INT_TAG, setAttr } from '../src/devices.js';
import { buildSchemNet } from '../src/schemnet.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import {
  parsePlaceholder, placeholderText, placeholdersIn, replacePlaceholders, substituteValues, evalCond, condHolds, validCond, migrateMacro,
  normalizeMacro, parseVmac, serializeVmac, captureMacro, planPlacement, addBlocks, instantiate, assignDesignations, takenDesignations,
  selectionSignature, instanceSignature, compareSignatures, macroNet, connectionStatus, designationClashes, collectPlaceholders,
  resolveValues, nextVariantKey, loadLibrary, searchLibrary, normalizeStore, macroBBox, VMAC_FORMAT, VMAC_VERSION,
} from '../src/macros.js';
import { makeProject, page1, INS, LN } from './schemnet-fixture.js';
import { GENERIC, sheet } from '../tools/macros-generic.mjs';
import * as X from '../src/ext/macros.js';

const GEN_DIR = new URL('../data/macros/generic/', import.meta.url);
const genericRaw = () => Object.fromEntries(readdirSync(GEN_DIR).filter((f) => f.endsWith('.vmac')).map((f) => [f, readFileSync(new URL(f, GEN_DIR), 'utf8')]));
const genericMacro = (file) => parseVmac(readFileSync(new URL(file, GEN_DIR), 'utf8'));
let NID = 7_000_000;
/** Plan → alan belgesine yaz (arayüzsüz yerleştirme) */
function place(md, sd, m, opt) {
  const plan = planPlacement(md, sd, m, opt);
  addBlocks(sd, plan.missingBlocks);
  sd.commit('yerleştir', plan.inst.entities.map((e) => ({ id: NID++, before: null, after: e, keepUid: true })));
  return plan;
}
/** Boş proje: tek pafta (P1) */
function emptyProject() {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  setSheet(ensureData(doc), 'P1', { pageNo: '1', grid: { cols: 8, rows: 6 } });
  return { doc, pd: doc.paperDoc(doc.layouts[0]) };
}
const fixtureMacro = () => {
  const { doc, pd1 } = makeProject();
  return { doc, pd1, ...captureMacro(doc, pd1, [...pd1.order], { name: 'Kumanda örneği', base: { x: 40, y: 260 }, now: '2026-12-05' }) };
};

test('yer tutucular: ayrıştırma, sıra, değiştirme; değer alanları', () => {
  assert.deepEqual(parsePlaceholder('{=-K?}'), { letters: 'K', slot: '', text: '{=-K?}' });
  assert.deepEqual(parsePlaceholder(' {=-QA?:2} '), { letters: 'QA', slot: '2', text: '{=-QA?:2}' });
  assert.equal(parsePlaceholder('-K1'), null);
  assert.equal(parsePlaceholder('{=-k?}'), null, 'küçük harf sınıf kabul edilmez');
  assert.equal(placeholderText('S', 'B'), '{=-S?:B}');
  assert.deepEqual(placeholdersIn('{=-K?} ve {=-K?:2} ile {=-K?}'), ['{=-K?}', '{=-K?:2}']);
  assert.equal(replacePlaceholders('{=-K?}:13 → {=-H?}', { '{=-K?}': '-K7' }), '-K7:13 → {=-H?}', 'eşlenmeyen olduğu gibi kalır');
  assert.equal(substituteValues('M 3~ {$P} / {$YOK}', { P: '4 kW' }), 'M 3~ 4 kW / {$YOK}');
  const taken = new Set(['-K1', '-K3']);
  const r = assignDesignations(['{=-K?:2}', '{=-K?}', '{=-H?}'], taken);
  assert.deepEqual(r.dtMap, { '{=-H?}': '-H1', '{=-K?}': '-K2', '{=-K?:2}': '-K4' }, 'boş yuva sırayla; dolu numara atlanır');
  assert.ok(taken.has('-K4'));
  const f = assignDesignations(['{=-K?}'], new Set(['-K9']), { fixed: { '{=-K?}': '-K9' } });
  assert.equal(f.dtMap['{=-K?}'], '-K9');
  assert.match(f.warnings[0], /zaten var/);
});

test('koşullar: JSON mantığı (eval yok), Türkçe ondalık, bilinmeyen işlem', () => {
  const v = { ADET: '3', RCD: 'evet', P: '7,5' };
  assert.equal(evalCond({ '>=': [{ var: 'ADET' }, 2] }, v), true);
  assert.equal(evalCond({ '<': [{ var: 'ADET' }, 2] }, v), false);
  assert.equal(evalCond({ '>': [{ var: 'P' }, 7] }, v), true, '"7,5" sayısal');
  assert.equal(evalCond({ '==': [{ var: 'RCD' }, 'EVET'] }, v), true, 'büyük/küçük harf duyarsız');
  assert.equal(evalCond({ and: [{ '==': [1, 1] }, { '!': { '==': [{ var: 'RCD' }, 'hayır'] } }] }, v), true);
  assert.equal(evalCond({ in: [{ var: 'RCD' }, ['evet', 'var']] }, v), true);
  assert.equal(evalCond({ if: [{ var: 'RCD' }, 'A', 'B'] }, v), 'A');
  assert.equal(evalCond({ var: ['YOK', 'vars'] }, v), 'vars');
  assert.throws(() => evalCond({ eval: 'process.exit(1)' }, v), /Bilinmeyen/);
  assert.equal(condHolds({ eval: 'x' }, v), false, 'değerlendirilemeyen koşul yerleşmez');
  assert.equal(condHolds(undefined, v), true);
  assert.equal(validCond({ '>=': [{ var: 'ADET' }, 2] }), true);
  assert.equal(validCond({ '>=': [{ Function: 'x' }, 2] }), false);
  let deep = 1; for (let i = 0; i < 40; i++) deep = { '!': deep };
  assert.equal(validCond(deep), false, 'derinlik sınırı');
});

test('sürüm göçü (taslak v0 → v1), daha yeni sürüm, bozuk dosya ve temizlik', () => {
  const v0 = {
    name: 'Eski taslak', base: [100, 50],
    items: [
      { entity: { type: 'LINE', layer: 'E-KUMANDA', startPoint: { x: 100, y: 50 }, endPoint: { x: 100, y: 40 } } },
      { entity: { type: 'INSERT', name: 'VC_BOBIN', insertionPoint: { x: 100, y: 35 }, xScale: 10, yScale: 10, rotation: 0, attribs: [{ type: 'ATTRIB', tag: 'DT', text: '-K?', startPoint: { x: 103, y: 38 }, textHeight: 1.8 }] }, views: ['a'] },
      { entity: { type: 'INSERT', name: 'VC_KONTAK_NO', insertionPoint: { x: 120, y: 35 }, xScale: 10, yScale: 10, rotation: 0, attribs: [{ type: 'ATTRIB', tag: 'DT', text: '-K?2', startPoint: { x: 123, y: 38 }, textHeight: 1.8 }] } },
    ],
  };
  const m = normalizeMacro(v0);
  assert.equal(m.format, VMAC_FORMAT); assert.equal(m.version, VMAC_VERSION);
  assert.deepEqual(m.entities[0].e.startPoint, { x: 0, y: 0 }, 'taban noktasına göre göreli');
  assert.equal(getTag(m.entities[1].e, DT_TAG), '{=-K?}');
  assert.equal(getTag(m.entities[2].e, DT_TAG), '{=-K?:2}');
  assert.deepEqual(m.variants.map((v) => v.key), ['A']);
  assert.equal(m.entities[1].variants, undefined, 'tek varyantta liste gereksiz');
  assert.deepEqual(collectPlaceholders(m), ['{=-K?}', '{=-K?:2}']);
  // göç girdiyi değiştirmez
  assert.equal(v0.items[0].entity.startPoint.x, 100);
  assert.equal(migrateMacro({ format: VMAC_FORMAT, version: 1, entities: [] }).version, 1);
  assert.throws(() => parseVmac(JSON.stringify({ format: VMAC_FORMAT, version: 99, entities: [] })), /en çok 1/);
  assert.throws(() => parseVmac('{bozuk'), /JSON değil/);
  assert.throws(() => normalizeMacro([]), /Geçersiz/);
  // tehlikeli anahtarlar atılır, geçersiz nesneler süzülür, yinelenen ref yenilenir
  const evil = JSON.parse('{"format":"voltcad-vmac","version":1,"name":"x","entities":[{"ref":"r1","e":{"type":"LINE","__proto__":{"polluted":1},"startPoint":{"x":0,"y":0},"endPoint":{"x":1,"y":0}}},{"ref":"r1","e":{"type":"LINE","startPoint":{"x":0,"y":0},"endPoint":{"x":0,"y":1}}},{"ref":"r9","e":{"type":"bad type"}}]}');
  const n = normalizeMacro(evil);
  assert.equal(n.entities.length, 2);
  assert.notEqual(n.entities[0].ref, n.entities[1].ref);
  assert.equal({}.polluted, undefined);
  assert.equal(Object.prototype.hasOwnProperty.call(n.entities[0].e, '__proto__'), false);
});

test('kayıt: yer tutucular, türetilmiş nesneler, göreli UID, bağlantı noktaları, başvuru ağı', () => {
  const { doc, pd1 } = makeProject();
  // türetilmiş nesneler eklenir: kontak görüntüsü ve CREF özniteliği makroya girmez; tel numarası atılır
  const [imgId] = pd1.addEntities('img', [{ type: 'LINE', layer: 'VC-CAPRAZREF', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 }, _cref: 'img:x' }]);
  const coilId = [...pd1.items].find(([, it]) => it.e.name === 'VC_BOBIN')[0];
  const coil = structuredClone(pd1.items.get(coilId).e); setAttr(coil, CREF_TAG, '/3.4');
  pd1.commit('cref', [{ id: coilId, before: structuredClone(pd1.items.get(coilId).e), after: coil }]);
  const w1 = [...pd1.items].find(([, it]) => it.e.type === 'LINE' && it.e.startPoint.y === 230)[0];
  const lamp = [...pd1.items].find(([, it]) => it.e.name === 'VC_LAMBA');
  const wl = structuredClone(pd1.items.get(w1).e); wl._wire = { no: '17', color: 'BK' }; wl._link = lamp[1].e.uid; // nesneler arası UID başvurusu (örnek alan)
  pd1.commit('tel', [{ id: w1, before: structuredClone(pd1.items.get(w1).e), after: wl }]);
  const ids = [...pd1.order];
  const r = captureMacro(doc, pd1, ids, { name: 'Kumanda', base: { x: 40, y: 260 } });
  const m = r.macro;
  assert.deepEqual(r.dtMap, { '-X1': '{=-X?}', '-S1': '{=-S?}', '-K1': '{=-K?}', '-H1': '{=-H?}' });
  assert.equal(m.entities.length, ids.length - 1, 'kontak görüntüsü alınmadı');
  assert.ok(!m.entities.some((x) => x.e._cref));
  const mc = m.entities.find((x) => x.e.name === 'VC_BOBIN').e;
  assert.equal(getTag(mc, DT_TAG), '{=-K?}'); assert.equal(getTag(mc, CREF_TAG), null, 'CREF türetilmiştir');
  assert.ok(m.entities.every((x) => !x.e.uid && !x.e.handle), 'UID / tutamaç saklanmaz');
  const mw = m.entities.find((x) => x.e._link);
  assert.equal(mw.e._wire.no, undefined, 'tel no atılır'); assert.equal(mw.e._wire.color, 'BK');
  assert.match(mw.e._link, /^\{@r\d+\}$/, 'UID başvurusu göreli');
  assert.deepEqual(m.entities.find((x) => x.e.type === 'LINE' && x.e.startPoint.y === 0 && x.e.startPoint.x === 0).e.endPoint, { x: 0, y: -20, z: 0 }, 'taban noktasına göre');
  // cihazlar: bobin + kontak aynı yer tutucuda
  const k = m.devices.find((d) => d.ph === '{=-K?}');
  assert.equal(k.kind, 'coil'); assert.equal(k.functions.length, 2); assert.equal(k.cap, '3P+1NO');
  // bağlantı noktası: klemens -X1:2 üst ucu boşta
  assert.equal(m.connections.length, 1);
  assert.equal(m.connections[0].pot, 'PE');
  assert.deepEqual(m.potentials, ['L1', 'N']);
  // başvuru ağı = özgün çizimdeki seçimin imzası (eş yapı)
  assert.ok(compareSignatures(m.net.A, selectionSignature(doc, pd1, ids, r.dtMap)).same);
  // dosya gidiş-dönüşü
  const again = parseVmac(serializeVmac(m));
  assert.equal(serializeVmac(again), serializeVmac(m), 'serileştirme kararlı');
  assert.deepEqual(macroNet(again), m.net.A);
  assert.throws(() => captureMacro(doc, pd1, [imgId]), /nesne yok/);
});

test('kaydet → yerleştir: schemnet potansiyelleri özgün şemayla eş yapıda; iki yerleştirmede DT çakışmaz', () => {
  const { doc, pd1, macro, dtMap } = fixtureMacro();
  const ids = [...pd1.order];
  const sig0 = selectionSignature(doc, pd1, ids, dtMap);
  const m = parseVmac(serializeVmac(macro));
  const pd2 = doc.paperDoc(doc.layouts[1]);
  const p1 = place(doc, pd2, m, { at: { x: 200, y: 260 } });
  const p2 = place(doc, pd2, m, { at: { x: 300, y: 260 }, rotation: Math.PI / 2 });
  assert.deepEqual(p1.dtMap, { '{=-H?}': '-H2', '{=-K?}': '-K2', '{=-S?}': '-S2', '{=-X?}': '-X2' }, 'özgün -K1 dolu → -K2');
  assert.deepEqual(p2.dtMap, { '{=-H?}': '-H3', '{=-K?}': '-K3', '{=-S?}': '-S3', '{=-X?}': '-X3' });
  const sn = buildSchemNet(doc);
  for (const p of [p1, p2]) {
    const c = compareSignatures(sig0, instanceSignature(doc, p.inst.instance, p.dtMap, sn));
    assert.ok(c.same, `eş yapı (${c.onlyA.join(' ; ')} ≠ ${c.onlyB.join(' ; ')})`);
  }
  assert.deepEqual(designationClashes(doc), [], 'aynı DT iki cihazda yok');
  // UID'ler benzersiz ve özgünlerden farklı
  const all = [...doc.items.values(), ...doc.paperDoc(doc.layouts[0]).items.values(), ...pd2.items.values()].map((it) => it.e.uid);
  assert.equal(new Set(all).size, all.length);
  // bobin ve kontağı aynı yeni DT'yi paylaşır
  const k2 = [...pd2.items.values()].filter((it) => getTag(it.e, DT_TAG) === '-K2').map((it) => it.e.name).sort();
  assert.deepEqual(k2, ['VC_BOBIN', 'VC_KONTAK_NO']);
});

test('boş projede iki kez yerleştirme: -K1 ve -K2; elle DT ve sabit DT uyarısı', () => {
  const { macro } = fixtureMacro();
  const { doc, pd } = emptyProject();
  const a = place(doc, pd, macro, { at: { x: 50, y: 250 } });
  const b = place(doc, pd, macro, { at: { x: 150, y: 250 } });
  assert.equal(a.dtMap['{=-K?}'], '-K1'); assert.equal(b.dtMap['{=-K?}'], '-K2');
  assert.deepEqual(designationClashes(doc), []);
  const taken = takenDesignations(doc);
  assert.deepEqual([...taken.get('')].sort(), ['-H1', '-H2', '-K1', '-K2', '-S1', '-S2', '-X1', '-X2']);
  const c = planPlacement(doc, pd, macro, { at: { x: 250, y: 250 }, fixed: { '{=-K?}': '-K1' } });
  assert.equal(c.dtMap['{=-K?}'], '-K1'); assert.match(c.warnings.join(), /zaten var/);
  // yapı başına numaralama: farklı yapılı sayfada yeniden -K1
  doc.layouts.push({ name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [] });
  setSheet(doc.vcRefdes, 'P2', { pageNo: '2', fn: '=B2', grid: { cols: 8, rows: 6 } });
  const pd2 = doc.paperDoc(doc.layouts[1]);
  assert.equal(planPlacement(doc, pd2, macro, { at: { x: 250, y: 250 } }).dtMap['{=-K?}'], '-K1', '=B2 yapısında -K1 boş');
  assert.equal(planPlacement(doc, pd, macro, { at: { x: 250, y: 250 } }).dtMap['{=-K?}'], '-K3', 'P1 yapısında sıradaki');
});

test('bağlantı noktası: hedef tel ucuna değen nokta potansiyele katılır; potansiyel eşleme', () => {
  const { macro } = fixtureMacro();
  const { doc, pd } = emptyProject();
  // hedefte PE potansiyeli: PE sembolü + tel; makronun C1 noktası (x 110, y −20 göreli) tel ucuna gelecek
  const at = { x: 50, y: 250 };
  const cx = at.x + macro.connections[0].x, cy = at.y + macro.connections[0].y;
  pd.addEntities('hedef', [INS('VC_PE', cx + 30, cy - 5), LN(cx + 30, cy, cx, cy)]);
  const p = place(doc, pd, macro, { at, potMap: { L1: 'L2' } });
  const st = connectionStatus(doc, pd, p.inst);
  assert.equal(st.length, 1);
  assert.equal(st[0].joined, true); assert.equal(st[0].pot, 'PE');
  const ints = [...pd.items.values()].filter((it) => it.e._vmac === p.inst.instance && getTag(it.e, 'POT') != null).map((it) => getTag(it.e, 'POT'));
  assert.deepEqual(ints, ['L2'], 'POT L1 → L2 eşlendi');
  // eşleme yapılmayan kesinti noktası adı korunur
  assert.ok([...pd.items.values()].some((it) => it.e._vmac === p.inst.instance && getTag(it.e, INT_TAG) === 'N'));
});

test('varyant, değer seti ve koşullu nesneler (jenerik DOL ve priz devresi)', () => {
  const dol = genericMacro('dol-yolverme.vmac');
  assert.deepEqual(dol.variants.map((v) => v.key), ['A', 'B']);
  const { doc, pd } = emptyProject();
  const a = place(doc, pd, dol, { at: { x: 40, y: 250 }, valueSet: '7k5' });
  const texts = [...pd.items.values()].filter((it) => it.e._vmac === a.inst.instance && it.e.type === 'TEXT').map((it) => it.e.text).sort();
  assert.deepEqual(texts, ['15 A', '7,5 kW']);
  const b = place(doc, pd, dol, { at: { x: 200, y: 250 }, variant: 'B', values: { P: '3 kW' } });
  const bEnts = [...pd.items.values()].filter((it) => it.e._vmac === b.inst.instance);
  assert.ok(bEnts.some((it) => it.e.name === 'VC_KONTAKTOR' && getTag(it.e, DT_TAG) === '-Q2'), 'tek hat: aynı yer tutucu, sıradaki numara');
  assert.ok(bEnts.some((it) => it.e.type === 'TEXT' && it.e.text === '3 kW'));
  assert.ok(!bEnts.some((it) => it.e.name === 'VC_BOBIN'), 'B varyantında çok hatlı nesne yok');
  assert.equal(resolveValues(dol, '2k2').P, '2,2 kW');
  assert.equal(resolveValues(dol, null, { P: 'x' }).IN, '8,5 A', 'varsayılan set + elle değer');
  // priz: ADET ve RCD koşulları
  const pr = genericMacro('priz-devresi.vmac');
  const count = (opt) => instantiate(pr, opt).entities.length;
  assert.ok(count({ valueSet: 'genel3' }) > count({ valueSet: 'islak2' }));
  assert.ok(count({ valueSet: 'islak2' }) > count({ valueSet: 'tek' }));
  const names = (opt) => instantiate(pr, opt).entities.filter((e) => e.type === 'INSERT').map((e) => e.name);
  assert.ok(names({ variant: 'B', valueSet: 'islak2' }).includes('VC_KAK'));
  assert.ok(!names({ variant: 'B', valueSet: 'tek' }).includes('VC_KAK'));
  assert.equal(names({ variant: 'B', valueSet: 'genel3' }).filter((n) => n === 'VC_PRIZ_TOPRAKLI').length, 3);
  assert.deepEqual(collectPlaceholders(pr, 'A', resolveValues(pr, 'tek')), ['{=-X?}', '{=-XD?}']);
  assert.equal(nextVariantKey(pr), 'C');
});

test('jenerik örnekler: dosyalar üreticiyle güncel, her biri iki kez çakışmasız ve eş yapıda yerleşir', () => {
  const raw = genericRaw();
  assert.deepEqual(Object.keys(raw).sort(), Object.keys(GENERIC).sort());
  for (const [file, build] of Object.entries(GENERIC)) assert.equal(raw[file].replace(/\r\n/g, '\n'), serializeVmac(build()), `${file} güncel değil — node tools/macros-generic.mjs`);
  const lib = loadLibrary(raw);
  assert.equal(lib.errors.length, 0);
  for (const { macro: m } of lib.items) {
    assert.match(m.source, /kurgusal/);
    assert.ok(m.valueSets.every((s) => /örnek/.test(s.label)), 'değerler örnek olarak işaretli');
    for (const v of m.variants) {
      const { doc, pd } = sheet();
      const p1 = place(doc, pd, m, { at: { x: 30, y: 270 }, variant: v.key });
      const p2 = place(doc, pd, m, { at: { x: 230, y: 270 }, variant: v.key });
      const d1 = Object.values(p1.dtMap), d2 = Object.values(p2.dtMap);
      assert.equal(d1.filter((x) => d2.includes(x)).length, 0, `${m.name}/${v.key}: DT çakışması`);
      assert.deepEqual(designationClashes(doc), []);
      const sn = buildSchemNet(doc);
      for (const p of [p1, p2]) assert.ok(compareSignatures(macroNet(m, { variant: v.key, valueSet: m.defaultValueSet }), instanceSignature(doc, p.inst.instance, p.dtMap, sn), { names: false }).same, `${m.name}/${v.key}`);
    }
  }
  assert.equal(searchLibrary(lib.items, 'yıldız').length, 1);
  assert.equal(searchLibrary(lib.items, 'MOTOR').length, 2, 'kategori araması, büyük/küçük harf duyarsız');
  const dol = lib.items.find((x) => x.macro.name.startsWith('DOL')).macro;
  assert.deepEqual(dol.devices.map((d) => d.ph), ['{=-H?}', '{=-M?}', '{=-Q?}', '{=-S?}', '{=-S?:2}']);
  const bb = macroBBox(dol);
  assert.ok(bb[2] > bb[0] && bb[3] > bb[1]);
});

test('mevcut makroya varyant ekleme: aynı sınıf aynı yer tutucu', () => {
  const { doc, pd1, macro } = fixtureMacro();
  // aynı sayfada tek hat görünüşü: -K1 ve -H1 (farklı semboller)
  const ids = pd1.addEntities('b', [INS('VC_KONTAKTOR', 300, 200, { DT: '-K1' }, { layer: 'E-TEKHAT' }), INS('VC_LAMBA', 320, 200, { DT: '-H1' }, { layer: 'E-TEKHAT' })]);
  const r = captureMacro(doc, pd1, ids, { into: macro, variant: { label: 'Tek hat' }, base: { x: 300, y: 260 } });
  assert.deepEqual(r.macro.variants.map((v) => v.key), ['A', 'B']);
  assert.equal(r.dtMap['-K1'], '{=-K?}'); assert.equal(r.dtMap['-H1'], '{=-H?}');
  assert.equal(r.macro.entities.filter((x) => x.variants?.includes('B')).length, 2);
  assert.ok(r.macro.entities.filter((x) => !x.variants?.includes('B')).every((x) => x.variants?.includes('A')), 'eski nesneler yalnız A');
  assert.equal(instantiate(r.macro, { variant: 'B', dtMap: { '{=-K?}': '-K5' } }).entities.length, 2);
  assert.throws(() => captureMacro(doc, pd1, ids, { into: r.macro, variant: { key: 'A' } }), /zaten var/);
});

test('depo doğrulama ve kütüphane yükleme hataları', () => {
  const s = normalizeStore({ lib: [{ format: VMAC_FORMAT, version: 1, name: 'a', entities: [] }, { version: 42 }], inst: [{ id: 'vm1', name: 'a', dts: { '{=-K?}': '-K1', bozuk: '-X' }, at: [1, 2], n: 3 }, { bozuk: 1 }] });
  assert.equal(s.lib.length, 1); assert.equal(s.inst.length, 1);
  assert.deepEqual(s.inst[0].dts, { '{=-K?}': '-K1' });
  const lib = loadLibrary({ 'a.vmac': '{', 'b.vmac': JSON.stringify({ format: VMAC_FORMAT, version: 1, name: 'B', entities: [] }) });
  assert.equal(lib.items.length, 1); assert.equal(lib.errors.length, 1);
});

// ---------------------------------------------------------------- arayüz eklentisi

const toasts = [];
function host(doc, cur) {
  const sel = new Set();
  const H = { modelDoc: doc, doc: cur, renderer: { request() {} }, toast: (t) => toasts.push(t), editor: { sel, run() {}, selectionChanged() {} }, app: {} };
  setHost(H);
  return H;
}

test('eklenti: komutlar, eylem kaydedicisiyle ad çakışması yok, kalıcılık, XDATA, dosya içe aktarıcı', () => {
  for (const c of ['VMACSAVE', 'SEMAMAKROKAYDET', 'VMACKAYDET', 'VMACINSERT', 'MAKROYERLES', 'SEMAMAKROYERLES', 'VMACLIB', 'MAKROKUTUPHANE', 'SEMAMAKROLAR']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.MAKROKAYDET, undefined, 'MAKROKAYDET eylem kaydedicisine (ACTRECORD) aittir');
  assert.ok(registry.tools.vmacsave && registry.needsSel.has('vmacsave'));
  assert.ok(registry.actions.vmacinsert && registry.tools.vmacplace);
  assert.ok(registry.tabs.some((t) => t.key === 'vmac'));
  assert.ok(registry.fileImporters.vmac);
  const nh = registry.nativeHooks.find((k) => k.key === 'vmac');
  const d = new CadDocument();
  assert.equal(nh.save(d), undefined);
  const xf = registry.xdataFields.find((f) => f.key === 'vmac');
  const e = {}; xf.set(e, 'vmabc'); assert.equal(e._vmac, 'vmabc'); xf.set(e, 'kötü değer!'); assert.equal(e._vmac, 'vmabc');
  assert.equal(xf.get({ _vmac: 'x'.repeat(41) }), '');
});

test('eklenti: yerleştirme tek geri alma adımı; örnek kaydı; .vcad gidiş-dönüşü; proje kütüphanesi', () => {
  const { macro } = fixtureMacro();
  const { doc, pd } = emptyProject();
  const H = host(doc, pd);
  assert.ok(X.genericLibrary(genericRaw()).length === 3);
  const i = X.addToProject(macro, H);
  assert.equal(i, 0);
  assert.equal(X.library(doc).filter((x) => x.source === 'project').length, 1);
  const n0 = pd.items.size;
  const r = X.placeMacro(macro, { at: { x: 60, y: 250 } }, H);
  assert.equal(pd.items.size, n0 + macro.entities.length);
  assert.match(r.text, /-K1/);
  assert.ok(r.check?.same, 'yerleştirme denetimi: eş yapı');
  assert.equal(X.store(doc).inst.length, 1);
  assert.equal(X.instanceIds(r.plan.inst.instance, pd).length, macro.entities.length);
  const r2 = X.placeMacro(macro, { at: { x: 160, y: 250 } }, H);
  assert.equal(r2.plan.dtMap['{=-K?}'], '-K2');
  // .vcad
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  const back = new CadDocument();
  back.loadNative(nat, 'x.vcad');
  assert.equal(back.vcVmac.lib.length, 1); assert.equal(back.vcVmac.inst.length, 2);
  const bpd = back.paperDoc(back.layouts[0]);
  assert.equal([...bpd.items.values()].filter((it) => it.e._vmac === r.plan.inst.instance).length, macro.entities.length);
  assert.equal(takenDesignations(back).get('').has('-K2'), true);
  // geri al: ikinci yerleştirme ve örnek kaydı gider; yinele geri getirir
  pd.undo();
  assert.equal(X.store(doc).inst.length, 1);
  assert.equal(X.instanceIds(r2.plan.inst.instance, pd).length, 0);
  pd.redo();
  assert.equal(X.store(doc).inst.length, 2);
  assert.equal(X.instanceIds(r2.plan.inst.instance, pd).length, macro.entities.length);
  // proje kütüphanesinden silme geri alınabilir
  assert.equal(X.removeFromProject(0, H), true);
  assert.equal(X.store(doc).lib.length, 0);
  doc.undo();
  assert.equal(X.store(doc).lib.length, 1);
  // seçimden kayıt (arayüzsüz)
  H.editor.sel.add(X.instanceIds(r.plan.inst.instance, pd)[0]);
  const c = X.captureSelection({ base: { x: 0, y: 0 } }, H);
  assert.equal(c.macro.entities.length, 1);
  assert.throws(() => X.captureSelection({ ids: [] }, H), /seçin/);
});
