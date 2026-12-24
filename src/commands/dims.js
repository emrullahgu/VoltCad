// Ölçü komutları (AutoCAD istem sırası): DIMLINEAR, DIMALIGNED, DIMRADIUS, DIMDIAMETER, DIMJOGGED, DIMANGULAR, DIMARC, DIMORDINATE; ayrıca DONUT.
// Nesne kurucuları src/smartdim.js (DIM, QDIM ile ortak); ekleme src/dim/create.js (DIMASSOC, DIMUPT). Belge: docs/features/olcu-komutlari.md
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { KW } from './kw.js';
import { linePath, previewEntity } from '../editor.js';
import { donut } from '../modify2.js';
import {
  TAU, norm, linearDim, radialDim, arcLengthDim, angular3Dim, arcAngleDim, angularLinesDim, ordinateDim, ordinateAxis, autoRotation, dimValueText, analyzePick,
} from '../smartdim.js';
import { addDimensions, manualTextPosition, positionedText } from '../dim/create.js';
import { polySegmentAt } from '../measuregeom.js';
import { msg, angOpts, distOpts, pickType, ucsA } from './util.js';

const CURVE = ['LINE', 'ARC', 'CIRCLE', 'LWPOLYLINE', 'POLYLINE2D'];
const props = (ed) => ({ ...ed.newEntityProps(), ...ed.dimProps() });
const pol = (c, r, a) => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
/** Tıklanan eğri parçası; bulunamazsa ileti ve null */
function pickCurve(ed, p, types, ok, err) {
  const id = pickType(ed, p, types), pk = id == null ? null : analyzePick(ed.doc.items.get(id).e, p, polySegmentAt);
  if (!pk || !ok(pk)) { msg(ed, err, true); return null; }
  return pk;
}

/**
 * Konum istemi: Çok satırlı yazı / Yazı / Açı ve komuta özgü seçenekler. tl.build(p, text) → ölçü | null; tl.make(p): imleç
 * oradayken görünecek ölçü. DIMUPT açıksa ardından yazının yeri sorulur. Ölçü eklenince komut biter; Enter komutu yineler (AutoCAD).
 */
function locate(ed, tl, { title, text, label, kws = [], onKeyword, bad }) {
  tl.stage = 'loc';
  tl.make = (p) => { const d = tl.build(p, tl.text || ''); if (d && tl.textRot != null) d._txtRot = tl.textRot; return d; };
  const commit = (d) => {
    addDimensions(ed.doc, label, [d]);
    tl.text = ''; tl.textRot = null; tl.start(tl); // araç yeniden kullanılabilir durumda kalır
    ed.finishTool(t('Ölçü yazısı = {v}', { v: dimValueText(d) }));
  };
  const again = () => locate(ed, tl, { title, text, label, kws, onKeyword, bad });
  prompt(ed, tl, text, {
    title, keywords: [KW.dimMtext, KW.dimText, KW.dimAngle, ...kws],
    onPoint: (p) => {
      const d = tl.make(p);
      if (!d) { msg(ed, bad || t('Ölçü değeri sıfır: ölçü oluşturulmadı'), true); return; }
      if (!manualTextPosition(ed, d)) { commit(d); return; }
      tl.make = (q) => positionedText(d, q);
      prompt(ed, tl, t('Ölçü yazısının konumunu belirtin'), { title, defaultText: t('otomatik'), onPoint: (q) => commit(tl.make(q)), onEnter: () => commit(d) });
    },
    onKeyword: (id) => {
      if (id === 'angle') { prompt(ed, tl, t('Ölçü yazısının açısını belirtin'), { ...angOpts(ed, tl, { title, onValue: (a) => { tl.textRot = a; again(); return true; } }), onEnter: () => { tl.textRot = null; again(); } }); return; }
      if (id !== 'mtext' && id !== 'text') { onKeyword(id, again); return; }
      const c = ed.cursor, cur = tl.build(c, '') || tl.build([c[0] + 1, c[1] + 1], '');
      prompt(ed, tl, t('Ölçü yazısını girin (<> = ölçülen değer)'), {
        title, inputKind: 'string', spaces: true, defaultText: tl.text || (cur ? dimValueText(cur) : '<>'),
        onValue: (s) => { tl.text = s === '<>' ? '' : s; again(); }, onEnter: () => again(),
      });
    },
  });
}
const previewLoc = (ed, tl) => (ctx, r, c) => { if (tl.stage === 'loc') { const d = tl.make?.(c); if (d) previewEntity(ctx, r, ed, d); } };

// ==================== DIMLINEAR / DIMALIGNED ====================
export function linearDimTool(ed, aligned) {
  const title = aligned ? t('HİZALI ÖLÇÜ') : t('DOĞRUSAL ÖLÇÜ');
  let tl;
  const loc = () => locate(ed, tl, {
    title, label: t('Ölçü'), text: t('Ölçü çizgisi konumunu belirtin'), kws: aligned ? [] : [KW.dimHor, KW.dimVer, KW.dimRot],
    onKeyword: (id, again) => {
      if (id === 'rotated') { prompt(ed, tl, t('Ölçü çizgisinin açısını belirtin'), angOpts(ed, tl, { title, default: 0, onValue: (a) => { tl.rot = a; again(); return true; } })); return; }
      tl.rot = ucsA(ed) + (id === 'vertical' ? Math.PI / 2 : 0);
      again();
    },
  });
  const second = () => prompt(ed, tl, t('İkinci uzatma çizgisinin başlangıcını belirtin'), { title, onPoint: (p) => { tl.p2 = p; loc(); } });
  const pick = () => { tl.stage = 'pick'; prompt(ed, tl, t('Ölçülecek nesneyi seçin'), { title, inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
    const pk = pickCurve(ed, p, CURVE, () => true, t('Çizgi, yay, daire veya polyline seçin'));
    if (!pk) return;
    if (pk.kind === 'line') { tl.p1 = pk.a; tl.p2 = pk.b; }
    else if (pk.kind === 'arc') { tl.p1 = pol(pk.center, pk.radius, pk.start); tl.p2 = pol(pk.center, pk.radius, pk.end); }
    else { // daire: çapın iki ucu — hizalıda seçilen noktadan geçen çap, doğrusalda ölçü yönündeki çap
      tl.circ = pk;
      const a = Math.atan2(p[1] - pk.center[1], p[0] - pk.center[0]);
      tl.p1 = pol(pk.center, pk.radius, a); tl.p2 = pol(pk.center, pk.radius, a + Math.PI);
    }
    loc();
  } }); };
  return promptTool(ed, {
    p1: null, p2: null, rot: null, circ: null, text: '', stage: 'pt',
    base: () => tl.p2 || tl.p1 || undefined,
    build(c, text) {
      const o = { props: props(ed), text };
      if (aligned) return linearDim(tl.p1, tl.p2, c, { ...o, aligned: true });
      if (!tl.circ) return linearDim(tl.p1, tl.p2, c, { ...o, rot: tl.rot ?? autoRotation(tl.p1, tl.p2, c, ucsA(ed)) });
      const { center: m, radius: r } = tl.circ, ua = ucsA(ed), rot = tl.rot ?? autoRotation(pol(m, r * Math.SQRT2, ua + Math.PI / 4), pol(m, r * Math.SQRT2, ua - Math.PI * 0.75), c, ua);
      return linearDim(pol(m, r, rot + Math.PI), pol(m, r, rot), c, { ...o, rot });
    },
    start(tt) {
      tl = tt; tl.p1 = tl.p2 = tl.rot = tl.circ = null; tl.stage = 'pt'; tl.preview = (ctx, r, c) => { if (tl.p1 && !tl.p2) linePath(ctx, r, [tl.p1, c]); else previewLoc(ed, tl)(ctx, r, c); };
      prompt(ed, tl, t('İlk uzatma çizgisinin başlangıcını belirtin'), { title, defaultText: t('nesne seç'), onPoint: (p) => { tl.p1 = p; second(); }, onEnter: pick });
    },
  });
}

// ==================== DIMRADIUS / DIMDIAMETER ====================
export function radialDimTool(ed, kind) {
  const jog = kind === 'jog', title = jog ? t('KIRIKLI YARIÇAP ÖLÇÜSÜ') : kind === 'rad' ? t('YARIÇAP ÖLÇÜSÜ') : t('ÇAP ÖLÇÜSÜ');
  let tl;
  return promptTool(ed, {
    pk: null, ovr: null, at: null, text: '',
    build(c, text) {
      const d = radialDim(jog ? 'rad' : kind, tl.pk.center, tl.pk.radius, tl.at || c, { props: props(ed), text });
      return d && jog ? { ...d, _kind: 'jog', _ovr: { x: tl.ovr[0], y: tl.ovr[1], z: 0 }, ...(tl.at ? { _jogPt: { x: c[0], y: c[1], z: 0 } } : {}) } : d;
    },
    start(tt) {
      tl = tt; tl.ovr = tl.at = null; tl.stage = 'pick'; tl.preview = previewLoc(ed, tl);
      prompt(ed, tl, t('Yay veya daire seçin'), { title, inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
        const pk = pickCurve(ed, p, CURVE.slice(1), (k) => k.kind !== 'line', t('Daire veya yay seçin'));
        if (!pk) return;
        tl.pk = pk;
        if (!jog) { locate(ed, tl, { title, label: title, text: t('Ölçü çizgisi konumunu belirtin') }); return; }
        prompt(ed, tl, t('Merkez yerine geçecek konumu belirtin'), { title, onPoint: (o) => {
          tl.ovr = o; tl.stage = 'loc'; tl.make = (c) => tl.build(c, '');
          prompt(ed, tl, t('Ölçü çizgisi konumunu belirtin'), { title, onPoint: (c) => { tl.at = c; locate(ed, tl, { title, label: title, text: t('Kırığın konumunu belirtin') }); } });
        } });
      } });
    },
  });
}

// ==================== DIMANGULAR ====================
export function angularDimTool(ed) {
  const title = t('AÇISAL ÖLÇÜ');
  let tl;
  /** İki çizgi: açı, ölçü yayının (ya da kilitli çeyreğin) bulunduğu dilimdendir — dört dilimden biri (AutoCAD) */
  function linesDim(c, o) {
    const [k, l] = tl.lines, d1 = [k.b[0] - k.a[0], k.b[1] - k.a[1]], d2 = [l.b[0] - l.a[0], l.b[1] - l.a[1]], den = d1[0] * d2[1] - d1[1] * d2[0];
    if (Math.abs(den) < 1e-12 * Math.hypot(...d1) * Math.hypot(...d2)) return null;
    const u = ((l.a[0] - k.a[0]) * d2[1] - (l.a[1] - k.a[1]) * d2[0]) / den, X = [k.a[0] + d1[0] * u, k.a[1] + d1[1] * u];
    const q = tl.quad || c, v = [q[0] - X[0], q[1] - X[1]];
    const s1 = (v[0] * d2[1] - v[1] * d2[0]) / den >= 0 ? 1 : -1, s2 = (d1[0] * v[1] - d1[1] * v[0]) / den >= 0 ? 1 : -1;
    const pk = (s, d) => [X[0] + s * d[0], X[1] + s * d[1]];
    return angularLinesDim({ ...k, pick: pk(s1, d1) }, { ...l, pick: pk(s2, d2) }, tl.quad ? pol(X, Math.hypot(c[0] - X[0], c[1] - X[1]), Math.atan2(v[1], v[0])) : c, o);
  }
  const loc = () => locate(ed, tl, {
    title, label: t('Açısal ölçü'), text: t('Ölçü yayının konumunu belirtin'), kws: [KW.dimQuad], bad: t('Açı ölçülemiyor'),
    onKeyword: (id, again) => prompt(ed, tl, t('Ölçülecek çeyreği belirtin'), { title, onPoint: (p) => { tl.quad = p; again(); } }),
  });
  const second = () => prompt(ed, tl, t('İkinci çizgiyi seçin'), { title, inputKind: 'pick', onPoint: (p) => {
    const pk = pickCurve(ed, p, ['LINE', 'LWPOLYLINE', 'POLYLINE2D'], (k) => k.kind === 'line', t('Çizgi veya polyline seçin'));
    if (!pk) return;
    const [k] = tl.lines, d1 = [k.b[0] - k.a[0], k.b[1] - k.a[1]], d2 = [pk.b[0] - pk.a[0], pk.b[1] - pk.a[1]];
    if (Math.abs(d1[0] * d2[1] - d1[1] * d2[0]) < 1e-9 * Math.hypot(...d1) * Math.hypot(...d2)) { msg(ed, t('Çizgiler paralel'), true); return; }
    tl.lines.push(pk); loc();
  } });
  const end2 = () => prompt(ed, tl, t('Açının ikinci uç noktasını belirtin'), { title, onPoint: (p) => { tl.pts.push(p); loc(); } });
  const vertex = () => prompt(ed, tl, t('Açının köşe noktasını belirtin'), { title, onPoint: (p) => { tl.pts = [p]; prompt(ed, tl, t('Açının ilk uç noktasını belirtin'), { title, onPoint: (q) => { tl.pts.push(q); end2(); } }); } });
  return promptTool(ed, {
    arc: null, lines: null, pts: [], quad: null, text: '',
    base: () => (tl.stage === 'loc' ? undefined : tl.pts[0]),
    build(c, text) {
      const o = { props: props(ed), text };
      if (tl.lines) return linesDim(c, o);
      if (tl.arc) return arcAngleDim(tl.arc, c, o);
      const [v, a, b] = tl.pts;
      return angular3Dim(v, a, b, tl.quad ? pol(v, Math.hypot(c[0] - v[0], c[1] - v[1]), Math.atan2(tl.quad[1] - v[1], tl.quad[0] - v[0])) : c, o);
    },
    start(tt) {
      tl = tt; tl.arc = tl.lines = tl.quad = null; tl.pts = []; tl.stage = 'pt'; tl.preview = (ctx, r, c) => { if (tl.stage !== 'loc') { if (tl.pts.length) linePath(ctx, r, [tl.pts[0], c]); } else previewLoc(ed, tl)(ctx, r, c); };
      prompt(ed, tl, t('Yay, daire veya çizgi seçin'), { title, inputKind: 'pick', defaultText: t('köşe belirt'), onEnter: vertex, onPoint: (p) => {
        const pk = pickCurve(ed, p, CURVE, () => true, t('Çizgi, yay, daire veya polyline seçin'));
        if (!pk) return;
        if (pk.kind === 'line') { tl.lines = [pk]; second(); }
        else if (pk.kind === 'arc') { tl.arc = pk; loc(); }
        else { tl.pts = [pk.center, pol(pk.center, pk.radius, Math.atan2(p[1] - pk.center[1], p[0] - pk.center[0]))]; end2(); }
      } });
    },
  });
}

// ==================== DIMARC ====================
export function arcLengthDimTool(ed) {
  const title = t('YAY UZUNLUĞU ÖLÇÜSÜ');
  let tl;
  return promptTool(ed, {
    pk: null, partial: false, text: '',
    build: (c, text) => { const d = arcLengthDim(tl.pk, c, { props: props(ed), text }); if (d && tl.partial) d._partial = true; return d; },
    start(tt) {
      tl = tt; tl.partial = false; tl.stage = 'pick'; tl.preview = previewLoc(ed, tl);
      prompt(ed, tl, t('Yay veya polyline yay parçası seçin'), { title, inputKind: 'pick', onEnter: () => ed.finishTool(), onPoint: (p) => {
        const pk = pickCurve(ed, p, ['ARC', 'LWPOLYLINE', 'POLYLINE2D'], (k) => k.kind === 'arc', t('Yay (ARC) seçin'));
        if (!pk) return;
        tl.pk = pk;
        locate(ed, tl, { title, label: t('Yay uzunluğu ölçüsü'), text: t('Yay uzunluğu ölçüsünün konumunu belirtin'), kws: [KW.dimPartial], onKeyword: (id, again) => {
          tl.stage = 'pick';
          const sweep = norm(pk.end - pk.start) || TAU;
          const end = (text, next) => prompt(ed, tl, text, { title, onPoint: (q) => { // yayın dışına düşen nokta kabul edilmez
            const d = [q[0] - pk.center[0], q[1] - pk.center[1]], a = norm(Math.atan2(d[1], d[0]) - pk.start), s = a > TAU - 1e-9 ? 0 : a;
            if (Math.hypot(...d) < 1e-9 || s > sweep + 1e-9) { msg(ed, t('Yay üzerinde bir nokta seçin'), true); return; }
            next(Math.min(s, sweep));
          } });
          end(t('Yayın başlangıç noktasını belirtin'), (a) => end(t('Yayın bitiş noktasını belirtin'), (b) => {
            if (Math.abs(a - b) < 1e-9) { msg(ed, t('İkinci nokta birinciyle aynı'), true); return; }
            tl.pk = { ...pk, start: pk.start + Math.min(a, b), end: pk.start + Math.max(a, b) }; tl.partial = true; tl.stage = 'loc'; again();
          }));
        } });
      } });
    },
  });
}

// ==================== DIMORDINATE ====================
export function ordinateDimTool(ed) {
  const title = t('KOORDİNAT ÖLÇÜSÜ');
  const origin = () => ed.app.ordOrigin || ed.ucs?.o || [0, 0];
  let tl;
  const feature = () => prompt(ed, tl, t('Özellik noktasını belirtin'), {
    title, keywords: [KW.dimOrigin],
    onKeyword: () => prompt(ed, tl, t('Yeni orijin noktasını belirtin'), { title, onPoint: (p) => { ed.app.ordOrigin = [p[0], p[1]]; feature(); } }),
    onPoint: (p) => {
      tl.f = p;
      locate(ed, tl, { title, label: t('Koordinat ölçüsü'), text: t('Kılavuz ucunu belirtin'), kws: [KW.dimXdatum, KW.dimYdatum], onKeyword: (id, again) => { tl.axis = id === 'ydatum' ? 'Y' : 'X'; again(); } });
    },
  });
  return promptTool(ed, {
    f: null, axis: null, text: '',
    base: () => tl.f || undefined,
    build: (c, text) => ordinateDim(tl.f, c, origin(), tl.axis || ordinateAxis(tl.f, c, ucsA(ed)), { props: props(ed), text, ang: ucsA(ed) }),
    start(tt) { tl = tt; tl.f = tl.axis = null; tl.stage = 'pt'; tl.preview = previewLoc(ed, tl); feature(); },
  });
}

// ==================== DONUT ====================
export function donutTool(ed) {
  const title = t('HALKA');
  const st = ed.app.donut || (ed.app.donut = { din: 0.5, dout: 1 });
  let tl;
  const ent = (p) => donut(p[0], p[1], Math.min(st.din, st.dout), Math.max(st.din, st.dout), ed.newEntityProps());
  const center = () => { tl.stage = 'loc'; prompt(ed, tl, t('Halkanın merkezini belirtin'), { title, defaultText: t('çıkış'), onEnter: () => ed.finishTool(), onPoint: (p) => { ed.doc.addEntities(t('Halka'), [ent(p)]); } }); };
  const outer = () => prompt(ed, tl, t('Halkanın dış çapını belirtin'), distOpts(ed, tl, { title, positive: true, default: st.dout, onValue: (v) => { st.dout = v; center(); return true; } }));
  return promptTool(ed, {
    preview(ctx, r, c) { if (tl.stage === 'loc') previewEntity(ctx, r, ed, ent(c)); },
    start(tt) {
      tl = tt;
      prompt(ed, tl, t('Halkanın iç çapını belirtin'), distOpts(ed, tl, { title, default: st.din, onValue: (v) => { if (v < 0) { msg(ed, t('Değer negatif olamaz.'), true); return true; } st.din = v; outer(); return true; } }));
    },
  });
}
