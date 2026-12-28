// Komut satırına komut yerine iş ya da nesne adı yazan kullanıcıya yol: "PRIZ" → SEMBOLLER, "KABLOKESIT" → GERILIMDUSUMU.
// Takma ad DEĞİLDİR: bu adlar kullanıcının LISP komutu olabilir (C:LEJANT), yalnız hiçbir komut bulunamayınca ve öneri listesinde kullanılır.
// Komutların var olduğu tests/bulgu-ilk-komut.test.js ile denetlenir. Saf mantık, DOM yok.
import { foldTr } from '../touch/palette.js';

/** [komutlar, sözcükler] */
export const WORD_HINTS = Object.freeze([
  [['SEMBOLLER', 'DEVRE'], 'PRIZ ANAHTAR ARMATUR LAMBA SEMBOL SYMBOL SOCKET SWITCH LUMINAIRE LAMP BUTON BUAT DEDEKTOR'],
  [['PLINE', 'OFFSET'], 'DUVAR WALL MLINE'],
  [['BLOCKSPALETTE', 'ODAACIKLIK'], 'KAPI DOOR WINDOW'],
  [['PANO'], 'PANOCETVELI CETVEL PANELSCHEDULE YUKTABLOSU YUKCETVELI TEKHATSEMA TEKHATSEMASI SLD SINGLELINE DEVREDUZENLE DEVREDEGISTIR DEVRESIL DEVRENO SIGORTA KAK KACAKAKIM RCD MCB'],
  [['GERILIMDUSUMU', 'BOYUTLANDIR'], 'KABLOKESIT KABLOKESITI VDROP CABLESIZE KESITHESABI'],
  [['AGMODELI', 'ISLETMEMODU'], 'KAYNAK SOURCE KGK UPS JENERATOR GENERATOR TRAFO TRANSFORMER'],
  [['AYD', 'ARMYERLES'], 'AYDINLATMAHESABI ARMATURYERLESTIR LIGHTING LUKS'],
  [['METRAJ'], 'MALZEMELISTESI SEMBOLLISTESI LEJANT LEGEND KESIFLISTESI'],
  [['MOTORKALKIS', 'PANO'], 'MOTOR'],
  [['YUKAKISI'], 'KOMPANZASYON COMPENSATION'],
  [['TESISATDENETIM'], 'DENETIM KONTROL CHECK'],
  [['PLOT'], 'PDF PDFOUT CIKTI'],
  [['PUBLISH'], 'SHEETSET BATCHPLOT'],
  [['YENIPAFTA'], 'LAYOUTWIZARD PAFTAEKLE'],
  [['OPEN', 'DWGOUT'], 'DWG'],
  [['OPEN', 'DXFOUT'], 'DXF'],
  [['HATCH'], 'TARAMA'], [['MLEADER'], 'LEADER'], [['TEXT', 'MTEXT'], 'METIN'], [['DIST'], 'MESAFE'], [['UNITS'], 'BIRIM'], [['SCALE'], 'OLCEK'], [['OPTIONS'], 'AYAR AYARLAR'],
  [['XATTACH', 'IMAGEATTACH', 'PDFATTACH'], 'ATTACH ALTLIKEKLE MIMARI'],
].map(([cmds, words]) => Object.freeze({ cmds: Object.freeze(cmds), words: Object.freeze(words.split(' ')) })));

const BY_WORD = new Map(WORD_HINTS.flatMap((x) => x.words.map((w) => [foldTr(w), x.cmds])));
/** Yazılan ad bir iş / nesne adıysa o işi yapan komutlar; değilse [] */
export const wordHint = (typed) => BY_WORD.get(foldTr(String(typed ?? '').trim().replace(/^[_.]+/, ''))) || [];

/** Komut araması: gündelik sözcük ("priz", "kaçak akım") yazıldıysa o işi yapan komutlar öne alınır. entries: [{primary}], results: [{entry}] */
export function hintFirst(entries, results, q, resolve, filter = null) {
  const cmds = wordHint(String(q ?? '').replace(/\s+/g, '')), ids = new Set();
  const first = cmds.map((c) => entries.find((e) => resolve(e.primary) === resolve(c))).filter((e) => e && !ids.has(e) && (!filter || filter(e)) && ids.add(e)).map((entry) => ({ entry, score: 1e6 }));
  return first.length ? [...first, ...results.filter((r) => !ids.has(r.entry))] : results;
}

/** Komutun iç adı → arama sözcükleri (öneri listesi). resolve: editor.js resolveCommand */
export function hintWords(resolve) {
  const m = new Map();
  for (const { cmds, words } of WORD_HINTS) for (const c of cmds) { const k = resolve(c); m.set(k, [m.get(k), ...words].filter(Boolean).join(' ')); }
  return m;
}
