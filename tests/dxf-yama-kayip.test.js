// Kaynak yamasında sessiz kayıplar: 1005 = 0 taşıyan XDATA, LIMITS, geçerli yazı stili Standard, siyah katman, sayısal katman adı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import * as PW from '../src/dxf/patchwriter.js';
import { CadDocument } from '../src/document.js';
import { noteCurrent } from '../src/props/current.js';
import { captureState, saveState, getState, exportLas, parseLas } from '../src/layerstates.js';
import { audit } from './fixtures/uyum3.mjs';

const env = await createEnv();
const open = (t) => openDocument(env, 'k.dxf', new TextEncoder().encode(t)).doc;
const P = (x, y) => ({ x, y, z: 0 });
const line = (y = 0, o = {}) => ({ type: 'LINE', layer: '0', colorIndex: 256, startPoint: P(0, y), endPoint: P(10, y), ...o });
const base = (f) => { const d = new CadDocument(); d.addEntities('x', [line(), line(5)]); f?.(d); return writeDxf2004(d); };
const save = (d, mode = 'patch') => { const t = writeDxf2004(d); assert.equal(PW.lastPatchReport.mode, mode); assert.deepEqual(audit(t), []); return t; };
const full = (d) => writeDxf2004(d, { version: 'AC1032', patch: false });
/** Değişen satırlar [eski, yeni]; VOLTCAD_UID kaydı (dosya sonunda) değişiklikte zaten yenilenir */
const diff = (a, b) => { const B = b.split(/\r?\n/); return a.slice(0, a.lastIndexOf('XRECORD')).trimEnd().split(/\r?\n/).flatMap((x, i) => (x !== B[i] ? [[x, B[i]]] : [])); };

test('1005 = 0 taşıyan yabancı XDATA nesne düzenlenince kaybolmaz; silinen hedefe başvuru 0 olur', () => {
  let t = base(); const h = [...t.matchAll(/\nLINE\r\n  5\r\n([0-9A-F]+)/g)].map((m) => m[1]);
  const j = t.indexOf('\r\n  0\r\n', t.search(/\nLINE\r\n/) + 5);
  t = t.slice(0, j) + `\r\n1001\r\nACAD\r\n1000\r\nKeepMe\r\n1005\r\n${h[1]}\r\n1040\r\n2.5` + t.slice(j);
  const d = open(t), [a, b] = [...d.items.values()];
  d.deleteIds('x', [b.id]);
  const t1 = save(d); assert.match(t1, /KeepMe\r\n1005\r\n0\r\n1040\r\n2\.5/);
  for (const w of [save, full]) {
    const e = open(t1), it = [...e.items.values()][0];
    e.commit('m', [{ id: it.id, before: it.e, after: { ...it.e, endPoint: P(20, 0) } }]);
    assert.match(w(e), /KeepMe\r\n1005\r\n0\r\n1040\r\n2\.5/);
  }
  // düzenlenen ve hedefi silinen nesne aynı kayıtta
  const e = open(t), [a2, b2] = [...e.items.values()]; e.deleteIds('x', [b2.id]);
  e.commit('m', [{ id: a2.id, before: a2.e, after: { ...a2.e, endPoint: P(20, 0) } }]);
  assert.match(save(e), /KeepMe\r\n1005\r\n0\r\n1040/); assert.ok(a);
});

test('LIMITS: model ve pafta sınırı yamayla yazılır, başka bayt değişmez', () => {
  const src = base((d) => { d.header.LIMMIN = { x: 0, y: 0 }; d.header.LIMMAX = { x: 420, y: 297 }; d.layouts = [1, 2].map((n) => ({ name: 'P' + n, tab: n, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line()], viewports: [] })); });
  assert.equal(save(open(src)), src);
  const m = open(src); m.header.LIMMAX = { x: 800, y: 500 };
  const tm = save(m), M = open(tm); assert.deepEqual([M.header.LIMMAX.x, M.header.LIMMAX.y], [800, 500]);
  assert.deepEqual([M.layouts[0].max.x, M.layouts[1].max.x], [420, 420]);
  for (const k of [0, 1]) {
    const p = open(src); p.layouts[k].min = { x: -5, y: 0 }; p.layouts[k].max = { x: 800, y: 600 };
    const t = save(p), N = open(t);
    assert.deepEqual([N.layouts[k].min.x, N.layouts[k].max.x, N.layouts[k].max.y], [-5, 800, 600]);
    assert.deepEqual([N.layouts[1 - k].max.x, N.header.LIMMAX.x], [420, 420]);
    const ch = diff(src, t); assert.ok(ch.every(([, b]) => /^(-5\.0|800\.0|600\.0)$/.test(b)), JSON.stringify(ch));
    assert.equal(ch.length, k === 0 ? 6 : 3); // etkin paftada başlıktaki $PLIMMIN / $PLIMMAX de
  }
});

const PAGES = (d) => { d.header.LIMMIN = { x: 0, y: 0 }; d.header.LIMMAX = { x: 420, y: 297 }; d.layouts = [1, 2].map((n) => ({ name: 'P' + n, tab: n, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [line()], viewports: [] })); };
const plim = (t) => /\$PLIMMAX\r?\n\s*10\r?\n([^\r\n]*)/.exec(t)?.[1];

test('LIMITS: yeniden adlandırılan, adları değiş tokuş edilen ve silinen etkin paftanın yerine geçen paftada da yazılır', () => {
  const src = base(PAGES), read = (t) => open(t).layouts.map((l) => [l.name, l.max.x]);
  let d = open(src); d.layouts[1].name = 'YENI'; d.layouts[1].max = { x: 800, y: 600 }; assert.deepEqual(read(save(d)), [['P1', 420], ['YENI', 800]]);
  d = open(src); d.layouts[0].name = 'P2'; d.layouts[1].name = 'P1'; d.layouts[1].max = { x: 800, y: 600 }; assert.deepEqual(read(save(d)), [['P2', 420], ['P1', 800]]);
  d = open(src); d.layouts[1].name = 'YENI'; assert.deepEqual(read(save(d)), [['P1', 420], ['YENI', 420]]);
  const wide = base((x) => { PAGES(x); x.layouts[1].max = { x: 800, y: 600 }; });
  assert.equal(plim(wide), '420.0');
  d = open(wide); d.layouts.shift(); const t = save(d); assert.deepEqual(read(t), [['P2', 800]]); assert.equal(plim(t), '800.0');
});

test('LIMITS: kaynakta sınır grupları ya da başlık değişkeni yoksa eklenir; değişiklik yoksa dosya aynen kalır', () => {
  const src = base(PAGES).replace(/(100\r\nAcDbLayout\r\n[^]*?) 10\r\n[^\r]*\r\n 20\r\n[^\r]*\r\n 11\r\n[^\r]*\r\n 21\r\n[^\r]*\r\n/g, '$1').replace(/  9\r\n\$P?LIMM(IN|AX)\r\n 10\r\n[^\r]*\r\n 20\r\n[^\r]*\r\n/g, '');
  assert.equal(save(open(src)), src);
  const d = open(src); d.header.LIMMIN = { x: 0, y: 0 }; d.header.LIMMAX = { x: 4512345.678, y: 5e6 };
  for (const L of d.layouts) { L.min = { x: 0, y: 0 }; L.max = { x: 800, y: 600 }; }
  d.layouts[1].name = 'YENI';
  const n = open(save(d)); assert.deepEqual([n.header.LIMMAX.x, n.header.LIMMAX.y], [4512345.678, 5e6]);
  assert.deepEqual(n.layouts.map((l) => [l.name, l.max.x, l.max.y]), [['P1', 800, 600], ['YENI', 800, 600]]);
});

test('geçerli yazı stili Standard\'a çevrilince yamada ve tam yazımda kalıcıdır; değişmeyen başlık aynen kalır', () => {
  const label = (d) => d.textStyles.set('LABEL', { name: 'Label', font: 'romans.shx', bigFont: '', widthFactor: 1, obliqueAngle: 0, fixedHeight: 0 });
  const mk = (cur) => base((d) => { label(d); d.header.TEXTSTYLE = cur; });
  const cur = (t) => /\$TEXTSTYLE\r?\n\s*7\r?\n([^\r\n]*)/.exec(t)[1];
  assert.equal(cur(mk('Label')), 'Label');
  const src = mk('Label'); assert.equal(save(open(src)), src);
  for (const [a, b] of [['Label', 'Standard'], ['Standard', 'Label']]) {
    const d = open(mk(a)); d.header.TEXTSTYLE = b;
    assert.equal(cur(save(d)), b); assert.equal(cur(full(d)), b);
  }
  // geçerli stil silinirse başlık Standard'a döner, kayıt dosyadan çıkar
  const d = open(src); d.textStyles.delete('LABEL'); const t = save(d);
  assert.equal(cur(t), 'Standard'); assert.ok(!/STYLE[^]*?\n  2\r\nLabel\r\n/.test(t.slice(t.indexOf('AcDbTextStyleTableRecord'), t.indexOf('AcDbTextStyleTableRecord') + 3000)));
  // kaynağın tablosunda hiç olmayan ad: değişiklik yoksa dokunulmaz
  const odd = src.replace(/(\$TEXTSTYLE\r\n  7\r\n)Label/, '$1Yok'); assert.equal(save(open(odd)), odd);
});

test('gerçek siyah katman rengi (0,0,0) siyah kalır; ACI 7 beyaz okunur', () => {
  const src = base((d) => { d.addLayer('S', '#ff0000'); d.addEntities('x', [line(9, { layer: 'S' })]); });
  const set = (c) => { const d = open(src), L = d.layers.get('S'); L.color = c; delete L.aci; return d; };
  for (const w of [save, full]) {
    const t = w(set('#000000')), L = open(t).layers.get('S');
    assert.equal(L.color, '#000000'); assert.match(t, /\n 62\r\n7\r\n420\r\n0\r\n/);
    assert.equal(open(w(set('#ffffff'))).layers.get('S').color, '#ffffff');
  }
  const t = save(set('#000000')); assert.equal(save(open(t)), t);
  const d = open(t); d.layers.get('S').color = '#00ff00'; assert.equal(open(save(d)).layers.get('S').color, '#00ff00');
});

test('sayısal katman adı: "01" yerine "1" geçerli yapılınca başlığa yazılır', () => {
  const src = base((d) => { for (const n of ['01', '1', '1.0']) d.addLayer(n, '#ff0000'); d.addEntities('x', [line(9, { layer: '01' })]); d.header.CLAYER = '01'; });
  const cur = (t) => /\$CLAYER\r?\n\s*8\r?\n([^\r\n]*)/.exec(t)[1];
  assert.equal(save(open(src)), src);
  for (const n of ['1', '1.0', '0']) { const d = open(src); noteCurrent(d, 'layer', n); assert.equal(cur(save(d)), n); }
});

test('katman durumunda siyah katman rengi DXF ve .las gidiş dönüşünde siyah kalır; beyaz beyaz kalır', () => {
  const src = base((d) => { d.addLayer('S', '#ff0000'); d.addLayer('W', '#ffffff'); });
  for (const w of [save, full]) {
    const d = open(src); d.layers.get('S').color = '#000000'; // eskimiş indeks ipucu (aci) kalır
    const st = saveState(d, captureState(d, 'D1')) || getState(d, 'D1'), col = (s, n) => s.layers.find((l) => l.name === n).color;
    const n = getState(open(w(d)), 'D1');
    assert.deepEqual([col(n, 'S'), col(n, 'W')], ['#000000', '#ffffff']);
    const las = parseLas(exportLas([st]))[0]; assert.deepEqual([col(las, 'S'), col(las, 'W')], ['#000000', '#ffffff']);
  }
});
