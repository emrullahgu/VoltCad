// Çapraz kontrol — pano cetveli okuma: TABLE nesnesi, çizgili ızgara (yazı + çizgi) ve çizgisiz satır / sütun düzeni.
// Üç düzen de aynı ara biçime (ızgara) çevrilir; satırları tek okuyucu yorumlar. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { fold, boardKey, circuitNo, circuitRef, parsePower, parseBreaker, parseRcd, parsePhase, parseCable, parseSection, parseLength, parseCounts, parseNum, weaker, looksLikeBoard, CERTAIN, PROBABLE, UNREADABLE } from './values.js';
import { headerType, titleName, isTitle, readSummary, isTotal, isSpareDesc, isDataCell } from './words.js';
import { tableGrid, range } from './flatten.js';

const KEY = ['P', 'In', 'cable', 'S', 'pR', 'I', 'L'], MIN_TYPES = 3;
const uniq = (a) => [...new Set(a)];
const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
/** Başlıklar bir cetvel olmaya yetiyor mu: en az üç ayrı tür; biri no ya da açıklama, biri elektriksel değer */
const enough = (types) => { const s = new Set(types.filter((x) => x && x !== 'x' && x !== 'cos')); return s.size >= MIN_TYPES && (s.has('no') || s.has('desc')) && KEY.some((k) => s.has(k)); };

// ------------------------------------------------------------------ ızgaradan cetvel

/**
 * Izgara: rows[r][c] = {s, ids, conf, span?}; span: birden çok hücreyi kaplayan birleşik hücrenin anahtarı.
 * Bir ızgarada birden çok cetvel (alt alta ya da yan yana) olabilir.
 */
export function readGrid(rows, { loose = false } = {}) {
  const out = [];
  const at = (r, c) => rows[r]?.[c]?.s || '', hasData = (r) => rows[r].some((x) => x.s && isDataCell(x.s));
  const single = (r) => { const f = rows[r].filter((x) => x.s); return f.length && uniq(f.map((x) => x.s)).length === 1 ? f[0] : null; };
  let r = 0, from = 0;
  while (r < rows.length) {
    let heads = rows[r].map((x) => headerType(x.s)), end = r;
    if (hasData(r) || !heads.some(Boolean)) { r++; continue; }
    if (r + 1 < rows.length && !hasData(r + 1) && rows[r + 1].some((x) => x.s)) { // iki satırlı başlık: "GÜÇ" altında "R S T" ya da birim
      const below = rows[r + 1].map((x) => headerType(x.s)), n = (h) => new Set(h.filter(Boolean).map((x) => x.type)).size;
      const joined = heads.map((h, c) => { const a = at(r, c), b = at(r + 1, c); return b && a !== b ? headerType(`${a} (${b.replace(/[()[\]]/g, '')})`) || headerType(`${a} ${b}`) || below[c] || h : h || below[c]; });
      const filled = rows[r + 1].filter((x, c) => x.s && x.s !== at(r, c));
      if (filled.length && (n(joined) > n(heads) || filled.every((x) => headerType(x.s) || /^\W*(?:KW|W|A|MM2|M|MA|ADET|%)\W*$/.test(fold(x.s))))) { heads = joined; end = r + 1; }
    }
    if (!enough(heads.map((h) => h?.type))) { r++; continue; }
    let next = end + 1;
    while (next < rows.length && !(enough(rows[next].map((x) => headerType(x.s)?.type)) && !hasData(next))) next++;
    const S = { name: null, rows: [], badRows: 0 };
    for (let q = r - 1; q >= from && !S.name; q--) for (const x of rows[q]) { const t = x.s && titleName(x.s); if (t) { S.name = { v: t.name, text: x.s, ids: x.ids, conf: t.conf }; break; } }
    let stop = next; // aynı ızgaradaki sonraki cetvelin başlık satırı veri değildir
    if (next < rows.length) while (stop - 1 > end && single(stop - 1) && titleName(single(stop - 1).s)) stop--;
    for (const g of columnGroups(heads)) readRows(S, rows, end + 1, stop, g, loose);
    out.push(S);
    from = stop; r = next;
  }
  return out;
}

/** Sütunlar → kümeler: aynı tür ikinci kez gelirse (yan yana iki yarım cetvel) yeni küme başlar */
function columnGroups(heads) {
  const out = [{}];
  heads.forEach((h, c) => {
    if (!h || h.type === 'x') return;
    const g = out[out.length - 1], had = g[h.type];
    if (!had) { g[h.type] = { c, ...h }; return; }
    if (h.type === 'no' && Object.keys(g).length < MIN_TYPES) { if (h.pri > had.pri) g.no = { c, ...h }; return; } // sıra no + linye no
    if (enough(Object.keys(g)) && enough(heads.slice(c).map((x) => x?.type))) out.push({ [h.type]: { c, ...h } });
  });
  return out;
}

const dash = (q) => /^[-–—]*$/.test(q.trim());
const PHASES = [['pR', 'L1'], ['pS', 'L2'], ['pT', 'L3']];

function readRows(S, rows, r0, r1, g, loose) {
  const shared = new Map(); // birleşik hücre kaç satırı kaplıyor
  for (let r = r0; r < r1; r++) for (const x of rows[r]) if (x.span) shared.set(x.span, (shared.get(x.span) || new Set()).add(r));
  const cols = uniq(Object.values(g).map((x) => x.c)), whole = cols.length > 2 ? cols : null;
  for (let r = r0; r < r1; r++) {
    const row = rows[r], cell = (k) => (g[k] ? row[g[k].c] : null), s = (k) => cell(k)?.s || '';
    const filled = cols.map((c) => row[c]).filter((x) => x.s), anyText = row.filter((x) => x.s);
    if (!anyText.length) continue;
    const take = (k, fn) => {
      const x = cell(k), v = x && fn(x.s);
      if (!v) return undefined;
      const wide = x.span && shared.get(x.span)?.size > 1;
      return { ...v, ids: x.ids, conf: v.conf === UNREADABLE ? UNREADABLE : weaker(v.conf, x.conf), ...(wide ? { merged: true } : {}) };
    };
    const total = anyText.find((x) => isTotal(x.s));
    if (total && !circuitNo(s('no'))) {
      const own = (k) => cell(k)?.s && cell(k).s !== total.s;
      const P = own('P') ? take('P', (q) => parsePower(q, { unit: g.P.unit, bare: true })) : PHASES.some(([k]) => own(k)) ? phaseSum(cell, g) : null;
      if (P?.v != null) S.sumP ??= P;
      for (const x of anyText) addSummary(S, x);
      continue;
    }
    if (whole && uniq(anyText.map((x) => x.s)).length === 1 && !circuitNo(anyText[0].s)) { // tek yazılı satır: açıklama ya da taşan metin
      if (!addSummary(S, anyText[0]) && loose && cell('desc')?.s && S.rows.length) appendDesc(S.rows[S.rows.length - 1], cell('desc'));
      continue;
    }
    const noText = s('no'), ref = circuitRef(noText), arrow = /^\s*(→|->)/.test(noText), no = ref?.no || (arrow ? null : circuitNo(noText)), desc = s('desc');
    const data = ['P', 'In', 'cable', 'S', 'pR', 'pS', 'pT', 'L'].filter((k) => s(k)).length;
    if (!noText && !data) { for (const x of anyText) addSummary(S, x); continue; }
    if (!no && !arrow && !desc) { if (filled.length > 2) S.badRows++; continue; }
    const R = { ids: uniq(filled.flatMap((x) => x.ids)), spare: isSpareDesc(desc) };
    R.no = no ? { v: no, text: noText, ids: cell('no').ids, conf: cell('no').conf } : arrow ? null : { v: null, text: noText, ids: cell('no')?.ids || [], conf: UNREADABLE };
    if (arrow) R.feed = ref?.feed ? { v: ref.feed, text: noText, ids: cell('no').ids, conf: CERTAIN } : { v: null, text: desc, ids: cell('desc')?.ids || [], conf: CERTAIN };
    if (cell('desc')) R.desc = { v: desc, text: desc, ids: cell('desc').ids, conf: desc ? cell('desc').conf : UNREADABLE };
    if (g.P) {
      R.P = take('P', (q) => (dash(q) ? { v: null, text: q, conf: UNREADABLE } : parsePower(q, { unit: g.P.unit, bare: true })));
      if (R.P?.merged) R.P = { ...R.P, v: null, conf: UNREADABLE }; // birkaç devrenin ortak gücü: tek devreye yazılamaz
    } else if (PHASES.some(([k]) => g[k])) { R.P = phaseSum(cell, g); R.phase = phaseFrom(cell, g); }
    if (g.In) R.breaker = take('In', (q) => parseBreaker(q, { bare: true }));
    if (g.curve && R.breaker?.v && !R.breaker.v.curve) {
      const m = /^(?:TIP\s*)?([BCDKZLG])(?:\s*TIPI?)?$/.exec(fold(s('curve')).trim());
      if (m) R.breaker = { ...R.breaker, v: { ...R.breaker.v, curve: m[1] }, ids: uniq([...R.breaker.ids, ...cell('curve').ids]) };
    }
    if (g.rcd) R.rcd = s('rcd') ? take('rcd', (q) => parseRcd(q, { column: true })) : { v: { idn: 0, type: null }, text: '', ids: R.no?.ids || [], conf: PROBABLE };
    else if (g.In) { const v = parseRcd(s('In')); if (v?.v?.idn > 0) R.rcd = { ...v, ids: cell('In').ids }; }
    if (g.phase) R.phase = take('phase', (q) => parsePhase(q, { column: true }));
    if (g.cable) R.cable = take('cable', (q) => parseCable(q, { column: true }));
    if (g.S && !R.cable?.v?.S) {
      const x = take('S', parseSection), type = R.cable?.v?.raw ? parseCable(`${R.cable.text} 3x1`) : null;
      if (x) R.cable = x.v && type ? { ...x, v: { ...x.v, codes: type.v?.codes || [] }, text: `${R.cable.text} ${x.text}`, ids: uniq([...R.cable.ids, ...x.ids]) } : x;
    }
    if (g.L) R.L = take('L', (q) => (dash(q) ? { v: null, text: q, conf: UNREADABLE } : parseLength(q, { bare: true })));
    if (g.I) R.I = take('I', (q) => { const n = parseNum(q.replace(/\s*A\s*$/i, '')); return n ? { v: n.v, text: q, conf: CERTAIN, tol: 0.5 * 10 ** -n.dec } : { v: null, text: q, conf: UNREADABLE }; });
    if (g.cos) R.cos = take('cos', (q) => { const n = parseNum(q); return n && n.v > 0 && n.v <= 1 ? { v: n.v, text: q, conf: CERTAIN, tol: 0.5 * 10 ** -n.dec } : undefined; });
    const counts = parseCounts(desc);
    for (const [k, f] of [['priz', 'nPriz'], ['aydinlatma', 'nLight']]) {
      const x = cell(f), n = x?.s ? parseNum(x.s) : null;
      if (n && Number.isInteger(n.v)) R[f] = { v: n.v, text: x.s, ids: x.ids, conf: x.conf };
      else if (counts[k]) R[f] = { ...counts[k], ids: cell('desc').ids };
    }
    S.rows.push(R);
  }
}
const appendDesc = (R, x) => { if (R.desc) R.desc = { ...R.desc, v: `${R.desc.v} ${x.s}`, text: `${R.desc.text} ${x.s}`, ids: uniq([...R.desc.ids, ...x.ids]) }; };

const onPhases = (cell, g) => PHASES.filter(([k]) => g[k] && cell(k)?.s && !/^[-–0]*$/.test(cell(k).s.trim()));
/** R / S / T sütunlarındaki güçlerin toplamı */
function phaseSum(cell, g) {
  const got = onPhases(cell, g).map(([k]) => [cell(k), parsePower(cell(k).s, { unit: g[k].unit || g.P?.unit, bare: true })]);
  if (!got.length) return undefined;
  const ids = uniq(got.flatMap(([x]) => x.ids)), text = got.map(([x]) => x.s).join(' + ');
  if (got.some(([, v]) => v.v == null)) return { v: null, text, ids, conf: UNREADABLE };
  return { v: +got.reduce((a, [, v]) => a + v.v, 0).toFixed(6), text, ids, tol: got.reduce((a, [, v]) => a + v.tol, 0), conf: got.reduce((a, [x, v]) => weaker(weaker(a, v.conf), x.conf), CERTAIN) };
}
function phaseFrom(cell, g) {
  const on = onPhases(cell, g);
  if (!on.length) return undefined;
  const ids = uniq(on.flatMap(([k]) => cell(k).ids)), text = on.map(([, p]) => p).join('-'), conf = on.reduce((a, [k]) => weaker(a, cell(k).conf), CERTAIN);
  return on.length === 2 ? { v: null, text, ids, conf: UNREADABLE } : { v: on.length === 1 ? { n: 1, ph: on[0][1] } : { n: 3, ph: null }, text, ids, conf };
}

/** Özet yazısını cetvele / şemaya işler; ilk okunan kalır */
export function addSummary(S, x) {
  const q = readSummary(x.s);
  for (const k of Object.keys(q)) { const f = k === 'cable' ? 'feedCable' : k === 'L' ? 'feedL' : k; S[f] ??= { ...q[k], ids: x.ids }; }
  return Object.keys(q).length > 0;
}

// ------------------------------------------------------------------ TABLE nesnesi

function readTable(q, S) {
  const G = tableGrid(q.T), ids = [q.id], n = new Map(), key = (x) => `${x.r},${x.c}`;
  for (const row of G) for (const x of row) n.set(key(x), (n.get(key(x)) || 0) + 1);
  const list = readGrid(G.map((row) => row.map((x) => ({ s: x.s, ids, conf: CERTAIN, ...(n.get(key(x)) > 1 ? { span: key(x) } : {}) }))));
  finish(S, list, q.box, q.h, 'table');
  return list;
}
function finish(S, list, box, h, kind) {
  list.forEach((T, i) => { Object.assign(T, { box, h, kind, ids: uniq(T.rows.flatMap((x) => x.ids)) }); if (!T.name && i === 0) T.name = nameAbove(S, box, h); });
  if (list.length === 1) { above(S, list[0], box, h); below(S, list[0], box, h); }
}

/** Tablonun üstündeki yazılardan pano adı: cetvel başlığı yoksa en yakın pano kodu */
function nameAbove(S, [x0, , x1, y1], h) {
  let best = null;
  for (const t of range(S.byY, 'y0', y1 - h * 0.5, y1 + h * 14)) {
    if (t.d !== 0 || S.used.has(t) || overlap(t.x0, t.x1, x0 - h * 2, x1 + h * 2) <= 0 || isTitle(t.s, 'diagram')) continue;
    const n = titleName(t.s);
    if (!n) continue;
    const d = t.y0 - y1 + (isTitle(t.s, 'schedule') ? 0 : h * 8) + (n.conf === CERTAIN ? 0 : h * 4);
    if (!best || d < best.d) best = { d, v: { v: n.name, text: t.s, ids: t.ids, conf: n.conf }, t };
  }
  if (best) S.used.add(best.t);
  return best?.v || null;
}
/** Tablo ile üstündeki pano adı arasındaki özet satırları (adın yukarısındakiler başka çizimin olabilir) */
function above(S, T, [x0, , x1, y1], h) {
  const list = range(S.byY, 'y0', y1 - h * 0.2, y1 + h * 14).filter((t) => t.d === 0 && overlap(t.x0, t.x1, x0 - h, x1 + h) > 0), name = list.find((t) => T.name && t.s === T.name.text && t.ids[0] === T.name.ids[0]);
  if (name) for (const t of list) if (t.y0 <= name.y0 + h * 0.5 && t !== name && !S.used.has(t) && !isTitle(t.s, 'diagram') && addSummary(T, t)) S.used.add(t);
}
/** Tablonun altındaki özet satırları */
function below(S, T, [x0, y0, x1], h) {
  let y = y0;
  const list = range(S.byY, 'y0', y0 - h * 40, y0 + h * 0.2).filter((t) => t.d === 0 && !S.used.has(t) && overlap(t.x0, t.x1, x0 - h, x1 + h) > 0).reverse();
  for (const t of list) {
    if (y - t.y1 > h * 5 || isTitle(t.s, 'schedule') || isTitle(t.s, 'diagram')) break;
    y = Math.min(y, t.y0);
    if (addSummary(T, t)) S.used.add(t);
  }
}

// ------------------------------------------------------------------ yazı ve çizgilerden

/** Aynı satırdaki başlık sözcükleri */
function headerBands(S) {
  const c = S.texts.filter((t) => t.d === 0 && !S.used.has(t)).map((t) => ({ t, h: headerType(t.s), m: (t.y0 + t.y1) / 2 })).filter((x) => x.h).sort((a, b) => b.m - a.m || a.t.x0 - b.t.x0);
  const out = [], done = new Set();
  for (let i = 0; i < c.length; i++) {
    if (done.has(c[i])) continue;
    const h = c[i].t.h, near = [];
    for (let j = i; j < c.length && c[i].m - c[j].m <= h * 0.8; j++) if (!done.has(c[j]) && c[j].t.h < h * 2 && c[j].t.h > h / 2) near.push(c[j]);
    if (near.length < MIN_TYPES) continue;
    near.sort((a, b) => a.t.x0 - b.t.x0);
    let run = [near[0]];
    const flush = () => { for (const q of splitBoards(S, run, h)) if (enough(q.map((x) => x.h.type))) { out.push(q); q.forEach((x) => done.add(x)); } };
    for (let k = 1; k < near.length; k++) { if (near[k].t.x0 - run[run.length - 1].t.x1 > h * 40) { flush(); run = []; } run.push(near[k]); }
    flush();
  }
  return out;
}

/** Yan yana cetveller: başlık dizisi baştan başlıyorsa ve yeni parçanın üstünde başka bir pano adı varsa ayrı cetveldir; yoksa aynı cetvelin ikinci yarısıdır */
function splitBoards(S, run, h) {
  const first = run[0].h.type, at = run.map((x, i) => (i && x.h.type === first && enough(run.slice(i).map((y) => y.h.type)) ? i : 0)).filter(Boolean);
  if (!at.length) return [run];
  const y = run[0].t.y1, titles = range(S.byY, 'y0', y - h * 0.5, y + h * 14).filter((t) => t.d === 0).map((t) => ({ t, n: titleName(t.s) })).filter((q) => q.n && !isTitle(q.t.s, 'diagram'));
  const out = [[]];
  run.forEach((x, i) => {
    if (at.includes(i)) {
      const a = out[out.length - 1][0].t.x0, b = run[at[at.indexOf(i) + 1]]?.t.x0 ?? Infinity, on = (x0, x1) => titles.filter((q) => q.t.x0 >= x0 - h * 3 && q.t.x0 < x1 - h * 3).map((q) => boardKey(q.n.name));
      const mine = on(x.t.x0, b), before = on(a, x.t.x0);
      if (mine.some((k) => !before.includes(k))) out.push([]);
    }
    out[out.length - 1].push(x);
  });
  return out;
}

/** Satırdaki dikey çizgilerin yerleri */
const crossing = (S, x0, x1, y, eps) => { const xs = []; for (const l of range(S.vByX, 'x', x0, x1)) if (l.a <= y && l.b >= y && (!xs.length || l.x - xs[xs.length - 1] > eps)) xs.push(l.x); return xs; };

function readBand(S, band, bands) {
  const ts = band.map((x) => x.t), h = ts.reduce((a, t) => a + t.h, 0) / ts.length, cy = band.reduce((a, x) => a + x.m, 0) / ts.length;
  const x0 = Math.min(...ts.map((t) => t.x0)), x1 = Math.max(...ts.map((t) => t.x1));
  const lim = [-Infinity, Infinity]; // aynı hizadaki komşu cetvelle sınır: iki başlık dizisinin ortası
  for (const b of bands) {
    if (b === band || Math.abs(b[0].m - cy) > h * 6) continue;
    const l = b[0].t.x0, q = b[b.length - 1].t.x1;
    if (l > x1) lim[1] = Math.min(lim[1], (l + x1) / 2); else if (q < x0) lim[0] = Math.max(lim[0], (q + x0) / 2);
  }
  const xs = crossing(S, Math.max(lim[0], x0 - h * 40), Math.min(lim[1], x1 + h * 40), cy, h * 0.4);
  // iki satırlı başlıkta birleşik üst hücrenin alt sütunları (çizgi, başlığın biraz altında başlar)
  if (xs.length >= 3) for (const l of range(S.vByX, 'x', x0, x1)) if (l.b < cy && l.b > cy - h * 5 && l.b - l.a > h && !xs.some((x) => Math.abs(x - l.x) <= h * 0.4)) xs.push(l.x);
  xs.sort((p, q) => p - q);
  let sep = 0; // başlıkların arasında çizgi varsa ızgaradır
  for (let i = 1; i < ts.length; i++) if (xs.some((x) => x > ts[i - 1].x0 + h * 0.3 && x <= ts[i].x0 + h * 0.6)) sep++;
  const next = Math.max(-Infinity, ...bands.filter((b) => b !== band && b[0].m < cy - h * 4.5 && overlap(b[0].t.x0, b[b.length - 1].t.x1, x0, x1) > 0).map((b) => b[0].t.y1 + h * 0.2));
  return (xs.length >= 3 && sep >= (ts.length - 1) * 0.7 ? readRuled(S, band, h, cy, next, xs, lim) : readLoose(S, band, h, cy, next, null, lim));
}

/** Yazının sütununu belirleyen nokta: genişlik tahminî olduğundan yazının kendi tutma ucu kullanılır */
const gripX = (t, h) => (Math.abs(t.x - t.x0) < h * 0.05 ? t.x + h * 0.1 : Math.abs(t.x - t.x1) < h * 0.05 ? t.x - h * 0.1 : (t.x0 + t.x1) / 2);

/** Çizgili ızgara: sütun sınırı dikey, satır sınırı yatay çizgidir; bir sütunda eksik yatay çizgi birleşik hücredir */
function readRuled(S, band, h, cy, next, all, lim) {
  const first = band[0].t, last = band[band.length - 1].t, eps = h * 0.4;
  // tablonun eni: başlıkların arası ve dikey çizgileri aynı yüksekliğe inen komşu sütunlar (tanınmayan başlıklar)
  const bottomOf = (x) => { let y = cy; for (const l of range(S.vByX, 'x', x - eps, x + eps).sort((a, b) => b.b - a.b)) if (l.b >= y - eps && l.a < y) y = l.a; return y; };
  let i0 = 0, i1 = all.length - 1;
  while (i0 + 1 < all.length && all[i0 + 1] <= first.x0 + h * 0.6) i0++;
  while (i1 - 1 >= 0 && all[i1 - 1] >= last.x0 + h * 0.6) i1--;
  if (i1 <= i0) return readLoose(S, band, h, cy, next, null, lim);
  const deep = bottomOf(all[i0]), deepR = bottomOf(all[i1]);
  while (i0 > 0 && all[i0] - all[i0 - 1] < h * 40 && Math.abs(bottomOf(all[i0 - 1]) - deep) < eps) i0--;
  while (i1 + 1 < all.length && all[i1 + 1] - all[i1] < h * 40 && Math.abs(bottomOf(all[i1 + 1]) - deepR) < eps) i1++;
  const xs = all.slice(i0, i1 + 1), nC = xs.length - 1, X0 = xs[0], X1 = xs[nC];
  const bots = xs.map(bottomOf).sort((a, b) => a - b), bot = Math.max(next, bots[Math.floor(bots.length / 4)]);
  const hs = range(S.hByY, 'y', bot - eps, cy + h * 14).filter((l) => l.b > X0 + eps && l.a < X1 - eps);
  const lines = xs.slice(0, nC).map((x, c) => { const m = (x + xs[c + 1]) / 2, ys = []; for (const l of hs) if (l.a <= m && l.b >= m && (!ys.length || l.y - ys[ys.length - 1] > eps)) ys.push(l.y); return ys; });
  const ys = []; // bütün sütunların satır sınırları, yukarıdan aşağı
  for (const y of lines.flat().sort((a, b) => b - a)) if (!ys.length || ys[ys.length - 1] - y > eps) ys.push(y);
  while (ys.length > 1 && ys[0] - ys[1] > h * 12) ys.shift(); // üstteki başka çizgi
  if (!ys.some((y) => y > cy)) ys.unshift(cy + h);
  if (!(ys[ys.length - 1] < cy - eps)) return readLoose(S, band, h, cy, next, xs, lim);
  if (ys[ys.length - 1] > bot + h * 0.8) ys.push(bot);
  const nR = ys.length - 1, cells = Array.from({ length: nR }, () => Array.from({ length: nC }, () => [])), used = [];
  for (const t of range(S.byY, 'y0', ys[nR] - eps, ys[0] + eps)) {
    if (t.d !== 0 || S.used.has(t)) continue;
    const px = gripX(t, h), m = (t.y0 + t.y1) / 2;
    if (px < X0 || px > X1 || m > ys[0] || m < ys[nR]) continue;
    let c = 0, r = 0;
    while (c < nC - 1 && px > xs[c + 1]) c++;
    while (r < nR - 1 && m < ys[r + 1]) r++;
    cells[r][c].push(t); used.push(t);
  }
  // bir satır aralığında birden çok devre numarası varsa satır çizgisi yoktur: hizaya göre okunur
  const noT = (band.find((x) => x.h.type === 'no') || band[0]).t, nc = Math.max(0, xs.findIndex((x, i) => i < nC && gripX(noT, h) <= xs[i + 1]));
  if (cells.some((row) => row[nc].filter((t) => circuitNo(t.s)).length > 1)) return readLoose(S, band, h, cy, next, xs, lim);
  const hasH = (c, y) => lines[c].some((v) => Math.abs(v - y) <= eps);
  const hasV = (c, r) => { const y = (ys[r] + ys[r + 1]) / 2; return range(S.vByX, 'x', xs[c] - eps, xs[c] + eps).some((l) => l.a <= y && l.b >= y); };
  const root = cells.map((row, r) => row.map((_, c) => `${r},${c}`));
  for (let r = 0; r < nR; r++) for (let c = 0; c < nC; c++) { if (r > 0 && !hasH(c, ys[r])) root[r][c] = root[r - 1][c]; else if (c > 0 && !hasV(c, r)) root[r][c] = root[r][c - 1]; }
  const groups = new Map();
  cells.forEach((row, r) => row.forEach((ts, c) => { const g = groups.get(root[r][c]) || { ts: [], n: 0 }; g.ts.push(...ts); g.n++; groups.set(root[r][c], g); }));
  for (const g of groups.values()) { g.ts.sort((a, b) => (Math.abs(a.y0 - b.y0) > a.h * 0.5 ? b.y0 - a.y0 : a.x0 - b.x0)); g.s = g.ts.map((t) => t.s.trim()).join(' '); g.ids = uniq(g.ts.flatMap((t) => t.ids)); }
  const list = readGrid(cells.map((row, r) => row.map((_, c) => { const k = root[r][c], g = groups.get(k); return { s: g.s, ids: g.ids, conf: CERTAIN, ...(g.n > 1 ? { span: k } : {}) }; })));
  if (!list.length) return null;
  used.forEach((t) => S.used.add(t));
  finish(S, list, [X0, ys[nR], X1, ys[0]], h, 'ruled');
  return list;
}

/** Çizgisiz düzen: satır = aynı yükseklikteki yazılar, sütun = başlığa göre hizalı yazı. xs verilirse sütun sınırı dikey çizgidir */
function readLoose(S, band, h, cy, next, xs, lim) {
  if (xs && xs.length < 3) xs = null;
  const a = band[0].t, b = band[band.length - 1].t, mid = (t) => (t.y0 + t.y1) / 2;
  const heads = range(S.byY, 'y0', cy - h * 1.5, cy + h * 1.5).filter((t) => t.d === 0 && !S.used.has(t) && Math.abs(mid(t) - cy) < h * 0.8 && t.x1 > Math.max(lim[0], a.x0 - h * 25) && t.x0 < Math.min(lim[1], b.x1 + h * 25)).sort((p, q) => p.x0 - q.x0);
  const cols = [];
  for (const t of heads) { const l = cols[cols.length - 1]; if (l && t.x0 < l.x1 + h * 0.35 && !(headerType(t.s) && headerType(l.s))) { l.x1 = t.x1; l.s += ` ${t.s}`; l.ts.push(t); } else cols.push({ x0: t.x0, x1: t.x1, s: t.s, ts: [t] }); }
  const X0 = xs ? xs[0] : Math.max(lim[0], cols[0].x0 - h * 6), X1 = xs ? xs[xs.length - 1] : Math.min(lim[1], cols[cols.length - 1].x1 + h * 10);
  const body = range(S.byY, 'y0', Math.max(next, cy - h * 400), cy - h * 0.9).filter((t) => t.d === 0 && !S.used.has(t) && t.x1 > X0 && t.x0 < X1 && t.h < h * 1.9).sort((p, q) => mid(q) - mid(p));
  const lines = [];
  for (const t of body) { const l = lines[lines.length - 1]; if (l && l.m - mid(t) <= h * 0.55) l.ts.push(t); else lines.push({ m: mid(t), ts: [t] }); }
  let prev = cy, pitch = null;
  const rows = [], keep = [];
  for (const l of lines) {
    const gap = prev - l.m;
    if (gap > (pitch ? Math.max(pitch * 2.6, h * 3) : h * 8)) break;
    if (l.ts.some((t) => isTitle(t.s, 'schedule') || isTitle(t.s, 'diagram')) || (l.ts.length === 1 && l.ts[0].h > h * 1.15 && titleName(l.ts[0].s))) break;
    if (l.ts.length > 1 && keep.length) pitch = pitch ? Math.min(pitch, gap) : gap;
    prev = l.m; keep.push(l);
  }
  const colAt = (t) => {
    if (xs) { const x = gripX(t, h), k = xs.findIndex((v, i) => i + 1 < xs.length && x >= v && x < xs[i + 1]); return [k < 0 ? -1 : cols.findIndex((q) => { const m = (q.x0 + q.x1) / 2; return m >= xs[k] && m < xs[k + 1]; }), CERTAIN]; }
    const ord = cols.map((q, i) => [Math.min(Math.abs(t.x0 - q.x0), Math.abs(t.x1 - q.x1), Math.abs(t.x0 + t.x1 - q.x0 - q.x1) / 2) - 0.5 * Math.max(0, Math.min(overlap(t.x0, t.x1, q.x0, q.x1), h)), i]).sort((p, q) => p[0] - q[0]);
    return [ord[0][0] > h * 9 ? -1 : ord[0][1], ord[1] && ord[1][0] - ord[0][0] < h * 0.6 ? PROBABLE : CERTAIN];
  };
  for (const l of keep) {
    const row = cols.map(() => ({ s: '', ids: [], conf: CERTAIN }));
    l.ts.sort((p, q) => p.x0 - q.x0);
    for (const t of l.ts) { const [c, conf] = colAt(t); if (c < 0) continue; const q = row[c]; q.s = q.s ? `${q.s} ${t.s.trim()}` : t.s.trim(); q.ids.push(...t.ids); q.conf = weaker(q.conf, conf); }
    rows.push(row);
  }
  const list = rows.length ? readGrid([cols.map((q) => ({ s: q.s, ids: uniq(q.ts.flatMap((t) => t.ids)), conf: CERTAIN })), ...rows], { loose: true }) : [];
  if (!list[0]?.rows.length) return null;
  heads.forEach((t) => S.used.add(t)); keep.forEach((l) => l.ts.forEach((t) => S.used.add(t)));
  finish(S, list, [Math.min(...cols.map((q) => q.x0)), prev - h * 0.7, Math.max(...cols.map((q) => q.x1)), cy + h * 0.7], h, 'loose');
  return list;
}

/**
 * Bir çizim alanındaki bütün pano cetvelleri. S: flattenDrawing çıktısının bir alanı (okunan yazılar S.used'a girer).
 * @returns {{list: object[], unread: object[]}} unread: pano cetveli başlığı var, tablosu okunamadı
 */
export function readSchedules(S) {
  prepare(S);
  const list = [];
  for (const q of S.tables) list.push(...readTable(q, S));
  const bands = headerBands(S);
  for (const b of bands) if (!b.some((x) => S.used.has(x.t))) list.push(...(readBand(S, b, bands) || []));
  const names = new Set(list.map((q) => q.name && boardKey(q.name.v)));
  const unread = S.texts.filter((t) => t.d === 0 && !S.used.has(t) && isTitle(t.s, 'schedule')).map((t) => ({ t, n: titleName(t.s) }))
    .filter(({ n }) => n && looksLikeBoard(n.name) && !names.has(boardKey(n.name))).map(({ t, n }) => ({ name: n.name, ids: t.ids, text: t.s }));
  return { list: list.filter((q) => q.rows.length), unread };
}
/** Aramada kullanılan sıralı diziler */
export function prepare(S) {
  if (S.byY) return S;
  S.byY = [...S.texts].sort((a, b) => a.y0 - b.y0);
  S.vByX = [...S.vs].sort((a, b) => a.x - b.x);
  S.hByY = [...S.hs].sort((a, b) => a.y - b.y);
  S.used ??= new Set();
  return S;
}
