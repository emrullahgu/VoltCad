// Ölçü tutamaçları: uzatma başlangıçları, ölçü çizgisi, yazı, merkez, kılavuz ucu. Dosyadan gelen ölçü sürüklenince VoltCAD ölçüsüne çevrilir.
// SPDX-License-Identifier: GPL-3.0-or-later
import { t } from '../i18n.js';
import { linearGeometry } from './draw.js';
import { nativizeDim, canNativize } from './nativize.js';
import { moveDimText, homeDimText, textBoxOf, setVar } from './edit.js';

const cache = new WeakMap(); // yabancı ölçü → çevrilmiş kopya (tutamaç konumları)
let docRef = null;
const native = (e, doc) => {
  if (e._native) return e;
  if (!doc || !canNativize(e)) return null;
  if (!cache.has(e)) { let n = null; try { n = nativizeDim(doc, e); } catch { /* eksik alan: tutamaç yok */ } cache.set(e, n); }
  return cache.get(e);
};
const g = (k, p) => ({ k, x: p.x, y: p.y });
const POINTS = { rad: [['c', 'centerPoint'], ['tip', 'arcPoint']], dia: [['c', 'centerPoint'], ['tip', 'arcPoint']], jog: [['c', 'centerPoint'], ['tip', 'arcPoint'], ['ovr', '_ovr'], ['jp', '_jogPt']], ang: [['c', 'centerPoint'], ['a', 'firstPoint'], ['b', 'arcPoint'], ['loc', 'textPoint']], arclen: [['loc', 'textPoint']], ord: [['a', 'firstPoint'], ['loc', 'textPoint']] };

export function dimGrips(e, { doc } = {}) {
  if (e._xf) return null;
  docRef = doc || docRef;
  const n = native(e, doc);
  if (!n) return null;
  const out = [];
  if (!n._kind) {
    const q = linearGeometry(n);
    out.push(g('p1', n.subDefinitionPoint1), g('p2', n.subDefinitionPoint2), g('q1', q.q1), g('q2', q.q2));
  } else for (const [k, f] of POINTS[n._kind] || []) if (n[f]) out.push(g(k, n[f]));
  const b = textBoxOf(n);
  if (b) out.push(g('text', b));
  return out;
}
/** e: düzenlenecek kopya (yerinde değişir) */
export function dimGripStretch(e, grips, dx, dy) {
  if (grips.some((x) => String(x.k).startsWith('move'))) return null;
  if (!become(e)) return false;
  const last = grips.at(-1);
  for (const x of grips) {
    const p = { x: x.x + dx, y: x.y + dy, z: 0 };
    if (x.k === 'text') { if (grips.length === 1) moveDimText(e, p); continue; }
    if (!e._kind) {
      const G = linearGeometry(e);
      if (x.k === 'p1' || x.k === 'p2') {
        const f = x.k === 'p1' ? 'subDefinitionPoint1' : 'subDefinitionPoint2', off = G.off2;
        e[f] = p;
        if (((e.dimensionType ?? 0) & 15) === 1) { const N = linearGeometry(e); e.definitionPoint = { x: e.subDefinitionPoint2.x + N.nx * off, y: e.subDefinitionPoint2.y + N.ny * off, z: 0 }; }
      } else if (x === last || !grips.some((q) => q !== x && (q.k === 'q1' || q.k === 'q2') && grips.indexOf(q) > grips.indexOf(x))) {
        const k = dx * G.nx + dy * G.ny;
        e.definitionPoint = { x: G.q2.x + G.nx * k, y: G.q2.y + G.ny * k, z: 0 };
        if (e._textMoved && e.textPoint) e.textPoint = { x: e.textPoint.x + G.nx * k, y: e.textPoint.y + G.ny * k, z: 0 };
      }
      continue;
    }
    const f = POINTS[e._kind]?.find(([k]) => k === x.k)?.[1];
    if (!f) return false;
    if (x.k === 'c' && e._kind !== 'ang') { const ddx = p.x - e.centerPoint.x, ddy = p.y - e.centerPoint.y; for (const q of ['centerPoint', 'arcPoint', '_txtPt', '_ovr', '_jogPt']) if (e[q]) e[q] = { x: e[q].x + ddx, y: e[q].y + ddy, z: 0 }; continue; }
    if (e._txtPt && (x.k === 'tip' || x.k === 'loc')) delete e._txtPt; // yazı ölçü çizgisini izler
    e[f] = p;
  }
  return true;
}
/** Yabancı kopyayı yerinde çevirir */
function become(e) {
  if (e._native) return true;
  const n = docRef && nativizeDim(docRef, e);
  if (!n) return false;
  for (const k of Object.keys(e)) delete e[k];
  Object.assign(e, n);
  return true;
}
export function dimGripOptions(e, k) {
  const o = [{ id: 'stretch', label: t('Esnet') }];
  if (k !== 'text') return o;
  return [{ id: 'stretch', label: t('Ölçü çizgisiyle birlikte taşı') }, { id: 'textonly', label: t('Yalnız yazıyı taşı'), prompt: t('Yazının yeni konumunu belirtin') }, { id: 'leader', label: t('Kılavuzla taşı'), prompt: t('Yazının yeni konumunu belirtin') }, { id: 'home', label: t('Yazıyı varsayılan yerine döndür'), now: true }];
}
export function dimGripApply(e, k, id, p) {
  if (!become(e)) return false;
  if (id === 'home') { homeDimText(e); return true; }
  if (!p) return false;
  setVar(e, 'DIMTMOVE', id === 'leader' ? 1 : 2);
  moveDimText(e, { x: p[0] ?? p.x, y: p[1] ?? p.y });
  return true;
}
