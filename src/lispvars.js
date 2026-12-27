// AutoLISP rutinlerinin getvar / setvar ile kullandığı, VoltCAD'in SYSVARS tablosunda ayrı kaydı olmayan değişkenler.
// Çoğu rutin bunları kaydedip geri yükler (CMDECHO, ATTREQ, EXPERT …); değer oturum boyunca saklanır. Etkisi olanlar:
// LUNITS, LUPREC, AUNITS, AUPREC, DIMZIN (rtos/angtos), ATTREQ (INSERT). Ayrıntı: docs/features/autolisp.md
// init BigInt → tam sayı, Number → gerçek, dize → STR. get(ctx) canlı değer; set(v, ctx).
import { setOverride, dsState } from './dimstyle.js';
import { isImperial } from './units.js';

// Ölçü değişkeni: çizimin ölçü stili tablosu varsa geçerli stilin geçersiz kılmasıdır (AutoCAD gibi yalnız yeni ölçülere uygulanır); stildeki değere
// dönülünce geçersiz kılma kalkar. Otomatik (0) yazı / ok boyu def okunur: rutin okuduğunu geri yazınca otomatik kalır, ölçüler küçülmez.
// Tablo yoksa (yazı boyu kullanıcı tercihidir, ölçekle çarpılmaz) değer yalnız oturumda saklanır.
const dimv = (k, def) => ({
  init: def,
  get: (c) => { const s = c.doc?._dimStyles, v = s ? { ...(s.tbl?.[s.cur] || {}), ...(s.ovr || {}) }[k] : null; return typeof v === 'number' ? v || def : c.lisp?.sysvars.get(k) ?? def; },
  set: (v, c) => {
    const s = c.doc?._dimStyles;
    if (!s || !(v > 0)) { c.lisp.sysvars.set(k, v); return; }
    setOverride(c.doc, k, v === def && !dsState(c.doc).tbl[s.cur][k] ? null : v); c.doc.dirty = true;
  },
});
const julian = (d) => d.getTime() / 86400000 + 2440588; // AutoCAD Jülyen günü: tam sayı yerel gece yarısında değişir (kesir = günün geçen kısmı)
const local = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000); };
const view = (c) => c.app?.renderer?.view;

export const LISP_VARS = {
  CMDECHO: { init: 1n }, ATTREQ: { init: 1n }, ATTDIA: { init: 0n }, ATTMODE: { init: 1n }, EXPERT: { init: 0n }, HIGHLIGHT: { init: 1n }, BLIPMODE: { init: 0n }, MENUECHO: { init: 0n }, NOMUTT: { init: 0n }, CMDDIA: { init: 1n },
  LUNITS: { init: 2n }, LUPREC: { init: 4n }, AUNITS: { init: 0n }, AUPREC: { init: 0n }, ANGBASE: { init: 0 }, ANGDIR: { init: 0n }, UNITMODE: { init: 0n }, DIMZIN: { init: 0n },
  PDMODE: { init: 0n }, PDSIZE: { init: 0 }, PLINEWID: { init: 0 }, PLINETYPE: { init: 2n }, PLINEGEN: { init: 0n }, FILLETRAD: { init: 0 }, CHAMFERA: { init: 0 }, CHAMFERB: { init: 0 }, OFFSETDIST: { init: 1 }, POLYSIDES: { init: 4n }, CIRCLERAD: { init: 0 }, TRIMMODE: { init: 1n }, EDGEMODE: { init: 0n }, PROJMODE: { init: 1n }, MIRRTEXT: { init: 0n }, EXPLMODE: { init: 1n }, DRAGMODE: { init: 2n }, COPYMODE: { init: 0n },
  ELEVATION: { init: 0 }, THICKNESS: { init: 0 }, PICKBOX: { init: 5n }, PICKADD: { init: 2n }, PICKAUTO: { init: 5n }, REGENMODE: { init: 1n }, GRIPS: { init: 2n }, CELTYPE: { init: 'ByLayer' }, INSNAME: { init: '' }, HPNAME: { init: 'ANSI31' }, HPSCALE: { init: 1 }, HPANG: { init: 0 }, TEXTSTYLE: { init: 'Standard' }, DIMSTYLE: { init: 'Standard', get: (c) => c.doc?._dimStyles?.cur || 'Standard', readOnly: true },
  DIMSCALE: dimv('DIMSCALE', 1), DIMTXT: dimv('DIMTXT', 2.5), DIMASZ: dimv('DIMASZ', 2.5),
  MEASUREMENT: { init: 1n, get: (c) => (isImperial(c.doc?.units) ? 0n : 1n), readOnly: true },
  LIMMIN: { init: [0, 0], readOnly: true }, LIMMAX: { init: [420, 297], readOnly: true },
  TILEMODE: { init: 1n, get: (c) => (c.app?.inLayout ? 0n : 1n), readOnly: true }, CVPORT: { init: 2n, get: (c) => (c.app?.inLayout ? 1n : 2n), readOnly: true },
  CTAB: { init: 'Model', get: (c) => (c.app?.inLayout ? c.doc?.layouts?.[c.app.layoutIndex]?.name || 'Model' : 'Model'), readOnly: true },
  VIEWSIZE: { init: 1, readOnly: true, get: (c) => { const v = view(c), h = c.app?.renderer?.canvas?.clientHeight || c.app?.renderer?.h || 800; return v?.s ? h / v.s : 1; } },
  SCREENSIZE: { init: [1200, 800], readOnly: true, get: (c) => { const k = c.app?.renderer?.canvas; return [k?.clientWidth || 1200, k?.clientHeight || 800]; } },
  WORLDUCS: { init: 1n, readOnly: true, get: (c) => { const u = c.editor?.ucs; return !u || (!u.a && !u.o?.[0] && !u.o?.[1]) ? 1n : 0n; } }, UCSNAME: { init: '', readOnly: true }, UCSORG: { init: [0, 0, 0], readOnly: true },
  DATE: { init: 0, readOnly: true, get: () => julian(local()) }, MILLISECS: { init: 0n, readOnly: true, get: () => BigInt(Date.now() % 2147483648) }, TDUPDATE: { init: 0, readOnly: true, get: () => julian(local()) },
  CMDACTIVE: { init: 0n, readOnly: true, get: (c) => (c.host?.commandActive?.() ? 1n : 0n) }, CMDNAMES: { init: '', readOnly: true, get: (c) => c.host?.commandName?.() || '' },
  ERRNO: { init: 0n }, TEMPPREFIX: { init: '', readOnly: true }, ROAMABLEROOTPREFIX: { init: '', readOnly: true }, LOCALE: { init: 'TRK', readOnly: true }, SYSCODEPAGE: { init: 'ANSI_1254', readOnly: true }, PLATFORM: { init: 'VoltCAD', readOnly: true }, PROGRAM: { init: 'voltcad', readOnly: true },
};
