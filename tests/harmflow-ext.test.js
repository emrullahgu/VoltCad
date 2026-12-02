// HARMONIKAG eklentisi (src/ext/harmflow.js): komutlar, sekme, ayar kalıcılığı, hesap önbelleği, CSV, rapor bölümü, kural paketi
// "harmflow" (bulgular), getHarmonics 'hf:' profilleri, harmFlowResult sağlayıcısı ve frekans taraması grafiği.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getHarmonics, harmFlowResult } from '../src/ext-api.js';
import { hfState, hfRead, computeHarmFlow, render, exportCsv } from '../src/ext/harmflow.js';
import { harmflowReport, harmflowCsv, scanSvg } from '../src/net/harmreport.js';
import { harmflowFindings, HFLOW_CODES, HFLOW_PACK } from '../src/rules/harmflow.js';
import { createContext, evaluate, getPack } from '../src/rules.js';
import { frequencyScan } from '../src/net/harmflow.js';
import { CadDocument } from '../src/document.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { buildingProject, buildingNet } from './netmodel-fixtures.js';

function setup(ext = null) {
  const doc = new CadDocument();
  doc.net = buildingNet();
  const project = buildingProject();
  if (ext) project.ext = { harmflow: ext };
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
const EXT = { byKind: { priz: '6p' }, filters: [{ bus: 'ADP-A', type: 'cap', Qeff: 50 }] };

test('komut adları, menü, sekme, dışa aktarma, kural paketi ve kancalar kayıtlı', () => {
  for (const c of ['HARMONIKAG', 'HARMONİKAĞ', 'HARMFLOW', 'HARMONICFLOW']) assert.equal(registry.commands[c], 'harmflow', c);
  for (const c of ['HARMONIKAGCSV', 'HARMFLOWCSV']) assert.equal(registry.commands[c], 'harmflowcsv', c);
  assert.ok(registry.actions.harmflow && registry.actions.harmflowcsv);
  assert.ok(registry.menu.some((m) => /HARMONIKAG/.test(m.label)));
  assert.ok(registry.tabs.some((t) => t.key === 'harmflow'));
  assert.ok(registry.exportItems.some((m) => /harmonik akışı/.test(m.label)));
  assert.ok(registry.harmFlowProviders.length >= 1);
  assert.ok(registry.harmonicSources.some((s) => s.name === 'harmflow'));
  assert.ok(getPack('harmflow'));
  assert.equal(HFLOW_PACK.rules.length, Object.keys(HFLOW_CODES).length);
});

test('ayarlar proje eklenti verisinde; kullanıcı açmadan oluşturulmaz', () => {
  const { project } = setup();
  assert.equal(hfRead().law, 'arith');
  assert.equal(project.ext?.harmflow, undefined);
  assert.deepEqual(getHarmonics().filter((p) => p.source === 'harmflow'), []);
  const st = hfState();
  assert.equal(project.ext.harmflow, st);
  st.law = 'iec';
  assert.equal(hfState().law, 'iec');
});

test('hesap, önbellek, sağlayıcı, hf: profilleri, sekme ve CSV', async () => {
  const { saved } = setup(structuredClone(EXT));
  const r = computeHarmFlow();
  assert.ok(r.S.orders.length > 5);
  assert.equal(computeHarmFlow(), r, 'aynı girdi → önbellek');
  assert.equal(harmFlowResult(), r.S);
  const pr = getHarmonics().filter((p) => p.source === 'harmflow');
  assert.ok(pr.length > 3 && pr.every((p) => p.key.startsWith('hf:')));
  // sekme
  const el = { replaceChildren(...k) { this.kids = k; } };
  render(el);
  const t = text(el.kids);
  assert.ok(/THDv/.test(t) && /PCC/.test(t) && /Kondansatör \/ filtre görevi/.test(t), 'sonuç bölümleri');
  // CSV
  await exportCsv();
  assert.equal(saved.length, 1);
  assert.match(saved[0][0], /_harmonikag\.csv$/);
  assert.match(saved[0][1], /THDv/);
});

test('rapor bölümü (PdfDoc) ve CSV biçimi', () => {
  setup(structuredClone({ ...EXT, emission: { on: true, Si: 0.5, St: 20 } }));
  const S = computeHarmFlow().S;
  const D = new PdfDoc();
  harmflowReport(D, S);
  const calls = [];
  const fake = new Proxy({}, { get: (o, k) => (...a) => calls.push([k, a]) });
  harmflowReport(fake, S);
  assert.ok(calls.some(([k, a]) => k === 'heading' && /HARMONIKAG/.test(a[0])));
  assert.ok(calls.filter(([k]) => k === 'table').length >= 3);
  const csv = harmflowCsv(S);
  assert.ok(csv.split('\r\n').length > S.buses.length + S.branches.length);
  // bina örneğinde PCC AG (400 V): aşama 2 tahsisi yapılmaz (OG/YG PCC gerekir), rapor açıklama yazar
  assert.ok(S.emission && S.emission.lv === true && S.emission.rows.length === 0);
  assert.ok(calls.some(([k, a]) => k === 'para' && /Emisyon tahsisi yapılmadı/.test(a[0])));
});

test('kural paketi: bulgular kod, şiddet ve pano başvurusu ile; proje verisi yoksa bulgu yok', () => {
  const { doc, project } = setup(structuredClone({ ...EXT, IL: 5 }));
  const res = evaluate(createContext({ doc, project }), { packs: ['harmflow'] });
  const codes = new Set(res.findings.map((f) => f.code));
  assert.ok(codes.has('HFLOW.TDD'), [...codes].join(','));
  assert.ok(res.findings.every((f) => f.pack === 'harmflow' && f.clause !== undefined));
  const again = evaluate(createContext({ doc, project }), { packs: ['harmflow'] });
  assert.deepEqual(again.findings.map((f) => f.id).sort(), res.findings.map((f) => f.id).sort(), 'kararlı kimlik');
  delete project.ext.harmflow;
  assert.equal(evaluate(createContext({ doc, project }), { packs: ['harmflow'] }).findings.length, 0);
  // eşleme: bara bulgusu pano başvurusu taşır
  const f = harmflowFindings({ issues: [{ code: 'thdv', severity: 'error', text: 'x', ids: ['P:ADP-A'] }, { code: 'bilinmeyen', ids: [] }] });
  assert.equal(f.length, 1);
  assert.equal(f[0].refs.panel, 'ADP-A');
  assert.equal(f[0].code, 'HFLOW.THDV');
});

test('frekans taraması grafiği (SVG metni)', () => {
  setup(structuredClone(EXT));
  const S = computeHarmFlow().S;
  const sc = frequencyScan(S.hnet, { from: 1, to: 25, step: 0.1 });
  const svg = scanSvg(sc, { orders: S.orders });
  assert.match(svg, /^<svg/);
  assert.match(svg, /<path d="M/);
  assert.match(scanSvg({ h: [], series: [] }), /Tarama sonucu yok/);
});
