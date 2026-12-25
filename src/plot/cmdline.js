// Ü4.3 (u4-plot): -PLOT komut satırı sırası (AutoCAD -PLOT) — saf mantık, DOM yok. Ayrıntı: docs/features/plot.md
// Adımlar AutoCAD sırasını izler; her adım Enter ile varsayılanı alır (betik / LISP için).
//   Hayır: pafta, sayfa ayarı adı, cihaz, [dosyaya yaz], [dosya adı], sayfa ayarına kaydet, çizdir
//   Evet:  pafta, cihaz, kâğıt, birim, yön, ters, alan [köşeler], ölçek, kaydırma, stil [tablo], kalınlık,
//          modelde: gölgeleme · paftada: kalınlığı ölçekle, önce kâğıt alanı, kâğıt nesnelerini gizle;
//          [dosyaya yaz], [dosya adı], sayfa ayarına kaydet, çizdir
// Dosya cihazlarında (PDF, SVG) "dosyaya yaz" sorulmaz, dosya adı doğrudan istenir ("DWG To PDF.pc3" gibi).
// AutoCAD'den farklar: docs/features/plot.md "-PLOT".
//
//   plotSteps()                          adım tanımları
//   nextStep(steps, state, from)         sıradaki uygulanabilir adımın indeksi (yoksa -1)
//   stepSpec(step, state, ctx)           {text, keywords, default, defaultText, inputKind}
//   applyAnswer(step, state, r, ctx)     r: readInput çıktısı ya da {type:'point', p}. Dönüş {ok} | {error} | {list: [..]}
import { t } from '../i18n.js';
import { normalizePageSetup, paperUnitMm } from './pagesetup.js';
import { PAPER_CATALOG, paperById, paperFromMediaName } from './papers.js';
import { deviceKind } from './devices.js';
import { parseScale, scaleN, formatN } from '../scalelist.js';

const YN = [{ key: 'Yes', tr: 'Evet' }, { key: 'No', tr: 'Hayır' }];
const isModel = (s) => !s.layout || s.layout === 'Model';
const toFileName = (s) => deviceKind(s.setup.device) === 'file' || s.toFile;
const unquote = (v) => String(v ?? '').trim().replace(/^"(.*)"$/, '$1').trim();
const yn = (r, d) => (r.type === 'enter' ? d : r.type === 'keyword' ? r.id === 'yes' : null);

/** -PLOT adımları. state: {detailed, layout, setup (normalize edilmiş), w0, toFile, file, save, proceed} */
export function plotSteps() {
  return [
    { key: 'detailed', spec: () => ({ text: t('Ayrıntılı yazdırma yapılandırması?'), keywords: YN, default: 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, false); if (v == null) return bad(); s.detailed = v; return ok(); } },
    { key: 'layout', spec: (s, c) => ({ text: t('Pafta adını girin ya da [?]'), defaultText: s.layout || c.layoutName || 'Model', inputKind: 'string', spaces: true }),
      apply: (s, r, c) => {
        if (r.type === 'enter') { s.layout = s.layout || c.layoutName || 'Model'; return ok(); }
        const v = unquote(r.value ?? r.text);
        const names = ['Model', ...(c.layouts || [])];
        if (v === '?') return { list: names };
        const hit = names.find((n) => n.toLocaleUpperCase('tr') === v.toLocaleUpperCase('tr'));
        if (!hit) return { error: t('"{v}" adlı pafta yok.', { v }) };
        s.layout = hit; if (s.onLayout) s.onLayout(hit); return ok();
      } },
    { key: 'pageSetup', when: (s) => !s.detailed, spec: (s) => ({ text: t('Sayfa ayarı adını girin ya da [?]'), defaultText: s.setup.name || '', inputKind: 'string', spaces: true }),
      apply: (s, r, c) => {
        if (r.type === 'enter') return ok();
        const v = unquote(r.value);
        const list = c.pageSetups || [];
        if (v === '?') return { list: list.map((x) => x.name) };
        const hit = list.find((x) => x.name.toLocaleUpperCase('tr') === v.toLocaleUpperCase('tr'));
        if (!hit) return { error: t('"{v}" adlı sayfa ayarı yok.', { v }) };
        s.setup = normalizePageSetup(hit); return ok();
      } },
    { key: 'device', spec: (s) => ({ text: t('Çıktı cihazı adını girin ya da [?]'), defaultText: s.setup.device, inputKind: 'string', spaces: true }),
      apply: (s, r, c) => {
        if (r.type === 'enter') return ok();
        const v = unquote(r.value);
        const ids = (c.devices || []).map((d) => d.id);
        if (v === '?') return { list: ids };
        const hit = ids.find((id) => id.toLowerCase() === v.toLowerCase() || id.toLowerCase() === ('printer:' + v).toLowerCase()) || (/pdf[^\\/]*\.pc3$/i.test(v) ? 'pdf' : null); // "DWG To PDF.pc3" → VoltCAD PDF
        if (!hit) return { error: t('"{v}" cihazı bulunamadı.', { v }) };
        s.setup.device = hit; return ok();
      } },
    // kenar boşlukları kâğıdındır: başka kâğıt seçilince eskisininki kalmaz (PUBLISH overrideSetup gibi)
    { key: 'paper', when: (s) => s.detailed, spec: (s) => ({ text: t('Kâğıt boyutunu girin ya da [?]'), defaultText: s.setup.paper, inputKind: 'string', spaces: true }),
      apply: (s, r) => {
        if (r.type === 'enter') return ok();
        const v = unquote(r.value);
        if (v === '?') return { list: PAPER_CATALOG.map((p) => `${p.id} — ${p.label}`) };
        const m = /^(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)$/i.exec(v);
        if (m) { const custom = [+m[1].replace(',', '.'), +m[2].replace(',', '.')]; if (!paperById('CUSTOM', custom)) return { error: t('Özel kâğıt ölçüsü geçersiz.') }; setPaper(s.setup, 'CUSTOM', custom); return ok(); }
        const id = v.toUpperCase().replace(/^ISO[\s_]+/, '').replace(/\s+/g, '_');
        const media = paperById(id) ? null : paperFromMediaName(v.replace(/\s+/g, '_')); // "ISO full bleed A3 (420.00 x 297.00 MM)"
        if (media && paperById(media.id, media.custom)) { setPaper(s.setup, media.id, media.custom || null); return ok(); }
        if (!paperById(id)) return { error: t('"{v}" kâğıt boyutu yok.', { v }) };
        setPaper(s.setup, id, null); return ok();
      } },
    { key: 'units', when: (s) => s.detailed, spec: (s) => ({ text: t('Kâğıt birimi'), keywords: [{ key: 'Inches', tr: 'İnç' }, { key: 'Millimeters', tr: 'Milimetre' }], default: s.setup.units === 'in' ? 'inches' : 'millimeters', inputKind: 'keyword' }),
      apply: (s, r) => { if (r.type === 'enter') return ok(); if (r.type !== 'keyword') return bad(); s.setup.units = r.id === 'inches' ? 'in' : 'mm'; return ok(); } },
    { key: 'orient', when: (s) => s.detailed, spec: (s) => ({ text: t('Çizim yönü'), keywords: [{ key: 'Portrait', tr: 'Dikey' }, { key: 'Landscape', tr: 'Yatay' }], default: s.setup.landscape ? 'landscape' : 'portrait', inputKind: 'keyword' }),
      apply: (s, r) => { if (r.type === 'enter') return ok(); if (r.type !== 'keyword') return bad(); s.setup.landscape = r.id === 'landscape'; return ok(); } },
    { key: 'upside', when: (s) => s.detailed, spec: (s) => ({ text: t('Ters çevrilmiş yazdır?'), keywords: YN, default: s.setup.upsideDown ? 'yes' : 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, s.setup.upsideDown); if (v == null) return bad(); s.setup.upsideDown = v; return ok(); } },
    { key: 'area', when: (s) => s.detailed, spec: (s) => ({ text: t('Yazdırma alanı'), keywords: areaKw(s), default: s.setup.area, inputKind: 'keyword' }),
      apply: (s, r) => { if (r.type === 'enter') return ok(); if (r.type !== 'keyword') return bad(); s.setup.area = r.id; return ok(); } },
    { key: 'win0', when: (s) => s.detailed && s.setup.area === 'window', spec: (s) => ({ text: t('Sol alt köşeyi belirtin'), defaultText: (s.setup.window || [0, 0]).slice(0, 2).join(','), inputKind: 'point' }),
      apply: (s, r) => { const p = r.type === 'enter' ? (s.setup.window || [0, 0]).slice(0, 2) : pointOf(r); if (!p) return { error: t('Nokta gerekli.') }; s.w0 = p; return ok(); } },
    { key: 'win1', when: (s) => s.detailed && s.setup.area === 'window', spec: (s) => ({ text: t('Sağ üst köşeyi belirtin'), defaultText: s.setup.window ? s.setup.window.slice(2).join(',') : undefined, inputKind: 'point' }),
      apply: (s, r) => {
        const p = r.type === 'enter' && s.setup.window ? s.setup.window.slice(2) : pointOf(r); if (!p || !s.w0) return { error: t('Nokta gerekli.') };
        const w = [Math.min(s.w0[0], p[0]), Math.min(s.w0[1], p[1]), Math.max(s.w0[0], p[0]), Math.max(s.w0[1], p[1])];
        if (!(w[2] > w[0] && w[3] > w[1])) return { error: t('Pencere boş olamaz.') };
        s.setup.window = w; return ok();
      } },
    { key: 'scale', when: (s) => s.detailed, spec: (s) => ({ text: t('Yazdırma ölçeği (gerçek ölçek 1:50 ya da kâğıt birimi=çizim birimi)'), keywords: [{ key: 'Fit', tr: 'Sığdır' }], defaultText: s.setup.scale === 'fit' ? undefined : formatN(s.setup.scale), default: s.setup.scale === 'fit' ? 'fit' : undefined, inputKind: 'string' }),
      apply: (s, r, c) => {
        if (r.type === 'enter') return ok();
        if (r.type === 'keyword') { s.setup.scale = 'fit'; return ok(); }
        const v = String(r.value ?? '').trim(), p = parseScale(v);
        if (!p) return { error: t('Ölçek geçersiz (ör. 1:50, 1=100, 2:1 ya da Sığdır).') };
        // "1=50" AutoCAD gibi kâğıt birimi = çizim birimi; "1:50" gerçek ölçek (mm çizimde ikisi aynı)
        s.setup.scale = scaleN(p) * (v.includes('=') && isModel(s) && c.unitMm > 0 ? c.unitMm / paperUnitMm(s.setup) : 1); return ok();
      } },
    { key: 'offset', when: (s) => s.detailed, spec: (s) => ({ text: t('Yazdırma kaydırması (x,y mm)'), keywords: [{ key: 'Center', tr: 'Ortala' }], default: s.setup.center ? 'center' : undefined, defaultText: s.setup.center ? undefined : `${s.setup.offset[0]},${s.setup.offset[1]}`, inputKind: 'string' }),
      apply: (s, r) => {
        if (r.type === 'enter') return ok();
        if (r.type === 'keyword') { s.setup.center = true; return ok(); }
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(r.value ?? ''));
        if (!m) return { error: t('Kaydırma "x,y" biçiminde olmalı (mm) ya da Ortala.') };
        s.setup.center = false; s.setup.offset = [+m[1], +m[2]]; return ok();
      } },
    { key: 'styles', when: (s) => s.detailed, spec: (s) => ({ text: t('Çizim stilleriyle yazdır?'), keywords: YN, default: s.setup.plotStyles ? 'yes' : 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, s.setup.plotStyles); if (v == null) return bad(); s.setup.plotStyles = v; return ok(); } },
    { key: 'styleTable', when: (s) => s.detailed && s.setup.plotStyles, spec: (s) => ({ text: t('Çizim stili tablosu adını girin ya da [?] (. = yok)'), defaultText: s.setup.styleTable || '.', inputKind: 'string', spaces: true }),
      apply: (s, r, c) => {
        if (r.type === 'enter') return ok();
        const v = unquote(r.value);
        const names = c.styleTables || ['monochrome.ctb', 'grayscale.ctb'];
        if (v === '?') return { list: names };
        if (v === '.') { s.setup.styleTable = ''; return ok(); }
        const hit = names.find((n) => n.toLowerCase() === v.toLowerCase());
        if (!hit) return { error: t('"{v}" çizim stili tablosu yok.', { v }) };
        s.setup.styleTable = hit; return ok();
      } },
    { key: 'lw', when: (s) => s.detailed, spec: (s) => ({ text: t('Çizgi kalınlıklarıyla yazdır?'), keywords: YN, default: s.setup.plotLw ? 'yes' : 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, s.setup.plotLw); if (v == null) return bad(); s.setup.plotLw = v; return ok(); } },
    { key: 'shade', when: (s) => s.detailed && isModel(s), spec: (s) => ({ text: t('Gölgeli yazdırma ayarı'), keywords: [{ key: 'As displayed', tr: 'Ekrandaki gibi' }, { key: 'Wireframe', tr: 'Tel kafes' }, { key: 'Hidden', tr: 'Gizli çizgi' }, { key: 'Rendered', tr: 'Render' }], default: s.setup.shade.toLowerCase(), inputKind: 'keyword' }),
      apply: (s, r) => { if (r.type === 'enter') return ok(); if (r.type !== 'keyword') return bad(); s.setup.shade = { asdisplayed: 'asDisplayed', wireframe: 'wireframe', hidden: 'hidden', rendered: 'rendered' }[r.id] || 'asDisplayed'; return ok(); } },
    { key: 'lwScale', when: (s) => s.detailed && !isModel(s), spec: (s) => ({ text: t('Çizgi kalınlıklarını ölçekle?'), keywords: YN, default: s.setup.lwScale ? 'yes' : 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, s.setup.lwScale); if (v == null) return bad(); s.setup.lwScale = v; return ok(); } },
    { key: 'psFirst', when: (s) => s.detailed && !isModel(s), spec: (s) => ({ text: t('Önce kâğıt alanı yazdırılsın mı?'), keywords: YN, default: s.setup.paperspaceLast ? 'no' : 'yes', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, !s.setup.paperspaceLast); if (v == null) return bad(); s.setup.paperspaceLast = !v; return ok(); } },
    { key: 'hidePs', when: (s) => s.detailed && !isModel(s), spec: (s) => ({ text: t('Kâğıt alanı nesneleri gizlensin mi?'), keywords: YN, default: s.setup.hidePaperspace ? 'yes' : 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, s.setup.hidePaperspace); if (v == null) return bad(); s.setup.hidePaperspace = v; return ok(); } },
    { key: 'toFile', when: (s) => deviceKind(s.setup.device) !== 'file', spec: () => ({ text: t('Çıktı dosyaya yazılsın mı?'), keywords: YN, default: 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, false); if (v == null) return bad(); s.toFile = v; return ok(); } },
    { key: 'fileName', when: toFileName, spec: (s, c) => ({ text: t('Dosya adını girin'), defaultText: c.defaultFile?.(s.setup) || '', inputKind: 'string', spaces: true }),
      apply: (s, r) => {
        if (r.type === 'enter') { s.file = null; return ok(); }
        const v = unquote(r.value);
        if (!v || /[\u0000-\u001f<>|?*"]/.test(v) || /[\\/]$/.test(v)) return { error: t('Dosya adı geçersiz.') };
        const ext = s.setup.device === 'svg' ? '.svg' : '.pdf';
        s.file = v.toLowerCase().endsWith(ext) ? v : v + ext; return ok();
      } },
    { key: 'save', spec: () => ({ text: t('Sayfa ayarı değişiklikleri kaydedilsin mi?'), keywords: YN, default: 'no', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, false); if (v == null) return bad(); s.save = v; return ok(); } },
    { key: 'proceed', spec: () => ({ text: t('Yazdırma yapılsın mı?'), keywords: YN, default: 'yes', inputKind: 'keyword' }),
      apply: (s, r) => { const v = yn(r, true); if (v == null) return bad(); s.proceed = v; return ok(); } },
  ];
}
const setPaper = (o, paper, custom) => { if (o.paper !== paper || String(o.custom || '') !== String(custom || '')) o.margins = null; o.paper = paper; o.custom = custom; };
const ok = () => ({ ok: true });
const bad = () => ({ error: t('Geçersiz seçenek anahtar sözcüğü.') });
const pointOf = (r) => (r.type === 'point' && Array.isArray(r.p) ? r.p : r.type === 'other' || r.type === 'value' ? parsePt(r.text ?? r.value) : null);
const parsePt = (s) => { const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(s ?? '')); return m ? [+m[1], +m[2]] : null; };
function areaKw(s) {
  const k = [{ key: 'Display', tr: 'Ekran', id: 'display' }, { key: 'Extents', tr: 'Tümü', id: 'extents' }, { key: 'Limits', tr: 'Sınırlar', id: 'limits' }, { key: 'Window', tr: 'Pencere', id: 'window' }];
  if (s.layout && s.layout !== 'Model') k.push({ key: 'lAyout', tr: 'pAfta', id: 'layout' });
  return k;
}

/** İlk durum: geçerli sayfa ayarından */
export function initialState(setup, layoutName) {
  return { detailed: false, layout: layoutName || 'Model', setup: normalizePageSetup(setup), w0: null, toFile: false, file: null, save: false, proceed: false };
}
export function nextStep(steps, state, from = 0) {
  for (let i = from; i < steps.length; i++) if (!steps[i].when || steps[i].when(state)) return i;
  return -1;
}
export function stepSpec(step, state, ctx = {}) { return step.spec(state, ctx); }
export function applyAnswer(step, state, r, ctx = {}) {
  const res = step.apply(state, r, ctx);
  if (res?.ok) state.setup = normalizePageSetup(state.setup);
  return res;
}
