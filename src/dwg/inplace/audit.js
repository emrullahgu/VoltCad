// DWG yerinde kayıt (Ü2.6) — açılış denetimi: LibreDWG dönüştürücüsünün bildirmediği varlık özellikleri.
// Dönüştürücü LINE kalınlığını (thickness), ByBlock / Continuous çizgi tipi bayrağını, çizim stilini, malzemeyi, gölge ve görsel stil
// ayarlarını varlık nesnesine koymaz. Bu varlığın kopyası (COPY, OFFSET, TRIM, EXPLODE…) ya da kayıttan sonra geri alınan silinmiş
// hâli yerinde yeni LINE olarak yazılırsa bu özellikler sessizce kaybolurdu. Bu yüzden özgün kayıt açılışta okunur; sade olmayan
// varlık RAW_KEY alanıyla damgalanır. Damga kopyalarla birlikte taşınır ve plan.js damgalı varlığın eklenmesini reddeder.
// Var olan varlığın kendisi için damga engel değildir (kaydı bayt bayt korunur / yalnız uç noktası değişir).
// Saf modül. Testler: tests/dwg-inplace-fix2.test.js
import { BitReader } from '../bits.js';
import { T } from '../r2000spec.js';
import { InplaceR2000 } from './edit.js';
import { InplaceR2010, R2010_VERSIONS } from './r2010edit.js';
import { parseRecord2010, entityCommon2010, readLine2010 } from './r2010obj.js';
import { RAW_KEY } from './source.js';


const flat = (x) => !x || (!x.x && !x.y && x.z === 1);

/** Kayıttaki sade olmayan özellikler. c: ortak veri, line: LINE verisi | null, lineType: dönüştürücünün bildirdiği çizgi tipi */
function oddities(c, line, lineType) {
  const out = [];
  if (Array.isArray(c.eed) ? c.eed.length : c.eed) out.push('XDATA');
  if (c.numReactors) out.push('reactors');
  if (c.noXdic === undefined ? c.xdic : !c.noXdic) out.push('xdictionary');
  if (c.picture) out.push('preview');
  if (c.ltflags && (!lineType || c.ltflags !== 3)) out.push('linetype'); // 1 ByBlock, 2 Continuous: ad açılışta bayraktan konur (hardened.js), kayıt yine sade değildir
  if (c.psflags) out.push('plotstyle');
  if (c.mflags) out.push('material');
  if (c.shadow) out.push('shadow');
  if (c.fullVs || c.faceVs || c.edgeVs) out.push('visualstyle');
  if (c.ds) out.push('binary data');
  if ((c.cflags || 0) & 0x40) out.push('color book');
  if (line?.thickness) out.push('thickness');
  if (line && !flat(line.extrusion)) out.push('extrusion');
  return out;
}

/**
 * DWG'den okunan varlıkları özgün kayıtlarıyla karşılaştırıp damgala (yerinde). Kaydı okunamayan varlık da damgalanır ('?').
 * Oturum hiç açılamazsa damgalama yapılmaz: aynı oturum kayıtta da açılamayacağından o dosyaya zaten yazılamaz.
 * @param {Uint8Array} bytes özgün DWG
 * @param {Iterable<object[]>} lists varlık dizileri (model uzayı, blok tanımları)
 * @returns {number} damgalanan varlık sayısı
 */
export function stampRaw(bytes, lists) {
  let v = ''; for (let i = 0; i < 6; i++) v += String.fromCharCode(bytes[i]);
  let read;
  if (v === 'AC1015') {
    const s = new InplaceR2000(bytes);
    read = (h) => { const i = s.open(h); return i.o ? { c: i.o, line: i.type === T.LINE ? i.o : null } : null; };
  } else if (R2010_VERSIONS.includes(v)) {
    const s = new InplaceR2010(bytes);
    read = (h) => {
      const { b, at } = s.cur(h); const p = parseRecord2010(b, at);
      if (p.type === T.LINE) { const l = readLine2010(b, at, v); return { c: l.c, line: l }; }
      return { c: entityCommon2010(new BitReader(b, p.afterHandleBit), v), line: null };
    };
  } else return 0;
  let n = 0;
  for (const list of lists) {
    for (const e of list || []) {
      if (!e || typeof e !== 'object') continue;
      let odd;
      try { const r = read(parseInt(e.handle, 16)); odd = r ? oddities(r.c, r.line, e.lineType) : ['?']; } catch { odd = ['?']; }
      if (odd.length) { e[RAW_KEY] = odd.join(', '); n++; }
    }
  }
  return n;
}
