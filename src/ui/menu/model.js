// Ü5.4 — Menü / şerit çözümleyicisi (saf; DOM yok): tanımları (spec.js) kayıtlı komutlarla birleştirir.
import { menuText as t } from './ctx.js';
import { MENUS, RIBBON, CONTEXT, SHORT_LABELS, HELP, SHORTCUTS, COMMAND_MODULES } from './spec.js';
import { shownCommand } from '../../cmdnames.js';
import { PALETTES, buildCatalog, groupCatalog } from '../dock/palettes.js';

/** Komut adı: şerit öğesindeki '!' (büyük düğme) işareti atılır */
export const cmdOf = (it) => (Array.isArray(it) ? it[0] : typeof it === 'string' ? it.replace(/^!/, '') : null);

/** Menü etiketinden komut adını ayıklar: "Tel listesi — TELLISTESI" → "Tel listesi"; "Alan (FIELD)…" → "Alan…" */
export function cleanLabel(label) {
  let s = String(label || '').trim();
  // Sonda tek ad ("… — KATALOG") ya da çift ad ("… — CATALOG / KATALOG"); "STL / 3MF" gibi dosya biçimleri kalır
  s = s.replace(/(?:\s+|(?<=）))[—–-]\s+[A-ZÇĞİÖŞÜ0-9]{2,}(?:\s*[/／]\s*[A-ZÇĞİÖŞÜ0-9]{2,})*(…?)$/u, (m, dots) => (/^\s*[—–-]\s+(STL|3MF|PDF|CSV|XLSX|DXF|DWG|IES)\s*[/／]/.test(m) ? m : dots)).replace(/（[A-Z0-9-]{3,}）(…?)$/u, (m, dots) => (/^（(IEC|PDF|CSV|DXF|DWG|XLSX|JSON|DALI)/.test(m) ? m : dots)); // Çince / Japonca: （ ）
  s = s.replace(/\s*\((?:[A-Z0-9-]{2,}(?:\s*\/\s*)?)+\)(…?)$/u, (m, dots) => (/^\s*\((IEC|PDF|CSV|DXF|DWG|UID|TCC|GES|SD|JSON|ZIP|XLSX|IDS|UGR|SLD)/.test(m) ? m : dots));
  return s;
}
/** Etiketin içindeki komut adı: "… — MESAJLAR", "… (PAGESETUP)…" → ad ya da null */
export function labelCommand(label) {
  const s = String(label || '').trim();
  return (/[\s）][—–-]\s([A-Z0-9]{3,})…?$/.exec(s) || /[(（]([A-Z0-9-]{3,})[)）]…?$/.exec(s))?.[1] || null;
}
/** Kayıtlı menü öğesinin komutu: kbd bilinen bir komutsa o, değilse etiketteki ad */
export function itemCommand(it, { resolve, known }) {
  for (const c of [it?.cmd, it?.kbd, labelCommand(it?.label)]) if (c && known(resolve(c))) return c;
  return null;
}

/**
 * @param {{menu: Array, exports?: Array, resolve: (c) => string, known: (n) => boolean, web?: boolean}} o
 *   resolve: komut adı → iç ad; known: iç ad çalıştırılabilir mi
 */
export function createModel(o) {
  const extra = new Set(['APPLOAD', 'SCRIPT', 'RSCRIPT', 'RESUME']); // app.lispCommand (src/main.js) işler
  const key = (c) => String(o.resolve(c));
  const exists = (c) => extra.has(c) || o.known(key(c));
  // iç ad → kayıtlı uzun etiket (ilk kayıt)
  const longs = new Map();
  for (const it of [...(o.menu || []), ...(o.exports || [])]) { const c = itemCommand(it, o); if (c && !longs.has(key(c))) longs.set(key(c), it.label); }
  // menüde verilen etiketler: iç ad → etiket
  const named = new Map(), placed = new Set();
  const visit = (it, fn, path) => {
    if (it === '-') return;
    const c = cmdOf(it);
    if (c) fn(c, it, path); else for (const x of it.items || []) visit(x, fn, [...path, it.label]);
  };
  const each = (fn) => { for (const m of MENUS) for (const it of m.items) visit(it, fn, [m.label]); };
  const paths = new Map();
  each((c, it, path) => { placed.add(key(c)); if (Array.isArray(it) && !named.has(key(c))) named.set(key(c), it[1]); if (!paths.has(key(c))) paths.set(key(c), path); });
  const shorts = new Map(Object.entries(SHORT_LABELS).map(([c, l]) => [key(c), l]));
  const helps = new Map(Object.entries(HELP).map(([c, l]) => [key(c), l]));
  const keys = new Map(Object.entries(SHORTCUTS).map(([c, l]) => [key(c), l.replace('{d}', o.web ? 'Alt' : 'Ctrl')]));

  const label = (c) => (named.has(key(c)) ? t(named.get(key(c))) : cleanLabel(longs.get(key(c)) || c));
  const short = (c) => (shorts.has(key(c)) ? t(shorts.get(key(c))) : label(c).replace(/…$/, ''));
  const shortcut = (c) => keys.get(key(c)) || '';
  /** Zengin ipucu: { name, cmd, help, key } */
  const tip = (c) => {
    const name = short(c), long = cleanLabel(longs.get(key(c)) || '').replace(/…$/, '');
    const h = helps.has(key(c)) ? t(helps.get(key(c))) : [long, label(c).replace(/…$/, '')].find((x) => x && x !== name && x !== c) || '';
    return { name, cmd: shownCommand(c), help: h, key: shortcut(c) };
  };
  const pathOf = (c) => (paths.get(key(c)) || []).map((x) => t(x)).join(' → ');
  /** Menüde yeri olmayan kayıtlı öğeler (sonradan eklenen eklentiler): Araçlar → Diğer */
  const rest = (list = o.menu) => (list || []).filter((it) => { const c = itemCommand(it, o); return !c || !placed.has(key(c)); });

  /**
   * showMenu öğeleri. run(cmd): komut motoru; dynamic: { ad: () => öğeler }. checked(cmd) → bool | undefined
   */
  function menuItems(items, { run, dynamic = {}, checked = () => undefined, disabled = () => false }) {
    const out = [];
    for (const it of items) {
      if (it === '-') { if (out.length && out.at(-1) !== '-') out.push('-'); continue; }
      const c = cmdOf(it);
      if (c) {
        if (!exists(c)) continue; // dışlanmış eklenti (ör. ayrı derleme): öğe görünmez
        const k = shortcut(c), ck = checked(c);
        out.push({ id: 'm:' + c, label: Array.isArray(it) ? t(it[1]) : label(c), kbd: k ? `${shownCommand(c)}  ${k}` : shownCommand(c), run: () => run(c), ...(ck === undefined ? {} : { checked: ck }), ...(disabled(c) ? { disabled: true } : {}) });
        continue;
      }
      const sub = it.dynamic ? dynamic[it.dynamic]?.() || [] : menuItems(it.items, { run, dynamic, checked, disabled });
      if (sub.length) out.push({ label: t(it.label), items: sub });
    }
    while (out.at(-1) === '-') out.pop();
    return out;
  }
  const menus = () => MENUS.map((m) => ({ id: m.id, label: t(m.label), spec: m.items }));

  // -------------------------------------------------------------- şerit
  const tabOf = (x) => ({
    id: x.id, label: t(x.label), ctx: !!(x.types || x.when), fields: (x.fields || []).map(([id, l, f]) => ({ id, label: t(l), keys: f })),
    panels: x.panels.map((p) => ({ id: p.id, label: t(p.label), items: p.items.filter((i) => exists(cmdOf(i))).map((i) => ({ cmd: cmdOf(i), big: i[0] === '!', label: short(cmdOf(i)) })) })).filter((p) => p.items.length),
  });
  const ribbon = () => RIBBON.map(tabOf);
  const contextTab = (id) => { const x = CONTEXT.find((c) => c.id === id); return x ? tabOf(x) : null; };

  /** Modüller penceresi için komut modülleri: { groups: [{id,label}], items: [{id,label,short,group,cmd,words}] } */
  function modules() {
    const groups = [], items = [], seen = new Set();
    for (const g of COMMAND_MODULES) {
      const id = 'm-' + g.id;
      for (const c of g.items) {
        if (!exists(c) || seen.has(key(c))) continue;
        seen.add(key(c));
        items.push({ id: 'cmd:' + c, label: label(c).replace(/…$/, ''), short: short(c), group: id, cmd: c, words: `${short(c)} ${t(g.label)} ${helps.has(key(c)) ? t(helps.get(key(c))) : ''}` });
      }
      groups.push({ id, label: t(g.label) });
    }
    return { groups, items };
  }
  /** İç ad (araç çubuğu data-cmd) → menüdeki komut adı */
  const pub = new Map();
  each((c) => { if (!pub.has(key(c))) pub.set(key(c), c); });
  const publicName = (name) => pub.get(String(name)) || pub.get(key(name || '')) || null;
  return { publicName, label, short, shortcut, tip, pathOf, rest, menuItems, menus, ribbon, contextTab, modules, exists, placed, each };
}

// ---------------------------------------------------------------- bağlamsal sekme seçimi
/**
 * Seçime uyan bağlamsal sekmeler (öncelik sırasıyla; INSERT için dizi / dış referans / tablo, sıradan bloktan önce gelir).
 * @param {{ents: Array, tests?: Object<string, (e) => boolean>, states?: Object<string, boolean>}} o
 */
export function contextFor({ ents = [], tests = {}, states = {} } = {}) {
  const out = CONTEXT.filter((c) => c.when && states[c.when]).map((c) => c.id);
  if (ents.length) {
    const hit = CONTEXT.find((c) => c.types && ents.every((e) => c.types.includes(e?.type) && (!c.test || !!tests[c.test]?.(e))));
    if (hit) out.unshift(hit.id);
  }
  return out;
}
/** Kendiliğinden öne gelen sekmeler; ötekiler yalnız sekme olarak eklenir (çizim akışı bölünmesin) */
export const AUTO_ACTIVATE = Object.freeze(['ctx-hatch', 'ctx-array', 'ctx-xref', 'ctx-table', 'ctx-image', 'ctx-bedit']);

// ---------------------------------------------------------------- paletler
/** Palet komutu: 'x-loadflow' → 'PALET_LOADFLOW' (iç ad 'palet:x-loadflow') */
export const paletteCommand = (id) => 'PALET_' + id.replace(/^x-/, '').toUpperCase();
export const PALETTE_IDS = Object.freeze([...Object.keys(PALETTES).filter((k) => k !== 'cmd'), 'x-modules']);
/** Paletler alt menüsü: gruplu, her palet kendi komutuyla. tabs: [{id, label}] kayıtlı sekmeler */
export function paletteMenu(tabs, { run, isOpen = null }) {
  const cat = buildCatalog(tabs.filter((x) => x.id !== 'x-modules'));
  return groupCatalog([...cat.values()].filter((p) => p.group)).map((g) => ({
    label: g.label, items: g.items.map((p) => { const c = p.id === 'cmd' ? 'COMMANDLINE' : paletteCommand(p.id); return { id: 'm:' + c, label: p.label, kbd: shownCommand(p.cmd || ''), run: () => run(c), ...(isOpen ? { checked: !!isOpen(p.id) } : {}) }; }),
  }));
}

// ---------------------------------------------------------------- şerit durumu (localStorage 'voltcad.menus')
export const RIB_STATES = Object.freeze(['full', 'panels', 'tabs', 'closed']);
/** Kalıcı şerit tercihleri. Geçici açılma, bağlamsal sekme ve araç çubuğu çalışma alanına girmez. */
export function ribbonPrefs(raw, opts) {
  const { rib, last, tab, hiddenTabs, hiddenPanels } = normalizeState(raw, opts);
  const ids = RIBBON.map((x) => x.id);
  const panels = new Set(RIBBON.flatMap((x) => x.panels.map((p) => x.id + '/' + p.id)));
  const hidden = hiddenTabs.filter((id) => ids.includes(id));
  const visible = ids.filter((id) => !hidden.includes(id));
  if (!visible.length) return ribbonPrefs({ rib, last, tab, hiddenPanels });
  return { rib, last, tab: visible.includes(tab) ? tab : visible[0], hiddenTabs: hidden, hiddenPanels: hiddenPanels.filter((id) => panels.has(id)) };
}
export function normalizeState(raw, { height = 900 } = {}) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const strs = (a) => (Array.isArray(a) ? [...new Set(a.filter((x) => typeof x === 'string' && x.length < 80))].slice(0, 200) : []);
  const rib = RIB_STATES.includes(r.rib) ? r.rib : height < 760 ? 'tabs' : 'full';
  return { v: 1, rib, last: RIB_STATES.includes(r.last) && r.last !== 'closed' ? r.last : rib === 'closed' ? 'full' : rib, tab: typeof r.tab === 'string' ? r.tab : 'home', hiddenTabs: strs(r.hiddenTabs), hiddenPanels: strs(r.hiddenPanels), toolbar: r.toolbar !== false };
}
/** Küçült düğmesi / sekmeye çift tık (AutoCAD): tam → panel düğmeleri → yalnız sekmeler → tam */
export const nextState = (s) => ({ full: 'panels', panels: 'tabs', tabs: 'full', closed: 'full' })[s] || 'full';
