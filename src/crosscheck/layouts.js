// Çapraz kontrol — başlığı satır olmayan cetvel düzenleri: linyeleri sütunda olan tablo (şemanın altındaki şerit de böyledir),
// satırları sekme ya da boşlukla ayrılmış tek yazı, ve başlıksız "1 Salon aydınlatma 0,36 kW B10 3x1,5" cümleleri.
// Hepsi aynı ızgaraya çevrilir, satırları schedule.js yorumlar. Saf mantık, DOM yok. Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { fold, dissect, circuitNo, parseCounts, CERTAIN, PROBABLE } from './values.js';
import { headerType, titleName, isTitle, isSpareDesc } from './words.js';
import { readGrid, finish, enough } from './schedule.js';
import { range } from './flatten.js';

const uniq = (a) => [...new Set(a)];
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[s.length >> 1]; };
const mx = (t) => (t.x0 + t.x1) / 2, my = (t) => (t.y0 + t.y1) / 2;

// ------------------------------------------------------------------ linyeler sütunda

/** Alt alta duran başlıklar → dizi (soldan ya da ortadan hizalı, türleri ayrı) */
function headColumns(F) {
  const c = F.texts.filter((t) => t.d === 0 && !F.used.has(t)).map((t) => ({ t, h: headerType(t.s) })).filter((x) => x.h), out = [], done = new Set();
  if (c.length < 3) return out;
  for (const key of [(x) => x.t.x0, (x) => mx(x.t)]) {
    const l = c.filter((x) => !done.has(x)).sort((a, b) => key(a) - key(b));
    let run = [];
    const flush = () => {
      run.sort((a, b) => my(b.t) - my(a.t));
      let part = [];
      const end = () => { if (enough(part.map((x) => x.h.type))) { out.push(part); part.forEach((x) => done.add(x)); } part = []; };
      for (const x of run) {
        const last = part[part.length - 1];
        if (last && (my(last.t) - my(x.t) > x.t.h * 34 || (x.h.type !== 'x' && part.some((y) => y.h.type === x.h.type)))) end();
        if (!last || my(last.t) - my(x.t) > x.t.h * 0.9) part.push(x);
      }
      end(); run = [];
    };
    for (const x of l) { if (run.length && key(x) - key(run[0]) > x.t.h * 1.2) flush(); run.push(x); }
    flush();
  }
  return out;
}

export function readColumns(F) {
  const list = [];
  for (const heads of headColumns(F)) { const T = readTransposed(F, heads); if (T) list.push(T); }
  return list;
}

function readTransposed(F, heads) {
  const h = median(heads.map((x) => x.t.h)), right = Math.max(...heads.map((x) => x.t.x1)), gaps = heads.slice(1).map((x, i) => my(heads[i].t) - my(x.t)), step = median(gaps);
  // satır bandı: başlığın üstündeki ve altındaki çizgi; çizgi yoksa komşu başlıkla orta nokta
  const bands = heads.map((x, i) => {
    const X = mx(x.t), m = my(x.t), up = i ? (my(heads[i - 1].t) + m) / 2 : m + Math.min(step, h * 4) / 2, dn = i + 1 < heads.length ? (my(heads[i + 1].t) + m) / 2 : m - Math.min(step, h * 4) / 2;
    const ys = range(F.hByY, 'y', m - h * 32, m + h * 32).filter((l) => l.a <= X && l.b >= X).map((l) => l.y);
    const a = ys.filter((y) => y > m), b = ys.filter((y) => y < m);
    return { ...x, m, top: a.length ? Math.min(...a) : up, bot: b.length ? Math.max(...b) : dn };
  });
  const inBand = (B) => range(F.byY, 'y0', B.bot - h * 30, B.top).filter((t) => t.d >= 0 && !F.used.has(t) && t !== B.t && my(t) > B.bot && my(t) < B.top && mx(t) > B.t.x1 && t.h < h * 2.5 && !isTitle(t.s, 'schedule') && !isTitle(t.s, 'diagram')).sort((a, b) => mx(a) - mx(b));
  const cells = bands.map(inBand);
  // sütun yerleri: numara satırı; yoksa en dolu satır
  const noRow = bands.findIndex((B, i) => B.h.type === 'no' && cells[i].filter((t) => circuitNo(t.s, { column: true })).length >= 2), base = noRow >= 0 ? noRow : cells.reduce((b, l, i) => (l.length > cells[b].length ? i : b), 0);
  let ps = cells[base].filter((t) => noRow < 0 || circuitNo(t.s, { column: true })).map(mx);
  if (ps.length < 2) return null;
  // numarası eksik sütunun yeri en dolu satırdan alınır; yoksa değerleri komşu sütuna yazılırdı
  const full = cells.reduce((b, l) => (l.length > b.length ? l : b), []).map(mx), room = Math.min(...full.slice(1).map((p, i) => p - full[i]));
  if (noRow >= 0 && full.length > ps.length && room > h * 1.2 && ps.every((p) => full.some((q) => Math.abs(q - p) < room * 0.25))) ps = [...ps, ...full.filter((q) => q > ps[0] && q < ps[ps.length - 1] && ps.every((p) => Math.abs(q - p) > room * 0.5))].sort((a, b) => a - b);
  const pitch = median(ps.slice(1).map((p, i) => p - ps[i]));
  if (!(pitch > h * 1.2)) return null;
  const stop = ps.findIndex((p, i) => i && p - ps[i - 1] > pitch * 2.6);
  if (stop > 0) ps = ps.slice(0, stop);
  if (ps[0] - right > Math.max(pitch * 3, h * 40)) return null;
  const x1 = ps[ps.length - 1] + pitch * 0.75;
  const rows = ps.map(() => heads.map(() => ({ s: '', ids: [], conf: CERTAIN }))), used = [];
  bands.forEach((B, k) => {
    const y = B.m, walls = [];
    for (const l of range(F.vByX, 'x', B.t.x1 - h, x1 + pitch)) if (l.a <= y && l.b >= y && (!walls.length || l.x - walls[walls.length - 1] > h * 0.3)) walls.push(l.x);
    const ruled = walls.length >= Math.max(2, ps.length * 0.4), at = new Map();
    for (const t of cells[k]) {
      const m = mx(t);
      if (m > x1 && !ruled) continue;
      let on;
      if (ruled) {
        const a = walls.filter((x) => x <= m).pop() ?? -Infinity, b = walls.find((x) => x > m) ?? Infinity;
        if (b === Infinity) continue; // tablonun sağında
        on = ps.map((p, i) => [p, i]).filter(([p]) => p > a && p < b).map(([, i]) => i);
      } else {
        const d = ps.map((p, i) => [Math.abs(p - m), i]).sort((a, b) => a[0] - b[0]);
        on = d[0][0] < pitch * 0.62 ? [d[0][1]] : [];
        if (d[0][0] > pitch * 0.38) t.shaky = true;
      }
      if (!on.length) continue;
      const key = on.join(); if (!at.has(key)) at.set(key, { on, ts: [] });
      at.get(key).ts.push(t); used.push(t);
    }
    for (const { on, ts } of at.values()) {
      ts.sort((a, b) => (a.d !== b.d ? a.d - b.d : a.d ? a.x0 - b.x0 : b.y0 - a.y0 || a.x0 - b.x0));
      const c = { s: ts.map((t) => t.s.trim()).join(' '), ids: uniq(ts.flatMap((t) => t.ids)), conf: ts.some((t) => t.shaky) ? PROBABLE : CERTAIN, ...(on.length > 1 ? { span: `${k}/${on[0]}` } : {}) };
      for (const i of on) rows[i][k] = c;
    }
  });
  const [T] = readGrid([heads.map((x) => ({ s: x.t.s, ids: x.t.ids, conf: CERTAIN })), ...rows]);
  if (!T || T.rows.length < 2) return null;
  heads.forEach((x) => F.used.add(x.t)); used.forEach((t) => F.used.add(t));
  finish(F, [T], [heads.reduce((a, x) => Math.min(a, x.t.x0), Infinity), bands[bands.length - 1].bot, x1, bands[0].top], h, 'columns');
  // şemanın altındaki şerit: sütun yerleri çıkışlarla çakışıyorsa diagram.js bunu şemaya katar
  T.strip = T.rows.map((r) => { const i = rows.findIndex((row) => row.some((c) => c.ids.length && c.ids.every((id) => r.ids.includes(id)))); return i < 0 ? null : ps[i]; });
  if (T.strip.includes(null)) delete T.strip;
  return T;
}

// ------------------------------------------------------------------ satırı tek yazı olan cetvel

const TAB = /\t|\^I/;
const split = (s) => (TAB.test(s) ? s.split(TAB) : s.includes('|') ? s.replace(/^\s*\||\|\s*$/g, '').split('|') : s.split(/\s{2,}/)).map((x) => x.trim());
/** Alt alta, soldan hizalı, eşit aralıklı yazılar (ilk yazıdan aşağı) */
function stack(F, t0, ok) {
  const out = [], h = t0.h;
  let y = t0.y0, pitch = null;
  for (const t of range(F.byY, 'y0', t0.y0 - h * 400, t0.y0 - h * 0.6).reverse()) {
    if (y - t.y0 > (pitch ? Math.max(pitch * 1.7, h * 2) : h * 5)) break;
    if (t.d !== 0 || F.used.has(t) || Math.abs(t.x0 - t0.x0) > h * 1.2 || Math.abs(t.h - h) > h * 0.35) continue;
    if (!ok(t)) break;
    pitch ??= y - t.y0; y = t.y0; out.push(t);
  }
  return out;
}

export function readTextTables(F) {
  const list = [];
  for (const t of F.texts) {
    if (t.d !== 0 || F.used.has(t) || t.s.length < 8 || t.s.length > 400 || !(TAB.test(t.s) || /\s{2}|\|/.test(t.s))) continue;
    const cells = split(t.s), types = cells.map((s) => headerType(s)?.type);
    if (!enough(types)) continue;
    const body = stack(F, t, (x) => !isTitle(x.s, 'schedule') && !isTitle(x.s, 'diagram')), tab = TAB.test(t.s) || t.s.includes('|');
    const off = []; { let at = 0; for (const c of cells) { at = t.s.indexOf(c, at); off.push(at); at += c.length; } }
    let bad = 0;
    const cell = (s, x) => ({ s, ids: x.ids, conf: CERTAIN }), rows = [cells.map((s) => cell(s, t))];
    for (const x of body) {
      const q = split(x.s);
      if (q.filter(Boolean).length === 1) { rows.push(cells.map(() => cell(q.find(Boolean), x))); continue; } // tek yazılı satır: özet ya da ara başlık
      let row = q.length === cells.length || (tab && q.length < cells.length) ? cells.map((_, i) => q[i] || '') : null;
      if (!row && !tab) { // boş hücre: sözcüklerin başladığı harf yeri başlığınkiyle aynıysa
        row = cells.map(() => ''); let at = 0;
        for (const c of q.filter(Boolean)) { at = x.s.indexOf(c, at); const i = off.findIndex((o, k) => Math.abs(o - at) <= 1 || Math.abs(o + cells[k].length - at - c.length) <= 1); if (i < 0 || row[i]) { row = null; break; } row[i] = c; at += c.length; }
      }
      if (row) rows.push(row.map((s) => cell(s, x))); else bad++;
    }
    const [T] = readGrid(rows);
    if (!T?.rows.length) continue;
    T.badRows += bad;
    F.used.add(t); body.forEach((x) => F.used.add(x));
    const last = body[body.length - 1];
    finish(F, [T], [t.x0, last.y0, Math.max(t.x1, ...body.map((x) => x.x1)), t.y1], t.h, 'text');
    list.push(T);
  }
  return list;
}

/** Cetvel başlığının altında, her satırı numara + en az iki cihaz değeri olan yazılar. Notlar ("2- Aydınlatma 3x1,5 ile yapılacak") böyle okunmaz */
export function readSentences(F) {
  const list = [], START = /^\s*(\S{1,8}?)\s*[-–).:]?\s+(?=\S)/;
  const parse = (s) => { const m = START.exec(s), no = m && circuitNo(m[1].replace(/[-–).:]+$/, '')); if (!no) return null; const rest = s.slice(m[0].length), q = dissect(rest); return { no, m, rest, q, spare: /YEDEK|SPARE|RESERVE/.test(fold(rest)) }; };
  for (const title of F.texts) {
    if (title.d !== 0 || F.used.has(title) || !isTitle(title.s, 'schedule')) continue;
    const n = titleName(title.s), h = title.h;
    if (!n) continue;
    const first = range(F.byY, 'y0', title.y0 - h * 9, title.y0 - h * 0.5).reverse().find((t) => t.d === 0 && !F.used.has(t) && t.x0 > title.x0 - h * 6 && t.x0 < title.x1 && parse(t.s));
    if (!first) continue;
    const all = [first, ...stack(F, first, () => true)].map((t) => ({ t, p: parse(t.s) })), good = all.filter((x) => x.p && (x.p.q.dev >= 2 || x.p.spare));
    if (good.length < 3 || good.length < all.filter((x) => x.p).length * 0.8 || uniq(good.map((x) => x.p.no)).length < good.length) continue;
    const T = { name: { v: n.name, text: title.s, ids: title.ids, conf: n.conf }, rows: [], badRows: all.filter((x) => x.p && !good.includes(x)).length };
    for (const { t, p } of good) {
      const put = (v) => (v ? { ...v, ids: t.ids } : undefined), at = /(?:^|\s)[^\s\d]{0,2}\d/.exec(p.rest)?.index ?? p.rest.length, desc = p.rest.slice(0, at).replace(/[\s,;:|-]+$/, '').trim(), c = parseCounts(desc);
      T.rows.push({ ids: t.ids, no: { v: p.no, text: p.m[1], ids: t.ids, conf: CERTAIN }, spare: p.spare || isSpareDesc(desc), desc: { v: desc, text: desc, ids: t.ids, conf: PROBABLE }, breaker: put(p.q.breaker), cable: put(p.q.cable), P: put(p.q.P), rcd: put(p.q.rcd), L: put(p.q.L), phase: put(p.q.phase), nPriz: put(c.priz), nLight: put(c.aydinlatma) });
    }
    F.used.add(title); good.forEach((x) => F.used.add(x.t));
    finish(F, [T], [first.x0, good[good.length - 1].t.y0, Math.max(...good.map((x) => x.t.x1)), first.y1], first.h, 'text');
    list.push(T);
  }
  return list;
}
