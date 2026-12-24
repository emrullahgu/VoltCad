// DXF'ten açılan ACAD_TABLE: libredwg-web, önizleme verisi (92 / 310) taşıyan tablonun AcDbBlockReference / AcDbTable gruplarını
// okuyamaz (konum 0, blok adı boş): tablo ekranda görünmez, sürüm değiştiren kayıtta kaybolurdu. Grafik bloğunun adı, konum ve yön
// ham metinden tamamlanır; gerisini src/dxfcompat.js yapar (blok + INSERT, DWG'deki gibi). Saf JS, DOM yok.
import { decodeU } from './upgrade.js';
import { normHandle } from '../dxfident.js';

/** Ham metindeki ACAD_TABLE kayıtları: tutamaç → {name, p: [x, y, z], d: [x, y, z]} */
export function scanTables(text) {
  const out = new Map(), re = /(?:^|\n)[ \t]*0[ \t]*\r?\nACAD_TABLE[ \t]*\r?\n/g;
  for (let m; (m = re.exec(text));) {
    const r = { name: '', p: [0, 0, 0], d: [1, 0, 0] };
    let i = re.lastIndex, h = '', sub = '';
    const line = () => { let e = text.indexOf('\n', i); if (e < 0) e = text.length; const s = text.slice(i, text[e - 1] === '\r' ? e - 1 : e); i = e + 1; return s; };
    while (i < text.length) {
      const c = parseInt(line(), 10), v = line();
      if (!(c > 0)) break; // sonraki kayıt (0) ya da bozuk satır
      if (c === 100) sub = v.trim();
      else if (c === 5 && !h) h = normHandle(v) || '';
      else if (sub === 'AcDbBlockReference') { if (c === 2) r.name = decodeU(v.trim()); else if (c === 10 || c === 20 || c === 30) r.p[c / 10 - 1] = parseFloat(v) || 0; }
      else if (sub === 'AcDbTable') { if (c === 11 || c === 21 || c === 31) r.d[(c - 11) / 10] = parseFloat(v) || 0; if (c === 31 || c === 171) break; } // hücreler okunmaz
    }
    if (h && r.name) out.set(h, r);
  }
  return out;
}

/** Blok adı okunamamış ACAD_TABLE varlıklarını tamamla (model, pafta ve blok içi). @returns {number} tamamlanan */
export function fillTables(db, text) {
  const bad = [];
  for (const list of [db.entities, ...(db.tables?.BLOCK_RECORD?.entries || []).map((b) => b.entities)]) for (const e of list || []) if (e?.type === 'ACAD_TABLE' && !e.name && !e.blockRecordHandle) bad.push(e);
  if (!bad.length) return 0;
  const T = scanTables(text);
  let n = 0;
  for (const e of bad) {
    const r = T.get(normHandle(e.handle));
    if (!r) continue;
    e.name = r.name; e.startPoint = { x: r.p[0], y: r.p[1], z: r.p[2] }; e.directionVector = { x: r.d[0], y: r.d[1], z: r.d[2] };
    n++;
  }
  return n;
}
