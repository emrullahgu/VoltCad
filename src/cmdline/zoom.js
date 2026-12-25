// Ü1.3 — ZOOM (Z) ve -PAN: AutoCAD istemleri, tıklanabilir seçenekler, Önceki görünüm yığını, gerçek zamanlı yakınlaştırma.
//
//   Pencere köşesini belirtin, ölçek çarpanı girin (nX veya nXP) veya
//     [Tümü/Merkez/Dinamik/Kapsam/Önceki/öLçek/penceRe/Nesne] <gerçek zamanlı>:
//   AutoCAD harfleri her dilde çalışır (A C D E P S W O); Türkçe kısaltmalar onlarla çakışmayacak biçimde seçildi
//   (Tümü T, Merkez M, Kapsam K, Önceki Ö, öLçek L, penceRe R, Nesne N).
//   Enter: gerçek zamanlı yakınlaştırma (yukarı sürükle: yakınlaş, aşağı: uzaklaş; Esc/Enter: çıkış).
//   Önceki: görünüm yığını (Model ve her pafta ayrı, en çok 10; tekerlek ve kaydırma da kaydedilir).
import { t } from '../i18n.js';
import { prompt, promptTool } from '../prompt.js';
import { unitsOf, isDecimal, convertInput, uL } from '../units.js';
import { regionOf, regionCenter, centerView, screenQuad, quadView } from '../layout/region.js'; // r6-pafta

/** Eski düz anahtar sözcükler (geri uyum: parseZoomInput) */
export const ZOOM_KEYWORDS = {
  A: 'all', ALL: 'all', TUMU: 'all', TÜMÜ: 'all',
  C: 'center', CENTER: 'center', MERKEZ: 'center',
  D: 'dynamic', DYNAMIC: 'dynamic', DINAMIK: 'dynamic', DİNAMİK: 'dynamic',
  E: 'extents', EXTENTS: 'extents', KAPSAM: 'extents',
  P: 'previous', PREVIOUS: 'previous', ONCEKI: 'previous', ÖNCEKİ: 'previous',
  S: 'scale', SCALE: 'scale', OLCEK: 'scale', ÖLÇEK: 'scale',
  W: 'window', WINDOW: 'window', PENCERE: 'window',
  O: 'object', OBJECT: 'object', NESNE: 'object',
};

/** "2x" → {scale:2, rel:true}; "3" → {scale:3, rel:false}; "E" → {opt:'extents'} */
export function parseZoomInput(s) {
  const v = String(s ?? '').trim().toLocaleUpperCase('tr-TR');
  if (!v) return null;
  if (ZOOM_KEYWORDS[v]) return { opt: ZOOM_KEYWORDS[v] };
  // "1,5" tek başına nokta sözdizimiyle (x,y) karışır: virgüllü ondalık yalnız X sonekiyle ("0,5X") kabul edilir
  const fr = v.match(/^(\d+)\/(\d+)(XP|X)?$/); // 1/50XP
  if (fr) return +fr[1] > 0 && +fr[2] > 0 ? { scale: fr[1] / fr[2], rel: !!fr[3] } : null;
  const m = v.match(/^(\d+(?:[.,]\d*)?|[.,]\d+)(XP|X)?$/);
  if (!m || (!m[2] && m[1].includes(','))) return null;
  const f = parseFloat(m[1].replace(',', '.'));
  return f > 0 ? { scale: f, rel: !!m[2] } : null;
}

/** ZOOM seçenekleri (AutoCAD anahtar sözcüğü + Türkçe karşılık) */
export const ZOOM_KW = [
  { key: 'All', tr: 'Tümü', id: 'all' },
  { key: 'Center', tr: 'Merkez', id: 'center' },
  { key: 'Dynamic', tr: 'Dinamik', id: 'dynamic' },
  { key: 'Extents', tr: 'Kapsam', id: 'extents' },
  { key: 'Previous', tr: 'Önceki', id: 'previous' },
  { key: 'Scale', tr: 'öLçek', id: 'scale' },
  { key: 'Window', tr: 'penceRe', id: 'window' },
  { key: 'Object', tr: 'Nesne', id: 'object' },
];

const rectPath = (linePath, ctx, r, a, c) => { ctx.setLineDash([6, 4]); const q = screenQuad(r, a, c)?.pts; linePath(ctx, r, q ? [...q, a] : [a, [c[0], a[1]], c, [a[0], c[1]], a]); ctx.setLineDash([]); };
const box2 = (a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];

/**
 * ZOOM aracı. linePath: editor çizim yardımcısı (önizleme). Dönüş: promptTool aracı.
 */
export function zoomTool(ed, { linePath = () => {} } = {}) {
  const r = ed.r;
  const T = t('YAKINLAŞTIR');
  let z;
  const done = (fn) => { ed.pushView(); fn(); r.request?.(); ed.finishTool(); };
  const about = (s) => { r.view = centerView(r, regionCenter(r), s); }; // bölgenin ortası sabit: tuval, etkin bölme (VPORTS) ya da pencere (MSPACE)
  const scaleBy = (o) => done(() => {
    if (o.xp && r.layout?.active) about(r.paperView().s * o.scale); // nXP: kâğıt birimine göre (MSPACE)
    else if (o.rel) about(r.view.s * o.scale); // nX: geçerli görünüme göre
    else { r.zoomExtents(); about(r.view.s * o.scale); } // n: tam görünüme göre
  });
  /** sayı ya da nX/nXP metni; değilse false (nokta olabilir) */
  const scaleText = (s) => { const o = parseZoomInput(s); if (o?.scale) { scaleBy({ ...o, xp: /xp\s*$/i.test(s) }); return true; } return false; };

  const main = () => {
    z.pts = []; z.mode = null; z.realtime = null; delete z.realtimeTool;
    prompt(ed, z, t('Pencere köşesini belirtin, ölçek çarpanı girin (nX veya nXP)'), {
      title: T, keywords: ZOOM_KW, defaultText: t('gerçek zamanlı'),
      onPoint: (p) => { z.pts = [p]; z.mode = 'corner'; corner2(); },
      onKeyword: (id) => option(id),
      onText: (s) => scaleText(s),
      onEnter: () => realtime(),
    });
  };
  const corner2 = () => prompt(ed, z, t('Karşı köşeyi belirtin'), {
    title: T, onPoint: (p) => { const a = z.pts[0]; done(() => { const v = quadView(r, a, p); if (v) r.view = v; else r.zoomBox(box2(a, p), 0); }); },
  });
  const realtime = () => {
    z.realtime = 'zoom'; z.mode = 'realtime';
    ed.pushView();
    prompt(ed, z, t('Çıkmak için Esc ya da Enter’a basın; yukarı sürükleyin: yakınlaş, aşağı: uzaklaş'), {
      title: T, or: false, onEnter: () => { ed.finishTool(); },
      onPoint: () => {}, // sürükleme editörde (drag 'zoomrt')
    });
  };
  const option = (id) => {
    switch (id) {
      case 'all': case 'extents': done(() => r.zoomExtents()); return true;
      case 'previous': {
        const v = ed.viewStack?.pop();
        if (!v) { ed.app.message?.(t('Önceki görünüm yok.')); ed.finishTool(); return true; }
        r.view = v; r.request?.(); ed.finishTool(); return true;
      }
      case 'window':
        z.mode = 'window';
        prompt(ed, z, t('İlk köşeyi belirtin'), { title: T, onPoint: (p) => { z.pts = [p]; corner2(); } });
        return true;
      case 'center':
        z.mode = 'center';
        prompt(ed, z, t('Merkez noktasını belirtin'), { title: T, onPoint: (p) => { z.pts = [p]; height(); } });
        return true;
      case 'scale':
        z.mode = 'scale';
        prompt(ed, z, t('Ölçek çarpanı girin (nX veya nXP)'), {
          title: T, or: false,
          onText: (s) => { if (scaleText(s)) return true; ed.app.message?.(t('Geçersiz giriş'), true); return true; },
          onPoint: () => { ed.app.message?.(t('Bu istemde nokta kullanılamaz.'), true); },
        });
        return true;
      case 'dynamic': dynamic(); return true;
      case 'object': object(); return true;
      default: return false;
    }
  };
  const height = () => {
    z.mode = 'height';
    const c = z.pts[0];
    const h = regionOf(r)[3] / r.view.s;
    prompt(ed, z, t('Büyütme ya da yükseklik girin'), {
      title: T, default: +h.toPrecision(6), ...(isDecimal(unitsOf(ed.doc)) ? null : { defaultText: uL(ed, h) }),
      onText: (s0) => {
        const s = convertInput(s0, unitsOf(ed.doc), { kind: 'distance' }) ?? s0; // 10'6" (UNITS)
        // yükseklik isteminde nokta beklenmez: "2,5" virgüllü ondalıktır (x,y değil)
        const o = parseZoomInput(s) || parseZoomInput(String(s).trim().replace(',', '.'));
        if (!o?.scale) { ed.app.message?.(t('Geçersiz giriş'), true); return true; }
        const base = /xp\s*$/i.test(s) && r.layout?.active ? r.paperView().s : r.view.s; // nXP: kâğıt birimine göre (MSPACE)
        done(() => { r.view = centerView(r, c, o.rel ? base * o.scale : regionOf(r)[3] / o.scale); });
        return true;
      },
      onEnter: () => { done(() => { r.view = centerView(r, c, r.view.s); }); },
      onPoint: () => { ed.app.message?.(t('Bu istemde nokta kullanılamaz.'), true); },
    });
  };
  // Dinamik: geçerli görünüm büyüklüğünde bir kutu imleci izler; tıklama görünümü oraya taşır (Enter: değişmez)
  const dynamic = () => {
    z.mode = 'dynamic';
    prompt(ed, z, t('Görünüm kutusunun merkezini belirtin'), {
      title: T, or: false,
      onPoint: (p) => done(() => { r.view = centerView(r, p, r.view.s); }),
      onEnter: () => { ed.finishTool(); },
    });
  };
  // Nesne: seçim varsa hemen; yoksa nesne seçilir (tık), Enter ile seçilenlere yakınlaşılır
  const object = () => {
    const box = ed.selectionBox?.();
    if (box) { done(() => r.zoomBox(box)); return; }
    z.mode = 'object';
    prompt(ed, z, t('Nesneleri seçin'), {
      title: T, or: false, inputKind: 'selection', // Ü3.2: W/C/F/P/L… (src/selectobj.js)
      onSelection: (ids) => {
        const b = ids.length ? ed.selectionBox?.(ids) : null;
        if (b) done(() => r.zoomBox(b)); else ed.finishTool();
      },
    });
  };

  z = promptTool(ed, {
    pts: [], mode: null,
    base: () => (z.mode === 'corner' || z.mode === 'window' ? z.pts[0] : null),
    start(tool) { z = tool; main(); },
    preview(ctx, rr, c) {
      if (z.pts.length && (z.mode === 'corner' || z.mode === 'window')) rectPath(linePath, ctx, rr, z.pts[0], c);
      if (z.mode === 'dynamic') {
        const g = regionOf(r), hw = g[2] / 2 / r.view.s, hh = g[3] / 2 / r.view.s;
        rectPath(linePath, ctx, rr, [c[0] - hw * 0.98, c[1] - hh * 0.98], [c[0] + hw * 0.98, c[1] + hh * 0.98]);
      }
    },
  });
  return z;
}

/** -PAN (komut satırı): baz noktası ya da yer değiştirme, ikinci nokta (Enter: ilk nokta yer değiştirmedir) */
export function panClTool(ed, { linePath = () => {} } = {}) {
  const r = ed.r;
  const T = t('KAYDIR');
  let z;
  const shift = (d) => { ed.pushView(); r.view = { ...r.view, cx: r.view.cx - d[0], cy: r.view.cy - d[1] }; r.request?.(); ed.finishTool(); };
  z = promptTool(ed, {
    pts: [],
    base: () => z.pts[0] || null,
    start(tool) {
      z = tool;
      prompt(ed, z, t('Baz noktasını ya da yer değiştirmeyi belirtin'), {
        title: T, or: false,
        onPoint: (p) => {
          z.pts = [p];
          prompt(ed, z, t('İkinci noktayı belirtin'), {
            title: T, defaultText: t('ilk noktayı yer değiştirme olarak kullan'),
            onPoint: (q) => shift([q[0] - p[0], q[1] - p[1]]),
            onEnter: () => shift([p[0], p[1]]),
          });
        },
      });
    },
    preview(ctx, rr, c) { if (z.pts.length) linePath(ctx, rr, [z.pts[0], c]); },
  });
  return z;
}
