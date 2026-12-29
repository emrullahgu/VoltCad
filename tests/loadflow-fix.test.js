// YUKAKISI inceleme düzeltmeleri: KAYIPRAPOR kaynağının ext verisi yaratmaması, rapor bölümü, RDF / trafo ks uyumu
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { lfState, lfRead } from '../src/ext/loadflow.js';
import { computeAll, lossState } from '../src/ext/losses.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup(ext) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  if (ext) project.ext = { ...(project.ext || {}), ...ext };
  const mk = (tag, attrs, kids) => ({ tag, attrs: attrs || {}, kids, replaceChildren(...k) { this.kids = k.flat(); }, append(...k) { this.kids.push(...k.flat()); } });
  const h = (tag, attrs, ...kids) => mk(tag, attrs, kids.flat().filter((k) => k != null));
  setHost({
    app: { message() {}, fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast() {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async () => {},
  });
  return { doc, project };
}
const headings = () => {
  const D = new PdfDoc({ title: 'test' });
  const hs = [];
  const orig = D.heading.bind(D);
  D.heading = (t, ...a) => { hs.push(String(t)); return orig(t, ...a); };
  for (const fn of registry.reportSections) { try { fn(D, {}); } catch { /* diğer bölümler */ } }
  return hs;
};
const LF_HEAD = /Yük akışı \(faz bazında\)/;
const circuitLoss = (r) => JSON.stringify(r.net.circuits);

test('KAYIPRAPOR hesabı project.ext.loadflow oluşturmaz; rapor bölümü kendiliğinden eklenmez', () => {
  const { project } = setup();
  assert.ok(!headings().some((t) => LF_HEAD.test(t)));
  const A = computeAll({});
  assert.equal(A.net.currentSrc, 'loadflow', 'yük akışı akımları yine kullanılır (varsayılan açık)');
  assert.equal(project.ext?.loadflow, undefined, 'kayıp kaynağı ext verisi yaratmamalı');
  assert.ok(!headings().some((t) => LF_HEAD.test(t)), 'ikinci rapor çalıştırması da bölümü eklememeli');
  // YUKAKISI'yı açmak da bölüm eklemez; kullanıcı rapor kutusunu işaretleyince gelir
  lfState();
  assert.ok(project.ext.loadflow);
  assert.ok(!headings().some((t) => LF_HEAD.test(t)), 'pencereyi açmak rapora bölüm eklememeli');
  project.ext.loadflow.report = true;
  assert.ok(headings().some((t) => LF_HEAD.test(t)));
});

test('yük akışı kaynağı etkinken etiket RDF uygulanmadığını söyler', () => {
  setup();
  const A = computeAll({});
  assert.equal(A.net.currentSrc, 'loadflow');
  assert.match(A.net.currentLabel, /RDF/);
});

test('eski proje: KAYIPRAPOR RDF ≠ 1 ve YUKAKISI yapılandırılmamış → devre Ib (RDF etkili)', () => {
  const { project } = setup({ losses: { rdf: 0.5 } });
  assert.equal(lfRead().losses, false);
  const a = computeAll({});
  assert.equal(a.net.currentSrc, 'Ib');
  const b = computeAll({ st: { ...lossState(), rdf: 1 } });
  assert.notEqual(circuitLoss(a), circuitLoss(b), 'RDF sonuca etki eder');
  assert.equal(project.ext.loadflow, undefined);
  // sekme açılınca ayar kalıcı olarak kapalı başlar; kullanıcı açarsa yük akışı kullanılır
  const st = lfState();
  assert.equal(st.losses, false);
  st.losses = true;
  assert.equal(computeAll({}).net.currentSrc, 'loadflow');
});

test('eski proje: trafo ks ≠ 1 de aynı kuralı tetikler; varsayılan değerler tetiklemez', () => {
  setup({ losses: { trafoKs: 0.8 } });
  assert.equal(lfRead().losses, false);
  setup({ losses: { rdf: 1, trafoKs: 1 } });
  assert.equal(lfRead().losses, true);
  assert.equal(computeAll({}).net.currentSrc, 'loadflow');
});
