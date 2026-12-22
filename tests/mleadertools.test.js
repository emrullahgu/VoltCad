// MLEADERALIGN / MLEADERCOLLECT (Ü3.8) — src/mleadertools.js (saf), src/ext/mleadertools.js (komut durum makineleri), DXF / ezdxf
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { setHost } from '../src/ext-api.js';
import { explodeEntity } from '../src/modify.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import '../src/ext/annot.js';
import { buildMLeader, contentPoint, ensureBalloonBlock, BUILTIN_STYLES, leaderPolylines } from '../src/mleader.js';
import { alignTargets, alignMLeaders, lastSegment, collectLayout, collectMLeaders, blockExtent, nextCollectName, COLLECT_PREFIX } from '../src/mleadertools.js';
import { mleaderAlignTool, mleaderCollectTool, collectAt } from '../src/ext/mleadertools.js';
import { ezdxfPython, tmpFile } from './_env.js';

const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;
const props = { layer: '0', colorIndex: 256 };
const mt = (tip, landing, text = 'A') => buildMLeader({ leaders: [[tip]], landing, text, style: { h: 2 }, props });
const balloon = (tip, landing, d = '1') => buildMLeader({ leaders: [[tip]], landing, attrs: { DEVRE: d, KESIT: '3x2,5' }, style: BUILTIN_STYLES.DEVREBALON, styleName: 'DEVREBALON', h0: 2, props });

test('alignTargets: hizala (dik izdüşüm), dağıt (eşit), aralık (başvurudan)', () => {
  const ents = [mt([0, 0], [10, 10]), mt([0, -20], [14, -10]), mt([0, -40], [7, -30])];
  const c = ents.map(contentPoint);
  const a = alignTargets(ents, { ref: c[0], angle: -Math.PI / 2 });
  for (const p of a) assert.ok(near(p[0], c[0][0]), 'düşey doğruda aynı x');
  assert.ok(near(a[1][1], c[1][1]) && near(a[2][1], c[2][1]), 'izdüşüm: y korunur');
  const d = alignTargets(ents, { mode: 'distribute', p1: [50, 0], p2: [50, -60] });
  assert.deepEqual(d.map((p) => p[1]), [0, -30, -60]);
  const s = alignTargets(ents, { mode: 'spacing', refIndex: 0, angle: -Math.PI / 2, spacing: 5 });
  assert.ok(near(s[0][1], c[0][1]) && near(s[1][1], c[0][1] - 5) && near(s[2][1], c[0][1] - 10));
});

test('alignMLeaders: ok uçları yerinde, içerik hizalanır; paralel kipinde son parça yönü', () => {
  const ents = [mt([0, 0], [10, 10]), mt([0, -20], [14, -10]), mt([3, -40], [7, -30])];
  const tips = ents.map((e) => e.leaderSections[0].leaderLines[0].vertices[0]).map((v) => [v.x, v.y]);
  const ref = contentPoint(ents[0]);
  const ch = alignMLeaders(ents, { ref, angle: Math.PI / 2 });
  assert.deepEqual(ch, [1, 2]);
  for (const e of ents) assert.ok(near(contentPoint(e)[0], ref[0]));
  ents.forEach((e, i) => { const v = e.leaderSections[0].leaderLines[0].vertices[0]; assert.deepEqual([v.x, v.y], tips[i]); });
  const p = [mt([0, 0], [10, 10]), mt([0, -20], [5, -18]), mt([0, -40], [0, -30])];
  alignMLeaders(p, { mode: 'parallel', refIndex: 0 });
  for (const e of p.slice(1)) {
    const [a, b] = lastSegment(e);
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    assert.ok(near(ang, Math.PI / 4, 1e-9), 'başvuruya paralel');
  }
  const L = Math.hypot(5, 2), [a2, b2] = lastSegment(p[1]);
  assert.ok(near(Math.hypot(b2[0] - a2[0], b2[1] - a2[1]), L), 'uzunluk korunur');
});

test('collectLayout: yatay, düşey, sarmalı', () => {
  const sz = [{ w: 2, h: 2 }, { w: 2, h: 2 }, { w: 4, h: 2 }, { w: 2, h: 2 }];
  assert.deepEqual(collectLayout(sz, { mode: 'horizontal' }), [[0, 0], [2, 0], [5, 0], [8, 0]]);
  assert.deepEqual(collectLayout(sz, { mode: 'horizontal', dir: -1 }).map((p) => p[0]), [0, -2, -5, -8]);
  assert.deepEqual(collectLayout(sz, { mode: 'vertical' }), [[0, 0], [0, -2], [0, -4], [0, -6]]);
  const w = collectLayout(sz, { mode: 'wrap', wrap: 4.5 });
  assert.deepEqual(w, [[0, 0], [2, 0], [0, -2], [0, -4]]);
  assert.deepEqual(blockExtent({ entities: [{ type: 'CIRCLE', center: { x: 0, y: 0 }, radius: 1 }] }), { w: 2, h: 2, cx: 0, cy: 0 });
});

test('collectMLeaders: yazı içerikli birleşir; karışık / tek / yerel olmayan reddedilir', () => {
  const a = mt([0, 0], [10, 10], 'L1'), b = mt([0, -5], [10, 5], 'L2');
  const r = collectMLeaders([a, b], { mode: 'vertical' });
  assert.equal(r.entity.textContent, 'L1\\PL2');
  assert.equal(r.entity.leaderSections[0].leaderLines.length, 1, 'ilk seçilenin kılavuzu');
  const k = collectMLeaders([a, b], { mode: 'horizontal', keepLeaders: true });
  assert.equal(k.entity.textContent, 'L1 L2');
  assert.equal(k.entity.leaderSections[0].leaderLines.length, 2, 'tüm kılavuzlar');
  assert.ok(collectMLeaders([a, b], { mode: 'wrap', wrap: 30 }).entity.textWidth === 30);
  assert.equal(collectMLeaders([a]).error, 'count');
  assert.equal(collectMLeaders([a, balloon([0, 0], [10, 10])]).error, 'mixed');
  assert.equal(collectMLeaders([a, { ...b, _ml: undefined }]).error, 'native');
});

test('collectMLeaders: devre balonları tek MLEADER + VC_MLCOLLECT bloğu (konum, ölçek, öznitelik)', () => {
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const a = balloon([0, 0], [10, 10], 'C1'), b = balloon([0, -8], [10, 2], 'C2'), c = balloon([0, -16], [10, -6], 'C3');
  const name = nextCollectName(doc.blocks);
  assert.equal(name, `${COLLECT_PREFIX}1`);
  const r = collectMLeaders([a, b, c], { mode: 'horizontal', blocks: doc.blocks, blockName: name });
  assert.ok(r.blockDef && r.blockDef.entities.length === 3);
  const R = a._ml.ins.xScale;
  const xs = r.blockDef.entities.map((e) => e.insertionPoint.x * R);
  assert.ok(near(xs[1] - xs[0], 2 * R) && near(xs[2] - xs[1], 2 * R), 'balonlar yan yana (çap aralıkla)');
  assert.equal(r.blockDef.entities[1].attribs.find((x) => x.tag === 'DEVRE').text, 'C2');
  assert.equal(r.entity._ml.block, name);
  assert.equal(r.entity._ml.ins.name, name);
  assert.ok(near(r.entity._ml.ins.xScale, R));
  assert.deepEqual(r.entity._ml.collected.map((x) => x.attrs.DEVRE), ['C1', 'C2', 'C3']);
  doc.blocks.set(name, r.blockDef);
  assert.equal(nextCollectName(doc.blocks), `${COLLECT_PREFIX}2`);
});

// ---------------------------------------------------------------- komutlar
function fakeEd(doc) {
  const msgs = [];
  const ed = {
    doc, sel: new Set(), prompt: '', finished: null, app: { message: (m) => msgs.push(m) }, tol: () => 3,
    setPrompt(p) { ed.prompt = p; }, finishTool(m) { ed.finished = m ?? ''; }, selectionChanged() {},
    hitTest(x, y, tol, filter) {
      let best = null, bd = tol;
      for (const [id, it] of doc.items) {
        if (filter && !filter(it)) continue;
        const c = contentPoint(it.e) || [Infinity, Infinity];
        const L = it.e.leaderSections?.[0]?.lastLeaderLinePoint;
        for (const q of [c, L ? [L.x, L.y] : null]) if (q) { const d = Math.hypot(q[0] - x, q[1] - y); if (d < bd) { bd = d; best = id; } }
      }
      return best;
    },
  };
  return { ed, msgs };
}

test('MLEADERALIGN aracı: başvuru seç, yön → tek geri alma adımı; seçenekler Dağıt / Aralık / Paralel', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('m', [mt([0, 0], [10, 10]), mt([0, -20], [14, -10]), mt([0, -40], [7, -30])]);
  const { ed } = fakeEd(doc);
  setHost({ app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; } });
  ed.sel = new Set(ids);
  let tv = mleaderAlignTool(ed);
  const L0 = doc.items.get(ids[0]).e.leaderSections[0].lastLeaderLinePoint;
  tv.onPoint([L0.x, L0.y]);
  const ref = contentPoint(doc.items.get(ids[0]).e);
  tv.onPoint([ref[0], ref[1] - 50]);
  assert.match(ed.finished, /2 MLEADER/);
  for (const id of ids) assert.ok(near(contentPoint(doc.items.get(id).e)[0], ref[0]));
  doc.undo();
  assert.ok(!near(contentPoint(doc.items.get(ids[1]).e)[0], ref[0]), 'tek adımda geri alınır');
  tv = mleaderAlignTool(ed);
  tv.onValue('O'); tv.onValue('D'); tv.onPoint([100, 0]); tv.onPoint([100, -60]);
  const ys = ids.map((id) => contentPoint(doc.items.get(id).e)).sort((a, b) => b[1] - a[1]).map((p) => p[1]);
  assert.ok(near(ys[0] - ys[1], 30) && near(ys[1] - ys[2], 30));
  tv = mleaderAlignTool(ed);
  tv.onValue('o'); tv.onValue('p');
  const Lp = doc.items.get(ids[2]).e.leaderSections[0].lastLeaderLinePoint;
  tv.onPoint([Lp.x, Lp.y]);
  assert.ok(ed.finished != null);
  ed.sel = new Set([ids[0]]);
  ed.finished = null;
  tv = mleaderAlignTool(ed);
  assert.match(tv.prompt, /En az iki/);
});

test('MLEADERCOLLECT aracı ve collectAt: ilk MLEADER kalır, diğerleri silinir, içerik tıklanan noktada; patlatma', () => {
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const ids = doc.addEntities('b', [balloon([0, 0], [10, 10], 'C1'), balloon([0, -8], [10, 2], 'C2')]);
  const { ed } = fakeEd(doc);
  setHost({ app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; } });
  ed.sel = new Set(ids);
  const tv = mleaderCollectTool(ed);
  assert.equal(tv.onValue('V'), true);
  tv.onPoint([40, 20]);
  assert.match(ed.finished, /2 MLEADER/);
  assert.equal(doc.items.size, 1);
  const e = doc.items.get(ids[0]).e;
  assert.ok(e._ml.block.startsWith(COLLECT_PREFIX));
  assert.ok(doc.blocks.has(e._ml.block));
  const c = contentPoint(e);
  assert.ok(near(c[0], 40) && near(c[1], 20), 'içerik tıklanan noktada');
  const tip = e.leaderSections[0].leaderLines[0].vertices[0];
  assert.deepEqual([tip.x, tip.y], [0, 0], 'ok ucu yerinde');
  const ex = explodeEntity(doc, e) || [];
  assert.ok(ex.some((x) => x.type === 'INSERT' && x.name === e._ml.block), 'patlatma: toplama bloğu eklemesi');
  assert.ok(leaderPolylines(e).length === 1);
  doc.undo();
  assert.equal(doc.items.size, 2, 'tek adımda geri alınır');
  // yazı + karışık seçim reddi
  const id3 = doc.addEntities('t', [mt([0, 0], [5, 5], 'X')])[0];
  ed.sel = new Set([ids[0], id3]);
  const bad = mleaderCollectTool(ed);
  assert.match(bad.prompt, /hepsi yazı/);
  // collectAt yazı kipinde
  const [t1, t2] = doc.addEntities('t', [mt([0, 0], [5, 5], 'A1'), mt([0, -4], [5, 1], 'A2')]);
  const r = collectAt(ed, [t1, t2], [t1, t2].map((id) => doc.items.get(id).e), { mode: 'horizontal', keep: true });
  assert.equal(r.entity.textContent, 'A1 A2');
  assert.equal(doc.items.get(t2), undefined);
  assert.equal(doc.items.get(t1).e.leaderSections[0].leaderLines.length, 2);
});

const EZPY = ezdxfPython();
test('DXF: toplanmış balon MLEADER + ölçü stilleri ezdxf ile 0 hata', { skip: !EZPY && 'ezdxf yok' }, async () => {
  const { dsState, createStyle } = await import('../src/dimstyle.js');
  await import('../src/ext/dimstyle.js');
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const ents = [balloon([0, 0], [10, 10], 'C1'), balloon([0, -8], [10, 2], 'C2')];
  const r = collectMLeaders(ents, { blocks: doc.blocks, blockName: nextCollectName(doc.blocks) });
  doc.blocks.set(r.blockDef.name, r.blockDef);
  doc.addEntities('m', [r.entity, mt([0, 30], [10, 40], 'NOT')]);
  const s = dsState(doc);
  createStyle(s.tbl, 'Elektrik'); s.tbl.Elektrik.DIMTXT = 3; s.tbl.Standard.DIMTXT = 2;
  const f = tmpFile('vc_mlcollect.dxf');
  fs.writeFileSync(f, writeDxf2004(doc));
  const out = JSON.parse(execFileSync(EZPY, ['-c', `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
print(json.dumps({"err":[x.message for x in a.errors],"ds":[x.dxf.name for x in d.dimstyles],"blk":[b.name for b in d.blocks if b.name.startswith("VC_MLCOLLECT")]}))`, f]).toString());
  assert.deepEqual(out.err, []);
  assert.ok(out.ds.includes('Elektrik') && out.ds.filter((n) => n === 'Standard').length === 1, out.ds.join(','));
  assert.deepEqual(out.blk, [r.blockDef.name]);
});

test('DXF gidiş-dönüş (libredwg-web): toplanmış MLEADER ve VC_MLCOLLECT bloğu (iç içe öznitelikli eklemeler) geri okunur', async () => {
  const { fileURLToPath } = await import('node:url');
  const { afterLoad } = await import('../src/ext/annot.js');
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const r = collectMLeaders([balloon([0, 0], [10, 10], 'C1'), balloon([0, -8], [10, 2], 'C2')], { blocks: doc.blocks, blockName: nextCollectName(doc.blocks) });
  doc.blocks.set(r.blockDef.name, r.blockDef);
  doc.addEntities('m', [r.entity]);
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(writeDxf2004(doc));
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const b = db.tables.BLOCK_RECORD.entries.find((x) => x.name === r.blockDef.name);
  assert.ok(b, 'toplama bloğu yazıldı');
  assert.deepEqual(b.entities.map((e) => [e.type, e.name, e.attribs?.length]), [['INSERT', 'VC_DEVREBALON', 2], ['INSERT', 'VC_DEVREBALON', 2]]);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  afterLoad(d2);
  const e = [...d2.items.values()][0].e;
  assert.equal(e.type, 'MULTILEADER');
  assert.equal(e._ml.block, r.blockDef.name);
  assert.ok(d2.blocks.has(e._ml.block));
});
