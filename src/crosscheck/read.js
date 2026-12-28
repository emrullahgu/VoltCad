// Çapraz kontrol — düz listelerden belgelerin okunması ve karşılaştırılması. Metin üretmez (çeviri yok): işçide de çalışır (worker.js).
// Elle gösterilen alanlar (pencere): alanın içi yalnız seçilen okuyucuyla okunur, kendiliğinden okumaya girmez. Saf mantık, DOM yok.
// Belge: docs/arastirma/2026-12-28-capraz-kontrol.md
import { readSchedules } from './schedule.js';
import { readDiagrams, readRiser } from './diagram.js';
import { readPlan } from './plan.js';
import { compareDocs, numberGap } from './compare.js';
import { boardKey, CERTAIN, UNREADABLE } from './values.js';

/** Elle gösterilen alanın türleri; skip: bu alan okunmasın (yanlışlıkla belge sanılan yer) */
export const AREA_KINDS = ['schedule', 'diagram', 'skip'];

/** S'yi ayırır: [kutunun içi, dışı]. Çizgi kutunun kenarında kesilir; yazı ve sembol ortasının bulunduğu yandadır */
function split(S, [x0, y0, x1, y1]) {
  const make = () => ({ space: S.space, count: S.count, texts: [], hs: [], vs: [], inserts: [], tables: [] }), In = make(), Out = make();
  const has = (x, y) => x >= x0 && x <= x1 && y >= y0 && y <= y1;
  for (const t of S.texts) (has((t.x0 + t.x1) / 2, (t.y0 + t.y1) / 2) ? In : Out).texts.push(t);
  for (const q of S.inserts) (has(q.x, q.y) ? In : Out).inserts.push(q);
  for (const q of S.tables) (has((q.box[0] + q.box[2]) / 2, (q.box[1] + q.box[3]) / 2) ? In : Out).tables.push(q);
  const cut = (key, k0, k1, a0, a1) => {
    for (const l of S[key]) {
      const on = key === 'hs' ? l.y >= k0 && l.y <= k1 : l.x >= k0 && l.x <= k1, a = Math.max(l.a, a0), b = Math.min(l.b, a1);
      if (on && b > a) In[key].push({ ...l, a, b });
      if (!on || l.a < a0 || l.b > a1) Out[key].push(l);
    }
  };
  cut('hs', y0, y1, x0, x1); cut('vs', x0, x1, y0, y1);
  return [In, Out];
}
const copy = (S) => ({ space: S.space, count: S.count, texts: [...S.texts], hs: S.hs, vs: S.vs, inserts: S.inserts, tables: S.tables });

/** Elle gösterilen alan: seçilen okuyucu; hiçbir şey bulamazsa başlık varmış gibi bir kez daha (türü kullanıcı söylüyor) */
function readArea(S, A) {
  const size = (l) => l.reduce((a, D) => a + D.rows.length, 0), keep = (l) => l.filter((D) => D.rows.length || D.kind === 'riser');
  const run = (Q) => {
    if (A.kind === 'schedule') return keep(readSchedules(Q).list.map((D) => ({ ...D, kind: 'schedule', form: D.kind })));
    // altındaki değer şeridi önce cetvel olarak okunur; bütünü şema sayılınca daha çok satır çıkıyorsa o alınır
    const P = copy(Q), strips = readDiagrams(P, readSchedules(P).list).list, whole = readDiagrams(Q, []).list;
    return size(strips) > size(whole) ? keep([...strips, ...readRiser(P)]) : keep([...whole, ...readRiser(Q)]);
  };
  let got = run(copy(S));
  if (!got.length && S.texts.length) {
    const h = [...S.texts].map((t) => t.h).sort((a, b) => a - b)[S.texts.length >> 1], s = A.kind === 'schedule' ? 'PANO CETVELİ' : 'TEK HAT ŞEMASI', x = Math.min(...S.texts.map((t) => t.x0)), y = Math.max(...S.texts.map((t) => t.y1)) + h;
    const Q = copy(S);
    Q.texts.push({ s, x, y, h, d: 0, q: 0, x0: x, x1: x + h * s.length * 0.8, y0: y, y1: y + h, ids: [], layer: '0' });
    got = run(Q);
  }
  if (A.name && got.length === 1) got[0].name = { v: A.name, text: A.name, ids: [], conf: CERTAIN };
  return got.map((D) => ({ ...D, area: A.id }));
}

/**
 * @param {object[]} spaces flattenDrawing çıktısı
 * @param {{project?: object[], areas?: {id, space, box: number[], kind, name?}[]}} o project: readProject çıktısı
 * Adım adım: {stage: 'read'|'plan', k, n}; dönen {docs, plan, unread, entities}
 */
export function* readSteps(spaces, { project = [], areas = [] } = {}) {
  const docs = [], unread = [], boxes = new Map(), rest = [], n = spaces.length;
  let k = 0;
  for (let S of spaces) {
    yield { stage: 'read', k: ++k, n };
    for (const A of areas.filter((a) => (a.space || '') === S.space)) {
      const [In, Out] = split(S, A.box);
      S = Out;
      if (A.kind === 'skip') continue;
      const got = readArea(In, A);
      for (const D of got) docs.push({ ...D, space: S.space });
      if (!got.length) unread.push({ kind: A.kind, name: A.name || '', ids: [], text: '', space: S.space, area: A.id, box: A.box });
      yield { stage: 'read', k, n };
    }
    rest.push(S);
    const c = readSchedules(S);
    yield { stage: 'read', k, n };
    const d = readDiagrams(S, c.list), r = readRiser(S);
    c.list = c.list.filter((x) => !x.taken); // şemanın altındaki şerit cetvel şemanın parçasıdır
    for (const D of c.list) docs.push({ ...D, kind: 'schedule', form: D.kind, space: S.space });
    for (const D of [...d.list, ...r]) docs.push({ ...D, space: S.space });
    unread.push(...c.unread.map((x) => ({ ...x, kind: 'schedule', space: S.space })), ...d.unread.map((x) => ({ ...x, kind: 'diagram', space: S.space })));
    boxes.set(S, [...c.list, ...d.list].map((x) => x.box));
  }
  yield { stage: 'plan', k: n, n };
  const known = new Set([...docs, ...project].filter((D) => D.name?.v).map((D) => boardKey(D.name.v)));
  // plan: en çok linyesi olan çizim alanı (model ya da pafta); ötekiler ikinci kopya olabilir, toplanmaz
  let plan = null;
  const others = [];
  for (const S of rest) { const p = readPlan(S, boxes.get(S), known); if (!p) continue; p.space = S.space; if (!plan || p.circuits.size > plan.circuits.size) { if (plan) others.push(plan); plan = p; } else others.push(p); }
  for (const p of others) if (p.circuits.size) unread.push({ kind: 'plan', name: '', ids: [], text: '', space: p.space, skipped: true });
  if (plan) {
    const by = new Map();
    for (const c of plan.circuits.values()) { if (!by.has(c.board)) by.set(c.board, []); by.get(c.board).push(c); }
    const all = plan.total.priz + plan.total.aydinlatma, partial = plan.unassigned.priz + plan.unassigned.aydinlatma > all * 0.1 || !all;
    for (const [k, list] of by) {
      const name = plan.names.get(k) || docs.concat(project).find((D) => D.name?.v && boardKey(D.name.v) === k)?.name.v || k, conf = list.some((c) => c.conf === CERTAIN) ? CERTAIN : 'probable';
      docs.push({ kind: 'plan', space: plan.space, partial, ids: [], rcdSeen: false, name: { v: name, text: name, ids: list.flatMap((c) => c.ids).slice(0, 50), conf }, rows: list.map((c) => ({ ids: c.ids, no: { v: c.no, text: c.no, ids: c.ids, conf: c.conf }, breaker: c.breaker, cable: c.cable, P: c.P, rcd: c.rcd, phase: c.phase, L: c.L, nPriz: c.nPriz, nLight: c.nLight })) });
    }
  }
  docs.push(...project);
  return { docs, plan, unread, entities: spaces.reduce((a, S) => a + S.count, 0) };
}

const DOUBT = new Set(['shifted', 'systematic', 'partial', 'doubtful', 'twins']);
const CELLS = ['no', 'feed', 'breaker', 'cable', 'P', 'rcd', 'phase', 'L', 'nPriz', 'nLight'], HEADS = ['main', 'mainRcd', 'sumP', 'demand', 'feedCable', 'feedL', 'parent'];
/** Belgenin okunma durumu: ok | part; why: neden kodları (cümleleri text.js) */
function reading(D, items) {
  const why = [];
  let bad = 0;
  if (D.kind !== 'project') {
    const cell = (o) => { if (o && (o.conf === UNREADABLE || (o.v == null && o.text))) bad++; };
    for (const r of D.rows) if (!r.spare) for (const f of CELLS) cell(r[f]);
    for (const f of HEADS) cell(D[f]);
    if (!D.name?.v) why.push({ code: 'noname' }); else if (D.nameGuess) why.push({ code: 'guessed' }); else if (D.name.conf !== CERTAIN) why.push({ code: 'nameweak' });
    if (D.badRows) why.push({ code: 'rows', n: D.badRows });
    if (bad) why.push({ code: 'cells', n: bad });
    if ((D.kind === 'schedule' || D.kind === 'diagram') && numberGap(D.rows)) why.push({ code: 'gap' });
    if (D.partial) why.push({ code: 'symbols' });
    const k = D.name?.v ? boardKey(D.name.v) : null;
    const n = k == null ? 0 : items.filter((x) => DOUBT.has(x.reason) && x.board && boardKey(x.board) === k && x.values.some((v) => v.source === D.kind)).length;
    if (n) why.push({ code: 'doubt', n });
  }
  return { status: why.length ? 'part' : 'ok', why };
}

/** Okuma + karşılaştırma. Dönen değer kopyalanabilir düz veridir (işçiden gelir) */
export function* checkSteps(spaces, o = {}) {
  const R = yield* readSteps(spaces, o);
  yield { stage: 'compare', k: 1, n: 1 };
  const { items } = compareDocs(R.docs, { tags: R.plan?.tags || [] });
  return {
    items, unread: R.unread, orphans: R.plan?.orphans || [], entities: R.entities,
    documents: R.docs.map((D) => ({ kind: D.kind, form: D.form, space: D.space || '', name: D.name?.v || '', rows: D.rows.length, ids: D.ids?.length ? D.ids : D.kind === 'plan' ? D.name.ids : [], badRows: D.badRows || 0, guessed: !!D.nameGuess, box: D.box || null, ...(D.area ? { area: D.area } : {}), ...reading(D, items) })),
  };
}

// ------------------------------------------------------------------ PANO'ya alma (CIZIMDENPANO, src/readpanel.js)

/** Faz arası / faz gerilimi yazıları: "400/230 V", "3x380 V". Kablo gerilimi (300/500, 450/750 V, 0,6/1 kV) değildir: oran √3 olmalı */
const VOLT = /(?<![\d.,])(\d{3})\s*\/\s*(\d{3})\s*V(?![A-Z0-9])/gi, VOLT1 = /(?<![A-Z0-9.,])3\s*(?:x|×|~|F)\s*(\d{3})\s*V(?![A-Z0-9])/gi, STAR = { 380: 220, 400: 230, 415: 240, 690: 400 };
function volts(texts) {
  const by = new Map(), add = (U, U1, t, conf) => { const k = `${U}/${U1}`, had = by.get(k); if (!had || (had.conf !== CERTAIN && conf === CERTAIN)) by.set(k, { v: { U, U1 }, text: t.s.trim(), ids: t.ids, conf }); };
  for (const t of texts) {
    let pair = false;
    for (const m of t.s.matchAll(VOLT)) { const [b, a] = [+m[1], +m[2]].sort((x, y) => x - y), q = a / b; if (a >= 200 && a <= 690 && q > 1.7 && q < 1.77) { add(a, b, t, CERTAIN); pair = true; } }
    if (!pair) for (const m of t.s.matchAll(VOLT1)) if (STAR[m[1]]) add(+m[1], STAR[m[1]], t, 'probable');
  }
  return [...by.values()];
}
const COPY = ['kind', 'form', 'space', 'area', 'name', 'nameGuess', 'box', 'rows', 'badRows', 'rcdSeen', 'main', 'mainRcd', 'sumP', 'demand', 'feedCable', 'feedL', 'parent'];
/** Karşılaştırmasız okuma: belgelerin hücreleri ve gerilimi. Dönen değer kopyalanabilir düz veridir (işçiden gelir) */
export function* docSteps(spaces, o = {}) {
  const R = yield* readSteps(spaces, o), all = volts(spaces.flatMap((S) => S.texts));
  const docs = R.docs.filter((D) => D.kind !== 'plan' && D.kind !== 'project').map((D) => {
    const q = Object.fromEntries(COPY.filter((k) => D[k] !== undefined).map((k) => [k, D[k]])), S = D.box && spaces.find((x) => x.space === D.space);
    const near = S ? volts(S.texts.filter((t) => { const x = (t.x0 + t.x1) / 2, y = (t.y0 + t.y1) / 2; return x >= D.box[0] && x <= D.box[2] && y >= D.box[1] && y <= D.box[3]; })) : [];
    if (near.length === 1) q.volt = near[0];
    else if (near.length) q.volt = { v: null, text: near.map((x) => x.text).join(' | '), ids: near.flatMap((x) => x.ids), conf: UNREADABLE };
    else if (all.length === 1) q.volt = { ...all[0], conf: 'probable' }; // belgenin dışında, bütün çizimde tek gerilim
    return q;
  });
  return { docs, unread: R.unread.filter((x) => !x.skipped && x.kind !== 'plan'), entities: R.entities };
}
