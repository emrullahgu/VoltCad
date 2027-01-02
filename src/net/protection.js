// Koruma kural paketi (Dalga 2c-8) — saf mantık, DOM yok. Boyutlandırma motoru: src/net/dimension.js · Arayüz: src/ext/dimension.js
// Belge: docs/features/dimension.md
//
// İçerik:
//   - DISCONNECT_TIMES: IEC 60364-4-41 Tablo 41.1 en büyük kesme süreleri (AC, son devreler) + dağıtım devresi süreleri
//     (411.3.2.3 TN 5 s, 411.3.2.4 TT 1 s). Son devre sınırı: 2017 değişikliği (AMD1:2017 / HD 60364-4-41:2017) prizli son
//     devrelerde In ≤ 63 A, sabit bağlı yüklerde In ≤ 32 A; 2005 baskısı her ikisinde ≤ 32 A (ayar: finalLimit).
//   - Sistem topraklama tipinin pano başına çözümü (pano alanı sys > doc.net bara kaydı > üst pano > kaynak / proje sistemi).
//   - KAK (RCD) tipi seçimi yük türünden: AC < A < F < B. Frekans çevirici (1F → F, 3F → B), elektrikli araç şarjı
//     (B ya da A + 6 mA DC algılama, IEC 60364-7-722 / IEC 62955), FV evirici (B; evirici ayrımı beyan ediyorsa A),
//     elektronik yük (en az A). Ardışık KAK: üst KAK S tipi (gecikmeli) ve IΔn üst ≥ 3·IΔn alt; üst KAK tipi alt devrelerin
//     gerektirdiği tipten düşük olmamalı (DC kaçak akımı üst A tipini körleştirir).
//   - TN-C: KAK kullanılamaz (411.4.5); PEN iletkeni Cu ≥ 10 mm² / Al ≥ 16 mm² (IEC 60364-5-54 543.4.1).
//   - TT: RA·IΔn ≤ 50 V (411.5.3); KAK yoksa uyarı (411.5.2 / 411.5.4).
//   - IT: yalıtım izleme (411.6.3.1); ikinci arıza koşulu boyutlandırma motorunda (dimension.js).
//   - SPD (IEC 60364-5-53 534 / 60364-4-44 443): yıldırımlık (LPS) varsa kaynak girişinde Tip 1; etkin koruma seviyesi
//     Up + bağlantı iletkeni endüktif düşümü (≈ 1 kV/m, kabul) ≤ Uw; bağlantı iletkeni toplam boyu (a + b) ≤ 0,5 m;
//     Uc ≥ 1,1·U0 (TN/TT), IT'de ≥ U (hat gerilimi).
// Madde numaraları standardın baskısına göre değişebilir; "(doğrulanmalı)" ile işaretli olanlar kullanılan baskıda kontrol edilmelidir.
// Standart metni kopyalanmamıştır; tablolar sayısal değer olarak yeniden yazılmıştır.
import { lowerFirst, t, N_, numLocale, localeNum, getLang, decimalSep } from '../i18n.js';
<<<<<<< HEAD
import { parseCableText, coreCount } from '../cabletext.js';
import { rowKey, foldDesc, isLightText, isSpareText, loadTypeText, mentionsSocket, LED_RX } from '../loadwords.js';
=======
import { foldDesc, isLightText, loadTypeText, mentionsSocket, LED_RX } from '../loadwords.js';
import { lacks, matLacks } from '../readmark.js';
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8

export const PROT_VERSION = 1;

/**
 * Hattın PEN iletkeni (IEC 60364-5-54 543.4.1: Cu en az 10, Al en az 16 mm²).
 * sys: hattın beslediği taraftaki sistem. Son devrede yalnız TN-C; pano beslemesinde (up verilir: üst panonun sistemi, '' kaynak, null bilinmiyor)
 * PEN'in ayrıldığı panoya (TN-C-S) ya da TN-C panodan çıkan hat da PEN taşır; damar sayısı 5 (tek fazlı hatta 3) ise N ve PE ayrıdır.
 * Kesit: S_PE; yoksa kablo adının son damarı; ikisi de yoksa bilinmez — faz kesitiyle aynı sayılmaz.
 * @returns {{status: 'ok'|'bad'|'unchecked', Smin: number, S: number|null, mat: string}|null} PEN taşımıyorsa null
 */
export function penCheck(c, sys, up) {
  if (!c || !(sys === 'TN-C' || (up !== undefined && ((sys === 'TN-C-S' && (up === '' || up === 'TN-C')) || (sys === 'TN-S' && up === 'TN-C'))))) return null;
  if (sys !== 'TN-C' && !c.busway) { const n = coreCount(c.cable); if (n >= 5 || n === 3) return null; } // 3 damar: tek fazlı L+N+PE, N ve PE ayrı
  const mat = (c.mat || 'Cu') === 'Al' ? 'Al' : 'Cu', Smin = mat === 'Al' ? 16 : 10, pos = (v) => (+v > 0 ? +v : null);
  if (c.busway) return { status: 'unchecked', Smin, S: null, mat };
  const p = parseCableText(c.cable), pen = pos(c.Spe) ?? (p ? p.Spe ?? p.S : null), known = [pos(c.S), pen].filter((x) => x != null), S = known.length ? Math.min(...known) : null;
  return { status: S != null && S < Smin - 1e-9 ? 'bad' : pen == null ? 'unchecked' : 'ok', Smin, S, mat };
}

/** Kaynak maddeleri (yalnız numara / kısa ad) */
export const PROT_CLAUSE = {
  table411: t('IEC 60364-4-41 Tablo 41.1'),
  distTN: 'IEC 60364-4-41 411.3.2.3',
  distTT: 'IEC 60364-4-41 411.3.2.4',
  finalScope: 'IEC 60364-4-41 411.3.2.2 (AMD1:2017)',
  tnOcpd: 'IEC 60364-4-41 411.4.4',
  tnRcd: 'IEC 60364-4-41 411.4.5',
  ttRcd: 'IEC 60364-4-41 411.5.3',
  ttOcpd: 'IEC 60364-4-41 411.5.4',
  itImd: 'IEC 60364-4-41 411.6.3.1',
  itSecond: 'IEC 60364-4-41 411.6.4',
  pen: 'IEC 60364-5-54 543.4.1',
  rcdType: t('IEC 60364-5-53 531.3.3 (doğrulanmalı)'),
  rcdSel: t('IEC 60364-5-53 KAK seçiciliği; S tipi IEC 61008-1 / 61009-1 (doğrulanmalı)'),
  ev: 'IEC 60364-7-722 722.531.3.101; IEC 62955 (RDC-DD)',
  pv: t('IEC 60364-7-712 (evirici beyanı; doğrulanmalı)'),
  spd: t('IEC 60364-5-53 534.4 (doğrulanmalı)'),
  spdLead: t('IEC 60364-5-53 534.4.8 (doğrulanmalı)'),
  spdNeed: t('IEC 60364-4-44 443.4 (doğrulanmalı)'),
  uw: t('IEC 60364-4-44 Tablo 443.2'),
};

// ---------------------------------------------------------------- Tablo 41.1
/**
 * En büyük kesme süreleri [s] (AC). Bant: 50 V < U0 ≤ 120 V, 120 < U0 ≤ 230, 230 < U0 ≤ 400, U0 > 400 V.
 * (DC sütunları burada kullanılmaz.)
 */
export const DISCONNECT_TIMES = Object.freeze([
  { maxU0: 120, TN: 0.8, TT: 0.3 },
  { maxU0: 230, TN: 0.4, TT: 0.2 },
  { maxU0: 400, TN: 0.2, TT: 0.07 },
  { maxU0: Infinity, TN: 0.1, TT: 0.04 },
]);
/** Dağıtım devresi ve sınır üstü son devre süreleri [s] */
export const DISTRIBUTION_TIMES = Object.freeze({ TN: 5, TT: 1 });

/** Sistem tipinden kesme süresi sütunu: TN-*, IT (açık iletken bölümler birlikte topraklı: TN sütunu; ayrı: TT) */
export const timeColumn = (sys, { itSeparate = false } = {}) => (/^TT/.test(sys || '') ? 'TT' : sys === 'IT' && itSeparate ? 'TT' : 'TN');

/**
 * Son devre mi (Tablo 41.1 kapsamı)? 2017: prizli devrede In ≤ 63 A, diğerlerinde ≤ 32 A; 2005: ≤ 32 A.
 * Tali pano beslemesi (virtual) dağıtım devresidir.
 */
export function isFinalCircuit(row, In, { finalLimit = '2017', kind = null } = {}) {
  if (!row || row.virtual) return false;
  if (!(In > 0)) return true;
  const k = kind || row.kind || (mentionsSocket(row.desc) ? 'priz' : '');
  const lim = finalLimit === '2005' ? 32 : k === 'priz' ? 63 : 32;
  return In <= lim + 1e-9;
}

/**
 * En büyük kesme süresi.
 * @returns {{t: number, col: 'TN'|'TT', final: boolean, clause: string, text: string}}
 */
export function disconnectTime(sys, U0, { final = true, itSeparate = false } = {}) {
  const col = timeColumn(sys, { itSeparate });
  const u = +U0 > 0 ? +U0 : 230;
  if (!final) return { t: DISTRIBUTION_TIMES[col], col, final: false, clause: col === 'TT' ? PROT_CLAUSE.distTT : PROT_CLAUSE.distTN, text: t('dağıtım devresi ya da sınır üstü son devre {col}: {v1} s', { col, v1: DISTRIBUTION_TIMES[col] }) };
  const row = DISCONNECT_TIMES.find((r) => u <= r.maxU0 + 1e-9) || DISCONNECT_TIMES[DISCONNECT_TIMES.length - 1];
  return { t: row[col], col, final: true, clause: PROT_CLAUSE.table411, text: t('son devre {col}, U0 = {u} V: {v1} s', { col, u, v1: String(row[col]).replace('.', decimalSep()) }) };
}

// ---------------------------------------------------------------- sistem tipi
export const SYSTEMS = ['TN-S', 'TN-C', 'TN-C-S', 'TT', 'IT'];
const normSys = (v) => { const s = String(v ?? '').trim().toUpperCase(); return SYSTEMS.includes(s) ? s : ''; };

/**
 * Pano başına sistem topraklama tipi çözücüsü.
 * Öncelik: pano alanı pn.sys > doc.net bara kaydı (buses[].sys) > üst pano > kaynak (grid.earthing) > proje sistemi (net.system)
 * > 'TN-S' (kabul; assumed: true).
 * @param {{list: object[]}} project · @param {object|null} net doc.net (ham ya da normalize)
 * @returns {(name: string) => {sys: string, assumed: boolean, from: string}}
 */
export function earthingResolver(project, net = null) {
  const list = Array.isArray(project?.list) ? project.list : [];
  const byName = new Map(list.map((p) => [p?.name, p]));
  const busSys = new Map();
  for (const b of Array.isArray(net?.buses) ? net.buses : []) { const s = normSys(b?.sys); if (b?.name && s) busSys.set(String(b.name), s); }
  const top = normSys(net?.grid?.earthing) || normSys(net?.system);
  const memo = new Map();
  const of = (name, depth = 0) => {
    if (memo.has(name)) return memo.get(name);
    const pn = byName.get(name);
    let r;
    if (normSys(pn?.sys)) r = { sys: normSys(pn.sys), assumed: false, from: t('pano') };
    else if (busSys.has(name)) r = { sys: busSys.get(name), assumed: false, from: t('ağ (bara)') };
    else if (pn?.parent && byName.has(pn.parent) && pn.parent !== name && depth < 50) { const u = of(pn.parent, depth + 1); r = { ...u, from: u.from === 'kabul' ? 'kabul' : t('üst pano ({from})', { from: u.from }) }; }
    else if (top) r = { sys: top, assumed: false, from: 'kaynak' };
    else r = { sys: 'TN-S', assumed: true, from: 'kabul' };
    memo.set(name, r);
    return r;
  };
  return (name) => of(name);
}

/**
 * Proje kaynağından (şebeke / trafo) başka kaynağın da besleyebildiği panolar: ek kaynağın barası, ona kuplajla bağlı baralar ve bunların tali
 * panoları. FV sayılmaz (şebekeye paralel çalışır; şebekenin kısa devre akımını azaltmaz). net: doc.net (ham ya da normalize)
 * @returns {Map<string, {id: string, name: string}[]>} pano adı → besleyebilen ek kaynaklar
 */
export function altSourceMap(list, net = null) {
  const out = new Map(), low = (s) => String(s ?? '').trim().replace(/^[PN]:/, '').toLocaleLowerCase('tr-TR');
  const L = list.map((p) => [p, low(p?.name), p?.parent ? low(p.parent) : null]); // adlar bir kez katlanır: katlama her pano çiftinde yinelenirse 70 panoda hesabın yarısından uzun sürer
  for (const s of Array.isArray(net?.sources) ? net.sources : []) {
    if (!s?.bus || s.kind === 'pv') continue;
    const q = [low(s.bus)], seen = new Set(q), go = (k) => { if (k && !seen.has(k)) { seen.add(k); q.push(k); } };
    for (let i = 0; i < q.length; i++) {
      for (const [p, name, parent] of L) { if (name === q[i]) out.set(p.name, [...(out.get(p.name) || []), { id: String(s.id), name: s.name || String(s.id) }]); if (parent !== null && parent === q[i]) go(name); }
      for (const c of Array.isArray(net?.couplings) ? net.couplings : []) { if (low(c?.a) === q[i]) go(low(c.b)); else if (low(c?.b) === q[i] && c.dir !== 'a2b') go(low(c.a)); }
    }
  }
  return out;
}
/** Ek kaynağın da besleyebildiği pano adları */
export const altSourcePanels = (list, net = null) => new Set(altSourceMap(list, net).keys());
/**
 * Ek kaynaklardan, otomatik kesmesi KISADEVRE zarfıyla (srcOk: shortcircuit.js) hesaplanmamış olanlar. Boş değilse aşırı akım cihazıyla kesme
 * yalnız proje kaynağı için kanıtlanmıştır: "uygun" verilmez (PANO ve BOYUTLANDIR ortak kuralı). IT'de zarf ikinci arızayı içermez.
 * why: kaynağın neden sayılmadığı (shortcircuit.js srcWhy; IT'de 'IT'), ileti eksik veriyi onunla söyler (panel-level.js loopMissText).
 */
export const altUnproven = (alts, srcOk, sys, srcWhy = null) => (alts || []).filter((s) => sys === 'IT' || !srcOk?.has(s.id)).map((s) => ({ ...s, why: sys === 'IT' ? { k: 'IT' } : srcWhy?.get(s.id) || null }));

// ---------------------------------------------------------------- KAK tipi
export const RCD_RANK = { AC: 0, A: 1, F: 2, B: 3 };
export const LOAD_TYPES = {
  general: t('Genel (rezistif / motor)'), electronic: t('Elektronik (LED sürücü, BT, ev aletleri)'), vfd: t('Frekans çevirici (VFD)'),
  ev: t('Elektrikli araç şarjı'), pv: t('FV evirici'), ups: t('KGK / evirici çıkışı'),
};
// Elektrikli araç şarjını açıkça söyleyen açıklama; "şarj" tek başına telefon, akü, forklift şarjı da olabilir (yalnız tahmin)
const EV_SURE = (d) => /elektrikli arac|wallbox|(?<!\p{L})(?:arac|otomobil|oto)(?!\p{L}*mat).*(?<!\p{L})sarj|(?<!\p{L})sarj.*(?<!\p{L})(?:arac|istasyon)/u.test(d) || (/(?<![\p{L}\p{N}])ev(?![\p{L}\p{N}])/u.test(d) && /(?<!\p{L})sarj|charg/u.test(d) && !NOT_EV.test(d)) || loadTypeText('ev', d);
const NOT_EV = /(?<!\p{L})(?:usb|telefon|tablet|laptop|notebook|supurge|matkap|aku|batarya|sarjli)/u;
const NOT_PV = /guneslik|gunesli(?!\p{L})|gunes kir|solaryum|solarium|kol+ektor|termal|isit|boyler|perde|tente|guneslen|gunes (?:apart|site|sok|cad|mah|otel|okul)/u;
/** Açıklama frekans çeviriciyi adıyla söylüyor ("inverter klima", "sürücü", "hız kontrollü" tahmindir) */
const VFD_SURE = (d) => /frekans(?!metre| olcer)(?<!radyo frekans)|vfd|hiz kontrol (?:cihaz|unite|surucu)/.test(d) || (loadTypeText('vfd', d) && /fre[qk]u?en|frecuen|czestotliw|частот|变频|周波数|주파수|تردد|umrichter|(?<!\p{L})[av]sd(?!\p{L})|falownik/u.test(d));
/** Yük türü kesin mi: alanla (loadType, kalkış yöntemi VFD) ya da açık adla verilmiş. Değilse tür açıklamadan tahmindir, kesin uygunsuzluğa dayanak olmaz */
export function loadTypeSure(row) {
  if ((row?.loadType && LOAD_TYPES[row.loadType]) || row?.start === 'VFD') return true;
  const d = foldDesc(row?.desc), lt = loadTypeOf(row);
  return lt === 'vfd' ? VFD_SURE(d) : lt === 'ev' ? EV_SURE(d) : true;
}
/** PANO ve VERITABLO'daki devre alanı; denetim iletisi bu adı yazar. row.rcd6dc: araç şarjında 6 mA DC algılama (RDC-DD) kullanıcı beyanı */
export const LOAD_TYPE_LABEL = t('Yük türü');
/** Yük türü: row.loadType (açık) > kalkış yöntemi VFD > açıklamadan kestirim > devre türü */
export function loadTypeOf(row) {
  if (row?.loadType && LOAD_TYPES[row.loadType]) return row.loadType;
  if (row?.start === 'VFD') return 'vfd';
  const raw = String(row?.desc || '');
  const d = foldDesc(raw), other = (k) => loadTypeText(k, d); // other: Türkçe dışındaki diller
  // "sürücü" tek başına LED sürücüsünü de anlatır (elektronik yük): aydınlatma bağlamında frekans çevirici sayılmaz
  const ledDrv = isLightText(d);
  const pvWord = /\b[fp]v\b/.test(d) || (/gunes|solar/.test(d) && !NOT_PV.test(d));
  if (pvWord && /inverter|invertor|(?<!c)evirici/.test(d)) return 'pv'; // "PV inverter" frekans çevirici değildir; "solar pompa frekans çevirici" ise öyledir
  if (/frekans(?!metre| olcer)(?<!radyo frekans)|inverter|invertor|vfd|hiz kontrol/.test(d) || (/surucu(?!(?:ler)? (?:kurs|oda|dinlen|bekle|koltuk|kabin|belge))/.test(d) && !ledDrv) || (other('vfd') && !ledDrv)) return 'vfd';
  // Fransızca/İspanyolca "variateur/variador" ışık kısıcısı da olabilir: o da aydınlatma bağlamında sayılmaz
  // "ev" Türkçede konut demektir: elektrikli araç kısaltması yalnız büyük harfle yazılmış ayrı sözcük "EV" olarak tanınır
  // (tümü büyük harfli açıklamada "EV PRİZ" konut anlamında olabileceğinden tanınmaz)
  if (EV_SURE(d) || (/(?<!\p{L})sarj(?!or)/u.test(d) && !NOT_EV.test(d)) || (/(^|[^\p{L}\p{N}])EV([^\p{L}\p{N}]|$)/u.test(raw) && /\p{Ll}/u.test(raw))) return 'ev';
  if (pvWord || other('pv')) return 'pv';
  if (/\bkgk\b|\bups\b/.test(d) || other('ups')) return 'ups';
  if (row?.kind === 'aydinlatma' || row?.kind === 'priz' || /bilgisayar|server|sunucu/.test(d) || LED_RX.test(d) || other('electronic')) return 'electronic';
  return 'general';
}
/**
 * Yük türüne göre en düşük KAK tipi.
 * @returns {{type: 'AC'|'A'|'F'|'B', alt: string|null, why: string, clause: string, loadType: string}}
 */
export function requiredRcdType(row) {
  const lt = loadTypeOf(row);
  const three = row?.phase === '3F';
  if (lt === 'vfd') return three
    ? { type: 'B', alt: null, why: t('3 fazlı frekans çevirici düzgün DC kaçak akımı üretebilir'), clause: PROT_CLAUSE.rcdType, loadType: lt }
    : { type: 'F', alt: null, why: t('tek fazlı frekans çevirici karma frekanslı kaçak akım üretir'), clause: PROT_CLAUSE.rcdType, loadType: lt };
  if (lt === 'ev' && row?.rcd6dc) return { type: 'A', alt: null, why: t('cihazda 6 mA DC algılama var (RDC-DD)'), clause: PROT_CLAUSE.ev, loadType: lt };
  if (lt === 'ev') return { type: 'B', alt: t('A + 6 mA DC algılama (RDC-DD)'), why: t('elektrikli araç şarj noktası DC kaçak akımı üretebilir'), clause: PROT_CLAUSE.ev, loadType: lt };
  if (lt === 'pv') return { type: 'B', alt: t('A (evirici DC kaçak üretmediğini beyan ediyorsa)'), why: t('galvanik ayrımsız FV evirici DC kaçak akımı üretebilir'), clause: PROT_CLAUSE.pv, loadType: lt };
  if (lt === 'ups') return { type: 'A', alt: null, why: t('evirici çıkışı (üretici beyanına bakın)'), clause: PROT_CLAUSE.rcdType, loadType: lt };
  return { type: 'A', alt: null, why: lt === 'electronic' ? t('elektronik sürücülü yük darbeli DC kaçak akımı üretebilir') : t('AC tipi yalnız sinüs biçimli kaçak akımı algılar'), clause: PROT_CLAUSE.rcdType, loadType: lt };
}
/**
 * KAK tipinin kesin alt sınırı: yük türü tahminse ya da cihaz belgesine bağlı bir seçenek varsa (FV: evirici beyanı; araç şarjı: açıklamada yazan
 * 6 mA DC algılama, RDC-DD) yalnız A tipi kesindir; aradaki fark "kontrol edilemedi" olur.
 */
function certainRcdType(row, need) {
  const open = !loadTypeSure(row) || need.loadType === 'pv' || (need.loadType === 'ev' && /rdc|(?<!\d)6 ?ma(?!\p{L})/u.test(foldDesc(row?.desc)));
  return open ? { ...requiredRcdType({ kind: row?.kind, loadType: 'general' }) } : need;
}
const rcdTypeOf = (t) => (t in RCD_RANK ? t : 'A');

/** Ardışık KAK seçiciliği: üst S tipi ve IΔn üst ≥ 3·IΔn alt */
export function rcdSelectivity(up, down) {
  if (!up || !down) return null;
  const ratio = up.IdN / down.IdN;
  const sOk = !!up.S;
  const rOk = ratio >= 3 - 1e-9;
  return { ok: sOk && rOk, sOk, rOk, ratio, text: t('üst {IdN} mA{v1} / alt {IdN2} mA: {v2}, oran {v3} {v4} 3', { IdN: up.IdN, v1: up.S ? ' S' : '', IdN2: down.IdN, v2: sOk ? 'S tipi' : t('S tipi değil'), v3: (+ratio.toFixed(2)).toLocaleString(numLocale()), v4: rOk ? '≥' : '<' }) };
}

// ---------------------------------------------------------------- SPD
/** Darbe dayanım gerilimi Uw [kV] — 230/400 V sistem, aşırı gerilim kategorisi (IEC 60364-4-44 Tablo 443.2) */
export const UW_KV = Object.freeze({ IV: 6, III: 4, II: 2.5, I: 1.5 });
export const SPD_TYPES = ['1', '1+2', '2', '3'];
export const SPD_LEAD_MAX = 0.5; // m — bağlantı iletkenleri toplam boyu (a + b)
export const SPD_LEAD_KV_PER_M = 1; // kV/m — ≈ 1 µH/m × 1 kA/µs (kabul; IEC 60364-5-53 notu, doğrulanmalı)

/** Pano SPD kaydı (yoksa null) */
export function spdOf(pn) {
  const s = pn?.spd;
  if (!s || typeof s !== 'object' || !s.type) return null;
  const type = SPD_TYPES.includes(String(s.type)) ? String(s.type) : '2';
  const num = (v) => (v === '' || v == null || !isFinite(+v) ? null : +v);
  return { type, Up: num(s.Up), Uc: num(s.Uc), lead: num(s.lead), Uw: num(s.Uw) ?? UW_KV[s.cat] ?? null, cat: UW_KV[s.cat] ? s.cat : null };
}
/** Etkin koruma seviyesi Up,eff = Up + ΔU (bağlantı iletkeni) [kV] */
export const spdUpEff = (spd) => (spd?.Up > 0 ? spd.Up + (spd.lead > 0 ? spd.lead * SPD_LEAD_KV_PER_M : 0) : null);

// ---------------------------------------------------------------- denetim
export const PROT_DEFAULTS = Object.freeze({ lps: false, spdRequired: false, finalLimit: '2017', uwCat: 'II' });
export function normalizeProtSettings(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  return { lps: !!o.lps, spdRequired: !!o.spdRequired || !!o.lps, finalLimit: o.finalLimit === '2005' ? '2005' : '2017', uwCat: UW_KV[o.uwCat] ? o.uwCat : 'II' };
}

const nf = (v, d = 2) => (v == null || v === '' || !isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
const circuitRcd = (c) => (c?.rcd ? { IdN: +c.rcdIdn > 0 ? +c.rcdIdn : 30, type: rcdTypeOf(c.rcdType), S: !!c.rcdS, ...(lacks(c, 'rcdType') ? { noType: true } : {}) } : null);
const mainRcd = (pn) => (+pn?.mainRcd > 0 ? { IdN: +pn.mainRcd, type: rcdTypeOf(pn.mainRcdType), S: !!pn.mainRcdS, ...(lacks(pn, 'mainRcdType') ? { noType: true } : {}) } : null);

/**
 * Panonun altındaki bütün tali panoların devreleri: [{no: 'TP1/3', c}]. DC kaçak akımı üst KAK'ların hepsinden geçer; ayırma trafosunu (IT bölümünün sınırı) geçmez.
 * @param {(name) => {sys}} sysOf earthingResolver sonucu
 */
export function rcdDownstream(name, list, sysOf, seen = new Set([name])) {
  const it = (n) => sysOf(n).sys === 'IT';
  return list.filter((p) => p?.name && p.parent === name && !seen.has(p.name) && it(p.name) === it(name) && seen.add(p.name))
    .flatMap((p) => [...(p.circuits || []).map((c, i) => ({ no: `${p.name}/${rowKey(c, i)}`, c })).filter((x) => x.c), ...rcdDownstream(p.name, list, sysOf, seen)]);
}

/**
 * Proje koruma denetimi → ham bulgular [{code, severity, message, clause, fix, refs: {panel, circuit}, key}].
 * @param {{list, source}} project · @param {{net?, settings?, down?}} o down: listede olmayan tali panoların devreleri (rcdDownstream)
 */
export function protectionCheck(project, { net = null, settings = null, down = null, up } = {}) {
  const st = normalizeProtSettings(settings);
  const list = (Array.isArray(project?.list) ? project.list : []).filter((p) => p && p.name);
  const names = new Set(list.map((p) => p.name));
  const sysOf = earthingResolver({ list }, net);
  const out = [];
  const add = (code, severity, message, clause, refs, fix = null, key = '') => out.push({ code, severity, message, clause, fix, refs: { uids: [], panel: refs.panel ?? null, circuit: refs.circuit ?? null, ents: [] }, key });
  for (const pn of list) {
    const S = sysOf(pn.name);
    const U0 = +pn.U1 > 0 ? +pn.U1 : 230;
    const isRoot = !pn.parent || !names.has(pn.parent);
    const mr = mainRcd(pn);
    // pano ana KAK'ı ↔ üst panonun ana KAK'ı (ardışık)
    const par = !isRoot ? list.find((p) => p.name === pn.parent) : null;
    const pr = par ? mainRcd(par) : null;
    if (mr && pr) {
      const sel = rcdSelectivity(pr, mr);
      if (!sel.ok) add('PROT.RCDSEL', 'warning', t('{name}: ana KAK {IdN} mA ile üst pano {name2} ana KAK\'ı arasında seçicilik yok — {text}', { name: pn.name, IdN: mr.IdN, name2: par.name, text: sel.text }), PROT_CLAUSE.rcdSel, { panel: pn.name }, t('Üst KAK\'ı S tipi (gecikmeli) seçin ve IΔn oranını en az 3 yapın'), 'main');
    }
    // TN-C
    if (S.sys === 'TN-C' && mr) add('PROT.TNC_RCD', 'error', t('{name}: TN-C bölümünde KAK kullanılamaz (PEN iletkeni ayrılmadan) — ana KAK {IdN} mA', { name: pn.name, IdN: mr.IdN }), PROT_CLAUSE.tnRcd, { panel: pn.name }, t('KAK\'tan önce PEN\'i N ve PE olarak ayırın (TN-C-S)'), 'main');
    // pano besleme hattının PEN iletkeni
    const fp = penCheck(pn.feeder || {}, S.sys, par ? sysOf(par.name).sys : up === undefined ? '' : up);
    if (fp?.status === 'bad') add('PROT.TNC_PEN', 'error', t('{name}: besleme hattında PEN iletkeni {mat} ≥ {Smin} mm² olmalı — kesit {S} mm²', { name: pn.name, mat: fp.mat, Smin: fp.Smin, S: nf(fp.S) }), PROT_CLAUSE.pen, { panel: pn.name }, t('PEN kesitini büyütün ya da N ve PE\'yi ayrı çekin (5 damarlı kablo)'), 'feeder');
    else if (fp?.status === 'unchecked') add('PROT.TNC_PEN', 'unchecked', t('{name}: besleme hattının PEN kesiti girilmemiş — en az {Smin} mm² {mat} koşulu kontrol edilemedi', { name: pn.name, mat: fp.mat, Smin: fp.Smin }), PROT_CLAUSE.pen, { panel: pn.name }, t('S_PE alanına PEN kesitini ya da damar sayısıyla kablo adını yazın'), 'feeder');
    // IT: yalıtım izleme — IT bölümünün başladığı panoda (kök ya da ayırma trafosuyla TN / TT panodan beslenen)
    if (S.sys === 'IT' && (isRoot || sysOf(pn.parent).sys !== 'IT') && !pn.imd) add('PROT.IT_IMD', 'error', t('{name}: IT sistemde yalıtım izleme cihazı (IMD) tanımlı değil', { name: pn.name }), PROT_CLAUSE.itImd, { panel: pn.name }, t('Pano alanında "Yalıtım izleme" işaretleyin / IMD ekleyin'));
    // SPD
    const spd = spdOf(pn);
    if (isRoot) {
      if (!spd && st.spdRequired) add('PROT.SPD_MISSING', 'warning', t('{name}: kaynak girişinde aşırı gerilim koruma cihazı (SPD) tanımlı değil{v1}', { name: pn.name, v1: st.lps ? t(' — yapıda dış yıldırımlık (YKS) var (Tip 1 gerekir)') : '' }), PROT_CLAUSE.spdNeed, { panel: pn.name }, t('Pano SPD alanlarını doldurun'));
      if (spd && st.lps && spd.type !== '1' && spd.type !== '1+2') add('PROT.SPD_TYPE', 'error', t('{name}: yapıda dış yıldırımlık (YKS) var; kaynak girişinde Tip 1 (ya da 1+2) SPD gerekir — tanımlı Tip {type}', { name: pn.name, type: spd.type }), PROT_CLAUSE.spd, { panel: pn.name }, t('Tip 1 ya da Tip 1+2 SPD seçin'));
    }
    if (spd) {
      const Uw = spd.Uw ?? UW_KV[st.uwCat];
      const eff = spdUpEff(spd);
      if (eff == null) add('PROT.SPD_UP', 'unchecked', t('{name}: SPD koruma seviyesi Up girilmemiş — Up + bağlantı düşümü ≤ Uw kontrol edilemedi', { name: pn.name }), PROT_CLAUSE.spd, { panel: pn.name });
      else if (eff > Uw + 1e-9) add('PROT.SPD_UP', 'error', `${pn.name}: SPD etkin koruma seviyesi Up + ΔU = ${nf(spd.Up)} + ${nf(spd.lead > 0 ? spd.lead * SPD_LEAD_KV_PER_M : 0)} = ${nf(eff)} kV > Uw = ${nf(Uw)} kV`, PROT_CLAUSE.spd, { panel: pn.name }, t('Daha düşük Up\'li SPD seçin, bağlantı iletkenlerini kısaltın ya da cihaz yakınına Tip 3 ekleyin'));
      if (spd.lead != null && spd.lead > SPD_LEAD_MAX + 1e-9) add('PROT.SPD_LEAD', 'warning', t('{name}: SPD bağlantı iletkenleri toplam boyu {lead} m > {SPD_LEAD_MAX} m', { name: pn.name, lead: nf(spd.lead), SPD_LEAD_MAX: nf(SPD_LEAD_MAX) }), PROT_CLAUSE.spdLead, { panel: pn.name }, t('Bağlantıyı kısaltın ya da V (kelvin) bağlantı yapın'));
      const UcMin = S.sys === 'IT' ? Math.sqrt(3) * U0 : 1.1 * U0;
      if (spd.Uc != null && spd.Uc < UcMin - 1e-9) add('PROT.SPD_UC', 'error', t('{name}: SPD sürekli çalışma gerilimi Uc = {Uc} V < {v1} = {UcMin} V ({sys})', { name: pn.name, Uc: nf(spd.Uc, 0), v1: S.sys === 'IT' ? '√3·U0' : '1,1·U0', UcMin: nf(UcMin, 0), sys: S.sys }), PROT_CLAUSE.spd, { panel: pn.name }, t('Uc değeri sisteme uygun SPD seçin'));
    }
    // devreler
    const rows = Array.isArray(pn.circuits) ? pn.circuits : [];
    let maxNeed = null, maxSure = null; // ana KAK: alt devrelerin gerektirebileceği ve kesin gerektirdiği en yüksek tip
    const higher = (a, need, no) => (a == null || RCD_RANK[need.type] > RCD_RANK[a.type] ? { ...need, no } : a);
    for (const [i, c] of rows.entries()) {
      if (!c) continue;
      const no = rowKey(c, i);
      const refs = { panel: pn.name, circuit: no };
      const r = circuitRcd(c);
      const may = requiredRcdType(c), need = certainRcdType(c, may); // may: gerekebilir, need: kesin gerekir
      if (r || mr) { maxNeed = higher(maxNeed, may, no); maxSure = higher(maxSure, need, no); }
      if (r) {
<<<<<<< HEAD
        if (S.sys === 'TN-C') add('PROT.TNC_RCD', 'error', t('{name}/{no}: TN-C bölümünde KAK kullanılamaz', { name: pn.name, no }), PROT_CLAUSE.tnRcd, refs, t('PEN\'i ayırın (TN-C-S) ya da KAK\'ı kaldırın'));
        if (RCD_RANK[r.type] < RCD_RANK[need.type]) add('PROT.RCDTYPE', 'error', t('{name}/{no}: KAK tipi {type} yetersiz — {v1} için en az {type2}{v2}: {why}', { name: pn.name, no, type: r.type, v1: lowerFirst(LOAD_TYPES[need.loadType]), type2: need.type, v2: need.alt ? t(' (ya da {alt})', { alt: need.alt }) : '', why: need.why }), need.clause, refs, t('KAK tipini {type} yapın', { type: need.type }));
        else if (RCD_RANK[r.type] < RCD_RANK[may.type]) add('PROT.RCDTYPE', 'unchecked', t(c.loadType && LOAD_TYPES[c.loadType] ? N_('{name}/{no}: KAK tipi {type} kontrol edilemedi, yük türünü ve cihaz belgesini doğrulayın — {v1} için en az {type2}{v2}: {why}') : N_('{name}/{no}: KAK tipi {type} kontrol edilemedi, pano penceresindeki "{field}" alanından türü seçin ve cihaz belgesini doğrulayın — {v1} için en az {type2}{v2}: {why}'), { field: LOAD_TYPE_LABEL, name: pn.name, no, type: r.type, v1: lowerFirst(LOAD_TYPES[may.loadType]), type2: may.type, v2: may.alt ? t(' (ya da {alt})', { alt: may.alt }) : '', why: may.why }), may.clause, refs);
        else if (r.type === 'AC') add('PROT.RCDAC', 'warning', t('{name}/{no}: AC tipi KAK yalnız sinüs biçimli kaçak akımı algılar; elektronik yükte A tipi önerilir', { name: pn.name, no }), PROT_CLAUSE.rcdType, refs, t('A tipi KAK seçin'));
=======
        if (S.sys === 'TN-C') add('PROT.TNC_RCD', 'error', t('{name}/{no}: TN-C bölümünde KAK kullanılamaz', { name: pn.name, no: c.no }), PROT_CLAUSE.tnRcd, refs, t('PEN\'i ayırın (TN-C-S) ya da KAK\'ı kaldırın'));
        if (r.noType) add('PROT.RCDTYPE', 'unchecked', t('{name}/{no}: KAK tipi çizimden okunamadı ve girilmedi, kontrol edilemedi', { name: pn.name, no: c.no }), PROT_CLAUSE.rcdType, refs);
        else if (RCD_RANK[r.type] < RCD_RANK[need.type]) add('PROT.RCDTYPE', 'error', t('{name}/{no}: KAK tipi {type} yetersiz — {v1} için en az {type2}{v2}: {why}', { name: pn.name, no: c.no, type: r.type, v1: lowerFirst(LOAD_TYPES[need.loadType]), type2: need.type, v2: need.alt ? t(' (ya da {alt})', { alt: need.alt }) : '', why: need.why }), need.clause, refs, t('KAK tipini {type} yapın', { type: need.type }));
        else if (RCD_RANK[r.type] < RCD_RANK[may.type]) add('PROT.RCDTYPE', 'unchecked', t(c.loadType && LOAD_TYPES[c.loadType] ? N_('{name}/{no}: KAK tipi {type} kontrol edilemedi, yük türünü ve cihaz belgesini doğrulayın — {v1} için en az {type2}{v2}: {why}') : N_('{name}/{no}: KAK tipi {type} kontrol edilemedi, pano penceresindeki "{field}" alanından türü seçin ve cihaz belgesini doğrulayın — {v1} için en az {type2}{v2}: {why}'), { field: LOAD_TYPE_LABEL, name: pn.name, no: c.no, type: r.type, v1: lowerFirst(LOAD_TYPES[may.loadType]), type2: may.type, v2: may.alt ? t(' (ya da {alt})', { alt: may.alt }) : '', why: may.why }), may.clause, refs);
        else if (r.type === 'AC') add('PROT.RCDAC', 'warning', t('{name}/{no}: AC tipi KAK yalnız sinüs biçimli kaçak akımı algılar; elektronik yükte A tipi önerilir', { name: pn.name, no: c.no }), PROT_CLAUSE.rcdType, refs, t('A tipi KAK seçin'));
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
        if (mr) {
          const sel = rcdSelectivity(mr, r);
          if (!sel.ok) add('PROT.RCDSEL', 'warning', t('{name}/{no}: ana KAK ile devre KAK\'ı arasında seçicilik yok — {text}', { name: pn.name, no, text: sel.text }), PROT_CLAUSE.rcdSel, refs, t('Ana KAK\'ı S tipi seçin ve IΔn oranını en az 3 yapın'));
        }
        if (S.sys === 'TT') {
          const Ra = +pn.Ra > 0 ? +pn.Ra : null;
          if (Ra == null) add('PROT.TT_RA', 'unchecked', t('{name}/{no}: TT — topraklayıcı direnci RA girilmemiş, RA·IΔn ≤ 50 V kontrol edilemedi', { name: pn.name, no }), PROT_CLAUSE.ttRcd, refs, t('Pano alanına RA (Ω) girin'));
          else if (Ra * r.IdN / 1000 > 50 + 1e-9) add('PROT.TT_RA', 'error', `${pn.name}/${no}: TT — RA·IΔn = ${nf(Ra)} Ω × ${nf(r.IdN / 1000, 3)} A = ${nf(Ra * r.IdN / 1000, 1)} V > 50 V`, PROT_CLAUSE.ttRcd, refs, t('RA\'yı düşürün ya da daha küçük IΔn seçin'));
        }
<<<<<<< HEAD
      } else if (S.sys === 'TT' && !mr) {
        add('PROT.TT_NORCD', 'warning', t('{name}/{no}: TT sistemde KAK yok — aşırı akım cihazıyla kesme ancak Zs·Ia ≤ U0 sağlanırsa geçerlidir (genellikle sağlanmaz)', { name: pn.name, no }), PROT_CLAUSE.ttOcpd, refs, 'Devreye ya da panoya KAK ekleyin');
=======
      } else if (S.sys === 'TT' && !mr && !lacks(c, 'rcd') && !lacks(pn, 'mainRcd')) {
        add('PROT.TT_NORCD', 'warning', t('{name}/{no}: TT sistemde KAK yok — aşırı akım cihazıyla kesme ancak Zs·Ia ≤ U0 sağlanırsa geçerlidir (genellikle sağlanmaz)', { name: pn.name, no: c.no }), PROT_CLAUSE.ttOcpd, refs, 'Devreye ya da panoya KAK ekleyin');
      }
      if (S.sys === 'TN-C' && !matLacks(c)) {
        const Smin = (c.mat || 'Cu') === 'Al' ? 16 : 10;
        if (+c.S > 0 && +c.S < Smin - 1e-9) add('PROT.TNC_PEN', 'error', t('{name}/{no}: TN-C bölümünde PEN iletkeni {v1} ≥ {Smin} mm² olmalı — kesit {S} mm²', { name: pn.name, no: c.no, v1: c.mat || 'Cu', Smin, S: nf(c.S) }), PROT_CLAUSE.pen, refs, t('Devreyi TN-S (ayrı N ve PE) yapın ya da kesiti büyütün'));
>>>>>>> 689be25f5fe4939f9147eb11e9273cee0f7d07b8
      }
      const cp = penCheck(c, S.sys);
      if (cp?.status === 'bad') {
        const { Smin } = cp;
        add('PROT.TNC_PEN', 'error', t('{name}/{no}: TN-C bölümünde PEN iletkeni {v1} ≥ {Smin} mm² olmalı — kesit {S} mm²', { name: pn.name, no, v1: c.mat || 'Cu', Smin, S: nf(cp.S) }), PROT_CLAUSE.pen, refs, t('Devreyi TN-S (ayrı N ve PE) yapın ya da kesiti büyütün'));
      } else if (cp?.status === 'unchecked' && !(isSpareText(c.desc) && !(+c.P > 0))) add('PROT.TNC_PEN', 'unchecked', t('{name}/{no}: PEN kesiti girilmemiş — en az {Smin} mm² {mat} koşulu kontrol edilemedi', { name: pn.name, no, mat: cp.mat, Smin: cp.Smin }), PROT_CLAUSE.pen, refs, t('S_PE alanına PEN kesitini ya da damar sayısıyla kablo adını yazın'));
    }
    // ana KAK tipi ↔ alt devrelerin (tali panolardakiler dahil) gerektirdiği tip
    if (mr) for (const { no, c } of down || rcdDownstream(pn.name, list, sysOf)) { const may = requiredRcdType(c); maxNeed = higher(maxNeed, may, no); maxSure = higher(maxSure, certainRcdType(c, may), no); }
    const low = (q) => !!mr && !!q && RCD_RANK[mr.type] < RCD_RANK[q.type] && RCD_RANK[q.type] >= RCD_RANK.F;
    if (mr?.noType) {
      if (maxNeed && RCD_RANK[maxNeed.type] >= RCD_RANK.F) add('PROT.RCDUPTYPE', 'unchecked', t('{name}: ana KAK tipi çizimden okunamadı ve girilmedi, kontrol edilemedi', { name: pn.name }), PROT_CLAUSE.rcdType, { panel: pn.name }, null, 'main');
    } else if (low(maxSure)) {
      add('PROT.RCDUPTYPE', 'error', t('{name}: ana KAK tipi {type}, alt devre {no} {type2} tipi gerektiriyor — DC kaçak akımı üst KAK\'ı körleştirebilir', { name: pn.name, type: mr.type, no: maxSure.no, type2: maxSure.type }), PROT_CLAUSE.rcdType, { panel: pn.name }, t('Ana KAK tipini en az {type} yapın ya da o devreyi ana KAK\'ın önünden besleyin', { type: maxSure.type }), 'main');
    } else if (low(maxNeed)) {
      add('PROT.RCDUPTYPE', 'unchecked', t('{name}: ana KAK tipi {type} kontrol edilemedi — alt devre {no} {type2} tipi gerektirebilir, o devrenin "{field}" alanından türü seçin ve cihaz belgesini doğrulayın', { field: LOAD_TYPE_LABEL, name: pn.name, type: mr.type, no: maxNeed.no, type2: maxNeed.type }), PROT_CLAUSE.rcdType, { panel: pn.name }, null, 'main');
    }
  }
  return out;
}

/** Cetvel ve rapor sonucuna giren koruma bulgusu: kesin uygunsuzluk, yük türü tahmin olduğu için denetlenemeyen KAK tipi ya da kesiti bilinmeyen PEN. RA·IΔn satır denetimindedir */
export const protCounts = (x) => (x.severity === 'error' && x.code !== 'PROT.TT_RA') || (x.severity === 'unchecked' && (x.code === 'PROT.RCDTYPE' || x.code === 'PROT.RCDUPTYPE' || x.code === 'PROT.TNC_PEN'));

/**
 * Pano cetvelinin kullandığı kesin uygunsuzluklar (TN-C, KAK tipi, IT yalıtım izleme) ve denetlenemeyen KAK tipi (unk: true): PANO, CSV, TESISATDENETIM ve rapor KURALDENETIM ile aynı sonucu verir.
 * row verilirse yalnız o devre, verilmezse yalnız pano düzeyi; down: tali panoların devreleri (rcdDownstream), ana KAK tipi onlara göre de denetlenir. RA·IΔn satırın kendi denetimindedir (PNL.LOOP).
 * @returns {{code: string, text: string, unk?: boolean}[]} text: pano / devre öneki olmadan, arayüz dilinde
 */
export function panelProtErrors(pn, { sys = '', root = true, row = null, down = null, up = root ? '' : null } = {}) {
  if (row?.virtual) return [];
  const no = row ? rowKey(row, 0) : null, q = { ...pn, parent: '', sys: sys || pn.sys, ...(row ? { circuits: [row], mainRcd: '' } : {}) };
  return protectionCheck({ list: [q] }, { down, up }).filter((x) => protCounts(x) && x.refs.circuit === no && (root || x.code !== 'PROT.IT_IMD'))
    .map((x) => { const pre = `${pn.name}${row ? `/${no}` : ''}: `; return { code: x.code, ...(x.severity === 'unchecked' ? { unk: true } : {}), text: x.message.startsWith(pre) ? x.message.slice(pre.length) : x.message }; });
}

/** Kural paketi (src/rules.js registerPack). get(): {project?, net?, settings?} — verilmezse kural bağlamı kullanılır */
export function protectionPack(get = null) {
  return {
    id: 'protection', name: t('Koruma (KAK, SPD, sistem tipi)'), version: '1', source: 'protection',
    desc: t('KAK tipi ve seçiciliği, TN-C / TT / IT koşulları, SPD tipi, Up ≤ Uw, bağlantı ≤ 0,5 m (IEC 60364-4-41, 5-53, 5-54)'),
    rules: [{
      code: 'PROT', scope: 'project', severity: 'warning', clause: 'IEC 60364-4-41 / 5-53 / 5-54',
      title: t('Koruma kuralları (KAK, SPD, sistem tipi)'),
      codes: ['PROT.RCDTYPE', 'PROT.RCDAC', 'PROT.RCDSEL', 'PROT.RCDUPTYPE', 'PROT.TNC_RCD', 'PROT.TNC_PEN', 'PROT.TT_RA', 'PROT.TT_NORCD', 'PROT.IT_IMD', 'PROT.SPD_MISSING', 'PROT.SPD_TYPE', 'PROT.SPD_UP', 'PROT.SPD_LEAD', 'PROT.SPD_UC'],
      check: (t, ctx) => {
        const g = typeof get === 'function' ? (get(ctx) || {}) : {};
        const project = g.project || ctx.project;
        if (!project?.list?.length) return null;
        return protectionCheck(project, { net: g.net !== undefined ? g.net : ctx.doc?.net ?? null, settings: g.settings });
      },
    }],
  };
}
