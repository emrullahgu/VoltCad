// Gemini görev 20: elektrik hesap raporunun "4. Sonuç" bölümünde yanlış yeşil ve yanlış kırmızı
import test from 'node:test';
import assert from 'node:assert/strict';
import { setup, registry } from './_diyalog.js';
import { examplePanel, newPanel, computeProject } from '../src/panel.js';
import { runDimension } from '../src/ext/dimension.js';
import { reportSection as thermalReport } from '../src/ext/thermal.js';
import { reportSection as cabinetReport } from '../src/ext/cabinet.js';
import '../src/ext/arcflash.js';
import { sectionErrors } from '../src/rules/calcfind.js';
import { errorsOutsideReport } from '../src/rules/openerr.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';

const yaz = (fn, ctx = {}) => { const out = [], c = { issues: [], findings: [], ...ctx }, D = new Proxy({}, { get: (_, k) => (...a) => { out.push([k, JSON.stringify(a)]); } }); fn(D, c); return { out, text: out.map((x) => x[1]).join('\n'), ctx: c }; };
const hepsi = () => yaz((D, c) => { for (const fn of registry.reportSections) fn(D, c); });
/** Raporun bütün yazısı: PdfDoc çağrıları yakalanır */
const rapor = async (list, source) => {
  const P = PdfDoc.prototype, eski = P.para, out = []; P.para = function (s, ...a) { out.push(String(s)); return eski.call(this, s, ...a); };
  try { await electricalReport(list, {}, source); } finally { P.para = eski; }
  const i = out.findIndex((x) => /uygunsuzluk tespit|koşul kontrol edilemedi|sağlanmaktadır|Uygunsuzluk sayılmayan/.test(x)); return { out, son: out.slice(i).join('\n') };
};

test('BOYUTLANDIR: önerilen ama uygulanmamış kesit yeşil sonuç vermez; uygulanınca ve yeterli kesitte bulgu yoktur', () => {
  const pn = examplePanel(), H = setup([pn]), P = H.project(); P.ext ||= {}; P.ext.dimension = { dim: { report: true }, prot: {} };
  const c = pn.circuits.find((x) => +x.P > 0 && +x.L > 0); c.thd3 = 45; c.P = 3; c.In = 20; c.S = 2.5;
  const r = runDimension().rows.find((x) => x.changed && x.ok && x.to.S > x.from.S); assert.ok(r, 'büyütme önerilir');
  const q = runDimension({}, true).rows.find((x) => x.no === r.no && x.pano === r.pano); assert.equal(q.ok, false); assert.deepEqual(q.to, q.from);
  const w = hepsi(), f = w.ctx.findings.filter((x) => x.code === 'DIM.NOW');
  const ad = `${r.pano}/${r.no}`; assert.ok(f.some((x) => x.severity === 'error' && x.message.includes(ad) && /uygulanmadı/.test(x.message)), JSON.stringify(f)); assert.match(w.text, /Tabloda önerilen kesitler yazılıdır/);
  assert.ok(f.length >= 1 && f.every((x) => runDimension({}, true).rows.some((y) => !y.ok && x.message.includes(`${y.pano}/${y.no}`))), 'pencere ve MESAJLAR (DIM.C*) ile aynı yargı');
  for (const d of runDimension().changes) if (!d.virtual) Object.assign(pn.circuits[d.index], { S: d.to.S, n: d.to.n, Spe: d.to.Spe, SN: d.to.SN });
  const s = hepsi(); assert.equal(s.ctx.findings.filter((x) => x.code === 'DIM.NOW').length, 0); assert.doesNotMatch(s.text, /Tabloda önerilen kesitler/);
});

test('motor kalkış momenti Tn altındaysa sonuçta "kontrol edilemedi", tek satır', () => {
  const ctx = { issues: [], findings: [] }, i = (k) => ({ code: 'msTorque', severity: 'warn', text: `M${k} momenti` });
  sectionErrors(ctx, 'Motor kalkışı', [i(1), i(2), { code: 'başka', severity: 'warn', text: 'x' }]);
  assert.deepEqual(ctx.findings.map((x) => [x.severity, x.message]), [['unchecked', 'Motor kalkışı: M1 momenti (+1)']]);
});

test('ark parlaması: 2 s üstü süre ve açmayan koruma sonuca "kontrol edilemedi" olarak girer', () => {
  const H = setup([examplePanel()]), P = H.project(); P.ext ||= {};
  P.ext.arcflash = { version: 1, settings: { report: true, thresholdCal: 10000 }, buses: { 'M:1': { name: 'Elle', Un_V: 400, Ibf_kA: 40, on: true, prot: { src: 'manual', t_s: 3 } } } };
  const w = hepsi(); assert.match(w.text, /ARC\.T2S/);
  const f = w.ctx.findings.filter((x) => x.code === 'ARC.T2S'); assert.equal(f.length, 1); assert.equal(f[0].severity, 'unchecked'); assert.match(f[0].message, /Elle/);
  P.ext.arcflash.buses['M:1'].prot.t_s = 0.1; assert.equal(hepsi().ctx.findings.filter((x) => x.code === 'ARC.T2S').length, 0);
});

test('silinen panonun istenen yerleşim ve ısıl bölümü sessizce atlanmaz', () => {
  const pn = examplePanel(), H = setup([pn]); H.project().ext ||= {}; H.project().ext.thermal = { panels: { YOK: { report: true }, '*': { report: false } } }; H.project().ext.cabinet = { panels: { YOK: { report: true } } };
  for (const fn of [thermalReport, cabinetReport]) { const w = yaz(fn, { list: [pn] }); assert.deepEqual(w.ctx.findings.map((x) => [x.code, x.severity]), [['RPT.SECTION', 'unchecked']]); assert.match(w.text, /"YOK|YOK\\" panosu projede yok/); }
});

test('MESAJLAR sayısı: raporda yazılan arazi, verim, sürücü ve boyutlandırma hataları ikinci kez sayılmaz', () => {
  const f = (pack, message) => ({ pack, message, severity: 'error', state: 'open', code: 'X', refs: {} });
  const L = [f('gesyerles-fark', 'A: uygun değil'), f('gesyerles-fark', 'B: uygun değil'), f('gesverim-guncel', 'm'), f('aydinlatma-enerji', 'm'), f('dimension', 'd')];
  const P = (rep) => ({ ext: { pvlayout: { layouts: [{ name: 'A', report: true }, { name: 'B', report: false }] }, dimension: { dim: { report: rep } } } });
  assert.deepEqual(errorsOutsideReport(L, P(true)).map((x) => x.message), ['B: uygun değil']);
  assert.deepEqual(errorsOutsideReport(L, P(false)).map((x) => x.message), ['B: uygun değil', 'd']);
});

test('katalog kaydı bulunamayan cihaz ve farklı Ze uygunsuzluk sayılmaz, pano adı bir kez yazılır', async () => {
  const pn = newPanel(); pn.name = 'ADP'; pn.Ze = 0.05; pn.circuits = [{ no: '1', desc: 'Priz', P: 2, cos: 1, phase: 'L1', L: 10, S: 2.5, In: 16, curve: 'B', cable: 'NYM 3x2,5', catalogId: 'YOK-123' }];
  setup([pn]);
  const res = computeProject([pn]).get('ADP'); assert.ok(res.rows[0].recIssue, 'kayıt yok');
  const r = await rapor([pn]); assert.match(r.son, /Uygunsuzluk sayılmayan uyarılar:\n• ADP: Katalog kaydı bu katalogda yok/); assert.doesNotMatch(r.out.join('\n'), /ADP: ADP:/);
  const kirmizi = r.son.split('Uygunsuzluk sayılmayan')[0]; assert.doesNotMatch(kirmizi, /Katalog kaydı/);
});
