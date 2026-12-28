// rc.8 ilk tur (hesap): raporun kısa devre tablosunda alt sınır akım; pano ön görünüşü işaretinin dosyada kalması. Bütün eklentiler yüklü (pencere yok)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel, exampleCircuits, computeProject, panelCsv } from '../src/panel.js';
import { ik3UsedText } from '../src/rules/panel-level.js';
import { electricalReport } from '../src/elreport.js';
import { normalizeNet } from '../src/net/model.js';
import { commitNet, currentModel, netOf } from '../src/ext/netmodel.js';
import { suggestModes } from '../src/net/opmodes.js';
import { evaluate, createContext, listPacks } from '../src/rules.js';
import { placeFrontView } from '../src/ext/cabinet.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { t, fmtNum } from '../src/i18n.js';

const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const hat = (S, L) => ({ cable: `NYY 4x${S}`, S, Spe: S, L, mat: 'Cu' });
const yuk = (no, P, L, S) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase: '3F', P, cos: 1, L, S, cable: `NYY 5x${S}`, curve: 'B', In: 0 });
const pano = (name, x, circuits) => ({ ...newPanel(), name, supply: x.parent ? '' : 'sayac', ks: 1, method: 'E', ...x, circuits });
/** İki trafo + kapalı modu olmayan kuplaj: ADP-B'nin akımı kendi trafosundan (ağ) gelir ve yine yalnız alt sınırdır */
function kuplajli(Icn) {
  const list = [pano('ADP', { feeder: hat(35, 60), Icn }, [yuk('1', 6, 10, 25)]), pano('ADP-B', { feeder: hat(16, 60), Icn }, [yuk('1', 3, 5, 6)]), pano('TP', { feeder: hat(16, 5), Icn, parent: 'ADP-B' }, [yuk('1', 3, 5, 6)])];
  const P = { cur: 0, ext: {}, source: SRC, list }, c = cizim(); setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  commitNet(normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 630, uk: 6, Pk: 6.5 } }], couplings: [{ id: 'K1', name: 'K1', a: 'ADP', b: 'ADP-B', normal: 'open' }] }), 'a');
  return { P, modlar: () => { const n = netOf(); n.modes = suggestModes(currentModel()); commitNet(n, 'm'); } };
}
const tablo = async (P) => {
  const ik = new Map(), kv = new Map(); let pn = '';
  class B { build() { return new Uint8Array(); } space() {} newPage() {} heading(s) { pn = /^3\.\d+ (\S+)/.exec(s)?.[1] || pn; } kv(p) { for (const [k, v] of p) if (k === 'Ze / Ik3 / Icn') kv.set(pn, v); } para() {} table(k, r) { if (k.at(-1).t === 'Kullanılan Ik3') for (const x of r) ik.set(x.cells[0], x.cells.at(-1)); } }
  await electricalReport(P.list, {}, SRC, { Doc: B }); return { ik, kv };
};
test('rapor 2.1: "en az" yazısı bölüm 3 ile aynı panolarda çıkar; ağdan gelen akım da alt sınır olabilir', async () => {
  for (const Icn of [50, 1]) { // 1: bilinen akım bile aşıyor, sonuç kesin; akım yine alt sınır
    const O = kuplajli(Icn), res = computeProject(O.P.list, SRC), { ik, kv } = await tablo(O.P);
    assert.ok(O.P.list.some((p) => res.get(p.name).IkNet && res.get(p.name).srcMiss), 'ağ akımı + eksik mod');
    for (const p of O.P.list) { assert.match(ik.get(p.name), /^en az [\d,]+ kA/, `${Icn} ${p.name}`); assert.match(kv.get(p.name), /Ik3 ≥ [\d,]+ kA/, `${Icn} ${p.name}`); assert.match(panelCsv(p, O.P.list, SRC), /≥ [\d,.]+/); assert.match(ik3UsedText(res.get(p.name), fmtNum, t), /^en az /, 'Kaynak / trafo penceresi'); }
    O.modlar(); const s = await tablo(O.P);
    for (const p of O.P.list) { assert.doesNotMatch(s.ik.get(p.name), /en az/); assert.doesNotMatch(s.kv.get(p.name), /≥/); }
  }
});

test('PANOGORUNUS işareti DXF ve DWG gidiş dönüşünde kalır: güncel görünüş eski sayılmaz, ad değişince sayılır', async () => {
  const env = await createEnv(), c = cizim(), pn = { ...newPanel(), name: 'TP-1', circuits: exampleCircuits() }, P = { cur: 0, ext: {}, source: null, list: [pn] };
  const bagla = (doc) => setHost({ ...getHost(), modelDoc: doc, doc, project: () => P, setProject() {}, saveProject() {} });
  const packList = listPacks().map((p) => ({ ...p, rules: p.rules.filter((r) => r.code === 'PANO.CIZIMESKI') })).filter((p) => p.rules.length), bulgu = (doc) => { bagla(doc); return evaluate(createContext({ doc, project: P }), { packList, keepFixed: false }).findings; };
  bagla(c.doc); placeFrontView(c.doc, pn);
  const dosya = [['a.dxf', new TextEncoder().encode(writeDxf2004(c.doc))], ['b.dwg', (await writeDwgFromDxf(writeDxf2004(c.doc, DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: 0, fork: null })).bytes]];
  for (const [ad, bytes] of dosya) {
    const d = openDocument(env, ad, bytes).doc; pn.name = 'TP-1'; assert.deepEqual(bulgu(d), [], ad);
    pn.name = 'DP-9'; assert.match(bulgu(d)[0].message, /TP-1.*projede yok/, ad);
    pn.name = 'TP-1'; pn.circuits.push({ ...exampleCircuits()[0], no: '9' }); assert.match(bulgu(d)[0].message, /ön görünüşü eski/, ad); pn.circuits.pop();
  }
});

test('rapor bölüm 3: Ik3 kontrol edilemiyorsa panoya yazılmış değer varken "girilmedi" denmez', async () => {
  const O = kuplajli(2), src = { ...SRC, Sr: '' }; O.modlar(); O.P.source = src; for (const p of O.P.list) p.Ik3 = 1;
  const res = computeProject(O.P.list, src), unk = O.P.list.filter((p) => res.get(p.name).IkUnk && !(res.get(p.name).IkMin > 0)); assert.ok(unk.length);
  const kv = new Map(); let pn = '';
  class B { build() { return new Uint8Array(); } space() {} newPage() {} heading(s) { pn = /^3\.\d+ (\S+)/.exec(s)?.[1] || pn; } kv(p) { for (const [k, v] of p) if (k === 'Ze / Ik3 / Icn') kv.set(pn, v); } para() {} table() {} }
  await electricalReport(O.P.list, {}, src, { Doc: B });
  for (const p of unk) assert.match(kv.get(p.name), /Ik3 kontrol edilemedi; .*KONTROL EDİLEMEDİ/, p.name);
});

test('işaretsiz ön görünüş: başlıkta ad sonda ya da ":" ile yazılan dilde güncel görünüş "eski" sayılmaz; DXF R12 sonrası güncelliği bilinemez denir', async () => {
  const env = await createEnv(), pn = { ...newPanel(), name: 'TP-1', circuits: exampleCircuits() }, P = { cur: 0, ext: {}, source: null, list: [pn] };
  const packList = listPacks().map((p) => ({ ...p, rules: p.rules.filter((r) => r.code === 'PANO.CIZIMESKI') })).filter((p) => p.rules.length);
  const bulgu = (doc) => { setHost({ ...getHost(), modelDoc: doc, doc, project: () => P, setProject() {}, saveProject() {} }); return evaluate(createContext({ doc, project: P }), { packList, keepFixed: false }).findings.filter((f) => /ön görünüş/.test(f.message)); };
  for (const [baslik, sev] of [['TP-1 ÖN GÖRÜNÜŞ', 'unchecked'], ['VISTA FRONTAL TP-1', 'unchecked'], ['TP-1: ВИД СПЕРЕДИ', 'unchecked'], ['VISTA FRONTAL TP-10', 'warning'], ['TP-10: ВИД СПЕРЕДИ', 'warning']]) {
    const c = cizim(); bulgu(c.doc); placeFrontView(c.doc, pn);
    const b = [...c.doc.blocks.values()].find((x) => x.cabinetPanel === 'TP-1'), e = b.entities.find((x) => x._panoCiz); delete e._panoCiz; e.text = baslik;
    const f = bulgu(c.doc); assert.equal(f.length, 1, baslik); assert.equal(f[0].severity, sev, baslik);
  }
  const c = cizim(); bulgu(c.doc); placeFrontView(c.doc, pn);
  const f = bulgu(openDocument(env, 'r12.dxf', new TextEncoder().encode(writeDxf(c.doc))).doc); assert.equal(f.length, 1); assert.equal(f[0].severity, 'unchecked');
});
