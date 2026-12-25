// Ölçü testleri için DXF gidiş-dönüş yardımcısı (libredwg-web + uygulamanın yükleme zinciri)
import { fileURLToPath } from 'node:url';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { parseDrawing } from '../src/parsecore.js';
let libP = null;
export async function openDxf(txt, doc = new CadDocument()) {
  const { LibreDwg, Dwg_File_Type, Dwg_Object_Type } = await import('@mlightcad/libredwg-web');
  libP ||= LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt);
  const db = parseDrawing(await libP, { Dwg_File_Type, Dwg_Object_Type }, 'x.dxf', buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length));
  doc.load(db, 'x');
  return doc;
}
/** into: içine açılacak belge (ör. komut düzeneğinin çizimi) */
export const reopen = (doc, into) => openDxf(writeDxf2004(doc), into);
export const dims = (doc) => doc.order.map((id) => doc.items.get(id).e).filter((e) => e.type === 'DIMENSION');
