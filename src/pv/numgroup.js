// Binlik ayraçlı sayı (482.000,92 ya da 482,000.92): nokta dosyasında okunmaz, aynı dosyadaki "1.000" bin mi bir mi, tek başına bilinemez.
// Koordinat içe aktarma (src/pdfimport.js) ve ARAZIOKU (src/pv/terrainio.js) aynı kuralı ve aynı metni kullanır.
import { t } from '../i18n.js';

export const grouped = (s) => /^[-+]?\d{1,3}(?:(?:\.\d{3})+,\d+|(?:,\d{3})+\.\d+|(?:\.\d{3}){2,}|(?:,\d{3}){2,})$/.test(s ?? '');
export const groupedWhy = () => t('sayılarda binlik ayracı var: Excel\'de sütunların sayı biçiminden binlik ayracını kaldırıp dosyayı yeniden kaydedin (482000,92 gibi)');
const unsureWhy = (s) => t('"{v}" binlik mi ondalık mı, dosyadan anlaşılamıyor: binlikse {a}, ondalıksa {b} yazın', { v: s, a: s.replace(/[.,]/, ''), b: `${s}0` });

const other = { '.': ',', ',': '.' };
/** "1.100": tek ayraç ve üç basamak, iki türlü okunur → ayraç; değilse '' */
const either = (s) => /^[-+]?[1-9]\d{0,2}([.,])\d{3}$/.exec(s ?? '')?.[1] ?? '';
/** Tek anlamlı ondalık işareti ("482000,91" → ','; binlik nokta taşıyan "1.000,21" de ',' demektir); yoksa '' */
function decimalOf(s) {
  if (!s || either(s)) return '';
  if (grouped(s)) return s.includes('.') && s.includes(',') ? /[.,](?=\d+$)/.exec(s)[0] : other[/[.,]/.exec(s)[0]];
  return /^[-+]?\d+([.,])\d+(?:[eE][-+]?\d+)?$/.exec(s)?.[1] ?? '';
}
/** Binlik ayraçlı sayının değeri ("482.000,92" → 482000.92), değilse null: yalnız hangi sütunun koordinat olduğunu bulmak içindir, satır yine alınmaz */
export const groupedValue = (s) => { if (!grouped(s)) return null; const d = decimalOf(s); return +s.split(other[d]).join('').replace(d, '.'); };
const inTm = (v) => v >= 3.9e6 && v <= 4.7e6, inEast = (v) => (v >= 1e5 && v <= 9e5) || (v >= 1e7 && v < 1e8 && v % 1e6 >= 1e5 && v % 1e6 <= 9e5);
/** Yan yana iki sayı TM sağa ve yukarı değeri mi (sırası fark etmez): "482000;4420000;951" satırında ilk sayı nokta numarası değildir */
export const tmPair = (a, b) => (inEast(a) && inTm(b)) || (inTm(a) && inEast(b));
/** Hem boşluk hem virgül taşıyan satırı virgül mü böler: daha çok sayı verir ve boşlukla bölünce "4,419,999.50" gibi tek sayı parçalanmış olmaz. count: hücrelerdeki sayı adedi */
export const commaWins = (space, comma, count) => comma.length > 1 && !space.some(grouped) && count(comma) > count(space);
/** Sayı alanına yazılan "1.250": bin mi, bir mi belli değilse söylenecek cümle; değilse '' */
export const fieldWhy = (s) => { s = String(s ?? '').trim(); return either(s) ? t('"{v}" binlik mi ondalık mı belli değil: {a} ya da {b} yazın', { v: s, a: s.replace(/[.,]/, ''), b: `${s}0` }) : grouped(s) ? t('"{v}" sayısını binlik ayracı olmadan yazın', { v: s }) : ''; };
const one = (S) => (S.size === 1 ? [...S][0] : '');

/**
 * İki türlü okunabilen sayılar ("1.100") için bütün dosyaya bakar: önce kendi sütunu, sonra öteki koordinatlar.
 * @param {string[][]} rows satırların [sağa, yukarı, kot] hücreleri (yazıldığı gibi)
 * @param {number} zMax dosya biriminde olanaklı en büyük kot; binlik okunuşu bunu aşan kot sütunu ondalıklıdır
 * @returns {{why: (row: string[]) => string|null, note: string}} why: satırın alınmama nedeni; note: işareti belirsiz ama her
 *   koordinatı noktalı ya da virgüllü dosya ondalık okundu
 */
export function decimalJudge(rows, zMax = Infinity) {
  const cols = [0, 1, 2].map((c) => {
    const S = new Set();
    for (const r of rows) {
      const d = decimalOf(r[c]), e = either(r[c]);
      if (d) S.add(d);
      if (e && c === 2 && Math.abs(+r[c].replace(/[.,]/, '')) >= zMax) S.add(e);
    }
    return S;
  });
  const file = new Set(cols.flatMap((q) => [...q]));
  // "1,413" ile aynı sütunda "978": binlik virgüllü tam sayılar da böyle yazılır, ondalık sayılmaz
  const whole = [0, 1, 2].some((c) => rows.some((r) => either(r[c]) === ',') && rows.some((r) => /^[-+]?[1-9]\d\d$/.test(r[c] ?? '')));
  // hiçbir yerde kesin işaret yok: "482000;4420000;1.100" bilinemez; "10.123 20.456 1.100" (her koordinat noktalı) ondalıktır
  const dotted = !file.size && rows.every((r) => either(r[0]) === '.' && either(r[1]) === '.' && either(r[2]) !== ',');
  const why = (r) => {
    for (let c = 0; c < 3; c++) {
      const e = either(r[c]); if (!e) continue;
      const sure = cols[c].size ? one(cols[c]) : one(file);
      if (sure === e) continue;
      if (sure) return groupedWhy();
      if (file.size || whole || (e === '.' && !dotted)) return unsureWhy(r[c]); // virgül Türkçe dosyada ondalıktır
    }
    return null;
  };
  const s = dotted && rows.length ? rows[0][0] : !file.size && !whole ? rows.flat().find((v) => either(v) === ',') ?? '' : '';
  return { why, note: s ? t('"{v}" gibi sayılar ondalıklı okundu ({a} değil)', { v: s, a: s.replace(/[.,]/, '') }) : '' };
}

/** COORDIN iletisi: alınmayan satırların numaraları (ilk 5) ve nokta adları, neden başına bir cümle. rows: importPoints badRows */
export function lostRows(rows) {
  const g = groupedWhy(), say = (L) => L.length && t('{n} satır alınmadı — satır {list}: {why}', { n: L.length, list: L.slice(0, 5).map((r) => r.line + (r.no ? ` (${r.no})` : '')).join(', ') + (L.length > 5 ? ', …' : ''), why: L[0].why });
  return [rows.filter((r) => r.why === g), rows.filter((r) => r.why !== g)].map(say).filter(Boolean).join('. ');
}
