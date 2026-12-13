// Cihaz / çapraz referans eklentisi (src/ext/devices.js): kayıtlar, .vcad kalıcılığı, XDATA alanları ve otomatik güncelleme
// (aynı alanda işlem kancasıyla aynı geri alma adımında; öteki alanlarda değişiklik kancasıyla ayrı adımda)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { registry, setHost } from '../src/ext-api.js';
import { SCHEM_SYMBOLS, ensureSymbolBlock } from '../src/symbols.js';
import { ensureData, setSheet } from '../src/projstruct.js';
import { getTag, DT_TAG } from '../src/devtag.js';
import { setAttr, CREF_TAG, projectModel, planPinNumbers } from '../src/devices.js';
import { planCrossref, changeCount } from '../src/crossref.js';
import { listPacks } from '../src/rules.js';
import { S, relevantChange, runUpdate, resolveTarget, assignFunctions, autoRefresh } from '../src/ext/devices.js';
import { budget } from './_env.js';

const INS = (name, x, y, attrs = {}) => {
  const e = { type: 'INSERT', layer: 'E-KUMANDA', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 10, yScale: 10, rotation: 0 };
  for (const [k, v] of Object.entries(attrs)) setAttr(e, k, v);
  return e;
};
const col = (c) => 52.5 * (c - 1) + 20;
function project() {
  const doc = new CadDocument();
  for (const s of SCHEM_SYMBOLS) ensureSymbolBlock(doc, s.name);
  doc.layouts.push({ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [INS('VC_BOBIN', col(2), 200, { DT: '-K1' }), INS('VC_KONTAK_NO', col(5), 200, { DT: '-K1' })] });
  doc.layouts.push({ name: 'P2', tab: 2, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [], entities: [INS('VC_KONTAK_NC', col(3), 200, { DT: '-K1' }), INS('VC_KONTAK_NO', col(6), 200)] });
  const d = ensureData(doc);
  setSheet(d, 'P1', { pageNo: '1', grid: { cols: 8, rows: 6 } });
  setSheet(d, 'P2', { pageNo: '2', grid: { cols: 8, rows: 6 } });
  const pd1 = doc.paperDoc(doc.layouts[0]), pd2 = doc.paperDoc(doc.layouts[1]);
  return { doc, pd1, pd2 };
}
const toasts = [];
function host(doc, cur) {
  const H = { modelDoc: doc, doc: cur, renderer: { request() {} }, toast: (t) => toasts.push(t), editor: { sel: new Set(), run() {} }, app: {} };
  setHost(H);
  return H;
}
const find = (pd, name, dt) => [...pd.items.values()].find((it) => it.e.name === name && (dt === undefined || getTag(it.e, DT_TAG) === dt));
const wait = (ms) => new Promise((r) => setTimeout(r, budget(ms))); // CI yükünde zamanlayıcılara pay (VC_TEST_TIME_FACTOR)

test('komut, sekme, kalıcılık ve kural paketi kayıtları', () => {
  for (const c of ['CROSSREF', 'CAPRAZREF', 'CREF', 'CROSSREFUPDATE', 'CAPRAZGUNCELLE', 'CROSSREFGO', 'CREFGIT', 'FNASSIGN', 'KONTAKATA', 'ISLEVATA', 'PINNUM', 'UCNUM', 'BNNUM', 'DEVICES', 'CIHAZLAR']) assert.ok(registry.commands[c], c);
  assert.equal(registry.commands.XREF, undefined, 'DWG dış referansı adı kullanılmaz');
  for (const a of ['crefDialog', 'crefUpdate', 'crefGo', 'fnAssign', 'pinNum', 'deviceList']) assert.ok(registry.actions[a], a);
  assert.ok(registry.needsSel.has('crefGo') && registry.needsSel.has('fnAssign'));
  assert.ok(registry.tabs.some((t) => t.key === 'devices'));
  assert.ok(listPacks().some((p) => p.id === 'crossref'));
  const nh = registry.nativeHooks.find((k) => k.key === 'crossref');
  const doc = new CadDocument();
  assert.equal(nh.save(doc), undefined, 'varsayılan ayarlar yazılmaz');
  doc.vcCrossref = { interrupt: 'star', pattern: '/{S}.{C}{R}', bozuk: 1 };
  const saved = nh.save(doc);
  assert.equal(saved.interrupt, 'star'); assert.equal(saved.bozuk, undefined);
  const d2 = new CadDocument();
  nh.load(d2, JSON.parse(JSON.stringify(saved)));
  assert.equal(d2.vcCrossref.pattern, '/{S}.{C}{R}');
  nh.load(d2, undefined);
  assert.equal(d2.vcCrossref, undefined);
  // XDATA alanları
  const xf = (k) => registry.xdataFields.find((f) => f.key === k);
  const e = { type: 'LINE', _cref: 'img:abc' };
  assert.equal(xf('cref').get(e), 'img:abc');
  const e2 = {}; xf('cref').set(e2, 'img:abc'); assert.equal(e2._cref, 'img:abc');
  xf('cref').set(e2, 'kötü'); assert.equal(e2._cref, 'img:abc');
  const i = { type: 'INSERT', _fnKind: 'nc' };
  assert.equal(xf('fnKind').get(i), 'nc');
  const i2 = {}; xf('fnKind').set(i2, 'yok'); assert.equal(i2._fnKind, undefined);
  xf('fnKind').set(i2, 'coil'); assert.equal(i2._fnKind, 'coil');
  // .vcad gidiş-dönüş: görüntü nesnelerinin _cref alanı nesneyle saklanır
  const { doc: p } = project();
  host(p, p.paperDoc(p.layouts[0]));
  runUpdate({ pins: false });
  const nat = JSON.parse(JSON.stringify(p.toNative()));
  const back = new CadDocument();
  back.loadNative(nat, 'x.vcad');
  assert.equal(changeCount(planCrossref(back).per), 0, 'yüklenen çizimde başvurular güncel');
});

test('relevantChange: yalnız işlev sembolü ya da DT taşıyan INSERT', () => {
  assert.equal(relevantChange([{ before: null, after: { type: 'LINE' } }]), false);
  assert.equal(relevantChange([{ before: INS('VC_KONTAK_NO', 0, 0), after: null }]), true);
  assert.equal(relevantChange([{ before: null, after: INS('BENIM', 0, 0, { DT: '-Q1' }) }]), true);
  assert.equal(relevantChange([{ before: null, after: INS('BENIM', 0, 0) }]), false);
  assert.equal(relevantChange([{ before: null, after: INS('BENIM', 0, 0) }], { BENIM: 'no' }), true);
});

test('otomatik güncelleme: aynı alan aynı adımda, öteki alan ayrı adımda; geri al tutarlı', async () => {
  const { doc, pd1, pd2 } = project();
  host(doc, pd1);
  runUpdate({ pins: true });
  const nc = () => getTag(find(pd2, 'VC_KONTAK_NC').e, CREF_TAG);
  const no = () => getTag(find(pd1, 'VC_KONTAK_NO', '-K1').e, CREF_TAG);
  assert.equal(no(), '/1.2'); assert.equal(nc(), '/1.2');
  assert.equal(getTag(find(pd1, 'VC_KONTAK_NO', '-K1').e, 'BN'), '13-14', 'uç adları atandı');
  const coil = find(pd1, 'VC_BOBIN');
  const n1 = pd1.undoStack.length, n2 = pd2.undoStack.length;
  pd1.modifyIds('taşı', [coil.id], (e) => { e.insertionPoint.x = col(4); });
  assert.equal(pd1.undoStack.length, n1 + 1, 'tek adım');
  assert.equal(no(), '/1.4', 'aynı alandaki kontak aynı adımda güncellendi');
  assert.equal(nc(), '/1.2', 'öteki alan henüz değil');
  await wait(250);
  assert.equal(nc(), '/1.4', 'öteki alan otomatik güncellendi');
  assert.equal(pd2.undoStack.length, n2 + 1);
  assert.equal(pd2.undoStack.at(-1).label, 'Çapraz referans (otomatik)');
  // geri al: bobin ve aynı alandaki başvuru birlikte döner; yinele yığını korunur (geri almada yazım yok)
  pd1.undo();
  assert.equal(no(), '/1.2');
  await wait(250);
  assert.equal(pd1.redoStack.length, 1, 'yinele yığını bozulmadı');
  assert.equal(nc(), '/1.4', 'öteki alan geri almada yazılmaz (palet "güncel değil" gösterir)');
  // otomatik kapalı → kanca çalışmaz
  doc.vcCrossref = { auto: false };
  pd1.redo();
  pd1.modifyIds('taşı', [coil.id], (e) => { e.insertionPoint.x = col(7); });
  assert.equal(no(), '/1.4');
  assert.equal(autoRefresh(), 0);
  delete doc.vcCrossref;
  assert.ok(autoRefresh() > 0);
  assert.equal(no(), '/1.7'); assert.equal(nc(), '/1.7');
  assert.equal(S.busy, false);
});

test('KONTAKATA: hedef çözümleme ve tek değişiklikte DT + uç adı', () => {
  const { doc, pd1, pd2 } = project();
  host(doc, pd2);
  doc.vcCrossref = { auto: false };
  const m = projectModel(doc);
  assert.equal(resolveTarget('-K1', m).dev.full, '-K1');
  assert.equal(resolveTarget('', m).error, 'Cihaz (DT) yazın');
  assert.match(resolveTarget('-I1', m).error, /geçerli/);
  assert.equal(resolveTarget('-K9', m).dt, '-K9');
  assert.equal(resolveTarget('-K9', m).dev, undefined);
  const sel = m.unassigned;
  assert.equal(sel.length, 1);
  const per = assignFunctions(sel, resolveTarget('-K1', m), m, { pins: true });
  for (const [d, ch] of per) d.commit('KONTAKATA', ch);
  const e = find(pd2, 'VC_KONTAK_NO').e;
  assert.equal(getTag(e, DT_TAG), '-K1');
  assert.equal(getTag(e, 'BN'), '13-14', 'uç adı boş öteki kontaklar sıra no tutmaz');
  // sonra eksikler numaralanınca P1'deki kontak sıradaki noyu alır
  const no1 = projectModel(doc).byKey.get('-K1').functions.find((f) => f.doc === pd1 && f.kind === 'no');
  assert.equal(no1.bn, null);
  assert.equal(planPinNumbers(projectModel(doc).devices).find((p) => p.fn.id === no1.id).bn, '23-24');
});
