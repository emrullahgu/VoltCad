// DENGESIZAKIS eklentisi (src/ext/unbal.js): komutlar, sekme, kalıcılık, faz bağlantısı / hat tanımı yazımı (doc.net, geri alma),
// CSV, rapor, kural paketi, sağlayıcı, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, unbalResult } from '../src/ext-api.js';
import { ubState, ubRead, computeUnbal, render, exportCsv, ubReport, PACK, issueToFinding, setLoadConn, setLineSpec } from '../src/ext/unbal.js';
import { evaluate, getPack } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { newPanel } from '../src/panel.js';

function project() {
  const p = newPanel();
  p.name = 'ADP';
  p.circuits = [
    { no: '1', desc: 'Fırın', kind: 'priz', phase: 'L1', P: 6, cos: 1, L: 60, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 32 },
    { no: '2', desc: 'Priz', kind: 'priz', phase: 'L1', P: 3, cos: 0.9, L: 40, cable: 'NYM 3x2,5', S: 2.5, curve: 'B', In: 16 },
    { no: '3', desc: 'Pompa', kind: 'motor', phase: '3F', P: 5.5, cos: 0.85, eta: 0.9, L: 30, cable: 'NYY 4x4', S: 4, curve: 'D', In: 16 },
  ];
  p.feeder = { cable: 'NYY 4x16', L: 120, S: 16, mat: 'Cu', n: 1 };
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
  return { doc, P, H, msgs, saved };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };

test('komut adları, menü, sekme, dışa aktarma, sağlayıcı ve kural paketi kayıtlı', () => {
  for (const c of ['DENGESIZAKIS', 'DENGESİZAKIŞ', 'UNBALFLOW', 'UNBALANCEDFLOW']) assert.equal(registry.commands[c], 'unbalflow', c);
  for (const c of ['DENGESIZAKISCSV', 'UNBALFLOWCSV']) assert.equal(registry.commands[c], 'unbalflowcsv', c);
  assert.ok(registry.actions.unbalflow && registry.actions.unbalflowcsv);
  assert.ok(registry.menu.some((m) => /DENGESIZAKIS/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'unbal'));
  assert.ok(registry.exportItems.some((m) => /Dengesiz akış/.test(m.label)));
  assert.ok(registry.unbalProviders.length >= 1);
  assert.equal(getPack('unbal'), PACK);
  assert.deepEqual(PACK.rules.map((r) => r.code), ['UB.VUF', 'UB.GERILIM', 'UB.NOTR', 'UB.YAKINSAMA', 'UB.TOPOLOJI', 'UB.EKSIK', 'UB.VERI']);
});

test('ayarlar project.ext.unbal; okuma veriyi oluşturmaz', () => {
  const { P } = setup();
  assert.equal(ubRead().vufMax, 2);
  assert.equal(P.ext?.unbal, undefined);
  const st = ubState();
  assert.equal(P.ext.unbal, st);
  st.vufMax = 1.5;
  assert.equal(ubRead().vufMax, 1.5);
});

test('hesap: faz gerilimleri, nötr akımı, VUF; önbellek, sağlayıcı, mevcut yük akışıyla aynı', () => {
  setup();
  const r = computeUnbal();
  assert.ok(r.U.converged);
  assert.equal(computeUnbal(), r, 'aynı girdi → önbellek');
  assert.equal(unbalResult(), r.U);
  assert.ok(r.U.compare.maxDiffPu < 1e-6, 'kablo modeli → YUKAKISI ile aynı');
  const bus = r.U.S.nodes.get('P:ADP');
  assert.ok(bus.vuf > 0, 'L1 ağırlıklı yük → dengesizlik');
  assert.ok(bus.mag[0] < bus.mag[1], 'yüklü faz daha düşük');
  const feed = [...r.U.S.branches.values()].find((b) => b.kind === 'line' && b.to === 'P:ADP');
  assert.ok(feed.In > 10, `nötr akımı ${feed.In}`);
});

test('faz bağlantısı ve hat tanımı doc.net\'e tek geri alma adımıyla yazılır; sonuç değişir', async () => {
  const { doc } = setup();
  const r0 = computeUnbal();
  const vuf0 = r0.U.S.nodes.get('P:ADP').vuf;
  await setLoadConn('C:ADP/1', { conn: 'b' });
  assert.deepEqual(doc.net.loadConn['C:ADP/1'], { conn: 'b' });
  const r1 = computeUnbal();
  assert.notEqual(r1, r0);
  assert.ok(r1.U.S.nodes.get('P:ADP').vuf < vuf0, 'yük fazlara dağıtıldı → VUF düşer');
  await setLoadConn('C:ADP/1', { conn: null });
  assert.equal(doc.net.loadConn['C:ADP/1'], undefined);
  const inc = [...r0.M.branches.values()].find((b) => b.kind === 'incomer').id;
  await setLineSpec(inc, { type: 'seq', L: 120, R1: 1.15, X1: 0.08, R0: 4.6, X0: 0.32 });
  assert.equal(doc.net.lines[inc].type, 'seq');
  const r2 = computeUnbal();
  const b2 = r2.U.S.branches.get(inc);
  assert.equal(b2.meta.lineType, 'seq');
  assert.ok(r2.U.S.nodes.get('P:ADP').grounded, 'Kron hattı → bara nötrü topraklı');
  doc.undo();
  assert.equal(doc.net.lines?.[inc], undefined, 'geri alma hat tanımını kaldırır');
  await setLineSpec(inc, null);
});

test('sekme çizimi, düzenleme tabloları ve CSV', async () => {
  const { saved } = setup();
  ubState();
  const el = { replaceChildren(...k) { this.kids = k.flat(); }, kids: [] };
  render(el);
  const s = text(el);
  assert.match(s, /Düğüm gerilimleri/);
  assert.match(s, /Yük faz bağlantısı/);
  assert.match(s, /Hat tanımı/);
  assert.ok(find(el, (n) => n.attrs?.['data-node'] === 'P:ADP').length === 1);
  assert.ok(find(el, (n) => n.attrs?.['data-load'] === 'C:ADP/1').length === 1);
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /deneme_dengesizakis\.csv/);
  assert.match(saved[0][1], /VUF %/);
});

test('kural paketi: yalnız etüt açıksa; eşik aşımı → UB.VUF / UB.NOTR bulguları pano başvurulu', () => {
  const { doc, P } = setup();
  let res = evaluate({ doc, project: P }, { packs: ['unbal'] });
  assert.equal(res.findings.length, 0, 'ext.unbal yokken bulgu yok');
  const st = ubState();
  st.vufMax = 0.01; st.inRatio = 5;
  res = evaluate({ doc, project: P }, { packs: ['unbal'] });
  const v = res.findings.filter((f) => f.code === 'UB.VUF');
  assert.ok(v.length >= 1);
  assert.equal(v[0].refs.panel, 'ADP');
  assert.ok(res.findings.some((f) => f.code === 'UB.NOTR'));
  const again = evaluate({ doc, project: P }, { packs: ['unbal'] });
  assert.deepEqual(again.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort());
  assert.deepEqual(issueToFinding({ code: 'x', text: 't', ids: ['C:ADP/3'] }).refs, { panel: 'ADP', circuit: '3' });
  assert.deepEqual(issueToFinding({ code: 'x', text: 't', ids: ['B:ADP/→TP'] }).refs, { panel: 'TP' });
});

test('rapor bölümü ve LISP', async () => {
  const { doc } = setup();
  ubState();
  const r = computeUnbal();
  const D = new PdfDoc({ title: 'test' });
  ubReport(D, r.U, r.M);
  for (const fn of registry.reportSections) { try { fn(D, {}); } catch { /* diğer birimler */ } }
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const v = await lisp.evalString('(vc:unbal-vuf "ADP")');
  assert.ok(Math.abs(v - r.U.S.nodes.get('P:ADP').vuf) < 1e-9);
  const u = await lisp.evalString('(vc:unbal-bus "ADP")');
  assert.equal(u.length, 3);
});
