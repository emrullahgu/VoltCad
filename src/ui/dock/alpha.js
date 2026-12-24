// Palet saydamlığı (AutoCAD "Transparency"): palet başına görünürlük; yüzen ve kayarak açılan paletlerde uygulanır.
// Yerleşimde L.alpha = { [palet]: { a, h } } (a: normal, h: üstüne gelince; yüzde) ve L.alphaOff (tümünü kapat) olarak saklanır.
import { t } from '../../i18n.js';
import { abortable } from '../dialogs.js';

export const ALPHA_MIN = 20; // altında palet kaybolur
const pct = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(100, Math.max(ALPHA_MIN, v))) : 100);
/** Üstüne gelince görünürlük normalden az olamaz (AutoCAD) */
const pair = (x) => { const a = pct(x?.a); return { a, h: Math.max(a, pct(x?.h)) }; };

/** Güvenilmeyen kaydı süzer; tam görünür palet saklanmaz */
export function normAlpha(raw, ok = () => true) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [p, x] of Object.entries(raw)) { const v = pair(x); if (ok(p) && v.a < 100) out[p] = v; }
  return out;
}
export const alphaOf = (L, pid) => (Object.hasOwn(L.alpha || {}, pid) ? L.alpha[pid] : { a: 100, h: 100 });
export function setAlpha(L, pids, x) {
  const v = pair(x), m = { ...L.alpha };
  for (const p of pids) if (v.a < 100) m[p] = { ...v }; else delete m[p];
  L.alpha = m;
}
/** Yığın öğesine uygular; over: palet çizimin üstünde (yüzen ya da kayan) */
export function paintAlpha(e, L, pid, over) {
  const v = alphaOf(L, pid), on = over && !L.alphaOff && v.a < 100;
  e.classList.toggle('see', on);
  if (!on) return;
  e.style.setProperty?.('--pal-a', String(v.a / 100));
  e.style.setProperty?.('--pal-h', String(v.h / 100));
}

/**
 * Saydamlık penceresi; değişiklik hemen görünür, vazgeçilince geri alınır.
 * @param {object} o { h, openDlg, name, value: {a, h}, off, all: yalnız "tüm paletler" (komuttan) }
 * @param {(v: {a, h, all, off, touched}) => void} o.preview  @returns {Promise<object|null>}
 */
export function alphaDialog({ h, openDlg, name, value, off, all = false, preview }) {
  let touched = false; // sürgüye dokunulmadıysa komut palet başına ayarları ezmez
  return abortable(openDlg)((f, resolve, close) => {
    const range = (v, label) => h('input', { type: 'range', min: String(ALPHA_MIN), max: '100', step: '5', value: String(v), 'aria-label': label });
    const la = t('Görünürlük (%)'), lh = t('Üstüne gelince görünürlük (%)');
    const a = range(value.a, la), hv = range(value.h, lh), oa = h('output', {}), oh = h('output', {});
    const every = h('input', { type: 'checkbox', checked: all, disabled: all }), none = h('input', { type: 'checkbox', checked: off });
    const read = () => ({ a: +a.value, h: +hv.value, all: every.checked, off: none.checked, touched });
    const show = () => { oa.textContent = a.value; oh.textContent = hv.value; a.disabled = hv.disabled = none.checked; };
    const upd = (src) => { if (src === a || src === hv) touched = true; if (+hv.value < +a.value) { if (src === hv) a.value = hv.value; else hv.value = a.value; } show(); preview(read()); };
    for (const x of [a, hv, every, none]) x.addEventListener(x.type === 'range' ? 'input' : 'change', () => upd(x));
    show();
    const row = (l, i, out) => h('label', { class: 'dock-alpha-row' }, h('span', {}, l), i, out);
    f.append(h('h2', {}, all ? t('Palet saydamlığı') : t('Palet saydamlığı: {name}', { name })),
      row(la, a, oa), row(lh, hv, oh),
      h('label', { class: 'chk' }, every, t('Tüm paletlere uygula')),
      h('label', { class: 'chk' }, none, t('Tüm palet saydamlıklarını kapat')),
      h('p', { class: 'note' }, t('Yüzen ve şeritten açılan paletlerde uygulanır; kenara yapışık palet çizimi örtmediği için opaktır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(read()); close(); } }, t('Tamam'))));
  });
}
