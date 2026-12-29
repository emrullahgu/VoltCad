// rc5 son deneme: BOYUTLANDIR "Uygula"dan sonra plandaki linye etiketi eski kabloyu gösteriyordu; aynı çiftin seçicilik yargısı
// PANO / PDF ile BOYUTLANDIR'da farklıydı; BARAKUVVET sonucunda çevrilmeyen yazı vardı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, registry, settle } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { ensureAttdefs, setAttr } from '../src/electrical.js';
import { auditInstallation, routeEntities, commitCables } from '../src/autocircuit.js';
import { cableLabels, labelDrift, labelUpdates, hasPlacedSchedule } from '../src/routelabel.js';
import { runPrecheck } from '../src/precheck.js';
import { createContext, evaluate } from '../src/rules.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { selectivity, levelText, levelTextOut } from '../src/selectivity.js';
import { evaluatePair, pairText } from '../src/tcc/coord.js';
import { tccFromLegacy } from '../src/tcc/devices.js';
import { dimensionProject } from '../src/net/dimension.js';
import { computeProject } from '../src/panel.js';
import { busbarForces, summaryText } from '../src/busbar-calc.js';
import { setLang, setOutLang, addCatalog } from '../src/i18n.js';
import fs from 'node:fs';
import '../src/ext/dimension.js';
import '../src/ext/autocircuit.js';
import '../src/ext/blocks.js';

const devre = (o = {}) => ({ no: '3', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 70, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16, rcd: true, rcdIdn: 30, rcdType: 'A', ...o });
function kur(c = {}, text = null) {
  const doc = new CadDocument(); doc.units = 4; doc.addLayer('E-LINYE', '#ff5050');
  const pn = { ...newPanel(), name: 'TP-1', ks: 1, supply: 'trafo', Ze: 0.2, Ik3: 4, Icn: 6, feeder: { cable: 'NYY 5x16', L: 5, S: 16, mat: 'Cu' }, circuits: [devre(c)] };
  const list = [pn], name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', layer: '0', name, insertionPoint: { x: 70000, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 };
  setAttr(doc, e, 'PANO', 'TP-1'); setAttr(doc, e, 'DEVRE', '3'); setAttr(doc, e, 'GUC', '2000');
  const [r, l] = routeEntities('TP-1/3', [[0, 0], [70000, 0]], { cable: 'NYM 3x2,5', textHeight: 250 });
  if (text != null) l.text = text;
  doc.commit('kur', [{ id: 's', before: null, after: e }, { id: 'r', before: null, after: r }, { id: 'l', before: null, after: l }]);
  return { doc, pn, list, metin: () => doc.items.get('l').e.text };
}
const boyutlandir = async (H) => {
  const f = await openDialog(H, () => registry.actions.dimdialog(H.editor, H.app)); H.iletiler = []; H.toast = (m) => H.iletiler.push(String(m));
  f.querySelectorAll('button').find((b) => b.textContent === 'Uygula').fire('click'); await settle(); return H.iletiler.join('\n');
};
const degistir = (doc, id, fn) => { const before = doc.items.get(id).e, after = structuredClone(before); fn(after); doc.commit('d', [{ id, before, after }]); };

test('Uygula: etiket cetvelle birlikte tek adımda değişir ve geri alınır', async () => {
  const p = kur(), H = setup(p.list, p.doc), m = await boyutlandir(H);
  const yeni = p.pn.circuits[0].cable; assert.notEqual(yeni, 'NYM 3x2,5');
  assert.equal(p.metin(), `TP-1/3  ${yeni}`); assert.match(m, /Güncellenen linye etiketi: 1/); assert.doesNotMatch(m, /silip yeniden/);
  p.doc.undo(); assert.equal(p.metin(), 'TP-1/3  NYM 3x2,5'); assert.equal(p.pn.circuits[0].cable, 'NYM 3x2,5'); assert.equal(p.pn.circuits[0].S, 2.5);
  p.doc.redo(); assert.equal(p.metin(), `TP-1/3  ${yeni}`); assert.equal(p.pn.circuits[0].cable, yeni);
});
test('Uygula: tali pano beslemesi de aynı adımda geri alınır', () => {
  const p = kur(), H = { project: () => ({ list: p.list }), saveProject() {} };
  commitCables(H, p.doc, 'x', (l) => { l[0].feeder.S = 25; l[0].feeder.Spe = 16; return 1; });
  assert.equal(p.pn.feeder.S, 25); p.doc.undo(); assert.equal(p.pn.feeder.S, 16); assert.ok(!('Spe' in p.pn.feeder)); p.doc.redo(); assert.equal(p.pn.feeder.S, 25);
});
test('Uygula: elle değiştirilen etikete dokunulmaz, adıyla bildirilir; yerleştirilmiş şema söylenir', async () => {
  for (const s of ['TP-1/3  NYM 3x4', 'TP-1/3  NYM 3x2,5 (sıva altı)']) {
    const p = kur({}, s); p.doc.commit('t', [{ id: 't', before: null, after: { type: 'TEXT', layer: 'E-TEK-HAT', text: 'x', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 1 } }]);
    const m = await boyutlandir(setup(p.list, p.doc));
    assert.equal(p.metin(), s); assert.match(m, /Güncellenmeyen etiketler: TP-1\/3: .*elle yazılmış/); assert.match(m, /SEMAGUNCELLE ile yerinde yenileyin/); // METRAJ tablosu da artık yerinde yenilenir: silip yeniden yerleştirmek gerekmez
  }
});
test('Etiket farkı: PANO, TESISATDENETIM, DENETLE, kurallar ve ön kontrol iki değeri de yazar; "Çizimden güncelle" giderir', async () => {
  const p = kur({ cable: 'NYM 3x6', S: 6 }), H = setup(p.list, p.doc), bekle = /TP-1\/3: çizimdeki etikette NYM 3x2,5, cetvelde NYM 3x6/;
  assert.equal(auditInstallation(p.doc, { list: p.list }).labels.length, 1);
  assert.match((await openDialog(H, () => registry.actions.audit(H.editor, H.app))).textContent, bekle);
  assert.ok(evaluate(createContext({ doc: p.doc, project: { list: p.list } }), {}).findings.some((x) => x.code === 'NET.LABEL' && bekle.test(x.message)));
  assert.ok(runPrecheck({ doc: p.doc, project: { list: p.list, source: null }, profile: 'genel' }).items.some((x) => bekle.test(x.message)));
  const cmd = Object.entries(registry.commands).find(([k]) => k === 'TESISATDENETIM')?.[1];
  assert.match((await openDialog(H, () => registry.actions[cmd?.action || cmd](H.editor, H.app))).textContent, bekle);
  const f = await openDialog(H, panelDialog); assert.match(f.querySelector('.result').textContent, bekle);
  f.querySelectorAll('button').find((b) => b.textContent === 'Çizimden güncelle').fire('click');
  assert.equal(p.metin(), 'TP-1/3  NYM 3x6'); assert.doesNotMatch(f.querySelector('.result').textContent, /çizimdeki etikette/);
});
test('Etiket: kilitli katman, blok, ek açıklama, sayı biçimi ve ölçüm etiketi', () => {
  const p = kur({ cable: 'NYM 3x6', S: 6 });
  p.doc.layers.get('E-LINYE').locked = true; assert.equal(labelUpdates(p.doc, p.list).changes.length, 0); assert.ok(labelDrift(p.doc, p.list)[0].locked);
  p.doc.layers.get('E-LINYE').locked = false;
  degistir(p.doc, 'l', (e) => { e._anno = { paper: { h: 2.5 }, scales: ['1:100'], k: 100 }; });
  const a = labelUpdates(p.doc, p.list).changes[0].after; assert.equal(a._anno.k, 100); assert.equal(a.textHeight, 250);
  // yazım farkı fark değildir
  for (const s of ['TP-1/3  NYM 3x6.0', 'TP-1/3  NYM 3 x 6', 'TP-1/3 mutfak']) { degistir(p.doc, 'l', (e) => { e.text = s; }); assert.equal(labelDrift(p.doc, p.list).length, 0, s); }
  // eski çizim (işaretsiz) ve güzergâh ölçümü etiketi: boy korunur
  degistir(p.doc, 'l', (e) => { delete e._autoCable; delete e._circuitLabel; e.layer = 'E-KABLO-ETIKET'; e.text = 'TP-1/3 NYM 3x2.5 L=1.250,5 m'; });
  assert.equal(labelUpdates(p.doc, p.list).changes[0].after.text, 'TP-1/3 NYM 3x6 L=1.250,5 m');
  // blok içindeki etiket yalnız bildirilir
  p.doc.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0 }, entities: [structuredClone(p.doc.items.get('l').e)] });
  p.doc.commit('b', [{ id: 'l', before: p.doc.items.get('l').e, after: null }, { id: 'b', before: null, after: { type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  const u = labelUpdates(p.doc, p.list); assert.equal(u.changes.length, 0); assert.equal(u.skipped[0].block, 'B1'); assert.equal(cableLabels(p.doc, p.list).length, 1);
});

const M = (curve, In) => ({ kind: 'MCB', curve, In });
test('Seçicilik C20 / B16: örtüşme 1,13·20 = 22,6 A ile 1,45·16 = 23,2 A arasında başlar; her yerde "seçici değil"', () => {
  // Elle: B16 23,2 A'e kadar 1 saatte açmayabilir, C20 22,6 A'den sonra açabilir → ≈ 23 A'den sonra güvence yok. Ik = 6 kA
  const s = selectivity(M('C', 20), M('B', 16), 6000), e = evaluatePair(tccFromLegacy(M('C', 20)), tccFromLegacy(M('B', 16)), { Ikmax: 6000 });
  assert.equal(s.level, 'yok'); assert.equal(e.level, 'yok'); assert.ok(s.Is >= 22.6 && s.Is <= 23.2, `${s.Is}`); assert.equal(Math.round(e.Is), 23);
  for (const x of [levelText(s), levelTextOut(s), pairText(e)]) assert.match(x, /seçici değil — bantlar 23 A'den itibaren örtüşüyor/);
  assert.equal(selectivity(M('C', 63), M('B', 16), 6000).level, 'kısmi'); assert.equal(selectivity(M('C', 63), M('B', 16), 6000).Is, 315);
});
test('Seçicilik: PANO ile BOYUTLANDIR bütün devrelerde aynı düzey', () => {
  let n = 0;
  for (const mainIn of [20, 25, 40, 63]) for (const curve of ['B', 'C']) for (const In of [6, 10, 16, 20]) for (const Ik3 of [0.3, 6]) {
    const p = kur({ In, curve }); Object.assign(p.pn, { mainIn, mainCurve: 'C', Ik3, Ze: '' });
    const R = dimensionProject({ list: p.list, source: null }, { settings: { onlyIncrease: true } }), a = computeProject(p.list).get('TP-1').rows[0].sel, b = R.selectivity.find((x) => x.no === '3');
    if (!a || !b || b.level === 'bilinmiyor' || R.changes.some((c) => c.In != null)) continue;
    n++; assert.equal(b.level, a.level, `C${mainIn}/${curve}${In} Ik ${Ik3}: ${a.level} / ${b.level}`);
  }
  assert.ok(n > 30, `${n}`);
});
test('Seçicilik metninde kA ondalığı arayüz dilinde', () => {
  assert.match(pairText({ level: 'kısmi', Is: 6820, Ikmax: 9150, basis: 'eğri', notes: [] }), /6,82 kA.*9,15 kA/);
});
test('BARAKUVVET özeti: mesnet sonucu çevrilir', () => {
  const s = { phases: 3, ip: 20, l: 0.5, a: 0.1, b: 10, d: 40, n: 1, mat: 'Cu', support: 'c3', Fsupport: 1e5 };
  assert.match(summaryText(busbarForces(s)), /\(mesnet uygun\)/);
  addCatalog('de', JSON.parse(fs.readFileSync(new URL('../src/locales/de/u-rc5-etiket.json', import.meta.url), 'utf8')));
  setLang('de'); setOutLang('de');
  try { assert.match(summaryText(busbarForces(s)), /\(Stütze ausreichend\)/); assert.match(summaryText(busbarForces({ ...s, Fsupport: 1 })), /\(Stütze nicht ausreichend\)/); } finally { setLang('tr'); setOutLang('tr'); }
});
test('Uygula: yinelenen ve boş numaralı satırlar geri alınınca birbirine karışmaz, satır sırası değişmez', () => {
  const p = kur(), H = { project: () => ({ list: p.list }), saveProject() {} };
  p.pn.circuits = [devre({ no: '7', desc: 'Mutfak' }), devre({ no: '7', desc: 'Salon', cable: 'NYM 3x4', S: 4 }), devre({ no: '', desc: 'x' }), devre({ no: '', desc: 'y', cable: 'NYM 3x1,5', S: 1.5 }), devre()];
  const once = structuredClone(p.pn.circuits);
  commitCables(H, p.doc, 'x', (l) => { for (const i of [1, 2]) Object.assign(l[0].circuits[i], { cable: 'NYM 3x6', S: 6 }); return 1; });
  const sonra = structuredClone(p.pn.circuits);
  p.doc.undo(); assert.deepEqual(p.pn.circuits, once); p.doc.redo(); assert.deepEqual(p.pn.circuits, sonra);
});
test('Yerleştirilmiş şema blok yapılınca da eskidiği söylenir; sembol bloğu şema sayılmaz', () => {
  const p = kur(); assert.equal(hasPlacedSchedule(p.doc), false);
  p.doc.blocks.set('SEMA', { name: 'SEMA', basePoint: { x: 0, y: 0 }, entities: [{ type: 'TEXT', layer: 'E-TEK-HAT', text: 'NYM 3x2,5', startPoint: { x: 0, y: 0 }, endPoint: { x: 0, y: 0 }, textHeight: 1 }] });
  p.doc.commit('b', [{ id: 'b', before: null, after: { type: 'INSERT', layer: '0', name: 'SEMA', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, rotation: 0 } }]);
  assert.equal(hasPlacedSchedule(p.doc), true);
});
test('Elle değiştirilen etiket .vcad ve DXF kaydından sonra da elle yazılmış sayılır', async () => {
  const p = kur({ cable: 'NYM 3x6', S: 6 }); degistir(p.doc, 'l', (e) => { e.text = 'TP-1/3  NYM 3x4'; });
  const v = new CadDocument(); v.loadNative(JSON.parse(JSON.stringify(p.doc.toNative())), 'a');
  assert.equal(labelUpdates(v, p.list).changes.length, 0);
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web'), { normalizeLibredwg } = await import('../src/normalize.js'), { writeDxf2004 } = await import('../src/dxf2004.js');
  await import('../src/ext/dxfcompat.js');
  const lib = await LibreDwg.create((await import('node:url')).fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const oku = (doc) => {
    const buf = Buffer.from(writeDxf2004(doc), 'latin1'), ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF), db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
    const d = new CadDocument();
    d.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, entities: db.entities, blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })) }, 'a.dxf');
    return d;
  };
  const a = labelUpdates(oku(p.doc), p.list); assert.equal(a.changes.length, 0); assert.equal(a.skipped[0].hand, true);
  degistir(p.doc, 'l', (e) => { e.text = 'TP-1/3  NYM 3x2,5'; });
  assert.equal(labelUpdates(oku(p.doc), p.list).changes[0].after.text, 'TP-1/3  NYM 3x6'); // programın etiketi dönüşte de güncellenir
});
test('Yinelenen devre numarası: etiket satırlardan birine uyuyorsa fark değildir; uymuyorsa yalnız bildirilir', () => {
  const p = kur({}, 'TP-1/3  NYM 3x4'); degistir(p.doc, 'l', (e) => { delete e._autoCable; });
  p.pn.circuits.push(devre({ desc: 'Salon', cable: 'NYM 3x4', S: 4 }));
  assert.equal(labelDrift(p.doc, p.list).length, 0);
  p.pn.circuits[1].cable = 'NYM 3x6';
  const u = labelUpdates(p.doc, p.list); assert.equal(u.changes.length, 0); assert.equal(u.skipped[0].panel, 'NYM 3x2,5 / NYM 3x6');
});
