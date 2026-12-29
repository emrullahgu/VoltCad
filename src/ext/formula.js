// Formül motoru eklentisi (Dalga 3, docs/features/formula.md). Saf mantık: src/formula/{lexer,parser,eval,deps,functions}.js;
// ızgara katmanı: src/formula/gridlayer.js (VERITABLO — src/ext/datagrid.js).
// Komutlar:
//   FORMULA (FORMUL, FORMULHESAP)   formül hesaplayıcı: tek formülü hesaplar (Türkçe / İngilizce işlev adları, ondalık
//                                   virgül), işlev listesini (Türkçe ↔ İngilizce) arar ve gösterir
// VoltCAD işlevleri (yalnız VoltCAD içinde; XLSX'e formül olarak yazılmaz, değer yazılır):
//   VC.PARAM(ad) / VC.PARAMETRE     belge parametresi ya da boyutsal kısıt değeri (PARAMETRELER)
//   VC.QTY(blok; [katman]) / VC.ADET  blok yerleşimi sayısı (joker: * ?)
// Eklenti işlevleri: ext-api registerFormulaFunction({en, tr, min, max, fn}).
import { registerCommand, registerAction, registerMenuItem, getHost, registry } from '../ext-api.js';
import { registerFunction, listFunctions } from '../formula/functions.js';
import { evaluateFormula } from '../formula/deps.js';
import { FormulaSyntaxError, foldName } from '../formula/lexer.js';
import { isErr, ERR, errText, numToText } from '../formula/values.js';
import { getParamValue } from '../params.js';
import { uiNotation } from '../formula/notation.js';
import { t, tn } from '../i18n.js';

/** Ek (Excel dışı) işlev tablosu: ızgara katmanına ve FORMUL komutuna verilir */
export const VC_FUNCTIONS = new Map();
const H0 = (ctx) => ctx?.host || getHost();
/** Pafta sekmesinde de modelin sayıları (H.doc orada yalnız paftadır) */
const modelOf = (ctx) => { const h = H0(ctx); return h?.modelDoc || h?.doc; };
const wild = (p) => new RegExp('^' + String(p).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i');

const BUILTIN = [
  {
    en: 'VC.PARAM', tr: 'VC.PARAMETRE', min: 1, max: 1, vc: true, help: t('Belge parametresi / boyutsal kısıt değeri'),
    fn: ([n], ctx) => {
      const name = ctx.scalar(n);
      if (isErr(name)) return name;
      let v;
      try { v = getParamValue(modelOf(ctx), String(name ?? '')); } catch { v = undefined; }
      return Number.isFinite(v) ? v : ERR.NAME;
    },
  },
  {
    en: 'VC.QTY', tr: 'VC.ADET', min: 1, max: 2, vc: true, help: t('Blok yerleşimi sayısı (blok adı; [katman]) — joker * ?'),
    fn: ([b, l], ctx) => {
      const bn = ctx.scalar(b), ln = l === undefined ? '*' : ctx.scalar(l);
      if (isErr(bn)) return bn;
      if (isErr(ln)) return ln;
      const rb = wild(bn ?? '*'), rl = wild(ln ?? '*');
      let n = 0;
      for (const it of modelOf(ctx)?.items?.values?.() || []) { const e = it.e; if (e?.type === 'INSERT' && rb.test(e.name || '') && rl.test(e.layer ?? '0')) n++; }
      return n;
    },
  },
];

const names = (def) => [def.en, def.tr, ...(def.aliases || [])].filter(Boolean).map(foldName);
function sync(def, removed) {
  if (removed) { for (const k of names(def)) if (VC_FUNCTIONS.get(k)?.src === def) VC_FUNCTIONS.delete(k); return; }
  const d = registerFunction({ ...def, vc: true }, VC_FUNCTIONS);
  d.src = def;
}
for (const d of BUILTIN) sync(d, false);
for (const d of registry.formulaFunctions) sync(d, false);
registry.formulaFunctionListeners.push(sync);

/**
 * İşlev kataloğu (yerleşik + VoltCAD + eklenti), ada göre sıralı.
 * @returns {{en, tr, min, max, vc: boolean, xlfn: boolean, help: string}[]}
 */
export function functionCatalog() {
  const seen = new Set(), out = [];
  for (const d of [...VC_FUNCTIONS.values(), ...listFunctions()]) {
    if (seen.has(d)) continue;
    seen.add(d);
    out.push({ en: d.en, tr: d.tr || d.en, min: d.min ?? 0, max: d.max ?? null, vc: !!d.vc, xlfn: !!d.xlfn, help: d.help || '' });
  }
  return out.sort((a, b) => a.tr.localeCompare(b.tr, 'tr'));
}
/** Katalogda arama (Türkçe / İngilizce ad; Türkçe karakter duyarsız) */
export function searchFunctions(q, list = functionCatalog()) {
  const F = foldName(String(q || '').trim());
  if (!F) return list;
  return list.filter((d) => foldName(d.tr).includes(F) || foldName(d.en).includes(F) || foldName(d.help).includes(F));
}
const arity = (d) => (d.max == null ? `${d.min}+` : d.min === d.max ? String(d.min) : `${d.min}–${d.max}`);

/** Değer → gösterim metni (Türkçe: ondalık virgül, DOĞRU / YANLIŞ, #SAYI/0! …) */
export function displayValue(v, locale = 'tr') {
  if (isErr(v)) return errText(v, locale);
  if (typeof v === 'number') return numToText(v, locale);
  if (typeof v === 'boolean') return locale === 'tr' ? (v ? 'DOĞRU' : 'YANLIŞ') : v ? 'TRUE' : 'FALSE';
  return v == null ? '' : String(v);
}

/**
 * Tek formülü hesaplar (hücre başvurusu yok: A1 boş sayılır).
 * @returns {{ok: boolean, value?: any, text?: string, error?: string, pos?: number}}
 */
export function calcFormula(text, { H = getHost(), locale = 'tr' } = {}) {
  const tl = String(text ?? '').trim();
  if (!tl || tl === '=') return { ok: false, error: t('Formül boş') };
  try {
    const value = evaluateFormula(tl, { locale, functions: VC_FUNCTIONS, host: H });
    return { ok: true, value, text: displayValue(value, locale) };
  } catch (err) {
    if (err instanceof FormulaSyntaxError) return { ok: false, error: err.message, pos: err.pos };
    throw err;
  }
}

/** FORMUL iletişim kutusu */
export function openFormulaDialog(H = getHost()) {
  const { h } = H;
  const nt = uiNotation(); // arayüz dilinin yazımı: ondalığı nokta olan dilde =MAX(2,3) → 3
  return H.openDlg((f, resolve, close) => {
    const input = h('input', { type: 'text', spellcheck: 'false', placeholder: nt === 'tr' ? '=YUVARLA(230*16*0,8/1000;2)' : '=ROUND(230*16*0.8/1000,2)', style: 'width:100%;font-family:monospace' });
    const out = h('div', { style: 'min-height:1.6em;font-size:15px;margin:6px 0;font-family:monospace' });
    const search = h('input', { type: 'search', placeholder: t('İşlev ara (TOPLA, SUM, yuvarla…)'), style: 'width:240px' });
    const list = h('div', { style: 'max-height:42vh;overflow:auto;border:1px solid var(--line,#444);margin-top:6px;font-size:12px' });
    const calc = () => {
      const r = calcFormula(input.value, { H, locale: nt });
      out.textContent = r.ok ? `= ${r.text}` : input.value.trim() ? t('Hata: {error}', { error: r.error }) + (r.pos != null ? t(' (konum {pos})', { pos: r.pos + 1 }) : '') : '';
      out.style.color = r.ok && !isErr(r.value) ? '' : 'var(--danger)';
      return r;
    };
    const insert = (name) => {
      const v = input.value || '=';
      input.value = `${v}${name}(`;
      input.focus();
      calc();
    };
    const fill = () => {
      const rows = searchFunctions(search.value);
      list.replaceChildren(h('table', { style: 'width:100%;border-collapse:collapse' },
        h('thead', {}, h('tr', {}, ...[t('Türkçe'), t('İngilizce'), t('Bağ. değ.'), t('Not')].map((tl) => h('th', { style: 'text-align:left;padding:2px 6px;position:sticky;top:0;background:var(--panel,#222)' }, tl)))),
        h('tbody', {}, ...rows.map((d) => h('tr', { style: 'cursor:pointer', title: t('Formüle ekle'), onclick: () => insert(nt === 'tr' ? d.tr : d.en) },
          h('td', { style: 'padding:1px 6px' }, d.tr), h('td', { style: 'padding:1px 6px' }, d.en), h('td', { style: 'padding:1px 6px' }, arity(d)),
          h('td', { style: 'padding:1px 6px', class: 'muted' }, d.vc ? `VoltCAD${d.help ? ` — ${d.help}` : ''}` : d.xlfn ? 'Excel 2010+' : ''))))));
    };
    input.oninput = calc;
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); const r = calc(); if (r.ok) H.toast?.(`${input.value.trim()} = ${r.text}`); } };
    search.oninput = fill;
    f.append(
      h('h2', {}, t('Formül hesaplayıcı')),
      h('p', { class: 'muted', style: 'margin:0 0 6px;font-size:12px' }, nt !== 'tr' ? t('Yazım: ondalık ayırıcı nokta, bağımsız değişken ayırıcı virgül (=IF(3>2,"a","b")). İşlev adları İngilizce ya da Türkçe yazılabilir. Aynı yazım VERITABLO ızgarasında hücre ve hesap sütunu formüllerinde kullanılır.') : t('Türkçe yazım: ondalık ayırıcı virgül, bağımsız değişken ayırıcı noktalı virgül (=EĞER(3>2;"a";"b")). İşlev adları Türkçe ya da İngilizce yazılabilir (TOPLA = SUM, DÜŞEYARA = DUSEYARA = VLOOKUP). Aynı dil VERITABLO ızgarasında hücre ve hesap sütunu formüllerinde kullanılır.')),
      input, out,
      h('div', { class: 'row', style: 'gap:6px;align-items:center' }, search, h('span', { class: 'muted', style: 'font-size:12px' }, tn('{n} işlev', functionCatalog().length))),
      list,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { const r = calc(); if (r.ok) { try { navigator.clipboard?.writeText(r.text); H.toast?.(t('Sonuç kopyalandı (Ctrl+V ile yapıştırın)')); } catch { /* pano yok */ } } } }, t('Sonucu kopyala')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat'))));
    fill();
    setTimeout(() => input.focus(), 0);
  });
}

registerCommand(['FORMULA', 'FORMUL', 'FORMÜL', 'FORMULHESAP'], 'formulaCalc');
registerAction('formulaCalc', () => Promise.resolve().then(() => openFormulaDialog()).catch((err) => { console.error(err); getHost()?.toast?.(`FORMUL: ${err.message}`, true); return null; }));
registerMenuItem({ label: t('Formül hesaplayıcı ve işlev listesi — FORMUL'), kbd: 'FORMUL', run: () => getHost().editor.run('formulaCalc') });
