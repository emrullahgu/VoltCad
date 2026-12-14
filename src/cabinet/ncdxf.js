// Pano NC delik / kesim verisi (P8) — montaj plakası ve kapı için delik ve kesim DXF'i. Dalga 3D "cabviews". Saf mantık, DOM yok.
// Arayüz: src/ext/cabviews.js (DELIKDXF) · Testler: tests/cabviews.test.js · Belge: docs/features/cabviews.md
// Kaynak plan: docs/arastirma/2026-12-02-dalga-3-plani.md §2.3 "cabviews"; SIMARIS/EPLAN araştırması §5.3 P8.
//
// GÜVENLİK: Bu modül G-code / takım yolu ÜRETMEZ. Çıktı yalnız geometri DXF'idir; işlem türü katman adındadır:
//   NC-KESIM          dikdörtgen (köşesi yuvarlatılabilir) kesimler — kapalı POLYLINE
//   NC-DELIK-<Ø>      delik / zımba (Ø mm, nokta ayırıcılı: NC-DELIK-4.2, NC-DELIK-22.3) — CIRCLE
//   NC-PARCA          parça konturu (plaka / kapı dış ölçüsü; bilgi amaçlı, kesilmez)
//   NC-BILGI          parça adı ve uyarı yazıları (CAM'de kapatılabilir)
// CAM programı (takım, ilerleme, sıra) Dalga 4'tedir; DXF imalattan önce kullanıcı tarafından denetlenmelidir.
//
// Parça koordinatları (mm):
//   plaka : montaj yüzünden (önden) bakış; plaka sol alt köşesi (0, 0) — src/cabinet.js plaka koordinatı
//   kapı  : dıştan bakış; kapı (muhafaza ön yüzü) sol alt köşesi (0, 0) — ön görünüş koordinatı
// DXF'te parçalar yan yana dizilir (plaka (0, 0)'da, kapı sağında partGap aralıkla); her parçanın yerleşim ötelemesi
// model.parts[i].origin'dedir.
//
// Delik kaynakları:
//   ray       : TH35 ray tespit delikleri ray ekseni boyunca; uçtan railEnd, aralık ≤ railPitch (eşit bölüm) — TİPİK kabul
//   kanal     : kablo kanalı tespit delikleri kanal ekseni boyunca; uçtan ductEnd, aralık ≤ ductPitch — TİPİK kabul
//   katalog   : cihaz kaydı mech.drillPatterns [{x, y, d, face?}] (cihaz sol alt köşesinden, mm; face: 'plate' | 'door')
//   varsayılan: (isteğe bağlı) plakaya vidalanan cihazın köşelerinde 4 delik — plateDevDefault; kapalıyken NC.SABLON uyarısı
//   elle      : proje durumundaki ek delikler / kesimler
// Kapı kesimleri: kayıt mech.cutout {W, H, r?} | {d}; yoksa ön yüz ölçüsünden kural:
//   - kare ve ≤ pushMax mm ön yüz → Ø pushHole (22 mm kumanda düğmesi / sinyal lambası serisi; yaygın montaj deliği 22,3 mm —
//     IEC 60947-5-1 cihaz ailesi; değer üretici montaj talimatıyla DOĞRULANMALI)
//   - ön yüz kenarı IEC 61554 anma ölçülerinden (48, 72, 96, 144 mm) → pano kesiti 45, 68, 92, 138 mm (IEC 61554 pano kesiti
//     anma ölçüleri; tolerans üretici verisidir)
//   - diğer: (G − cutShrink) × (Y − cutShrink) — kabul, NC.VARSAYIM uyarısı
// M5 vida için kılavuz matkabı Ø4,2 = d − P (5 − 0,8; ISO 2306 kılavuz matkabı çapları yaklaşımı) — varsayılan tespit deliği.
import { t, tOut } from '../i18n.js';

export const NC_LAYERS = { cut: 'NC-KESIM', part: 'NC-PARCA', info: 'NC-BILGI', drillPrefix: 'NC-DELIK-' };
export const NC_COLORS = { cut: 1, part: 8, info: 3, drill: 5 }; // ACI renkleri (DXF 62)

export const NC_DEFAULTS = Object.freeze({
  rails: true, railHoleD: 4.2, railPitch: 150, railEnd: 25,
  ducts: true, ductHoleD: 4.2, ductPitch: 250, ductEnd: 30,
  plateDevDefault: false, plateDevHoleD: 4.2, plateDevInset: 10,
  doorCuts: true, pushHole: 22.3, pushMax: 32, cutShrink: 4, cutRadius: 0,
  minWeb: 2, // delik kenarları arası en küçük et (mm) — altı NC.CAKISMA
  partGap: 100, labels: true, parts: 'both', // 'both' | 'plate' | 'door'
});

/** Bulgu kodları (yalnız bilgi; kural paketi değildir) */
export const NC_CODES = {
  'NC.SABLON': t('Plakaya vidalanan cihazın katalog delik şablonu (mech.drillPatterns) yok — delik üretilmedi'),
  'NC.VARSAYIM': t('Kapı kesimi katalogdan değil kuraldan türetildi — üretici montaj talimatıyla doğrulayın'),
  'NC.DISARI': t('Delik / kesim parça konturunun dışına taşıyor'),
  'NC.CAKISMA': t('Delikler / kesimler arasında et kalınlığı en küçük değerin altında'),
};
export const NC_REFS = {
  safety: t('G-code üretilmez (Dalga 3 güvenlik kararı; CAM Dalga 4). DXF imalattan önce denetlenmelidir.'),
  iec61554: t('IEC 61554 (pano tipi ölçü aletleri: ön çerçeve ve pano kesiti anma ölçüleri)'),
  push: t('IEC 60947-5-1 (kumanda devresi cihazları; 22 mm seri montaj deliği yaygın 22,3 mm — üretici verisiyle doğrulanmalı)'),
  tap: t('ISO 2306 (kılavuz matkabı çapları): M5 × 0,8 → Ø4,2 mm'),
  layer: t('Katman adı işlem türünü taşır (NC-KESIM, NC-DELIK-Ø) — SIMARIS/EPLAN araştırması §5.3 P8'),
};

/** IEC 61554 ön çerçeve anma ölçüsü → pano kesiti anma ölçüsü (mm) */
export const IEC61554_CUT = { 48: 45, 72: 68, 96: 92, 144: 138 };

const num = (v, d = NaN) => (v === '' || v == null || isNaN(+v) ? d : +v);
const pos = (v) => { const x = num(v); return isFinite(x) && x > 0 ? x : null; };
const r3 = (v) => Math.round(v * 1000) / 1000;

export function normalizeNcSettings(o = {}) {
  const s = { ...NC_DEFAULTS };
  const src = o && typeof o === 'object' ? o : {};
  for (const k of ['rails', 'ducts', 'plateDevDefault', 'doorCuts', 'labels']) if (typeof src[k] === 'boolean') s[k] = src[k];
  for (const k of ['railHoleD', 'railPitch', 'ductHoleD', 'ductPitch', 'plateDevHoleD', 'pushHole', 'pushMax']) { const v = pos(src[k]); if (v) s[k] = v; }
  for (const k of ['railEnd', 'ductEnd', 'plateDevInset', 'cutShrink', 'cutRadius', 'minWeb', 'partGap']) { const v = num(src[k]); if (isFinite(v) && v >= 0) s[k] = v; }
  if (['both', 'plate', 'door'].includes(src.parts)) s.parts = src.parts;
  // en küçük aralık: komşu tespit delikleri arasında minWeb et kalmalı (merkezler arası ≥ Ø + minWeb)
  s.railPitch = Math.max(s.railPitch, s.railHoleD + s.minWeb);
  s.ductPitch = Math.max(s.ductPitch, s.ductHoleD + s.minWeb);
  return s;
}

/** Delik çapının katman adı: NC-DELIK-4.2 (en çok 2 ondalık, nokta ayırıcı, sondaki sıfırlar atılır) */
export function drillLayer(d) { return NC_LAYERS.drillPrefix + String(+(+d).toFixed(2)); }

/**
 * Doğru parçası boyunca eşit aralıklı delik konumları (parametre t ∈ [0, L]): uçlardan e, aralık ≤ pitch.
 * L ≤ 2e → tek delik ortada. n = ⌈(L − 2e)/pitch⌉ + 1 ≥ 2 (en çok MAX_STATIONS).
 */
export const MAX_STATIONS = 1000; // bir eksen boyunca en çok delik (aralık sınırına ek güvenlik)
export function holeStations(L, pitch, e) {
  const len = num(L, 0);
  if (!(len > 0)) return [];
  const span = len - 2 * num(e, 0);
  if (span <= 1e-9) return [len / 2];
  const p = num(pitch, span) > 0 ? num(pitch, span) : span; // 0 / geçersiz aralık → iki uç delik
  const n = Math.min(MAX_STATIONS, Math.max(2, Math.ceil(span / p - 1e-9) + 1)); // üst sınır: donma / bellek taşması olmasın
  const step = span / (n - 1);
  return Array.from({ length: n }, (_, i) => r3(num(e, 0) + i * step));
}

/** Kapı cihazı kesimi: {shape:'circle', d} | {shape:'rect', w, h, r}; src: 'katalog' | 'kural' | 'varsayım' */
export function doorCutout(dev, s = NC_DEFAULTS) {
  const c = dev.cutout && typeof dev.cutout === 'object' ? dev.cutout : null;
  if (c) {
    if (pos(c.d)) return { shape: 'circle', d: +c.d, src: 'katalog' };
    if (pos(c.W) && pos(c.H)) return { shape: 'rect', w: +c.W, h: +c.H, r: Math.max(0, num(c.r, 0)), src: 'katalog' };
  }
  const W = num(dev.w, 0), H = num(dev.h, 0);
  if (!(W > 0 && H > 0)) return null;
  if (Math.abs(W - H) < 0.5 && W <= s.pushMax) return { shape: 'circle', d: s.pushHole, src: 'kural' };
  const cw = IEC61554_CUT[Math.round(W)], ch = IEC61554_CUT[Math.round(H)];
  if (cw && ch && Math.abs(W - Math.round(W)) < 0.01 && Math.abs(H - Math.round(H)) < 0.01) return { shape: 'rect', w: cw, h: ch, r: Math.max(0, s.cutRadius), src: 'kural' };
  const w = W - s.cutShrink, h = H - s.cutShrink;
  if (!(w > 0 && h > 0)) return null;
  return { shape: 'rect', w, h, r: Math.max(0, s.cutRadius), src: 'varsayım' };
}

/**
 * NC modeli (parçalar, delikler, kesimler, uyarılar).
 * @param {object} VM src/cabinet/views.js viewModel çıktısı (ön görünüş koordinatları; plaka kökeni VM.plate.x/y)
 * @param {{settings?, lookup?, extra?: {holes?: [{face, x, y, d}], cuts?: [{face, x, y, w, h, r?}]}}} o
 *   extra: elle eklenen delik / kesim (parça koordinatı; x, y kesimde merkez)
 * @returns {{parts: [{face, name, W, H, origin:[x,y], holes:[{x,y,d,src,ref}], cuts:[{x,y,w,h,r,src,ref}]}],
 *            warnings: [{code, message, ref?}], summary: {holes, byD: {Ø: adet}, cuts}, settings}}
 */
export function ncModel(VM, { settings = {}, lookup = null, extra = null } = {}) {
  const s = normalizeNcSettings(settings);
  const look = (id) => { if (!id || typeof lookup !== 'function') return null; try { return lookup(id) || null; } catch { return null; } };
  const warnings = [];
  const warn = (code, message, ref = null) => warnings.push({ code, message, ...(ref ? { ref } : {}) });
  const px = VM.plate.x, py = VM.plate.y;
  const plate = { face: 'plate', name: tOut('Montaj plakası'), W: VM.plate.W, H: VM.plate.H, holes: [], cuts: [] };
  const door = { face: 'door', name: tOut('Kapı'), W: VM.enc.W, H: VM.enc.H, holes: [], cuts: [] };
  const P = { plate, door };
  const hole = (part, x, y, d, src, ref) => { if (pos(d)) part.holes.push({ x: r3(x), y: r3(y), d: +d, src, ref }); };
  // ray tespit delikleri (ray ekseni)
  if (s.rails) for (const r of VM.rails) {
    for (const t of holeStations(r.x1 - r.x0, s.railPitch, s.railEnd)) hole(plate, r.x0 - px + t, r.yc - py, s.railHoleD, 'ray', `ray ${r.id + 1}`);
  }
  // kanal tespit delikleri (kanal ekseni)
  if (s.ducts) for (const d of VM.ducts) {
    const hz = d.orient === 'h';
    const L = hz ? d.w : d.h;
    for (const t of holeStations(L, s.ductPitch, s.ductEnd)) {
      if (hz) hole(plate, d.x - px + t, d.y - py + d.h / 2, s.ductHoleD, 'kanal', `kanal ${d.id}`);
      else hole(plate, d.x - px + d.w / 2, d.y - py + t, s.ductHoleD, 'kanal', `kanal ${d.id}`);
    }
  }
  // cihaz delik şablonları
  const pattern = (rec) => (Array.isArray(rec?.mech?.drillPatterns) ? rec.mech.drillPatterns.filter((h) => h && isFinite(+h.x) && isFinite(+h.y) && pos(h.d)) : []);
  for (const dv of VM.devices) {
    const rec = look(dv.catalogId);
    const pat = pattern(rec);
    if (pat.length) {
      for (const h of pat) {
        const face = h.face === 'door' ? 'door' : 'plate';
        if (dv.mount !== 'plate' && face === 'plate' && !h.always) continue; // ray cihazı plakaya vidalanmaz (always: zorla)
        if (face === 'plate') hole(plate, dv.x - px + +h.x, dv.y - py + +h.y, +h.d, 'katalog', dv.tag);
        else hole(door, dv.x + +h.x, dv.y + +h.y, +h.d, 'katalog', dv.tag);
      }
      continue;
    }
    if (dv.mount !== 'plate') continue;
    if (s.plateDevDefault) {
      const i = Math.min(s.plateDevInset, dv.w / 2, dv.h / 2);
      for (const [x, y] of [[i, i], [dv.w - i, i], [dv.w - i, dv.h - i], [i, dv.h - i]]) hole(plate, dv.x - px + x, dv.y - py + y, s.plateDevHoleD, 'varsayılan', dv.tag);
      warn('NC.VARSAYIM', t('{tag}: katalog delik şablonu yok — köşelerde {plateDevInset} mm içeride 4 × Ø{plateDevHoleD} varsayıldı', { tag: dv.tag, plateDevInset: s.plateDevInset, plateDevHoleD: s.plateDevHoleD }), dv.tag);
    } else warn('NC.SABLON', `${dv.tag}: ${NC_CODES['NC.SABLON']}`, dv.tag);
  }
  // kapı cihazları: kesim + katalog delikleri
  for (const k of VM.door) {
    const rec = k.rec || look(k.catalogId);
    for (const h of pattern(rec)) hole(door, k.x + +h.x, k.y + +h.y, +h.d, 'katalog', k.tag);
    if (!s.doorCuts) continue;
    const c = doorCutout(k, s);
    if (!c) continue;
    const cx = k.x + k.w / 2, cy = k.y + k.h / 2;
    if (c.shape === 'circle') hole(door, cx, cy, c.d, c.src === 'katalog' ? 'katalog' : 'kesim', k.tag);
    else door.cuts.push({ x: r3(cx), y: r3(cy), w: c.w, h: c.h, r: Math.min(c.r, c.w / 2, c.h / 2), src: c.src, ref: k.tag });
    if (c.src === 'varsayım') warn('NC.VARSAYIM', t('{tag}: kapı kesimi {w} × {h} mm (ön yüz − {cutShrink} mm) varsayıldı', { tag: k.tag, w: c.w, h: c.h, cutShrink: s.cutShrink }), k.tag);
  }
  // elle eklenenler
  for (const h of extra?.holes || []) { const part = P[h?.face === 'door' || h?.face === 'kapi' || h?.face === 'kapı' ? 'door' : 'plate']; if (isFinite(+h.x) && isFinite(+h.y)) hole(part, +h.x, +h.y, +h.d, 'elle', h.ref || 'elle'); }
  for (const c of extra?.cuts || []) {
    const part = P[c?.face === 'door' || c?.face === 'kapi' || c?.face === 'kapı' ? 'door' : 'plate'];
    if (isFinite(+c.x) && isFinite(+c.y) && pos(c.w) && pos(c.h)) part.cuts.push({ x: +c.x, y: +c.y, w: +c.w, h: +c.h, r: Math.min(Math.max(0, num(c.r, 0)), c.w / 2, c.h / 2), src: 'elle', ref: c.ref || 'elle' });
  }
  // yinelenen delikleri birleştir (aynı konum ve çap)
  for (const part of [plate, door]) {
    const seen = new Set();
    part.holes = part.holes.filter((h) => { const key = `${Math.round(h.x * 100)}|${Math.round(h.y * 100)}|${Math.round(h.d * 100)}`; if (seen.has(key)) return false; seen.add(key); return true; });
  }
  // denetim: kontur dışı, et kalınlığı
  for (const part of [plate, door]) {
    const nm = part.face === 'plate' ? t('plaka') : t('kapı');
    for (const h of part.holes) if (h.x - h.d / 2 < -1e-6 || h.y - h.d / 2 < -1e-6 || h.x + h.d / 2 > part.W + 1e-6 || h.y + h.d / 2 > part.H + 1e-6) warn('NC.DISARI', t('{nm}: Ø{d} delik ({ref}) {x}, {y} parça dışına taşıyor', { nm, d: h.d, ref: h.ref, x: r3(h.x), y: r3(h.y) }), h.ref);
    for (const c of part.cuts) if (c.x - c.w / 2 < -1e-6 || c.y - c.h / 2 < -1e-6 || c.x + c.w / 2 > part.W + 1e-6 || c.y + c.h / 2 > part.H + 1e-6) warn('NC.DISARI', t('{nm}: {w} × {h} kesim ({ref}) parça dışına taşıyor', { nm, w: c.w, h: c.h, ref: c.ref }), c.ref);
    const hs = [...part.holes].sort((a, b) => a.x - b.x);
    const maxD = hs.reduce((m, h) => Math.max(m, h.d), 0);
    let nClash = 0;
    for (let i = 0; i < hs.length && nClash < 50; i++) {
      for (let j = i + 1; j < hs.length; j++) {
        const a = hs[i], b = hs[j];
        const lim = (a.d + b.d) / 2 + s.minWeb;
        if (b.x - a.x >= (a.d + maxD) / 2 + s.minWeb) break; // sonraki daha büyük Ø delikler de taransın
        if (Math.abs(b.x - a.x) >= lim) continue;
        if (Math.hypot(b.x - a.x, b.y - a.y) < lim - 1e-6) { warn('NC.CAKISMA', t('{nm}: Ø{d} ({ref}) ile Ø{d2} ({ref2}) arası et < {minWeb} mm', { nm, d: a.d, ref: a.ref, d2: b.d, ref2: b.ref, minWeb: s.minWeb }), a.ref); nClash++; }
      }
    }
    for (const c of part.cuts) for (const h of part.holes) {
      const dx = Math.max(Math.abs(h.x - c.x) - c.w / 2, 0), dy = Math.max(Math.abs(h.y - c.y) - c.h / 2, 0);
      if (Math.hypot(dx, dy) < h.d / 2 + s.minWeb - 1e-6) warn('NC.CAKISMA', t('{nm}: Ø{d} ({ref}) {w} × {h} kesime ({ref2}) çok yakın', { nm, d: h.d, ref: h.ref, w: c.w, h: c.h, ref2: c.ref }), h.ref);
    }
    for (let i = 0; i < part.cuts.length; i++) for (let j = i + 1; j < part.cuts.length; j++) {
      const a = part.cuts[i], b = part.cuts[j];
      if (Math.abs(a.x - b.x) < (a.w + b.w) / 2 + s.minWeb - 1e-6 && Math.abs(a.y - b.y) < (a.h + b.h) / 2 + s.minWeb - 1e-6) warn('NC.CAKISMA', t('{nm}: {ref} ve {ref2} kesimleri çakışıyor', { nm, ref: a.ref, ref2: b.ref }), a.ref);
    }
  }
  const parts = [];
  if (s.parts !== 'door') parts.push(plate);
  if (s.parts !== 'plate') parts.push(door);
  let x = 0;
  for (const p of parts) { p.origin = [x, 0]; x += p.W + s.partGap; }
  const byD = {};
  let holes = 0, cuts = 0;
  for (const p of parts) { for (const h of p.holes) { const k = String(+h.d.toFixed(2)); byD[k] = (byD[k] || 0) + 1; holes++; } cuts += p.cuts.length; }
  return { parts, warnings, summary: { holes, byD, cuts }, settings: s };
}

// ---------------------------------------------------------------- DXF (AutoCAD R12 / AC1009 ASCII)

const fnum = (v) => { const n = Number(v) || 0; const s = String(+n.toFixed(6)); return s.includes('.') || s.includes('e') ? s : s + '.0'; };
const asc = (s) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/[ÇĞİÖŞÜçğıöşüØ×—–]/g, (c) => ({ Ç: 'C', Ğ: 'G', İ: 'I', Ö: 'O', Ş: 'S', Ü: 'U', ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u', Ø: 'D', '×': 'x', '—': '-', '–': '-' }[c] || '?')).replace(/[^\x20-\x7e]/g, '?');

/** Köşesi r yarıçapla yuvarlatılmış dikdörtgenin köşe/yay noktaları ([x, y, bulge]) — merkez (cx, cy) */
export function roundedRect(cx, cy, w, h, r = 0) {
  const x0 = cx - w / 2, x1 = cx + w / 2, y0 = cy - h / 2, y1 = cy + h / 2;
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr < 1e-9) return [[x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]];
  const b = Math.tan(Math.PI / 8); // 90° yay: bulge = tan(θ/4)
  return [[x0 + rr, y0, 0], [x1 - rr, y0, b], [x1, y0 + rr, 0], [x1, y1 - rr, b], [x1 - rr, y1, 0], [x0 + rr, y1, b], [x0, y1 - rr, 0], [x0, y0 + rr, b]];
}

/** NC modelinin varlık listesi (katman + geometri; mm). k: çizim birimi ölçeği, at: öteleme (çizim birimi) */
export function ncEntities(model, { k = 1, at = [0, 0], labels = model?.settings?.labels !== false } = {}) {
  const E = [];
  const X = (p, x) => (at[0] + (p.origin[0] + x) * k), Y = (p, y) => (at[1] + (p.origin[1] + y) * k);
  const poly = (layer, pts) => E.push({ type: 'LWPOLYLINE', layer, colorIndex: 256, flag: 1, constantWidth: 0, vertices: pts.map(([x, y, b]) => ({ x, y, bulge: b || 0 })) });
  for (const p of model.parts) {
    poly(NC_LAYERS.part, [[X(p, 0), Y(p, 0)], [X(p, p.W), Y(p, 0)], [X(p, p.W), Y(p, p.H)], [X(p, 0), Y(p, p.H)]]);
    for (const c of p.cuts) poly(NC_LAYERS.cut, roundedRect(c.x, c.y, c.w, c.h, c.r).map(([x, y, b]) => [X(p, x), Y(p, y), b]));
    for (const h of p.holes) E.push({ type: 'CIRCLE', layer: drillLayer(h.d), colorIndex: 256, center: { x: X(p, h.x), y: Y(p, h.y), z: 0 }, radius: (h.d / 2) * k });
    if (labels) {
      const th = Math.max(5, Math.min(20, p.W / 40));
      E.push({ type: 'TEXT', layer: NC_LAYERS.info, colorIndex: 256, text: tOut('{name} {W} x {H} mm — {holes} delik, {cuts} kesim', { name: p.name, W: r3(p.W), H: r3(p.H), holes: p.holes.length, cuts: p.cuts.length }), startPoint: { x: X(p, 0), y: Y(p, p.H + th * 0.8), z: 0 }, endPoint: { x: X(p, 0), y: Y(p, p.H + th * 0.8), z: 0 }, textHeight: th * k, rotation: 0, xScale: 1, halign: 0, valign: 0 });
    }
  }
  return E;
}

/** Kullanılan katmanlar ve ACI renkleri */
export function ncLayers(model) {
  const L = new Map([[NC_LAYERS.part, NC_COLORS.part], [NC_LAYERS.cut, NC_COLORS.cut], [NC_LAYERS.info, NC_COLORS.info]]);
  const ds = new Set();
  for (const p of model.parts) for (const h of p.holes) ds.add(+h.d.toFixed(2));
  for (const d of [...ds].sort((a, b) => a - b)) L.set(drillLayer(d), NC_COLORS.drill);
  return L;
}

/**
 * NC modelinden bağımsız R12 (AC1009) ASCII DXF metni (mm; CIRCLE + kapalı POLYLINE/VERTEX + TEXT). CRLF satır sonu.
 * R12, CAM / lazer / zımba yazılımlarının en geniş okuduğu sürümdür. Yazılar ASCII'ye indirgenir.
 */
export function writeNcDxf(model, { labels = model?.settings?.labels !== false, title = tOut('VoltCAD pano NC verisi') } = {}) {
  const out = [];
  const g = (c, v) => { out.push(String(c).padStart(3, ' '), String(v)); };
  const ents = ncEntities(model, { labels });
  let x0 = 0, y0 = 0, x1 = 0, y1 = 0;
  for (const p of model.parts) { x1 = Math.max(x1, p.origin[0] + p.W); y1 = Math.max(y1, p.origin[1] + p.H); }
  const layers = ncLayers(model);
  g(999, asc(tOut('{title} - G-code DEGILDIR; imalattan once denetleyin', { title })));
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1009');
  g(9, '$INSBASE'); g(10, '0.0'); g(20, '0.0'); g(30, '0.0');
  g(9, '$EXTMIN'); g(10, fnum(x0)); g(20, fnum(y0)); g(30, '0.0');
  g(9, '$EXTMAX'); g(10, fnum(x1)); g(20, fnum(y1)); g(30, '0.0');
  g(9, '$LIMMIN'); g(10, fnum(x0)); g(20, fnum(y0));
  g(9, '$LIMMAX'); g(10, fnum(x1)); g(20, fnum(y1));
  g(9, '$MEASUREMENT'); g(70, 1);
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'TABLES');
  g(0, 'TABLE'); g(2, 'LTYPE'); g(70, 1);
  g(0, 'LTYPE'); g(2, 'CONTINUOUS'); g(70, 0); g(3, 'Solid line'); g(72, 65); g(73, 0); g(40, '0.0');
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'LAYER'); g(70, layers.size + 1);
  g(0, 'LAYER'); g(2, '0'); g(70, 0); g(62, 7); g(6, 'CONTINUOUS');
  for (const [name, col] of layers) { g(0, 'LAYER'); g(2, name); g(70, 0); g(62, col); g(6, 'CONTINUOUS'); }
  g(0, 'ENDTAB');
  g(0, 'TABLE'); g(2, 'STYLE'); g(70, 1);
  g(0, 'STYLE'); g(2, 'STANDARD'); g(70, 0); g(40, '0.0'); g(41, '1.0'); g(50, '0.0'); g(71, 0); g(42, '2.5'); g(3, 'txt'); g(4, '');
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'BLOCKS'); g(0, 'ENDSEC');
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of ents) {
    if (e.type === 'CIRCLE') { g(0, 'CIRCLE'); g(8, e.layer); g(10, fnum(e.center.x)); g(20, fnum(e.center.y)); g(30, '0.0'); g(40, fnum(e.radius)); }
    else if (e.type === 'LWPOLYLINE') {
      g(0, 'POLYLINE'); g(8, e.layer); g(66, 1); g(10, '0.0'); g(20, '0.0'); g(30, '0.0'); g(70, 1);
      for (const v of e.vertices) { g(0, 'VERTEX'); g(8, e.layer); g(10, fnum(v.x)); g(20, fnum(v.y)); g(30, '0.0'); if (v.bulge) g(42, fnum(v.bulge)); }
      g(0, 'SEQEND'); g(8, e.layer);
    } else if (e.type === 'TEXT') { g(0, 'TEXT'); g(8, e.layer); g(10, fnum(e.startPoint.x)); g(20, fnum(e.startPoint.y)); g(30, '0.0'); g(40, fnum(e.textHeight)); g(1, asc(e.text)); }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return out.join('\r\n') + '\r\n';
}

/** Basit DXF okuyucu (test / doğrulama): ENTITIES bölümündeki CIRCLE ve POLYLINE (köşeleriyle), TABLES'taki katman adları */
export function scanNcDxf(text) {
  const L = String(text).split(/\r\n|\r|\n/);
  const circles = [], polys = [], layers = [];
  let sec = null, cur = null, expectName = false;
  const end = () => {
    if (cur?.type === 'CIRCLE') circles.push(cur);
    else if (cur?.type === 'POLYLINE') polys.push(cur);
    else if (cur?.type === 'LAYER' && cur.name) layers.push(cur.name);
    cur = null;
  };
  for (let i = 0; i + 1 < L.length; i += 2) {
    const c = +L[i].trim(), v = L[i + 1].trim();
    if (c === 0) {
      if (v === 'VERTEX' && cur?.type === 'POLYLINE') { cur.vertices.push({}); continue; }
      end();
      if (v === 'SECTION') expectName = true;
      else if (v === 'ENDSEC') sec = null;
      else if (sec === 'ENTITIES' && (v === 'CIRCLE' || v === 'POLYLINE')) cur = { type: v, layer: '0', vertices: [] };
      else if (sec === 'TABLES' && v === 'LAYER') cur = { type: 'LAYER' };
      continue;
    }
    if (expectName && c === 2) { sec = v; expectName = false; continue; }
    if (!cur) continue;
    if (cur.type === 'LAYER') { if (c === 2) cur.name = v; continue; }
    if (cur.type === 'POLYLINE' && cur.vertices.length) {
      const vx = cur.vertices[cur.vertices.length - 1];
      if (c === 10) vx.x = +v; else if (c === 20) vx.y = +v; else if (c === 42) vx.b = +v;
      continue;
    }
    if (c === 8) cur.layer = v;
    else if (cur.type === 'CIRCLE') { if (c === 10) cur.x = +v; else if (c === 20) cur.y = +v; else if (c === 40) cur.r = +v; }
  }
  end();
  return { circles, polys, layers };
}
