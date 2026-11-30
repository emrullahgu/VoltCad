// Hesap yüzeyi eklentisi (src/ext/lightcalc.js): komutlar, yüzey oluşturma (HESAPYUZEY, GOREVALANI), hesap (YUZEYHESAP),
// .vcad ve DXF 2004 (VOLTCAD XDATA) ile saklama. Sahte ana makine; fotometri sentetik.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { addFile } from '../src/light/phfile.js';
import { taskSurfaces, evalSurface } from '../src/light/calcsurf.js';
import { prepareScene, resolveInstances } from '../src/light/illum.js';
import { typesFromLibrary } from '../src/light/phfile.js';
import { luminairesFromInserts } from '../src/photometry.js';
import '../src/ext/dxfcompat.js'; // VOLTCAD XDATA yazıcısı + geri yükleme
import { _internal as X } from '../src/ext/lightcalc.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const pl = (pts, closed = true, extra = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x, y]) => ({ x, y, bulge: 0 })), ...extra });
const ins = (name, x, y) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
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

function setup() {
  const doc = new CadDocument();
  doc.units = 6; // metre
  const msgs = [], toasts = [];
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  const hash = addFile(S, 'test.ldt', LDT);
  S.types.push({ id: 'A', hash, phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const ed = {
    doc, sel: new Set(), app: { message: (m, bad) => msgs.push([m, !!bad]) },
    run(name) { const n = registry.commands[String(name).toUpperCase()] || name; return registry.actions[n]?.(this, this.app); },
  };
  const H = {
    app: ed.app, editor: ed, get doc() { return doc; }, get modelDoc() { return doc; }, h: node, toast: (m, bad) => toasts.push([m, !!bad]), fmt: (v, d = 2) => (+v).toFixed(d),
    project: () => project, saveProject: () => {}, unitMm: () => 1000, renderLayers: () => {}, clicks: [],
    openDlg: (build) => new Promise((resolve) => {
      const f = { items: [], append(...x) { this.items.push(...x.flat().filter((k) => k != null)); } };
      let done = false;
      build(f, (v) => { if (!done) { done = true; resolve(v); } }, () => {});
      H.lastDlg = f;
      const c = H.clicks.shift();
      if (c === 'elle') return; // test diyaloğu kendisi kullanır
      for (const label of c || []) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label); if (b) b.attrs.onclick(); }
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs, toasts, project };
}
const addLums = (doc, pts) => doc.addEntities('arm', pts.map(([x, y]) => ins('ARM1', x, y)));

test('komutlar ve XDATA alanı kayıtlı', () => {
  for (const c of ['HESAPYUZEY', 'HESAPYÜZEY', 'CALCSURF', 'GOREVALANI', 'GÖREVALANI', 'TASKAREA', 'YUZEYHESAP', 'CALCSURFRUN', 'AYDKURAL']) assert.ok(registry.commands[c], c);
  assert.ok(registry.xdataFields.some((f) => f.key === '_calcsurf'));
  assert.ok(registry.nativeHooks.some((k) => k.key === 'lightcalc'));
});

test('HESAPYUZEY: kapalı polyline → E-AYD-HESAP katmanında yüzey; doğru → düşey yüzeyler; düzenleme', async () => {
  const { doc, ed, H } = setup();
  const [room] = doc.addEntities('oda', [pl([[0, 0], [8, 0], [8, 5], [0, 5]])]);
  ed.sel = new Set([room]);
  H.clicks.push(['Uygula']);
  await ed.run('HESAPYUZEY');
  const surfs = [...doc.items.values()].map((it) => it.e).filter((e) => e._calcsurf);
  assert.equal(surfs.length, 1);
  assert.equal(surfs[0].layer, 'E-AYD-HESAP');
  assert.deepEqual(surfs[0]._calcsurf, { r: 'free', o: 'h', z: 0.85 });
  // düşey: açık polyline'ın her parçası ayrı yüzey
  const [wall] = doc.addEntities('duvar', [pl([[0, 0], [8, 0], [8, 5]], false)]);
  ed.sel = new Set([wall]);
  H.clicks.push(['Uygula']);
  await ed.run('HESAPYUZEY');
  const vs = [...doc.items.values()].map((it) => it.e).filter((e) => e._calcsurf?.o === 'v');
  assert.equal(vs.length, 2);
  assert.ok(vs.every((e) => e.vertices.length === 2 && e._calcsurf.h === 3 && e._calcsurf.z === 0));
  // düzenleme (tekli): boşaltılan alan silinir
  const id = [...doc.items].find(([, it]) => it.e._calcsurf?.o === 'h')[0];
  ed.sel = new Set([id]);
  H.clicks.push('elle');
  const p = ed.run('HESAPYUZEY');
  const zIn = find({ kids: H.lastDlg.items }, (n) => n.tag === 'input' && n.attrs.value === 0.85);
  zIn.attrs.oninput({ target: { value: '' } });
  find({ kids: H.lastDlg.items }, (n) => n.tag === 'button' && textOf(n) === 'Uygula').attrs.onclick();
  await p;
  assert.equal(doc.items.get(id).e._calcsurf.z, undefined);
  // geri al
  doc.undo();
  assert.equal(doc.items.get(id).e._calcsurf.z, 0.85);
});

test('GOREVALANI + YUZEYHESAP: görev / yakın çevre / arka plan sonuçları, gereksinim denetimi, doğrudan hesapla aynı', async () => {
  const { doc, ed, H, project } = setup();
  addLums(doc, [[2, 1.5], [6, 1.5], [2, 3.5], [6, 3.5]]);
  const [room, task] = doc.addEntities('geo', [pl([[0, 0], [8, 0], [8, 5], [0, 5]]), pl([[3, 2], [5, 2], [5, 3], [3, 3]])]);
  ed.sel = new Set([room, task]);
  H.clicks.push(['Uygula']);
  await ed.run('GOREVALANI');
  const tId = [...doc.items].find(([, it]) => it.e._calcsurf?.r === 'task')[0];
  const tE = doc.items.get(tId).e;
  assert.equal(tE._calcsurf.rm, doc.items.get(room).e.uid);
  doc.modifyIds('gereksinim', [tId], (e) => { e._calcsurf = { ...e._calcsurf, E: 500, U: 0.6, n: 'Masa' }; });
  ed.sel = new Set();
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  const res = doc._lightcalc.results;
  assert.deepEqual(res.map((r) => r.role), ['task', 'surround', 'background']);
  assert.deepEqual(res.map((r) => r.reqEm), [500, 300, 100]);
  assert.ok(res.every((r) => r.ok === (r.Em >= r.reqEm && r.Uo >= r.reqUo - 1e-9)));
  assert.equal(res[1].parent, tE.uid);
  // bağımsız doğrudan hesapla karşılaştırma
  const { types } = typesFromLibrary(project.ext.photometry);
  const lums = luminairesFromInserts([...doc.items.values()].map((it) => it.e).filter((e) => e.type === 'INSERT'), 0);
  const R = resolveInstances(lums, { types, Hm: 2.8, toM: 1 });
  const scene = prepareScene(R.instances, types, { MF: 0.8 });
  const { surfaces } = taskSurfaces(doc.items.get(tId).e._calcsurf, { loops: [X.vertsOf(doc.items.get(tId).e)] }, [X.vertsOf(doc.items.get(room).e)]);
  surfaces.forEach((s, k) => {
    const r = evalSurface(s, scene);
    near(res[k].Em, r.stats.Em, 1e-9, s.role);
    near(res[k].g2, r.stats.g2, 1e-12, s.role);
    near(res[k].Uo, r.stats.Uo, 1e-12, s.role);
  });
  assert.ok(res[0].Em > 0 && res[0].Emax >= res[0].Emin);
  // çizime yaz: tek geri alma adımı
  const before = doc.items.size;
  H.clicks.push(['Çizime yaz ve rapora kaydet']);
  await ed.run('YUZEYHESAP');
  assert.ok(doc.items.size > before);
  const added = [...doc.items.values()].map((it) => it.e).slice(before - doc.items.size);
  assert.ok(added.some((e) => e.type === 'MTEXT' && /Masa \(Eh\): Em/.test(e.text)));
  assert.ok(added.some((e) => e.type === 'LWPOLYLINE' && !e._calcsurf)); // çevre sınırları
  doc.undo();
  assert.equal(doc.items.size, before);
  // .vcad: tanım ve sonuçlar korunur
  const d2 = new CadDocument();
  d2.loadNative(JSON.parse(JSON.stringify(doc.toNative())), 'p.vcad');
  const back = [...d2.items.values()].map((it) => it.e).find((e) => e._calcsurf?.r === 'task');
  assert.deepEqual(back._calcsurf, doc.items.get(tId).e._calcsurf);
  assert.equal(d2._lightcalc.results.length, 3);
  near(d2._lightcalc.results[0].Em, res[0].Em, 1e-12);
});

test('YUZEYHESAP: yüzey yoksa ve armatür tipi yoksa anlaşılır ileti', async () => {
  const { doc, ed, H, msgs, project } = setup();
  await ed.run('YUZEYHESAP');
  assert.match(msgs.at(-1)[0], /hesap yüzeyi yok/);
  doc.addEntities('s', [pl([[0, 0], [4, 0], [4, 4], [0, 4]], true, { _calcsurf: { r: 'free', o: 'h', z: 0.8 } })]);
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  assert.match(textOf({ kids: H.lastDlg.items }), /armatür \(aydınlatma sembolü/);
  addLums(doc, [[2, 2]]);
  project.ext.photometry.types = [];
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  assert.match(textOf({ kids: H.lastDlg.items }), /Armatür tipi yok|fotometri dosyası/);
});

test('AYDKURAL: geçersiz JSON kaydedilmez; geçerli tablo projeye yazılır ve hesapta kullanılır', async () => {
  const { ed, H, project } = setup();
  H.clicks.push('elle');
  const p = ed.run('AYDKURAL');
  const ta = find({ kids: H.lastDlg.items }, (n) => n.tag === 'textarea');
  ta.value = '{ "izgara": { "katsayi": -1 } }';
  find({ kids: H.lastDlg.items }, (n) => n.tag === 'button' && textOf(n) === 'Projeye kaydet').attrs.onclick();
  assert.equal(project.ext.lightcalc.rules, undefined);
  ta.value = JSON.stringify({ dogrulandi: true, yakin_cevre: { Uo_alt: 0.5 } });
  find({ kids: H.lastDlg.items }, (n) => n.tag === 'button' && textOf(n) === 'Projeye kaydet').attrs.onclick();
  await p;
  assert.equal(project.ext.lightcalc.rules.dogrulandi, true);
  const R = X.rulesNow();
  assert.equal(R.verified, true); assert.equal(R.surround.Uo, 0.5); assert.equal(R.background.band, 3);
});

test('DXF 2004: _calcsurf VOLTCAD XDATA ile yazılır ve geri okunur', async () => {
  const { doc } = setup();
  const def = { r: 'task', o: 'h', z: 0.75, E: 500, U: 0.6, n: 'Masa 1', sb: 0.5, bg: 3 };
  doc.addEntities('s', [pl([[0, 0], [2, 0], [2, 1], [0, 1]], true, { layer: 'E-AYD-HESAP', _calcsurf: def }), pl([[0, 0], [3, 0]], false, { _calcsurf: { o: 'v', z: 0, h: 2.5, f: -1 } })]);
  const txt = writeDxf2004(doc);
  assert.ok(txt.includes('_calcsurf'));
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = [...d3.items.values()].map((it) => it.e).filter((e) => e._calcsurf);
  assert.equal(back.length, 2);
  assert.deepEqual(back.find((e) => e._calcsurf.r === 'task')._calcsurf, def);
  assert.deepEqual(back.find((e) => e._calcsurf.o === 'v')._calcsurf, { r: 'free', o: 'v', z: 0, h: 2.5, f: -1 });
});
