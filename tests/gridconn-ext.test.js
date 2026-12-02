// GESBAGLANTI eklentisi (src/ext/gridconn.js): komutlar, ayar kalıcılığı, sekme, CSV, rapor bölümü, kural paketi, sonuç kaynağı, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, gridConnResult } from '../src/ext-api.js';
import {
  dgState, dgRead, computeGridConn, render, exportCsv, dgReport, dgFindings, dgCtxFindings, loadRegsText, DG_PACK, registerDgPack,
} from '../src/ext/gridconn.js';
import { evaluate, createContext, getPack } from '../src/rules.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { DG_CODES } from '../src/net/dergen.js';
import { plantProject, plantNet } from './gridconn-fixtures.js';

function setup({ ext = true } = {}) {
  const doc = new CadDocument();
  doc.net = plantNet();
  const project = plantProject();
  if (ext) project.ext = { gridconn: { exportLimit: 50 } };
  const msgs = [], saved = [];
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, project, H, msgs, saved, mk };
}
const text = (n) => (n == null ? '' : typeof n === 'string' || typeof n === 'number' ? String(n) : Array.isArray(n) ? n.map(text).join('') : (n.kids || []).map(text).join(''));

test('komut adları, menü, sekme, dışa aktarma, kural paketi ve sonuç kaynağı kayıtlı', () => {
  for (const c of ['GESBAGLANTI', 'GESBAĞLANTI', 'DERBAGLANTI', 'GRIDCONN', 'DGCONNECT']) assert.equal(registry.commands[c], 'gridconn', c);
  for (const c of ['GESBAGLANTICSV', 'GRIDCONNCSV']) assert.equal(registry.commands[c], 'gridconncsv', c);
  for (const c of ['GESKURAL', 'GRIDCONNREGS']) assert.equal(registry.commands[c], 'gridconnregs', c);
  assert.ok(registry.actions.gridconn && registry.actions.gridconncsv && registry.actions.gridconnregs);
  assert.ok(registry.menu.some((m) => /GESBAGLANTI/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'gridconn'));
  assert.ok(registry.exportItems.some((m) => /GES bağlantı/.test(m.label)));
  assert.ok(registry.gridConnSources.length >= 1);
  assert.ok(getPack('gridconn'));
  assert.equal(registerDgPack(), 'gridconn', 'yinelenen kayıt zararsız');
  assert.deepEqual(DG_PACK.rules.map((r) => r.code).sort(), Object.keys(DG_CODES).sort());
});

test('ayarlar proje eklenti verisinde (project.ext.gridconn) normalize edilir; okuma veri oluşturmaz', () => {
  const { project } = setup({ ext: false });
  assert.equal(dgRead().minLoad, 25);
  assert.equal(project.ext, undefined, 'dgRead proje verisi oluşturmaz');
  const st = dgState();
  assert.equal(project.ext.gridconn, st);
  st.minLoad = 10;
  assert.equal(dgState().minLoad, 10);
  assert.equal(dgRead().minLoad, 10);
});

test('hesap: doc.net kaynakları, önbellek, gridConnResult ve ayar yaması', () => {
  setup();
  const r = computeGridConn();
  assert.equal(r.A.dg.length, 2);
  assert.ok(r.A.export.P > 50 && r.A.export.limit === 50);
  assert.equal(computeGridConn(), r, 'aynı girdi → önbellek');
  assert.equal(gridConnResult(), r.A);
  const other = gridConnResult({ settings: { exportLimit: 1000 } });
  assert.notEqual(other, r.A);
  assert.ok(!other.issues.some((i) => i.code === 'GEN.EXPORT'));
});

test('kural paketi: bulgular yalnız GESBAGLANTI yapılandırılmışsa; kod ve pano başvurusu', () => {
  const { doc, project } = setup();
  const res = evaluate({ doc, project }, { packs: ['gridconn'] });
  const f = res.findings;
  assert.ok(f.some((x) => x.code === 'GEN.EXPORT' && x.severity === 'error'));
  assert.ok(f.some((x) => x.code === 'GEN.ICN.PRE' && x.refs.panel === 'ADP'));
  assert.ok(f.every((x) => x.pack === 'gridconn'));
  // kimlikler kararlı
  const again = evaluate({ doc, project }, { packs: ['gridconn'] }).findings;
  assert.deepEqual(again.map((x) => x.id).sort(), f.map((x) => x.id).sort());
  // yapılandırılmamış proje: bulgu yok
  const s2 = setup({ ext: false });
  assert.equal(evaluate({ doc: s2.doc, project: s2.project }, { packs: ['gridconn'] }).findings.length, 0);
  assert.deepEqual(dgCtxFindings(createContext({ doc: s2.doc, project: s2.project })), []);
  // dgFindings biçimi
  const raw = dgFindings(computeGridConn().A);
  assert.ok(raw.every((x) => x.id.startsWith(x.code + '@') && x.fix));
});

test('sekme: ayarlar, kaynak / kural tabloları ve sonuçlar çizilir; düzenleme kalıcı', () => {
  const { project, mk } = setup();
  const el = mk('div', {}, []);
  render(el);
  const t = text(el);
  assert.match(t, /Bağlantı noktası gerilim yükselmesi/);
  assert.match(t, /Kural kümesi — TR lisanssız/);
  assert.match(t, /FV-1/);
  assert.match(t, /BESS-1/);
  assert.match(t, /Kısa devre: evirici katkısı/);
  assert.match(t, /resmî başvuru formu/);
  // kaynak satırı ayarı oluşturuldu
  assert.ok(project.ext.gridconn.sources.PV1);
  // boş kural değişiklikleri saklanmaz
  assert.deepEqual(dgState().regs, {});
});

test('CSV dışa aktarma ve rapor bölümü (PdfDoc)', async () => {
  const { saved } = setup();
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.equal(saved[0][0], 'deneme_ges_baglanti.csv');
  assert.match(saved[0][1], /Bağlantı Görüşü Ön Değerlendirmesi/);
  const D = new PdfDoc();
  dgReport(D, computeGridConn().A);
  const pdf = D.build ? D.build() : null;
  assert.ok(D.pages?.length || pdf, 'rapor sayfası üretildi');
  // kayıtlı rapor bölümü yalnız ayar varken çalışır
  let called = 0;
  const fake = { heading: () => { called++; }, para() {}, kv() {}, table() {} };
  for (const fn of registry.reportSections) { try { fn(fake, {}); } catch { /* diğer bölümler */ } }
  assert.ok(called >= 1);
});

test('kullanıcı kural kümesi yükleme', () => {
  setup();
  const { set } = loadRegsText(JSON.stringify({ format: 'voltcad-regs', id: 'edas-x', name: 'EDAŞ X', checks: [{ id: 'X1', kind: 'exportLimit', value: 1000, severity: 'error' }] }));
  assert.equal(set.id, 'edas-x');
  const A = computeGridConn().A;
  assert.equal(A.regs.name, 'EDAŞ X');
  assert.equal(A.checks.length, 1);
  assert.throws(() => loadRegsText('[]'), /geçerli denetim yok/);
});

test('LISP: (vc:gesbaglanti-du) ve (vc:gesbaglanti-ihracat)', async () => {
  const { doc } = setup();
  const host = { doc, editor: { sel: new Set(), currentLayer: '0' }, print() {} };
  const lisp = new Lisp(host);
  for (const fn of registry.lispInstallers) { try { fn(lisp, host); } catch { /* DOM gerektiren eklentiler */ } }
  const du = await lisp.evalString('(vc:gesbaglanti-du)');
  assert.ok(typeof du === 'number' && du >= 0 && du < 1, String(du));
  const ex = await lisp.evalString('(vc:gesbaglanti-ihracat)');
  assert.ok(typeof ex === 'number' && ex > 100);
});
