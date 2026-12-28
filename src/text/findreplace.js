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
//   DIM      DIMENSION.text (ölçü metni geçersiz kılması; '<>' ölçülen değerdir, aranmaz/bozulmaz). Ölçü *D bloğundan
//            çiziliyorsa bloktaki yazı da değişir (bloğun kopyasında: *D blokları kopyalanan ölçülerce paylaşılır)
//   MLEADER  MLEADER/MULTILEADER.textContent    (MTEXT kodları)
//   TABLE    ACAD_TABLE.cells[i].text ve tablo bloğu (*T ya da ızgara görünümlü *U) içindeki TEXT/MTEXT
import { parseMText, cellsPlain, spliceCells, serializeMText, editMTextPlain } from './mtext.js';
import { parseText, serializeText, spliceTextCells, editTextPlain } from './textcodes.js';
import { refitText } from './dtext.js';
import { cellRef } from '../table/model.js';
import { rebuildBlockRefs } from '../arrays.js';
import { textWidth, cleanText } from '../geometry.js';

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
const measureText = (s, h) => textWidth(cleanText(s), h);

const TABLE_CONTENT = new Set(['LINE', 'LWPOLYLINE', 'MTEXT', 'TEXT', 'HATCH', 'SOLID', 'INSERT']);
/** Blok içeriği tablo ızgarası mı: yatay + düşey en az 5 çizgi ve ızgaranın içinde yazılar, başka tür nesne yok */
function looksLikeTable(ents) {
  let hor = 0, ver = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const texts = [];
  const seg = (a, b) => {
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y), eps = 1e-6 * Math.max(1, dx, dy);
    if (dy <= eps && dx > eps) hor++; else if (dx <= eps && dy > eps) ver++; else return;
    x0 = Math.min(x0, a.x, b.x); x1 = Math.max(x1, a.x, b.x); y0 = Math.min(y0, a.y, b.y); y1 = Math.max(y1, a.y, b.y);
  };
  for (const e of ents || []) {
    if (!e || !TABLE_CONTENT.has(e.type)) return false;
    if (e.type === 'LINE' && e.startPoint && e.endPoint) seg(e.startPoint, e.endPoint);
    else if (e.type === 'LWPOLYLINE') { const v = e.vertices || []; for (let i = 1; i < v.length; i++) seg(v[i - 1], v[i]); if ((e.flag & 1) && v.length > 2) seg(v[v.length - 1], v[0]); }
    else if (e.type === 'MTEXT' && e.insertionPoint) texts.push(e.insertionPoint);
    else if (e.type === 'TEXT' && e.startPoint) texts.push(e.startPoint);
  }
  const pad = 1e-3 * Math.max(1, x1 - x0, y1 - y0);
  return hor >= 2 && ver >= 2 && hor + ver >= 5 && texts.length > 0 && texts.every((p) => p.x >= x0 - pad && p.x <= x1 + pad && p.y >= y0 - pad && p.y <= y1 + pad);
}
/**
 * INSERT bir tablo mu: *T… blokları, _table işaretli eklemeler ya da ızgara görünümlü *U… blokları.
 * *U adı tek başına yetmez: dinamik blok başvuruları, MLEADER içeriği ve dönüştürülmüş nesneler de *U kullanır.
 */
export function isTableInsert(doc, e) {
  if (e?.type !== 'INSERT' || typeof e.name !== 'string') return false;
  if (/^\*T\d+$/i.test(e.name) || e._table === true) return true;
  return /^\*U\d+$/i.test(e.name) && looksLikeTable(doc?.blocks?.get(e.name)?.entities);
}
/** Ölçü kendi özelliklerinden değil *D bloğundan mı çiziliyor (geometry.js tess ile aynı koşul) */
export const isBlockDim = (doc, e) => !e?._native && !!(e?.name && doc?.blocks?.has(e.name));

/**
 * Belgedeki aranabilir metin girdileri.
 * @param doc  CadDocument benzeri ({ order, items: Map(id → {e}), blocks: Map })
 * @param opts { kinds?: string[], ids?: Iterable<id> (yalnız bunlar; ör. seçim), includeEmpty?: boş metinler de
 *   (öznitelik / tablo penceresi: boş değer doldurulabilsin) }
 * @returns [{ id, kind, path, codec, raw, plain, label }]
 */
export function collectEntries(doc, { kinds = KINDS, ids = null, includeEmpty = false } = {}) {
  const want = new Set(kinds);
  const only = ids ? new Set(ids) : null;
  const out = [];
  const add = (id, kind, path, codec, raw, label) => {
    if (typeof raw !== 'string' || (!raw && !includeEmpty)) return;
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
        if (want.has('ATTRIB')) (e.attribs || []).forEach((a, i) => add(id, 'ATTRIB', { attr: i }, 'text', includeEmpty ? attrText(a) ?? '' : attrText(a), `${e.name}/${a.tag ?? i}`));
        if (want.has('TABLE') && e._tbl) { // r5/tablo: modelli tablo — formül hücresinin sonucu aranmaz (değiştirilemez), kilitli hücre atlanır
          e._tbl.cells.forEach((row, r) => row.forEach((x, c) => { if (x?.t && !x.f && !x.lk) add(id, 'TABLE', { tr: r, tc: c }, 'mtext', x.t, cellRef(r, c)); }));
          break;
        }
        if (want.has('TABLE') && !seenBlocks.has(e.name) && isTableInsert(doc, e)) {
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
/**
 * Uzunluk koruyan küçük harf (eşleşme konumları özgün metinle hizalı kalır). I, İ, ı ve i tek harfe katlanır: çizimlerde
 * Türkçe metin ve Latin marka / İngilizce etiketler yan yanadır (SIEMENS ↔ siemens, İSTANBUL ↔ istanbul, IŞIK ↔ ışık).
 */
export function foldCase(s) {
  let o = '';
  for (const ch of s) { const l = ch.toLocaleLowerCase('tr'); o += ch === 'I' || ch === 'İ' || ch === 'ı' ? 'i' : l.length === ch.length ? l : ch; }
  return o;
}

/**
 * Arama deseni (RegExp, global). opts: { matchCase, wholeWord, wildcards (* ?), regex }
 * Büyük/küçük harf duyarsız aramada metin ve desen foldCase ile katlanır (I/İ/ı/i eş).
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

/** Bir düz metindeki eşleşmeler [{start, end, text}]; guards: dokunulmayacak aralıklar [[a, b]] (ölçüde '<>') */
export function findInPlain(plain, matcher, matchCase = false, guards = []) {
  if (!matcher) return [];
  const hay = matchCase ? plain : foldCase(plain);
  const out = [];
  matcher.lastIndex = 0;
  let m;
  while ((m = matcher.exec(hay))) {
    if (m[0].length === 0) { matcher.lastIndex++; continue; }
    const g = guards.find(([a, b]) => m.index < b && m.index + m[0].length > a);
    if (g) { matcher.lastIndex = g[1]; continue; } // korunan aralığın ardından sürdür
    out.push({ start: m.index, end: m.index + m[0].length, text: plain.slice(m.index, m.index + m[0].length) });
  }
  return out;
}

/** Ölçü metnindeki '<>' (ölçülen değer) konumları */
const dimGuards = (plain) => [...plain.matchAll(/<>/g)].map((m) => [m.index, m.index + 2]);

/**
 * Belgede arama. @returns [{ entry, start, end, text, context }]
 */
export function findInDoc(doc, query, opts = {}) {
  const matcher = buildMatcher(query, opts);
  if (!matcher) return [];
  const res = [];
  for (const entry of collectEntries(doc, opts)) {
    for (const m of findInPlain(entry.plain, matcher, !!opts.matchCase, entry.kind === 'DIM' ? dimGuards(entry.plain) : [])) {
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
 * Bloktan çizilen ölçüde bloktaki yazı bulunamazsa ölçü de değiştirilmez (skipped: bu yüzden atlanan eşleşme sayısı);
 * aksi halde nesne ile çizim ayrışırdı. addBlocks: değişen ölçülerin yeni *D blokları.
 * tables: hücrelerine ayrılamayan (_tlost) tabloda atlanan eşleşme sayısı; cells: kilitli ya da formüllü hücrede atlanan.
 * @returns {{ entities: Map<id, newEntity>, blocks: Map<name, newEntities[]>, addBlocks: Map<name, block>, count, locked, skipped, tables }}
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
  const addBlocks = new Map();
  let count = 0, locked = 0, skipped = 0, tables = 0, cells = 0;
  const entOf = (id) => { if (!entities.has(id)) entities.set(id, structuredClone(doc.items.get(id).e)); return entities.get(id); };
  const blkOf = (name) => { if (!blocks.has(name)) blocks.set(name, structuredClone(doc.blocks.get(name).entities || [])); return blocks.get(name); };
  for (const { entry, list } of byEntry.values()) {
    const item = doc.items.get(entry.id);
    if (!item || (entry.path.block && !doc.blocks?.has(entry.path.block))) continue; // arama sonrası silinmiş
    if (doc.isLocked?.(item)) { locked += list.length; continue; }
    if (entry.path.tr != null && cellFixed(item.e, entry.path)) { cells += list.length; continue; } // arama sonrası kilitlenmiş / formül yazılmış
    if (entry.path.block && item.e._tlost) { tables += list.length; continue; } // DXF'e kaynaktaki ACAD_TABLE yazılır: yalnız çizimi değiştirmek kayıtta kaybolurdu
    const codec = codecs[entry.codec];
    // güncel ham metin (aynı girdide önceki yamalar varsa onların üstüne)
    const cur = readRaw(entry, entOf, blkOf);
    if (cur == null) continue;
    let st = codec.parse(cur);
    if (cellsPlain(st.cells) !== entry.plain) continue; // arama sonrası metin değişmiş: atla (güvenli)
    const e0 = item.e, viaBlock = entry.kind === 'DIM' && isBlockDim(doc, e0);
    const bt = viaBlock ? dimBlockText(doc.blocks.get(e0.name), entry.plain) : null;
    if (viaBlock && !bt) { skipped += list.length; entities.delete(entry.id); continue; }
    const sorted = [...list].sort((a, b) => b.start - a.start); // sondan başa: konumlar kaymaz
    let lastStart = Infinity;
    for (const m of sorted) {
      if (m.end > lastStart) continue; // çakışan eşleşme
      const rep = typeof replacement === 'function' ? replacement(m) : replacementFor(m, String(replacement ?? ''), opts, matcher || /(?:)/g);
      st = codec.splice(st, m.start, m.end, rep);
      if (bt) bt.st = bt.codec.splice(bt.st, bt.at(m.start), bt.at(m.end), rep);
      lastStart = m.start; count++;
    }
    writeRaw(entry, codec.write(st), entOf, blkOf);
    if (bt) {
      const src = doc.blocks.get(e0.name), name = freshDimBlock(doc, addBlocks);
      const ents = structuredClone(src.entities);
      ents[bt.index].text = bt.codec.write(bt.st);
      const nb = { ...src, name, entities: ents };
      delete nb.handle; // yeni blok: dosyada kendi tutamacını alır
      addBlocks.set(name, nb);
      entOf(entry.id).name = name;
    }
  }
  if (!count) return { entities: new Map(), blocks: new Map(), addBlocks: new Map(), count: 0, locked, skipped, tables, cells }; // boş geri alma adımı oluşmasın
  return { entities, blocks, addBlocks, count, locked, skipped, tables, cells };
}

function freshDimBlock(doc, taken) {
  let n = 0;
  for (const k of [...doc.blocks.keys(), ...taken.keys()]) { const m = /^\*D(\d+)$/i.exec(k); if (m) n = Math.max(n, +m[1]); }
  return `*D${n + 1}`;
}

/**
 * Ölçü bloğunda, geçersiz kılma metnini gösteren yazı ('<>' yerine ölçülen değer yazılıdır).
 * @returns {{ index, codec, st, at(pos) }|null}  at: geçersiz kılma metnindeki konum → blok yazısındaki konum
 */
function dimBlockText(block, plain) {
  const re = new RegExp(`^${plain.split('<>').map((s) => s.replace(RE_ESC, '\\$&')).join('([^\\n]*?)')}$`);
  const guards = dimGuards(plain);
  for (const [index, be] of (block?.entities || []).entries()) {
    if ((be?.type !== 'MTEXT' && be?.type !== 'TEXT') || typeof be.text !== 'string') continue;
    const codec = codecs[be.type === 'MTEXT' ? 'mtext' : 'text'], st = codec.parse(be.text);
    const m = re.exec(cellsPlain(st.cells));
    if (m) return { index, codec, st, at: (pos) => guards.reduce((p, g, i) => (g[1] <= pos ? p + m[i + 1].length - 2 : p), pos) };
  }
  return null;
}

/** Tablo hücresi elle değiştirilemez: kilitli ya da formüllü */
const cellFixed = (e, p) => { const x = e._tbl?.cells[p.tr]?.[p.tc]; return !!(x?.lk || x?.f); };

function readRaw(entry, entOf, blkOf) {
  const p = entry.path;
  if (p.block) return blkOf(p.block)[p.index]?.text ?? null;
  const e = entOf(entry.id);
  if (p.field) return e[p.field] ?? null;
  if (p.attr != null) { const a = e.attribs?.[p.attr]; return a ? attrText(a) ?? '' : null; }
  if (p.cell != null) return e.cells?.[p.cell]?.text ?? null;
  if (p.tr != null) return cellFixed(e, p) ? null : e._tbl?.cells[p.tr]?.[p.tc]?.t ?? null;
  return null;
}
function writeRaw(entry, raw, entOf, blkOf) {
  const p = entry.path;
  if (p.block) { const be = blkOf(p.block)[p.index]; if (be) { be.text = raw; if (be.type === 'TEXT') refitText(be, measureText); } return; }
  const e = entOf(entry.id);
  if (p.field) { e[p.field] = raw; if (e.type === 'TEXT') refitText(e, measureText); }
  else if (p.attr != null) { const a = e.attribs?.[p.attr]; if (a) { const t = a.text && typeof a.text === 'object' ? a.text : a; t.text = raw; refitText(t, measureText); } }
  else if (p.cell != null) { const c = e.cells?.[p.cell]; if (c) c.text = raw; }
  else if (p.tr != null) { const c = e._tbl?.cells[p.tr]?.[p.tc]; if (c) { c.t = raw; delete c.fd; } } // blok: src/table/hooks.js işlem kancası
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
  if (patch.addBlocks?.size) { // değişen ölçülerin yeni *D blokları: nesneler uygulanmadan önce tanımlı olmalı
    const add = [...patch.addBlocks], prev = hooks;
    const put = () => { for (const [n, b] of add) doc.blocks.set(n, b); };
    put();
    hooks = { undo: () => { prev?.undo(); for (const [n] of add) doc.blocks.delete(n); }, redo: () => { put(); prev?.redo(); rebuildBlockRefs(doc, add.map(([n]) => n)); } };
  }
  if (!changes.length && !hooks) return 0;
  doc.commit(label, changes, hooks);
  return changes.length + names.length;
}
