// Visual LISP reaktörleri (temel küme): komut, düzenleyici, veritabanı, nesne, LISP ve sistem değişkeni reaktörleri.
// Geri çağrılar güvenli noktada çalışır: çizim işlemi bittikten ve LISP boştayken (rutin sürüyorsa rutin bitince). Geri
// çağrının kendi yaptığı değişiklikler yeni olay üretmez (sonsuz döngü olmasın). Kalıcı reaktör (vlr-pers) yoktur.
// Ayrıntı ve sınırlar: docs/features/vlisp.md
import { sym, Sym, Ename, LispError, T, asList, show, car, cdr, Cons, listOf } from './lisp.js';
import { VlaObject } from './vlisp.js';
import { lookupDefault } from './cmdline/pgp.js';
import { registry as EXT } from './ext-api.js';
import { SYSVARS } from './sysvars.js';
import { t } from './i18n.js';

/** Tür → üretilen olaylar. Buraya yazılmayan olaylar kabul edilmez (sessizce hiç çalışmayan reaktör olmasın) */
export const REACTOR_EVENTS = {
  'VLR-COMMAND-REACTOR': ['COMMANDWILLSTART', 'COMMANDENDED', 'COMMANDCANCELLED', 'COMMANDFAILED'],
  'VLR-EDITOR-REACTOR': ['COMMANDWILLSTART', 'COMMANDENDED', 'COMMANDCANCELLED', 'COMMANDFAILED', 'LISPWILLSTART', 'LISPENDED', 'LISPCANCELLED', 'SYSVARCHANGED'],
  'VLR-LISP-REACTOR': ['LISPWILLSTART', 'LISPENDED', 'LISPCANCELLED'],
  'VLR-SYSVAR-REACTOR': ['SYSVARCHANGED'],
  'VLR-ACDB-REACTOR': ['OBJECTAPPENDED', 'OBJECTMODIFIED', 'OBJECTERASED', 'OBJECTUNERASED'],
  'VLR-OBJECT-REACTOR': ['MODIFIED', 'ERASED', 'UNERASED'],
};
const ALIAS = { 'VLR-DB-REACTOR': 'VLR-ACDB-REACTOR' };
const MAX_QUEUE = 20000;

export class Reactor { constructor(type, data, owners) { Object.assign(this, { type, data, owners, react: [], on: true }); } toString() { return `#<${this.type}>`; } }

export function installReactors(lisp, host) {
  const d = (n, f) => lisp.def(n, f), all = new Set(), fail = (m) => { throw new LispError(m); };
  const arg = (r) => (r instanceof Reactor ? r : fail(t('reaktör bekleniyordu: {x}', { x: show(r) })));
  let queue = [], flushing = false, wired = false, current = null, timer = null, undoing = false, refused = false;
  const gone = new Set(); // silinen nesneler: aynı kimlikle dönen nesne yeni değil, geri gelmiştir (entdel, OOPS)
  const wants = (ev) => { for (const r of all) if (r.on && r.react.some((x) => x.ev === ev)) return true; return false; };

  const emit = (ev, params, id = null, undo = false) => {
    if (flushing || !wants(ev)) return;
    if (queue.length < MAX_QUEUE) queue.push({ ev, params, id, undo, to: [...all].filter((r) => r.on && r.react.some((x) => x.ev === ev)) }); // alıcılar olay anında bellidir: rutin sonra vlr-remove çağırsa da teslim edilir
    if (!timer) timer = setTimeout(() => { timer = null; if (!lisp.running) flush(); }, 0);
  };
  /** Kuyruktaki olayları sırayla teslim eder */
  async function flush() {
    if (flushing || lisp.running) return;
    flushing = true;
    try {
      while (queue.length) {
        const q = queue; queue = [];
        for (const e of q) for (const r of e.to) {
          if (r.stopped) continue; // geri çağrı içinde kaldırıldı (tek seferlik reaktör)
          let owner = null;
          if (r.type === 'VLR-OBJECT-REACTOR') { owner = r.owners.find((o) => o.id === e.id); if (!owner) continue; }
          for (const x of r.react) {
            if (x.ev !== e.ev) continue;
            current = sym(':VLR-' + e.ev); undoing = e.undo; refused = false;
            try { lisp.steps = 0; await lisp.session(() => lisp.apply(x.fn, owner ? [owner, r, listOf(e.params)] : [r, listOf(e.params)])); }
            catch (err) { if (!err?.lispCancel) host.print?.('\n; ' + t('reaktör hatası ({name}): {msg}', { name: String(x.fn?.name || 'lambda'), msg: err.message })); }
            if (refused) host.print?.('\n; ' + t('reaktör: geri al / yinele olayında çizim değiştirilemez'));
          }
        }
      }
    } finally { flushing = false; current = null; undoing = false; }
  }
  lisp.flushReactors = flush;

  const canon = (n) => { const u = String(n || '').toUpperCase().replace(/^[_.'-]+/, ''); return lookupDefault(u) || u; };
  /** Tek nesne değişikliği → veritabanı ve nesne olayı */
  const changed = (doc, id, kind, undo) => {
    const [db, ob] = { add: ['OBJECTAPPENDED', 'UNERASED'], back: ['OBJECTUNERASED', 'UNERASED'], del: ['OBJECTERASED', 'ERASED'], mod: ['OBJECTMODIFIED', 'MODIFIED'] }[kind];
    emit(db, [doc.name || null, new Ename(id)], id, undo); emit(ob, [], id, undo);
  };
  /** Olay kaynakları ilk reaktörle birlikte bağlanır */
  function wire() {
    if (wired) return; wired = true;
    (EXT.txHooks ||= []).push({ before: (doc, changes) => {
      if (doc !== host.doc || !all.size) return undefined;
      // geri al / yinele olayına yanıt veren işlev yeni adım açarsa yineleme yığını silinir, geri al aynı adımda döner: değişiklik reddedilir
      if (undoing) { refused = true; return 'veto'; }
      for (const c of changes) {
        if (c.before == null && doc.items.has(c.id)) continue;
        const kind = c.before == null ? (gone.delete(c.id) ? 'back' : 'add') : c.after == null ? 'del' : 'mod';
        if (kind === 'del') gone.add(c.id);
        changed(doc, c.id, kind, false);
      }
      return undefined;
    } });
    (EXT.commitHooks ||= []).push(({ doc, kind, op }) => { // geri al / yinele: yaratması geri alınan nesne silinmiş, yinelenen geri gelmiş sayılır
      if (doc !== host.doc || !all.size || (kind !== 'undo' && kind !== 'redo')) return;
      const undo = kind === 'undo', flat = (o) => [...(o.changes || []), ...(o.ops || []).flatMap(flat)], list = flat(op); // birleşik adım: alt adımlar
      for (const c of undo ? list.reverse() : list) {
        const [a, b] = undo ? [c.after, c.before] : [c.before, c.after]; if (a == null && b == null) continue;
        if (b == null) gone.add(c.id); else if (a == null) gone.delete(c.id);
        changed(doc, c.id, a == null ? 'back' : b == null ? 'del' : 'mod', true);
      }
    });
    host.onCommand = (phase, name) => emit({ start: 'COMMANDWILLSTART', end: 'COMMANDENDED', cancel: 'COMMANDCANCELLED', fail: 'COMMANDFAILED' }[phase], [canon(name)]);
    const ed = host.editor, app = host.app; let cur = null;
    if (typeof ed?.run === 'function' && typeof ed.cancel === 'function') { // ekrandan / komut satırından verilen komutlar
      const idle = () => !ed.tool && !ed.pendingCommand && !ed.lispSelect;
      const check = (how) => { if (cur && idle()) { const c = cur; cur = null; host.onCommand(how, c); } };
      const run = ed.run, cancel = ed.cancel, enter = ed.enter, onTool = app?.onTool;
      ed.run = function (n, ...a) { const own = !cur; if (own) { cur = String(n); host.onCommand('start', cur); } try { return run.call(this, n, ...a); } finally { check('end'); } };
      ed.cancel = function (...a) { const c = cur; try { return cancel.apply(this, a); } finally { if (c) check('cancel'); } };
      if (enter) ed.enter = function (...a) { try { return enter.apply(this, a); } finally { check('end'); } };
      if (app) app.onTool = function (...a) { const r = onTool?.apply(this, a); if (a[0] == null) queueMicrotask(() => check('end')); return r; };
    }
    SYSVARS.on?.((e) => emit('SYSVARCHANGED', [e.name, T]));
  }

  const make = (type, ownersArg, data, cbs) => {
    const own = (x) => (x instanceof VlaObject ? x : fail(t('{fn}: hatalı bağımsız değişken tipi: VLA-OBJECT bekleniyordu: {value}', { fn: type.toLowerCase(), value: show(x) })));
    const r = new Reactor(type, data ?? null, asList(ownersArg).map(own));
    for (const cb of asList(cbs)) set(r, car(cb), cb instanceof Cons ? cb.cdr : car(cdr(cb)));
    all.add(r); wire();
    return r;
  };
  function set(r, evSym, fn) {
    const ev = evSym instanceof Sym ? evSym.name.replace(/^:VLR-/, '') : '';
    if (!REACTOR_EVENTS[r.type].includes(ev)) fail(t('{type}: desteklenmeyen reaktör olayı {ev}', { type: r.type.toLowerCase(), ev: show(evSym) }));
    r.react = r.react.filter((x) => x.ev !== ev); if (fn != null) r.react.push({ ev, fn });
  }
  for (const type of [...Object.keys(REACTOR_EVENTS), ...Object.keys(ALIAS)]) {
    if (type === 'VLR-OBJECT-REACTOR') d(type, ([o, data, cbs]) => make(type, o, data, cbs));
    else d(type, ([data, cbs]) => make(ALIAS[type] || type, null, data, cbs));
  }
  for (const evs of Object.values(REACTOR_EVENTS)) for (const e of evs) lisp.globals.set(sym(':VLR-' + e), sym(':VLR-' + e));
  for (const type of ['VLR-MOUSE-REACTOR', 'VLR-DWG-REACTOR', 'VLR-DOCMANAGER-REACTOR', 'VLR-DEEPCLONE-REACTOR', 'VLR-INSERT-REACTOR', 'VLR-LINKER-REACTOR', 'VLR-TOOLBAR-REACTOR', 'VLR-UNDO-REACTOR', 'VLR-WBLOCK-REACTOR', 'VLR-WINDOW-REACTOR', 'VLR-XREF-REACTOR', 'VLR-DXF-REACTOR']) d(type, () => fail(t('{type} VoltCAD\'de desteklenmiyor', { type: type.toLowerCase() })));
  const key = (x) => { const n = x instanceof Sym ? x.name.replace(/^:/, '') : ''; return ALIAS[n] || n; };
  const off = (r) => { r.on = false; r.stopped = flushing; };
  d('VLR-ADD', ([r]) => { arg(r).on = true; r.stopped = false; return r; }); d('VLR-REMOVE', ([r]) => { const was = arg(r).on; off(r); return was ? r : null; }); d('VLR-ADDED-P', ([r]) => (arg(r).on ? T : null));
  d('VLR-REMOVE-ALL', ([k]) => { const out = []; for (const r of all) if (r.on && (k == null || r.type === key(k))) { off(r); out.push(r); } return listOf(out); });
  d('VLR-REACTORS', (ks) => { const m = new Map(); for (const r of all) if (r.on && (!ks.length || ks.some((k) => key(k) === r.type))) m.set(r.type, [...(m.get(r.type) || []), r]); return listOf([...m].map(([k, l]) => [sym(':' + k), ...l])); });
  d('VLR-DATA', ([r]) => arg(r).data); d('VLR-DATA-SET', ([r, v]) => { arg(r).data = v ?? null; return v; });
  d('VLR-TYPE', ([r]) => sym(':' + arg(r).type)); d('VLR-TYPES', () => Object.keys(REACTOR_EVENTS).map((k) => sym(':' + k)));
  d('VLR-REACTIONS', ([r]) => listOf(arg(r).react.map((x) => new Cons(sym(':VLR-' + x.ev), x.fn)))); d('VLR-REACTION-SET', ([r, e, f]) => { set(arg(r), e, f); return f; });
  d('VLR-REACTION-NAMES', ([k]) => listOf((REACTOR_EVENTS[key(k)] || []).map((e) => sym(':VLR-' + e)))); d('VLR-CURRENT-REACTION-NAME', () => current);
  d('VLR-OWNERS', ([r]) => listOf([...arg(r).owners])); d('VLR-OWNER-ADD', ([r, o]) => { if (!(o instanceof VlaObject)) fail(t('{fn}: hatalı bağımsız değişken tipi: VLA-OBJECT bekleniyordu: {value}', { fn: 'vlr-owner-add', value: show(o) })); if (!arg(r).owners.includes(o)) r.owners.push(o); return o; });
  d('VLR-OWNER-REMOVE', ([r, o]) => { const k = arg(r).owners.indexOf(o); if (k < 0) return null; r.owners.splice(k, 1); return o; });
  d('VLR-NOTIFICATION', () => sym('ACTIVE-DOCUMENT-ONLY')); d('VLR-SET-NOTIFICATION', ([r]) => r); d('VLR-PERS', () => null); d('VLR-PERS-P', () => null); d('VLR-PERS-LIST', () => null); d('VLR-PERS-RELEASE', () => null);
  d('VLR-TRACE-REACTION', ([r, p]) => { host.print?.(`\n; ${show(r)} ${show(current)} ${show(p)}`); return null; });

  // c:KOMUT başlangıç/bitişi ve kuyruğun rutin sonunda boşaltılması
  const run0 = lisp.runCommand.bind(lisp);
  lisp.runCommand = async (n) => {
    if (!all.size) return run0(n);
    const tx = `(C:${String(n).toUpperCase()})`; emit('LISPWILLSTART', [tx]);
    try { const r = await run0(n); emit('LISPENDED', []); return r; } catch (err) { emit('LISPCANCELLED', []); throw err; }
    finally { await flush(); }
  };
  const ev0 = lisp.evalString.bind(lisp);
  lisp.evalString = async (s) => { try { return await ev0(s); } finally { if (queue.length) await flush(); } };
  return { emit, flush, all };
}
