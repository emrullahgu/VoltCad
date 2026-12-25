// GES verim motoru — evirici (inverter) modeli (Dalga 3, pvyield). Saf, DOM'suz. Belge: docs/features/pvyield.md
//
//  • Verim eğrisi (OND / katalog "effCurve" [[Pdc W, η %]] ve gerilime göre "effCurves" [{V, points}]):
//      η(Pdc, Vdc) = gerilim eğrileri arasında Vdc'ye göre doğrusal, eğri içinde Pdc'ye göre doğrusal ara değer.
//      İlk noktanın altında kayıp doğrusal kabul edilir: Pkayıp(P) = L0 + k·P (ilk iki noktadan; L0 ≥ 0 öz tüketim).
//      Bu, Schmidt & Sauer (1996) kayıp modelinin doğrusal kısmıdır; ilk noktanın altında ölçüm olmadığından yaklaşıktır.
//  • PVWatts evirici modeli (Dobos 2014, NREL/TP-6A20-62641 "PVWatts Version 5 Manual", evirici verim bağıntısı):
//      ζ = Pdc/Pdc0 ;  η = (η_nom/η_ref)·(−0,0162·ζ − 0,0059/ζ + 0,9858) ;  Pac = min(η·Pdc, Pac0) ;  Pac0 = η_nom·Pdc0
//      (η_ref = 0,9637). pvlib-python (BSD-3-Clause) pvlib.inverter.pvwatts ile aynı tanım.
//  • Sabit verim: η = Avrupa verimi (ya da en yüksek verim).
// Ek sınırlar (tümü evirici başına): başlama eşiği (Pdc < Pth → 0), en büyük DC giriş gücü (Pdc_max), AC sınırlama (Pac_max,
// "kırpma"), MPPT gerilim penceresi (Vmppt_min … Vmppt_max) ve gece tüketimi. Bu modül hiçbir üreticinin verisini içermez.
import { decodePvText, parsePvObjects, childOf, pvNum } from './import-panond.js';

import { t } from '../i18n.js';
export const ETA_REF_PVWATTS = 0.9637;
/** Başlama eşiği akıl sınırı (Pac_nom oranı) */
export const PTH_MAX_FRAC = 0.1;
export const INV_MODELS = Object.freeze({ curve: t('Verim eğrisi (OND / katalog)'), pvwatts: 'PVWatts (Dobos 2014)', flat: t('Sabit verim (Avrupa)') });

const numv = (v) => { if (v === '' || v == null) return null; const n = typeof v === 'number' ? v : +String(v).replace(',', '.'); return Number.isFinite(n) ? n : null; };
const clampPts = (pts) => (Array.isArray(pts) ? pts.map((p) => [numv(p?.[0]), numv(p?.[1])]).filter((p) => p[0] > 0 && p[1] > 0 && p[1] <= 100).sort((a, b) => a[0] - b[0]) : []);

/** PVWatts evirici: AC gücü [W] (kırpma dahil). pdc0 = DC anma gücü (Pac0/η_nom) */
export function pvwattsAc(pdc, pdc0, etaNom = 0.96, etaRef = ETA_REF_PVWATTS) {
  if (!(pdc > 0) || !(pdc0 > 0)) return 0;
  const z = pdc / pdc0;
  const eta = (etaNom / etaRef) * (-0.0162 * z - 0.0059 / z + 0.9858);
  return Math.max(0, Math.min(eta * pdc, etaNom * pdc0));
}

/**
 * Tek verim eğrisinden çıkış gücü [W] (kırpmasız). pts: [[Pdc W, η %]] artan.
 * İlk noktanın altında doğrusal kayıp modeli; son noktanın üstünde son verim.
 */
export function curveAc(pts, pdc) {
  if (!(pdc > 0) || !pts.length) return 0;
  const [p1, e1] = pts[0];
  if (pdc <= p1) {
    const L1 = p1 * (1 - e1 / 100);
    let k = 0, L0 = L1;
    if (pts.length > 1) {
      const [p2, e2] = pts[1];
      const L2 = p2 * (1 - e2 / 100);
      k = (L2 - L1) / (p2 - p1 || 1);
      L0 = L1 - k * p1;
      if (L0 < 0) { L0 = 0; k = L1 / p1; }
    }
    return Math.max(0, pdc - L0 - k * pdc);
  }
  for (let i = 1; i < pts.length; i++) {
    if (pdc <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return pdc * ((y0 + ((y1 - y0) * (pdc - x0)) / (x1 - x0 || 1)) / 100);
    }
  }
  return pdc * (pts[pts.length - 1][1] / 100);
}

/**
 * OND metninden katalog kaydında bulunmayan ek değerler: başlama eşiği ve gece tüketimi.
 * OND dosyalarında her iki değer de W cinsindendir (ör. 250 kW evirici için PSeuil ≈ birkaç yüz W; Night_Loss birkaç W);
 * olağan dışı büyük eşik makeInverterModel'de ayrıca denetlenir.
 * @returns {{Pthresh_W:number|null, nightLoss_W:number|null}}
 */
export function ondExtras(data) {
  try {
    const { root } = parsePvObjects(decodePvText(data));
    const conv = childOf(root, 'Converter') || childOf(root, 'pvConverter');
    const get = (k) => { for (const n of [conv, root]) { const v = pvNum(n?.props?.[k.toLowerCase()]); if (v != null) return v; } return null; };
    const th = get('PSeuil') ?? get('PThresh');
    const nl = get('Night_Loss') ?? get('NightLoss');
    return { Pthresh_W: th, nightLoss_W: nl };
  } catch { return { Pthresh_W: null, nightLoss_W: null }; }
}

/**
 * Evirici model nesnesi (evirici başına).
 * @param {object} inv katalog "pv" evirici kaydı (Pac_nom_W, Pac_max_W, Pdc_max_W, Vmppt_min_V, Vmppt_max_V, eta_*, effCurve, effCurves …)
 * @param {{model?:'curve'|'pvwatts'|'flat', etaNom?:number (0…1), Pthresh_W?, nightLoss_W?, Pac_max_W?, Pdc_max_W?}} o
 * @returns {{type, Pac_nom, Pac_max, Pdc_max, Pth, night, Vmin, Vmax, notes, step(pdc, vdc): {pin, pacRaw, pac, lossThresh, lossPdcMax, lossEff, lossClip}}}
 */
export function makeInverterModel(inv = {}, o = {}) {
  const etaOk = (e) => { if (e != null && !(e > 0 && e <= 1)) throw new Error(t('Evirici verimi %{v} olanaksız: 0 ile 100 arasında girin', { v: +(100 * e).toFixed(2) })); return e; };
  const notes = [];
  const Pac_nom = numv(inv.Pac_nom_W);
  if (!(Pac_nom > 0)) throw new Error(t('Evirici AC anma gücü (Pac_nom) yok'));
  const Pac_max = numv(o.Pac_max_W) ?? numv(inv.Pac_max_W) ?? Pac_nom;
  const Pdc_max = numv(o.Pdc_max_W) ?? numv(inv.Pdc_max_W) ?? null;
  let Pth = Math.max(0, numv(o.Pthresh_W) ?? numv(inv.Pthresh_W) ?? 0);
  // akıl denetimi: başlama eşiği olağan olarak Pac_nom'un %1'inden küçüktür; %10'u aşan değer büyük olasılıkla birim
  // hatasıdır (kW ↔ W) ve eviriciyi hiç çalıştırmaz — yok sayılır, not düşülür
  if (Pth > PTH_MAX_FRAC * Pac_nom) {
    notes.push(t('Başlama eşiği {Pth} W, AC anma gücünün %{v}\'unu aşıyor (birim hatası?) — eşik yok sayıldı', { Pth, v: (100 * PTH_MAX_FRAC).toFixed(0) }));
    Pth = 0;
  }
  const night = Math.max(0, numv(o.nightLoss_W) ?? numv(inv.nightLoss_W) ?? 0);
  const Vmin = numv(inv.Vmppt_min_V), Vmax = numv(inv.Vmppt_max_V);
  const etaEuro = numv(inv.eta_euro_pct), etaMax = numv(inv.eta_max_pct);
  let type = String(o.model || 'curve').toLowerCase();
  let single = clampPts(inv.effCurve);
  let multi = Array.isArray(inv.effCurves) ? inv.effCurves.map((c) => ({ V: numv(c?.V), pts: clampPts(c?.points) })).filter((c) => c.V > 0 && c.pts.length >= 2).sort((a, b) => a.V - b.V) : [];
  if (type === 'curve' && single.length < 2 && !multi.length) {
    type = etaEuro || etaMax ? 'flat' : 'pvwatts';
    notes.push(t('Evirici verim eğrisi yok — {v} kullanıldı', { v: type === 'flat' ? t('sabit verim %{etaEuro}', { etaEuro: etaEuro ?? etaMax }) : t('PVWatts modeli (η_nom 0,96)') }));
  }
  let acOf;
  if (type === 'curve') {
    if (multi.length > 1) {
      notes.push(t('Verim eğrisi gerilime göre ({v})', { v: multi.map((c) => `${c.V} V`).join(', ') }));
      acOf = (p, v) => {
        if (!(v > 0) || v <= multi[0].V) return curveAc(multi[0].pts, p);
        const last = multi[multi.length - 1];
        if (v >= last.V) return curveAc(last.pts, p);
        for (let i = 1; i < multi.length; i++) {
          if (v <= multi[i].V) {
            const a = multi[i - 1], b = multi[i], t = (v - a.V) / (b.V - a.V || 1);
            return curveAc(a.pts, p) * (1 - t) + curveAc(b.pts, p) * t;
          }
        }
        return curveAc(last.pts, p);
      };
    } else {
      if (single.length < 2) single = multi[0].pts;
      acOf = (p) => curveAc(single, p);
    }
  } else if (type === 'pvwatts') {
    const etaNom = etaOk(numv(o.etaNom) ?? (etaEuro != null ? etaEuro / 100 : etaMax != null ? etaMax / 100 : 0.96));
    const pdc0 = Pac_nom / etaNom;
    // kırpma ayrıca uygulanır: burada sınırsız PVWatts verimi (Pac0 sınırı Pac_max ile aşağıda)
    acOf = (p) => {
      if (!(p > 0)) return 0;
      const z = p / pdc0;
      return Math.max(0, (etaNom / ETA_REF_PVWATTS) * (-0.0162 * z - 0.0059 / z + 0.9858) * p);
    };
  } else if (type === 'flat') {
    const e = etaOk(numv(o.etaNom) ?? ((etaEuro ?? etaMax ?? 96) / 100));
    acOf = (p) => (p > 0 ? p * e : 0);
  } else throw new Error(`Bilinmeyen evirici modeli: ${o.model}`);
  return {
    type, Pac_nom, Pac_max, Pdc_max, Pth, night, Vmin, Vmax, notes,
    /** Bir zaman adımı (evirici başına; pdc W, vdc V). Kayıplar W. */
    step(pdc, vdc = null) {
      const r = { pin: 0, pacRaw: 0, pac: 0, lossThresh: 0, lossPdcMax: 0, lossEff: 0, lossClip: 0 };
      if (!(pdc > 0)) return r;
      if (pdc < Pth) { r.lossThresh = pdc; return r; }
      let pin = pdc;
      if (Pdc_max > 0 && pin > Pdc_max) { r.lossPdcMax = pin - Pdc_max; pin = Pdc_max; }
      const raw = Math.min(pin, acOf(pin, vdc));
      r.pin = pin; r.pacRaw = raw; r.lossEff = pin - raw;
      r.pac = Math.min(raw, Pac_max);
      r.lossClip = raw - r.pac;
      return r;
    },
    /** Verim [%] (bilgi; kırpmasız) */
    eta(pdc, vdc = null) { return pdc > 0 ? (100 * Math.min(pdc, acOf(pdc, vdc))) / pdc : null; },
  };
}

/**
 * Avrupa ağırlıklı verim (bilgi): η_EU = 0,03·η5 + 0,06·η10 + 0,13·η20 + 0,10·η30 + 0,48·η50 + 0,20·η100 (yüzdeler Pdc,nom'a göre).
 * EN 50530 bağlamında yaygın tanım; ağırlıklar doğrulanmalı.
 */
export function euroEta(model, pdcNom, vdc = null) {
  const W = [[0.05, 0.03], [0.1, 0.06], [0.2, 0.13], [0.3, 0.1], [0.5, 0.48], [1, 0.2]];
  let s = 0;
  for (const [f, w] of W) s += w * (model.eta(f * pdcNom, vdc) ?? 0);
  return s;
}
