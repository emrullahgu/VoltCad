// DINAMIKKALKIS / FLICKER eklentisi (src/ext/motordyn.js): komutlar, sekmeler, kalıcılık, CSV, rapor, kural paketi, sağlayıcı, LISP
// Tüm veriler KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, motorDynResult } from '../src/ext-api.js';
import {
  mdRead, mdState, flkRead, flkState, computeMotorDyn, computeFlicker, flickerRows, pccOf, renderDyn, renderFlicker, exportDynCsv,
  exportFlickerCsv, mdReport, flkReport, plotSvg, PACK,
} from '../src/ext/motordyn.js';
import { evaluate, getPack } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { newPanel } from '../src/panel.js';

function project() {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 30, eta: 0.92, cos: 0.85, kst: 7.5, cosst: 0.3, tlr: 2.1, L: 120, cable: 'NYY 4x10', S: 10, curve: 'D', In: 63 },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 7.5, eta: 0.9, cos: 0.84, L: 30, cable: 'NYY 4x2,5', S: 2.5, curve: 'D', In: 20 },
    { no: '3', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ];
  return { list: [p], source: { SkQ: 250, Sr: 250, uk: 4, Pk: 3.25, Ur: 400 } };
}
function setup() {
  const doc = new CadDocument();
  const P = project();
  const msgs = [], saved = [], ran = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run: (c) => ran.push(c) }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => P, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, P, H, msgs, saved, ran };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };

test('komut adları, menü, sekmeler, dışa aktarma, sağlayıcı ve kural paketi kayıtlı', () => {
  for (const c of ['DINAMIKKALKIS', 'DİNAMİKKALKIŞ', 'MOTORDYN', 'MOTORHIZLANMA']) assert.equal(registry.commands[c], 'motordyn', c);
  for (const c of ['DINAMIKKALKISCSV', 'MOTORDYNCSV']) assert.equal(registry.commands[c], 'motordyncsv', c);
  for (const c of ['FLICKER', 'KIRPISMA', 'KIRPIŞMA']) assert.equal(registry.commands[c], 'flicker', c);
  assert.equal(registry.commands.FLICKERCSV, 'flickercsv');
  assert.ok(registry.actions.motordyn && registry.actions.flicker && registry.actions.motordyncsv && registry.actions.flickercsv);
  assert.ok(registry.tabs.some((t) => t.key === 'motordyn') && registry.tabs.some((t) => t.key === 'flicker'));
  assert.ok(registry.menu.some((m) => /DINAMIKKALKIS/.test(m.label)) && registry.menu.some((m) => /FLICKER/.test(m.label)));
  assert.ok(registry.exportItems.some((m) => /Dinamik/.test(m.label)) && registry.exportItems.some((m) => /Flicker/.test(m.label)));
  assert.ok(registry.motorDynProviders.length >= 1);
  assert.equal(getPack('motordyn'), PACK);
  assert.deepEqual(PACK.rules.map((r) => r.code), ['MD.KALKIS', 'MD.SURE', 'MD.EKSIK', 'MD.VERI', 'FLK.PST', 'FLK.PLT', 'FLK.D', 'FLK.EKSIK']);
});

test('ayarlar project.ext.motordyn / project.ext.flicker; okuma veriyi oluşturmaz', () => {
  const { P } = setup();
  assert.equal(mdRead().endFrac, 0.95);
  assert.equal(flkRead().alpha, 3);
  assert.equal(P.ext?.motordyn, undefined);
  assert.equal(P.ext?.flicker, undefined);
  const st = mdState();
  assert.equal(P.ext.motordyn, st);
  st.motors['ADP/1'] = { J: 1.5, nN: 1475 };
  assert.equal(mdRead().motors['ADP/1'].J, 1.5);
  const fs = flkState();
  assert.equal(P.ext.flicker, fs);
  fs.perHour = 6;
  assert.equal(flkRead().perHour, 6);
  // JSON gidiş-dönüş (.vcad)
  const back = JSON.parse(JSON.stringify(P.ext));
  assert.deepEqual(mdRead(), { ...mdRead(), ...back.motordyn });
});

test('hesap, önbellek, sağlayıcı; flicker satırları ODN barasından', () => {
  setup();
  const st = mdState();
  st.motors['ADP/1'] = { J: 1.5, nN: 1475, tk: 2.7, perHour: 4 };
  const r = computeMotorDyn();
  assert.equal(r.D.results.length, 2);
  assert.equal(computeMotorDyn(), r, 'aynı girdi → önbellek');
  const pump = r.D.results.find((x) => x.key === 'ADP/1');
  assert.equal(pump.sim.status, 'ok');
  const pcc = pccOf(pump);
  assert.ok(pcc && pcc.Sk === Math.max(...pump.buses.map((b) => b.Sk)));
  const fst = flkRead();
  const rows = flickerRows(r.D, fst);
  const pr = rows.find((x) => x.key === 'ADP/1');
  assert.ok(pr.d > 0 && pr.perHour === 4);
  assert.ok(Math.abs(pr.d - pcc.dipMax * pcc.pre / 100) < 1e-6, 'dmax = U_önce − U_min (% Un)');
  const prov = motorDynResult();
  assert.equal(prov.dyn, r.D);
  assert.ok(prov.flicker.rows.length === 2);
  const { F } = computeFlicker();
  assert.ok(F.total.pst > 0);
});

test('sekmeler: dinamik kalkış (grafik, bara tablosu) ve flicker; CSV', async () => {
  const { saved, ran } = setup();
  mdState();
  const el = { replaceChildren(...k) { this.kids = k.flat(); }, kids: [] };
  renderDyn(el);
  const s = text(el);
  assert.match(s, /Motorlar \(dinamik veri\)/);
  assert.match(s, /Zaman serisi/);
  assert.equal(find(el, (n) => n.attrs?.['data-result'] === 'ADP/1').length, 1);
  assert.equal(find(el, (n) => n.attrs?.['data-motor'] === 'ADP/2').length, 1);
  const plot = find(el, (n) => n.attrs?.['data-md'] === 'plot');
  assert.equal(plot.length, 1);
  assert.match(plot[0].attrs.html, /^<svg/);
  assert.match(plot[0].attrs.html, /polyline/);
  // Flicker düğmesi komutu çalıştırır
  const btn = find(el, (n) => n.tag === 'button' && text(n) === 'Flicker')[0];
  btn.attrs.onclick();
  assert.deepEqual(ran, ['flicker']);
  const fs = flkState();
  fs.sources.push({ name: 'Kaynak X', d: 1.2, F: 1, perHour: 20 });
  const el2 = { replaceChildren(...k) { this.kids = k.flat(); }, kids: [] };
  renderFlicker(el2);
  const s2 = text(el2);
  assert.match(s2, /Toplam \(α = 3\)/);
  assert.equal(find(el2, (n) => n.attrs?.['data-flk'] === 'ADP/1').length, 1);
  assert.equal(find(el2, (n) => n.attrs?.['data-flk'] === 'el0').length, 1);
  await exportDynCsv();
  await exportFlickerCsv();
  assert.equal(saved.length, 2);
  assert.match(saved[0][0], /deneme_dinamikkalkis\.csv/);
  assert.match(saved[0][1], /Zaman serisi/);
  assert.match(saved[1][0], /deneme_flicker\.csv/);
  assert.match(saved[1][1], /Kaynak X/);
  assert.equal(plotSvg({ sim: { samples: { t: [] } } }), null);
});

test('kural paketi: yalnız etüt açıksa; durma → MD.KALKIS, Pst → FLK.PST bulguları pano / devre başvurulu', () => {
  const { doc, P } = setup();
  let res = evaluate({ doc, project: P }, { packs: ['motordyn'] });
  assert.equal(res.findings.length, 0, 'ext verisi yokken bulgu yok');
  const st = mdState();
  st.motors['ADP/1'] = { J: 1.5, load: { type: 'const', t0: 3, tn: 3 } }; // kalkış momenti yetmez
  const fs = flkState();
  fs.limits.pst = 0.05;
  res = evaluate({ doc, project: P }, { packs: ['motordyn'] });
  const k = res.findings.filter((f) => f.code === 'MD.KALKIS');
  assert.ok(k.length >= 1);
  assert.equal(k[0].refs.panel, 'ADP');
  assert.equal(k[0].refs.circuit, '1');
  assert.ok(res.findings.some((f) => f.code === 'MD.VERI'));
  assert.ok(res.findings.some((f) => f.code === 'FLK.PST'));
  const again = evaluate({ doc, project: P }, { packs: ['motordyn'] });
  assert.deepEqual(again.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort());
});

test('rapor bölümleri ve LISP', async () => {
  const { doc } = setup();
  mdState(); flkState();
  const r = computeMotorDyn();
  const D = new PdfDoc({ title: 'test' });
  mdReport(D, r.D);
  flkReport(D, computeFlicker().F);
  for (const fn of registry.reportSections) fn(D, {});
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const t = await lisp.evalString('(vc:motordyn-time "ADP/1")');
  assert.ok(Math.abs(t - r.D.results.find((x) => x.key === 'ADP/1').sim.tAcc) < 1e-9);
  const p = await lisp.evalString('(vc:flicker-pst)');
  assert.ok(typeof p === 'number' && p > 0);
});
