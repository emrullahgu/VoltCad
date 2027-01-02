// Pano cetveli satır kuralları (veri + küçük yüklem işlevleri) — saf mantık, DOM yok, içe aktarma yok.
// panel.js rowIssues bu listeyi bağdaştırıcı olarak kullanır (çıktısı birebir aynı: {kind, text, warn?});
// kural motoru (src/rules.js, paket src/rules/panel.js) aynı tanımlardan bulgu üretir.
// Belge: docs/features/rules.md
//
// x (satır bağlamı) = {pn, row, lim, limT, EPS, nf, KINDS, kindOf, rcdOf, rcdLabel}
// Her kural: {kind, code, severity: 'error'|'warning'|'unchecked', warn?: true, unk?: true, clause, fix, when(x), text(x)}
// unk: girdi eksik olduğu için denetim yapılamadı (şiddet 'unchecked'): ne "uygun" ne "uygun değil" sayılır.
// own: true olan kural başka bir paketten gelir (koruma paketi, src/net/protection.js): kural motoru ve rapor sonucu onu oradan alır, ikinci kez yazmaz.
// Sıra önemlidir: rowIssues çıktısındaki sırayla aynıdır.
// Madde numaraları IEC 60364 serisine göredir (yalnız madde numarası ve kendi ifademiz; standart metni kopyalanmaz).
import { lowerFirst, t as tUI, tOut } from '../i18n.js';
import { cableConflicts } from '../cabletext.js';
import { izMissText, typicalCurve, MAGNETIC, CMIN } from '../ampacity.js';
import { lvVolt } from '../verdict.js';
import { usedDeviceText } from '../selectivity.js';
import { loopMissText, netUnkText, withstandText, misfitText, recordIssueText, izHText, thdUnkText } from './panel-level.js';
import { medicalOf } from '../medical.js';
import { panelProtErrors } from '../net/protection.js';
import { toOut } from '../i18nout.js';

/** Çevirmen: arayüz dili; inOutLang içinde belgenin çıktı dili (çevrilen maddeler bu yüzden get ile okunur) */
let t = tUI;
export function inOutLang(fn) { const old = t; t = tOut; try { return fn(); } finally { t = old; } }

const protOf = (x, unk = false) => panelProtErrors(x.pn, { sys: x.row.sys, row: x.row }).filter((q) => !!q.unk === unk);
const protText = (x, unk) => protOf(x, unk).map((q) => (t === tOut ? toOut(q.text) : q.text)).join('; ');
const bad = (v) => v !== '' && v != null && !Number.isFinite(+v);
/** Paralel kablo sayısı kesirli, eksi ya da okunamıyor (boş ve 0: tek kablo). 2,6 → 3 kablo sayılıp Iz′ büyük çıkardı */
export const wrongCount = (n) => n !== '' && n != null && !(Number.isInteger(+n) && +n >= 0);
/** Hesabı anlamsız kılan girdi: neden metni ya da null */
export function rowDataProblem({ pn, row }) {
  const U = row.phase === '3F' ? pn.U : pn.U1;
  if (!lvVolt(U)) return t('pano gerilimi geçersiz');
  if (row.phase !== undefined && !['L1', 'L2', 'L3', '3F'].includes(row.phase)) return t('faz seçilmemiş');
  for (const [k, n] of [['P', 'P'], ['cos', 'cos φ'], ['L', 'L'], ['S', 'S'], ['In', 'In']]) if (bad(row[k])) return t('{alan} sayı değil', { alan: n });
  if (wrongCount(row.n)) return t('paralel kablo sayısı tam sayı olmalı');
  if (+row.P < 0 || +row.L < 0) return t('eksi güç ya da uzunluk');
  if (row.cos != null && row.cos !== '' && !(+row.cos > 0 && +row.cos <= 1)) return t('cos φ 0 ile 1 arasında olmalı');
  if (row.I != null && !row.busway && !(+row.S > 0)) return t('kesit girilmemiş');
  if (noRating(row)) return t('Ib için uygun anma akımı yok; devreyi bölün');
  return null;
}
/** Ib biliniyor ama dizide onu karşılayan anma akımı yok: eksik girdi değil, uygunsuzluktur */
const noRating = (row) => row.I > 0 && !row.InUsed;
/** Aşırı yükte karşılaştırılan değer: ayarlı şalterde Ir, yoksa In */
const setOf = (row) => ({ v: row.IrUsed ? 'Ir' : 'In', In: row.IrUsed ?? row.InUsed });
const MISSING = { P: () => t('güç P'), cos: () => 'cos φ', load: () => t('tali pano yükü'), guc: () => t('çizimdeki sembollerin bir bölümünün gücü'), lim: () => t('%e sınırı'), x: () => t('reaktans x′ geçersiz'), Spe: () => t('PE kesiti geçersiz'), IDN: () => t('KAK IΔn (mA)'), bwX: () => t('bara kanalı X′') };
/** computePanel'in bulduğu eksik girdiler (gerilim ve kesit "data" kuralında, hat boyu "len" kuralında) */
const missingOf = (row) => (row.missing || []).filter((k) => MISSING[k] && !(k === 'cos' && row.cos != null && row.cos !== '')); // dolu ama geçersiz cos φ "data" kuralında
const conflictText = (q) => ({
  mat: () => t('iletken adda {a}, hesapta {b}', { a: q.text, b: q.calc }),
  S: () => t('kesit adda {a} mm², hesapta {b} mm²', { a: q.text, b: q.calc }),
  Spe: () => t('koruma iletkeni adda {a} mm², hesapta {b} mm²', { a: q.text, b: q.calc }),
  cores: () => t('üç fazlı devrede kablo {a} damarlı', { a: q.text }),
  n: () => t('paralel kablo adda {a}, hesapta {b}', { a: q.text, b: q.calc }),
}[q.key]());
/** Kablo adı ↔ hesap uyuşmazlığı metni (yoksa '') */
export const cableConflictText = (c) => cableConflicts(c).map(conflictText).join('; ');

/** Hesapta kullanılan eğri: satırın kendi kaydı varsa onunki (kompakt şalter kaydında yok) */
const usedCurve = (r) => (r.ownDev ? (r.ownDev.parametric?.model === 'MCB-60898' ? r.ownDev.device.curve : null) : r.mccb ? null : r.curve);
const tnLoopText = (x) => t('Zs·Ia = {v1} Ω × {v2} A = {v3} V > U0 = {v4} V (otomatik kesme sağlanmıyor; en büyük boy {v5} m)', { v1: x.nf(x.row.loop.Zs, 3), v2: x.nf(x.row.loop.Ia, 0), v3: x.nf(x.row.loop.Zs * x.row.loop.Ia, 0), v4: x.pn.U1 || 230, v5: x.nf(x.row.loop.Lmax, 0) });

export const BW_FIX = [t('Daha yüksek anma akımlı bara kanalı tipi seçin (BARAKANALI)'), t('BARAKANALI penceresinde ortam sıcaklığını (Ta), kH ve kM değerlerini, tipin In ve kT verisini girin')];
export const ROW_RULES = [
  {
    kind: 'data', code: 'PNL.DATA', severity: 'unchecked', unk: true, clause: 'IEC 60364-4-43 433.1',
    fix: t('Devrenin eksik ya da geçersiz girdisini düzeltin'),
    when: (x) => !!rowDataProblem(x) && !noRating(x.row),
    text: (x) => t('Hesap yapılamadı: {neden}', { neden: rowDataProblem(x) }),
  },
  {
    kind: 'data', code: 'PNL.NORATING', severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
    fix: t('Anma akımı Ib\'den büyük koruma cihazı seçin ya da devreyi bölün'),
    when: (x) => noRating(x.row),
    text: (x) => t('Hesap yapılamadı: {neden}', { neden: rowDataProblem(x) }),
  },
  {
    kind: 'miss', code: 'PNL.MISSING', severity: 'unchecked', unk: true, clause: 'IEC 60364-4-43 433.1',
    fix: t('Devrenin eksik ya da geçersiz girdisini düzeltin'),
    when: (x) => missingOf(x.row).length > 0 || !!x.row.missing?.includes('net'),
    text: (x) => [missingOf(x.row).length ? t('Kontrol edilemedi — girilmedi: {list}', { list: missingOf(x.row).map((k) => MISSING[k]()).join(', ') }) : '', x.row.missing.includes('net') ? netUnkText(x.row.netUnk, t) : ''].filter(Boolean).join('; '),
  },
  {
    kind: 'cable', code: 'PNL.CABLE', severity: 'error', clause: 'IEC 60364-5-52 523',
    fix: t('Kablo adını ya da hesap kesitini düzeltin: metraj ve tek hat adı, hesap kesiti kullanır'),
    when: (x) => !x.row.busway && cableConflicts(x.row).length > 0,
    text: (x) => t('Kablo adı "{ad}" hesapla uyuşmuyor: {fark}', { ad: x.row.cable, fark: cableConflictText(x.row) }),
  },
  {
    kind: 'rec', code: 'PNL.DEVFIT', severity: 'error', clause: 'IEC 60364-4-43 431.1',
    fix: t('Cihazı katalogdan yeniden seçin ya da kaydı kataloğa içe aktarın'),
    when: (x) => !!misfitText(x.row.recMisfit, false, x.nf, t),
    text: (x) => misfitText(x.row.recMisfit, false, x.nf, t),
  },
  {
    kind: 'rec', code: 'PNL.DEVREC', severity: 'unchecked', unk: true, clause: 'IEC 60364-4-43 431.1',
    fix: t('Cihazı katalogdan yeniden seçin ya da kaydı kataloğa içe aktarın'),
    when: (x) => x.row.recIssue?.state === 'rating' || !!misfitText(x.row.recMisfit, true, x.nf, t),
    text: (x) => [x.row.recIssue?.state === 'rating' ? recordIssueText('rating', `${x.row.recIssue.id}, ${x.nf(x.row.InUsed, 1)} A`, t) : '', misfitText(x.row.recMisfit, true, x.nf, t)].filter(Boolean).join('; '),
  },
  {
    kind: 'dup', code: 'PNL.DUPNO', severity: 'error', clause: 'IEC 60364-5-51 514.1',
    fix: t('Pano içinde her devreye farklı bir numara verin'),
    when: (x) => !x.row.virtual && x.row.no !== '' && x.row.no != null && (x.pn.circuits || []).filter((c) => String(c.no) === String(x.row.no)).length > 1,
    text: (x) => t('{no} numaralı devre panoda birden çok', { no: x.row.no }),
  },
  {
    kind: 'nono', code: 'PNL.NONO', severity: 'warning', clause: 'IEC 60364-5-51 514.1',
    fix: t('Pano içinde her devreye farklı bir numara verin'),
    when: (x) => !x.row.virtual && (!!x.row.noKey || (x.row.no != null && !String(x.row.no).trim())), // noKey: computePanel numarasız satıra yazar
    text: () => t('Devre numarası yok'),
  },
  {
    kind: 'In', code: 'PNL.IN', severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
    fix: t('Anma akımı Ib\'den büyük koruma cihazı seçin ya da devreyi bölün'),
    when: (x) => !!x.row.warnIn,
    text: (x) => (x.row.IrUsed ? t('Ir {Ir} A (In {In} A) < Ib {Ib} A: şalterin aşırı yük ayarı yük akımının altında', { Ir: x.nf(x.row.IrUsed, 1), In: x.row.InUsed, Ib: x.nf(Math.max(x.row.I, +x.row.Imax || 0), 1) }) : t('In {InUsed} A < Ib {v1} A (In ≥ Ib sağlanmıyor)', { InUsed: x.row.InUsed, v1: x.nf(Math.max(x.row.I, +x.row.Imax || 0), 1) })),
  },
  {
    kind: 'InLf', code: 'PNL.INLF', severity: 'unchecked', unk: true, clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
    fix: t('Kesiti büyütün ya da hat boyunu kısaltın'),
    when: (x) => x.row.ILf > 0,
    text: (x) => (x.row.IrUsed ? t('Yük akışında {I} A > 1,05·Ir = {lim} A: hat sonunda düşen gerilimle akım, şalterin geleneksel açmama akımını aşıyor (IEC 60947-2) — kontrol edilemedi', { I: x.nf(x.row.ILf, 1), lim: x.nf(1.05 * x.row.IrUsed, 1) }) : t('Yük akışında {I} A > 1,05·In: hat sonunda düşen gerilimle akım, sınır olarak alınan en düşük geleneksel açmama akımını aşıyor (IEC 60947-2: 1,05·In; IEC 60898-1: 1,13·In) — kontrol edilemedi', { I: x.nf(x.row.ILf, 1) })),
  },
  {
    kind: 'Iz', code: 'PNL.IZ', severity: 'error', clause: 'IEC 60364-4-43 433.1 (In ≤ Iz)',
    fix: t('Kesiti büyütün (pano düzenleyicisi: Kesitleri boyutlandır) ya da anma akımını düşürün'), bwFix: BW_FIX[0],
    when: (x) => x.row.okIz === false,
    text: (x) => (x.row.IzH != null && !x.row.busway ? `THDi3: ${izHText(x.row, setOf(x.row), x.nf, t)}${x.row.Sin ? t('; en az {v} mm²', { v: x.nf(x.row.Sin, 1) }) : ''}` : x.row.IrUsed ? t('Ir {Ir} A > Iz′ {Iz} A: şalterin aşırı yük ayarı kablonun akım taşıma kapasitesinden büyük', { Ir: x.nf(x.row.IrUsed, 1), Iz: x.nf(x.row.IzC, 1) }) : t('In {InUsed} A > Iz′ {v1} A (In ≤ Iz′ sağlanmıyor{v2})', { InUsed: x.row.InUsed, v1: x.nf(x.row.IzC, 1), v2: x.row.Sin ? t('; en az {v} mm²', { v: x.nf(x.row.Sin, 1) }) : '' })),
  },
  {
    kind: 'i2', code: 'PNL.I2', severity: 'error', clause: 'IEC 60364-4-43 433.1 (I2 ≤ 1,45·Iz)',
    fix: t('Kesiti büyütün ya da anma akımını düşürün; aM sigortada aşırı yük korumasını ayrıca sağlayın'),
    when: (x) => x.row.i2?.ok === false && x.row.okIz !== false,
    text: (x) => (x.row.i2.I2 == null ? t('aM sigorta: aşırı yük koruması yok') : t('I2 = {I2} A > 1,45·Iz′ = {lim} A (I2 ≤ 1,45·Iz′ sağlanmıyor)', { I2: x.nf(x.row.i2.I2, 1), lim: x.nf(x.row.i2.lim, 1) })),
  },
  {
    kind: 'i2am', code: 'PNL.I2AM', severity: 'unchecked', unk: true, clause: 'IEC 60364-4-43 433.1 (I2 ≤ 1,45·Iz)',
    fix: t('aM sigortalı devrede aşırı yük korumasını (motorda termik röle) ayrıca sağlayın ve denetleyin'),
    when: (x) => x.row.i2?.ok === null,
    text: (x) => `${t('aM sigorta: aşırı yük koruması yok')} — ${t('aşırı yük korumasını veren ikinci cihaz (termik röle) kontrol edilemedi')}`,
  },
  {
    kind: 'IzEl', code: 'PNL.IZEL', severity: 'unchecked', unk: true, clause: 'IEC 60364-5-52 523',
    fix: t('Kablonun akım taşıma kapasitesini (Iz′) cetvelde elle girin'),
    when: (x) => !!x.row.needIz,
    text: (x) => t('Iz′ elle girilmeli{v1}', { v1: x.izWhy ? ` (${x.izWhy})` : '' }),
  },
  {
    kind: 'thd3', code: 'PNL.THD3', severity: 'unchecked', unk: true, clause: 'IEC 60364-5-52 Ek E',
    fix: t('BOYUTLANDIR ile denetleyin'),
    when: (x) => !!x.row.thdUnk && x.row.okIz == null,
    text: (x) => thdUnkText(x.row, setOf(x.row), x.nf, t),
  },
  {
    kind: 'e', code: 'PNL.VD', severity: 'error', get clause() { return t('IEC 60364-5-52 525; İç Tesisler Yönetmeliği gerilim düşümü sınırları'); },
    fix: t('Kesiti büyütün ya da hat boyunu kısaltın'),
    when: (x) => x.lim > 0 && ((x.row.pct != null && x.row.pct > x.lim + x.EPS) || x.row.pctMax > x.lim + x.EPS), // pctMax: tali pano beslemesinde en yüklü faz
    text: (x) => (!(x.row.pct > x.lim + x.EPS) ? t('Besleme gerilim düşümü %{pct} > sınır %{lim}', { pct: x.nf(x.row.pctMax, 2), lim: x.nf(x.lim, 1) }) + t(' (en yüklü fazda {v})', { v: x.row.pctPh }) : t('%e {v1} > sınır %{v2}{v3} (en az {v4} mm²)', { v1: x.nf(x.row.pct, 2), v2: x.nf(x.lim, 1), v3: x.row.kind && x.KINDS[x.row.kind] ? ` (${lowerFirst(x.KINDS[x.row.kind], x.lang)})` : '', v4: x.nf(x.row.Se, 1) })),
  },
  {
    kind: 'cum', code: 'PNL.VDSUM', severity: 'error', clause: 'IEC 60364-5-52 525',
    fix: t('Besleme ya da devre kesitini büyütün'),
    when: (x) => x.limT > 0 && x.row.cum != null && x.row.cum > x.limT + x.EPS,
    text: (x) => t('kaynaktan Σ%e {v1} > sınır %{v2}', { v1: x.nf(x.row.cum, 2), v2: x.nf(x.limT, 1) }),
  },
  {
    kind: 'cumUnb', code: 'PNL.VDUNB', severity: 'error', clause: 'IEC 60364-5-52 525',
    fix: t('Tek fazlı devreleri fazlara dağıtın ya da besleme kesitini büyütün'),
    when: (x) => x.limT > 0 && x.row.cum != null && x.row.cum <= x.limT + x.EPS && x.row.cumMax > x.limT + x.EPS,
    text: (x) => t('faz dengesizliğiyle kaynaktan Σ%e {v1} > sınır %{v2} (dengeli yükte {v3})', { v1: x.nf(x.row.cumMax, 2), v2: x.nf(x.limT, 1), v3: x.nf(x.row.cum, 2) }),
  },
  {
    kind: 'len', code: 'PNL.LEN', severity: 'unchecked', warn: true, unk: true, clause: 'IEC 60364-5-52 525',
    fix: t('Hat boyunu girin ya da çizimden güncelleyin'),
    when: (x) => +x.row.P > 0 && !(Math.abs(+x.row.L) > 0),
    text: () => t('Hat boyu girilmedi: gerilim düşümü ve otomatik kesme devre için kontrol edilemedi'),
  },
  {
    kind: 'loop', code: 'PNL.LOOP', severity: 'error', clause: 'IEC 60364-4-41 411.4.4 (Zs·Ia ≤ U0)',
    fix: t('Hat boyunu kısaltın, PE/faz kesitini büyütün ya da ≤ 30 mA KAK ekleyin (TN-S)'),
    when: (x) => !!(x.row.loop && x.row.loop.ok === false && !x.row.loop.viaRcd),
    text: (x) => (x.row.loop.tt ? t('TT: RA·IΔn = {ra} Ω × {idn} A = {v} V > 50 V (otomatik kesme sağlanmıyor; IEC 60364-4-41 411.5.3)', { ra: x.nf(x.row.loop.Ra, 1), idn: x.nf(x.row.loop.IdN / 1000, 3), v: x.nf(x.row.loop.V, 1) })
      : x.row.loop.sys === 'IT' ? t('IT ikinci arıza: 2·Ia·Zs = {v1} V > {v2} V (otomatik kesme sağlanmıyor; IEC 60364-4-41 411.6.4)', { v1: x.nf(2 * x.row.loop.Zs * x.row.loop.Ia, 0), v2: x.nf(2 * x.row.loop.Ulim, 0) }) : tnLoopText(x)),
  },
  {
    kind: 'loopRcd', code: 'PNL.LOOPRCD', severity: 'warning', warn: true, clause: 'IEC 60364-4-41 411.4.5',
    fix: t('Bölümün TN-S (PE ayrı) olduğunu doğrulayın'),
    when: (x) => !!x.row.loop?.viaRcd,
    text: (x) => (x.row.mccb ? t('Kompakt şalter ile otomatik kesme sağlanmıyor (Zs·Ia = {v1} V > U0); {v2} KAK ile sağlanır — yalnız TN-S (PE ayrı) bölümde geçerlidir (IEC 60364-4-41 411.4.5)', { v1: x.nf(x.row.loop.Zs * x.row.loop.Ia, 0), v2: x.rcdLabel(x.row) }) : t('MCB ile otomatik kesme sağlanmıyor (Zs·Ia = {v1} V > U0); {v2} KAK ile sağlanır — yalnız TN-S (PE ayrı) bölümde geçerlidir (IEC 60364-4-41 411.4.5)', { v1: x.nf(x.row.loop.Zs * x.row.loop.Ia, 0), v2: x.rcdLabel(x.row) })),
  },
  {
    kind: 'wst', code: 'PNL.WST', severity: 'error', clause: 'IEC 60364-4-43 434.5.2',
    fix: t('Kesiti büyütün ya da daha hızlı açan / akım sınırlayan koruma cihazı seçin'),
    when: (x) => x.row.wst?.status === 'bad',
    text: (x) => withstandText(x.row, x.nf, t),
  },
  {
    // açık uzman sorusu: iki yöntem değiştirilmedi, sonuç ayrışınca söylenir (BOYUTLANDIR 3. ölçüt aynı şeyi ters yönden yazar)
    kind: 'loopCmin', code: 'PNL.LOOPCMIN', severity: 'warning', warn: true, clause: 'IEC 60364-4-41 411.4.4',
    fix: t('BOYUTLANDIR ile denetleyin; hat boyunu kısaltın ya da PE / faz kesitini büyütün'),
    when: (x) => { const l = x.row.loop; return !!l && !l.tt && l.sys !== 'IT' && l.ok && l.okRcd !== true && l.Zs * l.Ia > CMIN * l.Ulim + x.EPS; },
    text: (x) => t('Otomatik kesme sınıra yakın: Zs·Ia = {v1} V ≤ U0 = {u0} V, ama cmin·U0 = {v2} V değerini aşıyor — cmin ile denetleyen BOYUTLANDIR bu devrede farklı (uygun değil) sonuç verebilir', { v1: x.nf(x.row.loop.Zs * x.row.loop.Ia, 1), u0: x.nf(x.row.loop.Ulim, 0), v2: x.nf(CMIN * x.row.loop.Ulim, 1) }),
  },
  {
    kind: 'curveTyp', code: 'PNL.CURVETYP', severity: 'warning', warn: true, clause: 'IEC 60898-1',
    fix: t('Ani açma sınırlarını üretici verisinden doğrulayın'),
    when: (x) => typicalCurve(usedCurve(x.row)) && !!((x.row.loop && !x.row.loop.tt) || x.row.motor),
    text: (x) => t('{curve} eğrisi IEC 60898-1\'de tanımlı değil: ani açma üst sınırı {m}·In alındı (üretici belgelerindeki en yüksek değer), üretici verisiyle doğrulayın', { curve: usedCurve(x.row), m: x.nf(MAGNETIC[usedCurve(x.row)], 1) }),
  },
  {
    kind: 'rcd', code: 'PNL.RCD', severity: 'error', clause: 'IEC 60364-4-41 411.3.3',
    fix: t('Priz devresine ≤ 30 mA kaçak akım koruma (KAK) ekleyin'),
    when: (x) => !x.row.virtual && x.kindOf(x.row) === 'priz' && !x.rcdOf(x.row) && !(String(x.pn.med) === '2' && x.row.sys === 'IT'), // tıbbi IT'de KAK istenmez (PNL.MED "kontrol edilemedi" yazar)
    text: () => t('Priz devresinde ≤ 30 mA KAK yok (IEC 60364-4-41 411.3.3 ek koruma)'),
  },
  {
    kind: 'rcd', code: 'PNL.RCD30', severity: 'error', clause: 'IEC 60364-4-41 411.3.3',
    fix: t('KAK anma kaçak akımını 30 mA ya da altına indirin'),
    when: (x) => { if (x.row.virtual || x.kindOf(x.row) !== 'priz') return false; const r = x.rcdOf(x.row); return !!r && r.IdN > 30; },
    text: (x) => t('Priz devresinde KAK {v1} mA > 30 mA (411.3.3 ek koruma için ≤ 30 mA)', { v1: x.rcdOf(x.row).IdN }),
  },
  {
    kind: 'prot', code: 'PNL.PROT', severity: 'error', own: true, clause: 'IEC 60364-5-53 531.3.3',
    fix: t('KAK tipini yükün türüne ve topraklama sistemine göre seçin'),
    when: (x) => protOf(x).length > 0,
    text: (x) => protText(x, false),
  },
  {
    // yük türü açıklamadan tahmin ya da sonuç cihaz belgesine bağlı (FV evirici beyanı, 6 mA DC algılama)
    kind: 'protUnk', code: 'PNL.PROTUNK', severity: 'unchecked', unk: true, own: true, clause: 'IEC 60364-5-53 531.3.3',
    fix: t('KAK tipini yükün türüne ve topraklama sistemine göre seçin'),
    when: (x) => protOf(x, true).length > 0,
    text: (x) => protText(x, true),
  },
  {
    kind: 'motor', code: 'PNL.MOTOR', severity: 'error', get clause() { return t('IEC 60898-1 ani açma bantları (B 3–5·In, C 5–10·In, D 10–20·In)'); },
    fix: t('D eğrisi, daha büyük In ya da motor koruma şalteri seçin'),
    when: (x) => x.row.motor?.ok === false,
    text: (x) => ((x.row.ownDev ? x.row.ownDev.parametric?.model !== 'MCB-60898' : x.row.mccb) ? t('Kalkışta açma riski: Ist ≈ {v1} × {v2} = {v3} A; {dev} ani açmama sınırı {v5} A < 1,2·Ist — Ii ayarını girin ya da büyütün', { v1: x.nf(x.row.motor.kst, 1), v2: x.nf(x.row.I, 1), v3: x.nf(x.row.motor.Ist, 0), dev: usedDeviceText(x.row, t === tOut), v5: x.nf(x.row.motor.noTrip, 0) }) : t('Kalkışta açma riski: Ist ≈ {v1} × {v2} = {v3} A; {v4}{InUsed} ani açmama sınırı {v5} A < 1,2·Ist — D eğrisi, daha büyük In veya motor koruma şalteri seçin', { v1: x.nf(x.row.motor.kst, 1), v2: x.nf(x.row.I, 1), v3: x.nf(x.row.motor.Ist, 0), v4: usedCurve(x.row) || 'B', InUsed: x.row.ownDev?.device.In || x.row.InUsed, v5: x.nf(x.row.motor.noTrip, 0) })),
  },
  {
    kind: 'motorUnk', code: 'PNL.MOTORUNK', severity: 'unchecked', unk: true, get clause() { return t('IEC 60898-1 ani açma bantları (B 3–5·In, C 5–10·In, D 10–20·In)'); },
    fix: t('Ani açma sınırlarını üretici verisinden doğrulayın'),
    when: (x) => !!x.row.motor && x.row.motor.ok == null,
    text: () => t('Motor kalkışı kontrol edilemedi: {list}', { list: loopMissText('DEV', t) }),
  },
  {
    kind: 'eta', code: 'PNL.ETA', severity: 'warning', warn: true, clause: '',
    fix: t('Motor verimini (η) cetvele girin'),
    when: (x) => !!(x.row.motor && x.row.etaAssumed),
    text: (x) => t('Motor verimi girilmedi: η = {eta} kabul edildi (Pel = P/η)', { eta: x.nf(x.row.eta, 2) }),
  },
  {
    kind: 'kst', code: 'PNL.KST', severity: 'warning', warn: true, get clause() { return t('IEC 60898-1 ani açma bantları (B 3–5·In, C 5–10·In, D 10–20·In)'); },
    fix: t('Motorun kalkış akımı oranını (Ist/In) cetvele girin'),
    when: (x) => !!(x.row.motor && x.row.motor.kstAssumed),
    text: (x) => t('Kalkış akımı oranı girilmedi: kst = {kst} kabul edildi (Ist = kst·Ib)', { kst: x.nf(x.row.motor.kst, 1) }),
  },
  {
    kind: 'kg', code: 'PNL.KG', severity: 'unchecked', warn: true, unk: true, get clause() { return t('IEC 60364-5-52 Tablo B.52.18 / B.52.19'); },
    fix: t('Gömülü döşeme gruplama katsayısını pano ya da devre alanına girin'),
    when: (x) => !!x.row.kgMissing,
    text: () => t('Gömülü döşemede gruplama katsayısı (B.52.18/19) girilmedi: kg = 1 ile Iz′ yalnız üst sınırdır, In ≤ Iz′ doğrulanamadı'),
  },
  {
    kind: 'kg', code: 'PNL.KGOUT', severity: 'unchecked', unk: true, get clause() { return t('IEC 60364-5-52 Tablo B.52.17'); },
    fix: t('Devreleri birden çok demete ayırın ya da üretici verisiyle Iz′ değerini elle girin'),
    when: (x) => !!x.row.kgOut,
    text: () => t('Demetteki devre sayısı B.52.17 tablosunun dışında (> 20): In ≤ Iz′ doğrulanamadı'),
  },
  {
    kind: 'kg', code: 'PNL.IZIN', severity: 'unchecked', unk: true, clause: 'IEC 60364-5-52 523',
    fix: t('Devrenin eksik ya da geçersiz girdisini düzeltin'), bwFix: BW_FIX[1],
    when: (x) => x.row.izMiss?.length > 0,
    text: (x) => t('Iz′ düzeltme girdisi eksik ya da geçersiz: {list} — kontrol edilemedi', { list: izMissText(x.row.izMiss, t) }),
  },
  {
    // programda 710 kuralı yok: öbür denetimler sağlansa da tıbbi mekân devresi "uygun" olamaz
    kind: 'med', code: 'PNL.MED', severity: 'unchecked', unk: true, clause: 'IEC 60364-7-710',
    fix: t('Tıbbi mekân kurallarını elle doğrulayın; mekân tıbbi değilse pano penceresinde "Tıbbi mekân" alanından belirtin'),
    when: (x) => !!medicalOf(x.pn, x.row),
    text: (x) => { const g = medicalOf(x.pn, x.row).group; return t('Tıbbi mekân ({grup}): IEC 60364-7-710 kuralları (tıbbi IT sistemi, KAK seçimi, ek eşpotansiyel kuşaklama, güvenlik beslemesi ve aktarma süresi) programda denetlenmiyor, elle doğrulayın', { grup: g ? t('grup {n}', { n: g }) : t('grubu seçilmedi') }); },
  },
];

/** Satır bağlamındaki kurallar: [{rule, text}] (sıra ROW_RULES sırası) */
export function rowRuleHits(x) {
  const out = [];
  for (const rule of ROW_RULES) if (rule.when(x)) out.push({ rule, text: rule.text(x) });
  return out;
}
