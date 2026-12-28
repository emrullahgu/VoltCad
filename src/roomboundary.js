// İç noktadan ODA sınırı — DOM yok. AYDINLATMA, ODA, iç noktadan alan (AN) ve EXBOLGE "iç noktadan alan" kullanır.
// HATCH ve BOUNDARY bunu KULLANMAZ: onlar AutoCAD gibi görünür her çizgiyi sınır sayar (src/gaptol.js pickRegion).
//
// Programın duvar olmadığını bildiği nesneler aramaya girmez: linye, kablo, güzergâh, kumanda hattı, elektrik sembolü,
// armatür, hesap yüzeyi, tablo, antet ve programın elektrik katmanları. Kapı bloğunun kanadı ve yayı da duvar değildir;
// yerine menteşeden kilit ucuna eşik çizgisi konur (oda kanadın süpürdüğü alanı kaybetmez, komşu odaya da açılmaz).
// Sınır yine de kuşkulu çizgi içeriyorsa sonuç .doubt listesiyle döner; çağıran kullanıcıya söyler.
import { pickRegion } from './gaptol.js';
import { pointInRing } from './boundtools.js';
import { collectBoundary, doorArcs } from './exactbound.js';
import { classifyOpeningBlock } from './light/room.js';
import { symbolInfo } from './electrical.js';

/** Programın kendi nesne işaretleri: bunları taşıyan nesne duvar olamaz */
const MARKS = ['_circuit', '_circuitLabel', '_wire', '_vwire', '_calcsurf', '_tray', '_roomob', '_acil', '_illum', '_lgrp', '_cref', '_vcnet', '_vcReport', '_plcpg', '_plcf', '_plccard', '_table', '_tbl'];
const TYPES = new Set(['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF', 'ACAD_TABLE', 'TABLE', 'VIEWPORT', 'IMAGE', 'WIPEOUT', 'PDFUNDERLAY', 'DWFUNDERLAY', 'DGNUNDERLAY', 'OLE2FRAME']);
// Programın açtığı katmanlar (dış referansta "ad|katman"). E-AYD-ODA oda sınırıdır, dışlanmaz.
const LAYERS = /^(?:E-(?:ACIL|ANAHTAR|ARK|AYD|AYDINLATMA|CETVEL|FV|HARMONIK|HESAP|KABLO|KOLON|KORUMA|KUMANDA|LEJANT|LINYE|METRAJ|NET|PANO|PLC|PRIZ|TCC|TEK|TEL|TOPRAKLAMA|ZAYIF)|EX-(?:BOLGE|ISARET|KAYNAK)|FV-(?:EVIRICI|KABLO|MASA|MODUL|OLCU|STRING|TEKHAT|YAZI)|VC-(?:CAPRAZREF|KABLO3B|PLC|RAPOR|SAYFA|SEMA|TEL|TELNO)|PAFTA-(?:CERCEVE|LEJANT|PENCERE)|YK-(?:CUBUK|KORUMA|KORUNMAYAN|ILETKEN|INIS|KESIT|AG|NOT)|IFC-MOBILYA|REVİZYON|DEFPOINTS)(?:-|$)/;
// Programın değil ama adı elektrik, mobilya ya da ölçü diyen katman: kullanılır, sonuçta söylenir
const DOUBT = /(?:^|[^A-Z])(?:E|EL|ELK|ELEC|ELECTRICAL|ELEKTR[Iİ]K|AYDINLATMA|LIGHTING|KABLO|CABLE|MOB[Iİ]LYA|TEFR[Iİ][SŞ]|FURN|FURNITURE|[OÖ]L[CÇ][UÜ]|DIM|AKS|AXIS|KAPI|DOOR)(?:[^A-Z]|$)/;
const bare = (layer) => String(layer ?? '').split('|').pop().toUpperCase();

export const isProgramLayer = (layer) => { const l = bare(layer); return l !== 'E-AYD-ODA' && LAYERS.test(l); };
/** Nesne duvar olamaz mı: 'object' (işaret, tür, sembol) · 'layer' (yalnız katmanından) · null */
export function notWall(e) {
  if (!e) return 'object';
  if (e._room) return null;
  if (TYPES.has(e.type) || MARKS.some((k) => e[k] != null && e[k] !== false)) return 'object';
  if (e.type === 'INSERT') {
    const n = bare(e.name);
    if (symbolInfo(e.name) || /^(?:VC|LEJANT)_/.test(n) || e.attribs?.some((a) => a.tag === 'PANO' || a.tag === 'DEVRE')) return 'object';
  }
  return e.type !== 'INSERT' && isProgramLayer(e.layer) ? 'layer' : null; // blokta içindeki çizginin katmanı bakılır (skip)
}

const near = (x, y, s) => {
  const dx = s[2] - s[0], dy = s[3] - s[1], L2 = dx * dx + dy * dy, t = L2 ? Math.max(0, Math.min(1, ((x - s[0]) * dx + (y - s[1]) * dy) / L2)) : 0;
  const q = [s[0] + dx * t, s[1] + dy * t];
  return [Math.hypot(q[0] - x, q[1] - y), q];
};

/** Kapı bloğu → [{c, latch, leaf, r}] ya da null (kanadın hangi yanda olduğu çizimden anlaşılmıyor) */
export function doorLeaves(it) {
  const { arcs, lines } = doorArcs(it), out = [], rMax = Math.max(0, ...arcs.map((a) => a.r));
  for (const a of arcs) {
    const sweep = Math.abs(a.sweep);
    if (a.r < 0.3 * rMax) continue; // kol, menteşe
    if (sweep < 0.5 || sweep > 3.2) return null;
    // kanat: merkezden yayın bir ucuna giden, yarıçapa yakın boyda çizgi
    const along = ([x, y]) => lines.some((s) => {
      const L = Math.hypot(s[2] - s[0], s[3] - s[1]), ux = (x - a.c[0]) / a.r, uy = (y - a.c[1]) / a.r;
      if (L < 0.7 * a.r || Math.abs((s[2] - s[0]) * uy - (s[3] - s[1]) * ux) > 0.1 * L) return false;
      return near((a.c[0] + x) / 2, (a.c[1] + y) / 2, s)[0] < 0.1 * a.r;
    });
    const p = along(a.p), q = along(a.q);
    if (p === q) return null;
    out.push({ c: a.c, r: a.r, latch: p ? a.q : a.p, leaf: p ? a.p : a.q });
  }
  return out.length ? out : null;
}

/** Kapı parçalarından kanat ve yayı çıkarır, eşik çizgilerini ekler; eşik iki yanda duvara varmıyorsa null */
function closeDoor(own, leaves, walls, R, tol) {
  const keep = own.filter((s) => !leaves.some((d) => {
    const nx = (d.leaf[0] - d.c[0]) / d.r, ny = (d.leaf[1] - d.c[1]) / d.r;
    // eşik doğrusuna dik yön (kanat 90° açık değilse de)
    const ux = (d.latch[0] - d.c[0]) / d.r, uy = (d.latch[1] - d.c[1]) / d.r, k = nx * ux + ny * uy, L = Math.hypot(nx - k * ux, ny - k * uy) || 1;
    const vx = (nx - k * ux) / L, vy = (ny - k * uy) / L;
    return [[s[0], s[1]], [s[2], s[3]]].every(([x, y]) => Math.hypot(x - d.c[0], y - d.c[1]) <= 1.05 * d.r && (x - d.c[0]) * vx + (y - d.c[1]) * vy >= -1e-3 * d.r);
  }));
  const rest = walls.concat(keep), out = [];
  for (const d of leaves) {
    const s = [d.c[0], d.c[1], d.latch[0], d.latch[1]];
    s.id = own.id; s.sill = true;
    out.push(s);
    for (const [x, y] of [d.c, d.latch]) {
      if (x < R[0] || x > R[2] || y < R[1] || y > R[3]) continue; // arama dikdörtgeninin dışı: sonraki adımda bakılır
      if (leaves.some((o) => o !== d && Math.hypot(o.latch[0] - x, o.latch[1] - y) < 0.05 * d.r)) continue; // çift kanat ortada buluşur
      let bd = Infinity, bq = null;
      for (const w of rest) { const [q, p] = near(x, y, w); if (q < bd) { bd = q; bq = p; } }
      if (bd > Math.max(tol, 0.12 * d.r)) return null;
      if (bd > 1e-9 * d.r) { const b = [x, y, bq[0], bq[1]]; b.id = own.id; b.sill = true; out.push(b); }
    }
  }
  for (const s of keep) s.sill = true; // kasa çizgisi
  return keep.concat(out);
}

const ringArea = (v) => { let s = 0; for (let i = 0; i < v.length; i += 2) { const j = (i + 2) % v.length; s += (v[i] - v[0]) * (v[j + 1] - v[1]) - (v[j] - v[0]) * (v[i + 1] - v[1]); } return Math.abs(s / 2); };

/**
 * İç noktanın oda sınırı.
 * @param {{gapTol?:number, patterns?:object|null, maxSegs?:number}} opts patterns: kapı / pencere blok adı desenleri (oda ayarı)
 * @returns {object|null} pickRegion sonucu + doubt: {kind:'layer'|'door'|'block'|'program', names:string[]}[]; {tooMany:true}; null
 */
export function pickRoomRegion(doc, px, py, view, { gapTol = 0, patterns = null, maxSegs } = {}) {
  const kindOf = (e) => (e.type !== 'INSERT' ? null : e._roomop ? (e._roomop.k === 'd' ? 'door' : 'window') : classifyOpeningBlock(e.name, patterns));
  const leafCache = new Map();
  const leavesOf = (id, it) => { if (!leafCache.has(id)) leafCache.set(id, doorLeaves(it)); return leafCache.get(id); };
  let sawDoor = false, sawLayer = false;
  const search = (swings, layers) => {
    const collect = (d, R, cap) => {
      const raw = collectBoundary(d, R, cap, (it, p) => {
        const w = notWall(it.e);
        if (w === 'object') return true;
        if (it.e._room || !(w || isProgramLayer(p.layer))) return false;
        sawLayer = true;
        return layers;
      });
      if (!raw || !swings) return raw;
      const doors = new Map(), walls = [];
      for (const s of raw) { const it = d.items.get(s.id); if (kindOf(it.e) !== 'door') walls.push(s); else if (doors.has(s.id)) doors.get(s.id).push(s); else doors.set(s.id, Object.assign([s], { id: s.id })); }
      if (!doors.size) return raw;
      sawDoor = true;
      let out = walls;
      for (const [id, own] of doors) {
        const lv = leavesOf(id, d.items.get(id)), q = lv && closeDoor(own, lv, walls, R, gapTol);
        out = out.concat(q || own);
      }
      return out;
    };
    const reg = pickRegion(doc, px, py, view, { gapTol, mode: 'ring', collect, ...(maxSegs ? { maxSegs } : {}) });
    if (reg && !reg.tooMany) reg.raw = collect(doc, reg.rect, Infinity) || [];
    return reg;
  };
  let reg = search(true, true), program = false;
  if (!reg && sawDoor) reg = search(false, true);
  if (!reg && sawLayer) { reg = search(true, false) || (sawDoor ? search(false, false) : null); program = !!reg && !reg.tooMany; } // yalnız katmanı elektrik olan çizgiler: sınır oysa kullanılır ve söylenir
  if (!reg || reg.tooMany) return reg;
  // Elektrik katmanındaki çizgiler de sayılınca nokta çevresinde bulunan sınıra hiç değmeyen, belirgin küçük bir halka varsa
  // (ör. odası E-PRIZ katmanında çizilmiş, dışında çerçeve olan çizim) bulunan alan odanınki olmayabilir. Linyenin böldüğü
  // odada küçük halka duvarı paylaşır, uyarı çıkmaz.
  const onModel = () => ringEdges(reg).some(([a, b]) => edgeSources(a, b, reg.raw).some((s) => doc.items.get(s.id)?.e._room)); // ODA sınırı kesindir
  const inner = sawLayer && !program && !onModel() ? search(true, false) : null, skipped = new Set();
  if (inner && !inner.tooMany && 2 * ringArea(inner.outer) < ringArea(reg.outer)) {
    const src = ringEdges(inner).map(([a, b]) => edgeSources(a, b, inner.raw)), on = edgeSet(reg);
    if (!src.some((q) => q.some(on))) for (const q of src) for (const s of q) if (isProgramLayer(s.layer)) skipped.add(s.layer);
  }

  const names = { layer: new Set(), door: new Set(), block: new Set(), program: skipped }, A = ringArea(reg.outer);
  const doubtOf = (s) => {
    const it = doc.items.get(s.id), e = it?.e;
    if (s.sill || !e || e._room) return null;
    const k = kindOf(e);
    if (k) return k === 'door' ? ['door', e.name] : null;
    const layer = s.layer ?? e.layer, bb = it.bbox;
    if (program && (notWall(e) || isProgramLayer(layer))) return ['program', layer];
    if (e.type === 'INSERT' && bb && (bb[2] - bb[0]) * (bb[3] - bb[1]) < A) return ['block', e.name]; // odadan küçük blok: mobilya, vitrifiye…
    if (s.c?.circle && looseLeaf(s.c, reg.raw)) return ['door', layer]; // blok olmayan ya da bütün plan bloğunun içindeki kapı
    return DOUBT.test(bare(layer)) ? ['layer', layer] : null;
  };
  for (const [a, b] of ringEdges(reg)) { // kenar kenar: köprü kenarlarının kaynağı yoktur
    const q = edgeSources(a, b, reg.raw).map(doubtOf);
    if (q.length && q.every(Boolean)) names[q[0][0]].add(q[0][1]); // aynı yerde duvar da varsa kuşku yok
  }
  // eşiği kurulamayan kapı alanın içinde kaldıysa oda kapıdan komşu odaya açılmış olabilir
  for (const s of reg.raw) { const e = s.sill ? null : doc.items.get(s.id)?.e; if (e && kindOf(e) === 'door' && pointInRing((s[0] + s[2]) / 2, (s[1] + s[3]) / 2, reg.outer)) names.door.add(e.name); }
  delete reg.raw;
  reg.doubt = Object.entries(names).filter(([, s]) => s.size).map(([kind, s]) => ({ kind, names: [...s].sort() }));
  return reg;
}

/** Dış halkanın kenarları [a, b] (yaylı köşelerle) */
function ringEdges(reg) {
  const v = reg.outer.bv || Array.from({ length: reg.outer.length / 2 }, (_, i) => ({ x: reg.outer[2 * i], y: reg.outer[2 * i + 1] }));
  return v.map((a, i) => [a, v[(i + 1) % v.length]]);
}

/** Kaynak parça bölgenin dış sınırında mı (nesne ve yer) */
function edgeSet(reg) {
  const set = new Set();
  for (const [a, b] of ringEdges(reg)) for (const s of edgeSources(a, b, reg.raw)) set.add(s.id + '|' + s.slice(0, 4).join());
  return (s) => set.has(s.id + '|' + s.slice(0, 4).join());
}

/** Yayın merkezinden yaya uzanan, yarıçap boyunda düz çizgi (kapı kanadı) var mı */
const looseLeaf = (c, segs) => segs.some((s) => {
  if (s.c) return false;
  const p = Math.hypot(s[0] - c.cx, s[1] - c.cy), q = Math.hypot(s[2] - c.cx, s[3] - c.cy);
  return Math.min(p, q) < 0.1 * c.r && Math.abs(Math.max(p, q) - c.r) < 0.1 * c.r;
});

/** Sınır kenarının ortasından geçen kaynak parçalar */
function edgeSources(a, b, segs) {
  const ex = b.x - a.x, ey = b.y - a.y, L = Math.hypot(ex, ey), k = a.bulge || 0;
  if (!(L > 0)) return [];
  const x = (a.x + b.x) / 2 + (ey * k) / 2, y = (a.y + b.y) / 2 - (ex * k) / 2;
  const out = [];
  for (const s of segs) {
    if (!s.c && (Math.min(s[0], s[2]) > x + L || Math.max(s[0], s[2]) < x - L || Math.min(s[1], s[3]) > y + L || Math.max(s[1], s[3]) < y - L)) continue;
    const d = near(x, y, s)[0], tol = s.c ? 0.02 * Math.hypot(s[2] - s[0], s[3] - s[1]) + 1e-6 * L : 1e-6 * L + 1e-9 * (Math.abs(x) + Math.abs(y));
    if (d <= tol) out.push(s);
  }
  return out;
}
