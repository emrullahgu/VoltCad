// Entegrasyon: farklı eklenti komutlarının geri al / yinele zinciri tutarlılığı ve dinamik blok × dizi × patlatma × DXF R12
// etkileşimleri (tüm eklentiler main.js'teki gibi birlikte yüklü).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CadDocument, translate } from '../src/document.js';
import { ensureSymbolBlock, ensureDynamicSymbol } from '../src/symbols.js';
import { createRectArray, editRectArray } from '../src/arrays.js';
import { createGroup, removeGroups, liveIds } from '../src/groups.js';
import { makeWipeout } from '../src/wipeout.js';
import { extrudeProfile } from '../src/model3d.js';
import { matchProps } from '../src/matchprop.js';
import { explodeEntity } from '../src/modify.js';
import { trimAt, collectEdges } from '../src/trimmodes.js';
import { writeDxf } from '../src/dxfwriter.js';
import { orderedCandidates } from '../src/perf.js';

const EXT_DIR = new URL('../src/ext/', import.meta.url);
for (const f of fs.readdirSync(EXT_DIR).filter((x) => x.endsWith('.js')).sort()) await import(new URL(f, EXT_DIR));

let ez = true; try { execFileSync('python3', ['-c', 'import ezdxf']); } catch { ez = false; }
let seq = 0; const nid = () => 5e9 + ++seq;

/** Belgenin geri al/yinele ile karşılaştırılabilir durumu: nesneler (sırasıyla), bloklar, gruplar, yazı stilleri, ölçekler */
function snapshot(doc) {
  return JSON.stringify({
    order: doc.order.map((id) => [id, doc.items.get(id).e]),
    blocks: [...doc.blocks.keys()].sort().map((k) => [k, doc.blocks.get(k).entities?.length ?? 0, !!doc.blocks.get(k)._vis]),
    groups: [...doc.groups.values()].map((g) => [g.name, g.selectable, [...g.ids]]),
    styles: [...doc.textStyles.entries()], lts: doc.ltscale,
    prims: doc.order.map((id) => doc.items.get(id).prims.length),
  });
}

test('geri al / yinele zinciri: dizi, ARRAYEDIT, grup, maske, EXTRUDE, özellik eşle, kırp, yazı stili, grup çöz, sil — her adım tam geri döner', () => {
  const doc = new CadDocument();
  ensureSymbolBlock(doc, 'VC_ARMATUR_PANEL'); ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const [lum, dprz, l1, l2, box] = doc.addEntities('başlangıç', [
    { type: 'INSERT', layer: 'E-AYDINLATMA', name: 'VC_ARMATUR_PANEL', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 600, yScale: 600, zScale: 600, rotation: 0 },
    { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_DIN_PRIZ', _state: 'Trifaze', insertionPoint: { x: 5000, y: 0, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0 },
    { type: 'LINE', layer: 'DUVAR', colorIndex: 1, startPoint: { x: -1000, y: 3000 }, endPoint: { x: 9000, y: 3000 } },
    { type: 'LINE', layer: 'DUVAR', colorIndex: 3, startPoint: { x: 4000, y: 2000 }, endPoint: { x: 4000, y: 4000 } },
    { type: 'LWPOLYLINE', layer: 'KOLON', flag: 1, vertices: [{ x: 8000, y: 8000 }, { x: 8400, y: 8000 }, { x: 8400, y: 8400 }, { x: 8000, y: 8400 }] },
  ]);
  doc.undoStack = []; // başlangıç durumu
  const snaps = [snapshot(doc)];
  const step = (fn) => { fn(); snaps.push(snapshot(doc)); };

  let arr;
  step(() => { arr = createRectArray(doc, [lum], { rows: 2, cols: 3, rowSpacing: 1500, colSpacing: 2000, angle: 0 }, { assoc: true, newId: nid }); assert.ok(!arr.error); });
  step(() => { const r = editRectArray(doc, arr.insertId, { rows: 3, cols: 2, rowSpacing: 1200, colSpacing: 2500, angle: Math.PI / 6 }); assert.ok(r.ok, r.error); });
  step(() => { createGroup(doc, { name: 'SALON', ids: [arr.insertId, dprz] }); });
  let wo;
  step(() => { [wo] = doc.addEntities('Wipeout', [makeWipeout([[0, 6000], [2000, 6000], [2000, 7000]], { layer: 'MASKE' })]); });
  step(() => { const it = doc.items.get(box); const r = extrudeProfile(it.e, 3000, { mode: 'mesh', caps: true }); doc.commit('EXTRUDE', [...r.faces.map((f) => ({ id: nid(), before: null, after: f }))]); });
  step(() => { const s = doc.items.get(l1).e, d = doc.items.get(l2); doc.commit('Özellik eşle', [{ id: l2, before: structuredClone(d.e), after: matchProps(s, d.e).e }]); });
  step(() => {
    const it = doc.items.get(l1);
    const res = trimAt(it.e, 8000, 3000, collectEdges(doc, { ids: [l2] }));
    assert.ok(res?.add?.length === 1, 'kırpma: bir parça kalır');
    doc.commit('Kırp', [{ id: l1, before: structuredClone(it.e), after: null }, ...res.add.map((p) => ({ id: nid(), before: null, after: p }))]);
  });
  step(() => { // STYLE (src/ext/textltype.js ile aynı: tablo değişir, kanca ile geri alınır)
    const old = new Map(doc.textStyles), after = new Map(old); after.set('ROMANS', { name: 'ROMANS', font: 'romans.shx', widthFactor: 0.8, obliqueAngle: 0.2, fixedHeight: 0 });
    const set = (m) => { doc.textStyles.clear(); for (const [k, v] of m) doc.textStyles.set(k, { ...v }); };
    set(after); doc.commit('Yazı stilleri', [], { undo: () => set(old), redo: () => set(after) });
  });
  step(() => { doc.transformIds('Taşı', [arr.insertId, dprz, wo], translate(100, 100)); });
  step(() => { assert.equal(removeGroups(doc, ['SALON']), 1); });
  step(() => { doc.deleteIds('Sil', [arr.insertId, wo]); });

  const n = snaps.length - 1;
  assert.equal(doc.undoStack.length, n, 'her işlem tek geri al adımı');
  for (let k = n; k > 0; k--) { assert.equal(snapshot(doc), snaps[k], `geri al öncesi adım ${k}`); assert.ok(doc.undo()); }
  assert.equal(snapshot(doc), snaps[0], 'tümü geri alındı: başlangıç durumu');
  assert.equal(doc.undo(), null);
  for (let k = 1; k <= n; k++) { assert.ok(doc.redo()); assert.equal(snapshot(doc), snaps[k], `yinele adım ${k}`); }
  // grup üyeliği silme → geri al ile geri gelir (aynı kimlik)
  doc.undo(); doc.undo(); // sil ve grup çöz geri alındı
  assert.deepEqual(liveIds(doc, doc.groups.get('SALON')).sort(), [arr.insertId, dprz].sort());
});

test('SİL → geri al: çizim sırası korunur (maske altındaki/üstündeki nesneler yer değiştirmez), tekli ve ≥64 toplu silmede', () => {
  for (const n of [3, 100]) {
    const doc = new CadDocument();
    const ids = doc.addEntities('çizgiler', Array.from({ length: n }, (_, i) => ({ type: 'LINE', layer: '0', startPoint: { x: i, y: 0 }, endPoint: { x: i, y: 10 } })));
    const [wo] = doc.addEntities('maske', [makeWipeout([[0, 0], [5, 0], [5, 5], [0, 5]], { layer: '0' })]);
    const [top] = doc.addEntities('üst', [{ type: 'CIRCLE', layer: '0', center: { x: 2, y: 2 }, radius: 1 }]);
    doc.reorder([ids[0]], 'front'); // DRAWORDER: ilk çizgi en üstte
    const before = [...doc.order];
    const del = [wo, ...ids.filter((_, i) => i % 2 === 0)];
    doc.deleteIds('sil', del);
    doc.undo();
    assert.deepEqual(doc.order, before, `${n} nesne: geri alınan silme sırayı korur`);
    doc.redo(); doc.undo();
    assert.deepEqual(doc.order, before, `${n} nesne: yinele + geri al sonrası da`);
    assert.ok(doc.order.indexOf(wo) < doc.order.indexOf(top), 'maske üstündeki daire hâlâ üstte');
  }
});

test('başarım × düzenleme: düzenleyici/eklenti kimlikli (≥1e9) nesne eklenince yakın görünüm hızlı yolu sürer, sonuç düz döngüyle aynı', () => {
  const doc = new CadDocument();
  const ents = [];
  for (let i = 0; i < 6000; i++) ents.push({ type: 'LINE', layer: '0', startPoint: { x: (i % 100) * 20, y: Math.floor(i / 100) * 20 }, endPoint: { x: (i % 100) * 20 + 10, y: Math.floor(i / 100) * 20 + 5 } });
  doc.load({ layers: [{ name: '0', colorIndex: 7 }], blocks: [], entities: ents, header: { INSUNITS: 4 } }, 'büyük');
  const v = [100, 100, 160, 140];
  const hits = (ids) => ids.filter((id) => { const b = doc.items.get(id)?.bbox; return b && !(b[2] < v[0] || b[0] > v[2] || b[3] < v[1] || b[1] > v[3]); });
  assert.notStrictEqual(orderedCandidates(doc, ...v), doc.order);
  // editor.newId (1e9+) ve arrays varsayılan kimliği (2e9+) gibi seyrek kimlikler; 2^31 üstü de
  doc.commit('düzenleyici', [1e9 + 1, 2e9 + 7, 5e9 + 3].map((id, k) => ({ id, before: null, after: { type: 'CIRCLE', layer: '0', center: { x: 120 + k * 5, y: 120 }, radius: 3 } })));
  doc.reorder([1e9 + 1], 'back');
  const c = orderedCandidates(doc, ...v);
  assert.notStrictEqual(c, doc.order, 'seyrek kimlikte de ızgara yolu kullanılır');
  assert.ok(c.length < doc.order.length / 10);
  assert.deepEqual(hits(c), hits(doc.order), 'çizim sırası ve içerik düz döngüyle aynı');
});

test('PARÇALA: dinamik blok yalnız etkin durumunu, dinamik blok içeren ilişkili dizi durumlu eklemeleri verir', () => {
  const doc = new CadDocument();
  const blk = ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const st = (n) => blk._vis.states.find((s) => s.name === n).idx.filter((i) => blk.entities[i].type !== 'ATTDEF').length;
  const e = { type: 'INSERT', layer: 'E-PRIZ', name: 'VC_DIN_PRIZ', _state: 'Çift', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 };
  assert.equal(explodeEntity(doc, e).length, st('Çift'));
  assert.equal(explodeEntity(doc, { ...e, _state: 'Trifaze' }).length, st('Trifaze'));
  assert.equal(explodeEntity(doc, { ...e, _state: 'yok' }).length, st('Topraklı'), 'bilinmeyen durumda ilk durum (çizimle aynı)');
  // sembol + etiket dizisi (VC_ARRAY_n bloğu) → patlat: öğeler durumlu dinamik eklemeler olarak kalır
  const src = doc.addEntities('k', [e, { type: 'LINE', layer: 'E-PRIZ', startPoint: { x: 0, y: -300 }, endPoint: { x: 200, y: -300 } }]);
  const r = createRectArray(doc, src, { rows: 1, cols: 3, rowSpacing: 0, colSpacing: 500, angle: 0 }, { assoc: true, newId: nid });
  const parts = explodeEntity(doc, doc.items.get(r.insertId).e);
  assert.equal(parts.length, 6);
  const insParts = parts.filter((x) => x.type === 'INSERT');
  assert.equal(insParts.length, 3);
  assert.ok(insParts.every((x) => x.name === 'VC_DIN_PRIZ' && x._state === 'Çift'));
  // ve patlatılan her durumlu ekleme yalnız kendi durumunu verir
  assert.equal(explodeEntity(doc, insParts[0]).length, st('Çift'));
});

test('DXF R12: ilişkili dizideki dinamik blok duruma özel statik bloğa yazılır (ezdxf 0 hata)', { skip: !ez && 'ezdxf yok' }, () => {
  const doc = new CadDocument();
  ensureDynamicSymbol(doc, 'VC_DIN_PRIZ');
  const src = doc.addEntities('k', [{ type: 'INSERT', layer: 'E-PRIZ', name: 'VC_DIN_PRIZ', _state: 'Etanj', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 200, yScale: 200, zScale: 200, rotation: 0 },
    { type: 'TEXT', layer: 'E-PRIZ', text: 'P', startPoint: { x: 0, y: 300 }, textHeight: 80, rotation: 0 }]);
  createRectArray(doc, src, { rows: 2, cols: 2, rowSpacing: 500, colSpacing: 500, angle: 0 }, { assoc: true, newId: nid });
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vc-integ-r12-')), 'r12.dxf');
  fs.writeFileSync(f, writeDxf(doc), 'latin1');
  const r = JSON.parse(execFileSync('python3', ['-c', `import ezdxf, sys, json
from ezdxf import recover
d, a = recover.readfile(sys.argv[1])
print(json.dumps({"errors": [str(x.message) for x in a.errors], "blocks": {b.name: [x.dxf.name for x in b.query('INSERT')] for b in d.blocks if b.name.upper().startswith('VC_ARRAY')}, "names": [b.name for b in d.blocks]}))`, f]).toString());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(Object.values(r.blocks), [['VC_DIN_PRIZ_Etanj']]);
  assert.ok(!r.names.includes('VC_DIN_PRIZ'), 'tüm durumları taşıyan görünürlük bloğu yazılmaz');
});
