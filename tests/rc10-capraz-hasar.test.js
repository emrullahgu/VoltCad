// Çapraz kontrol: rastgele hasar (silinen, kayan, çoğalan yazılar), bozuk sayılar ve aşırı ölçüler, dağınık hasarla 40.000 nesne.
// Kural: hasar en çok "okunamadı" doğurur; dokunulmayan linyede çelişki, değeri ayrı olan linyede "aynı" çıkmaz.
// Uzun ölçüm: CAPRAZ_TOHUM=300 CAPRAZ_DOKUM=1 node --test tests/rc10-capraz-hasar.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck } from '../src/crosscheck/index.js';
import { Sheet, mk, rng, refSchedule, refDiagram, changed } from './rc10-capraz-ortak.test.js';
import { SCHEDULES as S1, DIAGRAMS as D1 } from './rc10-capraz-kor1.test.js';
import { SCHEDULES as S2, DIAGRAMS as D2 } from './rc10-capraz-kor2.test.js';

const ROUNDS = +process.env.CAPRAZ_TOHUM || 40, DUMP = !!process.env.CAPRAZ_DOKUM;
const key = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** İki pano, her birinin cetveli ve şeması; her yazının hangi pano ve linyeye ait olduğu çizimden bilinir */
function project(seed, other = (b) => b) {
  const sh = new Sheet(), boards = [mk('DP-1', 9, seed), mk('DP-2', 7, seed + 3, { spare: 1 })], texts = [];
  boards.forEach((b, i) => {
    const mark = (fn, kind) => { const n = sh.doc.order.length; fn(); for (const id of sh.doc.order.slice(n)) { const e = sh.doc.items.get(id).e; if (e.type === 'TEXT') texts.push({ id, e, b, kind }); } };
    mark(() => refSchedule(sh, b, i * 200, 0), 'schedule'); mark(() => refDiagram(sh, other(b), i * 200, 100), 'diagram');
  });
  /** Yazının bulunduğu yerin linyesi "DP1/3" ya da null: cetvelde satırın yüksekliği, şemada kolun yeri */
  const rowAt = (e) => {
    const X = e.startPoint.x / sh.u, y = e.startPoint.y / sh.u, i = X < 170 ? 0 : 1, x = X - i * 200, k = y < 40 ? Math.floor(-y / 2) - 1 : y < 100 ? Math.floor(x / 14) : -1, no = boards[i].rows[k]?.no;
    return no ? `${key(boards[i].name)}/${no}` : null;
  };
  for (const q of texts) q.row = rowAt(q.e);
  return { sh, boards, texts, rowAt };
}
const HARM = {
  sil: (q, r, doc) => { doc.items.delete(q.id); doc.order.splice(doc.order.indexOf(q.id), 1); },
  titret: (q, r) => move(q.e, (r() - 0.5) * 0.8, (r() - 0.5) * 0.5),
  kaydir: (q, r) => move(q.e, (r() - 0.5) * 30, (r() - 0.5) * 12),
  ustuste: (q, r, doc, sh) => sh.add(structuredClone({ ...q.e, id: undefined })),
  yanina: (q, r, doc, sh) => { const e = structuredClone({ ...q.e, id: undefined }); move(e, 0.2, 0.15); sh.add(e); },
};
function move(e, dx, dy) { for (const k of ['startPoint', 'endPoint']) if (e[k]) e[k] = { ...e[k], x: e[k].x + dx * 2.5, y: e[k].y + dy * 2.5 }; }

test('rastgele hasar: dokunulmayan linyede çelişki yok, ayrı değere "aynı" denmez', () => {
  const total = {};
  for (const [name, harm] of Object.entries(HARM)) for (let seed = 1; seed <= ROUNDS; seed++) for (const n of [1, 4, 15]) {
    const r = rng(seed * 31 + n), st = total[name] ??= { runs: 0, own: 0, far: [], same: [], compared: 0 };
    // kayan yazının düştüğü linye de hasarlıdır: orada başkasının değeri okunur
    const hit = (P) => { const s = new Set(); for (let i = 0; i < n; i++) { const q = P.texts.splice(Math.floor(r() * P.texts.length), 1)[0]; s.add(q); harm(q, r, P.sh.doc, P.sh); } return s; };
    const near = (P, h) => new Set([...h].flatMap((q) => [q.row, ...(name === 'kaydir' ? [-0.9, 0, 0.9].map((v) => P.rowAt({ startPoint: { x: q.e.startPoint.x, y: q.e.startPoint.y + v * P.sh.u } })) : [])]).filter(Boolean)), at = (x) => `${key(x.board)}/${x.circuit}`;
    const A = project(seed), h = hit(A), rows = near(A, h), top = new Set([...h].filter((q) => !q.row).map((q) => key(q.b.name))), a = crossCheck(A.sh.doc);
    st.runs++; st.compared += a.summary.compared;
    for (const x of a.conflicts) {
      const ours = x.circuit ? rows.has(at(x)) : top.has(key(x.board)) || [...rows].some((q) => q.startsWith(`${key(x.board)}/`));
      if (ours && !['titret', 'ustuste', 'yanina'].includes(name)) st.own++; else st.far.push(`tohum ${seed} n ${n}: ${x.message} [${[...h].map((q) => `${q.kind[0]}${q.b.name}/${q.row}:${q.e.text}`).join(', ')}]`);
    }
    // değerleri bütünüyle ayrı karşı belge
    const B = project(seed, changed), landed = near(B, hit(B));
    for (const x of crossCheck(B.sh.doc).items) if (x.outcome === 'same' && ['P', 'In', 'section', 'main', 'curve'].includes(x.field) && !(name === 'kaydir' && landed.has(at(x)))) st.same.push(`tohum ${seed} n ${n}: ${x.message}`);
  }
  if (DUMP) for (const [k, s] of Object.entries(total)) console.log(k, `deneme ${s.runs}, karşılaştırılan ${s.compared}, hasarlı linyede çelişki ${s.own}, uzakta ${s.far.length}, yanlış aynı ${s.same.length}\n  ${[...s.far.slice(0, 8), ...s.same.slice(0, 5)].join('\n  ')}`);
  for (const [k, s] of Object.entries(total)) { assert.deepEqual(s.far.slice(0, 5), [], k); assert.deepEqual(s.same.slice(0, 5), [], k); assert.ok(s.compared > s.runs * 60, `${k}: ${s.compared / s.runs}`); }
});

const FIRST = Number(process.env.CAPRAZ_ILK) || 1; // ilk tohum: daha önce bakılmamış tohumlarla denemek için
test('kör düzenlerde silinen yazı: iki değer arasında çelişki doğurmaz', () => {
  // yazı silmek bir değeri başka değere çeviremez; yalnız "yok" (KAK, linye) denebilir
  const bad = [], per = Math.max(2, Math.round(ROUNDS / 10));
  let runs = 0, compared = 0;
  for (const [kind, set] of [['schedule', S1], ['diagram', D1], ['schedule', S2], ['diagram', D2]]) for (const [name, [layout, opt]] of Object.entries(set)) for (let seed = FIRST; seed < FIRST + per; seed++) for (const n of [1, 5]) {
    const sh = new Sheet(opt), truth = layout(sh), r = rng(seed * 101 + n), ids = sh.doc.order.filter((id) => /TEXT/.test(sh.doc.items.get(id).e.type)), gone = [];
    if (ids.length < 20) continue; // bütün tablo birkaç yazıysa
    for (let i = 0; i < n; i++) { const [id] = ids.splice(Math.floor(r() * ids.length), 1); gone.push(sh.doc.items.get(id).e.text); sh.doc.items.delete(id); sh.doc.order.splice(sh.doc.order.indexOf(id), 1); }
    let x = 0; sh.turn = 0; sh.ox = 0; sh.oy = 0;
    for (const b of truth) { (kind === 'schedule' ? refDiagram : refSchedule)(sh, b.src, x + 3000, 3000); x += Math.max(130, b.rows.length * 14 + 40); }
    const a = crossCheck(sh.doc);
    runs++; compared += a.summary.compared;
    for (const c of a.conflicts) if (!c.values.some((o) => o.missing || ((c.field === 'rcd' || c.field === 'mainRcd') && o.v?.idn === 0))) bad.push(`${name} ${seed}/${n}: ${c.message} [silinen: ${gone.join(' | ')}]`);
  }
  if (DUMP) console.log(`kör düzende silme: deneme ${runs}, karşılaştırılan ${compared}, yanlış çelişki ${bad.length}\n  ${bad.slice(0, 40).join('\n  ')}`);
  assert.deepEqual(bad.slice(0, 5), []);
});

test('bozuk sayılar ve aşırı ölçüler: çökmez, dokunulmayan linyede çelişki uydurmaz', () => {
  const BAD = [
    (e) => { e.textHeight = 0; }, (e) => { e.textHeight = NaN; }, (e) => { e.textHeight = -5; }, (e) => { e.textHeight = 1e12; }, (e) => { e.textHeight = 1e-12; }, (e) => { e.textHeight = undefined; },
    (e) => { e.startPoint = { x: NaN, y: 0 }; e.endPoint = null; }, (e) => { e.startPoint = { x: Infinity, y: -Infinity }; }, (e) => { e.startPoint = { x: 1e15, y: 1e15 }; e.endPoint = { x: 1e15, y: 1e15 }; }, (e) => { e.startPoint = undefined; e.endPoint = undefined; },
    (e) => { e.rotation = NaN; }, (e) => { e.rotation = 1e9; }, (e) => { e.text = null; }, (e) => { e.text = undefined; }, (e) => { e.text = '9'.repeat(200000); }, (e) => { e.text = '3x'.repeat(50000); }, (e) => { e.text = '\u0000￿{\\P\\H;'; }, (e) => { e.text = '( '.repeat(20000); },
    (e) => { e.text = 'DEVRE '.repeat(20000); }, (e) => { e.text = '1 2 3 4 '.repeat(20000); }, (e) => { e.text = `${' '.repeat(50000)}A`; }, (e) => { e.text = 'C16 kW mA mm² '.repeat(8000); },
  ];
  const slow = [];
  BAD.forEach((bad, k) => {
    for (const n of [1, 6]) {
      const P = project(k + 1), r = rng(k * 7 + n), rows = new Set(), boards = new Set();
      for (let i = 0; i < n; i++) { const q = P.texts.splice(Math.floor(r() * P.texts.length), 1)[0]; bad(q.e); boards.add(key(q.b.name)); if (q.row) rows.add(q.row); }
      const t0 = performance.now(), a = crossCheck(P.sh.doc), ms = performance.now() - t0;
      if (ms > 1000) slow.push(`${k}/${n}: ${ms.toFixed(0)} ms`);
      assert.deepEqual(a.conflicts.filter((x) => (x.circuit ? !rows.has(`${key(x.board)}/${x.circuit}`) : !boards.has(key(x.board)))).map((x) => x.message), [], `bozukluk ${k}, ${n} yazı`);
      assert.match(a.text, /\d+ madde karşılaştırıldı, \d+ madde karşılaştırılamadı|\d+ madde karşılaştırılamadı/);
    }
  });
  assert.deepEqual(slow, []);
  for (const f of [1e-6, 1e-3, 1e6, 1e9]) { // bütün çizim çok küçük ya da çok büyük: sonuç değişmez
    const P = project(5), sh = new Sheet({ u: 2.5 * f }), b = P.boards[0];
    refSchedule(sh, b, 0, 0); refDiagram(sh, b, 0, 100);
    const a = crossCheck(sh.doc);
    assert.deepEqual(a.conflicts.map((x) => x.message), [], `ölçek ${f}`); assert.ok(a.summary.compared > 60, `ölçek ${f}: ${a.summary.compared}`);
  }
  // çizgilerde ve bloklarda bozuk sayı; kendini içeren blok
  const P = project(2), d = P.sh.doc;
  for (const v of [NaN, Infinity, 1e300, undefined]) { P.sh.add({ type: 'LINE', layer: 'CIZGI', colorIndex: 256, vertices: [{ x: v, y: 0 }, { x: 1, y: v }], startPoint: { x: v, y: 0 }, endPoint: { x: 1, y: v } }); P.sh.add({ type: 'LWPOLYLINE', layer: 'CIZGI', colorIndex: 256, flag: 0, vertices: [{ x: v, y: v }, { x: 0, y: v }] }); }
  const ins = (name, s) => ({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: 0, y: -9000, z: 0 }, xScale: s, yScale: s, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 });
  d.blocks.set('DONGU', { name: 'DONGU', basePoint: { x: 0, y: 0, z: 0 }, entities: [ins('DONGU', 1), ins('DONGU', 1)] });
  P.sh.add(ins('DONGU', 1)); P.sh.add(ins('DONGU', 0)); P.sh.add(ins('DONGU', NaN)); P.sh.add(ins('YOKBOYLE', 1));
  assert.deepEqual(crossCheck(d).conflicts.map((x) => x.message), []);
});

test('40.000 nesne, hasarlı ve kalabalık çizim: iki saniyenin altında', (t) => {
  const kinds = {
    'yazı yığını': (sh, r) => { const W = ['C16', '3x2,5', '1,2 kW', 'Yedek', 'No', 'Güç (kW)', 'L1', '30 mA', 'DP-7', 'Salon', '12']; for (let i = 0; i < 40000; i++) sh.T(W[Math.floor(r() * W.length)], r() * 2000, r() * 2000 - 5000); },
    'aynı yerde yazılar': (sh) => { for (let i = 0; i < 40000; i++) sh.T(i % 2 ? 'C16' : 'Kablo', 0, -5000); },
    'çizgi ızgarası': (sh) => { for (let i = 0; i < 20000; i++) { sh.L(0, -5000 - i * 0.5, 9000, -5000 - i * 0.5); sh.L(i * 0.45, -5000, i * 0.45, -15000); } },
    'başlık yığını': (sh) => { for (let i = 0; i < 6600; i++) ['No', 'Açıklama', 'Koruma', 'Kablo', 'Güç (kW)', 'KAK'].forEach((s, c) => sh.T(s, (i % 80) * 80 + c * 12, -5000 - Math.floor(i / 80) * 3)); },
  };
  // Boş makinede 2 saniye. Bilgisayar başka işlerle doluysa sınır, değişmez bir sayma döngüsünün (boşta yaklaşık 300 ms) uzadığı kadar uzar
  const busy = () => { const t0 = performance.now(); let x = 0; for (let i = 0; i < 1e8; i++) x = (x * 31 + i) | 0; return Math.max(1, (performance.now() - t0 + (x & 0)) / 300); };
  const slow = [];
  for (const [name, fill] of Object.entries(kinds)) {
    const P = project(3); fill(P.sh, rng(9));
    let ms = Infinity, a;
    const load = busy();
    for (let i = 0; i < 3 && ms > 2000; i++) { const t0 = performance.now(); a = crossCheck(P.sh.doc); ms = Math.min(ms, performance.now() - t0); }
    t.diagnostic(`${name}: ${P.sh.doc.order.length} nesne, ${ms.toFixed(0)} ms (makine yükü ×${load.toFixed(1)}), karşılaştırılan ${a.summary.compared}, çelişki ${a.conflicts.length}`);
    if (ms > 2000 * Math.max(load, busy())) slow.push(`${name}: ${ms.toFixed(0)} ms`);
    assert.deepEqual(a.conflicts.filter((x) => /^DP-[12]$/.test(x.board)).map((x) => x.message), [], name);
  }
  assert.deepEqual(slow, []);
});
