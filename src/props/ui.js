// Ü3.6 — Özellik alanı denetimleri (Özellikler paleti ve QSELECT ortak). Yalnız DOM üretir; değer uygulamaz.
import { ACI } from '../colors.js';
import { t, fmtNum, parseNum } from '../i18n.js';
import { parseTrans, colorText } from './common.js';
import { unitsOf, showUnitsOf, isDecimal, isPlainAngle, formatLength, formatDirection, formatAngle, parseLength, parseAngle } from '../units.js';

export const VARIES = () => t('*FARKLI*');
export const COLOR_OPTS = [[256, 'ByLayer'], [0, 'ByBlock'], [1, t('1 Kırmızı')], [2, t('2 Sarı')], [3, t('3 Yeşil')], [4, t('4 Camgöbeği')], [5, t('5 Mavi')], [6, t('6 Eflatun')], [7, t('7 Beyaz/Siyah')], [8, t('8 Gri')], [9, t('9 Açık gri')]];
const hexOf = (v) => (typeof v === 'string' ? v : v >= 1 && v <= 255 ? ACI[v] : null);

/** Sayı metni: 4 ondalık (AutoCAD LUPREC gibi); çok küçük değerde anlamlı haneler */
export function numText(v, d = 4) {
  if (!Number.isFinite(v)) return '';
  const r = Math.abs(v) < 1e-3 && v !== 0 ? +v.toPrecision(4) : +v.toFixed(d);
  return fmtNum(r, 12);
}

/** Birimli değer metni (UNITS). Ondalık birim/derece dışındaki alanlarda çizimin yazımı */
export function unitText(def, v, doc) {
  if (!Number.isFinite(v)) return '';
  const u = showUnitsOf(doc);
  if (def.unit === 'L') return isDecimal(u) ? numText(v, u.luprec) : formatLength(v, u);
  if (def.unit === 'deg') return isPlainAngle(u) ? numText(v, doc?.header?.AUPREC ?? 4) : (def.dir ? formatDirection : formatAngle)(v, u, { bare: true });
  return numText(v);
}
/** unitText yazımındaki girdi → iç değer (geçersiz: NaN) */
export function parseUnit(def, s, doc) {
  const u = unitsOf(doc);
  if (def.unit === 'L' && !isDecimal(u)) return parseLength(s, u);
  if (def.unit === 'deg' && (!isPlainAngle(u) || /[d°'"grNSEW]/i.test(s))) return parseAngle(s, u, def.dir ? 'dir' : 'size');
  return parseNum(s);
}

/** Renk seçici: 255 ACI rengi + gerçek renk → 0–256 | '#rrggbb' | null. special: ByLayer/ByBlock düğmeleri (katman renginde yok) */
export function pickColor(H, cur = 256, { special = true } = {}) {
  const { h } = H;
  return H.openDlg((f, resolve, close) => {
    const done = (v) => { resolve(v); close(); };
    const cell = (i) => h('button', { type: 'button', title: String(i), 'aria-label': `ACI ${i}`, style: `width:100%;aspect-ratio:1;padding:0;border:${cur === i ? '2px solid var(--accent)' : '1px solid var(--line)'};background:${ACI[i]};cursor:pointer`, onclick: () => done(i) });
    const tc = h('input', { type: 'color', value: hexOf(cur) || '#ffffff' });
    f.append(h('h2', {}, t('Renk seç')),
      h('div', { style: 'display:grid;grid-template-columns:repeat(24,1fr);gap:1px' }, ...Array.from({ length: 240 }, (_, i) => cell(i + 10))),
      h('div', { style: 'display:grid;grid-template-columns:repeat(24,1fr);gap:1px' }, ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 250, 251, 252, 253, 254, 255].map(cell)),
      h('div', { class: 'row' }, h('label', {}, t('Gerçek renk'), tc), h('button', { class: 'btn small', type: 'button', onclick: () => done(tc.value) }, t('Gerçek rengi kullan'))),
      h('div', { class: 'actions' }, ...(special ? [h('button', { class: 'btn', type: 'button', onclick: () => done(0) }, 'ByBlock'), h('button', { class: 'btn', type: 'button', onclick: () => done(256) }, 'ByLayer')] : []),
        h('button', { class: 'btn', type: 'button', onclick: () => done(null) }, t('İptal'))));
  });
}

const byName = (a, b) => a.localeCompare(b, 'tr', { numeric: true });
/** Liste alanlarının seçenekleri [[değer, etiket]] */
export function listOptions(def, doc, sample = null, ctx = null) {
  switch (def.kind) {
    case 'layer': return [...doc.layers.keys()].filter((n) => !n.includes('|')).sort(byName).map((n) => [n, n]);
    case 'ltype': return [['BYLAYER', 'ByLayer'], ['BYBLOCK', 'ByBlock'], ['CONTINUOUS', 'Continuous'], ...[...doc.ltypes.keys()].filter((k) => !k.includes('|') && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(k)).sort().map((n) => [n, n])];
    case 'tstyle': { const m = new Map([['STANDARD', 'Standard']]); for (const s of doc.textStyles?.values() || []) if (s.name && !s.shape && !s.name.includes('|')) m.set(s.name.toUpperCase(), s.name); return [...m]; }
    case 'bool': return [[true, t('Evet')], [false, t('Hayır')]];
    default: return def.opts?.(ctx, sample) || [];
  }
}

/**
 * Düzenlenebilir denetim. st: {value} | {varies: true}; onChange(değer) yalnız geçerli biçimli girdide çağrılır;
 * onBad(): biçim hatası. Metin kutularında Enter ya da odaktan çıkma uygular.
 */
export function fieldControl(H, def, st, { doc, sample = null, ctx = null, onChange, onBad = () => {} }) {
  const { h } = H, a = { 'data-key': def.key, 'aria-label': def.label };
  const vary = !!st.varies;
  const select = (opts, conv = (v) => v) => {
    const s = h('select', { ...a, onchange: () => { const i = s.selectedIndex - (vary ? 1 : 0); if (i >= 0) onChange(conv(opts[i][0], opts[i][1])); } });
    if (vary) s.append(h('option', { value: '', selected: true }, VARIES()));
    let list = opts;
    if (!vary && !opts.some(([v]) => v === st.value)) { list = [...opts, [st.value, String(st.value ?? '')]]; opts = list; }
    for (const [v, l] of list) s.append(h('option', { selected: !vary && v === st.value }, l));
    return s;
  };
  const input = (text, parse, extra = {}) => {
    const el = h('input', { ...a, type: 'text', value: vary ? '' : text, placeholder: vary ? VARIES() : null, spellcheck: false, ...extra,
      onchange: () => { if (vary && el.value === '') return; const v = parse(el.value); if (v === null || (typeof v === 'number' && Number.isNaN(v))) onBad(); else onChange(v); } });
    return el;
  };
  switch (def.kind) {
    case 'num': return input(unitText(def, st.value, doc), (s) => parseUnit(def, s, doc), { inputmode: def.unit && !isDecimal(unitsOf(doc)) ? 'text' : 'decimal', title: vary || !Number.isFinite(st.value) ? null : numText(st.value, 8) });
    case 'int': return input(vary ? '' : String(st.value), (s) => { const n = parseNum(s); return Number.isInteger(n) ? n : NaN; }, { inputmode: 'numeric' });
    case 'text': return input(st.value ?? '', (s) => s);
    case 'mtext': { const ta = h('textarea', { ...a, rows: 3, placeholder: vary ? VARIES() : null, onchange: () => onChange(ta.value) }); ta.value = vary ? '' : st.value; return ta; }
    case 'transp': return input(vary ? '' : st.value === 'BYLAYER' ? 'ByLayer' : st.value === 'BYBLOCK' ? 'ByBlock' : String(st.value), parseTrans, { title: 'ByLayer, ByBlock, 0–90' });
    case 'color': {
      const opts = [...COLOR_OPTS];
      if (!vary && !opts.some(([v]) => v === st.value)) opts.push([st.value, typeof st.value === 'string' ? colorText(st.value) : `ACI ${st.value}`]);
      const s = h('select', { ...a, onchange: async () => {
        const i = s.selectedIndex - (vary ? 1 : 0);
        if (i < 0) return;
        if (i < opts.length) { onChange(opts[i][0]); return; }
        const v = await pickColor(H, vary ? 256 : st.value);
        if (v != null) onChange(v); else onBad(true);
      } });
      if (vary) s.append(h('option', { selected: true }, VARIES()));
      for (const [v, l] of opts) s.append(h('option', { selected: !vary && v === st.value }, l));
      s.append(h('option', {}, t('Renk seç…')));
      s.style.borderLeft = `6px solid ${(!vary && hexOf(st.value)) || 'transparent'}`;
      return s;
    }
    default: return select(listOptions(def, doc, sample, ctx), (v, label) => (def.kind === 'tstyle' ? label : v));
  }
}
