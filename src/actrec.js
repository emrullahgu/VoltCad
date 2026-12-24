// Eylem (makro) kaydedici — saf mantık (DOM yok). Kayıt / oynatma arayüzü: src/ext/actrec.js; belge: docs/features/actrec.md
//
// Kayıt bir OLAY dizisidir; betik (.scr), LISP (.lsp) ve araç paleti makrosu bu diziden üretilir. Oynatma, mevcut komut
// motoruyla (src/cmdengine.js) .scr betiği çalıştırılarak yapılır (FreeCAD MacroManager fikri: kullanıcının yaptığı iş
// birebir yeniden oynatılabilir metin olur; görünüm işlemleri yorum satırına dönüşür — FreeCAD "guiAsComment").
//
// Olaylar:
//   {k:'cmd', raw}            komut (yazıldığı gibi: L, CIZGI, symbol:VC_PRIZ …)
//   {k:'sel', crit}           komutun seçimi (ssget benzeri ölçüt — selectionCriteria) + seçimi bitiren Enter
//   {k:'pt', p:[x,y,z]}       tıklanan nokta (mutlak, dünya koordinatı)  |  {k:'pt', d:[dx,dy,dz]} taban noktasına göre
//   {k:'val', s}              yazılan değer / seçenek (yazıldığı gibi: "10", "@5<45", "K")
//   {k:'enter'} {k:'esc'}     Enter / Esc
//   {k:'base'}                taban noktası istemi (bundan sonraki tıklamalar göreli)
//   {k:'pause'}               kullanıcı girdisi (oynatmada kullanıcı girer — betikte "\")
//   {k:'cmt', s}              yorum (ZOOM / PAN / görünüm komutları: oynatmada atlanır)
//   {k:'msg', s}              kullanıcı iletisi (ACTUSERMESSAGE → (alert …))
import { t, tn } from './i18n.js';

export const ACTREC_FORMAT = 'voltcad-actrec';
export const ACTREC_VERSION = 1;
export const STORAGE_KEY = 'voltcad.actrec';
export const LIMITS = { macros: 200, events: 20000, name: 60, desc: 500, script: 400000, uids: 5000 };
export const BASE_VAR = 'actbase';
export const CANCEL_TOKEN = '^C';

/** Önceden seçim isteyen yerleşik komutlar (editor.js run ile aynı liste) */
export const NEEDS_SEL = new Set(['move', 'copy', 'rotate', 'erase', 'scale', 'mirror', 'explode', 'array', 'block', 'join', 'arraypolar', 'align', 'reverse', 'list', 'stretch']);
/** Görünüm komutları (kayıtta yorum satırı olur) */
export const VIEW_TOOLS = new Set(['zoomext', 'pan', 'view3d', 'zoom', 'zoomwin', 'zoomprev', 'regen', 'redraw', 'regenall', 'viewcube', 'orbit', '3dorbit']);
export const isViewCommand = (name) => VIEW_TOOLS.has(String(name ?? '')) || /^(zoom|pan|regen|redraw|view3d|3dorbit|orbit)/i.test(String(name ?? ''));

const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const CTRL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const oneLine = (v, max) => String(v ?? '').replace(CTRL_RE, '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);

/** Sayı metni: en çok 8 ondalık, nokta ayırıcı, üssüz (betik / LISP için) */
export function fmtNum(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '0';
  const s = String(+n.toFixed(8));
  return /e/i.test(s) ? n.toFixed(8).replace(/\.?0+$/, '') : s;
}
/** LISP dize değişmezi */
export const lispStr = (s) => '"' + String(s ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t') + '"';
/** LISP gerçek sayı değişmezi (tam sayı olsa da "1.0" — AutoLISP'te REAL) */
const lispReal = (v) => { const s = fmtNum(v); return /[.e]/i.test(s) ? s : s + '.0'; };

// ---------------------------------------------------------------- seçim ölçütü
/** wcmatch özel karakterlerini kaçırır (virgül kaçırılamaz → null) */
export function wcEscape(name) {
  const s = String(name ?? '');
  if (s.includes(',')) return null;
  return s.replace(/[#@.*?~[\]`-]/g, '`$&');
}

/**
 * Seçimi oynatmada yeniden üretilebilir ölçüte çevirir (AutoCAD ssget mantığı).
 * all: [{id, type (DXF adı), layer, uid}] oluşturulma sırasıyla; sel: seçili id'ler; created: kayıt sırasında oluşturulan UID kümesi
 * Öncelik: tümü → son (oluşturulan son N nesne) → katman / tür süzgeci (yalnız bu nesneleri seçiyorsa) → UID listesi.
 * Dönüş: null | {mode:'all'} | {mode:'last', n} | {mode:'filter', types?, layers?} | {mode:'uids', uids}
 */
export function selectionCriteria(all, sel, { created = null } = {}) {
  const ids = [...new Set(sel || [])];
  if (!ids.length) return null;
  const S = new Set(ids);
  const byId = new Map(all.map((x) => [x.id, x]));
  const chosen = ids.map((id) => byId.get(id)).filter(Boolean);
  if (!chosen.length) return null;
  if (chosen.length === all.length) return { mode: 'all' };
  // kayıtta oluşturulan son N nesne (UID'ler oynatmada yeniden üretileceği için "son" ile anılır)
  if (created && chosen.every((x) => x.uid && created.has(x.uid))) {
    const tail = all.slice(-chosen.length);
    if (tail.every((x) => S.has(x.id))) return { mode: 'last', n: chosen.length };
  }
  const types = [...new Set(chosen.map((x) => String(x.type || '').toUpperCase()))].sort();
  const layers = [...new Set(chosen.map((x) => String(x.layer ?? '0')))].sort();
  const exact = (pred) => { let n = 0; for (const x of all) { if (pred(x)) { if (!S.has(x.id)) return false; n++; } } return n === chosen.length; };
  const T = new Set(types), L = new Set(layers);
  const layerOk = layers.every((l) => wcEscape(l) != null);
  const cands = [];
  if (layerOk) cands.push([{ layers }, (x) => L.has(String(x.layer ?? '0'))]);
  cands.push([{ types }, (x) => T.has(String(x.type || '').toUpperCase())]);
  if (layerOk) cands.push([{ types, layers }, (x) => T.has(String(x.type || '').toUpperCase()) && L.has(String(x.layer ?? '0'))]);
  for (const [f, pred] of cands) if (exact(pred)) return { mode: 'filter', ...f };
  const uids = chosen.map((x) => x.uid).filter(Boolean);
  if (uids.length === chosen.length && uids.length <= LIMITS.uids) return { mode: 'uids', uids };
  return null;
}

/** Ölçütün betik belirteçleri (Enter hariç): dize ya da {lisp} */
export function critTokens(crit) {
  if (!crit) return [];
  switch (crit.mode) {
    case 'all': return ['ALL'];
    case 'pause': return ['\\'];
    case 'last': return crit.n === 1 ? ['L'] : [{ lisp: `(vc-sonn ${Math.max(1, crit.n | 0)})` }];
    case 'filter': {
      const parts = [];
      if (crit.types?.length) parts.push(`(0 . ${lispStr(crit.types.join(','))})`);
      if (crit.layers?.length) parts.push(`(8 . ${lispStr(crit.layers.map(wcEscape).join(','))})`);
      return [{ lisp: `(ssget "X" '(${parts.join(' ')}))` }];
    }
    case 'uids': return [{ lisp: `(vc-uidsel ${crit.uids.map(lispStr).join(' ')})` }];
    // ESNET: bütün taşınanlar, sonra kesişen pencereler (son pencere geçerli), sonra pencereye girip seçimden çıkarılanlar
    case 'cross': return [...critTokens(crit.rest),
      ...crit.areas.flatMap((a) => (a.poly ? ['CP', ...a.pts.map(pointToken), ''] : ['C', ...a.pts.map(pointToken)])),
      ...(crit.remove ? ['R', ...critTokens(crit.remove)] : [])];
    default: return [];
  }
}
/** Ölçütün kısa açıklaması (yorum satırı / yönetici) */
export function critText(crit) {
  if (!crit) return t('seçim yok');
  if (crit.mode === 'all') return t('tüm nesneler');
  if (crit.mode === 'pause') return t('oynatmada kullanıcı seçer');
  if (crit.mode === 'last') return crit.n === 1 ? t('son nesne') : t('son {n} nesne', { n: crit.n });
  if (crit.mode === 'filter') return [crit.types?.length ? t('tür {list}', { list: crit.types.join(',') }) : '', crit.layers?.length ? t('katman {list}', { list: crit.layers.join(',') }) : ''].filter(Boolean).join(` ${t('ve')} `);
  if (crit.mode === 'uids') return tn('{n} nesne (UID — yalnız bu çizimde)', crit.uids.length);
  if (crit.mode === 'cross') return tn('{n} kesişen pencere', crit.areas.length) + (crit.rest ? ` + ${critText(crit.rest)}` : '');
  return '?';
}

// ---------------------------------------------------------------- kaydedici
export class Recorder {
  /** opts: {mode: 'abs'|'rel', now()} — göreli kipte start() sonrası setBase ile taban noktası verilir */
  constructor(opts = {}) {
    this.events = [];
    this.base = null;
    this.inView = false;
    this.awaitSel = false;
    this.pauseNext = false;
    this.created = new Set();
    this.t0 = (opts.now || Date.now)();
    this.truncated = false;
  }
  push(ev) {
    if (this.events.length >= LIMITS.events) { this.truncated = true; return null; }
    this.events.push(ev);
    return ev;
  }
  /** Taban noktası (göreli kip): bundan sonraki tıklamalar ona göre kaydedilir */
  setBase(p) { this.base = [p[0], p[1], p[2] || 0]; this.push({ k: 'base' }); }
  /** Komut başladı. sel: önceden seçim ölçütü (varsa); pending: seçim bekleniyor (needsSel, seçim boş) */
  command(raw, name, { sel = null, pending = false } = {}) {
    if (isViewCommand(name) || isViewCommand(raw)) { this.inView = true; this.push({ k: 'cmt', s: `${String(raw).toUpperCase()} (görünüm — oynatmada atlanır)` }); return; }
    this.inView = false;
    this.push({ k: 'cmd', raw: String(raw) });
    if (sel) { this.push({ k: 'sel', crit: sel }); this.awaitSel = false; } else this.awaitSel = !!pending;
  }
  /** needsSel komutunda sonradan yapılan seçim (Enter ile onaylanınca) ya da LISP ssget istemi */
  selection(crit) { this.push({ k: 'sel', crit: crit || { mode: 'pause' } }); this.awaitSel = false; }
  /** Noktanın kaydı: mutlak {p} ya da göreli kipte tabana göre {d} */
  pt(p) {
    const z = p[2] || 0;
    return this.base ? { d: [p[0] - this.base[0], p[1] - this.base[1], z - this.base[2]] } : { p: [p[0], p[1], z] };
  }
  point(p) {
    if (this.inView) return;
    if (this.pauseNext) { this.pauseNext = false; this.push({ k: 'pause' }); return; }
    this.push({ k: 'pt', ...this.pt(p) });
  }
  value(s) {
    if (this.inView) return;
    if (this.pauseNext) { this.pauseNext = false; this.push({ k: 'pause' }); return; }
    this.push({ k: 'val', s: String(s) });
  }
  /**
   * Yazılan değer düzenleyicide imlece bağlı bir noktaya çözüldüyse (doğrudan mesafe girişi: "50" → imleç yönünde 50)
   * son 'val' olayını o noktanın 'pt' olayıyla değiştirir; oynatma böylece fare konumundan bağımsız olur.
   */
  valueToPoint(s, p) {
    const l = this.events.at(-1);
    if (l?.k !== 'val' || l.s !== String(s)) return false;
    this.events.pop();
    this.point(p);
    return true;
  }
  /** Son olay bu değer ise geri alır (girdi komut değiştirdiyse) */
  dropValue(s) { const l = this.events.at(-1); if (l?.k === 'val' && l.s === String(s)) this.events.pop(); }
  enter() { if (!this.inView) this.push({ k: 'enter' }); }
  cancel() {
    if (this.inView) { this.inView = false; return; }
    if (this.awaitSel && this.events.at(-1)?.k === 'cmd') { this.events.pop(); this.awaitSel = false; return; } // seçim yapılmadan vazgeçildi: komut hiç çalışmadı
    this.push({ k: 'esc' });
  }
  toolEnded() { this.inView = false; }
  comment(s) { this.push({ k: 'cmt', s: oneLine(s, 200) }); }
  message(s) { this.push({ k: 'msg', s: String(s ?? '').slice(0, 1000) }); }
  requestInput() { this.pauseNext = true; }
  /** Kayıtta oluşan nesneler (son N seçimi için) */
  noteCreated(uid) { if (uid) this.created.add(uid); }
  /** Kayıt sonucu: boş yorum dışı olay yoksa null */
  finish() {
    const ev = this.events.slice();
    return ev.some((e) => e.k !== 'cmt') ? ev : null;
  }
}

// ---------------------------------------------------------------- betik (.scr) üretimi
/** Değer belirteci: boşluk / ";" / "(" / "\" / "!" içeriyorsa LISP dizesi olarak verilir */
export function valueToken(s) {
  const v = String(s);
  if (v === '' || /\s/.test(v) || /^[;(\\!]/.test(v) || v === CANCEL_TOKEN) return { lisp: `(strcat ${lispStr(v)})` };
  return v;
}
export const pointToken = (ev) => (ev.d
  ? { lisp: `(mapcar '+ ${BASE_VAR} '(${ev.d.map(lispReal).join(' ')}))` }
  : `*${fmtNum(ev.p[0])},${fmtNum(ev.p[1])}${ev.p[2] ? ',' + fmtNum(ev.p[2]) : ''}`);
const baseLisp = () => `(setq ${BASE_VAR} (getpoint "\\nTaban noktası: "))`;

/**
 * Olaylar → .scr metni (her belirteç ayrı satırda; boş satır = Enter; ";" ile başlayan satır yorum).
 * target: 'play' (ACTPLAY: Esc → "^C" belirteci) | 'scr' (dışa aktarma: Esc → Enter, betik iptal sözdizimi yoktur)
 */
export function toScript(events, { target = 'play', name = '', desc = '', date = null } = {}) {
  const out = [];
  out.push(`; VoltCAD eylem makrosu${name ? ': ' + oneLine(name, LIMITS.name) : ''} (ACTRECORD)`);
  if (desc) out.push('; ' + oneLine(desc, LIMITS.desc));
  if (date) out.push('; Kaydedildi: ' + date);
  out.push('; Noktalar "*x,y" = dünya koordinatı; seçimler ssget ölçütü; ZOOM/PAN yorum satırıdır.');
  const tok = (t) => out.push(typeof t === 'string' ? t : t.lisp);
  for (const ev of events || []) {
    switch (ev.k) {
      case 'cmd': tok(String(ev.raw)); break;
      case 'sel': out.push('; seçim: ' + critText(ev.crit)); critTokens(ev.crit).forEach(tok); tok(''); break;
      case 'pt': tok(pointToken(ev)); break;
      case 'val': tok(valueToken(ev.s)); break;
      case 'enter': tok(''); break;
      case 'esc': if (target === 'play') tok(CANCEL_TOKEN); else { out.push('; Esc (betikte Enter)'); tok(''); } break;
      case 'base': tok({ lisp: baseLisp() }); break;
      case 'pause': tok('\\'); break;
      case 'cmt': out.push('; ' + oneLine(ev.s, 200)); break;
      case 'msg': tok({ lisp: `(alert ${lispStr(ev.s)})` }); break;
      default: break;
    }
  }
  return out.join('\n') + '\n';
}

/** Oynatma metnini dışa aktarma .scr'sine çevirir (yalnız "^C" satırları Enter olur) */
export function scriptForExport(script) {
  const out = [];
  for (const l of String(script ?? '').split(/\r\n|\r|\n/)) {
    if (l !== CANCEL_TOKEN) { out.push(l); continue; }
    // Esc → Enter; önceki giriş zaten Enter ise atlanır (komut isteminde fazladan Enter son komutu yineler)
    let i = out.length - 1;
    while (i >= 0 && out[i].startsWith(';')) i--;
    if (i >= 0 && out[i] !== '') out.push('');
  }
  return out.join('\n');
}

/** c:KOMUT adı (ASCII; Türkçe harfler sadeleştirilir) */
export function lispCommandName(name) {
  const tr = { Ç: 'C', Ğ: 'G', İ: 'I', I: 'I', Ö: 'O', Ş: 'S', Ü: 'U', ç: 'C', ğ: 'G', ı: 'I', i: 'I', ö: 'O', ş: 'S', ü: 'U' };
  const s = String(name ?? '').replace(/[ÇĞİIÖŞÜçğıiöşü]/g, (c) => tr[c] || c).toUpperCase().replace(/[^A-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 31);
  return s || 'MAKRO';
}

/** Olaylar → AutoLISP (.lsp): (defun c:AD ( / actbase) (command …) … (princ)) */
export function toLisp(events, { name = 'MAKRO', desc = '' } = {}) {
  const cname = lispCommandName(name);
  const body = [];
  let cur = null;
  const flush = () => { if (cur) { body.push(`  (command ${cur.join(' ')})`); cur = null; } };
  const arg = (a) => { if (!cur) cur = []; cur.push(a); };
  const tokArg = (t) => (typeof t === 'string' ? lispStr(t) : t.lisp);
  for (const ev of events || []) {
    switch (ev.k) {
      case 'cmd': flush(); arg(lispStr(ev.raw)); break;
      case 'sel': critTokens(ev.crit).forEach((t) => arg(tokArg(t))); arg('""'); break;
      case 'pt': arg(ev.d ? pointToken(ev).lisp : `'(${ev.p.map(lispReal).join(' ')})`); break;
      case 'val': arg(lispStr(ev.s)); break;
      case 'enter': arg('""'); break;
      case 'esc': flush(); body.push('  (command) ; Esc'); break;
      case 'base': flush(); body.push('  ' + baseLisp()); break;
      case 'pause': arg('pause'); break;
      case 'cmt': flush(); body.push('  ; ' + oneLine(ev.s, 200)); break;
      case 'msg': flush(); body.push(`  (alert ${lispStr(ev.s)})`); break;
      default: break;
    }
  }
  flush();
  return [
    `; VoltCAD eylem makrosu: ${oneLine(name, LIMITS.name)} (ACTRECORD) — komut: ${cname}`,
    desc ? '; ' + oneLine(desc, LIMITS.desc) : null,
    `(defun c:${cname} ( / ${BASE_VAR})`,
    ...body,
    '  (princ)',
    ')',
    '',
  ].filter((x) => x != null).join('\n');
}

/**
 * Düzenlenmiş (olaysız) betik → .lsp: tüm belirteçler tek (command …) çağrısında sırayla verilir.
 * parse: cmdengine.parseScript (bağımlılığı tersine çevirmemek için dışarıdan verilir)
 */
export function scriptToLisp(script, parse, { name = 'MAKRO' } = {}) {
  const cname = lispCommandName(name);
  const body = [];
  let cur = [];
  const flush = () => { if (cur.length) body.push(`  (command ${cur.join(' ')})`); cur = []; };
  for (const t of parse(String(script ?? ''))) {
    if (t === CANCEL_TOKEN) { flush(); body.push('  (command) ; Esc'); continue; }
    if (t === '' && !cur.length) continue; // komut isteminde Enter (son komutu yinelemesin)
    cur.push(typeof t === 'object' && t?.lisp ? t.lisp : t === '\\' ? 'pause' : lispStr(t));
  }
  flush();
  return [`; VoltCAD eylem makrosu: ${oneLine(name, LIMITS.name)} (düzenlenmiş betikten) — komut: ${cname}`, `(defun c:${cname} ( / ${BASE_VAR})`, ...body, '  (princ)', ')', ''].join('\n');
}

/** Araç paleti makrosu (src/palettes.js biçimi): betik gömülü tek LISP satırı; çok uzunsa ada göre oynatma */
export function toPaletteMacro(m, maxLen = 19000) {
  const s = lispStr(m.script || '');
  const head = `; Eylem makrosu: ${oneLine(m.name, LIMITS.name)} (ACTRECORD)`;
  return s.length <= maxLen ? `${head}\n(vc-actplay-script ${s})` : `${head}\n(vc-actplay ${lispStr(m.name)})`;
}

/** Olayların özeti (yönetici listesi) */
export function summarize(events) {
  const c = { cmd: 0, pt: 0, val: 0, sel: 0 };
  for (const e of events || []) if (e.k in c) c[e.k]++;
  const cmds = (events || []).filter((e) => e.k === 'cmd').map((e) => String(e.raw).toUpperCase());
  return { ...c, text: t('{cmd} komut, {pt} nokta, {val} değer, {sel} seçim', c), commands: [...new Set(cmds)].slice(0, 12) };
}

// ---------------------------------------------------------------- makro deposu
let seq = 0;
export const newMacroId = () => `m${Date.now().toString(36)}${(++seq % 1296).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;

export function uniqueMacroName(name, list) {
  const base = oneLine(name, LIMITS.name) || 'Makro';
  const taken = new Set((list || []).map((m) => m.name.toLocaleUpperCase('tr')));
  if (!taken.has(base.toLocaleUpperCase('tr'))) return base;
  for (let k = 2; ; k++) { const n = `${base.replace(/ \(\d+\)$/, '')} (${k})`; if (!taken.has(n.toLocaleUpperCase('tr'))) return n; }
}

const EV_KINDS = new Set(['cmd', 'sel', 'pt', 'val', 'enter', 'esc', 'base', 'pause', 'cmt', 'msg']);
const finite3 = (a) => Array.isArray(a) && a.length >= 2 && a.length <= 3 && a.every((x) => Number.isFinite(x));
function sanitizeEvent(e) {
  if (!e || typeof e !== 'object' || !EV_KINDS.has(e.k)) return null;
  switch (e.k) {
    case 'cmd': return typeof e.raw === 'string' && e.raw.trim() && !/\s/.test(e.raw) ? { k: 'cmd', raw: e.raw.slice(0, 200) } : null;
    case 'pt': return finite3(e.p) ? { k: 'pt', p: [e.p[0], e.p[1], e.p[2] || 0] } : finite3(e.d) ? { k: 'pt', d: [e.d[0], e.d[1], e.d[2] || 0] } : null;
    case 'val': return typeof e.s === 'string' ? { k: 'val', s: e.s.slice(0, 2000) } : null;
    case 'cmt': case 'msg': return { k: e.k, s: String(e.s ?? '').slice(0, 1000) };
    case 'sel': {
      const c = e.crit;
      if (!c || typeof c !== 'object') return null;
      if (c.mode === 'all' || c.mode === 'pause') return { k: 'sel', crit: { mode: c.mode } };
      if (c.mode === 'last') return { k: 'sel', crit: { mode: 'last', n: Math.max(1, Math.min(1e6, c.n | 0)) } };
      if (c.mode === 'filter') {
        const arr = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string' && x && !x.includes(',')).slice(0, 500) : undefined);
        const f = { mode: 'filter', types: arr(c.types), layers: arr(c.layers) };
        if (!f.types?.length) delete f.types;
        if (!f.layers?.length) delete f.layers;
        return f.types || f.layers ? { k: 'sel', crit: f } : null;
      }
      if (c.mode === 'cross' && Array.isArray(c.areas)) {
        const pt = (p) => { const s = p && sanitizeEvent({ ...p, k: 'pt' }); if (!s) return null; delete s.k; return s; };
        const areas = c.areas.slice(0, 500).map((a) => ({ poly: !!a?.poly, pts: (Array.isArray(a?.pts) ? a.pts : []).slice(0, 5000).map(pt).filter(Boolean) })).filter((a) => (a.poly ? a.pts.length > 1 : a.pts.length === 2));
        const sub = (x) => (x && x.mode !== 'cross' ? sanitizeEvent({ k: 'sel', crit: x })?.crit ?? null : null);
        return areas.length ? { k: 'sel', crit: { mode: 'cross', areas, rest: sub(c.rest), remove: sub(c.remove) } } : null;
      }
      if (c.mode === 'uids' && Array.isArray(c.uids)) { const uids = c.uids.filter((u) => typeof u === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(u)).slice(0, LIMITS.uids); return uids.length ? { k: 'sel', crit: { mode: 'uids', uids } } : null; }
      return null;
    }
    default: return { k: e.k };
  }
}

/** Makro kaydını doğrular / temizler; geçersizse null */
export function sanitizeMacro(m) {
  if (!m || typeof m !== 'object') return null;
  const name = oneLine(m.name, LIMITS.name);
  if (!name) return null;
  const events = Array.isArray(m.events) ? m.events.slice(0, LIMITS.events).map(sanitizeEvent).filter(Boolean) : null;
  let script = typeof m.script === 'string' ? m.script.replace(/\r\n?/g, '\n').slice(0, LIMITS.script) : '';
  if (!script && events?.length) script = toScript(events, { name, desc: m.desc });
  if (!script.trim()) return null;
  return {
    id: typeof m.id === 'string' && ID_RE.test(m.id) ? m.id : newMacroId(),
    name, desc: oneLine(m.desc, LIMITS.desc),
    created: Number.isFinite(m.created) ? m.created : Date.now(), updated: Number.isFinite(m.updated) ? m.updated : Date.now(),
    edited: !!m.edited, events: m.edited ? null : events, script, inDrawing: !!m.inDrawing,
  };
}

/** Kayıttan makro: {id, name, desc, events, script} */
export function macroFromEvents(events, { name, desc = '', list = [], now = Date.now() } = {}) {
  const nm = uniqueMacroName(name || 'Makro', list);
  return sanitizeMacro({ id: newMacroId(), name: nm, desc, created: now, updated: now, events, script: toScript(events, { name: nm, desc, date: new Date(now).toLocaleString('tr-TR') }) });
}

/** Depo: storage {getItem, setItem} → makro listesi (bozuk kayıtlar atlanır) */
export function loadMacros(storage) {
  try {
    const o = JSON.parse(storage?.getItem(STORAGE_KEY) || 'null');
    if (!o || o.format !== ACTREC_FORMAT || !Array.isArray(o.macros)) return [];
    return dedupe(o.macros.slice(0, LIMITS.macros).map(sanitizeMacro).filter(Boolean));
  } catch { return []; }
}
export function saveMacros(storage, list) {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(exportMacros(list))); return { ok: true }; } catch (err) { return { ok: false, error: /quota/i.test(String(err?.name) + String(err?.message)) ? t('tarayıcı depolama alanı doldu') : String(err?.message || err) }; }
}
export const exportMacros = (list) => ({ format: ACTREC_FORMAT, version: ACTREC_VERSION, macros: (list || []).slice(0, LIMITS.macros) });
function dedupe(list) {
  const ids = new Set(), names = [];
  const out = [];
  for (const m of list) {
    if (ids.has(m.id)) m.id = newMacroId();
    ids.add(m.id);
    m.name = uniqueMacroName(m.name, names);
    names.push(m);
    out.push(m);
  }
  return out;
}
/** İçe aktarılan makroları listeye ekler (aynı ad → "(2)") — dönüş: {list, added} */
export function mergeMacros(list, incoming) {
  const out = list.slice();
  let added = 0;
  for (const m0 of incoming || []) {
    const m = sanitizeMacro(m0);
    if (!m || out.length >= LIMITS.macros) continue;
    if (out.some((x) => x.id === m.id)) m.id = newMacroId();
    m.name = uniqueMacroName(m.name, out);
    out.push(m); added++;
  }
  return { list: out, added };
}
/** Ada göre (büyük/küçük harf duyarsız) makro */
export const findMacro = (list, name) => {
  const q = String(name ?? '').trim().toLocaleUpperCase('tr');
  return (list || []).find((m) => m.id === name) || (list || []).find((m) => m.name.toLocaleUpperCase('tr') === q) || null;
};
