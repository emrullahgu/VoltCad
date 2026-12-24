// Ü2.11 kendi üretilen fikstürler (üçüncü taraf DWG/DXF indirilmez; gerçek proje verisi değildir).
// 1. fikstur-temel.dxf: tests/dwgwrite-fixture.js çizimi (çizgi, yay, polyline, blok + öznitelik, Türkçe katman/metin,
//    ölçü, tarama, MLEADER, katı ağ…) VoltCAD DXF 2004 çıktısı olarak.
// 2. fikstur-acad.dxf: AutoCAD'e özgü kayıtlar eklenmiş DXF — OLE2FRAME (Excel benzeri yük), ACAD_PROXY_ENTITY,
//    yabancı XDATA (çizgi ve OLE üstünde), TOLERANCE, Türkçe MTEXT, kök sözlükte başka uygulamanın sözlüğü.
// 3. fikstur-temel-r2000.dwg: 1. fikstürün yerleşik JS R2000 yazıcısıyla DWG'si (DWG kaynak yolu ve yerinde kayıt için).
import { CadDocument } from '../../src/document.js';
import { writeDxf2004 } from '../../src/dxf2004.js';
import { writeDwgFromDxf, DWG_DXF_OPTS } from '../../src/dwg/pipeline.js';
import { fixtureDoc } from '../dwgwrite-fixture.js';

const enc = new TextEncoder();
const toPairs = (txt) => { const L = txt.split(/\r?\n/); const o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
const toText = (P) => P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';

/** AutoCAD OLE başlığı (2 bayt + 4 köşe) + Excel CFB'yi andıran yük (UTF-16 "Microsoft Excel Worksheet") */
export function oleBytes(ul, lr, extra = 300) {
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
const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

/** AutoCAD'e özgü kayıtlar eklenmiş sentetik DXF metni */
export function acadFixtureDxf() {
  const doc = new CadDocument();
  doc.addLayer('Ç-METİN', '#00ffff');
  doc.addEntities('fikstür', [
    { type: 'LINE', layer: '0', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } },
    { type: 'MTEXT', layer: 'Ç-METİN', text: 'Pano Ç-1 ğüşiöç\\PKablo NYY 4×16', insertionPoint: { x: 0, y: 30, z: 0 }, textHeight: 2.5, width: 40, attachmentPoint: 1 },
    { type: 'TEXT', layer: 'Ç-METİN', text: 'Şalt sahası', startPoint: { x: 0, y: 40, z: 0 }, textHeight: 2, rotation: 0 },
    { type: 'CIRCLE', layer: '0', center: { x: 50, y: 50, z: 0 }, radius: 7.25 },
  ]);
  const P = toPairs(writeDxf2004(doc));
  const at = (pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
  const ms = (() => { const i = at((p) => p[0] === 2 && p[1] === '*Model_Space'); for (let k = i; k > 0; k--) if (P[k][0] === 5) return P[k][1]; return null; })();
  const ent = (type, h, sub, body, xd = []) => [[0, type], [5, h], [330, ms], [100, 'AcDbEntity'], [8, 'TABLO'], ...(sub ? [[100, sub]] : []), ...body, ...xd];
  const chunks = (hx) => { const o = []; for (let i = 0; i < hx.length; i += 254) o.push([310, hx.slice(i, i + 254)]); return o; };
  const OLE = hex(oleBytes({ x: 10, y: 50 }, { x: 60, y: 20 }));
  const recs = [
    ...ent('OLE2FRAME', 'B10', 'AcDbOle2Frame', [[70, '2'], [3, 'Microsoft Excel Worksheet'], [10, '10.0'], [20, '50.0'], [30, '0.0'], [11, '60.0'], [21, '20.0'], [31, '0.0'],
      [71, '2'], [72, '0'], [90, String(OLE.length / 2)], ...chunks(OLE), [1, 'OLE']], [[1001, 'XLAPP'], [1000, 'Sayfa1']]),
    ...ent('LINE', 'B20', 'AcDbLine', [[10, '0.0'], [20, '10.0'], [30, '0.0'], [11, '80.0'], [21, '10.0'], [31, '0.0']], [[1001, 'XLAPP'], [1000, 'kablo-1'], [1070, '3'], [1040, '2.5']]),
    ...ent('TOLERANCE', 'B30', 'AcDbFcf', [[3, 'Standard'], [10, '0.0'], [20, '80.0'], [30, '0.0'], [1, '{\\Fgdt;j}%%v0.1%%v%%v%%v%%v'], [11, '1.0'], [21, '0.0'], [31, '0.0']]),
    ...ent('ACAD_PROXY_ENTITY', 'B60', 'AcDbProxyEntity', [[90, '498'], [91, '501'], [92, '0'], [93, '64'], [310, '0102030405060708'], [94, '0'], [95, '0'], [70, '0']]),
  ];
  const ee = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'ENTITIES') < i);
  P.splice(ee, 0, ...recs);
  const tableEnd = (name) => at((p, i) => p[0] === 0 && p[1] === 'ENDTAB' && (() => { for (let k = i - 1; k > 0; k--) if (P[k][0] === 0 && P[k][1] === 'TABLE') return P[k + 1][1] === name; return false; })());
  P.splice(tableEnd('APPID'), 0, [0, 'APPID'], [5, 'E10'], [330, '3'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, 'XLAPP'], [70, '0']);
  P.splice(tableEnd('LAYER'), 0, [0, 'LAYER'], [5, 'E20'], [330, '1'], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, 'TABLO'], [70, '0'], [62, '3'], [6, 'Continuous'], [370, '-3']);
  // kök sözlükte (A) başka uygulamanın sözlüğü + XRECORD
  const nod = at((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1][0] === 5 && P[i + 1][1] === 'A');
  let ne = nod + 1; while (P[ne][0] !== 0) ne++;
  P.splice(ne, 0, [3, 'ACME_DATA'], [350, 'F10']);
  const oe = at((p, i) => p[0] === 0 && p[1] === 'ENDSEC' && at((q, k) => q[0] === 0 && q[1] === 'SECTION' && P[k + 1][1] === 'OBJECTS') < i);
  P.splice(oe, 0,
    [0, 'DICTIONARY'], [5, 'F10'], [330, 'A'], [100, 'AcDbDictionary'], [281, '1'], [3, 'AYARLAR'], [350, 'F11'],
    [0, 'XRECORD'], [5, 'F11'], [102, '{ACAD_REACTORS'], [330, 'F10'], [102, '}'], [330, 'F10'], [100, 'AcDbXrecord'], [280, '1'], [1, 'merhaba'], [70, '5'], [40, '2.5']);
  // tutamaç tohumu eklenen kayıtların üstünde kalsın
  const hs = at((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1;
  if (parseInt(P[hs][1], 16) <= 0xF11) P[hs][1] = 'F12';
  return toText(P);
}

/** Bütün fikstürler: [{label, name, kind, origin:'fixture', bytes}] */
export function buildFixtures(env) {
  const temel = writeDxf2004(fixtureDoc());
  const out = [
    { label: 'fikstur/fikstur-temel.dxf', name: 'fikstur-temel.dxf', kind: 'dxf', origin: 'fixture', bytes: enc.encode(temel) },
    { label: 'fikstur/fikstur-acad.dxf', name: 'fikstur-acad.dxf', kind: 'dxf', origin: 'fixture', bytes: enc.encode(acadFixtureDxf()) },
  ];
  if (env?.lib) {
    const r = writeDwgFromDxf(writeDxf2004(fixtureDoc(), DWG_DXF_OPTS), { lib: env.lib, backend: 'js', dwgType: env.consts.Dwg_File_Type.DWG });
    out.push({ label: 'fikstur/fikstur-temel-r2000.dwg', name: 'fikstur-temel-r2000.dwg', kind: 'dwg', origin: 'fixture', bytes: r.bytes });
  }
  return out;
}
