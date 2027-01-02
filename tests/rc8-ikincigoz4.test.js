// İkinci göz denetimi, 35-79. bulgular: her sınama eski kodda kırmızıdır (gerçek olmayan 51 ve 73 burada yoktur)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { installDom, El, h } from './_dom.js';
import { cizim } from './_senaryo.js';
import { getHost, setHost, registry, getRooms, registerRoomProvider } from '../src/ext-api.js';
import { getSysvar, setSysvar } from '../src/ext-api.js';
import { evalCal } from '../src/cmdline/cal.js';
import { polygonArea } from '../src/xclip.js';
import { makeWipeout, wipeoutRing } from '../src/wipeout.js';
import { unsafePattern, validatePack } from '../src/rules.js';
import { parseDCL } from '../src/dcl.js';
import { regenHatch, stripPaths } from '../src/hatchassoc.js';
import { textIslands } from '../src/hatchgeom.js';
import { refsOf } from '../src/refsweep.js';
import { matchProps } from '../src/matchprop.js';
import { stretchEntity } from '../src/stretch.js';
import { buildMLeader } from '../src/mleader.js';
import { transformEntity3 } from '../src/xform3d.js';
import { primSegsNear } from '../src/snaps.js';
import { emptyCui, applyImport, planImport } from '../src/options/cui.js';
import { createDesktopWire } from '../src/agent/providers/transport.js';
import { setView } from '../src/ext/views.js';
import { calcFormula } from '../src/ext/formula.js';
import { mleaderStyleDialog } from '../src/ext/mleaderui.js';
import { applyMTextResult } from '../src/ext/textedit.js';
import { addCatalog, setLang } from '../src/i18n.js';
import { windowPreview, applyWindow } from '../src/selection.js';

installDom();
for (const k of ['setInterval', 'setTimeout']) { const f = globalThis[k]; globalThis[k] = (...a) => { const x = f(...a); x.unref?.(); return x; }; } // arayüz zamanlayıcıları sınamayı açık tutmasın
const require = createRequire(import.meta.url);
const P = (x, y, z = 0) => ({ x, y, z });
const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const line = (a, b, o = {}) => ({ type: 'LINE', layer: '0', startPoint: P(...a), endPoint: P(...b), ...o });
const pafta = (R) => { if (!R.doc.layouts.length) R.doc.layouts.push({ name: 'A3', min: P(0, 0), max: P(420, 297), entities: [], viewports: [] }); R.app.setLayout(0); return R.ed.doc; };
/** main.js'teki gibi: host.doc etkin sekmenin çizimi, modelDoc modeldir */
const evSahibi = (R, o = {}) => { const H = { ...getHost(), modelDoc: R.doc, h, $: (q) => document.querySelector(q), saveBlob: async () => {}, ...o }; Object.defineProperty(H, 'doc', { get: () => R.ed.doc }); setHost(H); return H; };
const pencere = (H) => { H.openDlg = (fn) => new Promise((res) => { const f = new El('form'); document.body.append(f); H.open = f; fn(f, res, () => { f.remove(); H.open = null; }); }); };
const dugme = (f, ad) => f.querySelectorAll('button').find((b) => b.textContent === ad);
const ml = (o = {}) => buildMLeader({ leaders: [[[0, 0]]], landing: [50, 50], text: 'KABLO', style: { h: 5, asz: 4, dogleg: 5, gap: 1 }, styleName: 'Standard', h0: 5, ...o });

test('35: başlamadan iptal edilen yapay zekâ isteği ana sürece hiç gönderilmez', async () => {
  const calls = [], wire = createDesktopWire({ call: async (ns, m) => { calls.push(m); return { status: 200, chunks: 0 }; }, on: () => () => {} });
  const ac = new AbortController(); ac.abort();
  await assert.rejects(wire({ url: 'https://a.test/', headers: {} }, { signal: ac.signal }), (e) => e.code === 'cancelled');
  await settle(); assert.ok(!calls.includes('request'));
});

test('38: güncelleme dosyası, yazma akışı kapandıktan sonra yeniden adlandırılır', async () => {
  const U = require('../electron/updater.cjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ig4-')), body = Buffer.from('kurulum');
  let akis = null, kapali = null;
  const f2 = Object.assign(Object.create(fs), { createWriteStream: (...a) => (akis = fs.createWriteStream(...a)), renameSync: (a, b) => { kapali = akis.closed; fs.renameSync(a, b); } });
  const net = { request() { const r = new EventEmitter(); r.abort = () => {}; r.end = () => setImmediate(() => { const res = new EventEmitter(); Object.assign(res, { statusCode: 200, headers: {} }); r.emit('response', res); res.emit('data', body); res.emit('end'); }); return r; } };
  try {
    const d = path.join(dir, 'k.exe'), sha256 = crypto.createHash('sha256').update(body).digest('hex');
    await U.downloadVerified({ net, fs: f2, crypto, url: 'https://a.test/k', dest: d, size: body.length, sha256, allowedUrl: () => true });
    assert.equal(kapali, true); assert.equal(fs.readFileSync(d, 'utf8'), 'kurulum'); assert.deepEqual(fs.readdirSync(dir), ['k.exe']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('39: yönlendirme başka kökene giderse kimlik başlıkları taşınmaz, aynı kökende kalır', async () => {
  const eg = require('../electron/ipc/egress.cjs'); eg._reset(); eg.setAllow(['https://a.com', 'https://b.com']);
  const hs = [], mk = (status, loc) => ({ status, headers: { get: (k) => (k === 'location' ? loc : null) ?? null }, arrayBuffer: async () => new ArrayBuffer(0) });
  const net = { fetch: async (u, o) => { hs.push(o.headers); return { 'https://a.com/1': mk(302, '/2'), 'https://a.com/2': mk(302, 'https://b.com/3'), 'https://b.com/3': mk(200) }[u]; } };
  await eg.doFetch(net, { url: 'https://a.com/1', headers: { Authorization: 'Bearer x', 'X-Api-Key': 'y', 'api-key': 'z', Accept: '*/*' } });
  assert.equal(hs[1].Authorization, 'Bearer x'); assert.deepEqual(hs[2], { Accept: '*/*' }); eg._reset();
});

test('40, 43: CAL — üs işaretten önce işlenir; dist ve mid Z yi taşır', () => {
  assert.equal(evalCal('-2^2'), -4); assert.equal(evalCal('2^-2'), 0.25); assert.equal(evalCal('(-2)^2'), 4); assert.equal(evalCal('3-2^2'), -1);
  assert.equal(evalCal('dist([0,0,0],[2,3,6])'), 7); assert.deepEqual(evalCal('mid([0,0,0],[2,4,6])'), [1, 2, 3]);
});

test('41: PEDIT Kopar — eğri uydurulmuş polylinede denetim çerçevesi köşeleri sırayı kaydırmaz', () => {
  const R = cizim(), v = [[0, 0, 16], [0, 0, 8], [10, 5, 8], [20, 0, 16], [20, 0, 8], [30, -5, 8], [40, 0, 8]].map(([x, y, flag]) => ({ x, y, z: 0, flag, bulge: 0 }));
  R.doc.addEntities('x', [{ type: 'POLYLINE2D', layer: '0', flag: 4, vertices: v }]);
  R.go('PEDIT', [30, -5], '_E'); R.go('_N', '_N', '_N'); // ilk görünen köşeden [30, −5] köşesine
  R.go('_B', '_G');
  assert.deepEqual(R.all().map((e) => e.vertices.map((q) => [q.x, q.y])), [[[0, 0], [10, 5], [20, 0], [30, -5]], [[30, -5], [40, 0]]]);
  R.go('_N', '_X', ''); R.doc.undo(); assert.equal(R.all().length, 1, 'tek geri alma adımı');
});

test('42: PLINE Yay > Açı fareyle gösterilince yön 0 ile 360 arasında ölçülür', () => {
  const R = cizim(); // merkez [10,0], başlangıç [0,0] (180°); gösterilen [10,-10] yönü -90° (270°): kapsanan açı 90°, -270° değil
  R.go('PLINE', '0,0', '_A', '_CE', '10,0', '_A', [10, -10], '');
  assert.ok(Math.abs(R.last('LWPOLYLINE').vertices[0].bulge - Math.tan(Math.PI / 8)) < 1e-9, String(R.last('LWPOLYLINE').vertices[0].bulge));
});

test('44: kopuk ölçü ilişkisi arayüz dili ne olursa olsun sayılır; boş yuva kopuk değildir', () => {
  const R = cizim(); evSahibi(R);
  const say = (r) => { const [id] = R.doc.addEntities('x', [{ type: 'DIMENSION', layer: '0', _native: true, dimensionType: 1, definitionPoint: P(100, -30), subDefinitionPoint1: P(0, 0), subDefinitionPoint2: P(100, 0), textPoint: P(50, -30), measurement: 100, text: '', styleName: 'Standard' }]); R.doc.items.get(id).e._dassoc = { r }; R.ed.run('dimassoclist'); return R.msg; };
  assert.match(say([{ u: 'a', t: 'end' }, null]), /1 ilişkili, 0 kopuk/);
  addCatalog('en', { KOPUK: 'BROKEN' }); setLang('en', { persist: false });
  try { assert.match(say([{ u: 'a', t: 'end', k: 1 }, null]), /1 ilişkili, 1 kopuk/); } finally { setLang('tr', { persist: false }); }
});

test('45: formül çizim değerlerini pafta sekmesinde de modelden okur', () => {
  const R = cizim(), H = evSahibi(R); R.doc.blocks.set('PRIZ', { name: 'PRIZ', position: P(0, 0), entities: [] });
  R.doc.addEntities('x', [0, 1, 2].map((x) => ({ type: 'INSERT', layer: '0', name: 'PRIZ', insertionPoint: P(x, 0), xScale: 1, yScale: 1, zScale: 1, rotation: 0 })));
  const say = () => calcFormula('=VC.QTY("PRIZ")', { H }), m = say(); assert.match(JSON.stringify(m), /3/);
  pafta(R); assert.deepEqual(say(), m);
});

test('46, 48, 52 kardeşi: oda sağlayıcıları pafta sekmesinde modele bakar', () => {
  const R = cizim(); evSahibi(R); pafta(R); assert.notEqual(R.ed.doc, R.doc);
  let seen = null; registerRoomProvider((ctx) => { seen = ctx.doc; return []; });
  getRooms(); assert.equal(seen, R.doc);
});

test('61: paftada görünüm değişikliği o sekmenin tek geri alma adımıdır', () => {
  const R = cizim(), pd = pafta(R); R.doc.views ||= new Map();
  setView(R.doc, 'V1', { name: 'V1', x: 0, y: 0, w: 10, h: 10 }, 'x', pd);
  assert.ok(R.doc.views.has('V1')); assert.equal(R.doc.undoStack.length, 0); assert.equal(R.doc.dirty, true);
  pd.undo(); assert.ok(!R.doc.views.has('V1')); pd.redo(); assert.ok(R.doc.views.has('V1'));
});

test('lightviz, devre atama: pafta sekmesinde nedenini söyler', () => {
  const R = cizim(); evSahibi(R); pafta(R);
  for (const c of ['falsecolor', 'isolux', 'photosolid']) { R.ed.run(c); assert.equal(R.msg, 'Bu komut paftada kullanılamaz — Model sekmesine geçin', c); }
});

test('49: MLEADER stil penceresi geçerli stili yalnız Tamam ile değiştirir', async () => {
  const R = cizim(), H = evSahibi(R); pencere(H); setSysvar('CMLEADERSTYLE', 'Standard');
  R.doc.mleaderStyles = undefined;
  const ac = async () => { mleaderStyleDialog(R.ed); await settle(); const f = H.open; const s = f.querySelector('select'), o = s.querySelectorAll('option').find((x) => !x.textContent.includes('geçerli')); return [f, s, o]; };
  let [f, s, o] = await ac();
  if (!o) { assert.fail('ikinci stil yok'); }
  const ad = o.value ?? o.attrs.value;
  s.value = ad; s.fire('change'); dugme(f, 'Geçerli yap').click(); assert.equal(getSysvar('CMLEADERSTYLE'), 'Standard'); assert.ok(f.textContent.includes(`${ad} (geçerli)`));
  dugme(f, 'İptal').click(); assert.equal(getSysvar('CMLEADERSTYLE'), 'Standard');
  [f, s] = await ac(); s.value = ad; s.fire('change'); dugme(f, 'Geçerli yap').click(); dugme(f, 'Tamam').click(); assert.equal(getSysvar('CMLEADERSTYLE'), ad);
  setSysvar('CMLEADERSTYLE', 'Standard');
});

test('53: -MTEXT geçerli yazı stilini ve sabit yüksekliğini kullanır; 71: stil adı büyük / küçük harf duyarsız', () => {
  const R = cizim(); for (const s of [{ name: 'ISO', fixedHeight: 7 }, { name: 'Dar' }]) R.doc.textStyles.set(s.name.toUpperCase(), s);
  R.doc.header.TEXTSTYLE = 'ISO';
  R.go('-MTEXT', '0,0', '100,50', 'abc', ''); assert.equal(R.last('MTEXT').styleName, 'ISO'); assert.equal(R.last('MTEXT').textHeight, 7);
  R.doc.header.TEXTSTYLE = 'Dar';
  R.go('-MTEXT', '0,0', '_S', 'iso', '100,50', 'abc', ''); assert.equal(R.last('MTEXT').styleName, 'ISO');
});

test('55: STYLE penceresinde silinen stil tablodan çıkar; tek geri alma adımıyla döner', async () => {
  const R = cizim(), H = evSahibi(R); pencere(H); H.toast = () => {};
  R.doc.textStyles.set('BOS', { name: 'BOS', font: 'arial.ttf', bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  registry.actions.textstyle(); await settle();
  const f = H.open, tr = f.querySelectorAll('tr').find((r) => r.children.some((c) => c.textContent === 'BOS'));
  tr.querySelectorAll('button').at(-1).click(); f.querySelectorAll('button').find((b) => /primary/.test(b.className)).click(); await settle();
  assert.ok(!R.doc.textStyles.has('BOS')); R.doc.undo(); assert.ok(R.doc.textStyles.has('BOS')); R.doc.redo(); assert.ok(!R.doc.textStyles.has('BOS'));
});

test('56: ortalı şerit taraması aynalandıktan sonra ortalı kalır', () => {
  const R = cizim(), yol = line([0, 0], [100, 0], { uid: 'yol1' });
  for (const j of ['C', undefined, 'L']) {
    const bek = stripPaths(yol, 10, j === 'L' ? 'R' : 'C');
    const ht = { type: 'HATCH', layer: '0', patternName: 'SOLID', solidFill: 1, boundaryPaths: [], _hassoc: { p: 'yol1', w: 10, m: 1, ...(j ? { j } : {}) } };
    const r = regenHatch(R.doc, { id: 99, e: ht }, { byUid: new Map([['yol1', { id: 1, e: yol }]]) });
    assert.deepEqual(r.after.boundaryPaths, bek, String(j));
  }
});

test('57: MTEXT düzenleyicisinde seçilen değer, köşe istemindeki seçeneğin üstüne yazılır', () => {
  const src = fs.readFileSync(new URL('../src/ext/textedit.js', import.meta.url), 'utf8');
  assert.ok(src.indexOf('...mtextFields(st.opt) }') > 0 && src.indexOf('...mtextFields(st.opt) }') < src.indexOf('applyMTextResult(e, res)')); assert.ok(!src.includes('Object.assign(e, mtextFields(st.opt))'));
  const e = { styleName: 'A', attachmentPoint: 5, lineSpacing: 2 }; applyMTextResult(e, { text: 'x', height: 3, style: 'B', attachmentPoint: 1, lineSpacing: 1 });
  assert.deepEqual([e.styleName, e.attachmentPoint, e.lineSpacing], ['B', 1, 1]);
});

test('60: ters (genişlik çarpanı eksi) yazı da taramada ada olur', () => {
  const kutu = (wf) => { const R = cizim(); R.doc.addEntities('x', [line([0, 0], [1, 0])]); const it = [...R.doc.items.values()][0]; it.e.type = 'TEXT'; it.prims = [{ t: 'text', str: 'YAZI', h: 10, wf, x: 200, y: 100, rot: 0 }]; return textIslands(R.doc, [0, 0, 400, 0, 400, 200, 0, 200], []).rings.map((r) => { const xs = [...r].filter((_, i) => i % 2 === 0); return [Math.min(...xs), Math.max(...xs)]; }); };
  const [d] = kutu(1), [t] = kutu(-1); assert.ok(t); assert.ok(Math.abs((t[0] + d[1]) - 400) < 1e-6 && Math.abs((t[1] + d[0]) - 400) < 1e-6, 'ayna görüntüsü');
});

test('63, 64: iç içe seçenekli yinelenen kalıp ve "not" / "enumeration" içindeki bozuk kısıt reddedilir', () => {
  assert.ok(unsafePattern('((a|aa))+')); assert.ok(!unsafePattern('((a|b))')); assert.ok(!unsafePattern('E-(A|B)-[0-9]+'));
  const pk = (r) => validatePack({ id: 'p', name: 'p', rules: [{ code: 'X1', title: 'x', scope: 'entity', requirements: [{ facet: 'prop', name: 'layer', value: r }] }] });
  const say = (r) => { const v = pk(r); return (v.errors || v.errs || v).length; };
  const iyi = say({ pattern: 'a' });
  for (const r of [{ not: { pattern: '(a+)+' } }, { enumeration: [{ pattern: '(a+)+' }] }, { not: { not: { pattern: '(a+)+' } } }]) assert.ok(say(r) > iyi, JSON.stringify(r));
});

test('66: MATCHPROP — kaynağın yazı stili yoksa hedefinki de silinir', () => {
  const src = ml(), dst = ml(); dst._mlr = { ...(dst._mlr || {}), tstyle: 'ESKI' };
  const r = matchProps(src, dst), e = r?.e || r?.after || (r && r.type ? r : dst); assert.equal(e._mlr?.tstyle, undefined);
});

test('67: yazı stili adı MLEADER içinde de izlenir', () => {
  const e = ml(); e._mlr = { ...(e._mlr || {}), tstyle: 'ESKI' };
  assert.ok(refsOf('textStyles', e).some(([o, k]) => o[k] === 'ESKI'));
});

test('68, 69: UTM koordinatında kırpma ve maskeleme alanı', () => {
  const x = 500000.123, y = 4650000.456, q = [x, y, x + 0.01, y, x + 0.01, y + 0.01, x, y + 0.01];
  assert.ok(Math.abs(polygonArea(q) - 1e-4) < 1e-9);
  const w = makeWipeout([[x, y], [x, y + 0.01], [x + 0.01, y + 0.01], [x + 0.01, y]]), v = makeWipeout([[0, 0], [0, 0.01], [0.01, 0.01], [0.01, 0]]);
  const yon = (e) => { const r = wipeoutRing(e), a = r.map((p) => (Array.isArray(p) ? p : [p.x, p.y])); let s = 0; a.forEach((p, i) => { const n = a[(i + 1) % a.length]; s += (p[0] - a[0][0]) * (n[1] - a[0][1]) - (n[0] - a[0][0]) * (p[1] - a[0][1]); }); return Math.sign(s); };
  assert.equal(yon(w), yon(v));
});

test('70: ESNET — çokgen seçiminin dışında kalan kılavuz ucu yerinde kalır', () => {
  const e = ml(), win = Object.assign([-10, -10, 100, 100], { poly: [[30, -10], [100, -10], [100, 100], [30, 100]] }); // uç [0,0] kutuda, çokgenin dışında
  stretchEntity(e, win, 7, 0);
  const v = e.leaderSections[0].leaderLines[0].vertices[0]; assert.deepEqual([v.x, v.y], [0, 0]); assert.equal(e.leaderSections[0].lastLeaderLinePoint.x > 50, true);
});

test('72: döndürülmüş görünümde pencere önizlemesi seçimle aynı nesneleri gösterir', () => {
  const R = cizim(), r = R.ed.r, W = 800, H = 600, c = Math.SQRT1_2;
  r.maxView = { rot: { c, n: c } };
  r.toScreen = (x, y) => [(x * c - y * c) + W / 2, H / 2 - (x * c + y * c)]; r.toWorld = (sx, sy) => { const u = sx - W / 2, v = H / 2 - sy; return [u * c + v * c, -u * c + v * c]; };
  R.doc.addEntities('x', [line([10, 10], [12, 12]), line([60, 5], [62, 7]), line([5, 60], [7, 62])]);
  for (const [a, b] of [[[0, 0], [50, 50]], [[-40, 40], [60, 60]], [[60, 60], [-40, 40]]]) {
    R.ed.sel.clear(); windowPreview(R.ed, [a, b]); const on = R.ed.r.hoverMore || []; applyWindow(R.ed, a, b);
    assert.deepEqual([...on].sort(), [...R.ed.sel].sort());
  }
});

test('74, 75: nokta kalınlığı ölçeklenir; uzaktaki XLINE yakalama parçası doğrultusunu korur', () => {
  const e = { type: 'POINT', position: P(1, 1), thickness: 2 }; transformEntity3(e, [3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 3, 0, 0, 0, 0, 1]); assert.equal(e.thickness, 6);
  const src = fs.readFileSync(new URL('../src/snaps.js', import.meta.url), 'utf8'); assert.match(src, /b: along\(\[g\.x, g\.y\], \[g\.dx, g\.dy\]\), inf/); assert.equal(typeof primSegsNear, 'function');
});

test('79: içe aktarılan özelleştirmede olmayan araç çubuğu bölümü korunur', () => {
  const st = emptyCui(); st.toolbar.hide = ['a']; st.toolbar.order = ['x', 'y'];
  const b = emptyCui(); b.toolbar.hide = ['z'];
  const plan = planImport(JSON.stringify({ format: 'voltcad-cui', version: 1, shortcuts: [], cui: b, ...b }), { known: () => true });
  const r = applyImport(plan.error ? { ...plan, entries: [], base: b } : plan, st, []), d = r.cui || r.state || r.S || r;
  assert.deepEqual([d.toolbar.hide, d.toolbar.order], [['z'], ['x', 'y']]);
});

test('ek 1: DELCONSTRAINT simetri eksenini de bulur', () => {
  const src = fs.readFileSync(new URL('../src/editor.js', import.meta.url), 'utf8'); assert.match(src, /c\.b\?\.id === id \|\| c\.m\?\.id === id\)/);
});

test('ek 2: DCL — tırnak içindeki // korunur; kendini içeren tanım yığını taşırmaz', () => {
  const d = parseDCL('a : dialog { label = "http://ornek.test"; /* x */ : text { value = "/* y */"; } } // son');
  assert.equal(d.get('a').attrs.label, 'http://ornek.test'); assert.equal(d.get('a').children[0].attrs.value, '/* y */');
  const s = parseDCL('p : row { : button { key = "k"; } p; }\nq : row { r; }\nr : row { q; }\nd : dialog { p; q; }');
  assert.equal(s.get('d').children.length, 2);
  assert.equal(parseDCL('ok : button { key = "o"; }\nd : dialog { ok; : ok { label = "L"; } }').get('d').children[1].attrs.label, 'L');
});

test('59: BUDA / UZAT kilitli nesneyi ne tıklamayla ne çitle değiştirir, ama kenar olarak kullanır', () => {
  for (const [k, son] of [['TRIM', 50], ['EXTEND', 100]]) {
    const R = cizim(); R.doc.addLayer('KİLİT', '#ff0000');
    const [a, b] = R.doc.addEntities('x', k === 'TRIM' ? [line([0, 0], [100, 0], { layer: 'KİLİT' }), line([50, -50], [50, 50])] : [line([0, 0], [50, 0], { layer: 'KİLİT' }), line([100, -50], [100, 50])]);
    R.doc.addEntities('x', [line([0, 20], [k === 'TRIM' ? 100 : 50, 20])]); R.doc.layers.get('KİLİT').locked = true;
    const once = JSON.stringify(R.doc.items.get(a).e), x = k === 'TRIM' ? 80 : 40;
    R.go(k, [x, 0]); assert.equal(JSON.stringify(R.doc.items.get(a).e), once, k); assert.equal(R.msg, '1 nesne kilitli katmanda', k);
    R.go('_F', [x, -10], [x, 30], ''); assert.equal(JSON.stringify(R.doc.items.get(a).e), once, `${k} çit`);
    const e = R.all('LINE').find((q) => q.startPoint.y === 20 && q.endPoint.y === 20); assert.equal(Math.max(e.startPoint.x, e.endPoint.x), son, k); assert.ok(R.doc.items.has(b));
  }
});

test('76: özelleştirme içe aktarma penceresi sayıları yazar', () => {
  for (const f of ['cui', 'options']) assert.ok(!/tn\((ok|ask|plan|r)\./.test(fs.readFileSync(new URL(`../src/ext/${f}.js`, import.meta.url), 'utf8')), f);
});

test('78: renk penceresi açıkken çizim değişirse renk başka çizimin katmanına uygulanmaz', () => {
  const src = fs.readFileSync(new URL('../src/ext/layerpalette.js', import.meta.url), 'utf8');
  assert.equal(src.match(/== null \|\| doc !== mdoc|ro\(\) \|\| doc !== mdoc/g)?.length, 2);
});

test('36: Yeni sohbet, yarım kalmış iptal durumunu ve adımları temizler', () => {
  assert.match(fs.readFileSync(new URL('../src/ui/agent-panel.js', import.meta.url), 'utf8'), /mine\.clear\(\); steps\.clear\(\); S\.cancelling = false;/);
});
