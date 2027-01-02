// Ü1.10 — PLINE istem motoru (doğru ve yay parçaları). PLINE, AREA (köşe noktaları) ve DIST (Çoklu nokta) ortak kullanır.
// AutoCAD istemleri:
//   Specify next point or [Arc/Close/Halfwidth/Length/Undo/Width]:
//   Specify endpoint of arc (hold Ctrl to switch direction) or [Angle/CEnter/CLose/Direction/Halfwidth/Line/Radius/Second pt/Undo/Width]:
import { t } from '../i18n.js';
import { prompt } from '../prompt.js';
import { KW } from './kw.js';
import { ang, dist, norm, polar, tangentBulge, flipBulge, bulge3, centerArc, endDir, rotAbout } from '../cmdgeom.js';
import { distOpts, angOpts, msg, nonNeg } from './util.js';

/**
 * @param {object} ed Editor
 * @param {object} c {title(), widths, dir0, w0, onFirst() (tüm noktalar geri alındı), onEnter(), onClose()?, onTotal()?, totalFrom (Toplam seçeneğinin göründüğü en az nokta sayısı), onWidth(w)}
 */
export function polyPath(ed, tl, c) {
  const S = { v: [], z: [], w0: c.w0 || 0, w1: c.w0 || 0, arc: false, fn: null, base: null }, last0 = ed.lastPoint || [0, 0];
  const P = (i) => { const q = S.v.at(i); return [q.x, q.y]; };
  const cur = () => P(-1);
  const lastDir = () => (S.v.length > 1 ? endDir(P(-2), P(-1), S.v.at(-2).bulge) : c.dir0 ?? 0);
  const title = () => c.title();
  /** Geçerli noktayla çakışan nokta yön vermez: ileti, istem sürer */
  const apart = (p) => { const ok = dist(cur(), p) > 0; if (!ok) msg(ed, t('Noktalar çakışık'), true); return ok; };

  function start(p) { S.v = [{ x: p[0], y: p[1], bulge: 0 }]; S.z = [p[2] || 0]; ask(); }
  /** z: gösterilen noktanın kotu; hesapla bulunan noktada bilinmez (null) */
  function add(q, b = 0, z = null) {
    const a = S.v.at(-1);
    if (b && dist(cur(), q) < 1e-12) { msg(ed, t('Noktalar çakışık'), true); return ask(); }
    a.bulge = b;
    if (S.w0 || S.w1) { a.startWidth = S.w0; a.endWidth = S.w1; }
    S.w0 = S.w1; // AutoCAD: sonraki parçalar bitiş genişliğiyle sürer
    S.v.push({ x: q[0], y: q[1], bulge: 0 }); S.z.push(z);
    ask();
  }
  function undo() {
    S.v.pop(); S.z.pop();
    const a = S.v.at(-1);
    ed.lastPoint = a ? [a.x, a.y] : last0; // "@" kalan uçtan ölçülür
    if (!a) { c.onFirst(); return; }
    a.bulge = 0;
    if (c.widths) { S.w0 = a.startWidth || 0; S.w1 = a.endWidth || 0; }
    delete a.startWidth; delete a.endWidth;
    ask();
  }
  function ask() { S.base = null; if (S.arc) askArc(); else askLine(); }
  /** fn: imleç/nokta → {q, b}; önizleme ve kabul aynı işlevi kullanır */
  function pointPrompt(text, fn, opts = {}) {
    S.fn = fn;
    prompt(ed, tl, text, { title: title(), ...opts, onPoint: (p, ev) => { const r = fn(p, ev); if (!r) { msg(ed, t('Bu noktayla yay çizilemez'), true); return; } add(r.q, r.b, r.q === p ? p[2] || 0 : null); } });
  }
  const flip = (r, ev) => (r && ev?.ctrlKey ? { q: r.q, b: flipBulge(r.b) } : r);

  function askLine() {
    const n = S.v.length;
    pointPrompt(t('Sonraki noktayı belirtin'), (p) => ({ q: p, b: 0 }), {
      keywords: [KW.arc, n > (c.widths ? 1 : 2) && c.onClose ? KW.close : null, c.widths ? KW.halfwidth : null, KW.length, KW.undo, c.widths ? KW.plWidth : null, c.onTotal && n >= c.totalFrom ? KW.total : null],
      ...(c.onTotal && n >= c.totalFrom ? { default: 'total' } : {}),
      onEnter: c.onEnter, onKeyword: common,
    });
  }
  function askArc() {
    pointPrompt(t('Yayın bitiş noktasını belirtin (yönü değiştirmek için Ctrl basılı tutun)'), (p, ev) => flip({ q: p, b: tangentBulge(cur(), lastDir(), p) }, ev), {
      keywords: [KW.angle, KW.aCenter, S.v.length > 1 && c.onClose ? KW.aClose : null, KW.aDirection, c.widths ? KW.halfwidth : null, KW.line, KW.radiusR, KW.second, KW.undo, c.widths ? KW.plWidth : null],
      onEnter: c.onEnter, onKeyword: common,
    });
  }
  const sub = (text, opts) => { S.fn = null; prompt(ed, tl, text, { title: title(), ...opts }); };

  function common(id) {
    switch (id) {
      case 'arc': S.arc = true; ask(); return;
      case 'line': S.arc = false; ask(); return;
      case 'undo': undo(); return;
      case 'total': c.onTotal(); return;
      case 'close':
        if (S.arc) S.v.at(-1).bulge = tangentBulge(cur(), lastDir(), P(0));
        if (S.w0 || S.w1) Object.assign(S.v.at(-1), { startWidth: S.w0, endWidth: S.w1 });
        c.onClose(); return;
      case 'length':
        sub(t('Çizginin uzunluğunu belirtin'), { inputKind: 'distance', points: true, onValue: (d) => { add(polar(cur(), lastDir(), d)); return true; }, onPoint: (p) => add(polar(cur(), lastDir(), dist(cur(), p))) });
        return;
      case 'width': case 'halfwidth': askWidth(id === 'halfwidth' ? 2 : 1); return;
      case 'angle': askAngle(); return;
      case 'center': askCenter(null); return;
      case 'direction': {
        const go = (d) => pointPrompt(t('Yayın bitiş noktasını belirtin'), (p, ev) => flip({ q: p, b: tangentBulge(cur(), d, p) }, ev));
        sub(t('Yayın başlangıç noktasındaki teğet yönünü belirtin'), { inputKind: 'angle', points: true, onValue: (d) => { go((d * Math.PI) / 180 + (ed.ucs?.a || 0)); return true; }, onPoint: (p) => { if (apart(p)) go(ang(cur(), p)); } });
        return;
      }
      case 'radius': sub(t('Yayın yarıçapını belirtin'), distOpts(ed, tl, { title: title(), positive: true, onValue: (r) => { askRadiusEnd(r); return true; } })); return;
      case 'second':
        sub(t('Yay üzerindeki ikinci noktayı belirtin'), { onPoint: (m) => pointPrompt(t('Yayın bitiş noktasını belirtin'), (p) => { const b = bulge3(cur(), m, p); return { q: p, b: b ?? 0 }; }) });
        return;
      default:
    }
  }
  function askWidth(k) {
    const half = k === 2;
    const set = (key, text, def, next) => sub(text, distOpts(ed, tl, { title: title(), default: def, onValue: nonNeg(ed, (v) => { S[key] = v * k; next(v); }) }));
    set('w0', half ? t('Başlangıç yarım genişliğini belirtin') : t('Başlangıç genişliğini belirtin'), S.w0 / k, (v) =>
      set('w1', half ? t('Bitiş yarım genişliğini belirtin') : t('Bitiş genişliğini belirtin'), v, () => { c.onWidth?.(S.w1); ask(); }));
  }
  /** Kiriş yönü istemi: yarıçap ve açı belli, bitiş noktası yönle bulunur */
  function askChordDir(r, a) {
    sub(t('Yay kirişinin yönünü belirtin'), {
      inputKind: 'angle', points: true, default: +(((lastDir() - (ed.ucs?.a || 0)) * 180) / Math.PI).toFixed(6),
      onValue: (d) => { add(polar(cur(), (d * Math.PI) / 180 + (ed.ucs?.a || 0), 2 * r * Math.sin(Math.abs(a) / 2)), Math.tan(a / 4)); return true; },
      onPoint: (p) => { if (apart(p)) add(polar(cur(), ang(cur(), p), 2 * r * Math.sin(Math.abs(a) / 2)), Math.tan(a / 4)); },
    });
  }
  const included = (go) => {
    const chk = (a) => { if (!a || Math.abs(a) >= Math.PI * 2 - 1e-12) { msg(ed, t('Açı 0 ile ±360 arasında olmalı.'), true); return true; } go(a); return true; };
    sub(t('Kapsanan açıyı belirtin'), { inputKind: 'angle', angle: 'rot', points: true, onValue: (d) => chk((d * Math.PI) / 180), onPoint: (p) => chk(norm(S.base ? ang(S.base, p) - ang(S.base, cur()) : ang(cur(), p))) });
  };
  function askAngle() {
    included((a) => pointPrompt(t('Yayın bitiş noktasını belirtin'), (p) => ({ q: p, b: Math.tan(a / 4) }), {
      keywords: [KW.aCenter, KW.radius],
      onKeyword: (id) => {
        if (id === 'center') { askCenter(a); return; }
        sub(t('Yayın yarıçapını belirtin'), distOpts(ed, tl, { title: title(), positive: true, onValue: (r) => { askChordDir(r, a); return true; } }));
      },
    }));
  }
  function askCenter(a) {
    sub(t('Yayın merkez noktasını belirtin'), { onPoint: (m) => {
      if (a != null) { add(rotAbout(cur(), m, a), Math.tan(a / 4)); return; }
      S.base = m;
      pointPrompt(t('Yayın bitiş noktasını belirtin (yönü değiştirmek için Ctrl basılı tutun)'), (p, ev) => centerArc(cur(), m, p, !!ev?.ctrlKey), {
        keywords: [KW.angle, KW.chord],
        onKeyword: (id) => {
          if (id === 'angle') { included((w) => add(rotAbout(cur(), m, w), Math.tan(w / 4))); return; }
          sub(t('Kiriş uzunluğunu belirtin'), distOpts(ed, tl, { title: title(), positive: true, onValue: (L) => {
            const r = dist(cur(), m);
            if (L > 2 * r) { msg(ed, t('Kiriş çaptan uzun olamaz'), true); return true; }
            const w = 2 * Math.asin(L / (2 * r)); add(rotAbout(cur(), m, w), Math.tan(w / 4)); return true;
          } }));
        },
      });
    } });
  }
  function askRadiusEnd(r) {
    pointPrompt(t('Yayın bitiş noktasını belirtin (yönü değiştirmek için Ctrl basılı tutun)'), (p, ev) => {
      const L = dist(cur(), p);
      if (!(L > 0) || L > 2 * r + 1e-9) return null;
      return flip({ q: p, b: Math.tan(Math.asin(Math.min(1, L / (2 * r))) / 2) }, ev);
    }, { keywords: [KW.angle], onKeyword: () => included((a) => askChordDir(r, a)) });
  }

  return {
    S, start, ask,
    base: () => S.base || (S.v.length ? cur() : null),
    /** İmleçle birlikte köşeler (önizleme) */
    withCursor(p) {
      if (!S.v.length) return null;
      const r = S.fn ? S.fn(p) : null;
      if (!r) return { v: S.v.map((q) => ({ ...q })), free: !S.fn };
      const v = S.v.map((q) => ({ ...q })); v.at(-1).bulge = r.b;
      return { v: [...v, { x: r.q[0], y: r.q[1], bulge: 0 }], free: false };
    },
  };
}
/** Köşe genişlikleri tek değerse constantWidth'e indirger (kapalı değilse son köşenin genişliği yok sayılır) */
export function polyEntity(v0, closed, props, extra = {}) {
  const v = v0.map((q) => ({ ...q })), segs = closed ? v : v.slice(0, -1);
  const w = segs.map((q) => [q.startWidth || 0, q.endWidth || 0]), w0 = w[0]?.[0] || 0;
  const uni = w.every(([a, b]) => a === w0 && b === w0);
  if (uni || !closed) { delete v.at(-1).startWidth; delete v.at(-1).endWidth; }
  if (uni) for (const q of v) { delete q.startWidth; delete q.endWidth; }
  return { type: 'LWPOLYLINE', ...props, flag: closed ? 1 : 0, constantWidth: uni ? w0 : 0, vertices: v, ...extra };
}
