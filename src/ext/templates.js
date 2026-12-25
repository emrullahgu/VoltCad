// Çizim şablonları — arayüz ve komutlar. Mantık: src/templates.js · docs/features/sablonlar.md
//   NEW            şablon penceresi (FILEDIA = 0: komut satırından dosya; '.' boş çizim)
//   QNEW, sekme çubuğundaki "+"   varsayılan şablonla sormadan; varsayılan yoksa boş metrik çizim
//   TEMPLATES (ŞABLONLAR)         varsayılan şablon, ekleme, listeden kaldırma
//   SAVETEMPLATE (ŞABLONKAYDET)   açık çizimi şablon olarak kaydet (.dxf / .vcad; .dwt yazılmaz)
// Masaüstünde şablon her seferinde kendi yolundan okunur (ağdaki ortak şablon güncel kalır); tarayıcıda bir kopyası IndexedDB'de durur.
import { registry, registerCommand, registerAction, registerMenuItem, registerSysvar, getSysvar, getHost } from '../ext-api.js';
import { TEMPLATE_EXTS, LIST_KEY, BLANKS, readTemplate, blankTemplate, parseList, addTemplate, removeTemplate } from '../templates.js';
import { FORMATS, formatLabel, dxfVerOf, idOfSaveFormat } from '../savefmt.js';
import { stemOf, extOf } from '../filename.js';
import { t, tn } from '../i18n.js';

const H = () => getHost();
const desktop = () => (typeof window !== 'undefined' && window.desktop?.openFile ? window.desktop : null);
const store = (() => { try { return globalThis.localStorage || null; } catch { return null; } })();
const msg = (m, err = false) => (H()?.toast || H()?.app?.message)?.(m, err);
let list = parseList(store?.getItem?.(LIST_KEY));
let unsaved = false; // yazılamayan liste bellekte kalır
const persist = () => { try { store?.setItem?.(LIST_KEY, JSON.stringify(list)); unsaved = false; } catch (err) { unsaved = true; console.warn('Şablon listesi', err); } };
/** Başka tarayıcı sekmesi listeyi değiştirmiş olabilir: her okuma ve değişiklikten önce (yoksa onun eklediği silinir, aynı kimlik iki şablona verilirdi) */
const refresh = () => { try { const s = unsaved ? null : store?.getItem?.(LIST_KEY); if (s) list = parseList(s); } catch { /* depo kapalı */ } };
const DATA = (id) => 'template:' + id;
const idb = () => H()?.tabCore?.idb?.();

const blankLabel = (id) => (id === 'inch' ? t('Boş çizim (inç)') : t('Boş çizim (metrik, mm)'));
const labelOf = (id) => (BLANKS[id] ? blankLabel(id) : list.items.find((x) => x.id === id)?.name || blankLabel('mm'));
registerSysvar('QNEWTEMPLATE', { type: 'string', readOnly: true, desc: t('QNEW ve yeni sekme düğmesinin varsayılan şablonu (ŞABLONLAR komutuyla seçilir)'), get: () => { refresh(); return labelOf(list.def); } });

/** Listedeki şablonun içeriği | hata */
async function load(id) {
  if (BLANKS[id]) return blankTemplate(id);
  const x = list.items.find((i) => i.id === id);
  if (!x) throw new Error(t('Şablon listede yok.'));
  const D = desktop();
  const data = x.path && D ? (await D.openPath(x.path))?.data : await idb()?.get(DATA(id));
  if (!data) throw new Error(t('dosya bulunamadı ya da okunamıyor: {path}', { path: x.path || x.name }));
  return readTemplate(data, H().app.parseCad);
}
/** Baytlardan listeye */
async function remember({ name, path, data }) {
  refresh();
  const old = { ...list }, id = addTemplate(list, { name, path: desktop() ? path || null : null });
  if (!list.items[0].path) { try { await idb().put(DATA(id), data); } catch (err) { list.items = old.items; throw new Error(t('Dosya kaydedilemedi: {msg}', { msg: err?.message || err })); } } // içeriği saklanamayan şablon listede kalmaz
  persist();
  return id;
}
function create(tpl, name) {
  if (H().app.fileOps.new(tpl) === false) return false;
  if (name) msg(t('Yeni çizim {name} şablonundan oluşturuldu; ilk kayıtta ad sorulur.', { name }));
  if (tpl.warnings?.length) msg(tpl.warnings.join(' · '), true);
  return true;
}
/** Listeden oluştur. @returns {Promise<boolean>} */
async function createFrom(id) {
  try { return create(await load(id), BLANKS[id] ? '' : labelOf(id)); } catch (err) {
    console.error(err);
    msg(t('{name} şablonu açılamadı: {msg}', { name: labelOf(id), msg: err.message }), true);
    return false;
  }
}
async function pickFile() {
  const D = desktop();
  if (D) return D.openFile([{ name: t('Çizim şablonu'), extensions: [...TEMPLATE_EXTS] }]);
  const f = await new Promise((res) => { const i = H().h('input', { type: 'file', accept: TEMPLATE_EXTS.map((x) => '.' + x).join(',') }); i.onchange = () => res(i.files[0] || null); i.oncancel = () => res(null); i.click(); });
  return f ? { name: f.name, data: new Uint8Array(await f.arrayBuffer()), path: null } : null;
}
/** Dosyayı doğrula ve listeye ekle → kimlik | null */
async function addFile() {
  try {
    const f = await pickFile();
    if (!f) return null;
    await readTemplate(f.data, H().app.parseCad); // okunamayan dosya listeye girmez
    return await remember(f);
  } catch (err) { console.error(err); msg(t('Şablon okunamadı: {msg}', { msg: err.message }), true); return null; }
}

/** manage: yalnız yönetim (Oluştur düğmesi yok) → seçilen kimlik | null */
function templateDialog({ manage = false, select = list.def } = {}) {
  const { h, openDlg } = H();
  return openDlg((f, resolve, close) => {
    const sel = h('select', { autofocus: true, size: '9', style: 'width:100%', 'aria-label': t('Şablonlar') });
    const info = h('p', { class: 'muted', 'aria-live': 'polite', style: 'word-break:break-all' });
    const del = h('button', { class: 'btn', type: 'button', onclick: () => { const id = sel.value; refresh(); removeTemplate(list, id); idb()?.del(DATA(id)); persist(); fill(list.def); } }, t('Listeden kaldır'));
    const def = h('button', { class: 'btn', type: 'button', onclick: () => { refresh(); if (BLANKS[sel.value] || list.items.some((x) => x.id === sel.value)) list.def = sel.value; persist(); fill(list.def); } }, t('Varsayılan yap'));
    const add = h('button', { class: 'btn', type: 'button', onclick: async () => { const id = await addFile(); if (id) fill(id); sel.focus?.(); } }, t('Dosyadan ekle…'));
    const sync = () => {
      const x = list.items.find((i) => i.id === sel.value);
      del.disabled = !x; def.disabled = sel.value === list.def;
      info.textContent = x ? x.path || t('Kopyası bu tarayıcıda saklanır.') : t('Şablonsuz: yalnız 0 katmanı ve standart stiller.');
    };
    const fill = (id) => {
      sel.replaceChildren(...[...Object.keys(BLANKS), ...list.items.map((x) => x.id)].map((k) => h('option', { value: k, selected: k === id }, labelOf(k) + (k === list.def ? ' — ' + t('varsayılan') : ''))));
      sel.value = id; sync();
    };
    const ok = () => { resolve(sel.value); close(); };
    sel.addEventListener('change', sync);
    if (!manage) { sel.addEventListener('dblclick', ok); sel.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } }); }
    f.append(h('h2', {}, manage ? t('Çizim şablonları') : t('Yeni çizim — şablon seç')), sel, info,
      h('div', { class: 'row' }, add, def, del),
      h('p', { class: 'muted' }, t('DWT, DXF, VCAD ve DWG dosyaları şablon olabilir. Şablon dosyası değişmez. Varsayılan şablonu QNEW komutu ve sekme çubuğundaki + düğmesi sormadan kullanır.')),
      h('div', { class: 'actions' }, h('button', { class: manage ? 'btn primary' : 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, manage ? t('Kapat') : t('Vazgeç')),
        manage ? null : h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Oluştur'))));
    fill(select);
  });
}

async function commandLine(ed) {
  const typed = await ed.ask('string', t('Şablon dosyasını girin (boş çizim için .) <{name}>:', { name: labelOf(list.def) }), null, { spaces: true }).then((s) => String(s ?? '').trim().replace(/^"(.*)"$/, '$1'), () => null);
  if (typed == null) return false;
  if (!typed) return createFrom(list.def);
  if (typed === '.') return createFrom('mm');
  const x = list.items.find((i) => i.name.toLowerCase() === typed.toLowerCase() || stemOf(i.name).toLowerCase() === typed.toLowerCase());
  if (x) return createFrom(x.id);
  const f = await desktop()?.openPath(typed); // ana süreç yalnız daha önce seçilmiş dosyaları yoldan okur
  if (!f) { msg(t('Şablon bulunamadı: {name}. Önce ŞABLONLAR komutuyla ekleyin.', { name: typed }), true); return false; }
  try { return create(await readTemplate(f.data, H().app.parseCad), f.name); } catch (err) { msg(t('Şablon okunamadı: {msg}', { msg: err.message }), true); return false; }
}

registry.templates = {
  /** NEW (ask) / QNEW. Kaydedilmemiş değişiklik sorusu çağırandadır (src/ext/cmdwrap.js) */
  async start(ed, ask) {
    refresh();
    if (!ask) { if (!(await createFrom(list.def)) && !BLANKS[list.def]) await registry.templates.start(ed, true); return; } // okunamayan varsayılan sessizce boş çizime dönmez
    if (Number(getSysvar('FILEDIA', 1)) === 0) { await commandLine(ed); return; }
    const id = await templateDialog();
    if (id) await createFrom(id);
  },
  /** AÇ / sürükle-bırak ile gelen .dwt: AutoCAD'deki gibi yeni çizim (üzerine yazılmaz) */
  async openFile(name, data) {
    try { return create(await readTemplate(data, H().app.parseCad), name); } catch (err) { console.error(err); msg(t('Şablon okunamadı: {msg}', { msg: err.message }), true); return false; }
  },
  get list() { return list; }, remember,
  reset() { list = parseList(null); persist(); },
};

registerCommand(['TEMPLATES', 'SABLONLAR', 'ŞABLONLAR'], 'templates');
registerAction('templates', () => { refresh(); templateDialog({ manage: true }); });

registerCommand(['SAVETEMPLATE', 'SABLONKAYDET', 'ŞABLONKAYDET'], 'savetemplate');
registerAction('savetemplate', () => { saveTemplate().catch((err) => { console.error(err); msg(String(err?.message || err), true); }); });
async function saveTemplate() {
  const host = H(), sv = host?.app?.fileOps?.saver;
  if (!sv) { msg(t('Bu ortamda dosya işlemi yok.'), true); return; }
  const { h } = host, cur = idOfSaveFormat(getSysvar('SAVEFORMAT', 'DXF2004')), n = host.modelDoc?.items?.size || 0;
  const v = await host.openDlg((f, resolve, close) => {
    const stem = (s) => (TEMPLATE_EXTS.includes(extOf(s)) ? stemOf(s) : s);
    const name = h('input', { autofocus: true, value: stem(host.app.fileName || t('Yeni çizim.dxf')) + '_sablon' });
    const fmt = h('select', {}, ...FORMATS.filter((x) => x.id === 'vcad' || dxfVerOf(x.id)).map((x) => h('option', { value: x.id, selected: x.id === (cur === 'dxfr12' ? 'dxf2004' : cur) }, formatLabel(x.id))));
    const def = h('input', { type: 'checkbox' });
    const ok = () => { const s = name.value.trim().replace(/[\\/:*?"<>|]/g, '_'); if (!s) { name.focus(); return; } resolve({ name: stem(s), fmt: fmt.value, def: def.checked }); close(); };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Şablon olarak kaydet')), h('label', {}, t('Ad'), name), h('label', {}, t('Dosya biçimi'), fmt),
      h('label', { class: 'chk' }, def, t('Varsayılan şablon yap (QNEW ve + düğmesi)')),
      h('p', { class: 'muted' }, tn('Katmanlar, stiller, bloklar, paftalar ve çizimdeki {n} nesne şablona yazılır. DWT biçimi yazılmaz; DXF ya da VCAD şablon kullanılır.', n, { n })),
      h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Kaydet'))));
  });
  if (!v) return;
  let saved = null;
  await sv.exportCopy(v.fmt, { name: v.name + (v.fmt === 'vcad' ? '.vcad' : '.dxf'), empty: true, done: (r, m) => { saved = { name: r.name, path: r.path || null, data: m.data, lost: m.lost || [], changed: m.changed || [] }; } });
  if (!saved) return;
  const id = await remember(saved);
  if (v.def) { list.def = id; persist(); }
  const loss = [...saved.lost, ...saved.changed].join('; '); // ileti kutusu tektir: kayıt sonucundaki kayıplar bu iletiyle silinmesin
  msg((v.def ? t('{name} şablon listesine eklendi ve varsayılan yapıldı.', { name: saved.name }) : t('{name} şablon listesine eklendi.', { name: saved.name })) + (loss ? ` ${loss}.` : ''), saved.lost.length > 0);
}
registerMenuItem({ label: t('Şablon olarak kaydet… — SAVETEMPLATE'), kbd: 'SAVETEMPLATE', run: () => H().editor.run('SAVETEMPLATE') });
registerMenuItem({ label: t('Çizim şablonları… — TEMPLATES'), kbd: 'TEMPLATES', run: () => H().editor.run('TEMPLATES') });
