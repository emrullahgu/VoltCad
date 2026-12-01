// AGEXPORT / AGCOZUCU eklentisi (src/ext/netsolver.js): komut kayıtları, diyaloglar (sahte ana makine), tercihlerin
// proje eklenti verisinde saklanması, NETZBUS arka ucu, yük akışı yöntemi ayarı, LISP. Ağ KURGUSALDIR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import { exportDialog, solverDialog, currentVcnet, applyZbus } from '../src/ext/netsolver.js';
import { lfState, computeLoadFlow } from '../src/ext/loadflow.js';
import { setZbusBackend, zSolveLDL, zSolve, SparseY } from '../src/net/sczbus.js';
import { CadDocument } from '../src/document.js';
import { Lisp } from '../src/lisp.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup(dlgAction = null) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, ...(attrs || {}), replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, toast: (m, err) => msgs.push([m, !!err]),
    project: () => project, saveProject() {}, saveBlob: async (...a) => saved.push(a),
    openDlg: (build) => new Promise((resolve) => { const f = mk('form', {}, []); build(f, resolve, () => {}); dlgAction?.(f, resolve); }),
  };
  setHost(H);
  return { doc, project, H, msgs, saved };
}
const find = (n, pred, out = []) => { if (n && typeof n === 'object') { if (pred(n)) out.push(n); for (const k of n.kids || []) find(k, pred, out); } return out; };
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));
const button = (f, label) => find(f, (n) => n.tag === 'button' && textOf(n).includes(label))[0];

test('komutlar, menü ve dışa aktarma öğesi kayıtlı; NETZBUS sistem değişkeni', () => {
  for (const c of ['AGEXPORT', 'AGDISAKTAR', 'AGDIŞAKTAR', 'NETEXPORT']) assert.equal(registry.commands[c], 'netexport', c);
  for (const c of ['AGCOZUCU', 'AGÇÖZÜCÜ', 'NETSOLVER']) assert.equal(registry.commands[c], 'netsolver', c);
  assert.ok(registry.actions.netexport && registry.actions.netsolver);
  assert.ok(registry.menu.some((m) => /AGCOZUCU/.test(m.label)));
  assert.ok(registry.exportItems.some((m) => /OpenDSS/.test(m.label) && m.kbd === 'AGEXPORT'));
  assert.equal(getSysvar('NETZBUS'), 2);
});

test('NETZBUS: 0 yerleşik, 1 LU, 2 otomatik — Z-bus aynı; geçersiz değer reddedilir', () => {
  const Y = new SparseY(3);
  Y.addBranch(0, 1, { R: 0.1, X: 0.2 }); Y.addBranch(1, 2, { R: 0.2, X: 0.1 }); Y.addBranch(0, -1, { R: 0.01, X: 0.05 });
  const ref = zSolveLDL(Y).get(2, 2);
  for (const v of [0, 1, 2]) {
    setSysvar('NETZBUS', v);
    const z = zSolve(Y);
    assert.ok(Math.abs(z.get(2, 2).R - ref.R) < 1e-12 && Math.abs(z.get(2, 2).X - ref.X) < 1e-12, `NETZBUS=${v}`);
    assert.equal(z.backend === 'lu', v === 1, `arka uç ${v}`);
  }
  assert.throws(() => setSysvar('NETZBUS', 5));
  setSysvar('NETZBUS', 2);
  applyZbus(0);
  setZbusBackend(null);
  applyZbus(2);
});

test('AGEXPORT: diyalog → seçilen biçim kaydedilir, tercih proje verisinde; "Tümü" dört dosya', async () => {
  let pick = { fmt: 'matpower', results: false };
  const { saved, project, msgs } = setup((f) => {
    const sel = find(f, (n) => n.tag === 'select');
    sel[0].value = pick.fmt;
    find(f, (n) => n.tag === 'input' && n.type === 'checkbox')[0].checked = pick.results;
    assert.match(find(f, (n) => typeof n.textContent === 'string')[0].textContent, /bara \(\d+ enerjili\), \d+ kapalı dal/);
    button(f, 'Dışa aktar').onclick();
  });
  await exportDialog();
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'deneme.m');
  assert.match(saved[0][1], /^function mpc = deneme/);
  assert.equal(project.ext.netsolver.format, 'matpower');
  assert.equal(project.ext.netsolver.results, false);
  assert.ok(msgs.some(([m]) => /dışa aktarıldı/.test(m)));
  pick = { fmt: 'all', results: true };
  await exportDialog();
  assert.deepEqual(saved.slice(1).map((s) => s[0]).sort(), ['deneme.dss', 'deneme.json', 'deneme.m', 'deneme.py']);
  const json = JSON.parse(saved.find((s) => s[0] === 'deneme.json')[1]);
  assert.ok(json.results?.converged);
});

test('AGEXPORT: iptal hiçbir şey yazmaz; işletme modu seçimi vcnet\'e geçer', async () => {
  const { saved } = setup((f, resolve) => { button(f, 'İptal').onclick(); void resolve; });
  await exportDialog();
  assert.equal(saved.length, 0);
  const c = currentVcnet();
  assert.ok(c.V.mode);
  assert.equal(c.V.name, 'deneme');
});

test('AGCOZUCU: yük akışı yöntemi YUKAKISI ayarına yazılır (ybus) ve kaldırılır; sonuç süpürmeyle aynı', async () => {
  let mode = 'ybus';
  const { project } = setup((f) => {
    const sel = find(f, (n) => n.tag === 'select');
    sel[0].value = mode;
    sel[0].onchange();
    button(f, 'Kapat').onclick();
  });
  const a = computeLoadFlow().L;
  await solverDialog();
  assert.equal(project.ext.loadflow.solver, 'ybus');
  assert.equal(lfState().solver, 'ybus');
  const b = computeLoadFlow().L;
  assert.equal(b.R.solver, 'ybus');
  for (const [k, n] of a.S.nodes) if (n.energized) assert.ok(Math.abs(n.mag[0] - b.S.nodes.get(k).mag[0]) < 1e-4, k);
  mode = 'sweep';
  await solverDialog();
  assert.equal('solver' in project.ext.loadflow, false);
});

test('LISP: (vc:netexport "dss") metin döndürür; bilinmeyen biçim nil', async () => {
  setup();
  const L = new Lisp();
  for (const fn of registry.lispInstallers) { try { fn(L); } catch { /* DOM gerektiren eklentiler */ } }
  const t = await L.evalString('(vc:netexport "dss")');
  assert.match(String(t), /New Circuit\./);
  assert.equal(await L.evalString('(vc:netexport "xyz")'), null);
});
