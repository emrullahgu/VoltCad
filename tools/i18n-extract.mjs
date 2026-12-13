// VoltCAD i18n çıkarıcı / denetleyici. Ayrıntı: docs/features/i18n.md
//
// Kullanım:
//   node tools/i18n-extract.mjs                 özet: kullanılan anahtarlar, her katalog için eksik / bayat / boş / yer tutucu hatası
//   node tools/i18n-extract.mjs --write         + src/locales/<dil>/_missing.json raporlarını yaz (çevrilecek anahtarlar, değer "")
//   node tools/i18n-extract.mjs --check         yer tutucu uyuşmazlığında (ör. {n} çeviride yok) çıkış kodu 1
//   node tools/i18n-extract.mjs --literals      HENÜZ SARILMAMIŞ Türkçe dizgi sayıları (dosya ve grup bazında) — fan-out'u yönlendirir
//        [--top=40] [--json] [--file=src/ext/foo.js  (o dosyanın dizgilerini satır numarasıyla listeler)]
//   --root=<dizin>                              başka kök (sınama fikstürleri)
//
// Tanınan çağrılar (yalnız i18n.js'i içe aktaran dosyalarda): t, tn, tc, tOut, tnOut, tcOut, N_ (yalnız işaret) ve HTML'de
// data-i18n / data-i18n-title / data-i18n-placeholder / data-i18n-aria-label öznitelikleri.
//
// Web worker denetimi: worker giriş dosyalarında (new Worker(new URL('…', import.meta.url)) hedefleri ve *.worker.js)
// t/tn/tc/tOut… çağrısı HATADIR (--check çıkış 1): worker'da katalog yüklenmez, t() hep Türkçe döner. Worker'ın
// içe aktardığı modüllerdeki çağrılar UYARIDIR (modül ana iş parçacığında da çalışabilir). Worker'da N_() kullanın.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const I18N_FNS = new Set(['t', 'tn', 'tc', 'tOut', 'tnOut', 'tcOut', 'N_']);
/** Çeviri YAPAN çağrılar (N_ yalnız işaretler; worker'da serbest) */
export const TRANSLATING_FNS = new Set(['t', 'tn', 'tc', 'tOut', 'tnOut', 'tcOut']);
const CTX = '\u0004';
const TR_CHARS = /[çğıöşüÇĞİÖŞÜ]/;
// Türkçe harf içermeyen yaygın Türkçe sözcükler (yalnız küçük/karışık harfli metinlerde aranır)
const TR_WORDS = /(^|[^A-Za-z])(ve|veya|bir|ile|yok|tamam|kapat|kaydet|sil|ekle|hesap|katman|sembol|dosya|nesne|hata|yeni|adet|toplam|kablo|pano|devre|metin|blok|pafta|bul|yatay|sabit|dik|paralel|otomatik|bilgi|rapor|liste|ayar|ayarlar|evet|kat|oda|priz|anahtar|sigorta|yaz|oku|olarak|olan|lutfen|alan|mesafe|boyut|deneme|kontrol|sonra|once|tablo|sayfa|renk|kalem|kapak|baglanti|hat|ana|alt|orta|tek|cift|sayi|kalan|yalniz|nokta|merkez|yaricap|aci|kenar|duvar|daire|kopyala|aynala|uzat|dizi|elips|geri|yinele|kopar|revizyon|izgara|tarama|bulut|resim|betik|konsolu|gizle|goster)(?=$|[^A-Za-z])/i;
const REGEX_PREV_KW = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const SKIP_CALLEES = new Set(['registerCommand', 'RegExp', 'require', 'importScripts', 'getElementById', 'querySelector', 'querySelectorAll', 'closest',
  'includes', 'startsWith', 'endsWith', 'indexOf', 'lastIndexOf', 'split', 'replace', 'replaceAll', 'match', 'getItem', 'setItem', 'removeItem',
  'addEventListener', 'removeEventListener', 'dispatchEvent', 'postMessage', 'createElement', 'getAttribute', 'setAttribute', 'hasAttribute', 'toggle', 'contains']);
const CONSOLE_FNS = new Set(['log', 'warn', 'error', 'info', 'debug', 'trace', 'assert']);

// ------------------------------------------------------------------ JS sözcükleyici (yorum, dizgi, şablon, regex farkında)

/**
 * Basit JS sözcükleyici. Belirteçler: {t:'id'|'num'|'p'|'str'|'tpl'|'re', v, line, end?}
 * 'tpl' belirteci şablonun BAŞINDA üretilir; .quasis (düz metin parçaları) ve .exprs (ifade sayısı) şablon bitince dolar;
 * ${…} içindeki belirteçler araya normal şekilde girer, şablon sonu {t:'tplend'} ile işaretlenir.
 */
export function tokenize(src) {
  const toks = [];
  let i = 0, line = 1;
  const n = src.length;
  const tplStack = []; // { tok, depth }
  let braceDepth = 0;
  const prevSig = () => toks[toks.length - 1];
  const regexAllowed = () => {
    const p = prevSig();
    if (!p) return true;
    if (p.t === 'num' || p.t === 'str' || p.t === 're' || p.t === 'tplend') return false;
    if (p.t === 'id') return REGEX_PREV_KW.has(p.v);
    if (p.t === 'p') return !(p.v === ')' || p.v === ']' || p.v === '++' || p.v === '--');
    return true;
  };
  const readTemplate = (tok) => {
    // i: '`' sonrası ya da '}' sonrası; şablon metnini oku
    let buf = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { buf += src[i] + (src[i + 1] ?? ''); if (src[i + 1] === '\n') line++; i += 2; continue; }
      if (c === '`') { i++; tok.quasis.push(buf); toks.push({ t: 'tplend', line }); return; }
      if (c === '$' && src[i + 1] === '{') { i += 2; tok.quasis.push(buf); tok.exprs++; tplStack.push({ tok, depth: braceDepth }); braceDepth++; return; }
      if (c === '\n') line++;
      buf += c; i++;
    }
    tok.quasis.push(buf);
  };
  if (src.startsWith('#!')) { while (i < n && src[i] !== '\n') i++; }
  while (i < n) {
    const c = src[i];
    if (c === '\n') { line++; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '﻿' || c === ' ') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; for (let k = i; k < end; k++) if (src[k] === '\n') line++; i = end; continue; }
    if (c === '"' || c === "'") {
      const startLine = line; let j = i + 1, v = '';
      while (j < n && src[j] !== c) {
        if (src[j] === '\\') { const d = src[j + 1]; v += d === 'n' ? '\n' : d === 't' ? '\t' : d === 'u' && src[j + 2] === '{' ? String.fromCodePoint(parseInt(src.slice(j + 3, src.indexOf('}', j)), 16)) : d === 'u' ? String.fromCharCode(parseInt(src.slice(j + 2, j + 6), 16)) : d === '\n' ? '' : d; if (d === 'u') { j += src[j + 2] === '{' ? src.indexOf('}', j) - j + 1 : 6; continue; } if (d === '\n') line++; j += 2; continue; }
        if (src[j] === '\n') break; // sonlanmamış dizgi
        v += src[j]; j++;
      }
      toks.push({ t: 'str', v, line: startLine }); i = j + 1; continue;
    }
    if (c === '`') { const tok = { t: 'tpl', quasis: [], exprs: 0, line }; toks.push(tok); i++; readTemplate(tok); continue; }
    if (c === '}' && tplStack.length && tplStack[tplStack.length - 1].depth === braceDepth - 1) {
      braceDepth--; const { tok } = tplStack.pop(); i++; readTemplate(tok); continue;
    }
    if (c === '/' && regexAllowed()) {
      let j = i + 1, inClass = false;
      while (j < n && src[j] !== '\n') {
        const d = src[j];
        if (d === '\\') { j += 2; continue; }
        if (d === '[') inClass = true; else if (d === ']') inClass = false; else if (d === '/' && !inClass) break;
        j++;
      }
      j++; while (j < n && /[a-z]/i.test(src[j])) j++;
      toks.push({ t: 're', v: src.slice(i, j), line }); i = j; continue;
    }
    if (/[A-Za-z_$À-￿]/.test(c)) { let j = i + 1; while (j < n && /[\w$À-￿]/.test(src[j])) j++; toks.push({ t: 'id', v: src.slice(i, j), line }); i = j; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) { let j = i + 1; while (j < n && /[\w.]/.test(src[j])) j++; toks.push({ t: 'num', v: src.slice(i, j), line }); i = j; continue; }
    const three = src.slice(i, i + 3), two = src.slice(i, i + 2);
    let p = c;
    if (['===', '!==', '...', '**=', '<<=', '>>=', '&&=', '||=', '??='].includes(three)) p = three;
    else if (['==', '!=', '<=', '>=', '=>', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'].includes(two)) p = two;
    if (p === '{') braceDepth++; else if (p === '}') braceDepth--;
    toks.push({ t: 'p', v: p, line }); i += p.length;
  }
  return toks;
}

// ------------------------------------------------------------------ çağrı çıkarımı

const strOf = (tok) => (tok?.t === 'str' ? tok.v : tok?.t === 'tpl' && tok.exprs === 0 ? tok.quasis[0] ?? '' : null);
const importsI18n = (src) => /\bfrom\s+['"][^'"]*i18n(\.js)?['"]/.test(src) || /import\s*\(\s*['"][^'"]*i18n(\.js)?['"]\s*\)/.test(src);

/** Dosyadaki t/tn/tc/tOut… çağrılarını bul. Dönüş: [{fn, key, msg, ctx?, plural?, line, dynamic?}] */
export function extractCalls(src, { requireImport = true } = {}) {
  if (requireImport && !importsI18n(src)) return [];
  const toks = tokenize(src);
  const out = [];
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t !== 'id' || !I18N_FNS.has(tk.v) || toks[k + 1]?.v !== '(') continue;
    const prev = toks[k - 1];
    if (prev && (prev.v === '.' || prev.v === '?.') && toks[k - 2]?.v !== 'i18n') continue;
    if (prev && prev.t === 'id' && (prev.v === 'function' || prev.v === 'const' || prev.v === 'let' || prev.v === 'var')) continue;
    // argümanlar: üst düzey virgüllere göre (yalnız ilk iki argüman gerekir)
    const args = []; let depth = 0, cur = [];
    for (let j = k + 2; j < toks.length; j++) {
      const a = toks[j];
      if (a.t === 'p' && (a.v === '(' || a.v === '[' || a.v === '{')) depth++;
      if (a.t === 'p' && (a.v === ')' || a.v === ']' || a.v === '}')) { if (depth === 0) { args.push(cur); break; } depth--; }
      if (a.t === 'p' && a.v === ',' && depth === 0) { args.push(cur); cur = []; if (args.length >= 2) break; continue; }
      cur.push(a);
    }
    const single = (arr) => (arr && (arr.length === 1 || (arr.length === 2 && arr[1].t === 'tplend')) ? strOf(arr[0]) : null);
    const fn = tk.v, line = tk.line;
    if (fn === 'tc' || fn === 'tcOut') {
      const ctx = single(args[0]), msg = single(args[1]);
      if (ctx == null || msg == null) { out.push({ fn, line, dynamic: true }); continue; }
      out.push({ fn, ctx, msg, key: ctx + CTX + msg, line });
    } else {
      const msg = single(args[0]);
      if (msg == null) { out.push({ fn, line, dynamic: true }); continue; }
      const rec = { fn, msg, key: msg, line };
      if (fn === 'tn' || fn === 'tnOut') { const pl = single(args[1]); if (pl != null) rec.plural = pl; }
      out.push(rec);
    }
  }
  return out;
}

/** HTML data-i18n öznitelikleri. Dönüş: [{attr, key, line}] */
export function extractDataAttrs(html) {
  const out = [];
  const re = /data-i18n(-title|-placeholder|-aria-label)?(?:\s*=\s*("([^"]*)"|'([^']*)'))?(?=[\s>\/])/g;
  let m;
  while ((m = re.exec(html))) {
    const key = (m[3] ?? m[4] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const line = html.slice(0, m.index).split('\n').length;
    if (key) out.push({ attr: 'data-i18n' + (m[1] || ''), key, line });
    else if (!m[1]) { // boş data-i18n: öğenin metni anahtar
      const rest = html.slice(re.lastIndex); const tm = /^[^>]*>([^<]*)</.exec(rest);
      const txt = tm ? tm[1].trim() : '';
      if (txt) out.push({ attr: 'data-i18n', key: txt, line });
    }
  }
  return out;
}

// ------------------------------------------------------------------ sarılmamış Türkçe dizgiler

export function looksTurkish(s) {
  if (!s || !/[A-Za-zçğıöşüÇĞİÖŞÜ]/.test(s)) return false;
  if (/^[A-ZÇĞİÖŞÜ0-9_.\-/]+$/.test(s)) return false; // TEK BÜYÜK HARFLİ BELİRTEÇ: komut / katman / blok / öznitelik etiketi
  if (/^(https?:|data:|blob:|\.{0,2}\/|#[\w-]+$|[\w-]+\.(js|json|css|svg|png|dxf|dwg|wasm)$)/i.test(s)) return false;
  if (TR_CHARS.test(s)) return true;
  if (/[a-z]/.test(s) && TR_WORDS.test(s)) return true;
  return false;
}

/**
 * Henüz sarılmamış Türkçe dizgi değişmezleri. Hariç: yorumlar, regex'ler, i18n çağrı argümanları, registerCommand
 * (komut adları), console.*, import/export kaynakları, nesne anahtarları ('x': …), case 'x':, karşılaştırmalar
 * (=== 'x'), obj['x'], veri eşleme yöntemleri (includes/startsWith/split/replace/getItem…), tek büyük harfli belirteçler.
 */
export function findTurkishLiterals(src) {
  const handled = importsI18n(src);
  const toks = tokenize(src);
  const out = [];
  const stack = []; // { skip, err }
  const inSkip = () => stack.some((f) => f.skip);
  const inErr = () => stack.some((f) => f.err);
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t === 'p') {
      if (tk.v === '(' || tk.v === '[' || tk.v === '{') {
        let skip = false, err = false;
        if (tk.v === '(') {
          const p1 = toks[k - 1], p2 = toks[k - 2], p3 = toks[k - 3];
          if (p1?.t === 'id') {
            const member = p2?.v === '.' || p2?.v === '?.';
            if (/^(Error|TypeError|RangeError|SyntaxError)$/.test(p1.v)) err = true;
            if (SKIP_CALLEES.has(p1.v)) skip = true;
            else if (member && p3?.v === 'console' && CONSOLE_FNS.has(p1.v)) skip = true;
            else if (handled && I18N_FNS.has(p1.v) && (!member || p3?.v === 'i18n')) skip = true;
          }
        }
        stack.push({ skip, err });
      } else if (tk.v === ')' || tk.v === ']' || tk.v === '}') stack.pop();
      continue;
    }
    if (tk.t !== 'str' && tk.t !== 'tpl') continue;
    const text = tk.t === 'str' ? tk.v : tk.quasis.join('${…}');
    if (!looksTurkish(text)) continue;
    if (inSkip()) continue;
    const prev = toks[k - 1], next = tk.t === 'tpl' ? null : toks[k + 1];
    if (prev?.t === 'id' && (prev.v === 'from' || prev.v === 'import' || prev.v === 'case')) continue;
    if (next?.v === ':' && (prev?.v === '{' || prev?.v === ',')) continue; // nesne anahtarı
    if ([prev?.v, next?.v].some((v) => v === '===' || v === '!==' || v === '==' || v === '!=')) continue;
    if (prev?.v === '[' && next?.v === ']' && toks[k - 2] && (toks[k - 2].t === 'id' || toks[k - 2].v === ')' || toks[k - 2].v === ']')) continue;
    out.push(inErr() ? { line: tk.line, text, kind: 'error' } : { line: tk.line, text });
  }
  return out;
}

/** index.html vb.: data-i18n'siz metin düğümleri ve title/placeholder/alt/aria-label/meta içerik öznitelikleri */
export function findTurkishInHtml(html) {
  const out = [];
  const clean = html.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' ')).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, (m) => m.replace(/[^\n]/g, ' '));
  const lineAt = (idx) => clean.slice(0, idx).split('\n').length;
  const tagRe = /<([a-zA-Z][\w-]*)([^>]*)>([^<]*)/g;
  let m;
  while ((m = tagRe.exec(clean))) {
    const attrs = m[2], text = m[3].trim();
    const has = (a) => new RegExp(`\\b${a}\\s*=`).test(attrs);
    for (const [, name, v1, v2] of attrs.matchAll(/\b(title|placeholder|alt|aria-label|content)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const v = v1 ?? v2 ?? '';
      if (name === 'content' && !/\bname\s*=\s*"(description|keywords)"/.test(attrs)) continue;
      if (has('data-i18n-' + name)) continue;
      if (looksTurkish(v)) out.push({ line: lineAt(m.index), text: v, attr: name });
    }
    if (text && !has('data-i18n') && looksTurkish(text)) out.push({ line: lineAt(m.index), text });
  }
  return out;
}

// ------------------------------------------------------------------ katalog denetimi

export function placeholders(s) { return [...new Set(String(s ?? '').match(/\{\w+\}/g) || [])].sort(); }
const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Katalog denetimi. used: Map(anahtar → {plural?:bool}); catalog: { anahtar: çeviri|{one,other…} }
 * Dönüş: { missing[], stale[], empty[], mismatch[{key, expected, got, form?}] }
 */
export function checkCatalog(used, catalog) {
  const res = { missing: [], stale: [], empty: [], mismatch: [] };
  for (const key of used.keys()) if (!(key in catalog)) res.missing.push(key);
  for (const [key, val] of Object.entries(catalog)) {
    if (key.startsWith('//')) continue;
    if (!used.has(key)) res.stale.push(key);
    const srcText = key.includes(CTX) ? key.slice(key.indexOf(CTX) + 1) : key;
    const expected = placeholders(srcText);
    const isPlural = used.get(key)?.plural || (val && typeof val === 'object');
    if (val === '' || val == null) { res.empty.push(key); continue; }
    if (typeof val === 'string') {
      const exp = isPlural && !expected.includes('{n}') ? [...expected, '{n}'].sort() : expected;
      const got = placeholders(val);
      // çoğul anahtarda {n} çeviride isteğe bağlıdır; diğer yer tutucular birebir olmalı
      const ok = isPlural ? sameSet(got.filter((x) => x !== '{n}'), exp.filter((x) => x !== '{n}')) : sameSet(got, expected);
      if (!ok) res.mismatch.push({ key, expected: exp, got });
    } else if (typeof val === 'object') {
      const forms = Object.entries(val);
      if (!forms.length || forms.some(([, v]) => v === '' || v == null)) { res.empty.push(key); }
      for (const [form, v] of forms) {
        if (v === '' || v == null) continue;
        const got = placeholders(v);
        const need = expected.filter((x) => x !== '{n}');
        const okForm = sameSet(got.filter((x) => x !== '{n}'), need) && (form === 'one' || form === 'zero' || form === 'two' || got.includes('{n}') || !expected.includes('{n}'));
        if (!okForm) res.mismatch.push({ key, form, expected, got });
      }
    }
  }
  return res;
}

// ------------------------------------------------------------------ dosya tarama

function walk(dir, filter, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name === 'node_modules' || ent.name.startsWith('.')) continue;
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walk(p, filter, acc); else if (filter(p)) acc.push(p);
  }
  return acc;
}
const rel = (root, p) => path.relative(root, p).split(path.sep).join('/');

export function sourceFiles(root) {
  const js = walk(path.join(root, 'src'), (p) => /\.(m?js|cjs)$/.test(p));
  const el = walk(path.join(root, 'electron'), (p) => /\.(m?js|cjs)$/.test(p));
  const html = [path.join(root, 'index.html')].filter((p) => fs.existsSync(p));
  return { js: [...js, ...el], html };
}

/** Tüm kullanılan anahtarlar: Map(anahtar → {plural, out, uses:[{file,line,fn}]}) + dinamik çağrılar */
export function collectUsed(root) {
  const used = new Map(), dynamic = [];
  const add = (key, info) => {
    const u = used.get(key) || { plural: false, out: false, uses: [] };
    if (info.plural) u.plural = true;
    if (info.out) u.out = true;
    u.uses.push({ file: info.file, line: info.line, fn: info.fn });
    used.set(key, u);
  };
  const { js, html } = sourceFiles(root);
  for (const f of js) {
    const src = fs.readFileSync(f, 'utf8');
    for (const c of extractCalls(src)) {
      if (c.dynamic) { dynamic.push({ file: rel(root, f), line: c.line, fn: c.fn }); continue; }
      add(c.key, { file: rel(root, f), line: c.line, fn: c.fn, plural: c.fn === 'tn' || c.fn === 'tnOut', out: c.fn.endsWith('Out') });
    }
    // JS içinde yalnız dizgi/şablon değişmezlerindeki HTML parçaları (yorumlar ve kod değil)
    if (src.includes('data-i18n')) for (const tk of tokenize(src)) {
      const text = tk.t === 'str' ? tk.v : tk.t === 'tpl' ? tk.quasis.join('') : '';
      if (text.includes('data-i18n')) for (const a of extractDataAttrs(text)) add(a.key, { file: rel(root, f), line: tk.line + a.line - 1, fn: a.attr });
    }
  }
  for (const f of html) for (const a of extractDataAttrs(fs.readFileSync(f, 'utf8'))) add(a.key, { file: rel(root, f), line: a.line, fn: a.attr });
  return { used, dynamic };
}

/** src/locales/<dil>/<grup>.json → { dil: { birleşik, gruplar: {grup: obj}, conflicts[] } } ('_' ile başlayanlar hariç) */
export function loadCatalogs(root) {
  const dir = path.join(root, 'src', 'locales');
  const out = {};
  if (!fs.existsSync(dir)) return out;
  for (const lang of fs.readdirSync(dir)) {
    const ld = path.join(dir, lang);
    if (!fs.statSync(ld).isDirectory()) continue;
    const merged = {}, groups = {}, conflicts = [];
    for (const f of fs.readdirSync(ld).filter((x) => x.endsWith('.json') && !x.startsWith('_')).sort()) {
      const obj = JSON.parse(fs.readFileSync(path.join(ld, f), 'utf8'));
      groups[f.replace(/\.json$/, '')] = obj;
      for (const [k, v] of Object.entries(obj)) {
        if (k.startsWith('//')) continue;
        if (k in merged && JSON.stringify(merged[k]) !== JSON.stringify(v)) conflicts.push({ key: k, group: f });
        merged[k] = v;
      }
    }
    out[lang] = { merged, groups, conflicts };
  }
  return out;
}

/** Sarılmamış Türkçe dizgiler: [{file, count, items:[{line,text}]}] (azalan) */
export function scanLiterals(root) {
  const { js, html } = sourceFiles(root);
  const res = [];
  for (const f of js) {
    const r = rel(root, f);
    if (r === 'src/i18n.js' || r.startsWith('src/locales/')) continue;
    const items = findTurkishLiterals(fs.readFileSync(f, 'utf8'));
    if (items.length) res.push({ file: r, count: items.length, items });
  }
  for (const f of html) { const items = findTurkishInHtml(fs.readFileSync(f, 'utf8')); if (items.length) res.push({ file: rel(root, f), count: items.length, items }); }
  return res.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file));
}

// ------------------------------------------------------------------ web worker'lar

const WORKER_RE = /new\s+(?:Shared)?Worker\s*\(\s*new\s+URL\s*\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url/g;
const IMPORT_RE = /(?:\bimport\s+(?:[\w$*{}\s,]+\s+from\s+)?|\bexport\s+(?:\*|\{[^}]*\})\s+from\s+|\bimport\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

function resolveRel(fromFile, spec) {
  const p = path.resolve(path.dirname(fromFile), spec);
  for (const c of [p, p + '.js', p + '.mjs', path.join(p, 'index.js')]) if (fs.existsSync(c) && fs.statSync(c).isFile()) return c;
  return null;
}

/**
 * Worker'da çalışan dosyalar: Map(mutlak yol → 'entry' | 'dep'). Giriş: new Worker(new URL('…', import.meta.url))
 * hedefleri ve *.worker.(m)js adları; 'dep': girişlerin göreli (static/dinamik) içe aktarımları, özyinelemeli.
 */
export function workerFiles(root, files = sourceFiles(root).js) {
  const res = new Map();
  const queue = [];
  const addEntry = (f) => { if (f && res.get(f) !== 'entry') { res.set(f, 'entry'); queue.push(f); } };
  for (const f of files) {
    if (/\.worker\.m?js$/.test(f)) addEntry(f);
    const src = fs.readFileSync(f, 'utf8');
    if (!src.includes('Worker')) continue;
    for (const m of src.matchAll(WORKER_RE)) addEntry(resolveRel(f, m[1]));
  }
  while (queue.length) {
    const f = queue.shift();
    let src; try { src = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const m of src.matchAll(IMPORT_RE)) {
      const d = resolveRel(f, m[1]);
      if (d && /\.(m?js)$/.test(d) && !res.has(d)) { res.set(d, 'dep'); queue.push(d); }
    }
  }
  return res;
}

/** Worker dosyalarındaki çeviri çağrıları: { errors:[{file,line,fn}], warnings:[…] } (errors: giriş dosyası) */
export function checkWorkers(root) {
  const errors = [], warnings = [];
  for (const [f, kind] of workerFiles(root)) {
    const r = rel(root, f);
    if (r === 'src/i18n.js') continue;
    for (const c of extractCalls(fs.readFileSync(f, 'utf8'))) {
      if (!TRANSLATING_FNS.has(c.fn)) continue;
      (kind === 'entry' ? errors : warnings).push({ file: r, line: c.line, fn: c.fn });
    }
  }
  return { errors, warnings };
}

/** Fan-out grubu: dizin (src/ext, src/ui, src/acis …) — kök src/ dosyaları ve electron ayrı */
export function groupOf(file) {
  const parts = file.split('/');
  if (parts[0] === 'src' && parts.length > 2) return parts.slice(0, 2).join('/');
  if (parts[0] === 'src') return 'src (kök)';
  return parts[0];
}

// ------------------------------------------------------------------ CLI

function main(argv) {
  const opt = Object.fromEntries(argv.filter((a) => a.startsWith('--')).map((a) => { const [k, v] = a.slice(2).split('='); return [k, v ?? true]; }));
  const root = path.resolve(opt.root || '.');
  if (opt.literals) {
    let res = scanLiterals(root);
    const wk = new Map([...workerFiles(root)].map(([f, k]) => [rel(root, f), k]));
    const wtag = (file) => (wk.get(file) === 'entry' ? '  [worker: N_() + ana iş parçacığında t()]' : wk.get(file) === 'dep' ? '  [worker de içe aktarır]' : '');
    if (opt.file) {
      const want = String(opt.file).replace(/\\/g, '/');
      const hit = res.find((r) => r.file === want);
      if (opt.json) console.log(JSON.stringify(hit || { file: want, count: 0, items: [] }, null, 2));
      else { console.log(`${want}: ${hit ? hit.count : 0} dizgi${wtag(want)}`); for (const it of hit?.items || []) console.log(`  ${String(it.line).padStart(5)}  ${it.attr ? `[${it.attr}] ` : ''}${it.kind === 'error' ? '[hata] ' : ''}${it.text.replace(/\n/g, '\\n')}`); }
      return 0;
    }
    const total = res.reduce((s, r) => s + r.count, 0);
    const groups = new Map();
    for (const r of res) { const g = groupOf(r.file); const x = groups.get(g) || { files: 0, count: 0, errors: 0 }; x.files++; x.count += r.count; x.errors += r.items.filter((it) => it.kind === 'error').length; groups.set(g, x); }
    const errTotal = [...groups.values()].reduce((s, g) => s + g.errors, 0);
    if (opt.json) { console.log(JSON.stringify({ total, files: res.length, groups: Object.fromEntries(groups), perFile: res.map(({ file, count, items }) => ({ file, count, errors: items.filter((it) => it.kind === 'error').length, ...(wk.has(file) ? { worker: wk.get(file) } : {}) })) }, null, 2)); return 0; }
    console.log(`Sarılmamış Türkçe dizgi: ${total} (${res.length} dosya; bunların ${errTotal} tanesi new Error(…) iletisi)\n\nGruplar:                  dizgi   (hata iletisi)`);
    for (const [g, x] of [...groups].sort((a, b) => b[1].count - a[1].count)) console.log(`  ${g.padEnd(22)} ${String(x.count).padStart(6)}  (${x.errors})  ${x.files} dosya`);
    const top = Number(opt.top) || 40;
    console.log(`\nEn çok ${top} dosya:`);
    for (const r of res.slice(0, top)) console.log(`  ${String(r.count).padStart(6)}  ${r.file}${wtag(r.file)}`);
    const wl = res.filter((r) => wk.get(r.file) === 'entry');
    if (wl.length) console.log(`\nWorker giriş dosyaları (t() orada Türkçe kalır; N_() ile işaretleyin, ana iş parçacığında t()):\n${wl.map((r) => `  ${String(r.count).padStart(6)}  ${r.file}`).join('\n')}`);
    return 0;
  }
  const { used, dynamic } = collectUsed(root);
  const cats = loadCatalogs(root);
  let bad = 0;
  console.log(`Kullanılan anahtar: ${used.size}${dynamic.length ? `  (dinamik/çıkarılamayan çağrı: ${dynamic.length})` : ''}`);
  for (const d of dynamic.slice(0, 20)) console.log(`  dinamik: ${d.file}:${d.line} ${d.fn}(…)`);
  for (const [lang, c] of Object.entries(cats)) {
    if (lang === 'tr') continue;
    const r = checkCatalog(used, c.merged);
    console.log(`\n[${lang}] katalog: ${Object.keys(c.merged).length} girdi (${Object.keys(c.groups).join(', ') || '—'})`);
    console.log(`  eksik: ${r.missing.length}  bayat (kullanılmayan): ${r.stale.length}  boş: ${r.empty.length}  yer tutucu hatası: ${r.mismatch.length}  çakışan grup: ${c.conflicts.length}`);
    for (const m of r.mismatch) console.log(`  ✗ yer tutucu: "${m.key.replace(CTX, ' | ')}"${m.form ? ` [${m.form}]` : ''} beklenen ${m.expected.join(' ') || '(yok)'}, bulunan ${m.got.join(' ') || '(yok)'}`);
    for (const x of c.conflicts) console.log(`  ! çakışma: "${x.key}" (${x.group})`);
    if (opt.verbose) { for (const k of r.missing) console.log(`  eksik: ${k}`); for (const k of r.stale) console.log(`  bayat: ${k}`); }
    bad += r.mismatch.length;
    if (opt.write) {
      const miss = Object.fromEntries(r.missing.map((k) => [k, used.get(k)?.plural ? { one: '', other: '' } : '']));
      const p = path.join(root, 'src', 'locales', lang, '_missing.json');
      fs.writeFileSync(p, JSON.stringify(miss, null, 2) + '\n');
      console.log(`  yazıldı: ${rel(root, p)} (${r.missing.length})`);
    }
  }
  const wchk = checkWorkers(root);
  for (const e of wchk.errors) console.log(`  ✗ worker: ${e.file}:${e.line} ${e.fn}(…) — worker'da katalog yok, Türkçe döner; N_() + ana iş parçacığında t()`);
  for (const w of wchk.warnings.slice(0, 20)) console.log(`  ! worker'ın içe aktardığı modül: ${w.file}:${w.line} ${w.fn}(…) — worker'dan çağrılırsa Türkçe döner`);
  if (opt.check && (bad || wchk.errors.length)) { console.error(`\n${bad} yer tutucu uyuşmazlığı, ${wchk.errors.length} worker çağrısı`); return 1; }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main(process.argv.slice(2));
