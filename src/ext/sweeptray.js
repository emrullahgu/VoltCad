// SWEEP + 3B kablo tavası ağı + doluluk + 3B boy ΔU (Dalga 3C, sweeptray) — arayüz.
//   SUPUR / SWEEP / SÜPÜR           kapalı profil(ler) + yol (çizgi, polyline, 3B polyline, yay, daire, spline) → VSOLID
//                                    (döndürmesiz çerçeve, çift yansıma; burulma, son ölçek, profil oturma noktası)
//   TAVATANIM / TRAYDEF              seçili çizgi / polyline / 3B polyline / yaylara tava etiketi (_tray: w×h mm, tür, ad, sınır)
//   TAVA3B / TRAY3D / TRAYROUTE      tava ağı özeti; seçili devre ve beslemeleri ağ üzerinden Dijkstra ile güzergâhlar, 3B boyu
//                                    pano cetveline (L) yazar → mevcut gerilim düşümü hesabı bu boyu kullanır (tek geri alma adımı)
//   TAVADOLULUK / TRAYFILL           kenar başına doluluk = Σ kablo alanı / faydalı tava alanı; proje sınırı → TAVA.DOLULUK bulgusu
// 3B görüntü: tava parçaları U kesitli SWEEP ağı olarak registerView3dProvider ile çizilir (view3d.js değişmez); son doluluk
// hesabı varsa renk: sınır aşıldı kırmızı, uyarı sarı. Kalıcılık: _tray nesnede (.vcad) ve DXF 2004 VOLTCAD XDATA'sında;
// ayarlar ve kablo seçimi .vcad belge verisi 'tray3d' (registerNativeHook). Kural paketi: src/rules/tray3d.js.
// Saf mantık: src/model3d.js (sweepProfile, pathOfEntity), src/tray3d.js. Belge: docs/features/sweeptray.md
import { ShapeUtils } from 'three/src/extras/ShapeUtils.js'; // yalnız üçgenleyici: three.js'in tamamı ilk yüklemeye girmez
import { Vector2 } from 'three/src/math/Vector2.js';
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerXdataField, registerView3dProvider, getSysvar, getHost, registry,
} from '../ext-api.js';
import { newId } from '../editor.js';
import { sweepProfile, sweepPieces, pathOfEntity, isSweepPath, ringsCentroid, setElevation } from '../model3d.js';
import { isSolidProfile, makeSolidEntity, styleProps, sharedKernel } from '../kernel3d/api.js';
import { solidProfileOf } from '../kernel3d/profile.js';
import { concatMeshes } from '../kernel3d/mesh.js';
import {
  TRAY_KEY, TRAY_KINDS, TRAY_SETTINGS, FITTING_TR, normTray, encodeTrayTag, decodeTrayTag, normSettings, trayOf, isTrayPathType,
  analyzeTrays, unroutedOf, listRuns, applyLengths, replayLengths, feederKey,
} from '../tray3d.js';
import { registerTray3dPack, TRAY3D_PACK } from '../rules/tray3d.js';
import { runSolidJob, cancelled, isAborted, checkedResult, partsOverlap } from '../solidjob.js';
import { geriAl } from '../karar.js';
import { t, tn, numLocale, parseNum } from '../i18n.js';

registerTray3dPack();
export { TRAY3D_PACK };

const clone = (o) => structuredClone(o);
const f1 = (v, d = 1) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(), { maximumFractionDigits: d }));
const num = (s) => { const v = parseNum(s); return Number.isFinite(v) ? v : null; };
/** Pencere alanı: boşsa bos (undefined: boş bırakılamaz), okunamayan ya da (lo, hi] dışındaki değer reddedilir → undefined (eski değer yazılır, pencere açık kalır) */
function okuAlan(el, eski, { bos, lo = -Infinity, hi = Infinity } = {}) {
  if (!String(el.value).trim() && bos !== undefined) return bos;
  const v = num(el.value);
  if (v != null && v > lo && v <= hi) return v;
  geriAl(el, eski, getHost().toast);
  return undefined;
}
/** Tava ayarı alanı: boş ya da olanaksız değer varsayılana (belki daha yumuşak sınıra) dönmez; eski değer kalır, bildirilir. Dönüş: yazıldı mı */
function setTray(st, el, k, scale = 1) {
  const v = num(el.value), next = normSettings({ ...st.settings, [k]: v == null ? null : v / scale });
  if (v != null && Math.abs(next[k] - v / scale) < 1e-9) { st.settings = next; return true; }
  geriAl(el, +(st.settings[k] * scale).toFixed(2), getHost().toast, k);
  return false;
}
const mmPerUnit = (H = getHost()) => { const u = +H?.unitMm?.(); return u > 0 ? u : 1; };
const docOf = (H = getHost()) => H?.modelDoc || H?.doc;
const say = (m, bad = false) => { const H = getHost(); if (H?.app?.message) H.app.message(m, bad); else H?.toast?.(m, bad); };
const findingsChanged = () => registry.rulesSchedule?.(); // kural denetimi web görüntüleyicide yoktur

// ---------------------------------------------------------------- belge durumu / kalıcılık

/** Belge tava durumu (yoksa kurulur): {settings, sel: {anahtar: {on, od?}}, unitMm} */
export function trayState(doc) {
  if (!doc) return { settings: { ...TRAY_SETTINGS }, sel: {}, unitMm: 1 };
  if (!doc._tray3d || typeof doc._tray3d !== 'object') doc._tray3d = { settings: { ...TRAY_SETTINGS }, sel: {}, unitMm: 1 };
  const s = doc._tray3d;
  s.settings = normSettings(s.settings);
  if (!s.sel || typeof s.sel !== 'object') s.sel = {};
  if (!(+s.unitMm > 0)) s.unitMm = 1;
  return s;
}
/** .vcad: varsayılandan farklı ayar ya da kablo seçimi varsa yazılır */
export function saveTrayNative(doc) {
  const s = doc?._tray3d;
  if (!s) return undefined;
  const st = normSettings(s.settings);
  const changed = Object.keys(TRAY_SETTINGS).some((k) => st[k] !== TRAY_SETTINGS[k]);
  const sel = {};
  for (const [k, v] of Object.entries(s.sel || {})) if (v && (v.on || +v.od > 0)) sel[k] = { on: !!v.on, ...(+v.od > 0 ? { od: +v.od } : {}) };
  if (!changed && !Object.keys(sel).length) return undefined;
  return { v: 1, settings: st, sel, unitMm: +s.unitMm > 0 ? +s.unitMm : 1 };
}
export function loadTrayNative(doc, data) {
  if (!doc) return;
  if (!data || typeof data !== 'object') { doc._tray3d = null; return; }
  const sel = {};
  if (data.sel && typeof data.sel === 'object') {
    for (const [k, v] of Object.entries(data.sel).slice(0, 5000)) {
      if (!v || typeof v !== 'object') continue;
      const od = +v.od;
      sel[String(k).slice(0, 120)] = { on: !!v.on, ...(od > 0 && od < 1000 ? { od } : {}) };
    }
  }
  doc._tray3d = { settings: normSettings(data.settings), sel, unitMm: +data.unitMm > 0 ? +data.unitMm : 1 };
  lastFill.delete(doc);
}
registerNativeHook({ key: 'tray3d', save: (doc) => saveTrayNative(doc), load: (doc, data) => loadTrayNative(doc, data) });
registerXdataField({
  key: TRAY_KEY, label: t('Kablo tavası (3B)'),
  get: (e) => (isTrayPathType(e) && e?.[TRAY_KEY] ? encodeTrayTag(e[TRAY_KEY]) || undefined : undefined),
  set: (e, v) => { const tt = decodeTrayTag(v); if (tt) e[TRAY_KEY] = tt; },
});

// ---------------------------------------------------------------- SWEEP

/** three.js ShapeUtils (earcut) ile delikli profil kapağı: birleşik halka dizinleri */
export function earcutCaps(rings) {
  const contour = rings[0].map((p) => new Vector2(p[0], p[1]));
  const holes = rings.slice(1).map((r) => r.map((p) => new Vector2(p[0], p[1])));
  return ShapeUtils.triangulateShape(contour, holes);
}

/**
 * Profil nesnesi + yol nesnesi → süpürme ağı (birden çok dış halkalı bölgede her grup ayrı süpürülür, tek ağda).
 * o.align: 'centroid' (profil ağırlık merkezi yolda; varsayılan) | 'bottom' (sınır kutusunun alt orta noktası — tava, kanal)
 * o.twist (derece), o.scale (son kesit ölçeği), o.segments (yay bölümü)
 * @returns {{mesh, length, warnings, area}}
 */
export function sweepEntities(profile, path, { align = 'centroid', twist = 0, scale = 1, segments = 64 } = {}) {
  const pr = solidProfileOf(profile, { segments });
  if (!pr) throw new Error(t('Profil kapalı polyline, daire, elips ya da bölge (REGION) olmalı'));
  const pa = pathOfEntity(path, { segments });
  if (!pa) throw new Error(t('Yol çizgi, polyline, 3B polyline, yay, daire ya da spline olmalı'));
  const all = pr.groups.flat();
  let base;
  if (align === 'bottom') {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity;
    for (const r of all) for (const p of r) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); }
    base = [(x0 + x1) / 2, y0];
  } else {
    // tüm grupların alan ağırlıklı merkezi (her grup: dış − delikler)
    let A = 0, cx = 0, cy = 0;
    for (const g of pr.groups) {
      const c = ringsCentroid(g);
      let a = 0;
      g.forEach((r, i) => { let s = 0; for (let k = 0; k < r.length; k++) { const p = r[k], q = r[(k + 1) % r.length], o = r[0]; s += (p[0] - o[0]) * (q[1] - o[1]) - (q[0] - o[0]) * (p[1] - o[1]); } a += (i ? -1 : 1) * Math.abs(s / 2); });
      A += a; cx += c[0] * a; cy += c[1] * a;
    }
    base = A > 0 ? [cx / A, cy / A] : [0, 0];
  }
  const parts = [], warnings = [], pieces = [];
  let length = 0, area = 0;
  for (const g of pr.groups) {
    const r = sweepProfile(g, pa.pts, { closed: pa.closed, base, twist: (+twist || 0) * Math.PI / 180, scale: Number.isFinite(+scale) ? +scale : 1, capTris: g.length > 1 ? earcutCaps : null });
    parts.push(r.mesh); pieces.push(...sweepPieces(r)); warnings.push(...r.warnings); length = r.length; area += r.area;
  }
  return { mesh: parts.length === 1 ? parts[0] : concatMeshes(parts), length, area, warnings: [...new Set(warnings)], pieces };
}

/** Yolun komşu olmayan parçaları ortak hacim paylaşıyor mu (yol kendini kesiyor ya da kendine profilden yakın geçiyor) */
function sweepCrosses({ pieces: S }, o) {
  const n = 1 + S.reduce((m, p) => Math.max(m, p.i), 0);
  const skip = (a, b) => { const d = Math.abs(S[a].i - S[b].i); return d <= 1 || d === n - 1 && S[0].loop || S[a].clear(S[b].mesh.pos) || S[b].clear(S[a].mesh.pos); };
  return partsOverlap(S.map((p) => p.mesh), { ...o, skip });
}

/**
 * SUPUR / SWEEP: profilleri yol boyunca süpürür, VSOLID üretir (çekirdek: kernel3d 'heal' — kaynak + dışa dönük yön).
 * Tek geri alma adımı; DELOBJ ≠ 0 ise profiller silinir (yol korunur, AutoCAD DELOBJ ile aynı kabul).
 * @returns {Promise<{ok, msg, ids}>}
 */
export async function sweepCommand(doc, profileIds, pathId, opts = {}) {
  const { signal = null, delobj = getSysvar('DELOBJ', 3), segments = getSysvar('VCSOLIDSEG', 64), kernel = sharedKernel(), ...o } = opts;
  const path = doc.items.get(pathId)?.e;
  if (!isSweepPath(path)) return { ok: false, msg: t('SUPUR: yol seçilmedi (çizgi, polyline, 3B polyline, yay, daire, spline)'), ids: [] };
  const prof = profileIds.filter((id) => id !== pathId && isSolidProfile(doc.items.get(id)?.e));
  if (!prof.length) return { ok: false, msg: t('SUPUR: kapalı polyline, daire, elips ya da bölge (REGION) profili seçilmedi'), ids: [] };
  const snap = [pathId, ...prof].map((id) => [id, doc.items.get(id)?.e]);
  const made = [], errs = [], warns = [];
  for (const id of prof) {
    if (isAborted(signal)) return cancelled('SUPUR');
    const e = doc.items.get(id)?.e;
    try {
      const s = sweepEntities(e, path, { ...o, segments });
      const r = checkedResult(await kernel.run('heal', { mesh: s.mesh }));
      if (await sweepCrosses(s, { kernel, signal })) throw new Error(t('yol kendini kesiyor ya da kendine çok yakın geçiyor, ortak hacim iki kez sayılırdı'));
      made.push({ id, e, r, s });
      warns.push(...s.warnings);
    } catch (err) { errs.push(String(err?.message || err)); }
  }
  if (isAborted(signal)) return cancelled('SUPUR');
  if (snap.some(([id, e]) => doc.items.get(id)?.e !== e)) return { ok: false, msg: t('SUPUR: işlem sırasında çizim değişti — yeniden deneyin'), ids: [] };
  if (!made.length) return { ok: false, msg: t('SUPUR: katı oluşturulamadı ({v})', { v: [...new Set(errs)].join('; ') }), ids: [] };
  const changes = [], ids = [];
  for (const { id, e, r } of made) {
    const nid = newId();
    ids.push(nid);
    const params = { align: o.align || 'centroid', ...(o.twist ? { twist: +o.twist } : {}), ...(o.scale && +o.scale !== 1 ? { scale: +o.scale } : {}) };
    changes.push({ id: nid, before: null, after: makeSolidEntity(r.mesh, styleProps(e), { op: 'sweep', operands: [e.uid, path.uid], params }) });
    if (delobj) changes.push({ id, before: clone(e), after: null });
  }
  doc.commit('SUPUR', changes);
  const vol = made.reduce((s, x) => s + x.r.volume, 0);
  return {
    ok: true, ids,
    msg: t('SUPUR: {n} katı, yol boyu {n2}, toplam hacim {vol}', { n: made.length, n2: f1(made[0].s.length, 3), vol: f1(vol, 3) })
      + `${warns.length ? t(' — Uyarı: {v}', { v: [...new Set(warns)].join('; ') }) : ''}${errs.length ? tn(' — {n} profil atlandı ({v})', errs.length, { v: [...new Set(errs)].join('; ') }) : ''}`,
  };
}

async function sweepAction(ed) {
  const H = getHost(), doc = ed.doc;
  let prof = [...ed.sel].filter((id) => isSolidProfile(doc.items.get(id)?.e));
  if (!prof.length) {
    const s = ed.askSelection ? await ed.askSelection(t('SUPUR — Süpürülecek kapalı profilleri seçin (polyline, daire, elips, bölge), Enter')) : null;
    if (!s) { say(t('SUPUR iptal edildi')); return; }
    prof = [...s].filter((id) => isSolidProfile(doc.items.get(id)?.e));
    if (!prof.length) { say(t('SUPUR: kapalı profil seçilmedi'), true); return; }
  }
  ed.sel.clear(); ed.selectionChanged?.();
  const ps = ed.askSelection ? await ed.askSelection(tn('SUPUR ({n} profil) — Süpürme yolunu seçin (çizgi, polyline, 3B polyline, yay, daire, spline), Enter', prof.length)) : null;
  if (!ps) { say(t('SUPUR iptal edildi')); return; }
  const pathId = [...ps].find((id) => !prof.includes(id) && isSweepPath(doc.items.get(id)?.e));
  if (pathId == null) { say(t('SUPUR: yol seçilmedi'), true); return; }
  let o = { align: 'centroid', twist: 0, scale: 1 };
  if (H?.openDlg && H.h) {
    const { h } = H;
    o = await H.openDlg((fEl, resolve, close) => {
      const al = h('select', {}, h('option', { value: 'centroid' }, t('Ağırlık merkezi yolda')), h('option', { value: 'bottom' }, t('Alt orta nokta yolda (tava, kanal)')));
      const tw = h('input', { type: 'text', value: '0', style: 'width:90px' }), sc = h('input', { type: 'text', value: '1', style: 'width:90px' });
      fEl.append(
        h('h3', {}, t('SUPUR — süpürme seçenekleri')),
        h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(160px,1fr) minmax(120px,1fr)' },
          h('label', {}, t('Profil oturma noktası')), al,
          h('label', { title: t('Yol boyunca toplam ek dönme (açık yolda)') }, t('Burulma (°)')), tw,
          h('label', { title: t('Son kesitin başlangıca oranı (açık yolda, doğrusal)') }, t('Son ölçek')), sc),
        h('p', { class: 'muted', style: 'font-size:11px' }, t('Profilin +X ekseni yolun sağına, +Y ekseni yukarıya (dünya +Z; düşey başlangıçta +Y) oturur. Çerçeve döndürmesiz (RMF) taşınır.')),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', type: 'button', onclick: () => { const twist = okuAlan(tw, 0, { bos: 0 }), scale = okuAlan(sc, 1, { bos: 1 }); if (twist !== undefined && scale !== undefined) resolve({ align: al.value, twist, scale }); } }, t('Süpür')),
          h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('İptal'))));
    });
    if (!o) { say(t('SUPUR iptal edildi')); return; }
  }
  await runSolidJob(ed, null, 'SUPUR', (signal) => sweepCommand(doc, prof, pathId, { ...o, signal }), (_ed, r) => {
    if (r.ok) { ed.sel.clear(); for (const id of r.ids) ed.sel.add(id); ed.selectionChanged?.(); }
    say(r.msg, !r.ok);
  });
}

// ---------------------------------------------------------------- TAVATANIM

/**
 * Seçili yol nesnelerine tava etiketi yazar (tray null: etiketi kaldırır). elev (çizim birimi) verilirse 2B nesnelerin
 * yüksekliği değişir. Tek geri alma adımı. @returns {{ok, msg, n}}
 */
export function trayDefine(doc, ids, tray, { elev = null } = {}) {
  const tt = tray ? normTray(tray) : null;
  if (tray && !tt) return { ok: false, msg: t('TAVATANIM: genişlik (1–5000 mm) ve yükseklik (1–2000 mm) geçersiz'), n: 0 };
  const changes = [];
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!isTrayPathType(e)) continue;
    const a = clone(e);
    if (tt) a[TRAY_KEY] = { ...tt }; else delete a[TRAY_KEY];
    if (elev != null && Number.isFinite(+elev) && e.type !== 'POLYLINE3D') setElevation(a, +elev);
    changes.push({ id, before: clone(e), after: a });
  }
  if (!changes.length) return { ok: false, msg: t('TAVATANIM: çizgi, polyline, 3B polyline ya da yay seçilmedi'), n: 0 };
  doc.commit(tt ? `TAVATANIM ${tt.w}×${tt.h}` : t('TAVATANIM kaldır'), changes);
  lastFill.delete(doc);
  return { ok: true, n: changes.length, msg: tt ? t('TAVATANIM: {n} parça {w}×{h} mm {v}', { n: changes.length, w: tt.w, h: tt.h, v: TRAY_KINDS[tt.kind].toLocaleLowerCase('tr') }) : tn('TAVATANIM: {n} parçadan tava etiketi kaldırıldı', changes.length) };
}

async function trayDefAction(ed) {
  const H = getHost(), doc = ed.doc, { h } = H;
  let ids = [...ed.sel].filter((id) => isTrayPathType(doc.items.get(id)?.e));
  if (!ids.length && ed.askSelection) {
    const s = await ed.askSelection(t('TAVATANIM — Tava ekseni olacak çizgi / polyline / 3B polyline / yayları seçin, Enter'));
    if (!s) return;
    ids = [...s].filter((id) => isTrayPathType(doc.items.get(id)?.e));
  }
  if (!ids.length) { say(t('TAVATANIM: uygun nesne seçilmedi'), true); return; }
  const first = trayOf(doc.items.get(ids[0]).e) || { ...TRAY_DEFAULT_UI };
  const r = await H.openDlg((fEl, resolve, close) => {
    const w = h('input', { type: 'text', value: String(first.w) }), hh = h('input', { type: 'text', value: String(first.h) });
    const k = h('select', {}, ...Object.entries(TRAY_KINDS).map(([v, l]) => h('option', { value: v, selected: v === first.kind }, l)));
    const n = h('input', { type: 'text', value: first.name || '' });
    const fill0 = first.fill ? String(+(first.fill * 100).toFixed(1)) : '';
    const ok = () => {
      const o = { w: okuAlan(w, first.w, { lo: 0, hi: 5000 }), h: okuAlan(hh, first.h, { lo: 0, hi: 2000 }), fill: okuAlan(f, fill0, { bos: null, lo: 0, hi: 100 }), elev: okuAlan(z, '', { bos: null }) };
      if (Object.values(o).includes(undefined)) return;
      resolve({ tray: { w: o.w, h: o.h, kind: k.value, name: n.value, fill: o.fill == null ? null : o.fill / 100 }, elev: o.elev });
    };
    const f = h('input', { type: 'text', value: fill0, placeholder: t('proje sınırı') });
    const z = h('input', { type: 'text', value: '', placeholder: t('değiştirme') });
    fEl.append(h('h3', {}, tn('TAVATANIM — {n} parça', ids.length)),
      h('div', { class: 'prop-grid', style: 'grid-template-columns:minmax(170px,1fr) minmax(120px,1fr)' },
        h('label', {}, t('Genişlik w (mm, iç)')), w, h('label', {}, t('Yükseklik h (mm, faydalı)')), hh, h('label', {}, t('Tür')), k, h('label', {}, t('Ad')), n,
        h('label', { title: t('Boş: proje sınırı (TAVADOLULUK)') }, t('Doluluk sınırı (%)')), f,
        h('label', { title: t('Tava tabanının kotu (çizim birimi); 3B polyline değişmez') }, t('Taban kotu ({unit})', { unit: ed.unitName?.() || t('birim') })), z),
      h('p', { class: 'muted', style: 'font-size:11px' }, t('Çizgi tava TABANININ eksenidir. Parçalar uç / köşe noktalarında birleşir; bir parçanın ucu diğerinin üstündeyse T bağlantı kurulur.')),
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Uygula')),
        h('button', { class: 'btn', type: 'button', onclick: () => resolve({ tray: null }) }, t('Etiketi kaldır')),
        h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('İptal'))));
  });
  if (!r) return;
  const res = trayDefine(doc, ids, r.tray, { elev: r.elev });
  say(res.msg, !res.ok);
  if (res.ok) findingsChanged();
}
const TRAY_DEFAULT_UI = { w: 300, h: 60, kind: 'tava', name: '', fill: null };

// ---------------------------------------------------------------- TAVA3B

/** Belgenin çözümlemesi (durumdaki ayar / seçim ve geçerli çizim birimiyle) */
export function analyze(doc, project, { unitMm = mmPerUnit(), all = false } = {}) {
  const st = trayState(doc);
  st.unitMm = unitMm;
  return analyzeTrays(doc, project, { unitMm, settings: st.settings, sel: st.sel, all });
}

/**
 * TAVA3B "Devrelere yaz": hesaplanan boyları cetvele yazar; tek geri alma adımı (yalnız değeri değişmemiş alanlar geri alınır).
 * @returns {{ok, msg, changes}}
 */
export function applyTrayLengths(doc, H, results) {
  const P = H.project();
  if (!P) return { ok: false, msg: t('TAVA3B: proje yok'), changes: [] };
  const changes = applyLengths(P, results), part = results.filter((r) => r.ok && r.failed).length;
  const skip = part ? ' ' + t('Yazılmayan kablo: {n} (tava ağına bağlanamayan yükü var, boy eksik kalırdı).', { n: part }) : '';
  if (!changes.length) return { ok: !part, msg: part ? 'TAVA3B:' + skip : t('TAVA3B: cetvel boyları zaten güncel'), changes };
  const replay = (dir) => { const p = H.project(); if (p) replayLengths(p, changes, dir); H.saveProject?.(); findingsChanged(); };
  doc.commit(tn('TAVA3B: {n} kablo boyu', changes.length), [], { undo: () => replay('undo'), redo: () => replay('redo') });
  H.saveProject?.();
  findingsChanged();
  return { ok: true, msg: tn('TAVA3B: {n} kablo boyu cetvele yazıldı (gerilim düşümü bu boylarla hesaplanır)', changes.length) + skip, changes };
}

/** Seçili güzergâhları 3B polyline olarak çizer (katman VC-KABLO3B; tek geri alma adımı) */
export function drawRoutes(doc, results, { layer = 'VC-KABLO3B' } = {}) {
  const changes = [];
  for (const r of results) {
    if (!r.ok || !r.route?.points?.length) continue;
    changes.push({ id: newId(), before: null, after: { type: 'POLYLINE3D', layer, colorIndex: 256, flag: 8, vertices: r.route.points.map((p) => ({ x: p[0], y: p[1], z: p[2] })), _tray3dRoute: r.key } });
  }
  if (!changes.length) return 0;
  if (doc.layers && !doc.layers.has?.(layer) && typeof doc.addLayer === 'function') doc.addLayer(layer, '#00bcd4');
  doc.commit(tn('TAVA3B: {n} güzergâh çizildi', changes.length), changes);
  return changes.length;
}

function tray3dAction(ed) {
  const H = getHost(), { h } = H, doc = docOf(H);
  if (!doc) return;
  const st = trayState(doc);
  let A = null;
  H.openDlg((fEl, resolve, close) => {
    const wrap = h('div', { style: 'max-height:72vh;overflow:auto;min-width:720px' });
    const persist = () => { doc.dirty = true; findingsChanged(); };
    const render = () => {
      try { A = analyze(doc, H.project()); } catch (err) { wrap.replaceChildren(h('p', { style: 'color:var(--danger)' }, 'TAVA3B: ' + (err?.message || err))); return; }
      const S = A.summary, u = A.unitMm / 1000;
      const fit = Object.entries(S.fittings).map(([k, n]) => `${FITTING_TR[k] || k}: ${n}`).join(' · ') || '—';
      const setNum = (k, el) => { if (setTray(st, el, k)) { persist(); render(); } };
      const inp = (k, title) => h('input', { type: 'text', value: String(st.settings[k]), title, style: 'width:80px', onchange: (e) => setNum(k, e.target) });
      const mode = h('select', { onchange: (e) => { st.settings = normSettings({ ...st.settings, dropMode: e.target.value }); persist(); render(); } },
        h('option', { value: 'ortho', selected: st.settings.dropMode === 'ortho' }, t('|Δz| + yatay')), h('option', { value: 'direct', selected: st.settings.dropMode === 'direct' }, t('3B doğrusal')));
      const all = [];
      try { for (const r of listRuns(doc, H.project(), { unitMm: A.unitMm, settings: st.settings })) all.push(r); } catch { /* yok say */ }
      const byKey = new Map(A.results.map((r) => [r.key, r]));
      const rows = all.map((r0) => {
        const s = st.sel[r0.key] || {};
        const r = byKey.get(r0.key);
        const chk = h('input', { type: 'checkbox', checked: !!s.on, onchange: (e) => { (st.sel[r0.key] ||= {}).on = e.target.checked; persist(); render(); } });
        const od = h('input', { type: 'text', value: s.od ? String(s.od) : '', placeholder: r?.cable?.od ? `≈${f1(r.cable.od)}` : t('tahmin'), style: 'width:64px', onchange: (e) => { const v = okuAlan(e.target, s.od || '', { bos: null, lo: 0, hi: 1000 }); if (v === undefined) return; const x = (st.sel[r0.key] ||= {}); if (v) x.od = v; else delete x.od; persist(); render(); } });
        const status = !s.on ? '' : r?.ok ? (r.failed ? t('{failed} yük bağlanamadı', { failed: r.failed }) : t('güzergâh var')) : r?.reason || '';
        return h('tr', {}, h('td', {}, chk), h('td', {}, r0.kind === 'feeder' ? t('{panel} beslemesi', { panel: r0.panel }) : `${r0.panel}/${r0.no}`), h('td', {}, r0.run.cable || '—'), h('td', {}, od),
          h('td', { style: 'text-align:right' }, f1(r0.oldL)), h('td', { style: 'text-align:right;font-weight:600' }, s.on && r?.ok ? f1(r.Lm) : ''),
          h('td', { style: 'text-align:right' }, s.on && r?.ok ? f1(r.route.trayLength * u) : ''), h('td', { style: `font-size:11px;${s.on && !r?.ok ? 'color:var(--danger)' : ''}` }, status));
      });
      const ok = A.results.filter((r) => r.ok);
      wrap.replaceChildren(
        h('h3', {}, t('TAVA3B — 3B kablo tavası güzergâhı')),
        h('p', {}, t('Tava ağı: {segments} parça, {edges} kenar, toplam {total} m · {fit} · bağlantısız grup: {components}{v}', { segments: S.segments, edges: S.edges, total: f1(S.total * u, 1), fit, components: S.components, v: S.reducers ? t(' · boyut değişen düğüm: {reducers}', { reducers: S.reducers }) : '' })),
        S.segments ? '' : h('p', { style: 'color:var(--warn)' }, t('Çizimde tava yok: önce TAVATANIM ile çizgi / polyline nesnelerine tava etiketi verin.')),
        h('div', { class: 'prop-grid', style: 'grid-template-columns:repeat(4,minmax(120px,auto));gap:4px 10px' },
          h('label', { title: t('Güzergâh boyuna yüzde pay') }, t('Rezerv (%)')), inp('reserve'), h('label', { title: t('Her kabloya eklenen sabit boy (bağlantı payı)') }, t('Ek boy (m)')), inp('extra'),
          h('label', {}, t('İniş ölçüsü')), mode, h('label', { title: t('Bundan uzak pano / yük tavaya bağlanmaz (0: sınırsız)') }, t('En çok iniş (m)')), inp('maxDrop'),
          h('label', { title: t('Pano ekleme noktasının üstüne (kablo giriş yüksekliği)') }, t('Pano kotu + (m)')), inp('panelH'), h('label', { title: t('Yük ekleme noktasının üstüne (montaj yüksekliği)') }, t('Yük kotu + (m)')), inp('loadH')),
        h('table', { class: 'tbl', style: 'width:100%;margin-top:8px;font-size:12px' },
          h('thead', {}, h('tr', {}, ...['', t('Kablo'), t('Tip'), t('Çap (mm)'), t('Cetvel L (m)'), t('3B L (m)'), t('Tavada (m)'), t('Durum')].map((tt) => h('th', {}, tt)))),
          h('tbody', {}, ...rows)),
        h('p', { class: 'muted', style: 'font-size:11px' }, t('Boy = iniş + tava güzergâhı (en kısa yol) + iniş; devrede en uzak yüke kadar (yük sonda toplu kabulü). L = boy × (1 + rezerv) + ek boy; pano "güzergâh payı / düşey pay" bu boya eklenmez. Çap boşsa tahmin edilir (TAVA.CAP).')),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', type: 'button', disabled: !ok.length, onclick: () => { const r = applyTrayLengths(doc, H, A.results); say(r.msg, !r.ok); render(); } }, t('Devrelere yaz ({n})', { n: ok.filter((r) => !r.failed).length })),
          h('button', { class: 'btn', type: 'button', disabled: !ok.length, onclick: () => { const n = drawRoutes(doc, A.results); say(tn('TAVA3B: {n} güzergâh VC-KABLO3B katmanına çizildi', n)); } }, t('Güzergâhları çiz')),
          h('button', { class: 'btn', type: 'button', onclick: () => { close(); tray3dFillAction(ed); } }, t('Doluluk…')),
          h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
    };
    render();
    fEl.append(wrap);
  });
}

// ---------------------------------------------------------------- TAVADOLULUK

/** Son doluluk sonucu (3B renklendirme): belge → Map(uid|id → durum) */
const lastFill = new WeakMap();
/** Doluluğu hesaplar ve 3B renklendirme için saklar */
export function computeFill(doc, project, o = {}) {
  const A = analyze(doc, project, o);
  const m = new Map();
  for (const [segId, v] of A.segFill) {
    const e = doc.items.get(segId)?.e;
    m.set(e?.uid || `#${segId}`, v.status);
  }
  // güzergâhsız kablo varken boş görünen tava da denetlenmemiştir
  if (unroutedOf(A.results).length) for (const s of A.net.segs) { const k = s.uid || `#${s.id}`; if (!m.has(k)) m.set(k, 'unk'); }
  lastFill.set(doc, m);
  return A;
}

function tray3dFillAction(ed) {
  const H = getHost(), { h } = H, doc = docOf(H);
  if (!doc) return;
  const st = trayState(doc);
  H.openDlg((fEl, resolve, close) => {
    const wrap = h('div', { style: 'max-height:72vh;overflow:auto;min-width:680px' });
    const render = () => {
      let A;
      try { A = computeFill(doc, H.project()); } catch (err) { wrap.replaceChildren(h('p', { style: 'color:var(--danger)' }, 'TAVADOLULUK: ' + (err?.message || err))); return; }
      H.renderer?.requestRender?.();
      const inp = (k, scale = 100) => h('input', { type: 'text', value: String(+(st.settings[k] * scale).toFixed(2)), style: 'width:70px', onchange: (e) => { if (!setTray(st, e.target, k, scale)) return; doc.dirty = true; findingsChanged(); render(); } });
      const col = { ok: 'var(--ok)', warn: 'var(--warn)', unk: 'var(--warn)', over: 'var(--danger)' };
      const rows = A.fills.map((f) => h('tr', {},
        h('td', {}, f.tray.name || '—'), h('td', {}, `${f.tray.w}×${f.tray.h}`), h('td', { style: 'text-align:right' }, String(f.edge + 1)),
        h('td', { style: 'text-align:right' }, String(f.keys.length)), h('td', { style: 'text-align:right' }, f1(f.area, 0)), h('td', { style: 'text-align:right' }, f1(f.usableArea, 0)),
        h('td', { style: `text-align:right;font-weight:600;color:${col[f.status]}` }, f.status === 'unk' ? `${t('kontrol edilemedi')} (≥ %${f1(f.fill * 100, 1)})` : `%${f1(f.fill * 100, 1)}`), h('td', { style: 'text-align:right' }, `%${f1(f.limit * 100, 0)}`),
        h('td', {}, h('button', { class: 'btn', type: 'button', onclick: () => { ed.sel.clear(); ed.sel.add(f.segId); ed.selectionChanged?.(); } }, t('Seç')))));
      const over = A.fills.filter((f) => f.status === 'over').length, warn = A.fills.filter((f) => f.status === 'warn').length;
      const unk = new Set(A.fills.flatMap((f) => f.unknown)).size;
      const est = A.results.filter((r) => r.cable?.estimated).length, eksik = unroutedOf(A.results), bos = A.fills.filter((f) => f.status === 'unk').length;
      wrap.replaceChildren(
        h('h3', {}, t('TAVADOLULUK — kablo tavası doluluğu')),
        h('div', { class: 'prop-grid', style: 'grid-template-columns:repeat(6,auto);gap:4px 10px;align-items:center' },
          h('label', {}, t('Uyarı eşiği (%)')), inp('fillWarn'), h('label', {}, t('Proje sınırı (%)')), inp('fillMax'), h('label', { title: t('Faydalı alan = w × h × oran') }, t('Faydalı oran')), inp('usable', 1)),
        h('p', { class: 'muted', style: 'font-size:11px' }, t('Doluluk = Σ π·d²/4 / (w · h · faydalı oran). Sınır proje girdisidir: yaygın uygulama %40–50 — şartnameye göre DOĞRULANMALI. Tavaya özel sınır TAVATANIM ile verilir.')),
        A.results.length ? '' : h('p', { style: 'color:var(--warn)' }, t('Seçili kablo yok: TAVA3B penceresinde tavadan geçecek devre / beslemeleri işaretleyin.')),
        unk ? h('p', { style: 'color:var(--danger)' }, t('Kesiti ve dış çapı bilinmeyen kablo: {n}. Doluluğu denetlemek için TAVA3B penceresinde dış çapı ya da panoda kablo kesitini girin.', { n: unk })) : '',
        eksik.length ? h('p', { style: 'color:var(--danger)' }, t('Tava doluluğu kontrol edilemedi, güzergâhı bulunamayan kablo: {list}', { list: eksik.map((r) => `${r.kind === 'feeder' ? t('{panel} beslemesi', { panel: r.panel }) : `${r.panel}/${r.no}`} (${r.reason || t('güzergâh bulunamadı')})`).join(', ') })) : '',
        h('p', {}, t('{n} kenarda kablo var · sınır aşan: {over} · uyarı: {warn}{v}', { n: A.fills.length, over, warn, v: (bos ? ` · ${t('kontrol edilemedi')}: ${bos}` : '') + (est ? t(' · {est} kablonun çapı tahmini', { est }) : '') })),
        h('table', { class: 'tbl', style: 'width:100%;font-size:12px' },
          h('thead', {}, h('tr', {}, ...[t('Tava'), 'w×h (mm)', t('Kenar'), t('Kablo'), t('Σ alan (mm²)'), t('Faydalı (mm²)'), t('Doluluk'), t('Sınır'), ''].map((tt) => h('th', {}, tt)))),
          h('tbody', {}, ...rows)),
        h('div', { class: 'row' },
          h('button', { class: 'btn', type: 'button', onclick: () => { close(); tray3dAction(ed); } }, t('Kablolar (TAVA3B)…')),
          h('button', { class: 'btn', type: 'button', onclick: () => close() }, t('Kapat'))));
    };
    render();
    fEl.append(wrap);
  });
}

// ---------------------------------------------------------------- 3B görüntü (U kesitli tava)

const meshCache = new Map();
/** Tava parçasının U kesit ağı (dünya, çizim birimi): {tris: number[], edges: number[][]} */
export function trayMesh(e, unitMm = 1) {
  const tt = trayOf(e);
  if (!tt) return null;
  const pa = pathOfEntity(e, { segments: 32 });
  if (!pa) return null;
  const key = `${unitMm}|${tt.w}|${tt.h}|${JSON.stringify(pa.pts)}|${pa.closed}`;
  const hit = meshCache.get(key);
  if (hit) return hit;
  const k = 1 / unitMm, w = tt.w * k, hh = tt.h * k, th = Math.min(2 * k, w / 10, hh / 4);
  // U kesit (CCW): taban + iki yan duvar; yol tabanın eksenidir
  const ring = [[-w / 2, 0], [w / 2, 0], [w / 2, hh], [w / 2 - th, hh], [w / 2 - th, th], [-w / 2 + th, th], [-w / 2 + th, hh], [-w / 2, hh]];
  let r;
  try { r = sweepProfile([ring], pa.pts, { closed: pa.closed, maxTurnDeg: 179 }); } catch { return null; }
  const P = r.mesh.pos, T = r.mesh.tri, tris = new Array(T.length * 3);
  for (let i = 0; i < T.length; i++) { const v = T[i] * 3; tris[i * 3] = P[v]; tris[i * 3 + 1] = P[v + 1]; tris[i * 3 + 2] = P[v + 2]; }
  // kenarlar: her kesitin dış hattı + dış köşeler boyunca boyuna çizgiler
  const nr = ring.length, ns = r.sections, edges = [];
  const at = (s, q) => { const v = (s * nr + q) * 3; return [P[v], P[v + 1], P[v + 2]]; };
  for (let s = 0; s < ns; s++) for (let q = 0; q < nr; q++) if (s === 0 || s === ns - 1 || q === 0) edges.push([at(s, q), at(s, (q + 1) % nr)]);
  for (const q of [0, 1, 2, 7]) for (let s = 1; s < ns; s++) edges.push([at(s - 1, q), at(s, q)]);
  if (pa.closed) for (const q of [0, 1, 2, 7]) edges.push([at(ns - 1, q), at(0, q)]);
  const out = { tris, edges };
  meshCache.set(key, out);
  if (meshCache.size > 256) meshCache.delete(meshCache.keys().next().value);
  return out;
}
const STATUS_COL = { over: 0xd63031, warn: 0xf1c40f, unk: 0x95a5a6 };
const isIdent = (m) => !m || (m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1 && m[4] === 0 && m[5] === 0);
export const trayView3dProvider = {
  entity(e, api) {
    if (!e?.[TRAY_KEY] || !trayOf(e)) return false;
    const M = trayMesh(e, mmPerUnit());
    if (!M) return false;
    const st = api.doc ? lastFill.get(api.doc)?.get(e.uid || '') : null;
    const col = STATUS_COL[st] ?? api.col;
    const m = isIdent(api.m) ? null : api.m, z0 = api.zOff || 0;
    const X = m || z0 ? (x, y, z) => (m ? [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5], z + z0] : [x, y, z + z0]) : null;
    let tris = M.tris;
    if (X) { tris = new Array(M.tris.length); for (let i = 0; i < M.tris.length; i += 3) { const q = X(M.tris[i], M.tris[i + 1], M.tris[i + 2]); tris[i] = q[0]; tris[i + 1] = q[1]; tris[i + 2] = q[2]; } }
    if (api.triArray) api.triArray(col, tris);
    else for (let i = 0; i < tris.length; i += 9) api.tri(col, tris.slice(i, i + 3), tris.slice(i + 3, i + 6), tris.slice(i + 6, i + 9));
    if (api.edge) for (const [p, q] of M.edges) api.edge(col, X ? X(...p) : p, X ? X(...q) : q);
    if (api.stats) api.stats.trays = (api.stats.trays || 0) + 1;
    return true;
  },
};
registerView3dProvider(trayView3dProvider);

// ---------------------------------------------------------------- komutlar
registerCommand(['SUPUR', 'SÜPÜR', 'SWEEP'], 'sweep3d');
registerCommand(['TAVATANIM', 'TRAYDEF', 'TAVATANIMLA'], 'trayDefine');
registerCommand(['TAVA3B', 'TRAY3D', 'TRAYROUTE', 'TAVAGUZERGAH', 'TAVAGÜZERGÂH'], 'tray3d');
registerCommand(['TAVADOLULUK', 'TRAYFILL'], 'trayFill');
registerAction('sweep3d', (ed) => sweepAction(ed).catch((err) => say('SUPUR: ' + (err?.message || err), true)));
registerAction('trayDefine', (ed) => trayDefAction(ed).catch((err) => say('TAVATANIM: ' + (err?.message || err), true)));
registerAction('tray3d', (ed) => tray3dAction(ed));
registerAction('trayFill', (ed) => tray3dFillAction(ed));
registerMenuItem({ label: t('3B katı: Profili yol boyunca süpür (SUPUR / SWEEP)'), kbd: 'SWEEP', run: () => getHost().editor.run('SUPUR') });
registerMenuItem({ label: t('Kablo tavası: Tava tanımla (TAVATANIM)'), kbd: 'TAVATANIM', run: () => getHost().editor.run('TAVATANIM') });
registerMenuItem({ label: t('Kablo tavası: 3B güzergâh ve kablo boyu (TAVA3B)'), kbd: 'TAVA3B', run: () => getHost().editor.run('TAVA3B') });
registerMenuItem({ label: t('Kablo tavası: Doluluk (TAVADOLULUK)'), kbd: 'TAVADOLULUK', run: () => getHost().editor.run('TAVADOLULUK') });

export { feederKey };
