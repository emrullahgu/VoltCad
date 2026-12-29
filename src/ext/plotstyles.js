// Ü4.4 Çizim stili tabloları (CTB/STB) — yönetici ve hafif editör. Saf mantık: src/plotstyle/{format,model}.js
// Belge: docs/features/plotstyles.md
//   STYLESMANAGER / CIZIMSTILLERI / ÇİZİMSTİLLERİ / CTB   tablolar: içe / dışa aktar, kopyala, yeni, sil, düzenle,
//       çizimin etkin tablosu ve (STB'de) katman → stil eşlemesi
// Etkin tablo çizime özgüdür (.vcad içinde 'plotstyle', registerNativeHook); kullanıcı tablosu seçiliyse tablo çizime
// gömülür, başka makinede de aynı çıktı alınır. Kullanıcı tabloları bu makinede localStorage'da tutulur (ağa gitmez).
// PDF çizdirme (src/pdf.js) tabloyu registry.plotStyleFor üzerinden sorar; yazdırma diyaloğu için plotStylePicker(H).
import { registerCommand, registerAction, registerMenuItem, registerNativeHook, registerLoadHook, getHost, setPlotStyleProvider } from '../ext-api.js';
import { readPlotStyleFile, writePlotStyleFile, MAX_FILE } from '../plotstyle/format.js';
import {
  makeTable, makeStyle, cloneTable, builtinTables, makeStyler, colorToHex, hexToColor, OBJ, FIXED_LINETYPES, LINEWEIGHTS_MM,
} from '../plotstyle/model.js';
import { t, tn, parseNum, tc, numIn } from '../i18n.js';
import { enterRuns } from '../ui/dialogs.js';

const LS_KEY = 'voltcad.plotstyles.v1';
const MAX_USER = 64;
const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
const keyOf = (name) => String(name || '').toLocaleLowerCase('tr');

// ------------------------------------------------------------------ tablo deposu
let BUILTIN = null;
const builtins = () => (BUILTIN ||= builtinTables());
let userTables = null; // bu makinedeki kullanıcı tabloları
const drawingTables = new Map(); // çizimden gelen (gömülü) tablolar, oturum boyunca
function loadUser() {
  if (userTables) return userTables;
  userTables = [];
  try {
    const raw = globalThis.localStorage?.getItem(LS_KEY);
    const arr = raw ? JSON.parse(raw) : [];
    if (Array.isArray(arr)) userTables = arr.slice(0, MAX_USER).map((x) => makeTable({ ...x, builtin: false }));
  } catch (err) { console.warn('Çizim stili tabloları okunamadı', err); }
  return userTables;
}
function saveUser() {
  try { globalThis.localStorage?.setItem(LS_KEY, JSON.stringify(loadUser())); } catch (err) { console.warn('Çizim stili tabloları kaydedilemedi', err); say(t('Tablo kaydedilemedi (depolama dolu olabilir)'), true); }
}
/** Tüm tablolar: yerleşik, kullanıcı, çizimden gelen (ad çakışmasında önce gelen kazanır) */
export function allTables() {
  const seen = new Set(), out = [];
  for (const T of [...builtins(), ...loadUser(), ...drawingTables.values()]) { const k = keyOf(T.name); if (!seen.has(k)) { seen.add(k); out.push(T); } }
  return out;
}
export const findTable = (name) => (name ? allTables().find((T) => keyOf(T.name) === keyOf(name)) || null : null);
const isBuiltin = (T) => !!T?.builtin || builtins().some((B) => keyOf(B.name) === keyOf(T?.name));
const isUser = (T) => loadUser().some((U) => keyOf(U.name) === keyOf(T?.name));

/**
 * Kullanıcı tablosu ekler / günceller. Kaydedilen tabloyu döner. Aynı adlı yerleşik tablo ya da açık bir çizimden gelen,
 * içeriği farklı tablo varsa ad değiştirilir (yoksa o çizimin çıktısı sessizce değişirdi).
 */
export function putUserTable(T0) {
  let T = makeTable({ ...T0, builtin: false });
  const D = isUser(T) ? null : drawingTables.get(keyOf(T.name));
  if (builtins().some((B) => keyOf(B.name) === keyOf(T.name)) || (D && contentKey(D) !== contentKey(T))) T = makeTable({ ...T, name: uniqueName(T.name) });
  const list = loadUser();
  const i = list.findIndex((U) => keyOf(U.name) === keyOf(T.name));
  if (i >= 0) list[i] = T; else { if (list.length >= MAX_USER) throw new Error(t('En çok {n} kullanıcı tablosu saklanabilir', { n: MAX_USER })); list.push(T); }
  saveUser();
  return T;
}
export function deleteUserTable(name) {
  const list = loadUser();
  const i = list.findIndex((U) => keyOf(U.name) === keyOf(name));
  if (i < 0) return false;
  list.splice(i, 1); saveUser();
  return true;
}
function uniqueName(name) {
  const m = /^(.*?)(\.(ctb|stb))$/i.exec(name) || [name, name, '.ctb'];
  for (let n = 1; n < 1000; n++) { const c = `${m[1]}-${n}${m[2]}`; if (!findTable(c)) return c; }
  return `${m[1]}-${Date.now()}${m[2]}`;
}

// ------------------------------------------------------------------ çizim ayarı (.vcad 'plotstyle')
/** Çizimin ayarı: {table: ad|null, layers: {katman: stil adı}} */
export function plotStyleSettings(doc) {
  if (!doc) return { table: null, layers: {} };
  const s = doc._plotStyle && typeof doc._plotStyle === 'object' ? doc._plotStyle : {};
  return { table: typeof s.table === 'string' && s.table ? s.table : null, layers: s.layers && typeof s.layers === 'object' ? s.layers : {} };
}
export function setActiveTable(doc, name) {
  if (!doc) return;
  const s = plotStyleSettings(doc);
  const T = name ? findTable(name) : null;
  doc._plotStyle = { ...s, table: T ? T.name : null };
  if (!doc._plotStyle.table && !Object.keys(doc._plotStyle.layers).length) delete doc._plotStyle;
  doc.dirty = true;
}
export function setLayerStyle(doc, layer, styleName) {
  if (!doc) return;
  const s = plotStyleSettings(doc);
  const layers = { ...s.layers };
  if (styleName && styleName.toUpperCase() !== 'NORMAL') layers[layer] = String(styleName).slice(0, 255); else delete layers[layer];
  doc._plotStyle = { ...s, layers };
  doc.dirty = true;
}
const safeLayers = (o) => {
  const out = {};
  if (o && typeof o === 'object') for (const [k, v] of Object.entries(o).slice(0, 10000)) if (typeof v === 'string' && k !== '__proto__') out[String(k).slice(0, 255)] = v.slice(0, 255);
  return out;
};
/** İki tablonun adı dışında aynı içerikte olup olmadığı */
const contentKey = (T) => JSON.stringify({ ...makeTable({ ...T, builtin: false }), name: '' });
/**
 * Çizime gömülü tabloyu oturuma ekler. Aynı adlı ama içeriği farklı bir tablo zaten varsa (başka bir çizimin gömülü
 * tablosu ya da bu bilgisayardaki kullanıcı tablosu) gömülü kopya benzersiz bir adla eklenir; çizim o ada yönlendirilir.
 * Böylece gömülü tablo başka bilgisayarda / başka çizimle aynı oturumda da aynı çıktıyı verir.
 * @returns {{name: string, from: string, renamed: boolean}}
 */
export function registerEmbedded(T) {
  const from = T.name, ex = findTable(from);
  if (!ex) { drawingTables.set(keyOf(from), T); return { name: from, from, renamed: false }; }
  const ck = contentKey(T);
  if (contentKey(ex) === ck) {
    if (isUser(ex)) drawingTables.set(keyOf(from), T); // kullanıcı tablosu silinirse çizim gömülü kopyayla sürer
    return { name: ex.name, from, renamed: false };
  }
  const same = allTables().find((U) => !isBuiltin(U) && contentKey(U) === ck); // aynı içerik daha önce eklendiyse (yalnız adıyla erişilebilen tablolar)
  if (same) return { name: same.name, from, renamed: true };
  const C = makeTable({ ...T, name: uniqueName(from), builtin: false });
  drawingTables.set(keyOf(C.name), C);
  return { name: C.name, from, renamed: true };
}
/** Gömülü tablo yeni ad aldıysa o adı seçmiş sayfa ayarları da yeni ada geçer (yoksa çizim başka çizimin aynı adlı tablosuyla basılırdı) */
export function applyTableRename(doc) {
  const r = doc?._tableRename, st = doc?._pageSetups;
  if (!r || !st) return;
  for (const s of [...Object.values(st.current || {}), ...Object.values(st.named || {})]) if (keyOf(s?.styleTable) === keyOf(r.from)) s.styleTable = r.to;
}
registerLoadHook((db, doc) => { if (doc) { delete doc._plotStyle; delete doc._tableRename; } }); // aynı belge nesnesine DXF / DWG yüklendi: önceki çizimin tablosu taşınmaz
registerNativeHook({
  key: 'plotstyle',
  save: (doc) => {
    const s = plotStyleSettings(doc);
    if (!s.table && !Object.keys(s.layers).length) return undefined;
    const T = s.table ? findTable(s.table) : null;
    return { v: 1, table: s.table, layers: s.layers, ...(T && !isBuiltin(T) ? { embedded: JSON.parse(JSON.stringify(T)) } : {}) };
  },
  load: (doc, data) => {
    if (!doc) return;
    delete doc._plotStyle; delete doc._tableRename;
    if (!data || typeof data !== 'object') return;
    let table = typeof data.table === 'string' ? data.table.slice(0, 120) : null;
    if (data.embedded && typeof data.embedded === 'object') {
      try {
        const r = registerEmbedded(makeTable({ ...data.embedded, builtin: false }));
        if (r.renamed && keyOf(table) === keyOf(r.from)) {
          table = r.name;
          doc._tableRename = { from: r.from, to: r.name }; applyTableRename(doc);
          say(t('Çizime gömülü "{name}" tablosu yüklü olan aynı adlı tablodan farklı; bu çizim için "{newName}" adıyla eklendi.', { name: r.from, newName: r.name }));
        }
      } catch (err) { console.warn('Gömülü çizim stili tablosu', err); }
    }
    const layers = safeLayers(data.layers);
    if (table || Object.keys(layers).length) doc._plotStyle = { table, layers };
  },
});

// ------------------------------------------------------------------ PDF sağlayıcısı
const stylerCache = new WeakMap();
/** pdf.js için: çizimin etkin tablosundan çizdirici (yoksa null). Paftada model belgesinin ayarı geçerlidir. */
export function plotStyleFor(doc, o = {}) {
  const md = o.layout?.modelDoc;
  const sm = plotStyleSettings(md), sd = plotStyleSettings(doc);
  const name = o.plotTable || sm.table || sd.table; // o.plotTable: PLOT penceresinde seçilen tablo
  if (!name) return null;
  const T = findTable(name);
  if (!T) return null;
  const layers = { ...sd.layers, ...sm.layers };
  const sig = JSON.stringify(layers);
  const c = stylerCache.get(T);
  if (c && c.sig === sig) return c.S;
  const S = makeStyler(T, { layerStyles: layers });
  stylerCache.set(T, { sig, S });
  return S;
}
setPlotStyleProvider(plotStyleFor, () => allTables().map((T) => T.name));
/** Tablo düzenlenince önbelleği boşaltır */
const invalidate = (T) => { if (T) stylerCache.delete(T); };

// ------------------------------------------------------------------ dosya
function pickBytes(accept) {
  return new Promise((res) => {
    const i = Object.assign(document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => {
      const f = i.files?.[0];
      if (!f) return res(null);
      if (f.size > MAX_FILE) { say(t('Dosya çok büyük'), true); return res(null); }
      res({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
    };
    i.click();
  });
}
export async function importTableBytes(name, data) {
  let T;
  try { T = await readPlotStyleFile(data, { name }); } catch (err) { // sıkıştırma ve biçim hataları kullanıcıya anlamsız İngilizce / iç ileti olarak çıkıyordu
    console.warn('Çizim stili tablosu', err);
    throw new Error(t('Dosya yarım, bozuk ya da çizim stili tablosu (.ctb / .stb) değil.'));
  }
  return putUserTable(T);
}
async function exportTable(H, T) {
  const bytes = await writePlotStyleFile(T);
  const ext = T.kind === 'stb' ? 'stb' : 'ctb';
  return H.saveBlob?.(T.name, bytes, 'application/octet-stream', [{ name: ext === 'stb' ? t('Adlandırılmış çizim stili tablosu') : t('Renge bağlı çizim stili tablosu'), extensions: [ext] }]);
}

// ------------------------------------------------------------------ ortak etiketler
const LT_TR = () => [tc('çizgi tipi', 'Sürekli'), t('Kesikli'), t('Noktalı'), t('Çizgi nokta'), t('Kısa kesik'), t('Orta kesik'), t('Uzun kesik'), t('Kısa kesik ×2'),
  t('Orta kesik ×2'), t('Uzun kesik ×2'), t('Orta-uzun kesik'), t('Orta kesik, iki kısa kesik'), t('Uzun kesik, kısa kesik'), t('Uzun kesik, iki nokta'),
  t('Uzun kesik, nokta'), t('Orta kesik, nokta, kısa kesik, nokta'), t('Seyrek nokta'), t('ISO kesik'), t('ISO kesik, geniş boşluk'), t('ISO uzun kesik, nokta'),
  t('ISO uzun kesik, iki nokta'), t('ISO uzun kesik, üç nokta'), t('ISO nokta'), t('ISO uzun kesik, kısa kesik'), t('ISO uzun kesik, iki kısa kesik'),
  t('ISO kesik, nokta'), t('ISO çift kesik, nokta'), t('ISO kesik, iki nokta'), t('ISO çift kesik, iki nokta'), t('ISO kesik, üç nokta'), t('ISO çift kesik, üç nokta')];
const END_TR = () => [t('Düz'), t('Kare'), t('Yuvarlak'), t('Elmas'), t('Nesne ucunu kullan')];
const JOIN_TR = () => [t('Sivri'), t('Kesik'), t('Yuvarlak'), t('Elmas'), null, t('Nesne birleşimini kullan')];
const FILL_TR = () => ({ 64: t('Dolu'), 65: t('Dama'), 66: t('Kafes'), 67: t('Baklava'), 68: t('Yatay çubuk'), 69: t('Sola eğik'), 70: t('Sağa eğik'), 71: t('Kare nokta'), 72: t('Dikey çubuk'), 73: t('Nesne dolgusunu kullan') });
const kindLabel = (T) => (T.kind === 'stb' ? t('adlandırılmış') : t('renge bağlı'));
const fmtMm = (v) => `${numIn(t, +v, 2)} mm`;

function tableInfo(T) {
  const origin = isBuiltin(T) ? t('yerleşik') : isUser(T) ? t('bu bilgisayarda') : t('çizimden');
  return tn('{kind} · {n} stil · {origin}', T.styles.length, { kind: kindLabel(T), origin }) + (T.description ? ' — ' + T.description : '');
}

// ------------------------------------------------------------------ yönetici
/**
 * Editörden dönen R'yi T'nin yerine kaydeder. Yerleşik / çizimden gelen T için R bir kullanıcı kopyasıdır.
 * R başka bir kullanıcı tablosunun adını taşıyorsa confirm(ad) onayı gerekir (yoksa ya da reddedilirse null döner).
 * T çizimin etkin tablosuysa çizim kaydedilen tabloya geçer.
 */
export async function saveEditedTable(doc, T, R, confirm = null) {
  const wasUser = isUser(T), wasActive = !!doc && keyOf(plotStyleSettings(doc).table) === keyOf(T.name);
  if (keyOf(R.name) !== keyOf(T.name) && isUser(R)) { // başka bir kullanıcı tablosunu ezer
    if (!confirm || !(await confirm(R.name))) return null;
  }
  if (wasUser && keyOf(R.name) !== keyOf(T.name)) deleteUserTable(T.name);
  const S = putUserTable(R);
  invalidate(T);
  if (wasActive) setActiveTable(doc, S.name);
  return S;
}

export function plotStylesManager(H = getHost()) {
  const doc = docOf(H);
  if (!H?.openDlg) return null;
  const { h } = H;
  let sel = plotStyleSettings(doc).table || allTables()[0]?.name;
  return H.openDlg((f, resolve, close) => {
    const box = h('select', { size: 10, style: 'width:100%;font-family:inherit' });
    const info = h('p', { class: 'muted' });
    const active = h('select', {});
    const layerBox = h('div', { style: 'max-height:220px;overflow:auto' });
    const msg = h('p', { class: 'muted' });
    const cur = () => findTable(sel);
    const render = () => {
      const all = allTables();
      if (!findTable(sel)) sel = all[0]?.name;
      box.replaceChildren(...all.map((T) => h('option', { value: T.name, selected: keyOf(T.name) === keyOf(sel) }, `${T.name}${isBuiltin(T) ? '  ' + t('(yerleşik)') : ''}`)));
      const T = cur();
      info.textContent = T ? tableInfo(T) : '';
      const a = plotStyleSettings(doc).table;
      active.replaceChildren(h('option', { value: '' }, t('Yok (Siyah-beyaz seçeneği geçerli)')), ...all.map((T2) => h('option', { value: T2.name, selected: keyOf(T2.name) === keyOf(a) }, T2.name)));
      if (!a || !findTable(a)) active.value = '';
      renderLayers();
    };
    const renderLayers = () => {
      const A = findTable(plotStyleSettings(doc).table);
      if (!doc || !A || A.kind !== 'stb') { layerBox.replaceChildren(); return; }
      const s = plotStyleSettings(doc);
      const names = A.styles.map((x) => x.name);
      const rows = [...doc.layers.values()].slice(0, 2000).map((L) => {
        const cur2 = s.layers[L.name] || 'Normal';
        const sl = h('select', {}, ...names.map((nm) => h('option', { value: nm, selected: nm === cur2 }, nm)));
        if (!names.includes(cur2)) sl.prepend(h('option', { value: cur2, selected: true }, t('{name} (tabloda yok)', { name: cur2 })));
        sl.addEventListener('change', () => setLayerStyle(doc, L.name, sl.value));
        return h('tr', {}, h('td', {}, L.name), h('td', {}, sl));
      });
      layerBox.replaceChildren(h('h3', {}, t('Katman çizim stilleri ({name})', { name: A.name })),
        h('table', { class: 'grid' }, h('tbody', {}, ...rows)));
    };
    box.addEventListener('change', () => { sel = box.value; render(); });
    box.addEventListener('dblclick', () => edit());
    active.addEventListener('change', () => {
      setActiveTable(doc, active.value || null);
      msg.textContent = active.value ? t('{name} bu çizimin PDF çıktısında uygulanacak.', { name: active.value }) : t('Çizim stili tablosu kapalı.');
      renderLayers();
    });
    const imp = async () => {
      const r = await pickBytes('.ctb,.stb,.CTB,.STB');
      if (!r) return;
      try { const T = await importTableBytes(r.name, r.data); sel = T.name; render(); msg.textContent = t('{name} içe aktarıldı', { name: T.name }) + (T.checksumOk === false ? ' — ' + t('sağlama toplamı uyuşmuyor; içerik okundu, denetleyin') : ''); }
      catch (err) { msg.textContent = t('İçe aktarılamadı: {e}', { e: err.message || String(err) }); }
    };
    const exp = async () => { const T = cur(); if (!T) return; try { await exportTable(H, T); } catch (err) { msg.textContent = t('Dışa aktarılamadı: {e}', { e: err.message || String(err) }); } };
    const copy = () => { const T = cur(); if (!T) return; try { const C = putUserTable(cloneTable(T, { name: uniqueName(T.name) })); sel = C.name; render(); } catch (err) { msg.textContent = err.message; } };
    const mk = (kind) => { try { const C = putUserTable(makeTable({ kind, name: uniqueName(kind === 'stb' ? 'yeni.stb' : 'yeni.ctb') })); sel = C.name; render(); } catch (err) { msg.textContent = err.message; } };
    const del = async () => {
      const T = cur(); if (!T) return;
      if (!isUser(T)) { msg.textContent = t('Yerleşik ve çizimden gelen tablolar silinemez.'); return; }
      if (H.confirm && !(await H.confirm(t('Tablo silinsin mi?'), t('{name} bu bilgisayardan silinecek. Bu tabloyu kullanan çizimler, tablo çizime gömülüyse etkilenmez.', { name: T.name }), t('Sil')))) return;
      deleteUserTable(T.name); invalidate(T); render();
    };
    const edit = async () => {
      const T = cur(); if (!T) return;
      const base = isUser(T) ? T : cloneTable(T, { name: uniqueName(T.name) });
      const confirm = H.confirm ? (nm) => H.confirm(t('Tablonun üzerine yazılsın mı?'), t('{name} adlı bir tablo zaten var. Kaydedilirse o tablonun yerini alır.', { name: nm }), t('Üzerine yaz')) : null;
      let R = base, S = null;
      try {
        while (!S) {
          R = await plotStyleEditor(H, R);
          if (!R) break; // editör aynı diyalog kutusunu kullanır: yöneticiye dön
          S = await saveEditedTable(doc, T, R, confirm);
          if (!S) say(t('Kaydedilmedi: {name} adlı tablo zaten var.', { name: R.name }), true); // düzenlemeler kaybolmaz: editör yeniden açılır
        }
        if (S) { sel = S.name; say(t('{name} kaydedildi', { name: S.name })); }
      } catch (err) { say(err.message, true); }
      plotStylesManager(H);
    };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    f.append(h('h2', {}, t('Çizim stili tabloları (STYLESMANAGER)')),
      h('p', { class: 'muted' }, t('CTB (renge bağlı) ve STB (adlandırılmış) tabloları. Etkin tablo bu çizimin PDF çıktısına uygulanır: renk, yoğunluk, gri ton, kalınlık, çizgi tipi, uç, birleşim ve dolgu.')),
      h('div', { style: 'display:flex;gap:10px' }, h('div', { style: 'flex:1' }, box),
        h('div', { style: 'display:flex;flex-direction:column;gap:6px;min-width:140px' },
          b(t('Düzenle…'), edit), b(t('İçe aktar…'), imp), b(t('Dışa aktar…'), exp), b(t('Kopyala'), copy), b(t('Yeni CTB'), () => mk('ctb')), b(t('Yeni STB'), () => mk('stb')), b(t('Sil'), del))),
      info,
      doc ? h('label', {}, t('Bu çizimin tablosu'), active) : h('p', { class: 'muted' }, t('Açık çizim yok')),
      layerBox, msg,
      h('div', { class: 'actions' }, b(t('Kapat'), () => { resolve(true); close(); }, 'btn primary')));
    render();
  });
}

// ------------------------------------------------------------------ editör (form görünümü)
/** Tabloyu düzenler; Kaydet → yeni tablo kaydı, İptal → null. Seçili birden çok stile yalnız değiştirilen alanlar yazılır. */
export function plotStyleEditor(H, T0) {
  const { h } = H;
  const T = cloneTable(T0, { name: T0.name });
  let picked = [0];
  return H.openDlg((f, resolve, close) => {
    const nameIn = h('input', { value: T.name, style: 'width:220px' });
    const descIn = h('input', { value: T.description, style: 'width:100%' });
    const sfIn = h('input', { value: String(T.scaleFactor), style: 'width:70px' });
    const sfChk = h('input', { type: 'checkbox', checked: T.applyFactor });
    const list = h('select', { size: 18, multiple: true, style: 'width:220px;font-family:inherit' });
    const touched = new Set();
    const fld = (key, el, ev = 'change') => { el.addEventListener(ev, () => { touched.add(key); apply(); }); return el; };
    const colorMode = fld('color', h('select', {}, h('option', { value: 'obj' }, t('Nesne rengini kullan')), h('option', { value: 'rgb' }, t('Özel renk'))));
    const colorIn = fld('color', h('input', { type: 'color', value: '#000000' }), 'input');
    const gray = fld('gray', h('input', { type: 'checkbox' }));
    const dither = fld('dither', h('input', { type: 'checkbox' }));
    const screen = fld('screen', h('input', { type: 'number', min: 0, max: 100, step: 1, style: 'width:70px' }), 'input');
    const ltSel = fld('linetype', h('select', {}, h('option', { value: String(OBJ.LINETYPE) }, t('Nesne çizgi tipini kullan')), ...LT_TR().map((nm, i) => h('option', { value: String(i), title: FIXED_LINETYPES[i].name }, nm))));
    const lwSel = fld('lineweight', h('select', {}));
    const endSel = fld('end', h('select', {}, ...END_TR().map((nm, i) => h('option', { value: String(i) }, nm))));
    const joinSel = fld('join', h('select', {}, ...JOIN_TR().map((nm, i) => (nm ? h('option', { value: String(i) }, nm) : null)).filter(Boolean)));
    const fillSel = fld('fill', h('select', {}, ...Object.entries(FILL_TR()).map(([v, nm]) => h('option', { value: v }, nm))));
    const sDesc = fld('desc', h('input', { style: 'width:100%' }), 'input');
    const lwTableIn = h('input', { value: T.lineweights.slice(1).map((v) => v.toFixed(2)).join(' '), style: 'width:100%', title: t('Boşlukla ayrılmış mm değerleri (en çok 26)') });
    const newName = h('input', { placeholder: t('Yeni stil adı'), style: 'width:140px' });
    const msg = h('p', { class: 'muted' });
    const fillLw = () => lwSel.replaceChildren(h('option', { value: '0' }, t('Nesne kalınlığını kullan')), ...T.lineweights.map((v, i) => (i ? h('option', { value: String(i) }, fmtMm(v)) : null)).filter(Boolean));
    const label = (s, i) => (T.kind === 'ctb' ? `${i + 1}  ${s.name}` : s.name);
    const renderList = () => {
      list.replaceChildren(...T.styles.map((s, i) => {
        const hex = colorToHex(s.color);
        return h('option', { value: String(i), selected: picked.includes(i), style: hex ? `border-left:10px solid ${hex};padding-left:4px` : 'padding-left:14px' }, label(s, i));
      }));
    };
    const load = () => { // ilk seçili stili forma yükler
      const s = T.styles[picked[0]] || T.styles[0];
      const hex = colorToHex(s.color);
      colorMode.value = hex ? 'rgb' : 'obj'; colorIn.value = hex || '#000000'; colorIn.disabled = !hex;
      gray.checked = !!(s.colorPolicy & 2); dither.checked = !!(s.colorPolicy & 1);
      screen.value = String(Math.round(s.screen)); ltSel.value = String(s.linetype);
      fillLw(); lwSel.value = String(T.lineweights[s.lineweight] > 0 ? s.lineweight : 0);
      endSel.value = String(s.endStyle); joinSel.value = String(s.joinStyle); fillSel.value = String(s.fill); sDesc.value = s.description;
      touched.clear();
      msg.textContent = picked.length > 1 ? tn('{n} stil seçili: yalnız değiştirdiğiniz alanlar hepsine yazılır.', picked.length) : '';
    };
    const apply = () => {
      colorIn.disabled = colorMode.value !== 'rgb';
      for (const i of picked) {
        const s = T.styles[i]; if (!s) continue;
        const o = { ...s };
        if (touched.has('color')) o.color = colorMode.value === 'rgb' ? hexToColor(colorIn.value) : OBJ.COLOR;
        if (touched.has('gray')) o.colorPolicy = (o.colorPolicy & ~2) | (gray.checked ? 2 : 0);
        if (touched.has('dither')) o.colorPolicy = (o.colorPolicy & ~1) | (dither.checked ? 1 : 0);
        if (touched.has('screen')) { const v = parseNum(screen.value); if (Number.isFinite(v)) o.screen = v; }
        if (touched.has('linetype')) o.linetype = +ltSel.value;
        if (touched.has('lineweight')) o.lineweight = +lwSel.value;
        if (touched.has('end')) o.endStyle = +endSel.value;
        if (touched.has('join')) o.joinStyle = +joinSel.value;
        if (touched.has('fill')) o.fill = +fillSel.value;
        if (touched.has('desc')) o.description = sDesc.value;
        o.modeColor = o.color;
        T.styles[i] = makeStyle(o);
      }
      if (touched.has('color')) renderList();
    };
    list.addEventListener('change', () => { picked = [...list.selectedOptions].map((op) => +op.value); if (!picked.length) picked = [0]; load(); });
    lwTableIn.addEventListener('change', () => {
      const vals = lwTableIn.value.split(/[\s;]+/).map((x) => parseNum(x)).filter((v) => Number.isFinite(v) && v > 0 && v < 100).slice(0, 26);
      T.lineweights = [0, ...(vals.length ? vals : LINEWEIGHTS_MM.slice(1))];
      lwTableIn.value = T.lineweights.slice(1).map((v) => v.toFixed(2)).join(' ');
      for (const s of T.styles) if (s.lineweight >= T.lineweights.length) s.lineweight = OBJ.LINEWEIGHT;
      load();
    });
    const addStyle = () => {
      const nm = newName.value.trim().slice(0, 255);
      if (!nm) return;
      if (T.styles.some((s) => s.name.toLocaleUpperCase('tr') === nm.toLocaleUpperCase('tr'))) { msg.textContent = t('"{name}" adlı stil zaten var.', { name: nm }); return; }
      T.styles.push(makeStyle({ name: nm })); picked = [T.styles.length - 1]; newName.value = ''; renderList(); load();
    };
    enterRuns(addStyle, newName);
    const delStyle = () => {
      const keep = picked.filter((i) => i === 0);
      if (picked.every((i) => i === 0)) { msg.textContent = t('Normal stili silinemez.'); return; }
      T.styles = T.styles.filter((_, i) => i === 0 || !picked.includes(i));
      picked = keep.length ? keep : [0]; renderList(); load();
    };
    const save = () => {
      const sf = parseNum(sfIn.value);
      const R = makeTable({ ...T, name: nameIn.value.trim() || T.name, description: descIn.value, scaleFactor: Number.isFinite(sf) && sf > 0 ? sf : 1, applyFactor: sfChk.checked, builtin: false });
      if (keyOf(R.name) !== keyOf(T0.name) && builtins().some((B) => keyOf(B.name) === keyOf(R.name))) { msg.textContent = t('Yerleşik tablo adı kullanılamaz.'); return; }
      resolve(R); close();
    };
    const b = (tt, fn, cls = 'btn small') => h('button', { class: cls, type: 'button', onclick: fn }, tt);
    const row = (lab, el) => h('label', { style: 'display:flex;justify-content:space-between;gap:8px;align-items:center' }, h('span', {}, lab), el);
    f.append(h('h2', {}, t('Çizim stili tablosu düzenleyici — {name}', { name: T0.name })),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap;align-items:end' }, h('label', {}, t('Dosya adı'), nameIn), h('label', {}, t('Ölçek çarpanı'), sfIn),
        h('label', { class: 'chk' }, sfChk, t('ISO olmayan çizgi tiplerine ve dolgu desenlerine uygula'))),
      h('label', {}, t('Açıklama'), descIn),
      h('div', { style: 'display:flex;gap:12px;margin-top:8px' },
        h('div', {}, list, T.kind === 'stb' ? h('div', { class: 'row', style: 'gap:4px;margin-top:4px' }, newName, b(t('Ekle'), addStyle), b(t('Sil'), delStyle)) : null),
        h('div', { style: 'flex:1;display:flex;flex-direction:column;gap:6px;min-width:300px' },
          row(t('Renk'), h('span', {}, colorMode, ' ', colorIn)), row(t('Gri tona çevir'), gray), row(t('Titreme (dither)'), dither),
          row(t('Yoğunluk (%)'), screen), row(t('Çizgi tipi'), ltSel), row(t('Kalınlık'), lwSel), row(t('Çizgi ucu'), endSel),
          row(t('Çizgi birleşimi'), joinSel), row(t('Dolgu'), fillSel), row(t('Stil açıklaması'), sDesc),
          h('label', {}, t('Kalınlık tablosu (mm)'), lwTableIn))),
      msg,
      h('div', { class: 'actions' }, b(t('İptal'), () => { resolve(null); close(); }, 'btn'), b(t('Kaydet'), save, 'btn primary')));
    renderList(); load();
  });
}

// ------------------------------------------------------------------ yazdırma diyaloğu seçicisi
/**
 * Yazdırma / PDF diyaloğu için tablo seçici (main.js çizdirme diyaloğuna eklenebilir; seçim çizimin ayarına yazılır).
 * @returns {{el, read(): string|null}}
 */
export function plotStylePicker(H = getHost()) {
  const { h } = H;
  const doc = docOf(H);
  const sel = h('select', {}, h('option', { value: '' }, t('Yok')), ...allTables().map((T) => h('option', { value: T.name }, T.name)));
  sel.value = plotStyleSettings(doc).table || '';
  if (sel.value && !findTable(sel.value)) sel.value = '';
  sel.addEventListener('change', () => setActiveTable(doc, sel.value || null));
  const btn = h('button', { class: 'btn small', type: 'button', title: t('Çizim stili tabloları (STYLESMANAGER)'), onclick: () => plotStylesManager(H) }, '…');
  return { el: h('span', { style: 'display:inline-flex;gap:6px;align-items:center' }, sel, btn), read: () => sel.value || null };
}

/** Testler için: depo durumunu sıfırlar */
export function _resetPlotStyleStore() { userTables = null; drawingTables.clear(); BUILTIN = null; }

registerAction('plotStylesManager', () => plotStylesManager());
registerCommand(['STYLESMANAGER', 'CIZIMSTILLERI', 'ÇİZİMSTİLLERİ', 'CTB', 'PLOTSTYLETABLES'], 'plotStylesManager');
registerMenuItem({ label: t('Çizim stili tabloları (STYLESMANAGER)'), run: () => plotStylesManager() });
