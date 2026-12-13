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

export const PROT_VERSION = 1;

/** Kaynak maddeleri (yalnız numara / kısa ad) */
export const PROT_CLAUSE = {
  table411: 'IEC 60364-4-41 Tablo 41.1',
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
  rcdType: 'IEC 60364-5-53 531.3.3 (doğrulanmalı)',
  rcdSel: 'IEC 60364-5-53 KAK seçiciliği; S tipi IEC 61008-1 / 61009-1 (doğrulanmalı)',
  ev: 'IEC 60364-7-722 722.531.3.101; IEC 62955 (RDC-DD)',
  pv: 'IEC 60364-7-712 (evirici beyanı; doğrulanmalı)',
  spd: 'IEC 60364-5-53 534.4 (doğrulanmalı)',
  spdLead: 'IEC 60364-5-53 534.4.8 (doğrulanmalı)',
  spdNeed: 'IEC 60364-4-44 443.4 (doğrulanmalı)',
  uw: 'IEC 60364-4-44 Tablo 443.2',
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
  const k = kind || row.kind || '';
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
  if (!final) return { t: DISTRIBUTION_TIMES[col], col, final: false, clause: col === 'TT' ? PROT_CLAUSE.distTT : PROT_CLAUSE.distTN, text: `dağıtım devresi ya da sınır üstü son devre ${col}: ${DISTRIBUTION_TIMES[col]} s` };
  const row = DISCONNECT_TIMES.find((r) => u <= r.maxU0 + 1e-9) || DISCONNECT_TIMES[DISCONNECT_TIMES.length - 1];
  return { t: row[col], col, final: true, clause: PROT_CLAUSE.table411, text: `son devre ${col}, U0 = ${u} V: ${String(row[col]).replace('.', ',')} s` };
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
    if (normSys(pn?.sys)) r = { sys: normSys(pn.sys), assumed: false, from: 'pano' };
    else if (busSys.has(name)) r = { sys: busSys.get(name), assumed: false, from: 'ağ (bara)' };
    else if (pn?.parent && byName.has(pn.parent) && pn.parent !== name && depth < 50) { const u = of(pn.parent, depth + 1); r = { ...u, from: u.from === 'kabul' ? 'kabul' : `üst pano (${u.from})` }; }
    else if (top) r = { sys: top, assumed: false, from: 'kaynak' };
    else r = { sys: 'TN-S', assumed: true, from: 'kabul' };
    memo.set(name, r);
    return r;
  };
  return (name) => of(name);
}

// ---------------------------------------------------------------- KAK tipi
export const RCD_RANK = { AC: 0, A: 1, F: 2, B: 3 };
export const LOAD_TYPES = {
  general: 'Genel (rezistif / motor)', electronic: 'Elektronik (LED sürücü, BT, ev aletleri)', vfd: 'Frekans çevirici (VFD)',
  ev: 'Elektrikli araç şarjı', pv: 'FV evirici', ups: 'KGK / evirici çıkışı',
};
/** Yük türü: row.loadType (açık) > açıklamadan kestirim > devre türü */
export function loadTypeOf(row) {
  if (row?.loadType && LOAD_TYPES[row.loadType]) return row.loadType;
  const raw = String(row?.desc || '');
  const d = raw.toLocaleLowerCase('tr');
  // "sürücü" tek başına LED sürücüsünü de anlatır (elektronik yük): aydınlatma bağlamında frekans çevirici sayılmaz
  const ledDrv = /led|aydınlatma|aydinlatma|armatür|armatur/.test(d);
  if (/frekans|inverter|invertör|invertor|vfd|hız kontrol|hiz kontrol|soft ?start/.test(d) || (/sürücü|surucu/.test(d) && !ledDrv)) return 'vfd';
  // "ev" Türkçede konut demektir: elektrikli araç kısaltması yalnız büyük harfle yazılmış ayrı sözcük "EV" olarak tanınır
  // (tümü büyük harfli açıklamada "EV PRİZ" konut anlamında olabileceğinden tanınmaz)
  if (/şarj|sarj|elektrikli araç|elektrikli arac|wallbox/.test(d) || (/(^|[^\p{L}\p{N}])EV([^\p{L}\p{N}]|$)/u.test(raw) && /\p{Ll}/u.test(raw))) return 'ev';
  if (/\bfv\b|\bpv\b|güneş|gunes|solar/.test(d)) return 'pv';
  if (/\bkgk\b|\bups\b/.test(d)) return 'ups';
  if (row?.kind === 'aydinlatma' || row?.kind === 'priz' || /bilgisayar|server|sunucu|led/.test(d)) return 'electronic';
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
    ? { type: 'B', alt: null, why: '3 fazlı frekans çevirici düzgün DC kaçak akımı üretebilir', clause: PROT_CLAUSE.rcdType, loadType: lt }
    : { type: 'F', alt: null, why: 'tek fazlı frekans çevirici karma frekanslı kaçak akım üretir', clause: PROT_CLAUSE.rcdType, loadType: lt };
  if (lt === 'ev') return { type: 'B', alt: 'A + 6 mA DC algılama (RDC-DD)', why: 'elektrikli araç şarj noktası DC kaçak akımı üretebilir', clause: PROT_CLAUSE.ev, loadType: lt };
  if (lt === 'pv') return { type: 'B', alt: 'A (evirici DC kaçak üretmediğini beyan ediyorsa)', why: 'galvanik ayrımsız FV evirici DC kaçak akımı üretebilir', clause: PROT_CLAUSE.pv, loadType: lt };
  if (lt === 'ups') return { type: 'A', alt: null, why: 'evirici çıkışı (üretici beyanına bakın)', clause: PROT_CLAUSE.rcdType, loadType: lt };
  return { type: 'A', alt: null, why: lt === 'electronic' ? 'elektronik sürücülü yük darbeli DC kaçak akımı üretebilir' : 'AC tipi yalnız sinüs biçimli kaçak akımı algılar', clause: PROT_CLAUSE.rcdType, loadType: lt };
}
const rcdTypeOf = (t) => (t in RCD_RANK ? t : 'A');

/** Ardışık KAK seçiciliği: üst S tipi ve IΔn üst ≥ 3·IΔn alt */
export function rcdSelectivity(up, down) {
  if (!up || !down) return null;
  const ratio = up.IdN / down.IdN;
  const sOk = !!up.S;
  const rOk = ratio >= 3 - 1e-9;
  return { ok: sOk && rOk, sOk, rOk, ratio, text: `üst ${up.IdN} mA${up.S ? ' S' : ''} / alt ${down.IdN} mA: ${sOk ? 'S tipi' : 'S tipi değil'}, oran ${(+ratio.toFixed(2)).toLocaleString('tr-TR')} ${rOk ? '≥' : '<'} 3` };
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

const nf = (v, d = 2) => (v == null || !isFinite(+v) ? '—' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
const circuitRcd = (c) => (c?.rcd ? { IdN: +c.rcdIdn > 0 ? +c.rcdIdn : 30, type: rcdTypeOf(c.rcdType), S: !!c.rcdS } : null);
const mainRcd = (pn) => (+pn?.mainRcd > 0 ? { IdN: +pn.mainRcd, type: rcdTypeOf(pn.mainRcdType), S: !!pn.mainRcdS } : null);

/**
 * Proje koruma denetimi → ham bulgular [{code, severity, message, clause, fix, refs: {panel, circuit}, key}].
 * @param {{list, source}} project · @param {{net?, settings?}} o
 */
export function protectionCheck(project, { net = null, settings = null } = {}) {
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
      if (!sel.ok) add('PROT.RCDSEL', 'warning', `${pn.name}: ana KAK ${mr.IdN} mA ile üst pano ${par.name} ana KAK'ı arasında seçicilik yok — ${sel.text}`, PROT_CLAUSE.rcdSel, { panel: pn.name }, 'Üst KAK\'ı S tipi (gecikmeli) seçin ve IΔn oranını en az 3 yapın', 'main');
    }
    // TN-C
    if (S.sys === 'TN-C' && mr) add('PROT.TNC_RCD', 'error', `${pn.name}: TN-C bölümünde KAK kullanılamaz (PEN iletkeni ayrılmadan) — ana KAK ${mr.IdN} mA`, PROT_CLAUSE.tnRcd, { panel: pn.name }, 'KAK\'tan önce PEN\'i N ve PE olarak ayırın (TN-C-S)', 'main');
    // IT: yalıtım izleme
    if (S.sys === 'IT' && isRoot && !pn.imd) add('PROT.IT_IMD', 'error', `${pn.name}: IT sistemde yalıtım izleme cihazı (IMD) tanımlı değil`, PROT_CLAUSE.itImd, { panel: pn.name }, 'Pano alanında "Yalıtım izleme" işaretleyin / IMD ekleyin');
    // SPD
    const spd = spdOf(pn);
    if (isRoot) {
      if (!spd && st.spdRequired) add('PROT.SPD_MISSING', 'warning', `${pn.name}: kaynak girişinde aşırı gerilim koruma cihazı (SPD) tanımlı değil${st.lps ? ' — yapıda yıldırımlık var (Tip 1 gerekir)' : ''}`, PROT_CLAUSE.spdNeed, { panel: pn.name }, 'Pano SPD alanlarını doldurun');
      if (spd && st.lps && spd.type !== '1' && spd.type !== '1+2') add('PROT.SPD_TYPE', 'error', `${pn.name}: yapıda yıldırımlık (LPS) var; kaynak girişinde Tip 1 (ya da 1+2) SPD gerekir — tanımlı Tip ${spd.type}`, PROT_CLAUSE.spd, { panel: pn.name }, 'Tip 1 ya da Tip 1+2 SPD seçin');
    }
    if (spd) {
      const Uw = spd.Uw ?? UW_KV[st.uwCat];
      const eff = spdUpEff(spd);
      if (eff == null) add('PROT.SPD_UP', 'unchecked', `${pn.name}: SPD koruma seviyesi Up girilmemiş — Up + bağlantı düşümü ≤ Uw denetlenemedi`, PROT_CLAUSE.spd, { panel: pn.name });
      else if (eff > Uw + 1e-9) add('PROT.SPD_UP', 'error', `${pn.name}: SPD etkin koruma seviyesi Up + ΔU = ${nf(spd.Up)} + ${nf(spd.lead > 0 ? spd.lead * SPD_LEAD_KV_PER_M : 0)} = ${nf(eff)} kV > Uw = ${nf(Uw)} kV`, PROT_CLAUSE.spd, { panel: pn.name }, 'Daha düşük Up\'li SPD seçin, bağlantı iletkenlerini kısaltın ya da cihaz yakınına Tip 3 ekleyin');
      if (spd.lead != null && spd.lead > SPD_LEAD_MAX + 1e-9) add('PROT.SPD_LEAD', 'warning', `${pn.name}: SPD bağlantı iletkenleri toplam boyu ${nf(spd.lead)} m > ${nf(SPD_LEAD_MAX)} m`, PROT_CLAUSE.spdLead, { panel: pn.name }, 'Bağlantıyı kısaltın ya da V (kelvin) bağlantı yapın');
      const UcMin = S.sys === 'IT' ? Math.sqrt(3) * U0 : 1.1 * U0;
      if (spd.Uc != null && spd.Uc < UcMin - 1e-9) add('PROT.SPD_UC', 'error', `${pn.name}: SPD sürekli çalışma gerilimi Uc = ${nf(spd.Uc, 0)} V < ${S.sys === 'IT' ? '√3·U0' : '1,1·U0'} = ${nf(UcMin, 0)} V (${S.sys})`, PROT_CLAUSE.spd, { panel: pn.name }, 'Uc değeri sisteme uygun SPD seçin');
    }
    // devreler
    const rows = Array.isArray(pn.circuits) ? pn.circuits : [];
    let maxNeed = null;
    for (const c of rows) {
      if (!c) continue;
      const refs = { panel: pn.name, circuit: String(c.no ?? '') };
      const r = circuitRcd(c);
      const need = requiredRcdType(c);
      if (r || mr) { const rank = RCD_RANK[need.type]; if (maxNeed == null || rank > RCD_RANK[maxNeed.type]) maxNeed = { ...need, no: c.no }; }
      if (r) {
        if (S.sys === 'TN-C') add('PROT.TNC_RCD', 'error', `${pn.name}/${c.no}: TN-C bölümünde KAK kullanılamaz`, PROT_CLAUSE.tnRcd, refs, 'PEN\'i ayırın (TN-C-S) ya da KAK\'ı kaldırın');
        if (RCD_RANK[r.type] < RCD_RANK[need.type]) add('PROT.RCDTYPE', 'error', `${pn.name}/${c.no}: KAK tipi ${r.type} yetersiz — ${LOAD_TYPES[need.loadType].toLocaleLowerCase('tr')} için en az ${need.type}${need.alt ? ` (ya da ${need.alt})` : ''}: ${need.why}`, need.clause, refs, `KAK tipini ${need.type} yapın`);
        else if (r.type === 'AC') add('PROT.RCDAC', 'warning', `${pn.name}/${c.no}: AC tipi KAK yalnız sinüs biçimli kaçak akımı algılar; elektronik yükte A tipi önerilir`, PROT_CLAUSE.rcdType, refs, 'A tipi KAK seçin');
        if (mr) {
          const sel = rcdSelectivity(mr, r);
          if (!sel.ok) add('PROT.RCDSEL', 'warning', `${pn.name}/${c.no}: ana KAK ile devre KAK'ı arasında seçicilik yok — ${sel.text}`, PROT_CLAUSE.rcdSel, refs, 'Ana KAK\'ı S tipi seçin ve IΔn oranını en az 3 yapın');
        }
        if (S.sys === 'TT') {
          const Ra = +pn.Ra > 0 ? +pn.Ra : null;
          if (Ra == null) add('PROT.TT_RA', 'unchecked', `${pn.name}/${c.no}: TT — topraklayıcı direnci RA girilmemiş, RA·IΔn ≤ 50 V denetlenemedi`, PROT_CLAUSE.ttRcd, refs, 'Pano alanına RA (Ω) girin');
          else if (Ra * r.IdN / 1000 > 50 + 1e-9) add('PROT.TT_RA', 'error', `${pn.name}/${c.no}: TT — RA·IΔn = ${nf(Ra)} Ω × ${nf(r.IdN / 1000, 3)} A = ${nf(Ra * r.IdN / 1000, 1)} V > 50 V`, PROT_CLAUSE.ttRcd, refs, 'RA\'yı düşürün ya da daha küçük IΔn seçin');
        }
      } else if (S.sys === 'TT' && !mr) {
        add('PROT.TT_NORCD', 'warning', `${pn.name}/${c.no}: TT sistemde KAK yok — aşırı akım cihazıyla kesme ancak Zs·Ia ≤ U0 sağlanırsa geçerlidir (genellikle sağlanmaz)`, PROT_CLAUSE.ttOcpd, refs, 'Devreye ya da panoya KAK ekleyin');
      }
      if (S.sys === 'TN-C') {
        const Smin = (c.mat || 'Cu') === 'Al' ? 16 : 10;
        if (+c.S > 0 && +c.S < Smin - 1e-9) add('PROT.TNC_PEN', 'error', `${pn.name}/${c.no}: TN-C bölümünde PEN iletkeni ${c.mat || 'Cu'} ≥ ${Smin} mm² olmalı — kesit ${nf(c.S)} mm²`, PROT_CLAUSE.pen, refs, 'Devreyi TN-S (ayrı N ve PE) yapın ya da kesiti büyütün');
      }
    }
    // ana KAK tipi ↔ alt devrelerin gerektirdiği tip
    if (mr && maxNeed && RCD_RANK[mr.type] < RCD_RANK[maxNeed.type] && RCD_RANK[maxNeed.type] >= RCD_RANK.F) {
      add('PROT.RCDUPTYPE', 'error', `${pn.name}: ana KAK tipi ${mr.type}, alt devre ${maxNeed.no} ${maxNeed.type} tipi gerektiriyor — DC kaçak akımı üst KAK'ı körleştirebilir`, PROT_CLAUSE.rcdType, { panel: pn.name }, `Ana KAK tipini en az ${maxNeed.type} yapın ya da o devreyi ana KAK'ın önünden besleyin`, 'main');
    }
  }
  return out;
}

/** Kural paketi (src/rules.js registerPack). get(): {project?, net?, settings?} — verilmezse kural bağlamı kullanılır */
export function protectionPack(get = null) {
  return {
    id: 'protection', name: 'Koruma (KAK, SPD, sistem tipi)', version: '1', source: 'protection',
    desc: 'KAK tipi ve seçiciliği, TN-C / TT / IT koşulları, SPD tipi, Up ≤ Uw, bağlantı ≤ 0,5 m (IEC 60364-4-41, 5-53, 5-54)',
    rules: [{
      code: 'PROT', scope: 'project', severity: 'warning', clause: 'IEC 60364-4-41 / 5-53 / 5-54',
      title: 'Koruma kuralları (KAK, SPD, sistem tipi)',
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
