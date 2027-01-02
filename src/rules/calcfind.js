// Hesap modüllerinin (harmonik, OG/AG koruma, yıldırımdan korunma) bulgu bağdaştırıcıları — saf mantık, DOM yok,
// İÇE AKTARMA YOK (src/harmonics.js ve src/ext/*.js rapor bölümleri döngüsel bağımlılık olmadan kullanır).
// Belge: docs/features/findings.md · Testler: tests/findings.test.js
//
// Her bağdaştırıcı, hesap sonucundan kural motoru bulgu şemasındaki (src/rules.js §4.3) ham bulguları üretir:
//   {code, severity, message, clause, fix, key, data?}
// "message" metinleri elektrik hesap raporunun "4. Sonuç" listesine yazılan eski uygunsuzluk metinleriyle BİREBİR aynıdır
// (rapor çıktısı ve mevcut testler değişmez). report: false (varsayılan) iken rapora girmeyen bilgi / denetlenemedi
// bulguları da eklenir (MESAJLAR paleti için); report: true yalnız raporun uygunsuzluklarını verir.
// Madde numaraları kendi ifademizle verilir; standart metni kopyalanmaz.
import { t, tOut, N_, numLocale, localeNum, getOutLang } from '../i18n.js';
import * as i18n from '../i18n.js';
import { toOut, pctOut, pctUi } from '../i18nout.js';
// report: true iken ileti PDF raporuna (ctx.issues) yazılır → çıktı dili. İşlev içinde `const i18n = report ? I18N_OUT : I18N_UI`;
// çıkarıcı `i18n.t('…')` anahtarlarını toplar, çalışma anında arayüz dili (t) ya da çıktı dili (tOut) seçilir.
const I18N_UI = i18n;
const I18N_OUT = { ...i18n, t: i18n.tOut, tn: i18n.tnOut, tc: i18n.tcOut };

/** Rapor sayı biçimi (çıktı dili, en çok d ondalık) — rapor bölümleri ctx.f vermezse kullanılan biçimle aynı */
export const fmtF = (v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(getOutLang()), d));
/** Harmonik raporunun öntanımlı biçimi (src/harmonics.js fmtTR ile aynı: ∞ desteği) */
export const fmtH = (v, d = 2) => (v === Infinity ? '∞' : v == null || !Number.isFinite(+v) ? '—' : localeNum(+v, numLocale(getOutLang()), d));

/**
 * Bulgu kodları: şiddet, madde, düzeltme önerisi, başlık (kural paketleri ve rapor ortak kullanır).
 * Şiddet: rapordaki uygunsuzluklar 'error'; rezonans yakınlığı 'warning' (risk); girdisi eksik hesap 'unchecked'.
 */
export const CALC_CODES = {
  // ---- harmonik (IEEE 519-2022, IEEE C57.110)
  'HARM.TDD': { severity: 'error', title: t('TDD sınırı aşılıyor'), clause: t('IEEE 519-2022 5.2, Tablo 2 (TDD, Isc/IL sınıfı)'), fix: t('Filtre (pasif/aktif), çok darbeli sürücü ya da daha yüksek Isc/IL ile TDD\'yi düşürün') },
  'HARM.IH': { severity: 'error', title: t('Bireysel akım harmoniği sınırı aşılıyor'), clause: t('IEEE 519-2022 5.2, Tablo 2 (bireysel harmonik akımları)'), fix: t('İlgili mertebeye ayarlı filtre ya da daha düşük bozulmalı sürücü seçin') },
  'HARM.THDV': { severity: 'error', title: t('THDv sınırı aşılıyor'), clause: t('IEEE 519-2022 5.1, Tablo 1 (THD gerilim)'), fix: t('Kaynak empedansını düşürün (Sk değerini büyütün) ya da harmonik akımlarını azaltın') },
  'HARM.VH': { severity: 'error', title: t('Bireysel gerilim harmoniği sınırı aşılıyor'), clause: t('IEEE 519-2022 5.1, Tablo 1 (bireysel gerilim harmoniği)'), fix: t('Rezonansı kaydırın (reaktörlü kademe) ya da harmonik akımını azaltın') },
  'HARM.RES': { severity: 'warning', title: t('Paralel rezonans akım bulunan harmoniğe yakın'), clause: t('h_r = √(Xc/(X1 + XL)); ±%10 yakınlık proje kabulü'), fix: t('Reaktörlü (filtreli) kompanzasyon kullanın ya da kademe gücünü değiştirin') },
  'HARM.TRAFO': { severity: 'error', title: t('Trafo harmonik yük azaltma sınırı aşılıyor'), clause: 'IEEE C57.110 (Imax = √(PLL-R/(1 + FHL·PEC-R)))', fix: t('Daha büyük ya da K-faktörlü trafo seçin; harmonik akımlarını azaltın') },
  'HARM.INPUT': { severity: 'unchecked', title: t('Harmonik analizi yapılamadı'), clause: '', fix: t('HARMONIK diyaloğunda eksik / hatalı girdileri tamamlayın') },
  'HARM.NOTE': { severity: 'info', title: t('Harmonik analizi notu'), clause: '', fix: null },
  // ---- OG/AG koruma koordinasyonu (IEC 60255-151, IEC 60076-5)
  'PROT.CTI': { severity: 'error', title: t('Koordinasyon aralığı (CTI) sağlanmıyor'), clause: t('IEC 60255-151:2009 4.4.1.3 denklem (1); Δt = t_üst − t_alt ≥ CTI (proje kabulü)'), fix: t('Üst rölenin TMS / t> değerini büyütün (KORUMA → TMS öner) ya da alt cihazı hızlandırın') },
  'PROT.CLEAR': { severity: 'error', title: t('Arıza akımını hiçbir koruma cihazı kesmiyor'), clause: 'IEC 60364-4-43 430.3', fix: t('Üst cihazda bu akımı gören bir kademe (faz-toprak arızasında I0>) açın ya da alt cihazı bu akımda açacak biçimde seçin') },
  'PROT.INRUSH': { severity: 'error', title: t('OG koruması mıknatıslanma ani akımında açıyor'), clause: t('Mıknatıslanma ani akımı noktası (proje kabulü; üretici verisiyle değiştirin)'), fix: t('OG koruma ani/sabit zaman kademesini mıknatıslanma noktasının üstüne alın') },
  'PROT.WITHSTAND': { severity: 'error', title: t('Trafo ısıl dayanım noktası korunmuyor'), clause: 'IEC 60076-5:2006 4.1.2–4.1.3 (I = U/(√3·(Zt+Zs)), 2 s)', fix: t('OG korumasının ayarını ısıl dayanım süresinden önce açacak şekilde düşürün') },
  'PROT.INPUT': { severity: 'unchecked', title: t('Koruma koordinasyonu girdisi eksik'), clause: '', fix: t('KORUMA düzenleyicisinde eksik cihaz verilerini girin') },
  'PROT.NOTE': { severity: 'info', title: t('Koruma koordinasyonu notu'), clause: '', fix: null },
  // ---- yıldırımdan korunma (IEC 62305-3:2010 numaralandırması)
  'LPS.PLAN': { severity: 'error', title: t('Çatıda korunmayan alan var (yuvarlanan küre)'), clause: t('IEC 62305-3:2010 5.2.2, Tablo 2, Ek A (yuvarlanan küre)'), fix: t('Yakalama çubuğu ekleyin ya da çubuk yüksekliğini artırın (YKCUBUK, YKPLAN)') },
  'LPS.SECT': { severity: 'error', title: t('Kesitte küre yapıya değiyor'), clause: t('IEC 62305-3:2010 5.2.2, Tablo 2, Ek A (yuvarlanan küre)'), fix: t('Değme noktalarına yakalama ucu ekleyin (YKUC, YKKESIT)') },
  'LPS.MESH': { severity: 'error', title: t('Ağ (göz) koşulu sağlanmıyor'), clause: t('IEC 62305-3:2010 5.2.2, Tablo 2 (göz boyutu w × w)'), fix: t('Göz boyutunu küçültün ya da çatı kenarını iletkenle örtün (YKAG)') },
  'LPS.DOWN': { severity: 'error', title: t('İniş iletkeni sayısı yetersiz'), clause: t('IEC 62305-3:2010 5.3.3, Tablo 4 (n = max(2; P/d))'), fix: t('İniş iletkeni ekleyin (YKINIS)') },
  'LPS.SEP': { severity: 'error', title: t('Ayırma mesafesi sağlanmıyor'), clause: t('IEC 62305-3:2010 6.3, denklem (4), Tablo 10–12 (s = ki·(kc/km)·l)'), fix: t('Uzaklığı s değerinin üstüne çıkarın, iniş sayısını artırın ya da eşpotansiyel bağlantı yapın') },
  'LPS.STALE': { severity: 'unchecked', title: t('Yıldırım analizi sonucu güncel değil'), clause: '', fix: t('Çizimi ya da YKS sınıfını değiştirdikten sonra analizi yeniden çalıştırın (YKPLAN, YKKESIT, YKAG, YKINIS)') },
};

/** Artık kanıt sayılamayan olumlu yıldırım sonucunun nedeni (why: src/lightning/fresh.js lpsStale) */
export function lpsStaleText(why, T = t) {
  return why === 'cls' ? T(N_('KONTROL EDİLEMEDİ: YKS sınıfı analizden sonra ağırlaştırıldı. Analizi yeniden çalıştırın.'))
    : why === 'input' ? T(N_('KONTROL EDİLEMEDİ: analizin girdisi (sınır, çubuk, iletken, iniş) analizden sonra değişti ya da bu çizimde yok. Analizi yeniden çalıştırın.'))
      : T(N_('KONTROL EDİLEMEDİ: kayıt eski sürümden, analizin hangi nesnelerle yapıldığı bilinmiyor. Analizi yeniden çalıştırın.'));
}
const LPS_PART = { plan: N_('yuvarlanan küre, plan'), section: N_('yuvarlanan küre, kesit görünüşü'), mesh: N_('ağ (göz) denetimi'), down: N_('iniş iletkenleri') };

/**
 * Rapor bölümü bağlamına uygunsuzluk ekler: metin ctx.issues'a (eski davranış, geriye uyumlu), şemalı bulgu ctx.findings'e
 * (elektrik hesap raporu verir; "at" = metnin ctx.issues'taki sırası). src/rules/report.js issueFindings ile okunur.
 * @param {{issues?: string[], findings?: object[]}} ctx
 */
export function reportFinding(ctx, raw) {
  if (!ctx || !raw) return;
  ctx.issues?.push(raw.message);
  if (Array.isArray(ctx.findings)) ctx.findings.push({ ...raw, at: Array.isArray(ctx.issues) ? ctx.issues.length - 1 : -1 });
}

/**
 * Hesabı ya da çizimi yapılamayan rapor bölümünü sonuç listesine ekler: denetimi yapılmamış bölüm varken rapor tüm
 * koşulların sağlandığını yazmamalıdır.
 * @param {string} text bölümde yazılan hata iletisi (belge dilinde)
 */
export function sectionFailed(ctx, text) {
  reportFinding(ctx, { code: 'RPT.SECTION', severity: 'unchecked', message: tOut('{text} — bu bölümün denetimi sonuca katılmadı', { text }), clause: '', fix: null });
}

/**
 * Bölümde "Hata" ya da "kontrol edilemedi" olarak yazılan hesap bulgularını (yakınsamayan akış, aşılan sınır, eksik girdi) sonuç
 * listesine ekler; sınır aşımı uyarıları (LIMIT_CODES) kod başına tek satırdır, öbür uyarı ve bilgiler yalnız bölümde kalır. Kullanıcının sınır girmediği isteğe bağlı koşul (optional: adı) eksik
 * girdi sayılmaz: sonuçta tek satırda adıyla yazılır (ctx.optional, src/elreport.js).
 * @param {string} title çalışmanın adı (belge dilinde)
 * @param {{severity: string, text: string}[]} issues hesap çekirdeğinin bulguları
 * @param {(s: string) => string} out iletiyi belge diline çevirir (toOut)
 */
export function sectionErrors(ctx, title, issues, out = (s) => s) {
  const over = new Map();
  for (const i of issues || []) if (i?.severity === 'unchecked' && i.optional && Array.isArray(ctx?.optional)) ctx.optional.push(out(i.optional));
    else if (i?.severity === 'error' || i?.severity === 'unchecked' || (OPEN_CODES.has(i?.code) && i.severity !== 'info')) reportFinding(ctx, { code: 'RPT.CALC', severity: i.severity === 'error' ? 'error' : 'unchecked', message: `${title}: ${out(i.text)}`, clause: '', fix: null });
    else if ((LIMIT_CODES.has(i?.code) || i?.code === 'msTorque') && i.severity !== 'info') over.set(i.code, [...(over.get(i.code) || []), i]);
  for (const L of over.values()) reportFinding(ctx, { code: 'RPT.CALC', severity: L[0].code === 'msTorque' ? 'unchecked' /* yük momenti bilinmez */ : 'warning', message: `${title}: ${out(L[0].textOut ?? L[0].text)}${L.length > 1 ? ` (+${L.length - 1})` : ''}`, clause: '', fix: null }); // ayrıntı bölümde
}

/**
 * Bölümde yazılan yargıları (adıyla) sonuç listesine ekler: bad uygunsuzluk, unk denetlenemeyen, stale güncelliğini yitirmiş sonuç;
 * notes: kendi başına cümle olan denetlenemeyen koşullar (başka bölümün zaten yazdığı cümle yinelenmez).
 * @param {string} title çalışmanın adı (belge dilinde)
 * @param {{bad?: string[], unk?: string[], stale?: string[], notes?: string[]}} o belge dilindeki adlar
 */
export function sectionVerdict(ctx, title, { bad = [], unk = [], stale = [], notes = [] } = {}) {
  const add = (list, severity, text) => { const l = [...new Set(list.filter(Boolean))]; if (l.length) reportFinding(ctx, { code: 'RPT.CALC', severity, message: text(l.join('; ')), clause: '', fix: null }); };
  add(bad, 'error', (list) => tOut('{title}: uygun değil — {list}', { title, list }));
  add(unk, 'unchecked', (list) => tOut('{title}: kontrol edilemedi — {list}', { title, list }));
  add(stale, 'unchecked', (list) => tOut('{title}: sonuç güncel değil, yeniden hesaplayın — {list}', { title, list }));
  add(notes.filter((x) => x && !ctx?.issues?.some((m) => m.includes(x))), 'unchecked', (list) => `${title}: ${list}`);
}
/** Yalnız metni olan denetlenemeyen koşul (eksik girdi, eskimiş sonuç): düz metin sonuçta uygunsuzluk sayılırdı */
export const reportUnchecked = (ctx, message) => reportFinding(ctx, { code: 'RPT.CALC', severity: 'unchecked', message, clause: '', fix: null });

/** Kural denetiminde uyarı olan, raporda "aşıldı" yazılan sınırlar: YUKAKISI, DENGESIZAKIS, MOTORKALKIS, DINAMIKKALKIS, FLICKER, HARMONIKAG, GESBAGLANTI, DC sistem */
export const LIMIT_CODES = new Set(['underVoltage', 'overVoltage', 'vdLimit', 'sourceOverload', 'vuf', 'msMotorDip', 'msBusDip', 'msLoadDip', 'mdThermal', 'mdTimeout',
  'flkPst', 'flkPlt', 'flkDmax', 'flkDc', 'flkTmax', 'flkTotalPst', 'flkTotalPlt', 'flkPlanPst', 'flkPlanPlt', 'plan', 'GEN.DU.PCC', 'GEN.U.MAX', 'GEN.U.MIN', 'GEN.REV.LOAD', 'GEN.EXPORT', 'GEN.ICN.PRE', 'GEN.REG', 'DC.SC.IP', 'DC.ARC.THRESH']);
/** Çalışmada uyarı olan ama denetimin yapılamadığını bildiren kodlar (KISADEVRE, DC sistem): sonuçta "kontrol edilemedi" */
const OPEN_CODES = new Set(['noIk1', 'DC.SC.ICU', 'DC.ARC.INPUT', 'DC.UPS.INPUT', 'DC.VENT.INPUT']);

/** Kod tanımından ham bulgu */
function mk(code, message, key, extra = {}) {
  const c = CALC_CODES[code] || {};
  return { code, severity: c.severity || 'warning', message, clause: c.clause || '', fix: c.fix ?? null, key, ...extra };
}

/**
 * Harmonik analizi (src/harmonics.js analyze() sonucu) → ham bulgular.
 * Sıra, harmonicsReport'un uygunsuzluk sırasıdır: rezonans, trafo, TDD, bireysel akım, THDv, bireysel gerilim.
 * @param {object} r analyze() sonucu
 * @param {{f?: Function, report?: boolean}} o
 */
export function harmFindings(r, { f = fmtH, report = false } = {}) {
  const i18n = report ? I18N_OUT : I18N_UI;
  const out = [];
  if (!r || !r.ok) {
    const errs = (r?.errors || []).filter(Boolean);
    out.push(mk('HARM.INPUT', report || !errs.length ? i18n.t('Harmonik analizi: girdiler eksik/hatalı') : i18n.t('Harmonik analizi: girdiler eksik/hatalı ({errs})', { errs: errs.join('; ') }), 'input', { data: { errors: errs } }));
    return out;
  }
  const ie = r.ieee || {};
  const rs = r.res;
  if (rs?.near?.length) out.push(mk('HARM.RES', i18n.t('Harmonik: paralel rezonans h_r = {v1} — {near}. harmoniğe yakın', { v1: f(rs.hr, 2), near: rs.near.join(', ') }), 'res', { data: { hr: rs.hr, near: [...rs.near] } }));
  const t = r.tr || {};
  if (t.Imax != null && Number.isFinite(t.Imax) && t.ok === false) out.push(mk('HARM.TRAFO', i18n.t('Harmonik: trafo yükü Irms/IR = {v1} > Imax = {v2} pu (IEEE C57.110)', { v1: f(t.loadPu, 2), v2: f(t.Imax, 2) }), 'trafo', { data: { loadPu: t.loadPu, Imax: t.Imax } }));
  if (ie.cls && ie.tddOk === false) out.push(mk('HARM.TDD', i18n.t('Harmonik: TDD = %{v1} > %{v2} (IEEE 519)', { v1: f(r.TDD, 2), v2: f(ie.cls.tdd, 1) }), 'tdd', { data: { TDD: r.TDD, lim: ie.cls.tdd } }));
  if (ie.cls && ie.indIok === false) out.push(mk('HARM.IH', i18n.t('Harmonik: {badI}. akım harmonikleri IEEE 519 sınırını aşıyor', { badI: ie.badI.join(', ') }), 'ih', { data: { h: [...ie.badI] } }));
  if (ie.vlim && ie.thdvOk === false) out.push(mk('HARM.THDV', i18n.t('Harmonik: THDv = %{v1} > %{v2} (IEEE 519)', { v1: f(r.THDv, 2), v2: f(ie.vlim.thd, 1) }), 'thdv', { data: { THDv: r.THDv, lim: ie.vlim.thd } }));
  if (ie.vlim && ie.indVok === false) out.push(mk('HARM.VH', i18n.t('Harmonik: {badV}. gerilim harmonikleri IEEE 519 sınırını aşıyor', { badV: ie.badV.join(', ') }), 'vh', { data: { h: [...ie.badV] } }));
  const no = [ie.cls && ie.tddOk == null && 'TDD', ie.cls && ie.indIok == null && i18n.t('bireysel akım'), ie.vlim && ie.thdvOk == null && 'THDv', ie.vlim && ie.indVok == null && i18n.t('bireysel gerilim')].filter(Boolean);
  if (no.length) { // eksik girdiyle bulunan sayı yargı değildir
    const why = (ie.missing || []).map((k) => (k === 'IL' ? i18n.t('IL (en büyük talep akımı) girilmedi') : i18n.t('şebeke kısa devre gücü S"kQ girilmedi'))).join('; ');
    out.push(mk('HARM.INPUT', i18n.t('Harmonik: IEEE 519 sınırları kontrol edilemedi ({list}) — {why}', { list: no.join(', '), why }), 'veri', { data: { missing: [...(ie.missing || [])] } }));
  }
  if (!report) for (const w of r.warnings || []) out.push(mk('HARM.NOTE', i18n.t('Harmonik: {w}', { w }), `note:${w}`));
  return out;
}

/**
 * Koruma koordinasyonu (src/mvprot.js coordinate() sonucu) → ham bulgular.
 * Sıra, rapor bölümünün sırasıdır: tüm çiftlerin uygunsuz durumları, ardından trafo kontrolleri.
 * link: projeyle bağ (src/mvprotproj.js projectLink) — eskiyen akım ve projede karşılığı olmayan trafo.
 */
export function protFindings(coord, { f = fmtF, report = false, link = null } = {}) {
  const i18n = report ? I18N_OUT : I18N_UI;
  const out = [];
  if (!coord) return out;
  const idOf = (d) => String(d?.id ?? d?.name ?? '?');
  for (const p of coord.pairs || []) for (const c of p.cases || []) {
    if (c.status !== 'bad') continue;
    if (c.noClear) { out.push(mk('PROT.CLEAR', i18n.t('Koruma koordinasyonu: {name} → {name2}, {label}: {I} A arıza akımında iki cihaz da açmıyor, arıza kesilmez', { name: p.up.name, name2: p.down.name, label: c.label, I: f(c.I, 0) }), `clear:${idOf(p.up)}>${idOf(p.down)}:${c.key}`, { data: { up: p.up.name, down: p.down.name, I: c.I } })); continue; }
    const lim = (p.sugg?.items || []).find((x) => x.over && x.cases.includes(c.label));
    out.push(mk('PROT.CTI', i18n.t('Koruma koordinasyonu: {name} → {name2}, {label}: t_üst − t_alt = {v1} s < CTI {v2} s', { name: p.up.name, name2: p.down.name, label: c.label, v1: f(c.dt, 3), v2: f(coord.cti, 3) }) + (lim ? `; ${i18n.t('gereken {stage} {param} = {v}, rölenin en büyük değeri {max}: bu ayar aralığında sağlanamaz', { stage: lim.stage, param: lim.param, v: f(lim.value, 3), max: f(lim.max, 3) })}` : ''),
      `cti:${idOf(p.up)}>${idOf(p.down)}:${c.label}`, { data: { up: p.up.name, down: p.down.name, dt: c.dt, cti: coord.cti } }));
  }
  for (const t of coord.trafos || []) for (const c of t.checks || []) {
    if (c.status !== 'bad') continue;
    // anahtar kararlı kontrol kimliğiyle (c.key: inrush / th3 / th1): etiket tk değerini içerir, tk değişince yok sayma kaybolmasın
    const ck = c.key || c.label;
    const code = (c.key ? c.key === 'inrush' : /^Mıknatıslanma/.test(c.label)) ? 'PROT.INRUSH' : 'PROT.WITHSTAND';
    out.push(mk(code, i18n.t('Koruma koordinasyonu: {name} {label} sağlanmıyor', { name: t.tr.name, label: c.label }), `tr:${idOf(t.tr)}:${ck}`, { data: { trafo: t.tr.name, prot: t.prot?.name ?? null } }));
  }
  // denetlenemeyen çift / trafo: sonuç listesinde sessiz kalmaz. Alt cihazın açmadığı akım eksik girdi değildir; ama çiftin hiçbir durumu
  // denetlenemediyse ("üst cihaz yedek koruma" dahil) o da yazılır: çift için yargı yoktur
  const unk = (key, message) => out.push(mk('PROT.INPUT', message, key)), lost = new Set((link?.ik || []).filter((x) => x.now == null).map((x) => x.id));
  for (const p of coord.pairs || []) {
    const cs = p.cases || [], names = { name: p.up.name, name2: p.down.name }, id = `${idOf(p.up)}>${idOf(p.down)}`, none = cs.every((c) => c.status === 'na' && !c.unk);
    if (!cs.length) unk(`noik:${id}`, i18n.t('Koruma koordinasyonu: {name} → {name2}: Ik maks (3 faz) girilmedi, kontrol edilemedi (alt cihaz konumunda arıza akımı girilmedi)', names));
    else if (!cs.some((c) => c.key === 'max')) unk(`imax:${id}`, i18n.t('Koruma koordinasyonu: {v1}', { v1: `${names.name} → ${names.name2}: ${i18n.t('Ik maks (3 faz) girilmedi')}` }));
    // kaynağı kalkmış akım aşağıda bir kez, ne yapılacağıyla yazılır (lost)
    for (const c of cs) if (c.status === 'na' && (!c.noTrip || c.unk || none) && !(c.srcMiss && lost.has(p.down.id))) unk(`na:${id}:${c.key || c.label}`, i18n.t('Koruma koordinasyonu: {name} → {name2}, {label}: kontrol edilemedi ({reason})', { ...names, label: c.label, reason: c.reason }));
  }
  for (const t of coord.trafos || []) {
    if (!t.error && !t.prot) unk(`tr:${idOf(t.tr)}:noprot`, i18n.t('Koruma koordinasyonu: {name} kontrol edilemedi (listede trafonun üstünde {U1} kV koruma cihazı yok)', { name: t.tr.name, U1: f(t.calc?.U1, 3) }));
    for (const c of t.checks || []) if (c.status === 'na') unk(`na:tr:${idOf(t.tr)}:${c.key || c.label}`, i18n.t('Koruma koordinasyonu: {name} {label} kontrol edilemedi ({reason})', { name: t.tr.name, label: c.label, reason: c.reason }));
  }
  for (const x of link?.ik || []) unk(`link:ik:${x.id}`, x.now == null ? i18n.t('Koruma koordinasyonu: {name} için Ik maks {was} A alındığı kaynakta artık yok — KORUMA penceresinde kaynağı yeniden seçin', { name: x.down, was: f(x.was, 0) })
    : i18n.t('Koruma koordinasyonu: {name} için Ik maks eski: kayıtta {was} A, projede şimdi {now} A; denetim şimdiki akımla yapıldı — KORUMA penceresinde yenileyin', { name: x.down, was: f(x.was, 0), now: f(x.now, 0) }));
  for (const x of link?.trafo || []) unk(`link:tr:${x.id}`, x.project ? i18n.t('Koruma koordinasyonu: {name} ({Sr} kVA, uk %{uk}) projedeki trafolarla uyuşmuyor ({list})', { name: x.name, Sr: f(x.Sr, 0), uk: f(x.uk, 2), list: x.project.map((s) => `${f(s.Sr, 0)} kVA, uk ${report ? pctOut(f(s.uk, 2)) : pctUi(f(s.uk, 2))}`).join('; ') })
    : i18n.t('Koruma koordinasyonu: {name} şebeke S"k {was} MVA, projede şimdi {now} MVA', { name: x.name, was: f(x.SkQ, 0), now: f(x.SkQnow, 0) }));
  // girdisi hatalı cihaz değerlendirilemez: rapor sonucunda da yer alır
  for (const e of coord.errors || []) out.push(mk('PROT.INPUT', i18n.t('Koruma koordinasyonu: {v1}', { v1: e }), `err:${e}`));
  for (const t of coord.trafos || []) if (t.error) out.push(mk('PROT.INPUT', i18n.t('Koruma koordinasyonu: {v1}', { v1: t.error }), `tr:${idOf(t.tr)}:err`));
  if (!report) {
    for (const w of coord.warns || []) out.push(mk('PROT.NOTE', i18n.t('Koruma koordinasyonu: {v1}', { v1: w }), `warn:${w}`));
  }
  return out;
}

/** Yıldırım bulgularının çizimdeki çıktı katmanları (MESAJLAR'da yakınlaş / seç) — src/lightning.js LAYERS adları */
export const LPS_LAYERS = {
  'LPS.PLAN': ['YK-KORUNMAYAN'], 'LPS.SECT': ['YK-KESIT-TEMAS'], 'LPS.MESH': ['YK-AG-HATA'], 'LPS.DOWN': ['YK-INIS'], 'LPS.SEP': ['YK-INIS', 'YK-ILETKEN'],
};

/**
 * Yıldırımdan korunma (ext.lightning durumu; son analizler st.last) → ham bulgular.
 * @param {object} st proje verisi ({last: {plan, section, mesh, down}})
 * @param {object|null} sep separationDistance() sonucu (çağıran hesaplar; yoksa ayırma mesafesi atlanır)
 * stale: girdisi değişmiş olumlu sonuçlar (src/lightning/fresh.js lpsStale) → LPS.STALE
 */
export function lpsFindings(st, sep = null, { f = fmtF, report = false, stale = null } = {}) {
  const i18n = report ? I18N_OUT : I18N_UI;
  const out = [];
  const L = st?.last || {};
  const lay = (code) => ({ data: { layers: LPS_LAYERS[code] } });
  if (L.plan && !L.plan.protected) out.push(mk('LPS.PLAN', i18n.t('Yıldırımdan korunma (plan): korunmayan çatı alanı {v1} m²', { v1: f(L.plan.area, 2) }), 'plan', lay('LPS.PLAN')));
  if (L.section && !L.section.protected) out.push(mk('LPS.SECT', i18n.t('Yıldırımdan korunma (kesit): küre yapıya {nStruct} yerde değiyor', { nStruct: L.section.nStruct }), 'section', lay('LPS.SECT')));
  if (L.mesh && !L.mesh.pass) out.push(mk('LPS.MESH', i18n.t('Yıldırımdan korunma (ağ): göz boyutu/örtü koşulu sağlanmıyor'), 'mesh', lay('LPS.MESH')));
  if (L.down && L.down.n < L.down.nReq) out.push(mk('LPS.DOWN', i18n.t('Yıldırımdan korunma: iniş sayısı {n} < gerekli {nReq}', { n: L.down.n, nReq: L.down.nReq }), 'down', lay('LPS.DOWN')));
  if (sep?.ok && sep.pass === false) out.push(mk('LPS.SEP', i18n.t('Yıldırımdan korunma: ayırma mesafesi d = {v1} m < s = {v2} m', { v1: f(sep.dist, 3), v2: f(sep.s, 3) }), 'sep', lay('LPS.SEP')));
  if (sep && !sep.ok && !(st?.dist === '' || st?.dist == null)) out.push(mk('LPS.SEP', i18n.t('Yıldırımdan korunma: ayırma mesafesi hesaplanamadı — {v}', { v: (sep.errors || []).map((e) => (report ? toOut(e) : e)).join('; ') }), 'sep|input', { severity: 'unchecked' }));
  for (const [k, why] of Object.entries(stale || {})) out.push(mk('LPS.STALE', i18n.t('Yıldırımdan korunma ({part}): {why}', { part: i18n.t(LPS_PART[k]), why: lpsStaleText(why, i18n.t) }), `stale:${k}`, { data: { why } }));
  return out;
}
