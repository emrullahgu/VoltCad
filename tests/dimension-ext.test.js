// BOYUTLANDIR eklentisi (src/ext/dimension.js): komutlar, VCBOYUTMOTOR devri, sağlayıcılar (kısa devre, yük akışı), kural paketleri,
// rapor bölümü, CSV, LISP
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getSysvar, setSysvar } from '../src/ext-api.js';
import '../src/ext/sc2.js';
import '../src/ext/loadflow.js';
import { dimState, runDimension } from '../src/ext/dimension.js';
import { getPack, evaluate } from '../src/rules.js';
import { sizeCircuits, computeProject } from '../src/panel.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { Lisp } from '../src/lisp.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup() {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  const msgs = [], saved = [];
  const h = (tag, attrs, ...kids) => ({ tag, attrs: attrs || {}, kids });
  const H = {
    app: { message: (m) => msgs.push(m), fileName: 'deneme.dxf' }, editor: { run() {} }, renderer: { request() {} },
    get doc() { return doc; }, get modelDoc() { return doc; }, h, $: () => ({ style: {} }), toast: (m) => msgs.push(m), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject() {}, saveBlob: async (...a) => saved.push(a),
  };
  setHost(H);
  return { doc, project, H, msgs, saved };
}

test('komutlar, menü, dışa aktarma, rapor bölümü ve kural paketleri kayıtlı', () => {
  for (const c of ['BOYUTLANDIR', 'KABLOBOYUTLANDIR', 'OTOBOYUT', 'AUTOSIZE', 'CABLESIZING']) assert.equal(registry.commands[c], 'dimdialog', c);
  for (const c of ['BOYUTLANDIRCSV', 'KABLOCETVELI', 'SIZINGCSV']) assert.equal(registry.commands[c], 'dimcsv', c);
  assert.ok(registry.actions.dimdialog && registry.actions.dimcsv);
  assert.ok(registry.menu.some((m) => /BOYUTLANDIR/.test(m.label)));
  assert.ok(registry.exportItems.some((m) => /Kablo hesap cetveli/.test(m.label)));
  assert.ok(getPack('protection') && getPack('dimension'));
});

test('kısa devre ve yük akışı sağlayıcılarıyla proje boyutlandırması (işletme modları zarfı)', () => {
  const { project } = setup();
  const R = runDimension();
  assert.ok(R.rows.length >= 8);
  assert.ok(R.sc, 'kısa devre hesabı kullanıldı');
  const r = R.rows.find((x) => x.pano === 'TP-1' && x.no === '1');
  assert.match(r.ikFrom, /kısa devre/);
  assert.ok(r.Ik1minBus > 0 && r.IkmaxStart > r.Ik1minBus);
  assert.equal(r.sys.sys, 'TN-S');
  assert.equal(r.sys.assumed, false);
  // aşırı yük PANO'nun akımıyla; yük akışı bağlı (karşılaştırma değeri her enerjili satırda var)
  const pano = computeProject(project.list, project.source);
  for (const x of R.rows) { const q = pano.get(x.pano).rows.find((y) => String(y.no) === x.no); assert.ok(Math.abs(x.Ib - Math.max(q.I || 0, q.Imax || 0)) < 0.05, `${x.pano}/${x.no} ${x.Ib}`); }
  assert.ok(R.rows.some((x) => x.ibLf > 0));
  // uygulamadan önce proje değişmez
  assert.equal(project.list[0].circuits[0].S, 2.5);
});

test('VCBOYUTMOTOR: pano "Kesitleri boyutlandır" motora devredilir; 0 iken eski yol', () => {
  const { project } = setup();
  assert.equal(getSysvar('VCBOYUTMOTOR'), 0);
  const pn = project.list[0];
  pn.circuits[0].L = 400; // uzun hat: kesit büyür
  const snap = structuredClone(pn);
  const old = sizeCircuits(structuredClone(snap));
  setSysvar('VCBOYUTMOTOR', 1);
  assert.equal(dimState().dim.engine, true);
  const ch = sizeCircuits(pn);
  assert.ok(Array.isArray(ch) && ch.some((x) => x.no === '1'));
  assert.ok(+pn.circuits[0].S >= +old.find((x) => x.no === '1').to);
  setSysvar('VCBOYUTMOTOR', 0);
  assert.equal(dimState().dim.engine, false);
  const p2 = structuredClone(snap);
  assert.deepEqual(sizeCircuits(p2), old);
});

test('kural paketleri: koruma bulguları ve "dimension" paketinin ayarla açılıp kapanması', () => {
  const { project, doc } = setup();
  project.list[0].circuits[0].desc = 'Asansör frekans çevirici';
  project.list[0].circuits[0].rcdType = 'A';
  const r = evaluate({ project, doc }, { packList: [getPack('protection')] });
  assert.ok(r.findings.some((f) => f.code === 'PROT.RCDTYPE' && f.refs.panel === 'ADP-A'));
  setSysvar('VCBOYUTMOTOR', 0);
  project.ext.dimension.dim.findings = false;
  setSysvar('VCBOYUTMOTOR', 0); // saveState → syncPacks
  assert.equal(getPack('dimension').enabled, false);
  project.ext.dimension.dim = {};
  setSysvar('VCBOYUTMOTOR', 0);
  assert.equal(getPack('dimension').enabled, true);
});

test('rapor bölümü (ayarla), CSV ve LISP', async () => {
  const { project, saved } = setup();
  project.ext = project.ext || {};
  project.ext.dimension = { dim: { report: true }, prot: {} };
  const D = new PdfDoc({ header: 'x', footer: 'y' });
  const issues = [];
  for (const fn of registry.reportSections) fn(D, { issues });
  const ops = D.pages.flat().join('\n');
  assert.ok(ops.length > 2000, 'rapor bölümü çizildi');
  // kapalıyken bölüm eklenmez
  project.ext.dimension.dim.report = false;
  const D2 = new PdfDoc({ header: 'x', footer: 'y' });
  const n0 = D2.pages.flat().join('').length;
  for (const fn of registry.reportSections) fn(D2, { issues: [] });
  assert.equal(D2.pages.flat().join('').length, n0);
  project.ext.dimension.dim.report = true;
  registry.actions.dimcsv();
  await new Promise((r) => setTimeout(r, 30));
  const csv = saved.find((a) => /kablo_cetveli\.csv$/.test(a[0]));
  assert.ok(csv && /Belirleyici ölçüt/.test(csv[1]));
  const L = new Lisp();
  for (const fn of registry.lispInstallers) fn(L, null);
  const s = await L.evalString('(vc:boyut-ozet)');
  assert.match(String(s), /satır/);
});

test('BOYUTLANDIR penceresi: geniş açılır; ayar değişmeden Hesapla projeyi değiştirmez, değişince yazar', async () => {
  const { project, H } = setup();
  const sinif = new Set(), dlg = { style: {}, classList: { add: (c) => sinif.add(c), remove: (c) => sinif.delete(c) } };
  let saves = 0, hesapla = null, kapat = null, buyut = null, genis = false;
  const el = (tag, a, ...k) => { const e = { tag, ...(a || {}), kids: k.flat(), style: {}, append(...x) { e.kids.push(...x); }, replaceChildren(...x) { e.kids = x; }, querySelectorAll: () => [], setAttribute() {}, classList: { add() {} } };
    const yazi = e.kids.filter((x) => typeof x === 'string').join('');
    if (tag === 'button' && yazi === 'Hesapla') hesapla = e; if (tag === 'button' && yazi === 'Kapat') kapat = e; if (tag === 'label' && yazi.includes('Yalnız büyüt')) buyut = e.kids[0]; return e; };
  Object.assign(H, { h: el, $: () => dlg, saveProject: () => { saves++; }, openDlg: (b) => new Promise((ok) => { genis = sinif.has('wide'); b(el('form'), ok, () => {}); }) });
  const once = JSON.stringify(project.ext || null);
  registry.actions.dimdialog(); await new Promise((r) => setTimeout(r, 0));
  assert.ok(genis, 'pencere geniş'); assert.ok(hesapla && kapat && buyut);
  hesapla.onclick();
  assert.equal(saves, 0, 'yalnız hesaplamak kaydetmez'); assert.equal(JSON.stringify(project.ext || null), once);
  buyut.checked = !buyut.checked; buyut.onchange(); hesapla.onclick();
  assert.equal(saves, 1, 'değişen ayar yazılır'); assert.equal(dimState().dim.onlyIncrease, buyut.checked);
  kapat.onclick(); await new Promise((r) => setTimeout(r, 0));
  assert.equal(sinif.has('wide'), false, 'sonraki pencere eski genişlikte');
});
