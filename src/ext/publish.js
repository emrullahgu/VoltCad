// PUBLISH / YAYINLA diyaloğu (Ü4.6). Saf mantık: src/plot/publish.js · PDF: src/pdf.js · font: src/ttf.js
// Ayrıntı: docs/features/publish.md
//
// AutoCAD "Publish" karşılığı: sayfa listesi (geçerli çizimin Model/paftaları + eklenen başka DWG/DXF çizimleri), sayfa
// başına kâğıt / yön / ölçek, sıra, tek çok sayfalı PDF ya da sayfa başına ayrı PDF (ZIP), PDF katmanları (OCG),
// saydamlık, IMAGE çıktısı, Unicode yazı tipi gömme, yer imleri ve PDF üst bilgisi. DSD (yayın listesi) içe/dışa aktarma.
// Ağ erişimi yok: her şey bu cihazda üretilir; sistem yazı tipi yalnız okunur (electron/ipc/fonts.cjs).
import { registerCommand, registerAction, registerExportItem, getHost, extData, registerLayoutRename, registry as EXT } from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import { t, tc } from '../i18n.js';
import { currentPath } from '../checkout.js';
import { fileLoss, noticeLoss } from './openguard.js';
import { liveViewRect, plotDate, plotNotes, loadPageSetups } from './plot.js';
import { plotPdfMulti, plotHooks } from '../pdf.js';
import { systemFonts, readSystemFont, fontFromBytes, autoFonts, embedAll, resolveImage, resetAutoFont, FONT_PREF } from './plotfont.js'; // r5-plot: yazı tipi seçimi PLOT ile ortak
import { fallbackFonts } from '../plot/basefont.js';
import { docPageSetups, isModelSetup } from '../plot/pagesetup.js';
import { CadDocument } from '../document.js';
import { contentLoadSteps, loadQuiet } from '../quietload.js';
import { fnv1a, xrefBlocks } from '../xref.js';
import { rasterEntities } from '../raster/image.js';
import { IMAGES_LOST, imageNames } from '../raster/lostnote.js';
import {
  sheetsForDoc, moveSheet, publishJob, toDsd, parseDsd, parseDsdOptions, normalizeSetup, normalizeOptions, serializeList,
  docIdentity, sameIdentity, restoreForDoc, webFileKey, fileOfKey, uniqueGroups, jobChars, missingOf, PAPER_KEYS, DEFAULT_SETUP,
} from '../plot/publish.js';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';

const H = () => getHost();
const desk = () => (typeof window !== 'undefined' && window.desktop ? window.desktop : null);

// oturum durumu: eklenen çizimler (anahtar → {doc, hash?, path?, xrefs?: bulunamayan dış referanslar, images?: gösterilemeyen resim ve PDF altlıkları}; path'i olan her yayında
// diskten yeniden okunur) ve yazı tipi (font: kullanıcının bu oturumda seçtiği)
const S = { docs: new Map(), font: null /* {font: TrueTypeFont, label} */, fontKey: null };

registerCommand(['PUBLISH', 'YAYINLA'], 'publish');
registerAction('publish', () => { openPublish(); });
registerExportItem({ label: t('Yayınla (PUBLISH): çok sayfalı PDF…'), kbd: 'PUBLISH', run: () => H()?.editor?.run('publish') });

// ---------------------------------------------------------------- yardımcılar

const baseOf = (n) => fileOfKey(n).replace(/^.*[\\/]/, '').replace(/\.(dwg|dxf|vcad)$/i, '') || 'Drawing1';
// Proje verisi (panelProject.ext) DWG/DXF açılışında sıfırlanmaz: liste ve PDF bilgileri doc kimliğiyle saklanır
// (plot/publish.js restoreForDoc). options / setup (çıktı türü, siyah-beyaz…) çizime değil kullanıcıya ait son tercihtir.
function state() {
  const st = extData('publish', { list: [], options: {}, meta: {}, setup: {} });
  return st;
}
registerExtBlank('publish', state);
/** Yeniden adlandırılan paftanın satırı (dahil, ayar, sıra) korunur; o adla kalmış silinmiş pafta satırı düşer */
const dropped = new WeakMap(); // belge → Map(ad → düşen satırlar): ad geri alınırsa silinmiş paftanın satırı da döner
registerLayoutRename((doc, from, to) => {
  const host = H(), st = host?.project?.()?.ext?.publish;
  if (!st || doc !== host.modelDoc || !Array.isArray(st.list)) return;
  const name = host.app?.fileName || doc.name || 'Drawing1', base = baseOf(name);
  if (!sameIdentity(st.doc, docIdentity(doc, { path: curPath(), name }))) return;
  const own = (s, n) => s.src !== 'file' && s.layout === n;
  if (!dropped.has(doc)) dropped.set(doc, new Map());
  const keep = dropped.get(doc), out = st.list.filter((s) => own(s, to)), back = keep.get(from);
  keep.delete(from);
  if (out.length) keep.set(to, { rows: out, at: st.list.indexOf(out[0]) });
  st.list = st.list.filter((s) => !own(s, to)).map((s) => (own(s, from) ? { ...s, layout: to, label: s.label === `${base}-${from}` ? `${base}-${to}` : s.label } : s));
  if (Array.isArray(st.known)) st.known = [...new Set(st.known.map((n) => (String(n) === from ? to : n)))];
  if (back) { st.list.splice(back.at, 0, ...back.rows); if (Array.isArray(st.known)) st.known.push(from); }
});
const curPath = () => currentPath(H()?.app);
async function pickFile(accept, filters) {
  const dk = desk();
  if (dk?.openFile) { const r = await dk.openFile(filters); return r ? { name: r.name, path: r.path || null, data: r.data } : null; }
  if (typeof document === 'undefined') return null;
  return new Promise((res) => {
    const i = document.createElement('input');
    i.type = 'file'; i.accept = accept;
    i.onchange = async () => { const f = i.files?.[0]; res(f ? { name: f.name, path: null, data: await f.arrayBuffer() } : null); };
    i.click();
  });
}
const toBytes = (d) => (d instanceof Uint8Array ? d : d instanceof ArrayBuffer ? new Uint8Array(d) : typeof d === 'string' ? new TextEncoder().encode(d) : new Uint8Array(0));

/** Ek çizimin içerik adımları: ortak saf adımlar + yalnız belgeye dokunan geometri tamamlayıcıları */
async function publishLoadSteps() {
  const steps = await contentLoadSteps();
  if (EXT.loadRasterVars) steps.push(EXT.loadRasterVars);
  const opt = async (imp, pick) => { try { const fn = pick(await imp()); if (fn) steps.push(fn); } catch (err) { console.warn('PUBLISH: yükleme adımı', err?.message); } };
  await opt(() => import('./solid3d.js'), (m) => (db, d) => m.restoreSolids(db, d));
  await opt(() => import('./acis3d.js'), (m) => (db, d) => m.rebuildAcisPrims(d));
  await opt(() => import('./annot.js'), (m) => (db, d) => { m.afterLoad(d); });
  await opt(() => import('../fields.js'), (m) => (db, d) => m.restoreFieldsFromDxf(d));
  await opt(() => import('./annoscale.js'), (m) => (db, d) => { m.afterDxfLoad(d); });
  steps.push(loadPageSetups); // paftanın kendi sayfa ayarı ve adlandırılmış ayarlar
  return steps;
}
/**
 * DWG/DXF dosyasını ayrı belge olarak yükler. Genel yükleme kancaları çalışmaz (src/quietload.js): geçerli çizim, standart
 * izleyicisi ve son yükleme özetleri etkilenmez. Dış referanslar, resimler ve PDF altlıkları çizimin kendi klasörüne göre bulunur.
 * @returns {Promise<{doc: CadDocument, xrefs: string[], images: string[], linked: boolean}>} xrefs / images: bulunamayan dış referanslar / gösterilemeyen altlıklar;
 *   linked: başka dosyaya bağlı
 */
async function loadDrawing(f) {
  const app = H()?.app;
  if (/\.vcad$/i.test(f.name)) throw new Error(t('VoltCAD projesi (.vcad) başka bir çizimin yayın listesine eklenemez; dosya sağlam. Projeyi açıp kendi sekmesinde yayınlayın ya da DXF / DWG olarak kaydedip o dosyayı ekleyin.'));
  if (!app?.parseCad) throw new Error(t('DWG / DXF okuyucu hazır değil; programı yeniden başlatın'));
  const buf = f.data instanceof ArrayBuffer ? f.data.slice(0) : toBytes(f.data).slice().buffer;
  const res = await app.parseCad(f.name, buf);
  const d = new CadDocument();
  loadQuiet(d, res.db, f.name, await publishLoadSteps());
  d._fieldFile = { name: f.name, path: f.path || null }; // alanlar (dosya adı) geçerli çizime göre değil bu dosyaya göre
  let xrefs = [];
  try { xrefs = await EXT.resolveXrefsOf(d, res.db, f.path || null); } catch (err) { console.warn('PUBLISH: dış referans', f.name, err); }
  const images = await imagesOf(d, f.path || null);
  return { doc: d, xrefs, images, loss: fileLoss(f.name, res.db), linked: xrefBlocks(d).size > 0 || !rasterEntities(d).next().done };
}
/** Resim ve PDF altlıkları çıktıdan önce yüklenir (sayfa kapsamı PDF'in boyuna da bağlıdır). Dönüş: gösterilemeyenler (sheets verilirse yalnız o sayfalarda). path: açık sekme olmayan çizimin yolu */
async function imagesOf(doc, path, sheets) {
  try { return (await EXT.imagesReady?.(doc, path, sheets)) || []; } catch (err) { console.warn('PUBLISH: resimler', doc?.name, err); return []; }
}
/** Seçilen dosyayı oturum listesine koyar; dönüş: anahtar (masaüstü: yol, web: ad + içerik özeti) */
async function addFile(fl) {
  const hash = fnv1a(toBytes(fl.data));
  const key = fl.path || webFileKey(fl.name, hash);
  // dosya aynıysa yeniden ayrıştırılmaz; dış referanslı / altlıklı çizimde bağlı dosyalar değişmiş olabilir → her seferinde yüklenir
  const old = S.docs.get(key);
  if (!old || old.hash !== hash || old.linked) {
    S.docs.set(key, { ...(await loadDrawing(fl)), hash, path: fl.path || null });
    if (old && !old.live) EXT.dropImages?.(old.doc);
  }
  return key;
}
/**
 * Listedeki başka çizim: {doc, xrefs, stale?} | null. fresh: diskteki dosya yeniden okunur (AutoCAD PUBLISH gibi kayıtlı son hâl
 * basılır); içerik özeti aynıysa yeniden ayrıştırılmaz. Dosya artık okunamıyorsa oturumdaki kopya stale işaretiyle döner.
 */
async function docForFile(file, { fresh = false } = {}) {
  const had = S.docs.get(file) || null;
  if (had && (!fresh || had.live)) return had;
  const path = had ? had.path : /[\\/]/.test(file) ? file : null;
  const dk = desk();
  if (dk?.openPath && path) {
    try {
      const r = await dk.openPath(path);
      if (r?.data) { await addFile({ name: r.name || baseOf(file), path: file, data: r.data }); return S.docs.get(file); }
    } catch (err) { console.warn('PUBLISH: çizim okunamadı', file, err); }
    return had ? { ...had, stale: true } : null;
  }
  return had;
}

/** Sayfa uyarıları; aynı uyarı bir kez, sayfa adlarıyla */
function noteLines(notes) {
  const by = new Map();
  for (const n of notes) for (const m of plotNotes(n, n)) by.set(m, [...(by.get(m) || []), n.label]);
  return [...by].map(([m, l]) => `${l.join(', ')}: ${m}`);
}

// ---------------------------------------------------------------- yayınlama

/**
 * Listeyi yayınlar. Dönüş: {pages, skipped, file, font: gömülen yazı tipi adı | null, missing: "?" basılan karakterler,
 * notes: kullanılamayan çizim alanı uyarıları, xrefs: ek çizimlerde bulunamayan dış referanslar ["çizim: ad"], images: içeriksiz basılan resim ve PDF altlıkları, stale: diskten yeniden okunamayan çizimler}
 */
export async function runPublish(list, { options = {}, meta = {}, global = {}, title } = {}) {
  const host = H();
  const opt = normalizeOptions(options);
  const curName = host.app?.fileName || host.modelDoc?.name || 'Drawing1';
  const inc = list.filter((s) => s.include);
  if (!inc.length) throw new Error(t('Yayınlanacak sayfa yok'));
  const keyOf = (s) => (s.src === 'file' ? s.file : `./${curName}`); // geçerli çizim, aynı adlı ek çizimden ayrı grup
  const loaded = new Map(); // her çizim yayın başına bir kez okunur
  for (const s of inc) if (s.src === 'file' && !loaded.has(s.file)) loaded.set(s.file, await docForFile(s.file, { fresh: true }));
  const imgs = [], seen = new Set();
  for (const s of inc) {
    const d = s.src === 'file' ? loaded.get(s.file) : { doc: host.modelDoc, live: true };
    if (!d?.doc || seen.has(d.doc)) continue;
    seen.add(d.doc);
    const own = inc.filter((x) => (x.src === 'file') === (s.src === 'file') && (s.src !== 'file' || x.file === s.file)).map((x) => x.layout ?? null);
    imgs.push(...(await imagesOf(d.doc, d.live ? undefined : d.path || null, own)).map((n) => `${baseOf(s.src === 'file' ? s.file : curName)}: ${n}`));
  }
  const groups = uniqueGroups(inc.map(keyOf));
  const entries = inc.map((s) => {
    const setup = normalizeSetup({ ...s.setup, mono: global.mono ?? DEFAULT_SETUP.mono, useLw: global.useLw ?? DEFAULT_SETUP.useLw, lineMm: global.lineMm ?? DEFAULT_SETUP.lineMm });
    return { sheet: { ...s, setup }, doc: s.src === 'file' ? loaded.get(s.file)?.doc || null : host.modelDoc, group: groups.get(keyOf(s)),
      viewRect: s.src === 'file' ? null : liveViewRect(host, s.layout), titleInfo: { ...plotDate(), drawing: baseOf(s.src === 'file' ? s.file : curName) } }; // PLOT ile aynı ekran alanı ve antet
  });
  const job = publishJob(entries, { options: opt, resolveImage, meta: { title: title || baseOf(curName), ...meta } });
  if (!job.pages.length) throw new Error(t('Hiçbir sayfa yazdırılamadı (paftalar bulunamadı)'));
  // yazı tipi: sayfalar belli olduktan sonra, gerçekten gereken karakterlere göre seçilir
  for (const pg of job.pages) plotHooks(pg.doc, pg.opts);
  const needed = jobChars(job.pages);
  let chosen = [], missing = needed;
  if (opt.fontMode !== 'off') {
    chosen = S.font ? [S.font] : [];
    const left = new Set(missingOf(chosen.map((x) => x.font), needed));
    if (desk()?.call && (left.size || (!S.font && opt.fontMode === 'always'))) chosen = [...chosen, ...await autoFonts(left)]; // seçilen yazı tipinde olmayanlar başkasıyla
    missing = missingOf(chosen.map((x) => x.font), needed);
    if (!chosen.length) for (const pg of job.pages) pg.opts.fontMode = 'auto'; // seçilebilen yazı tipi yok: Latin yazılar temel yazı tipiyle kalır
  }
  // sistem yazı tiplerinde olmayanlar (web'de hepsi) PLOT'taki gibi gömülü Liberation, sonra tuval ile
  const rest = missing, more = () => (opt.fontMode === 'off' ? { fonts: [], missing: rest } : fallbackFonts(rest));
  const newFont = async (m = null) => { const l = [...embedAll(chosen), ...(m || await more()).fonts]; return l.length ? l : null; };
  const extra = await more(), ef = await newFont(extra);
  missing = [...extra.missing].filter((ch) => !needed.drawn.has(ch));
  let embedded = false;
  const docTitle = String(meta.title || title || baseOf(curName));
  const pdfMeta = { author: meta.author || '', subject: meta.subject || '', keywords: meta.keywords || '', creator: job.meta.creator, created: job.meta.created };
  let file;
  if (opt.output === 'single') {
    for (const pg of job.pages) pg.opts.font = ef;
    const bytes = await plotPdfMulti(job.pages, docTitle, { outline: job.outline, meta: pdfMeta });
    embedded = !!ef?.some((f) => f.used.size);
    file = await host.saveBlob(`${baseOf(curName)}_yayin.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } else {
    const files = {};
    for (let i = 0; i < job.pages.length; i++) {
      const pg = job.pages[i];
      const own = await newFont(); // her PDF yalnız kendi gliflerini gömer
      files[job.files[i]] = await plotPdfMulti([{ ...pg, opts: { ...pg.opts, font: own } }], job.files[i].replace(/\.pdf$/, ''), { meta: pdfMeta });
      if (own?.some((f) => f.used.size)) embedded = true;
    }
    const zip = zipSync(files, { level: 0 });
    file = await host.saveBlob(`${baseOf(curName)}_yayin.zip`, new Blob([zip], { type: 'application/zip' }), 'application/zip', [{ name: 'ZIP', extensions: ['zip'] }]);
  }
  const xrefs = [], stale = [], loss = [];
  for (const [k, d] of loaded) {
    if (d?.xrefs?.length) xrefs.push(...d.xrefs.map((n) => `${baseOf(k)}: ${n}`));
    if (d?.stale) stale.push(baseOf(k));
    if (d?.loss?.length) loss.push(...d.loss);
  }
  return { pages: job.pages.length, skipped: job.skipped, file, font: embedded && chosen.length ? chosen.map((x) => x.label).join(', ') : null, missing: missing.join(''), xrefs, images: opt.images === false ? [] : imgs, stale, stylesMissing: job.stylesMissing, setupsMissing: job.setupsMissing, notes: [...[EXT.staleDrawing?.()].filter(Boolean), ...noteLines(job.notes)], loss };

}

// ---------------------------------------------------------------- diyalog

async function openPublish() {
  const host = H();
  if (!host?.openDlg) return;
  const st = state();
  const cur = host.modelDoc;
  const curName = host.app?.fileName || cur?.name || 'Drawing1';
  let options = normalizeOptions(st.options);
  const ident = docIdentity(cur, { path: curPath(), name: curName });
  const restored = restoreForDoc(st, ident, cur, { includeModel: options.includeModel, name: curName });
  let list = restored.list;
  const meta = { title: '', author: '', subject: '', keywords: '', ...restored.meta };
  if (restored.added.length) host.toast(t('Listeye yeni paftalar eklendi: {list}', { list: restored.added.join(', ') }));
  const global = { mono: true, useLw: true, lineMm: 0.18, ...(st.setup || {}) };
  const sysFonts = await systemFonts();
  const { h } = host;
  const dlgEl = host.$?.('#dlg');
  dlgEl?.classList.add('wide');

  await host.openDlg((f, resolve, close) => {
    const body = h('tbody');
    const info = h('p', { class: 'muted', style: 'margin:4px 0' });
    const fontInfo = h('span', { class: 'muted' });
    const persist = () => { st.doc = ident; st.known = (cur?.layouts || []).map((L) => String(L.name)); st.list = serializeList(list); st.options = options; st.meta = { ...meta }; st.setup = { ...global }; };
    const refreshFont = () => { fontInfo.textContent = S.font ? t('Gömülecek: {name}', { name: S.font.label }) : desk()?.call ? t('Otomatik (sistem yazı tipi)') : t('Otomatik'); };
    const render = () => {
      body.replaceChildren(...list.map((s, i) => {
        const su = normalizeSetup(s.setup), set = (p) => { s.setup = normalizeSetup({ ...s.setup, ...p }); }; // önceki seçimler korunur
        const sel = (vals, cur, on) => h('select', { style: 'width:auto', onchange: (e) => on(e.target.value) }, ...vals.map(([v, l]) => h('option', { value: v, selected: String(cur) === String(v) }, l)));
        const scaleSel = sel([['auto', t('Otomatik')], ['fit', tc('kâğıt', 'Sığdır')], ['1', '1:1'], ['2', '1:2'], ['5', '1:5'], ['10', '1:10'], ['20', '1:20'], ['50', '1:50'], ['100', '1:100'], ['200', '1:200'], ['500', '1:500'], ['1000', '1:1000']]
          .concat(typeof su.scale === 'number' && ![1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].includes(su.scale) ? [[String(su.scale), `1:${su.scale}`]] : []), su.scale, (v) => { set({ scale: v === 'auto' || v === 'fit' ? v : +v }); });
        const missing = s.src === 'file' && !S.docs.has(s.file);
        const names = Object.entries(docPageSetups(s.src === 'file' ? S.docs.get(s.file)?.doc : cur).named).filter(([, x]) => isModelSetup(x) === (s.layout == null)).map(([k]) => k);
        if (su.named && !names.includes(su.named)) names.push(su.named);
        const setupSel = sel([['', t('<Paftanın ayarı>')], ...names.map((k) => [k, k])], su.named || '', (v) => { set({ named: v }); });
        return h('tr', { style: missing ? 'opacity:max(.6, var(--dim-min))' : '' },
          h('td', {}, h('input', { type: 'checkbox', checked: !!s.include, title: t('Yayınlanır'), onchange: (e) => { s.include = e.target.checked; } })),
          h('td', {}, h('input', { type: 'text', value: s.label, style: 'width:100%', 'aria-label': t('Sayfa adı'), oninput: (e) => { s.label = e.target.value.slice(0, 200); } })),
          h('td', { title: s.src === 'file' ? fileOfKey(s.file) : curName }, `${s.src === 'file' ? baseOf(s.file) : baseOf(curName)}${missing ? ' ⚠' : ''} · ${s.layout == null ? tc('sekme', 'Model') : s.layout}`),
          h('td', {}, setupSel),
          h('td', {}, sel(PAPER_KEYS.map((k) => [k, k === 'auto' ? t('Otomatik') : k]), su.paper, (v) => { set({ paper: v }); })),
          h('td', {}, sel([['auto', t('Otomatik')], ['landscape', tc('kağıt yönü', 'Yatay')], ['portrait', tc('kağıt yönü', 'Dikey')]], su.orient, (v) => { set({ orient: v }); })),
          h('td', {}, scaleSel),
          h('td', { style: 'white-space:nowrap' },
            h('button', { class: 'btn small', type: 'button', title: t('Yukarı taşı'), disabled: i === 0, onclick: () => { list = moveSheet(list, i, -1); render(); } }, '↑'),
            h('button', { class: 'btn small', type: 'button', title: t('Aşağı taşı'), disabled: i === list.length - 1, onclick: () => { list = moveSheet(list, i, 1); render(); } }, '↓'),
            h('button', { class: 'btn small', type: 'button', title: t('Listeden çıkar'), onclick: () => { list.splice(i, 1); render(); } }, '×')));
      }));
      const n = list.filter((s) => s.include).length;
      info.textContent = t('{n} / {total} sayfa yayınlanacak', { n, total: list.length });
    };
    const addCurrent = () => { list.push(...sheetsForDoc(cur, { includeModel: options.includeModel, name: curName })); render(); };
    const addDrawing = async () => {
      const fl = await pickFile('.dwg,.dxf', [{ name: 'DWG / DXF', extensions: ['dwg', 'dxf'] }]);
      if (!fl) return;
      try {
        const key = await addFile(fl);
        const d = S.docs.get(key);
        if (d.xrefs?.length) host.toast(t('{name}: bulunamayan dış referanslar içeriksiz basılır: {list}', { name: fl.name, list: d.xrefs.join(', ') }), true);
        if (d.images?.length) host.toast(t('{name}: bulunamayan ya da okunamayan resim ve PDF altlıkları içeriksiz basılır: {list}', { name: fl.name, list: d.images.join(', ') }), true);
        await noticeLoss(d.loss); // diyalog açık: ileti olarak
        list.push(...sheetsForDoc(d.doc, { src: 'file', file: key, includeModel: options.includeModel, name: fl.name }));
        render();
      } catch (err) { console.error(err); host.toast(t('Çizim eklenemedi: {msg}', { msg: err.message }), true); }
    };
    const loadDsd = async () => {
      const fl = await pickFile('.dsd', [{ name: 'DSD', extensions: ['dsd'] }]);
      if (!fl) return;
      const txt = new TextDecoder().decode(toBytes(fl.data));
      const got = parseDsd(txt, { currentPath: curPath() || curName });
      if (!got.length) { host.toast(t('DSD dosyasında sayfa yok'), true); return; }
      for (const s of got) if (s.src === 'file') await docForFile(s.file);
      options = normalizeOptions({ ...options, ...parseDsdOptions(txt) });
      syncOut();
      list = got; render();
      const miss = got.filter((s) => s.src === 'file' && !S.docs.has(s.file)).length;
      if (miss) host.toast(t('{n} sayfanın çizimi açılamadı (⚠): "Çizim ekle…" ile yeniden ekleyin', { n: miss }), true);
    };
    const saveDsd = () => host.saveBlob(`${baseOf(curName)}.dsd`, toDsd(list, { path: curPath() || curName, output: options.output, bookmarks: options.bookmarks }), 'text/plain', [{ name: 'DSD', extensions: ['dsd'] }]);
    // çıktı türü ve yer imleri DSD'den de değişebilir (loadDsd → syncOut)
    const radio = (v) => h('input', { type: 'radio', name: 'pubout', checked: options.output === v, onchange: () => { options = { ...options, output: v }; } });
    const outEls = { single: radio('single'), separate: radio('separate'), bookmarks: h('input', { type: 'checkbox', checked: !!options.bookmarks, onchange: (e) => { options = { ...options, bookmarks: e.target.checked }; } }) };
    const syncOut = () => { outEls.single.checked = options.output === 'single'; outEls.separate.checked = options.output === 'separate'; outEls.bookmarks.checked = !!options.bookmarks; };
    const chk = (key, label, title) => h('label', { title: title || '' }, h('input', { type: 'checkbox', checked: !!options[key], onchange: (e) => { options = { ...options, [key]: e.target.checked }; } }), ' ', label);
    const gchk = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: !!global[key], onchange: (e) => { global[key] = e.target.checked; } }), ' ', label);
    const fontSel = h('select', { onchange: async (e) => {
      const v = e.target.value;
      if (v === '') { S.font = null; S.fontKey = null; resetAutoFont(); try { localStorage.removeItem(FONT_PREF); } catch { /* yok */ } refreshFont(); return; }
      const ent = sysFonts.find((x) => x.id === v);
      try { S.font = await readSystemFont(ent); S.fontKey = `sys:${ent.file}`; try { localStorage.setItem(FONT_PREF, S.fontKey); } catch { /* yok */ } } catch (err) { host.toast(err.message, true); S.font = null; S.fontKey = null; e.target.value = ''; }
      refreshFont();
    } }, h('option', { value: '' }, t('Otomatik')), ...sysFonts.map((x) => h('option', { value: x.id, selected: S.fontKey === `sys:${x.file}` }, x.name)));
    const fontFile = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const fl = await pickFile('.ttf,.ttc', [{ name: t('TrueType yazı tipi'), extensions: ['ttf', 'ttc'] }]);
      if (!fl) return;
      try { S.font = fontFromBytes(toBytes(fl.data), baseOf(fl.name)); S.fontKey = `file:${fl.name}`; } catch (err) { host.toast(err.message, true); }
      refreshFont();
    } }, t('Yazı tipi dosyası…'));
    const metaIn = (key, label) => h('label', {}, label, h('input', { type: 'text', value: meta[key] || '', maxlength: '500', oninput: (e) => { meta[key] = e.target.value; } }));
    const lineMm = h('input', { type: 'number', step: '0.01', min: '0.05', max: '2', value: String(global.lineMm), style: 'width:5em', oninput: (e) => { global.lineMm = +e.target.value || 0.18; } });

    f.append(
      h('h2', {}, t('Yayınla (PUBLISH)')),
      h('p', { class: 'muted' }, t('Paftaları ve çizimleri tek çok sayfalı PDF ya da ayrı PDF dosyaları olarak yayınlar. Sıra listedeki sıradır.')),
      h('div', { style: 'max-height:42vh;overflow:auto;border:1px solid var(--line, #8884);border-radius:4px' },
        h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
          h('thead', {}, h('tr', {}, ...['', t('Sayfa adı'), t('Çizim · Pafta'), t('Sayfa ayarı'), t('Kâğıt'), t('Yön'), t('Ölçek'), ''].map((x) => h('th', { style: 'text-align:left;padding:2px 4px' }, x)))),
          body)),
      info,
      h('div', { class: 'row', style: 'flex-wrap:wrap;gap:6px' },
        h('button', { class: 'btn small', type: 'button', onclick: addCurrent }, t('Geçerli çizimin sayfalarını ekle')),
        h('button', { class: 'btn small', type: 'button', onclick: addDrawing }, t('Çizim ekle…')),
        h('button', { class: 'btn small', type: 'button', onclick: () => { list.forEach((s) => { s.include = true; }); render(); } }, t('Tümünü seç')),
        h('button', { class: 'btn small', type: 'button', onclick: loadDsd }, t('Liste yükle (DSD)…')),
        h('button', { class: 'btn small', type: 'button', onclick: saveDsd }, t('Listeyi kaydet (DSD)…')),
        ...publishSources().map((src) => h('button', { class: 'btn small', type: 'button', onclick: () => {
          try {
            for (const x of src.sheets(host) || []) {
              if (!x?.doc || !x.key) continue;
              S.docs.set(String(x.key), { doc: x.doc, live: true });
              list.push({ ...sheetsForDoc(x.doc, { src: 'file', file: String(x.key), includeModel: true, name: x.group || x.key }).find((s) => s.layout === (x.layout ?? null)) || {}, label: String(x.label || x.key) });
            }
          } catch (err) { console.warn('PUBLISH kaynağı', err); }
          list = list.filter((s) => s.id); render();
        } }, String(src.label || src.id))),
        chk('includeModel', t('Sayfa eklerken Model\'i de ekle'))),
      h('fieldset', {}, h('legend', {}, t('Çıktı')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:10px' },
          h('label', {}, outEls.single, ' ', t('Tek çok sayfalı PDF')),
          h('label', {}, outEls.separate, ' ', t('Sayfa başına ayrı PDF (ZIP)')),
          h('label', {}, outEls.bookmarks, ' ', t('Yer imleri')),
          chk('ocg', t('PDF katmanları'), t('Her çizim katmanı PDF görüntüleyicide açılıp kapatılabilen bir katman olur')),
          chk('transparency', t('Saydamlığı yazdır')),
          chk('images', t('Görüntüleri yazdır')),
          chk('skipNoPlot', t('Çizdirilmeyen katmanları atla'), t('Çizdirme kapalı katmanlar ve DEFPOINTS basılmaz'))),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:10px' },
          chk('pageSetups', t('Paftanın sayfa ayarını kullan (PAGESETUP)'), t('Açıkken sayfa ayarı kayıtlı paftalarda kâğıt, ölçek, kaydırma, çizim stili tablosu ve çizgi kalınlığı oradan gelir; listede seçilen kâğıt, yön ve ölçek önceliklidir')),
          gchk('mono', t('Siyah-beyaz')), gchk('useLw', t('Çizgi kalınlıklarını kullan')),
          h('label', {}, t('Varsayılan kalınlık (mm)'), ' ', lineMm))),
      h('fieldset', {}, h('legend', {}, t('Yazı tipi (Unicode)')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;align-items:center' },
          h('select', { onchange: (e) => { options = { ...options, fontMode: e.target.value }; } },
            h('option', { value: 'auto', selected: options.fontMode === 'auto' }, t('Gerektiğinde göm (Kiril, Yunanca, Asya…)')),
            h('option', { value: 'always', selected: options.fontMode === 'always' }, t('Bütün yazıları gömülü yazı tipiyle yaz')),
            h('option', { value: 'off', selected: options.fontMode === 'off' }, t('Yazı tipi gömülmesin (yalnız Helvetica)'))),
          sysFonts.length ? fontSel : null, fontFile, fontInfo)),
      h('fieldset', {}, h('legend', {}, t('PDF bilgileri')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px' }, metaIn('title', t('Başlık')), metaIn('author', t('Yazar')), metaIn('subject', t('Konu')), metaIn('keywords', t('Anahtar sözcükler')))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { persist(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: async (e) => {
          persist();
          const btn = e.currentTarget; btn.disabled = true;
          host.toast(t('Yayınlanıyor…'));
          try {
            const r = await runPublish(list, { options, meta, global, title: meta.title });
            if (r.file == null) return; // kayıt iptal
            const warns = [], warn = (m) => { warns.push(m); }; // tek bildirim: ileti kutusu tektir, art arda yazılanlar birbirini silerdi
            if (r.skipped.length) warn(t('Atlanan sayfalar: {list}', { list: r.skipped.join(', ') }));
            if (r.missing) warn(t('Yazı tipinde bulunmayan karakterler "?" basıldı: {list}. Bu karakterleri içeren bir yazı tipi seçin.', { list: [...r.missing].slice(0, 20).join(' ') + ([...r.missing].length > 20 ? ' …' : '') }));
            if (r.xrefs.length) warn(t('Bulunamayan dış referanslar içeriksiz basıldı: {list}', { list: r.xrefs.join(', ') }));
            if (r.images.length) warn(t(IMAGES_LOST, { list: imageNames(r.images) }));
            for (const n of r.stylesMissing) warn(t('⚠ "{n}" çizim stili tablosu yüklü değil — renkli yazdırılır.', { n }));
            for (const m of r.notes) warn(m);
            if (r.setupsMissing.length) warn(t('Çizimde bulunmayan sayfa ayarı yerine paftanın kendi ayarı kullanıldı: {list}', { list: r.setupsMissing.join(', ') }));
            if (r.stale.length) warn(t('Diskten yeniden okunamadı, eklendiği andaki hâli basıldı: {list}', { list: r.stale.join(', ') }));
            host.toast([t('{n} sayfa yayınlandı{font}', { n: r.pages, font: r.font ? t(' — gömülü yazı tipi: {name}', { name: r.font }) : '' }), ...warns].join('\n'), warns.length > 0);
            resolve(r); close();
            await noticeLoss(r.loss); // eksik okunan çizim basıldı: kapatılana kadar durur
          } catch (err) { console.error(err); host.toast(t('Paftalar PDF olarak yazılamadı: {msg}', { msg: err.message }), true); }
          finally { btn.disabled = false; }
        } }, t('Yayınla'))));
    render(); refreshFont();
  }).finally(() => { dlgEl?.classList.remove('wide'); try { host.saveProject?.(); } catch { /* yok say */ } });
}

// başka birimlerin ek sayfa kaynakları (ör. çoklu çizim sekmesi geldiğinde açık diğer çizimler) — registerPublishSource
export function publishSources() { return EXT.publishSources || []; }
