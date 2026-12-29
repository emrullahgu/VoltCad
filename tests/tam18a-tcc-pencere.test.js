// TCC penceresi, Hesap sekmesi ve rapor aynı sonucu verir: toprak arızası (G), yenilenen kimlik, ters Ik aralığı, iki kez eklenen ana şalter.
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, openDialog, settle, change, registry } from './_diyalog.js';
import { newPanel } from '../src/panel.js';
import { registerShortCircuitSource } from '../src/ext-api.js';
import { openWindow, renderCalc, exportPdf, panelEarth } from '../src/ext/tccview.js';
import { newTccDevice } from '../src/tcc/devices.js';

const si = globalThis.setInterval;
globalThis.setInterval = (...a) => { const q = si(...a); q.unref?.(); return q; };
const etu = (In, tg) => newTccDevice('ETU-LSIG', { In, settings: { Ig: 0.4, tg } });
const kur = () => setup([Object.assign(newPanel(), { name: 'DP-1', Ik3: 8, Icn: 25, mainKind: 'MCCB', mainIn: 40, mainIi: 400, circuits: [] })]);
const rapor = (h) => { const L = [], issues = [], D = new Proxy({}, { get: (_, k) => (...a) => { L.push([k, JSON.stringify(a)]); } }); for (const fn of registry.reportSections) { try { (fn.render || fn)(D, { issues }); } catch { /* başka bölüm */ } } return { text: L.map((x) => x[1]).join('\n'), issues }; };

test('G sonucu pencerede, Hesap sekmesinde, raporda ve PDF\'te aynıdır', async () => {
  const host = kur(); host.project().ext = { tcc: { devices: [etu(400, 0.1), etu(100, 0.2)], Ik: { max: 3000, min: 100, from: 'elle', panel: '' }, report: true } };
  const box = await openDialog(host, openWindow), re = /Toprak arızası \(G\): seçici değil — bantlar 144 A/;
  assert.match(box.textContent, re); assert.match(box.querySelectorAll('.tcc-pairs')[0].textContent, /YOK/); assert.match(renderCalc().textContent, re);
  const r = rapor(host); assert.match(r.text, re); assert.ok(r.issues.some((x) => /seçici değil/.test(x)));
  let pdf = null; host.saveBlob = async (n, b) => { pdf = [n, b.length]; }; await exportPdf(); assert.ok(pdf?.[1] > 1000); assert.deepEqual(host.bad, []);
});
test('Toprak arızası akımı: panodan alınan çalışmada kısa devre sonucu, eksik kaynakta yok; elle girilen önce gelir', async () => {
  const host = kur(), bus = { id: 'P:DP-1', name: 'DP-1', Ik1max: 2500, srcMiss: [] };
  const off = registerShortCircuitSource(() => ({ buses: [bus] }));
  try {
    const st = host.project().ext = { tcc: { devices: [etu(400, 0.4), etu(100, 0.1)], Ik: { max: 3000, min: 100, from: 'pano', panel: 'DP-1' } } };
    assert.equal(panelEarth(st.tcc), 2500); assert.match(renderCalc().textContent, /tam seçici — en büyük toprak arızası akımı 2,5 kA/);
    bus.srcMiss = [{ id: 'x' }]; assert.equal(panelEarth(st.tcc), null); assert.match(renderCalc().textContent, /Toprak arızası \(G\): kontrol edilemedi/);
    const box = await openDialog(host, openWindow); await change(box.querySelectorAll('[data-ik="earth"]')[0], '2');
    assert.equal(host.project().ext.tcc.Ik.earth, 2000); assert.equal(host.project().ext.tcc.Ik.from, 'pano'); assert.match(renderCalc().textContent, /en büyük toprak arızası akımı 2 kA/);
  } finally { off(); }
});
test('Eski dosyadaki yinelenen kimlik ve ters Ik aralığı pencerede ve raporda yazılır; ana şalter iki kez eklenebilir', async () => {
  const host = kur(), a = newTccDevice('MCB-60898', { curve: 'C', In: 125 }), b = { ...newTccDevice('MCB-60898', { curve: 'B', In: 10 }), id: a.id };
  host.project().ext = { tcc: { devices: [a, b], Ik: { max: 500, min: 1000, from: 'elle', panel: '' }, report: true } };
  const r = rapor(host); assert.ok(r.issues.some((x) => /aynı kimliği/.test(x)) && r.issues.some((x) => /1000 A.*500 A/.test(x)), r.issues.join('|'));
  const box = await openDialog(host, openWindow), st = host.project().ext.tcc;
  assert.equal(box.querySelectorAll('[data-kimlik]').length, 1); box.querySelectorAll('[data-kimlik]')[0].querySelectorAll('button')[0].fire('click'); await settle();
  assert.equal(st.idFix, undefined); assert.equal(box.querySelectorAll('[data-kimlik]').length, 0);
  const add = () => box.querySelectorAll('button').find((x) => x.textContent === 'Ana şalteri ekle').fire('click'); add(); add(); await settle();
  assert.equal(new Set(st.devices.map((d) => d.id)).size, 4);
});
