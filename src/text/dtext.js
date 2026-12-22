// Ü3.7 Yazı — DTEXT akışı: yaslama, yükseklik, açı, Enter ile sonraki satır (saf durum makinesi).
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Arayüz (yerinde satır kutusu, komut istemi) src/ext/textedit.js içindedir. Ayrıntı: docs/features/text-editor.md
//
// AutoCAD DTEXT davranışı: her satır ayrı bir TEXT nesnesidir; Enter sonraki satırı bir öncekinin altına (yazı
// yönüne dik, satır aralığı = 5/3 × yükseklik × çarpan) taşır; boş satırda Enter komutu bitirir; satır yazarken
// çizimde başka bir noktaya tıklamak sonraki satırın başlangıcını oraya taşır.

/** Yaslama seçenekleri → [halign (DXF 72), valign (DXF 73)] — src/cmdengine.js JUST ile aynı */
export const JUSTIFY = Object.freeze({
  L: [0, 0], C: [1, 0], R: [2, 0], A: [3, 0], M: [4, 0], F: [5, 0],
  TL: [0, 3], TC: [1, 3], TR: [2, 3], ML: [0, 2], MC: [1, 2], MR: [2, 2], BL: [0, 1], BC: [1, 1], BR: [2, 1],
});
/** Türkçe kısaltmalar (S=Sol, O=Orta, Sğ=Sağ; Ü/Or/A = üst/orta/alt) */
const TR_ALIASES = { S: 'L', SOL: 'L', O: 'C', ORTA: 'C', SG: 'R', SAG: 'R', SAĞ: 'R', H: 'A', HIZALI: 'A', MERKEZ: 'M', SIGDIR: 'F', SIĞDIR: 'F',
  US: 'TL', UO: 'TC', USG: 'TR', OS: 'ML', OO: 'MC', OSG: 'MR', AS: 'BL', AO: 'BC', ASG: 'BR' };
export const LINE_FACTOR = 5 / 3;

/** Yaslama girdisini AutoCAD koduna çevirir ('mc', 'Orta', 'TL' …); tanınmazsa null */
export function parseJustify(s) {
  const k = String(s ?? '').trim().toLocaleUpperCase('tr').replace(/İ/g, 'I');
  if (JUSTIFY[k]) return k;
  if (TR_ALIASES[k]) return TR_ALIASES[k];
  return null;
}
export const justifyCodes = (j) => JUSTIFY[j] || JUSTIFY.L;
/** A (hizalı) ve F (sığdır) iki nokta ister */
export const needsTwoPoints = (j) => j === 'A' || j === 'F';

/** Sonraki satırın başlangıç noktası (yazı yönüne dik, aşağı) */
export function nextLinePoint(p, height, rotation = 0, spacing = 1) {
  const d = height * LINE_FACTOR * (spacing || 1);
  return [p[0] + d * Math.sin(rotation), p[1] - d * Math.cos(rotation)];
}

/**
 * Tek satırlık TEXT nesnesi. just: JUSTIFY anahtarı; p: yerleştirme (L için başlangıç, diğerlerinde hizalama) noktası;
 * p2: A/F için ikinci nokta (açı bu iki noktadan; A'da yükseklik genişlikten türetilmez, çizimde yaklaşık gösterilir).
 */
export function makeTextEntity({ p, p2 = null, text, height, rotation = 0, just = 'L', props = {}, styleName = 'Standard', xScale = 1 }) {
  const [ha, va] = justifyCodes(just);
  const P = { x: p[0], y: p[1], z: 0 };
  let rot = rotation, end = ha || va ? { ...P } : { x: 0, y: 0, z: 0 };
  if (needsTwoPoints(just) && p2) { end = { x: p2[0], y: p2[1], z: 0 }; rot = Math.atan2(p2[1] - p[1], p2[0] - p[0]); }
  return { type: 'TEXT', ...props, text: String(text ?? ''), startPoint: P, endPoint: end, textHeight: height, rotation: rot, xScale, halign: ha, valign: va, styleName };
}

/**
 * DTEXT oturumu: start → (line)* → bitiş. Her satır commitLine ile nesneye dönüşür; boş satır null döner (bitiş).
 * Oturum yalnız nokta ve ayarları tutar; belgeye yazmak çağıranın işidir (satır başına tek geri alma adımı, AutoCAD gibi).
 */
export function createDtextSession({ height = 2.5, rotation = 0, just = 'L', spacing = 1, props = {}, styleName = 'Standard' } = {}) {
  const S = {
    height, rotation, just, spacing, props, styleName,
    point: null, p2: null, lines: [], first: null,
    /** İlk nokta (A/F'de ikinci nokta ayrıca setSecond ile) */
    start(p) { S.point = [p[0], p[1]]; S.first = [p[0], p[1]]; return S; },
    setSecond(p2) {
      S.p2 = [p2[0], p2[1]];
      S.rotation = Math.atan2(p2[1] - S.point[1], p2[0] - S.point[0]);
      return S;
    },
    /** Satır yazarken başka noktaya tıklama: sonraki satır oradan başlar */
    relocate(p) { S.point = [p[0], p[1]]; S.p2 = null; return S; },
    /** Satırı bitirir: nesne (ya da boş satırda null) döner ve noktayı sonraki satıra taşır */
    commitLine(text) {
      if (!S.point) throw new Error('DTEXT: başlangıç noktası yok');
      const s = String(text ?? '').replace(/[\r\n]+/g, ' ');
      if (!s.trim()) return null;
      let p2 = null;
      if (needsTwoPoints(S.just) && S.p2) p2 = S.p2;
      const e = makeTextEntity({ p: S.point, p2, text: s, height: S.height, rotation: S.rotation, just: S.just, props: S.props, styleName: S.styleName });
      S.lines.push(e);
      const np = nextLinePoint(S.point, S.height, S.rotation, S.spacing);
      if (p2) S.p2 = [p2[0] + (np[0] - S.point[0]), p2[1] + (np[1] - S.point[1])];
      S.point = np;
      return e;
    },
  };
  return S;
}
