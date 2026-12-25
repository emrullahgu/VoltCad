// Bozuk / kesik .vcad projesini kurtarma (r6 bozuk-dosya). DOM'suz. Sağlam dosyada decodeVcad ile aynı sonucu verir.
//   - Yarım kopyalanmış JSON: tamamlanmış son nesneye kadar okunur, açık diziler kapatılır.
//   - Yarım kopyalanmış zip (merkezi dizin yok): girdiler yerel başlıklarından tek tek açılır.
//   - Sağlaması (CRC) tutmayan girdi: içerik kullanılır ama proje "hasarlı" sayılır.
// Kurtarma yapıldıysa sonuçta `damage` vardır: ekran uyarır ve özgün dosyanın üzerine yazılmaz (src/ext/openguard.js).
// Sınamalar: tests/vcad-recover.test.js · Belge: docs/features/bozuk-dosya.md
import { Inflate } from 'three/examples/jsm/libs/fflate.module.js';
import { MAX_TEXT } from './bigjson.js';
import { decodeVcad, decodeVcadEntries, isZip, VCAD_ZIP_JSON } from './vcadfile.js';
import { ZIP_LIMITS, ZipLimitError } from './zipsafe.js';
import { isUnsafeKey } from './safeobj.js';
import { t } from './i18n.js';
import { migrateVcad } from './vcad-migrate.js';
import { checkDrawingLimits } from './drawinglimits.js';
import { repairLists } from './entgeom.js';

/**
 * Sonu okunamayan JSON'dan geçerli en uzun baş kısım. Kesme noktaları yalnız kök alanların ve kök dizilerin (katman, blok, nesne,
 * pafta) tamamlanmış öğeleri ile bunların "entities" dizilerinin öğeleridir: yarım nesne asla üretilmez.
 * @returns {string|null}
 */
export function salvageJson(s) {
  const st = [], cuts = []; // cuts: [konum, kapanış]
  let i = s.charCodeAt(0) === 0xfeff ? 1 : 0, key = '', keys = [];
  const start = i;
  /** Şu anki kapta bir değer tamamlandı mı kesme noktası sayılsın */
  const done = (p) => {
    const n = st.length;
    if (n === 1 || (n === 2 && st[1] === '[') || (n === 4 && st[1] === '[' && st[3] === '[' && keys[3] === 'entities')) cuts.push(p, n === 1 ? '}' : n === 2 ? ']}' : ']}]}');
  };
  for (; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 34) { // dizgi
      let e = i;
      do { e = s.indexOf('"', e + 1); if (e < 0) break; let b = e - 1; while (s.charCodeAt(b) === 92) b--; if ((e - b) % 2) break; } while (true);
      if (e < 0) break;
      let k = e + 1; while (s.charCodeAt(k) <= 32) k++;
      if (st[st.length - 1] === '{' && s.charCodeAt(k) === 58) { key = e - i < 40 ? s.slice(i + 1, e) : ''; i = k; } else { i = e; done(e + 1); }
    } else if (c === 123 || c === 91) { keys[st.length] = key; st.push(c === 123 ? '{' : '['); key = ''; if (st.length > 512) break; }
    else if (c === 125 || c === 93) {
      if (st.pop() !== (c === 125 ? '{' : '[')) break;
      if (!st.length) break;
      done(i + 1);
    } else if (c > 32 && c !== 44 && c !== 58) { // sayı / true / false / null
      let e = i + 1; for (; e < s.length; e++) { const d = s.charCodeAt(e); if (d <= 32 || d === 44 || d === 93 || d === 125) break; }
      if (e >= s.length) break; // yarım kalmış olabilir
      i = e - 1; done(e);
    }
  }
  const at = (k) => s.slice(start, cuts[2 * k]) + cuts[2 * k + 1];
  const ok = (k) => { try { JSON.parse(at(k)); return true; } catch { return false; } };
  let lo = -1, hi = cuts.length / 2 - 1; // ortadaki çöp: ayrıştırılan en uzun baş (ön ek geçerliliği tekdüze)
  if (hi >= 0 && ok(hi)) return at(hi);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (ok(m)) lo = m; else hi = m; }
  return lo >= 0 ? at(lo) : null;
}

/** Yerel başlıklardan zip girdileri; son girdi yarımsa açılabilen kadarı. @returns {Record<string, Uint8Array>} */
export function salvageZip(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), out = Object.create(null);
  let p = 0, total = 0, n = 0;
  while (p + 30 <= u8.length && dv.getUint32(p, true) === 0x04034b50 && ++n <= ZIP_LIMITS.maxEntries) {
    const method = dv.getUint16(p + 8, true), size = dv.getUint32(p + 18, true), nl = dv.getUint16(p + 26, true), xl = dv.getUint16(p + 28, true);
    const name = new TextDecoder().decode(u8.subarray(p + 30, p + 30 + nl)), a = p + 30 + nl + xl, e = Math.min(u8.length, a + size);
    if (!size || a >= u8.length) break; // boyutu sonradan yazılmış girdi (VoltCAD üretmez)
    p = a + size;
    if (isUnsafeKey(name)) continue;
    if (method === 0) {
      if (size > ZIP_LIMITS.maxEntryBytes || (total += size) > ZIP_LIMITS.maxTotalBytes) throw new ZipLimitError(t('Proje arşivi çok büyük.'));
      if (p <= u8.length || name === VCAD_ZIP_JSON) out[name] = u8.subarray(a, e);
      continue;
    }
    if (method !== 8) continue;
    const parts = []; let len = 0;
    const inf = new Inflate((d) => { len += d.length; total += d.length; if (total > ZIP_LIMITS.maxTotalBytes || len > ZIP_LIMITS.maxEntryBytes) throw new ZipLimitError(t('Proje arşivi çok büyük.')); parts.push(d); });
    let whole = false; // son parça "bitti" denmeden verilir: fflate yarım akışta o ana dek açtığını da atıyor
    try { for (let q = a; q < e; q += 65536) inf.push(u8.subarray(q, Math.min(e, q + 65536)), false); whole = p <= u8.length; } catch (err) { if (err instanceof ZipLimitError) throw err; }
    if (!whole && !/\.json$/i.test(name)) continue; // yarım ağ / resim işe yaramaz; decodeVcad "bulunamadı" der
    const b = new Uint8Array(len); let o = 0; for (const x of parts) { b.set(x, o); o += x.length; }
    out[name] = b;
  }
  return out;
}

const text = (b) => { try { return new TextDecoder('utf-8').decode(b); } catch { return ''; } };

/**
 * decodeVcad; dosya bozuksa kurtarılabilen kısım. @returns {{obj, zip, media, warnings, damage?: {kind: 'vcad', truncated: boolean, crc?: string[], kept: number}}}
 * @throws {Error} hiçbir şey kurtarılamıyorsa özgün hata
 */
export function decodeVcadSafe(input) {
  try {
    const bad = [], r = decodeVcad(input, { onBadCrc: (n) => bad.push(n) });
    if (bad.length || r.warnings.length) r.damage = { kind: 'vcad', truncated: false, crc: bad, kept: countOf(r.obj), missing: r.warnings.length };
    return r;
  } catch (err) {
    if (err instanceof ZipLimitError) throw err;
    let r = null;
    try {
      const u8 = typeof input === 'string' ? null : input instanceof Uint8Array ? input : new Uint8Array(input);
      if (u8 && isZip(u8)) {
        const files = salvageZip(u8), js = files[VCAD_ZIP_JSON] && salvageAny(text(files[VCAD_ZIP_JSON]));
        if (js) { files[VCAD_ZIP_JSON] = new TextEncoder().encode(js); r = decodeVcadEntries(files); }
      } else { const js = salvageJson(u8 ? text(u8) : input); if (js) r = decodeVcad(js); }
    } catch (e2) { if (e2 instanceof ZipLimitError) throw e2; r = null; }
    if (r?.obj?.format !== 'voltcad') throw err;
    const named = (l) => (Array.isArray(l) ? l.filter((x) => x && typeof x.name === 'string') : l);
    r.obj.blocks = named(r.obj.blocks); r.obj.layers = named(r.obj.layers);
    r.damage = { kind: 'vcad', truncated: true, kept: countOf(r.obj), missing: r.warnings.length };
    return r;
  }
}
const salvageAny = (s) => { try { JSON.parse(s); return s; } catch { return salvageJson(s); } };
const countOf = (o) => (Array.isArray(o?.entities) ? o.entities.length : 0);

/** Listelerdeki okunamayan öğeleri çıkar (model nesnesiyle birlikte kimlik eşlemesindeki karşılığı da) @returns {number} çıkarılan sayısı */
function dropBroken(o, { record, named, entity }) {
  let n = 0;
  const keep = (own, k, ok) => { const a = own?.[k]; if (Array.isArray(a) && !a.every(ok)) { own[k] = a.filter(ok); n += a.length - own[k].length; } };
  if (Array.isArray(o.entities) && Array.isArray(o.idMap) && o.idMap.length === o.entities.length) { const { entities } = o; if (!entities.every(entity)) o.idMap = o.idMap.filter((_, i) => entity(entities[i])); }
  keep(o, 'entities', entity);
  for (const k of ['layers', 'blocks']) keep(o, k, named);
  for (const k of ['layouts', 'ltypes', 'textStyles']) keep(o, k, record);
  for (const l of Array.isArray(o.layers) ? o.layers : []) if (l.color != null && typeof l.color !== 'string') { l.color = '#ffffff'; n++; } // renk metin değilse DENETLE ve DXF kaydı duruyordu
  for (const b of Array.isArray(o.blocks) ? o.blocks : []) keep(b, 'entities', entity);
  for (const [i, l] of (Array.isArray(o.layouts) ? o.layouts : []).entries()) { if (typeof l.name !== 'string') { l.name = 'Layout' + (i + 1); n++; } keep(l, 'entities', entity); keep(l, 'viewports', record); }
  for (const l of Array.isArray(o.layouts) ? o.layouts : []) { l.entities ??= []; l.viewports ??= []; } // yarım dosyada son paftanın pencere listesi yoktur: pafta sekmeleri kurulamıyordu
  keep(o, 'constraints', (c) => record(c?.a) && (!c.b || record(c.b)));
  keep(o, 'groups', named);
  return n;
}

/** Belge temizlenmeden önce yükleyicinin kullandığı dizileri ve kimlik eşlemesini denetle. */
export function readProject(buffer) {
  let input = buffer, chars = false;
  if (!isZip(buffer) && buffer.byteLength <= MAX_TEXT) { // dizgiye sığmayan JSON bayt olarak ayrıştırılır (src/bigjson.js)
    try { input = new TextDecoder('utf-8', { fatal: true }).decode(buffer); }
    catch { // VoltCAD hep UTF-8 yazar: tek bozuk bayt yüzünden bütün Türkçe harfler 1254 diye yanlış çözülmesin; elle ANSI kaydedilmiş dosya 1254
      chars = true; input = new TextDecoder('utf-8').decode(buffer);
      if (!/[\u0080-\uFFFC]/.test(input)) input = new TextDecoder('windows-1254').decode(buffer);
    }
  }
  const pack = decodeVcadSafe(input), o = pack.obj;
  if (o?.format !== 'voltcad') throw new Error(t('VoltCAD proje dosyası değil'));
  const record = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const named = (v) => record(v) && typeof v.name === 'string';
  const entity = (e) => record(e) && typeof e.type === 'string' && e.type.length > 0 && !(e.type in {});
  const list = (a, valid) => a == null || (Array.isArray(a) && a.every(valid));
  const space = (v) => named(v) && list(v.entities, entity);
  const had = countOf(o), broken = dropBroken(o, { record, named, entity }); // tek bozuk kayıt yüzünden bütün proje reddedilmez
  const bad = (had > 0 && !countOf(o)) || !list(o.layers, named) || !list(o.blocks, space) || !list(o.entities, entity)
    || !list(o.layouts, (l) => space(l) && list(l.viewports, record))
    || !list(o.ltypes, record) || !list(o.textStyles, record)
    || !list(o.constraints, (c) => record(c?.a) && (!c.b || record(c.b)))
    || !list(o.groups, (g) => named(g) && list(g.ids, Number.isSafeInteger))
    || !list(o.idMap, Number.isSafeInteger);
  if (bad) throw new Error(t('Proje yapısı bozuk. Nesne, katman ya da tanım listesi okunamadı.'));
  if (broken) { pack.damage ||= { kind: 'vcad', kept: countOf(o) }; pack.damage.broken = broken; }
  let hollow = 0; // koordinatı boş (null) nesne 0'da çizilirdi: bildirilir, DENETLE bulur
  for (const own of [o, ...(o.blocks || []), ...(o.layouts || [])]) for (const e of own.entities || []) if (repairLists(e)) hollow++;
  if (hollow) { pack.damage ||= { kind: 'vcad', kept: countOf(o) }; pack.damage.hollow = hollow; }
  checkDrawingLimits(o);
  // Sürüm denetimi ve göç de sekme değiştirilmeden yapılır. Eski sürüm bilgisi açılış iletisi için saklanır.
  const info = {};
  migrateVcad(o, info);
  pack.fromVer = info.from;
  const ids = new Set(o.idMap);
  // boş eşleme: blok yazma (WBLOCK) çıktısı; grup ve kısıt da yoksa eşlenecek bir şey yoktur
  if ((o.idMap?.length && (ids.size !== countOf(o) || ids.size !== o.idMap.length))
    || o.constraints?.some((c) => !ids.has(c.a.id) || (c.b && !ids.has(c.b.id)))
    || o.groups?.some((g) => g.ids?.some((id) => !ids.has(id)))) {
    pack.damage ||= { kind: 'vcad', kept: countOf(o) };
    pack.damage.mapping = true;
  }
  if (chars) { pack.damage ||= { kind: 'vcad', kept: countOf(o) }; pack.damage.chars = true; }
  return pack;
}
