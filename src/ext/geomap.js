// PARSELOKU — yalnız seçilen dosyalar ve yapıştırılan metin. Gridde [sağa, yukarı], çizimde [x, y].
import { registerAction, registerCommand, registerXdataField, extData, getHost } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { newId } from '../editor.js';
import { newUid } from '../uid.js';
import { grouped, groupedWhy, decimalJudge, fieldWhy } from '../pv/numgroup.js';
import { t, fmtNum } from '../i18n.js';
import { readGeoJson } from '../geo/geojson.js';
import { readKml, readKmz } from '../geo/kml.js';
import { readShapefile } from '../geo/shp.js';
import { GEO_LIMITS, boxOf, tooBig, tooMany, makeResult, checkRange, checkRings, closeRing, decodeText } from '../geo/common.js';
import { SYSTEMS, crsOf, guessCrs } from '../geo/crs.js';
import { fitPlanar, makeShift7, transformPoints } from '../geo/datum.js';
import { measureParcel, recogniseParcel, removeDuplicateVertices } from '../geo/parcel.js';
import { cornersResult, orderCorners, proposeOrder } from '../geo/pointlist.js';
import { decodeTerrainText, readPoints, sniffPoints } from '../pv/terrainio.js';
import { labelPoint, makePlacement, readPlacement, suggestOrigin, toDrawing, toGrid, DRAWING_UNITS, parcelLabel } from '../geo/siteplan.js';

export const layers = { outer: 'VC-PARSEL', hole: 'VC-PARSEL-DELIK', label: 'VC-PARSEL-YAZI' };
const readers = { geojson: readGeoJson, json: readGeoJson, kml: readKml, kmz: readKmz };
const fail = (problem) => ({ ok: false, problem });
const local = 'local';
const systemName = (id) => id === local ? t('Yerel düzlem (m)') : crsOf(id)?.name;
const needsChoice = (r) => !r.crs || r.problems.some(p => p.code === 'axis' || p.code === 'range');

export const drawingUnit = doc => ({ 4: 'mm', 5: 'cm', 6: 'm' })[doc.units];
export const geoStore = () => extData('geomap', { v: 1, parcels: [] });
registerExtBlank('geomap', geoStore);
/** Sınırı hâlâ çizimde olan kayıtlar. Silinen parselin kaydı Geri al için durur ama yeni okumayı bağlamaz */
export function liveParcels(doc) {
  const uids = new Set([...doc.items.values()].map(it => it.e.uid));
  return geoStore().parcels.filter(p => p.uids.some(uid => uids.has(uid)));
}
export const livePlacement = doc => liveParcels(doc)[0]?.placement;

export function decimal(value) {
  const s = String(value ?? '').trim();
  if (!s) return null;
  return /^[+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+)$/.test(s) ? Number(s.replace(',', '.')) : NaN;
}

function rows(text, count) {
  const result = [], cells = [], lines = [];
  for (const [i, row] of text.split(/\r\n?|\n/).entries()) {
    if (!row.trim()) continue;
    if (result.length >= GEO_LIMITS.maxPoints) return fail(tooMany(GEO_LIMITS.maxPoints));
    const raw = row.trim().split(/\s*;\s*|\s+/), values = raw.map(decimal);
    if (raw.some(grouped)) return fail(t('{n}. satır: {why}', { n: i + 1, why: groupedWhy() }));
    if (count === 2 && values.length > count) {
      return fail(t('{n}. satırda {k} değer var; yalnız Y ve X yazın, nokta numarası ve yükseklik yazmayın', { n: i + 1, k: values.length }));
    }
    if (values.length !== count || !values.every(Number.isFinite)) {
      return fail(t('{n}. satırda koordinat eksik ya da geçersiz', { n: i + 1 }));
    }
    result.push(values);
    for (let c = 0; c < count; c += 2) cells.push(raw.slice(c, c + 2));
    lines.push(i + 1);
  }
  // "1.100" bin yüz mü, bir virgül bir mi: ARAZIOKU ve COORDIN ile aynı kural
  const J = decimalJudge(cells), at = cells.findIndex(r => J.why(r));
  if (at >= 0) return fail(t('{n}. satır: {why}', { n: lines[Math.floor(at * 2 / count)], why: J.why(cells[at]) }));
  return { ok: true, values: result, note: J.note };
}

export function readCoordinates(text, props = {}) {
  const out = makeResult();
  if (text.length > GEO_LIMITS.maxBytes) return out.fail('size', tooBig(text.length, GEO_LIMITS.maxBytes));
  const parsed = rows(text, 2);
  if (!parsed.ok) return out.fail('coordinate', parsed.problem);
  if (parsed.note) out.info('decimal', parsed.note);
  const points = closeRing(parsed.values, out, '', 0);
  if (points) {
    const rings = [{ points, part: 0, hole: false }];
    checkRings(rings, out, '', 0);
    out.res.features.push({ type: 'polygon', rings, props });
  }
  return out.done();
}

// Bir seçimde tek ana dosya. Farklı ada ait yan dosyayı bağlamak öznitelikleri yanlış parsele taşır.
export async function readParcelFiles(files) {
  const out = makeResult();
  const parts = new Map();
  let base;
  // SHP takımının okunmayan üyeleri (dizinler, QGIS tanımı, üst veri) seçimde kalabilir
  const companion = name => /^(.+)\.(?:shx|sbn|sbx|qix|qpj|qmd|shp\.xml)$/i.exec(name)?.[1].toLowerCase();
  const shapes = new Set([...files].map(f => /^(.+)\.shp$/i.exec(f.name)?.[1].toLowerCase()));
  for (const file of files) {
    if (companion(file.name) != null && shapes.has(companion(file.name))) continue;
    const m = /^(.+)\.(geojson|json|kmz|kml|shp|dbf|prj|cpg)$/i.exec(file.name);
    const key = m?.[2].toLowerCase();
    if (!m || parts.has(key) || (base != null && base !== m[1].toLowerCase())) {
      return out.fail('files', t('Bir dosya ya da aynı adlı SHP ve yan dosyalarını seçin'));
    }
    base = m[1].toLowerCase();
    if (file.size > GEO_LIMITS.maxBytes) return out.fail('size', tooBig(file.size, GEO_LIMITS.maxBytes));
    parts.set(key, file);
  }
  const [type] = parts.keys();
  const shp = parts.has('shp') && [...parts.keys()].every(k => ['shp', 'prj', 'dbf', 'cpg'].includes(k));
  if (!shp && (parts.size !== 1 || !Object.hasOwn(readers, type))) {
    return out.fail('files', t('Bir dosya ya da aynı adlı SHP ve yan dosyalarını seçin'));
  }
  try {
    const data = {};
    for (const [key, file] of parts) data[key] = await file.arrayBuffer();
    const result = shp ? readShapefile(data) : readers[type](data[type]);
    // SHP'nin M alanı ve GeoJSON'un dördüncü bileşeni okuyucu sonucunda yer almıyor.
    if (result.complete && shp && new DataView(data.shp).getInt32(32, true) >= 10) {
      result.problems.push({ code: 'measure', level: 'warn', message: t('SHP ölçü değerleri (M) aktarılmaz') });
    }
    if (result.complete && (type === 'json' || type === 'geojson')) {
      const raw = JSON.parse(decodeText(data[type]).text);
      if (hasExtraCoordinates(raw)) {
        result.complete = false;
        result.problems.push({ code: 'dimension', level: 'error', message: t('Üçten fazla koordinat bileşeni var') });
      }
    }
    return result;
  } catch (err) {
    return out.fail('read', t('Dosya okunamadı ({msg})', { msg: err.message }));
  }
}

const pointFile = f => /\.(?:ncn|xyz|txt|csv|asc|pts)$/i.test(f.name);
/** Nokta listesi dosyasının metni (ARAZIOKU ile aynı okuyucu) */
export async function readPointText(files) {
  const [file] = files;
  if (files.length !== 1 || !pointFile(file)) return fail(t('Tek bir nokta dosyası seçin'));
  if (file.size > GEO_LIMITS.maxBytes) return fail(tooBig(file.size, GEO_LIMITS.maxBytes));
  try {
    return { ok: true, text: decodeTerrainText(await file.arrayBuffer()) };
  } catch (err) {
    return fail(t('Dosya okunamadı ({msg})', { msg: err.message }));
  }
}
/** Yapıştırılan metin yalnız Y ve X sütunu değilse nokta listesidir */
const isPointList = text => { const s = sniffPoints(text); return s.cols > 2 || (s.cols === 2 && s.sep === ','); };

function hasExtraCoordinates(g) {
  if (g?.type === 'FeatureCollection') return g.features.some(hasExtraCoordinates);
  if (g?.type === 'Feature') return hasExtraCoordinates(g.geometry);
  if (g?.type === 'GeometryCollection') return g.geometries.some(hasExtraCoordinates);
  const extra = a => Array.isArray(a) && (typeof a[0] === 'number' ? a.length > 3 : a.some(extra));
  return extra(g?.coordinates);
}

function datum(source, target, input) {
  if (!source || !target || (source.datum === 'ED50') === (target.datum === 'ED50')) return { ok: true };
  const direction = { from: source.id, to: target.id };
  if (input?.method === 'points') {
    const parsed = rows(input.points, 4);
    if (!parsed.ok) return parsed;
    const pairs = parsed.values.map(p => ({ from: p.slice(0, 2), to: p.slice(2) }));
    const fit = fitPlanar(pairs, direction);
    if (!fit.ok) return fit;
    const notes = [...(parsed.note ? [parsed.note] : []), ...fit.notes, t('Karesel ortalama hata (m)') + ' ' + fmtNum(fit.rms, 4)];
    if (fit.outlier) return fail(notes.join('\n'));
    return { ok: true, shift: fit.shift, notes, pairs };
  }
  if (input?.method === 'parameters') {
    const values = {};
    for (const key of ['dx', 'dy', 'dz', 'rx', 'ry', 'rz', 's']) values[key] = decimal(input[key]);
    const result = makeShift7({ ...direction, ...values, convention: input.convention });
    if (result.ok && !(result.shift.m > 0)) return fail(t('Ölçek geçersiz'));
    return result;
  }
  return fail(t('dönüşüm parametresi yok'));
}

const fields = ['il', 'ilce', 'mahalle', 'ada', 'parsel'];
// Yinelenen köşe alanı değiştirmez ve ayıklanır; delik sınıra değebilir ('touch', bilgi)
const blocking = r => r.problems.filter(p => p.level === 'error' || ['crossing', 'overlap', 'nested',
  'hole-outside', 'check-stopped', 'more', 'deleted'].includes(p.code));

// Önizleme ve çizim aynı dönüştürülmüş halkaları kullanır. Eksik okuma veya bozuk halka ile yerleşim yapılmaz.
export function previewParcels(result, options = {}) {
  const { source = needsChoice(result) ? '' : result.crs, swapped = false, target = source } = options;
  const src = crsOf(source), dest = crsOf(target);
  const warnings = new Set();
  const errors = new Set();
  const parcels = [];
  const polygons = result.features.filter(f => f.type === 'polygon');
  const skipped = result.features.length - polygons.length;
  if (skipped) warnings.add(t('{n} nokta ya da çizgi çizime alınmayacak', { n: skipped }));
  if (!polygons.length) errors.add(t('Parsel bulunamadı'));
  const blocks = blocking(result);
  const valid = result.complete && !blocks.length;
  if (!valid) errors.add([t('Okuma ya da sınır denetimi tamamlanamadı'), ...blocks.slice(0, 3).map(p => p.message)].join(' · '));
  if (!src && source !== local) errors.add(t('Koordinat sistemi bilinmiyor'));
  if (source === local ? target !== local : dest?.kind !== 'tm') errors.add(t('Yerleşim için bir düzlem (TM) sistemi seçilmeli'));
  const transform = datum(src, dest, options.datum);
  if (!transform.ok) errors.add(transform.problem);
  for (const note of transform.notes || []) warnings.add(note);
  const check = makeResult(), sourceCheck = makeResult();
  let hasZ = false;
  for (const f of polygons) {
    const info = recogniseParcel(f.props);
    for (const problem of info.conflicts) errors.add(problem);
    const data = Object.fromEntries(fields.map(k => [k, info[k]?.value ?? null]));
    const parcel = { data, name: f.name, area: null, rings: [], place: f.place };
    parcels.push(parcel);
    const rings = f.rings.map(r => ({ ...r, points: removeDuplicateVertices(r.points).points }));
    const input = swapped ? rings.map(r => ({ ...r, points: r.points.map(([x, y, ...z]) => [y, x, ...z]) })) : rings;
    sourceCheck.res.features.push({ ...f, rings: input });
    if (!transform.ok || !(src && dest?.kind === 'tm' || source === local && target === local)) {
      if (src && src.kind !== 'tm' && valid) {
        parcel.area = measureParcel({ rings: input }, { crs: src }).ellipsoidArea;
        parcel.ellipsoid = true;
      }
      continue;
    }
    for (const ring of input) {
      const converted = src ? transformPoints(ring.points, src, dest, transform) : { ok: true, points: ring.points };
      if (!converted.ok) {
        errors.add(converted.problem);
        break;
      }
      for (const note of converted.notes || []) warnings.add(note);
      if (converted.points.some(p => p.length > 2)) hasZ = true;
      parcel.rings.push({ ...ring, points: converted.points });
    }
    if (parcel.rings.length !== f.rings.length) continue;
    if (src !== dest || swapped) checkRings(parcel.rings, check, f.place, parcels.length - 1);
    const m = measureParcel(parcel, { crs: dest });
    if (!(m.planeArea > 0) || !valid) errors.add(t('Parsel alanı hesaplanamadı'));
    else parcel.area = m.planeArea;
  }
  if (hasZ) warnings.add(t('Yükseklikler kayıtta saklanır. Çizim iki boyutludur.'));
  check.res.features = parcels.filter(p => p.rings.length);
  checkRange(sourceCheck, src);
  for (const p of sourceCheck.done().problems) errors.add(p.message);
  checkRange(check, dest);
  for (const p of check.done().problems) if (p.level !== 'info') errors.add(p.message);
  return { ok: !errors.size, source, swapped, target, transform, parcels,
    notes: [...result.problems.map(p => p.message), ...warnings], errors: [...errors] };
}

export function polyline(points, layer, closed = true) {
  return { type: 'LWPOLYLINE', layer, colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0,
    vertices: points.map(([x, y]) => ({ x, y, bulge: 0 })) };
}

export function writing(at, text, height, layer, rotation = 0) {
  const [x, y] = at;
  return { type: 'TEXT', layer, colorIndex: 256, text, startPoint: { x, y }, endPoint: { x, y },
    textHeight: height, rotation, xScale: 1, halign: 1, valign: 2 };
}

// Kopyalar da XDATA taşır. Kayıtlarda yalnız ilk yerleştirilen nesnelerin kalıcı UID'leri tutulur.
export function commitGeo(doc, label, entities, old, update) {
  const H = getHost();
  const names = new Set([...entities, ...old.map(o => o.entity)].map(e => e.layer));
  for (const name of names) {
    const l = doc.layers.get(name);
    if (l?.locked || l?.off || l?.frozen) return fail(t('Katmanı açın, çözün ve kilidini kaldırın ({name})', { name }));
  }
  const created = [...names].filter(name => !doc.layers.has(name));
  const changes = [
    ...old.map(e => ({ id: e.id, before: structuredClone(e.entity), after: null })),
    ...entities.map(after => ({ id: newId(), before: null, after })),
  ];
  const apply = (redo) => {
    if (!redo) {
      const used = new Set([...doc.items.values()].map(it => it.e.layer));
      for (const name of created) if (!used.has(name) && H.editor?.currentLayer !== name) doc.layers.delete(name);
    }
    update(redo, changes.slice(old.length).map(c => c.after.uid));
    H.saveProject?.();
    H.renderLayers?.();
    H.renderer?.request?.();
  };
  const op = doc.commit(label, changes, { ownProject: true, undo: () => apply(false), redo: () => apply(true) });
  if (!op) return fail(t('İşlem iptal edildi'));
  apply(true);
  return { ok: true };
}

export function placeParcels(doc, preview, origin) {
  if (!preview.ok) return fail(preview.errors.join('\n'));
  const store = geoStore();
  const unit = drawingUnit(doc);
  const crs = preview.target === local ? null : preview.target;
  const first = livePlacement(doc);
  const pl = first ? readPlacement(first) : makePlacement({ unit, origin, crs });
  if (!pl.ok) return pl;
  const { placement } = pl;
  if (placement.crs !== crs || placement.unit !== unit) return fail(t('Çizimdeki yerleşimin sistemi ya da birimi farklı'));
  const entities = [], records = [];
  for (const p of preview.parcels) {
    const id = newUid();
    const title = parcelLabel(p.data).title || p.name || t('Parsel {no}', { no: store.parcels.length + records.length + 1 });
    const label = labelPoint(p.rings);
    if (!label) return fail(t('Parsel alanı hesaplanamadı'));
    const start = entities.length;
    for (const ring of p.rings) {
      const points = ring.points.map(q => toDrawing(placement, q));
      if (points.some((q, i) => !q.every(Number.isFinite) ||
        toGrid(placement, q).some((v, j) => Math.abs(v - ring.points[i][j]) > 1e-6))) {
        return fail(t('Yerleşim noktasının koordinatı eksik ya da geçersiz'));
      }
      entities.push({ ...polyline(points, ring.hole ? layers.hole : layers.outer), geoParcel: id });
    }
    const height = label.radius * DRAWING_UNITS[unit] / Math.max(2, title.length);
    if (!(height > 0 && Number.isFinite(height))) return fail(t('Parsel alanı hesaplanamadı'));
    entities.push({ ...writing(toDrawing(placement, label.at), title, height, layers.label), geoParcel: id });
    records.push({ id, title, data: p.data, placement, source: preview.source, swapped: preview.swapped,
      shift: preview.transform.shift, pairs: preview.transform.pairs, rings: p.rings, start });
  }
  const before = store.parcels;
  return commitGeo(doc, t('Parsel oku'), entities, [], (redo, uids) => {
    geoStore().parcels = redo ? [...before, ...records.map(({ start, ...r }) => ({
      ...r, uids: uids.slice(start, start + r.rings.length),
    }))] : before;
  });
}

const FAR = 5000; // m: bir işin parselleri arasında olağan sayılmayan boşluk

/** Yeni parsellerin çizimdeki parsellere göre durumu: kaydı yok, taşınmış, aynı parsel yeniden ya da çok uzakta */
export function placementNotes(doc, preview) {
  const notes = [], old = liveParcels(doc);
  if (!preview.ok) return notes;
  const ids = new Set(geoStore().parcels.map(p => p.id)), items = new Map(), strangers = new Set();
  for (const { e } of doc.items.values()) {
    if (!e.geoParcel) continue;
    items.set(e.uid, e);
    if (e.layer === layers.outer && !ids.has(e.geoParcel)) strangers.add(e.geoParcel);
  }
  if (strangers.size) notes.push(t('Çizimde yerleşim kaydı olmayan {n} parsel var; yeni parseller bunlara göre yanlış yere düşebilir. Sıfır noktasını denetleyin', { n: strangers.size }));
  if (!old.length) return notes;
  const moved = old.filter(p => p.uids.some((uid, i) => {
    const v = items.get(uid)?.vertices, was = p.rings[i].points;
    return v && (v.length !== was.length || v.some((q, j) => {
      const [x, y] = toGrid(p.placement, [q.x, q.y]);
      return Math.hypot(x - was[j][0], y - was[j][1]) > 1e-3;
    }));
  })).length;
  if (moved) notes.push(t('Çizimdeki {n} parsel okunduğu yerden taşınmış ya da düzenlenmiş; yeni parseller dosyadaki koordinatlarına göre yerleşir', { n: moved }));
  const key = rings => JSON.stringify(rings.map(r => r.points.map(([x, y]) => [x, y])));
  const known = new Set(old.map(p => key(p.rings)));
  const again = preview.parcels.filter(p => known.has(key(p.rings))).length;
  if (again) notes.push(t('{n} parsel çizimde zaten var; işlenirse üst üste iki kez çizilir', { n: again }));
  const box = list => boxOf(list.flatMap(p => p.rings.flatMap(r => { const [a, b, c, d] = boxOf(r.points); return [[a, b], [c, d]]; })));
  const a = box(old), b = box(preview.parcels);
  const gap = Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
  if (gap > FAR) notes.push(t('Yeni parseller çizimdeki parsellerden {km} km uzakta; sistemi ve eksen sırasını denetleyin', { km: fmtNum(gap / 1000, 0) }));
  return notes;
}

export function geoField(label, input) {
  return getHost().h('label', { style: 'display:inline-flex;align-items:center;gap:6px;margin:4px' }, label, input);
}

export function geoSelect(options, value) {
  const { h } = getHost();
  const node = h('select', { style: 'max-width:100%' },
    options.map(([id, text]) => h('option', { value: id }, text)));
  node.value = value;
  return node;
}

export function geoTable(columns, rows) {
  const { h } = getHost();
  const cell = (tag, value) => h(tag, { style: 'padding:4px 8px;text-align:start' }, value ?? '—');
  return h('div', { style: 'overflow:auto;max-height:34vh' },
    h('table', {}, h('thead', {}, h('tr', {}, columns.map(v => cell('th', v)))),
      h('tbody', {}, rows.map(row => h('tr', {}, row.map(v => cell('td', v)))))));
}

export function geoButton(text, onclick, primary = false) {
  return getHost().h('button', { type: 'button', class: primary ? 'btn primary' : 'btn', onclick }, text);
}

export function geoDialog(doc, title, build) {
  const H = getHost(), { h } = H;
  if (H.app?.inLayout || doc.isPaper) return H.toast(t('Model sekmesine geçin'), true);
  if (!H.project?.() || globalThis.document?.getElementById?.('empty')?.classList.contains('hidden') === false) {
    return H.toast(t('Önce bir çizim açın'), true);
  }
  if (!drawingUnit(doc)) return H.toast(t('Çizim birimi mm, cm ya da m olmalı'), true);
  const project = H.project();
  return H.openDlg((form, resolve, close) => {
    const body = h('div', { style: 'max-height:70vh;width:min(780px,80vw);overflow:auto' });
    const finish = () => { resolve(true); close(); };
    const place = action => {
      if (H.doc !== doc || H.project() !== project || H.app?.inLayout) return H.toast(t('Çizim değişti'), true);
      const result = action();
      if (result.ok) finish();
      else H.toast(result.problem, true);
    };
    form.append(h('h2', {}, title), body, h('div', { class: 'actions' }, geoButton(t('Kapat'), finish)));
    build(body, place);
  });
}

function shiftFields(src, dest) {
  const { h } = getHost();
  const panel = h('div', {});
  // Ortak nokta dönüşümü düzlemdedir: coğrafi kaynakta yalnız parametre
  const method = geoSelect([['', '—'], ['parameters', t('Dönüşüm parametreleri')],
    ...(src.kind === 'tm' && dest.kind === 'tm' ? [['points', t('Ortak noktalar')]] : [])], '');
  const values = {};
  const convention = geoSelect([['', '—'], ['position-vector', 'Position vector'], ['coordinate-frame', 'Coordinate frame']], '');
  const points = h('textarea', { rows: 4, style: 'width:100%' });
  const params = ['dx', 'dy', 'dz', 'rx', 'ry', 'rz', 's'].map((key, i) => {
    values[key] = h('input', { type: 'text', size: 8 });
    const unit = i < 3 ? 'm' : i < 6 ? '″' : 'ppm';
    return geoField(key + ' (' + unit + ')', values[key]);
  });
  method.onchange = () => {
    panel.replaceChildren();
    if (method.value === 'parameters') panel.append(...params, geoField(t('İşaret kuralı'), convention));
    if (method.value === 'points') panel.append(h('p', {}, src.name + ' → ' + dest.name),
      h('p', {}, t('Her satıra kaynak Y X ve hedef Y X (m) yazın')), points);
  };
  return {
    node: h('div', {}, geoField(src.datum + ' → ' + dest.datum, method), panel),
    read: () => ({ method: method.value, points: points.value, convention: convention.value,
      ...Object.fromEntries(Object.entries(values).map(([k, input]) => [k, input.value])) }),
  };
}

function importView(doc, body, result, place, back) {
  const { h } = getHost();
  const fixed = livePlacement(doc);
  const source = geoSelect([['', '—'], [local, systemName(local)], ...SYSTEMS.map(s => [s.id, s.name])],
    needsChoice(result) ? '' : result.crs);
  const order = geoSelect([['yx', 'Y X'], ['xy', 'X Y']], 'yx');
  const target = geoSelect([['', '—'], [local, systemName(local)], ...SYSTEMS.filter(s => s.kind === 'tm').map(s => [s.id, s.name])], '');
  const info = h('div', {}), output = h('div', {}), settings = h('div', {});
  const problems = h('div', {}, result.problems.map(p => h('div', {}, p.message)));
  const reason = h('div', {}, systemName(result.crs) || t('Koordinat sistemi bilinmiyor'), ' ', result.crsReason);
  const points = result.features.flatMap(f => (f.rings || []).flatMap(r => r.points));
  if (needsChoice(result) && points.length) {
    const guess = guessCrs(points);
    reason.append(h('p', {}, guess.note), h('details', {}, h('summary', {}, t('Aday sistemler')),
      guess.candidates.map(c => h('div', {}, systemName(c.crs), ' ', c.reasons.join(' · ')))));
  }
  const origin = ['Y', 'X'].map(() => h('input', { type: 'text', size: 14 }));
  const originRow = h('div', {}, t('Çizimdeki sıfır noktası (m)'), ' ', geoField('Y', origin[0]), geoField('X', origin[1]), ' ', drawingUnit(doc));
  const submit = geoButton(t('Çizime işle'), () => {
    if (!preview?.ok) return;
    const why = fixed ? '' : origin.map(el => fieldWhy(el.value)).find(Boolean);
    place(() => (why ? fail(why) : placeParcels(doc, preview, origin.map(el => decimal(el.value)))));
  }, true);
  let preview, shift, originFor;
  function refresh() {
    preview = previewParcels(result, { source: source.value, target: target.value, swapped: order.value === 'xy', datum: shift?.read() });
    const areaTitle = preview.parcels.some(p => p.ellipsoid) ? t('Elipsoit alanı (m²)') : t('Alan (m²)');
    const table = geoTable([t('İl'), t('İlçe'), t('Mahalle'), t('Ada'), t('Parsel'), areaTitle],
      preview.parcels.map(p => [...fields.map(k => p.data[k]), p.area == null ? '—' : fmtNum(p.area, 3)]));
    const messages = [...preview.notes.slice(result.problems.length), ...preview.errors, ...placementNotes(doc, preview)];
    const mismatch = fixed && (fixed.unit !== drawingUnit(doc) || (fixed.crs || local) !== preview.target);
    if (mismatch) messages.push(t('Çizimdeki yerleşimin sistemi ya da birimi farklı'));
    const start = fixed?.origin || (preview.ok && suggestOrigin(preview.parcels.flatMap(p => p.rings.flatMap(r => r.points))));
    // Kullanıcının yazdığı sıfır, sistem ve eksen aynı kaldıkça korunur
    const key = [source.value, target.value, order.value].join();
    if (fixed || preview.ok && originFor !== key) {
      origin.forEach((el, i) => { el.value = start ? String(start[i]) : ''; el.disabled = !!fixed; });
      originFor = key;
    }
    output.replaceChildren(table, ...messages.map(msg => h('div', {}, msg)), preview.ok ? originRow : '');
    submit.disabled = !preview.ok || !!mismatch;
  }
  function targetChanged() {
    const src = crsOf(source.value), dest = crsOf(target.value);
    shift = src && dest && (src.datum === 'ED50') !== (dest.datum === 'ED50') ? shiftFields(src, dest) : null;
    settings.replaceChildren(shift ? shift.node : '');
    refresh();
  }
  source.onchange = () => {
    target.value = fixed ? fixed.crs || local : source.value === local || crsOf(source.value)?.kind === 'tm' ? source.value : '';
    targetChanged();
  };
  target.disabled = !!fixed;
  target.onchange = targetChanged;
  order.onchange = refresh;
  settings.oninput = settings.onchange = () => {
    preview = null;
    submit.disabled = true;
    output.replaceChildren(h('div', {}, t('Girdiler değişti. Önizleme düğmesine basın.')));
  };
  info.append(geoField(t('Kaynak sistem'), source), geoField(t('Eksen sırası'), order), geoField(t('Hedef sistem'), target));
  if (fixed) {
    info.append(h('p', {}, t('Çizimdeki parsellerin sistemi ve birimi: {system} · {unit}. Başkasıyla okumak için önce o parselleri silin ya da yeni çizim açın',
      { system: systemName(fixed.crs || local), unit: fixed.unit })));
  }
  body.replaceChildren(reason, info, settings, output, problems,
    h('div', { class: 'actions' }, geoButton(t('Geri'), back), geoButton(t('Önizleme'), refresh), submit));
  source.onchange();
}

/** Nokta listesi: sütunlar, parsel köşelerinin sırası. open: okuyucu sonucunu önizlemeye verir */
function pointView(body, text, props, open, back) {
  const { h } = getHost();
  const sn = sniffPoints(text);
  const role = Array.from({ length: sn.cols }, (_, c) => Object.keys(sn.map).find(f => sn.map[f] === c) || '');
  const ROLES = [['', t('alma')], ['no', t('Nokta no')], ['x', t('Sağa (Y)')], ['y', t('Yukarı (X)')], ['z', t('Kot (Z)')], ['desc', t('Açıklama')]];
  const table = h('div', { style: 'overflow:auto' }), info = h('div', {}), offer = h('div', {}), result = h('div', {});
  const order = h('textarea', { rows: 3, style: 'width:100%' });
  const checked = h('input', { type: 'checkbox' });
  let read, corners;
  const check = () => {
    corners = read.errors.length ? null : orderCorners(read.pts, order.value);
    result.replaceChildren(...(!corners || !order.value.trim() ? [] : corners.ok
      ? [h('div', {}, t('{n} köşe: {list}', { n: corners.names.length, list: corners.names.join(', ') }))] : [h('div', {}, corners.problem)]));
    submit.disabled = !corners?.ok || !checked.checked;
  };
  const changed = () => {
    const map = {};
    role.forEach((r, c) => { if (r) map[r] = c; });
    read = readPoints(text, map, { sep: sn.sep, header: sn.header });
    checked.checked = false;
    const lines = [...read.errors];
    if (!read.errors.length) lines.push(t('{n} nokta okundu; {b} satır okunamadı', { n: read.pts.length, b: read.bad.length }));
    if (read.note) lines.push(read.note);
    for (const b of read.bad.slice(0, 20)) lines.push(t('{line}. satır: {why} — "{text}"', { line: b.line, why: b.why, text: b.text.slice(0, 80) }));
    if (read.bad.length > 20) lines.push(t('… {n} satır daha', { n: read.bad.length - 20 }));
    info.replaceChildren(...lines.map(v => h('div', {}, v)));
    const p = read.errors.length ? null : proposeOrder(read.pts, { bad: read.bad.length });
    offer.replaceChildren(...(p ? [h('p', {}, t('Öneri: {list} ({why}). Öneridir; sırayı plandan denetleyin', { list: p.text, why: p.why })),
      geoButton(t('Öneriyi kullan'), () => { order.value = p.text; check(); })]
      : [h('p', {}, t('Sıra önerilmedi: listeden kesin olarak çıkarılamıyor. Köşe sırasını plandan ya da aplikasyon krokisinden yazın'))]));
    check();
  };
  const draw = () => {
    const heads = role.map((r, c) => {
      const pick = geoSelect(ROLES, r);
      pick.onchange = () => {
        role.forEach((v, i) => { if (i === c) role[i] = pick.value; else if (pick.value && v === pick.value) role[i] = ''; });
        draw();
        changed();
      };
      return pick;
    });
    table.replaceChildren(geoTable(heads, sn.sample.map(row => role.map((_, c) => row[c] ?? ''))));
  };
  const submit = geoButton(t('Devam'), () => { if (corners?.ok && checked.checked) open(cornersResult(corners.points, props)); }, true);
  order.oninput = checked.onchange = check;
  body.replaceChildren(table, h('p', {}, t('Tahmin: {neden}. Sıra dosyada yazılı değildir; önizlemeden doğrulayın', { neden: sn.why })), info,
    h('p', {}, t('Parsel köşelerinin sırası (ör. 101-102-103 ya da 101-118)')), order, offer, result,
    geoField(t('Sütunları denetledim'), checked),
    h('div', { class: 'actions' }, geoButton(t('Geri'), back), submit));
  draw();
  changed();
}

export function parcelDialog(doc) {
  return geoDialog(doc, t('Parsel oku'), (body, place) => {
    const { h } = getHost();
    const file = h('input', { type: 'file', multiple: true, accept: '.geojson,.json,.kml,.kmz,.shp,.dbf,.prj,.cpg,.ncn,.xyz,.txt,.csv,.asc,.pts' });
    const list = h('textarea', { rows: 7, style: 'width:100%' });
    const ada = h('input', { size: 12 }), parsel = h('input', { size: 12 });
    const open = result => importView(doc, body, result, place, show);
    const names = () => ({ ada: ada.value, parsel: parsel.value });
    const points = text => pointView(body, text, names(), open, show);
    const read = geoButton(t('Dosyayı oku'), async () => {
      const files = [...file.files || []];
      read.disabled = paste.disabled = true;
      const asPoints = files.some(pointFile);
      const result = asPoints ? await readPointText(files) : await readParcelFiles(files);
      read.disabled = paste.disabled = false;
      if (!asPoints) open(result);
      else if (result.ok) points(result.text);
      else getHost().toast(result.problem, true);
    });
    const paste = geoButton(t('Koordinatları oku'), () => {
      const text = list.value || '';
      if (text.length <= GEO_LIMITS.maxBytes && isPointList(text)) points(text);
      else open(readCoordinates(text, names()));
    });
    function show() {
      body.replaceChildren(h('p', {}, 'GeoJSON / KML / KMZ / SHP + DBF, PRJ, CPG / NCN, XYZ, TXT, CSV'), file, read,
        h('p', {}, t('Koordinatları yapıştırın: her satıra Y (sağa) X (yukarı) ya da nokta no, Y, X, kot')),
        list, geoField(t('Ada'), ada), geoField(t('Parsel'), parsel), paste);
    }
    show();
  });
}

export function geoTag(key, label) {
  registerXdataField({ key, label, get: e => typeof e?.[key] === 'string' ? e[key] : '',
    set: (e, value) => { if (typeof value === 'string' && value.trim()) e[key] = value.trim(); } });
}

geoTag('geoParcel', t('Parsel'));
registerCommand(['PARSELOKU', 'PARSELAL', 'PARCELIN'], 'geomap');
registerAction('geomap', ed => parcelDialog(ed.doc));
