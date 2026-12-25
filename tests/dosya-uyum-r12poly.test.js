// Dosya uyumu: R12 DXF'in 3B çizgi / ağ / çok yüzlü ağları düzleşmez (src/dxf/r12poly.js); tam yazımda başlık değişkenleri ve $DIM…
// kaynaktaki gibi kalır (src/dxf/headerkeep.js); aç → taşı → kaydet turlarında eski *D blokları birikmez (src/dxf/patchdims.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { dsState } from '../src/dimstyle.js';
import { polyMeshFromRaw } from '../src/acis/polymesh.js';
import { r12Report } from '../src/savefmt.js';
import { audit } from './fixtures/uyum3.mjs';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import { saveReport } from '../src/lossreport.js';
import { openGuardMessages } from '../src/ext/openguard.js';

const env = await createEnv();
const open = (t, n = 'k.dxf') => openDocument(env, n, typeof t === 'string' ? new TextEncoder().encode(t) : t).doc;
const file = (f) => fs.readFileSync(new URL('../samples/' + f, import.meta.url));
const all = (d) => [...d.items.values()].map((i) => i.e);
const L = (...a) => a.join('\r\n') + '\r\n';

function r12({ handles = true } = {}) {
  let h = 0x20;
  const H = () => (handles ? ['5', (h++).toString(16).toUpperCase()] : []);
  const v = (x, y, z, f, ...o) => ['0', 'VERTEX', ...H(), '8', 'KOT', '10', x, '20', y, '30', z, '70', f, ...o];
  const poly = (o, ...vs) => ['0', 'POLYLINE', ...H(), '8', 'KOT', '66', 1, '10', 0, '20', 0, ...o, ...vs.flat(), '0', 'SEQEND', ...H(), '8', 'KOT'];
  const set = () => [
    ...poly(['30', 0, '70', 8], v(0, 0, 1, 32), v(10, 0, 2, 32), v(10, 10, 3, 32)),
    ...poly(['30', 5, '70', 0], v(0, 0, 5, 0), v(10, 0, 5, 0)),
    ...poly(['30', 0, '70', 16, '71', 2, '72', 2], v(0, 0, 1, 64), v(10, 0, 2, 64), v(0, 10, 3, 64), v(10, 10, 4, 64)),
    ...poly(['30', 0, '70', 64, '71', 3, '72', 1], v(0, 0, 5, 192), v(10, 0, 6, 192), v(0, 10, 7, 192), v(0, 0, 0, 128, '71', 1, '72', 2, '73', 3)),
  ];
  return L('0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$LIMMIN', '10', 5, '20', 6, '9', '$LIMMAX', '10', 1000, '20', 700, '0', 'ENDSEC',
    '0', 'SECTION', '2', 'BLOCKS', '0', 'BLOCK', ...H(), '8', '0', '2', 'AGLAR', '70', 0, '10', 0, '20', 0, '30', 0, '3', 'AGLAR', ...set(), '0', 'ENDBLK', ...H(), '8', '0', '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES', ...set(), '0', 'INSERT', ...H(), '8', '0', '2', 'AGLAR', '10', 50, '20', 0, '30', 0, '0', 'ENDSEC', '0', 'EOF');
}
/* $HANDSEED bilerek yok: LibreDWG blok başlığına varlık tutamacı veriyordu */
/** Çizgilerin 3B noktaları + ağların üçgen köşeleri, türe göre sıralı */
const shape = (list, dx = 0) => {
  const pts = (a) => a.map((v) => v.map((x) => +x.toFixed(6)));
  const o = { p3: [], p2: [], mesh: [] };
  for (const e of list) {
    if (e.type === 'POLYLINE3D') o.p3.push(pts(e.vertices.map((v) => [v.x - dx, v.y, v.z])));
    else if (e.type === 'POLYLINE2D' || e.type === 'LWPOLYLINE') o.p2.push([e.elevation, pts(e.vertices.map((v) => [v.x - dx, v.y]))]);
    else if (e.type === 'POLYLINE') { const m = polyMeshFromRaw(e._pass.raw, e._pass.sub), q = []; for (let i = 0; i < m.pos.length; i += 3) q.push([m.pos[i] - dx, m.pos[i + 1], m.pos[i + 2]]); o.mesh.push([m.kind, m.tri.length / 3, pts(q)]); }
  }
  return o;
};
const REF = {
  p3: [[[0, 0, 1], [10, 0, 2], [10, 10, 3]]], p2: [[5, [[0, 0], [10, 0]]]],
  mesh: [['mesh', 2, [[0, 0, 1], [10, 0, 2], [0, 10, 3], [10, 10, 4]]], ['pface', 1, [[0, 0, 5], [10, 0, 6], [0, 10, 7]]]],
};

for (const handles of [true, false]) {
  test(`R12 ${handles ? 'tutamaçlı' : 'tutamaçsız'}: 3B çizgi, kot, çokgen ağı ve çok yüzlü ağ DXF 2004, R12 ve .vcad turunda kalır (blok içi dahil)`, () => {
    const d = open(r12({ handles }));
    const v = new CadDocument(); v.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'k.vcad');
    const t = writeDxf2004(d);
    assert.deepEqual(audit(t), []);
    for (const [n, x] of [['açılış', d], ['DXF 2004', open(t)], ['R12', open(writeDxf(d))], ['vcad', v], ['2004 → 2004', open(writeDxf2004(open(t), { patch: false }))]]) {
      assert.deepEqual(shape(all(x)), REF, n + ' model');
      assert.ok(x.blocks.get('AGLAR'), n + ' blok tanımı');
      assert.deepEqual(shape(x.blocks.get('AGLAR').entities), REF, n + ' blok');
    }
    assert.deepEqual(r12Report(d).converted, {});
    // taşınan ağ kendi türünde kalır
    const ch = []; for (const [id, it] of d.items) { const e = structuredClone(it.e); transformEntity(e, [1, 0, 0, 1, 7, 0]); ch.push({ id, before: it.e, after: e }); }
    d.commit('taşı', ch);
    assert.deepEqual(shape(all(open(writeDxf2004(d))), 7), REF);
    assert.deepEqual(shape(all(open(writeDxf(d))), 7), REF);
    const l = open(writeDxf2004(d)).header;
    assert.deepEqual([l.LIMMIN.x, l.LIMMIN.y, l.LIMMAX.x, l.LIMMAX.y], [5, 6, 1000, 700], 'LIMITS');
    const l12 = open(writeDxf(d)).header;
    assert.deepEqual([l12.LIMMIN.x, l12.LIMMAX.y], [5, 700]);
  });
}

test('R12 kaydı: yazı kotu ve eğik normal yazılır; başka uygulamanın XDATA’sı kayıp raporunda', () => {
  const d = new CadDocument();
  const n = { x: 0.6, y: 0, z: 0.8 };
  d.commit('x', [{ id: 1, before: null, after: { type: 'TEXT', layer: '0', text: 'a', textHeight: 2, startPoint: { x: 1, y: 2, z: 9 } } },
    { id: 2, before: null, after: { type: 'CIRCLE', layer: '0', center: { x: 1, y: 2, z: 3 }, radius: 4, extrusionDirection: n, _pass: { xd: [[1001, 'BASKA'], [1000, 'x']] } } }]);
  const q = all(open(writeDxf(d)));
  assert.equal(q[0].startPoint.z ?? q[0].elevation, 9);
  assert.ok(Math.abs(q[1].extrusionDirection.x - 0.6) < 1e-9);
  assert.equal(r12Report(d).xdata, 1);
});

const header = (t) => { const a = t.slice(0, t.indexOf('ENDSEC')).split(/\r?\n/), m = new Map(); let k = null; for (let i = 0; i + 1 < a.length; i += 2) if (+a[i] === 9) m.set((k = a[i + 1].trim()), []); else if (k) m.get(k).push(Number.isFinite(+a[i + 1]) && a[i + 1].trim() ? +(+a[i + 1]).toPrecision(9) : a[i + 1].trim()); return m; };
test('Tam yazım: $DIM… geçerli ölçü stiliyle aynıdır, çizim başlığı (LIMITS, geçerli katman, yazı boyu, tarih) şablona dönmez', () => {
  for (const [src, name, ref] of [['layout_test.dxf', 'k.dxf', 'layout_test.dxf'], ['example_2000.dxf', 'k.dxf', 'example_2000.dxf'], ['example_2000.dwg', 'k.dwg', 'example_2000.dxf']]) {
    const A = header(file(ref).toString('latin1')), d = open(file(src), name), B = header(writeDxf2004(d, { patch: false }));
    const v = new CadDocument(); v.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'k.vcad');
    const C = header(writeDxf2004(v));
    for (const [k, w] of B) {
      if (!/^\$(DIM|LIM|PLIM|CLAYER|TEXTS|AUPREC|LUPREC|MEASUREMENT|INSBASE)/.test(k) || !A.has(k)) continue;
      const strip = (x) => String(x).toUpperCase().replace(/^_/, '');
      assert.equal(strip(w), strip(A.get(k)), `${src} ${k}`);
      assert.equal(strip(C.get(k)), strip(A.get(k)), `${src} .vcad ${k}`);
    }
    const dt = src.endsWith('dwg') ? 0.1 : 1e-6; // LibreDWG DWG'nin tarihini DXF'ten farklı yuvarlıyor
    assert.ok(Math.abs(B.get('$TDCREATE')[0] - A.get('$TDCREATE')[0]) < dt, 'oluşturma tarihi');
  }
});

test('Kaynak yaması: geçerli ölçü stili ya da geçersiz kılma değişince $DIM… de değişir; değişmezse başlığa dokunulmaz', () => {
  const src = file('layout_test.dxf').toString('utf8');
  const A = header(src);
  assert.deepEqual([...header(writeDxf2004(open(src)))].filter(([k]) => k.startsWith('$DIM')), [...A].filter(([k]) => k.startsWith('$DIM')));
  const d = open(src), s = dsState(d);
  s.ovr = { DIMTXT: 7, DIMDEC: 3 };
  const B = header(writeDxf2004(d));
  assert.deepEqual([B.get('$DIMTXT')[0], B.get('$DIMDEC')[0], B.get('$DIMASZ')[0], B.get('$DIMLFAC')[0]], [7, 3, 0.175, 100]);
  s.ovr = {};
  const other = Object.keys(s.tbl).find((k) => k !== s.cur && s.tbl[k].DIMTXT !== s.tbl[s.cur].DIMTXT);
  assert.ok(other, 'örnekte ikinci stil var');
  s.cur = other;
  const C = header(writeDxf2004(d));
  assert.equal(C.get('$DIMSTYLE')[0], other);
  assert.equal(C.get('$DIMTXT')[0], s.tbl[other].DIMTXT || 2.5); // 0: otomatik
});

test('Kaynak yaması: aç → ölçüyü taşı → kaydet turlarında eski *D blokları birikmez; dosya tutarlı kalır', () => {
  const count = (t) => (t.match(/\n\s*0\r?\nBLOCK_RECORD\r?\n/g) || []).length;
  let t = file('example_2000.dxf').toString('utf8').replace(/\uFFFD/g, 'x');
  const n0 = count(t), dims = all(open(t)).filter((e) => e.type === 'DIMENSION').length, base = audit(t);
  assert.ok(dims > 0);
  for (let k = 0; k < 3; k++) {
    const d = open(t), ch = [];
    for (const [id, it] of d.items) if (it.e.type === 'DIMENSION') { const e = structuredClone(it.e); transformEntity(e, [1, 0, 0, 1, 7, 11]); ch.push({ id, before: it.e, after: e }); }
    d.commit('taşı', ch);
    t = writeDxf2004(d);
    assert.equal(count(t), n0, `tur ${k + 1}`);
    assert.deepEqual(audit(t).filter((x) => !base.includes(x)), []);
    assert.equal(all(open(t)).filter((e) => e.type === 'DIMENSION').length, dims);
  }
});

test('Ham varlıklar (proxy, OLE, ağ) açılışta dosyadaki sırasında durur; tam yazım sırayı değiştirmez', () => {
  const src = L('0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1015', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES',
    ...['30', '3A', '31', '3B', '32'].flatMap((h, i) => (h.length === 2 && /[A-F]/.test(h)
      ? ['0', 'BASKA_NESNE', '5', h, '100', 'AcDbEntity', '8', '0', '100', 'AcDbBaska', '1', 'veri' + i]
      : ['0', 'LINE', '5', h, '100', 'AcDbEntity', '8', '0', '100', 'AcDbLine', '10', i, '20', 0, '30', 0, '11', i, '21', 5, '31', 0])),
    '0', 'ENDSEC', '0', 'EOF');
  const ord = (d) => d.order.map((id) => String(d.items.get(id).e.handle).toUpperCase());
  const d = open(src);
  assert.deepEqual(ord(d), ['30', '3A', '31', '3B', '32']);
  assert.deepEqual(ord(open(writeDxf2004(d))).length, 5);
  const u = d.order.map((id) => d.items.get(id).e.type), v = open(writeDxf2004(d, { patch: false }));
  assert.deepEqual(v.order.map((id) => v.items.get(id).e.type), u);
});

const EX = file('example_2000.dxf').toString('utf8').replace(/\uFFFD/g, 'x').replace(/\r\n/g, '\n');
const J = (...a) => a.join('\n') + '\n';
const wall = (h, ...b) => J('  0', 'AEC_WALL', '  5', h, '330', '1F', '100', 'AcDbEntity', '  8', '0', '100', 'AecDbWall', ' 40', 1, ...b);
const inEnts = (rec) => { const k = EX.indexOf('  0\nLINE\n', EX.indexOf('  2\nENTITIES\n')); return EX.slice(0, k) + rec + EX.slice(k); };
test('Tanınmayan varlık türü (AEC_WALL…) DXF’in kalanını yutmaz: model ve blok, açılış, yama, tam yazım', () => {
  const n0 = all(open(EX)).length, d = open(inEnts(wall('FF1')));
  assert.equal(all(d).length, n0 + 1);
  assert.equal(all(d).filter((e) => e.type === 'AEC_WALL').length, 1);
  const p = writeDxf2004(d);
  assert.ok(p.includes('AecDbWall'));
  assert.equal(all(open(p)).length, n0 + 1);
  assert.equal(all(open(writeDxf2004(d, { patch: false }))).filter((e) => e.type === 'LINE').length, all(d).filter((e) => e.type === 'LINE').length);
  const k = EX.indexOf('  0\nENDBLK\n', EX.indexOf('  2\nbloko\n', EX.indexOf('  2\nBLOCKS\n')));
  const b = open(EX.slice(0, k) + wall('FF1') + EX.slice(k));
  assert.equal(all(b).length, n0);
  assert.equal(b.blocks.size, open(EX).blocks.size);
});
test('Bozuk bir ham kayıt okumayı kesince ham türler çıkarılarak yeniden okunur; yine kesilirse kullanıcı uyarılır', () => {
  const bad = (t) => J('  0', t, '  5', 'FF1', '330', '1F', '100', 'AcDbEntity', '  8', '0', '100', 'AcDbBaska', '  1', 'v');
  const n0 = all(open(EX)).length;
  assert.equal(all(open(inEnts(bad('PDFUNDERLAY')))).length, n0 + 1);
  const { db } = openDocument(env, 'k.dxf', new TextEncoder().encode(inEnts(bad('IMAGE'))));
  assert.ok(db.warnings.some((w) => w.code === 'dxfCut'));
  assert.equal(openGuardMessages(db, { side: true }).length, 1, 'aynı kayıp iki kez söylenmez');
  assert.equal(openGuardMessages(db).length, 2); // + özgün dosya korunuyor
});
test('DWG R2000: karşılığı olmayan ham tür yazımdan çıkarılır, kalan nesneler yazılır ve kayıp raporu türü sayar', async (t) => {
  if (!env.hasFork) return t.skip('çatal WASM yok');
  const w = async (s) => { const d = open(s), r = writeDwgFromDxf(writeDxf2004(d, DWG_DXF_OPTS), { lib: env.lib, fork: await env.newFork(), backend: 'wasm', dwgType: 0 }); return [d, all(open(r.bytes, 'k.dwg')).map((e) => e.type).sort(), r.report.notes.join()]; };
  const [, a] = await w(EX), [d, b, notes] = await w(inEnts(wall('FF1')));
  assert.deepEqual(b, a);
  assert.match(notes, /AEC_WALL ×1/);
  const lost = saveReport(d, { dwg: true }).lost;
  assert.equal(lost.AEC_WALL, 1);
  assert.equal(lost.LIGHT, 1); // R2000'e boş ışık (adı, konumu, şiddeti yok) yazılıyordu: artık yazılmaz ve raporda sayılır
});
