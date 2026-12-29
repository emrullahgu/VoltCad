// OG kablo (OGKABLO) ve trafo yaşlanma (TRAFOYASLANMA): rapor MESAJLAR ile aynı yargıyı verir; eksik yük "uygun" üretmez.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setHost } from '../src/ext-api.js';
import { thermState, txInput } from '../src/ext/thermeq.js';
import { rateCable } from '../src/mvcable/iec60287.js';
import { evaluate } from '../src/rules.js';
import { electricalReport } from '../src/elreport.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { newPanel } from '../src/panel.js';

function ortam(circuits = []) {
  const P = { cur: 0, ext: {}, source: { SkQ: 500, Sr: 1600, uk: 6, Pk: 14, P0: 1.7, Ur: 400, c: 1.1 }, list: [{ ...newPanel(), name: 'ADP', supply: 'trafo', ks: 1, feeder: { cable: '4x(4x240)', n: 4, L: 10, S: 240, Spe: 240, mat: 'Cu' }, circuits }] };
  setHost({ project: () => P, saveProject() {} });
  return { P, st: thermState(), kod: (re) => evaluate({ doc: null, project: P }).findings.filter((f) => re.test(f.code)).map((f) => f.severity) };
}
async function rapor(P) {
  let y = ''; class Doc extends PdfDoc { para(s, ...x) { y += `${s}\n`; return super.para(s, ...x); } }
  await electricalReport(P.list, {}, P.source, { Doc }); return { y, sonuc: y.split('\n').filter((s) => s.startsWith('• ')).join('\n') };
}
const YUK = { no: '1', desc: 'Üretim', kind: 'diger', phase: '3F', P: 1500, cos: 0.95, L: 20, cable: 'NYY 4x240', S: 240, curve: 'C', In: 0, rcd: false };

test('OG kablo: aşırı yük raporun sonucunda da var; yük akımı girilmemişse "kontrol edilemedi"', async () => {
  const { P, st, kod } = ortam(), s = st.studies[0], I = rateCable(s.cable, s.inst).I;
  st.report = true; s.Iload = I * 1.5; s.sys = { len: 100, cosfi: 0.9, dUlim: 5, U: 20, cat: 'A', Ik: 10, tk: 1 }; // hat denetimleri tam
  assert.deepEqual(kod(/^OG\.KABLO/), ['error']); assert.match((await rapor(P)).sonuc, /OG kablo 1: yük akımı 816 A > 544 A/);
  s.Iload = I * 0.5; assert.deepEqual(kod(/^OG\.KABLO/), []);
  let r = await rapor(P); assert.doesNotMatch(r.sonuc, /OG kablo 1/); assert.match(r.y, /OG kablo 1: yük akımı 272 A ≤ 544 A/);
  s.Iload = ''; s.sys = {}; assert.deepEqual(kod(/^OG\.KABLO/), [], 'pencerenin açtığı, dokunulmamış örnek etüt projenin kablosu değildir');
  r = await rapor(P); assert.doesNotMatch(r.sonuc, /OG kablo 1/); assert.match(r.y, /OG kablo 1: yük akımı girilmedi/);
  for (const [o, k, v] of [[s, 'name', 'TR-1 girişi'], [s.inst, 'rhoSoil', 2.5], [s.cable, 'S', 95]]) { const e = o[k]; o[k] = v; assert.deepEqual(kod(/^OG\.KABLO/), ['unchecked'], k); o[k] = e; }
  s.name = 'OG kablo 1 (TR-1)'; assert.deepEqual(kod(/^OG\.KABLO/), ['unchecked']); r = await rapor(P); assert.match(r.sonuc, /OG kablo 1.*yük akımı girilmedi/); assert.match(r.y, /koşul kontrol edilemedi/);
  st.report = false; assert.deepEqual(kod(/^OG\.KABLO/), [], 'rapora eklenmemiş boş etüt bulgu üretmez');
  setHost(null);
});

test('trafo yaşlanma: yük bilinmiyorken kurgusal örnek profille "uygun" yazılmaz', async () => {
  let O = ortam(); O.st.report = true; O.st.tx.enabled = true;
  assert.equal(txInput(O.st.tx)._sample, true); assert.deepEqual(O.kod(/^TRAFO\.ISIL/), ['unchecked']);
  let r = await rapor(O.P); assert.match(r.sonuc, /IEC 60076-7.*yük/); assert.doesNotMatch(r.y, /Sıcak nokta[^\n]*UYGUN/);
  O.st.tx.input.profile = Array(24).fill(0.7); assert.equal(!!txInput(O.st.tx)._sample, false); assert.deepEqual(O.kod(/^TRAFO\.ISIL/), [], 'kullanıcının profili geçerlidir');
  O = ortam([YUK]); O.st.report = true; O.st.tx.enabled = true;
  assert.ok(Math.abs(txInput(O.st.tx)._scaled.Spk - 1500 / 0.95) < 1); assert.deepEqual(O.kod(/^TRAFO\.ISIL/), ['unchecked'], 'tepe yük bilinse de örnek profil gerçek profil olmaz');
  r = await rapor(O.P); assert.doesNotMatch(r.y, /Sıcak nokta[^\n]*UYGUN/); assert.match(r.y, /Yük akımı[^\n]*UYGUN/); assert.match(r.sonuc, /IEC 60076-7.*profil/);
  O.st.tx.input.profile = [...Array(12).fill(0.4), ...Array(12).fill(0.7)]; assert.deepEqual(O.kod(/^TRAFO\.ISIL/), []); r = await rapor(O.P); assert.match(r.y, /Sıcak nokta[^\n]*UYGUN/);
  setHost(null);
});
