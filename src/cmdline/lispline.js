// Komut satırına yazılan LISP: hangi girdi değerlendirilir, sonuç etkin isteme nasıl verilir (src/main.js #cmdForm).
import { activeSpec } from '../prompt.js';

/** İstem düz metin mi bekliyor (ölçü yazısı, ad, yol…)? getstring (lispask) hariç: orada ifade önce değerlendirilir */
export function wantsText(tool) {
  if (!tool || tool.name === 'lispask') return false;
  return activeSpec(tool)?.inputKind === 'string' || !!tool.spaces || !!tool.askText;
}

/** "(…" ya da "!değişken" LISP olarak değerlendirilsin mi? Metin isteminde "(TYP)" yazının kendisidir (AutoCAD TEXTEVAL 0) */
export const isLispLine = (ed, s) => (s.startsWith('(') || /^![^\s]+$/.test(s)) && !wantsText(ed.tool);

/** LISP sonucu nokta ve araç nokta alıyorsa isteme verir (Z dahil). Dönüş: verildi mi */
export function giveLispPoint(ed, r) {
  if (!ed.tool?.onPoint || !Array.isArray(r) || r.length < 2 || r.length > 3 || !r.every((x) => typeof x === 'number' || typeof x === 'bigint')) return false;
  const p = r.map(Number); ed.givePoint(ed.ucs ? [...ed.toW(p), ...p.slice(2)] : p); ed.pointDone(); ed.refreshCursor();
  ed.r?.request?.();
  return true;
}
