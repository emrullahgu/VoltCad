// Ü3 birleşim incelemesi: dosya biçimi özelliklerinin hepsini tek çizimde toplayan sentetik eklemeler ve AutoCAD AUDIT benzeri denetim.
// augment(txt): herhangi bir DXF'e (samples/ ya da sentetik) resim, proxy, dinamik blok, sıra tablosu, pencere katmanı, adlı sayfa ayarı,
// açıklamalı bağlam, LEADER ve uzantı sözlüğü ekler. Tutamaçlar kaynağın en yüksek tutamacının üstünden verilir.
import * as F from '../proxy-fixtures.js';

export const pairsOf = (txt) => { const L = txt.replace(/\r?\n$/, '').split(/\r?\n/), o = []; for (let i = 0; i + 1 < L.length; i += 2) o.push([parseInt(L[i], 10), L[i + 1]]); return o; };
export const textOf = (P) => P.map(([c, v]) => `${String(c).padStart(3)}\r\n${v}`).join('\r\n') + '\r\n';
export const recsOf = (txt) => { const o = []; let sec = null; for (const p of pairsOf(txt)) { if (p[0] === 0) { const r = []; o.push(r); } const r = o[o.length - 1]; if (!r) continue; r.push(p); if (r.length === 2 && r[0][1].trim() === 'SECTION') sec = p[1].trim(); r.sec = sec; } return o; };
export const N = (h) => String(h ?? '').trim().toUpperCase().replace(/^0+(?=.)/, '');
export const typ = (r) => r[0][1].trim();
export const g = (r, c) => r.find((p) => p[0] === c)?.[1]?.trim();
/** Kaydın kendi tutamacı: ilk alt sınıf işaretinden önceki 5 (DIMSTYLE: 105) */
export const hOf = (r) => { if (['SECTION', 'ENDSEC', 'CLASS', 'EOF', 'ENDTAB'].includes(typ(r))) return null; for (const [c, v] of r.slice(1)) { if (typ(r) === 'DIMSTYLE' ? c === 105 : c === 5) return N(v); if (c === 100 && typ(r) !== 'DIMSTYLE') break; } return null; };
/** Sahip: 102 gruplarının dışındaki ilk 330 (ilk alt sınıftan önce) */
export const ownOf = (r) => { let q = false; for (const [c, v] of r.slice(1)) { if (c === 102) q = v.trim() !== '}'; else if (!q && c === 330) return N(v); else if (c === 100) break; } return null; };
export const xdOf = (r) => { const i = r.findIndex((p) => p[0] === 102 && p[1].trim() === '{ACAD_XDICTIONARY'); return i < 0 ? null : N(r[i + 1][1]); };
const DICT = new Set(['DICTIONARY', 'ACDBDICTIONARYWDFLT']);
const BUILTIN = new Set('LINE,CIRCLE,ARC,ELLIPSE,LWPOLYLINE,POLYLINE,VERTEX,SEQEND,SPLINE,POINT,SOLID,TRACE,3DFACE,TEXT,MTEXT,ATTDEF,ATTRIB,INSERT,DIMENSION,LEADER,TOLERANCE,HATCH,MLINE,XLINE,RAY,VIEWPORT,3DSOLID,REGION,BODY,OLE2FRAME,OLEFRAME,SHAPE,ACAD_PROXY_ENTITY,ACAD_PROXY_OBJECT,DICTIONARY,XRECORD,GROUP,MLINESTYLE,LAYOUT,PLOTSETTINGS,BLOCK,ENDBLK'.split(','));

/** Hata listesi (boş: tutarlı). Kaynakta zaten olan hatalar için base verilir. */
export function audit(txt, base = null) {
  const R = recsOf(txt), H = new Map(), err = [], E = (s) => err.push(s), hd = R[0] || [];
  const si = hd.findIndex((p) => p[1].trim() === '$HANDSEED'), seed = parseInt(hd[si + 1]?.[1], 16);
  const cls = new Set();
  for (const r of R) {
    if (typ(r) === 'CLASS') { const n = g(r, 1); if (cls.has(n)) E(`yinelenen CLASS ${n}`); cls.add(n); continue; }
    const h = hOf(r); if (!h) continue;
    if (H.has(h)) E(`yinelenen tutamaç ${h} (${typ(r)}, ${typ(H.get(h))})`);
    if (!(parseInt(h, 16) < seed)) E(`tohumun üstünde ${typ(r)} ${h}`);
    H.set(h, r);
  }
  const names = (t) => new Set(R.filter((r) => typ(r) === t && r.sec === 'TABLES').map((r) => g(r, 2)?.toUpperCase()));
  const BR = names('BLOCK_RECORD'), LA = names('LAYER'), ST = names('STYLE'), DS = names('DIMSTYLE'), LT = names('LTYPE'), AP = names('APPID');
  const blk = new Set(R.filter((r) => typ(r) === 'BLOCK').map((r) => g(r, 2)?.toUpperCase()));
  for (const n of BR) if (!blk.has(n)) E(`BLOCK yok: ${n}`);
  for (const n of blk) if (!BR.has(n)) E(`BLOCK_RECORD yok: ${n}`);
  for (const r of R) {
    const t = typ(r), h = hOf(r); if (['SECTION', 'ENDSEC', 'CLASS', 'EOF', 'ENDTAB', 'ACDSRECORD', 'ACDSSCHEMA'].includes(t) || r.sec === 'HEADER') continue;
    let xd = false;
    for (const [c, v] of r.slice(1)) {
      if (c === 1001) { xd = true; if (!AP.has(v.trim().toUpperCase())) E(`${t}: APPID yok ${v}`); }
      if ((c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 1005 && xd) { const q = N(v); if (q !== '0' && !H.has(q)) E(`${t} ${c} → ${q}`); }
    }
    if (h && ['ENTITIES', 'BLOCKS', 'OBJECTS'].includes(r.sec) && !BUILTIN.has(t) && !cls.has(t) && t !== 'ACDBDICTIONARYWDFLT') E(`CLASS yok: ${t}`);
    const x = xdOf(r);
    if (x) { const d = H.get(x); if (!d || !DICT.has(typ(d))) E(`${t} ${h}: uzantı sözlüğü ${x} sözlük değil`); else if (ownOf(d) !== h) E(`${t} ${h}: uzantı sözlüğünün sahibi ${ownOf(d)}`); }
    const o = ownOf(r), ow = o && H.get(o);
    if ((r.sec === 'ENTITIES' || r.sec === 'BLOCKS') && h) {
      if (!ow) { if (o !== null) E(`${t} ${h}: sahip ${o}`); } else if (['VERTEX', 'ATTRIB', 'SEQEND'].includes(t) ? !['POLYLINE', 'INSERT', 'BLOCK_RECORD'].includes(typ(ow)) : typ(ow) !== 'BLOCK_RECORD') E(`${t} ${h}: sahip türü ${typ(ow)}`);
      const L = g(r, 8); if (L && !LA.has(L.toUpperCase())) E(`${t}: katman yok ${L}`);
      const lt = g(r, 6); if (lt && t !== 'MLINE' && !LT.has(lt.toUpperCase()) && !/^by(layer|block)$/i.test(lt)) E(`${t}: çizgi tipi yok ${lt}`);
      if (t === 'INSERT' || /DIMENSION$/.test(t)) { const n = g(r, 2); if (n && !BR.has(n.toUpperCase())) E(`${t}: blok yok ${n}`); }
      if (/DIMENSION$|^LEADER$/.test(t)) { const n = g(r, 3); if (n && !DS.has(n.toUpperCase())) E(`${t}: ölçü stili yok ${n}`); }
      if (/^(TEXT|MTEXT|ATTRIB|ATTDEF)$/.test(t)) { const n = g(r, 7); if (n && !ST.has(n.toUpperCase())) E(`${t}: yazı stili yok ${n}`); }
    }
    if (r.sec === 'OBJECTS' && h) {
      if (o && o !== '0') {
        if (!ow) E(`${t} ${h}: sahip ${o}`);
        else if (DICT.has(typ(ow))) { if (!ow.some((p) => (p[0] === 350 || p[0] === 360) && N(p[1]) === h)) E(`${t} ${h}: sahibi olan sözlükte yok`); }
        else if (t === 'DICTIONARY' && xdOf(ow) !== h) E(`DICTIONARY ${h}: ${typ(ow)} ${o} bu uzantı sözlüğünü göstermiyor`);
      }
      if (DICT.has(t)) {
        const keys = new Set(), hard = new Map();
        r.forEach((p, i) => { if (p[0] !== 3 || ![350, 360].includes(r[i + 1]?.[0])) return; const k = p[1].trim().toUpperCase(), q = N(r[i + 1][1]), e = H.get(q); if (keys.has(k)) E(`sözlük ${h}: yinelenen ${k}`); keys.add(k); if (hard.has(q)) E(`sözlük ${h}: ${q} iki kez`); hard.set(q, k); if (e && ownOf(e) !== h) E(`sözlük ${h}: ${k} → ${typ(e)} ${q} sahibi ${ownOf(e)}`); });
      }
    }
    if (t === 'IMAGE') {
      const d = H.get(N(g(r, 340))), q = H.get(N(g(r, 360) === xdOf(r) ? r.filter((p) => p[0] === 360).at(-1)?.[1] : r.filter((p) => p[0] === 360).at(-1)?.[1]));
      if (!d || typ(d) !== 'IMAGEDEF' || !q || typ(q) !== 'IMAGEDEF_REACTOR') E(`IMAGE ${h} bağları`);
      else { if (N(q.filter((p) => p[0] === 330).at(-1)[1]) !== h) E(`reaktör ${hOf(q)}`); if (!d.some((p) => p[0] === 330 && N(p[1]) === hOf(q))) E(`IMAGEDEF ${hOf(d)} reaktör listesi`); }
    }
    if (t === 'SORTENTSTABLE') {
      const i = r.findIndex((p) => p[0] === 100), b = N(r.slice(i).find((p) => p[0] === 330)?.[1]), seen = new Set(), keys = new Set();
      for (let k = i; k < r.length; k++) if (r[k][0] === 331) { const e = N(r[k][1]), s = N(r[k + 1]?.[1]); if (r[k + 1]?.[0] !== 5) E('SORTENTS çifti bozuk'); if (seen.has(e)) E(`SORTENTS ${h}: ${e} iki kez`); seen.add(e); if (keys.has(s)) E(`SORTENTS ${h}: sıra ${s} iki kez`); keys.add(s); const q = H.get(e); if (q && ownOf(q) !== b) E(`SORTENTS ${h}: ${e} başka blokta`); }
    }
  }
  if (!base) return err;
  const c = new Map(); for (const e of base) c.set(e, (c.get(e) || 0) + 1);
  return err.filter((e) => { const n = c.get(e) || 0; if (n) c.set(e, n - 1); return !n; });
}

const maxH = (R) => R.reduce((m, r) => Math.max(m, parseInt(hOf(r) || '0', 16) || 0), 0);
/** Kaynağa bütün özellikleri ekler → {txt, H: anahtar tutamaçlar} */
export function augment(src, { ver = null, proxies = true } = {}) {
  const R = recsOf(src), H = {}; let n = maxH(R) + 0x100; const nh = () => (n++).toString(16).toUpperCase();
  const v2000 = /AC1015/.test(textOf(R[0]));
  if (ver) R[0][R[0].findIndex((p) => p[1].trim() === '$ACADVER') + 1][1] = ver;
  const find = (t, f = () => true) => R.find((r) => typ(r) === t && f(r));
  const secEnd = (s) => { const i = R.findIndex((r) => typ(r) === 'SECTION' && g(r, 2) === s); return R.findIndex((r, k) => k > i && typ(r) === 'ENDSEC'); };
  const br = (name) => find('BLOCK_RECORD', (r) => g(r, 2)?.toUpperCase() === name.toUpperCase());
  const ms = br('*Model_Space'), ps = br('*Paper_Space'), msH = hOf(ms), psH = hOf(ps), brTab = ownOf(ms), objs = [], ents = [], blks = [];
  const D = (h, own, ...e) => { const o = [[0, 'DICTIONARY'], [5, h], [330, own], [100, 'AcDbDictionary'], [280, '1'], [281, '1'], ...e]; objs.push(o); return o; };
  const xdict = (r) => { const x = xdOf(r); if (x) return find('DICTIONARY', (q) => hOf(q) === x) || objs.find((q) => hOf(q) === x); const h = nh(); r.splice(2, 0, [102, '{ACAD_XDICTIONARY'], [360, h], [102, '}']); return D(h, hOf(r)); };
  const add = (dict, key, type, body) => { const h = nh(), o = [[0, type], [5, h], [330, hOf(dict)], ...body]; dict.push([3, key], [360, h]); objs.push(o); return o; };
  const ent = (t, own, body, lay = '0') => { const o = [[0, t], [5, nh()], [330, own], [100, 'AcDbEntity'], ...(own === psH ? [[67, '1']] : []), [8, lay], ...body]; return o; };
  const P3 = (c, x, y) => [[c, `${x}.0`], [c + 10, `${y}.0`], [c + 20, '0.0']];
  const line = (own, x, lay) => ent('LINE', own, [[100, 'AcDbLine'], ...P3(10, x, 0), ...P3(11, x, 10)], lay);
  const insert = (own, name, x) => ent('INSERT', own, [[100, 'AcDbBlockReference'], [2, name], ...P3(10, x, 0)]);
  const block = (name, list, flags = '0') => { const h = nh(); const rec = [[0, 'BLOCK_RECORD'], [5, h], [330, brTab], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, name], [340, '0']]; R.splice(R.indexOf(ms) + 1, 0, rec);
    const e = list(h); blks.push([[0, 'BLOCK'], [5, nh()], [330, h], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockBegin'], [2, name], [70, flags], ...P3(10, 0, 0), [3, name], [1, '']], ...e, [[0, 'ENDBLK'], [5, nh()], [330, h], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockEnd']]); return { rec, h, e }; };
  // katmanlar
  const l0 = find('LAYER', (r) => g(r, 2) === '0'), lay = (nm) => { const r = [[0, 'LAYER'], [5, nh()], [330, ownOf(l0)], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, nm], [70, '0'], [62, '3'], [6, 'Continuous'], [370, '-3'], ...(g(l0, 390) ? [[390, g(l0, 390)]] : [])]; R.splice(R.indexOf(l0) + 1, 0, r); return r; };
  const LA = lay('KA'), LB = lay('KB'); LB.push([1001, 'YABANCI'], [1000, 'katman XDATA']); H.LA = hOf(LA); H.LB = hOf(LB);
  // dinamik blok + sıra tablosu
  const K = block('KAPI', (h) => [line(h, 0), line(h, 1)]), U = block('*U905', (h) => [line(h, 0)], '1');
  U.rec.push([1001, 'AcDbBlockRepBTag'], [1070, '1'], [1005, K.h]);
  const kd = xdict(K.rec), gr = add(kd, 'ACAD_ENHANCEDBLOCK', 'ACAD_EVALUATION_GRAPH', [[100, 'AcDbEvalGraph'], [96, '1'], [97, '1'], [91, '0'], [93, '32']]), par = nh(); gr.push([360, par]);
  objs.push([[0, 'BLOCKVISIBILITYPARAMETER'], [5, par], [330, hOf(gr)], [100, 'AcDbEvalExpr'], [90, '1'], [100, 'AcDbBlockVisibilityParameter'], [281, '1'], [301, 'Gorunurluk'], [303, 'Acik'], [94, '1'], [331, hOf(K.e[1])]]);
  const sort = (dict, b, prs) => add(dict, 'ACAD_SORTENTS', 'SORTENTSTABLE', [[100, 'AcDbSortentsTable'], [330, b], ...prs.flatMap(([e, s]) => [[331, e], [5, s]])]);
  sort(kd, K.h, [[hOf(K.e[0]), hOf(K.e[1])], [hOf(K.e[1]), hOf(K.e[0])]]);
  const l1 = line(msH, 501, 'KA'), l2 = line(msH, 502, 'KB'), iU = insert(msH, '*U905', 520), iK = insert(msH, 'KAPI', 540); ents.push(l1, l2, iU, iK);
  H.l1 = hOf(l1); H.l2 = hOf(l2); H.iU = hOf(iU); H.iK = hOf(iK);
  const di = xdict(iU), rep = add(di, 'AcDbBlockRepresentation', 'DICTIONARY', [[100, 'AcDbDictionary'], [280, '1'], [281, '1']]); add(rep, 'AcDbRepData', 'ACDB_BLOCKREPRESENTATION_DATA', [[100, 'AcDbBlockRepresentationData'], [70, '1'], [340, K.h]]);
  // ölçek listesi ve bağlam verisi (INSERT ve TEXT)
  const nod = R.find((r) => r.sec === 'OBJECTS' && typ(r) === 'DICTIONARY'), nodH = hOf(nod), entry = (k) => { const i = nod.findIndex((p) => p[0] === 3 && p[1].trim() === k); return i < 0 ? null : N(nod[i + 1][1]); };
  const slH = entry('ACAD_SCALELIST'), sl = slH && find('DICTIONARY', (r) => hOf(r) === slH);
  const scale = (nm, d) => { let r = find('SCALE', (q) => g(q, 300) === nm); if (!r) { const h = nh(); sl.push([3, 'BR' + h], [350, h]); r = [[0, 'SCALE'], [5, h], [330, slH], [100, 'AcDbScale'], [70, '0'], [300, nm], [140, '1.0'], [141, `${d}.0`], [290, '0']]; objs.push(r); } return hOf(r); };
  if (sl) {
    const s50 = scale('1:50', 50), s100 = scale('1:100', 100), ctx = (r, cl, body) => { const m = add(xdict(r), 'AcDbContextDataManager', 'DICTIONARY', [[100, 'AcDbDictionary'], [280, '1'], [281, '1']]), a = add(m, 'ACDB_ANNOTATIONSCALES', 'DICTIONARY', [[100, 'AcDbDictionary'], [280, '1'], [281, '1']]);
      [[s50, 1], [s100, 0]].forEach(([s, d], i) => add(a, `*A${i + 1}`, `ACDB_${cl}OBJECTCONTEXTDATA_CLASS`, [[100, 'AcDbObjectContextData'], [70, '3'], [290, String(d)], [100, 'AcDbAnnotScaleObjectContextData'], [340, s], ...body(d)])); r.push([1001, 'AcadAnnotative'], [1000, 'AnnotativeData'], [1002, '{'], [1070, '1'], [1070, '1'], [1002, '}']); };
    ctx(iU, 'BLKREF', (d) => [[100, 'AcDbBlkrefObjectContextData'], [50, '0.0'], ...P3(10, d ? 520 : 525, 0), [41, '1.0'], [42, '1.0'], [43, '1.0']]);
    const tx = ent('TEXT', msH, [[100, 'AcDbText'], ...P3(10, 560, 20), [40, '125.0'], [1, 'ACIKLAMALI'], [100, 'AcDbText']]); ents.push(tx); H.tx = hOf(tx);
    ctx(tx, 'TEXT', (d) => [[100, 'AcDbTextObjectContextData'], [70, '0'], [50, '0.0'], [10, d ? '560.0' : '590.0'], [20, d ? '20.0' : '60.0'], [11, '0.0'], [21, '0.0']]);
  }
  // pencere, katman geçersiz kılmaları
  const vp = (x, id) => ent('VIEWPORT', psH, [[100, 'AcDbViewport'], ...P3(10, x, 100), [40, '100.0'], [41, '80.0'], [68, String(id)], [69, String(id)], [12, '5.0'], [22, '5.0'], [13, '0.0'], [23, '0.0'], [14, '10.0'], [24, '10.0'], [15, '10.0'], [25, '10.0'], ...P3(16, 0, 0).map((p) => (p[0] === 36 ? [36, '1.0'] : p)), ...P3(17, 0, 0), [42, '50.0'], [43, '0.0'], [44, '0.0'], [45, '40.0'], [50, '0.0'], [51, '0.0'], [72, '1000'], ...(id === 2 ? [[331, hOf(LB)]] : []), [90, '32864'], [1, ''], [281, '0'], [71, '1'], [74, '0'], ...P3(110, 0, 0), ...P3(111, 1, 0), ...P3(112, 0, 1), [79, '0'], [146, '0.0']]);
  const v1 = vp(100, 2), v2 = vp(250, 3), pl = line(psH, 5, 'KA'); ents.push(v1, v2, pl); H.v1 = hOf(v1); H.v2 = hOf(v2); H.pl = hOf(pl);
  const da = xdict(LA), ov = (key, app, h, c, x) => add(da, key, 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [102, app], [335, h], [c, x], [102, '}']]);
  ov('ADSK_XREC_LAYER_COLOR_OVR', '{ADSK_LYR_COLOR_OVERRIDE', H.v1, 420, String(0xc3000005 | 0)); ov('ADSK_XREC_LAYER_ALPHA_OVR', '{ADSK_LYR_ALPHA_OVERRIDE', H.v2, 440, String(0x02000080));
  const kv = add(da, 'YABANCI_VERI', 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [1, 'katman verisi'], [330, H.LB]]); H.kv = hOf(kv);
  // uzantı sözlüğü: varlıktan tablo sözlüğünün nesnesine, katmana, başka varlığa bağ
  const bag = (r, w) => hOf(add(xdict(r), 'BAG', 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [1, w], [330, H.kv], [340, H.LA], [331, H.l2], [350, K.h]]));
  H.bag1 = bag(l1, 'bag1'); H.bagU = bag(iU, 'bagU');
  l1.push([1001, 'YABANCI'], [1000, 'x'], [1005, H.l2]);
  // öznitelikli blok: ATTRIB'in kendi uzantı sözlüğü, XDATA'sı ve ona bağlı XRECORD; çizginin sınırladığı kırpılmış pencere
  const tag = (t, own, txt) => ent(t, own, [[100, 'AcDbText'], ...P3(10, 0, 0), [40, '2.5'], [1, txt], [100, t === 'ATTDEF' ? 'AcDbAttributeDefinition' : 'AcDbAttribute'], ...(t === 'ATTDEF' ? [[3, 'No']] : []), [2, 'NO'], [70, '0']]);
  block('ETK', (h) => [line(h, 0), tag('ATTDEF', h, '0')], '2');
  const iE = insert(msH, 'ETK', 660); iE.splice(iE.findIndex((p) => p[0] === 2), 0, [66, '1']); const at = tag('ATTRIB', hOf(iE), 'A1'), sq = ent('SEQEND', hOf(iE), []); at.push([1001, 'YABANCI'], [1000, 'ozn']); ents.push(iE, at, sq); H.iE = hOf(iE); H.at = hOf(at);
  add(xdict(at), 'OZN', 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [1, 'oznitelik']]);
  add(xdict(iE), 'OZN', 'XRECORD', [[100, 'AcDbXrecord'], [280, '1'], [1, 'ozn bagi'], [330, H.at]]);
  const rim = ent('LWPOLYLINE', psH, [[100, 'AcDbPolyline'], [90, '3'], [70, '1'], [10, '200.0'], [20, '60.0'], [10, '300.0'], [20, '60.0'], [10, '250.0'], [20, '140.0']]); ents.push(rim); H.rim = hOf(rim);
  v2.splice(v2.findIndex((p) => p[0] === 90), 1, [90, String(32864 | 65536)], [340, H.rim]);
  // LEADER + bağlı MTEXT
  const mt = ent('MTEXT', msH, [[100, 'AcDbMText'], ...P3(10, 630, 20), [40, '2.5'], [41, '20.0'], [71, '1'], [72, '5'], [1, 'NOT']]); H.mt = hOf(mt);
  const ld = ent('LEADER', msH, [[100, 'AcDbLeader'], [3, g(find('DIMSTYLE'), 2)], [71, '1'], [72, '0'], [73, '0'], [74, '1'], [75, '1'], [40, '2.5'], [41, '20.0'], [76, '3'], ...P3(10, 600, 0), ...P3(10, 620, 20), ...P3(10, 629, 20), [340, H.mt], [211, '1.0'], [221, '0.0'], [231, '0.0'], [210, '0.0'], [220, '0.0'], [230, '1.0'], [212, '0.0'], [222, '0.0'], [232, '0.0'], [213, '1.0'], [223, '0.0'], [233, '0.0'], [1001, 'ACAD'], [1000, 'DSTYLE'], [1002, '{'], [1070, '41'], [1040, '3.5'], [1002, '}']]); H.ld = hOf(ld);
  mt.splice(2, 0, [102, '{ACAD_REACTORS'], [330, H.ld], [102, '}']); ents.push(mt, ld);
  // resimler (model + blok içi)
  const idk = nh(), ivar = nh(), mkImg = (own, def, re, x) => ent('IMAGE', own, [[100, 'AcDbRasterImage'], [90, '0'], ...P3(10, x, 20), [11, '0.5'], [21, '0.0'], [31, '0.0'], [12, '0.0'], [22, '0.5'], [32, '0.0'], [13, '200.0'], [23, '100.0'], [340, def], [70, '7'], [280, '1'], [281, '60'], [282, '45'], [283, '10'], [360, re], [71, '1'], [91, '2'], [14, '-0.5'], [24, '-0.5'], [14, '199.5'], [24, '99.5']]);
  const d1 = nh(), d2 = nh(), r1 = nh(), r2 = nh(), r3 = nh(), i1 = mkImg(msH, d1, r1, 700), i2 = mkImg(msH, d1, r2, 900);
  let i3; const LG = block('LOGOK', (h) => [line(h, 0), (i3 = mkImg(h, d2, r3, 0))]), iL = insert(msH, 'LOGOK', 1100); ents.push(i1, i2, iL); H.i1 = hOf(i1); H.i2 = hOf(i2); H.iL = hOf(iL); H.lg = LG.h;
  const oldImg = entry('ACAD_IMAGE_DICT'); if (oldImg) throw new Error('kaynakta resim var');
  nod.push([3, 'ACAD_IMAGE_DICT'], [350, idk], [3, 'ACAD_IMAGE_VARS'], [350, ivar]); D(idk, nodH, [3, 'Kat'], [350, d1], [3, 'logo'], [350, d2]);
  for (const [h, p, re] of [[d1, '.\\kat.png', [r1, r2]], [d2, 'C:\\proje\\logo.jpg', [r3]]]) objs.push([[0, 'IMAGEDEF'], [5, h], [102, '{ACAD_REACTORS'], [330, idk], ...re.map((x) => [330, x]), [102, '}'], [330, idk], [100, 'AcDbRasterImageDef'], [90, '0'], [1, p], [10, '200.0'], [20, '100.0'], [11, '0.005'], [21, '0.005'], [280, '1'], [281, '5']]);
  for (const [h, i] of [[r1, i1], [r2, i2], [r3, i3]]) objs.push([[0, 'IMAGEDEF_REACTOR'], [5, h], [330, hOf(i)], [100, 'AcDbRasterImageDefReactor'], [90, '2'], [330, hOf(i)]]);
  objs.push([[0, 'RASTERVARIABLES'], [5, ivar], [330, nodH], [100, 'AcDbRasterVariables'], [90, '0'], [70, '1'], [71, '1'], [72, '5']]);
  H.bagI = bag(i1, 'bagI');
  // model uzayı çizim sırası: eklenen varlıklar ters
  const mine = [l1, l2, iU, iK, i1, i2].map(hOf); sort(xdict(ms), msH, mine.map((h, i) => [h, mine[mine.length - 1 - i]]));
  // adlı sayfa ayarı ve pafta sayfa ayarı
  const psd = entry('ACAD_PLOTSETTINGS'), pd = psd && find('DICTIONARY', (r) => hOf(r) === psd), lo = find('LAYOUT', (r) => N(r.filter((p) => p[0] === 330).at(-1)?.[1]) === psH);
  if (pd && lo) {
    const set = (c, v) => { const i = lo.findIndex((p) => p[0] === c); if (i >= 0) lo[i] = [c, v]; else lo.splice(lo.findIndex((p) => p[1].trim() === 'AcDbLayout'), 0, [c, v]); };
    for (const [c, v] of [[2, 'OCE TDS600.pc3'], [4, 'Ozel_Rulo_(914.00_x_2000.00_MM)'], [40, '7.25'], [44, '914.0'], [45, '2000.0'], [7, 'proje.ctb'], [76, '2'], [77, '5']]) set(c, v);
    const ph = nh(); pd.push([3, 'RULO'], [350, ph]); H.rulo = ph;
    objs.push([[0, 'PLOTSETTINGS'], [5, ph], [330, psd], [100, 'AcDbPlotSettings'], [1, 'RULO'], ...lo.slice(lo.findIndex((p) => p[1].trim() === 'AcDbPlotSettings') + 1, lo.findIndex((p) => p[1].trim() === 'AcDbLayout')).filter((p) => p[0] !== 1)]);
  }
  // sınıf, uygulama kayıtları
  const have = new Set(R.filter((r) => typ(r) === 'CLASS').map((r) => g(r, 1)));
  R.splice(secEnd('CLASSES'), 0, ...[['SORTENTSTABLE', 'AcDbSortentsTable', 0], ['SCALE', 'AcDbScale', 0], ['ACAD_EVALUATION_GRAPH', 'AcDbEvalGraph', 0], ['BLOCKVISIBILITYPARAMETER', 'AcDbBlockVisibilityParameter', 0], ['ACDB_BLOCKREPRESENTATION_DATA', 'AcDbBlockRepresentationData', 0], ['ACDB_BLKREFOBJECTCONTEXTDATA_CLASS', 'AcDbBlkrefObjectContextData', 0], ['ACDB_TEXTOBJECTCONTEXTDATA_CLASS', 'AcDbTextObjectContextData', 0], ['IMAGE', 'AcDbRasterImage', 1], ['IMAGEDEF', 'AcDbRasterImageDef', 0], ['IMAGEDEF_REACTOR', 'AcDbRasterImageDefReactor', 0], ['RASTERVARIABLES', 'AcDbRasterVariables', 0]]
    .filter(([a]) => !have.has(a)).map(([a, b, e]) => [[0, 'CLASS'], [1, a], [2, b], [3, a.startsWith('IMAGE') || a.startsWith('RASTER') ? 'ISM' : 'ObjectDBX Classes'], [90, '0'], ...(v2000 ? [] : [[91, '1']]), [280, '0'], [281, String(e)]]));
  const app = find('APPID'), apps = new Set(R.filter((r) => typ(r) === 'APPID').map((r) => g(r, 2)));
  R.splice(R.indexOf(app) + 1, 0, ...['ACAD', 'YABANCI', 'AcDbBlockRepBTag', 'AcadAnnotative'].filter((a) => !apps.has(a)).map((a) => [[0, 'APPID'], [5, nh()], [330, ownOf(app)], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, a], [70, '0']]));
  R.splice(secEnd('OBJECTS'), 0, ...objs); R.splice(secEnd('ENTITIES'), 0, ...ents); R.splice(secEnd('BLOCKS'), 0, ...blks);
  const hs = R[0].findIndex((p) => p[1].trim() === '$HANDSEED'); R[0][hs + 1][1] = (Math.max(n, 0xBB30) + 1).toString(16).toUpperCase();
  let txt = textOf(R.flat());
  if (proxies) txt = F.addProxies(txt).replaceAll('A.Ş.', 'A.S.').replace(/\bDEAD1\b/, '0');
  return { txt, H };
}
