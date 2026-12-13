// BLOKLAŞTIR (BLOCKIFY): patlatılmış sembolleri bulma ve INSERT'e çevirme — src/blockify.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CadDocument } from '../src/document.js';
import { ensureSymbolBlock, SYMBOLS } from '../src/symbols.js';
import { explodeEntity } from '../src/modify.js';
import { mul, translate, rotate, scale, apply } from '../src/geometry.js';
import {
  procrustes, similarityFrom2, invert, decompose, shapeSignature, sameSignature, buildTemplate, buildIndex, matchTemplate,
  blockify, libraryBlocks, identifyTemplate, assignTexts, planConversion, blockFromTemplate, insertFor, featuresOf, CLASS_OF,
} from '../src/blockify.js';
import { budget } from './_env.js';

// ---------------------------------------------------------------- yardımcılar

/** tekrarlanabilir sözde rastgele (mulberry32) */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const ins = (name, x, y, o = {}) => ({ type: 'INSERT', layer: o.layer || 'E-SEMBOL', colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: o.s ?? 1, yScale: (o.mir ? -1 : 1) * (o.s ?? 1), zScale: 1, rotation: o.rot || 0 });

/**
 * Sentetik fikstür: 36 yerleşik sembolün döndürülmüş / ölçeklenmiş / aynalanmış, patlatılmış kopyaları (ızgarada, çakışmasız).
 * @returns {{doc, copies: {name, ids: number[], x, y, s, rot, mir}[]}}
 */
function fixture(count = 200, seed = 7, { blocks = true } = {}) {
  const doc = new CadDocument();
  if (blocks) for (const s of SYMBOLS) ensureSymbolBlock(doc, s.name);
  const tmp = new CadDocument();
  for (const s of SYMBOLS) ensureSymbolBlock(tmp, s.name);
  const R = rng(seed);
  const copies = [];
  const cols = 20, pitch = 2000;
  for (let i = 0; i < count; i++) {
    const sym = SYMBOLS[i % SYMBOLS.length];
    const x = (i % cols) * pitch + (R() - 0.5) * 300, y = Math.floor(i / cols) * pitch + (R() - 0.5) * 300;
    const s = 40 + R() * 560, rot = R() * Math.PI * 2, mir = R() < 0.5;
    const parts = explodeEntity(tmp, ins(sym.name, x, y, { s, rot, mir }));
    const ids = doc.addEntities('kopya', parts);
    copies.push({ name: sym.name, ids, x, y, s, rot, mir });
  }
  return { doc, copies };
}
const keyOf = (ids) => [...ids].map(Number).sort((a, b) => a - b).join(',');

/** Eşleşmenin INSERT'i patlatılınca özgün nesnelerin öğeleri birebir geri gelir mi */
function reproduces(doc, m, tol) {
  const tmp = new CadDocument();
  for (const s of SYMBOLS) ensureSymbolBlock(tmp, s.name);
  const parts = explodeEntity(tmp, insertFor(m));
  const feats = (ents) => ents.flatMap((e) => featuresOf(e).map((f) => ({ ...f, cls: CLASS_OF[e.type] })));
  const A = feats(parts), B = feats(m.ids.map((id) => doc.items.get(id).e));
  if (A.length !== B.length) return false;
  const used = new Array(B.length).fill(false);
  const nr = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) <= tol;
  const eq = (f, g) => {
    if (f.k !== g.k || f.cls !== g.cls) return false;
    if (f.k === 's') return (nr(f.a, g.a) && nr(f.b, g.b)) || (nr(f.a, g.b) && nr(f.b, g.a));
    if (f.k === 't') return f.str === g.str && nr(f.p, g.p) && Math.abs(Math.atan2(Math.sin(f.rot - g.rot), Math.cos(f.rot - g.rot))) < 1e-6;
    if (Math.abs(f.r - g.r) > tol || !nr(f.c, g.c)) return false;
    return f.k === 'c' || (nr(f.p, g.p) && nr(f.q, g.q)) || (nr(f.p, g.q) && nr(f.q, g.p));
  };
  return A.every((f) => { const j = B.findIndex((g, k) => !used[k] && eq(f, g)); if (j < 0) return false; used[j] = true; return true; });
}

// ---------------------------------------------------------------- birim testleri

test('Procrustes / Kabsch: bilinen benzerlik dönüşümü (yansımalı ve yansımasız) geri bulunur', () => {
  const X = [[0, 0], [1, 0], [1, 2], [-0.5, 0.7], [0.3, -1.1]];
  for (const mir of [false, true]) {
    const H = mul(translate(12.5, -3), mul(rotate(1.234), scale(3.7, mir ? -3.7 : 3.7)));
    const Y = X.map((p) => apply(H, p[0], p[1]));
    const r = procrustes(X, Y);
    assert.equal(r.mir, mir);
    assert.ok(Math.abs(r.s - 3.7) < 1e-12, `ölçek ${r.s}`);
    assert.ok(r.rms < 1e-12);
    for (let k = 0; k < 6; k++) assert.ok(Math.abs(r.H[k] - H[k]) < 1e-9, `H[${k}]`);
    // yansıma zorlanınca yanlış tür büyük artık verir
    assert.ok(procrustes(X, Y, !mir).rms > 0.1);
  }
  // gürültülü veride en küçük kareler: artık gürültü düzeyinde
  const R = rng(3);
  const H = mul(translate(5, 5), mul(rotate(-0.4), scale(2, 2)));
  const Y = X.map((p) => { const q = apply(H, p[0], p[1]); return [q[0] + (R() - 0.5) * 1e-3, q[1] + (R() - 0.5) * 1e-3]; });
  const r = procrustes(X, Y, false);
  assert.ok(r.rms < 1e-3 && Math.abs(r.s - 2) < 1e-3);
  // tek nokta / çakışık noktalar: dönüşüm kurulamaz
  assert.equal(procrustes([[0, 0]], [[1, 1]]), null);
  assert.equal(procrustes([[1, 1], [1, 1]], [[0, 0], [2, 2]], false), null);
});

test('similarityFrom2 ve invert: iki nokta çifti, ters dönüşüm', () => {
  for (const mir of [false, true]) {
    const H = similarityFrom2([0, 0], [2, 0], [10, 10], [10, 16], mir);
    const d = decompose(H);
    assert.ok(Math.abs(d.s - 3) < 1e-12 && Math.abs(d.rot - Math.PI / 2) < 1e-12 && d.mir === mir);
    const p = apply(H, 0.3, 0.7), q = apply(invert(H), p[0], p[1]);
    assert.ok(Math.abs(q[0] - 0.3) < 1e-12 && Math.abs(q[1] - 0.7) < 1e-12);
  }
  assert.equal(similarityFrom2([0, 0], [0, 0], [1, 1], [2, 2]), null);
});

test('İmza: döndürme / ölçek / ayna altında değişmez, farklı sembolleri ayırır', () => {
  const R = rng(11);
  const sigOf = (ents, M) => {
    const items = ents.filter((e) => CLASS_OF[e.type]).map((e) => ({ cls: CLASS_OF[e.type], feats: featuresOf(e, M) }));
    return shapeSignature(items);
  };
  const sigs = SYMBOLS.map((s) => sigOf(s.ents));
  for (let i = 0; i < SYMBOLS.length; i++) {
    for (let k = 0; k < 3; k++) {
      const sc = 0.1 + R() * 500;
      const M = mul(translate(R() * 1e4, -R() * 1e4), mul(rotate(R() * 7), scale(sc, R() < 0.5 ? -sc : sc)));
      assert.ok(sameSignature(sigs[i], sigOf(SYMBOLS[i].ents, M)), `${SYMBOLS[i].name} imzası dönüşümle değişti`);
    }
  }
  // farklı semboller: imzası aynı olan çift yalnız aynı geometri + farklı yazı içerebilir
  for (let i = 0; i < SYMBOLS.length; i++) for (let j = i + 1; j < SYMBOLS.length; j++) {
    if (!sameSignature(sigs[i], sigs[j])) continue;
    const ti = SYMBOLS[i].ents.filter((e) => e.type === 'TEXT').map((e) => e.text).join();
    const tj = SYMBOLS[j].ents.filter((e) => e.type === 'TEXT').map((e) => e.text).join();
    assert.notEqual(ti, tj, `${SYMBOLS[i].name} / ${SYMBOLS[j].name}`);
  }
});

test('Şablon: desteklenmeyen nesneler atlanır, geometrisiz örnek reddedilir', () => {
  const T0 = buildTemplate([{ type: 'TEXT', text: 'A', startPoint: { x: 0, y: 0 }, textHeight: 1 }]);
  assert.match(T0.error, /geometri yok/);
  assert.match(buildTemplate([]).error, /nesne yok/);
  const T = buildTemplate([
    { type: 'LINE', layer: '0', startPoint: { x: 0, y: 0 }, endPoint: { x: 10, y: 0 } },
    { type: 'CIRCLE', layer: '0', center: { x: 5, y: 3 }, radius: 2 },
    { type: 'HATCH', layer: '0' },
  ]);
  assert.equal(T.error, null);
  assert.equal(T.n, 2);
  assert.deepEqual(T.skipped.map((x) => x.type), ['HATCH']);
  assert.equal(T.anchors[0].kind, 'seg');
  // yalnız daireler: eş merkezli → dönmeden bağımsız çapa; ayrık merkezli → daire çifti
  assert.equal(buildTemplate(SYMBOLS.find((s) => s.name === 'VC_BUTON').ents).anchors[0].kind, 'c0');
  assert.equal(buildTemplate(SYMBOLS.find((s) => s.name === 'VC_MOTOR').ents).anchors[0].kind, 'cpair');
});

// ---------------------------------------------------------------- kabul: 200 kopya

test('Kabul: 36 sembolün 200 döndürülmüş/ölçeklenmiş/aynalanmış kopyası kütüphane kipinde %100 bulunur, 0 yanlış eşleşme', () => {
  const { doc, copies } = fixture(200, 7);
  const t0 = Date.now();
  const r = blockify(doc, { mode: 'library' });
  const dt = Date.now() - t0;
  assert.equal(r.truncated, false);
  const want = new Map(copies.map((c) => [keyOf(c.ids), c]));
  // tek nesneli sembol (Buat = tek daire) geometriden ayırt edilemez: kütüphane kipinde "tek" şüphelisi (onayla dönüştürülür)
  const single = new Set(SYMBOLS.filter((s) => s.ents.length === 1).map((s) => s.name));
  const nSingle = copies.filter((c) => single.has(c.name)).length;
  assert.ok(nSingle > 0);
  const got = new Map(r.matches.map((m) => [keyOf(m.ids), m]));
  let found = 0, wrong = 0;
  for (const [k, c] of want) { const m = got.get(k); if (m && m.name === c.name) found++; }
  for (const [k, m] of got) { const c = want.get(k); if (!c || c.name !== m.name) wrong++; }
  assert.equal(found, 200 - nSingle, `bulunan ${found}/${200 - nSingle}`);
  assert.equal(wrong, 0, 'yanlış eşleşme');
  assert.equal(r.matches.length, 200 - nSingle);
  assert.ok(r.suspicious.every((s) => s.reason === 'tek' && s.convertible && want.get(keyOf(s.ids))?.name === s.name),
    JSON.stringify(r.suspicious.map((s) => [s.name, s.reason, s.detail])));
  assert.equal(r.suspicious.length, nSingle);
  // her eşleşmenin INSERT'i patlatıldığında özgün geometriyi verir (konum, açı, ölçek, ayna doğru)
  for (const m of [...r.matches, ...r.suspicious]) {
    const c = want.get(keyOf(m.ids));
    assert.ok(reproduces(doc, m, c.s * 1e-6), `${m.name}: INSERT geometriyi tutmuyor`);
    assert.ok(Math.abs(m.s - c.s) < c.s * 1e-9, `${m.name}: ölçek ${m.s} ≠ ${c.s}`);
  }
  assert.ok(dt < budget(60000), `süre ${dt} ms`);
});

test('Yuvarlanmış koordinatlar (DXF hassasiyeti) ve gürültü: varsayılan toleransla yine %100, 0 yanlış', () => {
  const { doc, copies } = fixture(120, 13);
  const rd = (v) => Math.round(v * 1000) / 1000;
  const walk = (o) => { for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'number' && ['x', 'y', 'radius'].includes(k)) o[k] = rd(v); else if (v && typeof v === 'object') walk(v); } };
  for (const it of doc.items.values()) walk(it.e);
  // ilgisiz gürültü: rastgele çizgiler ve daireler (sembollerin uzağında)
  const R = rng(4);
  const noise = [];
  for (let i = 0; i < 300; i++) {
    const x = 50000 + R() * 20000, y = R() * 20000, L = 20 + R() * 400, a = R() * 6.3;
    noise.push(R() < 0.7 ? { type: 'LINE', layer: '0', startPoint: { x, y }, endPoint: { x: x + L * Math.cos(a), y: y + L * Math.sin(a) } } : { type: 'CIRCLE', layer: '0', center: { x, y }, radius: L / 3 });
  }
  doc.addEntities('gürültü', noise);
  const r = blockify(doc, { mode: 'library' });
  const want = new Map(copies.map((c) => [keyOf(c.ids), c.name]));
  const ok = r.matches.filter((m) => want.get(keyOf(m.ids)) === m.name).length;
  const nSingle = [...want.values()].filter((n) => n === 'VC_BUAT').length;
  // gürültüdeki daireler hiçbir zaman kesin eşleşme olmaz (tek nesneli "Buat" yalnız onaylanabilir şüpheli)
  const wrong = r.matches.filter((m) => want.get(keyOf(m.ids)) !== m.name);
  assert.equal(ok, 120 - nSingle);
  assert.equal(wrong.length, 0, JSON.stringify(wrong.map((m) => m.name)));
  assert.ok(r.suspicious.every((s) => s.reason === 'tek'), JSON.stringify(r.suspicious.map((s) => [s.name, s.reason])));
});

test('Kabul: örnek kipinde her sembol için yalnız kendi kopyaları bulunur; büyük sembol içindekiler şüpheli', () => {
  const { doc, copies } = fixture(200, 21);
  const library = libraryBlocks(doc);
  const X = buildIndex(doc);
  for (const sym of SYMBOLS) {
    const mine = copies.filter((c) => c.name === sym.name);
    const sample = mine[0];
    // örnek: ilk kopyanın nesneleri (dünya koordinatı); taban = sınır kutusu ortası (keyfi)
    const ents = sample.ids.map((id) => doc.items.get(id).e);
    const T = buildTemplate(ents, { base: [sample.x, sample.y], name: 'ORNEK' });
    assert.equal(T.error, null, sym.name);
    const idn = identifyTemplate(T, library);
    assert.ok(idn, `${sym.name}: kütüphanede tanınmadı`);
    assert.equal(idn.name, sym.name, `${sym.name} → ${idn?.name}`);
    const r = blockify(doc, { template: idn.T, library, index: X });
    const got = new Set(r.matches.map((m) => keyOf(m.ids)));
    const want = new Set(mine.map((c) => keyOf(c.ids)));
    assert.deepEqual([...got].sort(), [...want].sort(), `${sym.name}: bulunan ${got.size}, beklenen ${want.size}`);
    assert.ok(r.matches.every((m) => m.name === sym.name));
    // şüpheliler başka sembollerin kopyalarının içinde (asla dönüştürülmeyecek kendi kopyası değil)
    for (const s of r.suspicious) {
      assert.ok(!want.has(keyOf(s.ids)), `${sym.name}: kendi kopyası şüpheli (${s.detail})`);
      const host = copies.find((c) => s.ids.every((id) => c.ids.includes(id)));
      assert.ok(host && host.name !== sym.name, `${sym.name}: şüpheli eşleşme bir kopyanın içinde değil`);
      if (s.reason === 'buyuk') assert.equal(s.of, host.name);
    }
  }
});

test('Kabul: kısmen silinmiş semboller dönüştürülmez, "şüpheli" listesine düşer', () => {
  const doc = new CadDocument();
  const tmp = new CadDocument();
  for (const s of SYMBOLS) { ensureSymbolBlock(doc, s.name); ensureSymbolBlock(tmp, s.name); }
  const R = rng(99);
  const full = [], cut = [];
  let i = 0;
  for (const sym of SYMBOLS) {
    if (sym.ents.length < 3) continue;
    for (let k = 0; k < 4; k++, i++) {
      const s = 50 + R() * 400, rot = R() * 6.28, mir = R() < 0.5;
      const parts = explodeEntity(tmp, ins(sym.name, (i % 15) * 2000, Math.floor(i / 15) * 2000, { s, rot, mir }));
      if (k < 2) { full.push({ name: sym.name, ids: doc.addEntities('tam', parts) }); continue; }
      const drop = Math.floor(R() * parts.length);
      cut.push({ name: sym.name, ids: doc.addEntities('kısmi', parts.filter((_, j) => j !== drop)), n: parts.length });
    }
  }
  const library = libraryBlocks(doc);
  const X = buildIndex(doc);
  for (const sym of SYMBOLS) {
    if (sym.ents.length < 3) continue;
    const L = library.find((x) => x.name === sym.name);
    const T = buildTemplate(L.ents, { base: L.base, name: L.name, label: L.label });
    const r = blockify(doc, { template: T, library, index: X });
    const got = new Set(r.matches.map((m) => keyOf(m.ids)));
    for (const c of full.filter((x) => x.name === sym.name)) assert.ok(got.has(keyOf(c.ids)), `${sym.name}: tam kopya bulunamadı`);
    for (const c of cut.filter((x) => x.name === sym.name)) {
      assert.ok(!r.matches.some((m) => m.ids.some((id) => c.ids.includes(id))), `${sym.name}: kısmi kopya dönüştürülecekti`);
      const s = r.suspicious.find((x) => x.reason === 'parca' && x.ids.every((id) => c.ids.includes(id)));
      if (c.ids.length >= Math.max(2, Math.ceil(c.n * 0.5))) assert.ok(s, `${sym.name}: kısmi kopya şüpheli listesinde yok`);
      if (s) assert.ok(!s.convertible);
    }
  }
  // kütüphane kipinde de kısmi kopya kendi sembolü olarak dönüştürülmez
  const rl = blockify(doc, { mode: 'library', library, index: X });
  for (const c of cut) assert.ok(!rl.matches.some((m) => m.name === c.name && m.ids.every((id) => c.ids.includes(id))), `${c.name}: kısmi kopya kütüphane kipinde dönüştürülecekti`);
  for (const c of full) assert.ok(rl.matches.some((m) => m.name === c.name && keyOf(m.ids) === keyOf(c.ids)), `${c.name}: tam kopya kütüphane kipinde yok`);
});

// ---------------------------------------------------------------- yeni blok, öznitelik, tek geri alma

test('Yeni blok: kütüphane dışı örnek, yakındaki yazı → ATTRIB, tek geri alma adımı', () => {
  const doc = new CadDocument();
  const R = rng(5);
  // kütüphanede olmayan bir sembol: üçgen + iç çizgi + yay
  const sym = [
    { type: 'LWPOLYLINE', layer: 'E-X', flag: 1, vertices: [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 2, y: 3 }] },
    { type: 'LINE', layer: 'E-X', startPoint: { x: 2, y: 0 }, endPoint: { x: 2, y: 2 } },
    { type: 'ARC', layer: 'E-X', center: { x: 2, y: 0 }, radius: 1, startAngle: Math.PI, endAngle: 0 },
  ];
  const tmp = new CadDocument();
  tmp.blocks.set('TMP', { name: 'TMP', basePoint: { x: 0, y: 0, z: 0 }, entities: sym });
  const copies = [];
  for (let i = 0; i < 12; i++) {
    const x = i * 100, y = 0, s = 2 + R() * 5, rot = R() * 6, mir = i % 3 === 0;
    const ids = doc.addEntities('k', explodeEntity(tmp, ins('TMP', x, y, { s, rot, mir })));
    // yanına etiket yazısı (her kopyaya bir tane) — sembolün tepesinin biraz üstünde
    const [tx, ty] = apply(mul(translate(x, y), mul(rotate(rot), scale(s, mir ? -s : s))), 2, 4.5);
    const tid = doc.addEntities('y', [{ type: 'TEXT', layer: 'E-YAZI', text: `L${i}`, startPoint: { x: tx, y: ty }, endPoint: { x: tx, y: ty }, textHeight: 0.5 * s, rotation: 0, halign: 0, valign: 0 }])[0];
    copies.push({ ids, tid, s });
  }
  // uzak, ilgisiz yazı öznitelik olmaz
  const far = doc.addEntities('uzak', [{ type: 'TEXT', layer: '0', text: 'NOT', startPoint: { x: 5000, y: 5000 }, textHeight: 1 }])[0];
  const sampleEnts = copies[0].ids.map((id) => doc.items.get(id).e);
  const T = buildTemplate(sampleEnts, { base: [0, 0], name: 'YENI_SEMBOL' });
  assert.equal(identifyTemplate(T, libraryBlocks(doc)), null);
  const r = blockify(doc, { template: T });
  assert.equal(r.matches.length, 12);
  assert.equal(r.suspicious.length, 0);
  const texts = assignTexts(doc, r.matches);
  for (const m of r.matches) assert.equal(texts.get(m.key).length, 1, 'her eşleşmeye bir etiket');
  const blk = blockFromTemplate(T, 'YENI_SEMBOL');
  assert.equal(blk.entities.length, 3);
  const before = doc.items.size, undoN = doc.undoStack.length;
  doc.blocks.set(blk.name, blk);
  let nid = 1e6;
  const plan = planConversion(doc, r.matches, { newId: () => ++nid });
  assert.equal(plan.inserts.length, 12);
  assert.equal(plan.texts, 12);
  assert.equal(plan.entities, 36);
  doc.commit('Bloklaştır', plan.changes);
  assert.equal(doc.undoStack.length, undoN + 1, 'tek geri alma adımı');
  assert.equal(doc.items.size, before - 36 - 12 + 12);
  const inserts = [...doc.items.values()].filter((it) => it.e.type === 'INSERT');
  assert.equal(inserts.length, 12);
  assert.ok(inserts.every((it) => it.e.attribs?.length === 1 && it.e.attribs[0].tag === 'ETIKET' && /^L\d+$/.test(it.e.attribs[0].text)));
  assert.ok(doc.items.has(far));
  // her INSERT patlatılınca eski geometri (ve etiket yazısı) geri gelir
  for (const it of inserts) {
    const parts = explodeEntity(doc, it.e);
    assert.equal(parts.length, 4);
    assert.equal(parts.filter((e) => e.type === 'TEXT').length, 1);
  }
  doc.undo();
  assert.equal(doc.items.size, before);
  assert.equal([...doc.items.values()].filter((it) => it.e.type === 'INSERT').length, 0);
});

test('Örnek yazıları öznitelik tanımı olarak: değişken etiketli kopyalar da bulunur', () => {
  const doc = new CadDocument();
  const ids = [];
  for (let i = 0; i < 5; i++) {
    const x = i * 50, a = i * 0.7;
    const M = mul(translate(x, 0), rotate(a));
    const P = (px, py) => { const [u, v] = apply(M, px, py); return { x: u, y: v }; };
    ids.push(doc.addEntities('k', [
      { type: 'CIRCLE', layer: '0', center: P(0, 0), radius: 3 },
      { type: 'LINE', layer: '0', startPoint: P(-3, 0), endPoint: P(3, 0) },
      { type: 'LINE', layer: '0', startPoint: P(0, 3), endPoint: P(0, 6) },
      { type: 'TEXT', layer: '0', text: `S${i + 1}`, startPoint: P(4, 4), endPoint: P(4, 4), textHeight: 1.5, rotation: a },
    ]));
  }
  const sample = ids[0].map((id) => doc.items.get(id).e);
  // sabit yazı: yalnız "S1" bulunur
  const Tc = buildTemplate(sample, { name: 'A' });
  assert.equal(blockify(doc, { template: Tc, competitors: false }).matches.length, 1);
  // yazı öznitelik: hepsi bulunur, etiketler değerleriyle aktarılır
  const Ta = buildTemplate(sample, { name: 'A', sampleTextsAsAttr: true });
  assert.equal(Ta.attrs.length, 1);
  const r = blockify(doc, { template: Ta, competitors: false });
  assert.equal(r.matches.length, 5);
  const texts = assignTexts(doc, r.matches);
  const vals = r.matches.map((m) => texts.get(m.key).map((x) => `${x.tag}=${x.e.text}`)).flat().sort();
  assert.deepEqual(vals, ['ETIKET=S1', 'ETIKET=S2', 'ETIKET=S3', 'ETIKET=S4', 'ETIKET=S5']);
  const blk = blockFromTemplate(Ta, 'A');
  assert.equal(blk.entities.filter((e) => e.type === 'ATTDEF').length, 1);
  assert.equal(blk.entities.find((e) => e.type === 'ATTDEF').tag, 'ETIKET');
});

test('İçinde fazla nesne olan eşleşme şüphelidir; ölçek aralığı ve ayna seçeneği uygulanır', () => {
  const doc = new CadDocument();
  const tmp = new CadDocument();
  ensureSymbolBlock(tmp, 'VC_TALI_PANO');
  ensureSymbolBlock(tmp, 'VC_SIGORTA');
  const a = doc.addEntities('a', explodeEntity(tmp, ins('VC_SIGORTA', 0, 0, { s: 100 })));
  const b = doc.addEntities('b', explodeEntity(tmp, ins('VC_SIGORTA', 1000, 0, { s: 100, rot: 1 })));
  const c = doc.addEntities('c', explodeEntity(tmp, ins('VC_SIGORTA', 2000, 0, { s: 300, mir: true })));
  // b'nin içine kısa bir çizgi
  doc.addEntities('fazla', [{ type: 'LINE', layer: '0', startPoint: { x: 995, y: 0 }, endPoint: { x: 1003, y: 4 } }]);
  const T = buildTemplate(SYMBOLS.find((s) => s.name === 'VC_SIGORTA').ents, { name: 'VC_SIGORTA' });
  const r = blockify(doc, { template: T, library: [] });
  assert.deepEqual(r.matches.map((m) => keyOf(m.ids)).sort(), [keyOf(a), keyOf(c)].sort());
  assert.equal(r.suspicious.length, 1);
  assert.equal(r.suspicious[0].reason, 'ic');
  assert.ok(r.suspicious[0].convertible);
  assert.equal(keyOf(r.suspicious[0].ids), keyOf(b));
  // ölçek sınırı: yalnız 50..150
  assert.equal(blockify(doc, { template: T, library: [], scaleMin: 50, scaleMax: 150, interior: false }).matches.length, 2);
  // ayna kapalı: aynalı kopya (simetrik sigorta sembolü aynasız dönüşümle de tutar) yine bulunur
  const rm = blockify(doc, { template: T, library: [], mirror: false, interior: false });
  assert.equal(rm.matches.length, 3);
  assert.ok(rm.matches.every((m) => !m.mir));
});

test('Asimetrik sembolde ayna kapalıyken aynalı kopya bulunmaz; dönme ve ayna bilgisi doğrudur', () => {
  const doc = new CadDocument();
  const tmp = new CadDocument();
  ensureSymbolBlock(tmp, 'VC_ANAHTAR_KOMUTATOR');
  const n = doc.addEntities('n', explodeEntity(tmp, ins('VC_ANAHTAR_KOMUTATOR', 0, 0, { s: 10, rot: 0.5 })));
  const m = doc.addEntities('m', explodeEntity(tmp, ins('VC_ANAHTAR_KOMUTATOR', 100, 0, { s: 10, rot: 0.5, mir: true })));
  const T = buildTemplate(SYMBOLS.find((s) => s.name === 'VC_ANAHTAR_KOMUTATOR').ents, { name: 'VC_ANAHTAR_KOMUTATOR' });
  const r1 = blockify(doc, { template: T, library: [], mirror: false });
  assert.deepEqual(r1.matches.map((x) => keyOf(x.ids)), [keyOf(n)]);
  const r2 = blockify(doc, { template: T, library: [] });
  assert.equal(r2.matches.length, 2);
  const mm = r2.matches.find((x) => keyOf(x.ids) === keyOf(m));
  assert.equal(mm.mir, true);
  const nn = r2.matches.find((x) => keyOf(x.ids) === keyOf(n));
  assert.ok(Math.abs(nn.rot - 0.5) < 1e-9 && Math.abs(nn.s - 10) < 1e-9 && !nn.mir);
  const e = insertFor(nn);
  assert.ok(Math.abs(e.insertionPoint.x) < 1e-9 && Math.abs(e.insertionPoint.y) < 1e-9);
});

test('matchTemplate: varsayım bütçesi aşılınca truncated', () => {
  const { doc } = fixture(40, 3);
  const T = buildTemplate(SYMBOLS[0].ents, { name: SYMBOLS[0].name });
  const r = matchTemplate(T, buildIndex(doc), { maxHypotheses: 5 });
  assert.equal(r.truncated, true);
});
