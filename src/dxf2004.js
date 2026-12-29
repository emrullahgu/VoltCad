// DXF 2004 (AC1018) yazıcı — MTEXT, LWPOLYLINE, HATCH, SPLINE, ELLIPSE, çizgi kalınlığı, gerçek renk korunur.
// İskelet (tablolar, sözlükler, yerleşimler) ezdxf ile üretilmiş şablondan gelir; bu modül kayıtları ve varlıkları ekler.
// Ölçü (DIMENSION), MLEADER, TABLE, LEADER blok/ilkel geometri olarak patlatılarak yazılır.
import { pushAll, insertAll } from './dxf/pushall.js';
import { beziersOf, splineOf } from './joincurves.js';
import { wipeoutDxfWriter, wipeoutDxfFinalizer } from './wipeout.js';
import { polyWidths } from './dxf/polywidth.js';
import { DXF2004_TEMPLATE } from './dxf-template.js';
import { nearestAci } from './colors.js';
import { tess, I, dimGeometry, fullTessPass, textWidth } from './geometry.js';
import { primsToEntities } from './modify.js';
import { staticBlockFor, allStateRefs } from './symbols.js';
import { lwValue, LW_TABLE } from './geometry.js';
import { registry as EXT } from './ext-api.js';
import { styleTableSetup, ltypeDxfRecord } from './textltype.js';
import { DEFAULT_LTYPES } from './document.js';
import { planHandles, normHandle } from './dxfident.js';
import { isTilted } from './ocs.js';
import { defLinesOf, gradientDxfPairs } from './hatchpat.js';
import { pathVertices } from './hatchgeom.js';
import { decodeMesh, xfMesh, polyfaceChunks } from './kernel3d/mesh.js'; // d3a/kernel3d: VSOLID → POLYFACE MESH
import { isOle, olePairsFromDwg } from './ole.js'; // u2-1-ole: DWG OLE2FRAME → DXF
import { layerColorPairs, layerTrPairs, TR_APP, layerDescPairs, DESC_APP, entityTrCode, blockProps, blockXdataPairs, dynStateItems, pagePlotPairs, pageXItems } from './dxf/tableprops.js'; // katman / blok / sayfa ayarı kayıtları
import { docPageSetups, isModelSetup } from './plot/pagesetup.js';
import { unitToMeter } from './calc.js';
import { styleFromDim, dimStylePairs } from './dimstyle.js';
import { ordAngle } from './smartdim.js';
import { dimTextBox } from './dim/draw.js';
import { dimBlockNames, dimRefHandle, latePairs } from './dim/dxfref.js'; // r5
import { isNativeDim, nativeBlockRefs } from './dxf/nativerec.js'; // Ü2.10b
import { vpFlags } from './layout/vp.js'; // r6-pafta
import { x2ExtraBlocks, x2Note, x2Full, ensureClass } from './dxf/x2write.js'; // u2-10a
import { mergePagePairs } from './dxf/x2model.js'; // u2-10a
import { vpLtypes } from './vplayers.js'; // u2-10a
import { x2Emitter, dwgTarget, writePassAttrib } from './dxfpass.js'; // u2-10a
import { DXF_VERSIONS, upgradePairs, patchKeeps, srcDxfVersion } from './dxf/upgrade.js'; // DXF 2007–2018
import { patchActive, patchDxf, patchUnchanged, lastPatchReport } from './dxf/patchwriter.js'; // u2-3-dxf-yama: kaynak belge + yama
import { stubOptions, stubStats, stubbable, writeStub } from './dxf/keepstub.js'; // değişmeyen varlıkta yalnız kayıt başlığı
import { firstIsNew, PAD_LAYOUT } from './dxf/patchlayouts.js';
import { keepHeader, syncDimHeader } from './dxf/headerkeep.js'; // dosya uyumu
import { writeNormal, writePolyline, writeSpline, writeMTextFill, writeEdges, hatchLinks, addReactors } from './dxf/entwrite.js'; // dosya uyumu

const R2D = 180 / Math.PI;
const enc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7e]/g, (c) => '\\U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
const num = (v) => {
  const n = Number(v) || 0;
  if (Number.isInteger(n)) return Number.isSafeInteger(n) ? n + '.0' : n.toFixed(1);
  const s = String(n);
  return s.length <= 16 ? s : String(+n.toPrecision(15)); // en çok 15 anlamlı hane: yuvarlama sayıyı değiştirmez
};
export { num as dxfNum };

function parseTemplate(txt) {
  const lines = txt.split(/\r\n|\r|\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([parseInt(lines[i].trim(), 10), lines[i + 1]]);
  return out;
}

class Pairs {
  constructor() { this.a = []; }
  s(c, v) { this.a.push([c, enc(v)]); }
  raw(c, v) { this.a.push([c, String(v)]); }
  f(c, v) { this.a.push([c, num(v)]); }
  i(c, v) { this.a.push([c, String(Math.round(v))]); }
  pt(c, p, z = true) { this.f(c, p?.x || 0); this.f(c + 10, p?.y || 0); if (z) this.f(c + 20, p?.z || 0); }
}

// DXF 370 değerleri (mm*100) -> en yakın standart
function lwCode(idx) {
  const v = lwValue(idx);
  if (idx === 30 || idx === -2) return -2;
  if (idx === 31 || idx === -3) return -3; // r6: Varsayılan (ByLayer'a düşmesin)
  if (v == null) return -1;
  let best = LW_TABLE[0];
  for (const x of LW_TABLE) if (Math.abs(x - v) < Math.abs(best - v)) best = x;
  return best;
}

/** CLASS kaydı gerektiren ölçü türleri (R2004+) */
const DIM_CLASSES = [['ARC_DIMENSION', 'AcDbArcDimension'], ['LARGE_RADIAL_DIMENSION', 'AcDbRadialDimensionLarge']];

/**
 * @param {object} [opts] yazım seçenekleri (eklentilere extW.opts olarak geçer)
 * @param {string} [opts.version] hedef sürüm: AC1018 (varsayılan) … AC1032. Verilirse çıktı bu sürümdedir: kaynak yaması yalnız kaynağın
 *   sürümü uyuyorsa kullanılır (src/dxf/upgrade.js patchKeeps). Verilmezse yama kaynağın sürümünü korur, tam yazım AC1018'dir
 * @param {boolean} [opts.mleaderNative] yerel MULTILEADER yazılsın mı (verilmezse MLEADERDXF); DWG R2000 yolu false verir
 */
export function writeDxf2004(doc, opts = {}) {
  if (EXT.writeView && !opts._view) return EXT.writeView(doc, () => writeDxf2004(doc, { ...opts, _view: true })); // açık BEDIT oturumu (src/ext/blocks.js)
  const undo = [];
  try {
    for (const fn of EXT.dxfPrepares || []) undo.push(fn(doc));
    return writeDxf(doc, opts);
  } finally { while (undo.length) undo.pop()?.(); }
}
function writeDxf(doc, opts) {
  const ver = DXF_VERSIONS[opts?.version] ? opts.version : 'AC1018';
  if (opts?.version && opts.patch !== false && !patchKeeps(doc, ver)) opts = { ...opts, patch: false };
  // sürüm verilmeden kaynak yaması: kaynak R2007+ ise özniteliklerin konum kilidi (280) yazılır; yama olmazsa AC1018 için yeniden kurulur
  const lock = ver > 'AC1018' || (!opts?.version && opts?.patch !== false && srcDxfVersion(doc) > 'AC1018' && patchActive(doc, opts));
  const P = parseTemplate(DXF2004_TEMPLATE);
  const find = (pred, from = 0) => { for (let i = from; i < P.length; i++) if (pred(P[i], i)) return i; return -1; };
  const hsIdx = find((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1;
  let seed = parseInt(P[hsIdx][1], 16);
  const HP = planHandles(doc, P, seed); seed = HP.seed; // d2/dxfpass: özgün tutamaçlar korunur, tohum en büyüğün üstünden
  const H = () => { let h; do h = (seed++).toString(16).toUpperCase(); while (HP.used.has(h)); HP.used.add(h); return h; }; // Ü2.4: keep() ile korunan (tohumun üstündeki) nesne tutamacı ikinci kez verilmez

  const setHeader = (name, pairs) => {
    const i = find((p) => p[0] === 9 && p[1] === name);
    if (i < 0) return;
    let j = i + 1; while (j < P.length && P[j][0] !== 9 && P[j][0] !== 0) j++;
    P.splice(i + 1, j - i - 1, ...pairs);
  };
  keepHeader(doc, P, { num, enc }); // dosya uyumu: kaynağın başlık değişkenleri
  const ext = doc.extents(false) || [0, 0, 100, 100];
  setHeader('$DWGCODEPAGE', [[3, 'ANSI_1254']]);
  setHeader('$INSUNITS', [[70, String(doc.units ?? 4)]]);
  setHeader('$LTSCALE', [[40, num(doc.ltscale || 1)]]);
  setHeader('$PSLTSCALE', [[70, doc.psltscale === 0 ? '0' : '1']]);
  setHeader('$EXTMIN', [[10, num(ext[0])], [20, num(ext[1])], [30, '0.0']]);
  setHeader('$EXTMAX', [[10, num(ext[2])], [20, num(ext[3])], [30, '0.0']]);
  for (const fn of EXT.dxfHeaderHooks || []) { try { for (const [n, pairs] of fn(doc) || []) setHeader(n, pairs); } catch (err) { console.warn('DXF başlık kancası', err); } } // d2x/actrec: $USERI1…

  const tableRange = (name) => {
    const s = find((p, i) => p[0] === 0 && p[1] === 'TABLE' && P[i + 1][1] === name);
    const e = find((p) => p[0] === 0 && p[1] === 'ENDTAB', s);
    const h = P[s + 2][1];
    return { s, e, h };
  };
  const tableNames = (name) => {
    const { s, e } = tableRange(name);
    const set = new Set();
    for (let i = s + 1; i < e; i++) if (P[i][0] === 0) { const j = find((p) => p[0] === 2, i); if (j < e) set.add(P[j][1].toUpperCase()); }
    return set;
  };
  const addRecords = (name, recs) => {
    if (!recs.length) return;
    const { s, e } = tableRange(name);
    insertAll(P, e, recs.flat());
    const ci = find((p) => p[0] === 70, s);
    P[ci][1] = String(+P[ci][1] + recs.length);
  };

  const ensureApp = (name) => { if (!tableNames('APPID').has(name.toUpperCase())) addRecords('APPID', [[[0, 'APPID'], [5, H()], [330, tableRange('APPID').h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbRegAppTableRecord'], [2, name], [70, '0']]]); };

  // ---------- Yazı stilleri (LTYPE gömülü yazıları ve TEXT/MTEXT kod 7 bunlara bağlanır) ----------
  const styles = styleTableSetup(doc, { P, find, tableRange, addRecords, H, num, enc });

  // ---------- Çizgi tipleri ----------
  const ltT = tableRange('LTYPE');
  const haveLt = tableNames('LTYPE');
  const usedLt = new Set();
  const scanLt = (e) => { const n = (e.lineType || '').toUpperCase(); if (n && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(n)) usedLt.add(n); };
  for (const L of doc.layers.values()) if (L.lt && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS', ''].includes(L.lt)) usedLt.add(L.lt);
  for (const n of vpLtypes(doc)) usedLt.add(n); // u2-10a: yalnız pencere geçersiz kılmasında kullanılan çizgi tipi
  for (const [n, d] of doc.ltypes) if (d?._keep) usedLt.add(n); // XBIND ile eklenen
  const ltRecs = [];
  const ltName = (n) => (n === 'BYLAYER' ? 'ByLayer' : n === 'BYBLOCK' ? 'ByBlock' : n === 'CONTINUOUS' ? 'Continuous' : n);

  // ---------- Blok kullanımı ----------
  // dinamik blok eklemesi → duruma özel statik blok; blok tanımlarının içindeki eklemeler (ör. ilişkili dizi VC_ARRAY_n) dahil,
  // aksi halde iç içe ekleme tüm durumların birleşimini taşıyan görünürlük bloğuna başvurur (AutoCAD'de durumlar üst üste çizilir)
  const dynUsed = new Set();
  const dyn = (e) => (e.type === 'INSERT' && doc.blocks.get(e.name)?._vis ? (dynUsed.add(e.name), { ...e, name: staticBlockFor(doc, e) }) : e);
  // eklenti blok başlığı (ör. dış referans: 70 bayrağı 4/8, yol, içeriksiz) — registerBlockWriteHook
  const bwi = (n) => { for (const fn of EXT.blockWriteHooks || []) { try { const r = fn(doc.blocks.get(n), n, doc); if (r) return r; } catch { /* yok say */ } } return null; };
  const ents = doc.order.map((id) => doc.items.get(id)?.e).filter(Boolean).map(dyn);
  // paftalar (kâğıt alanı)
  const lays = (doc.layouts || []).map((l) => ({ l, ents: (l._doc ? l._doc.order.map((id) => l._doc.items.get(id)?.e) : l.entities || []).filter(Boolean).map(dyn) }));
  // yama: ilk pafta kaynakta yoksa başa boş pafta konur; yeni pafta böylece kendi bloğuna yazılır (src/dxf/patchlayouts.js)
  const padLay = patchActive(doc, opts) && firstIsNew(doc);
  if (padLay) lays.unshift({ l: { name: PAD_LAYOUT, tab: 0, min: { x: 0, y: 0 }, max: { x: 420, y: 297 }, viewports: [] }, ents: [] });
  const used = [];
  const usedSet = new Set();
  const visit = (list) => {
    for (const e of list) {
      scanLt(e);
      if (e.type === 'INSERT' && !e._xf && doc.blocks.has(e.name) && !usedSet.has(e.name)) {
        usedSet.add(e.name);
        if (!bwi(e.name)?.noEntities) visit((doc.blocks.get(e.name).entities || []).map(dyn));
        used.push(e.name);
      }
      if (isNativeDim(e.type) && !e._native && e.name && !usedSet.has(e.name) && doc.blocks.has(e.name)) { usedSet.add(e.name); visit((doc.blocks.get(e.name).entities || []).map(dyn)); } // Ü2.10b: ölçü bloğunun içindeki eklemeler (ok blokları) tanımsız kalmasın
      const mb = (e.type === 'MULTILEADER' || e.type === 'MLEADER') && (e._ml?.ins?.name || e._mlr?.ins?.name); // d3b/annot: yerel MLEADER blok içeriği (LEADER + INSERT)
      if (mb && doc.blocks.has(mb) && !usedSet.has(mb)) { usedSet.add(mb); visit((doc.blocks.get(mb).entities || []).map(dyn)); used.push(mb); }
      if (e._mlr?.arrow && doc.blocks.has(e._mlr.arrow)) visit([{ type: 'INSERT', name: e._mlr.arrow }]); // r5: kullanıcı ok bloğu
    }
  };
  visit(ents);
  for (const L of lays) visit(L.ents);
  visit(nativeBlockRefs(doc).map((name) => ({ type: 'INSERT', name }))); // Ü2.10b: DIMSTYLE / DSTYLE'ın başvurduğu ok blokları
  for (const fn of EXT.extraBlocks || []) visit(fn(doc).map((name) => ({ type: 'INSERT', name }))); // eklemesi olmasa da yazılacak bloklar (ext-api registerExtraBlocks)
  visit(dimBlockNames(doc).map((name) => ({ type: 'INSERT', name }))); // r5: ölçü stillerinin kullanıcı ok blokları
  for (const n of x2ExtraBlocks(doc, used)) visit([{ type: 'INSERT', name: n }]); // u2-10a: dinamik blokların kaynak tanımları
  // çizimde eklemesi olmayan tanımlar (şablonun blokları, silinen eklemenin bloğu) da yazılır: yalnız PURGE siler. Anonim (*), dış referansa ait ve
  // yeniden üretilen (_derived) bloklar hariç; görünürlük durumlu bloğun ilk durumu yazılır
  { const names = new Set([...usedSet].map((n) => n.toUpperCase()));
    for (const [n, b] of [...doc.blocks]) {
      if (/^\*|\|/.test(n) || !b || b._xdep || b._xref?.parents?.length || b._derived || b._countTable || names.has(n.toUpperCase()) || dynUsed.has(n)) continue;
      names.add(n.toUpperCase()); visit([dyn({ type: 'INSERT', name: n })]);
    } }
  for (const n of dynUsed) visit(allStateRefs(doc, n).map(dyn)); // kullanılmayan durumlar da (küme gezilirken büyüyebilir)
  for (const [n, d] of doc.ltypes) if (Array.isArray(d?.pattern) && !d._xdep && !/\|/.test(n) && !['BYLAYER', 'BYBLOCK', 'CONTINUOUS'].includes(n) && String(d.pattern) !== String(DEFAULT_LTYPES[n])) usedLt.add(n); // yüklenmiş ama kullanılmayan çizgi tipi
  for (const n of usedLt) {
    if (haveLt.has(n)) continue;
    ltRecs.push(ltypeDxfRecord(n, doc.ltypes.get(n), { H, owner: ltT.h, num, enc, styleHandle: styles.handle, isShape: styles.isShape }));
  }
  addRecords('LTYPE', ltRecs);

  // ---------- Katmanlar ----------
  const lyT = tableRange('LAYER');
  const haveLy = tableNames('LAYER');
  const plotStyle = (() => { const i = find((p, k) => p[0] === 0 && p[1] === 'LAYER'); const j = find((p) => p[0] === 390, i); return j > 0 ? P[j][1] : null; })();
  const lyRecs = [];
  let trApp = false, descApp = false;
  /** Katman kaydının gövdesi (2'den sonrası): renk ikiz indeksiyle (L.aci), çizdirilmeyen katman 290 = 0, saydamlık XDATA'sı */
  const layerBody = (L, noPlot) => {
    const r = [[70, String((L.frozen ? 1 : 0) | (L.vpFrozenNew ? 2 : 0) | (L.locked ? 4 : 0))], ...layerColorPairs(L), [6, enc(ltName(L.lt || 'CONTINUOUS'))]];
    if (noPlot) r.push([290, '0']);
    r.push([370, String(L.lw != null ? L.lw : -3)]);
    if (plotStyle) r.push([390, plotStyle]);
    const tr = layerTrPairs(L);
    if (tr.length) { trApp = true; r.push(...tr); }
    const ds = layerDescPairs(L, enc);
    if (ds.length) { descApp = true; r.push(...ds); }
    return r;
  };
  for (const L of doc.layers.values()) {
    const u = L.name.toUpperCase();
    if (haveLy.has(u)) {
      // şablonda bulunan katman (0, Defpoints): kaydı yerinde güncellenir. Defpoints AutoCAD'de hiçbir zaman çizdirilmez.
      const { s, e } = tableRange('LAYER');
      const i2 = find((p) => p[0] === 2 && String(p[1]).toUpperCase() === u, s + 3);
      if (i2 < 0 || i2 > e) continue;
      let k = i2 + 1; while (P[k][0] !== 0) k++;
      for (let q = i2; q > s; q--) if (P[q][0] === 5) { x2Note(doc, HP, 'lh', L.name, P[q][1]); break; } // u2-10a
      P.splice(i2 + 1, k - i2 - 1, ...layerBody(L, L.plot === false || u === 'DEFPOINTS'));
      continue;
    }
    const lh = H(); x2Note(doc, HP, 'lh', L.name, lh); // u2-10a
    lyRecs.push([[0, 'LAYER'], [5, lh], [330, lyT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbLayerTableRecord'], [2, enc(L.name)], ...layerBody(L, L.plot === false)]);
  }
  addRecords('LAYER', lyRecs);
  if (trApp) ensureApp(TR_APP);
  if (descApp) ensureApp(DESC_APP);

  // ---------- Blok kayıtları ----------
  const brT = tableRange('BLOCK_RECORD');
  const msIdx = find((p, i) => p[0] === 2 && p[1] === '*Model_Space' && i > brT.s && i < brT.e);
  let msHandle = null;
  for (let i = msIdx; i > brT.s; i--) if (P[i][0] === 5) { msHandle = P[i][1]; break; }
  const brHandles = new Map();
  let vcApp = false; // tablo / LAYOUT kaydında VOLTCAD XDATA'sı var: APPID kaydı
  const brRecs = used.map((name) => {
    const h = H(); brHandles.set(name, h); x2Note(doc, HP, 'bh', name, h);
    // blok birimi, parçalanamazlık, eşit ölçek: AC1018'de 70/280/281 grupları yok (R2007'de geldi) → AutoCAD'in kendi XDATA'sı
    const xd = blockXdataPairs(blockProps(doc.blocks.get(name))), ds = dynStateItems(doc.blocks.get(name), enc);
    if (ds.length) { if (!xd.some((p) => p[0] === 1001 && p[1] === 'VOLTCAD')) xd.push([1001, 'VOLTCAD']); xd.push(...ds); } // dinamik bloğun durum bloğu
    if (xd.some((p) => p[0] === 1001 && p[1] === 'VOLTCAD')) vcApp = true;
    return [[0, 'BLOCK_RECORD'], [5, h], [330, brT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, enc(name)], [340, '0'], ...xd];
  });
  addRecords('BLOCK_RECORD', brRecs);

  // ---------- Varlık yazımı ----------
  const out = new Pairs();
  let inPaper = false;
  let inBlockDef = false, inDimBlock = false; // inDimBlock: ölçünün kendi *D bloğu
  const dimBlocks = []; // anonim ölçü blokları [{name, br, ents}]
  const dimStyles = new Map(); // anahtar → ad
  let dimN = 0;
  const anonNames = new Set();
  const dimName = (pre = 'D') => { let n; do n = pre === 'D' ? `*D${++dimN}` : `*${pre}${200000 + ++dimN}`; while (doc.blocks.has(n) || anonNames.has(n)); anonNames.add(n); return n; }; // Ü2.10b: kaynağın blok adlarıyla çakışmaz
  const common = (type, e, owner, sub) => {
    const h = HP.handleFor(e, H, inBlockDef);
    out.raw(0, type); out.raw(5, h); out.raw(330, owner); out.raw(100, 'AcDbEntity');
    if (inPaper) out.i(67, 1);
    out.s(8, e.layer || '0');
    const lt = (e.lineType || '').toUpperCase();
    if (lt && lt !== 'BYLAYER') out.s(6, ltName(lt));
    const ci = e.colorIndex;
    if (ci === 0) out.i(62, 0);
    else if (ci >= 1 && ci <= 255) out.i(62, ci);
    else if (ci > 256 && e.color != null && e.color >= 0) { out.i(62, nearestAci('#' + (e.color & 0xffffff).toString(16).padStart(6, '0'))); out.i(420, e.color & 0xffffff); if (typeof e.colorName === 'string' && e.colorName.trim()) out.s(430, e.colorName); } // 430: renk kitabı adı (KİTAP$RENK)
    else if (e._hex) { out.i(62, nearestAci(e._hex)); out.i(420, parseInt(e._hex.slice(1), 16)); }
    const lw = lwCode(e.lineweight);
    if (lw !== -1) out.i(370, lw);
    if (e.lineTypeScale && e.lineTypeScale !== 1) out.f(48, e.lineTypeScale);
    if (e.isVisible === false) out.i(60, 1);
    const tr = entityTrCode(e);
    if (tr != null) out.i(440, tr); // saydamlık (R2004+)
    if (sub) out.raw(100, sub);
    // kalınlık (39): AcDbLine / AcDbCircle / AcDbText alt sınıfının ilk grubu (POINT, SOLID/TRACE ve LWPOLYLINE kendi yerinde)
    if (e.thickness && sub && (type === 'LINE' || type === 'CIRCLE' || type === 'ARC' || sub === 'AcDbText')) out.f(39, e.thickness);
    return h;
  };
  const extr = (e) => writeNormal(out, e.extrusionDirection);

  const textBody = (t) => {
    const el = t.startPoint?.z ?? t.elevation ?? 0;
    out.pt(10, { ...t.startPoint, z: el }); out.f(40, t.textHeight || 2.5); out.s(1, t.text ?? '');
    if (t.rotation) out.f(50, t.rotation * R2D);
    if (t.xScale && t.xScale !== 1) out.f(41, t.xScale);
    if (t.obliqueAngle) out.f(51, t.obliqueAngle * R2D);
    out.s(7, styles.name(t.styleName));
    if (t.generationFlag & 6) out.i(71, t.generationFlag & 6); // ters / baş aşağı yazı

    if (t.halign) out.i(72, t.halign);
    if (t.halign || t.valign) { const p = t.endPoint && (t.endPoint.x || t.endPoint.y) ? t.endPoint : t.startPoint; out.pt(11, { ...p, z: el }); }
  };

  /** Adlandırılmış ölçü stili: {name, xd} (xd: ölçünün stilden farkları, ACAD "DSTYLE" XDATA'sı) ya da null — src/ext/dimstyle.js */
  const dimRef = (e) => { if (!e?.styleName || !doc._dimStyles) return null; try { return EXT.dimStyleRef?.(e, extW) || null; } catch (err) { console.warn('Ölçü stili kancası', err); return null; } };
  const dimXdata = (e) => { const r = dimRef(e); if (!r) return; if (!r.xd) { (extW.dimKept ||= new WeakSet()).add(e); return; } (extW.dstyled ||= new WeakSet()).add(e); for (const [c, v] of r.xd || []) out.a.push([c, c === 1000 ? enc(v) : String(v)]); };
  /** Ölçü stili: ölçünün yazı/ok/hane özelliklerine göre DIMSTYLE kaydı (ortak değerler tek kayıt) */
  function dimStyleFor(e) {
    const ref = dimRef(e); // adlandırılmış stil (DIMSTYLE tablosunda gerçek kaydı var)
    if (ref) return ref.name;
    if (!e._native) return 'Standard';
    const txt = e._dimTxt || 2.5, asz = e._dimAsz || txt;
    const rec = { ...styleFromDim(e, 'x'), DIMTXT: txt, DIMASZ: asz, DIMEXO: e._dimExo ?? txt * 0.25, DIMEXE: e._dimExe ?? txt * 0.5, DIMGAP: e._dimGap || txt * 0.25, DIMDEC: e._prec ?? 2 };
    const key = JSON.stringify(rec);
    if (dimStyles.has(key)) return dimStyles.get(key).name;
    let n = 1, name = 'VOLTCAD'; // Ü2.10b: kaynağın aynı adlı kaydıyla çakışmaz
    while (doc._nat?.ds?.[name] || [...dimStyles.values()].some((d) => d.name === name)) name = `VOLTCAD_${++n}`;
    dimStyles.set(key, { name, rec: { ...rec, name } });
    return name;
  }

  /** Gerçek DIMENSION nesnesi + anonim *D bloğu; desteklenmeyen türde false döner (patlatılarak yazılır) */
  function writeDimension(e, owner) {
    const k = e._kind || null;
    // DWG/DXF'ten okunan ölçü (VoltCAD dışı): tür 70 grubundan; açısal/koordinat ölçülerde de 13/14 noktaları bulunduğundan
    // yalnız 13/14 varlığına bakılırsa doğrusal sanılıp yanlış türde yazılır (ikinci kuşakta açı → doğrusal ölçü)
    const raw = !e._native && !k ? (e.dimensionType ?? 0) & 15 : null;
    const linear = !k && (raw == null || raw <= 1) && e.subDefinitionPoint1 && e.subDefinitionPoint2;
    // çap/yarıçap (3/4), 3 noktalı açı (5), koordinat (6) — libredwg-web adları: definitionPoint = 10, centerPoint = 15,
    // subDefinitionPoint1/2 = 13/14, leaderLength = 40; 2 doğrulu açı (2) ve eksik noktalı ölçü patlatılarak yazılır
    const s12 = !!(e.subDefinitionPoint1 && e.subDefinitionPoint2);
    const rawKind = raw === 3 || raw === 4 ? !!e.centerPoint : raw === 5 ? s12 && !!e.centerPoint : raw === 6 ? s12 : false;
    if (!linear && !rawKind && !['rad', 'dia', 'ang', 'ord', 'jog'].includes(k)) return false;
    // blok içeriği: ölçünün çizimi (katman 0, renk ByBlock)
    const e0 = e;
    let ents;
    const src = !e._native && e.name && doc.blocks.get(e.name);
    if (src?.entities?.length) ents = structuredClone(src.entities); // DWG'den gelen ölçü: özgün blok görünümü korunur
    else {
      const prims = [];
      tess({ ...e, layer: '0', colorIndex: 0, name: undefined, _native: true }, { m: I, layer: null, color: null, blocks: doc.blocks, styles: doc.textStyles, depth: 0, pass: fullTessPass() }, prims);
      ents = primsToEntities(prims).map((x) => ({ ...x, layer: '0', colorIndex: x.colorIndex === 256 ? 0 : x.colorIndex, lineType: '' }));
    }
    if (!ents.length) return false;
    const name = dimName(), br = H();
    dimBlocks.push({ name, br, ents });
    const P3 = (p) => ({ x: p?.x || 0, y: p?.y || 0, z: 0 });
    let type, def, mid = e.textPoint, sub = [];
    if (rawKind) {
      type = (e.dimensionType ?? raw) & (15 | 64); def = e.definitionPoint || { x: 0, y: 0 };
      if (raw === 3 || raw === 4) sub = [[raw === 4 ? 'AcDbRadialDimension' : 'AcDbDiametricDimension', [[15, e.centerPoint]], null, e.leaderLength || 0]];
      else if (raw === 5) sub = [['AcDb3PointAngularDimension', [[13, e.subDefinitionPoint1], [14, e.subDefinitionPoint2], [15, e.centerPoint]]]];
      else sub = [['AcDbOrdinateDimension', [[13, e.subDefinitionPoint1], [14, e.subDefinitionPoint2]]]];
    } else if (linear) {
      const g = dimGeometry(e);
      const aligned = ((e.dimensionType ?? 0) & 15) === 1;
      type = aligned ? 1 : 0;
      def = e.definitionPoint || e.subDefinitionPoint2;
      if (!mid) mid = { x: (g.q1.x + g.q2.x) / 2, y: (g.q1.y + g.q2.y) / 2 };
      if (e._textMoved && e.textPoint) type |= 128;
      // DXF: 50 (döndürme açısı) AcDbAlignedDimension altında, ardından AcDbRotatedDimension işareti
      sub = [['AcDbAlignedDimension', [[13, e.subDefinitionPoint1], [14, e.subDefinitionPoint2]], aligned ? null : (e.rotationAngle || 0) * R2D, null, e._obl != null ? (e._obl + Math.atan2(g.uy, g.ux)) * R2D : null]];
      if (!aligned) sub.push(['AcDbRotatedDimension', []]);
      e = { ...e, _meas: g.meas }; // 42: ham ölçü, DIMLFAC'sız (AutoCAD gibi)
    } else if (k === 'rad' || k === 'dia' || k === 'jog') {
      const c = e.centerPoint, a = e.arcPoint, L = Math.hypot(a.x - c.x, a.y - c.y) || 1, r = e.radius;
      const on = { x: c.x + (a.x - c.x) / L * r, y: c.y + (a.y - c.y) / L * r }, opp = { x: c.x - (a.x - c.x) / L * r, y: c.y - (a.y - c.y) / L * r };
      type = k === 'dia' ? 3 : 4;
      def = k === 'dia' ? opp : c;
      mid = mid || a;
      sub = [[k === 'dia' ? 'AcDbDiametricDimension' : 'AcDbRadialDimension', [[15, on]], null, Math.abs(L - r)]];
    } else if (k === 'ang') {
      type = 5; def = e.textPoint || e.arcPoint;
      sub = [['AcDb3PointAngularDimension', [[13, e.firstPoint], [14, e.arcPoint], [15, e.centerPoint]]]];
    } else if (k === 'ord') {
      type = 6 | (e._axis === 'X' ? 64 : 0); def = e.basePoint || { x: 0, y: 0 };
      sub = [['AcDbOrdinateDimension', [[13, e.firstPoint], [14, e.textPoint]]]];
    }
    if (e0._native) { const tb = dimTextBox(e0, { measure: textWidth }); const mv = e0._txtPt || (e0._textMoved && e0.textPoint); if (tb) mid = mv && Math.hypot(mv.x - tb.x, mv.y - tb.y) < tb.h ? mv : tb; if (e0._txtPt) type |= 128;
      if (tb && (k === 'rad' || k === 'dia') && !e0._txtPt) { const c = e.centerPoint, a = e.arcPoint, r = e.radius, L = Math.hypot(a.x - c.x, a.y - c.y) || 1; if (L <= r && ((tb.x - c.x) * (a.x - c.x) + (tb.y - c.y) * (a.y - c.y)) / L > r) sub[0][3] = 2 * (e._dimAsz || e._dimTxt || 2.5); } // sığmayıp dışarı çıkan yazı: çizilen kılavuz boyu
    } // 11: yazının gerçek ortası
    common('DIMENSION', e, owner, 'AcDbDimension');
    out.s(2, name); out.pt(10, P3(def)); out.pt(11, P3(mid || def));
    out.i(70, type | 32); out.i(71, 5);
    if (e._meas != null) out.f(42, e._meas);
    out.s(1, e.text && e.text !== '<>' ? e.text : '');
    if (e0._native && e0._txtRot) out.f(53, e0._txtRot * R2D);
    const oa = k === 'ord' || (rawKind && raw === 6) ? ordAngle(e) : 0;
    if (oa) out.f(51, -oa * R2D); // ölçülen X ekseninin açısı (eksi işaretli)
    out.s(3, dimStyleFor(e));
    for (const [cls, pts, rot, leader, obl] of sub) {
      out.raw(100, cls);
      for (const [c, p] of pts) out.pt(c, P3(p));
      if (leader != null) out.f(40, leader);
      if (rot != null) out.f(50, rot);
      if (obl != null) out.f(52, obl);
    }
    dimXdata(e0);
    return true;
  }

/** MLEADER → düzenlenebilir LEADER(lar) + MTEXT (DXF 2004'te MLEADER yerine; ok boyu kendi DIMSTYLE kaydıyla) */
  function writeMLeader(e, owner) {
    const secs = e.leaderSections || [];
    if (!secs.length) return false;
    const h = e.textHeight || 2.5, as = e.arrowheadSize || h;
    const style = dimStyleFor({ _native: true, _dimTxt: h, _dimAsz: as, _prec: 2 });
    let n = 0;
    for (const sec of secs) {
      for (const ln of sec.leaderLines || []) {
        const v = [...(ln.vertices || [])];
        if (sec.lastLeaderLinePoint) v.push(sec.lastLeaderLinePoint);
        if (sec.lastLeaderLinePoint && sec.doglegVector && e.doglegEnabled !== false) {
          const p = sec.lastLeaderLinePoint, d = sec.doglegVector, L = sec.doglegLength || e.doglegLength || 0;
          if (L > 0) v.push({ x: p.x + d.x * L, y: p.y + d.y * L });
        }
        if (v.length < 2) continue;
        common('LEADER', e, owner, 'AcDbLeader');
        out.s(3, style); out.i(71, 1); out.i(72, 0); out.i(73, 3); out.i(74, 0); out.i(75, 0);
        out.f(40, h); out.f(41, 0); out.i(76, v.length);
        for (const p of v) out.pt(10, { x: p.x, y: p.y, z: 0 });
        n++;
      }
    }
    if (e.textContent && e.textAnchor) {
      const rot = e.textDirection ? Math.atan2(e.textDirection.y, e.textDirection.x) : e.textRotation || 0;
      writeEnt({ type: 'MTEXT', layer: e.layer, colorIndex: e.colorIndex, color: e.color, insertionPoint: { x: e.textAnchor.x, y: e.textAnchor.y, z: 0 }, textHeight: h, rectWidth: e.textWidth || 0, attachmentPoint: 1, text: e.textContent, rotation: rot, lineSpacing: e.textLineSpacingFactor || 1 }, owner);
      n++;
    }
    return n > 0;
  }

  // eklenti yazıcılarına verilen arayüz
  const extW = {
    get out() { return out; }, common, writeEnt: (x, o) => writeEnt(x, o), H, num, enc, dimStyleFor: (x) => dimStyleFor(x), dimXdata: (x) => dimXdata(x), ensureApp,
    get inBlockDef() { return inBlockDef; }, get inPaper() { return inPaper; }, doc, P, find, tableRange, addRecords,
    addBlock: (name, ents) => { if (used.includes(name)) return brHandles.get(name); /* eklemesi de olan *D bloğu zaten yazıldı */ const br = H(); dimBlocks.push({ name, br, ents }); return br; },
  };
  extW.handles = HP; // d2/dxfpass: tutamaç planı (handleFor / keep / written / note)
  extW.dimName = dimName; // Ü2.10b
  extW.last = []; // Ü2.10b: ölçü stilleri yazıldıktan sonra
  extW.late = []; // u2-1-ole: geç sonlandırıcılar (eklenti finalizer'ı ekler; sıra bağımsız)
  extW.opts = opts || {}; // u2-1-ole-fix: çağıranın seçenekleri (ör. DWG yolu mleaderNative: false)

  // u2-3-dxf-yama: kaynak DXF'ten açılan çizimde her üst düzey varlığın yazdığı kayıtlar işaretlenir (kayıt başı çifti → nesne)
  const marks = patchActive(doc, opts) ? new Map() : null;
  extW.srcPtr = marks ? new Map() : null;
  extW.acdsSrc = marks ? doc._acdsSab : null; // Ü2.10b: ACIS verisi kaynağın ACDSDATA bölümünde kalır
  let markDepth = 0, markBlock = null, markLayout = null;
  const stubbed = (extW.stubbed = new Set());
  const lean = marks && stubOptions.enabled && opts.stub !== false && doc.items.size >= stubOptions.min;
  if (lean) for (const fn of EXT.dxfWriters) fn.prepare?.(extW); // kayıt anı alanları (KAYITTARIHI…) değişmeyenler belirlenmeden güncellenir
  const same = lean ? patchUnchanged(doc, opts) : null;
  const observers = same ? EXT.dxfWriters.filter((fn) => fn.observer) : null;
  function writeEnt(e, owner) {
    if (!marks || markDepth) return writeEnt0(e, owner);
    const a = out.a, s0 = a.length;
    markDepth++;
    const stub = !!same && !inBlockDef && same.has(e) && stubbable(e, doc.blocks);
    try {
      if (stub) { for (const fn of observers) fn(e, owner, extW); writeStub(a, e, owner, (x) => HP.handleFor(x, H, false)); stubbed.add(e); vcApp = true; } else writeEnt0(e, owner);
    } finally { markDepth--; }
    if (out.a !== a) return;
    const m = { e, h: e?.handle, blk: inBlockDef ? markBlock : null, lay: inPaper ? markLayout : null, stub };
    for (let i = s0; i < a.length; i++) if (a[i][0] === 0) marks.set(a[i], m);
  }
  function writeEnt0(e, owner) {
    if (e._src) return; // altlık resim DXF'e gömülemez (.vcad ile saklanır)
    for (const fn of EXT.dxfWriters) if (fn(e, owner, extW)) return;
    // Ölçünün *D bloğunda da maske olabilir. Geometri araçları yüklenmemişse kendine tekrar patlatma.
    if (e.type === 'WIPEOUT' && wipeoutDxfWriter(e, owner, extW)) return;
    if (e.type === 'DIMENSION' && !inDimBlock && !e._xf && writeDimension(e, owner)) return;
    if ((e.type === 'MULTILEADER' || e.type === 'MLEADER') && (EXT.mleaderWriter?.(e, owner, extW) || (!e._xf && writeMLeader(e, owner)))) return; // d3b/annot: yerel MLEADER
    if (e.type === 'VSOLID') return writeVSolid(e, owner); // d3a/kernel3d (_xf ağa uygulanır)
    if (isOle(e)) return writeOle(e, owner); // u2-1-ole (_xf köşelere uygulanır; veri yoksa yazılmaz — kayıp raporunda)
    if (e._xf) return writeExploded(e, owner);
    switch (e.type) {
      case 'LINE': common('LINE', e, owner, 'AcDbLine'); out.pt(10, e.startPoint); out.pt(11, e.endPoint); extr(e); return; // 210: kalınlık yönü
      case 'CIRCLE': common('CIRCLE', e, owner, 'AcDbCircle'); out.pt(10, e.center); out.f(40, e.radius); extr(e); return;
      case 'ARC': common('ARC', e, owner, 'AcDbCircle'); out.pt(10, e.center); out.f(40, e.radius); extr(e); out.raw(100, 'AcDbArc'); out.f(50, e.startAngle * R2D); out.f(51, e.endAngle * R2D); return;
      case 'ELLIPSE': common('ELLIPSE', e, owner, 'AcDbEllipse'); out.pt(10, e.center); out.pt(11, e.majorAxisEndPoint); extr(e); out.f(40, e.axisRatio); out.f(41, e.startAngle); out.f(42, e.endAngle); return;
      case 'LWPOLYLINE': case 'POLYLINE2D': {
        if (e.type === 'POLYLINE2D') return writePolyline(e, owner, { out, common }, (q, a0) => writePassAttrib(q, a0, extW));
        const v = (e.vertices || []).filter((q) => !(q.flag & 16));
        common('LWPOLYLINE', e, owner, 'AcDbPolyline');
        out.i(90, v.length); out.i(70, (e.flag || 0) & 129); // 1 kapalı, 128 çizgi tipi üretimi
        const W = polyWidths(e, v);
        if (W.constant) out.f(43, W.constant);
        if (e.elevation) out.f(38, e.elevation);
        if (e.thickness) out.f(39, e.thickness);
        v.forEach((q, i) => { out.f(10, q.x); out.f(20, q.y); if (W.per) { out.f(40, W.per[i][0]); out.f(41, W.per[i][1]); } if (q.bulge) out.f(42, q.bulge); });
        extr(e);
        return;
      }
      case 'POLYLINE3D': return writePolyline(e, owner, { out, common }, (q, a0) => writePassAttrib(q, a0, extW));
      case 'SPLINE':
        if (opts.dwg && (e.flag & 1) && !(e.controlPoints?.length >= 2) && e.fitPoints?.length > 2) { // R2000 DWG'de uydurma eğrisinin kapalı bayrağı yok: denetim noktalarıyla
          const B = beziersOf(e); if (B?.length) e = { ...e, ...splineOf(B, {}, true) };
        }
        if ((e.controlPoints || []).length < 2 && (e.fitPoints || []).length < 2) return;
        common('SPLINE', e, owner, 'AcDbSpline'); writeSpline(e, out, uniformKnots);
        return;
      case 'POINT': common('POINT', e, owner, 'AcDbPoint'); out.pt(10, e.position); if (e.thickness) out.f(39, e.thickness); extr(e); if (e.angle) out.f(50, e.angle * R2D); return;
      case 'SOLID': case 'TRACE': {
        common(e.type, e, owner, 'AcDbTrace');
        const c4 = e.corner4 || e.corner3;
        [e.corner1, e.corner2, e.corner3, c4].forEach((p, k) => out.pt(10 + k, p));
        if (e.thickness) out.f(39, e.thickness);
        extr(e); return;
      }
      case '3DFACE': {
        common('3DFACE', e, owner, 'AcDbFace');
        const c4 = e.corner4 || e.corner3;
        [e.corner1, e.corner2, e.corner3, c4].forEach((p, k) => out.pt(10 + k, p));
        if (e.flag & 15) out.i(70, e.flag & 15); // görünmez kenar bayrakları
        return;
      }
      case 'TEXT': common('TEXT', e, owner, 'AcDbText'); textBody(e); extr(e); out.raw(100, 'AcDbText'); if (e.valign) out.i(73, e.valign); return;
      case 'MTEXT': {
        common('MTEXT', e, owner, 'AcDbMText');
        out.pt(10, e.insertionPoint); out.f(40, e.textHeight || 2.5); out.f(41, e.rectWidth || 0);
        out.i(71, e.attachmentPoint || 1); out.i(72, e.drawingDirection || 1);
        const s = enc(String(e.text || '').replace(/\t/g, '^I').replace(/\r?\n/g, '\\P')); // ham satır sonu boşluğa dönüşmesin
        for (let k = 0; k + 250 < s.length; k += 250) out.raw(3, s.slice(k, k + 250));
        out.raw(1, s.slice(Math.floor(Math.max(0, s.length - 1) / 250) * 250));
        out.s(7, styles.name(e.styleName)); extr(e);
        if (e.direction && (e.direction.x || e.direction.y || e.direction.z)) out.pt(11, e.direction); else if (e.rotation) out.f(50, e.rotation * R2D);
        if ((e.lineSpacing && e.lineSpacing !== 1) || e.lineSpacingStyle === 2) { out.i(73, e.lineSpacingStyle === 2 ? 2 : 1); out.f(44, e.lineSpacing || 1); } // 73: 1 en az, 2 tam
        if (!dwgTarget(opts)) writeMTextFill(e, out); else if (opts.lost && e.backgroundFill & 19) opts.lost.fill = (opts.lost.fill || 0) + 1; // R2000'de yok: DWGOUT raporu sayar
        return;
      }
      case 'ATTDEF': {
        const t = typeof e.text === 'object' ? e.text : e;
        common('ATTDEF', e, owner, 'AcDbText'); textBody({ ...t, text: t.text || '' }); extr(t); out.raw(100, 'AcDbAttributeDefinition');
        out.s(3, e.prompt || e.tag || ''); out.s(2, e.tag || 'TAG'); out.i(70, e.flags || 0); if (e.fieldLength) out.i(73, e.fieldLength); if (t.valign) out.i(74, t.valign);
        if (lock) out.i(280, e.lockPosition || e.lockPositionFlag ? 1 : 0); // konum kilidi (R2007+)
        return;
      }
      case 'INSERT': {
        if (!doc.blocks.has(e.name)) return writeExploded(e, owner);
        const atts = (e.attribs || []).filter((a) => a.type === 'ATTRIB');
        const ih = common('INSERT', e, owner, 'AcDbBlockReference');
        if (atts.length) out.i(66, 1);
        out.s(2, e.name); out.pt(10, e.insertionPoint);
        if ((e.xScale ?? 1) !== 1) out.f(41, e.xScale);
        if ((e.yScale ?? 1) !== 1) out.f(42, e.yScale);
        if ((e.zScale ?? 1) !== 1) out.f(43, e.zScale);
        if (e.rotation) out.f(50, e.rotation * R2D);
        if ((e.columnCount || 1) > 1) { out.i(70, e.columnCount); out.f(44, e.columnSpacing || 0); }
        if ((e.rowCount || 1) > 1) { out.i(71, e.rowCount); out.f(45, e.rowSpacing || 0); }
        extr(e);
        if (atts.length) {
          for (const a of atts) {
            const t = typeof a.text === 'object' ? a.text : a;
            const a0 = out.a.length;
            common('ATTRIB', a, ih, 'AcDbText'); textBody({ ...t, text: t.text || '' }); extr(t);
            out.raw(100, 'AcDbAttribute'); out.s(2, a.tag || 'TAG'); out.i(70, a.flags || 0); if (a.fieldLength) out.i(73, a.fieldLength); if (t.valign) out.i(74, t.valign);
            if (lock) out.i(280, a.lockPosition || a.lockPositionFlag ? 1 : 0);
            if (a._pass) writePassAttrib(a, a0, extW);
          }
          const a0 = out.a.length;
          common('SEQEND', Object.assign(Object.create(e), { handle: e._seq?.handle }), ih);
          if (e._seq?._pass) writePassAttrib(e._seq, a0, extW);
        }
        return;
      }
      case 'HATCH': return writeHatch(e, owner);
      case 'XLINE': case 'RAY': {
        const b = e.firstPoint || e.basePoint || e.position, d = e.unitDirection || e.direction;
        if (!b || !d) return;
        common(e.type, e, owner, e.type === 'XLINE' ? 'AcDbXline' : 'AcDbRay'); out.pt(10, b); out.pt(11, d); return;
      }
      case 'VIEWPORT': case '3DSOLID': case 'REGION': case 'BODY':
        return;
      default: return writeExploded(e, owner);
    }
  }

  /**
   * u2-1-ole: libredwg-web OLE2FRAME (DWG kaynağı) → DXF OLE2FRAME kaydı. Eskiden sessizce atlanıyordu (AutoCAD'e geri giden
   * dosyada Excel tablosu kayboluyordu). DXF kaynağı dxfpass.js'te ham gövdesiyle yazılır; bu yol geçiş verisi yoksa çalışır.
   * Kayıt ENTITIES sonuna taşınır (libredwg-web tanımadığı varlıkta okumayı keser — dxfpass ham kayıtlarıyla aynı kural).
   */
  function writeOle(e, owner) {
    if (e._pass?.raw) return; // DXF kaynağı: ham gövde dxfpass.js'te (DXFPASS = 0 ise bilinçli olarak yazılmaz)
    const pairs = olePairsFromDwg(e, { m: e._xf || null, paper: inPaper });
    if (!pairs) return;
    const start = out.a.length;
    common('OLE2FRAME', e, owner, null);
    for (const [c, v] of pairs) out.a.push([c, c === 3 ? enc(v) : String(v)]);
    if (!inBlockDef) (extW.tail ||= new WeakSet()).add(out.a[start]);
  }

  // taramanın sınır nesneleri: özgün tutamaç → varlık (ilk ilişkili taramada kurulur); yazılan sınır tutamacı → tarama tutamaçları
  const hatchRx = new Map();
  let entIdx = null;
  const entByHandle = (h) => {
    if (!entIdx) { entIdx = new Map(); const add = (l) => { for (const x of l || []) { const n = normHandle(x?.handle); if (n && !entIdx.has(n)) entIdx.set(n, x); } }; add(ents); for (const L of lays) add(L.ents); for (const n of used) add(doc.blocks.get(n)?.entities); }
    return entIdx.get(h);
  };
  function writeHatch(e, owner) {
    // kenar tipli yollar yazılabiliyorsa birebir, değilse yaylı köşelere çevrilerek yazılır (src/hatchgeom.js); boş yol yazılmaz
    const paths = (e.boundaryPaths || []).map((bp, k) => ({ bp, k, vertices: bp.vertices || pathVertices(bp) })).filter((p) => p.vertices.length >= 2);
    // tek yolun halkası (WCS): bütün taramadan alınsa ada biçimi (75) iç yolları eler, sıra kayardı
    const ring = (k) => { const o = []; tess(Object.assign(Object.create(e), { boundaryPaths: [e.boundaryPaths[k]], hatchStyle: 0, solidFill: 1 }), { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, pass: fullTessPass() }, o); return o.find((p) => p.t === 'fill')?.rings[0] || []; };
    if (!paths.length) return;
    common('HATCH', e, owner, 'AcDbHatch');
    const hh = out.a[out.a.findLastIndex((p) => p[0] === 0) + 1][1];
    out.f(10, 0); out.f(20, 0); out.f(30, e.elevation || 0);
    if (e.extrusionDirection?.z < -0.5 || isTilted(e.extrusionDirection)) extr(e); else { out.f(210, 0); out.f(220, 0); out.f(230, 1); }
    const solid = e.solidFill === 1 || /^SOLID$/i.test(e.patternName || '');
    out.s(2, solid ? 'SOLID' : e.patternName || 'ANSI31'); out.i(70, solid ? 1 : 0);
    const links = dwgTarget(opts) || (!(inBlockDef || inPaper) && (e._hsrc || e._hassoc || +e.associativity !== 1)) ? null : hatchLinks(e, ring, { HP, blocks: doc.blocks, byHandle: entByHandle });
    out.i(71, links ? 1 : 0); // model uzayında izlenen bağı (_hsrc / _hassoc) hatchsource.js yazar; burada blok / pafta taraması ve yalnız bazı yolları bağlı tarama
    out.i(91, paths.length);
    for (const { bp, k, vertices } of paths) {
      if (bp.vertices || !writeEdges(bp, out)) {
        out.i(92, (bp.boundaryPathTypeFlag || 1) | 2);
        const hasB = vertices.some((v) => v.bulge);
        out.i(72, hasB ? 1 : 0); out.i(73, 1); out.i(93, vertices.length);
        for (const v of vertices) { out.f(10, v.x); out.f(20, v.y); if (hasB) out.f(42, v.bulge || 0); }
      }
      out.i(97, links?.[k].length || 0);
      for (const h of links?.[k] || []) { out.raw(330, h); if (!marks) { if (!hatchRx.has(h)) hatchRx.set(h, []); if (!hatchRx.get(h).includes(hh)) hatchRx.get(h).push(hh); } }
    }
    out.i(75, e.hatchStyle || 0); out.i(76, !solid && [0, 2].includes(e.patternType) ? e.patternType : 1); // 0 kullanıcı tanımlı, 1 öntanımlı, 2 özel (.PAT)
    if (!solid) {
      out.f(52, ((e.patternAngle || 0) * R2D)); out.f(41, e.patternScale || 1); out.i(77, e.patternDouble ? 1 : 0);
      const lines = defLinesOf(e); // tanım çizgisi yoksa yerleşik desenden (src/hatchpat.js)
      out.i(78, lines.length);
      for (const L of lines) {
        out.f(53, L.angle * R2D); out.f(43, L.base?.x || 0); out.f(44, L.base?.y || 0); out.f(45, L.offset?.x || 0); out.f(46, L.offset?.y || 0);
        const d = L.dashLengths || [];
        out.i(79, d.length); for (const x of d) out.f(49, x);
      }
    }
    const seeds = (e.seedPoints || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    out.i(98, seeds.length); for (const p of seeds) { out.f(10, p.x); out.f(20, p.y); }
    for (const [c, v, t] of gradientDxfPairs(e)) { if (t === 's') out.s(c, v); else if (t === 'f') out.f(c, v); else out.i(c, v); } // gradyan 450–470
  }

  // d3a/kernel3d: VSOLID → POLYFACE MESH (POLYLINE 70=64; köşe VERTEX 70=192, yüz kaydı VERTEX 70=128, 71–73 1 tabanlı,
  // negatif = görünmez kenar). 71/72 16 bitlik olduğundan büyük ağ parçalara bölünür; e._pfChunk: eklentinin (src/ext/solid3d.js)
  // XDATA işaretiyle tek tek yazdırdığı parça. Ağ okunamazsa nesne yazılmaz.
  function writeVSolid(e, owner) {
    let chunks;
    if (e._pfChunk) chunks = [e._pfChunk];
    else { try { chunks = polyfaceChunks(xfMesh(decodeMesh(e.mesh), e._xf || null)); } catch { return; } }
    for (const c of chunks) {
      const ph = common('POLYLINE', e, owner, 'AcDbPolyFaceMesh');
      out.i(66, 1); out.f(10, 0); out.f(20, 0); out.f(30, 0); out.i(70, 64); out.i(71, c.verts.length); out.i(72, c.faces.length);
      for (const v of c.verts) { common('VERTEX', e, ph, 'AcDbVertex'); out.raw(100, 'AcDbPolyFaceMeshVertex'); out.f(10, v[0]); out.f(20, v[1]); out.f(30, v[2]); out.i(70, 192); }
      for (const f of c.faces) { common('VERTEX', e, ph, 'AcDbFaceRecord'); out.f(10, 0); out.f(20, 0); out.f(30, 0); out.i(70, 128); out.i(71, f[0]); out.i(72, f[1]); out.i(73, f[2]); }
      common('SEQEND', e, ph);
    }
  }

  function writeExploded(e, owner) {
    const prims = [];
    tess(e, { m: I, layer: null, color: null, blocks: doc.blocks, depth: 0, styles: doc.textStyles, pass: fullTessPass() }, prims); // Ü7: kayıtta açılım kesilmez
    for (const x of primsToEntities(prims)) {
      if (x.colorIndex === undefined && x.color == null) x.colorIndex = 256;
      writeEnt(x, owner);
    }
  }

  // Bloklar
  const blk = new Pairs();
  const saveOut = out.a;
  for (const name of used) {
    const b = doc.blocks.get(name);
    const bh = brHandles.get(name);
    const bp = b.basePoint || { x: 0, y: 0, z: 0 };
    blk.raw(0, 'BLOCK'); blk.raw(5, H()); blk.raw(330, bh); blk.raw(100, 'AcDbEntity'); blk.s(8, '0'); blk.raw(100, 'AcDbBlockBegin');
    const bx = bwi(name);
    blk.s(2, name); blk.i(70, bx?.flags ?? (name.startsWith('*') ? 1 : (b.entities || []).some((x) => x.type === 'ATTDEF') ? 2 : 0)); blk.pt(10, bp); blk.s(3, name); if (bx?.path) blk.s(1, bx.path); else blk.raw(1, '');
    const desc = blockProps(b).d;
    if (desc) blk.s(4, desc);
    out.a = [];
    inBlockDef = true; markBlock = name;
    for (const be of bx?.noEntities ? [] : b.entities || []) writeEnt(dyn(be), bh);
    inBlockDef = false; markBlock = null;
    pushAll(blk.a, out.a);
    blk.raw(0, 'ENDBLK'); blk.raw(5, H()); blk.raw(330, bh); blk.raw(100, 'AcDbEntity'); blk.s(8, '0'); blk.raw(100, 'AcDbBlockEnd');
  }
  out.a = saveOut;
  for (const e of ents) writeEnt(e, msHandle);

  // ---------- Sayfa ayarları (LAYOUT / PLOTSETTINGS) ----------
  const pages = docPageSetups(doc);
  const unitMm = unitToMeter(doc.units) * 1000;
  /** LAYOUT kaydının AcDbPlotSettings grupları belgedeki sayfa ayarından; kayıtlı ayar yoksa şablonunki kalır. r yerinde değişir */
  const pageRaw = doc._x2?.pages, pageUp = (n) => String(n).trim().toUpperCase(); // u2-10a: kaynağın ham sayfa ayarı grupları
  const pagePairs = (raw, was, s, isModel) => (raw ? mergePagePairs(raw, was, s, { unitMm, unitMm0: pageRaw.base?.unitMm || unitMm, isModel, enc }) : pagePlotPairs(s, { unitMm, isModel, enc }));
  const putPage = (r, setup, isModel, src = 'Model') => {
    if (!setup) return r;
    const a = r.findIndex((x) => x[0] === 100 && x[1] === 'AcDbPlotSettings'), b = r.findIndex((x, i) => i > a && x[0] === 100);
    if (a < 0 || b < 0) return r;
    r.splice(a + 1, b - a - 1, ...pagePairs(pageRaw?.cur[pageUp(src)], pageRaw?.base?.cur[pageUp(src)], setup, isModel));
    r.push([1001, 'VOLTCAD'], ...pageXItems(setup));
    vcApp = true;
    return r;
  };
  if (pages.current.Model) {
    const i = find((p, k) => p[0] === 0 && p[1] === 'LAYOUT' && P[k + 1][1] === '1A');
    let k = i + 1; while (P[k][0] !== 0) k++;
    P.splice(i, k - i, ...putPage(P.slice(i, k), pages.current.Model, true));
  }
  {
    const names = Object.keys(pages.named);
    const di = names.length ? find((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1][1] === '11') : -1; // ACAD_PLOTSETTINGS
    if (di >= 0) {
      const adds = [], recs = [];
      for (const n of names) {
        const h = H(), s = pages.named[n];
        adds.push([3, enc(n)], [350, h]);
        recs.push([0, 'PLOTSETTINGS'], [5, h], [102, '{ACAD_REACTORS'], [330, '11'], [102, '}'], [330, '11'], [100, 'AcDbPlotSettings'],
          ...pagePairs(pageRaw?.named[pageUp(n)], pageRaw?.base?.named[pageUp(n)], { ...s, name: n }, isModelSetup(s)), [1001, 'VOLTCAD'], ...pageXItems(s));
      }
      let k = di + 1; while (P[k][0] !== 0) k++;
      P.splice(k, 0, ...adds);
      const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', di);
      P.splice(oe, 0, ...recs);
      vcApp = true;
    }
  }

  // ---------- Paftalar ----------
  const clipH = new Map(); // r6-pafta: pencere sınırı nesnesinin UID'si → yazılan tutamaç
  const vpH = new Map(), forDwg = dwgTarget(opts); // u2-10a: pencere → yazılan tutamaç
  if (lays.length) {
    const psBr = (() => { const brN = tableRange('BLOCK_RECORD'), i = find((p, k) => p[0] === 2 && p[1] === '*Paper_Space' && k > brN.s && k < brN.e); for (let k = i; k > brN.s; k--) if (P[k][0] === 5) return P[k][1]; return null; })();
    const loIdx = find((p, i) => p[0] === 0 && p[1] === 'LAYOUT' && P[i + 1][0] === 5 && P[i + 1][1] === '1E');
    let loEnd = loIdx + 1; while (P[loEnd][0] !== 0) loEnd++;
    const loTpl = P.slice(loIdx, loEnd);
    let vpId = 2;
    const limitsOf = (L) => {
      let b = null;
      const add = (x0, y0, x1, y1) => { b = b ? [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)] : [x0, y0, x1, y1]; };
      for (const vp of L.l.viewports || []) if (vp.viewportCenter) add(vp.viewportCenter.x - vp.width / 2, vp.viewportCenter.y - vp.height / 2, vp.viewportCenter.x + vp.width / 2, vp.viewportCenter.y + vp.height / 2);
      if (L.l.min && L.l.max && L.l.max.x > L.l.min.x) add(L.l.min.x, L.l.min.y, L.l.max.x, L.l.max.y);
      return b || [0, 0, 420, 297];
    };
    const layoutObj = (L, handle, br, tab) => {
      const lim = limitsOf(L);
      const r = loTpl.map((x) => [...x]);
      r[1][1] = handle;
      const li = r.findIndex((x) => x[0] === 100 && x[1] === 'AcDbLayout');
      for (let k = li + 1; k < r.length; k++) {
        const c = r[k][0];
        if (c === 1) r[k][1] = enc(L.l.name);
        else if (c === 71) r[k][1] = String(tab);
        else if (c === 10) r[k][1] = num(lim[0]); else if (c === 20) r[k][1] = num(lim[1]);
        else if (c === 11) r[k][1] = num(lim[2]); else if (c === 21) r[k][1] = num(lim[3]);
        else if (c === 330) r[k][1] = br;
      }
      for (let k = 0; k < li; k++) { if (r[k][0] === 44) r[k][1] = num(lim[2] - lim[0]); if (r[k][0] === 45) r[k][1] = num(lim[3] - lim[1]); }
      return { r: putPage(r, pages.current[L.l.name], false, L.l.srcName || L.l.name), lim };
    };
    const writeVp = (vp, owner, id, overall) => {
      const vh = common('VIEWPORT', { layer: vp.layer || '0', handle: marks || forDwg ? undefined : vp.handle }, owner, 'AcDbViewport'); // u2-10a: özgün tutamaç (katman geçersiz kılmaları ona başvurur)
      if (forDwg && !overall && vp.handle) HP.note(vp.handle, vh); // DWG'de pencere numarası yok: LibreDWG en küçük tutamaçlıyı genel pencere sayar, o yüzden genel pencere önce numaralanır
      if (!overall) vpH.set(vp, vh);
      out.pt(10, vp.viewportCenter); out.f(40, vp.width); out.f(41, vp.height);
      out.i(68, overall ? 1 : vp.off ? 0 : id); out.i(69, id);
      out.f(12, vp.displayCenter?.x || 0); out.f(22, vp.displayCenter?.y || 0);
      out.f(13, 0); out.f(23, 0); out.f(14, 10); out.f(24, 10); out.f(15, 10); out.f(25, 10);
      const dir = vp.viewDirection, d3 = dir && [dir.x, dir.y, dir.z].every(Number.isFinite) && Math.hypot(dir.x, dir.y, dir.z) > 0 ? dir : { x: 0, y: 0, z: 1 }; // r6-pafta: izometrik pencere plana dönmesin
      out.f(16, d3.x); out.f(26, d3.y); out.f(36, d3.z); out.pt(17, vp.targetPoint || { x: 0, y: 0, z: 0 });
      out.f(42, vp.perspectiveLensLength > 0 ? vp.perspectiveLensLength : 50); out.f(43, 0); out.f(44, 0); out.f(45, vp.viewHeight || vp.height); out.f(50, 0); out.f(51, vp.twistAngle || 0);
      out.i(72, 1000); out.i(90, overall ? 32864 : vpFlags(vp, 32864)); // r6-pafta: kilit, kapalı
      out.raw(1, ''); out.i(281, vp.renderMode >= 0 && vp.renderMode <= 6 ? vp.renderMode : 0); out.i(71, 1); out.i(74, 0);
      out.f(110, 0); out.f(120, 0); out.f(130, 0); out.f(111, 1); out.f(121, 0); out.f(131, 0); out.f(112, 0); out.f(122, 1); out.f(132, 0); out.i(79, 0); out.f(146, 0);
    };
    const writeLayoutEnts = (L, owner, lim) => {
      inPaper = true; markLayout = L.l.name;
      const cx = (lim[0] + lim[2]) / 2, cy = (lim[1] + lim[3]) / 2, w = lim[2] - lim[0], hh = lim[3] - lim[1];
      writeVp({ viewportCenter: { x: cx, y: cy }, width: w * 1.05, height: hh * 1.05, displayCenter: { x: cx, y: cy }, viewHeight: hh * 1.05 }, owner, 1, true);
      for (const vp of L.l.viewports || []) writeVp(vp, owner, vpId++, false);
      const clips = new Set((L.l.viewports || []).map((v) => v.clipUid).filter(Boolean));
      for (const e of L.ents) {
        const a0 = out.a.length;
        writeEnt(e, owner);
        if (clips.has(e.uid)) for (let k = a0; k < out.a.length; k++) if (out.a[k][0] === 5) { clipH.set(e.uid, out.a[k][1]); break; }
      }
      inPaper = false; markLayout = null;
    };
    const loDict = find((p, i) => p[0] === 0 && p[1] === 'DICTIONARY' && P[i + 1][0] === 5 && P[i + 1][1] === 'D');
    const dictAdds = [];
    const newLoObjs = [];
    const newBr = [];
    const newBlk = [];
    lays.forEach((L, i) => {
      if (i === 0) {
        const { r, lim } = layoutObj(L, '1E', psBr, 1);
        P.splice(loIdx, loEnd - loIdx, ...r);
        // ad sözlükte de güncellenir
        for (let k = loDict + 1; k < P.length && P[k][0] !== 0; k++) if (P[k][0] === 3 && P[k][1] === 'Layout1') P[k][1] = enc(L.l.name);
        writeLayoutEnts(L, psBr, lim);
        return;
      }
      const br = H(), lo = H();
      newBr.push([[0, 'BLOCK_RECORD'], [5, br], [330, brT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, `*Paper_Space${i - 1}`], [340, lo]]);
      const { r, lim } = layoutObj(L, lo, br, i + 1);
      pushAll(newLoObjs, r);
      dictAdds.push([3, enc(L.l.name)], [350, lo]);
      const save = out.a; out.a = [];
      writeLayoutEnts(L, br, lim);
      const body = out.a; out.a = save;
      newBlk.push([0, 'BLOCK'], [5, H()], [330, br], [100, 'AcDbEntity'], [67, '1'], [8, '0'], [100, 'AcDbBlockBegin'], [2, `*Paper_Space${i - 1}`], [70, '0'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [3, `*Paper_Space${i - 1}`], [1, '']);
      pushAll(newBlk, body);
      newBlk.push([0, 'ENDBLK'], [5, H()], [330, br], [100, 'AcDbEntity'], [67, '1'], [8, '0'], [100, 'AcDbBlockEnd']);
    });
    if (dictAdds.length) { let k = loDict + 1; while (P[k][0] !== 0) k++; P.splice(k, 0, ...dictAdds); }
    if (newLoObjs.length) { const oe = find((p, i) => p[0] === 0 && p[1] === 'ENDSEC', find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'OBJECTS')); insertAll(P, oe, newLoObjs); }
    addRecords('BLOCK_RECORD', newBr);
    pushAll(blk.a, newBlk);
  }

  if (vcApp) ensureApp('VOLTCAD');
  for (const fn of EXT.dxfFinalizers) fn(extW);
  for (const fn of extW.late) fn(); // u2-1-ole: tüm sonlandırıcılardan sonra (ör. kök sözlük girdilerinin korunması, dxfpass.js)

  // Ölçü stilleri (ok bloğu ekleyebilir) ve anonim ölçü blokları
  if (dimStyles.size) {
    const dsT = tableRange('DIMSTYLE');
    const si = find((p, i) => p[0] === 0 && p[1] === 'DIMSTYLE' && i > dsT.s && i < dsT.e);
    let se = si + 1; while (P[se][0] !== 0) se++;
    const tpl = P.slice(si, se);
    const recs = [];
    for (const d of dimStyles.values()) {
      const late = latePairs(d.rec);
      if (late.length) ensureApp('VOLTCAD');
      const r = [...dimStylePairs(d.rec, tpl.filter((x) => x[0] < 1000), { handle: H(), num, enc, ref: (k, n) => dimRefHandle(extW, k, n) }), ...late];
      recs.push(r);
    }
    addRecords('DIMSTYLE', recs);
  }
  if (dimBlocks.length) {
    addRecords('BLOCK_RECORD', dimBlocks.map((d) => [[0, 'BLOCK_RECORD'], [5, d.br], [330, brT.h], [100, 'AcDbSymbolTableRecord'], [100, 'AcDbBlockTableRecord'], [2, d.name], [340, '0']]));
    const save = out.a;
    for (const d of dimBlocks) {
      out.a = [];
      inBlockDef = inDimBlock = true; markBlock = d.name;
      for (const x of d.ents) writeEnt(x, d.br);
      inBlockDef = inDimBlock = false; markBlock = null;
      blk.a.push([0, 'BLOCK'], [5, H()], [330, d.br], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockBegin'], [2, d.name], [70, d.name.startsWith('*') ? '1' : '0'], [10, '0.0'], [20, '0.0'], [30, '0.0'], [3, d.name], [1, ''],
        ...out.a, [0, 'ENDBLK'], [5, H()], [330, d.br], [100, 'AcDbEntity'], [8, '0'], [100, 'AcDbBlockEnd']);
    }
    out.a = save;
  }
  // *D blokları da yazıldıktan sonra WIPEOUT sınıfı ve sözlüğü tamamlanır.
  wipeoutDxfFinalizer(extW);
  for (const fn of extW.last) fn();
  syncDimHeader(extW); // dosya uyumu: $DIM… = geçerli ölçü stili

  // d2/dxfpass: extW.tail (kayıt başı çiftleri) ENTITIES sonuna — libredwg-web tanımadığı varlıkta ENTITIES okumasını keser
  // u2-10a: çizim sırası, kayıtlar sona taşınmadan önce [[tutamaç, sahip]]
  let drawOrder = null;
  if (extW.tail && !marks) {
    drawOrder = [];
    for (let i = 0; i + 2 < out.a.length; i++) {
      if (out.a[i][0] !== 0 || out.a[i + 1][0] !== 5) continue;
      let k = i + 2, g = false; // sahip, {ACAD_XDICTIONARY / {ACAD_REACTORS gruplarından sonradır
      for (; k < out.a.length && out.a[k][0] !== 0 && out.a[k][0] !== 100; k++) { if (out.a[k][0] === 102) g = String(out.a[k][1]).startsWith('{'); else if (!g && out.a[k][0] === 330) break; }
      if (out.a[k]?.[0] === 330) drawOrder.push([out.a[i + 1][1], out.a[k][1]]);
    }
  }
  const inPlace = !!(extW.tail && marks); // yamada eklenen ham nesne (WIPEOUT üstündeki çoklu kılavuz kopyası…) çizim sırasındaki yerinde kalır; tam yazıma dönülürse baştan
  if (extW.tail && !inPlace) { const hd = [], tl = []; let cur = hd; for (const p of out.a) { if (p[0] === 0) cur = extW.tail.has(p) ? tl : hd; cur.push(p); } out.a = hd.concat(tl); }

  out.a = addReactors(out.a, hatchRx); blk.a = addReactors(blk.a, hatchRx);
  // Bölümlere yerleştir
  const bs = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'BLOCKS');
  const be = find((p) => p[0] === 0 && p[1] === 'ENDSEC', bs);
  insertAll(P, be, blk.a);
  const es = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1][1] === 'ENTITIES');
  const ee = find((p) => p[0] === 0 && p[1] === 'ENDSEC', es);
  insertAll(P, ee, out.a);
  const hs = find((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1;
  const setSeed = () => { P[find((p) => p[0] === 9 && p[1] === '$HANDSEED') + 1][1] = (Math.max(seed, HP.top()) + 1).toString(16).toUpperCase(); }; // korunan tutamaçların da üstünde
  setSeed();
  // u2-3-dxf-yama: kaynak DXF'ten açılan çizim — değişmeyen her şey kaynaktan aynen, yalnız değişen/eklenen/silinen yeniden kodlanır
  // (uygun değilse ya da hata olursa null → aşağıdaki tam yeniden yazım; neden patchwriter.lastPatchReport'ta)
  if (Object.keys(pages.named).length) ensureClass(P, 'PLOTSETTINGS', 'AcDbPlotSettings'); // u2-10a
  { const T = new Set(); for (const p of P) if (p[0] === 0) T.add(p[1]); for (const [n, cpp] of DIM_CLASSES) if (T.has(n)) ensureClass(P, n, cpp, true); }
  if (marks) {
    /** Başlığı yazılmış varlığın tam kaydı (yama yazıcısı UID verisi için ister) */
    const fresh = (e) => { const a = out.a; out.a = []; markDepth++; try { writeEnt0(e, msHandle); return out.a; } finally { markDepth--; out.a = a; } };
    const undo = extW.final?.(); // Ü2.10b: yazılmayan nesneye boşta işaretçi kalmasın (dxfpass.js)
    const txt = patchDxf(doc, P, { marks, docBlocks: new Set([...used, ...(extW.dimReuse || [])]), acds: extW.acds, annoDrop: extW.annoDrop, dimMoved: extW.dimMoved, srcPtr: extW.srcPtr, fresh });
    if (same) { stubStats.stub += stubbed.size; stubStats.full += new Set(marks.values()).size - stubbed.size; }
    if (txt != null) return txt;
    if (stubbed.size) { stubStats.redo++; return writeDxf2004(doc, { ...opts, ...(lastPatchReport?.reason === 'stub' ? { stub: false } : { patch: false }) }); } // başlıklı kayıt tam yeniden yazımda kullanılamaz: baştan
    if (padLay || inPlace || extW.acds || extW.attrSrc || (lock && ver === 'AC1018')) return writeDxf2004(doc, { ...opts, patch: false }); // SAB gövdeleri ACDSDATA'sız dosyada geçersiz, özniteliklerin eklenti verisi yamaya bırakıldı: baştan
    undo?.();
  }
  // u2-10a: pencere katmanları, çizim sırası, uzantı sözlükleri ve dinamik blok verisi (kayıt düzeyinde; yeni tutamaçlar → tohum yenilenir)
  x2Full({ doc, P, H, vpH, clipH, order: drawOrder, em: x2Emitter(extW), dwg: dwgTarget(opts) });
  extW.final?.(); // x2Full kayıtları da P'deyken: onlara giden işaretçi kalır, onlardan yazılmayan nesneye giden boşalır
  setSeed();
  const pad = new Map(), code = (c) => { let q = pad.get(c); if (q === undefined) pad.set(c, q = String(c).padStart(3, ' ') + '\r\n'); return q; };
  return upgradePairs(P, ver).map(([c, v]) => code(c) + v).join('\r\n') + '\r\n';
}

function uniformKnots(n, deg) {
  const k = [];
  for (let i = 0; i <= n + deg; i++) k.push(i <= deg ? 0 : i >= n ? n - deg : i - deg);
  return k;
}
