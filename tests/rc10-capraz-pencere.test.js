// Çapraz kontrol penceresi: çalıştırma (dilim, işçi, durdurma), belgeler ve sonuç, çizimde göster, elle alan, "biliniyor", eski sonuç, PDF / CSV, inceleme modu.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { Worker as NodeWorker } from 'node:worker_threads';
import { installDom, El, makeHost } from './_dom.js';
import { Sheet, mk, refSchedule, refDiagram } from './rc10-capraz-ortak.test.js';
import { registry, setHost } from '../src/ext-api.js';
import { startCheck } from '../src/crosscheck/run.js';
import { crossCheck } from '../src/crosscheck/index.js';
import { buildView, knownId } from '../src/crosscheck/report.js';
import { readPdf, allText } from './_pdfread.js';

const { body } = installDom();
const { CC, start, stop, show, addArea, exportAs, _render, _areaTool } = await import('../src/ext/crosscheckui.js');
// sekme çizilirken yutulan hata da testi düşürür
const warns = [], realWarn = console.warn;
console.warn = (...a) => { warns.push(a.map((x) => x?.stack || String(x)).join(' ')); realWarn(...a); };
afterEach(() => assert.deepEqual(warns.splice(0), []));
const tick = () => new Promise((r) => setTimeout(r, 0));

/** DP-1: cetvelde 3. linye 16 A, tek hatta 20 A; o.layout: tek hat bir paftada */
function drawing({ change = true, layout = false, spare = 0 } = {}) {
  const b = mk('DP-1', 6, 1, { spare }), other = { ...b, rows: b.rows.map((r, i) => (i === 2 && change ? { ...r, In: r.In + 4 } : r)) };
  const sh = new Sheet();
  refSchedule(sh, b, 0, 0);
  if (!layout) refDiagram(sh, other, 0, 100);
  else {
    const p = new Sheet();
    refDiagram(p, other, 0, 100);
    sh.doc.layouts.push({ name: 'P1', entities: p.doc.order.map((id) => p.doc.items.get(id).e), viewports: [] });
  }
  return { b, sh, doc: sh.doc };
}
function setup(doc, project = { list: [], ext: {} }) {
  const log = { zoom: [], saved: [], layout: [] };
  const ed = { doc, sel: new Set(), selectionChanged() {}, setPrompt(s) { log.prompt = s; }, finishTool() { log.finished = true; }, run(n) { log.ran = n; } };
  const H = makeHost(doc, ed, { project: () => project, saveProject() { log.projectSaved = (log.projectSaved || 0) + 1; }, saveBlob: async (...a) => { log.saved.push(a); }, renderer: { zoomBox: (b) => log.zoom.push(b), request() {} } });
  Object.assign(H.app, { fileName: 'deneme.dxf', inLayout: false, layoutIndex: -1, setLayout(i) { log.layout.push(i); this.inLayout = i >= 0; this.layoutIndex = i; ed.doc = i < 0 ? doc : doc.paperDoc(doc.layouts[i]); ed.sel.clear(); } });
  setHost(H);
  stop();
  Object.assign(CC, { res: null, meta: null, stamp: null, stale: false, ents: null, panels: true, limit: {}, name: '' }); CC.skip.clear();
  body.replaceChildren();
  const el = new El('div');
  body.append(el);
  _render(el);
  return { H, ed, el, log, project, all: (s) => el.querySelectorAll(s), texts: (s) => el.querySelectorAll(s).map((x) => x.textContent), btn: (label, from = el) => from.querySelectorAll('button').find((b) => b.textContent === label) };
}
/** Tarayıcı işçisinin yerine Node işçisi: aynı worker.js ayrı iş parçacığında çalışır */
const nodeWorker = () => {
  const url = new URL('../src/crosscheck/worker.js', import.meta.url).href;
  const code = `const { parentPort } = require('node:worker_threads'); const wait = []; globalThis.self = { postMessage: (m) => parentPort.postMessage(m) };
    parentPort.on('message', (data) => (self.onmessage ? self.onmessage({ data }) : wait.push(data))); import(${JSON.stringify(url)}).then(() => { for (const data of wait.splice(0)) self.onmessage({ data }); });`;
  const w = new NodeWorker(code, { eval: true }), out = { postMessage: (m) => w.postMessage(m), terminate: () => w.terminate() };
  w.on('message', (data) => out.onmessage({ data })); w.on('error', (e) => out.onerror(e));
  return out;
};

test('komut ve sekme kayıtlı; boş pencerede uyarı var, sonuç yok', () => {
  for (const c of ['CAPRAZKONTROL', 'ÇAPRAZKONTROL', 'CROSSCHECK']) assert.equal(registry.commands[c], 'crosscheck', c);
  assert.ok(registry.tabs.some((x) => x.key === 'crosscheck')); assert.ok(registry.actions.crosscheck);
  const { doc } = drawing(), S = setup(doc);
  assert.match(S.texts('.cc-notice')[0], /^Deneme: sonuç elle denetimin yerine geçmez$/);
  assert.equal(S.all('.cc-summary').length, 0);
  assert.ok(S.btn('Başlat')); assert.equal(S.btn('PDF'), undefined);
});

test('sonuç: belgeler yeri ve durumuyla, bulunmayan tür, iki sayılı özet, iki tarafın yazısı ve güveni', async () => {
  const { b, doc } = drawing({ spare: 1 }), S = setup(doc), before = doc.order.length;
  const res = await start();
  assert.equal(doc.order.length, before);
  assert.equal(res.conflicts.length, 1);
  const docs = S.texts('.cc-doc');
  assert.equal(docs.length, 2);
  assert.match(docs[0], /DP-1 pano cetveli · Model alanı · 7 satır.*okundu/); assert.match(docs[1], /tek hat şeması/);
  assert.match(S.texts('.cc-count')[0], /2 okundu, 0 kısmen okundu, 0 okunamadı\. Bulunamadı: kolon şeması, plan, PANO verisi\./);
  assert.match(S.texts('.cc-summary')[0], /1 çelişki bulundu: \d+ madde karşılaştırıldı, \d+ madde karşılaştırılamadı/);
  const c = S.all('.cc-conflict');
  assert.equal(c.length, 1);
  const sides = c[0].querySelectorAll('.cc-side').map((x) => x.textContent);
  assert.equal(sides.length, 2);
  assert.ok(sides[0].includes(`${b.rows[2].curve}${b.rows[2].In}`) && sides[1].includes(`${b.rows[2].curve}${b.rows[2].In + 4}`), sides.join(' | '));
  for (const s of sides) assert.match(s, /\((kesin okundu|olası)\)/);
  assert.ok(S.all('details').some((d) => d.dataset.k.startsWith('u-')), 'karşılaştırılamayanlar nedene göre katlı');
});

test('çelişki yokken de uyarı, iki sayı ve okunan belgeler birlikte durur', async () => {
  const S = setup(drawing({ change: false }).doc);
  await start();
  assert.match(S.texts('.cc-summary')[0], /Çelişki yok: \d+ madde karşılaştırıldı, \d+ madde karşılaştırılamadı/);
  assert.match(S.texts('.cc-notice')[0], /Deneme/); assert.equal(S.all('.cc-doc').length, 2);
  assert.doesNotMatch(S.el.textContent, /[✓✔✅]/);
});

test('okunamayan belge listede ve özet cümlesinde söylenir', async () => {
  const { sh, doc } = drawing({ change: false });
  sh.T('DP-9 YÜKLEME CETVELİ', 400, 0, { h: 1.5 });
  const S = setup(doc);
  await start();
  assert.ok(S.texts('.cc-doc').some((x) => /DP-9/.test(x) && /okunamadı/.test(x)), S.texts('.cc-doc').join('\n'));
  assert.match(S.texts('.cc-summary')[0], /1 belge okunamadı/);
  assert.match(S.texts('.cc-count')[0], /1 okunamadı/);
});

test('çizimde göster: nesneleri seçer, yakınlaşır; paftadaki taraf için paftaya geçer', async () => {
  const { doc } = drawing({ layout: true }), S = setup(doc);
  const res = await start();
  assert.equal(res.conflicts.length, 1);
  const go = () => S.all('.cc-conflict')[0].querySelectorAll('.cc-side').map((x) => S.btn('Çizimde göster', x));
  go()[1].click();
  assert.deepEqual(S.log.layout, [0]); assert.ok(S.ed.sel.size > 0);
  const shown = [...S.ed.sel].map((id) => S.ed.doc.items.get(id).e.text);
  assert.ok(shown.some((x) => /^[BC]\d+$/.test(x)), shown.join());
  go()[0].click();
  assert.deepEqual(S.log.layout, [0, -1]); assert.equal(S.log.zoom.length, 2); assert.ok(S.ed.sel.size > 0);
  // nesne silinmişse yanlış yere gidilmez, söylenir
  doc.items.delete([...S.ed.sel][0]);
  assert.equal(show(['P1:99999']), 0); assert.match(S.H.msgs.at(-1)[0], /artık çizimde yok/);
});

test('bakılmayan alan okunmaz ve kapsamda yazmaz', async () => {
  const S = setup(drawing({ layout: true }).doc);
  const box = S.all('.cc-spaces')[0].querySelectorAll('input');
  assert.equal(box.length, 3); // model, P1, PANO verisi
  box[1].checked = false; box[1].fire('change');
  const res = await start();
  assert.ok(res.documents.every((d) => d.kind !== 'diagram')); assert.doesNotMatch(S.texts('.cc-summary')[0], /P1/);
});

test('biliniyor: projede saklanır, geri alınır, değer değişince çelişki geri gelir', async () => {
  const D = drawing(), S = setup(D.doc);
  await start();
  D.doc.dirty = false;
  S.btn('Biliniyor').click();
  assert.equal(S.all('.cc-conflict').length, 1); assert.ok(S.all('details').some((d) => d.dataset.k === 'known'));
  assert.match(S.texts('.cc-summary')[0], /1 çelişki bulundu.*işaretli/); // sayı küçültülmez
  assert.equal(Object.keys(S.project.ext.crosscheck.known).length, 1);
  assert.equal(CC.stale, false); assert.equal(D.doc.dirty, false); assert.ok(S.log.projectSaved > 0);
  D.doc.undo(); assert.equal(S.project.ext.crosscheck, undefined); assert.ok(S.btn('Biliniyor'));
  D.doc.redo(); assert.ok(S.btn('İşareti kaldır'));
  // aynı değerler: yeni denetimde de biliniyor
  await start(); assert.ok(S.btn('İşareti kaldır'));
  // tek hattaki değer değişir: işaret düşer
  const want = `${D.b.rows[2].curve}${D.b.rows[2].In + 4}`, it = [...D.doc.items.values()].find((x) => x.e.text === want && x.e.startPoint?.y > 100);
  assert.ok(it); it.e.text = `${D.b.rows[2].curve}40`;
  await start(); assert.ok(S.btn('Biliniyor')); assert.equal(S.btn('İşareti kaldır'), undefined);
});

test('knownId yalnız yere ve değerlere bağlıdır', () => {
  const x = { field: 'In', board: 'DP-1', circuit: '3', values: [{ source: 'schedule', v: 16, ids: [1] }, { source: 'diagram', v: 20, ids: [2] }] };
  assert.equal(knownId(x), knownId({ ...x, values: [{ source: 'diagram', v: 20, ids: [9] }, { source: 'schedule', v: 16, ids: [8] }] }));
  assert.notEqual(knownId(x), knownId({ ...x, values: [x.values[0], { source: 'diagram', v: 25 }] }));
  assert.notEqual(knownId(x), knownId({ ...x, circuit: '4' }));
});

test('elle gösterilen alan: pencere aracı, okuma, geri alma, kaldırma', async () => {
  const D = drawing({ change: false }), S = setup(D.doc);
  await start();
  const box = CC.res.documents.find((d) => d.kind === 'schedule').box, m = 5;
  // yanlış okunan belge: "okunmayacak alan" cetveli çıkarır
  await addArea([box[0] - m, box[1] - m, box[2] + m, box[3] + m], 'skip');
  assert.ok(CC.res.documents.every((d) => d.kind !== 'schedule')); assert.equal(S.all('.cc-area').length, 1);
  D.doc.undo();
  assert.deepEqual(S.project.ext.crosscheck, undefined); assert.equal(CC.stale, true); assert.equal(S.all('.cc-stale').length, 1);
  // elle gösterilen cetvel, verilen adla
  CC.kind = 'schedule'; CC.name = 'DP-7';
  const tool = _areaTool(S.ed);
  tool.onPoint([box[2] + m, box[3] + m]); assert.match(S.log.prompt, /Karşı/);
  tool.onPoint([box[2] + m, box[1]]); assert.ok(!S.log.finished); // sıfır alan
  tool.onPoint([box[0] - m, box[1] - m]); assert.ok(S.log.finished);
  while (CC.run) await tick();
  const d = CC.res.documents.find((x) => x.kind === 'schedule');
  assert.equal(d.name, 'DP-7'); assert.equal(d.rows, 6);
  assert.ok(S.texts('.cc-doc').some((x) => /elle gösterilen alan/.test(x)));
  S.btn('Kaldır').click(); while (CC.run) await tick();
  assert.equal(CC.res.documents.find((x) => x.kind === 'schedule').name, 'DP-1');
  // içinde cetvel olmayan alan: okunamadı denir
  await addArea([5000, 5000, 5100, 5100], 'schedule', '');
  assert.match(S.texts('.cc-summary')[0], /1 belge okunamadı/); assert.ok(S.texts('.cc-doc').some((x) => /Elle gösterilen alanda pano cetveli okunamadı/.test(x)));
});

test('sonuç çizim, pano verisi ya da katman değişince eskir; başka çizim açılınca silinir', async () => {
  const D = drawing(), S = setup(D.doc, { list: [], ext: {} });
  await start();
  D.doc.addEntities('ek', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  await tick();
  assert.equal(CC.stale, true); assert.match(S.texts('.cc-stale')[0], /Eski sonuç/);
  await start(); assert.equal(CC.stale, false); assert.equal(S.all('.cc-stale').length, 0);
  D.doc.layers.get('YAZI').off = true; _render(S.el); await tick(); assert.equal(CC.stale, true);
  D.doc.layers.get('YAZI').off = false; await start(); assert.equal(CC.stale, false);
  S.project.list.push({ name: 'X', circuits: [] }); _render(S.el); await tick(); assert.equal(CC.stale, true);
  D.doc.emit('load'); await tick();
  assert.equal(CC.res, null); assert.equal(S.all('.cc-summary').length, 0);
});

test('denetim sürerken çizim değişirse sonuç eski doğar', async () => {
  const D = drawing(), S = setup(D.doc), p = start();
  D.doc.addEntities('ek', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  assert.ok(await p); assert.equal(CC.stale, true); assert.equal(S.all('.cc-stale').length, 1);
});

test('durdur: ilerleme görünür, önceki sonuç kalır', async () => {
  const S = setup(drawing().doc), first = await start(), p = start();
  assert.equal(S.all('.cc-run').length, 1); assert.equal(S.btn('Başlat'), undefined);
  S.btn('Durdur').click();
  assert.equal(await p, null); assert.equal(CC.run, null); assert.equal(CC.res, first); assert.equal(S.all('.cc-run').length, 0);
});

test('işçi: aynı sonuç; durdurulunca kapanır; açılamazsa burada sürer', async () => {
  const { doc } = drawing({ layout: true }), want = crossCheck(doc), stages = new Set();
  const res = await startCheck(doc, { makeWorker: nodeWorker, onProgress: (p) => stages.add(p.stage) }).done;
  assert.equal(res.text, want.text); assert.deepEqual(res.conflicts.map((x) => x.message), want.conflicts.map((x) => x.message));
  for (const s of ['read', 'compare']) assert.ok(stages.has(s), s);
  let closed = 0;
  const mute = () => ({ postMessage() {}, terminate() { closed++; } }), job = startCheck(doc, { makeWorker: mute });
  await new Promise((r) => setTimeout(r, 60)); job.stop();
  assert.equal(await job.done, null); assert.ok(closed >= 1);
  const warn = console.warn; console.warn = () => {};
  try { assert.equal((await startCheck(doc, { makeWorker: () => { throw new Error('yok'); } }).done).text, want.text); } finally { console.warn = warn; }
});

test('40.000 nesne: işçiyle ekran uzun beklemez', async () => {
  const { sh, doc } = drawing();
  for (let i = 0; i < 40000; i++) { const x = 500 + (i % 200) * 6, y = Math.floor(i / 200) * 4; if (i % 2) sh.T(`N${i}`, x, y); else sh.L(x, y, x + 4, y); }
  let ticks = 0, on = true;
  (async () => { while (on) { ticks++; await tick(); } })();
  const res = await startCheck(doc, { makeWorker: nodeWorker }).done;
  on = false;
  assert.ok(res.entities > 40000); assert.ok(ticks > 10, `${ticks}`);
  assert.ok(res.slice < 400, `en uzun dilim ${res.slice} ms`); // yüklü bilgisayar payı; ölçülen değer belgede
  if (process.env.CAPRAZ_OLC) console.log(`# en uzun dilim ${res.slice.toFixed(0)} ms`);
});

test('PDF ve CSV: pencereyle aynı sonuç, tarih, çizim, okunan ve okunamayan; eskiyse yazar', async () => {
  const { sh, doc } = drawing();
  sh.T('DP-9 YÜKLEME CETVELİ', 400, 0, { h: 1.5 });
  const S = setup(doc);
  await exportAs('csv'); assert.equal(S.log.saved.length, 0); assert.match(S.H.msgs.at(-1)[0], /Önce/);
  const res = await start();
  await exportAs('csv'); await exportAs('pdf');
  const [csv, pdf] = S.log.saved;
  assert.equal(csv[0], 'deneme_capraz_kontrol.csv'); assert.equal(pdf[0], 'deneme_capraz_kontrol.pdf');
  const V = buildView(res, { ...CC.meta, known: {} }), T = csv[1];
  for (const s of [V.notice, V.summary, V.count, V.conflicts[0].message, 'deneme.dxf', 'DP-9', 'okunamadı', 'Tarih']) assert.ok(T.includes(s.replace(/"/g, '""')), s);
  assert.equal(T.charCodeAt(0), 0xfeff); assert.doesNotMatch(T, /Eski sonuç|undefined|\[object/);
  assert.equal(T.split('\r\n').filter((l) => /^"?karşılaştırılamadı/.test(l)).length, res.unknown.length);
  const text = allText(await readPdf(pdf[1]));
  for (const s of [/Deneme: sonuç elle/, /deneme\.dxf/, /DP-9/, /çelişki bulundu/]) assert.match(text, s);
  doc.addEntities('ek', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }]);
  await exportAs('csv'); assert.match(S.log.saved.at(-1)[1], /Eski sonuç/);
});

test('inceleme modu: denetim çalışır, işaret ve alan yazılmaz', async () => {
  const S = setup(drawing().doc), was = registry.reviewActive;
  registry.reviewActive = () => true;
  try {
    assert.ok(await start()); assert.equal(S.btn('Biliniyor').disabled, true);
    S.btn('Biliniyor').click(); assert.equal(addArea([0, 0, 1, 1], 'skip'), null);
    assert.deepEqual(S.project.ext, {}); assert.match(S.H.msgs.at(-1)[0], /İnceleme/);
  } finally { registry.reviewActive = was; }
});

test('çizim seçimi: birden çok açık çizimde liste, seçince sekme değişir', () => {
  const was = registry.fileTabs, went = [], tabs = [{ n: 'a.dxf' }, { n: 'b.dxf' }];
  registry.fileTabs = { tabs, active: tabs[0], info: (x) => ({ name: x.n }), switchTo: (x) => went.push(x.n) };
  try { const S = setup(drawing().doc), s = S.all('.cc-file')[0]; assert.equal(s.querySelectorAll('option').length, 2); s.value = '1'; s.fire('change'); assert.deepEqual(went, ['b.dxf']); } finally { registry.fileTabs = was; }
});

test('hiçbir şey okunmayan çizimde sonuç "çelişki yok" demez', async () => {
  const S = setup(new Sheet().doc);
  await start();
  assert.match(S.texts('.cc-summary')[0], /Karşılaştırılacak ortak bilgi bulunamadı/); assert.match(S.texts('.cc-count')[0], /0 okundu.*Bulunamadı: pano cetveli/);
});
