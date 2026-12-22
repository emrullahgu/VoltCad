// Ü3.7 Yazı — BUL / DEĞİŞTİR: yazı, öznitelik, ölçü, tablo ve çok satırlı not metinlerinde arama ve biçimi koruyan değiştirme.
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Saf modül (DOM yok). Belge ile yalnız okuma yapılır; değiştirme sonucu "yama" olarak döner, uygulamayı çağıran yapar
// (tek geri alma adımı: src/ext/textedit.js). Ayrıntı: docs/features/text-editor.md
//
// Metin kaynakları (kind):
//   TEXT     TEXT.text                          (TEXT kodları: %%u %%d …)
//   MTEXT    MTEXT.text                         (MTEXT biçim kodları korunur)
//   ATTRIB   INSERT.attribs[i].text             (TEXT kodları)
//   DIM      DIMENSION.text (ölçü metni geçersiz kılması; '<>' ölçülen değerdir, aranmaz/bozulmaz)
//   MLEADER  MLEADER/MULTILEADER.textContent    (MTEXT kodları)
//   TABLE    ACAD_TABLE.cells[i].text ve tablo bloğu (*T / *U anonim blok) içindeki TEXT/MTEXT
import { parseMText, cellsPlain, spliceCells, serializeMText, editMTextPlain } from './mtext.js';
import { parseText, serializeText, spliceTextCells, editTextPlain } from './textcodes.js';
import { rebuildBlockRefs } from '../arrays.js';

export const KINDS = Object.freeze(['TEXT', 'MTEXT', 'ATTRIB', 'DIM', 'MLEADER', 'TABLE']);

const codecs = {
  mtext: {
    parse: (s) => { const p = parseMText(s); return { cells: p.cells, pp0: p.pp0 }; },
    splice: (st, a, b, str) => ({ ...st, cells: spliceCells(st.cells, a, b, str, { inherit: 'first' }) }),
    write: (st) => serializeMText(st.cells, st.pp0),
  },
  text: {
    parse: (s) => ({ cells: parseText(s) }),
    splice: (st, a, b, str) => ({ cells: spliceTextCells(st.cells, a, b, str, { inherit: 'first' }) }),
    write: (st) => serializeText(st.cells),
  },
};

const attrText = (a) => (a && typeof a.text === 'object' ? a.text?.text : a?.text);
const isTableBlockName = (n) => typeof n === 'string' && /^\*[TU]\d+$/i.test(n);

/**
 * Belgedeki aranabilir metin girdileri.
 * @param doc  CadDocument benzeri ({ order, items: Map(id → {e}), blocks: Map })
 * @param opts { kinds?: string[], ids?: Iterable<id> (yalnız bunlar; ör. seçim) }
 * @returns [{ id, kind, path, codec, raw, plain, label }]
 */
export function collectEntries(doc, { kinds = KINDS, ids = null } = {}) {
  const want = new Set(kinds);
  const only = ids ? new Set(ids) : null;
  const out = [];
  const add = (id, kind, path, codec, raw, label) => {
    if (typeof raw !== 'string' || !raw) return;
    const plain = cellsPlain(codecs[codec].parse(raw).cells);
    out.push({ id, kind, path, codec, raw, plain, label });
  };
  const seenBlocks = new Set();
  for (const id of doc.order || [...doc.items.keys()]) {
    if (only && !only.has(id)) continue;
    const e = doc.items.get(id)?.e;
    if (!e) continue;
    switch (e.type) {
      case 'TEXT': if (want.has('TEXT')) add(id, 'TEXT', { field: 'text' }, 'text', e.text, 'TEXT'); break;
      case 'MTEXT': if (want.has('MTEXT')) add(id, 'MTEXT', { field: 'text' }, 'mtext', e.text, 'MTEXT'); break;
      case 'MLEADER': case 'MULTILEADER': if (want.has('MLEADER')) add(id, 'MLEADER', { field: 'textContent' }, 'mtext', e.textContent, 'MLEADER'); break;
      case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION':
        if (want.has('DIM') && typeof e.text === 'string' && e.text && e.text !== '<>') add(id, 'DIM', { field: 'text' }, 'mtext', e.text, e.type);
        break;
      case 'ACAD_TABLE':
        if (want.has('TABLE')) (e.cells || []).forEach((c, i) => { if (c && typeof c.text === 'string') add(id, 'TABLE', { cell: i }, 'mtext', c.text, `ACAD_TABLE[${i}]`); });
        break;
      case 'INSERT':
        if (want.has('ATTRIB')) (e.attribs || []).forEach((a, i) => add(id, 'ATTRIB', { attr: i }, 'text', attrText(a), `${e.name}/${a.tag ?? i}`));
        if (want.has('TABLE') && isTableBlockName(e.name) && !seenBlocks.has(e.name)) {
          seenBlocks.add(e.name); // aynı tablo bloğu birden çok kez eklenmişse bir kez listelenir
          const b = doc.blocks?.get(e.name);
          (b?.entities || []).forEach((be, k) => {
            if (be?.type === 'MTEXT') add(id, 'TABLE', { block: e.name, index: k }, 'mtext', be.text, `${e.name}#${k}`);
            else if (be?.type === 'TEXT') add(id, 'TABLE', { block: e.name, index: k }, 'text', be.text, `${e.name}#${k}`);
          });
        }
        break;
      default: break;
    }
  }
  return out;
}

const RE_ESC = /[.*+?^${}()|[\]\\]/g;
/** Türkçe duyarlı, uzunluk koruyan küçük harf (eşleşme konumları özgün metinle hizalı kalır) */
export function foldCase(s) {
  let o = '';
  for (const ch of s) { const l = ch.toLocaleLowerCase('tr'); o += l.length === ch.length ? l : ch; }
  return o;
}

/**
 * Arama deseni (RegExp, global). opts: { matchCase, wholeWord, wildcards (* ?), regex }
 * Büyük/küçük harf duyarsız aramada metin ve desen foldCase ile katlanır (Türkçe İ/ı doğru).
 */
export function buildMatcher(query, { matchCase = false, wholeWord = false, wildcards = false, regex = false } = {}) {
  const q = String(query ?? '');
  if (!q) return null;
  let src;
  // kaçışlar katlanmaz: \D küçültülürse \d olur ve anlam tersine döner
  if (regex) src = matchCase ? q : q.replace(/\\(?:[pP]\{[^}]*\}|.)|[^\\]+/gs, (x) => (x[0] === '\\' ? x : foldCase(x)));
  else {
    const base = matchCase ? q : foldCase(q);
    const chars = [...base];
    // * herhangi bir dizi (satır içinde; sonda açgözlü, arada tembel), ? tek karakter
    src = wildcards ? chars.map((c, i) => (c === '*' ? (i === chars.length - 1 ? '[^\\n]*' : '[^\\n]*?') : c === '?' ? '[^\\n]' : c.replace(RE_ESC, '\\$&'))).join('') : base.replace(RE_ESC, '\\$&');
  }
  if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(src, 'gu'); } catch { return null; }
}

/** Bir düz metindeki eşleşmeler [{start, end, text}] */
export function findInPlain(plain, matcher, matchCase = false) {
  if (!matcher) return [];
  const hay = matchCase ? plain : foldCase(plain);
  const out = [];
  matcher.lastIndex = 0;
  let m;
  while ((m = matcher.exec(hay))) {
    if (m[0].length === 0) { matcher.lastIndex++; continue; }
    out.push({ start: m.index, end: m.index + m[0].length, text: plain.slice(m.index, m.index + m[0].length) });
  }
  return out;
}

/**
 * Belgede arama. @returns [{ entry, start, end, text, context }]
 */
export function findInDoc(doc, query, opts = {}) {
  const matcher = buildMatcher(query, opts);
  if (!matcher) return [];
  const res = [];
  for (const entry of collectEntries(doc, opts)) {
    for (const m of findInPlain(entry.plain, matcher, !!opts.matchCase)) {
      const a = Math.max(0, m.start - 20), b = Math.min(entry.plain.length, m.end + 20);
      res.push({ entry, ...m, context: (a > 0 ? '…' : '') + entry.plain.slice(a, b).replace(/\n/g, ' ⏎ ') + (b < entry.plain.length ? '…' : '') });
    }
  }
  return res;
}

/** Değiştirme metni: düzenli ifadede $1… grupları açılır */
function replacementFor(m, replacement, opts, matcher) {
  if (!opts.regex) return replacement;
  // bütün metinde, eşleşme konumunda yeniden çalıştırılır: ileri / geri bakış ve sözcük sınırı bağlamı görür
  const plain = m.entry.plain, hay = opts.matchCase ? plain : foldCase(plain);
  const re = new RegExp(matcher.source, 'udy');
  re.lastIndex = m.start;
  const mm = re.exec(hay);
  if (!mm) return replacement;
  // grup değerleri özgün (katlanmamış) metinden, konumlarıyla alınır (foldCase uzunluğu korur)
  return replacement.replace(/\$(\d)/g, (_, d) => { const ix = mm.indices?.[+d]; return ix ? plain.slice(ix[0], ix[1]) : ''; });
}

/**
 * Değiştirme yaması. matches: findInDoc sonucunun (tamamı ya da seçilen alt kümesi).
 * Kilitli katmandaki ve aramadan sonra silinmiş nesneler atlanır (locked: kilit yüzünden atlanan eşleşme sayısı).
 * @returns {{ entities: Map<id, newEntity>, blocks: Map<name, newEntities[]>, count, locked }}
 *   Giriş belgesi değişmez; dönen nesneler kopyadır.
 */
export function buildReplacePatch(doc, matches, replacement, opts = {}) {
  const matcher = buildMatcher(opts.query ?? matches[0]?.text ?? '', opts);
  const byEntry = new Map();
  for (const m of matches) {
    const key = `${m.entry.id}|${JSON.stringify(m.entry.path)}`;
    if (!byEntry.has(key)) byEntry.set(key, { entry: m.entry, list: [] });
    byEntry.get(key).list.push(m);
  }
  const entities = new Map(), blocks = new Map();
  let count = 0, locked = 0;
  const entOf = (id) => { if (!entities.has(id)) entities.set(id, structuredClone(doc.items.get(id).e)); return entities.get(id); };
  const blkOf = (name) => { if (!blocks.has(name)) blocks.set(name, structuredClone(doc.blocks.get(name).entities || [])); return blocks.get(name); };
  for (const { entry, list } of byEntry.values()) {
    const item = doc.items.get(entry.id);
    if (!item || (entry.path.block && !doc.blocks?.has(entry.path.block))) continue; // arama sonrası silinmiş
    if (doc.isLocked?.(item)) { locked += list.length; continue; }
    const codec = codecs[entry.codec];
    // güncel ham metin (aynı girdide önceki yamalar varsa onların üstüne)
    const cur = readRaw(entry, entOf, blkOf);
    if (cur == null) continue;
    let st = codec.parse(cur);
    if (cellsPlain(st.cells) !== entry.plain) continue; // arama sonrası metin değişmiş: atla (güvenli)
    const sorted = [...list].sort((a, b) => b.start - a.start); // sondan başa: konumlar kaymaz
    let lastStart = Infinity;
    for (const m of sorted) {
      if (m.end > lastStart) continue; // çakışan eşleşme
      st = codec.splice(st, m.start, m.end, replacementFor(m, String(replacement ?? ''), opts, matcher || /(?:)/g));
      lastStart = m.start; count++;
    }
    writeRaw(entry, codec.write(st), entOf, blkOf);
  }
  if (!count) return { entities: new Map(), blocks: new Map(), count: 0, locked }; // boş geri alma adımı oluşmasın
  return { entities, blocks, count, locked };
}

function readRaw(entry, entOf, blkOf) {
  const p = entry.path;
  if (p.block) return blkOf(p.block)[p.index]?.text ?? null;
  const e = entOf(entry.id);
  if (p.field) return e[p.field] ?? null;
  if (p.attr != null) return attrText(e.attribs?.[p.attr]) ?? null;
  if (p.cell != null) return e.cells?.[p.cell]?.text ?? null;
  return null;
}
function writeRaw(entry, raw, entOf, blkOf) {
  const p = entry.path;
  if (p.block) { const be = blkOf(p.block)[p.index]; if (be) be.text = raw; return; }
  const e = entOf(entry.id);
  if (p.field) e[p.field] = raw;
  else if (p.attr != null) { const a = e.attribs?.[p.attr]; if (a) { if (a.text && typeof a.text === 'object') a.text.text = raw; else a.text = raw; } }
  else if (p.cell != null) { const c = e.cells?.[p.cell]; if (c) c.text = raw; }
}

/**
 * Girdi düzenlemeleri yaması (fark tabanlı: değişmeyen kısımların biçimi korunur). edits: [{ entry, plain }]
 * Aynı nesnenin birden çok girdisi (ör. tablo hücreleri, öznitelikler) tek kopyada birleşir.
 */
export function buildEditsPatch(doc, edits) {
  const entities = new Map(), blocks = new Map();
  const entOf = (id) => { if (!entities.has(id)) entities.set(id, structuredClone(doc.items.get(id).e)); return entities.get(id); };
  const blkOf = (name) => { if (!blocks.has(name)) blocks.set(name, structuredClone(doc.blocks.get(name).entities || [])); return blocks.get(name); };
  let count = 0;
  for (const { entry, plain } of edits) {
    if (plain == null || plain === entry.plain) continue;
    const cur = readRaw(entry, entOf, blkOf);
    if (cur == null) continue;
    const next = entry.codec === 'mtext' ? editMTextPlain(cur, plain) : editTextPlain(cur, plain);
    if (next === cur) continue;
    writeRaw(entry, next, entOf, blkOf);
    count++;
  }
  if (!count) return { entities: new Map(), blocks: new Map(), count: 0 };
  return { entities, blocks, count };
}
/** Tek girdi düzenlemesi */
export const buildEditPatch = (doc, entry, newPlain) => buildEditsPatch(doc, [{ entry, plain: newPlain }]);

/**
 * Yamayı belgeye tek geri alma adımı olarak uygular (nesneler + tablo blokları).
 * Blok yaması blok tanımını değiştirir ve ona başvuran INSERT'leri yeniden kurar; geri al / yinele blokları da döndürür.
 * @returns {number} değişen nesne + blok sayısı
 */
export function applyTextPatch(doc, patch, label) {
  const changes = [];
  for (const [id, e] of patch.entities || []) if (doc.items.has(id)) changes.push({ id, before: structuredClone(doc.items.get(id).e), after: e });
  let hooks = null;
  const names = [...(patch.blocks?.keys() || [])].filter((n) => doc.blocks.has(n));
  if (names.length) {
    const olds = new Map(), news = new Map();
    for (const n of names) { const b = doc.blocks.get(n); olds.set(n, b); news.set(n, { ...b, entities: patch.blocks.get(n) }); }
    const put = (m) => { for (const [n, b] of m) doc.blocks.set(n, b); rebuildBlockRefs(doc, names); };
    put(news);
    hooks = { undo: () => put(olds), redo: () => put(news) };
  }
  if (!changes.length && !hooks) return 0;
  doc.commit(label, changes, hooks);
  return changes.length + names.length;
}
