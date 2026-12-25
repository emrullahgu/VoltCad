// Dosya uyumu, dördüncü bağımsız inceleme: R2007+ DXF'te yerel çoklu kılavuz yazısı; kaynak yamasında ölçü stilinin ok bloğu / yazı stili
// ve yeniden adlandırılan (dinamik) blok; çoklu kılavuz stilinin düzenlenmesi, eklenmesi, silinmesi;
// çizim sırası (öznitelik tanımı, tutamaç sırasına dönüş) ve blok taban noktasının kotu
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createEnv, openDocument, SAVERS } from './roundtrip/harness.js';
import { CadDocument } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { buildMLeader, importStyles, normalizeStyle, styleTable } from '../src/mleader.js';
import { renameInDrawing } from '../src/block/rename.js';
import { saveReport } from '../src/lossreport.js';
import { writeDxf } from '../src/dxfwriter.js';
import { DWG_DXF_OPTS } from '../src/dwg/pipeline.js';
import * as PW from '../src/dxf/patchwriter.js';
import { recsOf, textOf, typ, g, hOf, audit } from './fixtures/uyum3.mjs';
import { FX, openDxf } from './fixtures/u2-10a.mjs';
import { zengin, fark } from './fixtures/dosya-uyum.mjs';

const env = await createEnv();
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const open = (t) => quiet(() => openDocument(env, 'k.dxf', new TextEncoder().encode(t))).doc;
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const kaynak = zengin(fs.readFileSync(new URL('../samples/layout_test.dxf', import.meta.url), 'utf8')).txt;
const yama = (d) => { const t = save(d); assert.equal(PW.lastPatchReport.mode, 'patch', PW.lastPatchReport.reason); return t; };
const line = (x) => ({ type: 'LINE', layer: '0', startPoint: { x, y: 0, z: 0 }, endPoint: { x: x + 5, y: 5, z: 0 } });

test('yerel çoklu kılavuzun yazısı her DXF sürümünde kaydet → aç → kaydet turunda aynı kalır', () => {
  const T = ['ab', 'abc', 'Pano 12 A çıkışı ŞİĞ', 'satır\Pikinci', 'x'.repeat(400)];
  for (const version of ['AC1018', 'AC1021', 'AC1024', 'AC1027', 'AC1032']) {
    let d = new CadDocument();
    d.addEntities('k', T.map((text, i) => buildMLeader({ text, leaders: [[[0, i * 20]]], landing: [10, i * 20 + 5], h0: 2.5 })));
    for (let tur = 0; tur < 2; tur++) {
      d = open(save(d, tur ? {} : { version }));
      const m = [...d.items.values()].map((i) => i.e);
      assert.deepEqual(m.map((e) => e.type), T.map(() => 'MULTILEADER'), version);
      assert.deepEqual(m.map((e) => e.textContent), T, version);
    }
  }
});

test('kaynak yaması: ölçü stilinin ok bloğu ve yazı stili değişikliği yazılır, tutamaç boşa düşmez', () => {
  const A = 'EZDXF', hedef = (t, c) => { const R = recsOf(t), h = g(R.find((r) => typ(r) === 'DIMSTYLE' && g(r, 2) === A), c); return h == null ? null : g(R.find((r) => hOf(r) === h), 2); };
  assert.deepEqual([hedef(kaynak, 340), hedef(kaynak, 342)], ['OpenSansCondensed-Light', '_ARCHTICK']);
  for (const [fark1, kod, ad] of [
    [{ DIMBLK: '_DOT' }, 342, '_DOT'], [{ DIMLDRBLK: '_OPEN' }, 341, '_OPEN'], [{ DIMBLK1: '_DOT', DIMBLK2: '_OPEN', DIMSAH: 1 }, 344, '_OPEN'],
    [{ DIMBLK: '' }, 342, null], [{ DIMTXSTY: 'LiberationSans' }, 340, 'LiberationSans'], [{ DIMTXSTY: 'Standard' }, 340, 'Standard'],
  ]) {
    const d = open(kaynak); Object.assign(d._dimStyles.tbl[A], fark1);
    const t = yama(d), n = open(t)._dimStyles.tbl[A], what = JSON.stringify(fark1);
    assert.deepEqual(audit(t, audit(kaynak)), [], what);
    assert.equal(hedef(t, kod), ad, what);
    for (const [k, v] of Object.entries(fark1)) assert.equal(n[k] === 'Standard' ? '' : n[k], v === 'Standard' ? '' : v, what);
  }
  const d = open(kaynak); // ölçü stilinin kullandığı yazı stilinin adı değişir
  assert.ok(!renameInDrawing({ model: d }, 'textStyles', 'OpenSansCondensed-Light', 'ÖLÇÜ YAZISI').error);
  const t = yama(d);
  assert.deepEqual(audit(t, audit(kaynak)), []);
  assert.equal(open(t)._dimStyles.tbl[A].DIMTXSTY, 'ÖLÇÜ YAZISI');
});

test('kaynak yaması: adı değişen blok yerinde adlandırılır; nesne tutamaçları kalır, eski ad geri gelmez', () => {
  const R = (d, a, b) => assert.ok(!renameInDrawing({ model: d }, 'blocks', a, b).error);
  const adlar = (d) => [...d.blocks.keys()].filter((n) => /^(ETIKET|BOSTA_BLOK|YENİ|Etiket|G)$/.test(n)).sort();
  const ic = (d, n) => d.blocks.get(n).entities.map((e) => e.handle), k0 = open(kaynak), E = ic(k0, 'ETIKET'), B = ic(k0, 'BOSTA_BLOK');
  const islem = {
    'yeni ad': [(d) => R(d, 'ETIKET', 'YENİ'), { YENİ: E, BOSTA_BLOK: B }],
    'harf büyüklüğü': [(d) => R(d, 'ETIKET', 'Etiket'), { Etiket: E, BOSTA_BLOK: B }],
    takas: [(d) => { R(d, 'ETIKET', 'G'); R(d, 'BOSTA_BLOK', 'ETIKET'); R(d, 'G', 'BOSTA_BLOK'); }, { ETIKET: B, BOSTA_BLOK: E }],
    'eski ad yeni bloğa': [(d) => { R(d, 'ETIKET', 'YENİ'); d.blocks.set('ETIKET', { name: 'ETIKET', basePoint: { x: 0, y: 0, z: 0 }, entities: [line(900)] }); }, { ETIKET: null, YENİ: E, BOSTA_BLOK: B }],
  };
  for (const [ad, [f, bek]] of Object.entries(islem)) {
    const d = open(kaynak); f(d);
    const t = yama(d), n = open(t);
    assert.deepEqual(audit(t, audit(kaynak)), [], ad);
    assert.deepEqual(adlar(n), Object.keys(bek).sort(), ad);
    for (const [b, h] of Object.entries(bek)) if (h) assert.deepEqual(ic(n, b), h, ad + ' ' + b); else assert.deepEqual(n.blocks.get(b).entities.map((e) => e.startPoint.x), [900], ad);
    assert.ok([...n.items.values()].every((i) => i.e.type !== 'INSERT' || n.blocks.has(i.e.name)), ad);
    for (const l of fark(kaynak, t)) assert.match(l, /^(INSERT|ATTRIB) \w+ (2|xd|280):/, ad);
  }
  const d = open(kaynak); R(d, 'ETIKET', 'YENİ'); d.undo();
  assert.equal(yama(d), kaynak);
});

test('kaynak yaması: adı değişen dinamik blok dinamik kalır, örneği yeni ada bağlıdır', () => {
  const d = openDxf(FX.txt);
  assert.ok(!renameInDrawing({ model: d }, 'blocks', 'KAPI', 'YENİ KAPI').error);
  const t = yama(d), Q = recsOf(t), br = Q.filter((r) => typ(r) === 'BLOCK_RECORD');
  const n = openDxf(t), k = br.find((r) => g(r, 360) && !/^\*/.test(g(r, 2)));
  assert.ok(n.blocks.has('YENİ KAPI') && !n.blocks.has('KAPI'));
  assert.equal(g(br.find((r) => g(r, 2) === '*U5'), 1005), hOf(k));
  assert.equal(Q.filter((r) => typ(r) === 'ACAD_EVALUATION_GRAPH').length, 1);
  assert.ok(Q.some((r) => hOf(r) === g(Q.find((q) => typ(q) === 'BLOCKVISIBILITYPARAMETER'), 331)), 'görünürlük nesnesi yerinde');
});

test('kayıp raporu: DWG R2000 kaydında ve blok tanımında LEADER olarak yazılan çoklu kılavuz "dönüştürülen" sayılır', () => {
  const ml = () => buildMLeader({ text: 'abc', leaders: [[[0, 0]]], landing: [10, 10], h0: 2.5 }), yerelVar = (t) => recsOf(t).some((r) => typ(r) === 'MULTILEADER');
  const m = new CadDocument(); m.addEntities('k', [ml()]);
  assert.deepEqual([yerelVar(save(m)), saveReport(m).converted.MULTILEADER], [true, undefined]);
  assert.deepEqual([yerelVar(save(m, DWG_DXF_OPTS)), saveReport(m, { dwg: true }).converted.MULTILEADER], [false, 1]);
  const b = new CadDocument(); b.blocks.set('B1', { name: 'B1', basePoint: { x: 0, y: 0, z: 0 }, entities: [ml()] });
  b.addEntities('k', [{ type: 'INSERT', layer: '0', name: 'B1', insertionPoint: { x: 0, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
  assert.deepEqual([yerelVar(save(b)), saveReport(b).converted.MULTILEADER], [false, 1]);
});

test('R12: eksik koordinat dosyaya "undefined" / "NaN" yazılmaz', () => {
  const d = new CadDocument(); d.addEntities('k', [{ ...line(1), endPoint: { x: NaN, y: undefined, z: null } }, line(7)]);
  assert.ok(!writeDxf(d).split('\r\n').some((l) => /^\s*(undefined|null|NaN)$/.test(l)));
});

test('çoklu kılavuz stili: düzenleme, kullanılmayan yeni stil ve silme yama ve tam yazımda kalır', () => {
  const ac = (t) => { const r = quiet(() => openDocument(env, 'k.dxf', new TextEncoder().encode(t))); importStyles(r.doc, r.db.mlstyles); return r.doc; }; // uygulamadaki yükleme kancası (src/ext/annot.js)
  const st = (d) => Object.entries(d._mlStyles).filter(([k]) => k !== 'DEVREBALON').map(([k, s]) => `${k}:${s.h}/${s.arrow}`).sort();
  const d0 = new CadDocument(), T = styleTable(d0); T.ÖZEL = normalizeStyle({ h: 5, arrow: '_OPEN' }, 'ÖZEL');
  d0.addEntities('k', [buildMLeader({ style: T.ÖZEL, styleName: 'ÖZEL', text: 'abc', leaders: [[[0, 0]]], landing: [10, 10] })]);
  const ornek = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'utf8');
  const islem = {
    düzenle: (s) => { const k = s.ÖZEL ? 'ÖZEL' : 'Standard'; s[k] = { ...s[k], h: 8, arrow: '_DOT' }; },
    ekle: (s) => { s.EK = normalizeStyle({ h: 3 }, 'EK'); },
    sil: (s, d) => { delete s.ÖZEL; d.deleteIds('s', [...d.items].filter(([, i]) => i.e.type === 'MULTILEADER').map(([k]) => k)); },
  };
  for (const t of [save(d0), ornek]) for (const [ad, f] of Object.entries(islem)) for (const o of [{}, { patch: false }]) {
    const d = ac(t); f(styleTable(d), d);
    const out = save(d, o);
    if (!('patch' in o)) assert.equal(PW.lastPatchReport.mode, 'patch', PW.lastPatchReport.reason);
    assert.deepEqual(st(ac(out)), st(d), ad);
    assert.deepEqual(audit(out, audit(t)), [], ad);
  }
  for (const [ad, f] of Object.entries(islem)) { // araya .vcad kaydı girer
    const d = ac(ornek), n = new CadDocument(); f(styleTable(d), d);
    quiet(() => n.loadNative(JSON.parse(JSON.stringify(d.toNative())), 'k.vcad'));
    assert.deepEqual(st(ac(save(n))), st(d), '.vcad ' + ad);
  }
  const d = ac(ornek); styleTable(d); // tablonun açılması düzenleme değildir
  assert.equal(PW.patchUnchanged(d).size > 0, true);
  assert.equal(recsOf(save(d)).filter((r) => typ(r) === 'MLEADERSTYLE').map((r) => JSON.stringify(r)).join(), recsOf(ornek).filter((r) => typ(r) === 'MLEADERSTYLE').map((r) => JSON.stringify(r)).join());
});

test('blok taban noktasının kotu (BLOCK 30) okunur; tam yazımda ve taban noktası değişince sıfırlanmaz', () => {
  const taban = (t) => { const r = recsOf(t).find((q) => typ(q) === 'BLOCK' && g(q, 2) === 'ETIKET'); return [10, 20, 30].map((c) => Number(g(r, c))); };
  const [x, y] = taban(kaynak), i = kaynak.search(/\nETIKET\r?\n 70/), j = kaynak.indexOf(' 30', i), t = kaynak.slice(0, j) + kaynak.slice(j).replace(/^ 30\r?\n[^\r\n]*/, ' 30\r\n7.5');
  assert.deepEqual(taban(t), [x, y, 7.5]);
  assert.deepEqual(taban(save(open(t), { patch: false })), [x, y, 7.5]);
  assert.equal(yama(open(t)), t);
  const d = open(t), b = d.blocks.get('ETIKET'); b.basePoint = { ...b.basePoint, x: x + 4 };
  assert.deepEqual(taban(yama(d)), [x + 4, y, 7.5]);
});

test('R2000 DXF: öznitelik tanımı çizim sırasının sonuna atılmaz; çizim eklenip kaydedilince sıra aynı kalır', () => {
  const t = fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'utf8'), N = (e) => String(e.handle).toUpperCase();
  const R = recsOf(t), ms = hOf(R.find((r) => typ(r) === 'BLOCK_RECORD' && /^\*model_space$/i.test(g(r, 2))));
  const sira = (d) => d.order.map((id) => N(d.items.get(id).e));
  const dosya = R.filter((r) => r.sec === 'ENTITIES' && r.some((p) => p[0] === 330 && p[1].trim() === ms) && !/^(VERTEX|SEQEND|ATTRIB)$/.test(typ(r))).map(hOf);
  const d = open(t), ilk = sira(d);
  assert.deepEqual(ilk, dosya.filter((h) => ilk.includes(h)));
  assert.equal(ilk.indexOf('178'), ilk.indexOf('177') + 1);
  d.addEntities('x', [line(1)]);
  for (const o of [{}, { patch: false }]) assert.deepEqual(sira(open(save(d, o))), sira(d));
});

test('çizim sırası tutamaç sırasına getirilince de kayıtta kalır (dosyadaki kayıt sırası farklıysa)', () => {
  const x = (d) => d.order.map((id) => d.items.get(id).e.startPoint.x), d0 = new CadDocument(); d0.addEntities('x', [1, 2, 3, 4].map(line));
  const R = recsOf(save(d0)), L = R.filter((r) => r.sec === 'ENTITIES' && typ(r) === 'LINE'); R.splice(R.indexOf(L[0]), 4, ...L.reverse());
  for (const o of [{}, { patch: false }]) {
    const d = open(textOf(R.flat())); assert.deepEqual(x(d), [4, 3, 2, 1]);
    for (const id of [...d.order].reverse().slice(1)) d.reorder([id], 'front');
    assert.deepEqual(x(d), [1, 2, 3, 4]);
    assert.deepEqual(x(open(save(d, o))), [1, 2, 3, 4], JSON.stringify(o));
  }
});

test('R2000 DWG: tek öznitelik tanımı da dosyadaki sırasında açılır (model ve blok)', async (t) => {
  const E = () => [line(1), { type: 'ATTDEF', layer: '0', tag: 'A', prompt: 'p', text: 'v', startPoint: { x: 0, y: 0 }, textHeight: 2.5, flags: 0 }, line(2), line(3)];
  const s = (l) => l.map((e) => (e.type === 'LINE' ? e.startPoint.x : e.tag)), d = new CadDocument(); d.addEntities('x', E());
  d.blocks.set('B', { name: 'B', basePoint: { x: 0, y: 0, z: 0 }, entities: E() });
  for (const id of ['dwg2000-js', 'dwg2000-wasm']) {
    if (id === 'dwg2000-wasm' && !env.hasFork) { t.diagnostic('çatal yazıcı yok'); continue; }
    const l = console.log, b = await (async () => { console.log = () => {}; try { return await SAVERS.find((q) => q.id === id).save({ env, doc: d }); } finally { console.log = l; } })();
    const n = quiet(() => openDocument(env, 'k.dwg', b)).doc;
    assert.deepEqual([s(n.order.map((i) => n.items.get(i).e)), s(n.blocks.get('B').entities)], [[1, 'A', 2, 3], [1, 'A', 2, 3]], id);
  }
});
