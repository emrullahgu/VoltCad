// Ajan elektrik araçları — aydınlatma yerleşimi (saf mantık, DOM yok). Ayrıntı: docs/features/agent-tools-elec.md
//
//   elec_light_layout   (read)     mode 'general': ARMYERLES çekirdeği (src/light/autolayout.js autoLayout: lümen yöntemi →
//                                  SHR sınırlı ızgara → EN 12464-1 ızgarasında doğrudan + dolaylı hesapla doğrulama → ±1 sıra).
//                                  mode 'emergency': ACILYERLES çekirdeği (src/light/emerg-auto.js placeEmergency: EN 1838
//                                  vurgu noktaları, kaçış yolu aralık tablosu, anti-panik ızgarası, bulgu kalmayana dek düzeltme).
//                                  Çizimi değiştirmez.
//   elec_light_propose  (propose)  Aynı yerleşimi armatür sembolü (INSERT) ekleme ÖNERİSİ olarak sunar (genel: VC_ARMATUR_PANEL,
//                                  E-AYDINLATMA; acil: VC_ACIL_AYD, E-ACIL — ARMYERLES / ACILYERLES ile aynı blok, katman ve
//                                  işaretler). Kum havuzu kopyasında üretilir; asıl belge değişmez.
// Oda girdisi: ring_m (metre) ya da kapalı polyline UID'si (INSUNITS ile metreye çevrilir; yay parçaları köşe noktalarına
// indirgenir). Fotometri: deps.getTypes() listesinden type_id, yoksa kurgusal Lambert örnek tipi (gerçek ürün değildir).
// Izgara dünya eksenlerine paraleldir (ARMYERLES komutu odayı ana eksenine döndürür; bu araç döndürmez).
import { buildRoom, cleanRingInfo } from '../../light/room.js';
import { autoLayout, sampleGeneralType, AUTO_DEFAULTS, SAMPLE_LABEL } from '../../light/autolayout.js';
import { placeEmergency, AUTO_EM_DEFAULTS } from '../../light/emerg-auto.js';
import { sampleEmergencyType, emergencyTypes } from '../../light/emergency.js';
import { ensureSymbolBlock } from '../../symbols.js';
import { unitToMeter } from '../../calc.js';
import {
  ELEC_SOURCE, ELEC_MAX_BYTES, ELEC_BUDGET, elecMeta, srcs, rd, checkInput, fitElec, idIndex, sandboxOps, boxIdGen, rationaleText,
} from './elec-size.js';
import { t, tOut } from '../../i18n.js';

export const GEN_SYM = 'VC_ARMATUR_PANEL';
export const EM_SYM = 'VC_ACIL_AYD';
export const GEN_LAYER = 'E-AYDINLATMA';
export const EM_LAYER = 'E-ACIL';
/** ARMYERLES / ACILYERLES ile aynı işaret alanı (src/ext/lightauto.js FLAG) */
export const LAUTO_FLAG = '_lauto';
const PT = { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 };
const RING = { type: 'array', items: { type: 'number' }, minItems: 6, maxItems: 2000, description: 'Kapalı çokgen köşeleri [x0, y0, x1, y1, …] metre' };

export const LIGHT_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    mode: { type: 'string', enum: ['general', 'emergency'], description: 'general: genel aydınlatma (EN 12464-1); emergency: acil aydınlatma (EN 1838). Varsayılan general.' },
    ring_m: RING,
    polyline_uid: { type: 'string', maxLength: 64, description: 'Oda sınırı kapalı polyline UID\'si (ring_m yerine)' },
    H_m: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'Oda yüksekliği [m] (varsayılan 3)' },
    wp_m: { type: 'number', minimum: 0, maximum: 100, description: 'Çalışma düzlemi yüksekliği [m] (varsayılan 0,85)' },
    susp_m: { type: 'number', minimum: 0, maximum: 50, description: 'Armatür sarkma boyu [m] (varsayılan 0)' },
    MF: { type: 'number', exclusiveMinimum: 0, maximum: 1, description: 'Bakım faktörü (varsayılan 0,8; proje kabulü)' },
    reflectance: { type: 'object', additionalProperties: false, properties: { ceiling: { type: 'number', minimum: 0, maximum: 0.99 }, wall: { type: 'number', minimum: 0, maximum: 0.99 }, floor: { type: 'number', minimum: 0, maximum: 0.99 } }, description: 'Yansıtma katsayıları (varsayılan 0,7 / 0,5 / 0,2)' },
    E_lx: { type: 'number', exclusiveMinimum: 0, maximum: 100000, description: 'Hedef bakımlı ortalama aydınlık düzeyi Ēm [lx] (EN 12464-1 tablosundan kullanıcı verir; varsayılan 500)' },
    U0_min: { type: 'number', minimum: 0, maximum: 1, description: 'En küçük düzgünlük U0 = Emin/Em (varsayılan 0,6)' },
    shr_max: { type: 'number', exclusiveMinimum: 0, maximum: 10, description: 'Aralık/yükseklik oranı üst sınırı (üretici değeri; varsayılan 1,5)' },
    UF: { type: 'number', exclusiveMinimum: 0, maximum: 1.5, description: 'Kullanım faktörü (verilmezse eşdeğer kutu yaklaşığı)' },
    type_id: { type: 'string', maxLength: 120, description: 'Yüklü fotometri tipinin kimliği (FOTOMETRİ kütüphanesi); verilmezse kurgusal örnek tip' },
    flux_lm: { type: 'number', exclusiveMinimum: 0, maximum: 1000000, description: 'Örnek tip için armatür akısı [lm] (genel varsayılan 4000, acil 200)' },
    power_W: { type: 'number', minimum: 0, maximum: 100000, description: 'Armatür gücü [W] (LPD için)' },
    routes: { type: 'array', maxItems: 200, items: { type: 'object', additionalProperties: false, required: ['pts_m', 'width_m'], properties: { pts_m: { type: 'array', items: PT, minItems: 2, maxItems: 500 }, width_m: { type: 'number', exclusiveMinimum: 0, maximum: 100 }, label: { type: 'string', maxLength: 60 } } }, description: 'Acil: kaçış yolu merkez hatları (metre) ve genişlikleri' },
    points: { type: 'array', maxItems: 500, items: { type: 'object', additionalProperties: false, required: ['x_m', 'y_m', 'kind'], properties: { x_m: { type: 'number' }, y_m: { type: 'number' }, kind: { type: 'string', enum: ['cikis', 'merdiven', 'kot', 'yon', 'kesisim', 'son_cikis', 'yangin', 'ilkyardim', 'alarm', 'isaret'] }, label: { type: 'string', maxLength: 60 } } }, description: 'Acil: EN 1838 vurgu noktaları (çıkış kapısı, merdiven, yangın ekipmanı …)' },
    areas: { type: 'array', maxItems: 100, items: { type: 'object', additionalProperties: false, required: ['ring_m'], properties: { ring_m: RING, label: { type: 'string', maxLength: 60 } } }, description: 'Acil: anti-panik alanları' },
    mount_h_m: { type: 'number', exclusiveMinimum: 0, maximum: 50, description: 'Acil: montaj yüksekliği [m] (varsayılan 2,8)' },
  },
};
export const LIGHT_PROPOSE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { ...LIGHT_SCHEMA.properties, symbol_size_m: { type: 'number', exclusiveMinimum: 0, maximum: 10, description: 'Sembol boyu [m] (varsayılan 0,6)' }, title: { type: 'string', maxLength: 120 } },
};

/** Kapalı polyline → metre halkası (yaylar köşelere indirgenir) */
export function ringFromPolyline(doc, uid, toM) {
  const id = idIndex(doc).get(uid);
  const e = id != null ? doc.items.get(id)?.e : null;
  if (!e) throw new Error(t('Nesne bulunamadı: {uid}', { uid }));
  if (!(e.type === 'LWPOLYLINE' || e.type === 'POLYLINE2D') || !(e.flag & 1)) throw new Error(t('Oda sınırı kapalı bir polyline olmalı'));
  const v = (e.vertices || []).filter((p) => p && !(p.flag & 16));
  if (v.length < 3) throw new Error(t('Oda sınırı en az üç köşeli olmalı'));
  return { ring: v.flatMap((p) => [p.x * toM, p.y * toM]), arcs: v.some((p) => +p.bulge) };
}

/** Odanın halkası (metre) ve uyarıları */
function roomRing(doc, input, toM, warnings) {
  if (Array.isArray(input.ring_m)) {
    if (input.ring_m.length % 2) throw new Error(t('ring_m çift sayıda öğe içermeli (x, y çiftleri)'));
    return input.ring_m.slice();
  }
  if (input.polyline_uid) {
    if (!doc) throw new Error(t('Açık belge yok'));
    const r = ringFromPolyline(doc, input.polyline_uid, toM);
    if (r.arcs) warnings.push(t('Oda sınırındaki yaylar köşe noktalarına indirgendi'));
    return r.ring;
  }
  return null;
}

/** Genel aydınlatma (ARMYERLES çekirdeği). Dönüş: {res, room, type, assumptions, warnings, sources, engine} */
export function generalCore(doc, input, deps = {}) {
  const toM = doc ? unitToMeter(doc.units) : 1;
  const assumptions = [], warnings = [];
  const ring = roomRing(doc, input, toM, warnings);
  if (!ring) throw new Error(t('Oda sınırı gerekli: ring_m ya da polyline_uid'));
  const { ring: clean } = cleanRingInfo(ring);
  const def = { H: input.H_m ?? 3, wp: input.wp_m ?? 0.85, su: input.susp_m ?? 0, mf: input.MF ?? AUTO_DEFAULTS.MF };
  if (input.reflectance) Object.assign(def, { rc: input.reflectance.ceiling, rw: input.reflectance.wall, rf: input.reflectance.floor });
  const { room, warnings: rw } = buildRoom({ ring: clean, def });
  warnings.push(...(rw || []));
  if (input.H_m == null) assumptions.push(t('Oda yüksekliği 3 m alındı'));
  if (input.wp_m == null) assumptions.push(t('Çalışma düzlemi 0,85 m alındı'));
  if (input.MF == null) assumptions.push(t('Bakım faktörü MF = 0,8 alındı (proje kabulü)'));
  if (!input.reflectance) assumptions.push(t('Yansıtma katsayıları tavan 0,7 / duvar 0,5 / zemin 0,2 alındı'));
  if (input.E_lx == null) assumptions.push(t('Hedef Ēm = 500 lx alındı: mekân türüne göre EN 12464-1 tablosundan doğrulanmalı'));
  if (input.U0_min == null) assumptions.push(t('U0 ≥ 0,6 alındı'));
  if (input.shr_max == null) assumptions.push(t('SHR_max = 1,5 alındı (üretici değeriyle doğrulanmalı)'));
  let type = null;
  if (input.type_id) {
    type = (deps.getTypes?.() || []).find((x) => x?.id === input.type_id) || null;
    if (!type) throw new Error(t('Fotometri tipi bulunamadı: {id}', { id: input.type_id }));
  } else {
    type = sampleGeneralType(input.flux_lm ?? 4000, 'GENEL-ORNEK', { P: input.power_W ?? 36 });
    assumptions.push(t('{label}: Lambert dağılımlı {F} lm, {P} W', { label: SAMPLE_LABEL, F: input.flux_lm ?? 4000, P: input.power_W ?? 36 }));
  }
  const res = autoLayout(room, { type, E: input.E_lx, U0min: input.U0_min, MF: input.MF, shrMax: input.shr_max, UF: input.UF || null, P: input.power_W ?? type.P ?? 0 });
  warnings.push(...res.warnings);
  return { res, room, type, toM, assumptions, warnings, sources: srcs('light', 'lumen', 'shr'), engine: ['src/light/autolayout.js autoLayout / verifyLayout', 'src/lighting.js gridLayout', 'src/light/room.js utilisationFactor', 'src/light/illum.js', 'src/light/calcsurf.js'] };
}

/** Acil aydınlatma (ACILYERLES çekirdeği) */
export function emergencyCore(doc, input) {
  const toM = doc ? unitToMeter(doc.units) : 1;
  const assumptions = [], warnings = [];
  const routes = (input.routes || []).map((r) => ({ pts: r.pts_m.map((p) => [p[0], p[1]]), width: r.width_m, label: r.label || '' }));
  const areas = (input.areas || []).map((a) => ({ ring: a.ring_m.slice(), label: a.label || '' }));
  const ring = roomRing(doc, input, toM, warnings);
  if (ring && !areas.length) { areas.push({ ring, label: tOut('oda') }); assumptions.push(t('Oda sınırı anti-panik alanı olarak alındı')); } // etiket çizime yazılır (placeEmergency → INSERT adı): çıktı dili
  const points = (input.points || []).map((p) => ({ x: p.x_m, y: p.y_m, kind: p.kind, label: p.label || '' }));
  if (!routes.length && !areas.length && !points.length) throw new Error(t('Acil yerleşim için kaçış yolu (routes), anti-panik alanı (areas / oda) ya da vurgu noktası (points) gerekli'));
  const F = input.flux_lm ?? 200;
  const type = emergencyTypes([sampleEmergencyType(F)], {})[0];
  assumptions.push(t('{label}: acil işletme akısı {F} lm (kurgusal örnek)', { label: SAMPLE_LABEL, F }));
  const h = input.mount_h_m ?? AUTO_EM_DEFAULTS.h;
  if (input.mount_h_m == null) assumptions.push(t('Montaj yüksekliği {h} m alındı', { h }));
  assumptions.push(t('Acil hesapta yansıma 0 alınır (yalnız doğrudan bileşen), MF = {MF}', { MF: input.MF ?? AUTO_EM_DEFAULTS.MF }));
  const res = placeEmergency({ routes, points, areas, type, h, MF: input.MF ?? AUTO_EM_DEFAULTS.MF });
  for (const f of res.findings || []) if (f.severity === 'error' || f.severity === 'warning') warnings.push(String(f.message || f.text || ''));
  for (const f of res.unchecked || []) warnings.push(String(f.message || ''));
  if (res.ok == null) warnings.push(t('EN 1838 denetimi tamamlanamadı: yerleşimin uygunluğu kontrol edilemedi'));
  else if (!res.ok) warnings.push(t('Yerleşim tüm EN 1838 denetimlerini sağlamadı (bulgulara bakın)'));
  warnings.push(t('Özerklik süresi, test ve kayıt EN 50172 ve Türkiye yangın yönetmeliği profiline göre ACILBELGE ile belgelenmelidir'));
  return { res, type, toM, assumptions, warnings, sources: srcs('em1838', 'em50172'), engine: ['src/light/emerg-auto.js placeEmergency', 'src/light/emergency.js evalRoute / antiPanic / emphasisCheck', 'src/light/illum.js'] };
}

/** elec_light_layout çekirdeği */
export function lightLayout(doc, input, deps = {}) {
  if (input.mode === 'emergency') {
    const C = emergencyCore(doc, input);
    const rows = C.res.placed.map((p) => ({ x_m: rd(p.x, 3), y_m: rd(p.y, 3), z_m: rd(p.z, 3), reason: p.reason, label: p.label, ...(doc ? { x: rd(p.x / C.toM, 3), y: rd(p.y / C.toM, 3) } : {}) }));
    const head = {
      mode: 'emergency', placed: rows.length, ok: C.res.ok ?? null, iterations: C.res.iterations ?? null,
      spacing: (C.res.spacing || []).slice(0, 20).map((s) => ({ width_m: rd(s.width, 2), S_m: rd(s.S, 2), Se_m: rd(s.Se, 2) })),
      findings: (C.res.findings || []).filter((f) => f.severity !== 'info').slice(0, 20).map((f) => ({ severity: f.severity, text: String(f.message || f.text || '') })),
      ...elecMeta(C),
    };
    return fitElec(head, rows, 'luminaires', ELEC_BUDGET);
  }
  const C = generalCore(doc, input, deps);
  const r = C.res, v = r.verify;
  const rows = r.points.map(([x, y]) => ({ x_m: rd(x, 3), y_m: rd(y, 3), ...(doc ? { x: rd(x / C.toM, 3), y: rd(y / C.toM, 3) } : {}) }));
  const head = {
    mode: 'general', n: r.n, nx: r.nx, ny: r.ny, sx_m: rd(r.sx, 3), sy_m: rd(r.sy, 3), shr: rd(r.shr, 3), shr_max: r.shrMax, hm_m: rd(r.hm, 3), z_m: rd(r.z, 3),
    area_m2: rd(r.A, 2), UF: rd(r.UF, 3), uf_source: r.ufSrc, MF: r.MF, phi_lm: rd(r.phi, 1), N_lumen: r.lumen?.N ?? null,
    E_target_lx: r.E, Em_lx: rd(v.Em, 1), Emin_lx: rd(v.Emin, 1), Emax_lx: rd(v.Emax, 1), U0: rd(v.U0, 3), U0_min: r.U0min, ok: r.ok,
    P_total_W: rd(r.Ptot, 1), LPD_W_m2: rd(r.LPD, 2), type_id: r.typeId, sample: r.sample,
    steps: r.steps.map((s) => ({ nx: s.nx, ny: s.ny, n: s.n, Em_lx: rd(s.Em, 1), U0: rd(s.U0, 3), ok: s.ok, why: s.why })),
    ...elecMeta(C),
  };
  return fitElec(head, rows, 'luminaires', ELEC_BUDGET);
}

/** elec_light_propose çekirdeği: {ops, label, rationale, ...meta} — asıl belge DEĞİŞMEZ */
export function lightPropose(doc, input, deps = {}) {
  if (!doc) throw new Error(t('Açık belge yok'));
  const em = input.mode === 'emergency';
  const C = em ? emergencyCore(doc, input) : generalCore(doc, input, deps);
  const toM = C.toM;
  const pts = em ? C.res.placed.map((p) => ({ x: p.x, y: p.y, z: p.z, label: p.label })) : C.res.points.map(([x, y]) => ({ x, y, z: C.res.z }));
  if (!pts.length) throw new Error(t('Yerleştirilecek armatür yok'));
  const sz = (input.symbol_size_m ?? 0.6) / toM;
  if (input.symbol_size_m == null) C.assumptions.push(t('Sembol boyu 0,6 m alındı'));
  const sym = em ? EM_SYM : GEN_SYM, layer = em ? EM_LAYER : GEN_LAYER;
  const { ops } = sandboxOps(doc, (box) => {
    ensureSymbolBlock(box, sym);
    if (!box.layers.has(layer)) box.addLayer(layer, em ? '#ff3030' : '#ffff00');
    const newId = boxIdGen(box);
    const changes = pts.map((p) => {
      const ins = { type: 'INSERT', layer, colorIndex: 256, name: sym, insertionPoint: { x: p.x / toM, y: p.y / toM, z: 0 }, xScale: sz, yScale: sz, zScale: sz, rotation: 0, columnCount: 1, rowCount: 1, [LAUTO_FLAG]: em ? 'e' : 'g', _illum: { z: rd(p.z, 3) } };
      if (!C.type.sample) ins._illum.t = C.type.id;
      if (em) ins._acil = { k: 'lum', ad: String(p.label || '').slice(0, 60) };
      return { id: newId(), before: null, after: ins };
    });
    box._applyChanges(changes, 'after');
  });
  const meta = elecMeta(C);
  const head = em
    ? t('{n} acil armatür (EN 1838 denetimi: {ok})', { n: pts.length, ok: C.res.ok ? t('sağlandı') : C.res.ok == null ? t('kontrol edilemedi') : t('sağlanmadı') })
    : t('{n} armatür ({nx}×{ny}), Em {Em} lx (hedef {E}), U0 {U0}', { n: pts.length, nx: C.res.nx, ny: C.res.ny, Em: rd(C.res.verify.Em, 0), E: C.res.E, U0: rd(C.res.verify.U0, 2) });
  const label = (input.title || (em ? t('Acil aydınlatma yerleşimi ({n})', { n: pts.length }) : t('Armatür yerleşimi ({n})', { n: pts.length }))).slice(0, 120);
  return { ops, label, rationale: rationaleText(head, meta), placed: pts.length, ...meta };
}

/** deps: {getDoc, getTypes: () => illum tip listesi} */
export function createElecLightTools(deps = {}) {
  const docOf = () => deps.getDoc?.() || null;
  return [
    {
      name: 'elec_light_layout', title: t('Aydınlatma yerleşimi'), kind: 'read', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 30000,
      description: 'Bir oda için armatür yerleşimi hesaplar; çizimi değiştirmez. mode "general" (varsayılan): lümen yöntemi + SHR sınırlı ızgara + EN 12464-1 hesap ızgarasında doğrudan ve dolaylı hesapla doğrulama (Em, Emin, U0), sağlanmazsa sıra/sütun eklenir. Oda ring_m (metre köşe listesi) ya da kapalı polyline UID ile verilir. Hedef Ēm ve U0 mekân türüne göre kullanıcıdan alınmalı (EN 12464-1 tablosu); verilmezse 500 lx / 0,6 varsayılır. mode "emergency": EN 1838 acil aydınlatma — kaçış yolları (routes, metre), vurgu noktaları (points) ve anti-panik alanları (areas). Fotometri yüklenmemişse kurgusal Lambert örnek tip kullanılır (gerçek ürün değildir). Armatür noktaları hem metre hem çizim biriminde döner.',
      input_schema: LIGHT_SCHEMA,
      run: async (input) => lightLayout(docOf(), checkInput(LIGHT_SCHEMA, input), deps),
    },
    {
      name: 'elec_light_propose', title: t('Aydınlatma yerleşimi önerisi'), kind: 'propose', source: ELEC_SOURCE, maxResultBytes: ELEC_MAX_BYTES, timeoutMs: 30000,
      description: 'elec_light_layout ile aynı yerleşimi armatür sembolü ekleme ÖNERİSİ olarak sunar (genel: VC_ARMATUR_PANEL, E-AYDINLATMA katmanı; acil: VC_ACIL_AYD, E-ACIL). Çizim değişmez; kullanıcı "Uygula" derse tek geri alma adımıyla eklenir.',
      input_schema: LIGHT_PROPOSE_SCHEMA,
      run: async (input) => lightPropose(docOf(), checkInput(LIGHT_PROPOSE_SCHEMA, input), deps),
    },
  ];
}
