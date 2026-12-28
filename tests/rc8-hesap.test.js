// rc.8 ilk tur (hesap): MESAJLAR kimliği, elle yazılmış boy, alt başlık, eski ön görünüş, program adı, kayan düğme
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { projectSig } from '../src/tabs/projects.js';
import { setup, openDialog, settle, registry } from './_diyalog.js';
import { CadDocument } from '../src/document.js';
import { newPanel, exampleCircuits,  } from '../src/panel.js';
import { PdfDoc } from '../src/pdfdoc.js';
import { DocxDoc } from '../src/docx.js';
import { electricalReport } from '../src/elreport.js';
import '../src/ext/photometry.js';
import '../src/ext/ugr.js';
import '../src/ext/outdoor.js';
import '../src/ext/autocircuit.js';
import { panelDialog } from '../src/ui/panel-ui.js';
import { runCheck, ignore, unignore, R } from '../src/ext/rules.js';
import { evaluate, createContext, listPacks, findingId } from '../src/rules.js';
import { placeFrontView } from '../src/ext/cabinet.js';
import { refreshPlaced } from '../src/ext/placed.js';
import { renamePanel } from '../src/panelkeys.js';
import { commitPower } from '../src/autocircuit.js';
import { syncPanel, syncAsking, markHand, ensureAttdefs, setAttr, LINYE_LAYER } from '../src/electrical.js';
import { ensureSymbolBlock } from '../src/symbols.js';
import { installSteadyClick } from '../src/ui/keepfocus.js';
import { setOutLang, addCatalog } from '../src/i18n.js';
import { autoNameOut } from '../src/i18nout.js';
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { readPdf, allText } from './_pdfread.js';

// ---- 2. MESAJLAR ----
test('PANOYERLESIM yalnız açılınca hiçbir bulgu "düzeldi" olmaz, yok sayılanlar korunur; eski kaydın yok sayması da tanınır', async () => {
  const pn = { ...newPanel(), name: 'P1', circuits: exampleCircuits() }, H = setup([pn]); H.project().ext = {};
  runCheck({ quiet: true }); const once = R.findings.map((f) => f.id).sort(), y = R.findings.filter((f) => f.refs.panel === 'P1' && !f.refs.circuit); assert.ok(y.length >= 2);
  ignore(y[0]); assert.ok(H.project().ext.rules.ignored[y[0].id], 'proje dosyasına da yazılır');
  await openDialog(H, () => { registry.actions.cabinet(); }); assert.ok(pn.uid);
  runCheck({ quiet: true });
  assert.equal(R.counts.fixed, 0); assert.deepEqual(R.findings.map((f) => f.id).sort(), once); assert.equal(R.findings.find((f) => f.id === y[0].id).state, 'ignored');
  // rc.7: kimlikte panonun iç kimliği vardı
  const f = R.findings.find((x) => x.id === y[1].id), eski = findingId(f.code, { ...f.refs, uids: [pn.uid] }, ''); assert.equal(f.oldId, eski);
  H.project().ext.rules.ignored[eski] = { code: f.code, uids: [], panel: 'P1' }; runCheck({ quiet: true });
  const g = R.findings.find((x) => x.id === f.id); assert.equal(g.state, 'ignored');
  unignore(g); runCheck({ quiet: true }); assert.equal(R.findings.find((x) => x.id === f.id).state, 'open'); assert.equal(H.project().ext.rules.ignored[eski], undefined);
});

// ---- 3. Çizimden güncelle ----
function guzergahli() {
  const doc = new CadDocument(), pn = { ...newPanel(), name: 'P1', circuits: [] };
  const name = 'VC_PRIZ_TOPRAKLI'; ensureSymbolBlock(doc, name); ensureAttdefs(doc, name);
  const ek = (no, y, L) => { const e = { type: 'INSERT', name, layer: 'E-PRIZ', insertionPoint: { x: L, y, z: 0 }, xScale: 300, yScale: 300, zScale: 1, rotation: 0 }; for (const [k, v] of [['PANO', 'P1'], ['DEVRE', no], ['GUC', '300']]) setAttr(doc, e, k, v); return [e, { type: 'LWPOLYLINE', layer: LINYE_LAYER, flag: 0, _circuit: `P1/${no}`, vertices: [{ x: 0, y }, { x: L, y }] }]; };
  doc.addEntities('x', [...ek('1', 0, 10000), ...ek('2', 5000, 20000)]);
  return { doc, pn };
}
test('syncPanel: elle yazılmış L / P çizimdekinden ayırt edilir; korunur, sorulur ya da değişir', async () => {
  const { doc, pn } = guzergahli(); syncPanel(pn, doc, 0.001); const [a, b] = pn.circuits; assert.deepEqual([a.L, b.L, a.P], [10, 20, 0.3]);
  assert.deepEqual(syncPanel(pn, doc, 0.001, { extraPct: 10, hand: 'keep' }).hand, []); assert.deepEqual([a.L, b.L], [11, 22], 'çizimden alınan boy payla yenilenir');
  a.L = 50; const r = syncPanel(pn, doc, 0.001, { extraPct: 20, hand: 'keep' });
  assert.deepEqual([a.L, b.L], [50, 24]); assert.deepEqual(r.hand, [{ no: '1', field: 'L', from: 50, to: 12 }]); assert.match(r.changes.join(), /1: elle yazılmış L korundu \(50 m; çizimde 12 m\)/);
  // başka devreye dokunan komut (DEVRE): çizimdeki güzergâhı değişmemiş devrenin elle yazılmış boyu kalır, değişince alınır
  syncPanel(pn, doc, 0.001, { extraPct: 30, hand: 'same' }); assert.deepEqual([a.L, b.L], [50, 26]);
  const it = [...doc.items.values()].find((x) => x.e._circuit === 'P1/1'); it.e.vertices[1].x = 15000; syncPanel(pn, doc, 0.001, { hand: 'same' }); assert.equal(a.L, 15);
  a.P = 2; assert.equal(syncPanel(pn, doc, 0.001, { hand: 'keep' }).hand[0].field, 'P'); assert.equal(a.P, 2);
  assert.equal(syncPanel(structuredClone(pn), doc, 0.001).hand.length, 1);
  for (const [yanit, bek] of [[true, 'keep'], ['alt', 'take'], [false, undefined]]) { let soru = ''; assert.equal(await syncAsking([{ hand: r.hand }], async (_t, s) => { soru = s; return yanit; }, (h) => h), bek); assert.match(soru, /1: L 50 → 12 m/); }
});
test('elle yazılan boy çizimdekiyle bir kez aynı çıkınca elle yazılmış olmaktan çıkmaz; çizimdeki alınınca çıkar', async () => {
  const { doc, pn } = guzergahli(), sync = (extraPct, hand) => syncPanel(pn, doc, 0.001, { extraPct, hand }), [r0] = [sync(0)], a = pn.circuits[0]; assert.equal(r0.hand.length, 0); assert.equal(a.L, 10);
  a.L = 14; assert.deepEqual(sync(40).hand, []); assert.equal(a.L, 14); // rastlantı: 10 m · 1,4
  const r = sync(0, 'keep'); assert.deepEqual(r.hand, [{ no: '1', field: 'L', from: 14, to: 10 }]); assert.equal(a.L, 14);
  sync(40, 'keep'); assert.equal(sync(20, 'keep').hand.length, 1); assert.equal(sync(20, 'take').hand.length, 1); assert.equal(a.L, 12);
  assert.deepEqual(sync(0, 'keep').hand, []); assert.equal(a.L, 10, 'kabul edilen çizim değeri sonra sorusuz yenilenir');
  // hiç güncellenmemiş cetvelde pencereden yazılan boy da korunur
  const g = guzergahli(); g.pn.circuits.push({ no: '1', desc: '', kind: 'priz', phase: 'L1', P: 0.3, cos: 1, L: 5, S: 2.5, cable: 'NYM 3x2,5', curve: 'B', In: 16 });
  const H = setup([g.pn], g.doc), f = await openDialog(H, () => panelDialog()), kutu = f.querySelectorAll('input').find((x) => x.getAttribute('type') === 'number' && x.value === '5'); assert.ok(kutu);
  kutu.value = '10'; kutu.fire('input'); await settle(); const c = H.project().list[0].circuits[0]; assert.equal(c.L, 10);
  syncPanel(H.project().list[0], g.doc, 0.001); assert.equal(c.L, 10); assert.equal(syncPanel(H.project().list[0], g.doc, 0.001, { extraPct: 50, hand: 'keep' }).hand.length, 1); assert.equal(c.L, 10);
});
test('programın çizimden yazdığı güç elle yazılmış sayılmaz; elle yazılan, rastlantı sonucu aynıyken de değiştirilmez', () => {
  const kur = () => { const { doc, pn } = guzergahli(); syncPanel(pn, doc, 0.001); const H = setup([pn], doc), id = [...doc.items].find(([, x]) => x.e.type === 'INSERT')[0]; return { doc, H, id, row: () => H.project().list[0].circuits[0] }; };
  const a = kur(), W = (k, w) => commitPower(k.H, k.doc, 'güç', new Map([[k.id, w]]));
  assert.equal(W(a, 450).rows.length, 1); assert.equal(a.row().P, 0.45);
  assert.deepEqual(syncPanel(a.H.project().list[0], a.doc, 0.001, { hand: 'keep' }).hand, []); assert.equal(a.row()._ciz.el, undefined);
  for (const e of a.doc.items.values()) if (e.e.type === 'INSERT') setAttr(a.doc, e.e, 'GUC', '600');
  assert.deepEqual(syncPanel(a.H.project().list[0], a.doc, 0.001, { hand: 'keep' }).hand, [], 'hiç elle yazılmadı: sorulmaz'); assert.equal(a.row().P, 0.6);
  const b = kur(); markHand(b.row(), 'P'); const r = W(b, 450); assert.deepEqual([r.rows.length, r.kept.length, b.row().P], [0, 1, 0.3]);
});
test('PANO "Çizimden güncelle": elle yazılmış L sorulmadan değişmez; vazgeçince hiçbir şey değişmez', async () => {
  for (const [yanit, L1, L2] of [[true, 50, 20], ['alt', 10, 20], [false, 50, 7]]) {
    const { doc, pn } = guzergahli(); syncPanel(pn, doc, 0.001); pn.circuits[0].L = 50; pn.circuits[1].L = 7; (pn.circuits[1]._ciz ||= {}).L = 7;
    const H = setup([pn], doc); let soru = 0; const P = H.project();
    H.confirm = async () => { soru++; return yanit; }; const f = await openDialog(H, () => panelDialog());
    f.querySelectorAll('button').find((x) => x.textContent === 'Çizimden güncelle').click(); await settle();
    assert.equal(soru, 1); assert.deepEqual(P.list[0].circuits.map((c) => c.L), [L1, L2], String(yanit));
  }
});
test('TESISATDENETIM "Cetvelleri çizimden güncelle" de elle yazılmış boyu sormadan değiştirmez', async () => {
  for (const [yanit, L1] of [[true, 50], ['alt', 10], [false, 50]]) {
    const { doc, pn } = guzergahli(); syncPanel(pn, doc, 0.001); pn.circuits[0].L = 50;
    const H = setup([pn], doc); let soru = ''; H.confirm = async (_t, s) => { soru = s; return yanit; };
    const f = await openDialog(H, () => { registry.actions.installaudit(H.editor, H.app); }); f.querySelectorAll('button').find((x) => x.textContent === 'Cetvelleri çizimden güncelle').click(); await settle();
    assert.match(soru, /P1\/1: L 50 → 10 m/); assert.equal(H.project().list[0].circuits[0].L, L1, String(yanit)); assert.deepEqual(H.bad, []);
  }
});
test('AUTODEVRE: başka devrenin elle yazılmış boyu değişirse ya da korunursa sonuç penceresi söyler; tek geri alma adımıdır', async () => {
  await new Promise((r) => setTimeout(r, 5)); await settle(); // önceki testin yeniden açtığı denetim penceresi
  for (const [eskiKayit, L1, bek] of [[true, 10, /P1\/1: L 50 → 10 m/], [false, 50, /P1\/1: elle yazılmış L korundu \(50 m; çizimde 10 m\)/]]) {
    const { doc, pn } = guzergahli(); syncPanel(pn, doc, 0.001); pn.circuits[0].L = 50; if (eskiKayit) for (const c of pn.circuits) delete c._ciz; // eski sürümün kaydı: değerin nereden geldiği bilinmez
    const s = structuredClone([...doc.items.values()].find((x) => x.e.type === 'INSERT').e); for (const k of ['PANO', 'DEVRE']) setAttr(doc, s, k, ''); s.insertionPoint = { x: 3000, y: 9000, z: 0 }; delete s.uid; doc.addEntities('y', [s]);
    const H = setup([pn], doc), id = [...doc.items].find(([, x]) => x.e.insertionPoint?.y === 9000)[0]; H.renderer.request = () => {};
    Object.assign(H.editor, { sel: new Set([id]), ask: async () => [0, 0], hitTest: () => null, tol: () => 1 });
    const f = await openDialog(H, () => { registry.actions.autocircuit(H.editor, H.app); }), n = doc.undoStack.length;
    f.querySelectorAll('input').find((x) => (x.name || x.getAttribute('name')) === 'maxCount-priz').value = '4';
    f.querySelectorAll('button').find((x) => x.textContent === 'Oluştur').click(); await settle();
    assert.deepEqual(H.bad, []); assert.match(H.open.textContent, bek); assert.equal(pn.circuits[0].L, L1); assert.equal(pn.circuits.length, 3);
    assert.equal(doc.undoStack.length, n + 1); doc.undo(); assert.equal(H.project().list[0].circuits.length, 2); assert.equal(H.project().list[0].circuits[0].L, 50);
  }
});

// ---- 4. alt başlık ----
const yalniz = (r) => r.pages.slice(0, -1).filter((p) => { const g = p.items.filter((x) => x.y > 70), y = Math.min(...g.map((x) => x.y)); return /^(Devre \S+ —|Devre hesap ayrıntıları|\S+ beslemesi —|\d+[A-Z]?\.)/.test(g.filter((x) => Math.abs(x.y - y) < 1).map((x) => x.s).join(' ')); }).length;
test('PDF: devre alt başlığı ve tablo başlığı sayfa sonunda yalnız kalmaz; yer imi başlıkla taşınır, içerik eksilmez', async () => {
  const list = [{ ...newPanel(), name: 'DP-1', Ze: 0.3, circuits: [...exampleCircuits(), ...exampleCircuits()].map((c, i) => ({ ...c, no: String(i + 1) })) }];
  let metin = null;
  for (let d = 0; d < 40; d += 2) {
    class K extends PdfDoc { heading(s, l) { if (/^2\. /.test(s)) this.y -= d; super.heading(s, l); } }
    const r = await readPdf(await electricalReport(list, {}, null, { Doc: K })); assert.equal(yalniz(r), 0, `kayma ${d}`);
    const s = allText(r).replace(/Proje — Elektrik İç Tesisat Hesap Raporu|· VoltCAD|Sayfa \d+ \/ \d+/g, '').split(/\s+/).sort().join(' ').replace(/(No|Açıklama|Faz|Pel|kW|cos|φ|Ib|A|Koruma|KAK|Kablo|L|m|%e|Σ|Iz'|Zs|Ω|Seç\.|Sonuç|cosφ|Iz′) /g, ''); metin ??= s; assert.equal(s.length, metin.length, `kayma ${d}: metin eksilmez, yinelenmez`);
  }
  for (let y = 0; y < 60; y += 3) {
    const D = new PdfDoc({ title: 'x' }); D.para('Üst', 9); D.y = D.mb + 6 + y; D.bookmark('B'); D.heading('Bolum', 3); D.para('Altbas', 9, { bold: true }); D.space(1); D.table([{ t: 'S', w: 1 }], [[Array(12).fill('uzun satir').join('\n')]]);
    const r = await readPdf(await D.build()), at = (q) => r.pages.findIndex((p) => p.text.includes(q));
    assert.equal(at('Bolum'), at('Altbas'), String(y)); assert.equal(at('Altbas'), at('uzun'), String(y)); assert.equal(D.marks[0].page, at('Bolum'), String(y)); assert.equal(at('Üst'), 0);
  }
  // sayfaya birlikte sığmayan başlık ve içerik: sonsuz döngü ya da taşma olmaz; bölümün son koyu satırı yeni bölümle taşınmaz
  const D = new PdfDoc({ title: 'x' }); D.para('a', 9); D.para('B', 9, { bold: true }); D.ensure(254); assert.equal(D.pages.length, 2); assert.equal(D.ops.length, 0);
  const E = new PdfDoc({ title: 'x' }); E.para('a', 9); E.y = E.mb + 12; E.para('Hüküm', 9, { bold: true }); E.heading('Yeni', 2); const r = await readPdf(await E.build()); assert.match(r.pages[0].text, /Hüküm/); assert.match(r.pages[1].text, /Yeni/);
});
test('Word: koyu alt başlık ardından gelenle aynı sayfada tutulur; ardışık koyu satırlar birbirine bağlanmaz', async () => {
  const D = new DocxDoc({ title: 'x' }); D.para('Baslik', 8, { bold: true }); D.space(2); D.table([{ t: 'S', w: 1 }], [['a']]); D.para('Karar1', 8, { bold: true }); D.para('Karar2', 8, { bold: true }); D.heading('Bolum', 2);
  const x = strFromU8(unzipSync(await D.build())['word/document.xml']), p = (q) => /<w:p>(?:(?!<w:p>).)*$/s.exec(x.slice(0, x.indexOf(q)))[0];
  assert.match(p('Baslik'), /keepNext/); assert.doesNotMatch(p('Karar1'), /keepNext/); assert.doesNotMatch(p('Karar2'), /keepNext/);
  assert.match(x.slice(x.indexOf('Baslik'), x.indexOf('<w:tbl>')), /keepNext/, 'aradaki boşluk paragrafı bağı koparmaz');
});

// ---- 5. ön görünüş ----
const eskiler = (H) => { const packList = listPacks().map((p) => ({ ...p, rules: p.rules.filter((r) => r.code === 'PANO.CIZIMESKI') })).filter((p) => p.rules.length); return evaluate(createContext({ doc: H.modelDoc, project: H.project() }), { packList, keepFixed: false }).findings; };
const baslik = (doc) => [...doc.blocks.values()].find((b) => b.name.startsWith('VC_PANO_')).entities.filter((e) => e.type === 'TEXT' && /ÖN GÖRÜNÜŞ|FRONT/i.test(e.text)).map((e) => e.text).join();
test('PANOGORUNUS: pano adı ya da cihazı değişince görünüş eski bildirilir, SEMAGUNCELLE yerinde yeniler, tek geri al döndürür', async () => {
  const pn = { ...newPanel(), name: 'TP-1', circuits: exampleCircuits() }, H = setup([pn]), doc = H.doc; H.project().ext = {};
  const { ids } = placeFrontView(doc, pn); assert.deepEqual(eskiler(H), []);
  setOutLang('en'); assert.deepEqual(eskiler(H), [], 'belge dili değişince eski sayılmaz'); setOutLang('tr');
  renamePanel({ project: H.project, doc, pn, to: 'DP-9' });
  let f = eskiler(H); assert.equal(f.length, 1); assert.equal(f[0].severity, 'warning'); assert.match(f[0].message, /DP-9.*ön görünüşü eski/); assert.deepEqual(f[0].refs.uids, [doc.items.get(ids[0]).e.uid]); assert.match(baslik(doc), /^TP-1/);
  assert.match(registry.staleDrawing(), /ön görünüş/, 'yazdırmadan önce de söylenir');
  const n = doc.undoStack.length, r = refreshPlaced(); assert.equal(r.done.length, 1); assert.equal(r.left.length, 0); assert.equal(doc.undoStack.length, n + 1);
  assert.match(baslik(doc), /^DP-9/); assert.deepEqual(eskiler(H), []); assert.equal([...doc.blocks.keys()].filter((k) => k.startsWith('VC_PANO_')).length, 1);
  doc.undo(); assert.match(baslik(doc), /^TP-1/); assert.equal(eskiler(H).length, 1); doc.redo(); assert.deepEqual(eskiler(H), []); doc.undo();
  doc.undo(); assert.equal(pn.name, 'TP-1'); assert.deepEqual(eskiler(H), [], 'ad geri alınınca güncel'); assert.equal(doc.items.get(ids[0]).e.cabinetPanel, 'TP-1');
  pn.circuits.push({ ...exampleCircuits()[0], no: '9' }); f = eskiler(H); assert.equal(f.length, 1, 'yeni cihaz');
  // BEDIT ile eklenen nesne sessizce silinmez
  const b = [...doc.blocks.values()].find((x) => x.name.startsWith('VC_PANO_')); b.entities.push({ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 1, y: 1 } });
  const q = refreshPlaced(); assert.equal(q.done.length, 0); assert.equal(q.left[0].why, 'edited'); b.entities.pop();
  // panosu silinmiş; işaretsiz (eski sürüm)
  H.project().list = [{ ...newPanel(), name: 'X' }]; assert.match(eskiler(H)[0].message, /projede yok/); H.project().list = [pn];
  for (const e of b.entities) delete e._panoCiz; f = eskiler(H); assert.equal(f[0].severity, 'unchecked');
  doc.items.delete(ids[0]); doc.order = doc.order.filter((i) => i !== ids[0]); assert.deepEqual(eskiler(H), [], 'çizimde olmayan blok bildirilmez');
});
test('PANOGORUNUS: denetim pano verisine dokunmaz', async () => {
  const pn = { ...newPanel(), name: 'TP-1', circuits: exampleCircuits() }, H = setup([pn]); H.project().ext = {}; placeFrontView(H.doc, pn);
  delete H.project().ext.cabinet; delete pn.iec61439; delete pn.uid; const once = projectSig(H.project()), p0 = JSON.stringify(pn); eskiler(H); assert.equal(projectSig(H.project()), once); assert.equal(JSON.stringify(pn), p0);
});

// ---- 6. program adı ----
const EN = () => { const U = new URL('../src/locales/en/', import.meta.url); addCatalog('en', Object.assign({}, ...readdirSync(U).filter((f) => f.endsWith('.json') && f[0] !== '_').map((f) => JSON.parse(readFileSync(new URL(f, U), 'utf8'))))); };
test('elektrik raporu İngilizce: programın verdiği sıra adları çevrilir, kullanıcının adı kalır', async () => {
  EN(); const H = setup([{ ...newPanel(), name: 'P1', circuits: exampleCircuits() }]);
  const run = (name) => ({ name, date: '2026-01-01', lum: 'A', file: 'a.ldt', nLum: 1, h: 2, MF: 0.8, sx: 1, sy: 1, n: 9, Eavg: 300, Emin: 200, Emax: 400, U0: 0.6, stale: 'x', skipped: 1 });
  H.project().ext = { photometry: { runs: [run('Alan 1'), run('Alan Ofis')] } }; setOutLang('en');
  try {
    const s = allText(await readPdf(await electricalReport(H.project().list))); assert.match(s, /Area 1/); assert.doesNotMatch(s, /Alan 1/); assert.match(s, /Alan Ofis/);
    assert.deepEqual(['Dış alan 2', 'Dış alan 2 1', 'Bölge 3', 'Depo 1', null].map(autoNameOut), ['Outdoor area 2', 'Outdoor area 2 1', 'Zone 3', 'Depo 1', null]);
  } finally { setOutLang('tr'); }
});

// ---- 7. kayan düğme ----
test('alan kapanınca pencere büyüyüp düğme kayarsa ilk tıklama kaybolmaz; fareyi çekip bırakmak vazgeçmektir', () => {
  const L = {}, root = { addEventListener: (k, f) => { L[k] = f; } }; installSteadyClick(root);
  let n = 0, y = 100; const b = { disabled: false, isConnected: true, closest: () => b, contains: (x) => x === b, getBoundingClientRect: () => ({ left: 10, top: y }), click: () => { n++; } }, form = { closest: () => null };
  const bas = (o = {}) => L.pointerdown({ button: 0, target: b, clientX: 20, clientY: 110, ...o }), birak = (o = {}) => L.pointerup({ target: form, clientX: 20, clientY: 110, ...o });
  bas(); y += 155; birak(); assert.equal(n, 1);
  bas(); birak({ target: b }); assert.equal(n, 1, 'düğmenin üstünde bırakıldı: tarayıcının kendi tıklaması');
  bas(); birak({ clientX: 200 }); assert.equal(n, 1); bas(); birak(); assert.equal(n, 1, 'düğme kaymadı');
  bas(); y += 50; b.disabled = true; birak(); b.disabled = false; bas(); y += 50; b.isConnected = false; birak(); b.isConnected = true; bas({ button: 2 }); y += 50; birak(); assert.equal(n, 1);
});
