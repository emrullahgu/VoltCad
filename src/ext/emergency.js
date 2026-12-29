// EN 1838 acil (güvenlik) aydınlatması paketi — komutlar, nesne etiketleri, kalıcılık ve kural motoru bağlantısı.
// Saf hesap: src/light/emergency.js · Sınır tablosu: src/rules/en1838.json · Belge: docs/features/emergency.md
//   KACISYOLU, KAÇIŞYOLU, ESCAPEROUTE       seçili polyline/çizgileri kaçış yolu merkez hattı olarak etiketler (genişlik) ve denetler
//   ANTIPANIK, ANTİPANİK, ANTIPANIC          seçili kapalı polyline'ları anti-panik (açık) alan olarak etiketler ve denetler
//   YUKSEKRISK, YÜKSEKRİSK, HIGHRISK         seçili kapalı polyline'ları yüksek riskli görev alanı olarak etiketler (E_görev, görev düzlemi)
//   ISARETKONTROL, İŞARETKONTROL, SIGNCHECK  güvenlik işareti görüş mesafesi (d = Z·h) ve kaçış yolu kapsamı; seçili blokları işaret olarak etiketler
//   VURGUNOKTA, EMPOINT                      seçili blokları vurgu noktası (yangın ekipmanı, ilk yardım, alarm butonu, çıkış …) olarak etiketler
//   ACILTIP, ACİLTİP, EMTYPE                 armatür tiplerinin acil verisi: Φ_acil / BLF, süre, işletme, besleme; genel ayarlar
//   ACILDENETIM, ACİLDENETİM, EMCHECK        tüm etiketli nesneleri denetler, sonucu gösterir ve kural motoruna (MESAJLAR) aktarır
//   ACILKURAL, ACİLKURAL, EMRULES            EN 1838 sınır tablosu: kullanıcı JSON'u yükle / varsayılana dön / indir
//   ACILETIKETSIL, EMUNTAG                   seçili nesnelerin acil etiketini kaldırır
// Etiket nesnenin _acil alanındadır: .vcad'de nesneyle, DXF 2004'te VOLTCAD XDATA'sında (_acil) saklanır.
// Belge ayarları (acil tip kayıtları, parametreler, kullanıcı sınır tablosu) .vcad belge verisinde (registerNativeHook 'emergency').
import { newItemId } from '../itemid.js';
import { insXY, planAngle } from '../ocs.js';
import { flatToWorld } from '../geometry.js';
import {
  registerCommand, registerAction, registerMenuItem, registerNativeHook, registerXdataField, registerReportSection, getHost, extData,
} from '../ext-api.js';
import { registerPack, getPack } from '../rules.js';
import { R as RULES_STATE, runCheck as runRuleCheck } from './rules.js';
import {
  rulesTable, validateRules, parseRulesJson, DEFAULT_RULES, normEmergency, emergencyTypes, sampleEmergencyType, evalRoute, antiPanic, highRisk,
  emphasisCheck, glareCheck, signCoverage, signDistance, durationCheck, typeRa, toFindings, summaryLine, toPts, routeSamples,
  EMPHASIS_KINDS, MODES, SUPPLIES, DISCLAIMER, disclaimerOut, SAMPLE_LABEL, fmtTr, fmtO,
} from '../light/emergency.js';
import { resolveInstances, prepareScene } from '../light/illum.js';
import { typesFromLibrary } from '../light/phfile.js';
import { luminairesFromInserts } from '../photometry.js';
import { bulgePts } from '../geometry.js';
import { ARRAY_BLOCK_RE } from '../arrays.js';
import { effName } from '../light/emergonly.js';
import { validUid } from '../uid.js';
import { sectionVerdict } from '../rules/calcfind.js';
import { t, tn, tOut, tc } from '../i18n.js';
import { tData } from '../i18n-data.js';
import { toOut } from '../i18nout.js';
import { alanDenetimi, geriAl, kararImi, sayi } from '../karar.js';

export const LAYER = 'E-ACIL-HESAP';
const SAMPLE_ID = 'ACIL-ORNEK';
/** Başlangıç değerleri — PROJE KABULÜDÜR (standart değeri değildir) */
export const DEFAULT_PARAMS = Object.freeze({
  MF: 0.8, Hm: 2.8, step: 0.5, spacing: 'auto', defType: '', sampleFlux: 200, requiredMin: 60, width: 1.2, Etask: 300, wp: 0.85,
  signH: 0.15, signIllum: 'ic', equipMeasure: '', wallLayers: 'DUVAR,WALL,A-WALL', markers: true,
});

// ---------------------------------------------------------------- belge durumu (.vcad)

const states = new WeakMap();
/** Belgenin acil durumu: {params, recs: {tipKodu: kayıt}, rules: kullanıcı tablosu | null, last: son sonuç} */
export function docState(doc) {
  if (!doc || typeof doc !== 'object') return { params: { ...DEFAULT_PARAMS }, recs: {}, rules: null, last: null };
  let s = states.get(doc);
  if (!s) { s = { params: { ...DEFAULT_PARAMS }, recs: {}, rules: null, last: null }; states.set(doc, s); }
  return s;
}
const modelDoc = (H = getHost()) => H?.modelDoc || H?.doc || null;
/** Etkin sınır tablosu (kullanıcı tablosu varsayılanın üzerine) */
export const activeRules = (doc = modelDoc()) => rulesTable(docState(doc).rules);

function cleanParams(p) {
  const out = { ...DEFAULT_PARAMS };
  if (!p || typeof p !== 'object') return out;
  for (const k of Object.keys(DEFAULT_PARAMS)) {
    if (!(k in p)) continue;
    const d = DEFAULT_PARAMS[k], v = p[k];
    if (typeof d === 'number') { const n = sayi(v); if (n != null && n >= 0) out[k] = n; } // boş alan 0 değildir: varsayılan kalır
    else if (typeof d === 'boolean') out[k] = !!v;
    else if (k === 'spacing') out[k] = v === 'auto' || !(+v > 0) ? 'auto' : +v;
    else out[k] = String(v ?? '').slice(0, 200);
  }
  if (!(out.MF > 0 && out.MF <= 1)) out.MF = DEFAULT_PARAMS.MF;
  if (!['ic', 'dis'].includes(out.signIllum)) out.signIllum = 'ic';
  if (!['', 'Eh', 'Ev'].includes(out.equipMeasure)) out.equipMeasure = '';
  return out;
}
export function saveNative(doc) {
  if (!states.has(doc)) return undefined;
  const s = docState(doc);
  const changed = Object.keys(DEFAULT_PARAMS).some((k) => s.params[k] !== DEFAULT_PARAMS[k]);
  if (!changed && !Object.keys(s.recs).length && !s.rules) return undefined;
  return { v: 1, params: { ...s.params }, recs: JSON.parse(JSON.stringify(s.recs)), rules: s.rules ? JSON.parse(JSON.stringify(s.rules)) : null };
}
export function loadNative(doc, data) {
  const s = docState(doc);
  s.params = cleanParams(data?.params);
  s.recs = {};
  if (data?.recs && typeof data.recs === 'object') for (const [k, v] of Object.entries(data.recs).slice(0, 500)) s.recs[String(k).slice(0, 64)] = normEmergency(v);
  s.rules = null;
  if (data?.rules && typeof data.rules === 'object' && !validateRules(rulesTable(data.rules)).length) s.rules = data.rules;
  s.last = null;
}
registerNativeHook({ key: 'emergency', save: (doc) => saveNative(doc), load: (doc, data) => loadNative(doc, data) });
const markDirty = (doc) => { if (doc && typeof doc === 'object') doc.dirty = true; };

// ---------------------------------------------------------------- nesne etiketi (_acil)

export const TAG_KINDS = { route: t('Kaçış yolu'), antipanic: t('Anti-panik alanı'), highrisk: t('Yüksek riskli görev alanı'), emphasis: t('Vurgu noktası'), sign: t('Güvenlik işareti'), lum: t('Acil armatür') };
/** Sonuç etiketlerine (PDF raporu, sonuç verisi) giden tür adı: arayüz dili değil, belgenin çıktı dili */
export function tagKindOut(k) {
  switch (k) {
    case 'route': return tOut('Kaçış yolu');
    case 'antipanic': return tOut('Anti-panik alanı');
    case 'highrisk': return tOut('Yüksek riskli görev alanı');
    case 'emphasis': return tOut('Vurgu noktası');
    case 'sign': return tOut('Güvenlik işareti');
    case 'lum': return tOut('Acil armatür');
    default: return String(k ?? '');
  }
}
/** Etiketi doğrular / sınırlar: {k, w?, Et?, wp?, t?, az?, h?, il?, ad?} */
export function sanitizeTag(o) {
  if (!o || typeof o !== 'object' || !(o.k in TAG_KINDS)) return null;
  const r = { k: o.k };
  const pos = (key, max = 1e6) => { const v = +o[key]; if (o[key] !== '' && o[key] != null && Number.isFinite(v) && v > 0 && v <= max) r[key] = v; };
  if (o.k === 'route') pos('w', 100);
  if (o.k === 'highrisk') { pos('Et', 1e5); const v = sayi(o.wp); if (v != null && v >= 0 && v <= 100) r.wp = v; }
  if (o.k === 'emphasis') { if (o.t in EMPHASIS_KINDS) r.t = o.t; else return null; const a = +o.az; if (o.az !== '' && o.az != null && Number.isFinite(a)) r.az = a; }
  if (o.k === 'sign') { pos('h', 10); if (o.il === 'ic' || o.il === 'dis') r.il = o.il; }
  if (typeof o.ad === 'string' && o.ad.trim()) r.ad = o.ad.trim().slice(0, 60);
  if (o.k === 'route' && !r.w) return null;
  if (o.k === 'highrisk' && !r.Et) return null;
  return r;
}
registerXdataField({
  key: '_acil', label: t('Acil aydınlatma etiketi (EN 1838)'),
  get: (e) => { const tl = sanitizeTag(e?._acil); return tl ? JSON.stringify(tl) : undefined; },
  set: (e, v) => { try { const tl = sanitizeTag(JSON.parse(v)); if (tl) e._acil = tl; } catch { /* yok say */ } },
});

const isPoly = (e) => e?.type === 'LWPOLYLINE' || e?.type === 'POLYLINE2D';
const isClosedPoly = (e) => isPoly(e) && (e.flag & 1) && (e.vertices?.length || 0) >= 3;
const isLineish = (e) => e?.type === 'LINE' || (isPoly(e) && (e.vertices?.length || 0) >= 2);
/** Polyline / çizgi köşeleri (dünya, düz dizi; OCS Z = −1 aynalı polyline'da x çevrilir) */
export function entityPts(e, closed = false) {
  if (e?.type === 'LINE') return [e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y];
  const r = bulgePts(e.vertices || [], closed);
  return flatToWorld(e, r);
}
const scaleFlat = (a, k) => a.map((v) => v * k);

/**
 * Etiket değişiklikleri (uygulanmaz): {changes: [{id, before, after}], tags: Map(id → etiket | null)}.
 * Komutlar bunları işaretleyici değişiklikleriyle TEK commit'te uygular (tek geri alma adımı).
 */
export function tagChanges(doc, ids, tag) {
  const tl = tag ? sanitizeTag(tag) : null;
  if (tag && !tl) throw new Error(t('Geçersiz etiket'));
  const changes = [], tags = new Map();
  for (const id of ids) {
    const e = doc.items.get(id)?.e;
    if (!e || tags.has(id)) continue;
    const before = structuredClone(e), after = structuredClone(e);
    if (tl) after._acil = { ...tl }; else delete after._acil;
    changes.push({ id, before, after });
    tags.set(id, tl ? { ...tl } : null);
  }
  return { changes, tags };
}
/** Seçili nesnelere etiket yazar (tek geri alma adımı) → etiketlenen sayı */
export function tagEntities(doc, ids, tag, label = t('Acil aydınlatma etiketi')) {
  const { changes } = tagChanges(doc, ids, tag);
  if (!changes.length) return 0;
  doc.commit(`${label} (${changes.length})`, changes);
  return changes.length;
}

// ---------------------------------------------------------------- acil armatürler

const YES = new Set(['1', 'E', 'EVET', 'Y', 'YES', 'X', 'TRUE', 'ACIL', 'ACİL']);
const SIGN_RE = /ACIL_?YON|ACİL_?YÖN|EXIT|CIKIS|ÇIKIŞ|ISARET|İŞARET|SIGN/i;
const attr = (e, tags) => { for (const a of e?.attribs || []) if (tags.includes(String(a?.tag || '').toUpperCase())) { const v = typeof a.text === 'object' ? a.text?.text : a.text; if (String(v ?? '').trim()) return String(v).trim(); } return null; };
/** Ekleme acil armatür mü: VC_ACIL_AYD (dinamik armatürde "Acil" durumu dahil), ACIL özniteliği, _acil.k = 'lum' ya da blok adı */
export function isEmergencyInsert(e) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return false;
  if (e._acil?.k === 'lum') return true;
  if (e._acil?.k) return false;
  if (effName(e) === 'VC_ACIL_AYD') return true;
  const a = attr(e, ['ACIL', 'ACİL', 'EMERGENCY', 'EM']);
  if (a != null) return YES.has(a.toLocaleUpperCase('tr-TR'));
  return /ACIL|ACİL|EMERG/i.test(e.name) && !SIGN_RE.test(e.name) && !/^VC_/i.test(e.name);
}
function hasEmergency(blocks, name, depth = 0, seen = new Set()) {
  if (depth > 8 || seen.has(name)) return false;
  seen.add(name);
  return !!blocks?.get?.(name)?.entities?.some((x) => x?.type === 'INSERT' && x.name && (isEmergencyInsert(x) || hasEmergency(blocks, x.name, depth + 1, seen)));
}
function emKind(e, blocks) {
  if (e?.type !== 'INSERT' || !e.name || e.name.startsWith('*')) return null;
  if (isEmergencyInsert(e)) return 'leaf';
  if (ARRAY_BLOCK_RE.test(e.name) || (!/^VC_/i.test(e.name) && hasEmergency(blocks, e.name))) return 'container';
  return null;
}
const modelEnts = (doc) => (doc?.order || []).map((id) => [id, doc.items.get(id)?.e]).filter(([, e]) => e);
/** Model nesneleri; tags (Map id → etiket | null) verilirse o nesnelerin _acil alanı henüz uygulanmamış etiketle görünür */
const entsWith = (doc, tags = null) => (tags?.size ? modelEnts(doc).map(([id, e]) => {
  if (!tags.has(id)) return [id, e];
  const tl = tags.get(id), v = { ...e };
  if (tl) v._acil = tl; else delete v._acil;
  return [id, v];
}) : modelEnts(doc));

/** Armatür tipleri: fotometri kütüphanesi (FOTOMETRI) + kurgusal örnek tip; acil akı çarpanları uygulanmış */
export function libraryTypes(doc = modelDoc()) {
  const s = docState(doc);
  let base = [], errors = [];
  try { const ph = extData('photometry', {}); if (ph?.types?.length) ({ types: base, errors } = typesFromLibrary(ph)); } catch (err) { errors = [err.message]; }
  const all = [...base.filter((tl) => tl.id !== SAMPLE_ID), sampleEmergencyType(s.params.sampleFlux, SAMPLE_ID)];
  return { types: emergencyTypes(all, s.recs), errors, real: base.length };
}

/** Çizimdeki acil armatür örnekleri (m) */
export function emergencyInstances(doc, types, P, toM, ents = modelEnts(doc)) {
  const blocks = doc.blocks;
  const issues = [];
  const out = [];
  for (const [, e] of ents) {
    const kind = emKind(e, blocks);
    if (!kind) continue;
    const lums = luminairesFromInserts([e], 0, { blocks, classify: (x) => emKind(x, blocks) });
    for (const L of lums) {
      const R = resolveInstances([L], { types, blockMap: {}, defaultType: P.defType || SAMPLE_ID, Hm: sayi(P.Hm) ?? NaN, toM, useElev: true });
      issues.push(...R.issues);
      for (const inst of R.instances) out.push({ ...inst, uid: validUid(e.uid) ? e.uid : null });
    }
  }
  return { instances: out, issues };
}

// ---------------------------------------------------------------- analiz

const toMOf = (H) => { const u = +H?.unitMm?.(); return u > 0 ? u / 1000 : 0.001; };
/** Ekleme dönüşünden varsayılan yüz yönü [rad]: blok yerel −Y'ye bakar (dönüş 0'da planda aşağı) — işaret ve vurgu noktası için ortak kabul */
export const faceDir = (e) => planAngle(e, (e?.rotation || 0) - Math.PI / 2);
/**
 * Etiketli tüm nesneleri denetler.
 * tags: henüz uygulanmamış etiketler (Map id → etiket | null) — komut etiketi ve işaretleyicileri tek adımda yazmak için.
 * @returns {{results, findings, instances, issues, types, rules, at}}
 */
export function analyze(doc = modelDoc(), { H = getHost(), only = null, tags = null } = {}) {
  if (!doc?.items) throw new Error(t('Çizim yok'));
  const st = docState(doc), P = st.params, rules = activeRules(doc);
  const toM = toMOf(H);
  const ents = entsWith(doc, tags);
  const { types, errors } = libraryTypes(doc);
  const { instances, issues } = emergencyInstances(doc, types, P, toM, ents);
  const scene = prepareScene(instances, types, { MF: +P.MF || 1 });
  const want = (k) => !only || only.includes(k);
  const results = [];
  const tagged = ents.filter(([, e]) => sanitizeTag(e._acil));
  const routes = [];
  for (const [id, e] of tagged) {
    const tl = sanitizeTag(e._acil);
    const label = tl.ad || `${tagKindOut(tl.k)} #${id}`;
    const uid = validUid(e.uid) ? e.uid : null;
    try {
      if (tl.k === 'route' && isLineish(e)) {
        const pts = toPts(scaleFlat(entityPts(e, isClosedPoly(e)), toM));
        routes.push({ pts, label, uid, w: tl.w });
        if (want('route')) results.push({ ...evalRoute(scene, { pts, width: tl.w, label }, { step: +P.step || 0.5, rules }), uid, id });
      } else if (tl.k === 'antipanic' && isClosedPoly(e) && want('antipanic')) {
        results.push({ ...antiPanic(scene, { ring: scaleFlat(entityPts(e, true), toM), label }, { spacing: P.spacing, rules }), uid, id });
      } else if (tl.k === 'highrisk' && isClosedPoly(e) && want('highrisk')) {
        results.push({ ...highRisk(scene, { ring: scaleFlat(entityPts(e, true), toM), Etask: tl.Et, wp: tl.wp ?? +P.wp, label }, { spacing: P.spacing, rules }), uid, id });
      }
    } catch (err) { issues.push(`${label}: ${err.message}`); }
  }
  // vurgu noktaları
  if (want('emphasis')) {
    const pts = [];
    for (const [id, e] of tagged) {
      const tl = sanitizeTag(e._acil);
      if (tl.k !== 'emphasis' || !e.insertionPoint) continue;
      const [x, y] = insXY(e);
      pts.push({ x: x * toM, y: y * toM, kind: tl.t, az: tl.az ?? (faceDir(e) * 180) / Math.PI, label: tl.ad || `${EMPHASIS_KINDS[tl.t]} #${id}`, labelOut: tl.ad || `${toOut(EMPHASIS_KINDS[tl.t])} #${id}`, uid: validUid(e.uid) ? e.uid : null });
    }
    if (pts.length) results.push(...emphasisCheck(scene, pts, { rules, measure: P.equipMeasure || null }));
  }
  // işaretler
  if (want('signs')) {
    const sg = signsOf(ents, P, toM);
    if (sg.length && routes.length) {
      const segs = wallSegments(doc, P, toM);
      for (const r of routes) {
        const S = routeSamples(r.pts, r.w, { step: Math.max(+P.step || 0.5, 1), rules });
        const cov = signCoverage(sg, S.strips[Math.floor(S.strips.length / 2)].centre, { rules, segments: segs });
        const gap = cov.points.find((p) => !p.ok);
        results.push({ kind: 'signs', label: r.label, uid: r.uid, ok: cov.ok, covered: cov.covered, total: cov.total, firstGap: gap ? { x: gap.x, y: gap.y } : null, signs: cov.signs.length, clause: `EN 1838 ${rules.isaret.madde}` });
      }
    }
  }
  // armatür düzeyi: kamaşma, süre, Ra, akı verisi
  if (want('lum') && instances.length) {
    const kind = results.some((r) => r.kind === 'highrisk') && !results.some((r) => r.kind === 'route' || r.kind === 'antipanic') ? 'yuksek_risk' : 'kacis';
    for (const g of glareCheck(instances, { rules, kind })) results.push(g);
    const used = new Map();
    for (const i of instances) if (!used.has(i.type.id)) used.set(i.type.id, i.type);
    for (const [id, T] of used) {
      const em = T.em || {};
      const d = durationCheck(em, P.requiredMin, rules);
      results.push({ kind: 'duration', typeId: id, ...d });
      results.push({ kind: 'ra', typeId: id, value: typeRa(T), limit: +rules.genel.ra_min });
      results.push({ kind: 'flux', typeId: id, src: em.src, over: !!em.over, sample: !!T.sample, k: em.k, emFlux: em.emFlux });
    }
  }
  const findings = toFindings(results);
  const res = { results, findings, instances, issues: [...errors, ...issues], types, rules, only, at: new Date().toISOString(), nLum: instances.length };
  st.last = res;
  return res;
}

/**
 * Rapora girecek sonuç: denetim GÜNCEL çizimde ve BÜTÜN ölçütlerle yeniden çalıştırılır. Silinen armatürle eski "uygun" yazılmaz;
 * yalnız bir ölçütü denetleyen son komut (KACISYOLU) yetersiz alanları rapordan düşürmez. Yeniden açılan dosyada son denetim yoktur:
 * etiketli nesne varsa ilk kez denetlenir. Etiket de denetim de yoksa null.
 */
export function currentLast(doc = modelDoc()) {
  if (!doc?.items) return null;
  const last = docState(doc).last;
  if (!last?.results && !modelEnts(doc).some(([, e]) => sanitizeTag(e._acil))) return null;
  const now = analyze(doc);
  if (!now.results.length && last?.results?.length) docState(doc).last = last; // denetlenen nesneler silindi: bölüm rapordan sessizce düşmez
  return now;
}

/** Güvenlik işaretleri: _acil.k = 'sign' etiketli ya da adı işaret kalıbına uyan eklemeler */
function signsOf(ents, P, toM) {
  const out = [];
  for (const [, e] of ents) {
    if (e.type !== 'INSERT' || !e.insertionPoint) continue;
    const tl = sanitizeTag(e._acil);
    if (tl ? tl.k !== 'sign' : !SIGN_RE.test(effName(e) || '')) continue;
    const ah = +String(attr(e, ['ISARET_H', 'İŞARET_H', 'SIGN_H']) ?? '').replace(',', '.');
    const ai = String(attr(e, ['ISARET_AYD', 'SIGN_ILLUM']) ?? '').toLowerCase();
    const h = tl?.h || (ah > 0 ? ah : +P.signH);
    const il = tl?.il || (ai.startsWith('d') || ai.startsWith('e') ? 'dis' : ai.startsWith('i') ? 'ic' : P.signIllum);
    // işaret yüzü: blok yerel −Y yönüne (dönüş 0'da planda aşağı) bakar — vurgu noktasıyla aynı kabul (faceDir)
    const dir = faceDir(e);
    const [x, y] = insXY(e);
    out.push({ x: x * toM, y: y * toM, dir: tl?.az != null ? (tl.az * Math.PI) / 180 : dir, h, illum: il, uid: validUid(e.uid) ? e.uid : null });
  }
  return out;
}
/** Duvar parçaları (görüş hattı engeli): adı kalıplardan birini içeren katmanlardaki çizgi / polyline'lar */
function wallSegments(doc, P, toM) {
  const pats = String(P.wallLayers || '').split(/[,;]/).map((s) => s.trim().toLocaleUpperCase('tr-TR')).filter(Boolean);
  if (!pats.length) return [];
  const segs = [];
  for (const [, e] of modelEnts(doc)) {
    const L = String(e.layer || '').toLocaleUpperCase('tr-TR');
    if (!pats.some((p) => L.includes(p)) || !isLineish(e)) continue;
    const a = scaleFlat(entityPts(e, isClosedPoly(e)), toM);
    for (let i = 2; i < a.length; i += 2) segs.push([[a[i - 2], a[i - 1]], [a[i], a[i + 1]]]);
    if (segs.length > 20000) break;
  }
  return segs;
}

// ---------------------------------------------------------------- kural motoru (MESAJLAR)

const ctxCache = new WeakMap();
function resultsFor(ctx) {
  if (!ctx || typeof ctx !== 'object') return null;
  if (ctxCache.has(ctx)) return ctxCache.get(ctx);
  let r = null;
  const doc = ctx.doc;
  if (doc?.items && modelEnts(doc).some(([, e]) => sanitizeTag(e._acil))) {
    try { r = analyze(doc, { H: getHost() }); } catch (err) { r = { findings: [], error: err }; }
  }
  ctxCache.set(ctx, r);
  return r;
}
const byPrefix = (pre) => (tl, ctx) => {
  const r = resultsFor(ctx);
  if (r?.error && pre === 'EM.KACIS') throw r.error;
  return r ? r.findings.filter((f) => f.code.startsWith(pre)) : null;
};
export const PACK = {
  id: 'en1838', name: t('EN 1838 acil aydınlatma'), version: '1', source: 'en1838',
  desc: t('Etiketli kaçış yolları, anti-panik ve yüksek riskli alanlar, vurgu noktaları, işaretler ve acil armatürler (ACILDENETIM). Yalnız doğrudan bileşen.'),
  rules: [
    { code: 'EM.KACIS', scope: 'project', severity: 'error', title: t('Kaçış yolu aydınlık düzeyi / düzgünlük'), clause: 'EN 1838 4.2', fixCmd: 'KACISYOLU', check: byPrefix('EM.KACIS') },
    { code: 'EM.ANTIPANIK', scope: 'project', severity: 'error', title: t('Anti-panik alanı aydınlık düzeyi / düzgünlük'), clause: 'EN 1838 4.3', fixCmd: 'ANTIPANIK', check: byPrefix('EM.ANTIPANIK') },
    { code: 'EM.YR', scope: 'project', severity: 'error', title: t('Yüksek riskli görev alanı'), clause: 'EN 1838 4.4', fixCmd: 'YUKSEKRISK', check: byPrefix('EM.YR') },
    { code: 'EM.VURGU', scope: 'project', severity: 'warning', title: t('Vurgu noktası (armatür uzaklığı, ekipman aydınlık düzeyi)'), clause: 'EN 1838 4.1', fixCmd: 'VURGUNOKTA', check: byPrefix('EM.VURGU') },
    { code: 'EM.ISARET', scope: 'project', severity: 'warning', title: t('Güvenlik işareti görüş mesafesi / kapsam'), clause: 'EN 1838 5', fixCmd: 'ISARETKONTROL', check: byPrefix('EM.ISARET') },
    { code: 'EM.KAMASMA', scope: 'project', severity: 'warning', title: t('Acil armatür kamaşma sınırı'), clause: 'EN 1838 4.2 / 4.3', check: byPrefix('EM.KAMASMA') },
    { code: 'EM.ARMATUR', scope: 'project', severity: 'warning', title: t('Acil armatür verisi (süre, Ra, acil akı)'), clause: 'EN 1838 4.1', fixCmd: 'ACILTIP', check: (tl, ctx) => { const r = resultsFor(ctx); return r ? r.findings.filter((f) => /^EM\.(SURE|RA|AKI|ORNEK)/.test(f.code)) : null; } },
  ],
};
if (!getPack(PACK.id)) registerPack(PACK);

/** Kural motorunu (çalıştırılmışsa) yeniler */
function refreshRules() {
  try { if (RULES_STATE?.everRun) runRuleCheck({ quiet: true }); } catch (err) { console.warn('Kural denetimi', err); }
}

// ---------------------------------------------------------------- çizime işaretleyiciler

/** İşaretleyici sahiplik bayrağı: yeniden çalıştırmada yalnız bu bayrağı taşıyanlar silinir (kullanıcının katmana çizdikleri korunur) */
export const MARKER_FLAG = '_acilIsaret';
registerXdataField({
  key: MARKER_FLAG, label: t('Acil denetim işaretleyicisi (EN 1838)'),
  get: (e) => (e?.[MARKER_FLAG] ? '1' : undefined),
  set: (e, v) => { if (String(v) === '1') e[MARKER_FLAG] = 1; },
});
/** Başarısız denetim noktalarına daire + değer yazısı (E-ACIL-HESAP katmanı) */
export function markerEntities(res, toM, { textH = 0.15 } = {}) {
  const ents = [];
  const r0 = 0.25 / toM, th = textH / toM;
  for (const r of res.results) for (const c of r.checks || []) {
    if (c.ok !== false || !c.at) continue; // denetlenemeyen (null) nokta "başarısız" diye işaretlenmez
    const x = c.at.x / toM, y = c.at.y / toM;
    ents.push({ type: 'CIRCLE', layer: LAYER, colorIndex: 1, [MARKER_FLAG]: 1, center: { x, y, z: 0 }, radius: r0 });
    ents.push({ type: 'TEXT', layer: LAYER, colorIndex: 1, [MARKER_FLAG]: 1, text: `${c.labelOut ?? c.label}: ${fmtO(c.value, 2)}`, startPoint: { x: x + r0 * 1.2, y, z: 0 }, endPoint: { x: x + r0 * 1.2, y, z: 0 }, textHeight: th, rotation: 0, xScale: 1, halign: 0, valign: 0, styleName: 'Standard' });
  }
  return ents;
}
/** Belgede kullanılmayan nesne kimliği */
function allocId(doc) {
  let id;
  do id = newItemId(); while (doc.items.has(id));
  return id;
}
const sameMarker = (a, b) => !!a && Object.keys(b).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
/**
 * İşaretleyici değişiklikleri (uygulanmaz): eski işaretleyicileri (yalnız MARKER_FLAG taşıyanlar) siler, yenilerini ekler.
 * Sonuç öncekiyle aynıysa değişiklik yoktur: salt denetim geri alma yığınını büyütmez.
 */
export function markerChanges(doc, res, toM) {
  const old = modelEnts(doc).filter(([, e]) => e.layer === LAYER && e[MARKER_FLAG]);
  const ents = markerEntities(res, toM);
  if (old.length === ents.length && ents.every((n, i) => sameMarker(old[i][1], n))) return [];
  return [
    ...old.map(([id, e]) => ({ id, before: structuredClone(e), after: null })),
    ...ents.map((e) => ({ id: allocId(doc), before: null, after: e })),
  ];
}

// ---------------------------------------------------------------- komutlar

function selIds(ed, pred) { return [...(ed?.sel || [])].filter((id) => pred(ed.doc.items.get(id)?.e)); }
const say = (ed, m, bad = false) => ed?.app?.message?.(m, bad);

/**
 * Sonucu çalıştırır, mesaj verir, işaretleyicileri yazar.
 * tag: {changes, tags, label} (tagChanges) — etiket ve işaretleyiciler TEK commit'tir (tek geri alma adımı);
 * etiketsiz çalıştırmada işaretleyiciler değişmediyse commit yapılmaz.
 */
export function runAndReport(ed, only = null, { markers = null, tag = null } = {}) {
  const H = getHost();
  const doc = ed?.doc || modelDoc(H);
  const res = analyze(doc, { H, only, tags: tag?.tags || null });
  const P = docState(doc).params;
  const changes = [...(tag?.changes || [])];
  if (markers ?? P.markers) {
    try {
      const mc = markerChanges(doc, res, toMOf(H));
      if (mc.some((c) => c.after) && !doc.layers?.has?.(LAYER)) doc.addLayer?.(LAYER, '#ff3030');
      changes.push(...mc);
    } catch (err) { console.warn('Acil işaretleyiciler', err); }
  }
  if (changes.length) doc.commit(tag?.changes?.length ? `${tag.label} (${tag.changes.length})` : t('Acil denetim işaretleri'), changes);
  const nErr = res.findings.filter((f) => f.severity === 'error').length;
  const nWarn = res.findings.filter((f) => f.severity === 'warning').length;
  const nUn = res.findings.filter((f) => f.severity === 'unchecked').length;
  const lines = res.results.map(summaryLine).filter(Boolean);
  say(ed, t('EN 1838: {nLum} acil armatür · {n} alan/yol · {nErr} hata, {nWarn} uyarı{v}{v2}', { nLum: res.nLum, n: lines.length, nErr, nWarn, v: (nUn ? tn(' · {n} denetim kontrol edilemedi', nUn) : '') + (res.issues.length ? tn(' · {n} not', res.issues.length) : ''), v2: lines.length ? ' — ' + lines.slice(0, 2).join(' | ') : '' }), nErr > 0);
  refreshRules();
  return res;
}

/** Komut çekirdekleri (diyalogsuz; testler ve LISP için) */
export function cmdRoute(ed, ids, { width, name = '' } = {}) {
  const w = +String(width).replace(',', '.');
  if (!(w > 0 && w <= 100)) throw new Error(t('Kaçış yolu genişliği 0 < w ≤ 100 m olmalı'));
  const tag = { ...tagChanges(ed.doc, ids, { k: 'route', w, ad: name }), label: t('Kaçış yolu') };
  docState(ed.doc).params.width = w;
  return { n: tag.changes.length, res: runAndReport(ed, ['route', 'lum', 'signs'], { tag }) };
}
export function cmdArea(ed, ids, kind, { Etask, wp, name = '' } = {}) {
  const tag = kind === 'highrisk' ? { k: 'highrisk', Et: +String(Etask).replace(',', '.'), wp: sayi(wp), ad: name } : { k: 'antipanic', ad: name };
  if (kind === 'highrisk' && !(tag.Et > 0)) throw new Error(t('E_görev > 0 lx olmalı'));
  if (kind === 'highrisk' && !(tag.wp != null && tag.wp >= 0)) delete tag.wp;
  const tc = { ...tagChanges(ed.doc, ids, tag), label: TAG_KINDS[kind] };
  if (kind === 'highrisk') { docState(ed.doc).params.Etask = tag.Et; if (tag.wp != null) docState(ed.doc).params.wp = tag.wp; }
  return { n: tc.changes.length, res: runAndReport(ed, [kind, 'lum'], { tag: tc }) };
}
export function cmdEmphasis(ed, ids, { kind, az = '' } = {}) {
  if (!(kind in EMPHASIS_KINDS)) throw new Error(t('Bilinmeyen vurgu noktası türü'));
  const tag = { ...tagChanges(ed.doc, ids, { k: 'emphasis', t: kind, az }), label: t('Vurgu noktası') };
  return { n: tag.changes.length, res: runAndReport(ed, ['emphasis'], { tag }) };
}
export function cmdSigns(ed, ids, { h, illum } = {}) {
  const P = docState(ed.doc).params;
  let tag = null;
  if (ids.length) {
    const hh = +String(h ?? P.signH).replace(',', '.');
    if (!(hh > 0 && hh <= 10)) throw new Error(t('İşaret yüksekliği 0 < h ≤ 10 m olmalı'));
    tag = { ...tagChanges(ed.doc, ids, { k: 'sign', h: hh, il: illum === 'dis' ? 'dis' : 'ic' }), label: t('Güvenlik işareti') };
    P.signH = hh; P.signIllum = illum === 'dis' ? 'dis' : 'ic';
  }
  return runAndReport(ed, ['signs', 'emphasis'], { tag });
}

/** Basit form diyaloğu: fields [{key, label, value, type?: 'select', options?: [[v, t]]}] → değerler | null */
function formDialog(title, fields, note = '') {
  const H = getHost(), { h } = H;
  return H.openDlg((f, resolve, close) => {
    const inputs = {};
    const g = h('div', { class: 'prop-grid', style: 'grid-template-columns: 280px 1fr' });
    for (const fd of fields) {
      const el = fd.type === 'select'
        ? h('select', {}, ...fd.options.map(([v, tl]) => h('option', { value: v, selected: String(fd.value) === String(v) }, tl)))
        : h('input', { type: 'text', value: fd.value ?? '', placeholder: fd.placeholder || '' });
      inputs[fd.key] = el;
      g.append(h('label', {}, fd.label), el);
    }
    const ok = () => { const o = {}; for (const [k, el] of Object.entries(inputs)) o[k] = el.value; resolve(o); close(); };
    f.append(h('h2', {}, title), g, note ? h('p', { class: 'note' }, note) : '',
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: ok }, t('Tamam'))));
  });
}
function guard(ed, fn) {
  return Promise.resolve().then(fn).catch((err) => { console.error(err); say(ed, `EN 1838: ${err.message}`, true); });
}
const NOTE = t('{DISCLAIMER} Sınırlar EN 1838 (EN 1838:2013 değerleri; 2024 farkları doğrulanmalı) — ACILKURAL ile kendi tablonuzu yükleyin.', { DISCLAIMER });

registerCommand(['KACISYOLU', 'KAÇIŞYOLU', 'ESCAPEROUTE', 'EMROUTE'], 'em_route');
registerAction('em_route', (ed) => guard(ed, async () => {
  const ids = selIds(ed, isLineish);
  if (!ids.length) { say(ed, t('KACISYOLU: kaçış yolunun merkez hattını (polyline / çizgi) seçin'), true); return; }
  const P = docState(ed.doc).params;
  const v = await formDialog(t('Kaçış yolu (EN 1838 4.2)'), [
    { key: 'width', label: t('Yol genişliği w [m] (> 2 m: şeritlere bölünür)'), value: P.width },
    { key: 'name', label: t('Ad (isteğe bağlı)'), value: '' },
  ], t('Merkez hattında Emin ≥ {v} lx, orta bantta ≥ {v2} lx, Emax/Emin ≤ {v3}. {NOTE}', { v: activeRules(ed.doc).kacis_yolu.merkez_min_lx, v2: activeRules(ed.doc).kacis_yolu.bant_min_lx, v3: activeRules(ed.doc).kacis_yolu.oran_max, NOTE }));
  if (v) cmdRoute(ed, ids, v);
}), { needsSel: true });

registerCommand(['ANTIPANIK', 'ANTİPANİK', 'ANTIPANIC', 'OPENAREA'], 'em_antipanic');
registerAction('em_antipanic', (ed) => guard(ed, async () => {
  const ids = selIds(ed, isClosedPoly);
  if (!ids.length) { say(ed, t('ANTIPANIK: alanı veren kapalı polyline seçin'), true); return; }
  const v = await formDialog(t('Anti-panik (açık) alan (EN 1838 4.3)'), [{ key: 'name', label: t('Ad (isteğe bağlı)'), value: '' }],
    t('0,5 m kenar bandı dışında zeminde Emin ≥ {v} lx, Emax/Emin ≤ {v2}. Izgara EN 12464-1\'den ödünç alınır (EN 1838 ızgara tanımlamaz). {NOTE}', { v: activeRules(ed.doc).antipanik.min_lx, v2: activeRules(ed.doc).antipanik.oran_max, NOTE }));
  if (v) cmdArea(ed, ids, 'antipanic', v);
}), { needsSel: true });

registerCommand(['YUKSEKRISK', 'YÜKSEKRİSK', 'HIGHRISK'], 'em_highrisk');
registerAction('em_highrisk', (ed) => guard(ed, async () => {
  const ids = selIds(ed, isClosedPoly);
  if (!ids.length) { say(ed, t('YUKSEKRISK: görev alanını veren kapalı polyline seçin'), true); return; }
  const P = docState(ed.doc).params, R = activeRules(ed.doc).yuksek_risk;
  const v = await formDialog(t('Yüksek riskli görev alanı (EN 1838 4.4)'), [
    { key: 'Etask', label: t('Görevin gerekli bakımlı aydınlık düzeyi E_görev [lx]'), value: P.Etask },
    { key: 'wp', label: t('Görev düzlemi yüksekliği [m]'), value: P.wp },
    { key: 'name', label: t('Ad (isteğe bağlı)'), value: '' },
  ], t('Gerekli: max(%{oran_gorev} · E_görev; {min_lx} lx), {v} ≥ {uo_min} (tanım doğrulanmadı), tepki {tepki_s} s. {NOTE}', { oran_gorev: R.oran_gorev * 100, min_lx: R.min_lx, v: R.uo_tanim === 'ort' ? t('Uo = Emin/Ē') : 'Emin/Emax', uo_min: R.uo_min, tepki_s: R.tepki_s, NOTE }));
  if (v) cmdArea(ed, ids, 'highrisk', v);
}), { needsSel: true });

registerCommand(['VURGUNOKTA', 'VURGUNOKTASI', 'EMPOINT'], 'em_point');
registerAction('em_point', (ed) => guard(ed, async () => {
  const ids = selIds(ed, (e) => e?.type === 'INSERT');
  if (!ids.length) { say(ed, t('VURGUNOKTA: noktayı gösteren blokları (yangın dolabı, alarm butonu, çıkış …) seçin'), true); return; }
  const v = await formDialog(t('Vurgu noktası (EN 1838 4.1)'), [
    { key: 'kind', label: t('Tür'), value: 'yangin', type: 'select', options: Object.entries(EMPHASIS_KINDS) },
    { key: 'az', label: t('Ekipman yüzünün baktığı yön [°] (boş: ekleme dönüşü − 90°, işaretlerle aynı)'), value: '' },
  ], t('Noktaya ≤ {v} m yatay uzaklıkta acil armatür; ekipman noktasında ≥ {v2} lx. {NOTE}', { v: activeRules(ed.doc).vurgu.mesafe_max_m, v2: activeRules(ed.doc).vurgu.ekipman_min_lx, NOTE }));
  if (v) cmdEmphasis(ed, ids, v);
}));

registerCommand(['ISARETKONTROL', 'İŞARETKONTROL', 'SIGNCHECK'], 'em_signs');
registerAction('em_signs', (ed) => guard(ed, async () => {
  const ids = selIds(ed, (e) => e?.type === 'INSERT');
  const P = docState(ed.doc).params, S = activeRules(ed.doc).isaret;
  if (!ids.length) { cmdSigns(ed, []); return; }
  const v = await formDialog(t('Güvenlik işaretleri (EN 1838 5)'), [
    { key: 'h', label: t('İşaret (piktogram) yüksekliği h [m]'), value: P.signH },
    { key: 'illum', label: tc('işaret', 'Aydınlatma'), value: P.signIllum, type: 'select', options: [['ic', t('İçten aydınlatmalı (Z = {z_ic})', { z_ic: S.z_ic })], ['dis', t('Dıştan aydınlatmalı (Z = {z_dis})', { z_dis: S.z_dis })]] },
  ], t('Görüş mesafesi d = Z · h; seçili bloklar işaret olarak etiketlenir ve her kaçış yolu merkez hattının işaretlerce görülüp görülmediği denetlenir (duvar katmanları: {wallLayers}). {NOTE}', { wallLayers: P.wallLayers, NOTE }));
  if (v) {
    cmdSigns(ed, ids, v);
    const d = signDistance(+String(v.h).replace(',', '.'), v.illum, activeRules(ed.doc));
    say(ed, tn('İşaret görüş mesafesi d = {d} m ({n} işaret)', ids.length, { d: fmtTr(d, 1) }));
  }
}));

registerCommand(['ACILDENETIM', 'ACİLDENETİM', 'EMCHECK', 'EMERGENCYCHECK'], 'em_check');
registerAction('em_check', (ed) => guard(ed, () => { const res = runAndReport(ed); resultDialog(res); }));

registerCommand(['ACILETIKETSIL', 'ACİLETİKETSİL', 'EMUNTAG'], 'em_untag');
registerAction('em_untag', (ed) => {
  const ids = selIds(ed, (e) => e?._acil);
  if (!ids.length) { say(ed, t('Seçimde acil etiketi olan nesne yok'), true); return; }
  tagEntities(ed.doc, ids, null, t('Acil etiketi kaldırıldı'));
  say(ed, tn('{n} nesnenin acil etiketi kaldırıldı', ids.length));
}, { needsSel: true });

registerCommand(['ACILTIP', 'ACİLTİP', 'EMTYPE'], 'em_type');
registerAction('em_type', (ed) => guard(ed, () => typeDialog(ed)));
registerCommand(['ACILKURAL', 'ACİLKURAL', 'EMRULES'], 'em_rules');
registerAction('em_rules', (ed) => guard(ed, () => rulesDialog(ed)));

registerMenuItem({ label: t('Acil aydınlatma — kaçış yolu (EN 1838) — KACISYOLU'), kbd: 'KACISYOLU', run: () => getHost().editor.run('em_route') });
registerMenuItem({ label: t('Acil aydınlatma — denetim (EN 1838) — ACILDENETIM'), kbd: 'ACILDENETIM', run: () => getHost().editor.run('em_check') });
registerMenuItem({ label: t('Acil armatür tipleri (Φ acil, BLF, süre) — ACILTIP'), kbd: 'ACILTIP', run: () => getHost().editor.run('em_type') });

// ---------------------------------------------------------------- diyaloglar

function resultDialog(res) {
  const H = getHost(), { h } = H;
  const rows = res.results.map(summaryLine).filter(Boolean);
  const glare = res.results.filter((r) => r.kind === 'glare');
  return H.openDlg((f, resolve, close) => {
    f.append(
      h('h2', {}, t('EN 1838 acil aydınlatma denetimi')),
      h('div', {}, t('{nLum} acil armatür; {n} bulgu (MESAJLAR paletinde de listelenir).', { nLum: res.nLum, n: res.findings.length })),
      ...rows.map((tl) => h('div', { class: tl.includes('✗') ? 'bad' : '' }, tl)),
      ...glare.map((g) => h('div', { class: g.ok === false ? 'bad' : '' }, t('Kamaşma: tip {typeId}, h {h} m, Imax({gamma_min}–{gamma_max}°) {Imax} / {limit} cd {v}', { typeId: g.typeId, h: fmtTr(g.h), gamma_min: res.rules.kamasma.gamma_min, gamma_max: res.rules.kamasma.gamma_max, Imax: fmtTr(g.Imax, 0), limit: fmtTr(g.limit, 0), v: kararImi(g.ok) }))),
      ...res.findings.filter((x) => x.severity !== 'error' && !(x.severity !== 'unchecked' && /^EM\.(KACIS|ANTIPANIK|YR)/.test(x.code))).slice(0, 30).map((x) => h('div', { class: 'muted' }, `• ${x.message}`)),
      ...res.issues.slice(0, 20).map((tl) => h('div', { class: 'muted' }, `⚠ ${tl}`)),
      h('p', { class: 'note' }, t('Kabuller: {DISCLAIMER} MF {v}; Φ_acil = Φ_anma · BLF ya da üreticinin acil akısı. Sınır tablosu: {surum}.', { DISCLAIMER, v: fmtTr(docState(modelDoc(H)).params.MF), surum: tData(res.rules.surum) })),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); } }, t('Kapat'))));
  });
}

async function typeDialog(ed) {
  const H = getHost(), { h } = H;
  const doc = ed?.doc || modelDoc(H);
  const st = docState(doc), P = st.params;
  const { types } = libraryTypes(doc);
  return H.openDlg((f, resolve, close) => {
    const rowsEls = types.map((T) => {
      const rec = st.recs[T.id] || {};
      const inp = (k, ph = '') => h('input', { value: rec[k] ?? '', placeholder: ph, style: 'width:70px', onchange: (e) => {
        const cur = { ...(st.recs[T.id] || {}) };
        const v = e.target.value.trim().replace(',', '.');
        if (v === '') delete cur[k]; else cur[k] = +v;
        const yeni = normEmergency(cur), eski = st.recs[T.id]?.[k];
        if (v !== '' && yeni?.[k] !== +v) { geriAl(e.target, eski, H.toast, k); return; }
        st.recs[T.id] = yeni; markDirty(doc);
      } });
      const sel = (k, opts) => h('select', { onchange: (e) => { st.recs[T.id] = normEmergency({ ...(st.recs[T.id] || {}), [k]: e.target.value }); markDirty(doc); } },
        ...Object.entries(opts).map(([v, tl]) => h('option', { value: v, selected: (rec[k] || (k === 'mode' ? 'non-maintained' : 'self')) === v }, tl)));
      return h('tr', {},
        h('td', {}, T.id), h('td', {}, T.sample ? SAMPLE_LABEL : (T.ph?.info?.lumName || T.file || '')),
        h('td', {}, inp('emFlux', T.sample ? String(P.sampleFlux) : 'lm')), h('td', {}, inp('blf', '0…1')), h('td', {}, inp('durationMin', '60')),
        h('td', {}, sel('mode', MODES)), h('td', {}, sel('supply', SUPPLIES)));
    });
    // büyük örnek aralığı, akı ya da 0 dakika denetimi yumuşatır: olabilirlik sınırı dışındaki değer yazılmaz
    const UST = { MF: 1, Hm: 100, step: 10, spacing: 10, sampleFlux: 1e5, requiredMin: 1440 };
    const num = (k, label) => { const el = h('input', { value: String(P[k]), style: 'width:80px', onchange: (e) => { const v = e.target.value.trim().replace(',', '.');
      if (!(k === 'spacing' && (v === '' || v === 'auto')) && alanDenetimi([[v, label, 0, UST[k], { acik: true }]]).length) { geriAl(e.target, P[k], H.toast, k); return; }
      P[k] = k === 'spacing' && (v === '' || v === 'auto') ? 'auto' : sayi(v); Object.assign(P, cleanParams(P)); el.value = String(P[k]); markDirty(doc); } }); return h('div', { class: 'row' }, h('label', {}, label + ' '), el); };
    const defSel = h('select', { onchange: (e) => { P.defType = e.target.value; markDirty(doc); } },
      h('option', { value: '', selected: !P.defType }, t('({SAMPLE_ID} — kurgusal örnek)', { SAMPLE_ID })), ...types.filter((tl) => !tl.sample).map((tl) => h('option', { value: tl.id, selected: P.defType === tl.id }, tl.id)));
    const eqSel = h('select', { onchange: (e) => { P.equipMeasure = e.target.value; markDirty(doc); } },
      ...[['', t('tablodan')], ['Eh', t('Eh — yatay (zemin, 2013)')], ['Ev', t('Ev — düşey (ekipman yüzü, 2024 — doğrulanmadı)')]].map(([v, tl]) => h('option', { value: v, selected: P.equipMeasure === v }, tl)));
    f.append(
      h('h2', {}, t('Acil armatür tipleri ve ayarlar (EN 1838)')),
      h('table', { class: 'tbl', style: 'font-size:12px' }, h('tr', {}, ...[t('Kod'), t('Armatür'), t('Φ acil lm'), 'BLF', t('Süre dk'), t('İşletme'), t('Besleme')].map((tl) => h('th', {}, tl))), ...rowsEls),
      h('div', { class: 'muted' }, t('Tipler FOTOMETRI komutundaki fotometri kütüphanesinden gelir. Φ acil (üreticinin acil akısı) verilirse BLF yerine kullanılır; ikisi de boşsa anma akısının tamamı kullanılır ve bulgu üretilir.')),
      h('div', { class: 'row' }, h('label', {}, t('Tipi çözülemeyen acil armatür ')), defSel),
      num('MF', t('Bakım faktörü MF')), num('Hm', t('Varsayılan montaj yüksekliği [m]')), num('step', t('Kaçış yolu örnek aralığı [m]')), num('spacing', t("Alan ızgarası [m] ('auto': EN 12464-1'den)")),
      num('sampleFlux', t('Örnek tip acil akısı [lm]')), num('requiredMin', t('Gerekli süre [dk]')),
      h('div', { class: 'row' }, h('label', {}, t('Ekipman noktası ölçüsü ')), eqSel),
      h('p', { class: 'note' }, `MF: ${tData(DEFAULT_RULES.genel.bakim_faktoru.not)}`),
      h('div', { class: 'actions' }, h('button', { class: 'btn primary', type: 'button', autofocus: true, onclick: () => { resolve(null); close(); refreshRules(); } }, t('Kapat'))));
  });
}

async function rulesDialog(ed) {
  const H = getHost(), { h } = H;
  const doc = ed?.doc || modelDoc(H);
  const st = docState(doc);
  return H.openDlg((f, resolve, close) => {
    const status = h('div', {}, st.rules ? t('Kullanıcı tablosu etkin (varsayılanın üzerine birleştirildi).') : t('Varsayılan tablo: {surum}.', { surum: tData(DEFAULT_RULES.surum) }));
    const load = () => {
      const i = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
      i.onchange = async () => {
        const file = i.files?.[0]; if (!file) return;
        const r = setUserRules(doc, await file.text());
        status.textContent = r.ok ? t('Kullanıcı tablosu yüklendi.') : t('Yüklenemedi: {v}', { v: r.errors.slice(0, 3).join('; ') });
      };
      i.click();
    };
    f.append(h('h2', {}, t('EN 1838 sınır tablosu')), status,
      h('p', { class: 'note' }, t('Gömülü değerler doğrulanmamıştır. Lisanslı TS EN 1838 nüshanızla doğrulayıp değiştirdiğiniz tabloyu yükleyin; tablo .vcad dosyasında saklanır.')),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: load }, t('JSON yükle…')),
        h('button', { class: 'btn', type: 'button', onclick: () => { st.rules = null; markDirty(doc); status.textContent = t('Varsayılan tabloya dönüldü.'); } }, t('Varsayılana dön')),
        h('button', { class: 'btn', type: 'button', onclick: () => H.saveBlob('en1838.json', JSON.stringify(activeRules(doc), null, 2), 'application/json', [{ name: 'JSON', extensions: ['json'] }]) }, t('İndir')),
        h('span', { style: 'flex:1' }),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { resolve(null); close(); refreshRules(); } }, t('Kapat'))));
  });
}
/** Kullanıcı sınır tablosu (JSON metni) → {ok, errors} */
export function setUserRules(doc, text) {
  const { table, errors } = parseRulesJson(text);
  if (!table) return { ok: false, errors };
  docState(doc).rules = table;
  markDirty(doc);
  return { ok: true, errors: [] };
}

// ---------------------------------------------------------------- rapor

registerReportSection((D, ctx) => {
  const baslik = tOut('Acil aydınlatma — EN 1838 denetimi (doğrudan bileşen)'), last = currentLast(), old = docState(modelDoc()).last;
  if (!last?.results?.length && !old?.results?.length) return;
  D.heading(baslik, 2);
  if (!last?.results?.length) { sectionVerdict(ctx, baslik, { stale: ['ACILDENETIM'] }); D.para(tOut('BAYAT sonuç: çizim hesaptan sonra değişti, değerler eski duruma aittir — yeniden hesaplayın: {list}', { list: 'ACILDENETIM' }), 9, { bold: true }); return; }
  D.para(tOut('Φ_acil = Φ_anma · BLF (ya da üreticinin acil akısı); E = MF · Σ k_i · I_i(C, γ) · cos ε / d² (yansıma 0). Kaçış yolu: merkez hattı ve orta bant (genişliğin %50\'si) zeminde; > 2 m yol şeritlere bölünür. Anti-panik: 0,5 m kenar bandı dışı. Yüksek risk: max(%10 · E_görev; 15 lx), Uo. Sınırlar: ') + tOut(last.rules.surum) + '.', 9);
  for (const r of last.results) { const tl = summaryLine(r); if (tl) D.para(tl, 8.5); }
  for (const g of last.results.filter((x) => x.kind === 'glare')) D.para(tOut('Kamaşma: tip {typeId}, h {h} m — Imax {Imax} cd / sınır {limit} cd {v}', { typeId: g.typeId, h: fmtO(g.h), Imax: fmtO(g.Imax, 0), limit: fmtO(g.limit, 0), v: kararImi(g.ok) }), 8.5);
  // eksik girdiler ve denetlenemeyen ölçütler raporda da adıyla yazılır (süre, acil akı, Ra, örnek fotometri)
  for (const f of toFindings(last.results, { out: true }).filter((x) => x.severity === 'unchecked' || x.code === 'EM.SURE' || x.code === 'EM.ORNEK')) D.para(`${f.severity === 'unchecked' ? '? ' : ''}${f.message}`, 8.5);
  for (const x of last.issues || []) D.para(`⚠ ${toOut(x)}`, 8.5);
  const bulgu = toFindings(last.results, { out: true }), sev = (s) => bulgu.filter((x) => s.includes(x.severity)).map((x) => x.message);
  sectionVerdict(ctx, baslik, { bad: sev(['error', 'warning']), unk: sev(['unchecked']) }); // uyarı: kamaşma, Ra, görüş mesafesi, işaret kapsamı sınırları
  D.para(tOut('Not: ') + disclaimerOut(), 8.5, { color: '0.3 0.3 0.35' });
});
