// Ü2.10b bağımsız inceleme: yamada boşta / eski başvurular, pafta ve bloktaki bağlam verisi, belgeler arası yapıştırma, Standard MLINESTYLE.
// Fikstürler: samples/example_2000.dxf ve sentetik kayıtlar. Belge: docs/features/uyum-ikinci-tur-b.md
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type, Dwg_Object_Type } from '@mlightcad/libredwg-web';
import { loadExtensions } from './roundtrip/harness.js';
import { parseDrawing } from '../src/parsecore.js';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseSource } from '../src/dxf/sourcedoc.js';
import { buildClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { saveReport } from '../src/lossreport.js';
import { mlinePaths } from '../src/mline.js';
import { parseAcds } from '../src/dwg/acds.js';

await loadExtensions();
const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
const S0 = fs.readFileSync(fileURLToPath(new URL('../samples/example_2000.dxf', import.meta.url)), 'utf8');
function open(text, name = 'k.dxf') {
  const b = Buffer.from(text, 'utf8'), doc = new CadDocument();
  doc.load(parseDrawing(lib, { Dwg_File_Type, Dwg_Object_Type }, name, b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), name);
  return doc;
}
/** [{type, h, o: [[kod, değer], …]}] */
function recs(txt) {
  const S = parseSource(txt); let sec = '';
  return S.recs.map((r) => { const o = []; for (let k = r.s; k < r.e; k++) o.push([S.code[k], S.vl[k].trim()]); if (r.type === 'SECTION') sec = o[1][1]; return { type: r.type, h: r.h, sec, o }; });
}
const ser = (R) => R.map((r) => r.o).flat().map(([c, x]) => `${c}\n${x}`).join('\n') + '\n';
const v = (r, c) => (r?.o || r)?.find((x) => x[0] === c)?.[1];
/** Yinelenen tutamaç, boşta işaretçi ve boşta reaktör / sahip yok */
function audit(txt) {
  const R = recs(txt), h = new Set(), bad = [];
  for (const r of R) if (r.h) { if (h.has(r.h)) bad.push('yinelenen ' + r.h); h.add(r.h); }
  for (const r of R) for (const [c, x] of r.o.slice(1)) if ((c >= 320 && c <= 369) || c === 1005) { const q = x.toUpperCase().replace(/^0+(?=.)/, ''); if (q !== '0' && !h.has(q)) bad.push(`${r.type} ${r.h} ${c}->${q}`); }
  assert.deepEqual(bad, []);
}
const items = (d, f) => [...d.items.values()].filter((x) => f(x.e));
const move = (d, f, m = [1, 0, 0, 1, 100, 50]) => d.modifyIds('taşı', items(d, f).map((x) => x.id), (e) => transformEntity(e, m));
const del = (d, f) => d.deleteIds('sil', items(d, f).map((x) => x.id));
const isH = (...hs) => (e) => hs.includes(String(e.handle).toUpperCase());
const isDim = (e) => /DIMENSION$/.test(e.type);
const MODES = [{}, { patch: false }];
const assoc = (t) => recs(t).filter((r) => r.type === 'DIMASSOC').map((r) => r.h).sort();

test('İnceleme: DIMASSOC — geometrisi silinen ya da tek başına taşınan ölçünün ilişkisi kaldırılır, boşta başvuru kalmaz', () => {
  const src = assoc(S0); assert.ok(src.length >= 7);
  for (const o of MODES) {
    // tam yazım 3B çoklu çizginin köşelerini yeniden numaralar: köşeye bağlı 42F yarım yazılmaz
    let d = open(S0), t = writeDxf2004(d, o); audit(t); assert.deepEqual(assoc(t), src.filter((h) => o.patch !== false || h !== '42F'));
    del(d, isH('398', '419', '41A')); t = writeDxf2004(d, o); audit(t); assert.deepEqual(assoc(t), []);
    assert.equal(recs(t).filter((r) => r.sec === 'ENTITIES' && isDim(r)).length, items(d, isDim).length, 'ölçüler kalır');
    d = open(S0); move(d, isDim); t = writeDxf2004(d, o); audit(t); assert.deepEqual(assoc(t), []);
    // tam yazımda 3B çoklu çizginin köşesine bağlı ilişki (42F) gider; yamada köşeler tutamacını korur, ilişki kalır
    d = open(S0); move(d, isH('398', '419', '41A')); t = writeDxf2004(d, o); audit(t); assert.deepEqual(assoc(t), src.filter((h) => o.patch !== false || h !== '42F'));
  }
});

function leaderDxf() {
  const d = new CadDocument();
  d.addEntities('x', [{ type: 'MTEXT', layer: '0', text: 'NOT', insertionPoint: { x: 30, y: 20, z: 0 }, textHeight: 2.5, rectWidth: 20, rotation: 0, attachmentPoint: 1, styleName: 'Standard' }]);
  const R = recs(writeDxf2004(d).replace(/(\$HANDSEED\r?\n\s*5\r?\n)[0-9A-F]+/, '$1FFFF'));
  const mt = R.find((r) => r.type === 'MTEXT'), ms = R.find((r) => r.type === 'BLOCK_RECORD' && /^\*model/i.test(v(r, 2))).h;
  const L = [0, 'LEADER', 5, 'F0B', 330, ms, 100, 'AcDbEntity', 8, '0', 100, 'AcDbLeader', 3, 'Standard', 71, 1, 72, 0, 73, 0, 74, 1, 75, 1, 40, 2.5, 41, 20, 76, 2, 10, 0, 20, 0, 30, 0, 10, 20, 20, 20, 30, 0, 340, mt.h,
    211, 1, 221, 0, 231, 0, 210, 0, 220, 0, 230, 1, 212, 0, 222, 0, 232, 0, 213, 0, 223, 0, 233, 0], o = [];
  for (let i = 0; i < L.length; i += 2) o.push([L[i], L[i + 1]]);
  R.splice(R.indexOf(mt) + 1, 0, { type: 'LEADER', h: 'F0B', o });
  mt.o.splice(2, 0, [102, '{ACAD_REACTORS'], [330, 'F0B'], [102, '}']);
  return ser(R);
}
test('İnceleme: LEADER — dokunulmamış kılavuzun silinen yazısı ve kopyanın bağı boşta / yanlış nesnede kalmaz', () => {
  const src = leaderDxf(); audit(src);
  for (const o of MODES) {
    let d = open(src); del(d, (e) => e.type === 'MTEXT');
    let t = writeDxf2004(d, o), l = recs(t).find((r) => r.type === 'LEADER'); audit(t);
    assert.equal(v(l, 340), undefined); assert.equal(+v(l, 73), 3);
    d = open(src); del(d, (e) => e.type === 'LEADER'); t = writeDxf2004(d, o); audit(t);
    d = open(src);
    d.addEntities('kopya', items(d, () => true).map(({ e }) => { const c = structuredClone(e); delete c.handle; delete c.uid; transformEntity(c, [1, 0, 0, 1, 500, 0]); return c; }));
    t = writeDxf2004(d, o); audit(t);
    const ls = recs(t).filter((r) => r.type === 'LEADER'); assert.equal(ls.length, 2);
    assert.ok(v(ls.find((r) => +v(r, 10) === 0), 340)); assert.equal(v(ls.find((r) => +v(r, 10) === 500), 340), undefined);
  }
});

function annoDxf() {
  const d = new CadDocument();
  d.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 0, z: 0 } }] });
  d.addEntities('x', [
    { type: 'TEXT', layer: '0', text: 'YAZI', startPoint: { x: 10, y: 20, z: 0 }, textHeight: 125, rotation: 0, styleName: 'Standard' },
    { type: 'MTEXT', layer: '0', text: 'COK', insertionPoint: { x: 500, y: 0, z: 0 }, textHeight: 125, rectWidth: 1000, rotation: 0, attachmentPoint: 1, styleName: 'Standard' },
    { type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 0, y: 900, z: 0 }, xScale: 50, yScale: 50, zScale: 50, rotation: 0 },
  ]);
  d._scaleList = [{ name: '1:50', paper: 1, drawing: 50 }, { name: '1:100', paper: 1, drawing: 100 }, { name: '1:20', paper: 1, drawing: 20 }];
  const L = writeDxf2004(d).split(/\r?\n/), R = []; // kayıtlar: [[kod, değer], …]
  for (let i = 0; i + 1 < L.length; i += 2) { const q = [+L[i], L[i + 1]]; if (q[0] === 0) R.push([]); R[R.length - 1].push(q); }
  const pr = (...a) => { const o = []; for (let i = 0; i < a.length; i += 2) o.push([+a[i], String(a[i + 1])]); return o; };
  const hd = R[0]; hd[hd.findIndex((q) => q[1] === '$HANDSEED') + 1][1] = 'FFFF';
  const scale = (n) => v(R.find((r) => r[0][1] === 'SCALE' && v(r, 300) === n), 5), s50 = scale('1:50'), s100 = scale('1:100');
  const objs = [];
  const add = (type, h, cls, pos) => { // uzantı sözlüğü + AcadAnnotative + iki bağlam
    const r = R.find((x) => x[0][1] === type), own = v(r, 5), x = r.findIndex((q) => q[0] === 1001);
    if (x >= 0) r.splice(x);
    r.splice(r.findIndex((q) => q[0] === 5) + 1, 0, ...pr(102, '{ACAD_XDICTIONARY', 360, h + '0', 102, '}'));
    r.push(...pr(1001, 'AcadAnnotative', 1000, 'AnnotativeData', 1002, '{', 1070, 1, 1070, 1, 1002, '}'));
    objs.push(pr(0, 'DICTIONARY', 5, h + '0', 330, own, 100, 'AcDbDictionary', 280, 1, 281, 1, 3, 'AcDbContextDataManager', 360, h + '1', 3, 'BASKA_VERI', 360, h + '5'),
      pr(0, 'DICTIONARY', 5, h + '1', 330, h + '0', 100, 'AcDbDictionary', 280, 1, 281, 1, 3, 'ACDB_ANNOTATIONSCALES', 360, h + '2'),
      pr(0, 'DICTIONARY', 5, h + '2', 330, h + '1', 100, 'AcDbDictionary', 280, 1, 281, 1, 3, '*A1', 360, h + '3', 3, '*A2', 360, h + '4'),
      ...[[h + '3', s50, 1], [h + '4', s100, 0]].map(([y, sc, def]) => pr(0, cls, 5, y, 330, h + '2', 100, 'AcDbObjectContextData', 70, 3, 290, def, 100, 'AcDbAnnotScaleObjectContextData', 340, sc, ...pos(def))),
      pr(0, 'XRECORD', 5, h + '5', 330, h + '0', 100, 'AcDbXrecord', 280, 1, 1, 'BASKA'));
  };
  const xy = (c, x, y) => [c, x, c + 10, y], z = (c) => [c + 20, '0.0'];
  add('TEXT', 'A1', 'ACDB_TEXTOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbTextObjectContextData', 70, 0, 50, '0.0', ...(d1 ? xy(10, 10, 20) : xy(10, 40, 60)), ...xy(11, 0, 0)]);
  add('MTEXT', 'A2', 'ACDB_MTEXTOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbMTextObjectContextData', 70, 1, ...xy(10, 1, 0), ...z(10), ...xy(11, d1 ? 500 : 700, 0), ...z(11), 40, d1 ? 1000 : 2000, 41, 0, 42, 10, 43, 10, 71, 0]);
  add('INSERT', 'A3', 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS', (d1) => [100, 'AcDbBlkrefObjectContextData', 50, 0, ...xy(10, 0, d1 ? 900 : 950), ...z(10), ...[41, 42, 43].flatMap((c) => [c, d1 ? 50 : 100])]);
  const ap = R.findIndex((r) => r[0][1] === 'APPID');
  R.splice(ap, 0, pr(0, 'APPID', 5, 'AF1', 330, v(R[ap], 330), 100, 'AcDbSymbolTableRecord', 100, 'AcDbRegAppTableRecord', 2, 'AcadAnnotative', 70, 0));
  const ci = R.findIndex((r) => r[0][1] === 'SECTION' && v(r, 2) === 'CLASSES');
  R.splice(ci + 1, 0, ...['TEXT', 'MTEXT', 'BLKREF'].map((k) => pr(0, 'CLASS', 1, `ACDB_${k}OBJECTCONTEXTDATA_CLASS`, 2, `AcDb${k}ObjectContextData`, 3, 'ObjectDBX Classes', 90, 1153, 91, 2, 280, 0, 281, 0)));
  const nod = R.find((r) => r[0][1] === 'DICTIONARY'); nod.push(...pr(3, 'AcDbVariableDictionary', 350, 'AF2')); // CANNOSCALE = 1:50
  objs.push(pr(0, 'DICTIONARY', 5, 'AF2', 330, v(nod, 5), 100, 'AcDbDictionary', 281, 1, 3, 'CANNOSCALE', 350, 'AF3'), pr(0, 'DICTIONARYVAR', 5, 'AF3', 330, 'AF2', 100, 'DictionaryVariables', 280, 0, 1, '1:50'));
  let e = R.length - 1; while (R[e][0][1] !== 'ENDSEC') e--;
  R.splice(e, 0, ...objs);
  return R.flat().map(([c, x]) => `${c}\n${x}`).join('\n') + '\n';
}

/** TEXT kaydını pafta uzayına ya da B1 bloğuna taşır */
function annoIn(where) {
  const R = recs(annoDxf()), tx = R.find((r) => r.type === 'TEXT'), own = R.find((r) => r.type === 'BLOCK_RECORD' && (where === 'paper' ? /^\*paper_space$/i : /^B1$/).test(v(r, 2))).h;
  let g = false; for (const p of tx.o) { if (p[0] === 102) g = p[1].startsWith('{'); else if (!g && p[0] === 330) { p[1] = own; break; } }
  if (where === 'paper') tx.o.splice(tx.o.findIndex((p) => p[0] === 100) + 1, 0, [67, '1']);
  else { R.splice(R.indexOf(tx), 1); R.splice(R.findIndex((r) => r.type === 'BLOCK' && v(r, 2) === 'B1') + 1, 0, tx); }
  return ser(R);
}
test('İnceleme: paftadaki ve bloktaki açıklamalı yazı taşınınca eski konumlu bağlam verisi yazılmaz', () => {
  const ctx = (t) => recs(t).filter((r) => r.type === 'ACDB_TEXTOBJECTCONTEXTDATA_CLASS').map((r) => [v(r, 10), v(r, 20)]);
  for (const where of ['paper', 'block']) {
    const src = annoIn(where); audit(src); assert.equal(ctx(src).length, 2);
    for (const o of MODES) {
      const d = open(src); assert.equal(ctx(writeDxf2004(d, o)).length, 2, where + ': değişmeyen');
      const list = where === 'paper' ? d.layouts.find((l) => l.entities?.some((e) => e.type === 'TEXT')).entities : d.blocks.get('B1').entities;
      transformEntity(list.find((e) => e.type === 'TEXT'), [1, 0, 0, 1, 1000, 0]);
      const t = writeDxf2004(d, o); audit(t); assert.deepEqual(ctx(t), [], where);
    }
  }
});

test('İnceleme: özelleştirilmiş Standard MLINESTYLE tam yazımda kaynağın elemanlarıyla kalır', () => {
  const R = recs(S0), s = R.find((r) => r.type === 'MLINESTYLE' && /^standard$/i.test(v(r, 2)));
  s.o.find((p) => p[0] === 71)[1] = '3'; s.o.push([49, '0.25'], [62, '1'], [6, 'BYLAYER']);
  const t = writeDxf2004(open(ser(R)), { patch: false }); audit(t);
  const q = recs(t).find((r) => r.type === 'MLINESTYLE' && /^standard$/i.test(v(r, 2)));
  assert.equal(+v(q, 71), 3); assert.deepEqual(q.o.filter((p) => p[0] === 49).map((p) => +p[1]), s.o.filter((p) => p[0] === 49).map((p) => +p[1]));
  // elemanı nesneyle tutmayan stil: MLINE'ın gösterdiği tanımın eleman sayısı 73 ile aynı kalır
  const m = recs(t).find((r) => r.type === 'MLINE'); assert.equal(v(recs(t).find((r) => r.h === v(m, 340)), 71), v(m, 73));
});

test('İnceleme: başka belgeye yapıştırılan ölçü, LEADER ve MLINE o belgedeki ilgisiz nesneleri göstermez', () => {
  const T = /DIM|LEADER|MLINE/;
  for (const [src, n] of [[S0, 11], [leaderDxf(), 1]]) {
    const a = open(src), clip = JSON.parse(JSON.stringify(buildClip(a, items(a, (e) => T.test(e.type)).map((x) => x.id))));
    for (const into of ['bos', 'dolu']) for (const o of MODES) {
      const b = into === 'bos' ? new CadDocument() : open(annoDxf());
      commitPaste(b, planPaste(b, clip), [1e4, 0], 'yapıştır');
      const t = writeDxf2004(b, o), R = recs(t); audit(t);
      const ent = R.filter((r) => r.sec === 'ENTITIES' && /DIMENSION$|LEADER$|^MLINE$/.test(r.type)); assert.ok(ent.length >= n, `${into} ${ent.length}`);
      for (const r of ent) if (isDim(r)) { const br = R.find((q) => q.type === 'BLOCK_RECORD' && v(q, 2) === v(r, 2)); assert.ok(br && /^\*D/i.test(v(br, 2)), 'ölçü bloğu'); }
      for (const r of ent) if (r.type === 'LEADER') assert.equal(v(r, 340), undefined);
      for (const r of ent) if (r.type === 'MLINE') assert.equal(R.find((q) => q.h === v(r, 340))?.type, 'MLINESTYLE');
    }
  }
});

test('İnceleme: normali aşağı bakan MLINE dosyadaki gönye yönüne göre çizilir ve taşınınca yön korunur', () => {
  const R = recs(S0), m = R.find((r) => r.type === 'MLINE');
  for (const p of m.o) { if (p[0] === 230) p[1] = '-1.0'; else if (p[0] === 13 || p[0] === 23) p[1] = String(-p[1]); }
  const d = open(ser(R)), { e } = items(d, (x) => x.type === 'MLINE')[0], V = e.vertices[0];
  const starts = mlinePaths(e).filter((q) => q.pts && q.el).map((q) => q.pts.slice(0, 2));
  for (const l of V.lines) { const x = V.vertex.x + V.miterDirection.x * l.segmentParams[0], y = V.vertex.y + V.miterDirection.y * l.segmentParams[0]; assert.ok(starts.some((p) => Math.hypot(p[0] - x, p[1] - y) < 1e-6)); }
  move(d, (x) => x === e || x.type === 'MLINE');
  const q = recs(writeDxf2004(d)).find((r) => r.type === 'MLINE');
  for (const c of [12, 22, 13, 23, 230]) assert.ok(Math.abs(v(q, c) - v(m, c)) < 1e-9, String(c));
  assert.ok(Math.abs(v(q, 11) - v(m, 11) - 100) < 1e-6, 'köşe WCS\'de taşınır'); assert.ok(Math.abs(v(q, 21) - v(m, 21) - 50) < 1e-6);
});

test('İnceleme: kayıp raporu değişen nesneyi bir kez sayar, silineni saymaz', () => {
  const d = open(S0), sum = (r) => Object.fromEntries(Object.entries({ ...r.kept, ...r.converted, ...r.lost }));
  const a = sum(saveReport(d)); move(d, () => true); const b = sum(saveReport(d));
  for (const k of ['MLINE', 'TOLERANCE', '3DSOLID', 'REGION']) assert.equal(b[k], a[k], k);
  del(d, (e) => e.type === 'MLINE'); assert.equal(sum(saveReport(d)).MLINE, undefined);
});

function acdsSection(items, { blobPage = 0 } = {}) {
  const segs = [null];
  const seg = (name, body, obj = 0) => { const b = new Uint8Array(0x30 + body.length); const d = new DataView(b.buffer); b[0] = 0xac; b[1] = 0xd5; [...name].forEach((c, i) => { b[2 + i] = c.charCodeAt(0); }); d.setUint32(8, segs.length, true); d.setUint32(0x10, b.length, true); d.setUint32(0x24, obj, true); b.fill(0x55, 0x28, 0x30); b.set(body, 0x30); segs.push(b); return segs.length - 1; };
  const u = (...x) => { const b = new Uint8Array(x.length * 4), d = new DataView(b.buffer); x.forEach((n, i) => d.setUint32(i * 4, n, true)); return b; };
  const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let p = 0; for (const x of a) { o.set(x, p); p += x.length; } return o; };
  segs.push(null); // 1: segidx yeri
  const datas = items.map(([, bytes]) => {
    if (!blobPage) return cat(u(bytes.length), bytes);
    const n = Math.ceil(bytes.length / blobPage), pages = [];
    for (let i = 0; i < n; i++) { const part = bytes.subarray(i * blobPage, (i + 1) * blobPage); pages.push(seg('blob01', cat(u(bytes.length, 0, i * blobPage, 0, i, n, part.length, 0), part)), part.length); }
    return cat(u(0xbb106bb1, bytes.length, 0, n, 36 + n * 8, blobPage, bytes.length - (n - 1) * blobPage, 0, 0), u(...pages));
  });
  const head = items.length * 0x14, pad = (16 - ((0x30 + head) % 16)) % 16;
  let at = 0;
  const hdr = items.map(([h], i) => { const r = u(0x14, 1, h, 0, at); at += datas[i].length; return r; });
  const di = seg('_data_', cat(...hdr, new Uint8Array(pad), ...datas), (0x30 + head + pad) / 16);
  const ix = seg('datidx', cat(u(items.length, 0), ...items.map((_, i) => u(di, i * 0x14, 1))));
  const si = new Uint8Array(0x30 + segs.length * 12); si[0] = 0xac; si[1] = 0xd5; [...'segidx'].forEach((c, i) => { si[2 + i] = c.charCodeAt(0); });
  const sd = new DataView(si.buffer); sd.setUint32(8, 1, true); sd.setUint32(0x10, si.length, true); segs[1] = si;
  let pos = 0x80; segs.forEach((s, i) => { if (!s) return; sd.setUint32(0x30 + i * 12, pos, true); sd.setUint32(0x38 + i * 12, s.length, true); pos += s.length; });
  const h = new Uint8Array(0x80), hd = new DataView(h.buffer); h.set([0x6a, 0x61, 0x72, 0x64]); hd.setUint32(4, 0x80, true); hd.setUint32(0x18, 0x80, true); hd.setUint32(0x20, segs.length, true); hd.setUint32(0x28, ix, true);
  return cat(h, ...segs.filter(Boolean));
}

test('İnceleme: AcDs — aynı büyük blob\'u gösteren eksik kayıtlar bellek ve süreyi şişirmez', () => {
  const big = new Uint8Array(1 << 20), sec = acdsSection(Array.from({ length: 400 }, (_, i) => [0x100 + i, big.subarray(0, i ? 64 : big.length)]), { blobPage: 1 << 14 });
  const dv = new DataView(sec.buffer);
  for (let i = 0; i + 4 <= sec.length; i += 4) if (dv.getUint32(i, true) === 0xbb106bb1) dv.setUint32(i + 4, big.length, true); // hepsi 1 MB ister, parçaları yetmez
  const real = Uint8Array; let bytes = 0;
  globalThis.Uint8Array = new Proxy(real, { construct(C, a) { if (typeof a[0] === 'number') bytes += a[0]; return new C(...a); } });
  try { parseAcds(new real(sec)); } finally { globalThis.Uint8Array = real; }
  assert.ok(bytes > 0, 'blob yolu gezildi');
  assert.ok(bytes <= sec.length * 3, `${bytes} bayt ayrıldı`);
});
