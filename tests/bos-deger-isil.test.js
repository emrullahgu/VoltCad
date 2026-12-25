// Pano ısıl hesabı: boş güç / adet 0 W sayılmaz, UYGUN verilmez (sahte DOM, gerçek pencere kodu)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kur, yaz, dugme, bekle } from './_bosdeger.js';
import { registry } from '../src/ext-api.js';
import { newPanel, exampleCircuits } from '../src/panel.js';
import { thermalAnalysis, advice } from '../src/thermal.js';
import { reportSection } from '../src/ext/thermal.js';
import { issueFindings } from '../src/rules/report.js';

const pano = () => { const p = newPanel(); p.name = 'P1'; p.circuits = exampleCircuits(); return p; };

test('PANOISI: ek kayıp satırında boş W ya da adet UYGUN vermez; 0 yazılırsa 0 W sayılır', async () => {
  const project = { list: [pano()], cur: 0, source: null, ext: {} }, H = kur({ project });
  registry.actions.panelheat(H.editor); await bekle();
  const f = H.form, st = () => project.ext.thermal.panels.P1;
  st().W = 1200; st().H = 2000; st().D = 600; // geniş pano: sınır içinde
  dugme(f, /Ek kayıp satırı/).click();
  assert.match(f.textContent, /— UYGUN/);
  const w = () => f.querySelectorAll('input').find((x) => x.title === 'Birim kayıp [W]'), q = () => f.querySelectorAll('input').find((x) => x.title === 'Adet');
  yaz(w(), '');
  assert.equal(w().value, '', 'boş alan boş kalır'); assert.doesNotMatch(f.textContent, /— UYGUN/); assert.match(f.textContent, /KONTROL EDİLEMEDİ.*1 ek kayıp satırı/);
  yaz(w(), '0'); assert.match(f.textContent, /— UYGUN/);
  yaz(w(), '5'); yaz(q(), '');
  assert.equal(q().value, ''); assert.doesNotMatch(f.textContent, /— UYGUN/); assert.match(f.textContent, /KONTROL EDİLEMEDİ/);
  yaz(q(), '0'); assert.match(f.textContent, /— UYGUN/);
});
test('PANOISI: elle P boşsa hesap yapılmaz, P istenir; 0 yazılırsa eski sonuç; adet anahtarı olmayan eski satır 1 sayılır', () => {
  const st = (o) => ({ src: 'manual', W: 600, H: 2000, D: 400, ...o });
  const bos = thermalAnalysis(null, null, st({ Pmanual: '' }));
  assert.equal(bos.ok, false); assert.match(bos.errors.join(), /P \[W\]/);
  const sifir = thermalAnalysis(null, null, st({ Pmanual: 0 }));
  assert.equal(sifir.ok, true); assert.equal(sifir.r.okDev, null); assert.match(advice(sifir.r)[0], /0 W/);
  assert.equal(thermalAnalysis(null, null, st({ Pmanual: 100 })).ok, true);
});
test('PANOISI: kayıp satırı eksikken ana bara UYGUN denmez; rapor sonucu uygunsuzluk değil "kontrol edilemedi" sayar', async () => {
  const ek = { name: 'x', W: 5, qty: 1 }, project = { list: [pano()], cur: 0, source: null, ext: { thermal: { panels: { P1: { W: 1200, H: 2000, D: 600, report: true, bus: { on: true, size: '60x10' }, custom: [ek] } } } } }, H = kur({ project });
  const rapor = () => { const yazi = [], ctx = { issues: [], findings: [] }; reportSection({ heading() {}, kv() {}, table() {}, para: (s) => yazi.push(s) }, ctx); return { bara: yazi.find((s) => /^Ana bara/.test(s)), sonuc: issueFindings(ctx.issues, ctx.findings) }; };
  const pencere = async () => { registry.actions.panelheat(H.editor); await bekle(); return H.form.textContent; };
  const tam = rapor(); assert.match(tam.bara, /— UYGUN$/); assert.equal(tam.sonuc.length, 0); assert.match(await pencere(), /UYGUN \(%/);
  ek.W = '';
  const bos = rapor(); assert.match(bos.bara, /KONTROL EDİLEMEDİ/); assert.doesNotMatch(bos.bara, /UYGUN/);
  assert.deepEqual(bos.sonuc.map((x) => x.severity), ['unchecked']); assert.doesNotMatch(await pencere(), /UYGUN \(%/);
  Object.assign(project.ext.thermal.panels.P1, { src: 'manual', Pmanual: '' });
  assert.deepEqual(rapor().sonuc.map((x) => x.severity), ['unchecked']);
  Object.assign(project.ext.thermal.panels.P1, { src: 'panel', H: 400, W: 300, D: 150 }); // sınır aşımı eksik girdiyle de kesindir
  assert.ok(rapor().sonuc.some((x) => x.severity === 'error'));
});
