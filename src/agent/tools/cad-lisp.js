// Ajan CAD araçları — korumalı LISP (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-cad.md
//
//   propose_lisp (propose)  Modelin yazdığı AutoLISP kodunu çizimin KOPYASI (kum havuzu belgesi) üzerinde çalıştırır,
//                           kopyadaki farkı İşlem API v1 listesine çevirir ve ÖNERİ olarak sunar. Asıl belge hiçbir
//                           durumda değişmez; öneri yalnız kullanıcı onayıyla uygulanır.
//
// Koruma (src/lisp.js yorumlayıcısı üzerinde):
//   - Süre sınırı: duvar saati (varsayılan 2 s, en çok 10 s) her 256 değerlendirmede denetlenir. LISP döngüsü yalnız
//     mikro görevlerle ilerlediği için setTimeout ile kesilemez; denetim yorumlayıcının içinde yapılır.
//   - Adım sınırı (varsayılan 2·10⁶ değerlendirme), iptal sinyali (ctx.signal), kopyaya eklenebilecek nesne sınırı (2000).
//   - Tek yerleşik çağrının boyu da sınırlıdır (denetim değerlendirmeler ARASINDA yapıldığı için tek bir eşzamanlı çağrı
//     süre sınırını aşamamalı): tam sayı ≤ LISP_MAX_INT_BITS bit (*, EXPT, LSH sonuçtan ÖNCE kestirilir), dize ≤ 1 MB,
//     liste ≤ LISP_MAX_LIST öğe; bağımsız değişkenlerin toplam boyu ≤ LISP_MAX_ARG_MASS (ör. çok sayıda büyük listeyi
//     APPEND / STRCAT ile birleştirme). Sınır aşılırsa LispError.
//   - Kum havuzu kopyası da süre sınırı ve iptal sinyali içinde alınır (büyük çizimde kopya döngüsü denetlenir).
//   - Etkileşim yok: GETPOINT / GETSTRING / ENTSEL / SSGET (seçim isteyen kipler) hata verir.
//   - COMMAND / VL-CMDF / COMMAND-S kapalıdır (komutlar uygulama durumuna dokunur): ENTMAKE / ENTMOD / ENTDEL kullanılır.
//   - Dosya G/Ç yok (sanal klasör verilmez), LOAD yok, eklenti LISP kurucuları (registerLispInstaller) uygulanmaz.
//   - SETVAR yalnız belge değişkenleri (LTSCALE, INSUNITS, PSLTSCALE) için öneriye girer; diğerleri yalnız oturum içi
//     geçici tabloya yazılır (uygulama ayarı değişmez).
// Fark → işlem: kopyada silinen UID → del; içeriği değişen → mod (entity, UID aynı); yeni nesne → add; yeni katman →
// layer; belge değişkeni → setvar. Çizim sırası ve bloklar öneriye girmez (LISP alt kümesi blok tanımı oluşturamaz).
import { CadDocument } from '../../document.js';
import { Lisp, LispError, Sym, Cons, show, sym } from '../../lisp.js';
import { DOC_VARS } from '../../ops.js';
import { entityHash } from '../context.js';
import { TOOL_SOURCE, MAX_RESULT_BYTES } from './cad-read.js';
import { t } from '../../i18n.js';

export const LISP_DEFAULT_MS = 2000;
export const LISP_MAX_MS = 10000;
export const LISP_MAX_STEPS = 2e6;
export const LISP_MAX_ADDED = 2000;
export const LISP_MAX_STR = 1 << 20;
export const LISP_MAX_CODE = 20000;
/** Kum havuzunda tam sayı üst sınırı (bit). AutoLISP INT 32 bittir; BigInt yorumlayıcıda bol pay bırakılır. */
export const LISP_MAX_INT_BITS = 4096;
export const LISP_MAX_LIST = 1e6;
export const LISP_MAX_ARG_MASS = 4e6;
const CHECK_EVERY = 256;
const INT_LIMIT = 1n << BigInt(LISP_MAX_INT_BITS);
/** |x| bit uzunluğu (BigInt); sınırlı boyutlarda ucuz */
const bitLen = (x) => (x === 0n ? 0 : (x < 0n ? -x : x).toString(2).length);

const clone = (o) => (o == null ? o : structuredClone(o));
class SandboxAbort extends LispError {}
const tooBig = (what) => new LispError(t('Korumalı LISP: {what} çok büyük', { what }));
const listLen = (v) => (Array.isArray(v) ? v.length : 0);

/**
 * wcmatch kalıp maliyeti üst sınırı. src/lisp.js wcmatch kalıbı geri izlemeli RegExp'e çevirir: k yıldızlı bir seçenek
 * n karakterlik dizgide en kötü O(nᵏ) adım sürer ve tek eşzamanlı çağrıdır (süre denetimi araya giremez).
 * Kum havuzunda WCMATCH ve süzgeçli SSGET çağrısından ÖNCE bu kestirim yapılır; sınırı aşan çağrı LISP hatası verir.
 */
export const LISP_MAX_WC_COST = 2e7;
/** Bir seçenekteki yıldız sayısı (ardışık * tek sayılır; ` kaçışı atlanır) */
function altStars(alt) {
  let k = 0, prev = false;
  for (let i = 0; i < alt.length; i++) {
    const c = alt[i];
    if (c === '`') { i++; prev = false; continue; }
    if (c === '*') { if (!prev) k++; prev = true; } else prev = false;
  }
  return k;
}
/**
 * Kalıbın seçenekleri. src/lisp.js wcmatch kalıbı ` ile kaçırılmamış her virgülde böler; kestirim de aynı bölmeyi
 * kullanır (yorumlayıcının gerçekte derleyip denediği seçenekler).
 */
const wcAlts = (pattern) => String(pattern).split(/(?<!`),/);
/** Kalıbın seçenekleri içindeki en büyük yıldız sayısı */
export function wcStars(pattern) {
  let max = 0;
  for (const alt of wcAlts(pattern)) { const k = altStars(alt); if (k > max) max = k; }
  return max;
}
/**
 * n karakterlik dizgide kalıbın en kötü maliyet kestirimi. Yorumlayıcı HER seçeneği ayrı RegExp olarak derleyip dener;
 * bu yüzden maliyet seçenekler üzerinden TOPLANIR: k ≤ 1 yıldızlı seçenek n+1, k yıldızlı seçenek (n+1)ᵏ.
 * (Yalnız en kötü seçeneği saymak, çok sayıda ucuz görünen seçenekle sınırın N kat aşılmasına yol açardı.)
 */
export function wcCost(n, pattern) {
  let cost = 0;
  for (const alt of wcAlts(pattern)) {
    const k = altStars(alt);
    cost += k <= 1 ? n + 1 : Math.pow(n + 1, k);
    if (cost > LISP_MAX_WC_COST) return cost; // erken çıkış (çok uzun kalıpta gereksiz tarama yok)
  }
  return cost;
}
/** SSGET süzgecindeki kalıplı alanlar: DXF kodu → nesnenin eşlenen dizgisi (src/lisp.js filterMatch ile aynı alanlar) */
const WC_FIELDS = {
  0: (e) => String(e.type || ''),
  8: (e) => String(e.layer || '0'),
  2: (e) => (e.type === 'INSERT' ? String(e.name || '') : e.type === 'HATCH' ? String(e.patternName || '') : e.type === 'ATTDEF' ? String(e.tag || '') : null),
  1: (e) => (typeof e.text === 'string' ? e.text : typeof e.text?.text === 'string' ? e.text.text : null),
  3: (e) => String(e.styleName || (typeof e.text === 'string' ? e.text : '') || e.prompt || ''),
  6: (e) => String(e.lineType || 'BYLAYER'),
  7: (e) => String(e.styleName || e.text?.styleName || 'Standard'),
  410: () => 'Model',
};

/**
 * Kaynak belgenin kum havuzu kopyası (nesneler, katmanlar, bloklar, çizgi tipleri, belge değişkenleri). Kaynak değişmez.
 * guard: {deadline, now, signal} verilirse kopya döngüsü her CHECK_EVERY nesnede süre ve iptal için denetlenir.
 */
export function sandboxDoc(src, guard = null) {
  const check = guard ? () => {
    if (guard.signal?.aborted) throw new SandboxAbort(t('LISP iptal edildi'));
    if (guard.now() > guard.deadline) throw new SandboxAbort(t('LISP süre sınırı aşıldı (çizim kopyalanırken)'));
  } : () => {};
  check();
  const d = new CadDocument();
  d.name = src.name;
  d.units = src.units ?? 4; d.ltscale = src.ltscale ?? 1; d.psltscale = src.psltscale === 0 ? 0 : 1;
  d.header = clone(src.header || {});
  d.layers = new Map([...(src.layers || new Map())].map(([k, v]) => [k, clone(v)]));
  if (!d.layers.has('0')) d.addLayer('0', '#ffffff');
  d.blocks = new Map([...(src.blocks || new Map())].map(([k, v]) => [k, clone(v)]));
  if (src.ltypes) d.ltypes = new Map([...src.ltypes].map(([k, v]) => [k, clone(v)]));
  if (src.textStyles) d.textStyles = new Map([...src.textStyles].map(([k, v]) => [k, clone(v)]));
  // UID'siz kaynak nesneye kopyada UID verilir; öneri ona başvuramayacağı için farkta atlanır (unstable)
  d._agentUnstable = new Set();
  let k = 0;
  for (const id of src.order || []) {
    if ((++k & (CHECK_EVERY - 1)) === 0) check();
    const e = src.items.get(id)?.e; if (!e) continue;
    const it = d._insert(clone(e)); if (!e.uid && it.e.uid) d._agentUnstable.add(it.e.uid);
  }
  check();
  d.reindex();
  d.undoStack = []; d.redoStack = []; d.dirty = false;
  return d;
}

/** Kum havuzu yorumlayıcısı: süre / adım / iptal denetimi değerlendirme döngüsünün içinde */
class SandboxLisp extends Lisp {
  constructor(host, limits) {
    super(host);
    this.maxSteps = limits.maxSteps;
    this.deadline = limits.deadline;
    this.signal = limits.signal;
    this.now = limits.now;
    this.maxEnts = limits.maxEnts;
  }
  async eval(x, env) {
    if ((this.steps & (CHECK_EVERY - 1)) === 0) {
      if (this.signal?.aborted) throw new SandboxAbort(t('LISP iptal edildi'));
      if (this.now() > this.deadline) throw new SandboxAbort(t('LISP süre sınırı aşıldı (sonsuz döngü?)'));
      if (this.host.doc.items.size > this.maxEnts) throw new SandboxAbort(t('LISP çok fazla nesne ekledi (en çok {n})', { n: LISP_MAX_ADDED }));
    }
    return super.eval(x, env);
  }
  /** Yerleşik çağrının boyutunu önceden kestirir ve sonucunu sınırlar (tek eşzamanlı çağrı süre sınırını aşamasın) */
  async apply(f, args, head) {
    const fn = f instanceof Sym ? this.globals.get(f) : f;
    if (typeof fn !== 'function') return super.apply(f, args, head);
    let mass = 0;
    for (const a of args) mass += typeof a === 'string' ? a.length : listLen(a);
    if (mass > LISP_MAX_ARG_MASS) throw tooBig(t('bağımsız değişken'));
    switch (fn.lname) {
      case '*': {
        if (args.every((a) => typeof a === 'bigint')) { let b = 0; for (const a of args) b += bitLen(a); if (b > LISP_MAX_INT_BITS + 1) throw tooBig(t('tam sayı')); }
        break;
      }
      case 'EXPT': {
        const [a, b] = args;
        if (typeof a === 'bigint' && typeof b === 'bigint' && b > 0n && bitLen(a) > 1 && (bitLen(a) - 1) * Number(b) > LISP_MAX_INT_BITS) throw tooBig(t('tam sayı'));
        break;
      }
      case 'LSH': {
        const [a, n] = args;
        if ((typeof n === 'bigint' || typeof n === 'number') && Number(n) > 0 && (typeof a !== 'bigint' || a !== 0n) && Number(n) > LISP_MAX_INT_BITS) throw tooBig(t('tam sayı'));
        break;
      }
      case 'WCMATCH': {
        const [s, p] = args;
        if (typeof s === 'string' && typeof p === 'string' && wcCost(s.length, p) > LISP_MAX_WC_COST) throw tooBig(t('wcmatch kalıbı'));
        break;
      }
      case 'SSGET': this.checkSsgetFilter(args); break;
      default: break;
    }
    const r = await super.apply(f, args, head);
    if (typeof r === 'bigint' ? r >= INT_LIMIT || r <= -INT_LIMIT : typeof r === 'string' ? r.length > LISP_MAX_STR : listLen(r) > LISP_MAX_LIST) {
      throw tooBig(typeof r === 'bigint' ? t('tam sayı') : typeof r === 'string' ? t('dize') : t('liste'));
    }
    return r;
  }
}

/** Süzgeçli SSGET'in toplam kalıp eşleme maliyeti (bütün nesneler, bütün seçenekler üzerinde) sınırı aşıyorsa LispError */
SandboxLisp.prototype.checkSsgetFilter = function checkSsgetFilter(args) {
  const last = args[args.length - 1];
  if (!Array.isArray(last)) return;
  const pats = [];
  for (const x of last) {
    if (x instanceof Cons && typeof x.cdr === 'string') {
      const code = Number(x.car);
      // ön eleme yok: tek yıldızlı ama çok seçenekli kalıp da (N seçenek × nesne × dize boyu) pahalıdır
      if (WC_FIELDS[code]) pats.push([WC_FIELDS[code], x.cdr]);
    }
  }
  if (!pats.length) return;
  let cost = 0;
  for (const it of this.host.doc.items.values()) {
    const e = it?.e; if (!e) continue;
    for (const [get, p] of pats) {
      const v = get(e);
      if (v != null) { cost += wcCost(v.length, p); if (cost > LISP_MAX_WC_COST) throw tooBig(t('ssget süzgeç kalıbı')); }
    }
  }
};

const noInteract = () => { throw new LispError(t('Korumalı LISP: etkileşimli giriş yok (nokta, metin ya da seçim istenemez)')); };

/** Kum havuzu yorumlayıcısını kurar. Dönüş {lisp, doc, out: string[], vars: Map (oturum içi geçici değişkenler)} */
export function makeSandbox(src, opts = {}) {
  const now = opts.now || (() => Date.now());
  const ms = Math.min(Math.max(50, opts.timeoutMs ?? LISP_DEFAULT_MS), LISP_MAX_MS);
  const deadline = now() + ms; // kopya da süreye dahil
  const doc = sandboxDoc(src, { deadline, now, signal: opts.signal || null });
  const out = [];
  let outLen = 0;
  const selIds = [];
  if (Array.isArray(opts.selection) && opts.selection.length) {
    const want = new Set(opts.selection);
    for (const [id, it] of doc.items) if (want.has(it.e?.uid)) selIds.push(id);
  }
  const editor = {
    currentLayer: opts.currentLayer && doc.layers.has(opts.currentLayer) ? opts.currentLayer : '0',
    currentColor: 256, sel: new Set(selIds), selectionChanged() {}, tol: () => 0.5,
    hitTest(x, y, tol) { for (const [id, it] of doc.items) { const b = it.bbox; if (b && x >= b[0] - tol && x <= b[2] + tol && y >= b[1] - tol && y <= b[3] + tol) return id; } return null; },
    boxSelect([x0, y0, x1, y1], crossing) {
      return [...doc.items.values()].filter((it) => it.bbox && (crossing
        ? it.bbox[0] <= x1 && it.bbox[2] >= x0 && it.bbox[1] <= y1 && it.bbox[3] >= y0
        : it.bbox[0] >= x0 && it.bbox[2] <= x1 && it.bbox[1] >= y0 && it.bbox[3] <= y1)).map((it) => it.id);
    },
  };
  const host = {
    doc, editor,
    bigInts: true, // tam sayı LISP_MAX_INT_BITS sınırına kadar tam değerdir
    noTableWrites: true, // öneri yalnız nesne / katman / belge değişkeni taşır: blok ve yazı stili tablosu yazılmaz
    print: (s) => { const x = String(s); if (outLen < 16000) { out.push(x); outLen += x.length; } },
    getPoint: async () => noInteract(), getString: async () => noInteract(), getSelection: async () => noInteract(),
    command: async () => { throw new LispError(t('Korumalı LISP: COMMAND kapalı; ENTMAKE / ENTMOD / ENTDEL kullanın')); },
    alert: async (s) => { host.print(`\n${s}\n`); },
  };
  const lisp = new SandboxLisp(host, {
    maxSteps: opts.maxSteps ?? LISP_MAX_STEPS, deadline, signal: opts.signal || null, now,
    maxEnts: doc.items.size + (opts.maxAdded ?? LISP_MAX_ADDED),
  });
  // dize / liste / tam sayı boyu sınırı: SandboxLisp.apply
  // komutlar kapalı (host.command zaten reddeder; açık ileti için ayrıca)
  for (const n of ['COMMAND', 'VL-CMDF', 'COMMAND-S']) lisp.def(n, () => host.command());
  for (const n of ['LOAD', 'STARTAPP']) lisp.def(n, () => { throw new LispError(t('Korumalı LISP: {name} kapalı', { name: n })); });
  // değişkenler: belge değişkenleri kopyaya yazılır (öneriye girer), diğerleri geçici tabloda
  const vars = new Map();
  const getvar = lisp.globals.get(sym('GETVAR'));
  lisp.def('GETVAR', (a, ip) => {
    const k = String(a[0] ?? '').toUpperCase();
    if (DOC_VARS[k]) { const v = DOC_VARS[k].get(doc); return DOC_VARS[k].type === 'int' ? BigInt(v) : v; }
    if (vars.has(k)) return vars.get(k);
    try { return getvar(a, ip); } catch { return null; }
  });
  lisp.def('SETVAR', ([n, v]) => {
    const k = String(n ?? '').toUpperCase();
    if (DOC_VARS[k]) {
      let val;
      try { val = DOC_VARS[k].normalize(typeof v === 'bigint' ? Number(v) : v); } catch (err) { throw new LispError(err.message); }
      DOC_VARS[k].set(doc, val);
      return v;
    }
    vars.set(k, v);
    return v;
  });
  return { lisp, doc, out, vars };
}

/**
 * Kum havuzu belgesi ile kaynak arasındaki fark → İşlem API v1 listesi.
 * Dönüş: ops (add / mod / del / layer / setvar)
 */
export function diffToOps(src, box) {
  const ops = [];
  const srcByUid = new Map();
  for (const id of src.order) { const e = src.items.get(id)?.e; if (e?.uid) srcByUid.set(e.uid, e); }
  const seen = new Set();
  // yeni katmanlar ve katman özellikleri
  for (const [name, L] of box.layers) {
    const S = src.layers.get(name);
    if (!S) { const { name: _n, ...props } = clone(L); ops.push({ op: 'layer', name, props }); continue; }
    if (entityHash(S) !== entityHash(L)) { const { name: _n, ...props } = clone(L); ops.push({ op: 'layer', name, props }); }
  }
  for (const id of box.order) {
    const e = box.items.get(id)?.e;
    if (!e || box._agentUnstable?.has(e.uid)) continue;
    const s = e.uid ? srcByUid.get(e.uid) : null;
    if (s && !seen.has(e.uid)) {
      seen.add(e.uid);
      if (entityHash(s) !== entityHash(e)) { const { uid, ...rest } = clone(e); ops.push({ op: 'mod', uid, entity: rest }); }
    } else {
      const { uid: _u, ...rest } = clone(e);
      ops.push({ op: 'add', entity: rest });
    }
  }
  for (const uid of srcByUid.keys()) if (!seen.has(uid)) ops.push({ op: 'del', uid });
  for (const [k, V] of Object.entries(DOC_VARS)) { const a = V.get(src), b = V.get(box); if (a !== b) ops.push({ op: 'setvar', name: k, value: b }); }
  return ops;
}

/**
 * LISP kodunu kum havuzunda çalıştırır. src: kaynak belge (değişmez). opts: {timeoutMs, maxSteps, signal, selection (uid[]), currentLayer, now}
 * Dönüş: {ok, ops, output, value, error?, aborted?}
 */
export async function runSandboxedLisp(src, code, opts = {}) {
  let sb = null, value = null, error = null, aborted = false;
  try { sb = makeSandbox(src, opts); value = await sb.lisp.evalString(String(code)); }
  catch (err) { error = err?.message || String(err); aborted = err instanceof SandboxAbort || /işlem sınırı/.test(error); }
  const output = sb ? sb.out.join('') : '';
  const doc = sb?.doc;
  if (error) return { ok: false, ops: [], output, value: null, error, aborted };
  let shown;
  try { shown = show(value); } catch { shown = String(value); }
  return { ok: true, ops: diffToOps(src, doc), output, value: shown.length > 2000 ? shown.slice(0, 2000) + '…' : shown };
}

/**
 * propose_lisp aracı. deps: {getDoc: () => CadDocument (yalnız okunur, kopyalanır), enabled?: () => bool, now?}
 */
export function createCadLispTool(deps = {}) {
  return {
    name: 'propose_lisp', title: t('LISP ile öner'), kind: 'propose', source: TOOL_SOURCE, maxResultBytes: MAX_RESULT_BYTES,
    timeoutMs: LISP_MAX_MS + 5000,
    description: `AutoLISP kodunu çizimin bir KOPYASINDA korumalı olarak çalıştırır ve kopyadaki değişikliği kullanıcıya ÖNERİ olarak sunar; çizim değişmez. Tipli İşlem API (propose_changes) yetmediğinde, ör. döngüyle çok sayıda nesne üretirken kullan. Kullanılabilir: ENTGET/ENTMOD/ENTMAKE/ENTDEL, ENTNEXT/ENTLAST, SSGET "X"/"W"/"C"/"I" (+ süzgeç), SSLENGTH/SSNAME, TBLSEARCH, GETVAR/SETVAR, matematik, liste ve dize işlevleri, PRINC. KAPALI: COMMAND, GETPOINT/GETSTRING/ENTSEL gibi etkileşim, dosya G/Ç, LOAD. Süre sınırı ${LISP_DEFAULT_MS} ms (timeout_ms ile en çok ${LISP_MAX_MS}). Kod hiçbir değişiklik yapmazsa öneri açılmaz ve PRINC çıktısı hata iletisinde döner (hesap için de kullanılabilir).`,
    input_schema: {
      type: 'object', additionalProperties: false, required: ['code', 'label'],
      properties: {
        code: { type: 'string', minLength: 1, maxLength: LISP_MAX_CODE, description: 'AutoLISP kaynak kodu' },
        label: { type: 'string', minLength: 1, maxLength: 120, description: 'Öneri başlığı' },
        rationale: { type: 'string', maxLength: 2000 },
        timeout_ms: { type: 'integer', minimum: 50, maximum: LISP_MAX_MS },
      },
    },
    run: async (input, ctx) => {
      if (deps.enabled && !deps.enabled()) throw new Error(t('Korumalı LISP aracı ayarlardan kapatılmış (AJANARACLARI)'));
      const doc = deps.getDoc?.();
      if (!doc) throw new Error(t('Açık belge yok'));
      const r = await runSandboxedLisp(doc, input.code, {
        timeoutMs: input.timeout_ms, signal: ctx?.signal, selection: ctx?.view?.selection?.() || [], now: deps.now,
      });
      const outTail = r.output ? `\n${t('LISP çıktısı')}:\n${r.output.slice(-4000)}` : '';
      if (!r.ok) throw new Error(t('LISP hatası: {msg}', { msg: r.error }) + outTail);
      if (!r.ops.length) throw new Error(t('LISP kodu çizimde değişiklik yapmadı; öneri açılmadı. Dönüş değeri: {value}', { value: r.value }) + outTail);
      const rationale = [input.rationale || '', r.output ? `${t('LISP çıktısı')}: ${r.output.slice(-1000)}` : ''].filter(Boolean).join('\n');
      return { ops: r.ops, label: input.label, rationale };
    },
  };
}
