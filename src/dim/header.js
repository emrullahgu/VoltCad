// Ölçü değişkenlerinin çizim başlığı ($DIM…) ve sistem değişkeni (DIMSCALE, DIMTXT … SETVAR / LISP) tarafı.
// AutoCAD: başlık "geçerli stil + geçersiz kılmaları"dır; değişkene değer vermek geçerli stile geçersiz kılma ekler.
// Belge: docs/features/dimstyle.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { registerSysvar } from '../ext-api.js';
import { DXF2004_TEMPLATE } from '../dxf-template.js';
import { dxfHeaderNumbers } from '../sysvars.js';
import { DS_VARS, VAR_NAMES, DXF_CODES, STANDARD, dsState, effectiveStyle, findName, normVar, normalizeOverrides, normalizeStyle, setOverride, fromLegacy, propsFromStyle, dimStyleRecords, dimStylePairs, hasOverrides } from '../dimstyle.js';
import { REF_TABLE, fromFile, toFile } from './vars.js';
import { dimRefHandle, DIM_HEADER_VARS } from './dxfref.js';
import { t, parseNum } from '../i18n.js';

const near = (a, b) => (typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 1e-8 * Math.max(1, Math.abs(a), Math.abs(b)) : a === b);
let tplVars = null;
const templateVars = () => (tplVars ||= dxfHeaderNumbers(DXF2004_TEMPLATE, DIM_HEADER_VARS));
const isAuto = (k, v) => (DS_VARS[k].auto && v === 0) || (k === 'DIMDEC' && v < 0) || (k === 'DIMDLI' && v === 0);

/** Başlık değişkenleri → geçerli stilin geçersiz kılmaları. Başlığı şablondaki gibi kalmış dosyada (eski VoltCAD, ezdxf) yoktur */
export function headerOverrides(state, vars) {
  const st = state?.tbl?.[findName(state.tbl, state.cur)], tpl = templateVars(), out = {};
  if (!st || Object.keys(vars).length < 5 || Object.entries(vars).every(([k, v]) => tpl[k] === undefined || near(v, tpl[k]))) return out;
  for (const k of DIM_HEADER_VARS) {
    if (vars[k] === undefined || (k === 'DIMSCALE' && !(vars[k] > 0))) continue; // DIMSCALE 0: pafta ölçeği
    const v = normVar(k, k === 'DIMDSEP' ? String.fromCharCode(vars[k]) : fromFile(k, vars[k]));
    if (v !== undefined && !near(v, isAuto(k, st[k]) ? tpl[k] : st[k])) out[k] = v;
  }
  return out;
}

/** DXF sonlandırıcı (en son): $DIM… değerleri yazılan DIMSTYLE kaydından, geçersiz kılınanlar geçerli değerlerden */
export function dimHeaderFinalize(w, h0) {
  const { doc, P } = w;
  if (!doc?._dimStyles || !w.tableRange) return;
  const s = dsState(doc), up = (x) => String(x).trim().toUpperCase(), { s: a, e: b } = w.tableRange('DIMSTYLE');
  if (a < 0) return;
  const names = new Set([up(s.cur), up(w.enc(s.cur))]), val = new Map();
  for (let i = a + 1; i < b && !val.size; i++) {
    if (P[i][0] !== 0 || P[i][1] !== 'DIMSTYLE') continue;
    let j = i + 1; while (P[j][0] !== 0) j++;
    const r = P.slice(i, j);
    if (names.has(up(r.find((p) => p[0] === 2)?.[1] ?? ''))) for (const [c, v] of r) if (c < 1000 && !val.has(c)) val.set(c, v);
  }
  if (!val.size) return;
  if (hasOverrides(doc)) {
    const opts = { num: (v) => w.num(v), enc: (x) => w.enc(x), ref: (k, n) => dimRefHandle(w, k, n) };
    const pairs = (st) => new Map((dimStyleRecords({ units: doc.units, _dimStyles: { tbl: { X: st }, cur: 'X', ovr: {} } }, { h0 }).filter((r) => r.name === 'X')).flatMap((r) => dimStylePairs(r, [[2, '']], opts)));
    const base = pairs(s.tbl[s.cur]), eff = pairs(effectiveStyle(doc));
    for (const c of new Set([...base.keys(), ...eff.keys()])) if (c !== 2 && base.get(c) !== eff.get(c)) val.set(c, eff.get(c) ?? '0');
  }
  const nameOf = (table, h) => {
    const R = w.tableRange(table);
    for (let i = R.s + 1; i < R.e; i++) if (P[i][0] === 5 && P[i][1] === h) { for (let q = i + 1; P[q][0] !== 0; q++) if (P[q][0] === 2) return P[q][1]; }
    return '';
  };
  for (const [k, c] of Object.entries(DXF_CODES)) {
    const i = P.findIndex((p) => p[0] === 9 && p[1] === `$${k}`);
    if (i < 0 || P[i + 1]?.[0] === 9) continue;
    if (REF_TABLE[k]) { const n = val.has(c) ? nameOf(REF_TABLE[k], val.get(c)) : ''; if (n || k !== 'DIMTXSTY') P[i + 1][1] = n; } else if (val.has(c)) P[i + 1][1] = val.get(c);
  }
}

const TYPE = { num: 'real', int: 'int', bool: 'int', lw: 'int', color: 'int' };
/** DIMSCALE, DIMTXT, DIMDEC … sistem değişkenleri. o: {doc, legacy, ensure, h0} uygulama erişimcileri */
export function registerDimSysvars(o) {
  const style = () => { const d = o.doc(); return d?._dimStyles ? effectiveStyle(d) : normalizeStyle(fromLegacy(o.legacy() || {}), STANDARD); };
  /** Otomatik (0 / −1) değerlerin yerine çizimde kullanılan değer verilir (LISP hesapları 0 ile yapılmasın) */
  const value = (k) => {
    const st = style();
    if (!isAuto(k, st[k])) return typeof st[k] === 'number' ? toFile(k, st[k]) : st[k];
    const sc = st.DIMSCALE || 1, p = propsFromStyle({ ...st, DIMSCALE: 1 }, { h0: o.h0() / sc, units: o.doc()?.units ?? 4 }), h = p._dimTxt;
    return { DIMTXT: h, DIMASZ: p._dimAsz, DIMEXO: h * 0.25, DIMEXE: h * 0.5, DIMGAP: h * 0.25, DIMDEC: p._prec, DIMDLI: h * 1.5 }[k];
  };
  for (const k of VAR_NAMES) {
    const d = DS_VARS[k], type = TYPE[d.kind] || 'string';
    registerSysvar(k, {
      type, default: d.def, desc: d.label,
      normalize: (v) => {
        const s = String(v ?? '').trim();
        const x = type === 'string' ? (s === '.' && d.kind !== 'sep' ? '' : s) : typeof v === 'string' ? (d.kind === 'color' ? s : /^(on|a[cç]ık)$/i.test(s) ? 1 : /^(off|kapal[ıi])$/i.test(s) ? 0 : parseNum(s)) : Number(v);
        const n = normalizeOverrides({ [k]: x })[k];
        if (n === undefined) throw new Error(t('Geçersiz değer: {s}', { s }));
        return n;
      },
      get: () => value(k),
      set: (v) => { const doc = o.doc(); if (!doc) return; o.ensure(doc);
        if (k === 'DIMSCALE' && !effectiveStyle(doc).DIMTXT && v !== effectiveStyle(doc).DIMSCALE) setOverride(doc, 'DIMTXT', value('DIMTXT')); // otomatik boy ölçekten etkilenmez: önce somutlaşır
        setOverride(doc, k, v); doc.dirty = true; },
    });
  }
  registerSysvar('DIMSTYLE', { type: 'string', readOnly: true, desc: t('Geçerli ölçü stili'), get: () => { const d = o.doc(); return d?._dimStyles ? dsState(d).cur : STANDARD; } });
}
