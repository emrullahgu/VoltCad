// MOTORKALKIS eklentisi (src/ext/motorstart.js): komutlar, sekme, kalıcılık, CSV, rapor, kural paketi, sağlayıcı, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, motorStartResult } from '../src/ext-api.js';
import { msState, msRead, computeMotorStart, render, exportCsv, msReport, PACK, issueToFinding } from '../src/ext/motorstart.js';
import { evaluate, getPack } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { newPanel } from '../src/panel.js';

function project() {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'Pompa', kind: 'motor', phase: '3F', P: 30, eta: 0.92, cos: 0.85, kst: 7.5, cosst: 0.3, L: 120, cable: 'NYY 4x10', S: 10, curve: 'D', In: 63 },
    { no: '2', desc: 'Fan', kind: 'motor', phase: '3F', P: 7.5, eta: 0.9, cos: 0.84, L: 30, cable: 'NYY 4x2,5', S: 2.5, curve: 'D', In: 20 },
    { no: '3', desc: 'Priz', kind: 'priz', phase: 'L1', P: 2, cos: 0.9, L: 20, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
  ];
  return { list: [p], source: { SkQ: 250, Sr: 250, uk: 4, Pk: 3.25, Ur: 400 } };
}

function setup() {
  const doc = new CadDocument();
  const P = project();
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => P, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, P, H, msgs, saved, mk };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };

test('komut adları, menü, sekme, dışa aktarma, sağlayıcı ve kural paketi kayıtlı', () => {
  for (const c of ['MOTORKALKIS', 'MOTORKALKIŞ', 'MOTORSTART']) assert.equal(registry.commands[c], 'motorstart', c);
  for (const c of ['MOTORKALKISCSV', 'MOTORSTARTCSV']) assert.equal(registry.commands[c], 'motorstartcsv', c);
  assert.ok(registry.actions.motorstart && registry.actions.motorstartcsv);
  assert.ok(registry.menu.some((m) => /MOTORKALKIS/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'motorstart'));
  assert.ok(registry.exportItems.some((m) => /Motor kalkışı/.test(m.label)));
  assert.ok(registry.motorStartProviders.length >= 1);
  assert.equal(getPack('motorstart'), PACK);
  assert.deepEqual(PACK.rules.map((r) => r.code), ['MS.MOTOR', 'MS.DIGER', 'MS.YAKINSAMA', 'MS.MOMENT', 'MS.VERI']);
});

test('ayarlar project.ext.motorstart; okuma veriyi oluşturmaz', () => {
  const { P } = setup();
  assert.equal(msRead().dipMotor, 15);
  assert.equal(P.ext?.motorstart, undefined);
  const st = msState();
  assert.equal(P.ext.motorstart, st);
  st.dipMotor = 12;
  assert.equal(msRead().dipMotor, 12);
});

test('hesap, önbellek, sağlayıcı ve motor satırı alanları', () => {
  const { P } = setup();
  const r = computeMotorStart();
  assert.equal(r.R.motors.length, 2);
  assert.equal(r.R.cases.length, 2);
  assert.equal(computeMotorStart(), r, 'aynı girdi → önbellek');
  assert.equal(motorStartResult(), r.R);
  // fan için kabuller (kst, cos φst) bilgi bulgusu
  assert.ok(r.R.issues.some((i) => i.code === 'msAssumed' && /Fan/.test(i.text)));
  // satır alanı (yöntem) değişince sonuç değişir
  P.list[0].circuits[0].start = 'YD';
  const r2 = computeMotorStart();
  assert.notEqual(r2, r);
  const c1 = r.R.cases.find((c) => c.key === 'ADP/1'), c2 = r2.R.cases.find((c) => c.key === 'ADP/1');
  assert.ok(c2.motorsAt[0].dip < c1.motorsAt[0].dip);
});

test('sekme çizimi, sıralı kalkış adımları ve CSV', async () => {
  const { saved } = setup();
  const st = msState();
  st.sequence = { on: true, steps: [{ t: 0, motors: ['ADP/1'] }, { t: 8, motors: ['ADP/2'] }] };
  const el = { replaceChildren(...k) { this.kids = k.flat(); }, kids: [] };
  render(el);
  const s = text(el);
  assert.match(s, /Her motor tek tek/);
  assert.match(s, /Sıralı kalkış/);
  assert.ok(find(el, (n) => n.attrs?.['data-motor'] === 'ADP/1').length === 1);
  assert.ok(find(el, (n) => n.attrs?.['data-case'] === 't8').length === 1);
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /deneme_motorkalkis\.csv/);
  assert.match(saved[0][1], /Adım: t = 8 s/);
});

test('kural paketi: yalnız etüt açıksa; eşik aşımı → MS.MOTOR / MS.DIGER bulguları pano / devre başvurulu', () => {
  const { doc, P } = setup();
  let res = evaluate({ doc, project: P }, { packs: ['motorstart'] });
  assert.equal(res.findings.length, 0, 'ext.motorstart yokken bulgu yok');
  const st = msState();
  st.dipMotor = 1; st.dipOther = 0.5;
  res = evaluate({ doc, project: P }, { packs: ['motorstart'] });
  const mot = res.findings.filter((f) => f.code === 'MS.MOTOR');
  assert.ok(mot.length >= 1);
  assert.equal(mot[0].refs.panel, 'ADP');
  assert.ok(['1', '2'].includes(mot[0].refs.circuit));
  assert.ok(res.findings.some((f) => f.code === 'MS.DIGER' && f.refs.panel === 'ADP'));
  assert.ok(res.findings.some((f) => f.code === 'MS.VERI'));
  // bulgu kimliği kararlı (yeniden değerlendirmede aynı)
  const again = evaluate({ doc, project: P }, { packs: ['motorstart'] });
  assert.deepEqual(again.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort());
  assert.equal(issueToFinding({ code: 'msBusDip', text: 'x', ids: ['P:ADP'] }, { motors: [] }).refs.panel, 'ADP');
});

test('rapor bölümü ve LISP', async () => {
  const { doc } = setup();
  msState();
  const r = computeMotorStart();
  const D = new PdfDoc({ title: 'test' });
  msReport(D, r.R);
  for (const fn of registry.reportSections) fn(D, {});
  assert.ok(D);
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const d = await lisp.evalString('(vc:motorstart-dip "ADP/1")');
  assert.ok(Math.abs(d - r.R.cases.find((c) => c.key === 'ADP/1').motorsAt[0].dip) < 1e-9);
  const w = await lisp.evalString('(vc:motorstart-worst)');
  assert.ok(typeof w === 'number' && w > 0);
});
