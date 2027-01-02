// Çapraz kontrol — karşılaştırma: belgelerden okunan değerler madde madde (pano, linye, alan) yan yana konur.
// Sonuç 'same' (aynı) | 'conflict' (çelişki) | 'unknown' (karşılaştırılamadı, nedeniyle). Yazı üretmez (cümleler: index.js). Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { fold, boardKey, boardCode, looksLikeBoard, weaker, CERTAIN, PROBABLE, UNREADABLE } from './values.js';
import { kindFromText } from '../loadwords.js';

const uniq = (a) => [...new Set(a)];
/** Önem: 1 güvenlik (koruma, kesit, KAK, eksik devre), 2 hesap ve yapı, 3 metraj ve bilgi */
export const SEVERITY = { main: 1, In: 1, section: 1, rcd: 1, circuit: 1, board: 1, no: 2, name: 2, parent: 2, curve: 2, phase: 2, P: 2, sum: 2, demand: 2, mainRcd: 1, type: 3, nPriz: 3, nLight: 3, L: 3 };
const ORDER = Object.keys(SEVERITY);

// ------------------------------------------------------------------ değer karşılaştırma kuralları: 'eq' | 'ne' | 'na'

const EPS = 1e-9;
/** Yuvarlama payı: ondalık yazılan sayıda son basamağın yarısı; tam sayıda ayrıca değerin %3'ünü aşamaz (2 kW, 1,8 kW'ın yuvarlanmışı sayılmaz) */
const powerTol = (q) => { const t = q.tol ?? 0; return t >= 0.5 - EPS ? Math.min(t, Math.max(0.005, 0.03 * Math.abs(q.v))) : t; };
/** Aynı işi gören standart karşılıklar (VDE ↔ TS): çelişki de aynı da denmez */
const TYPE_CLASS = [/^(?:NYY|YVV|E?1VV|U1VV|YE3SV)/, /^(?:NYM|YVMV|NVV|H05VV)/, /^(?:NYA|H07V|H05V(?!V))/, /^(?:N2XY|YXV)/, /^(?:NAYY|YAVV)/, /^(?:NA2XY|YAXV)/, /^(?:N2XH|NHX|YXZ|FG)/];
const typeClass = (c) => TYPE_CLASS.findIndex((re) => re.test(c));
const codeOf = (x) => boardKey(boardCode(x.text)?.code || x.v);
const RULES = {
  P: (a, b) => (Math.abs(a.v - b.v) <= Math.max(powerTol(a), powerTol(b)) + EPS ? 'eq' : 'ne'),
  L: (a, b) => (Math.abs(a.v - b.v) <= Math.min(0.5, Math.max(a.tol ?? 0, b.tol ?? 0)) + EPS ? 'eq' : 'ne'),
  In: (a, b) => (a.v === b.v ? 'eq' : a.frame || b.frame ? 'na' : 'ne'), // "40/25 A": öteki belge gövdeyi yazmış olabilir
  text: (a, b) => (a.v === b.v ? 'eq' : 'ne'),
  name: (a, b) => (a.v === b.v ? 'eq' : codeOf(a) === codeOf(b) && [a, b].some((x) => codeOf(x) === x.v) ? 'na' : 'ne'), // "A BLOK DP-1" ile "DP-1": biri ötekinin kısası
  rcd: ({ v: a, text: s }, { v: b, text: q }) => (a.idn === 0 && b.idn === 0 && !s && !q ? 'na' : a.idn == null || b.idn == null ? (a.idn === 0 || b.idn === 0 ? 'ne' : 'na') : a.idn !== b.idn ? 'ne' : a.type && b.type && a.type !== b.type ? 'ne' : 'eq'),
  phase: ({ v: a }, { v: b }) => (a.n !== b.n ? 'ne' : a.ph && b.ph && a.ph !== b.ph ? 'ne' : a.n === 3 || (a.ph && b.ph) ? 'eq' : 'na'),
  section: ({ v: a }, { v: b }) => {
    if (a.raw || b.raw) return a.raw && b.raw ? (a.raw === b.raw ? 'eq' : 'ne') : 'na';
    if (a.S !== b.S || (a.cores && b.cores && a.cores !== b.cores) || (a.n && b.n && a.n !== b.n)) return 'ne';
    if (a.cores && b.cores && a.red.join() !== b.red.join()) return 'ne';
    return 'eq';
  },
  type: ({ v: a }, { v: b }) => (a.some((x) => b.includes(x)) ? 'eq' : a.some((x) => typeClass(x) >= 0 && b.some((y) => typeClass(y) === typeClass(x))) ? 'na' : 'ne'),
};
const RULE = { P: 'P', sum: 'P', demand: 'P', L: 'L', In: 'In', main: 'In', curve: 'text', no: 'text', name: 'name', parent: 'text', board: 'text', circuit: 'text', nPriz: 'In', nLight: 'In', rcd: 'rcd', mainRcd: 'rcd', phase: 'phase', section: 'section', type: 'type' };

/** Satırdaki değerin bir alana karşılık gelen kısmı */
const PART = {
  In: (r) => part(r.breaker, (v) => v.In), curve: (r) => part(r.breaker, (v) => (v.mccb ? null : v.curve), true),
  section: (r) => part(r.cable, (v) => v), type: (r) => part(r.cable, (v) => (v.codes?.length ? v.codes : null), true),
  P: (r) => r.P, L: (r) => r.L, rcd: (r) => r.rcd, phase: (r) => r.phase, nPriz: (r) => r.nPriz, nLight: (r) => r.nLight,
};
function part(x, fn, optional = false) {
  if (!x) return undefined;
  if (Array.isArray(x)) return x.map((q) => part(q, fn, optional)).filter(Boolean);
  if (x.v == null) return optional ? undefined : x;
  const v = fn(x.v);
  return v == null ? undefined : { ...x, v };
}
const CIRCUIT_FIELDS = ['In', 'section', 'rcd', 'phase', 'P', 'curve', 'type', 'nPriz', 'nLight', 'L'];

/** Bir maddenin gözlemleri → sonuç */
function judge(item) {
  const obs = item.values, ok = obs.filter((o) => o.v != null && o.conf !== UNREADABLE), rule = RULES[RULE[item.field]];
  item.severity = SEVERITY[item.field];
  if (ok.length < 2) return Object.assign(item, { outcome: 'unknown', reason: obs.find((o) => o.why)?.why || (obs.length > 1 ? 'unreadable' : 'single') });
  let eq = 0; const ne = [];
  for (let i = 0; i < ok.length; i++) for (let j = i + 1; j < ok.length; j++) { const r = rule(ok[i], ok[j]); if (r === 'eq') eq++; else if (r === 'ne') ne.push([ok[i], ok[j]]); }
  if (!ne.length) return Object.assign(item, eq ? { outcome: 'same' } : { outcome: 'unknown', reason: 'notation' });
  // aynı değeri söyleyenler: en kalabalık öbek tek başına en büyükse ötekiler farklı olandır
  const groups = [];
  for (const o of ok) { const g = groups.find((q) => q.every((x) => rule(x, o) !== 'ne')); if (g) g.push(o); else groups.push([o]); }
  groups.sort((a, b) => b.length - a.length);
  if (groups[0].length > groups[1].length) for (const g of groups.slice(1)) for (const o of g) o.odd = true;
  const conf = ne.reduce((a, [x, y]) => { const c = weaker(x.conf, y.conf); return a === CERTAIN ? a : c; }, PROBABLE);
  return Object.assign(item, { outcome: 'conflict', conf });
}

// ------------------------------------------------------------------ belgeler → panolar

const rowsOf = (D) => D.rows || [];
/** Numara dizisinde boşluk var: arada okunamayan bir satır olabilir, toplam satırlarla sınanamaz */
export const numberGap = (rows) => { const n = [...new Set(rows.map((r) => +(/(\d+)$/.exec(String(r.no?.v ?? ''))?.[1] ?? NaN)).filter((v) => v > 0))]; return n.length > 1 && Math.max(...n) - Math.min(...n) + 1 > n.length; };
/** Başlığı devam parçası olduğunu söyleyen cetvel: toplamı yalnız kendi satırlarının değildir */
const PART_TITLE = /DEVAMI?(?![A-Z])|(?<![A-Z])(?:CONT(?:INUED|D)?|FORTS|FORTSETZUNG|SUITE|SEGUE|CONTINUACION|CONTINUACAO)(?![A-Z])/;
const first = (x) => (Array.isArray(x) ? x[0] : x);
/** İki belgenin aynı panoyu anlatma derecesi: karşılaştırılabilen değerlerin eşit olan payı {n, k, s} */
function similarity(A, B) {
  let n = 0, k = 0;
  const cmp = (f, x, y) => { x = first(x); y = first(y); if (x?.v == null || y?.v == null || x.conf === UNREADABLE || y.conf === UNREADABLE) return; const r = RULES[RULE[f]](x, y); if (r === 'na') return; n++; if (r === 'eq') k++; };
  for (const r of rowsOf(A)) {
    if (!r.no?.v) continue;
    const q = rowsOf(B).find((x) => x.no?.v === r.no.v);
    n++; if (!q) continue;
    k++;
    for (const f of ['In', 'section', 'P', 'phase', 'L']) cmp(f, PART[f](r), PART[f](q));
  }
  for (const [f, g] of [['sum', 'sumP'], ['demand', 'demand'], ['L', 'feedL']]) cmp(f, A[g], B[g]);
  cmp('main', part(A.main, (v) => v.In), part(B.main, (v) => v.In)); cmp('section', A.feedCable, B.feedCable);
  return { n, k, s: n ? k / n : 0 };
}
/** Satır benzerliği (numarası farklı yazılmış linye) */
function rowSimilarity(a, b) {
  let n = 0, k = 0;
  for (const f of ['In', 'section', 'P', 'phase', 'L', 'rcd']) { const x = first(PART[f](a)), y = first(PART[f](b)); if (x?.v == null || y?.v == null) continue; const r = RULES[RULE[f]](x, y); if (r === 'na') continue; n++; if (r === 'eq') k++; }
  if (a.desc?.v && b.desc?.v) { // şemada kısaltılmış açıklama ("Bulaşık mak") uzun yazılışın başıdır
    const [p, q] = [fold(a.desc.v).trim(), fold(b.desc.v).trim()].sort((x, y) => x.length - y.length);
    n += 2; if (p === q || (p.length >= 5 && q.startsWith(p.replace(/\.+$/, '')))) k += 2;
  }
  return n >= 3 ? k / n : 0;
}

const PREFIXED = /^([A-Z]{1,3})(\d+[A-Z]?)$/;
/** "L-1, L-2 …" yazan belge ile "1, 2 …" yazan belge aynı numaraları söyler: bütün panoda ortak olan ön ek, öteki belgede hiç yoksa atılır */
function alignNumbers(list) {
  const info = list.map((D) => {
    const no = rowsOf(D).filter((r) => r.no?.v), m = no.map((r) => PREFIXED.exec(r.no.v)), p = m.find(Boolean)?.[1];
    return { D, no, p, one: !!p && m.every((x, i) => (x ? x[1] === p : /^\d/.test(no[i].no.v))) && m.filter(Boolean).length >= Math.max(2, no.length * 0.8), bare: no.length > 0 && !p };
  });
  if (!info.some((x) => x.bare)) return;
  for (const x of info) if (x.one) for (const r of x.no) { const m = PREFIXED.exec(r.no.v); if (m) r.no = { ...r.no, v: m[2] }; }
}

const FEED_WORDS = /(?:BESLEME(?:SI)?|FEEDER|PANOSU|PANOSUNA|PANO|PANEL|BOARD|KOLON(?:\s*HATTI)?|HATTI|SUPPLY|LINYESI|ALIMENTATION)/g;

/**
 * @param {object[]} docs okunan belgeler: {kind, name, rows, …}; plan da pano başına bir belgedir (kind 'plan')
 * @param {{tags?: object[], planUnread?: boolean}} o tags: plandaki pano etiketleri
 * @returns {{items: object[], boards: string[]}}
 */
export function compareDocs(docs, { tags = [] } = {}) {
  const items = [], groups = new Map();
  const add = (it) => { items.push(judge(it)); return items[items.length - 1]; };
  const obs = (D, x, extra) => (Array.isArray(x) ? x : x ? [x] : []).map((q) => ({ source: D.kind, v: q.v, text: q.text, ids: q.ids || [], conf: q.conf, ...(q.tol != null ? { tol: q.tol } : {}), ...(q.frame ? { frame: q.frame } : {}), ...(q.why ? { why: q.why } : {}), ...extra }));
  const put = (k, name, D) => { const g = groups.get(k) || { key: k, name, docs: [] }; g.docs.push(D); groups.set(k, g); return g; };

  // 1. adı okunan belgeler panosuna; adı okunamayan belge ancak tek karşılığı varsa bağlanır (olası)
  const unnamed = [];
  for (const D of docs) if (D.name?.v) put(boardKey(D.name.v), D.name.v, D); else unnamed.push(D);
  for (const g of groups.values()) alignNumbers(g.docs);
  // 1a. aynı türden iki belge aynı adı taşıyor ama içerikleri büsbütün ayrı: biri başka panonundur ya da adı yanlış okunmuştur → çelişki değil, belirsiz
  for (const g of groups.values()) {
    const fit = (D) => Math.max(0, ...g.docs.filter((x) => x.kind !== D.kind).map((x) => similarity(D, x).s));
    for (let i = 0; i < g.docs.length; i++) for (let j = i + 1; j < g.docs.length; j++) {
      const A = g.docs[i], B = g.docs[j], q = A.kind === B.kind && A.kind !== 'plan' ? similarity(A, B) : null;
      if (!q || q.n < 8 || q.s >= 0.5) continue;
      const out = A.name.conf !== B.name.conf ? (A.name.conf === CERTAIN ? j : i) : fit(A) < fit(B) ? i : j, [D] = g.docs.splice(out, 1);
      items.push({ field: 'name', board: g.name, circuit: null, outcome: 'unknown', reason: 'twins', severity: SEVERITY.name, values: obs(D, D.name) });
      j = i; if (out === i) { i--; break; }
    }
  }
  const kindsOf = (g) => new Set(g.docs.map((d) => d.kind));
  for (const D of unnamed) {
    const alone = unnamed.filter((x) => x.kind === D.kind).length === 1;
    let to = null;
    if (groups.size === 1 && alone && !kindsOf([...groups.values()][0]).has(D.kind)) to = [...groups.values()][0];
    else {
      const c = [...groups.values()].filter((g) => !kindsOf(g).has(D.kind)).map((g) => [Math.max(...g.docs.map((x) => { const q = similarity(D, x); return q.n >= 3 ? q.s : 0; })), g]).filter(([s]) => s >= 0.8).sort((a, b) => b[0] - a[0]);
      if (c.length && !(c[1] && c[1][0] >= c[0][0] - 0.05)) to = c[0][1];
    }
    D.nameGuess = true;
    if (to) to.docs.push(D);
    else if (!groups.size && unnamed.every((x) => unnamed.filter((y) => y.kind === x.kind).length === 1)) { unnamed.forEach((x) => { x.nameGuess = true; put('?', '', x); }); break; } else items.push({ field: 'name', board: '', circuit: null, outcome: 'unknown', reason: 'noname', severity: SEVERITY.name, values: [{ source: D.kind, v: null, text: '', ids: D.ids || [], conf: UNREADABLE }] });
  }

  // 1b. "A BLOK DP-1" ile "DP-1": kodu aynı, birinde fazladan sözcük var; o kod başka panoda geçmiyorsa aynı panodur (içerik karşı çıkmıyorsa)
  const codeKey = (g) => boardKey(boardCode(g.name)?.code || g.name);
  for (const g of [...groups.values()]) {
    const ck = codeKey(g), to = groups.get(ck);
    if (ck === g.key || !to || [...groups.values()].filter((q) => codeKey(q) === ck).length !== 2 || g.docs.some((d) => kindsOf(to).has(d.kind))) continue;
    if (g.docs.some((d) => to.docs.some((x) => { const q = similarity(d, x); return q.n >= 3 && q.s < 0.5; }))) continue;
    to.docs.push(...g.docs); to.alias = uniq([...(to.alias || []), g.key]);
    groups.delete(g.key);
  }

  // 2. adı bir belgede farklı yazılmış pano: tek belgede geçen ad ↔ o belge türü eksik olan, içeriği aynı pano
  for (const g of [...groups.values()]) {
    if (g.docs.length !== 1 || !groups.has(g.key) || groups.size < 2) continue;
    const D = g.docs[0], c = [];
    for (const q of groups.values()) {
      if (q === g || kindsOf(q).has(D.kind)) continue;
      const best = q.docs.map((x) => similarity(D, x)).filter((x) => x.n >= 3).sort((a, b) => b.s - a.s)[0];
      if (best?.s >= 0.8) c.push([best.s, q]);
    }
    c.sort((a, b) => b[0] - a[0]);
    if (!c.length || (c[1] && c[1][0] >= c[0][0] - 0.05)) continue; // karşılığı yok ya da birbirinin eşi panolar: karar verilmez
    const q = c[0][1];
    if (q.docs.length === 1 && docs.indexOf(q.docs[0]) > docs.indexOf(D)) { q.alias = [...(q.alias || []), g.key]; }
    add({ field: 'name', board: q.name, circuit: null, values: [...q.docs.filter((x) => x.name?.v).flatMap((x) => obs(x, { ...x.name, v: boardKey(x.name.v) })), ...obs(D, { ...D.name, v: g.key })] });
    q.docs.push(D); q.alias = uniq([...(q.alias || []), g.key]);
    groups.delete(g.key);
  }
  const aliasOf = (k) => { if (groups.has(k)) return k; for (const g of groups.values()) if (g.alias?.includes(k)) return g.key; return k; };
  // plandaki pano etiketi: tanınmayan tek etiket ↔ planda etiketi olmayan tek pano
  const tagKeys = new Map();
  for (const x of tags) { const k = aliasOf(x.k); if (!tagKeys.has(k)) tagKeys.set(k, []); tagKeys.get(k).push(x); }
  const strange = [...tagKeys.keys()].filter((k) => !groups.has(k)), bare = [...groups.values()].filter((g) => !tagKeys.has(g.key));
  if (strange.length === 1 && bare.length === 1 && bare[0].docs.some((d) => d.kind !== 'plan')) {
    const g = bare[0];
    add({ field: 'name', board: g.name, circuit: null, values: [...g.docs.filter((x) => x.name?.v).flatMap((x) => obs(x, { ...x.name, v: g.key })), ...tagKeys.get(strange[0]).flatMap((x) => obs({ kind: 'plan' }, { ...x, v: strange[0], conf: weaker(x.conf, PROBABLE) }))] });
  } else for (const k of strange) items.push({ field: 'board', board: tagKeys.get(k)[0].v, circuit: null, outcome: 'unknown', reason: 'single', severity: SEVERITY.board, values: tagKeys.get(k).map((x) => obs({ kind: 'plan' }, x)[0]) });
  for (const g of groups.values()) {
    const named = g.docs.filter((x) => x.name?.v && x.kind !== 'plan'), tg = tagKeys.get(g.key) || [];
    if (named.length + tg.length > 1 && !items.some((x) => x.field === 'name' && x.board === g.name)) add({ field: 'name', board: g.name, circuit: null, values: [...named.flatMap((x) => obs(x, { ...x.name, v: named.length > 1 && !g.alias ? boardKey(x.name.v) : g.key })), ...tg.slice(0, 1).flatMap((x) => obs({ kind: 'plan' }, { ...x, v: g.key }))] });
  }

  // 2b. öteki panoların hem cetveli hem şeması varken bu panonun biri yok: çelişki değil (başka paftada olabilir) ama söylenir
  for (const [kind, need] of [['schedule', 'diagram'], ['diagram', 'schedule']]) {
    if (![...groups.values()].some((g) => kindsOf(g).has(kind) && kindsOf(g).has(need))) continue;
    for (const g of groups.values()) if (g.key !== '?' && kindsOf(g).has(kind) && !kindsOf(g).has(need)) items.push({ field: 'board', board: g.name, circuit: null, outcome: 'unknown', reason: 'absent', severity: SEVERITY.board, values: g.docs.filter((d) => d.kind === kind && d.name?.v).flatMap((d) => obs(d, { ...d.name, v: g.key })) });
  }

  // 3. tali pano çıkışı olan satırlar: "→TP-1", "TP-1 besleme", "TP-1 PANOSU"
  for (const g of groups.values()) for (const D of g.docs) for (const r of rowsOf(D)) {
    const named = (s) => { const q = fold(s).replace(/^\s*(?:→|->)\s*/, '').replace(FEED_WORDS, ' ').replace(/\s+/g, ' ').trim(); if (!q) return null; const k = aliasOf(boardKey(q)); return k !== g.key && (groups.has(k) || (r.feed && looksLikeBoard(q))) ? k : null; };
    r.child = (r.feed?.v && named(r.feed.v)) || (r.desc?.v && named(r.desc.v)) || null;
    if (r.feed?.v && !r.child) r.child = aliasOf(boardKey(r.feed.v)) === g.key ? null : aliasOf(boardKey(r.feed.v));
  }

  // 4. panonun kendi değerleri
  const riser = docs.filter((d) => d.kind === 'riser');
  for (const g of groups.values()) {
    const board = g.name, B = (field, values, extra) => { if (values.length) add({ field, board, circuit: null, values, ...extra }); };
    const each = (fn) => g.docs.flatMap((D) => fn(D));
    const feeds = [...groups.values()].filter((q) => q !== g).flatMap((q) => q.docs.flatMap((D) => rowsOf(D).filter((r) => r.child === g.key).map((r) => ({ D, r, q }))));
    if (riser.length && riser.length + 0 >= 2 && !g.docs.some((d) => d.kind === 'riser') && g.key !== '?') {
      const o = g.docs.filter((d) => d.kind !== 'plan' && d.name?.v);
      if (o.length) items.push({ field: 'board', board, circuit: null, outcome: 'conflict', conf: weaker(PROBABLE, first(o).name.conf), severity: SEVERITY.board, values: [...o.flatMap((x) => obs(x, { ...x.name, v: g.key })), { source: 'riser', v: null, missing: true, text: '', ids: [], conf: PROBABLE }] });
    }
    B('main', each((D) => obs(D, part(D.main, (v) => v.In))));
    // "ana KAK yok" yalnız öteki belgede ana KAK yazıyorsa maddedir; o değer projede linye KAK'ıysa yazı grup KAK'ı olabilir, karar verilmez
    const mr = each((D) => obs(D, D.mainRcd)), grup = new Set(each((D) => rowsOf(D).filter((r) => D.kind === 'project').map((r) => r.rcd?.v?.idn)));
    B('mainRcd', mr.filter((o) => o.v?.idn !== 0 || mr.some((x) => x.v?.idn > 0 && !grup.has(x.v.idn))));
    const cables = [...each((D) => obs(D, part(D.feedCable, (v) => v))), ...feeds.flatMap(({ D, r, q }) => obs(D, part(r.cable, (v) => v), { at: q.name }))];
    B('section', cables, { feeder: true });
    B('type', [...each((D) => obs(D, part(D.feedCable, (v) => (v.codes?.length ? v.codes : null), true))), ...feeds.flatMap(({ D, r, q }) => obs(D, PART.type(r), { at: q.name }))], { feeder: true });
    B('L', [...each((D) => obs(D, D.feedL)), ...feeds.flatMap(({ D, r, q }) => obs(D, r.L, { at: q.name }))], { feeder: true });
    B('parent', [...each((D) => obs(D, D.parent && { ...D.parent, v: aliasOf(boardKey(D.parent.v)), shown: D.parent.v }, { shown: D.parent?.v })), ...feeds.map(({ D, r, q }) => ({ source: D.kind, v: q.key, shown: q.name, text: (r.feed || r.desc).text, ids: (r.feed || r.desc).ids, conf: weaker((r.feed || r.desc).conf, CERTAIN), at: q.name }))]);
    B('demand', each((D) => obs(D, D.demand)));
    circuits(g, board);
    sums(g, board);
  }
  return { items, boards: [...groups.values()].map((g) => g.name) };

  // ---------------------------------------------------------------- linyeler

  function circuits(g, board) {
    const D = g.docs.filter((d) => rowsOf(d).length), kinds = uniq(D.map((d) => d.kind));
    if (!D.length) return;
    const main = D.filter((d) => d.kind !== 'plan');
    const keyOf = (r) => (r.child ? `→${r.child}` : r.no?.v || null);
    const T = new Map(); // tür → Map(anahtar → [{D, r}])
    const listOf = (kind) => { const m = new Map(); for (const d of D) if (d.kind === kind) for (const r of rowsOf(d)) { const k = keyOf(r); if (k) { if (!m.has(k)) m.set(k, []); m.get(k).push({ D: d, r }); } } return m; };
    for (const k of kinds) T.set(k, listOf(k));
    renumber(T, board);
    const holes = new Set(D.filter((d) => d.badRows || (d.kind === 'plan' ? d.partial : rowsOf(d).some((r) => !keyOf(r)))).map((d) => d.kind));
    const keys = uniq([...T.values()].flatMap((m) => [...m.keys()]));
    // bir belgede linyelerin önemli bölümü yoksa belge büyük olasılıkla bütünüyle okunmamıştır: "eksik linye" denmez
    const partial = new Set(kinds.filter((s) => { if (s === 'plan' || s === 'project') return false; const n = keys.filter((k) => !T.get(s).has(k)).length; return n >= 3 && n >= keys.length * 0.3; }));
    for (const k of keys) {
      const all = kinds.flatMap((s) => T.get(s).get(k) || []), child = k.startsWith('→') ? groups.get(k.slice(1))?.name || k.slice(1) : null;
      const where = { board, circuit: child ? null : k, ...(child ? { child } : {}) }, desc = all.map((x) => x.r.desc?.v).find(Boolean) || '';
      const spare = all.some((x) => x.r.spare), sure = all.filter((x) => (x.r.no || x.r.feed || x.r.desc)?.conf !== PROBABLE || x.D.kind !== 'plan');
      const load = all.some((x) => x.D.kind !== 'plan' && (x.r.nPriz || x.r.nLight)) || ['priz', 'aydinlatma'].includes(kindFromText(desc));
      // varlık: bu türü çizilmiş her belgede satır beklenir; planda yalnız priz ve aydınlatma linyesi
      const want = kinds.filter((s) => T.get(s).has(k) || (s !== 'plan' ? main.length : load && !child && !holes.has('plan')));
      const miss = want.filter((s) => !T.get(s).has(k));
      const seen = kinds.filter((s) => T.get(s).has(k)).flatMap((s) => { const x = T.get(s).get(k)[0]; return obs(x.D, x.r.no || x.r.feed || x.r.desc || { v: k, text: k, conf: PROBABLE }).map((o) => ({ ...o, v: k })); });
      if (want.length > 1) {
        const gone = miss.map((s) => ({ source: s, v: null, missing: true, text: '', ids: [], conf: PROBABLE }));
        const it = { field: 'circuit', ...where, severity: SEVERITY.circuit, values: [...seen, ...gone] };
        if (!miss.length) items.push({ ...it, outcome: 'same' });
        else if (spare) items.push({ ...it, outcome: 'unknown', reason: 'spare' });
        else if (miss.some((s) => holes.has(s))) items.push({ ...it, outcome: 'unknown', reason: 'unreadable' });
        else if (miss.some((s) => partial.has(s))) items.push({ ...it, outcome: 'unknown', reason: 'partial' });
        else if (!sure.length) items.push({ ...it, outcome: 'unknown', reason: 'weak' });
        else items.push({ ...it, outcome: 'conflict', conf: seen.some((o) => o.conf === CERTAIN) ? CERTAIN : PROBABLE });
      }
      const twice = kinds.filter((s) => { const x = T.get(s).get(k) || []; return s !== 'plan' && x.some((a, i) => x.some((b, j) => j > i && a.D === b.D)); });
      if (twice.length) { items.push({ field: 'circuit', ...where, outcome: 'unknown', reason: 'duplicate', severity: SEVERITY.circuit, values: twice.flatMap((s) => T.get(s).get(k).flatMap((x) => obs(x.D, x.r.no || x.r.feed || x.r.desc).map((o) => ({ ...o, v: k })))) }); continue; }
      const mainIdn = new Set(g.docs.map((d) => d.mainRcd?.v?.idn).filter(Boolean));
      for (const f of CIRCUIT_FIELDS) {
        if (child && ['section', 'type', 'L', 'nPriz', 'nLight'].includes(f)) continue; // besleme kablosu tali panonun kendi maddesidir
        if (spare && f === 'P') continue;
        let v = all.flatMap(({ D: d, r }) => (d.kind === 'plan' && f === 'L' ? [] : obs(d, PART[f](r))));
        if (f === 'rcd' && v.some((o) => o.v?.idn === 0) && v.some((o) => mainIdn.has(o.v?.idn))) v = v.map((o) => (o.v?.idn === 0 && o.conf === PROBABLE ? { ...o, v: null, conf: UNREADABLE } : o)); // ana KAK mı, linye KAK'ı mı belli değil
        if ((f === 'nPriz' || f === 'nLight') && !v.some((o) => o.v)) v = v.filter((o) => o.v == null && o.text !== '0' && o.source !== 'plan');
        if ((f === 'nPriz' || f === 'nLight') && v.length === 1 && v[0].v === 0) continue;
        if (v.length) add({ field: f, ...where, values: v });
      }
    }
    systematic(board);
    shifted(board, D);
  }

  /** Öteki alanlar tutarken bir alan linyelerin neredeyse hepsinde farklıysa o sütun başka bir şeyi gösteriyordur (talep gücü, gövde akımı…) */
  function systematic(board) {
    const own = items.filter((x) => x.board === board && x.circuit && CIRCUIT_FIELDS.includes(x.field) && (x.outcome === 'same' || x.outcome === 'conflict')), bad = new Set();
    const share = (l) => l.filter((x) => x.outcome === 'conflict').length / (l.length || 1);
    for (const f of CIRCUIT_FIELDS) { const l = own.filter((x) => x.field === f); if (l.length >= 5 && share(l) >= 0.8) bad.add(f); }
    const rest = own.filter((x) => !bad.has(x.field));
    if (!bad.size || rest.length < 5 || share(rest) > 0.25) return; // her şey farklıysa belgeler gerçekten ayrıdır
    for (const x of own) if (bad.has(x.field) && x.outcome === 'conflict') { x.outcome = 'unknown'; x.reason = 'systematic'; }
  }

  /** Çelişen değerler öteki belgede hep aynı yöndeki komşu linyede duruyorsa dizi kaymıştır: numara bir belgede kaymış ya da yazılar yanlış çıkışla eşleşmiştir; hangisi olduğu okumadan anlaşılmaz */
  function shifted(board, D) {
    const own = items.filter((x) => x.board === board && x.circuit && CIRCUIT_FIELDS.includes(x.field) && RULES[RULE[x.field]] && (x.outcome === 'same' || x.outcome === 'conflict'));
    const by = new Map(own.map((x) => [`${x.field}|${x.circuit}`, x])), orders = D.map((d) => rowsOf(d).map((r) => r.no?.v || null));
    const moved = (x, order, s) => {
      const i = order.indexOf(x.circuit), y = i < 0 ? null : by.get(`${x.field}|${order[i + s]}`);
      return !!y && x.values.some((a) => y.values.some((b) => a.source !== b.source && a.v != null && b.v != null && RULES[RULE[x.field]](a, b) === 'eq' && x.values.some((c) => c.source === b.source && c.v != null && RULES[RULE[x.field]](a, c) === 'ne')));
    };
    const weighList = (list) => {
      if (uniq(list.map((x) => x.circuit)).length < 3) return;
      for (const order of orders) for (const s of [1, -1, 2, -2]) {
        const hit = list.filter((x) => moved(x, order, s));
        if (uniq(hit.map((x) => x.circuit)).length >= 3 && hit.length >= list.length * 0.75) { for (const x of list) { x.outcome = 'unknown'; x.reason = 'shifted'; } return; }
      }
    };
    const bad = (f) => own.filter((x) => x.outcome === 'conflict' && (!f || x.field === f));
    weighList(bad());
    for (const f of CIRCUIT_FIELDS) weighList(bad(f));
  }

  /** Bir belgede numarası farklı yazılmış linye: o belgede eksik olan numara ↔ yalnız o belgede olan (ya da iki kez geçen) aynı içerikli satır */
  function renumber(T, board) {
    if (T.size < 2) return;
    for (const [kind, m] of T) {
      if (kind === 'plan') continue;
      const others = [...T].filter(([k]) => k !== kind && k !== 'plan').map(([, q]) => q);
      if (!others.length) continue;
      const missing = uniq(others.flatMap((q) => [...q.keys()])).filter((k) => !k.startsWith('→') && !m.has(k) && others.every((q) => q.has(k)));
      for (const k of missing) {
        const ref = others.map((q) => q.get(k)[0].r), c = [];
        for (const [e, list] of m) if (!e.startsWith('→') && (!others.some((q) => q.has(e)) || list.length > 1)) for (const x of list) { const s = Math.max(...ref.map((r) => rowSimilarity(r, x.r))); if (s >= 0.85) c.push([s, e, x]); }
        c.sort((a, b) => b[0] - a[0]);
        if (!c.length || (c[1] && c[1][0] >= c[0][0] - 0.02)) continue;
        const [, e, x] = c[0];
        m.set(e, m.get(e).filter((y) => y !== x)); if (!m.get(e).length) m.delete(e);
        m.set(k, [x]);
        add({ field: 'no', board, circuit: k, values: [...others.flatMap((q) => { const y = q.get(k)[0]; return obs(y.D, y.r.no); }), ...obs(x.D, x.r.no)] });
        x.r.no = { ...x.r.no, v: k };
      }
    }
  }

  // ---------------------------------------------------------------- toplam güç

  function sums(g, board) {
    const v = g.docs.flatMap((D) => obs(D, D.sumP));
    if (!v.length) return;
    const it = judge({ field: 'sum', board, circuit: null, values: v });
    const why = (D) => items.some((x) => x.field === 'P' && x.board === board && x.outcome === 'conflict' && x.values.some((o) => o.source === D.kind)) || items.some((x) => x.field === 'circuit' && x.board === board && x.outcome === 'conflict');
    let own = 0, open = null;
    for (const D of g.docs) {
      if (D.kind === 'project' || !(D.sumP?.v > 0) || D.sumP.conf === UNREADABLE || !rowsOf(D).length) continue;
      const rows = rowsOf(D).filter((r) => !r.spare), read = !D.badRows && !PART_TITLE.test(fold(D.name?.text || '')) && !numberGap(rowsOf(D)) && rows.every((r) => r.P?.v != null && r.P.conf !== UNREADABLE);
      if (!read) { open = 'unreadable'; continue; }
      const total = rows.reduce((a, r) => a + r.P.v, 0), tol = rows.reduce((a, r) => a + Math.min(powerTol(r.P), 0.05), 0) + powerTol(D.sumP);
      // motor satırında toplama şebekeden çekilen güç girebilir (verim): akım ve cos φ yazıyorsa ondan bulunur
      const pel = rows.map((r) => (r.child || r.feed ? (r.P ? [r.P.v, powerTol(r.P)] : null) : r.I?.v > 0 && r.cos?.v > 0 && r.phase?.v ? (r.phase.v.n === 3 ? [Math.sqrt(3) * 0.4 * r.I.v * r.cos.v, Math.sqrt(3) * 0.4 * (r.I.tol * r.cos.v + r.cos.tol * r.I.v)] : [0.23 * r.I.v * r.cos.v, 0.23 * (r.I.tol * r.cos.v + r.cos.tol * r.I.v)]) : null));
      const el = pel.every(Boolean) ? pel.reduce((a, x) => a + x[0], 0) : null, elTol = el == null ? 0 : pel.reduce((a, x) => a + x[1], 0) + powerTol(D.sumP);
      if (Math.abs(total - D.sumP.v) <= tol + EPS || (el != null && Math.abs(el - D.sumP.v) <= elTol + EPS)) { own++; continue; }
      if (el == null && D.sumP.v > total && D.sumP.v < total * 1.35 && rows.some((r) => r.phase?.v?.n === 3 || kindFromText(r.desc?.v || '') === 'motor')) { open = 'notation'; continue; } // motor verimi eklenmiş olabilir
      if (why(D)) { open = 'explained'; continue; } // fark zaten bildirilen güç çelişkisinden geliyor
      if (it.outcome === 'conflict') continue;
      it.values.push({ source: D.kind, v: +total.toFixed(3), text: '', computed: true, ids: uniq(rows.flatMap((r) => r.P.ids)), conf: D.sumP.conf, tol });
      const { outcome } = it;
      Object.assign(it, { outcome: 'conflict', conf: rows.every((r) => r.P.conf === CERTAIN) ? D.sumP.conf : PROBABLE, reason: undefined, own: outcome !== 'conflict' });
    }
    if (it.outcome === 'unknown' && own) { it.outcome = 'same'; delete it.reason; it.rows = true; } else if (it.outcome === 'unknown' && open) it.reason = open;
    items.push(it);
  }
}

/** Önem sırası: önem, güven, pano, linye, alan */
export function rank(items) {
  const n = (s) => { const m = /\d+/.exec(s || ''); return m ? +m[0] : 0; };
  return [...items].sort((a, b) => a.severity - b.severity || (a.conf === CERTAIN ? 0 : 1) - (b.conf === CERTAIN ? 0 : 1) || (a.board < b.board ? -1 : a.board > b.board ? 1 : 0) || n(a.circuit) - n(b.circuit) || ORDER.indexOf(a.field) - ORDER.indexOf(b.field));
}
