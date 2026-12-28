// İlk panoda çıkan "kontrol edilemedi" iletileri hangi pencerede hangi alanın eksik olduğunu söyler; söylenen girilince ileti kalkar. Çizim ve rapor metni kısa kalır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newPanel, exampleCircuits, computeProject, panelStatus, rowIssues, setPanelNet, setPanelSc } from '../src/panel.js';
import { panelNetSc } from '../src/net/shortcircuit.js';
import { normalizeNet } from '../src/net/model.js';

const ilk = (x = {}) => ({ ...newPanel(), circuits: exampleCircuits(), ...x });
const ileti = (list, src, ad, out = false) => { const pn = list.find((p) => p.name === ad) || list[0], q = panelStatus(pn, computeProject(list, src).get(pn.name), out); return Object.fromEntries(q.level.map((l) => [l.code, l.text])); };

test('Ze ve Ik3 yokken alan ve pencere adı söylenir; alan ya da kaynak verisi girilince iletiler kalkar', () => {
  const q = ileti([ilk()]); assert.match(q['PNL.LOOPUNK'], /PANO.*"Ze Ω".*"Kaynak \/ trafo \(IEC 60909\)"/); assert.match(q['PNL.ICNUNK'], /PANO.*"Ik3 kA".*"Kaynak \/ trafo \(IEC 60909\)"/);
  const elle = ileti([ilk({ Ze: 0.3, Ik3: 5 })]); assert.equal(elle['PNL.LOOPUNK'], undefined); assert.equal(elle['PNL.ICNUNK'], undefined);
  const p = ilk(); p.feeder.L = 20; const kay = ileti([p], { Sr: 400, uk: 4 }); assert.equal(kay['PNL.LOOPUNK'], undefined); assert.equal(kay['PNL.ICNUNK'], undefined);
  const out = ileti([ilk()], null, 'TP-1', true); assert.match(out['PNL.LOOPUNK'], /Ze bilinmiyor$/); assert.match(out['PNL.ICNUNK'], /Ik3 bilinmiyor$/);
});

test('kaynak verisi var, besleme boyu yok: Ze için eksik olan üst panonun kablosu adıyla söylenir', () => {
  const list = [ilk({ name: 'ADP' }), ilk({ name: 'TP', parent: 'ADP' })]; list[1].feeder.L = 15;
  assert.match(ileti(list, { Sr: 400, uk: 4 }, 'TP')['PNL.LOOPUNK'], /ADP panosunun besleme kablosunda.*L \(m\)/);
  list[0].feeder.L = 10; assert.equal(ileti(list, { Sr: 400, uk: 4 }, 'TP')['PNL.LOOPUNK'], undefined);
});

test('ağda ek kaynak varken proje kaynağının verisi eksikse "Ik3 girin" denmez (sonuç getirmez); trafo gücü ve uk girilince sonuç çıkar', () => {
  const kos = (src, Ik3) => {
    const p = ilk({ Ik3, Icn: 10, Ze: 0.3 }); p.feeder.L = 20;
    const net = normalizeNet({ sources: [{ id: 'G1', kind: 'gen', name: 'G1', bus: 'TP-1' }] });
    const a = setPanelNet(() => net), b = setPanelSc((l, s) => panelNetSc(l, s, net)); try { return ileti([p], src)['PNL.ICNUNK']; } finally { b(); a(); }
  };
  for (const Ik3 of ['', 4]) { const m = kos(null, Ik3); assert.match(m, /"Kaynak \/ trafo \(IEC 60909\)".*trafo gücünü ve uk/); assert.doesNotMatch(m, /"Ik3 kA"/); assert.equal(kos({ Sr: 100, uk: 4 }, Ik3), undefined); }
});

test('kesiti girilmemiş devrede ham yer tutucu görünmez', () => {
  const p = ilk({ Ze: 0.3, Ik3: 5, circuits: [{ no: '1', desc: 'Yeni', phase: 'L1' }] }), w = rowIssues(p, computeProject([p]).get('TP-1').rows[0]).map((i) => i.text).join(' | ');
  assert.doesNotMatch(w, /\{\w+\}|undefined/); assert.match(w, /kesit girilmemiş/);
});
