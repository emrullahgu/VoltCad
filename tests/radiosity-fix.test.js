// Radyozite gözden geçirme düzeltmeleri (2d-L9): duvar çizgisindeki armatür çözüme girer ve çözüm bayat görünmez; AYDRAPOR
// motoru canlı YUZEYHESAP sonuçlarının motoruna bakar; .vcad'den yüklenen çözüm oda geçici değişince kaybolmaz.
// Sahte ana makine tests/radiosity-ext.test.js'ten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, indirectFor, ugrBackground } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { horizontalSurface, surfaceGrid, surfaceMeasure } from '../src/light/calcsurf.js';
import '../src/ext/room.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { _internal as X } from '../src/ext/radiosity.js';
import { inRoomPlan, sceneSignature } from '../src/light/radiosity.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const pl = (pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const ins = (name, x, y, extra = {}) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, ...extra });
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
const textOf = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(textOf).join(''));
const button = (f, label) => find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label);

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
    r: { viewRect: () => [-1e6, -1e6, 1e6, 1e6] }, tol: () => 1, hitTest: () => null, setPrompt() {}, finishTool() { this.tool = null; },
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
      if (typeof c === 'function') c(f);
      else for (const label of c || []) { const b = button(f, label); if (b) b.attrs.onclick(); }
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs, toasts, project };
}

const WALLS = [[0, 0], [6000, 0], [6000, 4000], [0, 4000]];
function addRoomAndLums(doc, extra = {}) {
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { n: 'Ofis', H: 3, wp: 0.8, ...extra } })]);
  doc.addEntities('arm', [
    ins('ARM1', 1500, 1000, { _lgrp: { g: 'Pencere' } }), ins('ARM1', 1500, 3000, { _lgrp: { g: 'Pencere' } }),
    ins('ARM1', 4500, 1000), ins('ARM1', 4500, 3000), ins('ARM1', 9000, 9000),
  ]);
}
/** RADYOZITE diyaloğunda Hesapla'ya basar ve bitmesini bekler */
async function runRadiosity(ed, H, params = { maxSize: 0.5, rays: 64 }) {
  let pending = null;
  Object.assign(X.store().params, params);
  H.clicks.push((f) => { pending = button(f, 'Hesapla').attrs.onclick(); });
  await ed.run('RADYOZITE');
  await pending;
  return H.lastDlg;
}


const ring = [0, 0, 6, 0, 6, 4, 0, 4];
const surf = () => horizontalSurface({ loops: [[0, 0, 6, 0, 6, 4, 0, 4]], z: 0.8 });

test('inRoomPlan: dört kenar ve köşeler içeride, dışarısı değil; imza aynı ölçütü kullanır', () => {
  for (const [x, y] of [[3, 2], [0, 2], [6, 2], [3, 0], [3, 4], [6, 4], [0, 0]]) assert.ok(inRoomPlan(ring, x, y), `${x},${y}`);
  for (const [x, y] of [[6.01, 2], [3, 4.01], [-0.01, 2]]) assert.ok(!inRoomPlan(ring, x, y), `${x},${y}`);
  const sig = sceneSignature([{ x: 6, y: 2, z: 2.8, k: 1 }, { x: 3, y: 4, z: 2.8, k: 1 }, { x: 9, y: 9, z: 2.8, k: 1 }], ring);
  assert.equal(sig.n, 2);
});

test('duvar çizgisindeki armatür (sağ / üst / sol): çözüme girer, çözüm bayat değil, dolaylı kaynak yanıt verir', async () => {
  const { doc, ed, H } = setup();
  doc.addEntities('oda', [pl(WALLS, true, { layer: 'E-AYD-ODA', _room: { n: 'Ofis', H: 3, wp: 0.8 } })]);
  doc.addEntities('arm', [ins('ARM1', 3000, 2000), ins('ARM1', 6000, 2000), ins('ARM1', 3000, 4000), ins('ARM1', 0, 2000)]);
  const f = await runRadiosity(ed, H);
  const sol = [...X.solMap(doc).values()][0];
  assert.equal(sol.nLum, 4, 'sağ ve üst duvardaki armatürler de sayılır');
  const scene = LC.buildScene(doc, 0.8).scene;
  assert.equal(X.staleReason(doc, sol, scene), '');
  assert.doesNotMatch(textOf({ kids: f.items }), /bayat/);
  const s = surf();
  const grid = surfaceGrid(s, {});
  const r = indirectFor({ doc, surface: s, grid, measure: surfaceMeasure(s), scene });
  assert.ok(r?.values?.length === grid.pts.length && r.values.every((v) => v > 0));
});

test('AYDRAPOR motoru: yalnız çözüm → doğrudan; YUZEYHESAP dolaylı kapalı → doğrudan + kabul notu; açık → dolaylı', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  const part = registry.lightReportParts.find((p) => p.key === 'radiosity');
  assert.equal(part.engine, undefined, 'hesap yüzeyi sonucu yokken dolaylı denmez');
  doc.addEntities('y', [pl(WALLS, true, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'free', o: 'h', z: 0.8, n: 'Çalışma' } })]);
  H.project().ext.lightcalc = { params: { indirect: false, MF: 0.8 } };
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  assert.ok(LC.liveResults(doc).length >= 1);
  assert.equal(part.engine, undefined, 'dolaylı seçeneği kapalı sonuçlar');
  assert.ok(part.assume().some((a) => /dolaylı bileşen içermez/.test(a)));
  H.project().ext.lightcalc.params.indirect = true;
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  assert.ok(LC.liveResults(doc).every((r) => r.engine === 'radiosity'));
  assert.equal(part.engine, 'indirect');
  assert.ok(!part.assume().some((a) => /içermez|yalnız doğrudan bileşenli/.test(a)));
  const st = X.reportEngineState(doc);
  assert.equal(st.ind, st.n);
});

test('.vcad: oda geçici değişince yüklenen çözüm kaybolmaz; geri alınınca bağlanır, arada kaydetmek korur', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  const data = JSON.parse(JSON.stringify(doc.toNative()));
  const d2 = new CadDocument();
  d2.loadNative(data, 'p.vcad');
  const roomEnt = [...d2.items.values()].map((it) => it.e).find((e) => e._room);
  const orig = roomEnt._room;
  roomEnt._room = { ...orig, H: 3.2 };
  assert.equal(X.solMap(d2).size, 0);
  assert.equal(X.solMap(d2).size, 0, 'tekrar çağrı da bağlamaz');
  assert.equal(JSON.parse(JSON.stringify(d2.toNative())).docExt?.radiosity?.list?.length, 1, 'bekleyen kayıt kaydedilir');
  roomEnt._room = orig;
  assert.equal(X.solMap(d2).size, 1, 'oda geri alınınca çözüm bağlanır');
  assert.equal(d2._radiosityPending, undefined);
  assert.equal(JSON.parse(JSON.stringify(d2.toNative())).docExt?.radiosity?.list?.length, 1);
});
