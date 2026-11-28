// Dosya kilidi (checkout) ve dış değişiklik algılama — oluşturucu (renderer) tarafının DOM'suz mantığı.
// Kilit dosyasını yazan/okuyan taraf Electron ana sürecidir (electron/vclock.cjs); burada yalnız
// "hangi dosya", "kullanıcıya ne sorulur" ve "diskteki sürümle fark" hesapları vardır. Arayüz: src/ext/checkout.js.

/** Kilitlenen / izlenen çizim türleri */
export const LOCKABLE = /\.(dwg|dxf|vcad)$/i;

/**
 * Açık belgenin diskteki yolu: kaydedilmişse kaydedilen yol (Farklı kaydet AutoCAD'deki gibi belgeyi o dosyaya taşır),
 * yoksa açılan yol. Yalnız DWG/DXF/VCAD; yeni (kaydedilmemiş) çizimde null.
 */
export function docPathOf(app) {
  const p = (app && (app.savePath || app.filePath)) || null;
  return typeof p === 'string' && LOCKABLE.test(p) ? p : null;
}

/** Yol karşılaştırma (Windows: büyük/küçük harf ve ayraç duyarsız) */
export function samePath(a, b) {
  if (!a || !b) return !a && !b;
  const n = (p) => String(p).replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase();
  return n(a) === n(b);
}
export const baseName = (p) => String(p || '').split(/[\\/]/).pop();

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
  return `${v.toFixed(v < 10 ? 2 : 1).replace('.', ',')} ${u}`;
}
const statText = (s) => (s ? `${fmtTime(s.mtimeMs)}, ${fmtBytes(s.size)}` : 'yok');

/** Durum çubuğu rozeti: {text, cls, title} ya da null (gösterme) */
export function badgeModel(S) {
  if (!S || !S.path) return null;
  const name = baseName(S.path);
  if (S.mode === 'held') return { text: 'KİLİT', cls: 'held', title: `${name} sizin adınıza kilitli (başkaları salt okunur açar). Ayrıntı: DOSYAKILIDI` };
  if (S.mode === 'readonly') return { text: 'SALT OKUNUR', cls: 'ro', title: `${name} başka biri tarafından düzenleniyor: ${S.desc || 'bilinmiyor'}. Kaydederken farklı bir ad istenir. Ayrıntı: DOSYAKILIDI` };
  if (S.mode === 'error') return { text: 'KİLİTSİZ', cls: 'off', title: `${name} için kilit dosyası yazılamadı (${S.error || 'hata'}); klasör yazmaya kapalı olabilir. Başkaları dosyanın açık olduğunu göremez.` };
  return null;
}

/**
 * Başkasının kilidi olan dosya açılınca sorulacak soru.
 * res: ana süreçten {state:'foreign'|'stale', reason, desc}. Dönüş: {title, text[], choices[{key,label,primary}]}
 */
export function lockPrompt(res, name) {
  if (res.state === 'stale') {
    const why = { 'zaman aşımı': 'kilit sahibinin programı uzun süredir yanıt vermiyor (ağ kopmuş ya da bilgisayar kapanmış olabilir)', 'süreç kapalı': 'kilidi tutan program bu bilgisayarda artık çalışmıyor', bozuk: 'kilit dosyası okunamıyor' }[res.reason] || 'kilit geçersiz görünüyor';
    return {
      title: 'Bayat dosya kilidi',
      text: [`${name} için eski bir kilit bulundu: ${res.desc || 'bilinmiyor'}.`, `Kilit bayat görünüyor: ${why}.`, 'Kilidi devralırsanız çizim sizin adınıza kilitlenir. Kilit sahibi gerçekten çalışıyorsa kaydettiği değişiklikler sizinkilerle çakışabilir.'],
      choices: [{ key: 'readonly', label: 'Salt okunur aç' }, { key: 'takeover', label: 'Kilidi devral', primary: true }],
    };
  }
  return {
    title: 'Dosya kullanımda',
    text: [`${name} şu anda düzenleniyor: ${res.desc || 'bilinmiyor'}.`, 'Salt okunur açarsanız çizimi inceleyip değiştirebilirsiniz; ancak bu dosyanın üzerine kaydedilmez, farklı bir ad istenir.', 'Kilidi devralmak, öbür kullanıcının kaydedeceği değişikliklerle çakışmaya yol açabilir — önce kendisine sorun.'],
    choices: [{ key: 'takeover', label: 'Kilidi devral' }, { key: 'readonly', label: 'Salt okunur aç', primary: true }],
  };
}

/** Dosya dışarıda değişti / silindi sorusu. ev: {kind, stat, known}; ctx: {name, dirty, readonly, desc} */
export function changePrompt(ev, { name, dirty = false, readonly = false, desc = '' } = {}) {
  if (ev.kind === 'deleted') {
    return {
      title: 'Dosya diskte bulunamıyor',
      text: [`${name} silinmiş, taşınmış ya da yeniden adlandırılmış (bulut eşitlemesi sürüyor da olabilir).`, 'Çizim bellekte duruyor; kaybetmemek için Kaydet ile yeniden kaydedin. Dosya geri gelirse yeniden haber verilir.'],
      choices: [{ key: 'keep', label: 'Tamam', primary: true }],
    };
  }
  const text = [`${name} siz açtıktan sonra başka bir program, kullanıcı ya da bulut eşitlemesi (OneDrive, Dropbox…) tarafından değiştirildi.`,
    `Diskte: ${statText(ev.stat)} — sizin bildiğiniz: ${statText(ev.known)}.`];
  if (readonly && desc) text.push(`Dosya şu anda ${desc} tarafından düzenleniyor.`);
  text.push(dirty ? 'Sizde kaydedilmemiş değişiklikler var: yeniden yüklerseniz kaybolur (ayrıca onay istenir). "Benimkini koru" derseniz kaydettiğinizde diskteki değişikliklerin üzerine yazılır.'
    : '"Yeniden yükle" diskteki son sürümü açar. "Benimkini koru" derseniz kaydettiğinizde diskteki değişikliklerin üzerine yazılır.');
  return {
    title: 'Dosya dışarıda değiştirildi', text,
    choices: [{ key: 'keep', label: 'Benimkini koru' }, { key: 'compare', label: 'Karşılaştır…' }, { key: 'reload', label: 'Yeniden yükle', primary: true }],
  };
}

// ---------- Diskteki sürümle karşılaştırma ----------
// Kimlik/sahiplik alanları (dosyadan dosyaya değişen tutamaçlar) ve "_" ile başlayan iç alanlar imzaya girmez;
// sayılar 1e-6'ya yuvarlanır (DXF yazım/okuma yuvarlaması fark sayılmasın).
const VOLATILE = /^(handle|id|ownerHandle|ownerBlockRecordSoftId|ownerDictionarySoftId|ownerDictionaryHardId|reactors|softPointers|hardPointers|xdictionary.*|isInPaperSpace)$/;
function canon(v, depth = 0) {
  if (v == null) return undefined;
  if (typeof v === 'number') { if (!Number.isFinite(v)) return String(v); const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; }
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (depth > 12) return '…';
  if (Array.isArray(v)) return v.map((x) => { const c = canon(x, depth + 1); return c === undefined ? null : c; });
  if (typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v).sort()) {
      if (k.startsWith('_') || VOLATILE.test(k)) continue;
      const c = canon(v[k], depth + 1);
      if (c !== undefined) o[k] = c;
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
  const lines = [`Bellekte ${mineCount ?? '?'} nesne, diskte ${diskCount ?? '?'} nesne; ${d.same} nesne aynı.`];
  if (!d.onlyMine.length && !d.onlyDisk.length && !d.changed.length) { lines.push('Model alanında fark bulunmadı (değişiklik yalnız pafta, katman/blok tanımı ya da dosya biçiminde olabilir).'); return lines; }
  lines.push(`Yalnız sizde: ${d.onlyMine.length} · Yalnız diskte: ${d.onlyDisk.length} · Değişmiş (aynı tutamaç): ${d.changed.length}`);
  return lines;
}
