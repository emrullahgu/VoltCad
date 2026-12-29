// Saklanan yıldırım analizi sonucunun (ext.lightning.last) girdisi değişti mi — saf mantık, DOM yok.
// Sonuçla birlikte girdisinin izi saklanır (last.X.src): çatı sınırı, çubuk, iletken, iniş geometrisinin özetleri. Rapor ve kural
// denetimi, iz çizimdeki güncel nesnelerle tutmuyorsa ya da LPS sınıfı ağırlaşmışsa OLUMLU sonucu yazmaz ("kontrol edilemedi").
// Olumsuz sonuç bildirilmeye devam eder. Kullanan: src/ext/lightning.js, src/rules/calc.js. Belge: docs/features/lightning.md
import { ocsMatrix, ocsApply } from '../ocs.js';
import { pathOf } from '../modify2.js';
import { hashStr } from '../light/scenes.js';
import { LPS, LAYERS, ROD_BLOCK, DOWN_BLOCK, normRing, getAttrText, parseNum } from '../lightning.js';

const LPS_INPUT = new Set([LAYERS.rod, LAYERS.cond, LAYERS.down]);
const PATHS = new Set(['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'ARC', 'CIRCLE', 'ELLIPSE', 'SPLINE']);
const layerU = (e) => String(e?.layer || '').toUpperCase();
const isOutput = (e) => /^YK-/.test(layerU(e)) && !LPS_INPUT.has(layerU(e));
const r9 = (v) => (Number.isFinite(+v) ? +(+v).toPrecision(9) + 0 : 0);
/** Köşe dizisinin özeti (başlangıç köşesi ve yön farkı halkada önemsizdir) */
const ptsSig = (pts, k) => k + hashStr(pts.map(([x, y]) => `${r9(x)},${r9(y)}`).join(';'));
const ringSig = (ring) => { const r = normRing(ring); let m = 0; for (let i = 1; i < r.length; i++) if (r[i][0] < r[m][0] || (r[i][0] === r[m][0] && r[i][1] < r[m][1])) m = i; return ptsSig([...r.slice(m), ...r.slice(0, m)], 'H'); };

/** Yakalama iletkeni katmanındaki yol (lps) ayrı işaretlenir: çatı sınırıyla üst üste çizilen iletken silinince çatı onun yerine geçmesin */
const pathSig = (pts, lps) => ptsSig(pts, lps ? 'L' : 'Y');

/** Blok eklemesinin (MINSERT öğeleri dahil) dünya noktaları */
export function insertPoints(e) {
  const { x, y } = e.insertionPoint, M = ocsMatrix(e), nc = Math.max(1, e.columnCount || 1), nr = Math.max(1, e.rowCount || 1);
  const a = e.rotation || 0, c = Math.cos(a), s = Math.sin(a), out = [];
  for (let j = 0; j < nr; j++) for (let i = 0; i < nc; i++) {
    const dx = i * (e.columnSpacing || 0), dy = j * (e.rowSpacing || 0);
    out.push(ocsApply(M, [x + c * dx - s * dy, y + s * dx + c * dy]));
  }
  return out;
}
export const rodSig = (x, y, hM) => `C${r9(x)},${r9(y)},${hM > 0 ? r9(hM) : '?'}`;
const downSig = (x, y) => `I${r9(x)},${r9(y)}`;

/** Kutuya değen nesnelerin özetleri: {sigs: Set, env: çıktı olmayan bütün yolların toplu özeti} */
function scan(doc, box) {
  const sigs = new Set(), env = [];
  for (const it of doc.items.values()) {
    const e = it.e, b = it.bbox;
    if (!e || (b && (b[2] < box[0] || b[0] > box[2] || b[3] < box[1] || b[1] > box[3]))) continue;
    if (e.type === 'INSERT') {
      if (e.name === ROD_BLOCK) { const h = parseNum(getAttrText(e, 'YK_H')); for (const [x, y] of insertPoints(e)) sigs.add(rodSig(x, y, h)); }
      else if (e.name === DOWN_BLOCK) for (const [x, y] of insertPoints(e)) sigs.add(downSig(x, y));
      continue;
    }
    if (!PATHS.has(e.type) || isOutput(e)) continue;
    const P = pathOf(e, doc.blocks);
    if (!P) continue;
    const lps = LPS_INPUT.has(layerU(e)), k = pathSig(P.pts, lps);
    sigs.add(k); if (lps) sigs.add(pathSig(P.pts, false));
    env.push(k);
    if (P.closed) sigs.add(ringSig(P.pts));
  }
  return { sigs, env: hashStr(env.sort().join('|')) };
}
const grow = (pts) => { // pafta kutusu değil girdinin kendi kutusu; kayan nokta payıyla
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  const p = Math.max(x1 - x0, y1 - y0, 1e-9) * 1e-6;
  return [x0 - p, y0 - p, x1 + p, y1 + p];
};

/**
 * Analiz girdisinin izi (sonuç kaydına src olarak yazılır).
 * @param {{ring?: number[][], rods?: {x, y, hM}[], paths?: {pts: number[][], lps: boolean}[], downs?: {x, y}[], env?: boolean}} inp
 *   env: seçilmemiş nesneler de sonucu etkiler (kesit): kutudaki bütün yollar izlenir
 */
export function lpsSource(doc, inp) {
  const need = [], pts = [];
  if (inp.ring) { need.push(ringSig(inp.ring)); pts.push(...inp.ring); }
  for (const r of inp.rods || []) { need.push(rodSig(r.x, r.y, r.hM)); pts.push([r.x, r.y]); }
  for (const p of inp.paths || []) { need.push(pathSig(p.pts, p.lps)); pts.push(...p.pts); }
  for (const d of inp.downs || []) { need.push(downSig(d.x, d.y)); pts.push([d.x, d.y]); }
  if (!pts.length) return null;
  const box = grow(pts);
  return { units: doc.units ?? null, box, need, ...(inp.env ? { env: scan(doc, box).env } : {}) };
}

const PASS = { plan: (r) => r.protected, section: (r) => r.protected, mesh: (r) => r.pass, down: (r) => r.n >= r.nReq };
/**
 * Olumlu kayıtlardan artık kanıt sayılamayanlar: {plan?, section?, mesh?, down?} → 'cls' (sınıf ağırlaştı) | 'input' (girdi değişti / çizimde yok) | 'none' (iz yok).
 * @param {object} st ext.lightning @param {object|null} doc model (yoksa yalnız sınıf denetlenir)
 */
export function lpsStale(st, doc) {
  const out = {}, cur = LPS[st?.cls];
  for (const [k, pass] of Object.entries(PASS)) {
    const r = st?.last?.[k];
    if (!r || !pass(r)) continue;
    const c0 = LPS[r.cls];
    if (cur && !(c0 && c0.R <= cur.R && c0.w <= cur.w && c0.d <= cur.d)) { out[k] = 'cls'; continue; }
    if (k === 'section' && r.height === 0) { out[k] = 'none'; continue; } // eski sürüm: yalnız düz çatı parçası zemin sayılıp "korunuyor" yazılmış
    if (!doc?.items) continue;
    if (!Array.isArray(r.src?.need) || !Array.isArray(r.src.box)) { out[k] = 'none'; continue; }
    const s = scan(doc, r.src.box);
    if ((doc.units ?? null) !== r.src.units || r.src.need.some((x) => !s.sigs.has(x)) || (r.src.env != null && r.src.env !== s.env)) out[k] = 'input';
  }
  return out;
}
