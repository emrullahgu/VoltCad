// Çizime yerleştirilen METRAJ tablosunun eskidiği bildirilir (MESAJLAR, yazdırma) ve tablo yerinde yenilenir.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { dxfRoundtrip } from './_senaryo-denetim.js';
import { getHost, setHost, registry } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { newPanel } from '../src/panel.js';
import { evaluate, createContext } from '../src/rules.js';
import { syncPanel, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { projectBoq, boqEntities } from '../src/boq.js';
import { boqMark } from '../src/ext/placed.js';
import { encodeVcad, decodeVcad } from '../src/vcadfile.js';
import { setOutLang, ensureLanguage, withOutLang } from '../src/i18n.js';

const SRC = { Sr: 1000, uk: 6, Pk: 10, SkQ: 500, Ur: 400, c: 1.1 };
const sembol = (doc, x, no = '1') => {
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const e = { type: 'INSERT', name, layer: 'E-PRIZ', insertionPoint: { x, y: 0, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 };
  for (const [k, v] of [['PANO', 'P1'], ['DEVRE', no], ['GUC', '300']]) setAttr(doc, e, k, v);
  return e;
};
const yol = (x, no = '1') => ({ type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: `P1/${no}`, vertices: [{ x: 0, y: 0 }, { x, y: 0 }] });
const sil = (doc, id) => doc.deleteIds('sil', [id]);

/** Boş plan + iki devre + çizimdeki METRAJ tablosu */
function metraj() {
  const S = cizim(), { doc } = S, ids = doc.addEntities('x', [sembol(doc, 13000), yol(13000), sembol(doc, 9000), sembol(doc, 20000, '2'), yol(20000, '2')]);
  const pn = { ...newPanel(), name: 'P1', Icn: 50, supply: 'trafo', feeder: { cable: 'NYY 4x16', S: 16, L: 10, mat: 'Cu' }, circuits: [] }, project = { list: [pn], cur: 0, source: SRC, ext: {} };
  syncPanel(pn, doc, 0.001); setHost({ ...getHost(), project: () => project, saveProject() {} });
  const tablo = doc.addEntities('metraj', boqEntities(doc, projectBoq(project.list, doc, SRC), [50000, 700], 250, boqMark(project.list, doc, SRC)));
  const bulgu = (d = doc) => evaluate(createContext({ doc: d, project }), {}).findings.filter((f) => f.code === 'METRAJ.CIZIMESKI').map((f) => f.severity);
  const adet = (d = doc) => { const T = [...d.items.values()].map((i) => i.e).filter((e) => e.layer === 'E-METRAJ' && e.type === 'TEXT'), ad = T.find((e) => e.text === 'Topraklı priz'); return T.find((e) => e.halign === 2 && Math.abs(e.startPoint.y - ad.startPoint.y) < 1)?.text; };
  return { S, doc, pn, project, ids, tablo, bulgu, adet };
}

test('çizimdeki METRAJ tablosu eskiyince MESAJLAR ve yazdırma uyarısı söyler; SEMAGUNCELLE yerinde yeniler, tek geri alma adımıdır', async () => {
  const { S, doc, pn, ids, bulgu, adet } = metraj(); assert.deepEqual(bulgu(), []); assert.equal(registry.staleDrawing(), ''); assert.equal(adet(), '3');
  sil(doc, ids[2]); assert.deepEqual(bulgu(), ['warning']); assert.match(registry.staleDrawing(), /METRAJ tablosu eski.*SEMAGUNCELLE/); syncPanel(pn, doc, 0.001); assert.deepEqual(bulgu(), ['warning']);
  const n = doc.undoStack.length, [el] = doc.addEntities('el', [{ type: 'LINE', layer: 'E-METRAJ', startPoint: { x: 0, y: -9000 }, endPoint: { x: 9, y: -9000 } }]);
  S.go('SEMAGUNCELLE'); assert.match(S.msg, /METRAJ tablosu/); assert.equal(adet(), '2'); assert.deepEqual(bulgu(), []); assert.equal(registry.staleDrawing(), ''); assert.equal(doc.undoStack.length, n + 2); assert.ok(doc.items.has(el));
  const bas = [...doc.items.values()].map((i) => i.e).filter((e) => e._panoCiz?.startsWith('metraj')); assert.deepEqual(bas.map((e) => [e.startPoint.x, Math.round(e.startPoint.y), e.textHeight]), [[50000, 1000, 350]]);
  doc.undo(); assert.equal(adet(), '3'); assert.deepEqual(bulgu(), ['warning']); doc.redo(); assert.deepEqual(bulgu(), []);
  // boy, kablo ve cihaz değişikliği de tabloyu eskitir; tabloda yazmayan alan (açıklama) eskitmez
  pn.circuits[0].desc = 'Salon'; assert.deepEqual(bulgu(), []);
  for (const [k, v] of [['L', 44], ['cable', 'NYY 3x4'], ['In', 25]]) { const eski = pn.circuits[0][k]; pn.circuits[0][k] = v; assert.deepEqual(bulgu(), ['warning'], k); pn.circuits[0][k] = eski; assert.deepEqual(bulgu(), [], k); }
});

test('METRAJ tablosunun işareti belge dilinden bağımsızdır, .vcad ve DXF ile taşınır; işaretsiz eski tablo "kontrol edilemedi" olur', async () => {
  const { S, doc, project, tablo, bulgu, ids } = metraj(); await ensureLanguage('de');
  try { setOutLang('de'); assert.deepEqual(bulgu(), [], 'dil tabloyu eskitmez'); } finally { setOutLang(null); }
  assert.equal(withOutLang('de', () => boqMark(project.list, doc, SRC)), boqMark(project.list, doc, SRC));
  const { obj } = decodeVcad(encodeVcad(doc.toNative({})).data), d2 = new CadDocument(); d2.loadNative(obj, 'x.vcad'); assert.deepEqual(bulgu(d2), []);
  const d3 = await dxfRoundtrip(doc); assert.deepEqual(bulgu(d3), []); d3.deleteIds('sil', [d3.order.find((id) => d3.items.get(id).e.type === 'INSERT')]); assert.deepEqual(bulgu(d3), ['warning']);
  // işareti olmayan tablo: eski sürüm
  doc.modifyIds('eski', tablo, (e) => { delete e._panoCiz; delete e._cizim; }); assert.deepEqual(bulgu(), ['unchecked']); sil(doc, ids[2]);
  S.go('SEMAGUNCELLE'); assert.match(S.msg, /Yenilenemedi: METRAJ tablosu/); assert.deepEqual(bulgu(), ['unchecked']);
});
