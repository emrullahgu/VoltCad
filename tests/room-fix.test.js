// Oda modeli (2d-L8) inceleme düzeltmeleri: kapı bloğunun duvara bağlanması (açılma yayı), seçim yolunda bağlanmama
// uyarısı, elektrik sembollerinin kapı sayılmaması, saf API "kind" alanı, tavan üstü denizlik uyarısı, saat yönünde
// çizilmiş sınırda duvar numaralandırması.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, getRooms } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { buildRoom, attachToWall, classifyOpeningBlock, cleanRing, cleanRingInfo, walls, calcSurfaces } from '../src/light/room.js';
import { _internal as X } from '../src/ext/room.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pl = (pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const line = (a, b) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 } });
const arc = (c, r, a0, a1) => ({ type: 'ARC', layer: '0', colorIndex: 256, center: { x: c[0], y: c[1], z: 0 }, radius: r, startAngle: a0, endAngle: a1 });
const ins = (name, x, y, rot = 0) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: rot });
const WALLS = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];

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
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));

/** Birim: mm */
function setup() {
  const doc = new CadDocument();
  doc.units = 4;
  const msgs = [];
  const project = { ext: {} };
  const ed = {
    doc, sel: new Set(), tool: null, app: { message: (m, bad) => msgs.push([m, !!bad]) },
    r: { viewRect: () => [-1e6, -1e6, 1e6, 1e6] }, tol: () => 1, hitTest: () => null,
    setPrompt() {}, finishTool() { this.tool = null; },
    run(name) {
      const n = registry.commands[String(name).toUpperCase()] || name;
      if (registry.tools[n]) { this.tool = registry.tools[n](this); return undefined; }
      return registry.actions[n]?.(this, this.app);
    },
  };
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: () => {}, fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject: () => {}, unitMm: () => 1, renderLayers: () => {}, clicks: [],
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      for (const label of H.clicks.shift() || []) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label); if (b) b.attrs.onclick(); }
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs };
}
/** Standart kapı sembolü: kanat (0,0)-(0,900) + 90° açılma yayı r 900 */
const doorBlock = (name) => ({ name, basePoint: { x: 0, y: 0 }, entities: [line([0, 0], [0, 900]), arc([0, 0], 900, 0, Math.PI / 2)] });

test('kapı bloğu (kanat + açılma yayı): ağırlık merkezi odada kalsa da duvara bağlanır (otomatik ad tanıma)', () => {
  const { doc } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { H: 3, wp: 0.8 } })]);
  doc.blocks.set('KAPI_90', doorBlock('KAPI_90'));
  doc.addEntities('kapı', [ins('KAPI_90', 1000, 0)]);
  const [room] = getRooms({ doc });
  assert.equal(room.openings.length, 1);
  const o = room.openings[0];
  assert.equal(o.kind, 'door'); assert.equal(o.wall, 0);
  near(o.offset, 1, 1e-3); near(o.w, 0.9, 1e-3);
});

test('ODAACIKLIK: seçili kapı bloğu bağlanır; bağlanamayan seçim uyarı verir', async () => {
  const { doc, ed, H, msgs } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { H: 3, wp: 0.8 } })]);
  doc.blocks.set('BLK_D', doorBlock('BLK_D'));
  const [bid] = doc.addEntities('kapı', [ins('BLK_D', 6000, 1000, Math.PI / 2)]); // x = 6 m duvarı, kanat odaya (−x)
  ed.sel = new Set([bid]);
  H.clicks.push(['Uygula']);
  await ed.run('ODAACIKLIK');
  assert.equal(msgs.at(-1)[1], false, msgs.at(-1)[0]);
  const [room] = getRooms({ doc });
  assert.equal(room.openings.length, 1);
  assert.equal(room.openings[0].wall, 1); near(room.openings[0].w, 0.9, 1e-3); near(room.openings[0].offset, 1, 1e-3);
  // oda duvarından uzak doğru → uyarı
  const [lid] = doc.addEntities('l', [line([2000, 2000], [3000, 2000])]);
  ed.sel = new Set([lid]);
  H.clicks.push(['Uygula']);
  await ed.run('ODAACIKLIK');
  assert.equal(msgs.at(-1)[1], true);
  assert.match(msgs.at(-1)[0], /1 tanesi hiçbir oda duvarına bağlanmadı/);
});

test('attachToWall near: yalnız yedek olarak çalışır, duvardan uzak noktalar bağlanmaz', () => {
  const r = cleanRing([0, 0, 6, 0, 6, 4, 0, 4]);
  const pts = [[1, 0], [1, 0.9], [1.9, 0], [1.85, 0.3], [1.6, 0.6], [1.3, 0.85]];
  assert.equal(attachToWall(r, pts, { tol: 0.3 }), null); // eski davranış (merkez)
  const a = attachToWall(r, pts, { tol: 0.3, near: true });
  assert.equal(a.wall, 0); near(a.offset, 1); near(a.w, 0.9);
  assert.equal(attachToWall(r, [[2, 2], [3, 2]], { tol: 0.3, near: true }), null);
});

test('kapı / pencereyle ilgili elektrik sembolleri açıklık sayılmaz; özel desen dışlamayı aşar', () => {
  for (const n of ['KAPI_ZILI', 'KAPI DIAFONU', 'KAPI_DİYAFON', 'DOOR_CONTACT', 'DOORBELL', 'PENCERE_SENSORU', 'WINDOW_CONTACT', 'KAPI_KILIDI', 'DOOR_LOCK', 'KAPI_BUTONU'])
    assert.equal(classifyOpeningBlock(n), null, n);
  for (const [n, k] of [['KAPI_90', 'door'], ['DOOR_BLOCK', 'door'], ['Door-Single', 'door'], ['PENCERE-120', 'window']]) assert.equal(classifyOpeningBlock(n), k, n);
  assert.equal(classifyOpeningBlock('KAPI_ZILI', { door: 'ZILI$' }), 'door');
  // belgede: duvar yakınındaki zil sembolü açıklık olmaz
  const { doc } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { H: 3 } })]);
  doc.blocks.set('KAPI_ZILI', { name: 'KAPI_ZILI', basePoint: { x: 0, y: 0 }, entities: [line([-50, 0], [50, 0]), line([0, 0], [0, 100])] });
  doc.addEntities('zil', [ins('KAPI_ZILI', 4000, 50)]);
  assert.equal(getRooms({ doc })[0].openings.length, 0);
});

test('saf API: {wall, offset, w, kind} türü okunur; tanınmayan tür uyarılır', () => {
  const ring = [0, 0, 5, 0, 5, 4, 0, 4];
  const { room, warnings } = buildRoom({ ring, openings: [{ wall: 0, offset: 1, w: 1, kind: 'door' }, { wall: 1, offset: 1, w: 1, kind: 'o' }, { wall: 2, offset: 1, w: 1, kind: 'kapak' }] });
  assert.equal(room.openings[0].kind, 'door'); near(room.openings[0].sill, 0); near(room.openings[0].tau, 0);
  assert.equal(room.openings[1].kind, 'opening');
  assert.equal(room.openings[2].kind, 'window');
  assert.ok(warnings.some((w) => /"kapak" tanınmadı/.test(w)), warnings.join('|'));
  // def.k önceliklidir
  assert.equal(buildRoom({ ring, openings: [{ wall: 0, offset: 1, w: 1, kind: 'door', def: { k: 'w' } }] }).room.openings[0].kind, 'window');
});

test('denizlik oda yüksekliğinde / üstünde: açıklık atlanır ve uyarılır; lento kırpması uyarılır', () => {
  const ring = [0, 0, 5, 0, 5, 4, 0, 4];
  let R = buildRoom({ ring, def: { H: 2.5 }, openings: [{ wall: 0, offset: 1, w: 1, def: { k: 'w', s: 2.6, t: 3 } }] });
  assert.equal(R.room.openings.length, 0);
  assert.ok(R.warnings.some((w) => /denizliği \(2\.6 m\).*atlandı/.test(w)), R.warnings.join('|'));
  R = buildRoom({ ring, def: { H: 2.5 }, openings: [{ wall: 0, offset: 1, w: 1, def: { k: 'w', s: 1, t: 3 } }] });
  near(R.room.openings[0].head, 2.5); near(R.room.openings[0].sill, 1);
  assert.ok(R.warnings.some((w) => /tavana \(2\.5 m\) kırpıldı/.test(w)));
  // denizlik varsayılan lentonun üstünde: lento tavana alınır
  R = buildRoom({ ring, def: { H: 3 }, openings: [{ wall: 0, offset: 1, w: 1, def: { k: 'w', s: 2.4 } }] });
  near(R.room.openings[0].sill, 2.4); near(R.room.openings[0].head, 3);
  assert.ok(R.warnings.some((w) => /lentodan/.test(w)));
  // geçerli açıklık uyarısız
  assert.deepEqual(buildRoom({ ring, openings: [{ wall: 0, offset: 1, w: 1 }] }).warnings, []);
});

test('saat yönünde çizilmiş sınır: duvar başına ρ çizim sırasındaki kenara gider; numaralar walls().no ile gösterilir', () => {
  assert.equal(cleanRingInfo([0, 0, 0, 4, 5, 4, 5, 0]).reversed, true);
  assert.equal(cleanRingInfo([0, 0, 5, 0, 5, 4, 0, 4]).reversed, false);
  const { room } = buildRoom({ ring: [0, 0, 0, 4, 5, 4, 5, 0], def: { wr: { 0: 0.1, 2: 0.3 } } });
  const W = walls(room);
  // çizimdeki 1. kenar (0,0)→(0,4): x = 0 duvarı
  const w1 = W.find((w) => w.no === 1);
  near(w1.p0[0], 0); near(w1.p1[0], 0); near(w1.rho, 0.1);
  const w3 = W.find((w) => w.no === 3); // (5,4)→(5,0): x = 5 duvarı
  near(w3.p0[0], 5); near(w3.p1[0], 5); near(w3.rho, 0.3);
  near(W.find((w) => w.no === 4).rho, 0.5); // kapanış kenarı (5,0)→(0,0) varsayılan
  assert.ok(calcSurfaces(room).some((s) => /duvar 1$/.test(s.name)));
  // CCW çizimde numaralar değişmez
  const ccw = buildRoom({ ring: [0, 0, 5, 0, 5, 4, 0, 4], def: { wr: { 0: 0.1 } } }).room;
  near(ccw.wallRho[0], 0.1); assert.deepEqual(walls(ccw).map((w) => w.no), [1, 2, 3, 4]);
  // önceden çevrilmiş halka + cw (eklenti yolu) aynı sonucu verir
  const pre = buildRoom({ ring: cleanRing([0, 0, 0, 4, 5, 4, 5, 0]), cw: true, def: { wr: { 0: 0.1, 2: 0.3 } } }).room;
  assert.deepEqual(pre.wallRho, room.wallRho);
});

test('belgede saat yönünde çizilmiş oda: wr 1=… kullanıcının ilk kenarına; palet duvar numaralarını listeler', () => {
  const { doc } = setup();
  // saat yönünde: (0,0)→(0,4000)→(6000,4000)→(6000,0)
  doc.addEntities('oda', [pl([[0, 0], [0, 4000], [6000, 4000], [6000, 0]], true, { layer: 'E-AYD-ODA', _room: { n: 'CW', H: 3, wr: { 0: 0.1 } } })]);
  const [room] = getRooms({ doc });
  const w = walls(room).find((q) => q.no === 1);
  near(w.p0[0], 0); near(w.p1[0], 0); near(Math.abs(w.p1[1] - w.p0[1]), 4); // iç halkada yön ters, kenar aynı
  near(w.rho, 0.1);
  const ents = X.roomSurfaceEntities(room, 0.001);
  const wallEnt = ents.find((e) => /duvar 1$/.test(e._calcsurf.n));
  near(wallEnt.vertices[0].x, 0); near(wallEnt.vertices[1].x, 0);
  const tab = registry.tabs.find((t) => t.key === 'oda');
  const el = node('div');
  tab.render(el);
  assert.match(textOf(el), /Duvarlar \(çizim sırası\): 1: 4\.00 m, ρ 0\.10 · 2: 6\.00 m/);
});
