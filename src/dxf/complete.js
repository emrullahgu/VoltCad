// DXF eksiksizlik denetimi (r6 bozuk-dosya). DXF'te sağlama toplamı yoktur; tek karakteri bozulmuş bir tutamaç, alt sınıf adı ya da
// kayıt adı LibreDWG'nin o nesneyi, bazen de ardındaki bütün bölümü SESSİZCE atlamasına yol açar. Burada dosyadaki nesne, katman ve
// blok kayıtları sayılır, okuyucunun kurduğu nesnelerle karşılaştırılır. Yalnız AutoCAD'in kendi nesneleri sayılır: eklenti nesneleri
// (CLASSES'ta bildirilen ya da tanınmayan adlar) ayrı yoldan korunur ve bildirilir (src/dxfpass.js, src/proxy).
// Belge: docs/features/bozuk-dosya.md · Sınamalar: tests/dxf-repair.test.js

import { LONG, chunkEnd, isUtf8 } from './repair.js';

/** DXF adı → LibreDWG tür adı deseni aynı olanlar; ölçü ve çoklu çizgi türleri LibreDWG'de alt türlere ayrılır */
const CORE = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'POLYLINE', 'SPLINE', 'ELLIPSE', 'HATCH', 'SOLID', 'TRACE', '3DFACE', 'RAY', 'XLINE', 'INSERT', 'DIMENSION',
  'LEADER', 'ATTDEF', 'MLINE', 'TOLERANCE', '3DSOLID', 'REGION', 'BODY', 'SHAPE', 'IMAGE', 'WIPEOUT']);
/** Dönüştürücünün bire bir aynı adla verdiği türler: sahibi (bloğu) kaybolan nesne okunur ama hiçbir blokta görünmez */
const PLAIN = new Set(['LINE', 'CIRCLE', 'ARC', 'POINT', 'TEXT', 'MTEXT', 'LWPOLYLINE', 'SPLINE', 'ELLIPSE', 'HATCH', 'SOLID', 'INSERT']);
/** Dönüştürülmüş çizimde bir bloğa bağlı PLAIN nesne sayısı (model ve kâğıt uzayı da bloktur) */
export function placedPlain(db) {
  let n = 0;
  for (const b of db?.tables?.BLOCK_RECORD?.entries || []) for (const e of b.entities || []) if (PLAIN.has(e?.type)) n++;
  return n;
}
/** Sahibi bir üst nesne olan ya da kapanış bildiren kayıtlar */
const CHILD = new Set(['VERTEX', 'ATTRIB', 'SEQEND', 'ENDSEC', 'EOF']);
const hex = (s) => s.replace(/^0+(?=.)/, '').toUpperCase();
const SPACE = /^[*$](MODEL|PAPER)_SPACE/i;
/** Dönüştürülmüş çizimdeki blok tanımı sayısı (model / kâğıt uzayı dışında): tanımı kaybolan bloğun nesneleri çizime dağılır */
export const definedBlocks = (db) => (db?.tables?.BLOCK_RECORD?.entries || []).filter((b) => !SPACE.test(b.name || '')).length;
/** Okuyucu tür adı → DXF adı (sayılmıyorsa '') */
export function coreType(t) {
  if (/^DIMENSION_/.test(t)) return 'DIMENSION';
  if (/^POLYLINE_/.test(t)) return 'POLYLINE';
  if (t === 'MINSERT') return 'INSERT';
  if (t === '_3DFACE' || t === '_3DSOLID') return t.slice(1);
  return CORE.has(t) ? t : '';
}

/** Sayılan öteki tanımlar: yazı, ölçü ve çizgi tipi stilleri (ada göre) */
const STYLES = ['STYLE', 'DIMSTYLE', 'LTYPE'];
/** Metin DXF'teki kayıtlar: {ents: nesne sayısı (ENTITIES + BLOCKS), plain: bunların PLAIN olanları, layers: katman adı sayısı, blocks: blok sayısı, defs: uzay blokları dışındaki farklı blok adı, visual: VISUALSTYLE kayıtlarının [baş, son) yerleri, long: okuyucunun tamponuna sığmayan değerlerin atılacak [baş, son) kuyrukları, owners: sahibi düzeltilecek nesneler [baş, son, metin], newLayers: tabloda olmayan katmanların kayıtları [yer, yer, baytlar], badOwners: bunlardan tanımsız bir sahibi gösterenlerin sayısı, codepageAt: eksik $DWGCODEPAGE'in ekleneceği yer (0: gerekmez), codepage: R2007+ dosyada UTF8 yazılacak kod sayfası değeri [baş, son, metin], styles: {STYLE, DIMSTYLE, LTYPE}, layouts} */
export function dxfRecords(b) {
  let ents = 0, plain = 0, blocks = 0, layouts = 0, style = null, sec = '', vs0 = -1, verAt = 0, cp = false, cpAt = null, ver = false, def = false, prev = false, want = false, layer = false, at = 0;
  const visual = [], long = [], layers = new Set(), defs = new Set(), names = Object.fromEntries(STYLES.map((k) => [k, new Set()])), n = b.length;
  const str = (s, e) => { while (s < e && b[s] <= 32) s++; while (e > s && b[e - 1] <= 32) e--; let r = ''; if (e - s < 256) for (; s < e; s++) r += String.fromCharCode(b[s]); return r; };
  // Nesnenin yazdığı katman LAYER tablosunda yoksa (tablosuz basit DXF'lerde olağan) LibreDWG nesneyi sessizce "0" katmanına koyar; AutoCAD katmanı oluşturur
  const used = new Map(); let own8 = false, tblEnd = 0, secEnd = 0, before = 0, inLayers = false, secAt = 0;
  const crEnd = (s, e) => (e > s && b[e - 1] === 13 ? e - 1 : e);
  // Nesnenin sahibi (330: BLOCK_RECORD tutamacı). R2000+ dosyada bu grup yazılmamışsa LibreDWG blok içeriğini model uzayına döker, tanımsız bir
  // tutamaçsa nesneyi hiçbir yere koymaz. AutoCAD kaydın dosyadaki yerine bakar: doğru sahip aynı kuralla bulunur.
  const owners = [], spaces = new Map(), known = new Map(); let badOwners = 0, r2000 = false, space = '', recH = '', isRec = false, ent = null;
  const closeEnt = () => {
    const e = ent; ent = null;
    if (e?.name && known.has(e.own) && !spaces.has(e.space) && !SPACE.test(e.space)) { // uzay bloğunun adı bozuk: tablodaki adı yazılır
      const [s, t] = known.get(e.own), nm = str(s, t); if (SPACE.test(nm)) { badOwners++; owners.push([...e.name, nm]); space = nm.toUpperCase(); }
    }
    if (!e || known.has(e.own)) return;
    const h = spaces.get(e.space ?? (e.paper ? '*PAPER_SPACE' : '*MODEL_SPACE')); if (!h) return;
    if (e.own && e.own !== '0') badOwners++;
    owners.push(e.at ? [e.at[0], e.at[1], h] : [e.after, e.after, '330\r\n' + h + '\r\n']);
  };
  const line = () => { const s = at; let e = b.indexOf(10, at); if (e < 0) e = n; at = e + 1; return [s, e]; };
  while (at < n) {
    const [cs, ce] = line(); if (at >= n) break;
    let c0 = cs; while (c0 < ce && b[c0] <= 32) c0++;
    let c1 = ce; while (c1 > c0 && b[c1 - 1] <= 32) c1--;
    const [vs, ve] = line();
    if (ve - vs > LONG) long.push([chunkEnd(b, vs, ve, LONG), crEnd(vs, ve)]);
    if (ent && c1 - c0 > 1) { // 102 grubu (tepkiler, uzantı sözlüğü) içindeki 330 sahip değildir
      if (c1 - c0 === 3 && b[c0] === 49 && b[c0 + 1] === 48 && b[c0 + 2] === 50) ent.group = str(vs, ve).startsWith('{');
      else if (c1 - c0 === 3 && b[c0] === 49 && b[c0 + 1] === 48 && b[c0 + 2] === 48) ent.marked = true;
      else if (c1 - c0 === 3 && !ent.marked && !ent.group && !ent.at && b[c0] === 51 && b[c0 + 1] === 51 && b[c0 + 2] === 48) { ent.own = hex(str(vs, ve)); ent.at = [vs, crEnd(vs, ve)]; }
      else if (c1 - c0 === 2 && b[c0] === 54 && b[c0 + 1] === 55) ent.paper = str(vs, ve) === '1';
    }
    if (c1 - c0 !== 1) continue; // yalnız 0 ve 2 (başlıkta 9 ve 1) kodları gerekir
    if (sec === 'HEADER') {
      if (b[c0] === 57) { const v = str(vs, ve); ver = v === '$ACADVER'; cpAt &&= cpAt.length ? cpAt : null; if (v === '$DWGCODEPAGE') { cp = true; cpAt = []; } }
      else if (b[c0] === 51 && cpAt && !cpAt.length) cpAt = [vs, crEnd(vs, ve), 'UTF8'];
      else if (b[c0] === 49 && ver) { ver = false; r2000 = /^AC10(1[2-9]|[23]\d)$/.test(str(vs, ve)); if (/^AC10(2[1-9]|3\d)$/.test(str(vs, ve)) && at <= n) verAt = at; }
    }
    if (b[c0] === 48) {
      const v = str(vs, ve); if (ent) closeEnt(); isRec = r2000 && sec === 'TABLES' && v === 'BLOCK_RECORD'; recH = '';
      if (sec === 'BLOCKS' && v === 'BLOCK') space = '';
      own8 = sec === 'BLOCKS' || sec === 'ENTITIES'; if (layer || (sec === 'TABLES' && v === 'LAYER')) inLayers = true;
      if (v === 'ENDTAB') { if (inLayers) tblEnd = cs; inLayers = false; } else if (v === 'ENDSEC' && sec === 'TABLES') secEnd = cs; else if (v === 'SECTION') secAt = cs;
      if (spaces.size && (sec === 'BLOCKS' || sec === 'ENTITIES') && !CHILD.has(v)) ent = { own: '', at: null, after: at, space: sec === 'BLOCKS' ? space : null, paper: false, group: false, marked: false };
      if (vs0 >= 0) { visual.push([vs0, cs]); vs0 = -1; } if (v === 'VISUALSTYLE') vs0 = cs; prev = v === 'SECTION'; def = false; layer = sec === 'TABLES' && v === 'LAYER'; style = sec === 'TABLES' && STYLES.includes(v) ? names[v] : null;
      if (v === 'ENDSEC') sec = ''; else if (v === 'EOF') break;
      else if (sec === 'OBJECTS' && v === 'LAYOUT') layouts++;
      else if (sec === 'BLOCKS' && v === 'BLOCK') { blocks++; def = true; }
      else if ((sec === 'ENTITIES' || sec === 'BLOCKS') && CORE.has(v)) { ents++; if (PLAIN.has(v)) plain++; }
    } else if (b[c0] === 50) {
      if (prev) { sec = str(vs, ve); prev = false; if (!before && (sec === 'BLOCKS' || sec === 'ENTITIES')) before = secAt; } else if (layer) { layers.add(str(vs, ve).toUpperCase()); layer = false; }
      else if (isRec) { spaces.set(str(vs, ve).toUpperCase(), recH); if (recH) known.set(recH, [vs, ve]); isRec = false; }
      else if (def) { const nm = str(vs, ve).toUpperCase(); space = nm; if (ent) { ent.space = nm; ent.name = [vs, crEnd(vs, ve)]; } if (nm && !SPACE.test(nm)) defs.add(nm); def = false; }
      else if (style) { const nm = str(vs, ve).toUpperCase(); if (nm) style.add(nm); style = null; }
    } else if (b[c0] === 56) { if (own8) { own8 = false; const k = str(vs, ve).toUpperCase(); if (k && !used.has(k)) used.set(k, [vs, crEnd(vs, ve)]); }
    } else if (b[c0] === 53) { if (isRec) recH = hex(str(vs, ve)); else if (ent && !ent.marked) ent.after = at; }
  }
  const lost = [...used].filter(([k]) => k !== '0' && !layers.has(k)).map(([, x]) => x), newLayers = [];
  if (lost.length) {
    const rec = (nm) => { let s = '0\r\nLAYER\r\n'; if (r2000) s += '100\r\nAcDbSymbolTableRecord\r\n100\r\nAcDbLayerTableRecord\r\n'; return s + '2\r\n' + nm + '\r\n70\r\n0\r\n62\r\n7\r\n6\r\nCONTINUOUS\r\n'; };
    let s = [...(layers.has('0') ? [] : ['0']), ...lost.map(([x, y]) => { let r = ''; for (let i = x; i < y; i++) r += String.fromCharCode(b[i]); return r.trim(); })].map(rec).join('');
    if (!tblEnd) s = '0\r\nTABLE\r\n2\r\nLAYER\r\n70\r\n' + (lost.length + 1) + '\r\n' + s + '0\r\nENDTAB\r\n';
    if (!tblEnd && !secEnd) s = '0\r\nSECTION\r\n2\r\nTABLES\r\n' + s + '0\r\nENDSEC\r\n';
    const p = tblEnd || secEnd || before; if (p || !secEnd) newLayers.push([p, p, Uint8Array.from(s, (c) => c.charCodeAt(0))]);
  }
  const utf = verAt > 0 && isUtf8(b);
  return { codepageAt: cp ? 0 : verAt, codepage: utf && cpAt?.length ? [cpAt] : [], utf, ents, plain, layers: layers.size, blocks, defs: defs.size, layouts, visual, long, owners, badOwners, newLayers, styles: Object.fromEntries(STYLES.map((k) => [k, names[k].size])) };
}

/**
 * Yalnız LibreDWG'ye verilen kopya (geçiş verisi ve kaynak belge asıl metinden okunur); gerekmiyorsa b'nin kendisi:
 *   - Görsel stil kayıtları çıkarılır: LibreDWG'nin özellik döngüsü alan sırası bozuk kayıtta (sayım alanı eksik, 176 beklenmedik yerde)
 *     hiç ilerlemeden sonsuza dek döner. VoltCAD okuyucunun kurduğu görsel stili kullanmaz.
 *   - R2007+ dosyada $DWGCODEPAGE yoksa eklenir (içerik zaten UTF-8, değeri önemsiz): yokken bütün adlar bozuk çözülüyor, model uzayı
 *     tanınmıyor ve çizim uyarısız BOŞ açılıyordu.
 *   - R2007+ dosyada yazılar UTF-8'dir, $DWGCODEPAGE (ANSI_1254…) yalnız bilgidir; dönüştürücü yine de ona göre çözüyor, Türkçe katman, blok
 *     ve yazılar bozuk geliyordu ("Işık" → "IÅŸÄ±k"). İçerik gerçekten UTF-8 ise kopyada kod sayfası UTF8 yazılır.
 *   - Nesnelerin kullandığı ama tabloda olmayan katmanlar eklenir (dxfRecords newLayers): yoksa hepsi "0" katmanına düşüyordu.
 *   - Sahibi yazılmamış / tanımsız nesneye, dosyadaki yerine göre sahibi yazılır (dxfRecords owners).
 *   - Okuyucunun satır tamponuna (4 KB) sığmayan değerin sonu atılır: 4095. bayttan sonra değer sessizce boş okunuyor, daha uzununda ise
 *     ardındaki bütün nesneler kayboluyordu. Çağıran bildirir (uzun MTEXT kayıpsız bölünür: src/dxf/repair.js).
 */
export function readerCopy(b, { visual = [], long = [], owners = [], newLayers = [], codepage = [], utf = false, codepageAt = 0 } = {}) {
  if (!visual.length && !long.length && !owners.length && !newLayers.length && !codepage.length && !codepageAt) return b;
  const enc = new TextEncoder(), cache = new Map(), bytes = (x) => { let u = cache.get(x); if (!u) cache.set(x, u = enc.encode(x)); return u; };
  const edits = [...(codepageAt ? [[codepageAt, codepageAt, ['  9', '$DWGCODEPAGE', '  3', utf ? 'UTF8' : 'ANSI_1252', ''].join('\r\n')]] : []), ...visual, ...long, ...owners, ...newLayers, ...codepage].sort((x, y) => x[0] - y[0]);
  const parts = []; let p = 0;
  for (const [x, y, add] of edits) if (x >= p) { parts.push(b.subarray(p, x)); if (add) parts.push(typeof add === 'string' ? bytes(add) : add); p = y; }
  parts.push(b.subarray(p));
  const out = new Uint8Array(parts.reduce((k, x) => k + x.length, 0)); let o = 0;
  for (const x of parts) { out.set(x, o); o += x.length; }
  return out;
}

/** Okuyucunun kurduğu nesneler (dwg_free'den önce) */
export function readRecords(lib, ptr, types) {
  const inv = readRecords.inv ??= (() => { const m = new Map(); for (const k of Object.keys(types)) if (typeof types[k] === 'number' && !m.has(types[k])) m.set(types[k], k.replace('DWG_TYPE_', '')); return m; })();
  let ents = 0, layers = 0, blocks = 0, layouts = 0; const styles = { STYLE: 0, DIMSTYLE: 0, LTYPE: 0 }; const N = lib.dwg_get_num_objects(ptr);
  for (let i = 0; i < N; i++) {
    const t = inv.get(lib.dwg_object_get_fixedtype(lib.dwg_get_object(ptr, i)) & 0xFFFF);
    if (!t) continue;
    if (t === 'LAYER') layers++; else if (t === 'BLOCK') blocks++; else if (t === 'LAYOUT') layouts++; else if (Object.hasOwn(styles, t)) styles[t]++; else if (coreType(t)) ents++;
  }
  return { ents, layers, blocks, layouts, styles };
}

/** Dosyada olup okunmayan kayıt sayısı; 0: eksiksiz */
export const missingRecords = (inFile, read) => Math.max(0, inFile.ents - read.ents) + Math.max(0, inFile.layers - read.layers) + Math.max(0, inFile.blocks - read.blocks)
  + Math.max(0, (inFile.layouts || 0) - (read.layouts ?? Infinity)) + STYLES.reduce((n, k) => n + Math.max(0, (inFile.styles?.[k] || 0) - (read.styles?.[k] ?? Infinity)), 0);
