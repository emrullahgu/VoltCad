// rc.7 son deneme: kuplajın kapalı olduğu işletme modu yokken kısa devre akımı yalnız alt sınırdır (kesme kapasitesi, seçicilik, pano dayanımı, ark)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { getHost, setHost } from '../src/ext-api.js';
import { newPanel, computeProject, panelStatus } from '../src/panel.js';
import { icnStatus, icnWhy } from '../src/rules/panel-level.js';
import { normalizeNet } from '../src/net/model.js';
import { suggestModes } from '../src/net/opmodes.js';
import { scAnalyze } from '../src/net/shortcircuit.js';
import { commitNet, currentModel, netOf } from '../src/ext/netmodel.js';
import { runDimension } from '../src/ext/dimension.js';
import '../src/ext/loadflow.js';
import { ratingCheck } from '../src/cabinet.js';
import { runArcStudy } from '../src/arcflash/study.js';
import { worstCaseBlock } from '../src/arcflash/labels.js';
import { t } from '../src/i18n.js';
import { levelText } from '../src/selectivity.js';
import { exportPdf } from '../src/ext/tccview.js';
import { ikFromPanelResult } from '../src/tcc/overlays.js';
import { DEFAULT_STUDY } from '../src/tcc/study.js';
import { newTccDevice } from '../src/tcc/devices.js';
import { readPdf, allText } from './_pdfread.js';
import { electricalReport } from '../src/elreport.js';

const SRC = { SkQ: 500, Sr: 630, uk: 6, Pk: 6.5, Ur: 400, c: 1.1 };
const hat = (S, L) => ({ cable: `NYY 4x${S}`, S, Spe: S, L, mat: 'Cu' });
const yuk = (no, P, L, S) => ({ no, desc: 'Isıtıcı', kind: 'diger', phase: '3F', P, cos: 1, L, S, cable: `NYY 5x${S}`, curve: 'B', In: 0 });
const pano = (name, x, circuits) => ({ ...newPanel(), name, supply: x.parent ? '' : 'sayac', ks: 1, method: 'E', ...x, circuits });
function kuplajli(Icn, o = {}) {
  const P = { cur: 0, ext: {}, source: SRC, list: [pano('ADP', { feeder: hat(35, 60), Icn, ...o }, [yuk('1', 60, 10, 25)]), pano('ADP-B', { feeder: hat(240, 5), Icn }, [yuk('1', 3, 5, 6)]), pano('TP', { feeder: hat(16, 5), Icn, parent: 'ADP' }, [yuk('1', 3, 5, 6)])] };
  const c = cizim();
  setHost({ ...getHost(), modelDoc: c.doc, project: () => P, setProject() {}, saveProject() {} });
  commitNet(normalizeNet({ system: 'TN-S', sources: [{ id: 'TR2', kind: 'mvtrafo', name: 'TR2', bus: 'ADP-B', role: 'normal', params: { Ur: 400, SkQmax: 500, Sr: 630, uk: 6, Pk: 6.5 } }], couplings: [{ id: 'K1', name: 'K1', a: 'ADP', b: 'ADP-B', normal: 'open' }] }), 'a');
  return { P, pn: (n) => P.list.find((p) => p.name === n), res: (n) => computeProject(P.list, P.source).get(n), modlar: () => { const n = netOf(); n.modes = suggestModes(currentModel()); commitNet(n, 'm'); } };
}

test('kapalı kuplaj modu yok: kesme kapasitesi, seçicilik, pano dayanımı ve ark "uygun" demez, nedeni ve yolu yazar; mod eklenince gerçek sonuç', () => {
  const O = kuplajli(50);
  for (const n of ['ADP', 'ADP-B', 'TP']) {
    const r = O.res(n), q = icnStatus(O.pn(n), r);
    assert.equal(q.ok, null, n); assert.match(icnWhy(q.why, t, r), /alt sınır \(en az [\d,]+ kA\).*K1.*ISLETMEMODU/);
    assert.ok(panelStatus(O.pn(n), r).level.some((x) => x.code === 'PNL.ICNUNK' && /K1/.test(x.text)));
    assert.ok(r.rows.every((x) => !x.sel || x.sel.Ik == null || x.sel.level !== 'tam'), 'tam seçicilik alt sınır akımla yazılmaz');
  }
  const a = O.res('ADP'), k = ratingCheck(O.pn('ADP'), a, { Icw: 80, tcw: 1 });
  assert.equal(k.okIcw, null); assert.equal(k.okIpk, null); assert.equal(ratingCheck(O.pn('ADP'), a, { Icw: 1, tcw: 1 }).okIcw, false, 'alt sınır bile aşıyorsa kesin');
  const d = runDimension({}).rows.find((x) => x.pano === 'ADP' && String(x.no) === '1'); assert.notEqual(d.criteria.c2.status, 'ok');
  const sc = scAnalyze(currentModel()), i = sc.issues.find((x) => x.code === 'couplingMode');
  assert.equal(i.severity, 'unchecked'); assert.match(i.text, /ADP, ADP-B, TP.*K1.*ISLETMEMODU/);
  const ark = runArcStudy({ sc, state: { buses: { 'P:ADP': { on: true, prot: { src: 'manual', t_s: 0.2 } } } } });
  assert.ok(ark.issues.some((x) => x.code === 'ARC.MOD')); assert.match(worstCaseBlock({ ...ark.buses.find((b) => b.id === 'P:ADP'), worst: { inRange: true } }), /K1/);
  const eski = a.IkMin / 1000;
  O.modlar();
  const b = O.res('ADP'); assert.equal(b.srcMiss, undefined); assert.ok(b.Ik3 > eski + 1, `${b.Ik3} > ${eski}`); assert.equal(icnStatus(O.pn('ADP'), b).ok, true);
  assert.ok(!scAnalyze(currentModel()).issues.some((x) => x.code === 'couplingMode'));
});

test('kapalı kuplaj modu yok: bilinen akım bile Icn değerini aşıyorsa sonuç kesin uygun değildir; açık kilitli kuplaj etkilemez', () => {
  const O = kuplajli(1); assert.equal(icnStatus(O.pn('ADP'), O.res('ADP')).ok, false);
  const n = netOf(); n.couplings[0].locked = true; commitNet(n, 'k'); O.pn('ADP').Icn = 50;
  assert.equal(icnStatus(O.pn('ADP'), O.res('ADP')).ok, true);
});

test('TCC PDF: kullanılan Ik değerleri ve "Ik değerleri eski" uyarısı pencereyle aynı', async () => {
  const O = kuplajli(50); O.modlar(); const ik = ikFromPanelResult(O.res('ADP')), st = DEFAULT_STUDY();
  st.devices = [newTccDevice('FUSE'), newTccDevice('MCB-60898', { In: 16 })]; st.Ik = { ...st.Ik, from: 'pano', panel: 'ADP', max: ik.Ikmax, min: ik.Ikmin };
  let bytes; setHost({ ...getHost(), saveBlob: async (_n, b) => { bytes = b; }, toast: (m) => { throw new Error(m); } });
  const yaz = async () => { await exportPdf(st); return allText(await readPdf(bytes)); };
  let s = await yaz(); assert.match(s, /Ik maks \/ Ik min/); assert.doesNotMatch(s, /eski/);
  O.pn('ADP').feeder = hat(35, 200); s = await yaz(); assert.match(s, /Ik değerleri eski/);
});

test('kaynak verisi eksik modun akımı üst sınırdır: alt sınır diye yazılmaz, pano dayanımını kesin uygunsuz yapmaz', () => {
  const O = kuplajli(50), n = netOf(); n.sources[0] = { id: 'SB', kind: 'grid', name: 'SB', bus: 'ADP', role: 'normal', params: { Ur: 400, SkQmax: '' } }; commitNet(normalizeNet(n), 's');
  const r = O.res('TP'); assert.ok(Math.abs(r.IkMin - r.sc.Ik3) < 1, `${r.IkMin} / ${r.sc.Ik3}`);
  assert.equal(ratingCheck(O.pn('TP'), r, { Icw: 10, tcw: 1 }).okIcw, null);
});

test('proje kaynağının verisi yokken kuplaj "başka kaynak" diye anlatılmaz, eksik veri söylenir; seçicilik akımı Ze değerine bağlanmaz', () => {
  const O = kuplajli(50), s = levelText(O.res('ADP').rows.find((x) => x.sel?.ikLow).sel); assert.match(s, /\(Ik ≥ [\d.]+ A\)/); assert.doesNotMatch(s, /Ze/);
  O.P.source = null;
  for (const kilit of [false, true]) {
    if (kilit) { const n = netOf(); Object.assign(n.couplings[0], { normal: 'closed', locked: true }); n.modes = [{ id: 'M1', name: 'Açık', active: true, sw: { 'Q:K1': 'open' } }]; commitNet(normalizeNet(n), 'k'); }
    const r = O.res('ADP'), w = icnWhy(icnStatus(O.pn('ADP'), r).why, t, r); assert.match(w, /proje kaynağının verisi eksik/); assert.doesNotMatch(w, /K1|: $/);
  }
});

test('elektrik raporu: kapalı kuplaj modu yokken Kullanılan Ik3 "en az … kA"dır, not "denetlenmiştir" demez; mod eklenince "ağ"', async () => {
  const O = kuplajli(50), rapor = async () => { const s = []; class B { build() { return new Uint8Array(); } space() {} newPage() {} heading() {} kv() {} para(x) { s.push(x); } table(k, r) { if (k.at(-1).t === 'Kullanılan Ik3') s.push(...r.map((x) => `IK ${x.cells[0]} ${x.cells.at(-1)}`)); } } await electricalReport(O.P.list, {}, SRC, { Doc: B }); return s.join('\n'); };
  let s = await rapor(); assert.match(s, /IK ADP en az [\d,]+ kA/); assert.doesNotMatch(s, /elle [—\d]/); assert.doesNotMatch(s, /KISADEVRE\) denetlenmiştir/); assert.match(s, /yalnız alt sınırdır/);
  O.modlar(); s = await rapor(); assert.match(s, /IK ADP ağ/); assert.match(s, /KISADEVRE\) denetlenmiştir/); assert.doesNotMatch(s, /yalnız alt sınırdır/);
});
