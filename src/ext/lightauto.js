// Otomatik genel ve acil armatür yerleşimi + EN 50172 belgeleri + TR yangın yönetmeliği acil aydınlatma profili (Dalga 3A).
// Saf hesap: src/light/autolayout.js, src/light/emerg-auto.js, src/light/emerg-doc.js · Belge: docs/features/lightauto.md
//   ARMYERLES, ARMYERLEŞ, ARMATURYERLES / LIGHTLAYOUT, AUTOLUM   seçili oda (ODA) ya da kapalı polyline'lara lümen yöntemi +
//                                                                  SHR sınırlı ızgara + doğrudan hesapla doğrulanmış yerleşim
//   ACILYERLES, ACİLYERLEŞ, ACILYERLESTIR / EMLAYOUT, EMAUTO      etiketli kaçış yolları, vurgu noktaları, oda kapıları ve
//                                                                  anti-panik alanlarına açgözlü acil armatür yerleşimi; EN 1838
//                                                                  denetimi (src/light/emergency.js) bulgu kalmayana dek
//   ACILBELGE, ACİLBELGE / EMDOC                                   EN 50172 belge paketi (PDF: armatür listesi, özerklik ve test
//                                                                  profili, test kayıt defteri); TR / EN 50172 profil doğrulaması
//   ACILTESTKAYIT, ACİLTESTKAYIT / EMTESTLOG                       test kayıt defterine sonuç ekler
// Kalıcılık: belge ayarları, test kayıtları ve kullanıcı profilleri .vcad belge verisinde (registerNativeHook 'lightauto').
// Yerleştirilen armatürler INSERT'tir: genel armatürde _illum (tip, montaj kotu), acil armatürde _acil {k:'lum', ad: gerekçe}
// ve _illum; ikisinde de _lauto ('g' / 'e') — üçü de DXF 2004 VOLTCAD XDATA'sında taşınır.
// Rapor kaynakları (registerReportSource): acil_armaturler, acil_test_defteri, acil_ozerklik — şablonlar forms/emergency/*.vform.
import { newItemId } from '../itemid.js';
import { typePower } from './lightenergy.js';
import { lightSrc, lightStale } from './photometry.js';
import { insXY } from '../ocs.js';
import { flatToWorld } from '../geometry.js';
import {
  registry, registerCommand, registerAction, registerMenuItem, registerNativeHook, registerXdataField, registerReportSource, getHost, extData, getRooms,
} from '../ext-api.js';
import * as EMX from './emergency.js';
import { reportContext, state as reportsState } from './reports.js';
import { typesFromLibrary } from '../light/phfile.js';
import { buildRoom, cleanRingInfo, walls, ringCentroid, signedArea } from '../light/room.js';
import { getAttr, symbolInfo, writePower } from '../electrical.js';
import { textSpot, textBox } from '../light/textspot.js';
import { autoLayout, sampleGeneralType, layoutSummary, AUTO_DEFAULTS, SAMPLE_LABEL } from '../light/autolayout.js';
import { placeEmergency, placementSummary, project, routeFrame, REASONS } from '../light/emerg-auto.js';
import { tOut, t, tn, decimalSep, getOutLang, parseNum, tc } from '../i18n.js';
import { tData } from '../i18n-data.js';
import {
  DEFAULT_EN50172, DEFAULT_TR, parseProfileJson, markVerified, validateProfile, usageOptions, requiredDuration, batterySizing, testPlan,
  sanitizeRecord, reportSources, RESULTS, isoDate, parseDate,
} from '../light/emerg-doc.js';
import { parseVform, composeBook, bookPdf } from '../reports.js';
import { fieldEnv } from '../fields.js';
import { ensureSymbolBlock } from '../symbols.js';
import { bulgePts } from '../geometry.js';
import { validUid } from '../uid.js';
import { pozitif, sayi } from '../karar.js';
import { isEmergencyOnly } from '../light/emergonly.js';
import { hashStr } from '../light/scenes.js';
import { symText } from '../symtext.js';

export const KEY = 'lightauto';
export const GEN_LAYER = 'E-AYDINLATMA';
export const EM_LAYER = 'E-ACIL';
export const HESAP_LAYER = 'E-HESAP';
const SAMPLE_GEN = 'GENEL-ORNEK';
const SAMPLE_EM = 'ACIL-ORNEK';

/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir) */
export const DEFAULTS = Object.freeze({
  // ARMYERLES
  E: 500, U0min: 0.6, MF: 0.8, shrMax: 1.5, H: 3, wp: 0.85, susp: 0, UF: '', phi: '', P: '', type: '', sampleFlux: 4000, sym: 'VC_ARMATUR_PANEL', size: 0.6, replace: true, indirect: true,
  // ACILYERLES
  emH: '', turnDeg: 30, ends: false, doors: true, doorDist: 3, emSym: 'VC_ACIL_AYD', emSize: 0.6, emType: '',
  // ACILBELGE
  use: 'genel', start: '', years: 1, central: false, U: 24, lumW: 3, eta: '', DoD: '', aging: '',
});

// ---------------------------------------------------------------- belge durumu (.vcad)

const states = new WeakMap();
/** {params, records: [], profiles: {en: obj|null, tr: obj|null}, last: {layout?, emerg?}, labels: {özet yazısı UID'si: {src, room}}} */
export function docState(doc) {
  if (!doc || typeof doc !== 'object') return { params: { ...DEFAULTS }, records: [], profiles: { en: null, tr: null }, last: {} };
  let s = states.get(doc);
  if (!s) { s = { params: { ...DEFAULTS }, records: [], profiles: { en: null, tr: null }, last: {}, labels: {} }; states.set(doc, s); }
  return s;
}
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
const markDirty = (doc) => { if (doc && typeof doc === 'object') doc.dirty = true; };

function cleanParams(p) {
  const out = { ...DEFAULTS };
  if (!p || typeof p !== 'object') return out;
  for (const k of Object.keys(DEFAULTS)) {
    if (!(k in p)) continue;
    const d = DEFAULTS[k], v = p[k];
    if (typeof d === 'boolean') out[k] = !!v;
    else if (typeof d === 'number') { const n = sayi(v); if (n != null && n >= 0) out[k] = n; } // boş alan 0 değildir: varsayılan kalır
    else if (['UF', 'phi', 'P', 'emH', 'eta', 'DoD', 'aging'].includes(k)) { const n = +v; out[k] = v === '' || v == null || !(n > 0) ? '' : n; }
    else out[k] = String(v ?? '').slice(0, 120);
  }
  if (!(out.MF > 0 && out.MF <= 1)) out.MF = DEFAULTS.MF;
  if (!(out.U0min >= 0 && out.U0min <= 1)) out.U0min = DEFAULTS.U0min;
  if (!(out.shrMax > 0)) out.shrMax = DEFAULTS.shrMax;
  out.years = Math.max(1, Math.min(10, Math.round(out.years || 1)));
  if (out.start && !parseDate(out.start)) out.start = '';
  return out;
}
export function saveNative(doc) {
  if (!states.has(doc)) return undefined;
  const s = docState(doc);
  const changed = Object.keys(DEFAULTS).some((k) => s.params[k] !== DEFAULTS[k]);
  const live = new Set(modelEnts(doc).map(([, e]) => e.uid)), labels = Object.entries(s.labels || {}).filter(([u]) => live.has(u));
  if (!changed && !s.records.length && !s.profiles.en && !s.profiles.tr && !labels.length) return undefined;
  return { ...(labels.length ? { labels: JSON.parse(JSON.stringify(Object.fromEntries(labels))) } : {}), v: 1, params: { ...s.params }, records: s.records.map((r) => ({ ...r })), profiles: JSON.parse(JSON.stringify(s.profiles)) };
}
export function loadNative(doc, data) {
  const s = docState(doc);
  s.params = cleanParams(data?.params);
  s.records = (Array.isArray(data?.records) ? data.records : []).slice(0, 200000).map(sanitizeRecord).filter(Boolean);
  s.profiles = { en: null, tr: null };
  if (data?.profiles?.en && !validateProfile(data.profiles.en, 'en').length) s.profiles.en = data.profiles.en;
  if (data?.profiles?.tr && !validateProfile(data.profiles.tr, 'tr').length) s.profiles.tr = data.profiles.tr;
  s.last = {};
  s.labels = {};
  for (const [u, x] of Object.entries(data?.labels || {})) if (validUid(u) && Array.isArray(x?.src?.u) && x.src.fp) s.labels[u] = x;
}
const roomKey = (r) => [r.H, r.wp, r.susp || 0].map((v) => +(+v).toFixed(4)).join('/');
/**
 * Yazının dayandığı armatürlerin yeri ve sembolü, bir de odadaki armatür kümesi: fotometri dosyası olmayan projede lightSrc'nin
 * ışık parmak izi boştur, taşınan armatür yalnız buradan anlaşılır. Kaynaktaki armatürün kendi verisi de (atanan tip, kot, dizi)
 * ize girer; AYD onu boş yazdığından eski kayıtların izi değişmez. ownOnly: odadaki başka armatürler sayılmaz.
 */
function lumGeo(doc, src, ownOnly = false) {
  const U = new Set(src.u), ents = modelEnts(doc).map(([, e]) => e), toM = toMOf(), r = (v) => +(+v * toM).toFixed(4);
  const room = src.r ? ents.find((e) => e.uid === src.r && isClosedPoly(e)) : null, ring = room ? ringOf(room, toM) : src.g || null;
  const list = ents.filter((e) => e.type === 'INSERT' && (U.has(e.uid) || (!ownOnly && ring && symbolInfo(e.name)?.cat === 'aydinlatma' && !isEmergencyOnly(e) && insideRingFlat(insXY(e)[0] * toM, insXY(e)[1] * toM, ring))));
  const own = (e) => { const n = (e.columnCount || 1) * (e.rowCount || 1), z = r(e.insertionPoint.z || 0); return U.has(e.uid) && (e._illum || z || n > 1) ? [JSON.stringify(e._illum || 0), z, n] : []; };
  return hashStr(JSON.stringify(list.map((e) => [e.name, ...insXY(e).map(r), ...own(e)].join()).sort()));
}
/** AYD'nin koyduğu armatüre sonradan eklenen veri (devre, tip, katalog, kontrol grubu …); yeni konmuş armatürde '' */
function lumExtras(doc, e) {
  const x = (e.attribs || []).map((a) => [a.tag, getAttr(e, a.tag)]).filter(([, v]) => v);
  for (const f of registry.xdataFields) if (f.get && !f.items && f.key !== '_uid') { let v; try { v = f.get(e, doc); } catch { v = '?'; } if (v) x.push([f.key, v]); }
  if (e._circuit) x.push(['_circuit', e._circuit]);
  if (e.layer !== GEN_LAYER) x.push(['layer', e.layer]);
  const n = (e.columnCount || 1) * (e.rowCount || 1); if (n > 1) x.push(['n', n]);
  return x.length ? hashStr(JSON.stringify(x)) : '';
}
/** Armatürün AYD'den sonra değişip değişmediği: [sembol, yer / duruş / boy, ek veri] */
function lumMark(doc, e, toM) {
  const r = (v) => +(+v || 0).toFixed(4);
  return [e.name, [...insXY(e).map((v) => r(v * toM)), r((e.insertionPoint.z || 0) * toM), r(e.rotation), r((e.xScale ?? 1) * toM), r((e.yScale ?? 1) * toM)].join(), lumExtras(doc, e)];
}
/** Oda içine tıklanarak bulunan halka çizimdeki bir kapalı çizginin kendisiyse onun kimliği: köşeleri aynı (başlangıç ve yön farklı olabilir) */
function ringOwner(doc, ring) {
  const key = (r) => { const p = new Set(); for (let i = 0; i + 1 < r.length; i += 2) p.add(`${(+r[i]).toFixed(3)},${(+r[i + 1]).toFixed(3)}`); return [...p].sort().join(' '); }, want = key(ring);
  return modelEnts(doc).find(([, e]) => isClosedPoly(e) && e.uid && key(ringOf(e, 1)) === want)?.[1].uid || null;
}
/** AYD (lümen yöntemi, src/main.js) özet yazısının kaynağını saklar; ring: çizim biriminde oda halkası, ring.uid: oda çizim nesnesiyse */
export function recordLabel(doc, textId, lumIds, ring, { cmd, name = '' } = {}) {
  const e = doc.items.get(textId)?.e, src = e && lightSrc(extData('photometry', {}).params || {}, lumIds, [...ring], ring.uid || ringOwner(doc, ring), doc);
  if (!src) return false;
  const toM = toMOf(), lum = Object.fromEntries(lumIds.map((id) => doc.items.get(id)?.e).filter((x) => x?.uid).map((x) => [x.uid, lumMark(doc, x, toM)]));
  docState(doc).labels[e.uid] = { cmd, src, geo: lumGeo(doc, src), room: null, name, lum, txt: hashStr(e.text) };
  return true;
}
registry.lightLabel = recordLabel;
/**
 * AYD'nin aynı odadaki önceki yerleşimi: aynı oda nesnesi ya da (duvarlardan bulunan, biraz değişmiş halkada) armatürlerinin çoğu bu
 * odada ve alanı en çok iki kat farklı olan. Kullanıcının devreye atadığı, tipini / yerini değiştirdiği armatür silinmez.
 * @param {number[]} ring çizim biriminde oda halkası @returns {{changes: object[], n: number, kept: string[]}|null} n: silinecek armatür; kept: korunanların adı ve nedeni
 */
export function previousAyd(doc, ring) {
  const labels = docState(doc).labels || {}, toM = toMOf(), uid = ring.uid || ringOwner(doc, ring), ringM = [...ring].map((v) => v * toM), area = (r) => Math.abs(signedArea(r)), A = area(ringM);
  const ents = modelEnts(doc), byUid = new Map(ents.filter(([, e]) => e.uid).map((x) => [x[1].uid, x])), inside = ([, e]) => insideRingFlat(insXY(e)[0] * toM, insXY(e)[1] * toM, ringM);
  const changes = [], kept = [], gone = (id, e) => changes.push({ id, before: structuredClone(e), after: null });
  let found = false, n = 0;
  for (const [id, e] of ents) {
    const x = labels[e.uid];
    if (x?.cmd !== 'AYD' || e.type !== 'MTEXT') continue;
    const lums = x.src.u.map((u) => byUid.get(u)).filter((q) => q?.[1].type === 'INSERT');
    if (!(uid && x.src.r === uid)) {
      const room = x.src.r ? byUid.get(x.src.r)?.[1] : null, old = room && isClosedPoly(room) ? area(ringOf(room, toM)) : x.src.g ? area(x.src.g) : null;
      const pts = [...lums, [id, e]];
      if ((old != null && !(Math.min(old, A) >= 0.5 * Math.max(old, A))) || !(pts.filter(inside).length * 2 > pts.length)) continue;
    }
    found = true;
    // rc.6 kaydında armatür başına iz yoktur: bütünün izi tutuyorsa hiçbiri değişmemiştir
    const same = !x.lum && [lumGeo(doc, x.src), lumGeo(doc, x.src, true)].includes(x.geo);
    for (const [lid, l] of lums) {
      const m = lumMark(doc, l, toM), o = x.lum?.[l.uid], pano = getAttr(l, 'PANO'), devre = getAttr(l, 'DEVRE');
      const why = pano || devre ? t('devreye atanmış: {v}', { v: [pano, devre].filter(Boolean).join('/') }) : doc.isLocked({ e: l }) ? t('kilitli katman')
        : l._illum?.t || (o && o[0] !== m[0]) ? t('tipi değiştirilmiş') : o ? (o[1] !== m[1] ? t('yeri değiştirilmiş') : o[2] !== m[2] ? t('verisi değiştirilmiş') : '')
          : m[2] ? t('verisi değiştirilmiş') : same ? '' : t('değişip değişmediği bilinmiyor');
      if (why) kept.push(`${symText(l.name)} (${why})`); else { gone(lid, l); n++; }
    }
    if (doc.isLocked({ e }) || (x.txt && x.txt !== hashStr(e.text))) kept.push(`${t('özet yazısı')} (${doc.isLocked({ e }) ? t('kilitli katman') : t('verisi değiştirilmiş')})`); else gone(id, e);
  }
  return found ? { changes, n, kept } : null;
}
registry.lightPrev = previousAyd;
/** ARMYERLES ve AYD özet yazılarından çizimin şimdiki armatürlerine / odasına uymayanlar: [{uid, name, why}]; why '' : eski sürümün kaydı olmayan özet yazısı, güncelliği bilinemez */
export function staleLabels(doc) {
  const labels = docState(doc).labels || {}, out = [];
  let rooms = null;
  for (const [, e] of modelEnts(doc)) {
    const x = labels[e.uid];
    if (!x && e[FLAG] === 'g' && e.type === 'MTEXT') out.push({ uid: e.uid, name: String(e.text || '').split('\\P')[0].slice(0, 80), why: '' });
    if (!x || (e[FLAG] !== 'g' && !x.cmd) || e.type !== 'MTEXT') continue;
    let why = lightStale(x.src, doc, t, x.cmd === 'AYD'); // AYD akıyı pencereden alır: fotometri tipi yüklenmesi sonucunu değiştirmez
    if (!why && x.geo && x.geo !== lumGeo(doc, x.src)) why = t('armatürler değişti');
    if (!why && x.room) {
      if (!rooms) { try { rooms = getRooms({ doc }); } catch { rooms = []; } }
      const r = rooms.find((q) => String(q.id) === x.src.r);
      if (r && roomKey(r) !== x.room) why = t('oda yüksekliği ya da çalışma düzlemi değişti');
    }
    if (why) out.push({ ...(x.cmd ? { cmd: x.cmd } : {}), uid: e.uid, name: x.name || '', why });
  }
  return out;
}
registerNativeHook({ key: KEY, save: (doc) => saveNative(doc), load: (doc, data) => loadNative(doc, data) });

/** Etkin profiller (kullanıcı profili varsa o; yoksa gömülü, doğrulanmamış) */
export const profilesOf = (doc) => { const s = docState(doc); return { en: s.profiles.en || DEFAULT_EN50172, tr: s.profiles.tr || DEFAULT_TR }; };
/** Kullanıcı profili (JSON metni) yükler → {ok, errors} */
export function setUserProfile(doc, kind, text) {
  const { profile, errors } = parseProfileJson(text, kind);
  if (!profile) return { ok: false, errors };
  docState(doc).profiles[kind] = profile;
  markDirty(doc);
  return { ok: true, errors: [] };
}
/** "Kullanıcı doğruladı" işareti (profil + satırlar) */
export function setVerified(doc, kind, ok) {
  const s = docState(doc);
  const cur = s.profiles[kind] || (kind === 'en' ? DEFAULT_EN50172 : DEFAULT_TR);
  s.profiles[kind] = markVerified(cur, ok);
  markDirty(doc);
  return s.profiles[kind];
}
export function resetProfile(doc, kind) { docState(doc).profiles[kind] = null; markDirty(doc); }

// ---------------------------------------------------------------- nesne işareti (_lauto) ve yardımcılar

/** Yerleşim sahiplik işareti: 'g' genel (ARMYERLES), 'e' acil (ACILYERLES). Yeniden yerleşimde yalnız bunlar silinir. */
export const FLAG = '_lauto';
registerXdataField({
  key: FLAG, label: t('Otomatik armatür yerleşimi (ARMYERLES / ACILYERLES)'),
  get: (e) => (e?.[FLAG] === 'g' || e?.[FLAG] === 'e' ? e[FLAG] : undefined),
  set: (e, v) => { if (v === 'g' || v === 'e') e[FLAG] = v; },
});

const toMOf = (H = getHost()) => { const u = +H?.unitMm?.(); return u > 0 ? u / 1000 : 0.001; };
const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const isLineish = (e) => e?.type === 'LINE' || (isPoly(e) && (e.vertices?.length || 0) >= 2);
const modelEnts = (doc) => (doc?.order || []).map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
const say = (ed, m, bad = false) => ed?.app?.message?.(m, bad);
const fmt = (v, d = 2, lang) => (Number.isFinite(+v) ? (+v).toFixed(d).replace('.', decimalSep(lang)) : '—');
/** Çizime yazılan sayılar: belge çıktı dili */
const fmtO = (v, d = 2) => fmt(v, d, getOutLang());
/** Belgede kullanılmayan nesne kimliği */
function allocId(doc) { let id; do id = newItemId(); while (doc.items.has(id)); return id; }
function ensureLayer(doc, name, color) { if (!doc.layers?.has?.(name)) doc.addLayer?.(name, color); }
/** Kapalı polyline → dünya halkası (m, düz dizi) */
function ringOf(e, toM) {
  const r = bulgePts(e.vertices || [], true);
  return flatToWorld(e, r).map((v) => v * toM);
}
const rotPt = (x, y, cx, cy, a) => { const c = Math.cos(a), s = Math.sin(a); return [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]; };
/** En uzun kenarın açısı (rad, (−π/2, π/2]) */
function mainAngle(ring) {
  let best = 0, a = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length, dx = ring[j] - ring[i], dy = ring[j + 1] - ring[i + 1], L = Math.hypot(dx, dy);
    if (L > best) { best = L; a = Math.atan2(dy, dx); }
  }
  a = ((a % Math.PI) + Math.PI) % Math.PI;
  if (a > Math.PI / 2) a -= Math.PI;
  return a;
}

// ---------------------------------------------------------------- ARMYERLES

/** Genel armatür tipleri: fotometri kütüphanesi (FOTOMETRİ) + kurgusal örnek */
export function generalTypes(doc, P = docState(doc).params) {
  let base = [], errors = [];
  try { const ph = extData('photometry', {}); if (ph?.types?.length) ({ types: base, errors } = typesFromLibrary(ph)); } catch (err) { errors = [err.message]; }
  return { types: [...base.filter((t) => t.id !== SAMPLE_GEN), sampleGeneralType(+P.sampleFlux || 4000, SAMPLE_GEN, { P: +P.P || 36 })], errors, real: base.length };
}

/**
 * Hedef odalar: seçimdeki kapalı polyline'lar. ODA ile tanımlanmış oda ise oda modeli (H, wp, ρ, açıklıklar) kullanılır;
 * değilse parametrelerden (H, wp, sarkma) oda kurulur.
 * @returns {{id, e, room, def: boolean}[]} def: oda parametrelerden (H, wp, sarkma) kuruldu
 */
export function targetRooms(doc, ids, P, toM) {
  let provided = [];
  try { provided = getRooms({ doc }); } catch { provided = []; }
  const out = [];
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!isClosedPoly(e)) continue;
    const key = String(e.uid ?? id);
    let room = provided.find((r) => r && String(r.id) === key) || null;
    if (!room) {
      const { ring } = cleanRingInfo(ringOf(e, toM));
      room = buildRoom({ ring, def: { H: +P.H, wp: +P.wp, su: +P.susp, mf: +P.MF, n: e._room?.n }, id: key }).room;
    }
    out.push({ id, e, room, def: !provided.includes(room) });
  }
  return out;
}

/** Odanın ana eksenine döndürülmüş kopyası (ızgara oda kenarlarına paralel olsun); açı küçükse odanın kendisi */
function alignedRoom(room) {
  const a = mainAngle(room.ring);
  if (Math.abs(a) < 0.5 * (Math.PI / 180)) return { room, a: 0, back: (p) => p };
  const [cx, cy] = ringCentroid(room.ring);
  const ring = [];
  for (let i = 0; i < room.ring.length; i += 2) ring.push(...rotPt(room.ring[i], room.ring[i + 1], cx, cy, -a));
  const r2 = buildRoom({ ring, def: { H: room.H, wp: room.wp, su: room.susp, zf: room.zF, mf: room.MF, rc: room.rho.ceil, rw: room.rho.wall, rf: room.rho.floor, n: room.name }, id: room.id }).room;
  return { room: r2, a, back: ([x, y]) => rotPt(x, y, cx, cy, a) };
}

/**
 * ARMYERLES çekirdeği (diyalogsuz). Seçili odalara yerleşimi hesaplar; place: true ise armatürleri TEK commit'te ekler
 * (replace: önceki ARMYERLES armatürleri aynı commit'te silinir).
 * @returns {{rows: {id, room, res, err}[], placed:number, removed:number}}
 */
export function cmdLayout(ed, ids, o = {}) {
  const H = getHost();
  const doc = ed?.doc || modelDoc(H);
  const st = docState(doc);
  // boş alan 0 sayılmaz, sessizce varsayılana da dönmez: değer istenir (st.params değişmeden)
  const ham = { ...st.params, ...o }, toM = toMOf(H);
  const bosMu = (L) => { const b = L.filter(([k]) => sayi(ham[k]) == null).map(([, ad]) => ad); if (b.length) throw new Error(t('Boş bırakılamaz: {list} — değer girin (0 yazılabilir)', { list: b.join(', ') })); };
  bosMu([['E', t('Hedef Ē [lx]')], ['U0min', t('En küçük Uo')], ['MF', t('Bakım faktörü MF')], ['shrMax', t('SHR_max (üretici değeri)')]]);
  if (targetRooms(doc, ids, cleanParams(ham), toM).some((r) => r.def)) bosMu([['H', t('Oda yüksekliği H [m] (ODA yoksa)')], ['wp', t('Çalışma düzlemi [m] (ODA yoksa)')], ['susp', t('Sarkma [m] (ODA yoksa)')]]);
  const P = Object.assign(st.params, cleanParams(ham));
  const { types } = generalTypes(doc, P);
  const type = types.find((t) => t.id === (o.type ?? P.type)) || types.find((t) => t.id === SAMPLE_GEN);
  const rooms = targetRooms(doc, ids, P, toM);
  if (!rooms.length) throw new Error(t('Seçimde oda (kapalı polyline) yok'));
  const rows = rooms.map(({ id, e, room }) => {
    try {
      const al = alignedRoom(room);
      const res = autoLayout(al.room, { type, E: P.E, U0min: P.U0min, MF: P.MF, shrMax: P.shrMax, UF: P.UF || null, phi: P.phi || null, P: P.P || type.P || typePower(type) || 0, indirect: P.indirect });
      if (!res.points.length) throw new Error(t('Odaya armatür yerleştirilemedi'));
      return { id, e, room, res, a: al.a, world: res.points.map(al.back) };
    } catch (err) { return { id, e, room, err: err.message }; }
  });
  let placed = 0, removed = 0, others = 0, unwired = 0; // others: odada kalan başka armatürler; unwired: devre ataması silinen eski armatürler
  if (o.place) {
    const changes = [];
    const ok = rows.filter((r) => r.res);
    for (const [, e] of modelEnts(doc)) {
      if (e.type !== 'INSERT' || e.name === 'VC_ACIL_AYD' || symbolInfo(e.name)?.cat !== 'aydinlatma' || e[FLAG] === 'e') continue;
      const [x, y] = insXY(e);
      if (!ok.some((r) => insideRingFlat(x * toM, y * toM, r.room.ring))) continue;
      if (!P.replace || e[FLAG] !== 'g') others += Math.max(1, e.columnCount || 1) * Math.max(1, e.rowCount || 1); else if (getAttr(e, 'PANO') && getAttr(e, 'DEVRE')) unwired++;
    }
    if (P.replace) {
      for (const [id, e] of modelEnts(doc)) {
        if (e[FLAG] !== 'g' || e.type !== 'INSERT') continue;
        const x = e.insertionPoint.x * toM, y = e.insertionPoint.y * toM;
        if (ok.some((r) => insideRingFlat(x, y, r.room.ring))) { changes.push({ id, before: structuredClone(e), after: null }); removed++; }
      }
    }
    ensureSymbolBlock(doc, P.sym);
    ensureLayer(doc, GEN_LAYER, '#ffff00');
    ensureLayer(doc, HESAP_LAYER, '#00ff7f');
    const sz = (+P.size || 0.6) / toM;
    for (const r of ok) {
      for (const [x, y] of r.world) {
        const ins = { type: 'INSERT', layer: GEN_LAYER, colorIndex: 256, name: P.sym, insertionPoint: { x: x / toM, y: y / toM, z: 0 }, xScale: sz, yScale: sz, zScale: sz, rotation: r.a, columnCount: 1, rowCount: 1, [FLAG]: 'g', _illum: { z: +r.res.z.toFixed(3) } };
        if (!type.sample) ins._illum.t = type.id;
        writePower(doc, [ins], P.P || (type.sample ? 0 : type.P || typePower(type))); // örnek tipin gücü kullanıcının girdisi değildir, yazılmaz
        changes.push({ id: allocId(doc), before: null, after: ins });
        placed++;
      }
      const v = r.res.verify;
      const text = [`ARMYERLES ${r.res.n} × ${r.res.typeId}${r.res.sample ? tOut(' (örnek)') : ''}`, tOut('Em={Em} lx (hedef {E})  Uo={U0}  UF={UF}  MF={MF}', { Em: fmtO(v.Em, 0), E: fmtO(r.res.E, 0), U0: fmtO(v.U0), UF: fmtO(r.res.UF, 2), MF: fmtO(r.res.MF) }), `SHR=${fmtO(r.res.shr)} ≤ ${fmtO(r.res.shrMax)}  ${r.res.Ptot > 0 ? fmtO(r.res.LPD, 1) : '—'} W/m²`].join('\\P');
      const [cx, cy] = textSpot(r.room.ring, ...textBox(text, 0.18)); // L biçimli odada da odanın içinde
      changes.push({ id: allocId(doc), before: null, after: {
        type: 'MTEXT', layer: HESAP_LAYER, colorIndex: 256, insertionPoint: { x: cx / toM, y: cy / toM, z: 0 }, textHeight: 0.18 / toM, rectWidth: 0, attachmentPoint: 5, rotation: 0, lineSpacing: 1, [FLAG]: 'g', text,
      } });
      if (P.replace) for (const [id, e] of modelEnts(doc)) if (e[FLAG] === 'g' && e.type === 'MTEXT' && insideRingFlat(e.insertionPoint.x * toM, e.insertionPoint.y * toM, r.room.ring) && !changes.some((c) => c.id === id)) changes.push({ id, before: structuredClone(e), after: null });
    }
    if (changes.length) doc.commit(t('Otomatik armatür yerleşimi ({placed})', { placed }), changes);
    // özet yazısının dayandığı armatürler ve oda: sonradan değişirse yazının eski kaldığı bildirilir (staleLabels)
    for (const r of ok) {
      const add = changes.filter((c) => c.after && !c.before), inR = (q) => insideRingFlat(q.x * toM, q.y * toM, r.room.ring);
      const label = add.find((c) => c.after.type === 'MTEXT' && c.after.text.includes(`× ${r.res.typeId}`) && inR(c.after.insertionPoint)), lum = add.filter((c) => c.after.type === 'INSERT' && inR(c.after.insertionPoint)).map((c) => c.id);
      const src = label && lightSrc(extData('photometry', {}).params || {}, lum, ringOf(r.e, 1), r.e.uid || null, doc);
      if (src) st.labels[doc.items.get(label.id).e.uid] = { src, room: r.e._room ? roomKey(r.room) : null, name: r.room.name };
    }
  }
  st.last.layout = { at: new Date().toISOString(), rows: rows.map((r) => ({ name: r.room.name, err: r.err || '', summary: r.res ? layoutSummary(r.res, fmt) : '', res: r.res ? { ...r.res, points: undefined } : null })) };
  return { rows, placed, removed, others, unwired, type };
}
function insideRingFlat(x, y, r) {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], yi = r[i + 1], xj = r[j], yj = r[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

// ---------------------------------------------------------------- ACILYERLES

/** Çizimdeki acil tasarım girdileri (m): etiketli kaçış yolları, anti-panik alanları, vurgu noktaları, oda kapıları */
export function emergencyInputs(doc, P = docState(doc).params, toM = toMOf()) {
  const routes = [], areas = [], points = [];
  for (const [id, e] of modelEnts(doc)) {
    const t = EMX.sanitizeTag(e._acil);
    if (!t) continue;
    const label = t.ad || `${EMX.tagKindOut(t.k)} #${id}`;
    const uid = validUid(e.uid) ? e.uid : null;
    if (t.k === 'route' && isLineish(e)) routes.push({ pts: toPairs(EMX.entityPts(e, isClosedPoly(e)), toM), width: t.w, label, uid });
    else if (t.k === 'antipanic' && isClosedPoly(e)) areas.push({ ring: EMX.entityPts(e, true).map((v) => v * toM), label, uid });
    else if (t.k === 'emphasis' && e.insertionPoint) points.push({ x: insXY(e)[0] * toM, y: insXY(e)[1] * toM, kind: t.t, az: t.az ?? (EMX.faceDir(e) * 180) / Math.PI, label, uid });
  }
  const doors = [];
  if (P.doors && routes.length) {
    let rooms = [];
    try { rooms = getRooms({ doc }); } catch { rooms = []; }
    const frames = routes.map((r) => routeFrame(r.pts));
    for (const room of rooms) for (const w of walls(room)) for (const o of w.openings) {
      if (o.kind !== 'door') continue;
      const m = o.offset + o.w / 2;
      const x = w.p0[0] + w.dir[0] * m, y = w.p0[1] + w.dir[1] * m;
      const d = Math.min(...frames.map((F) => project(F, x, y).d));
      if (d <= +P.doorDist && !points.some((p) => Math.hypot(p.x - x, p.y - y) < 0.5) && !doors.some((p) => Math.hypot(p.x - x, p.y - y) < 0.5)) {
        doors.push({ x, y, z: room.zF || 0, kind: 'cikis', label: `${room.name}: ${o.name || tOut('kapı')}` });
      }
    }
  }
  return { routes, areas, points: [...points, ...doors], doors };
}
const toPairs = (flat, k) => { const o = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i] * k, flat[i + 1] * k]); return o; };

/**
 * ACILYERLES çekirdeği (diyalogsuz). place: true ise armatürleri TEK commit'te ekler; sonra EN 1838 denetimi
 * (ext/emergency.js analyze) yeniden çalıştırılır.
 * @returns {{res, placed:number, check, type, inputs}}
 */
export function cmdEmergency(ed, o = {}) {
  const H = getHost();
  const doc = ed?.doc || modelDoc(H);
  const st = docState(doc);
  // o.type: acil tip kodu (genel ARMYERLES tipini değiştirmez)
  const P = Object.assign(st.params, cleanParams({ ...st.params, ...o, type: st.params.type, ...(o.type != null ? { emType: o.type } : {}) }));
  const EP = EMX.docState(doc).params;
  const toM = toMOf(H);
  const rules = EMX.activeRules(doc);
  const { types } = EMX.libraryTypes(doc);
  const tid = P.emType || EP.defType || SAMPLE_EM;
  const type = types.find((t) => t.id === tid) || types.find((t) => t.id === SAMPLE_EM);
  const inputs = emergencyInputs(doc, P, toM);
  if (!inputs.routes.length && !inputs.areas.length && !inputs.points.length) throw new Error(t('Etiketli kaçış yolu, anti-panik alanı ya da vurgu noktası yok — önce KACISYOLU / ANTIPANIK / VURGUNOKTA'));
  const { instances: existing } = EMX.emergencyInstances(doc, types, EP, toM);
  const h = +P.emH > 0 ? +P.emH : +EP.Hm || 2.8;
  const res = placeEmergency({
    routes: inputs.routes, points: inputs.points, areas: inputs.areas, type, h, MF: +EP.MF || 0.8, step: +EP.step || 0.5, rules, existing,
    turnDeg: P.turnDeg, ends: P.ends, measure: EP.equipMeasure || null,
  });
  let placed = 0, check = null;
  if (o.place && res.placed.length) {
    ensureSymbolBlock(doc, P.emSym);
    ensureLayer(doc, EM_LAYER, '#ff3030');
    const sz = (+P.emSize || 0.6) / toM;
    const changes = res.placed.map((p) => {
      const ins = {
        type: 'INSERT', layer: EM_LAYER, colorIndex: 256, name: P.emSym, insertionPoint: { x: p.x / toM, y: p.y / toM, z: 0 }, xScale: sz, yScale: sz, zScale: sz,
        rotation: rotAlong(inputs.routes, p), columnCount: 1, rowCount: 1, [FLAG]: 'e',
        _acil: EMX.sanitizeTag({ k: 'lum', ad: String(p.label || (REASONS[p.reason] ? tOut(REASONS[p.reason]) : '')).slice(0, 60) }) || { k: 'lum' }, _illum: { z: +p.z.toFixed(3) },
      };
      if (!type.sample) ins._illum.t = type.id;
      return { id: allocId(doc), before: null, after: ins };
    });
    doc.commit(t('Otomatik acil armatür yerleşimi ({length})', { length: changes.length }), changes);
    placed = changes.length;
  }
  if (o.place) { try { check = EMX.analyze(doc, { H }); } catch (err) { check = { error: err.message, findings: [] }; } }
  st.last.emerg = { at: new Date().toISOString(), summary: placementSummary(res, inputs.routes), placed, spacing: res.spacing, log: res.log };
  return { res, placed, check, type, inputs };
}
/** Armatürü en yakın kaçış yolu parçasına paralel döndürür */
function rotAlong(routes, p) {
  let best = null;
  for (const r of routes) {
    const P = r.pts;
    for (let i = 1; i < P.length; i++) {
      const d = EMX_segDist(p.x, p.y, P[i - 1][0], P[i - 1][1], P[i][0], P[i][1]);
      if (!best || d < best.d) best = { d, a: Math.atan2(P[i][1] - P[i - 1][1], P[i][0] - P[i - 1][0]) };
    }
  }
  return best && best.d < 3 ? best.a : 0;
}
function EMX_segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  const t = L2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L2)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// ---------------------------------------------------------------- ACILBELGE (EN 50172 belge paketi)

let FORM_RAW = {};
try { FORM_RAW = import.meta.glob('../../forms/emergency/*.vform', { query: '?raw', import: 'default', eager: true }); } catch { FORM_RAW = {}; }
/** Acil belge şablonları (sıra: armatür listesi, özerklik/profil, test defteri) */
export const FORMS = new Map();
const FORM_ORDER = ['acil-armatur-listesi', 'acil-ozerklik', 'acil-test-defteri'];
export function setForms(map) {
  FORMS.clear();
  const list = [];
  for (const [p, text] of Object.entries(map || {})) {
    const r = parseVform(text, { sources: SOURCES });
    if (!r.form || r.errors.length) { console.warn(`Acil belge şablonu ${p}: ${r.errors.join('; ')}`); continue; }
    list.push(r.form);
  }
  list.sort((a, b) => (FORM_ORDER.indexOf(a.id) + 1 || 99) - (FORM_ORDER.indexOf(b.id) + 1 || 99));
  for (const f of list) FORMS.set(f.id, f);
}

/** Belgenin acil belge verisi (rapor kaynakları ve PDF için) */
export function docData(doc, H = getHost()) {
  if (!doc?.items) return {};
  const st = docState(doc), P = st.params;
  const EP = EMX.docState(doc).params;
  const toM = toMOf(H);
  const { en, tr } = profilesOf(doc);
  const rules = EMX.activeRules(doc);
  let instances = [];
  try { instances = EMX.emergencyInstances(doc, EMX.libraryTypes(doc).types, EP, toM).instances; } catch { instances = []; }
  const byUid = new Map();
  for (const [, e] of modelEnts(doc)) if (validUid(e.uid) && e._acil?.k === 'lum' && e._acil.ad) byUid.set(e.uid, e._acil.ad);
  const req = requiredDuration({ en, tr, use: P.use, rules });
  const start = P.start || isoDate(parseDate(new Date()) || new Date());
  let plan = null;
  try { plan = testPlan({ start, years: P.years, central: P.central, durationMin: req.min, en }); } catch { plan = null; }
  let battery = null, batteryErr = '';
  if (P.central) {
    const eksik = [!instances.length && tOut('çizimde acil armatür yok'), pozitif(P.lumW) == null && tOut('armatür başına acil güç [W]'), pozitif(P.U) == null && tOut('akü gerilimi U [V]')].filter(Boolean);
    if (eksik.length) batteryErr = tOut('eksik ya da geçersiz: {list}', { list: eksik.join(', ') });
    else try { battery = batterySizing({ P: instances.length * (+P.lumW || 0), tMin: req.min, U: +P.U, eta: +P.eta || null, DoD: +P.DoD || null, aging: +P.aging || null }, en); } catch (err) { batteryErr = err.message; }
  }
  return { instances, reasons: byUid, plan, records: st.records, en, tr, use: P.use, rules, battery, batteryErr, central: P.central, requiredMin: req.min, req };
}

const SOURCES = reportSources((ctx) => docData(ctx?.doc || modelDoc()));
for (const [k, spec] of Object.entries(SOURCES)) registerReportSource(k, spec);
setForms(FORM_RAW);

/** Belge paketi kitabı ve PDF baytları */
export async function makeEmergencyBook(H = getHost(), { forms = null, data = null, title = null } = {}) {
  const doc = modelDoc(H);
  const list = forms || [...FORMS.values()];
  if (!list.length) throw new Error(t('Acil belge şablonu yok'));
  let ctx;
  try { ctx = reportContext(H); } catch { ctx = { doc, data: {}, project: { list: [] }, revisions: [], now: new Date() }; }
  ctx.lightauto = data || docData(doc, H);
  const book = composeBook(list, ctx, { sources: SOURCES });
  let base = null;
  try { base = fieldEnv.base?.() || null; } catch { base = null; }
  const bytes = await bookPdf(book, { base, title: title || tOut('Acil aydınlatma belgeleri (EN 50172)') });
  return { bytes, book, data: ctx.lightauto };
}
/** Şablonları rapor yöneticisine (proje şablonu) ekler → eklenen sayı */
export function installForms() {
  const st = reportsState();
  let n = 0;
  for (const f of FORMS.values()) { st.forms[f.id] = JSON.parse(JSON.stringify(f)); n++; }
  try { getHost()?.saveProject?.(); } catch { /* yok say */ }
  return n;
}
/** Test kaydı ekler → kayıt (geçersizse hata) */
export function addRecord(doc, rec) {
  const r = sanitizeRecord(rec);
  if (!r) throw new Error(t('Kayıt tarihi geçersiz (yyyy-aa-gg ya da gg.aa.yyyy)'));
  docState(doc).records.push(r);
  markDirty(doc);
  return r;
}

// ---------------------------------------------------------------- komutlar

function selIds(ed, pred) { return [...(ed?.sel || [])].filter((id) => pred(ed.doc.items.get(id)?.e)); }
function guard(ed, fn) {
  return Promise.resolve().then(fn).catch((err) => { console.error(err); say(ed, err.message, true); return null; });
}

registerCommand(['ARMYERLES', 'ARMYERLEŞ', 'ARMATURYERLES', 'ARMATÜRYERLEŞ', 'LIGHTLAYOUT', 'AUTOLUM'], 'la_layout');
registerAction('la_layout', (ed, app) => guard(ed, async () => {
  if (app?.inLayout) { say(ed, t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const ids = selIds(ed, isClosedPoly);
  if (!ids.length) { say(ed, t('Önce oda sınırlarını (kapalı polyline / ODA) seçin'), true); return; }
  await layoutDialog(ed, ids);
}), { needsSel: true });

registerCommand(['ACILYERLES', 'ACİLYERLEŞ', 'ACILYERLESTIR', 'ACİLYERLEŞTİR', 'EMLAYOUT', 'EMAUTO'], 'la_emerg');
registerAction('la_emerg', (ed, app) => guard(ed, async () => {
  if (app?.inLayout) { say(ed, t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  await emergDialog(ed);
}));

registerCommand(['ACILBELGE', 'ACİLBELGE', 'EMDOC', 'EMDOCS'], 'la_doc');
registerAction('la_doc', (ed) => guard(ed, () => docDialog(ed)));

registerCommand(['ACILTESTKAYIT', 'ACİLTESTKAYIT', 'EMTESTLOG'], 'la_testlog');
registerAction('la_testlog', (ed) => guard(ed, () => recordDialog(ed)));

registerMenuItem({ label: t('Otomatik armatür yerleşimi (lümen + SHR + doğrulama) — ARMYERLES'), kbd: 'ARMYERLES', run: () => getHost().editor.run('la_layout') });
registerMenuItem({ label: t('Otomatik acil armatür yerleşimi (EN 1838) — ACILYERLES'), kbd: 'ACILYERLES', run: () => getHost().editor.run('la_emerg') });
registerMenuItem({ label: t('Acil aydınlatma belgeleri (EN 50172, TR profili) — ACILBELGE'), kbd: 'ACILBELGE', run: () => getHost().editor.run('la_doc') });

// ---------------------------------------------------------------- diyaloglar

function grid(h, rows) {
  const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 250px 1fr' });
  for (const [label, el] of rows) g.append(h('label', {}, label), el);
  return g;
}
function inputFor(h, P, k, a = {}) {
  return h('input', { value: P[k] ?? '', ...a, oninput: (e) => { P[k] = parseInput(e.target.value, a.text); } });
}
/** Giriş kutusu değeri: metin alanı olduğu gibi (yalnız kırpılır); sayı alanında ondalık virgül → nokta */
export function parseInput(raw, text = false) {
  const v = String(raw ?? '').trim();
  if (text) return v;
  return v === '' ? '' : parseNum(v);
}
function selectFor(h, P, k, opts) {
  return h('select', { onchange: (e) => { P[k] = e.target.value; } }, ...Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: String(P[k]) === v }, l)));
}
function checkFor(h, P, k) { return h('input', { type: 'checkbox', checked: !!P[k], onchange: (e) => { P[k] = e.target.checked; } }); }

async function layoutDialog(ed, ids) {
  const H = getHost(), { h } = H;
  const doc = ed.doc;
  const P = docState(doc).params;
  const { types, errors } = generalTypes(doc, P);
  return H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const typeOpts = Object.fromEntries(types.map((t) => [t.id, `${t.id} — ${t.name}`]));
    if (!typeOpts[P.type]) P.type = types.find((t) => !t.sample)?.id || SAMPLE_GEN;
    let last = null;
    const show = (r) => out.replaceChildren(...r.rows.map((r) => r.err
          ? h('div', { class: 'bad' }, `${r.room.name}: ${r.err}`)
          : h('div', {}, h('b', {}, `${r.room.name}: `), layoutSummary(r.res, fmt), ...r.res.warnings.map((w) => h('div', { class: 'muted' }, `⚠ ${w}`)),
            h('div', { class: 'muted' }, tc('aydınlatma', 'Adımlar: {steps}', { steps: r.res.steps.map((s) => `${s.nx}×${s.ny} (${s.why}) Em ${fmt(s.Em, 0)} U0 ${fmt(s.U0)} ${s.ok ? '✓' : '✗'}`).join(' → ') })))));
    const calc = () => {
      try {
        last = cmdLayout(ed, ids, {});
        show(last);
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    const place = () => {
      try {
        const r = cmdLayout(ed, ids, { place: true });
        if (!r.placed) { show(r); return; } // hiçbir oda hesaplanamadı: neden pencerede kalır
        say(ed, tn('ARMYERLES: {n} armatür yerleştirildi{removed} — {rooms}', r.placed, { removed: r.removed ? tn(', {n} eski otomatik armatür kaldırıldı', r.removed) : '', rooms: r.rows.filter((x) => x.res).map((x) => `${x.room.name}: Em ${fmt(x.res.verify.Em, 0)} lx, U0 ${fmt(x.res.verify.U0)}`).join(' | ') }));
        if (r.others) H.toast?.(tn('ARMYERLES: odada {n} başka armatür duruyor; metraj ve devre gücü ikisini de sayar. Eskileri gerekmiyorsa silin.', r.others), true);
        if (r.unwired) H.toast?.(tn('ARMYERLES: kaldırılan {n} armatür devreye atanmıştı; yenilerini AUTODEVRE ile atayın ve pano cetvelini çizimden güncelleyin.', r.unwired), true);
        H.renderLayers?.();
        if (r.rows.some((x) => x.err)) { show(r); return; } // bazı odalar atlandı: nedenleri görülsün
        resolve(r); close();
      } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); }
    };
    f.append(h('h2', {}, tn('Otomatik armatür yerleşimi ({n} oda)', ids.length)),
      grid(h, [
        [t('Armatür tipi'), selectFor(h, P, 'type', typeOpts)], [t('Hedef Ē [lx]'), inputFor(h, P, 'E')], [t('En küçük Uo'), inputFor(h, P, 'U0min')],
        [t('Bakım faktörü MF'), inputFor(h, P, 'MF')], [t('SHR_max (üretici değeri)'), inputFor(h, P, 'shrMax')],
        [t('UF (boş: yaklaşık hesap)'), inputFor(h, P, 'UF')], [t('Lamba akısı Φ [lm] (boş: tipten)'), inputFor(h, P, 'phi')], [t('Armatür gücü [W]'), inputFor(h, P, 'P')],
        [t('Oda yüksekliği H [m] (ODA yoksa)'), inputFor(h, P, 'H')], [t('Çalışma düzlemi [m] (ODA yoksa)'), inputFor(h, P, 'wp')], [t('Sarkma [m] (ODA yoksa)'), inputFor(h, P, 'susp')],
        [t('Örnek tip akısı [lm]'), inputFor(h, P, 'sampleFlux')], [t('Sembol'), selectFor(h, P, 'sym', { VC_ARMATUR_PANEL: t('LED panel'), VC_ARMATUR_LINEER: t('Lineer'), VC_SPOT: t('Spot') })],
        [t('Sembol boyu [m]'), inputFor(h, P, 'size')], [t('Dolaylı bileşen (UF yaklaşığından)'), checkFor(h, P, 'indirect')], [t('Önceki otomatik yerleşimi değiştir'), checkFor(h, P, 'replace')],
      ]),
      out,
      ...errors.slice(0, 3).map((t) => h('div', { class: 'muted' }, `⚠ ${t}`)),
      h('p', { class: 'note' }, t('Yöntem: N = Ē·A/(Φ·UF·MF) → aralık ≤ SHR_max·hm, kenara yarım aralık → çalışma düzleminde doğrudan hesap (EN 12464-1 ızgarası ve 0,5 m kenar bandı) + düzgün dolaylı bileşen → gerekirse ±1 sıra/sütun. SHR_max armatür üreticisinin değeridir; varsayılan {shrMax} proje kabulüdür. {SAMPLE_LABEL} tip yalnız ön tasarım içindir.', { shrMax: AUTO_DEFAULTS.shrMax, SAMPLE_LABEL })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: place }, t('Yerleştir'))));
    calc();
  });
}

async function emergDialog(ed) {
  const H = getHost(), { h } = H;
  const doc = ed.doc;
  const P = docState(doc).params;
  const EP = EMX.docState(doc).params;
  const { types } = EMX.libraryTypes(doc);
  return H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const typeOpts = Object.fromEntries(types.map((t) => [t.id, `${t.id} — ${t.name}`]));
    if (!typeOpts[P.emType]) P.emType = EP.defType && typeOpts[EP.defType] ? EP.defType : SAMPLE_EM;
    const show = (r) => {
      const R = r.res;
      out.replaceChildren(h('div', {}, placementSummary(R, r.inputs.routes)),
        ...R.spacing.map((s) => h('div', { class: 'muted' }, t('{label} (w {width} m): S {S} m, uç Se {Se} m{weak}', { label: s.label || t('yol'), width: fmt(s.width), S: s.S ? fmt(s.S) : '—', Se: s.Se != null ? fmt(s.Se) : '—', weak: s.weak ? t(' — armatür yetersiz') : '' }))),
        R.Sa ? h('div', { class: 'muted' }, t('Anti-panik ızgarası Sa {Sa} m', { Sa: fmt(R.Sa) })) : '',
        r.inputs.doors.length ? h('div', { class: 'muted' }, tn('{n} oda kapısı çıkış noktası olarak eklendi', r.inputs.doors.length)) : '',
        ...R.findings.slice(0, 12).map((x) => h('div', { class: 'bad' }, `✗ ${x.message}`)),
        ...(R.unchecked || []).slice(0, 12).map((x) => h('div', { class: 'muted' }, `? ${x.message}`)),
        ...R.log.map((t) => h('div', { class: 'muted' }, `⚠ ${t}`)),
        r.check?.findings?.some((x) => x.severity === 'unchecked') ? h('div', { class: 'muted' }, tn('ACILDENETIM: {n} denetim kontrol edilemedi', r.check.findings.filter((x) => x.severity === 'unchecked').length)) : '',
        r.check?.error ? h('div', { class: 'bad' }, r.check.error) : '',
        r.check && !r.check.error ? h('div', { class: r.check.findings?.some((x) => x.severity === 'error') ? 'bad' : r.check.findings?.some((x) => x.severity === 'unchecked') ? '' : 'ok' }, tn('ACILDENETIM: {n} hata/uyarı', r.check.findings?.filter((x) => x.severity === 'error' || x.severity === 'warning').length ?? 0)) : '');
    };
    const run = (place) => { try { const r = cmdEmergency(ed, { place }); show(r); if (place) { say(ed, `ACILYERLES: ${placementSummary(r.res, r.inputs.routes)}`); H.renderLayers?.(); } return r; } catch (err) { out.replaceChildren(h('div', { class: 'bad' }, err.message)); return null; } };
    f.append(h('h2', {}, t('Otomatik acil armatür yerleşimi (EN 1838)')),
      grid(h, [
        [t('Acil armatür tipi'), selectFor(h, P, 'emType', typeOpts)], [t('Montaj yüksekliği [m] (boş: ACILTIP Hm)'), inputFor(h, P, 'emH')],
        [t('Yön değişimi açı eşiği [°]'), inputFor(h, P, 'turnDeg')], [t('Yol uçlarına armatür'), checkFor(h, P, 'ends')],
        [t('Oda kapılarını çıkış noktası say'), checkFor(h, P, 'doors')], [t('Kapı – yol en büyük uzaklık [m]'), inputFor(h, P, 'doorDist')],
        [t('Sembol boyu [m]'), inputFor(h, P, 'emSize')],
      ]),
      out,
      h('p', { class: 'note' }, t('Girdiler: KACISYOLU, ANTIPANIK ve VURGUNOKTA etiketleri, ODA kapıları. Yerleşim: zorunlu noktalar (≤ {dist} m) → aralık tablosu (S, Se; ikili arama) → doğrulama döngüsü bulgu kalmayana dek. Yalnız doğrudan bileşen (yansıma 0). Tasarım yardımıdır; yönetmelik, itfaiye onayı ve mühendis doğrulaması esastır.', { dist: EMX.activeRules(doc).vurgu?.mesafe_max_m ?? 2 })),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: () => run(false) }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const r = run(true); if (r) { resolve(r); } } }, t('Yerleştir'))));
    run(false);
  });
}

async function docDialog(ed) {
  const H = getHost(), { h } = H;
  const doc = ed?.doc || modelDoc(H);
  const P = docState(doc).params;
  if (!P.start) P.start = isoDate(parseDate(new Date()) || new Date());
  return H.openDlg((f, resolve, close) => {
    const out = h('div', { class: 'result' });
    const status = h('div', { class: 'muted' });
    const refresh = () => {
      const { en, tr } = profilesOf(doc);
      const d = docData(doc, H);
      status.textContent = t('EN 50172 profili: {version} — {en} · TR profili: {tr}', { version: tData(en.surum), en: en.kullanici_dogruladi ? t('kullanıcı doğruladı') : t('DOĞRULANMADI'), tr: tr.kullanici_dogruladi ? t('kullanıcı doğruladı') : t('DOĞRULANMADI') });
      out.replaceChildren(
        h('div', {}, t('Gerekli çalışma süresi: {min} dk (belirleyen: {src}{unverified})', { min: d.req.min, src: d.req.governing.src, unverified: d.req.governing.verified ? '' : t(', doğrulanmadı') })),
        h('div', {}, [tn('{n} acil armatür', d.instances.length), tn('{n} planlı test', d.plan ? d.plan.length : 0), tn('{n} kayıt', d.records.length)].join(' · ')),
        d.battery ? h('div', {}, t('Merkezi akü: ΣP {P} W → C ≈ {Ah} Ah ({U} V)', { P: fmt(d.battery.P, 1), Ah: fmt(d.battery.Ah, 1), U: d.battery.U })) : d.batteryErr ? h('div', { class: 'bad' }, t('Merkezi akü boyutlandırılamadı — {why}', { why: d.batteryErr })) : '');
    };
    const loadJson = (kind) => {
      const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
      i.onchange = async () => { const file = i.files?.[0]; if (!file) return; const r = setUserProfile(doc, kind, await file.text()); say(ed, r.ok ? t('Profil yüklendi') : t('Profil yüklenemedi: {errors}', { errors: r.errors.slice(0, 3).join('; ') }), !r.ok); refresh(); };
      i.click();
    };
    const pdf = async () => {
      H.busy?.(true, t('Acil aydınlatma belgeleri hazırlanıyor…'));
      try {
        const { bytes, book } = await makeEmergencyBook(H);
        const name = (H.app?.fileName || 'proje').replace(/\.[^.]+$/, '');
        if (await H.saveBlob(`${name}_acil_belgeler.pdf`, new Blob([bytes], { type: 'application/pdf' }), 'application/pdf', [{ name: 'PDF', extensions: ['pdf'] }]) === null) return;
        say(ed, tn('Acil aydınlatma belgeleri: {n} sayfa (armatür listesi, çalışma süresi/test profili, test kayıt defteri)', book.pageCount));
      } catch (err) { say(ed, err.message, true); } finally { H.busy?.(false); }
    };
    const chk = (kind) => { const cur = profilesOf(doc)[kind]; return h('input', { type: 'checkbox', checked: !!cur.kullanici_dogruladi, onchange: (e) => { setVerified(doc, kind, e.target.checked); refresh(); } }); };
    f.append(h('h2', {}, t('Acil aydınlatma belgeleri (EN 50172) ve TR profili')),
      grid(h, [
        [t('Bina kullanımı'), selectFor(h, P, 'use', Object.fromEntries(Object.entries(usageOptions(profilesOf(doc).en, profilesOf(doc).tr)).map(([k, v]) => [k, tData(v)])))],
        [t('Test çizelgesi başlangıcı (yyyy-aa-gg)'), inputFor(h, P, 'start', { text: true })], [t('Kaç yıl'), inputFor(h, P, 'years')],
        [t('Merkezi akü sistemi'), checkFor(h, P, 'central')], [t('Akü gerilimi U [V]'), inputFor(h, P, 'U')], [t('Armatür başına acil güç [W]'), inputFor(h, P, 'lumW')],
        [t('η / DoD / yaşlanma (boş: profil)'), h('span', {}, inputFor(h, P, 'eta', { style: 'width:60px' }), inputFor(h, P, 'DoD', { style: 'width:60px' }), inputFor(h, P, 'aging', { style: 'width:60px' }))],
        [t('EN 50172 profilini lisanslı nüshadan doğruladım'), chk('en')], [t('TR yangın yönetmeliği profilini doğruladım'), chk('tr')],
      ]),
      status, out,
      h('p', { class: 'note' }, t('Profil değerleri standart / yönetmelik metninden kopyalanmamıştır ve gömülü hâlleriyle DOĞRULANMAMIŞTIR. Yürürlükteki Binaların Yangından Korunması Hakkında Yönetmelik ve lisanslı TS EN 50172 / TS EN 1838 nüshasıyla doğrulayın ya da kendi JSON profilinizi yükleyin; profil .vcad dosyasında saklanır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => loadJson('tr') }, t('TR profili JSON…')),
        h('button', { class: 'btn', type: 'button', onclick: () => loadJson('en') }, t('EN 50172 profili JSON…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { resetProfile(doc, 'tr'); resetProfile(doc, 'en'); refresh(); } }, t('Varsayılan profiller')),
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('tr-yangin.json', JSON.stringify(profilesOf(doc).tr, null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('TR profilini indir')),
        h('button', { class: 'btn', type: 'button', onclick: () => recordDialog(ed).then(refresh) }, t('Test kaydı ekle…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { const n = installForms(); say(ed, t('{n} acil belge şablonu rapor yöneticisine (RAPORLAR) eklendi', { n })); } }, t('Rapor yöneticisine ekle')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { markDirty(doc); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { markDirty(doc); refresh(); pdf(); } }, t('PDF oluştur'))));
    refresh();
  });
}

async function recordDialog(ed) {
  const H = getHost(), { h } = H;
  const doc = ed?.doc || modelDoc(H);
  const d = { date: isoDate(parseDate(new Date()) || new Date()), kind: 'aylik', result: 'uygun', by: '', note: '' };
  const kinds = { ...Object.fromEntries((profilesOf(doc).en.testler || []).map((x) => [x.id, tData(x.ad)])), devreye: t('Devreye alma'), ariza: t('Arıza / onarım'), diger: t('Diğer') };
  return H.openDlg((f, resolve, close) => {
    f.append(h('h2', {}, t('Acil aydınlatma test kaydı')),
      grid(h, [
        [t('Tarih (yyyy-aa-gg)'), inputFor(h, d, 'date', { text: true })], [t('Test / olay'), selectFor(h, d, 'kind', kinds)], [t('Sonuç'), selectFor(h, d, 'result', RESULTS)],
        [t('Yapan'), inputFor(h, d, 'by', { text: true })], [t('Not / arıza'), inputFor(h, d, 'note', { text: true })],
      ]),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { try { const r = addRecord(doc, d); say(ed, t('Test kaydı eklendi: {date} {kind}', { date: r.date, kind: kinds[r.kind] || r.kind })); resolve(r); close(); } catch (err) { say(ed, err.message, true); } } }, t('Ekle'))));
  });
}

// test / iç kullanım
export const _internal = { cleanParams, alignedRoom, mainAngle, insideRingFlat, rotAlong, SOURCES };
