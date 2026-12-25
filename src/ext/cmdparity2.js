// Komut denetimi, 2. bölüm: FLATTEN, GEOMCONSTRAINT, DIMCONSTRAINT ve LISP rutinlerinin okuduğu sistem değişkenleri
// (LIMMIN, LIMMAX, WORLDUCS, UCSORG, UCSXDIR, UCSYDIR, PLATFORM, LOCALE). Belge: docs/features/komut-denetimi.md
import { registerCommand, registerAction, registerTool, registerMenuItem, getHost } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { t, tn, getLang } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { askObjects, msg } from '../commands/util.js';
import { platform } from '../platform.js';

// ---------------------------------------------------------------- FLATTEN
const SKIP_KEY = /^_|scale|direction|normal|extrusion|pattern|xdata|matrix/i;
const FLAT = new Set(['LINE', 'CIRCLE', 'ARC', 'ELLIPSE', 'SPLINE', 'LWPOLYLINE', 'POLYLINE2D', 'POLYLINE3D', 'POINT', 'TEXT', 'MTEXT', 'INSERT', 'HATCH', 'SOLID', 'ATTDEF', 'DIMENSION', 'LEADER', 'RAY', 'XLINE']);
const tilted = (n) => !!n && (Math.abs(n.x || 0) > 1e-6 || Math.abs(n.y || 0) > 1e-6);
/** Nesnenin Z = 0 düzlemine indirilmiş kopyası; null: zaten düz · undefined: desteklenmiyor (3B tür ya da eğik normal) */
export function flattenEntity(e) {
  if (!FLAT.has(e.type) || tilted(e.extrusionDirection)) return undefined;
  const out = structuredClone(e); let n = 0;
  if (e.type === 'RAY' || e.type === 'XLINE') { // sonsuz doğrunun yönü de düzleme iner; düşey doğrunun izdüşümü noktadır
    const d = out.unitDirection || out.direction, L = d ? Math.hypot(d.x, d.y) : 0;
    if (d?.z) { if (!(L > 1e-9)) return undefined; d.x /= L; d.y /= L; d.z = 0; n++; }
  }
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) { o.forEach(walk); return; }
    if (typeof o.x === 'number' && typeof o.y === 'number' && typeof o.z === 'number' && o.z !== 0) { o.z = 0; n++; }
    for (const [k, v] of Object.entries(o)) if (v && typeof v === 'object' && !SKIP_KEY.test(k)) walk(v);
  };
  walk(out);
  for (const o of [out, ...(out.attribs || []).flatMap((a) => [a, a?.text])]) if (o && typeof o === 'object') for (const k of ['elevation', 'thickness']) if (typeof o[k] === 'number' && o[k] !== 0) { o[k] = 0; n++; }
  return n ? out : null;
}
function flatten(ed, ids) {
  const ch = []; let skip = 0;
  for (const id of ids) { const e = ed.doc.items.get(id)?.e; if (!e) continue; const f = flattenEntity(e); if (f === undefined) skip++; else if (f) ch.push({ id, before: structuredClone(e), after: f }); }
  if (ch.length) ed.doc.commit(t('Düzleştir (Z = 0)'), ch);
  ed.finishTool(ch.length ? tn('{n} nesne Z = 0 düzlemine indirildi', ch.length) : skip ? '' : t('Düzleştirilecek nesne yok; seçilenler zaten Z = 0'));
  if (skip) msg(ed, tn('{n} nesne atlandı (3B katı / ağ ya da eğik düzlemde)', skip), true);
}
registerTool('flatten', (ed) => { const pre = [...ed.sel]; return promptTool(ed, { start(tl) { if (!pre.length) askObjects(ed, tl, { title: 'FLATTEN', onDone: (ids) => (ids.length ? flatten(ed, ids) : ed.finishTool()) }); }, autoRun: pre.length ? () => flatten(ed, pre) : null }); });
registerCommand(['FLATTEN', 'DUZLESTIR'], 'flatten');
registerMenuItem({ label: t('Düzleştir (Z = 0)'), kbd: 'FLATTEN', run: () => getHost().editor.run('flatten') });

// ---------------------------------------------------------------- GEOMCONSTRAINT / DIMCONSTRAINT: tek komuttan kısıt seçimi
const GC = [['Horizontal', 'Yatay', 'GCHORIZONTAL'], ['Vertical', 'Düşey', 'GCVERTICAL'], ['Perpendicular', 'diK', 'GCPERPENDICULAR'], ['PArallel', 'PAralel', 'GCPARALLEL'], ['Tangent', 'Teğet', 'GCTANGENT'], ['COincident', 'ÇAkışık', 'GCCOINCIDENT'], ['CONcentric', 'eşMerkezli', 'GCCONCENTRIC'], ['Equal', 'Eşit', 'GCEQUAL'], ['Fix', 'Sabit', 'GCFIX']];
const DC = [['Linear', 'doğrUsal', 'DCLINEAR'], ['Horizontal', 'Yatay', 'DCHORIZONTAL'], ['Vertical', 'Düşey', 'DCVERTICAL'], ['Aligned', 'hiZalı', 'DCALIGNED'], ['Radius', 'yarıÇap', 'DCRADIUS']];
const kws = (l) => l.map(([key, tr, id]) => ({ key, tr, id: id.toLowerCase() }));
export const CP2_SETS = [kws(GC), kws(DC)];
for (const [name, set, title] of [['geomconstraint', CP2_SETS[0], 'GEOMCONSTRAINT'], ['dimconstraint', CP2_SETS[1], 'DIMCONSTRAINT']]) {
  registerTool(name, (ed) => promptTool(ed, { start(tl) { prompt(ed, tl, t('Kısıtlama türünü girin'), { title, inputKind: 'keyword', keywords: set, onEnter: () => ed.finishTool(), onKeyword: (id) => { ed.finishTool(); ed.run(id.toUpperCase()); } }); } }));
  registerCommand([title], name);
}

// ---------------------------------------------------------------- sistem değişkenleri
const ro = (n, type, desc, get) => SYSVARS.define(n, { type, scope: 'session', readOnly: true, desc, get });
const lim = (n, i) => {
  const pair = (h) => ['LIMMIN', 'LIMMAX'].map((k, q) => (h?.[k] ? [h[k].x, h[k].y] : q ? [420, 297] : [0, 0]));
  SYSVARS.define(n, {
    type: 'point', scope: 'session', desc: i ? t('Çizim sınırlarının sağ üst köşesi (LIMITS)') : t('Çizim sınırlarının sol alt köşesi (LIMITS)'),
    get: (c) => { const d = c?.editor?.doc; return d ? pair(d.header)[i] : undefined; },
    set: (v, c) => { const d = c?.editor?.doc; if (!d) return; const p = pair(d.header); p[i] = [v[0], v[1]]; d.header ||= {}; ['LIMMIN', 'LIMMAX'].forEach((k, q) => { d.header[k] = { x: p[q][0], y: p[q][1] }; }); (d._model || d).dirty = true; },
  });
};
lim('LIMMIN', 0); lim('LIMMAX', 1);
ro('WORLDUCS', 'int', t('UCS dünya sistemiyle aynı mı (1 evet)'), (c) => { const u = c?.editor?.ucs; return c?.editor ? (!u || (!u.a && !u.o?.[0] && !u.o?.[1]) ? 1 : 0) : undefined; });
ro('UCSORG', 'point', t('Geçerli UCS orijini (dünya koordinatı)'), (c) => (c?.editor ? [...(c.editor.ucs?.o || [0, 0]), 0].slice(0, 3) : undefined));
ro('UCSXDIR', 'point', t('Geçerli UCS X ekseni'), (c) => { const a = c?.editor?.ucs?.a || 0; return c?.editor ? [Math.cos(a), Math.sin(a), 0] : undefined; });
ro('UCSYDIR', 'point', t('Geçerli UCS Y ekseni'), (c) => { const a = c?.editor?.ucs?.a || 0; return c?.editor ? [-Math.sin(a), Math.cos(a), 0] : undefined; });
ro('PLATFORM', 'string', t('İşletim sistemi'), () => ({ win: 'Microsoft Windows', mac: 'macOS', linux: 'Linux' }[platform()] || platform() || 'VoltCAD'));
ro('LOCALE', 'string', t('Arayüz dili (AutoCAD üç harfli kodu)'), () => ({ tr: 'TRK', en: 'ENU', de: 'DEU', fr: 'FRA', es: 'ESN', it: 'ITA', ru: 'RUS' }[getLang()] || getLang().toUpperCase()));
