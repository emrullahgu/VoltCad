// AutoLISP: daha az kullanılan belgelenmiş işlevler — yükleyici/VLX yer tutucuları, DIESEL (menucmd), ayar saklama (getcfg, vl-registry),
// renk seçimi, sayı sınıfları, vlax-add-cmd. Yalnız uygulama yorumlayıcısına kurulur (korumalı ajan yorumlayıcısına DEĞİL).
// GÜVENLİK: işletim sistemi kayıt defteri, ortam değişkeni, dış program ve ObjectARX YOK; ayarlar yalnız VoltCAD'in kendi deposuna yazılır.
import { Closure, Cons, Exit, LispError, Sym, T, asList, bool, int, listOf, show, str, sym, toNum, truthy } from './lisp.js';
import { evalDiesel } from './diesel.js';
import { t } from './i18n.js';

const CFG_KEY = 'voltcad.lisp.cfg', CFG_MAX = 262144;
const base = (n) => String(n).split(/[\\/]/).pop();

/** DIESEL ortamı: GETVAR / GETENV ve birim biçimleri yorumlayıcıdan */
export function dieselEnv(ip) {
  const g = (n) => ip.globals.get(sym(n));
  return {
    getvar: (n) => { try { const v = g('GETVAR')([n], ip); return typeof v === 'bigint' ? String(v) : v; } catch { return null; } },
    getenv: (n) => g('GETENV')([n], ip),
    units: { angtos: (a, m, p) => g('ANGTOS')([a, m == null ? null : BigInt(m), p == null ? null : BigInt(p)], ip), rtos: (v, m, p) => g('RTOS')([v, m == null ? null : BigInt(m), p == null ? null : BigInt(p)], ip) },
  };
}

export function installLispMore(ip, host) {
  const d = (n, f) => ip.def(n, f), nil = (...n) => n.forEach((x) => d(x, () => null));
  // ------------------------------------------------------------ ayar deposu: {cfg: {yol: değer}, reg: {anahtar: {ad: değer}}}
  const ls = () => { try { return globalThis.localStorage || null; } catch { return null; } };
  let mem = null;
  const load = () => { if (mem) return mem; try { const o = JSON.parse(ls()?.getItem(CFG_KEY) || 'null'); mem = o && typeof o.cfg === 'object' && typeof o.reg === 'object' && o.cfg && o.reg ? o : null; } catch { mem = null; } return (mem ||= { cfg: {}, reg: {} }); };
  const save = (o) => { const s = JSON.stringify(o); if (s.length > CFG_MAX) throw new LispError(t('LISP ayar deposu dolu (en çok 256 KB)')); mem = o; try { ls()?.setItem(CFG_KEY, s); } catch { /* depo yok / dolu: yalnız oturum */ } };
  const own = (o, k) => (Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined);
  d('GETCFG', ([p]) => own(load().cfg, str(p).toUpperCase()) ?? null);
  d('SETCFG', ([p, v]) => { const k = str(p).toUpperCase(); if (!/^APPDATA\/[^/]+\/./.test(k)) return null; const o = load(); save({ ...o, cfg: { ...o.cfg, [k]: str(v) } }); return v; });
  const rk = (p) => str(p).toUpperCase().replace(/\\+$/, '');
  const raw = (v) => (typeof v === 'bigint' || typeof v === 'number' ? { i: String(int(v)) } : v instanceof Cons ? raw(v.cdr) : str(v));
  d('VL-REGISTRY-WRITE', ([p, n, v]) => { const k = rk(p), o = load(); save({ ...o, reg: { ...o.reg, [k]: { ...(own(o.reg, k) || {}), ...(n == null && v == null ? {} : { [n == null ? '' : str(n)]: raw(v ?? '') }) } } }); return v ?? ''; });
  d('VL-REGISTRY-READ', ([p, n]) => { const v = own(own(load().reg, rk(p)) || {}, n == null ? '' : str(n)); return v == null ? null : typeof v === 'object' ? BigInt(v.i) : v; });
  d('VL-REGISTRY-DELETE', ([p, n]) => { const o = load(), k = rk(p), r = own(o.reg, k); if (!r) return null; const reg = { ...o.reg }; if (n == null) delete reg[k]; else { if (own(r, str(n)) === undefined) return null; reg[k] = { ...r }; delete reg[k][str(n)]; } save({ ...o, reg }); return T; });
  d('VL-REGISTRY-DESCENDENTS', ([p, v]) => { const o = load(), k = rk(p); if (truthy(v)) return listOf(Object.keys(own(o.reg, k) || {})); return listOf([...new Set(Object.keys(o.reg).filter((x) => x.startsWith(k + '\\')).map((x) => x.slice(k.length + 1).split('\\')[0]))].sort()); });
  for (const n of ['VLAX-PRODUCT-KEY', 'VLAX-USER-PRODUCT-KEY', 'VLAX-MACHINE-PRODUCT-KEY']) d(n, () => 'Software\\VoltCAD\\2026');
  // ------------------------------------------------------------ menü / arayüz
  d('MENUCMD', ([s]) => { const m = /^\s*M=(.*)$/is.exec(str(s)); return m ? evalDiesel(m[1], dieselEnv(ip)) : null; });
  d('MENUGROUP', ([s]) => (/^(ACAD|VOLTCAD)$/i.test(str(s)) ? s : null));
  d('INITCOMMANDVERSION', () => T);
  nil('TEXTPAGE', 'VL-LOAD-REACTORS', 'ACAD-PUSH-DBMOD', 'ACAD-POP-DBMOD', 'VL-VBALOAD', 'VL-VBARUN', 'VL-LIST-LOADED-VLX', 'VL-LIST-EXPORTED-FUNCTIONS', 'VL-UNLOAD-VLX', 'VL-VLX-LOADED-P', 'VL-GET-RESOURCE', 'ARX', 'ARXUNLOAD', 'AUTOARXLOAD', 'VLR-BEEP-REACTION');
  d('EXPAND', () => 0n); d('ALLOC', () => 1000n);
  d('ARXLOAD', ([n, onfail]) => { if (onfail !== undefined) return onfail; throw new LispError(t('ObjectARX modülü yüklenemez: {name}', { name: show(n) })); });
  d('STARTAPP', ([n]) => { host.print?.(t('\nstartapp: güvenlik nedeniyle dış program başlatılmaz: {name}', { name: show(n, true) })); return null; });
  const askColor = async (n) => { const s = await host.getString(t('Renk numarası (0-256) <{n}>: ', { n: String(n) }), false); if (s == null || s === '') return n; const v = Number(s); return Number.isInteger(v) && v >= 0 && v <= 256 ? BigInt(v) : null; };
  d('ACAD_COLORDLG', async ([n]) => { const k = int(n); if (k < 0n || k > 256n) throw new LispError(t('geçersiz renk: {v}', { v: String(k) })); return askColor(k); });
  d('ACAD_TRUECOLORDLG', async ([l]) => { const a = l instanceof Cons ? [l] : asList(l), h = a.find((x) => x instanceof Cons && x.car === 62n), v = await askColor(h ? h.cdr : 7n); return v == null ? null : listOf([new Cons(62n, v)]); });
  // ------------------------------------------------------------ sayılar, dosyalar
  d('VL-INFP', ([v]) => bool(v === Infinity || v === -Infinity)); d('VL-NANP', ([v]) => bool(typeof v === 'number' && Number.isNaN(v)));
  d('VL-FILE-COPY', ([a, b, app]) => { const V = host.vfs, A = base(str(a)), B = base(str(b)); if (!V?.has(A) || A === B || (V.has(B) && !truthy(app))) return null; const s = V.get(A); V.set(B, truthy(app) && V.has(B) ? V.get(B) + s : s); host.onVfsChange?.(); return BigInt(new TextEncoder().encode(s).length); });
  // ------------------------------------------------------------ ad alanları (tek ad alanı vardır) ve işlev listeleri
  const S = (x) => (x instanceof Sym ? x : sym(str(x)));
  d('VL-DOC-REF', ([s]) => ip.globals.get(S(s)) ?? null); d('VL-DOC-SET', ([s, v]) => { ip.globals.set(S(s), v ?? null); return v ?? null; });
  nil('VL-DOC-EXPORT', 'VL-DOC-IMPORT'); d('VL-ACAD-DEFUN', () => T); d('VL-ACAD-UNDEFUN', () => T);
  d('VL-LOAD-ALL', async ([n], me) => me.apply(ip.globals.get(sym('LOAD')), [n]));
  d('VL-EXIT-WITH-VALUE', () => { throw new Exit(); });
  d('VLAX-ADD-CMD', ([g, f, l]) => { const F = f instanceof Sym ? ip.lookup(f) : f; if (!F) return null; ip.globals.set(sym('C:' + str(g)), F); if (l != null) ip.globals.set(sym('C:' + str(l)), F); return str(g); });
  d('VLAX-REMOVE-CMD', ([g]) => { const k = sym('C:' + str(g instanceof Sym ? g.name : g)); if (!ip.globals.has(k)) return null; ip.globals.delete(k); return T; });
  d('DEFUN-Q-LIST-REF', ([s]) => { const f = ip.lookup(S(s)); if (!(f instanceof Closure)) return null; const p = [...(f.params || []), ...(f.locals?.length ? [sym('/'), ...f.locals] : [])]; return [p.length ? p : null, ...f.body]; });
  d('DEFUN-Q-LIST-SET', ([s, l]) => { const a = asList(l); if (!a.length) throw new LispError(t('defun: sembol bekleniyordu')); ip.assign(S(s), ip.makeClosure(S(s).name, a[0], a.slice(1), null)); return S(s); });
}
