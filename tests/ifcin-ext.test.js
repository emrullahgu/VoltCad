// IFC içe aktarma eklentisi (src/ext/ifc.js): yükleme (satır içi istemci), kat kesiti → kilitli IFC-* altlığı, tek geri alma
// adımı ve yeniden kesit, getRooms sağlayıcısı, 3B referans modeli (registerView3dProvider → collect3D), .vcad belge verisi,
// XDATA alanı, kat seçim diyaloğu ve model kaldırma. Sahte ana makine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getRooms } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { collect3D } from '../src/view3d.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { loadIfc, cutStorey, removeModel, ifcState, ifcRooms, importBytes, view3dScene, LAYER_3D, _internal as X } from '../src/ext/ifc.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', checked: !!attrs?.checked, disabled: !!attrs?.disabled, kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

/** Birim: mm (unitMm = 1 → 1 m = 1000 çizim birimi) */
function setup() {
  const doc = new CadDocument();
  doc.units = 4;
  const msgs = [], toasts = [];
  const app = { message: (m, bad) => msgs.push([m, !!bad]) };
  const ed = { doc, sel: new Set(), app, run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, app); } };
  const H = {
    app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => ({ ext: {} }), saveProject: () => {}, unitMm: () => 1, renderLayers: () => {}, clicks: [],
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      const c = H.clicks.shift();
      if (typeof c === 'function') c(f);
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs, toasts };
}
const bytes = (o) => new TextEncoder().encode(sampleIfc(o).text);
const ifcEnts = (doc) => [...doc.items.values()].map((it) => it.e).filter((e) => e._ifc);
const colorOf = (p) => p.color || '#ffffff';

test('komutlar, sağlayıcılar, sistem değişkenleri ve dosya içe aktarıcı kayıtlı', () => {
  for (const c of ['IFCAL', 'IFCIMPORT', 'IFCICEAKTAR', 'IFCİÇEAKTAR', 'IFCKAT', 'IFCSTOREY', 'IFCMODELLER', 'IFCMANAGER', 'IFCYENILE', 'IFCRELOAD', 'IFCKALDIR', 'IFCREMOVE', 'IFCORNEK', 'IFCSAMPLE']) assert.ok(registry.commands[c], c);
  assert.ok(registry.fileImporters.ifc);
  assert.ok(registry.view3dProviders.some((p) => p.scene === view3dScene));
  assert.ok(registry.roomProviders.length >= 1);
  assert.ok(registry.nativeHooks.some((k) => k.key === 'ifc'));
  assert.ok(registry.xdataFields.some((f) => f.key === '_ifc'));
});

test('yükle → kat kesiti: kilitli IFC-* katmanları, boşluklu duvarlar, mahal yazıları; yeniden kesit yerine geçer; geri al / yinele odaları da izler', async () => {
  const { doc } = setup();
  const m = await loadIfc('ornek.ifc', bytes({ schema: 'IFC4', unit: 'mm' }));
  assert.equal(X.getClient().mode, 'inline', 'Node: işçi yok → satır içi');
  assert.equal(m.summary.spaces.length, 5);
  assert.equal(m.place.k, 1000);
  assert.ok(doc.layers.get(LAYER_3D)?.locked);
  assert.equal(getRooms({ doc }).filter((r) => r.id.startsWith('ifc:')).length, 0, 'kesit alınmadan oda verilmez');
  const z0 = m.summary.storeys[0].gid;
  const r = await cutStorey(m, { storey: z0 });
  near(r.z, 1.0, 1e-12);
  const E = ifcEnts(doc);
  assert.equal(E.length, r.ents);
  const layers = new Set(E.map((e) => e.layer));
  for (const L of layers) { assert.match(L, /^IFC-/); assert.equal(doc.layers.get(L).locked, true, `${L} kilitli`); }
  const walls = E.filter((e) => e.layer === 'IFC-DUVAR');
  assert.equal(walls.length, 3 + 2 + 2, 'pencere ve kapı boşluğu duvarları ikiye böler');
  let wallArea = 0;
  for (const w of walls) { assert.equal(w.flag & 1, 1); const v = w.vertices; let s = 0; for (let i = 0; i < v.length; i++) { const p = v[i], q = v[(i + 1) % v.length]; s += p.x * q.y - q.x * p.y; } wallArea += Math.abs(s / 2); }
  // brüt duvar alanı (mm²) − boşluklar: dış 2·12·0,2 + 2·7,6·0,2 + iç 7,6·0,2 − pencere 1,5·0,2 − kapı 0,9·0,2
  near(wallArea / 1e6, 2 * 2.4 + 2 * 1.52 + 1.52 - 0.3 - 0.18, 1e-4, 'net duvar kesit alanı (m²)');
  assert.equal(E.filter((e) => e.layer === 'IFC-KAPI').length, 1);
  assert.equal(E.filter((e) => e.layer === 'IFC-PENCERE').length, 1);
  assert.equal(E.filter((e) => e.layer === 'IFC-KOLON').length, 1);
  const spaceTexts = E.filter((e) => e.layer === 'IFC-MAHAL' && e.type === 'TEXT');
  assert.equal(E.filter((e) => e.layer === 'IFC-MAHAL' && e.type === 'LWPOLYLINE').length, 3);
  assert.ok(spaceTexts.some((t) => t.text === 'Z03 Toplantı Odası'));
  assert.ok(spaceTexts.some((t) => t.text === '43,32 m²'));
  assert.ok(E.every((e) => e._ifc.m === m.id && e._ifc.s === z0 && e._ifc.g));
  // odalar (metre): 3 mahal
  const rooms = getRooms({ doc }).filter((x) => x.id.startsWith('ifc:'));
  assert.equal(rooms.length, 3);
  assert.ok(rooms.every((x) => x.H > 2.79 && x.zF === 0));
  // yeniden kesit → eskisinin yerine (aynı sayı), tek geri alma adımı
  const n1 = ifcEnts(doc).length;
  const r2 = await cutStorey(m, { storey: z0, cats: ['wall'], labels: false });
  assert.equal(ifcEnts(doc).length, 7 + 3, 'yalnız duvarlar + mahal sınırları');
  assert.equal(r2.ents, 10);
  doc.undo();
  assert.equal(ifcEnts(doc).length, n1, 'geri al: ilk kesit');
  doc.undo();
  assert.equal(ifcEnts(doc).length, 0);
  assert.equal(m.imported.length, 0, 'geri al model kaydını da geri alır');
  assert.equal(getRooms({ doc }).filter((x) => x.id.startsWith('ifc:')).length, 0);
  doc.redo();
  assert.equal(m.imported.length, 1);
  assert.equal(getRooms({ doc }).filter((x) => x.id.startsWith('ifc:')).length, 3);
  // ikinci kat
  await cutStorey(m, { storey: m.summary.storeys[1].gid });
  assert.equal(ifcRooms(doc).length, 5);
  m.rooms = false; m.version++;
  assert.equal(ifcRooms(doc).length, 0, 'oda olarak verme kapatılabilir');
  m.rooms = true; m.version++;
});

test('3B referans modeli: collect3D sağlayıcı üçgenlerini görür; IFC-3B katmanı kapalı ya da show3d kapalıysa gizlenir', async () => {
  const { doc } = setup();
  const m = await loadIfc('ornek.ifc', bytes({ schema: 'IFC2X3', unit: 'm' }));
  near(m.place.k, 1000, 1e-12);
  const tri = m.summary.counts.triangles;
  assert.ok(tri > 100);
  const d = collect3D(doc, colorOf);
  assert.equal(d.stats.faces, tri, 'tüm eleman üçgenleri (boşluk ve mahal hariç)');
  const base = d.stats.faces;
  // koordinatlar çizim biriminde (mm): z üst sınırı 1. kat duvar tepesi 6,2 m → 6200
  let zmax = -Infinity;
  for (const arr of d.faces.values()) for (let i = 2; i < arr.length; i += 3) zmax = Math.max(zmax, arr[i]);
  near(zmax, 6200, 1e-2);
  doc.layers.get(LAYER_3D).off = true;
  assert.equal(collect3D(doc, colorOf).stats.faces, base - tri);
  doc.layers.get(LAYER_3D).off = false;
  m.show3d = false;
  assert.equal(collect3D(doc, colorOf).stats.faces, base - tri);
  m.show3d = true;
  removeModel(m);
  assert.equal(collect3D(doc, colorOf).stats.faces, base - tri);
});

test('.vcad belge verisi ve XDATA alanı: model özeti ve kesit kayıtları geri yüklenir, odalar yeniden kurulur', async () => {
  const { doc } = setup();
  const m = await loadIfc('ornek.ifc', bytes({ schema: 'IFC4', unit: 'm' }));
  await cutStorey(m, { storey: m.summary.storeys[0].gid });
  const native = JSON.parse(JSON.stringify(doc.toNative()));
  assert.ok(native.docExt?.ifc?.models?.length === 1);
  const d2 = new CadDocument();
  d2.loadNative(native, 'p.vcad');
  const S2 = ifcState(d2);
  assert.equal(S2.models.length, 1);
  assert.equal(S2.models[0].summary.spaces.length, 5);
  assert.equal(S2.models[0].imported.length, 1);
  assert.equal(getRooms({ doc: d2 }).filter((x) => x.id.startsWith('ifc:')).length, 3);
  assert.equal([...d2.items.values()].filter((it) => it.e._ifc).length, ifcEnts(doc).length, 'altlık nesneleri ve _ifc etiketi .vcad\'de');
  // boş belge: veri yazılmaz
  const d3 = new CadDocument();
  assert.equal(d3.toNative().docExt?.ifc, undefined);
  // XDATA (DXF 2004)
  const F = registry.xdataFields.find((f) => f.key === '_ifc');
  const e = ifcEnts(doc)[0];
  const s = F.get(e);
  assert.match(s, /^ifc[^|]+\|[^|]+\|[^|]+\|IFC/);
  const e2 = {};
  F.set(e2, s);
  assert.deepEqual(e2._ifc, e._ifc);
  assert.equal(F.get({}), undefined);
});

test('kat seçim diyaloğu (importBytes): seçilen kat ve kategoriler, orijine taşı; model kaldırma tek adımda altlığı siler', async () => {
  const { doc, H, msgs } = setup();
  H.clicks.push((f) => {
    const sel = findAll({ kids: f.items }, (n) => n.tag === 'select');
    sel[0].value = sel[0].kids[1].attrs.value; // 1. Kat
    sel[1].value = 'origin';
    for (const cb of findAll({ kids: f.items }, (n) => n.tag === 'input' && n.attrs.type === 'checkbox')) cb.checked = !!cb.attrs.checked;
    const btn = findAll({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === 'Kesiti çiz')[0];
    btn.attrs.onclick();
  });
  const m = await importBytes('ornek.ifc', bytes({ schema: 'IFC4', unit: 'mm' }));
  assert.equal(m.imported.length, 1);
  assert.equal(m.imported[0].storey, m.summary.storeys[1].gid);
  near(m.imported[0].z, 4.2, 1e-9);
  near(m.place.ox, 0, 1e-9, 'sınır kutusu köşesi zaten orijinde (x = 0)');
  near(m.place.oy, 0, 1e-9);
  assert.ok(msgs.some(([t]) => /IFC kat kesiti \(1\. Kat/.test(t)), msgs.map((x) => x[0]).join(' | '));
  assert.ok(msgs.some(([t]) => /2 oda/.test(t)));
  const n = ifcEnts(doc).length;
  assert.ok(n > 0);
  assert.equal(removeModel(m), n);
  assert.equal(ifcEnts(doc).length, 0);
  assert.equal(ifcState(doc).models.length, 0);
  doc.undo();
  assert.equal(ifcEnts(doc).length, n, 'altlık silme geri alınabilir');
  // iptal: diyalog kapatılırsa kesit alınmaz
  const m2 = await importBytes('ornek.ifc', bytes({ schema: 'IFC4', unit: 'mm' }));
  assert.equal(m2.imported.length, 0);
  await assert.rejects(() => cutStorey(m2, { storey: 'yok' }), /Kat bulunamadı/);
  X.MESH.delete(m2.id);
  await assert.rejects(() => cutStorey(m2, { storey: m2.summary.storeys[0].gid }), /IFCYENILE/);
});
