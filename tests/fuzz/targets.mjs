// Ü7 ayrıştırıcı fuzzing hedefleri. Her hedef:
//   { name, setup() → ctx (tohum girdileri, kütüphaneler), make(r, ctx) → girdi, run(girdi, ctx), allowTypeError? }
// Tohumlar yalnız depodaki örnekler (samples/) ya da burada üretilen yapılar; ağ ve üçüncü taraf dosya yok.
// make() iki yol kullanır: depo/üretilmiş tohumun mutasyonu ve rastgele yapı üretimi (generate*).
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { zipSync, strToU8, strFromU8, unzipSync } from 'three/examples/jsm/libs/fflate.module.js';
import { mutateBytes, mutateText, concat } from './lib.mjs';
import { MORE_TARGETS } from './targets2.mjs';

const SAMPLES = new URL('../../samples/', import.meta.url);
const readSample = (n) => new Uint8Array(fs.readFileSync(new URL(n, SAMPLES)));
const latin1 = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('latin1');
const fromLatin1 = (s) => new Uint8Array(Buffer.from(s, 'latin1'));
const ab = (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

// ---------------------------------------------------------------- rastgele yapı üreticileri

const NUMS = [0, 1, -1, 0.5, 1e6, -1e6, 1e300, 1e-300, 2147483648, 65535, 1e15, 12345.678];
const num = (r) => (r.chance(0.3) ? r.pick(NUMS) : +((r.next() - 0.5) * 10 ** r.int(7)).toFixed(r.int(6)));

/** Rastgele DXF grup kodu akışı (HEADER/TABLES/BLOCKS/ENTITIES/OBJECTS; bilinen ve bilinmeyen kayıtlar, XDATA, 102 grupları) */
export function generateDxf(r) {
  const L = [];
  const p = (c, v) => { L.push(String(c), String(v)); };
  const ENT = ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT', 'MTEXT', 'INSERT', 'POINT', 'HATCH', 'DIMENSION', 'SPLINE', 'ELLIPSE', 'SOLID', 'OLE2FRAME', 'ACAD_TABLE', 'XLINE', 'FOO_UNKNOWN'];
  const entity = (t) => {
    p(0, t); p(5, (r.int(0xfffff) + 1).toString(16).toUpperCase()); if (r.chance(0.5)) p(330, r.int(4096).toString(16));
    if (r.chance(0.2)) { p(102, '{ACAD_XDICTIONARY'); p(360, r.int(4096).toString(16)); p(102, '}'); }
    p(100, 'AcDbEntity'); p(8, r.pick(['0', 'A', 'E-KABLO', '', '__proto__']));
    const n = r.int(r.chance(0.05) ? 400 : 12);
    for (let i = 0; i < n; i++) p(r.pick([10, 20, 30, 11, 21, 40, 41, 42, 50, 70, 71, 72, 90, 91, 1, 2, 3, 7, 62, 370, 310, 1001, 1000, 1040, 1070, 1071, 1002]), r.chance(0.8) ? num(r) : r.pick(['{', '}', 'ABC', 'VOLTCAD', '\\U+0130', '']));
  };
  p(0, 'SECTION'); p(2, 'HEADER');
  p(9, '$ACADVER'); p(1, r.pick(['AC1015', 'AC1018', 'AC1021', 'AC1027', 'AC1032', 'AC9999']));
  if (r.chance(0.5)) { p(9, '$DWGCODEPAGE'); p(3, r.pick(['ANSI_1254', 'ANSI_1252', 'ANSI_932', 'BOGUS'])); }
  for (let i = 1; i <= 5; i++) if (r.chance(0.3)) { p(9, `$USERI${i}`); p(70, num(r)); }
  if (r.chance(0.5)) { p(9, '$INSUNITS'); p(70, r.int(30)); }
  p(0, 'ENDSEC');
  if (r.chance(0.7)) { p(0, 'SECTION'); p(2, 'TABLES'); p(0, 'TABLE'); p(2, 'LAYER'); for (let i = 0; i < r.int(5); i++) { p(0, 'LAYER'); p(2, `L${i}`); p(70, 0); p(62, r.int(300) - 20); p(6, 'CONTINUOUS'); } p(0, 'ENDTAB'); p(0, 'ENDSEC'); }
  if (r.chance(0.6)) {
    p(0, 'SECTION'); p(2, 'BLOCKS');
    for (let b = 0; b < r.int(4); b++) {
      p(0, 'BLOCK'); p(8, '0'); p(2, `B${b}`); p(70, 0); p(10, 0); p(20, 0); p(30, 0); p(3, `B${b}`);
      for (let i = 0; i < r.int(5); i++) { if (r.chance(0.4)) { p(0, 'INSERT'); p(8, '0'); p(2, `B${r.int(4)}`); p(10, num(r)); p(20, num(r)); if (r.chance(0.3)) { p(70, r.int(1000)); p(71, r.int(1000)); } } else entity(r.pick(ENT)); }
      p(0, 'ENDBLK'); p(8, '0');
    }
    p(0, 'ENDSEC');
  }
  p(0, 'SECTION'); p(2, 'ENTITIES');
  for (let i = 0; i < r.int(30); i++) entity(r.pick(ENT));
  p(0, 'ENDSEC');
  if (r.chance(0.5)) { p(0, 'SECTION'); p(2, 'OBJECTS'); p(0, 'DICTIONARY'); p(5, 'C'); p(3, r.pick(['ACAD_GROUP', 'VOLTCAD_UID', 'X'])); p(350, 'D'); p(0, 'XRECORD'); p(5, 'D'); p(330, 'C'); for (let i = 0; i < r.int(20); i++) p(r.pick([1, 70, 40, 300, 1000]), num(r)); p(0, 'ENDSEC'); }
  if (!r.chance(0.1)) p(0, 'EOF');
  return L.join(r.chance(0.2) ? '\r\n' : '\n') + '\n';
}

/** Rastgele STEP/IFC (geçerli başlık + rastgele örnekler; döngüsel ve sallanan başvurular, iç içe listeler, kaçışlı dizgiler) */
export function generateStep(r) {
  const T = ['IFCPROJECT', 'IFCSITE', 'IFCBUILDING', 'IFCBUILDINGSTOREY', 'IFCSPACE', 'IFCWALL', 'IFCLOCALPLACEMENT', 'IFCAXIS2PLACEMENT3D', 'IFCCARTESIANPOINT', 'IFCDIRECTION', 'IFCRELAGGREGATES', 'IFCRELCONTAINEDINSPATIALSTRUCTURE', 'IFCPRODUCTDEFINITIONSHAPE', 'IFCSHAPEREPRESENTATION', 'IFCEXTRUDEDAREASOLID', 'IFCRECTANGLEPROFILEDEF', 'IFCPOLYLINE', 'IFCARBITRARYCLOSEDPROFILEDEF', 'IFCSIUNIT', 'IFCUNITASSIGNMENT', 'IFCMAPPEDITEM', 'IFCREPRESENTATIONMAP', 'IFCFACETEDBREP', 'IFCCLOSEDSHELL', 'IFCFACE', 'IFCPOLYLOOP', 'IFCBOOLEANCLIPPINGRESULT', 'IFCPROPERTYSET', 'IFCPROPERTYSINGLEVALUE', 'IFCQUANTITYAREA'];
  const n = 1 + r.int(60);
  const val = (d = 0) => {
    const k = r.int(12);
    if (k < 3) return `#${1 + r.int(n + 3)}`;
    if (k === 3) return String(num(r));
    if (k === 4) return r.pick(["'abc'", "'\\X2\\00E7\\X0\\'", "'\\X4\\0010FFFF\\X0\\'", "'\\X4\\FFFFFFFF\\X0\\'", "'\\S\\'", "'O''N'", "'unterminated", "'\\X\\'"]);
    if (k === 5) return r.pick(['.T.', '.F.', '.ELEMENT.', '.']);
    if (k === 6) return r.pick(['$', '*']);
    if (k === 7 && d < 6) return `(${Array.from({ length: r.int(5) }, () => val(d + 1)).join(',')})`;
    if (k === 8) return `IFCLABEL(${val(d + 1)})`;
    if (k === 9) return '"0A1"';
    return String(r.int(10));
  };
  let s = "ISO-10303-21;\nHEADER;\nFILE_DESCRIPTION(('ViewDefinition'),'2;1');\nFILE_NAME('f.ifc','2026-01-01T00:00:00',(''),(''),'','','');\n";
  s += `FILE_SCHEMA(('${r.pick(['IFC4', 'IFC2X3', 'IFC4X3', ''])}'));\nENDSEC;\nDATA;\n`;
  for (let i = 1; i <= n; i++) s += `#${i}=${r.pick(T)}(${Array.from({ length: r.int(10) }, () => val()).join(',')});\n`;
  return s + (r.chance(0.9) ? 'ENDSEC;\nEND-ISO-10303-21;\n' : '');
}

/**
 * Üstel açılan IFC: her düzey bir sonrakini fan kez çağırır (kind: map IfcMappedItem, union IfcBooleanResult, profile
 * IfcCompositeProfileDef, derived IfcDerivedProfileDef + bileşik, curve IfcCompositeCurve). products eleman aynı şekli
 * paylaşır; son eleman tek IfcBlock'tur.
 */
export function nestedMappedIfc({ kind = 'map', levels = 16, fan = 10, products = 1 } = {}) {
  let id = 20;
  const L = ["#1=IFCCARTESIANPOINT((0.,0.,0.));", '#2=IFCAXIS2PLACEMENT3D(#1,$,$);', '#3=IFCBLOCK(#2,1.,1.,1.);', '#4=IFCCARTESIANTRANSFORMATIONOPERATOR3D($,$,#1,1.,$);', '#5=IFCLOCALPLACEMENT($,#2);',
    '#6=IFCRECTANGLEPROFILEDEF(.AREA.,$,$,1.,1.);', '#7=IFCCARTESIANPOINT((1.,0.));', '#8=IFCPOLYLINE((#1,#7));', '#9=IFCDIRECTION((0.,0.,1.));', '#10=IFCCARTESIANTRANSFORMATIONOPERATOR2D($,$,#1,1.);'];
  const add = (s) => { L.push(`#${id}=${s};`); return `#${id++}`; };
  const rep = (n, f) => Array.from({ length: n }, f);
  let items;
  if (kind === 'map') {
    items = ['#3'];
    for (let l = 0; l < levels; l++) { const m = add(`IFCREPRESENTATIONMAP(#2,${add(`IFCSHAPEREPRESENTATION($,'Body','Brep',(${items.join(',')}))`)})`); items = rep(fan, () => add(`IFCMAPPEDITEM(${m},#4)`)); }
  } else if (kind === 'union') { // iki işlenenli: fan yerine fan/3 kat düzey (derinlik 16'da kesilir), bir düzeyde çok öğe
    let x = '#3';
    for (let l = 0; l < 15; l++) x = add(`IFCBOOLEANRESULT(.UNION.,${x},${x})`);
    items = rep(fan * 10, () => x);
  } else {
    let p = kind === 'curve' ? '#8' : '#6';
    for (let l = 0; l < levels; l++) {
      if (kind === 'curve') { const c = p; p = add(`IFCCOMPOSITECURVE((${rep(fan, () => add(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,.T.,${c})`)).join(',')}),.F.)`); }
      else if (kind === 'derived' && l % 2) p = add(`IFCDERIVEDPROFILEDEF(.AREA.,$,${p},#10,$)`);
      else p = add(`IFCCOMPOSITEPROFILEDEF(.AREA.,$,(${rep(fan, () => p).join(',')}),$)`);
    }
    if (kind === 'curve') p = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,${p})`);
    items = [add(`IFCEXTRUDEDAREASOLID(${p},#2,#9,1.)`)];
  }
  const shape = (its) => add(`IFCPRODUCTDEFINITIONSHAPE($,$,(${add(`IFCSHAPEREPRESENTATION($,'Body','MappedRepresentation',(${its.join(',')}))`)}))`);
  const s1 = shape(items), s2 = shape(['#3']);
  for (let k = 0; k < products; k++) add(`IFCWALL('g${k}',$,'w',$,$,#5,${s1},$,$)`);
  add(`IFCWALL('son',$,'w',$,$,#5,${s2},$,$)`);
  return `ISO-10303-21;\nHEADER;\nFILE_SCHEMA(('IFC4'));\nENDSEC;\nDATA;\n${L.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** Rastgele PDF içerik akışı (yol işleçleri, uç sayılar, metin, dönüşüm, kesik çizgi) */
export function generatePdfContent(r) {
  const ops = [];
  const n = () => (r.chance(0.04) ? r.pick(['340282346638528859811704183484516925440', '-99999999999999999999', '0', '0.0000000001', '99999999', '-0']) : (r.next() * 600 - 50).toFixed(r.int(4)));
  const cnt = r.int(r.chance(0.05) ? 400 : 40);
  for (let i = 0; i < cnt; i++) {
    const k = r.int(10);
    if (k < 6) { // alt yol: m + (l | c | v | y | h)* + boyama (yay/daire uydurma, birleştirme ve tarama yollarını sürer)
      const segs = [`${n()} ${n()} m`];
      for (let j = 0, m = 1 + r.int(r.chance(0.05) ? 500 : 12); j < m; j++) {
        const q = r.int(8);
        segs.push(q < 4 ? `${n()} ${n()} l` : q < 7 ? `${n()} ${n()} ${n()} ${n()} ${n()} ${n()} c` : r.pick(['h', `${n()} ${n()} ${n()} ${n()} v`, `${n()} ${n()} ${n()} ${n()} y`]));
      }
      if (r.chance(0.2)) segs.push(`${n()} ${n()} ${n()} ${n()} re`);
      segs.push(r.pick(['S', 'S', 's', 'f', 'F', 'f*', 'B', 'b', 'n', 'W n']));
      ops.push(segs.join('\n'));
    } else if (k === 6) ops.push(r.chance(0.5) ? 'q' : 'Q');
    else if (k === 7) ops.push(r.chance(0.5) ? `${n()} 0 0 ${n()} ${n()} ${n()} cm` : `${(r.next() * 2 - 1).toFixed(3)} ${(r.next() * 2 - 1).toFixed(3)} ${(r.next() * 2 - 1).toFixed(3)} ${(r.next() * 2 - 1).toFixed(3)} 0 0 cm`);
    else if (k === 8) ops.push(`[${Array.from({ length: r.int(6) }, n).join(' ')}] ${n()} d ${n()} w ${r.next().toFixed(2)} ${r.next().toFixed(2)} ${r.next().toFixed(2)} RG`);
    else ops.push(`BT /F1 ${n()} Tf ${n()} ${n()} Td (${r.pick(['A1', 'X', '\\(', 'Ç'])}) Tj ET`);
  }
  return ops.join('\n');
}

/** Test PDF yazıcı (tests/pdfimport2.test.js makePdf'in sadeleştirilmiş eşi): sıkıştırmasız içerik, Helvetica */
export function makePdf(contents) {
  const objs = [];
  const firstPage = 4;
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${contents.map((_, i) => `${firstPage + i * 2} 0 R`).join(' ')}] /Count ${contents.length} >>`;
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  contents.forEach((c, i) => {
    const pn = firstPage + i * 2;
    objs[pn] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pn + 1} 0 R >>`;
    objs[pn + 1] = `<< /Length ${Buffer.byteLength(c, 'latin1')} >>\nstream\n${c}\nendstream`;
  });
  let out = '%PDF-1.5\n';
  const offs = [];
  for (let i = 1; i < objs.length; i++) { offs[i] = Buffer.byteLength(out, 'latin1'); out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offs.slice(1).map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return fromLatin1(out);
}

/** Rastgele LISP / SCR kaynağı */
export function generateLisp(r, d = 0) {
  const k = r.int(10);
  if (k < 3 && d < 30) return `(${Array.from({ length: r.int(6) }, () => generateLisp(r, d + 1)).join(' ')})`;
  if (k === 3) return r.pick(['"str"', '"esc\\"q"', '"\\n"', '"unterminated', ';|blok|;', '; yorum\n', "'", '.', '1.5e3', '-7', '99999999999999999999999', 'nil', 'T', 'setq', 'command', '"_LINE"']);
  if (k === 4) return r.pick(['(', ')', '((', '))', ' . ']);
  return r.pick(['a', 'b', 'x', '+', 'defun', 'c:foo', '0,0', '10,10', '_LINE', '^C', '']);
}

/** Rastgele CSV (tırnaklar, ayraçlar, satır sonları) */
export function generateCsv(r) {
  const cells = ['a', '1', '1,5', '"q""x"', '"', '"çok\nsatır"', '', ' ', 'İ', '=1+1', '-1e308', 'X;Y', '\t'];
  const sep = r.pick([';', ',', '\t']);
  return Array.from({ length: 1 + r.int(40) }, () => Array.from({ length: r.int(12) }, () => r.pick(cells)).join(sep)).join(r.pick(['\n', '\r\n', '\r']));
}

// ---------------------------------------------------------------- zip yardımcıları

/** zip girdilerinden birinin metnini mutasyona uğratıp yeniden paketler (sıkıştırılmış baytları bozmaktan daha derin kapsam) */
function mutateZipEntry(zipBytes, r, pickName = () => true) {
  let files;
  try { files = unzipSync(zipBytes); } catch { return mutateBytes(zipBytes, r); }
  const names = Object.keys(files).filter(pickName);
  if (!names.length) return mutateBytes(zipBytes, r);
  const n = r.pick(names);
  files[n] = strToU8(mutateText(strFromU8(files[n]), r));
  if (r.chance(0.15)) files[r.pick(['../../evil.txt', '/abs/path', 'C:\\x', 'a/../../b', 'constructor', 'toString', PROTO_PLACEHOLDER])] = strToU8('x');
  return protoNames(zipSync(files));
}

// fflate zipSync düz nesne alır; '__proto__' anahtarı orada kurulamaz. Aynı uzunlukta yer tutucu ad yazılır ve baytlarda
// '__proto__' ile değiştirilir (yerel başlık + merkezi dizin). Okuyucuların prototip kirliliğine karşı sınanması için.
const PROTO_PLACEHOLDER = 'XXPROTOXX';
export function protoNames(z) {
  const out = new Uint8Array(z), a = strToU8(PROTO_PLACEHOLDER), b = strToU8('__proto__');
  for (let i = 0; i + a.length <= out.length; i++) { let m = true; for (let j = 0; m && j < a.length; j++) m = out[i + j] === a[j]; if (m) out.set(b, i); }
  return out;
}

/** Yerel başlık + merkezi dizinde boyutları yalan söyleyen (zip bombası benzeri) arşiv: deflate verisi `realSize` bayt açılır */
export function lyingZip(name, realSize, declared, { compress = true } = {}) {
  const real = new Uint8Array(realSize).fill(0x41);
  const z = zipSync({ [name]: [real, { level: compress ? 9 : 0 }] });
  const out = new Uint8Array(z);
  const dv = new DataView(out.buffer);
  // yerel başlık: 22 = açılmış boyut; merkezi dizin: imza 0x02014b50, +24 açılmış boyut
  if (dv.getUint32(0, true) === 0x04034b50) dv.setUint32(22, declared >>> 0, true);
  for (let i = 0; i + 4 <= out.length; i++) if (dv.getUint32(i, true) === 0x02014b50) { dv.setUint32(i + 24, declared >>> 0, true); break; }
  return out;
}

// ---------------------------------------------------------------- hedefler

let libredwg = null;
async function getLibreDwg() {
  if (!libredwg) {
    const m = await import('@mlightcad/libredwg-web');
    const base = await m.LibreDwg.create(fileURLToPath(new URL('../../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
    // okuma aşaması bildirilir: askı LibreDWG'nin (WASM) içindeyse 'wasm-hang' (uygulamada işçi bekçisi keser), değilse bizim hatamız
    const lib = Object.create(base);
    lib.dwg_read_data = (...a) => { globalThis.__fuzzStage?.('libredwg'); try { return base.dwg_read_data(...a); } finally { globalThis.__fuzzStage?.(''); } };
    libredwg = { lib, consts: { Dwg_File_Type: m.Dwg_File_Type, Dwg_Object_Type: m.Dwg_Object_Type } };
  }
  return libredwg;
}

export { getLibreDwg as fuzzLibreDwg };

export const TARGETS = [
  ...MORE_TARGETS,
  {
    name: 'dxf-js', // saf JS DXF tarayıcıları: dxfscan, dxfpass (geçiş verisi), $USERI, tek CR düzeltme
    async setup() { return { seeds: ['test3d.dxf', 'layout_test.dxf'].map((n) => latin1(readSample(n))) }; },
    make: (r, c) => (r.chance(0.3) ? generateDxf(r) : mutateText(r.pick(c.seeds), r)),
    async run(text) {
      const { scanDxf } = await import('../../src/dwg/dxfscan.js');
      const { scanDxfPass, readDxfText, dxfPassFromBuffer } = await import('../../src/dxfpass.js');
      const { dxfUserInts } = await import('../../src/sysvars.js');
      const { fixLoneCr } = await import('../../src/filename.js');
      const u8 = fromLatin1(text);
      scanDxf(text);
      const t = readDxfText(u8);
      if (t) scanDxfPass(t);
      dxfPassFromBuffer(ab(u8));
      dxfUserInts(u8);
      fixLoneCr(ab(u8));
    },
  },
  {
    name: 'dxf-wasm', // LibreDWG (WASM) DXF okuma + parsecore + CadDocument.load (işçi yolu)
    slow: true,
    async setup() { await getLibreDwg(); return { seeds: ['test3d.dxf', 'layout_test.dxf'].map((n) => latin1(readSample(n))) }; },
    make: (r, c) => (r.chance(0.4) ? generateDxf(r) : mutateText(r.pick(c.seeds), r)),
    async run(text) {
      const { lib, consts } = await getLibreDwg();
      const { parseDrawing } = await import('../../src/parsecore.js');
      const { CadDocument } = await import('../../src/document.js');
      let db;
      try { db = parseDrawing(lib, consts, 'fuzz.dxf', ab(fromLatin1(text))); } catch (err) { if (/okunamad|desteklenmeyen|bozuk/i.test(err?.message)) return; throw err; }
      new CadDocument().load(db, 'fuzz.dxf');
    },
  },
  {
    name: 'dwg-wasm', // LibreDWG (WASM) DWG okuma sarmalayıcısı + CadDocument.load
    slow: true,
    async setup() { await getLibreDwg(); return { seeds: [readSample('example_2018.dwg'), readSample('example_2000.dwg')] }; },
    make: (r, c) => mutateBytes(r.pick(c.seeds), r, 1 + r.int(4)),
    async run(u8) {
      const { lib, consts } = await getLibreDwg();
      const { parseDrawing } = await import('../../src/parsecore.js');
      const { CadDocument } = await import('../../src/document.js');
      let db;
      try { db = parseDrawing(lib, consts, 'fuzz.dwg', ab(u8)); } catch (err) { if (/okunamad|desteklenmeyen|bozuk/i.test(err?.message)) return; throw err; }
      new CadDocument().load(db, 'fuzz.dwg');
    },
  },
  {
    name: 'dwg-inplace', // saf JS DWG kap okuyucuları (R2000 / R2004+ yerinde düzenleme PoC'si)
    async setup() { return { seeds: [readSample('example_2018.dwg'), readSample('example_2000.dwg')] }; },
    make: (r, c) => mutateBytes(r.pick(c.seeds), r, 1 + r.int(6)),
    async run(u8) {
      const { openInplace } = await import('../../src/dwg/inplace/index.js');
      const { parseR2004 } = await import('../../src/dwg/inplace/r2004file.js');
      const { parseR2000 } = await import('../../src/dwg/inplace/r2000file.js');
      const v = latin1(u8.subarray(0, 6));
      if (v === 'AC1015') parseR2000(u8); else if (v >= 'AC1018') parseR2004(u8);
      try { openInplace(u8, { force: true }); } catch (err) { if (err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError)) return; throw err; }
    },
  },
  {
    name: 'pdf', // PDF içe aktarma (pdf.js + VoltCAD geometri katmanı); rastgele içerik akışı + bayt mutasyonu
    slow: true,
    async setup() {
      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('../../node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', import.meta.url).href;
      return { pdfjs };
    },
    make: (r) => {
      const pdf = makePdf(Array.from({ length: 1 + r.int(2) }, () => generatePdfContent(r)));
      return r.chance(0.3) ? mutateBytes(pdf, r, 1 + r.int(3)) : pdf;
    },
    async run(u8, c) {
      const { importPdf2 } = await import('../../src/pdfimport2.js');
      try { await importPdf2(ab(u8), { units: 4 }, c.pdfjs); } catch (err) { if (err?.name && /PDF|Password|Missing|Invalid|Unexpected|Format/i.test(err.name)) return; throw err; }
    },
  },
  {
    name: 'points-csv', // koordinat (CSV/TXT) içe aktarma, CSV ve katalog CSV okuyucu
    async setup() { return {}; },
    make: (r) => (r.chance(0.5) ? generateCsv(r) : mutateText('No;X;Y;Z;Açıklama\n1;100,5;200;3;A\n2;1e3;-5;0;"B; C"\n3,4,5\n', r)),
    async run(text) {
      const { importPoints } = await import('../../src/pdfimport.js');
      const { parseCsv } = await import('../../src/xlsx.js');
      const { readCatalogFile } = await import('../../src/catalog-import.js');
      importPoints(text);
      parseCsv(text);
      readCatalogFile('fuzz.csv', text);
    },
  },
  {
    name: 'lisp-scr', // AutoLISP okuyucu, .scr belirteçleyici, önizleme
    async setup() { return {}; },
    make: (r) => (r.chance(0.6) ? Array.from({ length: 1 + r.int(5) }, () => generateLisp(r)).join(r.pick([' ', '\n'])) : mutateText('(defun c:foo (/ a) (setq a "x\\"y") ;| blok |; (command "_LINE" "0,0" "10,10" "")) ; yorum\n_LINE 0,0 10,10\n\n(princ)\n', r)),
    async run(text) {
      const { read, LispError } = await import('../../src/lisp.js');
      const { parseScript } = await import('../../src/cmdengine.js');
      const { scriptPreview, lispSaves } = await import('../../src/lispguard.js');
      try { read(text); } catch (err) { if (!(err instanceof LispError)) throw err; }
      parseScript(text);
      scriptPreview(text);
      lispSaves(text);
    },
  },
  {
    name: 'vcad', // .vcad (JSON ya da zip) okuma + göç + belgeye yükleme
    async setup() {
      const { encodeVcad } = await import('../../src/vcadfile.js');
      const obj = { format: 'voltcad', version: 2, uid: 'u1', units: 4, layers: [{ name: 'A', color: '#ff0000' }], blocks: [{ name: 'B', base: [0, 0], entities: [{ type: 'LINE', layer: 'A', start: { x: 0, y: 0 }, end: { x: 1, y: 1 } }] }],
        entities: [{ type: 'LINE', layer: 'A', start: { x: 0, y: 0 }, end: { x: 10, y: 0 } }, { type: 'CIRCLE', layer: '0', center: { x: 1, y: 2 }, radius: 3 }, { type: 'INSERT', layer: '0', name: 'B', insertionPoint: { x: 5, y: 5 } }, { type: 'IMAGE', layer: '0', _src: 'data:image/png;base64,iVBORw0KGgo=' }] };
      const json = encodeVcad(obj, { zip: false }).data, zip = encodeVcad(obj, { zip: true }).data;
      return { json, zip };
    },
    make: (r, c) => (r.chance(0.5) ? mutateText(c.json, r) : r.chance(0.6) ? mutateZipEntry(c.zip, r) : mutateBytes(c.zip, r)),
    async run(input) {
      const { decodeVcad } = await import('../../src/vcadfile.js');
      const { CadDocument } = await import('../../src/document.js');
      let res;
      try { res = decodeVcad(typeof input === 'string' ? fromLatin1(input) : input); } catch (err) { if (err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError)) return; throw err; }
      try { new CadDocument().loadNative(res.obj, 'fuzz.vcad'); } catch (err) { if (/VoltCAD proje|sürüm|göç/i.test(err?.message)) return; throw err; }
    },
  },
  {
    name: 'zip', // sınırlı zip açma (vcad, XLSX), GLDF/L3D zip, eklenti paketi: zip bombası, zip-slip, prototip adları
    async setup() {
      const base = zipSync({ 'project.json': strToU8('{"a":1}'), 'media/1.png': new Uint8Array(64), 'manifest.json': strToU8('{"id":"x","main":"main.js"}'), 'main.js': strToU8('1') });
      return { base };
    },
    make: (r, c) => {
      const k = r.int(5);
      if (k === 0) return protoNames(lyingZip(r.pick(['project.json', PROTO_PLACEHOLDER, '../x', 'a.xml']), r.pick([1, 100, 4096, 1 << 20]), r.pick([0, 1, 10, 0xffffffff, 0x7fffffff]), { compress: r.chance(0.7) }));
      return r.chance(0.5) ? mutateZipEntry(c.base, r) : mutateBytes(c.base, r);
    },
    async run(u8) {
      const { unzipLimited, ZipLimitError } = await import('../../src/zipsafe.js');
      const { unzipEntries } = await import('../../src/light/gldf.js');
      const { parsePluginPackage } = await import('../../src/plugin-host.js');
      const ok = (err) => err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError);
      try {
        const files = unzipLimited(u8, { maxEntryBytes: 8 << 20, maxTotalBytes: 16 << 20 });
        if (Object.getPrototypeOf(files) !== null && Object.getPrototypeOf(files) !== Object.prototype) throw new Error('FUZZ: zip girdisi sonuç nesnesinin prototipini değiştirdi');
        for (const [k, v] of Object.entries(files)) if (!(v instanceof Uint8Array)) throw new Error(`FUZZ: girdi ${k} Uint8Array değil`);
      } catch (err) { if (err instanceof ZipLimitError || (ok(err) && !/^FUZZ/.test(err.message))) { /* beklenen */ } else throw err; }
      try { unzipEntries(u8, 'GLDF'); } catch (err) { if (!ok(err)) throw err; }
      try { parsePluginPackage('p.zip', u8); } catch (err) { if (!ok(err)) throw err; }
    },
  },
  {
    name: 'ifc', // IFC STEP okuyucu + anlamsal model (yerleşim zinciri, geometri, mahaller)
    async setup() {
      const { sampleIfc } = await import('../../src/ifc/sample.js');
      return { seeds: [sampleIfc().text, sampleIfc({ schema: 'IFC2X3', unit: 'm' }).text, latin1(readSample('ornek-ofis.ifc'))] };
    },
    make: (r, c) => {
      if (r.chance(0.25)) return generateStep(r);
      if (r.chance(0.01)) { const s = nestedMappedIfc({ kind: r.pick(['map', 'union', 'profile', 'derived', 'curve']), levels: 1 + r.int(17), fan: 1 + r.int(12), products: 1 + r.int(2) }); return r.chance(0.5) ? mutateText(s, r) : s; }
      let s = r.pick(c.seeds);
      if (r.chance(0.5)) { // başvuru mutasyonu: #a → #b (döngü ve tür karışıklığı üretir)
        const refs = s.match(/#\d+/g) || [];
        for (let k = 0; k < 1 + r.int(6) && refs.length; k++) { const from = r.pick(refs), to = r.pick(refs); const i = s.indexOf(from, r.int(s.length)); if (i >= 0) s = s.slice(0, i) + to + s.slice(i + from.length); }
      }
      return r.chance(0.7) ? mutateText(s, r) : s;
    },
    async run(text) {
      const { loadModelSteps } = await import('../../src/ifc/model.js');
      const { parseStep } = await import('../../src/ifc/step.js');
      try { parseStep(text); } catch (err) { if (/ISO-10303-21/.test(err?.message)) return; throw err; }
      const it = loadModelSteps(text, { name: 'fuzz.ifc' });
      for (;;) { const s = it.next(); if (s.done) break; }
    },
  },
  {
    name: 'xlsx', // XLSX okuyucu (catalog-import readXlsx / readWorkbook), XML ayrıştırıcı, BMEcat
    async setup() {
      const { writeXlsx } = await import('../../src/xlsx.js');
      const x = writeXlsx([{ name: 'Sayfa1', rows: [['A', 'B', 'C'], [1, 2.5, 'çay'], ['=x', true, null]] }, { name: 'S2', rows: [['q']] }]);
      return { xlsx: x instanceof Uint8Array ? x : new Uint8Array(x), bmecat: '<?xml version="1.0"?><!DOCTYPE BMECAT [<!ENTITY a "b">]><BMECAT version="2005"><HEADER><CATALOG><CURRENCY>EUR</CURRENCY></CATALOG></HEADER><T_NEW_CATALOG><PRODUCT><SUPPLIER_PID>1</SUPPLIER_PID><PRODUCT_DETAILS><DESCRIPTION_SHORT>MCB &amp; B16</DESCRIPTION_SHORT></PRODUCT_DETAILS></PRODUCT></T_NEW_CATALOG></BMECAT>' };
    },
    make: (r, c) => (r.chance(0.2) ? mutateText(c.bmecat, r) : r.chance(0.75) ? mutateZipEntry(c.xlsx, r, (n) => /\.xml$/.test(n)) : mutateBytes(c.xlsx, r)),
    async run(input) {
      const { readWorkbook } = await import('../../src/xlsx.js');
      const { readCatalogFile } = await import('../../src/catalog-import.js');
      const ok = (err) => err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError);
      if (typeof input === 'string') { readCatalogFile('fuzz.xml', input); return; }
      try { readWorkbook(input); } catch (err) { if (!ok(err)) throw err; }
      try { readCatalogFile('fuzz.xlsx', input); } catch (err) { if (!ok(err)) throw err; }
    },
  },
  {
    name: 'ole', // OLE2FRAME ikili veri (onaltılık), DXF ham gövdesi, DWG nesnesi
    async setup() {
      const hdr = new Uint8Array(160); const dv = new DataView(hdr.buffer);
      [[0, 10], [10, 10], [10, 0], [0, 0]].forEach(([x, y], i) => { dv.setFloat64(2 + i * 24, x, true); dv.setFloat64(10 + i * 24, y, true); });
      hdr.set(strToU8('Excel.Sheet.8'), 120);
      return { hdr };
    },
    make: (r, c) => mutateBytes(c.hdr, r),
    async run(u8) {
      const { bytesToHex, hexToBytes, headerCorners, transformHeader, transformRawOle, olePairsFromDwg, oleInfo, rawOleHex, oleLabel } = await import('../../src/ole.js');
      const hex = bytesToHex(u8);
      hexToBytes(hex); headerCorners(u8); transformHeader(u8, [1, 0, 0, 1, 5, 5]);
      const body = [[100, 'AcDbEntity'], [100, 'AcDbOle2Frame'], [70, '2'], [3, 'Excel'], [10, '0'], [20, '10'], [11, '10'], [21, '0']];
      for (let p = 0; p < hex.length; p += 254) body.push([310, hex.slice(p, p + 254)]);
      rawOleHex(body); transformRawOle(body, [0, 1, -1, 0, 3, 4]);
      const e = { type: 'OLE2FRAME', binaryData: hex, oleClient: 'Excel', leftUpPoint: { x: 0, y: 1 }, rightDownPoint: { x: 1, y: 0 } };
      olePairsFromDwg(e, { m: [2, 0, 0, 2, 0, 0] });
      oleLabel(oleInfo(e)); oleLabel(oleInfo({ type: 'OLE2FRAME', _pass: { raw: body } }));
    },
  },
  {
    name: 'acis', // 3DSOLID / REGION SAT metni ve SAB ikili (DXF/DWG içinden) → topoloji → üçgenleme
    async setup() {
      const F = await import('../acis3d-fixtures.js');
      const sat = [F.cube(), F.cylinder(), F.sphere(), F.plateWithHole(), F.cone(), F.torus(), F.withSpline()].map((x) => x.B.sat(700));
      return { sat, sab: sat.map((s) => F.satToSab(s)) };
    },
    make: (r, c) => (r.chance(0.6) ? mutateText(r.pick(c.sat), r) : mutateBytes(r.pick(c.sab), r)),
    async run(input) {
      const { loadAcis } = await import('../../src/acis/sat.js');
      const { tessellateModel } = await import('../../src/acis/tess.js');
      let m;
      try { m = loadAcis(input); } catch (err) { if (/^SA[TB]:|bounds of the DataView/.test(err?.message)) return; throw err; }
      tessellateModel(m, { angle: 15, maxTris: 200000 });
    },
  },
  {
    name: 'light', // fotometri (LDT, IES), L3D / GLDF (XML + OBJ + MTL), IDS XML, PVsyst PAN/OND
    async setup() {
      const G = await import('../gldf-fixtures.js');
      const pan = 'PVObject_=pvModule\n  Version=7.2\n  PVObject_Commercial=pvCommercial\n    Manufacturer=ORNEK\n    Model=X-500\n  End of PVObject pvCommercial\n  Technol=mtSiMono\n  PNom=500.0\n  Isc=13.9\n  Voc=45.5\n  Imp=13.1\n  Vmp=38.2\n  muISC=6.9\n  NCelS=66\nEnd of PVObject pvModule\n';
      const ids = '<ids xmlns:xs="http://www.w3.org/2001/XMLSchema"><info><title>t</title></info><specifications><specification name="a" ifcVersion="IFC4"><applicability minOccurs="1"><entity><name><simpleValue>IFCWALL</simpleValue></name></entity></applicability><requirements><attribute><name><simpleValue>Name</simpleValue></name><value><xs:restriction base="xs:string"><xs:pattern value="W[0-9]+"/></xs:restriction></value></attribute></requirements></specification></specifications></ids>';
      return { texts: [['ldt', G.isoLdt()], ['ies', G.spotIes()], ['pan', pan], ['ids', ids], ['structure', G.structureXml({ joint: true })], ['product', G.productXml()], ['obj', G.boxObj()], ['mtl', G.BOX_MTL]], l3d: G.l3dBytes(), gldf: G.gldfBytes() };
    },
    make: (r, c) => {
      if (r.chance(0.35)) { const k = r.pick(['l3d', 'gldf']); return [k, r.chance(0.8) ? mutateZipEntry(c[k], r) : mutateBytes(c[k], r)]; }
      const [k, s] = r.pick(c.texts);
      if (k === 'ids' && r.chance(0.6)) { // desen: üstel geri izleme adayları
        const p = Array.from({ length: 1 + r.int(5) }, () => r.pick(['(a+)+', '(.*)*', '(\\w|\\d)+', '([a-z]*)*x', 'W[0-9]+', '.{1,50}', '(a?){30}', '[^/]+/.+', '(', ')', '|', '\\i\\c*', '[a-z-[aeiou]]', '{3}'])).join('');
        return [k, s.replace('W[0-9]+', p)];
      }
      return [k, mutateText(s, r)];
    },
    async run([k, x], c) {
      const ok = (err) => err instanceof Error && !(err instanceof TypeError) && !(err instanceof RangeError);
      try {
        if (k === 'ldt' || k === 'ies') { const { parsePhotometry, luminousFlux } = await import('../../src/photometry.js'); luminousFlux(parsePhotometry(x, 'f.' + k)); }
        else if (k === 'pan') { const { readPanOnd } = await import('../../src/pv/import-panond.js'); readPanOnd(x, { fileName: 'f.pan' }); }
        else if (k === 'ids') {
          const I = await import('../../src/ifc/ids.js');
          const D = I.parseIds(x);
          c.view ||= I.ifcView((await import('../../src/ifc/sample.js')).sampleIfc().text);
          I.validateIds(D, c.view, { patternBudget: 2e6 });
        }
        else if (k === 'product') (await import('../../src/light/gldf.js')).parseProductXml(x);
        else if (k === 'gldf') (await import('../../src/light/gldf.js')).readGldf(x);
        else {
          const L = await import('../../src/light/l3d.js');
          if (k === 'structure') L.parseStructureXml(x); else if (k === 'obj') L.parseObj(x); else if (k === 'mtl') L.parseMtl(x); else L.buildMesh(L.readL3d(x));
        }
      } catch (err) { if (!ok(err)) throw err; }
    },
  },
  {
    name: 'tekrar', // tek belirtecin on binlerce kez yinelenmesi: karesel / üstel süre ve derin özyineleme arar
    maxCaseMs: 4000,
    async setup() { const c = {}; for (const [k] of REPEAT) c[k] ||= k === 'light' ? null : await targetByName(k).setup(); return c; },
    make: (r) => { const [k, pre, wrap] = r.pick(REPEAT); const tok = r.pick(REPEAT_TOKENS) + (r.chance(0.2) ? r.pick(REPEAT_TOKENS) : ''); return [k, wrap, (r.chance(0.7) ? pre : '') + tok.repeat(Math.ceil(120000 / tok.length))]; },
    async run([k, wrap, s], c) { await targetByName(k).run(wrap ? [wrap, s] : s, c[k]); },
  },
];

// yineleme hedefi: [hedef, önek, light türü?]
const REPEAT = [['dxf-js', '  0\nSECTION\n  2\nENTITIES\n  0\nLINE\n'], ['points-csv', ''], ['lisp-scr', ''], ['vcad', '{"format":"voltcad","version":2,"entities":['], ['ifc', 'ISO-10303-21;\nHEADER;ENDSEC;\nDATA;\n'], ['xlsx', '<BMECAT>'], ['acis', '700 0 1 0\n@5 VCAD1 @4 ACIS @3 Sat\n1 1e-6 1e-10\n'],
  ['light', '', 'ldt'], ['light', 'IES:LM-63-2019\n', 'ies'], ['light', 'PVObject_=pvModule\n', 'pan'], ['light', '<ids>', 'ids'], ['light', '<Luminaire>', 'structure'], ['light', '<Root>', 'product'], ['light', '', 'obj'], ['light', '', 'mtl']];
const REPEAT_TOKENS = ['<', '<!--', '<![CDATA[', '<?', '<!DOCTYPE', '<!DOCTYPE [', '<a ', '<a b="', "<a b='", '</a', '<a>', '<a/b', '<a>x</a>', '&', '&#', '&a;', '&amp;', '"', "'", '""', '(', ')', '()', ';|', '|;', ';', '\\', '\\X2\\', '\\X4\\', "'\\S\\", '/*', '*/', '#1=', '#1=A(', '#1=A();\n', '#1\n', 'DATA(', '1;2;3\n', '\n', '\r', '\r\n', ' ', '\t', '  0\nLINE\n', '102\n{A\n', '1001\nA\n', '1002\n{\n', '310\nAB\n', '  0\nVERTEX\n', '9\n$USERI1\n', '{', '}', '[', ']', '{"a":', '1', '1.', '-', '.', "'(", '(setq a ', '(command "', '^', '_LINE ', '%%d', '@9 ', '$1 ', 'face $1 #\n', 'f 1 2 3\n', 'g a\n', 'v 1 2 3\n', 'newmtl a\n', 'PVObject_=a\n', ' PVObject_X=a\n', 'TILT=', '[MORE] a\n', '<sheet name="a" id="b"/>', '<row><c><v>1</v></c></row>'];

export const targetByName = (n) => TARGETS.find((t) => t.name === n);
export { concat };
