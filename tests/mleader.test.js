// Yerel MLEADER — src/mleader.js, src/ext/annot.js (DXF yazıcısı, parçalama, XDATA), dxf2004.js / document.js / gripedit.js bağlantıları
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate, rotate, mul, scale } from '../src/geometry.js';
import { setSysvar, getSysvar, registry } from '../src/ext-api.js';
import { explodeEntity } from '../src/modify.js';
import { mleaderGrips, stretchGripEntity } from '../src/gripedit.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/vcad2.js';
import { afterLoad } from '../src/ext/annot.js';
import { ezdxfPython, tmpFile } from './_env.js';
import {
  buildMLeader, layoutMLeader, transformMLeader, moveMLeaderGrip, addLeader, removeLeaderNear, leaderPolylines, explodeMLeader,
  ensureBalloonBlock, balloonBlockDef, styleTable, normalizeStyle, styleSizes, serializeStyles, loadStyles, sectionText, mlXdata,
  mlXdataSet, isNativeML, BALLOON_BLOCK, contentPoint,
} from '../src/mleader.js';

const P = (x, y) => ({ x, y, z: 0 });
const get = (doc, id) => doc.items.get(id).e;
const props = { layer: '0', colorIndex: 256 };
const mtext = (o = {}) => buildMLeader({ leaders: [[[0, 0]]], landing: [100, 80], text: 'KABLO TAVASI\\P300x60', style: { h: 10 }, props, ...o });
function balloonDoc() {
  const doc = new CadDocument();
  ensureBalloonBlock(doc);
  const st = styleTable(doc).DEVREBALON;
  const [id] = doc.addEntities('balon', [buildMLeader({ leaders: [[[0, 0]]], landing: [50, 40], attrs: { DEVRE: 'L1-3', KESIT: '3x2,5' }, style: { ...st, h: 5 }, styleName: 'DEVREBALON', props, blocks: doc.blocks })]);
  return { doc, id };
}

test('MLEADER kurulumu: kılavuz, iniş, kırılma, yazı konumu (sağ ve sol yan)', () => {
  const e = mtext();
  assert.equal(e.type, 'MULTILEADER');
  assert.ok(isNativeML(e));
  assert.equal(e.contentType, 2);
  assert.equal(e.textHeight, 10); assert.equal(e.arrowheadSize, 10); assert.equal(e.doglegLength, 20); assert.equal(e.landingGap, 5);
  const sec = e.leaderSections[0];
  assert.deepEqual([sec.doglegVector.x, sec.lastLeaderLinePoint.x], [1, 100]);
  assert.deepEqual([e.textAnchor.x, e.textAnchor.y], [125, 85], 'kırılma ucu + boşluk; ilk satır iniş hizasında');
  assert.deepEqual(leaderPolylines(e), [[[0, 0], [100, 80], [120, 80]]]);
  // sol yan: yazı kırılmanın solunda, genişliği kadar
  const l = buildMLeader({ leaders: [[[0, 0]]], landing: [-100, 80], text: 'AB', style: { h: 10 }, props });
  assert.equal(l.leaderSections[0].doglegVector.x, -1);
  assert.ok(l.textAnchor.x < -125, 'yazı sola taşar');
});

test('çoklu kılavuz: ekleme / kaldırma ve kırılma yönü', () => {
  const e = mtext();
  assert.ok(addLeader(e, [[0, 200]]));
  assert.equal(e.leaderSections[0].leaderLines.length, 2);
  assert.equal(leaderPolylines(e).length, 2);
  assert.ok(removeLeaderNear(e, [1, 199]));
  assert.equal(e.leaderSections[0].leaderLines.length, 1);
  assert.equal(removeLeaderNear(e, [0, 0]), false, 'son kılavuz kalır');
  // iniş noktası tutamacı uçların soluna geçince kırılma yön değiştirir
  assert.ok(moveMLeaderGrip(e, 'mll:0', [-80, 50]));
  assert.equal(e.leaderSections[0].doglegVector.x, -1);
  assert.ok(e.textAnchor.x < -80);
});

test('tutamaçlar (gripedit.js) ve içerik tutamacı ile taşıma', () => {
  const e = mtext();
  const g = mleaderGrips(7, e);
  assert.deepEqual(g.map((x) => x.k), ['mlv:0:0:0', 'mll:0', 'mlt']);
  assert.ok(g.every((x) => x.id === 7));
  const c = contentPoint(e);
  assert.ok(stretchGripEntity(e, 'mlt', [c[0] + 10, c[1] - 5]));
  assert.deepEqual([e.leaderSections[0].lastLeaderLinePoint.x, e.leaderSections[0].lastLeaderLinePoint.y], [110, 75]);
  assert.deepEqual(e.leaderSections[0].leaderLines[0].vertices[0], P(0, 0), 'uç yerinde');
  assert.ok(stretchGripEntity(e, 'mlv:0:0:0', [5, 5]));
  assert.equal(e.leaderSections[0].leaderLines[0].vertices[0].x, 5);
  assert.deepEqual(mleaderGrips(1, { type: 'MULTILEADER', leaderSections: [] }), [], 'yerel olmayan MLEADER: yerleşik tutamaç');
});

test('dönüşüm (document.transformEntity): taşı / döndür / ölçekle / aynala; yazı okunur kalır', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('m', [mtext()]);
  doc.transformIds('taşı', [id], translate(10, 20));
  let e = get(doc, id);
  assert.equal(e._xf, undefined, 'yerel MLEADER _xf matrisi almaz');
  assert.deepEqual([e.leaderSections[0].leaderLines[0].vertices[0].x, e.leaderSections[0].lastLeaderLinePoint.y], [10, 100]);
  doc.transformIds('ölçekle', [id], scale(2, 2));
  e = get(doc, id);
  assert.equal(e.textHeight, 20); assert.equal(e.doglegLength, 40);
  doc.transformIds('aynala', [id], [-1, 0, 0, 1, 0, 0]);
  e = get(doc, id);
  assert.equal(e.leaderSections[0].doglegVector.x, -1, 'kırılma aynalanır');
  assert.equal(e.textDirection.x, 1, 'yazı okunur yönde');
  const x = mtext();
  transformMLeader(x, mul(translate(0, 0), rotate(Math.PI / 2)));
  assert.ok(Math.abs(x.leaderSections[0].lastLeaderLinePoint.x + 80) < 1e-9);
});

test('NOT aracı kancası: yerel MLEADER üretir (NOTEMLEADER = 1), 0 ise yerleşik yol', () => {
  const nb = registry.noteBuilder;
  assert.equal(typeof nb, 'function');
  const out = nb({}, { tip: [0, 0], elbow: [50, 30], text: 'NOT 1\nikinci', height: 3, props: { layer: 'REVİZYON', colorIndex: 256 } });
  assert.equal(out.length, 1);
  assert.equal(out[0].type, 'MULTILEADER');
  assert.equal(out[0].layer, 'REVİZYON');
  assert.equal(out[0].textContent, 'NOT 1\\Pikinci');
  const prev = getSysvar('NOTEMLEADER');
  setSysvar('NOTEMLEADER', 0);
  try { assert.equal(nb({}, { tip: [0, 0], elbow: [1, 1], text: 'x', height: 1, props: {} }), null); } finally { setSysvar('NOTEMLEADER', prev); }
});

test('devre balonu: blok içerik + öznitelikler; çizim ilkellerinde daire ve değerler', () => {
  const { doc, id } = balloonDoc();
  const e = get(doc, id);
  assert.equal(e.contentType, 1);
  assert.equal(e._ml.kind, 'block');
  assert.equal(e._ml.ins.name, BALLOON_BLOCK);
  assert.equal(e._ml.ins.xScale, 8, 'balon yarıçapı 1,6h');
  assert.deepEqual([e._ml.ins.insertionPoint.x, e._ml.ins.insertionPoint.y], [50 + 10 + 8, 40]);
  assert.deepEqual(e._ml.ins.attribs.map((a) => [a.tag, a.text]), [['DEVRE', 'L1-3'], ['KESIT', '3x2,5']]);
  const it = doc.items.get(id);
  const texts = it.prims.filter((p) => p.t === 'text').map((p) => p.str);
  assert.ok(texts.includes('L1-3') && texts.includes('3x2,5'), texts.join('|'));
  assert.ok(it.bbox[2] >= 68 + 8 - 1e-9, 'balon sınır kutusunda');
  // değer düzenleme yeniden yerleşir
  doc.modifyIds('düzenle', [id], (x) => { x._ml.attrs.DEVRE = 'L2-7'; layoutMLeader(x, doc.blocks); });
  assert.ok(doc.items.get(id).prims.some((p) => p.t === 'text' && p.str === 'L2-7'));
  assert.equal(sectionText({ cable: 'NYM 3x2,5' }), '3x2,5');
  assert.equal(sectionText({ cable: 'NYY 4x16+10' }), '4x16+10');
  assert.equal(sectionText({ S: 1.5 }), '1,5 mm²');
});

test('X / EXPLODE: polyline + ok ucu + MTEXT; balonda öznitelikli INSERT', () => {
  const doc = new CadDocument();
  const m = mtext();
  const parts = explodeEntity(doc, m);
  assert.deepEqual(parts.map((p) => p.type), ['LWPOLYLINE', 'SOLID', 'MTEXT']);
  assert.equal(parts[2].text, 'KABLO TAVASI\\P300x60');
  const { doc: d2, id } = balloonDoc();
  const bp = explodeMLeader(get(d2, id));
  assert.deepEqual(bp.map((p) => p.type), ['LWPOLYLINE', 'SOLID', 'INSERT']);
  assert.equal(bp[2].attribs.length, 2);
});

test('her işlem tek geri alma adımı (ekle, tutamaç, kılavuz ekle, taşı)', () => {
  const doc = new CadDocument();
  const [id] = doc.addEntities('MLEADER', [mtext()]);
  const n0 = doc.undoStack.length;
  doc.modifyIds('tutamaç', [id], (e) => stretchGripEntity(e, 'mll:0', [150, 90]));
  doc.modifyIds('kılavuz', [id], (e) => addLeader(e, [[0, 150]]));
  doc.transformIds('taşı', [id], translate(5, 0));
  assert.equal(doc.undoStack.length, n0 + 3);
  doc.undo(); doc.undo(); doc.undo();
  const e = get(doc, id);
  assert.equal(e.leaderSections[0].leaderLines.length, 1);
  assert.equal(e.leaderSections[0].lastLeaderLinePoint.x, 100);
});

test('stiller: tablo, boyutlar, .vcad saklama', () => {
  const doc = new CadDocument();
  const t = styleTable(doc);
  assert.ok(t.Standard && t.DEVREBALON);
  assert.deepEqual(styleSizes(t.Standard, 2), { h: 2, asz: 2, dogleg: 4, gap: 1, bs: 3.2 });
  assert.equal(serializeStyles(doc), undefined, 'değişmemiş yerleşikler saklanmaz');
  t.PANO = normalizeStyle({ kind: 'mtext', h: 3.5, dogleg: 6 }, 'PANO');
  const data = serializeStyles(doc);
  assert.deepEqual(Object.keys(data), ['PANO']);
  const d2 = new CadDocument();
  loadStyles(d2, JSON.parse(JSON.stringify(data)));
  assert.equal(styleTable(d2).PANO.h, 3.5);
  assert.ok(styleTable(d2).Standard);
  assert.equal(normalizeStyle({ name: 'a/b<c>' }).name, 'abc');
});

test('XDATA (_ml) gidiş-dönüş', () => {
  const { doc, id } = balloonDoc();
  const s = mlXdata(get(doc, id));
  assert.ok(s && s.length <= 240 && !s.includes('ins'));
  const back = { type: 'MULTILEADER', leaderSections: structuredClone(get(doc, id).leaderSections), textHeight: 5 };
  assert.ok(mlXdataSet(back, s));
  assert.deepEqual(back._ml.attrs, { DEVRE: 'L1-3', KESIT: '3x2,5' });
  layoutMLeader(back, doc.blocks);
  assert.equal(back._ml.ins.attribs[0].text, 'L1-3');
});

/** DXF metnindeki (kod, değer) çiftleri */
const pairs = (txt) => { const l = txt.split(/\r?\n/), o = []; for (let i = 0; i + 1 < l.length; i += 2) o.push([+l[i].trim(), l[i + 1]]); return o; };
const records = (pp, type) => { const out = []; for (let i = 0; i < pp.length; i++) if (pp[i][0] === 0 && pp[i][1] === type) { const r = []; for (let j = i + 1; j < pp.length && pp[j][0] !== 0; j++) r.push(pp[j]); out.push(r); } return out; };

test('DXF MLEADERDXF = 0 (patlatılmış): LEADER + MTEXT, balonda LEADER + INSERT (VC_DEVREBALON + ATTRIB); yerel MULTILEADER yok', (tt) => {
  const { doc } = balloonDoc();
  doc.addEntities('m', [mtext()]);
  assert.equal(getSysvar('MLEADERDXF'), 1, 'u2-1-ole: varsayılan AutoCAD gibi yerel MULTILEADER');
  setSysvar('MLEADERDXF', 0); tt.after(() => setSysvar('MLEADERDXF', 1));
  const pp = pairs(writeDxf2004(doc));
  assert.equal(records(pp, 'MULTILEADER').length, 0);
  assert.equal(records(pp, 'LEADER').length, 2);
  assert.equal(records(pp, 'MTEXT').length, 1);
  const ins = records(pp, 'INSERT');
  assert.equal(ins.length, 1);
  assert.ok(ins[0].some(([c, v]) => c === 2 && v === BALLOON_BLOCK));
  const att = records(pp, 'ATTRIB').map((r) => r.find(([c]) => c === 1)?.[1]);
  assert.deepEqual(att, ['L1-3', '3x2,5']);
  assert.ok(records(pp, 'BLOCK').some((r) => r.some(([c, v]) => c === 2 && v === BALLOON_BLOCK)), 'blok tanımı yazıldı');
  assert.equal(records(pp, 'ATTDEF').length, 2);
  // XDATA: yerel veri ilk LEADER'da
  assert.ok(records(pp, 'LEADER').some((r) => r.some(([c, v]) => c === 1000 && v === '_ml')));
});

test('DXF yerel (MLEADERDXF = 1): MULTILEADER yapısı, sınıf kaydı, stil nesnesi; libredwg-web geri okur', async () => {
  const prev = getSysvar('MLEADERDXF');
  setSysvar('MLEADERDXF', 1);
  let txt;
  try {
    const { doc, id } = balloonDoc();
    styleTable(doc).PANO = normalizeStyle({ kind: 'mtext', h: 10, dogleg: 25 }, 'PANO');
    const m = mtext({ text: 'KABLO TAVASI ŞALT\\P300x60' }); m._ml.style = 'PANO';
    addLeader(m, [[0, 160]]);
    doc.addEntities('m', [m]);
    void id;
    txt = writeDxf2004(doc);
  } finally { setSysvar('MLEADERDXF', prev); }
  const pp = pairs(txt);
  const ml = records(pp, 'MULTILEADER');
  assert.equal(ml.length, 2);
  for (const r of ml) {
    const codes = r.map(([c, v]) => (c === 300 || c === 301 || c === 302 || c === 303 || c === 304 || c === 305) && /[{}]/.test(v) ? v : null).filter(Boolean);
    assert.equal(codes[0], 'CONTEXT_DATA{'); assert.equal(codes.at(-1), '}');
    const opens = codes.filter((v) => v.endsWith('{')).length, closes = codes.filter((v) => v === '}').length;
    assert.equal(opens, closes, 'bölümler dengeli');
    assert.ok(r.some(([c, v]) => c === 100 && v === 'AcDbMLeader'));
    assert.ok(r.some(([c]) => c === 340), 'stil tutamacı');
  }
  const txtRec = ml.find((r) => r.some(([c, v]) => c === 304 && v.includes('KABLO')));
  assert.ok(txtRec, 'MText içerik');
  assert.equal(txtRec.filter(([c, v]) => c === 304 && v === 'LEADER_LINE{').length, 2, 'iki kılavuz çizgisi');
  const blk = ml.find((r) => r.some(([c, v]) => c === 296 && v === '1'));
  assert.ok(blk, 'blok içerik');
  assert.equal(blk.filter(([c]) => c === 47).length, 16, 'dönüşüm matrisi');
  const h341 = blk.find(([c]) => c === 341)[1];
  assert.ok(records(pp, 'BLOCK_RECORD').some((r) => r.some(([c, v]) => c === 5 && v === h341)), 'anonim blok kaydı');
  assert.ok(pp.some(([c, v], i) => c === 1 && v === 'MULTILEADER' && pp[i - 1][1] === 'CLASS'), 'sınıf kaydı');
  const styles = records(pp, 'MLEADERSTYLE');
  assert.equal(styles.length, 3, 'Standard (şablon) + DEVREBALON + PANO');
  assert.ok(pp.some(([c, v]) => c === 3 && v === 'PANO'), 'ACAD_MLEADERSTYLE sözlüğünde PANO');
  // tutamaçlar benzersiz
  const hs = pp.filter(([c]) => c === 5).map(([, v]) => v);
  assert.equal(new Set(hs).size, hs.length, 'yinelenen tutamaç yok');
  // libredwg-web: MULTILEADER geri okunur, VoltCAD verisiyle yerel MLEADER olur
  const { LibreDwg, Dwg_File_Type } = await import('@mlightcad/libredwg-web');
  const { normalizeLibredwg } = await import('../src/normalize.js');
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d2 = new CadDocument();
  d2.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, blocks: db.tables.BLOCK_RECORD.entries, entities: db.entities }, 'y');
  afterLoad(d2);
  const back = [...d2.items.values()].filter((i) => i.e.type === 'MULTILEADER' || i.e.type === 'MLEADER');
  assert.equal(back.length, 2, `geri okunan: ${[...d2.items.values()].map((i) => i.e.type).join(',')}`);
  const bt = back.find((i) => i.e.textContent?.includes('KABLO'));
  assert.ok(bt, 'yazı içerik geri okundu');
  assert.ok(bt.e.textContent.includes('ŞALT'), `Türkçe karakter: ${bt.e.textContent}`);
  assert.equal(bt.e.leaderSections?.[0]?.leaderLines?.length, 2);
  const bb = back.find((i) => i.e._ml?.kind === 'block');
  assert.ok(bb, 'balon VoltCAD verisiyle yerel');
  assert.ok(bb.prims.some((p) => p.t === 'text' && p.str === 'L1-3'), 'balon değerleri çizilir');
});

const EZPY = ezdxfPython(); const ez = !!EZPY;
for (const native of [0, 1]) {
  test(`DXF MLEADER ezdxf ile 0 hata (MLEADERDXF = ${native})`, { skip: !ez && 'ezdxf yok' }, () => {
    const prev = getSysvar('MLEADERDXF');
    setSysvar('MLEADERDXF', native);
    const f = tmpFile(`vc_mleader_${native}.dxf`);
    try {
      const { doc } = balloonDoc();
      const m = mtext(); addLeader(m, [[0, 160]]);
      doc.addEntities('m', [m]);
      fs.writeFileSync(f, writeDxf2004(doc));
    } finally { setSysvar('MLEADERDXF', prev); }
    const r = JSON.parse(execFileSync(EZPY, ['-c', `import ezdxf,json,sys
from ezdxf import recover
d,a=recover.readfile(sys.argv[1])
m=d.modelspace()
out={"err":[x.message for x in a.errors],"ml":len(m.query('MULTILEADER')),"ld":len(m.query('LEADER')),"mt":len(m.query('MTEXT')),"ins":len(m.query('INSERT'))}
if out["ml"]:
  e=[x for x in m.query('MULTILEADER') if x.context.mtext][0]
  out["txt"]=e.context.mtext.default_content; out["lines"]=sum(len(l.lines) for l in e.context.leaders)
print(json.dumps(out))`, f]).toString());
    assert.deepEqual(r.err, []);
    if (native) { assert.equal(r.ml, 2); assert.ok(r.txt.includes('KABLO')); assert.equal(r.lines, 2); }
    else { assert.equal(r.ml, 0); assert.equal(r.ld, 3); assert.equal(r.mt, 1); assert.equal(r.ins, 1); }
  });
}

test('balon bloğu tanımı (kurgusal VoltCAD tasarımı): daire, ayırıcı, iki öznitelik', () => {
  const b = balloonBlockDef();
  assert.deepEqual(b.entities.map((x) => x.type), ['CIRCLE', 'LINE', 'ATTDEF', 'ATTDEF']);
  assert.deepEqual(b.entities.filter((x) => x.type === 'ATTDEF').map((x) => x.tag), ['DEVRE', 'KESIT']);
});
