// Radyozite eklentisi (src/ext/radiosity.js): RADYOZITE komutu (satır içi yedek çözücü), .vcad saklama ve geri yükleme,
// YUZEYHESAP dolaylı bileşen seçeneği (registerIndirectSource), UGRNOKTA arka plan kaynağı, AYDRAPOR katkısı, bayatlama,
// kontrol grupları. Sahte ana makine (tests/room-ext.test.js deseni).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registry, setHost, indirectFor, ugrBackground } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { addFile } from '../src/light/phfile.js';
import { horizontalSurface, surfaceGrid, surfaceMeasure } from '../src/light/calcsurf.js';
import '../src/ext/room.js';
import { _internal as LC } from '../src/ext/lightcalc.js';
import { _internal as X } from '../src/ext/radiosity.js';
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

test('komutlar ve kancalar kayıtlı', () => {
  for (const c of ['RADYOZITE', 'RADYOZİTE', 'RADIOSITY', 'DOLAYLI']) assert.ok(registry.commands[c], c);
  assert.ok(registry.indirectSources.length >= 1);
  assert.ok(registry.ugrBackgrounds.length >= 1);
  assert.ok(registry.lightReportParts.some((p) => p.key === 'radiosity'));
  assert.ok(registry.nativeHooks.some((h) => h.key === 'radiosity'));
});

test('RADYOZITE: oda yoksa ileti; oda + armatürler → çözüm, kontrol grupları, tablo', async () => {
  const { doc, ed, H, msgs } = setup();
  await ed.run('RADYOZITE');
  assert.match(msgs.at(-1)[0], /önce ODA/);
  addRoomAndLums(doc);
  const f = await runRadiosity(ed, H);
  const m = X.solMap(doc);
  assert.equal(m.size, 1);
  const sol = [...m.values()][0];
  assert.equal(sol.nLum, 4, 'oda dışındaki armatür sayılmaz');
  assert.deepEqual(sol.groups.map((g) => g.name).sort(), ['Devresiz', 'Pencere']);
  assert.equal(sol.MF, 0.8);
  const txt = textOf({ kids: f.items });
  assert.match(txt, /Ofis/);
  assert.match(txt, /yaklaşık/, 'UF karşılaştırması');
  const uf = sol._uf;
  assert.ok(uf.rad > 0.3 && uf.rad < 1.2, `UF ${uf.rad}`);
  assert.ok(Math.abs(uf.rad - uf.ap) / uf.ap < 0.1, `radyozite UF ${uf.rad} ↔ yaklaşık ${uf.ap}`);
  assert.equal(X.staleReason(doc, sol, LC.buildScene(doc, 0.8).scene), '');
  // AYDRAPOR motoru yalnız dolaylı bileşenli YUZEYHESAP sonuçlarıyla 'indirect' olur (tests/radiosity-fix.test.js)
  assert.equal(registry.lightReportParts.find((p) => p.key === 'radiosity').engine, undefined);
});

test('YUZEYHESAP dolaylı bileşen: Etoplam > Edir; MF değişince ölçeklenir; armatür taşınınca bayat', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  const s = horizontalSurface({ loops: [[0, 0, 6, 0, 6, 4, 0, 4]], z: 0.8 });
  const grid = surfaceGrid(s, {});
  const scene = LC.buildScene(doc, 0.8).scene;
  const a = indirectFor({ doc, surface: s, grid, measure: surfaceMeasure(s), scene });
  assert.ok(a?.values?.length === grid.pts.length);
  assert.ok(a.values.every((v) => v > 0));
  const b = indirectFor({ doc, surface: s, grid, measure: surfaceMeasure(s), scene: LC.buildScene(doc, 0.4).scene });
  for (let k = 0; k < grid.pts.length; k++) assert.ok(Math.abs(b.values[k] - a.values[k] / 2) < 1e-9, 'MF yarıya → dolaylı yarıya');
  // YUZEYHESAP: hesap yüzeyi + dolaylı seçeneği
  doc.addEntities('y', [pl(WALLS, true, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'free', o: 'h', z: 0.8, n: 'Çalışma' } })]);
  H.project().ext.lightcalc = { params: { indirect: true, MF: 0.8 } };
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  assert.match(textOf({ kids: H.lastDlg.items }), /doğrudan \+ dolaylı bileşen/);
  const rows = LC.computeAll(doc, [...doc.items].filter(([, it]) => it.e._calcsurf).map(([id, it]) => [id, it.e]), 0.8, { indirect: true });
  const row = rows.rows[0];
  assert.equal(row.r.engine, 'radiosity');
  assert.ok(row.r.stats.Em > row.r.direct.reduce((x, y) => x + y, 0) / row.r.direct.length);
  const plain = LC.computeAll(doc, [...doc.items].filter(([, it]) => it.e._calcsurf).map(([id, it]) => [id, it.e]), 0.8);
  assert.ok(Math.abs(plain.rows[0].r.stats.Em - row.r.direct.reduce((x, y) => x + y, 0) / row.r.direct.length) < 1e-9, 'seçenek kapalıyken davranış aynı');
  // armatür taşınır → bayat: dolaylı kaynak yanıt vermez, uyarı
  const [lid] = [...doc.items].find(([, it]) => it.e.type === 'INSERT' && it.e.insertionPoint.x === 4500 && it.e.insertionPoint.y === 1000);
  const e = doc.items.get(lid).e;
  e.insertionPoint = { x: 4000, y: 1000, z: 0 };
  doc.items.get(lid).bbox = null;
  const st = LC.computeAll(doc, [...doc.items].filter(([, it]) => it.e._calcsurf).map(([id, it]) => [id, it.e]), 0.8, { indirect: true });
  assert.ok(st.warnings.some((w) => /radyozite çözümü yok/.test(w)));
  assert.equal(X.staleReason(doc, [...X.solMap(doc).values()][0], LC.buildScene(doc, 0.8).scene), 'armatürler değişti');
});

test('UGRNOKTA arka plan kaynağı: oda içindeki gözde E_ind > 0, dışında yanıt yok', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  const scene = LC.buildScene(doc, 0.8).scene;
  const r = ugrBackground({ scene, eye: { x: 3, y: 2, z: 1.2 } });
  assert.ok(r && r.Eind > 0 && /radyozite/.test(r.label));
  assert.equal(ugrBackground({ scene, eye: { x: 30, y: 2, z: 1.2 } }), null);
});

test('.vcad: çözümler saklanır ve odadan yeniden kurulur; oda değişince geri yüklenmez', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  const sol = [...X.solMap(doc).values()][0];
  const data = JSON.parse(JSON.stringify(doc.toNative()));
  assert.ok(data.docExt?.radiosity?.list?.length === 1);
  const d2 = new CadDocument();
  d2.loadNative(data, 'p.vcad');
  const m2 = X.solMap(d2);
  assert.equal(m2.size, 1);
  const s2 = [...m2.values()][0];
  assert.equal(s2.N, sol.N);
  for (let i = 0; i < sol.N * sol.G; i += 11) assert.ok(Math.abs(s2.M[i] - sol.M[i]) <= 1e-4 * Math.max(1, sol.M[i]), 'Float32 hassasiyeti');
  // kaydedilmiş belgeyi yeniden kaydetmek (çözüm henüz açılmadan) veriyi korur
  const d3 = new CadDocument();
  d3.loadNative(data, 'p.vcad');
  assert.equal(JSON.parse(JSON.stringify(d3.toNative())).docExt?.radiosity?.list?.length, 1);
  // oda yüksekliği değişmişse geri yüklenmez
  const data2 = JSON.parse(JSON.stringify(data));
  const d4 = new CadDocument();
  d4.loadNative(data2, 'p.vcad');
  for (const it of d4.items.values()) if (it.e._room) it.e._room = { ...it.e._room, H: 3.2 };
  assert.equal(X.solMap(d4).size, 0);
});

test('Çizime yaz: oda başına özet MTEXT (E-AYD-HESAP); kontrol grubu çözümleme', async () => {
  const { doc, ed, H } = setup();
  addRoomAndLums(doc);
  await runRadiosity(ed, H);
  H.clicks.push(['Çizime yaz']);
  await ed.run('RADYOZITE');
  const t = [...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'MTEXT' && /radyozite/.test(e.text));
  assert.equal(t.length, 1);
  assert.equal(t[0].layer, 'E-AYD-HESAP');
  const scene = LC.buildScene(doc, 1).scene;
  const g = X.groupScene(doc, scene);
  assert.equal(g.reduce((s, x) => s + x.scene.length, 0), scene.length);
  assert.equal(X.groupScene(doc, scene, { byGroup: false }).length, 1);
  assert.equal(X.surfLabel('wall:2'), 'Duvar 3');
});
