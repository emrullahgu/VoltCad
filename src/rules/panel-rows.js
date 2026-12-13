// Pano cetveli satır kuralları (veri + küçük yüklem işlevleri) — saf mantık, DOM yok, içe aktarma yok.
// panel.js rowIssues bu listeyi bağdaştırıcı olarak kullanır (çıktısı birebir aynı: {kind, text, warn?});
// kural motoru (src/rules.js, paket src/rules/panel.js) aynı tanımlardan bulgu üretir.
// Belge: docs/features/rules.md
//
// x (satır bağlamı) = {pn, row, lim, limT, EPS, nf, KINDS, kindOf, rcdOf, rcdLabel}
// Her kural: {kind, code, severity: 'error'|'warning', warn?: true, clause, fix, when(x), text(x)}
// Sıra önemlidir: rowIssues çıktısındaki sırayla aynıdır.
// Madde numaraları IEC 60364 serisine göredir (yalnız madde numarası ve kendi ifademiz; standart metni kopyalanmaz).

export const ROW_RULES = [
  {
    kind: 'In', code: 'PNL.IN', severity: 'error', clause: 'IEC 60364-4-43 433.1 (Ib ≤ In)',
    fix: 'Anma akımı Ib\'den büyük koruma cihazı seçin ya da devreyi bölün',
    when: (x) => !!x.row.warnIn,
    text: (x) => `In ${x.row.InUsed} A < Ib ${x.nf(x.row.I, 1)} A (In ≥ Ib sağlanmıyor)`,
  },
  {
    kind: 'Iz', code: 'PNL.IZ', severity: 'error', clause: 'IEC 60364-4-43 433.1 (In ≤ Iz)',
    fix: 'Kesiti büyütün (pano düzenleyicisi: Kesitleri boyutlandır) ya da anma akımını düşürün',
    when: (x) => x.row.okIz === false,
    text: (x) => `In ${x.row.InUsed} A > Iz′ ${x.nf(x.row.IzC, 1)} A (In ≤ Iz′ sağlanmıyor${x.row.Sin ? `; en az ${x.nf(x.row.Sin, 1)} mm²` : ''})`,
  },
  {
    kind: 'IzEl', code: 'PNL.IZEL', severity: 'error', clause: 'IEC 60364-5-52 523',
    fix: 'Kablonun akım taşıma kapasitesini (Iz′) cetvelde elle girin',
    when: (x) => !!x.row.needIz,
    text: (x) => `Iz′ elle girilmeli${x.row.needIzWhy ? ` (${x.row.needIzWhy})` : ''}`,
  },
  {
    kind: 'e', code: 'PNL.VD', severity: 'error', clause: 'IEC 60364-5-52 525; İç Tesisler Yönetmeliği gerilim düşümü sınırları',
    fix: 'Kesiti büyütün ya da hat boyunu kısaltın',
    when: (x) => x.lim > 0 && x.row.pct > x.lim + x.EPS,
    text: (x) => `%e ${x.nf(x.row.pct, 2)} > sınır %${x.nf(x.lim, 1)}${x.row.kind && x.KINDS[x.row.kind] ? ` (${x.KINDS[x.row.kind].toLocaleLowerCase('tr')})` : ''} (en az ${x.nf(x.row.Se, 1)} mm²)`,
  },
  {
    kind: 'cum', code: 'PNL.VDSUM', severity: 'error', clause: 'IEC 60364-5-52 525',
    fix: 'Besleme ya da devre kesitini büyütün',
    when: (x) => x.limT > 0 && x.row.cum != null && x.row.cum > x.limT + x.EPS,
    text: (x) => `kaynaktan Σ%e ${x.nf(x.row.cum, 2)} > sınır %${x.nf(x.limT, 1)}`,
  },
  {
    kind: 'loop', code: 'PNL.LOOP', severity: 'error', clause: 'IEC 60364-4-41 411.4.4 (Zs·Ia ≤ U0)',
    fix: 'Hat boyunu kısaltın, PE/faz kesitini büyütün ya da ≤ 30 mA KAK ekleyin (TN-S)',
    when: (x) => !!(x.row.loop && x.row.loop.ok === false && !x.row.loop.viaRcd),
    text: (x) => `Zs·Ia = ${x.nf(x.row.loop.Zs, 3)} Ω × ${x.nf(x.row.loop.Ia, 0)} A = ${x.nf(x.row.loop.Zs * x.row.loop.Ia, 0)} V > U0 = ${x.pn.U1 || 230} V (otomatik kesme sağlanmıyor; en büyük boy ${x.nf(x.row.loop.Lmax, 0)} m)`,
  },
  {
    kind: 'loopRcd', code: 'PNL.LOOPRCD', severity: 'warning', warn: true, clause: 'IEC 60364-4-41 411.4.5',
    fix: 'Bölümün TN-S (PE ayrı) olduğunu doğrulayın',
    when: (x) => !!x.row.loop?.viaRcd,
    text: (x) => `MCB ile otomatik kesme sağlanmıyor (Zs·Ia = ${x.nf(x.row.loop.Zs * x.row.loop.Ia, 0)} V > U0); ${x.rcdLabel(x.row)} KAK ile sağlanır — yalnız TN-S (PE ayrı) bölümde geçerlidir (IEC 60364-4-41 411.4.5)`,
  },
  {
    kind: 'rcd', code: 'PNL.RCD', severity: 'error', clause: 'IEC 60364-4-41 411.3.3',
    fix: 'Priz devresine ≤ 30 mA kaçak akım koruma (KAK) ekleyin',
    when: (x) => !x.row.virtual && x.kindOf(x.row) === 'priz' && !x.rcdOf(x.row),
    text: () => 'Priz devresinde ≤ 30 mA KAK yok (IEC 60364-4-41 411.3.3 ek koruma)',
  },
  {
    kind: 'rcd', code: 'PNL.RCD30', severity: 'error', clause: 'IEC 60364-4-41 411.3.3',
    fix: 'KAK anma kaçak akımını 30 mA ya da altına indirin',
    when: (x) => { if (x.row.virtual || x.kindOf(x.row) !== 'priz') return false; const r = x.rcdOf(x.row); return !!r && r.IdN > 30; },
    text: (x) => `Priz devresinde KAK ${x.rcdOf(x.row).IdN} mA > 30 mA (411.3.3 ek koruma için ≤ 30 mA)`,
  },
  {
    kind: 'motor', code: 'PNL.MOTOR', severity: 'error', clause: 'IEC 60898-1 ani açma bantları (B 3–5·In, C 5–10·In, D 10–20·In)',
    fix: 'D eğrisi, daha büyük In ya da motor koruma şalteri seçin',
    when: (x) => !!(x.row.motor && !x.row.motor.ok),
    text: (x) => `Kalkışta açma riski: Ist ≈ ${x.nf(x.row.motor.kst, 1)} × ${x.nf(x.row.I, 1)} = ${x.nf(x.row.motor.Ist, 0)} A; ${x.row.curve || 'B'}${x.row.InUsed} ani açmama sınırı ${x.nf(x.row.motor.noTrip, 0)} A < 1,2·Ist — D eğrisi, daha büyük In veya motor koruma şalteri seçin`,
  },
  {
    kind: 'eta', code: 'PNL.ETA', severity: 'warning', warn: true, clause: '',
    fix: 'Motor verimini (η) cetvele girin',
    when: (x) => !!(x.row.motor && x.row.etaAssumed),
    text: (x) => `Motor verimi girilmedi: η = ${x.nf(x.row.eta, 2)} kabul edildi (Pel = P/η)`,
  },
  {
    kind: 'kg', code: 'PNL.KG', severity: 'warning', warn: true, clause: 'IEC 60364-5-52 Tablo B.52.18 / B.52.19',
    fix: 'Gömülü döşeme gruplama katsayısını pano ya da devre alanına girin',
    when: (x) => !!x.row.kgMissing,
    text: () => 'Gömülü döşemede gruplama katsayısı (B.52.18/19) girilmedi: kg = 1 alındı',
  },
];

/** Satır bağlamındaki kurallar: [{rule, text}] (sıra ROW_RULES sırası) */
export function rowRuleHits(x) {
  const out = [];
  for (const rule of ROW_RULES) if (rule.when(x)) out.push({ rule, text: rule.text(x) });
  return out;
}
