// Ü2.10b: AutoCAD açıklamalı (annotative) nesne bağlam verisi ↔ VoltCAD ek açıklama ölçekleri (e._anno)
// Yapı (nesnenin uzantı sözlüğü): AcDbContextDataManager → ACDB_ANNOTATIONSCALES → *A1, *A2 … = ACDB_*OBJECTCONTEXTDATA_CLASS
//   her kayıt bir ölçek içindir: 340 → SCALE nesnesi, 290 varsayılan (nesnenin kendi alanlarının ait olduğu) temsil, ardından türe özgü alanlar.
// Okuma : ölçek adları e._anno.scales'e, YAZI / ÇOK SATIRLI YAZI'nın ölçek başına konum farkı e._anno.off'a ([k, dx, dy], varsayılan başta).
// Yazma : değişmeyen nesnede ağaç aynen (dxfpass). Değişen nesnede kaynağın KENDİ kayıtları kalıp alınır: konumlar taşınır, eklenen ölçek
//         kalıptan çoğaltılır, çıkarılan ölçek silinir. Türe özgü düzen doğrulanamıyorsa (bağlam konumu nesneninkiyle eşleşmiyor, desteklenmeyen
//         tür / dönüşüm) eski konumlu veri yazılmaz: bağlam bırakılır ve doc._annoLost sayacına eklenir (kayıp raporu).
// Belge: docs/features/uyum-ikinci-tur-b.md · testler: tests/u2-10b-uyum.test.js
import { contentHash, normHandle } from '../dxfident.js';
import { scaleListOf, sanitizeList } from '../scalelist.js';
import { annoKind, makeAnno, curK, curN, kOfN, nOfName, setCurRaw, cfgRef } from '../annoscale.js';

const up = (s) => String(s ?? '').trim().toUpperCase();
const CTX = /^ACDB_[A-Z]*OBJECTCONTEXTDATA_CLASS$/;
const MAX_CTX = 500;
const near = (a, b, s = 1) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b), s);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : NaN; };
/** Türe özgü alanlar (kaydın AcDbAnnotScaleObjectContextData'dan sonraki bölümü): p konum, a hizalama noktası, r açı, d yön, w genişlik */
const LAYOUT = {
  TEXT: { cls: 'ACDB_TEXTOBJECTCONTEXTDATA_CLASS', p: 10, a: 11, r: 50 },
  MTEXT: { cls: 'ACDB_MTEXTOBJECTCONTEXTDATA_CLASS', p: 11, d: 10, w: 40 },
  INSERT: { cls: 'ACDB_BLKREFOBJECTCONTEXTDATA_CLASS', p: 10, r: 50, s: [41, 42, 43] },
};
const posOf = (e) => (e.type === 'TEXT' ? e.startPoint : e.insertionPoint) || null;
const alignOf = (e) => (e.type === 'TEXT' && e.endPoint && (e.endPoint.x || e.endPoint.y) ? e.endPoint : null);
const dictPairs = (r) => { const o = []; for (let i = 1; r && i + 1 < r.length; i++) if (r[i][0] === 3 && (r[i + 1][0] === 350 || r[i + 1][0] === 360)) o.push([String(r[i][1]).trim(), normHandle(r[i + 1][1]), i]); return o; };
const at = (r, c, from) => { for (let i = from; i < r.length; i++) { if (r[i][0] >= 1000) return -1; if (r[i][0] === c) return i; } return -1; };
const sub = (r, name) => r.findIndex((p) => p[0] === 100 && String(p[1]).trim() === name);

/** Dosyanın SCALE kaydını çizimin ölçek listesine ekler (geçerli ölçeğin adı "1:N" biçiminde değilse); dosyadaki öteki ölçekler yazımda korunur */
export function addFileScale(doc, name) {
  const nat = doc?._nat, s = (nat?.scales || []).find((x) => up(x.name) === up(name) && x.paper > 0 && x.drawing > 0);
  if (!s) return;
  doc._scaleList = sanitizeList([...scaleListOf(doc), { name: s.name, paper: s.paper, drawing: s.drawing }]);
  nat.autoList = JSON.stringify(doc._scaleList); // kullanıcı değiştirmedikçe bu liste dosyaya yazılmaz (nativerec.js scaleHandles)
}
/** Nesnenin bağlam kayıtları: {mgr, dict, list: [{h, key, rec, type, sh, name, def, body}]} ya da null */
export function contextsOf(e, nat) {
  const p = e?._pass, objs = p?.objs, root = objs && normHandle(p.xdict);
  if (!root || !objs[root]) return null;
  const mgr = dictPairs(objs[root]).find((x) => up(x[0]) === 'ACDBCONTEXTDATAMANAGER')?.[1];
  const dict = mgr && dictPairs(objs[mgr]).find((x) => up(x[0]) === 'ACDB_ANNOTATIONSCALES')?.[1];
  if (!dict || !objs[dict]) return null;
  const list = [];
  for (const [key, h] of dictPairs(objs[dict]).slice(0, MAX_CTX)) {
    const rec = h && objs[h];
    if (!rec || !CTX.test(up(rec[0][1]))) continue;
    const s1 = sub(rec, 'AcDbObjectContextData'), s2 = sub(rec, 'AcDbAnnotScaleObjectContextData');
    if (s1 < 0 || s2 < 0) continue;
    const i340 = at(rec, 340, s2), i290 = at(rec, 290, s1);
    const sh = i340 > 0 ? normHandle(rec[i340][1]) : null, sy = sh ? nat?.syms?.[sh] : null;
    if (sy?.[0] !== 'SCALE') continue;
    list.push({ h, key, rec, type: up(rec[0][1]), sh, name: sy[1], i340, i290: i290 > 0 && i290 < s2 ? i290 : -1, def: i290 > 0 && i290 < s2 && Number(rec[i290][1]) === 1, body: i340 + 1 });
  }
  return list.length ? { mgr, dict, list } : null;
}
const ptAt = (c, code) => { const x = at(c.rec, code, c.body), y = x < 0 ? -1 : at(c.rec, code + 10, x); return y < 0 ? null : { x: num(c.rec[x][1]), y: num(c.rec[y][1]), ix: x, iy: y }; };

const STYLE_KEYS = new Set(['layer', 'color', 'colorIndex', 'colorName', 'lineType', 'lineTypeScale', 'lineweight', 'isVisible', 'transparency', 'transparencyType', 'plotStyleName', 'materialObjectHandle', '_anno']);
/** Görünüm özellikleri dışındaki içerik (konumsuz): değişmediyse bağlam verisi geçerlidir */
const geomSig = (e, noPos) => contentHash(Object.fromEntries(Object.entries(e).filter(([k]) => !STYLE_KEYS.has(k) && !(noPos && k === 'insertionPoint'))));

/**
 * DXF yüklemesi sonrası (XDATA geri yüklendikten, CANNOSCALE oyları sayıldıktan sonra): bağlam verisinden e._anno kurulur.
 * voted: CANNOSCALE VoltCAD verisinden belirlendi (dosyanın CANNOSCALE değişkeni kullanılmaz). Kurulan / tamamlanan nesne sayısı döner.
 */
export function readContexts(doc, { voted = false } = {}) {
  const nat = doc?._nat;
  if (!nat) return 0;
  // pafta ve blok içindeki nesneler VoltCAD'de ek açıklamalı olmaz: kayıtları yalnız geometri değişmedikçe geçerlidir (na)
  const passive = (e) => { const C = e?._pass?.objs && !e._pass.ctx ? contextsOf(e, nat) : null; if (C) e._pass.ctx = { na: 1, ok: 0, g: geomSig(e), gp: geomSig(e, true), scales: C.list.map((c) => c.name) }; };
  for (const L of doc.layouts || []) for (const e of L?.entities || []) passive(e);
  for (const [n, b] of doc.blocks || []) if (!/^\*(model|paper)_space/i.test(n)) for (const e of b?.entities || []) passive(e);
  const hits = [];
  for (const it of doc.items?.values?.() || []) { const C = contextsOf(it.e, nat); if (C) hits.push([it.e, C]); }
  if (!hits.length) return 0;
  nat.usedScales = [...new Set([...(nat.usedScales || []), ...hits.flatMap(([, C]) => C.list.map((c) => up(c.name)))])];
  // dosyanın "1:N" biçiminde olmayan (ör. "Detay") ölçekleri çizimin listesine eklenir; listeye alınmayanlar kayıtta yine korunur
  const need = new Set([...nat.usedScales, up(nat.canno)]), extra = (nat.scales || []).filter((s) => need.has(up(s.name)) && !(nOfName(doc, s.name) > 0) && s.paper > 0 && s.drawing > 0);
  if (extra.length) {
    doc._scaleList = sanitizeList([...scaleListOf(doc), ...extra.map(({ name, paper, drawing }) => ({ name, paper, drawing }))]);
    nat.usedScales = [...new Set([...nat.usedScales, ...nat.scales.map((s) => up(s.name))])];
  }
  const N1 = nat.canno ? nOfName(doc, nat.canno) : NaN;
  if (!voted && N1 > 0) { cfgRef(doc); setCurRaw(doc, nat.canno, N1); }
  let n = 0;
  for (const [e, C] of hits) {
    const L = LAYOUT[e.type], P = posOf(e);
    const ord = [...C.list].sort((a, b) => (b.def ? 1 : 0) - (a.def ? 1 : 0));
    const cur = curN(doc), curC = C.list.find((c) => near(nOfName(doc, c.name), cur));
    let ref = null;
    if (L && P && C.list.every((c) => c.type === L.cls)) {
      for (const c of C.list) c.pt = ptAt(c, L.p);
      if (C.list.every((c) => c.pt && Number.isFinite(c.pt.x) && Number.isFinite(c.pt.y))) ref = [curC, ...ord].filter(Boolean).find((c) => near(c.pt.x, P.x) && near(c.pt.y, P.y)) || null;
    }
    e._pass.ctx = { ok: ref ? 1 : 0, g: geomSig(e), gp: geomSig(e, true), scales: C.list.map((c) => c.name), ...(P ? { p: [P.x, P.y] } : {}) };
    if (!annoKind(e)) continue;
    // blok başvurusu yalnız temsil ölçekleri doğrulanabiliyorsa ek açıklamalıdır; değilse kayıt aynen taşınır (yalnız ötelemede güncellenir)
    const bu = e.type === 'INSERT' ? insertCtx(doc, e, ref, C.list) : null;
    if (e.type === 'INSERT' && !bu) { e._pass.ctx.ins = 1; continue; }
    const scales = [...new Set(C.list.map((c) => c.name))];
    if (e._anno) e._anno.scales = scales;
    else { const g = ref || curC || ord[0], N = nOfName(doc, g.name); makeAnno(doc, e, { k: N > 0 ? kOfN(doc, N) : curK(doc), scales }); }
    if (ref) {
      const d = ord[0].pt, off = [];
      for (const c of ord) { const N = nOfName(doc, c.name); if (N > 0) off.push([kOfN(doc, N), c.pt.x - d.x, c.pt.y - d.y]); }
      if (off.some((o) => !near(o[1], 0) || !near(o[2], 0))) e._anno.off = off; else delete e._anno.off;
      if (bu) { e._pass.ctx.r = +e.rotation || 0; e._pass.ctx.u = bu.u; }
      const r = at(ref.rec, L.r ?? -1, ref.body);
      if (e.type === 'TEXT' && r > 0) { const v = num(ref.rec[r][1]), a = +e.rotation || 0; e._pass.ctx.r = a; e._pass.ctx.u = Math.abs(a) < 1e-9 ? 0 : near(v, a) ? 1 : near(v, (a * 180) / Math.PI) ? 180 / Math.PI : 0; } // açı birimi dosyadan sınanır
      if (e.type === 'MTEXT') { e._pass.ctx.r = mtRot(e); e._pass.ctx.w = +e._anno.paper.w || 0; }
    }
    if (e._anno.off) e._pass.ctx.o = JSON.stringify(e._anno.off);
    n++;
  }
  return n;
}
/**
 * Blok bağlamı doğrulaması: bütün temsillerde ölçek (41/42/43) ve açı (50) var, ref temsili nesneninkiyle aynı, ölçekler SCALE oranıyla
 * orantılı. Dönüş {u: açı birimi çarpanı (0: sıfır açı, sınanamadı)} ya da null (düzen doğrulanamadı).
 */
function insertCtx(doc, e, ref, list) {
  if (!ref || e.extrusionDirection?.z < -0.5) return null;
  const S = [e.xScale ?? 1, e.yScale ?? 1, e.zScale ?? 1], a = +e.rotation || 0, L = LAYOUT.INSERT, N0 = nOfName(doc, ref.name);
  let u = null;
  for (const c of list) {
    const f = nOfName(doc, c.name) / N0, r = at(c.rec, L.r, c.body), v = r < 0 ? NaN : num(c.rec[r][1]);
    if (!(f > 0) || !L.s.every((q, i) => { const j = at(c.rec, q, c.body); return j > 0 && near(num(c.rec[j][1]) / f, S[i], 0); })) return null;
    const w = Math.abs(a) < 1e-9 ? (Math.abs(v) < 1e-9 ? 0 : NaN) : near(v, a) ? 1 : near(v, (a * 180) / Math.PI) ? 180 / Math.PI : NaN;
    if (Number.isNaN(w) || (u != null && w !== u)) return null;
    u = w;
  }
  return { u };
}
const mtRot = (e) => (e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : +e.rotation || 0);
const offAt = (off, k) => { const o = off?.find((x) => near(x[0], k, 0)) || off?.[0]; return o ? [o[1], o[2]] : [0, 0]; };

/**
 * Değişmiş nesne için yazılacak uzantı sözlüğü: {objs, map: Map(yeni sahte tutamaç → yazılan)} (yalnız bağlam yöneticisi), bağlamı olmayan
 * nesnede undefined, veri artık geçersizse null. scaleH(ad) → SCALE tutamacı, newH() → yeni tutamaç.
 */
export function rebuildContexts(e, doc, { scaleH, newH }) {
  const p = e._pass, m = p?.ctx, C = p?.objs ? contextsOf(e, doc?._nat) : null;
  if (!C) return undefined;
  if (!m) return null; // yüklemedeki hâli bilinmiyor: eski konumlu kayıt yazılmaz
  const a = !m.na && !m.ins && e._anno && annoKind(e) ? e._anno : null;
  if (annoKind(e) && !a && !m.na && !m.ins) return null; // ek açıklama kaldırıldı
  const L = LAYOUT[e.type], P = posOf(e), upd = new Map(), map = new Map();
  const names = a ? a.scales || [] : C.list.map((c) => c.name);
  const sameScales = names.length === C.list.length && names.every((x) => C.list.some((c) => up(c.name) === up(x)));
  const same = geomSig(e) === m.g && sameScales && (!a || !m.ok || (a.off ? JSON.stringify(a.off) : undefined) === m.o); // ANNORESET yalnız kaymayı değiştirir
  let list = C.list;
  if (!same) {
    if (!m.ok || !L || !P) return null;
    if (!a) { // INSERT: yalnız öteleme
      if (geomSig(e, true) !== m.gp) return null;
      for (const c of C.list) { const q = ptAt(c, L.p), r = c.rec.map((x) => x.slice()); r[q.ix][1] = String(q.x + P.x - m.p[0]); r[q.iy][1] = String(q.y + P.y - m.p[1]); upd.set(c.h, r); }
    } else {
      const rot = e.type === 'MTEXT' ? mtRot(e) : +e.rotation || 0, dr = rot - (m.r || 0), turned = Math.abs(dr) > 1e-9;
      if (e.type !== 'MTEXT' && turned && !m.u) return null;
      if (e.type === 'INSERT' && e.extrusionDirection?.z < -0.5) return null;
      const k0 = +a.k, o0 = offAt(a.off, k0), A = alignOf(e), wf = m.w > 0 && +a.paper?.w > 0 ? a.paper.w / m.w : 1;
      const kOf = (nm) => { const N = nOfName(doc, nm); return N > 0 ? kOfN(doc, N) : NaN; };
      const ref = C.list.find((c) => near(kOf(c.name), k0, 0)) || C.list.find((c) => c.def) || C.list[0];
      const keys = new Set(C.list.map((c) => up(c.key)));
      const defName = names.find((x) => near(kOf(x), k0, 0)) || null;
      let fake = 0, ki = 1;
      list = [];
      for (const nm of names) {
        let c = C.list.find((x) => up(x.name) === up(nm));
        const r = (c || ref).rec.map((x) => x.slice()), k = kOf(nm);
        if (!(k > 0)) return null;
        if (!c) {
          const sh = scaleH(nm); if (!sh) return null;
          const fs = 'FFFFFFFFE' + (++fake).toString(16).toUpperCase().padStart(3, '0'), fh = 'FFFFFFFFF' + fake.toString(16).toUpperCase().padStart(3, '0');
          map.set(fs, sh); map.set(fh, newH());
          let key; do key = '*A' + ki++; while (keys.has(up(key))); keys.add(up(key));
          c = { ...ref, h: fh, key, name: nm }; r[ref.i340][1] = fs;
          if (e.type === 'MTEXT') for (const q of [40, 41, 42, 43]) { const i = at(r, q, ref.body); if (i > 0) r[i][1] = String((num(r[i][1]) || 0) * (k / kOf(ref.name))); }
        }
        const o = offAt(a.off, k), dx = o[0] - o0[0], dy = o[1] - o0[1], T = { rec: r, body: c.body };
        const q = ptAt(T, L.p); r[q.ix][1] = String(P.x + dx); r[q.iy][1] = String(P.y + dy);
        const g = L.a && A ? ptAt(T, L.a) : null; if (g) { r[g.ix][1] = String(A.x + dx); r[g.iy][1] = String(A.y + dy); }
        if (L.s) [a.paper.s, a.paper.sy, a.paper.sz].forEach((s, i) => { r[at(r, L.s[i], c.body)][1] = String(+(s * k).toPrecision(14)); }); // blok: temsil ölçeği = kâğıt × k
        if (turned && e.type !== 'MTEXT') { const i = at(r, L.r, c.body); if (i > 0) r[i][1] = String(num(r[i][1]) + dr * m.u); }
        if (turned && L.d) { const v = ptAt(T, L.d); if (v) { const cs = Math.cos(dr), sn = Math.sin(dr); r[v.ix][1] = String(v.x * cs - v.y * sn); r[v.iy][1] = String(v.x * sn + v.y * cs); } }
        if (L.w && wf !== 1) { const i = at(r, L.w, c.body); if (i > 0) r[i][1] = String((num(r[i][1]) || 0) * wf); }
        if (c.i290 > 0 && defName) r[c.i290][1] = nm === defName ? '1' : '0';
        upd.set(c.h, r); list.push(c);
      }
      if (!list.length) return null;
    }
  }
  const root = normHandle(p.xdict), objs = { ...p.objs };
  const dict = (h, keep) => { const r = p.objs[h], o = []; for (let i = 0; i < r.length; i++) { if (i && r[i][0] === 3 && (r[i + 1]?.[0] === 350 || r[i + 1]?.[0] === 360)) { if (keep(normHandle(r[i + 1][1]))) o.push(r[i], r[i + 1]); i++; } else o.push(r[i]); } return o; };
  objs[root] = dict(root, (h) => h === C.mgr);
  const live = new Set(list.map((c) => c.h)), was = new Set(C.list.map((c) => c.h));
  objs[C.dict] = dict(C.dict, (h) => !was.has(h) || live.has(h));
  for (const c of list) if (!was.has(c.h)) objs[C.dict].push([3, c.key], [360, c.h]);
  for (const [h, r] of upd) objs[h] = r;
  return { objs, map };
}
/** Değişen nesnenin uzantı sözlüğü yalnız bağlam verisinden oluşuyor ve güncellenerek yazılabiliyor mu (kayıp raporu) */
export function contextsKept(e, doc) {
  const p = e?._pass, root = p?.objs?.[normHandle(p.xdict)];
  if (!root || dictPairs(root).some((x) => up(x[0]) !== 'ACDBCONTEXTDATAMANAGER')) return false;
  try { return !!rebuildContexts(e, doc, { scaleH: () => '1', newH: () => '1' }); } catch { return false; }
}
/** Bağlam verisi var ama artık geçersiz mi (yazılamaz) */
export function contextsLost(e, doc) {
  try { return rebuildContexts(e, doc, { scaleH: () => '1', newH: () => '1' }) === null; } catch { return true; }
}
/** Ek açıklaması VoltCAD'de kaldırılmış nesne (AcadAnnotative XDATA'sı da yazılmaz) */
export const annoRemoved = (e) => !!(e?._pass?.ann && annoKind(e) && !e._anno);
