// Ü5.5 — CUI özelleştirmesinin saf modeli: klavye geçersiz kılmaları, çift tık, fare düğmeleri, sağ tık menüleri, araç çubuğu;
// çakışma denetimi ve güvenilmeyen dosyadan içe aktarma. DOM yok. Pencere ve çalıştırma: src/ext/cui.js
//
// Kullanıcının kendi kısayolları palet deposunda kalır (voltcad.shortcuts, src/palettes.js); burada yalnız VoltCAD'in kendi
// kısayollarının geçersiz kılınması saklanır (voltcad.cui).
//
// GÜVENLİK: içe aktarılan dosya yalnız var olan komutlara bağlanabilir. LISP / DIESEL ifadesi, kod yükleyen ve güvenlik
// ayarı değiştiren komutlar reddedilir; birden çok adımlı makrolar yalnız kullanıcı tek tek onaylarsa alınır.
import { RESERVED_SHORTCUTS, SYSTEM_SHORTCUTS, normalizeCombo, validateCombo, parseMacro, isValueWord, LIMITS } from '../palettes.js';
import { t } from '../i18n.js';

export const CUI_KEY = 'voltcad.cui';
export const CUI_FORMAT = 'voltcad-cui';
export const CUI_MAX_BYTES = 512 * 1024;
/** Komut menüsünde gizlenemeyen öğeler: komutu bitirmek ve iptal etmek her zaman mümkün kalır */
export const FIXED_MENU = { command: ['enter', 'cancel'] };
export const MENU_MODES = ['default', 'edit', 'command'];
/** Fare: orta düğme çift tık, orta düğme (MBUTTONPAN 0), 4. ve 5. düğme */
export const MOUSE_SLOTS = ['middle2', 'middle', 'b4', 'b5'];
/** Çift tık eylemi atanabilen nesne türleri ('*': diğer hepsi) */
export const DBL_TYPES = ['*', 'LINE', 'LWPOLYLINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'TEXT', 'MTEXT', 'INSERT', 'HATCH', 'DIMENSION', 'MULTILEADER', 'LEADER', 'TABLE'];
const MAX_ADD = 60;
/** Bu tuşlar yeniden atanamaz: komut akışı ve metin girişi bunlara bağlıdır */
export const FIXED_KEYS = new Set(['Esc', 'Enter', 'Space', 'Del', 'Backspace', 'Tab', 'Up', 'Down']);

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (s, n) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').slice(0, n) : '');
const line = (s, n) => str(s, n * 2).replace(/\s+/g, ' ').trim().slice(0, n);
const idOk = (s) => typeof s === 'string' && /^[\w:@.*-]{1,60}$/.test(s);
const uniq = (a) => [...new Set(a)];

export const emptyCui = () => ({ v: 1, keys: [], dbl: {}, mouse: {}, menu: {}, toolbar: { hide: [], order: [], add: [] } });

/** {act: 'default'|'none'|'props'|'macro', macro?}; geçersizse null */
function cleanAction(a, acts) {
  if (!isObj(a) || !acts.includes(a.act)) return null;
  if (a.act !== 'macro') return a.act === 'default' ? null : { act: a.act };
  const macro = str(a.macro, LIMITS.macro);
  return macro.trim() ? { act: 'macro', macro } : null;
}
const cleanAdds = (list) => (Array.isArray(list) ? list : []).slice(0, MAX_ADD).map((x) => ({ label: line(x?.label, LIMITS.label), macro: str(x?.macro, LIMITS.macro) })).filter((x) => x.macro.trim()).map((x) => ({ ...x, label: x.label || line(x.macro, 30) }));

/** Ham kayıttan geçerli özelleştirme (bozuk / bilinmeyen alanlar atılır) */
export function sanitizeCui(raw) {
  const S = emptyCui();
  if (!isObj(raw)) return S;
  for (const k of (Array.isArray(raw.keys) ? raw.keys : []).slice(0, LIMITS.shortcuts)) {
    const c = normalizeCombo(k?.combo);
    if (c && overridable(c) && !S.keys.some((x) => x.combo === c)) S.keys.push({ combo: c, macro: str(k.macro, LIMITS.macro).trim() ? str(k.macro, LIMITS.macro) : '' });
  }
  if (isObj(raw.dbl)) for (const ty of DBL_TYPES) { const a = cleanAction(raw.dbl[ty], ['none', 'props', 'macro']); if (a) S.dbl[ty] = a; }
  if (isObj(raw.mouse)) for (const m of MOUSE_SLOTS) { const a = cleanAction(raw.mouse[m], ['none', 'macro']); if (a) S.mouse[m] = a; }
  if (isObj(raw.menu)) {
    for (const m of MENU_MODES) {
      const x = raw.menu[m]; if (!isObj(x)) continue;
      const hide = uniq((Array.isArray(x.hide) ? x.hide : []).filter((k) => idOk(k) && !FIXED_MENU[m]?.includes(k))).slice(0, 100), add = cleanAdds(x.add);
      if (hide.length || add.length) S.menu[m] = { hide, add };
    }
  }
  if (isObj(raw.toolbar)) {
    const ids = (a) => uniq((Array.isArray(a) ? a : []).filter(idOk)).slice(0, 200);
    S.toolbar = { hide: ids(raw.toolbar.hide), order: ids(raw.toolbar.order), add: cleanAdds(raw.toolbar.add) };
  }
  return S;
}

// ---------------------------------------------------------------- klavye
/** VoltCAD'in kendi kısayolu ve yeniden atanabilir mi */
export const overridable = (c) => !!RESERVED_SHORTCUTS[c] && !SYSTEM_SHORTCUTS[c] && !FIXED_KEYS.has(c);

/**
 * Kısayol denetimi. user: [{combo,label,macro|itemId}], keys: geçersiz kılmalar, self: düzenlenen birleşim
 * → {ok, combo, builtin?: VoltCAD'deki adı, conflict?: 'user'|'key', reason?}
 * conflict: kullanıcı isterse üzerine yazılabilir.
 */
export function checkCombo(combo, user = [], keys = [], self = null) {
  const c = normalizeCombo(combo);
  if (!c) return { ok: false, reason: t('Geçersiz tuş birleşimi') };
  if (RESERVED_SHORTCUTS[c]) {
    const builtin = RESERVED_SHORTCUTS[c];
    if (!overridable(c)) return { ok: false, combo: c, builtin, reason: t('Bu tuş değiştirilemez: {name}', { name: builtin }) };
    const k = c !== self && keys.find((x) => x.combo === c);
    if (k) return { ok: false, combo: c, builtin, conflict: 'key', reason: t('Bu kısayol zaten atanmış: {name}', { name: k.macro || t('kapatılmış') }) };
    return { ok: true, combo: c, builtin };
  }
  const rest = user.filter((x) => normalizeCombo(x.combo) !== self), v = validateCombo(c, rest);
  if (v.ok) return { ok: true, combo: v.combo };
  return { ...v, combo: v.combo || c, ...(rest.some((x) => normalizeCombo(x.combo) === c) ? { conflict: 'user' } : {}) };
}
export const findKey = (S, combos) => S.keys.find((k) => combos.includes(k.combo)) || null;

/** Klavye tablosu: kullanıcı kısayolları + VoltCAD kısayolları (geçersiz kılınanlar işaretli) */
export function keyRows(user, S, text = (b) => b.macro || '') {
  const rows = user.map((b) => ({ combo: b.combo, label: b.label || '', target: text(b), kind: 'user', editable: true }));
  for (const [combo, name] of Object.entries(RESERVED_SHORTCUTS)) {
    const k = S.keys.find((x) => x.combo === combo);
    rows.push({ combo, label: name, target: k ? k.macro || t('kapatılmış') : t('yerleşik'), kind: k ? 'override' : 'builtin', editable: overridable(combo) });
  }
  return rows;
}

// ---------------------------------------------------------------- çift tık, fare
/** Nesne türünün çift tık eylemi (yoksa '*'; o da yoksa null: varsayılan düzenleme) */
export function dblAction(S, type) {
  const T = { POLYLINE: 'LWPOLYLINE', POLYLINE2D: 'LWPOLYLINE', MLEADER: 'MULTILEADER', ACAD_TABLE: 'TABLE', ATTDEF: 'TEXT' }[type] || type;
  return S.dbl[T] || S.dbl['*'] || null;
}

// ---------------------------------------------------------------- sağ tık menüsü
/** Menü öğelerinden gizlenenleri çıkarır, özel öğeleri ekler; baştaki / sondaki / yinelenen ayraçlar atılır */
export function customizeMenu(items, m) {
  if (!m) return items;
  const hide = new Set(m.hide);
  const out = [];
  for (const x of items) {
    if (x === '-' || x?.sep) { if (out.length && out.at(-1) !== '-' && !out.at(-1).sep) out.push(x); continue; }
    if (!hide.has(x.id)) out.push(x);
  }
  while (out.length && (out.at(-1) === '-' || out.at(-1).sep)) out.pop();
  if (m.add.length) { if (out.length) out.push('-'); m.add.forEach((a, i) => out.push({ id: 'cui:' + i, label: a.label, act: { type: 'macro', macro: a.macro, label: a.label } })); }
  return out;
}

// ---------------------------------------------------------------- araç çubuğu
/** Düğme sırası: önce order'dakiler, sonra kalanlar özgün sırayla. {id, hidden} */
export function toolbarPlan(ids, tb) {
  const known = tb.order.filter((x) => ids.includes(x)), rest = ids.filter((x) => !known.includes(x));
  // sıralanmamış düğme özgün komşusunun ardına girer: güncellemeyle gelen yeni düğme listenin sonuna düşmez
  const out = known.slice();
  for (const id of rest) { let j = ids.indexOf(id) - 1; while (j >= 0 && !out.includes(ids[j])) j--; out.splice(j < 0 ? 0 : out.indexOf(ids[j]) + 1, 0, id); }
  return (tb.order.length ? out : ids).map((id) => ({ id, hidden: tb.hide.includes(id) }));
}

// ---------------------------------------------------------------- içe / dışa aktarma
/** Kod yükleyen, betik oynatan ya da güvenlik ayarını değiştiren komutlar: içe aktarılan makroda yasak */
const BLOCKED = /^(APPLOAD|LOAD|NETLOAD|ARXLOAD|ARX|SCRIPT|SCR|RSCRIPT|SCRIPTCALL|LISP|VLIDE|VLISP|VBARUN|VBALOAD|JSLOAD|SHELL|SH|START|BROWSER|ACT\w+|MAKRO\w+|PLUGIN\w*|EKLENT\w*|SECURELOAD|GUVENLIYUKLE|TRUSTED\w+|GUVENILIR\w+|LISPTRUST|LISPGUVEN|LEGACYCODESEARCH|SV_SECURELOAD|SV_TRUSTED\w+|AGENT\w*|AJAN\w*|AI\w*|LLM\w*|ACCOUNT\w*|TEAM\w*|LICENSE\w*|PRIVACY|SHAREFILE|UNDEFINE|REDEFINE|REINIT|WSIMPORT|ASISTAN|ASİSTAN|CUI\w*|KISAYOL\w*|RULELOAD|KURALYUKLE|KURALYÜKLE|CLOUD\w*)$/i;
/** Yasak desenine uyan ama zararsız çizim komutlarının iç adları (REVCLOUD → 'cloud', AIMLEADEREDITADD → 'mleaderedit' …) */
const SAFE_IDS = new Set(['cloud', 'mleaderedit', 'mleaderremove', 'objectscale']);
const bare = (w) => String(w).replace(/^[_.'-]+/, '');

/**
 * İçe aktarılan makro güvenli mi? known(ad): var olan komut mu (yalnız yerleşik; LISP C: komutu ve takma ad sayılmaz),
 * idOf(ad): komutun iç adı (takma adla gelen yasaklı komut da yakalansın)
 * → {ok, multi, reason?}   multi: birden çok adım ya da bağımsız değişken — kullanıcı onayı gerekir
 */
export function checkMacro(macro, { known, idOf = () => '' }) {
  const no = (reason) => ({ ok: false, multi: false, reason });
  const { steps, errors, repeat } = parseMacro(macro);
  if (repeat) return no(t('yinelenen makro (*^C^C) içe aktarılamaz'));
  if (errors.length) return no(errors[0].msg);
  const real = steps.filter((s) => s.t !== 'cancel');
  if (!real.length) return no(t('komut boş'));
  let args = false;
  for (let i = 0; i < real.length; i++) {
    const s = real[i];
    if (s.t === 'diesel') return no(t('DIESEL ifadesi içe aktarılamaz'));
    if (s.t === 'lisp') return no(t('LISP ifadesi içe aktarılamaz'));
    const toks = s.t === 'word' ? [s.text] : s.tokens;
    for (const w of toks) {
      if (typeof w !== 'string') { if (w?.pause) continue; return no(t('LISP ifadesi içe aktarılamaz')); }
      if (/[()!]|\$\(/.test(w)) return no(t('LISP ifadesi içe aktarılamaz'));
      const id = String(idOf(w) || '');
      if (/^c:/i.test(bare(w)) || (!SAFE_IDS.has(id) && (BLOCKED.test(bare(w)) || BLOCKED.test(id)))) return no(t('"{w}" komutu içe aktarılamaz (kod çalıştırabilir ya da güvenlik ayarını değiştirir)', { w }));
    }
    if (s.t === 'script') args = true;
    if (s.t === 'word' && i > 0) { args = true; if (isValueWord(s.text)) continue; }
    if (!known(toks[0]) && !known(bare(toks[0]))) return no(t('bilinmeyen komut: {w}', { w: toks[0] }));
  }
  return { ok: true, multi: args || real.length > 1 };
}

export const exportCui = (S, shortcuts) => JSON.stringify({ format: CUI_FORMAT, version: 1, shortcuts: shortcuts.filter((b) => !b.itemId).map(({ combo, label, macro }) => ({ combo, label, macro })), ...sanitizeCui(S), v: undefined }, null, 2);

/**
 * Dosya metni → içe aktarma planı; hiçbir şey çalıştırılmaz ve uygulanmaz.
 * entries: [{where, label, macro, multi, put(state, shortcuts)}] · rejected: [{where, macro, reason}] · base: makrosuz ayarlar
 */
export function planImport(text, opts) {
  if (String(text).length > CUI_MAX_BYTES) throw new Error(t('Özelleştirme dosyası çok büyük'));
  let j; try { j = JSON.parse(String(text).replace(/^\ufeff/, '')); } catch { throw new Error(t('Özelleştirme dosyası okunamadı')); }
  if (!isObj(j) || j.format !== CUI_FORMAT) throw new Error(t('Bu bir VoltCAD özelleştirme (CUI) dosyası değil'));
  if (j.version !== 1) throw new Error(t('Özelleştirme dosyası daha yeni bir sürümle yazılmış'));
  const S = sanitizeCui(j), entries = [], rejected = [], base = emptyCui();
  const add = (where, macro, put) => { const c = checkMacro(macro, opts); if (c.ok) entries.push({ where, macro, multi: c.multi, put }); else rejected.push({ where, macro, reason: c.reason }); };
  const seen = [];
  for (const b of (Array.isArray(j.shortcuts) ? j.shortcuts : []).slice(0, LIMITS.shortcuts)) {
    if (!isObj(b)) continue;
    const v = validateCombo(b.combo, seen), macro = str(b.macro, LIMITS.macro), label = line(b.label, LIMITS.label);
    if (!v.ok) { rejected.push({ where: line(b.combo, 30) || '?', macro, reason: v.reason }); continue; }
    seen.push({ combo: v.combo });
    add(v.combo, macro, (_, list) => { const i = list.findIndex((x) => x.combo === v.combo), rec = { combo: v.combo, label, macro }; if (i >= 0) list[i] = rec; else if (list.length < LIMITS.shortcuts) list.push(rec); });
  }
  for (const k of S.keys) {
    const put = (d) => { d.keys = d.keys.filter((x) => x.combo !== k.combo).concat(k); };
    if (k.macro) add(k.combo, k.macro, put); else put(base);
  }
  for (const [ty, a] of Object.entries(S.dbl)) { if (a.act === 'macro') add(t('Çift tık: {type}', { type: ty }), a.macro, (d) => { d.dbl[ty] = a; }); else base.dbl[ty] = a; }
  for (const [m, a] of Object.entries(S.mouse)) { if (a.act === 'macro') add(t('Fare: {slot}', { slot: m }), a.macro, (d) => { d.mouse[m] = a; }); else base.mouse[m] = a; }
  for (const [m, x] of Object.entries(S.menu)) {
    if (x.hide.length) base.menu[m] = { hide: x.hide, add: [] };
    for (const a of x.add) add(t('Menü: {label}', { label: a.label }), a.macro, (d) => { d.menu[m] ||= { hide: [], add: [] }; pushAdd(d.menu[m].add, a); });
  }
  base.toolbar.hide = S.toolbar.hide; base.toolbar.order = S.toolbar.order;
  for (const a of S.toolbar.add) add(t('Araç çubuğu: {label}', { label: a.label }), a.macro, (d) => pushAdd(d.toolbar.add, a));
  return { entries, rejected, base };
}
const pushAdd = (list, a) => { if (list.length < MAX_ADD && !list.some((x) => x.label === a.label && x.macro === a.macro)) list.push(a); };

/** Makrosuz ayarların okunur özeti: dosyanın kapattığı tuş, fare / çift tık ve gizlediği öğeler onaydan önce görünsün */
export function baseRows(b) {
  const rows = b.keys.map((k) => ({ where: k.combo, text: t('kısayol kapatılacak: {name}', { name: RESERVED_SHORTCUTS[k.combo] }) }));
  const act = (a) => (a.act === 'props' ? t('Özellikler paletini aç') : t('Hiçbir şey yapma'));
  for (const [ty, a] of Object.entries(b.dbl)) rows.push({ where: t('Çift tık: {type}', { type: ty }), text: act(a) });
  for (const [m, a] of Object.entries(b.mouse)) rows.push({ where: t('Fare: {slot}', { slot: m }), text: act(a) });
  for (const [m, x] of Object.entries(b.menu)) rows.push({ where: t('Menü: {label}', { label: m }), text: t('gizlenecek: {list}', { list: x.hide.join(', ') }) });
  if (b.toolbar.hide.length) rows.push({ where: t('Araç çubuğu'), text: t('gizlenecek: {list}', { list: b.toolbar.hide.join(', ') }) });
  if (b.toolbar.order.length) rows.push({ where: t('Araç çubuğu'), text: t('düğme sırası değişecek') });
  return rows;
}

/** Planı uygular → {state, shortcuts} (girdiler değişmez). accept(entry): çok adımlı makro onaylandı mı */
export function applyImport(plan, state, shortcuts, { replace = false, accept = (e) => !e.multi } = {}) {
  const d = replace ? emptyCui() : structuredClone(state), list = replace ? shortcuts.filter((b) => b.itemId) : shortcuts.map((b) => ({ ...b }));
  const b = structuredClone(plan.base);
  for (const k of b.keys) d.keys = d.keys.filter((x) => x.combo !== k.combo).concat(k);
  Object.assign(d.dbl, b.dbl); Object.assign(d.mouse, b.mouse);
  for (const [m, x] of Object.entries(b.menu)) { d.menu[m] ||= { hide: [], add: [] }; d.menu[m].hide = uniq([...d.menu[m].hide, ...x.hide]); }
  if (b.toolbar.hide.length || b.toolbar.order.length || replace) { d.toolbar.hide = b.toolbar.hide; d.toolbar.order = b.toolbar.order; }
  for (const e of plan.entries) if (accept(e)) e.put(d, list);
  return { state: sanitizeCui(d), shortcuts: list };
}
