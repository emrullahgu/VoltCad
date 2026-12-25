// XDATA dizgisine yazılan JSON (saf, bağımlılıksız). Kullanan: src/annoscale.js, src/dimassoc.js, src/mleader.js · testler: tests/r5-annotative.test.js
const uEsc = (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0');
/**
 * JSON.stringify, yalnız ASCII: ASCII dışı karakter \uXXXX olur (JSON.parse aynen çözer). "^J" ve "\U+0130" DXF kaçışıdır: metindeki
 * ^ ve \ de kodlanır, yoksa okuyucu JSON'u bozar ve kayıt atılır.
 */
export const asciiJson = (o) => JSON.stringify(o).replace(/\\[\s\S]|[\^\u007f-￿]/g, (m) => (m === '\\\\' ? uEsc('\\') : m[0] === '\\' ? m : uEsc(m)));
