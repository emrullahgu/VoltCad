// Kural paketi "arc": ark parlaması çalışması (src/arcflash/study.js) bulgularını ortak bulgu şemasına taşır — saf mantık.
// Paket src/ext/arcflash.js tarafından kaydedilir (rules/index.js yerleşik listesine EKLENMEZ: çalışma verisi uygulama
// durumuna — kısa devre ve TCC — bağlıdır). getStudy(ctx) → runArcStudy sonucu ya da null (çalışma kurulmamış).
//
// Not: "E > 40 cal/cm²" bir standart hükmü DEĞİLDİR; kullanıcı eşiği / yaygın uygulama olarak etiketlenir (atıf verilmez).
import { t } from '../i18n.js';

/** Bulgu kodu → {başlık, madde atfı, düzeltme önerisi, komut} */
export const ARC_RULES = {
  'ARC.RANGE': { title: t('IEEE 1584-2018 model aralığı dışında (etiket üretilmez)'), clause: 'IEEE 1584-2018 4.2', fix: t('Gerilim, Ibf, G, D ve muhafaza ölçülerini model aralığına getirin ya da başka bir yöntem kullanın') },
  'ARC.NOTIME': { title: t('Ark süresi (koruma açma süresi) bulunamadı'), clause: 'IEEE 1584-2018 6.9', fix: t('Baranın koruma cihazını (TCC / OG koruma) seçin ya da süreyi elle girin'), fixCmd: 'ARKPARLAMA' },
  'ARC.NOTRIP': { title: t('Koruma ark akımında açmıyor — 2 s sınırı uygulandı'), clause: t('IEEE 1584-2018 Ek B (mühendislik kararı)'), fix: t('Koruma ayarını azaltılmış ark akımına göre düzenleyin; sınırı yalnız mühendislik kararıyla kullanın'), fixCmd: 'ARKPARLAMA' },
  'ARC.T2S': { title: t('Ark süresi 2 s üzerinde'), clause: t('IEEE 1584-2018 Ek B (mühendislik kararı)'), fix: t('Korumayı hızlandırın; 2 s sınırını yalnız mühendislik kararıyla uygulayın'), fixCmd: 'ARKPARLAMA' },
  'ARC.THRESH': { title: t('Olay enerjisi kullanıcı eşiğini aşıyor (yaygın uygulama — standart hükmü değildir)'), clause: '', fix: t('Enerjili çalışmayı önleyin ya da enerjiyi düşürün (bakım anahtarı, ark algılama, hızlı koruma)') },
  'ARC.NOSC': { title: t('Kısa devre sonucu yok'), clause: '', fix: t('KISADEVRE ile hesaplayın ya da baraya elle Ibf girin'), fixCmd: 'KISADEVRE' },
  'ARC.INF': { title: t('Sonsuz kaynak: Ibf belirsiz'), clause: '', fix: t('Kaynağın S"kQ değerini girin (AGMODELI / KISADEVRE)'), fixCmd: 'KISADEVRE' },
  'ARC.GIRDI': { title: t('Girilen değer olanaksız: bara hesaplanmadı'), clause: '', fix: t('ARKPARLAMA penceresinde alanın değerini ve birimini düzeltin'), fixCmd: 'ARKPARLAMA' },
  'ARC.EKSIK': { title: t('Besleme yolunda uzunluğu / kesiti girilmemiş kablo: Ibf belirsiz'), clause: '', fix: t('Pano beslemesinin kablo uzunluğunu ve kesitini girin') },
  'ARC.MOD': { title: t('Kuplajın kapalı olduğu işletme modu hesaplanmadı: en kötü durum belirsiz'), clause: '', fix: t('Kuplajın kapalı olduğu işletme modunu ekleyin'), fixCmd: 'ISLETMEMODU' },
  'ARC.COEF': { title: t('Elektrot düzeni katsayıları örnekle sınanmadı'), clause: t('IEEE 1584-2018 Tablo 1–5'), fix: t('IEEE 1584-2018 satırlarını standart nüshanızla karşılaştırın') },
  'ARC.LABEL': { title: t('Çizimdeki ark etiketi hesap sonucuna uymuyor'), clause: 'NFPA 70E 130.5(H)', fix: t('Etiketi silip ARKETIKET ile yeniden yerleştirin'), fixCmd: 'ARKETIKET' },
  'ARC.DC': { title: t('DC ark hesabı yapılamadı'), clause: 'NFPA 70E Ek D', fix: t('DC gerilimi, Ibf ve ark süresini girin') },
  'ARC.DGUV': { title: t('DGUV-I 203-077: kutu testi sınıfı yetersiz'), clause: 'DGUV-I 203-077', fix: t('Teknik / örgütsel önlem; sınıf değerlerini doğrulayın') },
  'ARC.IAC.IP': { title: t('IEC TR 61641: Ik3max > iç ark test akımı'), clause: 'IEC TR 61641', fix: t('Daha yüksek iç ark beyanlı pano seçin ya da kısa devre akımını sınırlayın') },
  'ARC.IAC.T': { title: t('IEC TR 61641: açma süresi > beyan edilen ark süresi'), clause: 'IEC TR 61641', fix: t('Korumayı hızlandırın ya da beyanı uygun pano seçin') },
  'ARC.IAC.VERI': { title: t('IEC TR 61641 iç ark beyanı eksik ya da olanaksız'), clause: 'IEC TR 61641', fix: t('Beyanın test akımını kA, süresini s olarak girin'), fixCmd: 'ARKPARLAMA' },
  'ARC.IAC.NODATA': { title: t('IEC TR 61641 iç ark beyanı yok'), clause: 'IEC TR 61641', fix: t('Pano üreticisinin beyanını ARKPARLAMA → bara ayarına ya da katalog kaydına (IAC) girin'), fixCmd: 'ARKPARLAMA' },
};

/** Çalışma bulgusu → ham bulgu (makeFinding girdisi) */
export function arcIssueToFinding(i) {
  const meta = ARC_RULES[i.code] || {};
  const panel = typeof i.busId === 'string' && i.busId.startsWith('P:') ? i.busId.slice(2) : null;
  return {
    code: i.code, severity: i.severity, message: i.text, clause: meta.clause ?? '', fix: meta.fix ?? null, fixCmd: meta.fixCmd ?? null,
    refs: { uids: [], panel, circuit: null, ents: [] }, key: `${i.busId ?? ''}|${i.code}|${i.text}`, data: { bus: i.bus, ...(i.data || {}) },
  };
}

/**
 * Paket üretici.
 * @param {(ctx) => ({issues: object[]} | null)} getStudy
 */
export function arcRulePack(getStudy) {
  const cache = new WeakMap();
  const study = (ctx) => {
    if (!ctx || typeof ctx !== 'object') return getStudy(ctx);
    if (!cache.has(ctx)) cache.set(ctx, getStudy(ctx));
    return cache.get(ctx);
  };
  const by = (pred) => (t, ctx) => {
    const R = study(ctx);
    return R ? R.issues.filter((i) => pred(i.code)).map(arcIssueToFinding) : null;
  };
  return {
    id: 'arc', name: t('Ark parlaması'), version: '1', source: 'arcflash',
    desc: t('ARKPARLAMA çalışması: IEEE 1584-2018 model aralığı, ark süresi, kullanıcı enerji eşiği, DGUV-I 203-077, IEC TR 61641 iç ark beyanı'),
    rules: [
      { code: 'ARC.IEEE', scope: 'project', severity: 'warning', title: t('IEEE 1584-2018 çalışması (aralık, ark süresi, kısa devre)'), clause: 'IEEE 1584-2018', codes: ['ARC.RANGE', 'ARC.NOTIME', 'ARC.NOTRIP', 'ARC.T2S', 'ARC.NOSC', 'ARC.INF', 'ARC.GIRDI', 'ARC.EKSIK', 'ARC.MOD', 'ARC.COEF', 'ARC.DC'], check: by((c) => ['ARC.RANGE', 'ARC.NOTIME', 'ARC.NOTRIP', 'ARC.T2S', 'ARC.NOSC', 'ARC.INF', 'ARC.GIRDI', 'ARC.EKSIK', 'ARC.MOD', 'ARC.COEF', 'ARC.DC'].includes(c)) },
      { code: 'ARC.THRESH', scope: 'project', severity: 'warning', title: ARC_RULES['ARC.THRESH'].title, clause: '', check: by((c) => c === 'ARC.THRESH') },
      { code: 'ARC.LABEL', scope: 'project', severity: 'error', title: ARC_RULES['ARC.LABEL'].title, clause: 'NFPA 70E 130.5(H)', check: by((c) => c === 'ARC.LABEL') },
      { code: 'ARC.DGUV', scope: 'project', severity: 'warning', title: ARC_RULES['ARC.DGUV'].title, clause: 'DGUV-I 203-077', check: by((c) => c === 'ARC.DGUV') },
      { code: 'ARC.IAC', scope: 'project', severity: 'error', title: t('IEC TR 61641 iç ark beyanı denetimi'), clause: 'IEC TR 61641', codes: ['ARC.IAC.IP', 'ARC.IAC.T', 'ARC.IAC.VERI', 'ARC.IAC.NODATA'], check: by((c) => c.startsWith('ARC.IAC')) },
    ],
  };
}
