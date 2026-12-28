// Kısıtlar 2: PlaneGCS çözücüsü, yeni kısıt türleri, DOF/çelişki teşhisi + renkli gösterim, AUTOCONSTRAIN,
// parametre tablosu (PARAMETERS) ve formüllü boyutsal kısıtlar, LISP (getparam)/(setparam), .vcad ve DXF kalıcılığı.
// Mantık: src/constraints.js, src/gcs-adapter.js, src/params.js, src/gcdxf.js — belge: docs/features/constraints2.md
import {
  registerCommand, registerAction, registerMenuItem, registerInit, registerLispInstaller, registerNativeHook, registerDxfFinalizer,
  registerLoadHook, registerSysvar, getSysvar, getHost, registerConstraintTool, registerConstraintOverlay, registry,
} from '../ext-api.js';
import {
  CONSTRAINT_LABEL, CONSTRAINT_GLYPH, DIMENSIONAL, glyphAnchor, pointKeys, refPoint, lineView, polySegment, measure, consIds,
  diagnoseDoc, checkConstraint, autoConstrain, addConstraintsToDoc, addConstraintRef, syncConstraintIds,
} from '../constraints.js';
import { loadGcs, gcsReady, gcsStatus, setGcsEnabled, onGcsState } from '../gcs-adapter.js';
import {
  getParams, allDefs, evaluateDoc, evaluate, updateParams, setParam, getParamValue, newDimName, fmtNum, PARAM_UNITS, unitOfConstraint, restoreParams,
  validName, dimConstraints, deleteParam, unitFactorMm, validDimValue, dimValueHint,
} from '../params.js';
import { writeGcXrecord, applyGcRecord, serializeGcNative, restoreGcNative } from '../gcdxf.js';
import { voltcadXdata } from '../dxfcompat.js';
import { validUid } from '../uid.js';
import { t } from '../i18n.js';

const H = () => getHost();
const msg = (s, err = false) => (H()?.app?.message ? H().app.message(s, err) : H()?.toast?.(s, err));
registry.constraintsDropped = (doc, n) => msg(t('Kaldırılan kısıt sayısı: {n}. Düzenlenen nesne bu kısıtları artık sağlamıyor.', { n }), true); // src/document.js
const overlay = () => { try { H()?.editor?.r?.requestOverlay?.(); } catch { /* yok say */ } };
const mdoc = () => H()?.modelDoc || H()?.doc;
const f4 = (v) => (Number.isFinite(v) ? String(+v.toFixed(4)) : '?');

// ---------------------------------------------------------------- sistem değişkenleri

const PREF = 'voltcad.gcsolver';
let prefSolver = 1;
try { if (globalThis.localStorage?.getItem(PREF) === '0') prefSolver = 0; } catch { /* depolama yok */ }
if (!prefSolver) setGcsEnabled(false);
registerSysvar('GCSOLVER', {
  init: prefSolver, type: 'int',
  desc: t('Kısıt çözücü: 1 PlaneGCS (FreeCAD, WASM), 0 yalnız yedek Gauss–Seidel çözücü'),
  normalize: (v) => (Number(v) ? 1 : 0),
  onChange: (v) => { setGcsEnabled(!!v); if (v) startGcs(); try { globalThis.localStorage?.setItem(PREF, String(v)); } catch { /* yok say */ } epoch++; overlay(); },
});
registerSysvar('GCDISTTOL', { init: 0.05, type: 'real', desc: t('AUTOCONSTRAIN uzaklık toleransı (çizim birimi; AutoCAD varsayılanı 0,05)'), normalize: (v) => { const n = Number(v); if (!(n > 0)) throw new Error(t('GCDISTTOL pozitif olmalı')); return n; } });
registerSysvar('GCANGTOL', { init: 1, type: 'real', desc: t('AUTOCONSTRAIN açı toleransı (derece; AutoCAD varsayılanı 1)'), normalize: (v) => { const n = Number(v); if (!(n > 0 && n < 45)) throw new Error(t('GCANGTOL 0–45 derece arasında olmalı')); return n; } });
registerSysvar('CONSTRAINTNAMEFORMAT', {
  init: 2, type: 'int', desc: t('Boyutsal kısıt gösterimi: 0 ad, 1 değer, 2 ad ve ifade (AutoCAD)'),
  normalize: (v) => { const n = Math.trunc(Number(v)); if (!(n >= 0 && n <= 2)) throw new Error(t('CONSTRAINTNAMEFORMAT 0, 1 ya da 2')); return n; },
  onChange: () => overlay(),
});

// ---------------------------------------------------------------- PlaneGCS yükleme

let epoch = 0; // çözücü durumu değişince teşhis önbelleği geçersizleşir
onGcsState(() => { epoch++; overlay(); });
async function startGcs() {
  if (!getSysvar('GCSOLVER', 1) || globalThis.__VOLTCAD_VIEWER__) return false; // web görüntüleyicide düzenleme yok: çözücü pakete de girmez
  let wasmUrl;
  try { wasmUrl = (await import('@salusoft89/planegcs/dist/planegcs_dist/planegcs.wasm?url')).default; } catch { /* Node: paket kendi yolunu bulur */ }
  const ok = await loadGcs({ wasmUrl });
  if (!ok) console.warn('PlaneGCS yüklenemedi; yedek kısıt çözücüsü kullanılıyor', gcsStatus().error);
  return ok;
}
// tembel yükleme: uygulama hazır olunca arka planda (belge kısıt içermese de ilk kısıt anında hazır olsun)
registerInit(() => { setTimeout(() => { startGcs(); }, 0); });

// ---------------------------------------------------------------- kalıcılık

registerNativeHook({
  key: 'constraints2',
  save: (doc) => serializeGcNative(doc),
  load: (doc, data) => { restoreGcNative(doc, data); restoreParams(doc, data?.params); },
});
registerDxfFinalizer(writeGcXrecord);
// Yükleme: nesnelerin dosyadaki UID'si VOLTCAD XDATA "_uid" (dxfcompat'tan önce çalışırsak XDATA henüz yerinde) ya da e.uid
registerLoadHook((db, doc) => {
  const uidOf = (e) => { let u = null; try { u = voltcadXdata(e, false)?.get('_uid'); } catch { /* yok say */ } return validUid(u) ? u : e?.uid; };
  const rep = applyGcRecord(doc, db?.gc || null, uidOf);
  if (rep.params) restoreParams(doc, doc.vcParams);
  if (rep.dropped) console.info(`Kısıtlar: ${rep.dropped} kısıt nesnesi bulunamadığından atlandı`);
});

// ---------------------------------------------------------------- teşhis önbelleği

const cache = new WeakMap();
/** Belgenin teşhisi (değişince yeniden hesaplanır) */
export function diagFor(doc) {
  let c = cache.get(doc);
  if (!c) { c = { dirty: true, diag: null, epoch: -1, comps: new Map() }; cache.set(doc, c); doc.on?.(() => { c.dirty = true; }); }
  if (c.dirty || !c.diag || c.epoch !== epoch) {
    // bileşen önbelleği: değişmeyen (ilgisiz düzenlemeden etkilenmeyen) bileşenler yeniden teşhis edilmez
    try { c.diag = diagnoseDoc(doc, [], { cache: c.comps }); } catch (err) { console.warn('Kısıt teşhisi', err); c.diag = null; }
    c.dirty = false; c.epoch = epoch;
  }
  return c.diag;
}

const COLORS = { full: '#2e7d32', conflict: '#d32f2f', redundant: '#ef6c00', broken: '#757575' }; // tuval
const TEXT_COLORS = { full: 'var(--ok)', conflict: 'var(--danger)', redundant: 'var(--dimfail)', broken: 'var(--muted)' };
const STATUS_TR = { full: t('tam kısıtlı'), under: t('eksik kısıtlı'), conflict: t('çelişkili'), redundant: t('gereksiz kısıt var'), broken: t('geçersiz başvuru') };

/** Teşhisin tek satır özeti */
export function diagSummary(d) {
  if (!d) return t('Kısıt teşhisi yapılamadı');
  const n = d.status.size;
  const parts = [t('{n} kısıt', { n }), t('serbestlik derecesi (SD) {dof}', { dof: d.dof })];
  if (d.conflicting.size) parts.push(t('{n} çelişkili', { n: d.conflicting.size }));
  if (d.redundant.size) parts.push(t('{n} gereksiz', { n: d.redundant.size }));
  if (d.broken.length) parts.push(t('{n} geçersiz', { n: d.broken.length }));
  if (!d.conflicting.size && !d.redundant.size && d.components.length && d.components.every((c) => c.status === 'full')) parts.push(t('tam kısıtlı'));
  return parts.join(' · ') + (d.engine === 'planegcs' ? '' : t(' (yedek çözücü)'));
}

// ---------------------------------------------------------------- gösterim

/** Kısıtın hangi tarafı nokta olarak gösterilir */
const pointSide = (c, side) => {
  if (!side.k) return false;
  if (['COIN', 'FIX'].includes(c.type)) return true;
  if (['MID', 'PON'].includes(c.type)) return side === c.a;
  if (['HOR', 'VER', 'LEN', 'DX', 'DY', 'SYM'].includes(c.type)) return !!c.b && !!c.a.k && !!c.b.k;
  return false;
};
function dimText(c) {
  const fmt = getSysvar('CONSTRAINTNAMEFORMAT', 2);
  const val = c.type === 'ANG' ? `${f4(c.value)}°` : c.type === 'DIA' ? `Ø${f4(c.value)}` : f4(c.value);
  const nm = c.name || CONSTRAINT_GLYPH[c.type];
  if (fmt === 0) return nm;
  if (fmt === 1) return val;
  return c.expr != null && c.expr !== '' && c.expr !== fmtNum(c.value) ? `${nm}=${c.expr} (${val})` : `${nm}=${val}`;
}

registerConstraintOverlay((ctx, r, ed) => {
  const doc = ed.doc;
  const d = diagFor(doc);
  ctx.save();
  // nesne vurgusu: tam kısıtlı yeşil, çelişkili kırmızı, gereksiz turuncu
  if (d) {
    ctx.lineWidth = 3; ctx.globalAlpha = 0.45; ctx.lineJoin = 'round';
    for (const [id, st] of d.entityStatus) {
      const col = COLORS[st]; if (!col || st === 'broken') continue;
      const it = doc.items.get(id); if (!it || !doc.isVisible(it)) continue;
      ctx.strokeStyle = col; ctx.beginPath();
      for (const p of it.prims || []) {
        if (p.t !== 'pl' || !p.pts?.length) continue;
        for (let i = 0; i < p.pts.length; i += 2) { const [x, y] = r.toScreen(p.pts[i], p.pts[i + 1]); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
        if (p.closed) ctx.closePath();
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // simgeler
  ctx.font = '11px system-ui, sans-serif'; ctx.textBaseline = 'middle';
  const used = new Map();
  for (const c of doc.constraints) {
    const st = d?.status.get(c) || 'under';
    for (const side of [c.a, c.b, c.m].filter(Boolean)) {
      const it = doc.items.get(side.id); if (!it) continue;
      const an = glyphAnchor(it.e, pointSide(c, side) ? { k: side.k } : { s: side.s }); if (!an) continue;
      const [x0, y0] = r.toScreen(an.x, an.y);
      const key = `${Math.round(x0 / 6)},${Math.round(y0 / 6)}`; const n = used.get(key) || 0; used.set(key, n + 1);
      const s = side === c.m ? '⇋|' : DIMENSIONAL.has(c.type) ? dimText(c) : CONSTRAINT_GLYPH[c.type] || '?';
      const w = ctx.measureText(s).width + 8, x = x0 + 8 + n * (w + 2), y = y0 - 12;
      ctx.fillStyle = st === 'conflict' || st === 'redundant' || st === 'broken' || st === 'full' ? COLORS[st] : DIMENSIONAL.has(c.type) ? 'rgba(47,124,246,.85)' : 'rgba(60,64,72,.9)';
      ctx.fillRect(x, y - 8, w, 16);
      ctx.fillStyle = '#fff'; ctx.fillText(s, x + 4, y);
    }
  }
  // durum satırı (sol üst)
  if (d) {
    const txt = diagSummary(d);
    const st = d.conflicting.size ? 'conflict' : d.redundant.size ? 'redundant' : d.components.length && d.components.every((q) => q.status === 'full') ? 'full' : null;
    const w = ctx.measureText(txt).width + 12;
    ctx.fillStyle = st ? COLORS[st] : 'rgba(60,64,72,.85)'; ctx.fillRect(8, 8, w, 18);
    ctx.fillStyle = '#fff'; ctx.fillText(txt, 14, 17);
  }
  ctx.restore();
  return true;
});

// ---------------------------------------------------------------- etkileşimli kısıt aracı

const NAMES = {
  HOR: t('YATAY'), VER: t('DÜŞEY'), PAR: t('PARALEL'), PERP: t('DİK'), EQ: t('EŞİT'), COIN: t('ÇAKIŞIK'), FIX: t('SABİT'), CONC: t('EŞMERKEZLİ'), LEN: t('HİZALI UZUNLUK'), RAD: t('YARIÇAP'),
  TAN: t('TEĞET'), SYM: t('SİMETRİK'), COL: t('EŞDOĞRUSAL'), MID: t('ORTA NOKTA'), PON: t('NESNE ÜZERİNDE NOKTA'), ANG: t('AÇI'), DX: t('YATAY UZAKLIK'), DY: t('DÜŞEY UZAKLIK'), DIA: t('ÇAP'),
};
const ROLE_TXT = {
  point: t('noktayı (uç, köşe, merkez)'), line: t('çizgiyi ya da polyline düz parçasını'), circ: t('daireyi ya da yayı'), curve: t('çizgi, daire ya da yayı'),
  lc: t('çizgiyi ya da daire/yayı'), lp: t('çizgiyi ya da ilk noktayı'), la: t('çizgiyi ya da yayı'), any: t('noktayı ya da nesneyi'), sym: t('simetri çizgisini'),
};
const SUPPORTED = new Set(['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'POLYLINE2D', 'POINT', 'INSERT']);

/** Sıradaki rol (null: seçim tamam) */
function nextRole(type, refs, mode) {
  const n = refs.length, k0 = refs[0]?.kind;
  switch (type) {
    case 'HOR': case 'VER': return mode === '2p' ? (n < 2 ? 'point' : null) : (n < 1 ? 'line' : null);
    case 'PAR': case 'PERP': case 'COL': return n < 2 ? 'line' : null;
    case 'EQ': return n === 0 ? 'lc' : n === 1 ? (k0 === 'line' ? 'line' : 'circ') : null;
    case 'COIN': return mode === 'obj' ? (n === 0 ? 'point' : n === 1 ? 'curve' : null) : (n < 2 ? 'point' : null);
    case 'FIX': return n < 1 ? 'any' : null;
    case 'CONC': return n < 2 ? 'circ' : null;
    case 'TAN': return n === 0 ? 'curve' : n === 1 ? (k0 === 'line' ? 'circ' : 'curve') : null;
    case 'SYM': return mode === '2p' ? (n < 2 ? 'point' : n === 2 ? 'sym' : null) : (n === 0 ? 'lc' : n === 1 ? (k0 === 'line' ? 'line' : 'circ') : n === 2 ? 'sym' : null);
    case 'MID': return n === 0 ? 'point' : n === 1 ? 'line' : null;
    case 'PON': return n === 0 ? 'point' : n === 1 ? 'curve' : null;
    case 'LEN': case 'DX': case 'DY': return n === 0 ? 'lp' : n === 1 && k0 === 'point' ? 'point' : null;
    case 'RAD': case 'DIA': return n < 1 ? 'circ' : null;
    case 'ANG': return n === 0 ? 'la' : n === 1 && k0 === 'line' ? 'line' : null;
    default: return null;
  }
}

/** Tıklanan noktadan rol için başvuru: {id, k?, s?, kind: 'point'|'line'|'circ'|'obj'} */
export function pickRef(ed, p, role) {
  const doc = ed.doc, tol = ed.tol(8), ptTol = ed.tol(10);
  const cands = ed.hitCandidates(p[0], p[1], tol, (it) => SUPPORTED.has(it.e.type));
  for (const { id } of cands) {
    const r = classifyRef(doc.items.get(id).e, id, p, role, ptTol);
    if (r) return r;
  }
  return null;
}

/** Nesne ve tıklama noktasından rol başvurusu (saf; test edilir) */
export function classifyRef(e, id, p, role, ptTol) {
  let best = null, bd = ptTol;
  for (const k of pointKeys(e)) { const q = refPoint(e, k); if (!q) continue; const d = Math.hypot(q.x - p[0], q.y - p[1]); if (d <= bd) { bd = d; best = k; } }
  const asPoint = () => {
    if (best) return { id, k: best, kind: 'point' };
    if (e.type === 'CIRCLE' || e.type === 'ARC') return { id, k: 'c', kind: 'point' };
    if (e.type === 'POINT' || e.type === 'INSERT') return { id, k: 'p', kind: 'point' };
    return null;
  };
  const asLine = () => {
    if (e.type === 'LINE') return { id, kind: 'line' };
    if (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') {
      const V = e.vertices || [], n = V.length;
      let bs = -1, bdd = Infinity;
      for (let s = 0; s < n; s++) {
        if (!polySegment(e, s)) continue;
        const L = lineView(e, { s });
        const dx = L.endPoint.x - L.startPoint.x, dy = L.endPoint.y - L.startPoint.y, d2 = dx * dx + dy * dy || 1;
        const tv = Math.max(0, Math.min(1, ((p[0] - L.startPoint.x) * dx + (p[1] - L.startPoint.y) * dy) / d2));
        const d = Math.hypot(p[0] - L.startPoint.x - tv * dx, p[1] - L.startPoint.y - tv * dy);
        if (d < bdd) { bdd = d; bs = s; }
      }
      return bs >= 0 ? { id, s: bs, kind: 'line' } : null;
    }
    return null;
  };
  const asCirc = () => (e.type === 'CIRCLE' || e.type === 'ARC' ? { id, kind: 'circ' } : null);
  switch (role) {
    case 'point': return asPoint();
    case 'line': case 'sym': return asLine();
    case 'circ': return asCirc();
    case 'curve': case 'lc': return asLine() || asCirc();
    case 'lp': return (best && asPoint()) || asLine();
    case 'la': return asLine() || (e.type === 'ARC' ? { id, kind: 'circ' } : null);
    case 'any': return (best && asPoint()) || { id, kind: 'obj' };
    default: return null;
  }
}

const bare = (r) => { const o = { id: r.id }; if (r.k) o.k = r.k; if (r.s != null) o.s = r.s; return o; };

/** Seçilen başvurulardan kısıt nesnesi (değer hariç) */
export function buildConstraint(doc, type, refs, mode) {
  const c = { type };
  if (type === 'SYM') {
    c.a = bare(refs[0]); c.b = bare(refs[1]); c.m = bare(refs[2]);
    if (refs[0].kind === 'line') { // uçların eşlemesi: A'nın başının aynasına yakın olan B ucu
      const ents = new Map([[c.a.id, doc.items.get(c.a.id).e], [c.b.id, doc.items.get(c.b.id).e], [c.m.id, doc.items.get(c.m.id).e]]);
      const A = lineView(ents.get(c.a.id), c.a), B = lineView(ents.get(c.b.id), c.b), M = lineView(ents.get(c.m.id), c.m);
      const q = mirrorPt(A.startPoint, M);
      c.swap = Math.hypot(q.x - B.endPoint.x, q.y - B.endPoint.y) < Math.hypot(q.x - B.startPoint.x, q.y - B.startPoint.y);
    }
    return c;
  }
  if (type === 'FIX') {
    const r = refs[0], e = doc.items.get(r.id).e;
    c.a = { id: r.id };
    const value = {};
    const keys = r.kind === 'point' ? [r.k] : pointKeys(e).filter((k) => !(e.type === 'ARC' && k !== 'c'));
    for (const k of keys) { const q = refPoint(e, k); if (q) value[k] = { x: q.x, y: q.y }; }
    // daire: merkez + yarıçap; yay: merkez + yarıçap + başlangıç/bitiş açısı (5 serbestlik derecesinin tamamı, fazlası yok)
    if (r.kind !== 'point' && (e.type === 'CIRCLE' || e.type === 'ARC')) { value.r = e.radius; if (e.type === 'ARC') { value.sa = e.startAngle; value.ea = e.endAngle; } }
    if (r.kind === 'point') c.a.k = r.k;
    c.value = value;
    return c;
  }
  c.a = bare(refs[0]);
  if (refs[1]) c.b = bare(refs[1]);
  // tek nesne üzerinde COIN modu "nesne" → PON
  if (type === 'COIN' && mode === 'obj') c.type = 'PON';
  return c;
}
const mirrorPt = (p, L) => {
  const ax = L.startPoint.x, ay = L.startPoint.y, dx = L.endPoint.x - ax, dy = L.endPoint.y - ay, d2 = dx * dx + dy * dy || 1;
  const tv = ((p.x - ax) * dx + (p.y - ay) * dy) / d2;
  return { x: 2 * (ax + tv * dx) - p.x, y: 2 * (ay + tv * dy) - p.y };
};

/**
 * Kısıtı denetleyip ekler (AutoCAD gibi çelişkili / aşırı kısıtlayan kısıt eklenmez).
 * @returns {{ok:boolean, c?:object, message:string}}
 */
export function tryAddConstraint(doc, c) {
  syncConstraintIds(doc);
  const chk = checkConstraint(doc, c);
  if (!chk.ok) {
    const why = chk.reason === 'invalid' ? t('seçilen öğeler bu kısıtı alamaz') : chk.reason === 'redundant' ? t('kısıt zaten (dolaylı olarak) sağlanıyor — gereksiz, aşırı kısıtlama') : t('mevcut kısıtlarla çelişiyor');
    return { ok: false, message: t('{type} kısıtı eklenmedi: {why}', { type: CONSTRAINT_LABEL[c.type], why }) };
  }
  if (DIMENSIONAL.has(c.type) && !c.name) c.name = newDimName(doc, c.type);
  addConstraintRef(doc, c); // referans nesneler (ilk seçilen; nokta-nesne kısıtında nesne) yerinde kalır
  const d = diagnoseDoc(doc);
  const comp = d.components.find((q) => q.cons.includes(c));
  const st = comp ? (comp.status === 'full' ? t('tam kısıtlı') : t('SD {dof}', { dof: comp.dof })) : '';
  return { ok: true, c, message: t('{type} kısıtı eklendi{name}{st}', { type: CONSTRAINT_LABEL[c.type], name: c.name ? ` (${c.name})` : '', st: st ? ` — ${st}` : '' }) };
}

/** Değer girişi: sayı ya da ifade (parametrelere başvurabilir). {value, expr?} ya da Error */
export function parseValueInput(doc, type, str, c = null) {
  const s = String(str).trim();
  const plain = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s);
  const env = evaluateDoc(doc).values;
  const v = plain ? Number(s) : evaluate(s, env, { lenFactor: 1 / unitFactorMm(doc.units ?? 4) });
  if (!Number.isFinite(v)) throw new Error(t('Geçersiz değer'));
  if (!validDimValue(type, v, c)) throw new Error(t('Geçersiz değer: {v} ({hint})', { v: fmtNum(v), hint: dimValueHint(type, c) })); // c: yay açısı 0–360
  return plain ? { value: v } : { value: v, expr: s };
}

function constraintTool(ed, type) {
  if (!NAMES[type]) return null;
  const doc = ed.doc;
  const say = (s, err = false) => (ed.app?.message ? ed.app.message(s, err) : msg(s, err));
  const tv = { refs: [], mode: null, stage: 'pick', pending: null };
  const opts = () => (tv.refs.length ? '' : type === 'HOR' || type === 'VER' || type === 'SYM' ? t(' veya [2Nokta(2)]') : type === 'COIN' ? t(' veya [Nesne(N)]') : '');
  const promptNow = () => {
    if (tv.stage === 'value') { const c = tv.pending; return t('{type} — {name} değeri ya da ifade (ör. 25, d1*2, uzunluk/2) <{v}>:', { type: NAMES[type], name: c.name, v: f4(c.value) }); }
    const role = nextRole(type, tv.refs, tv.mode);
    const ord = tv.refs.length ? `${tv.refs.length + 1}. ` : '';
    return t('{type} KISITI — {ord}{role} seçin{opts}', { type: NAMES[type], ord, role: ROLE_TXT[role] || t('nesneyi'), opts: opts() });
  };
  const refresh = () => { tv.prompt = promptNow(); ed.setPrompt(tv.prompt); };
  const finishWith = (m, err = false) => { ed.sel.clear(); ed.selectionChanged?.(); ed.finishTool(); say(m, err); overlay(); };
  const complete = () => {
    const c = buildConstraint(doc, type, tv.refs, tv.mode);
    if (DIMENSIONAL.has(c.type)) {
      const ents = new Map(consIds(c).map((id) => [id, doc.items.get(id).e]));
      c.value = measure(ents, { ...c, value: 1 });
      if (!(c.value >= 0)) { finishWith(t('Ölçülemedi'), true); return; }
      c.name = newDimName(doc, c.type);
      tv.pending = c; tv.stage = 'value'; refresh();
      return;
    }
    const r = tryAddConstraint(doc, c);
    finishWith(r.message, !r.ok);
  };
  Object.assign(tv, {
    picking: () => tv.stage === 'pick',
    prompt: promptNow(),
    onPoint(p) {
      if (tv.stage !== 'pick') return;
      const role = nextRole(type, tv.refs, tv.mode);
      const r = pickRef(ed, p, role);
      if (!r) { say(t('Uygun öğe yok: {role} seçin', { role: ROLE_TXT[role] }), true); return; }
      if (type === 'TAN' && tv.refs.length === 1 && tv.refs[0].kind === 'line' && r.kind === 'line') { say(t('Teğet: biri daire ya da yay olmalı'), true); return; }
      if (tv.refs.some((q) => q.id === r.id && q.k === r.k && q.s === r.s)) { say(t('Aynı öğe iki kez seçilemez'), true); return; }
      if (type === 'COIN' && tv.mode === 'obj' && tv.refs.length === 1 && tv.refs[0].id === r.id && !(r.kind === 'line' && r.s != null)) { say(t('Nokta kendi nesnesinin üzerine kısıtlanamaz'), true); return; }
      tv.refs.push(r);
      ed.sel.add(r.id); ed.selectionChanged?.();
      if (!nextRole(type, tv.refs, tv.mode)) complete(); else refresh();
    },
    onValue(str) {
      const s = String(str).trim();
      if (tv.stage === 'value') {
        try {
          const v = parseValueInput(doc, tv.pending.type, s, tv.pending);
          tv.pending.value = v.value; if (v.expr) tv.pending.expr = v.expr;
          const r = tryAddConstraint(doc, tv.pending);
          finishWith(r.message, !r.ok);
        } catch (err) { say(err.message, true); }
        return true;
      }
      if (!tv.refs.length) {
        const u = s.toLocaleUpperCase('tr');
        if ((type === 'HOR' || type === 'VER' || type === 'SYM') && (u === '2' || u === '2N' || u === '2P' || u === '2NOKTA' || u === '2POINTS')) { tv.mode = '2p'; refresh(); return true; }
        if (type === 'COIN' && (u === 'N' || u === 'O' || u === 'NESNE' || u === 'OBJECT')) { tv.mode = 'obj'; refresh(); return true; }
      }
      return false;
    },
    finish() {
      if (tv.stage === 'value') { const r = tryAddConstraint(doc, tv.pending); finishWith(r.message, !r.ok); return; }
      ed.sel.clear(); ed.selectionChanged?.(); ed.finishTool();
    },
  });
  return tv;
}
registerConstraintTool((ed, type) => constraintTool(ed, type));

// Yeni komutlar (yerleşik GH/GV/GPA/GPE/GE/GCO/GF/GCON/DCLEN/DCRAD de bu aracı kullanır)
const CMDS = [
  [['GCTANGENT', 'GCTAN', 'TEGET', 'TEGETKISIT'], 'TAN'],
  [['GCSYMMETRIC', 'GCSYM', 'SIMETRIK', 'SIMETRIKKISIT'], 'SYM'],
  [['GCCOLLINEAR', 'GCCOL', 'ESDOGRUSAL'], 'COL'],
  [['GCMIDPOINT', 'GCMID', 'ORTANOKTA'], 'MID'],
  [['GCPOINTONOBJECT', 'GCPON', 'NOKTAUZERINDE'], 'PON'],
  [['DCALIGNED', 'DCAL', 'HIZALIUZAKLIK'], 'LEN'],
  [['DCHORIZONTAL', 'DCHOR', 'YATAYUZAKLIK'], 'DX'],
  [['DCVERTICAL', 'DCVER', 'DUSEYUZAKLIK'], 'DY'],
  [['DCDIAMETER', 'DCDIA', 'CAPKISIT'], 'DIA'],
  [['DCANGULAR', 'DCANG', 'ACIKISIT'], 'ANG'],
];
for (const [al, type] of CMDS) registerCommand(al, `gc:${type}`);

// ---------------------------------------------------------------- AUTOCONSTRAIN

registerCommand(['AUTOCONSTRAIN', 'AUTOCON', 'OTOKISIT', 'OTOMATIKKISIT'], 'autoconstrain');
registerAction('autoconstrain', (ed) => runAutoConstrain(ed), { needsSel: true });

/** Seçime AUTOCONSTRAIN uygular (tek geri alma adımı); eklenen kısıtları döner */
export function runAutoConstrain(ed, opts = {}) {
  const doc = ed.doc;
  const ids = [...ed.sel].filter((id) => doc.items.has(id) && SUPPORTED.has(doc.items.get(id).e.type));
  if (!ids.length) { msg(t('AUTOCONSTRAIN: kısıtlanabilir nesne seçilmedi (çizgi, polyline, daire, yay, nokta, blok)'), true); return []; }
  const ents = new Map(ids.map((id) => [id, doc.items.get(id).e]));
  for (const c of doc.constraints) for (const id of consIds(c)) if (!ents.has(id) && doc.items.has(id)) ents.set(id, doc.items.get(id).e);
  const existing = doc.constraints.filter((c) => consIds(c).every((id) => ents.has(id)));
  // adaylar autoConstrain içinde teşhisle sınanır (gereksiz / çelişkili olan eklenmez)
  const list = autoConstrain(ents, ids, existing, { dist: getSysvar('GCDISTTOL', 0.05), angle: getSysvar('GCANGTOL', 1), ...opts });
  syncConstraintIds(doc);
  if (!list.length) { msg(t('AUTOCONSTRAIN: eklenecek kısıt bulunamadı (toleranslar: GCDISTTOL, GCANGTOL)')); return []; }
  addConstraintsToDoc(doc, list, 'AUTOCONSTRAIN');
  const counts = {};
  for (const c of list) counts[c.type] = (counts[c.type] || 0) + 1;
  msg(t('AUTOCONSTRAIN: {n} kısıt eklendi ({counts}) — {summary}', { n: list.length, counts: Object.entries(counts).map(([k, n]) => `${CONSTRAINT_LABEL[k].toLocaleLowerCase('tr')} ${n}`).join(', '), summary: diagSummary(diagFor(doc)) }));
  ed.sel.clear(); ed.selectionChanged?.(); overlay();
  return list;
}

// ---------------------------------------------------------------- DELCONSTRAINT (simetri çizgisi dahil)

registerCommand(['DELCONSTRAINT', 'KISITSIL', 'KISITKALDIR'], 'delconstraint');
registerAction('delconstraint', (ed) => {
  const doc = ed.doc, sel = new Set(ed.sel);
  const gone = doc.constraints.filter((c) => consIds(c).some((id) => sel.has(id)));
  if (!gone.length) { msg(t('Seçili nesnelerde kısıt yok')); return; }
  const drop = () => { doc.constraints = doc.constraints.filter((c) => !gone.includes(c)); };
  drop();
  doc.commit(t('Kısıt sil'), [], { undo: () => doc.constraints.push(...gone), redo: drop });
  msg(t('{n} kısıt kaldırıldı', { n: gone.length })); overlay();
}, { needsSel: true });

// ---------------------------------------------------------------- Kısıt durumu (teşhis listesi)

registerCommand(['CONSTRAINTSTATUS', 'GCSTATUS', 'KISITDURUM', 'KISITDURUMU'], 'gcstatus');
registerAction('gcstatus', () => statusDialog());

function constraintDesc(doc, c) {
  const nm = (r) => { const e = doc.items.get(r?.id)?.e; if (!e) return '?'; return `${e.type}${r.s != null ? t(' parça {n}', { n: r.s + 1 }) : ''}${r.k ? ` ${r.k}` : ''}`; };
  return [c.a, c.b, c.m].filter(Boolean).map(nm).join(' · ');
}
function statusDialog() {
  const host = H(), { h } = host, doc = host.editor.doc;
  const d = diagFor(doc);
  const rows = doc.constraints.map((c, i) => {
    const st = d?.status.get(c) || 'under';
    return h('tr', {},
      h('td', { class: 'n' }, String(i + 1)),
      h('td', {}, CONSTRAINT_LABEL[c.type] || c.type, c.name ? ` (${c.name})` : ''),
      h('td', {}, DIMENSIONAL.has(c.type) ? dimText(c) : ''),
      h('td', {}, constraintDesc(doc, c)),
      h('td', { style: `color:${TEXT_COLORS[st] || 'inherit'};font-weight:600` }, STATUS_TR[st] || st),
      h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Nesneleri seç'), onclick: () => { host.editor.sel.clear(); consIds(c).forEach((id) => host.editor.sel.add(id)); host.editor.selectionChanged?.(); host.editor.r.request?.(); } }, t('Seç'))));
  });
  host.openDlg((f, resolve, close) => {
    const st = gcsStatus();
    f.append(h('h2', {}, t('Kısıt durumu')),
      h('p', {}, diagSummary(d)),
      h('p', { class: 'muted' }, t('Çözücü: {solver}', { solver: gcsReady() ? 'PlaneGCS (FreeCAD Sketcher, WASM)' : t('yedek Gauss–Seidel{extra}', { extra: st.error ? t(' — PlaneGCS yüklenemedi: {error}', { error: st.error }) : getSysvar('GCSOLVER', 1) ? t(' (PlaneGCS yükleniyor)') : ' (GCSOLVER=0)' }) })),
      d?.components.length ? h('p', { class: 'muted' }, d.components.map((q, i) => t('Grup {i}: {n} nesne, {c} kısıt, SD {dof} — {status}', { i: i + 1, n: q.ids.length, c: q.cons.length, dof: q.dof, status: STATUS_TR[q.status] })).join(' · ')) : '',
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...['#', t('Kısıt'), t('Değer'), t('Nesneler'), t('Durum'), ''].map((x) => h('th', {}, x)))), h('tbody', {}, ...rows))),
      h('p', { class: 'muted' }, t('Renkler: yeşil tam kısıtlı (SD 0), kırmızı çelişkili, turuncu gereksiz, mavi/gri eksik kısıtlı. Çelişkili kısıtı DELCONSTRAINT ile kaldırın.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(true); close(); } }, t('Kapat'))));
  });
}

// ---------------------------------------------------------------- PARAMETERS (parametre yöneticisi)

registerCommand(['PARAMETERS', 'PAR', 'PARAMETRE', 'PARAMETRELER'], 'parameters');
registerAction('parameters', () => paramsDialog());

function paramsDialog() {
  const host = H(), { h } = host, doc = host.editor.doc;
  // satır modeli: kısıtlar ve parametreler düzenlenebilir kopya
  const dims = dimConstraints(doc).map((c) => ({ c, name: c.name || '', expr: c.expr ?? fmtNum(c.value) }));
  const params = getParams(doc).map((p) => ({ p, name: p.name, expr: p.expr, unit: p.unit || 'none', desc: p.desc || '' }));
  const removed = new Set();
  const dlg = host.$?.('#dlg'), prevW = dlg?.style.width;
  if (dlg) dlg.style.width = 'min(860px, calc(100vw - 24px))';
  return host.openDlg((f, resolve, close) => {
    const err = h('p', { style: 'color:var(--danger);min-height:1.2em;margin:4px 0' });
    const vals = () => { try { return evaluateDoc(doc).values; } catch { return new Map(); } };
    const body = h('tbody');
    const inp = (obj, key, attrs = {}) => h('input', { type: 'text', value: obj[key], style: 'width:100%;box-sizing:border-box', oninput: (ev) => { obj[key] = ev.target.value; }, ...attrs });
    const draw = () => {
      const v = vals();
      body.replaceChildren(
        h('tr', {}, h('th', { colspan: 6 }, t('Boyutsal kısıtlar ({n})', { n: dims.length }))),
        ...dims.map((r) => h('tr', {},
          h('td', {}, inp(r, 'name')), h('td', {}, inp(r, 'expr')),
          h('td', { class: 'n' }, f4(v.get(r.c.name) ?? r.c.value)),
          h('td', {}, `${CONSTRAINT_LABEL[r.c.type]} · ${PARAM_UNITS[unitOfConstraint(r.c)]}`), h('td', {}), h('td', {}))),
        h('tr', {}, h('th', { colspan: 6 }, t('Kullanıcı parametreleri ({n})', { n: params.filter((r) => !removed.has(r)).length }))),
        ...params.filter((r) => !removed.has(r)).map((r) => h('tr', {},
          h('td', {}, inp(r, 'name')), h('td', {}, inp(r, 'expr')),
          h('td', { class: 'n' }, f4(v.get(r.name))),
          h('td', {}, h('select', { onchange: (ev) => { r.unit = ev.target.value; } }, ...Object.entries(PARAM_UNITS).map(([k, l]) => h('option', { value: k, selected: r.unit === k }, l)))),
          h('td', {}, inp(r, 'desc', { placeholder: t('Açıklama') })),
          h('td', {}, h('button', { class: 'btn small', type: 'button', title: t('Sil'), onclick: () => { removed.add(r); draw(); } }, '✕')))));
    };
    const apply = () => {
      try {
        updateParams(doc, 'PARAMETERS', () => {
          for (const r of dims) { r.c.name = r.name.trim(); r.c.expr = r.expr.trim(); }
          const keep = params.filter((r) => !removed.has(r));
          doc.vcParams = keep.map((r) => ({ name: r.name.trim(), expr: r.expr.trim(), unit: r.unit, desc: r.desc.trim() }));
          for (const r of keep) if (!r.expr.trim()) throw new Error(t('{name}: ifade boş', { name: r.name || t('(adsız)') }));
          for (const r of dims) if (!r.expr.trim()) throw new Error(t('{name}: ifade boş', { name: r.name }));
        });
        // düz sayı ifadesi: ifade alanı kaldırılır (değer sabit)
        for (const r of dims) if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(r.c.expr ?? '')) delete r.c.expr;
        err.textContent = ''; overlay(); draw();
        msg(t('Parametreler uygulandı'));
        return true;
      } catch (e) { err.textContent = e.message; return false; }
    };
    draw();
    f.append(h('h2', {}, t('Parametre yöneticisi')),
      h('p', { class: 'muted' }, t('İfadeler: + − * / ^ ( ), sin cos tan (derece) asin acos atan sqrt abs min max round floor ceil, pi; diğer parametre ve kısıt adlarına başvurabilir. Birim sonekleri: 10mm 2m 30deg.')),
      h('div', { style: 'overflow:auto;max-height:55vh' }, h('table', { class: 'count-table' },
        h('thead', {}, h('tr', {}, ...[t('Ad'), t('İfade'), t('Değer'), t('Tür / birim'), t('Açıklama'), ''].map((x) => h('th', {}, x)))), body)),
      err,
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => {
          const taken = new Set([...dims.map((r) => r.name), ...params.filter((r) => !removed.has(r)).map((r) => r.name)]);
          let i = 1; while (taken.has(`user${i}`)) i++;
          params.push({ p: null, name: `user${i}`, expr: '1', unit: 'len', desc: '' }); draw();
        } }, t('+ Parametre')),
        h('button', { class: 'btn', type: 'button', onclick: () => { apply(); } }, t('Uygula')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { if (apply()) { resolve(true); close(); } } }, t('Tamam')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(false); close(); } }, t('Kapat'))));
  }).finally(() => { if (dlg) dlg.style.width = prevW; });
}

// ---------------------------------------------------------------- LISP

registerLispInstaller((lisp, host) => {
  if (typeof lisp?.def !== 'function') return;
  const docOf = () => host?.doc || mdoc();
  const num = (v) => (typeof v === 'bigint' ? Number(v) : v);
  // (getparam "ad") → değer ya da nil
  lisp.def('GETPARAM', ([n]) => { const v = getParamValue(docOf(), String(n ?? '')); return Number.isFinite(v) ? v : null; });
  // (setparam "ad" değer|"ifade") → yeni değer ya da nil (hata iletisi yazılır); parametre yoksa oluşturulur
  lisp.def('SETPARAM', ([n, v]) => {
    const name = String(n ?? ''), doc = docOf();
    const val = num(v);
    if (!validName(name) || (typeof val !== 'number' && typeof val !== 'string')) { host?.print?.('\n; setparam: ' + t('geçersiz bağımsız değişken')); return null; }
    try { setParam(doc, name, val); overlay(); return getParamValue(doc, name) ?? null; } catch (err) { host?.print?.(`\n; setparam: ${err.message}`); return null; }
  });
  // (vc:constraint-dof) → serbestlik derecesi
  lisp.def('VC:CONSTRAINT-DOF', () => { const d = diagnoseDoc(docOf()); return BigInt(Math.max(0, d.dof)); });
});

// ---------------------------------------------------------------- menü

registerMenuItem({ label: t('Parametre yöneticisi…'), kbd: 'PARAMETERS', run: () => paramsDialog() });
registerMenuItem({ label: t('Kısıt durumu (serbestlik derecesi, çelişki)…'), kbd: 'KISITDURUM', run: () => statusDialog() });

export { deleteParam, allDefs };
