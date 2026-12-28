// Çizimden pano penceresi: okuma (dilim ve işçi), değerlerin gösterilmesi, onay, düzeltme, çizimde göster, elle alan, PANO'ya al, inceleme modu.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { installDom, El, makeHost } from './_dom.js';
import { Sheet, mk, refSchedule, refDiagram } from './rc10-capraz-ortak.test.js';
import { registry, setHost } from '../src/ext-api.js';
import { newPanel } from '../src/panel.js';
import { isAllowedInReview } from '../src/review/mode.js';

const { body } = installDom();
const { RP, read, stop, take, markArea, _render } = await import('../src/ext/readpanels.js');
const warns = [], realWarn = console.warn;
console.warn = (...a) => { warns.push(a.map((x) => x?.stack || String(x)).join(' ')); realWarn(...a); };
afterEach(() => { delete registry.reviewActive; assert.deepEqual(warns.splice(0), []); });

function drawing({ change = false, layout = false } = {}) {
  const b = mk('DP-1', 6, 1), other = { ...b, rows: b.rows.map((r, i) => (i === 2 && change ? { ...r, In: r.In + 4 } : r)) }, sh = new Sheet();
  refSchedule(sh, b, 0, 0);
  if (!layout) refDiagram(sh, other, 0, 100);
  else { const p = new Sheet(); refDiagram(p, other, 0, 100); sh.doc.layouts.push({ name: 'P1', entities: p.doc.order.map((id) => p.doc.items.get(id).e), viewports: [] }); }
  return { b, doc: sh.doc };
}
function setup(doc, project = { list: [newPanel()], cur: 0, ext: {} }) {
  const log = { zoom: [], layout: [] };
  const ed = { doc, sel: new Set(), selectionChanged() {}, setPrompt(s) { log.prompt = s; }, finishTool() { log.finished = true; }, run(n) { log.ran = n; } };
  const H = makeHost(doc, ed, { project: () => project, saveProject() {}, renderer: { zoomBox: (b) => log.zoom.push(b), request() {} } });
  Object.assign(H.app, { fileName: 'deneme.dxf', inLayout: false, layoutIndex: -1, setLayout(i) { log.layout.push(i); this.inLayout = i >= 0; this.layoutIndex = i; ed.doc = i < 0 ? doc : doc.paperDoc(doc.layouts[i]); ed.sel.clear(); } });
  setHost(H); stop();
  Object.assign(RP, { P: null, unread: [], stamp: null, ents: null, run: null, stale: false, touched: false, done: null, name: '', kind: 'schedule' }); RP.skip.clear(); RP.open.clear();
  body.replaceChildren();
  const el = new El('div');
  body.append(el); _render(el);
  return { H, ed, el, log, project, all: (s) => el.querySelectorAll(s), texts: (s) => el.querySelectorAll(s).map((x) => x.textContent), btn: (label, from = el) => from.querySelectorAll('button').find((b) => b.textContent === label), cell: (id) => el.querySelectorAll('.rp-val').find((x) => x.dataset.cell === id) };
}
const type = (inp, v) => { inp.value = v; inp.fire('change'); };
const nodeWorker = () => {
  const url = new URL('../src/crosscheck/worker.js', import.meta.url).href;
  const code = `const { parentPort } = require('node:worker_threads'); const wait = []; globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
    parentPort.on('message', (data) => (self.onmessage ? self.onmessage({ data }) : wait.push(data))); import(${JSON.stringify(url)}).then(() => { for (const data of wait.splice(0)) self.onmessage({ data }); });`;
  const w = new NodeWorker(code, { eval: true }), out = { postMessage: (m) => w.postMessage(m), terminate: () => w.terminate() };
  w.on('message', (data) => out.onmessage({ data })); w.on('error', (e) => out.onerror(e));
  return out;
};

test('komutlar ve sekme kayıtlı; adında "Deneme" var; okumadan proje değişmez', async () => {
  for (const c of ['CIZIMDENPANO', 'ÇİZİMDENPANO', 'READPANELS']) assert.equal(registry.commands[c], 'readpanels', c);
  assert.match(registry.tabs.find((x) => x.key === 'readpanels').label, /Deneme/);
  const S = setup(drawing().doc), was = JSON.stringify(S.project);
  assert.match(S.texts('.rp-notice')[0], /Deneme/); assert.equal(S.btn('PANO\'ya al'), undefined);
  await read(); assert.equal(JSON.stringify(S.project), was);
});

test('okuma: her değer yazısı, yeri ve güveniyle; olası olan onay bekler, okunamayan bunu söyler', async () => {
  const { b, doc } = drawing(), S = setup(doc), before = doc.order.length;
  const P = await read(); assert.equal(doc.order.length, before);
  assert.equal(P.boards.length, 1); assert.equal(S.all('.rp-row').length, b.rows.length);
  const r = P.boards[0].rows[0], inp = S.cell(`${P.boards[0].id}/${r.id}/breaker`);
  assert.equal(inp.value, `${b.rows[0].curve}${b.rows[0].In}`); assert.match(inp.title, /kesin[\s\S]*Çizimdeki yazı/);
  assert.match(S.texts('.rp-count')[0], /\d+ değer alınacak · \d+ değer onay bekliyor · \d+ değer okunamadı/);
  assert.ok(S.all('.rp-none').length && /okunamadı/.test(S.texts('.rp-none')[0]));
  S.all('.rp-show')[0].click(); assert.ok(S.ed.sel.size && S.log.zoom.length, 'çizimde göster');
});

test('işçide okuma aynı öneriyi verir', async () => {
  const { doc } = drawing(); setup(doc);
  const a = JSON.stringify((await read()).boards), b = JSON.stringify((await read({ makeWorker: nodeWorker })).boards);
  assert.equal(b, a);
});

test('çelişen değer onay ister; tek tek ve sütunca onay; düzeltme; anlaşılmayan yazı reddedilir', async () => {
  const S = setup(drawing({ change: true }).doc), P = await read(), [B] = P.boards, c = B.rows[2].cells.breaker, id = `${B.id}/${B.rows[2].id}/breaker`;
  assert.equal(c.state, 'ask'); assert.match(S.texts('.rp-alt').join(), /tek hat şeması/);
  S.cell(id).parentNode.querySelector('.rp-ok').click(); assert.equal(c.state, 'yes');
  S.btn('↺').click(); assert.equal(c.state, 'ask');
  S.all('.rp-col').find((x) => x.dataset.col === 'breaker').click(); assert.equal(c.state, 'yes');
  type(S.cell(id), 'abc'); assert.equal(c.state, 'yes'); assert.ok(S.H.msgs.some(([m, e]) => e && /anlaşılmadı/.test(m)));
  type(S.cell(id), 'C32'); assert.deepEqual([c.state, c.v.In, c.v.curve], ['edit', 32, 'C']);
  assert.ok(S.btn('Yeniden oku (düzeltmeler silinir)'));
});

test('PANO\'ya al: tek adım, boş açılış panosunun yerine; sonra karşılaştırma "Aynı"; PANO değişince alma durur', async () => {
  const { b, doc } = drawing(), S = setup(doc);
  await read(); const steps = doc.undoStack.length, was = structuredClone(S.project.list);
  S.btn('PANO\'ya al').click();
  assert.deepEqual(S.project.list.map((p) => p.name), ['DP-1']); assert.equal(doc.undoStack.length, steps + 1);
  const p = S.project.list[0]; assert.deepEqual(p.circuits.map((c) => c.In), b.rows.map((r) => r.In)); assert.ok(p.circuits[0].read.fields.P.at.length === 2); assert.equal(p.read.file, 'deneme.dxf');
  assert.match(S.texts('.rp-done')[0], /Alındı: DP-1/); assert.equal(S.all('.rp-row').length, S.all('.rp-same').length);
  assert.equal(take(), null, 'fark yok'); assert.equal(doc.undoStack.length, steps + 1);
  p.circuits[0].In = 99; assert.equal(take(), null); assert.ok(S.H.msgs.some(([m]) => /bu arada değişti/.test(m)));
  assert.equal(S.all('.rp-diff').filter((x) => x.tagName === 'TR').length, 1);
  const pick = S.all('.rp-pick')[0]; assert.match(pick.textContent, /PANO: .*99 A.*Çizim: /);
  take(); assert.equal(p.circuits[0].In, 99, 'seçilmezse PANO kalır');
  type(pick, 'read'); take(); assert.equal(S.project.list[0].circuits[0].In, b.rows[0].In);
  doc.undo(); assert.equal(S.project.list[0].circuits[0].In, 99); doc.undo(); assert.deepEqual(S.project.list, was);
});

test('paftadaki belge: göster paftaya geçer; elle alan ortak kayda yazılır ve yeniden okunur', async () => {
  const S = setup(drawing({ layout: true }).doc);
  const B = (await read()).boards[0]; assert.deepEqual(B.docs.map((d) => d.space), ['', 'P1']);
  S.H.app.setLayout(-1);
  const box = B.docs[0].box; await markArea([box[0] - 1, box[1] - 1, box[2] + 1, box[3] + 1]);
  assert.equal(S.project.ext.crosscheck.areas.length, 1); assert.equal(S.project.ext.crosscheck.areas[0].kind, 'schedule'); assert.ok(RP.P.boards.length);
  S.btn('Pencere çiz…').click(); assert.equal(S.log.ran, 'readpanelsarea');
});

test('çizim değişince uyarır; inceleme modunda okunmaz ve alınmaz', async () => {
  const { doc } = drawing(), S = setup(doc); await read();
  doc.commit('sil', [{ id: doc.order[0], before: doc.items.get(doc.order[0]).e, after: null }]); await new Promise((r) => setTimeout(r, 0));
  assert.equal(S.all('.rp-stale').length, 1);
  registry.reviewActive = () => true; const was = JSON.stringify(S.project);
  assert.equal(await read(), null); assert.equal(take(), null); assert.equal(JSON.stringify(S.project), was);
  _render(S.el); assert.match(S.el.textContent, /İnceleme modunda/);
  assert.equal(isAllowedInReview('readpanels'), false); assert.equal(isAllowedInReview('readpanelsarea'), false);
});
