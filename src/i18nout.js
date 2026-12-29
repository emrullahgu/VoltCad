// Arayüz dilinde üretilmiş metnin belgenin çıktı diline çevrilmesi — saf mantık, DOM yok. Belge: docs/features/i18n.md
//
// Hesap çekirdekleri uyarı ve bulgu iletilerini, modül düzeyindeki etiket tabloları da adları arayüz için t() ile üretir.
// Bunlar CSV / XLSX / PDF'e yazılırken belge dili arayüzden farklıysa karışık dilli dosya çıkar. toOut(metin) metni arayüz
// dilinin katalog kalıplarıyla ("Dönem tarihi ({date}) …") eşler, parametreleri geri alır ve çıktı dilinde yeniden kurar.
// Eşleşme yoksa (kullanıcı metni, zaten çıktı dilinde) metin değişmeden döner. YALNIZ program iletilerine uygulanır:
// kullanıcının yazdığı alanlara (tanım, ad, not) uygulanmaz.
import { getLang, getOutLang, tOut, tnOut, tcOut, catalogOf, catalogRevision, numLocale, SOURCE_LANG } from './i18n.js';
import { SYMBOLS, DYNAMIC_SYMBOLS, RENAMED_LABELS } from './symbols.js';
import { isDataText } from './i18n-data.js';

const CTX = '\u0004';
const RX = /[.*+?^${}()|[\]\\]/g;
const caches = new Map(); // 'tr>en' → {src, rev, exact, lower, grams, memo}

function build(from, to) {
  const exact = new Map(), tpl = [];
  const add = (shown, key) => {
    if (typeof shown !== 'string' || !shown) return;
    if (!/\{\w+\}/.test(shown)) { const old = exact.get(shown); if (old == null || (old.includes(CTX) && !key.includes(CTX))) exact.set(shown, key); return; }
    const lits = shown.split(/\{\w+\}/), len = lits.reduce((s, x) => s + (x.match(/\p{L}/gu) || []).length, 0);
    if (len >= 4) tpl.push({ shown, key, len, anchor: lits.reduce((a, b) => (b.length > a.length ? b : a)), rx: null, names: null });
  };
  const src = catalogOf(from === SOURCE_LANG ? to : from) || {};
  for (const [key, v] of Object.entries(src)) {
    if (from === SOURCE_LANG) { const i = key.indexOf(CTX); add(i < 0 ? key : key.slice(i + 1), key); } else if (typeof v === 'string') add(v, key); else if (v) for (const f of Object.values(v)) add(f, key);
  }
  tpl.sort((a, b) => b.len - a.len);
  // kalıplar en uzun sabit parçalarının ilk 4 karakteriyle dizinlenir (her metinde 10 000 kalıp taranmasın)
  const grams = new Map();
  tpl.forEach((e, i) => { e.i = i; const g = e.anchor.slice(0, 4), a = grams.get(g); if (a) a.push(e); else grams.set(g, [e]); });
  const lower = new Map(); for (const [s, key] of exact) if (s.length < 40) { const l = s.toLocaleLowerCase(from); if (!lower.has(l)) lower.set(l, key); }
  return { exact, lower, grams, memo: new Map(), rev: catalogRevision() };
}
function match(e, text) {
  if (!text.includes(e.anchor)) return null;
  if (!e.rx) {
    e.names = [];
    e.rx = new RegExp('^' + e.shown.split(/(\{\w+\})/).map((p, j, all) => {
      const m = /^\{(\w+)\}$/.exec(p);
      if (!m) return p.replace(RX, '\\$&');
      const i = e.names.indexOf(m[1]);
      if (i >= 0) return `\\${i + 1}`;
      e.names.push(m[1]);
      // "%{v2}{v3}": bitişik iki parametrede baştaki sayı ilkine aittir ("3 (motor)" → "3", " (motor)")
      return all[j + 1] === '' && all[j + 2] ? '([-−+]?\\d(?:[\\d.,]|[ \\u00a0\\u202f](?=\\d))*|[\\s\\S]*?)' : '([\\s\\S]*?)';
    }).join('') + '$');
  }
  const m = e.rx.exec(text);
  return m && Object.fromEntries(e.names.map((n, i) => [n, m[i + 1]]));
}

/** İletinin parametresi tümüyle arayüz dilinde biçimlenmiş bir sayıysa çıktı dilinin biçimine çevrilir ("1.234,50" → "1,234.50") */
function numParam(s, from, to) {
  if (!/^[-−+]?\d[\d.,\s\u00a0\u202f]*$/.test(s)) return s;
  const seps = (l) => Object.fromEntries(new Intl.NumberFormat(numLocale(l)).formatToParts(12345.6).map((p) => [p.type, p.value]));
  const a = seps(from), b = seps(to);
  if (a.decimal === b.decimal && a.group === b.group) return s;
  const q = (x) => (/\s/.test(x) ? '[\\s\\u00a0\\u202f]' : x.replace(RX, '\\$&'));
  if (!new RegExp(`^[-−+]?(\\d{1,3}(${q(a.group)}\\d{3})+|\\d+)(${q(a.decimal)}\\d+)?$`).test(s)) return s;
  const [i, d] = s.split(a.decimal);
  return i.replace(new RegExp(q(a.group), 'g'), b.group) + (d != null ? b.decimal + d : '');
}

/** Neden listesi ("neden (1, 3); neden (bütün devreler)"): maddeler ve ayraç içleri ayrı çevrilir; çevrilemeyen madde varsa önce bütün metin aranır */
function listOut(v, depth, from) {
  const p = v.split('; '), q = p.map((x) => {
    const m = /^(.{8,}) \(([^()]*)\)$/.exec(x), y = m && toOut(m[1], depth, from);
    return m && y !== m[1] ? `${y} (${toOut(m[2], depth, from)})` : toOut(x, depth, from);
  });
  const all = q.every((x, i) => x !== p[i]) ? v : toOut(v, depth, from);
  return all === v ? q.join('; ') : all;
}

/** Program iletisi / etiketi (arayüz dilinde) → belgenin çıktı dilinde */
export function toOut(text, depth = 0, from = getLang()) {
  if (typeof text !== 'string' || !text) return text ?? '';
  const to = getOutLang();
  if (from === to) return text;
  const id = from + '>' + to, src = catalogOf(from === SOURCE_LANG ? to : from);
  if (!src) return text;
  let cache = caches.get(id);
  if (!cache || cache.src !== src || cache.rev !== catalogRevision()) caches.set(id, (cache = { src, ...build(from, to) }));
  const hit = cache.memo.get(text);
  if (hit !== undefined) return hit;
  const say = (key, p) => {
    const i = key.indexOf(CTX);
    if (i >= 0) return tcOut(key.slice(0, i), key.slice(i + 1), p);
    if (p && 'n' in p) { const n = Number(String(p.n).replace(',', '.')); return Number.isFinite(n) ? tnOut(key, n, p) : tOut(key, p); }
    return tOut(key, p);
  };
  let out = text;
  const key = cache.exact.get(text);
  if (key != null) out = say(key);
  else {
    const cand = new Set();
    for (let i = 0; i < text.length; i++) for (let n = 1; n <= 4; n++) for (const e of cache.grams.get(text.slice(i, i + n)) || []) if (e.anchor.length >= 4 ? n === 4 : e.anchor.length === n) cand.add(e);
    for (const e of [...cand].sort((a, b) => a.i - b.i)) {
      const p = match(e, text);
      if (!p) continue;
      if (depth < 2) for (const k of Object.keys(p)) {
        const m = k === 'alan' && !cache.exact.has(p[k]) && /^(.*\S)( \[[^\]]*\])$/.exec(p[k]); // alan adı ("Frekans", "Ekran kesiti [A]") kısa da olsa çevrilir
        if (m) p[k] = toOut(m[1], depth + 1, from) + m[2];
        else if (k === 'alan' || (p[k].length >= 8 && /\s/.test(p[k]))) p[k] = (k === 'list' ? listOut : toOut)(p[k], depth + 1, from); // iç içe ileti
      }
      for (const k of Object.keys(p)) {
        const m = /^( ?\()(.+)(\))$/.exec(p[k]); // " (aydınlatma)": küçük harfe çevrilmiş etiket
        const lk = m && cache.lower.get(m[2].toLocaleLowerCase(from));
        p[k] = lk != null ? m[1] + say(lk).toLocaleLowerCase(to) + m[3] : numParam(p[k], from, to);
      }
      out = say(e.key, p); break;
    }
  }
  if (cache.memo.size > 20000) cache.memo.clear();
  cache.memo.set(text, out);
  return out;
}

/** Bulgu maddeleri ("A; B; C") → çıktı dili. Kendi içinde "; " geçen madde metni bütün olarak aranır */
export function clauseOut(s) {
  const p = String(s ?? '').split('; '), out = [];
  for (let i = 0; i < p.length;) {
    let n = p.length - i, x = '';
    for (; n > 1; n--) { const y = p.slice(i, i + n).join('; '); x = toOut(y); if (x !== y) break; }
    out.push(n > 1 ? x : toOut(p[i])); i += n;
  }
  return out.join('; ');
}

const PCT = new Map();
/**
 * Yüzde işareti belge dilindeki yerinde: tr "%12,5", en "12.5%", de / fr / ru "12,5 %". v: biçimlenmiş metin (ya da sayı).
 */
export function pctOut(v, digits = 2, lang = getOutLang()) {
  const s = typeof v === 'number' ? (Number.isFinite(v) ? v.toLocaleString(numLocale(lang), { maximumFractionDigits: digits }) : '—') : String(v ?? '');
  if (!/\d/.test(s)) return s;
  let p = PCT.get(lang);
  if (!p) {
    // kalıp Intl'den; yön işaretleri atılır, dar bölünmez boşluk olağan bölünmez boşluk olur (standart PDF yazı tipinde var)
    p = (0.55).toLocaleString(numLocale(lang), { style: 'percent' }).replace(/[\u200e\u200f\u061c]/g, '').replace(/\u202f/g, '\u00a0').split(/\d+/);
    PCT.set(lang, p = p.length === 2 ? p : ['', '%']);
  }
  return p[0] + s + p[1];
}

/** Arayüzde yüzde: biçimlenmiş sayı → tr "%9,4", en "9.4%" (arayüz dili) */
export const pctUi = (s) => (getLang() === SOURCE_LANG ? `%${s}` : pctOut(s, 2, getLang()));

/** Bugün, KULLANICININ takvim günü ("2026-05-01"). toISOString() UTC günüdür: Türkiye'de gece 00–03 arası dünü yazar. */
export const todayIso = (d = new Date()) => `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/**
 * Tarih → belge dilinde yazılı tarih (tr: 01.05.2026, en: May 1, 2026). Girdi ISO ("2026-05-01") ya da projede saklanan
 * noktalı gün.ay.yıl ("01.05.2026", tek anlamlı); başka her metin olduğu gibi kalır.
 */
export function dateOut(iso, lang = getOutLang()) {
  const s = String(iso ?? '').trim(), dm = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dm ? `${dm[3]}-${dm[2].padStart(2, '0')}-${dm[1].padStart(2, '0')}` : s);
  if (!m) return String(iso ?? '');
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (d.getUTCDate() !== +m[3] || d.getUTCMonth() !== +m[2] - 1) return s;
  return d.toLocaleDateString(numLocale(lang), lang === SOURCE_LANG ? { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' } : { timeZone: 'UTC', dateStyle: 'medium' }).replace(/[\u200e\u200f\u061c]/g, ''); // görünmez yön işareti PDF'te "?" basılmasın
}
/** Zaman damgası (toISOString, UTC) → belge dilinde yerel gün ve saat; okunamayan metin olduğu gibi kalır */
export const dateTimeOut = (at, lang = getOutLang()) => { const d = new Date(at); return at && Number.isFinite(+d) ? `${dateOut(todayIso(d), lang)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : String(at ?? ''); };
/** Zaman damgası → arayüz dilinde yerel gün ve saat */
export const dateTimeUi = (at) => dateTimeOut(at, getLang());
/** Tarih → arayüz dilinde (pencereler) */
export const dateUi = (iso) => dateOut(iso, getLang());
/**
 * Kaynak dilde (Türkçe) SAKLANAN program adı → çıktı dili. Metraj / maliyet kalem ve kategori adları anahtar oldukları için
 * arayüz dili ne olursa olsun Türkçe saklanır ("Şalt", "Otomatik sigorta (MCB) C16 A 1P"); belgeye bu işlevle yazılır.
 */
export const srcOut = (text) => toOut(text, 0, SOURCE_LANG);
/** Saklanan program iletisi → çıktı dili: arayüz dilinde ya da (kaydedildiğinde arayüz Türkçeyken) kaynak dilde yazılmış olabilir */
export const savedOut = (text) => { const s = toOut(text); return s === text ? srcOut(text) : s; };
/** Saklanan ad → çıktı dili: VoltCAD'in kendi verisiyse (katalog açıklaması, kural tablosu) çevrilir, kullanıcının yazdığı ad aynen kalır */
export const nameOut = (s) => (isDataText(s) ? srcOut(s) : s);
const AUTO_NAMES = { Alan: (v) => tOut('Alan {v}', { v }), 'Dış alan': (v) => tOut('Dış alan {v}', { v }), 'Işık kirliliği': (v) => tOut('Işık kirliliği {v}', { v }), Bölge: (n) => tcOut('aydınlatma', 'Bölge {n}', { n }), Çalışma: (n) => tOut('Çalışma {n}', { n }) };
/** Programın verdiği sıra adı ("Alan 1", "Dış alan 2 1"; Türkçe saklanmış) → çıktı dili; kullanıcının yazdığı başka ad aynen kalır. Arayüz dilinden bağımsızdır */
export const autoNameOut = (s) => { const m = /^(\D+?) (\d+(?: \d+)?)$/.exec(s ?? ''); return m && Object.hasOwn(AUTO_NAMES, m[1]) ? AUTO_NAMES[m[1]](m[2]) : s; };
const dynBase = (d) => d.label.replace(' (dinamik)', '');
const SYM_ITEMS = new Set([...SYMBOLS.map((s) => s.label), ...DYNAMIC_SYMBOLS.flatMap((d) => [dynBase(d), ...d.states.map(([s]) => `${dynBase(d)} — ${s}`)])]);
/** Sembol / blok adı (Türkçe saklanan etiket) → çıktı dili. Kullanıcının blok adı ("Pano", "TRAFO") program metni sanılıp çevrilmez. */
export const symbolOut = (s) => {
  const now = RENAMED_LABELS.get(s) ?? s, out = SYM_ITEMS.has(now) ? srcOut(now) : now;
  return out === now ? s : out; // Türkçe belgede kayıtlı ad aynen kalır
};
/** Metraj kalem adı → çıktı dili. "Ek kalemler" ve kullanıcı blokları kullanıcının yazdığı adlardır, çevrilmez. */
export const itemOut = (r) => {
  const s = String(r?.item ?? ''), i = r?.cat === 'Kanal / boru' ? s.indexOf(' — ') : -1;
  return !r || r.cat === 'Ek kalemler' ? s : r.cat === 'Semboller / bloklar' ? symbolOut(s) : i > 0 ? srcOut(s.slice(0, i)) + s.slice(i) : srcOut(s); // "Boru — E-BORU": katman adı çevrilmez
};
