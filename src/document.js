// Çizim dokümanı: katmanlar, bloklar, varlıklar, geri al / yinele
import { ACI, rgbIntToHex } from './colors.js';
import { tess, primsBBox, I, apply, mul, rotate, translate } from './geometry.js';

let nextId = 1;
const clone = (o) => (o == null ? o : structuredClone(o));

export class CadDocument {
  constructor() {
    this.name = 'Yeni çizim.dxf';
    this.layers = new Map(); // name -> {name,color,off,frozen,locked}
    this.blocks = new Map(); // name -> {name,basePoint,entities}
    this.items = new Map();  // id -> {id,e,prims,bbox}
    this.order = [];
    this.undoStack = [];
    this.redoStack = [];
    this.dirty = false;
    this.units = 4; // mm
    this.listeners = new Set();
    this.addLayer('0', '#ffffff');
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(kind) { for (const f of this.listeners) f(kind); }

  addLayer(name, color = '#ffffff', props = {}) {
    if (!this.layers.has(name)) this.layers.set(name, { name, color, off: false, frozen: false, locked: false, ...props });
    return this.layers.get(name);
  }

  load(db, name) {
    this.name = name;
    this.layers.clear(); this.blocks.clear(); this.items.clear(); this.order = [];
    this.undoStack = []; this.redoStack = []; this.dirty = false;
    this.units = db.header?.INSUNITS ?? 4;
    for (const l of db.layers || []) {
      let color = l.colorIndex >= 1 && l.colorIndex <= 255 ? ACI[l.colorIndex] : '#ffffff';
      if (l.color != null && l.color >= 0 && !(l.colorIndex >= 1 && l.colorIndex <= 255)) color = rgbIntToHex(l.color);
      this.layers.set(l.name, { name: l.name, color, off: !!l.off || l.colorIndex < 0, frozen: !!l.frozen, locked: !!l.locked });
    }
    this.addLayer('0', '#ffffff');
    for (const b of db.blocks || []) this.blocks.set(b.name, b);
    for (const e of db.entities || []) {
      if (e.isInPaperSpace) continue;
      if (e.type === 'VIEWPORT') continue;
      this._insert(e);
    }
    this.emit('load');
  }

  _ensureLayer(name) { if (name && !this.layers.has(name)) this.addLayer(name, '#ffffff'); }

  _insert(e, id = nextId++, index = -1) {
    this._ensureLayer(e.layer);
    const it = { id, e };
    this._build(it);
    this.items.set(id, it);
    if (index < 0 || index > this.order.length) this.order.push(id); else this.order.splice(index, 0, id);
    return it;
  }

  _build(it) {
    const prims = [];
    try { tess(it.e, { m: I, layer: null, color: null, blocks: this.blocks, depth: 0 }, prims); } catch (err) { console.warn('Çizilemeyen varlık', it.e?.type, err); }
    it.prims = prims;
    it.snaps = null;
    it.bbox = primsBBox(prims);
  }

  rebuildAll() { for (const it of this.items.values()) this._build(it); this.emit('change'); }

  extents(onlyVisible = true) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const boxes = [];
    for (const it of this.items.values()) {
      if (!it.bbox) continue;
      if (onlyVisible && !this.isVisible(it)) continue;
      boxes.push(it.bbox);
    }
    if (!boxes.length) return null;
    const union = (arr) => arr.reduce((u, b) => [Math.min(u[0], b[0]), Math.min(u[1], b[1]), Math.max(u[2], b[2]), Math.max(u[3], b[3])], [Infinity, Infinity, -Infinity, -Infinity]);
    if (boxes.length < 8) return union(boxes);
    // Aykırı (aşırı büyük veya çok uzaktaki) nesneleri "tümünü göster"den hariç tut
    const diag = (b) => Math.hypot(b[2] - b[0], b[3] - b[1]);
    const ds = boxes.map(diag).sort((a, b) => a - b);
    const p90 = ds[Math.floor(0.9 * (ds.length - 1))] || 1;
    const core = boxes.filter((b) => diag(b) <= p90 * 25);
    const cx = core.map((b) => (b[0] + b[2]) / 2).sort((a, b) => a - b);
    const cy = core.map((b) => (b[1] + b[3]) / 2).sort((a, b) => a - b);
    const q = (arr, p) => arr[Math.floor(p * (arr.length - 1))];
    const lx = q(cx, 0.01), hx = q(cx, 0.99), ly = q(cy, 0.01), hy = q(cy, 0.99);
    const sx = Math.max(hx - lx, p90), sy = Math.max(hy - ly, p90);
    const inC = (b) => { const mx = (b[0] + b[2]) / 2, my = (b[1] + b[3]) / 2; return mx >= lx - 2 * sx && mx <= hx + 2 * sx && my >= ly - 2 * sy && my <= hy + 2 * sy; };
    const keep = boxes.filter((b) => inC(b) && diag(b) <= Math.max(sx, sy) * 20);
    const u = union(keep.length ? keep : boxes);
    x0 = u[0]; y0 = u[1]; x1 = u[2]; y1 = u[3];
    return x0 === Infinity ? null : [x0, y0, x1, y1];
  }

  isVisible(it) {
    const L = this.layers.get(it.e.layer);
    return !L || (!L.off && !L.frozen);
  }

  primVisible(p) {
    const L = this.layers.get(p.layer);
    return !L || (!L.off && !L.frozen);
  }

  isLocked(it) { return !!this.layers.get(it.e.layer)?.locked; }

  // ---------- Komut tabanlı düzenleme (geri alınabilir) ----------
  /** changes: [{id, before, after}] ; before/after null => ekleme/silme */
  commit(label, changes) {
    if (!changes.length) return;
    this._applyChanges(changes, 'after');
    this.undoStack.push({ label, changes });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.dirty = true;
    this.emit('change');
  }

  _applyChanges(changes, side) {
    for (const c of changes) {
      const data = c[side];
      if (data == null) {
        const idx = this.order.indexOf(c.id);
        if (side === 'before') c.index = idx;
        this.items.delete(c.id);
        if (idx >= 0) this.order.splice(idx, 1);
      } else if (this.items.has(c.id)) {
        const it = this.items.get(c.id);
        it.e = clone(data);
        this._ensureLayer(it.e.layer);
        this._build(it);
      } else {
        this._insert(clone(data), c.id, c.index ?? -1);
      }
    }
  }

  undo() {
    const op = this.undoStack.pop();
    if (!op) return null;
    this._applyChanges([...op.changes].reverse(), 'before');
    this.redoStack.push(op);
    this.dirty = true;
    this.emit('change');
    return op.label;
  }

  redo() {
    const op = this.redoStack.pop();
    if (!op) return null;
    this._applyChanges(op.changes, 'after');
    this.undoStack.push(op);
    this.dirty = true;
    this.emit('change');
    return op.label;
  }

  addEntities(label, ents) {
    const ids = [];
    const changes = ents.map((e) => { const id = nextId++; ids.push(id); return { id, before: null, after: clone(e) }; });
    this.commit(label, changes);
    return ids;
  }

  deleteIds(label, ids) {
    this.commit(label, ids.filter((id) => this.items.has(id)).map((id) => ({ id, before: clone(this.items.get(id).e), after: null })));
  }

  modifyIds(label, ids, fn) {
    const changes = [];
    for (const id of ids) {
      const it = this.items.get(id);
      if (!it) continue;
      const before = clone(it.e), after = clone(it.e);
      fn(after);
      changes.push({ id, before, after });
    }
    this.commit(label, changes);
  }

  transformIds(label, ids, m, copy = false) {
    if (copy) {
      const ents = ids.map((id) => this.items.get(id)).filter(Boolean).map((it) => { const e = clone(it.e); transformEntity(e, m); delete e.handle; return e; });
      return this.addEntities(label, ents);
    }
    this.modifyIds(label, ids, (e) => transformEntity(e, m));
    return ids;
  }
}

// ---------- Varlık dönüşümü (taşı / döndür / kopyala) ----------
const POINT_KEYS = ['startPoint', 'endPoint', 'center', 'insertionPoint', 'position', 'corner1', 'corner2', 'corner3', 'corner4',
  'definitionPoint', 'textPoint', 'subDefinitionPoint1', 'subDefinitionPoint2', 'centerPoint', 'arcPoint', 'leaderEndPoint',
  'firstPoint', 'basePoint', 'location', 'alignmentPoint', 'textLocation'];
const VEC_KEYS = ['majorAxisEndPoint', 'direction', 'unitDirection', 'uPixel', 'vPixel', 'horizontalDirection'];

function tp(p, m) { if (p && typeof p.x === 'number') { const [x, y] = apply(m, p.x, p.y); p.x = x; p.y = y; } }
function tv(v, m) { if (v && typeof v.x === 'number') { const x = m[0] * v.x + m[2] * v.y, y = m[1] * v.x + m[3] * v.y; v.x = x; v.y = y; } }

/** m yalnızca öteleme + dönme içermelidir (rijit dönüşüm) */
export function transformEntity(e, m) {
  if (['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION', 'MULTILEADER', 'MLEADER', 'ACAD_TABLE', 'TOLERANCE', '3DSOLID', 'REGION', 'BODY'].includes(e.type)) {
    // Blok/karmaşık geometri: ek dönüşüm matrisi olarak saklanır
    e._xf = mul(m, e._xf || I);
    return;
  }
  const ang = Math.atan2(m[1], m[0]);
  const flip = e.extrusionDirection && e.extrusionDirection.z < -0.5;
  const isOcs = ['CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'INSERT', 'HATCH', 'SOLID', 'TRACE'].includes(e.type);
  // OCS ayna (z=-1) varlıklarında x ekseni ters: dönüşümü OCS'ye çevir
  const mm = flip && isOcs ? mul([-1, 0, 0, 1, 0, 0], mul(m, [-1, 0, 0, 1, 0, 0])) : m;
  const a = flip && isOcs ? -ang : ang;
  if (e.type === 'TEXT' || e.type === 'ATTDEF' || e.type === 'ATTRIB') {
    const t = e.type === 'TEXT' ? e : (typeof e.text === 'object' ? e.text : e);
    const nonZeroEnd = t.endPoint && (t.endPoint.x !== 0 || t.endPoint.y !== 0);
    tp(t.startPoint, m); if (nonZeroEnd) tp(t.endPoint, m);
    t.rotation = (t.rotation || 0) + ang;
    if (t !== e) { tp(e.alignmentPoint, m); }
    return;
  }
  for (const k of POINT_KEYS) tp(e[k], mm);
  for (const k of VEC_KEYS) tv(e[k], mm);
  if (e.vertices) for (const v of e.vertices) { if (v.vertex) tp(v.vertex, mm); else tp(v, mm); }
  if (e.fitPoints) for (const p of e.fitPoints) tp(p, mm);
  if (e.controlPoints) for (const p of e.controlPoints) tp(p, mm);
  if (e.type === 'ARC') { e.startAngle += a; e.endAngle += a; }
  if (e.type === 'INSERT') { e.rotation = (e.rotation || 0) + a; for (const at of e.attribs || []) transformEntity(at, m); }
  if (e.type === 'MTEXT') { if (!(e.direction && (e.direction.x || e.direction.y))) e.rotation = (e.rotation || 0) + ang; }
  if (e.type === 'HATCH') {
    for (const bp of e.boundaryPaths || []) {
      if (bp.vertices) for (const v of bp.vertices) tp(v, mm);
      for (const ed of bp.edges || []) {
        tp(ed.start, mm); tp(ed.center, mm);
        if (ed.type === 3) tv(ed.end, mm); else tp(ed.end, mm);
        if (ed.type === 2 || ed.type === 3) {
          const ccw = ed.isCCW !== false;
          ed.startAngle += ccw ? a : -a; ed.endAngle += ccw ? a : -a;
          if (ed.type === 3) { ed.startAngle -= ccw ? a : -a; ed.endAngle -= ccw ? a : -a; } // elips açıları eksene göre parametrik
        }
        if (ed.controlPoints) for (const p of ed.controlPoints) tp(p, mm);
        if (ed.fitDatum) for (const p of ed.fitDatum) tp(p, mm);
      }
    }
    for (const d of e.definitionLines || []) { tp(d.base, mm); tv(d.offset, mm); d.angle += a; }
  }
}

export { rotate, translate, mul };
