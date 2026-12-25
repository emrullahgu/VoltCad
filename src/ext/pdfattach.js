// PDF altlığı komutları (r6). Model ve DXF: src/raster/pdfunder.js, çizim: src/raster/pdfrender.js. Belge: docs/features/pdf-altlik.md
//   PDFATTACH / PDFALTLIK / -PDFATTACH   PDF sayfalarını altlık olarak ekle (dosya başvurusu; DXF'te PDFUNDERLAY)
//   PDFCLIP / PDFKIRP                    kırpma (IMAGECLIP ile aynı araç)
//   PDFADJUST / PDFAYAR                  karşıtlık, soldurma, tek renk, zemine uydurma
//   PDFLAYERS / ULAYERS / PDFKATMAN      PDF içindeki katmanları aç / kapat
//   PDFALTLIKAL / PDFIMPORTUNDERLAY      seçili altlığın vektörlerini aynı yer, ölçek ve dönüklükte çizgiye çevir
//   ALTLIKOLCEK / UNDERLAYSCALE          iki noktayla ölçekleme (PDF, resim ve gömülü altlık)
//   PDFFRAME (sistem değişkeni)          0 yok, 1 ekranda ve çıktıda, 2 yalnız ekranda
//   PDFOSNAP (sistem değişkeni)          altlıktaki çizgilere nesne yakalama (kullanıcı ayarı)
import { registerCommand, registerTool, registerAction, registerMenuItem, registerLoadHook, registerNativeHook, registerSysvar, registerInit, getHost, toolPrompt, promptTool } from '../ext-api.js';
import { pickImage, storedPath, pathTypeSelect, setPdfAttach } from './images.js';
import { runPdfImport, pageError } from './pdfimport2.js';
import { readField } from './fieldnum.js';
import { makePdfUnderlay, isPdfUnderlay, freePdfKey, underKey, layOf, pageOf, PT_IN } from '../raster/pdfunder.js';
import { openUnderlayPdf, pageInfo, renderPart, fitK } from '../raster/pdfrender.js';
import { recIndex, underShapes, underPoints } from '../raster/pdfsnap.js';
import { closePdf, parsePageRange } from '../pdfimport2.js';
import { fileOf, isRaster, clipOn, clipInverted, clipPixels, imgU, imgV, imgOrigin } from '../raster/image.js';
import { rebuildImages } from '../raster/store.js';
import { rasterState } from '../raster/state.js';
import { unitToMeter } from '../calc.js';
import { t, tn, parseNum } from '../i18n.js';

const H = () => getHost();
const model = () => H()?.modelDoc || H()?.doc || null;
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const desk = () => typeof window !== 'undefined' && !!window.desktop?.call;
const PREF = 'voltcad.pdfaltlik';
const pref = () => { try { return JSON.parse(globalThis.localStorage?.getItem(PREF)) || {}; } catch { return {}; } };
const setPref = (v) => { try { globalThis.localStorage?.setItem(PREF, JSON.stringify(v)); } catch { /* yok say */ } };
const num = (s, d) => { const v = parseNum(String(s ?? '').trim()); return Number.isFinite(v) ? v : d; };
const blank = (v) => v == null || v === '';
const fmt = (v) => +(+v).toPrecision(6);
/** 1:N ölçekli PDF için çizim birimi / PDF inçi */
export const unitsPerInch = (units, N = 1) => (0.0254 * N) / unitToMeter(units);
/** Etkin alanın birimi: paftada kâğıt birimi mm'dir (model metre olsa da) */
const spaceUnits = () => (H()?.editor?.doc?.isPaper ? 4 : model()?.units);

// ---------------------------------------------------------------- PDFFRAME

const applyFrame = (doc) => { const f = doc._pdfFrame; rasterState(doc.blocks).pdfFrame = f === 0 || f === 2 ? f : 1; };
registerLoadHook((_db, doc) => { doc._pdfFrame = undefined; applyFrame(doc); });
registerNativeHook({ key: 'pdfframe', save: (doc) => (doc?._pdfFrame === 0 || doc?._pdfFrame === 2 ? doc._pdfFrame : undefined), load: (doc, v) => { doc._pdfFrame = v; delete doc._pdfDefs; applyFrame(doc); } });
registerSysvar('PDFFRAME', {
  init: 1, type: 'int', scope: 'drawing', values: [0, 1, 2], desc: t('PDF altlığı çerçevesi: 0 yok, 1 ekranda ve çıktıda, 2 yalnız ekranda'),
  normalize: (v) => { const n = blank(v) ? NaN : Math.round(Number(v)); if (!(n >= 0 && n <= 2)) throw new Error(t('PDFFRAME 0, 1 ya da 2 olmalı')); return n; },
  get: () => model()?._pdfFrame ?? 1,
  set: (v) => { const doc = model(); if (!doc) return; doc._pdfFrame = v; applyFrame(doc); rebuildImages(doc); doc.dirty = true; H()?.renderer?.request?.(); },
});

// ---------------------------------------------------------------- PDFOSNAP: altlıktaki çizgilere yakalama

let snapOn = pref().osnap !== 0;
registerSysvar('PDFOSNAP', {
  init: 1, type: 'int', values: [0, 1], desc: t('PDF altlığındaki çizgilere nesne yakalama: 0 kapalı, 1 açık'),
  normalize: (v) => { const n = blank(v) ? NaN : Math.round(Number(v)); if (n !== 0 && n !== 1) throw new Error(t('PDFOSNAP 0 ya da 1 olmalı')); return n; },
  get: () => (snapOn ? 1 : 0), set: (v) => { snapOn = v !== 0; setPref({ ...pref(), osnap: snapOn ? 1 : 0 }); },
});
/** Düzenleyici kancası (src/editor.js findSnap / snapShapes) */
export function underSnapOf(blocksOf) {
  const near = (e, x, y, tol) => { const b = snapOn && blocksOf(), rec = b && rasterState(b).files.get(underKey(e)); return rec ? underShapes(recIndex(rec, e), e, x, y, tol) : []; };
  return { shapes: near, points: (e, x, y, tol, on) => underPoints(near(e, x, y, tol), e, x, y, tol, on) };
}
registerInit(() => { const ed = H()?.editor; if (ed) ed.underSnap = underSnapOf(() => model()?.blocks); });

// ---------------------------------------------------------------- PDFATTACH

const GAP = 0.05;
/** Sayfaları yan yana yerleştirir: [{page, wpt, hpt, x, y}] (yerel, dönüklük uygulanmış; ilk sayfanın sol altı 0,0) */
export function layoutPages(pages, scale, rot = 0) {
  let x = 0;
  const c = Math.cos(rot), s = Math.sin(rot);
  return pages.map((p) => { const q = { ...p, x: x * c, y: x * s }; x += (p.wpt / PT_IN) * scale * (1 + GAP); return q; });
}
let pending = null;
/** Seçilen sayfaların boyları; bozuk sayfa ötekileri engellemez: {pages, bad: [no]} */
async function readPages(pdf, list) {
  const pages = [], bad = [];
  for (const n of list) { const s = await pageInfo(pdf, n).catch(() => null); if (s?.w > 0 && s.h > 0) pages.push({ page: n, wpt: s.w, hpt: s.h }); else bad.push(n); }
  return { pages, bad };
}
export async function attachPdf(f = null) {
  const h = H();
  if (!f) { h.app?.ensureDrawing?.(); f = await pickImage(null, 'pdf'); }
  const doc = model();
  if (!f || !doc) return;
  if (!f.bytes) { msg(f.why === 'big' ? t('PDF çok büyük (en çok 64 MB): {name}', { name: f.name }) : t('PDF okunamadı: {name}', { name: f.name }), true); return; }
  const { h: el } = h, units = spaceUnits();
  let pdf = null, r = null, got = null;
  try {
    pdf = await openUnderlayPdf(f.bytes);
    r = await attachDialog(h, el, f, pdf, units);
    if (r) got = await readPages(pdf, parsePageRange(r.pages, pdf.numPages, true));
  } catch (err) {
    msg(err?.name === 'PasswordException' ? t('PDF parola korumalı; altlık olarak eklenemez: {name}', { name: f.name }) : t('PDF okunamadı: {name}', { name: f.name }), true);
  } finally { if (pdf) await closePdf(pdf); }
  if (!got || doc !== model()) return;
  const { pages, bad } = got;
  if (!pages.length) { msg(t('Sayfa okunamadı: {pages}', { pages: bad.join(', ') }), true); return; }
  pending = { path: storedPath(f, r.type), scale: unitsPerInch(units, r.N), rotation: (r.rotation * Math.PI) / 180, pages, mono: r.mono, bg: r.bg, fade: r.fade, bad };
  h.editor.run('pdfplace');
}
function attachDialog(h, el, f, pdf, units) {
  const last = pref();
  return h.openDlg((form, resolve, close) => {
    const pages = el('input', { value: '1', title: t('Örn. 1, 1-3, 2,5, * (tümü). Birden çok sayfa yan yana yerleştirilir.') });
    const N = el('input', { value: String(last.N || 1), title: t('PDF 1:N ölçekli çizilmişse N; kâğıt ölçüsünde almak için 1') }), rot = el('input', { value: '0' });
    const fade = el('input', { type: 'number', min: '0', max: '80', step: '1', value: String(last.fade ?? 0) }), pt = pathTypeSelect(el);
    const mono = el('input', { type: 'checkbox' }), bg = el('input', { type: 'checkbox' });
    mono.checked = !!last.mono; bg.checked = last.bg !== false;
    const size = el('div', { class: 'ro' }, '—'), view = el('div', { class: 'pdf-onizleme', style: 'text-align:center;min-height:120px' });
    let seq = 0;
    const show = async (thumb) => {
      const my = ++seq, p = parsePageRange(pages.value, pdf.numPages, true)[0], s = p ? await pageInfo(pdf, p).catch(() => null) : null, n = num(N.value, 0);
      if (my !== seq) return;
      const k = unitsPerInch(units, n) / PT_IN;
      size.textContent = s && n > 0 ? `${fmt(s.w * k)} × ${fmt(s.h * k)}` : '—';
      if (!s) return;
      if (!thumb) return;
      try { const c = await renderPart(pdf, { page: p }, fitK(s.w, s.h, 3, 60000)); if (my !== seq) return; c.style && (c.style.cssText = 'max-width:100%;max-height:180px;background:#fff;border:1px solid var(--border)'); view.replaceChildren(c); } catch { /* önizleme isteğe bağlı */ }
    };
    pages.onchange = () => show(true); N.oninput = () => show(false); show(true);
    form.append(el('h2', {}, t('PDF altlığı ekle — {name}', { name: f.name })), view,
      el('div', { class: 'prop-grid' }, el('label', {}, t('Sayfa(lar) (1–{pages})', { pages: pdf.numPages })), pages, el('label', {}, t('Ölçek (PDF 1:N ise N)')), N,
        el('label', {}, t('Boyut (çizim birimi)')), size, el('label', {}, t('Dönme (°)')), rot, el('label', {}, t('Soldurma (0–80)')), fade,
        ...(desk() ? [el('label', {}, t('Yol türü')), pt] : [])),
      el('label', { class: 'chk' }, bg, t('Renkleri zemine uydur (koyu zeminde siyah çizgi beyaz görünür)')), el('label', { class: 'chk' }, mono, t('Tek renk (gri tonlu)')),
      el('p', { class: 'muted' }, t('PDF çizime gömülmez; DXF dosyasına yolu yazılır. DWG (R2000) kaydında altlığı yalnız VoltCAD geri açar; başka programda çerçevesi görünür. Ölçek bilinmiyorsa ekledikten sonra ALTLIKOLCEK ile iki noktadan ölçekleyin.')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => {
          const bad = pageError(pages.value, pdf.numPages);
          if (bad) { msg(bad, true); return; }
          const nv = readField(N, t('Ölçek (PDF 1:N ise N)'), msg, { gt: 0 }); if (nv == null) return;
          const rv = readField(rot, t('Dönme (°)'), msg); if (rv == null) return;
          const fv = readField(fade, t('Soldurma'), msg, { min: 0, max: 80, int: true }); if (fv == null) return;
          const v = { pages: pages.value, N: nv, rotation: rv, type: pt.value, mono: mono.checked, bg: bg.checked, fade: fv };
          setPref({ ...pref(), N: v.N, mono: v.mono, bg: v.bg, fade: v.fade }); resolve(v); close();
        } }, t('Tamam'))));
  });
}
/** Altlıkları belgeye ekler; q: {path, scale, rotation, pages: [{page, wpt, hpt}], mono, bg, fade}. Dönüş: kimlikler */
export function insertUnderlays(ed, q, at) {
  const m = model() || ed.doc, props = ed.newEntityProps?.() || { layer: '0', colorIndex: 256 };
  const ents = layoutPages(q.pages, q.scale, q.rotation).map((p) => makePdfUnderlay({ path: q.path, key: freePdfKey(m, q.path, p.page), page: p.page, wpt: p.wpt, hpt: p.hpt, x: at[0] + p.x, y: at[1] + p.y, scale: q.scale, rotation: q.rotation, props, mono: q.mono, bg: q.bg })).filter(Boolean);
  for (const e of ents) e.fade = q.fade || 0;
  return ents.length ? ed.doc.addEntities(t('PDF altlığı ekle'), ents) : [];
}
const ringOf = (q, p, at) => { const w = (p.wpt / PT_IN) * q.scale, k = (p.hpt / PT_IN) * q.scale, c = Math.cos(q.rotation), s = Math.sin(q.rotation), x = at[0] + p.x, y = at[1] + p.y; return [[x, y], [x + w * c, y + w * s], [x + w * c - k * s, y + w * s + k * c], [x - k * s, y + k * c]]; };
function outline(ctx, r, pts) {
  ctx.save(); ctx.setLineDash([6, 4]); ctx.strokeStyle = '#00c8ff'; ctx.beginPath();
  pts.map(([x, y]) => r.toScreen(x, y)).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath(); ctx.stroke(); ctx.restore();
}
registerTool('pdfplace', (ed) => {
  const q = pending;
  pending = null;
  if (!q) return { prompt: t('Eklenecek PDF yok'), onPoint() { ed.finishTool(); }, finish() { ed.finishTool(); } };
  const lay = layoutPages(q.pages, q.scale, q.rotation);
  const put = (p) => { const ids = insertUnderlays(ed, q, p); ed.finishTool(ids.length ? tn('PDF altlığı eklendi: {name}, {n} sayfa', ids.length, { name: fileOf(q.path) }) + (q.bad?.length ? ' — ' + t('Sayfa okunamadı: {pages}', { pages: q.bad.join(', ') }) : '') : t('PDF altlığı eklenemedi')); };
  return {
    prompt: t('PDF altlığı — sol alt köşeyi belirtin (Enter: 0,0):'),
    onPoint: put, finish() { put([0, 0]); },
    preview(ctx, r, c) { if (c) for (const p of lay) outline(ctx, r, ringOf(q, p, c)); },
  };
});

// ---------------------------------------------------------------- seçim yardımcıları

const chosen = (ok) => { const ed = H().editor; return [...ed.sel].filter((id) => ok(ed.doc.items.get(id)?.e)); };
const needPdf = () => { const ids = chosen(isPdfUnderlay); if (!ids.length) msg(t('Önce bir PDF altlığı seçin (çerçevesine tıklayın)'), true); return ids; };

// ---------------------------------------------------------------- PDFADJUST / PDFLAYERS

async function adjust() {
  const ids = needPdf(), h = H(), doc = h.editor.doc, { h: el } = h;
  if (!ids.length) return;
  const e = doc.items.get(ids[0]).e;
  const r = await h.openDlg((form, resolve, close) => {
    const n = (v, a, b) => el('input', { type: 'number', min: String(a), max: String(b), step: '1', value: String(v) }), c = n(e.contrast ?? 100, 20, 100), f = n(e.fade ?? 0, 0, 80);
    const mono = el('input', { type: 'checkbox' }), bg = el('input', { type: 'checkbox' }); mono.checked = !!e._und?.mono; bg.checked = !!e._und?.bg;
    form.append(el('h2', {}, tn('PDF altlığı ayarı — {n} altlık', ids.length)),
      el('div', { class: 'prop-grid' }, el('label', {}, t('Karşıtlık (20–100, varsayılan 100)')), c, el('label', {}, t('Soldurma (0–80)')), f),
      el('label', { class: 'chk' }, bg, t('Renkleri zemine uydur (koyu zeminde siyah çizgi beyaz görünür)')), el('label', { class: 'chk' }, mono, t('Tek renk (gri tonlu)')),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: () => { c.value = '100'; f.value = '0'; mono.checked = false; bg.checked = true; } }, t('Sıfırla')),
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => {
          const vc = readField(c, t('Karşıtlık'), msg, { min: 20, max: 100, int: true }); if (vc == null) return;
          const vf = readField(f, t('Soldurma'), msg, { min: 0, max: 80, int: true }); if (vf == null) return;
          resolve({ c: vc, f: vf, mono: mono.checked, bg: bg.checked }); close();
        } }, t('Tamam'))));
  });
  if (!r) return;
  doc.modifyIds('PDFADJUST', ids.filter((id) => doc.items.has(id)), (x) => { x.contrast = r.c; x.fade = r.f; x._und = { ...x._und, mono: r.mono ? 1 : 0, bg: r.bg ? 1 : 0 }; });
  h.renderer?.request?.();
}
/** Pencere sonucu → imzalı liste: yalnız PDF'in kendi varsayılanından farklı katmanlar */
export const layerDiff = (layers, on) => layers.flatMap((g, i) => (on[i] === g.visible ? [] : [(on[i] ? '+' : '-') + g.name]));
async function layersDialog() {
  const ids = needPdf(), h = H(), doc = h.editor.doc, m = model(), { h: el } = h;
  if (!ids.length) return;
  const e = doc.items.get(ids[0]).e, rec = rasterState(m.blocks).files.get(underKey(e));
  if (rec?.st !== 'ok') { msg(t('PDF dosyası yüklenmemiş; Dış referanslar paletinden (XREF) gösterin'), true); return; }
  if (!rec.layers?.length) { msg(t('Bu PDF katman içermiyor')); return; }
  const cur = new Map(layOf(e).map((n) => [n.slice(1), n[0] === '+']));
  const r = await h.openDlg((form, resolve, close) => {
    const box = rec.layers.map((g) => { const c = el('input', { type: 'checkbox' }); c.checked = cur.get(g.name) ?? g.visible; return c; });
    const all = (v) => () => { for (const c of box) c.checked = v; };
    form.append(el('h2', {}, t('PDF katmanları — {name}', { name: fileOf(e._idef.path) })),
      el('div', { style: 'max-height:50vh;overflow:auto' }, ...rec.layers.map((g, i) => el('label', { class: 'chk' }, box[i], g.name))),
      el('div', { class: 'actions' },
        el('button', { class: 'btn', type: 'button', onclick: all(true) }, t('Tümünü aç')), el('button', { class: 'btn', type: 'button', onclick: all(false) }, t('Tümünü kapat')),
        el('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        el('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(box.map((c) => c.checked)); close(); } }, t('Tamam'))));
  });
  if (!r) return;
  const lay = layerDiff(rec.layers, r), same = ids.filter((id) => doc.items.get(id)?.e._idef?.path === e._idef.path);
  doc.modifyIds('PDFLAYERS', same, (x) => { x._und = { ...x._und, lay }; });
  if (same.length < ids.length) msg(tn('Katman seçimi yalnız {name} altlıklarına uygulandı; {n} altlık başka PDF\'i gösteriyor', ids.length - same.length, { name: fileOf(e._idef.path) }), true);
  h.renderer?.request?.();
}

// ---------------------------------------------------------------- altlıktan içe aktarma

/** Altlığın yeri → importPdfDoc seçenekleri; eğik ya da en–boyu farklı ölçeklenmiş / aynalanmışsa null */
export function importPreset(e, units) {
  const u = imgU(e), v = imgV(e), o = imgOrigin(e), k = Math.hypot(u.x, u.y);
  if (Math.hypot(v.x + u.y, v.y - u.x) > 1e-6 * k) return null;
  const out = { pages: String(pageOf(e)), scale: +((k * PT_IN * unitToMeter(units)) / 0.0254).toPrecision(12), origin: { x: o.x, y: o.y }, rotation: +((Math.atan2(u.y, u.x) * 180) / Math.PI).toFixed(10), layHide: layOf(e) };
  const r = clipOn(e) && !clipInverted(e) ? clipPixels(e) : null;
  if (r) { const X = r.map((p) => p[0] + 0.5), Y = r.map((p) => e.imageSize.y - p[1] - 0.5); out.clipBox = [Math.min(...X), Math.min(...Y), Math.max(...X), Math.max(...Y)]; }
  return out;
}
async function importUnder() {
  const ids = needPdf(), h = H(), m = model();
  if (!ids.length) return;
  if (ids.length > 1) { msg(tn('Bir seferde yalnız bir altlık seçin ({n} seçili)', ids.length), true); return; }
  const target = h.editor.doc, e = target.items.get(ids[0]).e, rec = rasterState(m.blocks).files.get(underKey(e)), units = spaceUnits(), pre = importPreset(e, units);
  if (rec?.st !== 'ok' || !rec.with) { msg(t('PDF dosyası yüklenmemiş; Dış referanslar paletinden (XREF) gösterin'), true); return; }
  if (!pre) { msg(t('Altlık aynalanmış ya da en ve boyda farklı ölçeklenmiş; çizgiye çevrilemez'), true); return; }
  const data = await rec.with((pdf) => pdf.getData()).catch(() => null);
  if (!data) { msg(t('PDF okunamadı: {name}', { name: fileOf(e._idef.path) }), true); return; }
  if (m !== model()) return; // okunurken başka çizime geçildi
  await runPdfImport(fileOf(e._idef.path), data, {}, { ...pre, units, model: m, target });
}

// ---------------------------------------------------------------- iki noktayla ölçekleme

/** p1–p2 arası gerçekte `real` olacak; align: doğru en yakın eksene (0/90°) oturtulur → {m, f, rot} | null */
export function calibration(p1, p2, real, align = false) {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1], d = Math.hypot(dx, dy);
  if (!(d > 0 && real > 0)) return null;
  const f = real / d, a = Math.atan2(dy, dx), rot = align ? Math.round(a / (Math.PI / 2)) * (Math.PI / 2) - a : 0, c = f * Math.cos(rot), s = f * Math.sin(rot);
  return { f, rot, m: [c, s, -s, c, p1[0] - c * p1[0] + s * p1[1], p1[1] - s * p1[0] - c * p1[1]] };
}
const isUnder = (e) => isRaster(e) || (e?.type === 'IMAGE' && !!e._src);
registerTool('underscale', (ed) => {
  let ids = chosen(isUnder), a = null, b = null, align = false, tl;
  const ttl = 'ALTLIKOLCEK', KW = [{ id: 'align', en: 'Align', tr: 'Hizala' }];
  const pick = () => toolPrompt(ed, tl, t('Ölçeklenecek altlığın çerçevesine tıklayın'), { title: ttl, onPoint(p) {
    const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => isUnder(it?.e));
    if (id == null) { ed.app.message(t('Altlık ya da resim bulunamadı'), true); return; }
    ids = [id]; first();
  } });
  const first = () => { a = null; toolPrompt(ed, tl, t('Uzunluğu bilinen ölçünün ilk noktasını belirtin'), { title: ttl, onPoint(p) { a = p; second(); } }); };
  const second = () => { b = null; toolPrompt(ed, tl, t('İkinci noktayı belirtin'), { title: ttl, onPoint(p) { if (!(Math.hypot(p[0] - a[0], p[1] - a[1]) > 0)) { ed.app.message(t('İki nokta aynı olamaz'), true); return; } b = p; ask(); } }); };
  const ask = () => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]); toolPrompt(ed, tl, t('Gerçek uzunluğu girin (şimdi {d})', { d: fmt(d) }), {
    title: ttl, inputKind: 'real', positive: true, keywords: KW,
    onKeyword() { align = !align; ed.app.message(align ? t('Ölçü doğrusu yatay ya da düşeye oturtulacak') : t('Dönüklük korunacak')); ask(); },
    onValue(v) {
      const c = calibration(a, b, v, align);
      if (!c) { ed.app.message(t('Uzunluk sıfırdan büyük olmalı'), true); return; }
      ed.doc.transformIds(t('Altlığı ölçekle ×{f}', { f: fmt(c.f) }), ids, c.m);
      ed.selectionChanged?.(); ed.finishTool(tn('{n} altlık ×{f} ölçeklendi', ids.length, { f: fmt(c.f) }));
    },
  }); };
  return promptTool(ed, {
    start(x) { tl = x; if (ids.length) first(); else pick(); },
    base: () => (b ? null : a),
    preview(ctx, r, c) { const q = b || c; if (a && q) outline(ctx, r, [a, q]); },
  });
});

registerCommand(['PDFATTACH', '-PDFATTACH', 'PDFALTLIK'], 'pdfattach');
registerCommand(['PDFCLIP', 'PDFKIRP'], 'imageclip');
registerCommand(['PDFADJUST', 'PDFAYAR'], 'pdfadjust');
registerCommand(['PDFLAYERS', 'ULAYERS', 'PDFKATMAN'], 'pdflayers');
registerCommand(['PDFALTLIKAL', 'PDFIMPORTUNDERLAY'], 'pdfunderimport');
registerCommand(['ALTLIKOLCEK', 'UNDERLAYSCALE', 'RESIMOLCEK'], 'underscale');
registerAction('pdfattach', () => attachPdf());
registerAction('pdfadjust', () => adjust());
registerAction('pdflayers', () => layersDialog());
registerAction('pdfunderimport', () => importUnder());
setPdfAttach(attachPdf);
registerMenuItem({ label: t('PDF altlığı ekle…'), kbd: 'PDFATTACH', run: () => H().editor.run('PDFATTACH') });
registerMenuItem({ label: t('Altlığı iki noktayla ölçekle'), kbd: 'ALTLIKOLCEK', run: () => H().editor.run('ALTLIKOLCEK') });
registerMenuItem({ label: t('PDF katmanları…'), kbd: 'PDFLAYERS', run: () => H().editor.run('PDFLAYERS') });
registerMenuItem({ label: t('PDF altlığı ayarı…'), kbd: 'PDFADJUST', run: () => H().editor.run('PDFADJUST') });
registerMenuItem({ label: t('PDF altlığını çizgiye çevir…'), kbd: 'PDFALTLIKAL', run: () => H().editor.run('PDFALTLIKAL') });
