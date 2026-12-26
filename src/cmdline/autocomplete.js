// Komut satırı otomatik tamamlama, AutoCorrect, geçmiş ve komut günlüğü (Ü1.4) — saf mantık (DOM yok).
// Arayüz: src/ext/cmdline.js · ana süreç günlük dosyası: electron/ipc/cmdlog.cjs · testler: tests/u1-tamamla.test.js
// Ayrıntı: docs/features/komutsatiri-tamamlama.md
//
// İçerik:
//   AC, AUTOCOMPLETEMODE_DEFAULT       AutoCAD AUTOCOMPLETEMODE bitleri (1 açık, 2 satır içi tamamla, 4 liste, 8 simge,
//                                      16 sistem değişkenleri hariç, 32 AUTOCOMPLETEDELAY kadar gecikmeli); varsayılan 15.
//                                      Orta-dize araması AutoCAD'deki gibi bit değil, INPUTSEARCHOPTIONS ayarıdır (midstring).
//   defaultSearchOptions(), normalizeSearchOptions(o)   INPUTSEARCHOPTIONS karşılığı ayarlar
//   buildIndex(src)                    komut (çekirdek, eklenti, takma ad, LISP C:), sistem değişkeni, blok, katman girdileri
//   suggest(index, input, o)           sıralı öneriler: tam > önek > orta-dize > açıklama > düzeltme; aynı basamakta
//                                      kullanım sıklığı, tür, uzunluk, ad
//   damerau(a, b)                      Damerau-Levenshtein (bitişik harf yer değiştirme 1 adım) uzaklığı
//   corrections(index, input, o)       yazım hatası adayları ("Bunu mu demek istediniz")
//   learnCorrection / autoCorrected    AutoCorrect belleği: aynı düzeltme N kez seçilince yazım hatası kendiliğinden düzelir
//   preferLearned(items, index, input, mem, o)   öğrenilmiş düzeltme öneri listesinin başına (en yakın aday değilse de)
//   typedPart(value, selStart, selEnd) satır içi tamamlamayla eklenen seçili kuyruk çıkarılınca kullanıcının yazdığı
//   bumpUsage / parseUsage             komut kullanım sayıları (sıralama için)
//   pushHistory / historyStep          Yukarı/Aşağı geçmişi (komutlar ve istem girdileri ayrı)
//   pushLine / searchLines / logHeader komut geçmişi penceresi (F2) ve günlük dosyası (LOGFILEON) satırları
//
// Katlama: src/touch/palette.js foldTr (İ/ı/I → i, ç→c …; yerelden bağımsız). Türkçe ad `ÇİZGİ` ile `cizgi` aynıdır.

import { foldTr, cmpStr } from '../touch/palette.js';

/** AutoCAD AUTOCOMPLETEMODE bitleri: 16 sistem değişkenlerini önerilerden çıkarır, 32 listeyi AUTOCOMPLETEDELAY kadar geciktirir */
export const AC = Object.freeze({ ON: 1, APPEND: 2, LIST: 4, ICONS: 8, NOSYSVARS: 16, DELAY: 32 });
/** AutoCAD ilk değeri: açık, satır içi tamamlama, liste, simge; değişkenler dahil, gecikmesiz */
export const AUTOCOMPLETEMODE_DEFAULT = AC.ON | AC.APPEND | AC.LIST | AC.ICONS; // 15
export const AUTOCOMPLETEDELAY_DEFAULT = 0.3; // sn (yalnız 32 biti açıkken)
export const CMDINPUTHISTORYMAX_DEFAULT = 20; // AutoCAD: istem başına saklanan girdi sayısı
export const CLIPROMPTLINES_DEFAULT = 3; // komut satırının üstünde gösterilen geçici satır sayısı
export const COMMAND_HISTORY_MAX = 100;
export const LOG_LINES_MAX = 5000; // F2 penceresinde tutulan satır

/** Öneri türleri ve sıraları (aynı puanda komut önce, sonra LISP, değişken, içerik) */
export const KIND_ORDER = Object.freeze({ command: 0, lisp: 1, sysvar: 2, block: 3, layer: 4 });

/** Basamaklar (küçük olan önce) */
export const TIER = Object.freeze({ exact: 0, prefix: 1, mid: 2, label: 3, correct: 4 });

/** INPUTSEARCHOPTIONS ayarları (AutoCAD "Giriş Arama Seçenekleri" iletişim kutusu) */
export function defaultSearchOptions() {
  return {
    autocorrect: true, // yazım hatasında düzeltme önerisi
    correctAfter: 3, // aynı düzeltme bu kadar seçilince yazım hatası kendiliğinden düzelir (AutoCAD: 3)
    sysvars: true, // sistem değişkenlerini ara (AUTOCOMPLETEMODE 16 biti de kapatır)
    midstring: true, // orta-dize araması (AutoCAD INPUTSEARCHOPTIONS "Enable mid-string search")
    content: true, // içerik: bloklar ve katmanlar
    blocks: true,
    layers: true,
    usageSort: true, // önerileri kullanım sıklığına göre sırala
    limit: 12, // listede en çok öneri
  };
}

/** Bozuk / eksik kayıtlı ayarı varsayılanlarla tamamlar (tür ve aralık denetimi) */
export function normalizeSearchOptions(o) {
  const d = defaultSearchOptions();
  if (!o || typeof o !== 'object') return d;
  const out = { ...d };
  for (const k of ['autocorrect', 'sysvars', 'midstring', 'content', 'blocks', 'layers', 'usageSort']) if (typeof o[k] === 'boolean') out[k] = o[k];
  const n = Math.round(Number(o.correctAfter));
  if (Number.isFinite(n) && n >= 1 && n <= 10) out.correctAfter = n;
  const l = Math.round(Number(o.limit));
  if (Number.isFinite(l) && l >= 3 && l <= 50) out.limit = l;
  return out;
}

/** Komutun gösterilecek tam adı: iç adın büyük harflisi takma adlardaysa o (LINE), yoksa en uzun takma ad */
function fullName(e, texts) {
  const own = String(e.name || '').replace(/^lisp:/, '').toUpperCase();
  if (texts.includes(own)) return own;
  return texts.slice().sort((a, b) => b.length - a.length || cmpStr(a, b))[0];
}

const isWordish = (s) => /^[\p{L}\p{N}_\-.$*+'?]+$/u.test(s);

/**
 * Öneri dizinini kurar.
 * @param {object} src
 * @param {Array} [src.commands]  src/touch/palette.js buildEntries girdileri ({name, aliases[], primary, label, labelSrc, source}; words: gösterilmeyen arama sözcükleri)
 * @param {Array<{name:string, desc?:string, readOnly?:boolean}>} [src.sysvars]
 * @param {string[]} [src.blocks]  çizimdeki blok adları (anonim * ve VC_ iç bloklar ayıklanmış olmalı)
 * @param {string[]} [src.layers]
 * @returns {{items: Array<Item>, known: Set<string>}}  Item = {kind, name, texts[], folds[], label, labelFold, target, full}
 *   target: kullanım sayısı anahtarı — komutta iç ad ('line', 'lisp:ZZTOP'), değişkende ad, 'block:AD', 'layer:AD'
 *   known: tam yazılınca bilinen girdiler (katlanmış): komut takma adları, LISP komutları, değişkenler
 */
export function buildIndex({ commands = [], sysvars = [], blocks = [], layers = [] } = {}) {
  const items = [];
  const known = new Set();
  for (const e of commands) {
    if (!e || !Array.isArray(e.aliases) || !e.aliases.length) continue;
    if (e.source === 'menu') continue; // menü öğesi yazılarak çalışmaz (takma adı yoksa); paletten açılır
    const kind = e.source === 'lisp' ? 'lisp' : 'command';
    const texts = e.aliases.filter((a) => isWordish(a));
    if (!texts.length) continue;
    const label = [e.label, e.labelSrc && e.labelSrc !== e.label ? e.labelSrc : ''].filter(Boolean).join(' · ');
    items.push({ kind, name: e.name, texts, folds: texts.map(foldTr), label, labelFold: foldTr(e.words ? `${label} ${e.words}` : label), target: e.name, full: fullName(e, texts) });
    for (const a of texts) known.add(foldTr(a));
  }
  for (const v of sysvars) {
    if (!v?.name) continue;
    const n = String(v.name).toUpperCase();
    if (known.has(foldTr(n))) continue; // aynı adlı komut önceliklidir (editor.run gibi)
    items.push({ kind: 'sysvar', name: n, texts: [n], folds: [foldTr(n)], label: String(v.desc || ''), labelFold: '', target: n, readOnly: !!v.readOnly });
    known.add(foldTr(n));
  }
  for (const b of blocks) {
    const n = String(b ?? '');
    if (!n) continue;
    items.push({ kind: 'block', name: n, texts: [n], folds: [foldTr(n)], label: '', labelFold: '', target: 'block:' + n });
  }
  for (const l of layers) {
    const n = String(l ?? '');
    if (!n) continue;
    items.push({ kind: 'layer', name: n, texts: [n], folds: [foldTr(n)], label: '', labelFold: '', target: 'layer:' + n });
  }
  return { items, known };
}

/**
 * Yazılan girdi tam olarak bilinen bir komut / takma ad / LISP komutu / değişken mi?
 * (Enter'da öneri yerine yazılanın çalışması için; AutoCAD: tam yazılan komut her zaman önceliklidir.)
 */
export function isKnownInput(index, input) {
  const f = foldTr(String(input ?? '').replace(/^[_.]+/, ''));
  return !!f && index.known.has(f);
}

/** Bir girdinin bir öğeyle en iyi eşleşmesi: {tier, text, pos} ya da null */
function matchItem(it, q, { mid, label }) {
  let best = null;
  for (let i = 0; i < it.folds.length; i++) {
    const f = it.folds[i];
    let tier = -1, pos = 0;
    if (f === q) tier = TIER.exact;
    else if (f.startsWith(q)) tier = TIER.prefix;
    else if (mid && q.length >= 2 && (pos = f.indexOf(q)) > 0) tier = TIER.mid;
    if (tier < 0) continue;
    // aynı basamakta: önekte en kısa ad (yazılana en yakın), orta-dizede eşleşmenin en başta olduğu ad
    const t = it.texts[i];
    if (!best || tier < best.tier || (tier === best.tier && (tier === TIER.mid ? pos < best.pos || (pos === best.pos && t.length < best.text.length) : t.length < best.text.length))) best = { tier, text: t, pos };
  }
  if (best) return best;
  if (label && q.length >= 3 && it.labelFold) {
    const words = it.labelFold.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (words.some((w) => w.startsWith(q))) return { tier: TIER.label, text: it.texts.slice().sort((a, b) => b.length - a.length || cmpStr(a, b))[0], pos: 0 };
  }
  return null;
}

/**
 * Öneriler.
 * @param {{items: Item[]}} index
 * @param {string} input  yazılan metin (baştaki _ ve . önekleri yok sayılır: _LINE, .LINE)
 * @param {object} [o]
 * @param {number} [o.mode]  AUTOCOMPLETEMODE (16 biti açıksa sistem değişkeni önerilmez)
 * @param {object} [o.options]  normalizeSearchOptions sonucu (midstring kapalıysa orta-dize araması yapılmaz)
 * @param {Record<string, number>} [o.usage]  hedef → kullanım sayısı
 * @param {string[]} [o.kinds]  yalnız bu türler (ör. istemde ['layer'])
 * @param {number} [o.limit]
 * @returns {Array<{kind, name, text, label, target, tier, readOnly?}>}
 */
export function suggest(index, input, { mode = AUTOCOMPLETEMODE_DEFAULT, options = defaultSearchOptions(), usage = {}, kinds = null, limit } = {}) {
  const raw = String(input ?? '').trim();
  const prefix = (raw.match(/^[_.]+/) || [''])[0];
  const q = foldTr(raw.slice(prefix.length));
  if (!q) return [];
  const lim = limit ?? options.limit ?? 12;
  const mid = options.midstring !== false;
  const noSys = !!(mode & AC.NOSYSVARS);
  const allow = (k) => {
    if (kinds) return kinds.includes(k);
    if (k === 'sysvar') return options.sysvars !== false && !noSys;
    if (k === 'block') return options.content !== false && options.blocks !== false;
    if (k === 'layer') return options.content !== false && options.layers !== false;
    return true;
  };
  const out = [];
  for (const it of index.items) {
    if (!allow(it.kind)) continue;
    // içerik (blok/katman) yalnız önek ve orta-dize: açıklaması yok
    const m = matchItem(it, q, { mid, label: it.kind === 'command' || it.kind === 'lisp' });
    if (!m) continue;
    out.push({ kind: it.kind, name: it.name, text: (it.kind === 'command' || it.kind === 'lisp' || it.kind === 'sysvar' ? prefix : '') + m.text, full: it.full || it.name, label: it.label, target: it.target, tier: m.tier, readOnly: it.readOnly });
  }
  if (!out.some((s) => s.tier <= TIER.mid) && options.autocorrect !== false && !kinds) {
    for (const c of corrections(index, q, { options: noSys ? { ...options, sysvars: false } : options, usage })) out.push({ ...c, text: prefix + c.text });
  }
  const use = (s) => (options.usageSort !== false ? Number(usage[s.target]) || 0 : 0);
  out.sort((a, b) => a.tier - b.tier || (a.tier === TIER.correct ? a.dist - b.dist || a.lenDiff - b.lenDiff : 0) || use(b) - use(a)
    || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.text.length - b.text.length || cmpStr(a.text.toUpperCase(), b.text.toUpperCase()) || cmpStr(a.name, b.name));
  // aynı hedef iki kez görünmesin (ör. hem LINE hem CIZGI orta-dizede)
  const seen = new Set();
  const res = [];
  for (const s of out) {
    const k = s.kind + '\u0000' + s.target;
    if (seen.has(k)) continue;
    seen.add(k);
    res.push(s);
    if (res.length >= lim) break;
  }
  return res;
}

/** Damerau-Levenshtein (optimal hizalama): ekleme, silme, değiştirme ve bitişik iki harfin yer değiştirmesi 1 adım */
export function damerau(a, b, max = Infinity) {
  a = String(a); b = String(b);
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = a.length, m = b.length;
  if (!n) return m;
  if (!m) return n;
  let p2 = new Array(m + 1).fill(0), p1 = Array.from({ length: m + 1 }, (_, j) => j), cur = new Array(m + 1);
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [p2, p1, cur] = [p1, cur, p2];
  }
  return p1[m];
}

/** İzin verilen yazım hatası uzaklığı: kısa adlarda 1, uzunlarda 2 (AutoCAD: "LIEN" → LINE, "CIRLCE" → CIRCLE) */
export const maxTypoDistance = (len) => (len < 3 ? 0 : len <= 5 ? 1 : 2);

/**
 * Yazım hatası adayları (yalnız komut, LISP komutu ve isteğe göre değişken; içerik değil).
 * @returns {Array<{kind, name, text, label, target, tier: 4, dist}>}  uzaklığa göre
 */
export function corrections(index, input, { options = defaultSearchOptions(), usage = {}, limit = 5 } = {}) {
  const q = foldTr(input);
  const max = maxTypoDistance(q.length);
  if (!max) return [];
  const out = [];
  for (const it of index.items) {
    if (it.kind === 'block' || it.kind === 'layer') continue;
    if (it.kind === 'sysvar' && options.sysvars === false) continue;
    let best = null;
    for (let i = 0; i < it.folds.length; i++) {
      const f = it.folds[i];
      if (f.length < 3) continue; // tek / iki harfli takma adlara düzeltme yapılmaz (çok fazla aday)
      const d = damerau(q, f, max);
      if (d <= max && (!best || d < best.dist || (d === best.dist && it.texts[i].length < best.text.length))) best = { dist: d, text: it.texts[i] };
    }
    if (best) out.push({ kind: it.kind, name: it.name, text: best.text, label: it.label, target: it.target, full: it.full || it.name, tier: TIER.correct, dist: best.dist, lenDiff: Math.abs(best.text.length - q.length), readOnly: it.readOnly });
  }
  // aynı uzaklıkta: uzunluğu yazılana eşit olan (yer değiştirme: LIEN → LINE, LEN değil), sonra sık kullanılan
  const use = (s) => (options.usageSort !== false ? Number(usage[s.target]) || 0 : 0);
  out.sort((a, b) => a.dist - b.dist || a.lenDiff - b.lenDiff || use(b) - use(a) || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.text.length - b.text.length || cmpStr(a.text, b.text));
  return out.slice(0, limit);
}

// ------------------------------------------------------------------ AutoCorrect belleği

const MEM_MAX = 200;
const keyOf = (s) => foldTr(s).toUpperCase();

/** Kayıtlı belleği doğrular: {YAZIM: {to: 'LINE', n: 2}} */
export function parseCorrections(raw) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { return {}; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  const out = {};
  for (const [k, v] of Object.entries(o).slice(0, MEM_MAX)) {
    if (!k || k.length > 64 || !v || typeof v.to !== 'string' || !v.to || v.to.length > 64) continue;
    const n = Math.max(1, Math.min(1000, Math.round(Number(v.n)) || 1));
    out[keyOf(k)] = { to: v.to, n };
  }
  return out;
}

/**
 * Kullanıcı bir yazım hatası için düzeltmeyi seçti. Aynı hedef seçildikçe sayaç artar; başka hedef seçilirse sıfırdan.
 * @returns {{mem: object, auto: boolean}}  auto: artık kendiliğinden düzeltilecek
 */
export function learnCorrection(mem, typo, to, threshold = 3) {
  const k = keyOf(typo);
  const next = { ...mem };
  if (!k || !to || keyOf(to) === k) return { mem: next, auto: false };
  const cur = next[k];
  next[k] = { to: String(to), n: cur && cur.to.toUpperCase() === String(to).toUpperCase() ? cur.n + 1 : 1 };
  const keys = Object.keys(next);
  if (keys.length > MEM_MAX) delete next[keys[0]];
  return { mem: next, auto: next[k].n >= threshold };
}

/** Yazım hatası öğrenilmiş mi (eşik aşıldıysa hedef, yoksa null) */
export function autoCorrected(mem, typo, threshold = 3) {
  const e = mem?.[keyOf(typo)];
  return e && e.n >= threshold ? e.to : null;
}

/**
 * Öğrenilmiş düzeltmeyi öneri listesinin başına alır (AutoCAD: AutoCorrect girdisi listede ilk sıradadır).
 * En yakın uzaklıktaki aday başka olsa da (LIEN → LINE 1 uzakta, öğrenilen LEN) Enter öğrenileni çalıştırır.
 * Hedef listede yoksa dizinden eklenir; dizinde de yoksa (komut kaldırılmış) liste değişmez.
 * @param {Array} items  suggest sonucu
 * @param {{items: Item[]}} index
 * @param {string} input  yazılan metin (_ / . öneki korunur)
 * @param {object} mem  AutoCorrect belleği
 * @param {{threshold?: number, options?: object, mode?: number, limit?: number}} [o]
 * @returns {Array} yeni dizi; ilk öğe learned: true
 */
export function preferLearned(items, index, input, mem, { threshold = 3, options = defaultSearchOptions(), mode = AUTOCOMPLETEMODE_DEFAULT, limit } = {}) {
  const raw = String(input ?? '').trim();
  const prefix = (raw.match(/^[_.]+/) || [''])[0];
  const typo = raw.slice(prefix.length);
  if (!typo || options.autocorrect === false || isKnownInput(index, raw)) return items;
  const to = autoCorrected(mem, typo, threshold);
  if (!to) return items;
  const f = foldTr(to);
  const bare = (s) => foldTr(String(s.text).replace(/^[_.]+/, ''));
  const i = items.findIndex((s) => (s.kind === 'command' || s.kind === 'lisp' || s.kind === 'sysvar') && bare(s) === f);
  let hit;
  if (i >= 0) hit = items[i];
  else {
    const sysOk = options.sysvars !== false && !(mode & AC.NOSYSVARS);
    const it = index.items.find((x) => (x.kind === 'command' || x.kind === 'lisp' || (x.kind === 'sysvar' && sysOk)) && x.folds.includes(f));
    if (!it) return items;
    const text = it.texts[it.folds.indexOf(f)];
    hit = { kind: it.kind, name: it.name, text: prefix + text, full: it.full || it.name, label: it.label, target: it.target, tier: TIER.correct, dist: 0, lenDiff: 0, readOnly: it.readOnly };
  }
  const rest = items.filter((s, k) => k !== i && !(s.kind === hit.kind && s.target === hit.target));
  const out = [{ ...hit, learned: true }, ...rest];
  const lim = limit ?? options.limit ?? 12;
  return out.slice(0, lim);
}

/**
 * Kullanıcının gerçekten yazdığı metin: satır içi tamamlama sonuna seçili kuyruk eklediyse o kısım çıkarılır.
 * (Gecikmeli listede Enter'a basıldığında eski önerinin yeni metne uygulanmaması için karşılaştırılır.)
 */
export function typedPart(value, selStart, selEnd) {
  const v = String(value ?? '');
  const a = Number(selStart), b = Number(selEnd);
  const head = Number.isInteger(a) && Number.isInteger(b) && a < b && b === v.length ? v.slice(0, a) : v;
  return head.trim();
}

// ------------------------------------------------------------------ kullanım sıklığı

const USAGE_MAX = 500;
export function parseUsage(raw) {
  let o = raw;
  if (typeof raw === 'string') { try { o = JSON.parse(raw); } catch { return {}; } }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return {};
  const out = {};
  for (const [k, v] of Object.entries(o).slice(0, USAGE_MAX)) { const n = Math.round(Number(v)); if (k && k.length <= 80 && n > 0) out[k] = Math.min(n, 1e6); }
  return out;
}
/** Sayacı artırır; tablo büyürse en az kullanılanlar atılır */
export function bumpUsage(usage, target) {
  const out = { ...usage };
  if (!target) return out;
  out[target] = (Number(out[target]) || 0) + 1;
  const keys = Object.keys(out);
  if (keys.length > USAGE_MAX) {
    keys.sort((a, b) => out[a] - out[b]);
    for (const k of keys.slice(0, keys.length - USAGE_MAX)) if (k !== target) delete out[k];
  }
  return out;
}

// ------------------------------------------------------------------ geçmiş (Yukarı/Aşağı)

/** Kayıtlı geçmiş dizisini doğrular */
export function parseHistory(raw, max = COMMAND_HISTORY_MAX) {
  let a = raw;
  if (typeof raw === 'string') { try { a = JSON.parse(raw); } catch { return []; } }
  return Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x.trim() && x.length <= 4096).slice(0, max) : [];
}
/** En yeni başta; aynı girdi tekrar yazılırsa başa taşınır */
export function pushHistory(list, v, max = COMMAND_HISTORY_MAX) {
  const s = String(v ?? '').trim();
  if (!s) return list.slice(0, max);
  return [s, ...list.filter((x) => x !== s)].slice(0, Math.max(1, max));
}
/**
 * Geçmişte bir adım: Yukarı (dir +1) daha eski, Aşağı (dir -1) daha yeni; -1 düzenlenen satıra dönüş.
 * @returns {number} yeni konum (-1 … list.length-1)
 */
export function historyStep(list, idx, dir) {
  if (!list.length) return -1;
  return Math.max(-1, Math.min(list.length - 1, idx + (dir > 0 ? 1 : -1)));
}

// ------------------------------------------------------------------ geçmiş penceresi ve günlük

/** Satır halkası: en eski satırlar atılır */
export function pushLine(lines, line, max = LOG_LINES_MAX) {
  lines.push(line);
  if (lines.length > max) lines.splice(0, lines.length - max);
  return lines;
}
/** Geçmişte arama (Türkçe duyarsız); satır numaralarını döndürür */
export function searchLines(lines, q) {
  const f = foldTr(q);
  if (!f) return [];
  const out = [];
  lines.forEach((l, i) => { if (foldTr(typeof l === 'string' ? l : l.text).includes(f)) out.push(i); });
  return out;
}
/** İstem + yazılan girdi, AutoCAD geçmişi gibi tek satır: "ÇİZGİ — Sonraki noktayı belirtin: 10,10" */
export function promptLine(prompt, input) {
  const p = String(prompt ?? '').trim();
  const i = String(input ?? '').trim();
  if (!p) return i;
  return i ? `${p} ${i}` : p;
}
const pad = (n) => String(n).padStart(2, '0');
/** Günlük dosyası oturum başlığı: "[ VoltCAD - 22.12.2026 14:05:09 - pano.dwg ]" (AutoCAD .log biçimi) */
export function logHeader(date, drawing) {
  const d = date instanceof Date ? date : new Date(date);
  const ts = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  return `[ VoltCAD - ${ts} - ${String(drawing || 'Drawing1.dwg').replace(/[\r\n]+/g, ' ')} ]`;
}
/** Günlük dosyası adı tabanı (uzantısız): ayırıcı / denetim karakteri yok, en çok 60 karakter (ana süreçte de denetlenir) */
export function logBaseName(name) {
  let b = String(name || '').replace(/\\/g, '/').split('/').pop().replace(/\.(dwg|dxf|vcad)$/i, '');
  b = b.replace(/[\\/:*?"<>|\u0000-\u001f$]/g, '_').replace(/^\.+/, '').trim().slice(0, 60);
  return b || 'Drawing1';
}
