// Çapraz kontrol ölçü aleti: kör düzenlerin (rc10-capraz-kor*.test.js) ortak çizim alıcısı, pano üreticisi ve sayacı.
// Okuyucunun kodundan bağımsızdır: düzen, çizdiği yazıların taşıdığı değerleri kendisi bildirir; sayaç okunanı bununla karşılaştırır.
import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { crossCheck, readDocuments } from '../src/crosscheck/index.js';
import { sampleDoc, line, text, put } from '../src/samples/common.js';

export function rng(a) { return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const tr = (v) => String(+(+v).toFixed(3)).replace('.', ','), en = (v) => String(+(+v).toFixed(3));

// ------------------------------------------------------------------ pano

const LOADS = [
  ['Salon aydınlatma', 'L'], ['Koridor aydınlatma', 'L'], ['Salon prizleri', 'S'], ['Mutfak prizleri', 'S'], ['Fırın', 'O'], ['Bulaşık makinesi', 'S'], ['Klima', 'T'], ['Çamaşır makinesi', 'S'],
  ['Yatak odası aydınlatma', 'L'], ['Hidrofor', 'T'], ['Ofis prizleri', 'S'], ['Bahçe aydınlatma', 'L'], ['Kompresör', 'T'], ['Toplantı odası prizleri', 'S'],
];
/** Tutarlı pano: gücü akıma, akımı kesite uygun. Yedek satırın yalnız numarası ve koruması vardır. */
export function mk(name, n, seed = 1, { spare = 0, main = 63, no = (i) => String(i) } = {}) {
  const r = rng(seed * 7919), pick = (a) => a[Math.floor(r() * a.length)], rows = [];
  for (let i = 1; i <= n; i++) {
    const [desc, k] = LOADS[(i - 1 + seed) % LOADS.length], p1 = 1 + ((i - 1) % 3);
    rows.push({ no: no(i), desc, curve: 'C', ...{
      L: () => ({ P: pick([0.24, 0.36, 0.48, 0.6]), In: 10, curve: 'B', S: 1.5, cores: 3, ph: p1, rcd: 30 }),
      S: () => ({ P: pick([0.9, 1.2, 1.5, 2.1]), In: 16, curve: 'B', S: 2.5, cores: 3, ph: p1, rcd: 30 }),
      O: () => ({ P: pick([2.5, 3.2]), In: 20, S: 4, cores: 3, ph: p1, rcd: 30 }),
      T: () => ({ P: pick([4, 5.5, 7.5]), In: pick([20, 25]), S: pick([4, 6]), cores: 5, ph: 0, rcd: 300 }),
    }[k](), L: 8 + Math.floor(r() * 40) });
  }
  for (let i = 0; i < spare; i++) rows.push({ no: no(n + i + 1), desc: 'Yedek', spare: true, In: 16, curve: 'C' });
  const sum = +rows.reduce((a, q) => a + (q.P || 0), 0).toFixed(3);
  return { name, rows, main, S: main > 63 ? 25 : 16, sum, ks: 0.6, demand: +(sum * 0.6).toFixed(3) };
}
export const FIELDS = ['P', 'In', 'curve', 'S', 'cores', 'rcd', 'ph', 'L'];
/** Düzenin çizdiği alanlar: say(b, ['P','In'], ['main']) */
export const say = (b, fields, top = []) => ({ name: b.name, src: b, ...Object.fromEntries(top.map((k) => [k, b[k]])), fields, rows: b.rows.map((r) => ({ no: r.no, spare: !!r.spare, ...Object.fromEntries((r.spare ? [] : fields).map((f) => [f, r[f]])) })) });

// ------------------------------------------------------------------ çizim alıcısı (birim: yazı yüksekliği)

export class Sheet {
  constructor({ u = 2.5, units = 4, turn = 0 } = {}) { this.doc = sampleDoc('kor', units, [['YAZI', '#ffffff'], ['CIZGI', '#888888']]); this.u = u; this.turn = turn; this.ox = this.oy = 0; }
  at(x, y) { const X = (x + this.ox) * this.u, Y = (y + this.oy) * this.u; return this.turn === 90 ? [-Y, X] : this.turn === 270 ? [Y, -X] : [X, Y]; }
  add(e) { return put(this.doc, [e])[0]; }
  /** ha 0 sol 1 orta 2 sağ; rot derece; m: MTEXT (sol üst köşe verilir) */
  T(s, x, y, { h = 1, ha = 0, rot = 0, m = false, w = 0, va = 0 } = {}) {
    const [X, Y] = this.at(x, y), a = ((rot + this.turn) * Math.PI) / 180;
    if (m) return this.add({ type: 'MTEXT', layer: 'YAZI', colorIndex: 256, text: String(s), insertionPoint: { x: X, y: Y, z: 0 }, textHeight: h * this.u, rotation: a, rectWidth: w * this.u, attachmentPoint: 1 + ha + (va ? 3 : 0) });
    return this.add(text('YAZI', String(s), X, Y, h * this.u, ha, { rotation: a }));
  }
  L(x1, y1, x2, y2) { this.add(line('CIZGI', ...this.at(x1, y1), ...this.at(x2, y2))); }
  P(pts, closed = false) { this.add({ type: 'LWPOLYLINE', layer: 'CIZGI', colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0, vertices: pts.map((p) => { const [x, y] = this.at(...p); return { x, y, bulge: 0 }; }) }); }
  R(x0, y0, x1, y1) { this.P([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], true); }
  O(x, y, r) { const [X, Y] = this.at(x, y); this.add({ type: 'CIRCLE', layer: 'CIZGI', colorIndex: 256, center: { x: X, y: Y, z: 0 }, radius: r * this.u }); }
  /** Öznitelikli blok: atts [[etiket, değer, dx, dy, {h, ha, rot}]]; body: blok içi yerel çizgiler */
  B(name, x, y, atts, body = []) {
    const u = this.u, a = (this.turn * Math.PI) / 180;
    if (!this.doc.blocks.has(name)) this.doc.blocks.set(name, { name, basePoint: { x: 0, y: 0, z: 0 }, entities: [...body.map(([p, q, r, s]) => line('CIZGI', p * u, q * u, r * u, s * u)), ...atts.map(([tag, , dx, dy, o = {}]) => ({ type: 'ATTDEF', layer: 'YAZI', colorIndex: 256, tag, prompt: tag, text: '', startPoint: { x: dx * u, y: dy * u }, textHeight: (o.h || 1) * u, rotation: 0 }))] });
    const [X, Y] = this.at(x, y);
    this.add({ type: 'INSERT', layer: '0', colorIndex: 256, name, insertionPoint: { x: X, y: Y, z: 0 }, xScale: 1, yScale: 1, zScale: 1, rotation: a, columnCount: 1, rowCount: 1,
      attribs: atts.map(([tag, v, dx, dy, o = {}]) => { const [ax, ay] = this.at(x + dx, y + dy); return { type: 'ATTRIB', layer: 'YAZI', colorIndex: 256, tag, text: String(v), startPoint: { x: ax, y: ay }, endPoint: { x: ax, y: ay }, textHeight: (o.h || 1) * u, rotation: a + ((o.rot || 0) * Math.PI) / 180, halign: o.ha || 0, valign: 0, xScale: 1 }; }) });
  }
  /** Izgara. Hücre: yazı | {s, span, ha, m, rot, dy}; lines: all | cols | rows | outer | none. Alt kenar döner. */
  grid(x, y, W, rows, { rh = 2, ha = 0, lines = 'all', heights = null } = {}) {
    const xs = [x]; for (const w of W) xs.push(xs[xs.length - 1] + w);
    const X1 = xs[xs.length - 1], ys = [y]; rows.forEach((_, i) => ys.push(ys[i] - (heights?.[i] || rh)));
    const yb = ys[ys.length - 1], hl = lines === 'all' || lines === 'rows', vl = lines === 'all' || lines === 'cols';
    rows.forEach((row, i) => {
      const H = ys[i] - ys[i + 1];
      if (hl) this.L(x, ys[i], X1, ys[i]);
      let c = 0;
      for (const q of row) {
        const o = q !== null && typeof q === 'object' ? q : { s: q }, x0 = xs[c], x1 = xs[c + (o.span || 1)], a = o.ha ?? ha;
        if (vl) this.L(x0, ys[i], x0, ys[i + 1]);
        if (o.s !== '' && o.s != null) {
          if (o.rot) this.T(o.s, (x0 + x1) / 2 + 0.5, ys[i + 1] + 0.5, { rot: 90 });
          else if (o.m) this.T(o.s, a === 1 ? (x0 + x1) / 2 : a === 2 ? x1 - 0.5 : x0 + 0.5, ys[i] - 0.4, { m: true, ha: a });
          else this.T(o.s, a === 1 ? (x0 + x1) / 2 : a === 2 ? x1 - 0.5 : x0 + 0.5, ys[i + 1] + (H - 1) / 2 + (o.dy || 0), { ha: a });
        }
        c += o.span || 1;
      }
      if (vl) this.L(X1, ys[i], X1, ys[i + 1]);
    });
    if (hl) this.L(x, yb, X1, yb);
    if (lines === 'outer' || lines === 'cols') { this.L(x, y, X1, y); this.L(x, yb, X1, yb); }
    if (lines === 'outer' || lines === 'rows') { this.L(x, y, x, yb); this.L(X1, y, X1, yb); }
    return yb;
  }
}

// ------------------------------------------------------------------ karşı belge: okunduğu bilinen yalın düzen

const PH = ['3F', 'L1', 'L2', 'L3'];
export function refSchedule(sh, b, x, y) {
  sh.T(`${b.name} YÜKLEME CETVELİ`, x, y + 3, { h: 1.5 });
  sh.grid(x, y, [6, 24, 10, 8, 10, 10, 10], [['No', 'Açıklama', 'Güç (kW)', 'Faz', 'Koruma', 'KAK (mA)', 'Kablo'], ...b.rows.map((r) => (r.spare ? [r.no, 'Yedek', '', '', `${r.curve}${r.In}`, '', ''] : [r.no, r.desc, tr(r.P), PH[r.ph], `${r.curve}${r.In}`, r.rcd || '-', `${r.cores}x${tr(r.S)}`]))]);
  sh.T(`TOPLAM GÜÇ: ${tr(b.sum)} kW`, x, y - (b.rows.length + 1) * 2 - 3); sh.T(`Ana şalter: 3x${b.main} A`, x, y - (b.rows.length + 1) * 2 - 6);
}
export function refDiagram(sh, b, x, y) {
  sh.T(`${b.name} TEK HAT ŞEMASI`, x, y + 12, { h: 1.5 });
  sh.L(x, y, x + b.rows.length * 14, y); sh.L(x + 7, y, x + 7, y + 9); sh.T(`Ana şalter 3x${b.main}A`, x + 8, y + 5);
  b.rows.forEach((r, i) => {
    const q = x + 7 + i * 14, t = (s, k) => sh.T(s, q + 0.8, y - k);
    sh.L(q, y, q, y - 24); sh.T(r.no, q, y - 27, { ha: 1 }); t(`${r.curve}${r.In}`, 6);
    if (r.spare) { t('Yedek', 21); return; }
    if (r.rcd) t(`${r.rcd} mA`, 9);
    t(`${r.cores}x${tr(r.S)}`, 12); t(`${tr(r.P)} kW`, 15); t(PH[r.ph], 18); t(r.desc.slice(0, 11), 21);
  });
}

// ------------------------------------------------------------------ sayaç

const near = (a, b) => Math.abs(a - b) <= 0.006 * Math.max(1, Math.abs(b));
/** Okunan alanın değeri; undefined: okunamadı */
function got(row, f) {
  const val = (o) => (o && o.conf !== 'unreadable' && o.v != null ? o.v : undefined);
  switch (f) {
    case 'P': case 'L': return val(row[f]);
    case 'In': return val(row.breaker)?.In ?? undefined;
    case 'curve': return val(row.breaker)?.curve ?? undefined;
    case 'S': return val(row.cable)?.S ?? undefined;
    case 'cores': return val(row.cable)?.cores ?? undefined;
    case 'rcd': return val(row.rcd)?.idn ?? undefined;
    case 'ph': { const v = val(row.phase); return !v ? undefined : v.n === 3 ? 0 : v.ph ? +v.ph.slice(1) : undefined; }
    default: return undefined;
  }
}
const key = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+(?=\d)/, '');
const LADDER = [10, 16, 20, 25, 32, 40], CS = [1.5, 2.5, 4, 6, 10], step = (l, v) => l[(l.indexOf(v) + 1) % l.length];
/** Bütün değerleri değişmiş aynı pano: "aynı" denen her madde yanlış aynıdır */
export function changed(b) {
  const rows = b.rows.map((r) => (r.spare ? { ...r, In: step(LADDER, r.In), curve: 'B' } : { ...r, P: +(r.P * 1.5).toFixed(3), In: step(LADDER, r.In), curve: r.curve === 'B' ? 'C' : 'B', S: step(CS, r.S), rcd: r.rcd === 30 ? 300 : 30, ph: r.ph ? 1 + (r.ph % 3) : 0 }));
  return { ...b, rows, main: b.main === 63 ? 80 : 63, sum: +rows.reduce((a, r) => a + (r.P || 0), 0).toFixed(3) };
}

/** Bir düzen: okunan ↔ çizilen, aynı değerli karşı belgeyle yanlış çelişki, değişik değerli karşı belgeyle yanlış "aynı" */
export function measure(kind, layout, opt = {}) {
  const make = (ref) => {
    const sh = new Sheet(opt), truth = layout(sh);
    if (ref) { let x = 0; sh.turn = 0; sh.ox = 0; sh.oy = 0; for (const b of truth) { (kind === 'schedule' ? refDiagram : refSchedule)(sh, ref(b.src), x + 3000, 3000); x += Math.max(130, b.rows.length * 14 + 40); } }
    return { sh, truth };
  };
  const { sh, truth } = make(null), R = readDocuments(sh.doc), docs = R.docs.filter((d) => d.kind === kind && d.rows.length), out = { right: 0, unread: 0, wrong: 0, ghosts: 0, rows: 0, rowsRead: 0, notes: [], told: R.unread.length > 0, stray: R.docs.filter((d) => d.kind !== kind && d.kind !== 'riser').length };
  const used = new Set(), num = (f, v, w) => (v === undefined ? 'unread' : (f === 'curve' ? v === w : near(v, w)) ? 'right' : 'wrong');
  for (const b of truth) {
    const mine = docs.filter((d) => d.name?.v && key(d.name.v) === key(b.name)), rows = mine.flatMap((d) => d.rows);
    mine.forEach((d) => used.add(d));
    for (const f of ['main', 'sum', 'demand']) if (b[f] != null) { const o = mine.map((d) => d[{ main: 'main', sum: 'sumP', demand: 'demand' }[f]]).find((q) => q && q.v != null && q.conf !== 'unreadable'), v = f === 'main' ? o?.v.In ?? undefined : o?.v, k = num(f, v, b[f]); out[k]++; if (k === 'wrong') out.notes.push(`${b.name} ${f}: ${v} ≠ ${b[f]}`); }
    const seen = new Set();
    for (const r of b.rows) {
      out.rows++;
      const q = rows.filter((x) => x.no?.v != null && key(x.no.v) === key(r.no))[0];
      if (q) { out.rowsRead++; seen.add(q); }
      if (r.spare) { if (q && !q.spare && (got(q, 'P') || 0) > 0) { out.wrong++; out.notes.push(`${b.name}/${r.no} yedek değil`); } continue; }
      for (const f of b.fields) { const v = q && got(q, f), k = num(f, v, r[f]); out[k]++; if (k === 'wrong') out.notes.push(`${b.name}/${r.no} ${f}: ${v} ≠ ${r[f]}`); }
    }
    for (const x of rows) if (!seen.has(x) && x.no?.v != null && x.no.conf !== 'unreadable') { out.ghosts++; out.notes.push(`${b.name}: hayalet satır ${x.no.v}`); }
  }
  for (const d of docs) if (!used.has(d) && d.name?.v) { out.ghosts += d.rows.length; out.notes.push(`hayalet pano ${d.name.v} (${d.rows.length} satır)`); }
  const clean = crossCheck(make((b) => b).sh.doc);
  out.compared = clean.summary.compared; out.falseConflict = clean.conflicts.length; out.notes.push(...clean.conflicts.slice(0, 4).map((x) => `ÇELİŞKİ ${x.message}`));
  const dirty = crossCheck(make(changed).sh.doc), CHECK = new Set(['P', 'In', 'section', 'curve', 'rcd', 'phase', 'main', 'sum']), of = (p) => new Set(truth.flatMap((b) => b.src.rows.filter(p).map((r) => `${key(b.name)}/${key(r.no)}`))), three = of((r) => r.ph === 0 || r.spare), spare = of((r) => r.spare);
  const bad = dirty.items.filter((x) => x.outcome === 'same' && CHECK.has(x.field) && !(x.field === 'phase' && three.has(`${key(x.board)}/${key(x.circuit)}`)) && !(x.field === 'rcd' && spare.has(`${key(x.board)}/${key(x.circuit)}`)) && new Set(x.values.map((v) => v.source)).size > 1);
  out.falseSame = bad.length; out.notes.push(...bad.slice(0, 3).map((x) => `YANLIŞ AYNI ${x.message}`));
  out.found = dirty.conflicts.length;
  const values = out.right + out.unread + out.wrong;
  out.verdict = out.wrong || out.ghosts || out.falseConflict || out.falseSame ? 'YANLIŞ' : out.rowsRead >= out.rows * 0.9 && out.right >= values * 0.8 ? 'doğru' : out.rowsRead && out.right >= values * 0.25 ? 'kısmen' : 'okunamadı';
  return out;
}

/** Bir takımın tablosu ve toplamları */
export function runSet(sets) {
  const rows = [], sum = { doğru: 0, kısmen: 0, okunamadı: 0, YANLIŞ: 0, right: 0, unread: 0, wrong: 0, ghosts: 0, falseConflict: 0, falseSame: 0, silent: 0, n: 0 };
  for (const [kind, list] of sets) for (const [name, [layout, opt]] of Object.entries(list)) {
    let r;
    try { r = measure(kind, layout, opt); } catch (e) { r = { verdict: 'YANLIŞ', notes: [`HATA ${e.stack.split('\n').slice(0, 3).join(' ')}`], right: 0, unread: 0, wrong: 1, ghosts: 0, falseConflict: 0, falseSame: 0 }; }
    rows.push({ kind, name, ...r }); sum.n++; sum[r.verdict]++;
    if (r.verdict === 'okunamadı' && !r.told) sum.silent++;
    for (const k of ['right', 'unread', 'wrong', 'ghosts', 'falseConflict', 'falseSame']) sum[k] += r[k];
  }
  return { rows, sum };
}
export const show = ({ rows, sum }) => [...rows.map((r) => `${r.kind === 'schedule' ? 'C' : 'Ş'} ${r.name.padEnd(26)} ${r.verdict.padEnd(10)} satır ${r.rowsRead}/${r.rows}  doğru ${r.right} okunmadı ${r.unread} yanlış ${r.wrong} hayalet ${r.ghosts}  yanlış çelişki ${r.falseConflict} yanlış aynı ${r.falseSame}  karş. ${r.compared} bulunan ${r.found}${r.told ? '  (bildirildi)' : ''}${r.notes.length ? `\n      ${r.notes.slice(0, 5).join('\n      ')}` : ''}`), JSON.stringify(sum)].join('\n');

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  test('ölçü aleti: karşı belgelerin ikisi de tam okunur, değişen değer "aynı" sayılmaz, yanlış okuma yakalanır', () => {
    const b = mk('DP-1', 9, 1, { spare: 1 }), F = ['P', 'In', 'curve', 'S', 'cores', 'rcd', 'ph'];
    const s = measure('schedule', (sh) => { refSchedule(sh, b, 0, 0); return [say(b, F, ['main', 'sum'])]; }), d = measure('diagram', (sh) => { refDiagram(sh, b, 0, 0); return [say(b, F, ['main'])]; });
    for (const r of [s, d]) { assert.equal(r.verdict, 'doğru', r.notes.join('\n')); assert.equal(r.unread, 0); assert.ok(r.found >= 9 * 5, `${r.found}`); assert.ok(r.compared >= 9 * 6); }
    // çizilenle bildirilen ayrıysa sayaç bunu görür
    const lie = measure('schedule', (sh) => { refSchedule(sh, changed(b), 0, 0); return [say(b, F, ['main'])]; });
    assert.equal(lie.verdict, 'YANLIŞ'); assert.ok(lie.wrong >= 9 * 5 && lie.falseConflict > 0);
  });
}
