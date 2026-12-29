// Merkezî sistem değişkeni tablosu — tek kaynak (saf mantık, DOM yok). Ayrıntı: docs/features/actrec.md
//
// Daha önce iki ayrı tablo vardı: LISP (getvar)/(setvar) içindeki sabit eşleme (lisp.js) ve eklenti kaydı
// (ext-api registerSysvar → registry.sysvars). İkisi burada birleşir:
//   - ext-api registerSysvar / getSysvar / setSysvar bu tabloya yönlenir; registry.sysvars === SYSVARS.entries
//     (eski kod e.value, e.normalize, e.readOnly, e.init alanlarını aynen kullanmaya devam eder).
//   - lisp.js GETVAR / SETVAR önce bu tabloya bakar (yerleşik CLAYER, OSMODE … erişimcileri buradadır).
//
// Kayıt biçimi (define / registerSysvar):
//   {type: 'int'|'real'|'string'|'point', init|default, desc, scope: 'session'|'drawing'|'registry',
//    min, max, values: [izin verilen değerler], readOnly, normalize(v) → v (geçersizse Error),
//    onChange(v), get(ctx, e) / set(v, ctx, e) (uygulama nesnesine bağlı değişkenler; ctx = {doc, editor, app, lastPoint})}
//   scope: 'session' oturumla sınırlı; 'drawing' çizimle saklanır (.vcad docExt.sysvars ve uygunsa DXF başlığı);
//          'registry' kullanıcı tercihi (tarayıcı deposu 'voltcad.sysvars'; get/set erişimcisi olanlar kendi sahibince saklanır).
// Olaylar (on): {type: 'change', name, old, value, source} — yalnız değer gerçekten değişince; {type: 'define', name}.
// Değişiklik olayları uygulamada işlem günlüğüne (journal) yazılır (src/ext/actrec.js).
import { DOC_VARS, wcmatch } from './ops.js';
import { t, tn, numLocale } from './i18n.js';
import { parseAddAng, formatAddAng } from './tracking.js';

export const SYSVAR_SCOPES = ['session', 'drawing', 'registry'];
export const SYSVAR_TYPES = ['int', 'real', 'string', 'point'];
export const SCOPE_LABELS = { session: t('oturum'), drawing: t('çizim'), registry: t('kullanıcı') };
export const REGISTRY_KEY = 'voltcad.sysvars';

const same = (a, b) => a === b || (a != null && b != null && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b));
const up = (n) => String(n ?? '').trim().toUpperCase();
/**
 * Bağlamın belgesi. Kalıcı bir belge nesnesi yoksa (ör. bazı sınamalarda doc her çağrıda yeni belge üreten bir işlevdir)
 * null döner; çizim kapsamlı değişken o zaman değerini tablonun kendisinde tutar.
 */
export const docOf = (c) => { const d = c?.doc; return d && typeof d === 'object' ? d : null; };

/** Sayıya çevirir (BigInt, "1,5" ondalık virgül); olmazsa NaN */
export function toNumber(v) {
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.trim() !== '') return Number(v.trim().replace(',', '.'));
  return NaN;
}

/** Türe, aralığa ve izinli değerlere göre genel doğrulama (kaydın kendi normalize'ı yoksa) */
export function normalizeTyped(e, v) {
  const k = e.name;
  if (e.type === 'int' || e.type === 'real') {
    const n = toNumber(v);
    if (!Number.isFinite(n)) throw new Error(t('{name}: sayı bekleniyordu', { name: k }));
    if (e.type === 'int' && !Number.isInteger(n)) throw new Error(t('{name}: tam sayı bekleniyordu', { name: k }));
    if (e.min != null && n < e.min) throw new Error(t('{name}: en az {min} olmalı', { name: k, min: e.min }));
    if (e.max != null && n > e.max) throw new Error(t('{name}: en çok {max} olmalı', { name: k, max: e.max }));
    if (Array.isArray(e.values) && !e.values.includes(n)) throw new Error(t('{name}: geçerli değerler {values}', { name: k, values: e.values.join(', ') }));
    return n;
  }
  if (e.type === 'point') {
    const a = Array.isArray(v) ? v.map(toNumber) : String(v ?? '').split(/[,;]/).map(toNumber);
    if (a.length < 2 || a.length > 3 || a.some((x) => !Number.isFinite(x))) throw new Error(t('{name}: nokta bekleniyordu (x,y[,z])', { name: k }));
    return [a[0], a[1], a[2] ?? 0];
  }
  const s = String(v ?? '');
  if (e.maxLength != null && s.length > e.maxLength) throw new Error(t('{name}: en çok {n} karakter', { name: k, n: e.maxLength }));
  if (Array.isArray(e.values) && !e.values.some((x) => String(x).toUpperCase() === s.toUpperCase())) throw new Error(t('{name}: geçerli değerler {values}', { name: k, values: e.values.join(', ') }));
  return s;
}

/** Kullanıcıya gösterilecek değer metni (Türkçe ondalık virgül) */
export function formatSysvar(e, v = e?.value) {
  if (v == null) return '';
  if (e?.format) return e.format(v);
  const n = (x) => (+(+x).toFixed(6)).toLocaleString(numLocale(), { maximumFractionDigits: 6, useGrouping: false });
  if (Array.isArray(v)) return v.map(n).join('; ');
  if (e?.type === 'string' || typeof v === 'string') return `"${v}"`;
  if (typeof v === 'number' || typeof v === 'bigint') return n(Number(v));
  return String(v);
}

export class SysvarTable {
  constructor() {
    this.entries = {};
    this.listeners = new Set();
    this.ctx = null;           // uygulama bağlamı (lispHost: doc, editor, app, lastPoint)
    this.storage = null;       // kullanıcı kapsamlı değerler için (localStorage benzeri)
    this.saved = null;         // depodan okunan {AD: değer}
  }

  /** Erişimcili değişkenlerin varsayılan bağlamı */
  bindContext(ctx) { this.ctx = ctx || null; }

  /** Dinleyici: (ev) => void; dönüş aboneliği kaldırır */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(ev) { for (const fn of [...this.listeners]) { try { fn(ev); } catch (err) { console.warn('Sistem değişkeni dinleyicisi', err); } } }

  has(n) { return Object.prototype.hasOwnProperty.call(this.entries, up(n)); }
  entry(n) { return this.has(n) ? this.entries[up(n)] : null; }

  /** Değişken tanımlar ya da yeniden tanımlar (registerSysvar ile aynı biçim); kayıt nesnesini döndürür */
  define(name, spec = {}) {
    const k = up(name);
    if (!k) throw new Error(t('Sistem değişkeni adı boş olamaz'));
    const table = this;
    const e = { type: 'real', desc: '', ...spec, name: k, scope: SYSVAR_SCOPES.includes(spec.scope) ? spec.scope : 'session' };
    e.typed = 'type' in spec || spec.min != null || spec.max != null || Array.isArray(spec.values);
    if (!('default' in spec)) e.default = spec.init ?? (spec.get ? undefined : 0);
    let stored = spec.value ?? spec.init ?? 0;
    // kullanıcı kapsamlı (erişimcisiz) değişkenin kayıtlı değeri tanım anında geri yüklenir
    if (e.scope === 'registry' && !spec.get && this.loadSaved() && Object.prototype.hasOwnProperty.call(this.saved, k)) {
      try { stored = this.normalizeEntry(e, this.saved[k]); } catch { /* bozuk kayıt: varsayılan */ }
    }
    if (spec.get) {
      Object.defineProperty(e, 'value', {
        enumerable: true, configurable: true,
        get() { try { const v = spec.get(table.ctx || {}, e); return v === undefined ? stored : v; } catch { return stored; } },
        set(v) { stored = v; },
      });
    } else Object.defineProperty(e, 'value', { enumerable: true, configurable: true, get: () => stored, set: (v) => { stored = v; } });
    Object.defineProperty(e, 'stored', { enumerable: false, configurable: true, get: () => stored });
    this.entries[k] = e;
    this.emit({ type: 'define', name: k });
    return e;
  }

  normalizeEntry(e, v) {
    if (e.normalize) return e.normalize(v);
    return e.typed ? normalizeTyped(e, v) : v;
  }

  /** Doğrular; bilinmeyen / salt okunur değişkende Error */
  normalize(n, v) {
    const e = this.entry(n);
    if (!e) throw new Error(t('Bilinmeyen sistem değişkeni: {name}', { name: n }));
    if (e.readOnly) throw new Error(t('{name} salt okunurdur', { name: e.name }));
    return this.normalizeEntry(e, v);
  }

  /** Güncel değer (ctx verilmezse bağlı bağlam); bilinmeyen ad → undefined */
  get(n, ctx = null) {
    const e = this.entry(n);
    if (!e) return undefined;
    if (e.get) { try { const v = e.get(ctx || this.ctx || {}, e); return v === undefined ? e.stored : v; } catch { return e.stored; } }
    return e.value;
  }

  /**
   * Değeri doğrulayıp atar; dönüş: atanan değer. opts: {ctx, source: 'api'|'lisp'|'setvar'|'monitor'|'load'…, silent}
   * Değer değiştiyse 'change' olayı yayılır (silent değilse).
   */
  set(n, v, { ctx = null, source = 'api', silent = false } = {}) {
    const val = this.normalize(n, v);
    const e = this.entry(n);
    const c = ctx || this.ctx || {};
    const old = this.get(e.name, c);
    if (e.set) e.set(val, c, e, source);
    e.value = val; // erişimcili kayıtta yedek değer
    try { e.onChange?.(val); } catch { /* yok say */ }
    if (e.scope === 'registry' && !e.get) this.saveRegistry();
    const now = e.get ? this.get(e.name, c) : val;
    if ((e.marksDirty || savedWithDrawing(e)) && source !== 'load' && !same(old, now)) { const d = docOf(c), m = d?._model || d; if (m) m.dirty = true; } // çizimle saklanan değer: çizim kaydedilmemiş sayılır
    if (!silent && !same(old, now)) this.emit({ type: 'change', name: e.name, old, value: now, source });
    return val;
  }

  /** Varsayılan değere döndürür (salt okunur / varsayılansız ise false) */
  reset(n, opts = {}) {
    const e = this.entry(n);
    if (!e || e.readOnly || e.default === undefined) return false;
    this.set(e.name, e.default, { source: 'reset', ...opts });
    return true;
  }

  /** Desene uyan kayıtlar (AutoCAD wcmatch: * ? # @ ~ virgül), ada göre sıralı */
  list(pattern = '*') {
    const p = String(pattern ?? '').trim() || '*';
    return Object.values(this.entries).filter((e) => wcmatch(e.name, p)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  }

  /** Erişimcili değişkenlerin dışarıdan (ör. F8 ile ORTHO) değişip değişmediğine bakar; değişenler için 'change' (source 'poll') */
  poll(names, last, ctx = null) {
    const out = [];
    for (const n of names) {
      const k = up(n);
      if (!this.has(k)) continue;
      const v = this.get(k, ctx);
      if (Object.prototype.hasOwnProperty.call(last, k) && !same(last[k], v)) {
        out.push({ type: 'change', name: k, old: last[k], value: v, source: 'poll' });
      }
      last[k] = v;
    }
    for (const ev of out) this.emit(ev);
    return out;
  }

  /** Kapsamdaki değerler {AD: değer} (ör. 'drawing' → .vcad). filter(e) ile süzülebilir */
  snapshot(scope, ctx = null, filter = null) {
    const out = {};
    for (const e of Object.values(this.entries)) {
      if (e.scope !== scope || e.readOnly || e.transient || (filter && !filter(e))) continue;
      const v = this.get(e.name, ctx);
      if (v !== undefined && typeof v !== 'function') out[e.name] = v;
    }
    return out;
  }

  /** snapshot verisini geri yükler (bilinmeyen / geçersiz değerler atlanır); dönüş: yüklenen ad sayısı */
  restore(data, { ctx = null, scope = null, source = 'load' } = {}) {
    if (!data || typeof data !== 'object') return 0;
    let n = 0;
    for (const [k, v] of Object.entries(data)) {
      const e = this.entry(k);
      if (!e || e.readOnly || (scope && e.scope !== scope)) continue;
      try { this.set(e.name, v, { ctx, source }); n++; } catch { /* geçersiz değer atlandı */ }
    }
    return n;
  }

  // ---------------- kullanıcı kapsamı (tarayıcı deposu) ----------------
  attachStorage(storage) {
    this.storage = storage || null; this.saved = null;
    // depo sonradan bağlanınca önceden tanımlanmış (yerleşik) kullanıcı kapsamlı değişkenlerin kayıtlı değerleri geri yüklenir
    if (!this.loadSaved()) return;
    for (const e of Object.values(this.entries)) {
      if (e.scope !== 'registry' || e.get || e.readOnly || !Object.prototype.hasOwnProperty.call(this.saved, e.name)) continue;
      try { e.value = this.normalizeEntry(e, this.saved[e.name]); } catch { /* bozuk kayıt: varsayılan */ }
    }
  }
  loadSaved() {
    if (this.saved) return true;
    if (!this.storage) return false;
    try { const o = JSON.parse(this.storage.getItem(REGISTRY_KEY) || '{}'); this.saved = o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { this.saved = {}; }
    return true;
  }
  saveRegistry() {
    if (!this.storage) return false;
    this.loadSaved();
    for (const e of Object.values(this.entries)) if (e.scope === 'registry' && !e.get && !e.readOnly) this.saved[e.name] = e.value;
    try { this.storage.setItem(REGISTRY_KEY, JSON.stringify(this.saved)); return true; } catch { return false; }
  }
}

/** Değeri .vcad'e / DXF'e yazılan değişken mi (src/ext/actrec.js kayıt kancasıyla aynı ölçüt; belge alanı ya da geçerli katman gibi yazılan yerleşikler ayrıca marksDirty) */
export const savedWithDrawing = (e) => e.scope === 'drawing' && !e.transient && !!(e.dxf || !e.builtin);

/** Uygulamanın tek sistem değişkeni tablosu */
export const SYSVARS = new SysvarTable();

// ---------------------------------------------------------------- yerleşik değişkenler
// Eski lisp.js tablosu (CLAYER … LASTPOINT) buraya taşındı; davranış aynıdır, değerler bağlamdan okunur.
const hdr = (c) => { const d = docOf(c); return d ? (d.header = d.header || {}) : null; };
const request = (c) => { try { c?.app?.renderer?.request?.(); } catch { /* yok say */ } };
/** Çizim yardımcısı değişti: durum düğmeleri ve tercihler (main.js app.onDraftingChange) */
const drafting = (c) => { try { c?.app?.onDraftingChange?.(); } catch { /* yok say */ } };
const dateNum = (t = new Date()) => +`${t.getFullYear()}${String(t.getMonth() + 1).padStart(2, '0')}${String(t.getDate()).padStart(2, '0')}.${String(t.getHours()).padStart(2, '0')}${String(t.getMinutes()).padStart(2, '0')}${String(t.getSeconds()).padStart(2, '0')}`;

/** Belge değişkeni (ops.js DOC_VARS) köprüsü: aynı doğrulama */
const docVar = (k, desc, scope = 'drawing') => ({
  type: DOC_VARS[k].type, scope, desc,
  get: (c) => { const d = docOf(c); return d ? DOC_VARS[k].get(d) : undefined; },
  set: (v, c) => { const d = docOf(c); if (d) { const m = d._model || d; for (const q of new Set([m, d, ...(m.layouts || []).map((L) => L._doc).filter(Boolean)])) DOC_VARS[k].set(q, v); request(c); } }, // pafta açıkken de çizimin değeridir: model ve pafta belgeleri birlikte
  normalize: (v) => DOC_VARS[k].normalize(toNumber(v)),
});

/** Çizim başlığında saklanan kullanıcı değişkeni ($USERI1…5, $USERR1…5) */
const headerVar = (k, type) => ({
  type, scope: 'drawing', init: 0, dxf: true,
  desc: type === 'int' ? t('Kullanıcı tam sayı değişkeni (çizimle ve DXF başlığında ${name} olarak saklanır)', { name: k }) : t('Kullanıcı gerçek sayı değişkeni (çizimle ve DXF başlığında ${name} olarak saklanır)', { name: k }),
  get: (c) => { const h = docOf(c) ? hdr(c) : null; if (!h) return undefined; const v = Number(h[k] ?? 0); return Number.isFinite(v) ? v : 0; },
  set: (v, c) => { const h = docOf(c) ? hdr(c) : null; if (h) h[k] = v; },
  normalize: (v) => { const n = toNumber(v); if (!Number.isFinite(n)) throw new Error(t('{name}: sayı bekleniyordu', { name: k })); if (type === 'int' && !(Number.isInteger(n) && Math.abs(n) <= 32767)) throw new Error(t('{name}: -32767…32767 arası tam sayı olmalı', { name: k })); return n; },
});

/** Dünya noktası → geçerli UCS (AutoCAD: LASTPOINT ve VIEWCTR UCS koordinatıdır) */
const toUcs = (c, p) => (c.editor?.ucs ? [...c.editor.toU(p), p[2]] : p);
export const BUILTIN_SYSVARS = {
  CLAYER: {
    type: 'string', scope: 'drawing', marksDirty: true, desc: t('Geçerli katman'),
    get: (c) => c.editor?.currentLayer,
    set: (v, c) => { const d = docOf(c); if (d && !d.layers?.has(v)) throw new Error(t('katman yok: {name}', { name: v })); if (d?.layers?.get(v)?.frozen) throw new Error(t('Dondurulmuş katman geçerli yapılamaz: {name}', { name: v })); if (v.includes('|')) throw new Error(t('Dış referans katmanı geçerli yapılamaz: {name}', { name: v })); if (c.editor) c.editor.currentLayer = v; c.app?.onLayers?.(); },
    normalize: (v) => { const s = String(v ?? ''); if (!s) throw new Error(t('CLAYER: katman adı boş olamaz')); return s; },
  },
  CECOLOR: {
    type: 'string', scope: 'drawing', marksDirty: true, desc: t('Yeni nesne rengi (BYLAYER, BYBLOCK ya da ACI 1–255)'),
    get: (c) => { const n = c.editor?.currentColor; if (n == null) return undefined; return n === 256 ? 'BYLAYER' : n === 0 ? 'BYBLOCK' : String(n); },
    set: (v, c) => { if (c.editor) c.editor.currentColor = /bylayer/i.test(v) ? 256 : /byblock/i.test(v) ? 0 : Number(v); },
    normalize: (v) => { const s = String(typeof v === 'bigint' ? Number(v) : v ?? '').trim(); if (/^(bylayer|byblock)$/i.test(s)) return s.toUpperCase(); const n = Number(s); if (!(Number.isInteger(n) && n >= 0 && n <= 256)) throw new Error(t('CECOLOR: BYLAYER, BYBLOCK ya da 1–255')); return String(n); },
  },
  TEXTSIZE: {
    type: 'real', scope: 'drawing', marksDirty: true, desc: t('Varsayılan yazı yüksekliği'),
    get: (c) => c.app?.textHeight || c.editor?.defaultTextHeight?.(),
    set: (v, c) => { if (c.app) c.app.textHeight = v; },
    normalize: (v) => { const n = toNumber(v); if (!(n > 0)) throw new Error(t('TEXTSIZE sıfırdan büyük olmalı')); return n; },
  },
  // OSNAP eklentisinin sürekli yakalama maskesi (yoksa sabit 4133); F3 kapalıyken 16384 biti (AutoCAD).
  // 0 atanınca maske de 0 olur ve 0 okunur (AutoCAD: (setvar "OSMODE" 0) → (getvar "OSMODE") = 0)
  OSMODE: {
    type: 'int', scope: 'registry', desc: t('Sürekli nesne yakalama modları (değerler toplanır; 16384: kapalı)'),
    get: (c) => { const ed = c.editor; if (!ed) return undefined; return 'osmode' in ed ? ((ed.osmode | 0) === 0 ? 0 : (ed.osmode | 0) | (ed.osnap ? 0 : 16384)) : ed.osnap ? 4133 : 0; },
    set: (n, c) => { const ed = c.editor; if (!ed) return; ed.osnap = n !== 0 && !(n & 16384); if ('osmode' in ed && ((n & 16383) || n === 0)) ed.osmode = n & 16383; },
    normalize: (v) => { const n = toNumber(v); if (!(Number.isInteger(n) && n >= 0 && n <= 32767)) throw new Error(t('OSMODE 0–32767 arası tam sayı olmalı')); return n; },
  },
  ORTHOMODE: {
    type: 'int', scope: 'drawing', desc: t('Dik çizim modu (0 kapalı, 1 açık)'), values: [0, 1],
    get: (c) => (c.editor ? (c.editor.ortho ? 1 : 0) : undefined),
    set: (v, c) => { if (c.editor) { c.editor.ortho = v !== 0; if (v) c.editor.polar = false; } drafting(c); }, // Ortho açılınca Polar kapanır (AutoCAD)
    normalize: (v) => (toNumber(v) ? 1 : 0),
  },
  // ---- Ü1.6: komut satırı ve çizim yardımcısı değişkenleri (değerler düzenleyicide; tercihlere main.js yazar)
  POLARANG: {
    type: 'real', scope: 'registry', desc: t('Polar izleme artım açısı (derece)'), default: 90,
    get: (c) => (c.editor ? c.editor.polarInc || 90 : undefined),
    set: (v, c) => { if (c.editor) c.editor.polarInc = v; drafting(c); },
    normalize: (v) => { const n = toNumber(v); if (!(n > 0 && n <= 180)) throw new Error(t('POLARANG 0 ile 180 derece arasında olmalı')); return n; },
  },
  AUTOSNAP: {
    type: 'int', scope: 'registry', desc: t('AutoSnap ve izleme (8: polar izleme, 16: nesne izleme; 1+2+4+32 işaret/ipucu/mıknatıs)'), default: 63,
    get: (c) => (c.editor ? ((c.editor.autosnapBits ?? 39) & 39) | (c.editor.polar ? 8 : 0) | (c.editor.otrack ? 16 : 0) : undefined), // Ü1.7: 1/2/4/32 düzenleyicide
    set: (v, c) => { const ed = c.editor; if (!ed) return; ed.autosnapBits = v & 39; ed.polar = !!(v & 8); if (ed.polar) ed.ortho = false; ed.otrack = !!(v & 16); drafting(c); request(c); },
    normalize: (v) => { const n = toNumber(v); if (!(Number.isInteger(n) && n >= 0 && n <= 63)) throw new Error(t('AUTOSNAP 0–63 arası tam sayı olmalı')); return n; },
  },
  // ---- Ü1.7: AutoSnap açıklığı (DSETTINGS › Nesne yakalama / Seçenekler › Çizim)
  APERTURE: {
    type: 'int', scope: 'registry', desc: t('Nesne yakalama açıklığı (piksel, 1–50)'), default: 10, min: 1, max: 50,
    get: (c) => (c.editor ? c.editor.aperture ?? 10 : undefined),
    set: (v, c) => { if (c.editor) c.editor.aperture = v; drafting(c); request(c); },
  },
  APBOX: {
    type: 'int', scope: 'registry', desc: t('AutoSnap açıklık kutusunu göster (0 kapalı, 1 açık)'), default: 0, values: [0, 1],
    get: (c) => (c.editor ? (c.editor.apbox ? 1 : 0) : undefined),
    set: (v, c) => { if (c.editor) c.editor.apbox = !!v; drafting(c); request(c); },
    normalize: (v) => (toNumber(v) ? 1 : 0),
  },
  // Ü1.5: DYNMODE bitleri 1 işaretçi girişi, 2 boyut girişi (3 ikisi); eksi değer F12 ile geçici kapalı (AutoCAD).
  // Bitler editor.dynBits'te, açık/kapalı editor.dyn'de (F12 düğmesi). 0 her şeyi kapatır; F12 yeniden 3 ile açar.
  DYNMODE: {
    type: 'int', scope: 'registry', desc: t('Dinamik giriş (DYN): 0 kapalı, 1 işaretçi girişi, 2 boyut girişi, 3 ikisi; eksi değer geçici kapalı (F12)'), default: 3,
    get: (c) => { const ed = c.editor; if (!ed) return undefined; const b = ed.dynBits ?? 3; return ed.dyn ? b || 3 : b ? -b : 0; },
    set: (v, c) => { const ed = c.editor; if (ed) { ed.dynBits = Math.abs(v); ed.dyn = v > 0; } drafting(c); request(c); },
    normalize: (v) => { const n = toNumber(v); if (!(Number.isInteger(n) && n >= -3 && n <= 3)) throw new Error(t('DYNMODE -3…3 arası tam sayı olmalı')); return n; },
  },
  DYNPROMPT: { type: 'int', scope: 'registry', init: 1, values: [0, 1], desc: t('Dinamik girişte istem ve seçenekler imleç yanında (0 kapalı, 1 açık)') },
  DYNPICOORDS: { type: 'int', scope: 'registry', init: 0, values: [0, 1], desc: t('İşaretçi girişinde ikinci nokta: 0 göreli (@ varsayılır), 1 mutlak') },
  DYNPIFORMAT: { type: 'int', scope: 'registry', init: 0, values: [0, 1], desc: t('İşaretçi girişi biçimi (boyut girişi kapalıyken ikinci nokta): 0 polar, 1 kartezyen') },
  DYNDIGRIP: { type: 'int', scope: 'registry', init: 31, min: 0, max: 31, desc: t('Tutamaçla uzatmada gösterilen boyut alanları (değerler toplanır: 1 sonuç boyutu, 2 uzunluk değişimi, 4 sonuç açısı, 8 açı değişimi, 16 yay yarıçapı)') },
  // Ü1.8: F7 yalnız ızgara görüntüsü (yakalama F9 / SNAPMODE)
  GRIDMODE: {
    type: 'int', scope: 'drawing', desc: t('Izgara görünümü (0 kapalı, 1 açık; F7)'), values: [0, 1],
    get: (c) => (c.app?.renderer ? (c.app.renderer.showGrid ? 1 : 0) : undefined),
    set: (v, c) => { const r = c.app?.renderer; if (r) { r.showGrid = !!v; request(c); } drafting(c); },
    normalize: (v) => (toNumber(v) ? 1 : 0),
  },
  GRIDUNIT: {
    type: 'point', scope: 'drawing', desc: t('Izgara aralığı X,Y (0: yakalama aralığını izler)'), default: [10, 10, 0],
    get: (c) => { const g = c.app?.renderer?.gridUnit; return g ? [g[0], g[1], 0] : c.app?.renderer ? [0, 0, 0] : undefined; },
    set: (v, c) => { const r = c.app?.renderer; if (r) { r.gridUnit = [v[0], v[1]]; request(c); } drafting(c); },
    normalize: (v) => { const p = normalizeTyped({ name: 'GRIDUNIT', type: 'point' }, v); if (p[0] < 0 || p[1] < 0) throw new Error(t('GRIDUNIT negatif olamaz')); return [p[0], p[1] || p[0], 0]; },
  },
  // ---- Ü1.8: yakalama (F9) ve polar izleme ayrıntıları
  SNAPMODE: {
    type: 'int', scope: 'drawing', desc: t('Yakalama (0 kapalı, 1 açık; F9)'), values: [0, 1], default: 0,
    get: (c) => (c.editor ? (c.editor.snapMode ? 1 : 0) : undefined),
    set: (v, c) => { if (c.editor) c.editor.snapMode = !!v; drafting(c); },
    normalize: (v) => (toNumber(v) ? 1 : 0),
  },
  SNAPTYPE: {
    type: 'int', scope: 'registry', desc: t('Yakalama türü (0 ızgara yakalaması, 1 PolarSnap)'), values: [0, 1], default: 0,
    get: (c) => (c.editor ? (c.editor.snapType === 1 ? 1 : 0) : undefined),
    set: (v, c) => { if (c.editor) c.editor.snapType = v ? 1 : 0; drafting(c); },
    normalize: (v) => (toNumber(v) ? 1 : 0),
  },
  SNAPUNIT: {
    type: 'point', scope: 'drawing', desc: t('Yakalama aralığı X,Y'), default: [10, 10, 0],
    get: (c) => { const u = c.editor?.snapUnit; return u ? [u[0], u[1], 0] : undefined; },
    set: (v, c) => { if (c.editor) c.editor.snapUnit = [v[0], v[1]]; drafting(c); request(c); },
    normalize: (v) => { const p = normalizeTyped({ name: 'SNAPUNIT', type: 'point' }, v); if (!(p[0] > 0) || !(p[1] > 0)) throw new Error(t('SNAPUNIT sıfırdan büyük olmalı')); return [p[0], p[1], 0]; },
  },
  POLARADDANG: {
    type: 'string', scope: 'registry', desc: t('Polar izleme ek açıları (";" ile ayrılmış, en çok 10; POLARMODE 4 ile etkin)'), default: '',
    get: (c) => (c.editor ? formatAddAng(c.editor.polarAdd) : undefined),
    set: (v, c) => { if (c.editor) c.editor.polarAdd = parseAddAng(v); drafting(c); },
    normalize: (v) => { try { return formatAddAng(parseAddAng(v)); } catch { throw new Error(t('POLARADDANG: ";" ile ayrılmış en çok 10 açı (derece)')); } },
  },
  POLARMODE: {
    type: 'int', scope: 'registry', default: 0, min: 0, max: 15,
    desc: t('Polar ve nesne izleme: 1 son parçaya göre açı, 2 OTRACK tüm polar açılarla, 4 ek açılar, 8 iz noktası Shift ile edinilir'),
    get: (c) => (c.editor ? c.editor.polarMode | 0 : undefined),
    set: (v, c) => { if (c.editor) c.editor.polarMode = v | 0; drafting(c); },
  },
  POLARDIST: {
    type: 'real', scope: 'registry', default: 0, min: 0, desc: t('PolarSnap adımı (0: yakalama aralığı X)'),
    get: (c) => (c.editor ? +c.editor.polarDist || 0 : undefined),
    set: (v, c) => { if (c.editor) c.editor.polarDist = v; drafting(c); },
  },
  SHORTCUTMENU: {
    type: 'int', scope: 'registry', init: 11, min: 0, max: 31, // Ü1.9: AutoCAD varsayılanı 11 (1 + 2 + 8)
    desc: t('Sağ tık: 0 = her yerde Enter (boşta son komutu tekrarlar); 1/2/4/8 bağlam menüleri; 16 süreye bağlı (hızlı tık Enter, uzun basış menü)'),
  },
  SHORTCUTMENUDURATION: {
    type: 'int', scope: 'registry', init: 250, min: 100, max: 10000,
    desc: t('Süreye bağlı sağ tıkta menü için basılı tutma süresi (ms)'),
  },
  INSUNITS: { ...docVar('INSUNITS', t('Çizim birimi (DXF 70: 4 = mm, 6 = m …)')), marksDirty: true },
  LTSCALE: { ...docVar('LTSCALE', t('Genel çizgi tipi ölçeği')), marksDirty: true },
  PSLTSCALE: { ...docVar('PSLTSCALE', t('Pafta pencerelerinde çizgi tipi ölçeği (0/1)')), marksDirty: true },
  DWGNAME: { type: 'string', readOnly: true, desc: t('Çizim dosyasının adı'), get: (c) => c.app?.fileName || 'Çizim.dxf' },
  DWGPREFIX: { type: 'string', readOnly: true, desc: t('Çizimin klasörü (tarayıcıda boş)'), get: () => '' },
  ACADVER: { type: 'string', readOnly: true, desc: t('Uygulama sürümü'), get: () => 'VoltCAD' },
  PRODUCT: { type: 'string', readOnly: true, desc: t('Ürün adı'), get: () => 'VoltCAD' },
  CDATE: { type: 'real', readOnly: true, desc: t('Takvim tarihi ve saati (YYYYAAGG.SSDDss)'), get: () => dateNum() },
  EXTMIN: { type: 'point', readOnly: true, desc: t('Çizim sınırları — sol alt'), get: (c) => { const e = docOf(c)?.extents?.(); return e ? [e[0], e[1], 0] : [0, 0, 0]; } },
  EXTMAX: { type: 'point', readOnly: true, desc: t('Çizim sınırları — sağ üst'), get: (c) => { const e = docOf(c)?.extents?.(); return e ? [e[2], e[3], 0] : [0, 0, 0]; } },
  VIEWCTR: { type: 'point', readOnly: true, desc: t('Görünüm merkezi'), get: (c) => { const v = c.app?.renderer?.view; return v ? toUcs(c, [v.cx, v.cy, 0]) : undefined; } },
  LASTPOINT: {
    type: 'point', desc: t('Son girilen nokta'), init: [0, 0, 0],
    get: (c) => { const p = c.lastPoint || c.editor?.lastPoint; return p ? toUcs(c, [p[0], p[1], p[2] || 0]) : undefined; },
    set: (v, c) => { if (!c || typeof c !== 'object') return; if (c.editor?.ucs) v = [...c.editor.toW(v), v[2] || 0]; c.lastPoint = v; if (c.editor) c.editor.lastPoint = v; },
  },
};
for (let i = 1; i <= 5; i++) {
  BUILTIN_SYSVARS['USERI' + i] = headerVar('USERI' + i, 'int');
  BUILTIN_SYSVARS['USERR' + i] = headerVar('USERR' + i, 'real');
  // AutoCAD'de USERS1–5 çizimle saklanmaz (oturum)
  BUILTIN_SYSVARS['USERS' + i] = { type: 'string', init: '', desc: t('Kullanıcı dizi değişkeni (oturum; çizimle saklanmaz)'), maxLength: 460 };
}
for (const [k, spec] of Object.entries(BUILTIN_SYSVARS)) SYSVARS.define(k, { ...spec, builtin: true });

/** LISP'e dönüş değeri: int → BigInt (AutoLISP INT), nokta → liste */
export function sysvarToLisp(e, v) {
  if (v == null) return null;
  if (e?.type === 'int' && typeof v === 'number' && Number.isInteger(v)) return BigInt(v);
  return v;
}

/** SETVAR ? listesi: desene uyan değişkenler, her biri bir satır (ad, değer, tür/kapsam, açıklama) */
export function sysvarListText(pattern = '*', table = SYSVARS, ctx = null) {
  const rows = table.list(pattern);
  if (!rows.length) return t('"{pattern}" desenine uyan sistem değişkeni yok', { pattern });
  const w = Math.min(24, Math.max(...rows.map((e) => e.name.length)));
  return rows.map((e) => {
    const flags = [e.type, SCOPE_LABELS[e.scope] || e.scope, e.readOnly ? t('salt okunur') : ''].filter(Boolean).join(', ');
    return `${e.name.padEnd(w)}  ${formatSysvar(e, table.get(e.name, ctx))}  [${flags}]${e.desc ? ' — ' + e.desc : ''}`;
  }).join('\n') + '\n\n' + tn('{n} değişken', rows.length);
}
/** Ad joker karakter içeriyor mu (SETVAR'da doğrudan listeleme) */
export const isPattern = (s) => /[*?#@~,]/.test(String(s ?? ''));

// ---------------------------------------------------------------- SYSVARMONITOR (saf)
export const MONITOR_KEY = 'voltcad.sysvarmonitor';
export const MONITOR_DEFAULTS = ['OSMODE', 'ORTHOMODE', 'LTSCALE', 'PSLTSCALE', 'INSUNITS', 'HPGAPTOL'];
const jsonVal = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v) || (Array.isArray(v) && v.every((x) => typeof x === 'number'));

/** İzleme listesini doğrular: [{name, value}] (bilinmeyen adlar korunur — eklentisi sonra yüklenebilir; yinelenenler atlanır) */
export function sanitizeMonitor(list) {
  const out = [], seen = new Set();
  for (const w of Array.isArray(list) ? list : []) {
    const name = up(w?.name);
    if (!/^[A-Z0-9_$-]{1,64}$/.test(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, value: jsonVal(w.value) ? w.value : null });
    if (out.length >= 200) break;
  }
  return out;
}
/** Varsayılan izleme listesi: izlenen değer = şu anki değer */
export function defaultMonitor(table = SYSVARS, ctx = null) {
  return MONITOR_DEFAULTS.filter((n) => table.has(n)).map((name) => ({ name, value: table.get(name, ctx) ?? null }));
}
/** İzlenen değişkenlerin durumu: [{name, monitored, current, changed, known}] */
export function monitorStatus(list, table = SYSVARS, ctx = null) {
  return (list || []).map((w) => {
    const known = table.has(w.name);
    const current = known ? table.get(w.name, ctx) : undefined;
    return { name: w.name, monitored: w.value, current, known, changed: known && w.value != null && !same(w.value, current) };
  });
}
/** Değişenleri izlenen değerlere döndürür → {reset: [ad], failed: [{name, error}]} */
export function resetMonitored(list, table = SYSVARS, { ctx = null, source = 'monitor' } = {}) {
  const reset = [], failed = [];
  for (const s of monitorStatus(list, table, ctx)) {
    if (!s.changed) continue;
    try { table.set(s.name, s.monitored, { ctx, source }); reset.push(s.name); } catch (err) { failed.push({ name: s.name, error: err.message }); }
  }
  return { reset, failed };
}

/**
 * DXF metninin HEADER bölümünden $USERI1…5 (LibreDWG DXF okuyucusu bunları aktarmıyor; $USERR okunuyor).
 * src: dize ya da ArrayBuffer / Uint8Array (yalnız baştaki başlık bölümü çözülür). Dönüş: {USERI1: n, …}
 */
// 2K'lık dilimler: String.fromCharCode.apply(null, dizi) her öğeyi yığına argüman olarak koyar; tarayıcı işçisinde
// (Chromium/Electron worker yığını ana iş parçacığından küçük) 64K argüman "Maximum call stack size exceeded" verip
// 64 KB'tan büyük her DXF'in açılışını bozuyordu (samples/example_2000.dxf, tests/parse-stack.test.js).
const LATIN1_CHUNK = 2048;
function latin1(u8, a, b) {
  let s = '';
  for (let i = a; i < b; i += LATIN1_CHUNK) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(b, i + LATIN1_CHUNK)));
  return s;
}

/** DXF HEADER bölümündeki tek değerli sayısal değişkenler: {AD: sayı} (dosyada olmayan ad sonuçta da yoktur) */
export function dxfHeaderNumbers(src, names) {
  let text = '';
  if (typeof src === 'string') text = src;
  else if (src) {
    const u8 = src instanceof Uint8Array ? src : new Uint8Array(src);
    const n = Math.min(u8.length, 4 * 1024 * 1024);
    for (let i = 0; i < n; i += 65536) {
      text += latin1(u8, i, Math.min(n, i + 65536)); // apply(null, 64K) işçi yığınını taşırıyordu
      const e = text.indexOf('ENDSEC');
      if (e >= 0) { text = text.slice(0, e); break; }
    }
  }
  const end = text.indexOf('ENDSEC');
  if (end >= 0) text = text.slice(0, end);
  const out = {}, want = new Set(names);
  const re = /\$([A-Z0-9]+)[ \t]*\r?\n[ \t]*(?:40|50|70)[ \t]*\r?\n[ \t]*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)/g;
  let m;
  while ((m = re.exec(text))) if (want.has(m[1])) out[m[1]] = Number(m[2]);
  return out;
}
export const dxfUserInts = (src) => dxfHeaderNumbers(src, ['USERI1', 'USERI2', 'USERI3', 'USERI4', 'USERI5']);

/** DXF başlık çiftleri ($USERI1… — kaydında dxf: true olan çizim değişkenleri) */
export function dxfHeaderPairs(table = SYSVARS, ctx = null) {
  const out = [];
  for (const e of Object.values(table.entries)) {
    if (!e.dxf || e.scope !== 'drawing') continue;
    const v = table.get(e.name, ctx);
    if (v == null) continue;
    if (e.dxfPair) { out.push([`$${e.name}`, [e.dxfPair(v)]]); continue; }
    if (e.type === 'point') { out.push([`$${e.name}`, v.slice(0, 3).map((x, i) => [10 + i * 10, Number.isInteger(x) ? x.toFixed(1) : String(x)])]); continue; } // $INSBASE
    out.push([`$${e.name}`, [[e.type === 'int' ? 70 : 40, e.type === 'int' ? String(Math.round(Number(v))) : (Number.isInteger(v) ? Number(v).toFixed(1) : String(v))]]]);
  }
  return out;
}
