// DIESEL dize değerlendiricisi: $(işlev, bağımsız değişken, …). Makrolarda $M=…, LISP'te (menucmd "M=…") kullanır. Saf mantık, DOM yok.
// getvar(ad) → dize / sayı / nokta ya da null · units: {angtos(a, kip, duyarlık), rtos(v, kip, duyarlık)} · now: Julian gün (yoksa şimdi)
// Hata biçimi AutoCAD'deki gibi metnin içinde döner: $(ad)?? bilinmeyen işlev, $(ad,??) hatalı bağımsız değişken, $? sözdizimi.
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MAX_DEPTH = 100;
class Bad extends Error {}
const pad = (n, k = 2) => String(n).padStart(k, '0');
const fmt = (v) => { if (!Number.isFinite(v)) throw new Bad(); return String(Number(v.toPrecision(12))); };

/** Julian gün → yerel tarih alanları */
function dateParts(j) {
  let z = Math.floor(j), ms = Math.round((j - z) * 86400000); if (ms >= 86400000) { ms -= 86400000; z++; }
  const d = new Date((z - 2440588) * 86400000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth(), d: d.getUTCDate(), wd: d.getUTCDay(), h: Math.floor(ms / 3600000), mi: Math.floor(ms / 60000) % 60, s: Math.floor(ms / 1000) % 60, ms: ms % 1000 };
}
export function julianNow(d = new Date()) { return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000) + 2440588 + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds() + d.getMilliseconds() / 1000) / 86400; }
export function edtime(j, pic) {
  const p = dateParts(j), h12 = p.h % 12 || 12, ampm = /AM\/PM|A\/P/i.test(pic), H = ampm ? h12 : p.h;
  return pic.replace(/MONTH|MON|MO|MSEC|MM|M|DDDD|DDD|DD|D|YYYY|YY|HH|H|SS|AM\/PM|am\/pm|A\/P|a\/p/g, (k) => {
    switch (k) {
      case 'DDDD': return DAYS[p.wd]; case 'DDD': return DAYS[p.wd].slice(0, 3); case 'DD': return pad(p.d); case 'D': return String(p.d);
      case 'MONTH': return MONTHS[p.mo]; case 'MON': return MONTHS[p.mo].slice(0, 3); case 'MO': return pad(p.mo + 1); case 'M': return String(p.mo + 1);
      case 'YYYY': return String(p.y); case 'YY': return pad(p.y % 100);
      case 'HH': return pad(H); case 'H': return String(H); case 'MM': return pad(p.mi); case 'SS': return pad(p.s); case 'MSEC': return pad(p.ms, 3);
      case 'AM/PM': return p.h < 12 ? 'AM' : 'PM'; case 'am/pm': return p.h < 12 ? 'am' : 'pm'; case 'A/P': return p.h < 12 ? 'A' : 'P'; default: return p.h < 12 ? 'a' : 'p';
    }
  });
}

/** src[i] === '(' → eşleşen parantezin ardındaki dizin; dengesizse -1. Çift tırnak içindeki parantezler sayılmaz */
export function dieselSpan(src, i) {
  let depth = 0, q = false;
  for (let k = i; k < src.length; k++) { const ch = src[k]; if (ch === '"') q = !q; else if (q) continue; else if (ch === '(') depth++; else if (ch === ')' && !--depth) return k + 1; }
  return -1;
}
function splitArgs(s) {
  const out = []; let q = false, depth = 0, from = 0;
  for (let k = 0; k < s.length; k++) { const ch = s[k]; if (ch === '"') q = !q; else if (q) continue; else if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === ',' && !depth) { out.push(s.slice(from, k)); from = k + 1; } }
  out.push(s.slice(from)); return out;
}

export function evalDiesel(text, env = {}) {
  const num = (s) => { const x = String(s).trim(); if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(x)) throw new Bad(); return Number(x); };
  const int = (s) => Math.trunc(num(s));
  const show = (v) => (v == null ? '' : Array.isArray(v) ? v.map((x) => fmt(Number(x))).join(',') : typeof v === 'number' ? fmt(v) : String(v));
  const cmp = (f) => (a) => { need(a, 2, 2); return f(num(a[0]), num(a[1])) ? '1' : '0'; };
  const need = (a, lo, hi = Infinity) => { if (a.length < lo || a.length > hi) throw new Bad(); };
  const bits = (f) => (a) => { need(a, 1); return String(a.map(int).reduce(f)); };
  const F = {
    '+': (a) => { need(a, 1); return fmt(a.map(num).reduce((x, y) => x + y)); }, '-': (a) => { need(a, 1); return fmt(a.length === 1 ? -num(a[0]) : a.map(num).reduce((x, y) => x - y)); },
    '*': (a) => { need(a, 1); return fmt(a.map(num).reduce((x, y) => x * y)); }, '/': (a) => { need(a, 1); return fmt(a.map(num).reduce((x, y) => x / y)); },
    '=': cmp((x, y) => x === y), '<': cmp((x, y) => x < y), '>': cmp((x, y) => x > y), '!=': cmp((x, y) => x !== y), '<=': cmp((x, y) => x <= y), '>=': cmp((x, y) => x >= y),
    AND: bits((x, y) => x & y), OR: bits((x, y) => x | y), XOR: bits((x, y) => x ^ y),
    ANGTOS: (a) => { need(a, 1, 3); return env.units.angtos(num(a[0]), a[1] == null ? null : int(a[1]), a[2] == null ? null : int(a[2])); },
    RTOS: (a) => { need(a, 1, 3); return env.units.rtos(num(a[0]), a[1] == null ? null : int(a[1]), a[2] == null ? null : int(a[2])); },
    EDTIME: (a) => { need(a, 2); const j = num(a[0]); return edtime(j || env.now || julianNow(), a.slice(1).join(',').replace(/^\s+/, '')); },
    EQ: (a) => { need(a, 2, 2); return plainParen(a[0]) === plainParen(a[1]) ? '1' : '0'; }, FIX: (a) => { need(a, 1, 1); return String(int(a[0])); },
    GETENV: (a) => { need(a, 1, 1); return show(env.getenv?.(a[0].trim())); }, GETVAR: (a) => { need(a, 1, 1); const v = env.getvar?.(a[0].trim()); return show(v); },
    INDEX: (a) => { need(a, 2, 2); return (a[1].split(',')[int(a[0])] ?? '').trim(); }, NTH: (a) => { need(a, 2); const i = int(a[0]); if (i < 0) throw new Bad(); return a[i + 1] ?? ''; },
    LINELEN: () => '240', STRLEN: (a) => { need(a, 1, 1); return String(a[0].length); }, UPPER: (a) => { need(a, 1, 1); return a[0].toUpperCase(); },
    SUBSTR: (a) => { need(a, 2, 3); const s = int(a[1]); if (s < 1) throw new Bad(); return a[0].substr(s - 1, a[2] == null ? undefined : Math.max(0, int(a[2]))); },
  };
  const run = (s, depth) => {
    if (depth > MAX_DEPTH) return '$?';
    let out = '';
    for (let i = 0; i < s.length;) {
      if (s[i] === '$' && s[i + 1] === '(') { const e = dieselSpan(s, i + 1); if (e < 0) return out + '$?'; out += call(s.slice(i + 2, e - 1), depth + 1); i = e; continue; }
      if (s[i] === '"') { // tırnak içi değerlendirilmez; "" tek tırnak karakteridir
        let k = i + 1, q = ''; for (; k < s.length; k++) { if (s[k] === '"') { if (s[k + 1] !== '"') break; k++; } q += s[k]; }
        out += q; i = k + 1; continue;
      }
      out += s[i++];
    }
    return out;
  };
  const call = (body, depth) => {
    const raw = splitArgs(body), name = run(raw.shift(), depth).trim(), key = name.toUpperCase();
    if (key === 'EVAL') return raw.length === 1 ? run(run(raw[0], depth), depth) : `$(${name},??)`;
    if (key === 'IF') { // yalnız seçilen dal değerlendirilir
      if (raw.length < 2 || raw.length > 3) return `$(${name},??)`;
      try { return int(run(raw[0], depth)) ? run(raw[1], depth) : raw[2] == null ? '' : run(raw[2], depth); } catch (e) { if (e instanceof Bad) return `$(${name},??)`; throw e; }
    }
    const f = Object.prototype.hasOwnProperty.call(F, key) ? F[key] : null; if (!f) return `$(${name})??`;
    try { return f(raw.map((x) => run(x, depth))); } catch (e) { if (e instanceof Bad) return `$(${name},??)`; throw e; }
  };
  return run(String(text), 0);
}

/**
 * Makro satırındaki $M= ifadelerini değerlendirir → {text, error?}. Sistem değişkeninden gelen metin (dosya adı, katman adı …) komut ekleyemez:
 * ayırıcılar (; ^ satır sonu) boşluğa döner ve kaynakta yazılmamış "(" sonuçta LISP olarak çalıştırılmaz (lispOk: false).
 * Değişken değerindeki "(" ayrıca VALUE_PAREN ile işaretlenir: aynı makroda yazılmış LISP bulunsa da değer ifade başlatamaz (marked: işaretli metin; plainParen geri çevirir).
 */
export const VALUE_PAREN = '';
export const plainParen = (s) => s.replaceAll(VALUE_PAREN, '(');
export function expandMacro(src, env) {
  const dry = env == null; // yalnız ayraç denetimi (makro doğrulaması)
  const clean = (v) => (typeof v === 'string' ? v.replace(/[;^\\\r\n]/g, ' ').replaceAll('(', VALUE_PAREN) : v), e = { ...env, getvar: (n) => clean(env?.getvar?.(n)), getenv: (n) => clean(env?.getenv?.(n)) };
  let out = '', lispOk = false;
  for (let i = 0; i < src.length;) {
    if (/^\$M=/i.test(src.slice(i, i + 3))) {
      i += 3; // ifade: ardışık $(…) çağrıları ve aradaki metin; boşluk ya da ; ile biter
      let k = i; while (k < src.length && !/[\s;]/.test(src[k])) { if (src[k] === '$' && src[k + 1] === '(') { const z = dieselSpan(src, k + 1); if (z < 0) return { error: 'span' }; k = z; } else k++; }
      out += dry ? '' : evalDiesel(src.slice(i, k), e); i = k; continue;
    }
    if (src[i] === '(' ) lispOk = true;
    out += src[i++];
  }
  return { text: plainParen(out), marked: out, lispOk };
}
