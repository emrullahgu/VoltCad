// Komut satırı sözdizimiyle çalışan komutlar: AutoLISP (command …), .scr betikleri ve araç makroları (src/cmdengine.js).
// Her işlev belirteçleri motor üzerinden okur: eng.ask / eng.val (PAUSE'da kullanıcıya sorar). Eksik belirteçte artımlı
// (command …) oturumu sonraki çağrıyı bekler. Seçenek sözcüklerinin başındaki "_" ve "." atılır. Ayrıntı: docs/features/autolisp.md
import { LispError } from './lisp.js';
import { translate, rotate, mul, scale, LW_TABLE, textWidth, cleanText } from './geometry.js';
import { ensureSymbolBlock, SYMBOLS } from './symbols.js';
import { ACI, nearestAci, setLayerColor } from './colors.js';
import { DEFAULT_STYLE_FONT } from './textltype.js';
import { layerEdits, commitLayerEdits } from './laytools.js';
import { planInsert, planBlock, attdefList, blockNameError } from './block/core.js';
import { SYSVARS } from './sysvars.js';
import { LISP_VARS } from './lispvars.js';
import { findKey, newLayer } from './lispent.js';
import { t } from './i18n.js';
import { applyValues } from './props/chprop.js';
import { parseTrans } from './props/common.js';
import { RESERVED, builtinLtypes, addLtypes, parseLin } from './ltypelib.js';
import { tableTx } from './tabletx.js';
import { SCRIPT_CMDS2, pick } from './cmdscript2.js';
import { circleTtr } from './cmdscript3.js';
import { newItemId, transformEntity } from './document.js';
import { freshIdentity } from './dxfident.js';
import { MAX_ARRAY_ENTITIES } from './arrays.js';
import { parseZoomInput } from './cmdline/zoom.js';
import { centerArc, rotAbout, endDir } from './cmdgeom.js';
import { plineGen } from './cmdvars.js';
import { refitText } from './text/dtext.js';

const D2R = Math.PI / 180;
const COLOR_NAMES = { RED: 1, KIRMIZI: 1, YELLOW: 2, SARI: 2, GREEN: 3, YESIL: 3, 'YEŞİL': 3, CYAN: 4, BLUE: 5, MAVI: 5, 'MAVİ': 5, MAGENTA: 6, WHITE: 7, BEYAZ: 7, BYLAYER: 256, BYBLOCK: 0 };
const JUST = { L: [0, 0], C: [1, 0], R: [2, 0], A: [3, 0], M: [4, 0], F: [5, 0], TL: [0, 3], TC: [1, 3], TR: [2, 3], ML: [0, 2], MC: [1, 2], MR: [2, 2], BL: [0, 1], BC: [1, 1], BR: [2, 1], LEFT: [0, 0], CENTER: [1, 0], RIGHT: [2, 0], ALIGN: [3, 0], MIDDLE: [4, 0], FIT: [5, 0] };
const xyz = (p) => ({ x: p[0], y: p[1], z: p[2] || 0 });
const v2 = (p) => ({ x: p[0], y: p[1], bulge: 0 });
const Z = { x: 0, y: 0, z: 1 };
const pushView = (ed) => ed.pushView?.();
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const about = (p, m) => mul(translate(p[0], p[1]), mul(m, translate(-p[0], -p[1])));

/** "1", "RED", "T"+"r,g,b", "255,0,0" → {aci, rgb?} */
export function colorOf(v) {
  const s = String(v).trim().toUpperCase().replace(/^[_.]+/, '');
  if (COLOR_NAMES[s] !== undefined) return { aci: COLOR_NAMES[s] };
  const n = Number(s);
  if (s !== '' && Number.isInteger(n) && n >= 0 && n <= 256) return { aci: n };
  const m = /^(?:RGB:)?(\d{1,3}),(\d{1,3}),(\d{1,3})$/.exec(s);
  if (m && [m[1], m[2], m[3]].every((x) => +x <= 255)) { const rgb = (+m[1] << 16) | (+m[2] << 8) | +m[3]; return { aci: nearestAci('#' + rgb.toString(16).padStart(6, '0')), rgb }; }
  throw new LispError(t('geçersiz renk: {v}', { v }));
}
async function askColor(eng) {
  const a = await eng.str(t('Renk: '));
  return /^[_.]*T(RUECOLOR)?$/i.test(a) ? colorOf(await eng.str(t('Renk: '))) : colorOf(a);
}
/** {aci, rgb?} → 0–256 | '#rrggbb' */
const colorVal = (c) => (c.rgb != null ? '#' + c.rgb.toString(16).padStart(6, '0') : c.aci);
const applyColor = (e, col) => { delete e._hex; if (col.rgb != null) { e.colorIndex = 257; e.color = col.rgb; } else { e.colorIndex = col.aci; delete e.color; } };
export function wc(name, pat) {
  const re = new RegExp('^' + pat.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*').replace(/\?/g, '.') + '$', 'is');
  return re.test(name);
}
function circum(a, b, c) {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] ** 2 + a[1] ** 2, b2 = b[0] ** 2 + b[1] ** 2, c2 = c[0] ** 2 + c[1] ** 2;
  const ux = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, uy = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return [ux, uy, Math.hypot(a[0] - ux, a[1] - uy)];
}
/** Çizgi tipi yüklü mü (ByLayer / ByBlock / Continuous her zaman) → kayıtlı ad */
function ltypeOf(doc, v) {
  const u = String(v).trim().toUpperCase();
  if (/^(BYLAYER|BYBLOCK|CONTINUOUS)$/.test(u)) return u;
  if (!doc.ltypes.has(u)) throw new LispError(t('çizgi tipi yüklü değil: {name}', { name: v }));
  return u;
}
/** mm ya da "Default" → katman kalınlığı (1/100 mm, en yakın geçerli değer; varsayılan null) */
const layerLw = (s) => { if (/^[_.]*(D|DEFAULT|VARSAYILAN)$/i.test(s)) return null; const n = Number(String(s).replace(',', '.')); if (!(n >= 0)) throw new LispError(t('sayı bekleniyordu: "{tok}"', { tok: s })); return LW_TABLE.reduce((a, b) => (Math.abs(b - n * 100) < Math.abs(a - n * 100) ? b : a)); };

async function line(eng) {
  const pts = [], ids = [], D = eng.doc;
  const r0 = await eng.ask(t('İlk nokta: ')); if (!r0.p) return;
  pts.push(r0.p);
  const put = (a, b) => ids.push(...eng.add(t('Çizgi'), [{ type: 'LINE', ...eng.props(), startPoint: xyz(a), endPoint: xyz(b) }]));
  // sonraki LINE/ARC ilk istemde Enter ile buradan sürer (src/commands/draw.js)
  const mark = () => { const p = pts.at(-1), q = pts.at(-2); if (eng.host.app && q) eng.host.app.lastSeg = { doc: D, op: D.undoStack?.at(-1), ids: ids.slice(-1), p: [p[0], p[1]], dir: ang(q, p), arc: false }; };
  for (;;) {
    if (await eng.scriptEnd()) return;
    const r = await eng.ask(t('Sonraki nokta: '), { base: pts.at(-1), kws: ['Close', 'Undo', 'Kapat', 'Geri'] });
    if (r.end) return;
    if (r.kw === 'Close' || r.kw === 'Kapat') { if (pts.length > 1) put(pts.at(-1), pts[0]); return; }
    if (r.kw) { if (ids.length) { eng.doc.deleteIds(t('Çizgi'), [ids.pop()]); pts.pop(); } continue; }
    put(pts.at(-1), r.p); pts.push(r.p); mark();
  }
}

async function pline(eng) {
  const r0 = await eng.ask(t('Başlangıç: ')); if (!r0.p) return;
  const gw = Number(eng.getVar('PLINEWID')) || 0;
  let closed = false, w = [gw, gw], arc = false, dir = null;
  const v = [{ ...v2(r0.p), w }], P = (q) => [q.x, q.y];
  const seg = (p, bulge = 0) => { const a = v.at(-1); a.bulge = bulge; a.w = w; const chord = ang(P(a), p); dir = chord + 2 * Math.atan(bulge); v.push({ ...v2(p), w: [w[1], w[1]] }); if (w[0] !== w[1]) w = [w[1], w[1]]; };
  const tangent = (p) => { const a = P(v.at(-1)); if (dist(a, p) < 1e-12) return 0; const h = (ang(a, p) - (dir ?? 0)), b = Math.tan(Math.atan2(Math.sin(h), Math.cos(h)) / 2); if (Math.abs(b) > 1e9) throw new LispError(t('yay açısı sıfır ya da tam tur olamaz')); return b; };
  for (;;) {
    if (await eng.scriptEnd()) break;
    const last = P(v.at(-1));
    const r = await eng.ask(t('Sonraki nokta: '), { base: last, kws: arc ? ['CLose', 'Line', 'Second', 'Width', 'Halfwidth', 'Undo', 'Angle', 'CEnter', 'Direction', 'Radius'] : ['Arc', 'Close', 'Kapat', 'Width', 'Halfwidth', 'Undo', 'Length'] });
    if (r.end) break;
    if (r.p) { seg(r.p, arc ? tangent(r.p) : 0); continue; }
    if (r.kw === 'Close' || r.kw === 'Kapat' || r.kw === 'CLose') { closed = true; const a = v.at(-1); a.w = w; if (arc) a.bulge = tangent(P(v[0])); break; }
    else if (r.kw === 'Width' || r.kw === 'Halfwidth') { const k = r.kw === 'Width' ? 1 : 2, a = await eng.val(t('Başlangıç genişliği: '), { base: last, def: w[0] / k }), b = await eng.val(t('Bitiş genişliği: '), { base: last, def: a }); w = [a * k, b * k]; eng.setVar('PLINEWID', w[1]); }
    else if (r.kw === 'Undo') { if (v.length > 1) { v.pop(); const a = v.at(-1); w = a.w; a.bulge = 0; dir = v.length > 1 ? endDir(P(v.at(-2)), P(a), v.at(-2).bulge) : null; } }
    else if (r.kw === 'Length') { const d = await eng.val(t('Uzunluk: '), { base: last }), a = dir ?? 0; seg([last[0] + d * Math.cos(a), last[1] + d * Math.sin(a)]); }
    else if (r.kw === 'Arc') arc = true; else if (r.kw === 'Line') arc = false;
    else if (r.kw === 'Second') { const m = await eng.point(last), e = await eng.point(m), cc = circum(last, m, e); if (!cc) { seg(e); continue; } const ccw = (m[0] - last[0]) * (e[1] - last[1]) - (m[1] - last[1]) * (e[0] - last[0]) > 0; let sw = Math.atan2(e[1] - cc[1], e[0] - cc[0]) - Math.atan2(last[1] - cc[1], last[0] - cc[0]); if (ccw) { while (sw <= 0) sw += 2 * Math.PI; } else while (sw >= 0) sw -= 2 * Math.PI; seg(e, Math.tan(sw / 4)); }
    else if (r.kw === 'Direction') { const q = await eng.point(last); dir = ang(last, q); const e = await eng.point(last); seg(e, tangent(e)); }
    else { // Angle / CEnter / Radius: ekrandaki PLINE ile aynı sıra (src/commands/polypath.js)
      const incl = async (c) => { const q = await eng.ask(t('Açı: '), { base: c, num: true, angle: 'rot' }), a = q.p ? ang(c, q.p) : (q.n || 0) * D2R; if (!a || Math.abs(a) >= 2 * Math.PI - 1e-12) throw new LispError(t('yay açısı sıfır ya da tam tur olamaz')); return a; };
      const turn = (c, a) => seg(rotAbout(last, c, a), Math.tan(a / 4));
      const chord = async (rad, a) => { const q = await eng.ask(t('Yay kirişinin yönünü belirtin'), { base: last, num: true, angle: 'dir' }), d = q.p ? ang(last, q.p) : q.end ? dir ?? 0 : q.n * D2R, L = 2 * rad * Math.sin(Math.abs(a) / 2); seg([last[0] + L * Math.cos(d), last[1] + L * Math.sin(d)], Math.tan(a / 4)); };
      const radius = async () => { const x = await eng.val(t('Yarıçap: '), { base: last }); if (!(x > 0)) throw new LispError(t('yarıçap sıfırdan büyük olmalı')); return x; };
      if (r.kw === 'Angle') {
        const a = await incl(last), q = await eng.ask(t('Bitiş noktası: '), { base: last, kws: ['CEnter', 'Radius'] });
        if (q.p) seg(q.p, Math.tan(a / 4)); else if (q.kw === 'CEnter') turn(await eng.point(last), a); else if (q.kw) await chord(await radius(), a);
      } else if (r.kw === 'CEnter') {
        const c = await eng.point(last), q = await eng.ask(t('Bitiş noktası: '), { base: c, kws: ['Angle', 'Length'] }), rad = dist(c, last);
        if (q.p) { const z = centerArc(last, c, q.p, false); if (!z) throw new LispError(t('yay açısı sıfır ya da tam tur olamaz')); seg(z.q, z.b); }
        else if (q.kw === 'Angle') turn(c, await incl(c));
        else if (q.kw) { const l = await eng.val(t('Uzunluk: ')); if (!(l > 0) || l > 2 * rad) throw new LispError(t('yarıçap kirişten kısa')); turn(c, 2 * Math.asin(l / (2 * rad))); }
      } else {
        const rad = await radius(), q = await eng.ask(t('Bitiş noktası: '), { base: last, kws: ['Angle'] });
        if (q.p) { const l = dist(last, q.p); if (!(l > 0) || l > 2 * rad + 1e-9) throw new LispError(t('yarıçap kirişten kısa')); seg(q.p, Math.tan(Math.asin(Math.min(1, l / (2 * rad))) / 2)); }
        else if (q.kw) await chord(rad, await incl(last));
      }
    }
  }
  if (v.length < 2) return;
  const w0 = v[0].w[0], same = v.slice(0, closed ? undefined : -1).every((q) => q.w[0] === w0 && q.w[1] === w0);
  eng.add('Polyline', [{ type: 'LWPOLYLINE', ...eng.props(), flag: (closed ? 1 : 0) | (plineGen(eng.ed) ? 128 : 0), constantWidth: same ? w0 : 0, vertices: v.map(({ w: q, ...x }) => (same ? x : { ...x, startWidth: q[0], endWidth: q[1] })) }]);
}

async function circle(eng) {
  const put = (c, r) => { if (!(r > 0 && Number.isFinite(r))) throw new LispError(t('yarıçap sıfırdan büyük olmalı')); eng.add(t('Daire'), [{ type: 'CIRCLE', ...eng.props(), center: xyz(c), radius: r, extrusionDirection: { ...Z } }]); eng.setVar('CIRCLERAD', r); };
  const r = await eng.ask(t('Merkez: '), { kws: ['2P', '3P', 'Ttr'] }); if (r.end) return;
  if (r.kw === 'Ttr') { const c = await circleTtr(eng, pick); if (c) put(c.center, c.radius); return; }
  if (r.kw === '2P') { const a = await eng.point(), b = await eng.point(a); put([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], dist(a, b) / 2); return; }
  if (r.kw === '3P') { const a = await eng.point(), b = await eng.point(a), c = await eng.point(b), cc = circum(a, b, c); if (!cc) throw new LispError(t('yay: noktalar doğrusal')); put([cc[0], cc[1]], cc[2]); return; } // cc[2] yarıçaptır, merkezin Z'si değil
  const q = await eng.ask(t('Yarıçap: '), { base: r.p, kws: ['Diameter', 'Çap'], num: true });
  if (q.end) { put(r.p, Number(eng.getVar('CIRCLERAD')) || 0); return; }
  put(r.p, q.kw ? (await eng.val(t('Çap: '), { base: r.p })) / 2 : q.p ? dist(r.p, q.p) : q.n);
}

async function arcCmd(eng) {
  const flat = () => { throw new LispError(t('yay açısı sıfır ya da tam tur olamaz')); };
  const put = (c, r, a, b) => { // sonsuz / sıfır yarıçaplı yay çizime girmez
    if (![c[0], c[1], r, a, b].every(Number.isFinite) || !(r > 1e-12)) throw new LispError(t('yarıçap sıfırdan büyük olmalı'));
    if (Math.abs(Math.sin((b - a) / 2)) < 1e-9) flat();
    return eng.add(t('Yay'), [{ type: 'ARC', ...eng.props(), center: { x: c[0], y: c[1], z: 0 }, radius: r, startAngle: a, endAngle: b, extrusionDirection: { ...Z } }]);
  };
  const angle = async (base, mode = 'rot') => { const q = await eng.ask(t('Açı: '), { base, num: true, angle: mode }); return q.p ? ang(base, q.p) : (q.n || 0) * D2R; };
  const fromCenter = async (c, s) => {
    const a = ang(c, s), rad = dist(c, s), r = await eng.ask(t('Bitiş noktası: '), { base: c, kws: ['Angle', 'chord Length'] });
    if (r.kw === 'Angle') { const x = await angle(c); if (x >= 0) put(c, rad, a, a + x); else put(c, rad, a + x, a); }
    else if (r.kw) { const l = await eng.val(t('Uzunluk: ')); if (Math.abs(l) > 2 * rad * (1 + 1e-9)) throw new LispError(t('yarıçap kirişten kısa')); const x = 2 * Math.asin(Math.min(1, Math.abs(l) / (2 * rad))); put(c, rad, a, a + (l < 0 ? 2 * Math.PI - x : x)); }
    else if (r.p) put(c, rad, a, ang(c, r.p));
  };
  const r = await eng.ask(t('İlk nokta: '), { kws: ['Center'] }); if (r.end) return;
  if (r.kw) { const c = await eng.point(), s = await eng.point(c); return fromCenter(c, s); }
  const s = r.p, q = await eng.ask(t('İkinci nokta: '), { base: s, kws: ['Center', 'End'] }); if (q.end) return;
  if (q.kw === 'Center') return fromCenter(await eng.point(s), s);
  if (q.kw === 'End') {
    const e = await eng.point(s), z = await eng.ask(t('Merkez: '), { base: s, kws: ['Angle', 'Radius', 'Direction'] }), m = [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], ch = dist(s, e), a = ang(s, e);
    const byAngle = (x0) => { const x = x0 % (2 * Math.PI); if (Math.abs(Math.sin(x / 2)) < 1e-9) flat(); const rad = ch / (2 * Math.sin(Math.abs(x) / 2)), h = (ch / 2) / Math.tan(x / 2), c = [m[0] - h * Math.sin(a), m[1] + h * Math.cos(a)]; if (x > 0) put(c, rad, ang(c, s), ang(c, e)); else put(c, rad, ang(c, e), ang(c, s)); };
    if (z.p) return put(z.p, dist(z.p, s), ang(z.p, s), ang(z.p, e));
    if (z.kw === 'Angle') return byAngle(await angle(s));
    if (z.kw === 'Radius') { const rad = await eng.val(t('Yarıçap: ')), h = Math.abs(rad); if (h * 2 < ch) throw new LispError(t('yarıçap kirişten kısa')); const x = 2 * Math.asin(ch / (2 * h)); return byAngle(rad < 0 ? 2 * Math.PI - x : x); }
    if (z.kw === 'Direction') { const d = await angle(s, 'dir'), h = a - d; return byAngle(2 * Math.atan2(Math.sin(h), Math.cos(h))); }
    return undefined;
  }
  const p2 = q.p, p3 = await eng.point(p2), cc = circum(s, p2, p3); if (!cc) throw new LispError(t('yay: noktalar doğrusal'));
  const ccw = (p2[0] - s[0]) * (p3[1] - s[1]) - (p2[1] - s[1]) * (p3[0] - s[0]) > 0;
  put(cc, cc[2], ang(cc, ccw ? s : p3), ang(cc, ccw ? p3 : s));
  return undefined;
}

async function polygon(eng) {
  const n = await eng.val(t('Kenar sayısı: '), { def: Number(eng.getVar('POLYSIDES')) || 4 }); if (!Number.isInteger(n)) throw new LispError(t('Tam sayı gerekli.')); if (!(n >= 3 && n <= 1024)) throw new LispError(t('kenar sayısı 3 ile 1024 arasında olmalı'));
  const put = (c, r, a0) => { if (!(r > 0 && Number.isFinite(r))) throw new LispError(t('yarıçap sıfırdan büyük olmalı')); return eng.add(t('Çokgen'), [{ type: 'LWPOLYLINE', ...eng.props(), flag: 1, constantWidth: 0, vertices: Array.from({ length: n }, (_, k) => v2([c[0] + r * Math.cos(a0 + (k * 2 * Math.PI) / n), c[1] + r * Math.sin(a0 + (k * 2 * Math.PI) / n)])) }]); };
  eng.setVar('POLYSIDES', BigInt(n));
  const q = await eng.ask(t('Merkez: '), { kws: ['Edge'] }); if (q.end) return;
  if (q.kw) { const a = await eng.point(), b = await eng.point(a), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], h = dist(a, b) / 2 / Math.tan(Math.PI / n), d = ang(a, b), c = [m[0] - h * Math.sin(d), m[1] + h * Math.cos(d)]; put(c, dist(c, a), ang(c, a)); return; }
  const outside = /^[_.]*C/i.test(await eng.trailing(t('İçe/dışa teğet [Inscribed/Circumscribed] <I>: '), /^[_.]*(I|C|INSCRIBED|CIRCUMSCRIBED)$/i) || ''), r = await eng.ask(t('Yarıçap: '), { base: q.p, num: true });
  if (r.end) return;
  const d = r.p ? dist(q.p, r.p) : r.n; if (!(d > 0)) throw new LispError(t('yarıçap sıfırdan büyük olmalı'));
  const half = Math.PI / n; // sayıyla: alt kenar yatay; noktayla: köşe (içe) ya da kenar ortası (dışa) noktada
  put(q.p, outside ? d / Math.cos(half) : d, r.p ? ang(q.p, r.p) + (outside ? half : 0) : -Math.PI / 2 - half);
}

const styleOf = (eng, name) => { const m = eng.doc.textStyles, k = m && findKey(m, name); return k ? m.get(k) : null; };
async function text(eng) {
  let ha = 0, va = 0, p = null, style = String(eng.getVar('TEXTSTYLE') || 'Standard');
  while (!p) {
    const r = await eng.ask(t('Başlangıç noktası: '), { kws: ['Justify', 'Yasla', 'Style', ...Object.keys(JUST)], exact: true });
    if (r.end) return;
    if (r.p) p = r.p;
    else if (r.kw === 'Justify' || r.kw === 'Yasla') { const j = eng.opt(await eng.str(t('Yaslama: '))); if (!JUST[j]) throw new LispError(t('TEXT: bilinmeyen yaslama "{tok}"', { tok: j })); [ha, va] = JUST[j]; }
    else if (r.kw === 'Style') { const s = await eng.str(t('Yazı stili: ')); if (!styleOf(eng, s) && !/^standard$/i.test(s)) throw new LispError(t('yazı stili yok: {name}', { name: s })); style = styleOf(eng, s)?.name || 'Standard'; eng.setVar('TEXTSTYLE', style); }
    else [ha, va] = JUST[r.kw];
  }
  let p2 = null; if (ha === 3 || ha === 5) p2 = await eng.point(p);
  const st = styleOf(eng, style), size = Number(eng.getVar('TEXTSIZE')) || eng.ed.defaultTextHeight();
  const h = st?.fixedHeight > 0 ? st.fixedHeight : ha === 3 ? size : await eng.val(t('Yükseklik: '), { base: p, def: size });
  if (!(h > 0)) throw new LispError(t('yazı yüksekliği sıfırdan büyük olmalı'));
  let rot = p2 ? ang(p, p2) : 0;
  if (!p2) { const r = await eng.ask(t('Açı: '), { base: p, num: true, angle: 'dir' }); rot = r.p ? ang(p, r.p) : (r.n || 0) * D2R; }
  let at = p, first = true;
  for (;;) {
    if (!first && await eng.scriptEnd()) return;
    const s = await eng.line(t('Metin: ')); if (s === '') return;
    eng.add(t('Yazı'), [refitText({ type: 'TEXT', ...eng.props(), text: s, startPoint: { x: at[0], y: at[1] }, endPoint: p2 ? { x: p2[0], y: p2[1] } : ha || va ? { x: at[0], y: at[1] } : { x: 0, y: 0 }, textHeight: h, rotation: rot, xScale: st?.widthFactor || 1, ...(st?.obliqueAngle ? { obliqueAngle: st.obliqueAngle } : {}), halign: ha, valign: va, styleName: style }, (x, y) => textWidth(cleanText(x), y))]); // Align / Fit: iki nokta arasını doldurur
    if (p2 || eng.name !== 'DTEXT') return; // TEXT (command …) içinde tek satırdır
    at = [at[0] + h * (5 / 3) * Math.sin(rot), at[1] - h * (5 / 3) * Math.cos(rot)]; first = false;
  }
}

async function mtext(eng) {
  const p = await eng.point(null, t('İlk köşe: ')); let h = Number(eng.getVar('TEXTSIZE')) || eng.ed.defaultTextHeight(), at = 1, rot = 0, w = null, style = String(eng.getVar('TEXTSTYLE') || 'Standard'), ls = 1;
  let ins = p;
  while (w == null) {
    const r = await eng.ask(t('Karşı köşe: '), { base: p, kws: ['Height', 'Justify', 'Line spacing', 'Rotation', 'Style', 'Width', 'Columns'] });
    if (r.end) return;
    if (r.p) { w = Math.abs(r.p[0] - p[0]); const col = (at - 1) % 3, row = Math.floor((at - 1) / 3), x = [Math.min(p[0], r.p[0]), (p[0] + r.p[0]) / 2, Math.max(p[0], r.p[0])][col], y = [Math.max(p[1], r.p[1]), (p[1] + r.p[1]) / 2, Math.min(p[1], r.p[1])][row]; ins = [x, y]; }
    else if (r.kw === 'Width') w = await eng.val(t('Genişlik: '), { base: p, def: 0 });
    else if (r.kw === 'Height') h = await eng.val(t('Yükseklik: '), { base: p, def: h });
    else if (r.kw === 'Rotation') { const q = await eng.ask(t('Açı: '), { base: p, num: true, angle: 'dir' }); rot = q.p ? ang(p, q.p) : (q.n || 0) * D2R; }
    else if (r.kw === 'Justify') { const k = ['TL', 'TC', 'TR', 'ML', 'MC', 'MR', 'BL', 'BC', 'BR'].indexOf(eng.opt(await eng.str(t('Yaslama: ')))); if (k >= 0) at = k + 1; }
    else if (r.kw === 'Style') { const s = await eng.str(t('Yazı stili: ')); style = styleOf(eng, s)?.name || style; }
    else if (r.kw === 'Line spacing') { const s = await eng.str(t('Satır aralığı: ')); const m = /^([\d.]+)x?$/i.exec(s); if (m) ls = +m[1]; else { const s2 = await eng.str(t('Satır aralığı: ')); ls = parseFloat(s2) || 1; } }
    else await eng.str('');
  }
  const lines = [];
  for (;;) { if (await eng.scriptEnd()) break; const s = await eng.line(t('Metin: ')); if (s === '') break; lines.push(s); }
  if (lines.length) eng.add(t('Yazı'), [{ type: 'MTEXT', ...eng.props(), insertionPoint: xyz(ins), textHeight: h, rectWidth: w, attachmentPoint: at, text: lines.join('\\P'), rotation: rot, styleName: style, lineSpacing: ls }]);
}

async function moveCopy(eng) {
  const copy = !eng.name.startsWith('M'), label = copy ? t('Kopyala') : t('Taşı'), sel = await eng.selection(); if (eng.noSel(sel)) return; const ids = copy ? sel : eng.unlocked(sel);
  const first = () => eng.ask(t('Baz nokta: '), { kws: copy ? ['Displacement', 'Multiple', 'mOde'] : ['Displacement'] });
  let multi = false, r = await first();
  while (r.kw === 'Multiple' || r.kw === 'mOde') { if (r.kw === 'mOde') { const m = eng.opt(await eng.str(t('Kopyalama modu seçeneğini girin'))); if (/^[SM]/.test(m)) { multi = m[0] === 'M'; eng.setVar('COPYMODE', multi ? 0 : 1); } } else multi = true; r = await first(); }
  const single = copy && !multi && Number(eng.getVar('COPYMODE')) === 1; // tek kopya; ekrandaki komutla aynı
  const go = (d) => eng.doc.transformIds(label, ids, translate(d[0], d[1]), copy);
  if (r.kw || r.end) { const d = await eng.point(null, t('Yer değiştirme: ')); go(d); return; } // Enter: varsayılan <Yer değiştirme>
  const b = r.p; let n = 0, made = false; // made: kopya yapıldıysa (geri alınsa da) Enter bitirir
  /** Dizi: öğe sayısı (kaynak dahil); ikinci nokta aralığı, Sığdır'da son öğeyi verir — tek geri alma birimi */
  const arrayed = async () => {
    const k = await eng.val(t('Dizideki öğe sayısını girin')); if (!(Number.isInteger(k) && k >= 2 && k <= 32767)) throw new LispError(t('Öğe sayısı en az 2 olmalı'));
    if (k * ids.length > MAX_ARRAY_ENTITIES) throw new LispError(t('Dizi çok büyük'));
    let q = await eng.ask(t('İkinci nokta: '), { base: b, kws: ['Fit'] }); const fit = !!q.kw; if (fit) q = await eng.ask(t('İkinci nokta: '), { base: b });
    if (!q.p) return false;
    const f = fit ? 1 / (k - 1) : 1, D = eng.doc, ch = [];
    for (let i = 1; i < k; i++) for (const id of ids) { const e = structuredClone(D.items.get(id).e); transformEntity(e, translate((q.p[0] - b[0]) * f * i, (q.p[1] - b[1]) * f * i)); freshIdentity(D, e); ch.push({ id: newItemId(), before: null, after: e }); }
    if (ch.length) D.commit(label, ch);
    return true;
  };
  const goesOn = () => { // (command "COPY" ss "" p1 p2) tek kopyadır; ardından nokta, Enter ya da başka komut olamayacak bir seçenek geldiyse sürer
    const at = (i) => { const x = eng.q[i]; return x === '' || Array.isArray(x) || (typeof x === 'string' && /^[@\d.-][^ ]*[,<]/.test(x)); }, nx = eng.q[0], w = typeof nx === 'string' ? eng.opt(nx) : '';
    return at(0) || w === 'EXIT' || (w === 'U' && at(1)) || (/^A(RRAY)?$/.test(w) && /^\d+$/.test(String(eng.q[1] ?? '')));
  };
  for (;;) {
    const q = await eng.ask(t('İkinci nokta: '), { base: b, kws: copy ? ['Array', 'Exit', 'Undo'] : [] });
    if (q.end) { if (!made) go(b); return; } // ilk isteme Enter: baz nokta yer değiştirme sayılır (AutoCAD)
    if (q.kw === 'Exit') return;
    if (q.kw === 'Array') { if (!(await arrayed())) return; } // aşağıdaki bitiş kuralı ortak
    else if (q.kw) { if (n && ids.length) { eng.doc.undo(); n--; } continue; }
    else go([q.p[0] - b[0], q.p[1] - b[1]]);
    n++; made = true;
    if (!copy || single) return;
    if (!multi && !goesOn()) return;
  }
}

async function rotateScale(eng) {
  const rot = eng.name.startsWith('R'), ids = await eng.selection(); if (eng.noSel(ids)) return;
  const b = await eng.point(null, t('Baz nokta: ')); let copy = false;
  for (;;) {
    const r = await eng.ask(rot ? t('Açı: ') : t('Ölçek: '), { base: b, num: true, angle: rot ? 'rot' : null, kws: ['Copy', 'Reference'] });
    if (r.end) return;
    if (r.kw === 'Copy') { copy = true; continue; }
    let v = r.p ? (rot ? ang(b, r.p) : dist(b, r.p)) : rot ? (r.n || 0) * D2R : r.n;
    if (r.kw === 'Reference') {
      const ref = async (msg, one) => { const q = await eng.ask(msg, { base: b, num: true, angle: rot ? 'dir' : null, kws: ['Points'] }); if (q.n != null) return rot ? q.n * D2R : q.n; if (q.end) return rot ? 0 : 1; const a = q.p || await eng.point(b); if (one && !q.kw) return rot ? ang(b, a) : dist(b, a); const c = await eng.point(a); return rot ? ang(a, c) : dist(a, c); };
      const o = await ref(t('Referans: ')), n = await ref(t('Yeni değer: '), true); v = rot ? n - o : n / o;
    }
    if (!rot && !(v > 0 && Number.isFinite(v))) throw new LispError(t('ölçek sıfırdan büyük olmalı'));
    eng.doc.transformIds(rot ? t('Döndür') : t('Ölçekle'), copy ? ids : eng.unlocked(ids), about(b, rot ? rotate(v) : scale(v, v)), copy);
    return;
  }
}

async function mirror(eng) {
  const ids = await eng.selection(); if (eng.noSel(ids)) return;
  const p1 = await eng.point(), p2 = await eng.point(p1); if (dist(p1, p2) < 1e-12) throw new LispError(t('Noktalar çakışık'));
  const a = ang(p1, p2), c = Math.cos(2 * a), s = Math.sin(2 * a);
  const r = await eng.trailing(t('Kaynak nesneler silinsin mi [Evet(Y)/Hayır(N)] <N>: '), /^[_.]*(Y|YES|E|EVET|N|NO|H|HAYIR)$/i);
  const del = /^[_.]*[YE]/i.test(r || '');
  eng.doc.transformIds(t('Aynala'), del ? eng.unlocked(ids) : ids, about(p1, [c, s, s, -c, 0, 0]), !del);
}

async function chprop(eng) {
  const ids = eng.unlocked(await eng.selection());
  if (eng.name === 'CHANGE' || eng.name === 'CH') { const r = await eng.ask(t('Özellik: '), { kws: ['Properties'] }); if (r.end) return; if (r.p) throw new LispError(t('CHANGE: yalnız Özellikler (P) seçeneği betikte desteklenir')); }
  const D = eng.doc, vals = {}; // bütün özellikler tek geri alma adımı (src/props/chprop.js)
  const need = (v, s) => { if (v == null) throw new LispError(t('CHPROP: geçersiz değer "{v}"', { v: s })); return v; };
  for (;;) {
    if (await eng.scriptEnd()) break;
    const raw = await eng.str(t('Özellik: '), { def: '' }), k = eng.opt(raw); if (k === '') break;
    if (k === 'LA' || k === 'LAYER') { const v = await eng.str(t('Katman: ')), key = findKey(D.layers, v); if (!key) newLayer(D, eng.host, v); vals.layer = key || v; }
    else if (k === 'C' || k === 'COLOR') vals.color = colorVal(await askColor(eng));
    else if (k === 'LT' || k === 'LTYPE') vals.ltype = ltypeOf(D, await eng.str(t('Çizgi tipi: ')));
    else if (k === 'S' || k === 'LTSCALE') { const v = await eng.val(t('Ölçek: ')); vals.ltscale = need(v > 0 ? v : null, v); }
    else if (k === 'LW' || k === 'LWEIGHT') { const s = eng.opt(await eng.str(t('Çizgi kalınlığı: '))); const v = s === 'BYLAYER' ? 29 : s === 'BYBLOCK' ? 30 : s === 'DEFAULT' ? 31 : LW_TABLE.indexOf(layerLw(s)); if (v < 0) throw new LispError(t('geçersiz çizgi kalınlığı: {v}', { v: s })); vals.lweight = v; }
    else if (k === 'T' || k === 'THICKNESS') vals.thickness = await eng.val(t('Kalınlık: '));
    else if (k === 'TR' || k === 'TRANSPARENCY') { const v = await eng.str(t('Saydamlık: ')); vals.transp = need(parseTrans(v), v); }
    else throw new LispError(t('CHPROP: bilinmeyen özellik "{tok}"', { tok: raw }));
  }
  if (Object.keys(vals).length) applyValues(D, ids, vals);
}

/** Kısaltma → tam ad; arada kalan yazımlar da geçerlidir (CO, COL → COLOR) */
const LAYER_OPTS = [['M', 'MAKE'], ['S', 'SET'], ['N', 'NEW'], ['C', 'COLOR'], ['L', 'LTYPE'], ['LW', 'LWEIGHT'], ['LO', 'LOCK'], ['P', 'PLOT'], ['TR', 'TRANSPARENCY'], ['T', 'THAW'], ['D', 'DESCRIPTION'], ['ON', 'ON'], ['OF', 'OFF'], ['F', 'FREEZE'], ['U', 'UNLOCK']];
async function layer(eng) {
  const D = eng.doc, ed = eng.ed, refresh = () => { eng.host.app?.onLayers?.(); eng.host.app?.renderer?.request?.(); };
  const names = async () => { const s = (await eng.str(t('Katman adları <geçerli>: '), { def: '' })).trim(); return s === '' ? [ed.currentLayer] : s.split(',').map((x) => x.trim()).filter(Boolean); };
  const set = async (label, props) => {
    const pat = await names(), hit = (L) => pat.some((p) => wc(L.name, p));
    if (props.frozen && hit({ name: ed.currentLayer })) { if (pat.some((p) => !/[*?]/.test(p))) eng.say(t('Geçerli katman dondurulamaz.')); }
    // geçerli katman kapatılırken onay istenir (varsayılan Hayır); yalnız başka katmanlar sorulmadan kapanır
    const keep = props.off && hit({ name: ed.currentLayer }) && !/^[_.]*[YE]/i.test(await eng.str(t('Geçerli katman "{name}" de kapatılsın mı? [Yes/No] <N>: ', { name: ed.currentLayer }), { def: 'N' }));
    commitLayerEdits({ doc: D, ed, refresh }, label, layerEdits(D, (L) => (hit(L) && !((props.frozen || keep) && L.name === ed.currentLayer) ? props : null)));
  };
  /** Renk, tip, kalınlık, çizdirme: katman kaydında tek geri alma adımı */
  const patch = async (label, fn) => {
    const pat = await names(), ls = [...D.layers.values()].filter((L) => pat.some((p) => wc(L.name, p))), before = ls.map((L) => ({ ...L }));
    for (const L of ls) fn(L);
    const after = ls.map((L) => ({ ...L })), put = (l) => { ls.forEach((L, k) => { for (const q of Object.keys(L)) if (!(q in l[k])) delete L[q]; Object.assign(L, l[k]); }); refresh(); };
    if (JSON.stringify(before) !== JSON.stringify(after)) D.commit(label, [], { undo: () => put(before), redo: () => put(after) });
  };
  const make = (v) => { v = v.trim(); if (!v || /[<>/\\":;?*|,=`]/.test(v)) throw new LispError(t('geçersiz katman adı: {name}', { name: v })); const k = findKey(D.layers, v); if (!k) newLayer(D, eng.host, v); return k || v; };
  for (;;) {
    if (await eng.scriptEnd()) break;
    const raw = await eng.str(t('LAYER seçeneği [Make/Set/New/ON/OFF/Color/Ltype/LWeight/Plot/Freeze/Thaw/LOck/Unlock]: '), { def: '' }), k0 = eng.opt(raw), k = k0 && (LAYER_OPTS.find(([ab, full]) => full.startsWith(k0) && k0.startsWith(ab))?.[1] || k0);
    if (k === '') break;
    if (k === 'M' || k === 'MAKE') { const n = make(await eng.str(t('Katman: '), { def: ed.currentLayer })); if (D.layers.get(n)?.frozen) throw new LispError(t('Donuk katman geçerli yapılamaz: {name}', { name: n })); if (D.layers.has(n)) ed.currentLayer = n; } // yaratma geri çevrildiyse (reaktör) geçerli katman değişmez
    else if (k === 'S' || k === 'SET') { const v = await eng.str(t('Katman: '), { def: ed.currentLayer }), key = findKey(D.layers, v); if (!key) throw new LispError(t('katman yok: {name}', { name: v })); if (D.layers.get(key).frozen) throw new LispError(t('Donuk katman geçerli yapılamaz: {name}', { name: key })); if (key.includes('|')) throw new LispError(t('Dış referans katmanı geçerli yapılamaz: {name}', { name: key })); ed.currentLayer = key; }
    else if (k === 'N' || k === 'NEW') for (const v of await names()) make(v);
    else if (k === 'C' || k === 'COLOR') { const col = await askColor(eng); if (!(col.aci >= 1 && col.aci <= 255)) throw new LispError(t('geçersiz renk: {v}', { v: col.aci })); await patch(t('Katman rengi'), (L) => setLayerColor(L, col.rgb != null ? '#' + col.rgb.toString(16).padStart(6, '0') : ACI[col.aci], col.rgb != null ? undefined : col.aci)); }
    else if (k === 'L' || k === 'LT' || k === 'LTYPE') { const lt = ltypeOf(D, await eng.str(t('Çizgi tipi: '), { def: 'Continuous' })); await patch(t('Çizgi tipi'), (L) => { L.lt = lt; }); }
    else if (k === 'LW' || k === 'LWEIGHT') { const w = layerLw(await eng.str(t('Çizgi kalınlığı: '), { def: 'D' })); await patch(t('Çizgi kalınlığı'), (L) => { L.lw = w; }); }
    else if (k === 'P' || k === 'PLOT') { const off = /^[_.]*N/i.test(await eng.str(t('Çizdir [Plot/No plot]: '), { def: 'P' })); await patch(t('Katman çizdirme'), (L) => { if (off) L.plot = false; else delete L.plot; }); }
    else if (k === 'TR' || k === 'TRANSPARENCY') { const v = await eng.val(t('Saydamlık: '), { def: 0 }); if (!(v >= 0 && v <= 90)) throw new LispError(t('Değer 0 ile 90 arasında olmalı.')); await patch(t('Saydamlık'), (L) => { if (v > 0) L.transparency = v; else delete L.transparency; }); }
    else if (k === 'D' || k === 'DESCRIPTION') { const v = await eng.str(t('Açıklama: '), { def: '' }); await patch(t('Açıklama'), (L) => { if (v) L.desc = v; else delete L.desc; }); }
    else if (k === '?') await names();
    else if (k === 'ON') await set(t('Katman aç'), { off: false });
    else if (k === 'OFF') await set(t('Katman kapat'), { off: true });
    else if (k === 'F' || k === 'FREEZE') await set(t('Katman dondur'), { frozen: true });
    else if (k === 'T' || k === 'THAW') await set(t('Katman çöz'), { frozen: false });
    else if (k === 'LO' || k === 'LOCK') await set(t('Katman kilitle'), { locked: true });
    else if (k === 'U' || k === 'UNLOCK') await set(t('Katman kilidini aç'), { locked: false });
    else throw new LispError(t('LAYER: bilinmeyen seçenek "{tok}"', { tok: raw }));
  }
  refresh();
}

async function insert(eng) {
  const D = eng.doc; let raw = await eng.str(t('Blok adı: ')), explode = false;
  if (raw.startsWith('*')) { explode = true; raw = raw.slice(1); }
  if (raw.includes('=')) throw new LispError(t('INSERT: "ad=dosya" biçimi desteklenmiyor'));
  const base = raw.replace(/^.*[\\/]/, '').replace(/\.dwg$/i, '');
  let name = findKey(D.blocks, raw) ?? findKey(D.blocks, base);
  if (!name) { const s = SYMBOLS.find((x) => x.name === raw.toUpperCase()); if (!s) throw new LispError(t('blok bulunamadı: {name}', { name: raw })); ensureSymbolBlock(D, s.name); name = s.name; }
  let sx = null, sy = null, rot = null, p = null;
  while (!p) {
    const r = await eng.ask(t('Ekleme noktası: '), { kws: ['Scale', 'X', 'Y', 'Z', 'Rotate', 'Basepoint'] });
    if (r.end) return;
    if (r.p) p = r.p; else if (r.kw === 'Scale') sx = sy = await eng.val(t('Ölçek: '), { def: 1 }); else if (r.kw === 'X') sx = await eng.val(t('X ölçeği: '), { def: 1 }); else if (r.kw === 'Y') sy = await eng.val(t('Y ölçeği: '), { def: 1 }); else if (r.kw === 'Rotate') rot = (await eng.val(t('Açı: '), { def: 0, angle: 'dir' })) * D2R; else if (r.kw === 'Z') await eng.val('', { def: 1 }); else throw new LispError(t('INSERT: bilinmeyen seçenek "{tok}"', { tok: r.kw }));
  }
  if (explode) { if (sx == null) sx = sy = await eng.val(t('Ölçek: '), { base: p, def: 1 }); }
  else {
    if (sx == null) { const r = await eng.ask(t('X ölçeği <1>: '), { base: p, num: true, kws: ['Corner', 'XYZ'] }); if (r.kw === 'XYZ') { sx = await eng.val(t('X ölçeği: '), { def: 1 }); sy = await eng.val(t('Y ölçeği: '), { def: sx }); await eng.val(t('Z ölçeği: '), { def: sx }); } else if (r.kw) { const q = await eng.point(p); sx = q[0] - p[0]; sy = q[1] - p[1]; } else if (r.p) { sx = r.p[0] - p[0]; sy = r.p[1] - p[1]; } else sx = r.end ? 1 : r.n; }
    if (sy == null) sy = await eng.val(t('Y ölçeği <X>: '), { base: p, def: sx });
  }
  if (rot == null) { const r = await eng.ask(t('Açı <0>: '), { base: p, num: true, angle: 'dir' }); rot = r.p ? ang(p, r.p) : (r.n || 0) * D2R; }
  if (!sx || !sy) throw new LispError(t('Ölçek sıfır olamaz'));
  // ATTREQ 1: sabit/ön ayarlı olmayan her öznitelik için istem (sıra bloktaki tanım sırası)
  const defs = explode ? [] : attdefList(D.blocks.get(name)).filter((d) => !d.modes?.constant), values = {};
  if (Number(eng.getVar('ATTREQ') ?? 1)) for (const d of defs) { if (d.modes?.preset) continue; if (await eng.scriptEnd()) break; const v = await eng.line(`${d.prompt || d.tag} <${d.def ?? d.value ?? ''}>: `); if (v != null && v !== '') values[d.tag] = v; }
  const r = planInsert(D, name, { pt: p, sx, sy, rotation: rot, explode, values, unitScale: false, props: eng.props() });
  if (r.error) throw new LispError(r.error);
  for (const e of r.entities) if (e.insertionPoint && e.type === 'INSERT' && p[2]) e.insertionPoint.z = p[2];
  eng.add(t('Blok ekle'), r.entities); eng.setVar('INSNAME', name);
}

async function block(eng) {
  const D = eng.doc, raw = await eng.str(t('Blok adı: ')), had = findKey(D.blocks, raw), name = had || raw;
  if (had) { const a = await eng.trailing(t('"{name}" bloğu var; yeniden tanımlansın mı [Evet(Y)/Hayır(N)] <N>: ', { name }), /^[_.]*(Y|YES|E|EVET|N|NO|H|HAYIR)$/i); if (!/^[_.]*[YE]/i.test(a || '')) { eng.say(t('Blok yeniden tanımlanmadı.')); if (a == null) { /* istem yanıtsız */ } return; } }
  const err = blockNameError(D, name, { redefine: true }); if (err) throw new LispError(err);
  const p = await eng.point(null, t('Baz nokta: ')), ids = await eng.selection(); if (!ids.length) throw new LispError(t('seçim boş'));
  const plan = planBlock(D, { name, base: p, ids, objects: 'delete', redefine: true, units: D.units });
  if (plan.error) throw new LispError(plan.error);
  eng.commitBlockPlan(plan, t('Blok oluştur: {name}', { name }));
}

async function style(eng) {
  const D = eng.doc, name = await eng.str(t('Yazı stili: '), { def: String(eng.getVar('TEXTSTYLE') || 'Standard') }), old = styleOf(eng, name), k = name.toUpperCase();
  const font = await eng.str(t('Yazı tipi dosyası: '), { def: old?.font || DEFAULT_STYLE_FONT }), h = await eng.val(t('Yükseklik: '), { def: old?.fixedHeight || 0 }), w = await eng.val(t('Genişlik çarpanı: '), { def: old?.widthFactor || 1 }), ob = await eng.val(t('Eğiklik açısı: '), { def: (old?.obliqueAngle || 0) / D2R, angle: 'size' });
  const yes = /^[_.]*(Y|YES|E|EVET|N|NO|H|HAYIR)$/i, back = await eng.trailing(t('Ters [Y/N] <N>: '), yes), upd = await eng.trailing(t('Baş aşağı [Y/N] <N>: '), yes), isY = (s) => /^[_.]*[YE]/i.test(s || '');
  let vert = false; if (/\.shx(,|$)|^[^.]+$/i.test(font)) vert = isY(await eng.trailing(t('Dikey [Y/N] <N>: '), yes));
  const [f, big = ''] = font.split(',').map((s) => s.trim());
  const st = { ...(old || {}), name: old?.name || name, font: /\.\w+$/.test(f) ? f : `${f}.shx`, bigFont: big, fixedHeight: Math.max(0, h), widthFactor: w || 1, obliqueAngle: ob * D2R, lastHeight: old?.lastHeight || h || 2.5, generation: (isY(back) ? 2 : 0) | (isY(upd) ? 4 : 0), shape: false, vertical: vert };
  const put = (v) => { if (v) D.textStyles.set(k, v); else D.textStyles.delete(k); D.rebuildAll?.(); };
  put(st); D.commit(t('Yazı stili'), [], { undo: () => put(old), redo: () => put(st) }); eng.setVar('TEXTSTYLE', st.name);
}

/** LINETYPE: Load (yerleşik kitaplık; .lin dosyası diskten okunamaz, adı yalnız okunur), Create, Set */
async function linetype(eng) {
  const D = eng.doc, load = (defs) => tableTx({ doc: D }, t('Çizgi tipi yükle'), () => addLtypes(D, defs));
  for (;;) {
    if (await eng.scriptEnd()) return;
    const raw = await eng.str(t('LINETYPE seçeneği [Create/Load/Set/?]: '), { def: '' }), k = eng.opt(raw); if (k === '') return;
    if (k === 'S' || k === 'SET') { // etkileşimli komut gibi: yüklü değilse kitaplıktan
      const v = await eng.str(t('Çizgi tipi: ')), u = v.trim().toUpperCase();
      if (!RESERVED.has(u) && !D.ltypes.has(u)) { const lib = builtinLtypes().filter((d) => d.name.toUpperCase() === u); if (lib.length) load(lib); }
      ltypeOf(D, v); eng.setVar('CELTYPE', v);
    } else if (k === 'L' || k === 'LOAD') {
      const pats = (await eng.str(t('Çizgi tipi: '))).split(','), file = await eng.str(t('Dosya: '), { def: 'acadiso.lin' }), lib = builtinLtypes();
      for (const p of pats) if (![...D.ltypes.keys(), ...lib.map((d) => d.name)].some((n) => wc(n, p.trim()))) throw new LispError(t('çizgi tipi bulunamadı: {name} ({file})', { name: p, file }));
      const defs = lib.filter((d) => pats.some((p) => wc(d.name, p.trim())) && !D.ltypes.has(d.name.toUpperCase()));
      if (defs.length) load(defs);
      if (/^[_.]*(Y|YES|N|NO)$/i.test(String(eng.q[0] ?? ''))) eng.q.shift(); // "yeniden yüklensin mi" yanıtı
    } else if (k === 'C' || k === 'CREATE') {
      const name = await eng.str(t('Çizgi tipi: '));
      if (/\.lin$/i.test(String(eng.q[0] ?? ''))) eng.q.shift();
      const desc = await eng.str(t('Açıklama: '), { def: '' });
      let pat = await eng.str(t('Desen: '));
      if (/^a$/i.test(pat)) pat = await eng.str(t('Desen: '));
      const p = parseLin(`*${name},${desc}\n${/^a\s*,/i.test(pat) ? '' : 'A,'}${pat}`);
      if (!p.defs.length) throw new LispError(p.errors[0]?.message || t('Desen uzunluğu sıfır olamaz.'));
      load(p.defs);
    } else if (k === '?') await eng.str(t('Dosya: '), { def: '' });
    else throw new LispError(t('LINETYPE: bilinmeyen seçenek "{tok}"', { tok: raw }));
  }
}

async function zoom(eng) {
  if (eng.host.app?.mspace && await eng.drive('ZOOM')) return undefined; // MSPACE: görünüm pencerenin ortasına göredir (src/layout/region.js)
  const r = await eng.ask(t('ZOOM seçeneği [All/Center/Extents/Previous/Scale/Window/Object]: '), { kws: ['All', 'Center', 'Dynamic', 'Extents', 'Left', 'Previous', 'Scale', 'Window', 'Object', 'Right', 'Vmax'], num: true, scale: true });
  const R = eng.host.app?.renderer, ed = eng.ed, win = (a, b, keep) => { if (!keep) pushView(ed); R?.zoomBox?.([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])], 0); };
  const size = () => { const v = R?.viewRect?.() || [0, 0, 1, 1]; return { c: [(v[0] + v[2]) / 2, (v[1] + v[3]) / 2], w: Math.abs(v[2] - v[0]), h: Math.abs(v[3] - v[1]) }; };
  const center = (c, h, keep) => { const s = size(), w = (s.w / (s.h || 1)) * h; win([c[0] - w / 2, c[1] - h / 2], [c[0] + w / 2, c[1] + h / 2], keep); };
  const parse = (s) => { const o = parseZoomInput(s); if (!o?.scale) throw new LispError(t('ZOOM: geçersiz ölçek "{tok}"', { tok: s })); return o; };
  const factor = (s) => { const o = parse(s); if (!o.rel) { pushView(ed); R?.zoomExtents?.(); } const z = size(); center(z.c, z.h / o.scale, !o.rel); }; // X'siz sayı tam görünüme göredir (ekrandaki ZOOM gibi)
  if (r.end) return;
  if (r.p) return win(r.p, await eng.point(r.p));
  if (r.scale) return factor(r.scale);
  switch (r.kw) {
    case 'Window': { const a = await eng.point(); return win(a, await eng.point(a)); }
    case 'Previous': { const v = ed.viewStack?.pop(); if (v && R) { Object.assign(R.view, v); R.request?.(); } return undefined; }
    case 'Center': { const c = await eng.point(), s = await eng.str(t('Büyütme ya da yükseklik: '), { def: '' }), z = size(); if (s === '') return center(c, z.h); const o = parse(s); return center(c, o.rel ? z.h / o.scale : o.scale); }
    case 'Dynamic': { const q = await eng.ask(t('Görünüm kutusunun merkezini belirtin')); return q.p ? center(q.p, size().h) : undefined; }
    case 'Scale': return factor(await eng.str(t('Ölçek: ')));
    case 'Object': { const ids = await eng.selection(), b = [Infinity, Infinity, -Infinity, -Infinity]; for (const id of ids) { const q = eng.doc.items.get(id)?.bbox; if (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[2]); b[3] = Math.max(b[3], q[3]); } } if (b[0] < Infinity) { pushView(ed); R?.zoomBox?.(b); } return undefined; }
    default: pushView(ed); R?.zoomExtents?.(); return undefined;
  }
}

async function setvar(eng) {
  const n = (await eng.str(t('Değişken adı: '))).toUpperCase(); if (n === '?') { await eng.str('', { def: '' }); return; }
  if (!SYSVARS.has(n) && !LISP_VARS[n]) throw new LispError(t('Bilinmeyen sistem değişkeni: {name}', { name: n }));
  await setNamed(eng, n);
}
/** Değişken adı komut gibi yazıldı: sıradaki belirteç yeni değerdir ("" → değişmez) */
export async function setNamed(eng, n) {
  const tk = await eng.raw(t('{name} için yeni değer: ', { name: n })); if (eng.isEnd(tk)) return;
  const x = typeof tk === 'bigint' ? Number(tk) : tk, d = LISP_VARS[n];
  if (SYSVARS.has(n)) { try { SYSVARS.set(n, x, { ctx: eng.varCtx(), source: 'script' }); } catch (err) { throw new LispError(err.message); } return; }
  if (d.readOnly) throw new LispError(t('{name} salt okunurdur', { name: n }));
  if (typeof d.init === 'string') { eng.setVar(n, String(x)); return; }
  const v = Number(x); if (!Number.isFinite(v)) throw new LispError(t('sayı bekleniyordu: "{tok}"', { tok: String(tk) }));
  eng.setVar(n, typeof d.init === 'bigint' ? BigInt(Math.trunc(v)) : v);
}

export const SCRIPT_CMDS = {
  ...SCRIPT_CMDS2,
  LINE: line, L: line, PLINE: pline, PL: pline, CIRCLE: circle, C: circle, ARC: arcCmd, A: arcCmd, POLYGON: polygon, POL: polygon,
  TEXT: text, DTEXT: text, DT: text, MTEXT: mtext, MT: mtext, T: mtext,
  MOVE: moveCopy, M: moveCopy, COPY: moveCopy, CO: moveCopy, CP: moveCopy, ROTATE: rotateScale, RO: rotateScale, SCALE: rotateScale, SC: rotateScale, MIRROR: mirror, MI: mirror,
  CHPROP: chprop, CHANGE: chprop, CH: chprop, LAYER: layer, LA: layer, INSERT: insert, I: insert, DDINSERT: insert, BLOCK: block, B: block, STYLE: style, ST: style, LINETYPE: linetype, LT: linetype, LTYPE: linetype, ZOOM: zoom, Z: zoom, SETVAR: setvar,
  SELECT: async (eng) => { await eng.selection(); },
  COLOR: async (eng) => { eng.ed.currentColor = colorVal(await askColor(eng)); }, COLOUR: async (eng) => { eng.ed.currentColor = colorVal(await askColor(eng)); },
  DELAY: async (eng) => { await eng.delay(await eng.val(t('Bekleme süresi (ms): '), { def: 0 })); },
  RSCRIPT: async (eng) => { await eng.restartScript(); }, RESUME: async (eng) => { await eng.resumeScript(); },
};
