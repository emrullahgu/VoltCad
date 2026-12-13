// Sanal kablolama (src/cabinet/vwire.js) + src/cabinet.js uç / kanal API'si: güzergâh grafiği, erişim, Dijkstra, paylar,
// 40 telli örnek pano (elle ölçülen yol ±1 mm), TEL.YOL / TEL.YERSIZ, renk / kesit / yüksük, şema → bağlantı, tel listesi
// raporu (XLSX + PDF) ve kaplama. Örnek pano ve katalog kayıtları jenerik / kurgusaldır.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLayout, manualEnclosure, packRail, ductGeometry, pinSide, terminalPosition, poleCount, plateOrigin, PIN_RULE,
} from '../src/cabinet.js';
import {
  DEFAULTS, CODES, REFS, normalizeSettings, buildRouteGraph, accessCandidates, shortestRoute, simplify, cabinetModel, resolveEnd, routeAll,
  connectionsFromSchemNet, wireColor, wireSection, ferruleFor, wireListRows, WIRELIST_FORM, WIRELIST_FIELDS, overlayEntities, isOverlay,
  summaryText, endLabel, normTag, LAYER, ACI,
} from '../src/cabinet/vwire.js';
import { buildSchemNet } from '../src/schemnet.js';
import { normalizeForm, buildReport, reportsXlsx, reportPdf } from '../src/reports.js';
import { makeProject } from './schemnet-fixture.js';

const near = (a, b, tol = 1e-6, msg = '') => assert.ok(Math.abs(a - b) <= tol, `${msg} beklenen ${b}, bulunan ${a}`);
const dev = (tag, w, poles, o = {}) => ({ key: tag, tag, label: tag, w, h: 90, d: 70, group: tag, mount: 'rail', role: '', poles, clearance: {}, wires: [], ...o });

// ---------------------------------------------------------------- src/cabinet.js API

test('uç yüzü (IEC 60947-1 Ek L kuralı) ve kutup sayısı', () => {
  for (const n of ['1', '3', '5', '13', '21', '95', 'A1', 'X1', 'L1', 'N', 'L+']) assert.equal(pinSide(n), 't', n);
  for (const n of ['2', '4', '6', '14', '22', '96', 'A2', 'X2', 'T1', 'U', 'W2', "N'"]) assert.equal(pinSide(n), 'b', n);
  for (const n of ['PE', '', null, 'I0.0']) assert.equal(pinSide(n), null, String(n));
  assert.equal(poleCount({ poles: 3 }), 3);
  assert.equal(poleCount({ poles: 0, modules: 2 }), 2);
  assert.equal(poleCount({}), 1);
});

test('terminalPosition: kural, katalog uç tablosu ve öğe uç tablosu', () => {
  const p = { tag: '-Q1', x: 100, y: 200, w: 52.5, h: 90, d: 70, poles: 3, mount: 'rail' };
  // kutup 2 (uç 3/4): x = 100 + 1,5·17,5 = 126,25; üst y = 200 + 90 − 6 = 284; alt 206; z = 7,5 + 0,6·70 = 49,5
  assert.deepEqual(terminalPosition(p, '3'), { name: '3', x: 126.25, y: 284, z: 49.5, side: 't', src: 'kural' });
  assert.deepEqual(terminalPosition(p, '4'), { name: '4', x: 126.25, y: 206, z: 49.5, side: 'b', src: 'kural' });
  // bobin ucu ve bilinmeyen: ortada; yüzü bilinmeyen dikey ortada
  assert.equal(terminalPosition(p, 'A1').x, 126.25);
  assert.deepEqual([terminalPosition(p, 'PE').y, terminalPosition(p, 'PE').side], [245, null]);
  // N: son kutup; T2 (kontaktör çıkışı): kutup 2, alt
  assert.equal(terminalPosition({ ...p, poles: 4, w: 70 }, 'N').x, 100 + 3.5 * 17.5);
  assert.deepEqual([terminalPosition(p, 'T2').x, terminalPosition(p, 'T2').side], [126.25, 'b']);
  // plaka cihazı: z = 0,6·d (ray yok); ray yüksekliği 15
  assert.equal(terminalPosition({ ...p, mount: 'plate', d: 100 }, '1').z, 60);
  assert.equal(terminalPosition(p, '1', { railH: 15 }).z, 57);
  // katalog uç tablosu (cihaz sol alt köşesinden) — kurgusal kayıt
  const rec = { mech: { terminals: [{ name: 'L+', x: 10, y: 84, side: 't' }, { n: 'Q0', x: 12, y: 5, z: 30 }] } };
  assert.deepEqual(terminalPosition(p, 'l+', { rec }), { name: 'l+', x: 110, y: 284, z: 49.5, side: 't', src: 'katalog' });
  assert.deepEqual(terminalPosition(p, 'Q0', { rec }), { name: 'Q0', x: 112, y: 205, z: 37.5, side: null, src: 'katalog' });
  // öğe üzerindeki mutlak uç tablosu önce gelir
  assert.equal(terminalPosition({ ...p, pins: { 1: { x: 1, y: 2, side: 'b' } } }, '1', { rec }).src, 'öğe');
  assert.equal(PIN_RULE.inset, 6);
});

test('ductGeometry: buildLayout kanallarının orta çizgileri, genişlik ve derinlik', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  const G = ductGeometry(L);
  // plaka 530×730; dikey kanal 60×80 (x 10…70, orta 40); yatay kanallar 40×60 (H0 680…720, orta 700)
  assert.deepEqual(G.map((d) => [d.id, d.orient, d.x0, d.y0, d.x1, d.y1, d.width, d.depth]), [
    ['V1', 'v', 40, 10, 40, 720, 60, 80], ['V2', 'v', 490, 10, 490, 720, 60, 80],
    ['H0', 'h', 70, 700, 460, 700, 40, 60], ['H1', 'h', 70, 530, 460, 530, 40, 60], ['H2', 'h', 70, 360, 460, 360, 40, 60], ['H3', 'h', 70, 190, 460, 190, 40, 60],
  ]);
  assert.equal(G[2].area, 2016);
  assert.deepEqual(plateOrigin({ layout: L }), { x: 35, y: 35 });
  assert.deepEqual(ductGeometry(null), []);
});

// ---------------------------------------------------------------- güzergâh grafiği

test('buildRouteGraph: yatay × dikey kavşak (orta çizgi uzatılır), uç uca kanallar, ek düğümler', () => {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  const G = buildRouteGraph(ductGeometry(L));
  // 4 yatay × 2 dikey = 8 kavşak + dikey kanal uçları (y = 10, 720) → 12 düğüm
  assert.equal(G.nodes.length, 12);
  assert.ok(G.nodeAt(40, 700) != null && G.nodeAt(490, 190) != null, 'kavşak düğümleri');
  assert.ok(G.nodeAt(70, 700) == null, 'yatay orta çizgi dikey kanal eksenine uzatıldı');
  // yatay kenar uzunlukları: 40 → 490 = 450
  const h0 = G.edges.filter((e) => e.duct === 'H0');
  assert.equal(h0.length, 1); near(h0[0].len, 450);
  // uç uca iki yatay kanal (0,5 mm aralık, tol 1): birleştirme kenarı ikinci kanala ait
  const A = { id: 'A', orient: 'h', x: 0, y: 0, w: 100, h: 40, x0: 0, y0: 20, x1: 100, y1: 20, depth: 60 };
  const B = { id: 'B', orient: 'h', x: 100.5, y: 0, w: 100, h: 40, x0: 100.5, y0: 20, x1: 200.5, y1: 20, depth: 60 };
  const G2 = buildRouteGraph([A, B], { points: [{ duct: 'A', x: 50, y: 20 }] });
  assert.equal(G2.nodes.length, 5);
  assert.equal(G2.edges.find((e) => e.a === G2.nodeAt(100, 20) && e.b === G2.nodeAt(100.5, 20)).duct, 'B');
  // 5 mm aralık → bağlanmaz
  assert.equal(buildRouteGraph([A, { ...B, x: 105, x0: 105, x1: 205 }]).edges.length, 2);
});

test('accessCandidates: üst/alt yüz, yüzü bilinmeyen uç, dikey kanala yatay erişim, maxReach', () => {
  const D = ductGeometry(buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {}));
  const top = accessCandidates({ x: 100, y: 654, side: 't' }, D);
  assert.deepEqual(top.map((a) => [a.duct, a.x, a.y, a.dist, a.plan, a.dir]), [['H0', 100, 700, 26, 46, 'y']]);
  const bot = accessCandidates({ x: 100, y: 576, side: 'b' }, D);
  assert.deepEqual(bot.map((a) => [a.duct, a.plan]), [['H1', 46]]);
  assert.deepEqual(accessCandidates({ x: 100, y: 615, side: null }, D).map((a) => a.duct), ['H0', 'H1']);
  // yatay kanal kapsamı dışında (x = 30, dikey kanal üstünde): dikey kanala yatay erişim
  const v = accessCandidates({ x: 30, y: 615, side: 't' }, D);
  assert.deepEqual(v.map((a) => [a.duct, a.x, a.y, a.dist, a.plan, a.dir]), [['V1', 40, 615, 0, 10, 'x']]);
  assert.deepEqual(accessCandidates({ x: 100, y: 654, side: 't' }, D, { maxReach: 20 }), []);
});

test('shortestRoute: kıvrım ve geçiş payları yol seçimine girer; simplify', () => {
  // kare halka: alttan iki yol — sol yol kısa ama 2 geçişli; ayar: geçiş payı çok büyükse uzun yol seçilir
  const mk = (id, orient, x, y, w, h) => ({ id, orient, x, y, w, h, x0: orient === 'h' ? x : x + w / 2, y0: orient === 'h' ? y + h / 2 : y, x1: orient === 'h' ? x + w : x + w / 2, y1: orient === 'h' ? y + h / 2 : y + h, depth: 60 });
  const D = [mk('B', 'h', 0, 0, 200, 20), mk('L', 'v', -20, 0, 20, 100), mk('T', 'h', 0, 80, 200, 20)];
  const G = buildRouteGraph(D, { points: [{ duct: 'B', x: 50, y: 10 }, { duct: 'T', x: 60, y: 90 }] });
  const s = normalizeSettings({ zMode: '2d' });
  const A = { pin: { x: 50, y: 30, z: 0 }, acc: [{ duct: 'B', x: 50, y: 10, plan: 20, dir: 'y', depth: 60, node: G.nodeAt(50, 10) }] };
  const B = { pin: { x: 60, y: 60, z: 0 }, acc: [{ duct: 'T', x: 60, y: 90, plan: 30, dir: 'y', depth: 60, node: G.nodeAt(60, 90) }] };
  const R = shortestRoute(G, A, B, s);
  // plan = 20 + (50 + 80 + 70) + 30 = 250 (sol dikey kanaldan; eksen x = −10) → 20+60+80+70+30 = 260
  // maliyet = 260 + 2·15 (giriş) + 4·5 (kıvrım) + 2·2 (geçiş) = 314
  near(R.cost, 314);
  assert.equal(R.kind, 'kanal');
  assert.deepEqual(R.edges.map((e) => G.edges[e].duct), ['B', 'L', 'T']);
  // köprü serbestse ve kısaysa köprü
  const J = shortestRoute(G, A, { ...B, pin: { x: 60, y: 30, z: 0 } }, s, { jumper: true });
  assert.deepEqual([J.kind, J.cost], ['ray', 10]);
  // erişim yoksa (köprü de yoksa) null
  assert.equal(shortestRoute(G, { ...A, acc: [] }, B, s), null);
  assert.deepEqual(simplify([[0, 0], [0, 0], [0, 5], [0, 10], [5, 10], [10, 10]]), [[0, 0], [0, 10], [10, 10]]);
});

// ---------------------------------------------------------------- 40 telli örnek pano (elle ölçülen yol)

// Jenerik örnek pano: 600×800×250 duvar tipi; 3 ray (y = 615, 445, 275; x 80…450); kanallar yukarıdaki ductGeometry testinde.
// Ray 1: -Q1 (3K, 52,5) -F1…-F4 (1K, 17,5) -K1 -K2 (3K kontaktör, 45) · Ray 2: -K3 (45) -A1 (kurgusal PLC, 90) -T1 (kurgusal
// güç kaynağı, 54) · Ray 3 (klemens rayı): -X1:1…12 (5,2 mm, derinlik 45).
const CAT = {
  'ornek-plc': { id: 'ornek-plc', mech: { terminals: [{ name: 'L+', x: 10, y: 84, side: 't' }, { name: 'M', x: 20, y: 84, side: 't' }, { name: 'Q0', x: 10, y: 6, side: 'b' }, { name: 'Q1', x: 20, y: 6, side: 'b' }, { name: 'Q2', x: 30, y: 6, side: 'b' }] } },
  'ornek-psu': { id: 'ornek-psu', mech: { terminals: [{ name: 'L', x: 8, y: 84, side: 't' }, { name: 'N', x: 18, y: 84, side: 't' }, { name: '24V+', x: 36, y: 6, side: 'b' }, { name: '0V', x: 46, y: 6, side: 'b' }] } },
};
function samplePanel() {
  const L = buildLayout(manualEnclosure({ W: 600, H: 800, D: 250 }), {});
  L.rails[2].role = 'X';
  const items = [
    dev('-Q1', 52.5, 3, { wires: [{ S: 16, n: 5, feed: true }] }), dev('-F1', 17.5, 1, { wires: [{ S: 2.5, n: 3 }] }), dev('-F2', 17.5, 1, { wires: [{ S: 2.5, n: 3 }] }),
    dev('-F3', 17.5, 1, { wires: [{ S: 1.5, n: 3 }] }), dev('-F4', 17.5, 1), dev('-K1', 45, 3), dev('-K2', 45, 3),
    dev('-K3', 45, 3, { group: 'r2' }), dev('-A1', 90, 0, { catalogId: 'ornek-plc', group: 'r2' }), dev('-T1', 54, 0, { catalogId: 'ornek-psu', group: 'r2' }),
    ...Array.from({ length: 12 }, (_, i) => dev(`-X1:${i + 1}`, 5.2, 1, { h: 50, d: 45, role: 'X', group: 'X' })),
  ];
  // ray 1 dolunca ray 2'ye: grup r2 ayrı tutulur; ray 1'e sığmaması için -K3 sabitlenir
  const pack = packRail(items, L.rails, { pins: { '-K3': { rail: 1, x: 0 }, '-A1': { rail: 1, x: 45 }, '-T1': { rail: 1, x: 135 } } });
  return { L, pack, M: cabinetModel({ layout: L, pack }, { lookup: (id) => CAT[id] || null }) };
}
const E = (tag, pin) => {
  const m = /^(-X\d+):(\d+)$/.exec(tag);
  return m ? { ref: tag, tag: m[1], term: m[2], pin } : { ref: `${tag}:${pin}`, tag, pin, term: null };
};
// 40 bağlantı: [kaynak DT, uç, hedef DT, uç, potansiyel türü]
const CONNS = [
  ['-Q1', '2', '-F1', '1', 'L'], ['-Q1', '2', '-F2', '1', 'L'], ['-Q1', '4', '-F3', '1', 'L'], ['-Q1', '6', '-F4', '1', 'L'],
  ['-F1', '2', '-X1:1', '1', 'L'], ['-F2', '2', '-X1:2', '1', 'L'], ['-F3', '2', '-X1:3', '1', 'L'], ['-F4', '2', '-X1:4', '1', 'L'],
  ['-Q1', '2', '-K1', '1', 'L'], ['-Q1', '4', '-K1', '3', 'L'], ['-Q1', '6', '-K1', '5', 'L'], ['-K1', '2', '-X1:5', '1', 'L'],
  ['-K1', '4', '-X1:6', '1', 'L'], ['-K1', '6', '-X1:7', '1', 'L'], ['-K1', '1', '-K2', '1', 'L'], ['-K1', '3', '-K2', '3', 'L'],
  ['-K1', '5', '-K2', '5', 'L'], ['-K2', '2', '-X1:8', '1', 'L'], ['-K2', '4', '-X1:9', '1', 'L'], ['-K2', '6', '-X1:10', '1', 'L'],
  ['-F1', '1', '-F2', '1', 'L'], ['-F2', '1', '-F3', '1', 'L'], ['-F4', '2', '-T1', 'L', 'L'], ['-T1', 'N', '-X1:11', '1', 'N'],
  ['-T1', '24V+', '-A1', 'L+', 'DCP'], ['-T1', '0V', '-A1', 'M', 'DCM'], ['-A1', 'Q0', '-K1', 'A1', 'DCP'], ['-A1', 'Q1', '-K2', 'A1', 'DCP'],
  ['-A1', 'Q2', '-K3', 'A1', 'DCP'], ['-K1', 'A2', '-X1:12', '1', 'DCM'], ['-K2', 'A2', '-X1:12', '2', 'DCM'], ['-K3', 'A2', '-K2', 'A2', 'DCM'],
  ['-X1:1', '2', '-X1:2', '2', 'L'], ['-X1:5', '2', '-K3', '1', 'L'], ['-X1:6', '2', '-K3', '3', 'L'], ['-X1:7', '2', '-K3', '5', 'L'],
  ['-K3', '2', '-X1:9', '2', 'L'], ['-K3', 'A1', '-K3', '13', 'DCP'], ['-K2', 'A1', '-K3', '14', 'DCP'], ['-T1', '24V+', '-X1:11', '2', 'DCP'],
].map(([a, pa, b, pb, potType], i) => ({ key: `W${i + 1}`, no: String(i + 1), from: E(a, pa), to: E(b, pb), potType, potential: potType }));

/**
 * Elle ölçüm (bağımsız kapalı biçim): uç koordinatları cihaz konumundan, yol kanal orta çizgilerinden.
 * Yatay kanal eksenleri y = 700, 530, 360, 190 (H0…H3); dikey eksenler x = 40 / 490; ray r'nin üst ucu H_r'ye, alt ucu H_(r+1)'e iner.
 * Aynı kanal: |xa − xb|, 2 kıvrım · farklı kanal: dikey fark + min(sol, sağ) yatay, 4 kıvrım, 2 geçiş ·
 * aynı ray / aynı yüz ve |dx| ≤ 30: ray kenarı köprüsü. z bacağı |z_uç − 30| (kanal 40×60 → yarı derinlik 30).
 */
function handLength(placed, c, s = DEFAULTS) {
  const Y = [700, 530, 360, 190];
  const at = (end) => {
    const tag = end.term ? `${end.tag}:${end.term}` : end.tag;
    const p = placed.find((q) => q.tag === tag);
    const cat = CAT[p.catalogId]?.mech.terminals.find((t) => t.name === end.pin);
    const z = 7.5 + 0.6 * p.d;
    if (cat) return { x: p.x + cat.x, y: p.y + cat.y, z, side: cat.side, rail: p.rail };
    const side = /^\d+$/.test(end.pin) ? (+end.pin.slice(-1) % 2 ? 't' : 'b') : end.pin === 'A1' ? 't' : 'b';
    const P = p.poles || 1;
    const k = /^\d+$/.test(end.pin) && +end.pin <= 2 * P ? Math.ceil(+end.pin / 2) : null;
    return { x: k ? p.x + (k - 0.5) * p.w / P : p.x + p.w / 2, y: side === 't' ? p.y + p.h - 6 : p.y + 6, z, side, rail: p.rail };
  };
  const a = at(c.from), b = at(c.to);
  if (a.rail === b.rail && a.side === b.side && Math.abs(a.y - b.y) < 1e-9 && Math.abs(a.x - b.x) <= 30) {
    return Math.abs(a.x - b.x) + Math.abs(a.z - b.z) + 2 * s.endReserve;
  }
  const ia = a.side === 't' ? a.rail : a.rail + 1, ib = b.side === 't' ? b.rail : b.rail + 1;
  const acc = Math.abs(Y[ia] - a.y) + Math.abs(Y[ib] - b.y);
  const z = Math.abs(a.z - 30) + Math.abs(b.z - 30);
  if (ia === ib) {
    const dx = Math.abs(a.x - b.x);
    return acc + dx + z + 2 * s.entry + (dx > 1e-9 ? 2 : 0) * s.bend + 2 * s.endReserve;
  }
  const hor = Math.min(Math.abs(a.x - 40) + Math.abs(b.x - 40), Math.abs(a.x - 490) + Math.abs(b.x - 490));
  return acc + Math.abs(Y[ia] - Y[ib]) + hor + z + 2 * s.entry + 4 * s.bend + 2 * s.transition + 2 * s.endReserve;
}

test('örnek pano: 40 telin boyu elle ölçülen yolla ±1 mm (kabul ölçütü)', () => {
  const { L, pack, M } = samplePanel();
  assert.equal(pack.unplaced.length, 0);
  assert.deepEqual(pack.placed.filter((p) => p.rail === 0).map((p) => [p.tag, p.x]), [['-Q1', 80], ['-F1', 132.5], ['-F2', 150], ['-F3', 167.5], ['-F4', 185], ['-K1', 202.5], ['-K2', 247.5]]);
  near(pack.placed.find((p) => p.tag === '-X1:5').x, 100.8);
  assert.equal(L.rails.length, 3);
  const R = routeAll(M, CONNS);
  assert.equal(CONNS.length, 40);
  assert.equal(R.wires.length, 40, JSON.stringify(R.findings));
  // tek bulgu türü: ikiden çok tel alan uçlar (TEL.UC) — -Q1:2 (W1, W2, W9) ve -F2:1 (W2, W21, W22)
  assert.deepEqual(R.findings.map((f) => [f.code, f.data.pin, f.data.n]), [['TEL.UC', '-Q1:2', 3], ['TEL.UC', '-F2:1', 3]]);
  for (const c of CONNS) {
    const w = R.wires.find((x) => x.key === c.key);
    const exp = handLength(pack.placed, c);
    assert.ok(Math.abs(w.length - exp) <= 1, `${c.key} ${w.from.ref} → ${w.to.ref}: ${w.length} ≠ ${exp}`);
    // döküm tutarlı: plan + z + paylar = ham boy
    const P = w.parts;
    near(P.plan + P.z + P.entries * 15 + P.bends * 5 + P.transitions * 2 + 2 * 20, w.raw, 0.11, c.key);
  }
  // elle ayrıntılı ölçülen dört tel:
  const L1 = (k) => R.wires.find((w) => w.key === k);
  // W1 -Q1:2 (x 88,75; y 576; alt) → H1 46 ↓; sol dikey 48,75; 530→700 170; 40→141,25 101,25; ↓ 46 → plan 412;
  //    z 2·|49,5 − 30| = 39; giriş 2·15; 4 kıvrım 20; 2 geçiş 4; uç 40 → 545
  assert.equal(L1('W1').length, 545);
  assert.deepEqual(L1('W1').ducts, ['H1', 'V1', 'H0']);
  assert.deepEqual(L1('W1').path, [[88.75, 576], [88.75, 530], [40, 530], [40, 700], [141.25, 700], [141.25, 654]]);
  // W12 -K1:2 (x 210; y 576) → H1 46; -X1:5 üst (x 103,4; y 294) → H2 66; dikey 170; yatay 170 + 63,4; z 19,5 + 4,5 → 633,4
  assert.equal(L1('W12').length, 633.4);
  // W21 -F1:1 → -F2:1: aynı ray, üst yüz, 17,5 mm → ray kenarı köprüsü 17,5 + 40 = 57,5
  assert.deepEqual([L1('W21').length, L1('W21').kind, L1('W21').parts.bends], [57.5, 'ray', 0]);
  // W33 -X1:1 alt → -X1:2 alt: 5,2 + 40 = 45,2
  assert.equal(L1('W33').length, 45.2);
  // W15 -K1:1 → -K2:1: 45 mm > 30 → H0 kanalından: 2·46 + 45 + 39 + 30 + 10 + 40 = 256
  assert.deepEqual([L1('W15').length, L1('W15').kind], [256, 'kanal']);
  // özet
  near(R.summary.total, R.wires.reduce((t, w) => t + w.length, 0), 0.2);
  assert.equal(R.summary.count, 40);
  assert.ok(summaryText(R)[0].startsWith('40 tel'));
});

test('örnek pano: nitelikler — kesit, renk (IEC 60204-1 md. 13.2), yüksük / ikiz yüksük, uç tipi, yuvarlama, 2B', () => {
  const { M } = samplePanel();
  const R = routeAll(M, CONNS);
  const w = (k) => R.wires.find((x) => x.key === k);
  // güç: ana şalter (-Q1, besleme 16 mm²) çıkış ucuyla aynı dağıtım düğümündeki teller besleme kesitini alır —
  // W1 -Q1:2 → -F1:1, zincir W21 -F1:1 → -F2:1, W22 -F2:1 → -F3:1, W4 -Q1:6 → -F4:1, W15 -K1:1 → -K2:1
  for (const k of ['W1', 'W2', 'W4', 'W9', 'W15', 'W21', 'W22']) assert.deepEqual([w(k).cs, w(k).csSrc], [16, 'besleme kesiti (dağıtım)'], k);
  // giden devre: cihazın devre kesiti (F1: 2,5); F4 devre kesiti yok → powerCs 1,5
  assert.deepEqual([w('W5').cs, w('W5').csSrc], [2.5, 'devre kesiti']);
  assert.deepEqual([w('W8').cs, w('W8').csSrc], [1.5, 'varsayılan (güç)']);
  assert.deepEqual([w('W25').cs, w('W25').csSrc], [0.75, 'varsayılan (kumanda)']);
  assert.equal(w('W1').color, 'BK'); assert.equal(w('W24').color, 'BU'); assert.equal(w('W25').color, 'BU');
  // -Q1:2 üç tele bağlı → ikiz yüksük yetmez (uygun değil + TEL.UC); -F1:1 iki tel → ikiz yüksük
  assert.deepEqual([w('W1').from.ferrule.end, w('W1').from.ferrule.ferrule, w('W1').from.ferrule.over], ['uygun değil (3 tel)', '', true]);
  assert.equal(w('W1').to.ferrule.end, 'ikiz yüksük');
  assert.match(w('W1').to.ferrule.ferrule, /^2×16 mm² \/ 12 mm \(mavi\)$/);
  assert.match(w('W5').from.ferrule.ferrule, /^2,5 mm² \/ 8 mm \(mavi\)$/);
  assert.equal(w('W25').to.ferrule.end, 'yüksük');
  assert.match(w('W25').to.ferrule.ferrule, /0,75 mm² \/ 8 mm \(gri\)/);
  // tek telli iletken → çıplak uç; yuvarlama 10 mm (yukarı)
  const R2 = routeAll(M, CONNS, { conductor: 'tek', roundTo: 10 });
  const x = R2.wires.find((q) => q.key === 'W12');
  assert.deepEqual([x.from.ferrule.end, x.length], ['çıplak', 640]);
  // 2B: z bacağı yok → W1 = 545 − 39
  assert.equal(routeAll(M, CONNS, { zMode: '2d' }).wires.find((q) => q.key === 'W1').length, 506);
  // köprü kapalı → W21 kanaldan: 2·46 + 17,5 + 39 + 30 + 10 + 40 = 228,5
  assert.equal(routeAll(M, CONNS, { jumperMax: 0 }).wires.find((q) => q.key === 'W21').length, 228.5);
  // şemadaki renk ve kesit önceliklidir
  const R3 = routeAll(M, [{ ...CONNS[0], color: 'gnye', cs: '1,5' }]);
  assert.deepEqual([R3.wires[0].color, R3.wires[0].cs, R3.wires[0].colorSrc], ['GNYE', 1.5, 'şema']);
});

test('TEL.YOL: kanala ulaşamayan uç, kanallar arasında yol yok; TEL.YERSIZ ve saha bağlantısı', () => {
  const { M } = samplePanel();
  const R = routeAll(M, CONNS.slice(0, 3), { maxReach: 10 }); // Q1:2 ile yandaki dikey kanal arası 18,75 mm
  assert.equal(R.wires.length, 0);
  assert.equal(R.findings.length, 3);
  assert.ok(R.findings.every((f) => f.code === 'TEL.YOL' && f.severity === 'warning'));
  assert.match(R.findings[0].message, /-Q1:2 ve -F1:1: uç bir kablo kanalına ulaşamıyor/);
  // kopuk kanallar: iki ayrı yatay kanal
  const mk = (id, y) => ({ id, orient: 'h', x: 0, y, w: 200, h: 40, x0: 0, y0: y + 20, x1: 200, y1: y + 20, depth: 60 });
  const M2 = cabinetModel({ ducts: [mk('A', 0), mk('B', 300)], devices: [dev('-K1', 45, 3, { x: 10, y: 100, rail: 0 }), dev('-K2', 45, 3, { x: 100, y: 100, rail: 0 })] });
  const R2 = routeAll(M2, [{ key: 'k', from: E('-K1', '1'), to: E('-K2', '2') }]);
  assert.deepEqual(R2.findings.map((f) => f.code), ['TEL.YOL']);
  assert.match(R2.findings[0].message, /kanallar arasında yol yok/);
  assert.equal(R2.skipped[0].reason, 'yol');
  // aynı kanal: K1:2 (alt → A) ile K2:2 (alt → A) yönlenir
  const R3 = routeAll(M2, [{ key: 'k', from: E('-K1', '2'), to: E('-K2', '2') }]);
  assert.equal(R3.wires.length, 1);
  // pano dışı cihaz: TEL.YERSIZ (bilgi); klemens → pano dışı = saha kablosu (bulgu yok); iki ucu da yoksa yok sayılır
  const R4 = routeAll(M, [{ key: 'a', from: E('-K1', '1'), to: E('-M9', 'U1') }, { key: 'b', from: E('-X1:3', '2'), to: E('-M9', 'V1') }, { key: 'c', from: E('-Z1', '1'), to: E('-Z2', '1') }]);
  assert.deepEqual(R4.findings.map((f) => [f.code, f.severity]), [['TEL.YERSIZ', 'info']]);
  assert.equal(R4.external.length, 2);
  assert.ok(R4.external[1].field);
  assert.deepEqual(Object.keys(CODES), ['YOL', 'UC', 'YERSIZ']);
  // konum süzgeci: farklı konumdaki uç alınmaz
  const loc = routeAll(M, [{ ...CONNS[0], from: { ...CONNS[0].from, location: 'TP2' } }], { location: 'TP1' });
  assert.equal(loc.wires.length + loc.findings.length, 0);
});

test('çözümleme: etiket normalleştirme, klemens ucu, uç etiketi', () => {
  const { M } = samplePanel();
  assert.equal(normTag(' -k1 '), '-K1');
  const r = resolveEnd(M, { tag: '-x1', term: '5', pin: '2' });
  assert.equal(r.dev.tag, '-X1:5');
  assert.deepEqual([r.pin.side, r.pin.y], ['b', 256]);
  assert.equal(resolveEnd(M, { tag: '-K9', pin: '1' }), null);
  assert.equal(endLabel({ ref: '-X1:3', tag: '-X1', term: '3', pin: '2' }), '-X1:3 (alt)');
  assert.equal(endLabel({ ref: '-K1:A1', tag: '-K1', pin: 'A1', term: null }), '-K1:A1');
});

test('renk, kesit, yüksük yardımcıları ve ayarlar', () => {
  assert.equal(wireColor('PE').code, 'GNYE'); assert.equal(wireColor('PEN').code, 'GNYE'); assert.equal(wireColor('N').code, 'BU');
  assert.equal(wireColor('L').code, 'BK'); assert.equal(wireColor('DCM').code, 'BU'); assert.equal(wireColor('SIG').code, 'RD');
  assert.equal(wireColor('', '', { controlColor: 'OG' }).code, 'OG');
  assert.equal(wireColor('L', 'rd').code, 'RD');
  assert.deepEqual(wireSection('L', '', 4), { cs: 4, src: 'devre kesiti' });
  assert.deepEqual(wireSection('SIG', '', 4), { cs: 0.75, src: 'varsayılan (kumanda)' });
  assert.deepEqual(wireSection('L', '2,5'), { cs: 2.5, src: 'şema' });
  assert.equal(ferruleFor(1).ferrule, '1 mm² / 8 mm (kırmızı)');
  assert.equal(ferruleFor(3).ferrule, '4 mm² / 10 mm (gri)', 'tablo dışı kesit → bir üst kesit');
  assert.equal(ferruleFor(35).end, 'pabuç');
  assert.equal(ferruleFor(16, { lugFrom: 16 }).end, 'pabuç');
  assert.deepEqual([ferruleFor(1.5, { twin: true }).end, ferruleFor(1.5, { twin: true }).strip], ['ikiz yüksük', 9]);
  const s = normalizeSettings({ entry: '20', bend: -1, zMode: '3d', conductor: 'tek', controlColor: 'og', location: ' TP1 ', bozuk: 1 });
  assert.deepEqual([s.entry, s.bend, s.zMode, s.conductor, s.controlColor, s.location, s.bozuk], [20, DEFAULTS.bend, '2.5d', 'tek', 'OG', 'TP1', undefined]);
  assert.equal(ACI.GNYE, 92);
});

// ---------------------------------------------------------------- şema → bağlantı

test('connectionsFromSchemNet: doğrudan tel uçları, zincirlenen T bağlantıları, kesinti / PE sembolleri atlanır', () => {
  const { doc } = makeProject();
  const C = connectionsFromSchemNet(buildSchemNet(doc));
  const keyOf = (c) => `${c.from.ref}#${c.from.pin}→${c.to.ref}#${c.to.pin}`;
  assert.deepEqual(C.map(keyOf).sort(), [
    '-H1:X2#X2→-K1:A2#A2', '-K1:3#3→-X1:1#1', '-K1:4#4→-H1:X1#X1', '-S1:4#4→-K1:A1#A1', '-X1:1#2→-S1:3#3',
  ]);
  const d = C.filter((c) => c.derived).map(keyOf).sort();
  assert.deepEqual(d, ['-H1:X2#X2→-K1:A2#A2', '-K1:3#3→-X1:1#1'], 'W5 / W7 T bağlantıları zincirlenir');
  const x = C.find((c) => c.from.ref === '-X1:1');
  assert.deepEqual([x.from.tag, x.from.term, x.from.pin, x.potential, x.potType], ['-X1', '1', '2', 'L1', 'L']);
  assert.ok(!C.some((c) => /↯|PE/.test(c.from.ref + c.to.ref)), 'kesinti noktası ve PE sembolü fiziksel uç değil');
  assert.deepEqual(connectionsFromSchemNet(null), []);
  // tel verisi (no, renk, kesit) bağlantıya geçer
  const sn = { signals: [{ key: 'S1', name: 'A', potential: { name: 'A', type: 'SIG' }, pins: [], wires: [] }] };
  const fn = (dt) => ({ dt, kind: 'coil', def: {}, pins: [] });
  const p1 = { t: 'pin', fn: fn('-K1'), name: 'A1', ref: '-K1:A1' }, p2 = { t: 'pin', fn: fn('-K2'), name: 'A1', ref: '-K2:A1' };
  sn.signals[0].pins = [p1, p2];
  sn.signals[0].wires = [{ uid: 'u1', ends: [[p1], [p2]], data: { no: '101', color: 'RD', cs: 1 } }];
  const C2 = connectionsFromSchemNet(sn);
  assert.deepEqual(C2.map((c) => [c.no, c.color, c.cs, c.derived, c.wireUid]), [['101', 'RD', 1, false, 'u1']]);
});

// ---------------------------------------------------------------- tel listesi ve kaplama

test('tel listesi: satırlar, .vform şablonu, rapor (gruplama, toplam), XLSX ve PDF', async () => {
  const { M } = samplePanel();
  const R = routeAll(M, CONNS);
  const rows = wireListRows(R, { panel: 'TP-1' });
  assert.equal(rows.length, 40);
  const r1 = rows.find((r) => r.key === 'W12');
  assert.deepEqual([r1.panel, r1.no, r1.from, r1.to, r1.length, r1.route], ['TP-1', '12', '-K1:2', '-X1:5 (üst)', 633.4, 'H1 → V1 → H2']);
  assert.ok(WIRELIST_FIELDS.some((f) => f.key === 'ferruleFrom'));
  const sources = { wirelist: { label: 'Tel listesi', rows: () => rows, fields: WIRELIST_FIELDS } };
  const { form, errors, warnings } = normalizeForm(WIRELIST_FORM, { sources });
  assert.deepEqual([errors, warnings], [[], []]);
  assert.equal(form.source, 'wirelist');
  const rep = buildReport(form, {}, { sources });
  assert.equal(rep.rows.length, 40);
  const tot = rep.items.find((i) => i.type === 'total');
  const li = form.columns.findIndex((c) => c.field === 'length');
  near(+tot.raw[li], rows.reduce((t, r) => t + r.length, 0), 0.01);
  assert.ok(rep.items.some((i) => i.type === 'group' && /Pano TP-1/.test(i.text)));
  const x = reportsXlsx([rep], { title: 'tel' });
  assert.equal(Buffer.from(x.slice(0, 2)).toString('latin1'), 'PK');
  const pdf = await reportPdf(rep);
  assert.equal(Buffer.from(pdf.slice(0, 5)).toString('latin1'), '%PDF-');
  assert.ok(rep.pageCount >= 2, 'yatay A4 → 40 tel + başlık iki sayfa');
});

test('kaplama: ön görünüş koordinatı, katman, renk, e._vwire işareti', () => {
  const { M, L } = samplePanel();
  const R = routeAll(M, CONNS.slice(0, 2));
  const ents = overlayEntities(R, { origin: [1000, 500], plate: { x: L.plate.x0, y: L.plate.y0 }, k: 0.5, panel: 'TP-1' });
  assert.equal(ents.length, 2);
  const e = ents.find((q) => q._vwire.key === 'W1');
  assert.deepEqual([e.type, e.layer, e.colorIndex], ['LWPOLYLINE', LAYER, ACI.BK]);
  // ilk köşe: 1000 + (35 + 88,75)·0,5 = 1061,875; 500 + (35 + 576)·0,5 = 805,5
  assert.deepEqual([e.vertices[0].x, e.vertices[0].y], [1061.875, 805.5]);
  assert.deepEqual(e._vwire, { panel: 'TP-1', key: 'W1', no: '1', len: 545 });
  assert.ok(isOverlay(e) && isOverlay(e, 'TP-1') && !isOverlay(e, 'TP-2') && !isOverlay({ type: 'LINE' }));
});

// ---------------------------------------------------------------- inceleme düzeltmeleri (d3b/vwire-fix)

test('düzeltme: bulgu maddesi (clause) ticari marka içermez — MESAJLAR satırına geçen metin', () => {
  for (const v of Object.values(REFS)) assert.doesNotMatch(v, /EPLAN|SIMARIS|DIALux|Relux/i);
  const { M } = samplePanel();
  const R = routeAll(M, CONNS.slice(0, 3), { maxReach: 1 });
  assert.ok(R.findings.length >= 1);
  for (const f of R.findings) assert.doesNotMatch(`${f.clause} ${f.message} ${f.fix}`, /EPLAN/i);
  for (const C of Object.values(CODES)) assert.doesNotMatch(`${C.title} ${C.fix}`, /EPLAN/i);
});

test('düzeltme: besleme cihazı çıkışındaki dağıtım telleri besleme kesitini alır (zincir dahil); giden devre kendi kesiti', () => {
  assert.deepEqual(wireSection('L', '', 2.5, DEFAULTS, { feedS: 16 }), { cs: 16, src: 'besleme kesiti (dağıtım)' });
  assert.deepEqual(wireSection('L', '', 25, DEFAULTS, { feedS: 16 }), { cs: 25, src: 'besleme kesiti (dağıtım)' });
  assert.deepEqual(wireSection('L', '4', 2.5, DEFAULTS, { feedS: 16 }), { cs: 4, src: 'şema' }, 'şema değeri önceliklidir');
  assert.deepEqual(wireSection('SIG', '', null, DEFAULTS, { feedS: 16 }), { cs: 0.75, src: 'varsayılan (kumanda)' });
  const { M } = samplePanel();
  // yalnız zincir: -Q1:2 → -F1:1 → -F2:1 → -F3:1 ve giden -F1:2 → -X1:1
  const R = routeAll(M, [CONNS[0], CONNS[20], CONNS[21], CONNS[4]]);
  const w = (k) => R.wires.find((x) => x.key === k);
  assert.deepEqual(['W1', 'W21', 'W22'].map((k) => w(k).cs), [16, 16, 16]);
  assert.deepEqual([w('W5').cs, w('W5').csSrc], [2.5, 'devre kesiti']);
  assert.match(wireListRows(R).find((r) => r.key === 'W21').note, /kesit: besleme kesiti \(dağıtım\)/);
  // besleme iletkeni olmayan panoda eski davranış: devre kesiti
  const strip = (d) => ({ ...d, wires: (d.wires || []).filter((q) => !q.feed) });
  const M2 = { ...M, devices: M.devices.map(strip), byTag: new Map([...M.byTag].map(([k, d]) => [k, strip(d)])) };
  const R2 = routeAll(M2, [CONNS[0]]);
  assert.deepEqual([R2.wires[0].cs, R2.wires[0].csSrc], [2.5, 'devre kesiti']);
});

test('düzeltme: bir uca üç ve daha çok tel → ikiz yüksük değil, "uygun değil" + TEL.UC (uç başına tek bulgu)', () => {
  assert.equal(ferruleFor(2.5, { n: 1 }).end, 'yüksük');
  assert.equal(ferruleFor(2.5, { n: 2 }).end, 'ikiz yüksük');
  assert.equal(ferruleFor(2.5, { twin: true }).end, 'ikiz yüksük', 'eski arayüz');
  const f3 = ferruleFor(2.5, { n: 3 });
  assert.deepEqual([f3.end, f3.ferrule, f3.over, f3.n], ['uygun değil (3 tel)', '', true, 3]);
  assert.equal(ferruleFor(35, { n: 3 }).end, 'pabuç', 'cıvatalı pabuç yığılabilir');
  const { M } = samplePanel();
  const R = routeAll(M, CONNS.slice(0, 2).concat([CONNS[8]])); // -Q1:2 → W1, W2, W9
  const uc = R.findings.filter((f) => f.code === 'TEL.UC');
  assert.equal(uc.length, 1);
  assert.equal(uc[0].data.pin, '-Q1:2');
  assert.equal(uc[0].clause, REFS.ferrule);
  assert.ok(R.wires.every((w) => w.from.ferrule.over), 'üç telin de kaynak ucu işaretli');
  assert.ok(R.wires.every((w) => !/ikiz/.test(w.from.ferrule.end)));
  // iki tel: bulgu yok, ikiz yüksük
  const R2 = routeAll(M, CONNS.slice(0, 2));
  assert.deepEqual(R2.findings, []);
  assert.equal(R2.wires[0].from.ferrule.end, 'ikiz yüksük');
});

test('düzeltme: kaplama INSERT dönüşümünü (döndürme, ölçek, aynalama) uygular', () => {
  const { M, L } = samplePanel();
  const R = routeAll(M, CONNS.slice(0, 1));
  const plate = { x: L.plate.x0, y: L.plate.y0 };
  const base = overlayEntities(R, { origin: [1000, 500], plate, k: 0.5 })[0].vertices;
  // birim matris + öteleme = eski davranış
  const same = overlayEntities(R, { plate, k: 0.5, matrix: [1, 0, 0, 1, 1000, 500] })[0].vertices;
  assert.deepEqual(same, base);
  // 90° döndürme: (x, y) → (ox − y, oy + x)
  const rot = overlayEntities(R, { plate, k: 0.5, matrix: [0, 1, -1, 0, 1000, 500] })[0].vertices;
  const lx = (35 + 88.75) * 0.5, ly = (35 + 576) * 0.5;
  near(rot[0].x, 1000 - ly); near(rot[0].y, 500 + lx);
});
