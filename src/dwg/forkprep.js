// Çatal LibreDWG (0.14, yamalı) DWG R2000 yazımı için DXF ön-işlemesi — saf mantık (DOM yok).
// Yol: writeDxf2004 → prepareDxfForDwg ("LibreDWG uyumlu DXF") → LibreDWG dxf_read + dwg_write R2000 (public/wasm/libredwg-write.*)
// → aynı LibreDWG okuyucusuyla yeniden okuma (src/dwg/pipeline.js). Yerleşik JS yazıcı (src/dwg/r2000.js) bu ön-işlemeyi kullanmaz.
//
// Ön-işleme adımları (her biri LibreDWG 0.14 ile ölçülen bir soruna karşılık gelir; bkz. docs/features/dwgwrite.md):
//  1) *Model_Space BLOCK_RECORD tutamacı 1F yapılır: LibreDWG'nin DXF okuyucusu model alanı blok başlığını 0x1F tutamacıyla
//     önceden kurar (in_dxf.c); şablonumuzda 1F başka nesnede (MATERIAL) → "Duplicate handle 1F" ve iki *Model_Space oluşuyordu.
//  2) 0xB tutamacı boşaltılır: R13–R2000 yazımında LibreDWG eksik VX_CONTROL nesnesini sabit 0xB tutamacıyla ekler (encode.c);
//     şablonumuzda B = ACAD_GROUP sözlüğü → "Duplicate handle B".
//  3) R2000'de karşılığı olmayan / LibreDWG'nin R2000'e yazamadığı nesneler (MATERIAL, MLEADERSTYLE) ve onları tutan sözlük
//     girdileri kaldırılır (LibreDWG bunları PLACEHOLDER'a çeviriyor ya da "unsupported/Unstable Class" uyarısıyla yazıyordu).
//  4) ARC_DIMENSION (LibreDWG: "Object ARC_DIMENSION unsupported" → DWG'den düşüyordu) kendi ölçü bloğuna başvuran INSERT'e
//     çevrilir; blok anonim *U adıyla yeniden adlandırılır (görünüm korunur, ölçü nesnesi olarak değil).
//  5) Varlıkların başvurduğu ama LAYER tablosunda olmayan katmanlar eklenir (DWG'de katman bir tutamaçtır; ad çözülemezse kaybolur).
//  6) $DIMSTYLE başlığı tabloda olmayan bir stili gösteriyorsa (şablon: ISO-25) "Standard" yapılır.
//  7) Satır/sütunlu INSERT'e AcDbMInsertBlock alt sınıf işareti (yoksa LibreDWG diziyi 1 × 1 yazıyordu).
//  8) Kontrol + uydurma noktalı SPLINE'da uydurma noktaları atılır (LibreDWG ikisini birlikte yazamıyordu: eğri boş kalıyordu).
//  7b) INSERT ölçeklerinden biri yazılmışsa üçü de yazılır (41/42/43): eksik ölçeği LibreDWG 1 değil ekleme noktasının koordinatı alıyordu.
//  9) MTEXT'e eksik 73/44 (satır aralığı biçimi / çarpanı) eklenir (yoksa DWG'ye 0 / 0,0 yazılıyordu).
// LibreDWG kaynağındaki hatalar ise tools/libredwg-web-build/patches/0001-voltcad-libredwg-0.14.patch ile düzeltilir (blok entmode, MTEXT 40/41,
// hizalı yazı 11, yalnız uydurma noktalı SPLINE, ordinat X bayrağı, DXF okumada karesel strlen).

import { dwgDropped } from '../dxfpass.js';

/** Grup kodu tutamaç mı? (DXF başvurusu "Group Code Value Types": 5, 105, 320–369, 390–399, 480–481; XDATA 1005) */
export function isHandleCode(c) {
  return c === 5 || c === 105 || (c >= 320 && c <= 369) || (c >= 390 && c <= 399) || c === 480 || c === 481 || c === 1005;
}

/** ASCII DXF metni → [[kod, değer], ...] (CRLF / LF) */
export function parseDxfPairs(text) {
  const lines = String(text).split(/\r\n|\r|\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const c = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(c)) throw new Error(`DXF ayrıştırılamadı: satır ${i + 1} grup kodu değil`);
    out.push([c, lines[i + 1]]);
  }
  return out;
}

/** writeDxf2004 ile aynı biçim (kod 3 hane sağa yaslı, CRLF) */
export function serializeDxfPairs(P) {
  return P.map(([c, v]) => `${String(c).padStart(3, ' ')}\r\n${v}`).join('\r\n') + '\r\n';
}

/** Kayıtlar: her "0" çiftinden bir sonrakine kadar {type, s, e (hariç), section, handle} */
export function dxfRecords(P) {
  const recs = [];
  let section = null;
  for (let i = 0; i < P.length; i++) {
    if (P[i][0] !== 0) continue;
    const type = P[i][1].trim();
    let e = i + 1; while (e < P.length && P[e][0] !== 0) e++;
    if (type === 'SECTION') section = P[i + 1]?.[0] === 2 ? P[i + 1][1].trim() : null;
    let handle = null;
    if (type !== 'SECTION') for (let k = i + 1; k < e; k++) if (P[k][0] === 5 || (type === 'DIMSTYLE' && P[k][0] === 105)) { handle = P[k][1].trim().toUpperCase(); break; } // HEADER: 5 = $HANDSEED
    const name = (() => { for (let k = i + 1; k < e; k++) if (P[k][0] === 2) return P[k][1]; return null; })();
    recs.push({ type, s: i, e, section, handle, name });
    if (type === 'ENDSEC') section = null;
  }
  return recs;
}

const hexOf = (h) => parseInt(h, 16);
const toHex = (n) => n.toString(16).toUpperCase();
/** LibreDWG 0.14'ün R2000 yazımında sabit varsaydığı tutamaçlar */
export const MSPACE_HANDLE = '1F';
export const VX_CONTROL_HANDLE = 'B';
/** R2000'e yazılmayan nesne türleri (LibreDWG 0.14 ölçümü) */
export const DROP_OBJECT_TYPES = ['MATERIAL', 'MLEADERSTYLE'];
const CHAIN = new Set(['VERTEX', 'ATTRIB', 'SEQEND']);
const ACIS_TEXT = new Set(['3DSOLID', 'REGION', 'BODY', 'SURFACE', 'EXTRUDEDSURFACE', 'LOFTEDSURFACE', 'REVOLVEDSURFACE', 'SWEPTSURFACE', 'PLANESURFACE', 'NURBSURFACE']);

/**
 * DXF 2004 metnini LibreDWG (dxf2dwg, R2000) için hazırlar.
 * keep: çıkarılmayacak türler (yalnız okuma örneği üretmek için; uygulama PDF altlığını çerçeve olarak yazar, src/raster/pdfdwg.js)
 * @returns {{text:string, report:{handleMap:Object, droppedObjects:Object, arcDims:number, minserts:number, splines:number,
 *   mtexts:number, addedLayers:string[], dimstyle:string|null}}}
 */
export function prepareDxfForDwg(text, { keep: allow = [] } = {}) {
  let P = parseDxfPairs(text);
  const report = { handleMap: {}, droppedObjects: {}, arcDims: 0, minserts: 0, splines: 0, mtexts: 0, chains: 0, addedLayers: [], dimstyle: null };

  // --- 0) LibreDWG'nin tanımadığı ya da R2000'e yazamadığı varlık türü (AEC_WALL, MESH, PDFUNDERLAY…): tanımadığında bölümün kalanını atıyordu
  {
    const keep = [], T = report.droppedObjects;
    let last = 0, on = false;
    for (const r of dxfRecords(P)) {
      if (r.section !== 'ENTITIES' && r.section !== 'BLOCKS') continue;
      const sub = r.type === 'VERTEX' || r.type === 'SEQEND' || r.type === 'ATTRIB';
      if (!sub) on = r.type !== 'SECTION' && r.type !== 'ENDSEC' && dwgDropped(r.type) && !allow.includes(r.type);
      if (!on) continue;
      if (!sub) T[r.type] = (T[r.type] || 0) + 1;
      for (let i = last; i < r.s; i++) keep.push(P[i]);
      last = r.e;
    }
    if (last) { for (let i = last; i < P.length; i++) keep.push(P[i]); P = dropClasses(keep, new Set(Object.keys(T))); }
  }

  // --- 3) R2000'de yazılamayan nesneler ve boşalan sözlükler
  {
    let recs = dxfRecords(P);
    const drop = new Set();
    for (const r of recs) if (r.section === 'OBJECTS' && DROP_OBJECT_TYPES.includes(r.type) && r.handle) { drop.add(r.handle); report.droppedObjects[r.type] = (report.droppedObjects[r.type] || 0) + 1; }
    // yalnız düşen nesneleri tutan sözlükler de düşer (ACAD_MATERIAL, ACAD_MLEADERSTYLE); kök sözlükteki girdileri silinir
    for (let changed = true; changed;) {
      changed = false;
      for (const r of recs) {
        if (r.section !== 'OBJECTS' || r.type !== 'DICTIONARY' || !r.handle || drop.has(r.handle)) continue;
        const refs = [];
        for (let k = r.s + 1; k < r.e; k++) if (P[k][0] === 350 || P[k][0] === 360) refs.push(P[k][1].trim().toUpperCase());
        if (refs.length && refs.every((h) => drop.has(h))) { drop.add(r.handle); changed = true; }
      }
    }
    if (drop.size) {
      const keep = [];
      const recAt = new Map(recs.map((r) => [r.s, r]));
      for (let i = 0; i < P.length; i++) {
        const r = P[i][0] === 0 ? recAt.get(i) : null;
        if (r && r.section === 'OBJECTS' && r.handle && drop.has(r.handle)) { i = r.e - 1; continue; }
        // sözlük girdisi: 3 ad + 350/360 tutamaç çifti
        if (P[i][0] === 3 && (P[i + 1]?.[0] === 350 || P[i + 1]?.[0] === 360) && drop.has(P[i + 1][1].trim().toUpperCase())) { i++; continue; }
        keep.push(P[i]);
      }
      P = keep;
      // düşen türlerin CLASS kayıtları
      P = dropClasses(P, new Set(Object.keys(report.droppedObjects)));
    }
  }

  // --- 4) ARC_DIMENSION → kendi bloğuna INSERT (*D → *U)
  {
    const recs = dxfRecords(P);
    const arcs = recs.filter((r) => r.type === 'ARC_DIMENSION' && (r.section === 'ENTITIES' || r.section === 'BLOCKS'));
    if (arcs.length) {
      const used = new Set(recs.filter((r) => r.type === 'BLOCK_RECORD' && r.name).map((r) => r.name.toUpperCase()));
      let n = 1;
      const rename = new Map();
      const out = [];
      let last = 0;
      for (const r of arcs) {
        const rec = P.slice(r.s, r.e);
        const di = rec.findIndex((p) => p[0] === 100 && p[1].trim() === 'AcDbDimension');
        const bi = rec.findIndex((p, k) => k > di && p[0] === 2);
        if (di < 0 || bi < 0) continue;
        const blk = rec[bi][1];
        if (!rename.has(blk.toUpperCase())) { let nn; do nn = `*U${n++}`; while (used.has(nn.toUpperCase())); used.add(nn.toUpperCase()); rename.set(blk.toUpperCase(), nn); }
        const xi = rec.findIndex((p) => p[0] >= 1000);
        const ins = [[0, 'INSERT'], ...rec.slice(1, di), [100, 'AcDbBlockReference'], [2, rename.get(blk.toUpperCase())], [10, '0.0'], [20, '0.0'], [30, '0.0'], ...(xi >= 0 ? rec.slice(xi) : [])];
        for (let k = last; k < r.s; k++) out.push(P[k]);
        for (const x of ins) out.push(x);
        last = r.e;
        report.arcDims++;
      }
      for (let k = last; k < P.length; k++) out.push(P[k]);
      P = out;
      // blok adları: BLOCK_RECORD (2), BLOCK (2 ve 3)
      const recs2 = dxfRecords(P);
      for (const r of recs2) {
        if (r.type !== 'BLOCK_RECORD' && r.type !== 'BLOCK') continue;
        for (let k = r.s + 1; k < r.e; k++) {
          if (P[k][0] === 2 || (r.type === 'BLOCK' && P[k][0] === 3)) { const nn = rename.get(P[k][1].toUpperCase()); if (nn) P[k] = [P[k][0], nn]; }
        }
      }
      if (report.arcDims) P = dropClasses(P, new Set(['ARC_DIMENSION']));
    }
  }

  // --- 5) eksik katmanlar
  {
    const recs = dxfRecords(P);
    const lt = recs.find((r) => r.type === 'TABLE' && P[r.s + 1]?.[1].trim() === 'LAYER');
    if (lt) {
      const have = new Set(recs.filter((r) => r.type === 'LAYER' && r.name != null).map((r) => r.name.toUpperCase()));
      const want = [];
      for (const r of recs) {
        if (r.section !== 'ENTITIES' && r.section !== 'BLOCKS') continue;
        for (let k = r.s + 1; k < r.e; k++) {
          if (P[k][0] !== 8) continue;
          const nm = P[k][1];
          if (nm && !have.has(nm.toUpperCase())) { have.add(nm.toUpperCase()); want.push(nm); }
          break;
        }
      }
      if (want.length) {
        const tEnd = recs.find((r) => r.type === 'ENDTAB' && r.s > lt.s).s;
        const layer0 = recs.find((r) => r.type === 'LAYER' && r.s > lt.s && r.s < tEnd);
        const ps = layer0 ? P.slice(layer0.s, layer0.e).find((p) => p[0] === 390)?.[1] : null;
        report.addedLayers = want;
        // tutamaçlar aşağıda (2. aşama) HANDSEED'den atanır: önce yer tutucu
        const recsNew = want.map((nm) => [[0, 'LAYER'], [5, '?'], [330, lt.handle], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, nm], [70, '0'], [62, '7'], [6, 'Continuous'], [370, '-3'], ...(ps ? [[390, ps]] : [])]);
        P.splice(tEnd, 0, ...recsNew.flat());
        for (let k = lt.s + 1; k < tEnd; k++) if (P[k][0] === 70) { P[k] = [70, String((parseInt(P[k][1], 10) || 0) + want.length)]; break; }
      }
    }
  }

  // --- 7) dizili ekleme (MINSERT): LibreDWG INSERT'i yalnız AcDbMInsertBlock alt sınıf işaretinde MINSERT'e yükseltir
  //        (in_dxf.c UPGRADE_ENTITY; ezdxf 1.4.5 de satır/sütun > 1 iken bu işareti yazar — entities/insert.py)
  {
    const recs = dxfRecords(P);
    for (const r of recs) {
      if (r.type !== 'INSERT' || (r.section !== 'ENTITIES' && r.section !== 'BLOCKS')) continue;
      let cols = 1, rows = 1, sub = -1;
      for (let k = r.s + 1; k < r.e; k++) {
        const [c, v] = P[k];
        if (c === 100 && v.trim() === 'AcDbBlockReference') sub = k;
        else if (c === 70 && sub >= 0) cols = parseInt(v, 10) || 1;
        else if (c === 71 && sub >= 0) rows = parseInt(v, 10) || 1;
      }
      if (sub >= 0 && (cols > 1 || rows > 1)) { P[sub] = [100, 'AcDbMInsertBlock']; report.minserts++; }
    }
  }

  // --- 7b) INSERT ölçeği: 1 olan ölçek DXF'te yazılmaz; LibreDWG'nin DXF okuyucusu 41 varken eksik 42 / 43 yerine ekleme noktasının y / z değerini
  //         alıyordu (ölçüldü: -1, 1, 1 → -1, y, z): aynalı ya da tek yönde büyütülmüş blok çizimin dışına uzanıyordu.
  {
    const ins = new Map(); // dizin → önüne eklenecek çiftler
    for (const r of dxfRecords(P)) {
      if (r.type !== 'INSERT' || (r.section !== 'ENTITIES' && r.section !== 'BLOCKS')) continue;
      const at = [-1, -1, -1]; let last = -1;
      for (let k = r.s + 1; k < r.e && P[k][0] < 1000; k++) { const c = P[k][0]; if (c === 30) last = k; else if (c >= 41 && c <= 43) at[c - 41] = k; }
      if (last < 0 || at.every((k) => k < 0) || at.every((k) => k >= 0)) continue;
      at.forEach((k, i) => { if (k >= 0) { last = k; return; } if (!ins.has(last + 1)) ins.set(last + 1, []); ins.get(last + 1).push([41 + i, '1.0']); });
    }
    if (ins.size) { const out = []; for (let k = 0; k <= P.length; k++) { for (const x of ins.get(k) || []) out.push(x); if (k < P.length) out.push(P[k]); } P = out; }
  }

  // --- 8) SPLINE: hem kontrol hem uydurma noktası taşıyan eğri LibreDWG'de knots/kontrol noktalarını yitiriyordu (ölçüldü:
  //        DWG'de num_knots = 0, ctrl_pts = 0). DWG eğriyi ya kontrol noktalarıyla (scenario 1) ya uydurma verisiyle (scenario 2)
  //        tutar; kontrol noktaları varsa eğri tam tanımlıdır → uydurma noktaları (74/11/21/31) atılır.
  {
    const recs = dxfRecords(P);
    const cut = new Set();
    for (const r of recs) {
      if (r.type !== 'SPLINE' || (r.section !== 'ENTITIES' && r.section !== 'BLOCKS')) continue;
      let nc = 0, nfI = -1;
      for (let k = r.s + 1; k < r.e; k++) { if (P[k][0] === 73) nc = parseInt(P[k][1], 10) || 0; else if (P[k][0] === 74) nfI = k; }
      if (nc < 2 || nfI < 0 || !(parseInt(P[nfI][1], 10) > 0)) continue;
      P[nfI] = [74, '0'];
      for (let k = r.s + 1; k < r.e; k++) if (P[k][0] === 11 || P[k][0] === 21 || P[k][0] === 31 || P[k][0] === 12 || P[k][0] === 22 || P[k][0] === 32 || P[k][0] === 13 || P[k][0] === 23 || P[k][0] === 33) cut.add(k);
      report.splines++;
    }
    if (cut.size) P = P.filter((_, k) => !cut.has(k));
  }

  // --- 8b) İki doğrulu açı ölçüsü: LibreDWG'nin DXF okuyucusu 10 (2. kolun ucu) ile 16'yı (yay yeri) DWG'de yer değiştiriyor (ölçüldü;
  //         AutoCAD'in aynı çizimden yazdığı DWG ile karşılaştırıldı) → kol yanlış noktadan geçiyordu. Verilmeden önce takas edilir.
  //     TOLERANCE satır sonu: DXF'teki "^J" DWG'ye düz metin olarak geçiyordu ("^J10" görünürdü) → \U+000A gerçek satır sonu olur.
  //     LWPOLYLINE köşe genişlikleri (40/41) yalnız 70'te DWG bayrağı 32 varsa, SOLID / TRACE kotu yalnız 38 ile alınıyor (ölçüldü):
  //     yoksa oklar ince çizgiye, dolgular z = 0'a düşüyordu.
  //     ACIS metninde DXF "^" karakterini "^ " yazar ("A" harfinin şifreli hâli); LibreDWG boşluğu veri sanıp her "A"dan sonra boşluk ekliyor
  //     ("A utodesk", uzunluk önekli dizgi bozulur) ve metnin sonunu o kadar karakter kesiyordu: katı DWG'de okunmaz oluyordu.
  const elev = [];
  for (const r of dxfRecords(P)) {
    if (r.section !== 'ENTITIES' && r.section !== 'BLOCKS') continue;
    if (ACIS_TEXT.has(r.type)) { let on = false; for (let k = r.s + 1; k < r.e && P[k][0] < 1000; k++) { if (P[k][0] === 100) on = P[k][1].trim() === 'AcDbModelerGeometry'; else if (on && (P[k][0] === 1 || P[k][0] === 3) && P[k][1].includes('^ ')) P[k] = [P[k][0], P[k][1].replace(/\^ /g, '^')]; } continue; }
    if (r.type === 'LWPOLYLINE') {
      let f = -1, w = false;
      for (let k = r.s + 1; k < r.e && P[k][0] < 1000; k++) { if (P[k][0] === 70) f = k; else if ((P[k][0] === 40 || P[k][0] === 41) && Number(P[k][1])) w = true; }
      const v = f >= 0 ? parseInt(P[f][1], 10) || 0 : 0;
      if (f >= 0 && ((v & 129) === 129 || w)) P[f] = [70, String(((v & 129) === 129 ? (v & ~128) | 256 : v) | (w ? 32 : 0))]; // 129 (kapalı + kesintisiz çizgi tipi) 640 oluyordu, 257 doğru biçimde 768 olur (ölçüldü)
      continue;
    }
    if (r.type === 'SOLID' || r.type === 'TRACE') {
      let i = r.s + 1; while (i < r.e && P[i][0] !== 10) i++;
      if (i < r.e && P[i + 2]?.[0] === 30 && Number(P[i + 2][1])) elev.push([i, P[i + 2][1]]);
      continue;
    }
    if (r.type === 'TOLERANCE') { for (let k = r.s + 1; k < r.e; k++) if (P[k][0] === 1 && P[k][1].includes('^J')) P[k] = [1, P[k][1].replace(/\^J/g, '\\U+000A')]; continue; }
    if (r.type !== 'DIMENSION' || (r.section !== 'ENTITIES' && r.section !== 'BLOCKS')) continue;
    let sub = '', a = -1, b = -1;
    for (let k = r.s + 1; k < r.e; k++) { const [c, v] = P[k]; if (c === 100) sub = v.trim(); else if (c === 10 && sub === 'AcDbDimension') a = k; else if (c === 16 && sub === 'AcDb2LineAngularDimension') b = k; }
    if (a < 0 || b < 0 || P[a + 1]?.[0] !== 20 || P[a + 2]?.[0] !== 30 || P[b + 1]?.[0] !== 26 || P[b + 2]?.[0] !== 36) continue;
    for (let q = 0; q < 3; q++) { const t = P[a + q][1]; P[a + q] = [P[a + q][0], P[b + q][1]]; P[b + q] = [P[b + q][0], t]; }
  }
  if (elev.length) { const at = new Map(elev), out = []; for (let k = 0; k < P.length; k++) { if (at.has(k)) out.push([38, at.get(k)]); out.push(P[k]); } P = out; }

  // --- 9) MTEXT satır aralığı: DXF'te isteğe bağlı 73/44 yazılmazsa LibreDWG DWG'ye 0 / 0,0 yazıyordu (ölçüldü). DXF başvurusu
  //        (MTEXT): 73 = 1 "At least" / 2 "Exact"; 44 = satır aralığı çarpanı, geçerli aralık 0,25–4,00. Yazılan 1 / 1,0 proje
  //        kabulüdür (libredwg-web'in DXF okuyucusu da eksik 73/44'ü 1 / 1 okuyor).
  {
    const recs = dxfRecords(P);
    const ins = new Map(); // dizin → eklenecek çiftler (tek geçişte yeniden kurulur; büyük çizimde splice yok)
    for (const r of recs) {
      if (r.type !== 'MTEXT' || (r.section !== 'ENTITIES' && r.section !== 'BLOCKS')) continue;
      let has73 = false, has44 = false, at = r.e;
      for (let k = r.s + 1; k < r.e; k++) { if (P[k][0] === 73) has73 = true; else if (P[k][0] === 44) has44 = true; else if (P[k][0] >= 1000 && at === r.e) at = k; }
      const add = [];
      if (!has73) add.push([73, '1']);
      if (!has44) add.push([44, '1.0']);
      if (add.length) { ins.set(at, add); report.mtexts++; }
    }
    if (ins.size) {
      const out = [];
      for (let k = 0; k <= P.length; k++) { const a = ins.get(k); if (a) for (const x of a) out.push(x); if (k < P.length) out.push(P[k]); }
      P = out;
    }
  }

  // --- 6) $DIMSTYLE
  {
    const recs = dxfRecords(P);
    const names = recs.filter((r) => r.type === 'DIMSTYLE' && r.section === 'TABLES' && r.name != null).map((r) => r.name);
    const i = P.findIndex((p) => p[0] === 9 && p[1].trim() === '$DIMSTYLE');
    if (i >= 0 && P[i + 1]?.[0] === 2 && names.length && !names.some((n) => n.toUpperCase() === P[i + 1][1].trim().toUpperCase())) {
      const to = names.find((n) => n.toUpperCase() === 'STANDARD') || names[0];
      report.dimstyle = `${P[i + 1][1].trim()} → ${to}`;
      P[i + 1] = [2, to];
    }
  }

  // --- 1) + 2) tutamaçlar
  {
    const recs = dxfRecords(P);
    const used = new Set(recs.filter((r) => r.handle && r.handle !== '?').map((r) => r.handle));
    const hsI = P.findIndex((p) => p[0] === 9 && p[1].trim() === '$HANDSEED');
    const maxUsed = () => { let m = 0; for (const h of used) { const v = hexOf(h); if (Number.isFinite(v) && v + 1 > m) m = v + 1; } return m; };
    let seed = Math.max(hsI >= 0 ? hexOf(P[hsI + 1][1].trim()) || 1 : 1, maxUsed());
    const fresh = () => { while (used.has(toHex(seed)) || toHex(seed) === MSPACE_HANDLE || toHex(seed) === VX_CONTROL_HANDLE) seed++; const h = toHex(seed++); used.add(h); return h; };
    const map = new Map();
    const ms = recs.find((r) => r.type === 'BLOCK_RECORD' && r.name && r.name.toUpperCase() === '*MODEL_SPACE');
    if (ms?.handle && ms.handle !== MSPACE_HANDLE) {
      if (used.has(MSPACE_HANDLE)) map.set(MSPACE_HANDLE, fresh());
      map.set(ms.handle, MSPACE_HANDLE);
    }
    if (used.has(VX_CONTROL_HANDLE) && !map.has(VX_CONTROL_HANDLE) && ms?.handle !== VX_CONTROL_HANDLE) map.set(VX_CONTROL_HANDLE, fresh());
    if (map.size) {
      for (let k = 0; k < P.length; k++) {
        const [c, v] = P[k];
        if (!isHandleCode(c) || (k > 0 && P[k - 1][0] === 9)) continue; // başlık değişkeninin kendi değeri ($HANDSEED) hariç
        const nv = map.get(v.trim().toUpperCase());
        if (nv) P[k] = [c, nv];
      }
      report.handleMap = Object.fromEntries(map);
    }
    // yeni katmanların yer tutucu tutamaçları
    for (let k = 0; k < P.length; k++) if (P[k][0] === 5 && P[k][1] === '?') P[k] = [5, fresh()];
    if (hsI >= 0) P[hsI + 1] = [5, toHex(Math.max(seed, maxUsed()))];
    report.chains = fixChains(P);
  }
  return { text: serializeDxfPairs(P), report };
}

/**
 * Köşe / öznitelik zinciri (yerinde): R2000'de alt varlıklar tutamaç sırasında ARDIŞIK okunur. Arada başka nesne (köşenin uzantı sözlüğü,
 * sonradan eklenen köşenin yeni tutamacı) varsa sonraki ya da bütün köşeler yitiyordu; sırası bozuk zincir ardışık numaralanır.
 * @returns {number} numaralanan zincir sayısı
 */
export function fixChains(P) {
  const recs = dxfRecords(P), val = (r) => (r.handle && /^[0-9A-F]+$/.test(r.handle) ? hexOf(r.handle) : NaN);
  const all = [...new Set(recs.map(val).filter((v) => v > 0))].sort((a, b) => a - b), rank = new Map(all.map((v, i) => [v, i])), map = new Map();
  const hsI = P.findIndex((p) => p[0] === 9 && p[1].trim() === '$HANDSEED');
  let seed = Math.max(hsI >= 0 ? hexOf(P[hsI + 1][1].trim()) || 1 : 1, (all.at(-1) || 0) + 1, 0x100), n = 0;
  for (let i = 0; i < recs.length; i++) {
    if (recs[i].type !== 'POLYLINE' && recs[i].type !== 'INSERT') continue;
    let j = i + 1; while (j < recs.length && CHAIN.has(recs[j].type)) j++;
    const l = recs.slice(i + 1, j);
    i = j - 1;
    if (l.some((r) => !(val(r) > 0)) || !l.some((r, k) => k && rank.get(val(r)) !== rank.get(val(l[k - 1])) + 1)) continue;
    for (const r of l) map.set(r.handle, toHex(seed++));
    n++;
  }
  if (!n) return 0;
  for (let k = 0; k < P.length; k++) if (isHandleCode(P[k][0]) && !(k > 0 && P[k - 1][0] === 9)) { const nv = map.get(P[k][1].trim().toUpperCase()); if (nv) P[k] = [P[k][0], nv]; }
  if (hsI >= 0) P[hsI + 1] = [5, toHex(seed)];
  return n;
}

function dropClasses(P, names) {
  if (!names.size) return P;
  const recs = dxfRecords(P);
  const cut = recs.filter((r) => r.section === 'CLASSES' && r.type === 'CLASS' && P.slice(r.s, r.e).some((p) => p[0] === 1 && names.has(p[1].trim())));
  if (!cut.length) return P;
  const skip = new Set(cut.map((r) => r.s));
  const out = [];
  for (let i = 0; i < P.length; i++) { const r = skip.has(i) ? cut.find((x) => x.s === i) : null; if (r) { i = r.e - 1; continue; } out.push(P[i]); }
  return out;
}

/** LibreDWG hata kodu bitleri (include/dwg.h DWG_ERROR) → okunur ad; 128 ve üstü kritik */
export const DWG_ERROR_BITS = [
  [1, 'WRONGCRC'], [2, 'NOTYETSUPPORTED'], [4, 'UNHANDLEDCLASS'], [8, 'INVALIDTYPE'], [16, 'INVALIDHANDLE'], [32, 'INVALIDEED'], [64, 'VALUEOUTOFBOUNDS'],
  [128, 'CLASSESNOTFOUND'], [256, 'SECTIONNOTFOUND'], [512, 'PAGENOTFOUND'], [1024, 'INTERNALERROR'], [2048, 'INVALIDDWG'], [4096, 'IOERROR'], [8192, 'OUTOFMEM'],
];
export const DWG_ERR_CRITICAL = 128;
export function dwgErrorNames(code) { return DWG_ERROR_BITS.filter(([b]) => code & b).map(([, n]) => n); }
