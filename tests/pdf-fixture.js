// r6: küçük PDF üretici ve AutoCAD kayıt düzeninde PDFUNDERLAY'li DXF fikstürü (kamuya açık DXF başvurusuna göre elle kurulur).
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { pairsOf, textOf } from './raster-fixture.js';

/** pages: [{content, w, h, rotate}], ocgs: [{name, off}] (içerikte /OC /oc1 BDC … EMC) → Uint8Array */
export function makePdf({ pages, ocgs = [] }) {
  const o = [], n0 = 4 + ocgs.length, refs = ocgs.map((_, i) => `${4 + i} 0 R`), off = refs.filter((_, i) => ocgs[i].off);
  o[1] = `<< /Type /Catalog /Pages 2 0 R${ocgs.length ? ` /OCProperties << /OCGs [${refs.join(' ')}] /D << /Order [${refs.join(' ')}] /ON [] /OFF [${off.join(' ')}] >> >>` : ''} >>`;
  o[2] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${n0 + i * 2} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  o[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  ocgs.forEach((g, i) => { o[4 + i] = `<< /Type /OCG /Name (${g.name}) >>`; });
  pages.forEach((p, i) => {
    o[n0 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${p.w || 595} ${p.h || 842}]${p.rotate ? ` /Rotate ${p.rotate}` : ''} /Resources << /Font << /F1 3 0 R >>${ocgs.length ? ` /Properties << ${refs.map((r, k) => `/oc${k + 1} ${r}`).join(' ')} >>` : ''} >> /Contents ${n0 + i * 2 + 1} 0 R >>`;
    o[n0 + i * 2 + 1] = `<< /Length ${p.content.length} >>\nstream\n${p.content}\nendstream`;
  });
  let s = '%PDF-1.5\n'; const at = [];
  for (let i = 1; i < o.length; i++) { at[i] = s.length; s += `${i} 0 obj\n${o[i]}\nendobj\n`; }
  const x = s.length;
  s += `xref\n0 ${o.length}\n0000000000 65535 f \n${at.slice(1).map((v) => String(v).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${o.length} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new Uint8Array(Buffer.from(s, 'latin1'));
}

/** Tanımlar: plan.pdf sayfa 1 ve 2, bir de kullanılmayan tanım. body: PDFUNDERLAY gövdesi (340 hariç) */
export function underlayDxf({ body = null, body2 = null, xd = [], ver = 'AC1024' } = {}) {
  const doc = new CadDocument();
  doc.addEntities('f', [{ type: 'LINE', layer: '0', handle: 'A0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 100, y: 0, z: 0 } }]);
  const P = pairsOf(writeDxf2004(doc)), at = (f, s = 0) => { for (let i = s; i < P.length; i++) if (f(P[i], i)) return i; return -1; };
  P[at((p) => p[0] === 9 && p[1] === '$ACADVER') + 1][1] = ver;
  const ms = (() => { const i = at((p, k) => p[0] === 2 && p[1] === '*Model_Space' && P.slice(Math.max(0, k - 8), k).some((q) => q[1] === 'BLOCK_RECORD')); for (let k = i; ; k--) if (P[k][0] === 5) return P[k][1]; })();
  const S = (a) => a.map(([c, v]) => [c, String(v)]);
  const ent = (h, def, b, x = []) => S([[0, 'PDFUNDERLAY'], [5, h], [330, ms], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbUnderlayReference'], [340, def], ...b, ...x]);
  const geo = (x, y, s, r) => [[10, x], [20, y], [30, 0], [41, s], [42, s], [43, s], [50, r], [210, 0], [220, 0], [230, 1]];
  const end = (n) => at((p) => p[0] === 0 && p[1] === 'ENDSEC', at((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === n));
  P.splice(end('ENTITIES'), 0, ...ent('C10', 'D10', body || [...geo(10, 20, 25.4, 0), [280, 2], [281, 100], [282, 0]], xd),
    ...ent('C11', 'D11', body2 || [...geo(300, 0, 2540, 90), [280, 15], [281, 80], [282, 25], [11, 1], [21, 2], [11, 5], [21, 6]]));
  const nod = at((p) => p[0] === 0 && p[1] === 'DICTIONARY', at((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'OBJECTS')), root = P[nod + 1][1];
  let k = nod + 1; while (P[k][0] !== 0) k++;
  P.splice(k, 0, [3, 'ACAD_PDFDEFINITIONS'], [350, 'D00']);
  const def = (h, path, page) => [[0, 'PDFDEFINITION'], [5, h], [330, 'D00'], [100, 'AcDbUnderlayDefinition'], [1, path], [2, page]];
  P.splice(end('OBJECTS'), 0, [0, 'DICTIONARY'], [5, 'D00'], [330, root], [100, 'AcDbDictionary'], [281, '1'], [3, 'plan - 1'], [350, 'D10'], [3, 'plan - 2'], [350, 'D11'], [3, 'eski - 1'], [350, 'D12'],
    ...def('D10', '.\\pdf\\plan.pdf', '1'), ...def('D11', '.\\pdf\\plan.pdf', '2'), ...def('D12', 'eski.pdf', '1'));
  const cl = (n, cpp, f, e) => [[0, 'CLASS'], [1, n], [2, cpp], [3, 'ObjectDBX Classes'], [90, f], [91, '2'], [280, '0'], [281, e]];
  P.splice(end('CLASSES'), 0, ...cl('PDFDEFINITION', 'AcDbPdfDefinition', '1153', '0'), ...cl('PDFUNDERLAY', 'AcDbPdfReference', '4095', '1'));
  P[at((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1][1] = 'E00';
  return textOf(P);
}
