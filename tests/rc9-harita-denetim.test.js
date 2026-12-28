// PARSELOKU ve VAZIYET pencerelerinin bağımsız denetimi
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { explodeEntity } from '../src/modify.js';
import { readCoordinates, readParcelFiles, previewParcels, placeParcels, geoStore } from '../src/ext/geomap.js';
import { toGrid } from '../src/geo/siteplan.js';
import { liveParcel, placeSite, previewSite, siteStale } from '../src/ext/siteplan.js';
import { newId } from '../src/editor.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { openDxf } from './fixtures/u2-10a.mjs';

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

const options = { scale: 200, north: 'grid', deedArea: 200, setbacks: [[1, 1, 1, 1]] };
const at = (x, y) => square.split('\n').map(l => l.split(' ').map(Number)).map(([a, b]) => (a + x) + ' ' + (b + y)).join('\n');
const read = (str = square, source = tm) => previewParcels(readCoordinates(str), { source });
function setupSite(unit = 4) {
  const env = setup(unit);
  assert.ok(placeParcels(env.doc, read(), [500000, 4400000]).ok);
  return { ...env, parcel: geoStore().parcels[0] };
}
const add = (doc, e) => { const id = newId(); doc.commit('ekle', [{ id, before: null, after: e }]); return doc.items.get(id).e; };
const erase = (doc, test) => doc.commit('sil', [...doc.items].filter(([, it]) => test(it.e)).map(([id, it]) => ({ id, before: it.e, after: null })));
const closed = (pts, more = {}) => ({ type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...more });
const pasted = (env, str) => {
  registry.actions.geomap(env.ed);
  all(env.H.form, 'textarea')[0].value = str;
  click(env.H.form, 'Koordinatları oku');
  return env.H.form;
};
const pick = (f, value, i = 0) => { const s = all(f, 'select')[i]; s.value = value; s.onchange(); };
const site = (env, ...entities) => {
  env.ed.sel = new Set([...env.doc.items].filter(([, it]) => entities.includes(it.e)).map(([id]) => id));
  env.H.form = null;
  registry.actions.siteplan(env.ed);
  return env.H.form;
};

test('Yanlış sistemle okunan parsel silinince doğru sistem ve yeni sıfır seçilebilir', () => {
  const env = setupSite(), { doc } = env;
  assert.equal(placeParcels(doc, read(square, 'TUREF/TM30'), [500000, 4400000]).ok, false);
  erase(doc, e => e.geoParcel);
  const f = pasted(env, at(1000, 0));
  pick(f, 'TUREF/TM30');
  const boxes = all(f, 'input').slice(-2);
  assert.ok(boxes.every(b => !b.disabled));
  click(f, 'Çizime işle');
  assert.equal(geoStore().parcels.at(-1).placement.crs, 'TUREF/TM30');
  assert.deepEqual(geoStore().parcels.at(-1).placement.origin, [501000, 4400000]);
  doc.undo(); doc.undo();
  assert.ok(liveParcel(doc, geoStore().parcels[0]).ok);
});

test('Silinen parsel VAZIYET listesinde kalmaz', () => {
  const env = setupSite();
  erase(env.doc, e => e.geoParcel);
  assert.equal(site(env), null);
  assert.match(env.messages.at(-1), /seçin/);
});

test('Sistem uyuşmazlığı çizimdeki sistemi ve çıkış yolunu söyler', () => {
  const env = setupSite();
  const f = pasted(env, square);
  pick(f, 'ED50/TM33');
  assert.match(text(f), /TUREF[^·]*TM33[^·]*· mm\..*silin/);
  env.doc.units = 6;
  assert.match(text(pasted(env, square)), /sistemi ya da birimi farklı/);
});

test('Uzak ve yinelenen ikinci okuma bildirilir, yakın olan bildirilmez', () => {
  const env = setupSite();
  let f = pasted(env, at(60000, 0));
  pick(f, tm);
  assert.match(text(f), /60 km uzakta/);
  f = pasted(env, at(40, 0));
  pick(f, tm);
  assert.doesNotMatch(text(f), /uzakta|zaten var/);
  f = pasted(env, square);
  pick(f, tm);
  assert.match(text(f), /1 parsel çizimde zaten var/);
});

test('Yazılan sıfır noktası yeniden önizlemede korunur, sistem değişince yenilenir', () => {
  const env = setup(), f = pasted(env, square);
  pick(f, tm);
  const [y, x] = all(f, 'input').slice(-2);
  y.value = '499000,5'; x.value = '4399000';
  click(f, 'Önizleme');
  assert.deepEqual([y.value, x.value], ['499000,5', '4399000']);
  click(f, 'Çizime işle');
  assert.deepEqual(geoStore().parcels[0].placement.origin, [499000.5, 4399000]);
});

test('Yinelenen köşe ve deliğin sınıra değmesi okumayı ve planı durdurmaz, kesişme durdurur', () => {
  const env = setup();
  const p = read(square.replace('500020 4400010', '500020 4400010\n500020 4400010'));
  assert.ok(p.ok, p.errors.join());
  assert.equal(p.parcels[0].area, 200);
  assert.ok(p.notes.some(n => /yinelenen köşe/.test(n)));
  assert.ok(placeParcels(env.doc, p, [500000, 4400000]).ok);
  assert.equal(geoStore().parcels[0].rings[0].points.length, 4);
  const hand = add(env.doc, closed([[0, 0], [20000, 0], [20000, 10000], [0, 10000], [0, 0]]));
  assert.match(text(site(env, hand)), /200/);
  const pinched = read('500000 4400000\n500005 4400005\n500010 4400000\n500010 4400010\n500005 4400005\n500000 4400010');
  assert.ok(pinched.ok, pinched.errors.join());
  assert.equal(pinched.parcels[0].area, 50);
  const cross = read('500000 4400000\n500010 4400010\n500000 4400012\n500010 4400000');
  assert.equal(cross.ok, false);
  assert.match(cross.errors.join(), /kesiyor/);
});

test('SHP takımının okunmayan dosyaları (shx, qpj, shp.xml) seçimi geçersiz kılmaz', async () => {
  const names = ['p.shp', 'p.shx', 'p.sbn', 'p.sbx', 'p.qpj', 'p.shp.xml'];
  const r = await readParcelFiles(names.map(n => file(n, 'x')));
  assert.ok(!r.problems.some(p => p.code === 'files'), JSON.stringify(r.problems));
  for (const bad of [['p.shp', 'q.shx'], ['p.geojson', 'p.shx'], ['p.shx']]) {
    assert.equal((await readParcelFiles(bad.map(n => file(n, '{}')))).problems[0].code, 'files');
  }
});

test('600 kenardan çok parselde yaklaşma girilmemişse plan yine yapılır', () => {
  const env = setup();
  const ring = Array.from({ length: 700 }, (_, i) => (500000 + 100 * Math.cos(i * Math.PI / 350)) + ' ' + (4400000 + 100 * Math.sin(i * Math.PI / 350))).join('\n');
  assert.ok(placeParcels(env.doc, read(ring), [500000, 4400000]).ok);
  const parcel = geoStore().parcels[0];
  const plan = previewSite(env.doc, parcel, { scale: 500, north: 'grid', setbacks: [] });
  assert.ok(plan.ok, plan.problem);
  assert.equal(plan.setback.status, 'unchecked');
  assert.equal(previewSite(env.doc, parcel, { scale: 500, north: 'grid', setbacks: [Array(700).fill(1)] }).ok, false);
});

test('Proje verisi yenilense de geri al ve yinele kaydı çizimle eşler', () => {
  const { doc, project, parcel } = setupSite();
  assert.ok(placeSite(doc, parcel, previewSite(doc, parcel, options)).ok);
  project.ext = structuredClone(project.ext); // AGTASARIM geri alması böyle yapar
  doc.undo();
  assert.equal(geoStore().plans.length, 0);
  doc.undo();
  assert.equal(geoStore().parcels.length, 0);
  doc.redo(); doc.redo();
  assert.equal(geoStore().parcels.length, 1);
  assert.equal(geoStore().plans.length, 1);
});

test('Geri al, geçerli katmanı ya da üstünde nesne olan katmanı silmez', () => {
  const { doc, ed } = setupSite();
  ed.currentLayer = 'VC-PARSEL';
  doc.undo();
  assert.ok(doc.layers.has('VC-PARSEL'));
  assert.ok(!doc.layers.has('VC-PARSEL-YAZI'));
});

test('DXF ile gelen parsel: kayıt yoksa delikli alan bulunur ve yerel koordinat söylenir', async () => {
  const env = setup();
  placeParcels(env.doc, previewParcels(await readParcelFiles([file('p.geojson', json)])), [500000, 4400000]);
  env.project.ext = {};
  env.doc = env.ed.doc = env.H.doc = openDxf(writeDxf2004(env.doc)); // XDATA kalır, proje verisi kalmaz
  const outer = [...env.doc.items.values()].find(i => i.e.layer === 'VC-PARSEL').e;
  const f = site(env, outer);
  assert.ok(f, env.messages.join());
  assert.match(text(f), /196/);
  assert.match(text(f), /yerleşim kaydı yok/);
});

test('Elle çizilen parselin planı seçim olmadan da listelenir ve eskidiği görülür', () => {
  const env = setup(), { doc } = env;
  const hand = add(doc, closed([[0, 0], [20000, 0], [20000, 10000], [0, 10000]]));
  click(site(env, hand), 'Çizime işle');
  assert.equal(geoStore().plans.length, 1);
  const [id, it] = [...doc.items].find(([, i]) => i.e.uid === hand.uid);
  const after = structuredClone(it.e);
  after.vertices[2].x += 1000;
  doc.commit('köşe', [{ id, before: it.e, after }]);
  const f = site(env);
  assert.ok(f, env.messages.join());
  assert.match(text(f), /güncel değil/);
});

test('Taşınan parsel sınırı okunan koordinatlardan ayrılırsa pencere söyler', () => {
  const env = setupSite(), { doc, parcel } = env;
  assert.doesNotMatch(text(site(env)), /okunan koordinatlardan/);
  const id = doc.order[0], before = doc.items.get(id).e, after = structuredClone(before);
  for (const v of after.vertices) v.x += 500;
  doc.commit('taşı', [{ id, before, after }]);
  assert.match(text(site(env)), /okunan koordinatlardan/);
  assert.ok(previewSite(doc, parcel, options).ok);
});

test('Yenileme önceki nesne uzaklıklarını düşürmez, silinmiş nesneyi bildirir', () => {
  const env = setupSite(), { doc } = env;
  const a = add(doc, { type: 'POINT', layer: '0', position: { x: 5000, y: 2000 } });
  const b = add(doc, { type: 'POINT', layer: '0', position: { x: 6000, y: 3000 } });
  let f = site(env, a, b);
  assert.match(text(f), /Nokta/);
  assert.doesNotMatch(text(f), /POINT/);
  click(f, 'Çizime işle');
  assert.equal(geoStore().plans[0].objects.length, 2);
  erase(doc, e => e.uid === b.uid);
  f = site(env);
  assert.match(text(f), /ölçülen 1 nesne çizimde yok/);
  click(f, 'Çizime işle');
  assert.deepEqual(geoStore().plans[0].objects.map(o => o.uid), [a.uid]);
  f = site(env);
  const keep = all(f, 'input').find(i => i.attrs.type === 'checkbox');
  keep.checked = false;
  click(f, 'Önizleme');
  click(f, 'Çizime işle');
  assert.equal(geoStore().plans[0].objects.length, 0);
});

test('Tutamaç değişimi planı eskitmez', () => {
  const { doc, parcel } = setupSite();
  const a = add(doc, { type: 'POINT', layer: '0', position: { x: 5000, y: 2000 } });
  assert.ok(placeSite(doc, parcel, previewSite(doc, parcel, options, [a.uid])).ok);
  [...doc.items.values()].find(i => i.e.uid === a.uid).e.handle = 'ABC';
  assert.equal(siteStale(doc, parcel), false);
});

test('Parçalanmış ya da kopyalanmış eski çıktı silinmez ama söylenir', () => {
  const env = setupSite(), { doc, parcel } = env;
  assert.ok(placeSite(doc, parcel, previewSite(doc, parcel, options)).ok);
  const [id, it] = [...doc.items].find(([, i]) => i.e.geoPlan && i.e.layer === 'VC-VAZIYET-YAKLASMA');
  const parts = explodeEntity(doc, it.e);
  doc.commit('parçala', [{ id, before: it.e, after: null }, ...parts.map(after => ({ id: newId(), before: null, after }))]);
  const f = site(env); // parçalardan biri eski kimliği devralır (uid.js), o yenilemede silinir
  assert.match(text(f), new RegExp(parts.length - 1 + ' nesne önceki çıktının'));
  click(f, 'Çizime işle');
  const output = new Set(geoStore().plans[0].output);
  assert.equal([...doc.items.values()].filter(i => i.e.geoPlan && !output.has(i.e.uid)).length, parts.length - 1);
});

test('Ölçek binlik ayırıcıyla yazılırsa 1:1 sayılmaz', () => {
  const env = setupSite(), f = site(env);
  const scale = all(f, 'input')[0];
  for (const v of ['1.000', '1,000']) {
    scale.value = v;
    click(f, 'Önizleme');
    assert.match(text(f), /binlik/);
  }
  scale.value = '1000';
  click(f, 'Önizleme');
  assert.match(text(f), /1:1000/);
});

test('Girdi değişince ne yapılacağı yazılır; coğrafi ED50 için ortak nokta önerilmez', () => {
  const env = setupSite(), f = site(env);
  all(f, 'div').find(d => d.attrs.oninput).attrs.oninput();
  assert.match(text(f), /Girdiler değişti/);
  const p = pasted(setup(), '32.1 39.1\n32.2 39.1\n32.2 39.2');
  pick(p, 'ED50');
  pick(p, tm, 2);
  assert.match(text(p), /Dönüşüm parametreleri/);
  assert.doesNotMatch(text(p), /Ortak noktalar/);
});

test('.vcad ile kaydedilip açılan çizimde parsel ve plan güncel kalır', () => {
  for (const unit of [4, 5, 6]) {
    const env = setupSite(unit), { doc, parcel } = env;
    const a = add(doc, { type: 'POINT', layer: '0', position: { x: 5 / 3, y: 0.1 + 0.2 } });
    assert.ok(placeSite(doc, parcel, previewSite(doc, parcel, options, [a.uid])).ok);
    const saved = JSON.parse(JSON.stringify({ doc: doc.toNative(), ext: env.project.ext }));
    const next = setup(unit);
    next.doc = next.ed.doc = next.H.doc = new CadDocument();
    next.doc.loadNative(saved.doc);
    next.project.ext = saved.ext;
    const again = geoStore().parcels[0];
    assert.equal(siteStale(next.doc, again), false);
    const count = next.doc.items.size;
    assert.ok(placeSite(next.doc, again, previewSite(next.doc, again, options, [a.uid])).ok);
    assert.equal(next.doc.items.size, count);
  }
});

test('Vazgeçilen işlem ve kapatılan pencere çizimde ve kayıtta iz bırakmaz', () => {
  const env = setup(), { doc } = env;
  const f = pasted(env, square);
  pick(f, tm);
  click(f, 'Kapat');
  assert.equal(doc.items.size + doc.undoStack.length + geoStore().parcels.length, 0);
  doc.commit = (label, changes, hooks) => { hooks.undo(); }; // kanca vetosu
  assert.equal(placeParcels(doc, read(), [500000, 4400000]).ok, false);
  assert.equal(geoStore().parcels.length, 0);
  assert.equal(doc.layers.size, 1);
});
