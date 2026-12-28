// R6 — LIST / DBLIST metni: her nesne türünün bütün özellikleri (özellik kaydından) ve köşe listesi. DOM yok.
// Ayrıntı: docs/features/ozellikler.md
import { t, tn, fmtNum } from '../i18n.js';
import { entityInfo } from '../modify2.js';
import { CATEGORIES, defsFor, ctxOf, typeLabel } from './registry.js';
import { colorText } from './common.js';
import { unitText } from './ui.js';
import { showUnitsOf, isDecimal, isPlainAngle, isFeet, areaText } from '../units.js';

/** Bir seferde listelenecek en çok nesne ve köşe (metin penceresi donmasın); aşan sayı metinde yazılır */
export const LIST_MAX = 2000, VERTEX_MAX = 2000;
const HIDE = new Set(['vertex', 'plotstyle', 'material', 'contents']);
/** Varsayılan değerindeyse yazılmayan genel alanlar */
const PLAIN = { ltype: 'BYLAYER', ltscale: 1, lweight: 29, transp: 'BYLAYER', thickness: 0 };

function valueText(def, v, c, unit, doc) {
  if (def.kind === 'bool') return v ? t('Evet') : t('Hayır');
  if (def.kind === 'color') return colorText(v);
  if (def.kind === 'enum' || def.kind === 'lw') return String((def.opts?.(c, null) || []).find(([k]) => k === v)?.[1] ?? v);
  if (typeof v !== 'number') return String(v ?? '');
  if (doc) { // UNITS: fit-inç, kesirli, derece-dakika … çizimin yazımıyla
    const u = showUnitsOf(doc);
    if (def.unit === 'A' && isFeet(u)) return areaText(doc, v);
    if ((def.unit === 'L' && !isDecimal(u)) || (def.unit === 'deg' && !isPlainAngle(u))) return unitText(def, v, doc);
  }
  const s = Math.abs(v) < 1e-3 && v !== 0 ? String(+v.toPrecision(4)) : fmtNum(+v.toFixed(4), 12);
  return def.unit === 'deg' ? s + '°' : def.unit === 'A' && unit ? `${s} ${unit}²` : def.unit === 'V' && unit ? `${s} ${unit}³` : def.unit === 'L' && unit ? `${s} ${unit}` : s;
}

/** Nesnenin LIST satırları. o: {ctx (editorCtx), space: 'Model' | pafta adı, unit: birim adı, doc: birim ayarları (UNITS) okunan çizim, f: uzunluk biçimi, info: entityInfo'nun öteki biçimleri} */
export function listLines(e, o = {}) {
  const c = ctxOf(o.ctx), unit = o.unit || '', f = o.f || ((v) => fmtNum(+(+v).toFixed(3), 12));
  const [head, ...info] = entityInfo(e, f, o.info);
  const out = [`${typeLabel(e.type)} — ${head}`, `  ${[o.space ? t('alan: {s}', { s: o.space }) : '', e.handle ? t('tanıtıcı: {h}', { h: String(e.handle).toUpperCase() }) : ''].filter(Boolean).join('   ')}`.trimEnd(), ...info.map((x) => '  ' + x)];
  const rows = new Map(CATEGORIES.map(([k]) => [k, []]));
  for (const d of defsFor(e.type, e, c)) {
    if (HIDE.has(d.key) || d.kind === 'nav' || (d.single && /^(vertex|point|startWidth|endWidth)/.test(d.key))) continue;
    let v;
    try { v = d.get(e, c); } catch { continue; }
    if (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v)) || PLAIN[d.key] === v) continue;
    if (/^n[XYZ]$/.test(d.key) && !(e.extrusionDirection && (e.extrusionDirection.x || e.extrusionDirection.y || e.extrusionDirection.z !== 1))) continue; // dünya normali yazılmaz
    rows.get(d.cat)?.push(`${d.label}: ${valueText(d, v, c, unit, o.doc)}`);
  }
  for (const [k, title] of CATEGORIES) {
    const r = rows.get(k);
    if (!r.length) continue;
    out.push(`  ${title}`);
    for (const x of r) out.push('    ' + x.replace(/\r?\n/g, ' '));
  }
  const vs = (e.vertices || []).filter((v) => !(v.flag & 16));
  if (/POLYLINE/.test(e.type) && vs.length) {
    out.push(`  ${tn('{n} köşe', vs.length)}`);
    vs.slice(0, VERTEX_MAX).forEach((v, i) => { const u = c.toU([v.x, v.y]); out.push(`    ${i + 1}: ${f(u[0])}; ${f(u[1])}${v.z ? '; ' + f(v.z) : ''}${v.bulge ? '   ' + t('yay (bulge {b})', { b: +v.bulge.toFixed(6) }) : ''}`); });
    if (vs.length > VERTEX_MAX) out.push(`    … ${tn('{n} köşe daha', vs.length - VERTEX_MAX)}`);
  }
  return out;
}
/** Birden çok nesnenin LIST metni */
export function listText(ents, o = {}) {
  const L = [];
  for (const e of ents.slice(0, LIST_MAX)) L.push(...listLines(e, o), '');
  if (ents.length > LIST_MAX) L.push(tn('{n} nesne daha listelenmedi.', ents.length - LIST_MAX));
  return L.join('\n');
}
