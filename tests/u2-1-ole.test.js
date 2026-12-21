// Ü2.1 (docs/arastirma/2026-12-21-urunlesme-plani.md §4.1): "AutoCAD'den Excel tabloları boş geliyor" hızlı düzeltmesi.
// Sentetik DXF: OLE2FRAME (Excel), ACAD_TABLE, ACAD_PROXY_ENTITY, TOLERANCE, PDFUNDERLAY + tanımı, özel sınıflı varlığın
// sahip olduğu (360) nesne, yabancı XDATA ve kök sözlükte (NOD) başka uygulamanın sözlüğü →
// yükle (LibreDWG + geçiş taraması) → DXF 2004 kaydet → yeniden yükle → yeniden kaydet döngüsünde korunur.
// DWG yolu: libredwg-web biçimli OLE2FRAME nesnesi DXF'e AcDbOle2Frame olarak yazılır (eskiden sessizce siliniyordu).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { normalizeLibredwg } from '../src/normalize.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { tess, I, translate, rotate, mul, scale } from '../src/geometry.js';
import { primsToEntities } from '../src/modify.js';
import { uidTableFromLibredwg } from '../src/uiddxf.js';
import { scanDxfPass, passOptions, isRawType, nodKeep } from '../src/dxfpass.js';
import { normHandle } from '../src/dxfident.js';
import {
  headerCorners, transformHeader, hexToBytes, bytesToHex, rawOleHex, transformRawOle, olePairsFromDwg, oleInfo, oleKind, oleLabel, oleHasData,
} from '../src/ole.js';
import { openReport, saveReport } from '../src/lossreport.js';
import { setSysvar, getSysvar, registerEntityTess, registry as EXTREG } from '../src/ext-api.js';
import { writeDxf } from '../src/dxfwriter.js';
import { writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { buildMLeader } from '../src/mleader.js';
import '../src/ext/dxfcompat.js';
import '../src/ext/dxfpass.js';
import '../src/ext/vcad2.js'; // main.js ile aynı sıra: dxfcompat < dxfpass < lossreport < vcad2
import '../src/ext/annot.js';

const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)));

/** DXF metni → CadDocument (parser.worker.js ile aynı veri) */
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
const toPairs = (txt) => { const L = txt.split(/\r?\n/); const o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
const toText = (P) => P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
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
const all = (d) => [...d.items.values()].map((it) => it.e);
const byHandle = (d, h) => all(d).find((e) => normHandle(e.handle) === h);
/** Tutamaçlar benzersiz, $HANDSEED üstünde değil, 1001 uygulamaları APPID'de, sahip (330) işaretçileri var olan kayıtlara */
function assertSane(txt) {
  const R = records(txt);
  const seen = new Map();
  for (const r of R) {
    if (r[0][1] === 'SECTION') continue;
    const h = r[0][1] === 'DIMSTYLE' ? v(r, 105) : v(r, 5);
    if (h == null) continue;
    assert.ok(!seen.has(h), `yinelenen tutamaç ${h} (${seen.get(h)} / ${r[0][1]})`);
    seen.set(h, r[0][1]);
  }
  const apps = new Set(R.filter((r) => r[0][1] === 'APPID').map((r) => String(v(r, 2)).toUpperCase()));
  for (const r of R) for (const t of r) if (t[0] === 1001) assert.ok(apps.has(String(t[1]).toUpperCase()), `APPID kaydı yok: ${t[1]}`);
  const P = toPairs(txt);
  const seed = parseInt(P[P.findIndex((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1][1], 16);
  for (const [h, t] of seen) assert.ok(parseInt(h, 16) < seed, `tutamaç ${h} (${t}) ≥ $HANDSEED`);
  for (const r of R) if (r.sec === 'OBJECTS') { const o = r.find((t) => t[0] === 330)?.[1]; if (o && o !== '0') assert.ok(seen.has(o), `${r[0][1]} ${v(r, 5)}: sahip ${o} yok`); }
  return { R, seen };
}

// ---------------------------------------------------------------- sentetik OLE verisi

/** AutoCAD OLE başlığı (2 bayt + 4 köşe) + Excel CFB'yi andıran yük (UTF-16 "Excel" adı) */
function oleBytes(ul, lr, extra = 300) {
  const u8 = new Uint8Array(98 + extra);
  const dv = new DataView(u8.buffer);
  dv.setUint16(0, 0x0080, true);
  const pts = [[ul.x, ul.y], [lr.x, ul.y], [lr.x, lr.y], [ul.x, lr.y]];
  pts.forEach(([x, y], k) => { dv.setFloat64(2 + k * 24, x, true); dv.setFloat64(2 + k * 24 + 8, y, true); dv.setFloat64(2 + k * 24 + 16, 0, true); });
  const name = 'Microsoft Excel Worksheet';
  for (let i = 0; i < name.length; i++) dv.setUint16(110 + i * 2, name.charCodeAt(i), true);
  for (let i = 98 + 2 * name.length + 20; i < u8.length; i++) u8[i] = (i * 37) & 255;
  return u8;
}
const OLE_UL = { x: 10, y: 50 }, OLE_LR = { x: 60, y: 20 };
const OLE_HEX = bytesToHex(oleBytes(OLE_UL, OLE_LR));

/** VoltCAD çıktısına AutoCAD'e özgü nesneler eklenmiş "AutoCAD üretimi" DXF */
function acadDxf() {
  const doc = new CadDocument();
  doc.addEntities('çiz', [{ type: 'LINE', layer: '0', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } }]);
  const P = toPairs(writeDxf2004(doc));
  const at = (pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
  const ms = (() => { const i = at((p) => p[0] === 2 && p[1] === '*Model_Space'); for (let k = i; k > 0; k--) if (P[k][0] === 5) return P[k][1]; return null; })();
  const ent = (type, h, sub, body, xd = []) => [[0, type], [5, h], [330, ms], [100, 'AcDbEntity'], [8, 'TABLO'], ...(sub ? [[100, sub]] : []), ...body, ...xd];
  const chunks = (hex) => { const o = []; for (let i = 0; i < hex.length; i += 254) o.push([310, hex.slice(i, i + 254)]); return o; };
  const recs = [
    ...ent('OLE2FRAME', 'B10', 'AcDbOle2Frame', [[70, '2'], [3, 'Microsoft Excel Worksheet'], [10, '10.0'], [20, '50.0'], [30, '0.0'], [11, '60.0'], [21, '20.0'], [31, '0.0'],
      [71, '2'], [72, '0'], [90, String(OLE_HEX.length / 2)], ...chunks(OLE_HEX), [1, 'OLE']], [[1001, 'XLAPP'], [1000, 'Sayfa1']]),
    ...ent('TOLERANCE', 'B30', 'AcDbFcf', [[3, 'Standard'], [10, '0.0'], [20, '80.0'], [30, '0.0'], [1, '{\\Fgdt;j}%%v0.1%%v%%v%%v%%v'], [11, '1.0'], [21, '0.0'], [31, '0.0']]),
    ...ent('PDFUNDERLAY', 'B40', 'AcDbUnderlayReference', [[340, 'F21'], [10, '0.0'], [20, '100.0'], [30, '0.0'], [41, '1.0'], [42, '1.0'], [43, '1.0'], [50, '0.0'], [280, '2'], [281, '100'], [282, '0']]),
    ...ent('ACME_WIDGET', 'B50', 'AcmeWidget', [[90, '7'], [360, 'F30'], [1, 'pompa']]),
    ...ent('ACAD_PROXY_ENTITY', 'B60', 'AcDbProxyEntity', [[90, '498'], [91, '501'], [92, '0'], [93, '64'], [310, '0102030405060708'], [94, '0'], [95, '0'], [70, '0']]),
  ];
  const ee = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'ENTITIES') < i);
  P.splice(ee, 0, ...recs);
  // CLASSES: özel varlık, proxy sınıfı, PDF alt kayıt
  const ce = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'CLASSES') < i);
  const cls = (n, cpp, app, flags, ent2) => [[0, 'CLASS'], [1, n], [2, cpp], [3, app], [90, String(flags)], [91, '1'], [280, '0'], [281, ent2 ? '1' : '0']];
  P.splice(ce, 0, ...cls('ACME_WIDGET', 'AcmeWidget', 'ACME Uygulaması', 0, true), ...cls('PDFUNDERLAY', 'AcDbPdfReference', 'ObjectDBX Classes', 4095, true),
    ...cls('PDFDEFINITION', 'AcDbPdfDefinition', 'ObjectDBX Classes', 1153, false));
  // APPID
  const ae = at((p, i) => p[0] === 0 && p[1] === 'ENDTAB' && (() => { for (let k = i - 1; k > 0; k--) if (P[k][0] === 0 && P[k][1] === 'TABLE') return P[k + 1][1] === 'APPID'; return false; })());
  P.splice(ae, 0, [0, 'APPID'], [5, 'E10'], [330, '3'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, 'XLAPP'], [70, '0']);
  // LAYER: AutoCAD dosyasındaki katman
  const le = at((p, i) => p[0] === 0 && p[1] === 'ENDTAB' && (() => { for (let k = i - 1; k > 0; k--) if (P[k][0] === 0 && P[k][1] === 'TABLE') return P[k + 1][1] === 'LAYER'; return false; })());
  P.splice(le, 0, [0, 'LAYER'], [5, 'E20'], [330, '1'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, 'TABLO'], [70, '0'], [62, '3'], [6, 'Continuous'], [370, '-3']);
  // OBJECTS: kök sözlüğe (A) başka uygulamanın sözlüğü ve PDF tanımları; özel varlığın sahip olduğu XRECORD
  const nod = at((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1][0] === 5 && P[i + 1][1] === 'A');
  let ne = nod + 1; while (P[ne][0] !== 0) ne++;
  P.splice(ne, 0, [3, 'ACME_DATA'], [350, 'F10'], [3, 'ACAD_PDFDEFINITIONS'], [350, 'F20']);
  const oe = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'OBJECTS') < i);
  P.splice(oe, 0,
    [0, 'DICTIONARY'], [5, 'F10'], [330, 'A'], [100, 'AcDbDictionary'], [281, '1'], [3, 'AYARLAR'], [350, 'F11'],
    [0, 'XRECORD'], [5, 'F11'], [102, '{ACAD_REACTORS'], [330, 'F10'], [102, '}'], [330, 'F10'], [100, 'AcDbXrecord'], [280, '1'], [1, 'merhaba'], [70, '5'], [40, '2.5'],
    [0, 'DICTIONARY'], [5, 'F20'], [330, 'A'], [100, 'AcDbDictionary'], [281, '1'], [3, 'plan-A1'], [350, 'F21'],
    [0, 'PDFDEFINITION'], [5, 'F21'], [102, '{ACAD_REACTORS'], [330, 'F20'], [330, 'B40'], [102, '}'], [330, 'F20'], [100, 'AcDbUnderlayDefinition'], [1, 'C:\\proje\\plan.pdf'], [2, '1'],
    [0, 'XRECORD'], [5, 'F30'], [330, 'B50'], [100, 'AcDbXrecord'], [280, '1'], [1, 'pompa verisi'], [90, '42']);
  return toText(P);
}

// ---------------------------------------------------------------- birim testleri: OLE başlığı

test('OLE başlığı: dört köşe okunur, dönüşüm köşeleri taşır, veri gövdesi değişmez', () => {
  const u8 = oleBytes(OLE_UL, OLE_LR);
  const c = headerCorners(u8);
  assert.deepEqual(c.map((p) => [p.x, p.y]), [[10, 50], [60, 50], [60, 20], [10, 20]]);
  const m = mul(translate(100, 5), rotate(Math.PI / 2));
  const moved = transformHeader(u8, m);
  const c2 = headerCorners(moved);
  assert.ok(Math.abs(c2[0].x - (100 - 50)) < 1e-9 && Math.abs(c2[0].y - (5 + 10)) < 1e-9, 'sol üst köşe döndürülüp taşındı');
  assert.deepEqual([...moved.slice(98)], [...u8.slice(98)], 'OLE verisi aynen');
  assert.equal(headerCorners(new Uint8Array(40)), null, 'kısa veri');
  assert.equal(bytesToHex(hexToBytes('00aBff')), '00ABFF');
  assert.equal(hexToBytes('0g'), null);
});

test('OLE türü: program adından ya da veriden (UTF-16 "Excel") tanınır; etiket çizime yazılan dilde', () => {
  assert.equal(oleKind('Microsoft Excel Worksheet', ''), 'excel');
  assert.equal(oleKind('Word.Document.12', ''), 'word');
  assert.equal(oleKind('OLE', OLE_HEX), 'excel', 'veride UTF-16 "Excel"');
  assert.equal(oleKind('', '00112233'), '');
  assert.equal(oleLabel({ kind: 'excel' }), 'OLE nesnesi: Excel tablosu');
  assert.equal(oleLabel({ kind: '', client: 'Paket' }), 'OLE nesnesi: Paket');
});

// ---------------------------------------------------------------- DXF gidiş-dönüş

test('Tarama: OLE2FRAME/TOLERANCE/PDFUNDERLAY/proxy ham; NOD girdileri ve 360 nesnesi saklanır', () => {
  const pass = scanDxfPass(acadDxf());
  for (const [h, t] of [['B10', 'OLE2FRAME'], ['B30', 'TOLERANCE'], ['B40', 'PDFUNDERLAY'], ['B50', 'ACME_WIDGET'], ['B60', 'ACAD_PROXY_ENTITY']]) {
    assert.equal(pass.ents[h]?.t, t, `${t} tarandı`);
    assert.ok(pass.ents[h].raw, `${t} ham saklandı`);
  }
  assert.ok(isRawType('TOLERANCE') && isRawType('SHAPE') && isRawType('SECTION') && isRawType('PDFUNDERLAY'), 'HANDLED daraltıldı');
  assert.ok(!isRawType('LINE') && !isRawType('ACAD_TABLE') && !isRawType('MULTILEADER'));
  assert.deepEqual(pass.nod, { ACME_DATA: 'F10', ACAD_PDFDEFINITIONS: 'F20' }, 'şablonun kendi girdileri (ACAD_GROUP…) taşınmaz');
  assert.ok(pass.objs.F11 && pass.objs.F21, 'NOD alt ağaçları');
  assert.deepEqual(pass.ents.B50.own360, ['F30']);
  assert.ok(!nodKeep('ACAD_GROUP') && !nodKeep('VOLTCAD_UID') && nodKeep('ACAD_DATALINK') && nodKeep('ACME_DATA'));
  assert.equal(rawOleHex(pass.ents.B10.raw), OLE_HEX);
});

test('DXF: OLE2FRAME (Excel) yükle → kaydet → yeniden yükle → kaydet; veri bayt bayt korunur, yer tutucu çizilir', () => {
  const d1 = reload(acadDxf());
  const ole = all(d1).find((e) => e.type === 'OLE2FRAME');
  assert.ok(ole?._pass?.raw, 'OLE2FRAME belgede (ham)');
  // görüntü: çerçeve + iki köşegen + etiket, hepsi yer tutucu (ph)
  const prims = [];
  tess(ole, { m: I, layer: null, color: null, blocks: d1.blocks, depth: 0 }, prims);
  assert.ok(prims.length >= 4 && prims.every((p) => p.ph), 'yer tutucu ilkeller');
  const label = prims.find((p) => p.t === 'text');
  assert.equal(label.str, 'OLE nesnesi: Excel tablosu');
  assert.ok(Math.abs(label.x - 35) < 1e-9 && Math.abs(label.y - 35) < 1e-9, 'etiket çerçeve ortasında');
  assert.equal(primsToEntities(prims).length, 0, 'yer tutucu EXPLODE / DXF patlatmasına girmez');
  assert.ok(oleHasData(ole));
  const out1 = writeDxf2004(d1);
  const { R } = assertSane(out1);
  const or = R.filter((r) => r[0][1] === 'OLE2FRAME');
  assert.equal(or.length, 1, 'tek OLE2FRAME yazıldı');
  assert.equal(v(or[0], 5), 'B10', 'özgün tutamaç');
  assert.equal(rawOleHex(or[0]), OLE_HEX, 'ikili veri aynen');
  assert.equal(v(or[0], 3), 'Microsoft Excel Worksheet');
  assert.equal(v(or[0], 1), 'OLE');
  assert.equal(v(or[0], 8), 'TABLO');
  assert.ok(or[0].some((t) => t[0] === 1001 && t[1] === 'XLAPP'), 'OLE üzerindeki yabancı XDATA');
  // ikinci kuşak
  const d2 = reload(out1);
  const out2 = writeDxf2004(d2);
  const or2 = records(out2).filter((r) => r[0][1] === 'OLE2FRAME');
  assert.equal(or2.length, 1);
  assert.equal(rawOleHex(or2[0]), OLE_HEX, 'ikinci kuşakta da aynen');
});

test('DXF: taşınan / döndürülen OLE2FRAME bloğa sarılmaz; 10/11 ve başlık köşeleri dönüşür', () => {
  const d1 = reload(acadDxf());
  const it = [...d1.items.values()].find((x) => x.e.type === 'OLE2FRAME');
  const m = mul(translate(200, 0), rotate(Math.PI / 6));
  d1.transformIds('taşı', [it.id], m);
  assert.ok(d1.items.get(it.id).e._xf, 'ham OLE dönüşümü _xf ile');
  const out = writeDxf2004(d1);
  const { R } = assertSane(out);
  const or = R.find((r) => r[0][1] === 'OLE2FRAME');
  assert.ok(or, 'OLE2FRAME doğrudan yazıldı (INSERT içinde değil)');
  assert.equal(or.sec, 'ENTITIES');
  const c = headerCorners(hexToBytes(rawOleHex(or)));
  const exp = (x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const [ex, ey] = exp(10, 50);
  assert.ok(Math.abs(c[0].x - ex) < 1e-9 && Math.abs(c[0].y - ey) < 1e-9, 'başlıktaki sol üst köşe dönüştü');
  assert.ok(Math.abs(+v(or, 10) - ex) < 1e-9 && Math.abs(+v(or, 20) - ey) < 1e-9, '10/20 dönüştü');
  assert.equal(rawOleHex(or).slice(196), OLE_HEX.slice(196), 'OLE verisi (başlık dışı) aynen');
  assert.ok(!R.some((r) => r[0][1] === 'BLOCK' && /^\*U1\d{5}/.test(String(v(r, 2)))), 'anonim blok yok');
  assert.ok(transformRawOle([[0, 'OLE2FRAME']], m) === null, 'alt sınıfsız gövde dönüştürülmez');
});

test('DXF: TOLERANCE, PDFUNDERLAY (+ tanımı), proxy ve özel varlığın 360 nesnesi korunur; NOD sözlükleri yazılır', () => {
  const d1 = reload(acadDxf());
  const out = writeDxf2004(d1);
  const { R, seen } = assertSane(out);
  const tol = R.find((r) => r[0][1] === 'TOLERANCE');
  assert.ok(tol && v(tol, 1).includes('%%v0.1'), 'TOLERANCE ham gövdesiyle');
  const und = R.find((r) => r[0][1] === 'PDFUNDERLAY');
  assert.ok(und, 'PDFUNDERLAY yazıldı');
  const def = R.find((r) => r[0][1] === 'PDFDEFINITION');
  assert.ok(def, 'PDFDEFINITION yazıldı');
  assert.equal(v(und, 340), v(def, 5), 'alt kayıt → tanım işaretçisi çözüldü');
  assert.equal(v(def, 1), 'C:\\proje\\plan.pdf');
  const pdfDict = R.find((r) => r[0][1] === 'DICTIONARY' && r.some((t) => t[0] === 3 && t[1] === 'plan-A1'));
  assert.ok(pdfDict && v(def, 330) === v(pdfDict, 5), 'tanımın sahibi PDF sözlüğü');
  const nod = R.find((r) => r[0][1] === 'DICTIONARY' && r.sec === 'OBJECTS');
  const keys = nod.filter((t) => t[0] === 3).map((t) => t[1]);
  assert.ok(keys.includes('ACME_DATA') && keys.includes('ACAD_PDFDEFINITIONS'), 'NOD girdileri');
  assert.equal(new Set(keys).size, keys.length, 'NOD anahtarları benzersiz');
  const xr = R.find((r) => r[0][1] === 'XRECORD' && r.some((t) => t[0] === 1 && t[1] === 'merhaba'));
  assert.ok(xr && v(xr, 70) === '5' && v(xr, 40) === '2.5', 'başka uygulamanın XRECORD verisi');
  const w = R.find((r) => r[0][1] === 'ACME_WIDGET');
  const own = R.find((r) => r[0][1] === 'XRECORD' && r.some((t) => t[0] === 1 && t[1] === 'pompa verisi'));
  assert.ok(w && own, 'özel varlık ve sahip olduğu XRECORD');
  assert.equal(v(w, 360), v(own, 5), '360 işaretçisi yazılan nesneye');
  assert.equal(v(own, 330), v(w, 5), 'XRECORD sahibi varlık');
  assert.ok(R.some((r) => r[0][1] === 'ACAD_PROXY_ENTITY'), 'proxy (DXF kaynağı) korundu');
  for (const n of ['ACME_WIDGET', 'PDFUNDERLAY', 'PDFDEFINITION']) assert.ok(R.some((r) => r[0][1] === 'CLASS' && v(r, 1) === n), `CLASS ${n}`);
  assert.ok(seen.size > 0);
  // ikinci kuşak: NOD girdileri ve PDF tanımı yeniden okunur, tekrar yazılır (yinelenmez)
  const d2 = reload(out);
  const out2 = writeDxf2004(d2);
  const R2 = assertSane(out2).R;
  const nod2 = R2.find((r) => r[0][1] === 'DICTIONARY' && r.sec === 'OBJECTS');
  assert.equal(nod2.filter((t) => t[0] === 3 && t[1] === 'ACME_DATA').length, 1);
  assert.equal(R2.filter((r) => r[0][1] === 'PDFDEFINITION').length, 1);
  assert.equal(R2.filter((r) => r[0][1] === 'TOLERANCE').length, 1);
});

test('DXFPASS = 0: NOD girdileri ve ham varlıklar yazılmaz; kayıp raporu bunları "kaybolur" sayar', () => {
  const d1 = reload(acadDxf());
  passOptions.enabled = false;
  try {
    const out = writeDxf2004(d1);
    const R = assertSane(out).R;
    assert.ok(!R.some((r) => r[0][1] === 'PDFDEFINITION' || r[0][1] === 'TOLERANCE'));
    const nod = R.find((r) => r[0][1] === 'DICTIONARY' && r.sec === 'OBJECTS');
    assert.ok(!nod.some((t) => t[0] === 3 && t[1] === 'ACME_DATA'));
    const rep = saveReport(d1, { pass: false });
    assert.equal(rep.lost.TOLERANCE, 1);
    assert.equal(rep.lost.ACAD_PROXY_ENTITY, 1);
    assert.ok(rep.xdata >= 1, 'OLE üzerindeki XDATA yazılmaz');
    assert.equal(rep.nod, 0);
  } finally { passOptions.enabled = true; }
});

// ---------------------------------------------------------------- DWG (libredwg-web nesnesi) → DXF

/** libredwg-web convertOle2Frame çıktısı biçiminde nesne */
const dwgOle = (over = {}) => ({ type: 'OLE2FRAME', handle: 'C1', layer: '0', colorIndex: 256, lineweight: 29, oleVersion: 2, oleClient: 'OLE', dataSize: OLE_HEX.length / 2,
  leftUpPoint: { x: 10, y: 50, z: 0 }, rightDownPoint: { x: 60, y: 20, z: 0 }, lockAspect: 0, oleObjectType: 2, tileModeDescriptor: 0, binaryData: OLE_HEX, ...over });

test('DWG: OLE2FRAME artık silinmiyor — AcDbOle2Frame kaydı olarak yazılır, LibreDWG geri okur', () => {
  const doc = new CadDocument();
  doc.addEntities('dwg', [dwgOle(), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  const out = writeDxf2004(doc);
  const { R } = assertSane(out);
  const or = R.find((r) => r[0][1] === 'OLE2FRAME');
  assert.ok(or, 'OLE2FRAME yazıldı');
  const codes = or.slice(or.findIndex((t) => t[0] === 100 && t[1] === 'AcDbOle2Frame'), or.findIndex((t) => t[0] === 1 && t[1] === 'OLE') + 1).map((t) => t[0]);
  assert.deepEqual(codes.filter((c) => c !== 310), [100, 70, 3, 10, 20, 30, 11, 21, 31, 71, 72, 90, 1], 'DXF başvurusundaki kod sırası');
  assert.equal(+v(or, 90), OLE_HEX.length / 2);
  assert.ok(or.filter((t) => t[0] === 310).every((t) => t[1].length <= 254), '310 satırı ≤ 127 bayt');
  assert.equal(rawOleHex(or), OLE_HEX);
  const d2 = reload(out);
  const back = all(d2).find((e) => e.type === 'OLE2FRAME');
  assert.ok(back, 'yeniden yüklemede OLE2FRAME var');
  assert.ok(all(d2).some((e) => e.type === 'LINE'), 'OLE\'den sonraki varlıklar kaybolmaz');
  assert.equal(rawOleHex(back._pass?.raw) || back.binaryData?.toUpperCase(), OLE_HEX);
  // taşınan DWG OLE: köşeler dönüşür
  const d3 = new CadDocument();
  d3.addEntities('dwg', [dwgOle()]);
  const id = [...d3.items.keys()][0];
  d3.transformIds('taşı', [id], translate(5, 7));
  const or3 = records(writeDxf2004(d3)).find((r) => r[0][1] === 'OLE2FRAME');
  assert.equal(+v(or3, 10), 15); assert.equal(+v(or3, 20), 57);
  assert.equal(headerCorners(hexToBytes(rawOleHex(or3)))[2].x, 65);
  // verisiz OLE yazılmaz ve raporda kaybolur
  const d4 = new CadDocument();
  d4.addEntities('dwg', [dwgOle({ binaryData: '' })]);
  assert.ok(!records(writeDxf2004(d4)).some((r) => r[0][1] === 'OLE2FRAME'));
  assert.equal(saveReport(d4).lost.OLE2FRAME, 1);
  assert.equal(olePairsFromDwg({ type: 'OLE2FRAME' }), null);
});

test('DWG: OLE yer tutucusu libredwg köşelerinden; başlık okunamazsa leftUp/rightDown kullanılır', () => {
  const e = dwgOle({ binaryData: '0011' });
  const info = oleInfo(e);
  assert.deepEqual(info.corners.map((p) => [p.x, p.y]), [[10, 50], [60, 50], [60, 20], [10, 20]]);
  assert.equal(oleLabel(info), 'OLE nesnesi');
});

// ---------------------------------------------------------------- ACAD_TABLE

test('ACAD_TABLE: grafik bloğu çözülemezse hücrelerden ızgara çizilir ve DXF\'e çizgi + yazı olarak yazılır', () => {
  const tbl = { type: 'ACAD_TABLE', layer: '0', colorIndex: 256, name: '*T404', startPoint: { x: 0, y: 30, z: 0 }, directionVector: { x: 1, y: 0, z: 0 },
    rowCount: 2, columnCount: 2, rowHeightArr: [10, 10], columnWidthArr: [40, 25],
    cells: [{ text: 'Devre', textHeight: 2.5 }, { text: 'Güç', textHeight: 2.5 }, { text: 'D1', textHeight: 2.5 }, { text: '{\\fArial;2,2 kW}', textHeight: 2.5 }] };
  const doc = new CadDocument();
  doc.addEntities('dwg', [tbl]);
  const e = all(doc).find((x) => x.type === 'ACAD_TABLE') || all(doc)[0];
  const prims = [];
  tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, prims);
  const texts = prims.filter((p) => p.t === 'text').map((p) => p.str);
  assert.deepEqual(texts, ['Devre', 'Güç', 'D1', '2,2 kW']);
  assert.equal(prims.filter((p) => p.t === 'pl').length, 3 + 3, '3 yatay + 3 düşey çizgi');
  const R = records(writeDxf2004(doc));
  assert.ok(R.some((r) => r[0][1] === 'TEXT' && v(r, 1) === 'D1'), 'hücre yazısı DXF\'te');
  const rep = saveReport(doc);
  assert.equal(rep.converted.ACAD_TABLE, 1);
  const op = openReport(doc);
  assert.equal(op.items.ACAD_TABLE.grid, 1);
});

test('ACAD_TABLE (DXF, *T bloklu): tablo blok olarak taşınır, hücre yazıları iki kuşak boyunca korunur', () => {
  const doc = new CadDocument();
  doc.blocks.set('*T1', { name: '*T1', basePoint: { x: 0, y: 0, z: 0 }, entities: [
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 50, y: 0, z: 0 } },
    { type: 'MTEXT', layer: '0', insertionPoint: { x: 2, y: -2, z: 0 }, textHeight: 2.5, text: 'Pano-1', attachmentPoint: 1 },
  ] });
  doc.addEntities('dwg', [{ type: 'ACAD_TABLE', layer: '0', name: '*T1', startPoint: { x: 0, y: 0, z: 0 }, rowHeightArr: [5], columnWidthArr: [50], cells: [{ text: 'Pano-1' }] }]);
  const out = writeDxf2004(doc);
  const d2 = reload(out);
  const out2 = writeDxf2004(d2);
  assert.ok(records(out2).some((r) => r[0][1] === 'MTEXT' && String(v(r, 1)).includes('Pano-1')), 'tablo yazısı ikinci kuşakta');
});

// ---------------------------------------------------------------- raporlar ve MLEADERDXF

test('Açılış raporu: OLE yer tutucu, proxy gösterilemiyor; kayıt raporu: OLE/proxy/TOLERANCE korunur', () => {
  const d1 = reload(acadDxf());
  const op = openReport(d1);
  assert.equal(op.items.OLE2FRAME.placeholder, 1);
  assert.equal(op.items.ACAD_PROXY_ENTITY.hidden, 1);
  assert.ok(op.total >= 2);
  const sr = saveReport(d1);
  for (const t of ['OLE2FRAME', 'TOLERANCE', 'PDFUNDERLAY', 'ACAD_PROXY_ENTITY', 'ACME_WIDGET']) assert.equal(sr.kept[t], 1, `${t} korunur`);
  assert.equal(Object.keys(sr.lost).length, 0, 'kayıp yok');
  assert.equal(sr.nod, 2);
  // DWG kaynaklı proxy (ham verisiz) kaybolur
  const d2 = new CadDocument();
  d2.addEntities('dwg', [{ type: 'ACAD_PROXY_ENTITY', layer: '0' }]);
  assert.equal(saveReport(d2).lost.ACAD_PROXY_ENTITY, 1);
});

test('MLEADERDXF varsayılanı 1 (AutoCAD gibi yerel MULTILEADER)', () => {
  assert.equal(getSysvar('MLEADERDXF'), 1);
  setSysvar('MLEADERDXF', 0); setSysvar('MLEADERDXF', 1);
  assert.equal(getSysvar('MLEADERDXF'), 1);
});

test('.vcad: kök sözlük girdileri proje dosyasında taşınır', () => {
  const d1 = reload(acadDxf());
  assert.ok(d1._passNod?.keys?.ACME_DATA);
  const json = JSON.parse(JSON.stringify(d1.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(json, 'p.vcad');
  assert.equal(d2._passNod?.keys?.ACME_DATA, 'F10');
  const R = records(writeDxf2004(d2));
  assert.ok(R.some((r) => r[0][1] === 'XRECORD' && r.some((t) => t[0] === 1 && t[1] === 'merhaba')));
});

// ---------------------------------------------------------------- u2-1-ole-fix (gözden geçirme bulguları)

test('DWGOUT: MLEADERDXF = 1 iken bile yerel MLEADER DWG\'ye LEADER + MTEXT olarak gider (R2000 MULTILEADER bilmez)', () => {
  assert.equal(getSysvar('MLEADERDXF'), 1);
  const doc = new CadDocument();
  doc.addEntities('çiz', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 50, y: 0, z: 0 } },
    buildMLeader({ leaders: [[[0, 0]]], landing: [100, 80], text: 'KABLO TAVASI', style: { h: 10 }, props: { layer: '0', colorIndex: 256 } })]);
  // DXF kaydı: yerel MULTILEADER (AutoCAD gibi)
  const types = (txt) => records(txt).map((r) => r[0][1]);
  assert.ok(types(writeDxf2004(doc)).includes('MULTILEADER'));
  // DWG yolu: patlatılmış biçim
  const dxf = writeDxf2004(doc, { mleaderNative: false });
  const tt = types(dxf);
  assert.ok(!tt.includes('MULTILEADER'), 'DWG yolunda MULTILEADER yok');
  assert.ok(tt.includes('LEADER') && tt.includes('MTEXT'), 'LEADER + MTEXT');
  const res = writeDwgFromDxf(dxf, { lib, dwgType: Dwg_File_Type.DWG });
  assert.ok(res.check.ok, 'öz denetim');
  const rows = Object.fromEntries(res.check.rows.map((r) => [r.type, r]));
  assert.ok(rows.LEADER?.actual >= 1, 'DWG\'de LEADER var');
  assert.ok(rows.MTEXT?.actual >= 1, 'DWG\'de MTEXT var');
  assert.ok(!(res.notes || []).concat(res.report?.notes || []).some((n) => /MULTILEADER/.test(String(n))), 'atlanan MULTILEADER yok');
  assert.equal(getSysvar('MLEADERDXF'), 1, 'sistem değişkeni değişmez');
});

test('DXF R12: taşınan / döndürülen OLE (yer tutucu) dosyaya çizgi ve yazı olarak yazılmaz', () => {
  const doc = new CadDocument();
  doc.addEntities('dwg', [dwgOle(), { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 5, y: 5, z: 0 } }]);
  const id = [...doc.items.keys()][0];
  doc.transformIds('taşı', [id], translate(5, 5));
  doc.transformIds('döndür', [id], rotate(0.3));
  assert.ok(doc.items.get(id).e._xf, 'OLE dönüşümü _xf ile');
  // OLE'yi içeren ölçekli blok başvurusu da (INSERT _xf → writeExploded) yer tutucu yazmaz
  doc.blocks.set('OLEBLOK', { name: 'OLEBLOK', basePoint: { x: 0, y: 0, z: 0 }, entities: [dwgOle({ handle: 'C2' })] });
  const [ins] = doc.addEntities('blok', [{ type: 'INSERT', layer: '0', name: 'OLEBLOK', insertionPoint: { x: 100, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  doc.transformIds('ölçek', [ins], mul(translate(100, 0), mul(scale(2, 2), translate(-100, 0))));
  const out = writeDxf(doc);
  assert.ok(!/OLE nesnesi/.test(out), 'yer tutucu etiketi yazılmadı');
  const ents = (() => { const L = out.split(/\r?\n/); const i = L.findIndex((x, k) => x.trim() === 'ENTITIES' && L[k - 1].trim() === '2'); const o = []; for (let k = i + 1; k + 1 < L.length; k += 2) { if (L[k].trim() === '0') { if (L[k + 1].trim() === 'ENDSEC') break; o.push(L[k + 1].trim()); } } return o; })();
  assert.deepEqual(ents.filter((x) => x !== 'INSERT'), ['LINE'], 'yalnız gerçek çizgi');
});

test('OLEFRAME (eski R13 OLE, DWG): OLE2 köşesi okunmaz, yazılmaz, kayıp sayılır, yer tutucu çizilmez', () => {
  // ilk 98 bayt OLE2 başlığı gibi okunabilir sayılar içerse bile
  const e = { type: 'OLEFRAME', handle: 'D1', layer: '0', colorIndex: 256, binaryData: OLE_HEX };
  assert.equal(olePairsFromDwg(e), null);
  assert.equal(oleHasData(e), false);
  assert.equal(oleInfo(e), null);
  const doc = new CadDocument();
  doc.addEntities('dwg', [e]);
  assert.ok(!records(writeDxf2004(doc)).some((r) => r[0][1] === 'OLE2FRAME' || r[0][1] === 'OLEFRAME'));
  const sr = saveReport(doc);
  assert.equal(sr.lost.OLEFRAME, 1);
  assert.ok(!sr.kept.OLEFRAME);
  assert.equal(openReport(doc).items.OLEFRAME.hidden, 1);
  const prims = []; tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0 }, prims);
  assert.equal(prims.length, 0);
});

test('DXFPASS = 0: ham saklanan ama çizilebilen tür patlatılarak yazılır → raporda "dönüştürülür", çizilemeyen "kaybolur"', () => {
  const d1 = reload(acadDxf());
  const had = EXTREG.entityTess.ACME_WIDGET;
  registerEntityTess('ACME_WIDGET', (e, api) => { api.pl([0, 0, 10, 10], false); });
  passOptions.enabled = false;
  try {
    const out = writeDxf2004(d1);
    assert.ok(records(out).some((r) => r[0][1] === 'LINE' && +v(r, 11) === 10 && +v(r, 21) === 10), 'patlatılmış çizgi yazıldı');
    const rep = saveReport(d1, { pass: false });
    assert.equal(rep.converted.ACME_WIDGET, 1);
    assert.ok(!rep.lost.ACME_WIDGET);
    assert.equal(rep.lost.ACAD_PROXY_ENTITY, 1);
    assert.equal(rep.lost.TOLERANCE, 1, 'çizilemeyen TOLERANCE kaybolur');
    assert.equal(saveReport(d1, { pass: true }).kept.ACME_WIDGET, 1, 'DXFPASS = 1: korunur');
  } finally {
    passOptions.enabled = true;
    if (had) EXTREG.entityTess.ACME_WIDGET = had; else delete EXTREG.entityTess.ACME_WIDGET;
  }
});
