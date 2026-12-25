// Yardım penceresinin kısayol ve kısaltma tabloları: elle yazılmaz, çalışan kayıtlardan üretilir (saf mantık, DOM yok).
import { t } from '../i18n.js';
import { keyRows } from '../options/cui.js';
import { effectiveAliases } from '../cmdline/pgp.js';
import { MENUS, SHORT_LABELS, HELP } from '../ui/menu/spec.js';
import { cmdOf } from '../ui/menu/model.js';
import { tokenize } from '../agent/tools/help.js';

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

/**
 * Yardım aramasında komutlar: ad ya da kısaltma (LINE, L), yoksa sorgunun bütün köklerini taşıyan menü adı ve açıklama
 * ("geri al", "cizgi ciz"). Sıra: ad, menü adının tamamı, menü adında geçen, açıklamada geçen → [{cmd, aliases, text, desc}]
 */
export function findCommands(q, known, limit = 5) {
  const L = commandLabels(), al = Object.entries(effectiveAliases());
  const row = (cmd) => ({ cmd, aliases: al.filter(([, c]) => c === cmd).map(([a]) => a), text: L.has(cmd) ? t(L.get(cmd)).replace(/…$/, '') : '', desc: HELP[cmd] ? t(HELP[cmd]) : '' });
  const up = String(q ?? '').trim().toUpperCase(), full = effectiveAliases()[up] || up;
  if (known(full) && (L.has(full) || HELP[full])) return [row(full)];
  const w = [...new Set(tokenize(q))];
  if (!w.length) return [];
  const has = (set, k) => set.has(k) || (k.length >= 3 && [...set].some((x) => x.startsWith(k) && !w.includes(x))); // "çiz" → "çizer"
  const out = [];
  for (const cmd of new Set([...L.keys(), ...Object.keys(HELP)])) {
    if (!known(cmd)) continue;
    const r = row(cmd), name = new Set(tokenize(r.text)), all = new Set([...name, ...tokenize(r.desc)]);
    if (!w.every((k) => has(all, k))) continue;
    const inName = w.filter((k) => has(name, k)).length;
    out.push({ r, s: (inName === w.length ? 2 : inName ? 1 : 0) + (inName && [...name].every((x) => w.includes(x)) ? 1 : 0) + (r.desc ? 0.5 : 0) }); // eşitlikte açıklamalı (temel) komut önde: COPY, sonra COPYCLIP
  }
  return out.sort((a, b) => b.s - a.s).slice(0, limit).map((x) => x.r);
}

const fold = (s) => String(s ?? '').toLocaleLowerCase('tr').replace(/ı/g, 'i').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Süzgeç: aksansız ve büyük/küçük harf duyarsız; bütün sözcükler geçmeli */
export function filterRows(rows, q) {
  const w = fold(q).split(/\s+/).filter(Boolean);
  return w.length ? rows.filter((r) => { const s = fold(Object.values(r).join(' ')); return w.every((x) => s.includes(x)); }) : rows;
}
