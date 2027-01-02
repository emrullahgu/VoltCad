// Tek tık proje dosyası (Ü8A): PROJEPAKET / PROJECTPACK. Çizim (DXF 2004 + kayıpsız .vcad), paftalar (PDF), elektrik hesap
// raporu, rapor kitabı, aydınlatma ve GES raporları, metraj / keşif (CSV / XLSX), revizyon listesi ve eklentilerin eklediği
// bölümleri (registerPackPart) tek ZIP'te ve / veya dizinli, yer imli birleşik PDF'te toplar.
// Saf mantık: src/projpack.js, src/pdfmerge.js · Belge: docs/features/projpack.md
// Paketteki .vcad varsayılan olarak ticari veri (fiyat listesi, keşif, hak ediş; src/commercial.js) taşımaz: pencere neyin çıkarıldığını yazar,
// tam kopya isteyene bırakılır. TICARISIZKOPYA aynı kopyayı tek dosya olarak yazar. Kullanıcının kendi dosyası değişmez.
// Paket çizimin kendisini içerdiği için (kayıt sayılır) inceleme modunda yasaktır. Hiçbir veri cihazdan çıkmaz.
import { registerCommand, registerAction, registerMenuItem, registerExportItem, registerPackPart, registry, getHost, getSysvar } from '../ext-api.js';
import { buildProjectPackage, PACK_SECTIONS, selectedParts, mergePartPref } from '../projpack.js';
import { writeDxf2004 } from '../dxf2004.js';
import { acName, dxfVersion } from '../savefmt.js';
import { encodeVcad } from '../vcadfile.js';
import { commercialParts, withoutCommercial, withoutLink, hasPrices, isMoneyForm, withoutMoneySheets } from '../commercial.js';
import { plotPdfMulti, plotPdf } from '../pdf.js';
import { layoutPage } from '../plot/layoutpage.js';
import { toOut, dateOut, todayIso, srcOut } from '../i18nout.js';
import { bindDrawingFont } from '../plot/bookfont.js';
import { electricalReport } from '../elreport.js';
import { scheduleDrift } from '../autocircuit.js';
import { unitToMeter } from '../calc.js';
import { projectBoq, boqCsv } from '../boq.js';
import { costCsv, COST_NOTES } from '../boqcost.js';
import { costDocument, costXlsx } from '../costreport.js';
import { boqXlsx } from '../boqreport.js';
import { revStateOf, reportEntry, buildRevisionPdf, revisionChangeRows, CHANGE_FIELDS } from '../revisions.js';
import { toCsv } from '../xlsx.js';
import { unitLabelOut } from '../prices.js';
import { makeBook, selectedForms } from './reports.js';
import { compute as costCompute } from './boqcost.js';
import { currentModel as lightModel, makeReport as lightReport } from './lightreport.js';
import { currentPvDesign, buildTrReport } from './pvelec.js';
import { t, tOut, N_ } from '../i18n.js';

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const baseName = () => String(H()?.app?.fileName || model()?.name || 'cizim').replace(/\.[^.]+$/, '').replace(/_rev$/i, '') || 'cizim';
const PREF = 'voltcad.projpack';
/** Paftada pencereden (viewport) başka nesne var mı */
const hasPaperEnts = (L) => (L._doc ? [...L._doc.items.values()].some((it) => it.e.type !== 'VIEWPORT') : !!L.entities?.length);
const hasPanels = (P) => !!P?.list?.some((p) => p?.circuits?.length);

/** AYD (lümen yöntemi) sonucu yalnız çizimdeki yazıdır; bu rapor nokta nokta hesapları (AYDRAPOR) toplar */
const NO_LIGHT = N_('nokta nokta aydınlatma hesabı yok; AYD (lümen yöntemi) sonucu bu rapora girmez');
/** Keşifte fiyatı hesaplanan kalem var mı */
const pricedCost = () => { try { return costCompute().cost.lines.some((L) => L.unitPrice != null); } catch { return false; } };

/** Keşif / kayıp hesabı bölümünde yazılacak fiyat, kur ya da teklif var mı (eşlenmemiş fiyat listesi de sayılır) */
const anyPrice = (X = {}) => pricedCost() || hasPrices(X.boqcost) || Object.values(X.boqcost?.rates || {}).some((v) => +v > 0) || hasPrices(X.losses) || !!X.losses?.alternatives?.length;
/** Fiyat gösteren rapor paftaları pakete yalnız "tam kopya" istenirse girer; aksi halde paftasız görünüm */
const openDoc = (ctx) => {
  const { doc, cut } = withoutMoneySheets(ctx.doc, ctx.project?.ext);
  if (!cut.length) return { doc: ctx.doc, priced: false };
  if (ctx.commercial) return { doc: ctx.doc, priced: true };
  if (!ctx.sheetsCut) { ctx.sheetsCut = true; ctx.warn(t('Fiyat gösteren rapor paftaları pakete girmedi: {list}.', { list: cut.map((L) => L.name).join(', ') })); }
  return { doc, priced: false };
};

// ---------------------------------------------------------------- yerleşik bölümler
registerPackPart({
  key: 'dxf', label: t('Çizim — DXF 2004'), section: 'drawing', order: 10, defaultOn: true,
  available: (ctx) => (ctx.doc?.items?.size || ctx.doc?.layouts?.some(hasPaperEnts) ? true : t('çizim boş')),
  build: async (ctx) => { const v = openDoc(ctx), data = writeDxf2004(v.doc); return [{ name: `${ctx.base}.dxf`, data, priced: v.priced, mime: 'application/dxf', title: tOut('Çizim (DXF 2004)').replace('2004', acName(dxfVersion(data))) }]; }, // DXF'ten açılan çizim kendi sürümüyle yazılır
});
registerPackPart({
  key: 'vcad', label: t('Çizim — VoltCAD projesi (.vcad, kayıpsız; pano ve hesap verisi dahil)'), section: 'drawing', order: 11, defaultOn: true,
  available: (ctx) => (typeof ctx.host?.vcadData === 'function' ? true : t('bu sürümde yok')),
  build: async (ctx) => {
    const full = ctx.host.vcadData(), found = commercialParts(full), strip = found.length > 0 && !ctx.commercial;
    if (strip) ctx.warn(t('Paketteki .vcad kopyasından ticari veriler çıkarıldı: {list}. Kendi dosyanız tamdır.', { list: found.join(', ') }));
    const p = encodeVcad(withoutLink(strip ? withoutCommercial(full) : full));
    return [{ name: `${ctx.base}.vcad`, data: p.data, mime: p.mime, priced: found.length > 0 && !strip, title: !found.length ? tOut('VoltCAD projesi (.vcad)') : strip ? tOut('VoltCAD projesi (.vcad, ticari veriler hariç)') : tOut('VoltCAD projesi (.vcad, ticari veriler dahil)') }];
  },
});
registerPackPart({
  key: 'sheets', label: t('Paftalar — tüm paftalar tek PDF (paftasız çizimde model, sığdırılmış A3)'), section: 'sheets', order: 20, defaultOn: true,
  available: (ctx) => (ctx.doc?.items?.size || ctx.doc?.layouts?.length ? true : t('çizim boş')),
  build: async (ctx) => {
    const v = openDoc(ctx), md = v.doc, ls = md.layouts || [];
    let bytes;
    const lost = await registry.imagesNote?.(md, ls.length ? ls.map((L) => L.name) : [null], tOut); if (lost) ctx.warn(lost);
    if (ls.length) {
      const pages = ls.map((L) => layoutPage(md, L));
      pages.forEach((p, i) => { if (p.clipped) ctx.warn(`${ls[i].name}: ${tOut('⚠ Çizim yazdırılabilir alana sığmıyor; kenarlar kırpılır.')}`); });
      await bindDrawingFont(pages);
      bytes = await plotPdfMulti(pages, ctx.meta.project || ctx.base);
    } else {
      const ext = md.extents(false) || [0, 0, 420, 297];
      const pg = { doc: md, opts: { paper: 'A3', landscape: (ext[2] - ext[0]) >= (ext[3] - ext[1]), window: ext, scaleN: null, margin: 10, mono: false, lineMm: 0.25, useLw: true, title: null } };
      await bindDrawingFont([pg]);
      bytes = (await plotPdf(pg.doc, pg.opts)).bytes;
    }
    return [{ name: `${ctx.base}_paftalar.pdf`, data: bytes, mime: 'application/pdf', priced: v.priced, title: ls.length ? tOut('Paftalar ({n})', { n: ls.length }) : tOut('Model çizimi (sığdırılmış)') }];
  },
});
registerPackPart({
  key: 'elreport', label: t('Elektrik hesap raporu (pano cetvelleri, Ib / In / Iz / %e / Zs)'), section: 'calc', order: 30, defaultOn: true,
  available: (ctx) => (hasPanels(ctx.project) ? true : t('pano projesi yok')),
  build: async (ctx) => {
    const P = ctx.project;
    const meta = { ...(P.meta || {}), project: ctx.meta.project, location: ctx.meta.location, owner: ctx.meta.owner, author: ctx.meta.author, date: ctx.meta.date };
    // rapora eklenmiş fiyatlı bölümler: maliyet ve enerji / teklif fiyatları keşif bölümü seçiliyse, hak ediş yalnız "tam kopya" istenmişse girer
    const X = P.ext || {}, C = X.progress?.contract;
    meta.noPrices = !ctx.commercial && !ctx.withCost; meta.noPayments = !ctx.commercial;
    const cut = [meta.noPrices && X.boqcost?.report && t('Keşif / maliyet'), meta.noPayments && X.progress?.report && C?.items?.length && t('Hak ediş'), meta.noPrices && X.losses?.report && (hasPrices(X.losses) || X.losses.alternatives?.length > 0) && t('hesap girdilerindeki birim fiyatlar')].filter(Boolean);
    const priced = [!meta.noPrices && X.boqcost?.report && pricedCost(), !meta.noPayments && X.progress?.report && C?.items?.length, !meta.noPrices && X.losses?.report && hasPrices(X.losses)].some(Boolean);
    if (cut.length) ctx.warn(t('Hesap raporuna fiyatlı bölümler yazılmadı: {list}. Fiyatlı rapor için RAPOR komutunu kullanın.', { list: cut.join(', ') }));
    return [{ name: `${ctx.base}_hesap_raporu.pdf`, data: await electricalReport(P.list, meta, P.source, { drift: ctx.doc ? scheduleDrift(ctx.doc, P.list, { unitM: unitToMeter(ctx.doc.units) }) : [] }), mime: 'application/pdf', title: tOut('Elektrik hesap raporu'), priced }];
  },
});
registerPackPart({
  key: 'light', label: t('Aydınlatma hesap raporu'), section: 'calc', order: 35, defaultOn: true,
  available: (ctx) => { try { return lightModel(ctx.host).rooms?.length ? true : t(NO_LIGHT); } catch { return t(NO_LIGHT); } },
  build: async (ctx) => [{ name: `${ctx.base}_aydinlatma_raporu.pdf`, data: (await lightReport(ctx.host)).bytes, mime: 'application/pdf', title: tOut('Aydınlatma hesap raporu') }],
});
registerPackPart({
  key: 'pv', label: t('GES (lisanssız) proje raporu'), section: 'calc', order: 36, defaultOn: true,
  available: () => { try { return currentPvDesign() ? true : t('FV tasarımı yok'); } catch { return t('FV tasarımı yok'); } },
  build: async (ctx) => [{ name: `${ctx.base}_ges_raporu.pdf`, data: (await buildTrReport()).bytes, mime: 'application/pdf', title: tOut('GES proje raporu') }],
});
registerPackPart({
  key: 'book', label: t('Rapor kitabı (RAPORLAR şablonları)'), section: 'reports', order: 40, defaultOn: false,
  available: () => { try { return selectedForms().length ? true : t('rapor seçilmedi (RAPORLAR)'); } catch { return t('rapor şablonu yok'); } },
  build: async (ctx) => {
    const all = selectedForms(), cut = ctx.commercial ? [] : all.filter(isMoneyForm), forms = all.filter((f) => !cut.includes(f));
    if (cut.length) ctx.warn(t('Rapor kitabına fiyat gösteren raporlar yazılmadı: {list}.', { list: cut.map((f) => f.name || f.id).join(', ') }));
    if (!forms.length) return [];
    return [{ name: `${ctx.base}_raporlar.pdf`, data: (await makeBook(ctx.host, { drawings: false, forms })).bytes, mime: 'application/pdf', title: tOut('Rapor kitabı'), priced: forms.some(isMoneyForm) }];
  },
});
registerPackPart({
  key: 'boq', label: t('Metraj (CSV + XLSX), fiyatsız'), section: 'boq', order: 50, defaultOn: true,
  // elle eklenen kalem çizimden bağımsızdır: çizim ve cetvel boşken de keşif vardır
  available: (ctx) => (hasPanels(ctx.project) || ctx.doc?.items?.size || ctx.project?.ext?.boqcost?.extra?.some((x) => x?.item && +x.qty > 0) ? true : t('metraj kalemi yok')),
  build: async (ctx) => {
    const P = ctx.project || { list: [] };
    const b = projectBoq(P.list || [], ctx.doc, P.source || null), priced = pricedCost();
    // fiyatlı keşif pakete girmiyorsa (ya da projede hiç fiyat yoksa) elle eklenen kalemler miktarlarıyla burada yazılır
    if (!priced || !ctx.withCost) for (const x of P.ext?.boqcost?.extra || []) if (x?.item && +x.qty > 0) b.rows.push({ grp: srcOut(x.cat || 'Ek kalemler'), item: x.item, qty: +x.qty, unit: unitLabelOut(x.unit || 'adet'), note: tOut('elle eklendi') });
    const out = [];
    if (b.rows.length) {
      out.push({ name: `${ctx.base}_metraj.csv`, data: boqCsv(b), mime: 'text/csv', title: tOut('Metraj özeti (CSV)') });
      try {
        out.push({ name: `${ctx.base}_metraj.xlsx`, data: boqXlsx(b), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', title: tOut('Metraj özeti (Excel)') });
      } catch (err) { ctx.warn(tOut('{p}: üretilemedi ({m})', { p: tOut('Metraj özeti (Excel)'), m: err.message })); }
    }
    return out;
  },
});
/** Keşif / maliyet belgeleri; yalnız fiyatı girilmiş kalem varken seçilebilir */
async function costFiles(ctx) {
  const out = [];
  try {
    const { cost, st } = costCompute(), priced = pricedCost();
    if (cost?.lines?.length) out.push({ name: `${ctx.base}_kesif_maliyet.csv`, data: costCsv(cost, { title: tOut('{name} — keşif / maliyet özeti ({v})', { name: ctx.meta.project || ctx.base, v: dateOut(ctx.meta.date) }), notes: COST_NOTES }), mime: 'text/csv', title: tOut('Keşif / maliyet özeti (CSV)'), priced });
    if (cost?.counts?.mapped) {
      const o = { project: ctx.meta.project || ctx.base, date: ctx.meta.date, author: ctx.meta.author || '' };
      try {
        out.push({ name: `${ctx.base}_kesif_maliyet.xlsx`, data: costXlsx(cost, st, { title: `${o.project} — ${tOut('Keşif ve maliyet özeti')}` }), mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', title: tOut('Keşif / maliyet (formüllü Excel)'), priced });
      } catch (err) { ctx.warn(tOut('{p}: üretilemedi ({m})', { p: tOut('Keşif / maliyet (formüllü Excel)'), m: err.message })); }
      out.push({ name: `${ctx.base}_kesif_maliyet.pdf`, data: await costDocument(cost, st, o), mime: 'application/pdf', title: tOut('Keşif ve maliyet özeti'), priced });
    }
  } catch (err) { ctx.warn(tOut('Keşif / maliyet hesaplanamadı: {m}', { m: err.message })); }
  return out;
}
registerPackPart({
  key: 'cost', label: t('Keşif / maliyet, FİYATLI (CSV + XLSX + PDF)'), section: 'boq', order: 51, defaultOn: false, money: true, // her pakette yeniden seçilir (run)
  available: () => (pricedCost() ? true : t('fiyatı girilmiş keşif kalemi yok')),
  build: costFiles,
});
registerPackPart({
  key: 'revisions', label: t('Revizyon listesi (CSV) ve son revizyonun değişiklik raporu (PDF)'), section: 'revisions', order: 60, defaultOn: true,
  available: (ctx) => (ctx.revisions.length ? true : t('revizyon kaydı yok')),
  build: async (ctx) => {
    const list = revStateOf(ctx.doc).list;
    const head = [tOut('Rev.'), tOut('Tarih'), tOut('Açıklama'), tOut('Hazırlayan'), tOut('Kontrol'), tOut('Onay')];
    const out = [{ name: `${ctx.base}_revizyon_listesi.csv`, data: toCsv([head, ...ctx.revisions.map((r) => [r.rev, dateOut(r.date), r.desc, r.by, r.checked, r.approved])]), mime: 'text/csv', title: tOut('Revizyon listesi (CSV)') }];
    const ch = revisionChangeRows(list);
    if (ch.length) out.push({ name: `${ctx.base}_revizyon_degisiklikleri.csv`, data: toCsv([CHANGE_FIELDS.map(([, l]) => toOut(l)), ...ch.map((r) => CHANGE_FIELDS.map(([k]) => r[k] ?? ''))]), mime: 'text/csv', title: tOut('Revizyon değişiklikleri (CSV)') });
    const last = list[list.length - 1];
    if (last) out.push({ name: `${ctx.base}_revizyon_${last.rev}.pdf`, data: await buildRevisionPdf(last, { project: ctx.meta.project, file: ctx.host?.app?.fileName || '', history: ctx.revisions }), mime: 'application/pdf', title: tOut('Revizyon {rev} — değişiklik raporu', { rev: last.rev }) });
    return out;
  },
});

// ---------------------------------------------------------------- bağlam ve çalıştırma
/** Paket bağlamı (meta: pano projesi bilgisi + son revizyon) */
export function packContext(host = H()) {
  const doc = host?.modelDoc || host?.doc || null;
  const project = host?.project?.() || null;
  const pm = project?.meta || {};
  const revisions = doc ? revStateOf(doc).list.map(reportEntry) : [];
  const last = revisions[revisions.length - 1];
  const warnings = [], login = getSysvar('LOGINNAME', '') || '';
  return {
    host, doc, project, revisions, warnings, warn: (s) => warnings.push(s),
    base: baseName(),
    meta: { project: pm.project || baseName(), location: pm.location || '', owner: pm.owner || '', author: pm.author || (login === t('kullanıcı') ? '' : login), // yer tutucu ad kapağa yazılmaz
       date: pm.date || todayIso(), revision: last ? `${last.rev}${last.date ? ' — ' + dateOut(last.date) : ''}` : '', note: '' },
  };
}
/** Kayıtlı bölümler (sıralı) ve uygunluk */
export function packParts(ctx) {
  return [...(registry.packParts || [])].sort((a, b) => (a.order ?? 100) - (b.order ?? 100)).map((p) => {
    let av;
    try { av = p.available ? p.available(ctx) : true; } catch (err) { av = err.message; }
    return { part: p, ok: av === true, reason: av === true ? '' : typeof av === 'string' ? av : t('kullanılamıyor') };
  });
}

/**
 * Paketi üretir (arayüzsüz; test ve ajan araçları için).
 * @param {{keys?: string[], zip?: boolean, combined?: boolean, meta?: object, commercial?: boolean}} o keys verilmezse uygun ve varsayılan açık bölümler;
 *   commercial: .vcad kopyası ticari veriyle (tam) girsin — verilmezse çıkarılır ve uyarılarda söylenir
 */
export async function makePackage(o = {}, host = H()) {
  const ctx = packContext(host);
  Object.assign(ctx.meta, o.meta || {});
  ctx.commercial = !!o.commercial;
  const parts = packParts(ctx).filter((x) => x.ok && (o.keys ? o.keys.includes(x.part.key) : x.part.defaultOn !== false));
  // seçilmeyen fiyat hiçbir belgeye girmez; projede fiyat yoksa hesap raporunun keşif bölümü olduğu gibi kalır
  ctx.withCost = parts.some((x) => x.part.key === 'cost') || !anyPrice(ctx.project?.ext);
  const files = [];
  for (const { part } of parts) {
    try {
      const fs = await part.build(ctx);
      if (!fs?.length) ctx.warn(tOut('{p}: yazılacak veri yok, pakete girmedi', { p: part.label || part.key }));
      for (const f of fs || []) files.push({ ...f, section: part.section || f.section || 'other' });
    } catch (err) { console.error(err); ctx.warn(tOut('{p}: üretilemedi ({m})', { p: part.label || part.key, m: err.message })); }
  }
  const r = await buildProjectPackage({ meta: ctx.meta, files, revisions: ctx.revisions, zip: o.zip !== false, combined: o.combined !== false });
  r.warnings = [...ctx.warnings, ...r.warnings];
  r.parts = parts.map((x) => x.part.key);
  const priced = files.filter((f) => f.priced);
  r.priced = [...priced.map((f) => f.name), ...(r.pdf && priced.some((f) => f.mime === 'application/pdf') ? [r.pdfName] : [])]; // fiyat içeren belgeler (sonuç iletisi)
  return r;
}

function loadPref() { try { return JSON.parse(globalThis.localStorage?.getItem(PREF) || 'null') || {}; } catch { return {}; } }
function savePref(o) { try { globalThis.localStorage?.setItem(PREF, JSON.stringify(o)); } catch { /* yok say */ } }

async function run() {
  const h0 = H();
  if (!h0?.openDlg || !model()) return;
  const { h } = h0;
  const ctx = packContext(h0);
  const parts = packParts(ctx);
  const pref = loadPref();
  const sel = selectedParts(parts, pref);
  const money = new Set(parts.filter((x) => x.part.money).map((x) => x.part.key)); // fiyatlı bölümler tercih olarak hatırlanmaz
  for (const k of money) sel.delete(k);
  const choice = await h0.openDlg((f, resolve, close) => {
    const M = { ...ctx.meta };
    const inp = (k, ph = '') => h('input', { value: M[k] || '', placeholder: ph, oninput: (e) => { M[k] = e.target.value; } });
    const out = h('select', {},
      h('option', { value: 'both', selected: (pref.out || 'both') === 'both' }, t('ZIP (klasörlü) + içinde birleşik PDF')),
      h('option', { value: 'zip', selected: pref.out === 'zip' }, t('Yalnız ZIP (klasörlü dosyalar)')),
      h('option', { value: 'pdf', selected: pref.out === 'pdf' }, t('Yalnız birleşik PDF (dizinli, yer imli)')));
    const secLabel = new Map(PACK_SECTIONS.map((s) => [s.key, s.label]));
    const list = h('div', { style: 'max-height:38vh;overflow:auto' }, ...parts.map((x) => h('label', { class: 'chk', title: x.reason, style: x.ok ? '' : 'opacity:max(.55, var(--dim-min))' },
      h('input', { type: 'checkbox', checked: sel.has(x.part.key), disabled: !x.ok, onchange: (e) => { if (e.target.checked) sel.add(x.part.key); else sel.delete(x.part.key); } }),
      `${t(secLabel.get(x.part.section) || 'Diğer')} · ${x.part.label}`, x.ok ? null : h('span', { class: 'muted' }, ` — ${x.reason}`))));
    // ticari veri: ne olduğu yazılır; tam kopya her pakette yeniden seçilir (tercih olarak saklanmaz)
    const found = commercialParts({ panels: ctx.project, layouts: ctx.doc?.layouts }), full = h('input', { type: 'checkbox', checked: false });
    const ok = () => {
      if (!sel.size) { msg(t('En az bir bölüm seçin'), true); return; }
      resolve({ meta: M, out: out.value, keys: [...sel], commercial: !!full.checked }); close();
    };
    f.append(h('h2', {}, t('Tek tık proje dosyası (PROJEPAKET)')),
      h('p', { class: 'muted' }, t('Çizim, paftalar, hesap raporları, metraj / keşif ve revizyon listesi düzenli klasörlerle tek pakette toplanır. Kapakta dosya dizini ve revizyon listesi, manifest.json\'da her dosyanın SHA-256 özeti bulunur. Dosyalar cihazınızda üretilir.')),
      h('div', { class: 'prop-grid' },
        h('label', {}, t('Proje adı')), inp('project'), h('label', {}, t('Yer / ada-parsel')), inp('location'), h('label', {}, t('Yapı sahibi / işveren')), inp('owner'),
        h('label', {}, t('Hazırlayan')), inp('author', t('Ad Soyad, Elk. Müh., EMO sicil')), h('label', {}, t('Tarih')), inp('date'), h('label', {}, t('Son revizyon')), inp('revision'),
        h('label', {}, t('Çıktı')), out),
      h('h3', {}, t('Bölümler')), list,
      ...(found.length ? [h('div', { class: 'note' }, h('p', {}, t('Bu projede ticari veri var: {list}. Pakete yazılmaz; kendi dosyanız tam kalır. Fiyatlar yalnız adında FİYATLI ya da TUTARLARLA yazan bölümü seçerseniz girer.', { list: found.join(', ') })),
        h('label', { class: 'chk' }, full, t('Ticari verileri .vcad kopyasında, paftalarda ve raporlarda bırak (tam kopya)')))] : []),
      h('p', { class: 'muted' }, t('Birleşik dosya PDF/A biçiminde değildir. Onay ve imza süreçleri için ilgili kurumun istediği biçimi kontrol edin.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Paketi oluştur'))));
  });
  if (!choice) return;
  savePref({ ...mergePartPref(parts, new Set(choice.keys.filter((k) => !money.has(k))), pref), out: choice.out });
  h0.busy?.(true, t('Proje dosyası hazırlanıyor…')); msg(t('Proje dosyası hazırlanıyor…'));
  let r;
  try {
    r = await makePackage({ keys: choice.keys, meta: choice.meta, zip: choice.out !== 'pdf', combined: choice.out !== 'zip', commercial: choice.commercial }, h0);
  } catch (err) { console.error(err); msg(t('Proje dosyası oluşturulamadı: {msg}', { msg: err.message }), true); return; } finally { h0.busy?.(false); }
  let saved;
  try {
    if (choice.out === 'pdf') {
      if (!r.pdf) { msg(t('Birleştirilecek PDF yok'), true); return; }
      saved = await h0.saveBlob(r.pdfName, r.pdf, 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
    } else saved = await h0.saveBlob(r.zipName, r.zip, 'application/zip', [{ name: 'ZIP', extensions: ['zip'] }]);
  } catch (err) { msg(t('Dosya yazılamadı: {msg}', { msg: err.message }), true); return; }
  if (!saved) return; // kaydetme penceresi iptal edildi: dosya yazılmadı
  msg(t('Proje dosyası hazır: {n} dosya{p}', { n: r.rows.length, p: r.pdf ? t(', birleşik PDF {pages} sayfa', { pages: r.manifest.combinedPdf?.pages ?? '?' }) : '' }));
  if (r.priced.length) r.warnings.unshift(t('Bu pakette fiyat var: {list}. Göndermeden önce denetleyin.', { list: r.priced.join(', ') }));
  if (r.warnings.length) msg(r.warnings.join(' · '), true);
}

/** Açık projenin ticari verisiz .vcad kopyası (başkasına göndermek için); açık çizim ve dosyası değişmez */
export async function shareCopy(host = H()) {
  if (!host?.vcadData || !model() || registry.saveBlocked?.()) return false;
  const full = host.vcadData(), found = commercialParts(full), p = encodeVcad(withoutLink(withoutCommercial(full)));
  const saved = await host.saveBlob(`${baseName()}_ticarisiz.vcad`, p.data, p.mime, [{ name: t('VoltCAD projesi'), extensions: ['vcad'] }]);
  if (saved) msg(found.length ? t('Kopya yazıldı. Çıkarılan ticari veriler: {list}. Açık çizim tam kalır.', { list: found.join(', ') }) : t('Kopya yazıldı; projede ticari veri yoktu.'));
  return !!saved;
}
registerCommand(['SHARECOPY', 'TICARISIZKOPYA', 'TİCARİSİZKOPYA'], 'sharecopy');
registerAction('sharecopy', () => { shareCopy().catch((err) => msg(t('Dosya yazılamadı: {msg}', { msg: err.message }), true)); });
registerExportItem({ label: t('Ticari verisiz proje kopyası (.vcad)…'), kbd: 'TICARISIZKOPYA', run: () => getHost()?.editor.run('sharecopy') });
registerCommand(['PROJECTPACK', 'PROJEPAKET', 'PROJEDOSYASI', 'PROJEDOSYA', 'PROJEPAKETI', 'PROJEPAKETİ', 'ETRANSMIT'], 'projpack');
registerAction('projpack', () => { run().catch((err) => msg(err.message, true)); });
registerMenuItem({ label: t('Tek tık proje dosyası (ZIP + dizinli PDF)…'), kbd: 'PROJEPAKET', run: () => getHost()?.editor.run('projpack') });
registerExportItem({ label: t('Proje dosyası paketi (ZIP / birleşik PDF)…'), kbd: 'PROJEPAKET', run: () => getHost()?.editor.run('projpack') });

export { run as _run };
