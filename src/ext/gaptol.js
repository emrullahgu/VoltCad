// Boşluk toleransı (HPGAPTOL) ve sistem değişkeni köprüsü.
//   HPGAPTOL            komut satırında yazın → yeni değer (0 = boşluk kapatılmaz, AutoCAD varsayılanı; en çok 5000)
//   SETVAR / SISDEG     değişken adı → değer; "?" ya da joker desen (HP*, ~USER*) kayıtlı değişkenleri listeler (src/sysvars.js)
//   LISP                (getvar "HPGAPTOL") / (setvar "HPGAPTOL" 0.5) — kayıtlı tüm değişkenler için
//   HATCH (H/BH)        iç nokta isteminde T = boşluk toleransı (T0,5 gibi doğrudan değer de olur)
//   BO, ışık yerleşimi, iç noktadan alan: aynı HPGAPTOL değeri; bölge ekranda tam görünmese de bulunur.
// Saf hesap: src/gaptol.js (ezdxf edgeminer fikri, MIT). Değer tarayıcıda saklanır (AutoCAD'de de çizime değil kullanıcı
// ayarlarına yazılır).
import { registerCommand, registerTool, registerSysvar, getSysvar, setSysvar, registerToolOption, registerRingFinder, registerLispInstaller, registry } from '../ext-api.js';
import { normalizeGapTol, parseGapTolOption, pickRegion, HPGAPTOL_MAX } from '../gaptol.js';
import { sym, LispError } from '../lisp.js';
import { sysvarListText, isPattern } from '../sysvars.js';

const PREF_KEY = 'voltcad.hpgaptol';
const fmtNum = (v) => (+(+v).toFixed(6)).toLocaleString('tr-TR', { maximumFractionDigits: 6 });

function loadTol() {
  try { const s = globalThis.localStorage?.getItem(PREF_KEY); if (s != null) return normalizeGapTol(s); } catch { /* yok say */ }
  return 0;
}

registerSysvar('HPGAPTOL', {
  init: loadTol(), type: 'real',
  desc: `Tarama/sınır boşluk toleransı (çizim birimi, 0–${HPGAPTOL_MAX}); 0: yalnız tam kapalı bölgeler`,
  normalize: normalizeGapTol,
  onChange: (v) => { try { globalThis.localStorage?.setItem(PREF_KEY, String(v)); } catch { /* yok say */ } },
});

/** Kullanıcıya gösterilecek değer metni */
export const sysvarText = (name) => { const s = registry.sysvars[name]; if (!s) return '?'; const v = s.value; return s.type === 'string' ? `"${v}"` : Array.isArray(v) ? v.map(fmtNum).join('; ') : fmtNum(v); };

// ---------------- SETVAR / değişken adı komutu ----------------
registerCommand(['SETVAR', 'SISDEG', 'SISTEMDEGISKENI'], 'setvar');
registerCommand(['HPGAPTOL'], 'hpgaptol');
registerTool('setvar', (ed) => sysvarTool(ed, null));
registerTool('hpgaptol', (ed) => sysvarTool(ed, 'HPGAPTOL'));

/** SETVAR aracı: name null ise önce ad sorulur */
export function sysvarTool(ed, name) {
  const msg = (s, err = false) => ed.app?.message?.(s, err);
  const t = {
    prompt: '',
    name0: name,
    ask() {
      t.prompt = t.name0
        ? `${t.name0} için yeni değer girin <${sysvarText(t.name0)}>:`
        : t.listMode ? 'Listelenecek değişken(ler)i girin <*>:' : 'SETVAR — Değişken adını girin veya [?]:';
      ed.setPrompt(t.prompt);
    },
    onValue(s) {
      const v = s.trim();
      if (!t.name0) {
        if (v === '?' && !t.listMode) { t.listMode = true; t.ask(); return true; }
        if (t.listMode || isPattern(v)) { t.list(v || '*'); return true; }
        const k = v.toUpperCase();
        if (!registry.sysvars[k]) { msg(`Bilinmeyen değişken: ${v}`, true); return true; }
        t.name0 = k; t.ask(); return true;
      }
      try {
        setSysvar(t.name0, v);
        ed.finishTool(`${t.name0} = ${sysvarText(t.name0)}`);
        return true;
      } catch (err) { msg(err.message, true); return true; }
    },
    /** Desene uyan değişkenleri listeler (metin penceresi; yoksa durum satırı) ve aracı bitirir */
    list(pattern) {
      const text = sysvarListText(pattern);
      ed.finishTool();
      if (ed.app?.showText) ed.app.showText(`SETVAR — sistem değişkenleri (${pattern})`, text); else msg(text.split('\n').slice(0, 12).join('  |  '));
    },
    finish() { if (t.listMode && !t.name0) { t.list('*'); return; } ed.finishTool(t.name0 ? `${t.name0} = ${sysvarText(t.name0)} (değişmedi)` : undefined); },
  };
  t.ask();
  return t;
}

// ---------------- LISP getvar/setvar köprüsü ----------------
registerLispInstaller((lisp) => {
  const G = lisp.globals.get(sym('GETVAR')), S = lisp.globals.get(sym('SETVAR'));
  const key = (n) => String(n ?? '').toUpperCase();
  lisp.def('GETVAR', (a, ip) => {
    const k = key(a[0]);
    const s = registry.sysvars[k];
    if (s && !s.get) return s.type === 'int' ? BigInt(Math.round(s.value)) : s.value; // erişimcili (CLAYER…) yerleşikler: lisp.js kendi bağlamıyla okur
    return G ? G(a, ip) : null;
  });
  lisp.def('SETVAR', (a, ip) => {
    const k = key(a[0]);
    if (registry.sysvars[k] && !registry.sysvars[k].get) {
      try { setSysvar(k, typeof a[1] === 'bigint' ? Number(a[1]) : a[1]); } catch (err) { throw new LispError(err.message); }
      return a[1];
    }
    return S ? S(a, ip) : a[1];
  });
});

// ---------------- HATCH iç nokta isteminde T seçeneği ----------------
const hatchHint = () => ` · T=boşluk toleransı (${fmtNum(getSysvar('HPGAPTOL', 0))})`;

/**
 * Araç seçeneği işleyicisi (BO ve HATCH ortak): "T" → değer istemi, "T0,5" → doğrudan.
 * state: araç üzerinde {askTol} bayrağı tutulur. Döner: girdi işlendiyse true.
 */
export function gapTolOption(ed, s, tool, restorePrompt) {
  const msg = (m, err = false) => ed.app?.message?.(m, err);
  if (tool._askTol) {
    if (!s.trim()) { tool._askTol = false; restorePrompt(); return true; }
    try {
      const v = setSysvar('HPGAPTOL', s);
      tool._askTol = false;
      msg(`HPGAPTOL = ${fmtNum(v)}${v > 0 ? ' — bu boyuta kadar açıklıklar köprülenir' : ' — yalnız tam kapalı bölgeler'}`);
      restorePrompt();
    } catch (err) { msg(err.message, true); }
    return true;
  }
  const o = parseGapTolOption(s);
  if (!o) return false;
  if (o.error) { msg(o.error, true); return true; }
  if (o.ask) {
    tool._askTol = true;
    ed.setPrompt(`Boşluk toleransı (HPGAPTOL) girin <${fmtNum(getSysvar('HPGAPTOL', 0))}>:`);
    return true;
  }
  setSysvar('HPGAPTOL', o.value);
  msg(`HPGAPTOL = ${fmtNum(o.value)}`);
  restorePrompt();
  return true;
}

/**
 * Boşluk toleransı alt isteminde Enter (boş girdi): AutoCAD <varsayılan> kuralı — değer korunur, istem geri gelir.
 * Editor.input boş girdiyi onValue'ya değil enter() → tool.finish()'e gönderdiğinden araçlar finish başında bunu çağırır.
 * Döner: alt istem açıktı ve kapatıldıysa true (araç bitirilmemeli).
 */
export function gapTolEnter(tool, restorePrompt) {
  if (!tool?._askTol) return false;
  tool._askTol = false;
  restorePrompt();
  return true;
}

registerToolOption('hatch', {
  hint: () => hatchHint(),
  onValue(ed, s, tool) {
    if (!tool._askTol) tool._basePrompt = (tool.prompt || '').replace(/ · T=boşluk toleransı \([^)]*\)$/, '');
    return gapTolOption(ed, s, tool, () => ed.setPrompt(tool._basePrompt + hatchHint()));
  },
  onEnter: (ed, tool) => gapTolEnter(tool, () => ed.setPrompt(tool._basePrompt + hatchHint())),
});

// ---------------- iç noktadan halka (HATCH, ışık, alan) ----------------
registerRingFinder((ed, p, kind) => {
  const tol = getSysvar('HPGAPTOL', 0);
  const view = ed.r?.viewRect?.() || ed.doc.extents?.(false);
  const reg = pickRegion(ed.doc, p[0], p[1], view, { gapTol: tol, mode: 'ring' });
  if (!reg || reg.tooMany) return null;
  const n = reg.bridges?.length || 0;
  if (n || reg.expanded) ed.app?.message?.(`${kind === 'hatch' ? 'Tarama sınırı' : 'Sınır'} bulundu${n ? ` — ${n} boşluk köprülendi (HPGAPTOL = ${fmtNum(tol)})` : ''}${reg.expanded ? ' — bölge ekran dışına taşıyor, tüm sınır kullanıldı' : ''}`);
  return reg.outer;
});
