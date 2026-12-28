// Çapraz kontrol — plan okuma: devre başına semboller (priz, armatür), linye etiketleri ("DP-1/3  NYM 3x2,5"), pano etiketleri.
// Şema ve cetvel bölgelerindeki semboller ile sembol listesi (lejant) sayılmaz. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { dissect, circuitNo, circuitRef, boardKey, looksLikeBoard, parsePower, weaker, CERTAIN, PROBABLE, UNREADABLE } from './values.js';
import { titleName } from './words.js';
import { prepare } from './schedule.js';

const uniq = (a) => [...new Set(a)];
const NO_TAGS = ['DEVRE', 'DEVRE_NO', 'LINYE', 'LINYE_NO', 'CIRCUIT', 'CIRCUIT_NO', 'CKT', 'CCT'], PANO_TAGS = ['PANO', 'PANEL', 'BOARD', 'DB'], POWER_TAGS = ['GUC', 'POWER', 'WATT', 'P'];
const tag = (x, tags) => { for (const k of tags) if (x.atts[k]) return x.atts[k]; return ''; };

/** Kaba kareli dizin: noktaya yakın yazılar */
function textGrid(texts, size) {
  const m = new Map(), k = (x, y) => `${Math.floor(x / size)},${Math.floor(y / size)}`;
  for (const t of texts) { const key = k((t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2); if (!m.has(key)) m.set(key, []); m.get(key).push(t); }
  return (x, y, r) => { const out = [], n = Math.ceil(r / size), cx = Math.floor(x / size), cy = Math.floor(y / size); for (let i = -n; i <= n; i++) for (let j = -n; j <= n; j++) { const g = m.get(`${cx + i},${cy + j}`); if (g) out.push(...g); } return out; };
}
const boxDist = (t, x, y) => Math.hypot(Math.max(0, t.x0 - x, x - t.x1), Math.max(0, t.y0 - y, y - t.y1));

/**
 * @param {object} S çizim alanı
 * @param {number[][]} boxes şema ve cetvel kutuları
 * @param {Set<string>} known öbür belgelerde geçen pano adlarının anahtarları
 * @returns {{circuits: Map, tags: object[], total, unassigned: {priz, aydinlatma}, only: string|null}|null}
 */
export function readPlan(S, boxes, known) {
  prepare(S);
  const outside = (x, y) => !boxes.some((b) => x > b[0] && x < b[2] && y > b[1] && y < b[3]);
  const loads = S.inserts.filter((x) => (x.cat === 'priz' || x.cat === 'aydinlatma') && outside(x.x, x.y));
  const circuits = new Map(), tags = [], names = new Map();
  const only = known.size === 1 ? [...known][0] : null; // projede tek pano varsa panosu yazılmayan devre onundur (olası)
  const name = (s) => { const k = boardKey(s); if (!names.has(k)) names.set(k, s); return k; };
  const at = (board, no, conf) => {
    const k = `${board}/${no}`;
    let c = circuits.get(k);
    if (!c) circuits.set(k, (c = { board, no, conf, syms: [], labels: [], ids: [] }));
    c.conf = weaker(c.conf, conf) === conf ? c.conf : conf; // en güvenilir kaynak
    return c;
  };

  // linye etiketleri: bilinen pano adı ya da yanında kablo / linye katmanı
  const labels = [], bare = [];
  for (const t of S.texts) {
    if (S.used.has(t) || t.d < 0 && t.s.length > 60) continue;
    const ref = t.s.includes('/') || t.s.includes(':') ? circuitRef(t.s) : null;
    if (ref?.board) {
      const k = boardKey(ref.board), sure = known.has(k), q = dissect(ref.rest || '');
      if (sure || (looksLikeBoard(ref.board) && (q.cable || /LINYE|CIRCUIT|KABLO/i.test(t.layer)))) { const c = { t, k: name(ref.board), no: ref.no, q, conf: sure ? CERTAIN : PROBABLE }; labels.push(c); continue; }
    }
    if (t.s.length <= 8 && circuitNo(t.s) && !dissect(t.s).breaker) bare.push(t);
  }
  for (const l of labels) {
    const c = at(l.k, l.no, l.conf);
    c.labels.push(l); c.ids.push(...l.t.ids);
    for (const f of ['cable', 'breaker', 'P', 'rcd', 'L', 'phase']) if (l.q[f]) (c[f] ??= []).push({ ...l.q[f], text: l.t.s.trim(), ids: l.t.ids, conf: weaker(l.q[f].conf, l.conf) });
  }

  // semboller
  const R = loads.map((x) => x.r).filter((r) => r > 0).sort((a, b) => a - b), rad = R[R.length >> 1] || 0;
  const near = rad ? textGrid([...labels.map((l) => l.t), ...bare], rad * 4) : null, byText = new Map(labels.map((l) => [l.t, l]));
  const un = { priz: 0, aydinlatma: 0 }, total = { priz: 0, aydinlatma: 0 }, orphans = [];
  for (const x of loads) {
    const kind = x.cat;
    let no = circuitNo(tag(x, NO_TAGS)), pano = tag(x, PANO_TAGS), conf = x.sure ? CERTAIN : PROBABLE;
    const both = circuitRef(tag(x, NO_TAGS));
    if (both?.no) { no = both.no; pano ||= both.board; }
    total[kind] += x.w;
    if (!no && near) { // yanındaki en yakın devre yazısı; iki ayrı yazı eşit yakınsa belirsiz
      const r = Math.max(x.r, rad) * 1.6;
      let c = near(x.x, x.y, r).map((t) => [boxDist(t, x.x, x.y), t]).filter(([d]) => d <= r).sort((a, b) => a[0] - b[0]);
      const pure = c.filter(([, t]) => !byText.get(t)?.q.cable); // sembolün kendi numarası, yanından geçen linye etiketinden önce gelir
      if (pure.length) c = pure;
      const key = (t) => { const l = byText.get(t); return l ? `${l.k}/${l.no}` : circuitNo(t.s); };
      if (c.length && !(c[1] && key(c[1][1]) !== key(c[0][1]) && c[1][0] - c[0][0] < r * 0.12)) { const l = byText.get(c[0][1]); no = l ? l.no : circuitNo(c[0][1].s); if (l) pano = l.t.s.split(/[/:]/)[0].trim(); conf = PROBABLE; }
    }
    if (!no) { un[kind] += x.w; orphans.push(x.id); continue; }
    let k = pano ? name(pano) : null;
    if (!k) { if (!only) { un[kind] += x.w; orphans.push(x.id); continue; } k = only; conf = PROBABLE; }
    const c = at(k, no, conf);
    c.syms.push(x); c.ids.push(x.id);
  }

  for (const c of circuits.values()) {
    for (const [f, kind] of [['nPriz', 'priz'], ['nLight', 'aydinlatma']]) {
      const s = c.syms.filter((x) => x.cat === kind), n = s.reduce((a, x) => a + x.w, 0);
      if (!c.syms.length) continue;
      const ids = uniq((n ? s : c.syms).map((x) => x.id)), sure = c.conf === CERTAIN && s.every((x) => x.sure);
      // sembollerin onda birinden çoğunun devresi okunamıyorsa adet karşılaştırılamaz
      c[f] = [un[kind] > total[kind] * 0.1 ? { v: null, text: String(n), ids, conf: UNREADABLE } : { v: n, text: String(n), ids, conf: sure && !un[kind] ? CERTAIN : PROBABLE }];
    }
    // sembollere yazılmış güçlerin toplamı: hepsi okunuyorsa
    const w = c.syms.map((x) => { const s = tag(x, POWER_TAGS); return s ? parsePower(s, { unit: 'W', bare: true })?.v : null; });
    if (w.length && w.some((v) => v != null)) {
      const all = w.every((v) => v != null) && c.syms.every((x) => x.sure), v = +w.reduce((a, x, i) => a + (x || 0) * c.syms[i].w, 0).toFixed(6);
      (c.P ??= []).push({ v: all ? v : null, text: `${v} kW`, ids: uniq(c.syms.map((x) => x.id)), conf: all ? (un.priz + un.aydinlatma ? PROBABLE : CERTAIN) : UNREADABLE, tol: 0.0005 });
    }
  }

  // pano etiketleri
  for (const x of S.inserts) if (x.cat === 'pano' && outside(x.x, x.y)) { const s = tag(x, PANO_TAGS); if (s) { name(s); tags.push({ k: boardKey(s), v: s, text: s, ids: [x.id], conf: CERTAIN }); } }
  for (const t of S.texts) {
    if (S.used.has(t) || t.s.length > 40 || !outside(t.x, t.y)) continue;
    const n = titleName(t.s), k = n && boardKey(n.name);
    if (k && known.has(k)) tags.push({ k, v: n.name, text: t.s, ids: t.ids, conf: n.conf });
  }
  return circuits.size || tags.length ? { circuits, tags, names, total, unassigned: un, orphans } : null;
}
