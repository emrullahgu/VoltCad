// BLOKLAŞTIR inceleme düzeltmeleri — regresyon testleri (src/blockify.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock, SYMBOLS } from '../src/symbols.js';
import { explodeEntity } from '../src/modify.js';
import { apply } from '../src/geometry.js';
import { blockify, libraryBlocks, buildTemplate, planConversion, insertFor, withAttdefs, assignTexts } from '../src/blockify.js';
import { budget } from './_env.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ins = (name, x, y, o = {}) => ({ type: 'INSERT', layer: 'E-SEMBOL', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: o.s ?? 1, yScale: (o.mir ? -1 : 1) * (o.s ?? 1), zScale: 1, rotation: o.rot || 0 });
const keyOf = (ids) => [...ids].map(Number).sort((a, b) => a - b).join(',');
const symDoc = () => { const d = new CadDocument(); for (const s of SYMBOLS) ensureSymbolBlock(d, s.name); return d; };
const TMP = symDoc();
const explode = (name, x, y, o) => explodeEntity(TMP, ins(name, x, y, o));

test('Kütüphane kipi: yalnız düz geometride hiçbir daire kendiliğinden "Buat" eşleşmesi olmaz (tek nesneli → şüpheli)', () => {
  const doc = new CadDocument();
  doc.addEntities('düz', [
    { type: 'CIRCLE', layer: '0', center: { x: 2500, y: 2000 }, radius: 300 },
    { type: 'CIRCLE', layer: '0', center: { x: 8000, y: 2000 }, radius: 50 },
    { type: 'CIRCLE', layer: '0', center: { x: 16000, y: 0 }, radius: 100 },
    { type: 'CIRCLE', layer: '0', center: { x: 16000, y: 0 }, radius: 50 },
  ]);
  const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc) });
  assert.equal(r.matches.length, 0, JSON.stringify(r.matches.map((m) => [m.name, m.pt])));
  assert.ok(r.suspicious.length > 0);
  for (const s of r.suspicious) {
    assert.equal(s.reason, 'tek');
    assert.ok(s.convertible, 'onayla dönüştürülebilir');
  }
  // örnek kipinde tek daire örneği (kullanıcı seçimi) davranışı değişmedi: eşleşme olarak kalır
  const T = buildTemplate(SYMBOLS.find((s) => s.name === 'VC_BUAT').ents, { name: 'VC_BUAT' });
  assert.ok(blockify(doc, { template: T, library: [], interior: false }).matches.length >= 3);
});

test('Kütüphane kipi ölçeklenir: 200 sembol + binlerce ilgisiz çizgi → kesilmez, hepsi bulunur, sahte şüpheli yok', () => {
  for (const kind of ['rastgele', 'duvar']) {
    const doc = new CadDocument();
    const R = rng(7);
    const copies = [];
    for (let i = 0; i < 200; i++) {
      const sym = SYMBOLS[i % SYMBOLS.length];
      const x = (i % 20) * 2000, y = Math.floor(i / 20) * 2000;
      copies.push({ name: sym.name, ids: doc.addEntities('k', explode(sym.name, x, y, { s: 100, rot: R() * 6.28, mir: R() < 0.5 })) });
    }
    const noise = [];
    if (kind === 'rastgele') {
      for (let i = 0; i < 12000; i++) {
        const x = 50000 + R() * 100000, y = R() * 100000, L = 20 + R() * 2000, a = R() * 6.3;
        noise.push({ type: 'LINE', layer: '0', startPoint: { x, y }, endPoint: { x: x + L * Math.cos(a), y: y + L * Math.sin(a) } });
      }
    } else { // birbirine bağlı dik çizgiler (duvar benzeri)
      let x = 50000, y = 0;
      for (let i = 0; i < 12000; i++) {
        const L = 100 + Math.floor(R() * 40) * 50, hz = i % 2 === 0;
        const nx = hz ? x + L : x, ny = hz ? y : y + L;
        noise.push({ type: 'LINE', layer: '0', startPoint: { x, y }, endPoint: { x: nx, y: ny } });
        x = nx; y = ny;
        if (i % 50 === 49) { x = 50000 + R() * 100000; y = R() * 100000; }
      }
    }
    doc.addEntities('gürültü', noise);
    const t0 = Date.now();
    const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc) });
    const dt = Date.now() - t0;
    assert.equal(r.truncated, false, kind);
    assert.ok(r.hypotheses < 100000, `${kind}: ${r.hypotheses} varsayım`);
    const want = new Map(copies.map((c) => [keyOf(c.ids), c.name]));
    const found = [...r.matches, ...r.suspicious.filter((s) => s.reason === 'tek')].filter((m) => want.get(keyOf(m.ids)) === m.name).length;
    assert.equal(found, 200, `${kind}: bulunan ${found}/200`);
    assert.ok(r.matches.every((m) => want.get(keyOf(m.ids)) === m.name), `${kind}: yanlış eşleşme`);
    assert.ok(r.suspicious.every((s) => s.reason === 'tek'), `${kind}: ${JSON.stringify(r.suspicious.map((s) => s.reason + ':' + s.name))}`);
    assert.ok(dt < budget(30000), `${kind}: süre ${dt} ms`);
  }
});

test('Kütüphane kipi: bütçe şablonlar arasında paylaşılır — biri tüketse de büyük semboller yine aranır', () => {
  const doc = new CadDocument();
  const a = doc.addEntities('a', explode('VC_FV_STRING', 0, 0, { s: 100 }));
  // çok sayıda eş merkezli daire çifti: tek daire / daire çapalı şablonlar bütçeyi tüketir
  const circ = [];
  for (let i = 0; i < 3000; i++) circ.push({ type: 'CIRCLE', layer: '0', center: { x: 20000 + (i % 60) * 300, y: Math.floor(i / 60) * 300 }, radius: 10 + (i % 7) });
  doc.addEntities('d', circ);
  const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc), maxHypotheses: 4000 });
  assert.ok(r.matches.some((m) => m.name === 'VC_FV_STRING' && keyOf(m.ids) === keyOf(a)), 'büyük sembol bulunmalı');
});

test('Sembolün içindeki etiket yazısı "içinde fazla nesne" sayılmaz, ATTRIB olur (öznitelik açıkken)', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('k', explode('VC_ARMATUR_PANEL', 0, 0, { s: 600 }));
  const tid = doc.addEntities('y', [{ type: 'TEXT', layer: 'E-YAZI', text: 'L1', startPoint: { x: 10, y: 10 }, endPoint: { x: 10, y: 10 }, textHeight: 50 }])[0];
  const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc) });
  assert.equal(r.suspicious.length, 0, JSON.stringify(r.suspicious.map((s) => s.detail)));
  assert.equal(r.matches.length, 1);
  assert.equal(keyOf(r.matches[0].ids), keyOf(ids));
  const tx = assignTexts(doc, r.matches);
  assert.deepEqual(tx.get(r.matches[0].key).map((x) => x.id), [tid]);
  // öznitelik kapalıyken yazı yine fazla nesnedir (eski davranış)
  const r2 = blockify(doc, { mode: 'library', library: libraryBlocks(doc), attrs: false });
  assert.equal(r2.matches.length, 0);
  assert.equal(r2.suspicious[0].reason, 'ic');
  // MTEXT her durumda fazla nesne
  const doc3 = new CadDocument();
  doc3.addEntities('k', explode('VC_ARMATUR_PANEL', 0, 0, { s: 600 }));
  doc3.addEntities('y', [{ type: 'MTEXT', layer: '0', text: 'NOT', insertionPoint: { x: 10, y: 10 }, height: 50 }]);
  const r3 = blockify(doc3, { mode: 'library', library: libraryBlocks(doc3) });
  assert.equal(r3.matches.length, 0);
});

test('Birebir üst üste binmiş iki patlatılmış kopya: ikisi de eşleşme, şüpheli yok', () => {
  for (const name of ['VC_ANAHTAR_VAVIEN', 'VC_PRIZ_CIFT', 'VC_MOTOR']) {
    const doc = new CadDocument();
    const a = doc.addEntities('a', explode(name, 500, 300, { s: 80, rot: 0.7 }));
    const b = doc.addEntities('b', explode(name, 500, 300, { s: 80, rot: 0.7 }));
    const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc) });
    assert.equal(r.matches.length, 2, `${name}: ${JSON.stringify(r.suspicious.map((s) => s.reason + ':' + s.name))}`);
    assert.equal(r.suspicious.length, 0);
    assert.ok(r.matches.every((m) => m.name === name));
    const all = new Set(r.matches.flatMap((m) => m.ids).map(Number));
    assert.equal(all.size, a.length + b.length);
    // örnek kipinde de
    const L = libraryBlocks(doc).find((x) => x.name === name);
    const rs = blockify(doc, { template: buildTemplate(L.ents, { base: L.base, name, label: L.label }), library: [] });
    assert.equal(rs.matches.length, 2, `${name} (örnek kipi)`);
  }
});

test('INSERT: yuvarlama gürültüsü sıfırlanır; ATTRIB etiketleri için bloğa ATTDEF eklenir', () => {
  const doc = new CadDocument();
  const ids = doc.addEntities('k', explode('VC_PRIZ_CIFT', 0, 0, { s: 50 }));
  doc.addEntities('y', [{ type: 'TEXT', layer: 'E-YAZI', text: 'P12', startPoint: { x: 0, y: 30 }, endPoint: { x: 0, y: 30 }, textHeight: 10, rotation: 0 }]);
  const r = blockify(doc, { mode: 'library', library: libraryBlocks(doc) });
  assert.equal(r.matches.length, 1);
  const m = r.matches[0];
  assert.equal(keyOf(m.ids), keyOf(ids));
  const e = insertFor(m);
  assert.equal(e.insertionPoint.x, 0);
  assert.equal(e.insertionPoint.y, 0);
  assert.equal(e.rotation, 0);
  assert.equal(e.xScale, 50);
  // gürültülü dönüşüm: tam sıfıra çok yakın değerler 0, açı 2π yerine 0
  const H = m.H.slice(); H[4] = -2.23893532158e-17; H[1] = -1e-18 * H[0];
  const e2 = insertFor({ ...m, H, pt: apply(H, 0, 0) });
  assert.equal(Object.is(e2.insertionPoint.x, 0) || e2.insertionPoint.x === 0, true);
  assert.equal(e2.rotation, 0);
  // planConversion: ATTDEF (şablon çerçevesinde, blok tabanı eklenir)
  let nid = 1e6;
  const plan = planConversion(doc, r.matches, { newId: () => ++nid });
  const defs = plan.attdefs.get('VC_PRIZ_CIFT');
  assert.equal(defs.length, 1);
  assert.equal(defs[0].tag, 'ETIKET');
  assert.ok(Math.abs(defs[0].startPoint.x) < 1e-9 && Math.abs(defs[0].startPoint.y - 30 / 50) < 1e-9, JSON.stringify(defs[0].startPoint));
  assert.ok(Math.abs(defs[0].textHeight - 10 / 50) < 1e-9);
  const blk = ensureSymbolBlock(doc, 'VC_PRIZ_CIFT');
  const nb = withAttdefs(blk, defs);
  assert.ok(nb && nb !== blk);
  assert.equal(nb.entities.filter((x) => x.type === 'ATTDEF').length, 1);
  assert.equal(blk.entities.filter((x) => x.type === 'ATTDEF').length, 0, 'özgün tanım değişmez');
  assert.equal(withAttdefs(nb, defs), null, 'eksik etiket yoksa değişiklik yok');
  const moved = withAttdefs({ ...blk, basePoint: { x: 5, y: 7, z: 0 } }, defs);
  const ad = moved.entities.find((x) => x.type === 'ATTDEF');
  assert.ok(Math.abs(ad.startPoint.x - 5) < 1e-9 && Math.abs(ad.startPoint.y - (7 + 30 / 50)) < 1e-9);
  // INSERT patlatılınca ATTDEF görünmez, ATTRIB yazısı gelir
  doc.blocks.set(nb.name, nb);
  doc.commit('Bloklaştır', plan.changes);
  const insE = doc.items.get(plan.inserts[0]).e;
  assert.equal(insE.attribs[0].tag, 'ETIKET');
  const parts = explodeEntity(doc, insE);
  assert.equal(parts.filter((x) => x.type === 'ATTDEF').length, 0);
  assert.equal(parts.filter((x) => x.type === 'TEXT' && x.text === 'P12').length, 1);
});
