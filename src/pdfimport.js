// Vektörel PDF içe aktarma (AutoCAD PDFIMPORT benzeri): çizgiler, eğriler, dolgular ve yazılar
// pdf.js operatör listesinden geometri çıkarılır; ölçek: PDF punto -> mm -> çizim birimi.
import { unitToMeter } from './calc.js';
import { importPdf2 } from './pdfimport2.js';
import { t } from './i18n.js';
import { grouped, groupedWhy, groupedValue, commaWins, tmPair, decimalJudge } from './pv/numgroup.js';

let pdfjsPromise = null;
export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist/legacy/build/pdf.mjs').then((lib) => {
      // legacy: çağdaş derleme yalnız en yeni tarayıcılarda çalışır (Map.getOrInsertComputed, Math.sumPrecise, Uint8Array.fromBase64);
      // iOS 17 / 18 ve bir önceki Chrome'da hiçbir PDF açılmazdı. Eski derleme eksikleri kendisi tamamlar; Response.bytes dışında:
      if (typeof Response !== 'undefined') Response.prototype.bytes ??= async function bytes() { return new Uint8Array(await this.arrayBuffer()); };
      lib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/legacy/build/pdf.worker.min.mjs', import.meta.url).href;
      return lib;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; }); // bağlantı koptuysa sonraki açılış yeniden dener
  }
  return pdfjsPromise;
}

const mulM = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function colorArg(args) {
  if (typeof args[0] === 'string' && /^#?[0-9a-f]{6}$/i.test(args[0])) return parseInt(args[0].replace('#', ''), 16);
  if (args.length >= 3 && args.every((v) => typeof v === 'number')) {
    const [r, g, b] = args.map((v) => Math.round(v <= 1 ? v * 255 : v));
    return (r << 16) | (g << 8) | b;
  }
  if (args[0] instanceof Uint8ClampedArray || Array.isArray(args[0])) { const [r, g, b] = args[0]; return (r << 16) | (g << 8) | b; }
  return null;
}

/**
 * @param {ArrayBuffer} data
 * @param {object} o {page=1, scale=1 (1:N ölçekli PDF için N), units (çizim INSUNITS), text=true, fills=false, layer='PDF', legacy=false}
 *   (diğer seçenekler: pdfimport2.js importPdfDoc)
 * @param {object} [lib] pdf.js (test için dışarıdan verilebilir)
 */
export async function importPdf(data, o = {}, lib = null) {
  const pdfjs = lib || await loadPdfjs();
  // Dalga 2: OCG katmanları, yay/daire tanıma, çizgi kalınlığı/tipi, birleştirme (src/pdfimport2.js). Eski motor: o.legacy
  if (!o.legacy) return importPdf2(data, { ...o, fills: !!o.fills }, pdfjs);
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false, disableFontFace: true, useSystemFonts: false }).promise;
  const pageNo = Math.min(Math.max(1, o.page || 1), pdf.numPages);
  const page = await pdf.getPage(pageNo);
  const OPS = pdfjs.OPS;
  const k = (25.4 / 72) * (o.scale || 1) / (unitToMeter(o.units ?? 4) * 1000); // punto -> çizim birimi
  const base = [k, 0, 0, k, 0, 0];
  const layer = o.layer || 'PDF';
  const ents = [];
  const col = (c) => (c == null || c === 0 ? { colorIndex: 256 } : c === 0xffffff ? { colorIndex: 7 } : { colorIndex: 257, color: c });

  const ops = await page.getOperatorList();
  let st = { m: [1, 0, 0, 1, 0, 0], stroke: 0, fill: 0 };
  const stack = [];
  const subpaths = (data, m) => {
    const out = []; let cur = null; let cx = 0, cy = 0, sx = 0, sy = 0;
    for (let i = 0; i < data.length;) {
      const op = data[i++];
      if (op === 0) { cx = data[i++]; cy = data[i++]; sx = cx; sy = cy; cur = { pts: [ap(m, cx, cy)], closed: false }; out.push(cur); }
      else if (op === 1) { cx = data[i++]; cy = data[i++]; cur?.pts.push(ap(m, cx, cy)); }
      else if (op === 2 || op === 3) {
        const cubic = op === 2;
        const x1 = data[i++], y1 = data[i++], x2 = cubic ? data[i++] : 0, y2 = cubic ? data[i++] : 0, x3 = data[i++], y3 = data[i++];
        const N = 10;
        for (let s = 1; s <= N; s++) {
          const t = s / N, u = 1 - t;
          const x = cubic ? u * u * u * cx + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3 : u * u * cx + 2 * u * t * x1 + t * t * x3;
          const y = cubic ? u * u * u * cy + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3 : u * u * cy + 2 * u * t * y1 + t * t * y3;
          cur?.pts.push(ap(m, x, y));
        }
        cx = x3; cy = y3;
      } else if (op === 4) { if (cur) cur.closed = true; cx = sx; cy = sy; }
      else break;
    }
    return out.filter((p) => p.pts.length >= 2);
  };
  const emitStroke = (paths) => {
    for (const p of paths) {
      const pts = p.pts;
      if (pts.length === 2 && !p.closed) ents.push({ type: 'LINE', layer, ...col(st.stroke), startPoint: { x: pts[0][0], y: pts[0][1], z: 0 }, endPoint: { x: pts[1][0], y: pts[1][1], z: 0 } });
      else ents.push({ type: 'LWPOLYLINE', layer, ...col(st.stroke), flag: p.closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })) });
    }
  };
  const emitFill = (paths) => {
    if (!o.fills) { for (const p of paths) p.closed = true; return emitStroke(paths); }
    const bp = paths.filter((p) => p.pts.length >= 3).map((p) => ({ boundaryPathTypeFlag: 3, isClosed: true, vertices: p.pts.map(([x, y]) => ({ x, y, bulge: 0 })) }));
    if (bp.length) ents.push({ type: 'HATCH', layer: layer + '-DOLGU', ...col(st.fill), patternName: 'SOLID', solidFill: 1, boundaryPaths: bp, definitionLines: [], extrusionDirection: { x: 0, y: 0, z: 1 } });
  };
  const S = OPS;
  for (let i = 0; i < ops.fnArray.length; i++) {
    const fn = ops.fnArray[i], args = ops.argsArray[i] || [];
    switch (fn) {
      case S.save: stack.push({ ...st }); break;
      case S.restore: st = stack.pop() || st; break;
      case S.transform: st.m = mulM(st.m, args); break;
      case S.paintFormXObjectBegin: stack.push({ ...st }); if (Array.isArray(args[0]) || ArrayBuffer.isView(args[0])) st.m = mulM(st.m, [...args[0]]); break;
      case S.paintFormXObjectEnd: st = stack.pop() || st; break;
      case S.setStrokeRGBColor: case S.setStrokeColor: case S.setStrokeColorN: { const c = colorArg(args); if (c != null) st.stroke = c; break; }
      case S.setFillRGBColor: case S.setFillColor: case S.setFillColorN: { const c = colorArg(args); if (c != null) st.fill = c; break; }
      case S.setStrokeGray: st.stroke = Math.round((args[0] ?? 0) * 255) * 0x10101; break;
      case S.setFillGray: st.fill = Math.round((args[0] ?? 0) * 255) * 0x10101; break;
      case S.constructPath: {
        const op = args[0];
        const data = args[1]?.[0] || args[1];
        if (!data || typeof data.length !== 'number') break;
        const paths = subpaths(data, mulM(base, st.m));
        if (op === S.stroke || op === S.closeStroke) { if (op === S.closeStroke) paths.forEach((p) => { p.closed = true; }); emitStroke(paths); }
        else if (op === S.fill || op === S.eoFill) emitFill(paths);
        else if (op === S.fillStroke || op === S.eoFillStroke || op === S.closeFillStroke) { emitFill(paths.map((p) => ({ ...p }))); paths.forEach((p) => { p.closed = true; }); emitStroke(paths); }
        break;
      }
      default: break;
    }
    if (ents.length > 300000) break;
  }

  let texts = 0;
  if (o.text !== false) {
    const tc = await page.getTextContent();
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const t = it.transform; // [a b c d e f] PDF kullanıcı uzayında
      const size = Math.hypot(t[2], t[3]);
      const [x, y] = ap(base, t[4], t[5]);
      ents.push({ type: 'TEXT', layer: layer + '-YAZI', colorIndex: 256, text: it.str, startPoint: { x, y }, endPoint: { x, y }, textHeight: size * k * 0.716, rotation: Math.atan2(t[1], t[0]), xScale: 1, halign: 0, valign: 0 });
      texts++;
    }
  }
  return { entities: ents, pages: pdf.numPages, page: pageNo, texts };
}

const num = (s) => { const q = s.trim().replace(',', '.'); return /^[-+]?\d+(\.\d+)?([eE][-+]?\d+)?$/.test(q) ? +q : groupedValue(s.trim()); };
const count = (a) => a.reduce((n, s) => n + (num(s) != null), 0);
/** CSV / TXT koordinat içe aktarma: "No;X;Y[;Z][;Açıklama]" veya "X,Y" — ayraç otomatik. unitM: çizim biriminin metre karşılığı ("12.500" kotu bin mi, on iki buçuk mu) */
export function importPoints(text, { swapXY = false, labels = true, h = 1, layer = 'NOKTALAR', unitM = 0 } = {}) {
  const ents = [];
  const rows = [], badRows = []; // badRows: binlik ayraçlı sayı yüzünden alınmayan satır (sütun kayar, kot 0 ya da binde biri olurdu)
  let n = 0;
  for (const [i, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const ln = raw.trim();
    if (!ln) continue;
    // ayraç: ; veya sekme > boşluk > virgül (ondalık virgül ; / sekme / boşluk ayraçlarında desteklenir)
    let parts, comma = false;
    if (/[;\t]/.test(ln)) parts = ln.split(/[;\t]/);
    else if (/\s/.test(ln) && !commaWins(ln.split(/\s+/), ln.split(','), count)) parts = ln.split(/\s+/);
    else { parts = ln.split(','); comma = true; } // "1, 482000.1, 4420000.2, yol kenarı" da virgül ayraçlıdır
    parts = parts.map((s) => s.trim()).filter((s) => s !== '');
    const nums = parts.map(num); // binlik ayraçlı sayı sütununu korur; satır aşağıda nedeniyle bırakılır
    const idx = nums.map((v, i) => (v != null ? i : -1)).filter((i) => i >= 0);
    const few = () => { if (parts.some(grouped)) badRows.push({ line: i + 1, no: nums[0] == null ? parts[0] : '', why: groupedWhy() }); };
    if (idx.length < 2) { few(); continue; } // başlık satırı vb.
    const firstIsId = nums[0] == null || (idx.length >= 3 && Number.isInteger(nums[0]) && !/[.,]/.test(parts[0]) && !tmPair(nums[0], nums[1]));
    const coords = firstIsId ? idx.filter((i) => i !== 0) : idx;
    if (coords.length < 2) { few(); continue; }
    rows.push({ line: i + 1, parts, nums, coords, comma, id: firstIsId ? parts[0] : null, raw: coords.slice(0, 3).map((c) => parts[c]) });
  }
  // "612;1382;900": numara;sağa;yukarı da olur, sağa;yukarı;kot da. Ardışık numara, ondalıklı ya da TM koordinatı, dördüncü sayı belli eder
  const three = rows.filter((r) => r.id != null && r.nums[0] != null), whole = (q) => /^[-+]?\d+$/.test(q);
  const odd = three.length > 1 && three.every((r) => r.coords.length === 2 && (whole(r.raw[0]) || (/^[-+]?[1-9]\d{0,2}[.,]\d{3}$/.test(r.raw[0]) && whole(r.raw[1]))) && !tmPair(r.nums[r.coords[0]], r.nums[r.coords[1]]))
    && (rows.some((r) => r.id == null && r.coords.length === 2) || three.filter((r, i) => i && Math.abs(r.nums[0] - three[i - 1].nums[0]) === 1).length < (three.length - 1) / 2);
  // virgül ayraçlı satırda nokta ondalıktır; öteki satırlarda "1.100" için dosyanın bütününe bakılır
  const judged = rows.filter((r) => !r.comma), tm = judged.some((r) => r.coords.slice(0, 2).some((c) => r.nums[c] >= 3.9e6 && r.nums[c] <= 4.7e6));
  const J = decimalJudge(judged.map((r) => r.raw), tm ? 9000 : unitM > 0 ? 9000 / unitM : Infinity);
  for (const r of rows) {
    const { parts, nums, coords, id } = r, why = r.raw.some(grouped) ? groupedWhy() : odd && r.id != null && nums[0] != null ? t('ilk sayı nokta numarası mı koordinat mı belli değil: numaraysa {a}, koordinatsa {b} yazın', { a: `N${id}`, b: `${id}.0` }) : r.comma ? null : J.why(r.raw);
    if (why) { badRows.push({ line: r.line, no: id ?? '', why }); continue; }
    let x, y, z = 0, desc = '';
    x = nums[coords[0]]; y = nums[coords[1]]; z = coords[2] != null ? nums[coords[2]] : 0;
    desc = parts.filter((s, i) => nums[i] == null && s !== id).join(' ');
    if (swapXY) [x, y] = [y, x];
    ents.push({ type: 'POINT', layer, colorIndex: 256, position: { x, y, z } });
    ents.push({ type: 'CIRCLE', layer, colorIndex: 256, center: { x, y, z: 0 }, radius: h * 0.3 });
    if (labels && (id || desc)) ents.push({ type: 'TEXT', layer: layer + '-NO', colorIndex: 256, text: [id, desc].filter(Boolean).join(' '), startPoint: { x: x + h * 0.5, y: y + h * 0.3 }, endPoint: { x: 0, y: 0 }, textHeight: h, rotation: 0, xScale: 1 });
    n++;
  }
  badRows.sort((a, b) => a.line - b.line);
  return { entities: ents, count: n, bad: badRows.length, badRows, note: J.note };
}
