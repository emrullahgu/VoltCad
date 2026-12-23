// Dört dosya biçimi dalının (resim, proxy, Ü2.10a, Ü2.10b) birleşiminin bağımsız incelemesi: hepsini içeren çizimlerde
// kaydetme yollarının denetimi (fixtures/uyum3.mjs audit) ve bulunan hataların gerileme testleri.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CadDocument, transformEntity } from '../src/document.js';
import { writeDxf2004 } from '../src/dxf2004.js';
import { DWG_DXF_OPTS, writeDwgFromDxf } from '../src/dwg/pipeline.js';
import { saveReport } from '../src/lossreport.js';
import * as PW from '../src/dxf/patchwriter.js';
import { buildClip, encodeClip, decodeClip, planPaste, commitPaste } from '../src/clipboard/clip.js';
import { buildXrefContent, attachXref, bindXref } from '../src/xref.js';
import { registry } from '../src/ext-api.js';
import { createEnv, openDocument } from './roundtrip/harness.js';
import { pairsOf, textOf, recsOf, N, typ, g, hOf, ownOf, audit, augment } from './fixtures/uyum3.mjs';

const env = await createEnv();
const { afterDxfLoad } = await import('../src/ext/annoscale.js');
registry.loadHooks.push((db, doc) => { afterDxfLoad(doc); }); // uygulamada registerInit içinde kaydedilir
const quiet = (f) => { const l = console.log, w = console.warn; console.log = console.warn = () => {}; try { return f(); } finally { console.log = l; console.warn = w; } };
const openAll = (b, n = 'k.dxf') => quiet(() => openDocument(env, n, typeof b === 'string' ? new TextEncoder().encode(b) : b));
const open = (b, n) => openAll(b, n).doc;
const save = (d, o) => quiet(() => writeDxf2004(d, o));
const base = (() => {
  const d = new CadDocument(); d.addEntities('x', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 10, y: 0, z: 0 } }]);
  d.layouts = [{ name: 'P1', tab: 1, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, entities: [], viewports: [] }]; d.reindex();
  return writeDxf2004(d);
})();
const BOS = augment(base), YENI = augment(base, { ver: 'AC1032' }), ORNEK = augment(fs.readFileSync(new URL('../samples/example_2000.dxf', import.meta.url), 'latin1').replace(/[\x80-\xff]/g, '?'));
const SRC = { bos: BOS, r2018: YENI, ornek: ORNEK };
const MODES = [['yama', {}], ['tam', { patch: false }], ['dwg', DWG_DXF_OPTS]];
const idOf = (d, h) => [...d.items].find(([, i]) => N(i.e.handle) === h)?.[0];
const all = (d) => [...d.items.keys()];
const mv = (d, ids, m = [1, 0, 0, 1, 7, 3]) => d.modifyIds('taşı', ids, (e) => transformEntity(e, m));
const rec = (t, h) => recsOf(t).find((r) => hOf(r) === h);
const vals = (r, c) => r.filter((p) => +p[0] === c).map((p) => String(p[1]).trim());
const clean = (d, b, what) => { for (const [m, o] of MODES) assert.deepEqual(audit(save(d, o), b), [], `${what} / ${m}`); };

test('Birleşim: dokunulmamış kayıt bayt aynı, bütün yollar denetimden geçer', () => {
  for (const [n, { txt }] of Object.entries(SRC)) {
    const b = audit(txt); assert.equal(save(open(txt), {}), txt, n); clean(open(txt), b, n);
  }
});

test('Birleşim: toplu taşıma, kopya, silme, geri alma, yapıştırma ve xref bağlama', () => {
  const { txt } = BOS, b = audit(txt);
  let d = open(txt); mv(d, all(d)); clean(d, b, 'taşı'); d.undo(); assert.equal(save(d, {}), txt); d.redo(); clean(d, b, 'yinele');
  d = open(txt); d.transformIds('k', all(d), [1, 0, 0, 1, 0, 900], true); clean(d, b, 'kopya');
  d = open(txt); d.deleteIds('s', all(d)); clean(d, b, 'sil'); d.undo(); assert.equal(save(d, {}), txt);
  const o = open(ORNEK.txt), c = decodeClip(encodeClip(buildClip(o, all(o))).text);
  d = open(txt); quiet(() => commitPaste(d, planPaste(d, c.clip || c), [5000, 0], 'y')); clean(d, b, 'yapıştır');
  for (const type of ['bind', 'insert']) {
    d = open(txt); attachXref(d, 'XR1', buildXrefContent(openAll(YENI.txt).db, 'XR1', { doc: d }), { path: 'x.dxf', found: 'C:\\x.dxf', status: 'loaded' });
    d.addEntities('e', [{ type: 'INSERT', layer: '0', name: 'XR1', insertionPoint: { x: 900, y: 0, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0 }]);
    clean(d, b, 'xref'); bindXref(d, 'XR1', { type }); clean(d, b, type);
  }
});

test('Birleşim: art arda kaydet-aç nesne eklemez, eksiltmez', () => {
  const count = (t) => { const c = {}; for (const r of recsOf(t)) c[typ(r)] = (c[typ(r)] || 0) + 1; return c; };
  for (const [m, o] of MODES) {
    let t = save(open(BOS.txt), o); const c = count(t);
    for (let i = 0; i < 3; i++) { const d = open(t); mv(d, [idOf(d, BOS.H.i2)], [1, 0, 0, 1, 1, 0]); t = save(d, o); assert.deepEqual(count(t), c, `${m} ${i}`); }
  }
});

test('Yama: tek tek silinen nesneye proxy, tarama, pencere, XRECORD ve XDATA işaretçisi boşta kalmaz', () => {
  for (const { txt } of [BOS, ORNEK]) {
    const b = audit(txt), d = open(txt);
    for (const id of all(d)) { const e = d.items.get(id).e; d.deleteIds('s', [id]); assert.deepEqual(audit(save(d, {}), b), [], `${e.type} ${e.handle}`); d.undo(); }
  }
  // kırpma sınırı silinen pencere dikdörtgene döner
  const { txt, H } = BOS, d = open(txt), L = d.layouts.find((l) => l.entities.some((e) => N(e.handle) === H.rim));
  L.entities = L.entities.filter((e) => N(e.handle) !== H.rim);
  const v = rec(save(d, {}), H.v2); assert.ok(!vals(v, 340).includes(H.rim)); assert.equal(vals(v, 90)[0] & 65536, 0);
});

test('Yama: uzantı sözlüklü resim taşınınca reaktörü sözlüğüyle karışmaz', () => {
  const { txt, H } = BOS, d = open(txt), sub = (r) => vals(r.slice(r.findIndex((p) => +p[0] === 100)), 360);
  mv(d, [idOf(d, H.i1)]); const a = rec(txt, H.i1), t = save(d, {}), f = rec(t, H.i1);
  assert.deepEqual(sub(f), sub(a)); assert.equal(typ(rec(t, sub(f)[0])), 'IMAGEDEF_REACTOR'); assert.deepEqual(audit(t, audit(txt)), []);
});

test('Öznitelik: kendi uzantı sözlüğü, XDATA\'sı ve ona giden bağ her yolda korunur', () => {
  const { txt, H } = BOS;
  const look = (t) => { const a = recsOf(t).find((r) => typ(r) === 'ATTRIB'); return [a.some((p) => p[1] === 'ozn'), recsOf(t).filter((r) => typ(r) === 'XRECORD' && g(r, 1) === 'oznitelik').length, recsOf(t).filter((r) => typ(r) === 'XRECORD' && g(r, 1) === 'ozn bagi').every((r) => vals(r, 330).at(-1) === hOf(a))]; };
  for (const [m, o] of MODES) assert.deepEqual(look(save(open(txt), o)), [true, 1, true], m);
  const d = open(txt); mv(d, [idOf(d, H.iE)]); const t = save(d, {});
  assert.deepEqual(look(t), [true, 1, true]); assert.equal(hOf(recsOf(t).find((r) => typ(r) === 'ATTRIB')), H.at);
  assert.ok(saveReport(d, {}).xdict > 0, 'tam yazımda değişen özniteliğin sözlüğü kayıp raporunda');
});

test('Yama: yer değiştiren nesnenin XRECORD\'u tablo sözlüğündeki nesneye bağını yitirmez', () => {
  const { txt, H } = BOS, d = open(txt); d.transformIds('k', [idOf(d, H.iU)], [1, 0, 0, 1, 0, 0], true);
  const bag = recsOf(save(d, {})).filter((r) => typ(r) === 'XRECORD' && g(r, 1) === 'bagU'); assert.ok(bag.length >= 1);
  for (const r of bag) assert.ok(vals(r, 330).slice(1).every((h) => h !== '0'), r.map((p) => p.join('=')).join(' '));
});

test('Tam yazım: uzantı sözlüklü nesneler varken çizim sırası bozulmaz', () => {
  for (const { txt } of [BOS, ORNEK]) {
    const order = (d) => d.order.map((i) => N(d.items.get(i).e.handle)), a = order(open(txt)), b = order(open(save(open(txt), { patch: false })));
    assert.deepEqual(b.filter((h) => a.includes(h)), a.filter((h) => b.includes(h)));
  }
});

test('Tam yazım: yay uzunluğu ölçüsünün CLASS kaydı var', () => {
  const R = recsOf(save(open(ORNEK.txt), { patch: false })); assert.ok(R.some((r) => typ(r) === 'ARC_DIMENSION'));
  const c = R.filter((r) => typ(r) === 'CLASS' && g(r, 1) === 'ARC_DIMENSION'); assert.equal(c.length, 1); assert.equal(+g(c[0], 281), 1);
});

test('Açıklamalı yazı: geçerli ölçeği desteklemiyorsa kaydet-aç boyunu değiştirmez', () => {
  const tx = (d) => [...d.items.values()].find((i) => N(i.e.handle) === BOS.H.tx).e.textHeight;
  const d = open(BOS.txt); d.annoscale = { ...d.annoscale, cur: '1:200', n: 200, nFor: '1:200' };
  assert.equal(tx(open(save(d, { patch: false }))), tx(d));
});

test('Kayıp raporu: yamada değişen nesnenin korunan sözlüğü kayıp sayılmaz', () => {
  const { txt, H } = BOS, d = open(txt), r = () => saveReport(d, { keep: PW.patchUnchanged(d, {}), patch: true }).xdict;
  mv(d, [idOf(d, H.l1)]); assert.equal(r(), 0); assert.ok(recsOf(save(d, {})).some((x) => typ(x) === 'XRECORD' && g(x, 1) === 'bag1'));
});

test('Bozuk kaynak: geçersiz gruplar tam yazıma taşınmaz, bozuk bölümde aynı kayıt iki kez yazılmaz, sonsuz döngü olmaz', () => {
  const edit = (f) => { const p = pairsOf(BOS.txt).map((x) => [...x]); f(p); return textOf(p); };
  const inRec = (p, name, code, f) => { const i = p.findIndex((q) => +q[0] === 0 && q[1] === name), j = p.findIndex((q, k) => k > i && +q[0] === code); f(p[j]); };
  // (bloğu okunamayan INSERT yazılamaz; kayıp raporundadır)
  const seen = (d) => [...d.items.values()].filter((i) => i.e.type !== 'INSERT').map((i) => N(i.e.handle));
  for (const f of [(p) => inRec(p, 'DIMSTYLE', 42, (q) => { q[0] = 872; }), (p) => inRec(p, 'DIMSTYLE', 75, (q) => { q[1] = '1E400'; }), (p) => inRec(p, 'LEADER', 212, (q) => { q[0] = 1071; }), (p) => inRec(p, 'LEADER', 212, (q) => { q[0] = 626; })]) {
    const d = open(edit(f)), r = new Set(seen(open(save(d, { patch: false })))); assert.deepEqual(seen(d).filter((h) => !r.has(h)), [], String(f));
    const gone = [...d.items.values()].filter((i) => i.e.type === 'INSERT' && !d.blocks.has(i.e.name)).length; const q = saveReport(d); assert.equal((q.lost.INSERT || 0) + (q.converted.INSERT || 0), gone);
  }
  // STYLE tablosunun başı okunamıyor
  const d = open(edit((p) => { const i = p.findIndex((q, k) => +q[0] === 2 && q[1] === 'STYLE' && p[k - 1][1] === 'TABLE'); p[i][1] = 'X'; }));
  d.addEntities('e', [{ type: 'LINE', layer: '0', startPoint: { x: 0, y: 0, z: 0 }, endPoint: { x: 1, y: 1, z: 0 } }]);
  const hs = recsOf(save(d, {})).map(hOf).filter(Boolean); assert.equal(new Set(hs).size, hs.length);
  // değeri olmayan başlık değişkeni
  const e = open(edit((p) => { const i = p.findIndex((q) => +q[0] === 9 && q[1] === '$LTSCALE'); p.splice(i + 1, 1); })); e.ltscale = 3;
  const t = performance.now(); save(e, {}); assert.ok(performance.now() - t < 4000);
});

test('Birleşim: DWG R2000 iki yazıcıyla yazılır ve aynı nesne sayısıyla açılır', async () => {
  const d = open(BOS.txt), dxf = save(d, DWG_DXF_OPTS);
  for (const backend of env.hasFork ? ['js', 'wasm'] : ['js']) {
    const w = await writeDwgFromDxf(dxf, { lib: env.lib, fork: backend === 'wasm' ? await env.newFork() : null, backend });
    assert.equal(w.check.ok, true, backend); assert.equal(open(w.bytes, 'a.dwg').items.size, d.items.size, backend);
  }
});
