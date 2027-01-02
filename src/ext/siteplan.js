// VAZIYET — sınırların kaynağı canlı çizim, koordinatların kaynağı parselin yerleşim kaydıdır.
import { registerAction, registerCommand, getHost } from '../ext-api.js';
import { t, tcOut, tOut, fmtNum, getOutLang, numLocale } from '../i18n.js';
import { crsOf } from '../geo/crs.js';
import { boxOf, checkRange, checkRings, makeResult, ringInfo, ringInside } from '../geo/common.js';
import { fieldWhy } from '../pv/numgroup.js';
import { TYPE_TR } from '../qprops.js';
import { measureParcel, removeDuplicateVertices } from '../geo/parcel.js';
import { buildingCheck, coverage, curvedArea, curvedOk, extremes, flatten, loopSegs, toLoop } from '../geo/arcs.js';
import { kararMetni } from '../karar.js';
import { registerPack } from '../rules.js';
import { linearDim } from '../smartdim.js';
import { dimEntities } from '../dim/create.js';
import { textBoxOf } from '../dim/edit.js';
import { effectiveStyle, propsFromStyle } from '../dimstyle.js';
import { makeViewport } from './paper.js';
import { addLayout } from '../layout/list.js';
import { copyName, findLayout } from '../layout/names.js';
import { layoutFrame, scaleText } from '../titleblock.js';
import { PAPERS } from '../pdf.js';
import { fitSheet, textBox, textPlacer, textUnits, wrapText } from '../geo/sheet.js';
import {
  borderDistances, coordinateGrid, DRAWING_UNITS, makePlacement, northArrow, parcelLabel,
  readPlacement, roundStep, scaleBar, setbackArea, sideLabels, toDrawing, toGrid, vertexTable,
} from '../geo/siteplan.js';
import {
  commitGeo, decimal, drawingUnit, geoButton, geoDialog, geoField, geoSelect, geoStore,
  geoTable, geoTag, layers as parcelLayers, liveParcels, livePlacement, polyline, writing,
} from './geomap.js';

const layers = { grid: 'VC-VAZIYET-AG', text: 'VC-VAZIYET-YAZI', setback: 'VC-VAZIYET-YAKLASMA', distance: 'VC-VAZIYET-MESAFE' };
const fail = problem => ({ ok: false, problem });
const point = ([x, y]) => ({ x, y });
const xy = p => [p?.x, p?.y];
const offset = ([x, y], dx, dy) => [x + dx, y + dy];
const line = (a, b, layer) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: point(a), endPoint: point(b) });
const lookup = doc => new Map([...doc.items].map(([id, it]) => [it.e.uid, { id, entity: it.e }]));
const planOf = parcel => geoStore().plans?.find(p => p.parcel === parcel.id);

const upright = e => !e.extrusionDirection || (e.extrusionDirection.x === 0 && e.extrusionDirection.y === 0 && e.extrusionDirection.z === 1);
function flat(e) {
  return (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && e.vertices?.length >= 2 && upright(e) && e.vertices.every(v =>
    Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.bulge ?? 0));
}
const straight = e => flat(e) && e.vertices.every(v => !v.bulge);

/** Kapalı çevre (grid m): çoklu çizgi ya da daire; değilse null. Uçları aynı noktada biten çizgi kapalıdır */
function outlineOf(e, placement) {
  const grid = p => toGrid(placement, p);
  if (e.type === 'CIRCLE' && upright(e) && e.radius > 0 && Number.isFinite(e.center?.x + e.center?.y + e.radius)) {
    const { center: { x, y }, radius: r } = e;
    return { points: [grid([x - r, y]), grid([x + r, y])], bulges: [1, 1] };
  }
  if (!flat(e)) return null;
  const points = e.vertices.map(v => grid(xy(v))), bulges = e.vertices.map(v => v.bulge || 0);
  const shut = Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) <= 1e-6;
  if (shut && points.length > 2) { points.pop(); bulges.pop(); }
  return shut || (e.flag & 1) ? { points, bulges } : null;
}
/** Bina olarak işaretlenebilen türler; çevresi okunamayan tür "kontrol edilemedi" olur */
const HOUSE_TYPES = new Set(['LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ELLIPSE', 'SPLINE', 'REGION', 'INSERT']);
const isOutline = e => flat(e) && !!outlineOf(e, { at: [0, 0], origin: [0, 0], unit: 'm', rotation: 0 });

// Elle çizilmiş (ya da DXF ile kaydı olmadan gelmiş) sınırın kayıtlı sistemi yoksa çizimin kendi sıfırı kullanılır.
// Parsel etiketi taşıyan sınırın delikleri, aynı etiketle delik katmanında ve sınırın içinde duranlardır.
function drawingParcel(doc, entity) {
  const unit = drawingUnit(doc);
  const known = geoStore().parcels.find(p => p.id === entity.geoParcel)?.placement || livePlacement(doc);
  const placement = known || makePlacement({ origin: [0, 0], unit }).placement;
  const uids = [entity.uid], rings = [{ part: 0, hole: false }];
  if (entity.geoParcel) {
    const outline = vertices => flatten({ points: vertices.map(xy), bulges: vertices.map(v => v.bulge || 0) });
    const outer = ringInfo(outline(entity.vertices));
    for (const { e } of doc.items.values()) {
      if (e.geoParcel !== entity.geoParcel || e.layer !== parcelLayers.hole || !flat(e) || !(e.flag & 1)) continue;
      if (!ringInside(ringInfo(outline(e.vertices)), outer)) continue;
      uids.push(e.uid);
      rings.push({ part: 0, hole: true });
    }
  }
  return { id: entity.uid, title: t('Parsel {no}', { no: entity.handle || entity.uid }), data: {}, placement, uids, rings, drawn: true, unplaced: !known };
}

export function liveParcel(doc, parcel, items = lookup(doc)) {
  const pl = readPlacement(parcel.placement);
  if (!pl.ok) return pl;
  if (pl.placement.unit !== drawingUnit(doc)) return fail(t('Çizimdeki yerleşimin sistemi ya da birimi farklı'));
  const rings = [];
  for (const [i, uid] of parcel.uids.entries()) {
    const e = items.get(uid)?.entity;
    if (!flat(e) || !(e.flag & 1) || e.vertices.length < 3 || (parcel.source && e.geoParcel !== parcel.id)) {
      return fail(t('Parsel sınırı eksik, açık ya da eğri'));
    }
    const { hole, part } = parcel.rings[i];
    const { points } = removeDuplicateVertices(e.vertices.map(v => toGrid(pl.placement, xy(v))));
    if (points.length < 3 || points.some(p => !p.every(Number.isFinite))) return fail(t('Parsel sınırı eksik, açık ya da eğri'));
    // Yinelenen köşede yay bilgisi sonuncusundadır; düz parselin kaydı ve imzası değişmez
    const at = e.vertices.map(v => toGrid(pl.placement, xy(v))), kept = at.map((p, j) => j).filter(j => at[j][0] !== at[(j + 1) % at.length][0] || at[j][1] !== at[(j + 1) % at.length][1]);
    if (kept.some(j => e.vertices[j].bulge)) rings.push({ hole, part, points: kept.map(j => at[j]), bulges: kept.map(j => e.vertices[j].bulge || 0) });
    else rings.push({ hole, part, points });
  }
  const curved = rings.some(r => r.bulges);
  if (curved && !curvedOk(rings)) return fail(t('Yaylı sınır kendini kesiyor, sınırlar üst üste ya da köşe sayısı 2000’den çok'));
  const check = makeResult();
  if (!curved) checkRings(rings, check, '', 0);
  check.res.features.push({ rings });
  checkRange(check, crsOf(pl.placement.crs));
  const problems = check.res.problems.filter(p => p.level !== 'info');
  if (problems.length) return fail(problems.map(p => p.message).join('\n'));
  const area = curved ? curvedArea(rings) : measureParcel({ rings }, { crs: pl.placement.crs }).planeArea;
  if (!(area > 0)) return fail(t('Parsel alanı hesaplanamadı'));
  // Okunan parselin sınırı taşınmış ya da düzenlenmişse koordinatlar artık dosyadakiler değildir
  const edited = !!parcel.source && rings.some((r, i) => {
    const was = parcel.rings[i].points;
    return r.bulges || was.length !== r.points.length || r.points.some((p, j) => Math.hypot(p[0] - was[j][0], p[1] - was[j][1]) > 1e-3);
  });
  return { ok: true, placement: pl.placement, rings, area, edited, signature: JSON.stringify(rings) };
}

function objectAt(entity, placement) {
  let vertices;
  if (entity.type === 'POINT') vertices = [entity.position];
  if (entity.type === 'LINE') vertices = [entity.startPoint, entity.endPoint];
  if (straight(entity)) vertices = entity.vertices;
  const at = { closed: !!(entity.flag & 1), points: vertices?.map(v => toGrid(placement, xy(v))) };
  if (!vertices && (flat(entity) || entity.type === 'CIRCLE')) at.curve = outlineOf(entity, placement) || entity.vertices?.map(v => [v.x, v.y, v.bulge]) || null;
  return at;
}
const objectName = e => (TYPE_TR[e.type] || e.type) + ' ' + (e.handle || e.uid);

export function siteStale(doc, parcel, plan = planOf(parcel)) {
  if (!plan) return false;
  const items = lookup(doc);
  const live = liveParcel(doc, parcel, items);
  if (!live.ok || live.signature !== plan.signature) return true;
  return plan.objects.some(o => {
    const e = items.get(o.uid)?.entity;
    return !e || JSON.stringify(objectAt(e, live.placement)) !== o.signature;
  }) || plan.output.some(uid => items.get(uid)?.entity.geoPlan !== parcel.id);
}

function drawTable(entities, table, base, h) {
  const cells = [table.columns, ...table.rows.map(r => r.cells)];
  const widths = table.columns.map((_, i) => cells.reduce((n, row) => Math.max(n, textUnits(row[i])), 0) * h + 2 * h);
  const x = [base[0]];
  for (const w of widths) x.push(x.at(-1) + w);
  const y = base[1], bottom = y - cells.length * 2 * h;
  for (const a of x) entities.push(line([a, y], [a, bottom], layers.text));
  cells.forEach((row, i) => {
    const top = y - i * 2 * h;
    entities.push(line([x[0], top], [x.at(-1), top], layers.text));
    row.forEach((text, j) => entities.push(writing([(x[j] + x[j + 1]) / 2, top - h], text, h, layers.text)));
  });
  entities.push(line([x[0], bottom], [x.at(-1), bottom], layers.text));
  return { bottom, right: x.at(-1) };
}

function drawBar(entities, bar, base, h) {
  for (const { box: [a, b, c, d], filled } of bar.boxes) {
    const pts = [[a, b], [c, b], [a, d], [c, d]].map(([x, y]) => offset(base, x, y));
    if (filled) {
      const [corner1, corner2, corner3, corner4] = pts.map(point);
      entities.push({ type: 'SOLID', layer: layers.text, colorIndex: 256, corner1, corner2, corner3, corner4,
        extrusionDirection: { x: 0, y: 0, z: 1 } });
    } else entities.push(polyline([pts[0], pts[1], pts[3], pts[2]], layers.text));
  }
  for (const l of bar.labels) entities.push(writing(offset(base, l.at[0], l.at[1] + h), l.text, h, layers.text));
}

function drawNorth(entities, north, base, h) {
  const [dx, dy] = north.dir;
  const tip = offset(base, 10 * h * dx, 10 * h * dy);
  const neck = offset(base, 6 * h * dx, 6 * h * dy);
  entities.push(line(base, tip, layers.text),
    polyline([offset(neck, -dy * h, dx * h), tip, offset(neck, dy * h, -dx * h)], layers.text));
}

/** Binanın her kenara en kısa uzaklığı, ölçü nesnesi olarak (metre): [ölçü, yazısı][] */
function houseDims(doc, plan) {
  const k = DRAWING_UNITS[plan.placement.unit], style = propsFromStyle(effectiveStyle(doc), { h0: plan.h, units: doc.units });
  const props = { ...style, layer: layers.distance, colorIndex: 256, _dimTxt: plan.h, _dimAsz: plan.h, _dimExo: 0, _dimExe: 0, _prec: 3, _lfac: 1 / k, _suffix: ' m',
    _dovr: { DIMSCALE: 1, DIMTXT: plan.h, DIMASZ: plan.h, DIMEXO: 0, DIMEXE: 0, DIMDEC: 3, DIMLFAC: 1 / k, DIMPOST: '<> m' } }; // stil güncellenince metre kalsın
  delete props._dv;
  return plan.buildings.flatMap(b => b.rows).filter(r => r.distance > 0).map(r => {
    const a = toDrawing(plan.placement, r.from), b = toDrawing(plan.placement, r.at), low = r.ok === false, text = metres(r.distance, low ? Math.floor : null) + ' m';
    return [linearDim(a, b, a, { aligned: true, props, text: low ? text : '' }), text];
  }).filter(([e]) => e);
}

/**
 * Plan yazılarının yerleri; hiçbiri ötekinin üstüne binmez. Köşe numarası ile kenar boyu önce yerleşir.
 * Ölçü yazısı yalnız kendi ölçü çizgisi boyunca kayar: hangi ölçünün yazısı olduğu belli kalır. lost: yer bulunamayan yazı sayısı
 */
function placeTexts(doc, plan) {
  const { grid, sides, table, distances, placement, h } = plan, spots = textPlacer(20 * h), texts = [], dims = [];
  let lost = 0;
  const put = (text, layer, list, angle = 0) => {
    const box = spots.first(list.map(at => textBox(at, (textUnits(text) + 0.3) * h, 1.3 * h, angle)));
    if (box) texts.push(writing(box.at, text, h, layer, angle));
    return !!box;
  };
  const far = [0, 2, 4, 6, 9, 12];
  grid.labels.forEach((l, i) => { // yazı, çizginin pencereye girdiği ucun dışında ve çizginin doğrultusundadır
    const { from, to } = grid.lines[i], L = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1, n = textUnits(l.text) / 2 + 1;
    if (!put(l.text, layers.grid, far.map(k => offset(l.at, (from[0] - to[0]) / L * (n + k) * h, (from[1] - to[1]) / L * (n + k) * h)), l.angle * Math.PI / 180)) lost++;
  });
  for (const row of table.rows) {
    const at = toDrawing(placement, [row.x, row.y]), n = textUnits(row.no) / 2 + 0.5;
    if (!put(row.no, layers.text, [1, 1.8, 2.6, 3.4].flatMap(k => [[1, 1], [-1, 1], [1, -1], [-1, -1], [0, 1.2], [0, -1.2], [1.2, 0], [-1.2, 0]].map(([x, y]) => offset(at, x * n * k * h, y * k * h))))) lost++;
  }
  for (const s of sides) {
    const a = s.angle * Math.PI / 180, along = k => offset(s.at, Math.cos(a) * k * h, Math.sin(a) * k * h);
    if (!put(s.text, layers.text, [0, 1.5, 3].flatMap(k => [0, 2, -2, 4, -4].map(u => offset(along(u), s.out[0] * k * h, s.out[1] * k * h))), a)) lost++;
  }
  for (const d of distances) {
    if (!(d.distance > 0)) continue;
    const a = toDrawing(placement, d.from), b = toDrawing(placement, d.at);
    if (!put(fmtNum(d.distance, 3) + ' m', layers.distance, [0.5, 0.35, 0.65, 0.2, 0.8].map(u => [a[0] + u * (b[0] - a[0]), a[1] + u * (b[1] - a[1])]))) lost++;
  }
  for (const [e, text] of houseDims(doc, plan)) {
    const home = textBoxOf(e), c = Math.cos(home.rot), s = Math.sin(home.rot), width = (textUnits(text) + 0.3) * h;
    const { subDefinitionPoint1: p, subDefinitionPoint2: q } = e, mid = [(p.x + q.x) / 2, (p.y + q.y) / 2], u = (home.x - mid[0]) * c + (home.y - mid[1]) * s;
    const end = Math.hypot(q.x - p.x, q.y - p.y) / 2 + width / 2 + 1.5 * h, moves = [0, ...[0, 2, 4, 7, 10, 14, 18].flatMap(k => [end + k * h - u, -end - k * h - u])];
    const list = moves.map(v => textBox([home.x + v * c, home.y + v * s], width, 1.3 * h, home.rot)), box = spots.first(list);
    if (!box) { lost++; continue; }
    if (box !== list[0]) Object.assign(e, { textPoint: { x: box.at[0], y: box.at[1], z: 0 }, _textMoved: true });
    dims.push(e);
  }
  return { texts, dims, lost, corners: spots.all.flatMap(b => b.corners) };
}

/** Uzaklık yazısı; eksik kalan uzaklık yuvarlanınca yeterli görünmesin diye aşağı, eksik miktarı yukarı yuvarlanır */
const metres = (v, round) => fmtNum(round ? round(v * 1000 + (round === Math.floor ? 1e-3 : -1e-3)) / 1000 : v, 3);
const sideName = (table, r) => table.rows.find(c => c.ring === r.ring + 1 && c.index === r.side)?.cells[3] || '';
function houseReport(b, table) {
  const why = {
    outline: t('çevre kendini kesiyor ya da alan oluşturmuyor'), type: t('çevre kapalı bir çoklu çizgi ya da daire değil'),
    size: t('köşe sayısı çok fazla'), missing: t('yaklaşma mesafesi girilmeyen kenar var'),
    across: t('en kısa çizgi parselin dışından geçen kenar var'),
  }[b.why];
  const short = b.rows.filter(r => r.ok === false).map(r => r.crossed
    ? r.required === null ? t('{side} kenarını aşıyor', { side: sideName(table, r) }) : t('{side} kenarını aşıyor, en az {v} m eksik', { side: sideName(table, r), v: metres(r.missing, Math.ceil) })
    : t('{side} kenarında {v} m eksik', { side: sideName(table, r), v: metres(r.missing, Math.ceil) }));
  const reasons = [b.where === 'outside' ? t('parselin dışında') : b.where === 'crosses' ? t('parsel sınırını aşıyor') : null, ...short, why].filter(Boolean);
  const head = t('Bina {name}: {v}', { name: b.name, v: kararMetni(b.ok) }) + (reasons.length ? ' — ' + reasons.join('; ') : '');
  return [head, ...b.rows.map(r => {
    const fail = r.ok === false, d = metres(r.distance, fail ? Math.floor : null);
    const text = r.required === null ? t('Kenar {side}: uzaklık {d} m, istenen —', { side: sideName(table, r), d })
      : t('Kenar {side}: uzaklık {d} m, istenen {r} m, fark {f} m', { side: sideName(table, r), d, r: metres(r.required),
        f: fail ? '−' + metres(r.missing, Math.ceil) : metres(r.distance - r.required) });
    return b.where === 'outside' ? text : text + ' · ' + kararMetni(r.ok);
  })];
}
function coverReport(c) {
  const m2 = v => fmtNum(v, 2) + ' m²';
  if (c.footprint === null) return [t('TAKS: {v} — bina taban alanı hesaplanamadı', { v: kararMetni(null) })];
  const lines = [t('TAKS: {a} / {b} = {v} (bina taban alanı / hesaplanan parsel alanı)', { a: m2(c.footprint), b: m2(c.area), v: fmtNum(c.ratio, 3) })];
  if (c.deedRatio !== null) lines.push(t('TAKS: {a} / {b} = {v} (bina taban alanı / tapu alanı)', { a: m2(c.footprint), b: m2(c.deedArea), v: fmtNum(c.deedRatio, 3) }));
  if (c.permitted !== null) {
    const why = c.why === 'differ' ? t('iki parsel alanı farklı sonuç veriyor') : c.why === 'outside' ? t('bina parselin içinde değil') : '';
    lines.push(t('İzin verilen TAKS (imar durumundan girilen): {p} · {v}', { p: fmtNum(c.permitted, 3), v: kararMetni(c.ok) }) + (why ? ' — ' + why : ''));
  }
  return lines;
}

function drawPlan(doc, plan) {
  const { grid, bar, arrow, northText, table, report, setback, distances, placement, window, h, marks } = plan;
  const entities = [], left = (at, text) => ({ ...writing(at, text, h, layers.text), halign: 0 });
  for (const seg of grid.lines) entities.push(line(seg.from, seg.to, layers.grid));
  entities.push(...marks.texts);
  for (const piece of setback.pieces) for (const ring of piece.rings) {
    const e = polyline(ring.points.map(p => toDrawing(placement, p)), layers.setback);
    ring.bulges?.forEach((bulge, i) => { e.vertices[i].bulge = bulge; });
    entities.push(e);
  }
  for (const d of distances) if (d.distance > 0) entities.push(line(toDrawing(placement, d.from), toDrawing(placement, d.at), layers.distance));
  entities.push(...dimEntities(doc, marks.dims));
  // Paftada iki pencereyle gösterilen yerler: plan (yazıları ve ölçülen nesnelerle) ve yan bilgiler
  const ends = [...distances.filter(d => d.from), ...plan.buildings.flatMap(b => b.rows)].map(d => toDrawing(placement, d.from));
  const main = boxOf([window.slice(0, 2), window.slice(2), ...marks.corners, ...ends]);
  const x = main[2] + 4 * h, y = window[3], barEnd = x + 12 * h + bar.width + textUnits(bar.labels.at(-1).text) / 2 * h;
  drawNorth(entities, arrow, [x + 4 * h, y - 12 * h], h);
  drawBar(entities, bar, [x + 12 * h, y - 12 * h], h);
  const { bottom, right } = drawTable(entities, table, [x, y - 16 * h], h);
  const width = Math.max(right, barEnd) - x;
  // Uzun satırlar kâğıdı büyütmesin: tablo ile ölçek çubuğunun genişliğinde bölünür
  const north = wrapText(northText, width / h - 10), lines = report.flatMap(text => wrapText(text, width / h));
  north.forEach((text, i) => entities.push(left([x + 10 * h, y - (4 + 1.7 * i) * h], text.trim())));
  lines.forEach((text, i) => entities.push(left([x + (text.length - text.trimStart().length) * h, bottom - (2 + 2 * i) * h], text.trim())));
  const tip = [x + 4 * h + 10 * h * arrow.dir[0], y - 12 * h + 10 * h * arrow.dir[1]];
  const wide = Math.max(width, ...lines.map(text => (textUnits(text) + 1) * h), ...north.map(text => (textUnits(text) + 11) * h));
  const frames = { plan: main, side: boxOf([[x, y], [x + wide, bottom - (2 * lines.length + 1) * h], offset(tip, -h, -h), offset(tip, h, h)]) };
  return { entities, frames };
}

export function previewSite(doc, parcel, options, selected = []) {
  const items = lookup(doc);
  const live = liveParcel(doc, parcel, items);
  if (!live.ok) return live;
  const { rings, placement, area } = live;
  const { scale, deedArea, setbacks, north, step = null } = options;
  if (!(scale > 0 && Number.isFinite(scale))) return fail(t('Ölçek geçersiz'));
  if (deedArea != null && !(deedArea > 0 && Number.isFinite(deedArea))) return fail(t('Tapu alanı geçersiz'));
  const h = 2.5 * scale * DRAWING_UNITS[placement.unit] / 1000;
  if (!(h > 0 && Number.isFinite(h))) return fail(t('Ölçek geçersiz'));
  const bar = scaleBar({ scale, unit: placement.unit });
  if (!bar.ok) return bar;
  const bounds = boxOf(rings.flatMap(r => {
    const points = r.points.map(q => toDrawing(placement, q));
    return r.bulges ? [...points, ...loopSegs(toLoop({ points, bulges: r.bulges })).flatMap(extremes)] : points;
  }));
  // Çevredeki boşluk kâğıtta en çok 25 mm'dir. Ağ aralığı yazılmadıysa her yönde iki çizgi görünene dek küçülür (kâğıtta 20 mm'ye kadar)
  const k = DRAWING_UNITS[placement.unit], rim = v => Math.max(h * 5, Math.min(v * k, h * 10)), size = Math.min(bounds[2] - bounds[0], bounds[3] - bounds[1]);
  let spacing = step ?? roundStep(scale / 10);
  for (const mm of [50, 25, 20]) if (step === null && size + 2 * rim(spacing) < 2 * spacing * k) spacing = roundStep(scale * mm / 1000);
  const margin = rim(spacing);
  const window = bounds.map((v, i) => i < 2 ? v - margin : v + margin);
  // Grid döngüsünün sayaçları birer birer ilerleyebilmeli.
  const [x0, y0, x1, y1] = window;
  const indices = [[x0, y0], [x0, y1], [x1, y0], [x1, y1]].flatMap(p => toGrid(placement, p).map(v => v / spacing));
  if (!(spacing > 0) || !indices.every(v => Math.abs(v) < Number.MAX_SAFE_INTEGER)) return fail(t('Ağ aralığı geçersiz'));
  const grid = coordinateGrid({ placement, scale, window, style: 'line', step: spacing });
  if (!grid.ok) return grid;
  const center = toGrid(placement, [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2]);
  const arrows = northArrow(placement, center);
  const arrow = north === 'true' ? arrows.true : arrows.grid;
  if (!arrow) return fail(arrows.texts[1]);
  const northText = arrows.texts[north === 'true' ? 1 : 0];
  const table = vertexTable(rings, { start: 'file', direction: 'file', digits: 3 });
  const sides = sideLabels(rings, { placement, scale, gapMm: 3 });
  const label = parcelLabel({ ...parcel.data, area, deedArea });
  const setback = setbackArea(rings, setbacks);
  if (setback.status === 'error') return fail(setback.message);
  const objects = [];
  for (const uid of selected) {
    const e = items.get(uid)?.entity;
    if (!e) return fail(t('Çizim değişti'));
    objects.push({ uid, name: objectName(e), ...objectAt(e, placement) });
  }
  const houses = new Set(options.buildings || []);
  const distances = borderDistances(rings, objects.filter(o => !houses.has(o.uid)));
  const outlines = [], buildings = objects.filter(o => houses.has(o.uid)).map(({ uid, name }) => {
    const outline = outlineOf(items.get(uid).entity, placement);
    outlines.push(outline);
    return { uid, name, ...(outline ? buildingCheck(rings, outline, setbacks) : { where: null, ok: null, why: 'type', rows: [] }) };
  });
  const { permitted = null } = options;
  if (permitted !== null && !(permitted > 0 && permitted <= 1)) return fail(t('İzin verilen TAKS 0 ile 1 arasında olmalı (ör. 0,40)'));
  const cover = buildings.length ? coverage(outlines, area, { deedArea, permitted, inside: buildings.every(b => b.where === 'inside') }) : null;
  const report = [parcel.title, '1:' + scale, ...label.lines.filter(l => l.kind !== 'title').map(l => l.text),
    setback.message, ...distances.map(d => d.name + ' · ' + d.text), ...buildings.flatMap(b => houseReport(b, table)), ...(cover ? coverReport(cover) : [])];
  const plan = { ...live, grid, bar, window, arrow, northText, table, sides, label, setback, distances, buildings, cover, report, h, objects, options };
  plan.marks = placeTexts(doc, plan);
  if (plan.marks.lost) report.push(t('Bu ölçekte yer bulunamayan {n} yazı plana konmadı; değerler tabloda ve bu listede', { n: plan.marks.lost }));
  return plan;
}

export function placeSite(doc, parcel, plan) {
  if (!plan.ok) return plan;
  const items = lookup(doc);
  const live = liveParcel(doc, parcel, items);
  if (!live.ok || live.signature !== plan.signature || plan.objects.some(({ uid, name, ...obj }) => {
    const e = items.get(uid)?.entity;
    return !e || JSON.stringify(objectAt(e, live.placement)) !== JSON.stringify(obj);
  })) return fail(t('Çizim değişti'));
  const before = geoStore().plans || [];
  const previous = planOf(parcel);
  const old = (previous?.output || []).map(uid => items.get(uid)).filter(o => o?.entity.geoPlan === parcel.id);
  const drawn = drawPlan(doc, plan), frames = { scale: plan.options.scale, ...drawn.frames };
  const entities = drawn.entities.map(e => ({ ...e, geoPlan: parcel.id }));
  const objects = plan.objects.map(({ uid, name, ...obj }) => ({ uid, signature: JSON.stringify(obj) }));
  return commitGeo(doc, t('Vaziyet planı'), entities, old, (redo, output) => {
    geoStore().plans = redo ? [...before.filter(p => p.parcel !== parcel.id),
      { parcel: parcel.id, signature: plan.signature, options: plan.options, objects, frames, output, ...(parcel.drawn ? { drawn: parcel } : {}) }] : before;
  });
}

const sheetStale = (sheet, plan) => JSON.stringify(sheet.frames) !== JSON.stringify(plan?.frames);

/** Çizimdeki planı gösteren antetli pafta; pencereler canlıdır, tablo ve sonuçlar kopyalanmaz */
export function createSheet(doc, parcel) {
  const plan = planOf(parcel), H = getHost();
  if (!plan?.frames || siteStale(doc, parcel, plan)) return fail(t('Vaziyet planı güncel değil'));
  const { frames } = plan, unitMm = 1000 / DRAWING_UNITS[drawingUnit(doc)], mm = unitMm / frames.scale;
  const boxes = [frames.plan, frames.side], sizes = boxes.map(b => [(b[2] - b[0]) * mm, (b[3] - b[1]) * mm]);
  const fit = fitSheet(...sizes, PAPERS);
  if (!fit) return fail(t('Plan bu ölçekte A0 kâğıda sığmıyor: ölçek paydasını büyütün'));
  const viewports = fit.boxes.map((box, i) => {
    const [x0, y0, x1, y1] = boxes[i];
    return { ...makeViewport(box, doc, unitMm), displayCenter: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, viewHeight: y1 - y0, locked: true };
  });
  const layouts = doc.layouts || [], title = tOut('Vaziyet planı'), name = findLayout(layouts, title) < 0 ? title : copyName(layouts, title);
  const meta = H.project?.().meta || {}, d = parcel.data || {}, [W, height] = fit.size;
  const fileBase = (H.app?.fileName || '').replace(/\.(dwg|dxf|vcad)$/i, '');
  // Yer: proje bilgisindeki, yoksa parsel dosyasından okunan il, ilçe, mahalle, ada/parsel
  const place = meta.location || [d.il, d.ilce, d.mahalle, d.ada && d.parsel ? d.ada + '/' + d.parsel : ''].filter(Boolean).join(' ');
  const entities = layoutFrame(doc, W, height, {
    PROJE: meta.project || fileBase, YER: place, YAPI_SAHIBI: meta.owner || '', MUELLIF: meta.author || '', PAFTA_ADI: name,
    OLCEK: scaleText(viewports, unitMm), TARIH: new Date().toLocaleDateString(numLocale(getOutLang())), KAGIT: fit.paper + ' ' + tcOut('kâğıt', 'yatay'),
  }, { meta, fileBase });
  const layout = { name, min: { x: 0, y: 0 }, max: { x: W, y: height }, entities, viewports, geoSheet: { parcel: parcel.id, frames: structuredClone(frames) } };
  addLayout(doc, layout, { lead: H.editor.doc, refresh: () => H.app?.renderLayoutTabs?.() });
  H.app?.setLayout?.(doc.layouts.indexOf(layout));
  return { ok: true, layout };
}

function siteFields(doc, parcel, selection, body, place) {
  const { h } = getHost();
  const live = liveParcel(doc, parcel);
  if (!live.ok) {
    body.replaceChildren(planOf(parcel) ? h('p', {}, t('Vaziyet planı güncel değil')) : '', h('p', {}, live.problem));
    return;
  }
  const prior = planOf(parcel);
  const stale = siteStale(doc, parcel);
  const saved = prior?.options;
  const input = value => h('input', { type: 'text', size: 9, value: String(value ?? '') });
  const scales = h('datalist', { id: 'vaziyet-olcek' }, ...[200, 500, 1000].map(v => h('option', { value: String(v) })));
  const scale = h('input', { type: 'text', size: 9, value: String(saved?.scale ?? 500), list: 'vaziyet-olcek' }), step = input(saved?.step), deed = input(saved?.deedArea);
  const north = geoSelect([['grid', t('Grid kuzeyi')], ['true', t('Coğrafi kuzey')]], saved?.north || 'grid');
  const distances = live.rings.map((r, i) => r.points.map((_, j) =>
    input(prior?.signature === live.signature ? saved.setbacks?.[i]?.[j] : null)));
  const table = vertexTable(live.rings, { start: 'file', direction: 'file', digits: 3 });
  const rows = table.rows.map(r => [...r.cells, distances[r.ring - 1][r.index]]);
  const selected = selection.filter(e => !parcel.uids.includes(e.uid) && !e.geoParcel && !e.geoPlan).map(e => e.uid);
  // Yenileme, önceki planda ölçülen nesneleri sessizce bırakmaz
  const items = lookup(doc), measured = (prior?.objects || []).map(o => o.uid).filter(uid => !selected.includes(uid));
  const earlier = measured.filter(uid => items.has(uid)), lost = measured.length - earlier.length;
  const keep = h('input', { type: 'checkbox', checked: true });
  keep.checked = true;
  // Kapalı çizgiler bina sayılır; başka nesneyi (direk dairesi, blok) kullanıcı işaretler
  const houses = [...selected, ...earlier].map(uid => ({ uid, e: items.get(uid).entity })).filter(({ e }) => HOUSE_TYPES.has(e.type)).map(({ uid, e }) => {
    const box = h('input', { type: 'checkbox' });
    box.checked = earlier.includes(uid) ? !!saved.buildings?.includes(uid) : isOutline(e);
    return { uid, box, name: objectName(e) };
  });
  const permitted = input(saved?.permitted);
  const strays = [...items.values()].filter(({ entity: e }) => e.geoPlan === parcel.id && !prior?.output.includes(e.uid)).length;
  const notes = [
    parcel.unplaced ? t('Parselin yerleşim kaydı yok: koordinatlar çizimin kendi koordinatlarıdır') : null,
    live.edited ? t('Parsel sınırı okunan koordinatlardan farklı: taşınmış ya da düzenlenmiş') : null,
    lost ? t('Önceki planda ölçülen {n} nesne çizimde yok', { n: lost }) : null,
    strays ? t('{n} nesne önceki çıktının kopyası ya da parçalanmış hâli; bunlar silinmez', { n: strays }) : null,
  ].filter(Boolean);
  const result = h('div', {});
  const submit = geoButton(t('Çizime işle'), () => {
    if (plan?.ok) place(() => placeSite(doc, parcel, plan));
  }, true);
  let plan;
  const refresh = () => {
    const options = { scale: decimal(scale.value), step: decimal(step.value), deedArea: decimal(deed.value),
      north: north.value, setbacks: distances.map(r => r.map(v => decimal(v.value))) };
    // "1.000" → 1:1, "1.250" m² → 1,25 m² olurdu: her sayı alanında belirsiz yazılış sorulur (yüklenmiş kayıtlı değer belirsiz değildir)
    const numbers = [[deed, saved?.deedArea], [step, saved?.step], ...(houses.length ? [[permitted, saved?.permitted]] : []),
      ...distances.flatMap((r, i) => r.map((el, j) => [el, prior?.signature === live.signature ? saved.setbacks?.[i]?.[j] : null]))];
    const why = numbers.map(([el, v]) => (el.value === String(v) ? '' : fieldWhy(el.value))).find(Boolean);
    const marked = houses.filter(b => b.box.checked && (keep.checked || !earlier.includes(b.uid))).map(b => b.uid);
    if (marked.length) Object.assign(options, { buildings: marked, permitted: decimal(permitted.value) });
    plan = /^\d{1,3}(?:[.,]\d{3})+$/.test(scale.value.trim()) ? fail(t('Ölçek paydasını binlik ayırıcı kullanmadan yazın (ör. 1000)'))
      : why ? fail(why) : previewSite(doc, parcel, options, keep.checked ? [...selected, ...earlier] : selected);
    submit.disabled = !plan.ok;
    const changed = prior && !stale && JSON.stringify(options) !== JSON.stringify(saved);
    result.replaceChildren(changed ? h('div', { style: 'color:var(--warn)' }, t('Çizimdeki plan bu girdilerle yapılmadı')) : '',
      ...(plan.ok ? plan.report : [plan.problem]).map(text => h('div', {}, text)));
  };
  const invalidate = () => { plan = null; submit.disabled = true; result.replaceChildren(h('div', {}, t('Girdiler değişti. Önizleme düğmesine basın.'))); };
  const controls = h('div', { oninput: invalidate, onchange: invalidate },
    geoField(t('Ölçek') + ' 1 :', scale), scales, geoField(t('Ağ aralığı (m)'), step),
    geoField(t('Tapu alanı (m²)'), deed), north,
    earlier.length ? geoField(t('Önceki planda ölçülen nesneleri de ölç ({n})', { n: earlier.length }), keep) : null,
    ...houses.map(b => geoField(t('{name} binadır', { name: b.name }), b.box)),
    houses.length ? geoField(t('İzin verilen TAKS (imar durumundan)'), permitted) : null,
    geoTable([...table.columns, t('Yaklaşma (m)')], rows));
  const system = crsOf(live.placement.crs)?.name || t('Yerel düzlem (m)');
  body.replaceChildren(h('p', {}, system, ' · ', live.placement.unit, ' · ', parcel.title),
    stale ? h('p', { style: 'color:var(--warn)' }, t('Vaziyet planı güncel değil')) : '',
    prior ? h('p', {}, t('Yeniden yerleştirme önceki çıktıyı siler')) : '',
    ...notes.map(text => h('p', { style: 'color:var(--warn)' }, text)),
    controls, result, h('div', { class: 'actions' }, geoButton(t('Önizleme'), refresh), submit,
      prior?.frames && !stale ? geoButton(t('Çizimdeki planla pafta oluştur'), () => place(() => createSheet(doc, parcel))) : null));
  refresh();
}

export function siteDialog(ed) {
  const doc = ed.doc, { h } = getHost();
  const selection = [...ed.sel].map(id => doc.items.get(id)?.e).filter(Boolean);
  const selected = new Set(selection.map(e => e.uid));
  // Silinmiş parsel ancak çizimde planı kaldıysa listelenir
  const alive = new Set(liveParcels(doc)), parcels = geoStore().parcels.filter(p => alive.has(p) || planOf(p));
  const recorded = new Set(parcels.flatMap(p => p.uids));
  for (const e of selection) {
    if (e.geoPlan || recorded.has(e.uid) || e.geoParcel && e.layer === parcelLayers.hole) continue;
    if ((straight(e) || flat(e) && e.vertices.length > 2) && (e.flag & 1)) parcels.push(drawingParcel(doc, e));
  }
  for (const { drawn } of geoStore().plans || []) if (drawn && !parcels.some(p => p.id === drawn.id)) parcels.push(drawn);
  if (!parcels.length) return getHost().toast(t('Bir parsel ya da kapalı çoklu çizgi seçin'), true);
  // Parsel ile bina birlikte (ya da yalnız bina) seçildiyse parsel, seçilen çevreleri içine alan sınırdır
  const outer = new Map(parcels.map(p => [p, liveParcel(doc, p)]).filter(([, l]) => l.ok).map(([p, l]) => [p, ringInfo(flatten(l.rings[0]))]));
  const around = [...outer].filter(([p, o]) => [...outer].every(([q, i]) => q === p || !q.uids.some(uid => selected.has(uid)) || (i.area < o.area && ringInside(i, o))));
  const picked = parcels.filter(p => p.uids.some(uid => selected.has(uid)));
  const chosen = picked.length && around.length === 1 ? [around[0][0]] : picked;
  return geoDialog(doc, t('Vaziyet planı'), (body, place) => {
    const picker = geoSelect([['', '—'], ...parcels.map((p, i) => [p.id, (i + 1) + ' · ' + p.title])],
      chosen.length === 1 ? chosen[0].id : parcels.length === 1 ? parcels[0].id : '');
    const panel = h('div', {});
    picker.onchange = () => {
      const parcel = parcels.find(p => p.id === picker.value);
      if (parcel) siteFields(doc, parcel, selection, panel, place);
      else panel.replaceChildren();
    };
    body.append(geoField(t('Parsel'), picker), panel);
    picker.onchange();
  });
}

// MESAJLAR ve yazdırma uyarısı (placed.js STALE_CODES) pencereyle aynı yargıyı verir. Çıktısı silinmiş plan çizimde değildir.
registerPack({
  id: 'vaziyet', name: t('Çizimdeki vaziyet planının güncelliği'), version: '1', builtin: true,
  desc: t('Parsel, bina ya da çıktı değiştikten sonra yenilenmemiş vaziyet planı'),
  rules: [{
    code: 'VAZIYET.CIZIMESKI', scope: 'project', severity: 'warning', title: t('Vaziyet planı güncel değil'), fix: t('VAZIYET ile planı yeniden yerleştirin'), fixCmd: 'VAZIYET',
    check: (_, ctx) => {
      const { plans = [], parcels = [] } = ctx.project?.ext?.geomap || {}, sheets = (ctx.doc?.layouts || []).filter(l => l.geoSheet);
      if (!ctx.doc || !(plans.length || sheets.length)) return [];
      const items = lookup(ctx.doc), left = plan => plan?.output.find(uid => items.get(uid)?.entity.geoPlan === plan.parcel);
      return [
        ...plans.flatMap(p => {
          const parcel = parcels.find(q => q.id === p.parcel) || p.drawn, uid = left(p);
          if (!parcel || !uid || !siteStale(ctx.doc, parcel, p)) return [];
          return [{ key: `vaziyet|${p.parcel}`, refs: { uids: [uid] }, message: parcel.title + ': ' + t('Vaziyet planı güncel değil') }];
        }),
        // Paftanın penceresi, planın sonradan değişen yerini ya da ölçeğini göstermez; planı silinmiş pafta boştur
        ...sheets.filter(l => { const plan = plans.find(p => p.parcel === l.geoSheet.parcel); return !left(plan) || sheetStale(l.geoSheet, plan); })
          .map(l => ({ key: 'vaziyet-pafta|' + l.name, refs: { uids: [] }, message: t('Vaziyet paftası çizimdeki planla uyuşmuyor, yeniden oluşturun: {name}', { name: l.name }) })),
      ];
    },
  }],
});

geoTag('geoPlan', t('Vaziyet planı'));
registerCommand(['VAZIYET', 'VAZİYET', 'SITEPLAN'], 'siteplan');
registerAction('siteplan', siteDialog);
