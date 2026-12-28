// Çapraz kontrol — tek hat şeması okuma: baraya bağlı çıkışların yanındaki yazılar (dikey ya da yatay), ana şalter, besleme, pano adı;
// kolon şemasındaki pano kutuları ve besleme bağları. Saf mantık, DOM yok. Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
//
// Yöntem: koruma yazıları aynı hizada dizilir (çıkışlar). Kablo, güç, KAK, numara… yazıları aynı aralıkla yinelenir; her türün
// çıkışa göre kayması en çok yazıyı açıklayan kaymadır. Böylece yazının hangi çıkışa ait olduğu yakınlıkla TAHMİN edilmez.
import { fold, dissect, circuitNo, circuitRef, parseCounts, weaker, boardKey, looksLikeBoard, CERTAIN, PROBABLE } from './values.js';
import { titleName, isTitle, readSummary, isSpareDesc } from './words.js';
import { addSummary, prepare } from './schedule.js';
import { range } from './flatten.js';
import { tOut } from '../i18n.js';

const uniq = (a) => [...new Set(a)];
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const MAIN = /ANA\s*(?:SALTER|KESICI|SIGORTA)|GIRIS\s*SALTERI|MAIN|INCOMER/;
/** Ana şalter yazısı: Türkçe, İngilizce ya da çizimin çıktı dilinde */
const isMain = (F) => { const own = fold(tOut('ANA ŞALTER 3x{a} A', { a: 1 })).split('3X')[0].trim(); return MAIN.test(F) || (own.length > 2 && F.includes(own)); };
const DEVICE = /SIGORTA|OTOMAT|KESICI|MCB|MCCB|RCBO|RCD|BREAKER|FUSE|KAK/;
/** Bütün yazıları aynı tanınmayan sözcükle başlayan dizi ("HAUPTSCHALTER 3x40 A") çıkış değildir: başka dilde ana şalter yazısı olabilir */
const strangeWord = (list) => { const w = new Set(list.map((c) => /^\s*(\D{3,}?)\s*\d/.exec(fold(c.t.s))?.[1].trim())); const [x] = w; return w.size === 1 && !!x && /\p{L}{4}|[\u2e80-\uffdc]{2}/u.test(x) && !DEVICE.test(x); };

/** Eksen: 'x' çıkışlar yan yana, 'y' çıkışlar alt alta */
const along = (t, ax) => (ax === 'x' ? t.x : t.y), cross = (t, ax) => (ax === 'x' ? t.y : t.x);
const lo = (t, ax) => (ax === 'x' ? t.y0 : t.x0), hi = (t, ax) => (ax === 'x' ? t.y1 : t.x1);
/** Çıkışa paralel çizgiler (pos: çıkış ekseni) ve baraya paralel çizgiler (pos: çapraz eksen) */
const branchLines = (S, ax, a, b) => (ax === 'x' ? range(S.vByX, 'x', a, b).map((l) => ({ p: l.x, a: l.a, b: l.b })) : range(S.hByY, 'y', a, b).map((l) => ({ p: l.y, a: l.a, b: l.b })));
const busLines = (S, ax, a, b) => (ax === 'x' ? range(S.hByY, 'y', a, b).map((l) => ({ p: l.y, a: l.a, b: l.b })) : range(S.vByX, 'x', a, b).map((l) => ({ p: l.x, a: l.a, b: l.b })));

/** Aynı hizadaki koruma yazıları → çıkış dizileri */
function rowsOfBreakers(S, list) {
  const lanes = [];
  for (const ax of ['x', 'y']) for (const d of [0, 1]) {
    const L = list.filter((c) => c.t.d === d).sort((a, b) => cross(a.t, ax) - cross(b.t, ax) || along(a.t, ax) - along(b.t, ax));
    let run = [];
    const flush = () => { if (run.length > 1) for (const part of splitGaps(S, run.sort((a, b) => along(a.t, ax) - along(b.t, ax)), ax)) if (part.length > 1 && !strangeWord(part)) lanes.push({ ax, d, list: part, bus: onBus(S, part, ax) }); run = []; };
    for (const c of L) { if (run.length && cross(c.t, ax) - cross(run[run.length - 1].t, ax) > c.t.h * 0.5) flush(); run.push(c); }
    flush();
  }
  return lanes.sort((a, b) => b.bus - a.bus || b.list.length - a.list.length); // yan yana şemaların ana şalterleri de bir dizi oluşturur: ortak barası olan dizi önce okunur
}
/** Dizinin yakınında bütün çıkışları birleştiren bir bara var mı */
function onBus(S, part, ax) {
  const ps = part.map((c) => along(c.t, ax)), a = ps[0], b = ps[ps.length - 1], h = part[0].t.h, q = cross(part[0].t, ax), pitch = (b - a) / (ps.length - 1), far = Math.max(pitch * 4, h * 60);
  return busLines(S, ax, q - far, q + far).some((l) => l.a <= a + pitch * 0.3 && l.b >= b - pitch * 0.3);
}
/** Diziyi pano sınırlarında böler: aradan ortak bara geçmiyorsa ve boşluk büyükse */
function splitGaps(S, run, ax) {
  const diffs = run.slice(1).map((c, i) => along(c.t, ax) - along(run[i].t, ax)).filter((v) => v > 0), pitch = median(diffs) || 0, h = run[0].t.h, q = cross(run[0].t, ax);
  const bus = busLines(S, ax, q - Math.max(pitch * 4, h * 60), q + Math.max(pitch * 4, h * 60)), out = [[run[0]]];
  const spans = (a, b) => bus.some((l) => l.a <= a + pitch * 0.3 && l.b >= b - pitch * 0.3);
  const anyBus = run.slice(1).some((c, i) => spans(along(run[i].t, ax), along(c.t, ax)));
  for (let i = 1; i < run.length; i++) {
    const a = along(run[i - 1].t, ax), b = along(run[i].t, ax);
    if (b - a < h * 0.3) continue; // üst üste kopya yazı
    if (anyBus ? !spans(a, b) : b - a > Math.max(pitch * 1.8, h * 3)) out.push([]);
    out[out.length - 1].push(run[i]);
  }
  return out;
}

/** Bir türün yazıları ↔ çıkışlar: en çok yazıyı açıklayan kayma. → {map: [[yazı, çıkış yeri]], sure} */
function matchLane(ts, ps, pitch, ax) {
  const tol = pitch * 0.13, votes = [];
  for (const t of ts) { const a = along(t, ax); for (const p of ps) if (Math.abs(a - p) <= pitch * 1.05) votes.push(a - p); }
  if (!votes.length) return null;
  let best = null, second = null;
  const seen = [];
  for (const o of votes) {
    if (seen.some((s) => Math.abs(s - o) < tol)) continue;
    seen.push(o);
    const got = ts.filter((t) => ps.some((p) => Math.abs(along(t, ax) - p - o) <= tol)).length, c = { o, got };
    const better = (x, y) => !y || x.got > y.got || (x.got === y.got && Math.abs(x.o) < Math.abs(y.o));
    if (better(c, best)) { second = best; best = c; } else if (better(c, second)) second = c;
  }
  const near = Math.abs(best.o) < pitch * 0.35 && (!second || Math.abs(second.o) > pitch * 0.5);
  return { o: best.o, got: best.got, sure: near || !second || best.got > second.got };
}

/** "C1, C2, K1" hem şalter (1 A) hem linye numarası olabilir: aynı sırada başka linye numaraları varsa ya da 1, 2, 3 diye artıyorsa numaradır */
function codeNumbers(list, ax, h) {
  const bins = new Map(), out = new Set();
  for (const t of list) { const no = circuitNo(t.s); if (!no) continue; const k = `${t.d}|${Math.round(cross(t, ax) / (h * 1.2))}`; if (!bins.has(k)) bins.set(k, []); bins.get(k).push({ t, no, code: /^[BCDKZ](\d{1,2})$/.exec(no) }); }
  for (const b of bins.values()) {
    const c = b.filter((x) => x.code), v = uniq(c.map((x) => +x.code[1])).sort((p, q) => p - q);
    if (c.length < b.length ? c.every((x) => +x.code[1] < 6) || b.length - c.length > c.length : v.length === c.length && v.length > 2 && v[v.length - 1] - v[0] === v.length - 1) c.forEach((x) => out.add(x.t));
  }
  return out;
}

function readLane(S, lane, boxes) {
  const { ax } = lane, h = median(lane.list.map((c) => c.t.h)), ps0 = lane.list.map((c) => along(c.t, ax)), q = cross(lane.list[0].t, ax);
  const pitch = median(ps0.slice(1).map((p, i) => p - ps0[i])), p0 = ps0[0], pn = ps0[ps0.length - 1];
  if (!(pitch > h * 0.8)) return null;
  const free = (a, b, p) => !boxes.some((B) => (ax === 'x' ? p > B[0] - h && p < B[2] + h && b > B[1] && a < B[3] : p > B[1] - h && p < B[3] + h && b > B[0] && a < B[2]));
  // şemanın çapraz uzanımı: çıkış çizgileri, araya giren semboller atlanarak
  const cap = pitch * 6 + h * 50;
  let a = q - h * 2, b = q + h * 2;
  const L = branchLines(S, ax, p0 - pitch, pn + pitch).filter((l) => l.b > q - cap && l.a < q + cap && l.b - l.a < cap * 2 && free(l.a, l.b, l.p));
  for (let grown = true; grown;) { grown = false; for (const l of L) if (l.b > a - h * 3.6 && l.a < b + h * 3.6 && (l.a < a || l.b > b)) { a = Math.min(a, l.a); b = Math.max(b, l.b); grown = true; } }
  a = Math.max(a, q - cap); b = Math.min(b, q + cap);
  const bus = busLines(S, ax, a - h * 2, b + h * 2).filter((l) => Math.min(l.b, pn) - Math.max(l.a, p0) >= (pn - p0) * 0.6 && free(l.p, l.p, (Math.max(l.a, p0) + Math.min(l.b, pn)) / 2)).sort((x, y) => (y.b - y.a) - (x.b - x.a) || Math.abs(x.p - q) - Math.abs(y.p - q))[0] || null;
  const side = bus ? Math.sign(q - bus.p) || 1 : 0;
  const [c0, c1] = side > 0 ? [bus.p - h * 0.2, b + h * 6] : side < 0 ? [a - h * 6, bus.p + h * 0.2] : [a - h * 6, b + h * 6];
  const [f0, f1] = side > 0 ? [a - h * 14, bus.p] : side < 0 ? [bus.p, b + h * 14] : [c0, c1];
  const inBox = (t, x0, x1, u0, u1) => { const v = along(t, ax), m = (lo(t, ax) + hi(t, ax)) / 2, n = cross(t, ax); return v >= x0 && v <= x1 && ((n >= u0 && n <= u1) || (m >= u0 && m <= u1)); };
  const Y = ax === 'x' ? [Math.min(c0, f0), Math.max(c1, f1)] : [p0 - pitch * 1.6, pn + pitch * 1.6];
  const pool = range(S.byY, 'y0', Y[0] - cap, Y[1] + h * 4).filter((t) => !S.used.has(t) && t.d >= 0 && t.h < h * 4);
  const mine = pool.filter((t) => inBox(t, p0 - pitch * 1.05, pn + pitch * 1.05, c0, c1) && !isTitle(t.s, 'diagram') && !isTitle(t.s, 'schedule'));

  // türlere göre dizi
  const lanes = new Map(), add = (k, t, x) => { if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push({ t, q: x }); };
  const short = codeNumbers(mine, ax, h);
  for (const t of mine) {
    const x = short.has(t) ? {} : dissect(t.s), bin = Math.round(cross(t, ax) / (h * 1.2));
    if (isMain(fold(t.s))) continue;
    const ref = circuitRef(t.s);
    const k = ref && !x.dev ? `no|${bin}` : x.cable ? 'cable' : x.breaker ? 'breaker' : x.P ? 'P' : x.rcd ? 'rcd' : x.L ? 'L' : x.phase ? 'phase' : circuitNo(t.s) ? `no|${bin}` : /\p{L}{2}/u.test(t.s) ? `text|${bin}` : null;
    if (k) add(`${k}|${t.d}`, t, x);
  }
  const circuits = new Map(ps0.map((p) => [p, { p, ids: [], desc: [] }]));
  const at = (p) => { for (const [k, c] of circuits) if (Math.abs(k - p) <= pitch * 0.2) return c; const c = { p, ids: [], desc: [], extra: true }; circuits.set(p, c); return c; };
  const order = (k) => (k.startsWith('breaker') ? 0 : k.startsWith('no') ? 1 : k.startsWith('text') ? 3 : 2), taken = new Set();
  let noLane = null, matched = 0;
  for (const [k, list] of [...lanes].sort((x, y) => order(x[0]) - order(y[0]) || y[1].length - x[1].length)) {
    const m = matchLane(list.map((x) => x.t), ps0, pitch, ax), kind = k.split('|')[0];
    const lone = m?.got === 1 && Math.abs(m.o) < pitch * 0.35 && ['rcd', 'cable', 'P', 'L'].includes(kind); // tek çıkışta yazan değer: çıkışın hemen yanındaysa
    if (!m || (m.got < Math.min(2, ps0.length) && !lone) || (kind === 'text' && m.got < ps0.length * 0.5)) continue;
    if (lone) m.sure = false;
    if (kind === 'no') { if (noLane || new Set(list.map((x) => fold(x.t.s))).size < list.length * 0.8) continue; noLane = k; }
    if (kind !== 'breaker' && kind !== 'text') matched += m.got;
    for (const { t, q: x } of list) {
      const p = along(t, ax) - m.o;
      if (p < p0 - pitch * 2.3 || p > pn + pitch * 2.3) continue;
      const known = [...circuits.keys()].some((v) => Math.abs(v - p) <= pitch * 0.2);
      if (!known && (kind === 'text' || Math.abs(Math.round((p - p0) / pitch) - (p - p0) / pitch) > 0.15)) continue;
      const c = at(p), conf = m.sure ? CERTAIN : PROBABLE, put = (f, v) => { if (v && !c[f]) c[f] = { ...v, ids: t.ids, conf: weaker(v.conf, conf) }; };
      taken.add(t); c.ids.push(...t.ids);
      if (kind === 'text') { c.desc.push([t, conf]); continue; }
      if (kind === 'no') { const r = circuitRef(t.s); if (r?.feed) c.feed = { v: r.feed, text: t.s, ids: t.ids, conf }; else c.no = { v: r?.no || circuitNo(t.s), text: t.s, ids: t.ids, conf }; if (r?.board) c.board = r.board; continue; }
      for (const f of ['breaker', 'cable', 'P', 'rcd', 'L', 'phase']) put(f, x[f]);
    }
  }
  if (!bus && matched < ps0.length) return null;
  if (matched < Math.max(2, ps0.length * 0.5)) return null;

  const D = { kind: 'diagram', name: null, rows: [], h };
  const rcdSeen = [...circuits.values()].some((c) => c.rcd);
  for (const c of [...circuits.values()].sort((x, y) => x.p - y.p)) {
    if (c.extra && !(c.no || c.feed) && !c.cable && !c.P) continue;
    const d = c.desc.sort((x, y) => y[0].s.length - x[0].s.length)[0], s = d ? d[0].s.trim() : '';
    const R = { ids: uniq(c.ids), no: c.no || (c.feed ? null : { v: null, text: '', ids: c.ids.slice(0, 1), conf: 'unreadable' }), spare: isSpareDesc(s), breaker: c.breaker, cable: c.cable, P: c.P, L: c.L, phase: c.phase, rcd: c.rcd };
    if (c.feed) R.feed = c.feed;
    if (d) R.desc = { v: s, text: s, ids: d[0].ids, conf: d[1] };
    const n = parseCounts(s);
    if (n.priz) R.nPriz = { ...n.priz, ids: d[0].ids };
    if (n.aydinlatma) R.nLight = { ...n.aydinlatma, ids: d[0].ids };
    D.rows.push(R);
  }
  D.rcdSeen = rcdSeen;

  // baranın öbür yanı: ana şalter, besleme
  const feed = pool.filter((t) => !taken.has(t) && inBox(t, p0 - pitch * 1.6, pn + pitch * 1.6, f0, f1));
  for (const t of feed) {
    const x = dissect(t.s), v = (y) => ({ ...y, ids: t.ids });
    if (isTitle(t.s, 'diagram') || isTitle(t.s, 'schedule')) continue;
    const had = addSummary(D, t), F = fold(t.s);
    if (had) taken.add(t);
    if (x.breaker && (isMain(F) || side) && !x.cable) { D.main ??= v(x.breaker); taken.add(t); }
    if (x.rcd?.v?.idn > 0 && side) { D.mainRcd ??= v(x.rcd); taken.add(t); }
    if (x.cable && side) { D.feedCable ??= v(x.cable); if (x.L) D.feedL ??= v(x.L); taken.add(t); } else if (x.L && side && !x.dev) { D.feedL ??= v(x.L); taken.add(t); }
  }
  // KAK yazısı olmayan çıkış: şema KAK'ları gösteriyorsa (en az bir çıkışta yazıyorsa) "yok" (kesin değil); hiç göstermiyorsa bilinmiyor
  if (rcdSeen && !D.rows.every((r) => r.rcd)) {
    const box = ax === 'x' ? [p0 - pitch, Math.min(c0, f0), pn + pitch, Math.max(c1, f1)] : [Math.min(c0, f0), p0 - pitch, Math.max(c1, f1), pn + pitch];
    const mute = pool.some((t) => !taken.has(t) && /\d\s*MA(?![A-Z])|KAK|KACAK|RCD|RCCB|ELCB/.test(fold(t.s)) && t.x > box[0] && t.x < box[2] && t.y > box[1] && t.y < box[3]);
    if (!mute) for (const r of D.rows) r.rcd ??= { v: { idn: 0, type: null }, text: '', ids: (r.breaker || r.no || r).ids, conf: PROBABLE };
  }
  const E = ax === 'x' ? [p0 - pitch, a, pn + pitch, b] : [a, p0 - pitch, b, pn + pitch];
  D.box = [Math.min(E[0], ...[...taken].map((t) => t.x0)), Math.min(E[1], ...[...taken].map((t) => t.y0)), Math.max(E[2], ...[...taken].map((t) => t.x1)), Math.max(E[3], ...[...taken].map((t) => t.y1))];
  D.name = nearName(S, D, h, pitch);
  D.ids = uniq(D.rows.flatMap((r) => r.ids));
  taken.forEach((t) => S.used.add(t));
  return D;
}

/** Şemanın üstündeki / yanındaki pano adı: şema başlığı > "… PANOSU", "PANO: …" > pano kodu */
function nearName(S, D, h, pitch) {
  const [x0, y0, x1, y1] = D.box, m = Math.max(pitch, h * 14);
  let best = null;
  for (const t of range(S.byY, 'y0', y0 - m, y1 + m)) {
    if (S.used.has(t) || t.d !== 0 || t.x1 < x0 - m || t.x0 > x1 + m || isTitle(t.s, 'schedule')) continue;
    const title = isTitle(t.s, 'diagram'), n = titleName(t.s, 'diagram');
    if (!n) continue;
    const dx = Math.max(0, x0 - t.x1, t.x0 - x1), dy = Math.max(0, y0 - t.y1, t.y0 - y1), d = dx + dy + (title ? 0 : m) + (n.conf === CERTAIN ? 0 : m) + (t.y0 < y0 ? h * 4 : 0);
    if (!best || d < best.d) best = { d, t, n };
  }
  if (!best) return null;
  S.used.add(best.t);
  return { v: best.n.name, text: best.t.s, ids: best.t.ids, conf: best.n.conf };
}

/** Bir çizim alanındaki tek hat şemaları; boxes: cetvellerin kutuları (içindeki çizgi ve yazılar şemaya ait değildir) */
export function readDiagrams(S, boxes = []) {
  prepare(S);
  const cand = [];
  for (const t of S.texts) {
    if (t.d < 0 || S.used.has(t) || !/\d/.test(t.s) || t.s.length > 80 || isMain(fold(t.s))) continue;
    const q = dissect(t.s);
    if (q.breaker && !circuitRef(t.s)) cand.push({ t, q });
  }
  const list = [], done = new Set();
  for (const lane of rowsOfBreakers(S, cand)) {
    if (lane.list.some((c) => done.has(c.t) || S.used.has(c.t))) continue;
    const D = readLane(S, lane, boxes);
    if (D) { lane.list.forEach((c) => done.add(c.t)); list.push(D); boxes = [...boxes, D.box]; }
  }
  const names = new Set(list.map((d) => d.name && boardKey(d.name.v)));
  const unread = S.texts.filter((t) => t.d === 0 && !S.used.has(t) && isTitle(t.s, 'diagram')).map((t) => ({ t, n: titleName(t.s, 'diagram') }))
    .filter(({ n }) => n && looksLikeBoard(n.name) && !names.has(boardKey(n.name))).map(({ t, n }) => ({ name: n.name, ids: t.ids, text: t.s }));
  return { list, unread };
}

// ------------------------------------------------------------------ kolon şeması

/** Pano kutuları: ad + altında güç / ana şalter satırları; üstten giren çizginin yanında besleme kablosu, çizginin ucunda üst pano */
export function readRiser(S) {
  prepare(S);
  const boxes = new Map();
  for (const t of S.texts) {
    if (t.d !== 0 || S.used.has(t) || !/[=\d]/.test(t.s)) continue;
    const q = readSummary(t.s);
    if (!q.sumP && !q.demand && !q.main) continue;
    let best = null;
    for (const n of range(S.byY, 'y0', t.y1 - t.h * 0.3, t.y1 + t.h * 7)) {
      if (n.d !== 0 || S.used.has(n) || n === t || !looksLikeBoard(n.s) || (Math.abs((n.x0 + n.x1 - t.x0 - t.x1) / 2) > t.h * 4 && Math.abs(n.x0 - t.x0) > t.h * 2)) continue;
      if (!best || n.y0 < best.y0) best = n;
    }
    if (!best) continue;
    const B = boxes.get(best) || { kind: 'riser', rows: [], n: best, name: { v: best.s.trim(), text: best.s, ids: best.ids, conf: CERTAIN }, cx: (best.x0 + best.x1) / 2, top: best.y1, bottom: best.y0, h: best.h, ts: [best] };
    addSummary(B, t); B.ts.push(t); B.bottom = Math.min(B.bottom, t.y0);
    boxes.set(best, B);
  }
  const list = [...boxes.values()];
  for (const B of list) {
    const w = Math.max(...B.ts.map((t) => t.x1 - t.x0)) / 2 + B.h * 4;
    const inn = range(S.vByX, 'x', B.cx - w, B.cx + w).filter((l) => l.a > B.top - B.h * 0.2 && l.a < B.top + B.h * 5 && l.b - l.a > B.h).sort((p, q) => Math.abs(p.x - B.cx) - Math.abs(q.x - B.cx))[0];
    if (!inn) continue;
    const near = range(S.byY, 'y0', inn.a, inn.b + B.h * 6).filter((t) => t.d === 0 && !S.used.has(t) && !B.ts.includes(t) && t.x0 > inn.x - B.h * 0.5 && t.x0 < inn.x + B.h * 4);
    for (const t of near) { const x = dissect(t.s); if (x.cable) B.feedCable ??= { ...x.cable, ids: t.ids }; if (x.L) B.feedL ??= { ...x.L, ids: t.ids }; if (x.cable || x.L) B.ts.push(t); }
    // yukarı: yatay dağıtım çizgisi → üst panonun altından inen çizgi
    const bar = range(S.hByY, 'y', inn.b - B.h * 0.2, inn.b + B.h * 0.2).filter((l) => l.a <= inn.x + B.h * 0.2 && l.b >= inn.x - B.h * 0.2)[0], [a, b] = bar ? [bar.a, bar.b] : [inn.x, inn.x];
    for (const l of [...range(S.vByX, 'x', a - B.h * 0.2, b + B.h * 0.2).filter((v) => Math.abs(v.a - inn.b) < B.h * 0.3), ...(bar ? [] : [inn])]) {
      const up = list.find((P) => P !== B && Math.abs(P.cx - l.x) < w && l.b <= P.bottom + P.h * 0.5 && l.b > P.bottom - P.h * 5);
      if (up) { B.parent = { v: up.name.v, text: `${up.name.text} → ${B.name.text}`, ids: uniq([...up.name.ids, ...B.name.ids]), conf: CERTAIN }; break; }
    }
  }
  for (const B of list) { B.ts.forEach((t) => S.used.add(t)); B.ids = uniq(B.ts.flatMap((t) => t.ids)); delete B.ts; delete B.n; }
  return list;
}
