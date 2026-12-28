// Dış inceleme (gpt-mimari) bulguları: katman gezgini, OVERKILL / HIJYEN, oda modeli, hesap yüzeyleri, katman durumu.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cizim } from './_senaryo.js';
import { CadDocument } from '../src/document.js';
import { getHost, getRooms, registry } from '../src/ext-api.js';
import { countByLayer, removeLayers } from '../src/laytools.js';
import { usedLayerNames } from '../src/layertable.js';
import * as LS from '../src/layerstates.js';
import { overkillEntities } from '../src/overkill.js';
import { savePrevious } from '../src/selectobj.js';
import { bulgePolyInfo } from '../src/measuregeom.js';
import { addFile } from '../src/light/phfile.js';
import { joinFuzz } from '../src/joincurves.js';
import { joinSmart } from '../src/cmdgeom.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { ldtText, G19, C24 } from './photometry-fixtures.js';

const { collectRooms } = await import('../src/ext/room.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
const near = (a, b, tol = 1e-6, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} beklenen ${b}, bulunan ${a}`);
const pl = (pts, closed = true, x = {}) => ({ type: 'LWPOLYLINE', layer: '0', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map(([x0, y, b]) => ({ x: x0, y, bulge: b || 0 })), ...x });
const line = (a, b, x = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: { x: a[0], y: a[1], z: 0 }, endPoint: { x: b[0], y: b[1], z: 0 }, ...x });
const ins = (name, x, y, z = 0) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x, y, z }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 });
const BOX = [[0, 0], [6, 0], [6, 4], [0, 4]];
const LDT = ldtText({ Isym: 1, Mc: 24, Dc: 15, cAngles: C24, gAngles: G19, planes: [G19.map((g) => (g <= 90 ? 300 * Math.cos((g * Math.PI) / 180) + 50 : 0))], flux: 4000 });

function node(tag, attrs, ...kids) {
  return { tag, attrs: attrs || {}, style: {}, value: attrs?.value ?? '', on: {}, kids: kids.flat().filter((k) => k != null), focus() {}, remove() {}, querySelector() { return null; },
    addEventListener(k, f) { this.on[k] = f; }, replaceChildren(...k) { this.kids = k.flat().filter((x) => x != null); }, append(...k) { this.kids.push(...k.flat().filter((x) => x != null)); } };
}
const all = (n, f, out = []) => { if (n && typeof n === 'object') { if (f(n)) out.push(n); for (const k of n.kids || []) all(k, f, out); } return out; };
const text = (n) => (n == null ? '' : typeof n === 'string' ? n : (n.kids || []).map(text).join(''));

/** Metre çizimi, form pencereleri sırayla doldurulur: forms.push({'etiket başı': değer}) — null: varsayılanlarla Uygula */
function sahne() {
  const R = cizim(), H = getHost(), project = { ext: {} }, forms = [];
  R.doc.units = 6;
  Object.assign(H, {
    h: node, project: () => project, saveProject() {}, fmt: (v, d = 2) => (+v).toFixed(d),
    openDlg: (build) => new Promise((resolve) => {
      const f = node('form');
      build(f, resolve, () => {});
      const v = forms.shift() || {}, labels = all(f, (n) => n.tag === 'label'), inputs = all(f, (n) => n.tag === 'input' || n.tag === 'select');
      for (const [k, x] of Object.entries(v)) { const i = labels.findIndex((l) => text(l).startsWith(k)), el = inputs[i]; assert.ok(el, k); (el.attrs.oninput || el.attrs.onchange)({ target: { value: x } }); }
      R.dlg = f;
      const ok = all(f, (n) => n.tag === 'button' && text(n) === 'Uygula')[0];
      if (ok) ok.attrs.onclick(); else resolve(null);
    }),
  });
  const S = project.ext.photometry = { params: { Hm: 2.8, MF: 0.8 }, runs: [], calc: {}, files: {}, types: [], blockMap: { ARM1: { type: 'A' } } };
  S.types.push({ id: 'A', hash: addFile(S, 'test.ldt', LDT), phi: '', lampSet: 0, Hm: '', c0: 0, emitL: 0, emitW: 0 });
  const add = (...e) => R.doc.addEntities('x', e), sel = (...ids) => { R.ed.sel.clear(); for (const id of ids) R.ed.sel.add(id); };
  const run = async (c, ...f) => { forms.push(...f); R.ed.run(c); await tick(); await tick(); };
  const oda = (def = {}, pts = BOX, x = {}) => add(pl(pts, true, { layer: 'E-AYD-ODA', _room: def, ...x }))[0];
  return { ...R, R, add, sel, run, oda, forms, E: (id) => R.doc.items.get(id)?.e, warn: () => collectRooms(R.doc).flatMap((r) => r.warnings), rooms: () => getRooms({ doc: R.doc }) };
}
const areaField = (fid) => `%<\\AcObjProp Object(%<\\_ObjId ${fid}>%).Area \\f "%lu2%pr2">%`;
const label = (fid) => ({ type: 'TEXT', layer: '0', colorIndex: 256, text: areaField(fid), startPoint: { x: 1, y: 1, z: 0 }, textHeight: 0.2 });

// ---------------------------------------------------------------- 1: LAYWALK
const VP = { min: { x: 0, y: 0 }, max: { x: 420, y: 297 } };
const withSheet = (doc) => { doc.addLayer('VP'); doc.layouts.push({ name: 'P1', ...VP, entities: [], viewports: [{ layer: 'VP', center: { x: 100, y: 100 }, width: 100, height: 80, viewCenter: { x: 0, y: 0 }, viewHeight: 80 }] }); };
function walk(S, name) {
  const wrap = node('div'), old = globalThis.document;
  globalThis.document = { getElementById: () => wrap };
  S.R.ed.run('LAYWALK');
  const list = all(wrap, (n) => n.tag === 'select')[0], btn = (s) => all(wrap, (n) => n.tag === 'button' && text(n) === s)[0];
  list.selectedOptions = [{ value: name }]; list.on.change();
  return { purge: () => btn('Temizle'), status: () => text(all(wrap, (n) => n.attrs.class === 'muted')[0]), end() { btn('Kapat').attrs.onclick(); if (old === undefined) delete globalThis.document; else globalThis.document = old; } };
}
test('LAYWALK Temizle: açılmamış paftanın penceresi, öznitelik ve panel açıkken çizilen nesne katmanı dolu sayılır', () => {
  const S = sahne(), { doc } = S;
  withSheet(doc); doc.addLayer('OZN'); doc.addLayer('YENI'); doc.addLayer('BOS');
  doc.blocks.set('B', { name: 'B', entities: [line([0, 0], [1, 0])] });
  S.add({ ...ins('B', 0, 0), attribs: [{ type: 'ATTRIB', layer: 'OZN', tag: 'A', text: 'x', startPoint: { x: 0, y: 0 } }] });
  assert.equal(countByLayer(doc).get('VP'), 1);
  for (const n of ['VP', 'OZN']) { const w = walk(S, n); try { w.purge().attrs.onclick(); } finally { w.end(); } assert.ok(doc.layers.has(n), n); }
  assert.equal(doc.layouts[0].viewports.length, 1);
  assert.equal(S.R.last('INSERT').attribs.length, 1);
  const w = walk(S, 'YENI');
  try { S.add(line([0, 0], [1, 1], { layer: 'YENI' })); w.purge().attrs.onclick(); } finally { w.end(); }
  assert.ok(doc.layers.has('YENI')); assert.equal(S.R.all('LINE').length, 1);
  const b = walk(S, 'BOS'); try { b.purge().attrs.onclick(); } finally { b.end(); }
  assert.ok(!doc.layers.has('BOS'));
  assert.equal(removeLayers({ model: doc, active: doc, ed: S.R.ed }, ['VP'], null, 'sil').n, 1); // LAYDEL silinen pencereyi de sayar
});

// ---------------------------------------------------------------- 2: -OVERKILL P / L
test('-OVERKILL Önceki(P) yalnız önceki seçimi temizler; önceki seçim ya da son nesne yoksa çizimin tümüne dokunmaz', () => {
  const S = sahne(), a = S.add(pl(BOX), pl(BOX)), b = S.add(pl(BOX.map(([x, y]) => [x + 20, y])), pl(BOX.map(([x, y]) => [x + 20, y])));
  for (const k of ['P', 'L']) {
    if (k === 'L') S.doc.layers.get('0').locked = true;
    S.go('-OVERKILL', k, '', ''); S.doc.layers.get('0').locked = false;
    assert.equal(S.doc.items.size, 4, k); assert.equal(S.ed.tool, null);
  }
  savePrevious(S.ed, a);
  S.go('-OVERKILL', 'P'); assert.match(S.R.prompt, /2 nesne/); S.go('', '');
  assert.deepEqual([a, b].map((l) => l.filter((id) => S.E(id)).length), [1, 2]);
  S.go('-OVERKILL', '', ''); assert.equal(S.doc.items.size, 2); // varsayılan yine tüm çizim
});

// ---------------------------------------------------------------- 3, 4: veri taşıyan nesneler
test('OVERKILL oda sınırını, açıklığı, devresi farklı linyeyi ve etiketin izlediği nesneyi yineleme saymaz', () => {
  const S = sahne(), x = { layer: 'E-AYD-ODA' };
  S.add(pl(BOX, true, x), pl(BOX, true, { ...x, _room: { H: 3 }, _fid: 'F1' }), label('F1'));
  S.go('-OVERKILL', 'ALL', '', ''); S.ed.sel.clear(); S.ed.run('UPDATEFIELD');
  assert.equal(S.rooms().length, 1); assert.equal(S.last('TEXT').text.replace('.', ','), '24,00');
  const left = (...e) => e.length - overkillEntities(e.map((q, key) => ({ key, e: q }))).del.length;
  assert.equal(left(line([0, 0], [6, 0]), line([1, 0], [2, 0], { _roomop: { k: 'd' } })), 2);
  assert.equal(left(line([0, 0], [6, 0], { _circuit: 'P/1' }), line([0, 0], [6, 0], { _circuit: 'P/2' })), 2);
  assert.equal(left(line([0, 0], [6, 0], x), pl(BOX, true, { ...x, _room: {} })), 2);
  assert.equal(left(line([0, 0], [6, 0], { _circuit: 'P/1' }), line([0, 0], [6, 0], { _circuit: 'P/1' })), 1); // verisi aynı kopya yine silinir
  assert.equal(left(pl(BOX, true, { _room: { H: 3, n: 'A' } }), pl(BOX, true, { _room: { n: 'A', H: 3 } })), 1);
  assert.equal(left(line([0, 0], [6, 0], { _dwgRaw: 'reactors' }), line([0, 0], [6, 0], { _pass: { sig: 'a' } })), 1); // dosyadan gelen geçiş kaydı engel değildir
  const e2e = overkillEntities([line([1, 0], [2, 0], { _roomop: { k: 'w' } }), line([2, 0], [3, 0], { _roomop: { k: 'w' } })].map((e, key) => ({ key, e })), { endToEnd: true });
  assert.equal(e2e.del.length, 0);
});

test('HIJYEN bitişik kapı ve pencereyi, iki eş pencereyi ve duvar hesap yüzeylerini tek polyline yapmaz', () => {
  const S = sahne(), op = (a, b, k) => pl([[a, 0], [b, 0]], false, { layer: 'E-AYD-ODA', colorIndex: 4, _roomop: { k } });
  S.oda({ H: 3 }); S.add(op(1, 2, 'd'), op(2, 3, 'w'), op(3, 4, 'w'));
  const v = (a, b) => pl([a, b], false, { layer: 'E-AYD-HESAP', _calcsurf: { r: 'free', o: 'v', h: 3 } });
  S.add(v([0, 8], [4, 8]), v([4, 8], [4, 12]));
  S.ed.run('-HIJYEN');
  assert.deepEqual(S.rooms()[0].openings.map((o) => [o.kind, +o.w.toFixed(6)]), [['door', 1], ['window', 1], ['window', 1]]);
  assert.equal(S.all().filter((e) => e._calcsurf).length, 2);
});

// ---------------------------------------------------------------- 5: PEDIT / JOIN
test('PEDIT ve JOIN birleştirmesi kaynağın alan kimliğini ve devresini korur', () => {
  const S = sahne();
  const [a] = S.add(pl([[0, 0], [6, 0], [6, 4]], false, { _fid: 'F1', _circuit: 'P/1' }), pl([[6, 4], [0, 4], [0, 0]], false), label('F1'));
  S.ed.run('UPDATEFIELD'); assert.equal(S.last('TEXT').text.replace('.', ','), '12,00');
  S.go('PEDIT', [3, 0], 'J', [3, 4], '', ''); S.ed.sel.clear(); S.ed.run('UPDATEFIELD');
  assert.equal(S.E(a)._fid, 'F1'); assert.equal(S.E(a)._circuit, 'P/1');
  assert.equal(S.last('TEXT').text.replace('.', ','), '24,00');
  const L = [line([0, 0], [6, 0], { _fid: 'F2', _circuit: 'P/2' }), line([6, 0], [6, 4])];
  for (const e of [joinSmart(L, 1e-6).entity, joinFuzz(L).groups[0].entity]) assert.deepEqual([e._fid, e._circuit], ['F2', 'P/2']);
});

// ---------------------------------------------------------------- 6, 7: hesap yüzeyleri
const calc = async (S) => { let seen = ''; const m = S.msgs.length; await S.run('YUZEYHESAP'); seen = text(S.R.dlg) + S.msgs.slice(m).map((x) => x[0]).join('\n'); return seen; };
test('ODAYUZEY yüzeyleri: oda yüksekliği, kotu ya da yansıtması değişince her yüzey için uyarılır', async () => {
  const S = sahne(), id = S.oda({ n: 'A', H: 3, wp: 0.85 });
  await S.run('ODAYUZEY');
  const LC = (await import('../src/ext/lightcalc.js'))._internal;
  S.add(ins('ARM1', 3, 2));
  const warn = () => LC.computeAll(S.doc, S.doc.order.map((i) => [i, S.E(i)]).filter(([, e]) => e._calcsurf), 0.8).warnings.filter((w) => /oda/i.test(w));
  assert.deepEqual(warn(), []);
  const set = (p) => S.doc.modifyIds('x', [id], (e) => { e._room = { ...e._room, ...p }; });
  set({ H: 4, wp: 1.1 }); assert.equal(warn().length, 6); S.doc.undo();
  set({ wp: 1.1 }); assert.equal(warn().length, 1); S.doc.undo();
  set({ zf: 3 }); assert.equal(warn().length, 6); S.doc.undo();
  set({ wr: { 1: 0.1 } }); assert.equal(warn().length, 1); S.doc.undo();
  S.doc.modifyIds('x', [id], (e) => { e.vertices[1].x = e.vertices[2].x = 7; }); assert.equal(warn().length, 5); S.doc.undo(); // sol duvar yerinde
  assert.deepEqual(warn(), []);
});

test('kopyalanan kat: hesap yüzeyleri kendi kopya odasına bağlanır (dizide de); yalnız yüzey kopyalanınca bağ sürer', async () => {
  const S = sahne(), id = S.oda({ n: 'A', H: 3 });
  await S.run('ODAYUZEY');
  const ids = [...S.doc.items.keys()], uid = S.E(id).uid;
  const surf = (l) => l.map((i) => S.E(i)).filter((e) => e._calcsurf);
  assert.ok(surf(ids).every((e) => e._calcsurf.rm === uid));
  const out = S.doc.transformIds('kopya', ids, [1, 0, 0, 1, 12, 0], true), room = out.map((i) => S.E(i)).find((e) => e._room);
  assert.equal(surf(out).length, 6);
  assert.ok(surf(out).every((e) => e._calcsurf.rm === room.uid)); assert.notEqual(room.uid, uid);
  assert.ok(surf(ids).every((e) => e._calcsurf.rm === uid));
  S.doc.undo(); S.doc.redo();
  assert.ok(surf(out).every((e) => e._calcsurf.rm === S.E(out[ids.indexOf(id)]).uid));
  const one = S.doc.transformIds('kopya', [ids.find((i) => S.E(i)._calcsurf)], [1, 0, 0, 1, 0, 30], true);
  assert.equal(S.E(one[0])._calcsurf.rm, uid);
  // çoklu kopya: her kopya kendi odasına; pano ile yapıştırma da
  const own = (l) => { const E2 = l.map((i) => S.E(i)), r = E2.filter((e) => e._room), s = E2.filter((e) => e._calcsurf); return [r.length, new Set(s.map((e) => e._calcsurf.rm)).size, r.every((q) => q.uid !== uid && s.filter((e) => e._calcsurf.rm === q.uid && Math.abs(e.vertices[0].x - q.vertices[0].x) < 7).length === 6)]; };
  const news = async (f) => { const was = new Set(S.doc.items.keys()); await f(); return [...S.doc.items.keys()].filter((i) => !was.has(i)); };
  assert.deepEqual(own(await news(() => { S.sel(...ids); S.go('COPY', [0, 0], [40, 0], [80, 0], ''); })), [2, 2, true]);
  assert.deepEqual(own(await news(() => commitPaste(S.doc, planPaste(S.doc, decodeClip(encodeClip(buildClip(S.doc, ids)).text)), [0, 50], 'yapıştır'))), [1, 1, true]);
});

// ---------------------------------------------------------------- 8, 9, 10: açıklıklar
const kapi = (doc) => doc.blocks.set('DOOR', { name: 'DOOR', basePoint: { x: 0, y: 0 }, entities: [line([0, 0], [1, 0])] });
test('üst kattaki kapı ve engel, planda üst üste duran odalardan kendi katındakine bağlanır', () => {
  for (const order of [[0, 3], [3, 0]]) {
    const S = sahne(); kapi(S.doc);
    for (const zf of order) S.oda({ H: 3, zf });
    S.add(ins('DOOR', 2, 0, 3), { ...pl([[1, 1], [2, 1], [2, 2], [1, 2]]), elevation: 3, _roomob: { h: 1 } });
    const by = () => Object.fromEntries(S.rooms().map((r) => [r.zF, [r.openings.length, r.obstacles.length]]));
    assert.deepEqual(by(), { 0: [0, 0], 3: [1, 1] });
    S.add(ins('DOOR', 4, 0, 0)); assert.deepEqual(by(), { 0: [1, 0], 3: [1, 1] });
  }
  const S = sahne(); kapi(S.doc); S.oda({ zf: 3 }); S.add(ins('DOOR', 2, 0, 0)); // düz çizilmiş plan: tek oda, kot tutmasa da bağlanır
  assert.equal(S.rooms()[0].openings.length, 1); assert.deepEqual(S.warn(), []);
  S.oda({ zf: 6 }); assert.equal(S.rooms()[0].openings.length, 1); // kotu iki kata da uymuyor: bağlanır ama söylenir
  assert.match(S.warn().join(), /Kotu hiçbir kata uymayan/);
});

test('ODAACIKLIK: birden çok kapı bloğu "değiştirme" ile kapı kalır', async () => {
  const S = sahne(); kapi(S.doc); S.doc.blocks.set('PENCERE', { ...S.doc.blocks.get('DOOR'), name: 'PENCERE' });
  S.oda({ H: 3 }); S.sel(...S.add(ins('DOOR', 1, 0), ins('DOOR', 3, 0), ins('PENCERE', 1, 4)));
  await S.run('ODAACIKLIK', { 'Yansıtma': '0,3' });
  assert.deepEqual(S.rooms()[0].openings.map((o) => [o.kind, o.sill, o.tau, o.rho]), [['door', 0, 0, 0.3], ['door', 0, 0, 0.3], ['window', 0.9, 0.7, 0.3]]);
});

test('ODAACIKLIK: duvara bağlanmayan ikinci açıklık, aynı genişlikte bağlı bir açıklık varken de söylenir', async () => {
  const S = sahne(); S.oda({ H: 3 });
  const draw = async (a, b) => { S.ed.sel.clear(); S.ed.run('ODAACIKLIK'); S.ed.tool.onPoint(a); S.ed.tool.onPoint(b); await tick(); return S.msgs.at(-1); };
  assert.equal((await draw([1, 0], [2, 0]))[1], false);
  const m = await draw([1, 2], [2, 2]);
  assert.match(m[0], /hiçbir oda duvarına bağlanmadı/); assert.equal(m[1], true);
});

// ---------------------------------------------------------------- 11: duvar başına ρ
/** ρ = 0,1 olan duvarların orta noktaları */
const dark = (S) => { const r = S.rooms()[0], n = r.ring.length / 2; return r.wallRho.map((v, i) => [v, (r.ring[2 * i] + r.ring[2 * ((i + 1) % n)]) / 2, (r.ring[2 * i + 1] + r.ring[2 * ((i + 1) % n) + 1]) / 2]).filter(([v]) => v === 0.1).map(([, x, y]) => [+x.toFixed(6), +y.toFixed(6)]); };
test('duvar başına ρ fiziksel duvarında kalır: REVERSE, OVERKILL, köşe ekleme ve silme', () => {
  const S = sahne(), id = S.oda({ wr: { 0: 0.1 } });
  const cmd = (c) => { S.sel(id); S.ed.run(c); S.ed.sel.clear(); };
  cmd('REVERSE'); assert.deepEqual(dark(S), [[3, 0]]);
  cmd('REVERSE'); assert.deepEqual(dark(S), [[3, 0]]); assert.deepEqual(S.E(id)._room.wr, { 0: 0.1 });
  const vert = (f) => S.doc.modifyIds('köşe', [id], (e) => f(e.vertices));
  vert((v) => v.splice(1, 0, { x: 3, y: 0, bulge: 0 })); assert.deepEqual(dark(S), [[1.5, 0], [4.5, 0]]);
  vert((v) => v.splice(1, 1)); assert.deepEqual(dark(S), [[3, 0]]);
  vert((v) => v.splice(3, 0, { x: 3, y: 5, bulge: 0 })); assert.deepEqual(dark(S), [[3, 0]]);
  S.doc.undo(); assert.deepEqual(dark(S), [[3, 0]]);
  S.doc.modifyIds('taşı', [id], (e) => { for (const v of e.vertices) v.x += 6; }); assert.deepEqual(dark(S), [[9, 0]]);
  // yaylı duvar: numaralar kiriş sırasıdır (90° yay = 9 kiriş)
  const T = sahne(), arc = T.oda({ wr: { 10: 0.1 } }, [[0, 0], [6, 0, Math.tan(Math.PI / 8)], [6, 4], [0, 4]]), was = dark(T);
  T.sel(arc); T.ed.run('REVERSE'); assert.equal(was.length, 1); assert.deepEqual(dark(T), was);
  // OVERKILL: ρ'su farklı duvarların arasındaki köşe kalır
  const U = sahne(); U.oda({ wr: { 1: 0.1 } }, [[0, 0], [3, 0], [6, 0], [6, 4], [0, 4]]);
  U.go('-OVERKILL', 'ALL', '', ''); assert.deepEqual(dark(U), [[4.5, 0]]);
});

// ---------------------------------------------------------------- 12: katman durumu
test('katman durumu: çizimde olmayan KABLO_İ, KABLO_I katmanına uygulanmaz ve eksik bildirilir', () => {
  const a = new CadDocument(), b = new CadDocument();
  a.addLayer('KABLO_İ', '#00ff00'); a.layers.get('KABLO_İ').off = true; a.addLayer('Duvar', '#0000ff');
  b.addLayer('KABLO_I', '#ff0000'); b.addLayer('DUVAR', '#ff0000');
  const [st] = LS.parseLas(LS.exportLas([LS.captureState(a, 'D')]));
  const r = LS.computeRestore(b, st);
  assert.deepEqual(r.missing, ['KABLO_İ']); assert.deepEqual(r.edits.map((e) => e.name), ['DUVAR']); // harf büyüklüğü yine önemsiz
  LS.saveState(b, st); LS.renameLayerRefs(b, 'KABLO_I', 'YENI');
  assert.ok(LS.getState(b, 'D').layers.some((L) => L.name === 'KABLO_İ'));
  assert.equal(LS.filterMatch(b.layers.get('KABLO_I'), { type: 'group', name: 'G', layers: ['KABLO_İ'] }), false);
});

// ---------------------------------------------------------------- 13: yaylı oda sınırı
test('ODA iç nokta: daire sınırı yaylarıyla saklanır, alan π·r²; hesap halkası eskisi gibi sık kirişlidir', async () => {
  const S = sahne(); S.add({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x: 2, y: 2, z: 0 }, radius: 5 });
  S.ed.run('ODA'); S.ed.tool.onPoint([2, 2]); await tick(); await tick();
  const e = S.all().find((q) => q._room);
  near(bulgePolyInfo(e.vertices, true).area, Math.PI * 25, 1e-6);
  assert.match(S.R.msg, /78[.,]54 m²/);
  assert.equal(S.rooms()[0].ring.length / 2, e.vertices.length); // köşe = duvar: numaralar ve hesap sıklığı değişmez
  assert.ok(e.vertices.length >= 96);
  // palet ve rapor da ODA iletisi ve alan etiketiyle aynı alanı yazar
  const el = node('div'), rows = []; registry.tabs.find((q) => q.key === 'oda').render(el);
  assert.match(text(el), /A 78[.,]54 m²/);
  for (const f of registry.reportSections) { try { (f.fn || f)({ heading() {}, para() {}, table: (_c, r) => rows.push(...r) }, {}); } catch { /* öteki bölümler */ } }
  assert.match(String(rows.find((r) => r.length === 9 && /78/.test(r[1]))?.[1]), /78[.,]54/);
});

// ---------------------------------------------------------------- inceleme
test('OVERKILL ve HIJYEN yaylı odayı, yüzeylerini ve yuvarlak engeli bozmaz: duvar sayısı ve hesap alanı aynı kalır', async () => {
  const S = sahne(), T = Math.tan(Math.PI / 8);
  S.add({ type: 'CIRCLE', layer: '0', colorIndex: 256, center: { x: 2, y: 2, z: 0 }, radius: 5 });
  S.ed.run('ODA'); S.ed.tool.onPoint([2, 2]); await tick(); await tick(); S.ed.sel.clear(); await S.run('ODAYUZEY');
  S.add(pl([[3, 2, T], [2, 3, T], [1, 2, T], [2, 1, T]], true, { layer: 'E-AYD-ODA', _roomob: { h: 1 } }));
  const say = () => [S.rooms().length, S.rooms()[0]?.ring.length, S.rooms()[0]?.obstacles.length, S.all().filter((e) => e._calcsurf).map((e) => e.vertices.length).join()], was = say();
  assert.equal(was[2], 1);
  S.ed.sel.clear(); S.go('-OVERKILL', 'ALL', '', ''); assert.deepEqual(say(), was);
  S.ed.sel.clear(); S.ed.run('-HIJYEN'); assert.deepEqual(say(), was);
});

test('OVERKILL üst üste kopyalanan odayı yüzeyleriyle siler; kalan yüzey silinen odaya bağlı kalmaz', async () => {
  const S = sahne(), id = S.oda({ n: 'A', H: 3 }); await S.run('ODAYUZEY');
  const ids = [...S.doc.items.keys()], uid = S.E(id).uid;
  const out = S.doc.transformIds('kopya', ids, [1, 0, 0, 1, 0, 0], true), own = out.find((i) => S.E(i)._calcsurf);
  S.doc.modifyIds('ad', [own], (e) => { e._calcsurf = { ...e._calcsurf, n: 'Elle' }; }); // kopyadaki elle değişmiş yüzey kalır
  S.ed.sel.clear(); S.go('-OVERKILL', 'ALL', '', '');
  assert.equal(S.rooms().length, 1); assert.equal(S.doc.items.size, 8);
  assert.ok(S.all().filter((e) => e._calcsurf).every((e) => e._calcsurf.rm === uid));
  S.doc.undo(); assert.equal(S.doc.items.size, 14);
  const l = ids.map((key) => ({ key, e: S.E(key) })); // kimliği de aynı kopya (onarılmamış dosya) döngüye girmez
  assert.equal(overkillEntities([...l, ...l.map((q) => ({ key: 'k' + q.key, e: structuredClone(q.e) }))]).del.length, 7);
});

test('aynalanan duvar hesap yüzeyi yine odanın içine bakar; oda, yüzey ve tarama birlikte kopyalanınca tarama kopya odaya bağlanır', async () => {
  const S = sahne(), id = S.oda({ n: 'A', H: 3 }); await S.run('ODAYUZEY');
  S.add({ type: 'HATCH', layer: '0', colorIndex: 1, patternName: 'SOLID', solidFill: 1, associativity: 1, _hassoc: { b: [S.E(id).uid] }, boundaryPaths: [{ boundaryPathTypeFlag: 2, isClosed: true, hasBulge: false, vertices: BOX.map(([x, y]) => ({ x, y })) }] });
  const ids = [...S.doc.items.keys()], f = (l) => l.map((i) => S.E(i)).filter((e) => e._calcsurf?.o === 'v').map((e) => e._calcsurf.f ?? 1);
  const out = S.doc.transformIds('ayna', ids, [-1, 0, 0, 1, 30, 0], true);
  assert.deepEqual([f(ids), f(out)], [[-1, -1, -1, -1], [1, 1, 1, 1]]);
  const E2 = out.map((i) => S.E(i)); assert.deepEqual(E2.find((e) => e.type === 'HATCH')._hassoc.b, [E2.find((e) => e._room).uid]);
  S.doc.transformIds('ayna', out, [-1, 0, 0, 1, 30, 0]); assert.deepEqual(f(out), [-1, -1, -1, -1]);
});

test('açılmış paftadaki öznitelik katmanı boş sayılmaz', () => {
  const { doc } = sahne(); withSheet(doc); doc.addLayer('OZN');
  doc.paperDoc(doc.layouts[0]).addEntities('x', [{ ...ins('B', 5, 0), attribs: [{ type: 'ATTRIB', layer: 'OZN', tag: 'A', text: 'x', startPoint: { x: 0, y: 0 } }] }]);
  assert.ok(usedLayerNames(doc, countByLayer(doc)).has('OZN'));
});
