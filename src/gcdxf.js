// Kısıtların ve parametre tablosunun kalıcılığı: DXF 2004 XRECORD ve .vcad — saf mantık, DOM yok
// (kayıt: src/ext/constraints2.js). Bu modül parser.worker.js'ten de içe aktarılır: ağır modül içe aktarmayın.
//
// DXF: OBJECTS bölümünde kök sözlüğe (named object dictionary) bağlı "VOLTCAD_GC" XRECORD'u. Grup kodları
// (XRECORD'da serbest kullanım; AutoCAD DXF başvurusu: 1/300–309 dizgi, 40–43 gerçel, 70–72 / 90–91 tamsayı):
//   90  biçim sürümü (1)
//   Parametre: 300 "PAR" · 302 ad · 303 ifade (250 karakterlik parçalar, ardışık) · 70 birim (0 yok, 1 uzunluk, 2 açı) · 304 açıklama
//   Kısıt:     300 "CON" · 301 tür (HOR, TAN …) · 90 kimlik · 302 ad · 303 ifade parçaları · 40 değer · 71 SYM çapraz eşleme
//              her başvuru: 305 rol (a|b|m) · 1 nesne UID'si · 91 model sırası (UID yoksa yedek) · 306 nokta anahtarı · 72 parça (-1 yok)
//              FIX değerleri: 307 anahtar · 41 x · 42 y  (yarıçap: 307 "r" · 43 r)
// Nesneler UID ile (VOLTCAD XDATA "_uid", src/uiddxf.js) eşlenir; UID yazımı kapalıysa model sırası kullanılır.

export const GC_XRECORD = 'VOLTCAD_GC';
const CHUNK = 250;
const UNIT_CODE = { none: 0, len: 1, ang: 2 };
const UNIT_NAME = ['none', 'len', 'ang'];
const decodeDxfText = (s) => String(s ?? '').replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const up = (s) => String(s ?? '').toUpperCase();
const chunks = (s) => { const out = []; s = String(s ?? ''); for (let i = 0; i < s.length; i += CHUNK) out.push(s.slice(i, i + CHUNK)); return out; };
const TYPES = new Set(['HOR', 'VER', 'PAR', 'PERP', 'EQ', 'COIN', 'FIX', 'CONC', 'LEN', 'RAD', 'TAN', 'SYM', 'COL', 'MID', 'PON', 'ANG', 'DX', 'DY', 'DIA']);

// ---------------------------------------------------------------- yazma

/**
 * Kısıt + parametre kaydı → [[kod, değer], …] (boşsa null)
 * @param {object} doc  model belgesi
 * @param {(s:string) => string} enc  DXF dizgi kodlayıcı (w.enc)
 */
export function gcRecordPairs(doc, enc = (s) => s) {
  const cons = doc.constraints || [], params = Array.isArray(doc.vcParams) ? doc.vcParams : [];
  if (!cons.length && !params.length) return null;
  const order = new Map((doc.order || []).map((id, i) => [id, i]));
  const out = [[90, '1']];
  const str = (code, s) => { for (const c of chunks(s)) out.push([code, enc(c)]); };
  for (const p of params) {
    out.push([300, 'PAR'], [302, enc(p.name)]);
    str(303, p.expr);
    out.push([70, String(UNIT_CODE[p.unit] ?? 0)]);
    if (p.desc) str(304, p.desc);
  }
  for (const c of cons) {
    const refs = [['a', c.a], ['b', c.b], ['m', c.m]].filter(([, r]) => r && doc.items.has(r.id));
    if (!refs.some(([k]) => k === 'a')) continue;
    out.push([300, 'CON'], [301, c.type], [90, String(c.id ?? 0)]);
    if (c.name) out.push([302, enc(c.name)]);
    if (c.expr != null && c.expr !== '') str(303, c.expr);
    if (Number.isFinite(c.value)) out.push([40, String(c.value)]);
    if (c.swap) out.push([71, '1']);
    for (const [role, r] of refs) {
      const e = doc.items.get(r.id).e;
      out.push([305, role], [1, e.uid || ''], [91, String(order.get(r.id) ?? -1)], [306, r.k || ''], [72, String(r.s ?? -1)]);
    }
    if (c.type === 'FIX' && c.value && typeof c.value === 'object') {
      for (const [k, v] of Object.entries(c.value)) {
        if (typeof v === 'number') { if (Number.isFinite(v)) out.push([307, k], [43, String(v)]); } // r, sa, ea
        else if (v && Number.isFinite(v.x) && Number.isFinite(v.y)) out.push([307, k], [41, String(v.x)], [42, String(v.y)]);
      }
    }
  }
  return out;
}

/** registerDxfFinalizer: kök sözlüğe "VOLTCAD_GC" girdisi + XRECORD (yalnız kısıt/parametre varsa) */
export function writeGcXrecord(w) {
  const { P, find, doc } = w;
  const data = gcRecordPairs(doc, w.enc);
  if (!data) return false;
  const os = find((p, i) => p[0] === 0 && p[1] === 'SECTION' && P[i + 1]?.[1] === 'OBJECTS');
  if (os < 0) return false;
  const root = find((p) => p[0] === 0 && (p[1] === 'DICTIONARY' || p[1] === 'ACDBDICTIONARYWDFLT'), os);
  if (root < 0 || P[root + 1]?.[0] !== 5) return false;
  const rootH = String(P[root + 1][1]);
  let re = root + 1; while (re < P.length && P[re][0] !== 0) re++;
  for (let i = root + 1; i < re; i++) if (P[i][0] === 3 && P[i][1] === GC_XRECORD) return false; // zaten var
  const h = w.H();
  P.splice(re, 0, [3, GC_XRECORD], [350, h]);
  const oe = find((p) => p[0] === 0 && p[1] === 'ENDSEC', os);
  P.splice(oe, 0, [0, 'XRECORD'], [5, h], [102, '{ACAD_REACTORS'], [330, rootH], [102, '}'], [330, rootH], [100, 'AcDbXrecord'], [280, '1'], ...data);
  return true;
}

// ---------------------------------------------------------------- okuma

/** XRECORD veri çiftleri ({code, value}) → {params:[…], cons:[…]} (kimlikler henüz eşlenmemiş: ref = {uid, idx, k, s}) */
export function parseGcRecords(data) {
  const out = { version: 0, params: [], cons: [] };
  let cur = null, ref = null, fixKey = null;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
  for (const p of Array.isArray(data) ? data : []) {
    const c = p?.code, v = p?.value;
    if (c === 300) {
      const t = String(v ?? '');
      ref = null; fixKey = null;
      if (t === 'PAR') { cur = { kind: 'PAR', name: '', expr: '', unit: 'none', desc: '' }; out.params.push(cur); }
      else if (t === 'CON') { cur = { kind: 'CON', type: '', refs: {}, expr: null }; out.cons.push(cur); }
      else cur = null;
      continue;
    }
    if (!cur) { if (c === 90 && !out.version) out.version = num(v) || 1; continue; }
    if (cur.kind === 'PAR') {
      if (c === 302) cur.name = decodeDxfText(v);
      else if (c === 303) cur.expr += decodeDxfText(v);
      else if (c === 70) cur.unit = UNIT_NAME[num(v)] || 'none';
      else if (c === 304) cur.desc += decodeDxfText(v);
      continue;
    }
    switch (c) {
      case 301: cur.type = up(v); break;
      case 90: cur.id = num(v); break;
      case 302: cur.name = decodeDxfText(v); break;
      case 303: cur.expr = (cur.expr || '') + decodeDxfText(v); break;
      case 40: cur.value = num(v); break;
      case 71: cur.swap = num(v) === 1; break;
      case 305: { const role = String(v ?? ''); if (role === 'a' || role === 'b' || role === 'm') { ref = { uid: '', idx: -1, k: '', s: -1 }; cur.refs[role] = ref; } else ref = null; break; }
      case 1: if (ref) ref.uid = String(v ?? ''); break;
      case 91: if (ref) ref.idx = num(v) ?? -1; break;
      case 306: if (ref) ref.k = String(v ?? ''); break;
      case 72: if (ref) ref.s = num(v) ?? -1; break;
      case 307: fixKey = String(v ?? ''); cur.fix = cur.fix || {}; break;
      case 41: if (fixKey) { const o = (cur.fix[fixKey] = typeof cur.fix[fixKey] === 'object' ? cur.fix[fixKey] : { x: 0, y: 0 }); o.x = num(v) ?? 0; } break;
      case 42: if (fixKey) { const o = (cur.fix[fixKey] = typeof cur.fix[fixKey] === 'object' ? cur.fix[fixKey] : { x: 0, y: 0 }); o.y = num(v) ?? 0; } break;
      case 43: if (fixKey) cur.fix[fixKey] = num(v); break; // r, sa, ea
      default: break;
    }
  }
  out.params = out.params.filter((p) => p.name);
  out.cons = out.cons.filter((c) => TYPES.has(c.type) && c.refs.a);
  return out;
}

/** libredwg-web db.objects → kayıt (yoksa / okunamazsa null) — parser.worker.js'te çağrılır */
export function gcFromLibredwg(objects) {
  try {
    let h = null;
    for (const d of objects?.DICTIONARY || []) {
      const v = d?.entries?.[GC_XRECORD];
      if (v != null) { h = up(v); break; }
    }
    if (!h) return null;
    const x = (objects.XRECORD || []).find((r) => up(r?.handle) === h);
    return x ? parseGcRecords(x.data) : null;
  } catch { return null; }
}

/**
 * Okunan kaydı belgeye uygular: başvurular UID (yoksa model sırası) ile nesne kimliklerine çevrilir.
 * @param {object} doc
 * @param {{params, cons}|null} rec
 * @param {(e) => string|null} uidOf  nesnenin dosyadaki UID'si (XDATA "_uid" ya da e.uid)
 * @returns {{constraints:number, params:number, dropped:number}}
 */
export function applyGcRecord(doc, rec, uidOf = (e) => e?.uid) {
  const rep = { constraints: 0, params: 0, dropped: 0 };
  doc.constraints = [];
  doc.vcParams = [];
  if (!rec) return rep;
  const byUid = new Map();
  for (const id of doc.order || []) { const u = uidOf(doc.items.get(id)?.e); if (u && !byUid.has(u)) byUid.set(u, id); }
  // dosyada hiçbir UID eşleşmiyorsa (DXFUID kapalı yazılmış) model sırasıyla eşlenir
  const byIdx = !rec.cons.some((c) => Object.values(c.refs).some((r) => r?.uid && byUid.has(r.uid)));
  const resolve = (r) => {
    if (!r) return undefined;
    let id = !byIdx && r.uid ? byUid.get(r.uid) : undefined;
    if (id == null && (byIdx || !r.uid) && r.idx >= 0) id = doc.order[r.idx];
    if (id == null) return null;
    const o = { id };
    if (r.k) o.k = r.k;
    if (r.s >= 0) o.s = r.s;
    return o;
  };
  for (const c of rec.cons) {
    const a = resolve(c.refs.a), b = resolve(c.refs.b), m = resolve(c.refs.m);
    if (!a || b === null || m === null) { rep.dropped++; continue; }
    const o = { id: c.id, type: c.type, a };
    if (b) o.b = b;
    if (m) o.m = m;
    if (c.type === 'FIX') o.value = c.fix || {};
    else if (Number.isFinite(c.value)) o.value = c.value;
    if (c.name) o.name = c.name;
    if (c.expr != null) o.expr = c.expr;
    if (c.swap) o.swap = true;
    doc.constraints.push(o);
    rep.constraints++;
  }
  // kimlik çakışmalarını gider
  const seen = new Set();
  let max = 0;
  for (const c of doc.constraints) if (Number.isFinite(c.id)) max = Math.max(max, c.id);
  for (const c of doc.constraints) { if (!Number.isFinite(c.id) || seen.has(c.id)) c.id = ++max; seen.add(c.id); }
  doc._cid = max;
  doc.vcParams = rec.params.map((p) => ({ name: p.name, expr: p.expr, unit: p.unit, desc: p.desc }));
  rep.params = doc.vcParams.length;
  return rep;
}

// ---------------------------------------------------------------- .vcad

/**
 * .vcad belge eki (registerNativeHook 'constraints2'): parametreler + simetri çizgisi başvuruları.
 * Kısıtların kendisi .vcad'in "constraints" alanında (document.js) kalır; a/b orada eşlenir, 'm' burada (UID + sıra).
 */
export function serializeGcNative(doc) {
  const params = (Array.isArray(doc.vcParams) ? doc.vcParams : []).map(({ name, expr, unit, desc }) => ({ name, expr, unit, desc }));
  const order = new Map((doc.order || []).map((id, i) => [id, i]));
  const m = (doc.constraints || []).filter((c) => c.m && doc.items.has(c.m.id)).map((c) => ({ cid: c.id, uid: doc.items.get(c.m.id).e.uid || '', idx: order.get(c.m.id) ?? -1, k: c.m.k, s: c.m.s }));
  if (!params.length && !m.length) return undefined;
  return { v: 1, params, m };
}

/** .vcad yüklemesinde: parametreleri geri yükler, 'm' başvurularını eşler, kimlik sayacını günceller */
export function restoreGcNative(doc, data) {
  doc.vcParams = Array.isArray(data?.params) ? data.params.filter((p) => p && typeof p.name === 'string' && typeof p.expr === 'string').map((p) => ({ name: p.name, expr: p.expr, unit: p.unit || 'none', desc: String(p.desc ?? '') })) : [];
  const byUid = new Map();
  for (const id of doc.order || []) { const u = doc.items.get(id)?.e?.uid; if (u) byUid.set(u, id); }
  const recs = new Map((Array.isArray(data?.m) ? data.m : []).map((r) => [r.cid, r]));
  doc.constraints = (doc.constraints || []).filter((c) => {
    if (!c.m) return true;
    const r = recs.get(c.id);
    const id = r ? (byUid.get(r.uid) ?? (r.idx >= 0 ? doc.order[r.idx] : undefined)) : undefined;
    if (id == null) return false; // simetri çizgisi bulunamadı
    c.m = { ...c.m, id };
    return true;
  });
  let max = 0;
  for (const c of doc.constraints) if (Number.isFinite(c.id)) max = Math.max(max, c.id);
  doc._cid = Math.max(doc._cid || 0, max);
}
