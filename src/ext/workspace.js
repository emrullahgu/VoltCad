// Ü5.2 — Çalışma alanları (AutoCAD Workspaces): palet düzeni + durum çubuğu düğmeleri adlandırılıp saklanır.
// Saf mantık ve depo biçimi: src/workspace/store.js. Ayrıntı: docs/features/workspaces.md
//
// Komutlar (AutoCAD adı / Türkçe):
//   WORKSPACE (CALISMAALANI)     [Geçerli yap / Farklı kaydet / Yeniden adlandır / Sil / Ayarlar / ?]
//   WSSAVE (CALISMAALANIKAYDET)  Kaydet penceresi; -WSSAVE komut satırından
//   WSSETTINGS (CALISMAALANIAYARLARI)   menü sırası, görünürlük, ad, silme, otomatik kayıt
//   WSRESET (VARSAYILANCALISMAALANI)    tek adımda yerleşik "Varsayılan" (Drafting & Annotation)
//   WSEXPORT / WSIMPORT (PROFILDISAAKTAR / PROFILICEAKTAR)   profil dosyası (JSON)
// Sistem değişkenleri: WSCURRENT, WSAUTOSAVE. Durum çubuğundaki dişli menüsü aynı işleri süren komutu kesmeden yapar.
import { registerCommand, registerAction, registerTool, registerInit, registerSysvar, registerMenuItem, setSysvar, getHost } from '../ext-api.js';
import { t, tn, getLang } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { showMenu } from './ctxmenu.js';
import { statusPrefs } from './statusbar.js';
import * as W from '../workspace/store.js';

const HAS_DOM = typeof document !== 'undefined' && typeof window !== 'undefined';
const GEAR = '<svg viewBox="0 0 24 24" style="width:14px;height:14px" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/><circle cx="12" cy="12" r="6.4"/></svg>';
const app = () => getHost()?.app;
const msg = (m, err = false) => { const a = app(); if (a?.message) a.message(m, err); else getHost()?.toast?.(m, err); };
/** Yerleşik alanın arayüzdeki adı: Türkçede "Varsayılan", öteki dillerde AutoCAD'deki "Drafting & Annotation" */
export const defaultName = () => W.DEFAULT_ALIASES[getLang() === 'tr' ? 0 : 1];

// ---------------------------------------------------------------- depo
// Her işlemde depodan okunur: ikinci pencere / sekmenin kaydettiği alan ezilmez
let mem = null, btn = null; // mem: depoya yazılamadıysa oturum boyunca bellekteki kopya
function load() {
  let raw = null;
  try { raw = JSON.parse(globalThis.localStorage?.getItem(W.WS_KEY) || 'null'); } catch { /* bozuk ya da erişilemiyor */ }
  return W.normalizeStore(mem || raw, { defaultName: defaultName() });
}
/** Sistem değişkeni yoklaması sık çağırır: depo değişmedikçe yeniden çözülmez */
let peeked = { raw: undefined, S: null };
function peek() {
  if (mem) return load(); // depoya yazılamadı: ham metin eski kalır
  let raw = null;
  try { raw = globalThis.localStorage?.getItem(W.WS_KEY) ?? null; } catch { /* erişilemiyor */ }
  if (!peeked.S || raw == null || raw !== peeked.raw) peeked = { raw, S: load() };
  return peeked.S;
}
/** Dönüş: kalıcı yazıldı mı. false ise hata iletisi gösterilmiştir; başarı iletisi onu örtmesin */
function store(S) {
  const raw = JSON.stringify(S);
  let ok = true;
  peeked = { raw: undefined, S: null };
  try { localStorage.setItem(W.WS_KEY, raw); mem = null; } catch { ok = false; mem = JSON.parse(raw); msg(t('Çalışma alanları bu cihaza kaydedilemedi (depolama dolu ya da kapalı).'), true); }
  paintButton(S);
  return ok;
}

const dock = () => app()?.dock?.manager || null;
function needDock() { const D = dock(); if (!D) throw new Error(t('Arayüz henüz hazır değil.')); return D; }
const snapshot = () => W.makeData(needDock().layout, statusPrefs.get(), app()?.menus?.ribbon?.snapshot(), app()?.menus?.bars?.());
const opts = () => ({ rtl: !!dock()?.rtl, height: HAS_DOM ? window.innerHeight : undefined });
function applyData(d) {
  needDock().apply(d.layout);
  statusPrefs.set(d.status);
  if (d.bars) app()?.menus?.setBars?.(d.bars);
  if (d.ribbon) app()?.menus?.ribbon?.restore(d.ribbon);
}

const ERR = {
  empty: () => t('Çalışma alanı adı boş olamaz.'),
  long: () => t('Çalışma alanı adı en çok {n} karakter olabilir.', { n: W.MAX_NAME }),
  chars: () => t('Çalışma alanı adında şu karakterler kullanılamaz: {c}', { c: '< > / \\ " : ; ? * | = `' }),
  exists: () => t('Bu adda bir çalışma alanı zaten var.'),
  missing: () => t('Çalışma alanı bulunamadı.'),
  builtin: () => t('Yerleşik çalışma alanı yeniden adlandırılamaz ve silinemez.'),
  current: () => t('Geçerli çalışma alanı silinemez.'),
  full: () => t('En çok {n} çalışma alanı saklanabilir.', { n: W.MAX_ITEMS }),
  json: () => t('Dosya okunamadı: geçerli bir JSON değil.'),
  format: () => t('Bu dosya bir VoltCAD profil dosyası değil.'),
  version: () => t('Profil dosyası bu sürümün desteklemediği bir biçimde.'),
};
const errText = (e) => (e instanceof W.WsError && ERR[e.code] ? ERR[e.code]() : e.message);
/** İşlemi çalıştırır; hata iletisini gösterir. Dönüş: başarılı mı */
function attempt(fn) { try { fn(); return true; } catch (e) { msg(errText(e), true); return false; } }

// ---------------------------------------------------------------- işlemler
const narrowNote = () => (dock()?.on ? '' : ' ' + t('Palet düzeni geniş ekranda görünür.'));
function setCurrent(name) {
  const S = load(), w = W.findWs(S, name);
  if (!w) throw new Error(t('Çalışma alanı bulunamadı: {name}', { name: W.cleanName(name) }));
  activate(S, w.id);
  return w.name;
}
function activate(S, id) {
  needDock();
  const d = W.switchTo(S, id, snapshot, opts());
  applyData(d);
  return store(S);
}
function pick(id) { attempt(() => { const S = load(); if (activate(S, id)) msg(t('Geçerli çalışma alanı: {name}', { name: W.currentWs(S).name }) + narrowNote()); }); }
export function resetWorkspace() {
  return attempt(() => {
    needDock();
    const S = load(), d = W.resetDefault(S, snapshot, opts());
    applyData(d);
    if (store(S)) msg(t('Varsayılan çalışma alanı yüklendi.') + narrowNote());
  });
}
function save(name) {
  return attempt(() => { const S = load(), w = W.saveAs(S, name, snapshot()); if (store(S)) msg(t('Çalışma alanı kaydedildi: {name}', { name: w.name })); });
}
function listText(S) { return S.items.map((w) => (w.id === S.current ? '* ' : '  ') + w.name).join('\n'); }
function showList() {
  const S = load(), a = app();
  if (a?.showText) a.showText(t('Çalışma alanları (* geçerli)'), listText(S)); else msg(listText(S).split('\n').join(' | '));
}

// ---------------------------------------------------------------- WORKSPACE (komut satırı)
export const WS_KEYWORDS = Object.freeze([
  { key: 'setCurrent', tr: 'Geçerli yap' }, { key: 'SaveAs', tr: 'Farklı kaydet' }, { key: 'Rename', tr: 'Yeniden adlandır' },
  { key: 'Delete', tr: 'Sil' }, { key: 'SEttings', tr: 'Ayarlar' }, { key: '?' },
]);
const LIST_KW = [WS_KEYWORDS[5]];
const YESNO = [{ key: 'Yes', tr: 'Evet' }, { key: 'No', tr: 'Hayır' }];

/** start: 'main' | 'saveas' (-WSSAVE) */
export function workspaceTool(ed, start = 'main') {
  let z;
  const title = start === 'saveas' ? 'WSSAVE' : t('ÇALIŞMA ALANI');
  const done = () => { ed.finishTool(); return true; };
  /** Ad istemi; Enter: varsayılan ad (yoksa komut biter); ?: liste */
  const askName = (text, def, use) => {
    const go = (s) => use(s);
    prompt(ed, z, text, {
      title, inputKind: 'string', or: false, spaces: true, keywords: LIST_KW, default: def || undefined,
      onKeyword: () => { showList(); askName(text, def, use); return true; },
      onValue: (s) => { go(s); return true; }, onEnter: () => { if (def) go(def); else done(); return true; },
    });
    return true;
  };
  /** Var olan alanı ister; bulunamazsa yeniden sorar */
  const askExisting = (text, def, use) => askName(text, def, (s) => {
    const w = W.findWs(load(), s);
    if (w) use(w); else { msg(t('Çalışma alanı bulunamadı: {name}', { name: W.cleanName(s) }), true); askExisting(text, def, use); }
  });
  const saveAs = () => askName(t('Çalışma alanını farklı kaydet'), W.currentWs(load()).name, (s) => {
    const S = load(), w = W.findWs(S, s), p = w ? null : W.nameProblem(S, s);
    if (p) { msg(ERR[p](), true); saveAs(); return; }
    if (!w) { save(s); done(); return; }
    prompt(ed, z, t('"{name}" çalışma alanı zaten var. Değiştirilsin mi?', { name: w.name }), {
      title, inputKind: 'keyword', or: false, keywords: YESNO, default: 'no',
      onKeyword: (id) => { if (id === 'yes') { save(w.name); done(); } else saveAs(); return true; },
    });
  });
  const rename = () => askExisting(t('Yeniden adlandırılacak çalışma alanının adını girin'), W.currentWs(load()).name, (w) => {
    if (w.id === W.DEFAULT_ID) { msg(ERR.builtin(), true); done(); return; }
    const next = () => askName(t('Çalışma alanının yeni adını girin'), null, (s) => {
      if (attempt(() => { const S = load(); W.rename(S, w.id, s); if (store(S)) msg(t('Yeniden adlandırıldı: {old} → {name}', { old: w.name, name: W.cleanName(s) })); })) done(); else next();
    });
    next();
  });
  const del = () => askExisting(t('Silinecek çalışma alanının adını girin'), null, (w) => {
    attempt(() => { const S = load(); W.remove(S, w.id); if (store(S)) msg(t('Çalışma alanı silindi: {name}', { name: w.name })); });
    done();
  });
  const main = () => prompt(ed, z, t('Çalışma alanı seçeneğini girin'), {
    title, inputKind: 'keyword', or: false, keywords: WS_KEYWORDS, default: 'setcurrent',
    onKeyword: (id) => {
      if (id === 'setcurrent') return askExisting(t('Geçerli yapılacak çalışma alanının adını girin'), W.currentWs(load()).name, (w) => { pick(w.id); done(); });
      if (id === 'saveas') { saveAs(); return true; }
      if (id === 'rename') return rename();
      if (id === 'delete') return del();
      if (id === 'settings') { done(); settingsDialog(); return true; }
      showList(); main(); return true;
    },
  });
  return promptTool(ed, { start(tool) { z = tool; if (start === 'saveas') saveAs(); else main(); } });
}

/** WSCURRENT komut olarak yazılınca: ad boşluk içerebilir ("Drafting & Annotation"), bu yüzden genel SETVAR aracı kullanılmaz */
function wsCurrentTool(ed) {
  const cur = () => W.currentWs(load()).name;
  return promptTool(ed, {
    start(z) {
      prompt(ed, z, t('{k} için yeni değer girin', { k: 'WSCURRENT' }), {
        inputKind: 'string', spaces: true, default: `"${cur()}"`,
        onValue: (s) => { if (attempt(() => setSysvar('WSCURRENT', s))) ed.finishTool(`WSCURRENT = "${cur()}"`); return true; },
        onEnter: () => { ed.finishTool(); return true; },
      });
    },
  });
}

const def = (names, id, fn) => { registerCommand(names, id); registerAction(id, fn); };
registerCommand(['WORKSPACE', 'CALISMAALANI', 'ÇALIŞMAALANI'], 'workspace');
registerTool('workspace', (ed) => workspaceTool(ed));
registerCommand(['-WSSAVE', '-CALISMAALANIKAYDET', '-ÇALIŞMAALANIKAYDET'], 'wssavecl');
registerTool('wssavecl', (ed) => workspaceTool(ed, 'saveas'));
registerCommand(['WSCURRENT'], 'sv_wscurrent');
registerTool('sv_wscurrent', (ed) => wsCurrentTool(ed));
def(['WSSAVE', 'CALISMAALANIKAYDET', 'ÇALIŞMAALANIKAYDET'], 'wssave', () => saveDialog());
def(['WSSETTINGS', 'CALISMAALANIAYARLARI', 'ÇALIŞMAALANIAYARLARI'], 'wssettings', () => settingsDialog());
def(['WSRESET', 'VARSAYILANCALISMAALANI', 'VARSAYILANÇALIŞMAALANI'], 'wsreset', () => resetWorkspace());
def(['WSEXPORT', 'PROFILDISAAKTAR', 'PROFİLDIŞAAKTAR'], 'wsexport', () => exportFile());
def(['WSIMPORT', 'PROFILICEAKTAR', 'PROFİLİÇEAKTAR'], 'wsimport', () => importFile());
registerMenuItem({ label: t('Çalışma alanı ayarları…'), kbd: 'WSSETTINGS', run: () => settingsDialog() });
registerMenuItem({ label: t('Varsayılan çalışma alanına dön'), kbd: 'WSRESET', run: () => resetWorkspace() });

registerSysvar('WSCURRENT', {
  type: 'string', scope: 'registry', desc: t('Geçerli çalışma alanının adı; atanınca o çalışma alanına geçilir'),
  get: () => W.currentWs(peek()).name, set: (v) => { setCurrent(v); },
  normalize: (v) => {
    const w = W.findWs(load(), v);
    if (!w) throw new Error(t('Çalışma alanı bulunamadı: {name}', { name: W.cleanName(v) }));
    return w.name;
  },
});
registerSysvar('WSAUTOSAVE', {
  type: 'int', values: [0, 1], default: 0, scope: 'registry', desc: t('Başka çalışma alanına geçerken değişiklikleri kaydet (0/1)'),
  get: () => (peek().autosave ? 1 : 0), set: (v) => { const S = load(); S.autosave = v === 1; store(S); },
});

// ---------------------------------------------------------------- pencereler
const btnEl = (h, label, onclick, cls = '') => h('button', { type: 'button', class: 'btn ' + cls, onclick }, label);

async function saveDialog() {
  const H = getHost(), { h, openDlg } = H;
  const name = await openDlg((f, resolve, close) => {
    const S = load();
    const inp = h('input', { type: 'text', list: 'ws-names', maxlength: String(W.MAX_NAME), autofocus: true, 'aria-label': t('Ad') });
    const cur = W.currentWs(S);
    inp.value = cur.id === W.DEFAULT_ID ? '' : cur.name;
    const note = h('p', { class: 'muted', role: 'status' });
    const ok = () => {
      const w = W.findWs(S, inp.value), p = w ? null : W.nameProblem(S, inp.value);
      if (p) { note.textContent = ERR[p](); inp.focus(); return; }
      resolve(w ? w.name : W.cleanName(inp.value)); close();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Çalışma alanını kaydet')), inp,
      h('datalist', { id: 'ws-names' }, ...S.items.map((w) => h('option', { value: w.name }))),
      h('p', { class: 'muted' }, t('Palet düzeni, şerit tercihleri ve durum çubuğundaki düğmeler kaydedilir.')), note,
      h('div', { class: 'actions' }, btnEl(h, t('Vazgeç'), () => { resolve(null); close(); }), btnEl(h, t('Kaydet'), ok, 'primary')));
  });
  if (!name) return false;
  if (W.findWs(load(), name) && !(await H.confirm(t('Çalışma alanını kaydet'), t('"{name}" çalışma alanı zaten var. Değiştirilsin mi?', { name }), t('Değiştir')))) return false;
  return save(name);
}

function settingsDialog() {
  const { h, openDlg } = getHost();
  return openDlg((f, resolve, close) => {
    const S = load(); // Tamam'a kadar yalnız bu kopya değişir
    let rows = S.items.map((w) => ({ w, name: w.name, hidden: w.hidden }));
    const note = h('p', { class: 'muted', role: 'status' }), body = h('tbody');
    const render = () => body.replaceChildren(...rows.map((r, i) => {
      const fixed = r.w.id === W.DEFAULT_ID, cur = r.w.id === S.current;
      const vis = h('input', { type: 'checkbox', checked: !r.hidden, 'aria-label': t('Menüde göster: {name}', { name: r.name }), onchange: (e) => { r.hidden = !e.target.checked; } });
      const nm = h('input', { type: 'text', disabled: fixed, maxlength: String(W.MAX_NAME), 'aria-label': t('Ad'), oninput: (e) => { r.name = e.target.value; } });
      nm.value = r.name;
      const move = (d) => { [rows[i], rows[i + d]] = [rows[i + d], rows[i]]; render(); };
      const small = (label, title, fn, off) => h('button', { type: 'button', class: 'btn small', style: off ? 'opacity:.35;cursor:default' : null, title, 'aria-label': title, disabled: off, onclick: fn }, label);
      return h('tr', {}, h('td', {}, vis), h('td', { style: 'width:100%' }, nm), h('td', { class: 'muted' }, cur ? t('geçerli') : fixed ? t('yerleşik') : ''),
        h('td', { style: 'white-space:nowrap' }, small('↑', t('Yukarı taşı'), () => move(-1), i === 0), ' ', small('↓', t('Aşağı taşı'), () => move(1), i === rows.length - 1), ' ',
          small('×', t('Sil'), () => { rows = rows.filter((x) => x !== r); render(); }, fixed || cur)));
    }));
    const radio = (on, label) => h('label', { class: 'chk' }, h('input', { type: 'radio', name: 'ws-auto', value: on ? '1' : '0', checked: S.autosave === on }), label);
    const auto = [radio(false, t('Değişiklikleri kaydetme')), radio(true, t('Değişiklikleri otomatik kaydet'))];
    const label = h('input', { type: 'checkbox', checked: S.label });
    const ok = () => {
      // adlar yeni kümede birlikte denetlenir (iki alanın adı değiş tokuş edilebilir)
      const N = load(), seen = new Set(S.items.map((w) => w.id)), added = N.items.filter((w) => !seen.has(w.id)); // pencere açıkken başka sekmede eklenenler
      const T = { ...S, items: [W.byId(S, W.DEFAULT_ID), ...added] };
      for (const r of rows) {
        if (r.w.id === W.DEFAULT_ID) continue;
        const p = W.nameProblem(T, r.name);
        if (p) { note.textContent = `${W.cleanName(r.name) || '—'}: ${ERR[p]()}`; return; }
        T.items.push({ ...r.w, name: W.cleanName(r.name) });
      }
      N.items = [...rows.map((r) => ({ ...(W.byId(N, r.w.id) || r.w), name: r.w.id === W.DEFAULT_ID ? r.w.name : W.cleanName(r.name), hidden: r.hidden })), ...added];
      N.autosave = auto[1].querySelector('input').checked;
      N.label = label.checked;
      store(N); resolve(true); close();
    };
    render();
    f.append(h('h2', {}, t('Çalışma alanı ayarları')),
      h('p', { class: 'muted' }, t('İşaretli alanlar durum çubuğundaki dişli menüsünde bu sırayla görünür.')),
      h('div', { style: 'max-height:40vh;overflow:auto' }, h('table', {}, body)),
      h('div', { class: 'section-title' }, t('Çalışma alanı değiştirilirken')), ...auto,
      h('label', { class: 'chk' }, label, t('Durum çubuğunda çalışma alanının adını göster')), note,
      h('div', { class: 'actions' }, btnEl(h, t('Vazgeç'), () => { resolve(null); close(); }), btnEl(h, t('Tamam'), ok, 'primary')));
  });
}

// ---------------------------------------------------------------- profil dosyası
export async function exportFile() {
  let text;
  if (!attempt(() => { text = W.exportProfile(load(), snapshot()); })) return null;
  const type = 'application/json';
  return getHost().saveBlob('voltcad-profil.json', text, type, [{ name: t('VoltCAD profili'), extensions: ['json'] }]);
}
function importFile() {
  const inp = getHost().h('input', { type: 'file', accept: '.json,application/json' });
  inp.onchange = async () => {
    const file = inp.files?.[0];
    if (!file) return;
    if (file.size > W.PROFILE_MAX_BYTES) { msg(ERR.format(), true); return; }
    try { await importProfileText(await file.text()); } catch (e) { msg(errText(e), true); }
  };
  inp.click();
}
/** Profil metnini doğrular, seçenekleri sorar, uygular */
export async function importProfileText(text) {
  const { h, openDlg } = getHost();
  const P = W.parseProfile(text);
  const mine = P.store.items.filter((w) => w.data), clash = W.profileConflicts(load(), P);
  const o = await openDlg((f, resolve, close) => {
    const act = h('input', { type: 'checkbox', checked: true });
    const rep = h('input', { type: 'radio', name: 'ws-clash' }), keep = h('input', { type: 'radio', name: 'ws-clash', checked: true });
    f.append(h('h2', {}, t('Profili içe aktar')),
      h('p', {}, mine.length ? tn('Dosyada {n} kayıtlı çalışma alanı var: {names}', mine.length, { n: mine.length, names: mine.map((w) => (w.id === W.DEFAULT_ID ? defaultName() : w.name)).join(', ') }) : t('Dosyada kayıtlı çalışma alanı yok; yalnız o anki düzen var.')),
      ...(P.dropped ? [h('p', { class: 'muted' }, tn('{n} bozuk kayıt atlanacak.', P.dropped, { n: P.dropped }))] : []),
      ...(clash.length ? [h('div', { class: 'section-title' }, t('Aynı adlı çalışma alanları: {names}', { names: clash.map((c) => c.own.name).join(', ') })),
        h('label', { class: 'chk' }, keep, t('Benimkileri koru; dosyadakileri yeni adla ekle')), h('label', { class: 'chk' }, rep, t('Dosyadakilerle değiştir'))] : []),
      h('label', { class: 'chk' }, act, t('Dosyadaki düzene ve ayarlara geç')),
      h('div', { class: 'actions' }, btnEl(h, t('Vazgeç'), () => { resolve(null); close(); }), btnEl(h, t('İçe aktar'), () => { resolve({ activate: act.checked, replace: rep.checked }); close(); }, 'primary')));
  });
  if (!o) return null;
  const S = load();
  if (o.activate) { needDock(); if (S.autosave) W.currentWs(S).data = snapshot(); }
  const r = W.mergeProfile(S, P, { ...o, ...opts() });
  if (r.apply) applyData(r.apply);
  if (store(S)) msg(t('Profil içe aktarıldı: {a} eklendi, {b} değiştirildi.', { a: r.added, b: r.replaced }) + (r.apply ? narrowNote() : ''));
  return r;
}

// ---------------------------------------------------------------- durum çubuğu dişlisi
export function gearMenu() {
  const S = load();
  return [
    ...S.items.filter((w) => !w.hidden).map((w) => ({ id: 'ws:' + w.id, label: w.name, checked: w.id === S.current, run: () => pick(w.id) })),
    '-',
    { id: 'ws-save', label: t('Geçerli düzeni farklı kaydet…'), run: () => saveDialog() },
    { id: 'ws-settings', label: t('Çalışma alanı ayarları…'), run: () => settingsDialog() },
    { id: 'ws-label', label: t('Çalışma alanı adını göster'), checked: S.label, run: () => { const N = load(); N.label = !N.label; store(N); } },
    '-',
    { id: 'ws-export', label: t('Profili dışa aktar…'), run: () => { exportFile().catch((e) => msg(errText(e), true)); } },
    { id: 'ws-import', label: t('Profili içe aktar…'), run: () => importFile() },
    '-',
    { id: 'ws-reset', label: t('Varsayılana dön'), run: () => resetWorkspace() },
  ];
}
function paintButton(S = load()) {
  if (!btn) return;
  const name = W.currentWs(S).name;
  btn.title = t('Çalışma alanı: {name}', { name });
  btn.setAttribute('aria-label', btn.title);
  btn.querySelector('.ws-name').textContent = S.label ? name : '';
}
function init(n = 0) {
  const grp = document.getElementById('toggleGroup');
  if (!grp || !dock()) { if (n < 400) setTimeout(() => init(n + 1), 25); return; }
  if (btn) return;
  btn = Object.assign(document.createElement('button'), { type: 'button', className: 'tbtn toggle', id: 'wsGear' });
  btn.innerHTML = `${GEAR}<span class="ws-name" style="max-width:150px;overflow:hidden;text-overflow:ellipsis"></span>`; // sabit SVG
  btn.dataset.xtoggle = 'ws'; // statusbar.js alta taşır
  btn.setAttribute('aria-haspopup', 'menu');
  btn.addEventListener('click', (e) => { e.stopPropagation(); const r = btn.getBoundingClientRect(); showMenu(r.left, r.top - 2, gearMenu(), { title: t('Çalışma alanı'), above: true, focus: e.detail === 0 }); });
  grp.append(btn);
  paintButton();
  window.addEventListener('storage', (e) => { if (e.key === W.WS_KEY) paintButton(); });
}
registerInit((H) => {
  if (!H?.app) return;
  if (HAS_DOM && document.body) init();
});
