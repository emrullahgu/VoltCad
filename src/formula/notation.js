// Formül yazımı: kullanıcı arayüz dilinin yazımıyla girer ve görür, proje dosyasında hep Türkçe yazım (',' ondalık, ';'
// ayırıcı) saklanır; böylece eski projeler açılır ve dosya arayüz diline bağlı olmaz. Saf mantık, DOM yok.
//   'tr': 1,5 ve ';'    'en': 1.5 ve ',' (';' de kabul edilir)
import { parse, toText, walk } from './parser.js';
import { lookupFunction } from './functions.js';
import { decimalSep } from '../i18n.js';

/** Arayüz dilinin formül yazımı */
export const uiNotation = () => (decimalSep() === ',' ? 'tr' : 'en');

const swapFormat = (s) => s.split(/("[^"]*")/).map((p, i) => (i % 2 ? p : p.replace(/[.,]/g, (c) => (c === ',' ? '.' : ',')))).join('');

/** Formül metnini bir yazımdan ötekine çevirir (yazım hatasında FormulaSyntaxError); METNEÇEVİR'in sabit biçimi de çevrilir */
export function convertFormula(text, from, to, functions = null) {
  if (from === to || typeof text !== 'string' || text[0] !== '=') return text;
  const ast = parse(text, { locale: from, functions });
  walk(ast, (n) => {
    if (n.t === 'fn' && n.args[1]?.t === 'str' && lookupFunction(n.name, functions)?.en === 'TEXT') n.args[1] = { ...n.args[1], v: swapFormat(n.args[1].v) };
  });
  return '=' + toText(ast, { locale: to });
}
/** Saklanan (Türkçe yazım) → gösterilen; okunamayan metin olduğu gibi */
export function shownFormula(text, notation = uiNotation(), functions = null) {
  try { return convertFormula(text, 'tr', notation, functions); } catch { return text; }
}
