// geobir9: vaziyet eklentisinin bağımsız denetimi. Beklenen değerler elle hesaplandı.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { cornersResult, proposeOrder } from '../src/geo/pointlist.js';
import { geoStore, placeParcels, previewParcels } from '../src/ext/geomap.js';
import { createSheet, placeSite, previewSite, siteStale } from '../src/ext/siteplan.js';
import { toDrawing } from '../src/geo/siteplan.js';
import { textUnits, wrapText } from '../src/geo/sheet.js';
import { buildingCheck, coverage } from '../src/geo/arcs.js';
import { newId } from '../src/editor.js';
import { textBoxOf } from '../src/dim/edit.js';
import { dimValueText } from '../src/smartdim.js';
import { createContext, evaluate } from '../src/rules.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { lib, openBuf } from './fixtures/u2-10a.mjs';

function node(tag, attrs, ...kids) {
  return { tag, attrs, value: attrs.value || '', checked: !!attrs.checked, kids: kids.flat().filter(v => v != null),
    append(...k) { this.kids.push(...k.flat().filter(v => v != null)); },
    replaceChildren(...k) { this.kids = []; this.append(...k); } };
}
const all = (n, tag) => (n?.kids ? [...(n.tag === tag ? [n] : []), ...n.kids.flatMap(k => all(k, tag))] : []);
const text = n => n?.kids ? n.kids.map(text).join('') : String(n);
const click = (f, name) => all(f, 'button').find(b => text(b) === name).attrs.onclick();
function setup(unit = 4, doc = new CadDocument(), project = { ext: {} }) {
  doc.units = unit;
  const ed = { doc, sel: new Set() };
  const H = { doc, editor: ed, project: () => project, h: node, toast() {},
    openDlg(build) { this.form = node('form', {}); build(this.form, () => {}, () => {}); } };
  setHost(H);
  return { doc, ed, H, project };
}
const E = 500000, N = 4400000, lot = [[0, 0], [30, 0], [30, 20], [0, 20]];
const box = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
const grid = pts => pts.map(([x, y]) => [E + x, N + y]);
/** Parsel, çizimde döndürülmüş (rotation °) ve başka yere konmuş olabilir */
function site(unit = 4, corners = lot, rotation = 0) {
  const env = setup(unit);
  assert.ok(placeParcels(env.doc, previewParcels(cornersResult(grid(corners).map(([x, y]) => ({ x, y, z: null })), { ada: '12', parsel: '5' }), { source: 'TUREF/TM33' }), [E, N]).ok);
  env.parcel = geoStore().parcels[0];
  if (rotation) {
    env.parcel.placement = { ...env.parcel.placement, rotation, at: [1234.5, -678.9] };
    const [id, it] = [...env.doc.items].find(([, i]) => i.e.uid === env.parcel.uids[0]), after = structuredClone(it.e);
    after.vertices = grid(corners).map(p => toDrawing(env.parcel.placement, p)).map(([x, y]) => ({ x, y, bulge: 0 }));
    env.doc.commit('döndür', [{ id, before: it.e, after }]);
  }
  return env;
}
function house(env, pts) {
  const id = newId(), vertices = grid(pts).map(p => toDrawing(env.parcel.placement, p)).map(([x, y], i) => ({ x, y, bulge: pts[i][2] || 0 }));
  env.doc.commit('çiz', [{ id, before: null, after: { type: 'LWPOLYLINE', layer: '0', flag: 1, constantWidth: 0, vertices } }]);
  return env.doc.items.get(id).e.uid;
}
const view = (env, uids, setbacks, more = {}) => previewSite(env.doc, env.parcel, { scale: 200, north: 'true', setbacks: [setbacks], ...(uids.length ? { buildings: uids } : {}), ...more }, uids);
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≠ ${b}`);
const messages = (doc, project) => evaluate(createContext({ doc, project }), { prev: [], keepFixed: false }).findings.filter(f => f.code === 'VAZIYET.CIZIMESKI').map(f => f.message);

test('Deliği tam dolduran bina parselin dışındadır; parseli tam dolduran bina içindedir', () => {
  const outer = { points: grid(lot), hole: false }, hole = { points: grid(box(10, 8, 4, 4)), hole: true }, zero = [[0, 0, 0, 0], [0, 0, 0, 0]];
  for (const points of [grid(box(10, 8, 4, 4)), grid(box(10, 8, 4, 4)).reverse()]) {
    const r = buildingCheck([outer, hole], { points }, zero);
    assert.equal(r.where, 'outside'); assert.equal(r.ok, false);
  }
  const disc = (hole) => ({ points: grid([[12, 10], [18, 10]]), bulges: [1, 1], hole });
  assert.equal(buildingCheck([outer, disc(true)], disc(), [[0, 0, 0, 0], [0, 0]]).ok, false);
  assert.equal(buildingCheck([outer], { points: grid(lot) }, [[0, 0, 0, 0]]).ok, true);
  assert.equal(buildingCheck([outer], { points: grid(lot) }, [[0, 0, null, 0]]).ok, null);
});

test('TAKS: ters yönde çizilmiş aynı bina da bir kez sayılır', () => {
  const a = { points: grid(box(0, 0, 10, 10)) }, b = { points: [...a.points].reverse() };
  close(coverage([a, b], 600).footprint, 100);
  close(coverage([b, { points: grid(box(5, 0, 10, 10)) }], 600).footprint, 150);
});

test('Sıra önerisi: yanlış olabilecek hiçbir durumda verilmez', () => {
  const at = (rows) => rows.map(([no, x, y, desc = '']) => ({ no: String(no), x: E + x, y: N + y, z: null, desc }));
  const code = (c, l, from = 1) => l.map(([x, y], i) => [i + from, x, y, c]);
  // yan yana iki parsel 1–8: sekizi birlikte kendini kesmeyen tek bir sınır gibi görünür
  const two = [[0, 0], [20, 0], [20, 10], [0, 10], [-5, 10], [-25, 10], [-25, 0], [-5, 0]];
  assert.equal(proposeOrder(at(code('PARSEL', two))), null);
  // içbükey (L): aynı altı noktadan başka sınırlar da geçer
  assert.equal(proposeOrder(at(code('PARSEL', [[0, 0], [30, 0], [30, 10], [15, 10], [15, 20], [0, 20]]))), null);
  // köşe olabilecek başka nokta
  for (const c of ['', 'K', 'Parsel köşesi (kırık)']) assert.equal(proposeOrder(at([...code('PARSEL', lot), [9, 35, 10, c]])), null, c);
  // ilk nokta denetim için yeniden ölçülmüş; aradaki 5 direk, poligon ya da kodsuz nokta
  for (const c of ['', 'DİREK', 'BİNA', 'POLİGON']) assert.equal(proposeOrder(at([...code(c, lot), [5, 15, 10, c], [1, 0, 0, c]])), null, c);
  assert.equal(proposeOrder(at([...code('BİNA', lot), [1, 0, 0, 'BİNA']])), null);
  // kuşkusuz olanlar
  assert.equal(proposeOrder(at([...code('PARSEL', lot), [9, 15, 10, 'AĞAÇ']])).text, '1, 2, 3, 4');
  assert.equal(proposeOrder(at([...code('Köşe', lot), [1, 0, 0, 'Köşe']])).text, '1, 2, 3, 4');
});

test('Sayı alanları: "1.250" ağ aralığında, TAKS’ta, tapu alanında ve mesafede sorulur', () => {
  const env = site(), { doc, ed, H, parcel } = env, uid = house(env, box(5, 3, 10, 8));
  for (const u of [parcel.uids[0], uid]) ed.sel.add([...doc.items].find(([, i]) => i.e.uid === u)[0]);
  registry.actions.siteplan(ed);
  const f = H.form, inputs = all(f, 'input'); // ölçek, ağ, tapu, bina, TAKS, 4 kenar
  assert.equal(inputs.length, 9);
  for (const i of [1, 2, 4, 5, 8]) {
    inputs[i].value = '1.250';
    click(f, 'Önizleme');
    assert.match(text(f), /"1.250" binlik mi ondalık mı belli değil/, 'alan ' + i);
    assert.equal(all(f, 'button').find(b => text(b) === 'Çizime işle').disabled, true);
    inputs[i].value = '';
    click(f, 'Önizleme');
    assert.doesNotMatch(text(f), /binlik mi/);
  }
});

test('Planı silinen pafta MESAJLAR’da eski görünür, geri alınca susar', () => {
  const env = site(), { doc, parcel, project } = env;
  assert.ok(placeSite(doc, parcel, view(env, [], [3, 3, 3, 3])).ok);
  assert.ok(createSheet(doc, parcel).ok);
  assert.deepEqual(messages(doc, project), []);
  doc.commit('sil', [...doc.items].filter(([, i]) => i.e.geoPlan).map(([id, i]) => ({ id, before: i.e, after: null })));
  assert.match(messages(doc, project).join('|'), /^Vaziyet paftası [^|]*$/); // silinmiş plan için ayrıca söylenmez
  doc.undo();
  assert.deepEqual(messages(doc, project), []);
});

// Arial ilerlemeleri (1/1000 em): programın kendi tahmininden bağımsız
const ADV = { ' ': 278, ',': 278, '.': 278, ':': 278, ';': 278, '/': 278, '-': 333, '(': 333, ')': 333, '=': 584, '+': 584, '−': 584, '%': 889, m: 833, w: 722, f: 278, i: 222, j: 222, l: 222, t: 278, 'ı': 278, 'I': 278, 'İ': 278, M: 833, '—': 1000, '²': 333, '·': 333, '°': 400, r: 333 };
const arial = s => [...s].reduce((a, c) => a + (ADV[c] ?? (c >= '⺀' ? 1000 : /\p{Lu}/u.test(c) ? 722 : 556)), 0) / 716;
/** Planın bütün yazılarından üst üste binenler */
function clashes(doc, h) {
  const boxes = [...doc.items.values()].map(i => i.e).filter(e => e.geoPlan && (e.type === 'TEXT' || e.type === 'DIMENSION')).map(e => {
    const dim = e.type === 'DIMENSION', t = dim ? dimValueText(e) : e.text, w = arial(t) * h / 2, q = dim ? textBoxOf(e) : { ...e.startPoint, rot: e.rotation || 0 };
    const c = Math.cos(q.rot), s = Math.sin(q.rot), x = q.x + (!dim && !e.halign ? w : 0);
    return { t, axes: [[c, s], [-s, c]], pts: [[-w, -h / 2], [w, -h / 2], [w, h / 2], [-w, h / 2]].map(([a, b]) => [x + a * c - b * s, q.y + a * s + b * c]) };
  });
  const span = (b, [x, y]) => { const v = b.pts.map(p => p[0] * x + p[1] * y); return [Math.min(...v), Math.max(...v)]; };
  return boxes.flatMap((a, i) => boxes.slice(i + 1).filter(b => [...a.axes, ...b.axes].every(n => { const [p, q] = span(a, n), [r, s] = span(b, n); return q > r + h / 50 && s > p + h / 50; })).map(b => a.t + ' × ' + b.t));
}

test('30 × 20 m parselin 1:200 paftası A3’e sığar; hiçbir ölçekte yazılar üst üste binmez', () => {
  const shapes = [['dikdörtgen', lot, [box(5, 5, 12, 10)]], ['iki bina', lot, [box(5, 5, 8, 10), box(16, 5, 8, 10)]], ['dar', box(0, 0, 40, 6), [box(5, 1, 12, 4)]],
    ['L', [[0, 0], [30, 0], [30, 10], [15, 10], [15, 20], [0, 20]], [box(4, 4, 8, 10)]], ['eğik', [[0, 0], [22, 7], [17, 28], [-5, 20]], [box(4, 6, 9, 10)]]];
  for (const [name, corners, houses] of shapes) for (const scale of [200, 500, 1000]) for (const unit of [4, 5, 6]) {
    const env = site(unit, corners), { doc, parcel } = env, p = view(env, houses.map(b => house(env, b)), corners.map(() => 3), { scale, deedArea: 598.5, permitted: 0.4 });
    assert.ok(p.ok, p.problem);
    assert.equal(p.marks.lost, 0);
    assert.ok(['x', 'y'].every(a => p.grid.labels.filter(l => l.axis === a).length >= 2), name + ' ' + scale);
    assert.ok(placeSite(doc, parcel, p).ok);
    assert.deepEqual(clashes(doc, p.h), [], `${name} 1:${scale}`);
    const r = createSheet(doc, parcel);
    assert.ok(r.ok, r.problem);
    assert.ok(r.layout.max.x <= 420, `${name} 1:${scale}: ${r.layout.max.x} mm`);
  }
});

test('Yer bulunamayan yazı üst üste konmaz, sayısı söylenir', () => {
  const env = site(6, [[0, 0], [3, 0], [3, 2], [0, 2]]), uids = [0.2, 0.7, 1.2, 1.7, 2.2].flatMap(x => [0.3, 1].map(y => house(env, box(x, y, 0.3, 0.4))));
  const p = view(env, uids, [0, 0, 0, 0], { scale: 1000 });
  assert.ok(p.marks.lost > 0);
  assert.ok(p.report.at(-1).includes(`${p.marks.lost} yazı plana konmadı`), p.report.at(-1));
  assert.ok(placeSite(env.doc, env.parcel, p).ok);
  assert.deepEqual(clashes(env.doc, p.h), []);
});

test('Uzun satır bölünür, sözcük yitmez; Çince boşluksuz bölünür', () => {
  const long = 'Bina Çoklu çizgi 2F: uygun değil — 1-2 kenarında 1,25 m eksik; 2-3 kenarında 0,5 m eksik; yaklaşma mesafesi girilmeyen kenar var';
  const lines = wrapText(long, 40);
  assert.ok(lines.length > 1 && lines.every(l => textUnits(l) <= 40));
  assert.equal(lines.map(l => l.trim()).join(' '), long);
  const cn = '建筑物到地块边界的距离不足需要检查退界要求'.repeat(3);
  assert.equal(wrapText(cn, 30).map(l => l.trim()).join(''), cn);
});

test('Döndürülmüş ve taşınmış yerleşim: uzaklık, TAKS ve ölçü yazısı aynı; yerleştirme tek adım', () => {
  for (const unit of [4, 5, 6]) for (const rotation of [0, 37, -128]) {
    const env = site(unit, lot, rotation), { doc, parcel } = env;
    // sağ kenarı (20,6)-(20,14) yarım daire: sağ sınıra 30 − 24 = 6 m; alan 80 + 8π
    const uid = house(env, [[10, 6], [20, 6, 1], [20, 14], [10, 14]]), p = view(env, [uid], [6, 6, 6, 10], { permitted: 0.5 });
    assert.ok(p.ok, p.problem);
    [6, 6, 6, 10].forEach((d, i) => close(p.buildings[0].rows[i].distance, d, 1e-5));
    close(p.cover.footprint, 80 + 8 * Math.PI, 1e-4);
    assert.equal(view(env, [uid], [6, 6.01, 6, 10]).buildings[0].ok, false);
    const steps = doc.undoStack.length, count = doc.items.size;
    assert.ok(placeSite(doc, parcel, p).ok);
    assert.equal(doc.undoStack.length, steps + 1);
    assert.deepEqual([...doc.items.values()].filter(i => i.e.type === 'DIMENSION').map(i => dimValueText(i.e)), ['6 m', '6 m', '6 m', '10 m']);
    assert.deepEqual(clashes(doc, p.h), []);
    doc.undo();
    assert.equal(doc.items.size, count);
  }
});

test('DWG, DXF ve .vcad: ölçü yazıları, yerleri ve pafta pencereleri aynı açılır', () => {
  const env = site(4), { doc, parcel, project } = env, uid = house(env, box(5, 3, 10, 8));
  assert.ok(placeSite(doc, parcel, view(env, [uid], [3, 3, 3, 3], { scale: 1000 })).ok); // 1:1000'de yazılar kaydırılmıştır
  assert.ok(createSheet(doc, parcel).ok);
  const moved = [...doc.items.values()].filter(i => i.e._textMoved).length;
  assert.ok(moved > 0);
  const native = new CadDocument(); native.loadNative(JSON.parse(JSON.stringify(doc.toNative())));
  setup(4, native, { ext: structuredClone(project.ext) });
  assert.equal(siteStale(native, geoStore().parcels[0]), false);
  assert.deepEqual(messages(native, { ext: project.ext }), []);
  const dxf = writeDxf2004(native), dwg = writeDwgFromDxf(dxf, { lib, backend: 'js', dwgType: Dwg_File_Type.DWG });
  const size = d => d.layouts.find(l => l.name === 'Vaziyet planı').viewports.map(v => [v.width, v.height, v.viewHeight].map(n => +n.toFixed(4)));
  const spots = d => [...d.items.values()].filter(i => i.e.type === 'DIMENSION' || /^\*D/.test(i.e.name || '')).map(({ e }) => { // DWG yazıcısı ölçüyü kendi bloğunun eklemesi olarak yazar
    const t = d.blocks.get(e.name)?.entities.find(x => /TEXT/.test(x.type)); // dosyadan gelen ölçünün yazısı kendi bloğundadır
    return t ? t.text : dimValueText(e);
  });
  for (const back of [native, openBuf(Buffer.from(dxf, 'latin1'), 'a.dxf'), openBuf(Buffer.from(dwg.bytes), 'a.dwg')]) {
    assert.deepEqual(size(back), size(doc));
    assert.deepEqual(spots(back), ['3 m', '15 m', '9 m', '5 m']);
  }
});
