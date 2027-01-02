// PLC kart / kanal şema sayfaları (Dalga 3C "plcpages") — saf mantık, DOM yok.
// Arayüz: src/ext/plcpages.js (PLCSAYFA / PLCPAGES) · Model: src/plc.js · Makro biçimi: src/macros.js (docs/formats/vmac.md)
// Belge: docs/features/plcpages.md · Testler: tests/plcpages.test.js
//
// Akış (Dalga 3 planı §2.3 "plcpages"; diğer araçlar araştırması §8.2 "PLC kart sayfaları"):
//   1. Atama listesi (src/plc.js assignmentRows) kart kart okunur; her G/Ç kartı `perPage` kanallık parçalara bölünür
//      (varsayılan 16: 32 kanallı kart → 2 sayfa). Her parça bir A3 paftadır.
//   2. Her kanal bir .vmac makrosuyla çizilir (SEMAURET ile aynı makro motoru: src/macros.js instantiate). Yerleşik kanal
//      makroları VoltCAD'in kendi kurgusal çizimleridir (DI: kart ucu + saha kontağı → L+; DO: kart ucu + yük bobini → M;
//      AI / AO: kart ucu + verici / eyleyici kutusu → M). Kullanıcı kendi .vmac makrosunu G/Ç türü başına adıyla seçebilir.
//      Makro parametreleri ({$ADRES}, {$SEMBOL} …) atama listesinden doldurulur; "yedek" kanalda saha sembolü yerine
//      YEDEK yazılır (makro koşulu, `when`).
//   3. Sayfa ızgarası sütun sayısı = sayfadaki kanal sayısı: çapraz referansta sayfa/sütun = kanal konumu.
//   4. Yeniden üretimde elle değiştirilmiş (içerik özeti farklı) ya da kilitli sayfa korunur; o kartın sayfaları yeniden
//      üretilmez (uyarı). Tek geri alma adımı (src/multicommit.js commitAcross).
// Kalıcılık: model belgesinde doc.vcPlcPages {v, settings, pages: [{pid, name, pageNo, card, from, to, hash, locked}],
// alarmRules?} (.vcad docExt.plcpages); paftada L._vcPlcPg = pid; üretilen nesnelerde _plcpg = "pid" (donatı) ya da
// "pid:kanal" (kanal makrosu); tek değer taşıyan metinlerde _plcf = parametre adı (reconcile metin güncellemesi için);
// donatı nesnelerinde _plccard = kart UID'si (DXF yüklemesinde kayıtlar olmadan sayfa ↔ kart eşlemesi).
// DXF: VOLTCAD XDATA "plcpages", "plcfield" ve "plccard" alanları (src/ext/plcpages.js).
import { assignmentRows, allocate, cardRange, cardLabel, cardOrder, stationByUid, CARD_KINDS } from '../plc.js';
import { setAttr } from '../devices.js';
import { productLevels } from '../devtag.js';
import { ensureData, setSheet, sheetMeta, gridEntities, renameSheet } from '../projstruct.js';
import { normalizeMacro, instantiate, addBlocks, resolveValues } from '../macros.js';
import { pageHash, onePerPid, putPages } from '../schemgen.js';
import { commitAcross } from '../multicommit.js';
import { natural } from '../refdes.js';
import { potDefEntity, ensurePotBlock } from '../schemnet.js';
import { newUid } from '../uid.js';
import { carryWireNumbers } from '../wirecarry.js';
import { t, tn, tOut } from '../i18n.js';

export const PP_VERSION = 1;
/** Sayfa düzeni (A3 yatay, mm) */
export const PAGE = Object.freeze({
  W: 420, H: 297, rect: Object.freeze([10, 30, 410, 287]), title: Object.freeze([10, 10, 410, 30]), rows: 6, band: 4,
  /** kart kutusunun alt kenarı (kanal makrolarının taban noktası) ve yüksekliği */
  cardY: 230, cardH: 30,
  /** başlığın alt satırı (kanal ve adres aralığı) */
  subY: 273,
  /** L+ ve M potansiyel hatları (taban noktasına göre) */
  lp: -55, m: -65,
});
export const LAYER = 'E-PLC';
/** Kanal ve potansiyel telleri: şema ağının tel katmanlarındandır (E-TEL-*) */
export const WIRE_LAYER = 'E-TEL-PLC';
export const ANTET_LAYER = 'VC-PLC-ANTET';
export const PP_CATEGORY = 'PLC';
export const PP_SOURCE = t('VoltCAD PLC kanal makrosu (kurgusal; üretici / standart grafiği ya da verisi içermez)');
const CREATED = '2026-12-12T00:00:00.000Z';
const S = 10;

const str = (v, max = 200) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
const clone = (o) => (o === undefined ? undefined : structuredClone(o));
/** Uzun metni kısaltır (… ile) */
export const cut = (s, n) => { const t = String(s ?? ''); return t.length > n ? `${t.slice(0, Math.max(1, n - 1))}…` : t; };

// ---------------------------------------------------------------- yerleşik kanal makroları (.vmac)

const PARAMS = [
  ['KANAL', t('Kanal no')], ['ADRES', t('Adres')], ['SEMBOL', t('Sembol')], ['ACIKLAMA', t('Açıklama')], ['CIHAZ', t('Cihaz (DT)')], ['SAYFA', t('Sayfa/sütun')],
  ['UC', t('Kart ucu')], ['KARTDT', t('Kart DT')], ['SINYAL', t('Sinyal')], ['YEDEK', t('Yedek (1)')],
].map(([key, label]) => ({ key, label, default: '' }));
const NOT_SPARE = { '!=': [{ var: 'YEDEK' }, '1'] };
const IS_SPARE = { '==': [{ var: 'YEDEK' }, '1'] };
const L = (x0, y0, x1, y1) => ({ type: 'LINE', layer: LAYER, colorIndex: 256, startPoint: { x: x0, y: y0, z: 0 }, endPoint: { x: x1, y: y1, z: 0 } });
const W = (...a) => ({ ...L(...a), layer: WIRE_LAYER });
const T = (s, x, y, h, o = {}) => ({ type: 'TEXT', layer: o.layer || LAYER, colorIndex: 256, text: s, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: h, rotation: o.rot || 0, xScale: 1, halign: o.ha ?? 1, valign: o.va ?? 2 });
const R = (x0, y0, x1, y1) => ({ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, vertices: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x, y, bulge: 0 })) });
/** Öznitelik yerleşimi (sembol birimi): DT sağ üstte, BN sağ altta */
const ATTR_AT = { DT: [0.35, 0.12], BN: [0.35, -0.3] };
function INS(name, x, y, attrs) {
  const e = { type: 'INSERT', layer: LAYER, colorIndex: 256, name, insertionPoint: { x, y, z: 0 }, xScale: S, yScale: S, rotation: 0 };
  for (const [k, v] of Object.entries(attrs || {})) setAttr(e, k, v, ATTR_AT[k] ? { local: ATTR_AT[k], halign: 0, valign: 2, height: 0.16 } : undefined);
  return e;
}
/** Ortak parçalar: kanal no, adres (kart kutusunda), kart ucu, uçtan inen tel, metin sütunları */
function common() {
  return [
    { e: T('{$KANAL}', 0, 22, 2.5) }, { e: T('{$ADRES}', 0, 12, 2) },
    { e: INS('VC_KLEMENS', 0, -5, { DT: '{$KARTDT}', BN: '{$UC}' }) },
    { e: W(0, -10, 0, -25), when: NOT_SPARE },
    { e: T('{$SEMBOL}', -5, -170, 2.2, { rot: Math.PI / 2, ha: 0 }) },
    { e: T('{$ACIKLAMA}', 0, -170, 2, { rot: Math.PI / 2, ha: 0 }) },
    { e: T('{$CIHAZ}', 5, -170, 2, { rot: Math.PI / 2, ha: 0 }) },
    { e: T('{$SAYFA}', 0, -176, 1.8) },
    { e: T('YEDEK', 0, -30, 2.2), when: IS_SPARE },
  ];
}
function macroOf(name, desc, field, busY) {
  const ents = [...common(), ...field.map((x) => ({ ...x, when: NOT_SPARE })), { e: W(0, -35, 0, busY), when: NOT_SPARE }];
  return normalizeMacro({
    format: 'voltcad-vmac', version: 1, name, desc, category: PP_CATEGORY, source: PP_SOURCE, created: CREATED, units: 'mm',
    variants: [{ key: 'A', label: t('Kanal (kart ucu + saha cihazı)') }], params: PARAMS,
    entities: ents.map((x, i) => ({ ref: `r${i + 1}`, e: x.e, ...(x.when ? { when: x.when } : {}) })),
  });
}
/** Sayısal giriş: L+ → saha kontağı → kart ucu */
export const buildDI = () => macroOf(t('PLC DI kanalı'), t('Sayısal giriş kanalı: kart ucu, saha kontağı (kapayan) ve L+ hattı (VoltCAD jenerik örnek).'),
  [{ e: INS('VC_KONTAK_NO', 0, -30, {}) }], PAGE.lp);
/** Sayısal çıkış: kart ucu → yük (bobin) → M */
export const buildDO = () => macroOf(t('PLC DO kanalı'), t('Sayısal çıkış kanalı: kart ucu, yük bobini (röle / kontaktör) ve M hattı (VoltCAD jenerik örnek).'),
  [{ e: INS('VC_BOBIN', 0, -30, {}) }], PAGE.m);
/** Analog giriş: kart ucu → verici kutusu → M */
export const buildAI = () => macroOf(t('PLC AI kanalı'), t('Analog giriş kanalı: kart ucu, ölçüm vericisi kutusu ve M hattı (VoltCAD jenerik örnek).'),
  [{ e: R(-4, -35, 4, -25) }, { e: T('{$SINYAL}', 0, -30, 1.6) }, { e: T('AI', 6, -27, 1.6, { ha: 0 }) }], PAGE.m);
/** Analog çıkış: kart ucu → eyleyici kutusu → M */
export const buildAO = () => macroOf(t('PLC AO kanalı'), t('Analog çıkış kanalı: kart ucu, eyleyici (oransal vana / sürücü referansı) kutusu ve M hattı (VoltCAD jenerik örnek).'),
  [{ e: R(-4, -35, 4, -25) }, { e: L(-4, -35, 4, -25) }, { e: T('{$SINYAL}', 0, -38, 1.6) }, { e: T('AO', 6, -27, 1.6, { ha: 0 }) }], PAGE.m);
export const BUILTIN_BUILDERS = Object.freeze({ DI: buildDI, DO: buildDO, AI: buildAI, AO: buildAO });
let CACHE = null;
/** Yerleşik kanal makroları (bir kez üretilir; değiştirmeyin) */
export function builtinMacros() {
  if (!CACHE) CACHE = Object.fromEntries(Object.entries(BUILTIN_BUILDERS).map(([k, f]) => [k, f()]));
  return CACHE;
}

// ---------------------------------------------------------------- ayarlar ve durum

/** Ayarlar: {perPage (4–32), prefix, startPage, desc, macros: {DI?: ad, DO?, AI?, AO?}} */
export function normalizeSettings(o = {}) {
  const s = { perPage: 16, prefix: 'PLC-', startPage: 1, desc: tOut('PLC kart / kanal şeması'), macros: {} };
  if (!o || typeof o !== 'object') return s;
  if (Number.isFinite(+o.perPage)) s.perPage = Math.max(4, Math.min(32, Math.round(+o.perPage)));
  if (typeof o.prefix === 'string') s.prefix = o.prefix.replace(/[<>/\\":;?*|=`]/g, '').slice(0, 20);
  if (Number.isFinite(+o.startPage) && +o.startPage >= 1) s.startPage = Math.min(9999, Math.floor(+o.startPage));
  if (typeof o.desc === 'string') s.desc = str(o.desc, 200);
  if (o.macros && typeof o.macros === 'object') for (const k of ['DI', 'DO', 'AI', 'AO']) if (typeof o.macros[k] === 'string' && o.macros[k].trim()) s.macros[k] = str(o.macros[k], 80);
  return s;
}
const validPid = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{1,24}$/.test(s);
/**
 * Geri alınan / yinelenen durum (s) yazılırken, adımın dokunmadığı ve başka sekmede sonradan değişmiş olabilen veriler bugünkü hâliyle (cur) kalır:
 * alarm kuralları ve pids sayfalarının kilidi (onların adımı başka yığındadır). Kilit değişince sayfa özeti de onunla gelir.
 */
export function keepLater(s, cur, pids) {
  const out = s ? clone(s) : cur?.alarmRules ? { ...normalizeState(null), alarmRules: cur.alarmRules } : null;
  if (!out) return null;
  for (const p of out.pages || []) {
    const c = pids.has(p.pid) && cur?.pages?.find((q) => q.pid === p.pid);
    if (c && !!c.locked !== !!p.locked) { p.locked = c.locked; p.hash = c.hash; }
  }
  if (cur?.alarmRules) out.alarmRules = clone(cur.alarmRules); else delete out.alarmRules;
  return out;
}

/** Kalıcı durum (doc.vcPlcPages) doğrulama; alarmRules ham kalır (src/plc/alarms.js normalizeRules doğrular) */
export function normalizeState(o) {
  const st = { v: PP_VERSION, settings: normalizeSettings(o?.settings), pages: [] };
  for (const p of Array.isArray(o?.pages) ? o.pages.slice(0, 4000) : []) {
    if (!p || typeof p !== 'object' || !validPid(p.pid)) continue;
    st.pages.push({
      pid: p.pid, name: str(p.name, 255), pageNo: str(p.pageNo, 16), card: str(p.card, 64), from: Math.max(0, Math.round(+p.from || 0)), to: Math.max(0, Math.round(+p.to || 0)),
      hash: typeof p.hash === 'string' ? p.hash.slice(0, 32) : '', locked: p.locked === true,
    });
  }
  if (Array.isArray(o?.alarmRules)) st.alarmRules = clone(o.alarmRules).slice(0, 200);
  return st;
}
/** Nesne işareti (_plcpg): "pid" (donatı) / "pid!" (kilitli antet) / "pid:kanal" */
export function parseMarker(v) {
  const m = /^([A-Za-z0-9_-]{1,24})(?:(!)|:(\d{1,3}))?$/.exec(typeof v === 'string' ? v : '');
  return m ? { pid: m[1], locked: !!m[2], ch: m[3] == null ? null : +m[3] } : null;
}
export const validMarker = (v) => !!parseMarker(v);
/** Donatı nesnesindeki kart UID'si (_plccard): DXF gidiş-dönüşünde doc.vcPlcPages olmadan sayfa ↔ kart eşlemesi */
export const validCardId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{4,64}$/.test(v);
export const validField = (v) => typeof v === 'string' && /^[A-Z]{2,12}$/.test(v);

// ---------------------------------------------------------------- kanal değerleri

/** Kartın DT'si (kart DT'si geçerliyse o, değilse istasyon DT'si); geçersizse boş */
export function cardDt(m, c) {
  for (const d of [c.dt, stationByUid(m, c.station)?.dt]) { const lv = productLevels(d); if (lv) return '-' + lv.join('.'); }
  return '';
}
/** İstasyon DT'sini kullanan kartın uç öneki: yuva; aynı DT'yi paylaşan kartlar birden çok raftaysa ilk raftan sonrakilerde raf.yuva */
function slotPrefix(m, c) {
  const first = Math.min(...m.cards.filter((x) => x.station === c.station && CARD_KINDS[x.kind].io && !productLevels(x.dt)).map((x) => x.rack));
  return c.rack > first ? `${c.rack}.${c.slot}` : c.slot;
}
/**
 * Atama listesi satırı → makro parametreleri.
 * Kart ucu (BN): noktanın klemens alanı; yoksa kanal no (kart DT'si istasyondan geliyorsa "yuva.kanal", ikinci ve sonraki raflarda "raf.yuva.kanal").
 */
export function channelValues(m, r) {
  const own = !!productLevels(r.card.dt);
  return {
    KANAL: String(r.ch), ADRES: r.address || '', SEMBOL: cut(r.symbol, 40), ACIKLAMA: cut(r.comment, 44), CIHAZ: cut(r.device, 44), SAYFA: r.pageCol || '',
    UC: r.terminal || (own ? String(r.ch) : `${slotPrefix(m, r.card)}.${r.ch}`), KARTDT: cardDt(m, r.card), SINYAL: r.sigType || '', YEDEK: r.spare ? '1' : '',
  };
}
/** Satırın G/Ç makro türü (DIO kartında yönden) */
export const macroKind = (r) => (r.kind === 'DIO' ? (r.dir === 'Q' ? 'DO' : 'DI') : r.kind);

/** Makro seçimi: ayarlardaki ad kütüphanede varsa o, yoksa yerleşik (uyarı) */
export function resolveMacro(kind, settings, library = [], builtins = builtinMacros()) {
  const want = settings?.macros?.[kind];
  if (want) {
    const lc = (s) => String(s ?? '').trim().toLocaleLowerCase('tr');
    const m = (library || []).find((x) => lc(x?.name) === lc(want));
    if (m) return { macro: m, source: 'library' };
    return { macro: builtins[kind], source: 'builtin', warning: t('"{want}" makrosu kütüphanede yok — yerleşik {kind} makrosu kullanıldı', { want, kind }) };
  }
  return { macro: builtins[kind], source: 'builtin' };
}

// ---------------------------------------------------------------- sayfa bölümleme (geometri yok)

/**
 * Kartları sayfa parçalarına böler (geometri üretmez; testler ve önizleme için).
 * @returns {{card, station, from, to, rows: object[]}[]}  from/to: kanal aralığı (dahil)
 */
export function splitPages(m, o = {}) {
  const per = normalizeSettings({ perPage: o.perPage ?? 16 }).perPage;
  const alloc = o.alloc || allocate(m);
  const rows = o.rows || assignmentRows(m, { alloc, devices: o.devices || null });
  const only = o.cards ? new Set(o.cards) : null;
  const out = [];
  for (const c of [...m.cards].sort(cardOrder(m))) {
    if (!CARD_KINDS[c.kind].io || !(c.channels > 0) || (only && !only.has(c.uid))) continue;
    const cr = rows.filter((r) => r.card === c && !r.out);
    for (let i = 0; i < cr.length; i += per) {
      const part = cr.slice(i, i + per);
      out.push({ card: c, station: stationByUid(m, c.station), from: part[0].ch, to: part[part.length - 1].ch, rows: part });
    }
  }
  return out;
}

// ---------------------------------------------------------------- mevcut sayfalar

const paperOf = (md, L) => (typeof md.paperDoc === 'function' ? md.paperDoc(L) : L._doc);
/**
 * Projedeki PLC kart sayfaları ve kilit durumları.
 * @returns {{L, index, pid, rec, hash, locked, reason: ''|'kilit'|'elle', card, from, to}[]}
 */
export function scanPages(md, state = normalizeState(md?.vcPlcPages)) {
  const out = [];
  (md?.layouts || []).forEach((Ly, index) => {
    const pd = paperOf(md, Ly);
    if (!pd) return;
    let pid = validPid(Ly._vcPlcPg) ? Ly._vcPlcPg : null;
    let frameLocked = false, marked = 0, unmarked = 0, mkCard = '', chMin = Infinity, chMax = -Infinity;
    for (const id of pd.order || []) {
      const e = pd.items.get(id)?.e;
      if (!e) continue;
      const mk = parseMarker(e._plcpg);
      if (mk) {
        if (!pid && mk.ch == null) pid = mk.pid;
        if (pid && mk.pid === pid) {
          marked++;
          if (mk.locked) frameLocked = true;
          if (mk.ch == null) { if (!mkCard && validCardId(e._plccard)) mkCard = e._plccard; } else { chMin = Math.min(chMin, mk.ch); chMax = Math.max(chMax, mk.ch); }
        }
      } else if (!(e._cref || e._wno != null || e._vcReport)) unmarked++;
    }
    if (!pid || !marked) return;
    const rec = state.pages.find((r) => r.pid === pid) || null;
    const hash = pageHash(pd);
    let reason = '';
    if (rec?.locked || frameLocked) reason = 'kilit';
    else if (rec?.hash ? rec.hash !== hash : unmarked > 0) reason = 'elle';
    // kayıt yoksa (DXF / DWG yüklemesi) kart ve kanal aralığı nesne işaretlerinden türetilir
    const from = rec ? rec.from : (Number.isFinite(chMin) ? chMin : 0), to = rec ? rec.to : (Number.isFinite(chMax) ? chMax : -1);
    out.push({ L: Ly, index, pid, rec, hash, locked: !!reason, reason, card: rec?.card || mkCard, from, to });
  });
  return onePerPid(out);
}

// ---------------------------------------------------------------- sayfa donatısı

/** Donatı: ızgara (sütun = kanal), antet, kart kutusu + kanal ayraçları, L+ / M hatları, başlık */
export function pageFurniture(o) {
  const out = [];
  const [x0, , x1] = PAGE.rect;
  const n = o.count, per = o.perPage;
  out.push({ ...R(...PAGE.title), layer: ANTET_LAYER });
  out.push(...gridEntities([...PAGE.rect], { cols: per, rows: PAGE.rows }, { band: PAGE.band, textHeight: 2.5 }));
  const [tx0, ty0, , ty1] = PAGE.title;
  out.push({ ...L(300, ty0, 300, ty1), layer: ANTET_LAYER }, { ...L(370, ty0, 370, ty1), layer: ANTET_LAYER });
  const A = (s, x, y, h) => T(s, x, y, h, { layer: ANTET_LAYER, ha: 0 });
  out.push(A(o.desc || '', tx0 + 4, 24, 3.5), A(o.station ? tOut('İstasyon: {station}', { station: o.station }) : '', tx0 + 4, 15, 2.5), A('PLCSAYFA — VoltCAD', 304, 24, 2.5),
    A(tOut('Otomatik üretildi; elle değiştirilen sayfa korunur'), 304, 15, 1.8), A(tOut('Sayfa'), 374, 24, 2.5), A(String(o.pageNo ?? ''), 374, 14, 6));
  // başlık
  const xi0 = x0 + PAGE.band, xi1 = x1 - PAGE.band, cw = (xi1 - xi0) / per;
  out.push(T(o.title || '', xi0 + 2, 280, 3.5, { ha: 0 }), T(o.sub || '', xi0 + 2, PAGE.subY, 2.5, { ha: 0 }));
  // kart kutusu (kullanılan kanallar kadar) ve kanal ayraçları
  const y0 = PAGE.cardY, y1 = PAGE.cardY + PAGE.cardH, xr = xi0 + n * cw;
  out.push(R(xi0, y0, xr, y1));
  for (let i = 1; i < n; i++) out.push(L(xi0 + i * cw, y0, xi0 + i * cw, y0 + 8));
  if (o.cardDt) out.push(T(o.cardDt, xi0 + 2, y1 - 3, 2.5, { ha: 0 }));
  // potansiyel hatları
  for (const [name, dy, type] of [['L+', PAGE.lp, 'DCP'], ['M', PAGE.m, 'DCM']]) {
    const y = y0 + dy;
    out.push(W(xi0, y, xi1, y), potDefEntity(xi0, y, name, type, S, setAttr));
  }
  out.push(T(tOut('Sembol · Açıklama · Cihaz (DT)'), xi0 + 1, y0 - 182, 1.8, { ha: 0 }));
  return out;
}

// ---------------------------------------------------------------- plan

/**
 * Üretim planı (belgeye işlenmez; yalnız yeni paftalar ve kâğıt belgeleri kurulur, eksik bloklar eklenir).
 * @param {object} md  model belgesi (vcPlc: PLC modeli)
 * @param {{model?, settings?, library?, cards?: string[], devices?: Map, force?: boolean}} input
 *   cards: yalnız bu kartlar (UID) yenilenir; öteki kartların sayfaları korunur · force: elle değişmiş sayfalar da yenilenir
 * @param {{pid?: () => string}} opt
 * @returns {{settings, pages, removed, kept, skipped, warnings, state}}
 */
export function planPages(md, input = {}, opt = {}) {
  const m = input.model || md.vcPlc;
  if (!m) throw new Error(t('PLC modeli boş (PLCKART)'));
  const state = normalizeState(md.vcPlcPages);
  const settings = normalizeSettings({ ...state.settings, ...(input.settings || {}) });
  const library = (input.library || []).map((x) => { try { return normalizeMacro(x); } catch { return null; } }).filter(Boolean);
  const builtins = builtinMacros();
  const warnings = [];
  const mkPid = opt.pid || (() => `pp${newUid().replace(/[^A-Za-z0-9]/g, '').slice(0, 12)}`);
  const alloc = allocate(m);
  const rows = assignmentRows(m, { alloc, devices: input.devices || null });
  const scope = input.cards ? new Set(input.cards) : null;
  const cardIds = new Set(m.cards.map((c) => c.uid));
  // mevcut sayfalar: kapsam dışı kartın sayfası korunur; silinmiş kartın sayfası kaldırılır (kilitli değilse)
  const scan = scanPages(md, state);
  const kept = [], removed = [], blocked = new Set();
  for (const p of scan) {
    const inScope = !scope || scope.has(p.card) || (p.card && !cardIds.has(p.card));
    if (!inScope) { kept.push({ ...p, reason: p.reason || 'kapsam' }); continue; }
    if (p.locked && !(input.force && p.reason === 'elle')) {
      kept.push(p);
      if (p.card) blocked.add(p.card);
      warnings.push(p.reason === 'kilit' ? t('{name}: kilitli sayfa korundu — kartın sayfaları yeniden üretilmedi', { name: p.L.name }) : t('{name}: elle değiştirilmiş sayfa korundu — kartın sayfaları yeniden üretilmedi', { name: p.L.name }));
      continue;
    }
    removed.push(p);
  }
  // korunan sayfası olan kartın öteki (kilitsiz) sayfaları da korunur: aynı kart iki kez çizilmesin
  for (let i = removed.length - 1; i >= 0; i--) if (removed[i].card && blocked.has(removed[i].card)) kept.push(...removed.splice(i, 1).map((p) => ({ ...p, reason: 'kart' })));
  const keptCards = new Set(kept.map((p) => p.card).filter(Boolean));
  const parts = splitPages(m, { perPage: settings.perPage, alloc, rows, cards: scope ? [...scope] : null }).filter((p) => !keptCards.has(p.card.uid));
  const skipped = [...blocked].map((uid) => ({ card: uid, reason: t('korunan sayfa') }));
  // ad ve sayfa no: korunan paftalarla çakışmaz
  const removedSet = new Set(removed.map((p) => p.L));
  const data = md.vcRefdes || null;
  const keptLayouts = (md.layouts || []).filter((Ly) => !removedSet.has(Ly));
  const usedNames = new Set(keptLayouts.map((Ly) => Ly.name));
  const usedNos = new Set((md.layouts || []).map((Ly, i) => (removedSet.has(Ly) ? null : String(sheetMeta(data, Ly.name, i).pageNo))).filter(Boolean));
  let n = settings.startPage;
  const usedPids = new Set(kept.map((k) => k.pid));
  if (parts.length) ensurePotBlock(md);
  const pages = [];
  const byCard = new Map();
  for (const p of parts) byCard.set(p.card.uid, (byCard.get(p.card.uid) || 0) + 1);
  const seq = new Map();
  for (const part of parts) {
    while (usedNos.has(String(n)) || usedNames.has(`${settings.prefix}${n}`)) n++;
    const pageNo = String(n), name = `${settings.prefix}${n}`;
    usedNames.add(name); usedNos.add(pageNo); n++;
    let pid;
    do { pid = mkPid(); } while (usedPids.has(pid) || !validPid(pid));
    usedPids.add(pid);
    const c = part.card;
    const k = (seq.get(c.uid) || 0) + 1; seq.set(c.uid, k);
    const total = byCard.get(c.uid);
    const Ly = { name, tab: 0, min: { x: 0, y: 0 }, max: { x: PAGE.W, y: PAGE.H }, entities: [], viewports: [], _vcPlcPg: pid };
    const pd = paperOf(md, Ly);
    const first = part.rows[0], last = part.rows[part.rows.length - 1];
    const range = first.address && last.address ? `${first.address}…${last.address}` : cardRange(c, alloc);
    const furn = pageFurniture({
      pageNo, desc: settings.desc, station: part.station?.name || '', perPage: settings.perPage, count: part.rows.length, cardDt: cardDt(m, c),
      title: `PLC KARTI ${cardLabel(m, c)}${c.dt ? `  ${c.dt}` : ''}${c.comment ? `  — ${cut(c.comment, 60)}` : ''}`,
      sub: tOut('Kanal {from}–{to} · {range}{sigType}{partId} · sayfa {k}/{total}', { from: part.from, to: part.to, range, sigType: c.sigType ? ` · ${c.sigType}` : '', partId: c.partId ? ` · ${c.partId}` : '', k, total }),
    });
    for (const e of furn) { e.uid = newUid(); e._plcpg = pid; if (validCardId(c.uid)) e._plccard = c.uid; pd._insert(e); }
    const xi0 = PAGE.rect[0] + PAGE.band, cw = (PAGE.rect[2] - PAGE.band - xi0) / settings.perPage;
    const chans = [];
    part.rows.forEach((r, i) => {
      const kind = macroKind(r);
      const res = resolveMacro(kind, settings, library, builtins);
      if (!res.macro) { warnings.push(t('{m} kanal {ch}: {kind} makrosu yok', { m: cardLabel(m, c), ch: r.ch, kind })); return; }
      if (res.warning && !warnings.includes(res.warning)) warnings.push(res.warning);
      const values = channelValues(m, r);
      const mac = res.macro;
      const inst = instantiate(mac, { at: { x: xi0 + (i + 0.5) * cw, y: PAGE.cardY }, values, instance: `pc${newUid().replace(/[^A-Za-z0-9]/g, '').slice(0, 10)}` });
      const tpl = new Map(mac.entities.map((it) => [it.ref, it.e]));
      addBlocks(md, [...new Set(inst.entities.filter((e) => e.type === 'INSERT').map((e) => e.name))].filter((nm) => !md.blocks.has(nm)).map((nm) => (mac.blocks?.[nm] ? mac.blocks[nm] : { builtin: nm })));
      inst.entities.forEach((e, j) => {
        e._plcpg = `${pid}:${r.ch}`;
        const src = tpl.get(inst.refs[j]);
        const f = src && (src.type === 'TEXT' || src.type === 'MTEXT') ? /^\{\$([A-Z]{2,12})\}$/.exec(String(src.text ?? '')) : null;
        if (f) e._plcf = f[1];
        pd._insert(e);
      });
      chans.push({ ch: r.ch, key: r.key, kind, address: r.address, symbol: r.symbol, macro: mac.name, values: resolveValues(mac, null, values) });
    });
    pd.reindex?.();
    pages.push({ pid, name, pageNo, L: Ly, pd, card: c.uid, cardLabel: cardLabel(m, c), from: part.from, to: part.to, channels: chans, station: part.station?.name || '' });
  }
  const lostNo = carryWireNumbers(removed.map((p) => ({ pd: paperOf(md, p.L), group: p.card })), pages.map((p) => ({ pd: p.pd, group: p.card })), (e) => { const mk = parseMarker(e._plcpg); return mk ? mk.ch == null ? '' : `#${mk.ch}` : null; });
  if (lostNo) warnings.push(tn('{n} telin numarası yeni sayfaya taşınamadı (devrenin çizimi değişti) — TELNUM ile numaralayın', lostNo));
  return { settings, pages, removed, kept, skipped, warnings, state };
}

// ---------------------------------------------------------------- uygulama (tek geri alma adımı)

/**
 * Planı belgeye işler: kaldırılan / eklenen paftalar, sayfa kayıtları (doc.vcRefdes) ve PLCSAYFA durumu tek geri alma
 * adımıdır (öncü belge opt.lead, yoksa model).
 * @returns {{pages, removed, kept, noop?}}
 */
export function applyPages(md, plan, opt = {}) {
  if (!plan.pages.length && !plan.removed.length) return { pages: [], removed: [], kept: plan.kept.map((p) => p.L.name), noop: true };
  const snap = () => ({ layouts: (md.layouts || []).slice(), tabs: (md.layouts || []).map((Ly) => Ly.tab), refdes: clone(md.vcRefdes), state: clone(md.vcPlcPages) });
  const before = snap();
  const removedSet = new Set(plan.removed.map((p) => p.L));
  const fresh = plan.pages.map((p) => p.L);
  const next = [];
  let inserted = false;
  for (const Ly of md.layouts || []) {
    if (removedSet.has(Ly)) { if (!inserted) { next.push(...fresh); inserted = true; } continue; }
    next.push(Ly);
  }
  if (!inserted) next.push(...fresh);
  // PLC sayfalarının yuvaları sayfa numarası sırasıyla (kullanıcı paftaları yerinde kalır)
  const data0 = md.vcRefdes || null;
  const pageNoOf = new Map(plan.pages.map((p) => [p.L, p.pageNo]));
  for (const k of plan.kept) pageNoOf.set(k.L, String(sheetMeta(data0, k.L.name, (md.layouts || []).indexOf(k.L)).pageNo ?? ''));
  const slots = [];
  next.forEach((Ly, i) => { if (pageNoOf.has(Ly)) slots.push(i); });
  const ordered = slots.map((i) => next[i]).sort((a, b) => natural(pageNoOf.get(a), pageNoOf.get(b)) || natural(a.name, b.name));
  slots.forEach((i, j) => { next[i] = ordered[j]; });
  md.layouts = next;
  md.layouts.forEach((Ly, i) => { Ly.tab = i + 1; });
  const data = ensureData(md);
  const freshNames = new Set(plan.pages.map((p) => p.name));
  for (const p of plan.removed) if (!freshNames.has(p.L.name) && !md.layouts.some((Ly) => Ly.name === p.L.name)) renameSheet(data, p.L.name, null);
  for (const p of plan.pages) {
    setSheet(data, p.name, {
      pageNo: p.pageNo, desc: `${plan.settings.desc} — ${p.cardLabel} k${p.from}–${p.to}`, type: 'multi',
      grid: { cols: plan.settings.perPage, rows: PAGE.rows, rect: [...PAGE.rect] },
    });
  }
  const keptRecs = plan.kept.map((k) => ({ ...(k.rec || { pid: k.pid, name: k.L.name, pageNo: '', card: k.card, from: Math.max(0, k.from ?? 0), to: Math.max(0, k.to ?? 0), hash: k.hash, locked: false }), name: k.L.name, locked: k.reason === 'kilit' ? true : !!k.rec?.locked, hash: k.rec?.hash || k.hash }));
  const newRecs = plan.pages.map((p) => ({ pid: p.pid, name: p.name, pageNo: p.pageNo, card: p.card, from: p.from, to: p.to, hash: pageHash(p.pd), locked: false }));
  const prevState = normalizeState(md.vcPlcPages);
  md.vcPlcPages = { ...prevState, v: PP_VERSION, settings: plan.settings, pages: [...keptRecs, ...newRecs] };
  const after = snap(), keptPids = new Set(plan.kept.map((k) => k.pid));
  const restore = (s) => {
    putPages(md, s, s === before ? after : before);
    const st = keepLater(s.state, md.vcPlcPages, keptPids);
    if (st) md.vcPlcPages = st; else delete md.vcPlcPages;
    try { opt.onChange?.(); } catch (err) { console.warn('PLCSAYFA', err); }
  };
  let lead = opt.lead && opt.lead !== md && !plan.removed.some((p) => p.L._doc === opt.lead) ? opt.lead : md;
  if (lead !== md && !md.layouts.some((Ly) => Ly._doc === lead)) lead = md;
  commitAcross(lead, new Map(), opt.label || t('PLCSAYFA: {pages} sayfa', { pages: plan.pages.length }), { undo: () => restore(before), redo: () => restore(after), journal: { cmd: 'PLCSAYFA' } });
  md.dirty = true;
  try { opt.onChange?.(); } catch (err) { console.warn('PLCSAYFA', err); }
  return { pages: plan.pages.map((p) => ({ name: p.name, pageNo: p.pageNo, card: p.card, from: p.from, to: p.to })), removed: plan.removed.map((p) => p.L.name), kept: plan.kept.map((p) => p.L.name), lead };
}

/** Planla + uygula */
export function generatePages(md, input = {}, opt = {}) {
  const plan = planPages(md, input, opt);
  const res = applyPages(md, plan, opt);
  return { ...res, plan, warnings: plan.warnings, skipped: plan.skipped };
}

// ---------------------------------------------------------------- kilit

/** Sayfayı kilitler / kilidi açar (antet çerçevesi işareti + durum kaydı; tek geri alma adımı) */
export function setPageLock(md, Ly, locked, opt = {}) {
  const pd = paperOf(md, Ly);
  const g = scanPages(md).find((p) => p.L === Ly);
  if (!pd || !g) return false;
  if ((g.reason === 'kilit') === !!locked) return false;
  const frameId = (pd.order || []).find((id) => { const e = pd.items.get(id)?.e; const mk = parseMarker(e?._plcpg); return mk && mk.pid === g.pid && mk.ch == null && e.type === 'LWPOLYLINE' && e.layer === ANTET_LAYER; });
  const had = !!md.vcPlcPages, st = normalizeState(md.vcPlcPages);
  let rec = st.pages.find((r) => r.pid === g.pid);
  const was = rec ? clone(rec) : null;
  if (!rec) { rec = { pid: g.pid, name: Ly.name, pageNo: '', card: g.card, from: Math.max(0, g.from ?? 0), to: Math.max(0, g.to ?? 0), hash: g.hash, locked: false }; st.pages.push(rec); }
  rec.locked = !!locked;
  const changes = [];
  if (frameId != null) {
    const it = pd.items.get(frameId);
    const aft = structuredClone(it.e);
    aft._plcpg = locked ? `${g.pid}!` : g.pid;
    changes.push({ id: frameId, before: structuredClone(it.e), after: aft });
  }
  // kilit açılınca özet, çerçeve işareti "pid!" → "pid" değiştikten SONRAKİ içerikle alınır (yoksa sayfa "elle" kalır)
  if (!locked) {
    const items = new Map(pd.items);
    for (const c of changes) items.set(c.id, { ...items.get(c.id), e: c.after });
    rec.hash = pageHash({ order: pd.order, items });
  }
  const now = clone(rec);
  md.vcPlcPages = st;
  // yalnız bu sayfanın kaydı: adım paftanın yığınındadır, arada başka sekmede yapılan değişiklikler korunur
  const set = (r) => {
    const s = normalizeState(md.vcPlcPages), i = s.pages.findIndex((q) => q.pid === g.pid);
    if (i >= 0) s.pages.splice(i, 1, ...(r ? [clone(r)] : [])); else if (r) s.pages.push(clone(r));
    if (had || s.pages.length) md.vcPlcPages = s; else delete md.vcPlcPages;
    try { opt.onChange?.(); } catch { /* yok */ }
  };
  pd.commit(locked ? t('PLCSAYFA: {name} kilitlendi', { name: Ly.name }) : t('PLCSAYFA: {name} kilidi açıldı', { name: Ly.name }), changes, { undo: () => set(was), redo: () => set(now), journal: { cmd: 'PLCSAYFAKILIT' } });
  md.dirty = true;
  return true;
}

// ---------------------------------------------------------------- denetim yardımcıları

/**
 * Üretilmiş sayfalardaki kanal adresleri (sayfa → [{ch, address, symbol}]) — atama listesiyle karşılaştırma için.
 * Değerler sayfadaki _plcf işaretli metinlerden okunur.
 */
export function pageChannels(md) {
  const out = [];
  for (const p of scanPages(md)) {
    const pd = paperOf(md, p.L);
    const by = new Map();
    for (const id of pd.order || []) {
      const e = pd.items.get(id)?.e;
      const mk = parseMarker(e?._plcpg);
      if (!mk || mk.pid !== p.pid || mk.ch == null || !validField(e._plcf)) continue;
      if (!by.has(mk.ch)) by.set(mk.ch, { ch: mk.ch });
      by.get(mk.ch)[e._plcf] = String(e.text ?? '');
    }
    out.push({ name: p.L.name, pid: p.pid, card: p.card, channels: [...by.values()].sort((a, b) => a.ch - b.ch).map((x) => ({ ch: x.ch, address: x.ADRES ?? '', symbol: x.SEMBOL ?? '', comment: x.ACIKLAMA ?? '', device: x.CIHAZ ?? '' })) });
  }
  return out;
}

export const _internal = { paperOf, validPid };
