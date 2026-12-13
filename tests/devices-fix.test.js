// 2c-10 gözden geçirme düzeltmeleri: DTNUM yan işlevleri cihazla taşır, bobin varsayılan sınıfı KF, çapraz referans
// işlem kancası yalnız kendi alanını planlar (imza karşılaştırması hızlı), "sema" sembol grubunun Türkçe adı
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CadDocument } from '../src/document.js';
import { setHost } from '../src/ext-api.js';
import { SCHEM_SYMBOLS, SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { collectDevices, planNumbering, assignmentChanges, checkDevices, getTag, DT_TAG } from '../src/devtag.js';
import { setAttr, projectModel } from '../src/devices.js';
import { planCrossref, crossrefFindings, changeCount } from '../src/crossref.js';
import { S, runUpdate } from '../src/ext/devices.js';
import { budget } from './_env.js';

const INS = (name, x, y, attrs = {}, extra = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0, ...extra };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
const col = (c) => 52.5 * (c - 1) + 20;
function project(...pages) {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  pages.forEach((ents, i) => doc.layouts.push({ name: `P${i + 1}`, tab: i + 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: ents }));
  const d = ensureData(doc);
  pages.forEach((_, i) => setSheet(d, `P${i + 1}`, { pageNo: String(i + 1), grid: { cols: 8, rows: 6 } }));
  return { doc, pds: doc.layouts.map((L) => doc.paperDoc(L)) };
}
const renumber = (doc, opt) => {
  const devs = collectDevices(doc, doc.vcRefdes);
  const plan = planNumbering(devs, { ...opt, followers: collectDevices(doc, doc.vcRefdes, { subordinates: true }) });
  for (const [d, ch] of assignmentChanges(plan.assign)) d.commit('DTNUM', ch);
  return plan;
};
const dtsOf = (pd, name) => [...pd.items.values()].filter((it) => it.e.name === name).sort((a, b) => a.e.insertionPoint.x - b.e.insertionPoint.x).map((it) => getTag(it.e, DT_TAG));

// ---------------------------------------------------------------- bulgu 1: DTNUM yan işlevleri taşır

test('DTNUM "dupes": kopyalanan devrede kontak en yakın (kopya) bobinle birlikte yeniden numaralanır', () => {
  const { doc, pds: [pd] } = project([
    INS('VC_BOBIN', col(1), 250, { DT: '-K1', KONTAKLAR: '1NO' }), INS('VC_KONTAK_NO', col(1) + 10, 100, { DT: '-K1', BN: '13-14' }),
    INS('VC_BOBIN', col(5), 250, { DT: '-K1', KONTAKLAR: '1NO' }), INS('VC_KONTAK_NO', col(5) + 10, 100, { DT: '-K1', BN: '13-14' }),
  ]);
  const plan = renumber(doc, { mode: 'dupes' });
  assert.deepEqual(plan.assign.map((a) => [a.old, a.dt, !!a.follow]), [['-K1', '-K2', false], ['-K1', '-K2', true]]);
  assert.deepEqual(dtsOf(pd, 'VC_BOBIN'), ['-K1', '-K2']);
  assert.deepEqual(dtsOf(pd, 'VC_KONTAK_NO'), ['-K1', '-K2'], 'kopya kontak kopya bobinle gitti');
  const m = projectModel(doc);
  assert.deepEqual(m.devices.map((d) => [d.dt, d.main?.kind, d.contacts.length]), [['-K1', 'coil', 1], ['-K2', 'coil', 1]]);
  const codes = crossrefFindings(doc).map((f) => f.code);
  for (const c of ['CREF.KAPASITE', 'CREF.BOBINYOK', 'CREF.COKBOBIN']) assert.ok(!codes.includes(c), c);
});

test('DTNUM "all": tek bobin yeniden numaralanınca tüm kontakları (öteki paftadakiler dahil) yeni DT\'yi alır', () => {
  const { doc, pds: [pd1, pd2] } = project(
    [INS('VC_BOBIN', col(2), 250, { DT: '-K7' }), INS('VC_KONTAK_NO', col(4), 100, { DT: '-K7' }), INS('VC_KONTAK_GUC', col(6), 100, { DT: '-K7' }),
      INS('VC_KESINTI', col(8), 100, { DT: '-K7', KESINTI: 'L1' })],
    [INS('VC_KONTAK_NC', col(3), 100, { DT: '-K7' }), INS('VC_KONTAK_NO', col(5), 100, { DT: '-K3' }), INS('BENIM', col(7), 100, { DT: '-K7' }, { _fnKind: 'co' })],
  );
  renumber(doc, { mode: 'all' });
  assert.deepEqual(dtsOf(pd1, 'VC_BOBIN'), ['-K1'], 'bobin K sınıfında kalır (-Q1 olmaz)');
  assert.deepEqual(dtsOf(pd1, 'VC_KONTAK_NO'), ['-K1']);
  assert.deepEqual(dtsOf(pd1, 'VC_KONTAK_GUC'), ['-K1']);
  assert.deepEqual(dtsOf(pd1, 'VC_KESINTI'), ['-K7'], 'kesinti noktası cihaz işlevi değil, dokunulmaz');
  assert.deepEqual(dtsOf(pd2, 'VC_KONTAK_NC'), ['-K1'], 'öteki paftadaki kontak da taşındı');
  assert.deepEqual(dtsOf(pd2, 'BENIM'), ['-K1'], '_fnKind ile tanımlı yan işlev de taşındı');
  assert.deepEqual(dtsOf(pd2, 'VC_KONTAK_NO'), ['-K3'], 'başka cihazın kontağına dokunulmaz');
  assert.ok(!crossrefFindings(doc).some((f) => f.code === 'CREF.BOBINYOK' && f.message.includes('-K1')));
});

test('DTNUM: followers verilmezse eski davranış; kilitli yan işlev atlanır ve bildirilir', () => {
  const { doc } = project([INS('VC_BOBIN', col(2), 250, { DT: '-K7' }), INS('VC_KONTAK_NO', col(4), 100, { DT: '-K7' }, { _dtLock: true })]);
  const devs = collectDevices(doc, doc.vcRefdes);
  assert.equal(planNumbering(devs, { mode: 'all' }).assign.length, 1);
  const plan = planNumbering(devs, { mode: 'all', followers: collectDevices(doc, doc.vcRefdes, { subordinates: true }) });
  assert.equal(plan.assign.length, 1);
  assert.ok(plan.skipped.some((s) => s.why === 'kilitli yan işlev'));
  const subs = collectDevices(doc, doc.vcRefdes, { subordinates: true });
  assert.equal(subs.length, 1);
  assert.equal(subs[0].letters, '');
});

// ---------------------------------------------------------------- bulgu 2: varsayılan sınıflar belgeyle uyumlu

test('DTDENETIM: -K1 bobin ve -P1 lamba sınıf uyuşmazlığı vermez; DTNUM "new" bobini -K1 numaralar', () => {
  const { doc, pds: [pd] } = project([INS('VC_BOBIN', col(1), 250, { DT: '-K1' }), INS('VC_LAMBA', col(2), 250, { DT: '-P1' }), INS('VC_BOBIN', col(3), 250)]);
  const r = checkDevices(collectDevices(doc, doc.vcRefdes));
  assert.deepEqual(r.mismatch, []);
  renumber(doc, { mode: 'new' });
  assert.deepEqual(dtsOf(pd, 'VC_BOBIN'), ['-K1', '-K2']);
});

// ---------------------------------------------------------------- bulgu 3: işlem kancası yalnız kendi alanı

function bigProject(pages = 6, per = 10) {
  const list = [];
  let k = 0;
  for (let p = 0; p < pages; p++) {
    const ents = [];
    for (let i = 0; i < per; i++) {
      k++;
      ents.push(INS('VC_BOBIN', 20 + i * 38, 250, { DT: `-K${k}`, KONTAKLAR: '3P+2NO+2NC' }), INS('VC_KONTAK_NO', 20 + i * 38, 150, { DT: `-K${k}` }));
      ents.push(INS('VC_KONTAK_NC', 20 + i * 38, 60, { DT: `-K${(k % (pages * per)) + 1}` })); // bir sonraki bobinin kontağı (sayfa aşar)
    }
    list.push(ents);
  }
  return project(...list);
}
const strip = (ch) => ch.map((c) => JSON.stringify([c.before ? c.id : null, c.before && getTag(c.before, 'CREF'), c.after && (c.after.type === 'INSERT' ? getTag(c.after, 'CREF') : [c.after.type, c.after.text ?? null, c.after._cref])])).sort();

test('planCrossref onlyDoc: kendi alanının değişiklikleri tam planla aynı; öteki alanlara dokunmaz', () => {
  const { doc, pds } = bigProject();
  const full = planCrossref(doc);
  for (const pd of pds) {
    const one = planCrossref(doc, { onlyDoc: pd });
    assert.deepEqual([...one.per.keys()].filter((d) => one.per.get(d).length), full.per.get(pd)?.length ? [pd] : []);
    assert.deepEqual(strip(one.per.get(pd) || []), strip(full.per.get(pd) || []));
  }
  for (const [d, ch] of full.per) d.commit('x', ch);
  assert.equal(changeCount(planCrossref(doc).per), 0, 'güncel görüntüler (imza) yeniden yazılmaz');
  for (const pd of pds) assert.equal(changeCount(planCrossref(doc, { onlyDoc: pd }).per), 0);
});

test('işlem kancası: aynı alan aynı adımda, öteki alanlar ertelenmiş tam planla; büyük projede kanca kısa sürer', async () => {
  const { doc, pds } = bigProject(20, 15);
  setHost({ modelDoc: doc, doc: pds[0], renderer: { request() {} }, toast() {}, editor: { sel: new Set(), run() {} }, app: {} });
  runUpdate({ pins: false });
  assert.equal(changeCount(planCrossref(doc).per), 0);
  const coil = [...pds[3].items.values()].find((it) => it.e.name === 'VC_BOBIN');
  S.pending = false;
  const t0 = performance.now();
  pds[3].modifyIds('taşı', [coil.id], (e) => { e.insertionPoint.x += 52.5; });
  const dt = performance.now() - t0;
  assert.equal(S.pending, true, 'öteki alanlar için ertelenmiş güncelleme işaretlendi');
  const left = planCrossref(doc);
  assert.equal(left.per.get(pds[3])?.length || 0, 0, 'aynı alan aynı adımda güncellendi');
  assert.ok(changeCount(left.per) > 0, 'öteki paftadaki kontak henüz eski');
  await new Promise((r) => setTimeout(r, budget(300)));
  assert.equal(changeCount(planCrossref(doc).per), 0, 'ertelenmiş güncelleme öteki alanı yazdı');
  assert.ok(dt < budget(2000), `kanca süresi ${dt.toFixed(0)} ms`);
});

// ---------------------------------------------------------------- bulgu 4: sembol grubu adı

test('Semboller paleti: her sembol grubunun Türkçe adı var (main.js ve palettes.js)', () => {
  const cats = [...new Set(SYMBOLS.map((s) => s.cat))];
  for (const f of ['../src/main.js', '../src/ext/palettes.js']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    const lit = /const CAT_NAMES = \{([^}]*)\}/.exec(src)[1];
    const keys = new Set([...lit.matchAll(/(\w+):/g)].map((m) => m[1]));
    for (const m of src.matchAll(/CAT_NAMES\.(\w+) = '([^']+)'/g)) keys.add(m[1]);
    for (const c of cats) assert.ok(keys.has(c), `${f}: "${c}" grubunun adı yok`);
  }
  assert.match(readFileSync(new URL('../src/main.js', import.meta.url), 'utf8'), /CAT_NAMES\.sema = 'Şema/);
});
