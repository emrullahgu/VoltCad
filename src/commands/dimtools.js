// Ölçü çizim komutları (AutoCAD istem sırası ve seçenekleri): DIMLINEAR, DIMALIGNED, DIMANGULAR, DIMARC, DIMRADIUS, DIMDIAMETER,
// DIMORDINATE, DIMJOGGED. Akıllı DIM / zincir / QDIM: src/ext/smartdim.js · Belge: docs/features/dimedit.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { t } from '../i18n.js';
import { promptTool, prompt } from '../prompt.js';
import { linePath, previewEntity, fmt } from '../editor.js';
import { polySegmentAt } from '../measuregeom.js';
import { analyzePick, dimValue, autoRotation, linearDim, radialDim, arcLengthDim, arcAngleDim, angularLinesDim, angular3Dim, ordinateDim, ordinateAxis } from '../smartdim.js';
import { obliqueDim } from '../dim/edit.js';
import { addDimensions, manualTextPosition, positionedText } from '../dim/create.js';
import { angOpts, msg, ucsA } from './util.js';

/** Konum istemlerinin ortak seçenekleri (Türkçe kısaltma başka seçeneğin AutoCAD harfiyle çakışmaz) */
const TEXT = { key: 'Text', tr: 'yaZı', alias: ['M', 'MTEXT'] }, ANGLE = { key: 'Angle', tr: 'Açı' };
const HOR = { key: 'Horizontal', tr: 'Yatay', id: 'hor' }, VER = { key: 'Vertical', tr: 'Düşey', id: 'ver' }, ROT = { key: 'Rotated', tr: 'döNdürülmüş', id: 'rot' };
const XD = { key: 'Xdatum', tr: 'Xkoordinatı', id: 'x' }, YD = { key: 'Ydatum', tr: 'Ykoordinatı', id: 'y' };
const TYPES = ['LINE', 'LWPOLYLINE', 'POLYLINE2D', 'CIRCLE', 'ARC'];

/** Nesne parçası (çizgi / yay / daire); kinds dışındaysa null */
function pick(ed, p, kinds, types = TYPES) {
  const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => types.includes(it.e.type));
  const pk = id == null ? null : analyzePick(ed.doc.items.get(id).e, p, polySegmentAt);
  return pk && kinds.includes(pk.kind) ? { ...pk, pick: p, id } : null;
}
const onCircle = (pk, a) => [pk.center[0] + pk.radius * Math.cos(a), pk.center[1] + pk.radius * Math.sin(a)];

/** Konum isteyen araç: make(p, {props, text}) ölçüyü kurar; Yazı / Açı seçenekleri ortaktır */
function placer(ed, title, label) {
  const st = { text: '', rot: null };
  const opts = () => ({ props: { ...ed.newEntityProps(), ...ed.dimProps() }, text: st.text });
  return {
    st, opts,
    finishDim(e) { if (e && st.rot != null) e._txtRot = st.rot; return e; },
    reset() { st.text = ''; st.rot = null; },
    place(tl, text, make, { keywords = [], onKeyword, done }) {
      tl.make = (c) => this.finishDim(make(c, opts()));
      const commit = (e) => {
        addDimensions(ed.doc, label, [e]); this.reset(); tl.make = null; done(e);
        const v = dimValue(e); // AutoCAD "Dimension text = …"
        if (v != null) msg(ed, t('Ölçü: {e}', { e: `${fmt(v)}${e._kind === 'ang' ? '°' : ''}` }));
      };
      const placeText = (e) => {
        tl.make = (p) => positionedText(e, p);
        prompt(ed, tl, t('Ölçü yazısının konumunu belirtin'), {
          title, defaultText: t('otomatik'),
          onPoint: (p) => commit(tl.make(p)),
          onEnter: () => { commit(e); return true; },
        });
      };
      const again = () => prompt(ed, tl, text, {
        title, keywords: [...keywords, TEXT, ANGLE],
        onPoint: (p) => {
          const e = tl.make(p);
          if (!e) { msg(ed, t('Bu noktayla ölçü kurulamaz'), true); return; }
          if (manualTextPosition(ed, e)) placeText(e);
          else commit(e);
        },
        onKeyword: (id) => {
          if (id === 'text') prompt(ed, tl, t('Ölçü yazısını girin'), { title, inputKind: 'string', spaces: true, defaultText: st.text || '<>', onValue: (s) => { st.text = s === '<>' ? '' : s; again(); return true; }, onEnter: () => { again(); return true; } });
          else if (id === 'angle') prompt(ed, tl, t('Ölçü yazısının açısını belirtin'), { ...angOpts(ed, tl, { title, onValue: (a) => { st.rot = a; again(); return true; } }), onEnter: () => { st.rot = null; again(); return true; } });
          else onKeyword?.(id, again);
        },
      });
      again();
    },
  };
}
const preview = (ed, tl) => (ctx, r, c) => { if (tl.make) { const e = tl.make(c); if (e) previewEntity(ctx, r, ed, e); } else if (tl.rubber) linePath(ctx, r, [tl.rubber, c]); };

/** DIMLINEAR / DIMALIGNED — "1. uzatma çizgisi başlangıcını belirtin veya <nesne seç>" */
export function dimLinearTool(ed, aligned) {
  const title = aligned ? t('HİZALI ÖLÇÜ') : t('DOĞRUSAL ÖLÇÜ'), P = placer(ed, title, t('Ölçü'));
  let tl, lock = null;
  const line = (a, b) => {
    tl.pts = [a, b]; tl.rubber = null;
    P.place(tl, t('Ölçü çizgisi konumunu belirtin'), (c, o) => linearDim(a, b, c, { ...o, aligned, rot: aligned ? 0 : lock ?? autoRotation(a, b, c, ucsA(ed)) }), {
      keywords: aligned ? [] : [HOR, VER, ROT],
      onKeyword: (id, again) => {
        if (id === 'rot') prompt(ed, tl, t('Ölçü çizgisinin açısını belirtin'), angOpts(ed, tl, { title, default: 0, onValue: (a) => { lock = a; again(); return true; } }));
        else { lock = ucsA(ed) + (id === 'ver' ? Math.PI / 2 : 0); again(); }
      },
      done: () => first(),
    });
  };
  const first = () => {
    lock = null; tl.pts = []; tl.rubber = null; tl.make = null;
    prompt(ed, tl, t('1. uzatma çizgisi başlangıcını belirtin'), {
      title, defaultText: t('nesne seç'),
      onPoint: (p) => { tl.pts = [p]; tl.rubber = p; prompt(ed, tl, t('2. uzatma çizgisi başlangıcını belirtin'), { title, onPoint: (q) => line(p, q), onEnter: () => { ed.finishTool(); return true; } }); },
      onEnter: () => { objects(); return true; },
    });
  };
  const objects = () => prompt(ed, tl, t('Ölçülecek nesneyi seçin'), {
    title, inputKind: 'pick', onEnter: () => { ed.finishTool(); return true; },
    onPoint: (p) => {
      const k = pick(ed, p, ['line', 'arc', 'circle']);
      if (!k) { msg(ed, t('Çizgi, polyline parçası, yay veya daire seçin'), true); return; }
      if (k.kind === 'line') line(k.a, k.b);
      else if (k.kind === 'arc') line(onCircle(k, k.start), onCircle(k, k.end));
      else { const a = aligned ? Math.atan2(p[1] - k.center[1], p[0] - k.center[0]) : ucsA(ed), h = onCircle(k, a), g = onCircle(k, a + Math.PI); line(g, h); }
    },
  });
  tl = promptTool(ed, { pts: [], base: () => tl.rubber || tl.pts.at(-1) || null, preview: (c, r, p) => preview(ed, tl)(c, r, p), start(x) { tl = x; first(); } });
  return tl;
}

/** DIMRADIUS / DIMDIAMETER / DIMJOGGED */
export function dimRadialTool(ed, kind) {
  const jog = kind === 'jog', title = jog ? t('KIRIKLI YARIÇAP ÖLÇÜSÜ') : kind === 'rad' ? t('YARIÇAP ÖLÇÜSÜ') : t('ÇAP ÖLÇÜSÜ');
  const P = placer(ed, title, title.toLocaleLowerCase('tr-TR').replace(/^./, (c) => c.toLocaleUpperCase('tr-TR')));
  let tl;
  const pick0 = () => prompt(ed, tl, t('Yay veya daire seçin'), {
    title, inputKind: 'pick', onEnter: () => { ed.finishTool(); return true; },
    onPoint: (p) => {
      const k = pick(ed, p, ['circle', 'arc']);
      if (!k) { msg(ed, t('Daire veya yay seçin')); return; }
      if (!jog) { P.place(tl, t('Ölçü çizgisi konumunu belirtin'), (c, o) => radialDim(kind, k.center, k.radius, c, o), { done: () => ed.finishTool() }); return; }
      prompt(ed, tl, t('Merkez yerine geçecek konumu belirtin'), { title, onPoint: (ov) => {
        const mk = (c, o, jp) => { const e = radialDim('rad', k.center, k.radius, c, o); return e && { ...e, _kind: 'jog', _ovr: { x: ov[0], y: ov[1], z: 0 }, ...(jp ? { _jogPt: { x: jp[0], y: jp[1], z: 0 } } : {}) }; };
        prompt(ed, tl, t('Ölçü çizgisi konumunu belirtin'), { title, onPoint: (c) => { P.place(tl, t('Kırığın konumunu belirtin'), (j, o) => mk(c, o, j), { done: () => ed.finishTool() }); } });
        tl.make = (c) => mk(c, P.opts());
      } });
    },
  });
  tl = promptTool(ed, { base: () => null, preview: (c, r, p) => preview(ed, tl)(c, r, p), start(x) { tl = x; pick0(); } });
  return tl;
}

/** DIMANGULAR — "Yay, daire, çizgi seçin veya <köşe belirt>" */
export function dimAngularTool(ed) {
  const title = t('AÇISAL ÖLÇÜ'), P = placer(ed, title, t('Açısal ölçü'));
  let tl;
  const place = (make) => P.place(tl, t('Ölçü yayı konumunu belirtin'), make, { done: () => ed.finishTool() });
  const second = (l1) => prompt(ed, tl, t('İkinci çizgiyi seçin'), { title, inputKind: 'pick', onPoint: (p) => {
    const l2 = pick(ed, p, ['line']);
    if (!l2) { msg(ed, t('Çizgi veya polyline parçası seçin')); return; }
    if (!angularLinesDim(l1, l2, p)) { msg(ed, t('Çizgiler paralel'), true); return; }
    place((c, o) => angularLinesDim(l1, l2, c, o));
  } });
  const start = () => prompt(ed, tl, t('Yay, daire veya çizgi seçin'), {
    title, inputKind: 'pick', defaultText: t('köşe belirt'),
    onPoint: (p) => {
      const k = pick(ed, p, ['line', 'arc', 'circle']);
      if (!k) { msg(ed, t('Yay, daire, çizgi veya polyline parçası seçin')); return; }
      if (k.kind === 'line') second(k);
      else if (k.kind === 'arc') place((c, o) => arcAngleDim(k, c, o));
      else prompt(ed, tl, t('Açının ikinci uç noktasını belirtin'), { title, onPoint: (q) => {
        const e = (z) => onCircle(k, Math.atan2(z[1] - k.center[1], z[0] - k.center[0])), a = e(p), b = e(q);
        place((c, o) => angular3Dim(k.center, a, b, c, o));
      } });
    },
    onEnter: () => {
      prompt(ed, tl, t('Açının köşesini belirtin'), { title, onPoint: (v) => { tl.rubber = v;
        prompt(ed, tl, t('Açının ilk uç noktasını belirtin'), { title, onPoint: (a) => prompt(ed, tl, t('Açının ikinci uç noktasını belirtin'), { title, onPoint: (b) => {
          if (!angular3Dim(v, a, b, b)) { msg(ed, t('Bu noktayla ölçü kurulamaz'), true); return; }
          tl.rubber = null; place((c, o) => angular3Dim(v, a, b, c, o));
        } }) }); } });
      return true;
    },
  });
  tl = promptTool(ed, { base: () => tl.rubber || null, preview: (c, r, p) => preview(ed, tl)(c, r, p), start(x) { tl = x; start(); } });
  return tl;
}

/** DIMARC — yay ya da polyline yay parçası */
export function dimArcTool(ed) {
  const title = t('YAY UZUNLUĞU ÖLÇÜSÜ'), P = placer(ed, title, t('Yay uzunluğu ölçüsü'));
  let tl;
  tl = promptTool(ed, { base: () => null, preview: (c, r, p) => preview(ed, tl)(c, r, p), start(x) {
    tl = x;
    prompt(ed, tl, t('Yay veya polyline yay parçası seçin'), { title, inputKind: 'pick', onPoint: (p) => {
      const k = pick(ed, p, ['arc']);
      if (!k) { msg(ed, t('Yay (ARC) seçin')); return; }
      const tau = 2 * Math.PI, norm = (a) => (a % tau + tau) % tau;
      const sweep = norm(k.end - k.start) || tau;
      const endpoint = (first, next) => prompt(ed, tl, first ? t('Yayın başlangıç noktasını belirtin') : t('Yayın bitiş noktasını belirtin'), {
        title, onPoint: (pt) => {
          const dx = pt[0] - k.center[0], dy = pt[1] - k.center[1];
          const pos = norm(Math.atan2(dy, dx) - k.start);
          if (Math.hypot(dx, dy) < 1e-9 || pos > sweep + 1e-9) { msg(ed, t('Yay üzerinde bir nokta seçin'), true); return; }
          next(Math.min(pos, sweep));
        },
      });
      const place = (arc, partial) => P.place(tl, t('Yay uzunluğu ölçüsünün konumunu belirtin'), (c, o) => {
        const e = arcLengthDim(arc, c, o);
        if (e && partial) e._partial = true;
        return e;
      }, {
        keywords: [{ key: 'Partial', tr: 'Kısmi', id: 'partial' }],
        onKeyword: () => {
          tl.make = null;
          endpoint(true, (a) => endpoint(false, (b) => {
            if (Math.abs(a - b) < 1e-9) { msg(ed, t('İkinci nokta birinciyle aynı'), true); return; }
            place({ ...k, start: k.start + Math.min(a, b), end: k.start + Math.max(a, b) }, true);
          }));
        },
        done: () => ed.finishTool(),
      });
      place(k, false);
    } });
  } });
  return tl;
}

/** DIMORDINATE — X / Y seçeneği; O: orijin (VoltCAD) */
export function dimOrdinateTool(ed) {
  const title = t('KOORDİNAT ÖLÇÜSÜ'), P = placer(ed, title, t('Koordinat ölçüsü'));
  const ORG = { key: 'Origin', tr: 'Orijin' };
  let tl, axis = null;
  const org = () => ed.app.ordOrigin || (ed.ucs?.o ? [ed.ucs.o[0], ed.ucs.o[1]] : [0, 0]);
  const feature = () => { axis = null; tl.make = null; tl.rubber = null; const o = org(); prompt(ed, tl, t('Özellik noktasını belirtin (orijin {x}; {y})', { x: fmt(o[0]), y: fmt(o[1]) }), {
    title, keywords: [ORG],
    onKeyword: () => prompt(ed, tl, t('Yeni orijin noktasını belirtin'), { title, onPoint: (p) => { ed.app.ordOrigin = p; feature(); } }),
    onPoint: (f) => { tl.rubber = f; P.place(tl, t('Kılavuz ucunu belirtin'), (c, o) => ordinateDim(f, c, org(), axis || ordinateAxis(f, c, ucsA(ed)), { ...o, ang: ucsA(ed) }), { keywords: [XD, YD], onKeyword: (id, again) => { axis = id === 'x' ? 'X' : 'Y'; again(); }, done: () => feature() }); },
  }); };
  tl = promptTool(ed, { base: () => tl.rubber || null, preview: (c, r, p) => preview(ed, tl)(c, r, p), start(x) { tl = x; feature(); } });
  return tl;
}
