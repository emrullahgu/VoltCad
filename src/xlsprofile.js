// VERITABLO XLSX / TSV / CSV profilleri ve gidiş-dönüş (round trip) — saf mantık, DOM yok.
// AutoCAD ATTOUT / ATTIN (sekmeli metin: HANDLE, BLOCKNAME, etiketler; eksik öznitelik "<>") ve EPLAN tarzı Excel
// içe aktarma fikrinden: dışa aktarılan sayfada bir eşleme sütunu (UID / HANDLE / pano+devre / katalog kimliği) bulunur;
// kullanıcı Excel'de düzenler; içe aktarma satırları bu sütunla bulur, yalnız DEĞİŞEN düzenlenebilir hücreleri bekleyen
// düzenleme olarak üretir (ızgarada önizlenir, "Uygula" ile tek geri alma adımı). Kod / biçim kopyalanmadı.
//
// Profil: {schema, id, name, source: 'attributes'|'entities'|'circuits'|'catalog', params: {}, columns: [anahtar]|null,
//          sheet: sayfa adı, header: 'xh'|'label'}
// Çalışma kitabı: veri sayfası + "_VoltCAD" üst veri sayfası (profil, kaynak, parametreler, tarih). Üst veri sayfası
// yoksa (ör. elle hazırlanmış tablo) profil kullanıcıdan seçilir ve başlıklar sütun anahtarı / XLSX başlığı / etiketle eşlenir.
import { writeXlsx, readWorkbook, parseCsv, toCsv } from './xlsx.js';
import { parseCell, formatCell, sameValue, parseTsv, toTsv } from './ui/grid.js';
import { csvUnguard } from './csvout.js';
import { XLSX_UNCACHED } from './catalog-import.js';
import { MISSING } from './datagrid.js';
import { decodeBytes } from './prices.js';
import { t, tn, tOut, tcOut, N_ } from './i18n.js';

export const PROFILE_SCHEMA = 'voltcad.xlsprofile/1';
export const META_SHEET = '_VoltCAD';
// Kaynak türü adları (Türkçe kaynak = anahtar); arayüzde t(), varsayılan XLSX sayfa adında tOut() ile çevrilir
const SOURCE_KIND_KEYS = { attributes: N_('Blok öznitelikleri'), entities: N_('Nesneler'), circuits: N_('Pano devreleri'), catalog: N_('Katalog kayıtları'), report: N_('Rapor sorgusu') };
export const SOURCE_KINDS = Object.fromEntries(Object.entries(SOURCE_KIND_KEYS).map(([k, v]) => [k, t(v)]));

/** Yerleşik profiller (jenerik; proje profilleri extData('datagrid').profiles içinde) */
export const BUILTIN_PROFILES = [
  { id: 'oznitelik', name: t('Blok öznitelikleri (ATTOUT/ATTIN benzeri)'), source: 'attributes', params: { block: '*' }, columns: null, sheet: 'Öznitelikler', header: 'xh' },
  { id: 'devreler', name: t('Pano devreleri'), source: 'circuits', params: {}, columns: null, sheet: 'Devreler', header: 'xh' },
  { id: 'katalog', name: t('Katalog kayıtları (proje / kullanıcı)'), source: 'catalog', params: {}, columns: null, sheet: 'Katalog', header: 'xh' },
  { id: 'yazilar', name: t('Yazılar (TEXT)'), source: 'entities', params: { type: 'TEXT' }, columns: null, sheet: 'Yazılar', header: 'xh' },
  { id: 'bloklar', name: t('Blok referansları (INSERT)'), source: 'entities', params: { type: 'INSERT' }, columns: null, sheet: 'Bloklar', header: 'xh' },
].map((p) => ({ schema: PROFILE_SCHEMA, ...p, builtin: true }));

const fold = (s) => String(s ?? '').trim().toLocaleUpperCase('tr-TR').replace(/\s+/g, ' ');
const isObj = (o) => o != null && typeof o === 'object' && !Array.isArray(o);

/** Profili doğrular / tamamlar; geçersizse Error */
export function normalizeProfile(o) {
  if (!isObj(o)) throw new Error(t('Profil bir nesne olmalı'));
  const id = String(o.id ?? '').trim();
  if (!/^[A-Za-z0-9ÇĞİÖŞÜçğıöşü._-]{1,64}$/.test(id)) throw new Error(t('Profil kimliği geçersiz: "{id}"', { id }));
  if (!SOURCE_KINDS[o.source]) throw new Error(t('Profil kaynağı geçersiz: {source} ({allowed})', { source: o.source, allowed: Object.keys(SOURCE_KINDS).join(', ') }));
  const columns = o.columns == null ? null : Array.isArray(o.columns) ? o.columns.map(String) : null;
  return {
    schema: PROFILE_SCHEMA, id, name: String(o.name || id).slice(0, 120), source: o.source,
    params: isObj(o.params) ? structuredClone(o.params) : {}, columns,
    sheet: String(o.sheet || tOut(SOURCE_KIND_KEYS[o.source])).slice(0, 31), header: o.header === 'label' ? 'label' : 'xh',
  };
}

const headerOf = (col, mode) => String((mode === 'label' ? col.label : col.xh) || col.label || col.key);

/** Profilde dışa aktarılacak sütunlar: seçilenler + eşleme sütunları (her zaman, başta) */
export function profileColumns(source, profile) {
  const want = profile?.columns;
  const matchKeys = new Set((source.match || []).flat());
  let cols = source.columns.filter((c) => !want || want.includes(c.key) || matchKeys.has(c.key));
  // eşleme sütunları başa
  cols = [...cols.filter((c) => matchKeys.has(c.key)), ...cols.filter((c) => !matchKeys.has(c.key))];
  return cols;
}

/** Hücre değeri → XLSX değeri (sayı sayı, mantıksal mantıksal, seçenek: enumValue ise değer, yoksa etiket) */
function cellOut(col, v, enumValue = false) {
  if (v == null) return '';
  if (typeof v === 'number') return Number.isFinite(v) ? v : '';
  if (typeof v === 'boolean') return v;
  if (enumValue && col?.type === 'enum') return typeof v === 'object' ? '' : String(v); // etiket arayüz dilindedir; dosya başka dilde de içe aktarılabilsin
  return formatCell(col, v, { decimalComma: false });
}

/**
 * Kaynağı profil sayfasına çevirir.
 * @param {object} source  datagrid.js kaynağı
 * @param {object} profile
 * @param {{value?: (row, col) => any, formula?: (row, col, cols) => ({f, v}|null)}} opt value: hücre değeri (varsayılan
 *   col.get / row[key]; ızgaranın bekleyen düzenlemeleri dahil edilmek istenirse GridModel değeri verilir); formula: XLSX
 *   formülü (src/formula/gridlayer.js xlsxFormula) — yalnız XLSX'te formül olarak yazılır, TXT / CSV değer alır
 * @returns {{name, rows: any[][], header: number, widths: number[]}}
 */
export function exportSheet(source, profile, opt = {}) {
  const cols = profileColumns(source, profile);
  const val = opt.value || ((row, col) => { try { return typeof col.get === 'function' ? col.get(row) : row[col.key]; } catch { return null; } });
  const rows = [cols.map((c) => headerOf(c, profile?.header))];
  for (const r of source.rows) rows.push(cols.map((c) => { const v = cellOut(c, val(r, c), !!source.editable); const f = opt.formula?.(r, c, cols); return f ? { f: f.f, v: f.v ?? v } : v; }));
  return { name: profile?.sheet || 'Veri', rows, header: 1, widths: cols.map((c) => Math.max(8, Math.min(60, Math.round((c.width || 100) / 7)))), freeze: true, autoFilter: true };
}

/** Üst veri sayfası satırları */
export function metaRows(profile, source, meta = {}) {
  return [
    [tcOut('alan/değer tablosu', 'Alan'), tOut('Değer')],
    ['Biçim', PROFILE_SCHEMA],
    ['Profil', profile.id],
    ['Profil adı', profile.name],
    ['Kaynak', profile.source],
    ['Parametreler', JSON.stringify(source?.params ?? profile.params ?? {})],
    ['Satır sayısı', source?.rows?.length ?? 0],
    ['Eşleme', (source?.match || []).map((m) => m.join('+')).join(' | ')],
    ['Tarih', (meta.date instanceof Date ? meta.date : new Date()).toISOString()],
    ['Not', tOut('Bu sayfa içe aktarma için gereklidir. Eşleme sütunlarını ve başlıkları değiştirmeyin; "<>" eksik özniteliktir ve yok sayılır.')],
  ];
}
/** Üst veri sayfası → {profile, source, params} (yoksa null) */
export function readMeta(sheets) {
  const s = (sheets || []).find((x) => fold(x.name) === fold(META_SHEET));
  if (!s) return null;
  const kv = new Map(s.rows.slice(1).map((r) => [fold(r[0]), r[1]]));
  let params = {};
  try { params = JSON.parse(String(kv.get('PARAMETRELER') ?? '{}')) || {}; } catch { params = {}; }
  return { schema: String(kv.get('BİÇİM') ?? ''), profile: String(kv.get('PROFİL') ?? ''), source: String(kv.get('KAYNAK') ?? ''), params };
}

/** XLSX baytları (veri sayfası + üst veri) */
export function exportWorkbook(source, profile, opt = {}) {
  const sh = exportSheet(source, profile, opt);
  return writeXlsx([sh, { name: META_SHEET, rows: metaRows(profile, source, opt), widths: [16, 80] }], { title: profile.name, ...(opt.meta || {}) });
}
/** Formül hücresinin metin dışa aktarmadaki değeri */
const flat = (v) => (v != null && typeof v === 'object' ? v.error ?? '' : typeof v === 'boolean' ? (v ? tOut('evet') : tOut('hayır')) : v);
/** Sekmeli metin (ATTOUT .txt benzeri; Excel doğrudan açar) */
export function exportTsv(source, profile, opt = {}) {
  const sh = exportSheet(source, profile, opt);
  return toTsv(sh.rows.map((r) => r.map((v) => (typeof v === 'boolean' ? (v ? tOut('evet') : tOut('hayır')) : v != null && typeof v === 'object' && 'f' in v ? flat(v.v) : v))));
}
/** CSV (Excel Türkçe: ';' ve ondalık virgül, BOM) */
export function exportCsv(source, profile, opt = {}) {
  return toCsv(exportSheet(source, profile, opt).rows.map((r) => r.map((v) => (typeof v === 'boolean' ? (v ? tOut('evet') : tOut('hayır')) : v != null && typeof v === 'object' && 'f' in v ? flat(v.v) : v))));
}

/**
 * Dosya → çalışma kitabı sayfaları. XLSX (tüm sayfalar), .txt / .tsv (sekmeli), .csv (ayraç kendiliğinden).
 * @returns {{sheets: {name, rows}[]}}
 */
export function readTable(name, data) {
  const ext = String(name || '').split('.').pop().toLowerCase();
  if (ext === 'xlsx' || ext === 'xlsm') return readWorkbook(data instanceof Uint8Array ? data : new Uint8Array(data), { errorText: true }); // hata hücresi boş okunursa çizimdeki değer silinirdi
  const text = typeof data === 'string' ? data : decodeBytes(data instanceof Uint8Array ? data : new Uint8Array(data)); // UTF-8 / UTF-16 BOM; UTF-8 geçersizse Windows-1254 (Excel "Metin (Sekmeyle ayrılmış)" / "CSV" kaydı ANSI kod sayfasıdır)
  const base = String(name || 'Tablo').replace(/\.[^.]+$/, '');
  const rows = ext === 'csv' ? parseCsv(text) : (ext === 'txt' || ext === 'tsv' || text.includes('\t')) ? parseTsv(text) : parseCsv(text);
  return { sheets: [{ name: base, rows }] };
}

/** Veri sayfasını seçer: profil sayfa adı, yoksa üst veri olmayan ilk sayfa */
export function pickSheet(sheets, profile) {
  const list = (sheets || []).filter((s) => fold(s.name) !== fold(META_SHEET));
  return list.find((s) => profile?.sheet && fold(s.name) === fold(profile.sheet)) || list[0] || null;
}

/**
 * Başlık satırı → sütun eşlemesi. Sırayla: sütun anahtarı, XLSX başlığı (xh), etiket, "etiket [birim]".
 * @returns {{map: (col|null)[], unknown: string[]}}
 */
export function mapHeaders(source, header) {
  const used = new Set();
  const tries = [(c) => c.key, (c) => c.xh, (c) => c.label, (c) => (c.unit ? `${c.label} [${c.unit}]` : null)];
  const map = (header || []).map((h) => {
    const H = fold(/\[(qp:[^\]]+)\]\s*$/.exec(String(h ?? ''))?.[1] ?? h); // "Radius [qp:r]": ayraçtaki sabit anahtar
    if (!H) return null;
    for (const tr of tries) {
      const col = source.columns.find((c) => !used.has(c.key) && tr(c) != null && fold(tr(c)) === H);
      if (col) { used.add(col.key); return col; }
    }
    return null;
  });
  const unknown = (header || []).filter((h, i) => fold(h) && !map[i]).map(String);
  return { map, unknown };
}

/** Excel hata değeri (formül sonucu); veri değildir. İngilizce adlar XLSX'te, Türkçe adlar yapıştırılan metinde */
const XL_ERROR = /^#(?:DIV\/0!|N\/A|NAME\?|NULL!|NUM!|REF!|VALUE!|SPILL!|CALC!|SAYI\/0!|YOK|AD\?|BOŞ!|SAYI!|BAŞV!|DEĞER!)$/;
const cellStr = (v) => (v == null ? '' : typeof v === 'number' ? String(v) : String(v));

/**
 * İçe aktarma: tablo satırlarını kaynakla karşılaştırır, değişen düzenlenebilir hücreleri döndürür (belge değişmez).
 * @param {object} source  datagrid.js kaynağı (güncel belge durumu)
 * @param {any[][]} rows   başlık satırı + veri satırları
 * @returns {{edits: {key, colKey, value, row: number}[], errors: {row, col, message}[], unknownKeys: {row, key}[],
 *            unknownColumns: string[], readOnlyChanged: number, matched: number, missingMatch: boolean, duplicates: number,
 *            columns: string[]}}
 */
export function diffTable(source, rows) {
  const out = { edits: [], errors: [], unknownKeys: [], unknownColumns: [], readOnlyChanged: 0, matched: 0, missingMatch: false, duplicates: 0, columns: [] };
  if (!source?.editable) { out.errors.push({ row: 0, col: null, message: t('Bu kaynak salt okunurdur (içe aktarılamaz)') }); return out; }
  const [head, ...body] = rows || [];
  if (!head?.length) { out.errors.push({ row: 0, col: null, message: t('Başlık satırı yok') }); return out; }
  const { map, unknown } = mapHeaders(source, head);
  out.unknownColumns = unknown;
  out.columns = map.filter(Boolean).map((c) => c.key);
  // kullanılabilir ilk eşleme seçeneği
  const present = new Set(out.columns);
  const alts = (source.match || []).filter((m) => m.every((k) => present.has(k)));
  if (!alts.length) {
    out.missingMatch = true;
    out.errors.push({ row: 1, col: null, message: t('Eşleme sütunu yok: {columns}', { columns: (source.match || []).map((m) => m.map((k) => source.columns.find((c) => c.key === k)?.xh || k).join(' + ')).join(t(' ya da ')) }) });
    return out;
  }
  const colIdx = new Map(map.map((c, i) => [c?.key, i]).filter(([k]) => k));
  const val = (row, col) => { try { return typeof col.get === 'function' ? col.get(row) : row[col.key]; } catch { return null; } };
  const colOf = new Map(source.columns.map((c) => [c.key, c]));
  const keyText = (row, keys) => keys.map((k) => fold(cellStr(val(row, colOf.get(k))))).join('\u0001');
  const indexes = alts.map((keys) => { const m = new Map(); for (const r of source.rows) { const kt = keyText(r, keys); if (kt.replace(/\u0001/g, '')) { if (m.has(kt)) m.set(kt, null); else m.set(kt, r); } } return m; });
  const done = new Set();
  // tabloda bu çizimden bir UID varsa eşleşmeyen UID başka / silinmiş nesnedir; hiç yoksa çizim yeniden açılmış olabilir (UID saklamayan dosya): tutamaca bakılır
  const uidAt = alts.findIndex((m) => m.length === 1 && m[0] === 'uid'), uidText = (cells) => fold(csvUnguard(cellStr(cells?.[colIdx.get('uid')])));
  const uidsKnown = uidAt >= 0 && body.some((cells) => indexes[uidAt].has(uidText(cells)));
  const identity = source.columns.filter((c) => c.differs && colIdx.has(c.key));
  body.forEach((cells, bi) => {
    const rn = bi + 2; // tablo satır numarası (1: başlık)
    if (!cells || !cells.some((c) => cellStr(c).trim() !== '')) return;
    let row = null, keyShown = '';
    for (let a = 0; a < alts.length && !row; a++) {
      const kt = alts[a].map((k) => fold(cellStr(cells[colIdx.get(k)]))).join('\u0001');
      if (!kt.replace(/\u0001/g, '')) continue;
      keyShown = keyShown || alts[a].map((k) => cellStr(cells[colIdx.get(k)])).join(' / ');
      let hit = indexes[a].get(kt);
      if (hit === undefined) hit = indexes[a].get(alts[a].map((k) => fold(csvUnguard(cellStr(cells[colIdx.get(k)])))).join('\u0001'));
      if (hit === null) { out.errors.push({ row: rn, col: null, message: t('Eşleme değeri belgede birden çok satıra uyuyor: {key}', { key: keyShown }) }); return; }
      if (hit) row = hit;
      else if (a === uidAt && uidsKnown) break;
      const clash = hit && a !== uidAt ? identity.find((c) => { const v = csvUnguard(cellStr(cells[colIdx.get(c.key)])).trim(); return v && c.differs(v, hit); }) : null;
      if (clash) { out.errors.push({ row: rn, col: clash.key, message: t('{key}: çizimdeki nesne "{now}", tabloda "{v}" yazıyor; satır alınmadı', { key: keyShown, now: val(hit, clash), v: cellStr(cells[colIdx.get(clash.key)]) }) }); return; }
    }
    if (!row) { out.unknownKeys.push({ row: rn, key: keyShown || t('(boş)') }); return; }
    if (done.has(row.key)) { out.duplicates++; out.errors.push({ row: rn, col: null, message: t('Aynı satır tabloda yineleniyor: {key} (ilk geçen kullanıldı)', { key: keyShown }) }); return; }
    done.add(row.key);
    out.matched++;
    map.forEach((col, i) => {
      if (!col) return;
      const raw = cells[i];
      if (raw === undefined) return; // kısa satır: hücre yok
      if (raw === MISSING) return;
      const cur = val(row, col);
      // CSV'miz Excel'de açılıp XLSX olarak kaydedildiyse koruma öneki (') hücrede metin olarak durur: çizime yazılmaz
      const text = String(cur ?? '')[0] === "'" ? raw : csvUnguard(raw);
      const ro = typeof col.readOnly === 'function' ? (() => { try { return !!col.readOnly(row); } catch { return true; } })() : !!col.readOnly;
      // boş hücre + belgede de boş görünen değer (ör. eşit olmayan X/Y ölçeğinde NaN "Ölçek"): değişiklik yok, hata değil
      if (cellStr(text).trim() === '' && formatCell(col, cur, { decimalComma: false }) === '') return;
      // hata hücresi veri değildir: çizimdeki değerin üzerine ne boş ne "#BAŞV!" yazılır
      if (!ro && XL_ERROR.test(cellStr(text).trim()) && cellStr(text).trim() !== cellStr(cur).trim()) { out.errors.push({ row: rn, col: col.key, message: t('Hücrede Excel hatası var ({v}): değer alınmadı, çizimdeki değer korundu', { v: cellStr(text).trim() }) }); return; }
      if (!ro && cellStr(text) === XLSX_UNCACHED) { out.errors.push({ row: rn, col: col.key, message: t('Formülün kayıtlı sonucu yok: dosyayı Excel\'de açıp kaydedin. Değer alınmadı, çizimdeki değer korundu') }); return; }
      const p = parseCell(col, text, row);
      if (ro) {
        const shown = formatCell(col, cur, { decimalComma: false });
        if (cellStr(text) !== shown && !(p.ok && sameValue(p.value, cur))) {
          if (col.readOnly !== true && source.locked?.(row)) out.errors.push({ row: rn, col: col.key, message: t('nesne kilitli katmanda: {layer}', { layer: row.e.layer ?? '0' }) });
          else out.readOnlyChanged++;
        }
        return;
      }
      if (!p.ok) { out.errors.push({ row: rn, col: col.key, message: p.error }); return; }
      if (sameValue(p.value, cur)) return;
      out.edits.push({ key: row.key, colKey: col.key, value: p.value, row: rn });
    });
  });
  return out;
}

/** İçe aktarma özeti metni */
export function diffSummary(d) {
  const p = [tn('{n} satır eşleşti', d.matched), tn('{n} hücre değişecek', d.edits.length)];
  if (d.unknownKeys.length) p.push(tn('{n} satır belgede yok', d.unknownKeys.length));
  if (d.unknownColumns.length) p.push(t('tanınmayan sütun: {columns}', { columns: d.unknownColumns.slice(0, 5).join(', ') + (d.unknownColumns.length > 5 ? '…' : '') }));
  if (d.readOnlyChanged) p.push(tn('{n} salt okunur hücre farkı yok sayıldı', d.readOnlyChanged));
  if (d.errors.length) p.push(tn('{n} hata', d.errors.length));
  return p.join(' · ');
}
