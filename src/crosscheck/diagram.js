// Çapraz kontrol — tek hat şeması okuma: baraya bağlı çıkışların yanındaki yazılar (dikey ya da yatay), ana şalter, besleme, pano adı;
// kolon şemasındaki pano kutuları ve besleme bağları. Saf mantık, DOM yok. Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
//
// Yöntem: koruma yazıları aynı hizada dizilir (çıkışlar). Kablo, güç, KAK, numara… yazıları aynı aralıkla yinelenir; her türün
// çıkışa göre kayması en çok yazıyı açıklayan kaymadır. Böylece yazının hangi çıkışa ait olduğu yakınlıkla TAHMİN edilmez.
import { fold, dissect, circuitNo, circuitRef, parseCounts, weaker, boardKey, looksLikeBoard, CERTAIN, PROBABLE } from './values.js';
import { titleName, isTitle, readSummary, isSpareDesc } from './words.js';
import { addSummary, prepare } from './schedule.js';
import { range } from './flatten.js';
import { weigh } from './evidence.js';
import { tOut, getOutLang } from '../i18n.js';

const uniq = (a) => [...new Set(a)];
/** Şalterin altına ayrı yazılmış açma eğrisi: "C", "C TİPİ" */
const curveOf = (s) => /^\s*\(?([BCDKZ])\)?\s*(?:TIPI?|EGRISI)?\s*$/.exec(fold(s))?.[1] || null;
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const MAIN = /ANA\s*(?:SALTER|KESICI|SIGORTA)|GIRIS\s*SALTERI|MAIN|INCOMER/;
/** Ana şalter yazısı: Türkçe, İngilizce ya da çizimin çıktı dilinde */
const ownMain = new Map();
const isMain = (F) => { const k = getOutLang(); let own = ownMain.get(k); if (own === undefined) ownMain.set(k, own = fold(tOut('ANA ŞALTER 3x{a} A', { a: 1 })).split('3X')[0].trim()); return MAIN.test(F) || (own.length > 2 && F.includes(own)); };
const DEVICE = /SIGORTA|OTOMAT|KESICI|MCB|MCCB|RCBO|RCD|BREAKER|FUSE|KAK/;
/** Bütün yazıları aynı tanınmayan sözcükle başlayan dizi ("HAUPTSCHALTER 3x40 A") çıkış değildir: başka dilde ana şalter yazısı olabilir */
const strangeWord = (list) => { const w = new Set(list.map((c) => /^\s*(\D{3,}?)\s*\d/.exec(fold(c.t.s))?.[1].trim())); const [x] = w; return w.size === 1 && !!x && /\p{L}{4}|[\u2e80-\uffdc]{2}/u.test(x) && !DEVICE.test(x); };

/** Eksen: 'x' çıkışlar yan yana, 'y' çıkışlar alt alta */
const along = (t, ax) => (ax === 'x' ? t.x : t.y), cross = (t, ax) => (ax === 'x' ? t.y : t.x);
const lo = (t, ax) => (ax === 'x' ? t.y0 : t.x0), hi = (t, ax) => (ax === 'x' ? t.y1 : t.x1);
/**
 * "C25/3" hem 25 A üç kutuplu şalter hem C25 panosunun 3. linyesi olabilir. Panonunsa aynı ön ekle 1, 2, 3 ya da 4'ten büyük numaralar da yazar;
 * K harfi kat panosu da olduğundan yanında başka harfli şalter yoksa linye sayılır. → şalter olan yazılar
 */
function poleTexts(S) {
  const by = new Map();
  for (const t of S.texts) { const m = /^\s*([BCDKZ])\s?(6|10|13|16|20|25|32|40|50|63|80|100|125)\s?A?\s*\/\s*(\d{1,2})\s*(?:P|N)?\s*$/.exec(fold(t.s)); if (m) { const k = m[1] + m[2]; if (!by.has(k)) by.set(k, []); by.get(k).push({ t, n: +m[3] }); } }
  const good = [...by].filter(([, l]) => l.every((x) => x.n > 0 && x.n < 5) && ![1, 2, 3].every((n) => l.some((x) => x.n === n))), other = good.some(([k]) => k[0] !== 'K');
  return new Set(good.filter(([k]) => k[0] !== 'K' || other).flatMap(([, l]) => l.map((x) => x.t)));
}
/** Çıkışa paralel çizgiler (pos: çıkış ekseni) ve baraya paralel çizgiler (pos: çapraz eksen) */
const branchLines = (S, ax, a, b) => (ax === 'x' ? range(S.vByX, 'x', a, b).map((l) => ({ p: l.x, a: l.a, b: l.b })) : range(S.hByY, 'y', a, b).map((l) => ({ p: l.y, a: l.a, b: l.b })));
const busLines = (S, ax, a, b) => (ax === 'x' ? range(S.hByY, 'y', a, b).map((l) => ({ p: l.y, a: l.a, b: l.b })) : range(S.vByX, 'x', a, b).map((l) => ({ p: l.x, a: l.a, b: l.b })));

/** Bara, çerçeve ya da tablo çizgisi değil, dalların ucunun değdiği çizgidir: [a, b] arasında kaç ayrı dal bu çizgide başlıyor ya da bitiyor */
function touches(S, ax, l, a, b, h) {
  let n = 0, last = -Infinity;
  for (const q of branchLines(S, ax, Math.max(a, l.a - h * 0.3), Math.min(b, l.b + h * 0.3))) if ((Math.abs(q.a - l.p) < h * 0.4 || Math.abs(q.b - l.p) < h * 0.4) && q.p - last > h * 0.8) { n++; last = q.p; }
  return n;
}
/** [lo, hi] arasında, [a, b] boyunca dalları olan baralar */
const busesIn = (S, ax, lo, hi, a, b, h) => busLines(S, ax, lo, hi).filter((l) => l.b - l.a > h * 4 && l.b > a && l.a < b && touches(S, ax, l, a, b, h) >= 2);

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
  // şaşırtmalı yazı: aynı baradaki komşu çıkışların yazıları iki ayrı yükseklikte; aralık yerleri birbirini tamamlıyorsa tek dizidir
  for (let i = 0; i < lanes.length; i++) for (let j = i + 1; j < lanes.length; j++) {
    const A = lanes[i], B = lanes[j], h = A.list[0].t.h;
    if (A.ax !== B.ax || A.d !== B.d || !A.bus || !B.bus || Math.abs(A.list.length - B.list.length) > Math.max(1, (A.list.length + B.list.length) * 0.25) || Math.abs(cross(A.list[0].t, A.ax) - cross(B.list[0].t, A.ax)) > h * 16) continue;
    const all = [...A.list, ...B.list].sort((a, b) => along(a.t, A.ax) - along(b.t, A.ax)), g = all.slice(1).map((c, k) => along(c.t, A.ax) - along(all[k].t, A.ax)), m = Math.min(...g);
    // yazılar eşit aralıklı yerlerde, bir dizi tek, öteki çift sıralı yerlerde (eksik yazı olabilir)
    const spot = all.map((c) => (along(c.t, A.ax) - along(all[0].t, A.ax)) / m), odd = (c, k) => Math.abs(Math.round(spot[k]) % 2) === (A.list.includes(all[0]) === A.list.includes(c) ? 0 : 1);
    if (!(m > h * 0.8) || all.length < 4 || spot.some((v) => Math.abs(v - Math.round(v)) > 0.2) || !all.every(odd) || spot[spot.length - 1] + 1 > all.length * 1.5) continue;
    A.list = all; lanes.splice(j--, 1);
  }
  return lanes.sort((a, b) => b.bus - a.bus || b.list.length - a.list.length); // yan yana şemaların ana şalterleri de bir dizi oluşturur: ortak barası olan dizi önce okunur
}
/** Dizinin yakınında bütün çıkışları birleştiren bir bara var mı */
function onBus(S, part, ax) {
  const ps = part.map((c) => along(c.t, ax)), a = ps[0], b = ps[ps.length - 1], h = part[0].t.h, q = cross(part[0].t, ax), pitch = (b - a) / (ps.length - 1), far = Math.max(pitch * 4, h * 60);
  return busLines(S, ax, q - far, q + far).some((l) => l.a <= a + pitch * 0.3 && l.b >= b - pitch * 0.3 && touches(S, ax, l, a - pitch, b + pitch, h) >= Math.max(2, part.length * 0.5));
}
/** Diziyi pano sınırlarında böler: aradan ortak bara geçmiyorsa ve boşluk büyükse */
function splitGaps(S, run, ax) {
  const diffs = run.slice(1).map((c, i) => along(c.t, ax) - along(run[i].t, ax)).filter((v) => v > 0), pitch = median(diffs) || 0, h = run[0].t.h, q = cross(run[0].t, ax);
  const bus = busesIn(S, ax, q - Math.max(pitch * 4, h * 60), q + Math.max(pitch * 4, h * 60), along(run[0].t, ax) - pitch, along(run[run.length - 1].t, ax) + pitch, h), out = [[run[0]]];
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
  // bir çıkış kaymış dizi tek yazı fazla açıklıyorsa bu, yeri değişmiş ya da eksik bir yazıdandır: kendi çıkışının hizasındaki dizi seçilir
  if (second && Math.abs(best.o) > pitch * 0.7 && Math.abs(second.o) < pitch * 0.3 && best.got - second.got <= 1 && second.got > 1) [best, second] = [second, best];
  const near = Math.abs(best.o) < pitch * 0.35 && (!second || Math.abs(second.o) > pitch * 0.5);
  return { o: best.o, got: best.got, sure: near || !second || best.got > second.got };
}

/** "L1 … L7": üçten büyüğü varsa faz değil numaradır. "C1, C2, K1" hem şalter (1 A) hem linye numarası olabilir: aynı sırada başka linye numaraları varsa ya da 1, 2, 3 diye artıyorsa numaradır */
function codeNumbers(list, ax, h, near = list) {
  const bins = new Map(), out = new Set();
  for (const t of list) { const no = circuitNo(t.s); if (!no) continue; const k = `${t.d}|${Math.round(cross(t, ax) / (h * 1.2))}`; if (!bins.has(k)) bins.set(k, []); bins.get(k).push({ t, no, code: /^[BCDKZL](\d{1,2})$/.exec(no) }); }
  const amps = near.filter((t) => !circuitNo(t.s) && /(?:\d\s*A|^\s*\dP?\s*[xX]\s*\d+|\d\s*\/\s*\d+)/.test(t.s) && dissect(t.s).breaker).length;
  for (const b of bins.values()) {
    const c = b.filter((x) => x.code && (x.no[0] !== 'L' || b.some((y) => /^L(?:[4-9]|\d\d)$/.test(y.no)))), v = uniq(c.map((x) => +x.code[1])).sort((p, q) => p - q);
    if (c.length > 1 && v.length === c.length && v[v.length - 1] < 10 && amps >= c.length * 0.8) { c.forEach((x) => out.add(x.t)); continue; } // yanında gerçek koruma değeri yazan K1, K2 …
    // L4, L6, L10 … birer kez ve sırayla artıyor (arada silinmiş yazı olabilir): eski L eğrili şalter değil, linye numarası
    const Ls = c.filter((x) => x.no[0] === 'L').sort((p, q) => along(p.t, ax) - along(q.t, ax)).map((x) => +x.code[1]);
    if (c.length === b.length && Ls.length === c.length && Ls.length > 2 && (Ls.every((v, i) => !i || v > Ls[i - 1]) || Ls.every((v, i) => !i || v < Ls[i - 1]))) { c.forEach((x) => out.add(x.t)); continue; }
    if (c.length < b.length ? c.every((x) => +x.code[1] < 6) || b.length - c.length > c.length : v.length === c.length && v.length > 2 && v[v.length - 1] - v[0] === v.length - 1) c.forEach((x) => out.add(x.t));
  }
  return out;
}

/** Penceredeki yazılar, y0 sırasıyla: x'e göre dilimlenir, dilimin içinde y0'a göre aranır */
function inWindow(S, x0, x1, y0, y1) {
  if (!S.slices) {
    const xs = S.byY.map((t) => t.x), a = xs.reduce((m, v) => Math.min(m, v), Infinity), b = xs.reduce((m, v) => Math.max(m, v), -Infinity), n = Math.max(1, Math.min(256, Math.ceil(xs.length / 64)));
    const w = (b - a) / n || 1, list = Array.from({ length: n }, () => []), rank = new Map();
    S.byY.forEach((t, i) => { rank.set(t, i); list[Math.min(n - 1, Math.max(0, Math.floor((t.x - a) / w) || 0))].push(t); });
    S.slices = { a, w, n, list, rank };
  }
  const { a, w, n, list, rank } = S.slices, at = (x) => Math.min(n - 1, Math.max(0, Math.floor((x - a) / w) || 0)), out = [];
  for (let i = at(x0), e = at(x1); i <= e; i++) for (const t of range(list[i], 'y0', y0, y1)) if (t.x >= x0 && t.x <= x1) out.push(t);
  return out.sort((u, v) => rank.get(u) - rank.get(v));
}

/** Yatay çıkışların çizgiden sonraki yazı sütunları (ad, sonra güç): çıkışların çoğunun hizasındaki sütun, arada dik çizgi ya da başka koruma dizisi yoksa bu şemanındır */
function beyond(S, pool, ps0, pitch, c1, h) {
  const a = ps0[0], b = ps0[ps0.length - 1], row = (t) => ps0.find((p) => Math.abs(t.y - p) < pitch * 0.45), on = pool.filter((t) => t.d === 0 && t.y > a - pitch * 0.5 && t.y < b + pitch * 0.5 && row(t) !== undefined).sort((p, q) => p.x - q.x);
  let end = on.filter((t) => t.x <= c1).reduce((m, t) => Math.max(m, t.x1), c1);
  for (let i = on.findIndex((t) => t.x > c1); i >= 0 && i < on.length;) {
    const g = [], x = on[i].x;
    for (; i < on.length && on[i].x - x < h * 1.2; i++) g.push(on[i]);
    if (x - end > h * 24 || new Set(g.map(row)).size < Math.max(2, ps0.length * 0.6) || g.some((t) => dissect(t.s).breaker || looksLikeBoard(t.s))) break;
    if (range(S.vByX, 'x', c1, x).some((l) => Math.min(l.b, b) - Math.max(l.a, a) > (b - a) * 0.3)) break;
    c1 = x + h * 0.1; for (const t of g) { c1 = Math.max(c1, t.x + h * 0.1); end = Math.max(end, t.x1); }
  }
  return c1;
}
/** "3. Ofis prizleri": numara adın başındadır. Yalnız çıkışların yarısından çoğunda yazıyor ve çıkışların yeriyle birer birer artıyorsa; "3. kat prizleri" sıra sayısıdır */
function numberedNames(circuits, pitch) {
  const got = [];
  for (const c of [...circuits.values()].sort((a, b) => a.p - b.p)) for (const d of c.desc) {
    const m = /^\s*(\d{1,2})\s*[.):–-]\s*(?=\p{L})/u.exec(d[0].s);
    if (m) { got.push({ c, d, v: +m[1], rest: d[0].s.slice(m[0].length).trim() }); break; }
  }
  // numara ile çıkışın yeri komşudan komşuya birlikte ilerler: yazısı eksik çıkış sırayı bozmaz
  const off = (dir) => got.slice(1).every((x, i) => x.v - got[i].v === dir * Math.round((x.c.p - got[i].c.p) / pitch));
  if (got.length < Math.max(3, circuits.size * 0.5) || !(off(1) || off(-1))) return;
  if (got.some((x) => /^(?:KAT|BODRUM|BLOK|DAIRE|NORMAL|ODA|BOLUM|FLOOR|ST|ND|RD|TH)(?![A-Z])/.test(fold(x.rest)))) return;
  for (const { c, d, v, rest } of got) { c.no = { v: String(v), text: d[0].s.trim(), ids: d[0].ids, conf: d[1] }; c.desc = [[{ ...d[0], s: rest }, d[1]]]; }
}

function readLane(S, lane, boxes, tables, strips) {
  const { ax } = lane, h = median(lane.list.map((c) => c.t.h)), ps0 = lane.list.map((c) => along(c.t, ax)), q = cross(lane.list[0].t, ax);
  const gaps = ps0.slice(1).map((p, i) => p - ps0[i]), least = Math.min(...gaps);
  // eksik çıkışların araları da aralığın katıdır
  let pitch = least > h * 0.8 && gaps.every((v) => Math.abs(v / least - Math.round(v / least)) < 0.12) ? least : median(gaps), p0 = ps0[0], pn = ps0[ps0.length - 1];
  if (!(pitch > h * 0.8)) return null;
  const free = (a, b, p) => !boxes.some((B) => (ax === 'x' ? p > B[0] - h && p < B[2] + h && b > B[1] && a < B[3] : p > B[1] - h && p < B[3] + h && b > B[0] && a < B[2]));
  // şemanın çapraz uzanımı: çıkış çizgileri, araya giren semboller atlanarak
  const cap = pitch * 6 + h * 50;
  let a = q - h * 2, b = q + h * 2;
  const L = branchLines(S, ax, p0 - pitch, pn + pitch).filter((l) => l.b > q - cap && l.a < q + cap && l.b - l.a < cap * 2 && free(l.a, l.b, l.p));
  for (let grown = true; grown;) { grown = false; for (const l of L) if (l.b > a - h * 3.6 && l.a < b + h * 3.6 && (l.a < a || l.b > b)) { a = Math.min(a, l.a); b = Math.max(b, l.b); grown = true; } }
  a = Math.max(a, q - cap); b = Math.min(b, q + cap);
  const edge = (l) => tables.some((B) => [ax === 'x' ? B[1] : B[0], ax === 'x' ? B[3] : B[2]].some((v) => Math.abs(v - l.p) < h * 0.4) && Math.min(l.b, ax === 'x' ? B[2] : B[3]) - Math.max(l.a, ax === 'x' ? B[0] : B[1]) > (l.b - l.a) * 0.6);
  const buses = busLines(S, ax, a - h * 2, b + h * 2).filter((l) => !edge(l) && Math.min(l.b, pn) - Math.max(l.a, p0) >= (pn - p0) * 0.6 && free(l.p, l.p, (Math.max(l.a, p0) + Math.min(l.b, pn)) / 2)).map((l) => ({ ...l, n: Math.min(ps0.length, touches(S, ax, l, p0 - pitch, pn + pitch, h)) })).sort((x, y) => y.n - x.n || (y.b - y.a) - (x.b - x.a) || Math.abs(x.p - q) - Math.abs(y.p - q));
  // çıkışların bir kısmını toplayan KAK grubu çubuğu ana bara değildir: arkasında bütün çıkışları kapsayan bir bara varsa odur
  const whole = (l) => l.a <= p0 + pitch * 0.3 && l.b >= pn - pitch * 0.3, far = (l) => (l.p - buses[0].p) * (buses[0].p - q) > 0;
  const bus = (buses.length && !whole(buses[0]) && buses.find((l) => l.n >= 2 && whole(l) && far(l))) || buses[0] || null;
  const side = bus ? Math.sign(q - bus.p) || 1 : 0;
  const legs = !bus ? [] : uniq(branchLines(S, ax, p0 - pitch * 1.5, pn + pitch * 1.5).filter((l) => l.b - l.a > h && free(l.a, l.b, l.p) && (l.a + l.b - 2 * bus.p) * side > 0 && (side > 0 ? Math.abs(l.a - bus.p) : Math.abs(l.b - bus.p)) < h * 0.6).map((l) => l.p)).sort((x, y) => x - y);
  // kolların arası yazıların arasından darsa (her ikinci çıkışın yazısı eksik) çıkış aralığı kolların aralığıdır
  if (legs.length > ps0.length) {
    const g = legs.slice(1).map((v, i) => v - legs[i]), m = median(g), off = ps0.map((p) => p - legs.reduce((x, v) => (Math.abs(v - p) < Math.abs(x - p) ? v : x), legs[0]));
    if (m > h * 0.8 && pitch > m * 1.8 && g.filter((v) => Math.abs(v - m) < m * 0.12).length >= g.length * 0.7 && off.every((v) => Math.abs(v - off[0]) < m * 0.12)) pitch = m;
  }
  let [c0, c1] = side > 0 ? [bus.p - h * 0.2, b + h * 6] : side < 0 ? [a - h * 6, bus.p + h * 0.2] : [a - h * 6, b + h * 6];
  const [f0, f1] = side > 0 ? [a - h * 14, bus.p] : side < 0 ? [bus.p, b + h * 14] : [c0, c1];
  const inBox = (t, x0, x1, u0, u1) => { const v = along(t, ax), m = (lo(t, ax) + hi(t, ax)) / 2, n = cross(t, ax); return v >= x0 && v <= x1 && ((n >= u0 && n <= u1) || (m >= u0 && m <= u1)); };
  const Y = ax === 'x' ? [Math.min(c0, f0), Math.max(c1, f1)] : [p0 - pitch * 1.6, pn + pitch * 1.6];
  const X = ax === 'x' ? [p0 - pitch * 1.6, pn + pitch * 1.6] : [Math.min(c0, f0) - Math.min(cap, S.wide), Math.max(c1, f1) + Math.min(cap, S.wide)];
  const Y0 = Y[0] - Math.min(cap, S.tall), Y1 = Y[1] + h * 4;
  const near = inWindow(S, X[0], X[1], Y0, Y1);
  const pool = near.filter((t) => t.d >= 0 && t.h < h * 4 && !S.used.has(t));
  if (ax === 'y' && side > 0) c1 = beyond(S, pool, ps0, pitch, c1, h);
  const mine = pool.filter((t) => inBox(t, p0 - pitch * 1.05, pn + pitch * 1.05, c0, c1) && !isTitle(t.s, 'diagram') && !isTitle(t.s, 'schedule'));

  // KAK grubu: bara ile çıkışlar arasında ikinci bir bara; üstündeki kaçak akım değeri o baranın bütün çıkışlarınındır
  const groupRcd = [];
  if (bus) for (const l of busLines(S, ax, Math.min(bus.p, q) + h * 0.5, Math.max(bus.p, q) - h * 0.5)) {
    const on = ps0.filter((p) => p >= l.a - pitch * 0.45 && p <= l.b + pitch * 0.45);
    if (on.length < 2 || l.b - l.a >= (bus.b - bus.a) * 0.95 || touches(S, ax, l, p0 - pitch, pn + pitch, h) < 2) continue;
    const t = mine.find((x) => (cross(x, ax) - bus.p) * side > -h * 0.2 && (l.p - cross(x, ax)) * side > -h * 0.2 && along(x, ax) > l.a - h && along(x, ax) < l.b + h && dissect(x.s).rcd?.v?.idn > 0);
    if (t) groupRcd.push({ t, on, v: dissect(t.s).rcd });
  }
  const grouped = new Set(groupRcd.map((g) => g.t));

  // türlere göre dizi
  const lanes = new Map(), add = (k, t, x) => { if (!lanes.has(k)) lanes.set(k, []); lanes.get(k).push({ t, q: x }); };
  const short = codeNumbers(mine, ax, h);
  for (const t of mine) {
    const x = short.has(t) ? {} : dissect(t.s), bin = Math.round(cross(t, ax) / (h * 1.2));
    if (isMain(fold(t.s)) || grouped.has(t)) continue;
    const ref = circuitRef(t.s);
    const k = ref && !x.dev ? `no|${bin}` : x.cable ? 'cable' : x.breaker ? 'breaker' : x.P ? 'P' : x.rcd ? 'rcd' : x.L ? 'L' : x.phase ? 'phase' : circuitNo(t.s) ? `no|${bin}` : curveOf(t.s) ? `curve|${bin}` : /\p{L}{2}/u.test(t.s) ? `text|${bin}` : null;
    if (k) add(`${k}|${t.d}`, t, x);
  }
  for (const k of [...lanes.keys()]) if (k.startsWith('curve') && mine.some((t) => /^\s*[AN]\s*$/i.test(t.s) && t.d === lanes.get(k)[0].t.d && Math.abs(cross(t, ax) - cross(lanes.get(k)[0].t, ax)) < h * 0.5)) lanes.delete(k); // A, B, C: faz harfleridir
  const circuits = new Map(ps0.map((p) => [p, { p, ids: [], desc: [] }]));
  const at = (p) => { for (const [k, c] of circuits) if (Math.abs(k - p) <= pitch * 0.2) return c; const c = { p, ids: [], desc: [], extra: true }; circuits.set(p, c); return c; };
  // koruma yazısı eksik çıkış: baradan inen kolu varsa yeri bellidir. Yeri bilinmezse öteki yazı dizileri bir çıkış kayabilir
  const places = [...ps0];
  if (bus) {
    const off = ps0.map((p) => legs.map((l) => l - p).filter((v) => Math.abs(v) <= pitch * 0.5).sort((x, y) => Math.abs(x) - Math.abs(y))[0]).filter((v) => v !== undefined), o = off.length ? median(off) : 0;
    if (off.filter((v) => Math.abs(v - o) < pitch * 0.1).length >= Math.max(2, ps0.length * 0.8)) for (const l of legs) if (places.every((p) => Math.abs(l - o - p) > pitch * 0.5)) places.push(l - o);
  }
  const order = (k) => (k.startsWith('breaker') ? 0 : k.startsWith('no') ? 1 : k.startsWith('text') ? 3 : 2), taken = new Set();
  let noLane = null, matched = 0;
  // yalın sayı dizisi (1, 2, 3) varken K1, K2 … numara değil aygıt adıdır
  const plain = ([k, l]) => (k.startsWith('no') && l.length >= Math.max(2, ps0.length * 0.5) && l.every((x) => /^\d+$/.test(x.t.s.trim())) ? 0 : 1);
  for (const [k, list] of [...lanes].sort((x, y) => order(x[0]) - order(y[0]) || plain(x) - plain(y) || y[1].length - x[1].length)) {
    const spots = uniq([...places, ...circuits.keys()]).filter((p, i, all) => all.findIndex((q) => Math.abs(q - p) <= pitch * 0.2) === i);
    const m = matchLane(list.map((x) => x.t), spots, pitch, ax), kind = k.split('|')[0];
    const lone = m?.got === 1 && Math.abs(m.o) < pitch * 0.35 && ['rcd', 'cable', 'P', 'L'].includes(kind); // tek çıkışta yazan değer: çıkışın hemen yanındaysa
    if (!m || (m.got < Math.min(2, ps0.length) && !lone) || (kind === 'text' && m.got < ps0.length * 0.5) || (kind === 'curve' && Math.abs(m.o) > pitch * 0.45)) continue;
    if (lone) m.sure = false;
    if (kind === 'no') { const n = list.map((x) => ({ p: along(x.t, ax), v: /^\d+$/.test(x.t.s.trim()) ? +x.t.s : null })).sort((u, v) => u.p - v.p).map((x) => x.v);
      if (n.every((v) => v != null) && Math.max(...n) >= 100 && n.some((v, i) => i && (v - n[i - 1]) * (n[1] - n[0]) <= 0 || (i && Math.abs(v - n[i - 1]) > 10))) continue; // 480, 1200, 900: güç satırı
      if (noLane || new Set(list.map((x) => fold(x.t.s))).size < list.length * 0.8) continue; noLane = k; }
    if (kind !== 'breaker' && kind !== 'text' && kind !== 'curve') matched += m.got;
    for (const { t, q: x } of list) {
      const p = along(t, ax) - m.o;
      if (p < p0 - pitch * 2.3 || p > pn + pitch * 2.3) continue;
      const known = spots.some((v) => Math.abs(v - p) <= pitch * 0.2);
      if (!known && (kind === 'text' || Math.abs(Math.round((p - p0) / pitch) - (p - p0) / pitch) > 0.15)) continue;
      const c = at(p), conf = m.sure ? CERTAIN : PROBABLE, put = (f, v) => { if (v && (!c[f] || (c[f].v == null && v.v != null))) c[f] = { ...v, ids: t.ids, conf: weaker(v.conf, conf) }; };
      taken.add(t); c.ids.push(...t.ids);
      if (kind === 'text') { if (!/^ *[-–—?]+ *(?:kW|W|A|m|mm²)? *$/i.test(t.s)) c.desc.push([t, conf]); continue; } // "— kW": yazılmamış değer, ad değil
      if (kind === 'curve') { c.curve ??= { v: curveOf(t.s), t, conf }; continue; }
      if (kind === 'no') { const r = circuitRef(t.s); if (r?.feed) c.feed = { v: r.feed, text: t.s, ids: t.ids, conf }; else c.no = { v: r?.no || circuitNo(t.s), text: t.s, ids: t.ids, conf }; if (r?.board) c.board = r.board; continue; }
      for (const f of ['breaker', 'cable', 'P', 'rcd', 'L', 'phase']) put(f, x[f]);
    }
  }
  // "1) C16A - 3x2,5 NYM - 1,2 kW - Salon": numara çok değerli yazının başındadır
  if (!noLane) {
    const lead = [...lanes.values()].flat().map(({ t, q: x }) => { const m = x.dev >= 2 ? /^\s*(\S{1,6}?)\s*[).:–-]\s+(?=\S)/.exec(t.s) : null, no = m && circuitNo(m[1]); return no ? { t, no, rest: t.s.slice(m[0].length) } : null; }).filter(Boolean);
    if (lead.length >= Math.max(2, ps0.length * 0.8) && new Set(lead.map((x) => x.no)).size === lead.length) for (const { t, no, rest } of lead) {
      const c = [...circuits.values()].find((q) => t.ids.every((id) => q.ids.includes(id)));
      if (!c || c.no) continue;
      c.no = { v: no, text: t.s, ids: t.ids, conf: CERTAIN };
      const d = rest.split(/\s+[-–|;]\s+|\s{2,}/).filter((q) => !/\d/.test(q) && /\p{L}{3}/u.test(q) && !dissect(`${q} 3x1,5`).cable?.v?.codes?.length).pop();
      if (d) c.row ??= { v: d.trim(), text: d.trim(), ids: t.ids, conf: PROBABLE };
    }
  }
  for (const c of circuits.values()) if (c.curve && c.breaker?.v?.In && !c.breaker.v.curve) c.breaker = { ...c.breaker, v: { ...c.breaker.v, curve: c.curve.v }, text: `${c.breaker.text} ${c.curve.t.s.trim()}`, ids: uniq([...c.breaker.ids, ...c.curve.t.ids]), conf: weaker(c.breaker.conf, c.curve.conf) };
  if (![...circuits.values()].some((c) => c.no)) numberedNames(circuits, pitch);
  for (const g of groupRcd) { for (const p of g.on) at(p).rcd ??= { ...g.v, ids: g.t.ids }; taken.add(g.t); }
  // çıkışların altına konan şerit cetvel (numara, güç, kesit satırları): sütunları çıkışlarla çakışıyorsa bu şemanındır
  for (const T of strips) {
    if ((T.stripAx || 'x') !== ax) continue;
    if (T.taken || T.name || !(T.box[ax === 'x' ? 1 : 0] < b + h * 12 && T.box[ax === 'x' ? 3 : 2] > a - h * 12)) continue;
    const d = T.strip.map((x) => ps0.map((p) => x - p).sort((u, v) => Math.abs(u) - Math.abs(v))[0]), o = median(d);
    if (Math.abs(o) > pitch * 0.45 || d.filter((v) => Math.abs(v - o) < pitch * 0.2).length < Math.max(2, ps0.length * 0.8)) continue;
    T.taken = true;
    T.rows.forEach((r, i) => {
      const p = T.strip[i] - o;
      if (p < p0 - pitch * 2.3 || p > pn + pitch * 2.3) return;
      const c = at(p); c.ids.push(...r.ids); matched++;
      for (const f of ['breaker', 'cable', 'P', 'rcd', 'L', 'phase', 'feed']) if (r[f]) c[f] ??= r[f];
      if (r.no?.v) c.no = r.no;
      if (r.desc?.v) c.row = r.desc;
    });
    if (ax === 'x') a = Math.min(a, T.box[1]); else b = Math.max(b, T.box[2]);
  }
  if (!bus && matched < ps0.length) return null;
  if (matched < Math.max(2, ps0.length * 0.5)) return null;

  const D = { kind: 'diagram', name: null, rows: [], h };
  const withRcd = [...circuits.values()].filter((c) => c.rcd).length, rcdSeen = withRcd > 0;
  for (const c of [...circuits.values()].sort((x, y) => x.p - y.p)) {
    if (c.extra && !(c.no || c.feed) && !c.cable && !c.P) continue;
    const d = c.desc.sort((x, y) => y[0].s.length - x[0].s.length)[0], s = d ? d[0].s.trim() : c.row?.v || '';
    const R = { ids: uniq(c.ids), no: c.no || (c.feed ? null : { v: null, text: '', ids: c.ids.slice(0, 1), conf: 'unreadable' }), spare: isSpareDesc(s), breaker: c.breaker, cable: c.cable, P: c.P, L: c.L, phase: c.phase, rcd: c.rcd };
    if (c.feed) R.feed = c.feed;
    if (d) R.desc = { v: s, text: s, ids: d[0].ids, conf: d[1] }; else if (c.row) R.desc = c.row;
    const n = parseCounts(s);
    if (n.priz) R.nPriz = { ...n.priz, ids: R.desc.ids };
    if (n.aydinlatma) R.nLight = { ...n.aydinlatma, ids: R.desc.ids };
    D.rows.push(R);
  }
  D.rcdSeen = rcdSeen; D.pitch = pitch;

  // baranın öbür yanı: ana şalter, besleme
  const feed = pool.filter((t) => !taken.has(t) && inBox(t, p0 - pitch * 1.6, pn + pitch * 1.6, f0, f1));
  const mains = [];
  for (const t of feed) {
    const x = dissect(t.s), v = (y) => ({ ...y, ids: t.ids });
    if (isTitle(t.s, 'diagram') || isTitle(t.s, 'schedule')) continue;
    const F = fold(t.s);
    // baranın öbür yanındaki çıkışlar: aynı hizada aynı türden birkaç değer
    if (side && !isMain(F) && ['breaker', 'cable', 'P', 'rcd', 'L'].some((k) => x[k] && feed.filter((o) => o.d === t.d && Math.abs(cross(o, ax) - cross(t, ax)) < h * 0.5 && dissect(o.s)[k]).length > 1)) continue;
    const had = addSummary(D, t);
    if (had) taken.add(t);
    if (x.breaker && (isMain(F) || side) && !x.cable) { mains.push([isMain(F), v(x.breaker), t]); }
    if (x.rcd?.v?.idn > 0 && side) { D.mainRcd ??= v(x.rcd); taken.add(t); }
    if (x.cable && side) { D.feedCable ??= v(x.cable); if (x.L) D.feedL ??= v(x.L); taken.add(t); } else if (x.L && side && !x.dev) { D.feedL ??= v(x.L); taken.add(t); }
  }
  const sure = mains.filter((m) => m[0]), pick = sure.length ? sure : mains;
  if (pick.length) { D.main ??= uniq(pick.map((m) => m[1].v?.In)).length === 1 || sure.length ? pick[0][1] : { ...pick[0][1], v: null, conf: 'unreadable' }; pick.forEach((m) => taken.add(m[2])); }
  // KAK yazısı olmayan çıkış: şema KAK'ları gösteriyorsa (en az bir çıkışta yazıyorsa) "yok" (kesin değil); hiç göstermiyorsa bilinmiyor
  if (withRcd >= circuits.size / 2 && !D.rows.every((r) => r.rcd)) {
    const box = ax === 'x' ? [p0 - pitch, Math.min(c0, f0), pn + pitch, Math.max(c1, f1)] : [Math.min(c0, f0), p0 - pitch, Math.max(c1, f1), pn + pitch];
    const mute = pool.some((t) => !taken.has(t) && /\d\s*MA(?![A-Z])|KAK|KACAK|RCD|RCCB|ELCB/.test(fold(t.s)) && t.x > box[0] && t.x < box[2] && t.y > box[1] && t.y < box[3]);
    if (!mute) for (const r of D.rows) r.rcd ??= { v: { idn: 0, type: null }, text: '', ids: (r.breaker || r.no || r).ids, conf: PROBABLE };
  }
  if (side > 0) a = Math.max(a, bus.p); else if (side < 0) b = Math.min(b, bus.p); // baranın öbür yanında başka çıkışlar olabilir
  D.bus = bus && `${ax}${bus.p}|${bus.a}|${bus.b}`;
  const E = ax === 'x' ? [p0 - pitch, a, pn + pitch, b] : [a, p0 - pitch, b, pn + pitch];
  // adı "ana şalter" diye yazılmamış, çok kutuplu olduğu da yazmayan, bir çıkıştan bile küçük değer ana şalter değildir: karşı yandaki çıkışlardan biri olabilir
  if (!sure.length && D.main?.v?.In && !(D.main.v.poles > 1) && D.rows.some((r) => r.breaker?.v?.In > D.main.v.In)) D.main = { ...D.main, v: null, conf: 'unreadable' };
  D.core = E;
  D.box = [Math.min(E[0], ...[...taken].map((t) => t.x0)), Math.min(E[1], ...[...taken].map((t) => t.y0)), Math.max(E[2], ...[...taken].map((t) => t.x1)), Math.max(E[3], ...[...taken].map((t) => t.y1))];
  D.ids = uniq(D.rows.flatMap((r) => r.ids));
  taken.forEach((t) => S.used.add(t));
  return D;
}

/** Aynı hizada aynı ön ekli en az iki kod daha varsa ("-F1 -F2 -F3") pano adı değil, çıkış ya da cihaz işaretidir */
function family(S, t) {
  const pre = (s) => /^\W*([A-Z]+)[-_. ]?\d/.exec(fold(s))?.[1];
  if (!S.families) { // ön ek → o ön ekli kısa yazılar, yüksekliğe göre sıralı
    S.families = new Map(); S.kin = new Map();
    for (const o of S.byY) { const k = o.d >= 0 && o.s.length < 12 && pre(o.s); if (k) { if (!S.families.has(k)) S.families.set(k, []); S.families.get(k).push(o); } }
  }
  if (S.kin.has(t)) return S.kin.get(t);
  const k = pre(t.s);
  let n = 0;
  if (k) for (const o of range(S.families.get(k) || [], 'y0', t.y0 - t.h * 40, t.y0 + t.h * 40)) if (o !== t && o.d === t.d && (Math.abs(o.y - t.y) < t.h * 0.5 || Math.abs(o.x - t.x) < t.h * 0.5) && Math.abs(o.x - t.x) < t.h * 80 && fold(o.s) !== fold(t.s) && ++n >= 2) break;
  S.kin.set(t, n >= 2);
  return n >= 2;
}

/** Şemanın üstündeki / yanındaki pano adı: şema başlığı > "… PANOSU", "PANO: …" > pano kodu */
function nearName(S, D, h, pitch, all = []) {
  const [x0, y0, x1, y1] = D.box, far = (t, B) => Math.max(0, B[0] - t.x1, t.x0 - B[2]) + Math.max(0, B[1] - t.y1, t.y0 - B[3]), m = Math.max(pitch, h * 14);
  let best = null;
  // ad taşıyabilen yazılar bir kez ayıklanır
  S.nameable ??= S.byY.filter((t) => t.d >= 0 && titleName(t.s, 'diagram') && !isTitle(t.s, 'schedule'));
  // üstteki "DP-1 TEK HAT ŞEMASI" başlığı, ana şalter yazısı okunamayınca kutudan uzak kalır
  for (const t of range(S.nameable, 'y0', y0 - m, y1 + m * 2)) {
    if (t.y0 > y1 + m && !(isTitle(t.s, 'diagram') && titleName(t.s, 'diagram').conf === CERTAIN && t.x1 > x0 && t.x0 < x1)) continue;
    if (S.used.has(t) || t.x1 < x0 - m || t.x0 > x1 + m || (t.d && !isTitle(t.s, 'diagram') && !/PANO|PANEL|BOARD/.test(fold(t.s)))) continue;
    const title = isTitle(t.s, 'diagram'), n = titleName(t.s, 'diagram');
    if (!n || (n.conf !== CERTAIN && !title && family(S, t))) continue;
    const dx = Math.max(0, x0 - t.x1, t.x0 - x1), dy = Math.max(0, y0 - t.y1, t.y0 - y1), d = dx + dy + (title ? 0 : m) + (n.conf === CERTAIN ? 0 : m) + (t.y0 < y0 ? h * 4 : 0);
    if (best && d >= best.d) continue;
    const over = (B) => t.x1 > B[0] && t.x0 < B[2];
    if (all.some((q) => q !== D && (far(t, q.box) < far(t, D.box) - h * 0.5 ? over(q.box) || !over(D.box) : over(q.box) && !over(D.box) && far(t, q.box) < m * 2))) continue; // başlık daha yakınındaki şemanındır: adı eksik şema komşusunun adını almaz
    best = { d, t, n };
  }
  if (!best) return null;
  S.used.add(best.t);
  return { v: best.n.name, text: best.t.s, ids: best.t.ids, conf: best.n.conf };
}

/** Bir çizim alanındaki tek hat şemaları; boxes: cetvellerin kutuları (içindeki çizgi ve yazılar şemaya ait değildir) */
export function readDiagrams(S, tables = []) {
  let boxes = tables.map((T) => T.box);
  const strips = tables.filter((T) => T.strip);
  prepare(S);
  const cand = [], poles = poleTexts(S);
  for (const t of S.texts) {
    if (t.d < 0 || S.used.has(t) || !/\d/.test(t.s) || t.s.length > 80 || isMain(fold(t.s))) continue;
    const q = dissect(t.s);
    if (q.breaker && (poles.has(t) || !circuitRef(t.s))) cand.push({ t, q });
  }
  // "K1, K2, K3 …" kontaktör ya da numara dizisidir, 1, 2, 3 amperlik şalter değil
  const codes = new Set(['x', 'y'].flatMap((ax) => [...codeNumbers(cand.map((c) => c.t).filter((t) => /^\s*[-=+]?[A-Z]\s?\d{1,2}\s*$/i.test(t.s)), ax, median(cand.map((c) => c.t.h)), cand.map((c) => c.t))]));
  const list = [], done = new Set();
  // başlıksız tablo, satırları yatay çıkışlarla aynı hizadaysa şemanın değer tablosudur
  const where = new Map(); for (const t of S.texts) for (const id of t.ids) if (!where.has(id)) where.set(id, t);
  for (const T of tables) if (!T.strip && !T.name && T.rows.length > 1) { const y = T.rows.map((q) => { const t = where.get((q.no?.ids || q.ids)[0]); return t && (t.y0 + t.y1) / 2; }); if (y.every((v) => v != null)) { T.strip = y; T.stripAx = 'y'; strips.push(T); } }
  for (const lane of rowsOfBreakers(S, cand.filter((c) => !codes.has(c.t)))) {
    if (lane.list.some((c) => done.has(c.t) || S.used.has(c.t))) continue;
    const D = readLane(S, lane, boxes, tables.map((T) => T.box), strips);
    if (!D) continue;
    lane.list.forEach((c) => done.add(c.t)); boxes = [...boxes, D.core];
    const same = D.bus && list.find((x) => x.bus === D.bus); // baranın iki yanındaki çıkışlar tek panodur
    if (!same) { list.push(D); continue; }
    same.rows.push(...D.rows); same.ids = uniq([...same.ids, ...D.ids]); same.box = [Math.min(same.box[0], D.box[0]), Math.min(same.box[1], D.box[1]), Math.max(same.box[2], D.box[2]), Math.max(same.box[3], D.box[3])];
    for (const k of ['main', 'mainRcd', 'feedCable', 'feedL', 'sumP', 'demand', 'parent']) same[k] ??= D[k];
  }
  for (const D of list) { D.name = nearName(S, D, D.h, D.pitch, list); weigh(D); }
  const names = new Set(list.map((d) => d.name && boardKey(d.name.v)));
  const unread = S.texts.filter((t) => t.d >= 0 && !S.used.has(t) && isTitle(t.s, 'diagram')).map((t) => ({ t, n: titleName(t.s, 'diagram') }))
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
  for (const B of list) { B.ts.forEach((t) => S.used.add(t)); B.ids = uniq(B.ts.flatMap((t) => t.ids)); B.box = B.ts.reduce((b, t) => [Math.min(b[0], t.x0), Math.min(b[1], t.y0), Math.max(b[2], t.x1), Math.max(b[3], t.y1)], [Infinity, Infinity, -Infinity, -Infinity]); delete B.ts; delete B.n; }
  return list;
}
