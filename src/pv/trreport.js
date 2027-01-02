// Türkiye lisanssız GES (çatı / arazi) proje dosyası şablonu (Dalga 2e-9). Saf mantık, DOM yok.
// trReportModel: STRING + GESDC sonucu + proje künyesi → bölümlenmiş belge modeli (kapak, genel bilgiler, modül / evirici
// tabloları, string hesabı, DC / AC kablo hesabı, koruma, topraklama / YKS notları, tek hat referansı, kontrol listesi, kabuller).
// trReportPdf: modeli PDF'e yazar (src/pdfdoc.js). Kontrol listesi: data/pv/tr-checklist.json — maddeler kendi sözlerimizle,
// dayanaklarda yalnız yönetmelik adı / RG / madde atfı; her madde "kullanıcı doğrulamalı". Resmî form ya da mevzuat yorumu değildir.
import CHECKLIST from '../../data/pv/tr-checklist.json' with { type: 'json' };
import { PdfDoc } from '../pdfdoc.js';
import { cableLabelOut as cableLabel, INSTALL_SRC, fmtOut as f } from './dccable.js';
import { EARTHING } from './dcprotect.js';

import { tOut, N_, tcOut, getOutLang } from '../i18n.js';
import { SLD_STALE } from './sld.js';
import { pctOut, dateOut, nameOut, toOut, srcOut } from '../i18nout.js';
export const TR_CHECKLIST = CHECKLIST;
export const DISCLAIMER = N_('Bu belge VoltCAD ile hazırlanmış bir proje dosyası ŞABLONUDUR: resmî başvuru formu, mevzuat yorumu ya da onaylı hesap değildir. Hesaplar IEC 62548-1:2023, IEC 60364-7-712:2017 ve IEC 61643-32 esaslı ön tasarım denetimidir; madde numaraları, çarpanlar ve kablo verisi lisanslı metinden / üretici verisinden doğrulanmalıdır. Kontrol listesi maddeleri hatırlatmadır ve "kullanıcı doğrulamalı" durumundadır; yürürlükteki mevzuat, EDAŞ bağlantı görüşü ve onay kurumunun kesin proje kapsamı esas alınır. Proje müellifi tüm değerleri doğrulamakla yükümlüdür.');
export const META_FIELDS = [
  ['proje', N_('Proje adı')], ['tesis', N_('Tesis türü')], ['il', N_('İl / ilçe')], ['ada', N_('Ada / parsel')], ['adres', N_('Adres')], ['sahip', N_('Yapı / tesis sahibi')],
  ['abone', N_('İlişkili tüketim tesisi (abone / tesisat no.)')], ['gorus', N_('Bağlantı görüşü (tarih / sayı)')], ['edas', N_('Dağıtım şirketi')],
  ['muellif', N_('Proje müellifi')], ['oda', N_('Oda sicil / yetki belgesi')], ['tarih', N_('Tarih')], ['pafta', N_('Tek hat şeması paftası')],
];
export const STATUS = { ok: N_('hesapla uygun (doğrulanmalı)'), error: N_('UYGUN DEĞİL'), warning: N_('uyarı'), unchecked: N_('kontrol edilemedi'), manual: N_('kullanıcı doğrulamalı'), done: N_('kullanıcı işaretledi') };

const yesNo = (v) => (v === true ? tOut('var') : v === false ? tOut('yok') : tOut('bilinmiyor'));

/** Kontrol listesi maddesinin durumu: hesap denetimleri (kod listesi) + kullanıcı işareti */
export function checklistStatus(item, allChecks = [], userState = {}) {
  const codes = new Set(item.kontrol || []);
  const rel = allChecks.filter((c) => codes.has(c.code));
  let st = 'manual';
  if (rel.length) {
    const bad = rel.filter((c) => c.ok !== true);
    st = bad.some((c) => c.severity === 'error') ? 'error' : bad.some((c) => c.severity === 'warning') ? 'warning' : bad.some((c) => c.ok == null || c.severity === 'unchecked') ? 'unchecked' : 'ok';
  }
  if (st === 'manual' && userState?.[item.id]?.done) st = 'done';
  return { status: st, label: tOut(STATUS[st]), checks: rel.length, note: userState?.[item.id]?.note || '' };
}

/** Dayanak metni: "LÜY (RG …) md. —" — madde bilinmiyorsa "madde no. doğrulanmalı" */
const SCOPE_NAME = N_('Bakanlık / onay kurumu kesin proje kapsamı ve EDAŞ proje onay şartları');
export function refText(ref, data = CHECKLIST) {
  const src = data.sources?.[ref.kaynak], tr = getOutLang() === 'tr';
  // başka dilde: yönetmeliğin kendi adı ve Resmî Gazete künyesi kalır, Türkçe açıklamaların yerine genel not yazılır
  const name = !src ? ref.kaynak : tr ? `${src.ad} (RG ${src.rg})` : `${src.ad === SCOPE_NAME ? tOut(SCOPE_NAME) : src.ad}${/^\d/.test(src.rg) ? ` (RG ${src.rg.split(' (')[0]})` : ''}`;
  const note = ref.not && (tr || !/[a-zçğıöşü]{3}/.test(ref.not)) ? ` — ${ref.not}` : ref.madde && !ref.not ? '' : tOut(' — madde no. doğrulanmalı');
  return `${name}${ref.madde ? ` md. ${ref.madde}` : ''}${note}`;
}

/**
 * Belge modeli.
 * @param {{res: object, meta?: object, checklist?: object, sldRef?: string, notes?: {earthing?: string, lps?: string}}} input
 *   sldStale: çizimdeki tek hat şeması güncel hesaptan farklı (src/pv/sld.js sldDrift)
 *   res: analyzePvElec sonucu (res.strings = STRING denetimi) · checklist: {[madde kimliği]: {done, note}}
 * @returns {{title, meta: [string, string][], sections: {id, title, blocks: object[]}[], checklist: object[], warnings: string[]}}
 */
export function trReportModel(input = {}) {
  const res = input.res;
  if (!res || res.errors?.length || !res.design) throw new Error(tOut('Rapor için hesaplanmış FV tasarımı gerekli{v}', { v: res?.errors?.length ? ': ' + res.errors.map((e) => toOut(e)).join('; ') : '' }));
  const meta = input.meta || {};
  const d = res.design, m = d.module || {}, v = d.inverter || {}, S = res.strings, L = S.limits, T = S.totals, c = res.cfg, ac = res.ac;
  const allChecks = [...(S.checks || []), ...(res.checks || [])];
  const sections = [];
  const sec = (id, title, ...blocks) => sections.push({ id, title, blocks: blocks.filter(Boolean) });
  const kv = (rows) => ({ t: 'kv', rows: rows.filter((r) => r && r[1] != null && r[1] !== '') });
  const table = (cols, rows) => ({ t: 'table', cols, rows });
  const para = (text, o = {}) => ({ t: 'para', text, ...o });
  const st = (k) => (k.ok === true ? tOut('uygun') : k.ok === null ? tOut('kontrol edilemedi') : k.severity === 'error' ? tOut('UYGUN DEĞİL') : k.severity === 'warning' ? tOut('uyarı') : tOut('bilgi'));

  sec('genel', tOut('1. Genel bilgiler'), kv([
    [tOut('Tesis türü'), meta.tesis || tOut('çatı uygulaması (lisanssız)')],
    [tOut('Bağlantı'), c.ac.connection === 'OG' ? tOut('OG (dağıtım trafosu üzerinden)') : tOut('AG (alçak gerilim)')],
    [tOut('DC kurulu güç'), tOut('{v} kWp ({modules} modül, {strings} string)', { v: T.Pdc_W == null ? '—' : f(T.Pdc_W / 1000, 2), modules: T.modules, strings: T.strings })],
    [tOut('AC kurulu güç'), tOut('{v} kWe ({nInv} evirici)', { v: T.Pac_W == null ? '—' : f(T.Pac_W / 1000, 2), nInv: d.config.nInv })],
    [tOut('DC/AC oranı'), f(T.ratio, 2)],
    [tOut('Dizi topraklaması'), EARTHING[c.earthing] && tOut(EARTHING[c.earthing])],
    [tOut('Saha sıcaklıkları'), tOut('en düşük {Tmin} °C, en yüksek ortam {TambMax} °C (hücre {Tmin2} … {Tmax} °C, {basis})', { Tmin: f(d.site.Tmin, 1), TambMax: f(d.site.TambMax, 1), Tmin2: f(L.T.Tmin, 1), Tmax: f(L.T.Tmax, 1), basis: toOut(L.T.basis) })],
  ]));
  sec('modul', tOut('2. FV modül bilgileri'), table([{ t: tOut('Özellik'), w: 50 }, { t: tOut('Değer'), w: 50 }], [
    [tOut('Modül'), nameOut(d.moduleLabel) || d.moduleId || '—'],
    ['Pmax (STC)', `${f(m.Pmax_W, 0)} W`], ['Voc / Isc', `${f(m.Voc_V)} V / ${f(m.Isc_A)} A`], ['Vmp / Imp', `${f(m.Vmp_V)} V / ${f(m.Imp_A)} A`],
    ['βVoc / αIsc / γPmp', `${f(m.betaVoc_pct, 3)} / ${f(m.alphaIsc_pct, 3)} / ${f(m.gammaPmp_pct, 3)} %/K`],
    [tOut('En yüksek sistem gerilimi'), m.VsysMax_V ? `${f(m.VsysMax_V, 0)} V` : '—'], ['I_MOD_MAX_OCPR', m.ImaxOCPR_A ? `${f(m.ImaxOCPR_A, 0)} A` : '—'],
    ['NOCT / NMOT', m.NOCT_C || m.NMOT_C ? `${f(m.NOCT_C ?? m.NMOT_C, 1)} °C` : '—'],
  ]));
  sec('evirici', tOut('3. Evirici bilgileri'), table([{ t: tOut('Özellik'), w: 50 }, { t: tOut('Değer'), w: 50 }], [
    [tOut('Evirici'), nameOut(d.inverterLabel) || d.inverterId || '—'], [tOut('Adet'), String(d.config.nInv)],
    [tOut('AC anma gücü'), tOut('{v} kW{v2}', { v: v.Pac_nom_W > 0 ? f(v.Pac_nom_W / 1000, 2) : '—', v2: v.Pac_max_W ? tOut(' (en çok {v} kW)', { v: f(v.Pac_max_W / 1000, 2) }) : '' })],
    [tOut('DC en yüksek gerilim'), `${f(v.Vdc_max_V, 0)} V`], ['MPPT', tOut('{nMppt} adet, {Vmppt_min_V} – {Vmppt_max_V} V', { nMppt: v.nMppt, Vmppt_min_V: f(v.Vmppt_min_V, 0), Vmppt_max_V: f(v.Vmppt_max_V, 0) })],
    [tOut('MPPT akım sınırları'), tOut('{v} A işletme · {v2} A kısa devre', { v: v.Imax_mppt_A != null ? [].concat(v.Imax_mppt_A).join('/') : '—', v2: v.Isc_max_mppt_A != null ? [].concat(v.Isc_max_mppt_A).join('/') : '—' })],
    ['AC', `${v.phases === 1 ? tOut('1 faz') : tOut('3 faz')}${v.Vac_V ? ` ${f(v.Vac_V, 0)} V` : ''}${ac.Iac != null ? `, Ib ${f(ac.Iac, 1)} A` : ''}`],
    [tOut('Verim'), v.eta_euro_pct || v.eta_max_pct ? tOut('Avrupa %{eta_euro_pct} / en yüksek %{eta_max_pct}', { eta_euro_pct: f(v.eta_euro_pct, 1), eta_max_pct: f(v.eta_max_pct, 1) }) : '—'],
  ]));
  sec('string', tOut('4. String hesabı'),
    para(tOut('Voc(T) = Voc,STC·[1 + βVoc/100·(T − 25)]; Voc,maks = Ns·Voc(T_hücre,min) ≤ min(U_DC,maks evirici, U_sistem modül); Ns·Vmp(T_hücre,maks) ≥ U_MPPT,min; ISC MAX = K_I·ISC STC (K_I ≥ 1,25); Np·ISC MAX ≤ I_SC,maks,MPPT (IEC 62548-1:2023 — madde numaraları doğrulanmalı).'), { pt: 8.5 }),
    kv([[tOut('Ns aralığı'), tOut('{nMin} … {nMax} (gerilim sınırı {vLim} V → N_maks = {nMaxV})', { nMin: L.nMin, nMax: L.nMax, vLim: f(L.vLim, 0), nMaxV: L.nMaxV })], ['ISC MAX', `${f(L.kI, 2)} × ${f(m.Isc_A)} = ${f(L.iscMax, 2)} A`],
      [tOut('Düzen'), d.config.mppts.map((x, i) => `MPPT ${i + 1}: ${x.ns} × ${x.np}`).join('; ')]]),
    table([{ t: tOut('Kod'), w: 14 }, { t: tOut('Denetim'), w: 70 }, { t: tOut('Durum'), w: 16 }], (S.checks || []).map((k) => [k.code, toOut(k.message), st(k)])));
  const dcRows = [];
  for (const g of res.groups) {
    const sc = g.strCable, mc = g.mainCable;
    dcRows.push([tOut('MPPT {v} string', { v: g.mppt + 1 }), sc?.S ? cableLabel(sc.S) : '—', f(sc?.L, 0), f(sc?.Ireq, 2), sc?.iz ? `${f(sc.iz.IzC, 1)}` : '—', f(sc?.drop?.pct), f(sc?.drop?.P == null ? null : sc.drop.P * g.np * d.config.nInv, 0)]);
    if (mc) dcRows.push([tOut('MPPT {v} ana DC', { v: g.mppt + 1 }), mc.S ? cableLabel(mc.S) : '—', f(mc.L, 0), f(mc.Ireq, 2), mc.iz ? f(mc.iz.IzC, 1) : '—', f(mc.drop?.pct), f(g.mainLoss_W == null ? null : g.mainLoss_W * d.config.nInv, 0)]);
  }
  sec('dckablo', tOut('5. DC kablo hesabı'),
    para(tOut('Iz′ = Iz·kθ·kg ≥ I_gerekli (string: korumasız max(ISC MAX, (Np − 1)·ISC MAX), korumalı max(ISC MAX, In)); ΔU = 2·L·I·R′(θ), R′(θ) = R′20·[1 + 0,00393·(θ − 20)]; kayıp = 2·L·I²·R′(θ) (Imp, STC). Kablo akım taşıma verisi gösterge niteliğindedir (EN 50618 Ek A — doğrulanmalı).'), { pt: 8.5 }),
    kv([[tOut('Döşeme'), tOut('string: {INSTALL_LABEL}, ortam {Tamb} °C, {group} devre; ana DC: {INSTALL_LABEL2}, ortam {Tamb2} °C', { INSTALL_LABEL: tOut(INSTALL_SRC[c.string.install] || c.string.install), Tamb: f(c.string.Tamb, 0), group: c.string.group, INSTALL_LABEL2: tOut(INSTALL_SRC[c.main.install] || c.main.install), Tamb2: f(c.main.Tamb, 0) })],
      [tOut('Gerilim düşümü sınırları'), tOut('string %{string}, ana DC %{main}, toplam %{total}', { string: f(c.vd.string), main: f(c.vd.main), total: f(c.vd.total) })]]),
    table([{ t: tOut('Hat'), w: 16 }, { t: tOut('Kablo'), w: 22 }, { t: 'L m', w: 8, align: 'right' }, { t: tOut('I ger. A'), w: 11, align: 'right' }, { t: "Iz' A", w: 10, align: 'right' }, { t: 'ΔU %', w: 9, align: 'right' }, { t: tOut('Kayıp W'), w: 11, align: 'right' }], dcRows),
    kv([[tOut('Toplam DC kablo kaybı'), `${f(res.totals.loss_W, 0)} W (${pctOut(f(res.totals.loss_pct))} · STC)`], [tOut('Kablo metrajı (gidiş + dönüş)'), tOut('string {strLen_m} m, ana DC {mainLen_m} m', { strLen_m: f(res.totals.strLen_m, 0), mainLen_m: f(res.totals.mainLen_m, 0) })]]));
  sec('ackablo', tOut('6. AC kablo hesabı'), kv([
    [tOut('Evirici çıkış akımı Ib'), ac.Iac != null ? `${f(ac.Iac, 1)} A` : '—'], [tOut('Çıkış kesicisi'), ac.In != null ? `${f(ac.In, 0)} A` : '—'],
    [tOut('Kablo'), `${ac.label}, ${f(ac.L, 0)} m${ac.iz ? `, Iz′ = ${f(ac.iz.IzC, 1)} A` : ''}`], [tOut('Gerilim düşümü'), ac.vd != null ? `${pctOut(f(ac.vd))}` : '—'],
    [tOut('Ana kesici (toplam)'), ac.mainIn != null ? `${f(ac.mainIn, 0)} A (ΣIb ${f(ac.Itot, 1)} A)` : '—'],
  ]));
  const protRows = [];
  for (const g of res.groups) {
    protRows.push([`MPPT ${g.mppt + 1}`, g.fuse.provided ? tOut('gPV {In} A × {poles} kutup (Un ≥ {UnReq} V)', { In: f(g.fuse.In, 0), poles: g.fuse.poles, UnReq: f(g.fuse.UnReq, 0) }) : g.fuse.required === false ? tOut('gerekmez') : g.fuse.required == null ? tOut('belirlenemedi') : tOut('GEREKLİ — yok'),
      g.combinerUsed ? tOut('{boxes} kutu, {inputs} giriş', { boxes: g.layout.boxes, inputs: g.layout.inputs.join('/') }) : tOut('yok'), `Ue ≥ ${f(g.sw.UeReq, 0)} V, Ie ≥ ${f(g.sw.IeReq, 1)} A`, tOut('Tip {type}{v}', { type: c.spd.dc?.type || g.spd.req.type, v: g.spd.needNear ? tOut(' + modül tarafı') : '' })]);
  }
  sec('koruma', tOut('7. Koruma ve aşırı gerilim'),
    table([{ t: tOut('Grup'), w: 10 }, { t: tOut('String koruması'), w: 30 }, { t: tOut('Birleştirici'), w: 18 }, { t: tOut('DC yük ayırıcı'), w: 22 }, { t: 'DC SPD', w: 20 }], protRows),
    table([{ t: tOut('Kod'), w: 16 }, { t: tOut('Denetim'), w: 68 }, { t: tOut('Durum'), w: 16 }], res.checks.filter((k) => /^PVE\.(FUSE|SUB|SW|SPD|AC\.SPD|BOX)/.test(k.code)).map((k) => [k.code, toOut(k.message), st(k)])));
  sec('topraklama', tOut('8. Topraklama ve yıldırımdan korunma notları'),
    kv([[tOut('Dış YKS'), `${yesNo(res.sit?.lps)} (${res.sit?.source ? toOut(res.sit.source) : '—'})`], [tOut('Ayırma mesafesi'), res.sit?.s != null ? `s = ${f(res.sit.s)} m${res.sit.dist != null ? tOut(', mevcut {dist} m → {v}', { dist: f(res.sit.dist), v: res.sit.sepOk ? tOut('sağlanıyor') : tOut('sağlanmıyor') }) : ''}` : tOut('hesaplanmadı (YILDIRIM komutu)')]]),
    para(input.notes?.earthing || tOut('Modül çerçeveleri ve taşıyıcı konstrüksiyon eşpotansiyel bağlantıya alınır; iletken kesitleri ve topraklama direnci Topraklamalar Yönetmeliği ve proje topraklama hesabına göre verilir (kullanıcı doğrulamalı).')),
    input.notes?.lps ? para(input.notes.lps) : null);
  sec('sld', tOut('9. Tek hat şeması'), input.sldStale ? para(tOut(SLD_STALE)) : para(tOut('Tek hat şeması: {pafta}. Şemadaki kablo kesitleri ve koruma değerleri bu raporun 5–7. bölümleriyle aynı hesaptan alınmıştır.', { pafta: meta.pafta || input.sldRef || tOut('GESSLD komutuyla üretilen çizim (pafta numarasını girin)') })));
  const checklist = (TR_CHECKLIST.items || []).map((it) => ({ ...it, ...checklistStatus(it, allChecks, input.checklist || {}), refs: (it.dayanak || []).map((r) => refText(r)) }));
  sec('kontrol', tOut('10. Kontrol listesi'),
    para(srcOut(TR_CHECKLIST.notice), { pt: 7.8 }),
    table([{ t: tOut('No'), w: 6 }, { t: tcOut('denetim listesi', 'Madde'), w: 44 }, { t: tOut('Dayanak'), w: 34 }, { t: tOut('Durum'), w: 16 }], checklist.map((it) => [it.id, srcOut(it.metin) + (it.note ? tOut(' — not: {note}', { note: it.note }) : ''), it.refs.join('; '), it.label])));
  sec('kabul', tOut('11. Kabuller ve sorumluluk'), ...(res.notes || []).map((n) => para(tOut('Kabul: {n}', { n: toOut(n) }), { pt: 8.5 })), ...(S.notes || []).map((n) => para(tOut('Kabul: {n}', { n: toOut(n) }), { pt: 8.5 })), para(tOut(DISCLAIMER), { pt: 8.5 }));
  const metaRows = META_FIELDS.map(([k, l]) => [tOut(l), meta[k] || '—']);
  const warnings = [];
  if (res.ok === false) warnings.push(tOut('Hesapta UYGUN OLMAYAN denetimler var'));
  const unchecked = [...new Set((res.checks || []).filter((k) => k.ok == null).map((k) => k.src || k.code))];
  if (unchecked.length) warnings.push(tOut('Denetim eksik: uygunluk kontrol edilemedi ({v}) — eksik girdileri tamamlayın', { v: unchecked.join(', ') }));
  for (const k of res.checks || []) if (k.code === 'PVE.LAYOUT') warnings.push(toOut(k.message));
  if (input.sldStale) warnings.push(tOut(SLD_STALE));
  if (checklist.some((x) => x.status === 'error')) warnings.push(tOut('Kontrol listesinde uygun olmayan madde var'));
  return { title: tOut('{proje} — Lisanssız GES proje dosyası', { proje: meta.proje || d.name || 'GES' }), meta: metaRows, sections, checklist, warnings };
}

const statusColors = () => ({ [tOut('UYGUN DEĞİL')]: '0.78 0.1 0.1', [tOut('uyarı')]: '0.55 0.4 0.05', [tOut('kontrol edilemedi')]: '0.4 0.35 0.6', [tOut('uygun')]: '0.05 0.5 0.2' });
/** Modeli PDF'e yazar → Promise<Uint8Array> */
export async function trReportPdf(model, { author = '', date = '' } = {}) {
  const D = new PdfDoc({ header: model.title, footer: tOut('{v}{date} · VoltCAD — şablon, kullanıcı doğrulamalı', { v: author ? author + ' · ' : '', date: dateOut(date) }), title: model.title });
  const COLORS = statusColors();
  D.space(30);
  D.para(tOut('LİSANSSIZ GÜNEŞ ENERJİSİ'), 19, { bold: true, gap: 2 });
  D.para(tOut('ELEKTRİK ÜRETİM TESİSİ PROJE DOSYASI'), 16, { bold: true, gap: 8 });
  D.kv(model.meta, 10, 62);
  D.space(6);
  for (const w of model.warnings) D.para(tOut('Uyarı: {w}', { w }), 9.5, { color: COLORS[tOut('UYGUN DEĞİL')] });
  D.para(tOut(DISCLAIMER), 8.5, { color: '0.3 0.3 0.35' });
  for (const s of model.sections) {
    if (s.id === 'genel' || s.id === 'kontrol') D.newPage();
    D.bookmark(s.title, 0);
    D.heading(s.title);
    for (const b of s.blocks) {
      if (b.t === 'kv') D.kv(b.rows, 9, 52);
      else if (b.t === 'para') D.para(b.text, b.pt || 9);
      else if (b.t === 'table') D.table(b.cols, b.rows.map((r) => ({ cells: r, colors: r.map((x) => COLORS[x] || null) })), { pt: 7.4 });
    }
  }
  return D.build();
}
