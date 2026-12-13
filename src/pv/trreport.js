// Türkiye lisanssız GES (çatı / arazi) proje dosyası şablonu (Dalga 2e-9). Saf mantık, DOM yok.
// trReportModel: STRING + GESDC sonucu + proje künyesi → bölümlenmiş belge modeli (kapak, genel bilgiler, modül / evirici
// tabloları, string hesabı, DC / AC kablo hesabı, koruma, topraklama / YKS notları, tek hat referansı, kontrol listesi, kabuller).
// trReportPdf: modeli PDF'e yazar (src/pdfdoc.js). Kontrol listesi: data/pv/tr-checklist.json — maddeler kendi sözlerimizle,
// dayanaklarda yalnız yönetmelik adı / RG / madde atfı; her madde "kullanıcı doğrulamalı". Resmî form ya da mevzuat yorumu değildir.
import CHECKLIST from '../../data/pv/tr-checklist.json' with { type: 'json' };
import { PdfDoc } from '../pdfdoc.js';
import { cableLabel, INSTALL_LABEL, fmtTR as f } from './dccable.js';
import { EARTHING } from './dcprotect.js';

export const TR_CHECKLIST = CHECKLIST;
export const DISCLAIMER = 'Bu belge VoltCAD ile hazırlanmış bir proje dosyası ŞABLONUDUR: resmî başvuru formu, mevzuat yorumu ya da onaylı hesap değildir. '
  + 'Hesaplar IEC 62548-1:2023, IEC 60364-7-712:2017 ve IEC 61643-32 esaslı ön tasarım denetimidir; madde numaraları, çarpanlar ve kablo verisi lisanslı metinden / üretici verisinden doğrulanmalıdır. '
  + 'Kontrol listesi maddeleri hatırlatmadır ve "kullanıcı doğrulamalı" durumundadır; yürürlükteki mevzuat, EDAŞ bağlantı görüşü ve onay kurumunun kesin proje kapsamı esas alınır. '
  + 'Proje müellifi tüm değerleri doğrulamakla yükümlüdür.';
export const META_FIELDS = [
  ['proje', 'Proje adı'], ['tesis', 'Tesis türü'], ['il', 'İl / ilçe'], ['ada', 'Ada / parsel'], ['adres', 'Adres'], ['sahip', 'Yapı / tesis sahibi'],
  ['abone', 'İlişkili tüketim tesisi (abone / tesisat no.)'], ['gorus', 'Bağlantı görüşü (tarih / sayı)'], ['edas', 'Dağıtım şirketi'],
  ['muellif', 'Proje müellifi'], ['oda', 'Oda sicil / yetki belgesi'], ['tarih', 'Tarih'], ['pafta', 'Tek hat şeması paftası'],
];
export const STATUS = { ok: 'hesapla uygun (doğrulanmalı)', error: 'UYGUN DEĞİL', warning: 'uyarı', unchecked: 'denetlenmedi', manual: 'kullanıcı doğrulamalı', done: 'kullanıcı işaretledi' };

const yesNo = (v) => (v === true ? 'var' : v === false ? 'yok' : 'bilinmiyor');

/** Kontrol listesi maddesinin durumu: hesap denetimleri (kod listesi) + kullanıcı işareti */
export function checklistStatus(item, allChecks = [], userState = {}) {
  const codes = new Set(item.kontrol || []);
  const rel = allChecks.filter((c) => codes.has(c.code));
  let st = 'manual';
  if (rel.length) {
    const bad = rel.filter((c) => c.ok !== true);
    st = bad.some((c) => c.severity === 'error') ? 'error' : bad.some((c) => c.severity === 'warning') ? 'warning' : bad.some((c) => c.severity === 'unchecked') ? 'unchecked' : 'ok';
  }
  if (st === 'manual' && userState?.[item.id]?.done) st = 'done';
  return { status: st, label: STATUS[st], checks: rel.length, note: userState?.[item.id]?.note || '' };
}

/** Dayanak metni: "LÜY (RG …) md. —" — madde bilinmiyorsa "madde no. doğrulanmalı" */
export function refText(ref, data = CHECKLIST) {
  const src = data.sources?.[ref.kaynak];
  const name = src ? `${src.ad} (RG ${src.rg})` : ref.kaynak;
  return `${name}${ref.madde ? ` md. ${ref.madde}` : ''}${ref.not ? ` — ${ref.not}` : ref.madde ? '' : ' — madde no. doğrulanmalı'}`;
}

/**
 * Belge modeli.
 * @param {{res: object, meta?: object, checklist?: object, sldRef?: string, notes?: {earthing?: string, lps?: string}}} input
 *   res: analyzePvElec sonucu (res.strings = STRING denetimi) · checklist: {[madde kimliği]: {done, note}}
 * @returns {{title, meta: [string, string][], sections: {id, title, blocks: object[]}[], checklist: object[], warnings: string[]}}
 */
export function trReportModel(input = {}) {
  const res = input.res;
  if (!res || res.errors?.length || !res.design) throw new Error(`Rapor için hesaplanmış FV tasarımı gerekli${res?.errors?.length ? ': ' + res.errors.join('; ') : ''}`);
  const meta = input.meta || {};
  const d = res.design, m = d.module || {}, v = d.inverter || {}, S = res.strings, L = S.limits, T = S.totals, c = res.cfg, ac = res.ac;
  const allChecks = [...(S.checks || []), ...(res.checks || [])];
  const sections = [];
  const sec = (id, title, ...blocks) => sections.push({ id, title, blocks: blocks.filter(Boolean) });
  const kv = (rows) => ({ t: 'kv', rows: rows.filter((r) => r && r[1] != null && r[1] !== '') });
  const table = (cols, rows) => ({ t: 'table', cols, rows });
  const para = (text, o = {}) => ({ t: 'para', text, ...o });
  const st = (k) => (k.ok === true ? 'uygun' : k.ok === null ? 'denetlenmedi' : k.severity === 'error' ? 'UYGUN DEĞİL' : k.severity === 'warning' ? 'uyarı' : 'bilgi');

  sec('genel', '1. Genel bilgiler', kv([
    ['Tesis türü', meta.tesis || 'çatı uygulaması (lisanssız)'],
    ['Bağlantı', c.ac.connection === 'OG' ? 'OG (dağıtım trafosu üzerinden)' : 'AG'],
    ['DC kurulu güç', `${f(T.Pdc_W / 1000, 2)} kWp (${T.modules} modül, ${T.strings} string)`],
    ['AC kurulu güç', `${f(T.Pac_W / 1000, 2)} kWe (${d.config.nInv} evirici)`],
    ['DC/AC oranı', f(T.ratio, 2)],
    ['Dizi topraklaması', EARTHING[c.earthing]],
    ['Saha sıcaklıkları', `en düşük ${f(d.site.Tmin, 1)} °C, en yüksek ortam ${f(d.site.TambMax, 1)} °C (hücre ${f(L.T.Tmin, 1)} … ${f(L.T.Tmax, 1)} °C, ${L.T.basis})`],
  ]));
  sec('modul', '2. FV modül bilgileri', table([{ t: 'Özellik', w: 50 }, { t: 'Değer', w: 50 }], [
    ['Modül', d.moduleLabel || d.moduleId || '—'],
    ['Pmax (STC)', `${f(m.Pmax_W, 0)} W`], ['Voc / Isc', `${f(m.Voc_V)} V / ${f(m.Isc_A)} A`], ['Vmp / Imp', `${f(m.Vmp_V)} V / ${f(m.Imp_A)} A`],
    ['βVoc / αIsc / γPmp', `${f(m.betaVoc_pct, 3)} / ${f(m.alphaIsc_pct, 3)} / ${f(m.gammaPmp_pct, 3)} %/K`],
    ['En yüksek sistem gerilimi', m.VsysMax_V ? `${f(m.VsysMax_V, 0)} V` : '—'], ['I_MOD_MAX_OCPR', m.ImaxOCPR_A ? `${f(m.ImaxOCPR_A, 0)} A` : '—'],
    ['NOCT / NMOT', m.NOCT_C || m.NMOT_C ? `${f(m.NOCT_C ?? m.NMOT_C, 1)} °C` : '—'],
  ]));
  sec('evirici', '3. Evirici bilgileri', table([{ t: 'Özellik', w: 50 }, { t: 'Değer', w: 50 }], [
    ['Evirici', d.inverterLabel || d.inverterId || '—'], ['Adet', String(d.config.nInv)],
    ['AC anma gücü', `${f((v.Pac_nom_W ?? 0) / 1000, 2)} kW${v.Pac_max_W ? ` (en çok ${f(v.Pac_max_W / 1000, 2)} kW)` : ''}`],
    ['DC en yüksek gerilim', `${f(v.Vdc_max_V, 0)} V`], ['MPPT', `${v.nMppt} adet, ${f(v.Vmppt_min_V, 0)} – ${f(v.Vmppt_max_V, 0)} V`],
    ['MPPT akım sınırları', `${v.Imax_mppt_A != null ? [].concat(v.Imax_mppt_A).join('/') : '—'} A işletme · ${v.Isc_max_mppt_A != null ? [].concat(v.Isc_max_mppt_A).join('/') : '—'} A kısa devre`],
    ['AC', `${v.phases === 1 ? '1 faz' : '3 faz'}${v.Vac_V ? ` ${f(v.Vac_V, 0)} V` : ''}${ac.Iac != null ? `, Ib ${f(ac.Iac, 1)} A` : ''}`],
    ['Verim', v.eta_euro_pct || v.eta_max_pct ? `Avrupa ${f(v.eta_euro_pct, 1)} % / en yüksek ${f(v.eta_max_pct, 1)} %` : '—'],
  ]));
  sec('string', '4. String hesabı',
    para('Voc(T) = Voc,STC·[1 + βVoc/100·(T − 25)]; Voc,maks = Ns·Voc(T_hücre,min) ≤ min(U_DC,maks evirici, U_sistem modül); Ns·Vmp(T_hücre,maks) ≥ U_MPPT,min; ISC MAX = K_I·ISC STC (K_I ≥ 1,25); Np·ISC MAX ≤ I_SC,maks,MPPT (IEC 62548-1:2023 — madde numaraları doğrulanmalı).', { pt: 8.5 }),
    kv([['Ns aralığı', `${L.nMin} … ${L.nMax} (gerilim sınırı ${f(L.vLim, 0)} V → N_maks = ${L.nMaxV})`], ['ISC MAX', `${f(L.kI, 2)} × ${f(m.Isc_A)} = ${f(L.iscMax, 2)} A`],
      ['Düzen', d.config.mppts.map((x, i) => `MPPT ${i + 1}: ${x.ns} × ${x.np}`).join('; ')]]),
    table([{ t: 'Kod', w: 14 }, { t: 'Denetim', w: 70 }, { t: 'Durum', w: 16 }], (S.checks || []).map((k) => [k.code, k.message, st(k)])));
  const dcRows = [];
  for (const g of res.groups) {
    const sc = g.strCable, mc = g.mainCable;
    dcRows.push([`MPPT ${g.mppt + 1} string`, sc?.S ? cableLabel(sc.S) : '—', f(sc?.L, 0), f(sc?.Ireq, 2), sc?.iz ? `${f(sc.iz.IzC, 1)}` : '—', f(sc?.drop?.pct), f((sc?.drop?.P ?? 0) * g.np * d.config.nInv, 0)]);
    if (mc) dcRows.push([`MPPT ${g.mppt + 1} ana DC`, mc.S ? cableLabel(mc.S) : '—', f(mc.L, 0), f(mc.Ireq, 2), mc.iz ? f(mc.iz.IzC, 1) : '—', f(mc.drop?.pct), f((mc.drop?.P ?? 0) * g.layout.boxes * d.config.nInv, 0)]);
  }
  sec('dckablo', '5. DC kablo hesabı',
    para('Iz′ = Iz·kθ·kg ≥ I_gerekli (string: korumasız max(ISC MAX, (Np − 1)·ISC MAX), korumalı max(ISC MAX, In)); ΔU = 2·L·I·R′(θ), R′(θ) = R′20·[1 + 0,00393·(θ − 20)]; kayıp = 2·L·I²·R′(θ) (Imp, STC). Kablo akım taşıma verisi gösterge niteliğindedir (EN 50618 Ek A — doğrulanmalı).', { pt: 8.5 }),
    kv([['Döşeme', `string: ${INSTALL_LABEL[c.string.install]}, ortam ${f(c.string.Tamb, 0)} °C, ${c.string.group} devre; ana DC: ${INSTALL_LABEL[c.main.install]}, ortam ${f(c.main.Tamb, 0)} °C`],
      ['Gerilim düşümü sınırları', `string %${f(c.vd.string)}, ana DC %${f(c.vd.main)}, toplam %${f(c.vd.total)}`]]),
    table([{ t: 'Hat', w: 16 }, { t: 'Kablo', w: 22 }, { t: 'L m', w: 8, align: 'right' }, { t: 'I ger. A', w: 11, align: 'right' }, { t: "Iz' A", w: 10, align: 'right' }, { t: 'ΔU %', w: 9, align: 'right' }, { t: 'Kayıp W', w: 11, align: 'right' }], dcRows),
    kv([['Toplam DC kablo kaybı', `${f(res.totals.loss_W, 0)} W (%${f(res.totals.loss_pct)} · STC)`], ['Kablo metrajı (gidiş + dönüş)', `string ${f(res.totals.strLen_m, 0)} m, ana DC ${f(res.totals.mainLen_m, 0)} m`]]));
  sec('ackablo', '6. AC kablo hesabı', kv([
    ['Evirici çıkış akımı Ib', ac.Iac != null ? `${f(ac.Iac, 1)} A` : '—'], ['Çıkış kesicisi', ac.In != null ? `${f(ac.In, 0)} A` : '—'],
    ['Kablo', `${ac.label}, ${f(ac.L, 0)} m${ac.iz ? `, Iz′ = ${f(ac.iz.IzC, 1)} A` : ''}`], ['Gerilim düşümü', ac.vd != null ? `%${f(ac.vd)}` : '—'],
    ['Ana kesici (toplam)', ac.mainIn != null ? `${f(ac.mainIn, 0)} A (ΣIb ${f(ac.Itot, 1)} A)` : '—'],
  ]));
  const protRows = [];
  for (const g of res.groups) {
    protRows.push([`MPPT ${g.mppt + 1}`, g.fuse.provided ? `gPV ${f(g.fuse.In, 0)} A × ${g.fuse.poles} kutup (Un ≥ ${f(g.fuse.UnReq, 0)} V)` : g.fuse.required === false ? 'gerekmez' : g.fuse.required == null ? 'belirlenemedi' : 'GEREKLİ — yok',
      g.combinerUsed ? `${g.layout.boxes} kutu, ${g.layout.inputs.join('/')} giriş` : 'yok', `Ue ≥ ${f(g.sw.UeReq, 0)} V, Ie ≥ ${f(g.sw.IeReq, 1)} A`, `Tip ${c.spd.dc?.type || g.spd.req.type}${g.spd.needNear ? ' + modül tarafı' : ''}`]);
  }
  sec('koruma', '7. Koruma ve aşırı gerilim',
    table([{ t: 'Grup', w: 10 }, { t: 'String koruması', w: 30 }, { t: 'Birleştirici', w: 18 }, { t: 'DC yük ayırıcı', w: 22 }, { t: 'DC SPD', w: 20 }], protRows),
    table([{ t: 'Kod', w: 16 }, { t: 'Denetim', w: 68 }, { t: 'Durum', w: 16 }], res.checks.filter((k) => /^PVE\.(FUSE|SUB|SW|SPD|AC\.SPD|BOX)/.test(k.code)).map((k) => [k.code, k.message, st(k)])));
  sec('topraklama', '8. Topraklama ve yıldırımdan korunma notları',
    kv([['Dış YKS', `${yesNo(res.sit?.lps)} (${res.sit?.source || '—'})`], ['Ayırma mesafesi', res.sit?.s != null ? `s = ${f(res.sit.s)} m${res.sit.dist != null ? `, mevcut ${f(res.sit.dist)} m → ${res.sit.sepOk ? 'sağlanıyor' : 'sağlanmıyor'}` : ''}` : 'hesaplanmadı (YILDIRIM komutu)']]),
    para(input.notes?.earthing || 'Modül çerçeveleri ve taşıyıcı konstrüksiyon eşpotansiyel bağlantıya alınır; iletken kesitleri ve topraklama direnci Topraklamalar Yönetmeliği ve proje topraklama hesabına göre verilir (kullanıcı doğrulamalı).'),
    input.notes?.lps ? para(input.notes.lps) : null);
  sec('sld', '9. Tek hat şeması', para(`Tek hat şeması: ${meta.pafta || input.sldRef || 'GESSLD komutuyla üretilen çizim (pafta numarasını girin)'}. Şemadaki kablo kesitleri ve koruma değerleri bu raporun 5–7. bölümleriyle aynı hesaptan alınmıştır.`));
  const checklist = (TR_CHECKLIST.items || []).map((it) => ({ ...it, ...checklistStatus(it, allChecks, input.checklist || {}), refs: (it.dayanak || []).map((r) => refText(r)) }));
  sec('kontrol', '10. Kontrol listesi',
    para(TR_CHECKLIST.notice, { pt: 7.8 }),
    table([{ t: 'No', w: 6 }, { t: 'Madde', w: 44 }, { t: 'Dayanak', w: 34 }, { t: 'Durum', w: 16 }], checklist.map((it) => [it.id, it.metin + (it.note ? ` — not: ${it.note}` : ''), it.refs.join('; '), it.label])));
  sec('kabul', '11. Kabuller ve sorumluluk', ...(res.notes || []).map((n) => para('Kabul: ' + n, { pt: 8.5 })), ...(S.notes || []).map((n) => para('Kabul: ' + n, { pt: 8.5 })), para(DISCLAIMER, { pt: 8.5 }));
  const metaRows = META_FIELDS.map(([k, l]) => [l, meta[k] || '—']);
  const warnings = [];
  if (!res.ok) warnings.push('Hesapta UYGUN OLMAYAN denetimler var');
  if (checklist.some((x) => x.status === 'error')) warnings.push('Kontrol listesinde uygun olmayan madde var');
  return { title: `${meta.proje || d.name || 'GES'} — Lisanssız GES proje dosyası`, meta: metaRows, sections, checklist, warnings };
}

const COLORS = { 'UYGUN DEĞİL': '0.78 0.1 0.1', uyarı: '0.55 0.4 0.05', denetlenmedi: '0.4 0.35 0.6', uygun: '0.05 0.5 0.2' };
/** Modeli PDF'e yazar → Promise<Uint8Array> */
export async function trReportPdf(model, { author = '', date = '' } = {}) {
  const D = new PdfDoc({ header: model.title, footer: `${author ? author + ' · ' : ''}${date} · VoltCAD — şablon, kullanıcı doğrulamalı`, title: model.title });
  D.space(30);
  D.para('LİSANSSIZ GÜNEŞ ENERJİSİ', 19, { bold: true, gap: 2 });
  D.para('ELEKTRİK ÜRETİM TESİSİ PROJE DOSYASI', 16, { bold: true, gap: 8 });
  D.kv(model.meta, 10, 62);
  D.space(6);
  for (const w of model.warnings) D.para('Uyarı: ' + w, 9.5, { color: COLORS['UYGUN DEĞİL'] });
  D.para(DISCLAIMER, 8.5, { color: '0.3 0.3 0.35' });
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
