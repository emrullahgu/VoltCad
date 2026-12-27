// DXF kayıpsızlığı (passthrough): yabancı XDATA, uzantı sözlüğü (XRECORD), bilinmeyen/ACIS varlıklar
// yükle → kaydet → yeniden yükle (LibreDWG) ile doğrulanır; DWG 3DSOLID SAT okuma; tutamaç kalıcılığı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { translate, rotate, mul } from '../src/geometry.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import {
  scanDxfPass, readDxfText, splitRecord, xdataGroups, objectSubtree, acisEncrypt, acisDecrypt, satBody, rawHasData, isRawType,
  xdataTagsFromLibredwg, tagsToXdataValues, extractDwgAcis, codepageLabel, passSummary, passUnmodified, passOptions, entityFromRaw,
} from '../src/dxfpass.js';
import { normHandle } from '../src/dxfident.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/vcad2.js'; // main.js ile aynı sıra: dxfcompat < dxfpass < vcad2

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));
const SAMPLE = (f) => fileURLToPath(new URL(`../samples/${f}`, import.meta.url));

/** DXF metni → CadDocument (parser.worker.js ile aynı veri: libredwg + geçiş taraması; yükleme kancaları çalışır) */
function reload(txt, into = new CadDocument()) {
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  assert.ok(ptr, 'LibreDWG okuyamadı');
  const db = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })), entities: db.entities,
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })),
    uids: uidTableFromLibredwg(db.objects), pass: scanDxfPass(txt) }, 'geri.dxf');
  return into;
}
function readDwg(file, into = new CadDocument()) {
  const buf = fs.readFileSync(file);
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DWG);
  const raw = lib.convert(ptr);
  extractDwgAcis(lib, raw);
  lib.dwg_free(ptr);
  const db = normalizeLibredwg(raw);
  into.load({ header: db.header, layers: db.tables.LAYER.entries, ltypes: db.tables.LTYPE.entries, entities: db.entities,
    blocks: db.tables.BLOCK_RECORD.entries.map((b) => ({ name: b.name, basePoint: b.basePoint, entities: b.entities || [], handle: b.handle })),
    layouts: (db.objects?.LAYOUT || []).map((l) => ({ name: l.layoutName, br: l.paperSpaceTableId, tab: l.tabOrder, min: l.minLimit, max: l.maxLimit })) }, 'dwg.dwg');
  return into;
}
/** DXF metni → grup çiftleri / geri */
const toPairs = (txt) => { const L = txt.split(/\r?\n/); const o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
const toText = (P) => P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
/** Çıktıdaki kayıtlar (0 …) */
function records(txt) {
  const P = toPairs(txt), out = [];
  let sec = null;
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] !== 0) continue;
    let j = i + 1; while (j < P.length && P[j][0] !== 0) j++;
    const rec = P.slice(i, j);
    if (rec[0][1] === 'SECTION') sec = rec[1]?.[1];
    else rec.sec = sec;
    out.push(rec);
  }
  return out;
}
const v = (rec, c) => rec.find((t) => t[0] === c)?.[1];
const ents = (d) => d.order.map((id) => d.items.get(id).e);
const byHandle = (d, h) => ents(d).find((e) => normHandle(e.handle) === h);
/** Çıktıda tüm tutamaçlar benzersiz ve her 1001 uygulaması APPID tablosunda */
function assertSane(txt) {
  const R = records(txt);
  const seen = new Map();
  for (const r of R) {
    if (r[0][1] === 'SECTION') continue; // HEADER: $HANDSEED değeri de 5 koduyla
    const h = r[0][1] === 'DIMSTYLE' ? v(r, 105) : v(r, 5);
    if (h == null) continue;
    assert.ok(!seen.has(h), `yinelenen tutamaç ${h} (${seen.get(h)} / ${r[0][1]})`);
    seen.set(h, r[0][1]);
  }
  const apps = new Set(R.filter((r) => r[0][1] === 'APPID').map((r) => String(v(r, 2)).toUpperCase()));
  for (const r of R) for (const t of r) if (t[0] === 1001) assert.ok(apps.has(String(t[1]).toUpperCase()), `APPID kaydı yok: ${t[1]}`);
  const hs = toPairs(txt).findIndex((p) => p[0] === 9 && p[1] === '$HANDSEED');
  const seed = parseInt(toPairs(txt)[hs + 1][1], 16);
  for (const [h, t] of seen) assert.ok(parseInt(h, 16) < seed, `tutamaç ${h} (${t}) ≥ $HANDSEED ${seed.toString(16)}`);
  return R;
}

// ---------------------------------------------------------------- örnek DXF: yabancı XDATA + uzantı sözlüğü + ham varlıklar

const regionRec = (() => {
  // gerçek bir AutoCAD REGION kaydı (ACIS verisi) — örnek dosyadan
  const R = records(fs.readFileSync(SAMPLE('example_2000.dxf'), 'latin1'));
  return R.find((r) => r[0][1] === 'REGION');
})();

/** VoltCAD çıktısına başka uygulama verisi eklenmiş "yabancı" DXF */
function foreignDxf() {
  const doc = new CadDocument();
  doc.addEntities('çiz', [
    { type: 'LINE', layer: 'E-LINYE', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } },
    { type: 'CIRCLE', layer: '0', handle: 'A1', center: { x: 50, y: 50, z: 0 }, radius: 10 },
  ]);
  const P = toPairs(writeDxf2004(doc));
  const at = (pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
  const ms = (() => { const i = at((p) => p[0] === 2 && p[1] === '*Model_Space'); for (let k = i; k > 0; k--) if (P[k][0] === 5) return P[k][1]; return null; })();
  // LINE A0: uzantı sözlüğü + yabancı XDATA (VOLTCAD XDATA'dan önce)
  const li = at((p, i) => p[0] === 0 && p[1] === 'LINE' && P[i + 1][1] === 'A0');
  P.splice(li + 2, 0, [102, '{ACAD_XDICTIONARY'], [360, 'F00'], [102, '}']);
  let le = li + 1; while (P[le][0] !== 0 && P[le][0] !== 1001) le++;
  P.splice(le, 0, [1001, 'MYAPP'], [1000, 'merhaba'], [1002, '{'], [1040, '2.5'], [1070, '7'], [1002, '}'], [1010, '1.0'], [1020, '2.0'], [1030, '0.0'], [1005, 'A1']);
  // CIRCLE A1: çözülemeyen tutamaçlı (1005) uygulama — yazılmamalı; geçerli uygulama korunmalı
  const ci = at((p, i) => p[0] === 0 && p[1] === 'CIRCLE' && P[i + 1][1] === 'A1');
  let ce = ci + 1; while (P[ce][0] !== 0 && P[ce][0] !== 1001) ce++;
  P.splice(ce, 0, [1001, 'BADREF'], [1005, 'FFFFF'], [1001, 'OTHERAPP'], [1071, '123456']);
  // APPID kayıtları
  const ae = at((p, i) => p[0] === 0 && p[1] === 'ENDTAB' && (() => { for (let k = i - 1; k > 0; k--) if (P[k][0] === 0 && P[k][1] === 'TABLE') return P[k + 1][1] === 'APPID'; return false; })());
  P.splice(ae, 0, ...[['MYAPP', 'E10'], ['BADREF', 'E11'], ['OTHERAPP', 'E12']].flatMap(([n, h]) => [[0, 'APPID'], [5, h], [330, '3'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, n], [70, '0']]));
  // CLASSES: özel varlık sınıfı
  const ce2 = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'CLASSES') < i);
  P.splice(ce2, 0, [0, 'CLASS'], [1, 'ACME_WIDGET'], [2, 'AcmeWidget'], [3, 'ACME Uygulaması'], [90, '0'], [91, '1'], [280, '0'], [281, '1']);
  // ENTITIES: REGION (ACIS) + özel sınıflı bilinmeyen varlık
  const ee = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'ENTITIES') < i);
  const reg = regionRec.filter((t) => !(t[0] === 102 || (t[0] === 330 && t[1] === '396'))).map((t) => [...t]);
  reg.find((t) => t[0] === 5)[1] = 'B00';
  reg.find((t) => t[0] === 330)[1] = ms;
  reg.find((t) => t[0] === 8)[1] = 'KATI';
  P.splice(ee, 0, ...reg,
    [0, 'ACME_WIDGET'], [5, 'B01'], [330, ms], [100, 'AcDbEntity'], [8, 'E-ACME'], [62, '3'], [100, 'AcmeWidget'], [10, '1.0'], [20, '2.0'], [30, '0.0'], [1, 'parça-1'], [40, '12.5'],
    [1001, 'MYAPP'], [1000, 'widget']);
  // OBJECTS: LINE'ın uzantı sözlüğü + XRECORD (veride çember tutamacı 330)
  const oe = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'OBJECTS') < i);
  P.splice(oe, 0,
    [0, 'DICTIONARY'], [5, 'F00'], [330, 'A0'], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], [3, 'MYDATA'], [360, 'F01'], [3, 'KAYIP'], [350, 'FFFF0'],
    [0, 'XRECORD'], [5, 'F01'], [102, '{ACAD_REACTORS'], [330, 'F00'], [102, '}'], [330, 'F00'], [100, 'AcDbXrecord'], [280, '1'], [1, 'gizli veri'], [40, '3.14'], [330, 'A1'], [340, 'EEEEE']);
  const hs = at((p) => p[0] === 9 && p[1] === '$HANDSEED');
  P[hs + 1][1] = 'FFFF8';
  return toText(P);
}

test('Tarama: XDATA, uzantı sözlüğü, ham varlık, CLASS ve APPID kayıtları ayrıştırılır', () => {
  const pass = scanDxfPass(foreignDxf());
  assert.equal(pass.ents.A0.t, 'LINE');
  assert.deepEqual(xdataGroups(pass.ents.A0.xd).map((g) => g[0][1]), ['MYAPP'], 'VOLTCAD XDATA yabancı listesine girmez');
  assert.equal(pass.ents.A0.xdict, 'F00');
  assert.ok(!pass.ents.A0.raw, 'bilinen tür ham saklanmaz');
  assert.ok(pass.objs.F00 && pass.objs.F01, 'sözlük ağacı');
  assert.equal(pass.ents.B00.t, 'REGION');
  assert.ok(pass.ents.B00.raw && rawHasData('REGION', pass.ents.B00.raw));
  assert.equal(pass.ents.B01.t, 'ACME_WIDGET');
  assert.ok(pass.classes.ACME_WIDGET);
  assert.equal(pass.apps.MYAPP.name, 'MYAPP');
  assert.ok(pass.ms);
  assert.ok(isRawType('3DSOLID') && isRawType('ACME_WIDGET') && !isRawType('LINE') && !isRawType('HATCH'));
});

test('Yabancı XDATA uygulaması yükle → kaydet → yeniden yükle döngüsünde korunur', () => {
  const d1 = reload(foreignDxf());
  const L = byHandle(d1, 'A0');
  assert.ok(L?._pass?.xd, 'LINE geçiş verisi');
  assert.ok(passUnmodified(L), 'yüklemeden sonra değişmedi');
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const lr = R.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0');
  assert.ok(lr, 'LINE özgün tutamacıyla (A0) yazıldı');
  const xi = lr.findIndex((t) => t[0] === 1001 && t[1] === 'MYAPP');
  assert.ok(xi > 0, 'MYAPP XDATA yazıldı');
  assert.deepEqual(lr.slice(xi, xi + 10).map((t) => t[0]), [1001, 1000, 1002, 1040, 1070, 1002, 1010, 1020, 1030, 1005]);
  assert.equal(lr[xi + 9][1], 'A1', '1005 tutamacı çemberin (korunan) tutamacı');
  assert.ok(lr.some((t) => t[0] === 1001 && t[1] === 'VOLTCAD'), 'VOLTCAD XDATA (UID) de yazıldı');
  const cr = R.find((r) => r[0][1] === 'CIRCLE' && v(r, 5) === 'A1');
  assert.ok(cr.some((t) => t[0] === 1001 && t[1] === 'OTHERAPP'));
  const bi = cr.findIndex((t) => t[0] === 1001 && t[1] === 'BADREF');
  assert.ok(bi > 0, 'çözülemeyen 1005 tutamaçlı uygulamanın verisi kaybolmaz'); assert.equal(cr.slice(bi).find((t) => t[0] === 1005)[1], '0', 'geçersiz başvuru 0 olur');
  // ikinci kuşak
  const d2 = reload(out);
  const L2 = byHandle(d2, 'A0');
  assert.ok(L2, 'tutamaç ikinci kuşakta da A0');
  assert.equal(L2.uid, L.uid, 'UID korunur');
  assert.deepEqual(xdataGroups(L2._pass.xd).map((g) => g[0][1]), ['MYAPP']);
  assert.ok(L2.xdata.some((x) => /MYAPP|乍/.test(x.appName) || x.value?.some((q) => q.value === 'merhaba')), 'LibreDWG de XDATA\'yı görür');
  const R3 = assertSane(writeDxf2004(d2));
  assert.ok(R3.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0').some((t) => t[0] === 1001 && t[1] === 'MYAPP'));
});

test('Uzantı sözlüğü + XRECORD: değişmeyen nesnede tutamaçları eşlenerek yazılır', () => {
  const d1 = reload(foreignDxf());
  const R = assertSane(writeDxf2004(d1));
  const lr = R.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0');
  assert.equal(lr[2][1], '{ACAD_XDICTIONARY', 'sözlük grubu tutamaçtan hemen sonra');
  const root = lr[3][1];
  const dict = R.find((r) => r[0][1] === 'DICTIONARY' && v(r, 5) === root);
  assert.ok(dict, 'kök sözlük yazıldı');
  assert.equal(v(dict, 330), 'A0', 'sahibi LINE');
  assert.equal(dict.filter((t) => t[0] === 3).map((t) => t[1]).join(), 'MYDATA', 'çözülemeyen girdi (KAYIP) atlandı');
  const xh = dict[dict.findIndex((t) => t[0] === 3) + 1][1];
  const xr = R.find((r) => r[0][1] === 'XRECORD' && v(r, 5) === xh);
  assert.ok(xr, 'XRECORD yazıldı');
  assert.equal(v(xr, 1), 'gizli veri');
  assert.equal(v(xr, 40), '3.14');
  const data330 = xr.filter((t) => t[0] === 330).map((t) => t[1]);
  assert.ok(data330.includes('A1'), 'veri içindeki çember tutamacı korunur');
  assert.equal(v(xr, 340), '0', 'çözülemeyen işaretçi boş tutamaç');
  // ikinci kuşak: sözlük yine okunur
  const d2 = reload(writeDxf2004(d1));
  assert.ok(byHandle(d2, 'A0')._pass.objs, 'ikinci kuşakta da uzantı sözlüğü');
});

test('Değişen nesne: yabancı XDATA korunur, uzantı sözlüğü atılır', () => {
  const d1 = reload(foreignDxf());
  const id = d1.order.find((i) => normHandle(d1.items.get(i).e.handle) === 'A0');
  d1.transformIds('taşı', [id], translate(10, 0));
  const L = d1.items.get(id).e;
  assert.equal(L.handle, 'A0', 'düzenleme tutamacı değiştirmez');
  assert.ok(!passUnmodified(L));
  const R = assertSane(writeDxf2004(d1));
  const lr = R.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0');
  assert.ok(lr.some((t) => t[0] === 1001 && t[1] === 'MYAPP'), 'XDATA korunur');
  assert.ok(!lr.some((t) => t[0] === 102 && t[1] === '{ACAD_XDICTIONARY'), 'sözlük yazılmaz');
  assert.ok(!R.some((r) => r[0][1] === 'XRECORD' && v(r, 1) === 'gizli veri'));
  // geri al → yine değişmemiş sayılır
  d1.undo();
  assert.ok(passUnmodified(d1.items.get(id).e));
});

test('Bilinmeyen varlık (REGION / özel sınıf) korunur; CLASS kaydı ve UID taşınır', () => {
  const d1 = reload(foreignDxf());
  const reg = byHandle(d1, 'B00'), w = byHandle(d1, 'B01');
  assert.ok(reg && reg._pass?.raw, 'REGION belgeye eklendi (LibreDWG okumuyor)');
  assert.equal(reg.layer, 'KATI');
  assert.ok(w && w._pass?.raw && w.type === 'ACME_WIDGET');
  assert.equal(w.layer, 'E-ACME'); assert.equal(w.colorIndex, 3);
  const s = passSummary(d1);
  assert.ok(s.raw >= 2 && s.types.REGION === 1);
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const rr = R.find((r) => r[0][1] === 'REGION' && v(r, 5) === 'B00');
  assert.ok(rr, 'REGION aynı tutamaçla yazıldı');
  const src1 = regionRec.filter((t) => t[0] === 1).map((t) => t[1]);
  assert.deepEqual(rr.filter((t) => t[0] === 1).map((t) => t[1]), src1, 'ACIS satırları aynen');
  assert.equal(v(rr, 8), 'KATI');
  const wr = R.find((r) => r[0][1] === 'ACME_WIDGET');
  assert.equal(v(wr, 1), 'par\\U+00E7a-1', 'ASCII dışı karakter DXF kaçışıyla'); assert.equal(v(wr, 40), '12.5');
  assert.ok(wr.some((t) => t[0] === 1001 && t[1] === 'MYAPP'));
  assert.ok(R.some((r) => r[0][1] === 'CLASS' && v(r, 1) === 'ACME_WIDGET'), 'CLASS kaydı');
  // ikinci kuşak: UID ve veri korunur
  const d2 = reload(out);
  const reg2 = byHandle(d2, 'B00'), w2 = byHandle(d2, 'B01');
  assert.ok(reg2 && w2);
  assert.equal(reg2.uid, reg.uid, 'REGION UID (VOLTCAD XDATA) korunur');
  assert.equal(w2.uid, w.uid);
  assert.equal(reg2.layer, 'KATI');
  // katman değişikliği ham varlıkta uygulanır
  const id = d2.order.find((i) => d2.items.get(i).e === reg2);
  d2.modifyIds('katman', [id], (e) => { e.layer = 'YENI'; });
  const rr3 = records(writeDxf2004(d2)).find((r) => r[0][1] === 'REGION');
  assert.equal(v(rr3, 8), 'YENI');
  assert.deepEqual(rr3.filter((t) => t[0] === 1).map((t) => t[1]), src1);
});

test('Taşınan ham varlık anonim blok + INSERT olarak yazılır', () => {
  const d1 = reload(foreignDxf());
  const id = d1.order.find((i) => normHandle(d1.items.get(i).e.handle) === 'B00');
  d1.transformIds('döndür', [id], mul(translate(100, 50), rotate(Math.PI / 2)));
  const e = d1.items.get(id).e;
  assert.ok(e._xf, 'ham varlık dönüşümü _xf olarak tutulur');
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const ins = R.find((r) => r[0][1] === 'INSERT' && v(r, 5) === 'B00');
  assert.ok(ins, 'INSERT özgün tutamaçla');
  assert.equal(Number(v(ins, 50)), 90);
  assert.equal(Number(v(ins, 10)), 100);
  const name = v(ins, 2);
  assert.match(name, /^\*U\d+$/);
  const bi = R.findIndex((r) => r[0][1] === 'BLOCK' && v(r, 2) === name);
  assert.ok(bi > 0 && R[bi + 1][0][1] === 'REGION', 'blokta REGION');
  const d2 = reload(out);
  const i2 = ents(d2).find((x) => normHandle(x.handle) === 'B00');
  assert.equal(i2.type, 'INSERT');
  assert.equal(i2.uid, e.uid, 'UID INSERT\'e geçer');
  assert.ok(d2.blocks.get(name)?.entities.some((x) => x.type === 'REGION' && x._pass?.raw), 'blok içindeki REGION ham olarak geri gelir');
});

test('DXFPASS=0: geçiş verisi yazılmaz (UID / tutamaç yine korunur)', () => {
  const d1 = reload(foreignDxf());
  passOptions.enabled = false;
  try {
    const R = records(writeDxf2004(d1));
    assert.ok(!R.some((r) => r.some((t) => t[0] === 1001 && t[1] === 'MYAPP')));
    assert.ok(!R.some((r) => r[0][1] === 'REGION'));
    assert.ok(R.some((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0'));
  } finally { passOptions.enabled = true; }
});

test('.vcad: geçiş verisi nesneyle birlikte saklanır', () => {
  const d1 = reload(foreignDxf());
  const o = JSON.parse(JSON.stringify(d1.toNative()));
  const d2 = new CadDocument(); d2.loadNative(o, 'x.vcad');
  const L = byHandle(d2, 'A0');
  assert.ok(L._pass?.objs && passUnmodified(L));
  const R = assertSane(writeDxf2004(d2));
  assert.ok(R.some((r) => r[0][1] === 'REGION' && v(r, 5) === 'B00'));
  assert.ok(R.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0').some((t) => t[0] === 102 && t[1] === '{ACAD_XDICTIONARY'));
});

// ---------------------------------------------------------------- gerçek AutoCAD dosyası

test('example_2000.dxf: REGION/3DSOLID, XDATA ve tutamaçlar kayıt → yeniden yükleme döngüsünde korunur', () => {
  const src = fs.readFileSync(SAMPLE('example_2000.dxf'), 'latin1');
  const srcR = records(src);
  const d1 = reload(src);
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const count = (RR, t) => RR.filter((r) => r[0][1] === t && (r.sec === 'ENTITIES' || r.sec === 'BLOCKS')).length;
  assert.ok(count(R, 'REGION') >= 1, 'REGION yazıldı');
  assert.ok(count(R, '3DSOLID') >= 1, '3DSOLID yazıldı');
  // model alanındaki 3DSOLID: ACIS satırları kaynakla aynı
  const s0 = srcR.find((r) => r[0][1] === '3DSOLID');
  const s1 = R.find((r) => r[0][1] === '3DSOLID' && v(r, 5) === v(s0, 5));
  assert.ok(s1, '3DSOLID özgün tutamaçla');
  assert.deepEqual(s1.filter((t) => t[0] === 1).map((t) => t[1]), s0.filter((t) => t[0] === 1).map((t) => t[1]));
  // tutamaç kalıcılığı: model alanındaki LINE'lar
  const srcLines = srcR.filter((r) => r[0][1] === 'LINE' && r.sec === 'ENTITIES').map((r) => v(r, 5));
  const outLines = new Set(R.filter((r) => r[0][1] === 'LINE' && r.sec === 'ENTITIES').map((r) => v(r, 5)));
  assert.ok(srcLines.length && srcLines.every((h) => outLines.has(h)), 'LINE tutamaçları korunur');
  // ikinci kuşak: aynı tutamaçlar, aynı UID'ler
  const d2 = reload(out);
  for (const e of ents(d1)) {
    if (!e.handle || e.type === 'VIEWPORT') continue;
    const e2 = byHandle(d2, normHandle(e.handle));
    if (!e2) continue;
    assert.equal(e2.uid, e.uid, `UID ${e.type} ${e.handle}`);
  }
  const R2 = assertSane(writeDxf2004(d2));
  assert.equal(count(R2, 'REGION'), count(R, 'REGION'));
  assert.equal(count(R2, '3DSOLID'), count(R, '3DSOLID'));
});

test('DWG: 3DSOLID SAT metni okunur, DXF\'e şifrelenmiş ACIS olarak yazılır', () => {
  const d = readDwg(SAMPLE('example_2000.dwg'));
  const s = ents(d).find((e) => e.type === '3DSOLID');
  assert.ok(s?._pass?.sat, 'SAT okundu');
  assert.match(s._pass.sat, /^400 /);
  assert.equal(typeof s.data, 'undefined', 'WASM işaretçisi silinir');
  const R = assertSane(writeDxf2004(d));
  const r = R.find((x) => x[0][1] === '3DSOLID');
  assert.ok(r, '3DSOLID yazıldı');
  assert.equal(v(r, 5), normHandle(s.handle));
  const lines = r.filter((t) => t[0] === 1).map((t) => acisDecrypt(t[1]));
  assert.match(lines[0], /^400 \d+ \d+ \d+/);
  assert.ok(lines.some((l) => /^body /.test(l)));
  assert.ok(r.some((t) => t[0] === 100 && t[1] === 'AcDb3dSolid'));
  // yeniden yükleme: DXF yolundan ham olarak geri gelir
  const d2 = reload(writeDxf2004(d));
  const s2 = byHandle(d2, normHandle(s.handle));
  assert.ok(s2?._pass?.raw && s2.uid === s.uid);
});

// ---------------------------------------------------------------- saf yardımcılar

test('ACIS şifreleme: 159 − c, boşluk aynen; kendi tersidir', () => {
  assert.equal(acisEncrypt('400 26 1 0'), 'koo mi n o'); // AutoCAD çıktısındaki ilk satır
  assert.equal(acisDecrypt('ni ^ *+0;:,4'), '16 Autodesk');
  for (const s of ['body $-1 $1 #', 'abc XYZ ~!@']) assert.equal(acisDecrypt(acisEncrypt(s)), s);
  const b = satBody('3DSOLID', '400 26 1 0\n' + 'x'.repeat(600) + '\nEnd-of-ACIS-data\n');
  assert.deepEqual(b.filter((t) => t[0] === 1 || t[0] === 3).map((t) => [t[0], t[1].length]), [[1, 10], [1, 255], [3, 255], [3, 90], [1, 17]]); // 'A' → "^ "
  assert.equal(satBody('3DSOLID', 'ç'), null, 'yazdırılamayan karakter');
  assert.ok(!rawHasData('3DSOLID', [[0, '3DSOLID'], [100, 'AcDbEntity'], [100, 'AcDbModelerGeometry'], [70, '1']]), 'ACIS verisiz (R2013+ ACDSDATA)');
});

test('Kayıt ayrıştırma: tutamaç, sahip, uygulama grupları, XDATA', () => {
  const r = splitRecord([[0, 'LINE'], [5, '0A0'], [102, '{ACAD_REACTORS'], [330, 'X1'], [102, '}'], [102, '{ACAD_XDICTIONARY'], [360, '00F0'], [102, '}'], [330, '1F'], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbLine'], [330, 'DATA'], [1001, 'A'], [1000, 'x']]);
  assert.equal(r.handle, 'A0'); assert.equal(r.own, '1F'); assert.equal(r.xdict, 'F0');
  assert.deepEqual(r.body.map((t) => t[0]), [0, 100, 8, 100, 330]);
  assert.deepEqual(r.xdata, [[1001, 'A'], [1000, 'x']]);
  // sahiplik ağacı: sahibi farklı olan işaretli nesne dahil edilmez
  const objs = { D1: [[0, 'DICTIONARY'], [5, 'D1'], [330, 'A0'], [100, 'AcDbDictionary'], [3, 'a'], [360, 'D2'], [3, 'b'], [350, 'D3']],
    D2: [[0, 'XRECORD'], [5, 'D2'], [330, 'D1'], [100, 'AcDbXrecord']], D3: [[0, 'XRECORD'], [5, 'D3'], [330, 'ZZ'], [100, 'AcDbXrecord']] };
  assert.deepEqual(Object.keys(objectSubtree(objs, 'D1')).sort(), ['D1', 'D2']);
  assert.equal(objectSubtree(objs, 'NOPE'), null);
});

test('libredwg XDATA → DXF çiftleri; UTF-16 karışık uygulama adı çözülür, VOLTCAD hariç', () => {
  const t = xdataTagsFromLibredwg([
    { appName: '䍁䑁', value: [{ code: 1000, value: 'DSTYLE' }, { code: 1002, value: '{' }, { code: 1070, value: 40 }, { code: 1040, value: 2.5 }, { code: 1002, value: '}' }] },
    { appName: 'VOLTCAD', value: [{ code: 1000, value: '_uid' }] },
    { appName: 'P1', value: [{ code: 1010, value: { x: 1, y: 2, z: 3 } }, { code: 1005, value: 255 }, { code: 1004, value: [1, 171] }] },
    { appName: 'BOZUK', value: [{ code: 1234, value: 1 }] },
    { appName: '\u0001\u0002', value: [] },
  ]);
  assert.deepEqual(xdataGroups(t).map((g) => g[0][1]), ['ACAD', 'P1']);
  assert.deepEqual(t.slice(0, 6), [[1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, '40'], [1040, '2.5'], [1002, '}']]);
  assert.deepEqual(t.slice(6), [[1001, 'P1'], [1010, '1.0'], [1020, '2.0'], [1030, '3.0'], [1005, 'FF'], [1004, '01AB']]);
  assert.deepEqual(tagsToXdataValues([[1001, 'X'], [1000, 'a'], [1010, '1'], [1020, '2'], [1030, '3'], [1070, '5']]),
    [{ code: 1000, value: 'a' }, { code: 1010, value: { x: 1, y: 2, z: 3 } }, { code: 1070, value: 5 }]);
});

test('DXF metni: kod sayfası / UTF-8 çözümü, ikili DXF atlanır', () => {
  assert.equal(codepageLabel('ANSI_1254'), 'windows-1254');
  assert.equal(codepageLabel('ANSI_932'), 'shift_jis');
  assert.equal(codepageLabel('DOS850'), 'windows-1252');
  const tr = Buffer.concat([Buffer.from('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1018\r\n  9\r\n$DWGCODEPAGE\r\n  3\r\nANSI_1254\r\n  0\r\nENDSEC\r\n  999\r\n'), Buffer.from([0xde, 0xfe, 0x0d, 0x0a])]);
  assert.match(readDxfText(tr), /Şş/);
  const u8 = Buffer.from('  0\r\nSECTION\r\n  2\r\nHEADER\r\n  9\r\n$ACADVER\r\n  1\r\nAC1027\r\n  0\r\nENDSEC\r\n999\r\nŞş\r\n', 'utf8');
  assert.match(readDxfText(u8), /Şş/);
  assert.equal(readDxfText(Buffer.from('AutoCAD Binary DXF\r\n\x1a\x00xxxxxxxx', 'latin1')), null);
  assert.equal(scanDxfPass(''), null);
  const e = entityFromRaw('MESH', 'C0', [[0, 'MESH'], [100, 'AcDbEntity'], [8, 'K'], [62, '5'], [420, '16711680'], [370, '50'], [6, 'DASHED'], [48, '2.0'], [100, 'AcDbSubDMesh']]);
  assert.deepEqual([e.layer, e.colorIndex, e.color, e.lineweight, e.lineType, e.lineTypeScale], ['K', 257, 0xff0000, 11, 'DASHED', 2]);
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (d2/dxfpass-fix)

test('Özel sınıflı / bilinmeyen ham varlık ENTITIES sonunda: sonradan eklenen ve kopyalanan nesneler kaybolmaz', () => {
  for (const kind of ['ACME_WIDGET', 'FOO_THING']) {
    let txt = foreignDxf();
    if (kind === 'FOO_THING') txt = txt.replace(/\r\nACME_WIDGET\r\n/g, '\r\nFOO_THING\r\n'); // CLASS kaydı olmayan tür
    const d1 = reload(txt);
    assert.ok(byHandle(d1, 'B01')?._pass?.raw, `${kind} ham olarak yüklendi`);
    const [nid] = d1.addEntities('çiz', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 10, z: 0 }, endPoint: { x: 5, y: 10, z: 0 } }]);
    const lid = d1.order.find((i) => normHandle(d1.items.get(i).e.handle) === 'A0');
    const [cid] = d1.transformIds('kopyala', [lid], translate(0, 20), true);
    const nh = normHandle(d1.items.get(nid).e.handle), ch = normHandle(d1.items.get(cid).e.handle);
    const out = writeDxf2004(d1);
    const R = assertSane(out);
    const ent = R.filter((r) => r.sec === 'ENTITIES');
    const wi = ent.findIndex((r) => r[0][1] === kind);
    assert.ok(wi >= 0, `${kind} yazıldı`);
    assert.ok(ent.slice(wi + 1).every((r) => isRawType(r[0][1])), 'ham varlıktan sonra yalnız ham varlık');
    const d2 = reload(out);
    assert.ok(byHandle(d2, nh), `${kind}: yeni çizgi yeniden yüklemede var`);
    const c2 = byHandle(d2, ch);
    assert.ok(c2, `${kind}: kopya yeniden yüklemede var`);
    assert.deepEqual(xdataGroups(c2._pass?.xd).map((g) => g[0][1]), ['MYAPP'], 'kopyada yabancı XDATA');
    assert.ok(byHandle(d2, 'A0') && byHandle(d2, 'A1'), 'özgün nesneler');
    assert.ok(byHandle(d2, 'B01')?._pass?.raw, 'ham varlık yine korunur');
  }
});

test('Referans (XREF) blok varlığı model nesnesiyle aynı tutamacı taşıyorsa model nesnesi tutamacını korur', () => {
  const d1 = reload(foreignDxf());
  d1.blocks.set('XREF_b', { name: 'XREF_b', basePoint: { x: 0, y: 0, z: 0 },
    entities: [{ type: 'LINE', layer: '0', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } },
      { type: 'CIRCLE', layer: '0', handle: 'A1', center: { x: 0, y: 0, z: 0 }, radius: 1 }] });
  d1.addEntities('ekle', [{ type: 'INSERT', layer: '0', name: 'XREF_b', insertionPoint: { x: 500, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const lr = R.find((r) => r.sec === 'ENTITIES' && r[0][1] === 'LINE' && v(r, 5) === 'A0');
  assert.ok(lr, 'model çizgisi A0 tutamacıyla ENTITIES\'te');
  const xi = lr.findIndex((t) => t[0] === 1001 && t[1] === 'MYAPP');
  assert.ok(xi > 0, 'MYAPP XDATA model çizgisinde');
  assert.equal(lr[xi + 9][1], 'A1', '1005 model çemberine (A1) gider');
  assert.ok(R.some((r) => r.sec === 'ENTITIES' && r[0][1] === 'CIRCLE' && v(r, 5) === 'A1'), 'model çemberi A1');
  const bl = R.filter((r) => r.sec === 'BLOCKS' && (r[0][1] === 'LINE' || r[0][1] === 'CIRCLE'));
  assert.equal(bl.length, 2);
  assert.ok(bl.every((r) => !['A0', 'A1'].includes(v(r, 5))), 'blok varlıkları yeni tutamaç alır');
  const d2 = reload(out);
  const L2 = byHandle(d2, 'A0');
  assert.ok(L2?._pass?.xd && L2._pass.objs, 'yeniden yüklemede A0 yabancı verisiyle model çizgisi');
});

test('Şablonla çakışan tutamaçlı nesneye 1005 işaretçisi yeni tutamaca yönlenir (uygulama grubu atılmaz)', () => {
  // çember tutamacı şablonun sabit tutamacı (2) ile çakışıyor; LINE'ın MYAPP 1005'i ona işaret ediyor
  const txt = foreignDxf().replace(/\r\n  5\r\nA1\r\n/, '\r\n  5\r\n2\r\n').replace(/\r\n1005\r\nA1\r\n/, '\r\n1005\r\n2\r\n');
  const d1 = reload(txt);
  assert.ok(byHandle(d1, '2'), 'çember tutamacı 2');
  const out = writeDxf2004(d1);
  const R = assertSane(out);
  const cr = R.find((r) => r.sec === 'ENTITIES' && r[0][1] === 'CIRCLE');
  assert.notEqual(v(cr, 5), '2', 'şablon tutamacı yeniden kullanılmaz');
  const lr = R.find((r) => r[0][1] === 'LINE' && v(r, 5) === 'A0');
  const xi = lr.findIndex((t) => t[0] === 1001 && t[1] === 'MYAPP');
  assert.ok(xi > 0, 'MYAPP grubu atılmadı');
  assert.equal(lr[xi + 9][0], 1005);
  assert.equal(lr[xi + 9][1], v(cr, 5), '1005 çemberin yeni tutamacına işaret eder');
});
