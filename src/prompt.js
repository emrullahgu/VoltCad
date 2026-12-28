// Ü1.2 — Yapılandırılmış komut istemi API'si (AutoCAD biçimi). Ayrıntı: docs/features/prompt-api.md
//
//   prompt(ed, tool, text, { keywords, default, inputKind, title, spaces, onPoint, onValue, onKeyword, onEnter })
//
// İstem komut satırında AutoCAD gibi görünür:  "ÇİZGİ — Sonraki noktayı belirtin veya [Kapat/Geri al] <Bitir>:"
// İngilizce arayüzde:                          "LINE — Specify next point or [Close/Undo] <Exit>:"
//
// Anahtar sözcük eşleştirme (ortak seçenek ayrıştırıcı):
//   - AutoCAD kısaltması: anahtar sözcükteki BÜYÜK harfler (Close → C, cuTting → T, mOde → O, 3P → 3P)
//   - tam sözcük ya da en az kısaltmanın son harfine kadar olan önek (LType → LT, LTY, LTYP, LTYPE)
//   - Türkçe karşılık aynı kurallarla (Kapat → K, KAP, KAPAT; Geri al → G, GERI, GERİAL)
//   - takma adlar (alias) yalnız tam eşleşme
//   - "_Close" gibi alt çizgili girdi yalnız İngilizce (evrensel) anahtar sözcükle eşleşir (AutoCAD betik/menü kuralı)
//   Belirsizlik: önce arayüz dilinin tam eşleşmesi, sonra öteki dilin tam eşleşmesi, takma ad, sonra önekler;
//   bir katmanda birden çok seçenek çıkarsa eşleşme yok sayılır (yanlış seçeneği çalıştırmaktansa).
//
// Anahtar sözcük metinleri (Kapat, Geri al…) t() ile SARILMAZ: kullanıcı onları yazar; çevirileri eşleşmeyi bozar.
// Türkçe arayüzde Türkçe karşılık, öteki dillerde AutoCAD'in İngilizce (evrensel) anahtar sözcüğü gösterilir.
import { getLang, t, parseNum, decimalSep, numLocale } from './i18n.js';
import { fractionNum } from './cmdline/coord.js'; // 1/2, 1-3/4
import { unitsOf, isDecimal, isPlainAngle, convertInput, formatLength, formatDirection, formatAngle } from './units.js';

const NFC = (s) => String(s ?? '').normalize('NFC');
/** Karşılaştırma için katlama: Türkçe büyük harf, İ → I, boşluksuz */
export const foldKw = (s) => NFC(s).replace(/\s+/g, '').toLocaleUpperCase('tr-TR').replace(/İ/g, 'I');
const ASCII = { Ç: 'C', Ş: 'S', Ğ: 'G', Ö: 'O', Ü: 'U' };
/** İkinci katlama: Türkçe harfler ASCII'ye (KAPAT = KAPAT, ÇIT = CIT) — yalnız tam sözcük ve önek için */
const asciiKw = (s) => foldKw(s).replace(/[ÇŞĞÖÜ]/g, (c) => ASCII[c]);
const isUpper = (c) => c !== c.toLocaleLowerCase('tr-TR') && c === c.toLocaleUpperCase('tr-TR');

/** AutoCAD kısaltması: büyük harfler ve rakamlar (Close → C, cuTting → T, 3P → 3P, Geri al → G) */
export function kwAbbr(word) {
  const w = NFC(word).replace(/\s+/g, '');
  let a = '';
  for (const c of w) if (isUpper(c) || /\d/.test(c)) a += c;
  return a ? foldKw(a) : foldKw(w);
}
/** Önek için gereken en az uzunluk: son büyük harfin (rakamın) konumu + 1 */
function minLen(word) {
  const w = [...NFC(word).replace(/\s+/g, '')];
  let last = -1;
  w.forEach((c, i) => { if (isUpper(c) || /\d/.test(c)) last = i; });
  return last < 0 ? w.length : last + 1;
}

const NORM = new WeakMap();
/**
 * Anahtar sözcük tanımını olağanlaştırır.
 * @param {{key:string, tr?:string, en?:string, alias?:string[], id?:string}} k
 *   key: AutoCAD (İngilizce, evrensel) anahtar sözcüğü, büyük harfler kısaltmadır ('Close', 'cuTting', 'mOde')
 *   en:  İngilizce görünen metin (varsayılan key; ör. key 'cuTting', en 'cuTting edges')
 *   tr:  Türkçe karşılık; büyük harfleri Türkçe kısaltmadır ('Kapat' → K, 'kenar Modu' → M)
 *   alias: ek tam eşleşmeler (ör. eski VoltCAD kısaltmaları)
 *   id:  işleyicilere gelen kimlik (varsayılan key'in küçük harfli hâli)
 */
export function normKw(k) {
  if (typeof k === 'string') k = { key: k };
  let n = NORM.get(k);
  if (n) return n;
  const key = NFC(k.key);
  n = {
    src: k, id: k.id ?? key.toLowerCase().replace(/\s+/g, ''), key, en: k.en || key, tr: k.tr ? NFC(k.tr) : null,
    alias: (k.alias || []).map(foldKw),
    enF: foldKw(key), enA: kwAbbr(key), enMin: minLen(key),
    trF: k.tr ? foldKw(k.tr) : null, trAs: k.tr ? asciiKw(k.tr) : null, trA: k.tr ? kwAbbr(k.tr) : null, trMin: k.tr ? minLen(k.tr) : 0,
  };
  NORM.set(k, n);
  return n;
}

/** Görünen metin: Türkçe arayüzde Türkçe karşılık, öteki dillerde AutoCAD anahtar sözcüğü */
export function kwLabel(k, lang = getLang()) { const n = normKw(k); return lang === 'tr' && n.tr ? n.tr : n.en; }
/** Görünen metnin kısaltması (çiplerdeki harf) */
export function kwShort(k, lang = getLang()) { const n = normKw(k); return lang === 'tr' && n.tr ? n.trA : n.enA; }

/**
 * Girdiyi anahtar sözcükle eşleştirir. Dönüş: olağanlaştırılmış anahtar sözcük ({id, key, tr…}) ya da null.
 * @param {string} input
 * @param {Array} keywords
 * @param {{lang?:string}} [o]
 */
export function matchKeyword(input, keywords, { lang = getLang() } = {}) {
  let s = NFC(input).trim();
  if (!s || !keywords?.length) return null;
  let global = false;
  if (s.startsWith('_')) { global = true; s = s.slice(1); }
  const F = foldKw(s), A = asciiKw(s);
  if (!F || /[,;<@]/.test(s)) return null;
  const list = keywords.map(normKw);
  const en = { exact: (k) => F === k.enF || F === k.enA || F === foldKw(k.en), prefix: (k) => F.length >= k.enMin && k.enF.startsWith(F) };
  const tr = { exact: (k) => !!k.tr && (F === k.trF || F === k.trA || A === k.trAs), prefix: (k) => !!k.tr && F.length >= k.trMin && (k.trF.startsWith(F) || k.trAs.startsWith(A)) };
  const alias = (k) => k.alias.includes(F);
  const [p, q] = lang === 'tr' ? [tr, en] : [en, tr];
  const tiers = global ? [en.exact, en.prefix] : [p.exact, q.exact, alias, p.prefix, q.prefix];
  for (const f of tiers) {
    const hit = list.filter(f);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return null; // belirsiz
  }
  return null;
}

/** Bir anahtar sözcük kümesinde aynı kısaltmayı paylaşan seçenekler (geliştirme/test denetimi) */
export function keywordConflicts(keywords) {
  const list = keywords.map(normKw), out = [];
  for (const lang of ['tr', 'en']) {
    for (const k of list) {
      for (const probe of [k.enA, k.trA, ...k.alias].filter(Boolean)) {
        const m = matchKeyword(probe, list.map((x) => x.src), { lang });
        if (!m) out.push({ lang, probe, id: k.id });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ sayı girdisi
/**
 * Nokta da kabul eden sayı isteminde (yarıçap, açı, ölçek…) 'a,b' nokta mı? AutoCAD'de her zaman noktadır. Ondalık ayırıcısı
 * virgül olmayan dillerde burada da öyle; virgüllü dillerde (Türkçe) '2,5' sayıdır, yalnız '0,0' (başlangıç noktası) noktadır.
 */
const pointLike = (s) => { const m = /^([-+]?\d*\.?\d+),([-+]?\d*\.?\d+)$/.exec(s); return !!m && (decimalSep() !== ',' || /[.+-]/.test(m[2]) || m[1].includes('.') || (!+m[1] && !+m[2])); };
/** Tek ayırıcılı sayı ('2', '2,5', '-0.5'); virgüllü dilde '1,2' sayıdır (nokta isteyen '#1,2' ya da '@1,2' yazar) */
const numOf = (s) => { const v = String(s ?? '').trim(); const f = fractionNum(v); if (f != null) return f; return /[.,;][^]*[.,;]|\s/.test(v) ? NaN : parseNum(v); };
/** İstemdeki sayı: arayüz dilinin ondalık ayırıcısı, binlik ayırıcı yok (gösterilen değer aynen yazılınca aynı sayı okunur) */
export const fmtNum = (v, d = 4) => (v == null || v === '' || Number.isNaN(+v) ? '—' : Math.abs(v) >= 1e15 ? (+v).toExponential(4) : (+(+v).toFixed(d)).toLocaleString(numLocale(), { maximumFractionDigits: d, useGrouping: false }));

/**
 * Girdi ayrıştırıcı. Dönüş:
 *   {type:'enter'}                  boş girdi (Enter/Boşluk)
 *   {type:'keyword', kw, id}        seçenek
 *   {type:'value', value}           inputKind'e uygun değer (int/real/distance/angle: sayı; string: metin)
 *   {type:'invalid', message}       sayı beklenen, nokta da olamayacak girdi
 *   {type:'other', text}            araç kendi ayrıştırır (nokta, nokta+sayı…)
 */
export function readInput(spec, input) {
  const s = NFC(input).trim();
  if (!s) return { type: 'enter' };
  const kw = matchKeyword(s, spec?.keywords || []);
  if (kw) return { type: 'keyword', kw, id: kw.id };
  const kind = spec?.inputKind || 'point';
  if (kind === 'string') return { type: 'value', value: s };
  if (kind === 'int' || kind === 'real' || kind === 'distance' || kind === 'angle') {
    if (spec.points && pointLike(s)) return { type: 'other', text: s };
    const n = numOf(s);
    if (Number.isFinite(n)) {
      if (kind === 'int' && !Number.isInteger(n)) return { type: 'invalid', message: t('Tam sayı gerekli.') };
      if (spec.positive && !(n > 0)) return { type: 'invalid', message: t('Değer sıfırdan büyük olmalı.') };
      return { type: 'value', value: n };
    }
    if (spec.points) return { type: 'other', text: s }; // nokta ile de girilebilir (ör. yarıçap, açı)
    return { type: 'invalid', message: spec.keywords?.length ? t('Sayı ya da seçenek anahtar sözcüğü gerekli.') : t('Sayı gerekli.') };
  }
  if (kind === 'keyword') return { type: 'invalid', message: t('Geçersiz seçenek anahtar sözcüğü.') };
  return { type: 'other', text: s };
}

// ------------------------------------------------------------------ istem metni
/**
 * İstem tanımı ve metni. text: istemin kendisi ("Sonraki noktayı belirtin"), title: komut adı ("ÇİZGİ").
 * default: anahtar sözcük kimliği ya da değer; defaultText: serbest metin (<ilk noktayı yer değiştirme olarak kullan>).
 */
export function makeSpec(text, opts = {}) {
  const lang = opts.lang || getLang();
  const keywords = (opts.keywords || []).filter(Boolean);
  const list = keywords.map(normKw);
  const defKw = opts.default != null && typeof opts.default === 'string' ? list.find((k) => k.id === opts.default) : null;
  const parts = [];
  if (opts.title) parts.push({ s: `${opts.title} — ` });
  parts.push({ s: text });
  if (list.length && !opts.hideKeywords) {
    parts.push({ s: opts.or === false || /[?:]$/.test(text) ? ' [' : ` ${t('veya')} [` });
    list.forEach((k, i) => { if (i) parts.push({ s: '/' }); parts.push({ s: kwLabel(k.src, lang), kw: k }); });
    parts.push({ s: ']' });
  }
  let def = null;
  if (opts.defaultText != null) def = String(opts.defaultText);
  else if (defKw) def = kwLabel(defKw.src, lang);
  else if (opts.default != null && opts.default !== '') def = typeof opts.default === 'number' ? fmtNum(opts.default) : String(opts.default);
  if (def != null) parts.push({ s: ` <${def}>` });
  parts.push({ s: ':' });
  const spec = {
    ...opts, keywords, text: parts.map((p) => p.s).join(''), parts, message: text,
    defaultKw: defKw ? defKw.id : null, inputKind: opts.inputKind || 'point',
  };
  return spec;
}

/** <varsayılan> metni: ondalık birim ve derecede null (makeSpec yazar) */
function unitDefault(u, o) {
  if (o.inputKind === 'distance' && !isDecimal(u)) return formatLength(o.default, u);
  if (o.inputKind === 'angle' && !isPlainAngle(u)) return o.angle && o.angle !== 'dir' ? formatAngle(o.angle === 'rot' && u.angdir ? -o.default : o.default, u) : formatDirection(o.default, u);
  return null;
}
/** Araç istemi: tool.spec ve tool.prompt'u kurar, komut satırını günceller */
export function prompt(ed, tool, text, opts = {}) {
  if (typeof opts.default === 'number' && opts.defaultText == null) { const d = unitDefault(unitsOf(ed?.doc), opts); if (d != null) opts = { ...opts, defaultText: d }; }
  const spec = makeSpec(text, opts);
  tool.spec = spec;
  tool.prompt = spec.text;
  ed.onToolPrompt?.(tool, spec); // Ü3.2: inputKind 'selection' → src/selectobj.js
  // spaces: Boşluk metnin parçası (CAL ifadesi, katman adı) — yalnız bu istem; sonraki istem vermezse kapanır (Ü1.3)
  if (opts.spaces != null) { tool.spaces = !!opts.spaces; tool._promptSpaces = true; }
  else if (tool._promptSpaces) { tool.spaces = false; tool._promptSpaces = false; }
  if (!ed.tool || ed.tool === tool) ed.setPrompt?.(spec.text);
  return spec;
}

/** Araçta geçerli (komut satırında gösterilen) yapılandırılmış istem */
export function activeSpec(tool) { return tool?.spec && tool.spec.text === tool.prompt ? tool.spec : null; }

// ------------------------------------------------------------------ dağıtıcılar (araç onValue/onPoint/finish içinden)
let commaTold = false;
/**
 * Metin girdisini geçerli isteme dağıtır. Dönüş true: işlendi (geçersiz girdi iletisi dahil); false: araç/editor
 * kendi ayrıştırsın (ör. nokta).
 */
export function dispatchValue(ed, tool, input) {
  const spec = activeSpec(tool);
  if (!spec) return false;
  let r = readInput(spec, input);
  // UNITS: 1'6", 1/2, 45d30', 0.5r … iç birime çevrilir; nokta ('other') çevrilmez, Editor.parsePoint çevirir
  if ((r.type === 'value' || r.type === 'other' || r.type === 'invalid') && (spec.inputKind === 'distance' || spec.inputKind === 'angle')) {
    const src = NFC(input).trim(), cv = convertInput(src, unitsOf(ed?.doc), { kind: spec.inputKind, angle: spec.angle });
    if (cv === null && r.type === 'value') r = { type: 'invalid', message: t('Sayı gerekli.') }; // 1'6 (kesirli birimde fit yok): 16 sayılmaz
    if (cv != null && cv !== src && !/[,;<]/.test(cv)) r = readInput({ ...spec, keywords: [] }, cv);
  }
  if (r.type === 'enter') return dispatchEnter(ed, tool);
  if (r.type === 'keyword') {
    if (spec.onKeyword) { const res = spec.onKeyword(r.id, r.kw); return res !== false; }
    return false;
  }
  if (r.type === 'value' && spec.points && !commaTold && /^[-+]?\d+,\d+$/.test(NFC(input).trim())) {
    commaTold = true; // oturumda bir kez: AutoCAD'e alışkın kullanıcı nokta yazdığını sanabilir
    ed.app?.message?.(t('{input} sayı olarak okundu ({value}). Nokta için #{input} yazın.', { input: NFC(input).trim(), value: fmtNum(r.value) }));
  }
  if (r.type === 'value' && spec.onValue) { const res = spec.onValue(r.value); return res !== false; }
  if (r.type === 'invalid') { ed.app?.message?.(r.message, true); return true; }
  if (r.type === 'other' && spec.inputKind === 'pick' && spec.onPoint && ed.pickLast && /^_?(L|LAST|SON)$/i.test(r.text)) { ed.pickLast((p) => dispatchPoint(ed, tool, p)); return true; } // entsel: Last
  if (r.type === 'other' && spec.onText) { const res = spec.onText(r.text); return res !== false; }
  return false;
}

/** Enter/Boşluk: <varsayılan> kabul edilir (onEnter → varsayılan anahtar sözcük → varsayılan değer). true: işlendi */
export function dispatchEnter(ed, tool) {
  const spec = activeSpec(tool);
  if (!spec) return false;
  if (spec.onEnter) { const res = spec.onEnter(); return res !== false; }
  if (spec.defaultKw && spec.onKeyword) { const kw = normKw(spec.keywords.find((k) => normKw(k).id === spec.defaultKw)); return spec.onKeyword(kw.id, kw) !== false; }
  if (spec.default != null && typeof spec.default !== 'string' && spec.onValue) return spec.onValue(spec.default) !== false;
  return false;
}

/** Varsayılanı olmayan istemde boş Enter'ın iletisi */
function enterNeeds({ inputKind: k, keywords }) {
  if (k === 'keyword') return t('Geçersiz seçenek anahtar sözcüğü.');
  if (k === 'int' || k === 'real' || k === 'distance' || k === 'angle') return keywords.length ? t('Sayı ya da seçenek anahtar sözcüğü gerekli.') : t('Sayı gerekli.');
  if (k === 'string') return t('Değer gerekli.');
  return keywords.length ? t('Nokta ya da seçenek anahtar sözcüğü gerekli.') : t('Nokta gerekli.');
}

/** Nokta girdisi (tıklama ya da yazılan koordinat). true: işlendi */
export function dispatchPoint(ed, tool, p, ev) {
  const spec = activeSpec(tool);
  if (!spec?.onPoint) return false;
  if (spec.inputKind !== 'pick' && p) ed.lastPoint = p; // LASTPOINT
  return spec.onPoint(p, ev) !== false;
}

/**
 * İstemden yönetilen araç: onPoint/onValue/finish geçerli isteme gider. def: {start(tool), preview?, base?, cancel?…}
 * start(tool) ilk istemi kurar. Seçenek bir değer gerektiriyorsa işleyici yeni bir prompt() açar (ayrı değer istemi).
 */
export function promptTool(ed, def) {
  const tool = {
    ...def,
    prompt: '',
    onPoint(p, ev) {
      if (dispatchPoint(ed, tool, p, ev)) return;
      const spec = activeSpec(tool);
      if (spec && (spec.inputKind === 'keyword' || spec.inputKind === 'int' || spec.inputKind === 'string')) ed.app?.message?.(t('Bu istemde nokta kullanılamaz.'), true);
    },
    onValue(s) { return dispatchValue(ed, tool, s); },
    finish() {
      if (dispatchEnter(ed, tool)) return;
      const spec = activeSpec(tool);
      if (!spec || spec.message === first) { ed.finishTool(); return; }
      ed.app?.message?.(enterNeeds(spec), true); // alt istem: Enter komutu bitirip girilenleri atmaz, istem yinelenir (AutoCAD)
    },
  };
  def.start(tool);
  const first = tool.spec?.message; // komutun ilk istemi: burada Enter komutu bitirir
  return tool;
}

/** Komut satırı/çip için seçenek listesi: [{label, short, submit, isDefault, kw}] */
export function specOptions(spec, lang = getLang()) {
  if (!spec) return [];
  return (spec.keywords || []).map((k) => {
    const n = normKw(k);
    return { label: kwLabel(k, lang), short: kwShort(k, lang), submit: '_' + n.key.replace(/\s+/g, ''), isDefault: spec.defaultKw === n.id, kw: n };
  });
}
