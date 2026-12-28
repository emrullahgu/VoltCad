// Hak ediş — formüllü XLSX çalışma kitabı (sözleşme, hak ediş dönemleri, ataşman, fiyat farkı, icmal, dönemler, metraj farkı)
// — saf mantık, DOM yok. Yazıcı: xlsxf.js (formül + değer önbelleği birlikte). Belge: docs/features/progress.md
//
// Formül zinciri (n. dönem, satır i):
//   Hak ediş n : G (önceki kümülatif) = 'Hak ediş n−1'!I  (ilk dönemde 0) · H (bu dönem) = I − G
//                J (önceki tutar) = 'Hak ediş n−1'!K (ilk dönemde ROUND(G·F;2)) · K = ROUND(I·F;2) · L = K − J · M = I / E · toplamlar SUM
//                Onaylı iş eski fiyatında bırakılmışsa K = J + ROUND(H·F;2).
//                Onaylı dönemde (anlık görüntü) değer formülle tutmuyorsa (fiyat / oran sonradan değişti) hücreye değer yazılır.
//   Fiyat farkı n: oran = a·In/I0 · Pn = ROUND(SUM(oran);6) · F = ROUND(A_n·B·(Pn−1);2), A_n = 'Hak ediş n'!L(toplam)
//   İcmal n    : A kümülatif/önceki = 'Hak ediş n'!K/J(toplam) · bu dönem = kümülatif − önceki (A satırı) ya da
//                kümülatif = önceki + bu dönem (diğer satırlar) · KDV = ROUND(T·v/100;2) · kesinti = ROUND(taban·r/100;2)
//                Ödenecek = Tahakkuk − Kesintiler toplamı
//   Metraj farkı: Δ = yeni − eski · tutar = ROUND(miktar·fiyat;2) · artış % = ΣΔT / ΣT_eski
// Her formül hücresine JS'te hesaplanmış değer önbellek olarak yazılır; checkFormulas() ikisinin tutarlılığını denetler.
import { ST, sheetRef, A1, writeXlsxF, dateCell } from './xlsxf.js';
import { round } from '../boqcost.js';
import { unitLabelOut } from '../prices.js';
import { contractTotal } from './contract.js';
import { evalQtyExpr, qtyExprSyntax } from './periods.js';
import { DED_BASES } from './icmal.js';
import { PROGRESS_NOTES, redoLabel, gapNote } from './model.js';
import { DIFF_STATUS } from './revdiff.js';
import { tOut, tcOut, fmtNumOut } from '../i18n.js';
import { toOut, srcOut, dateOut, itemOut, todayIso } from '../i18nout.js';

const money = (v) => ({ v: +v || 0, s: ST.money });
const price = (v) => ({ v: +v || 0, s: ST.price });
const wrap = (v) => ({ v, s: ST.wrap });
const qty = (v) => ({ v: +v || 0, s: ST.qty });
const F = (f, v, s = ST.money) => ({ f, v, s });
const head = (t) => ({ v: t, s: ST.head });
const title = (t) => ({ v: t, s: ST.title });
const note = (t) => ({ v: t, s: ST.note });
const bold = (t) => ({ v: t, s: ST.bold });
const pSheet = (p) => tOut('Hak ediş {no}', { no: p.no });
/** Formül, ancak değeri formülün üreteceği değere eşitse (onaylı dönemin anlık görüntüsü güncel fiyat/oranla tutmayabilir) */
const Fx = (f, v, expect, s = ST.money, tol = 0.005) => (Math.abs((+v || 0) - (+expect || 0)) <= tol ? F(f, v, s) : { v: +v || 0, s });

/** Ataşman ifadesi Excel formülüne çevrilebiliyorsa formül (yalnız sayı ve + − × ÷ parantez) */
function exprFormula(expr) {
  const s = qtyExprSyntax(expr);
  return /^[\d.+\-*/() ]+$/.test(s) && /\d/.test(s) ? s.replace(/\s+/g, '') : null;
}

/**
 * Çalışma kitabı sayfaları.
 * @param {object} st normalizeProgress()
 * @param {object} res computeAll()
 * @param {{upTo?: number, diff?: {d, label}, meta?: object}} o upTo: son dönem indeksi (varsayılan seçili/son); diff: quantityDiff (keepSame: true) sonucu
 * @returns {{name, rows, widths, freeze, landscape}[]}
 */
export function progressSheets(st, res, o = {}) {
  const C = st.contract, cur = C.currency, items = C.items;
  const upTo = Math.min(o.upTo ?? res.q.length - 1, res.q.length - 1);
  const sheets = [];
  const hdr = (t) => [title(t)];
  const meta = st.meta || {};
  const metaRows = [
    ...(meta.project ? [[tOut('İş / proje'), meta.project]] : []), ...(meta.contractNo ? [[tOut('Sözleşme no'), meta.contractNo]] : []),
    ...(meta.employer ? [[tOut('İşveren'), meta.employer]] : []), ...(meta.contractor ? [[tOut('Yüklenici'), meta.contractor]] : []),
  ];

  // ---- Sözleşme
  {
    const rows = [hdr(tOut('Sözleşme keşfi{name}', { name: C.name ? ` — ${C.name}` : '' })), ...metaRows,
      [tOut('Dondurulma'), dateOut(C.frozenAt) || '—', tOut('Para birimi'), cur], [],
      [tOut('Sıra'), tOut('Poz No'), tOut('Tanım'), tOut('Birim'), tOut('Miktar'), tOut('Birim fiyat ({cur})', { cur }), tOut('Tutar ({cur})', { cur }), tOut('Kaynak')].map(head)];
    const r0 = rows.length;
    items.forEach((it, k) => {
      const r = r0 + k;
      rows.push([it.no, it.poz, wrap(it.desc), unitLabelOut(it.unit), qty(it.qty), price(it.price), F(`ROUND(${A1(r, 4)}*${A1(r, 5)},2)`, round(it.qty * it.price, 2)), it.src === 'manual' ? tOut('elle') : tOut('keşif')]);
    });
    const rt = rows.length;
    rows.push(['', '', bold(tOut('Sözleşme bedeli')), '', '', '', items.length ? F(`SUM(${A1(r0, 6)}:${A1(rt - 1, 6)})`, contractTotal(C), ST.totalMoney) : { v: 0, s: ST.totalMoney }]);
    sheets.push({ name: tOut('Sözleşme'), rows, widths: [6, 14, 48, 8, 12, 14, 16, 8], freeze: r0, landscape: true, _total: { r: rt, c: 6 } });
  }

  // ---- dönemler
  let prevSheet = null, firstRow = 0;
  const periodRefs = [];
  for (let n = 0; n <= upTo; n++) {
    const P = res.q[n], p = P.p, name = pSheet(p), cur = P.contract.currency;
    const rows = [hdr(tOut('{no} No\'lu hak ediş — yeşil defter / metraj icmali', { no: p.no })), ...metaRows,
      [tOut('Dönem'), `${p.start ? dateOut(p.start) + ' – ' : ''}${dateOut(p.date)}`, tOut('Durum'), p.locked ? tOut('onaylı (kilitli){frozen}', { frozen: P.frozen ? tOut(' — onay anındaki değerler') : '' }) : tOut('taslak')], [],
      [tOut('Sıra'), tOut('Poz No'), tOut('Tanım'), tOut('Birim'), tOut('Sözleşme miktarı'), tOut('Birim fiyat ({cur})', { cur }), tOut('Önceki kümülatif miktar'), tOut('Bu dönem miktar'), tOut('Kümülatif miktar'),
        tOut('Önceki tutar ({cur})', { cur }), tOut('Kümülatif tutar ({cur})', { cur }), tOut('Bu dönem tutar ({cur})', { cur }), tOut('Gerçekleşme %')].map(head)];
    const r0 = rows.length;
    items.forEach((it, k) => {
      const r = r0 + k, x = P.items.get(it.id), xp = n > 0 ? res.q[n - 1].items.get(it.id) : null;
      const G = prevSheet ? Fx(`${sheetRef(prevSheet)}${A1(firstRow + k, 8)}`, x.prev, xp?.cum ?? 0, ST.qty, 1e-9) : qty(x.prev);
      const v = x.it, noPrice = v.price == null; // onaylı dönemde onay anındaki miktar / birim fiyat (bilinmiyorsa —)
      const J = prevSheet ? Fx(`${sheetRef(prevSheet)}${A1(firstRow + k, 10)}`, x.amtPrev, xp?.amtCum ?? 0) : noPrice ? money(x.amtPrev) : Fx(`ROUND(${A1(r, 6)}*${A1(r, 5)},2)`, x.amtPrev, round(x.prev * v.price, 2));
      rows.push([it.no, v.poz, wrap(v.desc), unitLabelOut(v.unit), v.qty == null ? '—' : qty(v.qty), noPrice ? '—' : price(v.price), G,
        F(`${A1(r, 8)}-${A1(r, 6)}`, x.now, ST.qty), qty(x.cum),
        J, noPrice ? money(x.amtCum) : Math.abs(round(x.cum * v.price, 2) - x.amtCum) > 0.005 ? Fx(`${A1(r, 9)}+ROUND(${A1(r, 7)}*${A1(r, 5)},2)`, x.amtCum, round(x.amtPrev + round(x.now * v.price, 2), 2)) : Fx(`ROUND(${A1(r, 8)}*${A1(r, 5)},2)`, x.amtCum, round(x.cum * v.price, 2)), F(`${A1(r, 10)}-${A1(r, 9)}`, x.amtNow),
        v.qty > 0 ? F(`${A1(r, 8)}/${A1(r, 4)}`, x.cum / v.qty, ST.pct) : '']);
    });
    const rt = rows.length, last = rt - 1;
    const sum = (c, v) => (items.length ? F(`SUM(${A1(r0, c)}:${A1(last, c)})`, v, ST.totalMoney) : { v: 0, s: ST.totalMoney });
    rows.push(['', '', bold(tOut('Toplam')), '', '', '', '', '', '', sum(9, P.work.prev), sum(10, P.work.cum), sum(11, P.work.now), '']);
    if (P.warnings.length) { rows.push([]); rows.push([bold(tOut('Uyarılar'))]); for (const w of P.warnings) rows.push(['', note(toOut(w))]); }
    sheets.push({ name, rows, widths: [6, 14, 44, 8, 12, 12, 13, 12, 12, 15, 15, 15, 11], freeze: r0, landscape: true });
    periodRefs.push({ name, totalRow: rt, P });
    prevSheet = name; firstRow = r0;
  }

  // ---- seçili dönemin ataşmanı, fiyat farkı ve icmali
  const N = upTo;
  if (N >= 0) {
    const P = res.q[N], I = res.icmal[N], p = P.p, ref = periodRefs[N], cur = P.contract.currency;
    const tot = (c) => `${sheetRef(ref.name)}${A1(ref.totalRow, c)}`;
    // ataşman
    {
      const byId = new Map(items.map((it) => [it.id, it]));
      const rows = [hdr(tOut('{no} No\'lu hak ediş — ataşman (ölçüm satırları)', { no: p.no })), [], [tOut('Sıra'), tOut('Poz No'), tOut('Tanım'), tOut('Açıklama'), tOut('Ölçü ifadesi'), tOut('Miktar'), tOut('Birim'), tOut('Kaynak')].map(head)];
      let k = 0;
      for (const L of p.lines) {
        const it = P.items.get(L.itemId)?.it || byId.get(L.itemId); // onaylı dönemde onay anındaki poz / tanım / birim
        const r = rows.length;
        const ev = L.expr ? evalQtyExpr(L.expr) : { value: L.value, error: null };
        const fx = L.expr ? exprFormula(L.expr) : null;
        rows.push([++k, it?.poz || '?', wrap(it?.desc || tOut('(sözleşmede yok)')), wrap(L.desc), wrap(L.expr || ''), fx && ev.error == null ? F(fx, ev.value, ST.qty) : qty(ev.value ?? 0), unitLabelOut(it?.unit), { manual: tOut('elle'), sel: tOut('çizim seçimi'), layer: tOut('katman'), boq: tOut('metraj') }[L.src] || L.src]);
        void r;
      }
      const cums = items.filter((it) => Object.prototype.hasOwnProperty.call(p.cum, it.id));
      if (cums.length) {
        rows.push([], [bold(tOut('Doğrudan girilen kümülatif miktarlar'))], [tOut('Sıra'), tOut('Poz No'), tOut('Tanım'), '', '', tOut('Kümülatif'), tOut('Birim'), ''].map(head));
        cums.forEach((it, j) => { const x = P.items.get(it.id), v = x?.it || it; rows.push([j + 1, v.poz, wrap(v.desc), '', '', qty(x?.cum ?? p.cum[it.id]), unitLabelOut(v.unit), '']); }); // onaylı dönemde onay anındaki poz / tanım / birim
      }
      if (!p.lines.length && !cums.length) rows.push(['', note(tOut('Bu dönemde ölçüm satırı yok (miktarlar önceki dönemden taşındı)'))]);
      sheets.push({ name: tOut('Ataşman {no}', { no: p.no }), rows, widths: [6, 14, 40, 30, 20, 12, 8, 12], freeze: 3, landscape: true });
    }
    // fiyat farkı
    let escCell = null;
    if (st.template.esc.on) {
      const T = st.template.esc;
      const rows = [hdr(tOut('{no} No\'lu hak ediş — fiyat farkı (kullanıcı şablonu)', { no: p.no })), [note(tOut('Pn = Σ a·In/I0 ; F = A·B·(Pn − 1). Katsayılar ve formül kullanıcının güncel mevzuat metninden doğrulamasına bırakılmıştır.'))], []];
      const rA = rows.length;
      rows.push([bold(tOut('Bu dönem yapılan iş (A)')), '', '', '', '', F(tot(11), P.work.now)]);
      const rB = rows.length;
      rows.push([bold(tOut('B katsayısı')), '', '', '', '', { v: T.B ?? 0, s: ST.idx }]);
      if (I.frozen) {
        rows.push([], [bold(tOut('Onaylı hak ediş — fiyat farkı onay anındaki değerdir'))]);
        if (I.pn != null) rows.push([tOut('Pn (onaylı)'), '', '', '', '', { v: I.pn, s: ST.idx }]);
        escCell = { r: rows.length, c: 5 };
        rows.push([tOut('Fiyat farkı (F)'), '', '', '', '', money(I.now.esc)]);
      } else if (p.esc.amount != null) {
        rows.push([], [bold(tOut('Fiyat farkı dönemde elle girildi'))]);
        escCell = { r: rows.length, c: 5 };
        rows.push([tOut('Fiyat farkı (F)'), '', '', '', '', money(I.now.esc)]);
      } else if (p.esc.pn != null) {
        const rP = rows.length;
        rows.push([tOut('Pn (doğrudan girildi)'), '', '', '', '', { v: p.esc.pn, s: ST.idx }]);
        escCell = { r: rows.length, c: 5 };
        rows.push([bold(tOut('Fiyat farkı (F)')), '', '', '', '', F(`ROUND(${A1(rA, 5)}*${A1(rB, 5)}*(${A1(rP, 5)}-1),2)`, I.now.esc, ST.totalMoney)]);
      } else {
        rows.push([], [tOut('Kod'), tOut('Tanım'), tOut('Ağırlık (a)'), tOut('Temel endeks (I0)'), tOut('Dönem endeksi (In)'), 'a·In/I0'].map(head));
        const t0 = rows.length;
        for (const t of I.escTerms) {
          const r = rows.length;
          rows.push([t.key, wrap(t.label), { v: t.weight || 0, s: ST.idx }, t.base == null ? '' : { v: t.base, s: ST.idx }, t.cur == null ? '' : { v: t.cur, s: ST.idx },
            t.ratio == null ? '' : F(`${A1(r, 2)}*${A1(r, 4)}/${A1(r, 3)}`, (t.weight || 0) * t.ratio, ST.idx)]);
        }
        const t1 = rows.length - 1;
        const rP = rows.length;
        const ok = I.pn != null && t1 >= t0;
        rows.push([bold('Pn'), '', ok ? F(`SUM(${A1(t0, 2)}:${A1(t1, 2)})`, I.escTerms.reduce((s, t) => s + (t.weight || 0), 0), ST.idx) : '', '', '', ok ? F(`ROUND(SUM(${A1(t0, 5)}:${A1(t1, 5)}),6)`, I.pn, ST.idx) : note(tOut('eksik endeks'))]);
        escCell = { r: rows.length, c: 5 };
        rows.push([bold(tOut('Fiyat farkı (F)')), '', '', '', '', ok && T.B != null ? F(`ROUND(${A1(rA, 5)}*${A1(rB, 5)}*(${A1(rP, 5)}-1),2)`, I.now.esc, ST.totalMoney) : money(I.now.esc)]);
      }
      sheets.push({ name: tOut('Fiyat farkı {no}', { no: p.no }), rows, widths: [26, 36, 14, 16, 16, 16], freeze: 0 });
      escCell.sheet = tOut('Fiyat farkı {no}', { no: p.no });
    }
    // icmal
    {
      const rows = [hdr(tOut('{no} No\'lu hak ediş — icmal', { no: p.no })), ...metaRows, [tOut('Dönem'), `${p.start ? dateOut(p.start) + ' – ' : ''}${dateOut(p.date)}`], [],
        [tOut('Kalem'), tOut('Kümülatif ({cur})', { cur }), tOut('Önceki ({cur})', { cur }), tOut('Bu dönem ({cur})', { cur }), tOut('Oran %'), tcOut('tutar', 'Taban')].map(head)];
      const at = {};
      const row = (label, B, Cc, D, extra = []) => { const r = rows.length; rows.push([label, B, Cc, D, ...extra]); return r; };
      // A
      const rA = rows.length;
      at.work = row(tOut('Sözleşme fiyatlarıyla yapılan iş (A)'), F(tot(10), I.cum.work), F(tot(9), I.prev.work), F(`${A1(rA, 1)}-${A1(rA, 2)}`, I.now.work));
      if (I.now.redo || I.prev.redo || I.cum.redo) row(note(redoLabel()), money(I.cum.redo), money(I.prev.redo), money(I.now.redo));
      // F
      const rF = rows.length;
      const Dnow = escCell ? F(`${sheetRef(escCell.sheet)}${A1(escCell.r, escCell.c)}`, I.now.esc) : money(I.now.esc);
      at.esc = row(tOut('Fiyat farkı (F){pn}', { pn: I.pn != null ? ` — Pn ${fmtNumOut(I.pn, 6)}` : I.escGap ? ` — ${tOut('hesaplanmadı')}` : '' }), F(`${A1(rF, 2)}+${A1(rF, 3)}`, I.cum.esc), money(I.prev.esc), Dnow);
      const rT = rows.length;
      at.total = row(bold(tOut('Toplam (A + F)')), F(`${A1(rA, 1)}+${A1(rF, 1)}`, I.cum.total), F(`${A1(rA, 2)}+${A1(rF, 2)}`, I.prev.total), F(`${A1(rA, 3)}+${A1(rF, 3)}`, I.now.total));
      const rV = rows.length;
      at.vat = row(tOut('KDV'), F(`${A1(rV, 2)}+${A1(rV, 3)}`, I.cum.vat), money(I.prev.vat), F(`ROUND(${A1(rT, 3)}*${A1(rV, 4)}/100,2)`, I.now.vat), [{ v: I.vatPct ?? 0, s: ST.qty }, tOut('Toplam')]);
      const rG = rows.length;
      at.gross = row(bold(tOut('Tahakkuk (KDV dahil)')), F(`${A1(rT, 1)}+${A1(rV, 1)}`, I.cum.gross), F(`${A1(rT, 2)}+${A1(rV, 2)}`, I.prev.gross), F(`${A1(rT, 3)}+${A1(rV, 3)}`, I.now.gross));
      const baseRow = { work: rA, total: rT, vat: rV, gross: rG };
      const tpl = new Map(st.template.deductions.map((d) => [d.id, d]));
      const d0 = rows.length;
      for (const d of I.ded) {
        const r = rows.length, t = tpl.get(d.id);
        const overridden = I.frozen || t?.kind === 'manual' || p.ded?.[d.id] != null;
        const Dc = overridden ? money(d.now) : F(`ROUND(${A1(baseRow[t?.base || 'work'], 3)}*${A1(r, 4)}/100,2)`, d.now);
        row(`  ${d.label}`, F(`${A1(r, 2)}+${A1(r, 3)}`, d.cum), money(d.prev), Dc, overridden ? ['', I.frozen ? tOut('onaylı') : t?.kind === 'manual' ? tOut('elle') : tOut('elle (dönem)')] : [{ v: t?.rate ?? 0, s: ST.qty }, DED_BASES[t?.base] ? tOut(DED_BASES[t.base]) : '']);
      }
      const d1 = rows.length - 1;
      const rD = rows.length;
      const sumD = (c, v) => (I.ded.length ? F(`SUM(${A1(d0, c)}:${A1(d1, c)})`, v) : money(0));
      at.dedTotal = row(bold(tOut('Kesintiler toplamı')), sumD(1, I.cum.dedTotal), sumD(2, I.prev.dedTotal), sumD(3, I.now.dedTotal));
      at.pay = row(bold(tOut('Ödenecek tutar') + gapNote(I)), F(`${A1(rG, 1)}-${A1(rD, 1)}`, I.cum.pay, ST.totalMoney), F(`${A1(rG, 2)}-${A1(rD, 2)}`, I.prev.pay, ST.totalMoney), F(`${A1(rG, 3)}-${A1(rD, 3)}`, I.now.pay, ST.totalMoney));
      if (I.warnings.length) { rows.push([]); rows.push([bold(tOut('Uyarılar'))]); for (const w of [...new Set(I.warnings)]) rows.push([note(toOut(w))]); }
      if (st.template.fictional) rows.push([], [note(tOut('UYARI: KURGUSAL örnek şablon kullanılıyor — oranlar gerçek değildir.'))]);
      sheets.push({ name: tOut('İcmal {no}', { no: p.no }), rows, widths: [46, 18, 18, 18, 9, 22], freeze: 0 });
    }
  }

  // ---- dönemler özeti
  {
    const rows = [hdr(tOut('Hak ediş dönemleri özeti')), [], [tOut('No'), tOut('Tarih'), tOut('Bu dönem iş ({cur})', { cur }), tOut('Fiyat farkı ({cur})', { cur }), `${tOut('KDV')} (${cur})`, tOut('Tahakkuk ({cur})', { cur }), tOut('Kesintiler ({cur})', { cur }), tOut('Ödenecek ({cur})', { cur }), tOut('Kümülatif iş ({cur})', { cur }), tOut('Gerçekleşme %')].map(head)];
    const r0 = rows.length;
    const total = contractTotal(C);
    const n = Math.min(upTo, res.icmal.length - 1);
    for (let k = 0; k <= n; k++) {
      const I = res.icmal[k], r = rows.length, T = res.q[k].contract.total;
      // yürüyen toplam onaylı kümülatifi vermiyorsa (önceki dönem onaydan sonra değişti) dönem sayfasının toplamı kullanılır
      const run = round((k ? res.icmal[k - 1].cum.work : 0) + I.now.work, 2);
      const cumCell = Math.abs(run - I.cum.work) <= 0.005 ? F(k === 0 ? A1(r, 2) : `${A1(r - 1, 8)}+${A1(r, 2)}`, I.cum.work)
        : Fx(`${sheetRef(periodRefs[k].name)}${A1(periodRefs[k].totalRow, 10)}`, I.cum.work, res.q[k].work.cum);
      rows.push([I.p.no, dateCell(I.p.date), money(I.now.work), money(I.now.esc), money(I.now.vat), money(I.now.gross), money(I.now.dedTotal), money(I.now.pay),
        cumCell, T > 0 ? F(`${A1(r, 8)}/${T}`, I.cum.work / T, ST.pct) : '', ...(I.gaps?.length ? [note(gapNote(I).replace(/^ — /, ''))] : [])]);
    }
    if (n >= 0) {
      const last = rows.length - 1;
      const S = (c, k) => F(`SUM(${A1(r0, c)}:${A1(last, c)})`, round(res.icmal.slice(0, n + 1).reduce((s, I) => s + I.now[k], 0), 2), ST.totalMoney);
      rows.push(['', bold(tOut('Toplam')), S(2, 'work'), S(3, 'esc'), S(4, 'vat'), S(5, 'gross'), S(6, 'dedTotal'), S(7, 'pay'), '', '']);
    }
    rows.push([], [tOut('Sözleşme bedeli'), '', money(total)]);
    sheets.push({ name: tOut('Dönemler'), rows, widths: [6, 12, 16, 16, 14, 16, 16, 16, 18, 12], freeze: 3, landscape: true });
  }

  // ---- metraj farkı
  if (o.diff?.d) {
    const D = o.diff.d, cur = D.currency || C.currency;
    const rows = [hdr(tOut('Metraj farkı — {label}', { label: o.diff.label || '' })), [note(tOut('Eski ve yeni miktarlar aynı metraj kurallarıyla (MALIYET / METRAJ) üretildi; fiyat: sözleşme, yoksa güncel maliyet.'))], [],
      [tOut('Kategori'), tOut('Kalem'), tOut('Poz'), tOut('Birim'), tOut('Eski miktar'), tOut('Yeni miktar'), tOut('Δ miktar'), 'Δ %', tOut('Birim fiyat ({cur})', { cur }), tOut('Eski tutar ({cur})', { cur }), tOut('Yeni tutar ({cur})', { cur }), tOut('Δ tutar ({cur})', { cur }), tOut('Durum')].map(head)];
    const r0 = rows.length;
    for (const x of D.rows) {
      const r = rows.length;
      const priced = x.price != null;
      rows.push([srcOut(x.cat), itemOut(x), x.poz, unitLabelOut(x.unit), qty(x.qOld), qty(x.qNew), F(`${A1(r, 5)}-${A1(r, 4)}`, x.dQty, ST.qty), x.qOld > 0 ? F(`${A1(r, 6)}/${A1(r, 4)}`, x.dQty / x.qOld, ST.pct) : '',
        priced ? { v: x.price, s: ST.idx } : '', priced ? F(`ROUND(${A1(r, 4)}*${A1(r, 8)},2)`, x.aOld) : '', priced ? F(`ROUND(${A1(r, 5)}*${A1(r, 8)},2)`, x.aNew) : '',
        priced ? F(`${A1(r, 10)}-${A1(r, 9)}`, x.dAmt) : '', tOut(DIFF_STATUS[x.status])]);
    }
    const last = rows.length - 1, rt = rows.length;
    const S = (c, v) => (D.rows.length ? F(`SUM(${A1(r0, c)}:${A1(last, c)})`, v, ST.totalMoney) : money(0));
    rows.push(['', bold(tOut('Toplam')), '', '', '', '', '', '', '', S(9, D.totals.old), S(10, D.totals.new), S(11, D.totals.d), '']);
    rows.push(['', bold(tOut('Keşif artışı %')), '', '', '', '', '', '', '', '', '', D.totals.old > 0 ? F(`${A1(rt, 11)}/${A1(rt, 9)}`, D.totals.d / D.totals.old, ST.pct) : '', '']);
    sheets.push({ name: tOut('Metraj farkı'), rows, widths: [16, 40, 12, 8, 12, 12, 12, 9, 13, 15, 15, 15, 10], freeze: r0, landscape: true });
  }

  // ---- notlar
  sheets.push({ name: tOut('Notlar'), rows: [hdr(tOut('Kabuller ve sınırlar')), [], ...PROGRESS_NOTES.map((n) => [{ v: tOut(n), s: ST.wrap }]), [], [note(tOut('VoltCAD ile üretildi — {v}', { v: dateOut(todayIso()) }))]], widths: [120], freeze: 0 });
  for (const s of sheets) delete s._total;
  return sheets;
}

/** Formüllü XLSX baytları */
export function progressXlsx(st, res, o = {}) {
  return writeXlsxF(progressSheets(st, res, o), { title: o.title || tOut('Hak ediş'), date: o.date });
}
