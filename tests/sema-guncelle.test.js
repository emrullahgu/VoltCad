// SEMAGUNCELLE: çizime yerleştirilmiş eski tek hat, cetvel, kolon şeması ve KORUMA grafiği yerinde yenilenir; yazdırmadan önce uyarılır
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel, panelEntities, riserEntities } from '../src/panel.js';
import { renamePanel } from '../src/panelkeys.js';
import { evaluate, createContext } from '../src/rules.js';
import { exampleState, chartEntities, chartModel, coordinate } from '../src/mvprot.js';
import { rotate, translate } from '../src/geometry.js';
import { chartMark, riserMark } from '../src/panelmark.js';
import { buildSample } from '../src/samples/index.js';
import { placeSld } from '../src/ext/pvelec.js';

const devre = (no, P) => ({ no, desc: `Yük ${no}`, kind: 'diger', phase: '3F', P, cos: 0.95, L: 20, S: 10, cable: 'NYY 5x10', In: 0, curve: 'C' });
const kur = () => {
  const S = cizim(), { doc } = S, project = { cur: 0, ext: {}, source: { kind: 'trafo', Sr: 400, uk: 4, Pk: 4.6, SkQ: 250, Ur: 400, c: 1.1 }, list: [
    { ...newPanel(), name: 'ADP', supply: 'trafo', Icn: 25, feeder: { cable: 'NYY 4x95+50', S: 95, L: 10, mat: 'Cu' }, circuits: [devre('1', 10)] },
    { ...newPanel(), name: 'TP-1', parent: 'ADP', Icn: 25, feeder: { cable: 'NYY 5x16', S: 16, L: 20, mat: 'Cu' }, circuits: [devre('1', 12), devre('2', 8)] }] };
  setHost({ ...getHost(), project: () => project, saveProject() {} });
  const tek = doc.addEntities('tek', panelEntities(doc, project.list[1], [100, 50], 2.5, project.list, project.source).entities);
  const kolon = doc.addEntities('kolon', riserEntities(doc, project.list, [2000, 0], 5, project.source).entities);
  return { ...S, S, project, tek, kolon, c: project.list[1].circuits[0] };
};
const bulgu = (doc, project) => evaluate(createContext({ doc, project }), {}).findings.filter((f) => /CIZIMESKI$/.test(f.code));
const ents = (doc, sil = []) => doc.order.map((id) => { const { uid, handle, ...e } = doc.items.get(id).e; void uid; void handle; for (const k of sil) delete e[k]; return JSON.parse(JSON.stringify(e, (_, v) => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 + 0 : v))); });
const beklenen = (project, at, h, i = 1) => panelEntities(new CadDocument(), project.list[i], at, h, project.list, project.source).entities;
const yazilar = (l) => l.filter((e) => e.type === 'TEXT').map((e) => e.text).sort();

test('eskiyen tek hat ve kolon şeması aynı yerde yenilenir; elle eklenen nesne kalır; tek geri alma adımıdır', () => {
  const { S, doc, project, c } = kur(), [el] = doc.addEntities('el', [{ type: 'LINE', layer: 'E-TEK-HAT', startPoint: { x: 110, y: 40 }, endPoint: { x: 150, y: 30 } }]);
  c.P = 30; c.desc = 'Kompresör'; assert.equal(bulgu(doc, project).length, 2);
  const once = ents(doc), n = doc.undoStack.length;
  S.go('SEMAGUNCELLE');
  assert.deepEqual(bulgu(doc, project), []); assert.ok(doc.items.has(el)); assert.equal(doc.undoStack.length, n + 1);
  assert.match(S.msg, /2 şema yerinde yenilendi/);
  const tek = doc.order.map((id) => doc.items.get(id).e).filter((e) => e._panoCiz?.startsWith('tek'));
  assert.equal(tek.length, 1); assert.deepEqual([tek[0].startPoint.x, tek[0].startPoint.y, tek[0].textHeight], [100, 50, 4]);
  assert.deepEqual(yazilar(ents(doc).filter((e) => /E-(TEK-HAT|CETVEL)/.test(e.layer))), yazilar(beklenen(project, [100, 50], 2.5)));
  doc.undo(); const key = (l) => l.map((e) => JSON.stringify(e)).sort(); assert.deepEqual(key(ents(doc)), key(once));
  doc.redo(); assert.deepEqual(bulgu(doc, project), []);
  S.go('SEMAGUNCELLE'); assert.match(S.msg, /Yenilenecek şema yok/); assert.equal(doc.undoStack.length, n + 1);
});

test('taşınmış, döndürülmüş, ölçeklenmiş, katmanı değiştirilmiş ve kopyalanmış şema kendi yerinde ve katmanında yenilenir', async () => {
  const { S, doc, project, tek, c } = kur(); doc.addLayer('PAFTA-2', '#ff0000');
  const kop = doc.transformIds('kopya', tek, translate(900, 0), true); // aynı üyelik anahtarını taşır
  doc.transformIds('döndür', tek, rotate(Math.PI / 2)); doc.transformIds('ölçek', tek, [2, 0, 0, 2, 0, 0]);
  doc.modifyIds('katman', kop.filter((id) => doc.items.get(id).e.layer === 'E-CETVEL'), (e) => { e.layer = 'PAFTA-2'; });
  const d = await dxfRoundtrip(doc); assert.equal([...d.items.values()].filter(({ e }) => e._cizim).length, [...doc.items.values()].filter(({ e }) => e._cizim).length);
  c.P = 25; S.go('SEMAGUNCELLE'); assert.deepEqual(bulgu(doc, project), []);
  const bas = S.all('TEXT').filter((e) => e._panoCiz?.startsWith('tek')).sort((a, b) => a.startPoint.x - b.startPoint.x), yuv = (v) => Math.round(v * 1e3) / 1e3;
  assert.deepEqual(bas.map((e) => [yuv(e.startPoint.x), yuv(e.startPoint.y), yuv(e.textHeight), yuv(e.rotation)]), [[-100, 200, 8, 1.571], [1000, 50, 4, 0]]);
  const E = beklenen(project, [0, 0], 2.5), say = (f) => E.filter(f).length;
  assert.equal(S.all().filter((e) => e.layer === 'PAFTA-2').length, say((e) => e.layer === 'E-CETVEL')); assert.equal(S.all().filter((e) => e.layer === 'E-TEK-HAT').length, 2 * say((e) => e.layer === 'E-TEK-HAT'));
});

test('yenilenemeyen şemaya dokunulmaz ve nedeni söylenir: silinmiş pano, kilitli katman, eski sürüm, aynalanmış', () => {
  const { S, doc, project, tek, kolon, c } = kur();
  c.P = 30; doc.layers.get('E-CETVEL').locked = true; doc.modifyIds('eski', kolon, (e) => { delete e._cizim; });
  const once = ents(doc); S.go('SEMAGUNCELLE');
  assert.match(S.msg, /TP-1: tek hat ve cetvel \(kilitli katman\)/); assert.match(S.msg, /kolon şeması \(eski sürümde/); assert.deepEqual(ents(doc), once);
  doc.layers.get('E-CETVEL').locked = false; doc.transformIds('ayna', tek, [-1, 0, 0, 1, 0, 0]); S.go('SEMAGUNCELLE'); assert.match(S.msg, /aynalanmış/);
  project.list.pop(); S.go('SEMAGUNCELLE'); assert.match(S.msg, /kaynağı projede yok/);
  doc.modifyIds('işaretsiz', [tek[0], kolon[0]], (e) => { delete e._panoCiz; });
  const f = bulgu(doc, project); assert.deepEqual(f.map((x) => x.severity), ['unchecked', 'unchecked']); assert.match(f[0].message, /güncelliği kontrol edilemedi/);
});

test('pano adı değişince şema yeni adıyla yenilenir; ad geri alınınca işaret de döner', () => {
  const { S, doc, project } = kur();
  renamePanel({ project: () => project, doc, pn: project.list[1], to: 'TP-9' }); assert.equal(bulgu(doc, project).length, 2);
  S.go('SEMAGUNCELLE'); assert.deepEqual(bulgu(doc, project), []); assert.ok(S.all('TEXT').some((e) => /^TP-9 TEK HAT/.test(e.text))); assert.ok(!S.all('TEXT').some((e) => /TP-1/.test(e.text)));
  doc.undo(); doc.undo(); assert.deepEqual(bulgu(doc, project), []);
});

test('KORUMA grafiği: ayar değişince bildirilir, yerinde yenilenir; işaretsiz eski grafik "kontrol edilemedi"', () => {
  const { S, doc, project } = kur(); project.ext.mvprot = exampleState();
  S.go('mvprotplace', '300', [500, 500]);
  assert.deepEqual(bulgu(doc, project), []);
  const g = () => S.all().filter((e) => e.layer === 'E-KORUMA-TCC'), n = g().length, [x0, y0] = [g()[0].vertices[0].x, g()[0].vertices[0].y]; assert.ok(n > 20);
  project.ext.mvprot.devices[0].ph.I1.tms = 0.77;
  let f = bulgu(doc, project); assert.deepEqual(f.map((x) => [x.code, x.severity]), [['PROT.CIZIMESKI', 'warning']]);
  assert.match(registry.staleDrawing(), /KORUMA grafiği eski.*SEMAGUNCELLE/);
  S.go('SEMAGUNCELLE'); assert.deepEqual(bulgu(doc, project), []); assert.equal(registry.staleDrawing(), '');
  assert.ok(Math.hypot(g()[0].vertices[0].x - x0, g()[0].vertices[0].y - y0) < 0.01); assert.deepEqual(yazilar(g()), yazilar(chartEntities(chartModel(project.ext.mvprot, coordinate(project.ext.mvprot, project)))));
  doc.addEntities('eski', chartEntities(chartModel(exampleState()))); assert.deepEqual(bulgu(doc, project), [], 'işaretli grafik varken');
  doc.deleteIds('sil', doc.order.filter((id) => doc.items.get(id).e._panoCiz?.startsWith('koruma'))); f = bulgu(doc, project); assert.deepEqual(f.map((x) => x.severity), ['unchecked']);
});

test('pafta sekmesindeyken çalışmaz: geri alma adımı modeldedir', () => {
  const { S, doc, project, c } = kur(); c.P = 30; S.app.inLayout = true; const n = doc.undoStack.length;
  S.go('SEMAGUNCELLE'); assert.match(S.msg, /Model sekmesine geçin/); assert.equal(doc.undoStack.length, n); assert.equal(bulgu(doc, project).length, 2); S.app.inLayout = false;
});

test('elle kopyalanan parça silinmez; başlığı silinmiş kopya "kontrol edilemedi" olur ve ona dokunulmaz', () => {
  const { S, doc, project, tek, c } = kur(), parca = doc.transformIds('parça', tek.slice(3, 8), translate(0, 400), true);
  const kop = doc.transformIds('kopya', tek, translate(900, 0), true); doc.deleteIds('başlık', [kop[0]]);
  c.P = 30; S.go('SEMAGUNCELLE');
  assert.ok([...parca, ...kop.slice(1)].every((id) => doc.items.has(id))); assert.match(S.msg, /2 şema yerinde yenilendi.*Yenilenemedi: tek hat ve cetvel \(eski sürümde/);
  assert.deepEqual(bulgu(doc, project).map((f) => f.severity), ['unchecked']);
});

test('ayrı taşınmış cetvel yarım yenilenmez; bütünüyle silinmiş cetvel geri gelmez', () => {
  const a = kur(), cet = (doc, l) => l.filter((id) => doc.items.get(id)?.e.layer === 'E-CETVEL');
  a.doc.transformIds('taşı', cet(a.doc, a.tek), translate(0, -500)); a.c.P = 30; const once = ents(a.doc).filter((e) => e.layer !== 'E-KOLON'); a.S.go('SEMAGUNCELLE');
  assert.match(a.S.msg, /TP-1: tek hat ve cetvel \(çoğu silinmiş, parçaları ayrı ayrı taşınmış/); assert.deepEqual(ents(a.doc).filter((e) => e.layer !== 'E-KOLON'), once);
  const b = kur(); b.doc.deleteIds('sil', cet(b.doc, b.tek)); b.c.P = 30; b.S.go('SEMAGUNCELLE');
  assert.deepEqual(bulgu(b.doc, b.project), []); assert.equal(b.S.all().filter((e) => e.layer === 'E-CETVEL').length, 0);
});

test('işaret çizilen her değeri izler: KORUMA cihaz sırası / trafo gerilimi, kolon şemasında bilinmeyen düşüm', () => {
  const m = { Ub: 34.5, I0: 1, I1: 1e4, T0: 0.01, T1: 100, curves: [], marks: [], vlines: [{ I: 500, dev: 'R1' }] }, st = (o) => ({ devices: [{ name: 'T', kind: 'trafo', U1: 34.5, U2: 0.4, ...o }] });
  assert.notEqual(chartMark(m, st()), chartMark(m, st({ U2: 0.42 }))); assert.notEqual(chartMark(m, st()), chartMark({ ...m, vlines: [{ I: 500, dev: 'R2' }] }, st()));
  const r = (o) => new Map([['P', { Pk: 1, ...o }]]); assert.notEqual(riserMark([{ name: 'P' }], r()), riserMark([{ name: 'P' }], r({ cumUnk: true })));
});

test('FV şeması: güncel örnek için "yenilenemedi" denmez; tasarımı silinmiş ya da kimliksiz (rc.5 ve öncesi) şema MESAJLAR\'da söylenir', async () => {
  const n = JSON.parse(JSON.stringify((await buildSample('ges')).native)), S = cizim(), { doc } = S, project = n.panels; setHost({ ...getHost(), project: () => project, saveProject() {} });
  doc.loadNative(n, 'ges'); const ges = () => evaluate(createContext({ doc, project }), {}).findings.filter((f) => /^(GES\.CIZIMESKI|PVE\.SLD)$/.test(f.code)).map((f) => [f.severity, f.message]);
  S.go('SEMAGUNCELLE'); assert.match(S.msg, /Yenilenecek şema yok/); assert.deepEqual(ges(), []);
  const items = project.ext.pvelec.items; project.ext.pvelec.items = {}; assert.match(ges()[0].join(), /^warning,FV tek hat şeması: kaynağı projede yok/); assert.match(registry.staleDrawing(), /FV tek hat/); project.ext.pvelec.items = items;
  for (const { e } of doc.items.values()) delete e.pvSld;
  assert.deepEqual(ges().map((x) => x[0]), ['unchecked']); assert.match(ges()[0][1], /güncelliği kontrol edilemedi/); S.go('SEMAGUNCELLE'); assert.match(S.msg, /Yenilenemedi: FV tek hat şeması/);
});

test('FV şeması: silinen semboller eksik sayılır ve SEMAGUNCELLE ile tek adımda geri gelir; sonuç yine güncel bulunur', async () => {
  const n = JSON.parse(JSON.stringify((await buildSample('ges')).native)), S = cizim(), { doc } = S, project = n.panels; setHost({ ...getHost(), project: () => project, saveProject() {} });
  const ids = placeSld([5e5, 300], 10, undefined, doc).ids;
  const eski = () => evaluate(createContext({ doc, project }), {}).findings.filter((f) => f.code === 'PVE.SLD').length;
  const sembol = () => doc.order.filter((id) => { const { e } = doc.items.get(id); return e.pvSld && e.type === 'INSERT'; });
  const say = sembol().length; assert.ok(ids.length > say && say > 3); assert.equal(eski(), 0);
  doc.commit('sil', sembol().map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null }))); assert.equal(eski(), 1);
  const adim = doc.undoStack.length; S.go('SEMAGUNCELLE'); assert.match(S.msg, /1 şema yerinde yenilendi/);
  assert.equal(sembol().length, say); assert.equal(eski(), 0); assert.equal(doc.undoStack.length, adim + 1);
  doc.undo(); assert.equal(sembol().length, 0); assert.equal(eski(), 1);
});

test('işaret elle seçilen kompakt şalteri de izler: devre ya da ana şalter MCCB yapılınca şema eski sayılır, geri alınınca güncel', () => {
  const { doc, project, c } = kur(), tek = () => bulgu(doc, project).filter((f) => f.code === 'PANO.CIZIMESKI').length;
  assert.equal(tek(), 0); c.devKind = 'MCCB'; assert.equal(tek(), 1); delete c.devKind; assert.equal(tek(), 0);
  project.list[1].mainKind = 'MCCB'; assert.equal(tek(), 1); delete project.list[1].mainKind; assert.equal(tek(), 0);
});
