// Elektrik iç tesisat hesap raporu (PDF): genel kabuller, proje özeti, pano cetvelleri,
// her devre için bağıntıların sayısal açılımı (Ib, In, Iz′, %e, Zs), uygunsuzluk listesi.
import { PdfDoc } from './pdfdoc.js';
import { panelBusIz, known, rowPctText, feedPctText, lowI, cosAvg, computeProject, rowStatus, rowStatusText, rcdLabel, mainRcdLabel, KINDS_SRC, SUPPLY, SUPPLY_SRC, VD_DEFAULTS } from './panel.js';
import { voltageDrop, K } from './calc.js';
import { methodsOut, MAGNETIC, groupModesOut, groupModeOf, isBuried, CMIN } from './ampacity.js';
import { levelTextOut as levelText, rowDeviceText, usedDeviceText, isMccbMain, mainIiOf, mainOwnDevice, selDeviceText, catalogRecord } from './selectivity.js';
import { assumedIi } from './tcc/devices.js';
import { registry as EXT } from './ext-api.js';
import { rowFindings, rowReportFinding, panelReportFinding, reportFinding, issueFindings, findingLine, protectionErrors } from './rules/report.js';
import { cableShown } from './cabletext.js';
import { panelLevelIssues, icnStatus, icnBadText, icnDevText, ik3ModeText, ik3UpperText, ik3Low, feedBwText, ik3UsedText, ownLoopText, loopRules, mainModeNote, srcAssumeText, withstandNote, withstandText, wstWhyText, loadFlowNote, mainAmp, izHText, thdUnkText } from './rules/panel-level.js';
import { given } from './verdict.js';
import { cableConflictText, inOutLang } from './rules/panel-rows.js';
import { sectionFailed } from './rules/calcfind.js';
import { driftFor, driftHead, driftLines } from './autocircuit.js';
import { tOut, tnOut, numLocale, localeNum, getOutLang, lowerFirst, tcOut } from './i18n.js';
import { rowKey } from './loadwords.js';
import { pctOut, toOut, dateOut } from './i18nout.js';

// PDF raporu: tüm metinler belgenin çıktı dilinde (tOut), sayılar çıktı dilinin yerel biçiminde
const f = (v, d = 2) => (v == null || v === '' || !isFinite(v) ? '—' : localeNum(+v, numLocale(getOutLang()), d));
const lowOut = (s) => lowerFirst(s, getOutLang());
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1', UNK = '0.6 0.45 0.05';
/** Üç sonuçlu yargının metni ve rengi (true: uygun, false: uygun değil, null: denetlenemedi) */
const icnColor = (p, r) => { const { ok } = icnStatus(p, r); return ok ? OK : ok === false ? BAD : UNK; };

/** Proje panolarını ağaç sırasıyla (üstten alta) döndürür */
function treeOrder(list) {
  const names = new Set(list.map((p) => p.name));
  const out = [];
  const visit = (p, d) => { out.push({ p, d }); for (const c of list.filter((x) => x !== p && x.parent === p.name)) visit(c, d + 1); };
  for (const r of list.filter((p) => !p.parent || !names.has(p.parent))) visit(r, 0);
  return out;
}

const numOr = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);

/**
 * @param {object[]} list pano listesi
 * @param {object} meta {project, location, owner, author, date, note}
 * @param {{Doc?: Function, drift?: object[]}} o drift: scheduleDrift sonucu (cetvelin çizimden farkı; varsa genel sonuç verilmez); Doc: PdfDoc (varsayılan) ya da DocxDoc (src/docx.js: düzenlenebilir Word belgesi)
 * @returns {Promise<Uint8Array>}
 */
export async function electricalReport(list, meta = {}, src = null, { Doc = PdfDoc, drift = [] } = {}) {
  const res = computeProject(list, src);
  const order = treeOrder(list);
  const D = new Doc({ header: tOut('{project} — Elektrik İç Tesisat Hesap Raporu', { project: meta.project || tOut('Proje') }), footer: `${meta.author ? meta.author + ' · ' : ''}${dateOut(meta.date)} · VoltCAD`, title: tOut('{project} hesap raporu', { project: meta.project || tOut('Proje') }) });

  // ---------- Kapak ----------
  D.space(40);
  D.para(tOut('ELEKTRİK İÇ TESİSAT'), 20, { bold: true, gap: 2 });
  D.para(tOut('HESAP RAPORU'), 20, { bold: true, gap: 10 });
  D.kv([[tOut('Proje'), meta.project || '—'], [tOut('Yer / ada-parsel'), meta.location || '—'], [tOut('Yapı sahibi'), meta.owner || '—'], [tOut('Hazırlayan'), meta.author || '—'], [tOut('Tarih'), dateOut(meta.date) || '—'],
    [tOut('Panolar'), order.map(({ p, d }) => `${'  '.repeat(d)}${p.name}`).join(', ')]], 11, 45);
  if (meta.note) { D.space(4); D.para(meta.note, 10); }
  D.space(10);
  D.para(tOut('Bu rapor, VoltCAD pano cetvellerine girilen veriler (güçler, eşzamanlılık katsayıları, hat uzunlukları, kesitler, döşeme koşulları, Ze ve Ik3 değerleri) ile hesaplanmıştır. Giriş verilerinin ve sonuçların proje müellifi tarafından doğrulanması gerekir.'), 9, { color: '0.3 0.3 0.35' });

  // ---------- 1. Kabuller ----------
  D.newPage();
  D.heading(tOut('1. Genel kabuller ve bağıntılar'));
  const p0 = list[0] || {};
  /** %e sınırı; boş bırakılmışsa kullanılan varsayılan "(kabul)" ile */
  const vdLim = (p, k) => f(numOr(p[k], VD_DEFAULTS[k]), 1) + (given(p[k]) ? '' : ` (${tOut('kabul')})`);
  D.kv([
    [tOut('Şebeke'), tOut('{sys} sistemi, {U} V (3F) / {U1} V (1F), 50 Hz', { sys: [...new Set(list.map((p) => { const r = res.get(p.name); return `${r.sys}${r.sysAssumed ? ` (${tOut('kabul')})` : ''}`; }))].join(', '), U: f(p0.U, 0), U1: f(p0.U1, 0) })],
    [tOut('İletkenlik k'), `Cu ${K.Cu}, Al ${K.Al} m/(Ω·mm²)`],
    [tOut('Hat reaktansı x′'), tOut('{x} Ω/km (panoya göre)', { x: given(p0.x) ? f(p0.x, 3) : `${f(0.08, 3)} (${tOut('kabul')})` })],
    [tOut('Gerilim düşümü sınırı'), list.map((p) => {
      const sup = res.get(p.name)?.supply && SUPPLY[res.get(p.name).supply];
      const tot = +p.limitTotal > 0 ? tOut('; kaynaktan Σ %{lim}', { lim: f(p.limitTotal, 1) })
        : sup ? tOut('; kaynaktan Σ: {supply} (aydınlatma/priz %{light}, motor/diğer %{motor})', { supply: lowOut(tOut(SUPPLY_SRC[res.get(p.name).supply])), light: f(sup.aydinlatma, 1), motor: f(sup.motor, 1) })
          : tOut('; kaynaktan Σ: kontrol edilemedi (besleme şekli seçilmedi)');
      return tOut('{panel}: aydınlatma %{light}, priz %{socket}, motor %{motor}, diğer %{other}', { panel: p.name, light: vdLim(p, 'limitLight'), socket: vdLim(p, 'limitSocket'), motor: vdLim(p, 'limitMotor'), other: vdLim(p, 'limit') }) + tot;
    }).join('; ')],
    [tOut('Akım taşıma kapasitesi'), tOut('IEC 60364-5-52 Tablo B.52.2–B.52.5 (A1, B1, B2, C, D1, D2) ve B.52.10 / B.52.12 (E, F); PVC 70 °C, XLPE 90 °C, bakır iletken; hava 30 °C, toprak 20 °C ve 2,5 K·m/W referans; sıcaklık düzeltmesi B.52.14 (hava) / B.52.15 (toprak), gruplama B.52.17; gömülü gruplama (B.52.18/19) ve toprak ısıl direnci (B.52.16) katsayıları elle. Al iletken ve 60 °C kauçuk (H05RN/H07RN) kablolarda Iz elle girilir ("elle" olarak belirtilmiştir).')],
    [tOut('Motor devreleri'), tOut('P mil gücüdür: Pel = P/η (η girilmemişse 0,85 kabul). Kalkış: Ist = kst·Ib (kst girilmemişse 7); MCB ani açmama sınırı (B 3·In, C 5·In, D 10·In) ≥ 1,2·Ist aranır. Aşırı yük koruması termik röle / motor koruma şalteri ile sağlanmalıdır.')],
    [tOut('Otomatik kesme'), [loopRules(list.map((p) => res.get(p.name).sys), tOut, f(CMIN, 2)), ...new Set(list.map((p) => srcAssumeText(res.get(p.name), tOut)).filter(Boolean))].join(' ')],
    [tOut('Ek koruma (KAK)'), tOut('Priz son devrelerinde ≤ 30 mA KAK (IEC 60364-4-41 411.3.3); konutlarda aydınlatma son devrelerinde de (HD 60364-4-41:2017 411.3.4). KAK tipi (AC/A/F/B) yük türüne göre seçilmelidir (elektronik sürücülü yüklerde en az A; frekans çevirici beslemelerinde F veya B).')],
  ], 9, 48);
  D.para(tOut('Bağıntılar:'), 9.5, { bold: true });
  for (const line of [
    tOut('Ib = P / (√3 · U · cosφ)  (3 faz)        Ib = P / (U0 · cosφ)  (1 faz)'),
    'R = L / (k · S)  [Ω],  X = x′ · L / 1000  [Ω]',
    tOut('%e = 100 · c · Ib · (R·cosφ + X·sinφ) / U,  c = √3 (3 faz, U hat gerilimi), c = 2 (1 faz, U = U0)'),
    tOut('Koşul: Ib ≤ In ≤ Iz′,  Iz′ = Iz · kθ · kg  (IEC 60898 / 60947-2 cihazlarında I2 ≤ 1,45·Iz kendiliğinden sağlanır)'),
    tOut('Zs = Ze + √(R² + X²),  R = c · L/(k·S) + c · L/(k·S_PE),  X = 2 · x′ · L/1000   (c: iletkenin işletme sıcaklığındaki direnç kabulü; PVC ~70 °C: 1,2, XLPE/EPR 90 °C: 1,28)'),
    tOut('Σ%e (kaynaktan) = üst panonun Σ%e değeri + besleme %e + devre %e'),
    tOut('Faz adıyla yazılan %e ve Σ%e, en yüklü fazın nötr akımıyla birlikte düşümüdür; sınır bu değerle de denetlenir. Faz adı yoksa yük dengelidir'),
    tOut('n paralel kabloda R ve X, n ile bölünür; Iz′ n ile çarpılır'),
  ]) D.para(line, 9, { indent: 4, gap: 0.6 });
  D.space(2);
  D.para(tOut('Eşzamanlılık: tali panonun talep gücü (kendi ks katsayısı uygulanmış) üst panoya 3 fazlı çıkış devresi olarak eklenir; üst panonun ks katsayısı bu toplamın üzerine uygulanır.'), 8.5, { color: '0.3 0.3 0.35' });

  // ---------- 2. Proje özeti ----------
  D.heading(tOut('2. Proje özeti'));
  D.table([{ t: tOut('Pano'), w: 13 }, { t: tOut('Üst pano'), w: 12 }, { t: 'Pk kW', w: 9, align: 'right' }, { t: 'ks', w: 6, align: 'right' }, { t: 'Pt kW', w: 9, align: 'right' }, { t: 'cosφ', w: 7, align: 'right' },
    { t: 'It A', w: 8, align: 'right' }, { t: tOut('Ana şalter'), w: 11 }, { t: tOut('Besleme'), w: 18 }, { t: 'L m', w: 7, align: 'right' }, { t: '%e', w: 7, align: 'right' }, { t: 'Σ%e', w: 7, align: 'right' }, { t: 'Iz′ A', w: 8, align: 'right' }],
  order.map(({ p, d }) => {
    const r = res.get(p.name);
    const fa = r.feedAmp || {};
    return { cells: [`${'· '.repeat(d)}${p.name}`, p.parent || tOut('kaynak'), f(r.Pk), r.demand ? f(r.demand.k, 3) : f(r.ks), f(r.Pt), cosAvg(r, f), lowI(r, f(r.It, 1)), `3x${mainAmp(r, f) ?? '?'} A`, cableShown(p.feeder, tOut) || '', f(p.feeder?.L, 1), feedPctText(r, f), feedPctText(r, f, true), fa.IzC == null ? '—' : f(fa.IzC, 1)],
      colors: { 12: fa.okIz === false ? BAD : null } };
  }), { pt: 7.5 });

  // cetvel çizimle uyumlu değilse sonuçlar çizimdeki tesisat için geçerli değildir
  const driftPara = () => { if (!drift.length) return; D.para(driftHead(tOut, drift), 9.5, { bold: true, color: UNK }); for (const s of driftLines(drift, tOut)) D.para('• ' + s, 9, { indent: 3, gap: 0.5 }); };
  driftPara();

  // ---------- 2.1 Kısa devre (IEC 60909) ----------
  const S0 = res.scSource;
  if (S0) {
    D.heading(tOut('2.1 Kısa devre hesabı (IEC 60909-0)'), 2);
    const T = S0.T, mo = (v) => f(v * 1000, 3);
    D.kv([
      [tcOut('elektrik', 'Kaynak'), tOut('S"kQ = {skq}; trafo {sr} kVA, ukr %{uk}, PkrT {pk} kW, {un} V; cmax = {c}', { skq: +src?.SkQ > 0 ? f(src.SkQ, 0) + ' MVA' : tOut('sonsuz kabul'), sr: f(src.Sr, 0), uk: f(src.uk, 2), pk: f(src.Pk, 2), un: f(S0.Un, 0), c: f(S0.c, 2) })],
      [tOut('Şebeke'), S0.ZQ.Z ? `ZQ = cQ·Un²/S"kQ = ${mo(S0.ZQ.Z)} mΩ, XQ = ${f(0.995, 3)}·ZQ = ${mo(S0.ZQ.X)} mΩ, RQ = ${f(0.1, 1)}·XQ = ${mo(S0.ZQ.R)} mΩ (cQ = ${f(1.1, 2)})` : 'ZQ = 0'],
      [tOut('Trafo'), `ZT = ukr·UrT²/SrT = ${mo(T.ZT)} mΩ, RT = PkrT·UrT²/SrT² = ${mo(T.RT)} mΩ, XT = ${mo(T.XT)} mΩ, KT = ${f(0.95)}·cmax/(1+${f(0.6, 1)}·xT) = ${f(T.KT, 4)}`],
      [tOut('Trafo AG barası'), `I"k3 = ${f(S0.bus.Ik3 / 1000, 2)} kA, κ = ${f(S0.bus.kappa, 3)}, ip = ${f(S0.bus.ip / 1000, 2)} kA`],
    ], 8.5, 34);
    D.table([{ t: tOut('Pano'), w: 14 }, { t: 'Rk mΩ', w: 10, align: 'right' }, { t: 'Xk mΩ', w: 10, align: 'right' }, { t: 'I"k3 kA', w: 10, align: 'right' }, { t: 'κ', w: 8, align: 'right' }, { t: 'ip kA', w: 10, align: 'right' }, { t: 'Icn kA', w: 9, align: 'right' }, { t: tOut('Kullanılan Ik3'), w: 16 }],
      order.map(({ p }) => { const r = res.get(p.name), sc = r.sc; return { cells: [p.name, mo(sc.R), mo(sc.X), f(sc.Ik3 / 1000, 2), f(sc.kappa, 3), f(sc.ip / 1000, 2), f(icnStatus(p, r).icn ?? p.Icn, 1), ik3UsedText(r, f, tOut) || (r.ik3Auto ? 'IEC 60909' : +p.Ik3 > 0 ? tOut('elle {ik} kA', { ik: f(p.Ik3, 2) }) + (r.ik3Upper === 'P' ? ik3UpperText(r, tOut) : '') : tOut('girilmedi'))], colors: { 6: icnColor(p, r) } }; }), { pt: 7.5 });
    D.para(tOut('Uzak-jeneratör kısa devresi, en büyük akım; kablo dirençleri 20 °C; motor katkısı dikkate alınmamıştır.'), 8, { color: '0.3 0.3 0.35' });
    if (order.some(({ p }) => ik3Low(res.get(p.name)) != null)) D.para(tOut('Tablo yalnız proje trafosunun zinciridir; ağ modelinde başka kaynaklar da var. "En az" yazan panolarda Ik3 yalnız alt sınırdır: kesme kapasitesi ve seçicilik tam kontrol edilemedi. Öbür panolarda hesaplanan işletme modlarının en büyük akımı kullanılmıştır.'), 8, { color: UNK });
    else if (order.some(({ p }) => res.get(p.name).IkNet)) D.para(tOut('Tablo yalnız proje trafosunun zinciridir. Ağ modelinde başka kaynaklar da var: kesme kapasitesi ve seçicilik, bütün işletme modlarının en büyük akımıyla ("ağ" değeri, KISADEVRE) denetlenmiştir.'), 8, { color: '0.3 0.3 0.35' });
  }

  // ---------- 3. Panolar ----------
  // uygunsuzluklar: metin (issues — eklenti bölümleriyle geriye uyumlu) + bulgu şeması (findings; src/rules/report.js)
  const issues = [], findings = [], optional = []; // optional: sınır değeri girilmemiş isteğe bağlı koşullar (sectionErrors)
  const RC = { issues, findings }, remarks = [];
  D.heading(tOut('3. Pano hesap cetvelleri'));
  order.forEach(({ p }, pi) => {
    const r = res.get(p.name);
    D.heading(tOut('3.{n} {panel} panosu', { n: pi + 1, panel: p.name }), 2);
    const envText = isBuried(p.method)
      ? tOut('toprak {t} °C', { t: f(p.groundTemp ?? 20, 0) }) + (+p.ksoil > 0 ? `, kρ ${f(p.ksoil, 2)}` : '') + (+p.kgBuried > 0 ? `, kg ${f(p.kgBuried, 2)}` : '')
      : `${f(p.ambient ?? 30, 0)} °C`;
    const mainIi = mainIiOf(p, r.main, catalogRecord(p.mainCatalogId));
    const mainOwn = mainIi == null && isMccbMain(p, r.main) ? mainOwnDevice(p, r.main) : null; // kaydın ayarı 10·In kabulü değilse cihaz kendi ayarlarıyla yazılır
    const mainText = (mainOwn && assumedIi(mainOwn)?.[1] !== 10 ? selDeviceText(mainOwn, true) : isMccbMain(p, r.main) ? `MCCB ${r.main ?? '?'} A, Ii = ${+p.mainIi > 0 || r.main > 0 ? f(mainIi ?? 10 * r.main, 0) : '?'} A${r.main > 0 && mainIi == null ? ' ' + tOut('(girilmedi: 10·In kabul)') : ''}` : `MCB ${p.mainCurve || 'C'}${r.main ?? '?'} A`)
      + (r.mainIr ? `, Ir = ${f(r.mainIr, 1)} A` : '')
      + (mainRcdLabel(p) ? ' + ' + tOut('KAK {rcd}', { rcd: mainRcdLabel(p) }) : '')
      + (r.mainSel ? '; ' + tOut('{up} ile {sel}', { up: toOut(r.mainSelUp), sel: levelText(r.mainSel) }) : '');
    const zeText = r.Ze != null
      ? `${f(r.Ze, 3)} Ω` + (r.zeDerived ? ` (${r.zeMode ? 'IEC 60909' : r.zeFrom === 'IEC 60909' ? tOut('IEC 60909 faz-PE döngüsünden türetildi') : tOut('üst panodan türetildi')})${ik3ModeText({ ik3Mode: r.zeMode }, tOut)}` : '') + (r.Ik1min ? `, I"k1min = ${f(r.Ik1min / 1000, 3)} kA` : '')
      : r.sys === 'TT' && !r.rows.some((c) => c.loopMiss === 'Ze') ? tOut('girilmedi') : tOut('girilmedi — otomatik kesme kontrol edilemedi');
    const ikText = ik3Low(r) != null ? `≥ ${f(ik3Low(r), 2)} kA${r.Ik3 > 0 ? ik3ModeText(r, tOut) : ''}` : r.Ik3 > 0 ? f(r.Ik3, 2) + ' kA' + (r.ik3Auto ? ' (IEC 60909)' + ik3ModeText(r, tOut) : r.ik3Upper === 'P' ? ik3UpperText(r, tOut) : '') : r.IkUnk ? tOut('kontrol edilemedi') : tOut('girilmedi');
    const icn = icnStatus(p, r).ok;
    const icnOk = ' — ' + (icn ? tOut('uygun') : icn === false ? tOut('UYGUN DEĞİL') : tOut('KONTROL EDİLEMEDİ'));
    D.kv([
      [tOut('Besleme'), tOut('{from}, {cable}, L = {L} m, %e = {pct}, pano girişinde Σ%e = {cum}', { from: p.parent ? tOut('{panel} panosundan', { panel: p.parent }) : tOut('Kaynaktan'), cable: cableShown(p.feeder, tOut) || '—', L: f(p.feeder?.L, 1), pct: feedPctText(r, f), cum: feedPctText(r, f, true) })],
      [tOut('Güçler'), tOut('Kurulu {pk} kW × {factor} = talep {pt} kW, cosφ(ort) {cos}, talep akımı {it} A, en yüklü faz {imax} A → ana şalter 3x{main} A', { pk: f(r.Pk), factor: r.demand ? tOut('talep katsayısı {k} ({profile})', { k: f(r.demand.k, 3), profile: r.demand.profileName }) : `ks ${f(r.ks)}`, pt: f(r.Pt), cos: cosAvg(r, f), it: lowI(r, f(r.It, 1)), imax: lowI(r, f(r.Imax, 1)), main: mainAmp(r, f) ?? '?' }) + (mainModeNote(r, f, tOut) ? `. ${mainModeNote(r, f, tOut)}` : '')],
      [tOut('Faz yükleri'), tOut('L1 {l1} kW · L2 {l2} kW · L3 {l3} kW, dengesizlik %{u}', { l1: f(r.phases.L1), l2: f(r.phases.L2), l3: f(r.phases.L3), u: f(r.unbalance, 1) })],
      [tOut('Döşeme / ortam'), tOut('{method}; {env}; gruplama {n} devre ({mode})', { method: methodsOut()[p.method || 'C'] || p.method, env: envText, n: f(p.group || 1, 0), mode: groupModesOut()[groupModeOf(p.method, p.groupMode)] || groupModesOut().bunch })],
      [tOut('Ana şalter'), mainText],
      ['Ze / Ik3 / Icn', `${zeText}; Ik3 ${ikText}; Icn ${f(icnStatus(p, r).icn ?? p.Icn, 1)} kA${icnDevText(p, r, tOut)}${icnOk}`],
    ], 8.5, 34);
    if (icn === false) reportFinding(RC, panelReportFinding('PNL.ICN', p.name, icnStatus(p, r).low ? `${p.name}: ${icnBadText(p, r, f, tOut)}` : tOut('{panel}: kesme kapasitesi Ik3 {ik} kA > Icn {icn} kA', { panel: p.name, ik: f(r.Ik3, 2), icn: f(icnStatus(p, r).icn, 1) }) + icnDevText(p, r, tOut) + ik3ModeText(r, tOut) + ik3UpperText(r, tOut)));
    if (r.feedAmp?.okIz === false) reportFinding(RC, panelReportFinding('PNL.FEEDIZ', p.name, p.feeder?.busway ? `${p.name}: ${feedBwText(p, r, f, tOut)}` : tOut('{panel}: besleme kablosu Iz′ {iz} A < ana şalter {main} A', { panel: p.name, iz: f(r.feedAmp.IzH ?? r.feedAmp.IzC, 1), main: mainAmp(r, f) })));
    for (const q of panelLevelIssues(p, r, f, tOut, (c) => inOutLang(() => cableConflictText(c)))) {
      const s = q.text.startsWith(`${p.name}: `) ? q.text : `${p.name}: ${q.text}`;
      if (q.code === 'PNL.RECORD' || q.code === 'PNL.ZENET') remarks.push(s); // koşul denetlendi (girilen değerle / güvenli tarafta): uygunsuzluk değildir
      else if (q.code !== 'PNL.WSTUNK' && q.code !== 'PNL.LFUNK') reportFinding(RC, panelReportFinding(q.code, p.name, s));
    }
    const stale = driftFor(drift, list, p).length > 0; // cetvel çizimle uyumsuz: devre "uygun" yazılmaz
    const rows = r.rows.map((c) => {
      const fl = rowFindings(p, c);
      const s0 = rowStatus(p, c), st = stale && s0 === 'ok' ? 'unchecked' : s0, rf = rowReportFinding(p, c, fl);
      if (rf) reportFinding(RC, rf);
      return { cells: [c.virtual ? '→' : rowKey(c), c.desc, c.phase, f(c.Pel ?? c.P), f(c.cos === '' ? null : c.cos), f(c.I == null ? null : Math.max(c.I, c.Imax || 0), 1), rowDeviceText(c), c.rcd ? rcdLabel(c) : '—', cableShown(c, tOut), f(c.L, 1), rowPctText(c, f), c.cumPhase ? `${f(c.cumMax)} ${c.cumPhase}` : f(c.cum), c.IzC == null ? '—' : f(c.IzC, 1) + (c.izManual && !c.busway ? '*' : ''), c.loop ? f(c.loop.Zs, 3) : '—', c.sel ? { tam: tOut('tam') + (c.sel.confirm ? '*' : ''), kısmi: tOut('kısmi'), 'kısmi?': c.sel.reason === 'Ik' ? '?' : tOut('kısmi'), yok: tOut('yok') }[c.sel.level] : '—', rowStatusText(st, tOut) + (st === 'ok' && c.wst?.status === 'unchecked' ? ' **' : '')],
        colors: { 14: c.sel?.level === 'tam' ? OK : c.sel?.level === 'yok' ? BAD : '0.6 0.45 0.05', 15: st === 'bad' ? BAD : st === 'ok' ? OK : UNK } };
    });
    D.table([{ t: tOut('No'), w: 5 }, { t: tOut('Açıklama'), w: 19 }, { t: tOut('Faz'), w: 5 }, { t: 'Pel kW', w: 7, align: 'right' }, { t: 'cosφ', w: 6, align: 'right' }, { t: 'Ib A', w: 7, align: 'right' },
      { t: tOut('Koruma'), w: 8 }, { t: tOut('KAK'), w: 7 }, { t: tOut('Kablo'), w: 15 }, { t: 'L m', w: 6, align: 'right' }, { t: '%e', w: 6, align: 'right' }, { t: 'Σ%e', w: 6, align: 'right' },
      { t: 'Iz′ A', w: 7, align: 'right' }, { t: 'Zs Ω', w: 7, align: 'right' }, { t: tOut('Seç.'), w: 6 }, { t: tOut('Sonuç'), w: 14 }], rows, { pt: 7 });
    if (r.rows.some((c) => c.sel?.level === 'tam' && c.sel.confirm)) D.para(tOut('* Seçicilik, girilmemiş şalter verisinin kabulüne dayanır; doğrulanacaklar devre ayrıntılarındadır.'), 7.2, { gap: 0.6 });

    if (withstandNote(r, tOut)) D.para(`** ${withstandNote(r, tOut)} (IEC 60364-4-43 434.5.2)`, 7.2, { gap: 0.6 });
    if (loadFlowNote(r, tOut)) D.para(`** ${loadFlowNote(r, tOut)} (IEC 60364-4-43 433.1)`, 7.2, { gap: 0.6 });

    // devre ayrıntıları
    D.para(tOut('Devre hesap ayrıntıları'), 9, { bold: true, gap: 0.8 });
    for (const c of r.rows) {
      const three = c.phase === '3F', U = three ? p.U : p.U1;
      const np = Math.max(1, Math.round(+c.n || 1));
      const vd = voltageDrop({ phase: three ? 3 : 1, U, P: +c.Pel || +c.P || 0, cosphi: +c.cos || 1, L: +c.L || 0, S: +c.S || 1.5, mat: c.mat || 'Cu', x: numOr(c.x ?? p.x, 0.08), parallel: np });
      if (c.busway) { vd.R = c.R; vd.X = c.X; }
      const k = vd.k, cos = Math.min(1, Math.max(0.01, +c.cos || 1)), sin = Math.sqrt(1 - cos * cos);
      const lines = [];
      const PelW = (c.Pel ?? c.P) * 1000;
      if (c.eta) lines.push(tOut('Motor: Pel = P / η = {p} / {eta}{assumed} = {pel} kW', { p: f(c.P, 2), eta: f(c.eta, 3), assumed: c.etaAssumed ? ' ' + tOut('(kabul)') : '', pel: f(c.Pel, 3) }));
      if (c.I != null) lines.push(three ? `Ib = ${f(PelW, 0)} / (√3 · ${f(U, 0)} · ${f(cos, 2)}) = ${f(c.I, 2)} A` : `Ib = ${f(PelW, 0)} / (${f(U, 0)} · ${f(cos, 2)}) = ${f(c.I, 2)} A`);
      if (c.motor?.ok != null) lines.push(tOut('Kalkış: Ist = {kst} · {ib} = {ist} A; {dev} ani açmama sınırı {notrip} A {op} 1,2·Ist = {ist12} A', { kst: f(c.motor.kst, 1) + (c.motor.kstAssumed ? ' ' + tOut('(kabul)') : ''), ib: f(c.I, 2), ist: f(c.motor.Ist, 0), dev: usedDeviceText(c, true), notrip: f(c.motor.noTrip, 0), op: c.motor.ok ? '≥' : '<', ist12: f(1.2 * c.motor.Ist, 0) }));
      const Ivd = c.loadMode ? Math.max(c.I, c.Imax || 0) : c.I;
      if (c.loadMode) lines.push(`Ib = ${f(c.Imax, 2)} A (${tOut('işletme modu: {mode}', { mode: toOut(c.loadMode) })})`);
      else if (c.Imax > c.I * 1.0001) lines.push(tOut('En yüklü fazın akımı {i} A (tek fazlı yüklerin dağılımıyla); koruma bununla seçilir', { i: f(c.Imax, 2) }));
      lines.push(`In = ${c.InUsed ?? '?'} A (${c.mccb ? 'MCCB' : c.curve || 'B'})${c.IrUsed ? `, Ir = ${f(c.IrUsed, 1)} A` : ''} ${c.I == null ? `— ${tOut('KONTROL EDİLEMEDİ')}` : `${c.warnIn ? '<' : '≥'} Ib`}`);
      const inIr = (s) => (c.IrUsed ? s.replace(/ In(?= {2}|$)/, ' Ir') : s); // koşul Ir ile denetlendi
      const set = { v: c.IrUsed ? 'Ir' : 'In', In: c.IrUsed ?? c.InUsed }, izOp = c.okIz == null ? '?' : (c.IzH != null ? c.IzC < set.In - 1e-9 : !c.okIz) ? '<' : '≥';
      if (c.busway && c.Iz != null) { const q = panelBusIz(c.busway); lines.push(inIr(`Iz′ = In·kT·kH·kM = ${f(q.In, 1)} · ${f(q.kT, 3)} · ${f(q.kH, 3)} · ${f(q.kM, 3)} = ${f(c.IzC, 1)} A ${izOp} In`) + `  (${cableShown(c, tOut)})`); }
      else if (c.IzC != null) lines.push(c.izManual ? inIr(tOut('Iz′ = {izc} A (elle) {op} In', { izc: f(c.IzC, 1), op: izOp })) : inIr(tOut('Iz′ = {iz} · {kt} · {kg} = {izc} A {op} In  [{ins}, {method}, {n} yüklü iletken]', { iz: f(c.Iz, 1), kt: f(c.kt, 2), kg: f(c.kg, 2), izc: f(c.IzC, 1), op: izOp, ins: c.ins, method: c.method, n: three ? 3 : 2 })));
      if (c.IzH != null && set.In) lines.push(izHText(c, set, f, tOut));
      if (c.thdUnk && c.okIz == null) lines.push(thdUnkText(c, set, f, tOut));
      if (c.pct != null) lines.push(`R = ${c.busway ? `R′20 · ${f(c.L, 1)}` : `${f(c.L, 1)} / (${k} · ${np > 1 ? `${np} · ` : ''}${f(c.S, 1)})`} = ${f(vd.R, 4)} Ω, X = ${f(vd.X, 4)} Ω → %e = 100 · ${three ? '√3' : '2'} · ${f(Ivd, 2)} · (${f(vd.R, 4)}·${f(cos, 2)} + ${f(vd.X, 4)}·${f(sin, 2)}) / ${f(U, 0)} = ${f(c.pct, 3)} ${c.pct <= c.lim + 1e-9 ? '≤' : '>'} ${pctOut(f(c.lim, 1))} (${c.virtual ? tOut('besleme') : lowOut(KINDS_SRC[c.kind] ? tOut(KINDS_SRC[c.kind]) : '')}${c.pctMax ? `; ${c.pctPh}: ${f(c.pctMax, 3)} ${c.pctMax <= c.lim + 1e-9 ? '≤' : '>'} ${pctOut(f(c.lim, 1))}` : ''})  (Σ%e = ${f(c.cumMax ?? c.cum, 3)}${c.limT != null && c.cum != null ? ` ${(c.cumMax ?? c.cum) <= c.limT + 1e-9 ? '≤' : '>'} ${pctOut(f(c.limT, 1))}` : ''}${c.cumPhase ? `; ${tOut('en yüklü faz {faz}: pano girişi {giris} + devre {devre}; dengeli yükte Σ%e = {v}', { faz: c.cumPhase, giris: f(r.cumPh[c.cumPhase], 3), devre: f(c.cumMax - r.cumPh[c.cumPhase], 3), v: f(c.cum, 3) })}` : ''})`);
      if (c.sel) lines.push(tOut('Seçicilik (ana şalter ile): {sel}', { sel: levelText(c.sel) }) + (c.sel.overload || c.sel.first ? '' : '; ' + tOut('aşırı yük bantları örtüşüyor')));
      if (c.loop?.tt) lines.push(`TT: RA·IΔn = ${f(c.loop.Ra, 1)} Ω × ${f(c.loop.IdN / 1000, 3)} A = ${f(c.loop.V, 1)} V ${c.loop.ok ? '≤' : '>'} 50 V (IEC 60364-4-41 411.5.3)`);
      else if (c.loop && c.ownDev) lines.push(ownLoopText(c, f, tOut) + (c.loop.viaRcd ? ' → ' + tOut('KAK {rcd} ile: Zs·IΔn = {v} V ≤ U0 (TN-S, 411.4.5)', { rcd: rcdLabel(c), v: f(c.loop.Zs * (+c.rcdIdn || 30) / 1000, 2) }) : ''));
      else if (c.loop && c.mccb) lines.push(tOut('Zs = {zs} Ω, kompakt şalter Ii = {ii} A{kabul}, Ia = 1,2 · Ii = {ia} A, Zs·Ia = {zsia} V {op} {u0} V{rcd}, I"k1min ≈ cmin·U0/Zs = {ik} A, en büyük hat boyu {lmax} m', {
        zs: f(c.loop.Zs, 3), ii: f(c.IiUsed, 0), kabul: c.IiAssumed ? ' ' + tOut('(girilmedi: 10·In kabul)') : '', ia: f(c.loop.Ia, 0), zsia: f(c.loop.Zs * c.loop.Ia, 1), op: c.loop.ok ? '≤' : '>', u0: f(c.loop.Ulim, 0),
        rcd: c.loop.viaRcd ? ' → ' + tOut('KAK {rcd} ile: Zs·IΔn = {v} V ≤ U0 (TN-S, 411.4.5)', { rcd: rcdLabel(c), v: f(c.loop.Zs * (+c.rcdIdn || 30) / 1000, 2) }) : '',
        ik: f(c.loop.Ikmin, 0), lmax: f(c.loop.Lmax, 0),
      }) + (c.loop.c > 1.2 ? `  (c = ${f(c.loop.c, 2)})` : ''));
      else if (c.loop) lines.push(tOut('Zs = {zs} Ω, Ia = {mag} · {In} = {ia} A, Zs·Ia = {zsia} V {op} {u0} V{rcd}, I"k1min ≈ cmin·U0/Zs = {ik} A, en büyük hat boyu (MCB) {lmax} m', {
        zs: f(c.loop.Zs, 3), mag: f(MAGNETIC[c.curve || 'B'] || 5, 1), In: c.InUsed, ia: f(c.loop.Ia, 0), zsia: f(c.loop.Zs * c.loop.Ia, 1), op: c.loop.ok ? '≤' : '>', u0: f(c.loop.Ulim, 0),
        rcd: c.loop.viaRcd ? ' → ' + tOut('KAK {rcd} ile: Zs·IΔn = {v} V ≤ U0 (TN-S, 411.4.5)', { rcd: rcdLabel(c), v: f(c.loop.Zs * (+c.rcdIdn || 30) / 1000, 2) }) : '',
        ik: f(c.loop.Ikmin, 0), lmax: f(c.loop.Lmax, 0),
      }) + (c.loop.c > 1.2 ? `  (c = ${f(c.loop.c, 2)})` : ''));
      if (c.wst && c.wst.status !== 'bad' && withstandText(c, f, tOut)) lines.push(withstandText(c, f, tOut));
      for (const { message: w } of rowFindings(p, c).filter((x) => x.warn || x.unk)) lines.push(tOut('Uyarı: {w}', { w }));
      D.para((c.virtual ? tOut('{panel} beslemesi', { panel: c.no.slice(1) }) : tOut('Devre {no}', { no: rowKey(c) })) + ` — ${c.desc || ''}`, 8, { bold: true, gap: 0.2 });
      for (const t of lines) D.para(t, 7.8, { indent: 4, gap: 0.1 });
      D.space(0.8);
    }
  });

  for (const q of protectionErrors(list)) reportFinding(RC, q);

  // ---------- 4. Sonuç ----------
  // ---------- Ek hesaplar (eklentiler) ----------
  // başlık yalnız bir bölüm içerik yazınca eklenir (eklentiler kayıtlı ama verisi yoksa — ör. topraklama ağı / fotometri
  // hesabı yapılmamış projede — boş "3A" başlığı basılmaz)
  if (EXT.reportSections.length) {
    let opened = false;
    const open = () => { if (!opened) { opened = true; D.heading(tOut('3A. Ek hesaplar')); } };
    const DX = new Proxy(D, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { open(); return t[k](...a); } : t[k]) });
    for (const fn of EXT.reportSections) {
      const ctx = { list, res, meta, src, order, f, issues, findings, optional, remarks };
      try { fn(DX, ctx); } catch (err) {
        // yarım kalan bölümün denetimleri sonuca katılmamıştır: rapor "tüm koşullar sağlanmaktadır" diyemez
        const msg = tOut('Bölüm oluşturulamadı: {msg}', { msg: err?.message || String(err) });
        open(); D.para(msg, 8.5, { color: BAD });
        sectionFailed(ctx, msg);
      }
    }
  }

  D.heading(tOut('4. Sonuç'));
  // Sonuç listesi bulgulardan: metin aynı, sonuna madde başvurusu (yalnız metin ekleyen bölümler textFinding ile sınıflanır)
  const result = issueFindings(issues, findings);
  // üç sonuç: uygunsuzluk (kırmızı), denetlenemeyen (sarı); "sağlanmaktadır" yalnız ikisi de yoksa, cetvel çizimle uyumluysa ve denetlenen devre varsa
  const listOf = (color, title, xs) => { D.para(title, 9.5, { bold: true, color }); for (const x of xs) D.para('• ' + findingLine(x), 9, { indent: 3, gap: 0.5 }); };
  const unk = result.filter((x) => x.severity === 'unchecked'), bad = result.filter((x) => x.severity !== 'unchecked');
  const empty = order.filter(({ p }) => !res.get(p.name)?.rows?.length).map(({ p }) => p.name);
  const spare = order.filter(({ p }) => { const w = res.get(p.name)?.rows || []; return w.length && w.every((c) => c.spare && ['na', 'ok'].includes(rowStatus(p, c))); }).map(({ p }) => p.name);
  if (!result.length && !empty.length && !spare.length && !drift.length) D.para(tOut('Tüm panolar ve devreler için Ib ≤ In ≤ Iz′, gerilim düşümü sınırları, otomatik kesme ve kesme kapasitesi koşulları sağlanmaktadır.'), 9.5, { color: OK });
  // PANO ve BOYUTLANDIR ile aynı kapsam: kablonun kısa devre dayanımı kanıtlanamayan devre varken üstteki cümle onu içermez
  const wst = order.flatMap(({ p }) => (res.get(p.name)?.rows || []).filter((c) => c.wst).map((c) => [p.name, c.wst.status, c.wst.why])), wstUnk = wst.filter((x) => x[1] === 'unchecked');
  if (wstUnk.length) D.para(tOut('Kablonun kısa devre dayanımı (I²t ≤ k²S², IEC 60364-4-43 434.5.2) {all} devrenin {n} tanesinde kontrol edilemedi ve bu sonuca dahil değildir: {list}. Nedeni: {neden}.', { all: wst.length, n: wstUnk.length, list: [...new Set(wstUnk.map((x) => x[0]))].map((n) => `${n} (${wstUnk.filter((x) => x[0] === n).length})`).join(', '), neden: [...new Set(wstUnk.map((x) => x[2]))].map((k) => `${wstWhyText(k, tOut)} (${wstUnk.filter((x) => x[2] === k).length})`).join('; ') })
    + (wstUnk.some((x) => x[2] === 'I2T') ? ' ' + tOut('Koruma cihazının enerji sınıfı ya da üreticinin I²t değeri PANO penceresinde girilir.') : ''), 9.5, { bold: true, color: UNK });
  else if (wst.length && wst.every((x) => x[1] === 'ok')) D.para(tOut('Kablonun kısa devre dayanımı (I²t ≤ k²S², IEC 60364-4-43 434.5.2) bütün devrelerde sağlanmaktadır.'), 9.5, { color: OK });
  driftPara();
  if (bad.length) listOf(BAD, tnOut('{n} uygunsuzluk tespit edilmiştir:', '{n} uygunsuzluk tespit edilmiştir:', bad.length), bad);
  if (unk.length) listOf(UNK, tnOut('{n} koşul kontrol edilemedi (eksik girdi); bunlar tamamlanmadan proje uygun sayılmaz:', '{n} koşul kontrol edilemedi (eksik girdi); bunlar tamamlanmadan proje uygun sayılmaz:', unk.length), unk);
  if (remarks.length) listOf(UNK, tOut('Uygunsuzluk sayılmayan uyarılar:'), remarks.map((message) => ({ message })));
  // MESAJLAR'daki öbür denetimlerin (yangın kablosu, rapora eklenmemiş hesaplar) hataları bu sonuçta yoktur: sayısı yazılır
  let open = 0;
  try { open = EXT.openErrors?.().length || 0; } catch (err) { console.warn('MESAJLAR', err); }
  if (open) D.para(tnOut('MESAJLAR panelinde bu rapora dahil olmayan {n} açık hata var; sonuç bunları içermez. Teslimden önce MESAJLAR panelini inceleyin.', open), 9.5, { bold: true, color: BAD });
  if (empty.length) D.para(tOut('Devre girilmediği için denetlenmeyen panolar: {list}.', { list: empty.join(', ') }), 9.5, { bold: true, color: UNK });
  if (spare.length) D.para(tOut('Yalnız yedek devre bulunduğu için devre denetimi yapılmayan panolar: {list}.', { list: spare.join(', ') }), 9.5, { bold: true, color: UNK });
  if (optional.length) D.para(tOut('İsteğe bağlı sınır değeri girilmediği için kontrol edilemeyen koşullar: {list}. Değer girilince kontrol edilir.', { list: [...new Set(optional)].join('; ') }), 8.5, { color: '0.45 0.35 0.1' });
  const rowName = (p, c) => (c.virtual ? `${p.name} → ${String(c.no).replace(/^→/, '')}` : `${p.name}/${rowKey(c)}`);
  const noLen = order.flatMap(({ p }) => (res.get(p.name)?.rows || []).filter((c) => +c.P > 0 && !(+c.L > 0)).map((c) => rowName(p, c)));
  if (noLen.length) D.para(tOut('Hat boyu girilmediği için gerilim düşümü ve otomatik kesme koşulları kontrol edilemeyen devreler: {list}.', { list: noLen.join(', ') }), 8.5, { color: '0.45 0.35 0.1' });
  // TT'de kesme RA ile denetlenir: Ze yalnız KAK'sız devre varsa eksiktir
  const noZe = list.filter((p) => { const r = res.get(p.name); return r?.Ze == null && (r?.sys !== 'TT' || r.rows.some((c) => c.loopMiss === 'Ze')); }).map((p) => p.name);
  if (noZe.length) D.para(tOut('Ze girilmediği için otomatik kesme koşulu kontrol edilemeyen panolar: {list}.', { list: noZe.join(', ') }), 8.5, { color: '0.45 0.35 0.1' });
  // BOYUTLANDIR ve MESAJLAR (DIM.C3) cmin = 0,9 ile denetler: orada sağlanmayan devre burada adıyla yazılır
  const near = order.flatMap(({ p }) => (res.get(p.name)?.rows || []).filter((c) => c.loop?.ok && !c.loop.tt && !c.loop.okRcd && c.loop.sys !== 'IT' && c.loop.Zs * c.loop.Ia > CMIN * c.loop.Ulim * (1 + 1e-9)).map((c) => rowName(p, c)));
  if (near.length) D.para(tOut('Otomatik kesmede sınıra yakın devreler (0,9·U0 < Zs·Ia ≤ U0): {list}. cmin = 0,9 ile hesaplanan en küçük kısa devre akımı (BOYUTLANDIR) bu devrelerde yetmez; kesiti, eğriyi ya da KAK\'ı gözden geçirin.', { list: near.join(', ') }), 9, { bold: true, color: UNK });
  D.para(tOut('Seçicilik değerlendirmesi IEC 60898-1 / 60947-2 standart açma noktalarıyla yapılmıştır (akım seçiciliği: Is = üst cihazın en düşük ani açma akımı). Kısmi seçicilik durumunda Is üzerindeki akımlar için üretici seçicilik tabloları esas alınmalıdır.'), 8.5, { color: '0.3 0.3 0.35' });
  return D.build();
}
