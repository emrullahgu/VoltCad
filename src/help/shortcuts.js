// Yardım penceresinin kısayol ve kısaltma tabloları: elle yazılmaz, çalışan kayıtlardan üretilir (saf mantık, DOM yok).
import { t } from '../i18n.js';
import { keyRows } from '../options/cui.js';
import { effectiveAliases } from '../cmdline/pgp.js';
import { MENUS, SHORT_LABELS } from '../ui/menu/spec.js';
import { cmdOf } from '../ui/menu/model.js';

/** Klavye: yerleşik (src/palettes.js) + değiştirilmiş (CUI) + kullanıcının eklediği kısayollar → [{combo, text}] */
export function shortcutRows(user, state, itemText) {
  const rows = keyRows(user, state, itemText).map((r) => ({
    combo: r.combo, kind: r.kind,
    text: r.kind === 'builtin' ? r.label : r.kind === 'user' ? r.label || r.target : `${r.target} (${t('özelleştirilmiş')})`,
  }));
  if (!rows.some((r) => r.combo === 'F2')) rows.push({ combo: 'F2', kind: 'builtin', text: t('Komut geçmişi penceresi') }); // ayrılmış değil: kullanıcı F2'ye kendi komutunu atayabilir
  return rows;
}

let labels = null;
/** Komut → menüdeki adı */
export function commandLabels() {
  if (labels) return labels;
  labels = new Map();
  const walk = (items) => { for (const it of items || []) { if (!it || it === '-') continue; const c = cmdOf(it); if (c && Array.isArray(it) && typeof it[1] === 'string' && !labels.has(c)) labels.set(c, it[1]); if (it.items) walk(it.items); } };
  for (const m of MENUS) walk(m.items);
  for (const [c, l] of Object.entries(SHORT_LABELS)) if (typeof l === 'string' && !labels.has(c)) labels.set(c, l);
  return labels;
}

/** Kısaltmalar: etkin tablodaki (acad.pgp + kullanıcı) ve programda karşılığı olan komutlar → [{alias, cmd, text}] */
export function aliasRows(known) {
  const L = commandLabels();
  return Object.entries(effectiveAliases()).filter(([, c]) => known(c)).map(([alias, cmd]) => ({ alias, cmd, text: L.has(cmd) ? t(L.get(cmd)).replace(/…$/, '') : '' }));
}

/** Etkin aracın komut adları ve menüdeki adı: {names, text} | null. tables: komut → iç ad tabloları */
export function commandInfo(tool, tables) {
  if (!tool) return null;
  const all = tables.flatMap((T) => Object.entries(T || {}).filter(([, v]) => (typeof v === 'string' ? v : v?.name) === tool).map(([k]) => k));
  if (!all.length) return null;
  const L = commandLabels(), main = all.find((c) => L.has(c)) || all.find((c) => c.length > 2) || all[0];
  return { names: [main, ...all.filter((c) => c !== main)], text: L.has(main) ? t(L.get(main)).replace(/…$/, '') : '' };
}

const fold = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Süzgeç: aksansız ve büyük/küçük harf duyarsız; bütün sözcükler geçmeli */
export function filterRows(rows, q) {
  const w = fold(q).split(/\s+/).filter(Boolean);
  return w.length ? rows.filter((r) => { const s = fold(Object.values(r).join(' ')); return w.every((x) => s.includes(x)); }) : rows;
}
