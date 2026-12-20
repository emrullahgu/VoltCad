// Dokunmatik komut paleti ve seçenek çipleri: saf mantık (DOM yok). Ayrıntı: docs/features/touch-palette.md
// Arayüz src/ext/touchpalette.js'te; testler tests/touch-palette.test.js.
//
// İçerik:
//   foldTr(s)                      Türkçe duyarlı katlama: İ/I/ı/i → i, ç→c, ğ→g, ö→o, ş→s, ü→u, aksanlar (â, î, é …) atılır.
//                                  Yerel ayardan bağımsızdır (toLocaleLowerCase kullanılmaz): her makinede aynı sonuç.
//   buildEntries({...})            komut tablolarından (çekirdek, eklenti, menü, LISP, kullanıcı takma adı) palet girdileri
//   searchEntries(entries, q, o)   puanlama + tutarlı sıralama (puan → son kullanım → kısa ad → katlanmış ad → kimlik)
//   createReviewFilter(policy)     inceleme modunda izin verilen girdiler (varsayılan RET; yalnız salt okunur komutlar)
//   parsePromptOptions(prompt)     komut istemindeki [K=Kapat / R=Referans] <K> seçeneklerini çip listesine çevirir
//   pushRecent(list, id, max)      son kullanılanlar listesi (yalnız yerel depo; makineden çıkmaz)
//
// Dayanak: WAI-ARIA APG Combobox deseni (liste açılır kutulu birleşik kutu); WCAG 2.2 2.1.1 (klavye), 4.1.2 (ad, rol, değer).

const TR_FOLD = Object.freeze({
  İ: 'i', I: 'i', ı: 'i', i: 'i',
  Ç: 'c', ç: 'c', Ğ: 'g', ğ: 'g', Ö: 'o', ö: 'o', Ş: 's', ş: 's', Ü: 'u', ü: 'u',
  ß: 'ss', Æ: 'ae', æ: 'ae', Ø: 'o', ø: 'o', Œ: 'oe', œ: 'oe', Ł: 'l', ł: 'l', Đ: 'd', đ: 'd',
});

/**
 * Arama için katlama. Türkçe büyük/küçük harf tuzakları:
 *  - 'İ'.toLowerCase() → 'i̇' (i + U+0307 birleşik nokta) olur; burada doğrudan 'i'.
 *  - 'I'.toLowerCase() → 'i' (Türkçede 'ı' olmalı); kullanıcı ASCII yazabildiği için ikisi de 'i'ye katlanır.
 *  - Ayrık yazılmış 'I' + U+0307 önce NFC ile 'İ'ye birleşir.
 * Boşluklar teke indirilir, baştaki/sondaki boşluk atılır.
 */
export function foldTr(s) {
  let out = '';
  for (const ch of String(s ?? '').normalize('NFC')) out += TR_FOLD[ch] ?? ch;
  return out.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Katlanmış metni sözcüklere böler (harf/rakam dışı her şey ayırıcıdır). */
export function foldWords(s) { return foldTr(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean); }

/** Yerelden bağımsız, kod birimi sırasıyla karşılaştırma (sıralama her makinede aynı olsun diye). */
export function cmpStr(a, b) { return a < b ? -1 : a > b ? 1 : 0; }

const cmpAlias = (a, b) => a.length - b.length || cmpStr(a, b);

/**
 * Palet girdilerini kurar.
 * @param {object} src
 * @param {Record<string,string>} [src.core]        çekirdek takma ad → araç adı (editor.js COMMANDS)
 * @param {Record<string,string>} [src.ext]         eklenti takma ad → araç adı (ext-api registry.commands)
 * @param {Record<string,string>} [src.labels]      araç adı → (çevrilmiş) açıklama
 * @param {Record<string,string>} [src.labelsSrc]   araç adı → Türkçe kaynak açıklama (her dilde Türkçe arama için)
 * @param {Array<{label:string, kbd?:string, run?:Function}>} [src.menu]  "Araçlar" menüsü öğeleri
 * @param {string[]} [src.lisp]                     LISP komutları ('C:ADI' ya da 'ADI')
 * @param {Record<string,string>} [src.userAliases] kullanıcı takma adı → komut (ALIASEDIT)
 * @param {Record<string,string>} [src.extraLabels] takma ad → açıklama (ör. APPLOAD: 'LISP yükle'; araç adı yoksa)
 * @returns {Array<Entry>} Entry = {id, name, aliases[], primary, label, source, action?, keys}
 */
export function buildEntries(src = {}) {
  const { core = {}, ext = {}, labels = {}, labelsSrc = {}, menu = [], lisp = [], userAliases = {}, extraLabels = {} } = src;
  const byName = new Map();
  const add = (alias, name, source) => {
    const A = String(alias ?? '').trim().toUpperCase();
    const N = String(name ?? '').trim();
    if (!A || !N || /\s/.test(A)) return;
    let e = byName.get(N);
    if (!e) { e = { name: N, aliases: new Set(), source }; byName.set(N, e); }
    e.aliases.add(A);
    if (source === 'core') e.source = 'core';
  };
  for (const [a, n] of Object.entries(core)) add(a, n, 'core');
  for (const [a, n] of Object.entries(ext)) add(a, n, 'ext');
  // kullanıcı takma adı: hedef bilinen bir komutsa ona eklenir (aranabilir), değilse atlanır
  const aliasToName = new Map();
  for (const e of byName.values()) for (const a of e.aliases) aliasToName.set(a, e.name);
  for (const [ua, target] of Object.entries(userAliases)) {
    const n = aliasToName.get(String(target ?? '').toUpperCase());
    if (n) add(ua, n, byName.get(n).source);
  }
  for (const [a, d] of Object.entries(extraLabels)) {
    const A = String(a).toUpperCase();
    if (!aliasToName.has(A) && !byName.has(A)) { add(A, A, 'core'); byName.get(A).label = d; }
  }
  for (const raw of lisp) {
    const s = String(raw ?? '').toUpperCase().replace(/^C:/, '');
    if (!s || aliasToName.has(s)) continue;
    const name = 'lisp:' + s;
    add(s, name, 'lisp');
  }
  const out = [];
  for (const e of byName.values()) {
    const aliases = [...e.aliases].sort(cmpAlias);
    out.push({ id: e.source === 'lisp' ? e.name : 'cmd:' + e.name, name: e.name, aliases, primary: aliases[0], label: labels[e.name] ?? e.label ?? '', labelSrc: labelsSrc[e.name] ?? '', source: e.source });
  }
  // Menü öğeleri: kbd bilinen bir komutsa etiketi o girdiye katılır (açıklaması yoksa), değilse ayrı girdi olur.
  menu.forEach((m, i) => {
    if (!m || !m.label) return;
    const kbd = String(m.kbd ?? '').trim().toUpperCase();
    const target = kbd && aliasToName.get(kbd);
    const hit = target && out.find((x) => x.name === target);
    if (hit) { if (!hit.label) hit.label = String(m.label); else hit.menuLabel = String(m.label); return; }
    out.push({ id: 'menu:' + i + ':' + foldTr(m.label), name: 'menu:' + (kbd || i), aliases: kbd ? [kbd] : [], primary: kbd || '', label: String(m.label), labelSrc: '', source: 'menu', action: typeof m.run === 'function' ? m.run : undefined });
  });
  for (const x of out) x.keys = indexKeys(x);
  out.sort((a, b) => cmpStr(a.id, b.id));
  return out;
}

function indexKeys(e) {
  const aliases = e.aliases.map(foldTr);
  const texts = [e.label, e.labelSrc, e.menuLabel].filter(Boolean);
  const label = texts.map(foldTr).join(' | ');
  const words = [...new Set(texts.flatMap(foldWords))];
  return { aliases, label, words, primary: foldTr(e.primary) };
}

/** a'nın harfleri b'de sırasıyla geçiyor mu (alt dizi)? */
function isSubsequence(a, b) {
  let i = 0;
  for (let j = 0; j < b.length && i < a.length; j++) if (a[i] === b[j]) i++;
  return i === a.length;
}

// Puan basamakları (tamsayı; basamaklar arası fark ≥ 5, böylece eşitlik bozucular basamak atlatamaz)
export const SCORE = Object.freeze({ aliasExact: 100, aliasPrefix: 80, labelFirstWord: 65, labelWord: 60, labelSub: 40, aliasSub: 35, subseq: 10 });

/** Tek bir katlanmış sözcüğün girdiyle eşleşme puanı (0: eşleşmez). */
export function tokenScore(keys, tok) {
  if (!tok) return 0;
  let best = 0;
  for (const a of keys.aliases) {
    if (a === tok) return SCORE.aliasExact;
    if (a.startsWith(tok)) best = Math.max(best, SCORE.aliasPrefix + Math.floor((10 * tok.length) / a.length) - 1); // 80..89
  }
  if (best) return best;
  if (keys.words.length) {
    const first = foldWords(keys.label.split(' | ')[0] || '')[0];
    if (first && first.startsWith(tok)) return SCORE.labelFirstWord;
    if (keys.words.some((w) => w.startsWith(tok))) return SCORE.labelWord;
  }
  if (tok.length >= 2 && keys.label.includes(tok)) return SCORE.labelSub;
  if (tok.length >= 2 && keys.aliases.some((a) => a.includes(tok))) return SCORE.aliasSub;
  if (tok.length >= 2 && (keys.aliases.some((a) => isSubsequence(tok, a)) || isSubsequence(tok, keys.label.replace(/[^\p{L}\p{N}]+/gu, '')))) return SCORE.subseq;
  return 0;
}

/**
 * Arama. Boş sorgu: önce son kullanılanlar (kullanım sırasıyla), sonra ana ada göre alfabetik.
 * Dolu sorgu: her sözcük eşleşmeli; puanlar toplanır. Sıralama (tamamen belirlenimci, girdi sırasından bağımsız):
 *   puan ↓, son kullanım sırası ↑ (kullanılmamış en sonda), ana ad uzunluğu ↑, katlanmış ana ad, kimlik.
 * @param {Entry[]} entries
 * @param {string} query
 * @param {{limit?: number, recent?: string[], filter?: (e: Entry) => boolean}} [opt]
 * @returns {Array<{entry: Entry, score: number}>}
 */
export function searchEntries(entries, query, { limit = 50, recent = [], filter = null } = {}) {
  const toks = foldTr(query).split(' ').filter(Boolean);
  const rIdx = new Map();
  recent.forEach((id, i) => { if (!rIdx.has(id)) rIdx.set(id, i); });
  const res = [];
  for (const e of entries) {
    if (filter && !filter(e)) continue;
    let score = 0;
    if (toks.length) {
      for (const tk of toks) { const s = tokenScore(e.keys || indexKeys(e), tk); if (!s) { score = 0; break; } score += s; }
      if (!score) continue;
    }
    res.push({ entry: e, score });
  }
  const R = (e) => (rIdx.has(e.id) ? rIdx.get(e.id) : Infinity);
  res.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const ra = R(a.entry), rb = R(b.entry);
    if (ra !== rb) return ra < rb ? -1 : 1;
    const pa = (a.entry.keys || indexKeys(a.entry)).primary, pb = (b.entry.keys || indexKeys(b.entry)).primary;
    // ana adı olmayan (yalnız menü etiketi) girdiler etiketle sıralanır
    const ka = pa || (a.entry.keys || indexKeys(a.entry)).label, kb = pb || (b.entry.keys || indexKeys(b.entry)).label;
    return (!toks.length ? 0 : ka.length - kb.length) || cmpStr(ka, kb) || cmpStr(a.entry.id, b.entry.id);
  });
  return limit > 0 ? res.slice(0, limit) : res;
}

/**
 * İnceleme modunda (salt okunur) güvenli araç adları. Varsayılan RET: listede olmayan her komut (eklenti, menü, LISP
 * dâhil) inceleme modunda paletten süzülür. inceleme-modu birimi kendi komutlarını `allow` ile ekler.
 * Not: 'measure' (MEASURE / OLCUBOL) belgeye nokta koyar, ölçüm değildir; listede yoktur.
 */
export const REVIEW_SAFE_NAMES = Object.freeze([
  'zoomext', 'view3d', 'dist', 'area', 'areapick', 'idpoint', 'list', 'cshow', 'qselect',
  'touchpalette', 'touchui', 'touchaudit',
]);

/**
 * @param {{allow?: string[], deny?: string[]}} [policy]  araç adı, takma ad ya da girdi kimliği (büyük/küçük harf duyarsız)
 * @returns {(e: Entry) => boolean}  true: inceleme modunda izinli
 */
export function createReviewFilter({ allow = [], deny = [] } = {}) {
  const norm = (x) => String(x ?? '').trim().toUpperCase();
  const A = new Set([...REVIEW_SAFE_NAMES, ...allow].map(norm));
  const D = new Set(deny.map(norm));
  const keysOf = (e) => [e.id, e.name, ...(e.aliases || [])].map(norm);
  return (e) => {
    if (!e) return false;
    const ks = keysOf(e);
    if (ks.some((k) => D.has(k))) return false;
    if (e.source === 'menu' || e.source === 'lisp') return A.has(norm(e.id)); // yalnız kimliğiyle açıkça izinliyse
    return A.has(norm(e.name)) || A.has(norm(e.id));
  };
}

/** Son kullanılanlar: başa ekler, yinelenenleri atar, max ile sınırlar (yeni dizi döner). */
export function pushRecent(list, id, max = 12) {
  const s = String(id ?? '');
  if (!s) return Array.isArray(list) ? list.slice(0, max) : [];
  return [s, ...(Array.isArray(list) ? list : []).filter((x) => x !== s && typeof x === 'string')].slice(0, max);
}

/** Depodan okunan değeri doğrular (bozuk JSON / tür → boş liste). */
export function parseRecent(raw, max = 12) {
  try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, max) : []; } catch { return []; }
}

// ------------------------------------------------------------------ seçenek çipleri

const RE_PAREN = /^(.+?)\s*\(([^()\s]{1,4})\)$/u;            // Yazı(T), Geri al(U)
const RE_PREFIX = /^([^\s<>=]{1,3})\s*<([^<>]+)>$/u;          // R<değer>, İ<iç çap>
const RE_PLAIN = /^\p{Lu}\p{L}*(?: \p{L}+)?$/u;               // Evet, Hayır, Geri al, E, H
// "anahtar=" belirteci: K=…, Z<açı>=… (önek). Anahtar 1-4 karakter; boşluk, = < > ( ) , / [ ] içermez.
const KEY_TOKEN = '([^\\s=<>(),/\\[\\]]{1,4})(?:\\s*<([^<>]*)>)?\\s*=';
const RE_KEY_AT_START = new RegExp('^' + KEY_TOKEN, 'u');
// Aynı virgül parçası içinde boşluk ya da '/' ardından gelen yeni belirteç: 'P=Polyline Ç=Çerçeveler', 'K=Kopya / R=Referans'
const RE_KEY_SPLIT = new RegExp('(?<=[\\s/])(?=' + KEY_TOKEN.replace(/\((?!\?)/g, '(?:') + ')', 'gu'); // yakalamasız: split yakalananları araya katmasın
const DEFAULT_WORDS = Object.freeze(['varsayılan', 'default']);

function parsePart(p) {
  let m;
  if ((m = RE_PAREN.exec(p))) return { key: m[2], label: m[1].trim(), kind: 'value' };
  if ((m = RE_PREFIX.exec(p))) return { key: m[1], label: m[2].trim(), kind: 'prefix' };
  if (RE_PLAIN.test(p)) return { key: p, label: p, kind: 'value', plain: true };
  return null;
}

/**
 * "anahtar=etiket" kipindeki grup. Önce virgülle bölünür; anahtar belirteciyle başlamayan virgül parçaları
 * ('şu an R=5', 'şu an 1 / 2', çevrilmiş istemde 'current …') nottur, seçenek değildir. Her parça ayrıca boşluk ya da
 * '/' ardından gelen yeni belirteçlerden bölünür. '(varsayılan)' etiketten atılır ve seçeneği varsayılan işaretler.
 * @returns {Array<{key,label,kind,isDef?:boolean}>|null}  grupta hiç belirteç yoksa null
 */
function parseKeyGroup(g, defaultWords) {
  const segs = g.split(',').map((x) => x.trim()).filter(Boolean);
  if (!segs.some((x) => RE_KEY_AT_START.test(x))) return null;
  const defRe = defaultWords.length
    ? new RegExp('\\s*\\((?:' + defaultWords.map((w) => String(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')\\)', 'iu')
    : null;
  const out = [];
  for (const seg of segs) {
    if (!RE_KEY_AT_START.test(seg)) continue; // not
    for (const piece of seg.split(RE_KEY_SPLIT)) {
      const m = RE_KEY_AT_START.exec(piece.trim());
      if (!m) continue;
      // '/' ile ayrılmış ve '=' içermeyen seçenekler ('A=Aç / G<genişlik> / B=…', 'K=… / Seç(S)') ayrı çip olur;
      // çözülemeyen parça ('blok/sembol') etiketin parçasıdır.
      const sub = piece.trim().slice(m[0].length).split(/\s*\/\s*/u);
      const extra = [];
      let label = sub[0];
      for (let i = 1; i < sub.length; i++) {
        const x = sub[i].trim();
        const q = x ? parsePart(x) : null;
        if (q && !q.plain) extra.push(q);
        else if (!extra.length && x) label += '/' + x;
      }
      label = label.trim();
      let isDef = false;
      if (defRe && defRe.test(label)) { isDef = true; label = label.replace(defRe, '').trim(); }
      const kind = m[2] != null ? 'prefix' : 'value';
      out.push({ key: m[1], label: label || (m[2] ?? '').trim() || m[1], kind, isDef });
      out.push(...extra);
    }
  }
  return out;
}

/**
 * Komut istemindeki seçenek gruplarını çiplere çevirir.
 *   'DÖNDÜR — Açı … [K=Kopya / R=Referans]'          → K (Kopya), R (Referans)
 *   'AYNALA — … [E=Evet / H=Hayır] <H>'               → E, H (varsayılan H)
 *   'WIPEOUT — … [E=Evet H=Hayır] <Hayır>'            → E, H (boşlukla ayrılmış; varsayılan etiketle eşleşir)
 *   'YUVARLA — … [R=yarıçap, P=polyline, şu an R=5]'  → R, P ('şu an …' not; seçenek değil)
 *   'ÇOKGEN — … [I=içten (varsayılan), C=dıştan]'     → I (varsayılan), C
 *   'UCS — … [D=Dünya, Ö=Önceki, N=Nesne, Z<açı>=…]'  → D, Ö, N, Z (Z önek: açı ardından yazılır)
 *   '… [Seç(S)/Geri al(U)] <Seç>'                     → S, U (varsayılan S)
 *   '… [Evet/Hayır] <Evet>'                           → Evet, Hayır
 *   '… [İ<iç çap> / D<dış çap>]'                      → İ, D (önek: değer ardından yazılır)
 *   '… [B=blok/sembol]'                               → B ('/' ardından belirteç gelmiyorsa etiketin parçası)
 * Varsayılan '<…>' içinde ':' varsa ('<Polyline: Enter>') öncesi kullanılır.
 * Birim köşeli parantezleri ([m], [kVA], [W/m²], [h/yıl], [A]) çip sayılmaz: düz sözcük grubu en az iki seçenek ister
 * ve her seçenek büyük harfle başlayan harf dizisi olmalıdır; bir parça çözülemezse grubun tamamı atlanır.
 * @param {string} prompt
 * @param {{defaultWords?: string[]}} [opt]  '(varsayılan)' işaretinin sözcükleri (arayüz çevrilmiş karşılığı ekler)
 * @returns {{options: Array<{key, label, kind: 'value'|'prefix', isDefault: boolean}>, defaultKey: string|null}}
 */
export function parsePromptOptions(prompt, { defaultWords = [] } = {}) {
  const s = String(prompt ?? '');
  const words = [...new Set([...DEFAULT_WORDS, ...defaultWords].map((w) => String(w ?? '').trim()).filter(Boolean))];
  const options = [];
  let defaultKey = null;
  const re = /\[([^[\]]+)\](?:\s*<([^<>]+)>)?/gu;
  let m;
  while ((m = re.exec(s))) {
    let parsed = parseKeyGroup(m[1], words);
    if (!parsed) {
      const parts = m[1].split('/').map((x) => x.trim()).filter(Boolean);
      if (!parts.length) continue;
      parsed = parts.map(parsePart);
      if (parsed.some((x) => !x)) continue;
      if (parsed.some((x) => x.plain) && (parsed.length < 2 || !parsed.every((x) => x.plain))) continue;
      // '[A/A]' (birim oranı) gibi yinelenen düz sözcükler seçenek değildir
      if (parsed.every((x) => x.plain) && new Set(parsed.map((x) => foldTr(x.key))).size < parsed.length) continue;
    }
    if (!parsed.length) continue;
    for (const o of parsed) {
      if (options.some((x) => foldTr(x.key) === foldTr(o.key))) continue;
      options.push({ key: o.key, label: o.label, kind: o.kind, isDefault: false });
    }
    if (defaultKey == null) {
      let hit = null;
      if (m[2]) {
        const d = foldTr(m[2]), d0 = foldTr(m[2].split(':')[0]);
        hit = parsed.find((o) => [d, d0].some((x) => x && (foldTr(o.key) === x || foldTr(o.label) === x)));
      }
      hit = hit || parsed.find((o) => o.isDef);
      if (hit) defaultKey = options.find((x) => foldTr(x.key) === foldTr(hit.key))?.key ?? hit.key;
    }
  }
  for (const o of options) o.isDefault = defaultKey != null && o.key === defaultKey;
  return { options, defaultKey };
}

/**
 * Bir çipe dokunulunca ne yapılacağı: 'submit' (değer komut satırına gönderilir) ya da 'fill' (önek komut satırına
 * yazılır, kullanıcı değeri tamamlar).
 */
export function chipAction(opt) {
  if (!opt) return null;
  return opt.kind === 'prefix' ? { type: 'fill', text: opt.key } : { type: 'submit', text: opt.key };
}
