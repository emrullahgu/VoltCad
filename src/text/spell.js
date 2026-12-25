// SPDX-License-Identifier: GPL-3.0-or-later
// Çizimlerde sık karşılaşılan yazım hataları. Sözlükte bulunmayan terimler, etiketler ve kısaltmalar serbesttir.
import { collectEntries, buildReplacePatch, applyTextPatch } from './findreplace.js';
import { parseMText } from './mtext.js';

const corrections = new Map([
  ['yanlız', 'yalnız'], ['yalnış', 'yanlış'], ['herkez', 'herkes'], ['birşey', 'bir şey'],
  ['hiçbirşey', 'hiçbir şey'], ['herşey', 'her şey'], ['birkaçtane', 'birkaç tane'],
  ['döküman', 'doküman'], ['proğram', 'program'], ['klavuz', 'kılavuz'], ['orjinal', 'orijinal'],
  ['malesef', 'maalesef'], ['şöför', 'şoför'], ['süpriz', 'sürpriz'], ['tesbit', 'tespit'],
  ['konturol', 'kontrol'], ['elektirik', 'elektrik'], ['elektirk', 'elektrik'], ['elekrik', 'elektrik'],
  ['elektirikçi', 'elektrikçi'], ['elektirikli', 'elektrikli'], ['aydınlama', 'aydınlatma'],
  ['aydınltma', 'aydınlatma'], ['topraklma', 'topraklama'], ['toprakloma', 'topraklama'],
  ['kabloo', 'kablo'], ['kabloalrı', 'kabloları'], ['pnao', 'pano'], ['sigrota', 'sigorta'],
  ['sıgorta', 'sigorta'], ['şalterr', 'şalter'], ['transfarmatör', 'transformatör'],
  ['projje', 'proje'], ['teknk', 'teknik'], ['çizmi', 'çizim'], ['ölçülendime', 'ölçülendirme'],
  ['yükseklık', 'yükseklik'], ['uzunulk', 'uzunluk'], ['ölçülendrme', 'ölçülendirme'],
  ['recieve', 'receive'], ['seperate', 'separate'], ['teh', 'the'], ['adress', 'address'],
  ['dimesion', 'dimension'], ['dimention', 'dimension'], ['lenght', 'length'], ['hieght', 'height'],
  ['electirc', 'electric'], ['eletrical', 'electrical'], ['electical', 'electrical'], ['cabel', 'cable'],
  ['ligthing', 'lighting'], ['swich', 'switch'], ['circut', 'circuit'], ['conection', 'connection'],
  ['drawning', 'drawing'], ['instalation', 'installation'], ['equipement', 'equipment'],
]);

function matchCase(word, suggestion, locale) {
  if (word === word.toLocaleUpperCase(locale)) return suggestion.toLocaleUpperCase(locale);
  if (word[0] === word[0].toLocaleUpperCase(locale)) return suggestion[0].toLocaleUpperCase(locale) + suggestion.slice(1);
  return suggestion;
}

const KINDS = ['TEXT', 'MTEXT', 'ATTRIB', 'DIM', 'MLEADER'];
/** Denetlenemeyen girdi: kilitli katman ya da alan değeri */
function unchecked(doc, entry) {
  const it = doc.items.get(entry.id), attr = it.e.attribs?.[entry.path.attr];
  return !!(doc.isLocked?.(it) || it.e._fld || attr?._fld || attr?.text?._fld || entry.raw.includes('%<'));
}
export const spellSkipped = (doc, ids = null) => collectEntries(doc, { ids, kinds: KINDS }).filter((x) => unchecked(doc, x)).length;

/** Sözcük konumları BUL'un düz metnindeki UTF-16 konumlarıdır. Yığınlar ve alan değerleri değiştirilemez. */
export function spellIssues(doc, ids = null) {
  const issues = [];
  for (const entry of collectEntries(doc, { ids, kinds: KINDS })) {
    if (unchecked(doc, entry)) continue;
    let plain = entry.plain;
    if (entry.codec === 'mtext') plain = parseMText(entry.raw).cells.map((c) => c.stack ? ' '.repeat(c.ch.length) : c.ch).join('');
    for (const m of plain.matchAll(/[\p{L}\p{N}_]+/gu)) {
      const word = m[0], key = word.toLocaleLowerCase('tr');
      const candidate = corrections.get(key) || corrections.get(word.toLowerCase());
      if (!candidate) continue;
      const start = m.index, end = start + word.length;
      const context = entry.plain.slice(Math.max(0, start - 24), end + 24).replaceAll('\n', ' ');
      issues.push({ entry, start, end, text: word, suggestion: matchCase(word, candidate, corrections.has(key) ? 'tr' : 'en'), context });
    }
  }
  return issues;
}

/** Kullanıcının onayladığı düzeltmeler aynı geri alma adımında uygulanır. */
export function applySpelling(doc, changes, label) {
  const patch = buildReplacePatch(doc, changes, (m) => m.replacement);
  applyTextPatch(doc, patch, label);
  return patch.count;
}
