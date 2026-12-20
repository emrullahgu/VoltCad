// Ajan CAD araçları (src/agent/tools/cad-{read,propose,lisp,boq,view}.js, src/ext/agent-tools-cad.js).
// Kabul: fikstür DXF'lerde find_entities doğru UID kümesi; propose_changes geçersiz UID'de atomik ret; propose_lisp belgeyi
// değiştirmez ve sonsuz döngü süre sınırında kesilir; çıktılar token bütçesini aşmaz; render_view ayrı rıza olmadan çalışmaz.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass } from '../src/dxfpass.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { entityByUid } from '../src/ops.js';
import { newPanel } from '../src/panel.js';
import { createToolRegistry, checkToolDef } from '../src/agent/registry.js';
import { createProposalStore, applyProposal } from '../src/agent/proposals.js';
import { makeDocView, docHash, estimateTokens } from '../src/agent/context.js';
import { executeToolCall } from '../src/agent/loop.js';
import { createCadReadTools, findEntities, fitRows, compactEntity, TOKEN_BUDGET, entityText } from '../src/agent/tools/cad-read.js';
import { createCadProposeTools, invalidUidRefs } from '../src/agent/tools/cad-propose.js';
import { createCadLispTool, runSandboxedLisp, sandboxDoc, diffToOps } from '../src/agent/tools/cad-lisp.js';
import { createCadBoqTool, entityLength, drawingBoq, UNIT_TO_M } from '../src/agent/tools/cad-boq.js';
import { createRenderViewTool, viewToSvg, createViewAttachments, renderViewTarget, RENDER_VIEW_TARGET_ID } from '../src/agent/tools/cad-view.js';
import { normTarget, createEgressGate, createConsentStore } from '../src/privacy/egress.js';
import { budget as timeBudget } from './_env.js';
import '../src/ext/dxfcompat.js'; // XDATA altyapısı (kalıcı UID'ler DXF'te XDATA'da)
import '../src/ext/vcad2.js'; // UID XDATA alanı kaydı (src/uiddxf.js)

const P = (x, y) => ({ x, y, z: 0 });
const line = (x, y, extra = {}) => ({ type: 'LINE', layer: '0', startPoint: P(x, y), endPoint: P(x + 10, y), ...extra });

/** Karışık örnek çizim */
function mkDoc() {
  const doc = new CadDocument();
  doc.addLayer('E-PRIZ', '#ff0000');
  doc.addLayer('E-AYD', '#ffff00');
  doc.addLayer('KABLO', '#00ff00');
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: P(0, 0), entities: [{ type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 1 }] });
  doc.blocks.set('ARMATUR', { name: 'ARMATUR', basePoint: P(0, 0), entities: [{ type: 'LINE', layer: '0', startPoint: P(-1, 0), endPoint: P(1, 0) }] });
  doc.addEntities('başlangıç', [
    line(0, 0), line(0, 20, { layer: 'KABLO' }), line(0, 40, { layer: 'KABLO', colorIndex: 1 }),
    { type: 'CIRCLE', layer: 'E-AYD', center: P(100, 100), radius: 5 },
    { type: 'TEXT', layer: '0', startPoint: P(5, 5), endPoint: P(0, 0), textHeight: 2.5, text: 'Salon prizi', rotation: 0, xScale: 1 },
    { type: 'MTEXT', layer: 'E-PRIZ', insertionPoint: P(50, 5), textHeight: 2.5, text: '\\PMutfak {\\fArial;PRİZ} hattı', rotation: 0 },
    { type: 'INSERT', layer: 'E-PRIZ', name: 'PRIZ', insertionPoint: P(200, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'E-PRIZ', name: 'PRIZ', insertionPoint: P(210, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: 'E-AYD', name: 'ARMATUR', insertionPoint: P(300, 300), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  doc.undoStack.length = 0;
  return doc;
}
const uidsWhere = (doc, fn) => doc.order.map((id) => doc.items.get(id).e).filter(fn).map((e) => e.uid);

function env(doc, extra = {}) {
  const tools = createToolRegistry();
  const getDoc = () => doc;
  const defs = [
    ...createCadReadTools(), ...createCadProposeTools(),
    createCadLispTool({ getDoc }), createCadBoqTool({ getDoc, getProject: extra.getProject }),
    createRenderViewTool({ getDoc, consent: extra.consent || { has: () => false }, rasterize: extra.rasterize, attachments: extra.attachments, scope: () => 'proje-1' }),
  ];
  for (const d of defs) tools.register(d);
  const proposals = createProposalStore();
  let sel = extra.selection || [];
  const view = makeDocView(doc, { selection: () => sel });
  let n = 0;
  const call = (name, input) => executeToolCall({ id: `c${++n}`, name, input }, { tools, proposals, doc, view, turn: 1, signal: extra.signal });
  return { tools, proposals, view, call, setSel: (s) => { sel = s; } };
}
const parse = (r) => JSON.parse(r.result.content);

// ---------------------------------------------------------------- kayıt
test('araç tanımları geçerli: adlar, türler, şemalar; uygulama aracı yok', () => {
  const defs = [...createCadReadTools(), ...createCadProposeTools(), createCadLispTool(), createCadBoqTool(), createRenderViewTool()];
  const names = defs.map((d) => d.name);
  assert.deepEqual(names.sort(), ['check_changes', 'find_entities', 'get_boq', 'get_drawing_summary', 'get_entities', 'list_blocks', 'list_layers', 'propose_changes', 'propose_lisp', 'render_view'].sort());
  for (const d of defs) {
    assert.deepEqual(checkToolDef(d), [], d.name);
    assert.equal(d.source, 'agent-tools-cad');
  }
  assert.deepEqual(defs.filter((d) => d.kind === 'propose').map((d) => d.name).sort(), ['propose_changes', 'propose_lisp']);
});

// ---------------------------------------------------------------- find_entities
test('find_entities: tip / katman / metin / blok / renk / kutu / UID / seçim süzgeçleri doğru UID kümesini döndürür', async () => {
  const doc = mkDoc();
  const { call, setSel } = env(doc);
  const got = async (input) => (parse(await call('find_entities', input))).entities.map((e) => e.uid).sort();
  const want = (fn) => uidsWhere(doc, fn).sort();
  assert.deepEqual(await got({ type: 'LINE' }), want((e) => e.type === 'LINE'));
  assert.deepEqual(await got({ layer: 'KABLO' }), want((e) => e.layer === 'KABLO'));
  assert.deepEqual(await got({ layer: 'e-*' }), want((e) => /^E-/.test(e.layer)), 'wcmatch, büyük/küçük harf duyarsız');
  assert.deepEqual(await got({ type: '*TEXT' }), want((e) => /TEXT$/.test(e.type)));
  assert.deepEqual(await got({ text: 'priz' }), want((e) => e.type === 'TEXT' || e.type === 'MTEXT'), 'metin + MTEXT biçim kodları temizlenir, Türkçe büyük harf');
  assert.deepEqual(await got({ block: 'PRIZ' }), want((e) => e.type === 'INSERT' && e.name === 'PRIZ'));
  assert.deepEqual(await got({ color: 1 }), want((e) => e.colorIndex === 1));
  assert.deepEqual(await got({ bbox: [90, 90, 110, 110] }), want((e) => e.type === 'CIRCLE'));
  assert.deepEqual(await got({ type: 'LINE', layer: 'KABLO', color: 1 }), want((e) => e.type === 'LINE' && e.layer === 'KABLO' && e.colorIndex === 1), 'VE birleşimi');
  const two = want((e) => e.type === 'INSERT').slice(0, 2);
  assert.deepEqual(await got({ uids: two }), two.sort());
  setSel([two[0]]);
  assert.deepEqual(await got({ selected: true }), [two[0]]);
  assert.deepEqual(await got({ selected: true, type: 'LINE' }), []);
  const c = parse(await call('find_entities', { type: 'INSERT', count_only: true }));
  assert.deepEqual(c, { total: 3 });
});

test('find_entities: sayfalama (offset / limit / next_offset) eksiksiz ve yinelemesiz', async () => {
  const doc = new CadDocument();
  doc.addEntities('x', Array.from({ length: 1234 }, (_, i) => line(i, 0, { layer: i % 3 ? 'A' : 'B' })));
  const { call } = env(doc);
  const seen = [];
  let offset = 0, pages = 0;
  for (;;) {
    const r = parse(await call('find_entities', { layer: 'A', offset, limit: 200 }));
    assert.equal(r.total, uidsWhere(doc, (e) => e.layer === 'A').length);
    seen.push(...r.entities.map((e) => e.uid));
    pages++;
    if (r.next_offset == null) break;
    offset = r.next_offset;
  }
  assert.ok(pages > 4, 'görünümün 500 sorgu sınırının ötesine de geçer');
  assert.deepEqual(seen, uidsWhere(doc, (e) => e.layer === 'A'), 'çizim sırasıyla, eksiksiz');
});

// ---------------------------------------------------------------- fikstür DXF
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
function loadDxf(txt, name = 'f.dxf') {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const doc = new CadDocument();
  doc.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, name);
  return doc;
}

test('fikstür DXF (yazılıp yeniden okunan): find_entities doğru UID kümesi; UID\'ler gidiş-dönüşte korunur', async () => {
  const src = mkDoc();
  const txt = writeDxf2004(src);
  const doc = loadDxf(typeof txt === 'string' ? txt : Buffer.from(txt).toString('latin1'));
  const { call } = env(doc);
  for (const [input, fn] of [
    [{ type: 'LINE' }, (e) => e.type === 'LINE'],
    [{ layer: 'KABLO' }, (e) => e.layer === 'KABLO'],
    [{ type: 'INSERT', block: 'PRIZ' }, (e) => e.type === 'INSERT' && e.name === 'PRIZ'],
    [{ type: 'CIRCLE', layer: 'E-AYD' }, (e) => e.type === 'CIRCLE' && e.layer === 'E-AYD'],
  ]) {
    const r = parse(await call('find_entities', input));
    const want = uidsWhere(doc, fn);
    assert.ok(want.length > 0, JSON.stringify(input));
    assert.deepEqual(r.entities.map((e) => e.uid).sort(), want.sort(), JSON.stringify(input));
    assert.equal(r.total, want.length);
  }
  // yazılan çizimdeki UID'ler okunan çizimde de aynı (kalıcı UID, uiddxf.js)
  const a = uidsWhere(src, (e) => e.type === 'INSERT').sort();
  const b = uidsWhere(doc, (e) => e.type === 'INSERT').sort();
  assert.deepEqual(b, a);
});

test('fikstür DXF (samples/example_2000.dxf): find_entities tip / katman sayımları ve UID kümesi bağımsız sayımla aynı', async () => {
  const doc = loadDxf(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1'), 'example_2000.dxf');
  const { call } = env(doc);
  const types = new Map();
  for (const id of doc.order) { const e = doc.items.get(id).e; types.set(e.type, (types.get(e.type) || 0) + 1); }
  const [topType] = [...types].sort((x, y) => y[1] - x[1])[0];
  const r = parse(await call('find_entities', { type: topType, limit: 200 }));
  assert.equal(r.total, types.get(topType));
  assert.deepEqual(r.entities.map((e) => e.uid), uidsWhere(doc, (e) => e.type === topType).slice(0, r.returned));
  const layer = doc.items.get(doc.order[0]).e.layer;
  const c = parse(await call('find_entities', { layer, count_only: true }));
  assert.equal(c.total, uidsWhere(doc, (e) => (e.layer ?? '0').toUpperCase() === layer.toUpperCase()).length);
  assert.ok(estimateTokens(JSON.stringify(r)) <= TOKEN_BUDGET);
});

// ---------------------------------------------------------------- propose_changes
test('propose_changes: geçersiz / bulunamayan UID varsa liste bütünüyle reddedilir; öneri açılmaz, belge değişmez', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const { call, proposals } = env(doc);
  const [a] = uidsWhere(doc, (e) => e.type === 'LINE');
  const ghost = '0123456789abcdef0123456789abcdef';
  for (const ops of [
    [{ op: 'mod', uid: a, patch: { colorIndex: 3 } }, { op: 'del', uid: ghost }],
    [{ op: 'del', uid: 'yok-boyle-uid' }],
    [{ op: 'del', uid: a }, { op: 'mod', uid: a, patch: { colorIndex: 3 } }], // silinene sonradan başvuru
  ]) {
    const r = await call('propose_changes', { ops, label: 'deneme' });
    assert.equal(r.result.is_error, true, JSON.stringify(ops));
    assert.match(r.result.content, /UID/);
    assert.equal(r.proposal, undefined);
  }
  assert.equal(proposals.size, 0);
  assert.equal(docHash(doc), h0);
  assert.equal(doc.undoStack.length, 0);
  assert.deepEqual(invalidUidRefs(makeDocView(doc), [{ op: 'add', uid: ghost, entity: line(0, 0) }, { op: 'mod', uid: ghost, patch: { colorIndex: 2 } }]), [], 'aynı listede eklenen UID geçerli');
});

test('propose_changes: geçerli liste bekleyen öneri olur, belge değişmez; onayla tek geri alma adımıyla uygulanır', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const { call, proposals } = env(doc);
  const lines = uidsWhere(doc, (e) => e.layer === 'KABLO');
  const r = await call('propose_changes', { ops: lines.map((uid) => ({ op: 'mod', uid, patch: { layer: 'E-PRIZ' } })), label: 'Kabloları taşı', rationale: 'test' });
  assert.ok(!r.result.is_error, r.result.content);
  const body = parse(r);
  assert.equal(body.status, 'pending_user_approval');
  assert.equal(body.modified, lines.length);
  assert.equal(docHash(doc), h0, 'öneri belgeyi değiştirmez');
  const ap = applyProposal(proposals, body.proposal_id, doc, { approved: true });
  assert.equal(ap.ok, true);
  assert.equal(doc.undoStack.length, 1);
  for (const u of lines) assert.equal(entityByUid(doc, u).layer, 'E-PRIZ');
  // check_changes yalnız dener
  const c = await call('check_changes', { ops: [{ op: 'del', uid: lines[0] }] });
  assert.ok(!c.result.is_error);
  assert.equal(parse(c).counts.deleted, 1);
  assert.equal(doc.undoStack.length, 1);
  const bad = await call('check_changes', { ops: [{ op: 'add', entity: { type: 'lower case geçersiz' } }] });
  assert.equal(bad.result.is_error, true);
});

// ---------------------------------------------------------------- propose_lisp
test('propose_lisp: ENTMAKE / ENTMOD / ENTDEL / SETVAR öneriye çevrilir; asıl belge değişmez', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const u0 = doc.undoStack.length;
  const { call, proposals } = env(doc);
  const code = `
    (setq i 0)
    (repeat 5 (entmake (list (cons 0 "CIRCLE") (cons 8 "E-AYD") (list 10 (* i 10.0) 500.0 0.0) (cons 40 2.0))) (setq i (1+ i)))
    (setq ss (ssget "X" (list (cons 0 "LINE") (cons 8 "KABLO"))))
    (setq ed (entget (ssname ss 0)))
    (entmod (subst (cons 8 "E-PRIZ") (assoc 8 ed) ed))
    (entdel (ssname ss 1))
    (setvar "LTSCALE" 2.5)
    (princ "bitti")`;
  const r = await call('propose_lisp', { code, label: 'LISP denemesi' });
  assert.ok(!r.result.is_error, r.result.content);
  const body = parse(r);
  assert.equal(body.added, 5);
  assert.equal(body.modified, 1);
  assert.equal(body.deleted, 1);
  assert.equal(docHash(doc), h0, 'asıl belge değişmedi');
  assert.equal(doc.undoStack.length, u0);
  assert.equal(doc.ltscale, 1);
  const p = proposals.get(body.proposal_id);
  assert.ok(p.ops.some((o) => o.op === 'setvar' && o.name === 'LTSCALE' && o.value === 2.5));
  assert.match(p.rationale, /bitti/);
  const ap = applyProposal(proposals, p.id, doc, { approved: true });
  assert.equal(ap.ok, true);
  assert.equal(doc.ltscale, 2.5);
  assert.equal(uidsWhere(doc, (e) => e.type === 'CIRCLE' && e.layer === 'E-AYD').length, 6);
});

test('propose_lisp: sonsuz döngü süre sınırında kesilir; belge değişmez', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const { call, proposals } = env(doc);
  for (const code of ['(while t (setq x 1))', '(defun f (n) (f n)) (f 1)', '(setq l nil) (while t (entmake (list (cons 0 "POINT") (list 10 0.0 0.0 0.0))))']) {
    const t0 = Date.now();
    const r = await call('propose_lisp', { code, label: 'döngü', timeout_ms: 300 });
    const ms = Date.now() - t0;
    assert.equal(r.result.is_error, true, code);
    assert.match(r.result.content, /süre sınırı|işlem sınırı|çok fazla nesne|LISP hatası/, r.result.content);
    assert.ok(ms < timeBudget(5000), `${code}: ${ms} ms`);
  }
  assert.equal(proposals.size, 0);
  assert.equal(docHash(doc), h0);
});

test('propose_lisp: COMMAND, etkileşim ve dosya G/Ç kapalı; değişiklik yoksa çıktı hata iletisinde döner', async () => {
  const doc = mkDoc();
  const h0 = docHash(doc);
  const { call } = env(doc);
  for (const code of ['(command "ERASE" "ALL" "")', '(getpoint "Nokta: ")', '(entsel)', '(ssget)', '(open "a.txt" "w")', '(load "x")']) {
    const r = await call('propose_lisp', { code, label: 'x' });
    assert.equal(r.result.is_error, true, code);
  }
  const calc = await call('propose_lisp', { code: '(princ (sslength (ssget "X" (list (cons 0 "INSERT")))))', label: 'say' });
  assert.equal(calc.result.is_error, true);
  assert.match(calc.result.content, /değişiklik yapmadı/);
  assert.match(calc.result.content, /3/);
  // ayarlardan kapatılmış araç
  const off = createCadLispTool({ getDoc: () => doc, enabled: () => false });
  await assert.rejects(off.run({ code: '(princ 1)', label: 'x' }, {}), /kapatılmış/);
  assert.equal(docHash(doc), h0);
});

test('kum havuzu kopyası: değişmeyen belgede fark yok; UID\'siz nesne öneriye girmez', async () => {
  const doc = mkDoc();
  assert.deepEqual(diffToOps(doc, sandboxDoc(doc)), [], 'kopyalama nesneleri değiştirmez');
  const r = await runSandboxedLisp(doc, '(princ "x")');
  assert.equal(r.ok, true);
  assert.deepEqual(r.ops, []);
  assert.equal(r.output, 'x');
  // seçim kipi I: kullanıcının seçimi kopyaya taşınır
  const sel = uidsWhere(doc, (e) => e.type === 'CIRCLE');
  const r2 = await runSandboxedLisp(doc, '(entdel (ssname (ssget "I") 0))', { selection: sel });
  assert.deepEqual(r2.ops, [{ op: 'del', uid: sel[0] }]);
});

// ---------------------------------------------------------------- token bütçesi
test('token bütçesi: büyük çizimde bütün okuma araçlarının çıktısı bütçeyi aşmaz', async () => {
  const doc = new CadDocument();
  const long = 'Uzun açıklama metni '.repeat(20);
  const ents = [];
  for (let i = 0; i < 3000; i++) ents.push({ type: 'TEXT', layer: `KATMAN-${i % 400}`, startPoint: P(i, i), endPoint: P(0, 0), textHeight: 2.5, text: `${long} ${i}`, rotation: 0, xScale: 1 });
  ents.push({ type: 'LWPOLYLINE', layer: '0', vertices: Array.from({ length: 5000 }, (_, i) => ({ x: i, y: Math.sin(i), bulge: 0 })), flag: 0 });
  for (let i = 0; i < 300; i++) doc.blocks.set(`BLOK-${i}-${'x'.repeat(40)}`, { name: `BLOK-${i}-${'x'.repeat(40)}`, basePoint: P(0, 0), entities: [] });
  doc.addEntities('x', ents);
  const { call } = env(doc);
  const pl = uidsWhere(doc, (e) => e.type === 'LWPOLYLINE')[0];
  const textUids = uidsWhere(doc, (e) => e.type === 'TEXT').slice(0, 50);
  const cases = [
    ['get_drawing_summary', {}], ['find_entities', { limit: 200 }], ['find_entities', { text: 'Uzun', limit: 200 }],
    ['get_entities', { uids: [pl, ...textUids.slice(0, 49)] }], ['list_layers', {}], ['list_blocks', {}],
    ['get_boq', { source: 'drawing', group_by: 'layer_type' }],
    ['check_changes', { ops: textUids.map((uid) => ({ op: 'del', uid })) }],
  ];
  for (const [name, input] of cases) {
    const r = await call(name, input);
    assert.ok(!r.result.is_error, `${name}: ${r.result.content.slice(0, 200)}`);
    const tok = estimateTokens(r.result.content);
    assert.ok(tok <= TOKEN_BUDGET, `${name}: ${tok} token > ${TOKEN_BUDGET}`);
    assert.doesNotMatch(r.result.content, /sonuç kırpıldı/, `${name}: güvenlik kırpması devreye girmemeli`);
  }
  const f = parse(await call('find_entities', { text: 'Uzun', limit: 200 }));
  assert.equal(f.truncated, true);
  assert.equal(f.next_offset, f.returned);
  const g = parse(await call('get_entities', { uids: [pl] }));
  assert.equal(g.entities[0].vertices_total, 5000);
});

test('fitRows: bütçeye sığan en uzun önek; compactEntity / entityText', () => {
  const rows = Array.from({ length: 1000 }, (_, i) => ({ i, s: 'abcdefghij'.repeat(5) }));
  const r = fitRows({ total: 1000 }, rows, 500, 'rows');
  assert.ok(estimateTokens(JSON.stringify(r)) <= 500);
  const r1 = fitRows({ total: 1000 }, rows.slice(0, r.returned + 1), 500, 'rows');
  assert.equal(r1.truncated, true);
  assert.deepEqual(compactEntity({ uid: 'u', type: 'LINE', layer: 'A', startPoint: P(0.12345, 1), endPoint: P(2, 3) }), { uid: 'u', type: 'LINE', layer: 'A', p0: [0.123, 1], p1: [2, 3] });
  assert.equal(entityText({ type: 'INSERT', attribs: [{ text: 'A1' }, { text: 'B2' }] }), 'A1 B2');
});

// ---------------------------------------------------------------- metraj
test('get_boq: çizgisel boylar (yay, daire, bulge) katman gruplarıyla, metre karşılığı ve blok adetleri', async () => {
  const doc = new CadDocument();
  doc.units = 4; // mm
  doc.blocks.set('PRIZ', { name: 'PRIZ', basePoint: P(0, 0), entities: [] });
  doc.addEntities('x', [
    line(0, 0, { layer: 'KABLO' }), // 10
    { type: 'ARC', layer: 'KABLO', center: P(0, 0), radius: 10, startAngle: 0, endAngle: Math.PI / 2 }, // 5π
    { type: 'CIRCLE', layer: 'DAIRE', center: P(0, 0), radius: 1 }, // 2π
    { type: 'LWPOLYLINE', layer: 'KABLO', flag: 0, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 10, y: 0, bulge: 0 }, { x: 10, y: 10, bulge: 0 }] }, // 5π + 10
    { type: 'MINSERT', layer: '0', name: 'PRIZ', insertionPoint: P(0, 0), columnCount: 3, rowCount: 2, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: P(5, 0), columnCount: 3, rowCount: 2, xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
    { type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: P(9, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 },
  ]);
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-3, `${a} ≈ ${b}`);
  near(entityLength({ type: 'LWPOLYLINE', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }] }), 4);
  const { call } = env(doc);
  const r = parse(await call('get_boq', { source: 'drawing' }));
  const kab = r.drawing.rows.find((x) => x.kind === 'length' && x.group === 'KABLO');
  near(kab.length, 10 + 5 * Math.PI + 5 * Math.PI + 10);
  assert.equal(kab.count, 3);
  near(kab.length_m, kab.length * UNIT_TO_M[4]);
  near(r.drawing.rows.find((x) => x.group === 'DAIRE').length, 2 * Math.PI);
  assert.equal(r.drawing.rows.find((x) => x.kind === 'insert' && x.block === 'PRIZ').count, 6 + 1, 'MINSERT olmayan INSERT sütun/satır alanı taşısa da count.js kuralıyla sayılır');
  const byType = drawingBoq(makeDocView(doc), { group_by: 'type' }).lengths.map((x) => x.group).sort();
  assert.deepEqual(byType, ['ARC', 'CIRCLE', 'LINE', 'LWPOLYLINE']);
  const p = parse(await call('get_boq', { source: 'project' }));
  assert.equal(p.project.available, false);
});

test('get_boq: pano projesi metrajı boq.js çıktısını döndürür', async () => {
  const a = newPanel(); a.name = 'ADP';
  const b = newPanel(); b.name = 'TP-1'; b.parent = 'ADP'; b.feeder = { cable: 'NYY 5x10', L: 30, S: 10, mat: 'Cu' };
  const doc = new CadDocument();
  const { call } = env(doc, { getProject: () => ({ list: [a, b] }) });
  const r = parse(await call('get_boq', { source: 'project' }));
  assert.equal(r.project.available, true);
  assert.equal(r.project.rows.find((x) => x.item === 'NYM 3x2,5').qty, 90);
  assert.equal(r.project.rows.find((x) => x.item === 'NYY 5x10').qty, 30);
  assert.ok(r.project.notes.length >= 2);
});

// ---------------------------------------------------------------- render_view
test('render_view: ayrı egress-gate rızası yoksa çalışmaz ve görüntü üretmez', async () => {
  const doc = mkDoc();
  let rasterCalls = 0;
  const rasterize = async () => { rasterCalls++; return { media_type: 'image/png', data: 'QUJD', bytes: 3 }; };
  const att = createViewAttachments();
  // rıza yok, sorulamıyor
  let e = env(doc, { rasterize, attachments: att, consent: { has: () => false } });
  let r = await e.call('render_view', {});
  assert.equal(r.result.is_error, true);
  assert.match(r.result.content, /izni yok/);
  // rıza soruldu, kullanıcı vermedi
  const asked = [];
  e = env(doc, { rasterize, attachments: att, consent: { has: () => false, request: async (info) => { asked.push(info); return false; } } });
  r = await e.call('render_view', {});
  assert.equal(r.result.is_error, true);
  assert.deepEqual(asked, [{ scope: 'proje-1', tool: 'render_view' }]);
  assert.equal(rasterCalls, 0);
  assert.equal(att.size, 0);
  // gerçek kapı ile: sağlayıcının kendi hedefine verilen rıza render_view'u AÇMAZ
  const consent = createConsentStore();
  const gate = createEgressGate({ consent, transport: async () => ({ status: 200 }) });
  gate.register(renderViewTarget());
  gate.register({ id: 'agent-anthropic', label: 'Claude', origins: ['https://api.anthropic.com'], scope: 'project' });
  consent.grant('agent-anthropic', 'proje-1', Date.now(), ['https://api.anthropic.com']);
  const gconsent = { has: (s) => gate.hasConsent(RENDER_VIEW_TARGET_ID, s) };
  e = env(doc, { rasterize, attachments: att, consent: gconsent });
  r = await e.call('render_view', {});
  assert.equal(r.result.is_error, true, 'sağlayıcı rızası yetmez');
  consent.grant(RENDER_VIEW_TARGET_ID, 'başka-proje', Date.now(), gate.target(RENDER_VIEW_TARGET_ID).origins);
  r = await e.call('render_view', {});
  assert.equal(r.result.is_error, true, 'rıza proje başına');
  consent.grant(RENDER_VIEW_TARGET_ID, 'proje-1', Date.now(), gate.target(RENDER_VIEW_TARGET_ID).origins);
  r = await e.call('render_view', { width: 512 });
  assert.ok(!r.result.is_error, r.result.content);
  const body = parse(r);
  assert.equal(rasterCalls, 1);
  assert.match(body.attachment_id, /^view\d+$/);
  assert.ok(!r.result.content.includes('QUJD'), 'görüntü verisi araç sonucuna girmez');
  assert.equal(att.get(body.attachment_id).data, 'QUJD');
  assert.equal(att.take([body.attachment_id]).length, 1);
  assert.equal(att.size, 0);
  assert.equal(normTarget(renderViewTarget()).consent, 'required');
  assert.equal(normTarget(renderViewTarget()).scope, 'project');
});

test('viewToSvg: metin varsayılan olarak çizilmez; kutu, boyut ve katman süzgeci', () => {
  const doc = mkDoc();
  const a = viewToSvg(doc, { width: 800 });
  assert.ok(a.svg.startsWith('<svg'));
  assert.equal(Math.max(a.width, a.height), 800);
  assert.doesNotMatch(a.svg, /<text/);
  const b = viewToSvg(doc, { width: 800, includeText: true });
  assert.match(b.svg, /<text/);
  assert.match(b.svg, /Salon prizi/);
  const c = viewToSvg(doc, { bbox: [90, 90, 110, 110], width: 256 });
  assert.ok(c.prims >= 1 && c.prims < a.prims);
  const d = viewToSvg(doc, { layer: (n) => n === 'KABLO' });
  assert.equal(d.prims, 2);
  assert.equal(viewToSvg(new CadDocument()).svg, null);
  assert.doesNotMatch(b.svg, /#ffffff" fill="none/, 'beyaz çizgi beyaz zeminde siyaha çevrilir');
});

// ---------------------------------------------------------------- arayüz modülü (DOM'suz yükleme)
test('src/ext/agent-tools-cad.js: yüklenince araçları uygulama geneli kayda ekler', async () => {
  const { agentToolRegistry } = await import('../src/agent/registry.js');
  const m = await import('../src/ext/agent-tools-cad.js');
  for (const n of ['find_entities', 'propose_changes', 'propose_lisp', 'get_boq', 'render_view']) assert.ok(agentToolRegistry.has(n), n);
  assert.equal(agentToolRegistry.get('render_view').source, 'agent-tools-cad');
  assert.equal(m.settings().lisp, true, 'K-A5 kararı yok: korumalı LISP varsayılan açık');
  m.setSetting('lisp', false);
  await assert.rejects(agentToolRegistry.get('propose_lisp').run({ code: '(princ 1)', label: 'x' }, {}), /kapatılmış/);
  m.setSetting('lisp', true);
  assert.equal(m.renderConsent.has('x'), false, 'kapı yokken rıza yok');
  await assert.rejects(m.rasterize({ svg: '<svg/>', width: 1, height: 1 }), /yalnız arayüzde/);
  m.unregisterCadTools();
  assert.equal(agentToolRegistry.has('find_entities'), false);
});
