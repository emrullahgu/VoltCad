// Cihaz / işlev modeli (src/devices.js), çapraz referans (src/crossref.js) ve IEC 60617 şema sembolleri (src/symbols.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { SCHEM_SYMBOLS, SYMBOLS, SYMBOL_LAYERS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { deviceClass, collectDevices, checkDevices, getTag, DT_TAG, SYMBOL_CLASS, FN_TAG } from '../src/devtag.js';
import {
  functionKind, parsePins, pinsText, parseCapacity, capacityText, collectFunctions, buildDevices, projectModel, planPinNumbers, pinChanges,
  assignChanges, setAttr, pinWorld, insertMatrix, applyM, auxSeq, powerPole, contactCounts, capacityExcess, pinClashes, FN_KINDS,
  BN_TAG, CREF_TAG, CAP_TAG, INT_TAG, STAR_TAG,
} from '../src/devices.js';
import {
  planCrossref, crossrefFindings, interruptTexts, imageRows, imageEntities, addressOf, normalizeSettings, settingsDiffer, changeCount,
  CROSSREF_PACK, CREF_LAYER, IMG_PREFIX, DEFAULTS,
} from '../src/crossref.js';
import { evaluate, registerPack, unregisterPack } from '../src/rules.js';

// ---------------------------------------------------------------- yardımcılar

const INS = (name, x, y, attrs = {}, extra = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0, ...extra };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
/** 420×297 pafta (ızgara 8 × 6 → sütun 52,5 birim), paftaya doğrudan çizilmiş nesneler */
function addLayout(doc, name, tab, paperEnts = []) {
  const L = { name, tab, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: paperEnts, viewports: [] };
  doc.layouts.push(L);
  return L;
}
const col = (c) => 52.5 * (c - 1) + 20; // c. sütunun içi
function makeProject(p1 = [], p2 = [], model = []) {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  if (model.length) doc.addEntities('ekle', model);
  addLayout(doc, 'P1', 1, p1);
  addLayout(doc, 'P2', 2, p2);
  const d = ensureData(doc);
  setSheet(d, 'P1', { pageNo: '3', fn: '=KUM', grid: { cols: 8, rows: 6 } });
  setSheet(d, 'P2', { pageNo: '4', fn: '=KUM', grid: { cols: 8, rows: 6 } });
  return { doc, pd1: doc.paperDoc(doc.layouts[0]), pd2: doc.paperDoc(doc.layouts[1]) };
}
function applyPer(per) { for (const [d, ch] of per) d.commit('CAPRAZREF', ch); }
const find = (pd, name, dt = null) => [...pd.items.values()].find((it) => it.e.name === name && (dt == null || getTag(it.e, DT_TAG) === dt));

// ---------------------------------------------------------------- semboller

test('şema sembolleri: tür, uç meta verisi, katman ve sınıf kaydı', () => {
  const names = SCHEM_SYMBOLS.map((s) => s.name);
  for (const n of ['VC_BOBIN', 'VC_KONTAK_NO', 'VC_KONTAK_NC', 'VC_KONTAK_CO', 'VC_KONTAK_GUC', 'VC_BUTON_NO', 'VC_BUTON_NC', 'VC_LAMBA', 'VC_MOTOR_SEMA', 'VC_KLEMENS', 'VC_KESINTI', 'VC_PE']) assert.ok(names.includes(n), n);
  for (const s of SCHEM_SYMBOLS) {
    assert.ok(SYMBOLS.includes(s), `${s.name} sembol paletinde`);
    assert.equal(s.cat, 'sema');
    assert.ok(FN_KINDS[s.fn], `${s.name} türü`);
    assert.ok(s.pins.length >= 1);
    for (const p of s.pins) { assert.ok(Math.abs(p.x) <= 0.5 && Math.abs(p.y) <= 0.5, `${s.name}:${p.n} kutu içinde`); assert.ok(['up', 'down', 'left', 'right'].includes(p.dir)); }
    // uçlar sembol çizgilerinin bir ucunda
    const ends = s.ents.filter((e) => e.type === 'LINE').flatMap((e) => [e.startPoint, e.endPoint]);
    for (const p of s.pins) assert.ok(ends.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1e-9), `${s.name}:${p.n} bir çizgi ucunda`);
  }
  assert.equal(SYMBOL_LAYERS.sema, 'E-KUMANDA');
  assert.equal(new Set(SYMBOLS.map((s) => s.name)).size, SYMBOLS.length, 'sembol adları tekil');
  assert.equal(SYMBOL_CLASS.VC_BOBIN, 'KF'); assert.equal(SYMBOL_CLASS.VC_BUTON_NO, 'SF'); assert.equal(SYMBOL_CLASS.VC_LAMBA, 'PF');
  assert.equal(SYMBOL_CLASS.VC_KONTAK_NO, undefined, 'kontak sınıf almaz');
  const doc = new CadDocument();
  assert.equal(ensureSymbolBlock(doc, 'VC_KONTAK_CO').entities.length, 5);
});

test('devtag: yan işlevler cihaz sayılmaz — aynı DT\'li bobin ve kontaklar çakışma değil', () => {
  const coil = INS('VC_BOBIN', 0, 0, { DT: '-K1' });
  const no = INS('VC_KONTAK_NO', 10, 0, { DT: '-K1' });
  const term = INS('VC_KLEMENS', 20, 0, { DT: '-X1' });
  assert.equal(deviceClass(coil), 'K');
  assert.equal(deviceClass(coil, null, 2), 'KF');
  assert.equal(deviceClass(no), null);
  assert.equal(deviceClass(term), null);
  assert.equal(deviceClass({ ...INS('BENIM', 0, 0, { DT: '-K5' }), _fnKind: 'nc' }), null, '_fnKind yan işlevse cihaz değil');
  assert.equal(deviceClass(INS('BENIM', 0, 0, { DT: '-K5' })), 'K', 'tanınmayan blok eski davranış');
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.addEntities('ekle', [coil, no, INS('VC_KONTAK_NC', 30, 0, { DT: '-K1' })]);
  const devs = collectDevices(doc, ensureData(doc));
  assert.equal(devs.length, 1);
  assert.equal(checkDevices(devs).duplicates.length, 0);
});

// ---------------------------------------------------------------- temel yardımcılar

test('uç adları, kapasite metni, ekleme dönüşümü', () => {
  assert.deepEqual(parsePins('13-14'), ['13', '14']);
  assert.deepEqual(parsePins(' 11 12,14 '), ['11', '12', '14']);
  assert.deepEqual(parsePins(''), []);
  assert.equal(pinsText(['A1', 'A2']), 'A1-A2');
  assert.deepEqual(parseCapacity('3P+2NO+1NC'), { power: 3, no: 2, nc: 1, co: 0 });
  assert.deepEqual(parseCapacity('3g 1na 1nk 1dk'), { power: 3, no: 1, nc: 1, co: 1 });
  assert.equal(parseCapacity('iki kontak'), null);
  assert.equal(parseCapacity(''), null);
  assert.equal(capacityText({ power: 3, no: 2, nc: 0, co: 1 }), '3P+2NO+1CO');
  assert.equal(auxSeq(['23', '24']), 2); assert.equal(auxSeq(['A1']), null);
  assert.equal(powerPole(['5', '6']), 3); assert.equal(powerPole(['2', '1']), null);
  const e = INS('VC_BOBIN', 100, 50, {}, { rotation: Math.PI / 2 });
  const [x, y] = applyM(insertMatrix(e), 0, -0.5);
  assert.ok(Math.abs(x - 105) < 1e-9 && Math.abs(y - 50) < 1e-9);
  assert.deepEqual(pinWorld(e, 'A1').map((v) => Math.round(v * 1e9) / 1e9), [95, 50]);
  assert.equal(functionKind(e), 'coil');
  assert.equal(functionKind(INS('BENIM', 0, 0)), null);
  assert.equal(functionKind(INS('BENIM', 0, 0), { BENIM: 'nc' }), 'nc');
  assert.equal(functionKind(INS('VC_KONTAK_NO', 0, 0), { VC_KONTAK_NO: '' }), null, 'eşleme "" → işlev değil');
  assert.equal(functionKind({ ...INS('BENIM', 0, 0), _fnKind: 'lamp' }), 'lamp');
});

test('setAttr: ekler, günceller, siler; görünmez seçeneği; değişmezse false', () => {
  const e = INS('VC_KONTAK_NO', 0, 0);
  assert.equal(setAttr(e, 'CREF', '/3.4', { local: [-0.3, 0], halign: 2 }), true);
  const a = e.attribs.find((x) => x.tag === 'CREF');
  assert.equal(a.halign, 2); assert.equal(a.startPoint.x, -3);
  assert.equal(setAttr(e, 'cref', '/3.4'), false);
  assert.equal(setAttr(e, 'CREF', '/3.5'), true);
  assert.equal(getTag(e, 'CREF'), '/3.5');
  setAttr(e, 'KONTAKLAR', '1NO', { hidden: true });
  assert.equal(e.attribs.find((x) => x.tag === 'KONTAKLAR').flags, 1);
  assert.equal(setAttr(e, 'CREF', ''), true);
  assert.equal(getTag(e, 'CREF'), null);
});

// ---------------------------------------------------------------- model

function scenario() {
  return makeProject(
    [INS('VC_BOBIN', col(2), 200, { DT: '-K1', KONTAKLAR: '3P+1NO+1NC' }), INS('VC_KONTAK_NO', col(5), 200, { DT: '-K1' }), INS('VC_KONTAK_GUC', col(1), 250, { DT: '-K1' }),
      INS('VC_KESINTI', col(8), 100, { KESINTI: 'L1' })],
    [INS('VC_KONTAK_NC', col(3), 200, { DT: '-K1' }), INS('VC_KESINTI', col(1), 100, { KESINTI: 'L1' }), INS('VC_LAMBA', col(6), 200, { DT: '-P1' })],
  );
}

test('işlev toplama ve cihaz gruplama: sayfa, hücre, tam tanım, ana işlev', () => {
  const { doc, pd1, pd2 } = scenario();
  const fns = collectFunctions(doc, doc.vcRefdes);
  assert.equal(fns.length, 7);
  const coil = fns.find((f) => f.kind === 'coil');
  assert.equal(coil.doc, pd1); assert.equal(coil.sheet, 'P1');
  assert.deepEqual([coil.page.no, coil.cell.col, coil.cell.rowLabel], ['3', 2, 'B']);
  assert.equal(coil.full, '=KUM-K1');
  const m = buildDevices(fns);
  assert.equal(m.devices.length, 2);
  const k1 = m.byKey.get('=KUM-K1');
  assert.equal(k1.main.kind, 'coil');
  assert.equal(k1.contacts.length, 3);
  assert.deepEqual(k1.capacity, { power: 3, no: 1, nc: 1, co: 0 });
  assert.deepEqual(contactCounts(k1), { power: 1, no: 1, nc: 1, co: 0 });
  assert.equal(m.interrupts.length, 2);
  assert.equal(m.byKey.get('=KUM-P1').main.kind, 'lamp');
  assert.equal(m.byKey.get('=KUM-K1').contacts.find((f) => f.kind === 'nc').doc, pd2);
});

test('uç numaralama: yardımcı kontak sıra no paylaşılır, ana kontak kutup sırası, dolu numara korunur', () => {
  const { doc } = makeProject([
    INS('VC_BOBIN', col(1), 200, { DT: '-K1' }),
    INS('VC_KONTAK_NO', col(2), 200, { DT: '-K1' }), INS('VC_KONTAK_NC', col(3), 200, { DT: '-K1', BN: '11-12' }), INS('VC_KONTAK_CO', col(4), 200, { DT: '-K1' }),
    INS('VC_KONTAK_GUC', col(5), 200, { DT: '-K1' }), INS('VC_KONTAK_GUC', col(6), 200, { DT: '-K1', BN: '1-2' }),
    INS('VC_KLEMENS', col(7), 200, { DT: '-X1', BN: '1' }), INS('VC_KLEMENS', col(8), 200, { DT: '-X1' }),
  ]);
  const m = projectModel(doc);
  const plan = planPinNumbers(m.devices);
  const by = (kind) => plan.filter((p) => p.fn.kind === kind).map((p) => p.bn);
  assert.deepEqual(by('coil'), ['A1-A2']);
  assert.deepEqual(by('no'), ['23-24'], '1 sıra nosu açan kontakta dolu');
  assert.deepEqual(by('co'), ['31-32-34']);
  assert.deepEqual(by('power'), ['3-4']);
  assert.deepEqual(by('terminal'), ['2']);
  assert.ok(!plan.some((p) => p.fn.kind === 'nc'), 'dolu BN korunur');
  // tümü kipinde baştan
  const all = planPinNumbers(m.devices, { mode: 'all' });
  assert.deepEqual(all.filter((p) => p.fn.kind === 'nc').map((p) => p.bn), ['21-22']);
  // uygula → yeniden plan boş
  for (const [d, ch] of pinChanges(plan)) d.commit('UCNUM', ch);
  assert.equal(planPinNumbers(projectModel(doc).devices).length, 0);
  assert.equal(pinClashes(projectModel(doc).byKey.get('=KUM-K1')).length, 0);
});

test('assignChanges: DT yazılır, cihaz yapısı sayfadan farklıysa ISLEV açıkça yazılır', () => {
  const { doc, pd2 } = makeProject([INS('VC_BOBIN', col(2), 200, { DT: '-K7' })], [INS('VC_KONTAK_NO', col(2), 200)]);
  setSheet(doc.vcRefdes, 'P2', { fn: '=DIGER' });
  const m = projectModel(doc);
  const coil = m.byKey.get('=KUM-K7').main;
  const per = assignChanges(m.unassigned, { dt: 'K7', struct: coil.struct });
  assert.equal(per.size, 1);
  for (const [d, ch] of per) d.commit('KONTAKATA', ch);
  const it = find(pd2, 'VC_KONTAK_NO');
  assert.equal(getTag(it.e, DT_TAG), '-K7');
  assert.equal(getTag(it.e, FN_TAG), '=KUM');
  assert.equal(projectModel(doc).byKey.get('=KUM-K7').contacts.length, 1);
  assert.throws(() => assignChanges(m.unassigned, { dt: 'I0' }), /geçersiz/);
});

// ---------------------------------------------------------------- çapraz referans

test('çapraz referans: kontak adresi, kontak görüntüsü, kesinti noktaları; ikinci plan boş (eşgüçlü)', () => {
  const { doc, pd1, pd2 } = scenario();
  const plan = planCrossref(doc);
  assert.ok(changeCount(plan.per) > 0);
  applyPer(plan.per);
  assert.equal(getTag(find(pd1, 'VC_KONTAK_NO').e, CREF_TAG), '/3.2');
  assert.equal(getTag(find(pd2, 'VC_KONTAK_NC').e, CREF_TAG), '/3.2');
  assert.equal(getTag(find(pd1, 'VC_BOBIN').e, CREF_TAG), null, 'görüntü açıkken bobinde metin yok');
  // kontak görüntüsü P1'de, bobin UID'sine bağlı
  const coilUid = find(pd1, 'VC_BOBIN').e.uid;
  const img = [...pd1.items.values()].filter((it) => it.e._cref === IMG_PREFIX + coilUid);
  assert.ok(img.length > 5);
  assert.ok(img.every((it) => it.e.layer === CREF_LAYER));
  const texts = img.filter((it) => it.e.type === 'TEXT').map((it) => it.e.text);
  for (const t of ['/3.5', '/4.3', '/3.1']) assert.ok(texts.includes(t), `görüntüde ${t}`);
  assert.equal(texts.filter((t) => t === 'Ana').length, 2, 'kullanılmayan 2 ana kontak satırı');
  assert.ok(!texts.includes('NO') && !texts.includes('NC'), 'NO / NC kapasitesi dolu');
  // kesinti noktaları (zincir): P1 sütun 8 → P2 sütun 1 değil; sıra: P1 önce, sonra P2
  assert.equal(getTag(find(pd1, 'VC_KESINTI').e, CREF_TAG), '/4.1');
  assert.equal(getTag(find(pd2, 'VC_KESINTI').e, CREF_TAG), '/3.8');
  // eşgüçlülük
  const again = planCrossref(doc);
  assert.equal(changeCount(again.per), 0, JSON.stringify(again.stats));
  assert.equal(crossrefFindings(doc).filter((f) => f.code === 'CREF.ESKI').length, 0);
});

test('çapraz referans: bobin taşınınca adresler ve görüntü yenilenir; bobin silinince görüntü kalkar', () => {
  const { doc, pd1, pd2 } = scenario();
  applyPer(planCrossref(doc).per);
  const coil = find(pd1, 'VC_BOBIN');
  pd1.modifyIds('taşı', [coil.id], (e) => { e.insertionPoint.x = col(4); });
  const st = crossrefFindings(doc).filter((f) => f.code === 'CREF.ESKI');
  assert.ok(st.length >= 3, 'eski başvurular bulgu olarak');
  const plan = planCrossref(doc);
  assert.ok(plan.stats.removed > 0 && plan.stats.images === 1);
  applyPer(plan.per);
  assert.equal(getTag(find(pd2, 'VC_KONTAK_NC').e, CREF_TAG), '/3.4');
  const owner = IMG_PREFIX + coil.e.uid;
  const xs = [...pd1.items.values()].filter((it) => it.e._cref === owner && it.e.type === 'LINE').map((it) => it.e.startPoint.x);
  assert.ok(Math.min(...xs) > col(4) - 10, 'görüntü bobinle gitti');
  pd1.deleteIds('sil', [coil.id]);
  const p2 = planCrossref(doc);
  applyPer(p2.per);
  assert.equal([...pd1.items.values()].filter((it) => it.e._cref === owner).length, 0);
  assert.equal(getTag(find(pd2, 'VC_KONTAK_NC').e, CREF_TAG), null, 'bobinsiz kontakta başvuru yok');
  assert.ok(crossrefFindings(doc).some((f) => f.code === 'CREF.BOBINYOK'));
});

test('çapraz referans: görüntü kapalı → bobinde kontak adresleri; yıldız kesinti; aynı sayfa deseni', () => {
  const { doc, pd1, pd2 } = makeProject(
    [INS('VC_BOBIN', col(2), 200, { DT: '-K1' }), INS('VC_KONTAK_NO', col(5), 200, { DT: '-K1' }), INS('VC_KESINTI', col(8), 100, { KESINTI: '24V' })],
    [INS('VC_KONTAK_NC', col(3), 200, { DT: '-K1' }), INS('VC_KESINTI', col(1), 100, { KESINTI: '24v' }), INS('VC_KESINTI', col(5), 100, { KESINTI: '24V', YILDIZ: '1' })],
  );
  doc.vcCrossref = { image: false, interrupt: 'star', samePattern: '.{C}' };
  applyPer(planCrossref(doc).per);
  assert.equal(getTag(find(pd1, 'VC_BOBIN').e, CREF_TAG), '.5 /4.3');
  assert.equal(getTag(find(pd1, 'VC_KONTAK_NO').e, CREF_TAG), '.2');
  assert.equal([...pd1.items.values()].filter((it) => it.e._cref).length, 0, 'görüntü yok');
  const ints = [...pd2.items.values()].filter((it) => it.e.name === 'VC_KESINTI');
  const star = ints.find((it) => getTag(it.e, STAR_TAG));
  assert.equal(getTag(star.e, CREF_TAG), '/3.8 .1');
  assert.equal(getTag(ints.find((it) => it !== star).e, CREF_TAG), '.5');
  assert.equal(getTag(find(pd1, 'VC_KESINTI').e, CREF_TAG), '/4.5');
});

test('denetim bulguları: bobinsiz kontak, DT\'siz kontak, çift bobin, uç çakışması, kapasite, tek kesinti', () => {
  const { doc } = makeProject(
    [INS('VC_BOBIN', col(1), 200, { DT: '-K1', KONTAKLAR: '1NO' }), INS('VC_BOBIN', col(2), 200, { DT: '-K1' }),
      INS('VC_KONTAK_NO', col(3), 200, { DT: '-K1', BN: '13-14' }), INS('VC_KONTAK_NO', col(4), 200, { DT: '-K1', BN: '13-14' }),
      INS('VC_KONTAK_NC', col(5), 200, { DT: '-K9' }), INS('VC_KONTAK_NC', col(6), 200), INS('VC_KESINTI', col(7), 100, { KESINTI: 'N' }), INS('VC_KESINTI', col(8), 100),
      INS('VC_LAMBA', col(8), 250, { DT: '-P1', KONTAKLAR: 'çok' })],
  );
  const codes = crossrefFindings(doc).map((f) => f.code);
  for (const c of ['CREF.BOBINYOK', 'CREF.DTYOK', 'CREF.COKBOBIN', 'CREF.UCCAKISMA', 'CREF.KAPASITE', 'CREF.KESINTITEK', 'CREF.KESINTIADSIZ', 'CREF.KAPASITEMETNI', 'CREF.ESKI', 'CREF.UCYOK']) assert.ok(codes.includes(c), c);
  const k1 = projectModel(doc).byKey.get('=KUM-K1');
  assert.deepEqual(capacityExcess(k1), [{ kind: 'no', used: 2, cap: 1 }]);
  // bulgular kural motorunda (tek şema): başvurular sayfa + UID
  registerPack(CROSSREF_PACK);
  try {
    const r = evaluate({ doc, project: null }, { packs: ['crossref'] });
    assert.equal(r.errors.length, 0, JSON.stringify(r.errors));
    const f = r.findings.find((x) => x.code === 'CREF.BOBINYOK');
    assert.equal(f.severity, 'error'); assert.equal(f.pack, 'crossref'); assert.equal(f.source, 'schem');
    assert.equal(f.refs.ents[0].sheet, 'P1'); assert.ok(f.refs.uids.length === 1);
    assert.equal(f.fixCmd, 'KONTAKATA');
    // aynı sorun → aynı kimlik
    const r2 = evaluate({ doc, project: null }, { packs: ['crossref'] });
    assert.ok(r2.findings.some((x) => x.id === f.id));
  } finally { unregisterPack('crossref'); }
});

test('model alanındaki işlevler görünüm penceresiyle sayfaya düşer; sayfasız işlev "?" bulgusu', () => {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.addEntities('ekle', [INS('VC_BOBIN', 60, 200, { DT: '-K1' }), INS('VC_KONTAK_NO', 300, 100, { DT: '-K1' }), INS('VC_KONTAK_NC', 5000, 5000, { DT: '-K1' })]);
  doc.layouts.push({ name: 'S1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [{ type: 'VIEWPORT', viewportCenter: { x: 210, y: 148.5 }, width: 420, height: 297, viewHeight: 297, displayCenter: { x: 210, y: 148.5 } }] });
  setSheet(ensureData(doc), 'S1', { pageNo: '7', grid: { cols: 10, rows: 4 } });
  const plan = planCrossref(doc);
  applyPer(plan.per);
  const no = [...doc.items.values()].find((it) => it.e.name === 'VC_KONTAK_NO');
  assert.equal(getTag(no.e, CREF_TAG), '/7.2');
  const nc = [...doc.items.values()].find((it) => it.e.name === 'VC_KONTAK_NC');
  assert.equal(getTag(nc.e, CREF_TAG), '/7.2');
  const f = crossrefFindings(doc).filter((x) => x.code === 'CREF.SAYFADISI');
  assert.equal(f.length, 1);
  assert.equal(f[0].refs.ents[0].sheet, 'Model');
  // görüntüde sayfasız kontağın adresi yok
  const coil = [...doc.items.values()].find((it) => it.e.name === 'VC_BOBIN');
  const texts = [...doc.items.values()].filter((it) => it.e._cref === IMG_PREFIX + coil.e.uid && it.e.type === 'TEXT').map((it) => it.e.text);
  assert.ok(texts.includes('/7.8') && texts.filter((t) => t.startsWith('/')).length === 1);
});

test('imageRows / imageEntities / addressOf / ayarlar', () => {
  const { doc } = scenario();
  const m = projectModel(doc);
  const k1 = m.byKey.get('=KUM-K1');
  const rows = imageRows(k1, { ...DEFAULTS });
  assert.deepEqual(rows.map((r) => `${r.kind}${r.used ? '' : '*'}`), ['power', 'power*', 'power*', 'no', 'nc']);
  assert.equal(imageRows(k1, { ...DEFAULTS, unused: false }).length, 3);
  const ents = imageEntities(k1, rows, {});
  assert.ok(ents.every((e) => e._cref === IMG_PREFIX + k1.main.uid));
  assert.equal(ents.filter((e) => e.type === 'ARC').length, 3, 'ana kontak simgesinde yay');
  assert.equal(addressOf(k1.main, null, { pattern: '/{S}.{C}{R}' }), '/3.2B');
  assert.equal(addressOf(k1.main, null, { pattern: '{Y}/{S}.{C}' }), '=KUM/3.2');
  assert.equal(addressOf({ page: null }), '');
  const s = normalizeSettings({ pattern: '/{S}.{C}{R}', interrupt: 'star', image: false, maxList: 999, fnMap: { BENIM: 'no', KOTU: 'xx' }, zz: 1 });
  assert.equal(s.pattern, '/{S}.{C}{R}'); assert.equal(s.interrupt, 'star'); assert.equal(s.image, false); assert.equal(s.maxList, 50);
  assert.deepEqual(s.fnMap, { BENIM: 'no' }); assert.equal(s.zz, undefined);
  assert.equal(settingsDiffer({}), false); assert.equal(settingsDiffer({ image: false }), true);
  assert.equal(normalizeSettings(null).interrupt, 'chain');
  // proje blok eşlemesi: kullanıcı bloğu kontak olur
  doc.vcCrossref = { fnMap: { BENIM: 'no' } };
  doc.blocks.set('BENIM', { name: 'BENIM', basePoint: { x: 0, y: 0 }, entities: [] });
  doc.paperDoc(doc.layouts[0]).addEntities('ekle', [INS('BENIM', col(7), 200, { DT: '-K1' })]);
  const p = planCrossref(doc);
  assert.ok(p.model.byKey.get('=KUM-K1').contacts.some((f) => f.block === 'BENIM'));
});

test('interruptTexts: adsız ve eşsiz noktalara metin yazılmaz', () => {
  const pg = (n, c) => ({ name: 'P', index: 0, meta: { pageNo: n }, no: n });
  const P = (name, c, i) => ({ name, page: pg('1'), cell: { col: c, row: 1, rowLabel: 'A' }, pt: [c, 0], id: i, space: 'P', e: { attribs: [] } });
  const a = P('X', 1, 1), b = P('X', 3, 2), c = P('X', 5, 3), d = P('Y', 2, 4), e = P('', 4, 5);
  const t = interruptTexts([c, a, b, d, e], { ...DEFAULTS });
  assert.equal(t.get(a), '/1.3'); assert.equal(t.get(b), '/1.5'); assert.equal(t.get(c), '/1.3');
  assert.equal(t.get(d), ''); assert.equal(t.get(e), '');
});
