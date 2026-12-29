// Ü2.10a ikinci uyumluluk turu — DWG yolu, PDF, kayıp raporu, VPLAYER, dinamik blok adı.
// Sentetik fikstür: tests/fixtures/u2-10a.mjs (FX); gerçek dosyalar: samples/. AutoCAD'de açılarak denenmedi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lib, openBuf, FX, full, recsOf, audit } from './fixtures/u2-10a.mjs';
import { DWG_DXF_OPTS, writeDwgFromDxf, adaptFork } from '../src/dwg/pipeline.js';
import { snapshotDoc, planInplace } from '../src/dwg/inplace/plan.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { lastX2Stats } from '../src/dxf/x2write.js';
import { effectiveBlockName, dynamicBlockKind } from '../src/dxf/effname.js';
import { saveReport, saveHasIssues } from '../src/lossreport.js';
import { plotPage } from '../src/pdf.js';
import { countBlocks } from '../src/count.js';
import { projectBoq } from '../src/boq.js';
import { countBlocks as symbolCount } from '../src/symbols.js';
import { defsFor, ctxOf } from '../src/props/registry.js';
import { registry } from '../src/ext-api.js';
import { keywordConflicts } from '../src/prompt.js';
import { REVIEW_DENY } from '../src/review/mode.js';
import { VPLAYER_KEYS, parseLw } from '../src/ext/vplayer.js';
import { editVpLayers, applyVpOp, setFrozenNew, initVpLayers, setVpFrozen } from '../src/vplayers.js';

const open = () => openBuf(Buffer.from(FX.txt, 'latin1'), 'k.dxf');
const sample = (f) => openBuf(fs.readFileSync(new URL(`../samples/${f}`, import.meta.url)), f);
const g = (r, c) => r.find((p) => p[0] === c)?.[1];
const FORK_JS = new URL('../public/wasm/libredwg-write.mjs', import.meta.url), FORK_WASM = new URL('../public/wasm/libredwg-write.wasm', import.meta.url);
const NO_FORK = !(fs.existsSync(FORK_JS) && fs.existsSync(FORK_WASM)) && 'public/wasm/libredwg-write.* yok';
async function fork() {
  const make = (await import(pathToFileURL(fileURLToPath(FORK_JS)).href)).default, mod = await WebAssembly.compile(fs.readFileSync(FORK_WASM));
  return adaptFork(await make({ print: () => {}, printErr: () => {}, instantiateWasm(imp, done) { WebAssembly.instantiate(mod, imp).then((i) => done(i, mod)); return {}; } }));
}

for (const backend of ['js', 'wasm']) {
  test(`DWG R2000 dönüştürme (${backend}): pencere katmanları, çizim sırası, sayfa ayarları, eklenti verisi`, { skip: backend === 'wasm' && NO_FORK }, async () => {
    const dxf = full(open(), DWG_DXF_OPTS);
    audit(dxf);
    assert.equal(lastX2Stats.dynLost, 1, 'dinamik tanım R2000 yazıcılarına verilmez ve sayılır');
    assert.ok(!/ACAD_EVALUATION_GRAPH|AcDbBlockRepresentation\b/.test(dxf), 'yarım kalan dinamik blok verisi yazılmaz');
    const r = writeDwgFromDxf(dxf, { lib, fork: backend === 'wasm' ? await fork() : null, backend });
    assert.ok(r.check.ok, JSON.stringify(r.check.errors));
    const d = openBuf(Buffer.from(r.bytes), 'k.dwg'), [a, b] = d.layouts[0].viewports;
    assert.deepEqual(a.frozenLayers, ['B']); assert.equal(b.frozenLayers, undefined);
    assert.equal(a.layerOvr.A.aci, 5); assert.equal(b.layerOvr.A.tr, 50);
    assert.deepEqual(d.order.map((i) => d.items.get(i).e).map((e) => (e.type === 'LINE' ? 'L' + e.startPoint.x : e.name)), ['L2', 'L3', '*U5', 'KAPI', 'L1']);
    assert.deepEqual(d.blocks.get('KAPI').entities.map((e) => e.startPoint.x), [1, 0]);
    assert.equal(effectiveBlockName(d, '*U5'), 'KAPI', 'blok kaydı XDATA bağı');
    const pg = new Map(d._x2.pages.cur.P1.map((p) => [p[0], p[1]])), nm = d._x2.pages.named.RULO;
    assert.equal(pg.get(2), 'OCE TDS600.pc3'); assert.equal(pg.get(4), 'Ozel_Rulo_(914.00_x_2000.00_MM)'); assert.equal(Number(pg.get(44)), 914);
    assert.ok(nm, 'adlı sayfa ayarı'); assert.equal(new Map(nm.map((p) => [p[0], p[1]])).get(2), 'OCE TDS600.pc3');
    // DWG'den okunan veri DXF'e de taşınır
    const t = full(d); audit(t);
    assert.ok(/katman verisi/.test(t) && /katman XDATA/.test(t));
    const x = recsOf(t).find((q) => q[0][1].trim() === 'XRECORD' && q.some((p) => p[1] === 'katman verisi')), lay = recsOf(t).find((q) => q[0][1].trim() === 'LAYER' && g(q, 2) === 'B');
    assert.equal(x.filter((p) => p[0] === 330).at(-1)[1], g(lay, 5), 'XRECORD içindeki katman başvurusu');
  });
}

for (const f of ['example_2000.dwg', 'example_2018.dwg']) {
  test(`${f}: değişmeyen çizim yerinde yazılabilir; pencere/sıra değişikliği sessizce kaybolmaz; tam yazım tutarlı`, () => {
    const d = sample(f), snap = snapshotDoc(d, { version: d.dwgSource?.version || (f.includes('2000') ? 'AC1015' : 'AC1032'), layers: [] });
    assert.equal(planInplace(d, snap).ok, true, planInplace(d, snap).reasons.join('|'));
    const t = full(d); audit(t);
    assert.equal(openBuf(Buffer.from(t, 'latin1'), 'z.dxf').order.length > 0, true);
    d.order.push(d.order.shift());
    assert.equal(planInplace(d, snap).ok, false, 'çizim sırası');
    d.order.unshift(d.order.pop());
    assert.equal(planInplace(d, snap).ok, true);
    [...d.layers.values()][1].vpFrozenNew = true;
    assert.equal(planInplace(d, snap).ok, false, 'yeni pencere varsayılanı');
  });
}

test('PDF: pencerede donuk katman çizilmez, geçersiz kılınan renk uygulanır, belge değişmez', async () => {
  const d = open(), L = d.layouts[0], pd = d.paperDoc(L), before = d.layers;
  for (const v of L.viewports) Object.assign(v, { displayCenter: { x: 20, y: 5 }, viewHeight: 60 });
  const page = async () => {
    const p = await plotPage(d, { paper: 'A3', landscape: true, margins: [0, 0, 0, 0], window: [0, 0, 420, 297], scale: 1, noFrame: true, color: 'color', layout: { name: 'P1', limits: [0, 0, 420, 297], paperDoc: pd, viewports: L.viewports, modelDoc: d } });
    return typeof p.content === 'string' ? p.content : Buffer.from(p.content ?? p.bytes ?? '').toString('latin1');
  };
  const blue = (s) => /(^|\s)0 0 1 RG/.test(s), strokes = (s) => (s.match(/ l\b/g) || []).length;
  const a = await page();
  assert.ok(blue(a), 'A katmanı ilk pencerede mavi'); assert.equal(d.layers, before);
  for (const v of L.viewports) { delete v.frozenLayers; delete v.layerOvr; }
  const b = await page();
  assert.ok(!blue(b)); assert.equal(strokes(b), strokes(a) + 1, 'B katmanındaki çizgi yalnız donuk pencerede eksikti');
});

test('kayıp raporu: dinamik blok yalnız R2000 dönüştürmesinde ve DWG kaynağında kayıp', () => {
  const d = open();
  assert.equal(saveReport(d).dyn, 0); assert.equal(saveReport(d, { patch: true, dwg: true }).dyn, 0);
  const r = saveReport(d, { dwg: true });
  assert.equal(r.dyn, 1); assert.ok(saveHasIssues(r));
  d._x2.dwg = true; d._x2.dwgLost = 3;
  assert.equal(saveReport(d).dyn, 1); assert.equal(saveReport(d).tblLost, 3);
});

test('dinamik blok örneği kaynak adıyla sayılır ve Özellikler\'de görünür', () => {
  const d = open();
  assert.equal(countBlocks(d, { nested: false }).rows.find((r) => r.name === 'KAPI').count, 2);
  assert.equal(countBlocks(d, { names: ['KAPI'], nested: false }).total, 2);
  assert.equal(symbolCount(d).find((r) => r.name === 'KAPI').count, 2);
  assert.equal(projectBoq([], d).rows.find((r) => r.item === 'KAPI').qty, 2);
  const e = [...d.items.values()].map((i) => i.e).find((x) => x.name === '*U5'), c = ctxOf({ doc: d }), defs = defsFor('INSERT', e, c);
  assert.equal(defs.find((x) => x.key === 'name').get(e, c), 'KAPI'); assert.match(defs.find((x) => x.key === 'dynblk').get(e, c), /\*U5/);
  assert.equal(dynamicBlockKind(d.paperDoc(d.layouts[0]), 'KAPI'), 'definition');
  assert.equal(effectiveBlockName(d, '*D3'), '*D3'); assert.equal(effectiveBlockName(null, 'X'), 'X');
});

/** VPLAYER aracı: gerçek araç, sahte düzenleyici */
function rig(inLayout = true) {
  const doc = open(), msgs = [], pd = doc.paperDoc(doc.layouts[0]);
  const ed = { doc: inLayout ? pd : doc, sel: new Set(), setPrompt() {}, finishTool() { ed.done = true; }, viewportAt: (x) => doc.layouts[0].viewports.find((v) => Math.abs(v.viewportCenter.x - x) < 50) || null,
    app: { doc, inLayout, layoutIndex: inLayout ? 0 : -1, message: (m, err) => msgs.push([m, !!err]), onLayers() {} } };
  const z = registry.tools.vplayer(ed);
  return { doc, ed, z, msgs, pd, say: (...a) => a.forEach((s) => z.onValue(s)), vp: doc.layouts[0].viewports };
}

test('VPLAYER: dondur / çöz / sıfırla / özellik / temizle, tek adımda geri alınır', () => {
  const { doc, z, say, vp, pd, msgs } = rig();
  say('F', 'A'); z.onPoint([250, 100]);
  assert.deepEqual(vp[1].frozenLayers, ['A']); assert.deepEqual(vp[0].frozenLayers, ['B']);
  pd.undo(); assert.equal(vp[1].frozenLayers, undefined); pd.redo(); assert.deepEqual(vp[1].frozenLayers, ['A']);
  say('Thaw', '*', 'All'); assert.equal(vp[0].frozenLayers, undefined); assert.equal(vp[1].frozenLayers, undefined);
  say('Color', '3', 'A,B'); z.onPoint([100, 100]);
  assert.equal(vp[0].layerOvr.A.aci, 3); assert.equal(vp[0].layerOvr.B.aci, 3); assert.equal(vp[1].layerOvr.A.aci, undefined);
  say('LW', '0,50', 'B', 'All'); assert.equal(vp[1].layerOvr.B.lw, 50);
  say('TR', '120'); assert.ok(msgs.at(-1)[1]); say('30', 'B', 'All'); assert.equal(vp[0].layerOvr.B.tr, 30);
  say('Ltype', 'YOK_BU'); assert.ok(msgs.at(-1)[1]); say('.', 'B', 'All');
  say('Color', '.', 'B', 'All'); assert.equal(vp[0].layerOvr.B.color, undefined); assert.equal(vp[0].layerOvr.B.lw, 50);
  say('CL', '*', 'All'); assert.equal(vp[0].layerOvr, undefined); assert.equal(vp[1].layerOvr, undefined);
  say('V', 'B', 'Frozen'); assert.equal(doc.layers.get('B').vpFrozenNew, true);
  say('Reset', 'B', 'All'); assert.deepEqual(vp[1].frozenLayers, ['B']);
  say('?'); assert.ok(msgs.some(([m]) => /1: dondurulmuş B/.test(m)));
  say('N', 'YENI1, YENI2'); assert.ok(doc.layers.get('YENI2').vpFrozenNew); assert.ok(vp[0].frozenLayers.includes('YENI1'));
  pd.undo(); assert.ok(!doc.layers.has('YENI1')); assert.deepEqual(vp[0].frozenLayers, ['B']);
  assert.deepEqual(keywordConflicts(Object.values(VPLAYER_KEYS)), []);
});

test('VPLAYER: modelde uyarır; düzenleme yama ile DXF\'e yazılıp geri okunur; yeni pencere varsayılanı', () => {
  const m = rig(false); m.say('F'); assert.ok(m.msgs.at(-1)[1]);
  const { doc, say } = rig(); say('LW', '0.35', 'B', 'All'); say('V', 'A', 'Frozen');
  const t = writeDxf2004(doc); assert.equal(lastPatchReport.mode, 'patch'); audit(t); const d = openBuf(Buffer.from(t, 'latin1'), 'z.dxf');
  assert.equal(d.layouts[0].viewports[1].layerOvr.B.lw, 35); assert.equal(d.layers.get('A').vpFrozenNew, true); assert.ok(!d.layers.get('B').vpFrozenNew);
  assert.deepEqual(initVpLayers(d, {}).frozenLayers, ['A']);
  assert.equal(parseLw('0.25'), 25); assert.equal(parseLw('0.26'), null);
  assert.ok(REVIEW_DENY.includes('vplayer'));
});

test('düzenleme engellenirse (inceleme kipi: commit geri alır) pencere eski haline döner', () => {
  const d = open(), vp = d.layouts[0].viewports[0], was = JSON.stringify(vp);
  editVpLayers(d, { commit: (_l, _c, hooks) => hooks.undo() }, 'x', () => applyVpOp(d, [vp], ['A'], 'freeze') + setFrozenNew(d, ['A'], true));
  assert.equal(JSON.stringify(vp), was); assert.ok(!d.layers.get('A').vpFrozenNew);
  assert.equal(editVpLayers(d, { commit() { throw new Error('boş adım'); } }, 'x', () => applyVpOp(d, [vp], ['B'], 'freeze')), 0);
  setVpFrozen(vp, 'A', true); assert.deepEqual(vp.frozenLayers, ['B', 'A']);
});

const LSTATE = [['locked', { locked: true }], ['frozen', { frozen: true }], ['off', { off: true }], ['vpn', { vpFrozenNew: true }], ['hepsi', { off: true, frozen: true, locked: true, vpFrozenNew: true }]];
const lstate = (d) => { const L = d.layers.get('A'); return { off: L.off, frozen: L.frozen, locked: L.locked, vpFrozenNew: !!L.vpFrozenNew, color: L.color }; };
test('katman durumu (kapalı, donuk, kilitli, yeni pencerede donuk) DXF ve DWG gidiş dönüşünde korunur', async () => {
  for (const color of ['#0000ff', '#123456']) for (const [n, p] of LSTATE) {
    const d = open(); Object.assign(d.layers.get('A'), p, { color, aci: undefined });
    const want = { off: false, frozen: false, locked: false, vpFrozenNew: false, ...p, color };
    assert.deepEqual(lstate(openBuf(Buffer.from(writeDxf2004(d), 'latin1'), 'a.dxf')), want, `${n} yama`);
    assert.deepEqual(lstate(openBuf(Buffer.from(full(d), 'latin1'), 'a.dxf')), want, `${n} tam`);
    if (color === '#0000ff') for (const backend of NO_FORK ? ['js'] : ['js', 'wasm']) {
      const r = writeDwgFromDxf(full(d, DWG_DXF_OPTS), { lib, fork: backend === 'wasm' ? await fork() : null, backend });
      assert.deepEqual(lstate(openBuf(Buffer.from(r.bytes), 'a.dwg')), want, `${n} DWG ${backend}`);
    }
  }
});
test('tutamaçsız eski DXF (R12): kapalı katman kapalı, kilitli katman kilitli, renk numarası doğru', () => {
  const txt = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '0', 'ENDSEC', '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '2',
    '0', 'LAYER', '2', 'KILIT', '70', '4', '62', '3', '6', 'CONTINUOUS', '0', 'LAYER', '2', 'KAPALI', '70', '0', '62', '-5', '6', 'CONTINUOUS', '0', 'ENDTAB', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', '0', 'LINE', '8', 'KILIT', '10', '0', '20', '0', '11', '1', '21', '1', '0', 'ENDSEC', '0', 'EOF', ''].join('\n');
  const d = openBuf(Buffer.from(txt), 'r12.dxf'), a = d.layers.get('KILIT'), b = d.layers.get('KAPALI');
  assert.deepEqual([a.off, a.locked, a.color], [false, true, '#00ff00']); assert.deepEqual([b.off, b.locked, b.color], [true, false, '#0000ff']);
});
