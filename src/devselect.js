// Cihaz seçimi (CIHAZSEC, SIMARIS/EPLAN araştırması §5.3 E12) — saf mantık, DOM yok.
// Arayüz: src/ext/eplanrules.js · Süzgeç: src/catalog.js functionQuery · Belge: docs/features/eplanrules.md
//
// İşlev gereksinimi (function requirement): bir şema işlevinin ya da pano devresinin cihazdan beklediği elektriksel değerler —
//   rol / tür, anma akımı In (ya da yük akımı Ib → In ≥ Ib), beklenen kısa devre akımı Ik (kesme kapasitesi ≥ Ik), kutup sayısı,
//   eğri, işletme gerilimi Ue, bobin gerilimi Uc (+ AC/DC), yardımcı kontak sayıları (NO / NC), kaçak akım IΔn ve tipi.
// Katalog süzgeci (catalog.js functionQuery) uygun olmayan kayıtları eler; burada kalanlar sıralanır:
//   1. anma akımı payı: seçilen In, istenen değere (Ib ya da In) en yakın olan önde (gereğinden büyük cihaz geride),
//   2. kesme kapasitesi payı: Icu/Icn ≥ Ik koşulunu sağlayanlardan en küçük olan önde (aşırı boyut maliyettir),
//   3. kutup / yardımcı kontak fazlası küçük olan önde, fiyat biliniyorsa ucuz olan önde,
//   4. katman: proje > kullanıcı kütüphanesi > jenerik; "tipik değer" (jenerik) kayıtlar aynı puanda geride.
// Seçim mühendislik kararıdır: liste öneridir; seçilen kaydın kaynağı (jenerik/tipik ya da üretici verisi) her satırda yazılır.
// Kurallar EPLAN "fonksiyon şablonu + teknik veri" fikrinden esinlenmiştir (yalnız fikir; veri / biçim alınmadı).
import { functionQuery, KINDS, recordSummary, breakingCapacity, CIRCUIT_DEVICE_KINDS, groupedNum } from './catalog.js';
import { contactCounts } from './devices.js';
import { getTag } from './devtag.js';
import { t, tc, tn } from './i18n.js';

/** Rol → katalog türleri */
export const ROLES = {
  protect: { label: t('Koruma (devre kesici)'), kinds: ['MCB', 'RCBO', 'MCCB', 'ACB'] },
  mcb: { label: t('Otomatik sigorta'), kinds: ['MCB'] },
  mccb: { label: t('Kompakt / açık tip şalter'), kinds: ['MCCB', 'ACB'] },
  rcd: { label: t('Kaçak akım koruması'), kinds: ['RCD', 'RCBO'] },
  fuse: { label: t('Sigorta'), kinds: ['FUSE'] },
  contactor: { label: t('Kontaktör / röle'), kinds: ['CONTACTOR'] },
  spd: { label: t('Parafudr'), kinds: ['SPD'] },
};
export const ROLE_KEYS = Object.keys(ROLES);
/** Gereksinim alanları (diyalog ve doğrulama): [anahtar, etiket, birim] */
export const REQ_FIELDS = [
  ['In', t('Anma akımı In'), 'A'], ['Ib', t('Yük akımı Ib (In ≥ Ib)'), 'A'], ['Ik_kA', t('Beklenen kısa devre Ik'), 'kA'], ['poles', t('Kutup'), ''],
  ['curve', tc('açma', 'Eğri'), ''], ['Ue', t('İşletme gerilimi Ue'), 'V'], ['Uc', t('Bobin gerilimi Uc'), 'V'], ['UcType', t('Bobin akım türü'), ''],
  ['NO', t('Yardımcı NO (en az)'), ''], ['NC', t('Yardımcı NC (en az)'), ''], ['IdN', t('Kaçak akım IΔn'), 'mA'], ['rcdType', t('KAK tipi'), ''],
];
/** Şema özniteliği adları (işlevin ana sembolünde): bobin gerilimi, anma / yük akımı, kısa devre akımı */
export const ATTR = { Uc: ['UC', 'BOBIN', 'BOBINGERILIMI', 'COIL'], In: ['IN', 'ANMA'], Ib: ['IB', 'YUK'], Ik: ['IK', 'IKMAX'] };

const num = (v, key) => {
  if (v == null || v === '') return null;
  if (typeof v !== 'number' && !/\d/.test(String(v))) return null;
  if (typeof v !== 'number') {
    const m = /^\s*(\d+(?:[.,]\d+)*)\s*(k|m)?[av]?\s*$/i.exec(v), kA = key === 'Ik_kA'; // "1.250 A" 1250 A'dır; Ik "6000 A" 6 kA, "6,000 kA" 6 kA
    const x = m && (kA && !(!m[2] && /a\s*$/i.test(v)) ? null : groupedNum(m[1]));
    if (x != null) return kA ? x / 1000 : x;
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.').replace(/[^\d.eE+-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

/**
 * Bobin gerilimi metni → {Uc, UcType}: "24VDC", "24 V DC", "24V=", "230VAC", "230 V~", "AC 230", "110 V AC/DC"; anlaşılamazsa null.
 */
export function parseCoilVoltage(s) {
  const t = String(s ?? '').trim().toUpperCase().replace(/\s+/g, '');
  if (!t) return null;
  const m = /(\d+(?:[.,]\d+)?)/.exec(t);
  if (!m) return null;
  const Uc = +m[1].replace(',', '.');
  if (!(Uc > 0)) return null;
  let UcType = null;
  if (/AC\/?DC|UC|ACDC/.test(t)) UcType = 'ACDC';
  else if (/DC|=|GS/.test(t)) UcType = 'DC';
  else if (/AC|~|AA/.test(t)) UcType = 'AC';
  return { Uc, UcType };
}

/** Gereksinimi kanonik biçime getirir (kopya): sayılar sayıya, rol → tür listesi, boş alanlar atılır */
export function normalizeRequirement(o = {}) {
  const r = {};
  const role = o.role && ROLES[o.role] ? o.role : null;
  if (role) r.role = role;
  const kinds = o.kind ? [].concat(o.kind).map((k) => String(k).trim().toUpperCase()).filter((k) => KINDS[k]) : role ? ROLES[role].kinds : null;
  if (kinds?.length) r.kind = kinds;
  for (const k of ['In', 'Ib', 'Ik_kA', 'Ue', 'Uc', 'NO', 'NC', 'IdN']) { const n = num(o[k], k); if (n != null && n >= 0) r[k] = n; }
  if (Array.isArray(o.poles)) { const l = o.poles.map(num).filter((x) => x >= 1 && x <= 4); if (l.length) r.poles = l.length === 1 ? l[0] : l; }
  else { const p = num(o.poles); if (p >= 1 && p <= 4) r.poles = Math.round(p); }
  if (o.polesMin) r.polesMin = true;
  if (o.curve) r.curve = String(o.curve).trim().toUpperCase().slice(0, 2);
  if (o.UcType) { const t = String(o.UcType).toUpperCase(); if (['AC', 'DC', 'ACDC'].includes(t)) r.UcType = t; }
  if (o.rcdType) r.rcdType = String(o.rcdType).trim().toUpperCase();
  for (const k of ['layer', 'sourceType']) if (o[k]) r[k] = String(o[k]);
  return r;
}

/** Gereksinimin tek satırlık Türkçe özeti */
export function requirementText(req) {
  const r = normalizeRequirement(req);
  const p = [];
  if (r.kind) p.push(r.kind.join('/'));
  if (r.poles != null) p.push(Array.isArray(r.poles) ? `${r.poles.join('/')}P` : `${r.poles}P${r.polesMin ? '+' : ''}`);
  if (r.curve) p.push(t('eğri {c}', { c: r.curve }));
  if (r.In != null) p.push(`In ${r.In} A`);
  if (r.Ib != null) p.push(`Ib ${r.Ib} A`);
  if (r.Ik_kA != null) p.push(`Ik ${r.Ik_kA} kA`);
  if (r.Ue != null) p.push(`Ue ${r.Ue} V`);
  if (r.Uc != null || r.UcType) p.push(t('bobin {u} V {type}', { u: r.Uc ?? '', type: r.UcType === 'ACDC' ? 'AC/DC' : r.UcType || '' }).replace(/\s+/g, ' ').trim());
  if (r.NO) p.push(`${r.NO} NO`);
  if (r.NC) p.push(`${r.NC} NC`);
  if (r.IdN != null) p.push(`IΔn ${r.IdN} mA`);
  if (r.rcdType) p.push(t('tip {type}', { type: r.rcdType }));
  return p.join(', ') || t('gereksinim yok');
}

const LAYER_BONUS = { project: 3, user: 2, generic: 0 };
/**
 * Süzgeçten geçen adaylara puan verir ve sıralar (yüksek puan önde). Her adaya {score, reasons: [metin]} eklenir.
 * Puan bileşenleri (yalnız sıralama içindir; mühendislik doğrulaması değildir):
 *   akım payı  −100 · (In/ref − 1)        ref = Ib (yoksa In); tam eşleşme 0
 *   kesme payı −15 · log2(Icap / Ik)      Ik verilmişse; Icap = Ik → 0
 *   fazlalar   −10 · (kutup fazlası) − 4 · (yardımcı kontak fazlası)
 *   fiyat      −0,01 · fiyat (yalnız fiyatı bilinen kayıtlar arasında ayırt edici)
 *   katman     +3 proje, +2 kullanıcı; tipik (jenerik) değer −1
 */
export function rankCandidates(cands, req = {}) {
  const r = normalizeRequirement(req);
  const ref = r.Ib ?? r.In ?? null;
  for (const c of cands) {
    const el = c.rec.electrical || {};
    const reasons = [];
    let s = 1000;
    if (ref != null && c.In > 0) { const m = c.In / ref - 1; s -= 100 * Math.max(0, m); if (m > 1e-9) reasons.push(t('akım payı %{pct}', { pct: Math.round(m * 100) })); }
    const Icap = c.Icap ?? breakingCapacity(c.rec);
    if (r.Ik_kA > 0 && Icap > 0) { const m = Math.log2(Icap / r.Ik_kA); s -= 15 * Math.max(0, m); if (Icap > r.Ik_kA * 1.0001) reasons.push(t('kesme kapasitesi {cap} kA ({ik} kA yeterli)', { cap: Icap, ik: r.Ik_kA })); }
    const want = Array.isArray(r.poles) ? Math.min(...r.poles) : r.poles;
    if (want != null && el.poles > want) { s -= 10 * (el.poles - want); reasons.push(tn('{n} fazla kutup', el.poles - want)); }
    const extra = Math.max(0, (el.auxNO || 0) - (r.NO || 0)) + Math.max(0, (el.auxNC || 0) - (r.NC || 0));
    if ((r.NO != null || r.NC != null) && extra) { s -= 4 * extra; reasons.push(tn('{n} fazla yardımcı kontak', extra)); }
    const price = +c.rec.commercial?.price;
    if (price > 0) s -= 0.01 * price;
    s += LAYER_BONUS[c.layer] || 0;
    if (c.rec.source?.typical) { s -= 1; reasons.push(t('tipik değer (jenerik)')); }
    c.score = Math.round(s * 1000) / 1000;
    c.reasons = reasons;
  }
  return cands.sort((a, b) => b.score - a.score || (a.In ?? 0) - (b.In ?? 0) || a.rec.id.localeCompare(b.rec.id, 'tr'));
}

/**
 * Seçim: süz + sırala. entries: CatalogStore.entries() ya da kayıt dizisi.
 * Dönüş: {req, results: [{rec, layer, In, Icap, checks, score, reasons, summary}], rejected: [{rec, layer, fails}], total}
 * rejected: denetimden kalanlar — tür verilmişse o türler, verilmemişse anma akımı olan cihazlar (kablo hariç); en çok 50 ("neden
 * listede yok" açıklaması için).
 */
export function selectDevices(entries, req = {}, { limit = 0 } = {}) {
  const r = normalizeRequirement(req);
  const all = functionQuery(entries, r, { strict: false });
  const ok = all.filter((x) => x.ok);
  rankCandidates(ok, r);
  for (const x of ok) x.summary = recordSummary(x.rec);
  const rejected = all.filter((x) => !x.ok && (r.kind || (x.rec.electrical?.In?.length && x.rec.kind !== 'CABLE'))).slice(0, 50).map((x) => ({ rec: x.rec, layer: x.layer, fails: x.fails }));
  return { req: r, results: limit > 0 ? ok.slice(0, limit) : ok, rejected, total: all.length };
}

/** En sık başarısız olan denetimler: [{key, n}] (sonuç boşsa kullanıcıya hangi gereksinimin çok sıkı olduğunu söyler) */
export function failStats(rejected) {
  const m = new Map();
  for (const x of rejected || []) for (const f of x.fails) m.set(f.key, (m.get(f.key) || 0) + 1);
  return [...m].map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n);
}

// ---------------------------------------------------------------- gereksinim türetme

const tagOf = (e, names) => { for (const n of names) { const v = getTag(e, n); if (v != null && String(v).trim()) return String(v).trim(); } return null; };

/**
 * Şema cihazından gereksinim (src/devices.js buildDevices cihazı). Ana işleve göre:
 *   bobin (coil) → kontaktör: kutup = max(KONTAKLAR kapasitesi, çizilmiş ana kontak sayısı); NO / NC = kapasite ile çizilmiş
 *     yardımcı kontakların büyüğü; değişken (CO) kontak hem bir NO hem bir NC sayılır; bobin gerilimi UC özniteliğinden.
 *   açtırıcı (trip) → koruma: kutup = ana (güç) kontağı sayısı; In / Ik öznitelikleri (IN, IK).
 * Desteklenmeyen işlev: {req: null, reason}.
 */
export function requirementFromDevice(dev) {
  if (!dev) return { req: null, reason: t('Cihaz yok') };
  const main = dev.main;
  if (!main) return { req: null, reason: t('{dev}: ana işlev (bobin / açtırıcı) yok', { dev: dev.full || dev.dt || '?' }) };
  const used = contactCounts(dev);
  const cap = dev.capacity || { power: 0, no: 0, nc: 0, co: 0 };
  const e = main.e;
  const req = {};
  const In = num(tagOf(e, ATTR.In)), Ib = num(tagOf(e, ATTR.Ib)), Ik = num(tagOf(e, ATTR.Ik), 'Ik_kA');
  if (In != null) req.In = In;
  if (Ib != null) req.Ib = Ib;
  if (main.kind === 'coil') {
    req.role = 'contactor';
    const poles = Math.max(cap.power || 0, used.power || 0);
    if (poles) req.poles = poles;
    const co = Math.max(cap.co || 0, used.co || 0);
    const NO = Math.max(cap.no || 0, used.no || 0) + co, NC = Math.max(cap.nc || 0, used.nc || 0) + co;
    if (NO) req.NO = NO;
    if (NC) req.NC = NC;
    const u = parseCoilVoltage(tagOf(e, ATTR.Uc));
    if (u) { req.Uc = u.Uc; if (u.UcType) req.UcType = u.UcType; }
  } else if (main.kind === 'trip') {
    req.role = 'protect';
    const poles = Math.max(cap.power || 0, used.power || 0);
    if (poles) req.poles = poles;
    if (Ik != null) req.Ik_kA = Ik;
  } else return { req: null, reason: t('{dev}: {fn} için katalog seçimi yok (bobinli cihaz ya da açtırıcı seçin)', { dev: dev.full || dev.dt, fn: main.def?.label || main.kind }) };
  return { req: normalizeRequirement(req), reason: '', target: main };
}

/**
 * Pano devresinden gereksinim (src/panel.js devre satırı): MCB (KAK'lı devrede RCBO da), 3F → 3 kutup, tek faz → 1 ya da 2 kutup,
 * In (sabitse), Ib (hesaplanan akım: o.Ib ya da c.I), eğri, Ik (o.Ik_kA: devre başındaki en büyük kısa devre akımı).
 */
export function requirementFromCircuit(c, o = {}) {
  if (!c) return { req: null, reason: t('Devre yok') };
  const req = { kind: c.rcd ? ['MCB', 'RCBO'] : ['MCB'], poles: c.phase === '3F' ? 3 : [1, 2] };
  if (+c.In > 0) req.In = +c.In;
  const Ib = num(o.Ib ?? c.I);
  if (Ib > 0) req.Ib = Ib;
  if (c.curve) req.curve = c.curve;
  if (num(o.Ik_kA) > 0) req.Ik_kA = num(o.Ik_kA);
  return { req: normalizeRequirement(req), reason: '' };
}

/** Uygulanabilir türler: devreye yalnız devre koruması (catalog.js CIRCUIT_DEVICE_KINDS) uygulanır */
export const canApplyToCircuit = (rec) => CIRCUIT_DEVICE_KINDS.includes(rec?.kind);

/** Sonuç satırı metni (komut satırı / rapor): "gen-mcb-3p-c-6ka — In 16 A — 3P, C, 6–63 A, 6 kA" */
export function resultText(x) {
  return [x.rec.id, x.In != null ? `In ${x.In} A` : '', x.summary || recordSummary(x.rec)].filter(Boolean).join(' — ');
}

const KIND_WORDS = {
  MCB: 'mcb', OTOMAT: 'mcb', OTOMATIK: 'mcb', SIGORTAOTOMATIK: 'mcb', MCCB: 'mccb', KOMPAKT: 'mccb', ACB: 'mccb', SALTER: 'protect', KESICI: 'protect',
  KONTAKTOR: 'contactor', KONTAKTÖR: 'contactor', CONTACTOR: 'contactor', ROLE: 'contactor', RÖLE: 'contactor', RCD: 'rcd', KAK: 'rcd', RCCB: 'rcd', RCBO: 'rcd',
  SIGORTA: 'fuse', FUSE: 'fuse', PARAFUDR: 'spd', SPD: 'spd',
};
/**
 * Komut satırı gereksinimi (-CIHAZSEC): "3p 16a 6ka c", "kontaktor 3p ib=20 24vdc 1no 1nc", "rcd 4p 40a 30ma tip a".
 * Belirteçler: Np kutup · NNa anma akımı · ib=NN yük akımı · NNka kısa devre · NNma IΔn · NNv(ac|dc) bobin · Nno / Nnc
 * yardımcı kontak · B/C/D eğri · tür sözcüğü (mcb, mccb, şalter, kontaktör, kak, sigorta, parafudr) · "tip a" KAK tipi · ue=400.
 * Ekli olmayan gerilim ("400v") tür kontaktör / röle ise bobin gerilimi Uc, değilse işletme gerilimi Ue sayılır. Sayı ile birim
 * arasında boşluk olabilir ("16 A", "6 kA"). Türkçe harfler katlanır (şalter = salter). Anlaşılmayan belirteçler unknown dizisine yazılır.
 */
export function parseRequirementText(text, unknown = []) {
  const r = {};
  const raw = String(text ?? '').toLocaleUpperCase('tr').replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ç/g, 'C').replace(/Ğ/g, 'G')
    .replace(/Ö/g, 'O').replace(/Ü/g, 'U').replace(/,(?=\d+(?:P|NO|NA|NC|NK)(?![A-Z\d]))/g, ' ') // tam sayı isteyen birimden önceki virgül ayraçtır ("16,3P")
    .replace(/(^|[\s,;])([BCDKZ]\d+),(?=\d+(?:[.,]\d+)?\s*(?:KA|MA|V))/g, '$1$2 ') // "C16,6KA": eğri + anma akımı, sonra kesme
    .split(/[\s;]+|(?<!\d),|,(?!\d)/).filter(Boolean); // rakamlar arasındaki virgül ondalıktır ("6,5KA")
  // "16 A", "6 kA", "230 V AC" → tek belirteç (sayı + ayrı yazılmış birim)
  const toks = [];
  for (let i = 0; i < raw.length; i++) {
    let t = raw[i];
    if (/^(?:I[BK][=:]?|UE[=:]?)?\d+(?:[.,]\d+)*$/.test(t) && /^(A|KA|MA|P|V|VAC|VDC|NO|NA|NC|NK)$/.test(raw[i + 1] || '')) t += raw[++i];
    if (/^\d+(?:[.,]\d+)*V$/.test(t) && /^(AC|DC|UC|AC\/DC)$/.test(raw[i + 1] || '')) t += raw[++i];
    toks.push(t);
  }
  const bareV = []; // AC/DC eki olmayan gerilim: tür kontaktör / röle ise bobin (Uc), değilse işletme gerilimi (Ue)
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    let m, v;
    if ((m = /^([1-4])P$/.exec(t))) r.poles = +m[1];
    else if ((m = /^IB[=:]?(\d+(?:[.,]\d+)*)A?$/.exec(t)) && (v = groupedNum(m[1])) != null) r.Ib = v;
    else if ((m = /^UE[=:]?(\d+(?:[.,]\d+)*)V?$/.exec(t)) && (v = groupedNum(m[1])) != null) r.Ue = v;
    else if ((m = /^IK[=:]?(\d+(?:[.,]\d+)?)(KA)?$/.exec(t))) r.Ik_kA = +m[1].replace(',', '.');
    else if ((m = /^(\d+(?:[.,]\d+)?)KA$/.exec(t))) r.Ik_kA = +m[1].replace(',', '.');
    else if ((m = /^(\d+(?:[.,]\d+)?)MA$/.exec(t))) r.IdN = +m[1].replace(',', '.');
    else if ((m = /^(\d+(?:[.,]\d+)*)A$/.exec(t)) && (v = groupedNum(m[1])) != null) r.In = v;
    else if ((m = /^([BCDKZ])(\d+(?:[.,]\d+)*)A?$/.exec(t)) && (v = groupedNum(m[2])) != null) { r.curve = m[1]; r.In = v; }
    else if ((m = /^([BCDKZ])$/.exec(t))) r.curve = m[1];
    else if ((m = /^(\d+)(NO|NA)$/.exec(t))) r.NO = +m[1];
    else if ((m = /^(\d+)(NC|NK)$/.exec(t))) r.NC = +m[1];
    else if ((m = /^(\d+(?:[.,]\d+)*)V$/.exec(t)) && (v = groupedNum(m[1])) != null) bareV.push(v);
    else if (/^\d+(?:[.,]\d+)?V/.test(t)) { const u = parseCoilVoltage(t); if (u) { r.Uc = u.Uc; if (u.UcType) r.UcType = u.UcType; } }
    else if ((t === 'TIP' || t === 'TYPE') && /^(AC|A|F|B)$/.test(toks[i + 1] || '')) r.rcdType = toks[++i];
    else if (KIND_WORDS[t]) r.role = KIND_WORDS[t];
    else unknown.push(t);
  }
  for (const v of bareV) {
    if (r.role === 'contactor' && r.Uc == null) r.Uc = v;
    else if (r.Ue == null) r.Ue = v;
  }
  return normalizeRequirement(r);
}
