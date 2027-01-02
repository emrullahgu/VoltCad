// SEMAURET — devre / motor listesinden çok hatlı şema sayfası üretimi (E20) — saf mantık, DOM yok.
// Arayüz: src/ext/schemgen.js (SEMAURET / SCHEMGEN, SEMAKILIT) · Yerleşik makrolar: src/schemgen-macros.js
// Belge: docs/features/schemgen.md · Makro biçimi: docs/formats/vmac.md (src/macros.js)
//
// Akış (SIMARIS/EPLAN araştırması §5.3 E20 "cetvel → makro → sayfa"; Dalga 3 planı §2.3 "schemgen"):
//   1. Devre listesi (pano projesi devreleri ya da çağıranın verdiği liste) normalize edilir: anahtar (pano/no), yük türü,
//      güç (kW), anma akımı, kablo, sürücü isteği (vfd), elle seçilmiş yol verme türü.
//   2. Kural tablosu (ilk eşleşen kazanır): yük türü + güç aralığı (+ sürücü isteği) → yol verme türü (dol / yd / vfd /
//      feeder) ve isteğe bağlı makro adı. Makro adı kütüphanede (proje / kullanıcı / jenerik .vmac) aranır; yoksa yerleşik
//      SEMAURET makrosu kullanılır.
//   3. Sayfa ızgarasına yerleştirme: sayfa = A3 pafta, 8 sütun; her makro genişliğine göre 1–3 sütun kaplar ve sütunlar
//      soldan sağa doldurulur (sıra korunur; sığmayan makro yeni sayfaya geçer; pano değişince yeni sayfa — isteğe bağlı).
//      Baralar (L1 L2 L3 N PE) sayfa boyunca yatay tellerdir; makronun baraya inen telleri T bağlantısıyla bağlanır.
//   4. Kesinti noktaları: zincirin ilk sayfasında baralar potansiyel tanım noktasıyla (POT) başlar; her sayfa geçişinde
//      sayfanın sağ kenarında ve sonraki sayfanın sol kenarında aynı adlı kesinti noktaları (KESINTI) eşli olarak çizilir
//      (IEC 61082-1'deki "devam / kesinti" gösterimi fikri; ad = potansiyel adı).
//   5. DT ataması: makronun yer tutucuları ({=-Q?}) projede boş olan ilk numarayı alır (src/macros.js assignDesignations);
//      yeniden üretimde aynı devre aynı makroyla üretiliyorsa önceki DT'leri korunur.
//   6. Çapraz referans (src/crossref.js planCrossref) aynı işlemde yenilenir: kontak görüntüleri, CREF metinleri, kesinti
//      noktası başvuruları. Bütün değişiklikler (paftalar, sayfa kayıtları, öteki alanlardaki CREF güncellemeleri) TEK geri
//      alma adımıdır (src/multicommit.js commitAcross).
//   7. Kilitli sayfa: yeniden üretimde elle değiştirilmiş (içerik özeti farklı) ya da açıkça kilitlenmiş (SEMAKILIT)
//      sayfa olduğu gibi korunur; üzerindeki devreler yeniden üretilmez, DT'leri dolu sayılır.
// Kalıcılık: model belgesinde doc.vcSchemgen {v, settings, pages: [{pid, name, pageNo, group, hash, locked, circuits}]}
// (.vcad docExt.schemgen); paftada L._vcSchem = pid; üretilen nesnelerde _sg = "pid" (sayfa donatısı) ya da "pid:devre"
// (makro nesneleri), kilitli sayfanın antet çerçevesinde "pid!" — DXF'te VOLTCAD XDATA "schemgen" alanı (src/ext/schemgen.js).
import { newItemId } from './itemid.js';
import { kindOf } from './panel.js';
import { lineLabel } from './cabletext.js';
import { getTag } from './devtag.js';
import { setAttr, ATTR_PLACE, CREF_TAG, INT_TAG } from './devices.js';
import { textWidth } from './geometry.js';
import { inherit, formatRefdes, natural } from './refdes.js';
import { ensureData, setSheet, sheetMeta, sheetStructure, gridEntities, renameSheet } from './projstruct.js';
import { collectPlaceholders, assignDesignations, instantiate, addBlocks, takenDesignations, resolveValues, normalizeMacro } from './macros.js';
import { planCrossref } from './crossref.js';
import { commitAcross } from './multicommit.js';
import { POT_BLOCK } from './schemnet.js';
import { ensureSymbolBlock, SYMBOLS } from './symbols.js';
import { newUid, validUid } from './uid.js';
import { builtinMacros, feederMacro, BUS, BUS_NAMES, POLES } from './schemgen-macros.js';
import { t, tn, tOut, fmtNum, fmtNumOut } from './i18n.js';
import { leadNum } from './leadnum.js';
import { copyName, findLayout } from './layout/names.js';
import { carryWireNumbers } from './wirecarry.js';

export const SG_VERSION = 1;
/** Sayfa düzeni (A3 yatay, mm): ızgara dikdörtgeni, antet şeridi, bara yüksekliği, sütun payları */
export const PAGE = Object.freeze({
  W: 420, H: 297, rect: Object.freeze([10, 30, 410, 287]), title: Object.freeze([10, 10, 410, 30]), cols: 8, rows: 6, band: 4,
  busY: 274, busInset: 6, pad: 4, slack: 10, symbol: 10,
});
export const ANTET_LAYER = 'VC-SEMA-ANTET';
export const WIRE_LAYER = 'E-KUMANDA';
/** Yol verme türleri */
export const STARTS = Object.freeze({ dol: t('Doğrudan (DOL)'), yd: t('Yıldız / üçgen'), vfd: t('Frekans çevirici'), feeder: t('Besleme / genel'), skip: t('Üretilmesin') });
/** Yük türleri (pano projesi devre türleri + motor alt türleri) */
export const LOADS = Object.freeze({ motor: t('Motor'), pompa: t('Pompa'), fan: t('Fan'), aydinlatma: t('Aydınlatma'), priz: t('Priz'), diger: t('Diğer güç / ısıtma'), besleme: t('Besleme (tali pano)') });
const MOTOR_LOADS = ['motor', 'pompa', 'fan'];

/**
 * Varsayılan kural tablosu (ilk eşleşen kazanır). Eşikler PROJE KABULÜDÜR, standart değeri değildir: doğrudan yol verme
 * kalkış akımı (≈ 6–8 × In) şebekeye / dağıtım şirketinin bağlantı koşullarına göre sınırlanır; yıldız / üçgen bunu yaklaşık
 * üçte birine indirir (IEC 60947-4-1 yol verici türleri). Büyük motorlarda ve hız ayarı istenen devrelerde frekans
 * dönüştürücü (IEC 61800 ailesi). Değerleri projenize göre değiştirin.
 *   when: {load?: [tür…], pMin?: kW (hariç: P > pMin), pMax?: kW (dahil: P ≤ pMax), vfd?: boolean}
 */
export const DEFAULT_RULES = Object.freeze([
  { id: 'surucu', label: t('Sürücü istenen motor'), when: { load: MOTOR_LOADS, vfd: true }, start: 'vfd' },
  { id: 'dol', label: t('Küçük motor (≤ 4 kW)'), when: { load: MOTOR_LOADS, pMax: 4 }, start: 'dol' },
  { id: 'yd', label: t('Orta motor (4–45 kW)'), when: { load: MOTOR_LOADS, pMin: 4, pMax: 45 }, start: 'yd' },
  { id: 'buyuk', label: t('Büyük motor (> 45 kW)'), when: { load: MOTOR_LOADS, pMin: 45 }, start: 'vfd' },
  { id: 'genel', label: t('Öteki devreler'), when: {}, start: 'feeder' },
]);

const str = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const numOrNull = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : leadNum(v, { start: true }); return Number.isFinite(n) ? n : null; };
const lc = (s) => String(s ?? '').trim().toLocaleLowerCase('tr');
const clone = (o) => (o === undefined ? undefined : structuredClone(o));
const localNewId = newItemId;

// ---------------------------------------------------------------- ayarlar ve durum

/** Ayarlar: {prefix, startPage, byPanel, feeders, desc, fn, loc, rules, overrides?: {devre: {start?, vfd?, macro?}}} */
export function normalizeSettings(o = {}) {
  const s = { prefix: 'SEMA-', startPage: 1, byPanel: true, feeders: true, desc: tOut('Güç ve kumanda devreleri'), fn: '', loc: '', rules: null };
  if (!o || typeof o !== 'object') return s;
  if (typeof o.prefix === 'string') s.prefix = o.prefix.replace(/[<>/\\":;?*|=`]/g, '').slice(0, 20);
  if (Number.isFinite(+o.startPage) && +o.startPage >= 1) s.startPage = Math.min(9999, Math.floor(+o.startPage));
  for (const k of ['byPanel', 'feeders']) if (typeof o[k] === 'boolean') s[k] = o[k];
  if (typeof o.desc === 'string') s.desc = str(o.desc, 200);
  if (typeof o.fn === 'string' && /^(=[A-Za-z0-9.]{1,30})?$/.test(o.fn.trim())) s.fn = o.fn.trim();
  if (typeof o.loc === 'string' && /^(\+[A-Za-z0-9.]{1,30})?$/.test(o.loc.trim())) s.loc = o.loc.trim();
  if (Array.isArray(o.rules)) { const r = normalizeRules(o.rules); if (r.length) s.rules = r; }
  if (o.overrides && typeof o.overrides === 'object') {
    for (const [k, v] of Object.entries(o.overrides).slice(0, 5000)) {
      if (!k || k.length > 120 || !v || typeof v !== 'object') continue;
      const ov = {};
      if (STARTS[v.start]) ov.start = v.start;
      if (typeof v.vfd === 'boolean') ov.vfd = v.vfd;
      if (typeof v.macro === 'string' && v.macro.trim()) ov.macro = str(v.macro, 80);
      if (Object.keys(ov).length) (s.overrides ||= {})[k] = ov;
    }
  }
  return s;
}
/** Kural tablosunu doğrular (bozuk kurallar atılır) */
export function normalizeRules(rules) {
  const out = [];
  for (const r of Array.isArray(rules) ? rules.slice(0, 100) : []) {
    if (!r || typeof r !== 'object') continue;
    const start = STARTS[r.start] && r.start !== 'skip' ? r.start : (r.start === 'skip' ? 'skip' : '');
    const macro = str(r.macro, 80);
    if (!start && !macro) continue;
    const w = r.when && typeof r.when === 'object' ? r.when : {};
    const when = {};
    if (Array.isArray(w.load) && w.load.length) when.load = w.load.map((x) => lc(x)).filter(Boolean).slice(0, 20);
    else if (typeof w.load === 'string' && w.load.trim()) when.load = [lc(w.load)];
    for (const k of ['pMin', 'pMax']) { const n = numOrNull(w[k]); if (n != null) when[k] = n; }
    if (typeof w.vfd === 'boolean') when.vfd = w.vfd;
    out.push({ id: str(r.id, 40) || `k${out.length + 1}`, label: str(r.label, 80), when, start: start || '', macro, variant: str(r.variant, 8), valueSet: str(r.valueSet, 32) });
  }
  return out;
}
/** Sayfada çizilen devre değerleri (kayıt: circuits[].v; cetvel sonradan değişince karşılaştırılır — src/cabinet/schemdev.js) */
export const DRAWN = ['BASLIK', 'P', 'IN', 'KABLO', 'KUTUP', 'PANO'];
/** Çıktı dilinden bağımsız karşılaştırma değerleri; KUTUP: faz ve kaçak akım düzeni (yerleşik besleme makrosu); PANO: başlıkta yazan pano adı */
export const drawnValues = (c) => ({ BASLIK: str([c.no, c.name].filter(Boolean).join(' ')), P: String(c.pKw ?? ''), IN: String(c.inA || ''), KABLO: c.cable || '', KUTUP: [c.phase || '3F', c.rcbo ? 'RCBO' : c.rcd ? 'KAK' : ''].filter(Boolean).join(' '), PANO: str(c.panel, 60) });
function drawnRecord(c, it) {
  const src = JSON.stringify(it.macro), all = drawnValues(c);
  return Object.fromEntries(DRAWN.filter((k) => (k === 'KUTUP' ? it.source === 'builtin' && it.start === 'feeder' : src.includes(`{$${k === 'PANO' ? 'BASLIK' : k}}`))).map((k) => [k, all[k]]));
}
/** Kalıcı durum (doc.vcSchemgen) doğrulama */
export function normalizeState(o) {
  const st = { v: SG_VERSION, settings: normalizeSettings(o?.settings), pages: [] };
  for (const p of Array.isArray(o?.pages) ? o.pages.slice(0, 2000) : []) {
    if (!p || typeof p !== 'object' || !validPid(p.pid)) continue;
    const circuits = [];
    for (const c of Array.isArray(p.circuits) ? p.circuits.slice(0, 200) : []) {
      if (!c || typeof c.key !== 'string' || !c.key) continue;
      const dts = {};
      if (c.dts && typeof c.dts === 'object') for (const [k, v] of Object.entries(c.dts)) if (/^\{=-[A-Z]{1,3}\?(:[A-Za-z0-9_]{1,12})?\}$/.test(k) && typeof v === 'string') dts[k] = v.slice(0, 40);
      circuits.push({ key: c.key.slice(0, 120), macro: str(c.macro, 80), start: STARTS[c.start] ? c.start : '', dts, ...(c.v && typeof c.v === 'object' ? { v: Object.fromEntries(DRAWN.filter((k) => c.v[k] != null).map((k) => [k, str(c.v[k], 200)])) } : {}), instance: str(c.instance, 40), col: Math.max(1, Math.round(+c.col || 1)), span: Math.max(1, Math.round(+c.span || 1)) });
    }
    st.pages.push({ pid: p.pid, name: str(p.name, 255), pageNo: str(p.pageNo, 16), group: str(p.group, 80), hash: typeof p.hash === 'string' ? p.hash.slice(0, 32) : '', locked: p.locked === true, circuits });
  }
  return st;
}
const validPid = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(s);
/** Nesne işareti (_sg): "pid", "pid!" (kilitli antet), "pid:devre" */
export function parseMarker(v) {
  const m = /^([A-Za-z0-9_-]{1,24})(?:(!)|:(.{1,120}))?$/.exec(typeof v === 'string' ? v : '');
  return m ? { pid: m[1], locked: !!m[2], key: m[3] ?? '' } : null;
}
export const validMarker = (v) => !!parseMarker(v);

// ---------------------------------------------------------------- devre listesi

/**
 * Devre kaydı: {key, panel, no, name, load, pKw, inA, cable, vfd, start, macro}
 * start: '' (kural tablosu) | dol | yd | vfd | feeder | skip · macro: kural tablosunu aşan makro adı
 */
export function normalizeCircuit(c) {
  if (!c || typeof c !== 'object') return null;
  const panel = str(c.panel, 60), no = str(c.no, 20), name = str(c.name ?? c.desc, 120);
  const key = str(c.key, 120) || [panel, no || name].filter(Boolean).join('/');
  if (!key) return null;
  let load = lc(c.load ?? c.kind);
  if (!LOADS[load]) load = load ? (MOTOR_LOADS.some((m) => load.includes(m)) ? 'motor' : 'diger') : 'diger';
  return {
    key, panel, no, name, load, pKw: numOrNull(c.pKw ?? c.P), inA: numOrNull(c.inA ?? c.In), cable: str(c.cable, 60),
    phase: ['L1', 'L2', 'L3'].includes(c.phase) ? c.phase : '', rcd: c.rcd === true, rcbo: c.rcd === true && c.rcbo === true,
    vfd: c.vfd === true || /^(1|evet|e|true|yes)$/i.test(String(c.vfd ?? '')), start: STARTS[c.start] ? c.start : '', macro: str(c.macro, 80),
  };
}
/**
 * Pano projesinden devre listesi (src/panel.js: list[] = panolar; devre {no, desc, kind, P, In, cable}).
 * @param {object[]} panels
 * @param {{only?: string[], overrides?: Object<string, {start?, macro?, vfd?}>}} opt  only: yalnız bu panolar
 */
export function circuitsFromPanels(panels, opt = {}) {
  const out = [];
  const only = opt.only ? new Set(opt.only) : null;
  for (const pn of Array.isArray(panels) ? panels : []) {
    if (!pn || (only && !only.has(pn.name))) continue;
    for (const [i, c] of (Array.isArray(pn.circuits) ? pn.circuits : []).entries()) {
      if (!c || c.virtual) continue;
      const key = `${pn.name}/${c.no || c.desc || i + 1}`;
      const ov = opt.overrides?.[key] || {};
      const n = normalizeCircuit({ key, panel: pn.name, no: c.no, name: c.desc, load: ov.load || kindOf(c), P: c.P, In: c.In, cable: lineLabel(c), phase: c.phase, rcd: !!c.rcd, rcbo: !!c.rcd && !!c.catalogId && c.rcdCatalogId === c.catalogId, vfd: ov.vfd ?? c.vfd, start: ov.start ?? c.start, macro: ov.macro ?? '' });
      if (n) out.push(n);
    }
  }
  return out;
}

/** Devreye uyan ilk kural (yoksa null) */
export function matchRule(c, rules = DEFAULT_RULES) {
  for (const r of rules) {
    const w = r.when || {};
    if (w.load && !w.load.includes(c.load)) continue;
    if (w.vfd != null && !!c.vfd !== w.vfd) continue;
    if (w.pMin != null && !(c.pKw != null && c.pKw > w.pMin)) continue;
    if (w.pMax != null && !(c.pKw != null && c.pKw <= w.pMax)) continue;
    return r;
  }
  return null;
}

/**
 * Devrenin makrosu: elle seçilen yol verme / makro → kural → kütüphane (ad) → yerleşik makro.
 * @param {object[]} library  normalize edilmiş makrolar (proje / kullanıcı / jenerik)
 * @returns {{start, macro, rule, source: 'library'|'builtin', warning?}|null}
 */
export function resolveMacro(c, rules = DEFAULT_RULES, library = [], builtins = builtinMacros()) {
  const rule = c.start || c.macro ? { id: 'elle', label: t('Elle seçim'), start: c.start, macro: c.macro } : matchRule(c, rules);
  if (!rule) return null;
  const start = rule.start || '';
  if (start === 'skip') return { start, macro: null, rule, source: '' };
  if (rule.macro) {
    const want = lc(rule.macro);
    const m = (library || []).find((x) => lc(x?.name) === want) || Object.values(builtins).find((x) => lc(x.name) === want);
    if (m) return { start: start || m.sg?.start || '', macro: m, rule, source: (library || []).includes(m) ? 'library' : 'builtin' };
    if (!builtins[start]) return { start, macro: null, rule, source: '', warning: t('"{macro}" makrosu kütüphanede yok', { macro: rule.macro }) };
    return { start, macro: builtins[start], rule, source: 'builtin', warning: t('"{macro}" makrosu kütüphanede yok — yerleşik makro kullanıldı', { macro: rule.macro }) };
  }
  if (start === 'feeder' && builtins.feeder?.sg) { const fm = feederMacro(c); if (fm) return { start, macro: fm, rule, source: 'builtin' }; } // tek faz / KAK
  return builtins[start] ? { start, macro: builtins[start], rule, source: 'builtin' } : null;
}

/** Devre değerleri → makro parametreleri ({$BASLIK}, {$P}, {$IN}, {$KABLO}) */
export function circuitValues(c) {
  return {
    BASLIK: [c.panel, [c.no, c.name].filter(Boolean).join(' ')].filter(Boolean).join(' / '),
    P: c.pKw != null ? `${fmtNumOut(c.pKw, 2)} kW` : '', IN: c.inA ? `${fmtNumOut(c.inA, 2)} A` : '', KABLO: c.cable || '',
  };
}

// ---------------------------------------------------------------- sayfa geometrisi

export const colWidth = () => (PAGE.rect[2] - PAGE.rect[0]) / PAGE.cols;
/** c. sütunun sol kenarı (1 tabanlı) */
export const colX = (c) => PAGE.rect[0] + (c - 1) * colWidth();
/** Bara uçları (sol / sağ) */
export const busEnds = () => [PAGE.rect[0] + PAGE.band + PAGE.busInset, PAGE.rect[2] - PAGE.band - PAGE.busInset];
/** Pano adının bara kodu: her yazı sisteminin harf ve rakamları ("ÇATI" ile "ŞATI" ayrı kalır) */
const busCode = (group) => String(group).normalize('NFC').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/[^\p{L}\p{N}.]/gu, '');
/** Bara adı (birden çok pano zinciri varsa pano kodu eklenir: "L1-TP1"); others: öteki panolar — kodu aynı çıkan ("TP-1" / "TP1", uzun adlar) panoya ada bağlı ek gelir */
export function busName(n, group, multi, others = []) {
  if (!multi || !group) return n;
  const cut = (g) => [...busCode(g)].slice(0, 16).join('');
  let code = cut(group);
  if (!code || others.some((g) => g && g !== group && cut(g) === code)) {
    let h = 5381;
    for (const ch of String(group)) h = (h * 33 + ch.codePointAt(0)) % 0x7fffffff;
    code = `${[...code].slice(0, 11).join('')}${code ? '.' : ''}${h.toString(36).toUpperCase()}`;
  }
  return `${n}-${code}`;
}

/**
 * Makronun sütun genişliği ve yatay kayması. Baraya değen bağlantı noktaları bara uçları içinde kalmalıdır: son sütunda
 * sağda `slack` kadar pay gerekir.
 * @returns {{span, shift, reach, height}}
 */
export function macroSpan(m) {
  const bb = m.bbox || [0, -100, 50, 0];
  const shift = bb[0] < -PAGE.pad ? -PAGE.pad - bb[0] : 0;
  const top = (m.connections || []).filter((c) => c.y >= BUS.PE - 1 && c.y <= 1);
  const reach = top.length ? Math.max(...top.map((c) => c.x)) : bb[2];
  const need = Math.max(PAGE.pad + shift + bb[2], PAGE.pad + shift + reach + PAGE.slack);
  return { span: Math.max(1, Math.ceil(need / colWidth() - 1e-9)), shift, reach, height: -bb[1] };
}

/**
 * Sütun doluluğu: öğeler sırayla, sığdığı sürece aynı sayfada soldan sağa; grup (pano) değişince yeni sayfa.
 * @param {{span, group}[]} items
 * @returns {{group, items, used}[]}  öğelere col (1 tabanlı) yazılır
 */
export function fillPages(items, cols = PAGE.cols) {
  const pages = [];
  let cur = null;
  for (const it of items) {
    const span = Math.min(cols, Math.max(1, it.span | 0));
    if (!cur || cur.group !== (it.group || '') || cur.used + span > cols) { cur = { group: it.group || '', items: [], used: 0 }; pages.push(cur); }
    it.col = cur.used + 1;
    cur.used += span;
    cur.items.push(it);
  }
  return pages;
}

// ---------------------------------------------------------------- sayfa içerik özeti (elle düzenleme tespiti)

const DROP_KEYS = new Set(['uid', 'handle', 'ownerHandle', '_pass', '_sg', '_srcUid', '_vmac']);
function canon(v, depth = 0) {
  if (depth > 12) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e4) / 1e4 + 0 : 0;
  if (v == null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => canon(x, depth + 1));
  const o = {};
  for (const k of Object.keys(v).sort()) {
    if (DROP_KEYS.has(k) || v[k] === undefined || typeof v[k] === 'function') continue;
    if (k === 'attribs' && Array.isArray(v[k])) { o[k] = v[k].filter((a) => String(a?.tag ?? '').toUpperCase() !== 'CREF').map((a) => canon(a, depth + 1)); continue; }
    if (k === '_wire' && v[k] && typeof v[k] === 'object') { const w = { ...v[k] }; delete w.no; if (Object.keys(w).length) o[k] = canon(w, depth + 1); continue; }
    o[k] = canon(v[k], depth + 1);
  }
  return o;
}
/** Türetilmiş nesne mi (kontak görüntüsü, tel no metni, rapor) — özet ve "işaretsiz nesne" denetimi dışında */
export const isDerived = (e) => !!(e && (e._cref || e._wno != null || e._vcReport));
function fnv(s) {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0; h2 = Math.imul(h2 + c, 0x5bd1e995) >>> 0; }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}
/** Sayfa içerik özeti: türetilmiş nesneler ve CREF öznitelikleri hariç, sıradan bağımsız */
export function pageHash(pd) {
  const parts = [];
  for (const id of pd?.order || []) { const e = pd.items.get(id)?.e; if (e && !isDerived(e)) parts.push(JSON.stringify(canon(e))); }
  parts.sort();
  return fnv(parts.join('\n'));
}

// ---------------------------------------------------------------- mevcut üretilmiş sayfalar

const paperOf = (md, L) => (typeof md.paperDoc === 'function' ? md.paperDoc(L) : L._doc);
/**
 * Projedeki SEMAURET sayfaları ve kilit durumları.
 * @returns {{L, index, pid, rec, hash, locked, reason: ''|'kilit'|'elle', circuits: string[], group}[]}
 */
export function scanGenerated(md, state = normalizeState(md?.vcSchemgen)) {
  const out = [];
  (md?.layouts || []).forEach((L, index) => {
    const pd = paperOf(md, L);
    if (!pd) return;
    let pid = validPid(L._vcSchem) ? L._vcSchem : null;
    let frameLocked = false;
    const keys = new Set();
    let unmarked = 0, marked = 0;
    for (const id of pd.order || []) {
      const e = pd.items.get(id)?.e;
      if (!e) continue;
      const mk = parseMarker(e._sg);
      if (mk) {
        if (!pid && !mk.key) pid = mk.pid;
        if (pid && mk.pid === pid) { marked++; if (mk.locked) frameLocked = true; if (mk.key) keys.add(mk.key); }
      } else if (!isDerived(e)) unmarked++;
    }
    if (!pid || !marked) return;
    const rec = state.pages.find((r) => r.pid === pid) || null;
    const hash = pageHash(pd);
    let reason = '';
    if (rec?.locked || frameLocked) reason = 'kilit';
    else if (rec?.hash ? rec.hash !== hash : unmarked > 0) reason = 'elle';
    const circuits = rec ? rec.circuits.map((c) => c.key) : [...keys];
    out.push({ L, index, pid, rec, hash, locked: !!reason, reason, circuits, group: rec?.group ?? '' });
  });
  return onePerPid(out);
}
/** Eski sürümde kopyalanmış üretilmiş sayfa özgünün işaretini taşır: işaret yalnız özgün sayfanındır (kayıttaki ad, yoksa soldaki) */
export function onePerPid(list) {
  const own = new Map();
  for (const p of list) if (!own.has(p.pid) || (p.rec && p.L.name === p.rec.name)) own.set(p.pid, p);
  return list.filter((p) => own.get(p.pid) === p);
}

// ---------------------------------------------------------------- sayfa donatısı

function T(x, y, text, h, opt = {}) {
  return { type: 'TEXT', layer: opt.layer || ANTET_LAYER, colorIndex: 256, text, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: h, rotation: 0, xScale: 1, halign: opt.halign ?? 0, valign: opt.valign ?? 2 };
}
const rectPoly = (x0, y0, x1, y1, layer) => ({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })) });

/**
 * Sayfa donatısı: ızgara, antet, baralar ve bara uçlarında kesinti noktaları (sol: sayfa başı, sağ: sayfa sonu).
 * Zincirin başı ve sonu da kesinti noktasıdır (potansiyel tanım noktası DEĞİL): baralar zayıf adlı kalır. Her ad her sayfada en az iki kez geçer (sol + sağ) → tek kalan kesinti noktası olmaz.
 * @param {{pageNo, desc, group, names: Object<string,string>}} o
 */
export function pageFurniture(o) {
  const out = [];
  out.push(rectPoly(...PAGE.title, ANTET_LAYER)); // antet çerçevesi (kilit işareti bunun üzerinde)
  out.push(...gridEntities([...PAGE.rect], { cols: PAGE.cols, rows: PAGE.rows }, { band: PAGE.band, textHeight: 2.5 }));
  const [tx0, ty0, , ty1] = PAGE.title;
  out.push({ type: 'LINE', layer: ANTET_LAYER, colorIndex: 256, startPoint: { x: 300, y: ty0, z: 0 }, endPoint: { x: 300, y: ty1, z: 0 } });
  out.push({ type: 'LINE', layer: ANTET_LAYER, colorIndex: 256, startPoint: { x: 370, y: ty0, z: 0 }, endPoint: { x: 370, y: ty1, z: 0 } });
  out.push(T(tx0 + 4, 24, o.desc || '', 3.5));
  out.push(T(tx0 + 4, 15, o.group ? tOut('Pano: {group}', { group: o.group }) : '', 2.5));
  out.push(T(304, 24, 'SEMAURET — VoltCAD', 2.5));
  out.push(T(304, 15, tOut('Otomatik üretildi; elle değiştirilen sayfa kilitlenir'), 1.8));
  out.push(T(374, 24, tOut('Sayfa'), 2.5));
  out.push(T(374, 14, String(o.pageNo ?? ''), 6));
  const [xl, xr] = busEnds();
  const S = PAGE.symbol;
  for (const n of BUS_NAMES) {
    const y = PAGE.busY + BUS[n];
    const name = o.names?.[n] || n;
    out.push({ type: 'LINE', layer: WIRE_LAYER, colorIndex: 256, startPoint: { x: xl, y, z: 0 }, endPoint: { x: xr, y, z: 0 } });
    const a = { type: 'INSERT', layer: WIRE_LAYER, colorIndex: 256, name: 'VC_KESINTI', insertionPoint: { x: xl - S / 2, y, z: 0 }, xScale: S, yScale: S, rotation: -Math.PI / 2 };
    setAttr(a, INT_TAG, name, { local: [-0.34, 0.2], halign: 0, valign: 2, height: 0.16 });
    const b = { type: 'INSERT', layer: WIRE_LAYER, colorIndex: 256, name: 'VC_KESINTI', insertionPoint: { x: xr + S / 2, y, z: 0 }, xScale: S, yScale: S, rotation: Math.PI / 2 };
    setAttr(b, INT_TAG, name, { local: [0.34, 0.2], halign: 2, valign: 2, height: 0.16 });
    out.push(a, b);
  }
  return out;
}

/** Kesinti noktası kenarı: 'L' (sol, sayfa başı) / 'R' (sağ, sayfa sonu) / null — işaretli bara uçlarına göre */
export function interruptSide(e) {
  if (e?.type !== 'INSERT' || e.name !== 'VC_KESINTI') return null;
  const x = e.insertionPoint?.x ?? 0;
  const [xl, xr] = busEnds();
  if (Math.abs(x - (xl - PAGE.symbol / 2)) < 1e-6) return 'L';
  if (Math.abs(x - (xr + PAGE.symbol / 2)) < 1e-6) return 'R';
  return null;
}

/** Sayfanın bara adları (kesinti noktalarından; sağ uç zincirin devamıdır): {L1: 'L1-TP1', …} */
function busNamesOf(pd) {
  const out = {};
  for (const id of pd?.order || []) {
    const e = pd.items.get(id)?.e, side = interruptSide(e);
    if (!side) continue;
    const n = BUS_NAMES.find((b) => Math.abs(e.insertionPoint.y - (PAGE.busY + BUS[b])) < 1e-6), v = String(getTag(e, INT_TAG) ?? '').trim();
    if (n && v && (side === 'R' || !out[n])) out[n] = v;
  }
  return out;
}

// ---------------------------------------------------------------- plan

/** Metni w genişliğine sığan satırlara böler (sözcük sınırından; sığmayan sözcük harften) */
export function wrapWidth(s, h, w) {
  const out = [];
  let cur = '';
  for (let word of String(s).split(/\s+/).filter(Boolean)) {
    if (cur && textWidth(`${cur} ${word}`, h) <= w) { cur += ` ${word}`; continue; }
    if (cur) { out.push(cur); cur = ''; }
    while ([...word].length > 1 && textWidth(word, h) > w) {
      const ch = [...word]; let n = ch.length - 1;
      while (n > 1 && textWidth(ch.slice(0, n).join(''), h) > w) n--;
      out.push(ch.slice(0, n).join('')); word = ch.slice(n).join('');
    }
    cur = word;
  }
  if (cur) out.push(cur);
  return out.length ? out : [''];
}
/** Yerleşik makronun altındaki başlık ve açıklama kendi sütununa sığacak satırlara bölünür: yan devrenin yazısına girmez */
function wrapCaptions(ents, w) {
  const texts = ents.filter((e) => e.type === 'TEXT').sort((a, b) => b.startPoint.y - a.startPoint.y), more = new Map(); // yazı → sonraki satırları
  let down = 0;
  for (const e of texts) {
    e.text = e.text.replace(/(?: · ?)+$/, ''); // boş güç / akım / kablo ayracı açıkta bırakmaz
    const lines = wrapWidth(e.text, e.textHeight, w), step = e.textHeight * 1.5;
    lines.forEach((text, i) => {
      const x = i ? structuredClone(e) : e;
      if (i) { delete x.handle; x.uid = newUid(); more.set(e, [...(more.get(e) || []), x]); }
      x.text = text;
      for (const k of ['startPoint', 'endPoint']) if (x[k]) x[k].y -= i ? i * step : down; // kopya, kaydırılmış ilk satırdan alınır
    });
    down += (lines.length - 1) * step;
  }
  return ents.flatMap((e) => [e, ...(more.get(e) || [])]);
}

function macroBlocks(md, m, inst) {
  const need = new Set();
  const walk = (name, depth = 0) => {
    if (!name || need.has(name) || depth > 16) return;
    need.add(name);
    for (const x of m.blocks?.[name]?.entities || []) if (x?.type === 'INSERT') walk(x.name, depth + 1);
  };
  for (const e of inst.entities) if (e.type === 'INSERT') walk(e.name);
  const missing = [];
  for (const name of need) {
    if (md.blocks.has(name)) continue;
    if (m.blocks?.[name]) missing.push(m.blocks[name]);
    else if (name === POT_BLOCK || SYMBOLS.some((s) => s.name === name)) missing.push({ builtin: name });
  }
  addBlocks(md, missing);
}

/**
 * Üretim planı (belgeye işlenmez; yalnız yeni paftalar ve kâğıt belgeleri kurulur, eksik bloklar eklenir).
 * @param {object} md  model belgesi
 * Kapsam: `input.panels` (pano adları) verilirse yalnız o panoların sayfaları yenilenir; `'*'` bütün kilitsiz sayfalar
 * (eski davranış); verilmezse devre listesindeki panolar. Kapsam dışı devre taşıyan kilitsiz sayfa olduğu gibi korunur
 * (seçilmeyen panonun sayfası silinmez); kapsam içi devresi de varsa o devreler yeniden üretilmez, uyarı verilir.
 * @param {{circuits: object[], rules?: object[], library?: object[], settings?: object, panels?: string[]|'*'}} input
 * @param {{builtins?, pid?: () => string, uid?: () => string}} opt
 * @returns {{settings, rules, pages, removed, kept, skipped, warnings, items}}
 */
export function planGeneration(md, input = {}, opt = {}) {
  const state = normalizeState(md.vcSchemgen);
  const settings = normalizeSettings({ ...state.settings, ...(input.settings || {}) });
  const rules = input.rules ? normalizeRules(input.rules) : settings.rules || DEFAULT_RULES;
  const builtins = opt.builtins || builtinMacros();
  const library = (input.library || []).map((m) => { try { return normalizeMacro(m); } catch { return null; } }).filter(Boolean);
  const warnings = [];
  const mkPid = opt.pid || (() => `sg${newUid().replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`);
  // devreler (anahtar tekil)
  const seen = new Map();
  const circuits = [];
  for (const raw of input.circuits || []) {
    const c = normalizeCircuit(raw);
    if (!c) continue;
    const n = (seen.get(c.key) || 0) + 1; seen.set(c.key, n);
    if (n > 1) { warnings.push(t('Devre anahtarı "{key}" yinelendi — "{key}#{n}" olarak üretildi', { key: c.key, n })); c.key = `${c.key}#${n}`; }
    circuits.push(c);
  }
  // mevcut sayfalar
  const scan = scanGenerated(md, state);
  const kept = scan.filter((p) => p.locked), removed = [];
  const curKeys = new Set(circuits.map((c) => c.key));
  const scope = input.panels === '*' ? null
    : new Set((Array.isArray(input.panels) ? input.panels : circuits.map((c) => c.panel)).map((x) => String(x ?? '')).filter(Boolean));
  const keyIn = (k) => curKeys.has(k) || [...scope].some((pn) => k.startsWith(`${pn}/`));
  const scopeKeys = new Set(); // kapsam dışı sayfada kalan, kapsam içi devreler
  for (const p of scan) {
    if (p.locked) continue;
    if (!scope) { removed.push(p); continue; }
    const inK = p.circuits.filter(keyIn), outK = p.circuits.filter((k) => !keyIn(k));
    const inScope = p.circuits.length ? outK.length === 0 : (!p.group || scope.has(p.group));
    if (inScope) { removed.push(p); continue; }
    kept.push({ ...p, reason: 'kapsam' });
    for (const k of inK) scopeKeys.add(k);
    if (inK.length) warnings.push(t('{name}: seçilmeyen panoların devreleriyle ortak sayfa korundu — {keys} yeniden üretilmedi (bütün panoları seçin)', { name: p.L.name, keys: inK.join(', ') }));
  }
  const lockedKeys = new Set(kept.flatMap((p) => p.circuits));
  const prev = new Map();
  for (const p of removed) for (const c of p.rec?.circuits || []) prev.set(c.key, c);
  // makro seçimi
  const items = [], skipped = [];
  for (const c of circuits) {
    if (lockedKeys.has(c.key)) { skipped.push({ c, reason: scopeKeys.has(c.key) ? t('kapsam dışı sayfada') : t('kilitli sayfada') }); continue; }
    const r = resolveMacro(c, rules, library, builtins);
    if (!r) { skipped.push({ c, reason: t('uyan kural yok') }); continue; }
    if (r.warning) warnings.push(`${c.key}: ${r.warning}`);
    if (c.rcd && r.source === 'builtin' && r.start !== 'feeder') warnings.push(t('{key}: devredeki kaçak akım koruması bu yol verme makrosunda çizilmez — elle ekleyin', { key: c.key }));
    if (r.start === 'skip' || !r.macro) { skipped.push({ c, reason: r.start === 'skip' ? t('üretilmesin seçildi') : t('makro yok') }); continue; }
    if (r.start === 'feeder' && !settings.feeders && !c.start && !c.macro) { skipped.push({ c, reason: t('besleme devreleri kapalı') }); continue; }
    const sp = macroSpan(r.macro);
    if (sp.span > PAGE.cols) warnings.push(t('{key}: "{name}" {span} sütun — sayfaya sığmıyor (tüm sayfa)', { key: c.key, name: r.macro.name, span: sp.span }));
    if (PAGE.busY - sp.height < PAGE.rect[1] + PAGE.band) warnings.push(t('{key}: "{name}" sayfa yüksekliğini aşıyor', { key: c.key, name: r.macro.name }));
    items.push({ c, ...r, ...sp, group: settings.byPanel ? c.panel : '' });
  }
  const pages = fillPages(items);
  // ad ve sayfa no: korunan paftalarla çakışmaz
  const removedSet = new Set(removed.map((p) => p.L));
  const data = md.vcRefdes || null;
  const keptLayouts = (md.layouts || []).filter((L) => !removedSet.has(L));
  const usedNames = new Set(keptLayouts.map((L) => L.name));
  const usedNos = new Set((md.layouts || []).map((L, i) => (removedSet.has(L) ? null : String(sheetMeta(data, L.name, i).pageNo))).filter(Boolean));
  let n = settings.startPage;
  for (const p of pages) {
    while (usedNos.has(String(n)) || usedNames.has(`${settings.prefix}${n}`)) n++;
    p.pageNo = String(n); p.name = `${settings.prefix}${n}`;
    usedNames.add(p.name); usedNos.add(p.pageNo);
    n++;
  }
  // dolu DT'ler (kaldırılacak sayfalar hariç)
  const saved = md.layouts;
  let takenMap;
  try { md.layouts = keptLayouts; takenMap = takenDesignations(md); } finally { md.layouts = saved; }
  const meta = { ...(settings.fn ? { fn: settings.fn } : {}), ...(settings.loc ? { loc: settings.loc } : {}) };
  const structKey = formatRefdes(inherit(sheetStructure(meta), null), { order: data?.order });
  const taken = new Set(takenMap.get(structKey) || []);
  // bara zincirleri (grup başına)
  const groups = [...new Set(pages.map((p) => p.group))];
  const multi = groups.length > 1 || kept.some((k) => k.group && !groups.includes(k.group));
  const allGroups = [...new Set([...groups, ...kept.map((k) => k.group)])];
  ensureSymbolBlock(md, 'VC_KESINTI');
  const usedPids = new Set([...kept.map((k) => k.pid), ...state.pages.filter((r) => kept.some((k) => k.pid === r.pid)).map((r) => r.pid)]);
  for (const g of groups) {
    const list = pages.filter((p) => p.group === g);
    const old = g && kept.find((k) => k.group === g), same = old ? busNamesOf(paperOf(md, old.L)) : {}; // panonun korunan sayfası: zincir onun adlarıyla sürer
    list.forEach((p) => {
      do { p.pid = mkPid(); } while (usedPids.has(p.pid) || !validPid(p.pid));
      usedPids.add(p.pid);
      const names = Object.fromEntries(BUS_NAMES.map((b) => [b, same[b] || busName(b, g, multi, allGroups)]));
      const L = { name: p.name, tab: 0, min: { x: 0, y: 0 }, max: { x: PAGE.W, y: PAGE.H }, entities: [], viewports: [], _vcSchem: p.pid };
      const pd = paperOf(md, L) || null;
      p.L = L; p.pd = pd;
      for (const e of pageFurniture({ pageNo: p.pageNo, desc: settings.desc, group: g, names })) { e.uid = newUid(); e._sg = p.pid; pd._insert(e); }
      p.circuits = [];
      for (const it of p.items) {
        const m = it.macro;
        const variant = m.variants.some((v) => v.key === it.rule?.variant) ? it.rule.variant : m.defaultVariant;
        const values = resolveValues(m, it.rule?.valueSet || null, circuitValues(it.c));
        const phs = collectPlaceholders(m, variant, values);
        const before = prev.get(it.c.key);
        const fixed = before && (before.macro === m.name || (it.source === 'builtin' && it.start === 'feeder' && before.start === 'feeder')) ? before.dts : null;
        // önceki DT öteki devrelerce alınmışsa (ör. kilitli sayfada) otomatik numara
        const fx = fixed ? Object.fromEntries(Object.entries(fixed).filter(([, v]) => !taken.has(v))) : null;
        const { dtMap, warnings: w } = assignDesignations(phs, taken, { fixed: fx });
        for (const x of w) warnings.push(`${it.c.key}: ${x}`);
        const at = { x: colX(it.col) + PAGE.pad + it.shift, y: PAGE.busY };
        const instance = `vm${newUid().replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}`;
        const inst = instantiate(m, { at, variant, values: circuitValues(it.c), valueSet: it.rule?.valueSet || null, dtMap, instance });
        macroBlocks(md, m, inst);
        const marker = `${p.pid}:${it.c.key}`;
        const drawn = it.source === 'builtin' ? wrapCaptions(inst.entities, it.span * colWidth() - PAGE.pad) : inst.entities;
        for (const e of drawn) { e._sg = marker; pd._insert(e); }
        // bara kapsamı: baraya inen bağlantı noktaları bara uçları içinde mi
        const [xl, xr] = busEnds();
        for (const c of inst.connections) if (c.y >= PAGE.busY + BUS.PE - 1 && c.y <= PAGE.busY + 1 && (c.x < xl - 1e-6 || c.x > xr + 1e-6)) warnings.push(t('{key}: bağlantı noktası bara dışında (x={x})', { key: it.c.key, x: fmtNum(c.x, 2) }));
        p.circuits.push({ key: it.c.key, macro: m.name, start: it.start || '', dts: dtMap, v: drawnRecord(it.c, it), instance, col: it.col, span: it.span });
      }
      pd.reindex?.();
    });
  }
  const lostNo = carryWireNumbers(removed.map((p) => ({ pd: paperOf(md, p.L), group: p.group || '' })), pages.map((p) => ({ pd: p.pd, group: p.group || '' })), (e) => { const mk = parseMarker(e._sg); return mk ? mk.key || '' : null; });
  if (lostNo) warnings.push(tn('{n} telin numarası yeni sayfaya taşınamadı (devrenin çizimi değişti) — TELNUM ile numaralayın', lostNo));
  return { settings, rules, pages, removed, kept, skipped, warnings, items, state };
}

// ---------------------------------------------------------------- uygulama (tek geri alma adımı)

/**
 * Üretilen sayfada çapraz referansın yeri: bara ucunda çerçevenin içinde, adla baranın arasında; güç kutbunda bıçağa bitişik
 * (yandaki kutbun teline değmez); zaman rölesi kontağında gecikme yayının solunda.
 */
function placeCref(e) {
  const v = e?.type === 'INSERT' && getTag(e, CREF_TAG), side = v && interruptSide(e);
  const at = side ? { local: [side === 'L' ? -0.13 : 0.13, 0.2], halign: side === 'L' ? 0 : 2 } : POLES.has(e?.name) ? { local: [-0.12, -0.08] } : e?.name === 'VC_KONTAK_NO_GEC' ? { local: [-0.48, -0.08] } : null;
  if (v && at) { setAttr(e, CREF_TAG, ''); setAttr(e, CREF_TAG, v, { ...ATTR_PLACE[CREF_TAG], ...at }); }
}
/** Yeni (henüz geri alma geçmişi olmayan) kâğıt belgesine değişiklikleri doğrudan uygular */
function applyDirect(pd, changes, marker) {
  for (const c of changes) {
    if (c.after) placeCref(c.after);
    if (c.before == null) {
      const e = structuredClone(c.after);
      if (!validUid(e.uid)) e.uid = newUid();
      e._sg = marker;
      pd._insert(e);
    } else if (c.after == null) pd._applyChanges([{ ...c }], 'after');
    else pd._applyChanges([{ id: c.id, before: c.before, after: c.after }], 'after');
  }
}

/**
 * Üretim adımının bir ucuna (s; öbür ucu o) dönerken pafta listesi ve sayfa kayıtları FARK olarak değişir: adım başka sekmenin yığınında
 * olabilir, arada eklenen ya da silinen pafta ve öbür sayfaların özellikleri bugünkü hâliyle kalır.
 * @param {{layouts: object[], tabs: number[], refdes?: object}} s  @param {{layouts: object[], refdes?: object}} o
 */
export function putPages(md, s, o) {
  const cur = md.layouts || [], later = cur.filter((L) => !s.layouts.includes(L) && !o.layouts.includes(L));
  const list = s.layouts.filter((L) => cur.includes(L) || !o.layouts.includes(L)), same = !later.length && list.length === s.layouts.length;
  const A = s.refdes?.sheets || {}, B = o.refdes?.sheets || {}, data = md.vcRefdes;
  const diff = [...new Set([...Object.keys(A), ...Object.keys(B)])].filter((k) => JSON.stringify(A[k]) !== JSON.stringify(B[k]));
  if (data || s.refdes) {
    const d = data || (md.vcRefdes = clone(s.refdes));
    d.sheets ||= {};
    for (const k of diff) { if (later.some((L) => L.name === k)) continue; if (A[k]) d.sheets[k] = clone(A[k]); else delete d.sheets[k]; }
    if (!s.refdes && JSON.stringify(d) === JSON.stringify({ ...o.refdes, sheets: {} })) delete md.vcRefdes;
  }
  md.layouts = [...list, ...later];
  for (const L of list) if (!cur.includes(L)) { const rest = md.layouts.filter((x) => x !== L); if (findLayout(rest, L.name) >= 0) { const n = copyName(rest, L.name); if (A[L.name]) ensureData(md).sheets[n] = clone(A[L.name]); L.name = n; } } // adı bu arada başka paftaya verilmiş
  md.layouts.forEach((L, i) => { L.tab = same ? s.tabs[i] : i + 1; });
}

/**
 * Planı belgeye işler: kaldırılan / eklenen paftalar, sayfa kayıtları (doc.vcRefdes), SEMAURET durumu ve çapraz referans
 * güncellemeleri tek geri alma adımıdır. Öncü adım `opt.lead` belgesindedir (yoksa model); öteki alanlardaki CREF
 * değişiklikleri bağlı adımlardır (src/multicommit.js).
 * @param {{lead?, newId?, crossref?: boolean, onChange?: Function, label?: string}} opt
 * @returns {{pages: object[], removed: string[], kept: string[], linked: number, crossref: object|null}}
 */
export function applyGeneration(md, plan, opt = {}) {
  if (!plan.pages.length && !plan.removed.length) {
    // değişiklik yok: boş geri alma adımı açılmaz
    return { pages: [], removed: [], kept: plan.kept.map((p) => p.L.name), linked: 0, crossref: null, lead: opt.lead || md, noop: true };
  }
  const snap = () => ({ layouts: (md.layouts || []).slice(), tabs: (md.layouts || []).map((L) => L.tab), refdes: clone(md.vcRefdes), state: clone(md.vcSchemgen) });
  const before = snap();
  const removedSet = new Set(plan.removed.map((p) => p.L));
  const fresh = plan.pages.map((p) => p.L);
  const next = [];
  let inserted = false;
  for (const L of md.layouts || []) {
    if (removedSet.has(L)) { if (!inserted) { next.push(...fresh); inserted = true; } continue; }
    next.push(L);
  }
  if (!inserted) next.push(...fresh);
  // SEMAURET paftalarının (yeni + korunan) yuvaları sayfa numarası sırasıyla doldurulur: kilitli sayfa zincirin ortasında
  // kalınca sekmeler SEMA-1, SEMA-3, SEMA-2 olmaz. Kullanıcı paftaları yerinde kalır.
  const pageNoOf = new Map(plan.pages.map((p) => [p.L, p.pageNo]));
  const data0 = md.vcRefdes || null;
  for (const k of plan.kept) pageNoOf.set(k.L, String(sheetMeta(data0, k.L.name, (md.layouts || []).indexOf(k.L)).pageNo ?? ''));
  const slots = [];
  next.forEach((L, i) => { if (pageNoOf.has(L)) slots.push(i); });
  const ordered = slots.map((i) => next[i]).sort((a, b) => natural(pageNoOf.get(a), pageNoOf.get(b)) || natural(a.name, b.name));
  slots.forEach((i, j) => { next[i] = ordered[j]; });
  md.layouts = next;
  md.layouts.forEach((L, i) => { L.tab = i + 1; });
  // sayfa kayıtları
  const data = ensureData(md);
  const freshNames = new Set(plan.pages.map((p) => p.name));
  for (const p of plan.removed) if (!freshNames.has(p.L.name) && !md.layouts.some((L) => L.name === p.L.name)) renameSheet(data, p.L.name, null);
  for (const p of plan.pages) {
    setSheet(data, p.name, {
      pageNo: p.pageNo, desc: `${plan.settings.desc}${p.group ? ` — ${p.group}` : ''}`, type: 'multi',
      ...(plan.settings.fn ? { fn: plan.settings.fn } : {}), ...(plan.settings.loc ? { loc: plan.settings.loc } : {}),
      grid: { cols: PAGE.cols, rows: PAGE.rows, rect: [...PAGE.rect] },
    });
  }
  // çapraz referans
  const perExisting = new Map();
  let cref = null;
  if (opt.crossref !== false) {
    cref = planCrossref(md, { newId: opt.newId || localNewId });
    const freshDocs = new Map(plan.pages.map((p) => [p.pd, p.pid]));
    for (const [d, ch] of cref.per) {
      if (!ch.length) continue;
      if (freshDocs.has(d)) applyDirect(d, ch, freshDocs.get(d));
      else perExisting.set(d, ch);
    }
  }
  // durum
  const keptRecs = plan.kept.map((k) => ({ ...(k.rec || { pid: k.pid, name: k.L.name, pageNo: '', group: k.group, hash: k.hash, locked: false, circuits: k.circuits.map((key) => ({ key, macro: '', start: '', dts: {}, instance: '', col: 1, span: 1 })) }), name: k.L.name, locked: k.reason === 'kilit' ? true : !!k.rec?.locked, hash: k.rec?.hash || k.hash }));
  const newRecs = plan.pages.map((p) => ({ pid: p.pid, name: p.name, pageNo: p.pageNo, group: p.group, hash: pageHash(p.pd), locked: false, circuits: p.circuits }));
  md.vcSchemgen = { v: SG_VERSION, settings: plan.settings, pages: [...keptRecs, ...newRecs] };
  const after = snap(), keptPids = new Set(plan.kept.map((k) => k.pid));
  const restore = (s) => {
    putPages(md, s, s === before ? after : before);
    const cur = md.vcSchemgen?.pages || [];
    if (s.state) md.vcSchemgen = clone(s.state); else delete md.vcSchemgen;
    for (const p of md.vcSchemgen?.pages || []) { // yerinde kalan sayfanın sonradan değişen kilidi korunur (adımı o paftanın yığınındadır)
      const c = keptPids.has(p.pid) && cur.find((q) => q.pid === p.pid);
      if (c && !!c.locked !== !!p.locked) { p.locked = c.locked; p.hash = c.hash; }
    }
    try { opt.onChange?.(); } catch (err) { console.warn('SEMAURET', err); }
  };
  let lead = opt.lead && opt.lead !== md && !plan.removed.some((p) => p.L._doc === opt.lead) ? opt.lead : md;
  if (lead !== md && !md.layouts.some((L) => L._doc === lead)) lead = md;
  const label = opt.label || tn('SEMAURET: {n} sayfa', plan.pages.length);
  const { linked } = commitAcross(lead, perExisting, label, { undo: () => restore(before), redo: () => restore(after), journal: { cmd: 'SEMAURET' } });
  md.dirty = true;
  try { opt.onChange?.(); } catch (err) { console.warn('SEMAURET', err); }
  return { pages: plan.pages.map((p) => ({ name: p.name, pageNo: p.pageNo, group: p.group, circuits: p.circuits.map((c) => c.key) })), removed: plan.removed.map((p) => p.L.name), kept: plan.kept.map((p) => p.L.name), linked, crossref: cref?.stats || null, lead };
}

/** Planla + uygula */
export function generate(md, input = {}, opt = {}) {
  const plan = planGeneration(md, input, opt);
  const res = applyGeneration(md, plan, opt);
  return { ...res, plan, warnings: plan.warnings, skipped: plan.skipped };
}

// ---------------------------------------------------------------- kilit

/**
 * Sayfayı kilitler / kilidi açar (antet çerçevesindeki işaret + durum kaydı; tek geri alma adımı, sayfanın kendi belgesinde).
 * @returns {boolean} değişti mi
 */
export function setPageLock(md, L, locked, opt = {}) {
  const pd = paperOf(md, L);
  const g = scanGenerated(md).find((p) => p.L === L);
  if (!pd || !g) return false;
  const frameId = (pd.order || []).find((id) => { const e = pd.items.get(id)?.e; const mk = parseMarker(e?._sg); return mk && mk.pid === g.pid && !mk.key && e.type === 'LWPOLYLINE' && e.layer === ANTET_LAYER; });
  const had = !!md.vcSchemgen, st = normalizeState(md.vcSchemgen);
  let rec = st.pages.find((r) => r.pid === g.pid);
  const was = rec ? clone(rec) : null;
  const isLocked = g.reason === 'kilit';
  if (isLocked === !!locked) return false;
  if (!rec) { rec = { pid: g.pid, name: L.name, pageNo: '', group: g.group, hash: g.hash, locked: false, circuits: g.circuits.map((key) => ({ key, macro: '', start: '', dts: {}, instance: '', col: 1, span: 1 })) }; st.pages.push(rec); }
  rec.locked = !!locked;
  if (!locked) rec.hash = g.hash; // kilit açılınca geçerli içerik yeni taban: sonraki üretimde sayfa yeniden üretilir
  const changes = [];
  if (frameId != null) {
    const it = pd.items.get(frameId);
    const after = structuredClone(it.e);
    after._sg = locked ? `${g.pid}!` : g.pid;
    changes.push({ id: frameId, before: structuredClone(it.e), after });
  }
  const now = clone(rec);
  md.vcSchemgen = st;
  // yalnız bu sayfanın kaydı: adım paftanın yığınındadır, arada başka sekmede yapılan değişiklikler korunur
  const set = (r) => {
    const s = normalizeState(md.vcSchemgen), i = s.pages.findIndex((q) => q.pid === g.pid);
    if (i >= 0) s.pages.splice(i, 1, ...(r ? [clone(r)] : [])); else if (r) s.pages.push(clone(r));
    if (had || s.pages.length) md.vcSchemgen = s; else delete md.vcSchemgen;
    try { opt.onChange?.(); } catch { /* yok */ }
  };
  pd.commit(locked ? t('SEMAKILIT: {name} kilitlendi', { name: L.name }) : t('SEMAKILIT: {name} kilidi açıldı', { name: L.name }), changes, { undo: () => set(was), redo: () => set(now), journal: { cmd: 'SEMAKILIT' } });
  md.dirty = true;
  return true;
}

// ---------------------------------------------------------------- denetim yardımcıları

/**
 * Sayfa geçişlerindeki kesinti noktası eşleri: zincirde ardışık iki sayfa için sağ kenardaki adlar = sonraki sol kenardaki adlar.
 * @returns {{from, to, names: string[], ok: boolean}[]}
 */
export function breakPairs(md, pages) {
  const sideNames = (L, side) => {
    const pd = paperOf(md, L);
    const out = [];
    for (const id of pd?.order || []) { const e = pd.items.get(id)?.e; if (interruptSide(e) === side) out.push({ name: String(getTag(e, INT_TAG) ?? '').trim(), y: e.insertionPoint.y }); }
    return out.sort((a, b) => b.y - a.y);
  };
  const res = [];
  for (let i = 0; i + 1 < pages.length; i++) {
    const R = sideNames(pages[i], 'R'), Lf = sideNames(pages[i + 1], 'L');
    const ok = R.length > 0 && R.length === Lf.length && R.every((r, k) => r.name === Lf[k].name && Math.abs(r.y - Lf[k].y) < 1e-6);
    res.push({ from: pages[i].name, to: pages[i + 1].name, names: R.map((r) => r.name), ok });
  }
  return res;
}

/** Plan özeti (önizleme): devre → yol verme / makro / sütun */
export function previewRows(circuits, rules = DEFAULT_RULES, library = [], builtins = builtinMacros()) {
  return circuits.map((raw) => {
    const c = normalizeCircuit(raw);
    if (!c) return null;
    const r = resolveMacro(c, rules, library, builtins);
    const sp = r?.macro ? macroSpan(r.macro) : null;
    return { key: c.key, name: c.name, load: c.load, pKw: c.pKw, start: r?.start || '', macro: r?.macro?.name || '', rule: r?.rule?.label || r?.rule?.id || '', span: sp?.span || 0, warning: r?.warning || (r ? '' : t('uyan kural yok')) };
  }).filter(Boolean);
}

export const _internal = { canon, fnv, applyDirect, localNewId, natural };
