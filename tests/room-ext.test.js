// Oda eklentisi (src/ext/room.js): ODA / ODAACIKLIK / ODAENGEL / ODAYUZEY / ODAUF komutları, blok adından açıklık tanıma,
// getRooms sağlayıcısı, .vcad ve DXF 2004 (VOLTCAD XDATA) saklama, palet ve 3B eklentisi. Sahte ana makine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost, getRooms } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { addFile } from '../src/light/phfile.js';
import { surfaceFromDef } from '../src/light/calcsurf.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import { _internal as X } from '../src/ext/room.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pl = (pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const line = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const ins = (name, x, y, rot = 0) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: rot });
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', kids: kids.flat().filter((k) => k != null),
    replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
function find(n, pred) {
  if (!n || typeof n !== 'object') return null;
  if (pred(n)) return n;
  for (const k of n.kids || n.items || []) { const r = find(k, pred); if (r) return r; }
  return null;
}
function findAll(n, pred, out = []) {
  if (!n || typeof n !== 'object') return out;
  if (pred(n)) out.push(n);
  for (const k of n.kids || n.items || []) findAll(k, pred, out);
  return out;
}
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

/** Birim: mm (unitMm = 1 → toM = 0,001) */
function setup() {
  const doc = new CadDocument();
  doc.units = 4;
  const msgs = [], toasts = [];
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  const hash = addFile(S, 'test.ldt', LDT);
  S.types.push({ id: 'A', hash, phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const ed = {
    doc, sel: new Set(), tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    r: { viewRect: () => [-1e6, -1e6, 1e6, 1e6] },
    tol: () => 1,
    hitTest: () => null,
    setPrompt() {}, finishTool() { this.tool = null; },
    run(name) {
      const n = registry.commands[String(name).toUpperCase()] || name;
      if (registry.tools[n]) { this.tool = registry.tools[n](this); return undefined; }
      return registry.actions[n]?.(this, this.app);
    },
  };
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject: () => {}, unitMm: () => 1, renderLayers: () => {}, clicks: [],
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      H.lastDlg = f;
      const c = H.clicks.shift();
      if (typeof c === 'function') { c(f); }
      else for (const label of c || []) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label); if (b) b.attrs.onclick(); }
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs, toasts, project };
}
/** Formdaki i. girdiye değer yazar ve Uygula'ya basar */
const fill = (vals) => (f) => {
  const inputs = findAll({ kids: f.items }, (n) => n.tag === 'input');
  for (const [i, v] of Object.entries(vals)) inputs[+i].attrs.oninput({ target: { value: v } });
  find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === 'Uygula').attrs.onclick();
};
const roomsOf = (doc) => [...doc.items.values()].map((it) => it.e).filter((e) => e._room);
const WALLS = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];

test('komutlar, XDATA alanları, palet ve oda sağlayıcısı kayıtlı', () => {
  for (const c of ['ODA', 'ROOM', 'ODAMODELI', 'ODAACIKLIK', 'ODAAÇIKLIK', 'ROOMOPENING', 'ODAENGEL', 'ROOMOBSTACLE', 'ODAYUZEY', 'ROOMSURF', 'ODAUF', 'ROOMUF']) assert.ok(registry.commands[c], c);
  for (const k of ['_room', '_roomop', '_roomob']) assert.ok(registry.xdataFields.some((f) => f.key === k), k);
  assert.ok(registry.tabs.some((t) => t.key === 'oda'));
  assert.ok(registry.roomProviders.length >= 1);
  assert.ok(registry.view3dAddons.length >= 1);
});

test('ODA: kapalı polyline seçimi → E-AYD-ODA oda nesnesi; düzenleme tek geri alma adımı; getRooms (metre)', async () => {
  const { doc, ed, H } = setup();
  const [pid] = doc.addEntities('çizim', [pl(WALLS)]);
  ed.sel = new Set([pid]);
  H.clicks.push(fill({ 0: 'Ofis 1', 1: '3', 2: '0,8' }));
  await ed.run('ODA');
  const [r] = roomsOf(doc);
  assert.equal(r.layer, 'E-AYD-ODA');
  assert.deepEqual(r._room, { n: 'Ofis 1', H: 3, wp: 0.8 });
  const rooms = getRooms({ doc });
  assert.equal(rooms.length, 1);
  near(rooms[0].ring[2], 6); near(rooms[0].H, 3);
  // düzenleme: duvar başına ρ ve ρ tavan
  const rid = [...doc.items].find(([, it]) => it.e._room)[0];
  ed.sel = new Set([rid]);
  H.clicks.push(fill({ 5: '0,8', 8: '2=0,3' }));
  await ed.run('ODA');
  const e2 = doc.items.get(rid).e;
  assert.deepEqual(e2._room, { n: 'Ofis 1', H: 3, wp: 0.8, rc: 0.8, wr: { 1: 0.3 } });
  near(getRooms({ doc })[0].wallRho[1], 0.3);
  doc.undo();
  assert.deepEqual(doc.items.get(rid).e._room, { n: 'Ofis 1', H: 3, wp: 0.8 });
  // geçersiz duvar ρ girdisi uygulanmaz
  H.clicks.push(fill({ 8: 'kuzey=0,3' }));
  await ed.run('ODA');
  assert.deepEqual(doc.items.get(rid).e._room, { n: 'Ofis 1', H: 3, wp: 0.8 });
  assert.match(H.lastDlg && textOf({ kids: H.lastDlg.items }), /Oda/);
});

test('ODA: seçim yoksa iç noktadan sınır bulunur (duvar doğruları); bulunamazsa ileti', async () => {
  const { doc, ed, H, msgs } = setup();
  doc.addEntities('duvarlar', WALLS.map((p, i) => line(p, WALLS[(i + 1) % 4])));
  await ed.run('ODA');
  assert.ok(ed.tool);
  ed.tool.onPoint([10000, 10000]);
  assert.match(msgs.at(-1)[0], /sınırı bulunamadı/);
  H.clicks.push(['Uygula']);
  ed.tool.onPoint([3000, 2000]);
  await new Promise((r) => setTimeout(r, 0));
  const [r] = roomsOf(doc);
  assert.ok(r, 'oda eklenmedi');
  assert.equal(r.vertices.length, 4);
  near(getRooms({ doc })[0].ring.length, 8);
});

test('açıklıklar: ODAACIKLIK (seçili doğru, iki nokta) ve blok adından pencere; ODAENGEL; ao = 0 blok tanımayı kapatır', async () => {
  const { doc, ed, H, msgs } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { H: 3, wp: 0.8 } })]);
  // seçili doğru (y = 0 duvarı, 1–3 m) → pencere
  const [lid] = doc.addEntities('l', [line([1000, 0], [3000, 0])]);
  ed.sel = new Set([lid]);
  H.clicks.push(['Uygula']);
  await ed.run('ODAACIKLIK');
  assert.deepEqual(doc.items.get(lid).e._roomop, { k: 'w' });
  // iki noktayla kapı (x = 6 m duvarı)
  ed.sel = new Set();
  await ed.run('ODAACIKLIK');
  H.clicks.push((f) => {
    find({ kids: f.items }, (n) => n.tag === 'select').attrs.onchange({ target: { value: 'd' } });
    find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === 'Uygula').attrs.onclick();
  });
  ed.tool.onPoint([6000, 1000]);
  ed.tool.onPoint([6000, 2000]);
  await new Promise((r) => setTimeout(r, 0));
  assert.match(msgs.at(-1)[0], /Açıklık eklendi/);
  assert.equal(msgs.at(-1)[1], false);
  // blok adından pencere (x = 0 duvarı)
  doc.blocks.set('PENCERE_100', { name: 'PENCERE_100', basePoint: { x: 0, y: 0 }, entities: [line([0, -50], [0, 950]), line([-100, -50], [-100, 950])] });
  doc.addEntities('blk', [ins('PENCERE_100', 0, 1000)]);
  // engel: kapalı polyline (dolap)
  const [oid] = doc.addEntities('dolap', [pl([[4000, 3000], [5000, 3000], [5000, 3600], [4000, 3600]])]);
  ed.sel = new Set([oid]);
  H.clicks.push(fill({ 1: '2' }));
  await ed.run('ODAENGEL');
  assert.deepEqual(doc.items.get(oid).e._roomob, { h: 2 });
  const [room] = getRooms({ doc });
  const kinds = room.openings.map((o) => `${o.kind}@${o.wall}`).sort();
  assert.deepEqual(kinds, ['door@1', 'window@0', 'window@3']);
  const blk = room.openings.find((o) => o.wall === 3);
  near(blk.w, 1, 1e-6); // blok ilkellerinin duvar boyunca izdüşümü
  assert.equal(room.obstacles.length, 1); near(room.obstacles[0].h, 2);
  // ao = 0: blok tanıma kapalı
  const rid = [...doc.items].find(([, it]) => it.e._room)[0];
  doc.modifyIds('ao', [rid], (e) => { e._room = { ...e._room, ao: 0 }; });
  assert.equal(getRooms({ doc })[0].openings.length, 2);
  // seçim olmadan ODAENGEL → ileti
  ed.sel = new Set();
  await ed.run('ODAENGEL');
  assert.match(msgs.at(-1)[0], /Engel için/);
});

test('ODAYUZEY: çalışma düzlemi, tavan ve içe bakan duvar hesap yüzeyleri (HESAPYUZEY biçimi)', async () => {
  const { doc, ed, H } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { n: 'A', H: 2.8, wp: 0.75, rw: 0.4 } })]);
  H.clicks.push(['Uygula']);
  await ed.run('ODAYUZEY');
  const S = [...doc.items.values()].map((it) => it.e).filter((e) => e._calcsurf);
  assert.equal(S.length, 1 + 1 + 4);
  assert.ok(S.every((e) => e.layer === 'E-AYD-HESAP'));
  const wp = S.find((e) => e._calcsurf.r === 'room');
  near(wp._calcsurf.z, 0.75);
  const ceil = S.find((e) => e._calcsurf.f === -1 && e._calcsurf.o === 'h');
  near(ceil._calcsurf.z, 2.8); near(ceil._calcsurf.rho, 0.7);
  const wl = S.filter((e) => e._calcsurf.o === 'v');
  assert.equal(wl.length, 4);
  // her duvar yüzeyi odanın içine bakar
  for (const e of wl) {
    const s = surfaceFromDef(e._calcsurf, { line: [[e.vertices[0].x, e.vertices[0].y], [e.vertices[1].x, e.vertices[1].y]] }, { toM: 0.001 });
    const c = [3 - s.O[0], 2 - s.O[1]];
    assert.ok(c[0] * s.N[0] + c[1] * s.N[1] > 0, 'duvar içe bakmalı');
    near(s.rho, 0.4); near(s.O[2], 0);
  }
  doc.undo();
  assert.equal([...doc.items.values()].filter((it) => it.e._calcsurf).length, 0);
});

test('ODAUF: oda indeksi, UF yaklaşığı ve lümen yöntemi tablosu', async () => {
  const { doc, ed, H, project } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { n: 'Ofis', H: 3, wp: 0.8 } })]);
  doc.addEntities('arm', [ins('ARM1', 1500, 1000), ins('ARM1', 4500, 1000), ins('ARM1', 1500, 3000), ins('ARM1', 4500, 3000), ins('ARM1', 9000, 9000)]);
  project.ext.room = { params: { E: 300 } };
  H.clicks.push([]);
  await ed.run('ODAUF');
  const txt = textOf({ kids: H.lastDlg.items });
  assert.match(txt, /\(yaklaşık\)/);
  assert.match(txt, /odada 4\)/); // oda dışındaki armatür sayılmaz
  const uf = +txt.match(/(\d\.\d{3}) \(yaklaşık\)/)[1];
  assert.ok(uf > 0.2 && uf < 1.2, `UF ${uf}`);
  near(+txt.match(/Ofis24\.002\.20(\d\.\d\d)/)[1], 1.09, 0.01); // A 24, hm 2,2, k = 24/(2,2·5)
  // armatür tipi yoksa satırda hata
  project.ext.photometry.types = [];
  H.clicks.push([]);
  await ed.run('ODAUF');
  assert.match(textOf({ kids: H.lastDlg.items }), /Armatür tipi yok|fotometri/);
});

test('.vcad ve DXF 2004: _room / _roomop / _roomob korunur', async () => {
  const { doc } = setup();
  const rdef = { n: 'Toplantı', H: 3.1, wp: 0.75, rc: 0.8, wr: { 2: 0.3 }, ao: 0 };
  doc.addEntities('s', [
    pl(WALLS, true, { layer: 'E-AYD-ODA', _room: rdef }),
    pl([[1000, 0], [3000, 0]], false, { layer: 'E-AYD-ODA', _roomop: { k: 'w', s: 1, t: 2.2, tau: 0.6 } }),
    pl([[4000, 3000], [5000, 3000], [5000, 3600], [4000, 3600]], true, { _roomob: { z: 0, h: 2, rho: 0.4, n: 'Dolap' } }),
  ]);
  const d2 = new CadDocument();
  d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'p.vcad');
  assert.deepEqual(roomsOf(d2)[0]._room, rdef);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('_room') && txt.includes('_roomop') && txt.includes('_roomob'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const ents = [...d3.items.values()].map((it) => it.e);
  assert.deepEqual(ents.find((e) => e._room)._room, rdef);
  assert.deepEqual(ents.find((e) => e._roomop)._roomop, { k: 'w', s: 1, t: 2.2, tau: 0.6 });
  assert.deepEqual(ents.find((e) => e._roomob)._roomob, { z: 0, h: 2, rho: 0.4, n: 'Dolap' });
  const [room] = X.collectRooms(d3, 0.001);
  assert.equal(room.room.openings.length, 1); near(room.room.openings[0].tau, 0.6);
  assert.equal(room.room.obstacles.length, 1);
});

test('palet ve 3B eklentisi: oda listesi, gizle / göster', async () => {
  const { doc, project } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { n: 'Lab', H: 3 } })]);
  const tab = registry.tabs.find((t) => t.key === 'oda');
  const el = node('div');
  tab.render(el);
  const t = textOf(el);
  assert.match(t, /Lab/); assert.match(t, /k /); assert.match(t, /0 açıklık/);
  // 3B: sahte görüntüleyici
  const added = [];
  const viewer = { doc, scene: { add: (g) => added.push(g), remove: () => {} }, render: () => {} };
  const addons = registry.view3dAddons.map((f) => f(viewer)).filter(Boolean);
  for (const a of addons) await a.onBuild?.();
  const grp = added.find((g) => g.name === 'oda-modeli');
  assert.ok(grp, 'oda grubu eklenmedi');
  assert.equal(grp.children.length, 1);
  const floor = grp.children[0].children.find((m) => m.name === 'floor');
  floor.geometry.computeBoundingBox();
  near(floor.geometry.boundingBox.max.x, 6000, 1e-6); // çizim birimi (mm)
  project.ext.room.params.show3d = false;
  added.length = 0;
  for (const a of addons) await a.onBuild?.();
  assert.ok(!added.some((g) => g.name === 'oda-modeli'));
  for (const a of addons) a.dispose?.();
});

test('duvar ρ ayrıştırıcı', () => {
  assert.deepEqual(X.parseWallRho('1=0,3; 3 : 0.8'), { 0: 0.3, 2: 0.8 });
  assert.deepEqual(X.parseWallRho(''), {});
  assert.throws(() => X.parseWallRho('1=1,2'), /Geçersiz/);
  assert.throws(() => X.parseWallRho('kuzey'), /biçimi/);
});
