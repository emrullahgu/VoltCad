// GLDF (Global Lighting Data Format) kabı okuyucu — saf mantık, DOM yok (Dalga 2d — L4).
// GLDF = ZIP kabı: kökte product.xml + klasörlerde başvurulan dosyalar (ldc/ fotometri, geo/ L3D geometri, sensor/,
// image/, doc/ …). Ayrıştırma, GLDF deposundaki açık XSD şemasındaki öğe adlarına göre yapılır (github.com/globallightingdata/gldf,
// MIT lisanslı; sürüm 1.0 öncesi). Şema henüz kesinleşmediği için okuyucu SÜRÜM TOLERANSLIDIR: ad alanı önekleri atılır,
// bilinmeyen öğeler yok sayılır, eksik alanlar null kalır ve uyarı listesine yazılır.
// Kapalı katalog biçimleri (ULD, ROLF, eklentiler) okunmaz. Üretici verisi kullanıcı içe aktarımıdır; VoltCAD dağıtmaz.
//
// Model (readGldf çıktısı):
//   header {manufacturer, formatVersion, createdWith, creationTime, uniqueId, author, defaultLanguage}
//   files Map<id, {id, contentType, type:'localFileName'|'url', name, path|null, bytes|null}>
//   photometries Map<id, {id, fileId, descriptive{lor, efficacy, cieFluxCode, ugr…}}>
//   lightSources Map<id, {id, kind:'fixed'|'changeable'|'multichannel', name, power, flux, cct, cri, lifetime, photometryId}>
//   controlGears Map<id, {id, name, standbyPower, voltage{min,max,fixed,type,frequency}, interfaces[], dimmable, controlsPower}>
//   equipments Map<id, {id, lightSourceId, lightSourceCount, controlGearId, controlGearCount, power, emBLF, emFlux}>
//   emitters Map<id, {id, items: [{kind:'fixed'|'changeable'|'multichannel'|'sensor', name, emergencyBehaviour, photometryId,
//                      lightSourceId, controlGearId, controlGearCount, equipmentId, sensorId, flux, emBLF, emFlux, rotation}]}>
//   sensors Map<id, {id, fileId, detectorTypes[], detectionMethods[], characteristics[]}>
//   geometries Map<id, {id, kind:'simple'|'model', shape?, emitterShape?, files?: [{fileId, lod}]}>
//   product {name, number, description, attrs}   variants [{id, sortOrder, name, number, description, geometry, attrs}]
import { unzipSync, strFromU8 } from 'three/examples/jsm/libs/fflate.module.js';
import { entryBytes } from '../zipsafe.js';
import { parseXml } from '../catalog-import.js';
import { t } from '../i18n.js';

const kids = (n, name) => (n?.children || []).filter((c) => c.name === name);
const kid = (n, name) => (n?.children || []).find((c) => c.name === name) || null;
const txt = (n) => (n ? (n.text + n.children.map(txt).join('')).trim() : '');
/** Yol: kid(kid(n, a), b)… */
const path = (n, ...names) => { let c = n; for (const s of names) { c = kid(c, s); if (!c) return null; } return c; };
const numOrNull = (s) => { const t = String(s ?? '').trim().replace(',', '.'); if (t === '') return null; const v = +t; return Number.isFinite(v) ? v : null; };
const numAt = (n, ...names) => numOrNull(txt(path(n, ...names)));
const boolAt = (n, ...names) => { const t = txt(path(n, ...names)).toLowerCase(); return t === 'true' || t === '1' ? true : t === 'false' || t === '0' ? false : null; };

/**
 * Çok dilli metin (GLDF Locale tipi: <Ad><Locale language="en">…</Locale>…</Ad>). Dil önceliği: langs sırası,
 * sonra ilk Locale; Locale yoksa düz metin.
 */
export function localeText(n, langs = ['tr', 'en']) {
  if (!n) return '';
  const ls = kids(n, 'Locale');
  if (!ls.length) return txt(n);
  for (const l of langs) {
    const f = ls.find((x) => String(x.attrs.language || '').toLowerCase().split(/[-_]/)[0] === l);
    if (f && txt(f)) return txt(f);
  }
  return txt(ls.find((x) => txt(x)) || ls[0]);
}

/** Bayt → metin: UTF-8 (BOM'lu/BOM'suz); geçersizse Windows-1252 (eski EULUMDAT dosyaları) */
export function decodeBytes(u8) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^﻿/, ''); } catch {
    try { return new TextDecoder('windows-1252').decode(u8); } catch { return strFromU8(u8, true); }
  }
}

/** ZIP mi (yerel dosya başlığı imzası PK\x03\x04) */
export const isZip = (u8) => u8?.length >= 4 && u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04;

/** Okuma sınırları (bozuk / kötü niyetli dosyaya karşı): açılmış toplam boyut ve dosya sayısı */
export const LIMITS = { maxUnzipped: 200 * 1024 * 1024, maxEntries: 5000 };

/** ZIP'i açar; anahtarlar '/' ile normalize edilir. Sınır aşılırsa Error. */
export function unzipEntries(bytes, what = 'GLDF') {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isZip(u8)) throw new Error(t('{what}: ZIP dosyası değil (dosya imzası PK bulunamadı)', { what }));
  let total = 0, n = 0;
  let files;
  try {
    files = unzipSync(u8, {
      filter: (f) => {
        n++;
        if (n > LIMITS.maxEntries) throw new Error(t('{what}: çok fazla dosya (> {maxEntries})', { what, maxEntries: LIMITS.maxEntries }));
        total += entryBytes(f);
        if (total > LIMITS.maxUnzipped) throw new Error(t('{what}: açılmış boyut sınırı aşıldı (> {maxUnzipped} MB)', { what, maxUnzipped: LIMITS.maxUnzipped / 1048576 }));
        return !f.name.endsWith('/');
      },
    });
  } catch (err) { throw new Error(/^(GLDF|L3D)/.test(err?.message) ? err.message : t('{what}: ZIP okunamadı ({message})', { what, message: err?.message || err })); }
  const out = new Map();
  for (const [k, v] of Object.entries(files)) out.set(k.replace(/\\/g, '/').replace(/^\.?\//, ''), v);
  return out;
}

/** İçerik türüne göre GLDF klasör önceliği (dosya yalnız adla başvurulur) */
const FOLDER_FOR = [[/^ldc\//i, 'ldc'], [/^geo\//i, 'geo'], [/^sensor\//i, 'sensor'], [/^image\//i, 'image'], [/^document\//i, 'doc'], [/^spectrum\//i, 'spectrum'], [/^symbol\//i, 'symbol']];
/** ZIP içinde dosya bul: önce içerik türü klasörü, sonra herhangi bir klasörde aynı ad (büyük/küçük harf duyarsız) */
export function locateEntry(entries, name, contentType = '') {
  if (!name) return null;
  const base = String(name).replace(/\\/g, '/').split('/').pop().toLowerCase();
  const keys = [...entries.keys()];
  const exact = keys.find((k) => k.toLowerCase() === String(name).replace(/\\/g, '/').toLowerCase());
  if (exact) return exact;
  const folder = FOLDER_FOR.find(([rx]) => rx.test(contentType))?.[1];
  if (folder) { const k = keys.find((x) => x.toLowerCase() === `${folder}/${base}`); if (k) return k; }
  return keys.find((k) => k.toLowerCase().split('/').pop() === base) || null;
}

/** Fotometri dosyası biçimi içerik türünden / uzantıdan: 'ldt' | 'ies' | null */
export function photometryKind(contentType = '', name = '') {
  const c = String(contentType).toLowerCase(), n = String(name).toLowerCase();
  if (c.includes('eulumdat') || n.endsWith('.ldt')) return 'ldt';
  if (c.includes('ies') || n.endsWith('.ies')) return 'ies';
  return null;
}

// ------------------------------------------------------------------ product.xml

function parseVoltage(n) {
  if (!n) return null;
  return {
    min: numAt(n, 'VoltageRange', 'Min'), max: numAt(n, 'VoltageRange', 'Max'), fixed: numAt(n, 'FixedVoltage'),
    type: txt(kid(n, 'Type')) || null, frequency: txt(kid(n, 'Frequency')) || null,
  };
}
function parseRotation(n) {
  if (!n) return null;
  const r = { x: numAt(n, 'X') ?? 0, y: numAt(n, 'Y') ?? 0, z: numAt(n, 'Z') ?? 0, g0: numAt(n, 'G0') ?? 0 };
  return r.x || r.y || r.z || r.g0 ? r : null;
}
function parseLightSource(n, kind, langs) {
  const ci = kid(n, 'ColorInformation');
  return {
    id: n.attrs.id, kind, name: localeText(kid(n, 'Name'), langs), description: localeText(kid(n, 'Description'), langs),
    power: numAt(n, 'RatedInputPower'), flux: numAt(n, 'RatedLuminousFlux'),
    cct: numAt(ci, 'CorrelatedColorTemperature'), cri: numAt(ci, 'ColorRenderingIndex'),
    lifetime: numOrNull(kid(n, 'LightSourceMaintenance')?.attrs.lifetime),
    photometryId: kid(n, 'PhotometryReference')?.attrs.photometryId || null,
  };
}
function parseEmitterItem(n, langs) {
  const kind = { FixedLightEmitter: 'fixed', ChangeableLightEmitter: 'changeable', MultiChannelLightEmitter: 'multichannel', SensorEmitter: 'sensor' }[n.name];
  if (!kind) return null;
  const ls = kid(n, 'LightSourceReference'), cg = kid(n, 'ControlGearReference');
  return {
    kind, name: localeText(kid(n, 'Name'), langs),
    emergencyBehaviour: kind === 'sensor' ? null : n.attrs.emergencyBehaviour || 'None',
    photometryId: kid(n, 'PhotometryReference')?.attrs.photometryId || null,
    lightSourceId: ls?.attrs.fixedLightSourceId || ls?.attrs.multiChannelLightSourceId || null,
    controlGearId: cg?.attrs.controlGearId || null, controlGearCount: numOrNull(cg?.attrs.controlGearCount) ?? (cg ? 1 : 0),
    equipmentId: kid(n, 'EquipmentReference')?.attrs.equipmentId || null,
    sensorId: kid(n, 'SensorReference')?.attrs.sensorId || null,
    flux: numAt(n, 'RatedLuminousFlux'), emBLF: numAt(n, 'EmergencyBallastLumenFactor'), emFlux: numAt(n, 'EmergencyRatedLuminousFlux'),
    rotation: parseRotation(kid(n, 'Rotation')),
  };
}
function parseGeometryRef(g) {
  if (!g) return null;
  const emRef = (e) => ({ emitterId: e.attrs.emitterId || null, externalName: txt(kid(e, 'EmitterObjectExternalName')) || null, targetModelType: e.attrs.targetModelType || null });
  const refs = [];
  const visit = (n) => {
    for (const c of n.children) {
      if (c.name === 'EmitterReference') refs.push({ kind: 'emitter', geometryId: null, emitters: [emRef(c)] });
      else if (c.name === 'SimpleGeometryReference') refs.push({ kind: 'simple', geometryId: c.attrs.geometryId || null, emitters: c.attrs.emitterId ? [{ emitterId: c.attrs.emitterId, externalName: null }] : [] });
      else if (c.name === 'ModelGeometryReference') refs.push({ kind: 'model', geometryId: c.attrs.geometryId || null, emitters: kids(c, 'EmitterReference').map(emRef) });
      else if (c.name === 'GeometryReferences') visit(c);
    }
  };
  visit(g);
  return refs;
}
/** DescriptiveAttributes (ürün ya da varyant): seçilmiş alanlar */
export function parseDescriptive(d, langs = ['tr', 'en']) {
  if (!d) return {};
  const mech = kid(d, 'Mechanical'), el = kid(d, 'Electrical'), em = kid(d, 'Emergency'), om = kid(d, 'OperationsAndMaintenance');
  const ps = kid(mech, 'ProductSize');
  const out = {};
  if (ps) out.size = { length: numAt(ps, 'Length'), width: numAt(ps, 'Width'), height: numAt(ps, 'Height') }; // mm (Length: C90–C270, Width: C0–C180)
  if (mech) { const w = numAt(mech, 'Weight'); if (w != null) out.weight = w; const ik = txt(kid(mech, 'IKRating')); if (ik) out.ik = ik; }
  if (el) {
    const v = (k) => txt(kid(el, k)) || null;
    Object.assign(out, { safetyClass: v('ElectricalSafetyClass'), ip: v('IngressProtectionIPCode'), powerFactor: numAt(el, 'PowerFactor'), clo: boolAt(el, 'ConstantLightOutput'), distribution: v('LightDistribution'), switchingCapacity: v('SwitchingCapacity') });
    for (const k of Object.keys(out)) if (out[k] == null) delete out[k];
  }
  if (em) {
    const fl = kids(kid(em, 'DurationTimeAndFlux'), 'Flux').map((f) => ({ hours: numOrNull(f.attrs.hours), flux: numOrNull(txt(f)) })).filter((x) => x.hours != null);
    out.emergency = { durations: fl, dedicatedType: kids(em, 'DedicatedEmergencyLightingType').map(txt).filter(Boolean) };
  }
  if (om) {
    out.usefulLife = kids(kid(om, 'UsefulLifeTimes'), 'UsefulLife').map(txt).filter(Boolean);
    out.medianUsefulLife = kids(kid(om, 'MedianUsefulLifeTimes'), 'MedianUsefulLife').map(txt).filter(Boolean);
    const ra = numAt(om, 'RatedAmbientTemperature'); if (ra != null) out.ratedAmbient = ra;
  }
  const cp = kids(kid(d, 'CustomProperties'), 'Property');
  if (cp.length) out.custom = cp.map((p) => ({ id: p.attrs.id, name: localeText(kid(p, 'Name'), langs), value: txt(kid(p, 'Value')) || null })).slice(0, 50);
  return out;
}

/**
 * product.xml metnini modele çevirir (ZIP'siz; testler ve yeniden ayrıştırma için).
 * @param {string} xml @param {{langs?: string[]}} [o]
 */
export function parseProductXml(xml, { langs = ['tr', 'en'] } = {}) {
  const doc = parseXml(String(xml));
  const root = doc.children.find((c) => c.name === 'Root') || doc.children[0];
  if (!root || root.name !== 'Root') throw new Error(t('GLDF: product.xml kök öğesi "Root" değil'));
  const warnings = [];
  const H = kid(root, 'Header');
  const fv = kid(H, 'FormatVersion');
  const header = {
    manufacturer: txt(kid(H, 'Manufacturer')), createdWith: txt(kid(H, 'CreatedWithApplication')), creationTime: txt(kid(H, 'GldfCreationTimeCode')),
    uniqueId: txt(kid(H, 'UniqueGldfId')), author: txt(kid(H, 'Author')), defaultLanguage: txt(kid(H, 'DefaultLanguage')) || null,
    formatVersion: fv ? `${fv.attrs.major ?? '?'}.${fv.attrs.minor ?? '?'}${fv.attrs['pre-release'] ? `-rc${fv.attrs['pre-release']}` : ''}` : txt(fv) || null,
  };
  if (!H) warnings.push(t('Header öğesi yok'));
  const L = header.defaultLanguage ? [...langs, header.defaultLanguage.toLowerCase()] : langs;
  const G = kid(root, 'GeneralDefinitions');
  if (!G) throw new Error(t('GLDF: GeneralDefinitions öğesi yok'));
  const files = new Map();
  for (const f of kids(kid(G, 'Files'), 'File')) {
    if (!f.attrs.id) continue;
    files.set(f.attrs.id, { id: f.attrs.id, contentType: f.attrs.contentType || '', type: f.attrs.type || 'localFileName', language: f.attrs.language || null, name: txt(f), path: null, bytes: null });
  }
  const photometries = new Map();
  for (const p of kids(kid(G, 'Photometries'), 'Photometry')) {
    const dp = kid(p, 'DescriptivePhotometry');
    photometries.set(p.attrs.id, {
      id: p.attrs.id, fileId: kid(p, 'PhotometryFileReference')?.attrs.fileId || null,
      descriptive: dp ? { lor: numAt(dp, 'LightOutputRatio'), efficacy: numAt(dp, 'LuminousEfficacy'), cieFluxCode: txt(kid(dp, 'CIE-FluxCode')) || null, cutOffAngle: numAt(dp, 'CutOffAngle'), lightDistributionBUG: txt(kid(dp, 'LightDistributionBUG-Rating')) || null } : null,
    });
  }
  const lightSources = new Map();
  for (const c of kid(G, 'LightSources')?.children || []) {
    const kind = { FixedLightSource: 'fixed', ChangeableLightSource: 'changeable', MultiChannelLightSource: 'multichannel' }[c.name];
    if (kind && c.attrs.id) lightSources.set(c.attrs.id, parseLightSource(c, kind, L));
  }
  const controlGears = new Map();
  for (const c of kids(kid(G, 'ControlGears'), 'ControlGear')) {
    controlGears.set(c.attrs.id, {
      id: c.attrs.id, name: localeText(kid(c, 'Name'), L), description: localeText(kid(c, 'Description'), L), voltage: parseVoltage(kid(c, 'NominalVoltage')),
      standbyPower: numAt(c, 'StandbyPower'), controlsPower: numAt(c, 'PowerConsumptionControls'), dimmable: boolAt(c, 'Dimmable'),
      colorControllable: boolAt(c, 'ColorControllable'), interfaces: kids(kid(c, 'Interfaces'), 'Interface').map(txt).filter(Boolean),
      cloStart: numAt(c, 'ConstantLightOutputStartPower'), cloEnd: numAt(c, 'ConstantLightOutputEndPower'),
    });
  }
  const equipments = new Map();
  for (const e of kids(kid(G, 'Equipments'), 'Equipment')) {
    const ls = kid(e, 'LightSourceReference'), cg = kid(e, 'ControlGearReference');
    equipments.set(e.attrs.id, {
      id: e.attrs.id, lightSourceId: ls?.attrs.changeableLightSourceId || ls?.attrs.fixedLightSourceId || null, lightSourceCount: numOrNull(ls?.attrs.lightSourceCount) ?? 1,
      controlGearId: cg?.attrs.controlGearId || null, controlGearCount: numOrNull(cg?.attrs.controlGearCount) ?? (cg ? 1 : 0),
      power: numAt(e, 'RatedInputPower'), emBLF: numAt(e, 'EmergencyBallastLumenFactor'), emFlux: numAt(e, 'EmergencyRatedLuminousFlux'),
    });
  }
  const emitters = new Map();
  for (const e of kids(kid(G, 'Emitters'), 'Emitter')) emitters.set(e.attrs.id, { id: e.attrs.id, items: e.children.map((x) => parseEmitterItem(x, L)).filter(Boolean) });
  const sensors = new Map();
  for (const s of kids(kid(G, 'Sensors'), 'Sensor')) {
    sensors.set(s.attrs.id, {
      id: s.attrs.id, fileId: kid(s, 'SensorFileReference')?.attrs.fileId || null,
      detectorTypes: kids(kid(s, 'DetectorTypes'), 'DetectorType').map(txt).filter(Boolean),
      detectionMethods: kids(kid(s, 'DetectionMethods'), 'DetectionMethod').map(txt).filter(Boolean),
      characteristics: kids(kid(s, 'DetectorCharacteristics'), 'DetectorCharacteristic').map(txt).filter(Boolean),
    });
  }
  const geometries = new Map();
  for (const g of kid(G, 'Geometries')?.children || []) {
    if (g.name === 'SimpleGeometry') {
      const cub = kid(g, 'Cuboid'), cyl = kid(g, 'Cylinder'), re = kid(g, 'RectangularEmitter'), ce = kid(g, 'CircularEmitter');
      geometries.set(g.attrs.id, {
        id: g.attrs.id, kind: 'simple',
        shape: cub ? { type: 'cuboid', width: numAt(cub, 'Width'), length: numAt(cub, 'Length'), height: numAt(cub, 'Height') }
          : cyl ? { type: 'cylinder', diameter: numAt(cyl, 'Diameter'), height: numAt(cyl, 'Height') } : null,
        emitterShape: re ? { type: 'rect', width: numAt(re, 'Width'), length: numAt(re, 'Length') } : ce ? { type: 'circle', diameter: numAt(ce, 'Diameter') } : null,
      });
    } else if (g.name === 'ModelGeometry') {
      geometries.set(g.attrs.id, { id: g.attrs.id, kind: 'model', files: kids(g, 'GeometryFileReference').map((r) => ({ fileId: r.attrs.fileId, lod: r.attrs.levelOfDetail || null })) });
    }
  }
  const P = kid(root, 'ProductDefinitions');
  if (!P) throw new Error(t('GLDF: ProductDefinitions öğesi yok'));
  const md = kid(P, 'ProductMetaData');
  const product = {
    name: localeText(kid(md, 'Name'), L), number: localeText(kid(md, 'ProductNumber'), L), description: localeText(kid(md, 'Description'), L),
    attrs: parseDescriptive(kid(md, 'DescriptiveAttributes'), L),
  };
  const variants = kids(kid(P, 'Variants'), 'Variant').map((v, i) => ({
    id: v.attrs.id || `V${i + 1}`, sortOrder: numOrNull(v.attrs.sortOrder) ?? i, name: localeText(kid(v, 'Name'), L), number: localeText(kid(v, 'ProductNumber'), L),
    description: localeText(kid(v, 'Description'), L), geometry: parseGeometryRef(kid(v, 'Geometry')) || [], attrs: parseDescriptive(kid(v, 'DescriptiveAttributes'), L),
  })).sort((a, b) => a.sortOrder - b.sortOrder);
  if (!variants.length) warnings.push(t('Ürün varyantı (Variants/Variant) yok'));
  return { header, files, photometries, lightSources, controlGears, equipments, emitters, sensors, geometries, product, variants, warnings };
}

/**
 * GLDF kabını okur: product.xml ayrıştırılır, başvurulan yerel dosyalar ZIP'te bulunup baytlarıyla bağlanır.
 * URL türündeki dosyalar indirilmez (uyarı). @param {Uint8Array|ArrayBuffer} bytes
 */
export function readGldf(bytes, o = {}) {
  const entries = unzipEntries(bytes, 'GLDF');
  const px = [...entries.keys()].find((k) => k.toLowerCase() === 'product.xml') || [...entries.keys()].find((k) => /(^|\/)product\.xml$/i.test(k));
  if (!px) throw new Error(t('GLDF: product.xml bulunamadı (GLDF dosyası değil)'));
  const model = parseProductXml(decodeBytes(entries.get(px)), o);
  for (const f of model.files.values()) {
    if (f.type === 'url') { continue; }
    const k = locateEntry(entries, f.name, f.contentType);
    if (k) { f.path = k; f.bytes = entries.get(k); } else model.warnings.push(t('Dosya kapta yok: {name} ({id})', { name: f.name, id: f.id }));
  }
  model.entryCount = entries.size;
  return model;
}

// ------------------------------------------------------------------ varyant çözümü

const fileOf = (M, id) => (id ? M.files.get(id) || null : null);
/** Fotometri kimliği → {photometryId, fileId, name, kind, text|null, url|null, descriptive} */
function photometryOf(M, phId, warnings) {
  if (!phId) return null;
  const ph = M.photometries.get(phId);
  if (!ph) { warnings.push(t('Fotometri tanımı yok: {phId}', { phId })); return null; }
  const f = fileOf(M, ph.fileId);
  if (!f) { warnings.push(t('Fotometri dosyası tanımı yok: {fileId}', { fileId: ph.fileId })); return null; }
  const kind = photometryKind(f.contentType, f.name);
  const r = { photometryId: phId, fileId: f.id, name: f.name, kind, text: null, url: f.type === 'url' ? f.name : null, descriptive: ph.descriptive };
  if (f.type === 'url') warnings.push(t('Fotometri dosyası bağlantıyla verilmiş ({name}) — indirilmez; dosyayı ayrıca yükleyin', { name: f.name }));
  else if (!kind) warnings.push(t('Desteklenmeyen fotometri biçimi: {contentType} (EULUMDAT / IES desteklenir)', { contentType: f.contentType || f.name }));
  else if (f.bytes) r.text = decodeBytes(f.bytes);
  return r;
}

/**
 * Bir varyantın hesap ve proje için gereken verisini çözer.
 * Birden çok ışık yayan (emitter) varsa ilki ana fotometri sayılır; tamamı `emitters` listesinde döner.
 * Güç önceliği: emitter/ekipman RatedInputPower → ışık kaynağı RatedInputPower × adet (+ sürücü bekleme gücü ayrı verilir).
 * @returns {object} {id, name, number, description, photometry, emitters[], flux, power, cct, cri, driver, emergency, sensors[],
 *   geometry{kind, fileId?, fileName?, bytes?, lod?, emitterNames[], simple?}, dims{L,W,H}|null (m), emit{L,W}|null (m), attrs, warnings[]}
 */
export function resolveVariant(M, variantOrId) {
  const v = typeof variantOrId === 'string' ? M.variants.find((x) => x.id === variantOrId) : variantOrId;
  if (!v) throw new Error(t('GLDF: varyant bulunamadı ({variantOrId})', { variantOrId }));
  const warnings = [];
  const attrs = { ...M.product.attrs, ...v.attrs };
  if (M.product.attrs.emergency || v.attrs.emergency) attrs.emergency = v.attrs.emergency || M.product.attrs.emergency;
  // geometri referanslarından emitter listesi
  const emRefs = [];
  for (const g of v.geometry) for (const e of g.emitters) emRefs.push({ ...e, geometryId: g.geometryId, gkind: g.kind });
  const emitters = [];
  const sensors = [];
  for (const ref of emRefs) {
    const E = M.emitters.get(ref.emitterId);
    if (!E) { warnings.push(t('Işık yayan tanımı yok: {emitterId}', { emitterId: ref.emitterId })); continue; }
    for (const it of E.items) {
      if (it.kind === 'sensor') {
        const S = M.sensors.get(it.sensorId);
        if (!S) { warnings.push(t('Sensör tanımı yok: {sensorId}', { sensorId: it.sensorId })); continue; }
        const f = fileOf(M, S.fileId);
        sensors.push({ id: S.id, emitterId: E.id, name: it.name || S.id, externalName: ref.externalName, detectorTypes: S.detectorTypes, detectionMethods: S.detectionMethods, characteristics: S.characteristics, fileName: f?.name || null, hasFile: !!f?.bytes });
        continue;
      }
      const eq = it.equipmentId ? M.equipments.get(it.equipmentId) : null;
      if (it.equipmentId && !eq) warnings.push(t('Ekipman tanımı yok: {equipmentId}', { equipmentId: it.equipmentId }));
      const lsId = it.lightSourceId || eq?.lightSourceId;
      const ls = lsId ? M.lightSources.get(lsId) : null;
      if (lsId && !ls) warnings.push(t('Işık kaynağı tanımı yok: {lsId}', { lsId }));
      const cgId = it.controlGearId || eq?.controlGearId;
      const cg = cgId ? M.controlGears.get(cgId) : null;
      if (cgId && !cg) warnings.push(t('Sürücü (ControlGear) tanımı yok: {cgId}', { cgId }));
      const lsCount = eq?.lightSourceCount ?? 1;
      const power = eq?.power ?? (ls?.power != null ? ls.power * lsCount : null);
      const flux = it.flux ?? (ls?.flux != null ? ls.flux * lsCount : null);
      emitters.push({
        emitterId: E.id, kind: it.kind, name: it.name, externalName: ref.externalName, emergencyBehaviour: it.emergencyBehaviour,
        photometry: photometryOf(M, it.photometryId || ls?.photometryId, warnings), flux, power,
        lightSource: ls ? { id: ls.id, name: ls.name, count: lsCount, cct: ls.cct, cri: ls.cri, lifetime: ls.lifetime, power: ls.power } : null,
        driver: cg ? { id: cg.id, name: cg.name, count: it.controlGearCount || eq?.controlGearCount || 1, interfaces: cg.interfaces, dimmable: cg.dimmable, standbyPower: cg.standbyPower, controlsPower: cg.controlsPower, voltage: cg.voltage } : null,
        emBLF: it.emBLF ?? eq?.emBLF ?? null, emFlux: it.emFlux ?? eq?.emFlux ?? null, rotation: it.rotation,
      });
    }
  }
  if (!emRefs.length) warnings.push(t('Varyantta geometri / ışık yayan başvurusu (Geometry) yok'));
  const lights = emitters.filter((e) => e.emergencyBehaviour !== 'EmergencyOnly');
  const main = lights.find((e) => e.photometry?.text) || emitters.find((e) => e.photometry?.text) || lights[0] || emitters[0] || null;
  if (!main?.photometry?.text) warnings.push(t('Varyantın okunabilir fotometri dosyası (LDT / IES) yok — tip olarak eklenemez'));
  if (lights.length > 1) warnings.push(t('Varyantta {length} ışık yayan var — hesapta yalnız ilki ({emitterId}) kullanılır, diğerleri bilgi olarak saklanır', { length: lights.length, emitterId: main?.emitterId }));
  const sum = (k) => { let s = 0, any = false; for (const e of lights) if (e[k] != null) { s += e[k]; any = true; } return any ? s : null; };
  // acil durum
  const emEm = emitters.filter((e) => e.emergencyBehaviour && e.emergencyBehaviour !== 'None');
  const emergency = emEm.length || attrs.emergency ? {
    behaviour: emEm.map((e) => e.emergencyBehaviour).filter((x, i, a) => a.indexOf(x) === i).join(', ') || null,
    blf: emEm.find((e) => e.emBLF != null)?.emBLF ?? null, emFlux: emEm.find((e) => e.emFlux != null)?.emFlux ?? null,
    durations: attrs.emergency?.durations || [], dedicatedType: attrs.emergency?.dedicatedType || [],
  } : null;
  // geometri
  let geometry = null;
  const mg = v.geometry.find((g) => g.kind === 'model');
  const sg = v.geometry.find((g) => g.kind === 'simple');
  if (mg) {
    const G = M.geometries.get(mg.geometryId);
    if (!G || G.kind !== 'model') warnings.push(t('Model geometri tanımı yok: {geometryId}', { geometryId: mg.geometryId }));
    else {
      const order = { High: 0, Medium: 1, Low: 2 };
      // varsayılan: orta ayrıntı (yoksa en düşük, sonra en yüksek) — proje boyutunu sınırlar
      const cands = G.files.map((r) => ({ ...r, f: fileOf(M, r.fileId) })).filter((r) => r.f);
      const pick = cands.find((r) => r.lod === 'Medium') || cands.slice().sort((a, b) => (order[b.lod] ?? 1) - (order[a.lod] ?? 1))[0];
      if (!pick) warnings.push(t('Geometri dosyası tanımı yok ({geometryId})', { geometryId: mg.geometryId }));
      else {
        if (pick.f.type === 'url') warnings.push(t('L3D geometri bağlantıyla verilmiş ({name}) — indirilmez', { name: pick.f.name }));
        else if (!pick.f.bytes) warnings.push(t('L3D geometri dosyası kapta yok: {name}', { name: pick.f.name }));
        geometry = { kind: 'model', geometryId: G.id, fileId: pick.f.id, fileName: pick.f.name, lod: pick.lod, bytes: pick.f.type === 'url' ? null : pick.f.bytes, emitterNames: mg.emitters.map((e) => e.externalName).filter(Boolean) };
      }
    }
  }
  if (!geometry && sg) {
    const G = M.geometries.get(sg.geometryId);
    if (G?.kind === 'simple') geometry = { kind: 'simple', geometryId: G.id, simple: { shape: G.shape, emitter: G.emitterShape } };
  }
  // boyutlar (m): ürün boyutu (Length: C90–C270, Width: C0–C180, mm) → L (C0 yönü) = Width, W (C90 yönü) = Length
  const mm = (x) => (x != null && x > 0 ? x / 1000 : null);
  let dims = null;
  if (attrs.size) dims = { L: mm(attrs.size.width), W: mm(attrs.size.length), H: mm(attrs.size.height) };
  else if (geometry?.simple?.shape) { const s = geometry.simple.shape; dims = s.type === 'cuboid' ? { L: mm(s.width), W: mm(s.length), H: mm(s.height) } : { L: mm(s.diameter), W: mm(s.diameter), H: mm(s.height) }; }
  let emit = null;
  const es = geometry?.simple?.emitter;
  if (es) emit = es.type === 'rect' ? { L: mm(es.width), W: mm(es.length) } : { L: mm(es.diameter), W: mm(es.diameter) };
  return {
    id: v.id, name: v.name || M.product.name || v.id, number: v.number || M.product.number || '', description: v.description || M.product.description || '',
    manufacturer: M.header.manufacturer || '', product: M.product.name || '', photometry: main?.photometry || null, emitters,
    // flux: ışık yayanların toplamı (bilgi); mainFlux: fotometrisi tipe alınan ana ışık yayanın akısı (Φ ölçeği için)
    flux: sum('flux'), mainFlux: main?.flux ?? null, mainEmitterId: main?.emitterId ?? null, power: sum('power'), cct: main?.lightSource?.cct ?? null, cri: main?.lightSource?.cri ?? null,
    driver: main?.driver || null, emergency, sensors, geometry, dims, emit, attrs, warnings,
  };
}

/** Varyant listesi için kısa satır (seçim diyaloğu) */
export function variantLabel(r, fmt = (x, d = 0) => (+x).toFixed(d)) {
  const parts = [];
  if (r.number) parts.push(r.number);
  if (r.flux != null) parts.push(`${fmt(r.flux, 0)} lm`);
  if (r.power != null) parts.push(`${fmt(r.power, 1)} W`);
  if (r.cct != null) parts.push(`${fmt(r.cct, 0)} K`);
  if (r.cri != null) parts.push(`Ra ${fmt(r.cri, 0)}`);
  if (r.emergency) parts.push('acil');
  if (r.sensors.length) parts.push(t('sensörlü'));
  if (r.geometry?.kind === 'model') parts.push('L3D');
  return parts.join(' · ');
}

/**
 * Proje tip kaydının GLDF meta verisi (src/light/phfile.js tip kaydına `gldf` alanı olarak eklenir; düz JSON).
 * Bayt dizileri ve fotometri metni içermez.
 */
export function gldfMeta(M, r, { geoHash = null, sourceName = '' } = {}) {
  const d = r.driver;
  return {
    source: sourceName, uniqueId: M.header.uniqueId || '', manufacturer: r.manufacturer, product: r.product, variantId: r.id, variant: r.name, number: r.number,
    flux: r.flux, mainFlux: r.mainFlux ?? null, power: r.power, cct: r.cct, cri: r.cri, efficacy: r.flux != null && r.power > 0 ? +(r.flux / r.power).toFixed(1) : null,
    driver: d ? { name: d.name, count: d.count, interfaces: d.interfaces, dimmable: d.dimmable, standbyPower: d.standbyPower, voltage: d.voltage } : null,
    emergency: r.emergency, sensors: r.sensors.map((s) => ({ id: s.id, name: s.name, detectorTypes: s.detectorTypes, detectionMethods: s.detectionMethods, fileName: s.fileName })),
    ip: r.attrs.ip || null, ik: r.attrs.ik || null, safetyClass: r.attrs.safetyClass || null, powerFactor: r.attrs.powerFactor ?? null,
    usefulLife: r.attrs.usefulLife || [], dims: r.dims, emit: r.emit,
    emitters: r.emitters.map((e) => ({ id: e.emitterId, kind: e.kind, externalName: e.externalName, emergencyBehaviour: e.emergencyBehaviour, flux: e.flux, power: e.power, file: e.photometry?.name || null })),
    geometry: r.geometry ? { kind: r.geometry.kind, fileName: r.geometry.fileName || null, lod: r.geometry.lod || null, emitterNames: r.geometry.emitterNames || [], simple: r.geometry.simple || null, hash: geoHash } : null,
  };
}
