// AutoLISP sözlükleri: NAMEDOBJDICT, DICTADD / DICTSEARCH / DICTNEXT / DICTREMOVE / DICTRENAME, (entmakex … "DICTIONARY" | "XRECORD"),
// vlax-ldata-*. Veri belgede doc.vcLispDict = {seq, root: [[ad, kimlik]], n: {kimlik: {t:'D', k} | {t:'X', v} | {t:'L', v}}}
// (değişmez kopya: her değişiklik yeni nesne + tek geri alma adımı); .vcad ve DXF ile saklanır (src/lispdictdxf.js).
// Yalnız LISP'in oluşturduğu sözlükler görünür: dosyadaki yabancı sözlükler korunur ama buradan okunmaz.
// Nesneye bağlı ldata, nesnenin XDATA'sında (uygulama VOLTCAD_LDATA) taşınır: kopyalama ve kayıtla birlikte gider.
import { Ename, Cons, Sym, LispError, sym, T, asList, bool, car, cdr, show, str, toNum, toPoint, truthy, listOf } from './lisp.js';
import { t } from './i18n.js';

const up = (s) => String(s).toUpperCase().replace(/İ/g, 'I');
const c = (k, v) => new Cons(BigInt(k), v);
const EMPTY = { seq: 0, root: [], n: {} };
const APP = 'VOLTCAD_LDATA';

/** LISP değeri ↔ JSON (tür korunur). Nesne adı, dosya, işlev gibi değerler saklanamaz → undefined */
export function encodeLisp(v) {
  if (v == null) return null;
  if (typeof v === 'string') return v;
  if (typeof v === 'bigint') return { i: String(v) };
  if (typeof v === 'number') return Number.isFinite(v) ? { r: v } : undefined;
  if (v instanceof Sym) return { s: v.name };
  if (v instanceof Cons) { const a = encodeLisp(v.car), b = encodeLisp(v.cdr); return a === undefined || b === undefined ? undefined : { c: [a, b] }; }
  if (Array.isArray(v)) { const l = v.map(encodeLisp); return l.includes(undefined) ? undefined : l; }
  return undefined;
}
export function decodeLisp(j) {
  if (j == null || typeof j === 'string') return j ?? null;
  if (Array.isArray(j)) return j.length ? j.map(decodeLisp) : null;
  if ('i' in j) { try { return BigInt(j.i); } catch { return null; } }
  if ('r' in j) return Number(j.r);
  if ('s' in j) return sym(String(j.s));
  if (Array.isArray(j.c)) return new Cons(decodeLisp(j.c[0]), decodeLisp(j.c[1]));
  return null;
}

export function installLispDict(ip, host) {
  const d = (n, f) => ip.def(n, f), doc = () => host.doc?.modelDoc || host.doc;
  const state = () => doc().vcLispDict || EMPTY;
  const save = (label, next) => {
    const D = doc(), prev = D.vcLispDict, set = (v) => { if (v) D.vcLispDict = v; else delete D.vcLispDict; };
    set(next); D.commit(label, [], { undo: () => set(prev), redo: () => set(next) });
  };
  const idOf = (en, fn) => { if (en instanceof Ename && typeof en.id === 'string' && en.id.startsWith('D|')) return Number(en.id.slice(2)) || 0; throw new LispError(t('{fn}: sözlük adı bekleniyordu: {x}', { fn, x: show(en) })); };
  const enOf = (id) => new Ename(id ? `D|${id}` : 'D|');
  const keysOf = (S, id) => (id ? S.n[id]?.k : S.root);
  const dict = (en, fn) => { const id = idOf(en, fn), S = state(), k = keysOf(S, id); if (!k) throw new LispError(t('{fn}: sözlük adı bekleniyordu: {x}', { fn, x: show(en) })); return { id, S, k }; };
  const withKeys = (S, id, k, n = S.n) => (id ? { ...S, n: { ...n, [id]: { t: 'D', k } } } : { ...S, n, root: k });
  const ownerOf = (S, id) => { if (S.root.some((x) => x[1] === id)) return 0; for (const [k, v] of Object.entries(S.n)) if (v.k?.some((x) => x[1] === id)) return Number(k); return null; };

  const records = (S, id) => {
    const N = id ? S.n[id] : { t: 'D', k: S.root }, own = id ? ownerOf(S, id) : null, o = own == null ? [] : [c(330, enOf(own))];
    if (N.t === 'D') return [c(0, 'DICTIONARY'), ...o, c(100, 'AcDbDictionary'), c(280, 0n), c(281, 1n), ...N.k.flatMap(([n, k]) => [c(3, n), c(350, enOf(k))])];
    if (N.t === 'L') return [c(0, 'VLO-VL'), ...o, c(1, show(decodeLisp(N.v)))];
    return [c(0, 'XRECORD'), ...o, c(100, 'AcDbXrecord'), c(280, 1n), ...N.v.map(([k, v]) => { const x = decodeLisp(v); return Array.isArray(x) ? [BigInt(k), ...x] : c(k, x); })];
  };
  /** Kayıt listesi → XRECORD verisi: 100 "AcDbXrecord" sonrası (yoksa başlık dışındakiler), 280 kopya bayrağı atlanır */
  const body = (l) => {
    const a = asList(l).filter((x) => x != null), at = a.findIndex((x) => Number(car(x)) === 100 && cdr(x) === 'AcDbXrecord');
    const rows = (at >= 0 ? a.slice(at + 1) : a.filter((x) => ![-1, 0, 5, 100, 102, 330, 360].includes(Number(car(x)))));
    if (Number(car(rows[0])) === 280) rows.shift();
    return rows.map((x) => {
      const k = toNum(car(x)), v = cdr(x); if (!Number.isInteger(k) || k < 1 || k > 1071) throw new LispError(t('XRECORD: geçersiz grup kodu {code}', { code: k }));
      const pt = (k >= 10 && k <= 37) || (k >= 110 && k <= 132) || (k >= 210 && k <= 232) || (k >= 1010 && k <= 1033);
      const e = encodeLisp(pt && Array.isArray(v) && v.length > 1 ? toPoint(v) : Array.isArray(v) && v.length === 1 ? v[0] : v);
      if (e === undefined || (Array.isArray(e) && !pt)) throw new LispError(t('XRECORD: {code} grubunun değeri saklanamaz: {x}', { code: k, x: show(v) }));
      return [k, e];
    });
  };
  ip.dictNode = (en) => {
    const id = Number(en.id.slice(2)) || 0, S = state(); if (id && !S.n[id]) return null;
    return {
      kind: 'dict', id: en.id, e: { type: id ? { D: 'DICTIONARY', X: 'XRECORD', L: 'VLO-VL' }[S.n[id].t] : 'DICTIONARY' }, rec: () => records(S, id),
      put: (l) => { if (!id || S.n[id].t !== 'X') throw new LispError(t('entmod: yalnız XRECORD içeriği değiştirilebilir; sözlük için DICTADD / DICTREMOVE kullanın')); save('LISP entmod', { ...S, n: { ...S.n, [id]: { t: 'X', v: body(l) } } }); },
      del: () => { if (!id) return false; const n = { ...S.n }; delete n[id]; for (const [k, v] of Object.entries(n)) if (v.k?.some((x) => x[1] === id)) n[k] = { t: 'D', k: v.k.filter((x) => x[1] !== id) }; save('LISP entdel', { ...S, n, root: S.root.filter((x) => x[1] !== id) }); return true; },
    };
  };
  ip.dictMake = (type, l) => { const S = state(), id = S.seq + 1; save('LISP entmake', { ...S, seq: id, n: { ...S.n, [id]: type === 'XRECORD' ? { t: 'X', v: body(l) } : { t: 'D', k: [] } } }); return enOf(id); };

  const cursor = new Map();
  const valid = (n) => { const s = str(n); if (!s || /[|*<>/\\":;?,=`]/.test(s)) throw new LispError(t('geçersiz ad: {name}', { name: s })); return s; };
  const full = (id) => ip.entList(enOf(id));
  d('NAMEDOBJDICT', () => enOf(0));
  d('DICTADD', ([en, name, x]) => {
    const { id, S, k } = dict(en, 'dictadd'), nm = valid(name), cid = idOf(x, 'dictadd');
    if (!cid || !S.n[cid] || ownerOf(S, cid) != null) return null; // yalnız sahipsiz XRECORD / DICTIONARY eklenir
    save('LISP dictadd', withKeys(S, id, [...k.filter((y) => up(y[0]) !== up(nm)), [nm, cid]])); return x;
  });
  d('DICTSEARCH', ([en, name, next]) => { const { id, k } = dict(en, 'dictsearch'), i = k.findIndex((y) => up(y[0]) === up(str(name))); if (i < 0) return null; if (truthy(next)) cursor.set(id, i + 1); return full(k[i][1]); });
  d('DICTNEXT', ([en, rew]) => { const { id, k } = dict(en, 'dictnext'), i = truthy(rew) ? 0 : cursor.get(id) ?? 0; cursor.set(id, i + 1); return k[i] ? full(k[i][1]) : null; });
  d('DICTREMOVE', ([en, name]) => { const { id, S, k } = dict(en, 'dictremove'), h = k.find((y) => up(y[0]) === up(str(name))); if (!h) return null; save('LISP dictremove', withKeys(S, id, k.filter((y) => y !== h))); return enOf(h[1]); });
  d('DICTRENAME', ([en, a, b]) => { const { id, S, k } = dict(en, 'dictrename'), h = k.find((y) => up(y[0]) === up(str(a))), nm = valid(b); if (!h || k.some((y) => y !== h && up(y[0]) === up(nm))) return null; save('LISP dictrename', withKeys(S, id, k.map((y) => (y === h ? [nm, y[1]] : y)))); return nm; });

  // ------------------------------------------------------------ vlax-ldata-*
  /** Nesne XDATA'sındaki kayıtlar → [[ad, json]] */
  const readEnt = (e) => {
    const out = []; let on = false, cur = null;
    for (const [k, v] of e._pass?.xd || []) {
      if (k === 1001) { on = up(v) === APP; continue; }
      if (!on || k !== 1000) { if (on && k === 1002) cur = v === '{' ? [] : (cur?.length && out.push([cur[0], cur.slice(1).join('')]), null); continue; }
      cur?.push(String(v));
    }
    return out.map(([n, s]) => { try { return [JSON.parse(`"${n}"`), JSON.parse(s)]; } catch { return null; } }).filter(Boolean);
  };
  const ascii = (o) => JSON.stringify(o).replace(/[\u007f-\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  const writeEnt = (r, rows) => {
    const xs = rows.flatMap(([n, v]) => { const s = ascii(v), a = []; for (let i = 0; i < s.length; i += 240) a.push([1000, s.slice(i, i + 240)]); return [[1002, '{'], [1000, ascii(n).slice(1, -1)], ...a, [1002, '}']]; });
    if (JSON.stringify(xs).length > 16384 * 2) throw new LispError(t('XDATA çok büyük (nesne başına en çok 16 KB)'));
    if (host.doc.isLocked?.(r.it)) throw new LispError(t('nesne kilitli katmanda: {layer}', { layer: r.e.layer }));
    host.doc.modifyIds('LISP ldata', [r.id], (e) => {
      let skip = false; const keep = (e._pass?.xd || []).filter(([k, v]) => { if (k === 1001) skip = up(v) === APP; return !skip; });
      const xd = rows.length ? [...keep, [1001, APP], ...xs] : keep;
      if (xd.length) e._pass = { ...(e._pass || {}), xd }; else if (e._pass) { delete e._pass.xd; if (!Object.keys(e._pass).length) delete e._pass; }
    });
  };
  /** Hedef: sözlük adı (dize), VLA nesnesi ya da nesne adı → {list(), put(ad, değer), del(ad)} */
  const target = (x, fn) => {
    if (typeof x === 'string') {
      const key = valid(x), node = () => { const S = state(), h = S.root.find((y) => up(y[0]) === up(key)); return { S, id: h?.[1], k: h && S.n[h[1]].t === 'D' ? S.n[h[1]].k : null }; };
      return {
        list: () => { const { S, k } = node(); return (k || []).filter((y) => S.n[y[1]].t === 'L').map(([n, id]) => [n, S.n[id].v]); },
        put: (n, v) => {
          let { S, id, k } = node(); let seq = S.seq, root = S.root; const all = { ...S.n };
          if (id && !k) throw new LispError(t('{fn}: sözlük adı bekleniyordu: {x}', { fn, x: show(x) }));
          if (!id) { id = ++seq; root = [...root, [key, id]]; k = []; }
          const nid = ++seq; all[nid] = { t: 'L', v }; all[id] = { t: 'D', k: [...k.filter((y) => up(y[0]) !== up(n)), [n, nid]] };
          save('LISP ldata', { seq, root, n: all });
        },
        del: (n) => { const { S, id, k } = node(); if (!k?.some((y) => up(y[0]) === up(n))) return false; save('LISP ldata', withKeys(S, id, k.filter((y) => up(y[0]) !== up(n)))); return true; },
      };
    }
    const id = x?.id, r = typeof id === 'number' ? ip.resolveEname(new Ename(id)) : null;
    if (!r) throw new LispError(t('{fn}: çizim nesnesi ya da sözlük adı bekleniyordu: {x}', { fn, x: show(x) }));
    return { list: () => readEnt(r.e), put: (n, v) => writeEnt(r, [...readEnt(r.e).filter((y) => up(y[0]) !== up(n)), [n, v]]), del: (n) => { const l = readEnt(r.e), q = l.filter((y) => up(y[0]) !== up(n)); if (q.length === l.length) return false; writeEnt(r, q); return true; } };
  };
  d('VLAX-LDATA-PUT', ([x, n, v]) => { const j = encodeLisp(v); if (j === undefined) throw new LispError(t('{fn}: bu değer saklanamaz: {x}', { fn: 'vlax-ldata-put', x: show(v) })); target(x, 'vlax-ldata-put').put(str(n), j); return v ?? null; });
  d('VLAX-LDATA-GET', ([x, n, def]) => { const h = target(x, 'vlax-ldata-get').list().find((y) => up(y[0]) === up(str(n))); return h ? decodeLisp(h[1]) : def ?? null; });
  d('VLAX-LDATA-DELETE', ([x, n]) => bool(target(x, 'vlax-ldata-delete').del(str(n))));
  d('VLAX-LDATA-LIST', ([x]) => listOf(target(x, 'vlax-ldata-list').list().map(([n, v]) => { const y = decodeLisp(v); return y == null ? [n] : Array.isArray(y) ? [n, ...y] : new Cons(n, y); })));
  d('VLAX-LDATA-TEST', ([v]) => (encodeLisp(v) === undefined ? null : T));
}
