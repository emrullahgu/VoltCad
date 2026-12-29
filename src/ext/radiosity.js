// Radyozite (Dalga 2d-L9): RADYOZITE komutu — ODA modellerinde dolaylı bileşen (ilerlemeli iyileştirme, Web Worker), oda
// yüzeylerinde (tavan / duvar / döşeme) E_dir + E_ind, kullanım faktörü (UF) yan ürünü, kontrol grubu başına sonuç.
// Hesap kodu: src/light/radiosity.js (+ radiosity.worker.js). Belge: docs/features/radiosity.md
//
// Bağlantılar:
//   - YUZEYHESAP "Dolaylı bileşen" seçeneği: registerIndirectSource → hesap yüzeyi noktalarında final gather (Etoplam = Edir + Eind)
//   - UGRNOKTA arka plan parıltısı: registerUgrBackground → gözdeki dolaylı aydınlık düzeyi (Lb = E_ind / π)
//   - AYDRAPOR: registerLightReportPart (engine 'indirect' yalnız rapordaki tüm YUZEYHESAP sonuçları dolaylı bileşenliyse; kabuller)
//   - Proje raporu: registerReportSection (oda başına yüzey özeti)
// Kalıcılık: çözümler .vcad docExt.radiosity'de (registerNativeHook; Float32 + deflate; yama geometrisi odadan yeniden üretilir),
// ayarlar extData('radiosity').params. "Çizime yaz" özet yazıları E-AYD-HESAP katmanına (DXF'e gider) eklenir.
// Bayatlama: oda (geometri, ρ, açıklık, engel) parmak izi ve armatür imzası (konum, duruş, tip); yalnız akı çarpanları aynı
// oranda değişmişse (ör. MF) sonuç ölçeklenir, aksi hâlde çözüm kullanılmaz ("bayat").
import { insXY } from '../ocs.js';
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerIndirectSource, registerUgrBackground, registerLightReportPart,
  registerReportSection, getHost, extData, getRooms, getSysvar,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  createRadiositySolver, gatherAt, pointInSolution, kindSummary, surfaceSummary, utilisationFromRadiosity, roomFingerprint, sceneSignature,
  sceneScale, serializeSolution, restoreSolution, autoPatchSize, inRoomPlan, RADIOSITY_DEFAULTS,
} from '../light/radiosity.js';
import { measureSpec } from '../light/illum.js';
import { utilisationFactor } from '../light/room.js';
import { controlGroupOf, sanitizeLgrp, collectGroups } from '../light/scenes.js';
import { getAttr } from '../electrical.js';
import { _internal as LC } from './lightcalc.js';
import { replacedNote, resultKey, writeResults } from '../written.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tOut, tn, tnOut, N_, numLocale, getOutLang, tcOut } from '../i18n.js';
import { todayIso } from '../i18nout.js';
import { alanDenetimi } from '../karar.js';
import { topLeft } from '../light/textspot.js';

const KEY = 'radiosity';
const LAYER = 'E-AYD-HESAP';
/** Başlangıç değerleri — proje kabulüdür */
const DEFAULTS = { maxSize: 0, eps: 0.001, rays: 256, groups: true, textH: 0.12 };
const ASSUME = [
  N_('Dolaylı bileşen: Lambert yüzeyli oda modelinde (ODA) ilerlemeli iyileştirme radyozitesi (Cohen ve diğ. 1988); ateşlenmemiş akı ilk yansıyan akının ε kesrinin altına inince durulur, kalan akı ortam terimiyle dağıtılır.'),
  N_('Biçim çarpanları: hizalı dikdörtgen yamalarda analitik (paralel / dik dikdörtgen köşe toplamı bağıntıları), diğerlerinde nokta–çokgen kontur integrali; engel ve içbükey oda duvarı görünürlüğü ışın örneklemesiyle; satırlar kapalılık kuralına (Σ F = 1) ölçeklenir.'),
  N_('Hesap noktalarında dolaylı pay final gather ile (kosinüs ağırlıklı yarım küre örneklemesi, E_ind = π·ortalama L); Monte Carlo gürültüsü ışın sayısıyla azalır (256 ışında tipik ±%2).'),
  N_('Yüzeyler tam yayıcı (Lambert) kabul edilir; aynasal yansıma, saydam malzeme ve gün ışığı yoktur. Açıklıklardan (pencere, kapı) geçen ışık kaybolur; açıklığın kendi ρ\'su yansır.'),
  N_('Yama doğrudan aydınlık düzeyi yama merkezinde (armatüre yakın yamalarda 3×3 alt noktada) hesaplanır. Oda verisi (ρ, açıklık, engel) ODA tanımından gelir.'),
];

// ---------------------------------------------------------------- ayarlar ve çözüm deposu

function store() {
  const s = extData(KEY, {});
  s.params = s.params || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
const mdoc = () => getHost()?.modelDoc || getHost()?.doc;
const num = (v, d) => (Number.isFinite(+v) && v !== '' && v != null ? +v : d);

/** Bakım faktörü: YUZEYHESAP (lightcalc) → FOTOMETRİ → 0,8 (aynı MF kullanılırsa sonuç doğrudan birleştirilir) */
function mfNow() {
  const a = num(extData('lightcalc', {}).params?.MF, NaN);
  if (a > 0 && a <= 1) return a;
  const b = num(extData('photometry', {}).params?.MF, NaN);
  return b > 0 && b <= 1 ? b : 0.8;
}

const SOLS = new WeakMap(); // doc → Map(odaId → çözüm)
function solMap(doc) {
  let m = SOLS.get(doc);
  if (!m) { m = new Map(); SOLS.set(doc, m); }
  // .vcad'den yüklenmiş, henüz odaya bağlanmamış çözümler: bağlanamayan (oda o an değişmiş / yok) kayıt bekletilir — oda geri
  // alınınca yeniden denenir ve kaydedilirken korunur; aynı oda yeniden çözülünce bekleyen kayıt düşer.
  if (doc && doc._radiosityPending?.length && doc.items) {
    let rooms = [];
    try { rooms = getRooms({ doc }); } catch { rooms = []; }
    const left = [];
    for (const d of doc._radiosityPending) {
      const id = String(d?.roomId);
      if (m.has(id)) continue;
      const room = rooms.find((r) => String(r.id) === id);
      // parmak izi tutmayan kayıt açılmaz (restoreSolution da denetler; ucuz ön eleme)
      const sol = room && (!d.roomFp || d.roomFp === roomFingerprint(room)) ? restoreSolution(d, room) : null;
      if (sol) m.set(id, sol); else left.push(d);
    }
    if (left.length) doc._radiosityPending = left; else delete doc._radiosityPending;
  }
  return m;
}

registerNativeHook({
  key: KEY,
  save: (doc) => {
    const m = SOLS.get(doc);
    const list = [];
    if (m) for (const sol of m.values()) { try { list.push(serializeSolution(sol, { roomFp: sol.roomFp, sig: sol.sig, at: sol.at, MF: sol.MF })); } catch { /* yok say */ } }
    // henüz bağlanamamış (bekleyen) kayıtlar da korunur — aynı odanın güncel çözümü varsa o geçerlidir
    for (const d of doc?._radiosityPending || []) if (!m?.has(String(d?.roomId))) list.push(d);
    return list.length ? { list } : undefined;
  },
  load: (doc, data) => {
    SOLS.delete(doc);
    if (Array.isArray(data?.list) && data.list.length) doc._radiosityPending = data.list.slice(0, 20000); else delete doc._radiosityPending;
  },
});

/** Güncel odalar (metre) id → oda */
function roomsById(doc) {
  const out = new Map();
  let rooms = [];
  try { rooms = getRooms({ doc }); } catch { rooms = []; }
  for (const r of rooms) out.set(String(r.id), r);
  return out;
}

/**
 * Sahneyle (YUZEYHESAP / UGRNOKTA hazırladığı armatürler) geçerli çözümler ve ölçekleri: [{sol, scale}]. Oda parmak izi ya da
 * armatür imzası tutmayan çözüm atlanır (bayat).
 */
function validSolutions(doc, scene) {
  const m = solMap(doc);
  if (!m.size) return [];
  const rooms = roomsById(doc);
  const out = [];
  for (const [id, sol] of m) {
    const room = rooms.get(id);
    if (!room || sol.roomFp !== roomFingerprint(room)) continue;
    const sc = scene ? sceneScale(sol.sig, sceneSignature(scene, room.ring)) : 1;
    if (sc == null) continue;
    out.push({ sol, scale: sc, room });
  }
  return out;
}

/** Çözümün bayatlık durumu (güncel belge ve armatürlere göre): '' geçerli, aksi hâlde neden */
/**
 * Radyozite ve yaklaşık kullanım faktörü. Sahne güncel MF (ya da akı ölçeği) ile kuruludur, çözüm kendi MF'siyle: armatürler önce çözümün
 * ölçeğine getirilir (ratio = güncel / çözüm, sceneScale), yoksa doğrudan ve dolaylı bileşen ayrı MF ile toplanırdı. UF MF'den bağımsızdır.
 */
export function solutionUf(room, sol, inRoom, ratio = 1) {
  const mf = sol.MF > 0 ? sol.MF : 1, own = inRoom.map((L) => ({ ...L, k: L.k / (ratio > 0 ? ratio : 1) }));
  const ap = utilisationFactor(room, own.map((L) => ({ ...L, k: L.k / mf }))); // lamba akısı MF = 1 sahnesiyle (room.js)
  const r = utilisationFromRadiosity(room, sol, own, { lampFlux: ap.lampFlux, spacing: Math.max(0.25, sol.patchSize), rays: 64 });
  return { rad: r.UF / mf, ap: ap.UF };
}
function staleReason(doc, sol, scene) {
  const room = roomsById(doc).get(String(sol.room.id));
  if (!room) return N_('oda silindi');
  if (sol.roomFp !== roomFingerprint(room)) return N_('oda değişti');
  if (scene && sceneScale(sol.sig, sceneSignature(scene, room.ring)) == null) return N_('armatürler değişti');
  return '';
}

// ---------------------------------------------------------------- kontrol grupları

/** Armatür örneğinin (çizim koordinatı dx, dy) eklemesi: ekleme noktası çakışan, yoksa içinde kaldığı en küçük üst düzey ekleme */
function hostInsert(doc, inst) {
  let best = null, ba = Infinity;
  for (const it of doc.items.values()) {
    const e = it.e;
    if (e?.type !== 'INSERT' || !e.insertionPoint) continue;
    const [x, y] = insXY(e);
    if (Math.abs(x - inst.dx) < 1e-6 && Math.abs(y - inst.dy) < 1e-6) return e;
  }
  for (const it of doc.items.values()) {
    const e = it.e, b = it.bbox;
    if (e?.type !== 'INSERT' || !b) continue;
    if (inst.dx < b[0] - 1e-6 || inst.dx > b[2] + 1e-6 || inst.dy < b[1] - 1e-6 || inst.dy > b[3] + 1e-6) continue;
    const a = (b[2] - b[0]) * (b[3] - b[1]);
    if (a < ba) { ba = a; best = e; }
  }
  return best;
}

/** Sahneyi kontrol gruplarına böler (armatürün _lgrp grubu, yoksa PANO/DEVRE öznitelikleri; yoksa "Devresiz") */
export function groupScene(doc, scene, { byGroup = true } = {}) {
  if (!byGroup) return [{ id: 'all', name: t('Tümü'), scene }];
  const parts = new Map();
  const tags = [];
  for (const L of scene) {
    const e = L.inst && Number.isFinite(L.inst.dx) ? hostInsert(doc, L.inst) : null;
    const g = controlGroupOf({ group: e ? sanitizeLgrp(e._lgrp)?.g : '', pano: e ? getAttr(e, 'PANO') || '' : '', devre: e ? getAttr(e, 'DEVRE') || '' : '' });
    const p = parts.get(g.id) || { id: g.id, name: g.name, src: g.src, scene: [] };
    p.scene.push(L); parts.set(g.id, p);
    tags.push({ group: g, n: 1 });
  }
  const order = collectGroups(tags).map((g) => g.id);
  return order.map((id) => parts.get(id));
}

// ---------------------------------------------------------------- çözücü

let solver = null;
const getSolver = () => (solver ||= createRadiositySolver());

/**
 * Odayı çözer (işçide). @returns {Promise<object>} çözüm (roomFp, sig, at, MF eklenmiş)
 */
export async function solveRoomAsync(doc, room, scene, { params = store().params, onProgress = null, onJob = null, MF = mfNow() } = {}) {
  const inRoom = scene.filter((L) => inRoomPlan(room.ring, L.x, L.y));
  const groups = groupScene(doc, inRoom, { byGroup: params.groups !== false });
  const opts = { maxSize: num(params.maxSize, 0), eps: Math.min(0.1, Math.max(1e-6, num(params.eps, RADIOSITY_DEFAULTS.eps))), rays: Math.max(16, Math.round(num(params.rays, 256))), bvh: getSysvar('RADBVH', 0) ? 'shared' : 'own' };
  const job = getSolver().solve(room, groups.length ? groups : [{ id: 'all', name: t('Tümü'), scene: [] }], opts, { onProgress });
  onJob?.(job);
  const sol = await job.promise;
  sol.roomFp = roomFingerprint(room);
  sol.sig = sceneSignature(inRoom, room.ring);
  { const n = new Date(); sol.at = `${todayIso(n)} ${String(n.getHours()).padStart(2, '0')}:${String(n.getMinutes()).padStart(2, '0')}`; } // yerel saat (UTC değil)
  sol.MF = MF;
  sol.nLum = inRoom.length;
  return sol;
}

// ---------------------------------------------------------------- kancalar

registerIndirectSource(({ doc, grid, measure, scene }) => {
  const list = validSolutions(doc || mdoc(), scene);
  if (!list.length || !grid?.pts?.length) return null;
  const rays = Math.max(16, Math.round(num(store().params.rays, 256)));
  const m = measure || measureSpec('Eh');
  const vals = new Float64Array(grid.pts.length);
  let hit = 0;
  grid.pts.forEach((p, k) => {
    const q = [p.x, p.y, p.z];
    const s = list.find((x) => pointInSolution(x.sol, q, 1e-3));
    if (!s) return;
    const v = gatherAt(s.sol, q, m, { rays });
    let e = 0;
    for (let g = 0; g < v.length; g++) e += v[g];
    vals[k] = e * s.scale;
    hit++;
  });
  return hit ? { values: vals, engine: 'radiosity', label: tOut('radyozite (final gather)') } : null;
});

registerUgrBackground(({ scene, eye }) => {
  const doc = mdoc();
  if (!doc || !eye) return null;
  const q = [eye.x, eye.y, eye.z];
  const s = validSolutions(doc, scene).find((x) => pointInSolution(x.sol, q, 1e-3));
  if (!s) return null;
  // gözdeki dolaylı aydınlık düzeyi: dört yatay bakış yönünde düşey düzlem ortalaması
  let e = 0;
  for (const az of [0, 90, 180, 270]) { const v = gatherAt(s.sol, q, measureSpec('Ev', { az }), { rays: 256 }); for (let g = 0; g < v.length; g++) e += v[g] / 4; }
  return e > 0 ? { Eind: e * s.scale, label: tOut('radyozite (final gather)') } : null;
});

/** Belgede geçerli (bayat olmayan) çözüm var mı */
function hasValid(doc = mdoc()) {
  if (!doc) return false;
  for (const sol of solMap(doc).values()) if (!staleReason(doc, sol, null)) return true;
  return false;
}
/**
 * Rapora girecek (canlı) YUZEYHESAP sonuçlarının motor durumu: {n, ind, direct: [ad]}. Rapor motoru yalnız tüm sonuçlar
 * dolaylı bileşenle (engine 'radiosity') hesaplanmışsa 'indirect' olur — çözümün var olması yetmez.
 */
function reportEngineState(doc = mdoc()) {
  let res = [];
  try { res = doc ? LC.liveResults(doc) : []; } catch { res = []; }
  const direct = res.filter((r) => r.engine !== 'radiosity');
  return { n: res.length, ind: res.length - direct.length, direct: direct.map((r) => r.name || r.uid) };
}
// AYDRAPOR katkısı: motor yalnız rapordaki tüm hesap yüzeyi sonuçları dolaylı bileşen içeriyorsa 'indirect' (getter rapor modeli
// kurulurken okunur); karışık durumda motor 'doğrudan' kalır (DIRECT_NOTE) ve dolaylı bileşenli yüzeyler kabullerde listelenir.
registerLightReportPart({
  key: 'radiosity', label: t('Radyozite (dolaylı bileşen)'),
  get engine() { try { const s = reportEngineState(); return s.n > 0 && s.ind === s.n ? 'indirect' : undefined; } catch { return undefined; } },
  assume: () => {
    const d = mdoc();
    if (!d || !solMap(d).size) return [];
    const lines = ASSUME.map((a) => tOut(a));
    const es = reportEngineState(d);
    if (!es.ind) lines.push(tOut('Rapordaki hesap yüzeyi sonuçları dolaylı bileşen içermez (YUZEYHESAP “Dolaylı bileşen” seçeneği kapalı ya da geçerli çözüm yoktu) — radyozite yalnız oda yüzeyi özetinde kullanılmıştır.'));
    else if (es.ind < es.n) lines.push(tOut('Dolaylı bileşen {ind}/{n} hesap yüzeyi sonucunda dahildir; yalnız doğrudan bileşenli olanlar: {list}.', { ind: es.ind, n: es.n, list: es.direct.slice(0, 20).join(', ') + (es.direct.length > 20 ? '…' : '') }));
    for (const sol of solMap(d).values()) {
      const st = staleReason(d, sol, null);
      const k = kindSummary(sol);
      lines.push(tOut('{room}: {n} yama ({size} m), ε {eps}, {shots} atış; tavan Em {ec} lx, duvar Em {ew} lx, döşeme Em {ef} lx (MF {mf}, {at})', { room: sol.room.name, n: sol.N, size: fmtNO(sol.patchSize, 2), eps: sol.opts?.eps ?? '—', shots: sol.stats?.shots ?? '—', ec: fmt0O(k.ceiling?.E), ew: fmt0O(k.wall?.E), ef: fmt0O(k.floor?.E), mf: fmtNO(sol.MF, 2), at: sol.at || '' }) + (st ? tOut(' — BAYAT: {reason}', { reason: tOut(st) }) : ''));
    }
    return lines;
  },
});
// arayüz: arayüz dili; *O: çıktı (rapor / çizim) dili
const fmt0 = (v, loc = numLocale()) => (Number.isFinite(v) ? Math.round(v).toLocaleString(loc) : '—');
const fmtN = (v, d = 2, loc = numLocale()) => (Number.isFinite(+v) ? (+v).toLocaleString(loc, { minimumFractionDigits: d, maximumFractionDigits: d }) : '—');
const fmt0O = (v) => fmt0(v, numLocale(getOutLang()));
const fmtNO = (v, d = 2) => fmtN(v, d, numLocale(getOutLang()));

registerReportSection((D, ctx) => {
  const doc = mdoc();
  if (!doc) return;
  const m = solMap(doc);
  if (!m.size) return;
  const f = ctx?.f || fmtNO;
  D.heading(tOut('Radyozite (dolaylı bileşen) — oda yüzeyleri'), 2);
  const rows = [], bayat = [];
  for (const sol of m.values()) {
    const st = staleReason(doc, sol, null);
    if (st) bayat.push(sol.room.name);
    for (const s of surfaceSummary(sol)) {
      if (s.kind === 'obstacle') continue;
      rows.push([st ? tOut('{name} (bayat)', { name: sol.room.name }) : sol.room.name, surfLabel(s.surf), f(s.area, 1), f(s.rho, 2), f(s.Edir, 0), f(s.Eind, 0), f(s.E, 0), f(s.L, 1)]);
    }
  }
  D.table([{ t: tOut('Oda'), w: 18 }, { t: tOut('Yüzey'), w: 18 }, { t: 'A m²', w: 9, align: 'right' }, { t: 'ρ', w: 7, align: 'right' }, { t: 'Edir lx', w: 10, align: 'right' },
    { t: 'Eind lx', w: 10, align: 'right' }, { t: 'E lx', w: 10, align: 'right' }, { t: 'L cd/m²', w: 10, align: 'right' }], rows, { pt: 7.5 });
  sectionVerdict(ctx, tOut('Radyozite (dolaylı bileşen) — oda yüzeyleri'), { stale: bayat });
  D.para(tOut('Kabuller: {text}', { text: ASSUME.map((a) => tOut(a)).join(' ') }), 8.5, { color: '0.3 0.3 0.35' });
});

/** Yüzey anahtarı → ad (çıktı dilinde; rapora yazılır) */
function surfLabel(s) {
  if (s === 'floor') return tcOut('yüzey', 'Döşeme');
  if (s === 'ceiling') return tOut('Tavan');
  let m = /^wall:(\d+)$/.exec(s); if (m) return tOut('Duvar {n}', { n: +m[1] + 1 });
  m = /^opening:(\d+)$/.exec(s); if (m) return tOut('Açıklık {n}', { n: +m[1] + 1 });
  m = /^obstacle:(\d+)/.exec(s); if (m) return tOut('Engel {n}', { n: +m[1] + 1 });
  return s;
}

// ---------------------------------------------------------------- RADYOZITE komutu

/** Odanın plan halkası çizim biriminde, sol üst köşe */
registerCommand(['RADYOZITE', 'RADYOZİTE', 'RADIOSITY', 'DOLAYLI', 'DOLAYLIBILESEN'], 'radiosity');
registerAction('radiosity', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const H = getHost(), { h } = H;
  const doc = ed.doc;
  let all = [];
  try { all = getRooms({ doc }); } catch (err) { app.message(err.message, true); return; }
  if (!all.length) { app.message(t('Çizimde oda yok — önce ODA ile oda tanımlayın (yükseklik, ρ, açıklık, engel)'), true); return; }
  const selUids = new Set([...ed.sel].map((id) => { const e = doc.items.get(id)?.e; return e ? String(e.uid ?? id) : null; }).filter(Boolean));
  const P = store().params;
  const chosen = new Set(all.filter((r) => selUids.has(String(r.id))).map((r) => String(r.id)));
  if (!chosen.size) for (const r of all) chosen.add(String(r.id));
  let job = null, busy = false;
  H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 280px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const numIn = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k]), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; } });
    add(t('Yama kenarı [m] (0: otomatik ≤ 0,25 m)'), numIn('maxSize', { min: '0', step: '0.05' }));
    add(t('Durma ölçütü ε (ateşlenmemiş akı oranı)'), numIn('eps', { min: '0.000001', max: '0.1', step: '0.0005' }));
    add(t('Final gather ışın sayısı (nokta başına)'), numIn('rays', { min: '16', step: '16' }));
    add(t('Kontrol grupları ayrı çözülsün (sahneler için)'), h('input', { type: 'checkbox', checked: P.groups !== false, onchange: (e) => { P.groups = e.target.checked; } }));
    const roomBox = h('div', {}, ...all.map((r) => h('label', { style: 'display:block' },
      h('input', { type: 'checkbox', checked: chosen.has(String(r.id)), onchange: (e) => { if (e.target.checked) chosen.add(String(r.id)); else chosen.delete(String(r.id)); } }),
      ' ' + t('{name} — {area} m², H {h} m, ρ {rc}/{rw}/{rf}, ~{patch} m yama', { name: r.name, area: fmtN(Math.abs(areaOf(r.ring)), 1), h: fmtN(r.H, 2), rc: fmtN(r.rho.ceil, 2), rw: fmtN(r.rho.wall, 2), rf: fmtN(r.rho.floor, 2), patch: autoPatchSize(r, { maxSize: num(P.maxSize, 0) }) }))));
    add(t('Odalar'), roomBox);
    const bar = h('progress', { max: '1', value: '0', style: 'width:100%' });
    const status = h('div', { class: 'muted' }, t('Bakım faktörü MF {mf} (YUZEYHESAP / FOTOMETRİ ayarı). “Hesapla”ya basın.', { mf: fmtN(mfNow(), 2) }));
    const out = h('div', { class: 'result' });
    // işleyiciler aşağıda tanımlanır (kapanış: tıklama anında çözülür)
    const btnRun = h('button', { class: 'btn primary', type: 'button', onclick: () => run() }, t('Hesapla'));
    const btnCancel = h('button', { class: 'btn', type: 'button', disabled: true, onclick: () => { job?.cancel(); } }, t('İptal'));
    const btnSurf = h('button', { class: 'btn', type: 'button', onclick: () => applySurfaces() }, t('Hesap yüzeylerine uygula (YUZEYHESAP)'));
    const btnWrite = h('button', { class: 'btn', type: 'button', onclick: () => write() }, t('Çizime yaz'));
    const render = () => {
      const m = solMap(doc);
      let scene = null;
      try { scene = LC.buildScene(doc, mfNow()).scene; } catch { scene = null; }
      const rows = [];
      for (const sol of m.values()) {
        const k = kindSummary(sol);
        const st = staleReason(doc, sol, scene);
        let uf = '—';
        try {
          if (sol._uf == null && scene) {
            const room = roomsById(doc).get(String(sol.room.id));
            const inRoom = scene.filter((L) => inRoomPlan(sol.room.ring, L.x, L.y));
            if (room && inRoom.length && !st) {
              sol._uf = solutionUf(room, sol, inRoom, sceneScale(sol.sig, sceneSignature(scene, room.ring)));
            }
          }
          if (sol._uf) uf = sol._uf.ap != null ? t('{uf} (yaklaşık {ap})', { uf: fmtN(sol._uf.rad, 3), ap: fmtN(sol._uf.ap, 3) }) : fmtN(sol._uf.rad, 3);
        } catch { uf = '—'; }
        rows.push(h('tr', {},
          h('td', {}, sol.room.name), h('td', {}, `${sol.N} / ${fmtN(sol.patchSize, 2)} m`), h('td', {}, `${sol.groups.length}`),
          h('td', {}, `${sol.stats?.shots ?? '—'}${sol.stats?.converged ? '' : ' ⚠'}`),
          ...['ceiling', 'wall', 'floor'].map((kk) => h('td', {}, k[kk] ? `${fmt0(k[kk].Edir)} + ${fmt0(k[kk].Eind)} = ${fmt0(k[kk].E)}` : '—')),
          h('td', {}, uf), h('td', st ? { class: 'bad' } : {}, st ? t('bayat: {reason}', { reason: t(st) }) : (sol.at || ''))));
      }
      out.replaceChildren(rows.length
        ? h('table', { class: 'tbl', style: 'font-size:12px' },
          h('tr', {}, ...[t('Oda'), t('Yama'), t('Grup'), t('Atış'), t('Tavan Edir + Eind = E lx'), t('Duvar E lx'), t('Döşeme E lx'), 'UF (MF = 1)', t('Durum')].map((x) => h('th', {}, x))), ...rows)
        : h('div', { class: 'muted' }, t('Henüz radyozite çözümü yok.')));
    };
    const run = async () => {
      if (busy) return;
      const list = all.filter((r) => chosen.has(String(r.id)));
      if (!list.length) { H.toast(t('Oda seçin'), true); return; }
      const bad = alanDenetimi([[P.maxSize, t('Yama kenarı [m] (0: otomatik ≤ 0,25 m)'), 0, 100], [P.eps, t('Durma ölçütü ε (ateşlenmemiş akı oranı)'), 1e-6, 0.1], [P.rays, t('Final gather ışın sayısı (nokta başına)'), 16, 1e5]]);
      if (bad.length) { H.toast(bad.join('; '), true); return; }
      let scene;
      const MF = mfNow();
      try { scene = LC.buildScene(doc, MF).scene; } catch (err) { status.textContent = err.message; status.className = 'bad'; return; }
      busy = true; btnRun.disabled = true; btnCancel.disabled = false; status.className = 'muted';
      save();
      const m = solMap(doc);
      try {
        for (let i = 0; i < list.length; i++) {
          const room = list[i];
          status.textContent = t('{name}: hazırlanıyor ({i}/{n})…', { name: room.name, i: i + 1, n: list.length });
          const sol = await solveRoomAsync(doc, room, scene, {
            params: P, MF,
            onJob: (j) => { job = j; },
            onProgress: (p) => {
              // ateşlenmemiş akı 1 → ε arasında logaritmik ilerleme
              const frac = p.phase === 'shoot' ? Math.log(Math.max(p.unshot, 1e-12)) / Math.log(Math.min(0.5, Math.max(+P.eps || 1e-3, 1e-9))) : 0;
              bar.value = String((i + (p.phase === 'shoot' ? 0.1 + 0.9 * clamp01(frac) : 0.1 * ((p.group ?? 0) + 1) / (p.groups || 1))) / list.length);
              status.textContent = p.phase === 'shoot'
                ? t('{name}: ilerlemeli çözüm — {shots} atış, ateşlenmemiş akı %{pct}', { name: room.name, shots: p.shots, pct: fmtN(100 * p.unshot, 2) })
                : t('{name}: yamalarda doğrudan bileşen (grup {g}/{n})', { name: room.name, g: (p.group ?? 0) + 1, n: p.groups || 1 });
            },
          });
          m.set(String(room.id), sol);
        }
        bar.value = '1';
        status.textContent = tn('{n} oda çözüldü ({mode}). Sonuçlar projeye (.vcad) kaydedilir; YUZEYHESAP\'ta “Dolaylı bileşen” ile hesap yüzeylerine eklenir.', list.length, { mode: getSolver().mode === 'worker' ? t('arka plan işlemi') : t('ana işlem') });
        doc.dirty = true;
        save();
      } catch (err) {
        status.textContent = err.name === 'AbortError' ? t('İptal edildi') : t('Hata: {message}', { message: err.message });
        status.className = err.name === 'AbortError' ? 'muted' : 'bad';
      } finally {
        busy = false; job = null; btnRun.disabled = false; btnCancel.disabled = true;
        render();
      }
    };
    const applySurfaces = () => {
      const lc = extData('lightcalc', {});
      lc.params = lc.params || {};
      lc.params.indirect = true;
      save();
      resolve(true); close();
      getHost().editor.run('calcsurfrun');
    };
    const write = () => {
      const m = solMap(doc);
      if (!m.size) { H.toast(t('Yazılacak çözüm yok'), true); return; }
      const toM = (H.unitMm?.() || 1000) / 1000;
      const th = (+P.textH > 0 ? +P.textH : 0.12) / toM;
      const groups = [];
      for (const sol of m.values()) {
        const k = kindSummary(sol);
        const [x, y] = topLeft(sol.room.ring);
        const text = tOut('{room} — radyozite: tavan Em {ec} lx, duvar Em {ew} lx, döşeme Em {ef} lx (dolaylı {ei}), MF {mf}', { room: sol.room.name, ec: fmt0O(k.ceiling?.E), ew: fmt0O(k.wall?.E), ef: fmt0O(k.floor?.E), ei: fmt0O(k.floor?.Eind), mf: fmtNO(sol.MF, 2) });
        groups.push({ keys: [resultKey('radyo', String(sol.room.id))], ents: [{ type: 'MTEXT', layer: LAYER, colorIndex: 256, insertionPoint: { x: x / toM, y: y / toM + th * 2.4, z: 0 }, textHeight: th, rectWidth: 0, attachmentPoint: 7, rotation: 0, lineSpacing: 1, styleName: 'Standard', text }] });
      }
      if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffaa00');
      const { removed } = writeResults(doc, t('Radyozite özeti ({n})', { n: groups.length }), groups);
      H.renderLayers?.();
      H.toast(tn('{n} özet {layer} katmanına yazıldı', groups.length, { layer: LAYER }) + replacedNote(removed));
    };
    f.append(h('h2', {}, t('Radyozite — dolaylı bileşen (ilerlemeli iyileştirme)')), g, bar, status, out,
      h('p', { class: 'note' }, ASSUME.map((a) => t(a)).join(' ')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { job?.cancel(); save(); resolve(null); close(); } }, t('Kapat')),
        btnCancel, btnWrite, btnSurf, btnRun));
    render();
  });
});
registerMenuItem({ label: t('Radyozite — dolaylı bileşen (oda yüzeyleri, UF, hesap yüzeyleri)…'), kbd: 'RADYOZITE', run: () => getHost().editor.run('radiosity') });

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
function areaOf(r) { let a = 0; for (let i = 0; i < r.length; i += 2) { const j = (i + 2) % r.length; a += (r[i] - r[0]) * (r[j + 1] - r[1]) - (r[j] - r[0]) * (r[i + 1] - r[1]); } return a / 2; }

// test / iç kullanım
export const _internal = { solMap, validSolutions, staleReason, groupScene, hostInsert, mfNow, store, surfLabel, hasValid, reportEngineState };
