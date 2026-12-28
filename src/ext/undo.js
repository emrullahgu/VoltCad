// UNDO seçenekleri (AutoCAD: sayı / Auto / Control / BEgin / End / Mark / Back) ve UNDOMEM (geri alma bellek bütçesi).
// Saf mantık: src/undomem.js. Bu dosya yalnız kayıt yapar; DOM'a / localStorage'a çalışma anında dokunur.
// Çekirdek kancası: editor.js 'undo' durumunda yazılan UNDO komutu (U ve Ctrl+Z değil) 'undoopts' eylemine gider.
import { registerCommand, registerAction, registerTool, registerMenuItem, registerLispInstaller, getHost } from '../ext-api.js';
import '../sidestate.js'; // nesne dışı değişikliklerin geri alınması
import { LispError } from '../lisp.js';
import {
  MB, UNDOMEM_DEFAULT_MB, UNDOMEM_MIN_MB, UNDOMEM_MAX_MB, undoSettings, parseUndoMem, setUndoBudget, formatBytes, undoStats,
  parseUndoOption, parseControlOption, parseOnOff, undoBegin, undoEnd, undoMark, undoBack, undoNumber, hasMark, setUndoControl,
  isGroupOpen, undoCtl,
} from '../undomem.js';
import { t, tn, decimalSep, tc } from '../i18n.js';

// ---------------- Kayıtlar (DOM'suz) ----------------
registerAction('undoopts', (ed) => ed.run('undoprompt')); // editor.js kancası: yazılan UNDO
registerCommand(['GERIAL', 'GERIALMA'], 'undoprompt');
registerTool('undoprompt', (ed) => undoTool(ed));
registerCommand(['UNDOMEM', 'GERIALBELLEK'], 'undomem');
registerTool('undomem', (ed) => undoMemTool(ed));
registerMenuItem({ label: t('Geri alma belleği (UNDOMEM)'), kbd: 'UNDOMEM', run: () => getHost()?.editor.run('undomem') });
registerLispInstaller((lisp, host) => installUndoLisp(lisp, host));

// ---------------- Tercih (tarayıcıda saklanır; AutoCAD'deki kayıt defteri sistem değişkenleri gibi) ----------------
const PREF_KEY = 'voltcad.undomem';
export function loadUndoPrefs(storage = globalThis.localStorage) {
  try {
    const mb = Number(storage?.getItem(PREF_KEY));
    if (mb) setUndoBudget(mb * MB);
  } catch { /* yok say */ }
}
function saveUndoPrefs(storage = globalThis.localStorage) {
  try { storage?.setItem(PREF_KEY, String(Math.round((undoSettings.budget / MB) * 100) / 100)); } catch { /* yok say */ }
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') loadUndoPrefs();

// ---------------- Yardımcılar ----------------
const allDocs = (ed) => { const H = getHost(); return [...new Set([ed?.doc, H?.doc, H?.modelDoc].filter(Boolean))]; };
const mbText = (b) => { const v = b / MB; return (Math.abs(v - Math.round(v)) < 1e-9 ? String(Math.round(v)) : v.toFixed(2).replace('.', decimalSep())); };
export function statusText(doc) {
  const s = undoStats(doc);
  const ctl = s.control === 'NONE' ? t(' · Denetim: YOK (geri alma kapalı)') : s.control === 'ONE' ? t(' · Denetim: TEK adım') : '';
  return t('{steps} adım, {undoBytes} / {budget}{v}{v1}{ctl}', { steps: s.steps, undoBytes: formatBytes(s.undoBytes), budget: formatBytes(s.budget), v: s.evicted ? t(' · bütçe nedeniyle atılan: {evicted}', { evicted: s.evicted }) : '', v1: s.group ? t(' · GRUP AÇIK') : '', ctl });
}
const shortList = (labels) => (labels.length <= 3 ? labels.join(', ') : `${labels.slice(0, 3).join(', ')} … (+${labels.length - 3})`);

// ---------------- UNDO istemi ----------------
export function undoTool(ed) {
  const app = ed.app;
  let mode = 'main'; // main | control | auto | back
  const done = (msg, err = false) => {
    ed.sel?.clear?.(); ed.selectionChanged?.();
    ed.finishTool();
    if (msg) app.message(msg, err);
  };
  const doNumber = (n) => {
    const l = undoNumber(ed.doc, n);
    if (l.length && ed.doc.undoBlocked) app.message(ed.doc.undoBlocked);
    done(l.length ? t('Geri alındı{v}: {l}', { v: l.length > 1 ? tn(' ({n} adım)', l.length) : '', l: shortList(l) }) : ed.doc.undoBlocked || t('Geri alınacak işlem yok'));
  };
  const doBack = () => {
    const r = undoBack(ed.doc);
    done(r.blocked ? r.blocked : r.count ? t('İşarete kadar geri alındı ({count} adım){v}', { count: r.count, v: r.mark ? '' : t(' — işaret yoktu, tümü geri alındı') }) : r.mark ? t('İşarete ulaşıldı (geri alınacak adım yok)') : t('Geri alınacak işlem yok'));
  };
  const tt = {
    prompt: '',
    refresh() {
      if (mode === 'main') tt.prompt = t('UNDO — Geri alınacak işlem sayısı veya [Otomatik(A)/Denetim(C)/Başla(BE)/Bitir(E)/İşaret(M)/Geri(B)] <1>: ({doc})', { doc: statusText(ed.doc) });
      else if (mode === 'control') tt.prompt = t('UNDO Denetim — [Tümü(A)/Hiçbiri(N)/Bir(O)] <Tümü>:');
      else if (mode === 'auto') tt.prompt = t('UNDO Otomatik — [Açık(ON)/Kapalı(OFF)] <{v}>:', { v: undoSettings.auto ? t('Açık') : tc('ayar', 'Kapalı') });
      else tt.prompt = t('UNDO Geri — İşaret yok: HER ŞEY geri alınacak. Tamam mı? [Evet(E)/Hayır(H)] <E>:');
      ed.setPrompt(tt.prompt);
    },
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      if (mode === 'control') {
        const c = parseControlOption(s);
        if (!c) { app.message(t('Geçersiz seçenek — A, N ya da O'), true); return true; }
        applyControl(c); return true;
      }
      if (mode === 'auto') {
        const v = parseOnOff(s);
        if (v == null) { app.message(t('Geçersiz seçenek — ON ya da OFF'), true); return true; }
        undoSettings.auto = v; done(t('UNDO Otomatik {v} — her komut zaten tek geri alma adımıdır', { v: v ? t('açık') : t('kapalı') })); return true;
      }
      if (mode === 'back') {
        const v = parseOnOff(s);
        if (v == null) { app.message(t('Evet (E) ya da Hayır (H)'), true); return true; }
        if (v) doBack(); else done(t('Geri alma iptal edildi'));
        return true;
      }
      const o = parseUndoOption(s);
      if (!o) { app.message(t('Geçersiz seçenek: {s} — sayı ya da A, C, BE, E, M, B', { s }), true); return true; }
      run(o); return true;
    },
    finish() { // Enter: varsayılan
      if (mode === 'main') doNumber(1);
      else if (mode === 'control') applyControl('ALL');
      else if (mode === 'auto') done(t('UNDO Otomatik {v}', { v: undoSettings.auto ? t('açık') : t('kapalı') }));
      else doBack();
    },
  };
  function applyControl(c) {
    if (c === 'COMBINE' || c === 'LAYER') { done(t('Denetim {c}: VoltCAD\'de karşılığı yok', { c }), true); return; }
    setUndoControl(c, ...allDocs(ed));
    done(c === 'NONE' ? t('Geri alma KAPALI (Denetim: Hiçbiri) — geçmiş silindi; açmak için UNDO → C → A')
      : c === 'ONE' ? t('Geri alma tek adım (Denetim: Bir)') : t('Geri alma tam (Denetim: Tümü)'));
  }
  function run(o) {
    switch (o.kind) {
      case 'number': doNumber(o.n); return;
      case 'begin': { const was = isGroupOpen(ed.doc); undoBegin(ed.doc); done(t('Geri alma grubu başladı{v} — UNDO → E ile kapatın; aradaki işlemler tek adımda geri alınır', { v: was ? t(' (önceki grup kapatıldı)') : '' })); return; }
      case 'end': { if (!isGroupOpen(ed.doc)) { done(t('Açık geri alma grubu yok')); return; } const op = undoEnd(ed.doc); done(op ? t('Geri alma grubu kapandı: {label}', { label: op.label }) : t('Geri alma grubu kapandı (işlem yok)')); return; }
      case 'mark': undoMark(ed.doc); done(t('Geri alma işareti konuldu — UNDO → B ile buraya dönülür')); return;
      case 'back': if (hasMark(ed.doc) || !ed.doc.undoStack.length) doBack(); else { mode = 'back'; tt.refresh(); } return;
      case 'control': mode = 'control'; tt.refresh(); return;
      case 'auto': mode = 'auto'; tt.refresh(); return;
      default: done();
    }
  }
  tt.refresh();
  return tt;
}

// ---------------- UNDOMEM istemi ----------------
export function undoMemTool(ed) {
  const app = ed.app;
  const tt = {
    prompt: '',
    refresh() {
      tt.prompt = t('UNDOMEM — Geri alma bellek bütçesi, MB ({UNDOMEM_MIN_MB}–{UNDOMEM_MAX_MB}; ör. 512, 1GB) <{budget}>: ({doc})', { UNDOMEM_MIN_MB, UNDOMEM_MAX_MB, budget: mbText(undoSettings.budget), doc: statusText(ed.doc) });
      ed.setPrompt(tt.prompt);
    },
    onPoint() { /* nokta beklenmiyor */ },
    onValue(s) {
      const b = parseUndoMem(s);
      if (b == null) { app.message(t('Geçersiz değer: {s} — {UNDOMEM_MIN_MB} MB ile {UNDOMEM_MAX_MB} MB arası (varsayılan {UNDOMEM_DEFAULT_MB})', { s, UNDOMEM_MIN_MB, UNDOMEM_MAX_MB, UNDOMEM_DEFAULT_MB }), true); return true; }
      const before = undoStats(ed.doc).steps;
      setUndoBudget(b, ...allDocs(ed));
      saveUndoPrefs();
      const dropped = before - undoStats(ed.doc).steps;
      ed.finishTool();
      app.message(`UNDOMEM = ${mbText(undoSettings.budget)} MB${dropped > 0 ? t(' — en eski {dropped} adım atıldı', { dropped }) : ''} (${statusText(ed.doc)})`);
      return true;
    },
    finish() { ed.finishTool(); app.message(`UNDOMEM = ${mbText(undoSettings.budget)} MB (${statusText(ed.doc)})`); },
  };
  tt.refresh();
  return tt;
}

// ---------------- LISP: (getvar "UNDOMEM") / (setvar "UNDOMEM" 512) / (getvar "UNDOCTL") ----------------
export function installUndoLisp(lisp, host) {
  const find = (n) => { for (const [k, v] of lisp.globals) if (k?.name === n) return v; return null; };
  const get = find('GETVAR'), set = find('SETVAR');
  if (typeof get !== 'function' || typeof set !== 'function') return;
  const key = (a) => String(a?.[0] ?? '').toUpperCase();
  lisp.def('GETVAR', (a) => {
    const k = key(a);
    if (k === 'UNDOMEM') return BigInt(Math.max(1, Math.round(undoSettings.budget / MB)));
    if (k === 'UNDOCTL') return BigInt(undoCtl(host?.doc));
    return get(a);
  });
  lisp.def('SETVAR', (a) => {
    const k = key(a);
    if (k === 'UNDOMEM') {
      const b = parseUndoMem(a[1]);
      if (b == null) throw new LispError(t('UNDOMEM: {UNDOMEM_MIN_MB}–{UNDOMEM_MAX_MB} MB arası değer bekleniyordu', { UNDOMEM_MIN_MB, UNDOMEM_MAX_MB }));
      setUndoBudget(b, host?.doc);
      saveUndoPrefs();
      return a[1];
    }
    if (k === 'UNDOCTL') throw new LispError(t('UNDOCTL salt okunur (UNDO → Denetim kullanın)'));
    return set(a);
  });
}
