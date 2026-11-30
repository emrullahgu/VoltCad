// 2d-L2 inceleme düzeltmeleri: YUZEYHESAP armatür kuralı (mobilya / kapı blokları armatür sayılmaz), _calcsurf DXF
// kaçış uzunluğu (Türkçe karakterli ad DXF'te kaybolmaz), silinen yüzeylerin sonuçlarının .vcad / rapordan düşmesi.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { LibreDwg, Dwg_File_Type } from '@mlightcad/libredwg-web';
import { registry, setHost } from '../src/ext-api.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { normalizeLibredwg } from '../src/normalize.js';
import { addFile } from '../src/light/phfile.js';
import { encodeSurfDef, decodeSurfDef, surfDefDxfLength } from '../src/light/calcsurf.js';
import '../src/ext/dxfcompat.js';
import { _internal as X } from '../src/ext/lightcalc.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const near = (a, b, tol = 1e-9, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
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

function setup(blockMap = {}) {
  const doc = new CadDocument();
  doc.units = 6;
  const msgs = [], toasts = [];
  const project = { ext: {} };
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap };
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
      for (const label of H.clicks.shift() || []) { const b = find({ kids: f.items }, (n) => n.tag === 'button' && textOf(n) === label); if (b) b.attrs.onclick(); }
      if (!done) { done = true; resolve(null); }
    }),
  };
  setHost(H);
  return { doc, ed, H, msgs, project };
}
const surf = (x0, y0, x1, y1, def) => pl([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true, { layer: 'E-AYD-HESAP', _calcsurf: def });
async function runCalc(ed, H) {
  H.clicks.push(['Hesapla']);
  await ed.run('YUZEYHESAP');
  return textOf({ kids: H.lastDlg.items });
}

test('YUZEYHESAP: eşlenmemiş VoltCAD dışı bloklar (mobilya, kapı) armatür sayılmaz, uyarıyla listelenir', async () => {
  const { doc, ed, H } = setup({ ARM1: { type: 'A' } });
  doc.addEntities('s', [surf(0, 0, 8, 5, { r: 'free', o: 'h', z: 0.85 })]);
  doc.addEntities('arm', [ins('ARM1', 4, 2.5)]);
  await runCalc(ed, H);
  const em1 = doc._lightcalc.results[0].Em;
  assert.equal(doc._lightcalc.results[0].nLum, 1);
  doc.addEntities('mob', [ins('MASA', 1, 1), ins('KAPI', 7, 4), ins('SANDALYE', 2, 4)]);
  const txt = await runCalc(ed, H);
  assert.equal(doc._lightcalc.results.length, 1);
  assert.equal(doc._lightcalc.results[0].nLum, 1);
  near(doc._lightcalc.results[0].Em, em1, 1e-9, 'Em değişmemeli');
  assert.match(txt, /3 blok ekleme armatür sayılmadı \(MASA, KAPI, SANDALYE\)/);
});

test('YUZEYHESAP: blok eşlemesi, ARMATURTIPI (_illum.t) ve tip özniteliği armatürü belirtir; yalnız eşlenmemiş bloklar varsa anlaşılır hata', async () => {
  const { doc, ed, H } = setup({});
  doc.addEntities('s', [surf(0, 0, 8, 5, { r: 'free', o: 'h', z: 0.85 })]);
  doc.addEntities('mob', [ins('MASA', 1, 1)]);
  const txt = await runCalc(ed, H);
  assert.match(txt, /armatür \(aydınlatma sembolü \/ bloğu\) yok — 1 blok ekleme armatür sayılmadı \(MASA\)/);
  const blocks = doc.blocks;
  assert.equal(X.calcLumKind(ins('X1', 0, 0), blocks, {}), null);
  assert.equal(X.calcLumKind(ins('X1', 0, 0), blocks, { X1: { z: 2.5 } }), 'leaf');
  assert.equal(X.calcLumKind(ins('X1', 0, 0, { _illum: { t: 'A' } }), blocks, {}), 'leaf');
  assert.equal(X.calcLumKind(ins('X1', 0, 0, { attribs: [{ tag: 'ARMATUR_TIPI', text: 'A' }] }), blocks, {}), 'leaf');
  assert.equal(X.calcLumKind(ins('VC_ANTET', 0, 0), blocks, {}), null);
  // ARMATURTIPI atanmış iki ekleme: hesaba girer
  doc.addEntities('arm', [ins('X1', 2, 2.5, { _illum: { t: 'A' } }), ins('X1', 6, 2.5, { attribs: [{ tag: 'ARMATUR_TIPI', text: 'A' }] })]);
  await runCalc(ed, H);
  assert.equal(doc._lightcalc.results[0].nLum, 2);
});

test('YUZEYHESAP: eşlenmiş blok içeren VoltCAD dışı blok açılır', () => {
  const doc = new CadDocument();
  doc.blocks.set('GRUP', { name: 'GRUP', basePoint: { x: 0, y: 0, z: 0 }, entities: [ins('ARM1', 0, 0), ins('MASA', 1, 1)] });
  assert.equal(X.calcLumKind(ins('GRUP', 0, 0), doc.blocks, { ARM1: { type: 'A' } }), 'container');
  assert.equal(X.calcLumKind(ins('GRUP', 0, 0), doc.blocks, {}), null);
});

test('_calcsurf: Türkçe karakterli uzun ad / profil DXF kaçışıyla 250 karakteri aşmaz ve DXF 2004 gidiş-dönüşünde korunur', async () => {
  const def = { r: 'task', o: 'h', z: 0.75, E: 500, U: 0.6, n: 'Çalışma düzlemi ğüşıöç ĞÜŞİÖÇ uzun ad öğe', sb: 0.5, bg: 3, rho: 0.5, b: 0.25, s: 0.3, m: 'Ehs', p: 'ÖRNEKĞÜŞİÖÇABCDEFGHIJKLM', rm: 'A'.repeat(64) };
  const t = encodeSurfDef(def);
  assert.ok(surfDefDxfLength(t) <= 250, String(surfDefDxfLength(t)));
  const dec = decodeSurfDef(t);
  assert.equal(dec.rm, def.rm); assert.equal(dec.E, 500); assert.equal(dec.m, 'Ehs');
  assert.equal(dec.p, def.p); // önce ad kısaltılır (bu aşırı örnekte ad tümüyle düşer)
  const { p: _p, ...noP } = def;
  const dn = decodeSurfDef(encodeSurfDef({ ...noP, n: 'Çalışma düzlemi ğüşıöç ĞÜŞİÖÇ uzun ad öğe ve devamı' }));
  assert.ok(dn.n && def.n.startsWith(dn.n.slice(0, 10)) && dn.n.length < 40, 'ad kısaltılarak korunur');
  assert.ok(surfDefDxfLength(encodeSurfDef({ ...noP, n: 'Ç'.repeat(40), p: 'Ğ'.repeat(24) })) <= 250);
  // ASCII ad: kısaltma yok (eski davranış)
  const a = { r: 'free', o: 'h', z: 0.85, n: 'Masa 1' };
  assert.equal(decodeSurfDef(encodeSurfDef(a)).n, 'Masa 1');
  assert.equal(surfDefDxfLength('aÇ'), 8);

  const { doc } = setup({});
  doc.addEntities('s', [surf(0, 0, 2, 1, def)]);
  const txt = writeDxf2004(doc);
  const lib = await LibreDwg.create(fileURLToPath(new URL('../node_modules/@mlightcad/libredwg-web/wasm/', import.meta.url)) + '/');
  const buf = Buffer.from(txt, 'latin1');
  const ptr = lib.dwg_read_data(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), Dwg_File_Type.DXF);
  const raw = normalizeLibredwg(lib.convert(ptr)); lib.dwg_free(ptr);
  const d3 = new CadDocument();
  d3.load({ header: raw.header, layers: raw.tables.LAYER.entries, ltypes: raw.tables.LTYPE.entries, blocks: raw.tables.BLOCK_RECORD.entries, entities: raw.entities }, 'geri.dxf');
  const back = [...d3.items.values()].map((it) => it.e).filter((e) => e._calcsurf);
  assert.equal(back.length, 1);
  assert.deepEqual(back[0]._calcsurf, dec);
});

test('Sonuçlar: silinen görev alanının sonuçları .vcad ve rapordan düşer, sonraki hesapta atılır; geri almada geri gelir', async () => {
  const { doc, ed, H } = setup({ ARM1: { type: 'A' } });
  doc.addEntities('arm', [[2, 1.5], [6, 1.5], [2, 3.5], [6, 3.5]].map(([x, y]) => ins('ARM1', x, y)));
  const [room, task] = doc.addEntities('geo', [pl([[0, 0], [8, 0], [8, 5], [0, 5]]), pl([[3, 2], [5, 2], [5, 3], [3, 3]])]);
  ed.sel = new Set([room, task]);
  H.clicks.push(['Uygula']);
  await ed.run('GOREVALANI');
  const tId = [...doc.items].find(([, it]) => it.e._calcsurf?.r === 'task')[0];
  const [free] = doc.addEntities('s', [surf(0, 0, 8, 5, { r: 'free', o: 'h', z: 0.85, n: 'Genel' })]);
  ed.sel = new Set();
  await runCalc(ed, H);
  assert.equal(doc._lightcalc.results.length, 4);
  const report = () => {
    const out = [];
    const D = { heading: () => {}, para: () => {}, table: (cols, rows) => out.push(...rows) };
    for (const fn of registry.reportSections) fn(D, {});
    return out.filter((r) => typeof r[0] === 'string');
  };
  assert.equal(report().length, 4);
  doc.deleteIds('sil', [tId]);
  assert.equal(X.liveResults(doc).length, 1);
  assert.equal(report().length, 1);
  assert.deepEqual(doc.toNative().docExt.lightcalc.results.map((r) => r.name), ['Genel']);
  doc.undo();
  assert.equal(X.liveResults(doc).length, 4);
  // görev alanı rolü değişince çevre sonuçları düşer
  doc.modifyIds('rol', [tId], (e) => { e._calcsurf = { ...e._calcsurf, r: 'free' }; });
  assert.equal(X.liveResults(doc).length, 2);
  doc.undo();
  doc.deleteIds('sil', [tId]);
  ed.sel = new Set([free]);
  await runCalc(ed, H);
  assert.equal(doc._lightcalc.results.length, 1);
  // UID'siz sonuç saklanmaz
  doc._lightcalc.results.push({ name: 'uidsiz', Em: 1 });
  assert.equal(X.liveResults(doc).length, 1);
});
