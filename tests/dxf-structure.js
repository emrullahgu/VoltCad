// DXF yapı denetçisi (test aracı). Yazıcının ve LibreDWG'nin kodunu kullanmaz: dosyayı bayttan kendi okur ve AutoCAD'in dosyayı
// reddetmesine / onarmasına yol açan yapı hatalarını arar. AutoCAD'in yerini tutmaz (docs/features/dxf-surumleri.md).
const SECTIONS = ['HEADER', 'CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'];
const TABLES = ['VPORT', 'LTYPE', 'LAYER', 'STYLE', 'VIEW', 'UCS', 'APPID', 'DIMSTYLE', 'BLOCK_RECORD'];
const BUILTIN_OBJECTS = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT', 'ACDBPLACEHOLDER', 'LAYOUT', 'MLINESTYLE', 'GROUP', 'XRECORD', 'PLOTSETTINGS', 'ACAD_PROXY_OBJECT']);
const BUILTIN_ENTS = new Set('3DFACE 3DSOLID ACAD_PROXY_ENTITY ARC ATTDEF ATTRIB BODY CIRCLE DIMENSION ELLIPSE HATCH INSERT LEADER LINE LWPOLYLINE MLINE MTEXT OLEFRAME OLE2FRAME POINT POLYLINE RAY REGION SEQEND SHAPE SOLID SPLINE TEXT TOLERANCE TRACE VERTEX VIEWPORT XLINE BLOCK ENDBLK'.split(' '));
const MARK = { LINE: 'AcDbLine', CIRCLE: 'AcDbCircle', ARC: 'AcDbArc', LWPOLYLINE: 'AcDbPolyline', TEXT: 'AcDbText', MTEXT: 'AcDbMText', HATCH: 'AcDbHatch', DIMENSION: 'AcDbDimension', INSERT: 'AcDbBlockReference', ELLIPSE: 'AcDbEllipse', SPLINE: 'AcDbSpline', IMAGE: 'AcDbRasterImage', VIEWPORT: 'AcDbViewport', ATTRIB: 'AcDbAttribute', ATTDEF: 'AcDbAttributeDefinition', '3DSOLID': 'AcDb3dSolid', LEADER: 'AcDbLeader', POINT: 'AcDbPoint' };
const PTR = (c) => (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481 || c === 1005;
const INT16 = (c) => (c >= 60 && c <= 79) || (c >= 170 && c <= 179) || (c >= 270 && c <= 289) || (c >= 370 && c <= 389) || (c >= 400 && c <= 409);
const NUM = (c) => (c >= 10 && c <= 59) || INT16(c) || (c >= 90 && c <= 99) || (c >= 110 && c <= 149) || (c >= 210 && c <= 239) || (c >= 290 && c <= 299) || (c >= 420 && c <= 429) || (c >= 440 && c <= 469) || (c >= 1010 && c <= 1071);

/** @returns {{errors: string[], recs: Array, header: Map, version: string}} */
export function checkDxf(bytes) {
  const errors = [], bad = (m) => { if (errors.length < 60) errors.push(m); };
  const isUtf = (v) => v >= 'AC1021';
  let text;
  const ascii = new TextDecoder('latin1').decode(bytes), version = /\$ACADVER\r?\n\s*1\r?\n(AC\d{4})/.exec(ascii)?.[1] || '';
  if (isUtf(version)) { try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { bad('UTF-8 değil'); text = ascii; } } else { text = ascii; if (/[^\x00-\x7f]/.test(ascii)) bad('AC1018 içinde ASCII dışı bayt'); } // eslint-disable-line no-control-regex
  const lines = text.split('\r\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length % 2) bad('tek sayıda satır');
  if (/[^\r]\n|\r[^\n]/.test(text)) bad('CRLF dışı satır sonu');
  const recs = []; let cur = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (!/^\s*-?\d+$/.test(lines[i])) { bad(`satır ${i + 1}: grup kodu değil "${lines[i].slice(0, 30)}"`); break; }
    const c = +lines[i], v = lines[i + 1];
    if (NUM(c) && !(v.trim() && Number.isFinite(+v))) bad(`satır ${i + 2}: ${c} sayı değil "${v.slice(0, 30)}"`);
    if (INT16(c) && Math.abs(+v) > 65535) bad(`satır ${i + 2}: ${c} 16 bit değil ${v}`);
    if ((c === 1 || c === 3 || (c >= 1000 && c <= 1003)) && new TextEncoder().encode(v).length > 2049) bad(`satır ${i + 2}: ${c} çok uzun`);
    if (c === 0) recs.push(cur = { t: v, p: [], line: i + 1 }); else if (cur) cur.p.push([c, v]); else bad('ilk grup 0 değil');
  }
  if (recs.at(-1)?.t !== 'EOF') bad('EOF yok');
  // bölümler
  const order = [], tables = [], header = new Map(), handles = new Map(), classes = new Map();
  let sec = '', table = null, layoutBlock = null;
  const get = (r, c) => r.p.find((q) => q[0] === c)?.[1];
  for (const r of recs) {
    if (r.t === 'SECTION') { sec = get(r, 2); order.push(sec); if (sec === 'HEADER') { let n = ''; for (const [c, v] of r.p) { if (c === 9) { n = v; header.set(n, []); } else header.get(n)?.push([c, v]); } } continue; }
    if (r.t === 'ENDSEC') { sec = ''; continue; }
    if (r.t === 'EOF') continue;
    r.sec = sec;
    if (!sec) { bad(`bölüm dışında ${r.t}`); continue; }
    if (sec === 'CLASSES') { if (r.t !== 'CLASS') bad('CLASSES içinde ' + r.t); if (classes.has(get(r, 1))) bad('çift CLASS ' + get(r, 1)); classes.set(get(r, 1), r); for (const c of [2, 3, 90, 91, 280, 281]) if (get(r, c) === undefined) bad(`CLASS ${get(r, 1)}: ${c} yok`); continue; }
    if (r.t === 'ENDTAB') { if (table && table.n !== +table.max && +table.max < table.n) bad(`${table.name}: ${table.n} kayıt, bildirilen ${table.max}`); table = null; continue; }
    const hc = r.t === 'DIMSTYLE' && sec === 'TABLES' ? 105 : 5, h = get(r, hc);
    let depth = 0; for (const [c, v] of r.p) if (c === 102) { if (v.startsWith('{')) depth++; else if (v === '}') depth--; if (depth < 0 || depth > 1) { bad(`${r.t} ${h}: 102 grubu dengesiz`); break; } }
    if (depth) bad(`${r.t} ${h}: 102 grubu kapanmadı`);
    if (!h || !/^[0-9A-F]+$/.test(h) || /^0/.test(h)) bad(`${r.t} (satır ${r.line}): tutamaç geçersiz "${h}"`);
    else if (handles.has(h)) bad(`çift tutamaç ${h}: ${handles.get(h).t} / ${r.t}`); else handles.set(h, r);
    r.h = h; r.subs = r.p.filter((q) => q[0] === 100).map((q) => q[1]);
    { let g = 0; for (const [c, v] of r.p) { if (c === 102) g = v !== '}' ? 1 : 0; else if (c === 330 && !g && r.owner === undefined) { r.owner = v; } else if (c === 100 && r.owner === undefined) break; } }
    if (sec === 'TABLES') {
      if (r.t === 'TABLE') { table = { name: get(r, 2), max: get(r, 70), n: 0, h }; tables.push(table.name); if (r.owner !== '0') bad(`TABLE ${table.name}: sahip ${r.owner}`); if (!r.subs.includes('AcDbSymbolTable')) bad('TABLE alt sınıfı yok'); continue; }
      if (!table || r.t !== table.name) bad(`${r.t} yanlış tabloda (${table?.name})`); else { table.n++; if (r.owner !== table.h) bad(`${r.t} ${h}: sahip ${r.owner} ≠ ${table.h}`); (table.names ||= new Set()); const n = String(get(r, 2)).toUpperCase(); if (r.t !== 'VPORT' && n && table.names.has(n)) bad(`${r.t}: çift ad ${n}`); table.names.add(n); (tables[table.name] ||= new Set()).add(n); }
      if (!r.subs.includes('AcDbSymbolTableRecord')) bad(`${r.t} ${h}: alt sınıf yok`);
    }
    if (sec === 'BLOCKS' || sec === 'ENTITIES') {
      if (!r.subs.includes('AcDbEntity')) bad(`${r.t} ${h}: AcDbEntity yok`);
      if (MARK[r.t] && !(r.t === '3DSOLID' && version < 'AC1021') && !r.subs.includes(MARK[r.t])) bad(`${r.t} ${h}: ${MARK[r.t]} yok`);
      if (r.t === 'BLOCK') layoutBlock = r; else if (r.t === 'ENDBLK') layoutBlock = null; else if (sec === 'BLOCKS') { if (!layoutBlock) bad(`${r.t} ${h}: blok dışında`); r.block = layoutBlock; }
    }
  }
  if (SECTIONS.some((s, i) => order[i] !== s)) bad('bölüm sırası ' + order.join(','));
  for (const t of TABLES) if (tables.filter((x) => x === t).length !== 1) bad(`${t} tablosu ${tables.filter((x) => x === t).length} kez`);
  const T = (n) => tables[n] || new Set();
  for (const n of ['*MODEL_SPACE', '*PAPER_SPACE']) if (!T('BLOCK_RECORD').has(n)) bad(n + ' yok');
  if (!T('LAYER').has('0')) bad('0 katmanı yok');
  for (const n of ['BYLAYER', 'BYBLOCK', 'CONTINUOUS']) if (!T('LTYPE').has(n)) bad(n + ' çizgi tipi yok');
  if (!T('APPID').has('ACAD')) bad('ACAD APPID yok');
  // tutamaç tavanı
  const seed = parseInt(header.get('$HANDSEED')?.[0][1] || '0', 16), max = Math.max(...[...handles.keys()].map((h) => parseInt(h, 16)));
  if (!(seed > max)) bad(`$HANDSEED ${seed.toString(16)} ≤ ${max.toString(16)}`);
  // başvurular
  const styles = T('STYLE'), nameOf = (v) => String(v).toUpperCase();
  for (const r of handles.values()) {
    if (r.owner && r.owner !== '0' && !handles.has(r.owner)) bad(`${r.t} ${r.h}: sahip ${r.owner} yok`);
    let app = '';
    for (const [c, v] of r.p) {
      if (c === 1001) { app = v; if (!T('APPID').has(nameOf(v))) bad(`${r.t} ${r.h}: APPID ${v} yok`); }
      if (PTR(c) && v !== '0' && !(app && c !== 1005) && !handles.has(v)) bad(`${r.t} ${r.h}: ${c} → ${v} yok`);
    }
    if (r.sec === 'OBJECTS') {
      if (!r.owner && r.t !== 'DICTIONARY') bad(`${r.t} ${r.h}: sahipsiz`);
      if (!BUILTIN_OBJECTS.has(r.t) && !classes.has(r.t)) bad(`nesne ${r.t}: CLASS yok`);
      if (r.t === 'DICTIONARY') { const k = r.p.filter((q) => q[0] === 3).map((q) => q[1]); if (new Set(k.map(nameOf)).size !== k.length) bad(`DICTIONARY ${r.h}: çift anahtar`); if (k.length !== r.p.filter((q) => q[0] === 350 || q[0] === 360).length) bad(`DICTIONARY ${r.h}: anahtar/değer sayısı`); }
      continue;
    }
    if (r.sec !== 'ENTITIES' && r.sec !== 'BLOCKS') continue;
    if (!BUILTIN_ENTS.has(r.t) && !classes.has(r.t)) bad(`varlık ${r.t}: CLASS yok`);
    const layer = get(r, 8); if (layer === undefined || !T('LAYER').has(nameOf(layer))) bad(`${r.t} ${r.h}: katman "${layer}" yok`);
    const x = r.p.findIndex((q) => q[0] >= 1000), body = x < 0 ? r.p : r.p.slice(0, x), v = (c) => body.find((q) => q[0] === c)?.[1];
    if (v(6) !== undefined && !T('LTYPE').has(nameOf(v(6)))) bad(`${r.t} ${r.h}: çizgi tipi ${v(6)} yok`);
    if (['TEXT', 'MTEXT', 'ATTRIB', 'ATTDEF'].includes(r.t) && v(7) !== undefined && !styles.has(nameOf(v(7)))) bad(`${r.t} ${r.h}: yazı stili ${v(7)} yok`);
    if ((r.t === 'INSERT' || r.t === 'DIMENSION') && v(2) && !T('BLOCK_RECORD').has(nameOf(v(2)))) bad(`${r.t} ${r.h}: blok ${v(2)} yok`);
    if (r.t === 'DIMENSION' && !T('DIMSTYLE').has(nameOf(v(3)))) bad(`DIMENSION ${r.h}: stil ${v(3)} yok`);
    if (r.t === 'LWPOLYLINE' && +v(90) !== body.filter((q) => q[0] === 10).length) bad(`LWPOLYLINE ${r.h}: 90 ≠ köşe sayısı`);
    if (version >= 'AC1024') { // R2010+: sürüm numarası alt sınıfın ilk grubu
      for (const [t, s] of [['ATTRIB', 'AcDbAttribute'], ['ATTDEF', 'AcDbAttributeDefinition'], ['DIMENSION', 'AcDbDimension']]) if (r.t === t) { const k = r.p.findIndex((q) => q[0] === 100 && q[1] === s); if (r.p[k + 1]?.[0] !== 280 || r.p[k + 1][1].trim() !== '0') bad(`${t} ${r.h}: sürüm grubu yok`); }
    }
    if (version >= 'AC1021' && r.t === '3DSOLID' && v(350) === undefined) bad(`3DSOLID ${r.h}: 350 yok`);
  }
  for (const r of recs) if (isUtf(version) && r.t !== '3DSOLID' && r.t !== 'REGION' && r.t !== 'BODY') for (const [c, v] of r.p) if (c < 1000 && /(?<!\\)\\U\+(?!00[01789]|007F|202[89]|D[89A-F]|FEFF|FFF)[0-9A-F]{4}/i.test(v)) { bad(`${r.t}: UTF-8 dosyada kaçış "${v.slice(0, 40)}"`); break; }
  if (isUtf(version)) for (const r of handles.values()) if (r.t === 'BLOCK_RECORD' && [70, 280, 281].some((c) => !r.p.some((q) => q[0] === c))) bad(`BLOCK_RECORD ${get(r, 2)}: 70/280/281 yok`);
  // blok çiftleri
  const nB = recs.filter((r) => r.t === 'BLOCK').length, nE = recs.filter((r) => r.t === 'ENDBLK').length;
  if (nB !== nE || nB !== T('BLOCK_RECORD').size) bad(`BLOCK ${nB} / ENDBLK ${nE} / BLOCK_RECORD ${T('BLOCK_RECORD').size}`);
  return { errors, recs, header, version, handles };
}
