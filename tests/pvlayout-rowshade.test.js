// Sıra aralığı / GCR / sıradan sıraya gölge (src/pv/rowshade.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shadingPitch, pitchForSun, shadedFraction, limitAngle, profileAngle, gcr, pitchFromGcr, tableDims } from '../src/pv/rowshade.js';
import { sunFromSolarTime } from '../src/pv/sun.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} ≉ ${b} (±${tol})`);
const R = Math.PI / 180;

test('el hesabı: 2 dikey modül (L = 3,464 m), β = 25°, φ = 39,9°, 21 Aralık 10:00–14:00 güneş saati → d ≈ 6,503 m', () => {
  const L = 2 * 1.722 + 0.02;
  const r = shadingPitch({ L, tilt: 25, azimuth: 180, lat: 39.9 });
  assert.ok(r.ok, r.errors.join());
  // 10:00: sin α = sinφ sinδ + cosφ cosδ cos30° → α ≈ 20,76°, γs ≈ 150,6°
  const s = sunFromSolarTime(39.9, r.declination, 10);
  const hand = L * Math.cos(25 * R) + L * Math.sin(25 * R) * Math.cos((s.azimuth - 180) * R) / Math.tan(s.elevation * R);
  near(r.pitch, hand, 1e-9);
  near(r.pitch, 6.503, 0.01);
  near(r.worst.hour, 10, 1e-9); // simetrik aralıkta en kötü an uçlardadır
  near(r.gcr, L / r.pitch, 1e-12);
  // sınır açısı = en kötü andaki profil açısı (tanımın tutarlılığı)
  near(r.limitAngle, r.worst.profile, 1e-6);
  assert.equal(r.date.month, 12);
});

test('formül: güneş dizinin tam karşısında d = L·cosβ + L·sinβ/tanα; arkasında yalnız izdüşüm; ufkun altında null', () => {
  near(pitchForSun(2, 30, 20, 180, 180), 2 * Math.cos(30 * R) + 2 * Math.sin(30 * R) / Math.tan(20 * R), 1e-12);
  near(pitchForSun(2, 30, 20, 10, 180), 2 * Math.cos(30 * R), 1e-12);
  assert.equal(pitchForSun(2, 30, -1, 180, 180), null);
  near(pitchForSun(2, 0, 15, 180, 180), 2, 1e-12); // yatay modül: d = L
  assert.equal(profileAngle(20, 0, 180), null);
  near(profileAngle(20, 180, 180), 20, 1e-12);
  near(profileAngle(20, 120, 180), Math.atan(Math.tan(20 * R) / Math.cos(60 * R)) / R, 1e-12);
});

test('gölgeli oran: gölgesiz adımda 0, adım 0 iken 1, adımla monoton azalır; sınır açısında 0', () => {
  const L = 3.4, b = 25, el = 18, az = 160, A = 180;
  const d0 = pitchForSun(L, b, el, az, A);
  near(shadedFraction(L, b, d0, el, az, A), 0, 1e-9);
  assert.equal(shadedFraction(L, b, 0, el, az, A), 1);
  let prev = 1;
  for (let d = 0.5; d <= d0; d += 0.25) { const f = shadedFraction(L, b, d, el, az, A); assert.ok(f <= prev + 1e-12); prev = f; }
  // benzer üçgenler: adımın yarısı kadar eksik → doğrusal oran
  const ap = profileAngle(el, az, A) * R;
  const d = 0.8 * d0;
  near(shadedFraction(L, b, d, el, az, A), 1 - (d * Math.sin(ap)) / (L * Math.sin(ap + b * R)), 1e-12);
  near(limitAngle(L, b, d0), profileAngle(el, az, A), 1e-9);
  assert.equal(shadedFraction(L, b, 1, 20, 0, 180), 0); // güneş arkada
});

test('GCR ↔ adım; masa ölçüleri (dikey/yatay)', () => {
  near(gcr(3.4, 6.8), 0.5, 1e-12); near(pitchFromGcr(3.4, 0.5), 6.8, 1e-12);
  assert.equal(gcr(1, 0), null);
  const p = tableDims({ length: 2, width: 1 }, 'portrait', 10, 2, 0.02, 0.03);
  near(p.width, 10 + 9 * 0.02, 1e-12); near(p.depth, 4.03, 1e-12); assert.equal(p.along, 1); assert.equal(p.slope, 2);
  const l = tableDims({ length: 2, width: 1 }, 'landscape', 5, 3, 0, 0);
  assert.equal(l.width, 10); assert.equal(l.depth, 3);
});

test('güney yarıküre: kuzeye bakan dizi 21 Haziran ölçütü, kuzey yarıküredeki ayna durumuyla aynı', () => {
  const n = shadingPitch({ L: 3, tilt: 20, azimuth: 180, lat: 33.9 });
  const s = shadingPitch({ L: 3, tilt: 20, azimuth: 0, lat: -33.9 });
  assert.equal(s.date.month, 6);
  near(s.pitch, n.pitch, n.pitch * 0.005);
});

test('yerel saat ölçütü: boylam/dilim gerekir; doğu-batı kayması en kötü anı değiştirir', () => {
  const bad = shadingPitch({ L: 3, tilt: 20, lat: 39.9, time: 'clock' });
  assert.equal(bad.ok, false);
  const r = shadingPitch({ L: 3, tilt: 20, lat: 39.93, lon: 32.86, tz: 3, time: 'clock', from: 10, to: 14 });
  assert.ok(r.ok);
  // Ankara'da güneş öğlesi ≈ 12:49 (yerel) → 10:00 sabah sınırı daha düşük güneş, en kötü an 10:00
  near(r.worst.hour, 10, 1e-9);
  const sol = shadingPitch({ L: 3, tilt: 20, lat: 39.93 });
  assert.ok(r.pitch > sol.pitch);
});

test('girdi hataları ve uyarılar', () => {
  assert.equal(shadingPitch({ L: 0, tilt: 20, lat: 40 }).ok, false);
  assert.equal(shadingPitch({ L: 3, tilt: 95, lat: 40 }).ok, false);
  assert.equal(shadingPitch({ L: 3, tilt: 20, lat: 40, from: 14, to: 10 }).ok, false);
  const night = shadingPitch({ L: 3, tilt: 20, lat: 40, from: 0, to: 3 });
  assert.equal(night.ok, false);
  const wide = shadingPitch({ L: 3, tilt: 20, lat: 40, from: 7, to: 17 });
  assert.ok(wide.ok && wide.notes.length >= 1);
});
