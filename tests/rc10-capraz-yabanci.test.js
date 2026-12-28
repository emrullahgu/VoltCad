// Çapraz kontrol: başka programların elle kurulmuş cetvel ve tek hat düzenleri (yedi cetvel, dört şema biçimi). Aynı değerler ayrı yazılışlarla
// (NYM 3x2,5 / 3G2.5, C16 / 1x16A C, W / kW, DP-1 / DP1) yazılır: temiz projede çelişki çıkmamalı, tek değişiklikte yalnız o çıkmalı.
import test from 'node:test';
import assert from 'node:assert/strict';
import { crossCheck } from '../src/crosscheck/index.js';
import { sampleDoc, line, text, put } from '../src/samples/common.js';
import { newTable, setText, mergeCells, cellAt, cellPlain } from '../src/table/model.js';
import { tableInsert } from '../src/table/geom.js';

const SEED = +process.env.CAPRAZ_TOHUM || 1, ROUNDS = +process.env.CAPRAZ_PROJE || 3, DUMP = !!process.env.CAPRAZ_DOKUM;
function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// ------------------------------------------------------------------ rastgele pano (yalın değerler)

function board(T, name, n) {
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const three = T.r() < 0.2, light = !three && T.r() < 0.4, S = three ? T.pick([4, 6]) : light ? 1.5 : 2.5;
    rows.push({ no: i, desc: three ? T.pick(['Kompresör', 'Fırın', 'Klima']) : light ? T.pick(['Salon aydınlatma', 'Koridor aydınlatma', 'Ofis aydınlatma']) : T.pick(['Salon prizleri', 'Mutfak prizleri', 'Ofis prizleri']), P: three ? T.pick([4000, 5500, 7500]) : light ? T.pick([240, 360, 480, 600]) : T.pick([900, 1200, 1500, 2100]), In: three ? T.pick([20, 25]) : light ? 10 : 16, curve: three ? 'C' : 'B', S, cores: three ? 5 : 3, ph: three ? 0 : 1 + ((i - 1) % 3), rcd: three ? 0 : 30, L: T.int(8, 45) });
  }
  return { name, rows, main: T.pick([40, 50, 63]), S: T.pick([10, 16]), L: T.int(10, 50) };
}
const kw = (w) => String(w / 1000).replace('.', ','), dec = (v) => String(v).replace('.', ',');
const total = (b) => b.rows.reduce((a, r) => a + r.P, 0);

/** Çizim alıcısı: her yazının hangi değeri taşıdığı ayrıca tutulur (okuyucudan bağımsız) */
class Sheet {
  constructor(doc) { this.doc = doc; this.marks = []; }
  text(s, x, y, h, ha = 0, tag = null, more = {}) { const [id] = put(this.doc, [text('YAZI', String(s), x, y, h, ha, more)]); if (tag) this.marks.push({ id, ...tag }); }
  line(x1, y1, x2, y2) { put(this.doc, [line('CIZGI', x1, y1, x2, y2)]); }
}
/** Çizgili ızgara; cells: [[yazı, işaret, {cs}]] */
function ruled(sh, x0, y0, h, widths, rows, rh = 2) {
  const xs = [x0]; for (const w of widths) xs.push(xs[xs.length - 1] + w * h);
  rows.forEach((row, r) => {
    const y = y0 - r * rh * h;
    sh.line(x0, y, xs[xs.length - 1], y);
    let c = 0;
    for (const cell of row) { const [s, tag, cs = 1] = cell; if (s !== '') sh.text(s, xs[c] + 0.5 * h, y - 1.5 * h, h, 0, tag); sh.line(xs[c], y, xs[c], y - rh * h); c += cs; }
    sh.line(xs[xs.length - 1], y, xs[xs.length - 1], y - rh * h);
  });
  const yb = y0 - rows.length * rh * h;
  sh.line(x0, yb, xs[xs.length - 1], yb);
  return yb;
}
const tag = (b, r, f) => ({ src: 'schedule', board: b.name, no: String(r.no), f });
const PH = ['', 'L1', 'L2', 'L3'], RST = ['', 'R', 'S', 'T'];

const SCHEDULES = {
  /** 1. TABLE nesnesi, İngilizce, birleşik başlık, güç W */
  tableEnglish(sh, b, x, y, h) {
    const H = ['CCT No', 'Description', 'Phase', 'Load (W)', 'MCB', 'RCD', 'Cable', 'Length (m)'], T = newTable({ rows: b.rows.length + 2, cols: H.length });
    setText(T, 0, 0, `PANEL SCHEDULE - ${b.name}`); mergeCells(T, { r1: 0, c1: 0, r2: 0, c2: H.length - 1 });
    H.forEach((s, c) => setText(T, 1, c, s));
    b.rows.forEach((r, i) => [r.no, r.desc, r.ph ? PH[r.ph] : '3PH', r.P, r.ph ? `1x${r.In}A ${r.curve}` : `3x${r.In}A ${r.curve}`, r.rcd ? '30mA' : '-', `${r.cores}G${r.S}`, r.L].forEach((s, c) => setText(T, i + 2, c, String(s))));
    const e = tableInsert(sh.doc, T, [x, y], { layer: 'YAZI' }), [id] = put(sh.doc, [e]);
    const F = ['', '', 'phase', 'P', 'In', 'rcd', 'section', 'L'];
    b.rows.forEach((r, i) => F.forEach((f, c) => f && sh.marks.push({ id, cell: [i + 2, c], ...tag(b, r, f) })));
    return x + 700;
  },
  /** 2. Çizgili, iki satırlı Türkçe başlık, faz sütunları R S T (W), toplam satırı */
  ruledRST(sh, b, x, y, h) {
    sh.text(`${b.name} YÜKLEME CETVELİ`, x, y + h, h * 1.4);
    const rows = [
      [['LİNYE'], ['YÜKÜN CİNSİ'], ['GÜÇ (W)', null, 3], ['SİGORTA'], ['KAÇAK AKIM'], ['KABLO KESİTİ']], [['NO'], [''], ['R'], ['S'], ['T'], ['(A)'], ['(mA)'], ['(mm²)']],
      ...b.rows.map((r) => [[r.no], [r.desc], ...[1, 2, 3].map((p) => (r.ph === p ? [r.P, tag(b, r, 'P')] : r.ph ? [''] : [r.P / 3])), [r.In, tag(b, r, 'In')], [r.rcd || '-', tag(b, r, 'rcd')], [`${r.cores}x${dec(r.S)}`, tag(b, r, 'section')]]),
      [[''], ['TOPLAM'], ...[1, 2, 3].map((p) => [b.rows.reduce((a, r) => a + (r.ph === p ? r.P : r.ph ? 0 : r.P / 3), 0)]), [''], [''], ['']],
    ];
    ruled(sh, x, y, h, [5, 16, 6, 6, 6, 8, 9, 10], rows);
    return x + 70 * h;
  },
  /** 3. Çizgisiz sütunlar, sayılar sağa yaslı */
  loose(sh, b, x, y, h) {
    sh.text(`PANO ADI: ${b.name}`, x, y + 3 * h, h * 1.3);
    const X = [0, 7, 28, 36, 46, 56, 74], A = [0, 0, 2, 0, 0, 0, 2];
    ['No', 'Açıklama', 'Güç (kW)', 'Faz', 'Koruma', 'Kablo', 'L (m)'].forEach((s, c) => sh.text(s, x + X[c] * h + (A[c] === 2 ? 5 * h : 0), y, h, A[c]));
    b.rows.forEach((r, i) => {
      const v = [r.no, r.desc, kw(r.P), r.ph ? RST[r.ph] : 'RST', `${r.curve}${r.In}`, `NYM ${r.cores}x${dec(r.S)}`, r.L], F = [null, null, 'P', 'phase', 'In', 'section', 'L'];
      v.forEach((s, c) => sh.text(s, x + X[c] * h + (A[c] === 2 ? 5 * h : 0), y - (i + 1) * 1.8 * h, h, A[c], F[c] && tag(b, r, F[c])));
    });
    sh.text(`TOPLAM GÜÇ: ${kw(total(b))} kW`, x, y - (b.rows.length + 2.5) * 1.8 * h, h);
    return x + 90 * h;
  },
  /** 4. Yan yana iki yarım (sol 1..n/2, sağ kalan) */
  halves(sh, b, x, y, h) {
    sh.text(`PANEL: ${b.name}`, x, y + h, h * 1.3);
    const H = [['No'], ['Description'], ['kW'], ['Breaker'], ['Cable']], m = Math.ceil(b.rows.length / 2), half = (r) => (r ? [[r.no], [r.desc], [r.P / 1000, tag(b, r, 'P')], [`${r.curve}${r.In}`, tag(b, r, 'In')], [`${r.cores}x${r.S}`, tag(b, r, 'section')]] : [[''], [''], [''], [''], ['']]);
    ruled(sh, x, y, h, [4, 16, 6, 8, 9, 4, 16, 6, 8, 9], [[...H, ...H], ...Array.from({ length: m }, (_, i) => [...half(b.rows[i]), ...half(b.rows[m + i])])]);
    return x + 95 * h;
  },
  /** 5. 90° çevrilmiş pafta */
  turned(sh, b, x, y, h) {
    const X = [0, 6, 26, 36, 46, 60], at = (u, v) => [x + v * h, y + u * h], put1 = (s, u, v, t = null, k = 1) => { const [px, py] = at(u, v); sh.text(s, px, py, h * k, 0, t, { rotation: Math.PI / 2 }); };
    put1(`${b.name} PANO CETVELİ`, 0, -3, null, 1.3);
    ['No', 'Açıklama', 'P (kW)', 'Sigorta', 'Kablo', 'Boy (m)'].forEach((s, c) => put1(s, X[c], 0));
    b.rows.forEach((r, i) => [r.no, r.desc, kw(r.P), `${r.In}A`, `${r.cores}x${dec(r.S)}`, r.L].forEach((s, c) => put1(s, X[c], (i + 1) * 2, [null, null, 'P', 'In', 'section', 'L'][c] && tag(b, r, [null, null, 'P', 'In', 'section', 'L'][c]))));
    return x + (b.rows.length * 2 + 12) * h;
  },
  /** 6. Yalnız sütun çizgisi olan, satır çizgisi olmayan; cihaz tipi ayrı sütunda */
  columnsOnly(sh, b, x, y, h) {
    sh.text(`${b.name} PANOSU`, x, y + 1.5 * h, h * 1.3);
    const W = [5, 18, 8, 8, 7, 12, 8], xs = [x]; for (const w of W) xs.push(xs[xs.length - 1] + w * h);
    const bot = y - (b.rows.length + 1) * 1.8 * h - h * 0.5;
    xs.forEach((q) => sh.line(q, y, q, bot)); for (const q of [y, y - 1.8 * h, bot]) sh.line(x, q, xs[xs.length - 1], q);
    ['Linye No', 'Mahal', 'Güç kW', 'Otomat A', 'Tip', 'Kablo', 'KAK mA'].forEach((s, c) => sh.text(s, xs[c] + h * 0.4, y - 1.4 * h, h));
    b.rows.forEach((r, i) => [r.no, r.desc, kw(r.P), r.In, r.curve, `NYM ${r.cores}x${dec(r.S)}`, r.rcd || 'YOK'].forEach((s, c) => { const f = [null, null, 'P', 'In', 'curve', 'section', 'rcd'][c]; sh.text(s, xs[c] + h * 0.4, y - (i + 2) * 1.8 * h + 0.4 * h, h, 0, f && tag(b, r, f)); }));
    return x + 80 * h;
  },
  /** 7. Üstte pano bilgileri yazan, ortalanmış hücreli İngilizce çizelge */
  british(sh, b, x, y, h) {
    sh.text('DISTRIBUTION BOARD SCHEDULE', x, y + 7 * h, h * 1.5);
    sh.text(`Board name: ${b.name}`, x, y + 4 * h, h); sh.text(`Main switch: ${b.main} A`, x, y + 2 * h, h, 0, { src: 'schedule', board: b.name, no: null, f: 'main' });
    const W = [6, 9, 7, 14, 10, 22, 9], xs = [x]; for (const w of W) xs.push(xs[xs.length - 1] + w * h);
    const rows = [['Way', 'Rating (A)', 'Type', 'Cable size (mm²)', 'RCD (mA)', 'Designation', 'Load (kW)'], ...b.rows.map((r) => [r.no, r.In, r.curve, `${r.cores}x${r.S}`, r.rcd || 'NONE', r.desc, r.P / 1000])], F = [null, 'In', 'curve', 'section', 'rcd', null, 'P'];
    rows.forEach((row, i) => { const yy = y - i * 2 * h; sh.line(x, yy, xs[7], yy); row.forEach((s, c) => { sh.line(xs[c], yy, xs[c], yy - 2 * h); sh.text(s, (xs[c] + xs[c + 1]) / 2, yy - 1.5 * h, h, 1, i && F[c] ? tag(b, b.rows[i - 1], F[c]) : null); }); sh.line(xs[7], yy, xs[7], yy - 2 * h); });
    sh.line(x, y - rows.length * 2 * h, xs[7], y - rows.length * 2 * h);
    return x + 90 * h;
  },
};
const dt = (b, r, f) => ({ src: 'diagram', board: b.name, no: r && String(r.no), f });
const alt = (s) => s.replace(/^([A-Z]+)-(\d)/, '$1$2'); // DP-1 → DP1
const DIAGRAMS = {
  /** a. Bara dikey, çıkışlar sağa, yazılar yatay ve ayrı ayrı */
  sideways(sh, b, x, y, h) {
    const p = 4 * h, n = b.rows.length;
    sh.text(`${alt(b.name)} TEK HAT ŞEMASI`, x, y + 6 * h, h * 1.5);
    sh.line(x + 20 * h, y + p / 2, x + 20 * h, y - (n - 0.5) * p); sh.line(x, y - p, x + 20 * h, y - p);
    sh.text(`3x${b.main} A`, x + 4 * h, y - p + 0.4 * h, h, 0, dt(b, null, 'main'));
    b.rows.forEach((r, i) => {
      const yy = y - i * p, t = (s, dx, f) => sh.text(s, x + dx * h, yy + 0.4 * h, h, 0, f && dt(b, r, f));
      sh.line(x + 20 * h, yy, x + 85 * h, yy);
      t(`1x${r.In}A ${r.curve}`, 22, 'In'); t(`${r.cores}x${dec(r.S)} mm² NYM`, 38, 'section'); t(`${r.P} W`, 56, 'P'); sh.text(r.no, x + 87 * h, yy, h); sh.text(r.desc, x + 91 * h, yy, h);
    });
    return x + 125 * h;
  },
  /** b. Bara yatay, çıkışlar aşağı, dikey yazılar tek satırda birleşik */
  combined(sh, b, x, y, h) {
    const p = 6 * h, n = b.rows.length;
    sh.text(`SINGLE LINE DIAGRAM - ${b.name}`, x, y + 8 * h, h * 1.5);
    sh.line(x, y, x + (n + 0.5) * p, y); sh.line(x + p * 1.3, y, x + p * 1.3, y + 6 * h);
    sh.text(`MAIN SWITCH 3P ${b.main}A`, x + p * 1.3 + h, y + 3 * h, h, 0, dt(b, null, 'main'));
    b.rows.forEach((r, i) => {
      const xx = x + (i + 0.6) * p;
      sh.line(xx, y, xx, y - 40 * h);
      sh.text(`${r.curve}${r.In} ${r.ph ? '1P' : '3P'}`, xx - 0.4 * h, y - 12 * h, h, 0, dt(b, r, 'In'), { rotation: Math.PI / 2 });
      sh.text(`NYM ${r.cores}x${r.S}  L=${r.L} m`, xx - 0.4 * h, y - 38 * h, h, 0, dt(b, r, 'section'), { rotation: Math.PI / 2 });
      sh.text(`${r.P / 1000} kW ${r.ph ? PH[r.ph] : '3F'}`, xx + 1.4 * h, y - 38 * h, h, 0, dt(b, r, 'P'), { rotation: Math.PI / 2 });
      sh.text(r.no, xx, y - 42 * h, h, 1); sh.text(r.desc, xx + 2.8 * h, y - 38 * h, h, 0, null, { rotation: Math.PI / 2 });
    });
    return x + (n + 4) * p;
  },
  /** c. Yatay kısa yazılar, çıkışların altında üst üste; güç kW, devre numarası "L-3" değil "3" */
  stacked(sh, b, x, y, h) {
    const p = 13 * h, n = b.rows.length;
    sh.text(`PANO: ${b.name}`, x, y + 9 * h, h * 1.4);
    sh.line(x, y, x + n * p, y); sh.line(x + p / 2, y, x + p / 2, y + 7 * h);
    sh.text(`Ana şalter ${b.main}A`, x + p / 2 + h, y + 3 * h, h, 0, dt(b, null, 'main'));
    b.rows.forEach((r, i) => {
      const xx = x + (i + 0.5) * p, t = (s, k, f) => sh.text(s, xx + 0.6 * h, y - k * h, h, 0, f && dt(b, r, f));
      sh.line(xx, y, xx, y - 22 * h);
      t(r.no, 3); t(`${r.curve} ${r.In}A`, 7, 'In'); if (r.rcd) t('30 mA', 10, 'rcd'); t(`${r.cores}G${r.S}`, 14, 'section'); t(`${kw(r.P)} kW`, 17, 'P'); t(r.desc.slice(0, 12), 20);
    });
    return x + (n + 2) * p;
  },
  /** d. Blok içinde çizilmiş şema (tek INSERT), dikey ayrı yazılar */
  block(sh, b, x, y, h) {
    const E = [], q = new Sheet(null), D = sh.doc; q.doc = { ...D }; const p = 7 * h;
    q.text = (s, tx, ty, th, ha = 0, tg = null, more = {}) => { E.push(text('YAZI', String(s), tx, ty, th, ha, more)); if (tg) q.marks.push({ block: `SEMA_${b.name}`, i: E.length - 1, ...tg }); }; q.line = (...a) => E.push(line('CIZGI', ...a));
    q.text(`${b.name} TEK HAT`, 0, 9 * h, h * 1.5);
    q.line(0, 0, (b.rows.length + 0.5) * p, 0); q.line(p, 0, p, 7 * h); q.text(`3x${b.main}A`, p + h, 3 * h, h, 0, dt(b, null, 'main'));
    b.rows.forEach((r, i) => {
      const xx = (i + 0.6) * p, t = (s, dx, dy, f) => q.text(s, xx + dx * h, dy * h, h, 0, f && dt(b, r, f), { rotation: Math.PI / 2 });
      q.line(xx, 0, xx, -35 * h); t(`${r.curve}${r.In}A`, -0.4, -10, 'In'); t(`${r.cores}x${r.S}`, -0.4, -30, 'section'); t(`${r.P}W`, 1.4, -30, 'P'); t(r.desc, 2.8, -30); q.text(r.no, xx, -37 * h, h, 1);
    });
    D.blocks.set(`SEMA_${b.name}`, { name: `SEMA_${b.name}`, basePoint: { x: 0, y: 0, z: 0 }, entities: E });
    put(D, [{ type: 'INSERT', layer: '0', colorIndex: 256, name: `SEMA_${b.name}`, insertionPoint: { x, y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: 0, columnCount: 1, rowCount: 1 }]);
    sh.marks.push(...q.marks);
    return x + (b.rows.length + 4) * p;
  },
};

const LADDER = [6, 10, 16, 20, 25, 32, 40, 50, 63, 80];
/** Yazıdaki tek değeri değiştirir; değişen alan(lar) */
function change(T, m, s) {
  const other = (l, v) => T.pick(l.filter((x) => x !== v));
  if (m.f === 'In' || m.f === 'main') { const k = m.f === 'main' ? /(\d+)(?=\s*A|$)/ : /(?<!\d)(?!1x|3x|1P|3P)(\d{1,3})(?=\s*A|$|\s|$)/; const q = k.exec(s); return q && s.slice(0, q.index) + other(LADDER, +q[1]) + s.slice(q.index + q[1].length); }
  if (m.f === 'section') return s.replace(/([35][xG])(\d+(?:[.,]\d+)?)/, (_, a, v) => a + other(['1.5', '2.5', '4', '6', '10'], v.replace(',', '.')));
  if (m.f === 'P') { const q = /\d+(?:[.,]\d+)?/.exec(s); const v = +q[0].replace(',', '.') * T.pick([1.2, 1.5, 2]); return s.slice(0, q.index) + String(+v.toFixed(3)).replace('.', q[0].includes(',') ? ',' : '.') + s.slice(q.index + q[0].length); }
  if (m.f === 'phase') { const l = /^L/.test(s) ? ['L1', 'L2', 'L3'] : ['R', 'S', 'T']; return l.includes(s) ? other(l, s) : null; }
  if (m.f === 'curve') return other(['B', 'C', 'D'], s);
  if (m.f === 'rcd') return /30/.test(s) ? s.replace('30', '300') : null;
  if (m.f === 'L') return String(+s + T.int(2, 15));
  return null;
}

function build(T, S, D, h, nBoards) {
  const doc = sampleDoc('yabanci', 4, [['YAZI', '#ffffff'], ['CIZGI', '#888888']]), sh = new Sheet(doc), boards = ['DP-1', 'DP-2', 'TP-1'].slice(0, nBoards).map((n) => board(T, n, T.int(4, 11)));
  let x = 0;
  for (const b of boards) x = SCHEDULES[S](sh, b, x, 0, h) + 20 * h;
  x = 0;
  for (const b of boards) x = DIAGRAMS[D](sh, b, x, 200 * h, h) + 20 * h;
  return { doc, sh, boards };
}

test('yabancı düzenler: yedi cetvel × dört şema biçimi, temizde çelişki yok, tek değişiklikte yalnız o çelişki', () => {
  let seed = SEED * 100;
  const missed = [], extra = [], clean = [], by = new Map(), low = [];
  let n = 0, hit = 0, alarms = 0, projects = 0, compared = 0;
  for (const S of Object.keys(SCHEDULES)) for (const D of Object.keys(DIAGRAMS)) for (let k = 0; k < ROUNDS; k++) {
    const r = rng(++seed), T = { r, pick: (a) => a[Math.floor(r() * a.length)], int: (a, b) => a + Math.floor(r() * (b - a + 1)) };
    const { doc, sh, boards } = build(T, S, D, T.pick([1, 2.5, 30]), 1 + (k % 3)), r0 = crossCheck(doc);
    projects++; compared += r0.summary.compared;
    const lines = boards.reduce((a, b) => a + b.rows.length, 0), name = `${S}×${D}#${seed}`;
    if (r0.summary.compared < lines * 4) low.push(`${name}: ${r0.summary.compared} karşılaştırma, ${lines} linye; ${r0.documents.map((d) => `${d.kind}:${d.name}:${d.rows}`).join(' ')}`);
    clean.push(...r0.conflicts.map((x) => `${name}: ${x.message}`));
    const both = sh.marks.filter((m) => { const o = sh.marks.find((q) => q.src !== m.src && q.board === m.board && q.no === m.no && (q.f === m.f || (m.f === 'curve' && q.f === 'In'))); return o || (m.f === 'phase' && D === 'combined') || (m.f === 'L' && D === 'combined'); });
    for (const f of new Set(both.map((m) => `${m.src}:${m.f}`))) {
      const m = T.pick(both.filter((q) => `${q.src}:${q.f}` === f)), e = m.block ? doc.blocks.get(m.block).entities[m.i] : doc.items.get(m.id).e;
      let old, set;
      if (m.cell) { const T0 = e._tbl; e._tbl = structuredClone(T0); const txt = cellPlain(cellAt(T0, ...m.cell)), v = change(T, m, txt); if (v == null || v === txt) { e._tbl = T0; continue; } setText(e._tbl, ...m.cell, v); m.note = `${txt} → ${v}`; set = () => { e._tbl = T0; }; } else { old = e.text; const v = change(T, m, old); if (v == null || v === old) continue; e.text = v; m.note = `${old} → ${v}`; set = () => { e.text = old; }; }
      const q = crossCheck(doc); set();
      const base = new Set(r0.conflicts.map((c) => c.message)), fresh = q.conflicts.filter((c) => !base.has(c.message)), same = (c) => c.field === m.f && (c.board === m.board || c.board === alt(m.board)) && (c.circuit || null) === m.no;
      const ok = fresh.some(same), bad = fresh.filter((c) => !same(c)), g = by.get(name.split('#')[0]) || { n: 0, hit: 0, extra: 0 };
      n++; g.n++; if (ok) { hit++; g.hit++; } else missed.push(`${name} ${f} ${m.board}/${m.no}: ${m.note}`);
      if (bad.length) { alarms++; g.extra++; extra.push(`${name} ${f} ${m.board}/${m.no}: ${m.note} ⇒ ${bad.map((c) => c.message).join(' | ')}`); }
      by.set(name.split('#')[0], g);
    }
  }
  if (DUMP) { console.log(JSON.stringify({ projects, n, hit, alarms, clean: clean.length, low: low.length, compared })); for (const [k, g] of by) console.log(`${k}: ${g.hit}/${g.n}, fazladan ${g.extra}`); console.log(['AZ OKUNAN', ...low.slice(0, 20), 'KAÇAN', ...missed.slice(0, 20), 'FAZLA', ...extra.slice(0, 15), 'TEMİZDE', ...clean.slice(0, 20)].join('\n')); }
  assert.deepEqual(clean, []);
  assert.deepEqual(low, []);
  assert.ok(n >= 7 * 4 * ROUNDS * 5, `${n} değişiklik`);
  assert.ok(hit / n >= 0.97, `bulunan ${hit}/${n}\n${missed.join('\n')}`);
  assert.ok(alarms / n <= 0.02, `fazladan ${alarms}/${n}\n${extra.join('\n')}`);
});
