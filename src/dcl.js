// DCL (Dialog Control Language) alt kümesi: ayrıştırıcı ve AutoLISP diyalog fonksiyonları
import { LispError, sym } from './lisp.js';
import { t } from './i18n.js';

const PREDEF = {
  ok_cancel: () => ({ type: 'row', attrs: { alignment: 'right' }, children: [btn('accept', t('Tamam'), true), btn('cancel', t('İptal'))] }),
  ok_only: () => ({ type: 'row', attrs: { alignment: 'right' }, children: [btn('accept', t('Tamam'), true)] }),
  ok_cancel_help: () => PREDEF.ok_cancel(),
  ok_cancel_help_info: () => PREDEF.ok_cancel(),
  ok_cancel_help_errtile: () => PREDEF.ok_cancel(),
  spacer: () => ({ type: 'spacer', attrs: {}, children: [] }),
  spacer_1: () => ({ type: 'spacer', attrs: {}, children: [] }),
  spacer_0: () => ({ type: 'spacer', attrs: {}, children: [] }),
  errtile: () => ({ type: 'text', attrs: { key: 'error', label: '' }, children: [] }),
};
function btn(key, label, def = false) { return { type: 'button', attrs: { key, label, is_default: def, is_cancel: key === 'cancel' }, children: [] }; }

/** DCL metnini ayrıştırır → Map(ad → ağaç) */
export function parseDCL(src) {
  src = src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (m) => (m[0] === '"' ? m : ' ')); // tırnak içindeki // açıklama değildir (web adresi)
  const toks = [];
  const re = /\s*("(?:\\.|[^"\\])*"|[{}:;=]|[^\s{}:;="]+)/y;
  let m;
  while (re.lastIndex < src.length && (m = re.exec(src))) { if (!m[1]) break; toks.push(m[1]); }
  let i = 0;
  const defs = new Map();
  const val = (t) => (t.startsWith('"') ? t.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n') : /^-?[\d.]+$/.test(t) ? +t : t === 'true' ? true : t === 'false' ? false : t);
  const body = () => {
    // '{' tüketilmiş durumda
    const attrs = {}, children = [];
    while (i < toks.length && toks[i] !== '}') {
      if (toks[i] === ':') { i++; const type = toks[i++]; if (toks[i] !== '{') throw new LispError(`DCL: "{" bekleniyordu (${type})`); i++; const b = body(); children.push({ type, ...b }); continue; }
      const name = toks[i++];
      if (toks[i] === '=') { i++; attrs[name] = val(toks[i++]); if (toks[i] === ';') i++; continue; }
      if (toks[i] === ';') { i++; children.push(PREDEF[name] ? PREDEF[name]() : { ref: name }); continue; }
      if (toks[i] === ':') { i++; const type = toks[i++]; if (toks[i] === '{') { i++; const b = body(); children.push({ type, name, ...b }); } continue; }
      throw new LispError(`DCL: beklenmeyen belirteç "${name}"`);
    }
    i++; // '}'
    if (toks[i] === ';') i++;
    return { attrs, children };
  };
  while (i < toks.length) {
    const name = toks[i++];
    if (toks[i] !== ':') throw new LispError(`DCL: "${name} : tür {" bekleniyordu`);
    i++;
    const type = toks[i++];
    if (toks[i] !== '{') throw new LispError('DCL: "{" bekleniyordu');
    i++;
    defs.set(name, { type, name, ...body() });
  }
  // kullanıcı tanımlı alt tanımları çöz
  const resolve = (n, path = []) => { // path: açılmakta olan adlar; kendini içeren tanım bir daha açılmaz
    if (n.ref) { const d = !path.includes(n.ref) && defs.get(n.ref); return d ? resolve(structuredClone(d), [...path, n.ref]) : { type: 'spacer', attrs: {}, children: [] }; }
    if (defs.has(n.type) && n.type !== 'dialog' && !path.includes(n.type)) { const d = structuredClone(defs.get(n.type)); const r = resolve({ ...d, attrs: { ...d.attrs, ...n.attrs } }, [...path, n.type]); r.children = [...r.children, ...(n.children || []).map((c) => resolve(c, path))]; return r; }
    n.children = (n.children || []).map((c) => resolve(c, path));
    return n;
  };
  for (const [k, d] of defs) defs.set(k, resolve(d, [k]));
  return defs;
}

/**
 * LISP'e DCL fonksiyonlarını ekler.
 * host.dclSource(name) → metin | null ; host.showDialog(tree, ctx) → Promise<status>
 */
export function installDcl(lisp, host) {
  const files = new Map(); let nextId = 1;
  let cur = null; // etkin diyalog bağlamı
  const d = (n, f) => lisp.def(n, f);
  const S = (x) => String(x ?? '');
  d('LOAD_DIALOG', async ([name]) => {
    const n = S(name).normalize('NFC').split(/[\\/]/).pop(); // macOS NFD adları; eğik ve ters eğik çizgi ayraçları
    const src = await host.dclSource(/\.dcl$/i.test(n) ? n : n + '.dcl') ?? await host.dclSource(n); // .DCL = .dcl
    if (src == null) return -1n;
    const defs = parseDCL(src);
    const id = nextId++;
    files.set(id, defs);
    return BigInt(id);
  });
  d('UNLOAD_DIALOG', ([id]) => { files.delete(Number(id)); return null; });
  d('NEW_DIALOG', ([name, id]) => {
    const defs = files.get(Number(id));
    const tree = defs?.get(S(name));
    if (!tree) return null;
    cur = { tree, values: new Map(), actions: new Map(), modes: new Map(), lists: new Map(), listKey: null, listOp: 3, done: null, status: null };
    // varsayılan değerler
    const walk = (n) => { const k = n.attrs?.key; if (k != null && n.attrs.value != null) cur.values.set(S(k), S(n.attrs.value)); if (k != null && n.attrs.list != null) cur.lists.set(S(k), S(n.attrs.list).split('\n')); (n.children || []).forEach(walk); };
    walk(tree);
    return sym('T');
  });
  const need = () => { if (!cur) throw new LispError('etkin diyalog yok (new_dialog)'); return cur; };
  d('SET_TILE', ([k, v]) => { const c = need(); c.values.set(S(k), S(v)); c.ui?.set(S(k), S(v)); return S(v); });
  d('GET_TILE', ([k]) => { const c = need(); return c.ui ? c.ui.get(S(k)) : c.values.get(S(k)) ?? ''; });
  d('GET_ATTR', ([k, a]) => { const c = need(); let found = null; const walk = (n) => { if (S(n.attrs?.key) === S(k)) found = n.attrs[S(a)]; (n.children || []).forEach(walk); }; walk(c.tree); return found == null ? null : S(found); });
  d('ACTION_TILE', ([k, expr]) => { need().actions.set(S(k), S(expr)); return sym('T'); });
  d('MODE_TILE', ([k, m]) => { const c = need(); c.modes.set(S(k), Number(m)); c.ui?.mode(S(k), Number(m)); return null; });
  d('START_LIST', ([k, op, idx]) => { const c = need(); c.listKey = S(k); c.listOp = op == null ? 3 : Number(op); if (c.listOp === 3) c.lists.set(c.listKey, []); c.listIdx = idx == null ? null : Number(idx); return S(k); });
  d('ADD_LIST', ([s]) => { const c = need(); const l = c.lists.get(c.listKey) || []; if (c.listOp === 1 && c.listIdx != null) l[c.listIdx] = S(s); else l.push(S(s)); c.lists.set(c.listKey, l); return S(s); });
  d('END_LIST', () => { const c = need(); c.ui?.list(c.listKey, c.lists.get(c.listKey) || []); c.listKey = null; return null; });
  d('DONE_DIALOG', ([st]) => { const c = need(); const code = st == null ? 1n : st; c.status = code; c.ui?.close(); return [0n, 0n]; });
  d('TERM_DIALOG', () => { if (cur) { cur.status = 0n; cur.ui?.close(); } return null; });
  d('START_DIALOG', async () => {
    const c = need();
    const run = async (key, value, reason = 1) => {
      lisp.globals.set(sym('$KEY'), key); lisp.globals.set(sym('$VALUE'), value); lisp.globals.set(sym('$REASON'), BigInt(reason));
      const a = c.actions.get(key);
      if (a) { await lisp.evalString(a); return true; }
      if (key === 'accept') { c.status = 1n; c.ui?.close(); }
      else if (key === 'cancel') { c.status = 0n; c.ui?.close(); }
      return false;
    };
    await host.showDialog(c.tree, c, run);
    const st = c.status ?? 0n;
    cur = null; if (Number(st) === 0) lisp.strike?.(); // iptalde yeniden açılan pencere döngüsü durdurulabilir
    return typeof st === 'bigint' ? st : BigInt(Math.round(Number(st)));
  });
}
