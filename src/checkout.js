// Dosya kilidi (checkout) ve dış değişiklik algılama — oluşturucu (renderer) tarafının DOM'suz mantığı.
// Kilit dosyasını yazan/okuyan taraf Electron ana sürecidir (electron/vclock.cjs); burada yalnız
// "hangi dosya", "kullanıcıya ne sorulur" ve "diskteki sürümle fark" hesapları vardır. Arayüz: src/ext/checkout.js.
import { lwValue } from './geometry.js';
import { isLinux } from './platform.js';
import { nfc, baseName as fileBaseName } from './filename.js';
import { t, numLocale } from './i18n.js';

/** Kilitlenen / izlenen çizim türleri */
export const LOCKABLE = /\.(dwg|dxf|vcad)$/i;

/** DXF / .vcad kayıt yolu; çizim ondan sonra DWG olarak yazıldıysa null (o dosya artık bu çizim değildir) */
export function savePathOf(app) {
  const d = app?.dwgSaved, inDwg = !!d && !!app.filePath && d.savePath === (app.savePath || null) && samePath(d.path, app.filePath);
  return (!inDwg && app?.savePath) || null;
}
/** Çizimin şimdiki dosyası (her tür): klasörü, göreli adlar ve "zaten açık" denetimi buna bakar */
export const currentPath = (app) => savePathOf(app) || app?.filePath || null;

/**
 * Açık belgenin diskteki yolu: kaydedilmişse kaydedilen yol (Farklı kaydet AutoCAD'deki gibi belgeyi o dosyaya taşır),
 * yoksa açılan yol. DXF kaydından sonra çizim yine DWG olarak yerinde kaydedildiyse (Ü2.6, app.dwgSaved: src/ext/dwginplace.js)
 * belge DWG dosyasındadır; kilit ve izleme oraya döner. Yalnız DWG/DXF/VCAD; yeni (kaydedilmemiş) çizimde null.
 */
export function docPathOf(app) {
  const p = currentPath(app);
  return typeof p === 'string' && LOCKABLE.test(p) ? p : null;
}

/**
 * Yol karşılaştırma: ayraç (/ ve \\) ve Unicode biçimi (macOS NFD ↔ NFC) duyarsız. Büyük/küçük harf: Windows yolu
 * (sürücü harfi / UNC) ya da Windows / macOS'ta (varsayılan dosya sistemleri) duyarsız; Linux'ta duyarlı.
 */
export function samePath(a, b) {
  if (!a || !b) return !a && !b;
  const winLike = (p) => /^[A-Za-z]:|^[\\/]{2}[^\\/]/.test(String(p));
  const fold = winLike(a) || winLike(b) || !isLinux();
  const n = (p) => { const t = nfc(p).replace(/\//g, '\\').replace(/\\+$/, ''); return fold ? t.toLowerCase() : t; };
  return n(a) === n(b);
}
/** Yolun son bileşeni (her iki ayraç, NFC) */
export const baseName = (p) => fileBaseName(p);

export const DEFAULT_PREFS = Object.freeze({ lock: true, watch: true });
/** Tercihler (tarayıcı deposundaki JSON); bozuksa varsayılan */
export function parsePrefs(text) {
  let o = null;
  try { o = text ? JSON.parse(text) : null; } catch { o = null; }
  return { lock: typeof o?.lock === 'boolean' ? o.lock : DEFAULT_PREFS.lock, watch: typeof o?.watch === 'boolean' ? o.watch : DEFAULT_PREFS.watch };
}

const pad = (n) => String(n).padStart(2, '0');
/** "28.11.2026 14:05:09" (yerel saat) */
export function fmtTime(ms) {
  const d = new Date(ms);
  if (!Number.isFinite(d.getTime())) return '?';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
/** "512 B", "1,2 KB", "3,40 MB" (Türkçe ondalık virgül) */
export function fmtBytes(n) {
  if (!Number.isFinite(n) || n < 0) return '?';
  if (n < 1024) return `${n} B`;
  const [v, u] = n < 1048576 ? [n / 1024, 'KB'] : [n / 1048576, 'MB'];
  return `${v.toLocaleString(numLocale(), { minimumFractionDigits: v < 10 ? 2 : 1, maximumFractionDigits: v < 10 ? 2 : 1 })} ${u}`;
}
const statText = (s) => (s ? `${fmtTime(s.mtimeMs)}, ${fmtBytes(s.size)}` : t('yok'));

/** Durum çubuğu rozeti: {text, cls, title} ya da null (gösterme) */
export function badgeModel(S) {
  if (!S || !S.path) return null;
  const name = baseName(S.path);
  if (S.ro && S.mode !== 'readonly') return { text: t('SALT OKUNUR'), cls: 'ro', title: t('{name} salt okunur işaretli. Kaydederken farklı bir ad istenir.', { name }) };
  if (S.mode === 'held') return { text: t('KİLİT'), cls: 'held', title: t('{name} sizin adınıza kilitli (başkaları salt okunur açar). Ayrıntı: DOSYAKILIDI', { name }) };
  if (S.mode === 'readonly') return { text: t('SALT OKUNUR'), cls: 'ro', title: t('{name} başka biri tarafından düzenleniyor: {desc}. Kaydederken farklı bir ad istenir. Ayrıntı: DOSYAKILIDI', { name, desc: S.desc || t('bilinmiyor') }) };
  if (S.mode === 'error') return { text: t('KİLİTSİZ'), cls: 'off', title: t('{name} için kilit dosyası yazılamadı ({err}); klasör yazmaya kapalı olabilir. Başkaları dosyanın açık olduğunu göremez.', { name, err: S.error || t('hata') }) };
  return null;
}

/**
 * Başkasının kilidi olan dosya açılınca sorulacak soru.
 * res: ana süreçten {state:'foreign'|'stale', reason, desc}. Dönüş: {title, text[], choices[{key,label,primary}]}
 */
export function lockPrompt(res, name) {
  if (res.state === 'stale') {
    const why = { 'zaman aşımı': t('kilit sahibinin programı uzun süredir yanıt vermiyor (ağ kopmuş ya da bilgisayar kapanmış olabilir; bilgisayarların saatleri farklıysa hâlâ çalışıyor da olabilir)'), 'süreç kapalı': t('kilidi tutan program bu bilgisayarda artık çalışmıyor'), bozuk: t('kilit dosyası okunamıyor') }[res.reason] || t('kilit geçersiz görünüyor');
    return {
      title: t('Eski dosya kilidi'),
      text: [t('{name} için eski bir kilit bulundu: {desc}.', { name, desc: res.desc || t('bilinmiyor') }), t('Kilit artık geçerli görünmüyor: {why}.', { why }), t('Kilidi devralırsanız çizim sizin adınıza kilitlenir. Kilit sahibi gerçekten çalışıyorsa kaydettiği değişiklikler sizinkilerle çakışabilir.')],
      // zaman aşımı kesin değildir (saat farkı): varsayılan güvenli seçenek; süreç kapalı / bozuk kilitte devral
      choices: res.reason === 'zaman aşımı' && !res.own
        ? [{ key: 'takeover', label: t('Kilidi devral') }, { key: 'readonly', label: t('Salt okunur aç'), primary: true }]
        : [{ key: 'readonly', label: t('Salt okunur aç') }, { key: 'takeover', label: t('Kilidi devral'), primary: true }],
    };
  }
  if (res.reason === 'autocad') { // Ü2.8: AutoCAD'in tuttuğu çizim devralınamaz (AutoCAD de sunmaz); yalnız salt okunur
    return {
      title: t('Dosya kullanımda'),
      text: [t('{name} şu anda düzenleniyor: {desc}.', { name, desc: res.desc || t('bilinmiyor') }),
        t('Dosyayı AutoCAD açık tutuyor (yanındaki .dwl kilidi). AutoCAD kapatılınca kilit kalkar.'),
        t('Salt okunur açarsanız çizimi inceleyip değiştirebilirsiniz; ancak bu dosyanın üzerine kaydedilmez, farklı bir ad istenir.')],
      choices: [{ key: 'readonly', label: t('Salt okunur aç'), primary: true }],
    };
  }
  return {
    title: t('Dosya kullanımda'),
    text: [t('{name} şu anda düzenleniyor: {desc}.', { name, desc: res.desc || t('bilinmiyor') }),
      t('Salt okunur açarsanız çizimi inceleyip değiştirebilirsiniz; ancak bu dosyanın üzerine kaydedilmez, farklı bir ad istenir.'), t('Kilidi devralmak, öbür kullanıcının kaydedeceği değişikliklerle çakışmaya yol açabilir — önce kendisine sorun.')],
    choices: [{ key: 'takeover', label: t('Kilidi devral') }, { key: 'readonly', label: t('Salt okunur aç'), primary: true }],
  };
}

/** Dosya dışarıda değişti / silindi sorusu. ev: {kind, stat, known}; ctx: {name, dirty, readonly, desc} */
export function changePrompt(ev, { name, dirty = false, readonly = false, desc = '' } = {}) {
  if (ev.kind === 'deleted') {
    return {
      title: t('Dosya diskte bulunamıyor'),
      text: [t('{name} silinmiş, taşınmış ya da yeniden adlandırılmış (bulut eşitlemesi sürüyor da olabilir).', { name }), t('Çizim bellekte duruyor; kaybetmemek için Kaydet ile yeniden kaydedin. Dosya geri gelirse yeniden haber verilir.')],
      choices: [{ key: 'keep', label: t('Tamam'), primary: true }],
    };
  }
  const text = [t('{name} siz açtıktan sonra başka bir program, kullanıcı ya da bulut eşitlemesi (OneDrive, Dropbox…) tarafından değiştirildi.', { name }),
    t('Diskte: {disk} — sizin bildiğiniz: {known}.', { disk: statText(ev.stat), known: statText(ev.known) })];
  if (readonly && desc) text.push(t('Dosya şu anda {desc} tarafından düzenleniyor.', { desc }));
  text.push(dirty ? t('Sizde kaydedilmemiş değişiklikler var: yeniden yüklerseniz kaybolur (ayrıca onay istenir). "Benimkini koru" derseniz kaydettiğinizde diskteki değişikliklerin üzerine yazılır.')
    : t('"Yeniden yükle" diskteki son sürümü açar. "Benimkini koru" derseniz kaydettiğinizde diskteki değişikliklerin üzerine yazılır.'));
  return {
    title: t('Dosya dışarıda değiştirildi'), text,
    choices: [{ key: 'keep', label: t('Benimkini koru') }, { key: 'compare', label: t('Karşılaştır…') }, { key: 'reload', label: t('Yeniden yükle'), primary: true }],
  };
}

// ---------- Diskteki sürümle karşılaştırma ----------
// Kimlik/sahiplik alanları (dosyadan dosyaya değişen tutamaçlar), türetilmiş sayaçlar ve "_" ile başlayan iç alanlar
// imzaya girmez; sayılar 1e-6'ya yuvarlanır (DXF yazım/okuma yuvarlaması fark sayılmasın).
// Varsayılan değerli alanlar da imzaya girmez: oturumda çizilen nesne bellekte yalnız birkaç alanla durur
// ({type, layer, startPoint, endPoint}); aynı nesne DXF'ten geri okununca colorIndex 256, lineweight 29 (DAYALI),
// lineTypeScale 1, isVisible true, xdata [], extrusionDirection (0,0,1), z 0… alanlarını da taşır. İkisi aynı nesnedir.
const VOLATILE = /^(handle|id|uid|ownerHandle|ownerBlockRecordSoftId|ownerDictionarySoftId|ownerDictionaryHardId|reactors|softPointers|hardPointers|xdictionary.*|isInPaperSpace|numberOfVertices)$/;
/** Varsayılanı 0/false/'' olmayan alanlar (AutoCAD/DXF varsayılanları) */
const DEFAULT_ONE = new Set(['lineTypeScale', 'xScale', 'yScale', 'zScale', 'lineSpacing', 'lineSpacingStyle', 'drawingDirection', 'attachmentPoint', 'columnCount', 'rowCount']);
/** Varsayılanı boş olmayan alanlar: 0 / false değerleri anlamlıdır (BLOKA DAYALI renk, 0,00 mm, görünmez) */
const KEEP_EMPTY = new Set(['colorIndex', 'lineweight', 'isVisible']);
const LW_BYLAYER = new Set([29, 31, -1, -3]); // DAYALI / VARSAYILAN çizgi kalınlığı (bkz. geometry.js lwValue)
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9;
/** Alan varsayılan değerinde mi (yoksa yazılmamış sayılır) */
function isDefault(k, v, parent) {
  if (v == null) return true;
  switch (k) {
    case 'colorIndex': return v === 256;            // DAYALI; 0 (BLOKA DAYALI) varsayılan değildir
    case 'lineweight': return LW_BYLAYER.has(v);    // 0 (0,00 mm) varsayılan değildir
    case 'isVisible': return v === true;
    case 'lineType': return typeof v === 'string' && (v === '' || v.toUpperCase() === 'BYLAYER');
    case 'styleName': return typeof v === 'string' && (v === '' || v.toUpperCase() === 'STANDARD');
    case 'extrusionDirection': return typeof v === 'object' && !(Math.abs(v.x || 0) > 1e-9) && !(Math.abs(v.y || 0) > 1e-9) && (v.z == null || near(v.z, 1));
    default: return DEFAULT_ONE.has(k) && near(v, 1);
  }
}
/** Çizgi kalınlığı: dizin (0–23) ya da 1/100 mm değeri → mm·100 (aynı kalınlık aynı anahtar); BLOKA DAYALI → 'BYBLOCK' */
function lwKey(v) {
  if (v === 30 || v === -2) return 'BYBLOCK';
  const mm = lwValue(v);
  return mm == null ? v : Math.round(mm * 100) / 100;
}
/** MTEXT: geçerli dönme açısı yön vektöründen (varsa) gelir (bkz. geometry.js) — {rotation} tek alana indirgenir, [0, 2π) */
function mtextRot(v) {
  const d = v.direction;
  const r = d && typeof d === 'object' && (d.x || d.y) ? Math.atan2(d.y || 0, d.x || 0) : Number(v.rotation) || 0;
  const t = 2 * Math.PI, a = ((r % t) + t) % t;
  const out = { ...v, rotation: Math.abs(a - t) < 1e-9 ? 0 : a };
  delete out.direction;
  return out;
}
/** Boş değer: 0, false, '', [] ve (alanları atıldıktan sonra) {} — yazılmamış alanla eşdeğer */
const isEmpty = (c) => c === 0 || c === false || c === '' || (Array.isArray(c) && !c.length) || (c && typeof c === 'object' && !Array.isArray(c) && !Object.keys(c).length);
function canon(v, depth = 0) {
  if (v == null) return undefined;
  if (typeof v === 'number') { if (!Number.isFinite(v)) return String(v); const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; }
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (depth > 12) return '…';
  if (Array.isArray(v)) return v.map((x) => { const c = canon(x, depth + 1); return c === undefined ? null : c; });
  if (typeof v === 'object') {
    if (v.type === 'MTEXT') v = mtextRot(v);
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (k.startsWith('_') || VOLATILE.test(k) || isDefault(k, v[k], v)) continue;
      let c = canon(v[k], depth + 1);
      if (k === 'lineType' && typeof c === 'string') c = c.toUpperCase();
      else if (k === 'lineweight' && typeof v[k] === 'number') c = lwKey(v[k]);
      if (c === undefined || (isEmpty(c) && !KEEP_EMPTY.has(k))) continue;
      o[k] = c;
    }
    return o;
  }
  return undefined;
}
/** Nesnenin içerik imzası (aynı geometri + özellik → aynı metin) */
export const entitySig = (e) => JSON.stringify(canon(e) ?? null);

/**
 * Bellekteki (mine) ve diskteki (disk) nesne listelerini karşılaştırır.
 * 1) İçerik imzasıyla çoklu küme eşleştirmesi (sıra önemsiz) → aynı
 * 2) Kalanlar arasında aynı tutamaçlı (handle) çiftler → değişmiş
 * Dönüş: {same, onlyMine:[i], onlyDisk:[j], changed:[{mine:i, disk:j}], byType:{TÜR:{mine, disk, changed}}}
 */
export function diffEntities(mine, disk) {
  const pool = new Map();
  disk.forEach((e, j) => { const s = entitySig(e); const a = pool.get(s); if (a) a.push(j); else pool.set(s, [j]); });
  let same = 0;
  const restMine = [];
  mine.forEach((e, i) => { const a = pool.get(entitySig(e)); if (a && a.length) { a.pop(); same++; } else restMine.push(i); });
  const restDisk = new Set([...pool.values()].flat());
  const byHandle = new Map();
  for (const j of restDisk) { const hd = disk[j]?.handle; if (hd != null && hd !== '' && !byHandle.has(String(hd))) byHandle.set(String(hd), j); }
  const changed = [], onlyMine = [];
  for (const i of restMine) {
    const hd = mine[i]?.handle, j = hd != null && hd !== '' ? byHandle.get(String(hd)) : undefined;
    if (j !== undefined && restDisk.has(j) && mine[i].type === disk[j].type) { changed.push({ mine: i, disk: j }); restDisk.delete(j); byHandle.delete(String(hd)); } else onlyMine.push(i);
  }
  const onlyDisk = [...restDisk].sort((a, b) => a - b);
  const byType = {};
  const bump = (t, k) => { const x = (byType[t || '?'] ||= { mine: 0, disk: 0, changed: 0 }); x[k]++; };
  for (const i of onlyMine) bump(mine[i]?.type, 'mine');
  for (const j of onlyDisk) bump(disk[j]?.type, 'disk');
  for (const c of changed) bump(mine[c.mine]?.type, 'changed');
  return { same, onlyMine, onlyDisk, changed, byType };
}

/** Karşılaştırma özeti (metin satırları) */
export function diffSummary(d, { mineCount, diskCount } = {}) {
  const lines = [t('Bellekte {mine} nesne, diskte {disk} nesne; {same} nesne aynı.', { mine: mineCount ?? '?', disk: diskCount ?? '?', same: d.same })];
  if (!d.onlyMine.length && !d.onlyDisk.length && !d.changed.length) { lines.push(t('Model alanında fark bulunmadı (değişiklik yalnız pafta, katman/blok tanımı ya da dosya biçiminde olabilir).')); return lines; }
  lines.push(t('Yalnız sizde: {mine} · Yalnız diskte: {disk} · Değişmiş (aynı tanıtıcı): {changed}', { mine: d.onlyMine.length, disk: d.onlyDisk.length, changed: d.changed.length }));
  return lines;
}
