// Ü2.9 SHX yazı tipleri — arayüz: FONTALT / VCSHXDRAW değişkenleri, eksik yazı tipi diyaloğu (EKSIKFONT), SHX yükleme.
// Ayrıştırma ve çözümleme src/shx/*; burada yalnız kayıt, depolar ve diyaloglar. Ayrıntı: docs/features/shx-fonts.md
import { registerCommand, registerAction, registerSysvar, registerLoadHook, registerInit, getSysvar, setSysvar, getHost } from '../ext-api.js';
import { t, tn } from '../i18n.js';
import { fontFor, ttfFamilyGuess, ttfFamilyOf } from '../textltype.js';
import {
  registerShx, setFontAlt, setShxEnabled, setFontMap, getFontMap, getFontAlt, onShxChange, fontReport, loadedShx, hasShx,
  shxKey, ttfKey, BUILTIN_KEY,
} from '../shx/registry.js';
import { idbShxStore, desktopShxStore, createShxLoader, validShxName } from '../shx/store.js';

const MAP_KEY = 'voltcad.fontmap';
const HAS_DOM = typeof document !== 'undefined';
const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };

let loader = null, uploads = null, folder = null;
function stores() {
  if (!loader) {
    uploads = HAS_DOM ? idbShxStore() : null;
    folder = HAS_DOM ? desktopShxStore() : null;
    loader = createShxLoader({ stores: [folder, uploads].filter(Boolean), register: (name, bytes, src) => registerShx(name, bytes, src), isLoaded: (k) => hasShx(k) });
  }
  return loader;
}

registerSysvar('FONTALT', {
  type: 'string', init: 'simplex.shx', scope: 'registry',
  desc: t('Bulunamayan SHX yazı tipinin yerine kullanılacak yazı tipi (yüklü değilse yerleşik çizgi yazı tipi)'),
  onChange: (v) => { setFontAlt(v); ensureNeeded(); },
});
registerSysvar('VCSHXDRAW', {
  type: 'int', init: 1, values: [0, 1], scope: 'registry',
  desc: t('SHX stilli yazılar: 1 tek çizgili glif çizimi, 0 TrueType yaklaşımı (eski görünüm)'),
  onChange: (v) => setShxEnabled(+v === 1),
});

function loadMap() { try { return JSON.parse(storage()?.getItem(MAP_KEY) || '{}') || {}; } catch { return {}; } }
function saveMap(m) { try { storage()?.setItem(MAP_KEY, JSON.stringify(m)); } catch { /* depo yok */ } }

registerInit((H) => {
  setFontMap(loadMap());
  setFontAlt(getSysvar('FONTALT', 'simplex.shx'));
  setShxEnabled(+getSysvar('VCSHXDRAW', 1) === 1);
  onShxChange(() => { try { H.renderer?.request(); } catch { /* çizici yok */ } });
  ensureNeeded();
});

/** Belgenin ihtiyaç duyduğu SHX anahtarları: stil yazı tipleri, büyük yazı tipleri, FONTALT, eşleme hedefleri */
function neededKeys(styles) {
  const keys = new Set();
  const map = getFontMap().shx;
  const add = (f) => { const k = shxKey(f); if (!k) return; keys.add(k); if (map[k] && map[k] !== BUILTIN_KEY) keys.add(map[k]); };
  for (const st of styles?.values?.() || []) {
    if (!st || st.shape) continue;
    if (st.font && !/\.(ttf|ttc|otf|pfb)$/i.test(st.font)) add(st.font);
    if (st.bigFont) add(st.bigFont);
  }
  add(getFontAlt());
  return keys;
}
async function ensureNeeded(doc = null) {
  const H = getHost();
  const d = doc || H?.modelDoc;
  try { await stores().ensure(neededKeys(d?.textStyles)); } catch { /* depo okunamadı */ }
}

// ---------------- TrueType kullanılabilirliği (ölçüm karşılaştırması; document.fonts.check yerel yazı tiplerinde güvenilmez) ----------------
let measureCtx = null;
const famMemo = new Map();
function ttfAvailable(fam) {
  if (!HAS_DOM || !fam) return true;
  if (famMemo.has(fam)) return famMemo.get(fam);
  try {
    measureCtx ||= document.createElement('canvas').getContext('2d');
    const probe = 'mmmmmmmmmmlli WQ@#0';
    const q = `"${fam.replace(/["\\]/g, '')}"`;
    let ok = false;
    for (const base of ['monospace', 'serif', 'sans-serif']) {
      measureCtx.font = `72px ${base}`; const w0 = measureCtx.measureText(probe).width;
      measureCtx.font = `72px ${q}, ${base}`; const w1 = measureCtx.measureText(probe).width;
      if (Math.abs(w1 - w0) > 0.5) { ok = true; break; }
    }
    famMemo.set(fam, ok);
    return ok;
  } catch { return true; }
}
/** TrueType dosyası → denenecek ilk aile (XDATA aile adı, yoksa dosya adı tahmini) */
function ttfFamilies(styles) {
  const m = new Map();
  for (const st of styles?.values?.() || []) {
    if (!st?.font || !/\.(ttf|ttc|otf|pfb)$/i.test(st.font)) continue;
    const k = ttfKey(st.font);
    if (m.has(k)) continue;
    const known = fontFor(st.font);
    const guess = known.family.startsWith(`"${known.base}"`) ? ttfFamilyGuess(st.font)?.family : null;
    const fam = ttfFamilyOf(st) || guess || known.family.split(',')[0].replace(/['"]/g, '').trim();
    m.set(k, fam || 'Arial');
  }
  return m;
}
function report(doc) {
  const fams = ttfFamilies(doc?.textStyles);
  // Arial ve metrik eşleri yazı tipi yığınında yedekli: bunlar eksik sayılmaz
  return fontReport(doc?.textStyles, { familyOf: (k) => fams.get(k) || '', isTtfAvailable: (f) => /^(arial|helvetica)$/i.test(f) || ttfAvailable(f) });
}
const isMissing = (r) => r.via === 'none' || r.via === 'builtin' || r.via === 'alt';

registerLoadHook((db, doc) => {
  if (!HAS_DOM || !doc?.textStyles?.size) return;
  setTimeout(async () => {
    await ensureNeeded(doc);
    // SHX dosyası hiç sağlanmamışsa (yükleme / klasör yok) yerleşik yazı tipi beklenen durumdur: yalnız TrueType ve büyük
    // yazı tipi eksikleri bildirilir; kullanıcı SHX sağladıysa eksik SHX'ler de sayılır
    let haveShx = loadedShx().length > 0;
    if (!haveShx) { try { haveShx = (await stores().available()).length > 0; } catch { haveShx = false; } }
    const miss = report(doc).filter((r) => isMissing(r) && (r.kind !== 'shx' || haveShx));
    if (!miss.length) return;
    const H = getHost();
    if (H?.modelDoc && H.modelDoc !== doc) return; // karşılaştırma / dış başvuru belgesi
    H?.toast?.(tn('{n} yazı tipi dosyası bulunamadı; yedek yazı tipiyle gösteriliyor. Eşlemek için EKSIKFONT.', '{n} yazı tipi dosyası bulunamadı; yedek yazı tipiyle gösteriliyor. Eşlemek için EKSIKFONT.', miss.length, { n: miss.length }));
  }, 0);
});

// ---------------- SHX yükleme ----------------
/** Dosya seçtirir, geçerli SHX'leri depoya yazar ve kaydeder. Dönüş: {ok: [ad], bad: [ad]} */
async function uploadShx() {
  if (!HAS_DOM) return { ok: [], bad: [] };
  const files = await new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.shx', multiple: true });
    i.onchange = () => res([...(i.files || [])]);
    i.oncancel = () => res([]);
    i.click();
  });
  const ok = [], bad = [];
  stores();
  for (const f of files) {
    const name = String(f.name || '').split(/[\\/]/).pop();
    try {
      if (!validShxName(name) || f.size > 16 << 20) throw new Error('name');
      const bytes = new Uint8Array(await f.arrayBuffer());
      registerShx(name, bytes, 'upload'); // ayrıştırılamıyorsa fırlatır: depoya yazılmaz
      if (uploads) await uploads.put(name, bytes);
      ok.push(name);
    } catch { bad.push(name); }
  }
  await stores().refresh();
  return { ok, bad };
}
function uploadToast(H, r) {
  if (r.ok.length) H.toast(tn('{n} SHX yazı tipi yüklendi', '{n} SHX yazı tipi yüklendi', r.ok.length, { n: r.ok.length }));
  if (r.bad.length) H.toast(t('SHX olarak okunamadı: {names}', { names: r.bad.join(', ') }));
}

registerCommand(['SHXYUKLE', 'SHXLOAD'], 'shxload');
registerAction('shxload', async () => { const H = getHost(); uploadToast(H, await uploadShx()); });

// ---------------- Eksik yazı tipi / eşleme diyaloğu ----------------
const VIA_LABEL = () => ({ file: t('bulundu'), map: t('eşlendi'), alt: t('FONTALT ile'), builtin: t('yerleşik çizgi yazı tipi'), none: t('bulunamadı') });
const KIND_LABEL = () => ({ shx: 'SHX', bigfont: t('büyük yazı tipi'), ttf: 'TrueType' });
const COMMON_TTF = ['Arial', 'Arial Narrow', 'Times New Roman', 'Courier New', 'Calibri', 'Cambria', 'Consolas', 'Segoe UI', 'Tahoma', 'Verdana', 'Liberation Sans', 'Liberation Serif', 'DejaVu Sans', 'Noto Sans', 'Open Sans'];

registerCommand(['EKSIKFONT', 'MISSINGFONTS', 'FONTMAP', 'YAZITIPIESLE'], 'missingfonts');
registerAction('missingfonts', async () => {
  const H = getHost(), { h } = H;
  for (let round = 0; round < 8; round++) {
    await ensureNeeded();
    const rows = report(H.modelDoc);
    const map = getFontMap();
    const loaded = loadedShx();
    const via = VIA_LABEL(), kinds = KIND_LABEL();
    const inputs = [];
    const folderDir = folder ? await folder.folder() : null;
    const res = await wideDlg(H, (f, resolve, close) => {
      const shxOpts = (r) => {
        const cur = map.shx[r.key] || '';
        const sel = h('select', {},
          h('option', { value: '' }, t('(otomatik)')),
          h('option', { value: BUILTIN_KEY }, t('Yerleşik çizgi yazı tipi')),
          ...loaded.filter((l) => shxKey(l.file) !== r.key).map((l) => h('option', { value: shxKey(l.file) }, l.file)));
        sel.value = cur && [...sel.options].some((o) => o.value === cur) ? cur : '';
        inputs.push({ r, el: sel });
        return sel;
      };
      const ttfIn = (r) => {
        const el = h('input', { value: map.ttf[r.key] || '', placeholder: r.target || 'Arial', list: 'vc-ttf-fams', style: 'width:150px' });
        inputs.push({ r, el });
        return el;
      };
      const body = h('tbody', {}, ...rows.map((r) => h('tr', { class: isMissing(r) ? 'warn' : '' },
        h('td', {}, r.file), h('td', {}, kinds[r.kind]), h('td', { class: 'muted' }, r.styles.join(', ')),
        h('td', { style: 'white-space:nowrap' }, via[r.via] + (r.via === 'map' || r.via === 'alt' ? ` → ${r.target === BUILTIN_KEY ? t('yerleşik') : r.target}` : '')),
        h('td', {}, r.kind === 'ttf' ? ttfIn(r) : shxOpts(r)))));
      const alt = h('input', { value: getFontAlt(), style: 'width:140px' });
      inputs.push({ alt: true, el: alt });
      f.append(h('h2', {}, t('Yazı tipleri ve eşleme (EKSIKFONT)')),
        rows.length ? h('div', { style: 'overflow:auto;max-height:45vh' }, h('table', { class: 'count-table panel-table' },
          h('thead', {}, h('tr', {}, ...[t('Dosya'), t('Tür'), t('Stiller'), t('Durum'), t('Eşle')].map((x) => h('th', {}, x)))), body))
          : h('p', {}, t('Çizimde yazı stili yok.')),
        h('datalist', { id: 'vc-ttf-fams' }, ...COMMON_TTF.map((x) => h('option', { value: x }))),
        h('p', {}, h('label', {}, t('FONTALT (eksik SHX yerine): '), alt)),
        h('p', { class: 'muted' }, t('Autodesk SHX dosyaları tescillidir ve VoltCAD ile dağıtılmaz. Kendi SHX dosyalarınızı yükleyin ya da (masaüstünde) SHX klasörünüzü seçin; bulunamayan SHX önce eşlemeye, sonra FONTALT\'a, en son yerleşik tek çizgili yazı tipine düşer. TrueType satırında sistemde olmayan yazı tipi yerine kullanılacak aile adını yazın.')),
        h('p', { class: 'muted' }, loaded.length ? t('Yüklü SHX: {list}', { list: loaded.map((l) => l.file).join(', ') }) : t('Yüklü SHX yok.'),
          folderDir ? ' · ' + t('Klasör: {dir}', { dir: folderDir }) : ''),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve('upload'); close(); } }, t('SHX yükle…')),
          folder ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('folder'); close(); } }, t('SHX klasörü seç…')) : null,
          folder && folderDir ? h('button', { class: 'btn', type: 'button', onclick: () => { resolve('unfolder'); close(); } }, t('Klasörü bırak')) : null,
          h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
          h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve({ apply: true }); close(); } }, t('Uygula'))));
    });
    if (res === 'upload') { uploadToast(H, await uploadShx()); continue; }
    if (res === 'folder') { try { await folder.pickFolder(); await stores().refresh(); } catch (e) { H.toast(t('Klasör seçilemedi: {msg}', { msg: e?.message || e })); } continue; }
    if (res === 'unfolder') { try { await folder.clearFolder(); await stores().refresh(); } catch { /* yok */ } continue; }
    if (!res?.apply) return;
    const next = { shx: { ...map.shx }, ttf: { ...map.ttf } };
    let altVal = null;
    for (const it of inputs) {
      if (it.alt) { altVal = it.el.value.trim(); continue; }
      const v = it.el.value.trim();
      const bag = it.r.kind === 'ttf' ? next.ttf : next.shx;
      if (v) bag[it.r.key] = v; else delete bag[it.r.key];
    }
    saveMap(setFontMap(next));
    if (altVal != null && altVal !== getFontAlt()) { try { setSysvar('FONTALT', altVal); } catch (e) { H.toast(String(e?.message || e)); } }
    await ensureNeeded();
    H.renderer.request();
    H.toast(t('Yazı tipi eşlemesi uygulandı'));
    return;
  }
});

/** Geniş diyalog (tablo); kapanınca normal genişliğe döner */
async function wideDlg(H, build) {
  const dlg = H.$?.('#dlg');
  dlg?.classList.add('wide');
  try { return await H.openDlg(build); } finally { dlg?.classList.remove('wide'); }
}

