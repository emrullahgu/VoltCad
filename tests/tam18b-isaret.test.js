// GPT tam denetim 18, bulgu 12: tek hattın işareti, çizimde yazan şebeke sistemini ve faz yüklerini de taşır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus, panelMarkOf, panelEntities, riserEntities } from '../src/panel.js';
import { panelMark, PLACED_FLAG, stalePlaced, PLACED } from '../src/panelmark.js';
import { createContext } from '../src/rules.js';
import { commitNet } from '../src/ext/netmodel.js';
import { normalizeNet } from '../src/net/model.js';
import { withOutLang, setLang } from '../src/i18n.js';
import '../src/ext/cabinet.js';
import '../src/ext/placed.js';

const yuk = (no, phase, P) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase, P, cos: 1, L: 5, S: 4, cable: 'NYY 3x4', curve: 'B', In: 16 });
function kur() {
  const P = { cur: 0, ext: {}, source: { SkQ: 500, Sr: 400, uk: 4, Pk: 4.6, Ur: 400, c: 1.1 }, list: [
    { ...newPanel(), name: 'A', ks: 1, supply: '', feeder: { cable: 'NYY 4x35', S: 35, L: 10 }, circuits: [] },
    { ...newPanel(), name: 'B', parent: 'A', ks: 1, supply: '', feeder: { cable: 'NYY 4x16', S: 16, L: 10 }, circuits: [yuk('1', 'L1', 1), yuk('2', 'L2', 2)] }] };
  const c = cizim(), { doc } = c;
  setHost({ ...getHost(), modelDoc: doc, doc, project: () => P, setProject() {}, saveProject() {} });
  const sis = (system) => commitNet(normalizeNet({ system }), 's'); sis('TN-S');
  const koy = (n) => doc.addEntities('tek', panelEntities(doc, P.list.find((p) => p.name === n), [0, 0], 1, P.list, P.source).entities).find((i) => doc.items.get(i).e[PLACED_FLAG]);
  const eskiler = () => { const ctx = createContext({ doc, project: P }); return stalePlaced(doc, (m, old) => PLACED[m.kind].now(ctx, m.name, old)).map((x) => x.name); };
  const eskiYap = (id, n) => { const pn = P.list.find((p) => p.name === n), r = computeProject(P.list, P.source).get(n), e = doc.items.get(id).e; e[PLACED_FLAG] = panelMark(pn, r, panelStatus(pn, r)); };
  return { P, doc, c, sis, koy, eskiler, eskiYap, yazi: () => [...doc.items.values()].map((x) => x.e.text || '').join('\n') };
}

test('şebeke sistemi değişince yerleştirilmiş tek hat eski sayılır, SEMAGUNCELLE yeniler', () => {
  const K = kur(); K.koy('A'); assert.match(K.yazi(), /Şebeke: TN-S/); assert.deepEqual(K.eskiler(), []);
  K.sis('TN-C-S'); assert.deepEqual(K.eskiler(), ['A']);
  K.c.go('SEMAGUNCELLE'); assert.deepEqual(K.eskiler(), []); assert.match(K.yazi(), /TN-C-S/); assert.doesNotMatch(K.yazi(), /TN-S/);
});

test('tali panodaki faz değişimi: L1 = 1, L2 = 2 kW yazan çizim eski sayılır', () => {
  const K = kur(); K.koy('A'); assert.match(K.yazi(), /L1=1 kW +L2=2 kW/);
  const q = K.P.list[1].circuits; q[0].phase = 'L2'; q[1].phase = 'L1';
  assert.deepEqual(K.eskiler(), ['A']);
});

test('eski sürümün işareti: yazılar aynıysa güncel kalır, sistem ya da faz yükü değiştiyse eski', () => {
  for (const dil of ['tr', 'en', 'ar', 'ja', 'de']) {
    const K = kur(); const id = withOutLang(dil, () => K.koy('A')); K.eskiYap(id, 'A');
    assert.deepEqual(K.eskiler(), [], dil);
    K.sis('TN-C-S'); assert.deepEqual(K.eskiler(), ['A'], dil); K.sis('TN-S'); assert.deepEqual(K.eskiler(), [], dil);
    const q = K.P.list[1].circuits; q[0].phase = 'L2'; q[1].phase = 'L1'; assert.deepEqual(K.eskiler(), ['A'], dil);
  }
});

test('eski özet sistemi görmüyordu; arayüz dili de işareti değiştirmez', () => {
  const K = kur(), m = (f) => { const r = computeProject(K.P.list, K.P.source).get('B'); return f(K.P.list[1], r, panelStatus(K.P.list[1], r)); };
  K.P.list[1].Icn = 0.1; K.P.list[1].circuits[0].L = 900; // UYGUN DEĞİL ve KONTROL EDİLEMEDİ metinleri de özettedir
  const a = m(panelMark), yeni = m((pn, r) => panelMarkOf(pn, r)); K.sis('TN-C-S');
  assert.equal(m(panelMark), a); assert.notEqual(m((pn, r) => panelMarkOf(pn, r)), yeni); K.sis('TN-S');
  try { for (const dil of ['en', 'de', 'ja']) { setLang(dil, { persist: false }); assert.equal(m((pn, r) => panelMarkOf(pn, r)), yeni, dil); } } finally { setLang('tr', { persist: false }); }
});

test('belge dili değişince çizim eski sayılmaz; kolon şeması sistemi yazmaz ve işareti değişmez', () => {
  const K = kur(); K.koy('A'); K.koy('B'); for (const dil of ['en', 'ar', 'ja']) withOutLang(dil, () => assert.deepEqual(K.eskiler(), [], dil));
  const kolon = () => { const E = riserEntities(K.doc, K.P.list, [0, 0], 1, K.P.source).entities; assert.ok(!E.some((e) => /TN-/.test(e.text || ''))); return E[0][PLACED_FLAG] ?? E.find((e) => e[PLACED_FLAG])[PLACED_FLAG]; };
  const a = kolon(); K.sis('TN-C-S'); assert.equal(kolon(), a);
});
