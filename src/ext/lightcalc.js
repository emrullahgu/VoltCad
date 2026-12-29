// Hesap yüzeyleri (HESAPYUZEY), görev alanı / yakın çevre / arka plan (GOREVALANI), yüzey hesabı (YUZEYHESAP) ve
// EN 12464-1 kural tablosu düzenleyicisi (AYDKURAL). Hesap kodu: src/light/calcsurf.js (yüzey, ızgara, çevre, gereksinim),
// src/light/illum.js (3B doğrudan bileşen). Belge: docs/features/calcsurf.md
//
// Yüzey tanımı E-AYD-HESAP katmanındaki LWPOLYLINE'ın _calcsurf alanında tutulur (yatay / eğik: kapalı polyline, düşey:
// iki köşeli açık polyline = duvarın plan izi). Böylece yüzey TAŞI / DÖNDÜR / KOPYALA ile birlikte gider, geri alınır;
// .vcad'de nesneyle, DXF 2004'te VOLTCAD XDATA'sında (_calcsurf) saklanır. Hesap sonuçları belge kapsamlı .vcad verisidir
// (registerNativeHook 'lightcalc'); kullanıcı kural tablosu proje verisindedir (extData('lightcalc').rules).
import { worldVerts } from '../geometry.js';
import {
  registry, registerCommand, registerAction, registerTool, registerMenuItem, registerReportSection, registerXdataField, registerNativeHook,
  getHost, extData, mfAssist, indirectFor, getRooms,
} from '../ext-api.js';
import { registerExtBlank } from '../extblank.js';
import {
  DEFAULT_RULES, DEFAULT_RULES_JSON, validateRules, sanitizeSurfDef, encodeSurfDef, decodeSurfDef, surfaceFromDef, taskSurfaces,
  evalSurface, checkStats, taskRequirements, loopsArea, flatArea, flattenLoop, ROLES, ORIENTS, SURF_MEASURES, surfaceMeasure, surfaceStats,
} from '../light/calcsurf.js';
import { prepareScene, resolveInstances, sanitizeOverride, attrOf, ATTR_TAGS } from '../light/illum.js';
import { typesFromLibrary } from '../light/phfile.js';
import { axisWarning } from '../light/axischeck.js';
import { sceneSignature, roomFingerprint } from '../light/radiosity.js';
import { walls } from '../light/room.js';
import { hashStr } from '../light/scenes.js';
import { birlesik, kararImi, kararMetni } from '../karar.js';
import { luminairesFromInserts, fmtLux } from '../photometry.js';
import { symbolInfo } from '../electrical.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { linePath } from '../editor.js';
import { isEmergencyOnly, droppedNote } from '../light/emergonly.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tn, tOut, N_, fmtNum, fmtNumOut, numLocale, getOutLang, decimalSep, parseNum, tc, tcOut } from '../i18n.js';
import { tName } from '../i18n-data.js';
import { autoNameOut, todayIso, srcOut, nameOut } from '../i18nout.js';
import { ensureUid } from '../uid.js';
import { isLegend, legendNote } from '../diagsym.js';
import { topLeft } from '../light/textspot.js';
import { skippedNote } from '../light/runfp.js';
import { freeItems } from '../selection.js';

const LAYER = 'E-AYD-HESAP';
const KEY = 'lightcalc';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir). MF boş: FOTOMETRİ'deki proje bakım faktörü izlenir */
const DEFAULTS = { z: 0.85, MF: '', values: true, outlines: true, textH: 0.1 };
/** Kabuller metni (N_ ile işaretli; gösterirken t() / raporda tOut()) */
// yerleşik kural tablosunun (src/rules/en12464-1.json) ekranda ve raporda görünen metinleri
N_('VoltCAD örnek kural tablosu (doğrulanmamış)'); N_('EN 12464-1:2021 §5.4 (ızgara) — madde numarasını standardın metninden doğrulayın; 2011 baskısında §4.4');
const ASSUME = N_('Yalnız doğrudan bileşen hesaplanır (yansımalar yok) — sonuç gerçek aydınlık düzeyinin altında kalır; engel/gölge dikkate alınmaz. Izgara: EN 12464-1 p = 0,2·5^log10(d) üst sınırı, hücre en/boy ≤ 2, hesap noktaları hücre merkezleri; mahal yüzeyinde duvar dibi kenar bandı (0,5 m) çıkarılır. Yakın çevre (0,5 m) ve arka plan (3 m) bantları görev alanından yaylı dış öteleme ile türetilir ve mahal sınırıyla kırpılır. Gereksinim tablosu ikincil kaynaklara dayanır ve kullanıcı tarafından yürürlükteki TS EN 12464-1 ile doğrulanmalıdır; etkinlik profilleri yalnız kurgusal örnektir. Armatür tipi / yüksekliği / eğimi FOTOMETRİ komutunun armatür tipleri ve ARMATURTIPI değerlerinden alınır. Armatür olarak yalnız VoltCAD aydınlatma sembolleri, FOTOMETRİ blok eşlemesindeki bloklar ve ARMATURTIPI / tip özniteliği taşıyan eklemeler sayılır.');

// ---------------------------------------------------------------- saklama

function store() {
  const s = extData(KEY, {});
  s.params = s.params || {};
  for (const [k, v] of Object.entries(DEFAULTS)) if (!(k in s.params)) s.params[k] = v;
  return s;
}
registerExtBlank(KEY, store);
const save = () => { try { getHost()?.saveProject?.(); } catch { /* yok say */ } };
/** Etkin kurallar: projede kullanıcı JSON'u varsa o (geçersiz alanlar örnek değerle), yoksa programla gelen örnek */
function rulesNow() {
  const j = store().rules;
  return j ? validateRules(j).rules : DEFAULT_RULES;
}

registerXdataField({
  key: '_calcsurf', label: t('Hesap yüzeyi'),
  get: (e) => (e?._calcsurf && (e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') ? encodeSurfDef(e._calcsurf) || undefined : undefined),
  set: (e, v) => { const d = decodeSurfDef(v); if (d) e._calcsurf = d; },
});

/** Belge kapsamlı sonuçlar (yüzey UID'sine göre); .vcad'de saklanır */
function results(doc) { doc._lightcalc = doc._lightcalc || { results: [] }; return doc._lightcalc; }
const RES_KEYS = ['uid', 'name', 'role', 'orient', 'measure', 'n', 'Em', 'Emin', 'Emax', 'Uo', 'g2', 'Lm', 'rho', 'area', 'p', 'pEN', 'su', 'sv', 'nu', 'nv', 'band', 'auto', 'exceeds', 'shifted', 'date', 'MF', 'nLum', 'parent', 'reqEm', 'reqUo', 'ok', 'engine', 'base', 'no', 'fp', 'skipped'];
function cleanResult(r) {
  if (!r || typeof r !== 'object') return null;
  const o = {};
  for (const k of RES_KEYS) if (r[k] != null && (typeof r[k] !== 'number' || Number.isFinite(r[k]))) o[k] = typeof r[k] === 'string' ? r[k].slice(0, 80) : r[k];
  return o.name != null || o.uid != null ? o : null;
}
/**
 * Yüzeyi hâlâ çizimde olan sonuçlar: yüzey sonucu UID'si canlı bir hesap yüzeyine, yakın çevre / arka plan sonucu (parent)
 * hâlâ yatay görev alanı olan yüzeye bağlı olmalı. UID'siz sonuç bir yüzeye bağlanamadığından düşer. Silinen yüzeyin
 * sonuçları böylece .vcad'e ve rapora girmez (geri alınan silmede sonuç bellekte durduğu için yeniden görünür).
 */
/** Yüzey adı belgenin çıktı dilinde. base: kullanıcının verdiği ad; yoksa rol + no ("Task area 1"). Eski kayıtta ikisi de yoktur: saklı ad kalır */
function outName(r) {
  if (!r.base && r.no == null) return r.name;
  const role = r.role === 'surround' || r.role === 'background' ? 'task' : r.role;
  const own = r.base || `${role === 'task' ? tOut('Görev alanı') : role === 'room' ? tOut('Mahal / çalışma alanı (kenar bandı)') : tOut('Genel hesap yüzeyi')} ${r.no}`;
  return r.role === 'surround' ? `${own} — ${tOut('yakın çevre')}` : r.role === 'background' ? `${own} — ${tOut('arka plan')}` : own;
}
function liveResults(doc) {
  const res = doc?._lightcalc?.results;
  if (!res?.length) return [];
  const live = new Map();
  for (const it of doc.items?.values?.() || []) if (isSurf(it.e) && it.e.uid) live.set(String(it.e.uid), it.e._calcsurf);
  return res.filter((r) => {
    if (!r || r.uid == null) return false;
    if (r.parent) { const d = live.get(String(r.parent)); return !!d && d.r === 'task' && (d.o || 'h') === 'h'; }
    return live.has(String(r.uid));
  }).map((r) => { const name = outName(r); return name === r.name ? r : { ...r, name }; });
}
// Bayatlama: sonuç, hesaplandığı yüzey (tanım, geometri, mahal sınırı, kural bantları), armatürler (konum, duruş, tip, akı) ve
// radyozite bileşeni varsa odaların, ODAYUZEY yüzeyinde bağlı odanın parmak iziyle saklanır (fp = "yüzey.armatürler.odalar.oda");
// rapor güncel çizimle karşılaştırır. Yalnız armatür izi tutmuyorsa sonuç yeniden hesaplanır: uzaktaki bir armatür değeri ve kararı
// değiştirmiyorsa sonuç güncel kalır.
const r6 = (v) => (Number.isFinite(+v) ? Math.round(+v * 1e6) / 1e6 : null);
function surfFp(doc, e, toM, rules) {
  const { n, p, ...def } = e._calcsurf;
  const pts = (l) => l.map((q) => [r6(q.x * toM), r6(q.y * toM), r6(q.b ?? q.bulge ?? 0)]);
  return hashStr(JSON.stringify([Object.entries(def).sort(([a], [b]) => (a < b ? -1 : 1)), pts(vertsOf(e)), e.flag & 1, ((def.r === 'task' && roomLoops(doc, def.rm)) || []).map(pts), rules.grid, rules.surround, rules.background]));
}
/** Armatür parmak izi MF'den bağımsızdır (MF sonuçta ayrıca saklanır) */
function sceneFp(scene, MF) { const s = sceneSignature(scene); return hashStr(JSON.stringify([s.hash, s.k.map((k) => +(k / MF).toPrecision(9))])); }
function roomsFp(doc) { return hashStr(getRooms({ doc }).map((r) => `${r.id}:${roomFingerprint(r)}`).sort().join(';')); }
/** Etkin bakım faktörü: YUZEYHESAP'ta yazılmadıkça FOTOMETRİ'deki proje değeri */
const mfNow = () => { const v = store().params.MF; return v === '' || v == null ? photometryCtx().MF : +v; };
/** Kayıtlı sonuç ile şimdiki hesap aynı mı: değerler ‰5 içinde, gereksinim ve karar aynı */
const yakin = (a, b) => (a == null || b == null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= 0.005 * Math.max(Math.abs(a), Math.abs(b), 1e-9));
const sameResult = (r, x) => ['Em', 'Emin', 'Emax', 'Uo', 'reqEm', 'reqUo'].every((k) => yakin(r[k], x[k])) && (r.ok ?? null) === (x.ok ?? null);
const recalcCache = new WeakMap(); // belge → {key, map}: rapor ve MESAJLAR aynı çizimi art arda sorar
/** Kayıtlı sonuçların yüzeyleri şimdiki çizimle yeniden hesaplanır: "MF|dolaylı|uid" → kayıt */
function recalc(doc, live, ents) {
  const groups = new Map();
  for (const r of live) { const k = `${r.MF}|${r.engine ? 1 : 0}`; if (!groups.has(k)) groups.set(k, new Set()); groups.get(k).add(String(r.parent || r.uid)); }
  const toM = getHost().unitMm() / 1000, rules = rulesNow();
  const key = JSON.stringify([sceneFp(buildScene(doc, 1).scene, 1), toM, roomsFp(doc), [...groups].map(([k, u]) => [k, [...u].map((x) => [x, ents.get(x)?._calcsurf, surfFp(doc, ents.get(x), toM, rules)])])]);
  const hit = recalcCache.get(doc);
  if (hit?.key === key) return hit.map;
  const map = new Map();
  for (const [k, uids] of groups) {
    const [MF, ind] = k.split('|');
    try {
      const c = computeAll(doc, [...uids].map((u) => [u, ents.get(u)]), +MF, { indirect: ind === '1' });
      for (const row of c.rows) if (row.r) { const x = resultRecord(row, +MF, c.nLum); map.set(`${k}|${x.uid}`, x); }
    } catch { /* hesaplanamayan sonuç bayat kalır */ }
  }
  recalcCache.set(doc, { key, map });
  return map;
}
/**
 * Rapora girecek sonuçlar: liveResults + stale (bayatlık nedeni) / unverified (parmak izi taşımayan eski kayıt). Bayat sonucun
 * ve gerekli Em'i girilmemiş yüzeyin kararı "kontrol edilemedi"dir (ok null). tr: tOut (rapor) ya da t (pencere)
 */
function currentResults(doc, tr = tOut) {
  const live = liveResults(doc);
  if (!live.length) return [];
  const rules = rulesNow(), MF = mfNow(), ents = new Map(), num = tr === t ? fmtNum : fmtNumOut;
  for (const it of doc.items?.values?.() || []) if (isSurf(it.e) && it.e.uid) ents.set(String(it.e.uid), it.e);
  const memo = {};
  const once = (k, fn) => { if (!(k in memo)) { try { memo[k] = fn(); } catch { memo[k] = ''; } } return memo[k]; };
  return live.map((r) => {
    const o = { ...r };
    if (o.ok === true && o.reqEm == null) o.ok = null;
    if (!r.fp) { o.unverified = true; return o; }
    const [a, b, c, d] = String(r.fp).split('.'), u = String(r.parent || r.uid);
    const why = [
      a !== once(`s${u}`, () => surfFp(doc, ents.get(u), getHost().unitMm() / 1000, rules)) && tr('hesap yüzeyi değişti'),
      d && d !== once(`o${u}`, () => roomTie(doc, ents.get(u), getHost().unitMm() / 1000)?.key) && tr('oda sınırı ya da yüksekliği değişti'),
      c && c !== once('r', () => roomsFp(doc)) && tr('oda değişti'),
      MF > 0 && r.MF > 0 && Math.abs(MF - r.MF) > 1e-9 && tr('bakım faktörü değişti'),
    ].filter(Boolean);
    if (b !== once('l', () => sceneFp(buildScene(doc, 1).scene, 1))) {
      const x = once('h', () => recalc(doc, live, ents)) || null, now = x?.get?.(`${r.MF}|${r.engine ? 1 : 0}|${r.uid}`);
      if (!now) why.unshift(tr('armatürler değişti'));
      else if (!sameResult(r, now)) why.unshift(tr('armatürler değişti'), ...(yakin(r.Em, now.Em) ? [] : [tr('Em {a} lx → şimdi {b} lx', { a: num(r.Em, 0), b: num(now.Em, 0) })]));
    }
    if (why.length) { o.stale = why.join(', '); o.ok = null; }
    return o;
  });
}
registerNativeHook({
  key: KEY,
  save: (doc) => { const live = liveResults(doc); return live.length ? { results: live.map(cleanResult).filter(Boolean) } : undefined; },
  load: (doc, data) => { if (Array.isArray(data?.results)) doc._lightcalc = { results: data.results.map(cleanResult).filter(Boolean) }; else delete doc._lightcalc; },
});

// ---------------------------------------------------------------- çizim yardımcıları

const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const isSurf = (e) => isPoly(e) && !!e._calcsurf;
/** Polyline köşeleri (dünya; OCS Z = −1'de x ve bulge işareti çevrilir) */
const vertsOf = (e) => worldVerts(e);
/** Nesne geometrisi: kapalı → {loops}, açık / doğru → {line} (ilk iki köşe) */
function geomOf(e) {
  if (e.type === 'LINE') return { line: [[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]] };
  const v = vertsOf(e);
  if (e.flag & 1) return { loops: [v] };
  return { line: v.length >= 2 ? [[v[0].x, v[0].y], [v[1].x, v[1].y]] : null };
}
const ringAreaOf = (e) => Math.abs(flatArea(flattenLoop(vertsOf(e), undefined, { dev: true })));
const lumIn = (doc) => doc.items;
const isLumSymbol = (name) => symbolInfo(name)?.cat === 'aydinlatma';
function hasLumSymbol(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && (isLumSymbol(e.name) || hasLumSymbol(blocks, e.name, depth + 1, seen)));
}
/** Armatür ekleme türü — src/ext/photometry.js lumKind ile aynı kural ('leaf' armatür, 'container' içi açılır, null değil) */
function lumKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  const cat = symbolInfo(e.name)?.cat;
  if (cat) return cat === 'aydinlatma' ? 'leaf' : null;
  if (ARRAY_BLOCK_RE.test(e.name)) return 'container';
  if (/^VC_/i.test(e.name)) return null;
  if (isLegend(e, blocks)) return null;
  return hasLumSymbol(blocks, e.name) ? 'container' : 'leaf';
}
/**
 * YUZEYHESAP armatür kuralı. FOTOMETRİ'deki lumKind yalnız kullanıcının seçtiği eklemelere uygulanır; YUZEYHESAP'ta seçim
 * olmadığından (tüm model taranır) VoltCAD dışı bir blok ancak armatür olduğu açıkça belirtilmişse sayılır: blok adı eşlemesinde
 * (FOTOMETRİ blockMap) kayıtlı, ARMATURTIPI ile tip atanmış (e._illum.t) ya da tip özniteliği (ATTR_TAGS.type) taşıyan ekleme.
 * Böylece mobilya / kapı / antet blokları tek tipli projede varsayılan tiple armatür sayılmaz. İçinde böyle bir armatür
 * bulunan bloklar açılır.
 */
function isMarkedLum(e, blockMap) {
  if (e?.type !== 'INSERT' || !e.name) return false;
  if (blockMap && Object.prototype.hasOwnProperty.call(blockMap, e.name)) return true;
  if (sanitizeOverride(e._illum)?.t) return true;
  return !!attrOf(e, ATTR_TAGS.type);
}
function hasMarkedLum(blocks, name, blockMap, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get(name)?.entities?.some((e) => e?.type === 'INSERT' && e.name && !symbolInfo(e.name)?.cat
    && (isMarkedLum(e, blockMap) || hasMarkedLum(blocks, e.name, blockMap, depth + 1, seen)));
}
function calcLumKind(e, blocks, blockMap) {
  if (isEmergencyOnly(e)) return null;
  const k = lumKind(e, blocks);
  if (k !== 'leaf') return k;
  if (isLumSymbol(e.name) || isMarkedLum(e, blockMap)) return 'leaf';
  return hasMarkedLum(blocks, e.name, blockMap) ? 'container' : null;
}
const clean = (s) => String(s || '').replace(/[\\{}]/g, '');
const ensureLayer = (doc) => { if (!doc.layers.has(LAYER)) doc.addLayer(LAYER, '#ffaa00'); };

// ---------------------------------------------------------------- yüzey diyaloğu

/**
 * Yüzey tanımı diyaloğu. mode: 'closed' (yatay / eğik), 'line' (düşey), 'edit' (karışık seçim: yalnız ortak alanlar).
 * @returns {Promise<object|null>} tanım ({_multi: true} çoklu düzenlemede boş alanlar değiştirilmez)
 */
function surfDialog({ title, def = {}, mode = 'closed', multi = false, note = '' }) {
  const H = getHost(), { h } = H;
  const d = multi ? { ...def } : { r: 'free', o: mode === 'line' ? 'v' : 'h', ...def };
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 250px 1fr' });
    const add = (l, el) => { const lab = h('label', {}, l); g.append(lab, el); return [lab, el]; };
    const txt = (k, ph = '') => h('input', { value: d[k] ?? '', placeholder: multi ? t('değiştirme') : ph, oninput: (e) => { d[k] = e.target.value; } });
    const sel = (k, opts, on) => h('select', { onchange: (e) => { d[k] = e.target.value; on?.(); } }, ...Object.entries(opts).map(([v, l]) => h('option', { value: v, selected: String(d[k] ?? '') === v }, l)));
    add(t('Ad'), txt('n', t('ör. Çalışma düzlemi')));
    if (mode !== 'line') add(t('Rol'), sel('r', { free: ROLES.free, room: ROLES.room }));
    const oSel = mode === 'closed' ? add(t('Yön'), sel('o', { h: t('Yatay'), i: t('Eğik (planda çokgen, eğimli düzleme kaldırılır)') }, () => vis()))[1] : null;
    add(mode === 'line' ? t('Alt kot z [m]') : t('Kot z [m] (eğik: ilk köşede)'), txt('z', mode === 'line' ? '0' : '0,85'));
    const rowsV = [add(t('Yükseklik [m]'), txt('h', '3'))];
    const rowsI = [add(t('Eğim [°]'), txt('sl', '0')), add(t('Yükselen yön [°] (planda X ekseninden)'), txt('az', '0'))];
    add(mode === 'line' ? t('Yüz yönü') : t('Yüz yönü'), sel('f', mode === 'line' ? { 1: t('çizim yönünün sağı'), '-1': t('çizim yönünün solu') } : { 1: t('yukarı (çalışma düzlemi, döşeme)'), '-1': t('aşağı (tavan)') }));
    add(t('Ölçü türü'), sel('m', SURF_MEASURES));
    add(t('Esz / Ev yüz yönü [°]'), txt('ma', '0'));
    add(t('Kenar bandı [m] (boş: rol varsayılanı)'), txt('b', ''));
    add(t('Izgara aralığı [m] (boş: EN 12464-1 otomatik)'), txt('s', t('otomatik')));
    add(t('Yansıtma ρ (0…1, luminans için)'), txt('rho', ''));
    const vis = () => {
      for (const [a, b] of rowsV) { a.style.display = b.style.display = mode === 'line' ? '' : 'none'; }
      for (const [a, b] of rowsI) { a.style.display = b.style.display = mode === 'closed' && d.o === 'i' ? '' : 'none'; }
    };
    vis();
    if (oSel && multi) oSel.disabled = false;
    const apply = () => {
      const o = {};
      for (const [k, v] of Object.entries(d)) {
        if (typeof v === 'string') { const sv = v.trim(); if (sv === '') { o[k] = multi ? undefined : null; continue; } o[k] = ['n', 'r', 'o', 'm', 'p', 'rm'].includes(k) ? sv : parseNum(sv); if (typeof o[k] === 'number' && !Number.isFinite(o[k])) { H.toast(t('Sayı değil: {sv}', { sv }), true); return; } } else o[k] = v;
      }
      if (o.f != null) o.f = +o.f === -1 ? -1 : 1;
      resolve(o); close();
    };
    f.append(h('h2', {}, title), g,
      note ? h('p', { class: 'note' }, note) : '',
      h('p', { class: 'note' }, t('Yüzey E-AYD-HESAP katmanında polyline olarak tutulur; taşınabilir, kopyalanabilir, geri alınabilir. Izgara aralığı boşsa EN 12464-1 kuralı p = 0,2·5^log10(d) (d: uzun kenar) üst sınırı ve en/boy ≤ 2 kullanılır. Hesap: YUZEYHESAP.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, t('Uygula'))));
  });
}

/** Tanım yaması: undefined → değiştirme (çoklu), '' / null → sil */
function patchDef(cur, patch) {
  const o = { ...(cur || {}) };
  for (const [k, v] of Object.entries(patch)) { if (v === undefined) continue; if (v === null || v === '') delete o[k]; else o[k] = v; }
  return sanitizeSurfDef(o);
}

/** Yeni yüzey polyline'ları (tek geri alma adımı) */
function addSurfaces(doc, label, list) {
  ensureLayer(doc);
  const ents = list.map(({ verts, closed, def }) => ({
    type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: closed ? 1 : 0, constantWidth: 0,
    vertices: verts.map((p) => ({ x: p.x, y: p.y, bulge: p.b || 0 })), _calcsurf: sanitizeSurfDef(def),
  }));
  const ids = doc.addEntities(label, ents);
  getHost().renderLayers?.();
  return ids;
}

// ---------------------------------------------------------------- HESAPYUZEY

let pendingPick = null; // {title, onRing(verts)}

registerCommand(['HESAPYUZEY', 'HESAPYÜZEY', 'HYUZEY', 'CALCSURF', 'CALCSURFACE'], 'calcsurf');
registerAction('calcsurf', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const doc = ed.doc;
  const items = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
  const all = items.filter(([, e]) => isSurf(e)), surfs = freeItems(ed, all);
  if (all.length) {
    if (!surfs.length) return;
    // düzenleme: seçili hesap yüzeyleri (görev alanları GOREVALANI ile düzenlenir, burada ortak alanlar)
    const multi = surfs.length > 1;
    const first = surfs[0][1]._calcsurf;
    const mode = surfs.every(([, e]) => e._calcsurf.o === 'v') ? 'line' : surfs.every(([, e]) => e._calcsurf.o !== 'v') ? 'closed' : 'edit';
    const def = multi ? {} : { ...first };
    const patch = await surfDialog({ title: tn('Hesap yüzeyi — {n} yüzey düzenle', surfs.length), def, mode: mode === 'edit' ? 'closed' : mode, multi });
    if (!patch) return;
    if (mode !== 'closed') delete patch.o;
    doc.modifyIds(t('Hesap yüzeyi ({length})', { length: surfs.length }), surfs.map(([id]) => id), (e) => {
      const nd = patchDef(e._calcsurf, patch);
      if (nd) { if (e._calcsurf.r === 'task') nd.r = 'task'; e._calcsurf = nd; }
    });
    app.message(tn('{n} hesap yüzeyi güncellendi', surfs.length));
    return;
  }
  const closed = items.filter(([, e]) => isClosedPoly(e));
  const lines = items.filter(([, e]) => e.type === 'LINE' || (isPoly(e) && !(e.flag & 1) && (e.vertices?.length || 0) >= 2));
  if (closed.length) {
    const def = await surfDialog({ title: tn('Hesap yüzeyi — {n} kapalı polyline\'dan', closed.length), def: { z: store().params.z }, mode: 'closed' });
    if (!def) return;
    const ids = addSurfaces(doc, t('Hesap yüzeyi ({length})', { length: closed.length }), closed.map(([, e]) => ({ verts: vertsOf(e), closed: true, def })));
    app.message(tn('{n} hesap yüzeyi {LAYER} katmanına eklendi — YUZEYHESAP ile hesaplayın', ids.length, { LAYER }));
    return;
  }
  if (lines.length) {
    const def = await surfDialog({ title: t('Düşey hesap yüzeyi (duvar şeridi)'), def: { z: 0, h: 3 }, mode: 'line', note: t('Her doğru / polyline parçası ayrı düşey yüzey olur (planda duvarın izi).') });
    if (!def) return;
    def.o = 'v';
    const list = [];
    for (const [, e] of lines) {
      if (e.type === 'LINE') { list.push({ verts: [{ x: e.startPoint.x, y: e.startPoint.y }, { x: e.endPoint.x, y: e.endPoint.y }], closed: false, def }); continue; }
      const v = vertsOf(e);
      for (let i = 0; i + 1 < v.length; i++) if (Math.hypot(v[i + 1].x - v[i].x, v[i + 1].y - v[i].y) > 1e-9) list.push({ verts: [v[i], v[i + 1]], closed: false, def });
    }
    const ids = addSurfaces(doc, t('Düşey hesap yüzeyi ({length})', { length: list.length }), list);
    app.message(t('{length} düşey hesap yüzeyi eklendi', { length: ids.length }));
    return;
  }
  // seçim yok: alan seç
  pendingPick = {
    title: 'HESAPYUZEY',
    async onRing(verts) {
      const def = await surfDialog({ title: t('Hesap yüzeyi'), def: { z: store().params.z }, mode: 'closed' });
      if (!def) return;
      addSurfaces(ed.doc, t('Hesap yüzeyi'), [{ verts, closed: true, def }]);
      app.message(t('Hesap yüzeyi {LAYER} katmanına eklendi — YUZEYHESAP ile hesaplayın', { LAYER }));
    },
  };
  ed.run('calcsurf_pick');
});

registerTool('calcsurf_pick', (ed) => {
  const tool = {
    prompt: t('{title} — kapalı polyline\'a tıklayın veya dikdörtgenin ilk köşesini seçin (Enter: iptal)', { title: pendingPick?.title || t('Hesap yüzeyi') }),
    pts: [],
    base: () => tool.pts[0],
    onPoint(p) {
      const P = pendingPick;
      if (!P) { ed.finishTool(); return; }
      if (!tool.pts.length) {
        const id = ed.hitTest(p[0], p[1], ed.tol(4), (it) => isClosedPoly(it.e));
        if (id != null) { pendingPick = null; ed.finishTool(); P.onRing(vertsOf(ed.doc.items.get(id).e)); return; }
        tool.pts.push(p); ed.setPrompt(t('Dikdörtgen alanın karşı köşesi'));
        return;
      }
      const ua = ed.toU(tool.pts[0]), up = ed.toU(p);
      if (Math.abs(up[0] - ua[0]) < 1e-9 || Math.abs(up[1] - ua[1]) < 1e-9) { ed.app.message(t('Alan sıfır — karşı köşeyi farklı seçin'), true); return; }
      const q = tool.corners(tool.pts[0], p);
      pendingPick = null; ed.finishTool();
      P.onRing(q.map(([x, y]) => ({ x, y, b: 0 })));
    },
    corners(a, p) { const ua = ed.toU(a), up = ed.toU(p); return [[ua[0], ua[1]], [up[0], ua[1]], [up[0], up[1]], [ua[0], up[1]]].map((u) => ed.toW(u)); },
    finish() { pendingPick = null; ed.finishTool(t('İptal edildi')); },
    preview(ctx, r, c) { if (tool.pts.length) { const q = tool.corners(tool.pts[0], c); linePath(ctx, r, [...q, q[0]]); } },
  };
  return tool;
});
registerMenuItem({ label: t('Hesap yüzeyi (yatay / düşey / eğik, EN 12464-1 ızgarası)…'), kbd: 'HESAPYUZEY', run: () => getHost().editor.run('calcsurf') });

// ---------------------------------------------------------------- GOREVALANI

function taskDialog({ title, def = {}, roomInfo = '', multi = false }) {
  const H = getHost(), { h, fmt } = H;
  const R = rulesNow();
  const d = { E: '', U: '', p: '', ...def };
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 250px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const txt = (k, ph = '') => h('input', { value: d[k] ?? '', placeholder: ph, oninput: (e) => { d[k] = e.target.value; upd(); } });
    const eIn = txt('E', t('ör. 500')), uIn = txt('U', t('ör. 0,60'));
    const prof = h('select', { onchange: (e) => {
      const p = R.profiles.find((x) => x.ref === e.target.value);
      d.p = p ? p.ref : '';
      if (p) { d.E = String(p.Em); eIn.value = d.E; if (p.Uo != null) { d.U = String(p.Uo); uIn.value = d.U; } }
      upd();
    } }, h('option', { value: '', selected: !d.p }, t('(elle gir)')), ...R.profiles.map((p) => h('option', { value: p.ref, selected: d.p === p.ref }, `${p.ref} — ${tName(p.name)}: ${p.Em} lx${p.Uo != null ? `, Uo ${p.Uo}` : ''}`)));
    add(t('Ad'), txt('n', t('ör. Masa 1')));
    add(t('Kot z [m] (çalışma düzlemi)'), txt('z', '0,85'));
    add(t('Etkinlik profili'), prof);
    add(t('Gerekli Em [lx]'), eIn);
    add(t('Gerekli Uo'), uIn);
    add(t('Yakın çevre bandı [m] (boş: {band})', { band: R.surround.band }), txt('sb', String(R.surround.band)));
    add(t('Arka plan bandı [m] (boş: {band})', { band: R.background.band }), txt('bg', String(R.background.band)));
    add(t('Ölçü türü'), h('select', { onchange: (e) => { d.m = e.target.value; } }, ...Object.entries(SURF_MEASURES).filter(([k]) => k !== 'Eperp').map(([v, l]) => h('option', { value: v, selected: (d.m || 'auto') === v }, l))));
    add(t('Izgara aralığı [m] (boş: EN 12464-1 otomatik)'), txt('s', t('otomatik')));
    const out = h('div', { class: 'result' });
    const upd = () => {
      const E = parseNum(String(d.E)), U = parseNum(String(d.U));
      const req = taskRequirements({ Em: Number.isFinite(E) && String(d.E).trim() ? E : null, Uo: Number.isFinite(U) && String(d.U).trim() ? U : null }, R);
      out.replaceChildren(
        h('div', {}, t('Görev alanı: Em ≥ {Em} lx, Uo ≥ {Uo}', { Em: req.task.Em ?? '—', Uo: req.task.Uo ?? '—' })),
        h('div', {}, t('Yakın çevre: Em ≥ {Em} lx, Uo ≥ {Uo}', { Em: req.surround.Em != null ? fmt(req.surround.Em, 0) : '—', Uo: fmt(req.surround.Uo, 2) })),
        h('div', {}, t('Arka plan: Em ≥ {Em} lx, Uo ≥ {Uo}', { Em: req.background.Em != null ? fmt(req.background.Em, 0) : '—', Uo: fmt(req.background.Uo, 2) })),
        roomInfo ? h('div', { class: 'muted' }, roomInfo) : '',
        R.verified ? '' : h('div', { class: 'bad' }, t('⚠ Kural tablosu doğrulanmamış ({label}) — değerleri TS EN 12464-1 ile kontrol edin (AYDKURAL)', { label: R.label ? t(R.label) : t('örnek') })));
    };
    upd();
    const apply = () => {
      const o = { r: 'task', o: 'h' };
      for (const [k, v] of Object.entries(d)) {
        if (v == null) continue;
        const sv = String(v).trim();
        if (sv === '') { o[k] = multi ? undefined : null; continue; }
        if (['n', 'p', 'm', 'rm', 'r', 'o'].includes(k)) { o[k] = sv; continue; }
        const x = parseNum(sv);
        if (!Number.isFinite(x)) { H.toast(t('Sayı değil: {sv}', { sv }), true); return; }
        o[k] = x;
      }
      o.r = 'task'; o.o = 'h';
      resolve(o); close();
    };
    f.append(h('h2', {}, title), g, out,
      h('p', { class: 'note' }, t('Görev alanı E-AYD-HESAP katmanında polyline olarak tutulur. Yakın çevre ve arka plan, hesap sırasında görev alanının dış ötelemesiyle türetilir ve mahal sınırıyla kırpılır (görev alanı taşınırsa birlikte güncellenir). Gereksinim ilişkileri: yakın çevre Em tablodan, Uo ≥ 0,40; arka plan Em ≥ yakın çevrenin 1/3\'ü, Uo ≥ 0,10 (doğrulanmalı).')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Vazgeç')),
        h('button', { class: 'btn primary', type: 'button', onclick: apply }, t('Uygula'))));
  });
}

registerCommand(['GOREVALANI', 'GÖREVALANI', 'GOREV', 'TASKAREA'], 'taskarea');
registerAction('taskarea', async (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const doc = ed.doc;
  const items = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
  const all = items.filter(([, e]) => isSurf(e) && e._calcsurf.r === 'task'), tasks = freeItems(ed, all);
  if (all.length) {
    if (!tasks.length) return;
    const first = tasks[0][1]._calcsurf;
    const multi = tasks.length > 1;
    const patch = await taskDialog({ title: t('Görev alanı — {length} düzenle', { length: tasks.length }), def: multi ? {} : { ...first }, multi });
    if (!patch) return;
    doc.modifyIds(t('Görev alanı ({length})', { length: tasks.length }), tasks.map(([id]) => id), (e) => {
      const nd = patchDef(e._calcsurf, { ...patch, r: 'task', o: 'h' }); if (nd) e._calcsurf = nd;
    });
    app.message(tn('{n} görev alanı güncellendi', tasks.length));
    return;
  }
  const closed = items.filter(([, e]) => isClosedPoly(e) && !isSurf(e)).sort((a, b) => ringAreaOf(b[1]) - ringAreaOf(a[1]));
  const create = async (taskVerts, room) => {
    const info = room ? t('Mahal sınırı: seçimdeki en büyük kapalı polyline ({area} m²)', { area: fmtNum(ringAreaOf(room) * (getHost().unitMm() / 1000) ** 2, 2) }) : t('Mahal sınırı yok — çevre bantları kırpılmaz (mahal sınırı için görev alanlarıyla birlikte oda polyline\'ını seçin)');
    const def = await taskDialog({ title: t('Görev alanı{n}', { n: taskVerts.length > 1 ? ` (${taskVerts.length})` : '' }), def: { z: store().params.z }, roomInfo: info });
    if (!def) return;
    if (room?.uid) def.rm = room.uid;
    addSurfaces(ed.doc, t('Görev alanı ({length})', { length: taskVerts.length }), taskVerts.map((v) => ({ verts: v, closed: true, def })));
    app.message(tn('{n} görev alanı eklendi — YUZEYHESAP görev, yakın çevre ve arka planı hesaplar', taskVerts.length));
  };
  if (closed.length >= 2) { await create(closed.slice(1).map(([, e]) => vertsOf(e)), closed[0][1]); return; }
  if (closed.length === 1) { await create([vertsOf(closed[0][1])], null); return; }
  pendingPick = { title: 'GOREVALANI', onRing: (v) => create([v], null) };
  ed.run('calcsurf_pick');
});
registerMenuItem({ label: t('Görev alanı + yakın çevre + arka plan (EN 12464-1)…'), kbd: 'GOREVALANI', run: () => getHost().editor.run('taskarea') });

// ---------------------------------------------------------------- YUZEYHESAP (hesap)

function photometryCtx() {
  const PS = extData('photometry', { params: {}, runs: [], calc: {} });
  const P = PS.params || {};
  const pick = (k, d) => (P[k] !== '' && P[k] != null && Number.isFinite(+P[k]) ? +P[k] : d);
  return { PS, Hm: P.Hm === '' ? NaN : pick('Hm', 2.8), c0: pick('c0', 0), useElev: P.useElev !== false, defType: P.defType || '', blockMap: PS.blockMap || {}, MF: pick('MF', 0.8) };
}

/** Belgedeki tüm armatürler → hazırlanmış sahne */
function buildScene(doc, MF) {
  const H = getHost();
  const toM = H.unitMm() / 1000;
  if (!(toM > 0)) throw new Error(t('Çizim birimi tanımsız'));
  const C = photometryCtx();
  const { types, errors } = typesFromLibrary(C.PS);
  if (!types.length) throw new Error(errors[0] || t('Armatür tipi yok — FOTOMETRİ komutunda fotometri dosyası (.ldt / .ies) yükleyin'));
  const ents = [], ignored = new Map();
  let nEm = 0;
  const classify = (e) => calcLumKind(e, doc.blocks, C.blockMap);
  for (const it of lumIn(doc).values()) {
    if (isEmergencyOnly(it.e)) nEm++;
    else if (classify(it.e)) ents.push(it.e);
    else if (lumKind(it.e, doc.blocks)) ignored.set(it.e.name, (ignored.get(it.e.name) || 0) + 1);
  }
  const lums = luminairesFromInserts(ents, C.c0, { blocks: doc.blocks, classify });
  const ignNote = [legendNote(doc), ignored.size
    ? tn('{n} blok ekleme armatür sayılmadı ({blocks}{more}) — armatürse FOTOMETRİ blok eşlemesinde tip atayın ya da ARMATURTIPI kullanın', [...ignored.values()].reduce((a, b) => a + b, 0), { blocks: [...ignored.keys()].slice(0, 4).join(', '), more: ignored.size > 4 ? ', …' : '' })
    : ''].filter(Boolean).join(' ');
  if (!lums.length) throw new Error(t('Çizimde armatür (aydınlatma sembolü / bloğu) yok{note}', { note: nEm ? ` — ${droppedNote(nEm)}` : ignNote ? ` — ${ignNote}` : '' }));
  const R = resolveInstances(lums, { types, blockMap: C.blockMap, defaultType: C.defType, Hm: C.Hm, toM, useElev: C.useElev });
  if (!R.instances.length) throw new Error(R.issues[0] || t('Armatür çözülemedi'));
  return { scene: prepareScene(R.instances, types, { MF }), R, toM, skipped: lums.length - R.instances.length, ignNote, nEm, axis: axisWarning(lums, R.instances, doc.blocks, C.c0) };
}

/** Hesaplanacak yüzeyler: seçimdeki hesap yüzeyleri, yoksa belgedeki tümü */
function surfaceItems(ed) {
  const doc = ed.doc;
  const sel = [...ed.sel].map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => isSurf(e));
  if (sel.length) return sel;
  const out = [];
  for (const [id, it] of doc.items) if (isSurf(it.e)) out.push([id, it.e]);
  return out;
}
function roomLoops(doc, uid) {
  if (!uid) return null;
  for (const it of doc.items.values()) if (it.e?.uid === uid && isClosedPoly(it.e)) return [vertsOf(it.e)];
  return null;
}

/** ODAYUZEY yüzeyinin bağlı olduğu odanın şimdiki biçiminin parmak izi: {key} | null */
function roomTie(doc, e, toM) {
  const uid = e._calcsurf.r !== 'task' && e._calcsurf.rm;
  if (!uid) return null;
  for (const it of doc.items.values()) if (it.e?.uid === uid && isClosedPoly(it.e)) {
    const { H, wp, zf } = it.e._room || {}, v = vertsOf(it.e);
    return { key: hashStr(JSON.stringify([v.map((p) => [p.x, p.y, p.b || 0].map((n) => +(n * toM).toFixed(4))), H, wp, zf])) };
  }
  return null;
}
/** Yüzey, ODAYUZEY'in odanın şimdiki biçiminden üreteceği yüzeyden farklı mı: 'edge' (sınır) | 'value' (kot, yükseklik, ρ) | null */
function tieIssue(room, e, toM) {
  const d = e._calcsurf, v = vertsOf(e).map((p) => [p.x * toM, p.y * toM]), eq = (a, b) => Math.abs(a - b) <= 1e-4;
  if (d.o === 'v') {
    const near = (p, q) => p && Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.005;
    const w = walls(room).find(({ p0, p1 }) => (near(v[0], p0) && near(v[1], p1)) || (near(v[0], p1) && near(v[1], p0)));
    return !w ? 'edge' : eq(d.z, room.zF) && eq(d.h, room.H) && eq(d.rho, w.rho) ? null : 'value';
  }
  const box = (r) => { const x = r.filter((_, i) => i % 2 === 0), y = r.filter((_, i) => i % 2); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y), Math.sqrt(Math.abs(flatArea(r)))]; };
  const a = box(room.ring), b = box(v.flat());
  if (a.some((n, i) => !(Math.abs(n - b[i]) < 0.005))) return 'edge';
  if (d.o !== 'h') return null;
  return (d.f === -1 ? eq(d.z, room.zF + room.H) && eq(d.rho, room.rho.ceil) : eq(d.z, room.zF + room.wp)) ? null : 'value';
}

/** Tüm yüzeyleri hesaplar. @returns {{rows, scene, toM, warnings}} rows: {e, s, r (evalSurface), checks, parent} */
function computeAll(doc, list, MF, { indirect = false } = {}) {
  const { scene, R, toM, skipped, ignNote, nEm, axis } = buildScene(doc, MF);
  const rules = rulesNow();
  const rows = [], warnings = [], rooms = new Map(getRooms({ doc }).map((r) => [r.id, r]));
  if (ignNote) warnings.push(ignNote);
  if (nEm) warnings.push(droppedNote(nEm));
  if (axis) warnings.push(axis);
  if (skipped) warnings.push(tn('{n} armatür hesaba katılmadı: {issues}', skipped, { issues: R.issues.slice(0, 2).join('; ') }));
  else if (R.issues.length) warnings.push(R.issues.slice(0, 3).join('; '));
  if (!rules.verified) warnings.push(t('Kural tablosu doğrulanmamış ({label})', { label: rules.label ? t(rules.label) : t('örnek') }));
  let nInd = 0;
  const fpL = sceneFp(scene, MF);
  for (const [, e] of list) {
    const def = e._calcsurf;
    const no = def.n ? null : rows.length + 1, name = def.n || `${ROLES[def.r] || t('Yüzey')} ${no}`;
    try {
      const geom = geomOf(e);
      if (def.o !== 'v' && !geom.loops) throw new Error(t('Yatay / eğik yüzey kapalı polyline olmalı'));
      let surfs;
      if (def.r === 'task' && def.o === 'h') {
        const room = roomLoops(doc, def.rm);
        if (def.rm && !room) warnings.push(t('{name}: mahal sınırı bulunamadı — bantlar kırpılmadı', { name }));
        surfs = taskSurfaces({ ...def, n: name }, geom, room, { toM, rules, id: e.uid || '' }).surfaces;
      } else surfs = [surfaceFromDef({ ...def, n: name }, geom, { toM, rules, id: e.uid || '' })];
      const tie = roomTie(doc, e, toM);
      const room = tie && rooms.get(def.rm), diff = tie && (room ? tieIssue(room, e, toM) : 'edge');
      if (diff) warnings.push(diff === 'edge' ? t('{name}: oda sınırı değişti, yüzey eski sınırda — yüzeyi silip ODAYUZEY ile yeniden oluşturun', { name }) : t('{name}: yüzeyin kotu, yüksekliği ya da yansıtması odanınkiyle uyuşmuyor — oda değiştiyse yüzeyi silip ODAYUZEY ile yeniden oluşturun', { name }));
      surfs.forEach((s, k) => {
        try {
          const r = evalSurface(s, scene, { rules });
          if (indirect && addIndirect(doc, s, r, scene)) nInd++;
          rows.push({ e, s, r, fp: `${surfFp(doc, e, toM, rules)}.${fpL}${r.engine || tie ? `.${r.engine ? roomsFp(doc) : ''}` : ''}${tie ? `.${tie.key}` : ''}`, checks: checkStats(r.stats, s.req), parent: k ? e.uid : null, name: s.name || name, nameOut: outName({ role: s.role, base: def.n, no, name: s.name || name }), base: def.n || null, no });
        } catch (err) { rows.push({ e, s, err: err.message, name: s.name || name, parent: k ? e.uid : null }); }
      });
    } catch (err) { rows.push({ e, err: err.message, name }); }
  }
  if (indirect && !nInd) warnings.push(t('Dolaylı bileşen istendi ama geçerli radyozite çözümü yok (RADYOZITE ile hesaplayın) — yalnız doğrudan bileşen'));
  // hesaba katılmayan armatür varsa sağlanan sınır kanıt değildir (FOTOMETRİ ve UGRNOKTA ile aynı kural); aşım kalır
  if (skipped > 0) for (const x of rows) { x.skipped = skipped; if (x.checks) x.checks = x.checks.map((k) => (k.ok === true ? { ...k, ok: null } : k)); }
  return { rows, scene, toM, warnings, nLum: R.instances.length, nInd };
}
/** Dolaylı bileşen kaynağı (ör. RADYOZITE final gather) varsa ızgara değerlerine ekler: Etoplam = Edir + Eind */
function addIndirect(doc, s, r, scene) {
  const ind = indirectFor({ doc, surface: s, grid: r.grid, measure: surfaceMeasure(s), scene });
  if (!ind?.values || ind.values.length !== r.values.length) return false;
  r.direct = r.values;
  r.indirect = ind.values;
  r.values = Float64Array.from(r.direct, (v, k) => v + (Number.isFinite(ind.values[k]) ? ind.values[k] : 0));
  r.stats = surfaceStats(r.values, { rho: s.rho });
  r.engine = ind.engine || 'radiosity';
  return true;
}

function resultRecord(row, MF, nLum) {
  const { s, r } = row;
  const st = r.stats, g = r.grid;
  const ok = birlesik(row.checks);
  return cleanResult({
    uid: row.parent ? `${row.parent}:${s.role}` : row.e.uid, parent: row.parent || null, name: row.nameOut ?? row.name, base: row.base, no: row.no, role: s.role, orient: s.orient, measure: r.measure,
    n: st.n, Em: st.Em, Emin: st.Emin, Emax: st.Emax, Uo: st.Uo, g2: st.g2, Lm: st.Lm, rho: st.rho, area: r.area,
    p: g.p, pEN: g.pEN, su: g.su, sv: g.sv, nu: g.nu, nv: g.nv, band: g.band, auto: g.auto, exceeds: g.exceeds, shifted: g.shifted,
    date: todayIso(), MF, nLum, reqEm: s.req?.Em ?? null, reqUo: s.req?.Uo ?? null, ok, engine: r.engine || null, fp: row.fp || null, skipped: row.skipped || null,
  });
}

/** Çizime yazılacak nesneler: yatay yüzeyde nokta değerleri, her yüzeyde özet; çevre bantlarının sınırları */
function resultEntities(rows, toM, P) {
  const ents = [];
  const th = (+P.textH > 0 ? +P.textH : 0.1) / toM;
  const T = (s, x, y, hgt) => ({ type: 'TEXT', layer: LAYER, colorIndex: 256, text: s, startPoint: { x, y, z: 0 }, endPoint: { x, y, z: 0 }, textHeight: hgt, rotation: 0, xScale: 1, halign: 1, valign: 2, styleName: 'Standard' });
  for (const row of rows) {
    if (!row.r) continue;
    const { s, r } = row;
    if (P.values && s.orient === 'h') r.grid.pts.forEach((p, k) => ents.push(T(fmtLux(r.values[k]), p.x / toM, p.y / toM, th)));
    // özet: yüzeyin plandaki üst kenarının sol köşesi
    const [x0, y1] = topLeft(s.loops.flatMap((l) => { const p = []; for (let i = 0; i < l.length; i += 2) p.push(...toWorldPlan(s, l[i], l[i + 1])); return p; }));
    const st = r.stats;
    const ok = birlesik(row.checks);
    const chk = !row.checks.length ? '' : ` ${ok === true ? tOut('uygun') : ok === false ? tOut('UYGUN DEĞİL') : row.skipped && row.checks.every((k) => k.req != null) ? tOut('kontrol edilemedi: {n} armatür hesaba katılmadı', { n: row.skipped }) : tOut('kontrol edilemedi: gerekli Em girilmemiş')}`;
    const dsep = decimalSep(getOutLang());
    const text = `${clean(row.nameOut ?? row.name)} (${r.measure}): Em ${fmtLux(st.Em)} lx, Emin ${fmtLux(st.Emin)}, Emax ${fmtLux(st.Emax)}, Uo ${st.Uo.toFixed(2).replace('.', dsep)}, g2 ${st.g2.toFixed(2).replace('.', dsep)}${chk}`;
    if (s.role === 'surround' || s.role === 'background') {
      if (P.outlines) for (const l of s.loops) {
        const v = [];
        for (let i = 0; i < l.length; i += 2) { const w = toWorldPlan(s, l[i], l[i + 1]); v.push({ x: w[0] / toM, y: w[1] / toM, bulge: 0 }); }
        ents.push({ type: 'LWPOLYLINE', layer: LAYER, colorIndex: 256, flag: 1, constantWidth: 0, vertices: v });
      }
    }
    if (Number.isFinite(x0)) {
      const dy = s.role === 'surround' ? 1.6 : s.role === 'background' ? 3.0 : 0.8;
      ents.push({ type: 'MTEXT', layer: LAYER, colorIndex: 256, insertionPoint: { x: x0 / toM, y: y1 / toM + th * dy, z: 0 }, textHeight: th * 0.9, rectWidth: 0, attachmentPoint: 7, rotation: 0, lineSpacing: 1, styleName: 'Standard', text });
    }
  }
  return ents;
}
const toWorldPlan = (s, u, v) => [s.O[0] + s.U[0] * u + s.V[0] * v, s.O[1] + s.U[1] * u + s.V[1] * v];

registerCommand(['YUZEYHESAP', 'YÜZEYHESAP', 'HESAPYUZEYHESAPLA', 'CALCSURFRUN'], 'calcsurfrun');
registerAction('calcsurfrun', (ed, app) => {
  if (app.inLayout) { app.message(t('Bu komut paftada kullanılamaz — Model sekmesine geçin'), true); return; }
  const H = getHost(), { h, fmt } = H;
  const list = surfaceItems(ed);
  if (!list.length) { app.message(t('Çizimde hesap yüzeyi yok — HESAPYUZEY ya da GOREVALANI ile ekleyin'), true); return; }
  const S = store(), P = S.params;

  let last = null;
  return H.openDlg((f, resolve, close) => {
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 250px 1fr' });
    const add = (l, el) => g.append(h('label', {}, l), el);
    const num = (k, a = {}) => h('input', { type: 'number', step: 'any', value: String(P[k]), ...a, oninput: (e) => { P[k] = e.target.value === '' ? '' : +e.target.value; last = null; } });
    const chk = (k) => h('input', { type: 'checkbox', checked: !!P[k], onchange: (e) => { P[k] = e.target.checked; } });
    add(t('Bakım faktörü MF — proje kabulü'), mfAssist(num('MF', { min: '0', max: '1', step: '0.01', value: String(mfNow()) }), { source: 'YUZEYHESAP' }, (v) => { P.MF = v; last = null; }));
    add(t('Yatay yüzeylerde nokta değerlerini yaz'), chk('values'));
    add(t('Yakın çevre / arka plan sınırlarını çiz'), chk('outlines'));
    add(t('Yazı yüksekliği [m]'), num('textH', { min: '0', step: '0.01' }));
    add(t('Dolaylı bileşen (RADYOZITE çözümü varsa Edir + Eind)'), h('input', { type: 'checkbox', checked: !!P.indirect, onchange: (e) => { P.indirect = e.target.checked; last = null; } }));
    const out = h('div', { class: 'result' }, tn('{n} hesap yüzeyi. “Hesapla”ya basın.', list.length));
    const calc = () => {
      try {
        const MF = mfNow();
        if (!(MF > 0 && MF <= 1)) throw new Error(t('Bakım faktörü 0 < MF ≤ 1 olmalı'));
        save();
        last = computeAll(ed.doc, list, MF, { indirect: !!P.indirect });
        const th = (t) => h('th', {}, t);
        const cell = (t, cls) => h('td', cls ? { class: cls } : {}, t);
        const trs = last.rows.map((row) => {
          if (!row.r) return h('tr', {}, cell(row.name), h('td', { colspan: '10', class: 'bad' }, row.err));
          const st = row.r.stats, gr = row.r.grid;
          const ok = birlesik(row.checks);
          return h('tr', {},
            cell(row.name), cell(`${ROLES[row.s.role] || row.s.role} · ${ORIENTS[row.s.orient] || ''}`), cell(row.r.measure),
            cell(`${fmt(gr.su, 2)}×${fmt(gr.sv, 2)} (p ${fmt(gr.pEN, 2)})${gr.exceeds ? ' ⚠' : ''}${gr.shifted ? ' ↔' : ''}`), cell(String(st.n)),
            cell(fmt(st.Em, 1)), cell(fmt(st.Emin, 1)), cell(fmt(st.Emax, 1)), cell(fmt(st.Uo, 2)), cell(fmt(st.g2, 2)),
            cell(row.checks.length ? row.checks.map((c) => `${c.key} ${kararImi(c.ok)} (${c.req == null ? t('gerekli Em girilmemiş') : fmt(c.req, c.key === 'Em' ? 0 : 2)})`).join(' ') : st.Lm != null ? `L ${fmt(st.Lm, 1)} cd/m²` : '—', ok === false ? 'bad' : ''));
        });
        out.replaceChildren(
          h('div', {}, tn('{n} armatür · MF {MF} · {mode}', last.nLum, { MF: fmt(MF, 2), mode: last.nInd ? tn('doğrudan + dolaylı bileşen (radyozite; {n} yüzey)', last.nInd) : t('yalnız doğrudan bileşen') })),
          h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...[t('Yüzey'), t('Tür'), tc('büyüklük', 'Ölçü'), t('Hücre m'), 'n', 'Em lx', 'Emin', 'Emax', 'Uo', 'g2', t('Gereksinim')].map(th)), ...trs),
          ...last.warnings.map((w) => h('div', { class: 'bad' }, '⚠ ' + w)),
          h('div', { class: 'muted' }, t('Hücre: hesap hücresi boyutu (p: EN 12464-1 üst sınırı; ⚠ kullanıcı aralığı p\'yi aşıyor; ↔ armatür hizasından kaçınmak için hücre sayısı artırıldı). Uo = Emin/Em, g2 = Emin/Emax.')));
        // sonuçlar belgeye (UID'ye göre; aynı yüzeyin eski sonucu değişir)
        const store2 = results(ed.doc);
        const recs = last.rows.filter((r) => r.r).map((r) => resultRecord(r, MF, last.nLum)).filter(Boolean);
        const keep = new Set(recs.map((r) => r.uid));
        store2.results = liveResults(ed.doc).filter((r) => !keep.has(r.uid)).concat(recs.filter((r) => r.uid != null));
        return true;
      } catch (err) { last = null; out.replaceChildren(h('div', { class: 'bad' }, err.message)); return false; }
    };
    const write = () => {
      if (!last && !calc()) return;
      const ents = resultEntities(last.rows, last.toM, P);
      if (!ents.length) { H.toast(t('Yazılacak sonuç yok'), true); return; }
      ensureLayer(ed.doc);
      // yüzey başına bir grup: hesaplanamayan yüzeyin eski yazısı da silinir (eski "uygun" kalmaz)
      const W = registry.results, label = t('Hesap yüzeyi sonuçları ({n})', { n: last.rows.filter((r) => r.r).length });
      const groups = W && [...new Set(last.rows.map((r) => r.e))].map((e) => ({ keys: [W.resultKey('yuzey', ensureUid(e))], ents: resultEntities(last.rows.filter((r) => r.e === e), last.toM, P) }));
      let note = '';
      if (W) note = W.replacedNote(W.writeResults(ed.doc, label, groups).removed); else ed.doc.addEntities(label, ents); // src/written.js
      H.renderLayers?.();
      save();
      H.toast(tn('{n} nesne {LAYER} katmanına yazıldı; sonuçlar rapora kaydedildi', ents.length, { LAYER }) + note);
      resolve(true); close();
    };
    f.append(h('h2', {}, t('Hesap yüzeyleri — EN 12464-1 ızgarası, Em / Emin / Emax / Uo / g2')), g, out,
      h('p', { class: 'note' }, t(ASSUME)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { save(); resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: calc }, t('Hesapla')),
        h('button', { class: 'btn primary', type: 'button', onclick: write }, t('Çizime yaz ve rapora kaydet'))));
  });
});
registerMenuItem({ label: t('Hesap yüzeylerini hesapla (Em, Uo, g2, gereksinim)…'), kbd: 'YUZEYHESAP', run: () => getHost().editor.run('calcsurfrun') });

// ---------------------------------------------------------------- AYDKURAL: kural tablosu (JSON)

registerCommand(['AYDKURAL', 'EN12464', 'EN12464KURAL', 'LIGHTRULES'], 'lightrules');
registerAction('lightrules', () => {
  const H = getHost(), { h } = H;
  const S = store();
  H.openDlg((f, resolve, close) => {
    const ta = h('textarea', { style: 'width:100%;height:340px;font-family:monospace;font-size:12px', spellcheck: false });
    ta.value = JSON.stringify(S.rules || DEFAULT_RULES_JSON, null, 2);
    const msg = h('div', { class: 'result' });
    const parse = () => { try { return JSON.parse(ta.value); } catch (err) { msg.replaceChildren(h('div', { class: 'bad' }, t('JSON okunamadı: {message}', { message: err.message }))); return null; } };
    const check = () => {
      const j = parse(); if (!j) return null;
      const { rules, errors } = validateRules(j);
      msg.replaceChildren(errors.length ? h('div', { class: 'bad' }, errors.join('; '))
        : h('div', {}, tn('Geçerli · ızgara p = {k}·{base}^log10(d) ≤ {pMax} m · yakın çevre {band} m, Uo ≥ {Uo} · arka plan {band2} m, Em oranı {ratio}, Uo ≥ {Uo2} · {n} profil · {verified}', rules.profiles.length, { k: rules.grid.k, base: rules.grid.base, pMax: rules.grid.pMax, band: rules.surround.band, Uo: rules.surround.Uo, band2: rules.background.band, ratio: fmtNum(+rules.background.ratio, 3), Uo2: rules.background.Uo, verified: rules.verified ? t('doğrulandı') : t('DOĞRULANMAMIŞ') })));
      return errors.length ? null : j;
    };
    f.append(h('h2', {}, t('EN 12464-1 kural tablosu (hesap yüzeyleri)')), ta, msg,
      h('p', { class: 'note' }, t('Değerler ikincil kaynaklara dayanır ve programla gelen profiller kurgusal örnektir. Yürürlükteki TS EN 12464-1 ile doğruladıktan sonra "dogrulandi": true yapın. Kaydedilen tablo proje verisinde (.vcad) tutulur.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('Kapat')),
        h('button', { class: 'btn', type: 'button', onclick: check }, t('Doğrula')),
        h('button', { class: 'btn', type: 'button', onclick: () => { ta.value = JSON.stringify(DEFAULT_RULES_JSON, null, 2); check(); } }, t('Örneğe dön')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { const j = check(); if (!j) return; S.rules = j; save(); H.toast(t('Kural tablosu projeye kaydedildi')); resolve(true); close(); } }, t('Projeye kaydet'))));
    check();
  });
});
registerMenuItem({ label: t('EN 12464-1 kural tablosu (JSON)…'), kbd: 'AYDKURAL', run: () => getHost().editor.run('lightrules') });

// ---------------------------------------------------------------- rapor

registerReportSection((D, ctx) => {
  const H = getHost();
  const doc = H?.modelDoc || H?.doc;
  const res = currentResults(doc);
  if (!res.length) return;
  const f = ctx?.f || ((v, d = 2) => (v == null || v === '' || !Number.isFinite(+v) ? '—' : (+v).toLocaleString(numLocale(getOutLang()), { maximumFractionDigits: d })));
  const R = rulesNow();
  D.heading(tOut('Hesap yüzeyleri — EN 12464-1 ızgarası (doğrudan bileşen)'), 2);
  D.para(tOut('Izgara: p = 0,2 x 5^log10(d) (d: hesap alanının uzun kenarı, p <= 10 m; hücre en/boy <= 2; hesap noktaları hücre merkezleri; mahal yüzeyinde duvar dibi kenar bandı çıkarılır). ')
    + tOut('Em: nokta değerlerinin aritmetik ortalaması, Uo = Emin / Em, g2 = Emin / Emax. Yakın çevre ve arka plan görev alanının dış ötelemesiyle türetilir ve mahal sınırıyla kırpılır. ')
    + tOut('Kural tablosu: {label}{unverified}; madde: {clause}.', { label: nameOut(R.label) || tOut('kullanıcı'), unverified: R.verified ? '' : tOut(' (DOĞRULANMAMIŞ — TS EN 12464-1 ile kontrol edilmelidir)'), clause: srcOut(R.grid.clause) || '—' }), 9);
  const rows = [...res].sort((a, b) => String(a.parent || a.uid).localeCompare(String(b.parent || b.uid)) || (a.parent ? 1 : 0) - (b.parent ? 1 : 0));
  D.table([{ t: tOut('Yüzey'), w: 22 }, { t: tcOut('büyüklük', 'Ölçü'), w: 7 }, { t: tOut('Hücre m'), w: 11, align: 'right' }, { t: 'n', w: 6, align: 'right' }, { t: 'Em lx', w: 9, align: 'right' }, { t: 'Emin', w: 8, align: 'right' },
    { t: 'Emax', w: 8, align: 'right' }, { t: 'Uo', w: 6, align: 'right' }, { t: 'g2', w: 6, align: 'right' }, { t: tOut('Gerekli Em / Uo'), w: 13, align: 'right' }, { t: tOut('Sonuç'), w: 9 }],
  rows.map((r) => [autoNameOut(r.name) || '—', r.measure || '', `${f(r.su, 2)}x${f(r.sv, 2)}`, f(r.n, 0), f(r.Em, 1), f(r.Emin, 1), f(r.Emax, 1), f(r.Uo, 2), f(r.g2, 2),
    r.reqEm != null || r.reqUo != null ? `${f(r.reqEm, 0)} / ${f(r.reqUo, 2)}` : '—', r.stale ? tOut('BAYAT') : r.ok === true ? tOut('uygun') : r.ok === false ? tOut('UYGUN DEĞİL') : r.reqEm != null || r.reqUo != null ? kararMetni(null, { out: true }) : '—']), { pt: 7.5 });
  const bayat = res.filter((r) => r.stale), eski = res.filter((r) => r.unverified);
  const eksik = res.filter((r) => r.skipped > 0);
  const ad = (l) => l.map((r) => autoNameOut(r.name) || '—'), sinirli = (r) => r.reqEm != null || r.reqUo != null;
  sectionVerdict(ctx, tOut('Hesap yüzeyleri — EN 12464-1 ızgarası (doğrudan bileşen)'), { bad: ad(res.filter((r) => !r.stale && r.ok === false)),
    unk: ad(res.filter((r) => !r.stale && r.ok !== false && (r.skipped > 0 || r.unverified || (r.ok !== true && sinirli(r))))), stale: bayat.map((r) => `${ad([r])[0]} (${r.stale})`) });
  if (eksik.length) D.para(skippedNote(eksik.map((r) => `${r.name || '—'}: ${r.skipped}`)), 9, { bold: true });
  if (bayat.length) D.para(tOut('BAYAT sonuç: çizim ya da ayarlar hesaptan sonra değişti, uygunluk kararı verilmedi — YUZEYHESAP ile yeniden hesaplayın: {list}', { list: bayat.map((r) => `${r.name || '—'} (${r.stale})`).join('; ') }), 9, { bold: true });
  if (eski.length) D.para(tOut('Eski sürümle kaydedilmiş sonuç; çizimle güncelliği kontrol edilemedi — YUZEYHESAP ile yeniden hesaplayın: {list}', { list: eski.map((r) => r.name || '—').join('; ') }), 9, { bold: true });
  D.para(tOut('Kabuller: {text}', { text: tOut(ASSUME) }), 8.5, { color: '0.3 0.3 0.35' });
});

// test / iç kullanım
export const _internal = { geomOf, vertsOf, patchDef, cleanResult, resultEntities, lumKind, loopsArea, computeAll, buildScene, rulesNow, calcLumKind, liveResults, currentResults, sceneFp };
