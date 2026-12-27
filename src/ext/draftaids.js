// Ü1.8: çizim yardımcısı komutları — SNAP (F9), GRID (F7), ORTHO (F8) AutoCAD istem ve seçenekleriyle.
// Değerler sistem değişkenleriyle (SNAPMODE, SNAPUNIT, SNAPTYPE, GRIDMODE, GRIDUNIT, ORTHOMODE) doğrulanıp atanır;
// durum düğmeleri ve tercihler app.onDraftingChange ile yenilenir. Seçenek çözümü saf: src/tracking.js.
import { registerCommand, registerAction } from '../ext-api.js';
import { SYSVARS } from '../sysvars.js';
import { parseOnOff, parseSnapGridOpt, parseSnapType, parseSnapStyle } from '../tracking.js';
import { t, decimalSep } from '../i18n.js';

registerCommand(['SNAP', 'SN', 'ADIMYAKALAMA'], 'snapcmd');
registerAction('snapcmd', (ed) => snapCmd(ed));
registerCommand(['GRID', 'IZGARA'], 'gridcmd');
registerAction('gridcmd', (ed) => gridCmd(ed));
registerCommand(['ORTHO', 'DIKMOD'], 'orthocmd');
registerAction('orthocmd', (ed) => orthoCmd(ed));

const ctxOf = (ed) => ({ editor: ed, app: ed.app, doc: ed.doc });
const fmtN = (v) => String(+(+v).toFixed(6)).replace('.', decimalSep());
const sv = (ed, n, v) => SYSVARS.set(n, v, { ctx: ctxOf(ed), source: 'command' });
const gv = (ed, n) => SYSVARS.get(n, ctxOf(ed));
async function ask(ed, prompt) { try { return await ed.ask('string', prompt); } catch { return null; } } // Esc → null
const num = (s) => { const n = Number(String(s ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? n : NaN; };

/** Yatay / düşey aralık soruları (En-boy seçeneği); Enter varsayılanı korur */
async function askAspect(ed, cur, positive) {
  const out = [cur[0], cur[1]];
  for (const [i, p] of [[0, t('Yatay aralığı belirtin <{v}>:', { v: fmtN(cur[0]) })], [1, t('Düşey aralığı belirtin <{v}>:', { v: fmtN(cur[1]) })]]) {
    const s = await ask(ed, p);
    if (s == null) return null;
    if (!String(s).trim()) continue;
    const n = num(s);
    if (!(positive ? n > 0 : n >= 0)) { ed.app.message(t('Geçersiz aralık: {s}', { s }), true); return null; }
    out[i] = n;
  }
  return out;
}

/** SNAP: aralık ya da [AÇ (ON)/KAPAT (OFF)/En-boy (A)/Tür (T)] */
async function snapCmd(ed) {
  const u = gv(ed, 'SNAPUNIT') || [10, 10];
  const s = await ask(ed, t('SNAP — Yakalama aralığını belirtin veya [AÇ (ON) / KAPAT (OFF) / En-boy (A) / Stil (S) / Tür (T)] <{v}>:', { v: fmtN(u[0]) }));
  if (s == null || !String(s).trim()) return;
  const o = parseSnapGridOpt(s, 'SNAP');
  try {
    if (o.kind === 'on' || o.kind === 'off') { sv(ed, 'SNAPMODE', o.kind === 'on' ? 1 : 0); ed.app.message(o.kind === 'on' ? t('Yakalama açık') : t('Yakalama kapalı')); return; }
    if (o.kind === 'spacing') { sv(ed, 'SNAPUNIT', [o.value, o.value]); sv(ed, 'SNAPMODE', 1); ed.app.message(t('Yakalama aralığı {v}', { v: fmtN(o.value) })); return; }
    if (o.kind === 'aspect') { const a = await askAspect(ed, u, true); if (a) { sv(ed, 'SNAPUNIT', a); sv(ed, 'SNAPMODE', 1); ed.app.message(t('Yakalama aralığı {x} × {y}', { x: fmtN(a[0]), y: fmtN(a[1]) })); } return; }
    if (o.kind === 'type') {
      const cur = gv(ed, 'SNAPTYPE') === 1;
      const r = await ask(ed, t('Yakalama türünü girin [Polar (P) / Izgara (G)] <{v}>:', { v: cur ? 'Polar' : t('Izgara') }));
      if (r == null || !String(r).trim()) return;
      const ty = parseSnapType(r);
      if (ty == null) { ed.app.message(t('Polar (P) ya da Izgara (G) bekleniyordu'), true); return; }
      sv(ed, 'SNAPTYPE', ty);
      ed.app.message(ty ? t('Yakalama türü: PolarSnap') : t('Yakalama türü: ızgara'));
      return;
    }
    if (o.kind === 'style') { // r6
      const r = await ask(ed, t('Yakalama stilini girin [Standart (S) / İzometrik (I)] <{v}>:', { v: gv(ed, 'SNAPSTYL') === 1 ? t('İzometrik') : t('Standart') }));
      if (r == null || !String(r).trim()) return;
      const y = parseSnapStyle(r);
      if (y == null) { ed.app.message(t('Geçersiz giriş: {input}', { input: r }), true); return; }
      const v = await ask(ed, t('Düşey aralığı belirtin <{v}>:', { v: fmtN(u[1]) }));
      if (v == null) return;
      const n = String(v).trim() ? num(v) : u[1];
      if (!(n > 0)) { ed.app.message(t('Geçersiz aralık: {s}', { s: v }), true); return; }
      sv(ed, 'SNAPUNIT', y ? [n, n] : [u[0], n]); sv(ed, 'SNAPSTYL', y); sv(ed, 'SNAPMODE', 1);
      ed.app.message(y ? t('Yakalama stili: izometrik (düzlem: F5)') : t('Yakalama stili: standart'));
      return;
    }
    if (o.kind === 'unsupported') { ed.app.message(t('Bu seçenek desteklenmiyor'), true); return; }
    ed.app.message(t('Geçersiz yakalama seçeneği: {s}', { s }), true);
  } catch (err) { ed.app.message(err.message, true); }
}

/** GRID: aralık(X) ya da [AÇ (ON)/KAPAT (OFF)/Yakalama (S)/En-boy (A)] */
async function gridCmd(ed) {
  const g = gv(ed, 'GRIDUNIT') || [10, 10];
  const s = await ask(ed, t('GRID — Izgara aralığını (X) belirtin veya [AÇ (ON) / KAPAT (OFF) / Yakalama (S) / En-boy (A)] <{v}>:', { v: fmtN(g[0]) }));
  if (s == null || !String(s).trim()) return;
  const o = parseSnapGridOpt(s, 'GRID');
  try {
    if (o.kind === 'on' || o.kind === 'off') { sv(ed, 'GRIDMODE', o.kind === 'on' ? 1 : 0); ed.app.message(o.kind === 'on' ? t('Izgara açık') : t('Izgara kapalı')); return; }
    if (o.kind === 'spacing') {
      const su = gv(ed, 'SNAPUNIT') || [10, 10];
      const v = o.times != null ? [su[0] * o.times, su[1] * o.times] : [o.value, o.value];
      sv(ed, 'GRIDUNIT', v); sv(ed, 'GRIDMODE', 1);
      ed.app.message(v[0] ? t('Izgara aralığı {v}', { v: fmtN(v[0]) }) : t('Izgara yakalama aralığını izler'));
      return;
    }
    if (o.kind === 'snap') { sv(ed, 'GRIDUNIT', [0, 0]); sv(ed, 'GRIDMODE', 1); ed.app.message(t('Izgara yakalama aralığını izler')); return; }
    if (o.kind === 'aspect') { const a = await askAspect(ed, g, false); if (a) { sv(ed, 'GRIDUNIT', a); sv(ed, 'GRIDMODE', 1); } return; }
    if (o.kind === 'unsupported') { ed.app.message(t('Bu seçenek desteklenmiyor (ızgara her zaman uyarlamalı, ana çizgi her 5 aralıkta)'), true); return; }
    ed.app.message(t('Geçersiz ızgara seçeneği: {s}', { s }), true);
  } catch (err) { ed.app.message(err.message, true); }
}

/** ORTHO: [AÇ (ON)/KAPAT (OFF)] — açılınca Polar kapanır (ORTHOMODE) */
async function orthoCmd(ed) {
  const s = await ask(ed, t('ORTHO — Kip girin [AÇ (ON) / KAPAT (OFF)] <{v}>:', { v: ed.ortho ? t('AÇ') : t('KAPAT') }));
  if (s == null || !String(s).trim()) return;
  const on = parseOnOff(s);
  if (on == null) { ed.app.message(t('AÇ (ON) ya da KAPAT (OFF) bekleniyordu'), true); return; }
  sv(ed, 'ORTHOMODE', on ? 1 : 0);
  ed.app.message(on ? t('ORTHO açık') : t('ORTHO kapalı'));
}

export const __draftaids = { snapCmd, gridCmd, orthoCmd };
