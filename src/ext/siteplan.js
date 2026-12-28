// VAZIYET — sınırların kaynağı canlı çizim, koordinatların kaynağı parselin yerleşim kaydıdır.
import { registerAction, registerCommand, getHost } from '../ext-api.js';
import { t, fmtNum } from '../i18n.js';
import { crsOf } from '../geo/crs.js';
import { boxOf, checkRange, checkRings, makeResult } from '../geo/common.js';
import { measureParcel } from '../geo/parcel.js';
import {
  borderDistances, coordinateGrid, DRAWING_UNITS, makePlacement, northArrow, parcelLabel,
  readPlacement, roundStep, scaleBar, setbackArea, sideLabels, toDrawing, toGrid, vertexTable,
} from '../geo/siteplan.js';
import {
  commitGeo, decimal, drawingUnit, geoButton, geoDialog, geoField, geoSelect, geoStore,
  geoTable, geoTag, polyline, writing,
} from './geomap.js';

const layers = { grid: 'VC-VAZIYET-AG', text: 'VC-VAZIYET-YAZI', setback: 'VC-VAZIYET-YAKLASMA', distance: 'VC-VAZIYET-MESAFE' };
const fail = problem => ({ ok: false, problem });
const point = ([x, y]) => ({ x, y });
const xy = p => [p?.x, p?.y];
const offset = ([x, y], dx, dy) => [x + dx, y + dy];
const line = (a, b, layer) => ({ type: 'LINE', layer, colorIndex: 256, startPoint: point(a), endPoint: point(b) });
const lookup = doc => new Map([...doc.items].map(([id, it]) => [it.e.uid, { id, entity: it.e }]));
const planOf = parcel => geoStore().plans?.find(p => p.parcel === parcel.id);

function straight(e) {
  return (e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D') && e.vertices?.length >= 2 && e.vertices.every(v =>
    !v.bulge && Number.isFinite(v.x) && Number.isFinite(v.y)) &&
    (!e.extrusionDirection || (e.extrusionDirection.x === 0 && e.extrusionDirection.y === 0 && e.extrusionDirection.z === 1));
}

// Elle çizilmiş tek kapalı sınırın kayıtlı sistemi yoksa çizimin kendi sıfırı kullanılır.
function drawingParcel(doc, entity) {
  const unit = drawingUnit(doc);
  const placement = geoStore().parcels[0]?.placement || makePlacement({ origin: [0, 0], unit }).placement;
  return { id: entity.uid, title: t('Parsel {no}', { no: entity.handle || entity.uid }), data: {},
    placement, uids: [entity.uid], rings: [{ part: 0, hole: false }] };
}

export function liveParcel(doc, parcel, items = lookup(doc)) {
  const pl = readPlacement(parcel.placement);
  if (!pl.ok) return pl;
  if (pl.placement.unit !== drawingUnit(doc)) return fail(t('Çizimdeki yerleşimin sistemi ya da birimi farklı'));
  const rings = [];
  for (const [i, uid] of parcel.uids.entries()) {
    const e = items.get(uid)?.entity;
    if (!straight(e) || !(e.flag & 1) || e.vertices.length < 3 || (parcel.source && e.geoParcel !== parcel.id)) {
      return fail(t('Parsel sınırı eksik, açık ya da eğri'));
    }
    const { hole, part } = parcel.rings[i];
    const points = e.vertices.map(v => toGrid(pl.placement, xy(v)));
    if (points.some(p => !p.every(Number.isFinite))) return fail(t('Parsel sınırı eksik, açık ya da eğri'));
    rings.push({ hole, part, points });
  }
  const check = makeResult();
  checkRings(rings, check, '', 0);
  check.res.features.push({ rings });
  checkRange(check, crsOf(pl.placement.crs));
  if (check.res.problems.length) return fail(check.res.problems.map(p => p.message).join('\n'));
  const area = measureParcel({ rings }, { crs: pl.placement.crs }).planeArea;
  if (!(area > 0)) return fail(t('Parsel alanı hesaplanamadı'));
  return { ok: true, placement: pl.placement, rings, area, signature: JSON.stringify(rings) };
}

function objectAt(entity, placement) {
  let vertices;
  if (entity.type === 'POINT') vertices = [entity.position];
  if (entity.type === 'LINE') vertices = [entity.startPoint, entity.endPoint];
  if (straight(entity)) vertices = entity.vertices;
  return { name: entity.type + ' ' + (entity.handle || entity.uid), closed: !!(entity.flag & 1),
    points: vertices?.map(v => toGrid(placement, xy(v))) };
}

export function siteStale(doc, parcel) {
  const plan = planOf(parcel);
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
  const widths = table.columns.map((_, i) => cells.reduce((n, row) => Math.max(n, row[i].length), 0) * h + 2 * h);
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
  return bottom;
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

function drawPlan(plan) {
  const { grid, bar, arrow, northText, table, sides, report, setback, distances, placement, window, h } = plan;
  const entities = [];
  for (const seg of grid.lines) entities.push(line(seg.from, seg.to, layers.grid));
  for (const l of grid.labels) {
    const at = l.axis === 'x' ? offset(l.at, 0, -h * (l.text.length / 2 + 1)) : offset(l.at, -h * (l.text.length / 2 + 1), 0);
    entities.push(writing(at, l.text, h, layers.grid, l.angle * Math.PI / 180));
  }
  for (const s of sides) entities.push(writing(s.at, s.text, h, layers.text, s.angle * Math.PI / 180));
  for (const row of table.rows) {
    const at = toDrawing(placement, [row.x, row.y]);
    entities.push(writing(offset(at, h, h), row.no, h, layers.text));
  }
  for (const piece of setback.pieces) for (const ring of piece.rings) {
    entities.push(polyline(ring.points.map(p => toDrawing(placement, p)), layers.setback));
  }
  for (const d of distances) {
    if (!(d.distance > 0)) continue;
    const a = toDrawing(placement, d.from), b = toDrawing(placement, d.at);
    entities.push(line(a, b, layers.distance));
    entities.push(writing([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], fmtNum(d.distance, 3) + ' m', h, layers.distance));
  }
  const x = window[2] + 6 * h, y = window[3];
  drawNorth(entities, arrow, [x + 4 * h, y - 12 * h], h);
  entities.push(writing([x + (10 + northText.length / 2) * h, y - 5 * h], northText, h, layers.text));
  drawBar(entities, bar, [x + 12 * h, y - 12 * h], h);
  const bottom = drawTable(entities, table, [x, y - 16 * h], h);
  report.forEach((text, i) => entities.push(writing([x + text.length * h / 2, bottom - (2 + 2 * i) * h], text, h, layers.text)));
  return entities;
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
  const bounds = boxOf(rings.flatMap(r => r.points.map(q => toDrawing(placement, q))));
  const spacing = step ?? roundStep(scale / 10);
  const margin = Math.max(h * 5, spacing * DRAWING_UNITS[placement.unit]);
  const window = bounds.map((v, i) => i < 2 ? v - margin : v + margin);
  // Grid döngüsünün sayaçları birer birer ilerleyebilmeli.
  const [x0, y0, x1, y1] = window;
  const indices = [[x0, y0], [x0, y1], [x1, y0], [x1, y1]].flatMap(p => toGrid(placement, p).map(v => v / spacing));
  if (!(spacing > 0) || !indices.every(v => Math.abs(v) < Number.MAX_SAFE_INTEGER)) return fail(t('Ağ aralığı geçersiz'));
  const grid = coordinateGrid({ placement, scale, window, style: 'line', step });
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
    objects.push({ uid, ...objectAt(e, placement) });
  }
  const distances = borderDistances(rings, objects);
  const report = [parcel.title, '1:' + scale, ...label.lines.filter(l => l.kind !== 'title').map(l => l.text),
    setback.message, ...distances.map(d => d.name + ' · ' + d.text)];
  return { ...live, grid, bar, window, arrow, northText, table, sides, label, setback, distances, report, h, objects, options };
}

export function placeSite(doc, parcel, plan) {
  if (!plan.ok) return plan;
  const items = lookup(doc);
  const live = liveParcel(doc, parcel, items);
  if (!live.ok || live.signature !== plan.signature || plan.objects.some(({ uid, ...obj }) => {
    const e = items.get(uid)?.entity;
    return !e || JSON.stringify(objectAt(e, live.placement)) !== JSON.stringify(obj);
  })) return fail(t('Çizim değişti'));
  const store = geoStore();
  const before = store.plans || [];
  const previous = planOf(parcel);
  const old = (previous?.output || []).map(uid => items.get(uid)).filter(o => o?.entity.geoPlan === parcel.id);
  const entities = drawPlan(plan).map(e => ({ ...e, geoPlan: parcel.id }));
  const objects = plan.objects.map(({ uid, ...obj }) => ({ uid, signature: JSON.stringify(obj) }));
  return commitGeo(doc, t('Vaziyet planı'), entities, old, (redo, output) => {
    store.plans = redo ? [...before.filter(p => p.parcel !== parcel.id),
      { parcel: parcel.id, signature: plan.signature, options: plan.options, objects, output }] : before;
  });
}

function siteFields(doc, parcel, selection, body, place) {
  const { h } = getHost();
  const live = liveParcel(doc, parcel);
  if (!live.ok) {
    body.replaceChildren(planOf(parcel) ? h('p', {}, t('Vaziyet planı güncel değil')) : null, h('p', {}, live.problem));
    return;
  }
  const prior = planOf(parcel);
  const stale = siteStale(doc, parcel);
  const saved = prior?.options;
  const input = value => h('input', { type: 'text', size: 9, value: String(value ?? '') });
  const scale = input(saved?.scale ?? 500), step = input(saved?.step), deed = input(saved?.deedArea);
  const north = geoSelect([['grid', t('Grid kuzeyi')], ['true', t('Coğrafi kuzey')]], saved?.north || 'grid');
  const distances = live.rings.map((r, i) => r.points.map((_, j) =>
    input(prior?.signature === live.signature ? saved.setbacks?.[i]?.[j] : null)));
  const table = vertexTable(live.rings, { start: 'file', direction: 'file', digits: 3 });
  const rows = table.rows.map(r => [...r.cells, distances[r.ring - 1][r.index]]);
  const selected = selection.filter(e => !parcel.uids.includes(e.uid) && !e.geoParcel && !e.geoPlan);
  const result = h('div', {});
  const submit = geoButton(t('Çizime işle'), () => {
    if (plan?.ok) place(() => placeSite(doc, parcel, plan));
  }, true);
  let plan;
  const refresh = () => {
    const options = { scale: decimal(scale.value), step: decimal(step.value), deedArea: decimal(deed.value),
      north: north.value, setbacks: distances.map(r => r.map(v => decimal(v.value))) };
    plan = previewSite(doc, parcel, options, selected.map(e => e.uid));
    submit.disabled = !plan.ok;
    result.replaceChildren(...(plan.ok ? plan.report : [plan.problem]).map(text => h('div', {}, text)));
  };
  const invalidate = () => { plan = null; submit.disabled = true; result.replaceChildren(); };
  const controls = h('div', { oninput: invalidate, onchange: invalidate },
    geoField(t('Ölçek') + ' 1 :', scale), geoField(t('Ağ aralığı (m)'), step),
    geoField(t('Tapu alanı (m²)'), deed), north,
    geoTable([...table.columns, t('Yaklaşma (m)')], rows));
  const system = crsOf(live.placement.crs)?.name || t('Yerel düzlem (m)');
  body.replaceChildren(h('p', {}, system, ' · ', live.placement.unit, ' · ', parcel.title),
    stale ? h('p', { style: 'color:var(--warn)' }, t('Vaziyet planı güncel değil')) : null,
    prior ? h('p', {}, t('Yeniden yerleştirme önceki çıktıyı siler')) : null,
    controls, result, h('div', { class: 'actions' }, geoButton(t('Önizleme'), refresh), submit));
  refresh();
}

export function siteDialog(ed) {
  const doc = ed.doc, { h } = getHost();
  const selection = [...ed.sel].map(id => doc.items.get(id)?.e).filter(Boolean);
  const selected = new Set(selection.map(e => e.uid));
  const parcels = [...geoStore().parcels];
  for (const e of selection) {
    if (!e.geoParcel && !e.geoPlan && straight(e) && (e.flag & 1)) parcels.push(drawingParcel(doc, e));
  }
  if (!parcels.length) return getHost().toast(t('Bir parsel ya da kapalı çoklu çizgi seçin'), true);
  const chosen = parcels.filter(p => p.uids.some(uid => selected.has(uid)));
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

geoTag('geoPlan', t('Vaziyet planı'));
registerCommand(['VAZIYET', 'VAZİYET', 'SITEPLAN'], 'siteplan');
registerAction('siteplan', siteDialog);
