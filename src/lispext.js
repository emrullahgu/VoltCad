// AutoLISP ek yerleşikleri: dize/sembol yardımcıları (vl-*), CVUNIT, TEXTBOX, TRANS, OSNAP, SNVALID, ortam değişkenleri ve
// etkisiz ama rutinlerde sık çağrılan fonksiyonlar. Korumalı (ajan) yorumlayıcıda da yüklenir: burada dosya sistemi, ağ,
// komut ya da uygulama ayarı erişimi YOKTUR. Ayrıntı: docs/features/autolisp.md
import { Cons, Sym, Ename, LispError, T, truthy, asList, bool, str, int, listOf, toNum, toPoint, car, show, sym } from './lisp.js';
import { cvunit } from './lispfmt.js';
import { tess, primsBBox } from './geometry.js';
import { listToEnt } from './lispent.js';
import { parseModeList, closestSnap } from './lispsnap.js';
import { t } from './i18n.js';

export function installExtraFns(ip) {
  const host = ip.host || {}, d = (n, f) => ip.def(n, f), nil = (...names) => { for (const n of names) d(n, () => null); };
  const N = (x) => Number(int(x));
  // --- sembol / hata
  d('VL-SYMBOLP', ([x]) => bool(x instanceof Sym)); d('VL-SYMBOL-VALUE', ([s]) => { if (!(s instanceof Sym)) throw new LispError(t('sembol bekleniyordu: {x}', { x: show(s) })); return ip.lookup(s); });
  d('VL-EXIT-WITH-ERROR', ([s]) => { throw new LispError(str(s)); });
  d('*PUSH-ERROR-USING-COMMAND*', () => T); d('*PUSH-ERROR-USING-STACK*', () => T); nil('*POP-ERROR-MODE*');
  d('ATOMS-FAMILY', ([f, l]) => {
    const all = [...new Set([...ip.globals.keys(), ...ip.stacks.keys()])].filter((s) => s.name && ip.lookup(s) != null), asStr = f != null && N(f) === 1;
    if (l == null) return listOf(all.map((s) => (asStr ? s.name : s)));
    return listOf(asList(l).map((x) => { const s = sym(x instanceof Sym ? x.name : str(x)); return ip.lookup(s) == null ? null : asStr ? s.name : s; }));
  });
  nil('TRACE', 'UNTRACE', 'VL-BT', 'GRTEXT', 'GRDRAW', 'GRVECS', 'GRCLEAR', 'SETVIEW', 'VPORTS', 'TABLET', 'HELP', 'SETFUNHELP', 'VMON', 'INITDIA', 'XDSIZE');
  d('XDROOM', () => 16383n);
  // --- sayı
  d('BOOLE', ([op, ...a]) => {
    const f = int(op), v = a.map(int); if (!v.length) return 0n;
    return v.slice(1).reduce((x, y) => BigInt.asIntN(32, (f & 1n ? x & y : 0n) | (f & 2n ? x & ~y : 0n) | (f & 4n ? ~x & y : 0n) | (f & 8n ? ~x & ~y : 0n)), v[0]);
  });
  d('CVUNIT', ([v, from, to]) => { const f = (x) => cvunit(toNum(x), str(from), str(to)); if (!Array.isArray(v)) return f(v); const r = v.map(f); return r.includes(null) ? null : r; });
  // --- dizeler
  d('VL-STRING-TRANSLATE', ([from, to, s]) => { const O = [...str(to)], m = new Map(); [...str(from)].forEach((ch, i) => { if (!m.has(ch)) m.set(ch, O[i]); }); return [...str(s)].map((ch) => m.get(ch) ?? ch).join(''); });
  d('VL-STRING-POSITION', ([ch, s, st, end]) => { const x = String.fromCharCode(N(ch)), S = str(s); const i = truthy(end) ? S.lastIndexOf(x, st == null ? undefined : S.length - 1 - N(st)) : S.indexOf(x, st == null ? 0 : N(st)); return i < 0 ? null : BigInt(i); });
  d('VL-STRING-ELT', ([s, i]) => { const k = N(i); if (k < 0 || k >= str(s).length) throw new LispError(t('dizin sınır dışında: {i}', { i: k })); return BigInt(s.charCodeAt(k)); });
  d('VL-STRING-MISMATCH', ([a, b, p, q, ci]) => { let x = str(a).slice(p == null ? 0 : N(p)), y = str(b).slice(q == null ? 0 : N(q)); if (truthy(ci)) { x = x.toUpperCase(); y = y.toUpperCase(); } let k = 0; while (k < x.length && k < y.length && x[k] === y[k]) k++; return BigInt(k); });
  d('ACAD_STRLSORT', ([l]) => listOf(asList(l).map(str).slice().sort((a, b) => { const x = a.toUpperCase(), y = b.toUpperCase(); return x < y ? -1 : x > y ? 1 : 0; })));
  // --- listeler
  d('VL-MEMBER-IF-NOT', async ([f, l], me) => { const a = asList(l); for (let i = 0; i < a.length; i++) if (!truthy(await me.apply(f, [a[i]]))) return a.slice(i); return null; });
  d('VL-LIST*', (a) => { const last = a.at(-1), head = a.slice(0, -1); if (Array.isArray(last)) return [...head, ...last]; return last == null ? listOf(head) : head.reduceRight((r, v) => new Cons(v, r), last); });
  // --- dosya adları (dosya sistemine dokunmaz)
  d('VL-FILENAME-DIRECTORY', ([n]) => { const k = Math.max(str(n).lastIndexOf('\\'), n.lastIndexOf('/')); return k < 0 ? '' : k === 2 && n[1] === ':' ? n.slice(0, 3) : n.slice(0, k); });
  let tmp = 0; d('VL-FILENAME-MKTEMP', ([p]) => { const m = /^(.*?)(\.[^.\\/]*)?$/.exec(p == null ? '$VL~~' : str(p)); return `${m[1]}${String(++tmp).padStart(3, '0')}${m[2] || ''}`; });
  // sanal klasör düzdür: alt klasör yoktur
  nil('VL-FILE-DIRECTORY-P', 'VL-MKDIR', 'VL-FILE-SYSTIME');
  // --- ortam (yalnız oturum; işletim sistemi değişkenleri okunmaz)
  const env = new Map(), bb = new Map();
  d('GETENV', ([n]) => env.get(str(n).toUpperCase()) ?? null); d('SETENV', ([n, v]) => { env.set(str(n).toUpperCase(), str(v)); return v; });
  d('VL-BB-SET', ([s, v]) => { bb.set(s, v ?? null); return v; }); d('VL-BB-REF', ([s]) => bb.get(s) ?? null); d('VL-PROPAGATE', () => null);
  d('GETCNAME', ([s]) => (str(s).startsWith('_') ? s.slice(1).toUpperCase() : `_${s.toUpperCase()}`));
  d('AUTOLOAD', () => null);
  // --- grafik
  /** TRANS: 0 dünya, 1 geçerli UCS, 2/3 görünüm (plan görünümde dünya), nesne adı ya da normal: OCS (yalnız 0 0 ±1). disp: yer değiştirme vektörü */
  d('TRANS', ([p, from, to, disp]) => {
    if (p == null) return null;
    let q = asList(p).map(toNum); const z = q[2] ?? 0, isU = (cs) => (typeof cs === 'bigint' || typeof cs === 'number') && Number(cs) === 1, U = host.editor?.ucs ? host.editor : null;
    const vec = (v, f) => (truthy(disp) ? (() => { const a = f(v), o = f([0, 0]); return [a[0] - o[0], a[1] - o[1]]; })() : f(v));
    if (U && isU(from) !== isU(to) && isU(from)) q = vec(q, (v) => U.toW(v));
    const flip = (cs) => { if (Array.isArray(cs)) { const n = toPoint(cs); if (Math.abs(n[0]) > 1e-9 || Math.abs(n[1]) > 1e-9) throw new LispError(t('trans: eğik nesne düzlemi desteklenmiyor')); return n[2] < 0; }
      if (cs instanceof Ename) { const r = ip.resolveEname(cs), n = r?.e?.extrusionDirection; if (n && (Math.abs(n.x) > 1e-9 || Math.abs(n.y) > 1e-9)) throw new LispError(t('trans: eğik nesne düzlemi desteklenmiyor')); return !!n && n.z < 0; } return false; };
    const r = flip(from) !== flip(to) ? [-q[0], q[1], -z] : [q[0], q[1], z];
    return U && isU(to) && !isU(from) ? [...vec(r, (v) => U.toU(v)), r[2]] : r;
  });
  d('OSNAP', ([p, modes]) => { const m = parseModeList(str(modes)); if (!m) throw new LispError(t('osnap: tanınmayan yakalama türü "{m}"', { m: modes })); const r = closestSnap(host, ip.toW(toPoint(p)), m); return r && ip.toU(r); });
  d('TEXTBOX', ([l]) => {
    const o = asList(l).filter((x) => x != null && ![10, 11, 50, 72, 73, 74, 210].includes(Number(car(x)))), has = (code) => o.some((x) => Number(car(x)) === code);
    if (!has(1)) return null;
    const txt = o.filter((x) => ![100, 2, 70, 3].includes(Number(car(x))));
    const e = listToEnt([new Cons(0n, 'TEXT'), ...txt.filter((x) => Number(car(x)) > 0), [10n, 0, 0, 0]], null), out = [];
    tess(e, { m: [1, 0, 0, 1, 0, 0], layer: null, color: null, blocks: new Map(), depth: 0, styles: host.doc?.textStyles }, out);
    const b = primsBBox(out); return b ? [[b[0], Math.min(0, b[1]), 0], [b[2], b[3], 0]] : null;
  });
  // tuş/fare izleme (sürükleme) yok: bir nokta seçimi ya da Enter olarak yanıtlanır
  d('GRREAD', async () => { const p = await host.getPoint(t('Nokta belirtin: '), null, null); return Array.isArray(p) ? [3n, ip.toU(p)] : [2n, 13n]; });
  d('DICTSEARCH', () => null); d('DICTNEXT', () => null); d('NAMEDOBJDICT', () => new Ename('D|')); // uygulamada src/lispdict.js bunların yerine geçer
}
