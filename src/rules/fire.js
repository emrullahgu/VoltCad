// Kural paketi "fire": güvenlik servisi (acil aydınlatma, yangın pompası, duman kontrolü, yangın alarmı, itfaiye asansörü)
// devrelerinde yangına dayanıklı kablo / bara kanalı sınıfı — saf mantık, DOM yok.
// Paket src/ext/busbar.js tarafından kaydedilir (registerFirePack). Belge: docs/features/busbar.md · Testler: tests/busway.test.js
// Kaynak: SIMARIS/EPLAN araştırması §5.3 S13 (yangında fonksiyon dayanımı); Dalga 3 planı "busbar".
//
// Proje kuralı KULLANICI verisidir (project.ext.fire): hangi güvenlik servisinin hangi en az dayanım süresini ve sistem (E)
// sınıfını istediği yürürlükteki yönetmelikten (ör. Binaların Yangından Korunması Hakkında Yönetmelik) proje sahibince girilir.
// Program süre değeri DAĞITMAZ; kural yoksa yalnız "güvenlik devresinde bir yangın dayanım sınıfı tanımlı olmalı" denetlenir.
//
// Sınıf gösterimi (satır alanı `fireClass`, bara kanalında `busway.fireClass`, S13 biçiminde `fe.class`):
//   PHnn  — kablo, EN 50200 / IEC 60331 türü devre bütünlüğü deneyi (nn dakika)       → kablo sınıfı
//   FEnnn — kablo, IEC 60331 yalıtım bütünlüğü (ör. FE180)                             → kablo sınıfı
//   Pnn   — kablo, EN 50577 (ör. P60)                                                  → kablo sınıfı
//   Enn   — sistem (kablo + taşıyıcı) fonksiyon dayanımı, DIN 4102-12 (ör. E30, E90)    → sistem sınıfı
//   Birden çok sınıf "/", ",", "+" ile yazılabilir (ör. "PH120/E90").
// Yangın bölgesinde sıcak iletken (S13): fe: {Lfire m, thetaFire °C} → iki parçalı direnç
//   R = R20·[(L − Lf)·(1 + α(θref − 20)) + Lf·(1 + α(θf − 20))]/L  → ΔU kabloyla aynı bağıntıdan (calc.js voltageDrop, eşdeğer k)
import { findingId, registerPack, getPack } from '../rules.js';
import { voltageDrop, K } from '../calc.js';
import { ALPHA20 } from '../losses.js';
import { dropSegment } from '../net/busway.js';
import { classify } from '../demand.js';
import { rowKey, foldDesc } from '../loadwords.js';
import { t, numLocale, localeNum } from '../i18n.js';

export const FIRE_KEY = 'fire';

export const FIRE_CODES = {
  'YANGIN.KABLO': { severity: 'error', title: t('Güvenlik servisi devresinde yangına dayanıklı kablo / bara sınıfı yok'), clause: t('IEC 60364-5-56:2018 md. 560.8 (güvenlik servisi devreleri yangında çalışmayı sürdürmeli); proje kuralı'), fix: t('YANGINKURAL penceresindeki "Güvenlik servisi devreleri" tablosunda "Sınıf" alanına kablonun yangın dayanım sınıfını yazın (ör. PH90, E30); kablonun sınıfı yoksa yangına dayanıklı kablo / bara kanalı seçin') },
  'YANGIN.SINIF': { severity: 'error', title: t('Yangın dayanım süresi proje kuralının altında'), clause: t('Proje kuralı (yürürlükteki yangın yönetmeliği maddesi kullanıcıca girilir)'), fix: t('Daha uzun dayanım süreli kablo / sistem seçin (YANGINKURAL penceresindeki gereksinime bakın)') },
  'YANGIN.SISTEM': { severity: 'warning', title: t('Proje sistem (E) fonksiyon dayanımı istiyor, yalnız kablo sınıfı var'), clause: t('DIN 4102-12 (sistem fonksiyon dayanımı E30/E60/E90); proje kuralı'), fix: t('Kablo taşıyıcı sistemiyle birlikte sınanmış E sınıfı sistem seçin ya da kuralı güncelleyin') },
  'YANGIN.DU': { severity: 'warning', title: t('Yangın bölgesinde sıcak iletkenle gerilim düşümü sınırı aşıyor'), clause: t('VoltCAD proje kuralı: yangın kablosu gerilim düşümü sınırı (proje ayarından değiştirilir)'), fix: t('Kesiti büyütün ya da yangın bölgesindeki uzunluğu (Lfire) azaltın') },
};

/** Güvenlik servisi kategorileri ve açıklamada aranan anahtar kelimeler (Türkçe karakterler katlanmış) */
export const SAFETY_CATS = {
  'acil-aydinlatma': { label: t('Acil / güvenlik aydınlatması'), kw: ['acil ayd', 'guvenlik ayd', 'kacis yolu', 'kacis ayd', 'yonlendirme ayd', 'acil armat', 'panik ayd', 'panik armat', 'panik isik', 'panik onleyici', 'antipanik', 'anti panik', 'anti-panik', 'emergency light', 'safety lighting', 'escape light', 'escape route', 'antipanic', 'anti-panic', 'anti panic'] },
  'yangin-pompasi': { label: t('Yangın pompası / sprinkler'), kw: ['yangin pomp', 'yangin hidrofor', 'sprink', 'jokey', 'fire pump'] },
  'duman-kontrol': { label: t('Duman tahliye / basınçlandırma'), kw: ['duman', 'basinclandirma'] },
  'yangin-alarm': { label: t('Yangın algılama / alarm'), kw: ['yangin alarm', 'yangin ihbar', 'yangin algil', 'acil anons', 'acil durum anons', 'acil seslendirme', 'tahliye anons', 'sesli tahliye', 'fire alarm', 'voice evacuation', 'voice alarm'] },
  'itfaiye-asansoru': { label: t('İtfaiye / acil durum asansörü'), kw: ['itfaiye asans', 'acil durum asans', 'acil asans', 'firefighter'] },
  diger: { label: t('Diğer güvenlik servisi'), kw: [] },
};
export const SAFETY_IDS = Object.keys(SAFETY_CATS);
/** Başka sözcüğün içinde de geçen İngilizce sözcükler: başı sözcük başı olmalı ("Flexit" değil; "EXIT1", "Exitleuchte", "EXIT灯" evet), "smoke" ayrıca Smokehouse / smoked / smoker / smokeless içinde sayılmaz */
const EXIT_OTHER = /kapi|priz|klima|turnike|motor|kilit|kilid|ekran|bariyer|fan/u, EXIT_LIGHT = /ayd|armat|isik|lamba|levha|tabela|led/u; // "Acil çıkış koridoru priz", "Acil çıkış kapısı motoru" aydınlatma değildir
const SAFETY_WORD = {
  'acil-aydinlatma': { test: (s) => /(?<!\p{Script=Latin})exit|acil isik(?!li (?:buton|uyari|ikaz))|(?<!(?:arac|bahce|balkon|teras|giris)(?: ve)?[ /-]*)cikis armat|(?<!(?:reklam|arac) )yonlendirme armat/u.test(s) || (/acil (?:durum )?(?:ayd|cikis|yonlendir)/u.test(s) && (!EXIT_OTHER.test(s) || EXIT_LIGHT.test(s))) },
  'duman-kontrol': /(?<!\p{Script=Latin})smoke(?! ?house|less|stack|(?:d|rs?|y)(?!\p{Script=Latin}))/u,
  'yangin-alarm': /yangin (?:algilama |ihbar )?(?:panel|santral)(?!\p{L}* oda)/u, // santral odasının prizi, kliması değil
};
/** Öbür arayüz dillerinin sözcükleri: foldDesc'ten geçmiş (küçük harfli, aksansız) metinde aranır */
const SAFETY_RX = {
  'acil-aydinlatma': /(?:not|sicherheits)-?beleucht|notlicht|fluchtweg|rettungsweg|antipani|anti-pani|alumbrado de (?:emergencia|evacuacion)|ilumina(?:cion|cao) de (?:emergencia|seguranca)|eclairage (?:de )?(?:secours|securite)|illuminazione (?:di )?(?:emergenza|sicurezza)|via di esodo|rota de fuga|oswietlenie (?:awaryjn|ewakuacyjn)|аварииное осв|эвакуационн|(?:انارة|اضاءة) الطوار[يىئ]|应急照明|疏散照明|疏散指示|应急 ?[/、和] ?安全照明|非常用?照明|非常用? ?[/・] ?(?:防災|安全)照明|防災照明|誘導灯|비상 ?조명|비상 ?[/·] ?안전 ?조명|유도등|مكافحة الذعر|パニック防止|패닉 ?방지|antypanicz|защит[а-я]* от паники|防恐慌/u,
  'yangin-pompasi': /(?:feuerlosch|loschwasser)-?pumpe|bombas? (?:contra|de) incendio|rociadores(?!.*(?:riego|jardin|cesped))(?<!(?:riego|jardin|cesped).*)|pompe (?:a |d')?incendie|(?:pompa|pressurizzazione) (?:\p{L}+ )?antincendio|pompa pozarowa|tryskacz|пожарн[а-я]* насос|спринклер|مضخة ال?حريق|مرشات(?! ?(?:ال)?(?:حدي|حدا|ري|زراع))|消防泵|消防水泵|(?<!冷却.*)喷淋(?!塔|冷却|.*冷却)|消火ポンプ|スプリンクラー|소방 ?펌프|스프링클러/u,
  'duman-kontrol': /rauchabzug|entrauchung|druckbeluftung(?!.*(?:klar|wasser|becken))(?<!(?:klar|wasser|becken).*)|extraccion de humos?|desenfumage|evacuazione (?:dei )?fum[oi]|pressurizzazione(?!.*(?:acqua|idric|autoclave))(?<!(?:acqua|idric|autoclave).*)|oddymiani|extracao de fumaca|дымоудален|سحب الدخان|排烟|排煙|제연/u,
  'yangin-alarm': /fire detection|brandmelde|brandmeldung|(?:deteccion|alarma) (?:de |contra )?incendio|(?:detection|alarme) incendie|(?:rivelazione|allarme) incendi|sygnalizacja pozarowa|(?:deteccao|alarme) de incendio|пожарная сигнализ|انذار ال?حريق|火灾(?:探测|报警|自动报警)|火災(?:感知|報知|警報)|화재 ?(?:감지|경보)/u,
  'itfaiye-asansoru': /(?:feuerwehr|not)-?aufzug|ascensor de bomberos|ascenseur (?:de )?pompiers|ascensore antincendio|dzwig dla strazy|elevador de bombeiros|лифт для пожарных|مصعد رجال ال?اطفاء|消防电梯|应急电梯|非常用エレベーター|비상용 승강기|소방관용/u,
};
/** Duman dedektörü / algılaması yangın algılamanın parçasıdır (EN 54-7), duman tahliyesi değildir: genel "duman" / "smoke" sözcüğünden önce bakılır */
const SMOKE_DETECT = /(?:duman|(?<!\p{Script=Latin})smoke)[\s-]*(?:ve isi |and heat )?(?:ded|det|alg|sens|alarm|ihbar)/u;
/** Duman kontrolünün kendisini anlatan söz; yoksa algılama sözü geçen satırdaki "duman" / "smoke" yalnız dedektörü anlatır */
const SMOKE_CONTROL = /basinclandirma|duman[\s-]*(?:tahliye|kontrol|egzo|egso|at[iım]|emis|aspirat|bosalt|cek|perde|damper|klape|kapa[gkğ]|fan|havaland)|smoke (?:and|&) heat (?:extract|exhaust|control|vent)|smoke[\s-]*(?:extract|exhaust|control|vent|pressur|damper|curtain|fan|evacuat|removal|clear)/u;
/** Açıkça güvenlik servisi değil (anahtar kelime eşleşse bile denetlenmez) */
export const SAFETY_NONE = ['yok', 'none', '-'];

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(+String(v).replace(',', '.')) ? d : +String(v).replace(',', '.'));
const pos = (v, d = null) => { const x = num(v, null); return x != null && x > 0 ? x : d; };
const fmt = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(), d));
/** Türkçe katlama: küçük harf + ı/ş/ğ/ü/ö/ç → i/s/g/u/o/c */
export const fold = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i').replace(/ş/g, 's').replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ö/g, 'o').replace(/ç/g, 'c').replace(/â/g, 'a').replace(/î/g, 'i');

// ---------------------------------------------------------------- sınıf ayrıştırma

/**
 * Yangın dayanım sınıfı metnini ayrıştırır.
 * @returns {{raw, items: [{family, minutes, system}], cableMin, systemMin, recognized: boolean}}
 */
export function parseFireClass(s) {
  const raw = String(s ?? '').trim();
  const items = [];
  for (const tok of raw.toUpperCase().split(/[\s,;/+]+/).filter(Boolean)) {
    let m = /^(PH|FE|P|E)-?(\d{2,3})$/.exec(tok);
    if (m) { items.push({ family: m[1], minutes: +m[2], system: m[1] === 'E' }); continue; }
    m = /^IEC-?60331/.exec(tok) || /^EN-?50200/.exec(tok);
    if (m) items.push({ family: tok, minutes: null, system: false });
  }
  const mins = (sys) => { const v = items.filter((x) => x.system === sys && x.minutes != null).map((x) => x.minutes); return v.length ? Math.max(...v) : null; };
  return { raw, items, cableMin: mins(false), systemMin: mins(true), recognized: items.length > 0 };
}

// ---------------------------------------------------------------- proje kuralı

/** Varsayılan kural: her kategori için yalnız "sınıf tanımlı olmalı" (süre / sistem gereksinimi kullanıcı girer) */
export function defaultFireRule() {
  const cats = {};
  for (const id of SAFETY_IDS) cats[id] = { required: true, minMinutes: null, system: false };
  return { v: 1, autoDetect: true, cats, duMax: null, thetaFire: null, ref: '', verified: false };
}

/** Kuralı normalleştirir (girdi değişmez; bilinmeyen alanlar atılır) */
export function normalizeFireRule(raw) {
  const R = defaultFireRule();
  const o = raw && typeof raw === 'object' ? raw : {};
  if (o.autoDetect === false) R.autoDetect = false;
  if (o.cats && typeof o.cats === 'object') {
    for (const id of SAFETY_IDS) {
      const c = o.cats[id];
      if (!c || typeof c !== 'object') continue;
      R.cats[id] = { required: c.required !== false, minMinutes: pos(c.minMinutes), system: !!c.system };
    }
  }
  R.duMax = pos(o.duMax);
  R.thetaFire = pos(o.thetaFire);
  R.ref = String(o.ref ?? '').slice(0, 300);
  R.verified = !!o.verified;
  return R;
}

/**
 * Satırın / panonun güvenlik kategorisi: açık alan `safety` (kategori kimliği ya da 'yok') önceliklidir; yoksa ve otomatik algılama
 * açıksa açıklamadaki anahtar kelimelerden. @returns {{id, auto: boolean}|null}
 */
export function safetyCategory(obj, rule = defaultFireRule(), text = null) {
  const s = obj?.safety != null ? String(obj.safety).trim() : '';
  if (s) {
    if (SAFETY_NONE.includes(fold(s))) return null;
    const id = SAFETY_IDS.find((k) => k === s || fold(SAFETY_CATS[k].label) === fold(s)) || 'diger';
    return { id, auto: false };
  }
  if (rule.autoDetect === false) return null;
  const hay = fold(text ?? `${obj?.desc ?? ''} ${obj?.name ?? ''}`);
  if (!hay.trim()) return null;
  const alarm = 'yangin-alarm', w = foldDesc(text ?? `${obj?.desc ?? ''} ${obj?.name ?? ''}`).replace(/’/g, "'");
  const detect = !SMOKE_CONTROL.test(hay) && !SAFETY_RX['duman-kontrol'].test(w) && (SMOKE_DETECT.test(hay) || SAFETY_CATS[alarm].kw.some((k) => hay.includes(k)) || SAFETY_WORD[alarm].test(hay) || SAFETY_RX[alarm].test(w));
  for (const id of SAFETY_IDS) if (id === 'duman-kontrol' && detect ? false : SAFETY_CATS[id].kw.some((k) => hay.includes(k)) || SAFETY_WORD[id]?.test(hay)) return { id, auto: true };
  if (detect) return { id: alarm, auto: true };
  for (const id of SAFETY_IDS) if (SAFETY_RX[id]?.test(w)) return { id, auto: true };
  return null;
}

/**
 * Pano beslemesinin güvenlik kategorisi: panonun kendi işareti / adı; yoksa panodan yalnız güvenlik servisi besleniyorsa (tali panolar dahil) onların
 * kategorisi — besleme yanınca hepsi durur. Karışık yüklü pano ve kök pano algılanmaz. all: beslenen bütün kategoriler; besleme her birinin süre ve sistem
 * gereksinimini ayrı ayrı sağlamalıdır (checkRow). @returns {{id, auto: boolean, all?: string[]}|null}
 */
export function panelSafety(pn, rule = defaultFireRule(), list = [], seen = new Set()) {
  const own = safetyCategory({ safety: pn.safety }, rule, `${pn.name} ${pn.desc ?? ''}`);
  if (seen.has(pn) || (!own && (String(pn.safety ?? '').trim() || rule.autoDetect === false))) return own;
  seen.add(pn); // çevrimli bağ
  const kids = list.filter((p) => p !== pn && p.parent === pn.name);
  if (own) { // adıyla ya da işaretle bir hizmete ayrılmış panonun beslemesi, panodaki öbür güvenlik devrelerini de taşır
    const all = new Set([own.id, ...[...(pn.circuits || []).filter((c) => c && !c.virtual).map((c) => safetyCategory(c, rule)), ...kids.map((k) => panelSafety(k, rule, list, seen))].flatMap((c) => (c ? c.all || [c.id] : []))]);
    return all.size > 1 ? { ...own, all: [...all] } : own;
  }
  if (!list.some((p) => p !== pn && p.name === pn.parent)) return null;
  const cats = [...(pn.circuits || []).filter((c) => c && !c.virtual).map((c) => safetyCategory(c, rule) ?? (classify(c) === 'yedek' ? undefined : null)).filter((x) => x !== undefined), ...kids.map((k) => panelSafety(k, rule, list, seen))];
  if (!cats.length || cats.includes(null)) return null;
  // birden çok kategori: süre ya da sistem isteyen varsa besleme en ağırına uyar; yoksa "diğer"
  const ids = [...new Set(cats.flatMap((c) => c.all || [c.id]))], q = (id) => rule.cats?.[id] || {}, need = ids.filter((id) => q(id).required !== false).sort((a, b) => (q(b).minMinutes || 0) - (q(a).minMinutes || 0) || !!q(b).system - !!q(a).system);
  const top = need[0] ?? ids[0], heavy = q(top).minMinutes || q(top).system || !need.length || q('diger').required === false;
  return { id: ids.length === 1 || heavy ? top : 'diger', auto: true, ...(ids.length > 1 ? { all: ids } : {}) };
}

/** Satırın iletim ortamı ve sınıf metni: bara kanalı varsa onun sınıfı, yoksa kablo `fireClass` / `fe.class` */
export function mediaClass(row) {
  if (row?.busway && typeof row.busway === 'object') return { media: 'busway', text: String(row.busway.fireClass ?? row.fireClass ?? '').trim(), name: row.busway.name || row.busway.type || t('bara kanalı') };
  const fe = row?.fe && typeof row.fe === 'object' ? row.fe : null;
  return { media: 'cable', text: String(row?.fireClass ?? fe?.class ?? '').trim(), name: row?.cable || t('kablo') };
}

// ---------------------------------------------------------------- yangın bölgesi gerilim düşümü (S13)

/**
 * Yangın bölgesinde sıcak iletkenle ΔU. Kablo: calc.js voltageDrop (k_eşdeğer = k/f); bara kanalı: busway.dropSegment (iki parça).
 * @param {object} o {row (L, S, mat, n, busway?), I, cos, U, phase, Lfire, thetaFire, thetaRef = 20, x}
 * @returns {{pct, pctNormal, factor, Lfire, thetaFire}|null}
 */
export function fireZoneDrop(o = {}) {
  const row = o.row || {};
  const L = pos(o.L ?? row.L), Lf = Math.min(pos(o.Lfire ?? row.fe?.Lfire, 0), L ?? 0), th = pos(o.thetaFire ?? row.fe?.thetaFire);
  const I = pos(o.I), U = pos(o.U, 400);
  if (!L || !Lf || !th || !I) return null;
  const phase = o.phase === 1 ? 1 : 3, cos = num(o.cos, 0.9), tRef = num(o.thetaRef, 20);
  if (row.busway && typeof row.busway === 'object') {
    const a = dropSegment({ bw: row.busway, L: L - Lf, I, cos, U, phase, theta: tRef });
    const b = dropSegment({ bw: row.busway, L: Lf, I, cos, U, phase, theta: th });
    const n0 = dropSegment({ bw: row.busway, L, I, cos, U, phase, theta: tRef });
    if (!a || !b || !n0) return null;
    return { pct: a.pct + b.pct, pctNormal: n0.pct, factor: (a.pct + b.pct) / n0.pct, Lfire: Lf, thetaFire: th };
  }
  const mat = row.mat === 'Al' ? 'Al' : 'Cu', al = ALPHA20[mat];
  const rT = (1 + al * (th - 20)) / (1 + al * (tRef - 20));
  const f = 1 + (Lf / L) * (rT - 1);
  const base = { phase, U, I, cosphi: cos, L, S: pos(row.S, 1.5), mat, x: num(o.x, 0.08), parallel: pos(row.n, 1) };
  const n0 = voltageDrop(base);
  const hot = voltageDrop({ ...base, k: (K[mat] || 56) / f });
  return { pct: hot.pct, pctNormal: n0.pct, factor: f, Lfire: Lf, thetaFire: th };
}

// ---------------------------------------------------------------- bulgular

/**
 * Tek satırın (devre ya da pano beslemesi) denetimi → ham bulgular.
 * @param {object} row satır (fireClass, busway, fe, safety, desc …)
 * @param {object} rule normalleştirilmiş kural
 * @param {{label, text?, I?, U?, cos?, phase?, x?, key?}} info
 */
export function checkRow(row, rule, info = {}) {
  const cat = info.cat !== undefined ? info.cat : safetyCategory(row, rule, info.text);
  if (!cat) return [];
  if (cat.all?.length > 1) { // ortak besleme: en ağır kategori öbürünün gereksinimini kapsamaz (90 dk kablo sınıfı ≠ 30 dk sistem dayanımı)
    const { all, ...one } = cat, id0 = one.id, out = checkRow(row, rule, { ...info, cat: { ...one, names: all } });
    if (out.some((x) => x.code === 'YANGIN.KABLO')) return out;
    for (const id of all) if (id !== id0) for (const x of checkRow(row, rule, { ...info, cat: { ...one, id } })) if (x.code !== 'YANGIN.DU' || !out.some((y) => y.code === x.code)) out.push({ ...x, key: `${x.key}|${id}` });
    // aynı eksik her kategori için ayrı yazılmaz: kod ve ölçü (kablo / sistem) başına en ağır gereksinim kalır
    const best = new Map(), g = (x) => `${x.code}|${x.severity || ''}|${x.code === 'YANGIN.SINIF' && !!rule.cats[x.data.category]?.system}`;
    for (const x of out) if (!best.has(g(x)) || (x.data.required || 0) > (best.get(g(x)).data.required || 0)) best.set(g(x), x);
    return out.filter((x) => best.get(g(x)) === x);
  }
  const req = rule.cats[cat.id] || { required: true };
  if (req.required === false) return [];
  const out = [];
  const label = (ids) => ids.map((id) => SAFETY_CATS[id].label).join(' + ') + (cat.auto ? t(', açıklamadan algılandı') : ''), catLabel = label(cat.names && cat.id === 'diger' ? cat.names : [cat.id]);
  const mc = mediaClass(row);
  const fc = parseFireClass(mc.text);
  const what = mc.media === 'busway' ? t('bara kanalı ({name})', { name: mc.name }) : t('kablo{v1}', { v1: mc.name && mc.name !== 'kablo' ? ` (${mc.name})` : '' });
  const data = { category: cat.id, auto: cat.auto, media: mc.media, fireClass: mc.text || null };
  if (!fc.recognized) {
    out.push({ code: 'YANGIN.KABLO', key: `${info.key || ''}|kablo`, data,
      message: t('{label}: {catLabel} — {what} için yangın dayanım sınıfı {v1}', { label: info.label, catLabel: label(cat.names || [cat.id]) /* sınıfsız besleme yanınca hepsi durur */, what, v1: mc.text ? t('"{text}" tanınmadı', { text: mc.text }) : t('tanımlı değil') }) });
    return out;
  }
  const best = req.system ? fc.systemMin : Math.max(fc.cableMin ?? -1, fc.systemMin ?? -1);
  if (req.system && fc.systemMin == null) {
    out.push({ code: 'YANGIN.SISTEM', key: `${info.key || ''}|sistem`, data,
      message: t('{label}: {catLabel} — proje sistem (E) fonksiyon dayanımı istiyor, {what} sınıfı "{text}" yalnız kablo sınıfı', { label: info.label, catLabel, what, text: mc.text }) });
  }
  if (req.minMinutes && best != null && best >= 0 && best < req.minMinutes) {
    out.push({ code: 'YANGIN.SINIF', key: `${info.key || ''}|sinif`, data: { ...data, minutes: best, required: req.minMinutes },
      message: t('{label}: {catLabel} — {what} "{text}" {best} dk < proje gereksinimi {min} dk{v1}', { label: info.label, catLabel, what, text: mc.text, best, min: req.minMinutes, v1: req.system ? ' (E)' : '' }) });
  }
  if (req.minMinutes && !(best >= 0) && !(req.system && fc.systemMin == null)) { // tanınan ama süre yazmayan sınıf (IEC 60331, EN 50200): süre kanıtlanmış sayılmaz
    out.push({ code: 'YANGIN.SINIF', severity: 'unchecked', key: `${info.key || ''}|sinif`, data: { ...data, minutes: null, required: req.minMinutes },
      message: t('{label}: {catLabel} — {what} sınıfı "{text}" süre belirtmiyor; {min} dk gereksinimi kontrol edilemedi', { label: info.label, catLabel, what, text: mc.text, min: req.minMinutes }) });
  }
  if (rule.duMax && row?.fe?.Lfire) {
    const z = fireZoneDrop({ row, I: info.I, U: info.U, cos: info.cos, phase: info.phase, x: info.x, thetaFire: row.fe.thetaFire ?? rule.thetaFire });
    if (z && z.pct > rule.duMax + 1e-9) {
      out.push({ code: 'YANGIN.DU', key: `${info.key || ''}|du`, data: { ...data, pct: z.pct, pctNormal: z.pctNormal },
        message: t('{label}: yangın bölgesinde (Lf = {Lfire} m, θ = {thetaFire} °C) ΔU = %{pct} > %{duMax} (normal %{pctNormal})', { label: info.label, Lfire: fmt(z.Lfire, 1), thetaFire: fmt(z.thetaFire, 0), pct: fmt(z.pct, 2), duMax: fmt(rule.duMax, 1), pctNormal: fmt(z.pctNormal, 2) }) });
    }
  }
  return out;
}

/**
 * Proje taraması (paket dışı kullanım ve testler): pano beslemeleri + devreler.
 * @param {{list}} project · @param {Map} panels computeProject sonucu (isteğe bağlı; akım ve ΔU için)
 */
export function fireFindings(project, panels = null) {
  const rule = normalizeFireRule(project?.ext?.[FIRE_KEY]);
  const out = [];
  for (const pn of Array.isArray(project?.list) ? project.list : []) {
    if (!pn?.name) continue;
    const res = panels?.get?.(pn.name) || null;
    out.push(...panelFindings(pn, res, rule, project.list));
    const rows = res?.rows || pn.circuits || [];
    for (const row of rows) if (!row?.virtual) out.push(...circuitFindings(pn, row, rule));
  }
  return out;
}

/** Pano beslemesinin denetimi (pano adı / açıklaması güvenlik servisi ise besleme kablosu / bara kanalı) */
export function panelFindings(pn, res, rule, list = []) {
  const f = pn?.feeder || {};
  const row = { ...f, safety: pn.safety, desc: pn.desc };
  return checkRow(row, rule, { label: t('{name} besleme', { name: pn.name }), cat: panelSafety(pn, rule, list), I: res ? Math.max(res.It ?? 0, res.Imax ?? 0, res.netLoad?.I ?? 0) : undefined, U: pn.U, cos: res?.cos, phase: 3, x: pn.x, key: `P:${pn.name}` })
    .map((x) => ({ ...x, refs: { uids: [], panel: pn.name, circuit: null, ents: [] } }));
}

/** Devre satırının denetimi */
export function circuitFindings(pn, row, rule) {
  const three = row.phase === '3F';
  return checkRow(row, rule, { label: `${pn.name}/${rowKey(row)}${row.desc ? ' ' + row.desc : ''}`, I: row.I, U: three ? pn.U : pn.U1, cos: row.cos, phase: three ? 3 : 1, x: pn.x, key: `C:${pn.name}/${rowKey(row)}` })
    .map((x) => ({ ...x, refs: { uids: [], panel: pn.name, circuit: rowKey(row), ents: [] } }));
}

const withClause = (x) => ({ ...x, clause: FIRE_CODES[x.code]?.clause || '' });
function ctxFindings(ctx) {
  if (ctx._fireF) return ctx._fireF;
  let P = null;
  try { P = typeof ctx.panels === 'function' ? ctx.panels() : null; } catch { P = null; }
  ctx._fireF = fireFindings(ctx?.project, P).map(withClause);
  return ctx._fireF;
}

export const FIRE_PACK = {
  id: 'fire', name: t('Yangın dayanımı (güvenlik servisi devreleri)'), version: '1', source: 'fire',
  desc: t('YANGIN.KABLO (sınıfsız kablo / bara), YANGIN.SINIF (süre < proje kuralı), YANGIN.SISTEM (E sınıfı istenip yok), YANGIN.DU (yangın bölgesinde ΔU)'),
  rules: Object.entries(FIRE_CODES).map(([code, x]) => ({
    code, scope: 'project', severity: x.severity, clause: x.clause, fix: x.fix, title: x.title, fixCmd: 'YANGINKURAL',
    check: (t, ctx) => ctxFindings(ctx).filter((f) => f.code === code),
  })),
};

/** Paketi yerleşik olarak kaydeder (yinelenen çağrı zararsız) */
export function registerFirePack() {
  const cur = getPack(FIRE_PACK.id);
  if (!(cur && cur.builtin && cur.rules === FIRE_PACK.rules)) registerPack({ ...FIRE_PACK, builtin: true });
  return FIRE_PACK.id;
}

/** Bulgu kimliği yardımcısı (dış kullanım) */
export const fireFindingId = (f) => findingId(f.code, f.refs || {}, f.key || '');
