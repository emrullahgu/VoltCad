// MLEADER arayüzü: stil penceresi (MLEADERSTYLE), yerinde yazı düzenleyicisi, özellik paleti alanları.
// Komutlar: src/ext/annot.js · saf mantık: src/mleader.js · belge: docs/features/annot.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { getHost, getSysvar, setSysvar } from '../ext-api.js';
import { registerEntityProps } from '../props/registry.js';
import {
  styleTable, normalizeStyle, cleanStyleName, BALLOON_BLOCK, BUILTIN_STYLES, ATTACH_TYPES, isNativeML, canNativize, nativizeMLeader, layoutMLeader, restyleMLeader, getStyle, isMLeader, mlStyleName,
} from '../mleader.js';
import { rawToVal, toRaw, RGB_BASE } from '../mleaderdraw.js';
import { commitAcross } from '../multicommit.js';
import { forEachEntity } from '../standards.js';
import { ARROWS, arrowKey, arrowLabel } from '../dim/vars.js';
import { cleanMText } from '../geometry.js';
import { t, tc } from '../i18n.js';

const clone = (o) => (o == null ? o : structuredClone(o));
const LTYPES = [[1, t('Düz')], [2, t('Eğri')], [0, t('Yok')]];
/** Renk seçenekleri: ByBlock, ByLayer, ilk dokuz ACI rengi ve geçerli değer */
function colorOptions(cur) {
  const o = [[0, t('Bloktan')], [256, t('Katmandan')], ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, String(n)])];
  if (cur != null && !o.some(([k]) => k === cur)) o.push([cur, cur >= RGB_BASE ? '#' + (cur - RGB_BASE).toString(16).padStart(6, '0') : String(cur)]);
  return o;
}
const styleNames = (doc) => { const a = [...(doc?.textStyles?.values?.() || [])].filter((s) => s.name && !s.shape).map((s) => s.name); return a.some((n) => n.toUpperCase() === 'STANDARD') ? a : ['Standard', ...a]; };
const arrowOptions = (cur) => { const o = Object.entries(ARROWS).map(([k, v]) => [k, v.label]); if (cur && !o.some(([k]) => k === cur)) o.push([cur, cur]); return o; };

/** Blok içerikli stilin sorulacak öznitelikleri [{tag, prompt, def}] (sabit ve görünmez olanlar hariç) */
export function blockTags(doc, st) {
  return (doc.blocks?.get(st.block)?.entities || []).filter((a) => a.type === 'ATTDEF' && a.tag && !(a.flags & 3)).map((a) => ({ tag: a.tag, prompt: a.prompt || a.tag, def: String((typeof a.text === 'object' ? a.text?.text : a.text) ?? '') }));
}

/** MLEADER yazısı: biçimli yerinde düzenleyici; belge (DOM) yoksa düz yazı sorusu. Sonuç {text (MTEXT kodlu), height, style?, mask?, changed?} | null */
export async function editMLeaderText(H, { ed, title, text, height, style, mask = false, at = null }) {
  if (typeof document === 'undefined' || !document.body || !H?.renderer?.toScreen) {
    const res = await (ed.app || H.app).askText({ title, text: String(text || '').split('\\P').join('\n'), height, rotation: 0 });
    return res ? { text: String(res.text || '').split('\n').join('\\P'), height: res.height } : null;
  }
  const [{ openMTextEditor }, { editorOptions, screenOf }] = await Promise.all([import('../text/editorui.js'), import('../text/editoropts.js')]);
  return openMTextEditor({ src: text || '', height, screen: at ? screenOf(H, at[0], at[1]) : null, pxPerUnit: H.renderer.view?.s || 4, ...editorOptions(ed.doc, style), mask, title, only: 'text' });
}

// ================================================================ özellik paleti
const ok = (e) => isNativeML(e) || canNativize(e);
const F = (key, cat, label, kind, get, put, o = {}) => ({ key, cat, label, kind, get, valid: (v, e) => ok(e) && (!o.test || o.test(v)), set: (e, v, c) => { if (!nativizeMLeader(e)) return; put(e, v, c); layoutMLeader(e, c?.doc?.blocks); }, ...(o.unit ? { unit: o.unit } : {}), ...(o.opts ? { opts: o.opts } : {}) });
const pos = (v) => Number.isFinite(v) && v > 0, nonNeg = (v) => Number.isFinite(v) && v >= 0;
const setRef = (e, k, v) => { const m = { ...(e._mlr || {}) }; if (v) m[k] = v; else delete m[k]; if (Object.keys(m).length) e._mlr = m; else delete e._mlr; };
const dogOf = (e) => +(e.leaderSections?.[0]?.doglegLength ?? e.doglegLength) || 0;
const PROPS = [
  F('mlstyle', 'misc', t('Çoklu kılavuz stili'), 'enum', (e) => e._ml?.style || e._mlr?.style || 'Standard', (e, v, c) => { const d = c?.doc, so = getStyle(d, e._ml.style), sn = getStyle(d, v); e._ml.style = v; restyleMLeader(e, so, sn, d?.blocks, d?.textStyles); },
    { opts: (c, e) => { const o = Object.keys(c?.doc ? styleTable(c.doc) : BUILTIN_STYLES), cur = e && (e._ml?.style || e._mlr?.style); return [...new Set([...(cur ? [cur] : []), ...o])].map((n) => [n, n]); } }),
  F('mltype', 'misc', t('Kılavuz türü'), 'enum', (e) => e.leaderLineType ?? 1, (e, v) => { e.leaderLineType = v; }, { opts: () => LTYPES }),
  F('mlcolor', 'misc', t('Kılavuz rengi'), 'enum', (e) => rawToVal(e.leaderLineColor), (e, v) => { e.leaderLineColor = toRaw(v); }, { opts: (c, e) => colorOptions(e && rawToVal(e.leaderLineColor)) }),
  F('mlarrow', 'misc', tc('özellik', 'Ok'), 'enum', (e) => arrowKey(e._mlr?.arrow), (e, v) => setRef(e, 'arrow', v), { opts: (c, e) => arrowOptions(e && arrowKey(e._mlr?.arrow)) }),
  F('mlasz', 'misc', t('Ok boyu'), 'num', (e) => e.arrowheadSize ?? 2.5, (e, v) => { e.arrowheadSize = v; }, { unit: 'L', test: nonNeg }),
  F('mldog', 'misc', t('Kırılma çizgisi'), 'bool', (e) => e.doglegEnabled !== false, (e, v) => { e.doglegEnabled = !!v; }),
  F('mldogl', 'misc', t('Kırılma boyu'), 'num', dogOf, (e, v) => { e.doglegLength = v; for (const s of e.leaderSections || []) s.doglegLength = v; }, { unit: 'L', test: nonNeg }),
  F('mlgap', 'text', t('Yazı boşluğu'), 'num', (e) => e.landingGap ?? 0, (e, v) => { e.landingGap = v; }, { unit: 'L', test: nonNeg }),
  { key: 'contents', cat: 'text', label: t('İçerik'), kind: 'mtext', get: (e) => String(e.textContent ?? '').replace(/\\P/g, '\n'), qget: (e) => cleanMText(e.textContent || ''), valid: (v, e) => ok(e) && e._ml?.kind !== 'block' && !e._mlr?.ins, set: (e, v, c) => { if (nativizeMLeader(e)) { e.textContent = String(v).replace(/\r?\n/g, '\\P'); layoutMLeader(e, c?.doc?.blocks); } } },
  F('tstyle', 'text', t('Yazı stili'), 'enum', (e) => e._mlr?.tstyle || 'Standard', (e, v, c) => { setRef(e, 'tstyle', v); const w = c?.doc?.textStyles?.get(v.toUpperCase())?.widthFactor; if (w > 0 && w !== 1) e._ml.wf = w; else delete e._ml.wf; }, { opts: (c, e) => [...new Set([...(e?._mlr?.tstyle ? [e._mlr.tstyle] : []), ...styleNames(c?.doc)])].map((n) => [n, n]) }),
  F('height', 'text', t('Yükseklik'), 'num', (e) => e.textHeight, (e, v) => { e.textHeight = v; }, { unit: 'L', test: pos }),
  F('mltcolor', 'text', t('Yazı rengi'), 'enum', (e) => rawToVal(e.textColor), (e, v) => { e.textColor = toRaw(v); }, { opts: (c, e) => colorOptions(e && rawToVal(e.textColor)) }),
  F('defWidth', 'text', t('Tanımlı genişlik'), 'num', (e) => e.textWidth || 0, (e, v) => { e.textWidth = v; }, { unit: 'L', test: nonNeg }),
  F('mlleft', 'text', t('Sol bağlantı'), 'enum', (e) => e.textLeftAttachmentType ?? 1, (e, v) => { e.textLeftAttachmentType = v; }, { opts: () => ATTACH_TYPES.map((l, i) => [i, l]) }),
  F('mlright', 'text', t('Sağ bağlantı'), 'enum', (e) => e.textRightAttachmentType ?? 1, (e, v) => { e.textRightAttachmentType = v; }, { opts: () => ATTACH_TYPES.map((l, i) => [i, l]) }),
  F('mlframe', 'text', t('Yazı çerçevesi'), 'bool', (e) => !!e.textFrameEnabled, (e, v) => { e.textFrameEnabled = !!v; }),
  F('mlmask', 'text', t('Zemin maskesi'), 'bool', (e) => !!(e.textFillOn || e.textBackgroundColorOn), (e, v) => { e.textFillOn = !!v; e.textBackgroundColorOn = !!v; }),
];
registerEntityProps('MULTILEADER', PROPS);
registerEntityProps('MLEADER', PROPS);
registerEntityProps('LEADER', [
  { key: 'ldstyle', cat: 'misc', label: t('Ölçü stili'), kind: 'text', get: (e) => e.styleName || 'Standard' },
  { key: 'ldarrow', cat: 'misc', label: tc('özellik', 'Ok'), kind: 'text', get: (e) => (e.isArrowheadEnabled ? arrowLabel(e._lar?.b) : t('Yok')) },
]);

// ================================================================ MLEADERSTYLE
/** Stil belgenin herhangi bir yerinde (model, bütün paftalar, blok tanımları) kullanılıyor mu */
export function mlStyleUsed(doc, name) {
  let n = 0;
  forEachEntity(doc._model || doc, (e) => { if (isMLeader(e) && mlStyleName(e) === name) n++; });
  return n > 0;
}
/**
 * Dosyadan okunan MLEADER'ın kendi genel ölçeği (DXF 45; ör. ek açıklamalı nesne) stil tablosundaki boylara girmemişse o ölçek, yoksa 1.
 * Ok boyu dosyada ölçeksiz durur (DXF 42): ölçeklisi stilinkiyse nesnede ezilmiş sayılmasın diye ölçeklenir.
 */
function fileScale(x, so, native) {
  const K = +x.contentScale, eq = (a, b) => b > 0 && Math.abs(a - b) < 1e-6 * b;
  if (!(K > 0) || K === 1) return 1;
  const f = eq(x.textHeight, so.h * K) || (x._ml.kind === 'block' && eq(x._ml.bs, so.bs * K)) ? K : 1;
  if (!native && eq(x.arrowheadSize * K, (so.asz || so.h) * f)) x.arrowheadSize *= K;
  return f;
}
/**
 * Stil değişikliklerini tabloya ve o stildeki MLEADER'lara (nesnede ezilenler hariç) tek geri alma adımıyla uygular: model, bütün
 * paftalar ve blok tanımları. Hiç açılmamış pafta, yalnız değişecek nesnesi varsa belgeye çevrilir. @returns {number} güncellenen nesne
 */
export function commitStyles(ed, work) {
  const md = ed.doc._model || ed.doc, before = clone(styleTable(md)), after = clone(work), per = new Map(), blocks = [];
  let count = 0;
  const next = (e) => {
    if (!isMLeader(e) || !ok(e)) return null;
    const n = mlStyleName(e), so = before[n], sn = after[n];
    if (!so || !sn || JSON.stringify(so) === JSON.stringify(sn)) return null;
    const x = clone(e);
    if (!nativizeMLeader(x)) return null; // dosyadan geldiği gibi duran nesne ancak stil onu değiştirecekse çevrilir
    const f = fileScale(x, so, !!e._ml), Z = (s) => (f === 1 ? s : { ...s, ...Object.fromEntries(['h', 'asz', 'dogleg', 'gap', 'bs'].map((k) => [k, s[k] * f])) });
    return restyleMLeader(x, Z(so), Z(sn), md.blocks, md.textStyles) ? x : null;
  };
  const scan = (d) => {
    const ch = [];
    for (const [id, it] of d.items) { const x = next(it.e); if (x) ch.push({ id, before: clone(it.e), after: x }); }
    if (ch.length) { per.set(d, ch); count += ch.length; }
  };
  scan(md);
  for (const L of md.layouts || []) if (L._doc || (L.entities || []).some(next)) scan(L._doc || md.paperDoc(L));
  for (const b of md.blocks?.values() || []) {
    if (/^\*(model|paper)_space/i.test(b.name || '')) continue;
    let m = 0;
    const list = (b.entities || []).map((e) => { const x = next(e); if (x) m++; return x || e; });
    if (m) { blocks.push({ b, before: b.entities, after: list }); count += m; }
  }
  const set = (v, side) => {
    md._mlStyles = clone(v); styleTable(md); md.dirty = true;
    if (!blocks.length) return;
    for (const x of blocks) if (x.b.entities === x[side === 'after' ? 'before' : 'after']) x.b.entities = x[side]; // sonradan (başka sekmede) düzenlenen bloğa dokunulmaz
    md.rebuildAll();
    for (const L of md.layouts || []) L._doc?.rebuildAll();
  };
  if (JSON.stringify(before) === JSON.stringify(after)) return 0;
  set(after, 'after');
  commitAcross(ed.doc, per, t('MLEADER stilleri'), { undo: () => set(before, 'before'), redo: () => set(after, 'after') });
  return count;
}

/** Değişen stilleri kullandığı halde VoltCAD biçimine çevrilemediği için güncellenemeyen MLEADER sayısı */
export function mlSkipped(doc, work) {
  const md = doc._model || doc, tab = styleTable(md);
  let n = 0;
  forEachEntity(md, (e) => { if (!isMLeader(e) || ok(e)) return; const k = mlStyleName(e); if (tab[k] && work[k] && JSON.stringify(tab[k]) !== JSON.stringify(work[k])) n++; });
  return n;
}
export function mleaderStyleDialog(ed) {
  const H = getHost(), h = H.h, doc = ed.doc, tab = styleTable(doc), work = clone(tab);
  let cur = getSysvar('CMLEADERSTYLE', 'Standard');
  if (!work[cur]) cur = 'Standard';
  let now = cur; // geçerli stil Tamam ile değişir (İptal'de kopyalanan stil tabloya girmez)
  return H.openDlg((f, resolve, close) => {
    const list = h('select', { size: 8, style: 'min-width:160px' });
    const fill = () => list.replaceChildren(...Object.keys(work).map((k) => h('option', { value: k, selected: k === cur }, k + (k === now ? t(' (geçerli)') : ''))));
    const num = () => h('input', { type: 'number', step: 'any', min: '0', style: 'width:7em' }), chk = () => h('input', { type: 'checkbox', style: 'width:auto' });
    const sel = (opts) => h('select', {}, ...opts.map(([k, l]) => h('option', { value: String(k) }, l)));
    const used = (k) => Object.values(work).map((s) => s[k]);
    const extra = (base, vals) => { for (const v of vals) if (!base.some(([k]) => k === v)) base.push([v, typeof v === 'number' ? colorOptions(v).at(-1)[1] : v]); return base; };
    const cols = (k) => sel(extra(colorOptions(), used(k)));
    const E = {
      kind: sel([['mtext', t('Yazı (MTEXT)')], ['block', t('Blok')]]), desc: h('input', { type: 'text', style: 'width:16em' }),
      ltype: sel(LTYPES), lcol: cols('lcol'), arrow: sel(extra(arrowOptions(), used('arrow'))), asz: num(), maxPts: num(), doglegOn: chk(), dogleg: num(),
      tstyle: sel([['', t('Geçerli stil')], ...extra(styleNames(doc).map((n) => [n, n]), used('tstyle').filter(Boolean))]), h: num(), tcol: cols('tcol'), la: sel(ATTACH_TYPES.map((l, i) => [i, l])), ra: sel(ATTACH_TYPES.map((l, i) => [i, l])), gap: num(), frame: chk(), mask: chk(),
      block: sel([[BALLOON_BLOCK, t('Devre balonu')], ...extra([...doc.blocks.keys()].filter((n) => !n.startsWith('*') && n !== BALLOON_BLOCK).map((n) => [n, n]), used('block').filter((n) => n && n !== BALLOON_BLOCK))]), bs: num(),
    };
    const show = () => { const s = work[cur]; for (const [k, el] of Object.entries(E)) if (typeof s[k] === 'boolean') el.checked = s[k]; else el.value = String(k === 'block' ? s[k] || BALLOON_BLOCK : s[k] ?? ''); };
    const read = () => { for (const k of ['asz', 'maxPts', 'dogleg', 'h', 'gap', 'bs']) if (String(E[k].value).trim() === '' || !(+E[k].value >= 0)) E[k].value = String(work[cur][k]); // boş / geçersiz alan 0 sayılmaz
      const o = { lw: work[cur].lw }; for (const [k, el] of Object.entries(E)) o[k] = typeof work[cur][k] === 'boolean' ? !!el.checked : el.value; if (o.kind !== 'block') o.block = work[cur].kind === 'block' ? '' : work[cur].block; work[cur] = normalizeStyle(o, cur); };
    for (const el of Object.values(E)) el.addEventListener('change', read);
    list.addEventListener('change', () => { read(); cur = list.value; show(); });
    const btn = (label, fn) => h('button', { class: 'btn small', type: 'button', onclick: fn }, label);
    const newName = h('input', { type: 'text', placeholder: t('Yeni stil adı'), style: 'width:10em' });
    const add = btn(t('Kopyala'), () => {
      read();
      const n = cleanStyleName(newName.value || `${cur}_KOPYA`);
      if (!n || Object.keys(work).some((k) => k.toUpperCase() === n.toUpperCase())) { if (n) H.toast?.(t('Bu adda stil var'), true); return; }
      work[n] = normalizeStyle({ ...work[cur] }, n); cur = n; fill(); show();
    });
    const del = btn(t('Sil'), () => {
      if (BUILTIN_STYLES[cur]) { H.toast?.(t('Yerleşik stil silinemez'), true); return; }
      if (mlStyleUsed(doc, cur)) { H.toast?.(t('Stil çizimde kullanılıyor'), true); return; }
      delete work[cur]; if (now === cur) now = 'Standard'; cur = 'Standard'; fill(); show();
    });

    const setCur = btn(t('Geçerli yap'), () => { read(); now = cur; fill(); });
    const row = (label, el, hint) => h('label', { title: hint || '' }, label, el), box = (title, ...els) => h('fieldset', {}, h('legend', {}, title), ...els), R = (...els) => h('div', { class: 'row' }, ...els);
    f.append(h('h2', {}, t('MLEADER stilleri')),
      h('div', { style: 'display:flex;gap:12px;flex-wrap:wrap;max-height:65vh;overflow:auto' },
        h('div', {}, list, R(newName, add), R(del, setCur)),
        h('div', { style: 'flex:1;min-width:320px' },
          R(row(t('İçerik'), E.kind), row(t('Açıklama'), E.desc)),
          box(t('Kılavuz'), R(row(t('Kılavuz türü'), E.ltype), row(t('Renk'), E.lcol)), R(row(tc('özellik', 'Ok'), E.arrow), row(t('Ok boyu'), E.asz, t('0: yazı yüksekliği'))),
            R(row(t('En çok nokta'), E.maxPts, t('0: sınırsız')), h('label', { class: 'chk' }, E.doglegOn, t(' Kırılma (iniş) çizgisi')), row(t('Kırılma boyu'), E.dogleg, t('0: 2 × yazı yüksekliği')))),
          box(t('Yazı'), R(row(t('Yazı stili'), E.tstyle), row(t('Yazı yüksekliği'), E.h, t('0: geçerli yazı yüksekliği')), row(t('Renk'), E.tcol)), R(row(t('Sol bağlantı'), E.la), row(t('Sağ bağlantı'), E.ra)),
            R(row(t('Yazı boşluğu'), E.gap, t('0: yazı yüksekliğinin yarısı')), h('label', { class: 'chk' }, E.frame, ' ', t('Yazı çerçevesi')), h('label', { class: 'chk' }, E.mask, ' ', t('Zemin maskesi')))),
          box(t('Blok'), R(row(t('Blok'), E.block), row(t('Balon yarıçapı / blok ölçeği'), E.bs, t('0: 1,6 × yazı yüksekliği')))),
          h('p', { class: 'muted', style: 'font-size:11px;max-width:420px' }, t('Stil değişince bu stildeki MLEADER\'lar da güncellenir; nesnede ayrıca değiştirilmiş özellikler korunur.')))),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        h('button', { class: 'btn primary', type: 'button', onclick: () => { read(); const skip = mlSkipped(doc, work); commitStyles(ed, work); if (getSysvar('CMLEADERSTYLE', 'Standard') !== now) setSysvar('CMLEADERSTYLE', now); resolve(work); close(); ed.app?.message?.(t('MLEADER stilleri kaydedildi ({v})', { v: Object.keys(work).length }) + (skip ? '. ' + t('{n} MLEADER bu biçimde düzenlenemediği için güncellenmedi', { n: skip }) : ''), !!skip); } }, t('Tamam'))));
    fill(); show();
  });
}
