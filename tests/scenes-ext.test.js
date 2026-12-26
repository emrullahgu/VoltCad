// Işık sahneleri eklentisi (src/ext/scenes.js): sahte ana makineyle SAHNE akışı, devreye göre kontrol grupları,
// sahne süperpozisyonu, UID ile bayatlama (taşı / geri al / sil / ekle / tip değişimi), toplu yeniden hesap, SAHNEGRUP,
// .vcad gidiş-dönüş, DALI kural paketi ve sekme. Veriler sentetiktir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import '../src/ext/scenes.js';
import { stateOf, recheckAll, recalcStale, daliCheck, writeScene, renderTab, staleCount } from '../src/ext/scenes.js';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { addFile } from '../src/light/phfile.js';
import { prepareScene, illuminanceAt } from '../src/light/illum.js';
import { sceneResult, newScene, normalizeLine } from '../src/light/scenes.js';
import { getPack, evaluate, createContext } from '../src/rules.js';
import { entityXdataItems } from '../src/dxfcompat.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';
import { budget } from './_env.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const isoText = (I = 1000) => ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map(() => I / 10)], flux: 10000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, budget(ms))); // CI yükünde zamanlayıcılara pay (VC_TEST_TIME_FACTOR)

function el(tag, attrs = {}, ...kids) {
  const o = { tag, attrs, kids: kids.flat().filter((k) => k != null), value: attrs.value ?? '', checked: !!attrs.checked, files: [],
    append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, click() {} };
  return o;
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : (n.kids || []).map(text).join('') + (n.textContent && !n.kids?.length ? n.textContent : ''));
function find(n, pred, out = []) { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; }
const button = (root, label) => find(root, (n) => n.tag === 'button' && text(n).includes(label))[0];

function setup() {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL');
  const project = { ext: {}, list: [] };
  const msgs = [], dialogs = [];
  const ed = { doc, sel: new Set(), ucs: { a: 0 }, run(n) { const a = registry.commands[String(n).toUpperCase()] || n; registry.actions[a]?.(this, H.app); } };
  const H = {
    app: { inLayout: false, message: (m, bad) => msgs.push(bad ? `!${m}` : m) }, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; },
    h: el, toast: (m) => msgs.push(m), fmt: (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d) : '—'), renderLayers() {},
    openDlg: (build) => new Promise((resolve) => { const f = el('form'); dialogs.push(f); build(f, resolve, () => {}); }),
    project: () => project, saveProject() {}, unitMm: () => 1,
  };
  ed.app = H.app;
  setHost(H);
  // armatür tipi (FOTOMETRİ kütüphanesi): izotrop 1000 cd
  const S = { params: { Hm: 2.8, wp: 0.8, MF: 0.8, spacing: 1, defType: 'A' }, runs: [], calc: {}, files: {}, types: [], blockMap: {} };
  S.types.push({ id: 'A', hash: addFile(S, 'iso.ldt', isoText()), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  project.ext.photometry = S;
  return { doc, ed, H, project, msgs, dialogs, S };
}
const at = (pano, devre) => [{ type: 'ATTRIB', tag: 'PANO', text: pano }, { type: 'ATTRIB', tag: 'DEVRE', text: devre }];
const ins = (x, y, extra = {}) => ({ type: 'INSERT', layer: 'E-AYDINLATMA', colorIndex: 256, name: 'VC_ARMATUR_PANEL', insertionPoint: { x, y, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0, ...extra });
const room = () => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4000, y: 0 }, { x: 4000, y: 4000 }, { x: 0, y: 4000 }] });

function build() {
  const ctx = setup();
  const ids = ctx.doc.addEntities('armatür', [ins(1000, 1000, { attribs: at('P1', '1') }), ins(3000, 1000, { attribs: at('P1', '1') }), ins(2000, 3000, { attribs: at('P1', '2') }), room()]);
  ctx.ids = ids;
  ctx.ed.sel = new Set(ids);
  ctx.ed.run('SAHNE');
  ctx.st = stateOf(ctx.doc);
  ctx.study = ctx.st.studies.at(-1);
  return ctx;
}
test('kayıtlar: SAHNE / SAHNEGRUP / SAHNEHESAP / DALIDENETIM (Türkçe takma adlar), _lgrp XDATA alanı, dali kural paketi, sekme', () => {
  for (const c of ['SAHNE', 'SAHNELER', 'ISIKSAHNE', 'IŞIKSAHNE', 'LIGHTSCENE']) assert.equal(registry.commands[c], 'lscene');
  for (const c of ['SAHNEGRUP', 'KONTROLGRUBU', 'LIGHTGROUP']) assert.equal(registry.commands[c], 'lscenegroup');
  for (const c of ['SAHNEHESAP', 'SCENERECALC']) assert.equal(registry.commands[c], 'lscenerecalc');
  for (const c of ['DALIDENETIM', 'DALİDENETİM', 'DALICHECK']) assert.equal(registry.commands[c], 'dalicheck');
  assert.ok(registry.tabs.some((t) => t.key === 'sahne'));
  assert.ok(registry.nativeHooks.some((k) => k.key === 'scenes'));
  assert.ok(getPack('dali'));
  const f = registry.xdataFields.find((x) => x.key === '_lgrp');
  const e = { type: 'INSERT', _lgrp: { g: 'Pencere', l: 'D1', a: 7, junk: 1 } };
  const s = f.get(e);
  assert.equal(s, JSON.stringify({ g: 'Pencere', l: 'D1', a: 7 }));
  const back = { type: 'INSERT' }; f.set(back, s);
  assert.deepEqual(back._lgrp, { g: 'Pencere', l: 'D1', a: 7 });
  assert.ok(entityXdataItems(new CadDocument(), e, new Map()).some(([c, v]) => c === 1000 && v === '_lgrp'));
});

test('SAHNE: devreye göre iki kontrol grubu, tam sahne = tüm armatürler, karartılmış sahne = akı çarpanlı doğrudan hesap', () => {
  const { study, msgs } = build();
  assert.ok(study, msgs.join(' | '));
  assert.ok(study.perGroup, study.issues.join('; '));
  assert.deepEqual(study.groups.map((g) => [g.id, g.n, g.src]), [['C:P1/1', 2, 'devre'], ['C:P1/2', 1, 'devre']]);
  assert.equal(study.lums.length, 3);
  assert.equal(study.stale.stale, false);
  assert.ok(msgs.some((m) => m.includes('2 kontrol grubu')));
  // beklenen: izotrop tip, h = 2,8 m, MF 0,8; doğrudan hesap (alt sahne akı çarpanlarıyla)
  const T = { id: 'A', ph: { format: 'elle', sym: 'rot', planes: [{ a: 0, v: [1000, 1000] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] } };
  const pts = [[1, 1, 1], [3, 1, 1], [2, 3, 0.3]]; // x, y, akı çarpanı (P1/1: 1, P1/2: 0,3)
  const sc = newScene('Sunum', 1, { 'C:P1/2': 0.3 });
  const r = sceneResult(study, sc);
  const f = study.field;
  const direct = prepareScene(pts.map(([x, y, k]) => ({ x, y, z: 2.8, type: T, fluxScale: k })), [T], { MF: 0.8 });
  // izotrop fotometri dosyası 1000 cd'yi 10 klm başına 100 cd/klm ile verir (Φ = 10 klm) → I = 1000 cd
  for (let j = 0; j < f.ny; j++) for (let i = 0; i < f.nx; i++) {
    const k = j * f.nx + i;
    if (!f.mask[k]) continue;
    const E = illuminanceAt(direct, [(f.ox + f.sx * i) / 1000, (f.oy + f.sy * j) / 1000, 0.8], 'Eh');
    near(r.values[k], E, 1e-3 * E + 1e-6, `nokta ${k}`);
  }
  const full = sceneResult(study, study.scenes[0]);
  assert.ok(full.stats.Eavg > r.stats.Eavg);
});

test('bayatlama: taşı → bayat, geri al → güncel; sil / alana ekle / tip değişimi; toplu yeniden hesap yeni armatürü içerir', () => {
  const { doc, ids, study, S } = build();
  doc.transformIds('taşı', [ids[0]], [1, 0, 0, 1, 100, 0]);
  recheckAll(doc);
  assert.equal(study.stale.stale, true);
  assert.equal(study.stale.counts.changed, 1);
  assert.equal(staleCount(doc), 1);
  doc.undo();
  recheckAll(doc);
  assert.equal(study.stale.stale, false, JSON.stringify(study.stale));
  // sil
  doc.deleteIds('sil', [ids[2]]);
  recheckAll(doc);
  assert.equal(study.stale.counts.deleted, 1);
  doc.undo();
  recheckAll(doc);
  assert.equal(study.stale.stale, false);
  // alana yeni armatür (dışarıdaki sayılmaz)
  doc.addEntities('dış', [ins(9000, 9000)]);
  recheckAll(doc);
  assert.equal(study.stale.stale, false);
  doc.addEntities('iç', [ins(2000, 2000, { attribs: at('P1', '3') })]);
  recheckAll(doc);
  assert.equal(study.stale.counts.added, 1);
  // tip değişimi (FOTOMETRİ Φ)
  S.types[0].phi = 5000;
  recheckAll(doc);
  assert.equal(study.stale.counts.types, 1);
  const r = recalcStale(doc);
  assert.equal(r.ok.length, 1);
  assert.equal(study.stale.stale, false);
  assert.equal(study.lums.length, 4);
  assert.deepEqual(study.groups.map((g) => g.id), ['C:P1/1', 'C:P1/2', 'C:P1/3']);
  assert.equal(recalcStale(doc).ok.length, 0);
});

test('değişiklik kancası: düzenleme sonrası çalışma kendiliğinden bayatlar ve kullanıcıya bildirilir', async () => {
  const { doc, ids, study, msgs } = build();
  doc.modifyIds('döndür', [ids[1]], (e) => { e.rotation = 0.5; });
  await sleep(250);
  assert.equal(study.stale.stale, true);
  assert.ok(msgs.some((m) => m.includes('bayatladı') && m.includes(study.name)));
  // SAHNEHESAP
  const H = registry.actions.lscenerecalc;
  const ctx = { app: { message: (m) => msgs.push(m) } };
  H(null, ctx.app);
  assert.equal(study.stale.stale, false);
  assert.ok(msgs.at(-1).includes('yeniden hesaplandı: 1'));
});

test('değişiklik kancası: alan dışındaki armatür alana taşınınca çalışma bayatlar ve bildirilir', async () => {
  const ctx = setup();
  const ids = ctx.doc.addEntities('armatür', [ins(1000, 1000, { attribs: at('P1', '1') }), ins(3000, 1000, { attribs: at('P1', '1') }), room()]);
  const [outId] = ctx.doc.addEntities('armatür', [ins(9000, 9000, { attribs: at('P1', '1') })]);
  ctx.ed.sel = new Set(ids);
  ctx.ed.run('SAHNE');
  const study = stateOf(ctx.doc).studies.at(-1);
  assert.equal(study.stale.stale, false);
  ctx.doc.transformIds('tasi', [outId], [1, 0, 0, 1, -7000, -7000]);
  await sleep(300);
  assert.equal(study.stale.stale, true);
  assert.equal(study.stale.counts.added, 1);
  assert.ok(ctx.msgs.some((m) => m.includes('bayatladı') && m.includes(study.name)));
});

test('SAHNEGRUP: elle kontrol grubu armatürde saklanır (geri alınabilir) ve grubu devreden önce belirler', async () => {
  const { doc, ed, ids, study, dialogs } = build();
  ed.sel = new Set([ids[2]]);
  ed.run('SAHNEGRUP');
  const dlg = dialogs.at(-1);
  const inputs = find(dlg, (n) => n.tag === 'input');
  inputs[0].value = 'Pencere';
  inputs[1].value = '4';
  button(dlg, 'Uygula').attrs.onclick();
  const e = doc.items.get(ids[2]).e;
  assert.deepEqual(e._lgrp, { g: 'Pencere', a: 4 });
  recheckAll(doc);
  assert.equal(study.stale.counts.changed, 1); // grup değişimi parmak izine girer
  recalcStale(doc);
  assert.deepEqual(study.groups.map((g) => g.name), ['Pencere', 'P1/1']);
  // hatalı adres
  ed.sel = new Set([ids[0]]);
  ed.run('SAHNEGRUP');
  const d2 = dialogs.at(-1);
  find(d2, (n) => n.tag === 'input')[1].value = '99';
  button(d2, 'Uygula').attrs.onclick();
  assert.equal(doc.items.get(ids[0]).e._lgrp, undefined);
  doc.undo(); // SAHNEGRUP geri alınır
  assert.equal(doc.items.get(ids[2]).e._lgrp, undefined);
});

test('.vcad gidiş-dönüş: çalışma, sahneler, grup sonuçları ve DALI hatları korunur; yüklenen çizimde bayat değil', () => {
  const { doc, study, st } = build();
  study.scenes.push(newScene('Gece', 0.1));
  st.dali.lines.push(normalizeLine({ id: 'D1', name: 'Kat', psuMA: 200, lenM: 50 }));
  st.dali.groupLine['C:P1/1'] = 'D1';
  const nat = JSON.parse(JSON.stringify(doc.toNative()));
  assert.ok(nat.docExt.scenes);
  const d2 = new CadDocument();
  d2.loadNative(nat, 'kopya.vcad');
  const s2 = stateOf(d2);
  assert.equal(s2.studies.length, 1);
  const b = s2.studies[0];
  assert.equal(b.scenes.length, 2);
  assert.ok(b.perGroup);
  near(sceneResult(b, b.scenes[1]).stats.Eavg, sceneResult(study, study.scenes[1]).stats.Eavg, 1e-3);
  assert.equal(s2.dali.groupLine['C:P1/1'], 'D1');
  recheckAll(d2);
  assert.equal(b.stale.stale, false, JSON.stringify(b.stale));
});

test('DALI: akım bütçesi bulgusu doğrudan ve kural motoru ("dali" paketi) üzerinden; hat yoksa bulgu yok', () => {
  const { doc, st } = build();
  assert.deepEqual(daliCheck(doc), []);
  st.dali.lines.push(normalizeLine({ id: 'D1', name: 'Kat 1', psuMA: 4, lenM: 10, mm2: 1.5 }));
  st.dali.groupLine['C:P1/1'] = 'D1';
  st.dali.groupLine['C:P1/2'] = 'D1';
  const list = daliCheck(doc);
  assert.deepEqual(list.map((f) => f.code), ['DALI.AKIM']); // 3 × 2 mA = 6 mA > 4 mA
  assert.equal(list[0].refs.uids.length, 3);
  const res = evaluate(createContext({ doc, project: { list: [] } }), { packs: ['dali'] });
  assert.deepEqual(res.findings.map((f) => [f.code, f.severity, f.pack]), [['DALI.AKIM', 'error', 'dali']]);
  assert.equal(res.errors.length, 0);
});

test('sekme: bayat rozeti, sahne düzeyi kaydırıcısı anında sonuç verir, çizime yazma', async () => {
  const { doc, ids, study } = build();
  const root = el('div');
  renderTab(root);
  assert.ok(text(root).includes('[güncel]'));
  // kaydırıcı: P1/2 grubunu kapat
  const range = find(root, (n) => n.tag === 'input' && n.attrs.type === 'range');
  assert.equal(range.length, 2);
  const before = sceneResult(study, study.scenes[0]).stats.Eavg;
  range[1].attrs.oninput({ target: { value: '0' } });
  assert.equal(study.scenes[0].levels['C:P1/2'], 0);
  assert.ok(sceneResult(study, study.scenes[0]).stats.Eavg < before);
  // çizime yaz
  const n0 = doc.items.size;
  const n = writeScene(doc, study, study.scenes[0], { contours: true });
  assert.equal(doc.items.size, n0 + n);
  assert.ok([...doc.items.values()].some((it) => it.e.layer === 'E-AYD-SAHNE' && it.e.type === 'MTEXT'));
  // yeniden yaz: eskisi kalkar ve sayısı bildirilir
  let old = 0; writeScene(doc, study, study.scenes[0], { contours: true, onRemoved: (k) => { old = k; } });
  assert.equal(old, n); assert.equal(doc.items.size, n0 + n);
  // taşı → rozet
  doc.transformIds('taşı', [ids[0]], [1, 0, 0, 1, 0, 50]);
  recheckAll(doc);
  renderTab(root);
  assert.ok(text(root).includes('[BAYAT]'));
  assert.ok(text(root).includes('Bayatları yeniden hesapla (1)'));
  button(root, 'Bayatları yeniden hesapla').attrs.onclick();
  assert.equal(study.stale.stale, false);
  await sleep(200); // zamanlanmış denetim
  assert.equal(study.stale.stale, false);
});

test('bayatlama: kapsayıcı blok / dizi içindeki armatür değişince sonuç bayatlar, geri alınca güncel; eski kayıt boşuna bayatlamaz', async () => {
  const { doc, ed } = setup();
  const def = (x) => ({ name: 'ODA_TIPI', basePoint: { x: 0, y: 0, z: 0 }, entities: [ins(x, 1000), ins(3000, 1000)] });
  doc.blocks.set('ODA_TIPI', def(1000));
  ed.sel = new Set(doc.addEntities('blok', [ins(0, 0, { name: 'ODA_TIPI', xScale: 1, yScale: 1, zScale: 1 }), room()]));
  ed.run('SAHNE');
  const study = stateOf(doc).studies.at(-1);
  assert.ok(study.perGroup, study.issues.join('; '));
  assert.equal(study.stale.stale, false);
  // blok düzenleyici gibi: nesne değişikliği yok, blok tanımı işlem kancasıyla değişir
  const set = (x) => doc.blocks.set('ODA_TIPI', def(x));
  set(2000); doc.commit('blok düzenle', [], { undo: () => set(1000), redo: () => set(2000) });
  await sleep(250);
  assert.equal(study.stale.stale, true); assert.equal(study.stale.counts.changed, 1);
  doc.undo(); await sleep(250);
  assert.equal(study.stale.stale, false);
  doc.redo(); await sleep(250);
  assert.equal(study.stale.stale, true);
  recalcStale(doc); assert.equal(study.stale.stale, false);
  // içerik parmak izi olmayan eski kayıt
  study.lums = study.lums.map((l) => ({ ...l, fp: l.fp.split('|')[0] }));
  recheckAll(doc); assert.equal(study.stale.stale, false);
});
