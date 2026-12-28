import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { readCoordinates, readParcelFiles, previewParcels, placeParcels, geoStore } from '../src/ext/geomap.js';
import { toGrid } from '../src/geo/siteplan.js';
import { liveParcel, placeSite, previewSite, siteStale } from '../src/ext/siteplan.js';
import { newId } from '../src/editor.js';

function node(tag, attrs, ...kids) {
  return { tag, attrs, value: attrs.value || '', kids: kids.flat().filter(v => v != null),
    append(...k) { this.kids.push(...k.flat().filter(v => v != null)); },
    replaceChildren(...k) { this.kids = []; this.append(...k); } };
}
function all(n, tag) {
  if (!n?.kids) return [];
  return [...(n.tag === tag ? [n] : []), ...n.kids.flatMap(k => all(k, tag))];
}
const text = n => n?.kids ? n.kids.map(text).join('') : String(n);
const click = (f, name) => all(f, 'button').find(b => text(b) === name).attrs.onclick();
function setup(unit = 4) {
  const doc = new CadDocument();
  doc.units = unit;
  const project = { ext: {} };
  const ed = { doc, sel: new Set() };
  const messages = [];
  const H = { doc, editor: ed, project: () => project, h: node, toast: msg => messages.push(msg),
    openDlg(build) {
      this.form = node('form', {});
      build(this.form, () => {}, () => { this.closed = true; });
    } };
  setHost(H);
  return { doc, ed, H, project, messages };
}
const file = (name, data) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return { name, size: bytes.length, arrayBuffer: async () => bytes.slice().buffer };
};
const square = '500000 4400000\n500020 4400000\n500020 4400010\n500000 4400010';
const tm = 'TUREF/TM33';
const polygon = {
  type: 'Feature', properties: { İL: 'Ankara', İLÇE: 'Çankaya', mahalle: 'A', ada: '021', parsel: 4 },
  geometry: { type: 'Polygon', coordinates: [
    [[500000, 4400000], [500020, 4400000], [500020, 4400010], [500000, 4400010], [500000, 4400000]],
    [[500002, 4400002], [500004, 4400002], [500004, 4400004], [500002, 4400004], [500002, 4400002]],
  ] },
};
const json = JSON.stringify({ type: 'FeatureCollection', crs: { type: 'name', properties: { name: 'EPSG:5255' } }, features: [polygon] });

test('PARSELOKU: belirsiz sistem seçilmeden yerleşim yok, Y X ve ondalık virgül', () => {
  const { doc, ed, H } = setup();
  for (const key of ['PARSELOKU', 'PARSELAL', 'PARCELIN']) assert.equal(registry.commands[key], 'geomap');
  registry.actions.geomap(ed);
  const f = H.form;
  all(f, 'textarea')[0].value = square.replace('500020', '500020,0');
  click(f, 'Koordinatları oku');
  const [source] = all(f, 'select');
  assert.equal(source.value, '');
  assert.match(text(f), /tahmindir/);
  click(f, 'Çizime işle');
  assert.equal(doc.items.size, 0);
  source.value = tm;
  source.onchange();
  assert.match(text(f), /200/);
  click(f, 'Çizime işle');
  assert.equal(doc.items.size, 2);
  assert.ok(H.closed);
  assert.deepEqual(geoStore().parcels[0].placement.origin, [500000, 4400000]);
});

test('GeoJSON: öznitelikler, delik, alan, kalıcı kimlikler ve tek geri al adımı', async () => {
  const result = await readParcelFiles([file('p.geojson', json)]);
  const preview = previewParcels(result);
  assert.equal(preview.source, tm);
  assert.equal(preview.parcels[0].area, 196);
  assert.deepEqual(preview.parcels[0].data, { il: 'Ankara', ilce: 'Çankaya', mahalle: 'A', ada: '021', parsel: '4' });
  for (const [unit, k] of [[4, 1000], [5, 100], [6, 1]]) {
    const { doc } = setup(unit);
    assert.ok(placeParcels(doc, preview, [500000, 4400000]).ok);
    const record = geoStore().parcels[0];
    const [outer, hole, label] = [...doc.items.values()].map(i => i.e);
    assert.equal(outer.flag, 1);
    assert.equal(hole.flag, 1);
    assert.notEqual(hole.layer, outer.layer);
    assert.equal(label.text, '021/4');
    assert.equal(outer.vertices[1].x, k * 20);
    assert.deepEqual(record.uids, [outer.uid, hole.uid]);
    assert.deepEqual(toGrid(record.placement, [outer.vertices[2].x, outer.vertices[2].y]), [500020, 4400010]);
    assert.equal(doc.undoStack.length, 1);
    doc.undo();
    assert.equal(doc.items.size, 0);
    assert.equal(doc.layers.size, 1);
    assert.equal(geoStore().parcels.length, 0);
    doc.redo();
    assert.deepEqual(geoStore().parcels[0], record);
    assert.equal(doc.items.size, 3);
    assert.ok(placeParcels(doc, preview, [0, 0]).ok);
    assert.deepEqual(geoStore().parcels[1].placement, record.placement);
    doc.undo();
    assert.equal(doc.items.size, 3);
  }
});

test('ED50 → ITRF96: parametre veya ortak nokta zorunlu, eksik değer sıfır sayılmaz', () => {
  const result = readCoordinates(square);
  const opt = { source: 'ED50/TM33', target: tm };
  const run = datum => previewParcels(result, { ...opt, datum });
  assert.ok(run().errors.includes('dönüşüm parametresi yok'));
  assert.equal(run({ method: 'parameters', dx: 1, dy: 2, dz: '' }).ok, false);
  assert.equal(run({ method: 'parameters', dx: 1, dy: 2, dz: 3, rx: 0 }).ok, false);
  assert.equal(run({ method: 'parameters', dx: 1, dy: 2, dz: 3 }).ok, true);
  const fit = run({ method: 'points', points: '500000 4400000 500001 4400002\n500020 4400000 500021 4400002' });
  assert.ok(fit.ok);
  assert.deepEqual(fit.parcels[0].rings[0].points[0], [500001, 4400002]);
  assert.ok(fit.notes.some(s => s.includes('doğruluk')));
});

test('Yarım dosya, yanlış eşleşme, eksik satır, kesişme ve eksen uyarısı', async () => {
  const bad = await readParcelFiles([file('p.shp', ''), file('q.dbf', '')]);
  assert.equal(bad.complete, false);
  assert.equal(readCoordinates(square + '\n500000').complete, false);
  assert.equal(previewParcels(readCoordinates('0 0\n1 1\n0 1\n1 0'), { source: 'local' }).ok, false);
  const swapped = await readParcelFiles([file('p.json', json.replaceAll(/\[(500\d+),(440\d+)\]/g, '[$2, $1]'))]);
  assert.equal(previewParcels(swapped).ok, false);
  assert.ok(previewParcels(swapped, { source: tm, swapped: true }).ok);
  const kml = '<kml><Placemark><Polygon><outerBoundaryIs><LinearRing><coordinates>33,40 33.01,40 33,40.01 33,40</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark></kml>';
  for (const input of [file('p.kml', kml), file('p.kmz', zipSync({ 'doc.kml': strToU8(kml) }))]) {
    const r = await readParcelFiles([input]);
    assert.equal(r.crs, 'WGS84');
    const preview = previewParcels(r);
    assert.equal(preview.ok, false);
    assert.ok(preview.parcels[0].ellipsoid && preview.parcels[0].area > 0);
    assert.ok(previewParcels(r, { target: tm }).ok);
  }
  const network = await readParcelFiles([file('p.kml', kml.replace('</kml>', '<NetworkLink/></kml>'))]);
  assert.equal(previewParcels(network, { target: tm }).ok, false);
});

test('SHP, DBF, PRJ ve CPG aynı seçimde okunur, eksik yan dosyalar bildirilir', async () => {
  const shp = new Uint8Array(236), shape = new DataView(shp.buffer);
  shape.setInt32(0, 9994);
  shape.setInt32(24, shp.length / 2);
  shape.setInt32(28, 1000, true);
  shape.setInt32(32, 5, true);
  shape.setInt32(100, 1);
  shape.setInt32(104, 64);
  shape.setInt32(108, 5, true);
  shape.setInt32(144, 1, true);
  shape.setInt32(148, 5, true);
  polygon.geometry.coordinates[0].slice().reverse().flat().forEach((v, i) => shape.setFloat64(156 + 8 * i, v, true));
  const dbf = new Uint8Array(74), table = new DataView(dbf.buffer);
  dbf[0] = 3;
  table.setUint32(4, 1, true);
  table.setUint16(8, 65, true);
  table.setUint16(10, 9, true);
  dbf.set(strToU8('IL'), 32);
  dbf[43] = 67;
  dbf[48] = 8;
  dbf[64] = 13;
  dbf.set(strToU8(' İzmir  '), 65);
  const prj = 'PROJCS["TM33",GEOGCS["TUREF",DATUM["TUREF",SPHEROID["GRS80",6378137,298.257222101]]],PROJECTION["Transverse_Mercator"],PARAMETER["False_Easting",500000],PARAMETER["Central_Meridian",33],UNIT["Meter",1]]';
  const main = file('p.SHP', shp);
  const r = await readParcelFiles([file('p.prj', prj), file('P.DBF', dbf), main, file('p.cpg', 'UTF-8')]);
  assert.equal(r.crs, tm);
  const preview = previewParcels(r);
  assert.ok(preview.ok);
  assert.equal(preview.parcels[0].data.il, 'İzmir');
  assert.equal(preview.parcels[0].area, 200);
  const alone = await readParcelFiles([main]);
  assert.deepEqual(alone.problems.map(p => p.code), ['crs', 'dbf']);
  assert.equal(previewParcels(alone).ok, false);
});

test('Çoklu parsel, yükseklik, fazla bileşen ve kilitli katmanda toplu iptal', async () => {
  const second = structuredClone(polygon);
  second.geometry.coordinates[0].forEach(p => p.push(52));
  const data = JSON.parse(json);
  data.features.push(second, { type: 'Feature', geometry: { type: 'Point', coordinates: [500000, 4400000] } });
  const read = () => readParcelFiles([file('p.json', JSON.stringify(data))]);
  const preview = previewParcels(await read());
  assert.equal(preview.parcels.length, 2);
  assert.ok(preview.notes.some(n => n.includes('çizime alınmayacak')));
  const { doc } = setup();
  doc.addLayer('VC-PARSEL-DELIK', '#ffffff', { locked: true });
  assert.equal(placeParcels(doc, preview, [500000, 4400000]).ok, false);
  assert.equal(doc.items.size, 0);
  assert.equal(doc.undoStack.length, 0);
  doc.layers.get('VC-PARSEL-DELIK').locked = false;
  assert.ok(placeParcels(doc, preview, [500000, 4400000]).ok);
  assert.equal(geoStore().parcels[1].rings[0].points[0][2], 52);
  doc.undo();
  assert.equal(doc.items.size, 0);
  assert.equal(doc.layers.size, 2);
  second.geometry.coordinates[0][0].push(7);
  assert.equal(previewParcels(await read()).ok, false);
});

const options = { scale: 200, north: 'true', deedArea: 200, setbacks: [[1, 2, 1, 2]] };
function setupSite(unit = 4) {
  const env = setup(unit);
  const preview = previewParcels(readCoordinates(square), { source: tm });
  assert.ok(placeParcels(env.doc, preview, [500000, 4400000]).ok);
  return { ...env, parcel: geoStore().parcels[0] };
}

test('VAZIYET: grid, kuzey, ölçek, kenarlar, köşe tablosu, tapu, yaklaşma ve nesne uzaklığı', () => {
  for (const [unit, k] of [[4, 1000], [5, 100], [6, 1]]) {
    const { doc, parcel } = setupSite(unit);
    const id = newId();
    doc.commit('hat', [{ id, before: null, after: { type: 'LINE', layer: '0',
      startPoint: { x: 5 * k, y: 2 * k }, endPoint: { x: 10 * k, y: 3 * k } } }]);
    const obj = doc.items.get(id).e;
    const plan = previewSite(doc, parcel, options, [obj.uid]);
    assert.ok(plan.ok, plan.problem);
    assert.equal(plan.label.difference, 0);
    assert.equal(plan.label.status, 'unchecked');
    assert.equal(plan.setback.area, 128);
    assert.ok(plan.arrow.angle > 90 && plan.arrow.angle < 90.001);
    assert.equal(previewSite(doc, parcel, { ...options, north: 'grid' }).arrow.angle, 90);
    assert.equal(plan.table.rows.length, 4);
    assert.deepEqual(plan.sides.map(s => s.length), [20, 10, 20, 10]);
    assert.ok(plan.grid.lines.length);
    assert.equal(plan.bar.width, 20 * k);
    assert.equal(plan.distances[0].distance, 2);
    assert.equal(plan.distances[0].status, 'unchecked');
    assert.ok(placeSite(doc, parcel, plan).ok);
    const output = [...doc.items.values()].map(i => i.e).filter(e => e.geoPlan === parcel.id);
    assert.ok(output.some(e => e.type === 'SOLID'));
    assert.ok(output.some(e => e.layer === 'VC-VAZIYET-YAKLASMA'));
    assert.ok(output.some(e => e.layer === 'VC-VAZIYET-MESAFE'));
    assert.ok(output.some(e => e.text === '500000,000'));
    assert.equal(siteStale(doc, parcel), false);
    doc.undo();
    assert.equal(doc.items.size, 3);
    assert.equal(geoStore().plans.length, 0);
    doc.redo();
    assert.equal(siteStale(doc, parcel), false);
  }
});

test('Eksik girişler, eğriler ve geçersiz değerler için olumlu sonuç yok', () => {
  const { doc, parcel } = setupSite();
  const id = newId();
  doc.commit('daire', [{ id, before: null, after: { type: 'CIRCLE', layer: '0', center: { x: 500, y: 500 }, radius: 100 } }]);
  const plan = previewSite(doc, parcel, { scale: 500, north: 'grid', setbacks: [[null, 1, 2, 3]] }, [doc.items.get(id).e.uid]);
  assert.equal(plan.setback.status, 'unchecked');
  assert.match(plan.setback.message, /kontrol edilemedi/);
  assert.equal(plan.label.difference, null);
  assert.equal(plan.distances[0].status, 'unchecked');
  assert.equal(plan.distances[0].distance, null);
  assert.equal(previewSite(doc, parcel, { ...options, scale: 0 }).ok, false);
  assert.equal(previewSite(doc, parcel, { ...options, step: 1e-14 }).ok, false);
  assert.equal(previewSite(doc, parcel, { ...options, setbacks: [[1, -1, 2, 3]] }).ok, false);
  assert.equal(previewSite(doc, parcel, { ...options, deedArea: 0 }).ok, false);
});

test('Yeni yerleşim yalnız eski çıktıyı değiştirir, kopya ve başka parsel korunur', () => {
  const { doc, parcel } = setupSite();
  const plan = previewSite(doc, parcel, options);
  assert.ok(placeSite(doc, parcel, plan).ok);
  const old = geoStore().plans[0];
  const copy = newId();
  const entity = [...doc.items.values()].find(it => it.e.geoPlan === parcel.id).e;
  doc.commit('kopya', [{ id: copy, before: null, after: structuredClone(entity) }]);
  const second = previewParcels(readCoordinates(square), { source: tm });
  placeParcels(doc, second);
  const other = geoStore().parcels[1];
  placeSite(doc, other, previewSite(doc, other, options));
  const otherPlan = geoStore().plans[1];
  const count = doc.undoStack.length;
  const changed = previewSite(doc, parcel, { scale: 500, north: 'grid' });
  assert.ok(placeSite(doc, parcel, changed).ok);
  assert.equal(doc.undoStack.length, count + 1);
  assert.ok(doc.items.has(copy));
  assert.ok(geoStore().plans.includes(otherPlan));
  assert.ok([...doc.items.values()].every(it => !old.output.includes(it.e.uid)));
  doc.undo();
  assert.deepEqual(geoStore().plans, [old, otherPlan]);
  assert.equal(siteStale(doc, parcel), false);
  doc.redo();
  assert.ok(doc.items.has(copy));
  assert.equal(siteStale(doc, other), false);
});

test('Sınır değişince plan eskir, önceki önizleme uygulanmaz ve eksik delik reddedilir', async () => {
  const { doc } = setup();
  const preview = previewParcels(await readParcelFiles([file('p.geojson', json)]));
  placeParcels(doc, preview, [500000, 4400000]);
  const parcel = geoStore().parcels[0];
  const plan = previewSite(doc, parcel, { scale: 100, north: 'grid' });
  assert.equal(plan.area, 196);
  assert.ok(placeSite(doc, parcel, plan).ok);
  const id = doc.order[1], before = doc.items.get(id).e, after = structuredClone(before);
  after.vertices[2].x += 100;
  doc.commit('delik', [{ id, before, after }]);
  assert.ok(siteStale(doc, parcel));
  assert.equal(placeSite(doc, parcel, plan).ok, false);
  assert.ok(liveParcel(doc, parcel).area < 196);
  doc.undo();
  assert.equal(siteStale(doc, parcel), false);
  doc.commit('sil', [{ id, before, after: null }]);
  assert.equal(previewSite(doc, parcel, options).ok, false);
  assert.ok(siteStale(doc, parcel));
});

test('VAZIYET penceresi: kenar başına girdi, yeniden önizleme ve yerleşim', () => {
  const { doc, ed, H, parcel } = setupSite();
  for (const key of ['VAZIYET', 'VAZİYET', 'SITEPLAN']) assert.equal(registry.commands[key], 'siteplan');
  ed.sel.add(doc.order[0]);
  registry.actions.siteplan(ed);
  const f = H.form;
  assert.match(text(f), /kontrol edilemedi/);
  const inputs = all(f, 'input');
  assert.equal(inputs.length, 7);
  inputs[2].value = '198,5';
  for (const field of inputs.slice(3)) field.value = '1';
  click(f, 'Önizleme');
  assert.match(text(f), /144/);
  click(f, 'Çizime işle');
  assert.ok(H.closed);
  assert.equal(geoStore().plans[0].options.deedArea, 198.5);
  assert.equal(siteStale(doc, parcel), false);
});
