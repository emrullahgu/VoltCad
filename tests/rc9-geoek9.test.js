// geoek9: nokta listesinden parsel, yapı–kenar uzaklıkları, TAKS, pafta, yaylı parsel. Beklenen değerler elle hesaplandı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { readPoints, sniffPoints } from '../src/pv/terrainio.js';
import { cornersResult, orderCorners, parseOrder, proposeOrder } from '../src/geo/pointlist.js';
import { geoStore, placeParcels, previewParcels, readPointText } from '../src/ext/geomap.js';
import { fitSheet } from '../src/geo/sheet.js';
import { createSheet, placeSite, previewSite, siteStale } from '../src/ext/siteplan.js';
import { setbackArea, toDrawing } from '../src/geo/siteplan.js';
import { buildingCheck, curvedArea, curvedOk } from '../src/geo/arcs.js';
import { newId } from '../src/editor.js';
import { applyStyleToDim, effectiveStyle } from '../src/dimstyle.js';
import { dimValueText } from '../src/smartdim.js';
import { createContext, evaluate } from '../src/rules.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { openDxf } from './fixtures/u2-10a.mjs';

function node(tag, attrs, ...kids) {
  return { tag, attrs, value: attrs.value || '', checked: !!attrs.checked, kids: kids.flat().filter(v => v != null),
    append(...k) { this.kids.push(...k.flat().filter(v => v != null)); },
    replaceChildren(...k) { this.kids = []; this.append(...k); } };
}
function all(n, tag) {
  if (!n?.kids) return [];
  return [...(n.tag === tag ? [n] : []), ...n.kids.flatMap(k => all(k, tag))];
}
const text = n => n?.kids ? n.kids.map(text).join('') : String(n);
const button = (f, name) => all(f, 'button').find(b => text(b) === name);
const click = (f, name) => button(f, name).attrs.onclick();
function setup(unit = 4, doc = new CadDocument(), project = { ext: {} }) {
  doc.units = unit;
  const ed = { doc, sel: new Set() }, messages = [];
  const H = { doc, editor: ed, project: () => project, h: node, toast: msg => messages.push(msg),
    openDlg(build) {
      this.closed = false;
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
const tm = 'TUREF/TM33';
const points = s => { const n = sniffPoints(s), r = readPoints(s, n.map, { sep: n.sep, header: n.header }); assert.deepEqual(r.errors, []); return r; };

// 20 × 10 m dikdörtgen; 201 parsel köşesi değil
const ncn = '101 500000.00 4400000.00 812.50\n103 500020.00 4400010.00 813.00\n102 500020.00 4400000.00 812.70\n104 500000.00 4400010.00 812.90\n201 500005.00 4400005.00 812.00\n';

test('Nokta listesi: boşluk, sekme, virgül, noktalı virgül ve ondalık virgül aynı köşeleri verir', () => {
  const same = [ncn, ncn.replaceAll(' ', '\t'), ncn.replaceAll(' ', ','), ncn.replaceAll('.', ',').replaceAll(' ', ';'), ncn.replaceAll('.', ',')];
  for (const s of same) {
    const r = orderCorners(points(s).pts, '101-102-103-104');
    assert.ok(r.ok, r.problem);
    const p = previewParcels(cornersResult(r.points, { ada: '12', parsel: '5' }), { source: tm });
    assert.ok(p.ok, p.errors.join());
    assert.equal(p.parcels[0].area, 200);
    assert.equal(p.parcels[0].data.ada, '12');
  }
});

test('Köşe sırası: aralık, ters aralık, tire, tireli ad, kapanış köşesi', () => {
  const list = (s, known) => parseOrder(s, known).list;
  assert.deepEqual(list('101-104'), ['101', '102', '103', '104']);
  assert.deepEqual(list('104 - 101'), ['104', '103', '102', '101']);
  assert.deepEqual(list('101-102-103'), ['101', '102', '103']);
  assert.deepEqual(list('P08–P10, 7; 3'), ['P08', 'P09', 'P10', '7', '3']);
  assert.deepEqual(list('A-1-A-2-B', no => ['A-1', 'A-2', 'B'].includes(no)), ['A-1', 'A-2', 'B']);
  assert.equal(parseOrder('').ok, false);
  assert.equal(parseOrder('101--103').ok, false);
  assert.equal(parseOrder('1-999999999').ok, false);
  const { pts } = points(ncn);
  assert.deepEqual(orderCorners(pts, '101-104, 101').names, ['101', '102', '103', '104']);
});

test('Köşe sırası: olmayan, yinelenen, iki yerde olan nokta ve iki köşe reddedilir', () => {
  const { pts } = points(ncn);
  assert.match(orderCorners(pts, '101-106').problem, /105, 106/);
  assert.match(orderCorners(pts, '101,102,101,103').problem, /iki kez.*101/);
  assert.match(orderCorners(pts, '101,102').problem, /en az 3/);
  const two = points(`${ncn}102 500030.00 4400000.00 812.00\n`).pts;
  assert.match(orderCorners(two, '101-104').problem, /iki ayrı yerde: 102/);
  assert.ok(orderCorners(two, '101,103,104').ok); // kullanılmayan numara engel değil
  const again = points(`${ncn}102 500020.00 4400000.00 812.70\n`).pts;
  assert.ok(orderCorners(again, '101-104').ok);
});

test('Sıra önerisi yalnız kuşkusuz durumda', () => {
  const at = (rows, tail = '') => points(rows.map(([no, x, y, c]) => `${no};${500000 + x};${4400000 + y};812;${c}`).join('\n') + tail).pts;
  const ring = [[1, 0, 0], [2, 20, 0], [3, 20, 10], [4, 0, 10]], code = (c, l = ring) => l.map(r => [...r, c]);
  assert.equal(proposeOrder(points(ncn).pts), null); // kod ve kapanış yok
  assert.equal(proposeOrder(at([...code('PARSEL'), [9, 5, 5, 'AĞAÇ']])).text, '1, 2, 3, 4');
  assert.equal(proposeOrder(at(code('AĞAÇ'))), null);
  assert.equal(proposeOrder(at(code('PARSEL')), { bad: 1 }), null); // okunamayan satır köşe olabilir
  assert.equal(proposeOrder(at([...code('PARSEL').slice(0, 2), ...code('SINIR').slice(2)])), null);
  assert.equal(proposeOrder(at(code('PARSEL', [[1, 0, 0], [2, 20, 10], [3, 20, 0], [4, 0, 10]]))), null); // papyon
  assert.equal(proposeOrder(at(code('PARSEL', [[1, 0, 0], [2, 20, 0], [4, 20, 10], [5, 0, 10]]))), null); // 3 eksik
  assert.equal(proposeOrder(at([...code('K'), [1, 0, 0, 'K']])).text, '1, 2, 3, 4'); // kapanan liste
  assert.equal(proposeOrder(at([...code('K'), [5, 0, 0, 'K']])), null); // aynı yer, başka numara
});

test('PARSELOKU penceresi: NCN dosyası, sütun onayı, sıra, yerleşim ve tapu alanı', async () => {
  for (const [unit, k] of [[4, 1000], [5, 100], [6, 1]]) {
    const { doc, ed, H } = setup(unit);
    registry.actions.geomap(ed);
    const f = H.form, inputs = all(f, 'input');
    inputs[0].files = [file('aplikasyon.NCN', ncn)];
    inputs[1].value = '12'; inputs[2].value = '5';
    await click(f, 'Dosyayı oku');
    assert.match(text(f), /5 nokta okundu; 0 satır okunamadı/);
    assert.match(text(f), /Sıra önerilmedi/);
    const order = all(f, 'textarea')[0], box = all(f, 'input')[0];
    order.value = '101-104'; order.oninput();
    assert.match(text(f), /4 köşe: 101, 102, 103, 104/);
    assert.equal(button(f, 'Devam').disabled, true); // sütun onayı yok
    click(f, 'Devam');
    assert.equal(all(f, 'textarea').length, 1);
    box.checked = true; box.onchange();
    assert.equal(button(f, 'Devam').disabled, false);
    click(f, 'Devam');
    const [source] = all(f, 'select');
    source.value = tm; source.onchange();
    click(f, 'Çizime işle');
    assert.ok(H.closed);
    assert.equal(doc.undoStack.length, 1);
    const e = [...doc.items.values()][0].e;
    assert.equal(Math.abs(e.vertices[2].x - e.vertices[0].x), 20 * k);
    const parcel = geoStore().parcels[0], plan = previewSite(doc, parcel, { scale: 200, north: 'grid', deedArea: 198 });
    assert.equal(plan.area, 200);
    assert.equal(plan.label.difference, 2);
    doc.undo();
    assert.equal(doc.items.size, 0);
  }
});

test('PARSELOKU penceresi: yapıştırılan liste öneriyi yalnız düğmeyle kullanır; iki sütun eskisi gibi', () => {
  const { ed, H } = setup();
  registry.actions.geomap(ed);
  const f = H.form;
  all(f, 'textarea')[0].value = '1;500000;4400000;812;PARSEL\n2;500020;4400000;812;PARSEL\n3;500020;4400010;812;PARSEL\n4;500000;4400010;812;PARSEL';
  click(f, 'Koordinatları oku');
  assert.match(text(f), /Öneridir/);
  assert.equal(all(f, 'textarea')[0].value, '');
  click(f, 'Öneriyi kullan');
  assert.equal(all(f, 'textarea')[0].value, '1, 2, 3, 4');
  // sütun değişince onay düşer
  const box = all(f, 'input')[0];
  box.checked = true; box.onchange();
  const pick = all(f, 'select')[3];
  pick.value = ''; pick.onchange();
  assert.equal(box.checked, false);
  click(f, 'Geri');
  all(f, 'textarea')[0].value = '500000 4400000\n500020 4400000\n500020 4400010';
  click(f, 'Koordinatları oku');
  assert.match(text(f), /Kaynak sistem/);
});

test('Nokta dosyası: tek dosya, sınır', async () => {
  setup();
  assert.equal((await readPointText([file('a.ncn', ncn), file('b.ncn', ncn)])).ok, false);
  assert.equal((await readPointText([{ name: 'a.ncn', size: 2e8 }])).ok, false);
  assert.equal(placeParcels(setup().doc, previewParcels(cornersResult([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 2 }]), { source: 'local' })).ok, false);
});

// ------------------------------------------------------------------ yapı–kenar uzaklığı ve TAKS
const E = 500000, N = 4400000;
const reopened = saved => { const doc = new CadDocument(); doc.loadNative(saved); return doc; };
/** 30 × 20 m parsel; köşeler (0,0) (30,0) (30,20) (0,20), kenar sırası alt, sağ, üst, sol */
function site(unit = 4, corners = [[0, 0], [30, 0], [30, 20], [0, 20]]) {
  const env = setup(unit);
  const list = corners.map(([x, y]) => ({ x: E + x, y: N + y, z: null }));
  assert.ok(placeParcels(env.doc, previewParcels(cornersResult(list, { ada: '12', parsel: '5' }), { source: tm }), [E, N]).ok);
  env.parcel = geoStore().parcels[0];
  return env;
}
function draw(env, e) { const id = newId(); env.doc.commit('çiz', [{ id, before: null, after: e }]); return env.doc.items.get(id).e.uid; }
/** pts: [x, y, yay?] parsel köşesinden metre */
const house = (env, pts, more = {}) => draw(env, { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0,
  vertices: pts.map(([x, y, bulge = 0]) => { const [a, b] = toDrawing(env.parcel.placement, [E + x, N + y]); return { x: a, y: b, bulge }; }), ...more });
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const view = (env, uids, setbacks, more = {}) => previewSite(env.doc, env.parcel, { scale: 200, north: 'grid', setbacks: [setbacks], buildings: uids, ...more }, uids);
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);

test('Bina uzaklıkları: uygun, eksik metre, girilmeyen kenar; mm / cm / m; ölçüler tek geri al adımı', () => {
  for (const unit of [4, 5, 6]) {
    const env = site(unit), { doc, parcel } = env, uid = house(env, box(5, 3, 10, 8));
    const p = view(env, [uid], [3, 5, 3, 5]);
    assert.ok(p.ok, p.problem);
    [3, 15, 9, 5].forEach((d, i) => close(p.buildings[0].rows[i].distance, d));
    assert.equal(p.buildings[0].ok, true);
    assert.equal(p.distances.length, 0);
    assert.match(p.report.join('\n'), /Bina .*: uygun\n/);
    const bad = view(env, [uid], [3.5, 5, 3, 5]);
    assert.equal(bad.buildings[0].ok, false);
    assert.match(bad.report.join('\n'), /uygun değil — 1-2 kenarında 0,5 m eksik/);
    const open = view(env, [uid], [3, null, 3, 5]);
    assert.equal(open.buildings[0].ok, null);
    assert.match(open.report.join('\n'), /kontrol edilemedi — yaklaşma mesafesi girilmeyen kenar var/);
    assert.equal(view(env, [uid], [3.5, null, 3, 5]).buildings[0].ok, false); // bilinen eksik, boş kenara rağmen söylenir
    const steps = doc.undoStack.length, before = doc.items.size;
    assert.ok(placeSite(doc, parcel, p).ok);
    assert.equal(doc.undoStack.length, steps + 1);
    const dims = [...doc.items.values()].map(i => i.e).filter(e => e.type === 'DIMENSION');
    assert.deepEqual(dims.map(e => dimValueText(e)), ['3 m', '15 m', '9 m', '5 m']);
    assert.ok(dims.every(e => e.geoPlan === parcel.id));
    doc.undo();
    assert.equal(doc.items.size, before);
    doc.redo();
    assert.equal(siteStale(doc, parcel), false);
  }
});

test('Yuvarlama uygun göstermez: 2,9996 m için 3 m eksiktir, 1 µm altı fark eksik sayılmaz', () => {
  const env = site(6), near = house(env, box(5, 2.9996, 10, 8)), same = house(env, box(5, 3 - 1e-8, 10, 8));
  const p = view(env, [near], [3, 0, 0, 0]), text = p.report.join('\n');
  assert.equal(p.buildings[0].ok, false);
  assert.match(text, /uzaklık 2,999 m/);
  assert.match(text, /0,001 m eksik/);
  assert.ok(placeSite(env.doc, env.parcel, p).ok);
  assert.ok([...env.doc.items.values()].some(i => i.e.type === 'DIMENSION' && i.e.text === '2,999 m'));
  assert.equal(view(env, [same], [3, 0, 0, 0]).buildings[0].ok, true);
});

test('Yaylı bina ve daire: köşeden değil yaydan ölçülür', () => {
  const env = site();
  // sağ kenarı (20,6)-(20,14) yarım daire, yarıçap 4: en sağ nokta x = 24, sağ sınıra 6 m (köşelerden 10 m)
  const round = house(env, [[10, 6], [20, 6, 1], [20, 14], [10, 14]]);
  const p = view(env, [round], [6, 6, 6, 10], { permitted: 0.5 });
  [6, 6, 6, 10].forEach((d, i) => close(p.buildings[0].rows[i].distance, d));
  assert.equal(p.buildings[0].ok, true);
  assert.equal(view(env, [round], [6, 6.001, 6, 10]).buildings[0].ok, false);
  close(p.cover.footprint, 80 + 8 * Math.PI);
  close(p.cover.ratio, (80 + 8 * Math.PI) / 600, 1e-9);
  const [x, y] = toDrawing(env.parcel.placement, [E + 12, N + 9]);
  const circle = draw(env, { type: 'CIRCLE', layer: '0', center: { x, y }, radius: 4000 });
  const c = view(env, [circle], [5, 14, 7, 8]);
  [5, 14, 7, 8].forEach((d, i) => close(c.buildings[0].rows[i].distance, d));
  assert.equal(c.buildings[0].ok, true);
  close(c.cover.footprint, 16 * Math.PI);
});

test('Taşan, dışarıda kalan, bitişik ve okunamayan bina', () => {
  const env = site();
  const over = view(env, [house(env, box(-1, 3, 10, 8))], [3, 3, 3, 3]).buildings[0];
  assert.equal(over.ok, false); assert.equal(over.where, 'crosses');
  assert.deepEqual(over.rows.map(r => r.crossed), [false, false, false, true]);
  const out = view(env, [house(env, box(40, 3, 10, 8))], [0, 0, 0, 0]);
  assert.equal(out.buildings[0].ok, false);
  assert.match(out.report.join('\n'), /uygun değil — parselin dışında/);
  const all = view(env, [house(env, box(-5, -5, 50, 50))], [0, 0, 0, 0]).buildings[0]; // parseli bütünüyle örter
  assert.equal(all.ok, false);
  const wall = view(env, [house(env, box(0, 3, 10, 8))], [3, 3, 3, 0]).buildings[0]; // sol kenara bitişik, istenen 0
  assert.equal(wall.ok, true); assert.equal(wall.rows[3].distance, 0);
  assert.equal(view(env, [house(env, [[5, 5], [15, 15], [15, 5], [5, 15]])], [1, 1, 1, 1]).buildings[0].ok, null);
  const open = view(env, [house(env, box(5, 3, 10, 8), { flag: 0 })], [1, 1, 1, 1]);
  assert.equal(open.buildings[0].ok, null);
  assert.equal(open.cover.footprint, null);
  assert.match(open.report.join('\n'), /kontrol edilemedi — çevre kapalı/);
  assert.equal(view(env, [house(env, [...box(5, 3, 10, 8), [5, 3]], { flag: 0 })], [1, 1, 1, 1]).buildings[0].ok, true); // uçları çakışık
  const ellipse = draw(env, { type: 'ELLIPSE', layer: '0', center: { x: 0, y: 0 }, majorAxisEndPoint: { x: 1, y: 0 }, axisRatio: 0.5 });
  assert.equal(view(env, [ellipse], [1, 1, 1, 1]).buildings[0].ok, null);
});

test('U parsel: en kısa çizgi komşudan geçiyorsa karar verilmez; delik binanın içinde kalamaz', () => {
  const env = site(4, [[0, 0], [30, 0], [30, 20], [20, 20], [20, 5], [10, 5], [10, 20], [0, 20]]);
  const uid = house(env, box(2, 10, 5, 5)), req = [5, 5, 3, 13, 3, 3, 3, 2];
  const r = view(env, [uid], req).buildings[0];
  close(r.rows[3].distance, 13); assert.equal(r.ok, true);
  req[3] = 14;
  const across = view(env, [uid], req).buildings[0];
  assert.equal(across.ok, null); assert.equal(across.why, 'across');
  const ring = (pts, hole) => ({ hole, points: pts.map(([x, y]) => [x, y]) });
  const rings = [ring(box(0, 0, 30, 20), false), ring(box(10, 10, 2, 2), true)];
  const c = buildingCheck(rings, { points: box(5, 5, 15, 10) }, [[0, 0, 0, 0], [0, 0, 0, 0]]);
  assert.equal(c.ok, false); assert.ok(c.rows.slice(4).every(x => x.crossed));
});

test('TAKS: birleşik alan, girdiler, girilmeden karar yok, tapu alanı ayrışırsa kontrol edilemedi', () => {
  const env = site(), uids = [house(env, box(5, 3, 10, 8)), house(env, box(10, 3, 10, 8))]; // 80 + 80 − 40 = 120 m²
  const take = more => view(env, uids, [1, 1, 1, 1], more);
  const plain = take();
  close(plain.cover.footprint, 120); close(plain.cover.ratio, 0.2);
  assert.equal(plain.cover.ok, null);
  assert.match(plain.report.join('\n'), /TAKS: 120 m² \/ 600 m² = 0,2 /);
  assert.doesNotMatch(plain.report.join('\n'), /İzin verilen/);
  assert.equal(take({ permitted: 0.2 }).cover.ok, true);
  assert.equal(take({ permitted: 0.19 }).cover.ok, false);
  const differ = take({ permitted: 0.2, deedArea: 590 }); // 120 / 590 = 0,2034
  assert.equal(differ.cover.ok, null);
  assert.match(differ.report.join('\n'), /kontrol edilemedi — iki parsel alanı/);
  for (const v of [0, -1, 40, NaN]) assert.equal(take({ permitted: v }).ok, false);
  const out = view(env, [house(env, box(-1, 3, 10, 8))], [1, 1, 1, 1], { permitted: 0.9 });
  assert.equal(out.cover.ok, null);
});

test('Plan bina, yay ya da parsel değişince eskir; MESAJLAR ve geri al', () => {
  const env = site(), { doc, parcel, project } = env;
  const uid = house(env, [[10, 6], [20, 6, 1], [20, 14], [10, 14]]);
  const stale = () => evaluate(createContext({ doc, project }), { prev: [], keepFixed: false }).findings.filter(f => f.code === 'VAZIYET.CIZIMESKI');
  assert.ok(placeSite(doc, parcel, view(env, [uid], [3, 3, 3, 3])).ok);
  assert.equal(stale().length, 0);
  const change = (u, edit) => { const [id, it] = [...doc.items].find(([, i]) => i.e.uid === u), after = structuredClone(it.e); edit(after); doc.commit('değiştir', [{ id, before: it.e, after }]); };
  for (const [u, edit] of [[uid, e => { e.vertices[1].bulge = 0.5; }], [uid, e => { e.vertices.forEach(v => { v.x += 1; }); }], [parcel.uids[0], e => { e.vertices[1].x += 1000; }]]) {
    change(u, edit);
    assert.equal(siteStale(doc, parcel), true);
    assert.match(stale()[0].message, /12\/5: Vaziyet planı güncel değil$/);
    doc.undo();
    assert.equal(stale().length, 0);
  }
});

test('VAZIYET penceresi: parsel ve bina birlikte seçilir, mesafe değişince uyarır', () => {
  const env = site(), { doc, ed, H, parcel } = env;
  const uid = house(env, box(5, 3, 10, 8));
  for (const u of [parcel.uids[0], uid]) ed.sel.add([...doc.items].find(([, i]) => i.e.uid === u)[0]);
  registry.actions.siteplan(ed);
  let f = H.form, inputs = all(f, 'input');
  assert.equal(all(f, 'select')[0].value, parcel.id);
  assert.equal(inputs.length, 9); // ölçek, ağ, tapu, bina, TAKS, 4 kenar
  assert.equal(inputs[3].checked, true);
  inputs[4].value = '0,40';
  [3, 5, 3, 5].forEach((v, i) => { inputs[5 + i].value = String(v); });
  click(f, 'Önizleme');
  assert.match(text(f), /Bina .*: uygun/);
  assert.match(text(f), /İzin verilen TAKS.*uygun/);
  click(f, 'Çizime işle');
  assert.deepEqual(geoStore().plans[0].options.buildings, [uid]);
  ed.sel.clear();
  registry.actions.siteplan(ed);
  f = H.form; inputs = all(f, 'input');
  assert.doesNotMatch(text(f), /bu girdilerle yapılmadı/);
  assert.equal(inputs.length, 10); // + önceki nesneleri ölç
  inputs.at(-4).value = '4';
  click(f, 'Önizleme');
  assert.match(text(f), /bu girdilerle yapılmadı/);
  assert.match(text(f), /1-2 kenarında 1/);
});

test('.vcad ve DXF: ölçüler aynı değerle açılır, .vcad planı tanır', () => {
  for (const unit of [4, 6]) {
    const env = site(unit), { doc, parcel, project } = env, uid = house(env, [[10, 6], [20, 6, 1], [20, 14], [10, 14]]);
    assert.ok(placeSite(doc, parcel, view(env, [uid], [3, 3, 3, 3])).ok);
    const values = d => [...d.items.values()].filter(i => i.e.type === 'DIMENSION').map(i => dimValueText(i.e));
    const want = ['6 m', '6 m', '6 m', '10 m'];
    assert.deepEqual(values(doc), want);
    const saved = JSON.parse(JSON.stringify({ doc: doc.toNative(), ext: project.ext }));
    const back = setup(unit, reopened(saved.doc), { ext: saved.ext });
    assert.deepEqual(values(back.doc), want);
    assert.equal(siteStale(back.doc, geoStore().parcels[0]), false);
    const dxf = openDxf(writeDxf2004(back.doc));
    // dosyadan gelen ölçünün yazısı kendi bloğundadır
    const shown = [...dxf.items.values()].filter(i => i.e.type === 'DIMENSION').map(i => dxf.blocks.get(i.e.name).entities.find(e => /TEXT/.test(e.type)).text);
    assert.deepEqual(shown, want);
    for (const { e } of [...back.doc.items.values()].filter(i => i.e.type === 'DIMENSION')) assert.ok(want.includes(dimValueText(applyStyleToDim(structuredClone(e), effectiveStyle(back.doc)))));
  }
});

// ------------------------------------------------------------------ pafta
test('Pafta: gerçek ölçekte iki pencere, antet, tek geri al adımı; 1:200, 1:500, 1:1000 ve mm / cm / m', () => {
  for (const unit of [4, 5, 6]) for (const scale of [200, 500, 1000]) {
    const env = site(unit), { doc, parcel } = env, k = { 4: 1000, 5: 100, 6: 1 }[unit];
    env.project.meta = { project: 'Deneme', owner: '' };
    assert.equal(createSheet(doc, parcel).ok, false); // plan yokken pafta olmaz
    assert.ok(placeSite(doc, parcel, view(env, [house(env, box(5, 3, 10, 8))], [3, 3, 3, 3], { scale, step: 5 })).ok);
    const steps = doc.undoStack.length, r = createSheet(doc, parcel);
    assert.ok(r.ok, r.problem);
    assert.equal(doc.undoStack.length, steps + 1);
    const { layout: L } = r, [plan, side] = L.viewports, [W, H] = [L.max.x, L.max.y];
    for (const v of L.viewports) close(v.viewHeight / k * 1000 / v.height, scale, 1e-6);
    const edges = v => [v.viewportCenter.x - v.width / 2, v.viewportCenter.y - v.height / 2, v.viewportCenter.x + v.width / 2, v.viewportCenter.y + v.height / 2];
    const shows = (v, p) => Math.abs(p.x - v.displayCenter.x) <= v.viewHeight * v.width / v.height / 2 + 1e-6 * k && Math.abs(p.y - v.displayCenter.y) <= v.viewHeight / 2 + 1e-6 * k;
    for (const v of L.viewports) { // çerçevenin içinde, antetin dışında
      const [x0, y0, x1, y1] = edges(v);
      assert.ok(x0 >= 20 && y0 >= 10 && x1 <= W - 10 && y1 <= H - 10 && (x1 <= W - 190 || y0 >= 66), JSON.stringify(edges(v)));
    }
    assert.ok(edges(side)[0] >= edges(plan)[2] || edges(side)[3] <= edges(plan)[1]);
    // parsel plan penceresinde; planın her yazısı ve çizgisi iki pencereden birinde
    const border = [...doc.items.values()].find(i => i.e.uid === parcel.uids[0]).e;
    assert.ok(border.vertices.every(p => shows(plan, p)));
    for (const { e } of doc.items.values()) if (e.geoPlan) for (const p of [e.startPoint, e.endPoint, e.insertionPoint, ...(e.vertices || [])]) if (p && (p.x || p.y)) assert.ok(shows(plan, p) || shows(side, p), e.type + JSON.stringify(p));
    const fields = Object.fromEntries(L.entities.find(e => e.type === 'INSERT').attribs.map(a => [a.tag, a.text?.text ?? a.text]));
    assert.equal(fields.OLCEK, '1/' + scale);
    assert.equal(fields.PROJE, 'Deneme');
    assert.equal(fields.YER, '12/5');
    for (const tag of ['YAPI_SAHIBI', 'MUELLIF', 'CIZEN', 'KONTROL', 'REV']) assert.equal(fields[tag] || '', '', tag);
    doc.undo(); assert.equal(doc.layouts.length, 0);
    doc.redo(); assert.equal(doc.layouts.length, 1);
    assert.equal(createSheet(doc, parcel).layout.name, 'Vaziyet planı (2)');
  }
});

test('Pafta sığmazsa nedeni yazılır; kâğıt elle hesaplanan en küçük boydur', () => {
  const papers = { A4: [297, 210], A3: [420, 297] };
  // A4 iç alanı 23…284 × 13…197; antetin üstü 69 mm'den başlar: 128 mm boy sığar, 129 mm sığmaz
  assert.equal(fitSheet([130, 128], [125, 100], papers).paper, 'A4'); // 130 + 5 + 125 = 260 ≤ 261
  assert.equal(fitSheet([130, 129], [125, 100], papers).paper, 'A3');
  assert.equal(fitSheet([130, 128], [127, 100], papers).paper, 'A3');
  assert.equal(fitSheet([400, 100], [100, 100], papers), null);
  const env = site(6);
  assert.ok(placeSite(env.doc, env.parcel, view(env, [], [3, 3, 3, 3], { scale: 10, step: 5 })).ok);
  const r = createSheet(env.doc, env.parcel);
  assert.equal(r.ok, false); assert.match(r.problem, /A0/);
  assert.equal(env.doc.layouts.length, 0);
});

test('Pafta: pencere düğmesi, ölçek değişince MESAJLAR, .vcad ve DXF', () => {
  const env = site(), { doc, ed, H, parcel, project } = env;
  const stale = (d = doc, p = project) => evaluate(createContext({ doc: d, project: p }), { prev: [], keepFixed: false }).findings.filter(f => f.code === 'VAZIYET.CIZIMESKI').map(f => f.message);
  const put = scale => assert.ok(placeSite(doc, parcel, view(env, [], [3, 3, 3, 3], { scale, step: 5 })).ok);
  registry.actions.siteplan(ed);
  assert.equal(button(H.form, 'Çizimdeki planla pafta oluştur'), undefined);
  put(200);
  registry.actions.siteplan(ed);
  click(H.form, 'Çizimdeki planla pafta oluştur');
  assert.equal(doc.layouts.length, 1);
  assert.equal(H.closed, true);
  assert.deepEqual(stale(), []);
  const saved = JSON.parse(JSON.stringify({ doc: doc.toNative(), ext: project.ext })), back = reopened(saved.doc);
  assert.deepEqual(stale(back, { ext: saved.ext }), []);
  const same = l => l.viewports.map(v => [v.width, v.height, v.viewHeight].map(n => +n.toFixed(6)));
  assert.deepEqual(same(back.layouts[0]), same(doc.layouts[0]));
  const dxf = openDxf(writeDxf2004(back)).layouts.find(l => l.name === 'Vaziyet planı');
  assert.deepEqual(same(dxf), same(doc.layouts[0]));
  put(500);
  assert.match(stale().join(), /^Vaziyet paftası çizimdeki planla uyuşmuyor.*Vaziyet planı$/);
  doc.undo();
  assert.deepEqual(stale(), []);
});

// ------------------------------------------------------------------ yaylı parsel
/** 20 × 10 m dikdörtgen; sağ kenarı 5 m yarıçaplı yarım daire: b = 1 dışa, −1 içe. 2. kenar yaydır */
function arcSite(unit, b) {
  const env = site(unit, [[0, 0], [20, 0], [20, 10], [0, 10]]), [id, it] = [...env.doc.items].find(([, i]) => i.e.uid === env.parcel.uids[0]), after = structuredClone(it.e);
  after.vertices[1].bulge = b;
  env.doc.commit('yay', [{ id, before: it.e, after }]);
  return env;
}
test('Yaylı parsel: alan, kenar boyu, yaklaşma alanı ve bina uzaklığı elle hesapla aynı; mm / cm / m', () => {
  for (const unit of [4, 5, 6]) {
    const env = arcSite(unit, 1), uid = house(env, box(10, 3, 12, 4)); // sağ kenarı x = 22: köşesi yay merkezinden √8 uzakta
    const p = view(env, [uid], [2, 2, 2, 2], { step: 5 });
    assert.ok(p.ok, p.problem);
    close(p.area, 200 + 12.5 * Math.PI, 1e-6);
    close(p.table.rows[1].side, 5 * Math.PI, 1e-6);
    assert.equal(p.table.rows[1].cells[4], '15,708');
    assert.ok(p.sides.some(s => s.text === '15,71 R=5,00'), p.sides.map(s => s.text).join());
    close(p.setback.area, 108 + 4.5 * Math.PI, 1e-5); // 18 × 6 + yarıçapı 3 olan yarım daire
    [3, 5 - Math.sqrt(8), 3, 10].forEach((d, i) => close(p.buildings[0].rows[i].distance, d, 1e-6));
    assert.equal(p.buildings[0].ok, true);
    assert.equal(view(env, [uid], [2, 2.2, 2, 2]).buildings[0].ok, false);
    close(p.cover.ratio, 48 / (200 + 12.5 * Math.PI), 1e-9);
    // yayın ucu (x = 25) planın penceresinde
    const k = { 4: 1000, 5: 100, 6: 1 }[unit];
    close((p.window[2] - p.window[0]) / k, 35, 1e-6); // 25 + 2 × 5
    assert.ok(placeSite(env.doc, env.parcel, p).ok);
    const inner = [...env.doc.items.values()].map(i => i.e).find(e => e.layer === 'VC-VAZIYET-YAKLASMA');
    assert.equal(inner.vertices.filter(v => Math.abs(v.bulge - 1) < 1e-6).length, 1);
    assert.equal(siteStale(env.doc, env.parcel), false);
    const r = createSheet(env.doc, env.parcel);
    assert.ok(r.ok, r.problem);
    const back = reopened(JSON.parse(JSON.stringify(env.doc.toNative())));
    assert.equal(siteStale(back, env.parcel), false);
  }
});

test('Yaylı parsel: içe yay, direk uzaklığı, kesişen yay, yaklaşma girilmemiş', () => {
  const env = arcSite(6, -1), p = view(env, [], [1, 1, 1, 1]);
  close(p.area, 200 - 12.5 * Math.PI, 1e-6);
  close(p.setback.area, 152 - 4 * Math.sqrt(20) - 36 * Math.asin(2 / 3), 1e-5); // 19 × 8, yarıçapı 6 olan dairenin |y| ≤ 4 dilimi çıkar
  const [x, y] = toDrawing(env.parcel.placement, [E + 12, N + 5]), pole = draw(env, { type: 'POINT', layer: '0', position: { x, y } });
  const d = previewSite(env.doc, env.parcel, { scale: 200, north: 'grid', setbacks: [[1, 1, 1, 1]] }, [pole]).distances[0];
  close(d.distance, 3); assert.equal(d.where, 'inside'); assert.equal(d.side, 1); // merkez (20, 5): 8 − 5
  assert.equal(view(env, [], [1, null, 1, 1]).setback.status, 'unchecked');
  const bad = arcSite(6, -3); // yay üst kenarı x = 6,67 m'de keser
  const r = view(bad, [], [1, 1, 1, 1]);
  assert.equal(r.ok, false); assert.match(r.problem, /Yaylı sınır/);
});

test('Yaylı parsel: elle çizilen çoklu çizgi pencereden, DXF’ten sonra da; yay değişince plan eskir', () => {
  const env = setup(6), vertices = [[0, 0], [20, 0, 1], [20, 10], [0, 10]].map(([x, y, bulge = 0]) => ({ x, y, bulge }));
  draw(env, { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices });
  for (const doc of [env.doc, openDxf(writeDxf2004(env.doc))]) {
    const { ed, H } = setup(6, doc);
    ed.sel.add([...doc.items.keys()][0]);
    registry.actions.siteplan(ed);
    assert.match(text(H.form), /239,27 m²/);
    assert.match(text(H.form), /15,708/);
    click(H.form, 'Çizime işle');
    const plan = geoStore().plans[0], it = [...doc.items].find(([, i]) => i.e.uid === plan.parcel), after = structuredClone(it[1].e);
    assert.equal(siteStale(doc, plan.drawn), false);
    after.vertices[1].bulge = 0.9;
    doc.commit('yay', [{ id: it[0], before: it[1].e, after }]);
    assert.equal(siteStale(doc, plan.drawn), true);
  }
});

test('Yaylı halkalar: delik, yaklaşma alanında ada, çakışan sınırlar', () => {
  const disc = (x, y, r, hole) => ({ points: [[x - r, y], [x, y - r], [x + r, y], [x, y + r]], bulges: [1, 1, 1, 1].map(() => Math.tan(Math.PI / 8)), hole });
  const outer = { points: box(0, 0, 30, 20), hole: false }, hole = disc(15, 10, 2, true);
  assert.equal(curvedOk([outer, hole]), true);
  close(curvedArea([outer, hole]), 600 - 4 * Math.PI, 1e-9);
  const s = setbackArea([outer, hole], [[3, 3, 3, 3], [1, 1, 1, 1]]);
  close(s.area, 24 * 14 - 9 * Math.PI, 1e-6); // delik 1 m büyür: yarıçap 3
  assert.equal(s.pieces.length, 1); assert.equal(s.pieces[0].rings.length, 2);
  assert.equal(setbackArea([outer, hole], [[3, 3, 3, 3], [20, 20, 20, 20]]).status, 'none');
  assert.equal(curvedOk([outer, disc(29, 10, 2, true)]), false);
  assert.equal(curvedOk([outer, hole, disc(16, 10, 2, true)]), false);
  assert.equal(curvedOk([outer, disc(50, 10, 2, true)]), false);
});

test('Yardım sayfasındaki örnek: listedeki sayılar pencerede aynen çıkar', () => {
  const page = readFileSync(new URL('../docs/features/harita-vaziyet.md', import.meta.url), 'utf8');
  const list = /```\n(101 [\s\S]*?)```/.exec(page)[1], env = setup(4), { doc, ed } = env;
  const order = orderCorners(points(list).pts, '101-104');
  const p = previewParcels(cornersResult(order.points, { ada: '12', parsel: '5' }), { source: tm });
  assert.equal(p.parcels[0].area, 600);
  assert.ok(placeParcels(doc, p, [E, N]).ok);
  env.parcel = geoStore().parcels[0];
  const uid = draw(env, { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0,
    vertices: box(105, 205, 12, 10).map(([x, y]) => toDrawing(env.parcel.placement, [E + x, N + y])).map(([x, y]) => ({ x, y, bulge: 0 })) });
  for (const [id, it] of doc.items) if (it.e.uid === uid || env.parcel.uids.includes(it.e.uid)) ed.sel.add(id);
  registry.actions.siteplan(ed);
  const f = env.H.form, inputs = all(f, 'input');
  ['200', '5', '598,50', null, '0,40', '5', '3', '3', '3'].forEach((v, i) => { if (v !== null) inputs[i].value = v; });
  click(f, 'Önizleme');
  for (const s of ['Alan farkı: +1,50 m²', 'Yapı yaklaşma alanı 288,00 m²', 'Kenar 1-2: uzaklık 5 m, istenen 5 m, fark 0 m · uygun', 'Kenar 2-3: uzaklık 13 m, istenen 3 m, fark 10 m',
    'Kenar 3-4: uzaklık 5 m, istenen 3 m, fark 2 m', 'Kenar 4-1: uzaklık 5 m, istenen 3 m, fark 2 m', '120 m² / 600 m² = 0,2 (', '120 m² / 598,5 m² = 0,201 (', '0,4 · uygun']) assert.ok(text(f).includes(s), s + '\n' + text(f));
  assert.match(text(f), /Bina [^:]*: uygunKenar/);
  inputs[5].value = '6';
  click(f, 'Önizleme');
  assert.match(text(f), /uygun değil — 1-2 kenarında 1 m eksik/);
});
