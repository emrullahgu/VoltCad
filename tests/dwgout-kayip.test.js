// DWGOUT (R2000): bırakılan MTEXT arka planı raporda sayılır; kapalı + kesintisiz çizgi tipli çoklu çizgi iki yazıcıda da korunur, öz denetim farkı görür.
// DXF 2018 öznitelik konum kilidi: 280 iki kez geçer (sürüm, kilit).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument } from '../src/document.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { compareInventories } from '../src/dwg/selfcheck.js';
import { updateAttdef } from '../src/block/core.js';

const env = await createEnv();
const P = (x, y) => ({ x, y, z: 0 });
const mk = (...e) => { const d = new CadDocument(); d.addEntities('x', e.map((q) => ({ layer: '0', colorIndex: 256, ...q }))); return d; };
const opt = async (backend) => ({ lib: env.lib, backend, dwgType: 0, fork: backend === 'wasm' ? await env.newFork() : null });
const BACK = env.hasFork ? ['js', 'wasm'] : ['js'];

test('MTEXT arka planı bırakılınca rapor sayısıyla söyler; yoksa not yok', async () => {
  const M = (o) => ({ type: 'MTEXT', insertionPoint: P(0, 0), textHeight: 2, rectWidth: 20, text: 'abc', styleName: 'Standard', ...o });
  for (const b of BACK) {
    const run = async (d) => { const lost = {}, t = writeDxf2004(d, { ...DWG_DXF_OPTS, lost }); return writeDwgFromDxf(t, { ...(await opt(b)), lost }); };
    const r = await run(mk(M({ backgroundFill: 1, backgroundFillColor: 1, fillBoxScale: 1.5 }), M({ backgroundFill: 2 }), M({})));
    assert.equal(r.notes.filter((n) => /^2 MTEXT'in arka planı/.test(n)).length, 1, b + JSON.stringify(r.notes));
    assert.ok(!(await run(mk(M({})))).notes.some((n) => /arka planı/.test(n)));
  }
});

test('LWPOLYLINE 1 / 128 / 129, genişlikli ve genişliksiz: bayrak korunur, öz denetim geçer', async () => {
  const v = (w) => [P(0, 0), P(50, 0), P(50, 50)].map((p) => ({ ...p, ...(w ? { startWidth: 1, endWidth: 2 } : {}) }));
  const F = [0, 1, 128, 129];
  for (const b of BACK) {
    const r = writeDwgFromDxf(writeDxf2004(mk(...[0, 1].flatMap((w) => F.map((flag) => ({ type: 'LWPOLYLINE', flag, vertices: v(w) })))), DWG_DXF_OPTS), await opt(b));
    assert.deepEqual([...openDocument(env, 'k.dwg', r.bytes).doc.items.values()].map((i) => i.e.flag & 129), [...F, ...F], b);
    assert.ok(r.check.ok, r.check.errors.join());
  }
  const inv = (f) => ({ types: { LWPOLYLINE: 1 }, handles: new Map([['A1', 'LWPOLYLINE']]), layers: new Set(['0']), blocks: new Set(), unsupported: {}, plines: new Map([['A1', f]]) });
  assert.ok(compareInventories(inv(129), inv(129)).ok);
  assert.match(compareInventories(inv(129), inv(1)).errors.join(), /1 çoklu çizginin .*A1/);
});

test('ATTDEF / ATTRIB konum kilidi DXF 2007, 2010 ve 2018\'de korunur; açılan kilit kaldırılabilir', () => {
  const T = { tag: 'A', prompt: 'p', flags: 0, text: { text: 'x', startPoint: P(0, 0), textHeight: 2, styleName: 'Standard' } };
  for (const version of ['AC1021', 'AC1024', 'AC1032']) for (const lock of [true, false]) {
    const d = mk({ type: 'ATTDEF', ...T, ...(lock ? { lockPosition: true } : {}) }), L = lock ? { lockPosition: true } : {};
    d.blocks.set('B', { name: 'B', basePoint: P(0, 0), entities: [{ type: 'ATTDEF', layer: '0', colorIndex: 256, ...T, ...L }] });
    d.addEntities('x', [{ type: 'INSERT', layer: '0', colorIndex: 256, name: 'B', insertionPoint: P(5, 5), xScale: 1, yScale: 1, zScale: 1, rotation: 0, attribs: [{ type: 'ATTRIB', layer: '0', colorIndex: 256, ...T, ...L }] }]);
    const n = openDocument(env, 'k.dxf', new TextEncoder().encode(writeDxf2004(d, { version }))).doc, [a, ins] = [...n.items.values()].map((i) => i.e);
    const un = updateAttdef(n.blocks.get('B'), 'A', { lockPosition: false }).entities[0]; assert.ok(!un.lockPosition && !un.lockPositionFlag);
    assert.deepEqual([a, ins.attribs[0], n.blocks.get('B').entities[0]].map((e) => !!e.lockPosition), [lock, lock, lock], version);
  }
});
