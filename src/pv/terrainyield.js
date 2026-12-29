// Eğimli arazideki yerleşimin ışınımı: yönelim gruplarına göre düzlem ışınımı, gölge payları, string içi yönelim farkı.
// runYield'e opt.terrain olarak verilir (src/pv/yield.js). Saf, DOM'suz; W/m², açı derece. Belge: docs/features/pvterrain.md
import { totalIrradiance, makeIam, planeCheck } from './transpose.js';
import { skyViewFactor } from './horizon.js';
import { t } from '../i18n.js';

/**
 * Stringlerin yönelim gruplarına dağılımı; aynı dağılımlı stringler tek kayıttır.
 * @param {object} layout modules[id].table; @param {object|null} cabling assignStrings sonucu; @param {object[]} groups tauGroups sonucu
 * @returns {{n: [number, number][], count: number}[]} n: [grup no, modül sayısı]. String düzeni yoksa boş
 */
export function stringComps(layout, cabling, groups) {
  const grp = new Map(), out = new Map();
  groups.forEach((g, k) => { for (const id of g.tables) grp.set(id, k); });
  for (const s of (cabling?.ok && cabling.strings) || []) {
    const c = new Map();
    for (const id of s.modules) { const g = grp.get(layout.modules[id]?.table); if (g == null) throw new Error(t('String düzeni bu yerleşime ait değil: yönelim farkı hesaplanamaz')); c.set(g, (c.get(g) || 0) + 1); }
    const n = [...c].sort((a, b) => a[0] - b[0]), key = n.join(';');
    if (out.has(key)) out.get(key).count++; else out.set(key, { n, count: 1 });
  }
  return [...out.values()];
}

/**
 * Seri bağlı farklı ışınımlı modüllerde kullanılabilen ışınım: akım k. en iyi modülünkidir, kalanlar baypastadır → max_k (k·G₍k₎).
 * @param {[number, number][]} list [modül sayısı, ışınım]
 */
export function maxKG(list) {
  let k = 0, used = 0, total = 0;
  for (const [n, G] of [...list].sort((a, b) => b[1] - a[1])) { k += n; total += n * G; used = Math.max(used, k * G); }
  return { used, total };
}

/**
 * Yıllık hesabın ışınım adımı.
 * @param {object} o shade: buildShade sonucu; comps: stringComps sonucu
 * @param {'linear'|'bypass'} o.mode 'bypass': gölge değen baypas bloğu direkt ışınımının tamamını kaybeder
 * @param {boolean} o.shading gölge hesaba katılsın mı; @param {object} o.plane model, albedo, iam … (YIELD_DEFAULTS.plane alanları)
 * @param {number} [o.svf] verilmezse runYield ile aynı kural; @param {object|null} [o.horizon] uzak ufuk
 * @param {boolean} [o.own] true: her grup kendi düzleminde; false: hepsi plane.tilt / plane.surfAz düzleminde
 * @param {string} [o.name] arazi yüzeyinin adı
 * @param {true|false|null} [o.surface] arazi yüzeyinin durumu (terrainState.state). Verim yalnız bundan ve arazi verisi olmayan masa yerinden
 *   eksik sayılır; taşıyıcı denetimlerinin sonucu carrier alanında taşınır. Verilmezse yerleşimin sonucundan okunur (o true ise yüzey de true'dur)
 */
export function makeTerrainOptics({ shade, comps = [], mode = 'linear', shading = true, plane, svf = null, horizon = null, own = true, name = '', surface }) {
  if (!own) planeCheck(plane);
  const K = shade.groups.length, model = plane.model || 'perez', bypass = mode === 'bypass', sky = svf ?? (horizon && plane.horizonDiffuse ? skyViewFactor(horizon) : 1);
  const groups = shade.groups.map((g) => ({ ...g, ...(own ? {} : { tilt: +plane.tilt, az: +plane.surfAz }) }));
  const iams = groups.map((g) => (plane.iam && plane.iam !== 'none' ? makeIam(plane.iam, plane.iamParams || {}, g.tilt) : null));
  const T = shade.terrain, notes = [], missing = [];
  if (surface !== undefined && surface !== true) missing.push(t('arazi yüzeyi (onay bekliyor ya da kullanılamıyor)'));
  if (!T || (surface === undefined && T.state !== true) || !Number.isFinite(T.holes?.ground)) missing.push(t('arazi yerleşiminin sonucu (uygun değil ya da kontrol edilemedi)'));
  if (T?.holes?.ground > 0) missing.push(t('arazi verisi olmayan {n} masa yeri', { n: T.holes.ground }));
  if (shading && shade.noTin) missing.push(t('yakın arazi gölgesi (arazi yüzeyi yok ya da masaların altında değil)'));
  if (K > 1 && own && !comps.length) missing.push(t('masaların yönelim farkı (string düzeni yok)'));
  notes.push(shading
    ? t('Arazide gölge masa masa hesaplanır, güneş konumu ızgarasından (azimut 5°, yükseklik 1–2,5°) ara değerle okunur: yıllık toplam için yeterlidir, tek saatin değeri yaklaşıktır')
    : t('Gölge hesaba katılmadı'));
  notes.push(t('Arazideki masalar {n} yönelim grubunda toplandı; DC modeli ve hücre sıcaklığı ağırlıklı ortalama ışınımla, bütün eviriciler ortak çalışıyormuş gibi hesaplandı', { n: K }));
  if (K > 1 && own) notes.push(t('Yönelim farkı string içindeki eğim ve azimut farkının kaybıdır; gölgenin elektriksel kaybı yalnız baypas seçeneğinde hesaplanır'));

  const none = { hill: new Float64Array(K), fs: new Float64Array(K), blk: new Float64Array(K) }, noDiff = new Float64Array(K);
  const dir = new Float64Array(K), rest = new Float64Array(K);
  return {
    name, groups, notes, missing, modules: shade.modules, own, far: !!horizon, carrier: { state: T?.state ?? null, bad: T?.bad ?? null, unknown: T?.unknown ?? null }, holes: T?.holes?.ground ?? null, mode: bypass ? 'bypass' : 'linear', shading: !!shading, diff: shading ? groups.reduce((s, g, k) => s + g.w * shade.diff[k], 0) : 0,
    /**
     * @param {object} p sun: {zenith, azimuth, elevation}; ghi, dni, dhi [W/m²]; doy: yılın günü; albedo
     * @returns {object} Gfree (ufuksuz), G, Gsh (gölgeli), Giam [W/m²]; elec, mis: çarpan; hill, table, sky: gölgenin aldığı ışınım [W/m²]
     */
    step({ sun, ghi, dni, dhi, doy, albedo }) {
      const { hill, fs, blk } = shading ? shade.at(sun.elevation, sun.azimuth) : none, diff = shading ? shade.diff : noDiff;
      const r = { Gfree: 0, G: 0, Gsh: 0, Giam: 0, elec: 1, mis: 1, hill: 0, table: 0, sky: 0 };
      let block = 0, cut = 0, open = 0;
      for (let k = 0; k < K; k++) {
        const { tilt, az, w } = groups[k], iam = iams[k];
        const base = { tilt, surfAz: az, zenith: sun.zenith, azimuth: sun.azimuth, elevation: sun.elevation, ghi, dni, dhi, doy, albedo, model, svf: sky, iam: null, coeffs: plane.coeffs };
        const x = totalIrradiance({ ...base, horizon }), G = Math.max(0, x.poa_global);
        r.G += w * G;
        r.Gfree += w * (horizon && (!x.beam_visible || sky !== 1) ? Math.max(0, totalIrradiance({ ...base, horizon: null, svf: 1 }).poa_global) : G);
        const circ = Math.min(x.poa_circumsolar || 0, x.poa_sky_diffuse), beam = x.poa_direct + circ, skyRest = x.poa_sky_diffuse - circ /* Perez ufuk bandı eksi olabilir: parçalar gök toplamını aşmaz */, gnd = x.poa_ground_diffuse;
        const lit = 1 - hill[k] - fs[k], fd = 1 - diff[k], fdir = iam ? (x.aoi < 90 ? iam.direct(x.aoi) : 0) : 1;
        r.hill += w * beam * hill[k]; r.table += w * beam * fs[k]; r.sky += w * skyRest * diff[k];
        r.Gsh += w * (beam * lit + skyRest * fd + gnd);
        dir[k] = beam * fdir; rest[k] = iam ? skyRest * fd * iam.sky + gnd * iam.ground : skyRest * fd + gnd;
        r.Giam += w * (dir[k] * lit + rest[k]);
        block += w * (blk[k] - fs[k]) * dir[k]; cut += w * lit * dir[k]; open += w * dir[k];
      }
      if (!(r.Giam > 0)) return r;
      if (bypass) r.elec = Math.max(0, 1 - block / r.Giam);
      if (K > 1 && own) {
        // gölge bütün gruplara ortalama payıyla uygulanır: grupların gölge farkı yönelim farkı sayılmaz
        const share = open > 0 ? cut / open : 1;
        let used = 0, total = 0;
        for (const c of comps) { if (c.n.length < 2) { const v = c.n[0][1] * (dir[c.n[0][0]] * share + rest[c.n[0][0]]) * c.count; used += v; total += v; continue; } const q = maxKG(c.n.map(([g, n]) => [n, dir[g] * share + rest[g]])); used += c.count * q.used; total += c.count * q.total; }
        if (total > 0) r.mis = used / total;
      }
      return r;
    },
  };
}
