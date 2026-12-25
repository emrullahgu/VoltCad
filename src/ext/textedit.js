// Ü3.7 Yazı: yerinde MTEXT düzenleyicisi, DTEXT akışı, çift tıkla düzenleme (TEXT / MTEXT / öznitelik / tablo / ölçü),
// BUL / DEĞİŞTİR. Ayrıntı: docs/features/text-editor.md
// SPDX-License-Identifier: GPL-3.0-or-later
//
// Komutlar: DTEXT (DYAZI), MTEXT (COKYAZI), TEXTEDIT (DDEDIT, ED, MTEDIT), EATTEDIT (ATTEDIT, ATE), FIND (BUL).
// Çift tık: editor.js onDblClick → app.editEntity(id); bu modül app.editEntity'yi sarar (önceki işleyici zinciri korunur).
import { currentTextStyle, currentStyleRec } from '../text/curstyle.js';
import { FIELD_CATALOG, applyTemplate, isFieldTemplate, contextFor, spaceOfDoc, fieldEnv, fieldResolver } from '../fields.js';
import { registerCommand, registerTool, registerAction, registerInit, registerMenuItem, getHost } from '../ext-api.js';
import { t } from '../i18n.js';
import { uL, uD, unDeg, uAngleIn, unitsOf, isDecimal, isPlainAngle } from '../units.js';
import { isMod } from '../platform.js';
import { isReviewActive } from './review.js';
import { CAP, textWidth, cleanText } from '../geometry.js';
import { openMTextEditor, openLineInput } from '../text/editorui.js';
import { screenOf, editorOptions } from '../text/editoropts.js';
import { openFindDialog } from '../text/findui.js';
import { createDtextSession, parseJustify, needsTwoPoints, refitText } from '../text/dtext.js';
import { collectEntries, buildEditsPatch, applyTextPatch, isTableInsert, isBlockDim } from '../text/findreplace.js';
import { editTextPlain, textPlain } from '../text/textcodes.js';
import { mtextPlain, editMTextPlain } from '../text/mtext.js';
import { askMtextCorner, newMtextOpts, mtextFields } from '../text/mtextopts.js';
import { dispatchPoint, dispatchValue, dispatchEnter } from '../prompt.js';
import { nativizeDim, dimChanges } from '../dim/nativize.js';
import { newTextPaper, keepTextPaper } from '../annoscale.js'; // VCANNONEW: yükseklik kâğıt mm

const R2D = 180 / Math.PI;
const DIM_TYPES = new Set(['DIMENSION', 'ARC_DIMENSION', 'LARGE_RADIAL_DIMENSION']);
const measureText = (s, h) => textWidth(cleanText(s), h);
/** Çift tıkla / TEXTEDIT ile düzenlenebilir mi */
export function editableKind(doc, e) {
  if (!e) return null;
  if (e.type === 'TEXT') return 'text';
  if (e.type === 'MTEXT') return 'mtext';
  if (e.type === 'INSERT' && (e.attribs || []).some((a) => a?.type === 'ATTRIB' || a?.text != null)) return 'attrib';
  if (e._tbl || isTableInsert(doc, e) || e.type === 'ACAD_TABLE' || getHost()?.app?.isTableLike?.(doc, e)) return 'table';
  if (DIM_TYPES.has(e.type) && (!isBlockDim(doc, e) || nativizeDim(doc, e))) return 'dim'; // blok grafikli ölçü VoltCAD ölçüsüne çevrilerek düzenlenir
  return null;
}

// ------------------------------------------------------------------ ekran yardımcıları
const pxOf = (H, h) => (h / CAP) * (H.renderer?.view?.s || 1);

/** MTEXT sütun alanlarını yazar (DXF 75/76/48/49 adlarıyla). type 1 durağan (varsayılan), 2 devingen: sütun sayısı yazıdan çıkar */
export function applyColumns(x, columns) {
  const dyn = columns?.type === 2;
  if (columns && (dyn || columns.count > 1)) {
    x.columnType = dyn ? 2 : 1; x.columnGutter = columns.gutter;
    if (dyn) delete x.columnCount; else x.columnCount = columns.count;
    if (columns.width > 0) x.columnWidth = columns.width; else if (!(x.columnWidth > 0)) x.columnWidth = x.rectWidth > 0 ? x.rectWidth : 0;
    if (columns.height > 0) {
      if (columns.height !== x.columnHeights?.[0]) x.columnHeights = [columns.height];
    } else delete x.columnHeights;
  } else { delete x.columnHeights; delete x.columnType; delete x.columnCount; delete x.columnGutter; delete x.columnWidth; }
}
/** MTEXT'in sütun ayarı düzenleyici biçiminde (sütunsuz: null) */
export const columnsOf = (e) => (e.columnType > 0 || e.columnCount > 1 ? { type: e.columnType === 2 ? 2 : 1, count: e.columnCount || 1, gutter: e.columnGutter ?? 0, width: e.columnWidth || 0, height: e.columnHeights?.[0] || 0 } : null);

/** Düzenleyicinin sonucunu MTEXT'e işler: yalnız değişen ayarlar yazılır (dosyadan gelen sütun yükseklikleri vb. korunur) */
export function applyMTextResult(x, res) {
  x.text = res.text; x.textHeight = res.height;
  if (res.columnsChanged !== false) applyColumns(x, res.columns);
  applyMask(x, res.mask);
  if (res.style && res.style !== (x.styleName || 'Standard')) x.styleName = res.style;
  if (res.attachmentPoint > 0 && res.attachmentPoint !== (x.attachmentPoint || 1)) x.attachmentPoint = res.attachmentPoint;
  if (res.lineSpacing > 0 && res.lineSpacing !== (x.lineSpacing || 1)) x.lineSpacing = res.lineSpacing;
  if (res.lineSpacingStyle > 0 && res.lineSpacingStyle !== (x.lineSpacingStyle || 1)) x.lineSpacingStyle = res.lineSpacingStyle;
}

/** Alanlı yazı düzenlenirken kaynağı şablondur (%<…>%): alanlar düzenlemede kaybolmaz (AutoCAD gibi) */
export const editSource = (e) => (typeof e._fld === 'string' ? e._fld : e.text || '');
/** Yazıya alan kodu girildiyse / kaynağı şablonsa değerini hemen hesaplar */
export function evalFields(H, doc, x, mtext) {
  if (!isFieldTemplate(x.text) && typeof x._fld !== 'string') return;
  const md = H.modelDoc || doc;
  applyTemplate(x, x.text, contextFor(md, spaceOfDoc(md, doc), fieldEnv.base?.() || {}, { event: 'manual', resolve: fieldResolver(md) }), { mtext });
}
/** Düzenleyicide doğrudan eklenebilen alanlar (nesne, özel özellik ve formül FIELD penceresinden) */
const quickFields = () => FIELD_CATALOG.filter((f) => !['CUSTOM', 'OBJECT', 'EXPR'].includes(f.canon)).map((f) => [`%<${f.key}>%`, f.label]);

/** Zemin maskesi: açılınca çizim zemini rengi (2), payı 1,5; var olan renkli zemin korunur */
export function applyMask(x, on) {
  if (!!((x.backgroundFill | 0) & 3) === !!on || on === undefined) return;
  if (on) { x.backgroundFill = (x.backgroundFill | 0) | 2; x.fillBoxScale ||= 1.5; } else { x.backgroundFill &= ~3; if (!x.backgroundFill) { delete x.backgroundFill; delete x.fillBoxScale; } }
}

// ------------------------------------------------------------------ düzenleyiciler
/** Bütün metni silinen yazı çizimde görünmez bir artık bırakmasın: nesne silinir (tek geri alma adımı) */
function eraseEmpty(H, id) {
  H.editor.sel.delete(id);
  H.editor.doc.deleteIds(t('Boş yazı silindi'), [id]);
  H.editor.selectionChanged();
}

async function editMText(H, id) {
  const doc = H.editor.doc, it = doc.items.get(id), e = it?.e;
  if (!e) return false;
  const b = it.bbox || [e.insertionPoint.x, e.insertionPoint.y, e.insertionPoint.x, e.insertionPoint.y];
  const res = await openMTextEditor({
    src: editSource(e), height: e.textHeight || 2.5, screen: screenOf(H, b[0], b[3]), pxPerUnit: H.renderer?.view?.s || 4,
    ...editorOptions(doc, e.styleName), fields: quickFields(), lineSpacing: e.lineSpacing, lineSpacingStyle: e.lineSpacingStyle,
    columns: columnsOf(e), mask: !!((e.backgroundFill | 0) & 3), attachmentPoint: e.attachmentPoint, title: t('Çok satırlı yazı düzenleyicisi'),
  });
  if (!res || !res.changed || !doc.items.has(id)) return false;
  if (!mtextPlain(res.text).trim()) { eraseEmpty(H, id); return true; }
  doc.modifyIds(t('Yazı düzenle'), [id], (x) => { applyMTextResult(x, res); evalFields(H, doc, x, true); });
  return true;
}

function editTextInPlace(H, id) {
  const doc = H.editor.doc, it = doc.items.get(id), e = it?.e;
  if (!e) return Promise.resolve(false);
  const aligned = ((e.halign || 0) !== 0 || (e.valign || 0) !== 0) && !(e.halign === 3 || e.halign === 5); // A / F: startPoint'ten başlar
  const pos = aligned && it.bbox ? { x: it.bbox[0], y: it.bbox[1] } : e.startPoint;
  const deg = aligned ? 0 : (e.rotation || 0) * R2D;
  return new Promise((resolve) => {
    let done = false;
    const end = (ok, val) => {
      if (done) return; done = true;
      box.close();
      if (!ok || !doc.items.has(id)) { resolve(false); return; }
      const src = editSource(doc.items.get(id).e), next = editTextPlain(src, val);
      if (next === src) { resolve(false); return; }
      if (!textPlain(next).trim()) eraseEmpty(H, id);
      else doc.modifyIds(t('Yazı düzenle'), [id], (x) => { x.text = next; evalFields(H, doc, x, false); refitText(x, measureText); });
      resolve(true);
    };
    const box = openLineInput({ screen: screenOf(H, pos.x, pos.y), px: pxOf(H, e.textHeight || 2.5), deg, onEnter: (v) => end(true, v), onEscape: () => end(false) });
    box.value = textPlain(editSource(e));
    box.el.style.width = `${Math.max(4, box.value.length + 2)}ch`;
    box.el.addEventListener('blur', () => setTimeout(() => end(true, box.value), 0)); // AutoCAD: dışarı tıklamak kaydeder
    setTimeout(() => box.el.select(), 0);
  });
}

/** Öznitelik / tablo / ölçü metinleri için alan listeli pencere */
function entryDialog(H, title, rows, note = '') {
  return H.openDlg((f, resolve, close) => {
    const inputs = rows.map((r) => {
      const multi = r.entry?.codec === 'mtext' && r.plain.includes('\n');
      const el = multi ? H.h('textarea', { rows: Math.min(6, r.plain.split('\n').length + 1) }) : H.h('input', {});
      el.value = r.plain;
      return el;
    });
    const ok = () => { resolve(inputs.map((el) => el.value)); close(); };
    f.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (isMod(e) || e.target.tagName === 'INPUT')) { e.preventDefault(); ok(); } });
    const list = H.h('div', { style: 'display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;max-height:60vh;overflow:auto' },
      ...rows.flatMap((r, i) => [H.h('label', { class: 'muted', style: 'font-size:12px' }, r.label), inputs[i]]));
    f.append(...[H.h('h2', {}, title), note ? H.h('p', { class: 'muted', style: 'margin:0;font-size:12px' }, note) : null, list,
      H.h('div', { class: 'actions' }, H.h('button', { class: 'btn', type: 'button', onclick: () => { resolve(null); close(); } }, t('İptal')),
        H.h('button', { class: 'btn primary', type: 'button', onclick: ok }, t('Tamam')))].filter(Boolean)); // append(null) "null" yazar
    setTimeout(() => inputs[0]?.focus(), 0);
  });
}

async function editEntries(H, id, kinds, title, note = '') {
  const doc = H.editor.doc;
  const entries = collectEntries(doc, { kinds, ids: [id], includeEmpty: true });
  if (!entries.length) return null; // düzenlenecek metin yok: çağıran önceki işleyiciye (Özellikler) döner
  const e = doc.items.get(id).e;
  const rows = entries.map((en) => ({ entry: en, plain: en.plain, label: en.kind === 'ATTRIB' ? String(e.attribs?.[en.path.attr]?.tag ?? en.label) : en.label }));
  const vals = await entryDialog(H, title, rows, note);
  if (!vals) return false;
  const patch = buildEditsPatch(doc, entries.map((en, i) => ({ entry: en, plain: vals[i] })));
  return applyTextPatch(doc, patch, title) > 0;
}

async function editDimText(H, id) {
  const doc = H.editor.doc, e = doc.items.get(id)?.e;
  if (!e) return false;
  const cur = e.text ? mtextPlain(e.text) : '<>';
  const vals = await entryDialog(H, t('Ölçü metni'), [{ plain: cur, label: t('Metin') }], t('<> ölçülen değerdir; boş bırakmak ya da yalnız <> yazmak geçersiz kılmayı kaldırır.'));
  if (!vals) return false;
  const v = vals[0].trim();
  const next = !v || v === '<>' ? '' : editMTextPlain(e.text || '<>', vals[0]);
  if (next === (e.text || '')) return false;
  const { changes } = dimChanges(doc, [id], (x) => { if (next) x.text = next; else delete x.text; });
  if (changes.length) doc.commit(t('Ölçü metni'), changes); else doc.modifyIds(t('Ölçü metni'), [id], (x) => { if (next) x.text = next; else delete x.text; });
  return true;
}

/** Çift tık / TEXTEDIT girişi: düzenlendiyse true; bu modülün türü değilse null */
export async function editTextEntity(H, id) {
  const doc = H.editor?.doc, it = doc?.items.get(id), e = it?.e;
  if (editableKind(doc, e) && doc.isLocked?.(it)) { H.app?.message?.(t('Nesne kilitli katmanda; düzenlenemez'), true); return false; }
  switch (editableKind(doc, e)) {
    case 'mtext': return editMText(H, id);
    case 'text': return editTextInPlace(H, id);
    case 'attrib': return editEntries(H, id, ['ATTRIB'], t('Öznitelikleri düzenle ({name})', { name: e.name }));
    case 'table': { const r = await H.app?.editTable?.(id, H.editor.cursor); if (r != null) return r; } // r5/tablo: hücrelere ayrılamayan tablo metin listesiyle düzenlenir
      return editEntries(H, id, ['TABLE'], t('Tablo metinleri'), t('Tablo hücre yazıları; biçim kodları korunur.'));
    case 'dim': return editDimText(H, id);
    default: return null;
  }
}

// ------------------------------------------------------------------ DTEXT
const norm180 = (d) => d - 360 * Math.round(d / 360);
let lastJust = 'L', lastDeg = null;
const lastText = new WeakMap(); // belgenin geri alma yığını (dosya yüklenince yenilenir) → son TEXT komutunun ayarları ve sonraki satır noktası (Enter: altına devam)
registerTool('dtext', (ed) => {
  const H = getHost();
  const st = { phase: 'start', just: lastJust, height: ed.defaultTextHeight(), deg: lastDeg ?? 0, style: 'Standard', fixed: 0, wf: 1, obl: 0, p: null, p2: null, session: null, box: null, raf: 0 };
  const pa = newTextPaper(ed.doc); // ek açıklamalı yazı: sorulan ve girilen yükseklik kâğıt mm
  if (pa && !ed.defaultTextHeight.fromSource) st.height = pa.h * pa.k; // ADDSELECTED kaynağın yüksekliğini verir
  const uDeg = () => (ed.ucs?.a || 0) * R2D; // açılar (st.deg, yazılan ve önerilen) UCS X eksenine göredir
  const setPrompt = (s) => { tool.prompt = s; ed.app.prompt(s); };
  const promptStart = () => setPrompt(needsTwoPoints(st.just)
    ? t('DTEXT — Satırın ilk ucu ya da [Yasla (J) / Stil (S)] — yaslama {j}:', { j: st.just })
    : st.just === 'L' ? t('DTEXT — Başlangıç noktası ya da [Yasla (J) / Stil (S)]:') : t('DTEXT — Hizalama noktası ({j}) ya da [Yasla (J) / Stil (S)]:', { j: st.just }));
  // TEXT genişlik ve eğikliği kendisinde taşır: oluşturulurken stilden kopyalanır (textltype.js)
  const useStyle = (s) => {
    if (!st.fixed) st.free = st.height;
    st.style = s?.name || 'Standard'; st.fixed = s?.fixedHeight > 0 ? s.fixedHeight : 0;
    st.wf = s?.widthFactor > 0 ? s.widthFactor : 1; st.obl = Number(s?.obliqueAngle) || 0;
    st.height = st.fixed || st.free;
  };
  useStyle(currentStyleRec(ed.doc));
  /** Yükseklik sorulur; hizalı (A) yazıda iki noktadan hesaplanır, sabit yükseklikli stilde stilden gelir */
  const afterPoint = () => {
    if (st.just !== 'A' && !st.fixed) { promptHeight(); return; }
    if (st.p2) startLines(); else promptRot();
  };
  const promptHeight = () => { st.phase = 'height'; setPrompt(pa ? t('Kâğıt yazı yüksekliği (mm) <{h}>:', { h: +(st.height / pa.k).toPrecision(6) }) : t('Yükseklik <{h}>:', { h: isDecimal(unitsOf(ed.doc)) ? +st.height.toPrecision(6) : uL(ed, st.height) })); };
  const promptRot = () => { st.phase = 'rot'; setPrompt(t('Yazı açısı <{a}>:', { a: isPlainAngle(unitsOf(ed.doc)) ? +st.deg.toFixed(4) : unDeg(uD(ed, st.deg)) })); };
  const place = () => {
    if (!st.box || !st.session) return;
    const p = st.session.point;
    st.box.place(...screenOf(H, p[0], p[1]), pxOf(H, st.height), st.session.rotation * R2D);
  };
  const tick = () => { place(); st.raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(tick) : 0; };
  const commit = (txt) => {
    const e = st.session.commitLine(txt);
    if (e) ed.doc.addEntities(t('Yazı'), [e]);
    return e;
  };
  const close = () => {
    if (st.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(st.raf);
    st.raf = 0;
    if (st.box) { const v = st.box.value; st.box.close(); st.box = null; if (v && v.trim() && st.session) commit(v); }
    if (st.session) { if (st.just !== 'A' && !st.fixed) { if (pa) keepTextPaper(ed.doc, st.height / pa.k); else ed.app.textHeight = st.height; } lastJust = st.just; lastDeg = +norm180(st.session.rotation * R2D - uDeg()).toFixed(6); }
    if (st.session?.lines.length) lastText.set(ed.doc.undoStack || ed.doc, { ...st, p: [...st.session.point], p2: st.session.p2 && [...st.session.p2], session: null, box: null, raf: 0, world: st.deg + uDeg(), paper: pa && st.just !== 'A' && !st.fixed ? st.height / pa.k : 0 });
  };
  const end = () => { close(); st.phase = 'done'; ed.finishTool(st.session?.lines.length ? t('{n} satır yazı eklendi', { n: st.session.lines.length }) : undefined); };
  const startLines = () => {
    st.phase = 'lines';
    st.session = createDtextSession({ height: st.height, rotation: (st.deg + uDeg()) / R2D, just: st.just, props: ed.newEntityProps(), styleName: st.style, xScale: st.wf, obliqueAngle: st.obl, measure: measureText }).start(st.p);
    if (st.p2) st.session.setSecond(st.p2);
    if (typeof document === 'undefined') { tool.spaces = true; setPrompt(t('Yazı:')); return; } // arayüzsüz: satırlar komut satırından
    setPrompt(t('DTEXT — Yazın; Enter: sonraki satır, boş satırda Enter / Esc: bitir; tıklama: yeni satır yeri'));
    st.box = openLineInput({
      screen: screenOf(H, st.p[0], st.p[1]), px: pxOf(H, st.height), deg: st.session.rotation * R2D,
      onEnter: (txt) => { if (!txt.trim()) { end(); return; } commit(txt); st.box.value = ''; st.box.el.style.width = ''; place(); },
      onEscape: () => end(),
    });
    tick();
  };
  const tool = {
    name: 'dtext',
    prompt: '',
    base: () => (st.phase === 'height' || st.phase === 'rot' ? st.p : st.phase === 'p2' ? st.p : null),
    onValue(s) {
      const v = String(s).trim(), up = v.toLocaleUpperCase('tr');
      if (st.phase === 'start') {
        if (['J', 'Y', 'YASLA', 'JUSTIFY'].includes(up)) { st.phase = 'just'; setPrompt(t('Yaslama [L / C / R / A (hizalı) / M / F (sığdır) / TL / TC / TR / ML / MC / MR / BL / BC / BR] <{j}>:', { j: st.just })); return true; }
        if (['S', 'ST', 'STIL', 'STYLE'].includes(up)) { st.phase = 'style'; setPrompt(t('Yazı stili adı <{s}>:', { s: st.style })); return true; }
        const j = parseJustify(v); // AutoCAD: başlangıç isteminde doğrudan "MC" yazılabilir
        if (j && !/^[\d.,@<-]/.test(v)) { st.just = j; promptStart(); return true; }
        return false;
      }
      if (st.phase === 'just') {
        const j = parseJustify(v);
        if (!j) { ed.app.message(t('Geçersiz yaslama: {v}', { v }), true); return true; }
        st.just = j; st.phase = 'start'; promptStart(); return true;
      }
      if (st.phase === 'style') {
        const own = up.includes('|') ? null : ed.doc.textStyles?.get(v.toUpperCase()) || ed.doc.textStyles?.get(up); // dış başvurunun (AD|stil) stili seçilemez
        const s2 = own || (up === 'STANDARD' ? { name: 'Standard' } : null);
        if (!s2) { ed.app.message(t('Yazı stili yok: {v}', { v }), true); return true; }
        useStyle(s2);
        st.phase = 'start'; promptStart(); return true;
      }
      if (st.phase === 'height') {
        const n = Number(v.replace(',', '.'));
        if (!(n > 0)) { ed.app.message(t('Yükseklik pozitif bir sayı olmalı'), true); return true; }
        st.height = pa ? n * pa.k : n; if (st.p2) startLines(); else promptRot(); return true;
      }
      if (st.phase === 'rot') {
        const p = Number(v.replace(',', '.')), n = isPlainAngle(unitsOf(ed.doc)) && Number.isFinite(p) ? p : uAngleIn(ed, v);
        if (!Number.isFinite(n)) { ed.app.message(t('Açı bir sayı olmalı'), true); return true; }
        st.deg = n; startLines(); return true;
      }
      if (st.phase === 'lines' && !st.box) { if (v) commit(String(s)); return true; }
      return false;
    },
    onPoint(p) {
      if (st.phase === 'start') {
        st.p = [p[0], p[1]];
        if (needsTwoPoints(st.just)) { st.phase = 'p2'; setPrompt(t('Satırın ikinci ucu:')); } else afterPoint();
        return;
      }
      if (st.phase === 'p2') {
        if (Math.hypot(p[0] - st.p[0], p[1] - st.p[1]) < 1e-9) { ed.app.message(t('İki uç aynı nokta olamaz'), true); return; }
        st.p2 = [p[0], p[1]]; afterPoint(); return;
      }
      if (st.phase === 'height') { const d = Math.hypot(p[0] - st.p[0], p[1] - st.p[1]); if (d > 0) { st.height = d; if (st.p2) startLines(); else promptRot(); } return; }
      if (st.phase === 'rot') { st.deg = Math.atan2(p[1] - st.p[1], p[0] - st.p[0]) * R2D - uDeg(); startLines(); return; }
      if (st.phase === 'lines' && st.session) {
        const v = st.box?.value || '';
        if (v.trim()) { commit(v); st.box.value = ''; }
        st.session.relocate(p); place(); setTimeout(() => st.box?.focus(), 0);
      }
    },
    finish() {
      if (st.phase === 'height') { if (st.p2) startLines(); else promptRot(); return; }
      if (st.phase === 'rot') { startLines(); return; }
      if (st.phase === 'just' || st.phase === 'style') { st.phase = 'start'; promptStart(); return; }
      const last = st.phase === 'start' && lastText.get(ed.doc.undoStack || ed.doc);
      if (last) { Object.assign(st, last, { p: [...last.p], p2: last.p2 && [...last.p2], deg: last.world - uDeg(), height: pa && last.paper ? last.paper * pa.k : last.height }); startLines(); return; } // AutoCAD: son yazının altına, aynı ayarlarla
      end();
    },
    cancel() { close(); },
    preview(ctx, r, c) {
      if (!st.p || st.phase === 'lines') return;
      const [x, y] = r.toScreen(st.p[0], st.p[1]);
      ctx.save(); ctx.strokeStyle = 'rgba(255,176,32,.9)'; ctx.setLineDash([4, 3]);
      if ((st.phase === 'height' || st.phase === 'rot' || st.phase === 'p2') && c) { const [cx, cy] = r.toScreen(c[0], c[1]); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(cx, cy); ctx.stroke(); }
      ctx.restore();
    },
  };
  promptStart();
  return tool;
});

// ------------------------------------------------------------------ MTEXT (yeni)
registerTool('mtextnew', (ed) => {
  const H = getHost();
  const st = { c1: null, busy: false, opt: newMtextOpts() };
  const dh = ed.defaultTextHeight(), pa0 = newTextPaper(ed.doc);
  st.opt.h0 = pa0 && !ed.defaultTextHeight.fromSource ? pa0.h * pa0.k : dh; // ek açıklamalı yazı: son kâğıt yüksekliğinin model boyu
  const tool = {
    name: 'mtextnew',
    styleName: currentTextStyle(ed.doc), // ADDSELECTED kaynağın stilini yazar
    prompt: t('MTEXT — İlk köşe:'),
    base: () => st.c1,
    async onPoint(p, ev) {
      if (st.busy) return;
      if (!st.c1) { st.c1 = [p[0], p[1]]; askMtextCorner(ed, tool, 'MTEXT', st.c1, st.opt, (b) => { st.busy = true; create(b.x, b.y, b.width); }); return; }
      dispatchPoint(ed, tool, p, ev);
    },
    finish() { if (!st.busy && !dispatchEnter(ed, tool)) ed.finishTool(); },
    // eskisi gibi doğrudan genişlik de yazılabilir
    onValue(s) {
      if (!st.c1 || st.busy) return false;
      if (dispatchValue(ed, tool, s)) return true;
      const w = tool.spec?.keywords?.length ? Number(String(s).replace(',', '.')) : NaN;
      if (!(w >= 0)) return false;
      st.busy = true; create(st.c1[0], st.c1[1], w);
      return true;
    },
    preview(ctx, r, c) {
      if (!st.c1 || !c || st.busy) return;
      const [x0, y0] = r.toScreen(st.c1[0], st.c1[1]), [x1, y1] = r.toScreen(c[0], c[1]);
      ctx.save(); ctx.strokeStyle = 'rgba(47,124,246,.9)'; ctx.setLineDash([5, 4]); ctx.strokeRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); ctx.restore();
    },
  };
  async function create(x, y, width) {
    const pa = newTextPaper(ed.doc), style = tool.styleName, h0 = ed.doc.textStyles?.get(style.toUpperCase())?.fixedHeight || st.opt.h0 || ed.defaultTextHeight();
    const res = await openMTextEditor({ src: '', height: st.opt.height || h0, screen: screenOf(H, x, y), pxPerUnit: H.renderer?.view?.s || 4, ...editorOptions(ed.doc, style), fields: quickFields(), title: t('Yeni çok satırlı yazı') });
    if (res && mtextPlain(res.text).trim()) {
      const e = { type: 'MTEXT', ...ed.newEntityProps(), insertionPoint: { x, y, z: 0 }, textHeight: res.height, rectWidth: width, attachmentPoint: 1, text: res.text, rotation: (ed.ucs?.a || 0), styleName: style, lineSpacing: 1 };
      applyMTextResult(e, res); evalFields(H, ed.doc, e, true);
      if (pa) keepTextPaper(ed.doc, res.height / pa.k); else ed.app.textHeight = res.height;
      Object.assign(e, mtextFields(st.opt)); // karşı köşe istemindeki seçenekler
      ed.doc.addEntities(t('Çok satırlı yazı'), [e]);
    }
    if (ed.tool === tool) ed.finishTool();
  }
  return tool;
});

// ------------------------------------------------------------------ TEXTEDIT / EATTEDIT
function pickTool(ed, name, prompt, accept) {
  const H = getHost();
  let busy = false;
  const tool = {
    name, prompt, picking: true,
    async onPoint(p) {
      if (busy) return;
      const id = ed.hitTest(p[0], p[1], ed.tol(8), (it) => accept(ed.doc, it.e));
      if (id == null) { ed.app.message(t('Bu noktada düzenlenebilir yazı yok')); return; }
      busy = true;
      ed.sel.clear(); ed.sel.add(id); ed.selectionChanged();
      try { if (await editTextEntity(H, id) === null) ed.app.message(t('Düzenlenecek metin yok')); } finally { busy = false; }
      if (ed.tool === tool) { ed.sel.clear(); ed.selectionChanged(); ed.app.prompt(tool.prompt); } // AutoCAD: çoklu mod, Enter/Esc bitirir
    },
  };
  // önceden tek uygun nesne seçiliyse doğrudan düzenle
  const pre = [...ed.sel].filter((id) => accept(ed.doc, ed.doc.items.get(id)?.e));
  if (ed.sel.size === 1 && pre.length === 1) setTimeout(() => { if (ed.tool === tool) editTextEntity(H, pre[0]); }, 0);
  return tool;
}
registerTool('textedit', (ed) => pickTool(ed, 'textedit', t('TEXTEDIT — Düzenlenecek yazı, öznitelikli blok, tablo ya da ölçü seçin (Enter: bitir):'), (doc, e) => !!editableKind(doc, e)));
registerTool('attedit', (ed) => pickTool(ed, 'attedit', t('ATTEDIT — Öznitelikli blok seçin (Enter: bitir):'), (doc, e) => editableKind(doc, e) === 'attrib'));

// ------------------------------------------------------------------ BUL / DEĞİŞTİR
registerAction('findreplace', (ed) => {
  const H = getHost();
  const one = ed.sel.size === 1 ? ed.doc.items.get([...ed.sel][0])?.e : null;
  const initial = one?.type === 'TEXT' ? textPlain(one.text).slice(0, 60) : '';
  openFindDialog(H, { initial });
});

registerCommand(['DTEXT', 'DYAZI'], 'dtext');
registerCommand(['MTEXT', 'COKYAZI'], 'mtextnew');
registerCommand(['TEXTEDIT', 'DDEDIT', 'ED', 'MTEDIT', 'YAZIDUZENLE'], 'textedit');
registerCommand(['ATTEDIT', 'ATE', 'OZNITELIKDUZENLE'], 'attedit'); // yalnız değerler; EATTEDIT (yükseklik, stil, katman, renk) blocks.js'tedir
registerCommand(['FIND', 'BUL', 'BULDEGISTIR'], 'findreplace');

registerMenuItem({ label: t('Tek satırlı yazı (DTEXT)'), kbd: 'DTEXT', run: () => getHost().editor.run('DTEXT') });
registerMenuItem({ label: t('Çok satırlı yazı (MTEXT)…'), kbd: 'MTEXT', run: () => getHost().editor.run('MTEXT') });
registerMenuItem({ label: t('Bul ve değiştir…'), kbd: 'FIND', run: () => getHost().editor.run('FIND') });

// ------------------------------------------------------------------ çift tık
registerInit((H) => {
  const app = H.app;
  if (!app) return;
  const prevEdit = app.editEntity;
  app.editEntity = async (id) => {
    const doc = H.editor?.doc, e = doc?.items.get(id)?.e;
    if (!editableKind(doc, e)) return prevEdit?.(id);
    if (isReviewActive()) { app.message?.(t('İnceleme modu: yazılar düzenlenemez (çıkmak için INCELE)')); return false; } // yazılan metin boşa gitmesin
    H.editor.sel.clear(); H.editor.sel.add(id); H.editor.selectionChanged();
    const r = await editTextEntity(H, id);
    return r === null ? prevEdit?.(id) : r;
  };
});
