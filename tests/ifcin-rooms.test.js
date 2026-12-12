// IFC içe aktarma (ifcin): IfcSpace → buildRoom girdisi (src/ifc/spaces.js), açıklık bağlama, IFC odasıyla UF yaklaşığı ve
// radyozite çözümü (src/light/room.js, src/light/radiosity.js değişmeden kullanılır).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModelSteps } from '../src/ifc/model.js';
import { sampleIfc } from '../src/ifc/sample.js';
import { roomsFromSummary, spaceRoomInput, spaceHeight, areaCheck, ROOM_ID_PREFIX } from '../src/ifc/spaces.js';
import { utilisationFactor, roomStats, signedArea } from '../src/light/room.js';
import { solveRoom, energyBalance } from '../src/light/radiosity.js';
import { prepareScene } from '../src/light/illum.js';

const near = (a, b, tol, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const load = (text) => { const it = loadModelSteps(text); for (;;) { const r = it.next(); if (r.done) return r.value; } };
const isoAbs = (I) => ({ format: 'elle', sym: 'rot', planes: [{ a: 0, v: [I, I] }], pa: [0], gAngles: [0, 180], absolute: true, info: {}, warnings: [] });

const W = load(sampleIfc({ schema: 'IFC4', unit: 'mm' }).text);
const S = W.summary;

test('mahaller → odalar: alan, yükseklik, taban kotu, kimlik; ρ varsayılanları; kat süzgeci ve öteleme', () => {
  const all = roomsFromSummary(S);
  assert.equal(all.length, 5);
  assert.ok(all.every((r) => r.room));
  for (const r of all) {
    const sp = S.spaces.find((x) => x.gid === r.gid);
    near(Math.abs(signedArea(r.room.ring)), sp.q.NetFloorArea, 0.01 * sp.q.NetFloorArea, `${sp.name} alan ±%1`);
    near(r.room.H, 2.8, 1e-9); near(r.room.zF, sp.zmin, 1e-9);
    assert.equal(r.room.id, ROOM_ID_PREFIX + sp.gid);
    assert.deepEqual(r.room.rho, { ceil: 0.7, wall: 0.5, floor: 0.2 });
    assert.equal(r.room.ifc.qArea, sp.q.NetFloorArea);
  }
  const z0 = S.storeys[0].gid;
  const first = roomsFromSummary(S, { storeys: [z0] });
  assert.equal(first.length, 3);
  assert.ok(first.every((r) => r.storey === z0));
  const moved = roomsFromSummary(S, { storeys: [z0], dx: 100, dy: -50 });
  const a = first[0].room.ring, b = moved[0].room.ring;
  near(b[0] - a[0], 100, 1e-9); near(b[1] - a[1], -50, 1e-9);
  assert.equal(spaceHeight({ height: null, q: { Height: 3.1 } }), 3.1);
  assert.equal(spaceHeight({ height: 0, q: {} }), 3);
  assert.equal(spaceRoomInput({ ring: [0, 0, 1, 0] }), null);
  const rows = areaCheck(S);
  assert.equal(rows.length, 5);
  assert.ok(rows.every((r) => Math.abs(r.dev) < 0.01));
});

test('açıklıklar: pencere güney duvarına (denizlik 0,9 / lento 2,1), kapı iki odanın ortak duvarına bağlanır', () => {
  const rooms = roomsFromSummary(S, { storeys: [S.storeys[0].gid] });
  const byName = Object.fromEntries(rooms.map((r) => [r.room.name.split(' ')[0], r.room]));
  const A = byName.Z01, B = byName.Z02, C = byName.Z03;
  assert.equal(A.openings.length, 2, 'Ofis A: pencere + kapı');
  const win = A.openings.find((o) => o.kind === 'window');
  near(win.sill, 0.9, 1e-6); near(win.head, 2.1, 1e-6); near(win.w, 1.5, 1e-6);
  // pencere duvarı y = 0,2 kenarı
  const i = win.wall, n = A.ring.length / 2, j = (i + 1) % n;
  near(A.ring[2 * i + 1], 0.2, 1e-9); near(A.ring[2 * j + 1], 0.2, 1e-9);
  const door = A.openings.find((o) => o.kind === 'door');
  near(door.sill, 0, 1e-9); near(door.head, 2.1, 1e-6); near(door.w, 0.9, 1e-6);
  assert.equal(B.openings.filter((o) => o.kind === 'door').length, 1, 'açık ofis tarafında da kapı');
  assert.equal(C.openings.length, 0);
  const st = roomStats(A);
  near(st.windowArea, 1.5 * 1.2, 1e-6); near(st.doorArea, 0.9 * 2.1, 1e-6);
});

test('IFC odası: UF yaklaşığı ve radyozite çözümü çalışır (enerji dengesi), L biçimli oda dahil', () => {
  const rooms = roomsFromSummary(S, { storeys: [S.storeys[0].gid] }).map((r) => r.room);
  const A = rooms.find((r) => r.name.startsWith('Z01'));
  const L = rooms.find((r) => r.name.startsWith('Z02'));
  for (const room of [A, L]) {
    const xs = room.ring.filter((_, k) => k % 2 === 0), ys = room.ring.filter((_, k) => k % 2 === 1);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const scene = prepareScene([{ x: room === L ? 7.5 : cx, y: room === L ? 2.5 : cy, z: room.zF + room.H - 0.1, typeId: 'I' }], [{ id: 'I', ph: isoAbs(1000) }]);
    const u = utilisationFactor(room, scene);
    assert.ok(u.UF > 0 && u.UF < 1, `UF ${u.UF}`);
    const sol = solveRoom(room, scene, { maxSize: 0.8, eps: 1e-4 });
    const bal = energyBalance(sol);
    assert.ok(bal.direct > 0);
    assert.ok(Math.abs(bal.error) < 1e-6, `enerji dengesi (göreli) ${bal.error}`);
    assert.ok(sol.stats.patches > 50);
  }
});
