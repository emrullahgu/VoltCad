// Elektrik iç tesisat hesap raporu (PDF): genel kabuller, proje özeti, pano cetvelleri,
// her devre için bağıntıların sayısal açılımı (Ib, In, Iz′, %e, Zs), uygunsuzluk listesi.
import { PdfDoc } from './pdfdoc.js';
import { computeProject, rowIssues, rcdLabel, mainRcdLabel, KINDS, SUPPLY, VD_DEFAULTS } from './panel.js';
import { voltageDrop, K } from './calc.js';
import { METHODS, MAGNETIC, GROUP_MODES, isBuried, CMIN } from './ampacity.js';
import { levelTextOut as levelText } from './selectivity.js';
import { registry as EXT } from './ext-api.js';
import { rowFindings, rowReportFinding, panelReportFinding, reportFinding, issueFindings, findingLine } from './rules/report.js';

const f = (v, d = 2) => (v == null || !isFinite(v) ? '—' : (+v).toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: d }));
const OK = '0.05 0.5 0.2', BAD = '0.78 0.1 0.1';

/** Proje panolarını ağaç sırasıyla (üstten alta) döndürür */
function treeOrder(list) {
  const names = new Set(list.map((p) => p.name));
  const out = [];
  const visit = (p, d) => { out.push({ p, d }); for (const c of list.filter((x) => x !== p && x.parent === p.name)) visit(c, d + 1); };
  for (const r of list.filter((p) => !p.parent || !names.has(p.parent))) visit(r, 0);
  return out;
}

/** Devre için kontroller ve gerekçeler (pano cetveli ile ortak ölçütler; uyarılar ayrı) */
function checks(pn, r) {
  const all = rowIssues(pn, r);
  return { bad: all.filter((i) => !i.warn).map((i) => i.text), warn: all.filter((i) => i.warn).map((i) => i.text) };
}
const numOr = (v, d) => (v === '' || v == null || isNaN(+v) ? d : +v);

/**
 * @param {object[]} list pano listesi
 * @param {object} meta {project, location, owner, author, date, note}
 * @returns {Promise<Uint8Array>}
 */
export async function electricalReport(list, meta = {}, src = null) {
  const res = computeProject(list, src);
  const order = treeOrder(list);
  const D = new PdfDoc({ header: `${meta.project || 'Proje'} — Elektrik İç Tesisat Hesap Raporu`, footer: `${meta.author ? meta.author + ' · ' : ''}${meta.date || ''} · VoltCAD`, title: `${meta.project || 'Proje'} hesap raporu` });

  // ---------- Kapak ----------
  D.space(40);
  D.para('ELEKTRİK İÇ TESİSAT', 20, { bold: true, gap: 2 });
  D.para('HESAP RAPORU', 20, { bold: true, gap: 10 });
  D.kv([['Proje', meta.project || '—'], ['Yer / ada-parsel', meta.location || '—'], ['Yapı sahibi', meta.owner || '—'], ['Hazırlayan', meta.author || '—'], ['Tarih', meta.date || '—'],
    ['Panolar', order.map(({ p, d }) => `${'  '.repeat(d)}${p.name}`).join(', ')]], 11, 45);
  if (meta.note) { D.space(4); D.para(meta.note, 10); }
  D.space(10);
  D.para('Bu rapor, VoltCAD pano cetvellerine girilen veriler (güçler, eşzamanlılık katsayıları, hat uzunlukları, kesitler, döşeme koşulları, Ze ve Ik3 değerleri) ile hesaplanmıştır. Giriş verilerinin ve sonuçların proje müellifi tarafından doğrulanması gerekir.', 9, { color: '0.3 0.3 0.35' });

  // ---------- 1. Kabuller ----------
  D.newPage();
  D.heading('1. Genel kabuller ve bağıntılar');
  const p0 = list[0] || {};
  D.kv([
    ['Şebeke', `TN sistemi, ${f(p0.U, 0)} V (3F) / ${f(p0.U1, 0)} V (1F), 50 Hz`],
    ['İletkenlik k', `Cu ${K.Cu}, Al ${K.Al} m/(Ω·mm²)`],
    ['Hat reaktansı x′', `${f(p0.x, 3)} Ω/km (panoya göre)`],
    ['Gerilim düşümü sınırı', list.map((p) => `${p.name}: aydınlatma %${f(numOr(p.limitLight, VD_DEFAULTS.limitLight), 1)}, priz %${f(numOr(p.limitSocket, VD_DEFAULTS.limitSocket), 1)}, motor %${f(numOr(p.limitMotor, VD_DEFAULTS.limitMotor), 1)}, diğer %${f(numOr(p.limit, VD_DEFAULTS.limit), 1)}${+p.limitTotal > 0 ? `; kaynaktan Σ %${f(p.limitTotal, 1)}` : res.get(p.name)?.supply && SUPPLY[res.get(p.name).supply] ? `; kaynaktan Σ: ${SUPPLY[res.get(p.name).supply].label.toLocaleLowerCase('tr')} (aydınlatma/priz %${f(SUPPLY[res.get(p.name).supply].aydinlatma, 1)}, motor/diğer %${f(SUPPLY[res.get(p.name).supply].motor, 1)})` : '; kaynaktan Σ: kontrol yok'}`).join('; ')],
    ['Akım taşıma kapasitesi', 'IEC 60364-5-52 Tablo B.52.2–B.52.5 (A1, B1, B2, C, D1, D2) ve B.52.10 / B.52.12 (E, F); PVC 70 °C, XLPE 90 °C, bakır iletken; hava 30 °C, toprak 20 °C ve 2,5 K·m/W referans; sıcaklık düzeltmesi B.52.14 (hava) / B.52.15 (toprak), gruplama B.52.17; gömülü gruplama (B.52.18/19) ve toprak ısıl direnci (B.52.16) katsayıları elle. Al iletken ve 60 °C kauçuk (H05RN/H07RN) kablolarda Iz elle girilir ("elle" olarak belirtilmiştir).'],
    ['Motor devreleri', 'P mil gücüdür: Pel = P/η (η girilmemişse 0,85 kabul). Kalkış: Ist = kst·Ib (kst girilmemişse 7); MCB ani açmama sınırı (B 3·In, C 5·In, D 10·In) ≥ 1,2·Ist aranır. Aşırı yük koruması termik röle / motor koruma şalteri ile sağlanmalıdır.'],
    ['Otomatik kesme', `TN sistemi, IEC 60364-4-41 411.4.4: Zs · Ia ≤ U0. Ia: devre kesici ani açma eşiği (B: 5·In, C: 10·In, D: 20·In, IEC 60898-1 üst sınır). Sağlanmayan devrede KAK varsa TN-S bölümünde Zs · IΔn ≤ U0 ile (411.4.5) değerlendirilir. Kök panoda Ze girilmemişse kaynak/trafo verisinden IEC 60909 faz-PE döngüsü ile türetilir (Dyn trafo, Z(0)T = Z(1)T kabulü); I"k1min = cmin·U0/Ze, cmin = ${f(CMIN, 2)}.`],
    ['Ek koruma (KAK)', 'Priz son devrelerinde ≤ 30 mA KAK (IEC 60364-4-41 411.3.3); konutlarda aydınlatma son devrelerinde de (HD 60364-4-41:2017 411.3.4). KAK tipi (AC/A/F/B) yük türüne göre seçilmelidir (elektronik sürücülü yüklerde en az A; frekans çevirici beslemelerinde F veya B).'],
  ], 9, 48);
  D.para('Bağıntılar:', 9.5, { bold: true });
  for (const t of [
    'Ib = P / (√3 · U · cosφ)  (3 faz)        Ib = P / (U0 · cosφ)  (1 faz)',
    'R = L / (k · S)  [Ω],  X = x′ · L / 1000  [Ω]',
    '%e = 100 · c · Ib · (R·cosφ + X·sinφ) / U,  c = √3 (3 faz, U hat gerilimi), c = 2 (1 faz, U = U0)',
    'Koşul: Ib ≤ In ≤ Iz′,  Iz′ = Iz · kθ · kg  (IEC 60898 / 60947-2 cihazlarında I2 ≤ 1,45·Iz kendiliğinden sağlanır)',
    'Zs = Ze + 1,2 · L/(k·S) + 1,2 · L/(k·S_PE)   (1,2: iletkenin ~70 °C işletme sıcaklığındaki direnç kabulü)',
    'Σ%e (kaynaktan) = üst panonun Σ%e değeri + besleme %e + devre %e',
  ]) D.para(t, 9, { indent: 4, gap: 0.6 });
  D.space(2);
  D.para('Eşzamanlılık: tali panonun talep gücü (kendi ks katsayısı uygulanmış) üst panoya 3 fazlı çıkış devresi olarak eklenir; üst panonun ks katsayısı bu toplamın üzerine uygulanır.', 8.5, { color: '0.3 0.3 0.35' });

  // ---------- 2. Proje özeti ----------
  D.heading('2. Proje özeti');
  D.table([{ t: 'Pano', w: 13 }, { t: 'Üst pano', w: 12 }, { t: 'Pk kW', w: 9, align: 'right' }, { t: 'ks', w: 6, align: 'right' }, { t: 'Pt kW', w: 9, align: 'right' }, { t: 'cosφ', w: 7, align: 'right' },
    { t: 'It A', w: 8, align: 'right' }, { t: 'Ana şalter', w: 11 }, { t: 'Besleme', w: 18 }, { t: 'L m', w: 7, align: 'right' }, { t: '%e', w: 7, align: 'right' }, { t: 'Σ%e', w: 7, align: 'right' }, { t: 'Iz′ A', w: 8, align: 'right' }],
  order.map(({ p, d }) => {
    const r = res.get(p.name);
    const fa = r.feedAmp || {};
    return { cells: [`${'· '.repeat(d)}${p.name}`, p.parent || 'kaynak', f(r.Pk), r.demand ? f(r.demand.k, 3) : f(p.ks), f(r.Pt), f(r.cos, 3), f(r.It, 1), `3x${r.main ?? '?'} A`, p.feeder?.cable || '', f(p.feeder?.L, 1), f(r.feed.pct), f(r.cumFeed), fa.IzC == null ? '—' : f(fa.IzC, 1)],
      colors: { 12: fa.okIz === false ? BAD : null } };
  }), { pt: 7.5 });

  // ---------- 2.1 Kısa devre (IEC 60909) ----------
  const S0 = res.scSource;
  if (S0) {
    D.heading('2.1 Kısa devre hesabı (IEC 60909-0)', 2);
    const T = S0.T, mo = (v) => f(v * 1000, 3);
    D.kv([
      ['Kaynak', `S"kQ = ${+src?.SkQ > 0 ? f(src.SkQ, 0) + ' MVA' : 'sonsuz kabul'}; trafo ${f(src.Sr, 0)} kVA, ukr %${f(src.uk, 2)}, PkrT ${f(src.Pk, 2)} kW, ${f(S0.Un, 0)} V; cmax = ${f(S0.c, 2)}`],
      ['Şebeke', S0.ZQ.Z ? `ZQ = c·Un²/S"kQ = ${mo(S0.ZQ.Z)} mΩ, XQ = 0,995·ZQ = ${mo(S0.ZQ.X)} mΩ, RQ = 0,1·XQ = ${mo(S0.ZQ.R)} mΩ` : 'ZQ = 0'],
      ['Trafo', `ZT = ukr·UrT²/SrT = ${mo(T.ZT)} mΩ, RT = PkrT·UrT²/SrT² = ${mo(T.RT)} mΩ, XT = ${mo(T.XT)} mΩ, KT = 0,95·cmax/(1+0,6·xT) = ${f(T.KT, 4)}`],
      ['Trafo AG barası', `I"k3 = ${f(S0.bus.Ik3 / 1000, 2)} kA, κ = ${f(S0.bus.kappa, 3)}, ip = ${f(S0.bus.ip / 1000, 2)} kA`],
    ], 8.5, 34);
    D.table([{ t: 'Pano', w: 14 }, { t: 'Rk mΩ', w: 10, align: 'right' }, { t: 'Xk mΩ', w: 10, align: 'right' }, { t: 'I"k3 kA', w: 10, align: 'right' }, { t: 'κ', w: 8, align: 'right' }, { t: 'ip kA', w: 10, align: 'right' }, { t: 'Icn kA', w: 9, align: 'right' }, { t: 'Kullanılan Ik3', w: 16 }],
      order.map(({ p }) => { const r = res.get(p.name), sc = r.sc; return { cells: [p.name, mo(sc.R), mo(sc.X), f(sc.Ik3 / 1000, 2), f(sc.kappa, 3), f(sc.ip / 1000, 2), f(p.Icn, 1), r.ik3Auto ? 'IEC 60909' : `elle ${f(p.Ik3, 2)} kA`], colors: { 6: +p.Icn >= r.Ik3 ? OK : BAD } }; }), { pt: 7.5 });
    D.para('Uzak-jeneratör kısa devresi, en büyük akım; kablo dirençleri 20 °C; motor katkısı dikkate alınmamıştır.', 8, { color: '0.3 0.3 0.35' });
  }

  // ---------- 3. Panolar ----------
  // uygunsuzluklar: metin (issues — eklenti bölümleriyle geriye uyumlu) + bulgu şeması (findings; src/rules/report.js)
  const issues = [], findings = [];
  const RC = { issues, findings };
  D.heading('3. Pano hesap cetvelleri');
  order.forEach(({ p }, pi) => {
    const r = res.get(p.name);
    D.heading(`3.${pi + 1} ${p.name} panosu`, 2);
    D.kv([
      ['Besleme', `${p.parent ? `${p.parent} panosundan` : 'Kaynaktan'}, ${p.feeder?.cable || '—'}, L = ${f(p.feeder?.L, 1)} m, %e = ${f(r.feed.pct)}, pano girişinde Σ%e = ${f(r.cumFeed)}`],
      ['Güçler', `Kurulu ${f(r.Pk)} kW × ${r.demand ? `talep katsayısı ${f(r.demand.k, 3)} (${r.demand.profileName})` : `ks ${f(p.ks)}`} = talep ${f(r.Pt)} kW, cosφ(ort) ${f(r.cos, 3)}, talep akımı ${f(r.It, 1)} A, en yüklü faz ${f(r.Imax, 1)} A → ana şalter 3x${r.main ?? '?'} A`],
      ['Faz yükleri', `L1 ${f(r.phases.L1)} kW · L2 ${f(r.phases.L2)} kW · L3 ${f(r.phases.L3)} kW, dengesizlik %${f(r.unbalance, 1)}`],
      ['Döşeme / ortam', `${METHODS[p.method || 'C'] || p.method}; ${isBuried(p.method) ? `toprak ${f(p.groundTemp ?? 20, 0)} °C${+p.ksoil > 0 ? `, kρ ${f(p.ksoil, 2)}` : ''}${+p.kgBuried > 0 ? `, kg ${f(p.kgBuried, 2)}` : ''}` : `${f(p.ambient ?? 30, 0)} °C`}; gruplama ${f(p.group || 1, 0)} devre (${GROUP_MODES[p.groupMode] || GROUP_MODES.bunch})`],
      ['Ana şalter', `${p.mainKind === 'MCCB' ? `MCCB ${r.main} A, Ii = ${f(+p.mainIi || (+p.mainIix > 0 ? +p.mainIix : 10) * r.main, 0)} A` : `MCB ${p.mainCurve || 'C'}${r.main} A`}${mainRcdLabel(p) ? ` + KAK ${mainRcdLabel(p)}` : ''}${r.mainSel ? `; ${r.mainSelUp} ile ${levelText(r.mainSel)}` : ''}`],
      ['Ze / Ik3 / Icn', `${r.Ze != null ? `${f(r.Ze, 3)} Ω${r.zeDerived ? ` (${r.zeFrom === 'IEC 60909' ? 'IEC 60909 faz-PE döngüsünden türetildi' : 'üst panodan türetildi'})` : ''}${r.Ik1min ? `, I"k1min = ${f(r.Ik1min / 1000, 3)} kA` : ''}` : 'girilmedi — otomatik kesme kontrolü yapılmadı'}; Ik3 ${r.Ik3 > 0 ? f(r.Ik3, 2) + ' kA' + (r.ik3Auto ? ' (IEC 60909)' : '') : 'girilmedi'}; Icn ${f(p.Icn, 1)} kA${r.Ik3 > 0 ? (+p.Icn >= r.Ik3 ? ' — uygun' : ' — UYGUN DEĞİL') : ''}`],
    ], 8.5, 34);
    if (r.Ik3 > 0 && !(+p.Icn >= r.Ik3)) reportFinding(RC, panelReportFinding('PNL.ICN', p.name, `${p.name}: kesme kapasitesi Ik3 ${f(r.Ik3, 2)} kA > Icn ${f(p.Icn, 1)} kA`));
    if (r.feedAmp?.okIz === false) reportFinding(RC, panelReportFinding('PNL.FEEDIZ', p.name, `${p.name}: besleme kablosu Iz′ ${f(r.feedAmp.IzC, 1)} A < ana şalter ${r.main} A`));
    const rows = r.rows.map((c) => {
      const fl = rowFindings(p, c);
      const bad = fl.filter((x) => !x.warn).map((x) => x.message);
      if (bad.length) reportFinding(RC, rowReportFinding(p, c, fl));
      return { cells: [c.virtual ? '→' : c.no, c.desc, c.phase, f(c.Pel ?? c.P), f(c.cos), f(c.I, 1), `${c.curve || 'B'}${c.InUsed ?? '?'}`, c.rcd ? rcdLabel(c) : '—', c.cable, f(c.L, 1), f(c.pct), f(c.cum), c.IzC == null ? '—' : f(c.IzC, 1) + (c.izManual ? '*' : ''), c.loop ? f(c.loop.Zs, 3) : '—', c.sel ? { tam: 'tam', kısmi: 'kısmi', 'kısmi?': 'kısmi', yok: 'yok' }[c.sel.level] : '—', bad.length ? 'Uygun değil' : 'Uygun'],
        colors: { 14: c.sel?.level === 'tam' ? OK : c.sel?.level === 'yok' ? BAD : '0.6 0.45 0.05', 15: bad.length ? BAD : OK } };
    });
    D.table([{ t: 'No', w: 5 }, { t: 'Açıklama', w: 19 }, { t: 'Faz', w: 5 }, { t: 'Pel kW', w: 7, align: 'right' }, { t: 'cosφ', w: 6, align: 'right' }, { t: 'Ib A', w: 7, align: 'right' },
      { t: 'Koruma', w: 8 }, { t: 'KAK', w: 7 }, { t: 'Kablo', w: 15 }, { t: 'L m', w: 6, align: 'right' }, { t: '%e', w: 6, align: 'right' }, { t: 'Σ%e', w: 6, align: 'right' },
      { t: 'Iz′ A', w: 7, align: 'right' }, { t: 'Zs Ω', w: 7, align: 'right' }, { t: 'Seç.', w: 6 }, { t: 'Sonuç', w: 14 }], rows, { pt: 7 });

    // devre ayrıntıları
    D.para('Devre hesap ayrıntıları', 9, { bold: true, gap: 0.8 });
    for (const c of r.rows) {
      const three = c.phase === '3F', U = three ? p.U : p.U1;
      const vd = voltageDrop({ phase: three ? 3 : 1, U, P: +c.Pel || +c.P || 0, cosphi: +c.cos || 1, L: +c.L || 0, S: +c.S || 1.5, mat: c.mat || 'Cu', x: p.x });
      const k = vd.k, cos = Math.min(1, Math.max(0.01, +c.cos || 1)), sin = Math.sqrt(1 - cos * cos);
      const lines = [];
      const PelW = (c.Pel ?? c.P) * 1000;
      if (c.eta) lines.push(`Motor: Pel = P / η = ${f(c.P, 2)} / ${f(c.eta, 3)}${c.etaAssumed ? ' (kabul)' : ''} = ${f(c.Pel, 3)} kW`);
      lines.push(three ? `Ib = ${f(PelW, 0)} / (√3 · ${f(U, 0)} · ${f(cos, 2)}) = ${f(c.I, 2)} A` : `Ib = ${f(PelW, 0)} / (${f(U, 0)} · ${f(cos, 2)}) = ${f(c.I, 2)} A`);
      if (c.motor) lines.push(`Kalkış: Ist = ${f(c.motor.kst, 1)} · ${f(c.I, 2)} = ${f(c.motor.Ist, 0)} A; ${c.curve || 'B'}${c.InUsed} ani açmama sınırı ${f(c.motor.noTrip, 0)} A ${c.motor.ok ? '≥' : '<'} 1,2·Ist = ${f(1.2 * c.motor.Ist, 0)} A`);
      lines.push(`In = ${c.InUsed ?? '?'} A (${c.curve || 'B'}) ${c.warnIn ? '<' : '≥'} Ib`);
      if (c.IzC != null) lines.push(c.izManual ? `Iz′ = ${f(c.IzC, 1)} A (elle) ${c.okIz ? '≥' : '<'} In` : `Iz′ = ${f(c.Iz, 1)} · ${f(c.kt, 2)} · ${f(c.kg, 2)} = ${f(c.IzC, 1)} A ${c.okIz ? '≥' : '<'} In  [${c.ins}, ${c.method}, ${three ? 3 : 2} yüklü iletken]`);
      lines.push(`R = ${f(c.L, 1)} / (${k} · ${f(c.S, 1)}) = ${f(vd.R, 4)} Ω, X = ${f(vd.X, 4)} Ω → %e = 100 · ${three ? '√3' : '2'} · ${f(c.I, 2)} · (${f(vd.R, 4)}·${f(cos, 2)} + ${f(vd.X, 4)}·${f(sin, 2)}) / ${f(U, 0)} = ${f(c.pct, 3)} ${c.pct <= c.lim + 1e-9 ? '≤' : '>'} %${f(c.lim, 1)} (${c.virtual ? 'besleme' : (KINDS[c.kind] || '').toLocaleLowerCase('tr')})  (Σ%e = ${f(c.cum, 3)}${c.limT != null ? ` ${c.cum <= c.limT + 1e-9 ? '≤' : '>'} %${f(c.limT, 1)}` : ''})`);
      if (c.sel) lines.push(`Seçicilik (ana şalter ile): ${levelText(c.sel)}${c.sel.overload ? '' : '; aşırı yük bantları örtüşüyor'}`);
      if (c.loop) lines.push(`Zs = ${f(c.loop.Zs, 3)} Ω, Ia = ${MAGNETIC[c.curve || 'B'] || 5} · ${c.InUsed} = ${f(c.loop.Ia, 0)} A, Zs·Ia = ${f(c.loop.Zs * c.loop.Ia, 1)} V ${c.loop.ok ? '≤' : '>'} ${f(p.U1, 0)} V${c.loop.viaRcd ? ` → KAK ${rcdLabel(c)} ile: Zs·IΔn = ${f(c.loop.Zs * (+c.rcdIdn || 30) / 1000, 2)} V ≤ U0 (TN-S, 411.4.5)` : ''}, I"k1min ≈ cmin·U0/Zs = ${f(c.loop.Ikmin, 0)} A, en büyük hat boyu (MCB) ${f(c.loop.Lmax, 0)} m`);
      for (const w of checks(p, c).warn) lines.push('Uyarı: ' + w);
      D.para(`${c.virtual ? c.no.slice(1) + ' beslemesi' : 'Devre ' + c.no} — ${c.desc || ''}`, 8, { bold: true, gap: 0.2 });
      for (const t of lines) D.para(t, 7.8, { indent: 4, gap: 0.1 });
      D.space(0.8);
    }
  });

  // ---------- 4. Sonuç ----------
  // ---------- Ek hesaplar (eklentiler) ----------
  // başlık yalnız bir bölüm içerik yazınca eklenir (eklentiler kayıtlı ama verisi yoksa — ör. topraklama ağı / fotometri
  // hesabı yapılmamış projede — boş "3A" başlığı basılmaz)
  if (EXT.reportSections.length) {
    let opened = false;
    const open = () => { if (!opened) { opened = true; D.heading('3A. Ek hesaplar'); } };
    const DX = new Proxy(D, { get: (t, k) => (typeof t[k] === 'function' ? (...a) => { open(); return t[k](...a); } : t[k]) });
    for (const fn of EXT.reportSections) { try { fn(DX, { list, res, meta, src, order, f, issues, findings }); } catch (err) { open(); D.para(`Bölüm oluşturulamadı: ${err.message}`, 8.5, { color: BAD }); } }
  }

  D.heading('4. Sonuç');
  // Sonuç listesi bulgulardan: metin aynı, sonuna madde başvurusu (yalnız metin ekleyen bölümler textFinding ile sınıflanır)
  const result = issueFindings(issues, findings);
  if (!result.length) D.para('Tüm panolar ve devreler için Ib ≤ In ≤ Iz′, gerilim düşümü sınırları' + (list.some((p) => r0Ze(res, p)) ? ', otomatik kesme koşulu' : '') + ' ve girilmiş ise kesme kapasitesi koşulları sağlanmaktadır.', 9.5, { color: OK });
  else { D.para(`${result.length} uygunsuzluk tespit edilmiştir:`, 9.5, { bold: true, color: BAD }); for (const x of result) D.para('• ' + findingLine(x), 9, { indent: 3, gap: 0.5 }); }
  const noZe = list.filter((p) => res.get(p.name)?.Ze == null).map((p) => p.name);
  if (noZe.length) D.para(`Ze girilmediği için otomatik kesme kontrolü yapılmayan panolar: ${noZe.join(', ')}.`, 8.5, { color: '0.45 0.35 0.1' });
  D.para('Seçicilik değerlendirmesi IEC 60898-1 / 60947-2 standart açma noktalarıyla yapılmıştır (akım seçiciliği: Is = üst cihazın en düşük ani açma akımı). Kısmi seçicilik durumunda Is üzerindeki akımlar için üretici seçicilik tabloları esas alınmalıdır.', 8.5, { color: '0.3 0.3 0.35' });
  return D.build();
}
const r0Ze = (res, p) => res.get(p.name)?.Ze != null;
