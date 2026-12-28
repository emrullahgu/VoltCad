// Çapraz kontrol: eşit yazılışlar, sessiz tahmin yapılmaması, sonuç cümlesi, PANO verisiyle karşılaştırma, okunamayan düzenler, hız.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ensureLanguage, registerCatalogLoader, setOutLang } from '../src/i18n.js';
import { crossCheck } from '../src/crosscheck/index.js';
import { parseCable, parseBreaker, parsePower, parsePhase, parseCounts, boardKey, circuitNo, looksLikeBoard } from '../src/crosscheck/values.js';
import { sampleDoc, line, text, put } from '../src/samples/common.js';
import { panelSample } from '../src/samples/panel.js';

const T = (d, s, x, y, h = 2.5, ha = 0) => put(d, [text('Y', s, x, y, h, ha)]), L = (d, a, b, c, e) => put(d, [line('C', a, b, c, e)]);
const ROWS = [['1', 'Salon priz', 'C16', '3x2,5', 2], ['2', 'Mutfak priz', 'C16', '3x2,5', 2], ['3', 'Koridor aydınlatma', 'B10', '3x1,5', 0.4], ['4', 'Fırın', 'C20', '3x4', 3], ['5', 'Klima', 'C25', '5x4', 6]];
const HEAD = ['No', 'Açıklama', 'Koruma', 'Kablo', 'Güç (kW)'];
const empty = () => sampleDoc('birim', 4, [['Y', '#ffffff'], ['C', '#888888']]);
function table(d, rows, { title = 'DP-1 YÜKLEME CETVELİ', head = HEAD, dx = 50, dy = 6, x = 0, y = 0 } = {}) { if (title) T(d, title, x, y + 10, 4); head.forEach((s, c) => T(d, s, x + c * dx, y)); rows.forEach((r, i) => r.forEach((s, c) => T(d, String(s), x + c * dx, y - (i + 1) * dy))); }
function diagram(d, rows, { title = 'DP-1 TEK HAT ŞEMASI', main = '3x63A', x = 0, y = 300 } = {}) {
  if (title) T(d, title, x, y + 30, 4); L(d, x, y, x + rows.length * 25 + 5, y); L(d, x + 10, y, x + 10, y + 20); if (main) T(d, main, x + 12, y + 12);
  rows.forEach((r, i) => { const q = x + 10 + i * 25; L(d, q, y, q, y - 60); T(d, r[2], q + 1.5, y - 15); T(d, r[3], q + 1.5, y - 30); T(d, typeof r[4] === 'number' ? `${r[4]} kW` : r[4], q + 1.5, y - 40); T(d, r[0], q, y - 66, 2.5, 1); });
}
const pair = (a, b, o = {}) => { const d = empty(); table(d, a, o.table); diagram(d, b, o.diagram); return crossCheck(d); };
const edit = (k, c, v) => ROWS.map((r, i) => (i === k ? r.map((x, j) => (j === c ? v : x)) : r));

test('aynı değerin ayrı yazılışları eşittir', () => {
  const other = [['01', 'Salon priz', '1x16A C', 'NYM 3G2.5', '2000 W'], ['02', 'Mutfak priz', 'C 16A', '3x2.5 mm²', '2,0 kW'], ['03', 'Koridor aydınlatma', '10A B', 'NYM-J 3x1.5', '400W'], ['04', 'Fırın', 'C20A 1P', '3G4', '3 kW'], ['05', 'Klima', '3x25A C', '5G4', '6000 W']];
  const r = pair(ROWS, other, { diagram: { title: 'DP1 SINGLE LINE DIAGRAM' } });
  assert.deepEqual(r.conflicts.map((x) => x.message), []);
  for (const f of ['P', 'In', 'section', 'curve']) assert.equal(r.items.filter((x) => x.field === f && x.outcome === 'same').length, 5, f);
  assert.equal(boardKey('DP-1'), boardKey('DP1')); assert.equal(circuitNo('L-01'), circuitNo('L1')); assert.notEqual(boardKey('DP-11'), boardKey('DP-1-1'));
  assert.equal(parsePhase('R').v.ph, parsePhase('L1').v.ph);
  assert.equal(parsePower('1.200 W').v, 1.2); assert.equal(parseBreaker('C16').v.In, 16); assert.equal(parseCable('NYM 3x2,5').v.S, 2.5);
});

test('tek değişiklik: cümlede yer ve iki değer; sıralama önemine göre', () => {
  const r = pair(ROWS, edit(3, 3, '3x16'));
  assert.deepEqual(r.conflicts.map((x) => x.message), ['DP-1, linye 4: kablo kesiti birbirini tutmuyor: pano cetvelinde 3x4 mm², tek hat şemasında 3x16 mm².']);
  const x = r.conflicts[0];
  assert.deepEqual(x.values.map((o) => [o.source, o.text, o.conf, o.ids.length > 0]), [['schedule', '3x4', 'certain', true], ['diagram', '3x16', 'certain', true]]);
  assert.match(r.text, /^1 çelişki bulundu: \d+ madde karşılaştırıldı, \d+ madde karşılaştırılamadı\.$/);
  const q = pair(edit(0, 4, 5), edit(4, 2, 'C32'));
  assert.deepEqual(q.conflicts.map((c) => [c.field, c.circuit]), [['In', '5'], ['P', '1']]);
  const gone = pair(ROWS.filter((_, i) => i !== 2), ROWS);
  assert.deepEqual(gone.conflicts.map((c) => c.message), ['DP-1, linye 3: şurada var: tek hat şeması; şurada yok: pano cetveli.']);
});

test('"Çelişki yok" karşılaştırılan ve karşılaştırılamayan sayısıyla söylenir; boş çizimde söylenmez', () => {
  const r = pair(ROWS, ROWS);
  assert.equal(r.text, `Çelişki yok: ${r.summary.compared} madde karşılaştırıldı, ${r.summary.unknown} madde karşılaştırılamadı.`);
  assert.ok(r.summary.compared >= 25);
  assert.doesNotMatch(crossCheck(empty()).text, /Çelişki yok/);
  const one = empty(); table(one, ROWS);
  assert.doesNotMatch(crossCheck(one).text, /Çelişki yok/);
});

test('okunamayan değer tahmin edilmez, çelişki sayılmaz', () => {
  const r = pair(edit(1, 4, '???'), edit(3, 2, '3x40/25 A'));
  assert.deepEqual(r.conflicts.map((x) => x.message), []);
  assert.ok(r.unknown.some((x) => x.field === 'P' && x.circuit === '2'));
  assert.ok(r.unknown.some((x) => x.field === 'In' && x.circuit === '4'));
  assert.equal(parseCounts('2 spot, 3 zımbırtı').aydinlatma.conf, 'unreadable');
  assert.equal(parseCounts('Daire 3 prizleri').priz, undefined);
  assert.equal(looksLikeBoard('C16'), false); // şalter, pano değil
});

test('KAK hiç yazmayan şemadan "KAK yok" sonucu çıkarılmaz; başka çıkışta yazıyorsa olası çelişkidir', () => {
  const head = [...HEAD, 'KAK'], a = ROWS.map((r) => [...r, '30 mA']), d = empty();
  table(d, a, { head }); diagram(d, ROWS);
  const r = crossCheck(d);
  assert.deepEqual(r.conflicts.map((x) => x.message), []); assert.equal(r.unknown.filter((x) => x.field === 'rcd').length, 5);
  const e = empty(); table(e, a, { head }); diagram(e, ROWS); for (const i of [0, 1, 2, 3]) T(e, '30 mA', 10 + i * 25 + 1.5, 300 - 22);
  const q = crossCheck(e);
  assert.deepEqual(q.conflicts.map((x) => [x.field, x.circuit, x.conf]), [['rcd', '5', 'probable']]);
});

test('elle kurulan başka düzenler', () => {
  // numara "L-1" ile "1": ön ek bütün panoda ortaksa aynıdır
  let r = pair(ROWS.map(([n, ...x]) => [`L-${n}`, ...x]), ROWS);
  assert.deepEqual(r.conflicts.map((x) => x.message), []); assert.ok(r.summary.compared >= 25);
  // ön ekler ayrı ayrıysa (aydınlatma A, priz P) numara değişmez
  r = pair(ROWS.map(([, ...x], i) => [['P1', 'P2', 'A1', 'K1', 'K2'][i], ...x]), ROWS.map(([, ...x], i) => [['P1', 'P2', 'A1', 'K1', 'K2'][i], ...x]));
  assert.deepEqual(r.conflicts.map((x) => x.message), []); assert.ok(r.summary.compared >= 25);
  // damar ve kesit ayrı sütunda
  const head = ['Ckt', 'Description', 'Poles', 'Amps', 'Curve', 'Cores', 'mm2', 'kW'], split = (S4) => ROWS.map((q, i) => [q[0], q[1], 1, q[2].slice(1), q[2][0], q[3][0], i === 3 ? S4 : q[3].slice(2), q[4]]);
  assert.deepEqual(pair(split('4'), ROWS, { table: { head, dx: 45 } }).conflicts.map((x) => x.message), []);
  assert.deepEqual(pair(split('6'), ROWS, { table: { head, dx: 45 } }).conflicts.map((x) => [x.field, x.circuit]), [['section', '4']]);
});

test('okunamayan düzen bildirilir, çelişki uydurulmaz', () => {
  const turned = (d) => { T(d, 'DP-1 YÜK CETVELİ', 0, 10, 4); HEAD.forEach((h, k) => { T(d, h, 0, -k * 6); ROWS.forEach((r, i) => T(d, String(r[k]), 50 + i * 50, -k * 6)); }); };
  const joined = (d) => { T(d, 'DP-1 CETVELİ', 0, 10, 4); T(d, 'NO   AÇIKLAMA            SİGORTA   KABLO   GÜÇ', 0, 0); ROWS.forEach((r, i) => T(d, `${r[0]}   ${r[1]}            ${r[2]}   ${r[3]}   ${r[4]} kW`, 0, -(i + 1) * 6)); };
  // devrik ve tek yazılı düzen artık okunur: temizde çelişki yok, tek değişiklikte yalnız o çelişki
  for (const f of [turned, joined]) {
    const run = (rows) => { const d = empty(); f(d); diagram(d, rows); return crossCheck(d); }, clean = run(ROWS), r = run(edit(3, 3, '3x16'));
    assert.deepEqual(clean.conflicts.map((x) => x.message), []); assert.ok(clean.summary.compared >= 25, `${clean.summary.compared}`);
    assert.deepEqual(r.conflicts.map((x) => x.message), ['DP-1, linye 4: kablo kesiti birbirini tutmuyor: pano cetvelinde 3x4 mm², tek hat şemasında 3x16 mm².']);
    assert.deepEqual(r.unread, []);
  }
  // başlık satırı olmayan ya da sözcükleri tanınmayan tablo okunmaz ama bildirilir
  const nohead = (d) => { T(d, 'DP-1 YÜK CETVELİ', 0, 10, 4); ROWS.forEach((r, i) => r.forEach((s, c) => T(d, String(s), c * 50, -(i + 1) * 6))); };
  const strange = (d) => table(d, ROWS, { head: ['Aa', 'Bb', 'Cc', 'Dd', 'Ee'] });
  const slanted = (d) => { T(d, 'DP-1 YÜK CETVELİ', 0, 10, 4); put(d, [HEAD, ...ROWS].flatMap((r, i) => r.map((s, c) => text('Y', String(s), c * 50 + i * 3, c * 28 - i * 6, 2.5, 0, { rotation: 0.5 })))); };
  for (const f of [nohead, strange, slanted]) {
    const d = empty(); f(d); diagram(d, edit(3, 3, '3x16'));
    const r = crossCheck(d);
    assert.deepEqual(r.conflicts.map((x) => x.message), [], f.name);
    assert.deepEqual(r.unread.map((x) => x.message), ['DP-1: cetvel başlığı var, satırları okunamadı.'], f.name);
  }
});

test('PANO verisi ile çizim: tutarlıyken çelişki yok, veride tek değişiklik bulunur', () => {
  const { doc, panels } = panelSample(), run = (list) => crossCheck(doc, { panels: list, source: panels.source });
  const r0 = run(panels.list);
  assert.deepEqual(r0.conflicts.map((x) => x.message), []);
  assert.ok(r0.documents.some((x) => x.kind === 'project')); assert.ok(r0.summary.compared > 100);
  let n = 0;
  panels.list.forEach((pn, p) => pn.circuits.forEach((c, i) => {
    if (!(+c.P > 0) || c.spare) return;
    for (const f of ['P', 'L']) {
      if (!(+c[f] > 0)) continue;
      const list = structuredClone(panels.list); list[p].circuits[i][f] = +c[f] * 2;
      const q = run(list), hit = q.conflicts.filter((x) => x.field === f && x.board === pn.name && x.circuit === circuitNo(String(c.no)));
      n++; assert.equal(hit.length, 1, `${pn.name}/${c.no} ${f}: ${q.conflicts.map((x) => x.message).join(' | ')}`);
      assert.ok(hit[0].values.find((o) => o.source === 'project').odd || hit[0].values.length === 2);
      // güç değişince PANO'nun hesapladığı toplam, talep, akım ve seçimler de değişir; linye değerlerinden başka linye etkilenmez
      assert.deepEqual(q.conflicts.filter((x) => x.circuit && !(x.board === pn.name && x.circuit === circuitNo(String(c.no)))).map((x) => x.message), []);
    }
  }));
  assert.ok(n >= 10, `${n} değişiklik`);
});

test('çizime ve veriye dokunulmaz', () => {
  const { doc, panels } = panelSample(), snap = () => JSON.stringify([[...doc.items].map(([id, x]) => [id, x.e]), panels.list]), a = snap();
  crossCheck(doc, { panels: panels.list, source: panels.source });
  assert.equal(snap(), a);
});

test('40.000 nesne iki saniyenin altında', () => {
  let seed = 5;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const big = (boards, texts) => {
    const d = empty(), E = [];
    for (let i = 0; i < boards; i++) { const rows = ROWS.map((q) => [...q]); table(d, rows, { title: `DP-${i + 1} YÜKLEME CETVELİ`, x: (i % 12) * 400, y: -Math.floor(i / 12) * 500 }); diagram(d, rows, { title: `DP-${i + 1} TEK HAT ŞEMASI`, x: (i % 12) * 400, y: 300 - Math.floor(i / 12) * 500 }); }
    const n = 40000 - d.items.size;
    for (let i = 0; i < n; i++) { const x = 20000 + r() * 90000, y = r() * 60000; E.push(i < n * texts ? text('Y', ['SALON', '+2,85', '12', '3x2,5', 'DP-1/3', 'A-12', '120'][i % 7], x, y, 20) : i % 3 ? line('C', x, y, x + r() * 900, y) : line('C', x, y, x, y + r() * 900)); }
    put(d, E);
    return d;
  };
  for (const [boards, texts] of [[4, 0.2], [100, 0.5]]) {
    const d = big(boards, texts); let best = Infinity, q;
    for (let k = 0; k < 2; k++) { const t0 = performance.now(); q = crossCheck(d); best = Math.min(best, performance.now() - t0); if (process.env.CAPRAZ_DOKUM) console.log(`${boards} pano, ${d.items.size} nesne: ${(performance.now() - t0).toFixed(0)} ms, ${q.text}`); }
    assert.ok(d.items.size >= 40000); assert.ok(best < 2000, `${best.toFixed(0)} ms`);
    assert.ok(q.summary.compared >= boards * 25, q.text);
    assert.deepEqual(q.conflicts.slice(0, 5).map((x) => x.message), []);
  }
});

test('çıktı dili başka olan çizim: 12 dilde okunur, dili bilinmeyince çelişki uydurulmaz', async (t) => {
  const dir = new URL('../src/locales/', import.meta.url), codes = fs.readdirSync(dir, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => x.name);
  assert.equal(codes.length, 12);
  t.after(() => setOutLang('tr'));
  for (const code of codes) {
    for (const f of fs.readdirSync(new URL(`${code}/`, dir)).filter((x) => x.endsWith('.json'))) registerCatalogLoader(code, async () => JSON.parse(fs.readFileSync(new URL(`${code}/${f}`, dir), 'utf8')));
    await ensureLanguage(code); setOutLang(code);
    const { doc } = panelSample(), own = crossCheck(doc);
    assert.deepEqual(own.conflicts.map((x) => x.message), [], code); assert.ok(own.summary.compared > 130, `${code}: ${own.summary.compared}`);
    setOutLang('tr');
    assert.deepEqual(crossCheck(doc).conflicts.map((x) => x.message), [], `${code}, dili bilinmeyen`);
  }
});
