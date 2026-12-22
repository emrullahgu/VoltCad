// PUBLISH / YAYINLA diyaloğu (Ü4.6). Saf mantık: src/plot/publish.js · PDF: src/pdf.js · font: src/ttf.js
// Ayrıntı: docs/features/publish.md
//
// AutoCAD "Publish" karşılığı: sayfa listesi (geçerli çizimin Model/paftaları + eklenen başka DWG/DXF çizimleri), sayfa
// başına kâğıt / yön / ölçek, sıra, tek çok sayfalı PDF ya da sayfa başına ayrı PDF (ZIP), PDF katmanları (OCG),
// saydamlık, IMAGE çıktısı, Unicode yazı tipi gömme, yer imleri ve PDF üst bilgisi. DSD (yayın listesi) içe/dışa aktarma.
// Ağ erişimi yok: her şey bu cihazda üretilir; sistem yazı tipi yalnız okunur (electron/ipc/fonts.cjs).
import { registerCommand, registerAction, registerExportItem, getHost, extData, registry as EXT } from '../ext-api.js';
import { t } from '../i18n.js';
import { plotPdfMulti, needsUnicodeFont } from '../pdf.js';
import { parseTTF, EmbeddedFont } from '../ttf.js';
import { CadDocument } from '../document.js';
import {
  sheetsForDoc, moveSheet, publishJob, toDsd, parseDsd, normalizeSetup, normalizeOptions, serializeList, restoreList,
  imageFromDataUrl, PAPER_KEYS, DEFAULT_SETUP,
} from '../plot/publish.js';
import { zipSync } from 'three/examples/jsm/libs/fflate.module.js';

const H = () => getHost();
const desk = () => (typeof window !== 'undefined' && window.desktop ? window.desktop : null);
const FONT_PREF = 'vc.publish.font';

// oturum durumu: eklenen çizimler (dosya adı → CadDocument) ve seçilen yazı tipi
const S = { docs: new Map(), font: null /* {font: TrueTypeFont, label} */, fontKey: null };

registerCommand(['PUBLISH', 'YAYINLA'], 'publish');
registerAction('publish', () => { openPublish(); });
registerExportItem({ label: t('Yayınla (PUBLISH): çok sayfalı PDF…'), kbd: 'PUBLISH', run: () => H()?.editor?.run('publish') });

// ---------------------------------------------------------------- yardımcılar

const baseOf = (n) => String(n || '').replace(/^.*[\\/]/, '').replace(/\.(dwg|dxf|vcad)$/i, '') || 'Drawing1';
function state() {
  const st = extData('publish', { list: [], options: {}, meta: {}, setup: {} });
  return st;
}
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

/** DWG/DXF dosyasını ayrı belge olarak yükler (geçerli çizim değişmez) */
async function loadDrawing(f) {
  const app = H()?.app;
  if (!app?.parseCad) throw new Error(t('DWG/DXF ayrıştırıcısı hazır değil'));
  const buf = f.data instanceof ArrayBuffer ? f.data.slice(0) : toBytes(f.data).slice().buffer;
  const res = await app.parseCad(f.name, buf);
  const d = new CadDocument();
  d.load(res.db, f.name);
  return d;
}
/** Kayıtlı listedeki başka çizimi bulur: oturum önbelleği, sonra (masaüstü) güvenilir yol */
async function docForFile(file) {
  if (S.docs.has(file)) return S.docs.get(file);
  const dk = desk();
  if (dk?.openPath && /[\\/]/.test(file)) {
    try { const r = await dk.openPath(file); if (r?.data) { const d = await loadDrawing({ name: r.name || baseOf(file), data: r.data }); S.docs.set(file, d); return d; } } catch (err) { console.warn('PUBLISH: çizim okunamadı', file, err); }
  }
  return null;
}

// ---------------------------------------------------------------- yazı tipi (Unicode gömme)

/** Masaüstü: sistem yazı tipleri listesi (öncelikli önde) */
async function systemFonts() {
  const dk = desk();
  if (!dk?.call) return [];
  try { return (await dk.call('fonts', 'list', null)) || []; } catch { return []; }
}
function setFontFromBytes(bytes, label, key) {
  const f = parseTTF(bytes);
  if (!f.embeddable) throw new Error(t('{name} yazı tipinin lisansı PDF\'e gömmeye izin vermiyor', { name: f.family || label }));
  S.font = { font: f, label: `${f.family || label}` }; S.fontKey = key;
  return S.font;
}
async function loadSystemFont(entry) {
  const r = await desk().call('fonts', 'read', { id: entry.id });
  if (!r?.bytes) throw new Error(t('Yazı tipi okunamadı: {name}', { name: entry.name }));
  return setFontFromBytes(r.bytes, entry.name, `sys:${entry.file}`);
}
/** Otomatik seçim: önceki tercih, yoksa ilk gömülebilir öncelikli sistem yazı tipi */
async function autoFont(list) {
  if (S.font) return S.font;
  let pref = null;
  try { pref = localStorage.getItem(FONT_PREF); } catch { /* yok */ }
  const ordered = [...list.filter((x) => `sys:${x.file}` === pref), ...list.filter((x) => x.rank < 100)];
  for (const e of ordered.slice(0, 6)) {
    try { return await loadSystemFont(e); } catch (err) { console.warn('PUBLISH: yazı tipi atlandı', e.file, err.message); }
  }
  return null;
}

// ---------------------------------------------------------------- görüntü çözümleme (tarayıcı)

async function resolveImage(src) {
  const direct = imageFromDataUrl(src);
  if (direct) return direct;
  if (typeof Image === 'undefined' || typeof document === 'undefined') return null;
  if (!/^(data:image\/|blob:)/i.test(String(src))) return null; // yalnız yerel kaynak (ağdan görüntü çekilmez)
  const img = await new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
  if (!img?.naturalWidth) return null;
  const k = Math.min(1, 4096 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0, w, h);
  return { w, h, rgba: new Uint8Array(ctx.getImageData(0, 0, w, h).data.buffer) };
}

// ---------------------------------------------------------------- yayınlama

function textsNeedUnicode(docs) {
  for (const d of docs) {
    for (const it of d.items?.values?.() || []) for (const p of it.prims || []) if (p.t === 'text' && needsUnicodeFont(p.str)) return true;
    for (const L of d.layouts || []) for (const e of L.entities || []) if (typeof e.text === 'string' && needsUnicodeFont(e.text)) return true;
  }
  return false;
}

/** Listeyi yayınlar. Dönüş: {pages, skipped, file} */
export async function runPublish(list, { options = {}, meta = {}, global = {}, title } = {}) {
  const host = H();
  const opt = normalizeOptions(options);
  const curName = host.app?.fileName || host.modelDoc?.name || 'Drawing1';
  const entries = [];
  for (const s of list) {
    if (!s.include) continue;
    const d = s.src === 'file' ? await docForFile(s.file) : host.modelDoc;
    const setup = normalizeSetup({ ...s.setup, mono: global.mono ?? DEFAULT_SETUP.mono, useLw: global.useLw ?? DEFAULT_SETUP.useLw, lineMm: global.lineMm ?? DEFAULT_SETUP.lineMm });
    entries.push({ sheet: { ...s, setup }, doc: d, group: s.src === 'file' ? baseOf(s.file) : baseOf(curName) });
  }
  if (!entries.length) throw new Error(t('Yayınlanacak sayfa yok'));
  let ef = null;
  if (opt.fontMode !== 'off') {
    if (!S.font && desk()?.call) await autoFont(await systemFonts());
    if (S.font) ef = new EmbeddedFont(S.font.font, 'FU');
  }
  const job = publishJob(entries, { options: opt, font: ef, resolveImage, meta: { title: title || baseOf(curName), ...meta } });
  if (!job.pages.length) throw new Error(t('Hiçbir sayfa çizdirilemedi (paftalar bulunamadı)'));
  const docTitle = String(meta.title || title || baseOf(curName));
  const pdfMeta = { author: meta.author || '', subject: meta.subject || '', keywords: meta.keywords || '', creator: job.meta.creator, created: job.meta.created };
  let file;
  if (opt.output === 'single') {
    const bytes = await plotPdfMulti(job.pages, docTitle, { outline: job.outline, meta: pdfMeta });
    file = await host.saveBlob(`${baseOf(curName)}_yayin.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]);
  } else {
    const files = {};
    for (let i = 0; i < job.pages.length; i++) {
      const pg = job.pages[i];
      const own = ef ? new EmbeddedFont(ef.font, 'FU') : null; // her PDF yalnız kendi gliflerini gömer
      files[job.files[i]] = await plotPdfMulti([{ ...pg, opts: { ...pg.opts, font: own } }], job.files[i].replace(/\.pdf$/, ''), { meta: pdfMeta });
    }
    const zip = zipSync(files, { level: 0 });
    file = await host.saveBlob(`${baseOf(curName)}_yayin.zip`, new Blob([zip], { type: 'application/zip' }), 'application/zip', [{ name: 'ZIP', extensions: ['zip'] }]);
  }
  const warnUnicode = !ef && opt.fontMode !== 'off' && textsNeedUnicode([...new Set(entries.map((e) => e.doc).filter(Boolean))]);
  return { pages: job.pages.length, skipped: job.skipped, file, font: ef ? S.font.label : null, warnUnicode };
}

// ---------------------------------------------------------------- diyalog

async function openPublish() {
  const host = H();
  if (!host?.openDlg) return;
  const st = state();
  const cur = host.modelDoc;
  const curName = host.app?.fileName || cur?.name || 'Drawing1';
  let options = normalizeOptions(st.options);
  let list = restoreList(st.list);
  // kayıtlı liste yoksa (ya da geçerli çizimin sayfaları değiştiyse) geçerli çizimin paftaları
  const curLayouts = new Set((cur?.layouts || []).map((L) => String(L.name)));
  list = list.filter((s) => s.src !== 'current' || s.layout == null || curLayouts.has(s.layout));
  if (!list.length) list = sheetsForDoc(cur, { includeModel: options.includeModel, name: curName });
  const meta = { title: '', author: '', subject: '', keywords: '', ...(st.meta || {}) };
  const global = { mono: true, useLw: true, lineMm: 0.18, ...(st.setup || {}) };
  const sysFonts = await systemFonts();
  const { h } = host;
  const dlgEl = host.$?.('#dlg');
  dlgEl?.classList.add('wide');

  await host.openDlg((f, resolve, close) => {
    const body = h('tbody');
    const info = h('p', { class: 'muted', style: 'margin:4px 0' });
    const fontInfo = h('span', { class: 'muted' });
    const persist = () => { st.list = serializeList(list); st.options = options; st.meta = { ...meta }; st.setup = { ...global }; };
    const refreshFont = () => { fontInfo.textContent = S.font ? t('Gömülecek: {name}', { name: S.font.label }) : desk()?.call ? t('Otomatik (sistem yazı tipi)') : t('Yazı tipi seçilmedi — Latin dışı karakterler "?" olur'); };
    const render = () => {
      body.replaceChildren(...list.map((s, i) => {
        const su = normalizeSetup(s.setup);
        const sel = (vals, cur, on) => h('select', { style: 'width:auto', onchange: (e) => on(e.target.value) }, ...vals.map(([v, l]) => h('option', { value: v, selected: String(cur) === String(v) }, l)));
        const scaleSel = sel([['auto', t('Otomatik')], ['fit', t('Sığdır')], ['1', '1:1'], ['2', '1:2'], ['5', '1:5'], ['10', '1:10'], ['20', '1:20'], ['50', '1:50'], ['100', '1:100'], ['200', '1:200'], ['500', '1:500'], ['1000', '1:1000']]
          .concat(typeof su.scale === 'number' && ![1, 2, 5, 10, 20, 50, 100, 200, 500, 1000].includes(su.scale) ? [[String(su.scale), `1:${su.scale}`]] : []), su.scale, (v) => { s.setup = { ...su, scale: v === 'auto' || v === 'fit' ? v : +v }; });
        const missing = s.src === 'file' && !S.docs.has(s.file);
        return h('tr', { style: missing ? 'opacity:.6' : '' },
          h('td', {}, h('input', { type: 'checkbox', checked: !!s.include, title: t('Yayınlanır'), onchange: (e) => { s.include = e.target.checked; } })),
          h('td', {}, h('input', { type: 'text', value: s.label, style: 'width:100%', 'aria-label': t('Sayfa adı'), oninput: (e) => { s.label = e.target.value.slice(0, 200); } })),
          h('td', { title: s.src === 'file' ? s.file : curName }, `${s.src === 'file' ? baseOf(s.file) : baseOf(curName)}${missing ? ' ⚠' : ''} · ${s.layout == null ? t('Model') : s.layout}`),
          h('td', {}, sel(PAPER_KEYS.map((k) => [k, k === 'auto' ? t('Otomatik') : k]), su.paper, (v) => { s.setup = { ...su, paper: v }; })),
          h('td', {}, sel([['auto', t('Otomatik')], ['landscape', t('Yatay')], ['portrait', t('Dikey')]], su.orient, (v) => { s.setup = { ...su, orient: v }; })),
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
        const d = await loadDrawing(fl);
        const key = fl.path || fl.name;
        S.docs.set(key, d);
        list.push(...sheetsForDoc(d, { src: 'file', file: key, includeModel: options.includeModel, name: fl.name }));
        render();
      } catch (err) { console.error(err); host.toast(t('Çizim eklenemedi: {msg}', { msg: err.message }), true); }
    };
    const loadDsd = async () => {
      const fl = await pickFile('.dsd', [{ name: 'DSD', extensions: ['dsd'] }]);
      if (!fl) return;
      const txt = new TextDecoder().decode(toBytes(fl.data));
      const got = parseDsd(txt, { currentPath: host.app?.filePath || curName });
      if (!got.length) { host.toast(t('DSD dosyasında sayfa yok'), true); return; }
      for (const s of got) if (s.src === 'file') await docForFile(s.file);
      list = got; render();
      const miss = got.filter((s) => s.src === 'file' && !S.docs.has(s.file)).length;
      if (miss) host.toast(t('{n} sayfanın çizimi açılamadı (⚠): "Çizim ekle…" ile yeniden ekleyin', { n: miss }), true);
    };
    const saveDsd = () => host.saveBlob(`${baseOf(curName)}.dsd`, toDsd(list, { path: host.app?.filePath || curName, output: options.output }), 'text/plain', [{ name: 'DSD', extensions: ['dsd'] }]);
    const chk = (key, label, title) => h('label', { title: title || '' }, h('input', { type: 'checkbox', checked: !!options[key], onchange: (e) => { options = { ...options, [key]: e.target.checked }; } }), ' ', label);
    const gchk = (key, label) => h('label', {}, h('input', { type: 'checkbox', checked: !!global[key], onchange: (e) => { global[key] = e.target.checked; } }), ' ', label);
    const fontSel = h('select', { onchange: async (e) => {
      const v = e.target.value;
      if (v === '' ) { S.font = null; S.fontKey = null; refreshFont(); return; }
      const ent = sysFonts.find((x) => x.id === v);
      try { await loadSystemFont(ent); try { localStorage.setItem(FONT_PREF, S.fontKey); } catch { /* yok */ } } catch (err) { host.toast(err.message, true); S.font = null; e.target.value = ''; }
      refreshFont();
    } }, h('option', { value: '' }, t('Otomatik')), ...sysFonts.map((x) => h('option', { value: x.id, selected: S.fontKey === `sys:${x.file}` }, x.name)));
    const fontFile = h('button', { class: 'btn small', type: 'button', onclick: async () => {
      const fl = await pickFile('.ttf,.ttc', [{ name: t('TrueType yazı tipi'), extensions: ['ttf', 'ttc'] }]);
      if (!fl) return;
      try { setFontFromBytes(toBytes(fl.data), baseOf(fl.name), `file:${fl.name}`); } catch (err) { host.toast(err.message, true); }
      refreshFont();
    } }, t('Yazı tipi dosyası…'));
    const metaIn = (key, label) => h('label', {}, label, h('input', { type: 'text', value: meta[key] || '', maxlength: '500', oninput: (e) => { meta[key] = e.target.value; } }));
    const lineMm = h('input', { type: 'number', step: '0.01', min: '0.05', max: '2', value: String(global.lineMm), style: 'width:5em', oninput: (e) => { global.lineMm = +e.target.value || 0.18; } });

    f.append(
      h('h2', {}, t('Yayınla (PUBLISH)')),
      h('p', { class: 'muted' }, t('Paftaları ve çizimleri tek çok sayfalı PDF ya da ayrı PDF dosyaları olarak yayınlar. Sıra listedeki sıradır.')),
      h('div', { style: 'max-height:42vh;overflow:auto;border:1px solid var(--line, #8884);border-radius:4px' },
        h('table', { style: 'border-collapse:collapse;font-size:12px;width:100%' },
          h('thead', {}, h('tr', {}, ...['', t('Sayfa adı'), t('Çizim · Pafta'), t('Kâğıt'), t('Yön'), t('Ölçek'), ''].map((x) => h('th', { style: 'text-align:left;padding:2px 4px' }, x)))),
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
              S.docs.set(String(x.key), x.doc);
              list.push({ ...sheetsForDoc(x.doc, { src: 'file', file: String(x.key), includeModel: true, name: x.group || x.key }).find((s) => s.layout === (x.layout ?? null)) || {}, label: String(x.label || x.key) });
            }
          } catch (err) { console.warn('PUBLISH kaynağı', err); }
          list = list.filter((s) => s.id); render();
        } }, String(src.label || src.id))),
        chk('includeModel', t('Sayfa eklerken Model\'i de ekle'))),
      h('fieldset', {}, h('legend', {}, t('Çıktı')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:10px' },
          h('label', {}, h('input', { type: 'radio', name: 'pubout', checked: options.output === 'single', onchange: () => { options = { ...options, output: 'single' }; } }), ' ', t('Tek çok sayfalı PDF')),
          h('label', {}, h('input', { type: 'radio', name: 'pubout', checked: options.output === 'separate', onchange: () => { options = { ...options, output: 'separate' }; } }), ' ', t('Sayfa başına ayrı PDF (ZIP)')),
          chk('bookmarks', t('Yer imleri')),
          chk('ocg', t('PDF katmanları'), t('Her çizim katmanı PDF görüntüleyicide açılıp kapatılabilen bir katman olur')),
          chk('transparency', t('Saydamlığı çizdir')),
          chk('images', t('Görüntüleri çizdir')),
          chk('skipNoPlot', t('Çizdirilmeyen katmanları atla'), t('Çizdirme kapalı katmanlar ve DEFPOINTS basılmaz'))),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:10px' },
          gchk('mono', t('Siyah-beyaz')), gchk('useLw', t('Çizgi kalınlıklarını kullan')),
          h('label', {}, t('Varsayılan kalınlık (mm)'), ' ', lineMm))),
      h('fieldset', {}, h('legend', {}, t('Yazı tipi (Unicode)')),
        h('div', { class: 'row', style: 'flex-wrap:wrap;gap:8px;align-items:center' },
          h('select', { onchange: (e) => { options = { ...options, fontMode: e.target.value }; } },
            h('option', { value: 'auto', selected: options.fontMode === 'auto' }, t('Gerektiğinde göm (Kiril, Yunanca, Asya…)')),
            h('option', { value: 'always', selected: options.fontMode === 'always' }, t('Bütün yazıları gömülü yazı tipiyle yaz')),
            h('option', { value: 'off', selected: options.fontMode === 'off' }, t('Gömme (yalnız Helvetica)'))),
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
            host.toast(t('{n} sayfa yayınlandı{font}', { n: r.pages, font: r.font ? t(' — gömülü yazı tipi: {name}', { name: r.font }) : '' }));
            if (r.skipped.length) host.toast(t('Atlanan sayfalar: {list}', { list: r.skipped.join(', ') }), true);
            if (r.warnUnicode) host.toast(t('Çizimde Latin dışı yazı var ama gömülecek yazı tipi yok: bu karakterler "?" basıldı. Yazı tipi seçin.'), true);
            resolve(r); close();
          } catch (err) { console.error(err); host.toast(t('PUBLISH başarısız: {msg}', { msg: err.message }), true); }
          finally { btn.disabled = false; }
        } }, t('Yayınla'))));
    render(); refreshFont();
  }).finally(() => { dlgEl?.classList.remove('wide'); try { host.saveProject?.(); } catch { /* yok say */ } });
}

// başka birimlerin ek sayfa kaynakları (ör. çoklu çizim sekmesi geldiğinde açık diğer çizimler) — registerPublishSource
export function publishSources() { return EXT.publishSources || []; }
