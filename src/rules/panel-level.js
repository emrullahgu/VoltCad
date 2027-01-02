// Pano düzeyi ek denetimler (besleme kablosu ve ana şalter): kural motoru (src/rules/panel.js) ve PDF hesap raporu
// (src/elreport.js) aynı tanımı kullanır. Saf mantık, DOM yok. Belge: docs/features/pano-tutarlilik.md
// Tali panonun besleme kablosu üst panonun "→" satırında denetlenir; burada yalnız kök panonun beslemesi bakılır.
import { cableConflicts, cableShown } from '../cabletext.js';
import { wrongCount } from './panel-rows.js';
import { given, posOf, wrong } from '../verdict.js';
import { buswayMiss } from '../sc60909.js';
import { izMissText } from '../ampacity.js';
import { isMccbMain, mainIiOf, mainOwnDevice, catalogRecord, selDeviceText } from '../selectivity.js';
import { iiLowX, assumedIi } from '../tcc/devices.js';
import { tOut, fmtNum, fmtNumOut, N_ } from '../i18n.js';
import { rowKey } from '../loadwords.js';
import { toOut } from '../i18nout.js';

/** Beslemenin gerilim düşümü hesaplanabilir mi (boy 0: pano kaynağın yanında — geçerli; boş ya da eksi değil) */
export const feedDropKnown = (pn) => (pn.feeder?.busway ? !buswayMiss(pn.feeder) : given(pn.feeder?.L) && +pn.feeder.L >= 0 && posOf(pn.feeder?.S) != null && !wrong(pn.x));

/** Beslemenin düşümünü bilinmez kılan girdi: 'feedL' | 'feedS' | 'feedLS' | 'feedX' | 'feedBW' (X′) | 'feedBR' (In, R′20) ya da null */
export function feedDropMiss(pn) {
  if (feedDropKnown(pn)) return null;
  const f = pn.feeder || {};
  if (f.busway) return { R: 'feedBR', L: 'feedL', X: 'feedBW' }[buswayMiss(f)];
  const L = !(given(f.L) && +f.L >= 0), S = posOf(f.S) == null;
  return L && S ? 'feedLS' : L ? 'feedL' : S ? 'feedS' : 'feedX';
}
/** net: beslemenin işletme modlarındaki akımı neden bilinmiyor (computeProject res.cumNet) */
export const feedMissText = (miss, t, net = []) => ({
  net: () => t('Kaynaktan Σ%e kontrol edilemedi: {list}', { list: (net || []).map((u) => netLoadWhy(u, t)).join('; ') }),
  feedBW: () => t('Kaynaktan Σ%e kontrol edilemedi: besleme bara kanalının X′ değeri girilmedi'),
  feedBR: () => t('Kaynaktan Σ%e kontrol edilemedi: besleme bara kanalının tipi eksik (In, R′20)'),
  feedS: () => t('Kaynaktan Σ%e kontrol edilemedi: besleme hattının kesiti girilmedi'),
  feedLS: () => t('Kaynaktan Σ%e kontrol edilemedi: besleme hattının boyu ve kesiti girilmedi'),
  sep: () => t('Kaynaktan Σ%e kontrol edilemedi: IT sistemi besleyen ayırma trafosunun gerilim düşümü modelde yok'),
  feedX: () => t('Kaynaktan Σ%e kontrol edilemedi: reaktans x′ geçersiz'),
}[miss] || (() => t('Kaynaktan Σ%e kontrol edilemedi: besleme hattının boyu girilmedi')))();

export const PANEL_LEVEL = {
  'PNL.PDATA': { severity: 'unchecked', clause: 'IEC 60364-4-43 433.1' },
  'PNL.MAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.MAINLF': { severity: 'unchecked', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.MAINCB': { severity: 'warning', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.NOMAIN': { severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.FEEDUNK': { severity: 'unchecked', clause: 'IEC 60364-5-52 523' },
  'PNL.FEEDCABLE': { severity: 'error', clause: 'IEC 60364-5-52 523' },
  'PNL.ICNMOT': { severity: 'warning', clause: 'IEC 60909-0 (6.10)' },
  'PNL.FEEDVD': { severity: 'error', clause: 'IEC 60364-5-52 525' },
  'PNL.ZENET': { severity: 'warning', clause: 'IEC 60364-4-41 411.4.4' },
  'PNL.MAINPOLE': { severity: 'error', clause: 'IEC 60364-4-43 431.1' },
  'PNL.MAINREC': { severity: 'unchecked', clause: '' },
  'PNL.RECORD': { severity: 'warning', clause: '' },
  'PNL.WSTUNK': { severity: 'warning', clause: 'IEC 60364-4-43 434.5.2' },
  'PNL.LFUNK': { severity: 'warning', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.TRAFO': { severity: 'error', clause: 'IEC 60364-1 311' },
  'PNL.TRAFOQ': { severity: 'unchecked', clause: 'IEC 60364-1 311' },
  'PNL.LOADUNK': { severity: 'unchecked', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)' },
  'PNL.LOOPUNK': { severity: 'unchecked', clause: 'IEC 60364-4-41 411.3.2' },
  'PNL.ICNUNK': { severity: 'unchecked', clause: 'IEC 60364-4-43 434.5.1' },
  'PNL.SUMUNK': { severity: 'unchecked', clause: 'IEC 60364-5-52 525' },
};

/**
 * Hesabın sessizce varsayılanla (ks = 1, otomatik ana şalter, besleme şeklinin sınırı, yuvarlanmış kablo sayısı) değiştirdiği
 * geçersiz pano değerleri: "ks = -0,5; n = 2,6" ya da ''. Boş alan varsayılan demektir. U, Ze, x′, Ik3, sıcaklık, gruplama ve
 * besleme L / S kendi "kontrol edilemedi" kurallarında yazılır. demand: talep profili etkin ve ks ek çarpan değil (ks kullanılmaz).
 */
export function panelDataProblem(pn, root = true, demand = false) {
  const f = pn.feeder || {}, out = [];
  const chk = (v, name, bad) => { if (v !== '' && v != null && bad(v)) out.push(`${name} = ${String(v).replace('.', ',')}`); };
  if (!demand) chk(pn.ks, 'ks', (v) => posOf(v) == null);
  chk(pn.mainIn, 'In', wrong);
  for (const [k, n] of [['limitLight', '%e (1)'], ['limitSocket', '%e (2)'], ['limitMotor', '%e (3)'], ['limit', '%e'], ['limitTotal', 'Σ%e']]) chk(pn[k], n, wrong);
  // olanaksız döngü empedansı ya da faz gerilimi (birim hatası, faz-faz değeri): akım ve otomatik kesme onunla kanıtlanmış sayılmaz
  const U = posOf(pn.U), U1 = posOf(pn.U1) ?? 230;
  chk(pn.Ze, 'Ze', (v) => posOf(v) != null && U1 / +v > KA_MAX * 1000);
  if (U != null && U1 > 260 && U1 > 0.7 * U) chk(pn.U1, `U = ${String(pn.U).replace('.', ',')}; U1`, () => true);
  if (root) chk(f.n, 'n', wrongCount); // tali panonun beslemesi üst panonun "→" satırında denetlenir
  return out.join('; ');
}

/** kA olarak girilen alanda bu değerin üstü A ile karıştırılmış sayılır (AG panoda 200 kA üstü Icn / Ik3 yoktur) */
const KA_MAX = 200;
/**
 * Kesme kapasitesi: Icn ≥ Ik3. Ze'den bulunan U0/Ze (res.IkLow, A) yalnız alt sınırdır: Icn'i aşıyorsa kesin uygunsuz, aşmıyorsa kanıt değildir. Rapor, pano penceresi, kural motoru ve asistan aynı sonucu kullanır.
 * Bir cihazın kendi kaydındaki değer (res.icnDev) pano Icn değerinden küçükse o kullanılır; büyükse pano değeri kalır.
 * @returns {{ok: boolean|null, why: null|'Ik3'|'Icn'|'unit'|'net'|'upper', low?: number, icn?: number}} ok null: denetlenemedi (why); low: uygunsuzluk U0/Ze'den (kA); icn: karşılaştırılan değer (kA)
 */
export function icnStatus(pn, res) {
  const ik = posOf(res?.Ik3), field = posOf(pn?.Icn), icn = field == null ? null : Math.min(field, res?.icnDev?.icn ?? field);
  const low = res?.IkLow > 0 ? res.IkLow / 1000 : 0;
  if (icn != null && icn <= KA_MAX && low <= KA_MAX && !(ik >= low) && low > icn + 1e-9) return { ok: false, why: null, low, icn };
  if (ik == null) return { ok: null, why: 'Ik3' };
  if (icn == null) return { ok: null, why: 'Icn' };
  if (ik > KA_MAX || icn > KA_MAX || (field > KA_MAX && icn >= ik)) return { ok: null, why: 'unit' }; // kaydı düşük bir cihaz, pano alanındaki birim hatasını örtmez
  if (icn >= ik && icn < posOf(res?.ik3Net)) return { ok: null, why: 'net', icn };
  if (icn < ik && res?.ik3Upper) return { ok: null, why: 'upper', icn }; // besleme verisi eksik: Ik3 yalnız üst sınır, aşım kanıtı değil (GESBAGLANTI ile aynı)
  return { ok: icn >= ik, why: null, icn };
}
/** Karşılaştırılan Icn pano alanından değil bir cihazın kaydından geliyorsa " (katalog kaydı: devre 3)"; yoksa '' */
export function icnDevText(pn, res, t) {
  const d = res?.icnDev, F = +pn?.Icn, ik = Math.max(+res?.Ik3 || 0, res?.IkLow / 1000 || 0) - 1e-9;
  if (!(d?.icn < F)) return '';
  // yetersiz bütün cihazlar (ve yetersizse pano alanı) Icn değeriyle yazılır: biri düzeltilince öbürü yeni hata gibi çıkmasın
  const bad = [...(res.icnDevs || []), { icn: F, typed: true, pano: pn.name }].filter((x) => x.icn <= F && x.icn < ik && (x.pano || x.icn < F)), many = bad.length > 1;
  return [N_(' (girilen Icn: {dev})'), N_(' (katalog kaydı: {dev})')].map((m, i) => [m, (many ? bad : [d]).filter((x) => !x.typed === !!i)]).filter((x) => x[1].length)
    .map(([m, l]) => t(m, { dev: l.map((x) => (x.pano ?? (x.no == null ? t('Ana şalter') : t('devre {no}', { no: x.no }))) + (many ? `: ${(t === tOut ? fmtNumOut : fmtNum)(x.icn, 2)} kA` : '')).join(', ') })).join('');
}
/** Kesme kapasitesi uygunsuzluğunun metni (t: arayüz ya da rapor çevirmeni) */
export function icnBadText(pn, res, nf, t, src = '') {
  const { low, icn = +pn.Icn || 0 } = icnStatus(pn, res), dev = icnDevText(pn, res, t);
  return low ? t('Kesme kapasitesi: Ze değerinden Ik ≥ U0/Ze = {ik} kA > Icn {icn} kA', { ik: nf(low, 2), icn: nf(icn, 1) }) + dev
    : t('Kesme kapasitesi: Ik3 {Ik3} kA > Icn {Icn} kA{v1}', { Ik3: nf(res.Ik3, 2), Icn: nf(icn, 1), v1: dev + ik3ModeText(res, t) + ik3UpperText(res, t) + src });
}
/**
 * Üst panodan alınan Ik3 (pn.Ik3Up: alındığı anki değer): üst panoya elle girilen akım tali panonunkinden küçük olamaz, üst sınırdır.
 * @param {(name: string) => object} get adından pano
 * @returns {null | {stale: boolean}} null: alan üst panodan alınmamış ya da sonradan elle değiştirilmiş; stale: üst pano (ya da onun değerinin geldiği pano) değişti, sınır artık kanıtlı değil
 */
export function ik3FromUp(pn, get, depth = 0) {
  if (!(pn?.Ik3Up > 0) || +pn.Ik3 !== +pn.Ik3Up) return null;
  const par = pn.parent ? get(pn.parent) : null;
  return { stale: depth > 50 || !(+par?.Ik3 > 0 && +par.Ik3 <= +pn.Ik3Up + 1e-9 && (+par.U || 400) === (+pn.U || 400)) || !!ik3FromUp(par, get, depth + 1)?.stale };
}
/** Tali panoya önerilecek Ik3 üst sınırı (kA) ya da null: yalnız üst panonun değeri elle girilmişse ve ağda başka kaynak yoksa. res: computeProject */
export function ik3Offer(pn, list, res, net = null) {
  const get = (n) => list.find((p) => p.name === n), par = pn?.parent && get(pn.parent), r = res?.get(pn?.name), rp = par && res?.get(par.name), up = par && ik3FromUp(pn, get);
  if (!rp || (+pn.Ik3 > 0 && !up?.stale) || r?.Ik3 > 0 || (r?.IkUnk && !r.ik3UpOld) || !(+par.Ik3 > 0) || ik3FromUp(par, get)?.stale) return null;
  if ((+par.U || 400) !== (+pn.U || 400) || net?.sources?.length || net?.couplings?.length || rp.srcMiss?.length || rp.IkUnk || rp.ik3Net) return null;
  return +rp.Ik3 || null;
}
/** Boyu girilmemiş besleme kablosu Ik3'ü küçültmez: yazılan değer üst sınırdır */
export const ik3UpperText = (res, t) => (res?.ik3Upper === 'P' ? t(' (üst sınır: {pano} panosunun değeri; gerçek akım daha küçüktür)', { pano: res.ik3UpFrom }) : res?.ik3Upper === 'X' ? t(' (besleme bara kanalının X′ değeri girilmedi: Ik3 üst sınırdır)') : res?.ik3Upper ? t(' (besleme hattının boyu girilmedi: Ik3 üst sınırdır)') : '');
/** Ik3 ağ modelinin en elverişsiz işletme modundan geldiyse adı (computeProject res.ik3Mode); yoksa '' */
export const ik3ModeText = (res, t) => (res?.ik3Mode ? t(' (ağ modelinden, işletme modu: {mode}; KISADEVRE)', { mode: t === tOut ? toOut(res.ik3Mode) : res.ik3Mode }) : ''); // program adı ("Normal") belgenin diline çevrilir, kullanıcının verdiği ad kalır
const missList = (res, t) => res.srcMiss.map((s) => (s.cpl ? netLoadWhy(s.why, t) : altMissText(s, t))).join('; ');
/** Bilinen Ik3 yalnız alt sınırsa o değer (kA), değilse null: raporun ve pencerelerin ortak ölçütü */
export const ik3Low = (res) => (res?.srcMiss?.length && res.IkMin > 0 ? res.IkMin / 1000 : null);
/** "Kullanılan Ik3" hücresi (PDF 2.1, Kaynak / trafo penceresi): alt sınır her kaynaktan önce söylenir; bilinmiyorsa '' */
export function ik3UsedText(res, nf, t) {
  const low = ik3Low(res), mode = res.ik3Mode && !(low != null && Math.abs(low - res.IkNet) > 0.001) ? ` (${t === tOut ? toOut(res.ik3Mode) : res.ik3Mode})` : '';
  return low != null ? t('en az {ik} kA', { ik: nf(low, 2) }) + mode : res.IkUnk ? t('kontrol edilemedi') : res.IkNet ? t('ağ {ik} kA', { ik: nf(res.IkNet, 2) }) + mode : '';
}
/** Bilinen Ik3 yalnız alt sınır: değeri ve nedeni (computeProject res.srcMiss, res.IkMin) */
export const ikMinText = (res, t) => t('Ik3 yalnız alt sınır (en az {ik} kA); {list}', { ik: (t === tOut ? fmtNumOut : fmtNum)(res.IkMin / 1000, 2), list: missList(res, t) });
export const icnWhy = (why, t, res = null) => (why === 'upper' ? t('Kesme kapasitesi kontrol edilemedi: Ik3 en çok {ik} kA, Icn değerini aşabilir', { ik: (t === tOut ? fmtNumOut : fmtNum)(res?.Ik3, 2) }) + ik3UpperText(res, t) : why === 'Ik3' && res?.ik3UpOld ? t('Kesme kapasitesi kontrol edilemedi: üst panodan alınan Ik3 ({ik} kA) artık geçerli değil, üst panonun değeri ya da bağlantısı değişti; PANO penceresinde yeniden alın ya da girin', { ik: (t === tOut ? fmtNumOut : fmtNum)(res.ik3UpOld, 2) }) : why === 'Ik3' && res?.IkMin > 0 && res.srcMiss?.some((s) => s.cpl) ? t('Kesme kapasitesi kontrol edilemedi: {list}', { list: ikMinText(res, t) }) : why === 'Ik3' && res?.srcMiss?.some((s) => !s.cpl) ? (res.ik3Typed ? t('Kesme kapasitesi kontrol edilemedi: panoya girilen Ik3 ({ik} kA) akımı hesaplanamayan kaynağı kapsamayabilir; {list}', { ik: (t === tOut ? fmtNumOut : fmtNum)(res.ik3Typed, 2), list: missList(res, t) }) : t('Kesme kapasitesi kontrol edilemedi: {list}', { list: missList(res, t) })) : why === 'Ik3' && t !== tOut ? res?.netSrcUnk ? t('Kesme kapasitesi kontrol edilemedi: ağ modelinde ek kaynak var, proje kaynağının verisi eksik; PANO penceresinde "{button}" düğmesiyle trafo gücünü ve uk değerini girin', { button: t('Kaynak / trafo (IEC 60909)') })
  : res?.zeLack?.S ? t('Kesme kapasitesi kontrol edilemedi: Ik3 hesaplanamadı, {pano} panosunun besleme kesiti S (mm²) girilmedi', { pano: res.zeLack.pano })
  : t('Kesme kapasitesi kontrol edilemedi: Ik3 bilinmiyor; PANO penceresinde "Ik3 kA" alanını ya da "{button}" verilerini girin', { button: t('Kaynak / trafo (IEC 60909)') }) : why === 'net' ? t('Kesme kapasitesi kontrol edilemedi: panoya girilen Ik3, kısa devre hesabının sonucundan küçük; Icn hesaplanan değere yetmiyor') : why === 'Ik3' ? t('Kesme kapasitesi kontrol edilemedi: Ik3 bilinmiyor') : why === 'Icn' ? t('Kesme kapasitesi kontrol edilemedi: Icn girilmedi') : t('Kesme kapasitesi kontrol edilemedi: Ik3 ya da Icn 200 kA üstünde — değer A değil kA girilmeli'));
/** Panoyu besleyen ek kaynakla kesmenin neden denetlenemediği (protection.js altUnproven why): eksik alan, pencere ve düğme adıyla; neden bilinmiyorsa '' */
function altMissText({ name, why }, t) {
  const list = why?.list?.join(', '), head = t('ağ modelinde başka kaynak da besliyor [{name}]', { name });
  const s = {
    data: () => t('kaynağın {list} değeri girilmedi ya da geçersiz: AGMODELI, "{tab}" sekmesi, "{group}" tablosu', { list, tab: t('Kaynaklar ve sistem'), group: t('Ek kaynaklar') }),
    cable: () => t('besleme kablosunun boyu ya da kesiti eksik: {list}', { list }),
    off: () => t('yalnız bu kaynağın beslediği "{mode}" modu hesaba katılmıyor: ISLETMEMODU penceresinde modun "{box}" kutusunu işaretleyin', { mode: t === tOut ? toOut(why.mode) : why.mode, box: t(' hesaba kat').trim() }),
    mode: () => t('yalnız bu kaynağın beslediği işletme modu yok: ISLETMEMODU penceresinde "{button}" düğmesine basıp kaydedin ya da bir modda öteki kaynakların giriş şalterini açık yapın', { button: t('Önerilen modları ekle') }),
    IT: () => t('IT sisteminde ikinci arıza akımı bu kaynak için hesaplanmaz, elle doğrulanmalı'),
  }[why?.k]?.();
  return s ? `${head}: ${s}` : '';
}
/** En büyük kısa devre akımının neden yalnız alt sınır olduğu (scAnalyze bus.srcMiss: verisi eksik ek kaynak, kapalı modu hesaplanmayan kuplaj) */
export function srcMissText(miss, t) {
  const src = miss.filter((s) => !s.cpl);
  return [...(src.length ? [t('Akımı hesaplanamayan ek kaynak: {list}. En büyük kısa devre akımı yalnız alt sınırdır', { list: src.map((s) => `${s.name} (${s.why.list.join(', ')})`).join('; ') })] : []), ...miss.filter((s) => s.cpl).map((s) => netLoadWhy(s.why, t))].join('; ');
}
/** Elle girilen THDi3 nedeniyle denetlenemeyen akım taşıma (r.thdUnk; BOYUTLANDIR ölçüt 1 ile aynı cümle). set: {v: 'In' | 'Ir', In} */
export const thdUnkText = (r, set, nf, t) => (r.thdUnk.out ? t('Ek E: I3n/I1 = %{x} tablo dışı — elle değerlendirin', { x: nf(r.thdUnk.x, 1) })
  : t('THDi3 = %{thd3} ile etkin akım {I} A, {v} = {In} A değerini aşabilir — kontrol edilemedi. HARMONIK penceresine devrenin satırını ya da daha büyük bir şalter girin', { thd3: nf(r.thdUnk.x, 1), I: nf(r.thdUnk.I, 1), v: set.v, In: nf(set.In, 1) }));
/** Elle girilen THDi3 ile düzeltilmiş kapasite (r.IzH) ↔ In ya da Ir */
export const izHText = (r, set, nf, t) => { const v = r.IzH >= set.In - 1e-9 ? '≥' : '<'; return set.v === 'Ir' ? `Iz,h = ${nf(r.kH, 3)} × ${nf(r.IzC, 1)} = ${nf(r.IzH, 1)} A ${v} Ir = ${nf(set.In, 1)} A` : t('Ek E ile düzeltilmiş kapasite Iz,h = {k} × {Iz} = {IzH} A {v} In = {In} A', { k: nf(r.kH, 3), Iz: nf(r.IzC, 1), IzH: nf(r.IzH, 1), v, In: set.In }); };
/** Besleme bara kanalının akım taşıma iletisi (kabloda null: kablonun kendi iletisi kalır): eksik düzeltme girdisi ya da ana şalter > Iz = In·kT·kH·kM */
export const feedBwText = (pn, res, nf, t) => {
  const f = pn.feeder || {}, a = res.feedAmp || {};
  if (!f.busway) return null;
  return a.okIz === false ? t('Besleme bara kanalı {ad}: ana şalter {main} A > Iz = In·kT·kH·kM = {iz} A', { ad: cableShown(f, t), main: mainAmp(res, nf), iz: nf(a.IzH ?? a.IzC, 1) })
    : t('Besleme bara kanalı {ad}: Iz girdisi eksik ya da geçersiz ({list}), akım taşıma kontrol edilemedi', { ad: cableShown(f, t), list: izMissText(a.izMiss || [], t) });
};
/** Ze'yi türetilemez kılan besleme girdileri (computeProject res.zeLack) */
export const zeLackText = (z, t) => [z.bw === 'R' ? t('bara kanalı In, R′20') : z.bw === 'X' ? t('bara kanalı X′') : '', z.L ? 'L (m)' : '', z.S ? 'S (mm²)' : ''].filter(Boolean).join(', ') || "S_PE, x'";
/** Ze neden yok ve nereden girilir (yalnız arayüz; çizim ve raporda kısa metin kalır): besleme kablosu eksikse o kablo, yoksa pano alanı ve kaynak penceresi */
const zeMissText = (res, t) => (t === tOut ? loopMissText('Ze', t) : res?.zeLack ? t('Ze hesaplanamadı, {pano} panosunun besleme kablosunda eksik ya da geçersiz: {list}', { pano: res.zeLack.pano, list: zeLackText(res.zeLack, t) })
  : t('Ze bilinmiyor; PANO penceresinde "Ze Ω" alanını ya da "{button}" verilerini girin', { button: t('Kaynak / trafo (IEC 60909)') }));
/** Otomatik kesmenin denetlenemediği nedenler (panel.js loopMiss; hat boyu "len" satır kuralında). alts: 'SRC' için kaynaklar (row.altMiss) */
export const loopMissText = (miss, t, alts = null) => (miss === 'SRC' && alts?.length ? alts.map((s) => altMissText(s, t) || `${loopMissText('SRC', t)} [${s.name}]`).join('; ') : {
  Ze: () => t('Ze bilinmiyor'), RA: () => t('TT: topraklayıcı direnci RA girilmedi (BOYUTLANDIR komutu, "Koruma" bölümü, RA alanı)'), In: () => t('koruma anma akımı bilinmiyor'), II: () => t('Kompakt şalterin Ii ayarı anma akımından küçük: A olarak girilmeli (kat değil)'), L: () => t('hat boyu girilmedi'), S: () => t('kesit girilmedi'), U: () => t('pano gerilimi geçersiz'),
  DEV: () => t('cihaz kaydında geçerli açma eğrisi yok'),
  SRC: () => t('ağ modelinde başka kaynak (jeneratör, KGK, trafo) da besliyor; o kaynağın beslediği işletme modu eksik ya da hesaplanamadı — modu ISLETMEMODU ile, kaynak verisini AGMODELI ile girin ya da KAK kullanın'),
  bwX: () => t('bara kanalı X′ değeri girilmedi'), bwR: () => t('bara kanalı In, R′20'),
  TTZ: () => t('TT: KAK yok ve döngü empedansı ölçülmedi (türetilen Ze topraklayıcı dirençlerini içermez)'), IDN: () => t('KAK IΔn (mA) girilmedi ya da geçersiz'), CURVE: () => t('açma eğrisinin ani açma üst sınırı bilinmiyor (yalnız B, C, D, K, Z)'), Z: () => t('reaktans x′ ya da PE kesiti geçersiz'), ITKAK: () => t('IT: ikinci arızada KAK ile kesme elle doğrulanmalı'),
}[miss]?.() ?? '');

/** Ana şalter tek bir devrenin akımından küçük (talep akımından değil) */
/** Ana şalter değeri (ardından " A" yazılır): aşırı yük ayarı anma akımından farklıysa "100 A, Ir = 50" */
export const mainAmp = (res, nf) => (res.mainIr ? `${res.main} A, Ir = ${nf(res.mainIr, 1)}` : res.main);
export const mainCircuitText = (res, nf, t) => t('Ana şalter {main} A < en büyük devre akımı {I} A (devre {no})', { main: mainAmp(res, nf), I: nf(res.IbMax.I, 1), no: res.IbMax.no });
const modeName = (s, t) => (t === tOut ? toOut(s) : s); // program adı ("Normal") belgenin diline çevrilir
/** Ana şalter kendi yüküne yetiyor, ağ modelindeki en elverişsiz işletme moduna yetmiyor (computeProject res.netLoad) */
export const mainModeText = (res, nf, t) => t('Ana şalter {main} A < {I} A: "{mode}" işletme modundaki giriş akımı (ağ modelinden; YUKAKISI)', { main: mainAmp(res, nf), I: nf(res.netLoad.I, 1), mode: modeName(res.netLoad.mode, t) });
/** Ana şalterin panonun kendi yüküyle değil bir işletme modunun akımıyla seçildiği; yoksa '' */
export const mainModeNote = (res, nf, t) => (res?.netLoad?.over ? t('En büyük giriş akımı {I} A, "{mode}" işletme modunda (ağ modelinden; YUKAKISI). Ana şalter ve besleme bu akımla denetlenir.', { I: nf(res.netLoad.I, 1), mode: modeName(res.netLoad.mode, t) }) : '');
/** İşletme modu akımının neden yalnız alt sınır olduğu (net/loadflow.js panelNetLoad unk) */
const netLoadWhy = ({ k, list = [] }, t) => ({
  load: () => t('yükü eksik devreler: {list}', { list: list.join(', ') }),
  share: () => t('paralel çalışmada akım paylaşımı için eksik veri: {list}', { list: list.join(', ') }),
  mode: () => t('kuplajın ({list}) kapalı olduğu işletme modu yok: ISLETMEMODU penceresinde "{button}" düğmesine basıp kaydedin; hiç kapatılmayacaksa AGMODELI penceresinde kilitleyin', { list: list.join(', '), button: t('Önerilen modları ekle') }),
  lock: () => t('kilitli şalterin durumunu değiştiren işletme modu hesaba alınmadı ({list}): modu ISLETMEMODU ya da kilidi AGMODELI penceresinde düzeltin', { list: list.map((s) => modeName(s, t)).join('; ') }),
  off: () => t('kuplajın kapalı olduğu "{mode}" modu hesaba katılmıyor: ISLETMEMODU penceresinde modun "{box}" kutusunu işaretleyin', { mode: list.map((s) => modeName(s, t)).join(', '), box: t(' hesaba kat').trim() }),
}[k] || (() => t('yük akışı çözülemedi')))();
export const netUnkText = (unk, t) => t('İşletme modlarındaki giriş akımı ve ana şalter kontrol edilemedi: {list}', { list: (unk || []).map((u) => netLoadWhy(u, t)).join('; ') });
/** Ana şalter en büyük çıkış korumasından küçük: o devre tam yüklenince önce ana şalter açar */
export const mainCbText = (res, nf, t) => t('Ana şalter {main} A, en büyük çıkış korumasından ({In} A, devre {no}) küçük: önce ana şalter açabilir', { main: mainAmp(res, nf), In: nf(res.warnMainCb.In, 1), no: res.warnMainCb.no });
/** Kullanılan topraklama sistemlerinin otomatik kesme kuralları (rapor ve pano penceresi) */
export function loopRules(systems, t, cmin) {
  const out = [], has = (re) => systems.some((s) => re.test(s || 'TN-S'));
  if (has(/^TN/)) out.push(t('TN: IEC 60364-4-41 411.4.4, Zs · Ia ≤ U0. Sağlanmayan devrede KAK varsa TN-S bölümünde Zs · IΔn ≤ U0 ile (411.4.5) değerlendirilir.'));
  if (has(/^TT/)) out.push(t('TT: KAK ile RA·IΔn ≤ 50 V (411.5.3), KAK yoksa Zs·Ia ≤ U0.'));
  if (has(/^IT/)) out.push(t('IT: ikinci arızada 2·Ia·Zs ≤ U, nötr dağıtılıyorsa U0 (411.6.4).'));
  out.push(t('Ia: devre kesici ani açma üst sınırı (B: 5·In, C: 10·In, D: 20·In, IEC 60898-1; K: 14,4·In, Z: 3,6·In, tipik üretici değeri); 125 A üstünde kompakt şalter, 1,2·Ii (IEC 60947-2, tolerans %20; Ii girilmemişse 10·In).'));
  if (has(/^(TN|IT)/)) out.push(t('Kök panoda Ze girilmemişse kaynak/trafo verisinden IEC 60909 faz-PE döngüsü ile türetilir (Dyn trafo, Z(0)T = Z(1)T kabulü); I"k1min = cmin·U0/Ze, cmin = {cmin}.', { cmin }));
  return out.join(' ');
}

/** Kaynak verisinin boş bırakılan alanları ve yapılan kabul (computeProject res.srcAssume): otomatik kesmede güvenli tarafta değildir; yoksa '' */
export const srcAssumeText = (res, t) => (!res?.srcAssume ? '' : t('Kabul: {list}. Gerçek Ze bundan büyük olabilir; otomatik kesme sınıra yakınsa değeri girin (PANO, Kaynak / trafo).', { list: res.srcAssume.map((k) => (k === 'SkQ' ? t('S"kQ girilmedi, şebeke sonsuz güçlü alındı') : t('PkrT girilmedi, trafo direnci 0 alındı'))).join('; ') }));
/** Panoya girilen Ze, ağdan hesaplanan değerden küçük (computeProject res.zeNet): otomatik kesmede büyük olan kullanıldı. BOYUTLANDIR ile aynı ileti; yoksa '' */
export function zeMismatchText(pn, res, nf, t) {
  return res?.zeNet == null ? '' : t('{pano}: kısa devre hesabından Zb = {a} Ω, panoya girilen Ze = {b} Ω uyuşmuyor — otomatik kesmede büyük olan {c} Ω kullanıldı', { pano: pn.name, a: nf(res.zeNet), b: nf(res.Ze), c: nf(res.zeNet) });
}
/** Otomatik kesmesi cetvel alanlarıyla değil kendi kaydıyla (katalog / TCC) denetlenen cihazlar ve kullanılan Ia; yoksa '' */
export function ownDevText(res, nf, t) {
  const L = (res?.rows || []).filter((r) => r.ownDev && r.loop?.Ia > 0).map((r) => `${rowKey(r)} ${selDeviceText(r.ownDev, t === tOut)} (Ia = ${isFinite(r.loop.Ia) ? nf(r.loop.Ia, 0) : '∞'} A)`);
  return L.length ? t('Otomatik kesmede cihaz kaydı (katalog / TCC) kullanıldı: {list}', { list: L.join('; ') }) : '';
}
/** Kendi kaydı olan satırın döngü sonucu (pano penceresi ipucu ve rapor) */
export const ownLoopText = (r, nf, t) => t('Zs = {zs} Ω, {dev} (cihaz kaydı) Ia = {ia} A, Zs·Ia = {zsia} V {op} {u0} V, I"k1min = {ik} A, en büyük hat boyu {lmax} m', {
  zs: nf(r.loop.Zs, 3), dev: selDeviceText(r.ownDev, t === tOut), ia: nf(r.loop.Ia, 0), zsia: nf(r.loop.Zs * r.loop.Ia, 1), op: r.loop.ok ? '≤' : '>', u0: nf(r.loop.Ulim, 0), ik: nf(r.loop.Ikmin, 0), lmax: nf(r.loop.Lmax, 0) });
/** Kullanılmayan katalog kaydının nedeni: 'missing' (kayıt bu bilgisayardaki katalogda yok) | 'changed' (kayıt uygulandıktan sonra tür ya da eğri değişmiş) | 'rating' (kayıtta bu In yok) */
export const recordIssueText = (state, list, t) => (state === 'rating' ? t('Katalog kaydı kullanılmadı, kayıtta bu anma akımı yok; cihaz kontrol edilemedi: {list}', { list }) : state === 'missing' ? t('Katalog kaydı bu katalogda yok (başka bilgisayarda eklenmiş olabilir), alanlardaki değerler kullanıldı: {list}', { list })
  : t('Katalog kaydı kullanılmadı, cihazın türü ya da eğrisi kayıtla uyuşmuyor; alanlardaki değerler geçerli: {list}', { list }));
/** Devreye uymayan ya da verisi eksik katalog kaydı (recordMisfits). unk: yalnız kontrol edilemeyenler; yoksa '' */
export const misfitText = (list, unk, nf, t) => (list || []).filter((q) => q.k.startsWith('no') === unk).map(({ k, id, n, In, need }) => ({
  poles: () => t('{id}: {n} kutuplu cihaz 3 fazlı devrede (3 ya da 4 kutup gerekli)', { id, n }),
  rcdPoles: () => t('{id}: tek fazlı devrede KAK en az 2 kutuplu olmalı', { id }),
  noPoles: () => t('{id}: katalog kaydında kutup sayısı yok, 3 faza uygunluğu kontrol edilemedi', { id }),
  rcdIn: () => t('KAK anma akımı yetersiz: {id} en çok {In} A < {need} A (devre koruması ya da yük akımı)', { id, In: nf(In, 1), need: nf(need, 1) }),
  noRcdIn: () => t('{id}: katalog kaydında KAK anma akımı yok, devreye yeterliliği kontrol edilemedi', { id }),
}[k]())).join('; ');
/** Panodaki kullanılmayan kayıtlar (devre, tali pano çıkışı, ana şalter), her cihaz bir kez; yoksa ''. Anma akımı kayıtta olmayan cihaz kendi kuralındadır */
export function recordNote(res, t) {
  const all = [...(res?.rows || []).filter((r) => r.recIssue).map((r) => [rowKey(r), r.recIssue]), ...(res?.mainRecIssue ? [[t('Ana şalter'), res.mainRecIssue]] : [])];
  return ['missing', 'changed'].map((s) => [s, all.filter((x) => x[1].state === s).map(([n, q]) => `${n} (${q.id})`)]).filter((x) => x[1].length).map(([s, L]) => recordIssueText(s, L.join(', '), t)).join('. ');
}
/** Ii girilmemiş kompakt şalterler (devre, tali pano çıkışı, ana şalter): hesap 10·In kabul eder; yoksa '' */
export function iiAssumedText(pn, res, nf, t) {
  const L = (res?.rows || []).filter((r) => (r.mccb || r.ownDev) && r.IiAssumed && r.IiUsed > 0).map((r) => `${rowKey(r)} (Ii = ${nf(r.IiUsed, 0)} A)`);
  if (isMccbMain(pn, res?.main) && res?.main > 0 && mainIiOf(pn, res.main, catalogRecord(pn.mainCatalogId)) == null) {
    // kaydın cihazı (elektronik birim, ayar aralığı) 10·In kabulüne dayanmıyorsa kabul seçicilik metninde yazılır
    const own = mainOwnDevice(pn, res.main), a = own ? assumedIi(own) : [iiLowX(pn.mainCurve || 'C'), 10];
    if (a?.[1] === 10) L.push(`${t('Ana şalter')} (Ii = ${nf(10 * res.main, 0)} A)${t('; seçicilikte üst cihaz olarak en düşük {a} A', { a: nf(a[0] * res.main, 0) })}`);
  }
  return L.length ? t('Kompakt şalterde Ii girilmedi, 10·In kabul edildi: {list}', { list: L.join(', ') }) : '';
}
const WST_WHY = {
  MOT: (t) => t('motorların kısa devre katkısıyla kanıtlanamıyor'), I2T: (t) => t('koruma cihazının geçirdiği enerji (I²t) bilinmiyor'), IK: (t) => t('en büyük kısa devre akımı bilinmiyor'), SRC: (t) => t('verisi eksik kaynak var'),
  ICN: (t) => t('koruma cihazının kesme kapasitesi bilinmiyor ya da Ik değerinden küçük'), II: (t) => t('kompakt şalterin ani açma ayarı (Ii) girilmedi'), CURVE: (t) => t('koruma cihazının bu akımdaki açma süresi bilinmiyor'),
  PAR: (t) => t('paralel kablolardan yalnız birindeki arızada kanıtlanamıyor'), N: (t) => t('küçük kesitli nötr iletkeni için kanıtlanamıyor'), PE: (t) => t('PE kesiti Ik3 için yetersiz, toprak arızası akımı için kanıtlanamıyor'), FAR: (t) => t('hat sonundaki faz–nötr kısa devresinde ani açma kanıtlanamıyor'),
  FAR2: (t) => t('hat sonundaki iki faz kısa devresinde ani açma kanıtlanamıyor'), ARA: (t) => t('olabilecek arıza akımlarının birinde cihazın geçirdiği enerji (I²t) kablonun dayanımını aşıyor'), KZ: (t) => t('K / Z eğrisinin ani açma eşiği standartta yok, üretici eğrisi girilmedi'), ZE: (t) => t('toprak arızası akımı bilinmiyor (Ze ya da RA girilmedi)'),
  CLS: (t) => t('enerji sınıfından bilinen sınır yetmiyor, üreticinin I²t değeri gerekli'), CLSICN: (t) => t('enerji sınıfı girildi, ama Icn 3, 4,5, 6 ya da 10 kA değil'),
  DEV: (t) => t('koruma cihazının açma eğrisi yok'), ICW: (t) => t('bara kanalı tipinde Icw yok'), DATA: (t) => t('kablo verisi eksik'), IN: (t) => t('koruma cihazı seçilmedi'),
};
export const wstWhyText = (k, t) => WST_WHY[k](t);
/** Kablonun kısa devre dayanımı kanıtlanamayan devreler (row.wst), pano başına tek metin; yoksa ''. PANO satırının "uygun"u bu denetimi kapsamaz */
export function withstandNote(res, t) {
  const rows = (res?.rows || []).filter((r) => r.wst), un = rows.filter((r) => r.wst.status === 'unchecked'), by = new Map();
  for (const r of un) by.set(r.wst.why, [...(by.get(r.wst.why) || []), rowKey(r)]);
  const nos = (L) => (L.length === rows.length ? t('bütün devreler') : L.join(', '));
  return un.length ? t('Kablonun kısa devre dayanımı (I²t ≤ k²S²) kontrol edilemedi, sonuca dahil değil: {list}', { list: [...by].map(([k, L]) => `${WST_WHY[k](t)} (${nos(L)})`).join('; ') }) : '';
}
const LF_WHY = { conv: (t) => t('yük akışı yakınsamadı'), src: (t) => t('enerjili kaynak yok'), calc: (t) => t('yük akışı hesaplanamadı') };
/** Düşen gerilimdeki akım (PNL.INLF / PNL.MAINLF) yük akışı çözülemediği için denetlenemedi (res.lfMiss), pano başına tek metin; yoksa ''. Sonucu değiştirmez */
export function loadFlowNote(res, t) {
  const by = new Map();
  for (const x of res?.lfMiss || []) by.set(x.k, [...(by.get(x.k) || []), ...(x.mode ? [x.mode] : [])]);
  return by.size ? t('Hat sonunda düşen gerilimle akım (yük akışı ≤ 1,05·In) kontrol edilemedi, sonuca dahil değil: {list}', { list: [...by].map(([k, L]) => LF_WHY[k](t) + (L.length ? ` (${L.join(', ')})` : '')).join('; ') }) : '';
}
/** Tek satırın dayanım sonucu (rapor ayrıntısı, uygunsuzluk metni) */
export function withstandText(row, nf, t) {
  const w = row.wst, a = w?.at;
  if (!w || w.status === 'na') return '';
  const lim = row.busway ? 'Icw²·tcw' : 'k²S²', v = { ik: nf(a?.Ik, 0), lim, w: nf(a?.lim, 0) };
  if (w.status === 'unchecked') return t('Kablonun kısa devre dayanımı kontrol edilemedi: {list}', { list: WST_WHY[w.why](t) }) + (a?.lim > 0 ? ` (Ik = ${v.ik} A, ${lim} = ${v.w} A²s)` : '');
  if (a.i2t == null && w.status === 'bad') return t('Ik = {ik} A değerinde koruma cihazı açmıyor: kablonun kısa devre dayanımı sağlanmıyor', v);
  const ok = w.status === 'ok', e = a.i2t ?? a.bound;
  return `${ok ? t('Kablonun kısa devre dayanımı sağlanıyor') : t('Kablonun kısa devre dayanımı sağlanmıyor')}: Ik = ${v.ik} A, I²t ${a.i2t == null ? '≤' : '='} ${nf(e, 0)} A²s ${ok ? '≤' : '>'} ${lim} = ${v.w} A²s`;
}
/** Trafo yükünün ağırlığı: kesin aşım (ΣP > ΣSr) > görünür güç aşımı > altında; eşitse yüklenme oranı */
export const trafoRank = (x) => (!x ? -1 : (!x.unk && x.P > x.Sr + 1e-6 ? 2e6 : x.S > x.Sr + 1e-6 ? 1e6 : phaseOver(x) ? 1e5 : 0) + x.S / x.Sr);
/**
 * Toplam Sr'yi aşmasa da en yüklü fazın sargısı kendi payını (Sr / 3) aşıyor mu: aktif güç aşıyorsa kesin; yalnız görünür güç aşıyorsa sonuç
 * kompanzasyona ve talebin fazlara dağılımına bağlıdır, %10'dan sonra söylenir (kesin faz akımı yük akışındadır)
 */
const phaseOver = (x) => !x.unk && (3 * x.P1 > x.Sr + 1e-6 || 3 * x.S1 > 1.1 * x.Sr);
/** Panonun faz talepleri [S1, S2, S3, P1, P2, P3] (kVA, kW; ana şalterin en yüklü faz akımıyla aynı ölçek) */
export function phaseDemand(r) {
  const kS = r?.Sk > 0 ? r.Pt / Math.max(0.05, r.cos || 1) / r.Sk : 0, kP = r?.Pk > 0 ? r.Pt / r.Pk : 0;
  return [...['L1', 'L2', 'L3'].map((k) => (r?.phS?.[k] || 0) * kS), ...['L1', 'L2', 'L3'].map((k) => (r?.phases?.[k] || 0) * kP)];
}
/** En yüklü faz toplamın üçte birinden %1'den çok büyükse {phase, S1, P1}; dengeli yükte boş */
export function worstPhase(d, S) {
  const i = [0, 1, 2].reduce((a, k) => (d[k] > d[a] ? k : a), 0);
  return 3 * d[i] > 1.01 * S ? { phase: `L${i + 1}`, S1: d[i], P1: d[i + 3] } : {};
}
/**
 * @param {object} pn pano
 * @param {object} res computeProject sonucu
 * @param {(v: number, d?: number) => string} nf sayı biçimi
 * @param {Function} t çeviri (arayüz: t, rapor: tOut)
 * @param {(c: object) => string} conflictText kablo uyuşmazlığı metni
 * @returns {{code: string, text: string}[]}
 */
export function panelLevelIssues(pn, res, nf, t, conflictText) {
  const out = [], f = pn.feeder || {};
  const Id = Math.max(res.It || 0, res.Imax || 0), Ineed = Math.max(Id, res.IbMax?.I || 0, res.netLoad?.I || 0);
  const root = !pn.parent || res.rootFeed !== false;
  const veri = panelDataProblem(pn, root, !!res.demand && !res.demand.useKs);
  if (veri) out.push({ code: 'PNL.PDATA', text: t('Geçersiz pano değeri, sonuç kontrol edilemedi: {liste}', { liste: veri }) });
  if (Ineed > 0 && !res.main && !res.noU) out.push({ code: 'PNL.NOMAIN', text: t('Ana şalter seçilemedi: talep akımı {I} A için uygun anma akımı yok', { I: nf(Ineed, 0) }) });
  if (res.warnMain) out.push({ code: 'PNL.MAIN', text: res.warnMainBy === 'mode' ? mainModeText(res, nf, t) : res.warnMainBy === 'circuit' ? mainCircuitText(res, nf, t) : t('Ana şalter {main} A < talep akımı {I} A (en yüklü faz)', { main: mainAmp(res, nf), I: nf(Id, 1) }) });
  if (res.mainILf > 0) out.push({ code: 'PNL.MAINLF', text: `${t('Ana şalter')}: ${res.mainIr ? t('Yük akışında {I} A > 1,05·Ir = {lim} A: hat sonunda düşen gerilimle akım, şalterin geleneksel açmama akımını aşıyor (IEC 60947-2) — kontrol edilemedi', { I: nf(res.mainILf, 1), lim: nf(1.05 * res.mainIr, 1) }) : t('Yük akışında {I} A > 1,05·In: hat sonunda düşen gerilimle akım, sınır olarak alınan en düşük geleneksel açmama akımını aşıyor (IEC 60947-2: 1,05·In; IEC 60898-1: 1,13·In) — kontrol edilemedi', { I: nf(res.mainILf, 1) })}` });
  if (res.warnMainCb) out.push({ code: 'PNL.MAINCB', text: mainCbText(res, nf, t) });
  const ze = zeMismatchText(pn, res, (v) => nf(v, 4), t);
  if (ze) out.push({ code: 'PNL.ZENET', text: ze });
  const main = (s) => s && out.push({ code: s[0], text: `${t('Ana şalter')}: ${s[1]}` });
  const mp = misfitText(res.mainMisfit, false, nf, t), mu = [misfitText(res.mainMisfit, true, nf, t), res.mainRecIssue?.state === 'rating' ? recordIssueText('rating', `${res.mainRecIssue.id}, ${nf(res.main, 0)} A`, t) : ''].filter(Boolean).join('; ');
  main(mp && ['PNL.MAINPOLE', mp]); main(mu && ['PNL.MAINREC', mu]);
  const kayit = recordNote(res, t);
  if (kayit) out.push({ code: 'PNL.RECORD', text: kayit });
  const wst = withstandNote(res, t);
  if (wst) out.push({ code: 'PNL.WSTUNK', text: wst });
  const lf = loadFlowNote(res, t);
  if (lf) out.push({ code: 'PNL.LFUNK', text: lf });
  const icn = icnStatus(pn, res);
  if (res.IkMotor > 0 && icn.ok && icn.icn < res.Ik3 + res.IkMotor) out.push({ code: 'PNL.ICNMOT', text: t('Kesme kapasitesi motor katkısıyla aşılabilir: Ik3 {ik} kA + motorlar en çok {mot} kA > Icn {icn} kA; KISADEVRE ile hesaplayın', { ik: nf(res.Ik3, 2), mot: nf(res.IkMotor, 2), icn: nf(icn.icn, 1) }) });
  const rows = res.rows || [], add = (code, text) => out.push({ code, text });
  // trafo yüklenmesi: aktif güç bile Sr'yi aşıyorsa kesin; yalnız görünür güç aşıyorsa kompanzasyona bağlıdır
  // normal bağlantı ile en elverişsiz işletme modundan ağır olanı bir kez yazılır; mod ancak normali belirgin aşıyorsa (yük akışının yuvarlaması değil) öne geçer
  const byMode = trafoRank(res.trafoMode) > trafoRank(res.trafo) + 0.005, tr = byMode ? res.trafoMode : res.trafo, trv = tr && { list: tr.names.join(', '), S: nf(tr.S, 1), P: nf(tr.P, 1), Sr: nf(tr.Sr, 0), phase: tr.phase, S1: nf(tr.S1 || 0, 1), P1: nf(tr.P1 || 0, 1), lim: nf(tr.Sr / 3, 1) };
  const inMode = (s) => (byMode ? t('"{mode}" işletme modunda: {text}', { mode: modeName(tr.mode, t), text: s }) : s);
  if (tr?.unk) { if (tr.S > tr.Sr + 1e-6) add('PNL.TRAFOQ', inMode(t('Trafo gücü kontrol edilemedi: beslenen panoların ({list}) talebi {S} kVA > gücü bilinen trafolar {Sr} kVA; paralel kaynağın gücü bilinmiyor', trv))); } // AG şebeke bağlantısı ya da Sr girilmemiş trafo
  else if (tr?.P > tr?.Sr + 1e-6) add('PNL.TRAFO', inMode(t('Trafo aşırı yüklü: beslenen panoların ({list}) talebi {S} kVA ({P} kW) > Sr {Sr} kVA', trv)));
  else if (tr?.S > tr?.Sr + 1e-6) add('PNL.TRAFOQ', inMode(t('Trafo gücü kontrol edilemedi: beslenen panoların ({list}) talebi {S} kVA > Sr {Sr} kVA; aktif güç {P} kW, sonuç kompanzasyona bağlı', trv)));
  else if (tr && phaseOver(tr)) {
    if (3 * tr.P1 > tr.Sr + 1e-6) add('PNL.TRAFO', inMode(t('Trafo {phase} fazında aşırı yüklü: beslenen panoların ({list}) bu fazdaki talebi {S1} kVA ({P1} kW) > Sr / 3 = {lim} kVA; üç faz toplamı {S} kVA', trv)));
    else add('PNL.TRAFOQ', inMode(t('Trafo gücü kontrol edilemedi: beslenen panoların ({list}) {phase} fazındaki talebi {S1} kVA > Sr / 3 = {lim} kVA; aktif güç {P1} kW, sonuç kompanzasyona bağlı', trv)));
  }
  if (rows.length) {
    if (res.incomplete?.length) add('PNL.LOADUNK', t('Yükü eksik devreler: {list} — talep gücü, ana şalter ve gerilim düşümü kontrol edilemedi', { list: res.incomplete.join(', ') }));
    else if (res.noU) add('PNL.LOADUNK', t('Pano gerilimi girilmedi: talep akımı, ana şalter ve gerilim düşümü kontrol edilemedi'));
    else if (res.netLoad?.unk.length) {
      add('PNL.LOADUNK', netUnkText(res.netLoad.unk, t));
      if (res.netLoad.unk.some((u) => u.k === 'mode' || u.k === 'off')) out.at(-1).noMode = true;
      else if (res.netLoad.unk.some((u) => u.k === 'lock')) out.at(-1).lock = true;
    }
    const by = new Map();
    for (const r of rows) if (r.loopMiss && r.loopMiss !== 'L') by.set(r.loopMiss, [...(by.get(r.loopMiss) || []), rowKey(r)]);
    if (by.size) add('PNL.LOOPUNK', t('Otomatik kesme kontrol edilemedi: {list}', { list: [...by].map(([k, nos]) => `${k === 'Ze' ? zeMissText(res, t) : loopMissText(k, t, res.altMiss)}${nos.length < rows.length ? ` (${nos.join(', ')})` : ''}`).join('; ') }));
    // nedeni yalnız ek kaynak olan bulguda giderme yolu ağ penceresidir (rules/panel.js)
    const alt0 = by.size === 1 && by.has('SRC') ? res.altMiss?.find((x) => x.why)?.why.k : null;
    if (['data', 'off', 'mode'].includes(alt0)) out.at(-1).alt = alt0;
    if (icn.ok == null) { add('PNL.ICNUNK', icnWhy(icn.why, t, res)); const cpl = icn.why === 'Ik3' && res.IkMin > 0 && res.srcMiss?.find((s) => s.cpl); if (cpl) out.at(-1)[cpl.why.k === 'lock' ? 'lock' : 'noMode'] = true; else if (icn.why === 'Ik3' && res.srcMiss?.some((s) => !s.cpl)) out.at(-1).src = true; }
    if (res.cumUnk === 'sep' && rows.some((r) => r.cumMiss)) add('PNL.SUMUNK', feedMissText('sep', t));
  } else if (icn.why === 'upper') add('PNL.ICNUNK', icnWhy('upper', t, res));
  if (!root) return out;
  // kök beslemenin sınırı en yüklü fazda da aranır; tali besleme üst panonun satırında denetlenir (PNL.VD)
  const lim = (given(pn.limit) ? +pn.limit : 3) /* boş: rowLimits ile aynı varsayılan (panel.js VD_DEFAULTS.limit) */, vd = res.feed?.pct, vdMax = res.feed?.pctMax;
  const vdText = lim > 0 && vdMax > lim + 1e-9 ? t('Besleme gerilim düşümü %{pct} > sınır %{lim}', { pct: nf(vd > lim + 1e-9 ? vd : vdMax, 2), lim: nf(lim, 1) }) + (vd > lim + 1e-9 ? '' : t(' (en yüklü fazda {v})', { v: `L${[1, 2, 3].find((k) => res.feed.ph?.['L' + k] === vdMax) ?? '?'}` })) : '';
  if (rows.length) {
    if (!(+pn.limitTotal > 0) && !['sayac', 'trafo'].includes(res.supply ?? pn.supply)) add('PNL.SUMUNK', t('Kaynaktan Σ%e sınırı kontrol edilemedi: besleme şekli seçilmedi'));
    else if (!feedDropKnown(pn)) add('PNL.SUMUNK', feedMissText(feedDropMiss(pn), t));
  }
  // yük birden çok fazdaysa besleme üç fazlıdır: 3 damarlı kablo (tek fazlı abonelikten kalan) yetmez; tek fazlı yükte 3 damar doğrudur
  const f3 = Object.values(res.phases || {}).filter((v) => v > 0).length > 1 ? { ...f, phase: '3F' } : f;
  if (!f.busway && cableConflicts(f3).length) out.push({ code: 'PNL.FEEDCABLE', text: t('Kablo adı "{ad}" hesapla uyuşmuyor: {fark}', { ad: f.cable, fark: conflictText(f3) }) });
  if (res.main && res.feedAmp?.needIz) out.push({ code: 'PNL.FEEDUNK', text: t('Besleme kablosu {cable}: Iz′ bilinmiyor, akım taşıma kontrol edilemedi', { cable: f.cable || '—' }) });
  const amp = res.feedAmp || {}, kgUnk = amp.kgMissing || amp.kgOut;
  if (res.main && !amp.needIz && (kgUnk || amp.izMiss?.length) && amp.okIz !== false) {
    out.push({ code: 'PNL.FEEDUNK', ...(f.busway ? { bw: true } : {}), text: feedBwText(pn, res, nf, t) ?? (!amp.izMiss?.length ? t('Besleme kablosu {cable}: gruplama katsayısı bilinmiyor, akım taşıma kontrol edilemedi', { cable: f.cable || '—' })
      : t('Besleme kablosu {cable}: Iz′ düzeltme girdisi eksik ya da geçersiz ({list}), akım taşıma kontrol edilemedi', { cable: f.cable || '—', list: izMissText(kgUnk ? [...amp.izMiss, 'kg'] : amp.izMiss, t) })) });
  }
  else if (res.main && amp.thdUnk && amp.okIz == null) out.push({ code: 'PNL.FEEDUNK', text: `${f.cable || '—'}: ${thdUnkText(amp, { v: res.mainIr ? 'Ir' : 'In', In: res.mainIr ?? res.main }, nf, t)}` });
  if (vdText) add('PNL.FEEDVD', vdText);
  return out;
}
