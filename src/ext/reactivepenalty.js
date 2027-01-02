// Reaktif enerji ceza hesaplayıcısı (Ü8A): REAKTIFCEZA / REACTIVEPENALTY. Fatura dönemlerini (aktif, endüktif, kapasitif enerji ve
// birim fiyat) alır; oran, sınır aşımı, tahmini reaktif bedel ve kompanzasyon önerisini gösterir; kompanzasyon hesabını (Hesap
// sekmesi) önerilen değerlerle açar, PDF yönetici raporu / CSV yazar. REAKTIFCEZAPDF projede kayıtlı veriden PDF yazar.
// Saf mantık: src/reactivepenalty.js · Belge: docs/features/reactivepenalty.md
// Fatura verisi ve tablo projeye yazılır (project.ext.reactive): REAKTIFCEZA inceleme modunda yasaktır. Hiçbir veri cihazdan çıkmaz.
import { registerCommand, registerAction, registerMenuItem, registerCalc, registerPackPart, getHost, extData } from '../ext-api.js';
import {
  analyzeReactive, reactiveVerdict, buildReactivePdf, reactiveCsv, PARTIAL_COST, normalizeTable, parseTable, tableText, normalizeInvoice, parseInvoiceText,
  limitsOf, DEFAULT_TABLE, SIZING_DEFAULTS, BILLING, BILLING_LABEL, ADVICE_TEXT,
} from '../reactivepenalty.js';
import { openCompensation } from '../ui/calc-panel.js';
import { t, tOut, fmtNum, numLocale } from '../i18n.js';
import { todayIso } from '../i18nout.js';
import { kararMetni } from '../karar.js';

const KEY = 'reactive';
const H = () => getHost();
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const baseName = () => String(H()?.app?.fileName || 'proje').replace(/\.[^.]+$/, '') || 'proje';

/** Proje verisi: {rows, table, group, sizing, meta} (yazılabilir; yalnız REAKTIFCEZA penceresi kullanır) */
export function reactiveStore() {
  const st = extData(KEY, {});
  if (!Array.isArray(st.rows)) st.rows = [];
  st.table = normalizeTable(st.table || DEFAULT_TABLE);
  if (!st.group) st.group = st.table.groups[0]?.key || '';
  st.sizing = { ...SIZING_DEFAULTS, ...(st.sizing || {}) };
  st.meta = st.meta && typeof st.meta === 'object' ? st.meta : {};
  return st;
}
/** Salt okunur: projede kayıtlı veri (yoksa null; proje verisine yazmaz) */
export function storedReactive(host = H()) {
  const o = host?.project?.()?.ext?.[KEY];
  return o && typeof o === 'object' && Array.isArray(o.rows) && o.rows.length ? o : null;
}
const persist = () => { try { H()?.saveProject?.(); } catch { /* yok say */ } };
function metaOf(st) {
  const m = st?.meta && typeof st.meta === 'object' ? st.meta : {};
  const P = H()?.project?.()?.meta || {};
  return { project: m.project || P.project || baseName(), site: m.site || P.location || '', author: m.author || P.author || '', date: todayIso(), currency: m.currency || 'TL' };
}
/** Saklanan veriden analiz (salt okunur) */
export function analyzeStored(o = storedReactive()) {
  if (!o) return null;
  return analyzeReactive({ rows: o.rows, table: o.table, group: o.group, sizing: o.sizing });
}

/**
 * PDF yazar. A verilmezse (REAKTIFCEZAPDF) analiz her seferinde AÇIK projenin kayıtlı verisinden yapılır: oturumda analiz
 * saklanmaz, yoksa proje değişince önceki müşterinin fatura verisi yeni projenin raporuna geçer (KVKK).
 */
async function exportPdf(A = null, meta = null) {
  if (!A) { const o = storedReactive(); if (o) { A = analyzeStored(o); meta = metaOf(o); } }
  if (!A) { msg(t('Önce reaktif ceza analizini çalıştırın (REAKTIFCEZA)'), true); return; }
  const bytes = await buildReactivePdf(A, meta || {});
  await H().saveBlob(`${baseName()}_reaktif_ceza.pdf`, bytes, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
}
async function exportCsv(A) {
  await H().saveBlob(`${baseName()}_reaktif_ceza.csv`, reactiveCsv(A), 'text/csv;charset=utf-8', [{ name: 'CSV', extensions: ['csv'] }]);
}
function pickText(accept) {
  if (typeof document === 'undefined') return Promise.resolve(null);
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? await f.text() : null); };
    i.click();
  });
}

/** Ana pencere */
function openDialog() {
  const h0 = H();
  if (!h0?.openDlg) return null;
  const { h } = h0;
  const st = reactiveStore();
  const nf = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : fmtNum(+v, d, { group: true }));
  const money = (v) => (v == null ? '—' : `${(+v).toLocaleString(numLocale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${st.meta.currency || 'TL'}`);
  return h0.openDlg((f, resolve, close) => {
    let ready = false;
    let last = null; // bu penceredeki son analiz (düğmelere açıkça verilir)
    const res = h('div', { class: 'result', style: 'margin-top:8px' });
    const grid = h('div');
    const tableBox = h('div');
    const numIn = (obj, k, a = {}, once = null) => h('input', { type: 'number', step: 'any', value: obj[k] == null ? '' : String(obj[k]), style: 'width:100%', ...a, oninput: (e) => { obj[k] = e.target.value === '' ? null : +e.target.value; once?.(); upd(); } });
    // "doğruladım" onayı görünen sınır, bedellendirme ve fiyatlar içindir: biri değişince düşer (aynı kayıtta, geri al ikisini birlikte getirir)
    const durum = h('div'), ver = h('input', { type: 'checkbox', onchange: (e) => { st.table.verified = e.target.checked; onay(); upd(); } });
    const onay = () => {
      const tb = st.table;
      ver.checked = tb.verified;
      durum.replaceChildren(h('div', { class: tb.verified ? 'ok' : 'bad', style: 'margin:4px 0' }, tb.verified ? t('Tablo doğrulandı olarak işaretli: {name}', { name: t(tb.name) }) : t('DOĞRULANMALI: {name} — sınırları, bedellendirme kuralını ve birim fiyatı yürürlükteki EPDK düzenlemesi, tarife tablosu ve faturanızla karşılaştırın.', { name: t(tb.name) })));
    };
    const onayDus = () => { if (st.table.verified) { st.table.verified = false; onay(); } };
    const grup = (tb) => tb.groups.find((x) => x.key === st.group) || tb.groups[0], grupDeger = (tb, g = grup(tb)) => JSON.stringify([limitsOf(tb, g), g.priceInd, g.priceCap]);
    // ---- tablo (sınırlar, bedellendirme, fiyat) ----
    const renderTable = () => {
      const tb = st.table;
      const g = grup(tb);
      const grpSel = h('select', { onchange: (e) => { const once = grupDeger(tb); st.group = e.target.value; if (grupDeger(tb) !== once) onayDus(); renderTable(); upd(); } }, ...tb.groups.map((x) => h('option', { value: x.key, selected: x.key === st.group }, t(x.label))));
      const bill = h('select', { onchange: (e) => { tb.billing = e.target.value; onayDus(); upd(); } }, ...BILLING.map((b) => h('option', { value: b, selected: tb.billing === b }, t(BILLING_LABEL[b]))));
      onay();
      tableBox.replaceChildren(durum,
        h('div', { class: 'prop-grid' },
          h('label', {}, t('Abone grubu')), grpSel,
          h('label', {}, t('Sınır endüktif / kapasitif [%]')), h('div', { class: 'row' }, numIn(limitsOf(tb, g), 'ind', { step: '0.5' }, onayDus), numIn(limitsOf(tb, g), 'cap', { step: '0.5' }, onayDus)),
          h('label', {}, t('Bedellendirme')), bill,
          h('label', { title: t('Faturadaki reaktif enerji birim fiyatı (fatura satırında ayrıca girilirse o kullanılır)') }, t('Birim fiyat endüktif / kapasitif [{cur}/kvarh]', { cur: st.meta.currency || 'TL' })),
          h('div', { class: 'row' }, numIn(g, 'priceInd', { placeholder: t('faturadan') }, onayDus), numIn(g, 'priceCap', { placeholder: t('faturadan') }, onayDus))),
        h('label', { class: 'chk' }, ver, t('Sınırları ve fiyatları yürürlükteki düzenleme ve faturayla doğruladım')),
        h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
          h('button', { class: 'btn small', type: 'button', onclick: async () => { const s = await pickText('.json,application/json'); if (!s) return; try { st.table = parseTable(s); st.group = st.table.groups[0]?.key || ''; renderTable(); upd(); msg(t('Tablo yüklendi: {name}', { name: st.table.name })); } catch (err) { msg(t('Tablo okunamadı: {msg}', { msg: err.message }), true); } } }, t('Tablo yükle (JSON)…')),
          h('button', { class: 'btn small', type: 'button', onclick: () => H().saveBlob('reaktif_tablo.json', tableText(st.table), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('Tabloyu kaydet…')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { st.table = normalizeTable(DEFAULT_TABLE); st.group = st.table.groups[0].key; renderTable(); upd(); } }, t('Varsayılana dön'))));
    };
    // ---- fatura dönemleri ----
    const COLS = [['period', t('Dönem'), 'text'], ['Wa', t('Aktif kWh')], ['Wri', t('Endüktif kvarh')], ['Wrc', t('Kapasitif kvarh')], ['priceInd', t('End. fiyat')], ['priceCap', t('Kap. fiyat')], ['hours', t('Saat')], ['peakKw', t('Demant kW')]];
    const renderGrid = () => {
      const head = h('tr', {}, ...COLS.map(([, l]) => h('th', {}, l)), h('th', {}, ''));
      const body = st.rows.map((r, i) => h('tr', {},
        ...COLS.map(([k, , ty]) => h('td', {}, ty === 'text'
          ? h('input', { value: r[k] || '', style: 'width:7em', oninput: (e) => { r[k] = e.target.value; upd(); } })
          : h('input', { type: 'number', step: 'any', min: '0', value: r[k] == null ? '' : String(r[k]), style: 'width:6.5em', oninput: (e) => { r[k] = e.target.value === '' ? null : +e.target.value; upd(); } }))),
        h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Satırı sil'), onclick: () => { st.rows.splice(i, 1); renderGrid(); upd(); } }, '×'))));
      grid.replaceChildren(h('div', { style: 'max-height:28vh;overflow:auto' }, h('table', { class: 'count-table' }, h('thead', {}, head), h('tbody', {}, ...body))),
        h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
          h('button', { class: 'btn small', type: 'button', onclick: () => { st.rows.push(normalizeInvoice({ period: t('Dönem {n}', { n: st.rows.length + 1 }) }, st.rows.length)); renderGrid(); upd(); } }, t('Dönem ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: openPaste }, t('Tablodan yapıştır…')),
          st.rows.length ? h('button', { class: 'btn small', type: 'button', onclick: () => { st.rows.length = 0; renderGrid(); upd(); } }, t('Tümünü sil')) : null));
    };
    // uygulamada tek pencere vardır (openDlg yenisini açınca eskisi kapanır): yapıştırma alanı aynı pencerede açılır
    const pasteBox = h('div');
    const closePaste = () => pasteBox.replaceChildren();
    const openPaste = () => {
      const ta = h('textarea', { rows: 8, style: 'width:100%;font-family:ui-monospace,monospace', placeholder: t('Dönem;Aktif kWh;Endüktif kvarh;Kapasitif kvarh[;End. fiyat;Kap. fiyat;Saat;Demant kW]') });
      const go = (replace) => {
        const p = parseInvoiceText(ta.value);
        const kayik = p.bad.length ? t('Alınmayan satır: {list}. Sütun sayısı fazla ya da fiyat, saat, demant değeri okunamıyor; ondalık virgüllü değeri tırnak içine alın ya da noktalı virgülle ayırın.', { list: p.bad.join(', ') }) : '';
        if (!p.rows.length) { msg(kayik || t('Okunabilir satır yok'), true); return; }
        if (replace) st.rows.length = 0;
        st.rows.push(...p.rows);
        closePaste(); renderGrid(); upd();
        msg(t('{n} dönem eklendi{s}', { n: p.rows.length, s: p.skipped ? t(' ({k} satır atlandı)', { k: p.skipped }) : '' }));
        if (kayik) msg(kayik, true);
        if (p.ambiguous) msg(t('{n} değerde ayırıcı iki anlamlı: nokta binlik ("1.234" = 1234), virgül ondalık ("845,250" = 845,25) okundu. Tabloyu kontrol edin.', { n: p.ambiguous }), true);
      };
      pasteBox.replaceChildren(h('h3', {}, t('Fatura tablosunu yapıştır')),
        h('p', { class: 'muted' }, t('Excel\'den kopyalanan aralık, CSV ya da noktalı virgüllü metin. İlk sütun dönem adı; başlık satırı atlanır. Tek virgül ondalık okunur; tek nokta enerji sütunlarında binlik, fiyat sütunlarında ondalık okunur.')),
        ta,
        h('div', { class: 'row', style: 'gap:6px;margin-top:4px' },
          h('button', { class: 'btn small', type: 'button', onclick: closePaste }, t('İptal')),
          h('button', { class: 'btn small', type: 'button', onclick: () => go(false) }, t('Ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => go(true) }, t('Yerine koy'))));
      ta.focus();
    };
    // ---- öneri parametreleri ----
    const S = st.sizing;
    const pat = h('select', { onchange: (e) => { S.pattern = e.target.value; upd(); } }, ...[['1:1', '1:1:1:…'], ['1:2:2', '1:2:2:…'], ['1:2:4', '1:2:4:4:…']].map(([v, l]) => h('option', { value: v, selected: S.pattern === v }, l)));
    const sizing = h('details', {}, h('summary', {}, t('Kompanzasyon önerisi ayarları')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('Hedef cos φ')), numIn(S, 'targetCos', { step: '0.005' }),
        h('label', { title: t('Fatura satırında saat yoksa kullanılır; ortalama güç = aktif enerji / saat') }, t('Dönem çalışma saati')), numIn(S, 'hoursPerPeriod', { step: '1' }),
        h('label', { title: t('Demant girilmemişse ortalama güç bu katsayıyla büyütülür (yük değişkenliği)') }, t('Ortalama güç payı (×)')), numIn(S, 'margin', { step: '0.05' }),
        h('label', {}, t('Kademe sayısı / deseni')), h('div', { class: 'row' }, numIn(S, 'steps', { step: '1', min: '1' }), pat),
        h('label', {}, t('Birim adım yuvarlama [kvar]')), numIn(S, 'round', { step: '0.5' }),
        h('label', {}, t('Yatırım birim maliyeti [{cur}/kvar] (geri ödeme için)', { cur: st.meta.currency || 'TL' })), numIn(S, 'costPerKvar', { step: '10' })));
    // ---- sonuç ----
    function upd() {
      const A = analyzeReactive({ rows: st.rows, table: st.table, group: st.group, sizing: st.sizing });
      last = A;
      const T = A.totals, girdi = A.girdi(t), verdict = reactiveVerdict(A), okc = (r, lim) => (r == null ? '' : r <= lim ? 'ok' : 'bad');
      const out = girdi.map((m) => h('div', { style: 'color:var(--unchecked)' }, `${kararMetni(null)}: ${m}`));
      if (T.n) {
        out.push(h('div', {}, h('b', {}, verdict === 'over' ? t('{n} dönemde sınır aşıldı — tahmini reaktif bedel {sum} (yıllık ≈ {annual})', { n: T.exAny, sum: money(T.penalty), annual: money(T.annual) }) : verdict === 'ok' ? t('Sınır aşılmadı') : T.missingReadings ? t('Reaktif sınır kontrol edilemedi: {n} dönemde sayaç okuması eksik.', { n: T.missingReadings }) : kararMetni(null))));
        if (verdict === 'over' && !T.penaltyComplete) out.push(h('div', { class: 'bad' }, t(PARTIAL_COST)));
        if (T.missingPricePeriods) out.push(h('div', { class: 'bad' }, t('{n} dönemde birim fiyat yok: tutar eksik', { n: T.missingPricePeriods })));
        out.push(h('div', {}, t('Ortalama oran: endüktif '), h('span', { class: okc(T.ri, A.limits.ind) }, T.ri == null ? '—' : `%${nf(T.ri)}`), ' · ' + t('kapasitif') + ' ', h('span', { class: okc(T.rc, A.limits.cap) }, T.rc == null ? '—' : `%${nf(T.rc)}`)));
        out.push(h('table', { class: 'count-table' }, h('thead', {}, h('tr', {}, ...[t('Dönem'), t('End. %'), t('Kap. %'), t('Bedellenen kvarh'), t('Bedel')].map((x) => h('th', {}, x)))),
          h('tbody', {}, ...A.periods.map((p) => h('tr', {}, h('td', {}, p.period),
            h('td', { class: 'n ' + (p.exInd ? 'bad' : p.ri == null ? '' : 'ok') }, p.valid ? nf(p.ri) : '—'), h('td', { class: 'n ' + (p.exCap ? 'bad' : p.rc == null ? '' : 'ok') }, p.valid ? nf(p.rc) : '—'),
            h('td', { class: 'n' }, nf(p.billInd + p.billCap, 0)), h('td', { class: 'n' }, p.valid ? (p.cost == null || (p.missingReading && !p.cost) ? '?' : money(p.cost)) : '—'))))));
      }
      out.push(h('ul', { style: 'margin:4px 0 4px 18px;padding:0' }, ...A.advice.map((k) => h('li', {}, t(ADVICE_TEXT[k])))));
      if (A.ind) {
        const I = A.ind;
        out.push(h('div', {}, t('Önerilen kompanzasyon: Qc ≈ {q} kvar ({period}; P = {p} kW{src}, cos φ {c1} → {c2})', { q: nf(I.Qc, 1), period: I.period, p: nf(I.P, 1), src: I.fromPeak ? t(', demant') : t(', ortalama × pay'), c1: nf(I.c1, 3), c2: nf(I.c2, 3) })),
          h('div', {}, t('Kademe planı: {steps} = {total} kvar', { steps: I.plan.steps.map((q) => nf(q, 1)).join(' + '), total: nf(I.plan.total, 1) })),
          I.invest != null ? h('div', {}, t('Tahmini yatırım {inv}; geri ödeme ≈ {m} ay', { inv: money(I.invest), m: I.paybackMonths != null ? nf(I.paybackMonths, 1) : '—' })) : null);
      }
      if (A.cap) out.push(h('div', { class: 'bad' }, t('Kapasitif aşım ({list}): düşük yükte ortalama ≈ {q} kvar fazla kapasitif güç', { list: A.cap.periods.join(', '), q: nf(A.cap.QLavg, 1) })));
      res.replaceChildren(...out.filter(Boolean));
      if (ready) persist(); // açılışta projeyi değiştirilmiş saymaz
    }
    renderTable(); renderGrid(); upd();
    ready = true;
    const metaGrid = h('div', { class: 'prop-grid' },
      h('label', {}, t('Tesis / proje')), h('input', { value: st.meta.project || '', placeholder: metaOf(st).project, oninput: (e) => { st.meta.project = e.target.value; persist(); } }),
      h('label', {}, t('Para birimi')), h('input', { value: st.meta.currency || 'TL', style: 'width:6em', oninput: (e) => { st.meta.currency = e.target.value.slice(0, 8) || 'TL'; const g = grup(st.table); if (g.priceInd != null || g.priceCap != null) onayDus(); upd(); } }));
    f.append(h('h2', {}, t('Reaktif enerji ceza hesabı (REAKTIFCEZA)')),
      h('p', { class: 'muted' }, t('Faturalardaki aktif, endüktif ve kapasitif enerjiden reaktif oranları, sınır aşımını ve tahmini reaktif bedeli hesaplar; kompanzasyon önerir. Veriler projeye kaydedilir, cihazdan çıkmaz.')),
      metaGrid, tableBox,
      h('h3', {}, t('Fatura dönemleri')), grid, pasteBox,
      sizing, res,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', title: t('Hesap sekmesindeki kompanzasyon hesabını önerilen değerlerle açar (rezonans ve reaktörlü kademe kontrolü)'), onclick: () => { if (!last?.ind) { msg(t('Önerilecek kompanzasyon yok'), true); return; } openCompensation(last.ind.link); resolve(null); close(); } }, t('Kompanzasyon hesabında aç')),
        h('button', { class: 'btn', type: 'button', onclick: () => exportCsv(last).catch((err) => msg(err.message, true)) }, 'CSV'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => exportPdf(last, metaOf(st)).catch((err) => msg(t('Rapor yazılamadı: {msg}', { msg: err.message }), true)) }, t('PDF rapor'))));
  });
}

registerCommand(['REACTIVEPENALTY', 'REAKTIFCEZA', 'REAKTİFCEZA', 'REAKTIFBEDEL', 'REAKTİFBEDEL'], 'reactivepenalty');
registerAction('reactivepenalty', () => { openDialog(); });
registerCommand(['REACTIVEPENALTYPDF', 'REAKTIFCEZAPDF', 'REAKTİFCEZAPDF'], 'reactivepenaltypdf');
registerAction('reactivepenaltypdf', () => { exportPdf().catch((err) => msg(t('Rapor yazılamadı: {msg}', { msg: err.message }), true)); });
registerMenuItem({ label: t('Reaktif enerji ceza hesabı (fatura → bedel, kompanzasyon önerisi)…'), kbd: 'REAKTIFCEZA', run: () => getHost()?.editor.run('reactivepenalty') });
registerCalc({
  key: 'reactivepenalty', label: t('Reaktif ceza (fatura verisiyle)'),
  render: () => { const { h } = H(); return h('div', { style: 'margin-top:8px' }, h('p', { class: 'note' }, t('Fatura dönemlerinden reaktif oran, sınır aşımı, tahmini bedel ve kompanzasyon önerisi.')), h('button', { class: 'btn', type: 'button', onclick: () => H().editor.run('reactivepenalty') }, t('Reaktif ceza hesabını aç…'))); },
});
// Proje dosyası (PROJEPAKET) bölümü: projede fatura verisi varsa yönetici raporu. Fatura ve tutar içerir: her pakette yeniden seçilir
registerPackPart({
  key: 'reactive', label: t('Reaktif enerji ceza analizi, FATURA VERİSİ ve TUTARLARLA (PDF)'), section: 'calc', order: 40, defaultOn: false, money: true,
  available: (ctx) => (storedReactive(ctx.host) ? true : t('fatura verisi yok (REAKTIFCEZA)')),
  build: async (ctx) => {
    const o = storedReactive(ctx.host);
    const A = analyzeStored(o);
    const P = ctx.meta || {};
    const bytes = await buildReactivePdf(A, { project: o.meta?.project || P.project, site: P.location, author: P.author, date: P.date, currency: o.meta?.currency || 'TL' });
    return [{ name: 'reaktif_ceza_analizi.pdf', data: bytes, mime: 'application/pdf', title: tOut('Reaktif enerji ceza analizi'), priced: true }];
  },
});

export { openDialog as _openDialog, exportPdf as _exportPdf };
