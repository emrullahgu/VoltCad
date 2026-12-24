// Yazı araçları: TCASE, TXT2MTXT, JUSTIFYTEXT, SCALETEXT, TEXTMASK, TEXTUNMASK. Saf işlemler: src/text/convert.js
// Belge: docs/features/text-editor.md
// SPDX-License-Identifier: GPL-3.0-or-later
import { registerCommand, registerTool, registerMenuItem, registerXdataField, getHost } from '../ext-api.js';
import { t, numLocale } from '../i18n.js';
import { promptTool, prompt } from '../prompt.js';
import { askObjects, distOpts, msg } from '../commands/util.js';
import { textWidth, scale, translate, mul, cleanText } from '../geometry.js';
import { transformEntity, newItemId } from '../document.js';
import { makeWipeout, wipeoutRing } from '../wipeout.js';
import { mergeOrder } from '../draworder.js';
import { caseText, justifyText, anchorPoint, textsToMText, textFrame, frameCorners } from '../text/convert.js';

// MTEXT sütunları AC1018 kaydında yoktur: VOLTCAD XDATA'sında saklanır (başka programda tek sütun görünür)
registerXdataField({
  key: '_mtcol', label: t('Sütun'), geometry: true,
  get: (e) => (e.type === 'MTEXT' && (e.columnType > 0 || e.columnCount > 1) ? [e.columnType || 1, e.columnCount || 0, e.columnGutter || 0, e.columnWidth || 0, ...(e.columnHeights || []).slice(0, 8)].map((v) => +(+v).toPrecision(9)).join(' ') : undefined),
  set: (e, v) => { const a = String(v).split(' ').map(Number); if (e.type !== 'MTEXT' || a.length < 4 || a.some((x) => !Number.isFinite(x))) return; e.columnType = a[0]; if (a[1]) e.columnCount = a[1]; e.columnGutter = a[2]; e.columnWidth = a[3]; if (a.length > 4) e.columnHeights = a.slice(4); },
});

// Renkli zeminin rengi DXF okuyucusunda (libredwg-web) kaybolur; kendi kaydımız XDATA'dan geri gelir
registerXdataField({
  key: '_mtbg', label: t('Yazı zemini rengi'), geometry: true,
  get: (e) => (e.type === 'MTEXT' && ((e.backgroundFill | 0) & 3) === 1 && e.backgroundFillColor > 0 ? String(e.backgroundFillColor | 0) : undefined),
  set: (e, v) => { if (e.type === 'MTEXT' && ((e.backgroundFill | 0) & 3) === 1 && !(e.backgroundFillColor > 0) && +v > 0) e.backgroundFillColor = +v | 0; },
});

const measure = (s, h) => textWidth(cleanText(s), h);
const isText = (it) => it?.e?.type === 'TEXT' || it?.e?.type === 'MTEXT';
const isCase = (it) => isText(it) || it?.e?.type === 'ATTDEF';
/** Seçimi (ön seçim ya da istem) alıp next(ids, tl) çağırır */
function withTexts(ed, title, next, { filter = isText, text } = {}) {
  let tl;
  tl = promptTool(ed, { base: () => tl?.rubber || null, start(x) {
    tl = x;
    const pre = [...ed.sel].filter((id) => filter(ed.doc.items.get(id)));
    if (pre.length) { next(pre, tl); return; }
    askObjects(ed, tl, { title, filter, text, onDone: (ids) => { if (ids.length) next(ids, tl); else ed.finishTool(); } });
  } });
  return tl;
}
const J = [['Left', 'Sol', 'L'], ['Center', 'Orta', 'C'], ['Right', 'sağ (R)', 'R'], ['Middle', 'Merkez', 'M'], ['TL', 'TL'], ['TC', 'TC'], ['TR', 'TR'], ['ML', 'ML'], ['MC', 'MC'], ['MR', 'MR'], ['BL', 'BL'], ['BC', 'BC'], ['BR', 'BR']];
const justKeys = (extra = []) => [...extra, ...J.map(([key, tr, id = key]) => ({ key, tr, id }))];

// ---------------------------------------------------------------- TCASE
export function tcaseTool(ed) {
  const title = t('HARF DÜZENİ');
  return withTexts(ed, title, (ids, tl) => prompt(ed, tl, t('Harf düzenini seçin'), {
    title, inputKind: 'keyword', default: 'upper',
    keywords: [{ key: 'Sentence', tr: 'Cümle', id: 'sentence' }, { key: 'Lower', tr: 'Küçük', id: 'lower' }, { key: 'Upper', tr: 'Büyük', id: 'upper' }, { key: 'Title', tr: 'Başlık', alias: ['BASLIK'], id: 'title' }, { key: 'toGgle', tr: 'terS çevir (G)', id: 'toggle' }],
    onKeyword: (mode) => {
      const next = new Map(), conv = (s, mtext) => caseText(s, mode, { mtext, locale: numLocale() });
      for (const id of ids) {
        const e = ed.doc.items.get(id)?.e;
        if (e?.type === 'TEXT' || e?.type === 'MTEXT') { const s = conv(e.text || '', e.type === 'MTEXT'); if (s !== e.text) next.set(id, (x) => { x.text = s; }); } else if (e?.type === 'ATTDEF' && typeof e.text === 'string') { const s = conv(e.text, false); if (s !== e.text) next.set(id, (x) => { x.text = s; }); }
      }
      if (next.size) ed.doc.modifyIds(t('Harf düzeni'), [...next.keys()], (x, id) => next.get(id)(x));
      ed.finishTool(t('{n} yazı değiştirildi', { n: next.size }));
    },
  }), { filter: isCase });
}

// ---------------------------------------------------------------- TXT2MTXT
export function txt2mtxtTool(ed) {
  const title = t('YAZIDAN ÇOK SATIRLIYA');
  return withTexts(ed, title, (ids, tl) => prompt(ed, tl, t('Satırlar tek paragrafta sarılsın mı?'), {
    title, inputKind: 'keyword', keywords: [{ key: 'Yes', tr: 'Evet', id: 'yes' }, { key: 'No', tr: 'Hayır', id: 'no' }], default: 'no',
    onKeyword: (k) => {
      const m = textsToMText(ids.map((id) => ed.doc.items.get(id)?.e).filter(Boolean), { measure, wrap: k === 'yes', styles: ed.doc.textStyles });
      if (!m) { ed.finishTool(); return; }
      ed.sel.clear();
      ed.doc.commit(t('Yazıları MTEXT yap'), [...ids.map((id) => ({ id, before: structuredClone(ed.doc.items.get(id).e), after: null })), { id: newItemId(), before: null, after: m }]);
      ed.selectionChanged();
      ed.finishTool(t('{n} yazı bir çok satırlı yazıda birleştirildi', { n: ids.length }));
    },
  }));
}

// ---------------------------------------------------------------- JUSTIFYTEXT / SCALETEXT
export function justifyTextTool(ed) {
  const title = t('YASLAMA DEĞİŞTİR');
  return withTexts(ed, title, (ids, tl) => prompt(ed, tl, t('Yaslamayı seçin'), {
    title, inputKind: 'keyword', default: 'L', keywords: justKeys([{ key: 'Align', tr: 'Hizalı', id: 'A' }, { key: 'Fit', tr: 'sığdır (F)', id: 'F' }]),
    onKeyword: (j) => {
      let n = 0;
      ed.doc.modifyIds(t('Yaslama değiştir'), ids, (x) => { if (justifyText(x, j, measure, ed.doc.textStyles)) n++; });
      if (n < ids.length) msg(ed, t('{n} nesne uygun türde değil, atlandı', { n: ids.length - n }));
      ed.finishTool(t('{n} yazı değiştirildi', { n }));
    },
  }));
}
export function scaleTextTool(ed) {
  const title = t('YAZI ÖLÇEKLE');
  return withTexts(ed, title, (ids, tl) => prompt(ed, tl, t('Ölçekleme için taban noktası seçeneğini girin'), {
    title, inputKind: 'keyword', default: 'E', keywords: justKeys([{ key: 'Existing', tr: 'Varolan', id: 'E' }]),
    onKeyword: (j) => {
      const apply = (fac) => {
        let n = 0;
        ed.doc.modifyIds(t('Yazı ölçekle'), ids, (x) => {
          const f = fac(x); if (!(f > 0) || !Number.isFinite(f)) return;
          const p = j === 'E' ? textFrame(x, measure, ed.doc.textStyles).o : anchorPoint(x, j, measure, ed.doc.textStyles);
          transformEntity(x, mul(translate(p.x, p.y), mul(scale(f, f), translate(-p.x, -p.y)))); n++;
        });
        ed.finishTool(t('{n} yazı değiştirildi', { n }));
      };
      const pos = (fn) => (v) => { if (v > 0) fn(v); else msg(ed, t('Değer sıfırdan büyük olmalı'), true); return true; };
      const h0 = ed.doc.items.get(ids[0])?.e.textHeight || 2.5;
      prompt(ed, tl, t('Yeni yükseklik'), {
        ...distOpts(ed, tl, { title, default: h0, onValue: pos((v) => apply((x) => v / (x.textHeight || 2.5))) }),
        keywords: [{ key: 'Match object', tr: 'Nesneden al', id: 'match' }, { key: 'Scale factor', tr: 'ölçek çarpanı (S)', id: 'scale' }],
        onKeyword: (k) => {
          if (k === 'scale') { prompt(ed, tl, t('Ölçek çarpanı'), distOpts(ed, tl, { title, default: 2, onValue: pos((v) => apply(() => v)) })); return; }
          prompt(ed, tl, t('İstenen yükseklikteki yazıyı seçin'), { title, inputKind: 'pick', onPoint: (p) => { const id = ed.hitTest(p[0], p[1], ed.tol(8), isText); if (id == null) { msg(ed, t('Yazı seçin')); return; } const v = ed.doc.items.get(id).e.textHeight || 2.5; apply((x) => v / (x.textHeight || 2.5)); } });
        },
      });
    },
  }));
}

// ---------------------------------------------------------------- TEXTMASK
export function textMaskTool(ed) {
  const title = t('YAZI MASKESİ');
  return withTexts(ed, title, (ids, tl) => prompt(ed, tl, t('Maske payı (yazı yüksekliğinin katı)'), distOpts(ed, tl, { title, default: 0.35, onValue: (v) => {
    if (!(v >= 0) || v > 4) { msg(ed, t('Değer 0 ile 4 arasında olmalı'), true); return true; }
    const doc = ed.doc, m = ids.filter((id) => doc.items.get(id).e.type === 'MTEXT'), s = ids.filter((id) => doc.items.get(id).e.type === 'TEXT');
    const old = [...new Set(s.flatMap((id) => masksOf(doc, id)))].map((id) => ({ id, before: structuredClone(doc.items.get(id).e), after: null })); // eski maske yenisiyle değişir
    const changes = m.map((id) => { const before = structuredClone(doc.items.get(id).e); return { id, before, after: { ...structuredClone(before), backgroundFill: 2, fillBoxScale: 1 + v } }; });
    const under = new Map();
    for (const q of s) {
      const e = doc.items.get(q).e, F = textFrame(e, measure, doc.textStyles), w = makeWipeout(frameCorners(F, v * F.h), { layer: e.layer }, { frame: false });
      if (w) { const id = newItemId(); changes.push({ id, before: null, after: w }); under.set(q, id); }
    }
    changes.push(...old);
    if (changes.length) {
      const place = () => { const mk = new Set(under.values()); const o = doc.order.filter((x) => !mk.has(x)), out = []; for (const x of o) { const y = under.get(x); if (y != null && doc.items.has(y)) out.push(y); out.push(x); } doc.order = mergeOrder(out, doc.order, doc.items); };
      doc.commit(t('Yazı maskesi'), changes, { undo() {}, redo: place });
      place(); ed.app.requestRender?.(); ed.renderer?.invalidate?.();
    }
    ed.selectionChanged();
    ed.finishTool(t('{n} yazı maskelendi', { n: m.length + under.size }));
    return true;
  } })));
}
/** Yazının altındaki çerçevesiz maskeler (kutuyu kaplayan, 4,1 yazı yüksekliğinden çok taşmayan) */
export function masksOf(doc, id) {
  const e = doc.items.get(id)?.e, F = e && textFrame(e, measure, doc.textStyles), out = [];
  if (!F) return out;
  const local = ([x, y]) => [(x - F.o.x) * Math.cos(F.rot) + (y - F.o.y) * Math.sin(F.rot), -(x - F.o.x) * Math.sin(F.rot) + (y - F.o.y) * Math.cos(F.rot)];
  const [x0, y0, x1, y1] = F.box, tol = F.h * 1e-6, max = F.h * 4.1;
  for (const [k, it] of doc.items) {
    if (it.e.type !== 'WIPEOUT' || it.e._frame !== false) continue;
    const r = wipeoutRing(it.e); if (!r || r.length !== 8) continue;
    const P = [0, 2, 4, 6].map((i) => local([r[i], r[i + 1]])), X = P.map((p) => p[0]), Y = P.map((p) => p[1]);
    const d = [x0 - Math.min(...X), y0 - Math.min(...Y), Math.max(...X) - x1, Math.max(...Y) - y1];
    if (d.every((v) => v > -tol && v < max) && Math.max(...d) - Math.min(...d) < F.h * 1e-3) out.push(k); // dört yanda eşit pay
  }
  return out;
}
export function textUnmaskTool(ed) {
  return withTexts(ed, t('YAZI MASKESİNİ KALDIR'), (ids) => {
    const doc = ed.doc, m = ids.filter((id) => (doc.items.get(id).e.backgroundFill | 0) & 3), k = [...new Set(ids.filter((id) => doc.items.get(id).e.type === 'TEXT').flatMap((id) => masksOf(doc, id)))];
    const cl = (id) => structuredClone(doc.items.get(id).e);
    if (m.length + k.length) doc.commit(t('Yazı maskesini kaldır'), [...m.map((id) => { const after = cl(id); after.backgroundFill &= ~3; if (!after.backgroundFill) { delete after.backgroundFill; delete after.fillBoxScale; } return { id, before: cl(id), after }; }), ...k.map((id) => ({ id, before: cl(id), after: null }))]);
    ed.finishTool(t('{n} maske kaldırıldı', { n: m.length + k.length }));
  });
}

for (const [names, id, make, label] of [
  [['TCASE', 'HARFDUZENI', 'HARFDÜZENİ'], 'tcase', tcaseTool, t('Büyük / küçük harf (TCASE)')],
  [['TXT2MTXT', 'YAZIBIRLESTIR', 'YAZIBİRLEŞTİR'], 'txt2mtxt', txt2mtxtTool, t('Yazıları çok satırlı yazıda birleştir (TXT2MTXT)')],
  [['JUSTIFYTEXT', 'YASLAMADEGISTIR', 'YASLAMADEĞİŞTİR'], 'justifytext', justifyTextTool, t('Yazı yaslamasını değiştir (JUSTIFYTEXT)')],
  [['SCALETEXT', 'YAZIOLCEKLE', 'YAZIÖLÇEKLE'], 'scaletext', scaleTextTool, t('Yazıları ölçekle (SCALETEXT)')],
  [['TEXTMASK', 'YAZIMASKELE'], 'textmask', textMaskTool, t('Yazıyı maskele (TEXTMASK)')],
  [['TEXTUNMASK', 'MASKEKALDIR'], 'textunmask', textUnmaskTool, t('Yazı maskesini kaldır (TEXTUNMASK)')],
]) { registerCommand(names, id); registerTool(id, make); registerMenuItem({ label, kbd: names[0], run: () => getHost().editor.run(id) }); }
