// UNITS: çizim birimleri iletişim kutusu ve komut satırı. Biçimleme / girdi: src/units.js. Belge: docs/features/birimler.md
//   UNITS (UN)    uzunluk ve açı biçimi, duyarlık, artı açı yönü, 0 açısının yönü, ekleme birimi, örnek çıktı
//   -UNITS (-UN)  AutoCAD istem sırası; ilk istemde ekleme birimi de seçilebilir
import { registerCommand, registerAction, registerTool, getHost } from '../ext-api.js';
import { t, getLang } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { SYSVARS } from '../sysvars.js';
import { unitsOf, formatLength, formatDirection, parseAngle, UNIT_NAMES } from '../units.js';
import { UNIT_CHOICES } from './cmdwrap.js';

const msg = (m, err = false) => { const h = getHost(); (h?.app?.message || h?.toast)?.call(h?.app || h, m, err); };
const D2R = Math.PI / 180;

/** AutoCAD sırasıyla ekleme birimleri (INSUNITS 0–20; 21–24 yalnız çizimde varsa gösterilir) */
const INS_NAMES = () => ({
  0: t('Birimsiz'), 1: t('İnç'), 2: t('Fit'), 3: t('Mil'), 4: t('Milimetre'), 5: t('Santimetre'), 6: t('Metre'), 7: t('Kilometre'), 8: t('Mikroinç'), 9: t('Mil (binde bir inç)'), 10: t('Yarda'),
  11: t('Angstrom'), 12: t('Nanometre'), 13: t('Mikron'), 14: t('Desimetre'), 15: t('Dekametre'), 16: t('Hektometre'), 17: t('Gigametre'), 18: t('Astronomik birim'), 19: t('Işık yılı'), 20: t('Parsek'),
  21: t('ABD ölçme fiti'), 22: t('ABD ölçme inçi'), 23: t('ABD ölçme yardası'), 24: t('ABD ölçme mili'),
});
const LENGTH_TYPES = () => [[4, t('Mimari')], [2, t('Ondalık')], [3, t('Mühendislik')], [5, t('Kesirli')], [1, t('Bilimsel')]];
const ANGLE_TYPES = () => [[0, t('Ondalık derece')], [1, t('Derece/dakika/saniye')], [2, t('Grad')], [3, t('Radyan')], [4, t('Kerteriz (ölçme)')]];

const setVar = (ed, k, v) => SYSVARS.set(k, v, { ctx: { ...(SYSVARS.ctx || {}), editor: ed, app: ed.app, doc: ed.doc }, source: 'setvar' });
/** cfg: unitsOf() alanları; yalnız değişen değişkenler yazılır */
export function applyUnits(ed, cfg) {
  const u = unitsOf(ed.doc);
  for (const [k, f] of [['LUNITS', 'lunits'], ['LUPREC', 'luprec'], ['AUNITS', 'aunits'], ['AUPREC', 'auprec'], ['ANGDIR', 'angdir'], ['ANGBASE', 'angbase'], ['INSUNITS', 'insunits']]) {
    if (cfg[f] !== undefined && cfg[f] !== u[f]) setVar(ed, k, cfg[f]);
  }
  ed.app?.onDraftingChange?.();
}
/** Örnek çıktı: koordinat ve kutupsal yazım */
export function sampleOutput(cfg) {
  const L = (v) => formatLength(v, cfg), o = cfg.lunits === 2 ? '; ' : ', ';
  return [[1.5, 2.0039, 0].map(L).join(o), `${L(3)}<${formatDirection(45, cfg)}${o}${L(0)}`];
}
const precText = (cfg, p) => (cfg.lunits === 2 ? (0).toFixed(p) : cfg.lunits === 1 ? `${(0).toFixed(p)}E+01` : cfg.lunits === 3 ? `0'-${(0).toFixed(p)}"` : `${cfg.lunits === 4 ? "0'-" : ''}0${p ? ` 1/${2 ** p}` : ''}${cfg.lunits === 4 ? '"' : ''}`);
const angPrecText = (cfg, p) => formatDirection(cfg.angbase / D2R, { ...cfg, auprec: p, aunits: cfg.aunits === 4 ? 1 : cfg.aunits }, { fixed: true, dsep: '.' });

// ---------------------------------------------------------------- -UNITS
registerCommand(['-UNITS', '-BIRIMLER', '-BİRİMLER'], 'unitscl');
registerTool('unitscl', (ed) => {
  let z;
  const cfg = unitsOf(ed.doc), T = t('BİRİMLER');
  const int = (text, lo, hi, def, set, next, extra = {}) => prompt(ed, z, text, {
    title: T, inputKind: 'int', or: false, default: def, ...extra,
    onValue: (v) => { if (!Number.isInteger(v) || v < lo || v > hi) { msg(t('Değer {lo} ile {hi} arasında olmalı.', { lo, hi }), true); return true; } set(v); next(); return true; },
    onEnter: () => { next(); return true; },
  });
  const first = () => int(t('Uzunluk biçimini (1 bilimsel, 2 ondalık, 3 mühendislik, 4 mimari, 5 kesirli) ya da ekleme birimini girin'), 1, 5, cfg.lunits, (v) => { cfg.lunits = v; }, lprec, {
    keywords: UNIT_CHOICES,
    onKeyword: (id) => { const u = UNIT_CHOICES.find((x) => x.id === id); applyUnits(ed, { insunits: u.v }); msg(t('Ekleme birimi: {u}', { u: getLang() === 'tr' ? u.tr : u.key })); ed.finishTool(); },
  });
  const lprec = () => {
    if (cfg.lunits < 4) return int(t('Ondalık hane sayısını girin (0–8)'), 0, 8, cfg.luprec, (v) => { cfg.luprec = v; }, atype);
    return prompt(ed, z, t('En küçük kesrin paydasını girin (1, 2, 4, 8, 16, 32, 64, 128 ya da 256)'), {
      title: T, inputKind: 'int', or: false, default: 2 ** cfg.luprec,
      onValue: (v) => { const p = Math.log2(v); if (!Number.isInteger(p) || p < 0 || p > 8) { msg(t('Payda 1, 2, 4, 8, 16, 32, 64, 128 ya da 256 olmalı.'), true); return true; } cfg.luprec = p; atype(); return true; },
      onEnter: () => { atype(); return true; },
    });
  };
  const atype = () => int(t('Açı biçimini girin (1 ondalık derece, 2 derece/dakika/saniye, 3 grad, 4 radyan, 5 kerteriz)'), 1, 5, cfg.aunits + 1, (v) => { cfg.aunits = v - 1; }, aprec);
  const aprec = () => int(t('Açı duyarlığını girin (0–8)'), 0, 8, cfg.auprec, (v) => { cfg.auprec = v; }, base);
  const base = () => {
    const u = { ...cfg, angbase: 0, angdir: 0 };
    prompt(ed, z, t('0 açısının yönünü girin (doğu 0, kuzey 90, batı 180, güney 270 derece)'), {
      title: T, inputKind: 'string', or: false, default: formatDirection(cfg.angbase / D2R, u),
      onValue: (s) => { const d = parseAngle(s, u); if (!Number.isFinite(d)) { msg(t('Geçersiz açı: {v}', { v: s }), true); return true; } cfg.angbase = d * D2R; dir(); return true; },
      onEnter: () => { dir(); return true; },
    });
  };
  const dir = () => prompt(ed, z, t('Açılar saat yönünde mi ölçülsün?'), {
    title: T, inputKind: 'keyword', or: false, default: cfg.angdir ? 'yes' : 'no',
    keywords: [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }],
    onKeyword: (id) => { cfg.angdir = id === 'yes' ? 1 : 0; done(); },
  });
  const done = () => { applyUnits(ed, cfg); msg(t('Çizim birimleri: {s}', { s: sampleOutput(cfg).join('   ') })); ed.finishTool(); };
  return promptTool(ed, { start(tool) { z = tool; first(); } });
});

// ---------------------------------------------------------------- UNITS
registerCommand(['UNITS', 'BIRIMLER', 'BİRİMLER'], 'units');
registerAction('units', (ed) => {
  const H = getHost();
  if (!H?.openDlg || !H.h) { ed.run('-UNITS'); return; }
  const h = H.h, cfg = unitsOf(ed.doc);
  H.openDlg((f, resolve, close) => {
    const opt = (v, l, cur) => h('option', { value: String(v), selected: v === cur }, l);
    const row = (l, el) => h('label', {}, l, el);
    const sample = h('pre', { class: 'muted', 'data-u': 'sample', style: 'margin:4px 0;min-height:2.6em' });
    const err = h('p', { class: 'muted', role: 'alert', 'data-u': 'err', style: 'color:var(--danger);min-height:1.2em;margin:4px 0' });
    const lt = h('select', { 'data-u': 'lunits' }, ...LENGTH_TYPES().map(([v, l]) => opt(v, l, cfg.lunits)));
    const lp = h('select', { 'data-u': 'luprec' });
    const at = h('select', { 'data-u': 'aunits' }, ...ANGLE_TYPES().map(([v, l]) => opt(v, l, cfg.aunits)));
    const ap = h('select', { 'data-u': 'auprec' });
    const cw = h('input', { type: 'checkbox', 'data-u': 'angdir', checked: !!cfg.angdir, style: 'width:auto' });
    const names = INS_NAMES(), ins = h('select', { 'data-u': 'insunits' }, ...Object.keys(names).map(Number).filter((v) => v <= 20 || v === cfg.insunits).map((v) => opt(v, names[v] + (UNIT_NAMES[v] ? ` (${UNIT_NAMES[v]})` : ''), cfg.insunits)));
    const deg = +(cfg.angbase / D2R).toFixed(8), DIRS = [[0, t('Doğu')], [90, t('Kuzey')], [180, t('Batı')], [270, t('Güney')]], known = DIRS.some(([d]) => d === deg);
    const bs = h('select', { 'data-u': 'base' }, ...DIRS.map(([d, l]) => opt(d, `${l} (${d}°)`, deg)), h('option', { value: 'x', selected: !known }, t('Diğer')));
    const plain = () => ({ ...cfg, angbase: 0, angdir: 0 });
    const bx = h('input', { type: 'text', 'data-u': 'baseval', value: formatDirection(deg, plain()), disabled: known, 'aria-label': t('0 açısının yönü') });
    // yazılı açı duyarlığa yuvarlanmıştır (AUPREC 0: 45,5 → 46°): kutuya yazılmadıkça tam değer (exact) korunur
    let exact = deg;
    const baseDeg = () => (bs.value !== 'x' ? +bs.value : exact ?? parseAngle(bx.value, plain()));
    const refresh = () => {
      const lens = [0, 1, 2, 3, 4, 5, 6, 7, 8];
      lp.replaceChildren(...lens.map((p) => opt(p, precText(cfg, p), cfg.luprec))); lp.value = String(cfg.luprec);
      ap.replaceChildren(...lens.map((p) => opt(p, angPrecText(cfg, p), cfg.auprec))); ap.value = String(cfg.auprec);
      sample.textContent = sampleOutput(cfg).join('\n');
    };
    const readBase = () => {
      const d = baseDeg(), ok = Number.isFinite(d);
      err.textContent = ok ? '' : t('Geçersiz açı: {v}', { v: bx.value });
      if (ok) cfg.angbase = d === deg ? cfg.angbase0 : d * D2R;
      return ok;
    };
    cfg.angbase0 = cfg.angbase;
    lt.addEventListener('change', () => { cfg.lunits = +lt.value; refresh(); });
    lp.addEventListener('change', () => { cfg.luprec = +lp.value; refresh(); });
    at.addEventListener('change', () => { const d = baseDeg(); cfg.aunits = +at.value; if (Number.isFinite(d)) { bx.value = formatDirection(d, plain()); exact = d; } refresh(); });
    ap.addEventListener('change', () => { cfg.auprec = +ap.value; refresh(); });
    cw.addEventListener('change', () => { cfg.angdir = cw.checked ? 1 : 0; refresh(); });
    ins.addEventListener('change', () => { cfg.insunits = +ins.value; });
    bs.addEventListener('change', () => { if (bs.value !== 'x') exact = +bs.value; bx.disabled = bs.value !== 'x'; if (bs.value !== 'x') bx.value = formatDirection(+bs.value, plain()); readBase(); refresh(); });
    bx.addEventListener('input', () => { exact = null; if (readBase()) refresh(); });
    const ok = () => { if (!readBase()) return; const { angbase0, ...c } = cfg; applyUnits(ed, c); resolve(true); close(); };
    refresh();
    f.append(h('h2', {}, t('Çizim birimleri')),
      h('div', { class: 'row' }, row(t('Uzunluk türü'), lt), row(t('Uzunluk duyarlığı'), lp)),
      h('div', { class: 'row' }, row(t('Açı türü'), at), row(t('Açı duyarlığı'), ap)),
      h('label', { class: 'chk' }, cw, ' ' + t('Saat yönünde')),
      h('div', { class: 'row' }, row(t('0 açısının yönü'), bs), row(t('Açı'), bx)),
      row(t('Ekleme ölçeği (blok ve resimlerin birimi)'), ins),
      h('div', {}, t('Örnek çıktı'), sample),
      h('p', { class: 'muted' }, t('Çizim değişmez; yalnız gösterim ve yazılan değerlerin okunuşu değişir. Mühendislik ve mimari biçimde 1 birim = 1 inçtir. Ölçülerin birimi ölçü stilinden gelir (DIMSTYLE).')),
      err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', 'data-u': 'ok', onclick: ok }, t('Tamam'))));
  });
});
