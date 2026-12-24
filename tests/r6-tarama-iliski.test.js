// r6: AutoCAD ilişkili taraması (DXF 71 / 97 / 330) — okuma, ilk değişiklikte VoltCAD ilişkisine geçme, DXF ve DWG yazımı
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import '../src/ext/hatch2.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { lastPatchReport } from '../src/dxf/patchwriter.js';
import { CadDocument, transformEntity, translate } from '../src/document.js';
import { parseDrawing } from '../src/parsecore.js';
import { findRegionAt, ringPath, makeAssoc } from '../src/hatchassoc.js';
import { deriveAssoc } from '../src/hatchsource.js';
import { hatchNetArea } from '../src/hatchgeom.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { dxfToDwgR2000 } from '../src/dwg/r2000.js';

const near = (a, b, rel = 1e-9) => assert.ok(Math.abs(a - b) <= rel * Math.max(1, Math.abs(b)), `${a} ≠ ${b}`);
const L = (a, b, c, d) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a, y: b }, endPoint: { x: c, y: d } });
const C = (x, y, r) => ({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x, y }, radius: r });
const PI = Math.PI;
let lib;
before(async () => { lib = await LibreDwg.create(); });
const load = (name, bytes) => { const u = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : new Uint8Array(bytes); const db = parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)); const d = new CadDocument(); d.load(db, name); return d; };
const hatches = (d) => [...d.items.values()].filter((it) => it.e.type === 'HATCH');
const idOf = (d, f) => [...d.items.values()].find((it) => f(it.e)).id;
const moved = (e, dx, dy) => { const x = structuredClone(e); transformEntity(x, translate(dx, dy)); return x; };
const move = (d, ids, dx, dy) => d.commit('taşı', ids.map((id) => { const e = d.items.get(id).e; return { id, before: structuredClone(e), after: moved(e, dx, dy) }; }));

/** VoltCAD XDATA'sı ve kimlikleri olmayan (AutoCAD'in yazacağı gibi) DXF */
const strip = (txt) => { const l = txt.split(/\r?\n/), out = []; let x = false; for (let i = 0; i + 1 < l.length; i += 2) { const c = +l[i]; if (c === 0) x = false; if (c === 1001) x = true; if (!x) out.push(l[i], l[i + 1]); } return out.join('\n') + '\n'; };
function room(extra = [], seed = [10, 40]) {
  const d = new CadDocument();
  d.addEntities('x', [L(0, 0, 100, 0), L(100, 0, 100, 50), L(100, 50, 0, 50), L(0, 50, 0, 0), C(50, 25, 10), ...extra]);
  const r = findRegionAt(d, seed[0], seed[1], { nested: true });
  const h = { type: 'HATCH', layer: '0', colorIndex: 256, patternName: 'SOLID', solidFill: 1, hatchStyle: 0, boundaryPaths: [r.outer, ...r.islands].map(ringPath), associativity: 1 };
  h._hassoc = makeAssoc(d, { regions: [{ ...r, seed }] });
  d.addEntities('h', [h]);
  return d;
}

test('yazım: 71 = 1, yol başına kaynak nesneler ve sınır nesnelerinde reaktör; okuma aynı kümeleri verir', () => {
  const d = room(), txt = writeDxf2004(d);
  const h0 = hatches(d)[0].e, by = (t) => [...d.items.values()].filter((i) => i.e.type === t).map((i) => i.e.handle).sort();
  assert.equal((txt.match(/\{ACAD_REACTORS\r?\n330\r?\n/g) || []).length >= 5, true);
  const e = hatches(load('a.dxf', strip(txt)))[0].e;
  assert.equal(e.associativity, 1);
  assert.deepEqual([...e._hsrc[0]].sort(), by('LINE'));
  assert.deepEqual(e._hsrc[1], by('CIRCLE'));
  near(hatchNetArea(e), hatchNetArea(h0));
});

test('AutoCAD taraması: sınır taşınınca güncellenir, geri alınca dosyadaki hâline döner', () => {
  const d = load('a.dxf', strip(writeDxf2004(room())));
  const it = () => hatches(d)[0], A0 = 5000 - PI * 100;
  near(hatchNetArea(it().e), A0);
  const src = structuredClone(it().e._hsrc);
  // sağ duvar 20 uzar: üç çizgi birlikte düzenlenir
  const ch = [...d.items.values()].filter((x) => x.e.type === 'LINE').map((x) => { const f = (p) => ({ ...p, x: p.x > 99 ? 120 : p.x }); return { id: x.id, before: structuredClone(x.e), after: { ...structuredClone(x.e), startPoint: f(x.e.startPoint), endPoint: f(x.e.endPoint) } }; });
  d.commit('uzat', ch);
  near(hatchNetArea(it().e), 6000 - PI * 100);
  assert.ok(it().e._hassoc && !it().e._hsrc);
  move(d, [idOf(d, (e) => e.type === 'CIRCLE')], 10, 5);
  near(hatchNetArea(it().e), 6000 - PI * 100);
  d.undo(); d.undo();
  near(hatchNetArea(it().e), A0);
  assert.deepEqual(it().e._hsrc, src);
  assert.equal(it().e._hassoc, undefined);
  d.redo();
  near(hatchNetArea(it().e), 6000 - PI * 100);
});

test('renk değişikliği dosya taramasına dokunmaz; yalnız tarama taşınınca ve sınır silinince ilişki kalkar; kopya kendi sınırına bağlanır', () => {
  const src = strip(writeDxf2004(room()));
  let d = load('a.dxf', src), h = hatches(d)[0];
  const e0 = JSON.stringify(h.e), l0 = [...d.items.values()].find((x) => x.e.type === 'LINE');
  d.commit('renk', [{ id: l0.id, before: structuredClone(l0.e), after: { ...structuredClone(l0.e), colorIndex: 1 } }]);
  assert.equal(JSON.stringify(hatches(d)[0].e), e0);
  move(d, [h.id], 5, 0);
  assert.equal(hatches(d)[0].e._hsrc, undefined);
  assert.equal(hatches(d)[0].e._hassoc, undefined);
  d = load('a.dxf', src); h = hatches(d)[0];
  d.commit('sil', [{ id: idOf(d, (e) => e.type === 'LINE'), before: structuredClone([...d.items.values()].find((x) => x.e.type === 'LINE').e), after: null }]);
  assert.equal(hatches(d)[0].e.associativity, 0);
  assert.equal(hatches(d)[0].e._hsrc, undefined);
  // hepsi birlikte taşınır: ilişki sürer
  d = load('a.dxf', src);
  move(d, [...d.items.keys()], 300, 7);
  near(hatchNetArea(hatches(d)[0].e), 5000 - PI * 100);
  move(d, [idOf(d, (e) => e.type === 'CIRCLE')], 5, 0);
  assert.ok(hatches(d)[0].e._hassoc);
  near(hatchNetArea(hatches(d)[0].e), 5000 - PI * 100);
});

test('AutoCAD\'de bir ada çıkarılmışsa yalnız kaynak nesneler kullanılır; kaynaklar alanı aynen vermiyorsa ilişki kurulmaz', () => {
  const d = room([C(80, 25, 5)]);
  const h = hatches(d)[0];
  // ikinci daire taramadan çıkarılmış: kaynak yalnız ilk daireyi sayar
  const e = structuredClone(h.e);
  const all = e.boundaryPaths, lines = [...d.items.values()].filter((x) => x.e.type === 'LINE').map((x) => x.e.handle);
  const c = [...d.items.values()].find((x) => x.e.type === 'CIRCLE' && x.e.radius === 10).e.handle;
  const keep = all.filter((p) => Math.abs(hatchNetArea({ ...e, boundaryPaths: [p] }) - PI * 25) > 1);
  assert.equal(keep.length, 2);
  delete e._hassoc; e.boundaryPaths = keep; e._hsrc = [lines, [c]];
  const x = deriveAssoc(d, { id: h.id, e });
  near(hatchNetArea(x), hatchNetArea(e));
  assert.equal(x._hassoc.b.length, lines.length + 1, 'çıkarılan ada kaynak değil');
  // kaynak listesi yanlış daireyi gösteriyor: alan tutmaz
  const c2 = [...d.items.values()].find((q) => q.e.type === 'CIRCLE' && q.e.radius === 5).e.handle;
  assert.equal(deriveAssoc(d, { id: h.id, e: { ...structuredClone(e), _hsrc: [lines, [c2]] } }), null);
});

test('örnek dosya (DXF ve DWG): ilişki okunur; sınır nesnesi taşınınca tarama onunla gider', () => {
  for (const f of ['example_2000.dxf', 'example_2000.dwg', 'example_2018.dwg']) {
    const d = load(f, fs.readFileSync(new URL('../samples/' + f, import.meta.url)));
    const h = hatches(d)[0];
    assert.deepEqual(h.e._hsrc, [['8E']], f);
    const A = hatchNetArea(h.e), b0 = h.bbox.slice(), id = idOf(d, (e) => e.handle === '8E');
    move(d, [id], 12, -7);
    const h1 = hatches(d)[0];
    assert.ok(h1.e._hassoc, f);
    near(hatchNetArea(h1.e), A, 1e-6);
    near(h1.bbox[0], b0[0] + 12, 1e-6); near(h1.bbox[1], b0[1] - 7, 1e-6);
  }
});

test('DWG R2000 yazımı: ilişki ve sınır tutamaçları okunur', () => {
  const { bytes } = dxfToDwgR2000(writeDxf2004(room()));
  const d = load('a.dwg', bytes), e = hatches(d)[0].e;
  assert.equal(e._hsrc?.length, 2);
  assert.equal(e._hsrc[0].length, 4);
  move(d, [idOf(d, (x) => x.type === 'CIRCLE')], 20, 0);
  assert.ok(hatches(d)[0].e._hassoc);
});

test('kaynak DXF yaması: dokunulmayan taramanın kaydı aynen kalır; sınırı değişen taramanın kaydı yine 330 ile yazılır', async () => {
  const env = await createEnv(), buf = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url));
  const recOf = (txt) => { const l = txt.split(/\r?\n/); let out = null, cur = null; for (let i = 0; i + 1 < l.length; i += 2) { const c = +l[i]; if (c === 0) { if (cur?.[0][1] === 'HATCH') out = cur; cur = []; } cur?.push([c, l[i + 1].trim()]); } return out; };
  const open = async () => (await openDocument(env, 'example_2000.dxf', new Uint8Array(buf))).doc;
  const r0 = recOf(buf.toString('latin1'));
  let d = await open();
  assert.deepEqual(recOf(writeDxf2004(d)), r0);
  assert.equal(lastPatchReport.mode, 'patch');
  move(d, [idOf(d, (e) => e.handle === '8E')], 12, -7);
  const txt = writeDxf2004(d), r1 = recOf(txt);
  assert.equal(lastPatchReport.mode, 'patch');
  assert.equal(r1.find((p) => p[0] === 71)[1], '1');
  const k = r1.findIndex((p) => p[0] === 97);
  assert.deepEqual(r1.slice(k, k + 2), [[97, '1'], [330, '8E']]);
  d = load('b.dxf', txt);
  assert.deepEqual(hatches(d)[0].e._hsrc, [['8E']]);
});
