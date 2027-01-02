// Çizimden okunan pano cetveli / tek hat şeması → PANO önerisi (CIZIMDENPANO). Yapay zekâ yok, ağ yok. Saf mantık, DOM yok.
// Okuyan: src/crosscheck/ (read.js docSteps) · işaret: src/readmark.js · pencere: src/ext/readpanels.js · Belge: docs/features/cizimden-pano.md
//
// Öneri: {boards: [{id, take, docs, name, head: {alan: hücre}, rows: [{id, spare, cells, feed?, feedTo?}], badRows, sumP, twin?, pick?}]}.
// Hücre: {v, text, conf, ids, from, space, state}. state: ok (kesin, kendiliğinden alınır) | ask (olası, onay bekler) | yes (onaylandı) |
// edit (elle düzeltildi) | none (okunamadı ya da çizimde yok). Onaylanmamış hücre PANO'ya girmez: alan boş kalır ve read.lack listesine yazılır.
import { parsePower, parseLength, parseRcd, parseBreaker, parsePhase, parseCable, parseSection, parseNum, boardKey, circuitNo, fold, weaker, CERTAIN, PROBABLE, UNREADABLE } from './crosscheck/values.js';
import { parseCableText, forgetCable, materialOf } from './cabletext.js';
import { VD_DEFAULTS, newPanel } from './panel.js';
import { panelTopology } from './netgraph.js';
import { lacks } from './readmark.js';
import { t, tOut } from './i18n.js';

export const HEAD_KEYS = ['parent', 'volt', 'main', 'mainRcd', 'ks', 'feedCable', 'feedL', 'feedBreaker'];
export const ROW_KEYS = ['no', 'desc', 'phase', 'P', 'cos', 'L', 'breaker', 'rcd', 'cable'];
/** Hücre → hesabın alanları (read.lack ve karşılaştırma bu adlarla) */
const CELL_FIELDS = {
  desc: ['desc'], phase: ['phase'], P: ['P'], cos: ['cos'], L: ['L'], breaker: ['In', 'curve'], rcd: ['rcd', 'rcdIdn', 'rcdType'], cable: ['S', 'mat'],
  parent: ['parent'], volt: ['U', 'U1'], main: ['mainIn', 'mainCurve'], mainRcd: ['mainRcd', 'mainRcdType'], ks: ['ks'], feedCable: ['S', 'mat'], feedL: ['L'], feedBreaker: ['In', 'curve'],
};
const FEEDER = new Set(['feedCable', 'feedL', 'feedBreaker']);
const num = (v) => String(+(+v).toFixed(4)).replace('.', ',');
const given = (v) => v !== '' && v != null;
const isObj = (v) => !!v && typeof v === 'object';

// ------------------------------------------------------------------ hücre

const NONE = () => ({ v: null, text: '', conf: UNREADABLE, ids: [], state: 'none' });
/** Değerin hesapta kullanılacak bir yanı var mı ("1 faz" yazısında hangi faz olduğu yoktur) */
function useful(k, v) {
  if (v == null) return false;
  switch (k) {
    case 'phase': return v.n === 3 || !!v.ph;
    case 'breaker': case 'feedBreaker': case 'main': return v.In > 0;
    case 'rcd': case 'mainRcd': return v.idn !== undefined;
    case 'cable': case 'feedCable': return v.S > 0 || !!v.raw;
    default: return true;
  }
}
const stateOf = (k, c) => (!useful(k, c.v) || c.conf === UNREADABLE ? 'none' : c.conf === CERTAIN ? 'ok' : 'ask');
function cell(k, q, D) {
  if (!q || (q.v == null && !q.text)) return NONE();
  const c = { v: q.v ?? null, text: String(q.text ?? ''), conf: q.conf || UNREADABLE, ids: q.ids || [], from: D.kind, space: D.space || '' };
  c.state = stateOf(k, c);
  return c;
}
export const accepted = (c) => c?.state === 'ok' || c?.state === 'yes' || c?.state === 'edit';
const val = (c) => (accepted(c) ? c.v : null);

/** Kullanıcının yazdığı metin → değer; null: anlaşılmadı. "yok" / "-" KAK olmadığını söyler */
export function parseCell(k, text) {
  const s = String(text ?? '').trim();
  if (!s) return null;
  const good = (r) => (r && r.conf !== UNREADABLE && useful(k, r.v) ? r.v : null);
  switch (k) {
    case 'no': return circuitNo(s, { column: true });
    case 'desc': case 'name': case 'parent': return s.slice(0, 200);
    case 'P': { const v = /[a-z]/i.test(s) ? good(parsePower(s)) : parseNum(s)?.v; return v > 0 ? v : null; } // birimsiz sayı kW'tır
    case 'L': case 'feedL': { const v = good(parseLength(s, { bare: true })); return v != null && v >= 0 ? v : null; }
    case 'cos': case 'ks': { const v = parseNum(s)?.v; return v > 0 && v <= 1 ? v : null; }
    case 'phase': return good(parsePhase(s, { column: true }));
    case 'breaker': case 'feedBreaker': case 'main': return good(parseBreaker(s, { bare: true }));
    case 'rcd': case 'mainRcd': return /^(?:-+|YOK|NONE|NO|0)$/.test(fold(s)) ? { idn: 0, type: null } : good(parseRcd(s, { column: true }));
    case 'cable': case 'feedCable': return good(parseCable(s)) || good(parseSection(s));
    case 'volt': {
      const m = /^(\d{3})\s*(?:\/\s*(\d{3}))?\s*V?$/i.exec(s);
      if (!m) return null;
      return m[2] ? { U: Math.max(+m[1], +m[2]), U1: Math.min(+m[1], +m[2]) } : { U: +m[1], U1: { 380: 220, 400: 230, 415: 240, 690: 400 }[m[1]] ?? Math.round(+m[1] / Math.sqrt(3)) };
    }
    default: return null;
  }
}
/** Değerin düzeltilebilir yazılışı (parseCell geri okur) */
export function cellText(k, c) {
  const v = c?.v;
  if (!useful(k, v)) return '';
  switch (k) {
    case 'P': case 'L': case 'feedL': case 'cos': case 'ks': return num(v);
    case 'phase': return v.n === 3 ? '3F' : v.ph;
    case 'breaker': case 'feedBreaker': case 'main': return v.mccb ? `MCCB ${v.In} A` : v.curve ? `${v.curve}${v.In}` : `${v.In} A`;
    case 'rcd': case 'mainRcd': return v.idn === 0 ? '-' : `${v.idn ?? '?'} mA${v.type ? ` ${v.type}` : ''}`;
    case 'cable': case 'feedCable': return cableName(c) || `${num(v.S)} mm²`;
    case 'volt': return `${v.U}/${v.U1} V`;
    default: return String(v);
  }
}

/** Kablo adı: yazının bütünü kabloysa olduğu gibi; değilse tip kodu ve damar grubu. Damar sayısı bilinmiyorsa boş */
function cableName(c) {
  const { v } = c, s = String(c.text || '').trim();
  if (v.raw) return s;
  if (!(v.S > 0) || v.cores == null) return '';
  const same = (x) => { const p = parseCableText(x); return !!p && p.S === v.S && p.cores + p.extras.length === v.cores + (v.red || []).length && p.n === (v.n || 1); };
  if (s.length <= 60 && !/[=%:·]|\d\s*kW|\s{2,}/i.test(s) && same(s)) return s;
  const made = (g) => `${v.codes?.[0] ? `${v.codes[0]} ` : ''}${v.n > 1 ? `${v.n}x(${g})` : g}`, group = v.at ? s.slice(...v.at) : '';
  return group && same(made(group)) ? made(group) : made([`${v.cores}x${num(v.S)}`, ...(v.red || []).map(num)].join('+'));
}

/** Hücre → hesap alanları; yalnız gerçekten okunanlar (olmayan anahtar: bilinmiyor) */
export function fieldsOf(k, c) {
  const v = val(c);
  if (!useful(k, v)) return {};
  switch (k) {
    case 'desc': case 'parent': case 'P': case 'cos': case 'L': case 'ks': return { [k]: v };
    case 'feedL': return { L: v };
    case 'phase': return { phase: v.n === 3 ? '3F' : v.ph };
    case 'volt': return { U: v.U, U1: v.U1 };
    case 'breaker': case 'feedBreaker': return { In: v.In, ...(v.curve ? { curve: v.curve } : {}), ...(v.mccb && k === 'breaker' ? { devKind: 'MCCB' } : {}) };
    case 'main': return { mainIn: v.In, ...(v.curve ? { mainCurve: v.curve } : {}), ...(v.mccb ? { mainKind: 'MCCB' } : {}) };
    case 'rcd': return v.idn === 0 ? { rcd: false } : { rcd: true, ...(v.idn > 0 ? { rcdIdn: v.idn } : {}), ...(v.type ? { rcdType: v.type } : {}) };
    case 'mainRcd': return v.idn === 0 ? { mainRcd: 0 } : { ...(v.idn > 0 ? { mainRcd: v.idn } : {}), ...(v.type ? { mainRcdType: v.type } : {}) };
    case 'cable': case 'feedCable': {
      const cable = cableName(c), p = parseCableText(cable), n = v.n || 1;
      return { cable, ...(v.S > 0 ? { S: v.S } : {}), ...(v.mat ? { mat: v.mat } : {}), ...(p?.Spe != null ? { Spe: p.Spe } : {}), ...(n > 1 ? { n } : {}) };
    }
    default: return {};
  }
}
/** Hücrenin boş bıraktığı alanlar: "16 A" yazısında açma eğrisi yoktur */
export function cellLack(k, c) {
  const F = fieldsOf(k, c);
  return (CELL_FIELDS[k] || []).filter((f) => {
    if (f in F) return false;
    if (f === 'rcdIdn' || f === 'rcdType') return F.rcd === true;
    if (f === 'mainRcdType') return F.mainRcd > 0;
    return !(f === 'curve' && F.devKind) && !(f === 'mainCurve' && F.mainKind);
  });
}

/** Elle düzeltme; false: yazılan anlaşılmadı, hücre değişmez. Boş metin değeri siler */
export function setCell(c, k, text) {
  const s = String(text ?? '').trim();
  if (!s) { c.read ??= c.text; Object.assign(c, { v: null, state: 'none' }); return true; }
  const v = parseCell(k, s);
  if (v == null) return false;
  c.read ??= c.text;
  Object.assign(c, { v, state: 'edit', text: s, conf: CERTAIN });
  return true;
}
export const confirmCell = (c, on = true) => { if (c.state === 'ask' || c.state === 'yes') c.state = on ? 'yes' : 'ask'; };
/** Bir panonun sütunundaki bütün olası değerleri onaylar; dönen: kaç hücre */
export function confirmColumn(B, k) { let n = 0; for (const r of B.rows) if (r.cells[k]?.state === 'ask') { r.cells[k].state = 'yes'; n++; } return n; }

// ------------------------------------------------------------------ belgeler → öneri

const near = (a, b) => Math.abs(a - b) <= 0.006 * Math.max(1, Math.abs(b));
const PARTS = { cable: ['n', 'S', 'cores', 'mat'], feedCable: ['n', 'S', 'cores', 'mat'], rcd: ['idn', 'type'], mainRcd: ['idn', 'type'], phase: ['n', 'ph'], volt: ['U', 'U1'] };
/** İki belgedeki aynı alan: bilinen yanları çelişiyor mu */
function differs(k, a, b) {
  if (a == null || b == null) return false;
  if (typeof a === 'number') return !near(a, b);
  if (k === 'desc') { const [x, y] = [a, b].map((s) => fold(s).replace(/[^A-Z0-9]/g, '')); return !(x.startsWith(y) || y.startsWith(x)); }
  if (k === 'parent' || k === 'name') return boardKey(a) !== boardKey(b);
  if (!isObj(a)) return String(a) !== String(b);
  return (PARTS[k] || ['In', 'curve']).some((f) => a[f] != null && b[f] != null && a[f] !== b[f]);
}
/** İkinci belgeyle tamamlar: boş hücre dolar, eksik yanı (eğri, damar) eklenir; çelişen değer onay ister, ötekinin yazısı alt alanında */
function fuse(k, a, b) {
  if (b.state === 'none') return a;
  if (a.state === 'none') return b;
  if (differs(k, a.v, b.v)) return { ...a, conf: weaker(a.conf, PROBABLE), state: 'ask', alt: { text: b.text, from: b.from } };
  if (!isObj(a.v)) return a;
  const conf = weaker(a.conf, b.conf);
  if (k === 'cable' || k === 'feedCable') return a.v.cores == null && b.v.cores != null ? { ...b, conf, state: stateOf(k, { ...b, conf }) } : a;
  const more = Object.keys(b.v).filter((f) => a.v[f] == null && b.v[f] != null && f !== 'poles');
  if (!more.length) return a;
  const c = { ...a, v: { ...a.v, ...Object.fromEntries(more.map((f) => [f, b.v[f]])) }, text: `${a.text} · ${b.text}`, ids: [...new Set([...a.ids, ...b.ids])], conf };
  c.state = stateOf(k, c);
  return c;
}

function boardOf(D, id) {
  const head = {}, sure = (q) => q?.v > 0 && q.conf !== UNREADABLE;
  for (const k of HEAD_KEYS) head[k] = cell(k, D[k], D);
  if (sure(D.sumP) && sure(D.demand)) { // talep / kurulu güç: hesapla bulunan katsayı onay ister
    const ks = +(D.demand.v / D.sumP.v).toFixed(3), a = D.demand.text, b = D.sumP.text;
    if (ks <= 1) head.ks = cell('ks', { v: ks, text: a === b ? a : `${a} / ${b}`, ids: [...new Set([...(D.demand.ids || []), ...(D.sumP.ids || [])])], conf: PROBABLE }, D);
  }
  const name = cell('name', D.name && { ...D.name, conf: D.nameGuess ? weaker(D.name.conf, PROBABLE) : D.name.conf }, D);
  const rows = (D.rows || []).map((q, i) => ({
    id: `${id}r${i}`, spare: !!q.spare, ids: q.ids || [], cells: Object.fromEntries(ROW_KEYS.map((k) => [k, cell(k, q[k], D)])),
    ...(q.feed ? { feed: { v: q.feed.v || null, text: q.feed.text || '', conf: q.feed.conf } } : {}),
  }));
  return { id, take: true, docs: [{ kind: D.kind, space: D.space || '', box: D.box || null, area: D.area || null }], name, head, rows, badRows: D.badRows || 0, sumP: sure(D.sumP) ? D.sumP.v : null };
}
const rowKey = (r) => (r.cells.no.v != null ? `n:${r.cells.no.v}` : r.feed ? `f:${boardKey(r.feed.v || r.cells.desc.v || r.feed.text)}` : null);
/** Aynı cetvelin modeldeki ve paftadaki kopyası */
const copyOf = (A, B) => A.rows.length === B.rows.length && A.rows.every((r, i) => { const Q = B.rows[i].cells; return ROW_KEYS.every((k) => (r.cells[k].state === 'none') === (Q[k].state === 'none') && !differs(k, r.cells[k].v, Q[k].v)); });

const FEED_WORDS = /^(?:PANO|PANOSU|PANOSUNA|PANEL|PNL|BOARD|DB|BESLEME|BESLEMESI|BESLEYEN|FEEDER|FEED|SUPPLY|TO|CIKIS|CIKISI|HAT|HATTI|KOLON|ANA|TALI)$/;
/** Yazıda geçen pano: bütün sözcük olarak bulunan en uzun ad. bare: yazıda addan başka yalnız "besleme, pano" gibi sözcükler olmalı */
function boardIn(text, boards, self, bare) {
  const F = ` ${fold(text).replace(/\s+/g, ' ')} `;
  let best = null, len = 0;
  for (const B of boards) {
    const n = B !== self && B.name.v ? fold(B.name.v).trim() : '', i = n.length > 1 ? F.indexOf(n) : -1;
    if (i < 0 || n.length <= len || /[A-Z0-9]/.test(F[i - 1])) continue;
    const rest = F.slice(i + n.length);
    if (/^(?:[A-Z0-9]|[-._]\d)/.test(rest)) continue; // "TP-1" yazısı "TP-10" ya da "TP-1.2" değildir
    if (bare && !`${F.slice(0, i)} ${rest}`.split(/[^\p{L}\p{N}]+/u).filter(Boolean).every((w) => FEED_WORDS.test(w))) continue;
    best = B; len = n.length;
  }
  return best;
}

/**
 * Okunan belgelerden (read.js docSteps) öneri. Aynı panonun cetveli ve tek hattı birleşir: cetvel esastır, şema eksiği doldurur.
 * Aynı türden, aynı adlı ve içeriği farklı iki belge birleşmez: ikisi de işaretsiz gelir, hangisinin alınacağını kullanıcı seçer.
 */
export function buildProposal(docs) {
  const boards = [], groups = new Map(), risers = [];
  let id = 0;
  for (const D of docs) {
    const B = boardOf(D, `b${id++}`);
    if (D.kind === 'riser') { risers.push(B); continue; }
    if (!B.rows.length) continue;
    const k = B.name.v ? boardKey(B.name.v) : `?${id}`;
    if (!groups.has(k)) groups.set(k, { schedule: [], diagram: [] });
    const L = groups.get(k)[D.kind];
    if (L && !L.some((x) => copyOf(x, B))) L.push(B);
  }
  for (const { schedule, diagram } of groups.values()) {
    if (schedule.length > 1 || diagram.length > 1) { for (const B of [...schedule, ...diagram]) boards.push(Object.assign(B, { twin: true, take: false })); continue; }
    const [A, B] = [schedule[0], diagram[0]].filter(Boolean);
    if (B) merge(A, B);
    boards.push(A);
  }
  for (const R of risers) { // kolon şeması: yalnız baş alanlarını tamamlar
    const m = R.name.v ? boards.filter((B) => B.name.v && boardKey(B.name.v) === boardKey(R.name.v)) : [];
    if (m.length !== 1) continue;
    for (const k of HEAD_KEYS) m[0].head[k] = fuse(k, m[0].head[k], R.head[k]);
    m[0].docs.push(...R.docs);
  }
  // alt pano çıkışı devre değildir: alt panonun üst panosunu, besleme korumasını ve kablosunu söyler
  for (const B of boards) for (const r of B.rows) {
    if (r.spare || B.twin) continue;
    const said = r.feed?.v && boards.find((x) => x !== B && x.name.v && boardKey(x.name.v) === boardKey(r.feed.v));
    const kid = said || boardIn(r.feed ? `${r.feed.text} ${r.cells.desc.v || ''}` : r.cells.desc.v || '', boards, B, !r.feed);
    if (!kid || kid.twin) continue;
    r.feedTo = kid.id;
    // oklu çıkış satırı kesindir; adı yalnız açıklamasında geçen satır onay ister
    const sure = r.feed?.conf === CERTAIN, weak = (c) => (sure || c.state !== 'ok' ? c : { ...c, conf: PROBABLE, state: 'ask' });
    const up = { v: B.name.v, text: r.feed?.text || r.cells.desc.text, conf: B.name.conf, ids: r.ids, from: B.docs[0].kind, space: B.docs[0].space };
    up.state = stateOf('parent', up);
    kid.head.parent = fuse('parent', kid.head.parent, weak(up));
    kid.head.feedBreaker = fuse('feedBreaker', kid.head.feedBreaker, weak(r.cells.breaker));
    kid.head.feedCable = fuse('feedCable', kid.head.feedCable, weak(r.cells.cable));
    kid.head.feedL = fuse('feedL', kid.head.feedL, weak(r.cells.L));
  }
  return { boards };
}
function merge(A, B) {
  A.docs.push(...B.docs); A.badRows += B.badRows; A.sumP ??= B.sumP;
  A.name = fuse('name', A.name, B.name);
  for (const k of HEAD_KEYS) A.head[k] = fuse(k, A.head[k], B.head[k]);
  const left = new Set(B.rows);
  for (const r of A.rows) {
    const k = rowKey(r), L = [...left], q = (k && L.find((x) => rowKey(x) === k)) || (r.feed && L.find((x) => x.feed && r.cells.desc.v && x.cells.desc.v && !differs('desc', r.cells.desc.v, x.cells.desc.v)));
    if (!q) continue;
    left.delete(q);
    for (const f of ROW_KEYS) r.cells[f] = fuse(f, r.cells[f], q.cells[f]);
    if (r.feed && !r.feed.v && q.feed?.v) r.feed = { ...r.feed, v: q.feed.v };
    r.spare = r.spare && q.spare;
  }
  // yalnız şemada bulunan satır: alınır, numarası onay ister
  for (const q of left) { if (q.cells.no.state === 'ok') q.cells.no = { ...q.cells.no, state: 'ask', conf: PROBABLE }; A.rows.push(q); }
}

/** Belgenin toplam gücü ile satırların toplamı: farklıysa satır eksik ya da yanlış okunmuştur */
export function sumCheck(B) {
  if (!(B.sumP > 0)) return null;
  const sum = +B.rows.reduce((a, r) => a + (+r.cells.P.v || 0), 0).toFixed(3);
  return { sum, said: B.sumP, ok: Math.abs(sum - B.sumP) <= Math.max(0.02, 0.01 * B.sumP) };
}
/** Hücre sayıları {ok, ask, none}; çizimde hiç bulunmayan alanlar da none sayılır (yedek satırın boş hücreleri dışında) */
export function countCells(B) {
  const n = { ok: 0, ask: 0, none: 0 }, add = (c) => { n[accepted(c) ? 'ok' : c.state]++; };
  add(B.name); for (const k of HEAD_KEYS) add(B.head[k]);
  for (const r of B.rows) for (const k of ROW_KEYS) if (!(r.spare && r.cells[k].state === 'none')) add(r.cells[k]);
  return n;
}

// ------------------------------------------------------------------ mevcut panoyla karşılaştırma

const same = (f, a, b) => {
  if (f === 'cable') { const p = parseCableText(a), q = parseCableText(b); return p && q ? p.S === q.S && p.cores === q.cores && p.n === q.n && String(p.extras) === String(q.extras) && (!p.mat || !q.mat || p.mat === q.mat) : fold(a).replace(/\s+/g, '') === fold(b).replace(/\s+/g, ''); }
  if (f === 'parent') return boardKey(a) === boardKey(b);
  return typeof b === 'number' ? near(+a, b) : fold(a).trim() === fold(b).trim();
};
const EXTRA = new Set(['Spe', 'n', 'devKind', 'mainKind']); // kabloyla / cihazla birlikte gelen alanlar: tek başına fark sayılmaz
const POSITIVE = new Set(['In', 'mainIn', 'P', 'S', 'L']); // 0: girilmemiş ya da "oto"
/** Hücrenin mevcut kayıtla durumu: 'same' | 'fill' (PANO'da boş) | 'diff' | null (çizimde yok ya da onay bekliyor) */
export function compareCell(k, c, o) {
  const F = fieldsOf(k, c), out = new Set();
  for (const [f, v] of Object.entries(F)) {
    if (EXTRA.has(f) || (f === 'cable' && !v)) continue;
    const h = f === 'mat' && !lacks(o, 'mat') ? o?.mat || materialOf(o?.cable) || (o?.cable ? 'Cu' : '') : o?.[f]; // boş iletken: hesabın kullandığı bakır
    if (f === 'rcd') out.add(lacks(o, 'rcd') ? 'fill' : !!h === v ? 'same' : 'diff');
    else if (f === 'mainRcd') out.add(lacks(o, f) ? 'fill' : (+h || 0) === v ? 'same' : 'diff');
    else if ((f === 'rcdIdn' || f === 'rcdType') && !o?.rcd) continue;
    else out.add(!given(h) || (POSITIVE.has(f) && !(+h > 0)) ? 'fill' : same(f, h, v) ? 'same' : 'diff');
  }
  return out.has('diff') ? 'diff' : out.has('fill') ? 'fill' : out.has('same') ? 'same' : null;
}
const IDLE = new Set(['name', 'uid', 'circuits', 'parent', 'sys']);
const settings = (o) => JSON.stringify(Object.entries(o).filter(([k, v]) => !IDLE.has(k) && given(v)).sort(([a], [b]) => (a < b ? -1 : 1)));
/** Açılıştaki boş pano: hiç devresi yok, hiçbir alanı değiştirilmemiş. Varsayılanları kullanıcının verisi sayılmaz */
const untouched = (p) => !p.circuits?.length && !p.parent && settings(p) === settings(newPanel());
const byKey = (list, n) => (list || []).find((x) => x.name && boardKey(x.name) === boardKey(n)) || null;
/** Projedeki aynı adlı pano; dokunulmamış boş pano yeni sayılır */
export function existingOf(B, list) { const n = val(B.name), p = n && byKey(list, n); return p && !untouched(p) ? p : null; }
const holder = (p, k) => (FEEDER.has(k) ? p.feeder || {} : p);
/**
 * Satır satır karşılaştırma. Seçim B.pick[hücre] = 'read' | 'have'; seçilmemişse boş alan dolar, farklı alanda PANO'daki değer kalır.
 * @returns {{panel, head: {alan: durum}, rows: {satır: {status: 'new'|'same'|'diff', cells, c}}, only: string[] yalnız PANO'daki devreler}|null}
 */
export function compareBoard(B, list) {
  const p = existingOf(B, list);
  if (!p) return null;
  const head = Object.fromEntries(HEAD_KEYS.map((k) => [k, compareCell(k, B.head[k], holder(p, k))])), rows = {}, seen = new Set(), key = (c) => circuitNo(String(c.no), { column: true }) ?? String(c.no);
  for (const r of B.rows) {
    const no = val(r.cells.no), c = (no != null && p.circuits.find((x) => !seen.has(x) && key(x) === no)) || null;
    if (c) seen.add(c);
    const cells = c ? Object.fromEntries(ROW_KEYS.filter((k) => k !== 'no').map((k) => [k, compareCell(k, r.cells[k], c)])) : {};
    rows[r.id] = { status: !c ? 'new' : Object.values(cells).some((x) => x === 'diff' || x === 'fill') ? 'diff' : 'same', cells, c };
  }
  return { panel: p, head, rows, only: p.circuits.filter((c) => !seen.has(c)).map((c) => String(c.no)) };
}
/** Alınacak yan: 'read' | 'have'; fark yoksa null */
export const picked = (B, id, st) => (st === 'diff' || st === 'fill' ? B.pick?.[id] || (st === 'fill' ? 'read' : 'have') : null);
export const pickCell = (B, id, w) => { (B.pick ||= {})[id] = w; };
/** Bütün farklarda çizimdeki (read) ya da PANO'daki (have) değeri seçer */
export function pickAll(B, list, w) {
  const C = compareBoard(B, list);
  if (!C) return;
  for (const k of HEAD_KEYS) if (C.head[k] === 'diff') pickCell(B, k, w);
  for (const r of B.rows) for (const [k, st] of Object.entries(C.rows[r.id].cells)) if (st === 'diff') pickCell(B, `${r.id}/${k}`, w);
}

// ------------------------------------------------------------------ PANO kaydı

const mark = (ctx) => ({ date: ctx.date, file: ctx.file, fields: {}, lack: [] });
/** Hücrenin alanlarını kayda yazar ve notunu bırakır; okunamayan alan boş kalır, lack listesine girer */
function put(o, k, c, ctx, fresh) {
  const F = fieldsOf(k, c), any = Object.keys(F).length > 0;
  if (!any && !fresh) return;
  const R = o.read ||= mark(ctx), at = any ? ctx.place?.(c) : null;
  if (k === 'cable' || k === 'feedCable') {
    if (any && !fresh) { if (!same('cable', o.cable, F.cable)) forgetCable(o); for (const f of ['Spe', 'n', 'mat']) if (!(f in F)) delete o[f]; } // eski kablonun alanları yenisine kalmaz
    o.cable ??= '';
  }
  if (k === 'breaker' && any && !fresh && !F.devKind) delete o.devKind;
  if (k === 'main' && any && !fresh && !F.mainKind) delete o.mainKind;
  if (any) R.lack = R.lack.filter((f) => !(f in F));
  for (const [f, v] of Object.entries(F)) {
    o[f] = v;
    R.fields[f] = { v, text: c.read ?? c.text, conf: c.conf, ...(c.state === 'edit' ? { edited: true } : c.state === 'yes' ? { confirmed: true } : {}), ...(at ? { at } : {}), ...(c.space ? { space: c.space } : {}) };
  }
  for (const f of cellLack(k, c)) if (!given(o[f])) { o[f] = ''; if (!R.lack.includes(f)) R.lack.push(f); }
}
/** Çizimden okunmayan ayarlar boş kalır: newPanel() varsayılanları (C döşeme, 30 °C, ks 0,7, 6 kA…) okunmuş panoya konmaz */
const newBoard = (name, ctx) => ({
  name, parent: '', ...VD_DEFAULTS, supply: '', limitTotal: '', method: '', ambient: '', group: '', groupMode: 'bunch', Ze: '', Ik3: '', Icn: '',
  feeder: {}, circuits: [], read: { ...mark(ctx), lack: ['method'] },
});
function circuitOf(r, no, ctx) {
  const c = { no };
  for (const k of ROW_KEYS) if (k !== 'no') put(c, k, r.cells[k], ctx, true);
  if (r.spare) { c.spare = true; c.desc ||= tOut('Yedek'); }
  c.read.lack.push('kind', 'eta', 'kst'); // cetvelde yazmaz: tür açıklamadan anlaşılmıyorsa, verim ve kalkış oranı motor devresinde siz girene kadar bilinmiyor
  return c;
}
const freeNo = (used) => { let n = 1; while (used.has(String(n))) n++; used.add(String(n)); return String(n); };

/**
 * Öneriden pano kayıtları (projeye yazmaz). ctx: {date, file, place(hücre) → [x, y] | null}
 * @returns {{panels: object[], error: string|null, stats: {boards, circuits, numbered, waiting}}}
 *   circuits: eklenen devre; numbered: numarası çizimden alınamadığı için boş numara verilen; waiting: onaylanmadığı için alınmayan değer
 */
export function buildPanels(P, list, ctx) {
  const take = P.boards.filter((B) => B.take), stats = { boards: take.length, circuits: 0, numbered: 0, waiting: 0 }, fail = (error) => ({ panels: [], error, stats });
  if (!take.length) return fail(t('Alınacak pano seçilmedi'));
  const names = new Map();
  for (const B of take) {
    const n = val(B.name);
    if (!n) return fail(t('Adı okunamayan ya da onaylanmayan pano var: önce adını onaylayın ya da yazın'));
    if (names.has(boardKey(n))) return fail(t('Aynı adlı iki pano seçili: {name}. Birinin işaretini kaldırın ya da adını değiştirin.', { name: n }));
    names.set(boardKey(n), B);
  }
  const old = new Map(take.map((B) => [B, existingOf(B, list)])), made = new Map(), diffs = new Map(take.map((B) => [B, compareBoard(B, list)]));
  const known = (n) => { const B = names.get(boardKey(n)); if (B) return old.get(B)?.name || val(B.name); const p = byKey(list, n); return p && !untouched(p) ? p.name : null; };
  for (const B of take) {
    const was = old.get(B), p = was ? structuredClone(was) : newBoard(val(B.name), ctx), C = diffs.get(B);
    p.feeder ||= {};
    for (const k of HEAD_KEYS) {
      let c = B.head[k];
      if (c.state === 'ask') stats.waiting++;
      if (k === 'parent' && accepted(c)) { const n = known(c.v); if (!n || n === p.name) continue; c = { ...c, v: n }; } // üst pano projede olmayacaksa bağ kurulmaz
      if (was && picked(B, k, C.head[k]) !== 'read') continue;
      put(FEEDER.has(k) ? p.feeder : p, k, c, ctx, !was);
    }
    made.set(B, p);
  }
  const taken = [...made.values()], cyc = panelTopology([...(list || []).filter((p) => !taken.some((q) => q.name === p.name)), ...taken]).cycles;
  if (cyc.length) return fail(t('Pano besleme döngüsü: {v1}', { v1: [...cyc[0], cyc[0][0]].join(' → ') }));
  for (const B of take) {
    const p = made.get(B), was = old.get(B), C = diffs.get(B), seen = new Set(), used = new Set([...p.circuits.map((c) => String(c.no)), ...B.rows.map((r) => val(r.cells.no)).filter((x) => x != null)]);
    for (const r of B.rows) {
      const kid = P.boards.find((x) => x.id === r.feedTo), kn = kid ? val(kid.name) : r.feed?.v, kp = made.get(kid) || (kn && (made.get(names.get(boardKey(kn))) || byKey(list, kn)));
      if (kp && kp.parent === p.name) continue; // gücü ağaçtan gelir; bağlanmayan alt panonun çıkışı yük olarak kalır
      for (const k of ROW_KEYS) if (r.cells[k].state === 'ask') stats.waiting++;
      const c = C?.rows[r.id].c;
      if (c) {
        const q = p.circuits[was.circuits.indexOf(c)];
        for (const [k, st] of Object.entries(C.rows[r.id].cells)) if (picked(B, `${r.id}/${k}`, st) === 'read') put(q, k, r.cells[k], ctx, false);
        seen.add(String(c.no));
        continue;
      }
      let no = val(r.cells.no);
      if (no == null || seen.has(no)) { no = freeNo(used); stats.numbered++; }
      seen.add(no);
      p.circuits.push(circuitOf(r, no, ctx)); stats.circuits++;
    }
  }
  return { panels: taken, error: null, stats };
}

/** Projedeki tek pano, dokunulmamış boş panoysa (açılıştaki TP-1) adı: öneri onun yerini alır */
export const emptyStart = (project) => { const L = project?.list || []; return L.length === 1 && untouched(L[0]) && !Object.values(project.ext || {}).some((x) => x?.panels && Object.hasOwn(x.panels, L[0].name)) ? L[0].name : null; };
