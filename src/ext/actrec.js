// Eylem (makro) kaydedici + merkezî sistem değişkenleri: komutlar, düzenleyici izleme, oynatma ve arayüz.
// Saf mantık: src/actrec.js (olaylar → .scr / .lsp / palet makrosu, ssget ölçütü, depo), src/sysvars.js (değişken tablosu).
//   ACTRECORD, MAKROKAYDET, EYLEMKAYDET       kayda başla (VCACTPOINT=1 ise önce taban noktası sorulur)
//   ACTSTOP, MAKRODURDUR                       kaydı bitir → ad / açıklama / palete ekle
//   ACTPLAY, MAKROOYNAT                        makro oynat (ad; "?" yönetici; Enter: son makro)
//   ACTMANAGER, MAKROLAR, MAKROYONETICI        makro yöneticisi (liste, betik düzenleme, .scr / .lsp, palete ekle, sil)
//   ACTBASEPOINT, MAKROTABAN                   kayıtta taban noktası iste (sonraki tıklamalar ona göre göreli)
//   ACTUSERINPUT, KULLANICIGIRDISI             sıradaki girdi oynatmada kullanıcıdan istenir ("\" duraklaması)
//   ACTUSERMESSAGE, MAKROILETI                 oynatmada gösterilecek ileti
//   SYSVARMONITOR, SISDEGIZLE                  sistem değişkeni izleyicisi (izleme listesi, bildirim, izlenen değerlere sıfırla)
// Sistem değişkenleri: ACTRECORDERSTATE (salt okunur: 0 boşta, 1 kayıt, 2 oynatma), VCACTPOINT (0 mutlak / 1 göreli nokta),
//   VCSYSMON (1: izlenen değişken değişince bildir). Her değişken adı komut satırında yazılınca SETVAR istemi açılır.
// DOM'a yalnız çalışma anında (getHost() hazırken) dokunulur; modül yüklenirken yalnız kayıt yapılır.
import {
  registerCommand, registerTool, registerAction, registerMenuItem, registerInit, registerLispInstaller, registerNativeHook,
  registerCommitHook, registerScriptHook, registerLoadHook, registerDxfHeaderHook, registerSysvar, getSysvar, registry, getHost,
} from '../ext-api.js';
import { COMMANDS } from '../editor.js';
import { currentPath } from '../checkout.js';
import { PickSet, Ename, PAUSE, LispError, T as LISP_T } from '../lisp.js';
import { parseScript } from '../cmdengine.js';
import { isSelecting, inSubPrompt, lastId, byCreation } from '../selectobj.js'; // Ü3.2
import { setPickWindow } from '../selection.js';
import { polySelect } from '../selectgeom.js';
import {
  SYSVARS, formatSysvar, dxfHeaderPairs, MONITOR_KEY, sanitizeMonitor, defaultMonitor, monitorStatus, resetMonitored,
} from '../sysvars.js';
import {
  Recorder, NEEDS_SEL, CANCEL_TOKEN, selectionCriteria, critText, toLisp, scriptToLisp, scriptForExport, toPaletteMacro,
  summarize, macroFromEvents, loadMacros, saveMacros, exportMacros, mergeMacros, findMacro, sanitizeMacro, uniqueMacroName, lispCommandName,
} from '../actrec.js';
import { sysvarTool } from './gaptol.js';
import { journal } from './journal.js';
import { addMacroItem } from './palettes.js';
import { ensureUid } from '../uid.js';
import { curveFor } from '../vlisp.js';
import { t } from '../i18n.js';

// ---------------------------------------------------------------- durum
export const state = {
  rec: null,          // Recorder (kayıt sürerken)
  recDoc: null,       // kaydın başladığı belge (seçim ölçütü bunun üzerinde)
  playing: false,     // oynatma sürüyor
  depth: 0,           // iç içe (command …) derinliği (yalnız en üst düzey makro belirteçleri düzenleyiciyle sürülür)
  feeding: false,     // sürücü düzenleyiciye girdi veriyor (kayıt / duraklama çözümü yapılmaz)
  awaitUser: null,    // {resolve, reject} — "\" duraklaması
  lastPlayed: null,
  macros: null,
};
const L = { lisp: null, host: null, command0: null }; // LISP yorumlayıcısı ve komut motoru (main.js lispHost.command)
let sysvarCmdsReady = false; // registerInit sonrası yeni tanımlanan değişkenler de komut olur
const H = () => getHost();
const msg = (s, err = false) => { const h = H(); if (h?.app?.message) h.app.message(s, err); else h?.toast?.(s, err); };
const storage = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const DXF_TYPE = { POLYLINE2D: 'POLYLINE', POLYLINE3D: 'POLYLINE', MLEADER: 'MULTILEADER' };
const RECORDER_TOOLS = new Set(['actrecord', 'actstop', 'actplay', 'actmanager', 'actbasepoint', 'actuserinput', 'actusermessage', 'sysvarmonitor']);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const dialogOpen = () => { try { return !!globalThis.document?.getElementById('dlg')?.open; } catch { return false; } };

SYSVARS.attachStorage(storage());

// ---------------------------------------------------------------- sistem değişkenleri (bu birim)
registerSysvar('ACTRECORDERSTATE', { type: 'int', readOnly: true, desc: t('Eylem kaydedici durumu (0 boşta, 1 kayıt, 2 oynatma)'), get: () => (state.rec ? 1 : state.playing ? 2 : 0) });
registerSysvar('VCACTPOINT', { type: 'int', init: 0, values: [0, 1], scope: 'registry', desc: t('ACTRECORD nokta kaydı: 0 mutlak (dünya koordinatı), 1 başta sorulan baz noktasına göre') });
registerSysvar('VCSYSMON', { type: 'int', init: 1, values: [0, 1], scope: 'registry', desc: t('SYSVARMONITOR: izlenen değişken izlenen değerden farklılaşınca bildir (1 açık)') });

// ---------------------------------------------------------------- makro deposu
export function macros() { if (!state.macros) state.macros = loadMacros(storage()); return state.macros; }
export function setMacros(list) { state.macros = list; persistMacros(); }
// "Çizimle birlikte sakla" çizime aittir, kitaplık (macros) bu cihazındır: belge → Map(kimlik → makro). Kitaplıkta olmayan (sınır dolu,
// başka çizim açıkken silinmiş) makro da kendi çiziminde kalır
const owned = new WeakMap();
const inDrawing = (doc, m) => !!owned.get(doc)?.has(m.id);
/** Makro çizimle saklansın / saklanmasın; çizim kaydedilmemiş sayılır */
function keepInDrawing(doc, m, on) {
  if (!doc || on === inDrawing(doc, m)) return;
  if (!owned.has(doc)) owned.set(doc, new Map());
  if (on) owned.get(doc).set(m.id, m); else owned.get(doc).delete(m.id);
  doc.dirty = true;
}
const drawingMacros = (doc) => [...(owned.get(doc) || new Map())].map(([id, m]) => ({ ...(macros().find((x) => x.id === id) || m), inDrawing: true }));
function persistMacros() {
  const st = storage();
  if (!st) return false;
  const r = saveMacros(st, state.macros || []);
  if (!r.ok) msg(t('Makrolar kaydedilemedi: {error}', { error: r.error }), true);
  return r.ok;
}

// ---------------------------------------------------------------- yardımcılar (düzenleyici)
function resolveName(ed, raw) {
  let up = String(raw ?? '').toUpperCase();
  const al = ed?.app?.aliases?.[up];
  if (al) up = String(al).toUpperCase();
  return COMMANDS[up] || registry.commands[up] || String(raw ?? '');
}
function isKnownCommand(ed, raw) {
  const up = String(raw ?? '').toUpperCase();
  const name = resolveName(ed, raw);
  return !!(COMMANDS[up] || registry.commands[up] || ed?.app?.aliases?.[up] || registry.actions[name] || registry.tools[name] || /^(symbol|gc):/i.test(String(raw)) || L.lisp?.commandFn?.(up));
}
const needsSel = (name) => NEEDS_SEL.has(name) || registry.needsSel.has(name);
/** Seçimin ssget benzeri ölçütü (geçerli uzayda) */
export function critFor(ed, ids) {
  const d = ed.doc;
  const all = byCreation(d).map((id) => { const e = d.items.get(id)?.e || {}; return { id, type: DXF_TYPE[e.type] || e.type, layer: e.layer ?? '0', uid: e.uid }; });
  return selectionCriteria(all, ids, { created: state.rec?.created });
}
/** ESNET seçimi: kesişen pencereler köşeleriyle kaydedilir (oynatmada da uçlar esnesin); pencere yoksa critFor */
function stretchCrit(ed) {
  const ids = [...ed.sel], pw = ed.pickWindow;
  if (!pw || pw.doc !== ed.doc || pw.mark !== ed.doc.undoStack?.at(-1)) return critFor(ed, ids);
  const boxes = [...new Map([...pw.boxes.values()].flatMap((b) => [...(b.more || []), b]).map((b) => [JSON.stringify([[...b], b.poly]), b])).values()], rest = ids.filter((id) => !pw.boxes.has(id)), S = new Set(ids);
  const out = [...new Set(boxes.flatMap((b) => (b.poly ? polySelect(ed.doc, b.poly, 'crossing') : ed.boxSelect(b, true))))].filter((id) => !S.has(id));
  const crit = { mode: 'cross', rest: critFor(ed, rest), remove: critFor(ed, out), areas: boxes.map((b) => ({ poly: !!b.poly, pts: (b.poly || [[b[0], b[1]], [b[2], b[3]]]).map((p) => state.rec.pt(p)) })) };
  return (rest.length && !crit.rest) || (out.length && !crit.remove) ? null : crit;
}
const selCrit = (ed, name) => (name === 'stretch' ? stretchCrit(ed) : critFor(ed, [...ed.sel]));
/**
 * Çıplak sayı + taban noktalı araç: düzenleyici bunu imleç yönünde doğrudan mesafe girişi olarak çözer (editor.js parsePoint).
 * Dönüş: çözülen nokta ya da null (sayı değil / taban yok / parsePoint yok).
 */
function directDistance(ed, s) {
  if (!/^[+-]?[\d.]+(\/[\d.]+)?$/.test(ed.unitPoint?.(s) ?? s) || typeof ed.parsePoint !== 'function') return null;
  try { if (!ed.tool?.base?.()) return null; const p = ed.parsePoint(s); return Array.isArray(p) ? p : null; } catch { return null; }
}
const samePt = (a, b) => Array.isArray(a) && Array.isArray(b) && [0, 1, 2].every((i) => Math.abs((a[i] || 0) - (b[i] || 0)) <= 1e-9 * Math.max(1, Math.abs(b[i] || 0)));
function addSel(ed, ids) {
  for (const id of ids) if (ed.doc.items.has(id)) ed.sel.add(id);
  ed.selectionChanged?.();
}

// ---------------------------------------------------------------- düzenleyici izleme (kayıt)
/**
 * Düzenleyici örneğinin run / input / enter / cancel yöntemlerini ve etkin aracın onPoint'ini sarar (editor.js'e dokunmadan).
 * Kayıt yokken sarmalayıcılar yalnız özgün yöntemi çağırır.
 */
export function instrument(ed) {
  if (!ed || ed.__actrec) return ed;
  Object.defineProperty(ed, '__actrec', { value: true });
  const orig = { run: ed.run, input: ed.input, enter: ed.enter, cancel: ed.cancel };
  let inInput = null, suppressCmd = 0;
  let ddPend = null; // {s, p}: yazılan çıplak sayının imleç yönündeki doğrudan mesafe noktası (editor.parsePoint ile aynı hesap)
  const rec = () => (state.rec && !state.feeding ? state.rec : null);
  const userEvent = () => { if (state.awaitUser && !state.feeding) { const w = state.awaitUser; state.awaitUser = null; setTimeout(w.resolve, 0); } };

  const wrapTool = (tv) => {
    if (!tv || typeof tv !== 'object' || tv.__actrec) return;
    try { Object.defineProperty(tv, '__actrec', { value: true }); } catch { return; }
    if (typeof tv.onPoint !== 'function') return;
    const f = tv.onPoint;
    tv.onPoint = function (p, e) {
      if (inInput == null) { rec()?.point(p); userEvent(); }
      else if (ddPend && ddPend.s === inInput && samePt(p, ddPend.p)) { ddPend = null; rec()?.valueToPoint(inInput, p); }
      return f.call(this, p, e);
    };
  };
  let cur = ed.tool;
  wrapTool(cur);
  Object.defineProperty(ed, 'tool', {
    configurable: true, enumerable: true,
    get: () => cur,
    set: (tv) => { if (tv && tv !== cur) wrapTool(tv); const prev = cur; cur = tv; if (prev && !tv) state.rec?.toolEnded(); },
  });

  ed.run = function (cmdRaw) {
    const r = suppressCmd ? null : rec();
    if (r) {
      if (inInput != null && String(cmdRaw).trim() === inInput) r.dropValue(inInput);
      const name = resolveName(ed, cmdRaw);
      if (!RECORDER_TOOLS.has(name) && isKnownCommand(ed, cmdRaw)) {
        const ns = needsSel(name);
        // ölçütle ifade edilemeyen önceden seçim (UID'siz nesne, çok büyük seçim): Enter yolundaki gibi oynatmada kullanıcıya sorulur ("\")
        const sel = ns && ed.sel.size ? selCrit(ed, name) || { mode: 'pause' } : null;
        r.command(String(cmdRaw).trim(), name, { sel, pending: ns && !ed.sel.size });
      }
    }
    return orig.run.call(this, cmdRaw);
  };
  ed.input = function (str) {
    const s = String(str ?? '').trim();
    if (s) userEvent();
    const r = rec();
    if (!r || !s || !ed.tool || isSelecting(ed)) return orig.input.call(this, str); // seçim istemi: yazılan seçenekler değil, sonuç kaydedilir (enter)
    if (/^(ACTSTOP|MAKRODURDUR)$/i.test(s)) { stopRecording(ed).catch((err) => msg(err.message, true)); return undefined; }
    if (/^(ACTUSERINPUT|KULLANICIGIRDISI)$/i.test(s)) { r.requestInput(); msg(t('Makro: sıradaki girdi oynatmada kullanıcıdan istenecek')); return undefined; }
    r.value(s);
    const dd = directDistance(ed, s);
    ddPend = dd ? { s, p: dd } : null;
    inInput = s;
    try { return orig.input.call(this, str); } finally { inInput = null; ddPend = null; }
  };
  ed.enter = function () {
    userEvent();
    const r = rec();
    if (r && !inSubPrompt(ed)) { // çit/çokgen/pencere alt isteminde Enter seçimi bitirmez
      if (ed.lispSelect || (ed.tool && isSelecting(ed))) { if (ed.sel.size) r.selection(critFor(ed, [...ed.sel])); else r.enter(); }
      else if (ed.tool) r.enter();
      else if (ed.pendingCommand && ed.sel.size) {
        r.selection(selCrit(ed, ed.pendingCommand));
        suppressCmd++;
        try { return orig.enter.call(this); } finally { suppressCmd--; }
      }
    }
    return orig.enter.call(this);
  };
  ed.cancel = function (silent = false) {
    if (!silent && state.awaitUser && !state.feeding) { const w = state.awaitUser; state.awaitUser = null; w.reject(Object.assign(new LispError('*İptal*'), { lispCancel: true })); }
    const r = rec();
    if (r && !silent && (ed.tool || ed.lispSelect || ed.pendingCommand)) r.cancel();
    return orig.cancel.call(this, silent);
  };
  return ed;
}

// ---------------------------------------------------------------- kayıt
let unhookCreated = null;
let badge = null;
function showBadge(on) {
  try {
    const doc = globalThis.document;
    if (!doc) return;
    if (!on) { badge?.remove(); badge = null; return; }
    if (badge) return;
    badge = doc.createElement('div');
    badge.textContent = t('● Makro kaydı — ACTSTOP ile bitirin');
    badge.title = t('Eylem kaydedici kayıtta (ACTSTOP: bitir, ACTUSERINPUT: sıradaki girdiyi kullanıcıya bırak)');
    badge.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:6px;z-index:50;background:#b3261e;color:#fff;padding:3px 10px;border-radius:12px;font-size:12px;cursor:pointer;max-width:calc(100vw - 32px);overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
    badge.onclick = () => H()?.editor?.run('ACTSTOP');
    doc.body.append(badge);
  } catch { /* yok say */ }
}

/** Kayda başlar. opts: {relative (varsayılan VCACTPOINT), base (göreli kipte taban noktası; verilmezse sorulur)} */
export async function startRecording(ed, opts = {}) {
  if (state.rec) { msg(t('Kayıt zaten sürüyor — ACTSTOP ile bitirin'), true); return false; }
  if (state.playing) { msg(t('Makro oynatılırken kayıt başlatılamaz'), true); return false; }
  instrument(ed);
  const relative = opts.relative ?? !!getSysvar('VCACTPOINT', 0);
  let base = opts.base || null;
  if (relative && !base) {
    try { base = await ed.ask('point', t('ACTRECORD — Baz noktasını belirtin (noktalar buna göre kaydedilir):')); } catch { msg(t('Kayıt başlatılmadı')); return false; }
    if (!base) return false;
  }
  ed.cancel?.(true);
  const r = new Recorder();
  if (base) r.setBase(base);
  state.rec = r;
  state.recDoc = ed.doc;
  unhookCreated?.();
  unhookCreated = registerCommitHook(({ kind, op }) => {
    if (!state.rec || kind === 'undo' || kind === 'remote') return; // uzak eşin (ortak çalışma) eklediği nesne bu kayda ait değil
    const walk = (o) => { for (const c of o?.changes || []) if (c.before == null && c.after?.uid) state.rec.noteCreated(c.after.uid); for (const x of o?.ops || []) walk(x); };
    walk(op);
  });
  showBadge(true);
  msg(t('Eylem kaydı başladı{v} — komutları kullanın; bitirmek için ACTSTOP', { v: base ? t(' (göreli noktalar)') : '' }));
  return true;
}

/** Kaydı bitirir; opts: {name, desc, palette, inDrawing, ask (ad diyaloğu)}. Dönüş: makro ya da null */
export async function stopRecording(ed, opts = {}) {
  const r = state.rec;
  if (!r) { msg(t('Kayıt yok — ACTRECORD ile başlatın'), true); return null; }
  state.rec = null; state.recDoc = null;
  unhookCreated?.(); unhookCreated = null;
  showBadge(false);
  if (ed?.tool) ed.cancel?.(true);
  const events = r.finish();
  if (!events) { msg(t('Kayıt boş — makro oluşturulmadı')); return null; }
  const list = macros();
  let o = { name: opts.name || uniqueMacroName(t('Makro {v}', { v: list.length + 1 }), list), desc: opts.desc || '', palette: !!opts.palette, inDrawing: !!opts.inDrawing };
  if (opts.ask !== false && H()?.openDlg && !opts.name) {
    const res = await askMacroInfo(o, events);
    if (!res) { msg(t('Kayıt atıldı')); return null; }
    o = res;
  }
  const m = macroFromEvents(events, { name: o.name, desc: o.desc, list });
  if (!m) { msg(t('Makro oluşturulamadı'), true); return null; }
  if (o.inDrawing) keepInDrawing(H()?.modelDoc || ed.doc, m, true);
  list.push(m);
  persistMacros();
  if (o.palette) addToPalette(m);
  msg(t('Makro kaydedildi: {name} ({events}){v}', { name: m.name, events: summarize(events).text, v: r.truncated ? t(' — olay sınırı aşıldı, kayıt kırpıldı') : '' }));
  return m;
}

function askMacroInfo(o, events) {
  const host = H(), h = host.h;
  return host.openDlg((f, resolve, close) => {
    const n = h('input', { autofocus: true, value: o.name, maxlength: 60 });
    const d = h('textarea', { rows: 2, placeholder: t('Açıklama (isteğe bağlı)') });
    const pal = h('input', { type: 'checkbox', checked: o.palette });
    const ind = h('input', { type: 'checkbox', checked: o.inDrawing });
    const ok = () => { const name = n.value.trim(); if (!name) { host.toast(t('Ad gerekli'), true); return; } resolve({ name, desc: d.value.trim(), palette: pal.checked, inDrawing: ind.checked }); close(); };
    n.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
    f.append(h('h2', {}, t('Eylem makrosunu kaydet (ACTSTOP)')),
      h('p', { class: 'muted' }, summarize(events).text),
      h('label', {}, t('Ad'), n), h('label', {}, t('Açıklama'), d),
      h('label', { class: 'chk' }, pal, t('Araç paletine ekle ("Makrolar" paleti)')),
      h('label', { class: 'chk' }, ind, t('Çizimle birlikte sakla (.vcad)')),
      h('div', { class: 'actions' }, h('button', { class: 'btn danger', type: 'button', onclick: () => { resolve(null); close(); } }, t('At')), h('span', { style: 'flex:1' }), h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Kaydet'))));
  });
}

function addToPalette(m) {
  try {
    const r = addMacroItem({ label: m.name, macro: toPaletteMacro(m) });
    if (r) msg(t('"{name}" araç paletine eklendi ({name2})', { name: m.name, name2: r.palette.name })); else msg(t('Palete eklenemedi (sınır dolu)'), true);
    return !!r;
  } catch (err) { msg(t('Palete eklenemedi: {message}', { message: err.message }), true); return false; }
}

// ---------------------------------------------------------------- oynatma (komut motoru + düzenleyici sürücüsü)
function waitUser() {
  msg(t('Makro: kullanıcı girdisi bekleniyor (Esc: makroyu iptal et)'));
  return new Promise((resolve, reject) => { state.awaitUser = { resolve, reject }; });
}

/** Nesneye tıklama: nokta verilmediyse eğrinin ortası (kutu ortası); hitTest yalnız bu çağrıda nesneyi döndürür */
function pickEntity(ed, id, at = null) {
  const it = ed.doc.items.get(id); if (!it) return;
  if (ed.doc.isLocked(it)) { msg(t('Kilitli katmandaki nesne değiştirilemez.')); id = null; } // ekranda da kilitli nesne seçilemez
  let p = at && [Number(at[0]), Number(at[1]), 0];
  if (!p) { let C = null; try { C = curveFor(it.e); } catch { /* eğri değil */ } p = C && Number.isFinite(C.t0) && Number.isFinite(C.t1) ? [...C.point((C.t0 + C.t1) / 2)] : it.bbox ? [(it.bbox[0] + it.bbox[2]) / 2, (it.bbox[1] + it.bbox[3]) / 2, 0] : [0, 0, 0]; }
  const own = Object.prototype.hasOwnProperty.call(ed, 'hitTest'), prev = ed.hitTest;
  ed.hitTest = () => id;
  try { ed.tool.onPoint(p); } finally { if (own) ed.hitTest = prev; else delete ed.hitTest; }
}

const SAVE_TOOLS = new Set(['qsave', 'saveall', 'saveascl', 'cloudSave']); // penceresiz yazabilen kaydetme komutları
/** Belirteci düzenleyiciye verir */
function feed(ed, tv) {
  const toW = (q) => [...(ed.toW?.([Number(q[0]), Number(q[1])]) ?? [Number(q[0]), Number(q[1])]), Number(q[2] ?? 0)]; // LISP noktası geçerli UCS'dedir
  // (entsel) sonucu ya da nesne adı, seçim kümesi değil TEK nesne tıklaması bekleyen araçta: o nesneye tıklanmış sayılır
  const ent = tv instanceof Ename ? [tv, null] : Array.isArray(tv) && tv[0] instanceof Ename ? tv : null;
  if (ent) { if (!ed.tool?.onPoint || isSelecting(ed)) addSel(ed, [ent[0].id]); else pickEntity(ed, ent[0].id, ent[1] && toW(ent[1])); return; }
  if (tv === '' || tv == null) { ed.enter(); return; }
  if (tv === CANCEL_TOKEN) { ed.cancel(); return; }
  if (Array.isArray(tv)) {
    const p = toW(tv);
    if (ed.tool?.onPoint && !isSelecting(ed)) ed.tool.onPoint(p);
    else if (isSelecting(ed)) { const id = ed.hitTest?.(p[0], p[1], ed.tol?.(8) ?? 1); if (id != null) addSel(ed, [id]); }
    return;
  }
  if (tv instanceof PickSet) { if (tv.ids.length === 1 && ed.tool?.onPoint && !isSelecting(ed)) pickEntity(ed, tv.ids[0]); else addSel(ed, tv.ids); return; }
  const s = String(tv);
  if (isSelecting(ed)) {
    const u = s.toUpperCase();
    if (u === 'ALL' || u === 'TÜMÜ') addSel(ed, ed.doc.order);
    else if (u === 'L' || u === 'LAST') { const id = lastId(ed.doc); if (id != null) addSel(ed, [id]); }
    else { const m = s.match(/^(\*?)(-?[\d.]+),(-?[\d.]+)/), p = m && [+m[2], +m[3]]; if (p) feed(ed, m[1] && ed.toU ? ed.toU(p) : p); } // "*x,y" dünya koordinatı
    return;
  }
  // "*x,y": kayıtta tıklanan nokta → doğrudan onPoint (aracın metin girdisi yorumunu atlar; dünya koordinatı)
  const m = /^\*(-?[\d.]+(?:e-?\d+)?),(-?[\d.]+(?:e-?\d+)?)(?:,(-?[\d.]+(?:e-?\d+)?))?$/i.exec(s);
  if (m && ed.tool?.onPoint) { ed.tool.onPoint([+m[1], +m[2], +(m[3] || 0)]); return; }
  ed.input(s);
}

/**
 * Bir komutu düzenleyiciyle çalıştırır ve sıradaki belirteçleri (eng.next) etkin araca verir; araç bitince döner.
 * Düzenleyicinin tanımadığı komutta false (komut motoru kendi yolunu dener).
 */
export async function driveCommand(raw, eng) {
  const ed = eng.ed;
  const s = String(raw ?? '');
  if (s === CANCEL_TOKEN) { ed?.cancel?.(true); return true; }
  if (!ed || typeof ed.run !== 'function' || !ed.doc) return false; // düzenleyicisiz (başsız) motor: yerleşik betik yolu
  const name0 = s.replace(/^[_.']+/, '');
  if (!name0 || !isKnownCommand(ed, name0)) return false;
  instrument(ed);
  const name = resolveName(ed, name0);
  const myQ = eng.q;
  // Takma adla (KAYDET, SAVEALL, SAVEASCL …) kaydetme de QSAVE gibi onay ister: betik habersiz dosya yazamaz (src/lispguard.js)
  if (SAVE_TOOLS.has(name) || (name === 'saveas' && Number(SYSVARS.get('FILEDIA')) === 0)) {
    if (!(await registry.lispOpenAllowed({ kind: 'save', name: ed.app?.fileName || '', path: currentPath(ed.app) }))) { msg(t('Çizim kaydedilmedi: betiğin ya da LISP\'in kaydetmesine izin verilmedi.'), true); if (eng.sess?.q === myQ) myQ.length = 0; return true; }
  }
  let lispDone = true;
  state.feeding = true;
  try {
    const up = name0.toUpperCase();
    if (needsSel(name)) {
      ed.cancel(true); ed.sel.clear(); ed.selectionChanged?.();
      ed.run(name0);
      if (ed.pendingCommand) {
        const c = ed.pendingCommand; // seçim ekranda yapılırsa (PAUSE) askSelection pendingCommand'ı kapatır
        state.feeding = false;
        const ids = eng.unlocked(await eng.selection());
        state.feeding = true;
        if (!ids.length) { ed.cancel(true); if (eng.sess?.q === myQ) myQ.length = 0; msg(t('{up}: seçim boş — komut atlandı', { up }), true); return true; } // (command …) içinde kalan yanıtlar ayrı komut sanılmaz
        if (ids.areas) setPickWindow(ed, ids.areas); // ESNET: betikteki C / CP pencereleri
        addSel(ed, ids);
        ed.pendingCommand = null;
        ed._selDone = true; // Ü3.1: seçim yapıldı, PICKFIRST 0 onu silmesin
        try { ed.run(c); } finally { ed._selDone = false; }
      }
    } else if (!COMMANDS[up] && !registry.commands[up] && !ed.app?.aliases?.[up] && L.lisp?.commandFn?.(up)) {
      // LISP c:KOMUT: bitişi izlenebilsin diye doğrudan çalıştırılır (main.js runLispCmd'in yaptığı gibi)
      lispDone = false;
      L.lisp.steps = 0;
      L.lisp.runCommand(up).catch((err) => { if (!err?.lispCancel && !err?.lispUser) msg(`${up}: ${err.message}`, true); }).finally(() => { lispDone = true; if (ed.tool?.name === 'lispask') ed.cancel(true); });
    } else ed.run(name0);
    for (let guard = 0; guard < 1e6; guard++) {
      await tick();
      if (dialogOpen()) { await tick(80); continue; }
      if (eng.q !== myQ) { await tick(20); continue; } // LISP içi (command …) çalışıyor: kendi belirteçleri var
      const active = !!(ed.tool || ed.lispSelect || ed.pendingCommand);
      if (!active) { if (!lispDone) { await tick(10); continue; } break; }
      if (ed.tool?.busy) { await tick(5); continue; } // araç eşzamansız hazırlanıyor (pano okuma): belirteçler bekler
      if (!eng.q.length) { // artımlı (command …): sonraki çağrı beklenir; betik/LISP bittiyse komut kullanıcıya bırakılır (AutoCAD gibi)
        state.feeding = false;
        try { if (!(await eng.more())) break; } catch (err) { ed.cancel(true); if (err?.scrCancel) break; throw err; }
        state.feeding = true; continue;
      }
      if (eng.q[0] === CANCEL_TOKEN) { eng.q.shift(); ed.cancel(); continue; } // Esc: yalnız bu komut iptal
      state.feeding = false;
      const tv = await eng.next(); // LISP belirteçleri burada değerlendirilir (ör. göreli nokta)
      state.feeding = true;
      if (tv === PAUSE) { state.feeding = false; await waitUser(); state.feeding = true; continue; }
      feed(ed, tv);
      ed.r?.request?.();
    }
  } finally { state.feeding = false; }
  return true;
}

const isPlayWord = (raw) => /^[_.]?(ACTPLAY|MAKROOYNAT)$/i.test(String(raw ?? ''));
async function scriptActPlay(eng) {
  const n = await eng.next();
  const m = findMacro(macros(), n);
  if (!m) throw new LispError(t('makro bulunamadı: {n}', { n }));
  await playMacro(m);
  return true;
}
registerScriptHook({
  // ACTPLAY sırasında: en üst düzey makro belirteçleri düzenleyiciyle sürülür (kayıt nasıl yapıldıysa öyle)
  pre: async (raw, eng) => {
    if (!state.playing || state.depth !== 0) return false;
    if (isPlayWord(raw)) throw new LispError(t('makro içinde başka makro oynatılamaz'));
    return driveCommand(raw, eng);
  },
  // her betikte: motorun tanımadığı düzenleyici komutları (OFFSET, TRIM …), "^C" ve ACTPLAY <ad>
  fallback: async (raw, eng) => {
    if (raw === CANCEL_TOKEN) { eng.ed?.cancel?.(true); return true; }
    if (isPlayWord(raw)) return scriptActPlay(eng);
    if (!eng.ed) return false;
    return driveCommand(raw, eng);
  },
});

/** Makroyu oynatır (komut motoru: .scr belirteçleri). Hata: Error (LispError) */
export async function playMacro(m, { ed = H()?.editor } = {}) {
  if (state.rec) throw new Error(t('Kayıt sürerken makro oynatılamaz (önce ACTSTOP)'));
  if (state.playing) throw new Error(t('Başka bir makro oynatılıyor'));
  const run = L.command0 || L.host?.command;
  if (!run) throw new Error(t('Komut satırı henüz hazır değil; birazdan yeniden deneyin'));
  const toks = parseScript(m.script || '');
  // tabana göre kayıt dünya farkıdır: dönük UCS'de fark dünya koordinatında eklenir, sonuç UCS'ye çevrilir
  if (ed?.ucs) for (const k of toks) if (k?.lisp) k.lisp = k.lisp.replace(/^\(mapcar '\+ actbase ('\([^()]*\))\)$/, "(trans (mapcar '+ (trans actbase 1 0) $1) 0 1)");
  if (ed) { instrument(ed); ed.cancel?.(true); ed.sel?.clear?.(); ed.selectionChanged?.(); }
  const d0 = state.depth;
  state.playing = true; state.depth = 0; state.lastPlayed = m.name;
  try { await run(toks); }
  finally {
    state.playing = false; state.depth = d0;
    if (state.awaitUser) { state.awaitUser = null; }
    const h = H(); h?.renderLayers?.(); h?.renderer?.request?.();
  }
  return true;
}
async function playSafe(m) {
  try { await playMacro(m); msg(t('Makro oynatıldı: {name}', { name: m.name })); return true; }
  catch (err) { if (err?.lispCancel || /\*İptal\*/.test(err?.message)) msg(t('{name}: iptal edildi', { name: m.name })); else msg(`${m.name}: ${err.message}`, true); return false; }
}

// ---------------------------------------------------------------- LISP yardımcıları
registerLispInstaller((lisp, host) => {
  L.lisp = lisp; L.host = host;
  if (host && typeof host.command === 'function' && !host.command.__actrec) {
    const cmd0 = host.command;
    L.command0 = cmd0;
    const wrapped = async (args) => { state.depth++; try { return await cmd0(args); } finally { state.depth--; } };
    wrapped.__actrec = true;
    host.command = wrapped;
    // artımlı (command …) da iç içe sayılır: makro oynarken LISP'in komutları düzenleyiciyle değil motorla çalışır
    for (const k of ['lispCommand', 'endCommand', 'cancelCommand']) { const f = host[k]; if (typeof f === 'function') host[k] = async (a) => { state.depth++; try { return await f(a); } finally { state.depth--; } }; }
  }
  if (host) SYSVARS.bindContext(host);
  const docOf = (ip) => ip?.host?.doc || host?.doc;
  // (vc-sonn N): çizimdeki son N nesne (makroda kayıt sırasında oluşturulan nesnelerin seçimi)
  lisp.def('VC-SONN', ([n], ip) => { const d = docOf(ip); const k = Math.max(0, Number(n) | 0); const ids = d && k ? byCreation(d).slice(-k) : []; return k && ids.length ? new PickSet(ids) : null; });
  // (vc-uidsel "uid" …): kalıcı UID'lerle seçim kümesi
  lisp.def('VC-UIDSEL', (a, ip) => {
    const d = docOf(ip); if (!d) return null;
    const want = new Set(a.map(String)); const ids = [];
    for (const id of d.order) { const u = d.items.get(id)?.e?.uid; if (u && want.has(u)) ids.push(id); }
    return ids.length ? new PickSet(ids) : null;
  });
  lisp.def('VC-ACTPLAY', async ([n]) => { const m = findMacro(macros(), n); if (!m) throw new LispError(t('makro bulunamadı: {n}', { n })); await playMacro(m); return LISP_T; });
  lisp.def('VC-ACTPLAY-SCRIPT', async ([s]) => { if (typeof s !== 'string') throw new LispError(t('vc-actplay-script: dize bekleniyordu')); await playMacro({ name: t('(palet makrosu)'), script: s }); return LISP_T; });
});

// ---------------------------------------------------------------- komutlar
registerCommand(['ACTRECORD', 'MAKROKAYDET', 'EYLEMKAYDET'], 'actrecord');
registerAction('actrecord', (ed) => { startRecording(ed).catch((err) => msg(err.message, true)); });
registerCommand(['ACTSTOP', 'MAKRODURDUR'], 'actstop');
registerAction('actstop', (ed) => { stopRecording(ed).catch((err) => msg(err.message, true)); });
registerCommand(['ACTBASEPOINT', 'MAKROTABAN'], 'actbasepoint');
registerAction('actbasepoint', async (ed) => {
  if (!state.rec) { msg(t('ACTBASEPOINT yalnız kayıt sırasında kullanılır'), true); return; }
  const r = state.rec;
  state.rec = null; // taban noktası tıklaması kaydedilmez
  try { const p = await ed.ask('point', t('ACTBASEPOINT — Baz noktasını belirtin:')); if (p) { r.setBase(p); msg(t('Baz noktası kaydedildi: sonraki noktalar ona göre göreli')); } }
  catch { /* iptal */ } finally { state.rec = r; }
});
registerCommand(['ACTUSERINPUT', 'KULLANICIGIRDISI'], 'actuserinput');
registerAction('actuserinput', () => {
  if (!state.rec) { msg(t('ACTUSERINPUT yalnız kayıt sırasında kullanılır'), true); return; }
  state.rec.requestInput(); msg(t('Sıradaki nokta / değer oynatmada kullanıcıdan istenecek'));
});
registerCommand(['ACTUSERMESSAGE', 'MAKROILETI'], 'actusermessage');
registerAction('actusermessage', async (ed) => {
  if (!state.rec) { msg(t('ACTUSERMESSAGE yalnız kayıt sırasında kullanılır'), true); return; }
  const r = state.rec;
  state.rec = null;
  try { const s = await ed.ask('string', t('ACTUSERMESSAGE — Oynatmada gösterilecek ileti:'), null, { spaces: true }); if (s) r.message(s); }
  catch { /* iptal */ } finally { state.rec = r; }
});
registerCommand(['ACTPLAY', 'MAKROOYNAT'], 'actplay');
registerTool('actplay', (ed) => actPlayTool(ed));
registerCommand(['ACTMANAGER', 'MAKROLAR', 'MAKROYONETICI'], 'actmanager');
registerAction('actmanager', () => managerDialog());
registerCommand(['SYSVARMONITOR', 'SISDEGIZLE'], 'sysvarmonitor');
registerAction('sysvarmonitor', () => monitorDialog());
registerMenuItem({ label: t('Eylem kaydet (makro)'), kbd: 'ACTRECORD', run: () => H()?.editor.run('ACTRECORD') });
registerMenuItem({ label: t('Eylem kaydını durdur'), kbd: 'ACTSTOP', run: () => H()?.editor.run('ACTSTOP') });
registerMenuItem({ label: t('Makro oynat…'), kbd: 'ACTPLAY', run: () => H()?.editor.run('ACTPLAY') });
registerMenuItem({ label: t('Makro yöneticisi…'), kbd: 'ACTMANAGER', run: () => managerDialog() });
registerMenuItem({ label: t('Sistem değişkeni izleyicisi…'), kbd: 'SYSVARMONITOR', run: () => monitorDialog() });

/** ACTPLAY istemi: ad / "?" (yönetici) / Enter (son oynatılan ya da tek makro) */
export function actPlayTool(ed) {
  const list = macros();
  const def = (state.lastPlayed && findMacro(list, state.lastPlayed)) || list.at(-1) || null;
  const go = (m) => { ed.finishTool(); playSafe(m); };
  const tv = {
    prompt: list.length ? t('ACTPLAY — Makro adını girin [?=liste]{v}:', { v: def ? ` <${def.name}>` : '' }) : t('ACTPLAY — kayıtlı makro yok (ACTRECORD ile kaydedin; Enter: çık)'),
    onValue(s) {
      const v = s.trim();
      if (v === '?') { ed.finishTool(); managerDialog(); return true; }
      const m = findMacro(list, v);
      if (!m) { msg(t('Makro bulunamadı: {v}', { v }), true); return true; }
      go(m); return true;
    },
    finish() { if (def) go(def); else ed.finishTool(); },
  };
  return tv;
}

// ---------------------------------------------------------------- değişken adları komut olarak (SETVAR istemi)
function registerSysvarCommand(k) {
  if (COMMANDS[k] || registry.commands[k] || !/^[A-Z][A-Z0-9_]*$/.test(k)) return;
  const e = SYSVARS.entry(k);
  if (!e) return;
  const tool = 'sv_' + k.toLowerCase();
  registerCommand([k], tool);
  if (e.readOnly) { if (!registry.actions[tool]) registerAction(tool, () => msg(t('{k} = {e} (salt okunur)', { k, e: formatSysvar(e, SYSVARS.get(k)) }))); }
  else if (!registry.tools[tool]) registerTool(tool, (ed) => sysvarTool(ed, k));
}

// ---------------------------------------------------------------- değişiklik olayları → işlem günlüğü + izleyici
const pollLast = {};
function journalNote(ev) {
  if (!journal.enabled) return;
  // aynı değişiklik bir commit'in setvar işlemi olarak zaten günlükteyse (İşlem API'si / sürüm geri yükleme) yinelenmez
  const recent = journal.entries.slice(-3);
  if (recent.some((en) => en.kind !== 'setvar' && en.counts?.other && en.ops.some((o) => o.op === 'setvar' && String(o.name).toUpperCase() === ev.name && JSON.stringify(o.value) === JSON.stringify(ev.value)))) return;
  const h = H(), d = h?.modelDoc || h?.doc;
  const e = SYSVARS.entry(ev.name);
  journal.add({
    kind: 'setvar', label: t('{name} = {e} (önceki {e2})', { name: ev.name, e: formatSysvar(e, ev.value), e2: formatSysvar(e, ev.old) }), cmd: 'SETVAR',
    docKey: d ? ensureUid(d) : '', docName: h?.app?.fileName || d?.name || '', space: 'model',
    counts: { add: 0, mod: 0, del: 0, other: 1 }, ops: [{ op: 'setvar', name: ev.name, value: ev.value }],
  });
}
SYSVARS.on((ev) => {
  if (ev.type === 'define') { if (sysvarCmdsReady) registerSysvarCommand(ev.name); return; }
  if (ev.type !== 'change') return;
  pollLast[ev.name] = ev.value;
  if (ev.source === 'load' || ev.source === 'monitor-init') return;
  const e = SYSVARS.entry(ev.name);
  if (e?.transient) return;
  // 'poll': dışarıdan fark edilen değişiklik (F8 ile ORTHO, geri alma …) — SETVAR çalıştırılmadı, günlüğe "SETVAR" diye yazılmaz
  if (ev.source !== 'poll') queueMicrotask(() => { try { journalNote(ev); } catch (err) { console.warn('Günlük (setvar)', err); } });
  monitorNotify(ev);
});

// ---------------------------------------------------------------- SYSVARMONITOR
let monitor = null; // {list: [{name, value}]}
export function monitorState() {
  if (monitor) return monitor;
  let list = null;
  try { const raw = storage()?.getItem(MONITOR_KEY); if (raw) list = sanitizeMonitor(JSON.parse(raw)?.list); } catch { list = null; }
  monitor = { list: list || defaultMonitor(SYSVARS) };
  return monitor;
}
function saveMonitor() { try { storage()?.setItem(MONITOR_KEY, JSON.stringify({ list: monitorState().list })); } catch { /* yok say */ } }
function monitorNotify(ev) {
  if (!getSysvar('VCSYSMON', 1) || ev.source === 'monitor' || ev.source === 'units') return; // units: birimi kullanıcı kendi penceresinde seçti, geri aldırılmaz
  const w = monitorState().list.find((x) => x.name === ev.name);
  if (!w || w.value == null) return;
  const e = SYSVARS.entry(ev.name);
  if (JSON.stringify(w.value) === JSON.stringify(ev.value)) { msg(t('SYSVARMONITOR: {name} izlenen değerine döndü ({e})', { name: ev.name, e: formatSysvar(e, ev.value) })); return; }
  const h = H();
  const text = t('SYSVARMONITOR: {name} değişti {e} → {e2} (izlenen değer {e3}) — SYSVARMONITOR ile sıfırlayın', { name: ev.name, e: formatSysvar(e, ev.old), e2: formatSysvar(e, ev.value), e3: formatSysvar(e, w.value) });
  if (h?.toast) h.toast(text); else msg(text);
}
let pollTimer = null;
let pollDoc, pollLoad; // son yoklamadaki bağlı belge ve yüklemesi: aynı belge nesnesine dosya açılınca geri alma yığını yenilenir (document.js load, loadNative)
const boundDoc = () => { const d = SYSVARS.ctx?.doc; return d && typeof d === 'object' ? d : null; };
/**
 * İzlenen erişimcili değişkenleri yoklar (dışarıdan değişiklik → 'change', source 'poll').
 * Bağlı belge değiştiyse (çizim açma / sekme değiştirme) çizim kapsamlı değerler sessizce yeniden temellenir:
 * başka belgeye geçmek ya da dosya açmak bir değişiklik değildir. Dönüş: yayılan olaylar.
 */
export function pollMonitored() {
  const names = monitorState().list.map((w) => w.name).filter((n) => SYSVARS.entry(n)?.get);
  const d = boundDoc();
  if (d !== pollDoc || d?.undoStack !== pollLoad) {
    const first = pollDoc === undefined;
    pollDoc = d; pollLoad = d?.undoStack;
    for (const n of names) if (first || SYSVARS.entry(n)?.scope === 'drawing') pollLast[n] = SYSVARS.get(n);
  }
  return SYSVARS.poll(names, pollLast);
}
function startPolling() {
  if (pollTimer || typeof globalThis.window === 'undefined') return;
  for (const w of monitorState().list) if (SYSVARS.has(w.name)) pollLast[w.name] = SYSVARS.get(w.name);
  pollDoc = boundDoc(); pollLoad = pollDoc?.undoStack;
  pollTimer = setInterval(() => {
    if (!getSysvar('VCSYSMON', 1)) return;
    try { pollMonitored(); } catch { /* yok say */ }
  }, 1500);
}

function monitorDialog() {
  const host = H();
  if (!host?.openDlg) return;
  const h = host.h;
  const mon = monitorState();
  return host.openDlg((f, resolve, close) => {
    const body = h('div', { style: 'max-height:50vh;overflow:auto;min-width:0' });
    const notify = h('input', { type: 'checkbox', checked: !!getSysvar('VCSYSMON', 1), onchange: (e) => { try { SYSVARS.set('VCSYSMON', e.target.checked ? 1 : 0, { source: 'monitor' }); } catch { /* yok say */ } } });
    const names = h('datalist', { id: 'vc-sysmon-names' }, ...SYSVARS.list('*').map((e) => h('option', { value: e.name })));
    const inp = h('input', { list: 'vc-sysmon-names', placeholder: t('Değişken adı (ör. OSMODE)'), style: 'flex:1;min-width:0' });
    const render = () => {
      const st = monitorStatus(mon.list, SYSVARS);
      body.replaceChildren(h('table', { class: 'vc-sysmon', style: 'width:100%;border-collapse:collapse;font-size:12px' },
        h('thead', {}, h('tr', {}, ...[t('Değişken'), t('İzlenen'), t('Güncel'), ''].map((x) => h('th', { style: 'text-align:left;padding:3px 4px' }, x)))),
        h('tbody', {}, ...st.map((s) => {
          const e = SYSVARS.entry(s.name);
          return h('tr', { style: s.changed ? 'background:rgba(255,170,0,.15)' : '', title: e?.desc || (s.known ? '' : t('Tanımsız (eklentisi yüklenmemiş)')) },
            h('td', { style: 'padding:3px 4px' }, (s.changed ? '⚠ ' : '') + s.name),
            h('td', { style: 'padding:3px 4px' }, s.monitored == null ? '—' : formatSysvar(e, s.monitored)),
            h('td', { style: 'padding:3px 4px' }, s.known ? formatSysvar(e, s.current) : '?'),
            h('td', { style: 'padding:3px 4px;white-space:nowrap' },
              h('button', { class: 'btn small', type: 'button', title: t('Güncel değeri izlenen değer yap'), onclick: () => { const w = mon.list.find((x) => x.name === s.name); if (w && s.known) { w.value = s.current ?? null; saveMonitor(); render(); } } }, '⇐'),
              h('button', { class: 'btn small danger', type: 'button', title: t('Listeden çıkar'), onclick: () => { mon.list = mon.list.filter((x) => x.name !== s.name); saveMonitor(); render(); } }, '×')));
        })))),
      st.length ? null : body.append(h('p', { class: 'muted' }, t('İzleme listesi boş.')));
    };
    const add = () => {
      const k = inp.value.trim().toUpperCase();
      if (!k) return;
      if (!SYSVARS.has(k)) { host.toast(t('Bilinmeyen sistem değişkeni: {k}', { k }), true); return; }
      if (!mon.list.some((x) => x.name === k)) mon.list.push({ name: k, value: SYSVARS.get(k) ?? null });
      inp.value = ''; saveMonitor(); render();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
    render();
    f.append(h('h2', {}, t('Sistem değişkeni izleyicisi (SYSVARMONITOR)')),
      h('p', { class: 'muted' }, t('İzlenen değişkenler izlenen değerden farklılaşınca bildirim verilir. "Tümünü sıfırla" değişenleri izlenen değerlerine döndürür (her değişiklik işlem günlüğüne yazılır).')),
      h('label', { class: 'chk' }, notify, t('Değişince bildir (VCSYSMON)')),
      body, names,
      h('div', { class: 'row', style: 'display:flex;gap:6px;margin-top:6px;flex-wrap:wrap' }, inp, h('button', { class: 'btn small', type: 'button', onclick: add }, t('Ekle'))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { mon.list = defaultMonitor(SYSVARS); saveMonitor(); render(); } }, t('Varsayılan liste')),
        h('button', { class: 'btn', type: 'button', onclick: () => { for (const w of mon.list) if (SYSVARS.has(w.name)) w.value = SYSVARS.get(w.name) ?? null; saveMonitor(); render(); } }, t('Güncelleri izle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => {
          const r = resetMonitored(mon.list, SYSVARS);
          render();
          host.toast(r.reset.length ? t('Sıfırlandı: {v}{v2}', { v: r.reset.join(', '), v2: r.failed.length ? t(' — sıfırlanamadı: {v}', { v: r.failed.map((x) => `${x.name} (${x.error})`).join(', ') }) : '' }) : r.failed.length ? t('Sıfırlanamadı: {v}', { v: r.failed.map((x) => x.name).join(', ') }) : t('Tüm değişkenler izlenen değerlerinde'), !!r.failed.length);
          host.renderer?.request?.();
        } }, t('Tümünü sıfırla')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

// ---------------------------------------------------------------- makro yöneticisi
function downloadText(name, text, ext, label) {
  return H().saveBlob(name, text, 'text/plain', [{ name: label, extensions: [ext] }]);
}
const fileBase = (m) => lispCommandName(m.name).toLowerCase();
export function exportScr(m) { return scriptForExport(m.script); }
export function exportLsp(m) { return m.events && !m.edited ? toLisp(m.events, { name: m.name, desc: m.desc }) : scriptToLisp(m.script, parseScript, { name: m.name }); }

function pickTextFile(accept) {
  return new Promise((res) => {
    const i = Object.assign(globalThis.document.createElement('input'), { type: 'file', accept });
    i.onchange = async () => { const f = i.files?.[0]; if (!f) return res(null); res({ name: f.name, text: await f.text() }); };
    i.click();
  });
}

function managerDialog() {
  const host = H();
  if (!host?.openDlg) return;
  const h = host.h;
  const dlg = host.$?.('#dlg');
  const prevW = dlg?.style.width;
  if (dlg) dlg.style.width = 'min(820px, calc(100vw - 24px))';
  let sel = macros()[0]?.id || null;
  return host.openDlg((f, resolve, close) => {
    const left = h('div', { style: 'min-width:0' });
    const right = h('div', { style: 'min-width:0' });
    const grid = h('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.6fr);gap:12px' }, left, right);
    const mq = globalThis.matchMedia?.('(max-width: 640px)');
    if (mq?.matches) grid.style.gridTemplateColumns = 'minmax(0,1fr)';
    const render = () => {
      const list = macros();
      if (!list.some((m) => m.id === sel)) sel = list[0]?.id || null;
      left.replaceChildren(
        h('div', { class: 'muted', style: 'font-size:11px;margin-bottom:4px' }, t('{listCount} makro (bu cihazda)', { listCount: list.length })),
        ...(list.length ? list.map((m) => h('div', { class: 'layer' + (m.id === sel ? ' sel' : ''), style: 'cursor:pointer;grid-template-columns:1fr auto;' + (m.id === sel ? 'outline:1px solid var(--accent, #4a9eff)' : ''), onclick: () => { sel = m.id; render(); } },
          h('span', { class: 'name', title: m.desc || m.name }, (inDrawing(host.modelDoc, m) ? '▣ ' : '') + m.name),
          h('button', { class: 'btn small', type: 'button', title: t('Oynat'), onclick: (e) => { e.stopPropagation(); resolve(null); close(); playSafe(m); } }, '▶'))) : [h('p', { class: 'muted' }, t('Kayıtlı makro yok. ACTRECORD ile kayda başlayın, ACTSTOP ile bitirin.'))]));
      const m = list.find((x) => x.id === sel);
      if (!m) { right.replaceChildren(); return; }
      const name = h('input', { value: m.name, maxlength: 60 });
      const desc = h('input', { value: m.desc || '', placeholder: t('Açıklama') });
      const ta = h('textarea', { rows: 14, spellcheck: false, style: 'width:100%;font-family:var(--font-mono);font-size:12px' });
      ta.value = m.script;
      const inD = h('input', { type: 'checkbox', checked: inDrawing(host.modelDoc, m), onchange: (e) => { keepInDrawing(host.modelDoc, m, e.target.checked); render(); } });
      const sum = m.events ? summarize(m.events) : null;
      const save = () => {
        const nm = name.value.trim();
        if (!nm) { host.toast(t('Ad gerekli'), true); return; }
        if (nm !== m.name) m.name = uniqueMacroName(nm, list.filter((x) => x !== m));
        m.desc = desc.value.trim();
        if (ta.value !== m.script) { m.script = ta.value.replace(/\r\n?/g, '\n'); m.edited = true; m.events = null; }
        m.updated = Date.now();
        persistMacros(); render(); host.toast(t('Makro kaydedildi'));
      };
      right.replaceChildren(
        h('label', {}, t('Ad'), name), h('label', {}, t('Açıklama'), desc),
        h('p', { class: 'muted', style: 'font-size:11px' }, sum ? `${sum.text} — ${sum.commands.join(', ')}` : t('Betik elle düzenlendi (olay kaydı yok).')),
        h('label', {}, t('Betik (.scr sözdizimi: her satır bir giriş, boş satır Enter, "\\" kullanıcı girdisi, ";" yorum)'), ta),
        h('label', { class: 'chk' }, inD, t('Çizimle birlikte sakla (.vcad)')),
        h('div', { style: 'display:flex;flex-wrap:wrap;gap:6px;margin-top:6px' },
          h('button', { class: 'btn small primary', type: 'button', onclick: () => { resolve(null); close(); playSafe(m); } }, t('Oynat')),
          h('button', { class: 'btn small', type: 'button', onclick: save }, t('Kaydet')),
          h('button', { class: 'btn small', type: 'button', onclick: () => downloadText(fileBase(m) + '.scr', exportScr(m), 'scr', t('AutoCAD betiği')) }, t('.scr indir')),
          h('button', { class: 'btn small', type: 'button', onclick: () => downloadText(fileBase(m) + '.lsp', exportLsp(m), 'lsp', 'AutoLISP') }, t('.lsp indir')),
          h('button', { class: 'btn small', type: 'button', onclick: () => addToPalette(m) }, t('Palete ekle')),
          h('button', { class: 'btn small', type: 'button', onclick: () => { const c = sanitizeMacro({ ...m, id: undefined, name: uniqueMacroName(m.name, list) }); if (c) { list.push(c); sel = c.id; persistMacros(); render(); } } }, t('Çoğalt')),
          h('button', { class: 'btn small danger', type: 'button', onclick: async () => { if (await host.confirm(t('Makroyu sil'), t('"{name}" silinecek. Bu işlem geri alınamaz.', { name: m.name }), t('Sil'))) { keepInDrawing(host.modelDoc, m, false); setMacros(list.filter((x) => x !== m)); render(); } } }, t('Sil'))));
    };
    render();
    f.append(h('h2', {}, t('Makro yöneticisi (ACTMANAGER)')), grid,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          const file = await pickTextFile('.json,.scr');
          if (!file) return;
          try {
            let incoming;
            if (/\.scr$/i.test(file.name)) incoming = [{ name: file.name.replace(/\.scr$/i, ''), script: file.text, edited: true }];
            else { const o = JSON.parse(file.text); incoming = Array.isArray(o?.macros) ? o.macros : []; }
            const r = mergeMacros(macros(), incoming);
            setMacros(r.list); render(); host.toast(t('{added} makro içe aktarıldı', { added: r.added }));
          } catch (err) { host.toast(t('İçe aktarılamadı: {message}', { message: err.message }), true); }
        } }, t('İçe aktar…')),
        h('button', { class: 'btn', type: 'button', onclick: () => H().saveBlob('voltcad-makrolar.json', JSON.stringify(exportMacros(macros()), null, 1), 'application/json', [{ name: t('VoltCAD makroları'), extensions: ['json'] }]) }, t('Tümünü dışa aktar')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  }).finally(() => { if (dlg) dlg.style.width = prevW; });
}

// ---------------------------------------------------------------- .vcad ve DXF kalıcılığı
/** .vcad docExt.actrec: çizim kapsamlı değişkenler (USERI/USERR + eklenti kayıtları) ve "çizimle sakla" makroları */
registerNativeHook({
  key: 'actrec',
  save: (doc) => {
    const h = H();
    if (doc?.isPaper) return undefined; // paftalar ayrı saklanmaz
    const other = !!h?.modelDoc && doc !== h.modelDoc; // arka plandaki sekmenin kurtarma kaydı: yalnız belgenin kendisinden okunan değişkenler (birimler, FILLETRAD…; perDoc: CELTYPE…). Tabloda duranları src/tabs/manager.js snapshot ekler
    const vars = SYSVARS.snapshot('drawing', { doc }, (e) => e.dxf || (!e.builtin && (!other || e.perDoc)));
    for (const [k, v] of Object.entries(vars)) { const e = SYSVARS.entry(k); if (e?.dxf && (v == null || JSON.stringify(v) === JSON.stringify(e.default) || (!v && !e.default))) delete vars[k]; }
    const ms = drawingMacros(doc);
    if (!Object.keys(vars).length && !ms.length) return undefined;
    return { sysvars: vars, macros: ms };
  },
  load: (doc, data) => {
    owned.delete(doc);
    if (!data || typeof data !== 'object') return;
    SYSVARS.restore(data.sysvars, { ctx: { doc }, scope: 'drawing', source: 'load' });
    if (Array.isArray(data.macros) && data.macros.length) {
      const list = macros(), ms = data.macros.map(sanitizeMacro).filter(Boolean);
      owned.set(doc, new Map(ms.map((m) => [m.id, m])));
      const fresh = ms.filter((m) => !list.some((x) => x.id === m.id));
      if (fresh.length) { const r = mergeMacros(list, fresh.map((m) => ({ ...m, inDrawing: true }))); state.macros = r.list; persistMacros(); if (r.added) setTimeout(() => msg(t('Çizimden {added} makro yüklendi (ACTMANAGER)', { added: r.added })), 0); }
    }
  },
});
registerLoadHook((db, doc) => { owned.delete(doc); }); // DXF / DWG / yeni çizim makro taşımaz
registerDxfHeaderHook((doc) => dxfHeaderPairs(SYSVARS, { doc }));

// ---------------------------------------------------------------- başlatma
registerInit((host) => {
  if (!L.host) SYSVARS.bindContext({ get doc() { return host.modelDoc || host.doc; }, get editor() { return host.editor; }, get app() { return host.app; } });
  instrument(host.editor);
  sysvarCmdsReady = true;
  for (const k of Object.keys(SYSVARS.entries)) registerSysvarCommand(k);
  startPolling();
});
