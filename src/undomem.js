// Geri alma geçmişi: adım sayısı sınırı yerine BELLEK BÜTÇESİ (UNDOMEM) ve AutoCAD UNDO seçenekleri
// (sayı, BEgin/End grubu, Mark/Back, Control). DOM'suz saf mantık: document.js commit sonrası trimUndo(doc) çağırır;
// komut motoru (cmdengine.js) ve src/ext/undo.js eklentisi buradaki işlevleri kullanır.
//
// Bellek kestirimi: her geri alma adımının (label + changes[{id, before, after}] + hooks) V8 yığınında kapladığı yer
// yaklaşık olarak hesaplanır (estimateBytes). Kestirim adım nesnesinde önbelleğe alınır (simge özelliği; JSON'a
// girmez). Toplam bütçeyi aşınca EN ESKİ adımlar atılır; en yeni adım her zaman tutulur (tek başına bütçeden büyük
// olsa bile). Geri alma / yinele anlamı değişmez: adımlar aynı nesnelerdir, yalnız sayılarına sınır kalkar.
import { t, tn, decimalSep } from './i18n.js';
import { carryErased } from './oops.js';

export const MB = 1024 * 1024;
export const UNDOMEM_DEFAULT_MB = 256;
export const UNDOMEM_MIN_MB = 1;
export const UNDOMEM_MAX_MB = 65536;
/** Kestirimde tek tek gezilen değişiklik sayısı üst sınırı; daha büyük adımlarda eşit aralıklı örnekle ölçeklenir */
export const SAMPLE_LIMIT = 4096;

/** Uygulama geneli ayarlar (tüm belgeler, pafta belgeleri dahil). control: 'ALL' | 'ONE' | 'NONE' (AutoCAD UNDO Control) */
export const undoSettings = { budget: UNDOMEM_DEFAULT_MB * MB, control: 'ALL', auto: true };

const SIZE = Symbol('undoBytes');
const MARK = Symbol('undoMark');
const groups = new WeakMap();    // doc → {stack, start, label}
const baseMarks = new WeakMap(); // doc → undoStack (boş yığında konan işaret: "en başa kadar")
const absorbed = new WeakMap(); // birleşen adım → içine alındığı adım
/** Adımın yığındaki karşılığı: birleştirildiyse birleşik adım (src/sidestate.js) */
export const liveOp = (op) => { while (absorbed.has(op)) op = absorbed.get(op); return op; };
const evictedCount = new WeakMap(); // doc → bütçe nedeniyle atılan adım sayısı (toplam)

// ---------------- Bellek kestirimi ----------------
/**
 * Bir JS değerinin yaklaşık bellek boyutu (bayt). V8 yaklaşık maliyetleri: nesne başlığı 24 + özellik başına 8 (yuva),
 * dizi 16 + öğe başına 8, sayı 8, dize 16 + 2·uzunluk (üst sınır), ArrayBuffer/typed dizi byteLength + 64,
 * işlev (kapanış içeriği bilinemez) 64. Aynı nesneye birden çok başvuru bir kez sayılır; döngüler güvenlidir.
 */
export function estimateBytes(value, seen = new Set()) {
  let total = 0;
  const stack = [value];
  while (stack.length) {
    const v = stack.pop();
    switch (typeof v) {
      case 'number': total += 8; continue;
      case 'string': total += 16 + 2 * v.length; continue;
      case 'boolean': case 'undefined': total += 8; continue;
      case 'bigint': total += 16 + Math.ceil(v.toString(16).length / 2); continue;
      case 'symbol': total += 16; continue;
      case 'function': if (seen.has(v)) continue; seen.add(v); total += 64; continue;
      default: break;
    }
    if (v === null) { total += 8; continue; }
    if (seen.has(v)) { total += 8; continue; }
    seen.add(v);
    if (ArrayBuffer.isView(v)) { total += 64 + v.byteLength; continue; }
    if (v instanceof ArrayBuffer) { total += 64 + v.byteLength; continue; }
    if (Array.isArray(v)) { total += 16 + 8 * v.length; for (let i = 0; i < v.length; i++) { const x = v[i]; if (typeof x === 'number') total += 8; else stack.push(x); } continue; }
    if (v instanceof Map) { total += 32 + 16 * v.size; for (const [k, x] of v) { stack.push(k); stack.push(x); } continue; }
    if (v instanceof Set) { total += 32 + 8 * v.size; for (const x of v) stack.push(x); continue; }
    if (v instanceof Date) { total += 32; continue; }
    total += 24;
    for (const k in v) {
      if (!Object.prototype.hasOwnProperty.call(v, k)) continue;
      total += 8;
      const x = v[k];
      if (typeof x === 'number') total += 8; else stack.push(x);
    }
  }
  return total;
}

/** Geri alma adımının kestirilen boyutu (önbellekli). hooks.bytes sayısı varsa (eklenti ipucu, birleşik adım) eklenir. */
export function opBytes(op) {
  if (!op || typeof op !== 'object') return 0;
  const c = op[SIZE];
  if (typeof c === 'number') return c;
  let n = 64 + estimateBytes(op.label);
  const ch = Array.isArray(op.changes) ? op.changes : [];
  if (ch.length > SAMPLE_LIMIT) {
    // çok büyük adım (ör. 100 bin nesne silme): eşit aralıklı örnek, orana göre ölçeklenir (kestirim maliyeti sınırlı)
    const step = ch.length / SAMPLE_LIMIT;
    let s = 0;
    for (let i = 0; i < SAMPLE_LIMIT; i++) s += estimateBytes(ch[Math.floor(i * step)]);
    n += 16 + 8 * ch.length + Math.round((s * ch.length) / SAMPLE_LIMIT);
  } else n += estimateBytes(ch);
  const h = op.hooks;
  if (h) n += 64 + (Number.isFinite(h.bytes) && h.bytes > 0 ? h.bytes : 0) + (typeof h.undo === 'function' ? 64 : 0) + (typeof h.redo === 'function' ? 64 : 0);
  try { Object.defineProperty(op, SIZE, { value: n, configurable: true, writable: true, enumerable: false }); } catch { /* donmuş nesne: önbelleksiz */ }
  return n;
}

/** Belge için geçerli bütçe (bayt): doc.undoBudget (sayı) varsa o, yoksa uygulama ayarı */
export function budgetOf(doc) {
  const b = doc?.undoBudget;
  return Number.isFinite(b) && b > 0 ? b : undoSettings.budget;
}

// ---------------- Bütçe uygulama ----------------
/**
 * document.js commit() yeni adımı yığına ekledikten hemen sonra çağırır. Toplam kestirim bütçeyi aşıyorsa en eski
 * adımları atar (en yeni adım her zaman kalır). Control ONE: yalnız son adım; NONE: geri alma kaydı tutulmaz.
 * Dönüş: atılan adım sayısı.
 */
export function trimUndo(doc) {
  const st = doc?.undoStack;
  if (!Array.isArray(st) || !st.length) return 0;
  const g = groups.get(doc);
  // açık grup: commit öncesi yığın uzunluğu, grup içinde yapılan geri almaları da yakalar (grup başlangıcı ondan büyük olamaz)
  if (g && g.stack === st) g.start = Math.min(g.start, st.length - 1);
  return enforceBudget(doc);
}

/**
 * Geri alma yığınının toplam kestirimi, belge başına ÖNBELLEKLİ: bütçe her commit'te O(1) denetlenir (yığını her
 * seferinde baştan toplamak N commit'te O(N²) ediyordu: LISP entmake döngüleri, (command ...) ve .scr betikleri).
 * Önbellek yığın nesnesi + uzunluk + en üstteki adımla doğrulanır: yalnız sona bir adım eklendiyse (commit, redo)
 * o adımın boyu eklenir; yığın başka biçimde değiştiyse (undo + yeni commit, yeniden yükleme, dışarıdan pop/push)
 * bir kez baştan toplanır (adım boyları zaten adım nesnesinde önbellekli olduğundan bu da ucuzdur).
 */
const totals = new WeakMap(); // doc → {stack, len, top, total}
export function stackBytes(doc) {
  const st = doc.undoStack;
  const n = st.length;
  const c = totals.get(doc);
  if (c && c.stack === st) {
    if (c.len === n && st[n - 1] === c.top) return c.total;
    if (c.len === n - 1 && (n === 1 || st[n - 2] === c.top)) { c.total += opBytes(st[n - 1]); c.len = n; c.top = st[n - 1]; return c.total; }
  }
  let total = 0;
  for (let i = 0; i < n; i++) total += opBytes(st[i]);
  totals.set(doc, { stack: st, len: n, top: st[n - 1], total });
  return total;
}

// Süren komutlar: tek adım sınırı (Denetim: Bir) komut bitip adımları birleşene dek bekler; yoksa ilk parçalar geri alınamazdı
const held = new WeakMap();
export const holdSteps = (doc) => { if (doc) held.set(doc, (held.get(doc) || 0) + 1); };
export function releaseSteps(doc) {
  const n = held.get(doc) || 0;
  if (n > 1) { held.set(doc, n - 1); return; }
  held.delete(doc);
  if (n && undoSettings.control === 'ONE') enforceBudget(doc);
}

/** Bütçe ve Control sınırını uygular (yeni adım eklenmeden de çağrılabilir: UNDOMEM değişince) */
export function enforceBudget(doc) {
  const st = doc?.undoStack;
  if (!Array.isArray(st) || !st.length) return 0;
  const g = groups.get(doc);
  const cap = undoSettings.control === 'NONE' ? 0 : undoSettings.control === 'ONE' && !held.has(doc) && g?.stack !== st ? 1 : Infinity; // açık grup da tek adımdır: kapanınca uygulanır (LISP, UNDO BE…E)
  let k = Math.max(0, st.length - cap);
  let dropped = 0;
  if (cap > 0) {
    const budget = budgetOf(doc);
    let total = stackBytes(doc); // olağan yol (bütçe aşılmadı): O(1)
    for (let i = 0; i < k; i++) { const b = opBytes(st[i]); total -= b; dropped += b; }
    while (k < st.length - 1 && total > budget) { const b = opBytes(st[k]); total -= b; dropped += b; k++; }
  }
  if (!k) return 0;
  st.splice(0, k);
  const c = totals.get(doc);
  if (c && c.stack === st && cap > 0) { c.total -= dropped; c.len = st.length; c.top = st[st.length - 1]; } else totals.delete(doc);
  evictedCount.set(doc, (evictedCount.get(doc) || 0) + k);
  if (g && g.stack === st) g.start = Math.max(0, g.start - k);
  return k;
}

/** Yığın boyları ve kestirilen bellek */
export function undoStats(doc) {
  const sum = (a) => { let s = 0; for (const op of a || []) s += opBytes(op); return s; };
  const undoB = Array.isArray(doc?.undoStack) ? stackBytes(doc) : 0, redoB = sum(doc?.redoStack);
  return {
    steps: doc?.undoStack?.length || 0, redoSteps: doc?.redoStack?.length || 0,
    undoBytes: undoB, redoBytes: redoB, bytes: undoB + redoB, budget: budgetOf(doc),
    evicted: evictedCount.get(doc) || 0, control: undoSettings.control, group: isGroupOpen(doc),
  };
}

// ---------------- UNDOMEM ayarı ----------------
/**
 * UNDOMEM değeri → bayt (geçersiz ise null). Birimsiz sayı MB'dir. Kabul: "256", "512MB", "1,5 GB", "1G", "800 mb",
 * "65536K". Aralık: 1 MB – 64 GB.
 */
export function parseUndoMem(s) {
  if (typeof s === 'bigint') s = Number(s);
  if (typeof s === 'number') return Number.isFinite(s) && s >= UNDOMEM_MIN_MB && s <= UNDOMEM_MAX_MB ? Math.round(s * MB) : null;
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*(K|KB|KIB|M|MB|MIB|G|GB|GIB)?\s*$/i.exec(String(s ?? ''));
  if (!m) return null;
  const v = Number(m[1].replace(',', '.'));
  const u = (m[2] || 'M')[0].toUpperCase();
  const mb = u === 'K' ? v / 1024 : u === 'G' ? v * 1024 : v;
  if (!(mb >= UNDOMEM_MIN_MB && mb <= UNDOMEM_MAX_MB)) return null;
  return Math.round(mb * MB);
}

/** Bütçeyi ayarla (bayt); geçersizse false. Verilen belgeler hemen yeni bütçeye kırpılır. */
export function setUndoBudget(bytes, ...docs) {
  if (!(Number.isFinite(bytes) && bytes >= UNDOMEM_MIN_MB * MB && bytes <= UNDOMEM_MAX_MB * MB)) return false;
  undoSettings.budget = Math.round(bytes);
  for (const d of docs) if (d) enforceBudget(d);
  return true;
}

/** Bayt biçimi (arayüz dilinin ondalığı): "512 B", "12,3 KB", "256 MB", "1,5 GB" */
export function formatBytes(n) {
  n = Math.max(0, Number(n) || 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  const s = i === 0 || n >= 100 || Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1).replace('.', decimalSep());
  return `${s} ${units[i]}`;
}

// ---------------- BEgin / End grupları ----------------
export function isGroupOpen(doc) {
  const g = groups.get(doc);
  if (g && g.stack !== doc?.undoStack) { groups.delete(doc); return false; } // belge yeniden yüklendi: grup geçersiz
  return !!g;
}

/** UNDO BEgin: sonraki commit'ler End'e kadar tek geri alma adımı olur. Açık grup varsa önce kapatılır (AutoCAD gibi). */
export function undoBegin(doc, label = null) {
  if (isGroupOpen(doc)) undoEnd(doc);
  groups.set(doc, { stack: doc.undoStack, start: doc.undoStack.length, label });
  return true;
}

/**
 * Birden çok adımı tek birleşik adıma çevirir: changes boş, kancalar alt adımları sırayla uygular. Böylece
 * document.js undo()/redo() değişmeden çalışır (alt adımların değişiklik + kanca sırası korunur).
 */
export function combineOps(doc, ops, label = null) {
  const list = ops.slice();
  let bytes = 0;
  for (const o of list) bytes += opBytes(o);
  const names = [];
  for (const o of list) if (o.label && !names.includes(o.label)) names.push(o.label);
  const lbl = label || `Grup: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` (+${names.length - 3})` : ''}`;
  const op = carryErased(list, {
    label: lbl, changes: [], ops: list,
    hooks: {
      bytes, ...(list.every((o) => o.hooks?.pano) ? { pano: true } : {}), // yalnız pano adımları birleşti (panelkeys.js panelStep)
      ...(list.every((o) => o.hooks?.quiet) ? { quiet: true } : {}), // yalnız dosyayı değiştirmeyen adımlar birleşti (sidestate.js)
      veto: (later) => { for (const o of list) { const why = o.hooks?.veto?.(later || o !== list.at(-1)); if (why) return why; } return null; }, // document.js undo; later: ondan önce geri alınacak adım var
      undo: () => { for (let i = list.length - 1; i >= 0; i--) { const o = list[i]; o.hooks?.before?.('undo'); doc._applyChanges([...o.changes].reverse(), 'before'); o.hooks?.undo?.(); } },
      redo: () => { for (const o of list) { o.hooks?.before?.('redo'); doc._applyChanges(o.changes, 'after'); o.hooks?.redo?.(); } },
    },
  });
  for (const o of list) absorbed.set(o, op);
  return op;
}

/**
 * UNDO End: grubu kapatır. Dönüş: oluşan adım (0 adım → null, 1 adım → kendisi, çok adım → birleşik adım).
 * Grup içinde Mark kullanıldıysa grup işaret(ler)den bölünür: işarete kadarki adımlar bir birleşik adım (işaretli),
 * sonrakiler bir başka birleşik adım olur. Böylece Back işaretten sonraki grup işlemlerini geri alıp işarette durur
 * (işaret grubun sonuna taşınsaydı Back hiçbir şey geri almadan dururdu). Dönüş bu durumda son parçadır.
 */
export function undoEnd(doc) {
  if (!isGroupOpen(doc)) return null;
  const g = groups.get(doc);
  groups.delete(doc);
  const st = doc.undoStack;
  const start = Math.max(0, Math.min(g.start, st.length));
  const n = st.length - start;
  if (n < 2) { enforceBudget(doc); return n > 0 ? st.at(-1) : null; }
  const ops = st.splice(start, n);
  const parts = [];
  let cur = [];
  for (const o of ops) { cur.push(o); if (o[MARK]) { parts.push(cur); cur = []; } }
  if (cur.length) parts.push(cur);
  let op = null;
  for (const p of parts) {
    op = p.length === 1 ? p[0] : combineOps(doc, p, g.label);
    if (p[p.length - 1][MARK]) op[MARK] = true; // işaret parçanın sonundadır: birleşik adıma taşınır
    st.push(op);
  }
  enforceBudget(doc);
  return op;
}

/** Adımdaki bütün değişiklikler (birleşik adımlar düzleştirilir) */
export function* eachChange(op) {
  yield* op?.changes || [];
  yield* op?.hooks?.also || []; // öteki sekmelerde kancayla uygulananlar (LAYDEL, LAYMRG)
  for (const o of op?.ops || []) yield* eachChange(o);
}

/**
 * top adımından sonra eklenen adımları tek adıma çevirir (src/cmdundo.js: bir komut = bir geri alma adımı).
 * Kancasız adımların değişiklikleri düz listede toplanır; kancalı adım varsa combineOps kullanılır. Yığın değiştiyse, top
 * artık yığında değilse ya da arada işaret (Mark) varsa dokunulmaz. Dönüş: birleşik adım | null
 */
export function mergeSince(doc, stack, top) {
  const st = doc?.undoStack;
  if (!st || st !== stack) return null;
  const start = top ? st.lastIndexOf(top) + 1 : 0;
  if ((top && !start) || st.length - start < 2) return null;
  const ops = st.slice(start);
  if (ops.slice(0, -1).some((o) => o[MARK])) return null;
  const names = [...new Set(ops.map((o) => o.label).filter(Boolean))];
  const label = names.length > 3 ? `${names.slice(0, 3).join(', ')} …` : names.join(', ');
  const op = ops.some((o) => o.hooks) ? combineOps(doc, ops, label) : carryErased(ops, { label, changes: ops.flatMap((o) => o.changes), hooks: null });
  for (const o of ops) absorbed.set(o, op);
  if (ops.at(-1)[MARK]) op[MARK] = true;
  // toplam önbelleği yerinde güncellenir: çok parçalı komutlardan oluşan uzun betikte yığın her komutta baştan toplanmasın
  const c = totals.get(doc), n = st.length, valid = c && c.stack === st && c.len === n && c.top === st[n - 1];
  const was = valid ? ops.reduce((s, o) => s + opBytes(o), 0) : 0;
  st.splice(start, ops.length, op);
  if (valid) { c.total += opBytes(op) - was; c.len = st.length; c.top = op; }
  return op;
}

/**
 * Komut içi geri alma: op hâlâ en üstteki adımsa geri alır. Dönüş: null başarılı, değilse nedenin metni. Geri alma kapalıyken
 * (Denetim: Hiçbiri) hem op hem yığının tepesi tanımsızdır; eşit sayılırsa araç geri alınmamış işi geri alınmış sanırdı.
 */
export function undoOwn(doc, op) {
  if (!op) return t('Geri alınamadı: geri alma kapalı. Açmak için UNDO yazıp sırayla C (Denetim) ve A (Tümü) seçeneklerini girin.');
  if (doc.undoStack.at(-1) !== op) return t('Geri alınamadı: çizimde başka bir değişiklik yapılmış');
  doc.undo();
  return doc.undoStack.at(-1) === op ? doc.undoBlocked || t('Geri alınamadı: çizimde başka bir değişiklik yapılmış') : null;
}

// ---------------- Mark / Back / sayı ----------------
/** UNDO Mark: geçerli konuma işaret koyar (en üstteki adım; yığın boşsa "en baş") */
export function undoMark(doc) {
  const st = doc.undoStack;
  if (st.length) st[st.length - 1][MARK] = true;
  else baseMarks.set(doc, st);
}

/** Yığında (ya da en başta) işaret var mı */
export function hasMark(doc) {
  return baseMarks.get(doc) === doc.undoStack || doc.undoStack.some((op) => op[MARK]);
}

/**
 * UNDO Back: son işarete kadar geri alır (işaret tüketilir). İşaret yoksa her şeyi geri alır (AutoCAD: "Her şey geri
 * alınacak"). Açık grup önce kapatılır. Dönüş: {count, labels, mark}.
 */
export function undoBack(doc) {
  if (isGroupOpen(doc)) undoEnd(doc);
  const labels = [];
  let mark = false, blocked = null;
  for (;;) {
    const st = doc.undoStack;
    const top = st[st.length - 1];
    if (!top) { mark = baseMarks.get(doc) === st; baseMarks.delete(doc); break; }
    if (top[MARK]) { delete top[MARK]; mark = true; break; }
    const l = doc.undo();
    if (l == null) { blocked = doc.undoBlocked || null; break; }
    labels.push(l);
  }
  return { count: labels.length, labels, mark, ...(blocked ? { blocked } : {}) };
}

/** UNDO <sayı>: n adım geri alır (açık grup önce kapatılır). Dönüş: geri alınan adım etiketleri. */
export function undoNumber(doc, n) {
  if (isGroupOpen(doc)) undoEnd(doc);
  const k = Math.max(1, Math.floor(Number(n) || 1));
  const labels = [];
  for (let i = 0; i < k; i++) { const l = doc.undo(); if (l == null) break; labels.push(l); }
  return labels;
}

/** UNDO Control: 'ALL' | 'ONE' | 'NONE'. NONE geçmişi siler (AutoCAD gibi), ONE yalnız son adımı tutar. */
export function setUndoControl(mode, ...docs) {
  const m = String(mode || '').toUpperCase();
  if (!['ALL', 'ONE', 'NONE'].includes(m)) return false;
  undoSettings.control = m;
  for (const d of docs) {
    if (!d) continue;
    if (m === 'NONE') { d.undoStack.length = 0; d.redoStack.length = 0; groups.delete(d); baseMarks.delete(d); }
    else if (m === 'ONE') { enforceBudget(d); if (d.redoStack.length > 1) d.redoStack.splice(0, d.redoStack.length - 1); }
  }
  return true;
}

/** AutoCAD UNDOCTL bit kodu: 1 etkin, 2 tek adım, 4 Auto, 8 açık grup */
export function undoCtl(doc) {
  if (undoSettings.control === 'NONE') return 0;
  return 1 | (undoSettings.control === 'ONE' ? 2 : 0) | (undoSettings.auto ? 4 : 0) | (doc && isGroupOpen(doc) ? 8 : 0);
}

// ---------------- Seçenek ayrıştırma (komut satırı / LISP / betik) ----------------
const strip = (s) => String(s).trim().toUpperCase().replace(/^[_.]+/, '')
  .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');

/**
 * UNDO ana istemi girdisi → {kind, n?}. kind: 'number' | 'auto' | 'control' | 'begin' | 'end' | 'mark' | 'back' | null.
 * Boş girdi (Enter) = 1 adım. AutoCAD harfleri + Türkçe karşılıklar: BE/BASLA, E/BITIR, M/ISARET, B/GERI, A/OTOMATIK,
 * C/DENETIM.
 */
export function parseUndoOption(t) {
  if (t === undefined || t === null || t === '') return { kind: 'number', n: 1 };
  if (typeof t === 'number' || typeof t === 'bigint') { const n = Number(t); return Number.isInteger(n) && n >= 0 ? { kind: 'number', n: Math.max(1, n) } : null; } // LISP'ten 0 = 1 (eski davranış)
  const raw = String(t).trim();
  if (raw === '') return { kind: 'number', n: 1 };
  if (/^[\d.,+-]*$/.test(raw)) return /^\d+$/.test(raw) && +raw > 0 ? { kind: 'number', n: +raw } : null; // ".2" "2" değildir, "0" adım yoktur
  const s = strip(t);
  if (/^(BE|BEG|BEGI|BEGIN|BA|BASLA|BASLAT)$/.test(s)) return { kind: 'begin' };
  if (/^(E|EN|END|BI|BIT|BITIR|SON)$/.test(s)) return { kind: 'end' };
  if (/^(M|MA|MAR|MARK|IS|ISARET|ISARETLE)$/.test(s)) return { kind: 'mark' };
  if (/^(B|BA?CK|BAC|GE|GERI)$/.test(s)) return { kind: 'back' };
  if (/^(A|AU|AUT|AUTO|OT|OTO|OTOMATIK)$/.test(s)) return { kind: 'auto' };
  if (/^(C|CO|CON|CONT|CONTROL|DE|DEN|DENETIM)$/.test(s)) return { kind: 'control' };
  return null;
}

/** UNDO Control alt seçeneği → 'ALL' | 'NONE' | 'ONE' | 'COMBINE' | 'LAYER' | null (boş = ALL) */
export function parseControlOption(t) {
  if (t === undefined || t === null || t === '') return 'ALL';
  const s = strip(t);
  if (s === '' || /^(A|AL|ALL|T|TUM|TUMU)$/.test(s)) return 'ALL';
  if (/^(N|NO|NON|NONE|H|HIC|HICBIRI|KAPALI)$/.test(s)) return 'NONE';
  if (/^(O|ON|ONE|BIR|TEK)$/.test(s)) return 'ONE';
  if (/^(C|CO|COM|COMBINE)$/.test(s)) return 'COMBINE';
  if (/^(L|LA|LAY|LAYER|KATMAN)$/.test(s)) return 'LAYER';
  return null;
}

/** ON/OFF (Evet/Hayır) → true/false/null */
export function parseOnOff(t) {
  if (t === undefined || t === null || t === '') return null;
  if (typeof t === 'number' || typeof t === 'bigint') return Number(t) !== 0;
  const s = strip(t);
  if (/^(ON|Y|YES|E|EVET|AC|ACIK|1)$/.test(s)) return true;
  if (/^(OFF|N|NO|H|HAYIR|KAPA|KAPALI|0)$/.test(s)) return false;
  return null;
}

/**
 * Komut motoru (LISP (command "UNDO" ...) ve .scr) için: belirteçleri next() ile okuyup UNDO'yu uygular.
 * Dönüş: Türkçe sonuç iletisi. Eski davranış korunur: sayı (ya da belirteç yok / Enter) → o kadar adım geri al.
 * Bilinmeyen seçenek hata atar (eskiden 1 adım geri alıyordu; ör. "_BE" kullanıcının son işini siliyordu).
 */
export async function runUndoTokens(doc, next, docs = [doc]) {
  const tok = await next();
  const o = parseUndoOption(tok);
  if (!o) throw new Error(t('UNDO: geçersiz seçenek "{opt}"', { opt: tok }));
  switch (o.kind) {
    case 'number': { const l = undoNumber(doc, o.n); return l.length ? t('Geri alındı: {list}', { list: l.join(', ') }) : doc.undoBlocked || t('Geri alınacak işlem yok'); }
    case 'begin': undoBegin(doc); return t('Geri alma grubu başladı');
    case 'end': { const op = undoEnd(doc); return op ? t('Geri alma grubu kapandı: {label}', { label: op.label }) : t('Geri alma grubu kapandı'); }
    case 'mark': undoMark(doc); return t('İşaret konuldu');
    case 'back': { const r = undoBack(doc); if (r.blocked) return r.blocked; return (r.mark ? tn('{n} adım geri alındı (işarete kadar)', r.count) : tn('{n} adım geri alındı (işaret yok: tümü)', r.count)); }
    case 'auto': { const v = parseOnOff(await next()); if (v != null) undoSettings.auto = v; return (undoSettings.auto ? t('UNDO Auto açık (her komut zaten tek geri alma adımıdır)') : t('UNDO Auto kapalı (her komut zaten tek geri alma adımıdır)')); }
    case 'control': {
      const t2 = await next();
      const c = parseControlOption(t2);
      if (!c) throw new Error(t('UNDO Control: geçersiz seçenek "{opt}"', { opt: t2 }));
      if (c === 'COMBINE' || c === 'LAYER') { await next(); return t('UNDO Control {opt}: VoltCAD\'de karşılığı yok (yok sayıldı)', { opt: c }); }
      setUndoControl(c, ...docs);
      return `UNDO Control ${c}`;
    }
    default: return '';
  }
}
