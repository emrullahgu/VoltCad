// DWG R2000 kaydında nesnesi yazılan ama özelliği taşınamayanların sayımı (saf mantık)
// Çağıran: src/dwg/pipeline.js writeDwgFromDxf → kayıt raporunun notları. Belge: docs/features/dwgwrite.md
import { N_ } from '../i18n.js';
import { dwgMsg } from './r2000.js';
import { parseDxfPairs, dxfRecords } from './forkprep.js';

/** @param {string} text VoltCAD DXF 2004 çıktısı; native: çatal LibreDWG yazıcısı (3DFACE gizli kenarını yitirir); rgbLeft: indeksi yazılamayan gerçek renkli nesne sayısı (ayrıca not edilir); fill: DXF'e hiç yazılmayan MTEXT arka planı sayısı @returns {string[]} */
export function r2000LossNotes(text, { native = false, rgbLeft = 0, fill = 0 } = {}) {
  let rgb = 0, alpha = 0, layAlpha = 0, region = 0, bg = fill || 0, edge = 0;
  const P = parseDxfPairs(text);
  for (const r of dxfRecords(P)) {
    if (r.section !== 'ENTITIES' && r.section !== 'BLOCKS' && r.type !== 'LAYER') continue;
    let sub = '', a = 0, b = 0, c = 0;
    for (let k = r.s + 1; k < r.e && P[k][0] < 1000; k++) {
      const [g, v] = P[k];
      if (g === 100) sub = v.trim();
      else if (g === 420 && (sub === 'AcDbEntity' || sub === 'AcDbLayerTableRecord')) a = 1;
      else if (g === 440 && sub === 'AcDbEntity' && Number(v)) b = 1;
      else if (g === 90 && sub === 'AcDbMText' && Number(v) & 3) c = 1;
      else if (g === 70 && sub === 'AcDbFace' && native && Number(v) & 15) edge++;
    }
    // XDATA: saydam katman (AcCmTransparency, 0x02 + opaklık) ve VoltCAD bölgesinin ilk halkası (src/ext/region.js)
    for (let k = r.s + 1; k + 1 < r.e; k++) {
      const [g, v] = P[k], w = P[k + 1];
      if (r.type === 'LAYER' && g === 1001 && v.trim() === 'AcCmTransparency' && w[0] === 1071 && (Number(w[1]) & 0xff) < 255) layAlpha++;
      else if (r.type === 'LWPOLYLINE' && g === 1000 && v.trim() === '_region' && /^R\d+\|0\|/.test(w[1].trim())) region++;
    }
    rgb += a; alpha += b; bg += c;
  }
  rgb = Math.max(0, rgb - rgbLeft);
  const n = [];
  if (rgb) n.push(dwgMsg(N_('{n} nesne ya da katmanın gerçek rengi R2000\'de yok; en yakın renk indeksi yazıldı'), { n: rgb }));
  if (alpha) n.push(dwgMsg(N_('{n} nesnenin saydamlığı R2000\'de yok; yazılmadı'), { n: alpha }));
  if (layAlpha) n.push(dwgMsg(N_('{n} katmanın saydamlığı R2000\'de yok; yazılmadı'), { n: layAlpha }));
  if (region) n.push(dwgMsg(N_('{n} bölge (REGION) kapalı polyline olarak yazıldı'), { n: region }));
  if (bg) n.push(dwgMsg(N_('{n} MTEXT\'in arka planı R2000\'de yok; yazılmadı'), { n: bg }));
  if (edge) n.push(dwgMsg(N_('{n} 3DFACE\'in gizli kenar bilgisi yazılamadı (bütün kenarlar görünür)'), { n: edge }));
  return n;
}
